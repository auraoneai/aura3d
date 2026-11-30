/**
 * Scalar spline/Bézier basis functions shared by the curve classes —
 * three.js `extras/core/Interpolations.js` parity.
 */

/**
 * One coordinate of a Catmull-Rom spline between `p1` and `p2`, at `t` from 0 to 1. `p0` and `p3` are the
 * neighbouring points that shape the curve. Uniform spacing, tension 0.5. Call it once per axis.
 *
 * @example
 * ```ts
 * import { CatmullRom } from "@aura3d/engine/math";
 *
 * console.log(CatmullRom(0, 0, 1, 2, 3), CatmullRom(1, 0, 1, 2, 3)); // 1 2: it passes through p1 and p2
 * console.log(CatmullRom(0.5, 0, 1, 2, 3));                          // 1.5
 * ```
 */
export function CatmullRom(t: number, p0: number, p1: number, p2: number, p3: number): number {
  const v0 = (p2 - p0) * 0.5;
  const v1 = (p3 - p1) * 0.5;
  const t2 = t * t;
  const t3 = t * t2;
  return (2 * p1 - 2 * p2 + v0 + v1) * t3 + (-3 * p1 + 3 * p2 - 2 * v0 - v1) * t2 + v0 * t + p1;
}

/**
 * One coordinate of a quadratic Bezier curve from `p0` to `p2` with control value `p1`, at `t` from 0 to 1.
 *
 * @example
 * ```ts
 * import { QuadraticBezier } from "@aura3d/engine/math";
 *
 * console.log(QuadraticBezier(0.5, 0, 10, 0)); // 5: pulled halfway toward the control value
 * ```
 */
export function QuadraticBezier(t: number, p0: number, p1: number, p2: number): number {
  const k = 1 - t;
  return k * k * p0 + 2 * (1 - t) * t * p1 + t * t * p2;
}

/**
 * One coordinate of a cubic Bezier curve from `p0` to `p3` with control values `p1` and `p2`, at `t` from
 * 0 to 1.
 *
 * @example
 * ```ts
 * import { CubicBezier } from "@aura3d/engine/math";
 *
 * console.log(CubicBezier(0.5, 0, 0, 8, 8)); // 4
 * ```
 */
export function CubicBezier(t: number, p0: number, p1: number, p2: number, p3: number): number {
  const k = 1 - t;
  return k * k * k * p0 + 3 * k * k * t * p1 + 3 * (1 - t) * t * t * p2 + t * t * t * p3;
}
