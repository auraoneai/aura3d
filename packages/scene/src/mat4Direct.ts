import type { Mat4, Vec3 } from "./MathTypes.js";

/**
 * The tuple helpers of `MathTypes.ts` without their temporary objects.
 *
 * `multiplyMat4`, `invertMat4` and `transformPoint` went through `Matrix4` and `Vector3`: each call copied its inputs
 * into new class instances, computed, and copied the result out again (six arrays and objects for one multiply, and
 * about fifty for one `Bounds3.transform`, which transforms eight corners). They run for every item of every frame
 * (culling bounds, normal matrices, camera matrices), so that was the largest per-item source of garbage.
 *
 * These functions read the tuples by index and do the same arithmetic in the same order, so every result is the same
 * double, bit for bit, and the same errors are thrown. They are used only for plain arrays and float typed arrays; any
 * other input keeps the `Matrix4` path (see `isIndexedNumberList`).
 */

/** Inputs the direct functions accept: reading them by index gives what spreading them into an array gives. */
export function isIndexedNumberList(value: unknown): boolean {
  return Array.isArray(value) || value instanceof Float32Array || value instanceof Float64Array;
}

/** `Matrix4.multiply` on tuples: column-major `a * b`. Element `col * 4 + row` sums its four products left to right. */
export function multiplyMat4Direct(a: ArrayLike<number>, b: ArrayLike<number>): Mat4 {
  const a0 = a[0]!, a1 = a[1]!, a2 = a[2]!, a3 = a[3]!, a4 = a[4]!, a5 = a[5]!, a6 = a[6]!, a7 = a[7]!, a8 = a[8]!, a9 = a[9]!, a10 = a[10]!, a11 = a[11]!, a12 = a[12]!, a13 = a[13]!, a14 = a[14]!, a15 = a[15]!;
  const b0 = b[0]!, b1 = b[1]!, b2 = b[2]!, b3 = b[3]!, b4 = b[4]!, b5 = b[5]!, b6 = b[6]!, b7 = b[7]!, b8 = b[8]!, b9 = b[9]!, b10 = b[10]!, b11 = b[11]!, b12 = b[12]!, b13 = b[13]!, b14 = b[14]!, b15 = b[15]!;
  return [
    a0 * b0 + a4 * b1 + a8 * b2 + a12 * b3,
    a1 * b0 + a5 * b1 + a9 * b2 + a13 * b3,
    a2 * b0 + a6 * b1 + a10 * b2 + a14 * b3,
    a3 * b0 + a7 * b1 + a11 * b2 + a15 * b3,
    a0 * b4 + a4 * b5 + a8 * b6 + a12 * b7,
    a1 * b4 + a5 * b5 + a9 * b6 + a13 * b7,
    a2 * b4 + a6 * b5 + a10 * b6 + a14 * b7,
    a3 * b4 + a7 * b5 + a11 * b6 + a15 * b7,
    a0 * b8 + a4 * b9 + a8 * b10 + a12 * b11,
    a1 * b8 + a5 * b9 + a9 * b10 + a13 * b11,
    a2 * b8 + a6 * b9 + a10 * b10 + a14 * b11,
    a3 * b8 + a7 * b9 + a11 * b10 + a15 * b11,
    a0 * b12 + a4 * b13 + a8 * b14 + a12 * b15,
    a1 * b12 + a5 * b13 + a9 * b14 + a13 * b15,
    a2 * b12 + a6 * b13 + a10 * b14 + a14 * b15,
    a3 * b12 + a7 * b13 + a11 * b14 + a15 * b15
  ];
}

/** `Matrix4.transformPoint` on tuples: the point with the perspective divide. A missing point component reads as 0. */
export function transformPointDirect(m: ArrayLike<number>, point: ArrayLike<number>): Vec3 {
  const x = point[0] === undefined ? 0 : point[0];
  const y = point[1] === undefined ? 0 : point[1];
  const z = point[2] === undefined ? 0 : point[2];
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  const iw = w === 0 ? 1 : 1 / w;
  return [
    (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) * iw,
    (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) * iw,
    (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) * iw
  ];
}

/** `Matrix4.inverse` into a caller-supplied 16-element buffer (zero allocation). Throws the same `RangeError`s as `invertMat4Direct`. */
export function invertMat4DirectInto<T extends { [index: number]: number }>(m: ArrayLike<number>, out: T): T {
  const m0 = m[0]!, m1 = m[1]!, m2 = m[2]!, m3 = m[3]!, m4 = m[4]!, m5 = m[5]!, m6 = m[6]!, m7 = m[7]!;
  const m8 = m[8]!, m9 = m[9]!, m10 = m[10]!, m11 = m[11]!, m12 = m[12]!, m13 = m[13]!, m14 = m[14]!, m15 = m[15]!;
  const i0 = m5 * m10 * m15 - m5 * m11 * m14 - m9 * m6 * m15 + m9 * m7 * m14 + m13 * m6 * m11 - m13 * m7 * m10;
  const i4 = -m4 * m10 * m15 + m4 * m11 * m14 + m8 * m6 * m15 - m8 * m7 * m14 - m12 * m6 * m11 + m12 * m7 * m10;
  const i8 = m4 * m9 * m15 - m4 * m11 * m13 - m8 * m5 * m15 + m8 * m7 * m13 + m12 * m5 * m11 - m12 * m7 * m9;
  const i12 = -m4 * m9 * m14 + m4 * m10 * m13 + m8 * m5 * m14 - m8 * m6 * m13 - m12 * m5 * m10 + m12 * m6 * m9;
  const i1 = -m1 * m10 * m15 + m1 * m11 * m14 + m9 * m2 * m15 - m9 * m3 * m14 - m13 * m2 * m11 + m13 * m3 * m10;
  const i5 = m0 * m10 * m15 - m0 * m11 * m14 - m8 * m2 * m15 + m8 * m3 * m14 + m12 * m2 * m11 - m12 * m3 * m10;
  const i9 = -m0 * m9 * m15 + m0 * m11 * m13 + m8 * m1 * m15 - m8 * m3 * m13 - m12 * m1 * m11 + m12 * m3 * m9;
  const i13 = m0 * m9 * m14 - m0 * m10 * m13 - m8 * m1 * m14 + m8 * m2 * m13 + m12 * m1 * m10 - m12 * m2 * m9;
  const i2 = m1 * m6 * m15 - m1 * m7 * m14 - m5 * m2 * m15 + m5 * m3 * m14 + m13 * m2 * m7 - m13 * m3 * m6;
  const i6 = -m0 * m6 * m15 + m0 * m7 * m14 + m4 * m2 * m15 - m4 * m3 * m14 - m12 * m2 * m7 + m12 * m3 * m6;
  const i10 = m0 * m5 * m15 - m0 * m7 * m13 - m4 * m1 * m15 + m4 * m3 * m13 + m12 * m1 * m7 - m12 * m3 * m5;
  const i14 = -m0 * m5 * m14 + m0 * m6 * m13 + m4 * m1 * m14 - m4 * m2 * m13 - m12 * m1 * m6 + m12 * m2 * m5;
  const i3 = -m1 * m6 * m11 + m1 * m7 * m10 + m5 * m2 * m11 - m5 * m3 * m10 - m9 * m2 * m7 + m9 * m3 * m6;
  const i7 = m0 * m6 * m11 - m0 * m7 * m10 - m4 * m2 * m11 + m4 * m3 * m10 + m8 * m2 * m7 - m8 * m3 * m6;
  const i11 = -m0 * m5 * m11 + m0 * m7 * m9 + m4 * m1 * m11 - m4 * m3 * m9 - m8 * m1 * m7 + m8 * m3 * m5;
  const i15 = m0 * m5 * m10 - m0 * m6 * m9 - m4 * m1 * m10 + m4 * m2 * m9 + m8 * m1 * m6 - m8 * m2 * m5;

  const det = m0 * i0 + m1 * i4 + m2 * i8 + m3 * i12;
  // Same rule as Matrix4.inverse: no absolute epsilon; only a zero or non-finite determinant is singular.
  if (det === 0 || !Number.isFinite(det)) throw new RangeError("Matrix4 is singular.");
  const o0 = i0 / det, o1 = i1 / det, o2 = i2 / det, o3 = i3 / det;
  const o4 = i4 / det, o5 = i5 / det, o6 = i6 / det, o7 = i7 / det;
  const o8 = i8 / det, o9 = i9 / det, o10 = i10 / det, o11 = i11 / det;
  const o12 = i12 / det, o13 = i13 / det, o14 = i14 / det, o15 = i15 / det;
  if (
    !Number.isFinite(o0) || !Number.isFinite(o1) || !Number.isFinite(o2) || !Number.isFinite(o3) ||
    !Number.isFinite(o4) || !Number.isFinite(o5) || !Number.isFinite(o6) || !Number.isFinite(o7) ||
    !Number.isFinite(o8) || !Number.isFinite(o9) || !Number.isFinite(o10) || !Number.isFinite(o11) ||
    !Number.isFinite(o12) || !Number.isFinite(o13) || !Number.isFinite(o14) || !Number.isFinite(o15)
  ) {
    throw new RangeError("Matrix4 inverse is not finite.");
  }
  out[0] = o0; out[1] = o1; out[2] = o2; out[3] = o3;
  out[4] = o4; out[5] = o5; out[6] = o6; out[7] = o7;
  out[8] = o8; out[9] = o9; out[10] = o10; out[11] = o11;
  out[12] = o12; out[13] = o13; out[14] = o14; out[15] = o15;
  return out;
}

/** `Matrix4.inverse` on tuples. Throws the same `RangeError`s for a singular matrix and a non-finite result. */
export function invertMat4Direct(m: ArrayLike<number>): Mat4 {
  return invertMat4DirectInto(m, new Array(16) as Mat4);
}

// The eight corners of a box in the order `Bounds3.transform` visits them: 1 selects the max coordinate.
const CORNER_X = [0, 1, 0, 0, 1, 1, 0, 1];
const CORNER_Y = [0, 0, 1, 0, 1, 0, 1, 1];
const CORNER_Z = [0, 0, 0, 1, 0, 1, 1, 1];

/**
 * The box around the eight transformed corners of the box `min`..`max`, written into `outMin` and `outMax`, which must
 * hold +Infinity and -Infinity on entry (a new `Bounds3`). Each corner is `transformPointDirect` of that corner.
 */
export function transformBoxInto(outMin: Vec3, outMax: Vec3, min: ArrayLike<number>, max: ArrayLike<number>, m: ArrayLike<number>): void {
  const minX = min[0] === undefined ? 0 : min[0], minY = min[1] === undefined ? 0 : min[1], minZ = min[2] === undefined ? 0 : min[2];
  const maxX = max[0] === undefined ? 0 : max[0], maxY = max[1] === undefined ? 0 : max[1], maxZ = max[2] === undefined ? 0 : max[2];
  let loX = outMin[0], loY = outMin[1], loZ = outMin[2];
  let hiX = outMax[0], hiY = outMax[1], hiZ = outMax[2];
  for (let corner = 0; corner < 8; corner += 1) {
    const x = CORNER_X[corner] === 1 ? maxX : minX;
    const y = CORNER_Y[corner] === 1 ? maxY : minY;
    const z = CORNER_Z[corner] === 1 ? maxZ : minZ;
    const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    const iw = w === 0 ? 1 : 1 / w;
    const px = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) * iw;
    const py = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) * iw;
    const pz = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) * iw;
    loX = Math.min(loX, px); loY = Math.min(loY, py); loZ = Math.min(loZ, pz);
    hiX = Math.max(hiX, px); hiY = Math.max(hiY, py); hiZ = Math.max(hiZ, pz);
  }
  outMin[0] = loX; outMin[1] = loY; outMin[2] = loZ;
  outMax[0] = hiX; outMax[1] = hiY; outMax[2] = hiZ;
}
