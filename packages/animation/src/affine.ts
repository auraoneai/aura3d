import type { Mat4, Quat, Vec3 } from "./Keyframe.js";

/** Inverse of a column-major affine matrix (last row 0 0 0 1), or `undefined` when singular. */
export function invertAffineMat4(source: ArrayLike<number>, offset = 0): Mat4 | undefined {
  const a = source[offset]!, b = source[offset + 1]!, c = source[offset + 2]!;
  const d = source[offset + 4]!, e = source[offset + 5]!, f = source[offset + 6]!;
  const g = source[offset + 8]!, h = source[offset + 9]!, i = source[offset + 10]!;
  const tx = source[offset + 12]!, ty = source[offset + 13]!, tz = source[offset + 14]!;
  const c0 = e * i - f * h, c1 = c * h - b * i, c2 = b * f - c * e;
  const determinant = a * c0 + d * c1 + g * c2;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-30) return undefined;
  const k = 1 / determinant;
  const m0 = c0 * k, m1 = c1 * k, m2 = c2 * k;
  const m4 = (f * g - d * i) * k, m5 = (a * i - c * g) * k, m6 = (c * d - a * f) * k;
  const m8 = (d * h - e * g) * k, m9 = (b * g - a * h) * k, m10 = (a * e - b * d) * k;
  return [
    m0, m1, m2, 0,
    m4, m5, m6, 0,
    m8, m9, m10, 0,
    -(m0 * tx + m4 * ty + m8 * tz), -(m1 * tx + m5 * ty + m9 * tz), -(m2 * tx + m6 * ty + m10 * tz), 1
  ] as unknown as Mat4;
}

/** Splits a column-major affine matrix into translation, rotation and scale. */
export function decomposeAffineMat4(m: ArrayLike<number>, offset = 0): { translation: Vec3; rotation: Quat; scale: Vec3 } {
  const at = (index: number): number => m[offset + index]!;
  let sx = Math.hypot(at(0), at(1), at(2));
  const sy = Math.hypot(at(4), at(5), at(6));
  const sz = Math.hypot(at(8), at(9), at(10));
  const determinant = at(0) * (at(5) * at(10) - at(6) * at(9)) - at(4) * (at(1) * at(10) - at(2) * at(9)) + at(8) * (at(1) * at(6) - at(2) * at(5));
  if (determinant < 0) sx = -sx; // a mirrored matrix keeps its handedness in the scale
  const ix = sx === 0 ? 0 : 1 / sx, iy = sy === 0 ? 0 : 1 / sy, iz = sz === 0 ? 0 : 1 / sz;
  // Rotation entries named row then column.
  const m11 = at(0) * ix, m21 = at(1) * ix, m31 = at(2) * ix;
  const m12 = at(4) * iy, m22 = at(5) * iy, m32 = at(6) * iy;
  const m13 = at(8) * iz, m23 = at(9) * iz, m33 = at(10) * iz;
  const trace = m11 + m22 + m33;
  let x: number, y: number, z: number, w: number;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / s; x = (m32 - m23) * s; y = (m13 - m31) * s; z = (m21 - m12) * s;
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    w = (m32 - m23) / s; x = 0.25 * s; y = (m12 + m21) / s; z = (m13 + m31) / s;
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    w = (m13 - m31) / s; x = (m12 + m21) / s; y = 0.25 * s; z = (m23 + m32) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    w = (m21 - m12) / s; x = (m13 + m31) / s; y = (m23 + m32) / s; z = 0.25 * s;
  }
  return { translation: [at(12), at(13), at(14)], rotation: [x, y, z, w], scale: [sx, sy, sz] };
}
