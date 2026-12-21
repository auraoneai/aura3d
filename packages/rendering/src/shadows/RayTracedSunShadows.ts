/**
 * Ray-traced sun shadows (`shadows.rayTraced`, `source.shadow.prd02RayTraced`): the CPU half.
 *
 * Two-level BVH. Every distinct caster mesh gets a bottom-level BVH (BLAS: binned SAH over its local-space triangles);
 * every drawn copy of it (each render item, and each of its `instanceTransforms`) is an instance that references the
 * BLAS with its own world matrix; a top-level BVH (TLAS) over the instances' world bounds is rebuilt when an instance
 * moves. Moving a rigid caster therefore rebuilds only the TLAS (one node per instance, cheap), and an instanced crowd
 * of 100 000 copies costs one BLAS. The same data textures and the same traversal serve WebGL2 (`texelFetch`) and
 * WebGPU (`textureLoad`), so neither backend needs compute or hardware ray tracing.
 *
 * Casters:
 * - Rigid casters use their CPU vertex bytes. Borrowed GPU-only vertex streams are read back (`RayTracedGeometry.ts`);
 *   a device without readback traces the stream's bounds box.
 * - Skinned and morphed casters get one BLAS per item, decimated once to `RT_DEFORMED_TRIANGLE_BUDGET` triangles shared
 *   among the frame's deformed casters, deformed on the CPU from `skinning.matrices` / `morphWeights` whenever they
 *   change, and refitted (node topology kept, bounds recomputed bottom-up). The BLAS is rebuilt when its root surface
 *   area has grown past `RT_REFIT_REBUILD_GROWTH` times the area it was built with.
 * - Alpha-tested and alpha-hashed casters carry per-triangle UVs and a material slot; hits below the cutoff are ignored
 *   (`RayTracedAlpha.ts`).
 * - When the distinct triangles exceed `maxTriangles`, every BLAS over its share is decimated (vertex-clustering LOD)
 *   instead of dropping casters; only meshes that stay over budget at the coarsest LOD fall back to the screen-space
 *   march (`triangle-budget`).
 *
 * Texture layout (width `RT_TEXTURE_WIDTH`, row-major, texel `i` at `(i % width, floor(i / width))`):
 * - nodes (rgba32f): 2 texels per node. Texel `2n` = (min.xyz, leftOrFirst), texel `2n + 1` = (max.xyz, count).
 *   `count == 0` marks an inner node with children `leftOrFirst` and `leftOrFirst + 1`. A BLAS leaf holds triangles
 *   `[leftOrFirst, leftOrFirst + count)`; a TLAS leaf holds instances. Static BLAS nodes first, then deformed BLAS
 *   nodes, then the TLAS (its root is `u_prd02RtSampling.w - 1`), so per-frame refits and TLAS rebuilds upload rows at
 *   the end of the texture only.
 * - triangles (rgba32f): 3 texels per triangle in leaf order, object space: (v0, 0), (edge1, 0), (edge2, 0).
 * - instances (rgba32f): 4 texels per instance: rows 0..2 of the world-to-object affine matrix, then
 *   (blasRoot, uvOffset, materialSlot or -1, instance alpha). Material slots follow at `materialBase`.
 * - uvs (rgba32f): 2 texels per triangle of an alpha-tested BLAS: (uv0, uv1), (uv2, 0, 0); a triangle's uv index is
 *   its triangle index plus the instance's `uvOffset`.
 *
 * Indices are stored as floats, exact below 2^24. This module is imported only by the contact-shadow contributor, which
 * itself loads only with the PRD-02 lighting lane.
 */

import type { RenderItem } from "../contracts/renderItem";
import type { RayTracedSunShadowConfig } from "../contracts/shadows";
import { Texture } from "../Texture";
import { prd02ShadowCasterEligible } from "./Prd02DepthShaderLibrary";
import {
  casterMeshRevision, decimateMesh, deformMesh, deformStateHash, readCasterMesh, readDeformInputs,
  type CasterMesh, type DeformInputs
} from "./RayTracedGeometry";
import {
  RT_ALPHA_ATLAS_WIDTH, RT_MATERIAL_TEXELS, RT_MAX_ALPHA_MAPS, alphaHashNoise, alphaUv, packAlphaAtlas, packAlphaMaterial,
  readTextureAlpha, sampleAlphaAtlas, traceAlphaMaterial, type TraceAlphaMaterial
} from "./RayTracedAlpha";

/** Data texture width in texels for the node, triangle, instance and uv textures. */
export const RT_TEXTURE_WIDTH = 2048;
/** Triangles per BLAS leaf at most. The shaders loop over a leaf with this bound. */
export const RT_MAX_LEAF_TRIANGLES = 4;
/** Instances per TLAS leaf at most. */
export const RT_MAX_LEAF_INSTANCES = 2;
/** Traversal stack depth of each level in the shaders. The builder keeps every tree shallower than this. */
export const RT_STACK_SIZE = 32;
/** Instances (render items times their instance transforms) the TLAS holds at most. */
export const RT_MAX_INSTANCES = 1 << 20;
/**
 * Triangles of all skinned / morphed proxies together. Each deformed caster's proxy is decimated to its share, so the
 * per-frame CPU deformation and refit stay near 1 ms on a desktop CPU however many characters the scene has.
 */
export const RT_DEFORMED_TRIANGLE_BUDGET = 65_536;
/** Smallest LOD a mesh is decimated to before it is dropped for the triangle budget. */
export const RT_MIN_LOD_TRIANGLES = 12;
/** A refitted BLAS is rebuilt once its root surface area exceeds this multiple of the area it was built with. */
export const RT_REFIT_REBUILD_GROWTH = 2;
/** @deprecated Instanced items are TLAS instances; kept for callers of 6.x. Equal to `RT_MAX_INSTANCES`. */
export const RT_MAX_INSTANCES_PER_ITEM = RT_MAX_INSTANCES;

const SAH_BINS = 12;

/**
 * A caster the BVH does not hold; the screen-space march covers it. Reasons: `not-triangles` (points, lines, sprites:
 * no surface to intersect), `no-positions`, `non-finite` matrices, `deformed` (a skinned caster whose joint / weight
 * streams cannot be read on the CPU), `triangle-budget` (over `maxTriangles` even at the coarsest LOD),
 * `too-many-instances` (past `RT_MAX_INSTANCES` in total).
 */
export interface RayTracedExclusion {
  readonly label: string;
  readonly reason: "deformed" | "not-triangles" | "no-positions" | "too-many-instances" | "triangle-budget" | "non-finite";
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

/** One bottom-level BVH: a caster mesh (or its LOD) in its local space. */
interface Blas {
  readonly key: string;
  nodes: Float32Array;
  nodeCount: number;
  /** 9 floats per triangle, leaf order, local space. */
  triangles: Float32Array;
  readonly triangleCount: number;
  /** 6 floats per triangle in leaf order (uv0, uv1, uv2), or null. */
  readonly uvs: Float32Array | null;
  depth: number;
  /** Deformed proxies only. */
  readonly deform?: {
    readonly mesh: CasterMesh;
    readonly inputs: DeformInputs | null;
    /** Decimated triangle corners over the mesh's vertex indices, in leaf order. */
    readonly corners: Uint32Array;
    readonly used: Uint32Array;
    readonly scratch: Float64Array;
    stateHash: number;
    builtArea: number;
    refits: number;
  };
}

interface Instance {
  readonly blas: Blas;
  readonly world: Float64Array;
  readonly inverse: Float64Array;
  readonly material: TraceAlphaMaterial | null;
  readonly alpha: number;
}

/** Packed two-level scene (CPU copies of the four data textures plus the uniforms the trace needs). */
export interface PackedTraceScene {
  readonly nodeData: Float32Array;
  readonly triangleData: Float32Array;
  readonly instanceData: Float32Array;
  readonly uvData: Float32Array;
  readonly atlas: { readonly data: Uint8Array; readonly width: number; readonly height: number; readonly cell: number };
  /** TLAS root node index, -1 when empty. */
  readonly tlasRoot: number;
  readonly materialBase: number;
  readonly instanceCount: number;
  readonly hasAlpha: boolean;
}

export interface SunShadowScene {
  readonly nodes: Texture;
  readonly triangles: Texture;
  readonly instances: Texture;
  readonly uvs: Texture;
  readonly alphaAtlas: Texture;
  /** Distinct traced triangles (sum over BLASes, after LOD). */
  readonly triangleCount: number;
  /** Nodes of all BLASes and the TLAS. */
  readonly nodeCount: number;
  readonly blasCount: number;
  readonly instanceCount: number;
  /** TLAS root node index, -1 when nothing is traced (`u_prd02RtSampling.w = tlasRoot + 1`). */
  readonly tlasRoot: number;
  /** Texel index of material slot 0 in the instance texture. */
  readonly materialBase: number;
  /** Edge of an alpha-atlas cell in texels, 0 without alpha maps. */
  readonly alphaCell: number;
  /** Alpha-tested or alpha-hashed instances. */
  readonly alphaInstances: number;
  /** Deepest BLAS or TLAS. */
  readonly depth: number;
  readonly excluded: readonly RayTracedExclusion[];
  /** Casters whose BVH proxy is decimated (LOD) or a bounds box, with the reason. */
  readonly approximated: readonly { readonly label: string; readonly reason: "lod" | "bounds-proxy" | "deformed-lod" | "alpha-limited" }[];
  /** True when this frame uploaded any texture content (false: everything reused). */
  readonly rebuilt: boolean;
  /** Deformed BLASes refitted this frame. */
  readonly refitted: number;
  /** True when this frame rebuilt the static BLAS set (layout change). */
  readonly blasRebuilt: boolean;
  /** CPU mirror of the textures (tests, diagnostics). */
  readonly packed: PackedTraceScene;
}

function buildBlasFromMesh(key: string, mesh: CasterMesh, corners: Uint32Array, positions: Float64Array): Blas {
  const triangleCount = corners.length / 3;
  const flat = new Float32Array(triangleCount * 9);
  for (let i = 0; i < triangleCount * 3; i += 1) {
    const v = corners[i]!;
    flat[i * 3] = positions[v * 3]!; flat[i * 3 + 1] = positions[v * 3 + 1]!; flat[i * 3 + 2] = positions[v * 3 + 2]!;
  }
  const bvh = buildSunShadowBvh(flat, triangleCount);
  let uvs: Float32Array | null = null;
  if (mesh.uvs) {
    uvs = new Float32Array(triangleCount * 6);
    for (let i = 0; i < triangleCount; i += 1) {
      const src = bvh.order[i]!;
      for (let c = 0; c < 3; c += 1) {
        const v = corners[src * 3 + c]!;
        uvs[i * 6 + c * 2] = mesh.uvs[v * 2]!; uvs[i * 6 + c * 2 + 1] = mesh.uvs[v * 2 + 1]!;
      }
    }
  }
  const leafCorners = new Uint32Array(triangleCount * 3);
  for (let i = 0; i < triangleCount; i += 1) leafCorners.set(corners.subarray(bvh.order[i]! * 3, bvh.order[i]! * 3 + 3), i * 3);
  const blas: Blas = { key, nodes: bvh.nodes, nodeCount: bvh.nodeCount, triangles: bvh.triangles, triangleCount, uvs, depth: bvh.depth };
  (blas as { leafCorners?: Uint32Array }).leafCorners = leafCorners;
  return blas;
}

function uniqueVertices(corners: Uint32Array): Uint32Array {
  return Uint32Array.from(new Set(corners)).sort();
}

function deformedTriangles(corners: Uint32Array, positions: Float64Array, out: Float32Array): void {
  for (let i = 0; i < corners.length; i += 1) {
    const v = corners[i]!;
    out[i * 3] = positions[v * 3]!; out[i * 3 + 1] = positions[v * 3 + 1]!; out[i * 3 + 2] = positions[v * 3 + 2]!;
  }
}

/** Builds a deformed proxy BLAS: LOD on the rest pose, deformed positions, SAH build. */
function buildDeformedBlas(key: string, item: RenderItem, mesh: CasterMesh, inputs: DeformInputs | null, target: number): Blas {
  const lod = decimateMesh(mesh, target);
  const used = uniqueVertices(lod.indices);
  const scratch = new Float64Array(mesh.positions.length);
  deformMesh(mesh, item, inputs, used, scratch);
  const built = buildBlasFromMesh(key, mesh, lod.indices, scratch);
  const corners = (built as { leafCorners?: Uint32Array }).leafCorners!;
  return {
    ...built,
    deform: { mesh, inputs, corners, used, scratch, stateHash: deformStateHash(item), builtArea: built.nodeCount > 0 ? surfaceArea(built.nodes, 0) : 0, refits: 0 }
  };
}

/** Re-deforms and refits a deformed BLAS in place. Returns false when the caller must rebuild it instead. */
function refitDeformedBlas(blas: Blas, item: RenderItem): boolean {
  const d = blas.deform!;
  deformMesh(d.mesh, item, d.inputs, d.used, d.scratch);
  deformedTriangles(d.corners, d.scratch, blas.triangles);
  const area = refitSunShadowBvh(blas.nodes, blas.nodeCount, blas.triangles);
  d.refits += 1;
  return !(d.builtArea > 0 && area > d.builtArea * RT_REFIT_REBUILD_GROWTH);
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
  readonly material: TraceAlphaMaterial | null;
  readonly uvSet: 0 | 1 | null;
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

function gatherCasters(items: readonly RenderItem[], excluded: RayTracedExclusion[]): CasterEntry[] {
  const out: CasterEntry[] = [];
  const scratch = new Float64Array(16);
  let instances = 0;
  for (const item of items) {
    if (!prd02ShadowCasterEligible(item)) continue;
    const label = item.label ?? "unlabelled";
    const geometry = item.geometry;
    const format = geometry.vertexBuffer.format;
    // Points, screen-space lines and sprites have no world-space surface to intersect.
    if (geometry.topology !== "triangles" || format.hasAttribute("lineStart")) { excluded.push({ label, reason: "not-triangles" }); continue; }
    if (!format.hasAttribute("position")) { excluded.push({ label, reason: "no-positions" }); continue; }
    if (!finiteMatrix(item.modelMatrix) || !finiteMatrix(item.geometryMatrix)) { excluded.push({ label, reason: "non-finite" }); continue; }
    const instanceData = item.instanceTransforms;
    const instanceCount = instanceData ? Math.min(Math.floor(instanceData.length / 16), item.instanceCount ?? Infinity) : 1;
    if (instanceCount === 0) continue;
    if (instances + instanceCount > RT_MAX_INSTANCES) { excluded.push({ label, reason: "too-many-instances" }); continue; }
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
    const material = traceAlphaMaterial(item);
    instances += instanceCount;
    out.push({
      item, label, matrices: cached.matrices, inverses: cached.inverses, instanceAlpha: cached.alpha, material,
      uvSet: material?.uvSet ?? null, hash,
      deformed: Boolean(item.skinning || item.morphTargets?.length || item.morphWeights?.length)
    });
  }
  return out;
}

/** Per-mesh LOD targets so the distinct triangle total fits `budget` (proportional share, floor `RT_MIN_LOD_TRIANGLES`). */
export function lodTargets(counts: readonly number[], budget: number): number[] {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total <= budget) return [...counts];
  let scale = budget / total;
  let targets = counts.map((n) => Math.min(n, Math.max(RT_MIN_LOD_TRIANGLES, Math.floor(n * scale))));
  // The floor can push the sum over; shrink the scale until it fits or every mesh is at the floor.
  for (let i = 0; i < 20 && targets.reduce((s, n) => s + n, 0) > budget; i += 1) {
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
  readonly blasUvBase: readonly number[];
  readonly deformedFrom: number;
  readonly deformedNodeBase: number;
  readonly deformedTriBase: number;
  readonly tlasNodeBase: number;
  readonly tlasNodeCapacity: number;
  readonly triangleCount: number;
}

function planLayout(blasList: readonly Blas[], deformedFrom: number, instanceCount: number): SceneLayout {
  const blasNodeBase: number[] = [], blasTriBase: number[] = [], blasUvBase: number[] = [];
  let nodes = 0, tris = 0, uvTris = 0, deformedNodeBase = -1, deformedTriBase = -1;
  blasList.forEach((blas, index) => {
    if (index === deformedFrom) { deformedNodeBase = nodes; deformedTriBase = tris; }
    blasNodeBase.push(nodes); blasTriBase.push(tris); blasUvBase.push(blas.uvs ? uvTris : -1);
    nodes += blas.nodeCount; tris += blas.triangleCount; if (blas.uvs) uvTris += blas.triangleCount;
  });
  if (deformedNodeBase < 0) { deformedNodeBase = nodes; deformedTriBase = tris; }
  (blasUvBase as number[] & { uvTris?: number }).uvTris = uvTris;
  return { blasList, blasNodeBase, blasTriBase, blasUvBase, deformedFrom, deformedNodeBase, deformedTriBase,
    tlasNodeBase: nodes, tlasNodeCapacity: Math.max(1, instanceCount * 2), triangleCount: tris };
}

function writeBlas(blas: Blas, nodeBase: number, triBase: number, uvBase: number, nodeData: Float32Array, triangleData: Float32Array, uvData: Float32Array): void {
  for (let n = 0; n < blas.nodeCount; n += 1) {
    const s = n * 8, d = (nodeBase + n) * 8;
    nodeData.set(blas.nodes.subarray(s, s + 8), d);
    nodeData[d + 3] = blas.nodes[s + 3]! + (blas.nodes[s + 7]! > 0 ? triBase : nodeBase);
  }
  writeTriangleTexels(blas.triangles, blas.triangleCount, triangleData, triBase);
  if (blas.uvs && uvBase >= 0) {
    for (let t = 0; t < blas.triangleCount; t += 1) {
      const s = t * 6, d = (uvBase + t) * 8;
      uvData[d] = blas.uvs[s]!; uvData[d + 1] = blas.uvs[s + 1]!; uvData[d + 2] = blas.uvs[s + 2]!; uvData[d + 3] = blas.uvs[s + 3]!;
      uvData[d + 4] = blas.uvs[s + 4]!; uvData[d + 5] = blas.uvs[s + 5]!; uvData[d + 6] = 0; uvData[d + 7] = 0;
    }
  }
}

/**
 * TLAS over instance world bounds plus the instance records (in TLAS leaf order, so a leaf's instances are
 * `[first, first + count)`). Stale nodes past the new tree inside the reserved capacity are unreachable.
 */
function writeTlas(instances: readonly Instance[], layout: SceneLayout, materials: readonly TraceAlphaMaterial[], nodeData: Float32Array, instanceData: Float32Array): { root: number; depth: number; nodeCount: number } {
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
    const slot = instance.material ? materialIndex.get(instance.material) ?? -1 : -1;
    const uvOffset = layout.blasUvBase[b]! >= 0 ? layout.blasUvBase[b]! - layout.blasTriBase[b]! : 0;
    instanceData[d + 12] = layout.blasNodeBase[b]!; instanceData[d + 13] = uvOffset; instanceData[d + 14] = slot; instanceData[d + 15] = instance.alpha;
  }
  return { root: tree.nodeCount > 0 ? base : -1, depth: tree.depth, nodeCount: tree.nodeCount };
}

/** Allocates and fills every data array for `layout`. */
function packFull(layout: SceneLayout, instances: readonly Instance[], materials: readonly TraceAlphaMaterial[], materialCells: readonly number[],
  atlas: PackedTraceScene["atlas"]): { packed: PackedTraceScene; tlasNodes: number; depth: number } {
  const uvTris = (layout.blasUvBase as readonly number[] & { uvTris?: number }).uvTris ?? 0;
  const nodeData = new Float32Array(RT_TEXTURE_WIDTH * rowsFor((layout.tlasNodeBase + layout.tlasNodeCapacity) * 2) * 4);
  const triangleData = new Float32Array(RT_TEXTURE_WIDTH * rowsFor(Math.max(1, layout.triangleCount * 3)) * 4);
  const uvData = new Float32Array(RT_TEXTURE_WIDTH * rowsFor(Math.max(1, uvTris * 2)) * 4);
  let depth = 0;
  layout.blasList.forEach((blas, index) => {
    writeBlas(blas, layout.blasNodeBase[index]!, layout.blasTriBase[index]!, layout.blasUvBase[index]!, nodeData, triangleData, uvData);
    depth = Math.max(depth, blas.depth);
  });
  const materialBase = instances.length * 4;
  const instanceData = new Float32Array(RT_TEXTURE_WIDTH * rowsFor(Math.max(1, materialBase + materials.length * RT_MATERIAL_TEXELS)) * 4);
  materials.forEach((material, slot) => packAlphaMaterial(material, materialCells[slot]!, instanceData, (materialBase + slot * RT_MATERIAL_TEXELS) * 4));
  const tlas = writeTlas(instances, layout, materials, nodeData, instanceData);
  return {
    packed: { nodeData, triangleData, instanceData, uvData, atlas, tlasRoot: tlas.root, materialBase, instanceCount: instances.length, hasAlpha: materials.length > 0 },
    tlasNodes: tlas.nodeCount, depth: Math.max(depth, tlas.depth)
  };
}

interface DeformedSource { readonly key: string; readonly mesh: CasterMesh | null; readonly inputs: DeformInputs | null }

interface DeviceState {
  /** Static BLASes by key (mesh id, LOD target, full count). */
  staticBlas: Map<string, Blas>;
  /** Full triangle count per static mesh id (avoids decoding a cached mesh to size its LOD). */
  readonly fullCounts: Map<string, number>;
  deformedBlas: Map<string, Blas>;
  readonly deformedSources: Map<RenderItem, DeformedSource>;
  readonly alphaMaps: Map<Texture, { revision: number; alpha: ReturnType<typeof readTextureAlpha> }>;
  layoutKey: string;
  instanceHash: number;
  deformHash: string;
  layout: SceneLayout | null;
  scene: SunShadowScene | null;
}

const states = new WeakMap<object, DeviceState>();

function stateFor(device: object): DeviceState {
  let state = states.get(device);
  if (!state) {
    state = { staticBlas: new Map(), fullCounts: new Map(), deformedBlas: new Map(), deformedSources: new Map(), alphaMaps: new Map(),
      layoutKey: "", instanceHash: 0, deformHash: "", layout: null, scene: null };
    states.set(device, state);
  }
  return state;
}

function deformedSource(state: DeviceState, entry: CasterEntry, device: object, frameIndex: number): DeformedSource {
  const geometry = entry.item.geometry;
  const format = geometry.vertexBuffer.format;
  const joints = format.hasAttribute("joints") ? geometry.getAttributeBuffer("joints") : null;
  const key = `${idOf(geometry)}|${casterMeshRevision(entry.item, entry.uvSet, device, frameIndex)}|${joints ? `${idOf(joints)}@${joints.revision}` : "-"}|${entry.item.skinning ? 1 : 0}`;
  const cached = state.deformedSources.get(entry.item);
  if (cached && cached.key === key) return cached;
  let source: DeformedSource;
  try {
    source = { key, mesh: readCasterMesh(entry.item, entry.uvSet, device, frameIndex), inputs: readDeformInputs(entry.item, device, frameIndex) };
  } catch {
    source = { key, mesh: null, inputs: null };
  }
  state.deformedSources.set(entry.item, source);
  return source;
}

type Approximation = SunShadowScene["approximated"][number];

/**
 * The BVH textures for this frame's casters on `device`. Static BLASes are cached by mesh content and LOD; deformed
 * BLASes are re-deformed and refitted when their pose changes; the TLAS and instance records are rewritten when any
 * instance moves. When the BLAS layout is unchanged only the deformed BLAS rows, the TLAS rows and the instance texture
 * are uploaded; a layout change (a caster added or removed, a LOD change, a refit that degraded into a rebuild)
 * recreates the textures.
 *
 * `frameIndex` throttles the readback of borrowed vertex streams (`RT_BORROWED_REFRESH_FRAMES`).
 */
export function sunShadowSceneFor(device: object, items: readonly RenderItem[], maxTriangles: number, frameIndex = 0): SunShadowScene {
  const state = stateFor(device);
  const excluded: RayTracedExclusion[] = [];
  const approximated: Approximation[] = [];
  const casters = gatherCasters(items, excluded);

  // --- static meshes: one BLAS per (geometry, content revision, uv set), at the LOD the budget allows.
  const meshes = new Map<string, { entry: CasterEntry; mesh?: CasterMesh | null }>();
  const staticEntries: { entry: CasterEntry; id: string }[] = [];
  const deformedEntries: CasterEntry[] = [];
  for (const entry of casters) {
    if (entry.deformed) { deformedEntries.push(entry); continue; }
    const id = `${idOf(entry.item.geometry)}|${casterMeshRevision(entry.item, entry.uvSet, device, frameIndex)}`;
    if (!meshes.has(id)) meshes.set(id, { entry });
    staticEntries.push({ entry, id });
  }
  const meshIds = [...meshes.keys()];
  const fullCounts = meshIds.map((id) => {
    const known = state.fullCounts.get(id);
    if (known !== undefined) return known;
    const ref = meshes.get(id)!;
    ref.mesh = readCasterMesh(ref.entry.item, ref.entry.uvSet, device, frameIndex);
    const count = ref.mesh?.triangleCount ?? 0;
    state.fullCounts.set(id, count);
    return count;
  });
  for (const id of [...state.fullCounts.keys()]) if (!meshes.has(id)) state.fullCounts.delete(id);
  const targets = lodTargets(fullCounts, maxTriangles);
  const staticBlasById = new Map<string, Blas | "budget" | "empty">();
  const nextStatic = new Map<string, Blas>();
  let budgetUsed = 0;
  meshIds.forEach((id, index) => {
    const full = fullCounts[index]!;
    if (full === 0) { staticBlasById.set(id, "empty"); return; }
    const target = targets[index]!;
    const key = `${id}#${target >= full ? "full" : `lod${target}`}#${full}`;
    let blas = state.staticBlas.get(key) ?? nextStatic.get(key);
    if (!blas) {
      const ref = meshes.get(id)!;
      const mesh = ref.mesh ?? readCasterMesh(ref.entry.item, ref.entry.uvSet, device, frameIndex);
      if (!mesh || mesh.triangleCount === 0) { staticBlasById.set(id, "empty"); return; }
      blas = buildBlasFromMesh(key, mesh, decimateMesh(mesh, target).indices, mesh.positions);
      if (mesh.source === "bounds-proxy") (blas as { proxy?: boolean }).proxy = true;
    }
    if (budgetUsed + blas.triangleCount > maxTriangles) { staticBlasById.set(id, "budget"); return; }
    budgetUsed += blas.triangleCount;
    nextStatic.set(key, blas);
    staticBlasById.set(id, blas);
  });

  // --- deformed casters: one proxy each, sharing RT_DEFORMED_TRIANGLE_BUDGET (and what maxTriangles leaves).
  const deformedBudget = Math.max(0, Math.min(RT_DEFORMED_TRIANGLE_BUDGET, maxTriangles - budgetUsed));
  const sources = deformedEntries.map((entry) => deformedSource(state, entry, device, frameIndex));
  for (const item of [...state.deformedSources.keys()]) if (!deformedEntries.some((entry) => entry.item === item)) state.deformedSources.delete(item);
  const deformedTargets = lodTargets(sources.map((source) => source.mesh?.triangleCount ?? 0), deformedBudget);
  const occurrence = new Map<number, number>();
  const nextDeformed = new Map<string, Blas>();
  const deformedBlasByEntry = new Map<CasterEntry, Blas>();
  let refitted = 0;
  let deformedRebuilt = false;
  const deformHashParts: string[] = [];
  deformedEntries.forEach((entry, index) => {
    const { mesh, inputs } = sources[index]!;
    if (!mesh || mesh.triangleCount === 0) { excluded.push({ label: entry.label, reason: "deformed" }); return; }
    const geometryId = idOf(entry.item.geometry);
    const n = occurrence.get(geometryId) ?? 0;
    occurrence.set(geometryId, n + 1);
    const target = deformedTargets[index]!;
    if (target < Math.min(RT_MIN_LOD_TRIANGLES, mesh.triangleCount) || budgetUsed + target > maxTriangles) {
      excluded.push({ label: entry.label, reason: "triangle-budget" });
      return;
    }
    const key = `${geometryId}#${n}|${sources[index]!.key}|${target}`;
    let blas = state.deformedBlas.get(key);
    const stateHash = deformStateHash(entry.item);
    if (!blas) {
      blas = buildDeformedBlas(key, entry.item, mesh, inputs, target);
      deformedRebuilt = true;
    } else if (blas.deform!.stateHash !== stateHash) {
      blas.deform!.stateHash = stateHash;
      if (refitDeformedBlas(blas, entry.item)) refitted += 1;
      else { blas = buildDeformedBlas(key, entry.item, mesh, inputs, target); deformedRebuilt = true; }
    }
    if (blas.triangleCount < mesh.triangleCount) approximated.push({ label: entry.label, reason: "deformed-lod" });
    budgetUsed += blas.triangleCount;
    nextDeformed.set(key, blas);
    deformedBlasByEntry.set(entry, blas);
    deformHashParts.push(`${key}@${blas.deform!.stateHash}`);
  });

  // --- instances.
  const instances: Instance[] = [];
  let instanceHash = 0x811c9dc5;
  const addInstances = (entry: CasterEntry, blas: Blas): void => {
    instanceHash = Math.imul(instanceHash ^ entry.hash, 0x01000193);
    entry.matrices.forEach((world, i) => {
      const inverse = entry.inverses[i];
      if (!inverse) return; // a zero scale draws nothing and shadows nothing
      instances.push({ blas, world, inverse, material: entry.material, alpha: entry.instanceAlpha[i]! });
    });
  };
  for (const { entry, id } of staticEntries) {
    const blas = staticBlasById.get(id);
    if (blas === "empty" || blas === undefined) continue;
    if (blas === "budget") { excluded.push({ label: entry.label, reason: "triangle-budget" }); continue; }
    if ((blas as { proxy?: boolean }).proxy) approximated.push({ label: entry.label, reason: "bounds-proxy" });
    else if (!blas.key.includes("#full#")) approximated.push({ label: entry.label, reason: "lod" });
    addInstances(entry, blas);
  }
  for (const entry of deformedEntries) {
    const blas = deformedBlasByEntry.get(entry);
    if (blas) addInstances(entry, blas);
  }

  // --- alpha materials and the atlas.
  const materialByKey = new Map<string, TraceAlphaMaterial>();
  const materialLabels = new Map<string, string[]>();
  for (const entry of casters) {
    if (!entry.material) continue;
    if (!materialByKey.has(entry.material.key)) materialByKey.set(entry.material.key, entry.material);
    materialLabels.set(entry.material.key, [...(materialLabels.get(entry.material.key) ?? []), entry.label]);
  }
  const usedKeys = new Set(instances.flatMap((instance) => instance.material ? [instance.material.key] : []));
  const materials = [...materialByKey.values()].filter((material) => usedKeys.has(material.key));
  const remapped = instances.map((instance) => instance.material ? { ...instance, material: materialByKey.get(instance.material.key)! } : instance);
  const mapTextures: Texture[] = [];
  const materialCells = materials.map((material) => {
    let limited = material.limited;
    let cell = -1;
    if (material.texture) {
      cell = mapTextures.indexOf(material.texture);
      if (cell < 0) {
        const cached = state.alphaMaps.get(material.texture);
        const alpha = cached && cached.revision === material.texture.revision ? cached.alpha : readTextureAlpha(material.texture);
        state.alphaMaps.set(material.texture, { revision: material.texture.revision, alpha });
        if (!alpha) limited = "its base-color map has no CPU-readable pixels";
        else if (mapTextures.length >= RT_MAX_ALPHA_MAPS) limited = `more than ${RT_MAX_ALPHA_MAPS} alpha maps`;
        else { mapTextures.push(material.texture); cell = mapTextures.length - 1; }
      }
    }
    if (limited) for (const label of materialLabels.get(material.key) ?? []) approximated.push({ label, reason: "alpha-limited" });
    return cell;
  });
  for (const texture of [...state.alphaMaps.keys()]) if (!materials.some((material) => material.texture === texture)) state.alphaMaps.delete(texture);

  // --- layout, upload.
  state.staticBlas = nextStatic;
  state.deformedBlas = nextDeformed;
  const staticList = [...nextStatic.values()];
  const deformedList = [...nextDeformed.values()];
  const blasList = [...staticList, ...deformedList];
  const atlasKey = mapTextures.map((texture) => `${idOf(texture)}@${texture.revision}`).join(",");
  const layoutKey = `${blasList.map((blas) => `${blas.key}:${blas.nodeCount}:${blas.triangleCount}`).join(";")}|${remapped.length}|${materials.map((m) => m.key).join(";")}|${materialCells.join(",")}|${atlasKey}`;
  const deformHash = deformHashParts.join(";");
  instanceHash >>>= 0;

  const previous = state.scene;
  const alive = previous !== null && ![previous.nodes, previous.triangles, previous.instances, previous.uvs, previous.alphaAtlas].some((t) => t.disposed);
  const sameLayout = alive && state.layout !== null && state.layoutKey === layoutKey && !deformedRebuilt;
  if (sameLayout && state.instanceHash === instanceHash && state.deformHash === deformHash) {
    const scene: SunShadowScene = { ...previous!, excluded, approximated, rebuilt: false, refitted: 0, blasRebuilt: false };
    state.scene = scene;
    return scene;
  }
  let scene: SunShadowScene;
  if (sameLayout) {
    // Same BLAS layout: rewrite the deformed BLASes and the TLAS in place and upload only those rows.
    const layout = state.layout!;
    const packed = previous!.packed;
    for (let index = layout.deformedFrom; index < layout.blasList.length; index += 1) {
      writeBlas(blasList[index]!, layout.blasNodeBase[index]!, layout.blasTriBase[index]!, layout.blasUvBase[index]!, packed.nodeData, packed.triangleData, packed.uvData);
    }
    const nextLayout: SceneLayout = { ...layout, blasList };
    const tlas = writeTlas(remapped, nextLayout, materials, packed.nodeData, packed.instanceData);
    uploadRows(previous!.nodes, packed.nodeData, layout.deformedNodeBase * 2, (layout.tlasNodeBase + layout.tlasNodeCapacity) * 2);
    if (deformedList.length > 0) uploadRows(previous!.triangles, packed.triangleData, layout.deformedTriBase * 3, layout.triangleCount * 3);
    uploadRows(previous!.instances, packed.instanceData, 0, remapped.length * 4);
    state.layout = nextLayout;
    scene = {
      ...previous!, packed: { ...packed, tlasRoot: tlas.root }, tlasRoot: tlas.root,
      nodeCount: layout.tlasNodeBase + tlas.nodeCount, depth: Math.max(...blasList.map((blas) => blas.depth), tlas.depth),
      excluded, approximated, rebuilt: true, refitted, blasRebuilt: false
    };
  } else {
    const layout = planLayout(blasList, staticList.length, remapped.length);
    const atlas = packAlphaAtlas(mapTextures.map((texture) => state.alphaMaps.get(texture)!.alpha!));
    const full = packFull(layout, remapped, materials, materialCells, atlas);
    const packed = full.packed;
    const height = (data: { length: number }, width: number): number => data.length / 4 / width;
    const textures = {
      nodes: dataTexture(packed.nodeData, RT_TEXTURE_WIDTH, height(packed.nodeData, RT_TEXTURE_WIDTH), "a3d.prd02.rtShadowNodes", "rgba32f"),
      triangles: dataTexture(packed.triangleData, RT_TEXTURE_WIDTH, height(packed.triangleData, RT_TEXTURE_WIDTH), "a3d.prd02.rtShadowTriangles", "rgba32f"),
      instances: dataTexture(packed.instanceData, RT_TEXTURE_WIDTH, height(packed.instanceData, RT_TEXTURE_WIDTH), "a3d.prd02.rtShadowInstances", "rgba32f"),
      uvs: dataTexture(packed.uvData, RT_TEXTURE_WIDTH, height(packed.uvData, RT_TEXTURE_WIDTH), "a3d.prd02.rtShadowUvs", "rgba32f"),
      alphaAtlas: dataTexture(atlas.data, atlas.width, atlas.height, "a3d.prd02.rtShadowAlphaAtlas", "rgba8")
    };
    if (previous) disposeScene(previous);
    state.layout = layout;
    scene = {
      ...textures, packed,
      triangleCount: layout.triangleCount, nodeCount: layout.tlasNodeBase + full.tlasNodes, blasCount: blasList.length,
      instanceCount: remapped.length, tlasRoot: packed.tlasRoot, materialBase: packed.materialBase, alphaCell: atlas.cell,
      alphaInstances: 0, depth: full.depth, excluded, approximated, rebuilt: true, refitted, blasRebuilt: true
    };
  }
  scene = { ...scene, alphaInstances: remapped.filter((instance) => instance.material).length, instanceCount: remapped.length };
  state.scene = scene;
  state.layoutKey = layoutKey;
  state.instanceHash = instanceHash;
  state.deformHash = deformHash;
  return scene;
}

function disposeScene(scene: SunShadowScene): void {
  for (const texture of [scene.nodes, scene.triangles, scene.instances, scene.uvs, scene.alphaAtlas]) if (!texture.disposed) texture.dispose();
}

/** Releases the cached BVH textures and BLASes of `device` (device loss, contributor disposal). */
export function releaseSunShadowScene(device: object): void {
  const state = states.get(device);
  if (!state) return;
  states.delete(device);
  if (state.scene) disposeScene(state.scene);
}

// ---------------------------------------------------------------------------------------------------------------
// Two-level CPU mirror of the shader traversal
// ---------------------------------------------------------------------------------------------------------------

function alphaPasses(packed: PackedTraceScene, instance: number, tri: number, u: number, v: number, hit: readonly number[], frame: number): boolean {
  const record = instance * 16;
  const slot = packed.instanceData[record + 14]!;
  if (slot < 0) return true;
  const m = (packed.materialBase + slot * RT_MATERIAL_TEXELS) * 4;
  const d = packed.instanceData;
  const cutoff = d[m]!, mode = d[m + 1]!, cell = d[m + 3]!;
  let alpha = d[m + 2]! * d[record + 15]!;
  if (cell >= 0 && packed.atlas.cell > 0) {
    const uvIndex = tri + d[record + 13]!;
    const uvs = packed.uvData, o = uvIndex * 8;
    const w = 1 - u - v;
    const tu = uvs[o]! * w + uvs[o + 2]! * u + uvs[o + 4]! * v;
    const tv = uvs[o + 1]! * w + uvs[o + 3]! * u + uvs[o + 5]! * v;
    const [su, sv] = alphaUv({ offset: [d[m + 4]!, d[m + 5]!], scale: [d[m + 6]!, d[m + 7]!], rotation: d[m + 8]!, linear: [d[m + 12]!, d[m + 13]!, d[m + 14]!, d[m + 15]!] }, tu, tv);
    alpha *= sampleAlphaAtlas(packed.atlas.data, packed.atlas.cell, cell, [d[m + 9]!, d[m + 10]!], su, sv);
  }
  const threshold = mode > 1.5 ? Math.max(1e-4, alphaHashNoise(hit[0]!, hit[1]!, hit[2]!, frame)) : cutoff;
  return alpha >= threshold;
}

/**
 * CPU mirror of the shader traversal over the packed two-level scene: TLAS stack, per-instance ray transform into
 * object space (unnormalised direction, so `t` is the world-space parameter), BLAS stack, Möller–Trumbore, alpha test.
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
          if (alphaPasses(packed, instance, bf + t, u, v, [lox + ldx * th, loy + ldy * th, loz + ldz * th], frame)) return true;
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
 * World-space triangles of every eligible caster at full resolution (no LOD, deformed casters in their current pose),
 * flattened over instances. Casters that would push the total past `maxTriangles` are listed as `triangle-budget`.
 * The renderer does not use this (it traces the two-level scene); it is the reference the tests compare against.
 */
export function collectTraceTriangles(items: readonly RenderItem[], maxTriangles: number, device: object = {}, frameIndex = 0): CollectedTraceTriangles {
  const excluded: RayTracedExclusion[] = [];
  const chunks: Float32Array[] = [];
  let total = 0;
  for (const entry of gatherCasters(items, excluded)) {
    let mesh: CasterMesh | null;
    let inputs: DeformInputs | null = null;
    try {
      mesh = readCasterMesh(entry.item, null, device, frameIndex);
      if (entry.deformed) inputs = readDeformInputs(entry.item, device, frameIndex);
    } catch { excluded.push({ label: entry.label, reason: "deformed" }); continue; }
    if (!mesh) { excluded.push({ label: entry.label, reason: "no-positions" }); continue; }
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
export { RT_ALPHA_ATLAS_WIDTH, RT_MAX_ALPHA_MAPS, RT_MATERIAL_TEXELS };

const warned = new Set<string>();
/**
 * One console warning per distinct exclusion set (`RAY_TRACED_SHADOWS_PARTIAL`: casters left to the screen-space march)
 * and per distinct approximation set (`RAY_TRACED_SHADOWS_APPROXIMATED`: casters traced as a decimated LOD, a bounds box,
 * or with base alpha only).
 */
export function warnRayTracedPartialOnce(excluded: readonly RayTracedExclusion[], approximated: SunShadowScene["approximated"] = []): void {
  const report = (code: string, entries: readonly { label: string; reason: string }[], tail: string): void => {
    if (entries.length === 0) return;
    const byReason = new Map<string, string[]>();
    for (const entry of entries) byReason.set(entry.reason, [...(byReason.get(entry.reason) ?? []), entry.label]);
    const key = `${code}:${[...byReason.keys()].sort().join("|")}`;
    if (warned.has(key)) return;
    warned.add(key);
    console.warn(`[prd02.rayTracedShadows] ${code}: ${[...byReason.entries()].map(([reason, labels]) =>
      `${reason} (${labels.length}: ${labels.slice(0, 3).join(", ")})`).join("; ")} ${tail}`);
  };
  report("RAY_TRACED_SHADOWS_PARTIAL", excluded, "are not in the ray-traced BVH; the screen-space contact march covers them.");
  report("RAY_TRACED_SHADOWS_APPROXIMATED", approximated, "are traced as a reduced proxy (lod / deformed-lod: decimated; bounds-proxy: the borrowed stream's bounds box; alpha-limited: base alpha only).");
}
