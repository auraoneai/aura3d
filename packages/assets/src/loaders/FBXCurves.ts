/**
 * Tessellation of FBX curve and surface geometry: NURBS curves, NURBS surfaces (optionally trimmed), patches
 * (Bezier, quadratic Bezier, Cardinal, B-spline and linear) and polylines. Inputs are FBX control points in
 * homogeneous `[x, y, z, w]` form; outputs are plain position, normal and UV arrays in source units.
 */

export type P4 = readonly [number, number, number, number];
type Vec3 = [number, number, number];

/** Index of the knot span containing `t` (Piegl & Tiller A2.1). */
function findSpan(n: number, degree: number, t: number, knots: readonly number[]): number {
  if (t >= knots[n + 1]!) return n;
  if (t <= knots[degree]!) return degree;
  let low = degree, high = n + 1, mid = (low + high) >> 1;
  while (t < knots[mid]! || t >= knots[mid + 1]!) {
    if (t < knots[mid]!) high = mid; else low = mid;
    mid = (low + high) >> 1;
  }
  return mid;
}

/** Non-zero B-spline basis functions at `t` (Piegl & Tiller A2.2). */
function basis(span: number, t: number, degree: number, knots: readonly number[]): number[] {
  const N = [1], left = [0], right = [0];
  for (let j = 1; j <= degree; j++) {
    left[j] = t - knots[span + 1 - j]!; right[j] = knots[span + j]! - t;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const denominator = right[r + 1]! + left[j - r]!;
      const temp = denominator === 0 ? 0 : N[r]! / denominator;
      N[r] = saved + right[r + 1]! * temp; saved = left[j - r]! * temp;
    }
    N[j] = saved;
  }
  return N;
}

export interface NurbsCurveSpec {
  readonly degree: number;
  readonly knots: readonly number[];
  readonly points: readonly P4[];
}

/** Validate a knot vector against degree and control point count. */
export function checkNurbs(degree: number, knots: readonly number[], count: number, label: string): void {
  if (!Number.isInteger(degree) || degree < 1 || degree > 16) throw new Error(`FBX_INVALID_NURBS: ${label} order must be 2..17`);
  if (count <= degree) throw new Error(`FBX_INVALID_NURBS: ${label} needs more control points than its degree`);
  if (knots.length !== count + degree + 1) throw new Error(`FBX_INVALID_NURBS: ${label} knot vector must have ${count + degree + 1} entries, has ${knots.length}`);
  if (knots.some((k, i) => !Number.isFinite(k) || (i > 0 && k < knots[i - 1]!))) throw new Error(`FBX_INVALID_NURBS: ${label} knots must be finite and non-decreasing`);
  if (knots[count]! <= knots[degree]!) throw new Error(`FBX_INVALID_NURBS: ${label} has an empty parameter range`);
}

/** Rational curve point at `t`. */
export function curvePoint(spec: NurbsCurveSpec, t: number): Vec3 {
  const n = spec.points.length - 1, span = findSpan(n, spec.degree, t, spec.knots), N = basis(span, t, spec.degree, spec.knots);
  const acc = [0, 0, 0, 0];
  for (let i = 0; i <= spec.degree; i++) {
    const p = spec.points[span - spec.degree + i]!, w = p[3] || 1, b = N[i]!;
    acc[0]! += p[0] * w * b; acc[1]! += p[1] * w * b; acc[2]! += p[2] * w * b; acc[3]! += w * b;
  }
  const w = acc[3] || 1;
  return [acc[0]! / w, acc[1]! / w, acc[2]! / w];
}

/**
 * FBX curve forms. A closed curve repeats its first point; a periodic curve wraps its first `degree` points and
 * evaluates only the interior knot range, as the FBX SDK does.
 */
export function curveFromFBX(degree: number, form: string, points: readonly P4[], knots: readonly number[]): NurbsCurveSpec & { readonly range: [number, number] } {
  let pts = [...points];
  if (/^closed$/i.test(form) && pts.length && pts[0]!.some((v, i) => v !== pts[pts.length - 1]![i])) pts.push(pts[0]!);
  if (/^periodic$/i.test(form)) for (let i = 0; i < degree; i++) pts.push(points[i]!);
  if (knots.length !== pts.length + degree + 1 && /^periodic$/i.test(form)) {
    // Many writers store only the interior knots of a periodic curve; extend them uniformly at both ends.
    const extended = [...knots];
    while (extended.length < pts.length + degree + 1) {
      const step = extended.length > 1 ? extended[extended.length - 1]! - extended[extended.length - 2]! || 1 : 1;
      extended.push(extended[extended.length - 1]! + step);
    }
    knots = extended;
  }
  checkNurbs(degree, knots, pts.length, "curve");
  const range: [number, number] = [knots[degree]!, knots[pts.length]!];
  return { degree, knots, points: pts, range };
}

/** Sample a curve as a polyline with `segments` equal parameter steps. */
export function tessellateCurve(spec: NurbsCurveSpec & { readonly range: readonly [number, number] }, segments: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i <= segments; i++) out.push(curvePoint(spec, spec.range[0] + (spec.range[1] - spec.range[0]) * (i / segments)));
  return out;
}

export interface SurfaceSpec {
  readonly degreeU: number; readonly degreeV: number;
  readonly countU: number; readonly countV: number;
  readonly knotsU: readonly number[]; readonly knotsV: readonly number[];
  /** `countU * countV` points, U varying fastest. */
  readonly points: readonly P4[];
}

export function surfacePoint(s: SurfaceSpec, u: number, v: number): Vec3 {
  const su = findSpan(s.countU - 1, s.degreeU, u, s.knotsU), sv = findSpan(s.countV - 1, s.degreeV, v, s.knotsV);
  const Nu = basis(su, u, s.degreeU, s.knotsU), Nv = basis(sv, v, s.degreeV, s.knotsV);
  const acc = [0, 0, 0, 0];
  for (let j = 0; j <= s.degreeV; j++) for (let i = 0; i <= s.degreeU; i++) {
    const p = s.points[(sv - s.degreeV + j) * s.countU + (su - s.degreeU + i)]!, w = (p[3] || 1) * Nu[i]! * Nv[j]!;
    acc[0]! += p[0] * w; acc[1]! += p[1] * w; acc[2]! += p[2] * w; acc[3]! += w;
  }
  const w = acc[3] || 1;
  return [acc[0]! / w, acc[1]! / w, acc[2]! / w];
}

export interface SurfaceMesh { positions: number[]; normals: number[]; uvs: number[]; /** Parameter-space (u, v) of each vertex, for trimming. */ params: number[]; indices: number[] }

/**
 * Tessellate a parametric surface on a regular `stepsU x stepsV` grid. `point(u, v)` takes normalized
 * parameters in [0, 1]. Normals come from central differences; `flip` reverses winding and normals.
 */
export function tessellateGrid(point: (u: number, v: number) => Vec3, stepsU: number, stepsV: number, flip = false): SurfaceMesh {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], params: number[] = [], indices: number[] = [];
  const h = 1e-4;
  for (let j = 0; j <= stepsV; j++) for (let i = 0; i <= stepsU; i++) {
    const u = i / stepsU, v = j / stepsV, p = point(u, v);
    const du = point(Math.min(1, u + h), v), du0 = point(Math.max(0, u - h), v), dv = point(u, Math.min(1, v + h)), dv0 = point(u, Math.max(0, v - h));
    const tu = [du[0] - du0[0], du[1] - du0[1], du[2] - du0[2]], tv = [dv[0] - dv0[0], dv[1] - dv0[1], dv[2] - dv0[2]];
    let n: Vec3 = [tu[1]! * tv[2]! - tu[2]! * tv[1]!, tu[2]! * tv[0]! - tu[0]! * tv[2]!, tu[0]! * tv[1]! - tu[1]! * tv[0]!];
    const l = Math.hypot(...n); n = l > 1e-20 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 0, 1];
    if (flip) n = [-n[0], -n[1], -n[2]];
    positions.push(...p); normals.push(...n); uvs.push(u, v); params.push(u, v);
  }
  const row = stepsU + 1;
  for (let j = 0; j < stepsV; j++) for (let i = 0; i < stepsU; i++) {
    const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
    if (flip) indices.push(a, c, b, b, c, d); else indices.push(a, b, c, b, d, c);
  }
  return { positions, normals, uvs, params, indices };
}

export function nurbsSurfaceEvaluator(s: SurfaceSpec): (u: number, v: number) => Vec3 {
  const u0 = s.knotsU[s.degreeU]!, u1 = s.knotsU[s.countU]!, v0 = s.knotsV[s.degreeV]!, v1 = s.knotsV[s.countV]!;
  return (u, v) => surfacePoint(s, u0 + (u1 - u0) * u, v0 + (v1 - v0) * v);
}

/** Even-odd point-in-polygon test in parameter space. */
function inside(polygon: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!, [xj, yj] = polygon[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * Remove triangles whose parameter-space centroid lies outside the outer boundary or inside an inner one.
 * Boundaries are polylines in the surface's normalized (u, v) space; the first is the outer boundary.
 */
export function trimSurface(mesh: SurfaceMesh, boundaries: readonly (readonly (readonly [number, number])[])[]): SurfaceMesh {
  if (!boundaries.length) return mesh;
  const [outer, ...holes] = boundaries;
  const kept: number[] = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    let cu = 0, cv = 0;
    for (let k = 0; k < 3; k++) { const i = mesh.indices[t + k]!; cu += mesh.params[i * 2]! / 3; cv += mesh.params[i * 2 + 1]! / 3; }
    if (inside(outer!, cu, cv) && !holes.some(hole => inside(hole, cu, cv))) kept.push(mesh.indices[t]!, mesh.indices[t + 1]!, mesh.indices[t + 2]!);
  }
  return { ...mesh, indices: kept };
}

/** FBX patch types and their segment basis. */
export type PatchType = "bezier" | "bezier-quadratic" | "cardinal" | "bspline" | "linear";
export function patchType(name: string): PatchType | undefined {
  const n = name.toLowerCase().replace(/[^a-z]/g, "");
  if (n === "bezier" || n === "ebezier") return "bezier";
  if (n === "bezierquadratic" || n === "ebezierquadratic") return "bezier-quadratic";
  if (n === "cardinal" || n === "ecardinal") return "cardinal";
  if (n === "bspline" || n === "ebspline") return "bspline";
  if (n === "linear" || n === "elinear") return "linear";
  return undefined;
}

/** Points of one patch direction: count, control-point fetch, closed flag → evaluator over t in [0, 1]. */
export function patchCurve(type: PatchType, count: number, closed: boolean): { segments: number; weights: (t: number) => Array<[number, number]> } {
  const index = (i: number) => closed ? ((i % count) + count) % count : Math.max(0, Math.min(count - 1, i));
  if (type === "linear") {
    const segments = closed ? count : count - 1;
    return { segments, weights: t => { const x = t * segments, s = Math.min(segments - 1, Math.floor(x)), f = x - s; return [[index(s), 1 - f], [index(s + 1), f]]; } };
  }
  if (type === "bezier" || type === "bezier-quadratic") {
    const order = type === "bezier" ? 3 : 2;
    if (!closed && (count - 1) % order) throw new Error(`FBX_INVALID_PATCH: a ${type} patch needs ${order}k+1 control points per direction`);
    const segments = closed ? Math.floor(count / order) : (count - 1) / order;
    return { segments, weights: t => {
      const x = t * segments, s = Math.min(segments - 1, Math.floor(x)), f = x - s, g = 1 - f;
      const b = order === 3 ? [g * g * g, 3 * f * g * g, 3 * f * f * g, f * f * f] : [g * g, 2 * f * g, f * f];
      return b.map((w, k) => [index(s * order + k), w] as [number, number]);
    } };
  }
  // Cardinal (Catmull-Rom, tension 0.5) and uniform cubic B-spline segments over four neighbouring points.
  const segments = closed ? count : count - 1;
  return { segments, weights: t => {
    const x = t * segments, s = Math.min(segments - 1, Math.floor(x)), f = x - s, f2 = f * f, f3 = f2 * f;
    const w = type === "cardinal"
      ? [(-f3 + 2 * f2 - f) / 2, (3 * f3 - 5 * f2 + 2) / 2, (-3 * f3 + 4 * f2 + f) / 2, (f3 - f2) / 2]
      : [(1 - f) ** 3 / 6, (3 * f3 - 6 * f2 + 4) / 6, (-3 * f3 + 3 * f2 + 3 * f + 1) / 6, f3 / 6];
    return w.map((weight, k) => [index(s - 1 + k), weight] as [number, number]);
  } };
}

export function patchEvaluator(typeU: PatchType, typeV: PatchType, countU: number, countV: number, closedU: boolean, closedV: boolean, points: readonly P4[]) {
  const cu = patchCurve(typeU, countU, closedU), cv = patchCurve(typeV, countV, closedV);
  return {
    segmentsU: cu.segments, segmentsV: cv.segments,
    point: (u: number, v: number): Vec3 => {
      const out: Vec3 = [0, 0, 0];
      for (const [j, wv] of cv.weights(v)) for (const [i, wu] of cu.weights(u)) {
        const p = points[j * countU + i]!, w = wu * wv;
        out[0] += p[0] * w; out[1] += p[1] * w; out[2] += p[2] * w;
      }
      return out;
    }
  };
}
