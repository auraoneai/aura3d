import { AnimationAction, type AnimationActionSnapshot } from "./AnimationAction.js";
import type { AnimationClip } from "./AnimationClip.js";
import type { AnimationEvent } from "./AnimationEvents.js";
import { AnimationLayer, type AnimationLayerSnapshot } from "./AnimationLayer.js";
import { cloneAnimationValue, normalizeQuat, slerpQuat, type AnimationValue } from "./Keyframe.js";
import { DEFAULT_INERTIALIZATION_HALF_LIFE, inertializedTransitionWeight } from "./Inertialization.js";
import { applyRootMotion, extractRootMotion, type RootMotionSample, type RootMotionTarget } from "./RootMotion.js";
import { additiveContributionValue, blendBaseValue } from "./pose/blendKernels.js";
import { poseMixerBlendEnabled } from "./pose/poseMixerFlags.js";
import { isClipAdditive } from "./pose/makeClipAdditive.js";
import { actionOwnership, type AnimationActionRoot } from "./actionOwnership.js";
import { PropertyBinding, parseTrackName, type AnimationObjectGroupLike, type PropertyBindingLike, type PropertyBindingNode } from "./PropertyBinding.js";
import type { AnimationBlendMode } from "./AnimationAction.js";

export type { AnimationActionRoot } from "./actionOwnership.js";

export type AnimationTarget = {
  setAnimationValue?: (target: string, value: AnimationValue) => void;
  applyRootMotion?: (sample: RootMotionSample) => void;
  /** Authoritative movement sink. When supplied, the mixer never also writes position. */
  consumeRootMotion?: (sample: RootMotionSample) => void;
  position?: [number, number, number];
};

export type AnimationMixerOptions = {
  readonly applyRootMotion?: boolean;
  readonly rootMotionTrack?: string;
  readonly rootMotionScale?: number;
  /** Remove extracted displacement from the sampled local root pose. Opt in for actor locomotion. */
  readonly consumeRootMotionTrack?: boolean;
  /**
   * The object (or `AnimationObjectGroup`) this mixer animates. Track names such as
   * `"arm.rotation"` or `".material.opacity"` are resolved against it and written straight to the
   * object, and `clipAction(clip)` binds to it. Where the playing actions weigh less than 1 in
   * total the object's own value fills the rest, and a property no action drives any more gets
   * its own value back.
   *
   * @example
   * import { AnimationClip, AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const openClip: AnimationClip;
   * const door = { name: "door", angle: 0 };
   * const mixer = new AnimationMixer(undefined, { root: door });
   * mixer.clipAction(openClip).play();
   * mixer.update(0.5); // door.angle is now mid-way
   */
  readonly root?: AnimationActionRoot;
};

export type AnimationMixerSnapshot = {
  readonly timeScale: number;
  readonly actionCount: number;
  readonly actions: readonly AnimationActionSnapshot[];
  readonly layers: readonly AnimationLayerSnapshot[];
  readonly values: Readonly<Record<string, AnimationValue>>;
  readonly applyErrors: readonly AnimationApplyError[];
  /** Present on `serialize()` output; ordinary diagnostic snapshots remain lightweight. */
  readonly state?: {
    readonly version: 1;
    readonly options: {
      readonly applyRootMotion: boolean;
      readonly rootMotionTrack: string;
      readonly rootMotionScale: number;
      readonly consumeRootMotionTrack: boolean;
    };
    /** Target callbacks and position are externally owned and must be rebound by the adapter. */
    readonly target: {
      readonly present: boolean;
      readonly setAnimationValue: boolean;
      readonly applyRootMotion: boolean;
      readonly consumeRootMotion: boolean;
      readonly position: boolean;
    };
    readonly layers: readonly { readonly actionIndices: readonly number[]; readonly baseWeights: readonly number[] }[];
    readonly inertialTransition: { readonly from: number; readonly to: number; readonly elapsed: number; readonly halfLife: number } | null;
    readonly warnedEmptyUpdate: boolean;
    /** Mixer clock in seconds. Present only when it is not 0, so older snapshots are unchanged. */
    readonly time?: number;
  };
};

export type AnimationApplyError = {
  readonly target: string;
  readonly message: string;
};

/**
 * Low-level playback events the mixer dispatches via {@link AnimationMixer.addEventListener}
 * (three's `AnimationMixer` "finished"/"loop" contract, SA-01). Clip marker
 * events remain on {@link AnimationMixer.onEvent}.
 */
export type AnimationMixerPlaybackEventType = "finished" | "loop" | "overflow";

export interface AnimationMixerFinishedEvent {
  readonly type: "finished";
  readonly action: AnimationAction;
  /** `1` when the playhead crossed the clip end, `-1` when it crossed the start (negative timeScale). */
  readonly direction: number;
}

export interface AnimationMixerLoopEvent {
  readonly type: "loop";
  readonly action: AnimationAction;
  /** Signed count of clip boundaries wrapped during this update (negative in reverse). */
  readonly loopDelta: number;
}

export interface AnimationMixerOverflowEvent {
  readonly type: "overflow";
  readonly action: AnimationAction;
  /** Marker occurrences skipped after the action's catch-up limit. */
  readonly dropped: number;
}

export type AnimationMixerPlaybackEvent = AnimationMixerFinishedEvent | AnimationMixerLoopEvent | AnimationMixerOverflowEvent;

export type AnimationMixerPlaybackEventListener = (event: AnimationMixerPlaybackEvent) => void;

/** three's event-map overload: listeners narrow to the event matching `type`. */
export interface AnimationMixerPlaybackEventMap {
  readonly finished: AnimationMixerFinishedEvent;
  readonly loop: AnimationMixerLoopEvent;
  readonly overflow: AnimationMixerOverflowEvent;
}

type MixerLayer = Pick<AnimationLayer, "name" | "weight" | "additive" | "mask" | "actions" | "capturesTarget" | "snapshot">;
type WeightedAccumulator = { value: AnimationValue; weight: number; type: string };
type TargetAccumulator = { type: string; base?: WeightedAccumulator; additive?: AnimationValue };
type RootBinding = {
  readonly binding: PropertyBindingLike;
  original: AnimationValue | undefined;
  active: boolean;
  /** For an object-group root: the group's live binding list and each member's own rest value. */
  readonly members?: {
    readonly group: AnimationObjectGroupLike;
    readonly list: readonly PropertyBindingLike[];
    readonly originals: Map<PropertyBindingLike, AnimationValue | undefined>;
  };
};
const SHARED_ROOT = Symbol("shared-root");

export class AnimationMixer {
  readonly target: AnimationTarget | undefined;
  timeScale = 1;
  private readonly actions: AnimationAction[] = [];
  private readonly layers: AnimationLayer[] = [];
  private readonly values = new Map<string, AnimationValue>();
  private applyErrors: AnimationApplyError[] = [];
  private readonly eventListeners = new Set<(event: AnimationEvent) => void>();
  private readonly playbackListeners = new Map<AnimationMixerPlaybackEventType, Set<AnimationMixerPlaybackEventListener>>();
  private disposed = false;
  private warnedEmptyUpdate = false;
  private updateDepth = 0;
  private inertialTransition: { from: AnimationAction; to: AnimationAction; elapsed: number; halfLife: number } | undefined;
  private readonly options: AnimationMixerOptions;
  private readonly root: AnimationActionRoot | undefined;
  private readonly actionCache = new Map<AnimationClip, Map<AnimationActionRoot | typeof SHARED_ROOT, Map<AnimationBlendMode, AnimationAction>>>();
  private readonly rootBindings = new Map<AnimationActionRoot, Map<string, RootBinding>>();
  /**
   * Seconds this mixer has advanced, scaled by `timeScale`. `action.startAt(time)` is measured
   * against it.
   *
   * @example
   * import { AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const mixer: AnimationMixer;
   * mixer.update(0.25);
   * console.log(mixer.time); // 0.25
   */
  time = 0;

  constructor(target?: AnimationTarget, options: AnimationMixerOptions = {}) {
    this.target = target;
    const { root, ...rest } = options;
    this.options = rest;
    this.root = root;
  }

  /**
   * Returns the action that plays `clip` on `root` (default: the mixer's root or target), creating
   * and registering it on first use. The same clip, root and blend mode always give the same action, so state
   * such as weight and loop mode persists. A clip name is looked up in `root.animations`.
   * The action starts stopped: call `play()`. A clip made with `makeClipAdditive` gets an
   * additive action unless `blendMode` says otherwise.
   *
   * @example
   * import { AnimationClip, AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const mixer: AnimationMixer;
   * declare const waveClip: AnimationClip;
   * declare const armNode: { name: string };
   * const wave = mixer.clipAction(waveClip, armNode); // animates only the arm sub-tree
   * wave.setLoop("once").play();
   */
  clipAction(clip: AnimationClip | string, root?: AnimationActionRoot, blendMode?: AnimationBlendMode): AnimationAction {
    this.assertAlive();
    const resolved = this.resolveClip(clip, root);
    if (!resolved) throw new Error(`AnimationMixer.clipAction: no clip named "${String(clip)}" on the root's animations.`);
    const key = this.rootKey(root);
    let byRoot = this.actionCache.get(resolved);
    const mode = blendMode ?? (isClipAdditive(resolved) ? "additive" : "normal");
    const modes = byRoot?.get(key) ?? new Map<AnimationBlendMode, AnimationAction>();
    const cached = modes.get(mode);
    if (cached) return cached;
    const action = new AnimationAction(resolved);
    action.blendMode = mode;
    if (!byRoot) {
      byRoot = new Map();
      this.actionCache.set(resolved, byRoot);
    }
    modes.set(mode, action);
    byRoot.set(key, modes);
    this.actions.push(action);
    actionOwnership.set(action, { mixer: this, root: key === SHARED_ROOT ? undefined : root });
    this.warnedEmptyUpdate = false;
    return action;
  }

  /**
   * The action `clipAction(clip, root)` would return, or `undefined` when it was never created.
   *
   * @example
   * import { AnimationClip, AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const mixer: AnimationMixer;
   * declare const waveClip: AnimationClip;
   * declare const armNode: { name: string };
   * mixer.existingAction(waveClip, armNode)?.stop();
   */
  existingAction(clip: AnimationClip | string, root?: AnimationActionRoot, blendMode?: AnimationBlendMode): AnimationAction | undefined {
    const resolved = this.resolveClip(clip, root);
    return resolved ? this.actionCache.get(resolved)?.get(this.rootKey(root))?.get(blendMode ?? (isClipAdditive(resolved) ? "additive" : "normal")) : undefined;
  }

  /**
   * The root object passed as `options.root`, if any.
   *
   * @example
   * import { AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const mixer: AnimationMixer;
   * const root = mixer.getRoot();
   */
  getRoot(): AnimationActionRoot | undefined {
    return this.root;
  }

  /**
   * Stops every action and gives each root-bound property its own value back.
   *
   * @example
   * import { AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const mixer: AnimationMixer;
   * mixer.stopAllAction();
   */
  stopAllAction(): this {
    this.assertAlive();
    for (const action of this.actions) action.stop();
    for (const bindings of this.rootBindings.values()) for (const entry of bindings.values()) this.releaseBinding(entry);
    return this;
  }

  /**
   * Rewinds the mixer and all its actions to zero, then advances by `seconds` (scaled by
   * `timeScale`, like `update`). Use it to jump to an absolute time, for example when scrubbing.
   *
   * @example
   * import { AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const mixer: AnimationMixer;
   * mixer.setTime(1.5);
   */
  setTime(seconds: number): this {
    this.assertAlive();
    if (!Number.isFinite(seconds)) throw new Error("AnimationMixer.setTime: seconds must be finite.");
    this.time = 0;
    for (const action of this.actions) action.time = 0;
    this.update(seconds);
    return this;
  }

  /**
   * Stops and forgets every action created for `clip`, on every root.
   *
   * @example
   * import { AnimationClip, AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const mixer: AnimationMixer;
   * declare const waveClip: AnimationClip;
   * mixer.uncacheClip(waveClip);
   */
  uncacheClip(clip: AnimationClip): void {
    this.assertAlive();
    const byRoot = this.actionCache.get(clip);
    if (!byRoot) return;
    for (const modes of byRoot.values()) for (const action of modes.values()) this.forgetAction(action);
    this.actionCache.delete(clip);
    this.releaseIdleRoots();
  }

  /**
   * Stops and forgets every action bound to `root`, restores the properties they drove and drops
   * the property bindings held for that root. Call it before discarding an animated object.
   *
   * @example
   * import { AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const mixer: AnimationMixer;
   * declare const armNode: { name: string };
   * mixer.uncacheRoot(armNode);
   */
  uncacheRoot(root: AnimationActionRoot): void {
    this.assertAlive();
    const key = this.rootKey(root);
    for (const [clip, byRoot] of this.actionCache) {
      const modes = byRoot.get(key);
      if (!modes) continue;
      for (const action of modes.values()) this.forgetAction(action);
      byRoot.delete(key);
      if (byRoot.size === 0) this.actionCache.delete(clip);
    }
    const bindings = this.rootBindings.get(root);
    if (bindings) {
      for (const entry of bindings.values()) {
        this.releaseBinding(entry);
        entry.binding.unbind();
      }
      this.rootBindings.delete(root);
    }
  }

  /**
   * Stops and forgets the one action for `clip` on `root`.
   *
   * @example
   * import { AnimationClip, AnimationMixer } from "@aura3d/engine/animation";
   *
   * declare const mixer: AnimationMixer;
   * declare const waveClip: AnimationClip;
   * declare const armNode: { name: string };
   * mixer.uncacheAction(waveClip, armNode);
   */
  uncacheAction(clip: AnimationClip, root?: AnimationActionRoot, blendMode?: AnimationBlendMode): void {
    this.assertAlive();
    const byRoot = this.actionCache.get(clip);
    const key = this.rootKey(root);
    const modes = byRoot?.get(key);
    const mode = blendMode ?? (isClipAdditive(clip) ? "additive" : "normal");
    const action = modes?.get(mode);
    if (!byRoot || !modes || !action) return;
    this.forgetAction(action);
    modes.delete(mode);
    if (!modes.size) byRoot.delete(key);
    if (byRoot.size === 0) this.actionCache.delete(clip);
    this.releaseIdleRoots();
  }

  /** Gives every property of a root that no playing action drives any more its own value back. */
  private releaseIdleRoots(): void {
    if (this.rootBindings.size === 0) return;
    const driven = new Set<AnimationActionRoot | undefined>();
    for (const action of this.actions) {
      if (action.playing) driven.add(actionOwnership.get(action)?.root ?? this.root);
    }
    for (const [root, bindings] of this.rootBindings) {
      if (driven.has(root)) continue;
      for (const entry of bindings.values()) this.releaseBinding(entry);
    }
  }

  private rootKey(root: AnimationActionRoot | undefined): AnimationActionRoot | typeof SHARED_ROOT {
    return root === undefined || root === this.root ? SHARED_ROOT : root;
  }

  private resolveClip(clip: AnimationClip | string, root: AnimationActionRoot | undefined): AnimationClip | undefined {
    if (typeof clip !== "string") return clip;
    const owner = (root ?? this.root) as { readonly animations?: unknown } | undefined;
    const clips = Array.isArray(owner?.animations) ? owner.animations as readonly AnimationClip[] : [];
    return clips.find(candidate => candidate?.name === clip);
  }

  private forgetAction(action: AnimationAction): void {
    action.stop();
    const index = this.actions.indexOf(action);
    if (index >= 0) this.actions.splice(index, 1);
    for (const layer of this.layers) {
      const member = layer.actions.indexOf(action);
      if (member >= 0) layer.actions.splice(member, 1);
    }
    if (this.inertialTransition && (this.inertialTransition.from === action || this.inertialTransition.to === action)) {
      this.inertialTransition = undefined;
    }
    actionOwnership.delete(action);
  }

  private releaseBinding(entry: RootBinding): void {
    if (!entry.active) return;
    entry.active = false;
    if (entry.members) {
      // Every member gets its own value back, not the first member's.
      const { group, list, originals } = entry.members;
      for (const binding of list.slice(group.nCachedObjects_)) {
        const original = binding ? originals.get(binding) : undefined;
        if (original !== undefined) binding.setValue(cloneAnimationValue(original));
      }
      originals.clear();
      return;
    }
    if (entry.original !== undefined) entry.binding.setValue(cloneAnimationValue(entry.original));
  }

  private writeRoot(root: AnimationActionRoot, accumulators: ReadonlyMap<string, TargetAccumulator> | undefined): void {
    let bindings = this.rootBindings.get(root);
    if (!bindings) {
      if (!accumulators || accumulators.size === 0) return;
      bindings = new Map();
      this.rootBindings.set(root, bindings);
    }
    if (accumulators) {
      for (const [path, accumulator] of accumulators) {
        let entry = bindings.get(path);
        if (!entry) {
          const group = "isAnimationObjectGroup" in root && root.isAnimationObjectGroup ? root as AnimationObjectGroupLike : undefined;
          entry = {
            binding: resolveRootBinding(root as PropertyBindingNode | AnimationObjectGroupLike, path), original: undefined, active: false,
            ...(group ? { members: { group, list: group.subscribe_(path), originals: new Map() } } : {})
          };
          bindings.set(path, entry);
        }
        if (entry.members) {
          // One binding per member of the group: each blends against, and later returns to, its
          // own rest value. Members added while playing join on the next update.
          const { group, list, originals } = entry.members;
          for (const binding of list.slice(group.nCachedObjects_)) {
            if (!binding) continue;
            if (!originals.has(binding)) {
              const current = binding.getValue();
              originals.set(binding, current === undefined ? undefined : cloneAnimationValue(current));
            }
            try {
              binding.setValue(finalizeRootBlend(accumulator, originals.get(binding)));
            } catch (error) {
              this.applyErrors.push({ target: path, message: error instanceof Error ? error.message : String(error) });
            }
          }
          entry.active = true;
          continue;
        }
        if (!entry.active) {
          // The value the object holds while no action drives it: the rest value. It is read again
          // each time the property goes from idle to driven, so edits made in between are kept.
          const current = entry.binding.getValue();
          entry.original = current === undefined ? undefined : cloneAnimationValue(current);
          if (current === undefined && !("isAnimationObjectGroup" in root)) {
            // No such node or property under this root. Reported every update through
            // snapshot().applyErrors, so a track that animates nothing is visible.
            this.applyErrors.push({ target: path, message: `No property "${path}" under the animation root; the track is not applied.` });
            continue;
          }
        }
        try {
          entry.binding.setValue(finalizeRootBlend(accumulator, entry.original));
          entry.active = true;
        } catch (error) {
          this.applyErrors.push({ target: path, message: error instanceof Error ? error.message : String(error) });
        }
      }
    }
    for (const [path, entry] of bindings) {
      if (entry.active && !accumulators?.has(path)) this.releaseBinding(entry);
    }
  }

  play(clip: AnimationClip): AnimationAction {
    this.assertAlive();
    const action = new AnimationAction(clip).play();
    this.actions.push(action);
    actionOwnership.set(action, { mixer: this, root: undefined });
    this.warnedEmptyUpdate = false;
    return action;
  }

  addAction(action: AnimationAction): void {
    this.assertAlive();
    if (!(action instanceof AnimationAction)) {
      throw new Error("AnimationMixer.addAction: action must be an AnimationAction.");
    }
    if (this.actions.includes(action)) {
      console.warn(`AnimationMixer.addAction: action for clip "${action.clip.name}" is already registered; ignoring the duplicate.`);
      return;
    }
    this.actions.push(action);
    if (!actionOwnership.has(action)) actionOwnership.set(action, { mixer: this, root: undefined });
    this.warnedEmptyUpdate = false;
  }

  addLayer(layer: AnimationLayer): void {
    this.assertAlive();
    if (!layer || typeof layer.name !== "string") {
      throw new Error("AnimationMixer.addLayer: layer must be an AnimationLayer.");
    }
    if (this.layers.includes(layer)) {
      console.warn(`AnimationMixer.addLayer: layer "${layer.name}" is already registered; ignoring the duplicate.`);
      return;
    }
    this.layers.push(layer);
  }

  setTimeScale(timeScale: number): void {
    this.assertAlive();
    if (!Number.isFinite(timeScale)) {
      throw new Error("AnimationMixer.setTimeScale: timeScale must be finite.");
    }
    this.timeScale = timeScale;
  }

  stopAll(): void {
    this.assertAlive();
    if (this.actions.length === 0) {
      console.warn("AnimationMixer.stopAll: no actions are registered; nothing to stop.");
      return;
    }
    for (const action of this.actions) {
      action.stop();
    }
  }

  crossFade(from: AnimationAction, to: AnimationAction, duration: number): void {
    this.assertAlive();
    this.assertCrossFadePair("AnimationMixer.crossFade", from, to);
    if (!Number.isFinite(duration) || duration < 0) {
      throw new Error("AnimationMixer.crossFade: duration must be finite and non-negative.");
    }
    if (!this.actions.includes(from)) {
      console.warn(`AnimationMixer.crossFade: "from" action (clip "${from.clip.name}") is not registered on this mixer; its fade-out will not advance.`);
    }
    from.fadeTo(0, duration);
    to.play().fadeTo(1, duration);
    if (!this.actions.includes(to)) this.addAction(to);
  }

  /**
   * Inertialized transition between two actions: instead of the linear weight ramp of
   * {@link crossFade}, the source action's weight follows a critically-damped decay (zero initial
   * slope, momentum-preserving) so the blend carries through instead of dissolving. The transition
   * is advanced deterministically inside {@link update}; weights always sum to 1 and the source is
   * stopped once it has effectively faded. Pass a `halfLife` (seconds) to tune snappiness.
   */
  inertialCrossFade(from: AnimationAction, to: AnimationAction, halfLife = DEFAULT_INERTIALIZATION_HALF_LIFE): void {
    this.assertAlive();
    this.assertCrossFadePair("AnimationMixer.inertialCrossFade", from, to);
    if (!Number.isFinite(halfLife)) {
      throw new Error("AnimationMixer.inertialCrossFade: halfLife must be finite.");
    }
    if (!this.actions.includes(from)) {
      console.warn(`AnimationMixer.inertialCrossFade: "from" action (clip "${from.clip.name}") is not registered on this mixer; its fade-out will not advance.`);
    }
    to.play();
    from.weight = 1;
    to.weight = 0;
    if (!this.actions.includes(to)) this.addAction(to);
    this.inertialTransition = { from, to, elapsed: 0, halfLife };
  }

  update(delta: number): readonly AnimationEvent[] {
    this.assertAlive();
    this.updateDepth++;
    try {
      return this.updateActions(delta);
    } finally {
      this.updateDepth--;
    }
  }

  private updateActions(delta: number): readonly AnimationEvent[] {
    if (!Number.isFinite(delta)) {
      throw new Error("AnimationMixer.update: delta must be finite.");
    }
    if (!Number.isFinite(this.timeScale)) {
      throw new Error("AnimationMixer.update: timeScale must be finite; call AnimationMixer.setTimeScale with a valid value.");
    }
    for (const layer of this.layers) {
      if (!Number.isFinite(layer.weight) || layer.weight < 0) {
        throw new Error(`AnimationMixer.update: layer "${layer.name}" weight is invalid; call AnimationLayer.setWeight with a finite non-negative value.`);
      }
    }
    this.time += delta * this.timeScale;
    if (this.actions.length === 0) {
      this.releaseIdleRoots();
      if (!this.warnedEmptyUpdate) {
        this.warnedEmptyUpdate = true;
        console.warn("AnimationMixer.update: no actions are registered; returning no events and applying no values.");
      }
      return [];
    }
    this.advanceInertialTransition(delta * this.timeScale);
    const events: AnimationEvent[] = [];
    const accumulators = new Map<string, TargetAccumulator>();
    const motion = new Map<string, TargetAccumulator>();
    const rooted = new Map<AnimationActionRoot, Map<string, TargetAccumulator>>();
    let motionSample: RootMotionSample | undefined;
    for (const action of this.actions) {
      const previousTime = action.time;
      const wasPlaying = action.playing;
      const actionEvents = action.update(delta * this.timeScale);
      if (actionEvents.length > 0) {
        events.push(...actionEvents);
      }
      const signals = action.consumePlaybackSignals();
      if (signals.loopDelta !== 0) {
        this.dispatchPlaybackEvent({ type: "loop", action, loopDelta: signals.loopDelta });
      }
      if (signals.finishedDirection !== 0) {
        this.dispatchPlaybackEvent({ type: "finished", action, direction: signals.finishedDirection });
      }
      if (signals.eventOverflow > 0) {
        this.dispatchPlaybackEvent({ type: "overflow", action, dropped: signals.eventOverflow });
      }
      if (!wasPlaying) {
        continue;
      }
      const rootMotionTarget = this.options.rootMotionTrack ?? "root.position";
      const weight = action.getEffectiveWeight();
      if (this.options.applyRootMotion && weight > 0 && action.clip.tracks.some(track => track.target === rootMotionTarget)) {
        const looping = action.loopMode === "repeat" && action.clip.duration > 0;
        const end = looping ? previousTime + action.lastPlaybackDelta : action.time;
        const reverse = looping && end < previousTime;
        const extracted = extractRootMotion(action.clip, {
          fromTime: reverse ? end : previousTime,
          toTime: reverse ? previousTime : end,
          loop: looping,
          target: rootMotionTarget
        });
        const sample = reverse ? {
          ...extracted,
          fromTime: previousTime,
          toTime: end,
          delta: extracted.delta.map((value) => -value) as [number, number, number]
        } : extracted;
        motionSample = sample;
        for (const layer of this.layersForAction(action)) {
          if (layer.capturesTarget(rootMotionTarget)) {
            blendInto(motion, rootMotionTarget, "vector3", sample.delta, weight * layer.weight, layer.additive);
          }
        }
      }
      if (!action.playing) continue;
      const endings = action.getCurveEndings();
      const additive = action.blendMode === "additive";
      const ownRoot = actionOwnership.get(action)?.root;
      let sink = accumulators;
      if (ownRoot !== undefined) {
        let own = rooted.get(ownRoot);
        if (!own) {
          own = new Map();
          rooted.set(ownRoot, own);
        }
        sink = own;
      }
      for (const track of action.clip.tracks) {
        const sample = this.options.applyRootMotion && this.options.consumeRootMotionTrack && track.target === rootMotionTarget
          ? track.sample(0)
          : track.sample(action.time, endings);
        for (const layer of this.layersForAction(action)) {
          if (layer.capturesTarget(track.target)) {
            blendInto(sink, track.target, track.valueType, sample, weight * layer.weight, layer.additive || additive);
          }
        }
      }
    }
    if (motionSample) {
      const accumulator = motion.get(motionSample.target);
      if (accumulator) {
        const delta = finalizeTargetBlend(accumulator) as [number, number, number];
        const scale = this.options.rootMotionScale ?? 1;
        if (!Number.isFinite(scale)) throw new Error("Root motion scale must be finite.");
        const sample = { ...motionSample, delta: delta.map(value => value * scale) as [number, number, number] };
        this.target?.applyRootMotion?.(sample);
        if (this.target?.consumeRootMotion) this.target.consumeRootMotion(sample);
        else if (this.target?.position) applyRootMotion(this.target as RootMotionTarget, sample);
      }
    }
    this.values.clear();
    this.applyErrors = [];
    for (const [target, accumulator] of accumulators) {
      const value = finalizeTargetBlend(accumulator);
      this.values.set(target, value);
      try {
        this.target?.setAnimationValue?.(target, value);
      } catch (error) {
        this.applyErrors.push({
          target,
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }
    if (this.root !== undefined) this.writeRoot(this.root, accumulators);
    if (rooted.size > 0 || this.rootBindings.size > 0) {
      for (const root of new Set([...rooted.keys(), ...this.rootBindings.keys()])) {
        if (root !== this.root) this.writeRoot(root, rooted.get(root));
      }
    }
    for (const event of events) {
      for (const listener of Array.from(this.eventListeners)) {
        listener(event);
      }
    }
    return events;
  }

  getValue(target: string): AnimationValue | undefined {
    const value = this.values.get(target);
    return value === undefined ? undefined : cloneAnimationValue(value);
  }

  onEvent(listener: (event: AnimationEvent) => void): () => void {
    this.assertAlive();
    if (typeof listener !== "function") {
      throw new Error("AnimationMixer.onEvent: listener must be a function.");
    }
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /**
   * three's `mixer.addEventListener("finished" | "loop", listener)` — fires when
   * any registered action crosses its final repetition ("finished", once per
   * finish) or wraps a loop boundary ("loop", with the signed `loopDelta`).
   * Returns an unsubscribe callback.
   */
  addEventListener<K extends AnimationMixerPlaybackEventType>(
    type: K,
    listener: (event: AnimationMixerPlaybackEventMap[K]) => void
  ): () => void {
    this.assertAlive();
    if (type !== "finished" && type !== "loop" && type !== "overflow") {
      throw new Error(`AnimationMixer.addEventListener: unknown event type "${String(type)}"; expected "finished", "loop" or "overflow".`);
    }
    if (typeof listener !== "function") {
      throw new Error(`AnimationMixer.addEventListener: listener for "${type}" must be a function.`);
    }
    let listeners = this.playbackListeners.get(type);
    if (!listeners) {
      listeners = new Set();
      this.playbackListeners.set(type, listeners);
    }
    listeners.add(listener as AnimationMixerPlaybackEventListener);
    return () => this.removeEventListener(type, listener as AnimationMixerPlaybackEventListener);
  }

  removeEventListener<K extends AnimationMixerPlaybackEventType>(
    type: K,
    listener: (event: AnimationMixerPlaybackEventMap[K]) => void
  ): void {
    const listeners = this.playbackListeners.get(type);
    if (!listeners) {
      return;
    }
    listeners.delete(listener as AnimationMixerPlaybackEventListener);
    if (listeners.size === 0) {
      this.playbackListeners.delete(type);
    }
  }

  private dispatchPlaybackEvent(event: AnimationMixerPlaybackEvent): void {
    const listeners = this.playbackListeners.get(event.type);
    if (!listeners) {
      return;
    }
    for (const listener of Array.from(listeners)) {
      listener(event);
    }
  }

  snapshot(): AnimationMixerSnapshot {
    const values: Record<string, AnimationValue> = {};
    for (const [target, value] of this.values) {
      Object.defineProperty(values, target, { value: cloneAnimationValue(value), enumerable: true, writable: true, configurable: true });
    }
    return {
      timeScale: this.timeScale,
      actionCount: this.actions.length,
      actions: this.actions.map((action) => action.snapshot()),
      layers: this.layers.map((layer) => layer.snapshot()),
      values,
      applyErrors: this.applyErrors.map((error) => ({ ...error }))
    };
  }

  /**
   * Capture restorable mixer-owned state. Listeners are executable closures and
   * must be unsubscribed before capture and explicitly reattached afterwards.
   * Targets are external dependencies: pass `{ externalTarget: "rebind" }` to
   * explicitly acknowledge that the target, its callbacks and scene/position
   * will be restored by the adapter. Only its binding capabilities are recorded.
   */
  serialize(options: { readonly externalTarget?: "rebind" } = {}): AnimationMixerSnapshot {
    this.assertAlive();
    if (this.updateDepth !== 0) throw new Error("AnimationMixer.serialize: cannot capture during an update.");
    const captureOptions = mixerRecord(options, "serialization options", ["externalTarget"], []);
    if (captureOptions.externalTarget !== undefined && captureOptions.externalTarget !== "rebind") {
      throw new Error("AnimationMixer.serialize: externalTarget must be 'rebind'.");
    }
    if (this.eventListeners.size || [...this.playbackListeners.values()].some(listeners => listeners.size > 0)) {
      throw new Error("AnimationMixer.serialize: event callbacks/listeners cannot be serialized; unsubscribe and reattach them explicitly.");
    }
    if (this.target !== undefined && captureOptions.externalTarget !== "rebind") {
      throw new Error("AnimationMixer.serialize: target and its callbacks are external; explicitly request externalTarget: 'rebind'.");
    }
    const layers = this.layers.map(layer => {
      const baseWeights = mixerLayerWeights(layer);
      return {
        actionIndices: layer.actions.map(action => {
          const index = this.actions.indexOf(action);
          if (index < 0) throw new Error("AnimationMixer.serialize: layer contains an unregistered action.");
          return index;
        }),
        baseWeights: layer.actions.map(action => {
          const weight = baseWeights.get(action);
          if (weight === undefined || !Number.isFinite(weight) || weight < 0) {
            throw new Error("AnimationMixer.serialize: layer base weight is invalid.");
          }
          return weight;
        })
      };
    });
    const transition = this.inertialTransition;
    const inertialTransition = transition ? {
      from: this.actions.indexOf(transition.from), to: this.actions.indexOf(transition.to),
      elapsed: transition.elapsed, halfLife: transition.halfLife
    } : null;
    const snapshot = this.snapshot();
    const serialized: AnimationMixerSnapshot = {
      ...snapshot,
      actions: this.actions.map(action => action.serialize()),
      state: {
        version: 1,
        options: mixerOptions(this.options),
        target: mixerTarget(this.target),
        layers,
        inertialTransition,
        warnedEmptyUpdate: this.warnedEmptyUpdate,
        ...(this.time !== 0 ? { time: this.time } : {})
      }
    };
    this.prepareRestore(serialized);
    rejectMixerNegativeZero(serialized);
    return serialized;
  }

  /**
   * Restore into already registered actions and layers in their original order.
   * The target, listener registrations and external scene state are not changed.
   * Validation of every action and layer completes before anything is mutated.
   */
  restore(snapshot: AnimationMixerSnapshot): this {
    this.assertAlive();
    if (this.updateDepth !== 0) throw new Error("AnimationMixer.restore: cannot restore during an update.");
    const plan = this.prepareRestore(snapshot);
    for (let index = 0; index < this.actions.length; index++) this.actions[index]!.restore(plan.actions[index]!);
    for (let index = 0; index < this.layers.length; index++) {
      const layer = this.layers[index]!;
      const state = plan.layers[index]!;
      layer.weight = state.weight;
      layer.additive = state.additive;
      const baseWeights = mixerLayerWeights(layer);
      for (let member = 0; member < state.indices.length; member++) {
        baseWeights.set(this.actions[state.indices[member]!]!, state.baseWeights[member]!);
      }
    }
    this.timeScale = plan.timeScale;
    this.values.clear();
    for (const [target, value] of plan.values) this.values.set(target, cloneAnimationValue(value));
    this.applyErrors = plan.applyErrors.map(error => ({ ...error }));
    this.inertialTransition = plan.transition ? {
      from: this.actions[plan.transition.from]!, to: this.actions[plan.transition.to]!,
      elapsed: plan.transition.elapsed, halfLife: plan.transition.halfLife
    } : undefined;
    this.warnedEmptyUpdate = plan.warnedEmptyUpdate;
    this.time = plan.time;
    return this;
  }

  private prepareRestore(input: AnimationMixerSnapshot): MixerRestorePlan {
    const keys = ["timeScale", "actionCount", "actions", "layers", "values", "applyErrors"];
    const snapshot = mixerRecord(input, "snapshot", [...keys, "state"], keys);
    const timeScale = mixerNumber(snapshot.timeScale, "timeScale");
    const actionCount = mixerNumber(snapshot.actionCount, "actionCount", 0);
    const actionInputs = mixerArray(snapshot.actions, "actions");
    const layerInputs = mixerArray(snapshot.layers, "layers");
    if (!Number.isSafeInteger(actionCount) || actionCount !== actionInputs.length || actionCount !== this.actions.length) {
      throw new Error("AnimationMixer.restore: action count must match registered actions.");
    }
    if (layerInputs.length !== this.layers.length) throw new Error("AnimationMixer.restore: layer count must match registered layers.");
    const versioned = "state" in snapshot;
    const actions = actionInputs.map((action, index) => {
      if (versioned && (!action || typeof action !== "object" || !Object.prototype.hasOwnProperty.call(action, "state"))) {
        throw new Error("AnimationMixer.restore: versioned mixer requires complete action state.");
      }
      // A temporary action validates and normalizes each snapshot before any
      // registered action is changed, including legacy snapshots.
      return new AnimationAction(this.actions[index]!.clip).restore(action as AnimationActionSnapshot).serialize();
    });
    let layerStates: unknown[] | undefined;
    let transition: MixerRestorePlan["transition"] = null;
    let warnedEmptyUpdate = false;
    let time = 0;
    if (versioned) {
      const stateKeys = ["version", "options", "target", "layers", "inertialTransition", "warnedEmptyUpdate"];
      const state = mixerRecord(snapshot.state, "state", [...stateKeys, "time"], stateKeys);
      if ("time" in state) time = mixerNumber(state.time, "time");
      if (state.version !== 1) throw new Error("AnimationMixer.restore: unsupported state version.");
      if (JSON.stringify(mixerReadOptions(state.options)) !== JSON.stringify(mixerOptions(this.options))) {
        throw new Error("AnimationMixer.restore: mixer options do not match.");
      }
      if (JSON.stringify(mixerReadTarget(state.target)) !== JSON.stringify(mixerTarget(this.target))) {
        throw new Error("AnimationMixer.restore: external target bindings do not match.");
      }
      layerStates = mixerArray(state.layers, "layer state");
      if (layerStates.length !== layerInputs.length) throw new Error("AnimationMixer.restore: inconsistent layer state.");
      warnedEmptyUpdate = mixerBoolean(state.warnedEmptyUpdate, "warnedEmptyUpdate");
      if (state.inertialTransition !== null) {
        const record = mixerRecord(state.inertialTransition, "inertialTransition", ["from", "to", "elapsed", "halfLife"]);
        const from = mixerIndex(record.from, actions.length, "transition from");
        const to = mixerIndex(record.to, actions.length, "transition to");
        if (from === to) throw new Error("AnimationMixer.restore: transition actions must differ.");
        transition = { from, to, elapsed: mixerNumber(record.elapsed, "transition elapsed", 0), halfLife: mixerNumber(record.halfLife, "transition halfLife") };
      }
    }
    const layers = layerInputs.map((entry, index) => {
      const record = mixerRecord(entry, "layer", ["name", "weight", "additive", "mask", "actions"]);
      const layer = this.layers[index]!;
      mixerLayerWeights(layer);
      if (typeof record.name !== "string" || record.name !== layer.name) throw new Error("AnimationMixer.restore: layer names do not match.");
      const weight = mixerNumber(record.weight, "layer weight", 0);
      const additive = mixerBoolean(record.additive, "layer additive");
      const mask = mixerArray(record.mask, "layer mask");
      const names = mixerArray(record.actions, "layer actions");
      if (mask.some(value => typeof value !== "string" || value.length === 0) ||
          mask.length !== layer.mask.length || mask.some((value, member) => value !== layer.mask[member]) ||
          names.some(value => typeof value !== "string")) {
        throw new Error("AnimationMixer.restore: layer mask or action names do not match.");
      }
      let indices: number[];
      let baseWeights: number[];
      if (layerStates) {
        const savedLayer = mixerRecord(layerStates[index], "layer state", ["actionIndices", "baseWeights"]);
        indices = mixerArray(savedLayer.actionIndices, "layer actionIndices").map(value => mixerIndex(value, actions.length, "layer action index"));
        baseWeights = mixerArray(savedLayer.baseWeights, "layer baseWeights").map(value => mixerNumber(value, "layer base weight", 0));
      } else {
        // Old layer snapshots only contain names, so ambiguous names cannot be
        // rebound safely. Their original private base weights were not saved.
        indices = names.map(name => {
          const matches = actions.flatMap((action, actionIndex) => action.clipName === name ? [actionIndex] : []);
          if (matches.length !== 1) throw new Error("AnimationMixer.restore: legacy layer action name is ambiguous.");
          return matches[0]!;
        });
        baseWeights = indices.map(actionIndex => actions[actionIndex]!.weight);
      }
      if (indices.length !== names.length || baseWeights.length !== indices.length ||
          new Set(indices).size !== indices.length || layer.actions.length !== indices.length ||
          indices.some((actionIndex, member) => layer.actions[member] !== this.actions[actionIndex] || names[member] !== actions[actionIndex]!.clipName)) {
        throw new Error("AnimationMixer.restore: layer action membership does not match.");
      }
      return { weight, additive, indices, baseWeights };
    });
    const valuesRecord = mixerRecord(snapshot.values, "values");
    const values = Object.keys(valuesRecord).map(target => [target, mixerValue(valuesRecord[target], target)] as const);
    const applyErrors = mixerArray(snapshot.applyErrors, "applyErrors").map(entry => {
      const record = mixerRecord(entry, "apply error", ["target", "message"]);
      if (typeof record.target !== "string" || typeof record.message !== "string") throw new Error("AnimationMixer.restore: invalid apply error.");
      return { target: record.target, message: record.message };
    });
    return { timeScale, actions, layers, values, applyErrors, transition, warnedEmptyUpdate, time };
  }

  dispose(): void {
    this.actions.length = 0;
    this.layers.length = 0;
    this.values.clear();
    this.applyErrors = [];
    this.eventListeners.clear();
    this.playbackListeners.clear();
    this.inertialTransition = undefined;
    this.actionCache.clear();
    for (const bindings of this.rootBindings.values()) for (const entry of bindings.values()) entry.binding.unbind();
    this.rootBindings.clear();
    this.disposed = true;
  }

  private assertAlive(): void {
    if (this.disposed) {
      throw new Error("AnimationMixer has been disposed.");
    }
  }

  private assertCrossFadePair(api: string, from: AnimationAction, to: AnimationAction): void {
    if (!(from instanceof AnimationAction) || !(to instanceof AnimationAction)) {
      throw new Error(`${api}: "from" and "to" must both be AnimationAction instances.`);
    }
    if (from === to) {
      throw new Error(`${api}: "from" and "to" must be different actions; crossfading an action into itself is a no-op.`);
    }
  }

  private advanceInertialTransition(scaledDelta: number): void {
    const transition = this.inertialTransition;
    if (!transition) return;
    transition.elapsed += Math.abs(scaledDelta);
    const fromWeight = inertializedTransitionWeight(transition.elapsed, transition.halfLife);
    transition.from.weight = fromWeight;
    transition.to.weight = 1 - fromWeight;
    // Retire the transition once the source has effectively faded (offset within 1e-3).
    if (fromWeight <= 1e-3) {
      transition.from.weight = 0;
      transition.to.weight = 1;
      transition.from.stop();
      this.inertialTransition = undefined;
    }
  }

  private layersForAction(action: AnimationAction): readonly MixerLayer[] {
    if (this.layers.length === 0) {
      return UNMASKED_LAYERS;
    }
    const owningLayers = this.layers.filter((layer) => layer.actions.includes(action));
    return owningLayers.length > 0 ? owningLayers : UNMASKED_LAYERS;
  }
}

type MixerRestorePlan = {
  timeScale: number;
  actions: AnimationActionSnapshot[];
  layers: { weight: number; additive: boolean; indices: number[]; baseWeights: number[] }[];
  values: readonly (readonly [string, AnimationValue])[];
  applyErrors: AnimationApplyError[];
  transition: { from: number; to: number; elapsed: number; halfLife: number } | null;
  warnedEmptyUpdate: boolean;
  time: number;
};

function rejectMixerNegativeZero(value: unknown): void {
  if (typeof value === "number" && Object.is(value, -0)) {
    throw new Error("AnimationMixer.serialize: negative zero cannot round-trip through JSON.");
  }
  if (value && typeof value === "object") {
    for (const nested of Object.values(value)) rejectMixerNegativeZero(nested);
  }
}

function mixerRecord(value: unknown, label: string, allowed?: readonly string[], required: readonly string[] = allowed ?? []): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new Error(`AnimationMixer.restore: ${label} must be a plain object.`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Object.getOwnPropertySymbols(value).length || Object.keys(descriptors).some(key =>
    (allowed !== undefined && !allowed.includes(key)) || !("value" in descriptors[key]!) || !descriptors[key]!.enumerable)) {
    throw new Error(`AnimationMixer.restore: ${label} contains unsupported fields or callbacks.`);
  }
  if (required.some(key => !Object.prototype.hasOwnProperty.call(descriptors, key))) {
    throw new Error(`AnimationMixer.restore: ${label} is missing required fields.`);
  }
  return value as Record<string, unknown>;
}

function mixerArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || Object.getOwnPropertySymbols(value).length) {
    throw new Error(`AnimationMixer.restore: ${label} must be an array.`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Object.keys(descriptors);
  if (keys.length !== value.length + 1 || keys.some(key => key !== "length" && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length))) {
    throw new Error(`AnimationMixer.restore: ${label} contains invalid array entries.`);
  }
  for (let index = 0; index < value.length; index++) {
    const item = descriptors[String(index)];
    if (!item || !("value" in item) || !item.enumerable) throw new Error(`AnimationMixer.restore: ${label} contains invalid array entries.`);
  }
  return value;
}

function mixerNumber(value: unknown, label: string, minimum = -Infinity): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum) throw new Error(`AnimationMixer.restore: ${label} must be a finite number.`);
  return value;
}

function mixerBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`AnimationMixer.restore: ${label} must be boolean.`);
  return value;
}

function mixerIndex(value: unknown, length: number, label: string): number {
  const index = mixerNumber(value, label, 0);
  if (!Number.isSafeInteger(index) || index >= length) throw new Error(`AnimationMixer.restore: ${label} is out of range.`);
  return index;
}

function mixerValue(value: unknown, target: string): AnimationValue {
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return mixerArray(value, `value for ${target}`).map(component => mixerNumber(component, `value for ${target}`));
  throw new Error(`AnimationMixer.restore: value for ${target} is not serializable.`);
}

function mixerLayerWeights(layer: AnimationLayer): WeakMap<AnimationAction, number> {
  // AnimationLayer's applyWeight() depends on its original captured weights.
  // Keep the layer API unchanged, but explicitly capture that package-internal
  // state instead of silently substituting the current faded action weights.
  const descriptors = Object.getOwnPropertyDescriptors(layer);
  const allowed = ["name", "weight", "additive", "mask", "actions", "baseWeights"];
  if (Object.getPrototypeOf(layer) !== AnimationLayer.prototype || Object.getOwnPropertySymbols(layer).length ||
      Object.keys(descriptors).some(key => !allowed.includes(key) || !("value" in descriptors[key]!) || !descriptors[key]!.enumerable)) {
    throw new Error("AnimationMixer.serialize: custom layer behavior cannot be serialized.");
  }
  const weights = (layer as unknown as { baseWeights?: WeakMap<AnimationAction, number> }).baseWeights;
  if (!(weights instanceof WeakMap)) throw new Error("AnimationMixer.serialize: layer base weights are unavailable.");
  mixerArray(layer.actions, "layer actions");
  mixerArray(layer.mask, "layer mask");
  return weights;
}

function mixerOptions(options: AnimationMixerOptions): NonNullable<AnimationMixerSnapshot["state"]>["options"] {
  const record = mixerRecord(options, "mixer options", ["applyRootMotion", "rootMotionTrack", "rootMotionScale", "consumeRootMotionTrack"], []);
  const applyRootMotion = mixerBoolean(record.applyRootMotion ?? false, "applyRootMotion");
  const rootMotionTrack = record.rootMotionTrack ?? "root.position";
  if (typeof rootMotionTrack !== "string" || !rootMotionTrack.length) throw new Error("AnimationMixer.restore: invalid rootMotionTrack.");
  return {
    applyRootMotion,
    rootMotionTrack,
    rootMotionScale: mixerNumber(record.rootMotionScale ?? 1, "rootMotionScale"),
    consumeRootMotionTrack: mixerBoolean(record.consumeRootMotionTrack ?? false, "consumeRootMotionTrack")
  };
}

function mixerReadOptions(value: unknown): NonNullable<AnimationMixerSnapshot["state"]>["options"] {
  const record = mixerRecord(value, "options", ["applyRootMotion", "rootMotionTrack", "rootMotionScale", "consumeRootMotionTrack"]);
  return mixerOptions(record as AnimationMixerOptions);
}

function mixerTarget(target: AnimationTarget | undefined): NonNullable<AnimationMixerSnapshot["state"]>["target"] {
  if (target === undefined) return { present: false, setAnimationValue: false, applyRootMotion: false, consumeRootMotion: false, position: false };
  if (!target || typeof target !== "object") throw new Error("AnimationMixer.serialize: invalid external target.");
  const callback = (key: "setAnimationValue" | "applyRootMotion" | "consumeRootMotion"): boolean => {
    const value = target[key];
    if (value !== undefined && typeof value !== "function") throw new Error(`AnimationMixer.serialize: invalid target ${key} callback.`);
    return value !== undefined;
  };
  const position = target.position;
  if (position !== undefined && (!Array.isArray(position) || position.length !== 3 || position.some(value => !Number.isFinite(value)))) {
    throw new Error("AnimationMixer.serialize: invalid external target position.");
  }
  return {
    present: true,
    setAnimationValue: callback("setAnimationValue"),
    applyRootMotion: callback("applyRootMotion"),
    consumeRootMotion: callback("consumeRootMotion"),
    position: position !== undefined
  };
}

function mixerReadTarget(value: unknown): NonNullable<AnimationMixerSnapshot["state"]>["target"] {
  const record = mixerRecord(value, "target", ["present", "setAnimationValue", "applyRootMotion", "consumeRootMotion", "position"]);
  const target = {
    present: mixerBoolean(record.present, "target present"),
    setAnimationValue: mixerBoolean(record.setAnimationValue, "target setAnimationValue"),
    applyRootMotion: mixerBoolean(record.applyRootMotion, "target applyRootMotion"),
    consumeRootMotion: mixerBoolean(record.consumeRootMotion, "target consumeRootMotion"),
    position: mixerBoolean(record.position, "target position")
  };
  if (!target.present && (target.setAnimationValue || target.applyRootMotion || target.consumeRootMotion || target.position)) {
    throw new Error("AnimationMixer.restore: missing external target.");
  }
  return target;
}

const UNMASKED_LAYER: MixerLayer = {
  name: "default",
  weight: 1,
  additive: false,
  mask: [],
  actions: [],
  capturesTarget: () => true,
  snapshot: () => ({ name: "default", weight: 1, additive: false, mask: [], actions: [] })
};
const UNMASKED_LAYERS: readonly MixerLayer[] = [UNMASKED_LAYER];

function blendInto(accumulators: Map<string, TargetAccumulator>, target: string, type: string, value: AnimationValue, weight: number, additive: boolean): void {
  if (weight <= 0) {
    return;
  }
  const current = accumulators.get(target);
  if (!current) {
    const accumulator: TargetAccumulator = { type };
    if (additive) {
      accumulator.additive = additiveContribution(type, value, weight);
    } else {
      accumulator.base = { value: cloneAnimationValue(value), weight, type };
    }
    accumulators.set(target, accumulator);
    return;
  }
  if (current.type !== type) {
    throw new Error(`Cannot blend ${type} animation track into existing ${current.type} target ${target}.`);
  }
  if (additive) {
    current.additive = current.additive === undefined
      ? additiveContribution(type, value, weight)
      : combineAdditive(type, current.additive, value, weight);
    return;
  }
  if (!current.base) {
    current.base = { value: cloneAnimationValue(value), weight, type };
    return;
  }
  blendBase(current.base, type, value, weight);
}

function blendBase(current: WeightedAccumulator, type: string, value: AnimationValue, weight: number): void {
  if (type === "boolean" || type === "string") {
    // A discrete switch occurs halfway through the incoming contribution.
    if (weight >= current.weight) current.value = value;
    current.weight += weight;
    return;
  }
  // T1.11 — facade routes through the pose-mixer's kernels under the sub-flag;
  // the legacy body below survives only for flag removal.
  if (poseMixerBlendEnabled()) {
    blendBaseValue(current, type, value, weight);
    return;
  }
  const total = current.weight + weight;
  const t = weight / total;
  if (type === "scalar") {
    current.value = (current.value as number) + ((value as number) - (current.value as number)) * t;
  } else if (type === "vector3" || type === "color") {
    const a = current.value as [number, number, number];
    const b = value as [number, number, number];
    current.value = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  } else if (type === "quaternion") {
    current.value = slerpQuat(current.value as [number, number, number, number], value as [number, number, number, number], t);
  } else if (type === "number-array") {
    const a = current.value as readonly number[];
    const b = value as readonly number[];
    if (a.length !== b.length) {
      throw new Error("Cannot blend number-array animation values with different lengths.");
    }
    current.value = a.map((component, index) => component + (b[index]! - component) * t);
  } else {
    current.value = cloneAnimationValue(value);
  }
  current.weight = total;
}

function finalizeTargetBlend(accumulator: TargetAccumulator): AnimationValue {
  const base = accumulator.base
    ? finalizeBaseBlend(accumulator.base)
    : accumulator.additive !== undefined
      ? additiveNeutral(accumulator.type, accumulator.additive)
      : undefined;
  if (base === undefined) {
    throw new Error("Animation target accumulator has no sampled value.");
  }
  if (accumulator.additive === undefined) {
    return base;
  }
  return applyAdditive(accumulator.type, base, accumulator.additive);
}

/** glTF track property names and the scene-node properties they mean. */
const PROPERTY_ALIASES: Readonly<Record<string, string>> = { translation: "position", rotation: "quaternion", weights: "morphTargetInfluences" };

/**
 * Finds the property a track drives under a root. Tried in order, the first that resolves wins:
 * the track name as written; the same with a glTF property name mapped to the scene-node property
 * (`translation` to `position`, `rotation` to `quaternion`, `weights` to `morphTargetInfluences`);
 * then both again with everything before the last `.` taken as the literal node name, for names
 * that contain a path delimiter such as `mixamorig:Hips`.
 */
function resolveRootBinding(root: PropertyBindingNode | AnimationObjectGroupLike, path: string): PropertyBindingLike {
  const standard = PropertyBinding.create(root, path);
  if ("isAnimationObjectGroup" in root && root.isAnimationObjectGroup) return standard;
  const node = root as PropertyBindingNode;
  const resolves = (binding: PropertyBindingLike): boolean => {
    try { return binding.getValue() !== undefined; } catch { return false; }
  };
  if (resolves(standard)) return standard;
  const attempts: (() => PropertyBindingLike | undefined)[] = [];
  const withAlias = (base: PropertyBindingNode, track: string): PropertyBindingLike | undefined => {
    const parsed = parseTrackName(track);
    const alias = PROPERTY_ALIASES[parsed.propertyName];
    return alias === undefined || parsed.objectName !== undefined ? undefined : new PropertyBinding(base, track, { ...parsed, propertyName: alias });
  };
  attempts.push(() => withAlias(node, path));
  const lastDot = path.lastIndexOf(".");
  if (lastDot > 0) {
    const literalName = path.slice(0, lastDot);
    const property = `.${path.slice(lastDot + 1)}`;
    const literal = findNodeByExactName(node, literalName);
    if (literal) {
      attempts.push(() => new PropertyBinding(literal, property));
      attempts.push(() => withAlias(literal, property));
    }
  }
  for (const attempt of attempts) {
    let candidate: PropertyBindingLike | undefined;
    try { candidate = attempt(); } catch { candidate = undefined; }
    if (candidate && resolves(candidate)) return candidate;
  }
  return standard;
}

function findNodeByExactName(root: PropertyBindingNode, name: string): PropertyBindingNode | undefined {
  const pending: PropertyBindingNode[] = [root, ...(root.skeleton?.bones ?? [])];
  const seen = new Set<PropertyBindingNode>();
  while (pending.length) {
    const candidate = pending.pop()!;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (candidate.name === name) return candidate;
    for (const child of candidate.children ?? []) pending.push(child);
  }
  return undefined;
}

/**
 * Root-bound finalization: where the normal-blended actions weigh less than 1 in total, the
 * object's own value fills the rest, and additive actions are added on top of that.
 */
function finalizeRootBlend(accumulator: TargetAccumulator, original: AnimationValue | undefined): AnimationValue {
  const rest = original !== undefined && sameShape(accumulator.type, original) ? original : undefined;
  let base: AnimationValue;
  if (accumulator.base) {
    const weight = accumulator.base.weight;
    if (weight < 1 && rest !== undefined && sameLength(rest, accumulator.base.value)) {
      const mixed: WeightedAccumulator = { value: cloneAnimationValue(rest), weight: 1 - weight, type: accumulator.type };
      blendBase(mixed, accumulator.type, accumulator.base.value, weight);
      base = finalizeBaseBlend(mixed);
    } else {
      base = finalizeBaseBlend(accumulator.base);
    }
  } else if (rest !== undefined && sameLength(rest, accumulator.additive!)) {
    base = cloneAnimationValue(rest);
  } else {
    base = additiveNeutral(accumulator.type, accumulator.additive!);
  }
  return accumulator.additive === undefined ? base : applyAdditive(accumulator.type, base, accumulator.additive);
}

function sameShape(type: string, value: AnimationValue): boolean {
  if (type === "scalar") return typeof value === "number";
  if (type === "boolean" || type === "string") return typeof value === type;
  return Array.isArray(value);
}

function sameLength(a: AnimationValue, b: AnimationValue): boolean {
  return !Array.isArray(a) || (Array.isArray(b) && a.length === b.length);
}

function finalizeBaseBlend(accumulator: WeightedAccumulator): AnimationValue {
  if (accumulator.type === "quaternion") {
    return normalizeQuat(accumulator.value as [number, number, number, number]);
  }
  return cloneAnimationValue(accumulator.value);
}

function additiveContribution(type: string, value: AnimationValue, weight: number): AnimationValue {
  if (poseMixerBlendEnabled()) {
    return additiveContributionValue(type, value, weight);
  }
  if (type === "scalar") {
    return (value as number) * weight;
  }
  if (type === "vector3" || type === "color") {
    const vector = value as [number, number, number];
    return [vector[0] * weight, vector[1] * weight, vector[2] * weight];
  }
  if (type === "number-array") {
    return (value as readonly number[]).map((component) => component * weight);
  }
  if (type === "quaternion") {
    return slerpQuat([0, 0, 0, 1], normalizeQuat(value as [number, number, number, number]), weight);
  }
  throw new Error("Additive animation layers require numeric, vector, quaternion, or number-array tracks.");
}

function combineAdditive(type: string, current: AnimationValue, value: AnimationValue, weight: number): AnimationValue {
  return applyAdditive(type, current, additiveContribution(type, value, weight));
}

function applyAdditive(type: string, base: AnimationValue, delta: AnimationValue): AnimationValue {
  if (type === "scalar") {
    return (base as number) + (delta as number);
  }
  if (type === "vector3" || type === "color") {
    const a = base as [number, number, number];
    const b = delta as [number, number, number];
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  }
  if (type === "number-array") {
    const a = base as readonly number[];
    const b = delta as readonly number[];
    if (a.length !== b.length) {
      throw new Error("Cannot add number-array animation values with different lengths.");
    }
    return a.map((component, index) => component + b[index]!);
  }
  if (type === "quaternion") {
    return normalizeQuat(multiplyQuat(base as [number, number, number, number], delta as [number, number, number, number]));
  }
  throw new Error("Additive animation layers require numeric, vector, quaternion, or number-array tracks.");
}

function additiveNeutral(type: string, value: AnimationValue): AnimationValue {
  if (type === "scalar") {
    return 0;
  }
  if (type === "vector3" || type === "color") {
    return [0, 0, 0];
  }
  if (type === "number-array") {
    return (value as readonly number[]).map(() => 0);
  }
  if (type === "quaternion") {
    return [0, 0, 0, 1];
  }
  throw new Error("Additive animation layers require numeric, vector, quaternion, or number-array tracks.");
}

function multiplyQuat(a: [number, number, number, number], b: [number, number, number, number]): [number, number, number, number] {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ];
}

/** Standalone access to the same normal, rest-pose and additive kernels used by root actions. */
export function createPropertyAccumulator(binding: PropertyBindingLike, type: import("./AnimationTrack.js").TrackValueType, size: number) {
  const width = type === "quaternion" ? 4 : type === "color" || type === "vector3" ? 3 : type === "number-array" ? size : 1;
  if (!Number.isSafeInteger(size) || size < 1 || width !== size) throw new RangeError("Invalid property accumulator width.");
  const frame = new Map<string, TargetAccumulator>();
  let original: AnimationValue | undefined;
  function validate(value: AnimationValue | undefined): asserts value is AnimationValue {
    if (value === undefined || !sameShape(type, value) || (Array.isArray(value)
      ? value.length !== size || !value.every(Number.isFinite)
      : typeof value === "number" && !Number.isFinite(value))) throw new TypeError("Invalid property sample.");
  }
  function save(): void {
    const value = binding.getValue();
    validate(value);
    original = cloneAnimationValue(value);
    frame.clear();
  }
  function accumulate(value: AnimationValue, weight = 1, additive = false): void {
    validate(value);
    if (!Number.isFinite(weight) || weight < 0) throw new RangeError("Invalid sample weight.");
    if (original === undefined) save();
    blendInto(frame, "", type, value, weight, additive);
  }
  function restore(): void {
    frame.clear();
    if (original !== undefined) binding.setValue(cloneAnimationValue(original));
  }
  return {
    save, restore, accumulate,
    accumulateAdditive(value: AnimationValue, weight = 1) { accumulate(value, weight, true); },
    apply() {
      const sample = frame.get("");
      if (!sample) return restore();
      const value = finalizeRootBlend(sample, original);
      frame.clear();
      binding.setValue(value);
    }
  };
}
