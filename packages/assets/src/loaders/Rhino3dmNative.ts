/**
 * Bounded, independently authored reader for Rhino 3DM (openNURBS) archives.
 *
 * The layout follows the public openNURBS sources (`opennurbs_archive.cpp`,
 * `opennurbs_mesh.cpp`, `opennurbs_brep_io.cpp`, `opennurbs_3dm_attributes.cpp`,
 * `opennurbs_material.cpp`, `opennurbs_layer.cpp`, `opennurbs_instance.cpp`).
 * It reads what Aura3D can render and reports the rest:
 *
 * - Archive versions 4 and 50, 60, 70, 80 (Rhino 4 to 8); older archives are refused.
 * - Model unit system and custom meters-per-unit from the settings table.
 * - Materials (name, diffuse colour, shine, transparency) and layers (render
 *   material, visibility).
 * - Mesh objects (`ON_Mesh` chunk versions 1 and 3) with vertices, quad and
 *   triangle faces, normals, texture coordinates and vertex colours, including
 *   zlib-compressed buffers verified by their CRC32.
 * - Brep objects through the render meshes cached on their faces, and extrusions
 *   through their mesh cache (Rhino 6 and later); geometry saved without render
 *   meshes is reported, never tessellated.
 * - Instance definitions (blocks) and nested instance references, expanded
 *   with their transforms.
 * - Object name, material source, visibility and layer.
 *
 * Curves, points, annotations, SubD, extrusions, lights and other object types,
 * material textures, hidden objects, and objects on hidden layers are counted in
 * `unsupportedObjects`; the loader turns those counts into diagnostics.
 *
 * Compressed mesh buffers and leaf chunks (class ids, units) are checked against
 * their stored CRC32; any truncated, out-of-bounds or corrupt structure throws a
 * `RhinoImportError`. Allocations are bounded by the
 * `RhinoImportLimits` the loader passes in.
 */
import { RhinoImportError, type RhinoDecoder, type RhinoImportLimits, type RhinoMaterialData, type RhinoMeshData, type RhinoObjectData } from "./RhinoLoader.js";

const TCODE_SHORT = 0x80000000;
const TCODE_CRC = 0x8000;
const TCODE_ENDOFFILE = 0x00007fff;
const TCODE_ENDOFTABLE = 0xffffffff;
const TCODE_PROPERTIES_TABLE = 0x10000014;
const TCODE_SETTINGS_TABLE = 0x10000015;
const TCODE_MATERIAL_TABLE = 0x10000010;
const TCODE_LAYER_TABLE = 0x10000011;
const TCODE_OBJECT_TABLE = 0x10000013;
const TCODE_INSTANCE_DEFINITION_TABLE = 0x10000021;
const TCODE_PROPERTIES_OPENNURBS_VERSION = 0xa0000026;
const TCODE_SETTINGS_UNITSANDTOLS = 0x20008031;
const TCODE_MATERIAL_RECORD = 0x20008040;
const TCODE_LAYER_RECORD = 0x20008050;
const TCODE_OBJECT_RECORD = 0x20008070;
const TCODE_OBJECT_RECORD_TYPE = 0x82000071;
const TCODE_OBJECT_RECORD_ATTRIBUTES = 0x02008072;
const TCODE_INSTANCE_DEFINITION_RECORD = 0x20008076;
const TCODE_OPENNURBS_CLASS = 0x00027ffa;
const TCODE_OPENNURBS_CLASS_UUID = 0x0002fffb;
const TCODE_OPENNURBS_CLASS_DATA = 0x0002fffc;
const TCODE_ANONYMOUS_CHUNK = 0x40008000;
const TCODE_MODEL_ATTRIBUTES_CHUNK = 0x40008002;

// openNURBS class ids (ON_OBJECT_IMPLEMENT).
const CLASS_MESH = "4ed7d4e4-e947-11d3-bfe5-0010830122f0";
const CLASS_BREP = "60b5dbc5-e660-11d3-bfe4-0010830122f0";
const CLASS_INSTANCE_REF = "f9cfb638-b9d4-4340-87e3-c56e7865d96a";
const CLASS_EXTRUSION = "36f53175-72b8-4d47-bf1f-b4e6fc24f4b9";
/** ON_MeshCache ids (ON_MeshCache::RenderMeshId / AnyMeshId) whose meshes are drawn. */
const RENDER_MESH_IDS = new Set(["f5e3baa9-a7a2-49fd-b8a1-66eb274a5f91", "a82c0f1b-13e8-4dec-ad35-d3ddd277203c"]);
const CLASS_LAYER = "95809813-e985-11d3-bfe5-0010830122f0";
const CLASS_MATERIAL = "60b5dbbc-e660-11d3-bfe4-0010830122f0";
const CLASS_INSTANCE_DEFINITION = "26f8bff6-2618-417f-a158-153d64a94989";
const CLASS_NAMES: Readonly<Record<string, string>> = {
  "f09ba4d9-455b-42c3-ba3b-e6ccacef853b": "SubD",
  "2488f347-f8fa-11d3-bfec-0010830122f0": "point cloud",
  "c3101a1d-f157-11d3-bfe7-0010830122f0": "point",
  "4ed7d4db-e947-11d3-bfe5-0010830122f0": "curve",
  "4ed7d4e6-e947-11d3-bfe5-0010830122f0": "curve",
  "cf33be2a-09b4-11d4-bffb-0010830122f0": "curve",
  "4ed7d4dd-e947-11d3-bfe5-0010830122f0": "curve",
  "4ed7d4e0-e947-11d3-bfe5-0010830122f0": "curve",
  "4ed7d4de-e947-11d3-bfe5-0010830122f0": "NURBS surface",
  "4ed7d4df-e947-11d3-bfe5-0010830122f0": "plane surface",
  "a16220d3-163b-11d4-8000-0010830122f0": "revolution surface",
  "c4cd5359-446d-4690-9ff5-29059732472b": "sum surface",
  "85a08513-f383-11d3-bfe7-0010830122f0": "light",
  "0559733b-5332-49d1-a936-0532ac76ade5": "hatch",
  "4f0f51fb-35d0-9998-4865-9721d6d2c6a9": "annotation",
  "e550882b-f44d-4154-a1ef-6e50cbbbf543": "annotation",
  "d417786b-f6cd-4f12-9e1f-063f414dbeb6": "annotation",
  "fc749c2f-4c00-41fd-9840-26d94f047ad3": "annotation",
  "03124828-4c9b-4d28-9a82-664ddde7a14f": "annotation",
  "d46767ba-7e8f-4d9d-9a92-66050219a5b9": "annotation",
  "945bf594-6ff9-4f5c-bfc0-b3af528f29d2": "annotation"
};

/** ON::LengthUnitSystem values to meters. */
const UNIT_METERS: Readonly<Record<number, number>> = {
  1: 1e-6, 2: 1e-3, 3: 1e-2, 4: 1, 5: 1e3, 6: 2.54e-8, 7: 2.54e-5, 8: 0.0254, 9: 0.3048, 10: 1609.344,
  12: 1e-10, 13: 1e-9, 14: 0.1, 15: 10, 16: 100, 17: 1e6, 18: 1e9, 19: 0.9144, 20: 0.0254 / 72, 21: 0.0254 / 6,
  22: 1852, 23: 1.495978707e11, 24: 9.4607304725808e15, 25: 3.08567758e16
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
/** zlib CRC-32, the checksum openNURBS stores for chunks and compressed buffers. */
export function crc32(bytes: Uint8Array, seed = 0): number {
  let c = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function fail(code: string, message: string): never { throw new RhinoImportError(code, message); }

/** A bounded little-endian cursor over one chunk's content. */
class Cursor {
  readonly view: DataView;
  constructor(readonly bytes: Uint8Array, public offset = 0, readonly end = bytes.length) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  need(size: number): void {
    if (!Number.isSafeInteger(size) || size < 0 || this.offset + size > this.end) fail("RHINO_TRUNCATED", "3DM archive data is truncated or exceeds its chunk.");
  }
  u8(): number { this.need(1); return this.bytes[this.offset++]!; }
  i16(): number { this.need(2); const v = this.view.getInt16(this.offset, true); this.offset += 2; return v; }
  u32(): number { this.need(4); const v = this.view.getUint32(this.offset, true); this.offset += 4; return v; }
  i32(): number { this.need(4); const v = this.view.getInt32(this.offset, true); this.offset += 4; return v; }
  i64(): number {
    this.need(8);
    const v = Number(this.view.getBigInt64(this.offset, true));
    this.offset += 8;
    if (!Number.isSafeInteger(v)) fail("RHINO_BAD_CHUNK", "3DM chunk value is out of range.");
    return v;
  }
  f32(): number { this.need(4); const v = this.view.getFloat32(this.offset, true); this.offset += 4; return v; }
  f64(): number { this.need(8); const v = this.view.getFloat64(this.offset, true); this.offset += 8; return v; }
  take(size: number): Uint8Array { this.need(size); const v = this.bytes.subarray(this.offset, this.offset + size); this.offset += size; return v; }
  skip(size: number): void { this.need(size); this.offset += size; }
  uuid(): string {
    const d1 = this.u32(), d2 = this.view.getUint16(this.offset, true), d3 = this.view.getUint16(this.offset + 2, true);
    this.skip(4);
    const d4 = this.take(8);
    const hex = (value: number, width: number) => value.toString(16).padStart(width, "0");
    const tail = Array.from(d4, (b) => hex(b, 2)).join("");
    return `${hex(d1, 8)}-${hex(d2, 4)}-${hex(d3, 4)}-${tail.slice(0, 4)}-${tail.slice(4)}`;
  }
  /** ON_wString: UTF-16 element count including the terminator, then the elements. */
  wstring(maxBytes: number): string {
    const count = this.u32();
    if (count === 0) return "";
    if (count * 2 > maxBytes) fail("RHINO_METADATA_LIMIT", "3DM string exceeds the metadata byte limit.");
    const units = this.take(count * 2);
    const text = new TextDecoder("utf-16le").decode(units.subarray(0, units.length - 2));
    return text;
  }
  /** Read3dmChunkVersion: one byte holding major (high nibble) and minor (low nibble). */
  version(): [number, number] { const v = this.u8(); return [v >> 4, v & 15]; }
}

interface Chunk { readonly typecode: number; readonly value: number; readonly start: number; readonly end: number; readonly long: boolean }

interface ArchiveState {
  readonly bytes: Uint8Array;
  readonly lengthBytes: 4 | 8;
  readonly archiveVersion: number;
  readonly checkCrc: boolean;
  opennurbsVersion: number;
  readonly limits: RhinoImportLimits;
  readonly signal?: AbortSignal;
  metadataBytes: number;
}

/** Read one chunk header at the cursor and, for a long chunk, verify its bounds and CRC. */
function readChunk(state: ArchiveState, cursor: Cursor): Chunk {
  const typecode = cursor.u32();
  const value = state.lengthBytes === 8 ? cursor.i64() : cursor.i32();
  const long = (typecode & TCODE_SHORT) === 0;
  const start = cursor.offset;
  if (!long) return { typecode, value, start, end: start, long };
  if (value < 0 || start + value > cursor.end) fail("RHINO_BAD_CHUNK", `3DM chunk 0x${typecode.toString(16)} exceeds its parent.`);
  const end = start + value;
  return { typecode, value, start, end, long };
}

/**
 * Verify the CRC32 of a leaf chunk. openNURBS accumulates a chunk's CRC only over the bytes it
 * reads directly (nested chunks carry their own), so only chunks with no children can be checked
 * without decoding their whole structure.
 */
function verifyLeaf(state: ArchiveState, cursor: Cursor, chunk: Chunk): void {
  if (!state.checkCrc || !(chunk.typecode & TCODE_CRC) || chunk.value < 4) return;
  if (crc32(cursor.bytes.subarray(chunk.start, chunk.end - 4)) !== cursor.view.getUint32(chunk.end - 4, true)) {
    fail("RHINO_BAD_CRC", `3DM chunk 0x${chunk.typecode.toString(16)} failed its CRC check.`);
  }
}

/** A cursor over a long chunk's content, excluding its trailing CRC. */
function contentOf(state: ArchiveState, parent: Cursor, chunk: Chunk): Cursor {
  const crc = state.checkCrc && (chunk.typecode & TCODE_CRC) && chunk.value >= 4 ? 4 : 0;
  return new Cursor(parent.bytes, chunk.start, chunk.end - crc);
}

function expectChunk(state: ArchiveState, cursor: Cursor, typecode: number): Cursor {
  const chunk = readChunk(state, cursor);
  if (chunk.typecode !== typecode || !chunk.long) fail("RHINO_BAD_CHUNK", `Expected 3DM chunk 0x${typecode.toString(16)}, found 0x${chunk.typecode.toString(16)}.`);
  cursor.offset = chunk.end;
  return contentOf(state, cursor, chunk);
}

/** BeginRead3dmChunk(TCODE_ANONYMOUS_CHUNK, &major, &minor): a chunk whose content starts with two ints. */
function versionedChunk(state: ArchiveState, cursor: Cursor, typecode = TCODE_ANONYMOUS_CHUNK): { content: Cursor; major: number; minor: number } {
  const content = expectChunk(state, cursor, typecode);
  const major = content.i32(), minor = content.i32();
  return { content, major, minor };
}

function skipChunk(state: ArchiveState, cursor: Cursor): void {
  const chunk = readChunk(state, cursor);
  cursor.offset = chunk.end;
}

/** WriteObject: a TCODE_OPENNURBS_CLASS chunk holding the class uuid and the class data. */
function readObject(state: ArchiveState, cursor: Cursor): { classId: string; data: Cursor } {
  const object = expectChunk(state, cursor, TCODE_OPENNURBS_CLASS);
  const uuidChunk = readChunk(state, object);
  if (uuidChunk.typecode !== TCODE_OPENNURBS_CLASS_UUID) fail("RHINO_BAD_CHUNK", "3DM object has no class id.");
  verifyLeaf(state, object, uuidChunk);
  object.offset = uuidChunk.end;
  const classId = contentOf(state, object, uuidChunk).uuid();
  const data = expectChunk(state, object, TCODE_OPENNURBS_CLASS_DATA);
  return { classId, data };
}

/** ReadModelComponentAttributes: status byte per attribute (0 absent, 1 present, 2 cleared). */
function readModelComponentAttributes(state: ArchiveState, cursor: Cursor): { id?: string; index?: number; name?: string } {
  const { content, major } = versionedChunk(state, cursor, TCODE_MODEL_ATTRIBUTES_CHUNK);
  if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM model component attributes version.");
  const result: { id?: string; index?: number; name?: string } = {};
  if (content.u8() === 1) content.skip(12);
  if (content.u8() === 1) result.id = content.uuid();
  if (content.u8() === 1) content.skip(4);
  if (content.u8() === 1) result.index = content.i32();
  if (content.u8() === 1) result.name = charge(state, content.wstring(state.limits.maxMetadataBytes));
  return result;
}

/** ON_ModelComponent::ReadModelComponentAttributes: write bits, then id, parent id, index, name, status. */
function readComponentAttributes(state: ArchiveState, cursor: Cursor): { id?: string; index?: number; name?: string } {
  const { content, major } = versionedChunk(state, cursor);
  if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM component attributes version.");
  const bits = content.u32();
  const result: { id?: string; index?: number; name?: string } = {};
  if (bits & 1) result.id = content.uuid();
  if (bits & 2) content.uuid();
  if (bits & 4) result.index = content.i32();
  if (bits & 8) result.name = charge(state, content.wstring(state.limits.maxMetadataBytes));
  return result;
}

function charge(state: ArchiveState, value: string): string {
  state.metadataBytes += value.length * 2 + 16;
  if (state.metadataBytes > state.limits.maxMetadataBytes) fail("RHINO_METADATA_LIMIT", "3DM metadata exceeds its configured byte limit.");
  return value;
}

async function inflate(compressed: Uint8Array, size: number): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "function") fail("RHINO_DECODER_REQUIRED", "Compressed 3DM buffers need DecompressionStream support.");
  const reader = new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const out = new Uint8Array(size);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > size) fail("RHINO_BAD_COMPRESSION", "3DM compressed buffer inflates past its declared size.");
      out.set(value, length);
      length += value.length;
    }
  } catch (error) {
    if (error instanceof RhinoImportError) throw error;
    fail("RHINO_BAD_COMPRESSION", "3DM compressed buffer is not a valid zlib stream.");
  } finally {
    reader.releaseLock();
  }
  if (length !== size) fail("RHINO_BAD_COMPRESSION", "3DM compressed buffer is shorter than its declared size.");
  return out;
}

/** ReadCompressedBuffer: size, CRC32 of the uncompressed bytes, method 0 (raw) or 1 (zlib chunk). */
async function readCompressedBuffer(state: ArchiveState, cursor: Cursor, expected: number): Promise<Uint8Array | undefined> {
  const size = cursor.u32();
  if (size === 0) return undefined;
  if (size !== expected) fail("RHINO_BAD_MESH", "3DM mesh buffer size does not match its vertex count.");
  const crc = cursor.u32(), method = cursor.u8();
  let data: Uint8Array;
  if (method === 0) data = cursor.take(size);
  else if (method === 1) {
    const chunk = expectChunk(state, cursor, TCODE_ANONYMOUS_CHUNK);
    data = await inflate(chunk.take(chunk.end - chunk.offset), size);
  } else fail("RHINO_BAD_COMPRESSION", "Unknown 3DM buffer compression method.");
  if (crc32(data) !== crc) fail("RHINO_BAD_CRC", "3DM compressed buffer failed its CRC check.");
  return data;
}

function floats(bytes: Uint8Array | undefined, width: number, count: number): number[][] | undefined {
  if (!bytes) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rows: number[][] = new Array(count);
  for (let i = 0; i < count; i++) {
    const row = new Array<number>(width);
    for (let j = 0; j < width; j++) {
      const value = view.getFloat32((i * width + j) * 4, true);
      if (!Number.isFinite(value)) fail("RHINO_BAD_MESH", "3DM mesh contains a non-finite value.");
      row[j] = value;
    }
    rows[i] = row;
  }
  return rows;
}

/** ON_Color bytes are red, green, blue and transparency (0 is opaque). */
function colors(bytes: Uint8Array | undefined, count: number): [number, number, number, number][] | undefined {
  if (!bytes) return undefined;
  return Array.from({ length: count }, (_, i) => [bytes[i * 4]! / 255, bytes[i * 4 + 1]! / 255, bytes[i * 4 + 2]! / 255, 1 - bytes[i * 4 + 3]! / 255]);
}

interface Budget { vertices: number; faces: number }

/** ON_Mesh::Read for chunk major versions 1 (uncompressed) and 3 (compressed). */
async function readMesh(state: ArchiveState, data: Cursor, budget: Budget): Promise<RhinoMeshData> {
  const [major] = data.version();
  if (major !== 1 && major !== 3) fail("RHINO_UNSUPPORTED_VERSION", `Unsupported 3DM mesh version ${major}.`);
  const vcount = data.i32(), fcount = data.i32();
  if (vcount < 0 || fcount < 0) fail("RHINO_BAD_MESH", "3DM mesh has a negative vertex or face count.");
  budget.vertices += vcount; budget.faces += fcount;
  if (budget.vertices > state.limits.maxVertices || budget.faces > state.limits.maxFaces) fail("RHINO_GEOMETRY_LIMIT", "Decoded 3DM geometry exceeds limits.");
  data.skip(4 * 16 + 16); // packed texture and surface domains, surface scale
  data.skip(16 * 4); // vertex, normal and texture bounding boxes
  data.i32(); // closed state
  if (data.u8()) skipChunk(state, data); // mesh parameters
  for (let i = 0; i < 4; i++) if (data.u8()) skipChunk(state, data); // curvature statistics
  const indexSize = data.i32();
  if (indexSize !== 1 && indexSize !== 2 && indexSize !== 4 && fcount > 0) fail("RHINO_BAD_MESH", "3DM mesh face index size is invalid.");
  const faces: ([number, number, number] | [number, number, number, number])[] = new Array(fcount);
  for (let i = 0; i < fcount; i++) {
    const vi = [0, 0, 0, 0].map(() => indexSize === 1 ? data.u8() : indexSize === 2 ? data.i16() & 0xffff : data.u32());
    if (vi.some((index) => index >= vcount)) fail("RHINO_BAD_FACE", "3DM mesh face references a missing vertex.");
    faces[i] = vi[2] === vi[3] ? [vi[0]!, vi[1]!, vi[2]!] : vi as [number, number, number, number];
  }
  let positions: Uint8Array | undefined, normals: Uint8Array | undefined, texcoords: Uint8Array | undefined, vertexColors: Uint8Array | undefined;
  if (major === 3) {
    if (vcount > 0) {
      positions = await readCompressedBuffer(state, data, vcount * 12);
      normals = await readCompressedBuffer(state, data, vcount * 12);
      texcoords = await readCompressedBuffer(state, data, vcount * 8);
      await readCompressedBuffer(state, data, vcount * 16); // principal curvatures
      vertexColors = await readCompressedBuffer(state, data, vcount * 4);
    }
  } else {
    const array = (width: number): Uint8Array | undefined => {
      const count = data.i32();
      if (count === 0) return undefined;
      if (count !== vcount) fail("RHINO_BAD_MESH", "3DM mesh array length does not match its vertex count.");
      return data.take(count * width);
    };
    positions = array(12); normals = array(12); texcoords = array(8); array(16); vertexColors = array(4);
  }
  if (!positions || vcount < 3 || fcount < 1) fail("RHINO_BAD_MESH", "3DM mesh has no vertices or faces.");
  const uv = floats(texcoords, 2, vcount);
  return {
    positions: floats(positions, 3, vcount) as unknown as RhinoMeshData["positions"],
    faces,
    ...(normals ? { normals: floats(normals, 3, vcount) as unknown as RhinoMeshData["normals"] } : {}),
    // Rhino texture space has v up; glTF has v down.
    ...(uv ? { texcoords: uv.map(([u, v]) => [u!, 1 - v!] as const) } : {}),
    ...(vertexColors ? { colors: colors(vertexColors, vcount) } : {})
  };
}

/** ON_Brep::Read up to its per-face render meshes (chunk version 3.1 and later). */
async function readBrepRenderMeshes(state: ArchiveState, data: Cursor, budget: Budget): Promise<RhinoMeshData[] | undefined> {
  const [major, minor] = data.version();
  if (major !== 3 || minor < 1) return undefined;
  for (let i = 0; i < 8; i++) skipChunk(state, data); // 2d curves, 3d curves, surfaces, vertices, edges, trims, loops, faces
  data.skip(48); // bounding box
  const meshes = expectChunk(state, data, TCODE_ANONYMOUS_CHUNK);
  const result: RhinoMeshData[] = [];
  while (meshes.offset < meshes.end) {
    if (!meshes.u8()) continue;
    const object = readObject(state, meshes);
    if (object.classId !== CLASS_MESH) fail("RHINO_BAD_OBJECT", "3DM Brep render mesh is not a mesh.");
    result.push(await readMesh(state, object.data, budget));
  }
  return result;
}

/**
 * ON_Extrusion::Read: profile object, path line, domains, up vector, end normals, profile count, caps,
 * then (chunk version 1.3, Rhino 6 and later) the ON_MeshCache holding its render meshes.
 */
async function readExtrusionMeshes(state: ArchiveState, data: Cursor, budget: Budget): Promise<RhinoMeshData[] | undefined> {
  const { content, major, minor } = versionedChunk(state, data);
  if (major !== 1 || minor < 3) return undefined;
  skipChunk(state, content); // profile curve object
  content.skip(48 + 16 + 24); // path line, path parameter interval, up vector
  content.skip(2); // have end normals
  content.skip(48 + 16 + 1 + 4 + 2); // end normals, path domain, transposed, profile count, caps
  const cache = versionedChunk(state, content);
  if (cache.major !== 1) return undefined;
  const meshes: RhinoMeshData[] = [];
  const fallback: RhinoMeshData[] = [];
  while (cache.content.offset < cache.content.end) {
    if (!cache.content.u8()) break;
    const item = versionedChunk(state, cache.content).content;
    const id = item.uuid();
    const object = readObject(state, item);
    if (object.classId !== CLASS_MESH) continue;
    (RENDER_MESH_IDS.has(id) ? meshes : fallback).push(await readMesh(state, object.data, budget));
  }
  return meshes.length ? meshes : fallback;
}

interface Attributes {
  id: string;
  name?: string;
  layer: number;
  materialIndex: number;
  /** ON::object_material_source: 0 layer, 1 object, 3 parent. */
  materialSource: number;
  visible: boolean;
  /** ON::object_mode: 3 is an instance-definition member. */
  mode: number;
}

/** ON_3dmObjectAttributes::Read (the V5 item-id layout used by all current archives). */
function readAttributes(state: ArchiveState, content: Cursor): Attributes {
  const [major] = content.version();
  const attributes: Attributes = { id: content.uuid(), layer: content.i32(), materialIndex: -1, materialSource: 0, visible: true, mode: 0 };
  if (major === 1) {
    // Legacy layout: uuid, layer, material, colour...
    attributes.materialIndex = content.i32();
    return attributes;
  }
  if (major !== 2) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM object attributes version.");
  for (let item = content.u8(); item !== 0 && item <= 16; item = content.u8()) {
    switch (item) {
      case 1: attributes.name = charge(state, content.wstring(state.limits.maxMetadataBytes)); break;
      case 2: charge(state, content.wstring(state.limits.maxMetadataBytes)); break;
      case 3: content.i32(); break;
      case 4: attributes.materialIndex = content.i32(); break;
      case 5: skipChunk(state, content); break;
      case 6: case 7: content.skip(4); break;
      case 8: content.skip(8); break;
      case 9: content.u8(); break;
      case 10: content.i32(); break;
      case 11: attributes.visible = content.u8() !== 0; break;
      case 12: attributes.mode = content.u8(); break;
      case 13: case 14: case 15: content.u8(); break;
      case 16: attributes.materialSource = content.u8(); break;
      default: fail("RHINO_BAD_OBJECT", "3DM object attributes contain an invalid item.");
    }
  }
  return attributes;
}

function readMaterial(state: ArchiveState, data: Cursor): RhinoMaterialData & { textures: number } {
  const linear = (channel: number) => { const c = channel / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  let name: string | undefined;
  let body = data;
  if (state.archiveVersion >= 60 && state.opennurbsVersion >= 2348833910) {
    const chunk = versionedChunk(state, data);
    if (chunk.major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM material version.");
    body = chunk.content;
    name = readComponentAttributes(state, body).name;
    body.uuid();
  } else {
    const [major] = data.version();
    if (major !== 2) return { textures: 0 };
    body = versionedChunk(state, data).content;
    body.uuid(); body.i32();
    name = charge(state, body.wstring(state.limits.maxMetadataBytes));
    body.uuid();
  }
  const read = () => { const c = body.take(4); return [c[0]!, c[1]!, c[2]!] as const; };
  read(); const diffuse = read(); read(); read(); read(); read();
  body.f64(); body.f64();
  const shine = body.f64(), transparency = body.f64();
  let textures = 0;
  const texturesChunk = versionedChunk(state, body);
  if (texturesChunk.major === 1) textures = Math.max(0, texturesChunk.content.i32());
  const clamp = (value: number) => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  return {
    ...(name ? { name } : {}),
    diffuse: [linear(diffuse[0]), linear(diffuse[1]), linear(diffuse[2])],
    shininess: clamp(shine / 255),
    transparency: clamp(transparency),
    textures
  };
}

function readLayer(data: Cursor): { material: number; visible: boolean } {
  const [major, minor] = data.version();
  if (major !== 1) return { material: -1, visible: true };
  const mode = data.i32();
  data.i32(); data.i32();
  const material = data.i32();
  data.i32(); data.skip(4); data.skip(4 + 16);
  const nameCount = data.u32();
  data.skip(nameCount * 2);
  let visible = mode !== 1;
  if (minor >= 1) visible = data.u8() !== 0 && visible;
  return { material, visible };
}

function readInstanceDefinition(state: ArchiveState, data: Cursor): { id: string; name?: string; objects: string[] } {
  const uuids = (cursor: Cursor): string[] => {
    const count = cursor.i32();
    if (count < 0 || count > state.limits.maxObjects) fail("RHINO_OBJECT_LIMIT", "3DM instance definition exceeds the object limit.");
    return Array.from({ length: count }, () => cursor.uuid());
  };
  const peek = new Cursor(data.bytes, data.offset, data.end);
  const v6 = state.archiveVersion >= 70 || (state.archiveVersion === 60 && state.opennurbsVersion > 2348834153 && peek.u32() === TCODE_ANONYMOUS_CHUNK);
  if (v6) {
    const { content, major } = versionedChunk(state, data);
    if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM instance definition version.");
    const component = readModelComponentAttributes(state, content);
    content.u32();
    skipChunk(state, content); // unit system
    for (let i = 0; i < 3; i++) charge(state, content.wstring(state.limits.maxMetadataBytes));
    content.skip(48);
    const objects = content.u8() ? uuids(content) : [];
    if (!component.id) fail("RHINO_BAD_PARENT", "3DM instance definition has no id.");
    return { id: component.id, ...(component.name ? { name: component.name } : {}), objects };
  }
  const [major] = data.version();
  if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM instance definition version.");
  const id = data.uuid();
  const objects = uuids(data);
  const name = charge(state, data.wstring(state.limits.maxMetadataBytes));
  return { id, ...(name ? { name } : {}), objects };
}

type Entry =
  | { kind: "mesh"; attributes: Attributes; meshes: RhinoMeshData[] }
  | { kind: "reference"; attributes: Attributes; definition: string; transform: number[] };

/**
 * Create the built-in 3DM decoder. It is the default decoder of `RhinoLoader`
 * and of the `rhino` built-in model format, so `model(assets.x)` loads `.3dm`
 * files with no registration and no WebAssembly.
 */
export function createNative3dmDecoder(): RhinoDecoder {
  return {
    async decode(bytes, { limits, signal, archiveVersion }) {
      if (archiveVersion !== 4 && archiveVersion < 50) fail("RHINO_UNSUPPORTED_VERSION", `3DM archive version ${archiveVersion} is not supported; save as Rhino 4 or later.`);
      const state: ArchiveState = {
        bytes, lengthBytes: archiveVersion >= 50 ? 8 : 4, archiveVersion, checkCrc: archiveVersion >= 50,
        opennurbsVersion: 0, limits, signal, metadataBytes: 0
      };
      const file = new Cursor(bytes, 32);
      let metersPerUnit = 1e-3; // openNURBS default: millimeters.
      const materials: (RhinoMaterialData & { textures: number })[] = [];
      const layers: { material: number; visible: boolean }[] = [];
      const definitions = new Map<string, { name?: string; objects: string[] }>();
      const entries = new Map<string, Entry>();
      const order: string[] = [];
      const unsupported = new Map<string, number>();
      const report = (type: string, count = 1) => unsupported.set(type, (unsupported.get(type) ?? 0) + count);
      const budget: Budget = { vertices: 0, faces: 0 };
      let records = 0;
      const records$ = () => { if (++records > limits.maxObjects + limits.maxMaterials + 65_536) fail("RHINO_OBJECT_LIMIT", "3DM tables exceed configured limits."); };
      const table = async (content: Cursor, recordType: number, read: (record: Cursor) => Promise<void> | void) => {
        while (content.offset < content.end) {
          const record = readChunk(state, content);
          content.offset = record.end;
          if (record.typecode === TCODE_ENDOFTABLE) break;
          if (record.typecode !== recordType || !record.long) continue;
          signal?.throwIfAborted();
          records$();
          await read(contentOf(state, content, record));
        }
      };
      let sawEnd = false;
      while (file.offset < file.end) {
        const chunk = readChunk(state, file);
        file.offset = chunk.end;
        if (chunk.typecode === TCODE_ENDOFFILE) { sawEnd = true; break; }
        if (!chunk.long) continue;
        const content = contentOf(state, file, chunk);
        switch (chunk.typecode) {
          case TCODE_PROPERTIES_TABLE:
            while (content.offset < content.end) {
              const property = readChunk(state, content);
              content.offset = property.end;
              if (property.typecode === TCODE_PROPERTIES_OPENNURBS_VERSION) state.opennurbsVersion = property.value;
              if (property.typecode === TCODE_ENDOFTABLE) break;
            }
            break;
          case TCODE_SETTINGS_TABLE:
            while (content.offset < content.end) {
              const setting = readChunk(state, content);
              content.offset = setting.end;
              if (setting.typecode === TCODE_ENDOFTABLE) break;
              if (setting.typecode !== TCODE_SETTINGS_UNITSANDTOLS || !setting.long) continue;
              verifyLeaf(state, content, setting);
              const units = contentOf(state, content, setting);
              const version = units.i32();
              if (version < 100 || version >= 200) continue;
              const system = units.i32();
              units.skip(24);
              let custom = Number.NaN;
              if (version >= 101) { units.skip(8); if (version >= 102) custom = units.f64(); }
              const scale = system === 11 ? custom : UNIT_METERS[system];
              if (system === 0) metersPerUnit = 1;
              else if (scale === undefined || !Number.isFinite(scale) || scale <= 0) fail("RHINO_BAD_UNITS", "Unsupported 3DM document units.");
              else metersPerUnit = scale;
            }
            break;
          case TCODE_MATERIAL_TABLE:
            await table(content, TCODE_MATERIAL_RECORD, (record) => {
              const object = readObject(state, record);
              if (object.classId !== CLASS_MATERIAL) fail("RHINO_BAD_MATERIAL", "3DM material record is not a material.");
              if (materials.length >= limits.maxMaterials) fail("RHINO_OBJECT_LIMIT", "3DM materials exceed configured limits.");
              materials.push(readMaterial(state, object.data));
            });
            break;
          case TCODE_LAYER_TABLE:
            await table(content, TCODE_LAYER_RECORD, (record) => {
              const object = readObject(state, record);
              if (object.classId !== CLASS_LAYER) fail("RHINO_BAD_OBJECT", "3DM layer record is not a layer.");
              layers.push(readLayer(object.data));
            });
            break;
          case TCODE_INSTANCE_DEFINITION_TABLE:
            await table(content, TCODE_INSTANCE_DEFINITION_RECORD, (record) => {
              const object = readObject(state, record);
              if (object.classId !== CLASS_INSTANCE_DEFINITION) fail("RHINO_BAD_PARENT", "3DM instance definition record is invalid.");
              const definition = readInstanceDefinition(state, object.data);
              definitions.set(definition.id, definition);
            });
            break;
          case TCODE_OBJECT_TABLE:
            await table(content, TCODE_OBJECT_RECORD, async (record) => {
              let object: { classId: string; data: Cursor } | undefined, attributes: Attributes | undefined;
              while (record.offset < record.end) {
                const part = readChunk(state, record);
                record.offset = part.end;
                if (part.typecode === TCODE_OBJECT_RECORD_TYPE) continue;
                if (part.typecode === TCODE_OPENNURBS_CLASS) { record.offset = part.start - 4 - state.lengthBytes; object = readObject(state, record); }
                else if (part.typecode === TCODE_OBJECT_RECORD_ATTRIBUTES && part.long) attributes = readAttributes(state, contentOf(state, record, part));
                else if (!part.long && (part.typecode & 0xffff) === 0x007f) break;
              }
              if (!object) fail("RHINO_BAD_OBJECT", "3DM object record has no geometry.");
              attributes ??= { id: `object-${order.length}`, layer: -1, materialIndex: -1, materialSource: 0, visible: true, mode: 0 };
              if (entries.size >= limits.maxObjects) fail("RHINO_OBJECT_LIMIT", "3DM objects exceed configured limits.");
              if (object.classId === CLASS_MESH) {
                entries.set(attributes.id, { kind: "mesh", attributes, meshes: [await readMesh(state, object.data, budget)] });
              } else if (object.classId === CLASS_BREP) {
                const meshes = await readBrepRenderMeshes(state, object.data, budget);
                if (!meshes?.length) { report("Brep without cached render meshes"); return; }
                entries.set(attributes.id, { kind: "mesh", attributes, meshes });
              } else if (object.classId === CLASS_EXTRUSION) {
                const meshes = await readExtrusionMeshes(state, object.data, budget);
                if (!meshes?.length) { report("extrusion without cached render meshes"); return; }
                entries.set(attributes.id, { kind: "mesh", attributes, meshes });
              } else if (object.classId === CLASS_INSTANCE_REF) {
                const [major] = object.data.version();
                if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM instance reference version.");
                const definition = object.data.uuid();
                const rows = Array.from({ length: 16 }, () => object!.data.f64());
                // m_xform is row-major; the decoded document uses column-major matrices.
                const transform = Array.from({ length: 16 }, (_, i) => rows[(i % 4) * 4 + Math.floor(i / 4)]!);
                if (transform.some((value) => !Number.isFinite(value))) fail("RHINO_BAD_TRANSFORM", "3DM instance transform is not finite.");
                entries.set(attributes.id, { kind: "reference", attributes, definition, transform });
              } else {
                report(CLASS_NAMES[object.classId] ?? "non-mesh geometry");
                return;
              }
              order.push(attributes.id);
            });
            break;
          default:
            break;
        }
      }
      if (!sawEnd) fail("RHINO_TRUNCATED", "3DM archive has no end-of-file marker.");

      const objects: RhinoObjectData[] = [];
      const active = new Set<string>();
      const resolveMaterial = (attributes: Attributes, inherited: number | undefined): number | undefined => {
        const layerMaterial = layers[attributes.layer]?.material;
        const index = attributes.materialSource === 1 ? attributes.materialIndex
          : attributes.materialSource === 3 ? inherited ?? layerMaterial
          : layerMaterial;
        return index !== undefined && index >= 0 && index < materials.length ? index : undefined;
      };
      const emit = (id: string, parentIndex: number | undefined, depth: number, inheritedMaterial: number | undefined): void => {
        const entry = entries.get(id);
        if (!entry) return;
        const { attributes } = entry;
        if (!attributes.visible || layers[attributes.layer]?.visible === false) { report("hidden object"); return; }
        if (depth > limits.maxHierarchyDepth || objects.length >= limits.maxObjects) fail("RHINO_OBJECT_LIMIT", "3DM instance expansion exceeds limits.");
        const materialIndex = resolveMaterial(attributes, inheritedMaterial);
        const base: RhinoObjectData = {
          id: attributes.id,
          ...(attributes.name ? { name: attributes.name } : {}),
          layer: String(attributes.layer),
          ...(parentIndex !== undefined ? { parentIndex } : {}),
          ...(materialIndex !== undefined ? { materialIndex } : {})
        };
        if (entry.kind === "mesh") {
          if (entry.meshes.length === 1) objects.push({ ...base, mesh: entry.meshes[0]! });
          else {
            const group = objects.push(base) - 1;
            entry.meshes.forEach((mesh, face) => objects.push({ name: `${attributes.name ?? "Brep"} face ${face}`, parentIndex: group, ...(materialIndex !== undefined ? { materialIndex } : {}), mesh }));
          }
          return;
        }
        const definition = definitions.get(entry.definition);
        if (!definition) fail("RHINO_BAD_PARENT", "Missing 3DM instance definition.");
        if (active.has(entry.definition)) fail("RHINO_PARENT_CYCLE", "Cyclic 3DM instance definition.");
        const index = objects.push({ ...base, name: attributes.name ?? definition.name, transform: entry.transform }) - 1;
        active.add(entry.definition);
        for (const child of definition.objects) emit(child, index, depth + 1, materialIndex);
        active.delete(entry.definition);
      };
      for (const id of order) {
        const entry = entries.get(id)!;
        if (entry.attributes.mode !== 3) emit(id, undefined, 0, undefined);
      }
      const textured = materials.reduce((sum, material) => sum + (material.textures > 0 ? 1 : 0), 0);
      if (textured) report("material texture slots", textured);
      return {
        document: {
          metersPerUnit,
          objects,
          materials: materials.map(({ textures: _textures, ...material }) => material),
          unsupportedObjects: [...unsupported].map(([type, count]) => ({ type, count }))
        }
      };
    }
  };
}
