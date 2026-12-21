/**
 * Ray-traced sun shadows (`shadows.rayTraced`, `source.shadow.prd02RayTraced`): the CPU half.
 *
 * Collects the frame's shadow casters' triangles in world space, builds one binned-SAH BVH over them and packs the
 * tree into two rgba32f data textures the contact-shadow pass traces in its trace mode (`ContactShadowPass`,
 * `CONTACT_TRACE_SHADER_SOURCES`). The same textures and the same shader algorithm serve WebGL2 (`texelFetch`) and
 * WebGPU (`textureLoad`), so neither backend needs compute or hardware ray tracing.
 *
 * Texture layout (width `RT_TEXTURE_WIDTH`, row-major, texel `i` at `(i % width, floor(i / width))`):
 * - nodes: 2 texels per node. Texel `2n` = (min.xyz, leftOrFirst), texel `2n + 1` = (max.xyz, count). `count == 0`
 *   marks an inner node whose children are `leftOrFirst` and `leftOrFirst + 1`; a leaf holds triangles
 *   `[leftOrFirst, leftOrFirst + count)`.
 * - triangles: 3 texels per triangle in leaf order: (v0.xyz, 0), (edge1.xyz, 0), (edge2.xyz, 0).
 *
 * Indices are stored as floats, which is exact below 2^24, so the tree holds at most 2^23 nodes; the triangle budget
 * (`RayTracedSunShadowConfig.maxTriangles`, at most 4 194 304) keeps it well under that.
 *
 * The tree is rebuilt only when the caster set, a caster's model / geometry / instance matrix, or a position or index
 * buffer revision changes; otherwise the previous textures are reused (cache per device). This module is imported
 * only by the contact-shadow contributor, which itself loads only with the PRD-02 lighting lane.
 */

import type { RenderDevice } from "../RenderDevice";
import type { RenderItem } from "../contracts/renderItem";
import type { RayTracedSunShadowConfig } from "../contracts/shadows";
import { Texture } from "../Texture";
import { prd02ShadowCasterEligible } from "./Prd02DepthShaderLibrary";

/** Data texture width in texels for both the node and triangle textures. */
export const RT_TEXTURE_WIDTH = 2048;
/** Triangles per BVH leaf at most. The shaders loop over a leaf with this bound. */
export const RT_MAX_LEAF_TRIANGLES = 4;
/** Traversal stack depth of the shaders. The builder keeps the tree shallower than this. */
export const RT_STACK_SIZE = 32;
/** Instanced casters with more instances than this are left to the screen-space march. */
export const RT_MAX_INSTANCES_PER_ITEM = 4096;

const SAH_BINS = 12;

export interface RayTracedExclusion {
  readonly label: string;
  readonly reason: "borrowed-buffers" | "deformed" | "not-triangles" | "no-positions" | "too-many-instances" | "triangle-budget" | "non-finite";
}

/** Flat binned-SAH BVH over world-space triangles. */
export interface SunShadowBvh {
  /** 8 floats per node: min.xyz, leftOrFirst, max.xyz, count. */
  readonly nodes: Float32Array;
  readonly nodeCount: number;
  /** 9 floats per triangle in leaf order: v0, v1, v2. */
  readonly triangles: Float32Array;
  readonly triangleCount: number;
  /** Deepest root-to-leaf path in nodes (root depth 1). */
  readonly depth: number;
}

export interface CollectedTraceTriangles {
  /** 9 floats per triangle (world space). */
  readonly positions: Float32Array;
  readonly triangleCount: number;
  readonly excluded: readonly RayTracedExclusion[];
  /** Change key: equal keys mean the same world triangles. */
  readonly key: string;
}

const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;
function idOf(value: object): number {
  let id = objectIds.get(value);
  if (id === undefined) {
    id = nextObjectId++;
    objectIds.set(value, id);
  }
  return id;
}

function finiteMatrix(matrix: ArrayLike<number> | undefined): boolean {
  if (!matrix) return true;
  if (matrix.length < 16) return false;
  for (let i = 0; i < 16; i += 1) if (!Number.isFinite(matrix[i])) return false;
  return true;
}

function matrixKey(matrix: ArrayLike<number> | undefined): string {
  if (!matrix) return "-";
  let out = "";
  for (let i = 0; i < matrix.length; i += 1) out += `${matrix[i]},`;
  return out;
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

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

/**
 * World-space triangles of every eligible caster (`prd02ShadowCasterEligible`). Skinned or morphed items, items whose
 * vertex buffers are borrowed GPU streams (no CPU copy), non-triangle topologies, items with more than
 * `RT_MAX_INSTANCES_PER_ITEM` instances, and items that would push the total past `maxTriangles` are left out and
 * listed in `excluded`; the trace pass covers them with the screen-space march.
 */
export function collectTraceTriangles(items: readonly RenderItem[], maxTriangles: number): CollectedTraceTriangles {
  const excluded: RayTracedExclusion[] = [];
  const keyParts: string[] = [];
  const chunks: { readonly item: RenderItem; readonly matrices: readonly Float64Array[]; readonly indices: ArrayLike<number> | null; readonly first: number; readonly count: number }[] = [];
  let total = 0;
  const scratch = new Float64Array(16);
  for (const item of items) {
    if (!prd02ShadowCasterEligible(item)) continue;
    const label = item.label ?? "unlabelled";
    const geometry = item.geometry;
    if (geometry.topology !== "triangles") { excluded.push({ label, reason: "not-triangles" }); continue; }
    if (item.skinning || item.morphTargets?.length || item.morphWeights?.length) { excluded.push({ label, reason: "deformed" }); continue; }
    if (!geometry.vertexBuffer.format.hasAttribute("position")) { excluded.push({ label, reason: "no-positions" }); continue; }
    const positions = geometry.getAttributeBuffer("position");
    if (positions.ownership === "borrowed") { excluded.push({ label, reason: "borrowed-buffers" }); continue; }
    if (!finiteMatrix(item.modelMatrix) || !finiteMatrix(item.geometryMatrix)) { excluded.push({ label, reason: "non-finite" }); continue; }
    const instanceData = item.instanceTransforms;
    const instanceCount = instanceData ? Math.min(Math.floor(instanceData.length / 16), item.instanceCount ?? Infinity) : 1;
    if (instanceData && instanceCount === 0) continue;
    if (instanceCount > RT_MAX_INSTANCES_PER_ITEM) { excluded.push({ label, reason: "too-many-instances" }); continue; }
    const index = geometry.indexBuffer;
    const range = item.drawRange;
    const elementCount = index ? index.count : positions.vertexCount;
    const first = range ? Math.max(0, Math.min(elementCount, range.start)) : 0;
    const count = range ? Math.max(0, Math.min(elementCount - first, range.count)) : elementCount - first;
    const triangles = Math.floor(count / 3) * instanceCount;
    if (triangles === 0) continue;
    if (total + triangles > maxTriangles) { excluded.push({ label, reason: "triangle-budget" }); continue; }
    const base = multiply(item.modelMatrix ?? IDENTITY, item.geometryMatrix ?? IDENTITY, new Float64Array(16));
    const matrices: Float64Array[] = [];
    if (instanceData) {
      let finite = true;
      for (let i = 0; i < instanceCount * 16; i += 1) if (!Number.isFinite(instanceData[i])) { finite = false; break; }
      if (!finite) { excluded.push({ label, reason: "non-finite" }); continue; }
      // RenderItem convention: world = model * instance * geometry.
      const model = item.modelMatrix ?? IDENTITY;
      for (let i = 0; i < instanceCount; i += 1) {
        const instance = Array.prototype.slice.call(instanceData, i * 16, i * 16 + 16) as number[];
        const mi = multiply(model, instance, scratch);
        matrices.push(multiply(mi, item.geometryMatrix ?? IDENTITY, new Float64Array(16)));
      }
    } else {
      matrices.push(base);
    }
    total += triangles;
    chunks.push({ item, matrices, indices: index ? index.data : null, first, count });
    keyParts.push(`${idOf(geometry)}:${idOf(positions)}@${positions.revision}:${index ? `${idOf(index)}@${index.revision}` : "-"}:${first}:${count}`
      + `|${instanceCount}|${matrixKey(item.modelMatrix)}|${matrixKey(item.geometryMatrix)}|${matrixKey(instanceData)}`);
  }
  const out = new Float32Array(total * 9);
  let cursor = 0;
  for (const chunk of chunks) {
    const vertices = chunk.item.geometry.getAttributeBuffer("position");
    const local = new Float64Array(vertices.vertexCount * 3);
    for (let v = 0; v < vertices.vertexCount; v += 1) {
      const p = vertices.getDecodedAttribute(v, "position");
      local[v * 3] = p[0] ?? 0; local[v * 3 + 1] = p[1] ?? 0; local[v * 3 + 2] = p[2] ?? 0;
    }
    const triangleCount = Math.floor(chunk.count / 3);
    for (const m of chunk.matrices) {
      for (let t = 0; t < triangleCount; t += 1) {
        for (let corner = 0; corner < 3; corner += 1) {
          const element = chunk.first + t * 3 + corner;
          const v = chunk.indices ? chunk.indices[element]! : element;
          const x = local[v * 3]!, y = local[v * 3 + 1]!, z = local[v * 3 + 2]!;
          out[cursor++] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
          out[cursor++] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
          out[cursor++] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
        }
      }
    }
  }
  return { positions: out, triangleCount: total, excluded, key: keyParts.join(";") };
}

/**
 * Binned SAH BVH (`SAH_BINS` bins on the widest centroid axis) with leaves of at most `RT_MAX_LEAF_TRIANGLES`
 * triangles. When the centroids of a range coincide or SAH finds no useful split, the range is split at its median so
 * the leaf bound always holds. Triangles are reordered into leaf order.
 */
export function buildSunShadowBvh(positions: Float32Array, triangleCount: number): SunShadowBvh {
  if (triangleCount === 0) return { nodes: new Float32Array(0), nodeCount: 0, triangles: new Float32Array(0), triangleCount: 0, depth: 0 };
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
  const order = new Uint32Array(triangleCount);
  for (let i = 0; i < triangleCount; i += 1) order[i] = i;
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
  const writeNode = (index: number, b: readonly number[], leftOrFirst: number, count: number): void => {
    nodes[index * 8] = b[0]!; nodes[index * 8 + 1] = b[1]!; nodes[index * 8 + 2] = b[2]!; nodes[index * 8 + 3] = leftOrFirst;
    nodes[index * 8 + 4] = b[3]!; nodes[index * 8 + 5] = b[4]!; nodes[index * 8 + 6] = b[5]!; nodes[index * 8 + 7] = count;
  };
  const sortRangeByAxis = (start: number, end: number, axis: number): void => {
    const slice = Array.from(order.subarray(start, end)).sort((x, y) => centroids[x * 3 + axis]! - centroids[y * 3 + axis]!);
    order.set(slice, start);
  };
  writeNode(0, box(0, triangleCount), 0, triangleCount);
  const stack: { node: number; start: number; end: number; depth: number }[] = [{ node: 0, start: 0, end: triangleCount, depth: 1 }];
  const binCount = new Int32Array(SAH_BINS);
  const binBox = new Float64Array(SAH_BINS * 6);
  while (stack.length > 0) {
    const { node, start, end, depth } = stack.pop()!;
    maxDepth = Math.max(maxDepth, depth);
    const n = end - start;
    const b = box(start, end);
    if (n <= RT_MAX_LEAF_TRIANGLES) { writeNode(node, b, start, n); continue; }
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
      const binOf = (tri: number): number => Math.min(SAH_BINS - 1, Math.max(0, Math.floor((centroids[tri * 3 + axis]! - cMin[axis]!) * scale)));
      for (let i = start; i < end; i += 1) {
        const tri = order[i]!, bin = binOf(tri);
        binCount[bin] = binCount[bin]! + 1;
        for (let k = 0; k < 3; k += 1) {
          binBox[bin * 6 + k] = Math.min(binBox[bin * 6 + k]!, bounds[tri * 6 + k]!);
          binBox[bin * 6 + 3 + k] = Math.max(binBox[bin * 6 + 3 + k]!, bounds[tri * 6 + 3 + k]!);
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
          const tri = order[i]!;
          if (binOf(tri) < bestSplit) { order[i] = order[cursor]!; order[cursor] = tri; cursor += 1; }
        }
        if (cursor > start && cursor < end) mid = cursor;
      }
    }
    // Coincident centroids, a degenerate SAH, or a tree about to outgrow the shader stack: split at the median.
    if (mid < 0 || depth >= RT_STACK_SIZE - 4) {
      sortRangeByAxis(start, end, axis);
      mid = (start + end) >> 1;
    }
    const left = nodes.length / 8;
    writeNode(left, [0, 0, 0, 0, 0, 0], 0, 0);
    writeNode(left + 1, [0, 0, 0, 0, 0, 0], 0, 0);
    writeNode(node, b, left, 0);
    stack.push({ node: left + 1, start: mid, end, depth: depth + 1 }, { node: left, start, end: mid, depth: depth + 1 });
  }
  const triangles = new Float32Array(triangleCount * 9);
  for (let i = 0; i < triangleCount; i += 1) triangles.set(positions.subarray(order[i]! * 9, order[i]! * 9 + 9), i * 9);
  return { nodes: Float32Array.from(nodes), nodeCount: nodes.length / 8, triangles, triangleCount, depth: maxDepth };
}

/** Möller–Trumbore any-hit, t in (tMin, tMax). Both faces count (shadow casters are closed or two-sided). */
function hitTriangle(tri: Float32Array, o: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax: number): boolean {
  const v0x = tri[o]!, v0y = tri[o + 1]!, v0z = tri[o + 2]!;
  const e1x = tri[o + 3]! - v0x, e1y = tri[o + 4]! - v0y, e1z = tri[o + 5]! - v0z;
  const e2x = tri[o + 6]! - v0x, e2y = tri[o + 7]! - v0y, e2z = tri[o + 8]! - v0z;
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
  return t > 1e-6 && t < tMax;
}

/** Brute-force any-hit over a flat triangle list (reference for tests). */
export function bruteForceAnyHit(positions: Float32Array, triangleCount: number, origin: readonly number[], direction: readonly number[], tMax: number): boolean {
  for (let t = 0; t < triangleCount; t += 1) {
    if (hitTriangle(positions, t * 9, origin[0]!, origin[1]!, origin[2]!, direction[0]!, direction[1]!, direction[2]!, tMax)) return true;
  }
  return false;
}

/**
 * CPU mirror of the shader traversal: fixed `RT_STACK_SIZE` stack, slab test, any-hit. Kept in step with
 * `a3dTraceAnyHit` (GLSL) and `traceAnyHit` (WGSL) in `passes/ContactShadowPass.ts`.
 */
export function traceSunShadowBvh(bvh: SunShadowBvh, origin: readonly number[], direction: readonly number[], tMax: number): boolean {
  if (bvh.nodeCount === 0) return false;
  const [ox, oy, oz] = origin as [number, number, number];
  const [dx, dy, dz] = direction as [number, number, number];
  const ix = 1 / (Math.abs(dx) > 1e-12 ? dx : 1e-12), iy = 1 / (Math.abs(dy) > 1e-12 ? dy : 1e-12), iz = 1 / (Math.abs(dz) > 1e-12 ? dz : 1e-12);
  const stack = new Int32Array(RT_STACK_SIZE);
  let sp = 0;
  stack[sp++] = 0;
  const n = bvh.nodes;
  while (sp > 0) {
    const node = stack[--sp]!;
    const o = node * 8;
    const t1x = (n[o]! - ox) * ix, t2x = (n[o + 4]! - ox) * ix;
    const t1y = (n[o + 1]! - oy) * iy, t2y = (n[o + 5]! - oy) * iy;
    const t1z = (n[o + 2]! - oz) * iz, t2z = (n[o + 6]! - oz) * iz;
    const tNear = Math.max(Math.min(t1x, t2x), Math.min(t1y, t2y), Math.min(t1z, t2z), 0);
    const tFar = Math.min(Math.max(t1x, t2x), Math.max(t1y, t2y), Math.max(t1z, t2z), tMax);
    if (tNear > tFar) continue;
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
  /** rgba32f, 2 texels per node. */
  readonly nodeData: Float32Array;
  readonly nodeHeight: number;
  /** rgba32f, 3 texels per triangle (v0, e1, e2). */
  readonly triangleData: Float32Array;
  readonly triangleHeight: number;
}

/** Packs a BVH into the texel layout described at the top of this module. */
export function packSunShadowBvh(bvh: SunShadowBvh): PackedSunShadowBvh {
  const nodeTexels = Math.max(1, bvh.nodeCount * 2);
  const nodeHeight = Math.ceil(nodeTexels / RT_TEXTURE_WIDTH);
  const nodeData = new Float32Array(RT_TEXTURE_WIDTH * nodeHeight * 4);
  nodeData.set(bvh.nodes);
  const triTexels = Math.max(1, bvh.triangleCount * 3);
  const triangleHeight = Math.ceil(triTexels / RT_TEXTURE_WIDTH);
  const triangleData = new Float32Array(RT_TEXTURE_WIDTH * triangleHeight * 4);
  for (let t = 0; t < bvh.triangleCount; t += 1) {
    const s = t * 9, d = t * 12;
    const v0x = bvh.triangles[s]!, v0y = bvh.triangles[s + 1]!, v0z = bvh.triangles[s + 2]!;
    triangleData[d] = v0x; triangleData[d + 1] = v0y; triangleData[d + 2] = v0z;
    triangleData[d + 4] = bvh.triangles[s + 3]! - v0x; triangleData[d + 5] = bvh.triangles[s + 4]! - v0y; triangleData[d + 6] = bvh.triangles[s + 5]! - v0z;
    triangleData[d + 8] = bvh.triangles[s + 6]! - v0x; triangleData[d + 9] = bvh.triangles[s + 7]! - v0y; triangleData[d + 10] = bvh.triangles[s + 8]! - v0z;
  }
  return { nodeData, nodeHeight, triangleData, triangleHeight };
}

/** Inverse of `packSunShadowBvh` for the node array (tests and diagnostics). */
export function unpackSunShadowBvhNodes(packed: PackedSunShadowBvh, nodeCount: number): Float32Array {
  return packed.nodeData.slice(0, nodeCount * 8);
}

export interface SunShadowScene {
  readonly nodes: Texture;
  readonly triangles: Texture;
  readonly nodeCount: number;
  readonly triangleCount: number;
  readonly depth: number;
  readonly excluded: readonly RayTracedExclusion[];
  /** True when this frame rebuilt the tree (false: reused the cached textures). */
  readonly rebuilt: boolean;
}

interface CacheEntry { key: string; scene: SunShadowScene }
const sceneCache = new WeakMap<object, CacheEntry>();

function dataTexture(data: Float32Array, height: number, label: string): Texture {
  return new Texture({
    width: RT_TEXTURE_WIDTH, height, format: "rgba32f", colorSpace: "linear", colorRole: "data", label,
    mipLevels: [{ width: RT_TEXTURE_WIDTH, height, data }]
  });
}

/**
 * The BVH textures for this frame's casters on `device`: reuses the cached textures when the change key (caster set,
 * matrices, buffer revisions, triangle budget) is unchanged, otherwise rebuilds and disposes the previous textures.
 */
export function sunShadowSceneFor(device: object, items: readonly RenderItem[], maxTriangles: number): SunShadowScene {
  const collected = collectTraceTriangles(items, maxTriangles);
  const key = `${maxTriangles}#${collected.key}`;
  const cached = sceneCache.get(device);
  if (cached && cached.key === key && !cached.scene.nodes.disposed && !cached.scene.triangles.disposed) {
    return cached.scene.rebuilt ? { ...cached.scene, rebuilt: false } : cached.scene;
  }
  const bvh = buildSunShadowBvh(collected.positions, collected.triangleCount);
  const packed = packSunShadowBvh(bvh);
  const scene: SunShadowScene = {
    nodes: dataTexture(packed.nodeData, packed.nodeHeight, "a3d.prd02.rtShadowNodes"),
    triangles: dataTexture(packed.triangleData, packed.triangleHeight, "a3d.prd02.rtShadowTriangles"),
    nodeCount: bvh.nodeCount,
    triangleCount: bvh.triangleCount,
    depth: bvh.depth,
    excluded: collected.excluded,
    rebuilt: true
  };
  if (cached) {
    cached.scene.nodes.dispose();
    cached.scene.triangles.dispose();
  }
  sceneCache.set(device, { key, scene });
  return scene;
}

/** Releases the cached BVH textures of `device` (device loss, contributor disposal). */
export function releaseSunShadowScene(device: object): void {
  const cached = sceneCache.get(device);
  if (!cached) return;
  sceneCache.delete(device);
  cached.scene.nodes.dispose();
  cached.scene.triangles.dispose();
}

/** Rays per mask pixel: the authored `samples`, else low 1, medium 1, high 2, ultra 4. Clamped to [1, 8]. */
export function rayTracedSampleCount(config: Pick<RayTracedSunShadowConfig, "samples">, tier: "low" | "medium" | "high" | "ultra" | null): number {
  if (config.samples !== undefined) return Math.max(1, Math.min(8, Math.round(config.samples)));
  return tier === "ultra" ? 4 : tier === "high" ? 2 : 1;
}

const activeDevices = new WeakMap<object, boolean>();

/** Recorded by the contact-shadow contributor after each shading-phase attempt. */
export function recordRayTracedSunShadows(device: object, publishedWithReplace: boolean): void {
  activeDevices.set(device, publishedWithReplace);
}

/**
 * True when the last frame on `device` published a traced sun-visibility mask whose config had
 * `replaceShadowMap: true`. The shadow bridge reads it to skip the sun's shadow map; any frame that does not publish a
 * traced mask (degraded, failed, node removed) sets it back to false, so the map returns on the next frame.
 */
export function rayTracedSunShadowsActive(device: RenderDevice): boolean {
  return activeDevices.get(device) === true;
}

const warned = new Set<string>();
/** One console warning per distinct exclusion set. */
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
