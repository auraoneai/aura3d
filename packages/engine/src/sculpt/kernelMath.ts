/**
 * `@aura3d/engine/sculpt` kernel module: Shared mesh types, vector math, deterministic hash/value noise, fBm, Catmull-Rom and Bezier curve helpers.
 * Re-exported unchanged through `proceduralKernel.ts`; split out of the 5.5.6 kernel with no behaviour change.
 */
import type { AuraSceneNode } from "../agent-api/nodes/types.js";

/**
 * The serialised `group` scene node (a name, child nodes and a transform) with an optional `visible` flag.
 * It is the node type carried by the builder that `assembleMultiMaterialNode` returns.
 */
export type AuraGroupNode = Extract<AuraSceneNode, { readonly kind: "group" }> & { readonly visible?: boolean };

/** Read-only `[x, y]` pair. Lathe profiles use it as `[radius, y]` and polygon rings as `[x, y]`. */
export type V2 = readonly [number, number];
/** Read-only `[x, y, z]` triple used for points, directions, Euler angles in radians and per-axis scale. */
export type V3 = readonly [number, number, number];
/**
 * Read-only four-number tuple. Tube spines and limb joints use it as `[x, y, z, radius]`; `paintMeshColors`
 * uses it as linear `[r, g, b, a]`.
 */
export type V4 = readonly [number, number, number, number];

/**
 * Indexed triangle mesh held in plain number arrays: the working format of every sculpt builder.
 * Builders return a new `RawMesh` and leave their input alone unless their description says arrays are shared.
 * Turn the finished mesh into scene geometry with `mergeRawMeshes` or `buildGroupedGeometrySpec`.
 *
 * @example
 * import { geometry, material } from "@aura3d/engine";
 * import { mergeRawMeshes, type RawMesh } from "@aura3d/engine/sculpt";
 *
 * // One upward-facing unit quad written by hand.
 * const quad: RawMesh = {
 *   positions: [-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, -0.5],
 *   normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
 *   uvs: [0, 0, 1, 0, 1, 1, 0, 1],
 *   indices: [0, 1, 2, 0, 2, 3]
 * };
 * const tile = geometry.custom(mergeRawMeshes([quad]), { material: material.pbr({ color: "#8a9a5b" }) });
 */
export interface RawMesh {
  /** Vertex positions as flat `x, y, z` triples in mesh-local units (`vertexCount * 3` numbers). */
  readonly positions: number[];
  /** Unit vertex normals as flat `x, y, z` triples, one per position (`vertexCount * 3` numbers). */
  readonly normals: number[];
  /** Texture coordinates as flat `u, v` pairs, one per position (`vertexCount * 2` numbers). */
  readonly uvs: number[];
  /** Three zero-based vertex indices per triangle (`triangleCount * 3` numbers). */
  readonly indices: number[];
  /** Optional per-vertex linear-space RGBA (`vertexCount * 4`). */
  readonly colors?: number[];
  /** True when `normals` carry exact analytic SDF gradients and should not be overwritten by facet recomputation. */
  readonly analyticNormals?: boolean;
}

/**
 * One part of a multi-material model: a mesh and the index of the material that draws it. The index refers to
 * the `materials` array given to `assembleMultiMaterialNode` or `geometry.multiMaterial`. Several slots may
 * share one index.
 *
 * @example
 * import { bevelBoxMesh, buildGroupedGeometrySpec, latheMesh, type MultiMatSlot } from "@aura3d/engine/sculpt";
 *
 * const slots: MultiMatSlot[] = [
 *   { mesh: bevelBoxMesh(1, 0.1, 1), materialIndex: 0 },
 *   { mesh: latheMesh([[0, 0.05], [0.2, 0.05], [0.12, 0.6], [0, 0.6]], 24), materialIndex: 1 }
 * ];
 * const spec = buildGroupedGeometrySpec(slots); // spec.groups has one entry per material index
 */
export interface MultiMatSlot {
  /** The geometry of this part, in the model's local space. */
  readonly mesh: RawMesh;
  /** Zero-based index into the materials array of the assembled model. */
  readonly materialIndex: number;
}

/**
 * Placement for `transformMesh`. The mesh is scaled first, then rotated about X, then Y, then Z, then moved.
 *
 * @example
 * import { bevelBoxMesh, transformMesh, type TransformOpts } from "@aura3d/engine/sculpt";
 *
 * const placement: TransformOpts = { pos: [0, 0.5, -2], rot: [0, Math.PI / 4, 0], scale: [1, 1, 3] };
 * const beam = transformMesh(bevelBoxMesh(0.2, 0.2, 1), placement);
 */
export interface TransformOpts {
  /** Translation added after scale and rotation. Default `[0, 0, 0]`. */
  readonly pos?: V3;
  /** Euler angles in radians, applied about X, then Y, then Z. Default `[0, 0, 0]`. */
  readonly rot?: V3;
  /** Uniform factor or per-axis factors. Default `1`. A negative factor mirrors the mesh. */
  readonly scale?: number | V3;
}

// ---------------------------------------------------------------------------
// Vector & Deterministic Noise Helpers
// ---------------------------------------------------------------------------

/**
 * Component-wise sum `a + b` as a new mutable triple.
 *
 * @example
 * import { add3 } from "@aura3d/engine/sculpt";
 *
 * const tip = add3([0, 1, 0], [0.5, 0.25, 2]); // [0.5, 1.25, 2]
 */
export function add3(a: V3, b: V3): [number, number, number] {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/**
 * Component-wise difference `a - b` as a new triple: the vector that points from `b` to `a`.
 *
 * @example
 * import { sub3 } from "@aura3d/engine/sculpt";
 *
 * const toTarget = sub3([1, 2, 3], [0.5, 1, 1]); // [0.5, 1, 2]
 */
export function sub3(a: V3, b: V3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

/**
 * Multiplies every component of `v` by the scalar `s` and returns a new triple.
 *
 * @example
 * import { scale3 } from "@aura3d/engine/sculpt";
 *
 * const half = scale3([1, 2, 3], 0.5); // [0.5, 1, 1.5]
 */
export function scale3(v: V3, s: number): [number, number, number] {
  return [v[0] * s, v[1] * s, v[2] * s];
}

/**
 * Dot product of two triples. It is `0` for perpendicular vectors and, for unit vectors, the cosine of the
 * angle between them.
 *
 * @example
 * import { dot3, norm3 } from "@aura3d/engine/sculpt";
 *
 * const up = [0, 1, 0] as const;
 * const facingUp = dot3(norm3([0.2, 0.9, 0.1]), up) > 0.5;
 */
export function dot3(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Right-handed cross product `a x b`: a vector perpendicular to both inputs whose length is the area of the
 * parallelogram they span.
 *
 * @example
 * import { cross3, norm3, sub3, type V3 } from "@aura3d/engine/sculpt";
 *
 * const p0: V3 = [0, 0, 0], p1: V3 = [1, 0, 0], p2: V3 = [0, 1, 0];
 * const faceNormal = norm3(cross3(sub3(p1, p0), sub3(p2, p0))); // [0, 0, 1]
 */
export function cross3(a: V3, b: V3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

/**
 * Returns `v` scaled to unit length. A zero vector comes back as `[0, 0, 0]`, never `NaN`.
 *
 * @example
 * import { norm3 } from "@aura3d/engine/sculpt";
 *
 * const direction = norm3([0, 3, 4]); // [0, 0.6, 0.8]
 */
export function norm3(v: V3): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * Linear blend from `a` (`t = 0`) to `b` (`t = 1`). `t` is not clamped, so values outside `0..1` extrapolate.
 *
 * @example
 * import { lerp3 } from "@aura3d/engine/sculpt";
 *
 * const quarterWay = lerp3([0, 0, 0], [2, 4, 8], 0.25); // [0.5, 1, 2]
 */
export function lerp3(a: V3, b: V3, t: number): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];
}

/**
 * Deterministic hash of an integer seed to a number in `[0, 1)`. The seed is truncated to a 32-bit integer
 * first, so `1` and `1.9` give the same value. Use it for repeatable per-item variation.
 *
 * @example
 * import { hash01 } from "@aura3d/engine/sculpt";
 *
 * // The same index always yields the same height, so a rebuilt scene looks identical.
 * const heights = Array.from({ length: 5 }, (_, index) => 1 + hash01(index * 17 + 3) * 0.5);
 */
export function hash01(seed: number): number {
  let h = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise3(x: number, y: number, z: number, seed = 1): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const c = (dx: number, dy: number, dz: number): number =>
    hash01(
      Math.imul(ix + dx, 73856093) ^
      Math.imul(iy + dy, 19349663) ^
      Math.imul(iz + dz, 83492791) ^
      Math.imul(seed | 0, 2654435761)
    );
  const x00 = c(0, 0, 0) + (c(1, 0, 0) - c(0, 0, 0)) * ux;
  const x10 = c(0, 1, 0) + (c(1, 1, 0) - c(0, 1, 0)) * ux;
  const x01 = c(0, 0, 1) + (c(1, 0, 1) - c(0, 0, 1)) * ux;
  const x11 = c(0, 1, 1) + (c(1, 1, 1) - c(0, 1, 1)) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

/**
 * Three octaves of smooth value noise at a 3D point, returned in `[0, 1]`. The result is deterministic for a
 * given point and `seed` (default `1`), and features are about one unit across at the lowest octave.
 *
 * @example
 * import { fbm3 } from "@aura3d/engine/sculpt";
 *
 * // Bumpy ground height in metres, sampled every 0.5 m along X.
 * const profile = Array.from({ length: 8 }, (_, i) => (fbm3(i * 0.5 * 0.35, 0, 0, 42) - 0.5) * 2);
 */
export function fbm3(x: number, y: number, z: number, seed = 1): number {
  return (
    noise3(x, y, z, seed) * 0.55 +
    noise3(x * 2.07, y * 2.07, z * 2.07, seed + 17) * 0.3 +
    noise3(x * 4.13, y * 4.13, z * 4.13, seed + 43) * 0.15
  );
}

/**
 * Samples a smooth Catmull-Rom spline that passes through every point of `points`. Each span gets
 * `segmentsPerSpan` steps (default `8`, minimum `1`). An open curve returns
 * `(points.length - 1) * segmentsPerSpan + 1` points and includes both ends; a `closed` curve returns
 * `points.length * segmentsPerSpan` points and does not repeat the first. No points gives `[]`, one point
 * gives a copy of it.
 *
 * @example
 * import { catmullRomSpline3, tubeSweepMesh, type V4 } from "@aura3d/engine/sculpt";
 *
 * const path = catmullRomSpline3([[0, 0, 0], [1, 1, 0], [2, 0, 0]], 8); // 17 points
 * // Give every sample a radius and sweep a pipe along the curve.
 * const pipe = tubeSweepMesh(path.map((p): V4 => [p[0], p[1], p[2], 0.05]), 12);
 */
export function catmullRomSpline3(
  points: readonly V3[],
  segmentsPerSpan = 8,
  closed = false
): V3[] {
  if (points.length === 0) return [];
  if (points.length === 1) return [[...points[0]!]];
  const segs = Math.max(1, Math.floor(segmentsPerSpan));
  const n = points.length;
  const getPt = (idx: number): V3 => {
    if (closed) return points[((idx % n) + n) % n]!;
    if (idx < 0) {
      const p0 = points[0]!, p1 = points[1]!;
      return [2 * p0[0] - p1[0], 2 * p0[1] - p1[1], 2 * p0[2] - p1[2]];
    }
    if (idx >= n) {
      const pn = points[n - 1]!, pm = points[n - 2]!;
      return [2 * pn[0] - pm[0], 2 * pn[1] - pm[1], 2 * pn[2] - pm[2]];
    }
    return points[idx]!;
  };

  const spanCount = closed ? n : n - 1;
  const out: V3[] = [];
  for (let s = 0; s < spanCount; s += 1) {
    const p0 = getPt(s - 1);
    const p1 = getPt(s);
    const p2 = getPt(s + 1);
    const p3 = getPt(s + 2);
    const limit = !closed && s === spanCount - 1 ? segs : segs - 1;
    for (let i = 0; i <= limit; i += 1) {
      const t = i / segs;
      const t2 = t * t;
      const t3 = t2 * t;
      const evalAxis = (k: 0 | 1 | 2): number =>
        0.5 * (
          2 * p1[k] +
          (-p0[k] + p2[k]) * t +
          (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
          (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3
        );
      out.push([evalAxis(0), evalAxis(1), evalAxis(2)]);
    }
  }
  return out;
}

/**
 * Samples a 2D cubic Bezier from `p0` to `p3` with control points `p1` and `p2`. Returns `segments + 1`
 * points (default `12` segments, minimum `1`) including both ends. Useful for curved lathe profiles.
 *
 * @example
 * import { bezierCurve2, latheMesh } from "@aura3d/engine/sculpt";
 *
 * // A bowl wall as [radius, y] points, bottom to top, revolved around Y.
 * const wall = bezierCurve2([0, 0], [0.4, 0], [0.5, 0.2], [0.5, 0.45], 12); // 13 points
 * const bowl = latheMesh(wall, 32);
 */
export function bezierCurve2(
  p0: V2,
  p1: V2,
  p2: V2,
  p3: V2,
  segments = 12
): V2[] {
  const segs = Math.max(1, Math.floor(segments));
  const out: V2[] = [];
  for (let i = 0; i <= segs; i += 1) {
    const t = i / segs;
    const u = 1 - t;
    const b0 = u * u * u;
    const b1 = 3 * u * u * t;
    const b2 = 3 * u * t * t;
    const b3 = t * t * t;
    out.push([
      b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
      b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1]
    ]);
  }
  return out;
}
