/**
 * Geometry kit behind `instances.model({ lod, static, shadowLod, impostor })`.
 *
 * - `clusteredLodGeometry` builds a reduced-detail level of a mesh by vertex clustering: vertices are snapped to a
 *   uniform grid over the mesh bounds (split by dominant normal direction so hard edges survive), each cluster keeps the
 *   average of its members' attributes, and triangles that collapse are dropped. The grid is searched so the level
 *   holds about `ratio` of the source triangles. The output keeps the source vertex format, so it is also a valid
 *   `RenderItem.shadowGeometry` for the source.
 * - `mergeInstancedGeometry` bakes copies of a mesh into one static geometry, one copy per instance matrix
 *   (positions, normals and tangents transformed; mirrored instances get flipped winding).
 * - `impostorMeshFromItems` flattens a model's mesh items into the `OctahedralMeshInput` the octahedral impostor
 *   baker consumes, with per-vertex linear albedo from the material base colour, vertex colours and the base-colour
 *   texture when its pixels are on the CPU.
 *
 * Everything here runs once per (mesh, level) or (chunk, level) and is cached by the caller.
 */
import { Geometry, IndexBuffer, MaterialInstance, TextureBinding, VertexBuffer, VertexFormat, isTextureBinding } from "@aura3d/rendering";
import type { RenderItem, VertexAttribute } from "@aura3d/rendering";
import type { OctahedralMeshInput } from "@aura3d/rendering/world";

type Mat4Like = ArrayLike<number>;

interface StreamReader {
  readonly attribute: VertexAttribute;
  readonly buffer: VertexBuffer;
}

function streamReaders(geometry: Geometry): StreamReader[] {
  const buffers = [geometry.vertexBuffer, ...geometry.additionalVertexBuffers];
  return geometry.vertexBuffer.format.attributes.map((attribute) => {
    const buffer = buffers.find((candidate) => candidate.bufferSlot === attribute.bufferSlot);
    if (!buffer) throw new Error(`Geometry is missing vertex stream ${attribute.bufferSlot} for ${attribute.semantic}`);
    return { attribute, buffer };
  });
}

function hasInstanceStreams(geometry: Geometry): boolean {
  return geometry.vertexBuffer.format.streams.some((stream) => stream.stepMode === "instance");
}

function indexArray(geometry: Geometry): Uint32Array {
  const index = geometry.indexBuffer;
  if (index) return Uint32Array.from(index.data);
  const count = geometry.vertexBuffer.vertexCount;
  const out = new Uint32Array(count - (count % 3));
  for (let i = 0; i < out.length; i += 1) out[i] = i;
  return out;
}

/** True when the geometry can be reduced or merged by this kit (triangle list, no per-instance streams). */
export function isReducibleGeometry(geometry: Geometry): boolean {
  return geometry.topology === "triangles" && !hasInstanceStreams(geometry) && geometry.vertexBuffer.ownership !== "borrowed";
}

/** Triangle count of a triangle-list geometry. */
export function triangleCount(geometry: Geometry): number {
  return Math.floor((geometry.indexBuffer?.count ?? geometry.vertexBuffer.vertexCount) / 3);
}

interface ClusterInput {
  readonly vertexCount: number;
  readonly positions: Float64Array;
  readonly sextant: Uint8Array;
  /** Texture island of each vertex, or undefined without UVs. */
  readonly island?: Int32Array;
  readonly indices: Uint32Array;
  readonly min: readonly [number, number, number];
  readonly extent: readonly [number, number, number];
}

/**
 * Groups the vertices whose surface has continuous UVs: corners of one triangle, and vertices at the same place with
 * the same UV. Clusters never cross islands; a merged vertex with an averaged UV of two islands samples an unrelated
 * part of the texture, which on a palette-textured model is another colour.
 */
function uvIslands(geometry: Geometry, positions: Float64Array, indices: Uint32Array): Int32Array | undefined {
  const uv = streamReaders(geometry).find((reader) => reader.attribute.semantic === "uv");
  if (!uv) return undefined;
  const parent = Int32Array.from({ length: positions.length / 3 }, (_, i) => i);
  const root = (v: number): number => { while (parent[v] !== v) { parent[v] = parent[parent[v]!]!; v = parent[v]!; } return v; };
  const join = (a: number, b: number): void => { const ra = root(a), rb = root(b); if (ra !== rb) parent[rb] = ra; };
  const welded = new Map<string, number>();
  for (let v = 0; v < parent.length; v += 1) {
    const t = uv.buffer.getDecodedAttribute(v, "uv");
    const key = `${positions[v * 3]!.toFixed(5)},${positions[v * 3 + 1]!.toFixed(5)},${positions[v * 3 + 2]!.toFixed(5)},${(t[0] ?? 0).toFixed(3)},${(t[1] ?? 0).toFixed(3)}`;
    const other = welded.get(key);
    if (other === undefined) welded.set(key, v); else join(other, v);
  }
  for (let i = 0; i + 2 < indices.length; i += 3) { join(indices[i]!, indices[i + 1]!); join(indices[i]!, indices[i + 2]!); }
  for (let v = 0; v < parent.length; v += 1) parent[v] = root(v);
  return parent;
}

function clusterInput(geometry: Geometry): ClusterInput {
  const vb = geometry.vertexBuffer;
  const vertexCount = vb.vertexCount;
  const positions = new Float64Array(vertexCount * 3);
  const sextant = new Uint8Array(vertexCount);
  const buffers = [vb, ...geometry.additionalVertexBuffers];
  const positionAttr = vb.format.getAttribute("position");
  const positionBuffer = buffers.find((b) => b.bufferSlot === positionAttr.bufferSlot)!;
  const hasNormal = vb.format.hasAttribute("normal");
  const normalBuffer = hasNormal ? buffers.find((b) => b.bufferSlot === vb.format.getAttribute("normal").bufferSlot)! : undefined;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < vertexCount; v += 1) {
    const p = positionBuffer.getDecodedAttribute(v, "position");
    for (let axis = 0; axis < 3; axis += 1) {
      const value = p[axis] ?? 0;
      positions[v * 3 + axis] = value;
      if (value < min[axis]!) min[axis] = value;
      if (value > max[axis]!) max[axis] = value;
    }
    if (normalBuffer) {
      const n = normalBuffer.getDecodedAttribute(v, "normal");
      const ax = Math.abs(n[0] ?? 0), ay = Math.abs(n[1] ?? 0), az = Math.abs(n[2] ?? 0);
      const axis = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
      sextant[v] = axis * 2 + ((n[axis] ?? 0) < 0 ? 1 : 0);
    }
  }
  if (!Number.isFinite(min[0])) { min[0] = min[1] = min[2] = 0; max[0] = max[1] = max[2] = 0; }
  const extent: [number, number, number] = [Math.max(max[0] - min[0], 1e-9), Math.max(max[1] - min[1], 1e-9), Math.max(max[2] - min[2], 1e-9)];
  const indices = indexArray(geometry);
  const island = uvIslands(geometry, positions, indices);
  return { vertexCount, positions, sextant, ...(island ? { island } : {}), indices, min, extent };
}

interface ClusterResult {
  readonly clusterOf: Int32Array;
  readonly clusterCount: number;
  readonly triangles: Uint32Array;
}

function clusterAt(input: ClusterInput, cells: number): ClusterResult {
  const { vertexCount, positions, sextant, island, indices, min, extent } = input;
  const largest = Math.max(extent[0], extent[1], extent[2]);
  const size = largest / cells;
  const nx = Math.max(1, Math.ceil(extent[0] / size)), ny = Math.max(1, Math.ceil(extent[1] / size)), nz = Math.max(1, Math.ceil(extent[2] / size));
  const ids = new Map<number, number>();
  const clusterOf = new Int32Array(vertexCount);
  for (let v = 0; v < vertexCount; v += 1) {
    const cx = Math.min(nx - 1, Math.floor((positions[v * 3]! - min[0]) / size));
    const cy = Math.min(ny - 1, Math.floor((positions[v * 3 + 1]! - min[1]) / size));
    const cz = Math.min(nz - 1, Math.floor((positions[v * 3 + 2]! - min[2]) / size));
    const key = (((cx * ny + cy) * nz + cz) * 6 + sextant[v]!) * vertexCount + (island?.[v] ?? 0);
    let id = ids.get(key);
    if (id === undefined) { id = ids.size; ids.set(key, id); }
    clusterOf[v] = id;
  }
  const kept: number[] = [];
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = clusterOf[indices[t]!]!, b = clusterOf[indices[t + 1]!]!, c = clusterOf[indices[t + 2]!]!;
    if (a === b || b === c || a === c) continue;
    kept.push(a, b, c);
  }
  return { clusterOf, clusterCount: ids.size, triangles: Uint32Array.from(kept) };
}

/**
 * A reduced-detail copy of `geometry` holding about `ratio` (0..1) of its triangles, or `geometry` itself when it
 * cannot be reduced (non-triangle topology, instance streams, borrowed streams, or too few triangles to cluster).
 * The result keeps the source vertex format and drops morph targets.
 */
export function clusteredLodGeometry(geometry: Geometry, ratio: number): Geometry {
  if (!(ratio > 0 && ratio < 1) || !isReducibleGeometry(geometry)) return geometry;
  const sourceTriangles = triangleCount(geometry);
  const target = Math.max(1, Math.floor(sourceTriangles * ratio));
  if (sourceTriangles < 8) return geometry;
  const input = clusterInput(geometry);
  // The triangle count grows with the grid resolution; binary-search the finest grid that stays at or under target.
  let lo = 1, hi = Math.max(2, Math.ceil(Math.cbrt(input.vertexCount) * 4));
  let best: ClusterResult | undefined;
  for (let iteration = 0; iteration < 12 && lo <= hi; iteration += 1) {
    const mid = (lo + hi) >> 1;
    const result = clusterAt(input, mid);
    if (result.triangles.length / 3 <= target && result.triangles.length > 0) { best = result; lo = mid + 1; }
    else if (result.triangles.length === 0) lo = mid + 1;
    else hi = mid - 1;
  }
  if (!best || best.triangles.length / 3 >= sourceTriangles) return geometry;
  return buildClusteredGeometry(geometry, best);
}

function buildClusteredGeometry(geometry: Geometry, clusters: ClusterResult): Geometry {
  const readers = streamReaders(geometry);
  const format = geometry.vertexBuffer.format;
  const buffers = format.streams.map((stream) => new VertexBuffer(format, clusters.clusterCount, stream.slot));
  const counts = new Uint32Array(clusters.clusterCount);
  for (let v = 0; v < clusters.clusterOf.length; v += 1) counts[clusters.clusterOf[v]!] += 1;
  for (const { attribute, buffer: source } of readers) {
    const target = buffers.find((b) => b.bufferSlot === attribute.bufferSlot)!;
    const components = attribute.components;
    const sums = new Float64Array(clusters.clusterCount * components);
    const first = new Int32Array(clusters.clusterCount).fill(-1);
    for (let v = 0; v < clusters.clusterOf.length; v += 1) {
      const id = clusters.clusterOf[v]!;
      if (first[id] === -1) first[id] = v;
      const values = source.getAttribute(v, attribute.semantic);
      for (let c = 0; c < components; c += 1) sums[id * components + c] += values[c] ?? 0;
    }
    const integerType = attribute.type !== "float32" && attribute.type !== "float16";
    for (let id = 0; id < clusters.clusterCount; id += 1) {
      let values: number[];
      if (attribute.integer || attribute.semantic === "joints" || attribute.semantic === "joints1") {
        values = [...source.getAttribute(first[id]!, attribute.semantic)];
      } else {
        values = Array.from({ length: components }, (_, c) => sums[id * components + c]! / counts[id]!);
        if (!integerType && (attribute.semantic === "normal" || attribute.semantic === "tangent")) {
          const length = Math.hypot(values[0] ?? 0, values[1] ?? 0, values[2] ?? 0) || 1;
          for (let c = 0; c < 3; c += 1) values[c] = values[c]! / length;
          if (attribute.semantic === "tangent" && components === 4) values[3] = (source.getAttribute(first[id]!, "tangent")[3] ?? 1) < 0 ? -1 : 1;
        }
        if (integerType) values = values.map((value) => Math.round(value));
      }
      target.setAttribute(id, attribute.semantic, values);
    }
  }
  const primary = buffers.find((b) => b.bufferSlot === 0)!;
  const out = new Geometry(primary, new IndexBuffer(clusters.triangles, clusters.clusterCount), "triangles", undefined, buffers.filter((b) => b !== primary));
  if (geometry.useVertexColors !== undefined) out.useVertexColors = geometry.useVertexColors;
  if (geometry.generatedTangentUvSet !== undefined) out.generatedTangentUvSet = geometry.generatedTangentUvSet;
  return out;
}

/** True when two geometries share an identical vertex layout (attribute semantics, types, offsets and streams). */
export function sameVertexLayout(a: Geometry, b: Geometry): boolean {
  const fa = a.vertexBuffer.format, fb = b.vertexBuffer.format;
  if (fa === fb) return true;
  if (fa.attributes.length !== fb.attributes.length || fa.streams.length !== fb.streams.length) return false;
  return fa.attributes.every((attribute, index) => {
    const other = fb.attributes[index]!;
    return attribute.semantic === other.semantic && attribute.components === other.components && attribute.type === other.type
      && attribute.offset === other.offset && attribute.bufferSlot === other.bufferSlot && attribute.normalized === other.normalized;
  }) && fa.streams.every((stream, index) => stream.stride === fb.streams[index]!.stride && stream.stepMode === fb.streams[index]!.stepMode);
}

// ------------------------------------------------------------------ static merge

const TRANSFORMED = new Set(["position", "normal", "tangent"]);

function mergedFormat(source: VertexFormat): VertexFormat {
  let offset = 0;
  const attributes = source.attributes.map((attribute) => {
    const type = TRANSFORMED.has(attribute.semantic) ? "float32" as const : attribute.type;
    const bytes = attribute.components * (type === "float32" || type === "int32" || type === "uint32" ? 4 : type === "float16" || type === "int16" || type === "uint16" ? 2 : 1);
    const align = type === "float32" || type === "int32" || type === "uint32" ? 4 : type === "float16" || type === "int16" || type === "uint16" ? 2 : 1;
    offset = Math.ceil(offset / align) * align;
    const descriptor = {
      semantic: attribute.semantic,
      components: attribute.components,
      offset,
      type,
      ...(TRANSFORMED.has(attribute.semantic) ? {} : { normalized: attribute.normalized }),
      ...(attribute.integer ? { integer: true } : {}),
      shaderLocation: attribute.shaderLocation,
      shaderName: attribute.shaderName
    };
    offset += bytes;
    return descriptor;
  });
  return new VertexFormat(attributes, Math.ceil(offset / 4) * 4);
}

function mul4(a: Mat4Like, b: Mat4Like): Float64Array {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += (a[k * 4 + r] ?? 0) * (b[c * 4 + k] ?? 0);
      out[c * 4 + r] = sum;
    }
  }
  return out;
}

/** Inverse-transpose of the upper 3x3 (column-major 9), and the determinant of the 3x3. */
function normalMatrix(m: Mat4Like): { readonly n: Float64Array; readonly det: number } {
  const a = m[0]!, b = m[1]!, c = m[2]!, d = m[4]!, e = m[5]!, f = m[6]!, g = m[8]!, h = m[9]!, i = m[10]!;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const inv = det === 0 ? 0 : 1 / det;
  // inverse = adj / det; inverse-transpose = cofactor / det.
  const n = new Float64Array([
    A * inv, B * inv, C * inv,
    -(b * i - c * h) * inv, (a * i - c * g) * inv, -(a * h - b * g) * inv,
    (b * f - c * e) * inv, -(a * f - c * d) * inv, (a * e - b * d) * inv
  ]);
  return { n, det };
}

function writeComponent(view: DataView, offset: number, type: VertexAttribute["type"], value: number): void {
  switch (type) {
    case "float32": view.setFloat32(offset, value, true); return;
    case "int8": view.setInt8(offset, value); return;
    case "uint8": view.setUint8(offset, value); return;
    case "int16": view.setInt16(offset, value, true); return;
    case "uint16": view.setUint16(offset, value, true); return;
    case "int32": view.setInt32(offset, value, true); return;
    case "uint32": view.setUint32(offset, value, true); return;
    case "float16": {
      // Raw float16 passthrough: values were read as decoded floats; re-encode.
      const f32 = new Float32Array([value]);
      const bits = new Uint32Array(f32.buffer)[0]!;
      const sign = (bits >>> 16) & 0x8000;
      let exp = ((bits >>> 23) & 0xff) - 112;
      let frac = (bits >>> 13) & 0x3ff;
      if (exp <= 0) { frac = 0; exp = 0; } else if (exp >= 31) { exp = 31; frac = 0; }
      view.setUint16(offset, sign | (exp << 10) | frac, true);
    }
  }
}

function componentBytes(type: VertexAttribute["type"]): number {
  return type === "float32" || type === "int32" || type === "uint32" ? 4 : type === "float16" || type === "int16" || type === "uint16" ? 2 : 1;
}

/**
 * One static geometry holding a copy of `geometry` per instance matrix (`instanceMatrices`, 16 floats each, already
 * composed with any mesh-local transform). `geometryMatrix` (dequantization) is applied to positions first.
 */
export function mergeInstancedGeometry(geometry: Geometry, instanceMatrices: Float32Array, geometryMatrix?: Mat4Like): Geometry {
  const count = instanceMatrices.length / 16;
  if (!Number.isInteger(count) || count < 1) throw new RangeError("mergeInstancedGeometry needs at least one complete instance matrix");
  const readers = streamReaders(geometry);
  const format = mergedFormat(geometry.vertexBuffer.format);
  const vertexCount = geometry.vertexBuffer.vertexCount;
  const total = vertexCount * count;
  // Decoded source attributes, read once.
  const decoded = readers.map(({ attribute, buffer }) => {
    const values = new Float64Array(vertexCount * attribute.components);
    for (let v = 0; v < vertexCount; v += 1) {
      const raw = TRANSFORMED.has(attribute.semantic) ? buffer.getDecodedAttribute(v, attribute.semantic) : buffer.getAttribute(v, attribute.semantic);
      for (let c = 0; c < attribute.components; c += 1) values[v * attribute.components + c] = raw[c] ?? 0;
    }
    return values;
  });
  const out = new VertexBuffer(format, total);
  const view = new DataView(out.data);
  const stride = format.stride;
  const sourceIndices = indexArray(geometry);
  const indices = new Uint32Array(sourceIndices.length * count);
  const gm = geometryMatrix && geometryMatrix.length === 16 ? geometryMatrix : undefined;
  for (let instance = 0; instance < count; instance += 1) {
    const base = instanceMatrices.subarray(instance * 16, instance * 16 + 16);
    const m = gm ? mul4(base, gm) : base;
    const { n, det } = normalMatrix(base);
    const flip = det < 0;
    const vertexBase = instance * vertexCount;
    readers.forEach(({ attribute }, index) => {
      const target = format.getAttribute(attribute.semantic);
      const values = decoded[index]!;
      const bytes = componentBytes(target.type);
      for (let v = 0; v < vertexCount; v += 1) {
        const dst = (vertexBase + v) * stride + target.offset;
        const src = v * attribute.components;
        if (attribute.semantic === "position") {
          const x = values[src]!, y = values[src + 1]!, z = attribute.components > 2 ? values[src + 2]! : 0;
          view.setFloat32(dst, m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, true);
          view.setFloat32(dst + 4, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, true);
          if (attribute.components > 2) view.setFloat32(dst + 8, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!, true);
        } else if (attribute.semantic === "normal") {
          const x = values[src]!, y = values[src + 1]!, z = values[src + 2] ?? 0;
          let nx = n[0]! * x + n[3]! * y + n[6]! * z, ny = n[1]! * x + n[4]! * y + n[7]! * z, nz = n[2]! * x + n[5]! * y + n[8]! * z;
          const length = Math.hypot(nx, ny, nz) || 1;
          nx /= length; ny /= length; nz /= length;
          view.setFloat32(dst, nx, true); view.setFloat32(dst + 4, ny, true);
          if (attribute.components > 2) view.setFloat32(dst + 8, nz, true);
        } else if (attribute.semantic === "tangent") {
          const x = values[src]!, y = values[src + 1]!, z = values[src + 2] ?? 0;
          let tx = base[0]! * x + base[4]! * y + base[8]! * z, ty = base[1]! * x + base[5]! * y + base[9]! * z, tz = base[2]! * x + base[6]! * y + base[10]! * z;
          const length = Math.hypot(tx, ty, tz) || 1;
          tx /= length; ty /= length; tz /= length;
          view.setFloat32(dst, tx, true); view.setFloat32(dst + 4, ty, true);
          if (attribute.components > 2) view.setFloat32(dst + 8, tz, true);
          if (attribute.components > 3) view.setFloat32(dst + 12, (values[src + 3] ?? 1) * (flip ? -1 : 1), true);
        } else {
          for (let c = 0; c < attribute.components; c += 1) writeComponent(view, dst + c * bytes, target.type, values[src + c]!);
        }
      }
    });
    const indexBase = instance * sourceIndices.length;
    for (let t = 0; t + 2 < sourceIndices.length; t += 3) {
      const a = sourceIndices[t]! + vertexBase, b = sourceIndices[t + 1]! + vertexBase, c = sourceIndices[t + 2]! + vertexBase;
      indices[indexBase + t] = a;
      indices[indexBase + t + 1] = flip ? c : b;
      indices[indexBase + t + 2] = flip ? b : c;
    }
  }
  out.markDirtyRange(0, out.byteLength);
  const merged = new Geometry(out, new IndexBuffer(indices, total), "triangles");
  if (geometry.useVertexColors !== undefined) merged.useVertexColors = geometry.useVertexColors;
  return merged;
}

// ------------------------------------------------------------------ impostor input

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

interface CpuTexture { readonly width: number; readonly height: number; readonly data: ArrayLike<number>; readonly srgb: boolean }

const IMAGE_READ_LIMIT = 512;
const imageReads = new WeakMap<object, CpuTexture | null>();
/** Pixels of a decoded image texture (GLB textures keep no CPU copy), read once through a canvas. */
function imageTexture(source: object, srgb: boolean, flipY: boolean): CpuTexture | undefined {
  const cached = imageReads.get(source);
  if (cached !== undefined) return cached ?? undefined;
  let read: CpuTexture | null = null;
  const size = source as { readonly width?: number; readonly height?: number; readonly naturalWidth?: number; readonly naturalHeight?: number };
  const sourceWidth = size.naturalWidth || size.width || 0, sourceHeight = size.naturalHeight || size.height || 0;
  if (typeof OffscreenCanvas !== "undefined" && sourceWidth > 0 && sourceHeight > 0) {
    try {
      const scale = Math.min(1, IMAGE_READ_LIMIT / Math.max(sourceWidth, sourceHeight));
      const width = Math.max(1, Math.round(sourceWidth * scale)), height = Math.max(1, Math.round(sourceHeight * scale));
      const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
      if (context) {
        if (flipY) { context.translate(0, height); context.scale(1, -1); }
        context.drawImage(source as CanvasImageSource, 0, 0, width, height);
        read = { width, height, data: context.getImageData(0, 0, width, height).data, srgb };
      }
    } catch { /* Cross-origin or detached image: keep the material's base colour. */ }
  }
  imageReads.set(source, read);
  return read ?? undefined;
}

function cpuBaseColorTexture(material: RenderItem["material"]): CpuTexture | undefined {
  const base = material instanceof MaterialInstance ? material.baseMaterial : material;
  if (!base) return undefined;
  for (const name of ["u_baseColorMap", "u_baseColorTexture", "u_map"]) {
    const value = (material ?? base).getParameter(name);
    if (!isTextureBinding(value)) continue;
    const texture = (value as TextureBinding).texture;
    const data = texture?.data;
    if (texture?.source) {
      const image = imageTexture(texture.source as object, texture.colorSpace === "srgb", texture.flipY === true);
      if (image) return image;
    }
    if (!texture || !(data instanceof Uint8Array) || texture.format !== "rgba8" || data.length < texture.width * texture.height * 4) continue;
    return { width: texture.width, height: texture.height, data, srgb: texture.colorSpace === "srgb" };
  }
  return undefined;
}

function sampleTexture(texture: CpuTexture, u: number, v: number): readonly [number, number, number] {
  const fu = u - Math.floor(u), fv = v - Math.floor(v);
  const x = Math.min(texture.width - 1, Math.floor(fu * texture.width));
  const y = Math.min(texture.height - 1, Math.floor(fv * texture.height));
  const offset = (y * texture.width + x) * 4;
  const read = (c: number) => texture.data[offset + c]! / 255;
  return texture.srgb ? [srgbToLinear(read(0)), srgbToLinear(read(1)), srgbToLinear(read(2))] : [read(0), read(1), read(2)];
}

function baseColorOf(material: RenderItem["material"]): readonly [number, number, number] {
  const value = material?.getParameter("u_baseColor");
  if (value && typeof value === "object" && "length" in value && (value as ArrayLike<number>).length >= 3) {
    const c = value as ArrayLike<number>;
    return [c[0]!, c[1]!, c[2]!];
  }
  return [0.8, 0.8, 0.8];
}

/**
 * Flatten mesh items (each with its mesh-local `modelMatrix`) into one model-space mesh for the octahedral impostor
 * baker, carrying per-vertex linear albedo.
 */
export function impostorMeshFromItems(items: readonly { readonly geometry: RenderItem["geometry"]; readonly material?: RenderItem["material"]; readonly modelMatrix?: ArrayLike<number>; readonly geometryMatrix?: ArrayLike<number> }[]): OctahedralMeshInput | undefined {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (const item of items) {
    const geometry = item.geometry;
    if (geometry.topology !== "triangles" || geometry.vertexBuffer.ownership === "borrowed" || !geometry.vertexBuffer.format.hasAttribute("position")) continue;
    const local = item.modelMatrix ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const m = item.geometryMatrix && item.geometryMatrix.length === 16 ? mul4(local, item.geometryMatrix) : local;
    const { n } = normalMatrix(local);
    const readers = streamReaders(geometry);
    const reader = (semantic: string) => readers.find((r) => r.attribute.semantic === semantic);
    const position = reader("position")!, normal = reader("normal"), uv = reader("uv"), color = reader("color");
    const factor = baseColorOf(item.material);
    const texture = uv ? cpuBaseColorTexture(item.material) : undefined;
    const base = positions.length / 3;
    const vertexCount = geometry.vertexBuffer.vertexCount;
    for (let v = 0; v < vertexCount; v += 1) {
      const p = position.buffer.getDecodedAttribute(v, "position");
      const x = p[0] ?? 0, y = p[1] ?? 0, z = p[2] ?? 0;
      positions.push(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!);
      if (normal) {
        const q = normal.buffer.getDecodedAttribute(v, "normal");
        const nx = n[0]! * q[0]! + n[3]! * q[1]! + n[6]! * (q[2] ?? 0), ny = n[1]! * q[0]! + n[4]! * q[1]! + n[7]! * (q[2] ?? 0), nz = n[2]! * q[0]! + n[5]! * q[1]! + n[8]! * (q[2] ?? 0);
        const length = Math.hypot(nx, ny, nz) || 1;
        normals.push(nx / length, ny / length, nz / length);
      } else normals.push(0, 1, 0);
      let r = factor[0], g = factor[1], b = factor[2];
      if (color) {
        const c = color.buffer.getDecodedAttribute(v, "color");
        r *= c[0] ?? 1; g *= c[1] ?? 1; b *= c[2] ?? 1;
      }
      if (texture && uv) {
        const t = uv.buffer.getDecodedAttribute(v, "uv");
        const s = sampleTexture(texture, t[0] ?? 0, t[1] ?? 0);
        r *= s[0]; g *= s[1]; b *= s[2];
      }
      colors.push(r, g, b);
    }
    const source = indexArray(geometry);
    for (let i = 0; i < source.length; i += 1) indices.push(source[i]! + base);
  }
  if (indices.length < 3 || positions.length < 9) return undefined;
  const vertexCount = positions.length / 3;
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    indices: vertexCount > 65535 ? Uint32Array.from(indices) : Uint16Array.from(indices)
  };
}
