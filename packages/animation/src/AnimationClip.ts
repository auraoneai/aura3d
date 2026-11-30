import type { AnimationEventMarker } from "./AnimationEvents.js";
import { AnimationTrack, type SerializedAnimationTrack } from "./AnimationTrack.js";
import {
  cloneClip, createClipFromMorphTargetSequence, createClipsFromMorphTargetSequences, findClipByName, optimizeClip,
  resetClipDuration, trimClipTracks, validateClip, type MorphTargetSequenceEntry
} from "./clipHelpers.js";

export type AnimationClipDescriptor = {
  readonly name: string;
  readonly duration?: number;
  readonly tracks: readonly AnimationTrack[];
  readonly events?: readonly AnimationEventMarker[];
};

export type SerializedAnimationClip = {
  readonly name: string;
  readonly duration: number;
  readonly tracks: readonly SerializedAnimationTrack[];
  readonly events: readonly AnimationEventMarker[];
};

export class AnimationClip {
  readonly name: string;
  readonly tracks: readonly AnimationTrack[];
  readonly events: readonly AnimationEventMarker[];
  readonly duration: number;

  constructor(descriptor: AnimationClipDescriptor) {
    if (descriptor.name.trim().length === 0) {
      throw new Error("AnimationClip name cannot be empty.");
    }
    this.name = descriptor.name;
    this.tracks = [...descriptor.tracks];
    this.events = [...(descriptor.events ?? [])].sort((a, b) => a.time - b.time || a.name.localeCompare(b.name));
    const trackDuration = this.tracks.reduce((duration, track) => Math.max(duration, track.duration), 0);
    this.duration = descriptor.duration ?? trackDuration;
    if (!Number.isFinite(this.duration) || this.duration < 0) {
      throw new Error("AnimationClip duration must be finite and non-negative.");
    }
    if (this.duration < trackDuration) {
      throw new Error("AnimationClip duration cannot be shorter than its tracks.");
    }
    for (const event of this.events) {
      if (!Number.isFinite(event.time) || event.time < 0 || event.time > this.duration) {
        throw new Error(`Animation event ${event.name} is outside clip duration.`);
      }
    }
  }

  toJSON(): SerializedAnimationClip {
    return {
      name: this.name,
      duration: this.duration,
      tracks: this.tracks.map((track) => track.toJSON()),
      events: this.events.map((event) => ({ ...event }))
    };
  }

  /**
   * A copy that shares no track data with this clip.
   *
   * @example
   * import { AnimationClip } from "@aura3d/engine/animation";
   *
   * declare const clip: AnimationClip;
   * const copy = clip.clone();
   */
  clone(): AnimationClip { return cloneClip(this); }

  /**
   * A clip without the keyframes that do not change its curves.
   *
   * @example
   * import { AnimationClip } from "@aura3d/engine/animation";
   *
   * declare const clip: AnimationClip;
   * const lean = clip.optimize();
   */
  optimize(): AnimationClip { return optimizeClip(this); }

  /**
   * True when every track can be sampled.
   *
   * @example
   * import { AnimationClip } from "@aura3d/engine/animation";
   *
   * declare const clip: AnimationClip;
   * if (!clip.validate()) console.warn(clip.name);
   */
  validate(): boolean { return validateClip(this); }

  /**
   * A clip whose tracks keep only the keyframes inside its duration.
   *
   * @example
   * import { AnimationClip } from "@aura3d/engine/animation";
   *
   * declare const clip: AnimationClip;
   * const trimmed = clip.trim();
   */
  trim(): AnimationClip { return trimClipTracks(this); }

  /**
   * A clip whose duration is exactly the end of its last keyframe.
   *
   * @example
   * import { AnimationClip } from "@aura3d/engine/animation";
   *
   * declare const clip: AnimationClip;
   * const tight = clip.resetDuration();
   */
  resetDuration(): AnimationClip { return resetClipDuration(this); }

  /**
   * Finds a clip by name in a list of clips or in an object's `animations`.
   *
   * @example
   * import { AnimationClip } from "@aura3d/engine/animation";
   *
   * declare const model: { animations: AnimationClip[] };
   * const walk = AnimationClip.findByName(model.animations, "Walk");
   */
  static findByName(source: readonly AnimationClip[] | { readonly animations?: readonly AnimationClip[] }, name: string): AnimationClip | undefined {
    return findClipByName(source, name);
  }

  /**
   * Builds a clip from serialized clip data. Same as `fromJSON`.
   *
   * @example
   * import { AnimationClip } from "@aura3d/engine/animation";
   *
   * declare const text: string;
   * const clip = AnimationClip.parse(JSON.parse(text));
   */
  static parse(serialized: SerializedAnimationClip): AnimationClip { return AnimationClip.fromJSON(serialized); }

  /**
   * Builds a clip that plays morph targets one after another. See `createClipFromMorphTargetSequence`.
   *
   * @example
   * import { AnimationClip } from "@aura3d/engine/animation";
   *
   * const blink = AnimationClip.createFromMorphTargetSequence("blink", [{ name: "open" }, { name: "shut" }], 12);
   */
  static createFromMorphTargetSequence(name: string, sequence: readonly MorphTargetSequenceEntry[], fps: number, noLoop = false): AnimationClip {
    return createClipFromMorphTargetSequence(name, sequence, fps, noLoop);
  }

  /**
   * Builds one clip per numbered group of morph targets. See `createClipsFromMorphTargetSequences`.
   *
   * @example
   * import { AnimationClip, type MorphTargetSequenceEntry } from "@aura3d/engine/animation";
   *
   * declare const mesh: { morphTargets: MorphTargetSequenceEntry[] };
   * const clips = AnimationClip.createClipsFromMorphTargetSequences(mesh.morphTargets, 24);
   */
  static createClipsFromMorphTargetSequences(morphTargets: readonly MorphTargetSequenceEntry[], fps: number, noLoop = false): AnimationClip[] {
    return createClipsFromMorphTargetSequences(morphTargets, fps, noLoop);
  }

  static fromJSON(serialized: SerializedAnimationClip): AnimationClip {
    return new AnimationClip({
      name: serialized.name,
      duration: serialized.duration,
      tracks: serialized.tracks.map((track) => AnimationTrack.fromJSON(track)),
      events: serialized.events
    });
  }
}
