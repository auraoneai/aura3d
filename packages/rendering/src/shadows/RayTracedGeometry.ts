/**
 * Ray-traced sun shadows (`shadows.rayTraced`): CPU-side caster geometry for the BVH.
 *
 * - `readCasterMesh` decodes a caster's local-space positions, alpha-test UV set, vertex colour alpha, normals and
 *   triangle corners from the CPU bytes the engine keeps for every owned vertex stream. The only vertex streams without
 *   a CPU copy are borrowed WebGL buffers (`BorrowedWebGLVertexStream`, which `VertexBuffer` accepts on a WebGL2 device
 *   only); they are read back synchronously with `readBuffer` every traced frame (see `streamBytes`), so the traced
 *   geometry is the caller's current geometry from the first frame on.
 * - `decimateMesh` is the BVH LOD: vertex clustering (vertices snap to a grid, every cluster keeps one original vertex,
 *   collapsed triangles are dropped) at the finest grid that meets the target, and below that the convex hull of the
 *   mesh's extreme points (`convexHullCorners`, at most 48 triangles), so a mesh always keeps a proxy of its silhouette.
 * - `deformMesh` skins and morphs the vertices a proxy uses (morph deltas first, then linear blend skinning with the
 *   same palette, influences and `weightSum > 0.0001` rule as the depth programs), on the CPU so WebGL2 and WebGPU trace
 *   identical geometry.
 */

import type { RenderItem } from "../contracts/renderItem";
import type { VertexBuffer } from "../VertexBuffer";
import { vertexAttributeComponentBytes, type VertexAttribute, type VertexAttributeSemantic } from "../VertexFormat";

/** Local-space triangle mesh of one caster draw (positions before `geometryMatrix`). */
export interface CasterMesh {
  /** xyz per vertex. */
  readonly positions: Float64Array;
  readonly vertexCount: number;
  /** uv per vertex for the alpha-test UV set, or null when no alpha map is sampled. */
  readonly uvs: Float32Array | null;
  /** Vertex colour alpha per vertex, or null. */
  readonly alphas?: Float32Array | null;
  /** Normal per vertex (xyz), or null. */
  readonly normals?: Float32Array | null;
  /** Three vertex indices per triangle (after the draw range). */
  readonly indices: Uint32Array;
  readonly triangleCount: number;
  /** "cpu": owned CPU bytes; "readback": a borrowed stream read back from the GPU. */
  readonly source: "cpu" | "readback";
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

/**
 * CPU bytes of a vertex stream. An owned stream is its own CPU copy. A borrowed stream (`BorrowedWebGLVertexStream`,
 * WebGL2 only: `VertexBuffer` refuses to borrow on any other device) is read back with the WebGL2 device's synchronous
 * `readBuffer` (`getBufferSubData`) once per traced frame, so the first traced frame and every later one see the
 * caller's current bytes; an unchanged readback (same hash) keeps the previous revision so nothing is rebuilt. Null only
 * when no bytes have ever been read: the device has no buffer readback or the context is lost.
 */
function streamBytes(buffer: VertexBuffer, device: object, frameIndex: number): StreamBytes | null {
  if (buffer.ownership !== "borrowed") return { bytes: buffer.data, revision: `c${buffer.revision}`, source: "cpu" };
  const cached = readbacks.get(buffer);
  if (cached && cached.frame === frameIndex) return { bytes: cached.bytes, revision: `r${cached.generation}`, source: "readback" };
  const reader = (device as DeviceReadback).readBuffer;
  const gpu = buffer.uploadedBuffer;
  let bytes: Uint8Array | null = null;
  if (typeof reader === "function" && gpu) {
    try { bytes = reader.call(device, gpu as never, 0, buffer.byteLength); } catch { bytes = null; }
  }
  if (!bytes) return cached ? { bytes: cached.bytes, revision: `r${cached.generation}`, source: "readback" } : null;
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

/** True when the forward programs multiply a per-vertex colour alpha (a four-component `color` stream). */
export function casterVertexAlpha(item: RenderItem): boolean {
  const color = item.geometry.vertexBuffer.format.attributes.find((attribute) => attribute.semantic === "color");
  return color !== undefined && color.components === 4 && !color.integer;
}

/** What `readCasterMesh` decodes besides positions. */
export interface CasterMeshOptions {
  /** Alpha-test UV set, or null. */
  readonly uvSet: 0 | 1 | null;
  /** Decode the vertex colour alpha. */
  readonly vertexAlpha?: boolean;
  /** Decode vertex normals (environment-mapped base-colour UVs need them). */
  readonly normals?: boolean;
}

/**
 * The caster's local mesh. Null: the geometry is not a triangle list (points, lines and sprites go through
 * `RayTracedPrimitives.ts`), has no positions, or a borrowed stream could never be read (see `streamBytes`).
 */
export function readCasterMesh(item: RenderItem, options: CasterMeshOptions | 0 | 1 | null, device: object, frameIndex: number): CasterMesh | null {
  const opts: CasterMeshOptions = typeof options === "object" && options !== null ? options : { uvSet: options };
  const geometry = item.geometry;
  const format = geometry.vertexBuffer.format;
  if (geometry.topology !== "triangles" || !format.hasAttribute("position") || format.hasAttribute("lineStart")) return null;
  const positions = readCasterAttribute(item, "position", 3, device, frameIndex);
  if (!positions) return null;
  const positionBuffer = geometry.getAttributeBuffer("position");
  const vertexCount = positionBuffer.vertexCount;
  const uvRead = opts.uvSet === null ? null : readCasterAttribute(item, opts.uvSet === 1 ? "uv1" : "uv", 2, device, frameIndex);
  const colorRead = opts.vertexAlpha ? readCasterAttribute(item, "color", 4, device, frameIndex) : null;
  const normalRead = opts.normals ? readCasterAttribute(item, "normal", 3, device, frameIndex) : null;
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
  let alphas: Float32Array | null = null;
  if (colorRead) {
    alphas = new Float32Array(vertexCount);
    for (let v = 0; v < vertexCount; v += 1) alphas[v] = colorRead.values[v * 4 + 3]!;
  }
  return {
    positions: positions.values,
    vertexCount,
    uvs: uvRead ? Float32Array.from(uvRead.values) : null,
    alphas,
    normals: normalRead ? Float32Array.from(normalRead.values) : null,
    indices,
    triangleCount,
    source: positions.source,
    revision: `${positions.revision}:${index ? `i${index.revision}` : "-"}:${first}:${count}:${uvRead ? uvRead.revision : "-"}:${colorRead ? colorRead.revision : "-"}:${normalRead ? normalRead.revision : "-"}`
  };
}

/**
 * Content key of `readCasterMesh(item, options, ...)` without decoding: buffer revisions, draw range and what is
 * decoded. A borrowed stream contributes its readback generation (read back once per traced frame).
 */
export function casterMeshRevision(item: RenderItem, options: CasterMeshOptions | 0 | 1 | null, device: object, frameIndex: number): string {
  const opts: CasterMeshOptions = typeof options === "object" && options !== null ? options : { uvSet: options };
  const geometry = item.geometry;
  const format = geometry.vertexBuffer.format;
  const part = (semantic: VertexAttributeSemantic): string => {
    if (!format.hasAttribute(semantic)) return "-";
    const buffer = geometry.getAttributeBuffer(semantic);
    if (buffer.ownership !== "borrowed") return `c${buffer.revision}`;
    return streamBytes(buffer, device, frameIndex)?.revision ?? "unreadable";
  };
  const index = geometry.indexBuffer;
  const range = item.drawRange;
  return `${part("position")}:${opts.uvSet === null ? "-" : part(opts.uvSet === 1 ? "uv1" : "uv")}:${opts.vertexAlpha ? part("color") : "-"}:${opts.normals ? part("normal") : "-"}:`
    + `${index ? `i${index.revision}` : "-"}:${range ? `${range.start}+${range.count}` : "all"}:${opts.uvSet ?? "-"}`;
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
  let best: Uint32Array | null = null, bestGrid = 1;
  while (lo <= hi) {
    const grid = (lo + hi) >> 1;
    const indices = clusterTriangles(mesh, grid, min, extent);
    if (indices.length / 3 <= target) { best = indices; bestGrid = grid; lo = grid + 1; }
    else hi = grid - 1;
  }
  // Clustering collapses a mesh to nothing at coarse grids; below its useful range the LOD is the convex hull.
  const hull = convexHullCorners(mesh);
  if (!best || best.length === 0 || (hull.length / 3 <= target && best.length < hull.length)) {
    return { indices: hull, triangleCount: hull.length / 3, grid: -1 };
  }
  return { indices: best, triangleCount: best.length / 3, grid: bestGrid };
}

/** Directions whose extreme vertices seed the hull: the 26 cube-lattice directions. */
const HULL_DIRECTIONS: readonly (readonly [number, number, number])[] = (() => {
  const out: [number, number, number][] = [];
  for (let x = -1; x <= 1; x += 1) for (let y = -1; y <= 1; y += 1) for (let z = -1; z <= 1; z += 1) {
    if (x === 0 && y === 0 && z === 0) continue;
    const l = Math.hypot(x, y, z);
    out.push([x / l, y / l, z / l]);
  }
  return out;
})();

/** Smallest LOD: triangles of the convex hull of the mesh's extreme vertices along 26 directions (at most 48). */
export const RT_HULL_MAX_TRIANGLES = 48;

/**
 * Convex hull of the vertices that are extreme along `HULL_DIRECTIONS` (incremental hull over at most 26 points),
 * as triangle corners over the mesh's own vertex indices, outward winding. It encloses the mesh's silhouette from every
 * direction tightly (26-DOP corners), so the coarsest LOD shadow keeps the mesh's outline rather than a box. A flat
 * mesh (all points coplanar) returns its convex polygon fanned, both windings.
 */
export function convexHullCorners(mesh: Pick<CasterMesh, "positions" | "vertexCount" | "indices" | "triangleCount">): Uint32Array {
  const used = new Set<number>();
  for (let i = 0; i < mesh.triangleCount * 3; i += 1) used.add(mesh.indices[i]!);
  const candidates = [...used];
  const p = (v: number): [number, number, number] => [mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!];
  const picks: number[] = [];
  for (const d of HULL_DIRECTIONS) {
    let best = -1, bestDot = -Infinity;
    for (const v of candidates) {
      const q = p(v);
      const dot = q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
      if (dot > bestDot) { bestDot = dot; best = v; }
    }
    if (best >= 0 && !picks.some((v) => { const a = p(v), b = p(best); return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]; })) picks.push(best);
  }
  if (picks.length < 3) return mesh.indices.slice(0, Math.min(mesh.indices.length, 3));
  const P = picks.map(p);
  const sub = (a: number[], b: number[]) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
  const cross = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  let scale = 0;
  for (const q of P) scale = Math.max(scale, Math.abs(q[0]), Math.abs(q[1]), Math.abs(q[2]));
  const eps = Math.max(1e-12, scale * 1e-9);
  // Initial tetrahedron.
  let i1 = 1;
  for (let i = 1; i < P.length; i += 1) if (Math.hypot(...sub(P[i]!, P[0]!)) > Math.hypot(...sub(P[i1]!, P[0]!))) i1 = i;
  let i2 = -1, area = 0;
  for (let i = 0; i < P.length; i += 1) {
    const a = Math.hypot(...cross(sub(P[i1]!, P[0]!), sub(P[i]!, P[0]!)));
    if (a > area) { area = a; i2 = i; }
  }
  const fan = (order: number[]): Uint32Array => {
    const out: number[] = [];
    for (let i = 1; i + 1 < order.length; i += 1) out.push(picks[order[0]!]!, picks[order[i]!]!, picks[order[i + 1]!]!, picks[order[0]!]!, picks[order[i + 1]!]!, picks[order[i]!]!);
    return Uint32Array.from(out);
  };
  if (i2 < 0 || area <= eps) return fan([0, i1]);
  const n0 = cross(sub(P[i1]!, P[0]!), sub(P[i2]!, P[0]!));
  let i3 = -1, vol = 0;
  for (let i = 0; i < P.length; i += 1) {
    const v = Math.abs(dot(n0, sub(P[i]!, P[0]!)));
    if (v > vol) { vol = v; i3 = i; }
  }
  if (i3 < 0 || vol <= eps * Math.hypot(...n0)) {
    // Coplanar: convex polygon by angle around the centroid in the plane.
    const c = P.reduce((acc, q) => [acc[0]! + q[0] / P.length, acc[1]! + q[1] / P.length, acc[2]! + q[2] / P.length], [0, 0, 0]);
    const u = sub(P[i1]!, P[0]!), w = cross(n0, u);
    const order = P.map((q, i) => ({ i, a: Math.atan2(dot(sub(q, c), w), dot(sub(q, c), u)) })).sort((a, b) => a.a - b.a).map((e) => e.i);
    return fan(order);
  }
  type Face = { a: number; b: number; c: number; n: number[]; d: number };
  const make = (a: number, b: number, c: number): Face => { const n = cross(sub(P[b]!, P[a]!), sub(P[c]!, P[a]!)); return { a, b, c, n, d: dot(n, P[a]!) }; };
  const centroid = [0, 1, 2].map((k) => (P[0]![k]! + P[i1]![k]! + P[i2]![k]! + P[i3]![k]!) / 4);
  let faces: Face[] = [];
  for (const [a, b, c] of [[0, i1, i2], [0, i2, i3], [0, i3, i1], [i1, i3, i2]] as const) {
    let f = make(a, b, c);
    if (dot(f.n, centroid) - f.d > 0) f = make(a, c, b);
    faces.push(f);
  }
  for (let i = 0; i < P.length; i += 1) {
    if (i === 0 || i === i1 || i === i2 || i === i3) continue;
    const visible = faces.filter((f) => dot(f.n, P[i]!) - f.d > eps * Math.hypot(...f.n));
    if (visible.length === 0) continue;
    const edges = new Map<string, [number, number]>();
    for (const f of visible) for (const [x, y] of [[f.a, f.b], [f.b, f.c], [f.c, f.a]] as const) {
      const reverse = `${y},${x}`;
      if (edges.has(reverse)) edges.delete(reverse); else edges.set(`${x},${y}`, [x, y]);
    }
    faces = faces.filter((f) => !visible.includes(f));
    for (const [x, y] of edges.values()) faces.push(make(x, y, i));
  }
  const out: number[] = [];
  for (const f of faces) out.push(picks[f.a]!, picks[f.b]!, picks[f.c]!);
  return Uint32Array.from(out);
}

/** Per-caster deformation inputs (skin palette and morph weights). */
export interface DeformInputs {
  readonly joints: Float64Array | null;
  readonly weights: Float64Array | null;
  readonly joints1: Float64Array | null;
  readonly weights1: Float64Array | null;
}

/**
 * Joint / weight streams of a skinned caster, or null when the item is not skinned. Throws when the geometry has no
 * joints / weights (the forward pass refuses such an item too: `SKINNING_GEOMETRY_CONTRACT`) or a borrowed stream has
 * never been readable.
 */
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

/**
 * Deformed local normals of the vertices in `used`: morph normal deltas, then the linear part of the blended skin
 * matrix (the forward programs' rule), renormalised. Needed only by environment-mapped alpha cut-outs.
 */
export function deformNormals(normals: Float32Array, item: RenderItem, inputs: DeformInputs | null, used: Uint32Array, out: Float32Array): void {
  const targets = item.morphTargets, morphWeights = item.morphWeights;
  const palette = item.skinning?.matrices;
  const jointCount = item.skinning?.jointCount ?? 0;
  for (let u = 0; u < used.length; u += 1) {
    const v = used[u]!;
    let x = normals[v * 3]!, y = normals[v * 3 + 1]!, z = normals[v * 3 + 2]!;
    if (targets && morphWeights) {
      for (let t = 0; t < targets.length; t += 1) {
        const w = morphWeights[t] ?? 0;
        const delta = w !== 0 ? targets[t]!.normals?.[v] : undefined;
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
          sx += w * (palette[j]! * x + palette[j + 4]! * y + palette[j + 8]! * z);
          sy += w * (palette[j + 1]! * x + palette[j + 5]! * y + palette[j + 9]! * z);
          sz += w * (palette[j + 2]! * x + palette[j + 6]! * y + palette[j + 10]! * z);
        }
      }
      if (weightSum > 0.0001) { x = sx; y = sy; z = sz; }
    }
    const l = Math.hypot(x, y, z) || 1;
    out[v * 3] = x / l; out[v * 3 + 1] = y / l; out[v * 3 + 2] = z / l;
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
