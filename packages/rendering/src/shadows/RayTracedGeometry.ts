/**
 * Ray-traced sun shadows (`shadows.rayTraced`): CPU-side caster geometry for the BVH.
 *
 * - `readCasterMesh` decodes a caster's local-space positions, its alpha-test UV set and its triangle corners from the
 *   CPU bytes the engine keeps for every owned vertex stream. A borrowed WebGL vertex stream (`BorrowedWebGLVertexStream`:
 *   the caller owns the GL buffer and the engine keeps no CPU copy) is read back from the GPU with `device.readBuffer`
 *   (`getBufferSubData`) once, then again every `RT_BORROWED_REFRESH_FRAMES` frames because the caller writes it without
 *   telling the engine. A device without synchronous buffer readback gets an oriented box proxy built from the stream's
 *   mandatory `bounds` (12 triangles), so a borrowed caster always casts.
 * - `decimateMesh` is vertex-clustering LOD: vertices snap to a grid, every cluster keeps one original vertex (its
 *   representative), and triangles whose corners collapse are dropped. The grid is the finest one (binary search) that
 *   meets the triangle target, so a scene over `maxTriangles` loses detail instead of casters.
 * - `deformMesh` skins and morphs the vertices a proxy uses (morph deltas first, then linear blend skinning with the
 *   same palette, influences and `weightSum > 0.0001` rule as the depth programs), on the CPU so WebGL2 and WebGPU trace
 *   identical geometry.
 */

import type { RenderItem } from "../contracts/renderItem";
import type { VertexBuffer } from "../VertexBuffer";
import { vertexAttributeComponentBytes, type VertexAttribute, type VertexAttributeSemantic } from "../VertexFormat";

/** A borrowed (GPU-only) vertex stream is read back at most once per this many frames. */
export const RT_BORROWED_REFRESH_FRAMES = 30;

/** Local-space triangle mesh of one caster draw (positions before `geometryMatrix`). */
export interface CasterMesh {
  /** xyz per vertex. */
  readonly positions: Float64Array;
  readonly vertexCount: number;
  /** uv per vertex for the alpha-test UV set, or null when no alpha map is sampled. */
  readonly uvs: Float32Array | null;
  /** Three vertex indices per triangle (after the draw range). */
  readonly indices: Uint32Array;
  readonly triangleCount: number;
  /** "cpu": owned CPU bytes; "readback": a borrowed stream read from the GPU; "bounds-proxy": a box from its bounds. */
  readonly source: "cpu" | "readback" | "bounds-proxy";
  /** Changes when the decoded content changes (cache key part). */
  readonly revision: string;
}

function halfToFloat(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

function readScalar(view: DataView, offset: number, attribute: VertexAttribute): number {
  switch (attribute.type) {
    case "float32": return view.getFloat32(offset, true);
    case "float16": return halfToFloat(view.getUint16(offset, true));
    case "int8": { const v = view.getInt8(offset); return attribute.normalized ? Math.max(v / 127, -1) : v; }
    case "uint8": { const v = view.getUint8(offset); return attribute.normalized ? v / 255 : v; }
    case "int16": { const v = view.getInt16(offset, true); return attribute.normalized ? Math.max(v / 32767, -1) : v; }
    case "uint16": { const v = view.getUint16(offset, true); return attribute.normalized ? v / 65535 : v; }
    case "int32": { const v = view.getInt32(offset, true); return attribute.normalized ? Math.max(v / 2147483647, -1) : v; }
    case "uint32": { const v = view.getUint32(offset, true); return attribute.normalized ? v / 4294967295 : v; }
  }
}

/** Decodes `components` values per vertex of `attribute` from a stream's bytes (missing components read 0). */
export function decodeVertexAttribute(bytes: ArrayBufferLike | Uint8Array, stride: number, attribute: VertexAttribute, vertexCount: number, components: number): Float64Array {
  const view = bytes instanceof Uint8Array ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new DataView(bytes);
  const out = new Float64Array(vertexCount * components);
  const size = vertexAttributeComponentBytes(attribute.type);
  const count = Math.min(components, attribute.components);
  for (let v = 0; v < vertexCount; v += 1) {
    const base = v * stride + attribute.offset;
    if (base + size * count > view.byteLength) break;
    for (let c = 0; c < count; c += 1) out[v * components + c] = readScalar(view, base + c * size, attribute);
  }
  return out;
}

interface DeviceReadback {
  readonly readBuffer?: (buffer: never, byteOffset?: number, byteLength?: number) => Uint8Array;
}

interface StreamBytes { readonly bytes: Uint8Array | ArrayBufferLike; readonly revision: string; readonly source: "cpu" | "readback" }

const readbacks = new WeakMap<VertexBuffer, { frame: number; bytes: Uint8Array; hash: number; generation: number }>();

function hashBytes(bytes: Uint8Array): number {
  let h = 0x811c9dc5;
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2);
  for (let i = 0; i < words.length; i += 1) h = Math.imul(h ^ words[i]!, 0x01000193);
  for (let i = words.length * 4; i < bytes.byteLength; i += 1) h = Math.imul(h ^ bytes[i]!, 0x01000193);
  return h >>> 0;
}

/** CPU bytes of a vertex stream, reading a borrowed stream back from the GPU (throttled). Null: no bytes available. */
function streamBytes(buffer: VertexBuffer, device: object, frameIndex: number): StreamBytes | null {
  if (buffer.ownership !== "borrowed") return { bytes: buffer.data, revision: `c${buffer.revision}`, source: "cpu" };
  const reader = (device as DeviceReadback).readBuffer;
  const gpu = buffer.uploadedBuffer;
  if (typeof reader !== "function" || !gpu) return null;
  const cached = readbacks.get(buffer);
  if (cached && frameIndex - cached.frame < RT_BORROWED_REFRESH_FRAMES && frameIndex >= cached.frame) {
    return { bytes: cached.bytes, revision: `r${cached.generation}`, source: "readback" };
  }
  let bytes: Uint8Array;
  try { bytes = reader.call(device, gpu as never, 0, buffer.byteLength); }
  catch { return cached ? { bytes: cached.bytes, revision: `r${cached.generation}`, source: "readback" } : null; }
  const hash = hashBytes(bytes);
  const generation = cached && cached.hash === hash ? cached.generation : (cached?.generation ?? 0) + 1;
  readbacks.set(buffer, { frame: frameIndex, bytes, hash, generation });
  return { bytes, revision: `r${generation}`, source: "readback" };
}

function streamStride(buffer: VertexBuffer, attribute: VertexAttribute): number {
  return buffer.format.streams.find((stream) => stream.slot === attribute.bufferSlot)?.stride ?? buffer.format.stride;
}

/** Decodes a semantic of the caster geometry, or null when it is absent or unreadable. */
export function readCasterAttribute(item: RenderItem, semantic: VertexAttributeSemantic, components: number, device: object, frameIndex: number): { values: Float64Array; revision: string; source: "cpu" | "readback" } | null {
  const geometry = item.geometry;
  const format = geometry.vertexBuffer.format;
  if (!format.hasAttribute(semantic)) return null;
  const attribute = format.getAttribute(semantic);
  const buffer = geometry.getAttributeBuffer(semantic);
  const bytes = streamBytes(buffer, device, frameIndex);
  if (!bytes) return null;
  return { values: decodeVertexAttribute(bytes.bytes, streamStride(buffer, attribute), attribute, buffer.vertexCount, components), revision: bytes.revision, source: bytes.source };
}

function boxProxy(bounds: { readonly min: readonly number[]; readonly max: readonly number[] }): CasterMesh {
  const [x0, y0, z0] = bounds.min as [number, number, number];
  const [x1, y1, z1] = bounds.max as [number, number, number];
  const positions = new Float64Array([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]);
  const indices = new Uint32Array([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 3, 2, 6, 3, 6, 7, 0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2]);
  return { positions, vertexCount: 8, uvs: null, indices, triangleCount: 12, source: "bounds-proxy", revision: `b${bounds.min.join(",")}|${bounds.max.join(",")}` };
}

/**
 * The caster's local mesh. `uvSet` selects the alpha-test UVs (null: none). Null result: the geometry has no positions
 * or is not a triangle list (points and screen-space lines have no world-space surface).
 */
export function readCasterMesh(item: RenderItem, uvSet: 0 | 1 | null, device: object, frameIndex: number): CasterMesh | null {
  const geometry = item.geometry;
  const format = geometry.vertexBuffer.format;
  if (geometry.topology !== "triangles" || !format.hasAttribute("position") || format.hasAttribute("lineStart")) return null;
  const positions = readCasterAttribute(item, "position", 3, device, frameIndex);
  const positionBuffer = geometry.getAttributeBuffer("position");
  if (!positions) {
    const bounds = positionBuffer.borrowedBounds ?? geometry.bounds;
    return bounds ? boxProxy(bounds) : null;
  }
  const vertexCount = positionBuffer.vertexCount;
  const uvSemantic = uvSet === 1 ? "uv1" : "uv";
  const uvRead = uvSet === null ? null : readCasterAttribute(item, uvSemantic, 2, device, frameIndex);
  const index = geometry.indexBuffer;
  const range = item.drawRange;
  const elementCount = index ? index.count : vertexCount;
  const first = range ? Math.max(0, Math.min(elementCount, range.start)) : 0;
  const count = range ? Math.max(0, Math.min(elementCount - first, range.count)) : elementCount - first;
  const triangleCount = Math.floor(count / 3);
  const indices = new Uint32Array(triangleCount * 3);
  for (let i = 0; i < triangleCount * 3; i += 1) {
    const v = index ? index.data[first + i]! : first + i;
    indices[i] = v < vertexCount ? v : 0;
  }
  return {
    positions: positions.values,
    vertexCount,
    uvs: uvRead ? Float32Array.from(uvRead.values) : null,
    indices,
    triangleCount,
    source: positions.source,
    revision: `${positions.revision}:${index ? `i${index.revision}` : "-"}:${first}:${count}:${uvRead ? uvRead.revision : "-"}`
  };
}

/**
 * Content key of `readCasterMesh(item, uvSet, ...)` without decoding: buffer revisions, draw range and UV set. A
 * borrowed stream contributes its readback generation (which reads it back when the refresh interval has passed).
 */
export function casterMeshRevision(item: RenderItem, uvSet: 0 | 1 | null, device: object, frameIndex: number): string {
  const geometry = item.geometry;
  const format = geometry.vertexBuffer.format;
  const part = (semantic: VertexAttributeSemantic): string => {
    if (!format.hasAttribute(semantic)) return "-";
    const buffer = geometry.getAttributeBuffer(semantic);
    if (buffer.ownership !== "borrowed") return `c${buffer.revision}`;
    return streamBytes(buffer, device, frameIndex)?.revision ?? `b${JSON.stringify(buffer.borrowedBounds ?? null)}`;
  };
  const index = geometry.indexBuffer;
  const range = item.drawRange;
  return `${part("position")}:${uvSet === null ? "-" : part(uvSet === 1 ? "uv1" : "uv")}:${index ? `i${index.revision}` : "-"}:${range ? `${range.start}+${range.count}` : "all"}:${uvSet ?? "-"}`;
}

/** Result of `decimateMesh`: triangles over the original vertex indices (cluster representatives). */
export interface DecimatedMesh {
  readonly indices: Uint32Array;
  readonly triangleCount: number;
  /** Grid cells per axis of the chosen clustering, 0 when the mesh was already under the target. */
  readonly grid: number;
}

function clusterTriangles(mesh: Pick<CasterMesh, "positions" | "vertexCount" | "indices" | "triangleCount">, grid: number, min: number[], extent: number[]): Uint32Array {
  const representative = new Map<number, number>();
  const map = new Uint32Array(mesh.vertexCount);
  for (let v = 0; v < mesh.vertexCount; v += 1) {
    const cell = [0, 1, 2].map((k) => extent[k]! > 0 ? Math.min(grid - 1, Math.floor((mesh.positions[v * 3 + k]! - min[k]!) / extent[k]! * grid)) : 0);
    const key = (cell[0]! * grid + cell[1]!) * grid + cell[2]!;
    let rep = representative.get(key);
    if (rep === undefined) { rep = v; representative.set(key, v); }
    map[v] = rep;
  }
  const seen = new Set<string>();
  const out: number[] = [];
  for (let t = 0; t < mesh.triangleCount; t += 1) {
    const a = map[mesh.indices[t * 3]!]!, b = map[mesh.indices[t * 3 + 1]!]!, c = map[mesh.indices[t * 3 + 2]!]!;
    if (a === b || b === c || a === c) continue;
    const sorted = [a, b, c].sort((x, y) => x - y).join(",");
    if (seen.has(sorted)) continue;
    seen.add(sorted);
    out.push(a, b, c);
  }
  return Uint32Array.from(out);
}

/**
 * Vertex-clustering LOD to at most `target` triangles (the finest grid, by binary search over 1..1024 cells per axis,
 * whose clustered mesh fits). Returns the input triangles unchanged when they already fit.
 */
export function decimateMesh(mesh: Pick<CasterMesh, "positions" | "vertexCount" | "indices" | "triangleCount">, target: number): DecimatedMesh {
  if (mesh.triangleCount <= target) return { indices: mesh.indices, triangleCount: mesh.triangleCount, grid: 0 };
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < mesh.vertexCount; v += 1) for (let k = 0; k < 3; k += 1) {
    const p = mesh.positions[v * 3 + k]!;
    if (p < min[k]!) min[k] = p;
    if (p > max[k]!) max[k] = p;
  }
  const extent = [max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!].map((e) => e * (1 + 1e-6));
  let lo = 1, hi = 1024;
  let best: Uint32Array = new Uint32Array(0), bestGrid = 1;
  while (lo <= hi) {
    const grid = (lo + hi) >> 1;
    const indices = clusterTriangles(mesh, grid, min, extent);
    if (indices.length / 3 <= target) { best = indices; bestGrid = grid; lo = grid + 1; }
    else hi = grid - 1;
  }
  return { indices: best, triangleCount: best.length / 3, grid: bestGrid };
}

/** Per-caster deformation inputs (skin palette and morph weights). */
export interface DeformInputs {
  readonly joints: Float64Array | null;
  readonly weights: Float64Array | null;
  readonly joints1: Float64Array | null;
  readonly weights1: Float64Array | null;
}

/** Joint / weight streams of a skinned caster, or null when the item is not skinned. Throws when they are missing. */
export function readDeformInputs(item: RenderItem, device: object, frameIndex: number): DeformInputs | null {
  if (!item.skinning) return null;
  const joints = readCasterAttribute(item, "joints", 4, device, frameIndex);
  const weights = readCasterAttribute(item, "weights", 4, device, frameIndex);
  if (!joints || !weights) throw new Error("skinned caster has no readable joints / weights");
  const eight = item.skinning.extraInfluences === true;
  return {
    joints: joints.values, weights: weights.values,
    joints1: eight ? readCasterAttribute(item, "joints1", 4, device, frameIndex)?.values ?? null : null,
    weights1: eight ? readCasterAttribute(item, "weights1", 4, device, frameIndex)?.values ?? null : null
  };
}

/**
 * Deformed local positions of the vertices in `used` (other entries of `out` are left as they are): morph deltas
 * weighted by `item.morphWeights`, then linear blend skinning by `item.skinning.matrices` (column-major, jointCount
 * matrices) when the vertex's weights sum above 0.0001. Joint indices past the palette clamp to the last joint.
 */
export function deformMesh(mesh: Pick<CasterMesh, "positions">, item: RenderItem, inputs: DeformInputs | null, used: Uint32Array, out: Float64Array): void {
  const targets = item.morphTargets, morphWeights = item.morphWeights;
  const palette = item.skinning?.matrices;
  const jointCount = item.skinning?.jointCount ?? 0;
  for (let u = 0; u < used.length; u += 1) {
    const v = used[u]!;
    let x = mesh.positions[v * 3]!, y = mesh.positions[v * 3 + 1]!, z = mesh.positions[v * 3 + 2]!;
    if (targets && morphWeights) {
      for (let t = 0; t < targets.length; t += 1) {
        const w = morphWeights[t] ?? 0;
        const delta = w !== 0 ? targets[t]!.positions?.[v] : undefined;
        if (!delta) continue;
        x += delta[0] * w; y += delta[1] * w; z += delta[2] * w;
      }
    }
    if (palette && inputs?.joints && inputs.weights && jointCount > 0) {
      let sx = 0, sy = 0, sz = 0, weightSum = 0;
      const sets: [Float64Array, Float64Array][] = [[inputs.joints, inputs.weights]];
      if (inputs.joints1 && inputs.weights1) sets.push([inputs.joints1, inputs.weights1]);
      for (const [joints, weights] of sets) {
        for (let k = 0; k < 4; k += 1) {
          const w = weights[v * 4 + k]!;
          weightSum += w;
          if (w === 0) continue;
          const j = Math.min(jointCount - 1, Math.max(0, Math.round(joints[v * 4 + k]!))) * 16;
          sx += w * (palette[j]! * x + palette[j + 4]! * y + palette[j + 8]! * z + palette[j + 12]!);
          sy += w * (palette[j + 1]! * x + palette[j + 5]! * y + palette[j + 9]! * z + palette[j + 13]!);
          sz += w * (palette[j + 2]! * x + palette[j + 6]! * y + palette[j + 10]! * z + palette[j + 14]!);
        }
      }
      if (weightSum > 0.0001) { x = sx; y = sy; z = sz; }
    }
    out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z;
  }
}

/** FNV-1a over the float bits of the deformation inputs that change per frame (palette, morph weights). */
export function deformStateHash(item: RenderItem): number {
  let h = 0x811c9dc5;
  const mix = (values: ArrayLike<number> | undefined): void => {
    if (!values) { h = Math.imul(h ^ 0x9e3779b9, 0x01000193); return; }
    const f = new Float32Array(1), u = new Uint32Array(f.buffer);
    for (let i = 0; i < values.length; i += 1) { f[0] = values[i]!; h = Math.imul(h ^ u[0]!, 0x01000193); }
  };
  mix(item.skinning?.matrices);
  mix(item.morphWeights);
  return h >>> 0;
}
