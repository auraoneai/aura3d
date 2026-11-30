import { AnimationClip } from "./AnimationClip.js";
import { AnimationTrack, NumberKeyframeTrack, type TrackValueType } from "./AnimationTrack.js";
import type { AnimationValue, InterpolationMode, Keyframe } from "./Keyframe.js";
import { optimizeTrack, trimTrack, validateTrack } from "./trackEditing.js";

/**
 * Finds a clip by name in a list of clips, or in the `animations` of an object.
 *
 * @example
 * import { AnimationClip, findClipByName } from "@aura3d/engine/animation";
 *
 * declare const model: { animations: AnimationClip[] };
 * const walk = findClipByName(model.animations, "Walk");
 */
export function findClipByName(source: readonly AnimationClip[] | { readonly animations?: readonly AnimationClip[] }, name: string): AnimationClip | undefined {
  const clips = Array.isArray(source) ? source : (source as { readonly animations?: readonly AnimationClip[] }).animations ?? [];
  return clips.find(clip => clip.name === name);
}

/**
 * A clip whose duration is exactly the end of its last keyframe. Use it after editing tracks.
 *
 * @example
 * import { AnimationClip, resetClipDuration } from "@aura3d/engine/animation";
 *
 * declare const clip: AnimationClip;
 * const tight = resetClipDuration(clip);
 */
export function resetClipDuration(clip: AnimationClip): AnimationClip {
  const duration = clip.tracks.reduce((longest, track) => Math.max(longest, track.duration), 0);
  if (duration === clip.duration) return clip;
  return new AnimationClip({ name: clip.name, duration, tracks: clip.tracks, events: clip.events.filter(event => event.time <= duration) });
}

/**
 * A clip whose tracks keep only the keyframes inside its duration. Use it after shortening a
 * clip's duration without touching its tracks.
 *
 * @example
 * import { AnimationClip, trimClipTracks } from "@aura3d/engine/animation";
 *
 * declare const clip: AnimationClip;
 * const trimmed = trimClipTracks(clip);
 */
export function trimClipTracks(clip: AnimationClip): AnimationClip {
  const tracks = clip.tracks.map(track => trimTrack(track, 0, clip.duration));
  if (tracks.every((track, index) => track === clip.tracks[index])) return clip;
  return new AnimationClip({ name: clip.name, duration: clip.duration, tracks, events: clip.events });
}

/**
 * True when every track of the clip can be sampled.
 *
 * @example
 * import { AnimationClip, validateClip } from "@aura3d/engine/animation";
 *
 * declare const clip: AnimationClip;
 * if (!validateClip(clip)) console.warn(`clip ${clip.name} has a broken track`);
 */
export function validateClip(clip: AnimationClip): boolean {
  return clip.tracks.every(track => validateTrack(track));
}

/**
 * A clip without the keyframes that do not change its curves (see `optimizeTrack`).
 *
 * @example
 * import { AnimationClip, optimizeClip } from "@aura3d/engine/animation";
 *
 * declare const clip: AnimationClip;
 * const lean = optimizeClip(clip);
 */
export function optimizeClip(clip: AnimationClip): AnimationClip {
  const tracks = clip.tracks.map(track => optimizeTrack(track));
  if (tracks.every((track, index) => track === clip.tracks[index])) return clip;
  return new AnimationClip({ name: clip.name, duration: clip.duration, tracks, events: clip.events });
}

/**
 * A copy of a clip that shares no track data with the original.
 *
 * @example
 * import { AnimationClip, cloneClip } from "@aura3d/engine/animation";
 *
 * declare const clip: AnimationClip;
 * const copy = cloneClip(clip, "Walk (copy)");
 */
export function cloneClip(clip: AnimationClip, name = clip.name): AnimationClip {
  return new AnimationClip({
    name,
    duration: clip.duration,
    tracks: clip.tracks.map(track => track.clone()),
    events: clip.events.map(event => ({ ...event }))
  });
}

/**
 * A morph target as a clip sequence sees it: only the name is used.
 *
 * @example
 * import { type MorphTargetSequenceEntry } from "@aura3d/engine/animation";
 *
 * const targets: MorphTargetSequenceEntry[] = [{ name: "smile_001" }, { name: "smile_002" }];
 */
export interface MorphTargetSequenceEntry {
  readonly name: string;
}

/**
 * Builds a clip that plays a list of morph targets one after another, like frames of a flip-book:
 * each target fades up to 1 while the previous one fades to 0. The clip writes
 * `.morphTargetInfluences[<target name>]`, so play it on the object that owns the targets.
 * With `noLoop` the last frame is held; otherwise the sequence ends by fading back to the first
 * frame so it loops without a jump.
 *
 * @example
 * import { AnimationMixer, createClipFromMorphTargetSequence } from "@aura3d/engine/animation";
 *
 * declare const mixer: AnimationMixer;
 * declare const face: { name: string; morphTargetDictionary: Record<string, number>; morphTargetInfluences: number[] };
 * const blink = createClipFromMorphTargetSequence("blink", [{ name: "open" }, { name: "half" }, { name: "shut" }], 12);
 * mixer.clipAction(blink, face).play();
 */
export function createClipFromMorphTargetSequence(name: string, sequence: readonly MorphTargetSequenceEntry[], fps: number, noLoop = false): AnimationClip {
  if (sequence.length === 0) throw new Error("createClipFromMorphTargetSequence: the sequence is empty.");
  if (!Number.isFinite(fps) || fps <= 0) throw new Error("createClipFromMorphTargetSequence: fps must be finite and positive.");
  const count = sequence.length;
  const tracks = sequence.map((target, index) => {
    // One frame per target: full at its own frame, zero at the frames either side.
    const frames = new Map<number, number>();
    const key = (frame: number, value: number): void => { frames.set(frame, Math.max(frames.get(frame) ?? 0, value)); };
    if (count > 1) {
      key((index + count - 1) % count, 0);
      key((index + 1) % count, 0);
    }
    key(index, 1);
    // A target keyed at the first frame gets the same value at the loop point, so the
    // sequence wraps without a jump.
    if (!noLoop && frames.has(0)) key(count, frames.get(0)!);
    const ordered = [...frames].sort((a, b) => a[0] - b[0]);
    return NumberKeyframeTrack(
      `.morphTargetInfluences[${escapeTrackSegment(target.name)}]`,
      ordered.map(([frame]) => frame / fps),
      ordered.map(([, value]) => value)
    );
  });
  return new AnimationClip({ name, tracks });
}

/**
 * Groups morph targets whose names end in a frame number (`walk_001`, `walk_002`, `run_001`...)
 * and builds one clip per group with `createClipFromMorphTargetSequence`. A clip is named after
 * its group without the number and without a trailing `_` or `-` (`walk`, `run`). Targets without
 * a trailing number are skipped.
 *
 * @example
 * import { createClipsFromMorphTargetSequences, findClipByName, type MorphTargetSequenceEntry } from "@aura3d/engine/animation";
 *
 * declare const mesh: { morphTargets: MorphTargetSequenceEntry[] };
 * const clips = createClipsFromMorphTargetSequences(mesh.morphTargets, 24);
 * const walk = findClipByName(clips, "walk");
 */
export function createClipsFromMorphTargetSequences(morphTargets: readonly MorphTargetSequenceEntry[], fps: number, noLoop = false): AnimationClip[] {
  const groups = new Map<string, MorphTargetSequenceEntry[]>();
  for (const target of morphTargets) {
    const digits = target.name.length - target.name.replace(/\d+$/, "").length;
    if (digits === 0 || digits === target.name.length) continue;
    const stem = target.name.slice(0, target.name.length - digits);
    const group = stem.replace(/[_-]+$/, "") || stem;
    let entries = groups.get(group);
    if (!entries) {
      entries = [];
      groups.set(group, entries);
    }
    entries.push(target);
  }
  return [...groups].map(([group, entries]) => createClipFromMorphTargetSequence(group, entries, fps, noLoop));
}

function escapeTrackSegment(name: string): string {
  // Brackets, quotes and backslashes are delimiters inside a track-name accessor.
  return /[\[\]"'\\.]/.test(name) ? `"${name.replace(/[\\"]/g, "\\$&")}"` : name;
}

/**
 * One keyframe of a hand-written or exported animation: a time and any number of named values.
 *
 * @example
 * import { type FlatKeyframeSource } from "@aura3d/engine/animation";
 *
 * const keys: FlatKeyframeSource[] = [{ time: 0, pos: [0, 0, 0] }, { time: 1, pos: [1, 2, 3] }];
 */
export interface FlatKeyframeSource {
  readonly time: number;
  readonly [property: string]: unknown;
}

/**
 * Collects one property from a list of keyframe objects into parallel `times` and flat `values`
 * arrays, ready for a track builder. Keyframes that lack the property are skipped. A value may be
 * a number, an array of numbers, or an object with `toArray()`.
 *
 * @example
 * import { flattenJSON, VectorKeyframeTrack } from "@aura3d/engine/animation";
 *
 * const times: number[] = [];
 * const values: number[] = [];
 * flattenJSON([{ time: 0, pos: [0, 0, 0] }, { time: 1, pos: [1, 2, 3] }], times, values, "pos");
 * const track = VectorKeyframeTrack("hand.position", times, values);
 */
export function flattenJSON(jsonKeys: readonly FlatKeyframeSource[], times: number[], values: (number | boolean | string)[], valuePropertyName: string): void {
  for (const key of jsonKeys) {
    const value = key[valuePropertyName];
    if (value === undefined || value === null) continue;
    if (typeof key.time !== "number" || !Number.isFinite(key.time)) throw new Error("flattenJSON: every keyframe needs a finite time.");
    if (Array.isArray(value)) {
      times.push(key.time);
      values.push(...(value as number[]));
    } else if (typeof (value as { toArray?: unknown }).toArray === "function") {
      times.push(key.time);
      values.push(...Array.from((value as { toArray(): ArrayLike<number> }).toArray()));
    } else if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
      times.push(key.time);
      values.push(value);
    } else {
      throw new Error(`flattenJSON: "${valuePropertyName}" must be a number, boolean, string, array or an object with toArray().`);
    }
  }
}

const vectorTrack = (target: string, valueType: TrackValueType, keyframes: readonly Keyframe[], interpolation?: InterpolationMode): AnimationTrack =>
  new AnimationTrack({ target, valueType, keyframes: keyframes.map(key => ({ ...key, ...(interpolation ? { interpolation } : {}) })) });

const AXIS_INDEX = { x: 0, y: 1, z: 2 } as const;

/**
 * Ready-made clips for simple object motion. Each clip animates the object it is played on
 * (`mixer.clipAction(clip, object)`), using its `quaternion`, `scale`, `position` and `visible`
 * properties and its material's `color`.
 *
 * @example
 * import { AnimationClipCreator, AnimationMixer } from "@aura3d/engine/animation";
 *
 * declare const mixer: AnimationMixer;
 * declare const propeller: { name: string; rotation: [number, number, number, number] };
 * const spin = AnimationClipCreator.createRotationAnimation(4, "y");
 * mixer.clipAction(spin, propeller).play();
 */
export const AnimationClipCreator = {
  /**
   * One full turn about an axis in `period` seconds.
   *
   * @example
   * import { AnimationClipCreator } from "@aura3d/engine/animation";
   *
   * const spin = AnimationClipCreator.createRotationAnimation(2, "z");
   */
  createRotationAnimation(period: number, axis: "x" | "y" | "z" = "x"): AnimationClip {
    assertPositive(period, "createRotationAnimation: period");
    const at = (fraction: number): [number, number, number, number] => {
      const half = Math.PI * fraction; // half of the turn angle
      const q: [number, number, number, number] = [0, 0, 0, Math.cos(half)];
      q[AXIS_INDEX[axis]] = Math.sin(half);
      return q;
    };
    // Five keys so no segment is half a turn or more, which slerp could take either way round.
    const keyframes = [0, 0.25, 0.5, 0.75, 1].map(fraction => ({ time: fraction * period, value: at(fraction) as AnimationValue }));
    return new AnimationClip({ name: `rotate.${axis}`, duration: period, tracks: [vectorTrack(".quaternion", "quaternion", keyframes)] });
  },

  /**
   * Stretches the object to twice its size along one axis over `period` seconds.
   *
   * @example
   * import { AnimationClipCreator } from "@aura3d/engine/animation";
   *
   * const stretch = AnimationClipCreator.createScaleAxisAnimation(1, "y");
   */
  createScaleAxisAnimation(period: number, axis: "x" | "y" | "z" = "x"): AnimationClip {
    assertPositive(period, "createScaleAxisAnimation: period");
    return new AnimationClip({
      name: `scale.${axis}`, duration: period,
      tracks: [NumberKeyframeTrack(`.scale[${axis}]`, [0, period], [1, 2])]
    });
  },

  /**
   * Jitters the object's position within `shakeScale` on each axis for `duration` seconds, ten
   * keys a second. The pattern is fixed, so the same arguments always give the same clip, and it
   * starts and ends at the origin so it loops.
   *
   * @example
   * import { AnimationClipCreator } from "@aura3d/engine/animation";
   *
   * const shake = AnimationClipCreator.createShakeAnimation(1, [0.2, 0.1, 0]);
   */
  createShakeAnimation(duration: number, shakeScale: readonly [number, number, number]): AnimationClip {
    assertPositive(duration, "createShakeAnimation: duration");
    const steps = Math.max(2, Math.round(duration * 10));
    const keyframes: Keyframe[] = [];
    for (let step = 0; step <= steps; step++) {
      // A fixed low-discrepancy pattern in [-1, 1], zero at both ends so the clip loops.
      const edge = step === 0 || step === steps;
      // Adding 0 turns a negative zero (a zero scale times a negative wobble) into a plain zero,
      // which JSON and the action serializer can represent.
      const wobble = (seed: number, scale: number): number => edge ? 0 : (((step * seed) % 1) * 2 - 1) * scale + 0;
      keyframes.push({
        time: duration * step / steps,
        value: [wobble(0.6180339887, shakeScale[0]), wobble(0.7548776662, shakeScale[1]), wobble(0.5698402909, shakeScale[2])]
      });
    }
    return new AnimationClip({ name: "shake", duration, tracks: [vectorTrack(".position", "vector3", keyframes)] });
  },

  /**
   * Grows and shrinks the object between 1 and `1 + pulseScale`, `duration` seconds long.
   *
   * @example
   * import { AnimationClipCreator } from "@aura3d/engine/animation";
   *
   * const pulse = AnimationClipCreator.createPulsationAnimation(2, 0.25);
   */
  createPulsationAnimation(duration: number, pulseScale: number): AnimationClip {
    assertPositive(duration, "createPulsationAnimation: duration");
    const steps = Math.max(2, Math.round(duration * 10));
    const keyframes: Keyframe[] = [];
    for (let step = 0; step <= steps; step++) {
      const scale = 1 + pulseScale * (step % 2 === 1 ? 1 : 0);
      keyframes.push({ time: duration * step / steps, value: [scale, scale, scale] });
    }
    return new AnimationClip({ name: "pulse", duration, tracks: [vectorTrack(".scale", "vector3", keyframes)] });
  },

  /**
   * Hides the object after `duration` seconds and shows it again at the end of the clip.
   *
   * @example
   * import { AnimationClipCreator } from "@aura3d/engine/animation";
   *
   * const blink = AnimationClipCreator.createVisibilityAnimation(0.5);
   */
  createVisibilityAnimation(duration: number): AnimationClip {
    assertPositive(duration, "createVisibilityAnimation: duration");
    return new AnimationClip({
      name: "visibility", duration: duration * 2,
      tracks: [new AnimationTrack({ target: ".visible", valueType: "boolean", keyframes: [
        { time: 0, value: true, interpolation: "step" }, { time: duration, value: false, interpolation: "step" }, { time: duration * 2, value: true, interpolation: "step" }
      ] })]
    });
  },

  /**
   * Steps a material's colour through `colors`, `duration` seconds in total.
   *
   * @example
   * import { AnimationClipCreator } from "@aura3d/engine/animation";
   *
   * const flash = AnimationClipCreator.createMaterialColorAnimation(2, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
   */
  createMaterialColorAnimation(duration: number, colors: readonly (readonly [number, number, number])[]): AnimationClip {
    assertPositive(duration, "createMaterialColorAnimation: duration");
    if (colors.length === 0) throw new Error("createMaterialColorAnimation: at least one colour is required.");
    const step = colors.length > 1 ? duration / (colors.length - 1) : duration;
    const keyframes = colors.map((color, index) => ({ time: index * step, value: [color[0], color[1], color[2]] as AnimationValue }));
    return new AnimationClip({ name: "colorDiffuse", duration, tracks: [vectorTrack(".material.color", "color", keyframes)] });
  }
} as const;

function assertPositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`AnimationClipCreator.${label} must be finite and positive.`);
}
