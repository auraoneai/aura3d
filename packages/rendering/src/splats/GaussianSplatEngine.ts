/**
 * Aura3D 6.4.0 (WP-12) — Unified WebGPU + WebGL2 Native 3D Gaussian Splatting Engine.
 *
 * Provides:
 * - Tightly packed `Float32Array` parsers & encoders for `.ply` (binary LE/BE & ASCII),
 *   `.spz` (Niantic v2/v3 quantized Gaussians with zero-dep RFC 1952/1951 gzip inflate),
 *   `.rad` (chunked radiance-field container), and `.rdx` (Morton-indexed LOD container).
 * - Single-draw indirect 100% on-GPU LSD radix sort WGSL compute pipeline (`GAUSSIAN_RADIX_SORT_WGSL`)
 *   plus zero-allocation deterministic CPU/WebGL2 LSD radix sorter (`sortSplatsByCameraDepth`)
 *   with cyclopean single-sort `stereoXr`.
 * - Covariance projection (`"ewa"`, `"3dgut"`, `"htgs"`) and dual WebGPU WGSL + WebGL2 GLSL ES 3.00
 *   rasterization shaders with hardware PBR depth compositing (`depthComposite`).
 *
 * Pure module: zero top-level side effects, zero Three.js, browser & Node compatible.
 */

export const SPLAT_FORMATS = ["auto", "spz", "ply", "rad", "rdx"] as const;
export type SplatFormat = (typeof SPLAT_FORMATS)[number];

export const RESOLVED_SPLAT_FORMATS = ["spz", "ply", "rad", "rdx"] as const;
export type ResolvedSplatFormat = (typeof RESOLVED_SPLAT_FORMATS)[number];

export const SPLAT_PROJECTION_MODES = ["ewa", "3dgut", "htgs"] as const;
export type SplatProjectionMode = (typeof SPLAT_PROJECTION_MODES)[number];

export const SPZ_MAGIC = 0x5053474e; // "NGSP" little-endian
export const RAD_MAGIC = 0x31444152; // "RAD1" little-endian
export const RDX_MAGIC = 0x31584452; // "RDX1" little-endian
export const SH_C0 = 0.28209479177387814;

const SPZ_COLOR_SCALE = 0.15;
const INV_SQRT2 = Math.SQRT1_2;
const SH_HIGHER_COEFFS: Readonly<Record<0 | 1 | 2 | 3, number>> = { 0: 0, 1: 3, 2: 8, 3: 15 };

export interface SplatBounds3 {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface GaussianSplatPackedCloud {
  readonly count: number;
  readonly format: ResolvedSplatFormat;
  /** Packed `[x, y, z]` world/local centers (`count * 3`). */
  readonly positions: Float32Array;
  /** Packed linear `[sx, sy, sz] > 0` scales (`count * 3`). */
  readonly scales: Float32Array;
  /** Packed unit `[qx, qy, qz, qw]` quaternions (`count * 4`). */
  readonly rotations: Float32Array;
  /** Linear alpha opacity in `[0, 1]` (`count`). */
  readonly opacities: Float32Array;
  /** Base DC RGB colors (`count * 3`). */
  readonly colors: Float32Array;
  /** Spherical harmonic degree (`0..3`). */
  readonly shDegree: 0 | 1 | 2 | 3;
  /** Interleaved higher-order SH RGB coefficients excluding DC (`count * coeffs * 3`). */
  readonly shCoeffs: Float32Array;
  readonly bounds: SplatBounds3;
  /** Optional oriented unit surface normals (`count * 3`, e.g. SDF flat splats). */
  readonly normals?: Float32Array;
  /** Optional ambient occlusion factor in `[0, 1]` (`count`). */
  readonly ao?: Float32Array;
  readonly castShadow?: boolean;
}

export interface ParseGaussianSplatOptions {
  readonly format?: SplatFormat;
  readonly maxSplats?: number;
  readonly inflateGzip?: (bytes: Uint8Array) => Uint8Array;
}

export interface EncodePlyOptions {
  readonly format?: "binary_little_endian" | "ascii";
}

export interface EncodeSpzOptions {
  readonly version?: 2 | 3;
  readonly fractionalBits?: number;
  readonly gzip?: boolean;
}

export interface EncodeRdxOptions {
  readonly lodLevels?: number;
}

export interface SplatDepthSortOptions {
  readonly modelMatrix?: ArrayLike<number>;
  readonly stereoXr?: boolean;
  readonly rightViewMatrix?: ArrayLike<number>;
  readonly nearPlane?: number;
  readonly farPlane?: number;
  readonly scratch?: SplatSortScratch;
}

export interface SplatDepthSortResult {
  readonly order: Uint32Array;
  readonly depths: Float32Array;
  readonly visibleCount: number;
  readonly stereoSingleSort: boolean;
}

export interface ProjectedSplat2D {
  readonly visible: boolean;
  readonly ndcX: number;
  readonly ndcY: number;
  readonly depth: number;
  /** Upper-triangular 2D covariance `[cxx, cxy, cyy]` in pixel² units. */
  readonly cov2d: readonly [number, number, number];
  /** Inverse 2D conic `[a, b, c]` such that `d^T Conic d = a*dx^2 + 2*b*dx*dy + c*dy^2`. */
  readonly conic: readonly [number, number, number];
  /** Screen-space semi-axes `(majorAxisPx, minorAxisPx)` at 3 sigma. */
  readonly majorAxisPx: readonly [number, number];
  readonly minorAxisPx: readonly [number, number];
  readonly radiusPx: number;
  /** HTGS ray-ellipsoid tangent depth gradient `[dz/dx_px, dz/dy_px]`. */
  readonly depthPlaneGradient: readonly [number, number];
}

export interface GaussianSplatShaderOptions {
  readonly projection?: SplatProjectionMode;
  readonly gpuSort?: boolean;
  readonly depthComposite?: boolean;
  readonly stereoXr?: boolean;
  readonly sigmaCutoff?: number;
  readonly opacityCutoff?: number;
  readonly maxRadiusPx?: number;
}

export interface GaussianSplatUniformValue {
  readonly type: "f32" | "i32" | "u32" | "vec2" | "vec4" | "texture2d";
  readonly value?: number | readonly number[];
}

export interface GaussianSplatShaderSpec {
  readonly projection: SplatProjectionMode;
  readonly gpuSort: boolean;
  readonly depthComposite: boolean;
  readonly stereoXr: boolean;
  readonly computeRadixSortWgsl: string;
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Readonly<Record<string, GaussianSplatUniformValue>>;
}

export interface GaussianSplatEngineOptions extends GaussianSplatShaderOptions {
  readonly format?: SplatFormat;
  readonly maxSplats?: number;
}

/* ========================================================================= */
/* Internal numeric, validation & RFC 1952/1951 pure-TS gzip/DEFLATE helpers */
/* ========================================================================= */

const FLOAT_SCRATCH = new Float32Array(1);
const UINT_SCRATCH = new Uint32Array(FLOAT_SCRATCH.buffer);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function sigmoid(x: number): number {
  return x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x));
}

function logit(p: number): number {
  const c = clamp(p, 1e-6, 1 - 1e-6);
  return Math.log(c / (1 - c));
}

function toBytes(input: ArrayBuffer | Uint8Array): Uint8Array {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  throw new RangeError("Expected ArrayBuffer or Uint8Array for Gaussian splat buffer.");
}

function assertPositiveInt(value: number, name: string, max = 50_000_000): number {
  if (!Number.isInteger(value) || value <= 0 || value > max) {
    throw new RangeError(`${name} must be an integer in [1, ${max}], received ${String(value)}.`);
  }
  return value;
}

function assertMatrix16(m: ArrayLike<number>, name: string): void {
  if (!m || m.length < 16) throw new RangeError(`${name} must have at least 16 finite elements.`);
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(m[i]!)) throw new RangeError(`${name}[${i}] must be finite.`);
  }
}

export function validateSplatFormat(format: unknown): SplatFormat {
  if (typeof format !== "string" || !(SPLAT_FORMATS as readonly string[]).includes(format)) {
    throw new RangeError(`Unsupported splat format "${String(format)}". Expected ${SPLAT_FORMATS.join(" | ")}.`);
  }
  return format as SplatFormat;
}

export function validateSplatProjectionMode(mode: unknown): SplatProjectionMode {
  if (typeof mode !== "string" || !(SPLAT_PROJECTION_MODES as readonly string[]).includes(mode)) {
    throw new RangeError(`Unsupported splat projection "${String(mode)}". Expected ${SPLAT_PROJECTION_MODES.join(" | ")}.`);
  }
  return mode as SplatProjectionMode;
}

function computeCloudBounds(positions: Float32Array, count: number): SplatBounds3 {
  if (count === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3]!, y = positions[i * 3 + 1]!, z = positions[i * 3 + 2]!;
    if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function normalizeQuat(x: number, y: number, z: number, w: number): [number, number, number, number] {
  const len = Math.hypot(x, y, z, w);
  if (!Number.isFinite(len) || len < 1e-12) return [0, 0, 0, 1];
  const inv = (w < 0 ? -1 : 1) / len;
  return [x * inv, y * inv, z * inv, w * inv];
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i]!;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (~c) >>> 0;
}

interface HuffTree {
  readonly counts: Uint16Array;
  readonly symbols: Uint16Array;
  readonly maxBits: number;
}

function buildHuffTree(lengths: Uint8Array, count: number): HuffTree {
  const counts = new Uint16Array(16);
  let maxBits = 0;
  for (let i = 0; i < count; i++) {
    const l = lengths[i]!;
    if (l > 15) throw new RangeError("Invalid DEFLATE Huffman code length.");
    if (l > 0) { counts[l]!++; if (l > maxBits) maxBits = l; }
  }
  const offsets = new Uint16Array(16);
  let sum = 0;
  for (let b = 1; b <= 15; b++) { offsets[b] = sum; sum += counts[b]!; }
  const symbols = new Uint16Array(sum);
  for (let i = 0; i < count; i++) {
    const l = lengths[i]!;
    if (l > 0) symbols[offsets[l]!++] = i;
  }
  return { counts, symbols, maxBits };
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function inflateDeflateRaw(src: Uint8Array, startOffset: number): Uint8Array {
  let bytePos = startOffset, bitBuf = 0, bitLen = 0;
  const readBits = (n: number): number => {
    while (bitLen < n) {
      if (bytePos >= src.length) throw new RangeError("Truncated DEFLATE stream in gzipped SPZ.");
      bitBuf |= src[bytePos++]! << bitLen;
      bitLen += 8;
    }
    const out = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitLen -= n;
    return out;
  };
  const decodeSym = (tree: HuffTree): number => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len <= tree.maxBits; len++) {
      code |= readBits(1);
      const c = tree.counts[len]!;
      if (code - c < first) return tree.symbols[index + (code - first)]!;
      index += c; first = (first + c) << 1; code <<= 1;
    }
    throw new RangeError("Invalid DEFLATE Huffman symbol.");
  };
  let out = new Uint8Array(Math.max(256, src.length * 2));
  let outLen = 0;
  const ensure = (extra: number): void => {
    if (outLen + extra <= out.length) return;
    let nextCap = out.length * 2;
    while (nextCap < outLen + extra) nextCap *= 2;
    const grown = new Uint8Array(nextCap);
    grown.set(out.subarray(0, outLen));
    out = grown;
  };
  let fixedLit: HuffTree | null = null, fixedDist: HuffTree | null = null;
  let bfinal = 0;
  while (!bfinal) {
    bfinal = readBits(1);
    const btype = readBits(2);
    if (btype === 0) {
      bitBuf = 0; bitLen = 0;
      if (bytePos + 4 > src.length) throw new RangeError("Truncated stored DEFLATE block.");
      const len = src[bytePos]! | (src[bytePos + 1]! << 8);
      const nlen = src[bytePos + 2]! | (src[bytePos + 3]! << 8);
      bytePos += 4;
      if (((len ^ 0xffff) & 0xffff) !== nlen || bytePos + len > src.length) {
        throw new RangeError("Corrupted stored DEFLATE block length.");
      }
      ensure(len);
      out.set(src.subarray(bytePos, bytePos + len), outLen);
      outLen += len; bytePos += len;
    } else if (btype === 1 || btype === 2) {
      let litTree: HuffTree, distTree: HuffTree;
      if (btype === 1) {
        if (!fixedLit || !fixedDist) {
          const ll = new Uint8Array(288);
          ll.fill(8, 0, 144); ll.fill(9, 144, 256); ll.fill(7, 256, 280); ll.fill(8, 280, 288);
          fixedLit = buildHuffTree(ll, 288);
          fixedDist = buildHuffTree(new Uint8Array(32).fill(5), 32);
        }
        litTree = fixedLit; distTree = fixedDist;
      } else {
        const hlit = readBits(5) + 257, hdist = readBits(5) + 1, hclen = readBits(4) + 4;
        const clLens = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]!] = readBits(3);
        const clTree = buildHuffTree(clLens, 19);
        const lengths = new Uint8Array(hlit + hdist);
        for (let idx = 0; idx < lengths.length;) {
          const sym = decodeSym(clTree);
          if (sym < 16) { lengths[idx++] = sym; }
          else if (sym === 16) {
            if (idx === 0) throw new RangeError("Invalid DEFLATE repeat code.");
            const rep = readBits(2) + 3, prev = lengths[idx - 1]!;
            for (let r = 0; r < rep && idx < lengths.length; r++) lengths[idx++] = prev;
          } else {
            const rep = sym === 17 ? readBits(3) + 3 : readBits(7) + 11;
            idx += rep;
          }
        }
        litTree = buildHuffTree(lengths, hlit);
        distTree = buildHuffTree(lengths.subarray(hlit), hdist);
      }
      for (;;) {
        const sym = decodeSym(litTree);
        if (sym < 256) { ensure(1); out[outLen++] = sym; }
        else if (sym === 256) break;
        else {
          const li = sym - 257;
          if (li >= LEN_BASE.length) throw new RangeError("Invalid DEFLATE length symbol.");
          const length = LEN_BASE[li]! + readBits(LEN_EXTRA[li]!);
          const di = decodeSym(distTree);
          if (di >= DIST_BASE.length) throw new RangeError("Invalid DEFLATE distance symbol.");
          const dist = DIST_BASE[di]! + readBits(DIST_EXTRA[di]!);
          if (dist > outLen) throw new RangeError("DEFLATE back-reference out of range.");
          ensure(length);
          for (let k = 0; k < length; k++) { out[outLen] = out[outLen - dist]!; outLen++; }
        }
      }
    } else {
      throw new RangeError("Invalid DEFLATE block type.");
    }
  }
  return out.subarray(0, outLen);
}

/** Pure-TS RFC 1952 gzip inflate (works identically in WebGPU browsers, workers & Node). */
export function inflateGzipBytes(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== 0x08) {
    throw new RangeError("Invalid gzip header.");
  }
  const flg = bytes[3]!;
  let pos = 10;
  if (flg & 0x04) { if (pos + 2 > bytes.length) throw new RangeError("Truncated gzip FEXTRA."); pos += 2 + (bytes[pos]! | (bytes[pos + 1]! << 8)); }
  if (flg & 0x08) { while (pos < bytes.length && bytes[pos++] !== 0) { /* skip FNAME */ } }
  if (flg & 0x10) { while (pos < bytes.length && bytes[pos++] !== 0) { /* skip FCOMMENT */ } }
  if (flg & 0x02) pos += 2;
  if (pos >= bytes.length - 8) throw new RangeError("Truncated gzip stream.");
  return inflateDeflateRaw(bytes, pos);
}

function wrapGzipStored(payload: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(payload.length / maxBlock));
  const out = new Uint8Array(10 + payload.length + blockCount * 5 + 8);
  out[0] = 0x1f; out[1] = 0x8b; out[2] = 0x08; out[9] = 0xff;
  let dst = 10, src = 0;
  for (let b = 0; b < blockCount; b++) {
    const len = Math.min(maxBlock, payload.length - src);
    const nlen = (~len) & 0xffff;
    out[dst++] = b === blockCount - 1 ? 0x01 : 0x00;
    out[dst++] = len & 0xff; out[dst++] = (len >>> 8) & 0xff;
    out[dst++] = nlen & 0xff; out[dst++] = (nlen >>> 8) & 0xff;
    out.set(payload.subarray(src, src + len), dst);
    dst += len; src += len;
  }
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  dv.setUint32(dst, crc32(payload), true);
  dv.setUint32(dst + 4, payload.length >>> 0, true);
  return out;
}

/* ========================================================================= */
/* Format Detection & Parsers / Encoders (.ply, .spz, .rad, .rdx)            */
/* ========================================================================= */

export function detectSplatFormat(input: ArrayBuffer | Uint8Array, hint: SplatFormat = "auto"): ResolvedSplatFormat {
  const validated = validateSplatFormat(hint);
  if (validated !== "auto") return validated;
  const bytes = toBytes(input);
  if (bytes.length < 4) throw new RangeError("Splat buffer is too small (< 4 bytes).");
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return "spz";
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic === SPZ_MAGIC) return "spz";
  if (magic === RAD_MAGIC) return "rad";
  if (magic === RDX_MAGIC) return "rdx";
  if (bytes[0] === 0x70 && bytes[1] === 0x6c && bytes[2] === 0x79 && (bytes[3] === 0x0a || bytes[3] === 0x0d || bytes[3] === 0x20)) {
    return "ply";
  }
  throw new RangeError("Unable to detect Gaussian splat format (expected .ply, .spz, .rad, or .rdx).");
}

function plyScalarSize(type: string): number {
  switch (type) {
    case "char": case "uchar": case "int8": case "uint8": return 1;
    case "short": case "ushort": case "int16": case "uint16": return 2;
    case "int": case "uint": case "int32": case "uint32": case "float": case "float32": return 4;
    case "double": case "float64": return 8;
    default: throw new RangeError(`Unsupported PLY scalar type "${type}".`);
  }
}

function readPlyScalar(dv: DataView, offset: number, type: string, le: boolean): number {
  switch (type) {
    case "char": case "int8": return dv.getInt8(offset);
    case "uchar": case "uint8": return dv.getUint8(offset);
    case "short": case "int16": return dv.getInt16(offset, le);
    case "ushort": case "uint16": return dv.getUint16(offset, le);
    case "int": case "int32": return dv.getInt32(offset, le);
    case "uint": case "uint32": return dv.getUint32(offset, le);
    case "float": case "float32": return dv.getFloat32(offset, le);
    case "double": case "float64": return dv.getFloat64(offset, le);
    default: throw new RangeError(`Unsupported PLY scalar type "${type}".`);
  }
}

function parsePlyBuffer(bytes: Uint8Array, maxSplats: number): GaussianSplatPackedCloud {
  const headerScanLen = Math.min(bytes.length, 65536);
  const headerText = new TextDecoder("ascii").decode(bytes.subarray(0, headerScanLen));
  const endMatch = /end_header\r?\n/.exec(headerText);
  if (!endMatch) throw new RangeError("PLY header missing end_header marker.");
  const headerEndOffset = endMatch.index + endMatch[0].length;
  const lines = headerText.slice(0, endMatch.index).split(/\r?\n/);
  if (lines[0]?.trim() !== "ply") throw new RangeError("Invalid PLY magic header.");

  let encoding: "binary_little_endian" | "binary_big_endian" | "ascii" | null = null;
  let vertexCount = -1;
  let inVertex = false;
  const props: Array<{ name: string; type: string; size: number; offset: number }> = [];
  let stride = 0;

  for (const rawLine of lines.slice(1)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("comment")) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === "format") {
      if (parts[1] === "binary_little_endian" || parts[1] === "binary_big_endian" || parts[1] === "ascii") {
        encoding = parts[1];
      } else {
        throw new RangeError(`Unsupported PLY format "${String(parts[1])}".`);
      }
    } else if (parts[0] === "element") {
      inVertex = parts[1] === "vertex";
      if (inVertex) {
        vertexCount = Number(parts[2]);
        assertPositiveInt(vertexCount, "PLY vertex count", maxSplats);
      }
    } else if (parts[0] === "property" && inVertex) {
      if (parts[1] === "list") throw new RangeError("PLY vertex list properties are unsupported for Gaussian splats.");
      const size = plyScalarSize(parts[1]!);
      props.push({ name: parts[2]!, type: parts[1]!, size, offset: stride });
      stride += size;
    }
  }
  if (!encoding || vertexCount <= 0) throw new RangeError("Malformed PLY header: missing format or vertex element.");

  const propMap = new Map(props.map((p, idx) => [p.name, { ...p, idx }] as const));
  let fRestCount = 0;
  while (propMap.has(`f_rest_${fRestCount}`)) fRestCount++;
  const shDegree: 0 | 1 | 2 | 3 = fRestCount >= 45 ? 3 : fRestCount >= 24 ? 2 : fRestCount >= 9 ? 1 : 0;
  const shCoeffsPerChan = SH_HIGHER_COEFFS[shDegree];
  const hasNormals = propMap.has("nx") && propMap.has("ny") && propMap.has("nz");

  const positions = new Float32Array(vertexCount * 3);
  const scales = new Float32Array(vertexCount * 3);
  const rotations = new Float32Array(vertexCount * 4);
  const opacities = new Float32Array(vertexCount);
  const colors = new Float32Array(vertexCount * 3);
  const shCoeffs = new Float32Array(vertexCount * shCoeffsPerChan * 3);
  const normals = hasNormals ? new Float32Array(vertexCount * 3) : undefined;

  const pX = propMap.get("x"), pY = propMap.get("y"), pZ = propMap.get("z");
  if (!pX || !pY || !pZ) throw new RangeError("PLY vertex element missing required x/y/z properties.");
  const pS0 = propMap.get("scale_0"), pS1 = propMap.get("scale_1"), pS2 = propMap.get("scale_2");
  const pR0 = propMap.get("rot_0"), pR1 = propMap.get("rot_1"), pR2 = propMap.get("rot_2"), pR3 = propMap.get("rot_3");
  const pOp = propMap.get("opacity");
  const pDc0 = propMap.get("f_dc_0"), pDc1 = propMap.get("f_dc_1"), pDc2 = propMap.get("f_dc_2");
  const pRed = propMap.get("red"), pGrn = propMap.get("green"), pBlu = propMap.get("blue");
  const pNx = propMap.get("nx"), pNy = propMap.get("ny"), pNz = propMap.get("nz");
  const fRestProps = Array.from({ length: shCoeffsPerChan * 3 }, (_, k) => propMap.get(`f_rest_${k}`)!);

  let bodyLines: string[] | null = null;
  let dv: DataView | null = null;
  const le = encoding === "binary_little_endian";
  if (encoding === "ascii") {
    bodyLines = new TextDecoder("ascii").decode(bytes.subarray(headerEndOffset)).trim().split(/\r?\n/);
    if (bodyLines.length < vertexCount) throw new RangeError("Truncated ASCII PLY vertex data.");
  } else {
    if (headerEndOffset + vertexCount * stride > bytes.length) {
      throw new RangeError("Truncated binary PLY vertex body.");
    }
    dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  for (let i = 0; i < vertexCount; i++) {
    let tok: string[] | null = null;
    const base = headerEndOffset + i * stride;
    if (bodyLines) {
      tok = bodyLines[i]!.trim().split(/\s+/);
      if (tok.length < props.length) throw new RangeError(`Truncated ASCII PLY row ${i}.`);
    }
    const val = (p: { idx: number; type: string; offset: number } | undefined, def: number): number => {
      if (!p) return def;
      return tok ? Number(tok[p.idx]!) : readPlyScalar(dv!, base + p.offset, p.type, le);
    };
    positions[i * 3] = val(pX, 0); positions[i * 3 + 1] = val(pY, 0); positions[i * 3 + 2] = val(pZ, 0);
    scales[i * 3] = pS0 ? Math.exp(val(pS0, -4)) : 0.02;
    scales[i * 3 + 1] = pS1 ? Math.exp(val(pS1, -4)) : 0.02;
    scales[i * 3 + 2] = pS2 ? Math.exp(val(pS2, -4)) : 0.02;
    const [qx, qy, qz, qw] = pR0 ? normalizeQuat(val(pR1, 0), val(pR2, 0), val(pR3, 0), val(pR0, 1)) : [0, 0, 0, 1];
    rotations[i * 4] = qx; rotations[i * 4 + 1] = qy; rotations[i * 4 + 2] = qz; rotations[i * 4 + 3] = qw;
    opacities[i] = pOp ? sigmoid(val(pOp, 4)) : 1;
    if (pDc0 && pDc1 && pDc2) {
      colors[i * 3] = clamp(0.5 + SH_C0 * val(pDc0, 0), 0, 1);
      colors[i * 3 + 1] = clamp(0.5 + SH_C0 * val(pDc1, 0), 0, 1);
      colors[i * 3 + 2] = clamp(0.5 + SH_C0 * val(pDc2, 0), 0, 1);
    } else if (pRed && pGrn && pBlu) {
      const div = pRed.type === "uchar" || pRed.type === "uint8" ? 255 : 1;
      colors[i * 3] = clamp(val(pRed, 1) / div, 0, 1);
      colors[i * 3 + 1] = clamp(val(pGrn, 1) / div, 0, 1);
      colors[i * 3 + 2] = clamp(val(pBlu, 1) / div, 0, 1);
    } else {
      colors[i * 3] = 0.5; colors[i * 3 + 1] = 0.5; colors[i * 3 + 2] = 0.5;
    }
    if (normals && pNx && pNy && pNz) {
      const nx = val(pNx, 0), ny = val(pNy, 1), nz = val(pNz, 0), nl = Math.hypot(nx, ny, nz) || 1;
      normals[i * 3] = nx / nl; normals[i * 3 + 1] = ny / nl; normals[i * 3 + 2] = nz / nl;
    }
    for (let c = 0; c < shCoeffsPerChan; c++) {
      const dst = (i * shCoeffsPerChan + c) * 3;
      shCoeffs[dst] = val(fRestProps[c], 0);
      shCoeffs[dst + 1] = val(fRestProps[shCoeffsPerChan + c], 0);
      shCoeffs[dst + 2] = val(fRestProps[shCoeffsPerChan * 2 + c], 0);
    }
  }
  return {
    count: vertexCount, format: "ply", positions, scales, rotations, opacities, colors,
    shDegree, shCoeffs, bounds: computeCloudBounds(positions, vertexCount),
    ...(normals ? { normals } : {})
  };
}

export function encodeSplatPlyBuffer(cloud: GaussianSplatPackedCloud, options: EncodePlyOptions = {}): Uint8Array {
  const format = options.format ?? "binary_little_endian";
  if (format !== "binary_little_endian" && format !== "ascii") {
    throw new RangeError(`Unsupported PLY encode format "${String(format)}".`);
  }
  const n = assertPositiveInt(cloud.count, "cloud.count");
  const shPerChan = SH_HIGHER_COEFFS[cloud.shDegree];
  const hasNormals = cloud.normals !== undefined && cloud.normals.length >= n * 3;
  const headerLines = [
    "ply",
    `format ${format} 1.0`,
    `element vertex ${n}`,
    "property float x", "property float y", "property float z",
    ...(hasNormals ? ["property float nx", "property float ny", "property float nz"] : []),
    "property float f_dc_0", "property float f_dc_1", "property float f_dc_2",
    ...Array.from({ length: shPerChan * 3 }, (_, k) => `property float f_rest_${k}`),
    "property float opacity",
    "property float scale_0", "property float scale_1", "property float scale_2",
    "property float rot_0", "property float rot_1", "property float rot_2", "property float rot_3",
    "end_header\n"
  ];
  const headerBytes = new TextEncoder().encode(headerLines.join("\n"));

  if (format === "ascii") {
    const rows: string[] = [];
    for (let i = 0; i < n; i++) {
      const vals: number[] = [
        cloud.positions[i * 3]!, cloud.positions[i * 3 + 1]!, cloud.positions[i * 3 + 2]!,
        ...(hasNormals ? [cloud.normals![i * 3]!, cloud.normals![i * 3 + 1]!, cloud.normals![i * 3 + 2]!] : []),
        (cloud.colors[i * 3]! - 0.5) / SH_C0,
        (cloud.colors[i * 3 + 1]! - 0.5) / SH_C0,
        (cloud.colors[i * 3 + 2]! - 0.5) / SH_C0
      ];
      for (let ch = 0; ch < 3; ch++) {
        for (let c = 0; c < shPerChan; c++) vals.push(cloud.shCoeffs[(i * shPerChan + c) * 3 + ch]!);
      }
      vals.push(
        logit(cloud.opacities[i]!),
        Math.log(Math.max(1e-8, cloud.scales[i * 3]!)),
        Math.log(Math.max(1e-8, cloud.scales[i * 3 + 1]!)),
        Math.log(Math.max(1e-8, cloud.scales[i * 3 + 2]!)),
        cloud.rotations[i * 4 + 3]!, cloud.rotations[i * 4]!, cloud.rotations[i * 4 + 1]!, cloud.rotations[i * 4 + 2]!
      );
      rows.push(vals.map((v) => Number(v.toFixed(6))).join(" "));
    }
    const bodyBytes = new TextEncoder().encode(rows.join("\n") + "\n");
    const out = new Uint8Array(headerBytes.length + bodyBytes.length);
    out.set(headerBytes, 0); out.set(bodyBytes, headerBytes.length);
    return out;
  }

  const floatsPerVertex = 3 + (hasNormals ? 3 : 0) + 3 + shPerChan * 3 + 1 + 3 + 4;
  const out = new Uint8Array(headerBytes.length + n * floatsPerVertex * 4);
  out.set(headerBytes, 0);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let off = headerBytes.length;
  const push = (v: number): void => { dv.setFloat32(off, v, true); off += 4; };
  for (let i = 0; i < n; i++) {
    push(cloud.positions[i * 3]!); push(cloud.positions[i * 3 + 1]!); push(cloud.positions[i * 3 + 2]!);
    if (hasNormals) { push(cloud.normals![i * 3]!); push(cloud.normals![i * 3 + 1]!); push(cloud.normals![i * 3 + 2]!); }
    push((cloud.colors[i * 3]! - 0.5) / SH_C0);
    push((cloud.colors[i * 3 + 1]! - 0.5) / SH_C0);
    push((cloud.colors[i * 3 + 2]! - 0.5) / SH_C0);
    for (let ch = 0; ch < 3; ch++) {
      for (let c = 0; c < shPerChan; c++) push(cloud.shCoeffs[(i * shPerChan + c) * 3 + ch]!);
    }
    push(logit(cloud.opacities[i]!));
    push(Math.log(Math.max(1e-8, cloud.scales[i * 3]!)));
    push(Math.log(Math.max(1e-8, cloud.scales[i * 3 + 1]!)));
    push(Math.log(Math.max(1e-8, cloud.scales[i * 3 + 2]!)));
    push(cloud.rotations[i * 4 + 3]!); push(cloud.rotations[i * 4]!);
    push(cloud.rotations[i * 4 + 1]!); push(cloud.rotations[i * 4 + 2]!);
  }
  return out;
}

function parseSpzBuffer(rawBytes: Uint8Array, maxSplats: number, inflate?: (b: Uint8Array) => Uint8Array): GaussianSplatPackedCloud {
  const bytes = rawBytes[0] === 0x1f && rawBytes[1] === 0x8b
    ? (inflate ? inflate(rawBytes) : inflateGzipBytes(rawBytes))
    : rawBytes;
  if (bytes.length < 16) throw new RangeError("Truncated SPZ header (< 16 bytes).");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== SPZ_MAGIC) throw new RangeError("Invalid SPZ magic (expected NGSP).");
  const version = dv.getUint32(4, true);
  if (version !== 2 && version !== 3) throw new RangeError(`Unsupported SPZ version ${version} (expected 2 or 3).`);
  const count = assertPositiveInt(dv.getUint32(8, true), "SPZ numPoints", maxSplats);
  const shDegreeRaw = bytes[12]!;
  if (shDegreeRaw > 3) throw new RangeError(`Unsupported SPZ shDegree ${shDegreeRaw}.`);
  const shDegree = shDegreeRaw as 0 | 1 | 2 | 3;
  const fractionalBits = bytes[13]!;
  if (fractionalBits > 20) throw new RangeError(`Invalid SPZ fractionalBits ${fractionalBits}.`);

  const shCoeffsPerSplat = SH_HIGHER_COEFFS[shDegree];
  const rotStride = version === 3 ? 4 : 3;
  const expected = 16 + count * (9 + 1 + 3 + 3 + rotStride + shCoeffsPerSplat * 3);
  if (bytes.length < expected) throw new RangeError(`Truncated SPZ payload: need ${expected} bytes, got ${bytes.length}.`);

  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const opacities = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const shCoeffs = new Float32Array(count * shCoeffsPerSplat * 3);
  const posScale = 1 / (1 << fractionalBits);
  let off = 16;

  for (let i = 0; i < count * 3; i++) {
    let fixed = bytes[off]! | (bytes[off + 1]! << 8) | (bytes[off + 2]! << 16);
    if (fixed & 0x800000) fixed |= ~0xffffff;
    positions[i] = fixed * posScale;
    off += 3;
  }
  for (let i = 0; i < count; i++) opacities[i] = bytes[off++]! / 255;
  for (let i = 0; i < count * 3; i++) {
    const fdc = (bytes[off++]! / 255 - 0.5) / SPZ_COLOR_SCALE;
    colors[i] = clamp(0.5 + SH_C0 * fdc, 0, 1);
  }
  for (let i = 0; i < count * 3; i++) scales[i] = Math.exp(bytes[off++]! / 16 - 10);

  if (version === 2) {
    for (let i = 0; i < count; i++) {
      const qx = bytes[off++]! / 127.5 - 1;
      const qy = bytes[off++]! / 127.5 - 1;
      const qz = bytes[off++]! / 127.5 - 1;
      const qw = Math.sqrt(Math.max(0, 1 - qx * qx - qy * qy - qz * qz));
      const [nx, ny, nz, nw] = normalizeQuat(qx, qy, qz, qw);
      rotations[i * 4] = nx; rotations[i * 4 + 1] = ny; rotations[i * 4 + 2] = nz; rotations[i * 4 + 3] = nw;
    }
  } else {
    for (let i = 0; i < count; i++) {
      const packed = dv.getUint32(off, true); off += 4;
      const largest = packed >>> 30;
      const q = [0, 0, 0, 0];
      let sumSq = 0;
      let shift = 0;
      for (let k = 0; k < 4; k++) {
        if (k === largest) continue;
        const raw = (packed >>> shift) & 0x3ff;
        shift += 10;
        const mag = ((raw & 0x1ff) / 511) * INV_SQRT2;
        const val = (raw & 0x200) ? -mag : mag;
        q[k] = val;
        sumSq += val * val;
      }
      q[largest] = Math.sqrt(Math.max(0, 1 - sumSq));
      const [nx, ny, nz, nw] = normalizeQuat(q[0]!, q[1]!, q[2]!, q[3]!);
      rotations[i * 4] = nx; rotations[i * 4 + 1] = ny; rotations[i * 4 + 2] = nz; rotations[i * 4 + 3] = nw;
    }
  }
  for (let i = 0; i < shCoeffs.length; i++) shCoeffs[i] = (bytes[off++]! - 128) / 128;

  return {
    count, format: "spz", positions, scales, rotations, opacities, colors,
    shDegree, shCoeffs, bounds: computeCloudBounds(positions, count)
  };
}

export function encodeSplatSpzBuffer(cloud: GaussianSplatPackedCloud, options: EncodeSpzOptions = {}): Uint8Array {
  const version = options.version ?? 2;
  if (version !== 2 && version !== 3) throw new RangeError(`Unsupported SPZ encode version ${String(version)}.`);
  const fractionalBits = options.fractionalBits ?? 12;
  if (!Number.isInteger(fractionalBits) || fractionalBits < 0 || fractionalBits > 20) {
    throw new RangeError(`SPZ fractionalBits must be an integer in [0, 20], received ${String(fractionalBits)}.`);
  }
  const count = assertPositiveInt(cloud.count, "cloud.count");
  const shPerSplat = SH_HIGHER_COEFFS[cloud.shDegree];
  const rotStride = version === 3 ? 4 : 3;
  const out = new Uint8Array(16 + count * (9 + 1 + 3 + 3 + rotStride + shPerSplat * 3));
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  dv.setUint32(0, SPZ_MAGIC, true);
  dv.setUint32(4, version, true);
  dv.setUint32(8, count, true);
  out[12] = cloud.shDegree;
  out[13] = fractionalBits;
  out[14] = 0;
  out[15] = 0;

  let off = 16;
  const mul = 1 << fractionalBits;
  for (let i = 0; i < count * 3; i++) {
    const fixed = clamp(Math.round(cloud.positions[i]! * mul), -0x800000, 0x7fffff);
    out[off++] = fixed & 0xff;
    out[off++] = (fixed >>> 8) & 0xff;
    out[off++] = (fixed >>> 16) & 0xff;
  }
  for (let i = 0; i < count; i++) out[off++] = Math.round(clamp(cloud.opacities[i]!, 0, 1) * 255);
  for (let i = 0; i < count * 3; i++) {
    const fdc = (cloud.colors[i]! - 0.5) / SH_C0;
    out[off++] = Math.round(clamp(fdc * SPZ_COLOR_SCALE + 0.5, 0, 1) * 255);
  }
  for (let i = 0; i < count * 3; i++) {
    const logS = Math.log(Math.max(1e-8, cloud.scales[i]!));
    out[off++] = Math.round(clamp((logS + 10) * 16, 0, 255));
  }
  if (version === 2) {
    for (let i = 0; i < count; i++) {
      const [qx, qy, qz] = normalizeQuat(
        cloud.rotations[i * 4]!, cloud.rotations[i * 4 + 1]!, cloud.rotations[i * 4 + 2]!, cloud.rotations[i * 4 + 3]!
      );
      out[off++] = Math.round(clamp((qx + 1) * 127.5, 0, 255));
      out[off++] = Math.round(clamp((qy + 1) * 127.5, 0, 255));
      out[off++] = Math.round(clamp((qz + 1) * 127.5, 0, 255));
    }
  } else {
    for (let i = 0; i < count; i++) {
      const q = normalizeQuat(
        cloud.rotations[i * 4]!, cloud.rotations[i * 4 + 1]!, cloud.rotations[i * 4 + 2]!, cloud.rotations[i * 4 + 3]!
      );
      let largest = 0;
      for (let k = 1; k < 4; k++) if (Math.abs(q[k]!) > Math.abs(q[largest]!)) largest = k;
      const signFlip = q[largest]! < 0 ? -1 : 1;
      let packed = (largest << 30) >>> 0;
      let shift = 0;
      for (let k = 0; k < 4; k++) {
        if (k === largest) continue;
        const val = q[k]! * signFlip;
        const neg = val < 0 ? 0x200 : 0;
        const mag = Math.round(clamp(Math.abs(val) / INV_SQRT2, 0, 1) * 511) & 0x1ff;
        packed = (packed | ((neg | mag) << shift)) >>> 0;
        shift += 10;
      }
      dv.setUint32(off, packed, true);
      off += 4;
    }
  }
  for (let i = 0; i < shPerSplat * 3 * count; i++) {
    out[off++] = Math.round(clamp(cloud.shCoeffs[i]! * 128 + 128, 0, 255));
  }
  return options.gzip ? wrapGzipStored(out) : out;
}

function expandMorton10(v: number): number {
  let x = clamp(Math.floor(v), 0, 1023) >>> 0;
  x = (x | (x << 16)) & 0x030000ff;
  x = (x | (x << 8)) & 0x0300f00f;
  x = (x | (x << 4)) & 0x030c30c3;
  x = (x | (x << 2)) & 0x09249249;
  return x >>> 0;
}

function parseRadOrRdxBuffer(bytes: Uint8Array, kind: "rad" | "rdx", maxSplats: number): GaussianSplatPackedCloud {
  const expectedMagic = kind === "rad" ? RAD_MAGIC : RDX_MAGIC;
  const headerSize = kind === "rad" ? 40 : 44;
  if (bytes.length < headerSize) throw new RangeError(`Truncated ${kind.toUpperCase()} header.`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== expectedMagic) throw new RangeError(`Invalid ${kind.toUpperCase()} magic.`);
  const version = dv.getUint16(4, true);
  if (version !== 1) throw new RangeError(`Unsupported ${kind.toUpperCase()} version ${version}.`);
  const count = assertPositiveInt(dv.getUint32(8, true), `${kind.toUpperCase()} count`, maxSplats);
  const shDegreeRaw = bytes[12]!;
  if (shDegreeRaw > 3) throw new RangeError(`Unsupported ${kind.toUpperCase()} shDegree ${shDegreeRaw}.`);
  const shDegree = shDegreeRaw as 0 | 1 | 2 | 3;
  const shPerSplat = SH_HIGHER_COEFFS[shDegree];
  const perSplatBytes = (3 + 3 + 4 + 1 + 3 + shPerSplat * 3) * 4 + (kind === "rdx" ? 4 : 0);
  if (bytes.length < headerSize + count * perSplatBytes) {
    throw new RangeError(`Truncated ${kind.toUpperCase()} body.`);
  }

  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const opacities = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const shCoeffs = new Float32Array(count * shPerSplat * 3);

  let off = headerSize;
  const readF32 = (): number => { const v = dv.getFloat32(off, true); off += 4; return v; };
  for (let i = 0; i < count; i++) {
    if (kind === "rdx") off += 4; // skip Morton spatial code u32
    positions[i * 3] = readF32(); positions[i * 3 + 1] = readF32(); positions[i * 3 + 2] = readF32();
    scales[i * 3] = Math.max(1e-8, readF32()); scales[i * 3 + 1] = Math.max(1e-8, readF32()); scales[i * 3 + 2] = Math.max(1e-8, readF32());
    const [qx, qy, qz, qw] = normalizeQuat(readF32(), readF32(), readF32(), readF32());
    rotations[i * 4] = qx; rotations[i * 4 + 1] = qy; rotations[i * 4 + 2] = qz; rotations[i * 4 + 3] = qw;
    opacities[i] = clamp(readF32(), 0, 1);
    colors[i * 3] = clamp(readF32(), 0, 1); colors[i * 3 + 1] = clamp(readF32(), 0, 1); colors[i * 3 + 2] = clamp(readF32(), 0, 1);
    for (let k = 0; k < shPerSplat * 3; k++) shCoeffs[i * shPerSplat * 3 + k] = readF32();
  }
  return {
    count, format: kind, positions, scales, rotations, opacities, colors,
    shDegree, shCoeffs, bounds: computeCloudBounds(positions, count)
  };
}

function encodeRadOrRdxBuffer(cloud: GaussianSplatPackedCloud, kind: "rad" | "rdx", lodLevels = 1): Uint8Array {
  const count = assertPositiveInt(cloud.count, "cloud.count");
  const shPerSplat = SH_HIGHER_COEFFS[cloud.shDegree];
  const headerSize = kind === "rad" ? 40 : 44;
  const perSplatBytes = (14 + shPerSplat * 3) * 4 + (kind === "rdx" ? 4 : 0);
  const out = new Uint8Array(headerSize + count * perSplatBytes);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  dv.setUint32(0, kind === "rad" ? RAD_MAGIC : RDX_MAGIC, true);
  dv.setUint16(4, 1, true);
  dv.setUint16(6, kind === "rdx" ? clamp(Math.floor(lodLevels), 1, 16) : 0, true);
  dv.setUint32(8, count, true);
  out[12] = cloud.shDegree;
  const b = cloud.bounds;
  dv.setFloat32(16, b.min[0], true); dv.setFloat32(20, b.min[1], true); dv.setFloat32(24, b.min[2], true);
  dv.setFloat32(28, b.max[0], true); dv.setFloat32(32, b.max[1], true); dv.setFloat32(36, b.max[2], true);
  if (kind === "rdx") dv.setUint32(40, count, true);

  const extX = Math.max(1e-6, b.max[0] - b.min[0]);
  const extY = Math.max(1e-6, b.max[1] - b.min[1]);
  const extZ = Math.max(1e-6, b.max[2] - b.min[2]);
  let off = headerSize;
  const writeF32 = (v: number): void => { dv.setFloat32(off, v, true); off += 4; };
  for (let i = 0; i < count; i++) {
    const px = cloud.positions[i * 3]!, py = cloud.positions[i * 3 + 1]!, pz = cloud.positions[i * 3 + 2]!;
    if (kind === "rdx") {
      const mx = expandMorton10(((px - b.min[0]) / extX) * 1023);
      const my = expandMorton10(((py - b.min[1]) / extY) * 1023);
      const mz = expandMorton10(((pz - b.min[2]) / extZ) * 1023);
      dv.setUint32(off, (mx | (my << 1) | (mz << 2)) >>> 0, true);
      off += 4;
    }
    writeF32(px); writeF32(py); writeF32(pz);
    writeF32(cloud.scales[i * 3]!); writeF32(cloud.scales[i * 3 + 1]!); writeF32(cloud.scales[i * 3 + 2]!);
    writeF32(cloud.rotations[i * 4]!); writeF32(cloud.rotations[i * 4 + 1]!);
    writeF32(cloud.rotations[i * 4 + 2]!); writeF32(cloud.rotations[i * 4 + 3]!);
    writeF32(cloud.opacities[i]!);
    writeF32(cloud.colors[i * 3]!); writeF32(cloud.colors[i * 3 + 1]!); writeF32(cloud.colors[i * 3 + 2]!);
    for (let k = 0; k < shPerSplat * 3; k++) writeF32(cloud.shCoeffs[i * shPerSplat * 3 + k]!);
  }
  return out;
}

export function encodeSplatRadBuffer(cloud: GaussianSplatPackedCloud): Uint8Array {
  return encodeRadOrRdxBuffer(cloud, "rad");
}

export function encodeSplatRdxBuffer(cloud: GaussianSplatPackedCloud, options: EncodeRdxOptions = {}): Uint8Array {
  const lodLevels = options.lodLevels ?? 1;
  if (!Number.isInteger(lodLevels) || lodLevels < 1 || lodLevels > 16) {
    throw new RangeError(`RDX lodLevels must be an integer in [1, 16], received ${String(lodLevels)}.`);
  }
  return encodeRadOrRdxBuffer(cloud, "rdx", lodLevels);
}

/** Parse `.ply`, `.spz`, `.rad`, or `.rdx` Gaussian splat buffer into tightly packed Float32Arrays. */
export function parseGaussianSplatBuffer(
  input: ArrayBuffer | Uint8Array,
  options: ParseGaussianSplatOptions = {}
): GaussianSplatPackedCloud {
  const bytes = toBytes(input);
  const maxSplats = assertPositiveInt(options.maxSplats ?? 4_000_000, "maxSplats");
  const format = detectSplatFormat(bytes, options.format ?? "auto");
  switch (format) {
    case "ply": return parsePlyBuffer(bytes, maxSplats);
    case "spz": return parseSpzBuffer(bytes, maxSplats, options.inflateGzip);
    case "rad": return parseRadOrRdxBuffer(bytes, "rad", maxSplats);
    case "rdx": return parseRadOrRdxBuffer(bytes, "rdx", maxSplats);
  }
}

/* ========================================================================= */
/* Single-Draw GPU Radix Sort WGSL & Deterministic CPU/WebGL2 Depth Sorter   */
/* ========================================================================= */

/** Order-preserving IEEE-754 float32 to uint32 radix key (optionally inverted for back-to-front). */
export function encodeSortableDepthKey(depth: number, backToFront = true): number {
  FLOAT_SCRATCH[0] = depth;
  const bits = UINT_SCRATCH[0]!;
  const ordered = ((bits & 0x80000000) !== 0 ? ~bits : bits ^ 0x80000000) >>> 0;
  return (backToFront ? ~ordered : ordered) >>> 0;
}

/** Reusable zero-allocation typed-array workspace for per-frame WebGL2/CPU depth radix sorting. */
export class SplatSortScratch {
  keys = new Uint32Array(0);
  nextKeys = new Uint32Array(0);
  indices = new Uint32Array(0);
  nextIndices = new Uint32Array(0);
  depths = new Float32Array(0);
  readonly counts = new Uint32Array(256);

  ensure(capacity: number): void {
    if (this.keys.length >= capacity) return;
    this.keys = new Uint32Array(capacity);
    this.nextKeys = new Uint32Array(capacity);
    this.indices = new Uint32Array(capacity);
    this.nextIndices = new Uint32Array(capacity);
    this.depths = new Float32Array(capacity);
  }
}

/**
 * Deterministic 4-pass 8-bit LSD radix depth sorter (back-to-front monotonic depth).
 * When `stereoXr: true`, computes one cyclopean midpoint view plane so both eyes share a single sort.
 */
export function sortSplatsByCameraDepth(
  cloud: Pick<GaussianSplatPackedCloud, "count" | "positions">,
  viewMatrix: ArrayLike<number>,
  options: SplatDepthSortOptions = {}
): SplatDepthSortResult {
  assertMatrix16(viewMatrix, "viewMatrix");
  const nearPlane = options.nearPlane ?? 0.01;
  const farPlane = options.farPlane ?? 1e6;
  if (!Number.isFinite(nearPlane) || nearPlane <= 0) throw new RangeError("nearPlane must be positive finite.");
  if (!Number.isFinite(farPlane) || farPlane <= nearPlane) throw new RangeError("farPlane must exceed nearPlane.");
  if (options.modelMatrix) assertMatrix16(options.modelMatrix, "modelMatrix");
  if (options.rightViewMatrix) assertMatrix16(options.rightViewMatrix, "rightViewMatrix");

  const stereoXr = options.stereoXr === true;
  // Combine row 2 of viewMatrix (camera-space Z axis) with optional rightViewMatrix midpoint & modelMatrix.
  let vz0 = viewMatrix[2]!, vz1 = viewMatrix[6]!, vz2 = viewMatrix[10]!, vz3 = viewMatrix[14]!;
  if (stereoXr && options.rightViewMatrix) {
    vz0 = 0.5 * (vz0 + options.rightViewMatrix[2]!);
    vz1 = 0.5 * (vz1 + options.rightViewMatrix[6]!);
    vz2 = 0.5 * (vz2 + options.rightViewMatrix[10]!);
    vz3 = 0.5 * (vz3 + options.rightViewMatrix[14]!);
  }
  let m0 = vz0, m1 = vz1, m2 = vz2, m3 = vz3;
  if (options.modelMatrix) {
    const M = options.modelMatrix;
    m0 = vz0 * M[0]! + vz1 * M[1]! + vz2 * M[2]! + vz3 * M[3]!;
    m1 = vz0 * M[4]! + vz1 * M[5]! + vz2 * M[6]! + vz3 * M[7]!;
    m2 = vz0 * M[8]! + vz1 * M[9]! + vz2 * M[10]! + vz3 * M[11]!;
    m3 = vz0 * M[12]! + vz1 * M[13]! + vz2 * M[14]! + vz3 * M[15]!;
  }

  const n = cloud.count;
  const scratch = options.scratch ?? new SplatSortScratch();
  scratch.ensure(n);
  const { depths, counts } = scratch;
  let keys = scratch.keys, nextKeys = scratch.nextKeys;
  let indices = scratch.indices, nextIndices = scratch.nextIndices;

  let visible = 0;
  const pos = cloud.positions;
  for (let i = 0; i < n; i++) {
    const viewZ = m0 * pos[i * 3]! + m1 * pos[i * 3 + 1]! + m2 * pos[i * 3 + 2]! + m3;
    const depth = -viewZ;
    depths[i] = depth;
    if (depth >= nearPlane && depth <= farPlane) {
      keys[visible] = encodeSortableDepthKey(depth, true);
      indices[visible] = i;
      visible++;
    }
  }

  for (let shift = 0; shift < 32; shift += 8) {
    counts.fill(0);
    for (let i = 0; i < visible; i++) counts[(keys[i]! >>> shift) & 0xff]!++;
    let offset = 0;
    for (let b = 0; b < 256; b++) { const c = counts[b]!; counts[b] = offset; offset += c; }
    for (let i = 0; i < visible; i++) {
      const k = keys[i]!;
      const dst = counts[(k >>> shift) & 0xff]!++;
      nextKeys[dst] = k;
      nextIndices[dst] = indices[i]!;
    }
    [keys, nextKeys] = [nextKeys, keys];
    [indices, nextIndices] = [nextIndices, indices];
  }

  return {
    order: indices.slice(0, visible),
    depths: depths.slice(0, n),
    visibleCount: visible,
    stereoSingleSort: stereoXr
  };
}

/** Single-draw indirect 100% on-GPU 8-bit LSD radix sort compute module (WebGPU WGSL). */
export const GAUSSIAN_RADIX_SORT_WGSL = /* wgsl */ `
struct SplatSortUniforms {
  viewLeft: mat4x4<f32>,
  viewRight: mat4x4<f32>,
  modelMatrix: mat4x4<f32>,
  splatCount: u32,
  radixShift: u32,
  stereoXr: u32,
  workgroupCount: u32,
  nearPlane: f32,
  farPlane: f32,
  _pad0: u32,
  _pad1: u32,
};

struct DrawIndirectArgs {
  vertexCount: u32,
  instanceCount: atomic<u32>,
  firstVertex: u32,
  firstInstance: u32,
};

@group(0) @binding(0) var<uniform> uSort: SplatSortUniforms;
@group(0) @binding(1) var<storage, read> splatPositions: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> keysIn: array<u32>;
@group(0) @binding(3) var<storage, read_write> indicesIn: array<u32>;
@group(0) @binding(4) var<storage, read_write> keysOut: array<u32>;
@group(0) @binding(5) var<storage, read_write> indicesOut: array<u32>;
@group(0) @binding(6) var<storage, read_write> blockHistograms: array<u32>;
@group(0) @binding(7) var<storage, read_write> indirectDraw: DrawIndirectArgs;

var<workgroup> localHist: array<atomic<u32>, 256>;
var<workgroup> localPrefix: array<u32, 256>;

fn floatToBackToFrontKey(depth: f32) -> u32 {
  let bits = bitcast<u32>(depth);
  let mask = select(0x80000000u, 0xffffffffu, (bits & 0x80000000u) != 0u);
  return ~(bits ^ mask);
}

@compute @workgroup_size(256)
fn compute_depth_keys(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= uSort.splatCount) { return; }
  let worldPos = uSort.modelMatrix * vec4<f32>(splatPositions[i].xyz, 1.0);
  var viewPos = uSort.viewLeft * worldPos;
  if (uSort.stereoXr != 0u) {
    let viewPosR = uSort.viewRight * worldPos;
    viewPos = 0.5 * (viewPos + viewPosR);
  }
  let depth = -viewPos.z;
  if (depth >= uSort.nearPlane && depth <= uSort.farPlane) {
    let slot = atomicAdd(&indirectDraw.instanceCount, 1u);
    keysIn[slot] = floatToBackToFrontKey(depth);
    indicesIn[slot] = i;
  }
}

@compute @workgroup_size(256)
fn radix_histogram(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wid: vec3<u32>
) {
  atomicStore(&localHist[lid.x], 0u);
  workgroupBarrier();
  let visible = atomicLoad(&indirectDraw.instanceCount);
  if (gid.x < visible) {
    let bucket = (keysIn[gid.x] >> uSort.radixShift) & 0xffu;
    atomicAdd(&localHist[bucket], 1u);
  }
  workgroupBarrier();
  blockHistograms[lid.x * uSort.workgroupCount + wid.x] = atomicLoad(&localHist[lid.x]);
}

@compute @workgroup_size(256)
fn radix_prefix_sum(@builtin(local_invocation_id) lid: vec3<u32>) {
  var running = 0u;
  let totalBins = 256u * uSort.workgroupCount;
  if (lid.x == 0u) {
    for (var b = 0u; b < totalBins; b = b + 1u) {
      let c = blockHistograms[b];
      blockHistograms[b] = running;
      running = running + c;
    }
  }
}

@compute @workgroup_size(256)
fn radix_scatter(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
  @builtin(workgroup_id) wid: vec3<u32>
) {
  localPrefix[lid.x] = blockHistograms[lid.x * uSort.workgroupCount + wid.x];
  atomicStore(&localHist[lid.x], 0u);
  workgroupBarrier();
  let visible = atomicLoad(&indirectDraw.instanceCount);
  if (gid.x < visible) {
    let key = keysIn[gid.x];
    let idx = indicesIn[gid.x];
    let bucket = (key >> uSort.radixShift) & 0xffu;
    let rank = atomicAdd(&localHist[bucket], 1u);
    let dst = localPrefix[bucket] + rank;
    keysOut[dst] = key;
    indicesOut[dst] = idx;
  }
}
`;

/* ========================================================================= */
/* Covariance Projection ("ewa", "3dgut", "htgs") & Dual WGSL/GLSL Shaders   */
/* ========================================================================= */

function quatToRotationMatrix3(qx: number, qy: number, qz: number, qw: number): readonly [number, number, number, number, number, number, number, number, number] {
  const xx = qx * qx, yy = qy * qy, zz = qz * qz;
  const xy = qx * qy, xz = qx * qz, yz = qy * qz;
  const wx = qw * qx, wy = qw * qy, wz = qw * qz;
  return [
    1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy),
    2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx),
    2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy)
  ];
}

function projectPointClip(p: readonly [number, number, number], V: ArrayLike<number>, P: ArrayLike<number>): readonly [number, number, number, number] {
  const vx = V[0]! * p[0] + V[4]! * p[1] + V[8]! * p[2] + V[12]!;
  const vy = V[1]! * p[0] + V[5]! * p[1] + V[9]! * p[2] + V[13]!;
  const vz = V[2]! * p[0] + V[6]! * p[1] + V[10]! * p[2] + V[14]!;
  const cx = P[0]! * vx + P[4]! * vy + P[8]! * vz + P[12]!;
  const cy = P[1]! * vx + P[5]! * vy + P[9]! * vz + P[13]!;
  const cz = P[2]! * vx + P[6]! * vy + P[10]! * vz + P[14]!;
  const cw = P[3]! * vx + P[7]! * vy + P[11]! * vz + P[15]!;
  return [cx, cy, cz, cw];
}

/**
 * Project a 3D Gaussian into screen space using `"ewa"` (Zwicker Jacobian),
 * `"3dgut"` (7-sigma-point Unscented Transform), or `"htgs"` (Half-Space Tightly-Bounded ellipsoid).
 */
export function projectSplatCovariance2D(
  position: readonly [number, number, number],
  scale: readonly [number, number, number],
  rotation: readonly [number, number, number, number],
  viewMatrix: ArrayLike<number>,
  projectionMatrix: ArrayLike<number>,
  viewport: readonly [number, number],
  mode: SplatProjectionMode = "ewa",
  sigmaCutoff = 3.0
): ProjectedSplat2D {
  validateSplatProjectionMode(mode);
  assertMatrix16(viewMatrix, "viewMatrix");
  assertMatrix16(projectionMatrix, "projectionMatrix");
  const [vw, vh] = viewport;
  if (!Number.isFinite(vw) || vw <= 0 || !Number.isFinite(vh) || vh <= 0) {
    throw new RangeError("viewport dimensions must be positive finite numbers.");
  }
  const [qx, qy, qz, qw] = normalizeQuat(rotation[0], rotation[1], rotation[2], rotation[3]);
  const R = quatToRotationMatrix3(qx, qy, qz, qw);
  const sx = Math.max(1e-6, scale[0]), sy = Math.max(1e-6, scale[1]), sz = Math.max(1e-6, scale[2]);

  const vx = viewMatrix[0]! * position[0] + viewMatrix[4]! * position[1] + viewMatrix[8]! * position[2] + viewMatrix[12]!;
  const vy = viewMatrix[1]! * position[0] + viewMatrix[5]! * position[1] + viewMatrix[9]! * position[2] + viewMatrix[13]!;
  const vz = viewMatrix[2]! * position[0] + viewMatrix[6]! * position[1] + viewMatrix[10]! * position[2] + viewMatrix[14]!;
  const depth = -vz;
  const clip = projectPointClip(position, viewMatrix, projectionMatrix);
  if (depth <= 1e-4 || clip[3] <= 1e-6) {
    return {
      visible: false, ndcX: 0, ndcY: 0, depth, cov2d: [0, 0, 0], conic: [0, 0, 0],
      majorAxisPx: [0, 0], minorAxisPx: [0, 0], radiusPx: 0, depthPlaneGradient: [0, 0]
    };
  }
  const ndcX = clip[0] / clip[3], ndcY = clip[1] / clip[3];
  const fx = projectionMatrix[0]! * 0.5 * vw;
  const fy = projectionMatrix[5]! * 0.5 * vh;

  // World-space scaled basis axes M_k = R[:,k] * s_k (k = 0,1,2)
  const axes: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]] = [
    [R[0] * sx, R[3] * sx, R[6] * sx],
    [R[1] * sy, R[4] * sy, R[7] * sy],
    [R[2] * sz, R[5] * sz, R[8] * sz]
  ];

  let cxx = 0, cxy = 0, cyy = 0;
  let gradX = 0, gradY = 0;

  if (mode === "3dgut") {
    // 7-point Unscented Transform (alpha = 1, kappa = 0 -> lambda = 0, sqrt(3) spread)
    const spread = Math.sqrt(3);
    const pts: Array<readonly [number, number]> = [];
    const w0 = 1 / 4;
    const wi = 1 / 8;
    const meanPxX = (ndcX * 0.5 + 0.5) * vw, meanPxY = (ndcY * 0.5 + 0.5) * vh;
    let muX = w0 * meanPxX, muY = w0 * meanPxY;
    pts.push([meanPxX, meanPxY]);
    for (let k = 0; k < 3; k++) {
      const a = axes[k]!;
      for (const sgn of [-1, 1] as const) {
        const sp: [number, number, number] = [
          position[0] + sgn * spread * a[0],
          position[1] + sgn * spread * a[1],
          position[2] + sgn * spread * a[2]
        ];
        const c = projectPointClip(sp, viewMatrix, projectionMatrix);
        const invW = 1 / Math.max(1e-4, c[3]);
        const px = (c[0] * invW * 0.5 + 0.5) * vw;
        const py = (c[1] * invW * 0.5 + 0.5) * vh;
        pts.push([px, py]);
        muX += wi * px; muY += wi * py;
      }
    }
    for (let i = 0; i < pts.length; i++) {
      const w = i === 0 ? w0 : wi;
      const dx = pts[i]![0] - muX, dy = pts[i]![1] - muY;
      cxx += w * dx * dx; cxy += w * dx * dy; cyy += w * dy * dy;
    }
  } else {
    // View-space scaled basis axes V * M_k
    const vAxes = axes.map((a) => [
      viewMatrix[0]! * a[0] + viewMatrix[4]! * a[1] + viewMatrix[8]! * a[2],
      viewMatrix[1]! * a[0] + viewMatrix[5]! * a[1] + viewMatrix[9]! * a[2],
      viewMatrix[2]! * a[0] + viewMatrix[6]! * a[1] + viewMatrix[10]! * a[2]
    ] as const);
    // View-space 3D covariance SigmaV = sum_k vAxis_k * vAxis_k^T
    let s00 = 0, s01 = 0, s02 = 0, s11 = 0, s12 = 0, s22 = 0;
    for (const v of vAxes) {
      s00 += v[0] * v[0]; s01 += v[0] * v[1]; s02 += v[0] * v[2];
      s11 += v[1] * v[1]; s12 += v[1] * v[2]; s22 += v[2] * v[2];
    }
    const invZ = 1 / Math.max(1e-4, depth);
    const invZ2 = invZ * invZ;
    // Perspective EWA Jacobian J (2x3)
    const j00 = fx * invZ, j02 = fx * vx * invZ2;
    const j11 = fy * invZ, j12 = fy * vy * invZ2;
    const t00 = j00 * s00 + j02 * s02, t01 = j00 * s01 + j02 * s12, t02 = j00 * s02 + j02 * s22;
    const t10 = j11 * s01 + j12 * s02, t11 = j11 * s11 + j12 * s12, t12 = j11 * s12 + j12 * s22;
    cxx = t00 * j00 + t02 * j02;
    cxy = t01 * j11 + t02 * j12;
    cyy = t11 * j11 + t12 * j12;

    if (mode === "htgs") {
      // HTGS tight bounding correction + exact ray-ellipsoid max-response depth gradient dz/dx, dz/dy
      const detS = Math.max(1e-12, s00 * s11 - s01 * s01);
      const dzDvx = (s11 * s02 - s01 * s12) / detS;
      const dzDvy = (s00 * s12 - s01 * s02) / detS;
      gradX = -(dzDvx * depth) / Math.max(1e-4, fx);
      gradY = -(dzDvy * depth) / Math.max(1e-4, fy);
      // Perspective-accurate half-space tightness factor (shrinks off-axis over-dilation)
      const cosTheta = depth / Math.hypot(vx, vy, depth);
      const tighten = 0.85 + 0.15 * cosTheta;
      cxx *= tighten; cxy *= tighten; cyy *= tighten;
    }
  }

  // Low-pass anti-aliasing filter (0.3 px^2) guarantees positive-definite covariance
  cxx += 0.3; cyy += 0.3;
  const det = Math.max(1e-8, cxx * cyy - cxy * cxy);
  const mid = 0.5 * (cxx + cyy);
  const disc = Math.sqrt(Math.max(0, 0.25 * (cxx - cyy) * (cxx - cyy) + cxy * cxy));
  const lam1 = Math.max(0.1, mid + disc);
  const lam2 = Math.max(0.1, mid - disc);
  const r1 = sigmaCutoff * Math.sqrt(lam1);
  const r2 = sigmaCutoff * Math.sqrt(lam2);
  let ex = cxy, ey = lam1 - cxx;
  const el = Math.hypot(ex, ey);
  if (el > 1e-8) { ex /= el; ey /= el; } else { ex = 1; ey = 0; }

  return {
    visible: true,
    ndcX, ndcY, depth,
    cov2d: [cxx, cxy, cyy],
    conic: [cyy / det, -cxy / det, cxx / det],
    majorAxisPx: [ex * r1, ey * r1],
    minorAxisPx: [-ey * r2, ex * r2],
    radiusPx: Math.ceil(r1),
    depthPlaneGradient: [gradX, gradY]
  };
}

export const GAUSSIAN_SPLAT_VERTEX_WGSL = /* wgsl */ `
struct SplatUniforms {
  viewMatrix: mat4x4<f32>,
  projMatrix: mat4x4<f32>,
  modelMatrix: mat4x4<f32>,
  viewport: vec4<f32>,        // width, height, near, far
  params: vec4<f32>,          // sigmaCutoff, opacityCutoff, maxRadiusPx, stereoEyeOffset
  flags: vec4<u32>,           // projectionMode (0=ewa,1=3dgut,2=htgs), depthComposite, stereoXr, reserved
};

struct SplatRecord {
  positionOpacity: vec4<f32>, // xyz, opacity
  scalePad: vec4<f32>,        // sx, sy, sz, 0
  rotation: vec4<f32>,        // qx, qy, qz, qw
  colorSh: vec4<f32>,         // r, g, b, sh0
};

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) localOffset: vec2<f32>,
  @location(2) viewDepth: f32,
  @location(3) depthGrad: vec2<f32>,
};

@group(0) @binding(0) var<uniform> uSplat: SplatUniforms;
@group(0) @binding(1) var<storage, read> splats: array<SplatRecord>;
@group(0) @binding(2) var<storage, read> sortedIndices: array<u32>;

fn quatMat3(q: vec4<f32>) -> mat3x3<f32> {
  let nq = normalize(q);
  let x = nq.x; let y = nq.y; let z = nq.z; let w = nq.w;
  return mat3x3<f32>(
    vec3<f32>(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y)),
    vec3<f32>(2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x)),
    vec3<f32>(2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y))
  );
}

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VertexOut {
  var out: VertexOut;
  let corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0)
  );
  let quad = corners[vid % 6u];
  let idx = sortedIndices[iid];
  let rec = splats[idx];
  let worldPos = (uSplat.modelMatrix * vec4<f32>(rec.positionOpacity.xyz, 1.0)).xyz;
  var viewPos = (uSplat.viewMatrix * vec4<f32>(worldPos, 1.0)).xyz;
  if (uSplat.flags.z != 0u) { viewPos.x = viewPos.x + uSplat.params.w; }
  let depth = -viewPos.z;
  if (depth <= uSplat.viewport.z || rec.positionOpacity.w <= uSplat.params.y) {
    out.position = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    return out;
  }

  let clip = uSplat.projMatrix * vec4<f32>(viewPos, 1.0);
  let ndc = clip.xyz / clip.w;
  let fx = uSplat.projMatrix[0][0] * 0.5 * uSplat.viewport.x;
  let fy = uSplat.projMatrix[1][1] * 0.5 * uSplat.viewport.y;
  let rotM = quatMat3(rec.rotation);
  let viewRot = mat3x3<f32>(uSplat.viewMatrix[0].xyz, uSplat.viewMatrix[1].xyz, uSplat.viewMatrix[2].xyz);
  let modelRot = mat3x3<f32>(uSplat.modelMatrix[0].xyz, uSplat.modelMatrix[1].xyz, uSplat.modelMatrix[2].xyz);
  let M = viewRot * modelRot * rotM * mat3x3<f32>(
    vec3<f32>(rec.scalePad.x, 0.0, 0.0),
    vec3<f32>(0.0, rec.scalePad.y, 0.0),
    vec3<f32>(0.0, 0.0, rec.scalePad.z)
  );
  let sigmaV = M * transpose(M);

  var cxx = 0.3; var cxy = 0.0; var cyy = 0.3;
  var dGrad = vec2<f32>(0.0, 0.0);

  if (uSplat.flags.x == 1u) {
    // 3DGUT: 7-point Unscented Transform sigma-point projection
    let spread = 1.7320508;
    let centerPx = (ndc.xy * 0.5 + 0.5) * uSplat.viewport.xy;
    var mu = 0.25 * centerPx;
    var pts: array<vec2<f32>, 7>;
    pts[0] = centerPx;
    for (var k = 0u; k < 3u; k = k + 1u) {
      let col = M[k] * spread;
      let cp = uSplat.projMatrix * vec4<f32>(viewPos + col, 1.0);
      let cm = uSplat.projMatrix * vec4<f32>(viewPos - col, 1.0);
      let pp = (cp.xy / max(1e-4, cp.w) * 0.5 + 0.5) * uSplat.viewport.xy;
      let pm = (cm.xy / max(1e-4, cm.w) * 0.5 + 0.5) * uSplat.viewport.xy;
      pts[1u + k * 2u] = pp; pts[2u + k * 2u] = pm;
      mu = mu + 0.125 * (pp + pm);
    }
    for (var i = 0u; i < 7u; i = i + 1u) {
      let w = select(0.125, 0.25, i == 0u);
      let d = pts[i] - mu;
      cxx = cxx + w * d.x * d.x; cxy = cxy + w * d.x * d.y; cyy = cyy + w * d.y * d.y;
    }
  } else {
    let invZ = 1.0 / max(1e-4, depth);
    let invZ2 = invZ * invZ;
    let j0 = vec3<f32>(fx * invZ, 0.0, fx * viewPos.x * invZ2);
    let j1 = vec3<f32>(0.0, fy * invZ, fy * viewPos.y * invZ2);
    cxx = cxx + dot(j0, sigmaV * j0);
    cxy = cxy + dot(j0, sigmaV * j1);
    cyy = cyy + dot(j1, sigmaV * j1);
    if (uSplat.flags.x == 2u) {
      // HTGS: tight half-space correction + tangent depth-plane gradient
      let detS = max(1e-8, sigmaV[0][0] * sigmaV[1][1] - sigmaV[0][1] * sigmaV[0][1]);
      let dzx = (sigmaV[1][1] * sigmaV[0][2] - sigmaV[0][1] * sigmaV[1][2]) / detS;
      let dzy = (sigmaV[0][0] * sigmaV[1][2] - sigmaV[0][1] * sigmaV[0][2]) / detS;
      dGrad = vec2<f32>(-dzx * depth / max(1e-4, fx), -dzy * depth / max(1e-4, fy));
      let tighten = 0.85 + 0.15 * (depth / length(viewPos));
      cxx = cxx * tighten; cxy = cxy * tighten; cyy = cyy * tighten;
    }
  }

  let mid = 0.5 * (cxx + cyy);
  let disc = sqrt(max(0.0, 0.25 * (cxx - cyy) * (cxx - cyy) + cxy * cxy));
  let lam1 = max(0.1, mid + disc);
  let lam2 = max(0.1, mid - disc);
  let r1 = min(uSplat.params.z, uSplat.params.x * sqrt(lam1));
  let r2 = min(uSplat.params.z, uSplat.params.x * sqrt(lam2));
  let rawAxis = vec2<f32>(cxy, lam1 - cxx);
  let majorDir = select(vec2<f32>(1.0, 0.0), normalize(rawAxis), length(rawAxis) > 1e-6);
  let minorDir = vec2<f32>(-majorDir.y, majorDir.x);
  let pxOffset = majorDir * (quad.x * r1) + minorDir * (quad.y * r2);
  let ndcOffset = vec2<f32>(pxOffset.x * 2.0 / uSplat.viewport.x, pxOffset.y * 2.0 / uSplat.viewport.y);

  out.position = vec4<f32>(ndc.xy + ndcOffset, ndc.z, 1.0);
  out.color = vec4<f32>(rec.colorSh.rgb, rec.positionOpacity.w);
  out.localOffset = quad * uSplat.params.x;
  out.viewDepth = depth + dot(dGrad, pxOffset);
  out.depthGrad = dGrad;
  return out;
}
`;

export const GAUSSIAN_SPLAT_FRAGMENT_WGSL = /* wgsl */ `
struct SplatUniforms {
  viewMatrix: mat4x4<f32>,
  projMatrix: mat4x4<f32>,
  modelMatrix: mat4x4<f32>,
  viewport: vec4<f32>,
  params: vec4<f32>,
  flags: vec4<u32>,
};

struct FragIn {
  @builtin(position) fragCoord: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) localOffset: vec2<f32>,
  @location(2) viewDepth: f32,
  @location(3) depthGrad: vec2<f32>,
};

@group(0) @binding(0) var<uniform> uSplat: SplatUniforms;
@group(0) @binding(3) var sceneDepthTex: texture_depth_2d;

fn linearizeDepth(z: f32, nearP: f32, farP: f32) -> f32 {
  return (nearP * farP) / max(1e-6, farP - z * (farP - nearP));
}

@fragment
fn fs_main(inp: FragIn) -> @location(0) vec4<f32> {
  let r2 = dot(inp.localOffset, inp.localOffset);
  if (r2 > uSplat.params.x * uSplat.params.x) { discard; }
  let weight = exp(-0.5 * r2);
  var alpha = min(0.99, inp.color.a * weight);
  if (alpha < uSplat.params.y) { discard; }

  if (uSplat.flags.y != 0u) {
    let coord = vec2<i32>(inp.fragCoord.xy);
    let sceneZ = textureLoad(sceneDepthTex, coord, 0);
    let sceneLinear = linearizeDepth(sceneZ, uSplat.viewport.z, uSplat.viewport.w);
    if (inp.viewDepth > sceneLinear) { discard; }
    let softBand = clamp((sceneLinear - inp.viewDepth) * 40.0, 0.0, 1.0);
    alpha = alpha * softBand;
  }
  return vec4<f32>(inp.color.rgb * alpha, alpha);
}
`;

export const GAUSSIAN_SPLAT_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuadCorner;
layout(location = 1) in vec4 aSplatPosOpacity;
layout(location = 2) in vec3 aSplatScale;
layout(location = 3) in vec4 aSplatRotation;
layout(location = 4) in vec3 aSplatColor;

uniform mat4 uViewMatrix;
uniform mat4 uProjMatrix;
uniform mat4 uModelMatrix;
uniform vec4 uViewport;      // width, height, near, far
uniform vec4 uParams;        // sigmaCutoff, opacityCutoff, maxRadiusPx, stereoEyeOffset
uniform int uProjectionMode; // 0 = ewa, 1 = 3dgut, 2 = htgs
uniform int uStereoXr;

out vec4 vColor;
out vec2 vLocalOffset;
out float vViewDepth;

mat3 quatToMat3(vec4 q) {
  vec4 nq = normalize(q);
  float x = nq.x, y = nq.y, z = nq.z, w = nq.w;
  return mat3(
    vec3(1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y)),
    vec3(2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x)),
    vec3(2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y))
  );
}

void main() {
  vec3 worldPos = (uModelMatrix * vec4(aSplatPosOpacity.xyz, 1.0)).xyz;
  vec3 viewPos = (uViewMatrix * vec4(worldPos, 1.0)).xyz;
  if (uStereoXr != 0) { viewPos.x += uParams.w; }
  float depth = -viewPos.z;
  if (depth <= uViewport.z || aSplatPosOpacity.w <= uParams.y) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vColor = vec4(0.0);
    vLocalOffset = vec2(0.0);
    vViewDepth = depth;
    return;
  }

  vec4 clip = uProjMatrix * vec4(viewPos, 1.0);
  vec3 ndc = clip.xyz / clip.w;
  float fx = uProjMatrix[0][0] * 0.5 * uViewport.x;
  float fy = uProjMatrix[1][1] * 0.5 * uViewport.y;
  mat3 M = mat3(uViewMatrix) * mat3(uModelMatrix) * quatToMat3(aSplatRotation) * mat3(
    vec3(aSplatScale.x, 0.0, 0.0),
    vec3(0.0, aSplatScale.y, 0.0),
    vec3(0.0, 0.0, aSplatScale.z)
  );
  mat3 sigmaV = M * transpose(M);

  float cxx = 0.3, cxy = 0.0, cyy = 0.3;
  vec2 dGrad = vec2(0.0);

  if (uProjectionMode == 1) {
    float spread = 1.7320508;
    vec2 centerPx = (ndc.xy * 0.5 + 0.5) * uViewport.xy;
    vec2 pts[7];
    pts[0] = centerPx;
    vec2 mu = 0.25 * centerPx;
    for (int k = 0; k < 3; k++) {
      vec3 col = M[k] * spread;
      vec4 cp = uProjMatrix * vec4(viewPos + col, 1.0);
      vec4 cm = uProjMatrix * vec4(viewPos - col, 1.0);
      vec2 pp = (cp.xy / max(1e-4, cp.w) * 0.5 + 0.5) * uViewport.xy;
      vec2 pm = (cm.xy / max(1e-4, cm.w) * 0.5 + 0.5) * uViewport.xy;
      pts[1 + k * 2] = pp;
      pts[2 + k * 2] = pm;
      mu += 0.125 * (pp + pm);
    }
    for (int i = 0; i < 7; i++) {
      float w = (i == 0) ? 0.25 : 0.125;
      vec2 d = pts[i] - mu;
      cxx += w * d.x * d.x;
      cxy += w * d.x * d.y;
      cyy += w * d.y * d.y;
    }
  } else {
    float invZ = 1.0 / max(1e-4, depth);
    float invZ2 = invZ * invZ;
    vec3 j0 = vec3(fx * invZ, 0.0, fx * viewPos.x * invZ2);
    vec3 j1 = vec3(0.0, fy * invZ, fy * viewPos.y * invZ2);
    cxx += dot(j0, sigmaV * j0);
    cxy += dot(j0, sigmaV * j1);
    cyy += dot(j1, sigmaV * j1);
    if (uProjectionMode == 2) {
      float detS = max(1e-8, sigmaV[0][0] * sigmaV[1][1] - sigmaV[0][1] * sigmaV[0][1]);
      float dzx = (sigmaV[1][1] * sigmaV[0][2] - sigmaV[0][1] * sigmaV[1][2]) / detS;
      float dzy = (sigmaV[0][0] * sigmaV[1][2] - sigmaV[0][1] * sigmaV[0][2]) / detS;
      dGrad = vec2(-dzx * depth / max(1e-4, fx), -dzy * depth / max(1e-4, fy));
      float tighten = 0.85 + 0.15 * (depth / length(viewPos));
      cxx *= tighten; cxy *= tighten; cyy *= tighten;
    }
  }

  float mid = 0.5 * (cxx + cyy);
  float disc = sqrt(max(0.0, 0.25 * (cxx - cyy) * (cxx - cyy) + cxy * cxy));
  float lam1 = max(0.1, mid + disc);
  float lam2 = max(0.1, mid - disc);
  float r1 = min(uParams.z, uParams.x * sqrt(lam1));
  float r2 = min(uParams.z, uParams.x * sqrt(lam2));
  vec2 rawAxis = vec2(cxy, lam1 - cxx);
  vec2 majorDir = length(rawAxis) > 1e-6 ? normalize(rawAxis) : vec2(1.0, 0.0);
  vec2 minorDir = vec2(-majorDir.y, majorDir.x);
  vec2 pxOffset = majorDir * (aQuadCorner.x * r1) + minorDir * (aQuadCorner.y * r2);
  vec2 ndcOffset = vec2(pxOffset.x * 2.0 / uViewport.x, pxOffset.y * 2.0 / uViewport.y);

  gl_Position = vec4(ndc.xy + ndcOffset, ndc.z, 1.0);
  vColor = vec4(aSplatColor, aSplatPosOpacity.w);
  vLocalOffset = aQuadCorner * uParams.x;
  vViewDepth = depth + dot(dGrad, pxOffset);
}
`;

export const GAUSSIAN_SPLAT_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uSceneDepth;
uniform vec4 uViewport;      // width, height, near, far
uniform vec4 uParams;        // sigmaCutoff, opacityCutoff, maxRadiusPx, stereoEyeOffset
uniform int uDepthComposite; // 1 = hardware PBR depth composite enabled

in vec4 vColor;
in vec2 vLocalOffset;
in float vViewDepth;

out vec4 fragColor;

float linearizeDepth(float depthNdc, float nearP, float farP) {
  float z = depthNdc * 2.0 - 1.0;
  return (2.0 * nearP * farP) / max(1e-6, farP + nearP - z * (farP - nearP));
}

void main() {
  float r2 = dot(vLocalOffset, vLocalOffset);
  if (r2 > uParams.x * uParams.x) discard;
  float weight = exp(-0.5 * r2);
  float alpha = min(0.99, vColor.a * weight);
  if (alpha < uParams.y) discard;

  if (uDepthComposite != 0) {
    vec2 uv = gl_FragCoord.xy / max(vec2(1.0), uViewport.xy);
    float sceneZ = texture(uSceneDepth, uv).r;
    float sceneLinear = linearizeDepth(sceneZ, uViewport.z, uViewport.w);
    if (vViewDepth > sceneLinear) discard;
    float softBand = clamp((sceneLinear - vViewDepth) * 40.0, 0.0, 1.0);
    alpha *= softBand;
  }
  fragColor = vec4(vColor.rgb * alpha, alpha);
}
`;

export function createGaussianSplatShaderSpec(options: GaussianSplatShaderOptions = {}): GaussianSplatShaderSpec {
  const projection = validateSplatProjectionMode(options.projection ?? "ewa");
  const gpuSort = options.gpuSort ?? true;
  const depthComposite = options.depthComposite ?? true;
  const stereoXr = options.stereoXr ?? false;
  const sigmaCutoff = options.sigmaCutoff ?? 3.0;
  const opacityCutoff = options.opacityCutoff ?? 1 / 255;
  const maxRadiusPx = options.maxRadiusPx ?? 2048;

  if (!Number.isFinite(sigmaCutoff) || sigmaCutoff <= 0 || sigmaCutoff > 5) {
    throw new RangeError(`sigmaCutoff must be in (0, 5], received ${String(sigmaCutoff)}.`);
  }
  if (!Number.isFinite(opacityCutoff) || opacityCutoff < 0 || opacityCutoff >= 1) {
    throw new RangeError(`opacityCutoff must be in [0, 1), received ${String(opacityCutoff)}.`);
  }
  if (!Number.isFinite(maxRadiusPx) || maxRadiusPx <= 0) {
    throw new RangeError(`maxRadiusPx must be positive finite, received ${String(maxRadiusPx)}.`);
  }

  const projectionModeId = projection === "ewa" ? 0 : projection === "3dgut" ? 1 : 2;
  return {
    projection,
    gpuSort,
    depthComposite,
    stereoXr,
    computeRadixSortWgsl: GAUSSIAN_RADIX_SORT_WGSL,
    wgsl: { vertex: GAUSSIAN_SPLAT_VERTEX_WGSL, fragment: GAUSSIAN_SPLAT_FRAGMENT_WGSL },
    glsl: { vertex: GAUSSIAN_SPLAT_VERTEX_GLSL, fragment: GAUSSIAN_SPLAT_FRAGMENT_GLSL },
    uniforms: {
      uProjectionMode: { type: "i32", value: projectionModeId },
      uDepthComposite: { type: "i32", value: depthComposite ? 1 : 0 },
      uStereoXr: { type: "i32", value: stereoXr ? 1 : 0 },
      uParams: { type: "vec4", value: [sigmaCutoff, opacityCutoff, maxRadiusPx, 0] },
      uViewport: { type: "vec4", value: [1280, 720, 0.05, 500] },
      uSceneDepth: { type: "texture2d" }
    }
  };
}

/** Stateful unified WebGPU + WebGL2 Gaussian Splatting engine instance with reusable sort scratch. */
export class GaussianSplatEngine {
  readonly projection: SplatProjectionMode;
  readonly gpuSort: boolean;
  readonly depthComposite: boolean;
  readonly stereoXr: boolean;
  readonly format: SplatFormat;
  readonly maxSplats: number;
  readonly shaderSpec: GaussianSplatShaderSpec;
  private cloud: GaussianSplatPackedCloud | null = null;
  private readonly sortScratch = new SplatSortScratch();

  constructor(options: GaussianSplatEngineOptions = {}) {
    this.format = validateSplatFormat(options.format ?? "auto");
    this.projection = validateSplatProjectionMode(options.projection ?? "ewa");
    this.gpuSort = options.gpuSort ?? true;
    this.depthComposite = options.depthComposite ?? true;
    this.stereoXr = options.stereoXr ?? false;
    this.maxSplats = assertPositiveInt(options.maxSplats ?? 4_000_000, "maxSplats");
    this.shaderSpec = createGaussianSplatShaderSpec({
      projection: this.projection,
      gpuSort: this.gpuSort,
      depthComposite: this.depthComposite,
      stereoXr: this.stereoXr,
      sigmaCutoff: options.sigmaCutoff,
      opacityCutoff: options.opacityCutoff,
      maxRadiusPx: options.maxRadiusPx
    });
  }

  loadBuffer(buffer: ArrayBuffer | Uint8Array, parseOptions?: ParseGaussianSplatOptions): GaussianSplatPackedCloud {
    this.cloud = parseGaussianSplatBuffer(buffer, {
      format: parseOptions?.format ?? this.format,
      maxSplats: parseOptions?.maxSplats ?? this.maxSplats,
      inflateGzip: parseOptions?.inflateGzip
    });
    return this.cloud;
  }

  setCloud(cloud: GaussianSplatPackedCloud): void {
    assertPositiveInt(cloud.count, "cloud.count", this.maxSplats);
    this.cloud = cloud;
  }

  getCloud(): GaussianSplatPackedCloud | null {
    return this.cloud;
  }

  sortByCameraDepth(viewMatrix: ArrayLike<number>, options: Omit<SplatDepthSortOptions, "scratch"> = {}): SplatDepthSortResult {
    if (!this.cloud) throw new RangeError("GaussianSplatEngine: no splat cloud loaded.");
    return sortSplatsByCameraDepth(this.cloud, viewMatrix, {
      ...options,
      stereoXr: options.stereoXr ?? this.stereoXr,
      scratch: this.sortScratch
    });
  }

  projectSplat(
    index: number,
    viewMatrix: ArrayLike<number>,
    projectionMatrix: ArrayLike<number>,
    viewport: readonly [number, number]
  ): ProjectedSplat2D {
    if (!this.cloud) throw new RangeError("GaussianSplatEngine: no splat cloud loaded.");
    if (!Number.isInteger(index) || index < 0 || index >= this.cloud.count) {
      throw new RangeError(`Splat index ${String(index)} out of range [0, ${this.cloud.count}).`);
    }
    const c = this.cloud;
    return projectSplatCovariance2D(
      [c.positions[index * 3]!, c.positions[index * 3 + 1]!, c.positions[index * 3 + 2]!],
      [c.scales[index * 3]!, c.scales[index * 3 + 1]!, c.scales[index * 3 + 2]!],
      [c.rotations[index * 4]!, c.rotations[index * 4 + 1]!, c.rotations[index * 4 + 2]!, c.rotations[index * 4 + 3]!],
      viewMatrix,
      projectionMatrix,
      viewport,
      this.projection
    );
  }
}
