/**
 * Bounded geometry kernel for the built-in 3DM reader: rational B-spline (Cox–de Boor) evaluation of
 * openNURBS curves and surfaces, the analytic curve and surface types Rhino stores, trimmed-face
 * tessellation and planar region triangulation. It is independently authored from the openNURBS data
 * definitions (homogeneous rational control points, knot vectors without the two superfluous end knots).
 *
 * Tessellation: each face is sampled on a (u, v) grid whose density follows the measured chord error,
 * triangles fully inside the trim region are kept, triangles crossing a trim loop are subdivided and the
 * smallest ones are cut by the local trim segment, so the boundary follows the trim curves.
 */

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

export interface Curve {
  readonly dim: number;
  readonly domain: readonly [number, number];
  /** Spans hint for sampling density. */
  readonly spans: number;
  at(t: number): Vec3;
}

export interface Surface {
  readonly domain: readonly [readonly [number, number], readonly [number, number]];
  readonly spans: readonly [number, number];
  at(u: number, v: number): Vec3;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => { const n = Math.hypot(...a); return n > 0 ? scale(a, 1 / n) : [0, 0, 0]; };

/** Pad an openNURBS knot vector (order + cv_count - 2 knots) to the standard order + cv_count form. */
function fullKnots(knots: readonly number[]): number[] { return [knots[0]!, ...knots, knots[knots.length - 1]!]; }

/** Index of the knot span holding t and the non-zero B-spline basis values (Cox–de Boor, The NURBS Book A2.2). */
function basis(order: number, knots: readonly number[], count: number, t: number): { span: number; values: number[] } {
  const p = order - 1;
  let span = p;
  if (t >= knots[count]!) span = count - 1;
  else { while (span < count - 1 && t >= knots[span + 1]!) span++; }
  const values = new Array<number>(order).fill(0), left = new Array<number>(order).fill(0), right = new Array<number>(order).fill(0);
  values[0] = 1;
  for (let j = 1; j <= p; j++) {
    left[j] = t - knots[span + 1 - j]!;
    right[j] = knots[span + j]! - t;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const denominator = right[r + 1]! + left[j - r]!;
      const temp = denominator === 0 ? 0 : values[r]! / denominator;
      values[r] = saved + right[r + 1]! * temp;
      saved = left[j - r]! * temp;
    }
    values[j] = saved;
  }
  return { span, values };
}

/** ON_NurbsCurve: `cvs` holds cv_count rows of dim (+1 when rational, homogeneous) values. */
export function nurbsCurve(dim: number, rational: boolean, order: number, knots: readonly number[], cvs: readonly number[][]): Curve {
  if (order < 2 || cvs.length < order || knots.length !== order + cvs.length - 2) throw new Error("RHINO_BAD_GEOMETRY: invalid NURBS curve");
  const k = fullKnots(knots);
  const domain: [number, number] = [knots[order - 2]!, knots[cvs.length - 1]!];
  return {
    dim, domain, spans: Math.max(1, cvs.length - order + 1),
    at(t) {
      const { span, values } = basis(order, k, cvs.length, Math.min(domain[1], Math.max(domain[0], t)));
      const point = [0, 0, 0, 0];
      for (let i = 0; i < order; i++) {
        const cv = cvs[span - order + 1 + i]!;
        for (let c = 0; c < dim; c++) point[c]! += values[i]! * cv[c]!;
        point[3]! += values[i]! * (rational ? cv[dim]! : 1);
      }
      const w = point[3]! || 1;
      return [point[0]! / w, dim > 1 ? point[1]! / w : 0, dim > 2 ? point[2]! / w : 0];
    }
  };
}

/** ON_NurbsSurface: `cvs[i][j]` for i < cv_count0, j < cv_count1. */
export function nurbsSurface(dim: number, rational: boolean, order: readonly [number, number], knots: readonly [readonly number[], readonly number[]], cvs: readonly (readonly number[][])[]): Surface {
  const count: [number, number] = [cvs.length, cvs[0]?.length ?? 0];
  for (const d of [0, 1]) if (order[d]! < 2 || count[d]! < order[d]! || knots[d]!.length !== order[d]! + count[d]! - 2) throw new Error("RHINO_BAD_GEOMETRY: invalid NURBS surface");
  const k = [fullKnots(knots[0]), fullKnots(knots[1])];
  const domain = [0, 1].map((d) => [knots[d]![order[d]! - 2]!, knots[d]![count[d]! - 1]!] as const) as unknown as Surface["domain"];
  return {
    domain, spans: [Math.max(1, count[0] - order[0] + 1), Math.max(1, count[1] - order[1] + 1)],
    at(u, v) {
      const bu = basis(order[0], k[0]!, count[0], Math.min(domain[0][1], Math.max(domain[0][0], u)));
      const bv = basis(order[1], k[1]!, count[1], Math.min(domain[1][1], Math.max(domain[1][0], v)));
      const point = [0, 0, 0, 0];
      for (let i = 0; i < order[0]; i++) for (let j = 0; j < order[1]; j++) {
        const cv = cvs[bu.span - order[0] + 1 + i]![bv.span - order[1] + 1 + j]!, b = bu.values[i]! * bv.values[j]!;
        for (let c = 0; c < Math.min(dim, 3); c++) point[c]! += b * cv[c]!;
        point[3]! += b * (rational ? cv[dim]! : 1);
      }
      const w = point[3]! || 1;
      return [point[0]! / w, point[1]! / w, point[2]! / w];
    }
  };
}

const remap = (t: number, from: readonly [number, number], to: readonly [number, number]) =>
  from[1] === from[0] ? to[0] : to[0] + (t - from[0]) / (from[1] - from[0]) * (to[1] - to[0]);

export function lineCurve(from: Vec3, to: Vec3, domain: readonly [number, number], dim: number): Curve {
  return { dim, domain, spans: 1, at: (t) => add(from, scale(sub(to, from), remap(t, domain, [0, 1]))) };
}

export function polylineCurve(points: readonly Vec3[], params: readonly number[], dim: number): Curve {
  if (points.length < 2) throw new Error("RHINO_BAD_GEOMETRY: polyline needs two points");
  const t = params.length === points.length ? params : points.map((_, i) => i);
  return {
    dim, domain: [t[0]!, t[t.length - 1]!], spans: points.length - 1,
    at(x) {
      let i = 0;
      while (i < t.length - 2 && x > t[i + 1]!) i++;
      const s = t[i + 1] === t[i] ? 0 : Math.min(1, Math.max(0, (x - t[i]!) / (t[i + 1]! - t[i]!)));
      return add(points[i]!, scale(sub(points[i + 1]!, points[i]!), s));
    }
  };
}

export interface Plane { readonly origin: Vec3; readonly x: Vec3; readonly y: Vec3; readonly z: Vec3 }

export function arcCurve(plane: Plane, radius: number, angle: readonly [number, number], domain: readonly [number, number], dim: number): Curve {
  return {
    dim, domain, spans: Math.max(1, Math.ceil(Math.abs(angle[1] - angle[0]) / (Math.PI / 2))),
    at(t) {
      const a = remap(t, domain, angle);
      return add(plane.origin, add(scale(plane.x, radius * Math.cos(a)), scale(plane.y, radius * Math.sin(a))));
    }
  };
}

/** ON_PolyCurve: segment i spans params[i]..params[i + 1] of the polycurve domain. */
export function polyCurve(segments: readonly Curve[], params: readonly number[]): Curve {
  if (!segments.length || params.length !== segments.length + 1) throw new Error("RHINO_BAD_GEOMETRY: invalid polycurve");
  return {
    dim: Math.max(...segments.map((s) => s.dim)), domain: [params[0]!, params[params.length - 1]!],
    spans: segments.reduce((sum, s) => sum + s.spans, 0),
    at(t) {
      let i = 0;
      while (i < segments.length - 1 && t > params[i + 1]!) i++;
      return segments[i]!.at(remap(t, [params[i]!, params[i + 1]!], segments[i]!.domain));
    }
  };
}

export function planeSurface(plane: Plane, domain: Surface["domain"], extents: Surface["domain"]): Surface {
  return {
    domain, spans: [1, 1],
    at: (u, v) => add(plane.origin, add(scale(plane.x, remap(u, domain[0], extents[0])), scale(plane.y, remap(v, domain[1], extents[1]))))
  };
}

/** ON_RevSurface: the profile rotated about the axis; u is the angle parameter unless transposed. */
export function revSurface(axisFrom: Vec3, axisTo: Vec3, angle: readonly [number, number], angleDomain: readonly [number, number], profile: Curve, transposed: boolean): Surface {
  const axis = unit(sub(axisTo, axisFrom));
  const rotate = (p: Vec3, a: number): Vec3 => {
    const r = sub(p, axisFrom), c = Math.cos(a), s = Math.sin(a);
    // Rodrigues' rotation about the unit axis.
    return add(axisFrom, add(add(scale(r, c), scale(cross(axis, r), s)), scale(axis, dot(axis, r) * (1 - c))));
  };
  const spansA = Math.max(1, Math.ceil(Math.abs(angle[1] - angle[0]) / (Math.PI / 2)));
  const at = (s: number, t: number) => rotate(profile.at(t), remap(s, angleDomain, angle));
  return transposed
    ? { domain: [profile.domain, angleDomain], spans: [profile.spans, spansA], at: (u, v) => at(v, u) }
    : { domain: [angleDomain, profile.domain], spans: [spansA, profile.spans], at };
}

export function sumSurface(base: Vec3, a: Curve, b: Curve): Surface {
  return { domain: [a.domain, b.domain], spans: [a.spans, b.spans], at: (u, v) => add(base, add(a.at(u), b.at(v))) };
}

/** ON_Extrusion side surface: profile (2D, in the frame z = path tangent, y = up) swept along the path line. */
export function extrusionSurface(profile: Curve, from: Vec3, to: Vec3, up: Vec3, pathT: readonly [number, number], transposed: boolean): { surface: Surface; frame: (p: Vec2, s: number) => Vec3 } {
  const z = unit(sub(to, from)), y = unit(sub(up, scale(z, dot(up, z)))), x = cross(y, z);
  const frame = (p: Vec2, s: number): Vec3 => {
    const origin = add(from, scale(sub(to, from), pathT[0] + s * (pathT[1] - pathT[0])));
    return add(origin, add(scale(x, p[0]), scale(y, p[1])));
  };
  const at = (t: number, s: number) => { const p = profile.at(t); return frame([p[0], p[1]], s); };
  const surface: Surface = transposed
    ? { domain: [[0, 1], profile.domain], spans: [1, profile.spans], at: (u, v) => at(v, u) }
    : { domain: [profile.domain, [0, 1]], spans: [profile.spans, 1], at };
  return { surface, frame };
}

/** Sample a curve into a polyline with density from its span count. */
export function sampleCurve(curve: Curve, reversed = false, domain = curve.domain, perSpan = 16): Vec3[] {
  const n = Math.min(4096, Math.max(1, curve.spans * (curve.spans === 1 && isStraight(curve, domain) ? 1 : perSpan)));
  const points = Array.from({ length: n + 1 }, (_, i) => curve.at(domain[0] + (domain[1] - domain[0]) * i / n));
  return reversed ? points.reverse() : points;
}
function isStraight(curve: Curve, domain: readonly [number, number]): boolean {
  const a = curve.at(domain[0]), b = curve.at(domain[1]), m = curve.at((domain[0] + domain[1]) / 2);
  const chord = sub(b, a), length = Math.hypot(...chord);
  return length > 0 && Math.hypot(...cross(sub(m, a), chord)) / length < length * 1e-9;
}

// ------------------------------------------------------------------ trimmed tessellation

export interface TessellatedFace { readonly positions: Vec3[]; readonly normals: Vec3[]; readonly uvs: Vec2[]; readonly triangles: [number, number, number][] }

function inside(point: Vec2, loops: readonly Vec2[][]): boolean {
  let odd = false;
  for (const loop of loops) for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i]!, b = loop[j]!;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}
const area2 = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = area2(c, d, a), d2 = area2(c, d, b), d3 = area2(a, b, c), d4 = area2(a, b, d);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

/** Clip a convex polygon by the half-plane on the `keep` side of the line through a, b (Sutherland–Hodgman). */
function clipHalfPlane(polygon: Vec2[], a: Vec2, b: Vec2, keepSign: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i]!, q = polygon[(i + 1) % polygon.length]!;
    const sp = area2(a, b, p) * keepSign, sq = area2(a, b, q) * keepSign;
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}

/**
 * Tessellate `surface` over the region bounded by `loops` (parameter-space polylines; even-odd fill, so
 * inner loops are holes). Without loops the whole domain is used. `maxTriangles` bounds the output.
 */
export function tessellateFace(surface: Surface, loops: readonly Vec2[][], reversed: boolean, maxTriangles: number): TessellatedFace {
  const [[u0, u1], [v0, v1]] = surface.domain;
  const region = loops.length ? loops : [[[u0, v0], [u1, v0], [u1, v1], [u0, v1]] as Vec2[]];
  // Grid density from the chord error of a coarse probe: error falls with 1 / n^2.
  const probe = (n: number, d: 0 | 1) => {
    let size = 0, deviation = 0;
    for (let a = 0; a <= 4; a++) for (let i = 0; i < n; i++) {
      const fix = d === 0 ? v0 + (v1 - v0) * a / 4 : u0 + (u1 - u0) * a / 4;
      const pt = (s: number) => d === 0 ? surface.at(u0 + (u1 - u0) * s, fix) : surface.at(fix, v0 + (v1 - v0) * s);
      const p = pt(i / n), q = pt((i + 1) / n), m = pt((i + 0.5) / n);
      size = Math.max(size, Math.hypot(...sub(q, p)) * n);
      deviation = Math.max(deviation, Math.hypot(...sub(m, scale(add(p, q), 0.5))));
    }
    return { size, deviation };
  };
  const resolution = (d: 0 | 1) => {
    const n0 = Math.max(4, surface.spans[d]! * 4), { size, deviation } = probe(n0, d);
    const tolerance = Math.max(size, 1e-12) * 3e-4; // chord error about 0.03 % of the face size
    return Math.min(128, Math.max(surface.spans[d]!, Math.ceil(n0 * Math.sqrt(deviation / tolerance)), 1));
  };
  const nu = resolution(0), nv = resolution(1);
  const segments: [Vec2, Vec2][] = [];
  for (const loop of region) for (let i = 0; i < loop.length; i++) segments.push([loop[i]!, loop[(i + 1) % loop.length]!]);
  const du = (u1 - u0) / nu, dv = (v1 - v0) / nv, eps = Math.min(Math.abs(du), Math.abs(dv)) * 1e-4;
  const polygons: Vec2[][] = [];
  const crossing = (tri: Vec2[]) => segments.filter(([a, b]) =>
    segmentsCross(a, b, tri[0]!, tri[1]!) || segmentsCross(a, b, tri[1]!, tri[2]!) || segmentsCross(a, b, tri[2]!, tri[0]!) || pointInTriangle(a, tri));
  const visit = (tri: Vec2[], depth: number) => {
    const hits = crossing(tri);
    const centroid: Vec2 = [(tri[0]![0] + tri[1]![0] + tri[2]![0]) / 3, (tri[0]![1] + tri[1]![1] + tri[2]![1]) / 3];
    if (!hits.length) { if (inside(centroid, region)) polygons.push(tri); return; }
    if (depth > 0) {
      const m = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const [a, b, c] = tri as [Vec2, Vec2, Vec2], ab = m(a, b), bc = m(b, c), ca = m(c, a);
      for (const t of [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]) visit(t, depth - 1);
      return;
    }
    // Leaf: split it along the line of every trim segment crossing it (an arrangement of convex pieces),
    // then keep the pieces whose centroid lies inside the trim region.
    let pieces: Vec2[][] = [tri];
    for (const [a, b] of hits) {
      pieces = pieces.flatMap((piece) => [clipHalfPlane(piece, a, b, 1), clipHalfPlane(piece, a, b, -1)]).filter((piece) => piece.length >= 3 && Math.abs(polygonArea(piece)) > eps * eps * 1e-6);
      if (pieces.length > 256) break;
    }
    for (const piece of pieces) {
      const c = piece.reduce<Vec2>((sum, p) => [sum[0] + p[0] / piece.length, sum[1] + p[1] / piece.length], [0, 0]);
      if (inside(c, region)) polygons.push(piece);
    }
  };
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const a: Vec2 = [u0 + i * du, v0 + j * dv], b: Vec2 = [a[0] + du, a[1]], c: Vec2 = [a[0] + du, a[1] + dv], d: Vec2 = [a[0], a[1] + dv];
    visit([a, b, c], loops.length ? 4 : 0); visit([a, c, d], loops.length ? 4 : 0);
    if (polygons.length * 2 > maxTriangles) throw new Error("RHINO_GEOMETRY_LIMIT: tessellation exceeds limits");
  }
  // Weld parameter-space vertices and evaluate the surface once per vertex.
  const positions: Vec3[] = [], normals: Vec3[] = [], uvs: Vec2[] = [], triangles: [number, number, number][] = [];
  const index = new Map<string, number>();
  const hu = du * 1e-3, hv = dv * 1e-3;
  /** Surface normal, or undefined where one parameter direction collapses (a sphere pole, a cone tip). */
  const normalAt = (p: Vec2): Vec3 | undefined => {
    const su = sub(surface.at(Math.min(u1, p[0] + hu), p[1]), surface.at(Math.max(u0, p[0] - hu), p[1]));
    const sv = sub(surface.at(p[0], Math.min(v1, p[1] + hv)), surface.at(p[0], Math.max(v0, p[1] - hv)));
    const a = Math.hypot(...su), b = Math.hypot(...sv);
    if (a <= b * 1e-6 || b <= a * 1e-6) return undefined;
    const n = unit(cross(su, sv));
    return Math.hypot(...n) > 0.5 ? n : undefined;
  };
  /** The same point moved a hundredth of a grid step into the domain, where a collapsed edge has opened again. */
  const inward = (p: Vec2): Vec2 => [p[0] + (p[0] < (u0 + u1) / 2 ? du : -du) * 1e-2, p[1] + (p[1] < (v0 + v1) / 2 ? dv : -dv) * 1e-2];
  const vertex = (p: Vec2) => {
    const key = `${p[0].toPrecision(12)},${p[1].toPrecision(12)}`;
    let i = index.get(key);
    if (i === undefined) {
      i = positions.push(surface.at(p[0], p[1])) - 1;
      const n = normalAt(p) ?? normalAt(inward(p)) ?? [0, 0, 0];
      normals.push(reversed ? scale(n, -1) : n);
      uvs.push([(p[0] - u0) / (u1 - u0 || 1), 1 - (p[1] - v0) / (v1 - v0 || 1)]);
      index.set(key, i);
    }
    return i;
  };
  for (const polygon of polygons) {
    const ids = polygon.map(vertex);
    for (let k = 1; k + 1 < ids.length; k++) {
      if (ids[0] === ids[k] || ids[k] === ids[k + 1] || ids[0] === ids[k + 1]) continue;
      triangles.push(reversed ? [ids[0]!, ids[k + 1]!, ids[k]!] : [ids[0]!, ids[k]!, ids[k + 1]!]);
    }
  }
  // Anything still without a normal borrows its triangle's; a vertex of nothing but degenerate triangles gets an axis.
  for (const [a, b, c] of triangles) for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]] as const) {
    if (Math.hypot(...normals[p]!) === 0) {
      const n = unit(cross(sub(positions[q]!, positions[p]!), sub(positions[r]!, positions[p]!)));
      normals[p] = n;
    }
  }
  for (let i = 0; i < normals.length; i++) if (Math.hypot(...normals[i]!) === 0) normals[i] = [0, 0, 1];
  return { positions, normals, uvs, triangles };
}
function polygonArea(polygon: readonly Vec2[]): number {
  let total = 0;
  for (let i = 0; i < polygon.length; i++) { const p = polygon[i]!, q = polygon[(i + 1) % polygon.length]!; total += p[0] * q[1] - q[0] * p[1]; }
  return total / 2;
}
function pointInTriangle(p: Vec2, tri: readonly Vec2[]): boolean {
  const d1 = area2(tri[0]!, tri[1]!, p), d2 = area2(tri[1]!, tri[2]!, p), d3 = area2(tri[2]!, tri[0]!, p);
  // Strict interior: a trim vertex on a grid edge (domain boundaries) does not force subdivision.
  return (d1 > 0 && d2 > 0 && d3 > 0) || (d1 < 0 && d2 < 0 && d3 < 0);
}

/** Triangulate a planar region (outer and inner loops, plane coordinates) mapped by `map`. */
export function tessellatePlanarRegion(loops: readonly Vec2[][], map: (p: Vec2) => Vec3, normal: Vec3, maxTriangles: number): TessellatedFace {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const loop of loops) for (const [x, y] of loop) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) throw new Error("RHINO_BAD_GEOMETRY: empty planar region");
  const surface: Surface = { domain: [[minX, maxX], [minY, maxY]], spans: [8, 8], at: (u, v) => map([u, v]) };
  const face = tessellateFace(surface, loops as Vec2[][], false, maxTriangles);
  // Orient to the requested normal.
  const n = unit(normal);
  const flip = face.triangles.length > 0 && dot(cross(sub(face.positions[face.triangles[0]![1]]!, face.positions[face.triangles[0]![0]]!), sub(face.positions[face.triangles[0]![2]]!, face.positions[face.triangles[0]![0]]!)), n) < 0;
  return {
    positions: face.positions, uvs: face.uvs, normals: face.positions.map(() => n),
    triangles: flip ? face.triangles.map(([a, b, c]) => [a, c, b]) : face.triangles
  };
}

// ------------------------------------------------------------------ Catmull–Clark

/** Catmull–Clark subdivision of a polygon control net (`levels` times), returning quads. */
export function catmullClark(points: readonly Vec3[], faces: readonly number[][], levels: number): { points: Vec3[]; faces: number[][] } {
  let P = points.map((p) => [...p] as Vec3), F = faces.map((f) => [...f]);
  for (let level = 0; level < levels; level++) {
    const facePoints = F.map((f) => scale(f.reduce<Vec3>((s, i) => add(s, P[i]!), [0, 0, 0]), 1 / f.length));
    const edges = new Map<string, { a: number; b: number; faces: number[]; index: number }>();
    const key = (a: number, b: number) => a < b ? `${a},${b}` : `${b},${a}`;
    F.forEach((f, fi) => f.forEach((a, k) => {
      const b = f[(k + 1) % f.length]!, id = key(a, b);
      const edge = edges.get(id) ?? { a, b, faces: [], index: 0 };
      edge.faces.push(fi); edges.set(id, edge);
    }));
    const edgePoint = new Map<string, Vec3>();
    for (const [id, e] of edges) {
      const mid = scale(add(P[e.a]!, P[e.b]!), 0.5);
      edgePoint.set(id, e.faces.length === 2 ? scale(add(add(P[e.a]!, P[e.b]!), add(facePoints[e.faces[0]!]!, facePoints[e.faces[1]!]!)), 0.25) : mid);
    }
    const vertexFaces = P.map(() => [] as number[]), vertexEdges = P.map(() => [] as string[]);
    F.forEach((f, fi) => f.forEach((v) => vertexFaces[v]!.push(fi)));
    for (const [id, e] of edges) { vertexEdges[e.a]!.push(id); vertexEdges[e.b]!.push(id); }
    const moved = P.map((p, v) => {
      const boundary = vertexEdges[v]!.filter((id) => edges.get(id)!.faces.length !== 2);
      if (boundary.length >= 2) {
        // Boundary / crease rule: (6P + neighbours along the boundary) / 8.
        const nb = boundary.slice(0, 2).map((id) => { const e = edges.get(id)!; return P[e.a === v ? e.b : e.a]!; });
        return scale(add(scale(p, 6), add(nb[0]!, nb[1]!)), 1 / 8);
      }
      const n = vertexFaces[v]!.length;
      if (!n) return p;
      const Q = scale(vertexFaces[v]!.reduce<Vec3>((s, fi) => add(s, facePoints[fi]!), [0, 0, 0]), 1 / n);
      const R = scale(vertexEdges[v]!.reduce<Vec3>((s, id) => { const e = edges.get(id)!; return add(s, scale(add(P[e.a]!, P[e.b]!), 0.5)); }, [0, 0, 0]), 1 / vertexEdges[v]!.length);
      return scale(add(add(Q, scale(R, 2)), scale(p, n - 3)), 1 / n);
    });
    const next: Vec3[] = [...moved];
    const faceIndex = facePoints.map((p) => next.push(p) - 1);
    for (const [id] of edges) edges.get(id)!.index = next.push(edgePoint.get(id)!) - 1;
    const nextFaces: number[][] = [];
    F.forEach((f, fi) => f.forEach((v, k) => {
      const prev = f[(k + f.length - 1) % f.length]!, after = f[(k + 1) % f.length]!;
      nextFaces.push([v, edges.get(key(v, after))!.index, faceIndex[fi]!, edges.get(key(prev, v))!.index]);
    }));
    P = next; F = nextFaces;
  }
  return { points: P, faces: F };
}
