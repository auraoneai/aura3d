import { AnimationTrack } from "./AnimationTrack.js";
import { cloneAnimationValue, type AnimationValue, type InterpolationMode, type Keyframe } from "./Keyframe.js";

function rebuild<T extends AnimationValue>(track: AnimationTrack<T>, keyframes: readonly Keyframe<T>[]): AnimationTrack<T> {
  return new AnimationTrack<T>({
    target: track.target,
    valueType: track.valueType,
    ...(track.valueType === "number-array" ? { valueSize: track.valueSize } : {}),
    keyframes,
    ...(track.interpolant !== undefined ? { interpolant: track.interpolant } : {})
  });
}

const scaleTangent = <T extends AnimationValue>(tangent: T | undefined, factor: number): T | undefined => {
  if (tangent === undefined) return undefined;
  if (typeof tangent === "number") return (tangent * factor) as T;
  return (Array.isArray(tangent) ? tangent.map(component => component * factor) : tangent) as T;
};

/**
 * Moves every keyframe of a track by `offset` seconds and returns the new track.
 *
 * @example
 * import { AnimationTrack, shiftTrack } from "@aura3d/engine/animation";
 *
 * declare const track: AnimationTrack<number>;
 * const later = shiftTrack(track, 0.5); // keys at 0 and 1 are now at 0.5 and 1.5
 */
export function shiftTrack<T extends AnimationValue>(track: AnimationTrack<T>, offset: number): AnimationTrack<T> {
  if (!Number.isFinite(offset)) throw new Error("shiftTrack: offset must be finite.");
  if (offset === 0) return track;
  if (track.keyframes[0]!.time + offset < 0) throw new Error("shiftTrack: the first keyframe would move before time 0.");
  return rebuild(track, track.keyframes.map(key => ({ ...key, time: key.time + offset })));
}

/**
 * Multiplies every keyframe time by `factor` (2 plays the track at half speed) and returns the
 * new track. Authored `cubicspline` and `smooth` tangents are per-second slopes, so they are
 * divided by `factor` and the curve keeps its shape.
 *
 * @example
 * import { AnimationTrack, scaleTrack } from "@aura3d/engine/animation";
 *
 * declare const track: AnimationTrack<number>;
 * const slower = scaleTrack(track, 2);
 */
export function scaleTrack<T extends AnimationValue>(track: AnimationTrack<T>, factor: number): AnimationTrack<T> {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error("scaleTrack: factor must be finite and positive.");
  if (factor === 1) return track;
  return rebuild(track, track.keyframes.map((key, index) => {
    // Bezier controls are absolute values, not slopes, and stay as they are.
    const outSlope = key.interpolation === "cubicspline" || key.interpolation === "smooth";
    const previous = track.keyframes[index - 1]?.interpolation;
    const inSlope = previous === "cubicspline" || previous === "smooth";
    return {
      ...key,
      time: key.time * factor,
      ...(key.outTangent !== undefined ? { outTangent: outSlope ? scaleTangent(key.outTangent, 1 / factor) : key.outTangent } : {}),
      ...(key.inTangent !== undefined ? { inTangent: inSlope ? scaleTangent(key.inTangent, 1 / factor) : key.inTangent } : {})
    };
  }));
}

/**
 * Keeps the keyframes from `startTime` to `endTime` (both included) and returns the new track.
 * Times are not shifted. When the range holds no keyframe the last one before it is kept (the
 * first one when the range lies before the track), so the track never becomes empty.
 *
 * @example
 * import { AnimationTrack, trimTrack } from "@aura3d/engine/animation";
 *
 * declare const track: AnimationTrack<number>;
 * const middle = trimTrack(track, 1, 2);
 */
export function trimTrack<T extends AnimationValue>(track: AnimationTrack<T>, startTime: number, endTime: number): AnimationTrack<T> {
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime < startTime) {
    throw new Error("trimTrack: startTime and endTime must be finite and ordered.");
  }
  const keys = track.keyframes;
  let from = 0;
  let to = keys.length - 1;
  while (from < keys.length && keys[from]!.time < startTime) from++;
  while (to >= 0 && keys[to]!.time > endTime) to--;
  if (from === 0 && to === keys.length - 1) return track;
  if (from > to) {
    // Nothing inside the range: keep the last key at or before its end (the first key when the
    // range lies before the track), which is the key whose value is in effect on a held track.
    from = to = Math.max(0, to);
  }
  return rebuild(track, keys.slice(from, to + 1));
}

/**
 * Checks that a track's keyframe data can be sampled: times finite, non-negative and strictly
 * increasing, values of the track's type and size, tangents present where the interpolation needs
 * them. Returns `false` instead of throwing.
 *
 * @example
 * import { AnimationTrack, validateTrack } from "@aura3d/engine/animation";
 *
 * declare const track: AnimationTrack<number>;
 * if (!validateTrack(track)) console.warn(`track ${track.target} is invalid`);
 */
export function validateTrack(track: AnimationTrack): boolean {
  try {
    rebuild(track, track.keyframes);
    return true;
  } catch {
    return false;
  }
}

const sameValue = (a: AnimationValue | undefined, b: AnimationValue | undefined): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((item, index) => item === b[index]) : a === b;

/**
 * Removes keyframes that do not change the sampled curve: an interior key of a `linear` or `step`
 * track whose value equals both neighbours. Tracks with custom interpolants, curved interpolation or authored tangents
 * are returned unchanged, because removing a key there changes the neighbouring segments.
 *
 * @example
 * import { AnimationTrack, optimizeTrack } from "@aura3d/engine/animation";
 *
 * declare const track: AnimationTrack<number>;
 * const lean = optimizeTrack(track);
 */
export function optimizeTrack<T extends AnimationValue>(track: AnimationTrack<T>): AnimationTrack<T> {
  const keys = track.keyframes;
  if (track.interpolant !== undefined || keys.length <= 2 || keys.some(key => (key.interpolation !== undefined && key.interpolation !== "linear" && key.interpolation !== "step") ||
      key.inTangent !== undefined || key.outTangent !== undefined)) return track;
  const kept = keys.filter((key, index) => index === 0 || index === keys.length - 1 ||
    !sameValue(key.value, keys[index - 1]!.value) || !sameValue(key.value, keys[index + 1]!.value));
  return kept.length === keys.length ? track : rebuild(track, kept);
}

/**
 * Sets the interpolation of every segment of a track and returns the new track. `cubicspline` and
 * `bezier` need tangents on the keyframes; without them this throws. A custom interpolant set
 * with `withInterpolant` is dropped, because the chosen mode takes its place.
 *
 * @example
 * import { AnimationTrack, setTrackInterpolation } from "@aura3d/engine/animation";
 *
 * declare const track: AnimationTrack<number>;
 * const stepped = setTrackInterpolation(track, "step");
 */
export function setTrackInterpolation<T extends AnimationValue>(track: AnimationTrack<T>, interpolation: InterpolationMode): AnimationTrack<T> {
  // Choosing a mode replaces a custom interpolant, so the result is built without one.
  return new AnimationTrack<T>({
    target: track.target,
    valueType: track.valueType,
    ...(track.valueType === "number-array" ? { valueSize: track.valueSize } : {}),
    keyframes: track.keyframes.map(key => ({ ...key, interpolation }))
  });
}

/**
 * The interpolation of a track: the mode its segments share, or `"mixed"` when they differ.
 * Keyframes with no mode count as `"linear"`.
 *
 * @example
 * import { getTrackInterpolation, NumberKeyframeTrack } from "@aura3d/engine/animation";
 *
 * getTrackInterpolation(NumberKeyframeTrack("a.b", [0, 1], [0, 1], "step")); // "step"
 */
export function getTrackInterpolation(track: AnimationTrack): InterpolationMode | "mixed" {
  const modes = new Set(track.keyframes.slice(0, Math.max(1, track.keyframes.length - 1)).map(key => key.interpolation ?? "linear"));
  return modes.size === 1 ? [...modes][0]! : "mixed";
}

/**
 * A copy of a track that shares no keyframe data with the original.
 *
 * @example
 * import { AnimationTrack, cloneTrack } from "@aura3d/engine/animation";
 *
 * declare const track: AnimationTrack<number>;
 * const copy = cloneTrack(track);
 */
export function cloneTrack<T extends AnimationValue>(track: AnimationTrack<T>): AnimationTrack<T> {
  return rebuild(track, track.keyframes.map(key => ({
    ...key,
    value: cloneAnimationValue(key.value),
    ...(key.inTangent !== undefined ? { inTangent: cloneAnimationValue(key.inTangent) } : {}),
    ...(key.outTangent !== undefined ? { outTangent: cloneAnimationValue(key.outTangent) } : {})
  })));
}

/**
 * The keyframe times of a track, in seconds.
 *
 * @example
 * import { getTrackTimes, NumberKeyframeTrack } from "@aura3d/engine/animation";
 *
 * getTrackTimes(NumberKeyframeTrack("a.b", [0, 0.5, 1], [0, 1, 0])); // [0, 0.5, 1]
 */
export function getTrackTimes(track: AnimationTrack): number[] {
  return track.keyframes.map(key => key.time);
}

/**
 * The keyframe values of a track as one flat array, `track.valueSize` numbers per keyframe
 * (one entry per keyframe for boolean and string tracks).
 *
 * @example
 * import { getTrackValues, VectorKeyframeTrack } from "@aura3d/engine/animation";
 *
 * getTrackValues(VectorKeyframeTrack("a.p", [0, 1], [0, 0, 0, 1, 2, 3])); // [0, 0, 0, 1, 2, 3]
 */
export function getTrackValues(track: AnimationTrack): (number | boolean | string)[] {
  const values: (number | boolean | string)[] = [];
  for (const key of track.keyframes) {
    if (Array.isArray(key.value)) values.push(...(key.value as readonly number[]));
    else values.push(key.value as number | boolean | string);
  }
  return values;
}
