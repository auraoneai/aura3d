export type Vec3 = readonly [number, number, number];
export type Quat = readonly [number, number, number, number];
export type Mat4 = readonly [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number
];

export type NumberArray = readonly number[];

export type AnimationValue = number | boolean | string | Vec3 | Quat | NumberArray;

/** Structured input error for an animation field that cannot be evaluated. */
export class AnimationValidationError extends Error {
  constructor(readonly code: string, readonly field: string, message: string) {
    super(`${code}: ${field}: ${message}`);
    this.name = "AnimationValidationError";
  }
}

/**
 * Interpolation is selected by the key at the beginning of each interval.
 * `cubicspline` uses glTF-style derivatives per second. `smooth` also uses
 * derivatives, estimating any missing derivative from neighboring keys.
 * `bezier` interprets outTangent/inTangent as absolute value-space controls.
 */
export type InterpolationMode = "step" | "linear" | "cubicspline" | "smooth" | "bezier";

export type Keyframe<T extends AnimationValue = AnimationValue> = {
  readonly time: number;
  readonly value: T;
  readonly interpolation?: InterpolationMode;
  readonly inTangent?: T;
  readonly outTangent?: T;
  /**
   * Where the `outTangent` control point of a `bezier` segment sits in time, as a fraction of the
   * segment that starts at this keyframe (0 is this keyframe, 1 is the next). One number for every
   * component or one per component. Without it the control sits at one third.
   *
   * @example
   * import { type Keyframe } from "@aura3d/engine/animation";
   *
   * const key: Keyframe<number> = { time: 0, value: 0, interpolation: "bezier", outTangent: 0, outTangentTime: 0.8 };
   */
  readonly outTangentTime?: number | readonly number[];
  /**
   * Where the `inTangent` control point of a `bezier` segment sits in time, as a fraction of the
   * segment that ends at this keyframe (0 is the previous keyframe, 1 is this one). Without it the
   * control sits at two thirds.
   *
   * @example
   * import { type Keyframe } from "@aura3d/engine/animation";
   *
   * const key: Keyframe<number> = { time: 1, value: 10, inTangent: 10, inTangentTime: 0.2 };
   */
  readonly inTangentTime?: number | readonly number[];
};

export type SerializedKeyframe<T extends AnimationValue = AnimationValue> = {
  readonly time: number;
  readonly value: T;
  readonly interpolation?: InterpolationMode;
  readonly inTangent?: T;
  readonly outTangent?: T;
  readonly outTangentTime?: number | readonly number[];
  readonly inTangentTime?: number | readonly number[];
};

export function validateKeyframes<T extends AnimationValue>(keyframes: readonly Keyframe<T>[]): void {
  if (keyframes.length === 0) {
    throw new Error("Animation track requires at least one keyframe.");
  }
  let previous = -Number.MAX_VALUE;
  for (const [index, keyframe] of keyframes.entries()) {
    if (!Number.isFinite(keyframe.time) || keyframe.time < 0) {
      throw new Error("Keyframe time must be finite and non-negative.");
    }
    if (keyframe.time <= previous) {
      throw new Error("Keyframes must be sorted by strictly increasing time.");
    }
    if (keyframe.interpolation !== undefined && !["step", "linear", "cubicspline", "smooth", "bezier"].includes(keyframe.interpolation)) {
      throw new AnimationValidationError("ANIMATION_INTERPOLATION_INVALID", `keyframes[${index}].interpolation`, `Unknown keyframe interpolation: ${String(keyframe.interpolation)}.`);
    }
    previous = keyframe.time;
  }
}

/**
 * How a `smooth` track shapes its curve at the first or last keyframe.
 * - `zero-curvature`: the second derivative is zero at the endpoint (a natural spline end).
 * - `zero-slope`: the curve is flat at the endpoint, so a clamped or ping-pong clip eases in and out.
 * - `wrap-around`: the endpoint slope continues across the loop seam, for a clip whose first and
 *   last keys hold the same value.
 *
 * @example
 * import { type AnimationCurveEnding } from "@aura3d/engine/animation";
 *
 * const ending: AnimationCurveEnding = "zero-slope";
 */
export type AnimationCurveEnding = "zero-curvature" | "zero-slope" | "wrap-around";

/**
 * Endpoint shapes for `smooth` interpolation. An omitted side keeps the one-sided difference
 * that `AnimationTrack.sample(time)` uses without this argument.
 *
 * @example
 * import { type AnimationCurveEndings } from "@aura3d/engine/animation";
 *
 * const endings: AnimationCurveEndings = { start: "zero-slope", end: "wrap-around" };
 */
export interface AnimationCurveEndings {
  readonly start?: AnimationCurveEnding;
  readonly end?: AnimationCurveEnding;
}

function endingTangent(keyframes: readonly Keyframe[], index: number, ending: AnimationCurveEnding): AnimationValue | undefined {
  const count = keyframes.length;
  const key = keyframes[index]!;
  const numeric = typeof key.value === "number";
  if (!numeric && !Array.isArray(key.value)) return undefined;
  const component = (value: AnimationValue, at: number): number => numeric ? value as number : (value as readonly number[])[at]!;
  const size = numeric ? 1 : (key.value as readonly number[]).length;
  const build = (fn: (at: number) => number): AnimationValue => numeric ? fn(0) : Array.from({ length: size }, (_, at) => fn(at));
  if (ending === "zero-slope") return build(() => 0);
  if (ending === "wrap-around") {
    // The key before the last one stands before the first key and the key after the first one
    // stands after the last key, so the seam gets the same centred slope as an interior key.
    const first = keyframes[0]!, second = keyframes[1]!, penultimate = keyframes[count - 2]!, last = keyframes[count - 1]!;
    const span = (second.time - first.time) + (last.time - penultimate.time);
    return build(at => span === 0 ? 0 : (component(second.value, at) - component(penultimate.value, at)) / span);
  }
  // Zero curvature: the endpoint slope that makes the second derivative of the Hermite segment
  // vanish there, given the slope m at the neighbouring key: (3 (p1 - p0) / dt - m) / 2.
  const atStart = index === 0;
  const inner = atStart ? 1 : count - 2;
  const neighbour = keyframes[inner]!;
  const interval = Math.abs(neighbour.time - key.time);
  const innerSlope = smoothKeyframeTangent(keyframes, inner, atStart ? "in" : "out");
  const direction = atStart ? 1 : -1;
  return build(at => interval === 0 ? 0
    : (3 * direction * (component(neighbour.value, at) - component(key.value, at)) / interval - component(innerSlope, at)) / 2);
}

/** One-sided endpoint and time-weighted centered interior derivatives for smooth tracks. */
export function smoothKeyframeTangent(keyframes: readonly Keyframe[], index: number, side: "in" | "out", endings?: AnimationCurveEndings): AnimationValue {
  const key = keyframes[index]!;
  const authored = side === "in" ? key.inTangent : key.outTangent;
  if (authored !== undefined) return cloneAnimationValue(authored);
  if (endings !== undefined && keyframes.length > 1) {
    const ending = index === 0 ? endings.start : index === keyframes.length - 1 ? endings.end : undefined;
    const shaped = ending === undefined ? undefined : endingTangent(keyframes, index, ending);
    if (shaped !== undefined) return shaped;
  }
  const before = keyframes[Math.max(0, index - 1)]!;
  const after = keyframes[Math.min(keyframes.length - 1, index + 1)]!;
  const span = after.time - before.time;
  if (typeof key.value === "number") {
    return span === 0 ? 0 : ((after.value as number) - (before.value as number)) / span;
  }
  if (Array.isArray(key.value)) {
    const a = before.value as readonly number[];
    const b = after.value as readonly number[];
    return key.value.map((_, component) => span === 0 ? 0 : (b[component]! - a[component]!) / span);
  }
  throw new Error("Smooth interpolation requires numeric values.");
}

export function serializeKeyframe<T extends AnimationValue>(keyframe: Keyframe<T>): SerializedKeyframe<T> {
  return {
    time: keyframe.time,
    value: cloneAnimationValue(keyframe.value),
    ...(keyframe.interpolation ? { interpolation: keyframe.interpolation } : {}),
    ...(keyframe.inTangent !== undefined ? { inTangent: cloneAnimationValue(keyframe.inTangent) } : {}),
    ...(keyframe.outTangent !== undefined ? { outTangent: cloneAnimationValue(keyframe.outTangent) } : {}),
    ...(keyframe.outTangentTime !== undefined ? { outTangentTime: cloneAnimationValue(keyframe.outTangentTime) } : {}),
    ...(keyframe.inTangentTime !== undefined ? { inTangentTime: cloneAnimationValue(keyframe.inTangentTime) } : {})
  };
}

export function deserializeKeyframe<T extends AnimationValue>(keyframe: SerializedKeyframe<T>): Keyframe<T> {
  return serializeKeyframe(keyframe);
}

export function cloneAnimationValue<T extends AnimationValue>(value: T): T {
  return Array.isArray(value) ? ([...value] as unknown as T) : value;
}

export function lerpNumber(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerpNumber(a[0], b[0], t), lerpNumber(a[1], b[1], t), lerpNumber(a[2], b[2], t)];
}

export function normalizeQuat(q: Quat): Quat {
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  if (length <= 1e-9) {
    return [0, 0, 0, 1];
  }
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

export function slerpQuat(a: Quat, b: Quat, t: number): Quat {
  let bx = b[0];
  let by = b[1];
  let bz = b[2];
  let bw = b[3];
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (cos > 0.9995) {
    return normalizeQuat([lerpNumber(a[0], bx, t), lerpNumber(a[1], by, t), lerpNumber(a[2], bz, t), lerpNumber(a[3], bw, t)]);
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, cos)));
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
}

export function identityMat4(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function composeMat4(translation: Vec3 = [0, 0, 0], rotation: Quat = [0, 0, 0, 1], scale: Vec3 = [1, 1, 1]): Mat4 {
  const [x, y, z, w] = normalizeQuat(rotation);
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  return [
    (1 - (yy + zz)) * scale[0], (xy + wz) * scale[0], (xz - wy) * scale[0], 0,
    (xy - wz) * scale[1], (1 - (xx + zz)) * scale[1], (yz + wx) * scale[1], 0,
    (xz + wy) * scale[2], (yz - wx) * scale[2], (1 - (xx + yy)) * scale[2], 0,
    translation[0], translation[1], translation[2], 1
  ];
}

export function multiplyMat4(a: Mat4, b: Mat4): Mat4 {
  // Column-major A·B — the convention `@aura3d/scene`'s multiplyMat4, every
  // GLSL `mat4` consumer, and the palette writers read. The previous body
  // indexed `a` row-major over column-major storage, computing B·A and
  // leaving a non-affine row 3 in skinning palettes (06-QXX).
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4]!;
    const b1 = b[col * 4 + 1]!;
    const b2 = b[col * 4 + 2]!;
    const b3 = b[col * 4 + 3]!;
    out[col * 4] = a[0]! * b0 + a[4]! * b1 + a[8]! * b2 + a[12]! * b3;
    out[col * 4 + 1] = a[1]! * b0 + a[5]! * b1 + a[9]! * b2 + a[13]! * b3;
    out[col * 4 + 2] = a[2]! * b0 + a[6]! * b1 + a[10]! * b2 + a[14]! * b3;
    out[col * 4 + 3] = a[3]! * b0 + a[7]! * b1 + a[11]! * b2 + a[15]! * b3;
  }
  return out as unknown as Mat4;
}

export function invertTranslationMat4(matrix: Mat4): Mat4 {
  return [
    matrix[0], matrix[4], matrix[8], 0,
    matrix[1], matrix[5], matrix[9], 0,
    matrix[2], matrix[6], matrix[10], 0,
    -(matrix[12] * matrix[0] + matrix[13] * matrix[1] + matrix[14] * matrix[2]),
    -(matrix[12] * matrix[4] + matrix[13] * matrix[5] + matrix[14] * matrix[6]),
    -(matrix[12] * matrix[8] + matrix[13] * matrix[9] + matrix[14] * matrix[10]),
    1
  ];
}
