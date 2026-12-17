/**
 * Aura3D 6.4.0 (WP-20) — USGS 3DEP / GeoTIFF Elevation Loader, Compact `.dem.bin`
 * Codec, Bilinear & Bicubic Resampler, Normal/Slope Baker, Interleaved Multi-Worker
 * Parallel Terrain Bootstrap Scheduler, and `autoBiome` Wiring Metadata.
 *
 * Browser-safe & Node-safe pure TypeScript (zero Node built-in imports, zero Three.js,
 * zero top-level side effects), including a self-contained RFC 1950/1951 DEFLATE/zlib
 * decoder for compressed GeoTIFF elevation strips.
 */

export type DemAutoBiome = "temperate" | "alpine" | "coastal" | "desert" | "none";
export type DemResampleMode = "bilinear" | "bicubic";

export interface DemGeoBounds {
  readonly minLon: number;
  readonly minLat: number;
  readonly maxLon: number;
  readonly maxLat: number;
}

export interface DemElevationTile {
  readonly width: number;
  readonly height: number;
  /** Row-major elevation heights in meters (`length === width * height`). */
  readonly elevations: Float32Array;
  readonly minElevation: number;
  readonly maxElevation: number;
  /** Physical world extents `[widthMeters, depthMeters]`. */
  readonly boundsMeters: readonly [number, number];
  readonly geoBounds?: DemGeoBounds;
  readonly noDataValue?: number;
  readonly source: string;
}

export interface BakedDemMaps {
  readonly width: number;
  readonly height: number;
  /** Unit world-up xyz normals (`width * height * 3`). */
  readonly normals: Float32Array;
  /** Normalized slope mask `[0, 1]` where `0 = flat`, `1 = 90° cliff`. */
  readonly slopeMask: Float32Array;
  /** Slope angle in degrees `[0, 90]`. */
  readonly slopeDegrees: Float32Array;
  /** Normalized Laplacian ridge/valley curvature in `[-1, 1]`. */
  readonly curvature: Float32Array;
}

export interface DemAutoBiomeWiring {
  readonly biome: DemAutoBiome;
  readonly hexTiling: {
    readonly enabled: boolean;
    readonly scale: number;
    readonly layers: readonly string[];
  };
  readonly surfaceCover: {
    readonly snowLineMeters: number | null;
    readonly snowMaxSlopeDeg: number;
    readonly sandMaxElevationMeters: number | null;
    readonly sandWindExposure: number;
  };
  readonly splatRules: readonly {
    readonly layer: string;
    readonly minElevationNorm: number;
    readonly maxElevationNorm: number;
    readonly maxSlopeDeg: number;
  }[];
}

export interface DemWorkerRowAssignment {
  readonly workerId: number;
  readonly rowIndices: readonly number[];
  readonly estimatedComplexity: number;
}

export interface DemBootstrapWorkerMessage {
  readonly width: number;
  readonly height: number;
  readonly elevations: Float32Array;
  readonly boundsMeters: readonly [number, number];
  readonly verticalExaggeration: number;
  readonly rowIndices: readonly number[];
}

export interface DemBootstrapWorkerOutput {
  readonly rowIndices: readonly number[];
  readonly normals: Float32Array;
  readonly slopeMask: Float32Array;
  readonly slopeDegrees: Float32Array;
  readonly curvature: Float32Array;
}

export interface DemBootstrapWorkerLike {
  processRows(msg: DemBootstrapWorkerMessage): Promise<DemBootstrapWorkerOutput> | DemBootstrapWorkerOutput;
  terminate?(): void;
}

export interface DemBootstrapOptions {
  readonly workerCount?: number;
  readonly verticalExaggeration?: number;
  readonly autoBiome?: DemAutoBiome;
  readonly workerFactory?: () => DemBootstrapWorkerLike | null;
}

export interface DemBootstrapResult {
  readonly tile: DemElevationTile;
  readonly baked: BakedDemMaps;
  readonly biomeWiring: DemAutoBiomeWiring;
  readonly schedule: readonly DemWorkerRowAssignment[];
  readonly usedWorkers: number;
  readonly fallbackToMainThread: boolean;
  readonly elapsedMs: number;
}

const DEM_BIN_MAGIC = 0x4144454d; // "ADEM"
const DEM_BIN_VERSION = 1;
const DEM_BIN_HEADER_BYTES = 64;
const DEM_FLAG_FLOAT32 = 1 << 0;
const DEM_FLAG_GEO_BOUNDS = 1 << 1;

function toUint8Array(input: Uint8Array | ArrayBuffer): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function assertPositiveInt(value: number, name: string, min = 2, max = 16384): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}] (got ${value}).`);
  }
}

function computeMinMax(elevations: Float32Array): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < elevations.length; i++) {
    const v = elevations[i]!;
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { min: 0, max: 0 };
  }
  return { min, max };
}

export function validateGeoBounds(bbox: DemGeoBounds): void {
  const { minLon, minLat, maxLon, maxLat } = bbox;
  if (
    !Number.isFinite(minLon) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLon) ||
    !Number.isFinite(maxLat)
  ) {
    throw new RangeError("Geo bounding box coordinates must be finite numbers.");
  }
  if (minLon < -180 || maxLon > 180 || minLon >= maxLon) {
    throw new RangeError(`Invalid longitude range [${minLon}, ${maxLon}].`);
  }
  if (minLat < -90 || maxLat > 90 || minLat >= maxLat) {
    throw new RangeError(`Invalid latitude range [${minLat}, ${maxLat}].`);
  }
}

export function geoBoundsToMeters(bbox: DemGeoBounds): readonly [number, number] {
  validateGeoBounds(bbox);
  const midLatRad = ((bbox.minLat + bbox.maxLat) * 0.5 * Math.PI) / 180;
  const metersPerDegLat = 111_132.954;
  const metersPerDegLon = Math.max(1, 111_319.491 * Math.cos(midLatRad));
  const widthMeters = (bbox.maxLon - bbox.minLon) * metersPerDegLon;
  const depthMeters = (bbox.maxLat - bbox.minLat) * metersPerDegLat;
  return [widthMeters, depthMeters];
}

export function buildUsgs3DepExportUrl(bbox: DemGeoBounds, width = 257, height = 257): string {
  validateGeoBounds(bbox);
  assertPositiveInt(width, "width", 2, 4096);
  assertPositiveInt(height, "height", 2, 4096);
  const bboxParam = `${bbox.minLon},${bbox.minLat},${bbox.maxLon},${bbox.maxLat}`;
  return (
    "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage" +
    `?bbox=${encodeURIComponent(bboxParam)}` +
    "&bboxSR=4326&imageSR=4326" +
    `&size=${width},${height}` +
    "&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image"
  );
}

/* ========================================================================= */
/* Minimal Pure-TS RFC 1950/1951 DEFLATE/Zlib Inflate (for Deflate GeoTIFF)  */
/* ========================================================================= */

const FIXED_LIT_LENGTHS = (() => {
  const arr = new Uint8Array(288);
  for (let i = 0; i <= 143; i++) arr[i] = 8;
  for (let i = 144; i <= 255; i++) arr[i] = 9;
  for (let i = 256; i <= 279; i++) arr[i] = 7;
  for (let i = 280; i <= 287; i++) arr[i] = 8;
  return arr;
})();

const FIXED_DIST_LENGTHS = (() => {
  const arr = new Uint8Array(32);
  arr.fill(5);
  return arr;
})();

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258
];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
  8193, 12289, 16385, 24577
];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

interface HuffmanTable {
  readonly counts: Int32Array;
  readonly symbols: Int32Array;
  readonly maxBits: number;
}

function buildHuffmanTable(lengths: Uint8Array): HuffmanTable {
  let maxBits = 0;
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i]! > maxBits) maxBits = lengths[i]!;
  }
  const counts = new Int32Array(maxBits + 1);
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i]!;
    if (len > 0) counts[len]!++;
  }
  const offsets = new Int32Array(maxBits + 1);
  let sum = 0;
  for (let bits = 1; bits <= maxBits; bits++) {
    offsets[bits] = sum;
    sum += counts[bits]!;
  }
  const symbols = new Int32Array(sum);
  for (let sym = 0; sym < lengths.length; sym++) {
    const len = lengths[sym]!;
    if (len > 0) {
      symbols[offsets[len]!++] = sym;
    }
  }
  return { counts, symbols, maxBits };
}

class BitReader {
  private pos: number;
  private bitBuf = 0;
  private bitCount = 0;

  constructor(private readonly data: Uint8Array, startOffset = 0) {
    this.pos = startOffset;
  }

  readBits(n: number): number {
    while (this.bitCount < n) {
      if (this.pos >= this.data.length) {
        throw new RangeError("Unexpected end of DEFLATE stream.");
      }
      this.bitBuf |= this.data[this.pos++]! << this.bitCount;
      this.bitCount += 8;
    }
    const val = this.bitBuf & ((1 << n) - 1);
    this.bitBuf >>>= n;
    this.bitCount -= n;
    return val;
  }

  alignToByte(): void {
    this.bitBuf = 0;
    this.bitCount = 0;
  }

  readU16LE(): number {
    this.alignToByte();
    if (this.pos + 2 > this.data.length) throw new RangeError("Truncated stored DEFLATE block.");
    const v = this.data[this.pos]! | (this.data[this.pos + 1]! << 8);
    this.pos += 2;
    return v;
  }

  readBytes(len: number): Uint8Array {
    this.alignToByte();
    if (this.pos + len > this.data.length) throw new RangeError("Truncated stored DEFLATE payload.");
    const slice = this.data.subarray(this.pos, this.pos + len);
    this.pos += len;
    return slice;
  }

  decodeSymbol(table: HuffmanTable): number {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= table.maxBits; len++) {
      code |= this.readBits(1);
      const count = table.counts[len]!;
      if (code - count < first) {
        return table.symbols[index + (code - first)]!;
      }
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new RangeError("Invalid Huffman code in DEFLATE stream.");
  }
}

export function inflateRawDeflate(compressed: Uint8Array, startOffset = 0): Uint8Array {
  const reader = new BitReader(compressed, startOffset);
  let out = new Uint8Array(Math.max(256, compressed.length * 2));
  let outLen = 0;

  const ensureCapacity = (extra: number): void => {
    if (outLen + extra <= out.length) return;
    let nextLen = out.length * 2;
    while (nextLen < outLen + extra) nextLen *= 2;
    const grown = new Uint8Array(nextLen);
    grown.set(out.subarray(0, outLen));
    out = grown;
  };

  let isFinal = 0;
  do {
    isFinal = reader.readBits(1);
    const btype = reader.readBits(2);
    if (btype === 0) {
      const len = reader.readU16LE();
      const nlen = reader.readU16LE();
      if ((len ^ 0xffff) !== nlen) {
        throw new RangeError("Corrupt stored DEFLATE block length check.");
      }
      const bytes = reader.readBytes(len);
      ensureCapacity(len);
      out.set(bytes, outLen);
      outLen += len;
    } else if (btype === 1 || btype === 2) {
      let litTable: HuffmanTable;
      let distTable: HuffmanTable;
      if (btype === 1) {
        litTable = buildHuffmanTable(FIXED_LIT_LENGTHS);
        distTable = buildHuffmanTable(FIXED_DIST_LENGTHS);
      } else {
        const hlit = reader.readBits(5) + 257;
        const hdist = reader.readBits(5) + 1;
        const hclen = reader.readBits(4) + 4;
        const codeLens = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) {
          codeLens[CODE_LEN_ORDER[i]!] = reader.readBits(3);
        }
        const clTable = buildHuffmanTable(codeLens);
        const total = hlit + hdist;
        const combined = new Uint8Array(total);
        let idx = 0;
        while (idx < total) {
          const sym = reader.decodeSymbol(clTable);
          if (sym < 16) {
            combined[idx++] = sym;
          } else if (sym === 16) {
            if (idx === 0) throw new RangeError("Invalid DEFLATE repeat code.");
            const rep = reader.readBits(2) + 3;
            const prev = combined[idx - 1]!;
            for (let r = 0; r < rep && idx < total; r++) combined[idx++] = prev;
          } else if (sym === 17) {
            const rep = reader.readBits(3) + 3;
            idx = Math.min(total, idx + rep);
          } else if (sym === 18) {
            const rep = reader.readBits(7) + 11;
            idx = Math.min(total, idx + rep);
          }
        }
        litTable = buildHuffmanTable(combined.subarray(0, hlit));
        distTable = buildHuffmanTable(combined.subarray(hlit));
      }

      while (true) {
        const sym = reader.decodeSymbol(litTable);
        if (sym < 256) {
          ensureCapacity(1);
          out[outLen++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          const lenIdx = sym - 257;
          if (lenIdx < 0 || lenIdx >= LENGTH_BASE.length) {
            throw new RangeError(`Invalid DEFLATE length symbol ${sym}.`);
          }
          const length = LENGTH_BASE[lenIdx]! + reader.readBits(LENGTH_EXTRA[lenIdx]!);
          const distSym = reader.decodeSymbol(distTable);
          if (distSym < 0 || distSym >= DIST_BASE.length) {
            throw new RangeError(`Invalid DEFLATE distance symbol ${distSym}.`);
          }
          const dist = DIST_BASE[distSym]! + reader.readBits(DIST_EXTRA[distSym]!);
          if (dist > outLen) throw new RangeError("DEFLATE back-reference out of range.");
          ensureCapacity(length);
          for (let k = 0; k < length; k++) {
            out[outLen] = out[outLen - dist]!;
            outLen++;
          }
        }
      }
    } else {
      throw new RangeError(`Unsupported DEFLATE block type ${btype}.`);
    }
  } while (isFinal === 0);

  return out.subarray(0, outLen);
}

export function inflateZlibStream(data: Uint8Array): Uint8Array {
  if (data.length < 6) {
    throw new RangeError("Truncated zlib stream.");
  }
  const cmf = data[0]!;
  const flg = data[1]!;
  if ((cmf & 0x0f) !== 8 || ((cmf << 8) + flg) % 31 !== 0) {
    // Some legacy TIFF writers embed raw deflate strips without the 2-byte zlib wrapper.
    return inflateRawDeflate(data, 0);
  }
  const hasDict = (flg & 0x20) !== 0;
  return inflateRawDeflate(data, hasDict ? 6 : 2);
}

/* ========================================================================= */
/* Compact `.dem.bin` Encoder / Decoder                                      */
/* ========================================================================= */

export function encodeDemBin(
  tile: DemElevationTile,
  options: { readonly precision?: "f32" | "u16" } = {}
): Uint8Array {
  assertPositiveInt(tile.width, "width");
  assertPositiveInt(tile.height, "height");
  const count = tile.width * tile.height;
  if (tile.elevations.length !== count) {
    throw new RangeError(`Expected ${count} elevation samples, got ${tile.elevations.length}.`);
  }
  const precision = options.precision ?? "f32";
  const isFloat = precision === "f32";
  const payloadBytes = isFloat ? count * 4 : count * 2;
  const out = new Uint8Array(DEM_BIN_HEADER_BYTES + payloadBytes);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  const { min, max } = computeMinMax(tile.elevations);
  const flags = (isFloat ? DEM_FLAG_FLOAT32 : 0) | (tile.geoBounds ? DEM_FLAG_GEO_BOUNDS : 0);

  view.setUint32(0, DEM_BIN_MAGIC, true);
  view.setUint16(4, DEM_BIN_VERSION, true);
  view.setUint16(6, flags, true);
  view.setUint32(8, tile.width, true);
  view.setUint32(12, tile.height, true);
  view.setFloat32(16, min, true);
  view.setFloat32(20, max, true);
  view.setFloat32(24, tile.boundsMeters[0], true);
  view.setFloat32(28, tile.boundsMeters[1], true);

  if (tile.geoBounds) {
    view.setFloat64(32, tile.geoBounds.minLon, true);
    view.setFloat64(40, tile.geoBounds.minLat, true);
    view.setFloat64(48, tile.geoBounds.maxLon, true);
    view.setFloat64(56, tile.geoBounds.maxLat, true);
  }

  if (isFloat) {
    for (let i = 0; i < count; i++) {
      view.setFloat32(DEM_BIN_HEADER_BYTES + i * 4, tile.elevations[i]!, true);
    }
  } else {
    const span = Math.max(1e-6, max - min);
    for (let i = 0; i < count; i++) {
      const norm = Math.min(1, Math.max(0, (tile.elevations[i]! - min) / span));
      view.setUint16(DEM_BIN_HEADER_BYTES + i * 2, Math.round(norm * 65535), true);
    }
  }

  return out;
}

export function decodeDemBin(input: Uint8Array | ArrayBuffer): DemElevationTile {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < DEM_BIN_HEADER_BYTES) {
    throw new RangeError(`Truncated .dem.bin buffer (${bytes.byteLength} bytes).`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== DEM_BIN_MAGIC) {
    throw new RangeError(`Invalid .dem.bin magic 0x${magic.toString(16)} (expected 0x${DEM_BIN_MAGIC.toString(16)}).`);
  }
  const version = view.getUint16(4, true);
  if (version !== DEM_BIN_VERSION) {
    throw new RangeError(`Unsupported .dem.bin version ${version}.`);
  }
  const flags = view.getUint16(6, true);
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  assertPositiveInt(width, "width");
  assertPositiveInt(height, "height");

  const minElevation = view.getFloat32(16, true);
  const maxElevation = view.getFloat32(20, true);
  const boundsW = view.getFloat32(24, true);
  const boundsD = view.getFloat32(28, true);

  const hasGeo = (flags & DEM_FLAG_GEO_BOUNDS) !== 0;
  const geoBounds: DemGeoBounds | undefined = hasGeo
    ? {
        minLon: view.getFloat64(32, true),
        minLat: view.getFloat64(40, true),
        maxLon: view.getFloat64(48, true),
        maxLat: view.getFloat64(56, true)
      }
    : undefined;

  const isFloat = (flags & DEM_FLAG_FLOAT32) !== 0;
  const count = width * height;
  const expectedBytes = DEM_BIN_HEADER_BYTES + (isFloat ? count * 4 : count * 2);
  if (bytes.byteLength < expectedBytes) {
    throw new RangeError(`Truncated .dem.bin payload: expected ${expectedBytes} bytes, got ${bytes.byteLength}.`);
  }

  const elevations = new Float32Array(count);
  if (isFloat) {
    for (let i = 0; i < count; i++) {
      elevations[i] = view.getFloat32(DEM_BIN_HEADER_BYTES + i * 4, true);
    }
  } else {
    const span = maxElevation - minElevation;
    for (let i = 0; i < count; i++) {
      const q = view.getUint16(DEM_BIN_HEADER_BYTES + i * 2, true);
      elevations[i] = minElevation + (q / 65535) * span;
    }
  }

  const stats = computeMinMax(elevations);
  return {
    width,
    height,
    elevations,
    minElevation: stats.min,
    maxElevation: stats.max,
    boundsMeters: [boundsW > 0 ? boundsW : width, boundsD > 0 ? boundsD : height],
    geoBounds,
    source: "dem.bin"
  };
}

/* ========================================================================= */
/* Real GeoTIFF / USGS 3DEP TIFF IFD Parser + Encoder                        */
/* ========================================================================= */

const TIFF_TYPE_BYTES: Readonly<Record<number, number>> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  8: 2, // SSHORT
  9: 4, // SLONG
  11: 4, // FLOAT
  12: 8 // DOUBLE
};

function readTiffTagNumbers(
  view: DataView,
  type: number,
  count: number,
  valueOffsetFieldPos: number,
  littleEndian: boolean
): number[] {
  const unitSize = TIFF_TYPE_BYTES[type] ?? 1;
  const totalBytes = unitSize * count;
  const baseOffset = totalBytes <= 4 ? valueOffsetFieldPos : view.getUint32(valueOffsetFieldPos, littleEndian);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const pos = baseOffset + i * unitSize;
    if (pos + unitSize > view.byteLength) break;
    if (type === 1) out.push(view.getUint8(pos));
    else if (type === 3) out.push(view.getUint16(pos, littleEndian));
    else if (type === 4) out.push(view.getUint32(pos, littleEndian));
    else if (type === 6) out.push(view.getInt8(pos));
    else if (type === 8) out.push(view.getInt16(pos, littleEndian));
    else if (type === 9) out.push(view.getInt32(pos, littleEndian));
    else if (type === 11) out.push(view.getFloat32(pos, littleEndian));
    else if (type === 12) out.push(view.getFloat64(pos, littleEndian));
    else if (type === 5) {
      const num = view.getUint32(pos, littleEndian);
      const den = view.getUint32(pos + 4, littleEndian) || 1;
      out.push(num / den);
    }
  }
  return out;
}

function readTiffAscii(
  bytes: Uint8Array,
  view: DataView,
  count: number,
  valueOffsetFieldPos: number,
  littleEndian: boolean
): string {
  const baseOffset = count <= 4 ? valueOffsetFieldPos : view.getUint32(valueOffsetFieldPos, littleEndian);
  const end = Math.min(bytes.length, baseOffset + count);
  let str = "";
  for (let i = baseOffset; i < end; i++) {
    const ch = bytes[i]!;
    if (ch === 0) break;
    str += String.fromCharCode(ch);
  }
  return str.trim();
}

export function parseGeoTiffDem(
  input: Uint8Array | ArrayBuffer,
  options: { readonly boundsMeters?: readonly [number, number]; readonly noDataValue?: number } = {}
): DemElevationTile {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < 16) {
    throw new RangeError(`Truncated GeoTIFF buffer (${bytes.byteLength} bytes).`);
  }
  const b0 = bytes[0]!;
  const b1 = bytes[1]!;
  let littleEndian: boolean;
  if (b0 === 0x49 && b1 === 0x49) littleEndian = true; // "II"
  else if (b0 === 0x4d && b1 === 0x4d) littleEndian = false; // "MM"
  else throw new RangeError("Invalid TIFF byte-order header (expected 'II' or 'MM').");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint16(2, littleEndian);
  if (magic !== 42) {
    throw new RangeError(`Invalid TIFF magic ${magic} (expected 42).`);
  }

  const ifdOffset = view.getUint32(4, littleEndian);
  if (ifdOffset + 2 > bytes.byteLength) {
    throw new RangeError("TIFF IFD offset out of range.");
  }

  const entryCount = view.getUint16(ifdOffset, littleEndian);
  let width = 0;
  let height = 0;
  let bitsPerSample = 32;
  let compression = 1;
  let sampleFormat = 3; // 1=uint, 2=int, 3=float
  let rowsPerStrip = 0;
  let stripOffsets: number[] = [];
  let stripByteCounts: number[] = [];
  let pixelScale: number[] | null = null;
  let tiepoint: number[] | null = null;
  let noDataValue = options.noDataValue;

  for (let i = 0; i < entryCount; i++) {
    const pos = ifdOffset + 2 + i * 12;
    if (pos + 12 > bytes.byteLength) break;
    const tag = view.getUint16(pos, littleEndian);
    const type = view.getUint16(pos + 2, littleEndian);
    const count = view.getUint32(pos + 4, littleEndian);
    const valPos = pos + 8;

    if (tag === 256) width = readTiffTagNumbers(view, type, count, valPos, littleEndian)[0] ?? 0;
    else if (tag === 257) height = readTiffTagNumbers(view, type, count, valPos, littleEndian)[0] ?? 0;
    else if (tag === 258) bitsPerSample = readTiffTagNumbers(view, type, count, valPos, littleEndian)[0] ?? 32;
    else if (tag === 259) compression = readTiffTagNumbers(view, type, count, valPos, littleEndian)[0] ?? 1;
    else if (tag === 273) stripOffsets = readTiffTagNumbers(view, type, count, valPos, littleEndian);
    else if (tag === 278) rowsPerStrip = readTiffTagNumbers(view, type, count, valPos, littleEndian)[0] ?? 0;
    else if (tag === 279) stripByteCounts = readTiffTagNumbers(view, type, count, valPos, littleEndian);
    else if (tag === 339) sampleFormat = readTiffTagNumbers(view, type, count, valPos, littleEndian)[0] ?? 1;
    else if (tag === 33550) pixelScale = readTiffTagNumbers(view, type, count, valPos, littleEndian);
    else if (tag === 33922) tiepoint = readTiffTagNumbers(view, type, count, valPos, littleEndian);
    else if (tag === 42113 && noDataValue === undefined) {
      const parsed = Number(readTiffAscii(bytes, view, count, valPos, littleEndian));
      if (Number.isFinite(parsed)) noDataValue = parsed;
    }
  }

  assertPositiveInt(width, "GeoTIFF width");
  assertPositiveInt(height, "GeoTIFF height");
  if (bitsPerSample !== 16 && bitsPerSample !== 32) {
    throw new RangeError(`Unsupported GeoTIFF BitsPerSample=${bitsPerSample} (expected 16 or 32).`);
  }
  if (compression !== 1 && compression !== 8 && compression !== 32946) {
    throw new RangeError(`Unsupported GeoTIFF Compression=${compression} (expected 1=None or 8/32946=Deflate).`);
  }
  if (stripOffsets.length === 0) {
    throw new RangeError("GeoTIFF missing StripOffsets tag (273).");
  }
  if (rowsPerStrip <= 0) rowsPerStrip = height;

  const bytesPerSample = bitsPerSample / 8;
  const elevations = new Float32Array(width * height);
  let rowCursor = 0;

  for (let s = 0; s < stripOffsets.length && rowCursor < height; s++) {
    const offset = stripOffsets[s]!;
    const rowsInThisStrip = Math.min(rowsPerStrip, height - rowCursor);
    const expectedRawBytes = rowsInThisStrip * width * bytesPerSample;
    const byteCount = stripByteCounts[s] ?? Math.min(expectedRawBytes, bytes.byteLength - offset);
    if (offset < 0 || offset + byteCount > bytes.byteLength) {
      throw new RangeError(`GeoTIFF strip ${s} out of bounds.`);
    }
    const stripSlice = bytes.subarray(offset, offset + byteCount);
    const rawStrip = compression === 1 ? stripSlice : inflateZlibStream(stripSlice);
    if (rawStrip.byteLength < expectedRawBytes) {
      throw new RangeError(
        `GeoTIFF strip ${s} decoded to ${rawStrip.byteLength} bytes (expected ${expectedRawBytes}).`
      );
    }
    const stripView = new DataView(rawStrip.buffer, rawStrip.byteOffset, rawStrip.byteLength);
    const samplesInStrip = rowsInThisStrip * width;
    const dstStart = rowCursor * width;
    for (let k = 0; k < samplesInStrip; k++) {
      const p = k * bytesPerSample;
      let val: number;
      if (bitsPerSample === 32) {
        val =
          sampleFormat === 3
            ? stripView.getFloat32(p, littleEndian)
            : sampleFormat === 2
              ? stripView.getInt32(p, littleEndian)
              : stripView.getUint32(p, littleEndian);
      } else {
        val =
          sampleFormat === 2
            ? stripView.getInt16(p, littleEndian)
            : stripView.getUint16(p, littleEndian);
      }
      elevations[dstStart + k] = val;
    }
    rowCursor += rowsInThisStrip;
  }

  // Fill any NoData or non-finite values by clamping to valid neighbor mean.
  let validSum = 0;
  let validCount = 0;
  for (let i = 0; i < elevations.length; i++) {
    const v = elevations[i]!;
    const isNoData = !Number.isFinite(v) || (noDataValue !== undefined && Math.abs(v - noDataValue) < 1e-4);
    if (!isNoData) {
      validSum += v;
      validCount++;
    }
  }
  const fallbackVal = validCount > 0 ? validSum / validCount : 0;
  for (let i = 0; i < elevations.length; i++) {
    const v = elevations[i]!;
    const isNoData = !Number.isFinite(v) || (noDataValue !== undefined && Math.abs(v - noDataValue) < 1e-4);
    if (isNoData) elevations[i] = fallbackVal;
  }

  let geoBounds: DemGeoBounds | undefined;
  let boundsMeters: readonly [number, number] = options.boundsMeters ?? [width * 10, height * 10];
  if (pixelScale && pixelScale.length >= 2 && tiepoint && tiepoint.length >= 6) {
    const scaleX = Math.abs(pixelScale[0]!);
    const scaleY = Math.abs(pixelScale[1]!);
    const originX = tiepoint[3]!;
    const originY = tiepoint[4]!;
    if (originX >= -180 && originX <= 180 && originY >= -90 && originY <= 90 && scaleX > 0 && scaleY > 0) {
      const candidate: DemGeoBounds = {
        minLon: originX,
        maxLon: Math.min(180, originX + width * scaleX),
        maxLat: originY,
        minLat: Math.max(-90, originY - height * scaleY)
      };
      if (candidate.minLon < candidate.maxLon && candidate.minLat < candidate.maxLat) {
        geoBounds = candidate;
        if (!options.boundsMeters) {
          boundsMeters = geoBoundsToMeters(candidate);
        }
      }
    }
  }

  const stats = computeMinMax(elevations);
  return {
    width,
    height,
    elevations,
    minElevation: stats.min,
    maxElevation: stats.max,
    boundsMeters,
    geoBounds,
    noDataValue,
    source: "geotiff"
  };
}

/**
 * Encode a `DemElevationTile` into a standards-compliant uncompressed GeoTIFF (IEEE float32, int16, or uint16).
 */
export function encodeGeoTiffDem(
  tile: DemElevationTile,
  options: { readonly sampleFormat?: "float32" | "int16" | "uint16"; readonly endian?: "little" | "big" } = {}
): Uint8Array {
  assertPositiveInt(tile.width, "width");
  assertPositiveInt(tile.height, "height");
  const count = tile.width * tile.height;
  if (tile.elevations.length !== count) {
    throw new RangeError(`Expected ${count} elevation samples, got ${tile.elevations.length}.`);
  }

  const fmt = options.sampleFormat ?? "float32";
  const littleEndian = (options.endian ?? "little") === "little";
  const bitsPerSample = fmt === "float32" ? 32 : 16;
  const sampleFormatCode = fmt === "float32" ? 3 : fmt === "int16" ? 2 : 1;
  const bytesPerSample = bitsPerSample / 8;
  const stripByteCount = count * bytesPerSample;

  const hasGeo = Boolean(tile.geoBounds);
  const tagCount = hasGeo ? 11 : 9;
  const ifdOffset = 8;
  const ifdBytes = 2 + tagCount * 12 + 4;
  const extraGeoBytes = hasGeo ? 3 * 8 + 6 * 8 : 0;
  const pixelScaleOffset = ifdOffset + ifdBytes;
  const tiepointOffset = pixelScaleOffset + 24;
  const stripOffset = ifdOffset + ifdBytes + extraGeoBytes;

  const out = new Uint8Array(stripOffset + stripByteCount);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  // TIFF Header
  out[0] = littleEndian ? 0x49 : 0x4d;
  out[1] = littleEndian ? 0x49 : 0x4d;
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, ifdOffset, littleEndian);

  // IFD Entries (ascending tag order per TIFF 6.0 spec)
  view.setUint16(ifdOffset, tagCount, littleEndian);
  let cursor = ifdOffset + 2;
  const writeEntry = (tag: number, type: number, cnt: number, valOrOff: number): void => {
    view.setUint16(cursor, tag, littleEndian);
    view.setUint16(cursor + 2, type, littleEndian);
    view.setUint32(cursor + 4, cnt, littleEndian);
    if (type === 3 && cnt === 1) {
      view.setUint16(cursor + 8, valOrOff, littleEndian);
      view.setUint16(cursor + 10, 0, littleEndian);
    } else {
      view.setUint32(cursor + 8, valOrOff, littleEndian);
    }
    cursor += 12;
  };

  writeEntry(256, 4, 1, tile.width);
  writeEntry(257, 4, 1, tile.height);
  writeEntry(258, 3, 1, bitsPerSample);
  writeEntry(259, 3, 1, 1); // Compression = None
  writeEntry(273, 4, 1, stripOffset);
  writeEntry(277, 3, 1, 1); // SamplesPerPixel = 1
  writeEntry(278, 4, 1, tile.height);
  writeEntry(279, 4, 1, stripByteCount);
  writeEntry(339, 3, 1, sampleFormatCode);

  if (hasGeo && tile.geoBounds) {
    writeEntry(33550, 12, 3, pixelScaleOffset);
    writeEntry(33922, 12, 6, tiepointOffset);
    const scaleX = (tile.geoBounds.maxLon - tile.geoBounds.minLon) / tile.width;
    const scaleY = (tile.geoBounds.maxLat - tile.geoBounds.minLat) / tile.height;
    view.setFloat64(pixelScaleOffset, scaleX, littleEndian);
    view.setFloat64(pixelScaleOffset + 8, scaleY, littleEndian);
    view.setFloat64(pixelScaleOffset + 16, 0, littleEndian);
    view.setFloat64(tiepointOffset, 0, littleEndian);
    view.setFloat64(tiepointOffset + 8, 0, littleEndian);
    view.setFloat64(tiepointOffset + 16, 0, littleEndian);
    view.setFloat64(tiepointOffset + 24, tile.geoBounds.minLon, littleEndian);
    view.setFloat64(tiepointOffset + 32, tile.geoBounds.maxLat, littleEndian);
    view.setFloat64(tiepointOffset + 40, 0, littleEndian);
  }

  view.setUint32(cursor, 0, littleEndian); // Next IFD offset = 0

  for (let i = 0; i < count; i++) {
    const pos = stripOffset + i * bytesPerSample;
    const v = tile.elevations[i]!;
    if (fmt === "float32") view.setFloat32(pos, v, littleEndian);
    else if (fmt === "int16") view.setInt16(pos, Math.max(-32768, Math.min(32767, Math.round(v))), littleEndian);
    else view.setUint16(pos, Math.max(0, Math.min(65535, Math.round(v))), littleEndian);
  }

  return out;
}

/** Auto-detect `.dem.bin` vs GeoTIFF binary buffer and parse into a `DemElevationTile`. */
export function parseDemElevationTile(
  input: Uint8Array | ArrayBuffer,
  options: { readonly boundsMeters?: readonly [number, number]; readonly noDataValue?: number } = {}
): DemElevationTile {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < 8) {
    throw new RangeError(`DEM buffer too small (${bytes.byteLength} bytes).`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) === DEM_BIN_MAGIC) {
    const decoded = decodeDemBin(bytes);
    if (options.boundsMeters) {
      return { ...decoded, boundsMeters: options.boundsMeters };
    }
    return decoded;
  }
  if ((bytes[0] === 0x49 && bytes[1] === 0x49) || (bytes[0] === 0x4d && bytes[1] === 0x4d)) {
    return parseGeoTiffDem(bytes, options);
  }
  throw new RangeError("Unrecognized DEM elevation tile format (expected .dem.bin or GeoTIFF).");
}

/* ========================================================================= */
/* Bilinear & Bicubic Catmull-Rom Resampler                                  */
/* ========================================================================= */

function clampIdx(i: number, max: number): number {
  return i < 0 ? 0 : i > max ? max : i;
}

function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

export function resampleDemGrid(
  tile: DemElevationTile,
  targetWidth: number,
  targetHeight: number,
  mode: DemResampleMode = "bicubic"
): DemElevationTile {
  assertPositiveInt(targetWidth, "targetWidth");
  assertPositiveInt(targetHeight, "targetHeight");
  if (mode !== "bilinear" && mode !== "bicubic") {
    throw new RangeError(`Unsupported resample mode "${String(mode)}" (expected "bilinear" or "bicubic").`);
  }

  const srcW = tile.width;
  const srcH = tile.height;
  const src = tile.elevations;
  const dst = new Float32Array(targetWidth * targetHeight);

  const scaleX = (srcW - 1) / (targetWidth - 1);
  const scaleY = (srcH - 1) / (targetHeight - 1);

  for (let y = 0; y < targetHeight; y++) {
    const sy = y * scaleY;
    const iy = Math.floor(sy);
    const fy = sy - iy;
    const rowOff = y * targetWidth;

    for (let x = 0; x < targetWidth; x++) {
      const sx = x * scaleX;
      const ix = Math.floor(sx);
      const fx = sx - ix;

      if (mode === "bilinear") {
        const x0 = clampIdx(ix, srcW - 1);
        const x1 = clampIdx(ix + 1, srcW - 1);
        const y0 = clampIdx(iy, srcH - 1);
        const y1 = clampIdx(iy + 1, srcH - 1);
        const h00 = src[y0 * srcW + x0]!;
        const h10 = src[y0 * srcW + x1]!;
        const h01 = src[y1 * srcW + x0]!;
        const h11 = src[y1 * srcW + x1]!;
        dst[rowOff + x] = (h00 + (h10 - h00) * fx) * (1 - fy) + (h01 + (h11 - h01) * fx) * fy;
      } else {
        const xm1 = clampIdx(ix - 1, srcW - 1);
        const x0 = clampIdx(ix, srcW - 1);
        const x1 = clampIdx(ix + 1, srcW - 1);
        const x2 = clampIdx(ix + 2, srcW - 1);
        const ym1 = clampIdx(iy - 1, srcH - 1) * srcW;
        const y0 = clampIdx(iy, srcH - 1) * srcW;
        const y1 = clampIdx(iy + 1, srcH - 1) * srcW;
        const y2 = clampIdx(iy + 2, srcH - 1) * srcW;

        const r0 = catmullRom1D(src[ym1 + xm1]!, src[ym1 + x0]!, src[ym1 + x1]!, src[ym1 + x2]!, fx);
        const r1 = catmullRom1D(src[y0 + xm1]!, src[y0 + x0]!, src[y0 + x1]!, src[y0 + x2]!, fx);
        const r2 = catmullRom1D(src[y1 + xm1]!, src[y1 + x0]!, src[y1 + x1]!, src[y1 + x2]!, fx);
        const r3 = catmullRom1D(src[y2 + xm1]!, src[y2 + x0]!, src[y2 + x1]!, src[y2 + x2]!, fx);
        dst[rowOff + x] = catmullRom1D(r0, r1, r2, r3, fy);
      }
    }
  }

  const stats = computeMinMax(dst);
  return {
    width: targetWidth,
    height: targetHeight,
    elevations: dst,
    minElevation: stats.min,
    maxElevation: stats.max,
    boundsMeters: tile.boundsMeters,
    geoBounds: tile.geoBounds,
    noDataValue: tile.noDataValue,
    source: `${tile.source}:${mode}`
  };
}

/* ========================================================================= */
/* Normal / Slope / Curvature Baker & Interleaved Parallel Bootstrap         */
/* ========================================================================= */

export function bakeDemRows(msg: DemBootstrapWorkerMessage): DemBootstrapWorkerOutput {
  const { width, height, elevations, boundsMeters, verticalExaggeration, rowIndices } = msg;
  const rowCount = rowIndices.length;
  const normals = new Float32Array(rowCount * width * 3);
  const slopeMask = new Float32Array(rowCount * width);
  const slopeDegrees = new Float32Array(rowCount * width);
  const curvature = new Float32Array(rowCount * width);

  const cellX = boundsMeters[0] / Math.max(1, width - 1);
  const cellZ = boundsMeters[1] / Math.max(1, height - 1);
  const inv2CellX = 1 / Math.max(1e-6, 2 * cellX);
  const inv2CellZ = 1 / Math.max(1e-6, 2 * cellZ);
  const avgCell = 0.5 * (cellX + cellZ);

  for (let rIdx = 0; rIdx < rowCount; rIdx++) {
    const y = rowIndices[rIdx]!;
    const yUp = clampIdx(y - 1, height - 1);
    const yDn = clampIdx(y + 1, height - 1);
    const dstRowBase = rIdx * width;

    for (let x = 0; x < width; x++) {
      const xL = clampIdx(x - 1, width - 1);
      const xR = clampIdx(x + 1, width - 1);

      const hC = elevations[y * width + x]! * verticalExaggeration;
      const hL = elevations[y * width + xL]! * verticalExaggeration;
      const hR = elevations[y * width + xR]! * verticalExaggeration;
      const hU = elevations[yUp * width + x]! * verticalExaggeration;
      const hD = elevations[yDn * width + x]! * verticalExaggeration;

      const dhdx = (hR - hL) * inv2CellX;
      const dhdz = (hD - hU) * inv2CellZ;
      const nx = -dhdx;
      const ny = 1;
      const nz = -dhdz;
      const len = Math.hypot(nx, ny, nz) || 1;
      const unx = nx / len;
      const uny = ny / len;
      const unz = nz / len;

      const dstIdx = dstRowBase + x;
      const n3 = dstIdx * 3;
      normals[n3] = unx;
      normals[n3 + 1] = uny;
      normals[n3 + 2] = unz;

      const clampedNy = Math.min(1, Math.max(0, uny));
      const slopeRad = Math.acos(clampedNy);
      const deg = (slopeRad * 180) / Math.PI;
      slopeDegrees[dstIdx] = deg;
      slopeMask[dstIdx] = Math.min(1, Math.max(0, deg / 90));

      const laplacian = (hL + hR + hU + hD - 4 * hC) / Math.max(1e-4, avgCell);
      curvature[dstIdx] = Math.max(-1, Math.min(1, Math.tanh(laplacian * 0.5)));
    }
  }

  return { rowIndices, normals, slopeMask, slopeDegrees, curvature };
}

export function bakeDemNormalAndSlopeMaps(tile: DemElevationTile, verticalExaggeration = 1.0): BakedDemMaps {
  if (!Number.isFinite(verticalExaggeration) || verticalExaggeration <= 0) {
    throw new RangeError(`verticalExaggeration must be > 0 (got ${verticalExaggeration}).`);
  }
  const allRows: number[] = [];
  for (let y = 0; y < tile.height; y++) allRows.push(y);
  const out = bakeDemRows({
    width: tile.width,
    height: tile.height,
    elevations: tile.elevations,
    boundsMeters: tile.boundsMeters,
    verticalExaggeration,
    rowIndices: allRows
  });
  return {
    width: tile.width,
    height: tile.height,
    normals: out.normals,
    slopeMask: out.slopeMask,
    slopeDegrees: out.slopeDegrees,
    curvature: out.curvature
  };
}

/**
 * Interleaved multi-worker terrain row scheduler:
 * Measures per-row topographic relief variance so heavy mountainous rows and flat plains
 * are interleaved evenly across `workerCount` workers (snake-interleaved by complexity),
 * avoiding slow tail-worker stragglers during parallel shader+terrain startup.
 */
export function planInterleavedTerrainRows(
  tile: DemElevationTile,
  workerCount = 4
): readonly DemWorkerRowAssignment[] {
  if (!Number.isInteger(workerCount) || workerCount < 1 || workerCount > 64) {
    throw new RangeError(`workerCount must be an integer in [1, 64] (got ${workerCount}).`);
  }
  const effectiveWorkers = Math.min(workerCount, tile.height);
  const rowCosts: Array<{ row: number; cost: number }> = [];

  for (let y = 0; y < tile.height; y++) {
    const base = y * tile.width;
    let deltaSum = 0;
    for (let x = 1; x < tile.width; x++) {
      deltaSum += Math.abs(tile.elevations[base + x]! - tile.elevations[base + x - 1]!);
    }
    // Base work + topographic relief complexity weight.
    rowCosts.push({ row: y, cost: 1 + deltaSum / Math.max(1, tile.width) });
  }

  // Sort rows descending by relief cost, then snake-interleave across workers for balanced load.
  rowCosts.sort((a, b) => b.cost - a.cost || a.row - b.row);

  const buckets: number[][] = Array.from({ length: effectiveWorkers }, () => []);
  const totals = new Float64Array(effectiveWorkers);

  for (let i = 0; i < rowCosts.length; i++) {
    const band = Math.floor(i / effectiveWorkers);
    const lane = i % effectiveWorkers;
    const workerId = band % 2 === 0 ? lane : effectiveWorkers - 1 - lane;
    buckets[workerId]!.push(rowCosts[i]!.row);
    totals[workerId]! += rowCosts[i]!.cost;
  }

  return buckets.map((rows, workerId) => {
    rows.sort((a, b) => a - b);
    return {
      workerId,
      rowIndices: rows,
      estimatedComplexity: Number(totals[workerId]!.toFixed(4))
    };
  });
}

export function buildDemAutoBiomeWiring(biome: DemAutoBiome, tile: DemElevationTile): DemAutoBiomeWiring {
  const span = Math.max(1, tile.maxElevation - tile.minElevation);
  if (biome === "none") {
    return {
      biome,
      hexTiling: { enabled: false, scale: 1, layers: [] },
      surfaceCover: { snowLineMeters: null, snowMaxSlopeDeg: 0, sandMaxElevationMeters: null, sandWindExposure: 0 },
      splatRules: []
    };
  }
  if (biome === "alpine") {
    return {
      biome,
      hexTiling: { enabled: true, scale: 18, layers: ["grass-meadow", "rock-cliff", "rock-scree", "snow"] },
      surfaceCover: {
        snowLineMeters: tile.minElevation + span * 0.62,
        snowMaxSlopeDeg: 46,
        sandMaxElevationMeters: null,
        sandWindExposure: 0.15
      },
      splatRules: [
        { layer: "grass-meadow", minElevationNorm: 0, maxElevationNorm: 0.48, maxSlopeDeg: 32 },
        { layer: "rock-scree", minElevationNorm: 0.35, maxElevationNorm: 0.78, maxSlopeDeg: 55 },
        { layer: "rock-cliff", minElevationNorm: 0, maxElevationNorm: 1, maxSlopeDeg: 90 },
        { layer: "snow", minElevationNorm: 0.62, maxElevationNorm: 1, maxSlopeDeg: 46 }
      ]
    };
  }
  if (biome === "coastal") {
    return {
      biome,
      hexTiling: { enabled: true, scale: 14, layers: ["sand-beach", "grass-meadow", "rock-cliff"] },
      surfaceCover: {
        snowLineMeters: null,
        snowMaxSlopeDeg: 0,
        sandMaxElevationMeters: tile.minElevation + span * 0.18,
        sandWindExposure: 0.45
      },
      splatRules: [
        { layer: "sand-beach", minElevationNorm: 0, maxElevationNorm: 0.18, maxSlopeDeg: 22 },
        { layer: "grass-meadow", minElevationNorm: 0.14, maxElevationNorm: 0.85, maxSlopeDeg: 38 },
        { layer: "rock-cliff", minElevationNorm: 0, maxElevationNorm: 1, maxSlopeDeg: 90 }
      ]
    };
  }
  if (biome === "desert") {
    return {
      biome,
      hexTiling: { enabled: true, scale: 24, layers: ["sand-beach", "rock-scree", "rock-cliff"] },
      surfaceCover: {
        snowLineMeters: null,
        snowMaxSlopeDeg: 0,
        sandMaxElevationMeters: tile.maxElevation,
        sandWindExposure: 0.92
      },
      splatRules: [
        { layer: "sand-beach", minElevationNorm: 0, maxElevationNorm: 0.75, maxSlopeDeg: 30 },
        { layer: "rock-scree", minElevationNorm: 0.4, maxElevationNorm: 1, maxSlopeDeg: 55 },
        { layer: "rock-cliff", minElevationNorm: 0, maxElevationNorm: 1, maxSlopeDeg: 90 }
      ]
    };
  }
  // temperate
  return {
    biome: "temperate",
    hexTiling: { enabled: true, scale: 16, layers: ["forest-floor", "grass-meadow", "rock-cliff", "snow"] },
    surfaceCover: {
      snowLineMeters: tile.minElevation + span * 0.85,
      snowMaxSlopeDeg: 38,
      sandMaxElevationMeters: null,
      sandWindExposure: 0.08
    },
    splatRules: [
      { layer: "forest-floor", minElevationNorm: 0, maxElevationNorm: 0.45, maxSlopeDeg: 28 },
      { layer: "grass-meadow", minElevationNorm: 0.25, maxElevationNorm: 0.82, maxSlopeDeg: 36 },
      { layer: "rock-cliff", minElevationNorm: 0, maxElevationNorm: 1, maxSlopeDeg: 90 },
      { layer: "snow", minElevationNorm: 0.85, maxElevationNorm: 1, maxSlopeDeg: 38 }
    ]
  };
}

/**
 * Parallel terrain bootstrapper that distributes interleaved rows across `N` workers
 * and transparently falls back to deterministic main-thread execution when Workers are unavailable.
 */
export async function bootstrapDemTerrainParallel(
  tile: DemElevationTile,
  options: DemBootstrapOptions = {}
): Promise<DemBootstrapResult> {
  const startMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  const workerCount = options.workerCount ?? 4;
  const verticalExaggeration = options.verticalExaggeration ?? 1.0;
  const autoBiome = options.autoBiome ?? "temperate";

  if (!Number.isFinite(verticalExaggeration) || verticalExaggeration <= 0) {
    throw new RangeError(`verticalExaggeration must be > 0 (got ${verticalExaggeration}).`);
  }

  const schedule = planInterleavedTerrainRows(tile, workerCount);
  const workers: DemBootstrapWorkerLike[] = [];
  if (options.workerFactory) {
    for (let i = 0; i < schedule.length; i++) {
      const w = options.workerFactory();
      if (w) workers.push(w);
    }
  }

  const fallbackToMainThread = workers.length === 0;
  const outputs: DemBootstrapWorkerOutput[] = [];

  try {
    if (fallbackToMainThread) {
      for (const assignment of schedule) {
        outputs.push(
          bakeDemRows({
            width: tile.width,
            height: tile.height,
            elevations: tile.elevations,
            boundsMeters: tile.boundsMeters,
            verticalExaggeration,
            rowIndices: assignment.rowIndices
          })
        );
      }
    } else {
      const jobs = schedule.map((assignment, idx) => {
        const worker = workers[idx % workers.length]!;
        return Promise.resolve(
          worker.processRows({
            width: tile.width,
            height: tile.height,
            elevations: tile.elevations,
            boundsMeters: tile.boundsMeters,
            verticalExaggeration,
            rowIndices: assignment.rowIndices
          })
        );
      });
      outputs.push(...(await Promise.all(jobs)));
    }
  } finally {
    for (const w of workers) {
      w.terminate?.();
    }
  }

  const totalCells = tile.width * tile.height;
  const normals = new Float32Array(totalCells * 3);
  const slopeMask = new Float32Array(totalCells);
  const slopeDegrees = new Float32Array(totalCells);
  const curvature = new Float32Array(totalCells);

  for (const part of outputs) {
    for (let rIdx = 0; rIdx < part.rowIndices.length; rIdx++) {
      const y = part.rowIndices[rIdx]!;
      const srcRowOff = rIdx * tile.width;
      const dstRowOff = y * tile.width;
      normals.set(part.normals.subarray(srcRowOff * 3, (srcRowOff + tile.width) * 3), dstRowOff * 3);
      slopeMask.set(part.slopeMask.subarray(srcRowOff, srcRowOff + tile.width), dstRowOff);
      slopeDegrees.set(part.slopeDegrees.subarray(srcRowOff, srcRowOff + tile.width), dstRowOff);
      curvature.set(part.curvature.subarray(srcRowOff, srcRowOff + tile.width), dstRowOff);
    }
  }

  const elapsedMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startMs;
  return {
    tile,
    baked: { width: tile.width, height: tile.height, normals, slopeMask, slopeDegrees, curvature },
    biomeWiring: buildDemAutoBiomeWiring(autoBiome, tile),
    schedule,
    usedWorkers: fallbackToMainThread ? 0 : workers.length,
    fallbackToMainThread,
    elapsedMs
  };
}
