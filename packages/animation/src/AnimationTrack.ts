import { AnimationValidationError, cloneAnimationValue, deserializeKeyframe, lerpNumber, lerpVec3, normalizeQuat, serializeKeyframe, slerpQuat, smoothKeyframeTangent, validateKeyframes, type AnimationCurveEndings, type AnimationValue, type InterpolationMode, type Keyframe, type NumberArray, type Quat, type SerializedKeyframe, type Vec3 } from "./Keyframe.js";

import {
  cloneTrack, getTrackInterpolation, getTrackTimes, getTrackValues, optimizeTrack, scaleTrack, setTrackInterpolation,
  shiftTrack, trimTrack, validateTrack
} from "./trackEditing.js";
import { sampleTimedBezier, validateTangentTime, type TrackInterpolant } from "./trackInterpolants.js";

/**
 * SM-03: `color` is a first-class track channel (three's `ColorKeyframeTrack`),
 * sampled as an `[r, g, b]` tuple and interpolated like `vector3`.
 */
export type TrackValueType = "scalar" | "vector3" | "quaternion" | "color" | "number-array" | "boolean" | "string";

export type AnimationTrackDescriptor<T extends AnimationValue = AnimationValue> = {
  readonly target: string;
  readonly valueType: TrackValueType;
  /** Component count, required to match every value and tangent when supplied. */
  readonly valueSize?: number;
  readonly keyframes: readonly Keyframe<T>[];
  /**
   * A custom interpolant that computes the value between two keyframes in place of the keyframes'
   * own interpolation mode. See `AnimationTrack.withInterpolant`.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * const track = new AnimationTrack<number>({
   *   target: "door.angle", valueType: "scalar",
   *   keyframes: [{ time: 0, value: 0 }, { time: 1, value: 90 }],
   *   interpolant: ({ from, to, t }) => from.value + (to.value - from.value) * t * t
   * });
   */
  readonly interpolant?: TrackInterpolant<T>;
};

export type SerializedAnimationTrack<T extends AnimationValue = AnimationValue> = {
  readonly target: string;
  readonly valueType: TrackValueType;
  readonly valueSize?: number;
  readonly keyframes: readonly SerializedKeyframe<T>[];
};

// Kept beside the track, not on it: a track stays a record of plain data fields, which is what
// clip identity and state serialization inspect.
const customInterpolants = new WeakMap<object, TrackInterpolant>();

export class AnimationTrack<T extends AnimationValue = AnimationValue> {
  readonly target: string;
  readonly valueType: TrackValueType;
  readonly valueSize: number;
  readonly keyframes: readonly Keyframe<T>[];
  readonly duration: number;
  constructor(descriptor: AnimationTrackDescriptor<T>) {
    if (descriptor.target.trim().length === 0) {
      throw new Error("AnimationTrack target cannot be empty.");
    }
    if (!ANIMATION_TRACK_VALUE_TYPES.has(descriptor.valueType)) {
      throw new Error(`AnimationTrack: unknown valueType "${String(descriptor.valueType)}" for target "${descriptor.target}".`);
    }
    validateKeyframes(descriptor.keyframes);
    const valueSize = validateTrackValues(descriptor);
    this.target = descriptor.target;
    this.valueType = descriptor.valueType;
    this.valueSize = valueSize;
    this.keyframes = descriptor.keyframes.map((keyframe) => deserializeKeyframe(serializeKeyframe(keyframe)));
    this.duration = this.keyframes[this.keyframes.length - 1]!.time;
    if (descriptor.interpolant !== undefined) customInterpolants.set(this, descriptor.interpolant as TrackInterpolant);
  }

  /**
   * The custom interpolant of this track, or `undefined` when the keyframes' own interpolation
   * modes apply. It is a function, so `toJSON` rejects it, and an action or mixer playing
   * a clip that holds such a track refuses `serialize()`.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * if (track.interpolant) console.log(`${track.target} uses a custom curve`);
   */
  get interpolant(): TrackInterpolant<T> | undefined {
    return customInterpolants.get(this) as TrackInterpolant<T> | undefined;
  }

  /**
   * Samples the track at `time` seconds. `endings` shapes `smooth` segments at the first and last
   * keyframe (zero slope, zero curvature or wrap-around); without it the endpoints keep their
   * one-sided slope.
   *
   * @example
   * import { NumberKeyframeTrack } from "@aura3d/engine/animation";
   *
   * const track = NumberKeyframeTrack("door.angle", [0, 1, 2], [0, 1, 0], "smooth");
   * const eased = track.sample(0.1, { start: "zero-slope", end: "zero-slope" });
   */
  sample(time: number, endings?: AnimationCurveEndings): T {
    if (!Number.isFinite(time)) {
      throw new Error("AnimationTrack sample time must be finite.");
    }
    if (time <= this.keyframes[0]!.time) {
      return (this.valueType === "quaternion" ? normalizeQuat(this.keyframes[0]!.value as Quat) : cloneAnimationValue(this.keyframes[0]!.value)) as T;
    }
    const last = this.keyframes[this.keyframes.length - 1]!;
    if (time >= last.time) {
      return (this.valueType === "quaternion" ? normalizeQuat(last.value as Quat) : cloneAnimationValue(last.value)) as T;
    }
    for (let index = 0; index < this.keyframes.length - 1; index += 1) {
      const a = this.keyframes[index]!;
      const b = this.keyframes[index + 1]!;
      if (time >= a.time && time <= b.time) {
        if (time === b.time && this.valueType === "quaternion") return normalizeQuat(b.value as Quat) as T;
        if (this.interpolant !== undefined && b.time !== a.time) {
          const custom = this.interpolant({ track: this, index, from: a, to: b, time, t: (time - a.time) / (b.time - a.time), endings });
          return (this.valueType === "quaternion" ? normalizeQuat(custom as Quat) : custom) as T;
        }
        if (a.interpolation === "step" || b.time === a.time) {
          // Discrete tracks hold a key's value from its own time onward (three's DiscreteInterpolant):
          // exactly at the next key's time the next key's value applies.
          return cloneAnimationValue(a.interpolation === "step" && b.time !== a.time && time >= b.time ? b.value : a.value);
        }
        const t = (time - a.time) / (b.time - a.time);
        if (a.interpolation === "cubicspline") {
          return interpolateCubicSpline(this.valueType, a.value, b.value, a.outTangent, b.inTangent, t, b.time - a.time) as T;
        }
        if (a.interpolation === "smooth") {
          return interpolateCubicSpline(this.valueType, a.value, b.value, smoothKeyframeTangent(this.keyframes, index, "out", endings), smoothKeyframeTangent(this.keyframes, index + 1, "in", endings), t, b.time - a.time) as T;
        }
        if (a.interpolation === "bezier") {
          if (a.outTangentTime !== undefined || b.inTangentTime !== undefined) {
            const timed = sampleTimedBezier(a, b, t);
            return (this.valueType === "quaternion" ? normalizeQuat(timed as Quat) : timed) as T;
          }
          return interpolateBezier(this.valueType, a.value, b.value, a.outTangent!, b.inTangent!, t) as T;
        }
        return interpolate(this.valueType, a.value, b.value, t) as T;
      }
    }
    return cloneAnimationValue(last.value);
  }

  toJSON(): SerializedAnimationTrack<T> {
    if (this.interpolant) throw new Error("AnimationTrack.toJSON: custom interpolants cannot be serialized.");
    return {
      target: this.target,
      valueType: this.valueType,
      ...(this.valueType === "number-array" ? { valueSize: this.valueSize } : {}),
      keyframes: this.keyframes.map((keyframe) => serializeKeyframe(keyframe))
    };
  }

  /**
   * A new track with every keyframe moved by `offset` seconds.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * const later = track.shift(0.5);
   */
  shift(offset: number): AnimationTrack<T> { return shiftTrack(this, offset); }

  /**
   * A new track with every keyframe time multiplied by `factor` (2 is half speed).
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * const slower = track.scale(2);
   */
  scale(factor: number): AnimationTrack<T> { return scaleTrack(this, factor); }

  /**
   * A new track holding only the keyframes from `startTime` to `endTime`.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * const middle = track.trim(1, 2);
   */
  trim(startTime: number, endTime: number): AnimationTrack<T> { return trimTrack(this, startTime, endTime); }

  /**
   * True when the keyframe data can be sampled.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * if (!track.validate()) console.warn(track.target);
   */
  validate(): boolean { return validateTrack(this); }

  /**
   * A new track without the keyframes that do not change the sampled curve.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * const lean = track.optimize();
   */
  optimize(): AnimationTrack<T> { return optimizeTrack(this); }

  /**
   * A new track with every segment set to `interpolation`.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * const stepped = track.setInterpolation("step");
   */
  setInterpolation(interpolation: InterpolationMode): AnimationTrack<T> { return setTrackInterpolation(this, interpolation); }

  /**
   * The interpolation the segments share, or `"mixed"`.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * track.getInterpolation(); // "linear"
   */
  getInterpolation(): InterpolationMode | "mixed" { return getTrackInterpolation(this); }

  /**
   * A copy that shares no keyframe data with this track.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * const copy = track.clone();
   */
  clone(): AnimationTrack<T> { return cloneTrack(this); }

  /**
   * A new track with the same keyframes whose values between keyframes come from `interpolant`
   * and not from the keyframes' interpolation modes. Pass `undefined` to go back to the modes.
   * Editing calls (`shift`, `scale`, `trim`, `optimize`, `clone`) keep the interpolant.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * const bouncy = track.withInterpolant(({ from, to, t }) => {
   *   const k = 1 - Math.abs(Math.cos(t * Math.PI * 2.5)) * (1 - t);
   *   return (from.value as number) + ((to.value as number) - (from.value as number)) * k;
   * });
   */
  withInterpolant(interpolant: TrackInterpolant<T> | undefined): AnimationTrack<T> {
    return new AnimationTrack<T>({
      target: this.target,
      valueType: this.valueType,
      ...(this.valueType === "number-array" ? { valueSize: this.valueSize } : {}),
      keyframes: this.keyframes,
      ...(interpolant !== undefined ? { interpolant } : {})
    });
  }

  /**
   * The keyframe times in seconds.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * track.times; // [0, 0.5, 1]
   */
  get times(): number[] { return getTrackTimes(this); }

  /**
   * The keyframe values as one flat array, `valueSize` numbers per keyframe.
   *
   * @example
   * import { AnimationTrack } from "@aura3d/engine/animation";
   *
   * declare const track: AnimationTrack<number>;
   * track.values; // [0, 0, 0, 1, 2, 3]
   */
  get values(): (number | boolean | string)[] { return getTrackValues(this); }

  static fromJSON<T extends AnimationValue = AnimationValue>(serialized: SerializedAnimationTrack<T>): AnimationTrack<T> {
    return new AnimationTrack({
      target: serialized.target,
      valueType: serialized.valueType,
      ...(serialized.valueSize !== undefined ? { valueSize: serialized.valueSize } : {}),
      keyframes: serialized.keyframes.map((keyframe) => deserializeKeyframe(keyframe))
    });
  }
}

function validateTrackValues(descriptor: AnimationTrackDescriptor): number {
  const type = descriptor.valueType;
  const fixedSize = type === "scalar" ? 1 : type === "vector3" || type === "color" ? 3 : type === "quaternion" ? 4 : type === "boolean" || type === "string" ? 0 : undefined;
  const first = descriptor.keyframes[0]!.value;
  const size = fixedSize ?? (Array.isArray(first) ? first.length : 0);
  if (type === "number-array" && (!Number.isInteger(size) || size < 1)) throw new AnimationValidationError("ANIMATION_VALUE_SIZE_INVALID", "valueSize", "number-array animation tracks require at least one component.");
  if (descriptor.valueSize !== undefined && (!Number.isInteger(descriptor.valueSize) || descriptor.valueSize !== size)) {
    throw new AnimationValidationError("ANIMATION_VALUE_SIZE_INVALID", "valueSize", `AnimationTrack valueSize must match the ${size} components of its values.`);
  }
  const validateValue = (value: AnimationValue, label: string): void => {
    if (type === "boolean" || type === "string") {
      if (typeof value !== type) throw new AnimationValidationError("ANIMATION_VALUE_INVALID", label, `AnimationTrack ${label} must be ${type}.`);
    } else if (type === "scalar") {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new AnimationValidationError("ANIMATION_VALUE_INVALID", label, `AnimationTrack ${label} must be a finite number.`);
    } else if (!Array.isArray(value) || value.length !== size || !value.every((entry) => typeof entry === "number" && Number.isFinite(entry))) {
      throw new AnimationValidationError("ANIMATION_VALUE_INVALID", label, `AnimationTrack ${label} must contain ${size} finite components.`);
    }
  };
  descriptor.keyframes.forEach((key, index) => {
    validateValue(key.value, `keyframes[${index}].value`);
    if ((type === "boolean" || type === "string") && (key.inTangent !== undefined || key.outTangent !== undefined)) {
      const field = key.inTangent !== undefined ? `keyframes[${index}].inTangent` : `keyframes[${index}].outTangent`;
      throw new AnimationValidationError("ANIMATION_TANGENT_UNSUPPORTED", field, `${type} animation tracks cannot have tangents.`);
    }
    if (key.inTangent !== undefined) validateValue(key.inTangent, `keyframes[${index}].inTangent`);
    if (key.outTangent !== undefined) validateValue(key.outTangent, `keyframes[${index}].outTangent`);
    validateTangentTime(key.outTangentTime, size, `keyframes[${index}].outTangentTime`);
    validateTangentTime(key.inTangentTime, size, `keyframes[${index}].inTangentTime`);
    const mode = key.interpolation;
    if ((type === "boolean" || type === "string") && (mode === "smooth" || mode === "bezier" || mode === "cubicspline")) {
      throw new AnimationValidationError("ANIMATION_INTERPOLATION_UNSUPPORTED", `keyframes[${index}].interpolation`, `${mode} interpolation is not supported for ${type} animation tracks.`);
    }
    if (index === descriptor.keyframes.length - 1) return;
    if ((mode === "cubicspline" || mode === "bezier") && (key.outTangent === undefined || descriptor.keyframes[index + 1]!.inTangent === undefined)) {
      const field = key.outTangent === undefined ? `keyframes[${index}].outTangent` : `keyframes[${index + 1}].inTangent`;
      throw new AnimationValidationError("ANIMATION_TANGENT_MISSING", field, `${mode} keyframes require outTangent on the first keyframe and inTangent on the next keyframe.`);
    }
  });
  return size;
}

function interpolateBezier(type: TrackValueType, a: AnimationValue, b: AnimationValue, out: AnimationValue, incoming: AnimationValue, t: number): AnimationValue {
  const blend = (x: number, c1: number, c2: number, y: number) => {
    const u = 1 - t;
    return u * u * u * x + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * y;
  };
  if (type === "scalar") return blend(a as number, out as number, incoming as number, b as number);
  const start = a as readonly number[];
  const end = b as readonly number[];
  const c1 = out as readonly number[];
  const c2 = incoming as readonly number[];
  const result = start.map((component, i) => blend(component, c1[i]!, c2[i]!, end[i]!));
  return type === "quaternion" ? normalizeQuat(result as unknown as Quat) : result;
}

function interpolateCubicSpline(
  type: TrackValueType,
  a: AnimationValue,
  b: AnimationValue,
  outTangent: AnimationValue | undefined,
  inTangent: AnimationValue | undefined,
  t: number,
  deltaTime: number
): AnimationValue {
  if (outTangent === undefined || inTangent === undefined) {
    throw new Error("CUBICSPLINE keyframes require outTangent on the first keyframe and inTangent on the next keyframe.");
  }
  switch (type) {
    case "scalar":
      return cubicScalar(a as number, b as number, outTangent as number, inTangent as number, t, deltaTime);
    case "vector3":
    case "color":
      return [
        cubicScalar((a as [number, number, number])[0], (b as [number, number, number])[0], (outTangent as [number, number, number])[0], (inTangent as [number, number, number])[0], t, deltaTime),
        cubicScalar((a as [number, number, number])[1], (b as [number, number, number])[1], (outTangent as [number, number, number])[1], (inTangent as [number, number, number])[1], t, deltaTime),
        cubicScalar((a as [number, number, number])[2], (b as [number, number, number])[2], (outTangent as [number, number, number])[2], (inTangent as [number, number, number])[2], t, deltaTime)
      ];
    case "quaternion":
      return normalizeCubicQuaternion(a as [number, number, number, number], b as [number, number, number, number], outTangent as [number, number, number, number], inTangent as [number, number, number, number], t, deltaTime);
    case "number-array":
      return cubicNumberArray(a as readonly number[], b as readonly number[], outTangent as readonly number[], inTangent as readonly number[], t, deltaTime);
    case "boolean":
    case "string":
      throw new Error(`CUBICSPLINE interpolation is not supported for ${type} animation tracks.`);
  }
}

function cubicScalar(a: number, b: number, outTangent: number, inTangent: number, t: number, deltaTime: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * a +
    (t3 - 2 * t2 + t) * deltaTime * outTangent +
    (-2 * t3 + 3 * t2) * b +
    (t3 - t2) * deltaTime * inTangent
  );
}

function cubicNumberArray(
  a: readonly number[],
  b: readonly number[],
  outTangent: readonly number[],
  inTangent: readonly number[],
  t: number,
  deltaTime: number
): readonly number[] {
  if (a.length !== b.length || a.length !== outTangent.length || b.length !== inTangent.length) {
    throw new Error("CUBICSPLINE number-array keyframes require matching value and tangent lengths.");
  }
  return a.map((value, index) => cubicScalar(value, b[index]!, outTangent[index]!, inTangent[index]!, t, deltaTime));
}

function normalizeCubicQuaternion(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
  outTangent: readonly [number, number, number, number],
  inTangent: readonly [number, number, number, number],
  t: number,
  deltaTime: number
): readonly [number, number, number, number] {
  return normalizeQuat(
    [
      cubicScalar(a[0], b[0], outTangent[0], inTangent[0], t, deltaTime),
      cubicScalar(a[1], b[1], outTangent[1], inTangent[1], t, deltaTime),
      cubicScalar(a[2], b[2], outTangent[2], inTangent[2], t, deltaTime),
      cubicScalar(a[3], b[3], outTangent[3], inTangent[3], t, deltaTime)
    ]
  );
}

function interpolate(type: TrackValueType, a: AnimationValue, b: AnimationValue, t: number): AnimationValue {
  switch (type) {
    case "scalar":
      return lerpNumber(a as number, b as number, t);
    case "vector3":
    case "color":
      return lerpVec3(a as [number, number, number], b as [number, number, number], t);
    case "quaternion":
      return slerpQuat(a as [number, number, number, number], b as [number, number, number, number], t);
    case "number-array":
      return interpolateNumberArray(a as readonly number[], b as readonly number[], t);
    case "boolean":
    case "string":
      return t < 1 ? a : b;
    default:
      throw new Error(`AnimationTrack.sample: cannot interpolate unknown value type "${String(type)}".`);
  }
}

const ANIMATION_TRACK_VALUE_TYPES: ReadonlySet<string> = new Set([
  "scalar",
  "vector3",
  "quaternion",
  "color",
  "number-array",
  "boolean",
  "string"
]);

function interpolateNumberArray(a: readonly number[], b: readonly number[], t: number): readonly number[] {
  if (a.length !== b.length) {
    throw new Error("number-array animation keyframes require matching lengths.");
  }
  return a.map((value, index) => lerpNumber(value, b[index]!, t));
}

type NumericTrackValue = number | Vec3 | Quat | NumberArray;

function assertFiniteTimes(api: string, times: readonly number[]): void {
  if (times.length === 0) {
    throw new Error(`${api}: times must contain at least one entry.`);
  }
  for (const time of times) {
    if (!Number.isFinite(time)) {
      throw new Error(`${api}: times must be finite, got ${time}.`);
    }
  }
}

function tupleKeyframes<T extends NumericTrackValue>(api: string, target: string, times: readonly number[], values: readonly number[] | readonly T[], stride: number, interpolation?: InterpolationMode, scalar = stride === 1): readonly Keyframe<T>[] {
  assertFiniteTimes(api, times);
  const isTupleList = values.length > 0 && Array.isArray(values[0]);
  const count = isTupleList ? (values as readonly T[]).length : (values as readonly number[]).length / stride;
  if (count !== times.length || !Number.isInteger(count)) {
    throw new Error(`${api}: expected ${times.length} value${times.length === 1 ? "" : "s"} (${stride} component${stride === 1 ? "" : "s"} each) for target "${target}", got ${isTupleList ? count : (values as readonly number[]).length} number${(values as readonly number[]).length === 1 ? "" : "s"}.`);
  }
  const keyframes: Keyframe<T>[] = [];
  for (let index = 0; index < times.length; index += 1) {
    const value = isTupleList
      ? (values as readonly T[])[index]!
      : (scalar ? (values as readonly number[])[index]! : (values as readonly number[]).slice(index * stride, index * stride + stride)) as T;
    keyframes.push({ time: times[index]!, value, ...(interpolation ? { interpolation } : {}) });
  }
  return keyframes;
}

function discreteKeyframes<T extends AnimationValue>(api: string, target: string, times: readonly number[], values: readonly T[]): readonly Keyframe<T>[] {
  assertFiniteTimes(api, times);
  if (values.length !== times.length) {
    throw new Error(`${api}: expected ${times.length} values for target "${target}", got ${values.length}.`);
  }
  return times.map((time, index) => ({ time, value: values[index]!, interpolation: "step" as const }));
}

/**
 * SM-03 typed track factories matching three's `*KeyframeTrack` constructors:
 * `(name, times, values, interpolation?)`, with `values` accepted either flat
 * (component-major, `stride` numbers per key) or as per-key tuples.
 */
export function NumberKeyframeTrack(target: string, times: readonly number[], values: readonly number[], interpolation: InterpolationMode = "linear"): AnimationTrack<number> {
  return new AnimationTrack({ target, valueType: "scalar", keyframes: tupleKeyframes<number>("NumberKeyframeTrack", target, times, values, 1, interpolation) });
}

export function ScalarKeyframeTrack(target: string, times: readonly number[], values: readonly number[], interpolation: InterpolationMode = "linear"): AnimationTrack<number> {
  return NumberKeyframeTrack(target, times, values, interpolation);
}

export function VectorKeyframeTrack(target: string, times: readonly number[], values: readonly number[] | readonly Vec3[], interpolation?: InterpolationMode): AnimationTrack<Vec3>;
export function VectorKeyframeTrack(target: string, times: readonly number[], values: readonly number[] | readonly (readonly number[])[], valueSize: number): AnimationTrack<NumberArray>;
export function VectorKeyframeTrack(target: string, times: readonly number[], values: readonly number[] | readonly (readonly number[])[], interpolation: InterpolationMode | undefined, valueSize: number): AnimationTrack<NumberArray>;
export function VectorKeyframeTrack(target: string, times: readonly number[], values: readonly number[] | readonly (readonly number[])[], interpolationOrSize: InterpolationMode | number = "linear", explicitSize = 3): AnimationTrack<NumberArray> {
  const interpolation = typeof interpolationOrSize === "number" ? "linear" : interpolationOrSize;
  const valueSize = typeof interpolationOrSize === "number" ? interpolationOrSize : explicitSize;
  if (!Number.isInteger(valueSize) || valueSize < 1) throw new AnimationValidationError("ANIMATION_VALUE_SIZE_INVALID", "valueSize", "VectorKeyframeTrack valueSize must be a positive integer.");
  return new AnimationTrack({ target, valueType: valueSize === 3 ? "vector3" : "number-array", valueSize, keyframes: tupleKeyframes<NumberArray>("VectorKeyframeTrack", target, times, values, valueSize, interpolation, false) });
}

export function QuaternionKeyframeTrack(target: string, times: readonly number[], values: readonly number[] | readonly Quat[], interpolation: InterpolationMode = "linear"): AnimationTrack<Quat> {
  return new AnimationTrack({ target, valueType: "quaternion", keyframes: tupleKeyframes<Quat>("QuaternionKeyframeTrack", target, times, values, 4, interpolation) });
}

export function ColorKeyframeTrack(target: string, times: readonly number[], values: readonly number[] | readonly Vec3[], interpolation: InterpolationMode = "linear"): AnimationTrack<Vec3> {
  return new AnimationTrack({ target, valueType: "color", keyframes: tupleKeyframes<Vec3>("ColorKeyframeTrack", target, times, values, 3, interpolation) });
}

export function BooleanKeyframeTrack(target: string, times: readonly number[], values: readonly boolean[]): AnimationTrack<boolean> {
  return new AnimationTrack({ target, valueType: "boolean", keyframes: discreteKeyframes<boolean>("BooleanKeyframeTrack", target, times, values) });
}

export function StringKeyframeTrack(target: string, times: readonly number[], values: readonly string[]): AnimationTrack<string> {
  return new AnimationTrack({ target, valueType: "string", keyframes: discreteKeyframes<string>("StringKeyframeTrack", target, times, values) });
}
