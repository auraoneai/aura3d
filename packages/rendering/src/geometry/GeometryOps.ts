import { fromHalfFloat } from "../textures/TextureFormatInfo";
/**
 * Implementation of the attribute, index, bounds and transform methods on
 * `Geometry`. The methods on the class delegate here so `Geometry.ts` stays a
 * thin surface; nothing in this file is exported from the package entry
 * except the two result types.
 */

import type { Geometry, Bounds3, GeometryDrawRange, GeometryGroup } from "../Geometry";
import { IndexBuffer } from "../IndexBuffer";
import type { PrimitiveTopology } from "../RenderDevice";
import { VertexBuffer } from "../VertexBuffer";
import type { VertexAttributeSemantic } from "../VertexFormat";
import {
  TYPED_ARRAYS,
  createGeometryStreamBuffers,
  geometryAttributeRecordFromSource,
  geometryAttributeSemantic,
  layoutGeometryAttributes,
  readGeometryAttributeRecords,
  type GeometryAttributeRecord,
  type GeometryAttributeSource
} from "./GeometryAttribute";

/**
 * A bounding sphere in geometry-local coordinates.
 *
 * @example
 * ```ts
 * import { Geometry } from "@aura3d/engine/renderer";
 *
 * const sphere = Geometry.triangle().computeBoundingSphere();
 * console.log(sphere.center, sphere.radius);
 * ```
 */
export interface BoundingSphere3 {
  readonly center: readonly [number, number, number];
  readonly radius: number;
}

/** Private hooks `Geometry` hands to this module so it can swap buffers without widening the public surface. */
export interface GeometryInternals {
  /** Replace every vertex stream; `streams[0]` must be slot 0. Old streams are released and disposed when unowned. */
  replaceVertexStreams(streams: readonly VertexBuffer[]): void;
  /** Build a geometry of the same class family around new buffers. */
  create(vertexBuffer: VertexBuffer, indexBuffer: IndexBuffer | null, topology: PrimitiveTopology, bounds: Bounds3 | undefined, additional: readonly VertexBuffer[]): Geometry;
}

type Mat4 = ArrayLike<number>;

const readVec = (geometry: Geometry, semantic: VertexAttributeSemantic): Float32Array | undefined => {
  if (!geometry.vertexBuffer.format.hasAttribute(semantic)) return undefined;
  const attribute = geometry.vertexBuffer.format.getAttribute(semantic);
  const buffer = geometry.getVertexBuffer(attribute.bufferSlot);
  const out = new Float32Array(buffer.vertexCount * attribute.components);
  for (let index = 0; index < buffer.vertexCount; index += 1) {
    const values = buffer.getDecodedAttribute(index, semantic);
    for (let component = 0; component < attribute.components; component += 1) out[index * attribute.components + component] = values[component]!;
  }
  return out;
};

/** Triangle index list: the index buffer, or 0..n-1 for non-indexed geometry. */
function triangleIndices(geometry: Geometry): ArrayLike<number> {
  const index = geometry.indexBuffer;
  if (index) return index.data;
  const count = geometry.vertexBuffer.vertexCount;
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i += 1) out[i] = i;
  return out;
}

function requireTriangles(geometry: Geometry, operation: string): void {
  if (geometry.topology !== "triangles") throw new Error(`Geometry.${operation} requires triangle topology`);
}

// ── attributes ───────────────────────────────────────────────────────────

export function geometryHasAttribute(geometry: Geometry, name: string): boolean {
  return geometry.vertexBuffer.format.hasAttribute(geometryAttributeSemantic(name));
}

export function geometryAttributeNames(geometry: Geometry): string[] {
  return readGeometryAttributeRecords(geometry).map((record) => record.name);
}

function rebuildStreams(geometry: Geometry, internals: GeometryInternals, records: readonly GeometryAttributeRecord[]): void {
  const layout = layoutGeometryAttributes(records);
  const previousHints = new Map(geometry.vertexBuffer.format.streams.map((stream) => [stream.slot, geometry.getVertexBuffer(stream.slot).usageHint] as const));
  const buffers = createGeometryStreamBuffers(layout);
  for (const buffer of buffers) {
    const hint = previousHints.get(buffer.bufferSlot);
    if (hint !== undefined) buffer.usageHint = hint;
  }
  try {
    internals.replaceVertexStreams(buffers);
  } catch (error) {
    for (const buffer of buffers) { try { buffer.dispose(); } catch { /* keep the original failure */ } }
    throw error;
  }
}

export function setGeometryAttribute(geometry: Geometry, internals: GeometryInternals, name: string, source: GeometryAttributeSource): void {
  const semantic = geometryAttributeSemantic(name);
  const incoming = geometryAttributeRecordFromSource(name, source);
  const format = geometry.vertexBuffer.format;
  if (format.hasAttribute(semantic)) {
    const existing = format.getAttribute(semantic);
    const stream = format.streams.find((candidate) => candidate.slot === existing.bufferSlot)!;
    const buffer = geometry.getVertexBuffer(existing.bufferSlot);
    const sameLayout = existing.components === incoming.components && existing.type === incoming.type
      && existing.normalized === incoming.normalized && existing.integer === incoming.integer
      && (stream.stepMode === "instance" ? stream.divisor : 0) === incoming.divisor && buffer.vertexCount === incoming.count;
    if (sameLayout) {
      // Same shape: rewrite the bytes in place, so the device buffer is kept and only this attribute is uploaded.
      const size = existing.byteLength;
      const target = new Uint8Array(buffer.data);
      for (let index = 0; index < incoming.count; index += 1) {
        target.set(incoming.bytes.subarray(index * size, index * size + size), index * stream.stride + existing.offset);
      }
      buffer.markUpdateRange(existing.offset, (incoming.count - 1) * stream.stride + size);
      if (source.usage !== undefined) buffer.usageHint = source.usage;
      if (semantic === "position") geometry.refreshBounds();
      return;
    }
  }
  const records = readGeometryAttributeRecords(geometry);
  const at = records.findIndex((record) => record.semantic === semantic);
  if (at >= 0) {
    // A replacement keeps its stream when the step mode is unchanged, so sibling attributes stay together.
    const previous = records[at]!;
    const keepSlot = (previous.divisor > 0) === (incoming.divisor > 0) && previous.divisor === incoming.divisor;
    records[at] = { ...incoming, slot: keepSlot ? previous.slot : -1, shaderLocation: previous.shaderLocation, shaderName: previous.shaderName };
    if (previous.divisor === 0 && incoming.divisor === 0 && incoming.count !== previous.count) {
      throw new RangeError(`Geometry attribute "${name}" has ${incoming.count} elements; the geometry has ${previous.count} vertices`);
    }
  } else {
    records.push(incoming);
  }
  rebuildStreams(geometry, internals, records);
  if (source.usage !== undefined) {
    const attribute = geometry.vertexBuffer.format.getAttribute(semantic);
    geometry.getVertexBuffer(attribute.bufferSlot).usageHint = source.usage;
  }
  if (semantic === "position") geometry.refreshBounds();
}

export function deleteGeometryAttribute(geometry: Geometry, internals: GeometryInternals, name: string): boolean {
  const semantic = geometryAttributeSemantic(name);
  if (!geometry.vertexBuffer.format.hasAttribute(semantic)) return false;
  if (semantic === "position") throw new Error("Geometry requires a position attribute; it cannot be deleted");
  const records = readGeometryAttributeRecords(geometry).filter((record) => record.semantic !== semantic);
  rebuildStreams(geometry, internals, records);
  return true;
}

// ── index, groups, draw range ────────────────────────────────────────────

export function setGeometryIndex(geometry: Geometry, indices: readonly number[] | Uint16Array | Uint32Array | null): void {
  if (indices === null) { geometry.replaceIndexBuffer(null); return; }
  const current = geometry.indexBuffer;
  const vertexCount = geometry.vertexBuffer.vertexCount;
  if (current && current.count === indices.length) {
    let fits = true;
    const limit = current.type === "uint16" ? 0xffff : 0xffffffff;
    for (let i = 0; i < indices.length; i += 1) {
      const value = indices[i]!;
      if (!Number.isInteger(value) || value < 0 || value >= vertexCount) throw new RangeError(`Index ${value} is outside vertex count ${vertexCount}`);
      if (value > limit) fits = false;
    }
    if (fits) {
      // Same length and width: write in place, so only the index bytes are uploaded.
      geometry.ensureWritableBuffers({ index: true }).indexBuffer!.setIndices(0, indices);
      return;
    }
  }
  geometry.replaceIndexBuffer(new IndexBuffer(indices, vertexCount));
}

function drawElementCount(geometry: Geometry): number {
  return geometry.indexBuffer ? geometry.indexBuffer.count : geometry.vertexBuffer.vertexCount;
}

export function addGeometryGroup(geometry: Geometry, start: number, count: number, materialIndex: number): void {
  const total = drawElementCount(geometry);
  if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 || count < 0 || start + count > total) {
    throw new RangeError(`Geometry group [${start}, ${start + count}) is outside the ${total} drawn elements`);
  }
  if (!Number.isInteger(materialIndex) || materialIndex < 0) throw new RangeError("Geometry group materialIndex must be a non-negative integer");
  const group: GeometryGroup = { start, count, materialIndex };
  geometry.groups = [...(geometry.groups ?? []), group];
}

export function clampGeometryDrawRange(total: number, start: number, count: number): GeometryDrawRange {
  if (!Number.isInteger(start) || start < 0) throw new RangeError("Geometry draw range start must be a non-negative integer");
  if (count !== Number.POSITIVE_INFINITY && (!Number.isInteger(count) || count < 0)) throw new RangeError("Geometry draw range count must be a non-negative integer or Infinity");
  const clampedStart = Math.min(start, total);
  return { start: clampedStart, count: Math.min(count, total - clampedStart) };
}

export function setGeometryDrawRange(geometry: Geometry, start: number, count: number): void {
  geometry.drawRange = clampGeometryDrawRange(drawElementCount(geometry), start, count);
}

// ── bounds ───────────────────────────────────────────────────────────────

export function computeGeometryBoundingSphere(geometry: Geometry): BoundingSphere3 {
  const box = geometry.refreshBounds();
  const center: [number, number, number] = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
  if (geometry.morphTargets?.some((target) => target.positions.some((value) => value !== 0))) {
    const radius = Math.hypot(box.max[0] - center[0], box.max[1] - center[1], box.max[2] - center[2]);
    return { center, radius };
  }
  const positions = readVec(geometry, "position")!;
  let radiusSq = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const dx = positions[i]! - center[0], dy = positions[i + 1]! - center[1], dz = positions[i + 2]! - center[2];
    radiusSq = Math.max(radiusSq, dx * dx + dy * dy + dz * dz);
  }
  return { center, radius: Math.sqrt(radiusSq) };
}

// ── normals and tangents ─────────────────────────────────────────────────

/** Area-weighted vertex normals: each triangle adds its (unnormalized) face normal to its three vertices. */
export function computeGeometryVertexNormals(geometry: Geometry, internals: GeometryInternals): void {
  requireTriangles(geometry, "computeVertexNormals");
  const positions = readVec(geometry, "position")!;
  const indices = triangleIndices(geometry);
  const normals = new Float32Array(positions.length);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
    const abx = positions[b]! - positions[a]!, aby = positions[b + 1]! - positions[a + 1]!, abz = positions[b + 2]! - positions[a + 2]!;
    const acx = positions[c]! - positions[a]!, acy = positions[c + 1]! - positions[a + 1]!, acz = positions[c + 2]! - positions[a + 2]!;
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    for (const vertex of [a, b, c]) { normals[vertex]! += nx; normals[vertex + 1]! += ny; normals[vertex + 2]! += nz; }
  }
  for (let i = 0; i + 2 < normals.length; i += 3) {
    const length = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
    if (length > 0) { normals[i]! /= length; normals[i + 1]! /= length; normals[i + 2]! /= length; }
    else { normals[i] = 0; normals[i + 1] = 1; normals[i + 2] = 0; }
  }
  setGeometryAttribute(geometry, internals, "normal", { data: normals, itemSize: 3 });
}

/**
 * Per-vertex tangents from positions, normals and UVs. Each triangle's UV
 * gradient gives a tangent and a bitangent; they are summed per vertex, the
 * tangent is made orthogonal to the normal (Gram-Schmidt) and `w` records the
 * handedness of the UV mapping (-1 where it is mirrored).
 */
export function computeGeometryTangents(geometry: Geometry, internals: GeometryInternals): void {
  requireTriangles(geometry, "computeTangents");
  const positions = readVec(geometry, "position")!;
  const normals = readVec(geometry, "normal");
  const uvs = readVec(geometry, "uv");
  if (!normals || !uvs) throw new Error("Geometry.computeTangents requires normal and uv attributes");
  const count = positions.length / 3;
  const tan = new Float64Array(count * 3);
  const bitan = new Float64Array(count * 3);
  const indices = triangleIndices(geometry);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i]!, b = indices[i + 1]!, c = indices[i + 2]!;
    const x1 = positions[b * 3]! - positions[a * 3]!, y1 = positions[b * 3 + 1]! - positions[a * 3 + 1]!, z1 = positions[b * 3 + 2]! - positions[a * 3 + 2]!;
    const x2 = positions[c * 3]! - positions[a * 3]!, y2 = positions[c * 3 + 1]! - positions[a * 3 + 1]!, z2 = positions[c * 3 + 2]! - positions[a * 3 + 2]!;
    const s1 = uvs[b * 2]! - uvs[a * 2]!, t1 = uvs[b * 2 + 1]! - uvs[a * 2 + 1]!;
    const s2 = uvs[c * 2]! - uvs[a * 2]!, t2 = uvs[c * 2 + 1]! - uvs[a * 2 + 1]!;
    const determinant = s1 * t2 - s2 * t1;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-20) continue;
    const r = 1 / determinant;
    const tx = (t2 * x1 - t1 * x2) * r, ty = (t2 * y1 - t1 * y2) * r, tz = (t2 * z1 - t1 * z2) * r;
    const bx = (s1 * x2 - s2 * x1) * r, by = (s1 * y2 - s2 * y1) * r, bz = (s1 * z2 - s2 * z1) * r;
    for (const vertex of [a, b, c]) {
      tan[vertex * 3]! += tx; tan[vertex * 3 + 1]! += ty; tan[vertex * 3 + 2]! += tz;
      bitan[vertex * 3]! += bx; bitan[vertex * 3 + 1]! += by; bitan[vertex * 3 + 2]! += bz;
    }
  }
  const tangents = new Float32Array(count * 4);
  for (let vertex = 0; vertex < count; vertex += 1) {
    const nx = normals[vertex * 3]!, ny = normals[vertex * 3 + 1]!, nz = normals[vertex * 3 + 2]!;
    let tx = tan[vertex * 3]!, ty = tan[vertex * 3 + 1]!, tz = tan[vertex * 3 + 2]!;
    const dot = nx * tx + ny * ty + nz * tz;
    tx -= nx * dot; ty -= ny * dot; tz -= nz * dot;
    let length = Math.hypot(tx, ty, tz);
    if (!(length > 1e-12)) {
      // No usable UV gradient at this vertex: any unit vector orthogonal to the normal.
      const axis: [number, number, number] = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const d = nx * axis[0] + ny * axis[1] + nz * axis[2];
      tx = axis[0] - nx * d; ty = axis[1] - ny * d; tz = axis[2] - nz * d;
      length = Math.hypot(tx, ty, tz) || 1;
    }
    tx /= length; ty /= length; tz /= length;
    // Handedness: sign of (n x t) . bitangent.
    const cx = ny * tz - nz * ty, cy = nz * tx - nx * tz, cz = nx * ty - ny * tx;
    const handed = cx * bitan[vertex * 3]! + cy * bitan[vertex * 3 + 1]! + cz * bitan[vertex * 3 + 2]! < 0 ? -1 : 1;
    tangents.set([tx, ty, tz, handed], vertex * 4);
  }
  setGeometryAttribute(geometry, internals, "tangent", { data: tangents, itemSize: 4 });
}

// ── transforms ───────────────────────────────────────────────────────────

function assertMatrix(matrix: Mat4): void {
  if (!matrix || matrix.length !== 16) throw new TypeError("Geometry matrix must have 16 column-major elements");
  for (let i = 0; i < 16; i += 1) if (!Number.isFinite(matrix[i]!)) throw new RangeError("Geometry matrix elements must be finite");
}

/** Inverse transpose of the upper 3x3 (the matrix that keeps normals perpendicular), as three rows. */
function normalMatrixOf(m: Mat4): number[] {
  const a = m[0]!, b = m[1]!, c = m[2]!, d = m[4]!, e = m[5]!, f = m[6]!, g = m[8]!, h = m[9]!, i = m[10]!;
  const determinant = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e);
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-20) throw new RangeError("Geometry.applyMatrix4 requires an invertible matrix");
  const inv = 1 / determinant;
  // The cofactor matrix divided by the determinant is the inverse transpose. Rows of the result, in order.
  return [
    (e * i - f * h) * inv, (c * h - b * i) * inv, (b * f - c * e) * inv,
    (f * g - d * i) * inv, (a * i - c * g) * inv, (c * d - a * f) * inv,
    (d * h - e * g) * inv, (b * g - a * h) * inv, (a * e - b * d) * inv
  ];
}

function transformMorphDeltas(source: ArrayLike<number>, rows: readonly number[], baseLengths?: Float64Array): Float32Array {
  const result = Float32Array.from(source);
  for (let i = 0; i + 2 < source.length; i += 3) {
    const x = source[i]!, y = source[i + 1]!, z = source[i + 2]!;
    // The shader adds each delta to the normalized base direction before normalizing again.
    // Divide by the same base length to preserve that direction at every weight.
    const length = baseLengths?.[i / 3] ?? 1;
    result[i] = (rows[0]! * x + rows[1]! * y + rows[2]! * z) / length;
    result[i + 1] = (rows[3]! * x + rows[4]! * y + rows[5]! * z) / length;
    result[i + 2] = (rows[6]! * x + rows[7]! * y + rows[8]! * z) / length;
  }
  return result;
}

export function applyGeometryMatrix4(geometry: Geometry, matrix: Mat4): void {
  assertMatrix(matrix);
  const m = matrix;
  const format = geometry.vertexBuffer.format;
  const morphTargets = geometry.morphTargets;
  if (morphTargets?.length && (m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1)) {
    throw new RangeError("Geometry.applyMatrix4 requires an affine matrix for morph deltas");
  }
  const hasNormal = format.hasAttribute("normal");
  const hasTangent = format.hasAttribute("tangent");
  const hasMorphNormals = morphTargets?.some((target) => target.normals !== undefined);
  const hasMorphTangents = morphTargets?.some((target) => target.tangents !== undefined);
  const normalMatrix = hasNormal || hasMorphNormals ? normalMatrixOf(m) : undefined;
  const linearMatrix = [m[0]!, m[4]!, m[8]!, m[1]!, m[5]!, m[9]!, m[2]!, m[6]!, m[10]!];
  let normalLengths: Float64Array | undefined;
  let tangentLengths: Float64Array | undefined;
  const writable = geometry.ensureWritableBuffers({ vertex: true });
  void writable;

  const positionAttribute = geometry.getAttribute("position")!;
  const positions = positionAttribute.toArray();
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
    const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    const scale = w !== 0 && w !== 1 ? 1 / w : 1;
    positions[i] = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) * scale;
    positions[i + 1] = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) * scale;
    positions[i + 2] = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) * scale;
  }
  positionAttribute.set(positions);

  if (hasNormal && normalMatrix) {
    const attribute = geometry.getAttribute("normal")!;
    const size = attribute.itemSize;
    const normals = attribute.toArray();
    if (hasMorphNormals) normalLengths = new Float64Array(normals.length / size);
    for (let i = 0; i + 2 < normals.length; i += size) {
      const x = normals[i]!, y = normals[i + 1]!, z = normals[i + 2]!;
      const nx = normalMatrix[0]! * x + normalMatrix[1]! * y + normalMatrix[2]! * z;
      const ny = normalMatrix[3]! * x + normalMatrix[4]! * y + normalMatrix[5]! * z;
      const nz = normalMatrix[6]! * x + normalMatrix[7]! * y + normalMatrix[8]! * z;
      const length = Math.hypot(nx, ny, nz) || 1;
      if (normalLengths) normalLengths[i / size] = length;
      normals[i] = nx / length; normals[i + 1] = ny / length; normals[i + 2] = nz / length;
    }
    attribute.set(normals);
  }
  if (hasTangent) {
    const attribute = geometry.getAttribute("tangent")!;
    const size = attribute.itemSize;
    const tangents = attribute.toArray();
    if (hasMorphTangents) tangentLengths = new Float64Array(tangents.length / size);
    // A mirroring matrix flips the handedness stored in w.
    const determinant = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
    for (let i = 0; i + 2 < tangents.length; i += size) {
      const x = tangents[i]!, y = tangents[i + 1]!, z = tangents[i + 2]!;
      const tx = m[0]! * x + m[4]! * y + m[8]! * z;
      const ty = m[1]! * x + m[5]! * y + m[9]! * z;
      const tz = m[2]! * x + m[6]! * y + m[10]! * z;
      const length = Math.hypot(tx, ty, tz) || 1;
      if (tangentLengths) tangentLengths[i / size] = length;
      tangents[i] = tx / length; tangents[i + 1] = ty / length; tangents[i + 2] = tz / length;
      if (size === 4 && determinant < 0) tangents[i + 3] = -tangents[i + 3]!;
    }
    attribute.set(tangents);
  }
  if (morphTargets?.length) {
    geometry.morphTargets = morphTargets.map((target) => ({
      ...target,
      positions: transformMorphDeltas(target.positions, linearMatrix),
      ...(target.normals && normalMatrix ? { normals: transformMorphDeltas(target.normals, normalMatrix, normalLengths) } : {}),
      ...(target.tangents ? { tangents: transformMorphDeltas(target.tangents, linearMatrix, tangentLengths) } : {}),
      ...(target.colors ? { colors: Float32Array.from(target.colors) } : {})
    }));
  }
  geometry.refreshBounds();
}

export function translationMatrix(x: number, y: number, z: number): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

export function scaleMatrix(x: number, y: number, z: number): number[] {
  return [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
}

/** Right-handed rotation about a principal axis, column-major. */
export function axisRotationMatrix(axis: "x" | "y" | "z", angle: number): number[] {
  if (!Number.isFinite(angle)) throw new RangeError("Geometry rotation angle must be finite");
  const c = Math.cos(angle), s = Math.sin(angle);
  if (axis === "x") return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
  if (axis === "y") return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function centerGeometry(geometry: Geometry): readonly [number, number, number] {
  const box = geometry.refreshBounds();
  const offset: [number, number, number] = [-(box.min[0] + box.max[0]) / 2, -(box.min[1] + box.max[1]) / 2, -(box.min[2] + box.max[2]) / 2];
  applyGeometryMatrix4(geometry, translationMatrix(offset[0], offset[1], offset[2]));
  return offset;
}

// ── structure: points, non-indexed, merge, clone ─────────────────────────

export function setGeometryFromPoints(geometry: Geometry, internals: GeometryInternals, points: readonly (readonly number[])[]): void {
  if (points.length === 0) throw new RangeError("Geometry.setFromPoints requires at least one point");
  const data = new Float32Array(points.length * 3);
  points.forEach((point, index) => {
    const x = point[0], y = point[1], z = point[2] ?? 0;
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new RangeError(`Geometry.setFromPoints point ${index} must have finite x and y (z defaults to 0)`);
    }
    data.set([x, y, z], index * 3);
  });
  const record = { ...geometryAttributeRecordFromSource("position", { data, itemSize: 3 }), slot: 0 };
  const previous = readGeometryAttributeRecords(geometry);
  const sameCount = geometry.vertexBuffer.vertexCount === points.length;
  // With a different vertex count every other per-vertex attribute and the index describe another mesh, so they are dropped.
  const kept = sameCount ? previous.filter((entry) => entry.semantic !== "position") : previous.filter((entry) => entry.divisor > 0);
  rebuildStreams(geometry, internals, [record, ...kept]);
  if (!sameCount) {
    geometry.replaceIndexBuffer(null);
    geometry.groups = undefined;
    geometry.drawRange = undefined;
    geometry.morphTargets = undefined;
  }
  geometry.refreshBounds();
}

function gatherRecord(record: GeometryAttributeRecord, order: ArrayLike<number>): GeometryAttributeRecord {
  const size = record.bytes.length / record.count;
  const bytes = new Uint8Array(order.length * size);
  for (let i = 0; i < order.length; i += 1) bytes.set(record.bytes.subarray(order[i]! * size, order[i]! * size + size), i * size);
  return { ...record, count: order.length, bytes };
}

function buildGeometry(internals: GeometryInternals, records: readonly GeometryAttributeRecord[], indices: IndexBuffer | null, topology: PrimitiveTopology): Geometry {
  const buffers = createGeometryStreamBuffers(layoutGeometryAttributes(records));
  try {
    return internals.create(buffers[0]!, indices, topology, undefined, buffers.slice(1));
  } catch (error) {
    for (const buffer of buffers) { try { buffer.dispose(); } catch { /* keep the original failure */ } }
    throw error;
  }
}

function copyMetadata(source: Geometry, target: Geometry): void {
  if (source.groups) target.groups = source.groups.map((group) => ({ ...group }));
  if (source.drawRange) target.drawRange = { ...source.drawRange };
  if (source.morphTargets) target.morphTargets = source.morphTargets.map((morph) => ({
    ...morph,
    positions: Float32Array.from(morph.positions),
    ...(morph.normals ? { normals: Float32Array.from(morph.normals) } : {}),
    ...(morph.tangents ? { tangents: Float32Array.from(morph.tangents) } : {}),
    ...(morph.colors ? { colors: Float32Array.from(morph.colors) } : {})
  }));
}

export function cloneGeometry(geometry: Geometry, internals: GeometryInternals): Geometry {
  const records = readGeometryAttributeRecords(geometry);
  const index = geometry.indexBuffer ? geometry.indexBuffer.clone() : null;
  let clone: Geometry;
  try {
    clone = buildGeometry(internals, records, index, geometry.topology);
  } catch (error) {
    index?.dispose();
    throw error;
  }
  for (const stream of geometry.vertexBuffer.format.streams) {
    const hint = geometry.getVertexBuffer(stream.slot).usageHint;
    if (hint !== undefined) clone.getVertexBuffer(stream.slot).usageHint = hint;
  }
  copyMetadata(geometry, clone);
  clone.bounds = { min: [...geometry.bounds.min] as [number, number, number], max: [...geometry.bounds.max] as [number, number, number] };
  return clone;
}

export function geometryToNonIndexed(geometry: Geometry, internals: GeometryInternals): Geometry {
  const index = geometry.indexBuffer;
  if (!index) return cloneGeometry(geometry, internals);
  const order = index.data;
  const records = readGeometryAttributeRecords(geometry).map((record) => record.divisor > 0 ? record : gatherRecord(record, order));
  const result = buildGeometry(internals, records, null, geometry.topology);
  // Groups and the draw range index the same element positions as before.
  if (geometry.groups) result.groups = geometry.groups.map((group) => ({ ...group }));
  if (geometry.drawRange) result.drawRange = { ...geometry.drawRange };
  if (geometry.morphTargets) {
    const baseVertexCount = geometry.vertexBuffer.vertexCount;
    const gather = (values: ArrayLike<number>, itemSize = 3): Float32Array => {
      const out = new Float32Array(order.length * itemSize);
      for (let i = 0; i < order.length; i += 1) {
        for (let axis = 0; axis < itemSize; axis += 1) {
          out[i * itemSize + axis] = values[order[i]! * itemSize + axis] ?? 0;
        }
      }
      return out;
    };
    result.morphTargets = geometry.morphTargets.map((morph) => {
      const colorStride = morph.colors && baseVertexCount > 0 && morph.colors.length === baseVertexCount * 4 ? 4 : 3;
      return {
        ...morph,
        positions: gather(morph.positions),
        ...(morph.normals ? { normals: gather(morph.normals) } : {}),
        ...(morph.tangents ? { tangents: gather(morph.tangents) } : {}),
        ...(morph.colors ? { colors: gather(morph.colors, colorStride) } : {})
      };
    });
  }
  return result;
}

/**
 * Concatenate geometries that share a topology and the same per-vertex
 * attributes. Indices are offset per source; a non-indexed source in an
 * indexed merge contributes 0..n-1.
 */
export function mergeGeometries(geometries: readonly Geometry[], internals: GeometryInternals, useGroups: boolean): Geometry {
  if (geometries.length === 0) throw new RangeError("Geometry.merge requires at least one geometry");
  const first = geometries[0]!;
  const reference = readGeometryAttributeRecords(first);
  if (reference.some((record) => record.divisor > 0)) throw new Error("Geometry.merge does not combine per-instance attributes; delete them first");
  const signature = (records: readonly GeometryAttributeRecord[]): string =>
    records.map((record) => `${record.semantic}:${record.components}:${record.type}:${record.normalized}:${record.integer}`).sort().join("|");
  const expected = signature(reference);
  const sources = geometries.map((geometry, at) => {
    if (geometry.topology !== first.topology) throw new Error(`Geometry.merge: geometry ${at} has topology "${geometry.topology}", expected "${first.topology}"`);
    const records = readGeometryAttributeRecords(geometry);
    if (signature(records) !== expected) throw new Error(`Geometry.merge: geometry ${at} does not have the same vertex attributes as geometry 0`);
    return { geometry, records };
  });
  const indexed = geometries.some((geometry) => geometry.indexBuffer !== null);
  const totalVertices = geometries.reduce((sum, geometry) => sum + geometry.vertexBuffer.vertexCount, 0);

  const merged = reference.map((record) => {
    const size = record.bytes.length / record.count;
    const bytes = new Uint8Array(totalVertices * size);
    let cursor = 0;
    for (const source of sources) {
      const match = source.records.find((candidate) => candidate.semantic === record.semantic)!;
      bytes.set(match.bytes, cursor);
      cursor += match.bytes.length;
    }
    return { ...record, slot: -1, count: totalVertices, bytes };
  });

  let indexBuffer: IndexBuffer | null = null;
  const groups: GeometryGroup[] = [];
  let vertexOffset = 0;
  let elementOffset = 0;
  const indices: number[] = [];
  geometries.forEach((geometry, at) => {
    const vertexCount = geometry.vertexBuffer.vertexCount;
    const source = geometry.indexBuffer?.data;
    const elements = indexed ? (source ? source.length : vertexCount) : vertexCount;
    if (indexed) {
      if (source) for (let i = 0; i < source.length; i += 1) indices.push(source[i]! + vertexOffset);
      else for (let i = 0; i < vertexCount; i += 1) indices.push(i + vertexOffset);
    }
    if (useGroups) groups.push({ start: elementOffset, count: elements, materialIndex: at });
    vertexOffset += vertexCount;
    elementOffset += elements;
  });
  if (indexed) indexBuffer = new IndexBuffer(indices, totalVertices);
  let result: Geometry;
  try {
    result = buildGeometry(internals, merged, indexBuffer, first.topology);
  } catch (error) {
    indexBuffer?.dispose();
    throw error;
  }
  if (useGroups) result.groups = groups;
  return result;
}

// ── serialization ────────────────────────────────────────────────────────

/**
 * A geometry as plain JSON-safe data: every attribute as a number array with its layout, the index, the
 * topology and the draw metadata. Produced by `geometry.toJSON()` and read by `Geometry.fromJSON()`.
 *
 * @example
 * ```ts
 * import { Geometry, type GeometryJSON } from "@aura3d/engine/renderer";
 *
 * const json: GeometryJSON = Geometry.box().toJSON();
 * const copy = Geometry.fromJSON(JSON.parse(JSON.stringify(json)));
 * ```
 */
export interface GeometryJSON {
  readonly kind: "aura-geometry";
  readonly version: 1;
  readonly topology: PrimitiveTopology;
  readonly attributes: readonly {
    readonly name: string;
    readonly itemSize: 1 | 2 | 3 | 4;
    readonly type: GeometryAttributeRecord["type"];
    readonly normalized?: boolean;
    readonly integer?: boolean;
    /** Instances per element for a per-instance attribute; absent for a per-vertex attribute. */
    readonly meshPerAttribute?: number;
    /** Stored component values (raw integers for integer storage), `itemSize` per element. */
    readonly array: readonly number[];
  }[];
  readonly index?: readonly number[];
  /** Preserve explicitly wide indices even when their current values would fit uint16. */
  readonly indexType?: "uint16" | "uint32";
  readonly groups?: readonly GeometryGroup[];
  readonly drawRange?: GeometryDrawRange;
  readonly morphTargets?: readonly {
    readonly name?: string;
    readonly positions: readonly number[];
    readonly normals?: readonly number[];
    readonly tangents?: readonly number[];
    readonly colors?: readonly number[];
  }[];
}

export function geometryToJSON(geometry: Geometry): GeometryJSON {
  const attributes = readGeometryAttributeRecords(geometry).map((record) => {
    // Copy so the view is aligned whatever the record's byte offset is.
    const bytes = record.bytes.slice();
    const values = new TYPED_ARRAYS[record.type](bytes.buffer, 0, record.count * record.components);
    return {
      name: record.name,
      itemSize: record.components,
      type: record.type,
      ...(record.normalized ? { normalized: true } : {}),
      ...(record.integer ? { integer: true } : {}),
      ...(record.divisor > 0 ? { meshPerAttribute: record.divisor } : {}),
      array: Array.from(values)
    };
  });
  const index = geometry.indexBuffer;
  return {
    kind: "aura-geometry",
    version: 1,
    topology: geometry.topology,
    attributes,
    ...(index ? { index: Array.from(index.data) } : {}),
    ...(index?.type === "uint32" ? { indexType: index.type } : {}),
    ...(geometry.groups ? { groups: geometry.groups.map((group) => ({ ...group })) } : {}),
    ...(geometry.drawRange ? { drawRange: { ...geometry.drawRange } } : {}),
    ...(geometry.morphTargets ? { morphTargets: geometry.morphTargets.map((morph) => ({
      ...(morph.name !== undefined ? { name: morph.name } : {}),
      positions: Array.from(morph.positions),
      ...(morph.normals ? { normals: Array.from(morph.normals) } : {}),
      ...(morph.tangents ? { tangents: Array.from(morph.tangents) } : {}),
      ...(morph.colors ? { colors: Array.from(morph.colors) } : {})
    })) } : {})
  };
}

export function geometryFromJSON(json: GeometryJSON, internals: GeometryInternals): Geometry {
  const isList = (value: unknown): boolean => Array.isArray(value);
  if (!json || json.kind !== "aura-geometry" || json.version !== 1 || !isList(json.attributes)) {
    throw new TypeError('Geometry.fromJSON requires data produced by geometry.toJSON() (kind "aura-geometry", version 1)');
  }
  if (json.topology !== "triangles" && json.topology !== "lines" && json.topology !== "points") throw new TypeError("Geometry.fromJSON: unknown topology");
  const records = json.attributes.map((entry) => {
    const TypedArray = (TYPED_ARRAYS as Partial<Record<string, typeof TYPED_ARRAYS[keyof typeof TYPED_ARRAYS]>>)[entry.type];
    if (!TypedArray) throw new TypeError(`Geometry.fromJSON: attribute "${entry.name}" has an unknown type`);
    if (!isList(entry.array)) throw new TypeError(`Geometry.fromJSON: attribute "${entry.name}" has no array`);
    return geometryAttributeRecordFromSource(entry.name, {
      ...(entry.type === "float16"
        ? { storage: "float16" as const, data: entry.array.map(fromHalfFloat) }
        : { data: TypedArray.from(entry.array) }),
      itemSize: entry.itemSize,
      ...(entry.normalized ? { normalized: true } : {}),
      ...(entry.integer ? { integer: true } : {}),
      ...(entry.meshPerAttribute ? { meshPerAttribute: entry.meshPerAttribute } : {})
    });
  });
  const position = records.find((record) => record.semantic === "position");
  if (!position) throw new TypeError("Geometry.fromJSON: a position attribute is required");
  const index = json.index ? new IndexBuffer(json.index, position.count, json.indexType) : null;
  let geometry: Geometry;
  try {
    geometry = buildGeometry(internals, records, index, json.topology);
  } catch (error) {
    index?.dispose();
    throw error;
  }
  if (json.groups) geometry.groups = json.groups.map((group) => ({ ...group }));
  if (json.drawRange) geometry.drawRange = { ...json.drawRange };
  if (json.morphTargets) geometry.morphTargets = json.morphTargets.map((morph) => ({
    ...(morph.name !== undefined ? { name: morph.name } : {}),
    positions: Float32Array.from(morph.positions),
    ...(morph.normals ? { normals: Float32Array.from(morph.normals) } : {}),
    ...(morph.tangents ? { tangents: Float32Array.from(morph.tangents) } : {}),
    ...(morph.colors ? { colors: Float32Array.from(morph.colors) } : {})
  }));
  return geometry;
}
