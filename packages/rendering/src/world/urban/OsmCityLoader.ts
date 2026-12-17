/**
 * Aura3D 6.4.0 (WP-16) — Compact Binary OpenStreetMap (OSM) City Packager,
 * Decoder, Frustum-Culled Chunk Streamer & Batched Extrusion Mesh Builder.
 *
 * Binary container ("AOSM" v1):
 * - 64-byte little-endian header with geodetic anchor, quantization scale,
 *   world bounds, building count, tree count, and total vertex count.
 * - Quantized int16 polygon footprints (cm-level precision), decimetre heights
 *   and base elevations, construction decade, architectural archetype, flags,
 *   and street tree positions/species.
 * - Trailing FNV-1a 32-bit integrity checksum verified on decode.
 * - Zero top-level side effects, zero Three.js, WebGPU + WebGL2 compatible.
 */

export const OSM_CITY_MAGIC = 0x414f534d; // "AOSM"
export const OSM_CITY_VERSION = 1;
export const OSM_CITY_HEADER_BYTES = 64;

export type OsmBuildingArchetype =
  | "residential"
  | "commercial"
  | "office"
  | "industrial"
  | "civic"
  | "historic"
  | "mixed"
  | "tower";

export const OSM_BUILDING_ARCHETYPES: readonly OsmBuildingArchetype[] = Object.freeze([
  "residential",
  "commercial",
  "office",
  "industrial",
  "civic",
  "historic",
  "mixed",
  "tower"
]);

export type OsmTreeSpecies = "oak" | "plane" | "linden" | "maple" | "birch" | "pine" | "palm" | "cherry";

export const OSM_TREE_SPECIES: readonly OsmTreeSpecies[] = Object.freeze([
  "oak",
  "plane",
  "linden",
  "maple",
  "birch",
  "pine",
  "palm",
  "cherry"
]);

export interface OsmBuildingRecord {
  readonly id: number;
  /** Simple 2D polygon footprint vertices `[x, z]` in local city metres (`>= 3` vertices). */
  readonly footprint: readonly (readonly [number, number])[];
  /** Extruded building roof height in metres (`> 0`). */
  readonly height: number;
  /** Ground/plinth base elevation in metres (default `0`). */
  readonly baseElevation?: number;
  /** Construction decade (e.g., `1920`, `1980`, `2020`, or `0` for unknown). */
  readonly decade?: number;
  /** Architectural facade/roof archetype (default `"mixed"`). */
  readonly archetype?: OsmBuildingArchetype;
  /** Enable 1-quad parallax room interiors on facades (default `true`). */
  readonly interiors?: boolean;
  /** Optional pitched roof flag (default `false`). */
  readonly pitchedRoof?: boolean;
  /** Optional landmark highlight flag (default `false`). */
  readonly landmark?: boolean;
}

export interface OsmTreeRecord {
  readonly x: number;
  readonly z: number;
  readonly y?: number;
  readonly height: number;
  readonly species?: OsmTreeSpecies;
}

export interface OsmCityDataset {
  readonly originLon?: number;
  readonly originLat?: number;
  /** Quantization step in metres for footprint/tree XZ coordinates (default auto `>= 0.05`). */
  readonly quantScaleMeters?: number;
  readonly buildings: readonly OsmBuildingRecord[];
  readonly trees: readonly OsmTreeRecord[];
  readonly bounds?: OsmCityBounds;
}

export interface OsmCityBounds {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
}

export interface OsmFrustumPlane {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
}

export interface OsmChunkMeshBatch {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly archetypeIds: Uint8Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

export interface OsmCityChunkBatch {
  readonly key: string;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly bounds: OsmCityBounds;
  readonly buildingCount: number;
  readonly treeCount: number;
  readonly buildingsMesh: OsmChunkMeshBatch;
  /** Packed `[x, y, z, height, speciesCode]` floats per tree (`5` floats/tree). */
  readonly treeInstances: Float32Array;
}

export interface OsmCityStreamerOptions {
  /** World XZ chunk edge length in metres (default `128`). */
  readonly chunkSizeMeters?: number;
  /** Maximum cached GPU-ready chunk batches before LRU eviction (default `64`). */
  readonly maxResidentChunks?: number;
  /** Default camera far cull distance in metres (default `1500`). */
  readonly maxDrawDistance?: number;
  /** Include street trees in streamed chunk batches (default `true`). */
  readonly includeTrees?: boolean;
  /** Emit parallax-ready room UV tiling on building facades (default `true`). */
  readonly interiors?: boolean;
}

export interface OsmCityStreamerStats {
  readonly totalChunks: number;
  readonly visibleChunks: number;
  readonly culledChunks: number;
  readonly residentChunks: number;
  readonly visibleBuildings: number;
  readonly visibleTrees: number;
  readonly visibleTriangles: number;
  readonly drawCalls: number;
}

/* -------------------------------------------------------------------------- */
/* Checksum & Validation Helpers                                              */
/* -------------------------------------------------------------------------- */

function fnv1a32(bytes: Uint8Array, length: number): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < length; i += 1) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function assertFinite(value: number, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`OsmCityLoader: ${label} must be a finite number.`);
  }
  return value;
}

function encodeDecade(decade: number | undefined): number {
  if (decade === undefined || decade === 0) return 0;
  assertFinite(decade, "building.decade");
  if (decade < 1800 || decade > 4350) {
    throw new RangeError(`OsmCityLoader: building.decade must be 0 or in [1800, 4350], got ${decade}.`);
  }
  return Math.max(1, Math.min(255, Math.round((decade - 1800) / 10)));
}

function decodeDecade(code: number): number {
  return code === 0 ? 0 : 1800 + code * 10;
}

function archetypeToCode(arch: OsmBuildingArchetype | undefined): number {
  if (arch === undefined) return 6; // "mixed"
  const idx = OSM_BUILDING_ARCHETYPES.indexOf(arch);
  if (idx === -1) {
    throw new RangeError(`OsmCityLoader: unknown building archetype "${String(arch)}".`);
  }
  return idx;
}

function speciesToCode(species: OsmTreeSpecies | undefined): number {
  if (species === undefined) return 0; // "oak"
  const idx = OSM_TREE_SPECIES.indexOf(species);
  if (idx === -1) {
    throw new RangeError(`OsmCityLoader: unknown tree species "${String(species)}".`);
  }
  return idx;
}

/* -------------------------------------------------------------------------- */
/* Binary OSM City Encoder & Decoder                                          */
/* -------------------------------------------------------------------------- */

/**
 * Pack OSM building footprints, heights, construction decades/archetypes, and
 * street tree positions into the compact `AOSM` v1 binary format with FNV-1a checksum.
 */
export function encodeOsmCityBinary(dataset: OsmCityDataset): Uint8Array {
  if (!dataset || typeof dataset !== "object") {
    throw new RangeError("encodeOsmCityBinary: dataset object is required.");
  }
  if (!Array.isArray(dataset.buildings) || !Array.isArray(dataset.trees)) {
    throw new RangeError("encodeOsmCityBinary: dataset.buildings and dataset.trees must be arrays.");
  }

  const originLon = assertFinite(dataset.originLon ?? 0, "originLon");
  const originLat = assertFinite(dataset.originLat ?? 0, "originLat");

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let totalVertexCount = 0;

  for (let i = 0; i < dataset.buildings.length; i += 1) {
    const b = dataset.buildings[i]!;
    if (!Number.isInteger(b.id) || b.id < 0 || b.id > 0xffffffff) {
      throw new RangeError(`encodeOsmCityBinary: buildings[${i}].id must be a uint32.`);
    }
    if (!Array.isArray(b.footprint) || b.footprint.length < 3 || b.footprint.length > 65535) {
      throw new RangeError(`encodeOsmCityBinary: buildings[${i}].footprint must have 3..65535 vertices.`);
    }
    const h = assertFinite(b.height, `buildings[${i}].height`);
    if (h <= 0 || h > 6553.5) {
      throw new RangeError(`encodeOsmCityBinary: buildings[${i}].height must be in (0, 6553.5].`);
    }
    const baseY = assertFinite(b.baseElevation ?? 0, `buildings[${i}].baseElevation`);
    if (baseY < -3276.8 || baseY > 3276.7) {
      throw new RangeError(`encodeOsmCityBinary: buildings[${i}].baseElevation out of int16 decimetre range.`);
    }
    encodeDecade(b.decade);
    archetypeToCode(b.archetype);

    totalVertexCount += b.footprint.length;
    for (let v = 0; v < b.footprint.length; v += 1) {
      const pt = b.footprint[v]!;
      if (!Array.isArray(pt) || pt.length !== 2) {
        throw new RangeError(`encodeOsmCityBinary: buildings[${i}].footprint[${v}] must be [x, z].`);
      }
      const x = assertFinite(pt[0], `buildings[${i}].footprint[${v}][0]`);
      const z = assertFinite(pt[1], `buildings[${i}].footprint[${v}][1]`);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }

  for (let i = 0; i < dataset.trees.length; i += 1) {
    const t = dataset.trees[i]!;
    const x = assertFinite(t.x, `trees[${i}].x`);
    const z = assertFinite(t.z, `trees[${i}].z`);
    assertFinite(t.y ?? 0, `trees[${i}].y`);
    const h = assertFinite(t.height, `trees[${i}].height`);
    if (h <= 0 || h > 63.75) {
      throw new RangeError(`encodeOsmCityBinary: trees[${i}].height must be in (0, 63.75].`);
    }
    speciesToCode(t.species);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    maxX = 0;
    minZ = 0;
    maxZ = 0;
  }

  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;
  const halfSpan = Math.max(Math.abs(maxX - centerX), Math.abs(maxZ - centerZ));
  const minRequiredScale = Math.max(0.01, halfSpan / 32760);

  let quantScale: number;
  if (dataset.quantScaleMeters !== undefined) {
    quantScale = assertFinite(dataset.quantScaleMeters, "quantScaleMeters");
    if (quantScale <= 0) {
      throw new RangeError("encodeOsmCityBinary: quantScaleMeters must be positive.");
    }
    if (halfSpan / quantScale > 32767) {
      throw new RangeError(
        `encodeOsmCityBinary: quantScaleMeters (${quantScale}) overflows int16 for city span ${halfSpan * 2}m; minimum is ${minRequiredScale.toFixed(4)}m.`
      );
    }
  } else {
    quantScale = Math.max(0.05, minRequiredScale);
  }

  const buildingFixedBytes = 16;
  const buildingsBytes = dataset.buildings.length * buildingFixedBytes + totalVertexCount * 4;
  const treesBytes = dataset.trees.length * 8;
  const totalBytes = OSM_CITY_HEADER_BYTES + buildingsBytes + treesBytes + 4;

  const buffer = new Uint8Array(totalBytes);
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  // Header (64 bytes)
  view.setUint32(0, OSM_CITY_MAGIC, true);
  view.setUint16(4, OSM_CITY_VERSION, true);
  view.setUint16(6, 0, true);
  view.setFloat64(8, originLon, true);
  view.setFloat64(16, originLat, true);
  view.setFloat32(24, quantScale, true);
  view.setFloat32(28, centerX, true);
  view.setFloat32(32, centerZ, true);
  view.setFloat32(36, minX, true);
  view.setFloat32(40, minZ, true);
  view.setFloat32(44, maxX, true);
  view.setFloat32(48, maxZ, true);
  view.setUint32(52, dataset.buildings.length, true);
  view.setUint32(56, dataset.trees.length, true);
  view.setUint32(60, totalVertexCount, true);

  let offset = OSM_CITY_HEADER_BYTES;
  const clampI16 = (v: number): number => Math.max(-32768, Math.min(32767, Math.round(v)));

  for (const b of dataset.buildings) {
    view.setUint32(offset, b.id >>> 0, true);
    view.setUint16(offset + 4, b.footprint.length, true);
    view.setUint16(offset + 6, Math.max(1, Math.min(65535, Math.round(b.height * 10))), true);
    view.setInt16(offset + 8, clampI16((b.baseElevation ?? 0) * 10), true);
    view.setUint8(offset + 10, encodeDecade(b.decade));
    view.setUint8(offset + 11, archetypeToCode(b.archetype));
    const flags =
      ((b.interiors ?? true) ? 1 : 0) |
      (b.pitchedRoof ? 2 : 0) |
      (b.landmark ? 4 : 0);
    view.setUint8(offset + 12, flags);
    view.setUint8(offset + 13, 0);
    view.setUint16(offset + 14, 0, true);
    offset += buildingFixedBytes;

    for (const [vx, vz] of b.footprint) {
      view.setInt16(offset, clampI16((vx - centerX) / quantScale), true);
      view.setInt16(offset + 2, clampI16((vz - centerZ) / quantScale), true);
      offset += 4;
    }
  }

  for (const t of dataset.trees) {
    view.setInt16(offset, clampI16((t.x - centerX) / quantScale), true);
    view.setInt16(offset + 2, clampI16((t.z - centerZ) / quantScale), true);
    view.setInt16(offset + 4, clampI16((t.y ?? 0) * 10), true);
    view.setUint8(offset + 6, Math.max(1, Math.min(255, Math.round(t.height * 4))));
    view.setUint8(offset + 7, speciesToCode(t.species));
    offset += 8;
  }

  const checksum = fnv1a32(buffer, totalBytes - 4);
  view.setUint32(offset, checksum, true);
  return buffer;
}

/**
 * Decode and integrity-verify an `AOSM` v1 binary city payload into structured
 * building polygons, heights, construction decades/archetypes, and street trees.
 */
export function decodeOsmCityBinary(input: Uint8Array | ArrayBuffer): OsmCityDataset {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < OSM_CITY_HEADER_BYTES + 4) {
    throw new RangeError(
      `decodeOsmCityBinary: buffer too short (${bytes.byteLength} B, minimum ${OSM_CITY_HEADER_BYTES + 4} B).`
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== OSM_CITY_MAGIC) {
    throw new RangeError(`decodeOsmCityBinary: invalid magic 0x${magic.toString(16)}, expected 0x${OSM_CITY_MAGIC.toString(16)}.`);
  }
  const version = view.getUint16(4, true);
  if (version !== OSM_CITY_VERSION) {
    throw new RangeError(`decodeOsmCityBinary: unsupported version ${version}, expected ${OSM_CITY_VERSION}.`);
  }

  const expectedChecksum = view.getUint32(bytes.byteLength - 4, true);
  const actualChecksum = fnv1a32(bytes, bytes.byteLength - 4);
  if (expectedChecksum !== actualChecksum) {
    throw new RangeError(
      `decodeOsmCityBinary: checksum mismatch (expected 0x${expectedChecksum.toString(16)}, got 0x${actualChecksum.toString(16)}).`
    );
  }

  const originLon = view.getFloat64(8, true);
  const originLat = view.getFloat64(16, true);
  const quantScale = view.getFloat32(24, true);
  const centerX = view.getFloat32(28, true);
  const centerZ = view.getFloat32(32, true);
  const minX = view.getFloat32(36, true);
  const minZ = view.getFloat32(40, true);
  const maxX = view.getFloat32(44, true);
  const maxZ = view.getFloat32(48, true);
  const buildingCount = view.getUint32(52, true);
  const treeCount = view.getUint32(56, true);
  const totalVertexCount = view.getUint32(60, true);

  if (!Number.isFinite(quantScale) || quantScale <= 0) {
    throw new RangeError("decodeOsmCityBinary: invalid quantization scale in header.");
  }

  const expectedBytes = OSM_CITY_HEADER_BYTES + buildingCount * 16 + totalVertexCount * 4 + treeCount * 8 + 4;
  if (bytes.byteLength !== expectedBytes) {
    throw new RangeError(
      `decodeOsmCityBinary: payload size mismatch (got ${bytes.byteLength} B, header expects ${expectedBytes} B).`
    );
  }

  let offset = OSM_CITY_HEADER_BYTES;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let decodedVertices = 0;

  const buildings: OsmBuildingRecord[] = [];
  for (let i = 0; i < buildingCount; i += 1) {
    const id = view.getUint32(offset, true);
    const vCount = view.getUint16(offset + 4, true);
    if (vCount < 3) {
      throw new RangeError(`decodeOsmCityBinary: building ${id} has fewer than 3 vertices (${vCount}).`);
    }
    const height = view.getUint16(offset + 6, true) / 10;
    const baseElevation = view.getInt16(offset + 8, true) / 10;
    const decade = decodeDecade(view.getUint8(offset + 10));
    const archCode = view.getUint8(offset + 11);
    const archetype = OSM_BUILDING_ARCHETYPES[archCode] ?? "mixed";
    const flags = view.getUint8(offset + 12);
    offset += 16;

    const footprint: (readonly [number, number])[] = [];
    for (let v = 0; v < vCount; v += 1) {
      const x = centerX + view.getInt16(offset, true) * quantScale;
      const z = centerZ + view.getInt16(offset + 2, true) * quantScale;
      offset += 4;
      footprint.push(Object.freeze([x, z] as const));
    }
    decodedVertices += vCount;
    if (baseElevation < minY) minY = baseElevation;
    if (baseElevation + height > maxY) maxY = baseElevation + height;

    buildings.push(
      Object.freeze({
        id,
        footprint: Object.freeze(footprint),
        height,
        baseElevation,
        decade,
        archetype,
        interiors: (flags & 1) !== 0,
        pitchedRoof: (flags & 2) !== 0,
        landmark: (flags & 4) !== 0
      })
    );
  }

  if (decodedVertices !== totalVertexCount) {
    throw new RangeError(
      `decodeOsmCityBinary: decoded vertex count ${decodedVertices} does not match header ${totalVertexCount}.`
    );
  }

  const trees: OsmTreeRecord[] = [];
  for (let i = 0; i < treeCount; i += 1) {
    const x = centerX + view.getInt16(offset, true) * quantScale;
    const z = centerZ + view.getInt16(offset + 2, true) * quantScale;
    const y = view.getInt16(offset + 4, true) / 10;
    const height = view.getUint8(offset + 6) / 4;
    const speciesCode = view.getUint8(offset + 7);
    const species = OSM_TREE_SPECIES[speciesCode] ?? "oak";
    offset += 8;

    if (y < minY) minY = y;
    if (y + height > maxY) maxY = y + height;
    trees.push(Object.freeze({ x, y, z, height, species }));
  }

  if (!Number.isFinite(minY)) {
    minY = 0;
    maxY = 0;
  }

  return Object.freeze({
    originLon,
    originLat,
    quantScaleMeters: quantScale,
    buildings: Object.freeze(buildings),
    trees: Object.freeze(trees),
    bounds: Object.freeze({ minX, minY, minZ, maxX, maxY, maxZ })
  });
}

/* -------------------------------------------------------------------------- */
/* Frustum Plane Extraction & AABB Culling                                    */
/* -------------------------------------------------------------------------- */

/**
 * Extract 6 normalized frustum planes (Left, Right, Bottom, Top, Near, Far)
 * from a 4×4 column-major view-projection matrix (Gribb-Hartmann method).
 */
export function extractOsmFrustumPlanes(
  viewProjection: ArrayLike<number>,
  clipZeroToOne = false
): readonly OsmFrustumPlane[] {
  if (!viewProjection || viewProjection.length !== 16) {
    throw new RangeError("extractOsmFrustumPlanes: viewProjection must have 16 finite elements.");
  }
  for (let i = 0; i < 16; i += 1) {
    if (!Number.isFinite(viewProjection[i]!)) {
      throw new RangeError(`extractOsmFrustumPlanes: viewProjection[${i}] is non-finite.`);
    }
  }
  const m = viewProjection;
  const row = (r: number): [number, number, number, number] => [m[r]!, m[4 + r]!, m[8 + r]!, m[12 + r]!];
  const r0 = row(0);
  const r1 = row(1);
  const r2 = row(2);
  const r3 = row(3);

  const normalizePlane = (a: number, b: number, c: number, d: number): OsmFrustumPlane => {
    const len = Math.hypot(a, b, c);
    if (len <= 1e-12) return Object.freeze({ a: 0, b: 0, c: 0, d: 0 });
    return Object.freeze({ a: a / len, b: b / len, c: c / len, d: d / len });
  };

  const left = normalizePlane(r3[0] + r0[0], r3[1] + r0[1], r3[2] + r0[2], r3[3] + r0[3]);
  const right = normalizePlane(r3[0] - r0[0], r3[1] - r0[1], r3[2] - r0[2], r3[3] - r0[3]);
  const bottom = normalizePlane(r3[0] + r1[0], r3[1] + r1[1], r3[2] + r1[2], r3[3] + r1[3]);
  const top = normalizePlane(r3[0] - r1[0], r3[1] - r1[1], r3[2] - r1[2], r3[3] - r1[3]);
  const near = clipZeroToOne
    ? normalizePlane(r2[0], r2[1], r2[2], r2[3])
    : normalizePlane(r3[0] + r2[0], r3[1] + r2[1], r3[2] + r2[2], r3[3] + r2[3]);
  const far = normalizePlane(r3[0] - r2[0], r3[1] - r2[1], r3[2] - r2[2], r3[3] - r2[3]);

  return Object.freeze([left, right, bottom, top, near, far] as const);
}

/** Test an axis-aligned 3D bounding box against 6 normalized frustum planes. */
export function testOsmAabbAgainstFrustum(bounds: OsmCityBounds, planes: readonly OsmFrustumPlane[]): boolean {
  for (let i = 0; i < planes.length; i += 1) {
    const p = planes[i]!;
    const px = p.a >= 0 ? bounds.maxX : bounds.minX;
    const py = p.b >= 0 ? bounds.maxY : bounds.minY;
    const pz = p.c >= 0 ? bounds.maxZ : bounds.minZ;
    if (p.a * px + p.b * py + p.c * pz + p.d < 0) {
      return false;
    }
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/* Simple Polygon Ear-Clipping & Building Extrusion Batcher                   */
/* -------------------------------------------------------------------------- */

/** Signed area in XZ plane: positive when polygon is CCW viewed from `+Y`. */
function signedAreaXZ(poly: readonly (readonly [number, number])[]): number {
  let area2 = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    // Cross (a -> b) in XZ looking down +Y: z_a*x_b - x_a*z_b
    area2 += a[1] * b[0] - a[0] * b[1];
  }
  return area2 * 0.5;
}

function cross2XZ(a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): number {
  const abx = b[0] - a[0];
  const abz = b[1] - a[1];
  const acx = c[0] - a[0];
  const acz = c[1] - a[1];
  return abz * acx - abx * acz;
}

function pointInTriangleXZ(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number]
): boolean {
  const c1 = cross2XZ(a, b, p);
  const c2 = cross2XZ(b, c, p);
  const c3 = cross2XZ(c, a, p);
  return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6;
}

/** Ear-clipping triangulation of a CCW (viewed from `+Y`) simple 2D polygon in XZ. */
function triangulatePolygonXZ(poly: readonly (readonly [number, number])[]): number[] {
  const n = poly.length;
  if (n < 3) return [];
  if (n === 3) return [0, 1, 2];

  const remaining: number[] = [];
  for (let i = 0; i < n; i += 1) remaining.push(i);
  const tris: number[] = [];
  let guard = n * n;

  while (remaining.length > 3 && guard > 0) {
    guard -= 1;
    let clipped = false;
    for (let i = 0; i < remaining.length; i += 1) {
      const prev = remaining[(i + remaining.length - 1) % remaining.length]!;
      const curr = remaining[i]!;
      const next = remaining[(i + 1) % remaining.length]!;
      const a = poly[prev]!;
      const b = poly[curr]!;
      const c = poly[next]!;
      if (cross2XZ(a, b, c) <= 1e-8) continue;

      let containsAny = false;
      for (let j = 0; j < remaining.length; j += 1) {
        const testIdx = remaining[j]!;
        if (testIdx === prev || testIdx === curr || testIdx === next) continue;
        if (pointInTriangleXZ(poly[testIdx]!, a, b, c)) {
          containsAny = true;
          break;
        }
      }
      if (!containsAny) {
        tris.push(prev, curr, next);
        remaining.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) {
      // Degenerate fallback fan for nearly-collinear OSM vertices
      for (let i = 1; i < remaining.length - 1; i += 1) {
        tris.push(remaining[0]!, remaining[i]!, remaining[i + 1]!);
      }
      break;
    }
  }
  if (remaining.length === 3) {
    tris.push(remaining[0]!, remaining[1]!, remaining[2]!);
  }
  return tris;
}

function buildBatchedChunkBuildings(
  buildings: readonly OsmBuildingRecord[],
  interiorsEnabled: boolean
): OsmChunkMeshBatch {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const archetypeIds: number[] = [];
  const indices: number[] = [];

  for (const b of buildings) {
    if (b.footprint.length < 3) continue;
    const rawPoly = b.footprint;
    const ccwPoly = signedAreaXZ(rawPoly) >= 0 ? rawPoly : [...rawPoly].reverse();
    const baseY = b.baseElevation ?? 0;
    const topY = baseY + b.height;
    const archCode = archetypeToCode(b.archetype);
    const tileMetersW = interiorsEnabled && (b.interiors ?? true) ? 3.2 : 6.0;
    const tileMetersH = interiorsEnabled && (b.interiors ?? true) ? 3.4 : 6.0;

    // Extrude facade wall quads with outward CCW normals
    for (let i = 0; i < ccwPoly.length; i += 1) {
      const a = ccwPoly[i]!;
      const c = ccwPoly[(i + 1) % ccwPoly.length]!;
      const ex = c[0] - a[0];
      const ez = c[1] - a[1];
      const segLen = Math.hypot(ex, ez);
      if (segLen <= 1e-5) continue;
      // Outward normal for CCW polygon viewed from +Y is (-ez, 0, ex) / len
      const nx = -ez / segLen;
      const nz = ex / segLen;
      const uSpan = segLen / tileMetersW;
      const vSpan = b.height / tileMetersH;

      const baseVert = positions.length / 3;
      positions.push(a[0], baseY, a[1], c[0], baseY, c[1], c[0], topY, c[1], a[0], topY, a[1]);
      normals.push(nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz);
      uvs.push(0, 0, uSpan, 0, uSpan, vSpan, 0, vSpan);
      archetypeIds.push(archCode, archCode, archCode, archCode);
      indices.push(baseVert, baseVert + 1, baseVert + 2, baseVert, baseVert + 2, baseVert + 3);
    }

    // Extrude flat roof cap (+Y upward normal)
    const roofTris = triangulatePolygonXZ(ccwPoly);
    if (roofTris.length >= 3) {
      const roofBase = positions.length / 3;
      let rMinX = Number.POSITIVE_INFINITY;
      let rMinZ = Number.POSITIVE_INFINITY;
      for (const [vx, vz] of ccwPoly) {
        if (vx < rMinX) rMinX = vx;
        if (vz < rMinZ) rMinZ = vz;
      }
      for (const [vx, vz] of ccwPoly) {
        positions.push(vx, topY, vz);
        normals.push(0, 1, 0);
        uvs.push((vx - rMinX) * 0.1, (vz - rMinZ) * 0.1);
        archetypeIds.push(archCode);
      }
      for (let t = 0; t < roofTris.length; t += 3) {
        indices.push(roofBase + roofTris[t]!, roofBase + roofTris[t + 1]!, roofBase + roofTris[t + 2]!);
      }
    }
  }

  return Object.freeze({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    archetypeIds: Uint8Array.from(archetypeIds),
    indices: Uint32Array.from(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3
  });
}

/* -------------------------------------------------------------------------- */
/* Frustum-Culled Streaming Chunk Manager                                     */
/* -------------------------------------------------------------------------- */

interface InternalChunkRecord {
  readonly key: string;
  readonly chunkX: number;
  readonly chunkZ: number;
  readonly bounds: OsmCityBounds;
  readonly buildings: OsmBuildingRecord[];
  readonly trees: OsmTreeRecord[];
  batch: OsmCityChunkBatch | null;
  lastUsedTick: number;
}

/**
 * Spatial chunk frustum culler & lazy mesh batcher for streaming binary OSM
 * city datasets at 60 fps on WebGPU and WebGL2.
 */
export class OsmCityChunkStreamer {
  readonly dataset: OsmCityDataset;
  readonly chunkSizeMeters: number;
  readonly maxResidentChunks: number;
  readonly maxDrawDistance: number;
  readonly includeTrees: boolean;
  readonly interiors: boolean;

  private readonly chunks = new Map<string, InternalChunkRecord>();
  private visible: OsmCityChunkBatch[] = [];
  private tick = 0;

  constructor(dataset: OsmCityDataset, options: OsmCityStreamerOptions = {}) {
    if (!dataset || !Array.isArray(dataset.buildings) || !Array.isArray(dataset.trees)) {
      throw new RangeError("OsmCityChunkStreamer: valid decoded OsmCityDataset is required.");
    }
    const chunkSize = assertFinite(options.chunkSizeMeters ?? 128, "chunkSizeMeters");
    if (chunkSize <= 0 || chunkSize > 10000) {
      throw new RangeError(`OsmCityChunkStreamer: chunkSizeMeters must be in (0, 10000], got ${chunkSize}.`);
    }
    const maxResident = options.maxResidentChunks ?? 64;
    if (!Number.isInteger(maxResident) || maxResident < 1 || maxResident > 4096) {
      throw new RangeError(`OsmCityChunkStreamer: maxResidentChunks must be an integer in [1, 4096].`);
    }
    const maxDist = assertFinite(options.maxDrawDistance ?? 1500, "maxDrawDistance");
    if (maxDist <= 0) {
      throw new RangeError("OsmCityChunkStreamer: maxDrawDistance must be positive.");
    }

    this.dataset = dataset;
    this.chunkSizeMeters = chunkSize;
    this.maxResidentChunks = maxResident;
    this.maxDrawDistance = maxDist;
    this.includeTrees = options.includeTrees ?? true;
    this.interiors = options.interiors ?? true;

    this.partitionDataset();
  }

  private getOrCreateChunk(cx: number, cz: number): InternalChunkRecord {
    const key = `${cx}:${cz}`;
    let rec = this.chunks.get(key);
    if (!rec) {
      rec = {
        key,
        chunkX: cx,
        chunkZ: cz,
        bounds: {
          minX: Number.POSITIVE_INFINITY,
          minY: Number.POSITIVE_INFINITY,
          minZ: Number.POSITIVE_INFINITY,
          maxX: Number.NEGATIVE_INFINITY,
          maxY: Number.NEGATIVE_INFINITY,
          maxZ: Number.NEGATIVE_INFINITY
        },
        buildings: [],
        trees: [],
        batch: null,
        lastUsedTick: 0
      };
      this.chunks.set(key, rec);
    }
    return rec;
  }

  private expandBounds(
    rec: InternalChunkRecord,
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number
  ): void {
    const b = rec.bounds as {
      minX: number;
      minY: number;
      minZ: number;
      maxX: number;
      maxY: number;
      maxZ: number;
    };
    if (minX < b.minX) b.minX = minX;
    if (minY < b.minY) b.minY = minY;
    if (minZ < b.minZ) b.minZ = minZ;
    if (maxX > b.maxX) b.maxX = maxX;
    if (maxY > b.maxY) b.maxY = maxY;
    if (maxZ > b.maxZ) b.maxZ = maxZ;
  }

  private partitionDataset(): void {
    for (const b of this.dataset.buildings) {
      if (b.footprint.length < 3) continue;
      let sumX = 0;
      let sumZ = 0;
      let bMinX = Number.POSITIVE_INFINITY;
      let bMaxX = Number.NEGATIVE_INFINITY;
      let bMinZ = Number.POSITIVE_INFINITY;
      let bMaxZ = Number.NEGATIVE_INFINITY;
      for (const [vx, vz] of b.footprint) {
        sumX += vx;
        sumZ += vz;
        if (vx < bMinX) bMinX = vx;
        if (vx > bMaxX) bMaxX = vx;
        if (vz < bMinZ) bMinZ = vz;
        if (vz > bMaxZ) bMaxZ = vz;
      }
      const cx = Math.floor(sumX / b.footprint.length / this.chunkSizeMeters);
      const cz = Math.floor(sumZ / b.footprint.length / this.chunkSizeMeters);
      const rec = this.getOrCreateChunk(cx, cz);
      rec.buildings.push(b);
      const baseY = b.baseElevation ?? 0;
      this.expandBounds(rec, bMinX, baseY, bMinZ, bMaxX, baseY + b.height, bMaxZ);
    }

    if (this.includeTrees) {
      for (const t of this.dataset.trees) {
        const cx = Math.floor(t.x / this.chunkSizeMeters);
        const cz = Math.floor(t.z / this.chunkSizeMeters);
        const rec = this.getOrCreateChunk(cx, cz);
        rec.trees.push(t);
        const baseY = t.y ?? 0;
        const r = Math.max(1.0, t.height * 0.35);
        this.expandBounds(rec, t.x - r, baseY, t.z - r, t.x + r, baseY + t.height, t.z + r);
      }
    }
  }

  private materializeBatch(rec: InternalChunkRecord): OsmCityChunkBatch {
    if (rec.batch) return rec.batch;
    const buildingsMesh = buildBatchedChunkBuildings(rec.buildings, this.interiors);
    const treeInstances = new Float32Array(rec.trees.length * 5);
    for (let i = 0; i < rec.trees.length; i += 1) {
      const t = rec.trees[i]!;
      const base = i * 5;
      treeInstances[base] = t.x;
      treeInstances[base + 1] = t.y ?? 0;
      treeInstances[base + 2] = t.z;
      treeInstances[base + 3] = t.height;
      treeInstances[base + 4] = speciesToCode(t.species);
    }
    rec.batch = Object.freeze({
      key: rec.key,
      chunkX: rec.chunkX,
      chunkZ: rec.chunkZ,
      bounds: Object.freeze({ ...rec.bounds }),
      buildingCount: rec.buildings.length,
      treeCount: rec.trees.length,
      buildingsMesh,
      treeInstances
    });
    return rec.batch;
  }

  private evictLruIfNeeded(): void {
    const resident: InternalChunkRecord[] = [];
    for (const rec of this.chunks.values()) {
      if (rec.batch) resident.push(rec);
    }
    if (resident.length <= this.maxResidentChunks) return;
    resident.sort((a, b) => a.lastUsedTick - b.lastUsedTick);
    const evictCount = resident.length - this.maxResidentChunks;
    for (let i = 0; i < evictCount; i += 1) {
      resident[i]!.batch = null;
    }
  }

  /**
   * Perform frustum + distance culling across all city chunks and return the
   * batched visible chunk meshes sorted front-to-back relative to the camera.
   */
  update(
    viewProjectionOrPlanes: ArrayLike<number> | readonly OsmFrustumPlane[],
    cameraPosition: readonly [number, number, number],
    options: { readonly maxDrawDistance?: number; readonly clipZeroToOne?: boolean } = {}
  ): readonly OsmCityChunkBatch[] {
    if (!Array.isArray(cameraPosition) || cameraPosition.length !== 3 || !cameraPosition.every(Number.isFinite)) {
      throw new RangeError("OsmCityChunkStreamer.update: cameraPosition must be a finite [x, y, z] tuple.");
    }
    const maxDist = assertFinite(options.maxDrawDistance ?? this.maxDrawDistance, "maxDrawDistance");
    if (maxDist <= 0) {
      throw new RangeError("OsmCityChunkStreamer.update: maxDrawDistance must be positive.");
    }

    const planes: readonly OsmFrustumPlane[] =
      Array.isArray(viewProjectionOrPlanes) &&
      viewProjectionOrPlanes.length === 6 &&
      typeof (viewProjectionOrPlanes[0] as OsmFrustumPlane | undefined)?.a === "number"
        ? (viewProjectionOrPlanes as readonly OsmFrustumPlane[])
        : extractOsmFrustumPlanes(viewProjectionOrPlanes as ArrayLike<number>, options.clipZeroToOne ?? false);

    this.tick += 1;
    const maxDistSq = maxDist * maxDist;
    const camX = cameraPosition[0];
    const camY = cameraPosition[1];
    const camZ = cameraPosition[2];

    const hits: { batch: OsmCityChunkBatch; distSq: number }[] = [];

    for (const rec of this.chunks.values()) {
      const b = rec.bounds;
      // Closest point on chunk AABB to camera for exact distance check
      const clampedX = Math.max(b.minX, Math.min(camX, b.maxX));
      const clampedY = Math.max(b.minY, Math.min(camY, b.maxY));
      const clampedZ = Math.max(b.minZ, Math.min(camZ, b.maxZ));
      const distSq = (clampedX - camX) ** 2 + (clampedY - camY) ** 2 + (clampedZ - camZ) ** 2;
      if (distSq > maxDistSq) continue;

      if (!testOsmAabbAgainstFrustum(b, planes)) continue;

      rec.lastUsedTick = this.tick;
      hits.push({ batch: this.materializeBatch(rec), distSq });
    }

    hits.sort((a, b) => a.distSq - b.distSq);
    this.evictLruIfNeeded();
    this.visible = hits.map((h) => h.batch);
    return this.visible;
  }

  getVisibleChunks(): readonly OsmCityChunkBatch[] {
    return this.visible;
  }

  getTotalChunkCount(): number {
    return this.chunks.size;
  }

  getStats(): OsmCityStreamerStats {
    let residentChunks = 0;
    for (const rec of this.chunks.values()) {
      if (rec.batch) residentChunks += 1;
    }
    let visibleBuildings = 0;
    let visibleTrees = 0;
    let visibleTriangles = 0;
    let drawCalls = 0;
    for (const chunk of this.visible) {
      visibleBuildings += chunk.buildingCount;
      visibleTrees += chunk.treeCount;
      visibleTriangles += chunk.buildingsMesh.triangleCount;
      if (chunk.buildingsMesh.triangleCount > 0) drawCalls += 1;
      if (chunk.treeCount > 0) drawCalls += 1; // 1 instanced draw per visible chunk's trees
    }
    return Object.freeze({
      totalChunks: this.chunks.size,
      visibleChunks: this.visible.length,
      culledChunks: this.chunks.size - this.visible.length,
      residentChunks,
      visibleBuildings,
      visibleTrees,
      visibleTriangles,
      drawCalls
    });
  }
}
