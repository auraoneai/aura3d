/**
 * three.js `MathUtils` parity (docs/workflows/threejs-parity-gaps.md SM-04).
 * Pure scalar helpers — same names and semantics as three 0.185.1.
 */

/**
 * Multiply degrees by this to get radians.
 *
 * @example
 * import { DEG2RAD } from "@aura3d/engine/math";
 *
 * const radians = 90 * DEG2RAD; // Math.PI / 2
 */
export const DEG2RAD = Math.PI / 180;
/**
 * Multiply radians by this to get degrees.
 *
 * @example
 * import { RAD2DEG } from "@aura3d/engine/math";
 *
 * const degrees = Math.PI * RAD2DEG; // 180
 */
export const RAD2DEG = 180 / Math.PI;

// Diagnostics go through the host console; declared locally so the package needs no DOM or Node type libraries.
declare const console: { warn(...data: unknown[]): void };

const _lut: string[] = [];
for (let i = 0; i < 256; i += 1) _lut[i] = i.toString(16).padStart(2, "0");

let _seed = 1234567;

/** RFC4122-ish UUIDv4 string (same construction as three's `generateUUID`). */
export function generateUUID(): string {
  const d0 = (Math.random() * 0xffffffff) | 0;
  const d1 = (Math.random() * 0xffffffff) | 0;
  const d2 = (Math.random() * 0xffffffff) | 0;
  const d3 = (Math.random() * 0xffffffff) | 0;
  return (
    _lut[d0 & 0xff]! + _lut[(d0 >> 8) & 0xff]! + _lut[(d0 >> 16) & 0xff]! + _lut[(d0 >> 24) & 0xff]! + "-" +
    _lut[d1 & 0xff]! + _lut[(d1 >> 8) & 0xff]! + "-" + _lut[((d1 >> 16) & 0x0f) | 0x40]! + _lut[(d1 >> 24) & 0xff]! + "-" +
    _lut[(d2 & 0x3f) | 0x80]! + _lut[(d2 >> 8) & 0xff]! + "-" + _lut[(d2 >> 16) & 0xff]! + _lut[(d2 >> 24) & 0xff]! +
    _lut[d3 & 0xff]! + _lut[(d3 >> 8) & 0xff]! + _lut[(d3 >> 16) & 0xff]! + _lut[(d3 >> 24) & 0xff]!
  ).toLowerCase();
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** ((n % m) + m) % m — always non-negative for positive m. */
export function euclideanModulo(n: number, m: number): number {
  return ((n % m) + m) % m;
}

export function mapLinear(x: number, a1: number, a2: number, b1: number, b2: number): number {
  return b1 + ((x - a1) * (b2 - b1)) / (a2 - a1);
}

/** Returns 0 when x === y (three.js semantics). */
export function inverseLerp(x: number, y: number, value: number): number {
  if (x !== y) return (value - x) / (y - x);
  return 0;
}

/** (1 - t) * x + t * y — note three's argument order. */
export function lerp(x: number, y: number, t: number): number {
  return (1 - t) * x + t * y;
}

/** Frame-rate independent exponential approach (three.js `damp`). */
export function damp(x: number, y: number, lambda: number, dt: number): number {
  return lerp(x, y, 1 - Math.exp(-lambda * dt));
}

/** Triangle wave: 0→length→0 as x grows (three.js `pingpong`). */
export function pingpong(x: number, length = 1): number {
  return length - Math.abs(euclideanModulo(x, length * 2) - length);
}

export function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * (3 - 2 * t);
}

export function smootherstep(x: number, min: number, max: number): number {
  if (x <= min) return 0;
  if (x >= max) return 1;
  const t = (x - min) / (max - min);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Integer in [low, high] inclusive. */
export function randInt(low: number, high: number): number {
  return low + Math.floor(Math.random() * (high - low + 1));
}

export function randFloat(low: number, high: number): number {
  return low + Math.random() * (high - low);
}

/** Uniform in [-range/2, range/2]. */
export function randFloatSpread(range: number): number {
  return range * (0.5 - Math.random());
}

/**
 * Deterministic Mulberry32 generator — same sequence as three's
 * `seededRandom`: calling with `s` sets the stream seed; each call returns a
 * float in [0, 1).
 */
export function seededRandom(s?: number): number {
  if (s !== undefined) _seed = s;
  let t = (_seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function degToRad(degrees: number): number {
  return degrees * DEG2RAD;
}

export function radToDeg(radians: number): number {
  return radians * RAD2DEG;
}

export function isPowerOfTwo(value: number): boolean {
  return (value & (value - 1)) === 0 && value !== 0;
}

export function ceilPowerOfTwo(value: number): number {
  return Math.pow(2, Math.ceil(Math.log(value) / Math.LN2));
}

export function floorPowerOfTwo(value: number): number {
  return Math.pow(2, Math.floor(Math.log(value) / Math.LN2));
}

/** The six proper (first axis repeated) Euler orders accepted by `setQuaternionFromProperEuler`. */
export type ProperEulerOrder = "XYX" | "XZX" | "YXY" | "YZY" | "ZXZ" | "ZYZ";

const AXIS_INDEX: Readonly<Record<string, number>> = { X: 0, Y: 1, Z: 2 };

/** Hamilton product a * b of two quaternions stored as [x, y, z, w]. */
function multiplyQuaternions(a: readonly number[], b: readonly number[]): number[] {
  return [
    a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!,
    a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!,
    a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!,
    a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!
  ];
}

function axisQuaternion(axis: number, radians: number): number[] {
  const q = [0, 0, 0, Math.cos(radians / 2)];
  q[axis] = Math.sin(radians / 2);
  return q;
}

/**
 * Set `q` from intrinsic proper Euler angles: rotate by `a` about the first
 * axis of `order`, then by `b` about the second axis of the rotated frame,
 * then by `c` about the third. Angles are in radians. The result is the
 * product `q(axis1, a) * q(axis2, b) * q(axis3, c)`, a unit quaternion.
 * An order outside the six proper orders logs a warning and leaves `q` unchanged.
 *
 * @example
 * import { Quaternion } from "@aura3d/math/three";
 * import { setQuaternionFromProperEuler } from "@aura3d/engine/math";
 *
 * const q = new Quaternion();
 * setQuaternionFromProperEuler(q, Math.PI / 2, Math.PI / 4, 0, "ZXZ");
 */
export function setQuaternionFromProperEuler(
  q: { set(x: number, y: number, z: number, w: number): unknown },
  a: number,
  b: number,
  c: number,
  order: ProperEulerOrder
): void {
  const text = String(order);
  const first = AXIS_INDEX[text[0]!], second = AXIS_INDEX[text[1]!], third = AXIS_INDEX[text[2]!];
  if (text.length !== 3 || first === undefined || second === undefined || third !== first || second === first) {
    console.warn(`MathUtils.setQuaternionFromProperEuler: unknown order: ${text}`);
    return;
  }
  const result = multiplyQuaternions(multiplyQuaternions(axisQuaternion(first, a), axisQuaternion(second, b)), axisQuaternion(third, c));
  q.set(result[0]!, result[1]!, result[2]!, result[3]!);
}

/** Typed arrays whose element type decides how `normalize` and `denormalize` scale a value. */
export type NormalizableArray =
  | Float32Array | Float64Array
  | Uint8Array | Uint8ClampedArray | Int8Array
  | Uint16Array | Int16Array
  | Uint32Array | Int32Array;

function arrayTag(array: unknown): string {
  return Object.prototype.toString.call(array).slice(8, -1);
}

/**
 * The integer that represents 1.0 in a normalized integer array: 255 for
 * `Uint8Array` and `Uint8ClampedArray`, 127 for `Int8Array`, 65535 for
 * `Uint16Array`, 32767 for `Int16Array`, 4294967295 for `Uint32Array` and
 * 2147483647 for `Int32Array`. Returns `undefined` for float arrays (their
 * values are not scaled) and for anything else.
 *
 * @example
 * import { getNormalizationScale } from "@aura3d/engine/math";
 *
 * getNormalizationScale(new Uint8Array(1));   // 255
 * getNormalizationScale(new Float32Array(1)); // undefined
 */
export function getNormalizationScale(array: unknown): number | undefined {
  switch (arrayTag(array)) {
    case "Uint8Array":
    case "Uint8ClampedArray": return 255;
    case "Int8Array": return 127;
    case "Uint16Array": return 65535;
    case "Int16Array": return 32767;
    case "Uint32Array": return 4294967295;
    case "Int32Array": return 2147483647;
    default: return undefined;
  }
}

function isFloatArray(array: unknown): boolean {
  const tag = arrayTag(array);
  return tag === "Float32Array" || tag === "Float64Array" || tag === "Float16Array";
}

/**
 * Convert a stored integer of a normalized array to its float value: unsigned
 * types map to [0, 1], signed types to [-1, 1] (the most negative integer
 * clamps to -1). Float arrays return the value unchanged. Throws a
 * `TypeError` for an array type that cannot hold normalized data.
 *
 * @example
 * import { MathUtils } from "@aura3d/engine/math";
 *
 * MathUtils.denormalize(255, new Uint8Array(1)); // 1
 * MathUtils.denormalize(-128, new Int8Array(1)); // -1
 */
export function denormalize(value: number, array: NormalizableArray): number {
  if (isFloatArray(array)) return value;
  const scale = getNormalizationScale(array);
  if (scale === undefined) throw new TypeError("MathUtils.denormalize: array must be a float or integer typed array");
  const signed = arrayTag(array).startsWith("Int");
  return signed ? Math.max(value / scale, -1) : value / scale;
}

/**
 * Convert a float to the integer a normalized array stores for it: the value
 * times the array's scale, rounded to the nearest integer. Float arrays
 * return the value unchanged. Throws a `TypeError` for an array type that
 * cannot hold normalized data.
 *
 * @example
 * import { MathUtils } from "@aura3d/engine/math";
 *
 * MathUtils.normalize(1, new Uint8Array(1));   // 255
 * MathUtils.normalize(0.5, new Int16Array(1)); // 16384, from Math.round(16383.5)
 */
export function normalize(value: number, array: NormalizableArray): number {
  if (isFloatArray(array)) return value;
  const scale = getNormalizationScale(array);
  if (scale === undefined) throw new TypeError("MathUtils.normalize: array must be a float or integer typed array");
  return Math.round(value * scale);
}
