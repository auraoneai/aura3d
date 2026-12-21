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
 * - Brep objects and extrusions through their cached render meshes when present.
 * - Instance definitions (blocks) and nested instance references, expanded
 *   with their transforms.
 * - Object name, material source, visibility and layer.
 *
 * Without cached meshes, Brep faces (NURBS, plane, revolution and sum surfaces with
 * their 2D trim loops), standalone surfaces, extrusions and SubD control nets (two
 * Catmull–Clark levels) are tessellated by `Rhino3dmGeometry`; curves draw as line
 * primitives, points and point clouds as point primitives and hatches as their
 * filled region. Annotations (text and dimensions need fonts), lights, material
 * textures, hidden objects and objects on hidden layers are counted in
 * `unsupportedObjects`; the loader turns those counts into diagnostics.
 *
 * Compressed mesh buffers and leaf chunks (class ids, units) are checked against
 * their stored CRC32; any truncated, out-of-bounds or corrupt structure throws a
 * `RhinoImportError`. Allocations are bounded by the
 * `RhinoImportLimits` the loader passes in.
 */
import { arcCurve, catmullClark, extrusionSurface, lineCurve, nurbsCurve, nurbsSurface, planeSurface, polyCurve, polylineCurve, revSurface, sampleCurve, sumSurface, tessellateFace, tessellatePlanarRegion, type Curve, type Plane, type Surface, type Vec2, type Vec3 } from "./Rhino3dmGeometry.js";
import { glyphTriangles, loadAnnotationFont, type OutlineFont } from "../fonts/OutlineFont.js";
import { RhinoImportError, type RhinoLightData, type RhinoDecoder, type RhinoImportLimits, type RhinoMaterialData, type RhinoMeshData, type RhinoObjectData } from "./RhinoLoader.js";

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
const CLASS_TEXTURE = "d6ff106d-329b-4f29-97e2-fd282a618020";
const CLASS_LIGHT = "85a08513-f383-11d3-bfe7-0010830122f0";
const CLASS_EMBEDDED_BITMAP = "772e6fc1-b17b-4fc4-8f54-5fda511d76d2";
const CLASS_DIMSTYLE = "67aa51a5-791d-4bec-8aed-d23b462b6f87";
const CLASS_TEXT = "57376349-62a9-4a16-b411-a46bcd544790";
const CLASS_DIM_LINEAR = "e550882b-f44d-4154-a1ef-6e50cbbbf543";
const CLASS_DIM_ANGULAR = "d417786b-f6cd-4f12-9e1f-063f414dbeb6";
const CLASS_DIM_RADIAL = "fc749c2f-4c00-41fd-9840-26d94f047ad3";
const CLASS_DIM_ORDINATE = "03124828-4c9b-4d28-9a82-664ddde7a14f";
const CLASS_CENTERMARK = "d46767ba-7e8f-4d9d-9a92-66050219a5b9";
const CLASS_LEADER = "945bf594-6ff9-4f5c-bfc0-b3af528f29d2";
const CLASS_TEXT_DOT = "74198302-cdf4-4f95-9609-6d684f22ab37";
const ANNOTATION_CLASSES = new Set([CLASS_TEXT, CLASS_DIM_LINEAR, CLASS_DIM_ANGULAR, CLASS_DIM_RADIAL, CLASS_DIM_ORDINATE, CLASS_CENTERMARK, CLASS_LEADER, CLASS_TEXT_DOT]);
const TCODE_LIGHT_TABLE = 0x10000012;
const TCODE_LIGHT_RECORD = 0x20008060;
const TCODE_LIGHT_RECORD_ATTRIBUTES = 0x02008061;
const TCODE_BITMAP_TABLE = 0x10000016;
const TCODE_BITMAP_RECORD = 0x20008090;
const TCODE_DIMSTYLE_TABLE = 0x10000020;
const TCODE_DIMSTYLE_RECORD = 0x20008075;
const CLASS_HATCH = "0559733b-5332-49d1-a936-0532ac76ade5";
const CLASS_SUBD = "f09ba4d9-455b-42c3-ba3b-e6ccacef853b";
const CLASS_POINT = "c3101a1d-f157-11d3-bfe7-0010830122f0";
const CLASS_POINT_CLOUD = "2488f347-f8fa-11d3-bfec-0010830122f0";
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


// ------------------------------------------------------------------ analytic geometry (no cached mesh)

const CLASS_GEOMETRY: Readonly<Record<string, string>> = {
  "4ed7d4dd-e947-11d3-bfe5-0010830122f0": "nurbs-curve",
  "4ed7d4db-e947-11d3-bfe5-0010830122f0": "line-curve",
  "4ed7d4e6-e947-11d3-bfe5-0010830122f0": "polyline-curve",
  "cf33be2a-09b4-11d4-bffb-0010830122f0": "arc-curve",
  "4ed7d4e0-e947-11d3-bfe5-0010830122f0": "poly-curve",
  "4ed7d4de-e947-11d3-bfe5-0010830122f0": "nurbs-surface",
  "4ed7d4df-e947-11d3-bfe5-0010830122f0": "plane-surface",
  "a16220d3-163b-11d4-8000-0010830122f0": "rev-surface",
  "c4cd5359-446d-4690-9ff5-29059732472b": "sum-surface"
};

const point3 = (c: Cursor): Vec3 => [c.f64(), c.f64(), c.f64()];
const interval = (c: Cursor): [number, number] => [c.f64(), c.f64()];
function plane(c: Cursor): Plane {
  const origin = point3(c), x = point3(c), y = point3(c), z = point3(c);
  c.skip(32); // plane equation
  return { origin, x, y, z };
}
/** ON_SimpleArray<double>: int count, then doubles. */
function doubles(state: ArchiveState, c: Cursor, width = 1): number[] {
  const count = c.i32();
  if (count < 0 || count * width > state.limits.maxVertices * 4) fail("RHINO_GEOMETRY_LIMIT", "3DM array exceeds limits.");
  return Array.from({ length: count * width }, () => c.f64());
}

/** Read one polymorphic curve object (ON_NurbsCurve, line, polyline, arc or polycurve). */
function readCurve(state: ArchiveState, cursor: Cursor, depth = 0): Curve {
  if (depth > 16) fail("RHINO_BAD_GEOMETRY", "3DM polycurve nesting too deep.");
  const { classId, data } = readObject(state, cursor);
  return curveFromClass(state, classId, data, depth);
}
function curveFromClass(state: ArchiveState, classId: string, data: Cursor, depth = 0): Curve {
  const kind = CLASS_GEOMETRY[classId];
  const [major] = data.version();
  switch (kind) {
    case "nurbs-curve": {
      if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM NURBS curve version.");
      const dim = data.i32(), rational = data.i32() !== 0, order = data.i32(), count = data.i32();
      data.skip(8 + 48);
      if (dim < 1 || dim > 3 || order < 2 || order > 32 || count < order || count > state.limits.maxVertices) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM NURBS curve.");
      const knots = doubles(state, data);
      const cvCount = data.i32(), size = dim + (rational ? 1 : 0);
      if (cvCount !== count) fail("RHINO_BAD_GEOMETRY", "3DM NURBS curve CV count mismatch.");
      const cvs = Array.from({ length: count }, () => Array.from({ length: size }, () => data.f64()));
      return nurbsCurve(dim, rational, order, knots, cvs);
    }
    case "line-curve": { const from = point3(data), to = point3(data), t = interval(data), dim = data.i32(); return lineCurve(from, to, t, dim); }
    case "polyline-curve": {
      const pts = doubles(state, data, 3), t = doubles(state, data), dim = data.i32();
      const points = Array.from({ length: pts.length / 3 }, (_, i) => [pts[i * 3]!, pts[i * 3 + 1]!, pts[i * 3 + 2]!] as Vec3);
      return polylineCurve(points, t, dim);
    }
    case "arc-curve": {
      const p = plane(data), radius = data.f64();
      data.skip(72); // three points on the circle
      const angle = interval(data), t = interval(data), dim = data.i32();
      return arcCurve(p, radius, angle, t, dim);
    }
    case "poly-curve": {
      const count = data.i32();
      data.skip(8 + 48);
      const params = doubles(state, data);
      if (count < 1 || count > 4096) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM polycurve.");
      const segments = Array.from({ length: count }, () => readCurve(state, data, depth + 1));
      return polyCurve(segments, params);
    }
    default: return fail("RHINO_UNSUPPORTED_GEOMETRY", `3DM curve class ${classId} is not supported.`);
  }
}

function readSurface(state: ArchiveState, cursor: Cursor): Surface {
  const { classId, data } = readObject(state, cursor);
  return surfaceFromClass(state, classId, data);
}
function surfaceFromClass(state: ArchiveState, classId: string, data: Cursor): Surface {
  const kind = CLASS_GEOMETRY[classId];
  const [major, minor] = data.version();
  switch (kind) {
    case "nurbs-surface": {
      const dim = data.i32(), rational = data.i32() !== 0, order = [data.i32(), data.i32()] as [number, number], count = [data.i32(), data.i32()] as [number, number];
      data.skip(8 + 48);
      if (dim !== 3 || order.some((o) => o < 2 || o > 32) || count[0] < order[0] || count[1] < order[1] || count[0] * count[1] > state.limits.maxVertices) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM NURBS surface.");
      const k0 = doubles(state, data), k1 = doubles(state, data);
      if (data.i32() !== count[0] * count[1]) fail("RHINO_BAD_GEOMETRY", "3DM NURBS surface CV count mismatch.");
      const size = dim + (rational ? 1 : 0);
      const cvs = Array.from({ length: count[0] }, () => Array.from({ length: count[1] }, () => Array.from({ length: size }, () => data.f64())));
      return nurbsSurface(dim, rational, order, [k0, k1], cvs);
    }
    case "plane-surface": {
      const p = plane(data), d0 = interval(data), d1 = interval(data);
      const e0 = minor >= 1 ? interval(data) : d0, e1 = minor >= 1 ? interval(data) : d1;
      return planeSurface(p, [d0, d1], [e0, e1]);
    }
    case "rev-surface": {
      const from = point3(data), to = point3(data), angle = interval(data);
      const t = major >= 2 ? interval(data) : angle;
      data.skip(48);
      const transposed = data.i32() !== 0;
      if (!data.u8()) fail("RHINO_BAD_GEOMETRY", "3DM revolution surface has no profile.");
      const profile = readCurve(state, data);
      return revSurface(from, to, angle, t, profile, transposed);
    }
    case "sum-surface": {
      const base = point3(data);
      data.skip(48);
      const a = readCurve(state, data), b = readCurve(state, data);
      return sumSurface(base, a, b);
    }
    default: return fail("RHINO_UNSUPPORTED_GEOMETRY", `3DM surface class ${classId} is not supported.`);
  }
}

/** ON_CurveArray / ON_SurfaceArray: anonymous chunk, version, count, then (flag, object) pairs. */
function readArray<T>(state: ArchiveState, cursor: Cursor, read: (c: Cursor) => T): (T | undefined)[] {
  const content = expectChunk(state, cursor, TCODE_ANONYMOUS_CHUNK);
  const [major] = content.version();
  if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM geometry array version.");
  const count = content.i32();
  if (count < 0 || count > state.limits.maxObjects * 16) fail("RHINO_OBJECT_LIMIT", "3DM geometry array exceeds limits.");
  return Array.from({ length: count }, () => content.i32() === 1 ? read(content) : undefined);
}
/** ON_Brep{Trim,Loop,Face}Array: anonymous chunk, version, count, records. */
function readRecords<T>(state: ArchiveState, cursor: Cursor, read: (c: Cursor, minor: number) => T): T[] {
  const content = expectChunk(state, cursor, TCODE_ANONYMOUS_CHUNK);
  const [major, minor] = content.version();
  if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM Brep array version.");
  const count = content.i32();
  if (count < 0 || count > state.limits.maxFaces) fail("RHINO_OBJECT_LIMIT", "3DM Brep array exceeds limits.");
  return Array.from({ length: count }, () => read(content, minor));
}
const intArray = (c: Cursor): number[] => { const n = c.i32(); if (n < 0 || n > 1_000_000) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM index array."); return Array.from({ length: n }, () => c.i32()); };

/** Tessellate an ON_Brep from its surfaces, 2D trim curves and loops. */
function tessellateBrep(state: ArchiveState, data: Cursor, budget: Budget): RhinoMeshData[] {
  const [major] = data.version();
  if (major !== 3) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM Brep version.");
  const curves2 = readArray(state, data, (c) => readCurve(state, c));
  skipChunk(state, data); // 3d curves (edges are not needed for display)
  const surfaces = readArray(state, data, (c) => readSurface(state, c));
  skipChunk(state, data); // vertices
  skipChunk(state, data); // edges
  const modern = state.archiveVersion >= 3 && state.opennurbsVersion >= 200206180;
  const trims = readRecords(state, data, (c) => {
    c.i32(); const c2 = c.i32(); const domain = interval(c);
    c.i32(); c.skip(8); c.i32(); c.i32(); c.i32(); c.i32(); c.skip(16);
    let proxy = domain, reversed = false;
    if (modern) { proxy = interval(c); reversed = c.u8() === 1; c.skip(7 + 24); } else c.skip(48);
    c.skip(16);
    return { c2, proxy, reversed };
  });
  const loops = readRecords(state, data, (c) => { c.i32(); const ti = intArray(c); const type = c.i32(); c.i32(); return { ti, type }; });
  const faces = readRecords(state, data, (c) => { c.i32(); const li = intArray(c); const si = c.i32(); const rev = c.i32() !== 0; c.i32(); return { li, si, rev }; });
  const out: RhinoMeshData[] = [];
  for (const face of faces) {
    const surface = surfaces[face.si];
    if (!surface) fail("RHINO_BAD_GEOMETRY", "3DM Brep face references a missing surface.");
    const polygons: Vec2[][] = [];
    for (const li of face.li) {
      const loop = loops[li];
      if (!loop || loop.type === 3) continue; // slit loops carry no area
      const points: Vec2[] = [];
      for (const ti of loop.ti) {
        const trim = trims[ti], curve = trim ? curves2[trim.c2] : undefined;
        if (!trim || !curve) fail("RHINO_BAD_GEOMETRY", "3DM Brep trim references a missing 2D curve.");
        const samples = sampleCurve(curve, trim.reversed, trim.proxy);
        for (const p of samples.slice(points.length ? 1 : 0)) points.push([p[0], p[1]]);
      }
      if (points.length >= 3) polygons.push(points);
    }
    const t = tessellateFace(surface, polygons, face.rev, Math.max(1, state.limits.maxFaces - budget.faces));
    budget.vertices += t.positions.length; budget.faces += t.triangles.length;
    if (budget.vertices > state.limits.maxVertices || budget.faces > state.limits.maxFaces) fail("RHINO_GEOMETRY_LIMIT", "Tessellated 3DM geometry exceeds limits.");
    if (t.triangles.length) out.push({ positions: t.positions, normals: t.normals, texcoords: t.uvs, faces: t.triangles });
  }
  return out;
}

/** ON_Extrusion without a mesh cache: the profile swept along the path, plus planar caps. */
function tessellateExtrusion(state: ArchiveState, data: Cursor, budget: Budget): RhinoMeshData[] {
  const { content, major, minor } = versionedChunk(state, data);
  if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM extrusion version.");
  const profile = readCurve(state, content);
  const from = point3(content), to = point3(content), pathT = interval(content), up = point3(content);
  content.skip(2 + 48);
  content.skip(16); // path domain
  const transposed = content.u8() !== 0;
  const profileCount = minor >= 1 ? content.i32() : 1;
  const caps = minor >= 2 ? [content.u8() !== 0, content.u8() !== 0] : [false, false];
  // m_t is the sub-interval of the path line's 0..1 parameter that is swept. Only the outer profile
  // (profile_count 1) is supported; multi-profile extrusions store a polycurve of all profiles.
  if (profileCount > 1) fail("RHINO_UNSUPPORTED_GEOMETRY", "3DM extrusions with inner profiles need a cached render mesh.");
  const sweep = extrusionSurface(profile, from, to, up, [pathT[0], pathT[1]], transposed);
  const out: RhinoMeshData[] = [];
  const side = tessellateFace(sweep.surface, [], false, state.limits.maxFaces);
  out.push({ positions: side.positions, normals: side.normals, texcoords: side.uvs, faces: side.triangles });
  const ring = sampleCurve(profile).map((p) => [p[0], p[1]] as Vec2);
  const dir = unit3(sub3(to, from));
  for (const [end, s] of [[0, 0], [1, 1]] as const) {
    if (!caps[end]) continue;
    const cap = tessellatePlanarRegion([ring], (p) => sweep.frame(p, s), end ? dir : [-dir[0], -dir[1], -dir[2]], state.limits.maxFaces);
    out.push({ positions: cap.positions, normals: cap.normals, texcoords: cap.uvs, faces: cap.triangles });
  }
  for (const mesh of out) { budget.vertices += mesh.positions.length; budget.faces += mesh.faces.length; }
  if (budget.vertices > state.limits.maxVertices || budget.faces > state.limits.maxFaces) fail("RHINO_GEOMETRY_LIMIT", "Tessellated 3DM geometry exceeds limits.");
  return out;
}
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit3 = (a: Vec3): Vec3 => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };

/** A curve object as a line strip. */
function curveLines(curve: Curve): RhinoMeshData {
  const points = sampleCurve(curve, false, curve.domain, 32);
  return { positions: points as unknown as RhinoMeshData["positions"], faces: [], topology: "lines", segments: points.slice(1).map((_, i) => [i, i + 1] as const) };
}

/** ON_Hatch: plane, pattern data, then 2D loop curves; drawn as its filled region (solid fill). */
function tessellateHatch(state: ArchiveState, data: Cursor): RhinoMeshData {
  const [major, minor] = data.version();
  if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM hatch version.");
  const p = plane(data);
  data.skip(16); data.i32();
  const count = data.i32();
  if (count < 1 || count > 4096) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM hatch loop count.");
  const loops: Vec2[][] = [];
  for (let i = 0; i < count; i++) {
    const [loopMajor] = data.version();
    if (loopMajor !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM hatch loop version.");
    data.i32();
    loops.push(sampleCurve(readCurve(state, data)).map((q) => [q[0], q[1]] as Vec2));
  }
  if (minor >= 2) data.skip(24);
  const face = tessellatePlanarRegion(loops, (q) => [p.origin[0] + p.x[0] * q[0] + p.y[0] * q[1], p.origin[1] + p.x[1] * q[0] + p.y[1] * q[1], p.origin[2] + p.x[2] * q[0] + p.y[2] * q[1]], p.z, state.limits.maxFaces);
  return { positions: face.positions, normals: face.normals, faces: face.triangles };
}

/**
 * ON_SubD (Rhino 7+ archives): the level-0 control net (vertices, edges, faces with oriented edge
 * references), refined by two Catmull–Clark levels to approximate the limit surface.
 */
function tessellateSubD(state: ArchiveState, data: Cursor): RhinoMeshData | undefined {
  if (data.u8() !== 1) return undefined;
  const { content, major } = versionedChunk(state, data);
  if (major !== 1 || state.archiveVersion < 70) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM SubD version.");
  const levelCount = content.u32();
  content.skip(12 + 48);
  if (levelCount < 1) return undefined;
  const level = versionedChunk(state, content).content;
  level.i16(); level.skip(3 + 48);
  const partition = [level.u32(), level.u32(), level.u32(), level.u32()];
  const finishAdditions = (c: Cursor) => {
    for (let sz = c.u8(); sz !== 255; sz = c.u8()) { if (sz === 254) skipChunk(state, c); else c.skip(sz); }
  };
  const base = (c: Cursor) => {
    c.u32(); c.u32(); c.i16();
    const additions: [number, number][] = [[24, 24], [4, 4], [5, 5]];
    for (const [valid] of additions) {
      const sz = c.u8();
      if (sz === 255) return;
      if (sz !== 0 && sz !== valid) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM SubD component.");
      if (sz) c.skip(valid);
    }
    finishAdditions(c);
  };
  const ptrList = (c: Cursor) => { const n = c.i16() & 0xffff; return Array.from({ length: n }, () => { const id = c.u32(); const flags = c.u8(); return { id, dir: flags & 1 }; }); };
  const positions = new Map<number, Vec3>();
  const edges = new Map<number, [number, number]>();
  const faces: number[][] = [];
  if (partition[3]! - partition[0]! > state.limits.maxVertices) fail("RHINO_GEOMETRY_LIMIT", "3DM SubD exceeds limits.");
  for (let id = partition[0]!; id < partition[1]!; id++) {
    base(level); level.u8(); const p = point3(level);
    const ec = level.i16(), fc = level.i16();
    void ec;
    if (level.u8()) { const n = level.u32(); if (n > fc) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM SubD limit points."); level.skip(n * (96 + 5)); }
    ptrList(level); ptrList(level);
    finishAdditions(level);
    positions.set(id, p);
  }
  for (let id = partition[1]!; id < partition[2]!; id++) {
    base(level); level.u8(); level.i16(); level.skip(24);
    const v = ptrList(level); ptrList(level);
    if (state.archiveVersion >= 80) { const sz = level.u8(); if (sz !== 255) { if (sz !== 8) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM SubD edge."); level.skip(8); finishAdditions(level); } }
    else finishAdditions(level);
    edges.set(id, [v[0]!.id, v[1]!.id]);
  }
  for (let id = partition[2]!; id < partition[3]!; id++) {
    base(level); level.u32(); level.u32();
    const edgeRefs = ptrList(level);
    // Remaining face additions (texture packing, material channel, colour, pack id, texture points).
    const valid = [34, 4, 4, 4];
    let ended = false;
    for (const size of valid) { const sz = level.u8(); if (sz === 255) { ended = true; break; } if (sz && sz !== size) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM SubD face."); level.skip(sz); }
    if (!ended) {
      const sz = level.u8();
      if (sz !== 255) {
        if (sz !== 0) {
          if (sz !== 4) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM SubD face texture points.");
          const chunks = level.u32();
          for (let i = 0; i < chunks; i++) { level.u8(); level.skip(240); }
          if (edgeRefs.length % 10) { level.u8(); level.skip((edgeRefs.length % 10) * 24); }
        }
        finishAdditions(level);
      }
    }
    faces.push(edgeRefs.map((ref) => { const e = edges.get(ref.id); if (!e) fail("RHINO_BAD_GEOMETRY", "3DM SubD face references a missing edge."); return ref.dir ? e[1] : e[0]; }));
  }
  const ids = [...positions.keys()], index = new Map(ids.map((id, i) => [id, i]));
  const net = catmullClark(ids.map((id) => positions.get(id)!), faces.map((f) => f.map((v) => index.get(v)!)), 2);
  if (net.points.length > state.limits.maxVertices) fail("RHINO_GEOMETRY_LIMIT", "Subdivided 3DM SubD exceeds limits.");
  return { positions: net.points, faces: net.faces as unknown as RhinoMeshData["faces"] };
}

// ------------------------------------------------------------------ annotations

interface DimStyle { readonly textHeight: number; readonly arrowSize: number; readonly extension: number; readonly offset: number; readonly gap: number; readonly centerMark: number }
/** Rhino's default dimension style values (ON_DimStyle::Default). */
const DEFAULT_DIMSTYLE: DimStyle = { textHeight: 1, arrowSize: 1, extension: 0.125, offset: 0.0625, gap: 0.25, centerMark: 0.25 };

/** ON_DimStyle (archive 60+): component attributes, then extension, offset, arrow, leader arrow, centre mark, gap, text height. */
function readDimStyle(state: ArchiveState, data: Cursor): { id?: string; style: DimStyle } | undefined {
  const { content, major } = versionedChunk(state, data);
  if (major !== 1) return undefined;
  const { id } = readModelComponentAttributes(state, content);
  const extension = content.f64(), offset = content.f64(), arrowSize = content.f64();
  content.f64();
  const centerMark = content.f64(), gap = content.f64(), textHeight = content.f64();
  const ok = (v: number, d: number) => Number.isFinite(v) && v > 0 ? v : d;
  return { ...(id ? { id } : {}), style: { textHeight: ok(textHeight, 1), arrowSize: ok(arrowSize, 1), extension: ok(extension, 0.125), offset: Number.isFinite(offset) ? offset : 0.0625, gap: Number.isFinite(gap) ? gap : 0.25, centerMark: ok(Math.abs(centerMark), 0.25) } };
}

/** Plain text of an annotation string: Rhino 6+ stores RTF; control words and groups are stripped. */
export function annotationPlainText(source: string): string {
  if (!source.startsWith("{\\rtf")) return source;
  let out = "", depth = 0, skipDepth = -1;
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (c === "{") { depth++; if (/^\{\\(?:fonttbl|colortbl|stylesheet|info|\*)/.test(source.slice(i, i + 12)) && skipDepth < 0) skipDepth = depth; continue; }
    if (c === "}") { if (depth === skipDepth) skipDepth = -1; depth--; continue; }
    if (c === "\\") {
      const next = source[i + 1];
      if (next === "\\" || next === "{" || next === "}") { if (skipDepth < 0) out += next; i++; continue; }
      if (next === "'") { if (skipDepth < 0) out += String.fromCharCode(parseInt(source.slice(i + 2, i + 4), 16)); i += 3; continue; }
      const word = /^\\([a-z]+)(-?\d+)? ?/i.exec(source.slice(i))!;
      if (skipDepth < 0 && (word[1] === "par" || word[1] === "line")) out += "\n";
      i += word[0].length - 1;
      continue;
    }
    if (skipDepth < 0 && c !== "\r" && c !== "\n") out += c;
  }
  return out.replace(/\n+$/, "");
}

interface AnnotationCore { text: string; plane: Plane; styleId: string; override?: DimStyle; hAlign: number; vAlign: number; rotation: number; type: number }

/** ON_Annotation::Internal_ReadAnnotation: text content, dimension style id, plane, type and style overrides. */
function readAnnotationCore(state: ArchiveState, cursor: Cursor): AnnotationCore {
  const { content, minor } = versionedChunk(state, cursor);
  const textChunk = versionedChunk(state, content).content;
  const text = annotationPlainText(charge(state, textChunk.wstring(state.limits.maxMetadataBytes)));
  plane(textChunk);
  textChunk.f64();
  const rotation = textChunk.f64(), hAlign = textChunk.i32(), vAlign = textChunk.i32();
  const styleId = content.uuid();
  const annotationPlane = plane(content);
  let override: DimStyle | undefined, type = 0;
  if (minor >= 2) {
    type = content.u32(); // ON::AnnotationType
    const overrides = versionedChunk(state, content).content;
    if (overrides.u8()) {
      const { classId, data } = readObject(state, overrides);
      if (classId === CLASS_DIMSTYLE) override = readDimStyle(state, data)?.style;
    }
  }
  return { text, plane: annotationPlane, styleId, ...(override ? { override } : {}), hAlign, vAlign, rotation, type };
}

/**
 * Text as filled glyph-outline triangles on the annotation plane, from the embedded Noto Sans outline font
 * (`loadAnnotationFont`; 3DM archives name fonts but do not embed them). `height` is the capital-letter height,
 * as Rhino's dimension-style text height is; lines are 1.6 heights apart and advance with the font's metrics.
 * Characters the font lacks (outside Latin-1 and the listed symbols) are counted in `missing`; the diameter sign
 * U+2300 falls back to the Latin "Ø" glyph.
 */
function outlineText(font: OutlineFont, text: string, height: number, anchor: Vec2, hAlign: number, vAlign: number, rotation: number, map: (p: Vec2) => Vec3, out: { positions: Vec3[]; faces: (readonly number[])[] }, missing: { count: number }): void {
  const scale = height / font.capHeight, lines = text.split("\n");
  const blockHeight = height * (lines.length * 1.6 - 0.6);
  const dy = vAlign <= 2 ? -height : vAlign <= 4 ? -blockHeight / 2 + (lines.length - 1) * height * 1.6 : (lines.length - 1) * height * 1.6;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  lines.forEach((line, row) => {
    const glyphs = [...line].map((ch) => {
      const code = ch.codePointAt(0)!;
      const glyph = font.glyphOf(code) ?? (code === 0x2300 ? font.glyphOf(0xd8) : undefined);
      if (glyph === undefined && !/\s/.test(ch)) missing.count++;
      return glyph ?? font.glyphOf(0x20) ?? 0;
    });
    const width = glyphs.reduce((sum, g) => sum + font.advance(g), 0) * scale;
    let pen = hAlign === 1 ? -width / 2 : hAlign === 2 ? -width : 0;
    const baseline = dy - row * height * 1.6;
    for (const glyph of glyphs) {
      const { points, triangles } = glyphTriangles(font, glyph);
      const base = out.positions.length;
      for (const [x, y] of points) {
        const px = pen + x * scale, py = baseline + y * scale;
        out.positions.push(map([anchor[0] + px * cos - py * sin, anchor[1] + px * sin + py * cos]));
      }
      for (const [a, b, c] of triangles) out.faces.push([base + a, base + b, base + c]);
      pen += font.advance(glyph) * scale;
    }
  });
}

function planeMap(p: Plane): (q: Vec2) => Vec3 {
  return (q) => [p.origin[0] + p.x[0] * q[0] + p.y[0] * q[1], p.origin[1] + p.x[1] * q[0] + p.y[1] * q[1], p.origin[2] + p.x[2] * q[0] + p.y[2] * q[1]];
}
const formatLength = (value: number) => (Math.round(value * 100) / 100).toString();

type Mesher = { lines: Vec3[]; fill: { positions: Vec3[]; faces: (readonly number[])[] } };
const formatAngle = (radians: number) => `${formatLength(radians * 180 / Math.PI)}\u00b0`;

/** Solid arrowhead with its tip at `tip`, pointing along `dir` (unit, plane coordinates), `size` long and size / 3 wide. */
function arrow(m: Mesher, map: (p: Vec2) => Vec3, tip: Vec2, dir: Vec2, size: number): void {
  const back: Vec2 = [tip[0] - dir[0] * size, tip[1] - dir[1] * size], side: Vec2 = [-dir[1] * size / 6, dir[0] * size / 6];
  const base = m.fill.positions.length;
  m.fill.positions.push(map(tip), map([back[0] - side[0], back[1] - side[1]]), map([back[0] + side[0], back[1] + side[1]]));
  m.fill.faces.push([base, base + 1, base + 2]);
}
function polyline(m: Mesher, map: (p: Vec2) => Vec3, points: readonly Vec2[]): void {
  for (let i = 0; i + 1 < points.length; i++) m.lines.push(map(points[i]!), map(points[i + 1]!));
}
function arcPoints(radius: number, a0: number, a1: number): Vec2[] {
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 64)));
  return Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [radius * Math.cos(a), radius * Math.sin(a)] as Vec2; });
}
const unit2 = (v: Vec2): Vec2 => { const n = Math.hypot(v[0], v[1]) || 1; return [v[0] / n, v[1] / n]; };
const label = (userText: string, measured: string) => userText ? userText.replace("<>", measured) : measured;

/**
 * ON_Text, ON_DimLinear, ON_DimAngular, ON_DimRadial, ON_DimOrdinate, ON_Centermark and ON_Leader as line
 * primitives (extension, dimension, arc and leader lines) plus filled triangles (arrowheads and glyph quads) on
 * the annotation plane, following each type's definition points and its dimension style.
 */
function readAnnotation(state: ArchiveState, classId: string, data: Cursor, styles: ReadonlyMap<string, DimStyle>, missing: { count: number }, font: OutlineFont): RhinoMeshData[] {
  const outer = versionedChunk(state, data).content;
  const p2 = (): Vec2 => [outer.f64(), outer.f64()];
  let core: AnnotationCore, userText = "";
  if (classId === CLASS_TEXT || classId === CLASS_LEADER) core = readAnnotationCore(state, outer);
  else {
    const dimension = versionedChunk(state, outer).content;
    core = readAnnotationCore(state, dimension);
    userText = annotationPlainText(charge(state, dimension.wstring(state.limits.maxMetadataBytes)));
  }
  const style = core.override ?? styles.get(core.styleId) ?? DEFAULT_DIMSTYLE;
  const map = planeMap(core.plane);
  const m: Mesher = { lines: [], fill: { positions: [], faces: [] } };
  const text = (value: string, at: Vec2, hAlign = 1, vAlign = 5, rotation = 0) => outlineText(font, value, style.textHeight, at, hAlign, vAlign, rotation, map, m.fill, missing);
  const a = style.arrowSize;
  switch (classId) {
    case CLASS_TEXT: text(core.text, [0, 0], core.hAlign, core.vAlign, core.rotation); break;
    case CLASS_DIM_LINEAR: {
      const def = p2(), dim = p2();
      const y = dim[1], x2 = def[0], sign = y >= 0 ? 1 : -1, dir = Math.sign(x2) || 1;
      polyline(m, map, [[0, sign * style.offset], [0, y + sign * style.extension]]);
      polyline(m, map, [[x2, def[1] + sign * style.offset], [x2, y + sign * style.extension]]);
      polyline(m, map, [[0, y], [x2, y]]);
      arrow(m, map, [0, y], [-dir, 0], a); arrow(m, map, [x2, y], [dir, 0], a);
      text(label(userText, formatLength(Math.abs(x2))), [x2 / 2, y + sign * (style.gap + (sign > 0 ? 0 : style.textHeight))]);
      break;
    }
    case CLASS_DIM_ANGULAR: {
      const v1 = unit2(p2()), v2 = unit2(p2()), o1 = outer.f64(), o2 = outer.f64(), dim = p2();
      const r = Math.hypot(dim[0], dim[1]);
      let a1 = Math.atan2(v1[1], v1[0]), a2 = Math.atan2(v2[1], v2[0]);
      if (a2 < a1) a2 += 2 * Math.PI;
      const ad = Math.atan2(dim[1], dim[0]), inside = ((ad - a1) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) <= a2 - a1;
      if (!inside) [a1, a2] = [a2, a1 + 2 * Math.PI];
      polyline(m, map, [[v1[0] * o1, v1[1] * o1], [v1[0] * (r + style.extension), v1[1] * (r + style.extension)]]);
      polyline(m, map, [[v2[0] * o2, v2[1] * o2], [v2[0] * (r + style.extension), v2[1] * (r + style.extension)]]);
      polyline(m, map, arcPoints(r, a1, a2));
      // Tangent arrowheads at both arc ends, pointing away from the arc.
      arrow(m, map, [r * Math.cos(a1), r * Math.sin(a1)], [Math.sin(a1), -Math.cos(a1)], a);
      arrow(m, map, [r * Math.cos(a2), r * Math.sin(a2)], [-Math.sin(a2), Math.cos(a2)], a);
      const mid = (a1 + a2) / 2;
      text(label(userText, formatAngle(a2 - a1)), [(r + style.gap) * Math.cos(mid), (r + style.gap) * Math.sin(mid)], 1, 5, mid - Math.PI / 2);
      break;
    }
    case CLASS_DIM_RADIAL: {
      const radius = p2(), dim = p2();
      const r = Math.hypot(radius[0], radius[1]), diameter = core.type === 3;
      polyline(m, map, [diameter ? [-radius[0], -radius[1]] : radius, dim]);
      if (!diameter) polyline(m, map, [[0, 0], radius].map((q) => q as Vec2));
      const out = unit2([dim[0] - radius[0], dim[1] - radius[1]]);
      arrow(m, map, radius, [-out[0], -out[1]], a);
      if (diameter) arrow(m, map, [-radius[0], -radius[1]], [-unit2(radius)[0], -unit2(radius)[1]], a);
      const centre = [style.centerMark, 0] as const;
      polyline(m, map, [[-centre[0], 0], [centre[0], 0]]); polyline(m, map, [[0, -centre[0]], [0, centre[0]]]);
      text(label(userText, `${diameter ? "\u2300" : "R"}${formatLength(diameter ? 2 * r : r)}`), [dim[0] + Math.sign(out[0] || 1) * style.gap, dim[1]], out[0] >= 0 ? 0 : 2, 3);
      break;
    }
    case CLASS_DIM_ORDINATE: {
      const direction = outer.u32(), def = p2(), leader = p2(), k1 = outer.f64(), k2 = outer.f64();
      const xAxis = direction === 1 || (direction !== 2 && Math.abs(leader[1] - def[1]) >= Math.abs(leader[0] - def[0]));
      if (xAxis) {
        const s = Math.sign(leader[1] - def[1]) || 1;
        polyline(m, map, [[def[0], def[1] + s * style.offset], [def[0], def[1] + s * k1], [leader[0], leader[1] - s * k2], leader]);
        text(label(userText, formatLength(def[0])), [leader[0], leader[1] + s * style.gap], 1, s > 0 ? 5 : 0);
      } else {
        const s = Math.sign(leader[0] - def[0]) || 1;
        polyline(m, map, [[def[0] + s * style.offset, def[1]], [def[0] + s * k1, def[1]], [leader[0] - s * k2, leader[1]], leader]);
        text(label(userText, formatLength(def[1])), [leader[0] + s * style.gap, leader[1]], s > 0 ? 0 : 2, 3);
      }
      break;
    }
    case CLASS_CENTERMARK: {
      const radius = outer.f64(), c = style.centerMark;
      polyline(m, map, [[-c, 0], [c, 0]]); polyline(m, map, [[0, -c], [0, c]]);
      // Centre-mark-and-lines: dashes from past the mark to past the circle on each axis.
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) polyline(m, map, [[dx * 2 * c, dy * 2 * c], [dx * (radius + c), dy * (radius + c)]]);
      break;
    }
    case CLASS_LEADER: {
      const count = outer.i32();
      if (count < 2 || count > 4096) fail("RHINO_BAD_GEOMETRY", "Invalid 3DM leader point count.");
      const points = Array.from({ length: count }, () => p2());
      polyline(m, map, points);
      arrow(m, map, points[0]!, unit2([points[0]![0] - points[1]![0], points[0]![1] - points[1]![1]]), a);
      const end = points[count - 1]!, prev = points[count - 2]!, right = end[0] >= prev[0];
      text(core.text, [end[0] + (right ? 1 : -1) * style.gap, end[1]], right ? 0 : 2, 3);
      break;
    }
  }
  const meshes: RhinoMeshData[] = [];
  if (m.lines.length) meshes.push({ positions: m.lines as unknown as RhinoMeshData["positions"], faces: [], topology: "lines", segments: m.lines.filter((_, i) => i % 2 === 0).map((_, i) => [i * 2, i * 2 + 1] as const) });
  if (m.fill.faces.length) {
    const n = (() => { const z = core.plane.z; const l = Math.hypot(...z) || 1; return [z[0] / l, z[1] / l, z[2] / l] as Vec3; })();
    meshes.push({ positions: m.fill.positions, normals: m.fill.positions.map(() => n), faces: m.fill.faces as unknown as RhinoMeshData["faces"] });
  }
  return meshes;
}

/**
 * ON_TextDot: a screen-space label (height in points). It has no world size, so it is drawn on the world XY plane
 * at its centre point with the document's dimension-style text height (the first style, or Rhino's default 1).
 */
function readTextDot(state: ArchiveState, data: Cursor, styles: ReadonlyMap<string, DimStyle>, missing: { count: number }, font: OutlineFont): RhinoMeshData[] {
  const [major] = data.version();
  if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM text dot version.");
  const centre = point3(data);
  data.i32();
  const value = charge(state, data.wstring(state.limits.maxMetadataBytes));
  const height = ([...styles.values()][0] ?? DEFAULT_DIMSTYLE).textHeight;
  const fill = { positions: [] as Vec3[], faces: [] as (readonly number[])[] };
  outlineText(font, value, height, [0, 0], 1, 3, 0, (q) => [centre[0] + q[0], centre[1] + q[1], centre[2]], fill, missing);
  return fill.faces.length ? [{ positions: fill.positions, normals: fill.positions.map(() => [0, 0, 1] as Vec3), faces: fill.faces as unknown as RhinoMeshData["faces"] }] : [];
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
  // ON_Texture objects: anonymous chunk v1 with id, mapping channel, file name, enabled flag and type
  // (1 diffuse, 2 bump, 3 opacity; other PBR slots are counted as unmapped).
  const texturesChunk = versionedChunk(state, body);
  const slots: { diffuse?: string; bump?: string; opacity?: string } = {};
  let textures = 0;
  if (texturesChunk.major === 1) {
    const count = texturesChunk.content.i32();
    if (count < 0 || count > 64) fail("RHINO_BAD_MATERIAL", "Invalid 3DM material texture count.");
    for (let i = 0; i < count; i++) {
      const { classId, data: texture } = readObject(state, texturesChunk.content);
      if (classId !== CLASS_TEXTURE) continue;
      const { content, major } = versionedChunk(state, texture);
      if (major !== 1) continue;
      content.uuid(); content.i32();
      const file = charge(state, content.wstring(state.limits.maxMetadataBytes));
      const on = content.u8() !== 0, type = content.i32();
      if (!on || !file) continue;
      const slot = type === 1 ? "diffuse" : type === 2 ? "bump" : type === 3 ? "opacity" : undefined;
      if (slot && !slots[slot]) slots[slot] = file; else textures++;
    }
  }
  const clamp = (value: number) => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  return {
    ...(name ? { name } : {}),
    diffuse: [linear(diffuse[0]), linear(diffuse[1]), linear(diffuse[2])],
    shininess: clamp(shine / 255),
    transparency: clamp(transparency),
    ...(slots.diffuse ? { textureReferences: [slots.diffuse] } : {}),
    ...(slots.bump ? { bumpTexture: slots.bump } : {}),
    ...(slots.opacity ? { opacityTexture: slots.opacity } : {}),
    textures
  };
}

/** ON_EmbeddedBitmap: file name, CRC, then the original image bytes raw (0) or as a compressed buffer (1). */
async function readEmbeddedBitmap(state: ArchiveState, data: Cursor): Promise<{ name: string; bytes: Uint8Array } | undefined> {
  const [major] = data.version();
  if (major !== 1) return undefined;
  const name = charge(state, data.wstring(state.limits.maxMetadataBytes));
  data.u32();
  const mode = data.i32();
  let bytes: Uint8Array | undefined;
  if (mode === 0) { const size = data.u32(); if (size > state.limits.maxFileBytes) fail("RHINO_FILE_LIMIT", "3DM embedded bitmap exceeds limits."); bytes = data.take(size).slice(); }
  else if (mode === 1) {
    const size = new DataView(data.bytes.buffer, data.bytes.byteOffset + data.offset, 4).getUint32(0, true);
    if (size > state.limits.maxFileBytes) fail("RHINO_FILE_LIMIT", "3DM embedded bitmap exceeds limits.");
    bytes = await readCompressedBuffer(state, data, size);
  }
  return bytes && name ? { name, bytes } : undefined;
}

/**
 * ON_Light. Rhino intensity is a unitless 0..1 dimmer: point and spot lights map 1 to 100 cd, directional
 * lights 1 to 3 lux, multiplied by the linear diffuse colour's brightness, unless a wattage is stored, which
 * becomes candela at 683 lm/W over 4 pi steradians.
 */
function readLight(state: ArchiveState, data: Cursor, name: string | undefined): RhinoLightData | undefined {
  const [major, minor] = data.version();
  if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM light version.");
  const enabled = data.i32() !== 0, style = data.i32(), intensity = data.f64(), watts = data.f64();
  data.skip(4); const diffuse = data.take(4); data.skip(4);
  const direction = point3(data), location = point3(data);
  const spotAngle = data.f64(); data.f64(); data.skip(24); data.f64(); data.i32(); data.uuid();
  const lightName = charge(state, data.wstring(state.limits.maxMetadataBytes)) || name;
  let length: Vec3 = [0, 0, 0], width: Vec3 = [0, 0, 0], hotspot = 0.5;
  if (minor >= 1) { length = point3(data); width = point3(data); if (minor >= 2) hotspot = data.f64(); }
  if (!enabled) return undefined;
  const linear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const color: Vec3 = [linear(diffuse[0]!), linear(diffuse[1]!), linear(diffuse[2]!)];
  const candela = watts > 0 ? watts * 683 / (4 * Math.PI) : Math.max(0, intensity) * 100;
  const base = { ...(lightName ? { name: lightName } : {}), color };
  switch (style) {
    case 4: case 7: return { ...base, type: "directional", intensity: Math.max(0, intensity) * 3, position: location, direction };
    case 5: case 8: return { ...base, type: "point", intensity: candela, position: location, direction: [0, 0, -1] };
    case 6: case 9: {
      // m_spot_angle is the cone half-angle in degrees (0 to 90).
      const outer = Math.min(Math.PI / 2, Math.max(1e-3, spotAngle * Math.PI / 180));
      return { ...base, type: "spot", intensity: candela, position: location, direction, spot: { innerConeAngle: outer * Math.min(1, Math.max(0, hotspot)), outerConeAngle: outer } };
    }
    case 11: { // linear: point light at the segment centre
      const centre: Vec3 = [location[0] + length[0] / 2, location[1] + length[1] / 2, location[2] + length[2] / 2];
      return { ...base, type: "point", intensity: candela, position: centre, direction: [0, 0, -1], area: { style: "linear", length } };
    }
    case 12: { // rectangular: spot at the rectangle centre along its direction, cone reaching the panel edges
      const centre: Vec3 = [location[0] + (length[0] + width[0]) / 2, location[1] + (length[1] + width[1]) / 2, location[2] + (length[2] + width[2]) / 2];
      return { ...base, type: "spot", intensity: candela, position: centre, direction, spot: { innerConeAngle: Math.PI / 4, outerConeAngle: Math.PI / 2 * 0.95 }, area: { style: "rectangular", length, width } };
    }
    default: return undefined; // ambient (10) and camera-relative styles have no world placement
  }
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
      const lights: RhinoLightData[] = [];
      const embeddedImages = new Map<string, { bytes: Uint8Array; mime: "image/png" | "image/jpeg" }>();
      const dimStyles = new Map<string, DimStyle>();
      const missingGlyphs = { count: 0 };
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
          case TCODE_LIGHT_TABLE:
            await table(content, TCODE_LIGHT_RECORD, (record) => {
              const object = readObject(state, record);
              let name: string | undefined;
              while (record.offset < record.end) {
                const part = readChunk(state, record);
                record.offset = part.end;
                if (part.typecode === TCODE_LIGHT_RECORD_ATTRIBUTES && part.long) name = readAttributes(state, contentOf(state, record, part)).name;
              }
              if (object.classId !== CLASS_LIGHT) return;
              const light = readLight(state, object.data, name);
              if (light) lights.push(light); else report("ambient or disabled light");
            });
            break;
          case TCODE_BITMAP_TABLE:
            await table(content, TCODE_BITMAP_RECORD, async (record) => {
              const object = readObject(state, record);
              if (object.classId !== CLASS_EMBEDDED_BITMAP) { report("bitmap without embedded image file (Windows DIB)"); return; }
              const image = await readEmbeddedBitmap(state, object.data);
              if (!image) return;
              const mime = image.bytes[0] === 0x89 && image.bytes[1] === 0x50 ? "image/png" : image.bytes[0] === 0xff && image.bytes[1] === 0xd8 ? "image/jpeg" : undefined;
              if (mime) embeddedImages.set(image.name, { bytes: image.bytes, mime }); else report("embedded bitmap that is not PNG or JPEG");
            });
            break;
          case TCODE_DIMSTYLE_TABLE:
            if (archiveVersion < 60) break;
            await table(content, TCODE_DIMSTYLE_RECORD, (record) => {
              const object = readObject(state, record);
              if (object.classId !== CLASS_DIMSTYLE) return;
              const style = readDimStyle(state, object.data);
              if (style?.id) dimStyles.set(style.id, style.style);
            });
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
                // Cached render meshes when present; otherwise the trimmed NURBS faces are tessellated.
                const start = object.data.offset;
                const meshes = await readBrepRenderMeshes(state, object.data, budget);
                const drawn = meshes?.length ? meshes : tessellateBrep(state, new Cursor(object.data.bytes, start, object.data.end), budget);
                if (!drawn.length) { report("Brep with no faces"); return; }
                entries.set(attributes.id, { kind: "mesh", attributes, meshes: drawn });
              } else if (object.classId === CLASS_EXTRUSION) {
                const start = object.data.offset;
                const meshes = await readExtrusionMeshes(state, object.data, budget);
                entries.set(attributes.id, { kind: "mesh", attributes, meshes: meshes?.length ? meshes : tessellateExtrusion(state, new Cursor(object.data.bytes, start, object.data.end), budget) });
              } else if (CLASS_GEOMETRY[object.classId]?.endsWith("-curve")) {
                const lines = curveLines(curveFromClass(state, object.classId, object.data));
                budget.vertices += lines.positions.length;
                entries.set(attributes.id, { kind: "mesh", attributes, meshes: [lines] });
              } else if (CLASS_GEOMETRY[object.classId]?.endsWith("-surface")) {
                // An untrimmed standalone surface: its whole domain.
                const t = tessellateFace(surfaceFromClass(state, object.classId, object.data), [], false, Math.max(1, limits.maxFaces - budget.faces));
                budget.vertices += t.positions.length; budget.faces += t.triangles.length;
                if (budget.vertices > limits.maxVertices || budget.faces > limits.maxFaces) fail("RHINO_GEOMETRY_LIMIT", "Tessellated 3DM geometry exceeds limits.");
                entries.set(attributes.id, { kind: "mesh", attributes, meshes: [{ positions: t.positions, normals: t.normals, texcoords: t.uvs, faces: t.triangles }] });
              } else if (ANNOTATION_CLASSES.has(object.classId)) {
                // The outline font module is imported only when the archive has an annotation.
                const font = await loadAnnotationFont();
                const meshes = object.classId === CLASS_TEXT_DOT ? readTextDot(state, object.data, dimStyles, missingGlyphs, font) : readAnnotation(state, object.classId, object.data, dimStyles, missingGlyphs, font);
                if (!meshes.length) { report("empty annotation"); return; }
                for (const mesh of meshes) { budget.vertices += mesh.positions.length; budget.faces += mesh.faces.length; }
                if (budget.vertices > limits.maxVertices || budget.faces > limits.maxFaces) fail("RHINO_GEOMETRY_LIMIT", "Annotation geometry exceeds limits.");
                entries.set(attributes.id, { kind: "mesh", attributes, meshes });
              } else if (object.classId === CLASS_LIGHT) {
                const light = readLight(state, object.data, attributes.name);
                if (light) lights.push(light); else report("ambient or disabled light");
                return;
              } else if (object.classId === CLASS_HATCH) {
                entries.set(attributes.id, { kind: "mesh", attributes, meshes: [tessellateHatch(state, object.data)] });
              } else if (object.classId === CLASS_SUBD) {
                const mesh = tessellateSubD(state, object.data);
                if (!mesh) { report("empty SubD"); return; }
                budget.vertices += mesh.positions.length; budget.faces += mesh.faces.length;
                entries.set(attributes.id, { kind: "mesh", attributes, meshes: [mesh] });
              } else if (object.classId === CLASS_POINT || object.classId === CLASS_POINT_CLOUD) {
                const [major] = object.data.version();
                if (major !== 1) fail("RHINO_UNSUPPORTED_VERSION", "Unsupported 3DM point version.");
                const points: Vec3[] = [];
                if (object.classId === CLASS_POINT) points.push(point3(object.data));
                else { const flat = doubles(state, object.data, 3); for (let i = 0; i < flat.length; i += 3) points.push([flat[i]!, flat[i + 1]!, flat[i + 2]!]); }
                budget.vertices += points.length;
                if (budget.vertices > limits.maxVertices) fail("RHINO_GEOMETRY_LIMIT", "Decoded 3DM geometry exceeds limits.");
                entries.set(attributes.id, { kind: "mesh", attributes, meshes: [{ positions: points as unknown as RhinoMeshData["positions"], faces: [], topology: "points" }] });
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
      const textured = materials.reduce((sum, material) => sum + material.textures, 0);
      if (textured) report("material texture slots other than diffuse, bump and opacity", textured);
      if (missingGlyphs.count) report("annotation characters outside the embedded Noto Sans Latin-1 font", missingGlyphs.count);
      return {
        document: {
          metersPerUnit,
          objects,
          materials: materials.map(({ textures: _textures, ...material }) => material),
          unsupportedObjects: [...unsupported].map(([type, count]) => ({ type, count })),
          ...(lights.length ? { lights } : {}),
          ...(embeddedImages.size ? { embeddedImages } : {})
        }
      };
    }
  };
}
