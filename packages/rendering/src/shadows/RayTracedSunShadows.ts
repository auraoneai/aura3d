/**
 * Ray-traced sun shadows (`shadows.rayTraced`, `source.shadow.prd02RayTraced`): the CPU half.
 *
 * Two-level BVH. Every distinct caster mesh gets a bottom-level BVH (BLAS: binned SAH over its local-space triangles);
 * every drawn copy of it (each render item, and each of its `instanceTransforms`) is an instance that references the
 * BLAS with its own world matrix; a top-level BVH (TLAS) over the instances' world bounds is rebuilt when an instance
 * moves. Moving a rigid caster rebuilds only the TLAS, and an instanced crowd costs one BLAS. The same data textures and
 * traversal serve WebGL2 (`texelFetch`) and WebGPU (`textureLoad`), so neither backend needs compute or hardware ray
 * tracing.
 *
 * Casters:
 * - Rigid meshes use their CPU vertex bytes; borrowed WebGL vertex streams are read back every traced frame
 *   (`RayTracedGeometry.ts`).
 * - Skinned and morphed meshes are deformed on the CPU into their BLAS and refitted (topology kept, bounds recomputed
 *   bottom-up) whenever the pose changes; rebuilt past `RT_REFIT_REBUILD_GROWTH` times their built root area.
 * - Points, sprites and lines are traced as world-space sun-facing quads of their on-screen size
 *   (`RayTracedPrimitives.ts`).
 * - Alpha-tested and alpha-hashed casters, round points and dashed lines carry per-triangle surface records (UVs,
 *   vertex alpha, normals) and a surface slot; the trace ignores hits that the forward pass would discard
 *   (`RayTracedAlpha.ts`, atlas filled on the GPU by `RayTracedAtlas.ts`).
 * - BVH LOD: past `maxTriangles` every static mesh is built at its proportional share (vertex clustering down to its
 *   convex hull), and dynamic casters share `RT_DYNAMIC_TRIANGLE_BUDGET`; `SunShadowScene.lod` lists them.
 *
 * Texture layout (width `RT_TEXTURE_WIDTH`, row-major, texel `i` at `(i % width, floor(i / width))`):
 * - nodes (rgba32f): 2 texels per node. Texel `2n` = (min.xyz, leftOrFirst), texel `2n + 1` = (max.xyz, count).
 *   `count == 0` marks an inner node with children `leftOrFirst` and `leftOrFirst + 1`. A BLAS leaf holds triangles
 *   `[leftOrFirst, leftOrFirst + count)`; a TLAS leaf holds instances. Static BLAS nodes first, then dynamic BLAS
 *   nodes, then the TLAS (its root is `u_prd02RtSampling.w - 1`), so per-frame refits and TLAS rebuilds upload rows at
 *   the end of the texture only.
 * - triangles (rgba32f): 3 texels per triangle in leaf order, object space: (v0, 0), (edge1, 0), (edge2, 0).
 * - instances (rgba32f): 4 texels per instance: rows 0..2 of the world-to-object affine matrix, then
 *   (blasRoot, surfaceOffset, surfaceSlot or -1, instance alpha). `RT_MATERIAL_TEXELS` texels per surface slot follow
 *   at `materialBase` (`packSurfaceMaterial`).
 * - surfaces (rgba32f): `RT_SURFACE_TEXELS` texels per triangle of a BLAS with surface records:
 *   (uv0, uv1), (uv2, alpha0, alpha1), (alpha2, normal0, normal1, normal2) with octahedral-packed normals; a triangle's
 *   record index is its triangle index plus the instance's `surfaceOffset`.
 * - alpha atlas (rgba8 render target): `RayTracedAtlas.ts`.
 *
 * Every texture is at most `RT_TEXTURE_WIDTH` x the device's 2D limit (`rayTracedCapacity`). Indices are stored as
 * floats, exact below 2^24. This module is imported only by the contact-shadow contributor, which itself loads only
 * with the PRD-02 lighting lane.
 */

import type { RenderItem } from "../contracts/renderItem";
import type { RayTracedSunShadowConfig } from "../contracts/shadows";
import { Texture } from "../Texture";
import { prd02ShadowCasterEligible } from "./Prd02DepthShaderLibrary";
import {
  casterMeshRevision, decimateMesh, deformMesh, deformNormals, deformStateHash, readCasterMesh, readDeformInputs,
  type CasterMesh, type CasterMeshOptions, type DeformInputs
} from "./RayTracedGeometry";
import {
  RT_ALPHA_ATLAS_WIDTH, RT_MATERIAL_TEXELS, alphaHashNoise, alphaUv, atlasCapacity, decodeNormal, encodeNormal, environmentUv,
  packAlphaAtlas, packSurfaceMaterial, sampleAlphaAtlas, textureId, transformUv, traceSurfaceMaterial,
  type TraceAlphaMap, type TraceSurfaceMaterial
} from "./RayTracedAlpha";
import { buildPrimitiveMesh, pointElements, primitiveKindOf, primitiveViewDependent, type PrimitiveKind, type TraceView } from "./RayTracedPrimitives";
import { gpuAlphaAtlas, gpuAtlasCapable, releaseGpuAlphaAtlas } from "./RayTracedAtlas";

export type { TraceView } from "./RayTracedPrimitives";

/** Data texture width in texels for the node, triangle, instance and surface textures. */
export const RT_TEXTURE_WIDTH = 2048;
/** Triangles per BLAS leaf at most. The shaders loop over a leaf with this bound. */
export const RT_MAX_LEAF_TRIANGLES = 4;
/** Instances per TLAS leaf at most. */
export const RT_MAX_LEAF_INSTANCES = 2;
/** Traversal stack depth of each level in the shaders. The builder keeps every tree shallower than this. */
export const RT_STACK_SIZE = 32;
/**
 * TLAS instances the reference collector (`collectTraceTriangles`) accepts. The renderer's limit is the device's:
 * `rayTracedCapacity(rows).instances` = `2048 * rows / 4 - 8`, e.g. 4 194 296 at 8192 rows (WebGL2 MAX_TEXTURE_SIZE
 * on Apple GPUs), 8 388 600 at 16 384.
 */
export const RT_MAX_INSTANCES = 1 << 22;
/**
 * Triangles of all skinned / morphed proxies and point / sprite / line quads together. Each dynamic caster's BLAS is
 * built at its share of this budget (the BVH LOD), so the per-frame CPU deformation, quad generation and refit stay
 * near 1 ms on a desktop CPU however many dynamic casters the scene has.
 */
export const RT_DYNAMIC_TRIANGLE_BUDGET = 65_536;
/** @deprecated 6.x name of `RT_DYNAMIC_TRIANGLE_BUDGET`. */
export const RT_DEFORMED_TRIANGLE_BUDGET = RT_DYNAMIC_TRIANGLE_BUDGET;
/** Smallest LOD share of a mesh; below its clustered LODs a mesh is traced as its convex hull (at most 48 triangles). */
export const RT_MIN_LOD_TRIANGLES = 12;
/** A refitted BLAS is rebuilt once its root surface area exceeds this multiple of the area it was built with. */
export const RT_REFIT_REBUILD_GROWTH = 2;
/** @deprecated Instanced items are TLAS instances. */
export const RT_MAX_INSTANCES_PER_ITEM = RT_MAX_INSTANCES;

const SAH_BINS = 12;

/**
 * A caster the BVH does not hold; the screen-space march covers it. Each reason is a case with nothing the trace could
 * intersect, or a device limit:
 * - `no-positions`: the geometry has no position attribute (nothing is drawn either);
 * - `non-finite`: a model, geometry or instance matrix has NaN / infinite entries (the draw is undefined too);
 * - `not-drawable`: skinned geometry without joint / weight attributes (the forward pass refuses it with
 *   `SKINNING_GEOMETRY_CONTRACT`);
 * - `unreadable`: a borrowed WebGL vertex stream whose buffer could not be read back on any frame (lost context);
 * - `too-many-instances`: past `rayTracedCapacity(rows).instances` TLAS instances (instance texture full);
 * - `alpha-atlas-capacity`: past `rayTracedCapacity(rows).alphaMaps` distinct alpha maps (atlas texture full);
 * - `triangle-budget`: only from the reference collector `collectTraceTriangles`; the renderer decimates instead.
 */
export interface RayTracedExclusion {
  readonly label: string;
  readonly reason: "no-positions" | "non-finite" | "not-drawable" | "unreadable" | "too-many-instances" | "alpha-atlas-capacity" | "triangle-budget";
}

/** Flat binned-SAH BVH over triangles. */
export interface SunShadowBvh {
  /** 8 floats per node: min.xyz, leftOrFirst, max.xyz, count. */
  readonly nodes: Float32Array;
  readonly nodeCount: number;
  /** 9 floats per triangle in leaf order: v0, v1, v2. */
  readonly triangles: Float32Array;
  readonly triangleCount: number;
  /** Deepest root-to-leaf path in nodes (root depth 1). */
  readonly depth: number;
  /** Leaf order: `order[i]` is the input index of leaf-order primitive `i`. */
  readonly order: Uint32Array;
}

const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;
function idOf(value: object): number {
  let id = objectIds.get(value);
  if (id === undefined) { id = nextObjectId++; objectIds.set(value, id); }
  return id;
}

function finiteMatrix(matrix: ArrayLike<number> | undefined): boolean {
  if (!matrix) return true;
  if (matrix.length < 16) return false;
  for (let i = 0; i < 16; i += 1) if (!Number.isFinite(matrix[i])) return false;
  return true;
}

/** out = a * b for column-major 4x4 matrices. */
function multiply(a: ArrayLike<number>, b: ArrayLike<number>, out: Float64Array): Float64Array {
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

/** Inverse of the affine part (upper 3x4) of a column-major matrix; null when singular. */
export function invertAffine(m: ArrayLike<number>): Float64Array | null {
  const a = m[0]!, b = m[4]!, c = m[8]!, d = m[1]!, e = m[5]!, f = m[9]!, g = m[2]!, h = m[6]!, i = m[10]!;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-20) return null;
  const inv = 1 / det;
  const r = new Float64Array(16);
  r[0] = A * inv; r[4] = -(b * i - c * h) * inv; r[8] = (b * f - c * e) * inv;
  r[1] = B * inv; r[5] = (a * i - c * g) * inv; r[9] = -(a * f - c * d) * inv;
  r[2] = C * inv; r[6] = -(a * h - b * g) * inv; r[10] = (a * e - b * d) * inv;
  const tx = m[12]!, ty = m[13]!, tz = m[14]!;
  r[12] = -(r[0] * tx + r[4] * ty + r[8] * tz);
  r[13] = -(r[1] * tx + r[5] * ty + r[9] * tz);
  r[14] = -(r[2] * tx + r[6] * ty + r[10] * tz);
  r[15] = 1;
  return r;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

// ---------------------------------------------------------------------------------------------------------------
// BVH build and refit
// ---------------------------------------------------------------------------------------------------------------

interface BuiltTree { readonly nodes: Float32Array; readonly nodeCount: number; readonly order: Uint32Array; readonly depth: number }

/**
 * Binned SAH (`SAH_BINS` bins on the widest centroid axis) over primitive boxes, leaves of at most `leafSize`
 * primitives. When centroids coincide, SAH finds no useful split, or the tree nears the shader stack, the range splits
 * at its median, so the leaf bound always holds. Children are always written after their parent (refit relies on it).
 */
function buildTree(bounds: Float32Array, centroids: Float32Array, count: number, leafSize: number): BuiltTree {
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i += 1) order[i] = i;
  if (count === 0) return { nodes: new Float32Array(0), nodeCount: 0, order, depth: 0 };
  const nodes: number[] = [];
  let maxDepth = 0;
  const box = (start: number, end: number): number[] => {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i += 1) {
      const p = order[i]! * 6;
      for (let k = 0; k < 3; k += 1) {
        if (bounds[p + k]! < b[k]!) b[k] = bounds[p + k]!;
        if (bounds[p + 3 + k]! > b[3 + k]!) b[3 + k] = bounds[p + 3 + k]!;
      }
    }
    return b;
  };
  const area = (b: readonly number[]): number => {
    const dx = Math.max(0, b[3]! - b[0]!), dy = Math.max(0, b[4]! - b[1]!), dz = Math.max(0, b[5]! - b[2]!);
    return dx * dy + dy * dz + dz * dx;
  };
  const writeNode = (index: number, b: readonly number[], leftOrFirst: number, n: number): void => {
    nodes[index * 8] = b[0]!; nodes[index * 8 + 1] = b[1]!; nodes[index * 8 + 2] = b[2]!; nodes[index * 8 + 3] = leftOrFirst;
    nodes[index * 8 + 4] = b[3]!; nodes[index * 8 + 5] = b[4]!; nodes[index * 8 + 6] = b[5]!; nodes[index * 8 + 7] = n;
  };
  const sortRangeByAxis = (start: number, end: number, axis: number): void => {
    const slice = Array.from(order.subarray(start, end)).sort((x, y) => centroids[x * 3 + axis]! - centroids[y * 3 + axis]!);
    order.set(slice, start);
  };
  writeNode(0, box(0, count), 0, count);
  const stack: { node: number; start: number; end: number; depth: number }[] = [{ node: 0, start: 0, end: count, depth: 1 }];
  const binCount = new Int32Array(SAH_BINS);
  const binBox = new Float64Array(SAH_BINS * 6);
  while (stack.length > 0) {
    const { node, start, end, depth } = stack.pop()!;
    maxDepth = Math.max(maxDepth, depth);
    const n = end - start;
    const b = box(start, end);
    if (n <= leafSize) { writeNode(node, b, start, n); continue; }
    const cMin = [Infinity, Infinity, Infinity], cMax = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i += 1) {
      const p = order[i]! * 3;
      for (let k = 0; k < 3; k += 1) { cMin[k] = Math.min(cMin[k]!, centroids[p + k]!); cMax[k] = Math.max(cMax[k]!, centroids[p + k]!); }
    }
    const extent = [cMax[0]! - cMin[0]!, cMax[1]! - cMin[1]!, cMax[2]! - cMin[2]!];
    const axis = extent[0]! >= extent[1]! && extent[0]! >= extent[2]! ? 0 : extent[1]! >= extent[2]! ? 1 : 2;
    let mid = -1;
    if (extent[axis]! > 1e-9) {
      binCount.fill(0);
      for (let i = 0; i < SAH_BINS; i += 1) { binBox.fill(Infinity, i * 6, i * 6 + 3); binBox.fill(-Infinity, i * 6 + 3, i * 6 + 6); }
      const scale = SAH_BINS / extent[axis]!;
      const binOf = (prim: number): number => Math.min(SAH_BINS - 1, Math.max(0, Math.floor((centroids[prim * 3 + axis]! - cMin[axis]!) * scale)));
      for (let i = start; i < end; i += 1) {
        const prim = order[i]!, bin = binOf(prim);
        binCount[bin] = binCount[bin]! + 1;
        for (let k = 0; k < 3; k += 1) {
          binBox[bin * 6 + k] = Math.min(binBox[bin * 6 + k]!, bounds[prim * 6 + k]!);
          binBox[bin * 6 + 3 + k] = Math.max(binBox[bin * 6 + 3 + k]!, bounds[prim * 6 + 3 + k]!);
        }
      }
      let bestCost = Infinity, bestSplit = -1;
      for (let split = 1; split < SAH_BINS; split += 1) {
        const left = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        const right = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        let lc = 0, rc = 0;
        for (let bin = 0; bin < SAH_BINS; bin += 1) {
          if (!binCount[bin]) continue;
          const target = bin < split ? left : right;
          if (bin < split) lc += binCount[bin]!; else rc += binCount[bin]!;
          for (let k = 0; k < 3; k += 1) {
            target[k] = Math.min(target[k]!, binBox[bin * 6 + k]!);
            target[3 + k] = Math.max(target[3 + k]!, binBox[bin * 6 + 3 + k]!);
          }
        }
        if (!lc || !rc) continue;
        const cost = lc * area(left) + rc * area(right);
        if (cost < bestCost) { bestCost = cost; bestSplit = split; }
      }
      if (bestSplit > 0) {
        let cursor = start;
        for (let i = start; i < end; i += 1) {
          const prim = order[i]!;
          if (binOf(prim) < bestSplit) { order[i] = order[cursor]!; order[cursor] = prim; cursor += 1; }
        }
        if (cursor > start && cursor < end) mid = cursor;
      }
    }
    if (mid < 0 || depth >= RT_STACK_SIZE - 8) {
      sortRangeByAxis(start, end, axis);
      mid = (start + end) >> 1;
    }
    const left = nodes.length / 8;
    writeNode(left, [0, 0, 0, 0, 0, 0], 0, 0);
    writeNode(left + 1, [0, 0, 0, 0, 0, 0], 0, 0);
    writeNode(node, b, left, 0);
    stack.push({ node: left + 1, start: mid, end, depth: depth + 1 }, { node: left, start, end: mid, depth: depth + 1 });
  }
  return { nodes: Float32Array.from(nodes), nodeCount: nodes.length / 8, order, depth: maxDepth };
}

function triangleBoxes(positions: Float32Array, triangleCount: number): { bounds: Float32Array; centroids: Float32Array } {
  const bounds = new Float32Array(triangleCount * 6);
  const centroids = new Float32Array(triangleCount * 3);
  for (let t = 0; t < triangleCount; t += 1) {
    for (let k = 0; k < 3; k += 1) {
      const a = positions[t * 9 + k]!, b = positions[t * 9 + 3 + k]!, c = positions[t * 9 + 6 + k]!;
      bounds[t * 6 + k] = Math.min(a, b, c);
      bounds[t * 6 + 3 + k] = Math.max(a, b, c);
      centroids[t * 3 + k] = (a + b + c) / 3;
    }
  }
  return { bounds, centroids };
}

/** Binned-SAH BVH over a flat triangle list (9 floats each). Triangles are reordered into leaf order. */
export function buildSunShadowBvh(positions: Float32Array, triangleCount: number): SunShadowBvh {
  const { bounds, centroids } = triangleBoxes(positions, triangleCount);
  const tree = buildTree(bounds, centroids, triangleCount, RT_MAX_LEAF_TRIANGLES);
  const triangles = new Float32Array(triangleCount * 9);
  for (let i = 0; i < triangleCount; i += 1) triangles.set(positions.subarray(tree.order[i]! * 9, tree.order[i]! * 9 + 9), i * 9);
  return { nodes: tree.nodes, nodeCount: tree.nodeCount, triangles, triangleCount, depth: tree.depth, order: tree.order };
}

/**
 * Recomputes every node box of `nodes` (topology unchanged) from `triangles` in leaf order. Children always follow
 * their parent, so one reverse pass is bottom-up. Returns the root's surface area.
 */
export function refitSunShadowBvh(nodes: Float32Array, nodeCount: number, triangles: Float32Array): number {
  for (let n = nodeCount - 1; n >= 0; n -= 1) {
    const o = n * 8;
    const first = nodes[o + 3]!, count = nodes[o + 7]!;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    if (count > 0) {
      for (let t = first; t < first + count; t += 1) {
        for (let v = 0; v < 3; v += 1) {
          const p = t * 9 + v * 3;
          const x = triangles[p]!, y = triangles[p + 1]!, z = triangles[p + 2]!;
          if (x < x0) x0 = x; if (y < y0) y0 = y; if (z < z0) z0 = z;
          if (x > x1) x1 = x; if (y > y1) y1 = y; if (z > z1) z1 = z;
        }
      }
    } else {
      for (const c of [first, first + 1]) {
        const q = c * 8;
        x0 = Math.min(x0, nodes[q]!); y0 = Math.min(y0, nodes[q + 1]!); z0 = Math.min(z0, nodes[q + 2]!);
        x1 = Math.max(x1, nodes[q + 4]!); y1 = Math.max(y1, nodes[q + 5]!); z1 = Math.max(z1, nodes[q + 6]!);
      }
    }
    nodes[o] = x0; nodes[o + 1] = y0; nodes[o + 2] = z0; nodes[o + 4] = x1; nodes[o + 5] = y1; nodes[o + 6] = z1;
  }
  return nodeCount > 0 ? surfaceArea(nodes, 0) : 0;
}

function surfaceArea(nodes: Float32Array, n: number): number {
  const o = n * 8;
  const dx = Math.max(0, nodes[o + 4]! - nodes[o]!), dy = Math.max(0, nodes[o + 5]! - nodes[o + 1]!), dz = Math.max(0, nodes[o + 6]! - nodes[o + 2]!);
  return dx * dy + dy * dz + dz * dx;
}

// ---------------------------------------------------------------------------------------------------------------
// Triangle tests and the single-level CPU mirror
// ---------------------------------------------------------------------------------------------------------------

const bary = new Float64Array(3);

/** Möller–Trumbore any-hit, t in (1e-6, tMax); both faces count. Writes (u, v, t) to `bary` on a hit. */
function hitTriangle(tri: Float32Array, o: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax: number, edges = false): boolean {
  const v0x = tri[o]!, v0y = tri[o + 1]!, v0z = tri[o + 2]!;
  const e1x = edges ? tri[o + 4]! : tri[o + 3]! - v0x, e1y = edges ? tri[o + 5]! : tri[o + 4]! - v0y, e1z = edges ? tri[o + 6]! : tri[o + 5]! - v0z;
  const e2x = edges ? tri[o + 8]! : tri[o + 6]! - v0x, e2y = edges ? tri[o + 9]! : tri[o + 7]! - v0y, e2z = edges ? tri[o + 10]! : tri[o + 8]! - v0z;
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return false;
  const inv = 1 / det;
  const tx = ox - v0x, ty = oy - v0y, tz = oz - v0z;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return false;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < 0 || u + v > 1) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  if (!(t > 1e-6 && t < tMax)) return false;
  bary[0] = u; bary[1] = v; bary[2] = t;
  return true;
}

/** Brute-force any-hit over a flat triangle list (reference for tests). */
export function bruteForceAnyHit(positions: Float32Array, triangleCount: number, origin: readonly number[], direction: readonly number[], tMax: number): boolean {
  for (let t = 0; t < triangleCount; t += 1) {
    if (hitTriangle(positions, t * 9, origin[0]!, origin[1]!, origin[2]!, direction[0]!, direction[1]!, direction[2]!, tMax)) return true;
  }
  return false;
}

function slab(n: ArrayLike<number>, o: number, ox: number, oy: number, oz: number, ix: number, iy: number, iz: number, tMax: number): boolean {
  const t1x = (n[o]! - ox) * ix, t2x = (n[o + 4]! - ox) * ix;
  const t1y = (n[o + 1]! - oy) * iy, t2y = (n[o + 5]! - oy) * iy;
  const t1z = (n[o + 2]! - oz) * iz, t2z = (n[o + 6]! - oz) * iz;
  const tNear = Math.max(Math.min(t1x, t2x), Math.min(t1y, t2y), Math.min(t1z, t2z), 0);
  const tFar = Math.min(Math.max(t1x, t2x), Math.max(t1y, t2y), Math.max(t1z, t2z), tMax);
  return tNear <= tFar;
}

const safeInv = (d: number): number => 1 / (Math.abs(d) > 1e-12 ? d : 1e-12);

/** CPU traversal of one flat (single-level) BVH: fixed `RT_STACK_SIZE` stack, slab test, any-hit. */
export function traceSunShadowBvh(bvh: Pick<SunShadowBvh, "nodes" | "nodeCount" | "triangles">, origin: readonly number[], direction: readonly number[], tMax: number): boolean {
  if (bvh.nodeCount === 0) return false;
  const [ox, oy, oz] = origin as [number, number, number];
  const [dx, dy, dz] = direction as [number, number, number];
  const ix = safeInv(dx), iy = safeInv(dy), iz = safeInv(dz);
  const stack = new Int32Array(RT_STACK_SIZE);
  let sp = 0;
  stack[sp++] = 0;
  const n = bvh.nodes;
  while (sp > 0) {
    const node = stack[--sp]!;
    const o = node * 8;
    if (!slab(n, o, ox, oy, oz, ix, iy, iz, tMax)) continue;
    const count = n[o + 7]!, first = n[o + 3]!;
    if (count > 0) {
      for (let i = 0; i < count; i += 1) if (hitTriangle(bvh.triangles, (first + i) * 9, ox, oy, oz, dx, dy, dz, tMax)) return true;
    } else if (sp + 2 <= RT_STACK_SIZE) {
      stack[sp++] = first + 1;
      stack[sp++] = first;
    }
  }
  return false;
}

export interface PackedSunShadowBvh {
  readonly nodeData: Float32Array;
  readonly nodeHeight: number;
  readonly triangleData: Float32Array;
  readonly triangleHeight: number;
}

/** Packs a single-level BVH into the node / triangle texel layout (tests and diagnostics). */
export function packSunShadowBvh(bvh: SunShadowBvh): PackedSunShadowBvh {
  const nodeHeight = rowsFor(Math.max(1, bvh.nodeCount * 2));
  const nodeData = new Float32Array(RT_TEXTURE_WIDTH * nodeHeight * 4);
  nodeData.set(bvh.nodes);
  const triangleHeight = rowsFor(Math.max(1, bvh.triangleCount * 3));
  const triangleData = new Float32Array(RT_TEXTURE_WIDTH * triangleHeight * 4);
  writeTriangleTexels(bvh.triangles, bvh.triangleCount, triangleData, 0);
  return { nodeData, nodeHeight, triangleData, triangleHeight };
}

/** Inverse of `packSunShadowBvh` for the node array (tests and diagnostics). */
export function unpackSunShadowBvhNodes(packed: PackedSunShadowBvh, nodeCount: number): Float32Array {
  return packed.nodeData.slice(0, nodeCount * 8);
}

function rowsFor(texels: number): number { return Math.max(1, Math.ceil(texels / RT_TEXTURE_WIDTH)); }

function writeTriangleTexels(triangles: Float32Array, count: number, out: Float32Array, firstTriangle: number): void {
  for (let t = 0; t < count; t += 1) {
    const s = t * 9, d = (firstTriangle + t) * 12;
    const v0x = triangles[s]!, v0y = triangles[s + 1]!, v0z = triangles[s + 2]!;
    out[d] = v0x; out[d + 1] = v0y; out[d + 2] = v0z; out[d + 3] = 0;
    out[d + 4] = triangles[s + 3]! - v0x; out[d + 5] = triangles[s + 4]! - v0y; out[d + 6] = triangles[s + 5]! - v0z; out[d + 7] = 0;
    out[d + 8] = triangles[s + 6]! - v0x; out[d + 9] = triangles[s + 7]! - v0y; out[d + 10] = triangles[s + 8]! - v0z; out[d + 11] = 0;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Two-level scene
// ---------------------------------------------------------------------------------------------------------------

/** Texels per surface record (one per triangle of a BLAS whose instances evaluate a surface). */
export const RT_SURFACE_TEXELS = 3;

/** One bottom-level BVH: a caster mesh (or its LOD), or a primitive caster's sun-facing quads, in its own space. */
interface Blas {
  readonly key: string;
  nodes: Float32Array;
  nodeCount: number;
  /** 9 floats per triangle, leaf order. */
  triangles: Float32Array;
  readonly triangleCount: number;
  /** 12 floats per triangle in leaf order (`RT_SURFACE_TEXELS` texels), or null when no instance evaluates a surface. */
  surfaces: Float32Array | null;
  depth: number;
  /** Leaf position -> source triangle. */
  readonly order: Uint32Array;
  /** Full-resolution triangles of the caster (more than `triangleCount` under LOD). */
  readonly fullTriangles: number;
  /** Per-frame state of a deformed or primitive BLAS. */
  readonly dynamic?: DynamicBlas;
}

interface DynamicBlas {
  stateKey: string;
  builtArea: number;
  refits: number;
  readonly label: string;
  /** Deformed meshes: the mesh, inputs, LOD corners (leaf order) and scratch buffers. */
  readonly mesh?: CasterMesh;
  readonly inputs?: DeformInputs | null;
  readonly corners?: Uint32Array;
  readonly used?: Uint32Array;
  readonly scratch?: Float64Array;
  readonly normalScratch?: Float32Array | null;
}

interface Instance {
  readonly blas: Blas;
  readonly world: ArrayLike<number>;
  readonly inverse: ArrayLike<number>;
  readonly material: TraceSurfaceMaterial | null;
  readonly alpha: number;
}

/** Packed two-level scene (CPU copies of the data textures plus the uniforms the trace needs). */
export interface PackedTraceScene {
  readonly nodeData: Float32Array;
  readonly triangleData: Float32Array;
  readonly instanceData: Float32Array;
  readonly surfaceData: Float32Array;
  /** CPU mirror of the alpha atlas (computed on first read; the renderer fills the atlas on the GPU). */
  readonly atlas: { readonly data: Uint8Array; readonly width: number; readonly height: number; readonly cell: number };
  /** TLAS root node index, -1 when empty. */
  readonly tlasRoot: number;
  readonly materialBase: number;
  readonly instanceCount: number;
  readonly hasSurfaces: boolean;
}

/** A caster traced at a reduced triangle count (the BVH LOD under `maxTriangles` or the dynamic budget). */
export interface RayTracedLod {
  readonly label: string;
  readonly triangles: number;
  readonly fullTriangles: number;
}

export interface SunShadowScene {
  readonly nodes: Texture;
  readonly triangles: Texture;
  readonly instances: Texture;
  readonly surfaces: Texture;
  readonly alphaAtlas: Texture;
  /** Distinct traced triangles (sum over BLASes, after LOD). */
  readonly triangleCount: number;
  /** Nodes of all BLASes and the TLAS. */
  readonly nodeCount: number;
  readonly blasCount: number;
  readonly instanceCount: number;
  /** TLAS root node index, -1 when nothing is traced (`u_prd02RtSampling.w = tlasRoot + 1`). */
  readonly tlasRoot: number;
  /** Texel index of surface slot 0 in the instance texture. */
  readonly materialBase: number;
  /** Edge of an alpha-atlas cell in texels, 0 without maps. */
  readonly alphaCell: number;
  /** Instances with a surface slot (alpha cut-outs, round points, dashed lines). */
  readonly alphaInstances: number;
  /** Deepest BLAS or TLAS. */
  readonly depth: number;
  readonly excluded: readonly RayTracedExclusion[];
  /** Casters traced at a reduced triangle count (BVH LOD). */
  readonly lod: readonly RayTracedLod[];
  /** True when this frame uploaded any texture content (false: everything reused). */
  readonly rebuilt: boolean;
  /** Deformed and primitive BLASes refitted this frame. */
  readonly refitted: number;
  /** True when this frame rebuilt the BLAS layout (textures recreated). */
  readonly blasRebuilt: boolean;
  /** Device limits this scene was built against. */
  readonly capacity: RayTracedCapacity;
  /** CPU mirror of the textures (tests, diagnostics). */
  readonly packed: PackedTraceScene;
}

/** What the device's 2D texture limit allows the data textures to hold. */
export interface RayTracedCapacity {
  /** Rows of a `RT_TEXTURE_WIDTH`-wide data texture (the device's max 2D texture size). */
  readonly rows: number;
  /** Distinct triangles (3 texels each). */
  readonly triangles: number;
  /** TLAS instances (4 instance texels plus 2 TLAS node texels... bounded by the instance texture). */
  readonly instances: number;
  /** Alpha maps the atlas holds (16-texel cells). */
  readonly alphaMaps: number;
}

/** Capacity of the data textures on a device whose 2D textures have at most `rows` rows. */
export function rayTracedCapacity(rows: number): RayTracedCapacity {
  const texels = RT_TEXTURE_WIDTH * rows;
  return {
    rows,
    triangles: Math.floor(texels / 3),
    // Instance records take 4 texels; the TLAS has at most 2n - 1 nodes of 2 texels in the node texture, which also
    // holds the BLAS nodes, so the node texture bounds n at texels / 4 as well.
    instances: Math.floor(texels / 4) - RT_MATERIAL_TEXELS,
    alphaMaps: atlasCapacity(rows)
  };
}

/** The device's 2D texture limit (`maxShadowAtlasSize`: WebGL2 MAX_TEXTURE_SIZE, WebGPU maxTextureDimension2D). */
export function deviceTextureRows(device: object): number {
  const value = (device as { maxShadowAtlasSize?: unknown }).maxShadowAtlasSize;
  return typeof value === "number" && Number.isFinite(value) && value >= 2048 ? Math.floor(value) : 8192;
}

/** Builds a BLAS over `flat` (9 floats per triangle); `records` (9 floats per triangle: (u, v, alpha) per corner) and
 * `normals` (3 packed normals per triangle) become surface records when `withSurfaces`. */
function buildBlas(key: string, flat: Float32Array, triangleCount: number, fullTriangles: number, surface: ((tri: number, out: Float32Array, offset: number) => void) | null, dynamic?: DynamicBlas): Blas {
  const bvh = buildSunShadowBvh(flat, triangleCount);
  let surfaces: Float32Array | null = null;
  if (surface) {
    surfaces = new Float32Array(triangleCount * 12);
    for (let i = 0; i < triangleCount; i += 1) surface(bvh.order[i]!, surfaces, i * 12);
  }
  return { key, nodes: bvh.nodes, nodeCount: bvh.nodeCount, triangles: bvh.triangles, triangleCount, surfaces, depth: bvh.depth, order: bvh.order, fullTriangles, ...(dynamic ? { dynamic } : {}) };
}

/** Surface record of triangle `tri` of a mesh: corner uvs, vertex alphas, packed normals. */
function meshSurface(mesh: CasterMesh, corners: Uint32Array, normals: Float32Array | null | undefined): (tri: number, out: Float32Array, offset: number) => void {
  const uvs = mesh.uvs, alphas = mesh.alphas;
  const n = normals ?? mesh.normals ?? null;
  return (tri, out, o) => {
    const c0 = corners[tri * 3]!, c1 = corners[tri * 3 + 1]!, c2 = corners[tri * 3 + 2]!;
    const uv = (v: number, k: number) => uvs ? uvs[v * 2 + k]! : 0;
    const a = (v: number) => alphas ? alphas[v]! : 1;
    const nn = (v: number) => n ? encodeNormal(n[v * 3]!, n[v * 3 + 1]!, n[v * 3 + 2]!) : 0;
    out[o] = uv(c0, 0); out[o + 1] = uv(c0, 1); out[o + 2] = uv(c1, 0); out[o + 3] = uv(c1, 1);
    out[o + 4] = uv(c2, 0); out[o + 5] = uv(c2, 1); out[o + 6] = a(c0); out[o + 7] = a(c1);
    out[o + 8] = a(c2); out[o + 9] = nn(c0); out[o + 10] = nn(c1); out[o + 11] = nn(c2);
  };
}

/** Surface record of a primitive quad triangle from its (u, v, alpha) corner records. */
function primitiveSurface(records: Float32Array): (tri: number, out: Float32Array, offset: number) => void {
  return (tri, out, o) => {
    const r = tri * 9;
    out[o] = records[r]!; out[o + 1] = records[r + 1]!; out[o + 2] = records[r + 3]!; out[o + 3] = records[r + 4]!;
    out[o + 4] = records[r + 6]!; out[o + 5] = records[r + 7]!; out[o + 6] = records[r + 2]!; out[o + 7] = records[r + 5]!;
    out[o + 8] = records[r + 8]!; out[o + 9] = 0; out[o + 10] = 0; out[o + 11] = 0;
  };
}

function flattenCorners(corners: Uint32Array, positions: ArrayLike<number>): Float32Array {
  const flat = new Float32Array(corners.length * 3);
  for (let i = 0; i < corners.length; i += 1) {
    const v = corners[i]!;
    flat[i * 3] = positions[v * 3]!; flat[i * 3 + 1] = positions[v * 3 + 1]!; flat[i * 3 + 2] = positions[v * 3 + 2]!;
  }
  return flat;
}

function uniqueVertices(corners: Uint32Array): Uint32Array {
  return Uint32Array.from(new Set(corners)).sort();
}

/** Writes source-order triangles `flat` into a BLAS in its leaf order and refits it. False: the caller must rebuild. */
function refitInPlace(blas: Blas, flat: Float32Array): boolean {
  for (let i = 0; i < blas.triangleCount; i += 1) blas.triangles.set(flat.subarray(blas.order[i]! * 9, blas.order[i]! * 9 + 9), i * 9);
  const area = refitSunShadowBvh(blas.nodes, blas.nodeCount, blas.triangles);
  const d = blas.dynamic!;
  d.refits += 1;
  return !(d.builtArea > 0 && area > d.builtArea * RT_REFIT_REBUILD_GROWTH);
}

function dynamicState(label: string, stateKey: string, extra: Partial<DynamicBlas> = {}): DynamicBlas {
  return { stateKey, builtArea: 0, refits: 0, label, ...extra };
}

function finishDynamic(blas: Blas): Blas {
  blas.dynamic!.builtArea = blas.nodeCount > 0 ? surfaceArea(blas.nodes, 0) : 0;
  return blas;
}

/** Builds a deformed mesh BLAS: LOD on the rest pose, deformed positions (and normals when needed), SAH build. */
function buildDeformedBlas(key: string, label: string, item: RenderItem, mesh: CasterMesh, inputs: DeformInputs | null, target: number, stateKey: string, withSurface: boolean): Blas {
  const lod = decimateMesh(mesh, target);
  const used = uniqueVertices(lod.indices);
  const scratch = new Float64Array(mesh.positions.length);
  deformMesh(mesh, item, inputs, used, scratch);
  const normalScratch = mesh.normals ? new Float32Array(mesh.normals.length) : null;
  if (normalScratch) deformNormals(mesh.normals!, item, inputs, used, normalScratch);
  const dynamic = dynamicState(label, stateKey, { mesh, inputs, corners: lod.indices, used, scratch, normalScratch });
  return finishDynamic(buildBlas(key, flattenCorners(lod.indices, scratch), lod.triangleCount, mesh.triangleCount,
    withSurface ? meshSurface(mesh, lod.indices, normalScratch) : null, dynamic));
}

/** Re-deforms a deformed BLAS and refits it. False: rebuild. */
function refitDeformedBlas(blas: Blas, item: RenderItem): boolean {
  const d = blas.dynamic!;
  deformMesh(d.mesh!, item, d.inputs!, d.used!, d.scratch!);
  if (d.normalScratch && blas.surfaces) {
    deformNormals(d.mesh!.normals!, item, d.inputs!, d.used!, d.normalScratch);
    const write = meshSurface(d.mesh!, d.corners!, d.normalScratch);
    for (let i = 0; i < blas.triangleCount; i += 1) write(blas.order[i]!, blas.surfaces, i * 12);
  }
  return refitInPlace(blas, flattenCorners(d.corners!, d.scratch!));
}

function transformBounds(nodes: Float32Array, m: ArrayLike<number>, out: Float32Array, offset: number): void {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let c = 0; c < 8; c += 1) {
    const x = nodes[c & 1 ? 4 : 0]!, y = nodes[c & 2 ? 5 : 1]!, z = nodes[c & 4 ? 6 : 2]!;
    const wx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
    const wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
    const wz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
    if (wx < x0) x0 = wx; if (wy < y0) y0 = wy; if (wz < z0) z0 = wz;
    if (wx > x1) x1 = wx; if (wy > y1) y1 = wy; if (wz > z1) z1 = wz;
  }
  out[offset] = x0; out[offset + 1] = y0; out[offset + 2] = z0; out[offset + 3] = x1; out[offset + 4] = y1; out[offset + 5] = z1;
}

interface CasterEntry {
  readonly item: RenderItem;
  readonly label: string;
  readonly matrices: readonly Float64Array[];
  readonly inverses: readonly (Float64Array | null)[];
  readonly instanceAlpha: readonly number[];
  readonly material: TraceSurfaceMaterial | null;
  readonly primitive: PrimitiveKind | null;
  readonly deformed: boolean;
  /** Hash of the matrices and instance alphas (instance-change detection). */
  readonly hash: number;
}

const itemTransforms = new WeakMap<RenderItem, { hash: number; matrices: Float64Array[]; inverses: (Float64Array | null)[]; alpha: number[] }>();

function hashFloats(h: number, values: ArrayLike<number> | undefined, count: number): number {
  if (!values) return Math.imul(h ^ 0x9e3779b9, 0x01000193);
  const f = new Float32Array(1), u = new Uint32Array(f.buffer);
  for (let i = 0; i < count; i += 1) { f[0] = values[i]!; h = Math.imul(h ^ u[0]!, 0x01000193); }
  return h;
}

function gatherCasters(items: readonly RenderItem[], excluded: RayTracedExclusion[], instanceCapacity: number): CasterEntry[] {
  const out: CasterEntry[] = [];
  const scratch = new Float64Array(16);
  let instances = 0;
  for (const item of items) {
    if (!prd02ShadowCasterEligible(item)) continue;
    const label = item.label ?? "unlabelled";
    const geometry = item.geometry;
    if (!geometry.vertexBuffer.format.hasAttribute("position")) { excluded.push({ label, reason: "no-positions" }); continue; }
    if (!finiteMatrix(item.modelMatrix) || !finiteMatrix(item.geometryMatrix)) { excluded.push({ label, reason: "non-finite" }); continue; }
    const instanceData = item.instanceTransforms;
    const instanceCount = instanceData ? Math.min(Math.floor(instanceData.length / 16), item.instanceCount ?? Infinity) : 1;
    if (instanceCount === 0) continue;
    const primitive = primitiveKindOf(item);
    // A primitive caster's quads are built in world space: one TLAS instance however many copies it draws.
    const tlasInstances = primitive ? 1 : instanceCount;
    if (instances + tlasInstances > instanceCapacity) { excluded.push({ label, reason: "too-many-instances" }); continue; }
    const colors = item.instanceColors;
    let hash = hashFloats(0x811c9dc5, item.modelMatrix ?? IDENTITY, 16);
    hash = hashFloats(hash, item.geometryMatrix ?? IDENTITY, 16);
    hash = hashFloats(hash, instanceData, instanceData ? instanceCount * 16 : 0);
    hash = hashFloats(hash, colors, colors ? Math.min(colors.length, instanceCount * 4) : 0);
    hash = Math.imul(hash ^ instanceCount, 0x01000193) >>> 0;
    let cached = itemTransforms.get(item);
    if (!cached || cached.hash !== hash) {
      const model = item.modelMatrix ?? IDENTITY;
      const geometryMatrix = item.geometryMatrix ?? IDENTITY;
      const matrices: Float64Array[] = [];
      if (instanceData) {
        let finite = true;
        for (let i = 0; i < instanceCount * 16; i += 1) if (!Number.isFinite(instanceData[i])) { finite = false; break; }
        if (!finite) { excluded.push({ label, reason: "non-finite" }); continue; }
        // RenderItem convention: world = model * instance * geometry.
        const instance = new Float64Array(16);
        for (let i = 0; i < instanceCount; i += 1) {
          for (let k = 0; k < 16; k += 1) instance[k] = instanceData[i * 16 + k]!;
          matrices.push(multiply(multiply(model, instance, scratch), geometryMatrix, new Float64Array(16)));
        }
      } else {
        matrices.push(multiply(model, geometryMatrix, new Float64Array(16)));
      }
      const alpha = matrices.map((_, i) => colors && colors.length >= (i + 1) * 4 && Number.isFinite(colors[i * 4 + 3]) ? colors[i * 4 + 3]! : 1);
      cached = { hash, matrices, inverses: matrices.map(invertAffine), alpha };
      itemTransforms.set(item, cached);
    }
    instances += tlasInstances;
    out.push({
      item, label, matrices: cached.matrices, inverses: cached.inverses, instanceAlpha: cached.alpha,
      material: traceSurfaceMaterial(item, primitive), primitive, hash,
      deformed: !primitive && Boolean(item.skinning || item.morphTargets?.length || item.morphWeights?.length)
    });
  }
  return out;
}

/**
 * Per-mesh LOD targets so the distinct triangle total fits `budget`: proportional shares, never below a mesh's hull
 * (`RT_MIN_LOD_TRIANGLES`, or the mesh itself when smaller). When the hulls alone exceed `budget`, every mesh gets its
 * hull: the budget is a target, and the BVH never drops a caster for it.
 */
export function lodTargets(counts: readonly number[], budget: number): number[] {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total <= budget) return [...counts];
  let scale = budget / total;
  let targets = counts.map((n) => Math.min(n, Math.max(RT_MIN_LOD_TRIANGLES, Math.floor(n * scale))));
  for (let i = 0; i < 30 && targets.reduce((s, n) => s + n, 0) > budget; i += 1) {
    scale *= 0.8;
    targets = counts.map((n) => Math.min(n, Math.max(RT_MIN_LOD_TRIANGLES, Math.floor(n * scale))));
  }
  return targets;
}

function dataTexture(data: Float32Array | Uint8Array, width: number, height: number, label: string, format: "rgba32f" | "rgba8"): Texture {
  return new Texture({
    width, height, format, colorSpace: "linear", colorRole: "data", label,
    mipLevels: [{ width, height, data }]
  });
}

/** Uploads the texel rows covering `[firstTexel, endTexel)` of `data` into `texture` (a region update of mip 0). */
function uploadRows(texture: Texture, data: Float32Array, firstTexel: number, endTexel: number): void {
  const startRow = Math.floor(firstTexel / RT_TEXTURE_WIDTH);
  const endRow = Math.min(texture.height, Math.ceil(endTexel / RT_TEXTURE_WIDTH));
  if (endRow <= startRow) return;
  texture.updateMip(0, data.slice(startRow * RT_TEXTURE_WIDTH * 4, endRow * RT_TEXTURE_WIDTH * 4), {
    region: { x: 0, y: startRow, width: RT_TEXTURE_WIDTH, height: endRow - startRow }
  });
}

interface SceneLayout {
  readonly blasList: readonly Blas[];
  readonly blasNodeBase: readonly number[];
  readonly blasTriBase: readonly number[];
  readonly blasSurfaceBase: readonly number[];
  readonly dynamicFrom: number;
  readonly dynamicNodeBase: number;
  readonly dynamicTriBase: number;
  readonly dynamicSurfaceBase: number;
  readonly surfaceTriangles: number;
  readonly tlasNodeBase: number;
  readonly tlasNodeCapacity: number;
  readonly triangleCount: number;
}

function planLayout(blasList: readonly Blas[], dynamicFrom: number, instanceCount: number): SceneLayout {
  const blasNodeBase: number[] = [], blasTriBase: number[] = [], blasSurfaceBase: number[] = [];
  let nodes = 0, tris = 0, surfaceTris = 0, dynamicNodeBase = -1, dynamicTriBase = -1, dynamicSurfaceBase = -1;
  blasList.forEach((blas, index) => {
    if (index === dynamicFrom) { dynamicNodeBase = nodes; dynamicTriBase = tris; dynamicSurfaceBase = surfaceTris; }
    blasNodeBase.push(nodes); blasTriBase.push(tris); blasSurfaceBase.push(blas.surfaces ? surfaceTris : -1);
    nodes += blas.nodeCount; tris += blas.triangleCount; if (blas.surfaces) surfaceTris += blas.triangleCount;
  });
  if (dynamicNodeBase < 0) { dynamicNodeBase = nodes; dynamicTriBase = tris; dynamicSurfaceBase = surfaceTris; }
  return { blasList, blasNodeBase, blasTriBase, blasSurfaceBase, dynamicFrom, dynamicNodeBase, dynamicTriBase, dynamicSurfaceBase,
    surfaceTriangles: surfaceTris, tlasNodeBase: nodes, tlasNodeCapacity: Math.max(1, instanceCount * 2), triangleCount: tris };
}

function writeBlas(blas: Blas, nodeBase: number, triBase: number, surfaceBase: number, nodeData: Float32Array, triangleData: Float32Array, surfaceData: Float32Array): void {
  for (let n = 0; n < blas.nodeCount; n += 1) {
    const s = n * 8, d = (nodeBase + n) * 8;
    nodeData.set(blas.nodes.subarray(s, s + 8), d);
    nodeData[d + 3] = blas.nodes[s + 3]! + (blas.nodes[s + 7]! > 0 ? triBase : nodeBase);
  }
  writeTriangleTexels(blas.triangles, blas.triangleCount, triangleData, triBase);
  if (blas.surfaces && surfaceBase >= 0) surfaceData.set(blas.surfaces, surfaceBase * 12);
}

/**
 * TLAS over instance world bounds plus the instance records (in TLAS leaf order, so a leaf's instances are
 * `[first, first + count)`). Stale nodes past the new tree inside the reserved capacity are unreachable.
 */
function writeTlas(instances: readonly Instance[], layout: SceneLayout, materials: readonly TraceSurfaceMaterial[], nodeData: Float32Array, instanceData: Float32Array): { root: number; depth: number; nodeCount: number } {
  const blasIndex = new Map(layout.blasList.map((blas, index) => [blas, index] as const));
  const materialIndex = new Map(materials.map((material, index) => [material, index] as const));
  const n = instances.length;
  const bounds = new Float32Array(n * 6), centroids = new Float32Array(n * 3);
  instances.forEach((instance, i) => {
    transformBounds(instance.blas.nodes, instance.world, bounds, i * 6);
    for (let k = 0; k < 3; k += 1) centroids[i * 3 + k] = (bounds[i * 6 + k]! + bounds[i * 6 + 3 + k]!) / 2;
  });
  const tree = buildTree(bounds, centroids, n, RT_MAX_LEAF_INSTANCES);
  const base = layout.tlasNodeBase;
  for (let i = 0; i < tree.nodeCount; i += 1) {
    const s = i * 8, d = (base + i) * 8;
    nodeData.set(tree.nodes.subarray(s, s + 8), d);
    if (tree.nodes[s + 7]! === 0) nodeData[d + 3] = tree.nodes[s + 3]! + base;
  }
  for (let i = 0; i < n; i += 1) {
    const instance = instances[tree.order[i]!]!;
    const b = blasIndex.get(instance.blas)!;
    const inv = instance.inverse;
    const d = i * 16;
    instanceData[d] = inv[0]!; instanceData[d + 1] = inv[4]!; instanceData[d + 2] = inv[8]!; instanceData[d + 3] = inv[12]!;
    instanceData[d + 4] = inv[1]!; instanceData[d + 5] = inv[5]!; instanceData[d + 6] = inv[9]!; instanceData[d + 7] = inv[13]!;
    instanceData[d + 8] = inv[2]!; instanceData[d + 9] = inv[6]!; instanceData[d + 10] = inv[10]!; instanceData[d + 11] = inv[14]!;
    const slot = instance.material && layout.blasSurfaceBase[b]! >= 0 ? materialIndex.get(instance.material) ?? -1 : -1;
    const surfaceOffset = layout.blasSurfaceBase[b]! >= 0 ? layout.blasSurfaceBase[b]! - layout.blasTriBase[b]! : 0;
    instanceData[d + 12] = layout.blasNodeBase[b]!; instanceData[d + 13] = surfaceOffset; instanceData[d + 14] = slot; instanceData[d + 15] = instance.alpha;
  }
  return { root: tree.nodeCount > 0 ? base : -1, depth: tree.depth, nodeCount: tree.nodeCount };
}

/** Allocates and fills every data array for `layout`. */
function packFull(layout: SceneLayout, instances: readonly Instance[], materials: readonly TraceSurfaceMaterial[], cells: readonly (readonly [number, number])[],
  atlas: () => PackedTraceScene["atlas"]): { packed: PackedTraceScene; tlasNodes: number; depth: number } {
  const nodeData = new Float32Array(RT_TEXTURE_WIDTH * rowsFor((layout.tlasNodeBase + layout.tlasNodeCapacity) * 2) * 4);
  const triangleData = new Float32Array(RT_TEXTURE_WIDTH * rowsFor(Math.max(1, layout.triangleCount * 3)) * 4);
  const surfaceData = new Float32Array(RT_TEXTURE_WIDTH * rowsFor(Math.max(1, layout.surfaceTriangles * RT_SURFACE_TEXELS)) * 4);
  let depth = 0;
  layout.blasList.forEach((blas, index) => {
    writeBlas(blas, layout.blasNodeBase[index]!, layout.blasTriBase[index]!, layout.blasSurfaceBase[index]!, nodeData, triangleData, surfaceData);
    depth = Math.max(depth, blas.depth);
  });
  const materialBase = instances.length * 4;
  const instanceData = new Float32Array(RT_TEXTURE_WIDTH * rowsFor(Math.max(1, materialBase + materials.length * RT_MATERIAL_TEXELS)) * 4);
  materials.forEach((material, slot) => packSurfaceMaterial(material, cells[slot]![0], cells[slot]![1], instanceData, (materialBase + slot * RT_MATERIAL_TEXELS) * 4));
  const tlas = writeTlas(instances, layout, materials, nodeData, instanceData);
  let atlasMirror: PackedTraceScene["atlas"] | undefined;
  const packed: PackedTraceScene = {
    nodeData, triangleData, instanceData, surfaceData,
    get atlas() { return (atlasMirror ??= atlas()); },
    tlasRoot: tlas.root, materialBase, instanceCount: instances.length, hasSurfaces: materials.length > 0
  };
  return { packed, tlasNodes: tlas.nodeCount, depth: Math.max(depth, tlas.depth) };
}

interface DeformedSource { readonly key: string; readonly mesh: CasterMesh | null; readonly inputs: DeformInputs | null; readonly unreadable: boolean }

interface DeviceState {
  /** Static BLASes by key (mesh id, LOD target, full count). */
  staticBlas: Map<string, Blas>;
  /** Full triangle count per static mesh id (avoids decoding a cached mesh to size its LOD). */
  readonly fullCounts: Map<string, number>;
  dynamicBlas: Map<string, Blas>;
  readonly deformedSources: Map<RenderItem, DeformedSource>;
  layoutKey: string;
  instanceHash: number;
  dynamicHash: string;
  layout: SceneLayout | null;
  scene: SunShadowScene | null;
  /** CPU atlas texture of devices that cannot render (plain test objects). */
  cpuAtlas: { key: string; texture: Texture; cell: number } | null;
}

const states = new WeakMap<object, DeviceState>();

function stateFor(device: object): DeviceState {
  let state = states.get(device);
  if (!state) {
    state = { staticBlas: new Map(), fullCounts: new Map(), dynamicBlas: new Map(), deformedSources: new Map(),
      layoutKey: "", instanceHash: 0, dynamicHash: "", layout: null, scene: null, cpuAtlas: null };
    states.set(device, state);
  }
  return state;
}

function meshOptions(material: TraceSurfaceMaterial | null): CasterMeshOptions {
  return material && material.mode !== 0
    ? { uvSet: material.uvSet, vertexAlpha: material.vertexAlpha, normals: material.needsNormals }
    : { uvSet: null };
}

function deformedSource(state: DeviceState, entry: CasterEntry, device: object, frameIndex: number): DeformedSource {
  const geometry = entry.item.geometry;
  const format = geometry.vertexBuffer.format;
  const options = meshOptions(entry.material);
  const joints = format.hasAttribute("joints") ? geometry.getAttributeBuffer("joints") : null;
  const key = `${idOf(geometry)}|${casterMeshRevision(entry.item, options, device, frameIndex)}|${joints ? `${idOf(joints)}@${joints.revision}` : "-"}|${entry.item.skinning ? 1 : 0}`;
  const cached = state.deformedSources.get(entry.item);
  if (cached && cached.key === key) return cached;
  let source: DeformedSource;
  try {
    source = { key, mesh: readCasterMesh(entry.item, options, device, frameIndex), inputs: readDeformInputs(entry.item, device, frameIndex), unreadable: false };
  } catch {
    source = { key, mesh: null, inputs: null, unreadable: true };
  }
  state.deformedSources.set(entry.item, source);
  return source;
}

/** Per-frame inputs a caster set does not carry: the sun and the camera (points, sprites and pixel-wide lines). */
export interface SunShadowSceneContext {
  /** Unit vector toward the sun. Default straight up. */
  readonly sun?: readonly [number, number, number];
  /** The camera the frame is drawn with; required for the on-screen size of points and pixel-wide lines. */
  readonly view?: TraceView | null;
  /** Override of the device's 2D texture limit (tests). */
  readonly textureRows?: number;
}

const IDENTITY64 = Float64Array.from(IDENTITY);

/**
 * The BVH textures for this frame's casters on `device`.
 *
 * - Static meshes: one BLAS per mesh content at the LOD `maxTriangles` allows (cached).
 * - Skinned / morphed meshes: one BLAS each at a LOD within `RT_DYNAMIC_TRIANGLE_BUDGET`, re-deformed and refitted
 *   whenever the pose changes.
 * - Points, sprites and lines (`RayTracedPrimitives.ts`): one world-space BLAS each of sun-facing quads, rebuilt and
 *   refitted when the sun, the camera (for camera-sized ones) or the caster changes.
 * - The TLAS and instance records are rewritten when any instance moves.
 * When the BLAS layout is unchanged only the dynamic BLAS rows, the TLAS rows and the instance texture are uploaded;
 * a layout change recreates the textures. Alpha maps are drawn into the alpha atlas on the GPU (`RayTracedAtlas.ts`).
 *
 * Every eligible caster with drawable geometry is traced. `excluded` lists only: geometry with no position attribute,
 * non-finite matrices, skinned geometry without joint / weight attributes (the forward pass refuses to draw it,
 * `SKINNING_GEOMETRY_CONTRACT`), a borrowed WebGL stream on a lost context (no frame draws), and the device limits
 * in `rayTracedCapacity` (instances, alpha maps).
 */
export function sunShadowSceneFor(device: object, items: readonly RenderItem[], maxTriangles: number, frameIndex = 0, context: SunShadowSceneContext = {}): SunShadowScene {
  const state = stateFor(device);
  const capacity = rayTracedCapacity(context.textureRows ?? deviceTextureRows(device));
  const excluded: RayTracedExclusion[] = [];
  const lod: RayTracedLod[] = [];
  const casters = gatherCasters(items, excluded, capacity.instances);
  const sun = context.sun ?? [0, 1, 0];
  const view = context.view ?? null;

  // --- alpha maps: every distinct (texture, channel) a surface reads gets an atlas cell, up to the device's capacity.
  const maps: TraceAlphaMap[] = [];
  const mapIndex = new Map<string, number>();
  const cellOf = (use: TraceSurfaceMaterial["primary"]): number => {
    if (!use) return -1;
    const key = `${textureId(use.map.texture)}.${use.map.channel}`;
    let index = mapIndex.get(key);
    if (index === undefined) { index = maps.length; maps.push(use.map); mapIndex.set(key, index); }
    return index;
  };
  const traced: CasterEntry[] = [];
  for (const entry of casters) {
    const m = entry.material;
    const needs = m ? [m.primary, m.mask].filter((use) => use && !mapIndex.has(`${textureId(use.map.texture)}.${use.map.channel}`)).length : 0;
    if (maps.length + needs > capacity.alphaMaps) { excluded.push({ label: entry.label, reason: "alpha-atlas-capacity" }); continue; }
    if (m) { cellOf(m.primary); cellOf(m.mask); }
    traced.push(entry);
  }

  // --- static meshes.
  const meshes = new Map<string, { entry: CasterEntry; mesh?: CasterMesh | null }>();
  const staticEntries: { entry: CasterEntry; id: string }[] = [];
  const deformedEntries: CasterEntry[] = [];
  const primitiveEntries: CasterEntry[] = [];
  for (const entry of traced) {
    if (entry.primitive) { primitiveEntries.push(entry); continue; }
    if (entry.deformed) { deformedEntries.push(entry); continue; }
    const options = meshOptions(entry.material);
    const id = `${idOf(entry.item.geometry)}|${casterMeshRevision(entry.item, options, device, frameIndex)}|${options.vertexAlpha ? 1 : 0}${options.normals ? 1 : 0}`;
    if (!meshes.has(id)) meshes.set(id, { entry });
    staticEntries.push({ entry, id });
  }
  const meshIds = [...meshes.keys()];
  const fullCounts = meshIds.map((id) => {
    const known = state.fullCounts.get(id);
    if (known !== undefined) return known;
    const ref = meshes.get(id)!;
    ref.mesh = readCasterMesh(ref.entry.item, meshOptions(ref.entry.material), device, frameIndex);
    const count = ref.mesh?.triangleCount ?? -1;
    state.fullCounts.set(id, count);
    return count;
  });
  for (const id of [...state.fullCounts.keys()]) if (!meshes.has(id)) state.fullCounts.delete(id);
  const budget = Math.min(maxTriangles, capacity.triangles);
  const targets = lodTargets(fullCounts.map((n) => Math.max(0, n)), budget);
  const staticBlasById = new Map<string, Blas | "empty" | "unreadable">();
  const nextStatic = new Map<string, Blas>();
  let budgetUsed = 0;
  meshIds.forEach((id, index) => {
    const full = fullCounts[index]!;
    if (full < 0) { staticBlasById.set(id, "unreadable"); return; }
    if (full === 0) { staticBlasById.set(id, "empty"); return; }
    const target = targets[index]!;
    const key = `${id}#${target >= full ? "full" : `lod${target}`}#${full}`;
    let blas = state.staticBlas.get(key) ?? nextStatic.get(key);
    if (!blas) {
      const ref = meshes.get(id)!;
      const mesh = ref.mesh ?? readCasterMesh(ref.entry.item, meshOptions(ref.entry.material), device, frameIndex);
      if (!mesh) { staticBlasById.set(id, "unreadable"); return; }
      const corners = decimateMesh(mesh, target).indices;
      const withSurface = ref.entry.material !== null && ref.entry.material.mode !== 0;
      blas = buildBlas(key, flattenCorners(corners, mesh.positions), corners.length / 3, full, withSurface ? meshSurface(mesh, corners, null) : null);
    }
    budgetUsed += blas.triangleCount;
    nextStatic.set(key, blas);
    staticBlasById.set(id, blas);
  });

  // --- dynamic BLASes (deformed meshes and primitives) share RT_DYNAMIC_TRIANGLE_BUDGET.
  const dynamicBudget = Math.max(0, Math.min(RT_DYNAMIC_TRIANGLE_BUDGET, capacity.triangles - budgetUsed));
  const sources = deformedEntries.map((entry) => deformedSource(state, entry, device, frameIndex));
  for (const item of [...state.deformedSources.keys()]) if (!deformedEntries.some((entry) => entry.item === item)) state.deformedSources.delete(item);
  const primitiveFull = primitiveEntries.map((entry) => primitiveTriangleEstimate(entry, device, frameIndex));
  const dynamicTargets = lodTargets([...sources.map((source) => source.mesh?.triangleCount ?? 0), ...primitiveFull], dynamicBudget);
  const occurrence = new Map<number, number>();
  const nextDynamic = new Map<string, Blas>();
  const dynamicBlasByEntry = new Map<CasterEntry, Blas>();
  let refitted = 0;
  let dynamicRebuilt = false;
  const dynamicHashParts: string[] = [];
  const occurrenceKey = (entry: CasterEntry): string => {
    const geometryId = idOf(entry.item.geometry);
    const n = occurrence.get(geometryId) ?? 0;
    occurrence.set(geometryId, n + 1);
    return `${geometryId}#${n}`;
  };
  deformedEntries.forEach((entry, index) => {
    const { mesh, inputs, unreadable } = sources[index]!;
    if (!mesh || unreadable) { excluded.push({ label: entry.label, reason: unreadable && mesh === null && entry.item.skinning && !entry.item.geometry.vertexBuffer.format.hasAttribute("joints") ? "not-drawable" : "unreadable" }); return; }
    if (mesh.triangleCount === 0) return;
    const target = dynamicTargets[index]!;
    const key = `d${occurrenceKey(entry)}|${sources[index]!.key}|${target}`;
    let blas = state.dynamicBlas.get(key);
    const stateKey = `${deformStateHash(entry.item)}`;
    const withSurface = entry.material !== null && entry.material.mode !== 0;
    if (!blas) {
      blas = buildDeformedBlas(key, entry.label, entry.item, mesh, inputs, target, stateKey, withSurface);
      dynamicRebuilt = true;
    } else if (blas.dynamic!.stateKey !== stateKey) {
      blas.dynamic!.stateKey = stateKey;
      if (refitDeformedBlas(blas, entry.item)) refitted += 1;
      else { blas = buildDeformedBlas(key, entry.label, entry.item, mesh, inputs, target, stateKey, withSurface); dynamicRebuilt = true; }
    }
    if (blas.triangleCount < blas.fullTriangles) lod.push({ label: entry.label, triangles: blas.triangleCount, fullTriangles: blas.fullTriangles });
    nextDynamic.set(key, blas);
    dynamicBlasByEntry.set(entry, blas);
    dynamicHashParts.push(`${key}@${blas.dynamic!.stateKey}`);
  });
  primitiveEntries.forEach((entry, index) => {
    const kind = entry.primitive!;
    const target = dynamicTargets[deformedEntries.length + index]!;
    const viewKey = primitiveViewDependent(entry.item, kind) && view ? `${Array.from(view.viewMatrix).join(",")}|${view.halfHeight}|${view.viewportHeight}|${view.orthographic}` : "-";
    const options = meshOptions(entry.material);
    const contentKey = `${casterMeshRevision(entry.item, { ...options, uvSet: null }, device, frameIndex)}|${entry.hash}|${primitiveParamsKey(entry.item, kind)}`;
    const stateKey = `${sun.join(",")}|${viewKey}|${contentKey}`;
    const key = `p${occurrenceKey(entry)}|${kind}|${target}|${entry.material ? entry.material.key : "-"}`;
    let blas = state.dynamicBlas.get(key);
    if (!blas || blas.dynamic!.stateKey !== stateKey) {
      const vertexAlpha = entry.material?.vertexAlpha ?? false;
      const mesh = buildPrimitiveMesh(entry.item, kind, entry.matrices, sun, view, device, frameIndex, vertexAlpha, Math.max(1, Math.floor(target / 2)));
      if (!mesh) { excluded.push({ label: entry.label, reason: "unreadable" }); return; }
      if (mesh.triangleCount === 0) return;
      const withSurface = entry.material !== null;
      if (blas && blas.triangleCount === mesh.triangleCount) {
        blas.dynamic!.stateKey = stateKey;
        if (withSurface && blas.surfaces) {
          const write = primitiveSurface(mesh.records);
          for (let i = 0; i < blas.triangleCount; i += 1) write(blas.order[i]!, blas.surfaces, i * 12);
        }
        if (refitInPlace(blas, mesh.triangles)) refitted += 1;
        else { blas = finishDynamic(buildBlas(key, mesh.triangles, mesh.triangleCount, primitiveFull[index]!, withSurface ? primitiveSurface(mesh.records) : null, dynamicState(entry.label, stateKey))); dynamicRebuilt = true; }
      } else {
        blas = finishDynamic(buildBlas(key, mesh.triangles, mesh.triangleCount, primitiveFull[index]!, withSurface ? primitiveSurface(mesh.records) : null, dynamicState(entry.label, stateKey)));
        dynamicRebuilt = true;
      }
    }
    if (blas.triangleCount < blas.fullTriangles) lod.push({ label: entry.label, triangles: blas.triangleCount, fullTriangles: blas.fullTriangles });
    nextDynamic.set(key, blas);
    dynamicBlasByEntry.set(entry, blas);
    dynamicHashParts.push(`${key}@${blas.dynamic!.stateKey}`);
  });

  // --- instances.
  const instances: Instance[] = [];
  let instanceHash = 0x811c9dc5;
  const addInstances = (entry: CasterEntry, blas: Blas): void => {
    instanceHash = Math.imul(instanceHash ^ entry.hash, 0x01000193);
    if (entry.primitive) {
      instances.push({ blas, world: IDENTITY64, inverse: IDENTITY64, material: entry.material, alpha: 1 });
      return;
    }
    entry.matrices.forEach((world, i) => {
      const inverse = entry.inverses[i];
      if (!inverse) return; // a zero scale draws nothing and shadows nothing
      instances.push({ blas, world, inverse, material: entry.material, alpha: entry.instanceAlpha[i]! });
    });
  };
  for (const { entry, id } of staticEntries) {
    const blas = staticBlasById.get(id);
    if (blas === "empty" || blas === undefined) continue;
    if (blas === "unreadable") { excluded.push({ label: entry.label, reason: "unreadable" }); continue; }
    if (blas.triangleCount < blas.fullTriangles) lod.push({ label: entry.label, triangles: blas.triangleCount, fullTriangles: blas.fullTriangles });
    addInstances(entry, blas);
  }
  for (const entry of [...deformedEntries, ...primitiveEntries]) {
    const blas = dynamicBlasByEntry.get(entry);
    if (blas) addInstances(entry, blas);
  }

  // --- surface slots.
  const materialByKey = new Map<string, TraceSurfaceMaterial>();
  for (const instance of instances) if (instance.material && !materialByKey.has(instance.material.key)) materialByKey.set(instance.material.key, instance.material);
  const materials = [...materialByKey.values()];
  const remapped = instances.map((instance) => instance.material ? { ...instance, material: materialByKey.get(instance.material.key)! } : instance);
  const cells = materials.map((material) => [cellOf(material.primary), cellOf(material.mask)] as const);
  const usedMaps = maps.filter((_, index) => cells.some(([a, b]) => a === index || b === index));
  // Compact the map list to the maps the traced materials use.
  const remap = new Map(usedMaps.map((map) => [maps.indexOf(map), usedMaps.indexOf(map)] as const));
  const compactCells = cells.map(([a, b]) => [a < 0 ? -1 : remap.get(a)!, b < 0 ? -1 : remap.get(b)!] as const);

  // --- layout, upload.
  state.staticBlas = nextStatic;
  state.dynamicBlas = nextDynamic;
  const staticList = [...nextStatic.values()];
  const dynamicList = [...nextDynamic.values()];
  const blasList = [...staticList, ...dynamicList];
  const atlasKey = usedMaps.map((map) => `${textureId(map.texture)}.${map.channel}`).join(",");
  const layoutKey = `${blasList.map((blas) => `${blas.key}:${blas.nodeCount}:${blas.triangleCount}:${blas.surfaces ? 1 : 0}`).join(";")}|${remapped.length}|${materials.map((m) => m.key).join(";")}|${compactCells.join(",")}|${atlasKey}`;
  const dynamicHash = dynamicHashParts.join(";");
  instanceHash >>>= 0;

  // The atlas (GPU-filled on a render device, redrawn when a map's revision changes).
  const atlas = alphaAtlasFor(state, device, usedMaps, capacity.rows);
  const atlasMirror = () => packAlphaAtlas(usedMaps, capacity.rows);

  const previous = state.scene;
  const alive = previous !== null && ![previous.nodes, previous.triangles, previous.instances, previous.surfaces].some((t) => t.disposed);
  const sameLayout = alive && state.layout !== null && state.layoutKey === layoutKey && !dynamicRebuilt;
  if (sameLayout && state.instanceHash === instanceHash && state.dynamicHash === dynamicHash) {
    const scene: SunShadowScene = { ...previous!, alphaAtlas: atlas.texture, excluded, lod, rebuilt: atlas.redrawn, refitted: 0, blasRebuilt: false };
    state.scene = scene;
    return scene;
  }
  let scene: SunShadowScene;
  if (sameLayout) {
    // Same BLAS layout: rewrite the dynamic BLASes and the TLAS in place and upload only those rows.
    const layout = state.layout!;
    const packed = previous!.packed;
    for (let index = layout.dynamicFrom; index < layout.blasList.length; index += 1) {
      writeBlas(blasList[index]!, layout.blasNodeBase[index]!, layout.blasTriBase[index]!, layout.blasSurfaceBase[index]!, packed.nodeData, packed.triangleData, packed.surfaceData);
    }
    const nextLayout: SceneLayout = { ...layout, blasList };
    const tlas = writeTlas(remapped, nextLayout, materials, packed.nodeData, packed.instanceData);
    uploadRows(previous!.nodes, packed.nodeData, layout.dynamicNodeBase * 2, (layout.tlasNodeBase + layout.tlasNodeCapacity) * 2);
    if (dynamicList.length > 0) {
      uploadRows(previous!.triangles, packed.triangleData, layout.dynamicTriBase * 3, layout.triangleCount * 3);
      if (dynamicList.some((blas) => blas.surfaces)) uploadRows(previous!.surfaces, packed.surfaceData, layout.dynamicSurfaceBase * RT_SURFACE_TEXELS, layout.surfaceTriangles * RT_SURFACE_TEXELS);
    }
    uploadRows(previous!.instances, packed.instanceData, 0, remapped.length * 4);
    state.layout = nextLayout;
    scene = {
      ...previous!, alphaAtlas: atlas.texture, packed: { ...packed, tlasRoot: tlas.root, get atlas() { return packed.atlas; } }, tlasRoot: tlas.root,
      nodeCount: layout.tlasNodeBase + tlas.nodeCount, depth: Math.max(...blasList.map((blas) => blas.depth), tlas.depth),
      excluded, lod, rebuilt: true, refitted, blasRebuilt: false
    };
  } else {
    const layout = planLayout(blasList, staticList.length, remapped.length);
    const full = packFull(layout, remapped, materials, compactCells, atlasMirror);
    const packed = full.packed;
    const height = (data: { length: number }): number => data.length / 4 / RT_TEXTURE_WIDTH;
    const textures = {
      nodes: dataTexture(packed.nodeData, RT_TEXTURE_WIDTH, height(packed.nodeData), "a3d.prd02.rtShadowNodes", "rgba32f"),
      triangles: dataTexture(packed.triangleData, RT_TEXTURE_WIDTH, height(packed.triangleData), "a3d.prd02.rtShadowTriangles", "rgba32f"),
      instances: dataTexture(packed.instanceData, RT_TEXTURE_WIDTH, height(packed.instanceData), "a3d.prd02.rtShadowInstances", "rgba32f"),
      surfaces: dataTexture(packed.surfaceData, RT_TEXTURE_WIDTH, height(packed.surfaceData), "a3d.prd02.rtShadowSurfaces", "rgba32f")
    };
    if (previous) disposeScene(previous);
    state.layout = layout;
    scene = {
      ...textures, alphaAtlas: atlas.texture, packed,
      triangleCount: layout.triangleCount, nodeCount: layout.tlasNodeBase + full.tlasNodes, blasCount: blasList.length,
      instanceCount: remapped.length, tlasRoot: packed.tlasRoot, materialBase: packed.materialBase, alphaCell: atlas.cell,
      alphaInstances: 0, depth: full.depth, excluded, lod, rebuilt: true, refitted, blasRebuilt: true, capacity
    };
  }
  scene = { ...scene, alphaCell: atlas.cell, alphaInstances: remapped.filter((instance) => instance.material).length, instanceCount: remapped.length, capacity };
  state.scene = scene;
  state.layoutKey = layoutKey;
  state.instanceHash = instanceHash;
  state.dynamicHash = dynamicHash;
  return scene;
}

/** Material parameters a primitive's quads depend on (size, width, sprite frame). */
function primitiveParamsKey(item: RenderItem, kind: PrimitiveKind): string {
  const names = kind === "points" ? ["u_pointSize", "u_pointSizeAttenuation", "u_pointMaxScreen"]
    : kind === "sprite" ? ["u_spriteCenter", "u_spriteRotation", "u_spriteSizeAttenuation"]
    : ["u_lineWidth", "u_lineWorldUnits", "u_linePixelRatio", "u_lineSquareCaps", "u_lineRoundCaps"];
  return names.map((name) => { const v = item.material?.getParameter?.(name); return v && typeof v === "object" ? Array.from(v as ArrayLike<number>).join(",") : String(v); }).join("|")
    + `|${item.drawRange ? `${item.drawRange.start}+${item.drawRange.count}` : "all"}`;
}

/** Full-resolution quad triangles of a primitive caster (2 per point / segment / per sprite triangle as drawn). */
function primitiveTriangleEstimate(entry: CasterEntry, _device: object, _frameIndex: number): number {
  const geometry = entry.item.geometry;
  const index = geometry.indexBuffer;
  const elements = entry.item.drawRange ? entry.item.drawRange.count : index ? index.count : geometry.vertexBuffer.vertexCount;
  const copies = entry.matrices.length;
  switch (entry.primitive) {
    case "points": return pointElements(entry.item, geometry.vertexBuffer.vertexCount).length * 2 * copies;
    case "gl-lines": return Math.floor(elements / 2) * 2 * copies;
    case "screen-line": return Math.floor(elements / 6) * 2 * copies;
    default: return Math.floor(elements / 3) * copies;
  }
}

function alphaAtlasFor(state: DeviceState, device: object, maps: readonly TraceAlphaMap[], rows: number): { texture: Texture; cell: number; redrawn: boolean } {
  if (gpuAtlasCapable(device)) return gpuAlphaAtlas(device, maps, rows);
  // A plain object (tests, offline tools): the CPU mirror as a data texture.
  const key = maps.map((map) => `${textureId(map.texture)}@${map.texture.revision}.${map.channel}`).join(",");
  if (state.cpuAtlas && state.cpuAtlas.key === key && !state.cpuAtlas.texture.disposed) return { texture: state.cpuAtlas.texture, cell: state.cpuAtlas.cell, redrawn: false };
  state.cpuAtlas?.texture.dispose();
  const atlas = packAlphaAtlas(maps, rows);
  const texture = dataTexture(atlas.data, atlas.width, atlas.height, "a3d.prd02.rtShadowAlphaAtlas", "rgba8");
  state.cpuAtlas = { key, texture, cell: atlas.cell };
  return { texture, cell: atlas.cell, redrawn: true };
}

function disposeScene(scene: SunShadowScene): void {
  for (const texture of [scene.nodes, scene.triangles, scene.instances, scene.surfaces]) if (!texture.disposed) texture.dispose();
}

/** Releases the cached BVH textures, BLASes and alpha atlas of `device` (device loss, contributor disposal). */
export function releaseSunShadowScene(device: object): void {
  const state = states.get(device);
  if (!state) return;
  states.delete(device);
  if (state.scene) disposeScene(state.scene);
  state.cpuAtlas?.texture.dispose();
  releaseGpuAlphaAtlas(device);
}

// ---------------------------------------------------------------------------------------------------------------
// Two-level CPU mirror of the shader traversal
// ---------------------------------------------------------------------------------------------------------------

function surfaceBlocks(packed: PackedTraceScene, instance: number, tri: number, u: number, v: number, objectHit: readonly number[], direction: readonly number[], frame: number): boolean {
  const record = instance * 16;
  const d = packed.instanceData;
  const slot = d[record + 14]!;
  if (slot < 0) return true;
  const m = (packed.materialBase + slot * RT_MATERIAL_TEXELS) * 4;
  const cutoff = d[m]!, mode = d[m + 1]!, flags = d[m + 11]!;
  const s = (tri + d[record + 13]!) * 12, sd = packed.surfaceData;
  const w = 1 - u - v;
  const tu = sd[s]! * w + sd[s + 2]! * u + sd[s + 4]! * v;
  const tv = sd[s + 1]! * w + sd[s + 3]! * u + sd[s + 5]! * v;
  if (flags & 4 && Math.hypot(tu - 0.5, tv - 0.5) > 0.5) return false;
  if (flags & 8) {
    const period = d[m + 20]! + d[m + 21]!;
    const coordinate = tu * d[m + 22]! + d[m + 23]!;
    const phase = coordinate - period * Math.floor(coordinate / period);
    if (phase >= d[m + 20]!) return false;
  }
  if (mode < 0.5) return true;
  let alpha = d[m + 2]! * d[record + 15]!;
  if (flags & 1) alpha *= sd[s + 6]! * w + sd[s + 7]! * u + sd[s + 8]! * v;
  const cell = packed.atlas.cell;
  if (d[m + 3]! >= 0 && cell > 0) {
    let base: [number, number] = [tu, tv];
    if (flags & 2) {
      const n0 = decodeNormal(sd[s + 9]!), n1 = decodeNormal(sd[s + 10]!), n2 = decodeNormal(sd[s + 11]!);
      const n = [0, 1, 2].map((k) => n0[k]! * w + n1[k]! * u + n2[k]! * v);
      // Object normal -> world: transpose of the world-to-object rows.
      const world = [0, 1, 2].map((k) => n[0]! * d[record + k]! + n[1]! * d[record + 4 + k]! + n[2]! * d[record + 8 + k]!);
      base = environmentUv([d[m + 16]!, d[m + 17]!, d[m + 18]!, d[m + 19]!], [-direction[0]!, -direction[1]!, -direction[2]!], world)!;
    }
    const [pu, pv] = alphaUv({ offset: [d[m + 4]!, d[m + 5]!], scale: [d[m + 6]!, d[m + 7]!], rotation: d[m + 8]!, linear: [d[m + 12]!, d[m + 13]!, d[m + 14]!, d[m + 15]!] }, base[0], base[1]);
    alpha *= sampleAlphaAtlas(packed.atlas.data, cell, d[m + 3]!, [d[m + 9]!, d[m + 10]!], pu, pv);
  }
  if (d[m + 24]! >= 0 && cell > 0) {
    const [mu, mv] = transformUv([d[m + 26]!, d[m + 27]!], [d[m + 28]!, d[m + 29]!], d[m + 25]!, tu, tv);
    alpha *= sampleAlphaAtlas(packed.atlas.data, cell, d[m + 24]!, [d[m + 30]!, d[m + 31]!], mu, mv);
  }
  const threshold = mode > 1.5 ? Math.max(1e-4, alphaHashNoise(objectHit[0]!, objectHit[1]!, objectHit[2]!, frame)) : cutoff;
  return alpha >= threshold;
}

/**
 * CPU mirror of the shader traversal over the packed two-level scene: TLAS stack, per-instance ray transform into
 * object space (unnormalised direction, so `t` is the world-space parameter), BLAS stack, Möller–Trumbore, surface test.
 * Kept in step with `a3dTraceAnyHit` (GLSL) and `traceAnyHit` (WGSL) in `passes/ContactTraceShader.ts`.
 */
export function traceSunShadowScene(packed: PackedTraceScene, origin: readonly number[], direction: readonly number[], tMax: number, frame = 0): boolean {
  if (packed.tlasRoot < 0) return false;
  const n = packed.nodeData, inst = packed.instanceData;
  const [ox, oy, oz] = origin as [number, number, number];
  const [dx, dy, dz] = direction as [number, number, number];
  const ix = safeInv(dx), iy = safeInv(dy), iz = safeInv(dz);
  const top = new Int32Array(RT_STACK_SIZE), bottom = new Int32Array(RT_STACK_SIZE);
  let tsp = 0;
  top[tsp++] = packed.tlasRoot;
  while (tsp > 0) {
    const node = top[--tsp]!;
    const o = node * 8;
    if (!slab(n, o, ox, oy, oz, ix, iy, iz, tMax)) continue;
    const first = n[o + 3]!, count = n[o + 7]!;
    if (count === 0) {
      if (tsp + 2 <= RT_STACK_SIZE) { top[tsp++] = first + 1; top[tsp++] = first; }
      continue;
    }
    for (let k = 0; k < count; k += 1) {
      const instance = first + k, r = instance * 16;
      const lox = inst[r]! * ox + inst[r + 1]! * oy + inst[r + 2]! * oz + inst[r + 3]!;
      const loy = inst[r + 4]! * ox + inst[r + 5]! * oy + inst[r + 6]! * oz + inst[r + 7]!;
      const loz = inst[r + 8]! * ox + inst[r + 9]! * oy + inst[r + 10]! * oz + inst[r + 11]!;
      const ldx = inst[r]! * dx + inst[r + 1]! * dy + inst[r + 2]! * dz;
      const ldy = inst[r + 4]! * dx + inst[r + 5]! * dy + inst[r + 6]! * dz;
      const ldz = inst[r + 8]! * dx + inst[r + 9]! * dy + inst[r + 10]! * dz;
      const lix = safeInv(ldx), liy = safeInv(ldy), liz = safeInv(ldz);
      let bsp = 0;
      bottom[bsp++] = inst[r + 12]!;
      while (bsp > 0) {
        const b = bottom[--bsp]!;
        const q = b * 8;
        if (!slab(n, q, lox, loy, loz, lix, liy, liz, tMax)) continue;
        const bf = n[q + 3]!, bc = n[q + 7]!;
        if (bc === 0) {
          if (bsp + 2 <= RT_STACK_SIZE) { bottom[bsp++] = bf + 1; bottom[bsp++] = bf; }
          continue;
        }
        for (let t = 0; t < bc; t += 1) {
          if (!hitTriangle(packed.triangleData, (bf + t) * 12, lox, loy, loz, ldx, ldy, ldz, tMax, true)) continue;
          const u = bary[0]!, v = bary[1]!, th = bary[2]!;
          if (surfaceBlocks(packed, instance, bf + t, u, v, [lox + ldx * th, loy + ldy * th, loz + ldz * th], direction, frame)) return true;
        }
      }
    }
  }
  return false;
}

/** Collected world-space triangles (flattened instances), for tests and brute-force references. */
export interface CollectedTraceTriangles {
  readonly positions: Float32Array;
  readonly triangleCount: number;
  readonly excluded: readonly RayTracedExclusion[];
}

/**
 * World-space triangles of every eligible caster at full resolution (no LOD; deformed casters in their current pose;
 * points, sprites and lines as their sun-facing quads), flattened over instances. Casters that would push the total
 * past `maxTriangles` are listed as `triangle-budget`. The renderer does not use this (it traces the two-level scene);
 * it is the reference the tests compare against.
 */
export function collectTraceTriangles(items: readonly RenderItem[], maxTriangles: number, device: object = {}, frameIndex = 0, context: SunShadowSceneContext = {}): CollectedTraceTriangles {
  const excluded: RayTracedExclusion[] = [];
  const chunks: Float32Array[] = [];
  let total = 0;
  for (const entry of gatherCasters(items, excluded, RT_MAX_INSTANCES)) {
    if (entry.primitive) {
      const mesh = buildPrimitiveMesh(entry.item, entry.primitive, entry.matrices, context.sun ?? [0, 1, 0], context.view ?? null, device, frameIndex, false);
      if (!mesh) { excluded.push({ label: entry.label, reason: "unreadable" }); continue; }
      if (total + mesh.triangleCount > maxTriangles) { excluded.push({ label: entry.label, reason: "triangle-budget" }); continue; }
      chunks.push(mesh.triangles);
      total += mesh.triangleCount;
      continue;
    }
    let mesh: CasterMesh | null;
    let inputs: DeformInputs | null = null;
    try {
      mesh = readCasterMesh(entry.item, null, device, frameIndex);
      if (entry.deformed) inputs = readDeformInputs(entry.item, device, frameIndex);
    } catch { excluded.push({ label: entry.label, reason: "not-drawable" }); continue; }
    if (!mesh) { excluded.push({ label: entry.label, reason: "unreadable" }); continue; }
    const count = mesh.triangleCount * entry.matrices.length;
    if (total + count > maxTriangles) { excluded.push({ label: entry.label, reason: "triangle-budget" }); continue; }
    let positions = mesh.positions;
    if (entry.deformed) {
      positions = new Float64Array(mesh.positions.length);
      deformMesh(mesh, entry.item, inputs, uniqueVertices(mesh.indices), positions);
    }
    const out = new Float32Array(count * 9);
    let cursor = 0;
    for (const m of entry.matrices) {
      for (let i = 0; i < mesh.triangleCount * 3; i += 1) {
        const v = mesh.indices[i]!;
        const x = positions[v * 3]!, y = positions[v * 3 + 1]!, z = positions[v * 3 + 2]!;
        out[cursor++] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
        out[cursor++] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
        out[cursor++] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
      }
    }
    chunks.push(out);
    total += count;
  }
  const positions = new Float32Array(total * 9);
  let offset = 0;
  for (const chunk of chunks) { positions.set(chunk, offset); offset += chunk.length; }
  return { positions, triangleCount: total, excluded };
}

/** Rays per mask pixel: the authored `samples`, else low 1, medium 1, high 2, ultra 4. Clamped to [1, 8]. */
export function rayTracedSampleCount(config: Pick<RayTracedSunShadowConfig, "samples">, tier: "low" | "medium" | "high" | "ultra" | null): number {
  if (config.samples !== undefined) return Math.max(1, Math.min(8, Math.round(config.samples)));
  return tier === "ultra" ? 4 : tier === "high" ? 2 : 1;
}

export { rayTracedSunShadowsActive, recordRayTracedSunShadows } from "./rayTracedActive";
export { RT_ALPHA_ATLAS_WIDTH, RT_MATERIAL_TEXELS };

const warned = new Set<string>();
/**
 * One console warning per distinct exclusion set (`RAY_TRACED_SHADOWS_PARTIAL`: casters left to the screen-space
 * march). Every reason is a condition with nothing to trace or a device limit; see `RayTracedExclusion`.
 */
export function warnRayTracedPartialOnce(excluded: readonly RayTracedExclusion[]): void {
  if (excluded.length === 0) return;
  const byReason = new Map<string, string[]>();
  for (const entry of excluded) byReason.set(entry.reason, [...(byReason.get(entry.reason) ?? []), entry.label]);
  const key = [...byReason.keys()].sort().join("|");
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[prd02.rayTracedShadows] RAY_TRACED_SHADOWS_PARTIAL: ${[...byReason.entries()].map(([reason, labels]) =>
    `${reason} (${labels.length}: ${labels.slice(0, 3).join(", ")})`).join("; ")} are not in the ray-traced BVH; the screen-space contact march covers them.`);
}
