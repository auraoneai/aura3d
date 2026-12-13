import { Vector3 } from "../Vector3.js";
import type { RationalControlPoint } from "./NURBSCurve.js";

// three.js r187 parity: examples/jsm/curves/NURBSUtils.js. The algorithms are A2.1, A2.2, A2.3, A3.2 and
// A4.2 of Piegl and Tiller, "The NURBS Book" (2nd ed.). Parameters here are in knot units, as in three.

function checkKnots(degree: number, knots: readonly number[]): number {
  if (!Number.isInteger(degree) || degree < 0) throw new RangeError("NURBSUtils: degree must be a nonnegative integer.");
  const count = knots.length - degree - 1;
  if (count <= degree) throw new RangeError("NURBSUtils: a knot vector needs more than 2 * degree + 1 entries.");
  for (let i = 0; i < knots.length; i += 1) {
    if (!Number.isFinite(knots[i]!) || (i > 0 && knots[i]! < knots[i - 1]!)) throw new RangeError("NURBSUtils: knots must be finite and nondecreasing.");
  }
  if (!(knots[degree]! < knots[count]!)) throw new RangeError("NURBSUtils: the active knot domain is empty.");
  return count;
}

/**
 * The knot span index `i` with `knots[i] <= u < knots[i + 1]` inside the active domain (A2.1). The end of
 * the domain returns the last nonempty span, so repeated end knots are handled.
 */
export function findSpan(degree: number, u: number, knots: readonly number[]): number {
  const count = checkKnots(degree, knots);
  if (!Number.isFinite(u) || u < knots[degree]! || u > knots[count]!) throw new RangeError("NURBSUtils: u must lie in the active knot domain.");
  if (u >= knots[count]!) {
    let span = count - 1;
    while (span > degree && knots[span]! >= knots[count]!) span -= 1;
    return span;
  }
  let low = degree, high = count;
  let mid = Math.floor((low + high) / 2);
  while (u < knots[mid]! || u >= knots[mid + 1]!) {
    if (u < knots[mid]!) high = mid; else low = mid;
    mid = Math.floor((low + high) / 2);
  }
  return mid;
}

/** The `degree + 1` nonzero basis values N[span - degree .. span] at `u` (A2.2). They sum to one. */
export function basisFunctions(span: number, u: number, degree: number, knots: readonly number[]): number[] {
  return basisDerivatives(span, u, degree, 0, knots)[0]!;
}

/** Basis values and derivatives: `result[k][j]` is the k-th derivative of N[span - degree + j] at `u` (A2.3). */
export function basisDerivatives(span: number, u: number, degree: number, order: number, knots: readonly number[]): number[][] {
  const count = checkKnots(degree, knots);
  if (!Number.isInteger(span) || span < degree || span >= count || knots[span]! >= knots[span + 1]!) throw new RangeError("NURBSUtils: span must index a nonempty knot interval in the active domain.");
  if (!Number.isInteger(order) || order < 0) throw new RangeError("NURBSUtils: order must be a nonnegative integer.");
  const p = degree, n = Math.min(order, p);
  const ndu: number[][] = Array.from({ length: p + 1 }, () => Array<number>(p + 1).fill(0));
  const left = Array<number>(p + 1).fill(0), right = Array<number>(p + 1).fill(0);
  ndu[0]![0] = 1;
  for (let j = 1; j <= p; j += 1) {
    left[j] = u - knots[span + 1 - j]!;
    right[j] = knots[span + j]! - u;
    let saved = 0;
    for (let r = 0; r < j; r += 1) {
      ndu[j]![r] = right[r + 1]! + left[j - r]!;
      const temp = ndu[r]![j - 1]! / ndu[j]![r]!;
      ndu[r]![j] = saved + right[r + 1]! * temp;
      saved = left[j - r]! * temp;
    }
    ndu[j]![j] = saved;
  }
  const ders: number[][] = Array.from({ length: order + 1 }, () => Array<number>(p + 1).fill(0));
  for (let j = 0; j <= p; j += 1) ders[0]![j] = ndu[j]![p]!;
  for (let r = 0; r <= p; r += 1) {
    let s1 = 0, s2 = 1;
    const a = [Array<number>(p + 1).fill(0), Array<number>(p + 1).fill(0)];
    a[0]![0] = 1;
    for (let k = 1; k <= n; k += 1) {
      let d = 0;
      const rk = r - k, pk = p - k;
      if (r >= k) {
        a[s2]![0] = a[s1]![0]! / ndu[pk + 1]![rk]!;
        d = a[s2]![0]! * ndu[rk]![pk]!;
      }
      const j1 = rk >= -1 ? 1 : -rk;
      const j2 = r - 1 <= pk ? k - 1 : p - r;
      for (let j = j1; j <= j2; j += 1) {
        a[s2]![j] = (a[s1]![j]! - a[s1]![j - 1]!) / ndu[pk + 1]![rk + j]!;
        d += a[s2]![j]! * ndu[rk + j]![pk]!;
      }
      if (r <= pk) {
        a[s2]![k] = -a[s1]![k - 1]! / ndu[pk + 1]![r]!;
        d += a[s2]![k]! * ndu[r]![pk]!;
      }
      ders[k]![r] = d;
      [s1, s2] = [s2, s1];
    }
  }
  let factor = p;
  for (let k = 1; k <= n; k += 1) {
    for (let j = 0; j <= p; j += 1) ders[k]![j]! *= factor;
    factor *= p - k;
  }
  return ders;
}

function checkPoints(degree: number, knots: readonly number[], points: readonly RationalControlPoint[]): void {
  if (points.length !== knots.length - degree - 1) throw new RangeError("NURBSUtils: control point count must be knots.length - degree - 1.");
  for (const point of points) if (![point.x, point.y, point.z, point.w].every(Number.isFinite)) throw new RangeError("NURBSUtils: control points must be finite.");
}

/** Homogeneous derivatives `[x w, y w, z w, w]` through `order` at `u` (A3.2 on weighted points). */
export function homogeneousDerivatives(degree: number, knots: readonly number[], points: readonly RationalControlPoint[], u: number, order: number): RationalControlPoint[] {
  checkPoints(degree, knots, points);
  const span = findSpan(degree, u, knots);
  const basis = basisDerivatives(span, u, degree, order, knots);
  return basis.map((row) => {
    let x = 0, y = 0, z = 0, w = 0;
    row.forEach((value, j) => {
      const point = points[span - degree + j]!;
      x += value * point.x * point.w; y += value * point.y * point.w; z += value * point.z * point.w; w += value * point.w;
    });
    return { x, y, z, w };
  });
}

/** The homogeneous point `[x w, y w, z w, w]` at `u` (three's `calcBSplinePoint` on weighted points). */
export function homogeneousPoint(degree: number, knots: readonly number[], points: readonly RationalControlPoint[], u: number): RationalControlPoint {
  return homogeneousDerivatives(degree, knots, points, u, 0)[0]!;
}

/** Cartesian point and derivatives with respect to `u` through `order` (A4.2, three's `calcNURBSDerivatives`). */
export function rationalDerivatives(degree: number, knots: readonly number[], points: readonly RationalControlPoint[], u: number, order: number): Vector3[] {
  const homogeneous = homogeneousDerivatives(degree, knots, points, u, order);
  const w0 = homogeneous[0]!.w;
  if (w0 === 0 || !Number.isFinite(1 / w0)) throw new RangeError("NURBSUtils: the rational denominator is zero at u.");
  const result: Vector3[] = [];
  for (let k = 0; k <= order; k += 1) {
    const h = homogeneous[k]!;
    let v = new Vector3(h.x, h.y, h.z);
    let binomial = 1;
    for (let i = 1; i <= k; i += 1) {
      binomial = binomial * (k - i + 1) / i;
      v = v.addScaled(result[k - i]!, -binomial * homogeneous[i]!.w);
    }
    result.push(v.multiplyScalar(1 / w0));
  }
  return result;
}

/** Validated knot-span, basis and rational helpers (three's `NURBSUtils`), in knot units. */
export const NURBSUtils = Object.freeze({ findSpan, basisFunctions, basisDerivatives, homogeneousPoint, homogeneousDerivatives, rationalDerivatives });
