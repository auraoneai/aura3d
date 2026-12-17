/**
 * Aura3D 6.4.0 — Anisotropically Filtered Neural Texture Compression (AF-NTC)
 * for 5-Channel PBR Material Packs (albedo RGB, normal XY, roughness, metalness, AO).
 *
 * Pure, zero top-level side-effect module with:
 * - Compact `.afntc` binary container (`AFNT` magic, version 1, FP16 quantized MLP weights
 *   + FP16 latent feature grid, CRC-32 + SHA-256 integrity footer).
 * - CPU encoder/decoder (`encodeAfntcBuffer`, `decodeAfntcHeader`, `decodeAfntcBuffer`,
 *   `evaluateAfntcTexel`) compressing 5-channel PBR texel packs to <= 25% of BC7 baseline
 *   with high PSNR.
 * - Native WebGPU `shader-f16` register-resident 6-tap WGSL fragment decoder
 *   (`AFNTC_DECODER_WGSL`) with up to 16x anisotropic footprint conditioning.
 * - WebGL2 GLSL ES 3.00 decoder/fallback shader (`AFNTC_DECODER_GLSL`) and automatic
 *   KTX2/WebP fallback resolver (`resolveAfntcRuntimePath`) when `shader-f16` is unavailable.
 */

export const AFNTC_MAGIC = "AFNT" as const;
export const AFNTC_VERSION = 1 as const;
export const AFNTC_HEADER_BYTES = 64 as const;
export const AFNTC_FOOTER_BYTES = 36 as const;
export const AFNTC_PBR_CHANNELS = 5 as const;
export const AFNTC_SCALAR_CHANNELS = 8 as const;
export const AFNTC_MAX_ANISO = 16 as const;
export const AFNTC_WEIGHT_TEX_WIDTH = 4 as const;
export const AFNTC_WEIGHT_TEX_HEIGHT = 25 as const;

export const AFNTC_FLAG_WRAP_REPEAT = 1 << 0;
export const AFNTC_FLAG_ANISO_CONDITIONED = 1 << 1;
export const AFNTC_FLAG_FP16_WEIGHTS = 1 << 2;
export const AFNTC_FLAG_FP16_LATENTS = 1 << 3;

export type AfntcWrapMode = "clamp" | "repeat";

export type AfntcUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4" | "texture2d";

export interface AfntcUniformSpec {
  readonly type: AfntcUniformType;
  readonly value?: number | boolean | readonly number[] | unknown;
  readonly colorSpace?: "srgb" | "linear";
}

export interface AfntcHeader {
  readonly magic: typeof AFNTC_MAGIC;
  readonly version: number;
  readonly flags: number;
  readonly wrapMode: AfntcWrapMode;
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly scalarChannels: number;
  readonly latentChannels: number;
  readonly hiddenDim: number;
  readonly inputDim: number;
  readonly maxAniso: number;
  readonly latentWidth: number;
  readonly latentHeight: number;
  readonly mlpByteOffset: number;
  readonly mlpByteLength: number;
  readonly latentByteOffset: number;
  readonly latentByteLength: number;
  readonly footerByteOffset: number;
  readonly encodedPsnrDb: number;
  readonly bc7BaselineRatio: number;
  readonly totalBytes: number;
}

export interface AfntcIntegrityResult {
  readonly valid: boolean;
  readonly crc32Valid: boolean;
  readonly sha256Valid: boolean;
  readonly expectedCrc32: number;
  readonly actualCrc32: number;
  readonly expectedSha256Hex: string;
  readonly actualSha256Hex: string;
}

export interface DecodedAfntcTexture {
  readonly header: AfntcHeader;
  /** Dequantized MLP Layer 1 weights [hiddenDim * inputDim]. */
  readonly w1: Float32Array;
  /** Dequantized MLP Layer 1 biases [hiddenDim]. */
  readonly b1: Float32Array;
  /** Dequantized MLP Layer 2 weights [scalarChannels * hiddenDim]. */
  readonly w2: Float32Array;
  /** Dequantized MLP Layer 2 biases [scalarChannels]. */
  readonly b2: Float32Array;
  /** Raw IEEE-754 binary16 MLP parameter words (w1, b1, w2, b2). */
  readonly mlpFp16: Uint16Array;
  /** Dequantized latent feature grid [latentHeight * latentWidth * latentChannels]. */
  readonly latents: Float32Array;
  /** Raw IEEE-754 binary16 latent feature grid words. */
  readonly latentsFp16: Uint16Array;
  readonly crc32: number;
  readonly sha256Hex: string;
}

export interface AfntcAnisoGradient {
  readonly dUdx: number;
  readonly dVdx: number;
  readonly dUdy: number;
  readonly dVdy: number;
}

export interface AfntcPbrSample {
  /** Linear albedo RGB in [0, 1]. */
  readonly albedo: readonly [number, number, number];
  /** Reconstructed unit tangent-space normal [nx, ny, nz]. */
  readonly normal: readonly [number, number, number];
  /** Raw decoded tangent-space normal XY in [-1, 1]. */
  readonly normalXY: readonly [number, number];
  /** Roughness in [0, 1]. */
  readonly roughness: number;
  /** Metalness in [0, 1]. */
  readonly metalness: number;
  /** Ambient occlusion in [0, 1]. */
  readonly ao: number;
  /** Effective anisotropic ratio used for 6-tap footprint conditioning [1..maxAniso]. */
  readonly effectiveAniso: number;
}

export interface AfntcEncodeInput {
  readonly width: number;
  readonly height: number;
  /** Packed linear float32 texels: width * height * 8 in order [R, G, B, Nx01, Ny01, roughness, metalness, ao]. */
  readonly data?: Float32Array;
  /** Split albedo map: RGB (3) or RGBA (4) per texel, float [0..1] or uint8 [0..255]. */
  readonly albedo?: Float32Array | Uint8Array;
  /** Split tangent-space normal map: XY (2), XYZ (3), or RGBA (4) per texel. */
  readonly normal?: Float32Array | Uint8Array;
  /** Split roughness map: 1 scalar or RGBA (reads G) per texel. */
  readonly roughness?: Float32Array | Uint8Array;
  /** Split metalness map: 1 scalar or RGBA (reads B) per texel. */
  readonly metalness?: Float32Array | Uint8Array;
  /** Split AO map: 1 scalar or RGBA (reads R) per texel. */
  readonly ao?: Float32Array | Uint8Array;
}

export interface AfntcEncodeOptions {
  readonly latentWidth?: number;
  readonly latentHeight?: number;
  readonly latentChannels?: 4 | 8;
  readonly hiddenDim?: 8 | 16;
  readonly maxAniso?: number;
  readonly iterations?: number;
  readonly learningRate?: number;
  readonly wrapMode?: AfntcWrapMode;
  readonly seed?: number;
}

export interface AfntcChannelPsnr {
  readonly overall: number;
  readonly albedo: number;
  readonly normal: number;
  readonly roughness: number;
  readonly metalness: number;
  readonly ao: number;
  readonly mse: number;
}

export interface AfntcEncodeResult {
  readonly bytes: Uint8Array;
  readonly header: AfntcHeader;
  readonly decoded: DecodedAfntcTexture;
  readonly sha256Hex: string;
  readonly crc32: number;
  readonly bc7BaselineBytes: number;
  readonly rawBaselineBytes: number;
  readonly bc7Ratio: number;
  readonly rawRatio: number;
  readonly psnr: AfntcChannelPsnr;
}

export interface AfntcGpuTexturePack {
  readonly latentWidth: number;
  readonly latentHeight: number;
  /** RGBA16F bit patterns for latent channels [0..3]. */
  readonly latentLoFp16: Uint16Array;
  /** RGBA16F bit patterns for latent channels [4..7]. */
  readonly latentHiFp16: Uint16Array;
  /** RGBA32F fallback buffers for WebGL2 devices without half-float filtering. */
  readonly latentLoFp32: Float32Array;
  readonly latentHiFp32: Float32Array;
  /** Weight texture width (4) and height (25) holding packed W1, b1, W2, b2. */
  readonly weightWidth: typeof AFNTC_WEIGHT_TEX_WIDTH;
  readonly weightHeight: typeof AFNTC_WEIGHT_TEX_HEIGHT;
  readonly weightsFp16: Uint16Array;
  readonly weightsFp32: Float32Array;
}

export interface AfntcAssetRefLike {
  readonly url?: string;
  readonly id?: string;
  readonly sha256?: string;
  readonly hash?: string;
  readonly format?: string;
}

export interface AfntcFallbackMaps {
  readonly texture?: unknown;
  readonly normal?: unknown;
  readonly roughnessMap?: unknown;
  readonly ktx2Url?: string;
  readonly webpUrl?: string;
}

export interface NeuralPbrOptionsInput {
  readonly asset: AfntcAssetRefLike | string;
  readonly fallback?: AfntcFallbackMaps;
  readonly aniso?: number;
  readonly scale?: readonly [number, number];
}

export interface NormalizedNeuralPbrOptions {
  readonly assetUrl: string;
  readonly assetId?: string;
  readonly assetSha256?: string;
  readonly aniso: number;
  readonly scale: readonly [number, number];
  readonly hasFallback: boolean;
  readonly fallback?: AfntcFallbackMaps;
}

export interface AfntcDeviceCapabilities {
  readonly backend: "webgpu" | "webgl2" | "cpu";
  readonly shaderF16?: boolean;
  readonly ktx2?: boolean;
  readonly webp?: boolean;
  readonly maxAnisotropy?: number;
}

export type AfntcDecoderMode =
  | "webgpu-shader-f16"
  | "ktx2-fallback"
  | "webp-fallback"
  | "webgl2-fp32-decoder"
  | "cpu-reference";

export interface AfntcResolvedRuntimePlan {
  readonly mode: AfntcDecoderMode;
  readonly usesShaderF16: boolean;
  readonly effectiveAniso: number;
  readonly fallbackActive: boolean;
  readonly fallbackFormat: "none" | "ktx2" | "webp" | "webgl2-fp32";
  readonly shaderStage: "wgsl-f16" | "glsl-es300" | "cpu";
  readonly reason: string;
  readonly fallbackMaps?: AfntcFallbackMaps;
}

export interface AfntcShaderSpec {
  readonly id: "neural-pbr-afntc";
  readonly glsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly standaloneGlsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly wgsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly uniforms: Readonly<Record<string, AfntcUniformSpec>>;
  readonly metadata: Readonly<{
    readonly format: "afntc";
    readonly channels: typeof AFNTC_PBR_CHANNELS;
    readonly scalarChannels: typeof AFNTC_SCALAR_CHANNELS;
    readonly assetUrl: string;
    readonly assetId?: string;
    readonly assetSha256?: string;
    readonly aniso: number;
    readonly scale: readonly [number, number];
    readonly hasFallback: boolean;
    readonly webgpuF16Plan: AfntcResolvedRuntimePlan;
    readonly fallbackPlan: AfntcResolvedRuntimePlan;
  }>;
}

/* -------------------------------------------------------------------------- */
/* Pure Portable Primitives: FP16, CRC-32, SHA-256 (Zero Top-Level State)     */
/* -------------------------------------------------------------------------- */

const LEAKY_SLOPE = 0.125;
const TWO_PI = Math.PI * 2;
const TAP_OFFSETS: readonly number[] = Object.freeze([-5 / 12, -3 / 12, -1 / 12, 1 / 12, 3 / 12, 5 / 12]);
const TAP_WEIGHTS: readonly number[] = Object.freeze([0.10, 0.17, 0.23, 0.23, 0.17, 0.10]);

/** Convert a JavaScript number to IEEE-754 binary16 (uint16 bit pattern). */
export function float32ToFloat16(value: number): number {
  if (!Number.isFinite(value)) {
    if (Number.isNaN(value)) return 0x0000;
    return value < 0 ? 0xfbff : 0x7bff;
  }
  const sign = value < 0 || Object.is(value, -0) ? 0x8000 : 0x0000;
  const abs = Math.abs(value);
  if (abs === 0) return sign;
  if (abs >= 65504) return sign | 0x7bff;
  if (abs < 6.103515625e-5) {
    // Subnormal binary16: abs * 2^24
    const mant = Math.round(abs * 16777216);
    if (mant >= 1024) return sign | 0x0400;
    return sign | (mant & 0x03ff);
  }
  const exp = Math.floor(Math.log2(abs));
  const pow2 = Math.pow(2, exp);
  const scaled = abs / pow2 - 1.0;
  let mant = Math.round(scaled * 1024);
  let biasedExp = exp + 15;
  if (mant >= 1024) {
    mant = 0;
    biasedExp += 1;
  }
  if (biasedExp >= 31) return sign | 0x7bff;
  return sign | ((biasedExp & 0x1f) << 10) | (mant & 0x03ff);
}

/** Convert an IEEE-754 binary16 uint16 bit pattern to float32 number. */
export function float16ToFloat32(bits: number): number {
  const s = (bits & 0x8000) !== 0 ? -1 : 1;
  const e = (bits >>> 10) & 0x1f;
  const m = bits & 0x03ff;
  if (e === 0) {
    if (m === 0) return s < 0 ? -0 : 0;
    return s * (m / 16777216);
  }
  if (e === 31) {
    return m === 0 ? s * Infinity : Number.NaN;
  }
  return s * Math.pow(2, e - 15) * (1 + m / 1024);
}

/** Standard IEEE 802.3 CRC-32 over arbitrary bytes (zero global mutable tables). */
export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function firstNPrimes(count: number): number[] {
  const primes: number[] = [];
  let n = 2;
  while (primes.length < count) {
    let isPrime = true;
    for (let d = 2; d * d <= n; d += 1) {
      if (n % d === 0) {
        isPrime = false;
        break;
      }
    }
    if (isPrime) primes.push(n);
    n += 1;
  }
  return primes;
}

function rotr32(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

/** Pure RFC 6234 / FIPS 180-4 SHA-256 returning 32 raw digest bytes (browser & Node safe). */
export function computeSha256Bytes(bytes: Uint8Array): Uint8Array {
  const primes = firstNPrimes(64);
  const k = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) {
    const r = Math.cbrt(primes[i]!);
    k[i] = Math.floor((r - Math.floor(r)) * 0x100000000) >>> 0;
  }
  let h0 = 0;
  let h1 = 0;
  let h2 = 0;
  let h3 = 0;
  let h4 = 0;
  let h5 = 0;
  let h6 = 0;
  let h7 = 0;
  const initH = new Uint32Array(8);
  for (let i = 0; i < 8; i += 1) {
    const r = Math.sqrt(primes[i]!);
    initH[i] = Math.floor((r - Math.floor(r)) * 0x100000000) >>> 0;
  }
  h0 = initH[0]!;
  h1 = initH[1]!;
  h2 = initH[2]!;
  h3 = initH[3]!;
  h4 = initH[4]!;
  h5 = initH[5]!;
  h6 = initH[6]!;
  h7 = initH[7]!;

  const len = bytes.length;
  const bitLenHi = Math.floor(len / 0x20000000) >>> 0;
  const bitLenLo = (len << 3) >>> 0;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = (rotr32(w[i - 15]!, 7) ^ rotr32(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3)) >>> 0;
      const s1 = (rotr32(w[i - 2]!, 17) ^ rotr32(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10)) >>> 0;
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let hh = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (hh + s1 + ch + k[i]! + w[i]!) >>> 0;
      const s0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (s0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + hh) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

/** Format raw bytes as lowercase hex string. */
export function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

/** Pure SHA-256 hex digest helper. */
export function computeSha256Hex(bytes: Uint8Array): string {
  return bytesToHex(computeSha256Bytes(bytes));
}

/* -------------------------------------------------------------------------- */
/* Baseline Sizing, Input Normalization & Validation                          */
/* -------------------------------------------------------------------------- */

/**
 * Packed 5-channel PBR BC7 baseline size in bytes (base mip only):
 * 3 BC7/BC5 block-compressed textures (Albedo RGB + Normal XY + ORM),
 * each 16 bytes per 4x4 block (3 bytes/texel minimum).
 */
export function computeBc7BaselineBytes(width: number, height: number): number {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`AF-NTC: invalid dimensions ${width}x${height}. Expected positive integers.`);
  }
  const blocksX = Math.ceil(width / 4);
  const blocksY = Math.ceil(height / 4);
  return blocksX * blocksY * 16 * 3;
}

/** Uncompressed 8-scalar 5-channel PBR baseline (8 bytes/texel: RGB + NxNy + Rgh + Met + AO). */
export function computeRawPbrBaselineBytes(width: number, height: number): number {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`AF-NTC: invalid dimensions ${width}x${height}. Expected positive integers.`);
  }
  return width * height * AFNTC_SCALAR_CHANNELS;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function clampRange(v: number, min: number, max: number): number {
  return v <= min ? min : v >= max ? max : v;
}

function toUnitArray(input: AfntcEncodeInput): Float32Array {
  const { width, height } = input;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) {
    throw new RangeError(`AF-NTC: width and height must be integers >= 2 (got ${width}x${height}).`);
  }
  const texelCount = width * height;
  if (input.data) {
    if (input.data.length !== texelCount * AFNTC_SCALAR_CHANNELS) {
      throw new RangeError(
        `AF-NTC: packed data length ${input.data.length} does not match ${width}x${height}x${AFNTC_SCALAR_CHANNELS}.`
      );
    }
    const out = new Float32Array(texelCount * AFNTC_SCALAR_CHANNELS);
    for (let i = 0; i < out.length; i += 1) {
      const v = input.data[i]!;
      out[i] = Number.isFinite(v) ? clamp01(v) : 0;
    }
    return out;
  }

  const out = new Float32Array(texelCount * AFNTC_SCALAR_CHANNELS);
  const readVal = (arr: Float32Array | Uint8Array, idx: number): number =>
    arr instanceof Uint8Array ? arr[idx]! / 255 : arr[idx]!;

  const albedoStride = input.albedo ? Math.round(input.albedo.length / texelCount) : 0;
  const normalStride = input.normal ? Math.round(input.normal.length / texelCount) : 0;
  const roughStride = input.roughness ? Math.round(input.roughness.length / texelCount) : 0;
  const metalStride = input.metalness ? Math.round(input.metalness.length / texelCount) : 0;
  const aoStride = input.ao ? Math.round(input.ao.length / texelCount) : 0;

  if (input.albedo && albedoStride !== 3 && albedoStride !== 4) {
    throw new RangeError(`AF-NTC: albedo map must have 3 or 4 channels per texel (got ${albedoStride}).`);
  }
  if (input.normal && normalStride !== 2 && normalStride !== 3 && normalStride !== 4) {
    throw new RangeError(`AF-NTC: normal map must have 2, 3, or 4 channels per texel (got ${normalStride}).`);
  }

  // Detect whether float normal map is signed [-1, 1] or normalized [0, 1]
  let normalIsSigned = false;
  if (input.normal && input.normal instanceof Float32Array) {
    for (let i = 0; i < input.normal.length; i += 1) {
      if (input.normal[i]! < -0.001) {
        normalIsSigned = true;
        break;
      }
    }
  }

  for (let i = 0; i < texelCount; i += 1) {
    const o = i * AFNTC_SCALAR_CHANNELS;
    if (input.albedo) {
      const a = i * albedoStride;
      out[o + 0] = clamp01(readVal(input.albedo, a + 0));
      out[o + 1] = clamp01(readVal(input.albedo, a + 1));
      out[o + 2] = clamp01(readVal(input.albedo, a + 2));
    } else {
      out[o + 0] = 0.5;
      out[o + 1] = 0.5;
      out[o + 2] = 0.5;
    }

    if (input.normal) {
      const n = i * normalStride;
      const rawX = readVal(input.normal, n + 0);
      const rawY = readVal(input.normal, n + 1);
      out[o + 3] = clamp01(normalIsSigned ? rawX * 0.5 + 0.5 : rawX);
      out[o + 4] = clamp01(normalIsSigned ? rawY * 0.5 + 0.5 : rawY);
    } else {
      out[o + 3] = 0.5;
      out[o + 4] = 0.5;
    }

    if (input.roughness) {
      const r = i * roughStride;
      out[o + 5] = clamp01(readVal(input.roughness, roughStride >= 3 ? r + 1 : r));
    } else {
      out[o + 5] = 0.5;
    }

    if (input.metalness) {
      const m = i * metalStride;
      out[o + 6] = clamp01(readVal(input.metalness, metalStride >= 3 ? m + 2 : m));
    } else {
      out[o + 6] = 0.0;
    }

    if (input.ao) {
      const k = i * aoStride;
      out[o + 7] = clamp01(readVal(input.ao, k));
    } else {
      out[o + 7] = 1.0;
    }
  }
  return out;
}

/** Validate `material.neuralPBR` options, throwing `RangeError` on invalid `aniso`, `scale`, or empty `asset`. */
export function validateNeuralPbrOptions(options: NeuralPbrOptionsInput): NormalizedNeuralPbrOptions {
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new RangeError("material.neuralPBR: options must be an object.");
  }

  let assetUrl = "";
  let assetId: string | undefined;
  let assetSha256: string | undefined;

  if (typeof options.asset === "string") {
    const trimmed = options.asset.trim();
    if (trimmed.length === 0) {
      throw new RangeError("material.neuralPBR: asset must be a non-empty string or AuraAssetRef.");
    }
    assetUrl = trimmed;
  } else if (typeof options.asset === "object" && options.asset !== null && !Array.isArray(options.asset)) {
    const ref = options.asset;
    const url = typeof ref.url === "string" ? ref.url.trim() : "";
    const id = typeof ref.id === "string" ? ref.id.trim() : "";
    if (url.length === 0 && id.length === 0) {
      throw new RangeError("material.neuralPBR: asset reference must have a non-empty url or id.");
    }
    assetUrl = url.length > 0 ? url : id;
    if (id.length > 0) assetId = id;
    const digest = typeof ref.sha256 === "string" ? ref.sha256 : typeof ref.hash === "string" ? ref.hash : undefined;
    if (digest && digest.trim().length > 0) assetSha256 = digest.trim();
  } else {
    throw new RangeError("material.neuralPBR: asset is required and must be a non-empty string or AuraAssetRef.");
  }

  let aniso = 8;
  if (options.aniso !== undefined) {
    if (
      typeof options.aniso !== "number" ||
      !Number.isFinite(options.aniso) ||
      options.aniso < 1 ||
      options.aniso > AFNTC_MAX_ANISO
    ) {
      throw new RangeError(
        `material.neuralPBR: aniso must be a finite number in [1, ${AFNTC_MAX_ANISO}] (got ${String(options.aniso)}).`
      );
    }
    aniso = options.aniso;
  }

  let scale: readonly [number, number] = [1, 1];
  if (options.scale !== undefined) {
    if (
      !Array.isArray(options.scale) ||
      options.scale.length !== 2 ||
      typeof options.scale[0] !== "number" ||
      typeof options.scale[1] !== "number" ||
      !Number.isFinite(options.scale[0]) ||
      !Number.isFinite(options.scale[1]) ||
      options.scale[0] <= 0 ||
      options.scale[1] <= 0
    ) {
      throw new RangeError(
        `material.neuralPBR: scale must be a [uScale, vScale] tuple of positive finite numbers (got ${JSON.stringify(options.scale)}).`
      );
    }
    scale = Object.freeze([options.scale[0], options.scale[1]] as const);
  }

  if (options.fallback !== undefined && (typeof options.fallback !== "object" || options.fallback === null || Array.isArray(options.fallback))) {
    throw new RangeError("material.neuralPBR: fallback must be an object when provided.");
  }

  const fb = options.fallback;
  const hasFallback = Boolean(fb && (fb.texture || fb.normal || fb.roughnessMap || fb.ktx2Url || fb.webpUrl));

  return Object.freeze({
    assetUrl,
    ...(assetId !== undefined ? { assetId } : {}),
    ...(assetSha256 !== undefined ? { assetSha256 } : {}),
    aniso,
    scale,
    hasFallback,
    ...(fb !== undefined ? { fallback: fb } : {})
  });
}

/* -------------------------------------------------------------------------- */
/* Deterministic PRNG, MLP Math & AF-NTC Binary Encoder / Decoder             */
/* -------------------------------------------------------------------------- */

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function chooseLatentGridSize(
  width: number,
  height: number,
  latentChannels: 4 | 8,
  hiddenDim: 8 | 16,
  requestedW?: number,
  requestedH?: number
): { readonly latentWidth: number; readonly latentHeight: number } {
  if (requestedW !== undefined || requestedH !== undefined) {
    const lw = requestedW ?? Math.max(2, Math.round((requestedH! * width) / height));
    const lh = requestedH ?? Math.max(2, Math.round((requestedW! * height) / width));
    if (!Number.isInteger(lw) || !Number.isInteger(lh) || lw < 2 || lh < 2) {
      throw new RangeError(`AF-NTC: latent grid dimensions must be integers >= 2 (got ${lw}x${lh}).`);
    }
    return { latentWidth: lw, latentHeight: lh };
  }

  const bc7Bytes = computeBc7BaselineBytes(width, height);
  const inputDim = latentChannels + 4;
  const mlpParams = hiddenDim * inputDim + hiddenDim + AFNTC_SCALAR_CHANNELS * hiddenDim + AFNTC_SCALAR_CHANNELS;
  const fixedBytes = AFNTC_HEADER_BYTES + mlpParams * 2 + AFNTC_FOOTER_BYTES;
  // Target <= 22% of 3-map BC7 baseline to stay comfortably below the <= 25% contract.
  const targetBudget = Math.floor(bc7Bytes * 0.22);
  const availLatentBytes = Math.max(4 * 4 * latentChannels * 2, targetBudget - fixedBytes);
  const maxTexels = Math.max(4, Math.floor(availLatentBytes / (latentChannels * 2)));
  const aspect = width / height;
  let lw = Math.floor(Math.sqrt(maxTexels * aspect));
  let lh = Math.floor(Math.sqrt(maxTexels / aspect));
  lw = Math.max(2, Math.min(lw, Math.max(2, Math.ceil(width / 4))));
  lh = Math.max(2, Math.min(lh, Math.max(2, Math.ceil(height / 4))));
  while (lw * lh > maxTexels && (lw > 2 || lh > 2)) {
    if (lw >= lh && lw > 2) lw -= 1;
    else if (lh > 2) lh -= 1;
    else break;
  }
  return { latentWidth: lw, latentHeight: lh };
}

function bilinearSampleLatentInto(
  latents: Float32Array,
  gridW: number,
  gridH: number,
  latentChannels: number,
  u: number,
  v: number,
  wrapMode: AfntcWrapMode,
  out: Float32Array
): { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number; readonly w00: number; readonly w10: number; readonly w01: number; readonly w11: number } {
  let x0: number;
  let x1: number;
  let y0: number;
  let y1: number;
  let fx: number;
  let fy: number;

  if (wrapMode === "repeat") {
    const wu = ((u % 1) + 1) % 1;
    const wv = ((v % 1) + 1) % 1;
    const gx = wu * gridW - 0.5;
    const gy = wv * gridH - 0.5;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    fx = gx - ix;
    fy = gy - iy;
    x0 = ((ix % gridW) + gridW) % gridW;
    x1 = (x0 + 1) % gridW;
    y0 = ((iy % gridH) + gridH) % gridH;
    y1 = (y0 + 1) % gridH;
  } else {
    const cu = clamp01(u);
    const cv = clamp01(v);
    const gx = cu * (gridW - 1);
    const gy = cv * (gridH - 1);
    x0 = Math.min(gridW - 1, Math.floor(gx));
    y0 = Math.min(gridH - 1, Math.floor(gy));
    x1 = Math.min(gridW - 1, x0 + 1);
    y1 = Math.min(gridH - 1, y0 + 1);
    fx = gx - x0;
    fy = gy - y0;
  }

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  const i00 = (y0 * gridW + x0) * latentChannels;
  const i10 = (y0 * gridW + x1) * latentChannels;
  const i01 = (y1 * gridW + x0) * latentChannels;
  const i11 = (y1 * gridW + x1) * latentChannels;

  for (let c = 0; c < latentChannels; c += 1) {
    out[c] =
      latents[i00 + c]! * w00 +
      latents[i10 + c]! * w10 +
      latents[i01 + c]! * w01 +
      latents[i11 + c]! * w11;
  }

  return { x0, x1, y0, y1, w00, w10, w01, w11 };
}

function initializeLatentsFromTarget(
  target: Float32Array,
  width: number,
  height: number,
  gridW: number,
  gridH: number,
  latentChannels: number,
  wrapMode: AfntcWrapMode
): Float32Array {
  const latents = new Float32Array(gridW * gridH * latentChannels);
  for (let gy = 0; gy < gridH; gy += 1) {
    const v = wrapMode === "repeat" ? (gy + 0.5) / gridH : gridH > 1 ? gy / (gridH - 1) : 0.5;
    const py = v * (height - 1);
    const y0 = Math.floor(py);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = py - y0;
    for (let gx = 0; gx < gridW; gx += 1) {
      const u = wrapMode === "repeat" ? (gx + 0.5) / gridW : gridW > 1 ? gx / (gridW - 1) : 0.5;
      const px = u * (width - 1);
      const x0 = Math.floor(px);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = px - x0;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const t00 = (y0 * width + x0) * AFNTC_SCALAR_CHANNELS;
      const t10 = (y0 * width + x1) * AFNTC_SCALAR_CHANNELS;
      const t01 = (y1 * width + x0) * AFNTC_SCALAR_CHANNELS;
      const t11 = (y1 * width + x1) * AFNTC_SCALAR_CHANNELS;

      const dst = (gy * gridW + gx) * latentChannels;
      if (latentChannels === 8) {
        for (let c = 0; c < 8; c += 1) {
          latents[dst + c] =
            target[t00 + c]! * w00 +
            target[t10 + c]! * w10 +
            target[t01 + c]! * w01 +
            target[t11 + c]! * w11;
        }
      } else {
        // 4-channel compact mode: pack pairs (albedo luma, color chroma, normalX/roughness, normalY/metalness)
        const s = new Float32Array(8);
        for (let c = 0; c < 8; c += 1) {
          s[c] =
            target[t00 + c]! * w00 +
            target[t10 + c]! * w10 +
            target[t01 + c]! * w01 +
            target[t11 + c]! * w11;
        }
        latents[dst + 0] = (s[0]! + s[1]! + s[2]!) / 3;
        latents[dst + 1] = s[0]! - s[2]! + 0.5;
        latents[dst + 2] = 0.5 * (s[3]! + s[5]!);
        latents[dst + 3] = 0.5 * (s[4]! + s[6]!);
      }
    }
  }
  return latents;
}

function runMlpForward(
  input: Float32Array,
  w1: Float32Array,
  b1: Float32Array,
  w2: Float32Array,
  b2: Float32Array,
  inputDim: number,
  hiddenDim: number,
  hiddenPre: Float32Array,
  hiddenAct: Float32Array,
  out: Float32Array
): void {
  for (let h = 0; h < hiddenDim; h += 1) {
    let sum = b1[h]!;
    const row = h * inputDim;
    for (let i = 0; i < inputDim; i += 1) {
      sum += w1[row + i]! * input[i]!;
    }
    hiddenPre[h] = sum;
    hiddenAct[h] = sum > 0 ? sum : sum * LEAKY_SLOPE;
  }
  for (let o = 0; o < AFNTC_SCALAR_CHANNELS; o += 1) {
    let sum = b2[o]!;
    const row = o * hiddenDim;
    for (let h = 0; h < hiddenDim; h += 1) {
      sum += w2[row + h]! * hiddenAct[h]!;
    }
    out[o] = sum;
  }
}

/** Compute per-channel and overall PSNR (dB) between ground-truth packed target and a decoded AF-NTC texture. */
export function computeAfntcPsnr(target: Float32Array, decoded: DecodedAfntcTexture): AfntcChannelPsnr {
  const { width, height } = decoded.header;
  const texels = width * height;
  if (target.length !== texels * AFNTC_SCALAR_CHANNELS) {
    throw new RangeError(`AF-NTC: target buffer length ${target.length} does not match ${width}x${height}x8.`);
  }

  let sseTotal = 0;
  let sseAlbedo = 0;
  let sseNormal = 0;
  let sseRough = 0;
  let sseMetal = 0;
  let sseAo = 0;

  for (let y = 0; y < height; y += 1) {
    const v = height > 1 ? y / (height - 1) : 0.5;
    for (let x = 0; x < width; x += 1) {
      const u = width > 1 ? x / (width - 1) : 0.5;
      const sample = evaluateAfntcTexel(decoded, u, v);
      const base = (y * width + x) * AFNTC_SCALAR_CHANNELS;

      const dr = sample.albedo[0] - target[base + 0]!;
      const dg = sample.albedo[1] - target[base + 1]!;
      const db = sample.albedo[2] - target[base + 2]!;
      const dnx = (sample.normalXY[0] * 0.5 + 0.5) - target[base + 3]!;
      const dny = (sample.normalXY[1] * 0.5 + 0.5) - target[base + 4]!;
      const drg = sample.roughness - target[base + 5]!;
      const dmt = sample.metalness - target[base + 6]!;
      const dao = sample.ao - target[base + 7]!;

      const aErr = dr * dr + dg * dg + db * db;
      const nErr = dnx * dnx + dny * dny;
      sseAlbedo += aErr;
      sseNormal += nErr;
      sseRough += drg * drg;
      sseMetal += dmt * dmt;
      sseAo += dao * dao;
      sseTotal += aErr + nErr + drg * drg + dmt * dmt + dao * dao;
    }
  }

  const mseToPsnr = (mse: number): number => (mse <= 1e-12 ? 120.0 : -10 * Math.log10(mse));
  const mseTotal = sseTotal / (texels * AFNTC_SCALAR_CHANNELS);
  return Object.freeze({
    overall: mseToPsnr(mseTotal),
    albedo: mseToPsnr(sseAlbedo / (texels * 3)),
    normal: mseToPsnr(sseNormal / (texels * 2)),
    roughness: mseToPsnr(sseRough / texels),
    metalness: mseToPsnr(sseMetal / texels),
    ao: mseToPsnr(sseAo / texels),
    mse: mseTotal
  });
}

/**
 * Compress a 5-channel PBR texel pack into a self-contained `.afntc` binary container.
 * Uses identity-warm-started latent grid + joint Adam optimization over both latent grid
 * and 2-layer MLP weights, then quantizes to FP16 and appends CRC-32 + SHA-256 footer.
 */
export function encodeAfntcBuffer(
  input: AfntcEncodeInput,
  options: AfntcEncodeOptions = {}
): AfntcEncodeResult {
  const target = toUnitArray(input);
  const { width, height } = input;
  const bc7BaselineBytes = computeBc7BaselineBytes(width, height);
  const rawBaselineBytes = computeRawPbrBaselineBytes(width, height);

  const defaultSmall = bc7BaselineBytes < 6000;
  const latentChannels: 4 | 8 = options.latentChannels ?? (defaultSmall ? 4 : 8);
  const hiddenDim: 8 | 16 = options.hiddenDim ?? (defaultSmall ? 8 : 16);
  if (latentChannels !== 4 && latentChannels !== 8) {
    throw new RangeError(`AF-NTC: latentChannels must be 4 or 8 (got ${String(latentChannels)}).`);
  }
  if (hiddenDim !== 8 && hiddenDim !== 16) {
    throw new RangeError(`AF-NTC: hiddenDim must be 8 or 16 (got ${String(hiddenDim)}).`);
  }

  const maxAniso = options.maxAniso ?? AFNTC_MAX_ANISO;
  if (!Number.isFinite(maxAniso) || maxAniso < 1 || maxAniso > AFNTC_MAX_ANISO) {
    throw new RangeError(`AF-NTC: maxAniso must be in [1, ${AFNTC_MAX_ANISO}] (got ${String(maxAniso)}).`);
  }

  const wrapMode: AfntcWrapMode = options.wrapMode ?? "clamp";
  const iterations = Math.max(0, Math.round(options.iterations ?? 70));
  const baseLr = options.learningRate ?? 0.032;
  const seed = options.seed ?? 1337;

  const { latentWidth, latentHeight } = chooseLatentGridSize(
    width,
    height,
    latentChannels,
    hiddenDim,
    options.latentWidth,
    options.latentHeight
  );

  const inputDim = latentChannels + 4;
  const rng = mulberry32(seed);

  // Initialize latent grid and MLP
  const latents = initializeLatentsFromTarget(target, width, height, latentWidth, latentHeight, latentChannels, wrapMode);
  const w1 = new Float32Array(hiddenDim * inputDim);
  const b1 = new Float32Array(hiddenDim);
  const w2 = new Float32Array(AFNTC_SCALAR_CHANNELS * hiddenDim);
  const b2 = new Float32Array(AFNTC_SCALAR_CHANNELS);

  // Compute channel means for compact initialization
  const means = new Float32Array(AFNTC_SCALAR_CHANNELS);
  const texelCount = width * height;
  for (let i = 0; i < texelCount; i += 1) {
    const base = i * AFNTC_SCALAR_CHANNELS;
    for (let c = 0; c < AFNTC_SCALAR_CHANNELS; c += 1) {
      means[c] = means[c]! + target[base + c]!;
    }
  }
  for (let c = 0; c < AFNTC_SCALAR_CHANNELS; c += 1) {
    means[c] = means[c]! / texelCount;
  }

  if (latentChannels === 8 && hiddenDim >= 8) {
    // Exact identity warm-start on first 8 hidden neurons + small nonlinear residual neurons
    for (let k = 0; k < 8; k += 1) {
      w1[k * inputDim + k] = 1.0;
      w2[k * hiddenDim + k] = 1.0;
    }
    for (let h = 8; h < hiddenDim; h += 1) {
      for (let i = 0; i < inputDim; i += 1) {
        w1[h * inputDim + i] = (rng() * 2 - 1) * 0.12;
      }
      b1[h] = (rng() * 2 - 1) * 0.05;
      for (let o = 0; o < AFNTC_SCALAR_CHANNELS; o += 1) {
        w2[o * hiddenDim + h] = (rng() * 2 - 1) * 0.02;
      }
    }
  } else {
    // 4-channel compact initialization
    for (let k = 0; k < 4; k += 1) {
      w1[k * inputDim + k] = 1.0;
    }
    for (let h = 4; h < hiddenDim; h += 1) {
      for (let i = 0; i < inputDim; i += 1) {
        w1[h * inputDim + i] = (rng() * 2 - 1) * 0.25;
      }
      b1[h] = (rng() * 2 - 1) * 0.05;
    }
    for (let o = 0; o < AFNTC_SCALAR_CHANNELS; o += 1) {
      b2[o] = means[o]!;
      for (let h = 0; h < hiddenDim; h += 1) {
        w2[o * hiddenDim + h] = (rng() * 2 - 1) * 0.15;
      }
    }
  }

  // Joint Adam optimizer over [latents, w1, b1, w2, b2]
  const gLatents = new Float32Array(latents.length);
  const gW1 = new Float32Array(w1.length);
  const gB1 = new Float32Array(b1.length);
  const gW2 = new Float32Array(w2.length);
  const gB2 = new Float32Array(b2.length);

  const mLatents = new Float32Array(latents.length);
  const vLatents = new Float32Array(latents.length);
  const mW1 = new Float32Array(w1.length);
  const vW1 = new Float32Array(w1.length);
  const mB1 = new Float32Array(b1.length);
  const vB1 = new Float32Array(b1.length);
  const mW2 = new Float32Array(w2.length);
  const vW2 = new Float32Array(w2.length);
  const mB2 = new Float32Array(b2.length);
  const vB2 = new Float32Array(b2.length);

  const sampleInput = new Float32Array(inputDim);
  const hiddenPre = new Float32Array(hiddenDim);
  const hiddenAct = new Float32Array(hiddenDim);
  const pred = new Float32Array(AFNTC_SCALAR_CHANNELS);
  const dOut = new Float32Array(AFNTC_SCALAR_CHANNELS);
  const dHidden = new Float32Array(hiddenDim);
  const dLatent = new Float32Array(latentChannels);

  const evaluateMse = (): number => {
    let sse = 0;
    const step = texelCount > 2048 ? Math.max(1, Math.floor(texelCount / 2048)) : 1;
    let count = 0;
    for (let idx = 0; idx < texelCount; idx += step) {
      const x = idx % width;
      const y = (idx - x) / width;
      const u = width > 1 ? x / (width - 1) : 0.5;
      const v = height > 1 ? y / (height - 1) : 0.5;
      bilinearSampleLatentInto(latents, latentWidth, latentHeight, latentChannels, u, v, wrapMode, sampleInput);
      sampleInput[latentChannels + 0] = Math.sin(TWO_PI * u);
      sampleInput[latentChannels + 1] = Math.cos(TWO_PI * u);
      sampleInput[latentChannels + 2] = Math.sin(TWO_PI * v);
      sampleInput[latentChannels + 3] = Math.cos(TWO_PI * v);
      runMlpForward(sampleInput, w1, b1, w2, b2, inputDim, hiddenDim, hiddenPre, hiddenAct, pred);
      const base = idx * AFNTC_SCALAR_CHANNELS;
      for (let o = 0; o < AFNTC_SCALAR_CHANNELS; o += 1) {
        const diff = clamp01(pred[o]!) - target[base + o]!;
        sse += diff * diff;
      }
      count += AFNTC_SCALAR_CHANNELS;
    }
    return sse / Math.max(1, count);
  };

  let bestMse = evaluateMse();
  let bestLatents = new Float32Array(latents);
  let bestW1 = new Float32Array(w1);
  let bestB1 = new Float32Array(b1);
  let bestW2 = new Float32Array(w2);
  let bestB2 = new Float32Array(b2);

  const batchTarget = Math.min(texelCount, 1024);
  const stride = Math.max(1, Math.floor(texelCount / batchTarget));
  const beta1 = 0.9;
  const beta2 = 0.999;
  const eps = 1e-8;

  const adamStep = (
    params: Float32Array,
    grads: Float32Array,
    m: Float32Array,
    v: Float32Array,
    lr: number,
    invScale: number,
    bc1: number,
    bc2: number
  ): void => {
    for (let i = 0; i < params.length; i += 1) {
      const g = grads[i]! * invScale;
      const mi = beta1 * m[i]! + (1 - beta1) * g;
      const vi = beta2 * v[i]! + (1 - beta2) * g * g;
      m[i] = mi;
      v[i] = vi;
      params[i] = params[i]! - lr * (mi / bc1) / (Math.sqrt(vi / bc2) + eps);
    }
  };

  for (let iter = 1; iter <= iterations; iter += 1) {
    gLatents.fill(0);
    gW1.fill(0);
    gB1.fill(0);
    gW2.fill(0);
    gB2.fill(0);

    const startOffset = (iter * 7919) % stride;
    let samples = 0;

    for (let idx = startOffset; idx < texelCount; idx += stride) {
      const x = idx % width;
      const y = (idx - x) / width;
      const u = width > 1 ? x / (width - 1) : 0.5;
      const v = height > 1 ? y / (height - 1) : 0.5;

      const bilin = bilinearSampleLatentInto(
        latents,
        latentWidth,
        latentHeight,
        latentChannels,
        u,
        v,
        wrapMode,
        sampleInput
      );
      sampleInput[latentChannels + 0] = Math.sin(TWO_PI * u);
      sampleInput[latentChannels + 1] = Math.cos(TWO_PI * u);
      sampleInput[latentChannels + 2] = Math.sin(TWO_PI * v);
      sampleInput[latentChannels + 3] = Math.cos(TWO_PI * v);

      runMlpForward(sampleInput, w1, b1, w2, b2, inputDim, hiddenDim, hiddenPre, hiddenAct, pred);

      const base = idx * AFNTC_SCALAR_CHANNELS;
      for (let o = 0; o < AFNTC_SCALAR_CHANNELS; o += 1) {
        dOut[o] = 2 * (pred[o]! - target[base + o]!);
        gB2[o] = gB2[o]! + dOut[o]!;
      }

      dHidden.fill(0);
      for (let o = 0; o < AFNTC_SCALAR_CHANNELS; o += 1) {
        const go = dOut[o]!;
        const row2 = o * hiddenDim;
        for (let h = 0; h < hiddenDim; h += 1) {
          gW2[row2 + h] = gW2[row2 + h]! + go * hiddenAct[h]!;
          dHidden[h] = dHidden[h]! + go * w2[row2 + h]!;
        }
      }

      dLatent.fill(0);
      for (let h = 0; h < hiddenDim; h += 1) {
        const gh = dHidden[h]! * (hiddenPre[h]! > 0 ? 1 : LEAKY_SLOPE);
        gB1[h] = gB1[h]! + gh;
        const row1 = h * inputDim;
        for (let i = 0; i < inputDim; i += 1) {
          gW1[row1 + i] = gW1[row1 + i]! + gh * sampleInput[i]!;
        }
        for (let c = 0; c < latentChannels; c += 1) {
          dLatent[c] = dLatent[c]! + gh * w1[row1 + c]!;
        }
      }

      // Splat bilinear gradients back to the 4 corner latent texels
      const i00 = (bilin.y0 * latentWidth + bilin.x0) * latentChannels;
      const i10 = (bilin.y0 * latentWidth + bilin.x1) * latentChannels;
      const i01 = (bilin.y1 * latentWidth + bilin.x0) * latentChannels;
      const i11 = (bilin.y1 * latentWidth + bilin.x1) * latentChannels;
      for (let c = 0; c < latentChannels; c += 1) {
        const dc = dLatent[c]!;
        gLatents[i00 + c] = gLatents[i00 + c]! + dc * bilin.w00;
        gLatents[i10 + c] = gLatents[i10 + c]! + dc * bilin.w10;
        gLatents[i01 + c] = gLatents[i01 + c]! + dc * bilin.w01;
        gLatents[i11 + c] = gLatents[i11 + c]! + dc * bilin.w11;
      }

      samples += 1;
    }

    const lr = baseLr * (0.15 + 0.85 * 0.5 * (1 + Math.cos((Math.PI * iter) / Math.max(1, iterations))));
    const invScale = 1 / Math.max(1, samples * AFNTC_SCALAR_CHANNELS);
    const bc1 = 1 - Math.pow(beta1, iter);
    const bc2 = 1 - Math.pow(beta2, iter);

    adamStep(latents, gLatents, mLatents, vLatents, lr * 1.4, invScale, bc1, bc2);
    adamStep(w1, gW1, mW1, vW1, lr * 0.45, invScale, bc1, bc2);
    adamStep(b1, gB1, mB1, vB1, lr * 0.45, invScale, bc1, bc2);
    adamStep(w2, gW2, mW2, vW2, lr * 0.45, invScale, bc1, bc2);
    adamStep(b2, gB2, mB2, vB2, lr * 0.45, invScale, bc1, bc2);

    if (iter % 10 === 0 || iter === iterations) {
      const mse = evaluateMse();
      if (mse < bestMse) {
        bestMse = mse;
        bestLatents = new Float32Array(latents);
        bestW1 = new Float32Array(w1);
        bestB1 = new Float32Array(b1);
        bestW2 = new Float32Array(w2);
        bestB2 = new Float32Array(b2);
      }
    }
  }

  // Quantize best parameters to FP16
  const mlpParamCount = bestW1.length + bestB1.length + bestW2.length + bestB2.length;
  const mlpFp16 = new Uint16Array(mlpParamCount);
  let cursor = 0;
  for (let i = 0; i < bestW1.length; i += 1) mlpFp16[cursor++] = float32ToFloat16(bestW1[i]!);
  for (let i = 0; i < bestB1.length; i += 1) mlpFp16[cursor++] = float32ToFloat16(bestB1[i]!);
  for (let i = 0; i < bestW2.length; i += 1) mlpFp16[cursor++] = float32ToFloat16(bestW2[i]!);
  for (let i = 0; i < bestB2.length; i += 1) mlpFp16[cursor++] = float32ToFloat16(bestB2[i]!);

  const latentsFp16 = new Uint16Array(bestLatents.length);
  for (let i = 0; i < bestLatents.length; i += 1) {
    latentsFp16[i] = float32ToFloat16(bestLatents[i]!);
  }

  const mlpByteOffset = AFNTC_HEADER_BYTES;
  const mlpByteLength = mlpFp16.length * 2;
  const latentByteOffset = mlpByteOffset + mlpByteLength;
  const latentByteLength = latentsFp16.length * 2;
  const footerByteOffset = latentByteOffset + latentByteLength;
  const totalBytes = footerByteOffset + AFNTC_FOOTER_BYTES;
  const bc7Ratio = totalBytes / bc7BaselineBytes;
  const rawRatio = totalBytes / rawBaselineBytes;

  const flags =
    (wrapMode === "repeat" ? AFNTC_FLAG_WRAP_REPEAT : 0) |
    AFNTC_FLAG_ANISO_CONDITIONED |
    AFNTC_FLAG_FP16_WEIGHTS |
    AFNTC_FLAG_FP16_LATENTS;

  // Build temporary decoded struct to compute true quantized round-trip PSNR
  const qW1 = new Float32Array(bestW1.length);
  const qB1 = new Float32Array(bestB1.length);
  const qW2 = new Float32Array(bestW2.length);
  const qB2 = new Float32Array(bestB2.length);
  let dc = 0;
  for (let i = 0; i < qW1.length; i += 1) qW1[i] = float16ToFloat32(mlpFp16[dc++]!);
  for (let i = 0; i < qB1.length; i += 1) qB1[i] = float16ToFloat32(mlpFp16[dc++]!);
  for (let i = 0; i < qW2.length; i += 1) qW2[i] = float16ToFloat32(mlpFp16[dc++]!);
  for (let i = 0; i < qB2.length; i += 1) qB2[i] = float16ToFloat32(mlpFp16[dc++]!);
  const qLatents = new Float32Array(latentsFp16.length);
  for (let i = 0; i < qLatents.length; i += 1) qLatents[i] = float16ToFloat32(latentsFp16[i]!);

  const prelimHeader: AfntcHeader = {
    magic: AFNTC_MAGIC,
    version: AFNTC_VERSION,
    flags,
    wrapMode,
    width,
    height,
    channels: AFNTC_PBR_CHANNELS,
    scalarChannels: AFNTC_SCALAR_CHANNELS,
    latentChannels,
    hiddenDim,
    inputDim,
    maxAniso: Math.round(maxAniso),
    latentWidth,
    latentHeight,
    mlpByteOffset,
    mlpByteLength,
    latentByteOffset,
    latentByteLength,
    footerByteOffset,
    encodedPsnrDb: 0,
    bc7BaselineRatio: bc7Ratio,
    totalBytes
  };

  const prelimDecoded: DecodedAfntcTexture = {
    header: prelimHeader,
    w1: qW1,
    b1: qB1,
    w2: qW2,
    b2: qB2,
    mlpFp16,
    latents: qLatents,
    latentsFp16,
    crc32: 0,
    sha256Hex: ""
  };

  const psnr = computeAfntcPsnr(target, prelimDecoded);

  // Serialize binary `.afntc` container
  const bytes = new Uint8Array(totalBytes);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x41; // 'A'
  bytes[1] = 0x46; // 'F'
  bytes[2] = 0x4e; // 'N'
  bytes[3] = 0x54; // 'T'
  view.setUint16(4, AFNTC_VERSION, true);
  view.setUint16(6, flags, true);
  view.setUint32(8, width, true);
  view.setUint32(12, height, true);
  view.setUint8(16, AFNTC_PBR_CHANNELS);
  view.setUint8(17, AFNTC_SCALAR_CHANNELS);
  view.setUint8(18, latentChannels);
  view.setUint8(19, hiddenDim);
  view.setUint8(20, inputDim);
  view.setUint8(21, Math.round(maxAniso));
  view.setUint16(22, 0, true);
  view.setUint32(24, latentWidth, true);
  view.setUint32(28, latentHeight, true);
  view.setUint32(32, mlpByteOffset, true);
  view.setUint32(36, mlpByteLength, true);
  view.setUint32(40, latentByteOffset, true);
  view.setUint32(44, latentByteLength, true);
  view.setUint32(48, footerByteOffset, true);
  view.setFloat32(52, psnr.overall, true);
  view.setFloat32(56, bc7Ratio, true);
  view.setUint32(60, 0, true);

  for (let i = 0; i < mlpFp16.length; i += 1) {
    view.setUint16(mlpByteOffset + i * 2, mlpFp16[i]!, true);
  }
  for (let i = 0; i < latentsFp16.length; i += 1) {
    view.setUint16(latentByteOffset + i * 2, latentsFp16[i]!, true);
  }

  // Write integrity footer: CRC-32 (4 bytes) + SHA-256 (32 bytes) over [0 .. footerByteOffset)
  const payloadView = bytes.subarray(0, footerByteOffset);
  const crc32 = computeCrc32(payloadView);
  const sha256Bytes = computeSha256Bytes(payloadView);
  const sha256Hex = bytesToHex(sha256Bytes);
  view.setUint32(footerByteOffset, crc32, true);
  bytes.set(sha256Bytes, footerByteOffset + 4);

  const decoded = decodeAfntcBuffer(bytes, { verifyIntegrity: true });

  return Object.freeze({
    bytes,
    header: decoded.header,
    decoded,
    sha256Hex,
    crc32,
    bc7BaselineBytes,
    rawBaselineBytes,
    bc7Ratio,
    rawRatio,
    psnr
  });
}

function toUint8View(input: Uint8Array | ArrayBuffer): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

/** Decode and structurally validate the 64-byte `.afntc` binary header. */
export function decodeAfntcHeader(input: Uint8Array | ArrayBuffer): AfntcHeader {
  const bytes = toUint8View(input);
  if (bytes.byteLength < AFNTC_HEADER_BYTES + AFNTC_FOOTER_BYTES) {
    throw new RangeError(
      `AF-NTC: buffer too small (${bytes.byteLength} bytes; minimum ${AFNTC_HEADER_BYTES + AFNTC_FOOTER_BYTES}).`
    );
  }
  const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (magic !== AFNTC_MAGIC) {
    throw new RangeError(`AF-NTC: invalid container magic "${magic}" (expected "${AFNTC_MAGIC}").`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4, true);
  if (version !== AFNTC_VERSION) {
    throw new RangeError(`AF-NTC: unsupported container version ${version} (expected ${AFNTC_VERSION}).`);
  }

  const flags = view.getUint16(6, true);
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  const channels = view.getUint8(16);
  const scalarChannels = view.getUint8(17);
  const latentChannels = view.getUint8(18);
  const hiddenDim = view.getUint8(19);
  const inputDim = view.getUint8(20);
  const maxAniso = view.getUint8(21);
  const latentWidth = view.getUint32(24, true);
  const latentHeight = view.getUint32(28, true);
  const mlpByteOffset = view.getUint32(32, true);
  const mlpByteLength = view.getUint32(36, true);
  const latentByteOffset = view.getUint32(40, true);
  const latentByteLength = view.getUint32(44, true);
  const footerByteOffset = view.getUint32(48, true);
  const encodedPsnrDb = view.getFloat32(52, true);
  const bc7BaselineRatio = view.getFloat32(56, true);

  if (width < 1 || height < 1 || latentWidth < 2 || latentHeight < 2) {
    throw new RangeError(`AF-NTC: invalid dimensions ${width}x${height} / latent ${latentWidth}x${latentHeight}.`);
  }
  if (channels !== AFNTC_PBR_CHANNELS || scalarChannels !== AFNTC_SCALAR_CHANNELS) {
    throw new RangeError(
      `AF-NTC: expected ${AFNTC_PBR_CHANNELS} PBR channels (${AFNTC_SCALAR_CHANNELS} scalars), got ${channels} (${scalarChannels}).`
    );
  }
  if (latentChannels !== 4 && latentChannels !== 8) {
    throw new RangeError(`AF-NTC: unsupported latentChannels ${latentChannels}.`);
  }
  if (hiddenDim !== 8 && hiddenDim !== 16) {
    throw new RangeError(`AF-NTC: unsupported hiddenDim ${hiddenDim}.`);
  }
  if (inputDim !== latentChannels + 4) {
    throw new RangeError(`AF-NTC: inputDim ${inputDim} does not match latentChannels + 4 (${latentChannels + 4}).`);
  }
  if (maxAniso < 1 || maxAniso > AFNTC_MAX_ANISO) {
    throw new RangeError(`AF-NTC: invalid maxAniso ${maxAniso}.`);
  }

  const expectedMlpBytes = (hiddenDim * inputDim + hiddenDim + scalarChannels * hiddenDim + scalarChannels) * 2;
  const expectedLatentBytes = latentWidth * latentHeight * latentChannels * 2;
  if (mlpByteLength !== expectedMlpBytes || latentByteLength !== expectedLatentBytes) {
    throw new RangeError("AF-NTC: payload section byte lengths do not match header dimensions.");
  }
  if (
    mlpByteOffset < AFNTC_HEADER_BYTES ||
    latentByteOffset < mlpByteOffset + mlpByteLength ||
    footerByteOffset < latentByteOffset + latentByteLength ||
    footerByteOffset + AFNTC_FOOTER_BYTES > bytes.byteLength
  ) {
    throw new RangeError("AF-NTC: payload offsets exceed container buffer length.");
  }

  return Object.freeze({
    magic: AFNTC_MAGIC,
    version,
    flags,
    wrapMode: (flags & AFNTC_FLAG_WRAP_REPEAT) !== 0 ? "repeat" : "clamp",
    width,
    height,
    channels,
    scalarChannels,
    latentChannels,
    hiddenDim,
    inputDim,
    maxAniso,
    latentWidth,
    latentHeight,
    mlpByteOffset,
    mlpByteLength,
    latentByteOffset,
    latentByteLength,
    footerByteOffset,
    encodedPsnrDb,
    bc7BaselineRatio,
    totalBytes: footerByteOffset + AFNTC_FOOTER_BYTES
  });
}

/** Verify the CRC-32 and SHA-256 integrity footer of an `.afntc` binary container. */
export function verifyAfntcIntegrity(input: Uint8Array | ArrayBuffer): AfntcIntegrityResult {
  const bytes = toUint8View(input);
  const header = decodeAfntcHeader(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const expectedCrc32 = view.getUint32(header.footerByteOffset, true);
  const expectedSha256Hex = bytesToHex(bytes.subarray(header.footerByteOffset + 4, header.footerByteOffset + 36));
  const payload = bytes.subarray(0, header.footerByteOffset);
  const actualCrc32 = computeCrc32(payload);
  const actualSha256Hex = computeSha256Hex(payload);
  const crc32Valid = expectedCrc32 === actualCrc32;
  const sha256Valid = expectedSha256Hex === actualSha256Hex;
  return Object.freeze({
    valid: crc32Valid && sha256Valid,
    crc32Valid,
    sha256Valid,
    expectedCrc32,
    actualCrc32,
    expectedSha256Hex,
    actualSha256Hex
  });
}

/** Decode a complete `.afntc` binary container into CPU + GPU-ready weights and latent tensors. */
export function decodeAfntcBuffer(
  input: Uint8Array | ArrayBuffer,
  options: { readonly verifyIntegrity?: boolean } = {}
): DecodedAfntcTexture {
  const bytes = toUint8View(input);
  const header = decodeAfntcHeader(bytes);
  const integrity = verifyAfntcIntegrity(bytes);
  if (options.verifyIntegrity !== false && !integrity.valid) {
    throw new RangeError(
      `AF-NTC: integrity check failed (crc32=${integrity.crc32Valid}, sha256=${integrity.sha256Valid}).`
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mlpCount = header.mlpByteLength / 2;
  const mlpFp16 = new Uint16Array(mlpCount);
  for (let i = 0; i < mlpCount; i += 1) {
    mlpFp16[i] = view.getUint16(header.mlpByteOffset + i * 2, true);
  }

  const w1Len = header.hiddenDim * header.inputDim;
  const b1Len = header.hiddenDim;
  const w2Len = header.scalarChannels * header.hiddenDim;
  const b2Len = header.scalarChannels;

  const w1 = new Float32Array(w1Len);
  const b1 = new Float32Array(b1Len);
  const w2 = new Float32Array(w2Len);
  const b2 = new Float32Array(b2Len);

  let c = 0;
  for (let i = 0; i < w1Len; i += 1) w1[i] = float16ToFloat32(mlpFp16[c++]!);
  for (let i = 0; i < b1Len; i += 1) b1[i] = float16ToFloat32(mlpFp16[c++]!);
  for (let i = 0; i < w2Len; i += 1) w2[i] = float16ToFloat32(mlpFp16[c++]!);
  for (let i = 0; i < b2Len; i += 1) b2[i] = float16ToFloat32(mlpFp16[c++]!);

  const latentCount = header.latentByteLength / 2;
  const latentsFp16 = new Uint16Array(latentCount);
  const latents = new Float32Array(latentCount);
  for (let i = 0; i < latentCount; i += 1) {
    const bits = view.getUint16(header.latentByteOffset + i * 2, true);
    latentsFp16[i] = bits;
    latents[i] = float16ToFloat32(bits);
  }

  return Object.freeze({
    header,
    w1,
    b1,
    w2,
    b2,
    mlpFp16,
    latents,
    latentsFp16,
    crc32: integrity.actualCrc32,
    sha256Hex: integrity.actualSha256Hex
  });
}

/**
 * CPU reference AF-NTC texel decoder matching the 6-tap anisotropically conditioned
 * WGSL/GLSL shaders: bilinear latent grid lookup (with up to 16x anisotropic footprint
 * integration when `anisoGrad` is supplied) + 2-layer tiny MLP -> 5-channel PBR texel.
 */
export function evaluateAfntcTexel(
  decoded: DecodedAfntcTexture,
  u: number,
  v: number,
  anisoGrad?: AfntcAnisoGradient | readonly [number, number, number, number]
): AfntcPbrSample {
  const { header, w1, b1, w2, b2, latents } = decoded;
  const { latentWidth, latentHeight, latentChannels, hiddenDim, inputDim, wrapMode, width, height, maxAniso } = header;

  let dUdx = 0;
  let dVdx = 0;
  let dUdy = 0;
  let dVdy = 0;
  if (anisoGrad !== undefined) {
    if (Array.isArray(anisoGrad)) {
      dUdx = anisoGrad[0] ?? 0;
      dVdx = anisoGrad[1] ?? 0;
      dUdy = anisoGrad[2] ?? 0;
      dVdy = anisoGrad[3] ?? 0;
    } else {
      const gradObj = anisoGrad as AfntcAnisoGradient;
      dUdx = gradObj.dUdx;
      dVdx = gradObj.dVdx;
      dUdy = gradObj.dUdy;
      dVdy = gradObj.dVdy;
    }
  }

  const lenX = Math.hypot(dUdx * width, dVdx * height);
  const lenY = Math.hypot(dUdy * width, dVdy * height);
  const majorIsX = lenX >= lenY;
  const majorU = majorIsX ? dUdx : dUdy;
  const majorV = majorIsX ? dVdx : dVdy;
  const majorLen = majorIsX ? lenX : lenY;
  const minorLen = majorIsX ? lenY : lenX;

  const effectiveAniso = majorLen > 1e-5 ? clampRange(majorLen / Math.max(minorLen, 1e-5), 1, maxAniso) : 1;
  const inputVec = new Float32Array(inputDim);

  if (majorLen > 1e-4) {
    const tapBuf = new Float32Array(latentChannels);
    const spanScale = Math.min(1, maxAniso / Math.max(effectiveAniso, 1));
    const stepU = majorU * spanScale;
    const stepV = majorV * spanScale;
    for (let t = 0; t < 6; t += 1) {
      const offset = TAP_OFFSETS[t]!;
      const weight = TAP_WEIGHTS[t]!;
      bilinearSampleLatentInto(
        latents,
        latentWidth,
        latentHeight,
        latentChannels,
        u + stepU * offset,
        v + stepV * offset,
        wrapMode,
        tapBuf
      );
      for (let c = 0; c < latentChannels; c += 1) {
        inputVec[c] = inputVec[c]! + tapBuf[c]! * weight;
      }
    }
  } else {
    bilinearSampleLatentInto(latents, latentWidth, latentHeight, latentChannels, u, v, wrapMode, inputVec);
  }

  // Integrated positional encoding (IPE) attenuation under anisotropic footprint
  const footprint = clamp01(Math.max(minorLen, majorLen / Math.max(1, maxAniso)) / Math.max(width, height));
  const atten = Math.exp(-2 * Math.PI * Math.PI * footprint * footprint);
  const wu = wrapMode === "repeat" ? ((u % 1) + 1) % 1 : clamp01(u);
  const wv = wrapMode === "repeat" ? ((v % 1) + 1) % 1 : clamp01(v);
  inputVec[latentChannels + 0] = Math.sin(TWO_PI * wu) * atten;
  inputVec[latentChannels + 1] = Math.cos(TWO_PI * wu) * atten;
  inputVec[latentChannels + 2] = Math.sin(TWO_PI * wv) * atten;
  inputVec[latentChannels + 3] = Math.cos(TWO_PI * wv) * atten;

  const hiddenPre = new Float32Array(hiddenDim);
  const hiddenAct = new Float32Array(hiddenDim);
  const out = new Float32Array(AFNTC_SCALAR_CHANNELS);
  runMlpForward(inputVec, w1, b1, w2, b2, inputDim, hiddenDim, hiddenPre, hiddenAct, out);

  const r = clamp01(out[0]!);
  const g = clamp01(out[1]!);
  const b = clamp01(out[2]!);
  let nx = clamp01(out[3]!) * 2 - 1;
  let ny = clamp01(out[4]!) * 2 - 1;
  const xyLenSq = nx * nx + ny * ny;
  if (xyLenSq > 0.9999) {
    const inv = Math.sqrt(0.9999 / xyLenSq);
    nx *= inv;
    ny *= inv;
  }
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  const roughness = clamp01(out[5]!);
  const metalness = clamp01(out[6]!);
  const ao = clamp01(out[7]!);

  return Object.freeze({
    albedo: Object.freeze([r, g, b] as const),
    normal: Object.freeze([nx, ny, nz] as const),
    normalXY: Object.freeze([nx, ny] as const),
    roughness,
    metalness,
    ao,
    effectiveAniso
  });
}

/**
 * Pack a decoded `.afntc` texture into GPU-uploadable latent textures (`rgba16float` / `rgba32float`)
 * and the register-aligned `4x25` weight texture consumed by `AFNTC_DECODER_WGSL` and `AFNTC_DECODER_GLSL`.
 */
export function packAfntcGpuTextures(decoded: DecodedAfntcTexture): AfntcGpuTexturePack {
  const { header, w1, b1, w2, b2, latents } = decoded;
  const { latentWidth, latentHeight, latentChannels, hiddenDim, inputDim } = header;
  const gridTexels = latentWidth * latentHeight;

  const latentLoFp32 = new Float32Array(gridTexels * 4);
  const latentHiFp32 = new Float32Array(gridTexels * 4);
  const latentLoFp16 = new Uint16Array(gridTexels * 4);
  const latentHiFp16 = new Uint16Array(gridTexels * 4);

  for (let i = 0; i < gridTexels; i += 1) {
    const src = i * latentChannels;
    const dst = i * 4;
    for (let c = 0; c < 4; c += 1) {
      const lo = latents[src + c] ?? 0;
      const hi = latentChannels > 4 ? (latents[src + 4 + c] ?? 0) : 0;
      latentLoFp32[dst + c] = lo;
      latentHiFp32[dst + c] = hi;
      latentLoFp16[dst + c] = float32ToFloat16(lo);
      latentHiFp16[dst + c] = float32ToFloat16(hi);
    }
  }

  // Pack 4x25 RGBA weight texture (zero-padded for compact 4-ch / 8-hidden models)
  const weightTexels = AFNTC_WEIGHT_TEX_WIDTH * AFNTC_WEIGHT_TEX_HEIGHT;
  const weightsFp32 = new Float32Array(weightTexels * 4);
  const setTexel = (col: number, row: number, x: number, y: number, z: number, w: number): void => {
    const idx = (row * AFNTC_WEIGHT_TEX_WIDTH + col) * 4;
    weightsFp32[idx + 0] = x;
    weightsFp32[idx + 1] = y;
    weightsFp32[idx + 2] = z;
    weightsFp32[idx + 3] = w;
  };

  for (let h = 0; h < hiddenDim; h += 1) {
    const r = h * inputDim;
    const z0 = (i: number) => (i < latentChannels ? (w1[r + i] ?? 0) : 0);
    const f0 = (i: number) => w1[r + latentChannels + i] ?? 0;
    setTexel(0, h, z0(0), z0(1), z0(2), z0(3));
    setTexel(1, h, z0(4), z0(5), z0(6), z0(7));
    setTexel(2, h, f0(0), f0(1), f0(2), f0(3));
    setTexel(3, h, b1[h] ?? 0, 0, 0, 0);
  }

  for (let o = 0; o < AFNTC_SCALAR_CHANNELS; o += 1) {
    const r = o * hiddenDim;
    const g = (h: number) => (h < hiddenDim ? (w2[r + h] ?? 0) : 0);
    setTexel(0, 16 + o, g(0), g(1), g(2), g(3));
    setTexel(1, 16 + o, g(4), g(5), g(6), g(7));
    setTexel(2, 16 + o, g(8), g(9), g(10), g(11));
    setTexel(3, 16 + o, g(12), g(13), g(14), g(15));
  }

  setTexel(0, 24, b2[0] ?? 0, b2[1] ?? 0, b2[2] ?? 0, b2[3] ?? 0);
  setTexel(1, 24, b2[4] ?? 0, b2[5] ?? 0, b2[6] ?? 0, b2[7] ?? 0);

  const weightsFp16 = new Uint16Array(weightsFp32.length);
  for (let i = 0; i < weightsFp32.length; i += 1) {
    weightsFp16[i] = float32ToFloat16(weightsFp32[i]!);
  }

  return Object.freeze({
    latentWidth,
    latentHeight,
    latentLoFp16,
    latentHiFp16,
    latentLoFp32,
    latentHiFp32,
    weightWidth: AFNTC_WEIGHT_TEX_WIDTH,
    weightHeight: AFNTC_WEIGHT_TEX_HEIGHT,
    weightsFp16,
    weightsFp32
  });
}

/* -------------------------------------------------------------------------- */
/* WebGPU shader-f16 Detection & Automatic KTX2 / WebP Fallback Resolver      */
/* -------------------------------------------------------------------------- */

/** Detect WebGPU `shader-f16` capability safely from any `GPUAdapter` or `GPUDevice`-like object. */
export function detectWebGpuShaderF16(
  adapterOrDevice?: { readonly features?: { readonly has: (feature: string) => boolean } } | null
): boolean {
  if (!adapterOrDevice || !adapterOrDevice.features || typeof adapterOrDevice.features.has !== "function") {
    return false;
  }
  try {
    return Boolean(adapterOrDevice.features.has("shader-f16"));
  } catch {
    return false;
  }
}

function inferFallbackFormat(fallback: AfntcFallbackMaps | undefined, capabilities: AfntcDeviceCapabilities): "ktx2" | "webp" {
  const ktx2Allowed = capabilities.ktx2 !== false;
  const webpAllowed = capabilities.webp !== false;

  if (fallback?.ktx2Url && ktx2Allowed) return "ktx2";
  if (fallback?.webpUrl && webpAllowed && !fallback?.ktx2Url) return "webp";

  const tex = fallback?.texture as { readonly format?: string; readonly url?: string; readonly id?: string } | undefined;
  const hint = `${tex?.format ?? ""} ${tex?.url ?? ""} ${tex?.id ?? ""}`.toLowerCase();
  if (hint.includes("ktx2") && ktx2Allowed) return "ktx2";
  if (hint.includes("webp") && webpAllowed) return "webp";

  return ktx2Allowed ? "ktx2" : "webp";
}

/**
 * Resolve the honest runtime execution path for a Neural PBR material based on live
 * device capabilities (`shader-f16`, KTX2, WebP, maxAnisotropy) with zero silent no-ops.
 */
export function resolveAfntcRuntimePath(
  capabilities: AfntcDeviceCapabilities,
  options: NeuralPbrOptionsInput | NormalizedNeuralPbrOptions
): AfntcResolvedRuntimePlan {
  const normalized =
    "assetUrl" in options && "aniso" in options && "scale" in options && "hasFallback" in options
      ? options
      : validateNeuralPbrOptions(options);

  const deviceMaxAniso =
    typeof capabilities.maxAnisotropy === "number" && Number.isFinite(capabilities.maxAnisotropy) && capabilities.maxAnisotropy >= 1
      ? Math.min(AFNTC_MAX_ANISO, capabilities.maxAnisotropy)
      : AFNTC_MAX_ANISO;
  const effectiveAniso = Math.min(normalized.aniso, deviceMaxAniso);

  if (capabilities.backend === "cpu") {
    return Object.freeze({
      mode: "cpu-reference",
      usesShaderF16: false,
      effectiveAniso,
      fallbackActive: false,
      fallbackFormat: "none",
      shaderStage: "cpu",
      reason: "CPU reference AF-NTC evaluation requested."
    });
  }

  if (capabilities.backend === "webgpu" && capabilities.shaderF16 === true) {
    return Object.freeze({
      mode: "webgpu-shader-f16",
      usesShaderF16: true,
      effectiveAniso,
      fallbackActive: false,
      fallbackFormat: "none",
      shaderStage: "wgsl-f16",
      reason: "Native WebGPU shader-f16 register-resident 6-tap AF-NTC decoder active."
    });
  }

  // shader-f16 unavailable (either WebGPU without shader-f16 or WebGL2)
  if (normalized.hasFallback && normalized.fallback) {
    const fmt = inferFallbackFormat(normalized.fallback, capabilities);
    const mode: AfntcDecoderMode = fmt === "ktx2" ? "ktx2-fallback" : "webp-fallback";
    return Object.freeze({
      mode,
      usesShaderF16: false,
      effectiveAniso,
      fallbackActive: true,
      fallbackFormat: fmt,
      shaderStage: "glsl-es300",
      reason:
        capabilities.backend === "webgpu"
          ? `WebGPU adapter lacks shader-f16; automatically resolved to ${fmt.toUpperCase()} fallback textures.`
          : `WebGL2 backend lacks WebGPU shader-f16; automatically resolved to ${fmt.toUpperCase()} fallback textures.`,
      fallbackMaps: normalized.fallback
    });
  }

  return Object.freeze({
    mode: "webgl2-fp32-decoder",
    usesShaderF16: false,
    effectiveAniso,
    fallbackActive: true,
    fallbackFormat: "webgl2-fp32",
    shaderStage: "glsl-es300",
    reason:
      capabilities.backend === "webgpu"
        ? "WebGPU adapter lacks shader-f16 and no KTX2/WebP fallback maps were supplied; using FP32 GLSL/portable decoder."
        : "WebGL2 backend running FP32 6-tap AF-NTC decoder (supply fallback KTX2/WebP textures for compressed fallback)."
  });
}

/* -------------------------------------------------------------------------- */
/* Dual-Backend Shaders: WebGPU shader-f16 WGSL + WebGL2 GLSL ES 3.00         */
/* -------------------------------------------------------------------------- */

export const AFNTC_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct AfntcVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> AfntcVertexOutput {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: AfntcVertexOutput;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

/**
 * Native WebGPU `shader-f16` register-resident 6-tap AF-NTC fragment decoder.
 * Decodes all 5 PBR channels (albedo RGB, tangent normal XY->XYZ, roughness, metalness, AO)
 * directly in `vec4<f16>` registers with up to 16x anisotropic footprint conditioning.
 */
export const AFNTC_DECODER_WGSL = /* wgsl */ `enable f16;
/* @aura3d-bindings */

struct AfntcVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

struct AfntcPbrSample {
  albedo: vec3<f32>,
  normal: vec3<f32>,
  roughness: f32,
  metalness: f32,
  ao: f32,
};

fn afntcWrapUv(uv: vec2<f32>, repeatMode: f32) -> vec2<f32> {
  let repeated = fract(uv);
  let clamped = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0));
  return select(clamped, repeated, repeatMode > 0.5);
}

fn afntcDecodePbr(uvRaw: vec2<f32>, duvdx: vec2<f32>, duvdy: vec2<f32>) -> AfntcPbrSample {
  let maxAniso = clamp(aura.u_afntcParams.x, 1.0, 16.0);
  let uvScale = aura.u_afntcParams.yz;
  let repeatMode = aura.u_afntcParams.w;
  let texSize = max(aura.u_afntcGridSize.xy, vec2<f32>(1.0));

  let uv = uvRaw * uvScale;
  let gx = duvdx * uvScale;
  let gy = duvdy * uvScale;
  let lenX = length(gx * texSize);
  let lenY = length(gy * texSize);

  let majorIsX = lenX >= lenY;
  let majorVec = select(gy, gx, majorIsX);
  let majorLen = select(lenY, lenX, majorIsX);
  let minorLen = select(lenX, lenY, majorIsX);
  let anisoRatio = clamp(majorLen / max(minorLen, 0.00001), 1.0, maxAniso);
  let spanScale = min(1.0, maxAniso / max(anisoRatio, 1.0));
  let stepVec = select(vec2<f32>(0.0), majorVec * spanScale, majorLen > 0.0001);

  let tapOffsets = array<f32, 6>(-0.4166667, -0.25, -0.0833333, 0.0833333, 0.25, 0.4166667);
  let tapWeights = array<f16, 6>(0.10h, 0.17h, 0.23h, 0.23h, 0.17h, 0.10h);

  // Register-resident 6-tap anisotropic latent accumulation in FP16
  var z0 = vec4<f16>(0.0h);
  var z1 = vec4<f16>(0.0h);
  for (var tap: i32 = 0; tap < 6; tap = tap + 1) {
    let tapUv = afntcWrapUv(uv + stepVec * tapOffsets[tap], repeatMode);
    let w = tapWeights[tap];
    z0 = z0 + vec4<f16>(textureSampleLevel(u_afntcLatentLoTexture, u_afntcLatentLoSampler, tapUv, 0.0)) * w;
    z1 = z1 + vec4<f16>(textureSampleLevel(u_afntcLatentHiTexture, u_afntcLatentHiSampler, tapUv, 0.0)) * w;
  }

  // Anisotropic footprint-conditioned integrated positional encoding (IPE)
  let footprint = clamp(max(minorLen, majorLen / maxAniso) / max(texSize.x, texSize.y), 0.0, 1.0);
  let atten = f16(exp(-19.739209 * footprint * footprint));
  let baseUv = afntcWrapUv(uv, repeatMode);
  let tau = 6.2831853;
  let x2 = vec4<f16>(
    f16(sin(baseUv.x * tau)) * atten,
    f16(cos(baseUv.x * tau)) * atten,
    f16(sin(baseUv.y * tau)) * atten,
    f16(cos(baseUv.y * tau)) * atten
  );

  // Layer 1 (12 -> 16) in 4 vec4<f16> registers with LeakyReLU(0.125)
  var hRegs: array<vec4<f16>, 4>;
  for (var grp: i32 = 0; grp < 4; grp = grp + 1) {
    var acc = vec4<f16>(0.0h);
    for (var lane: i32 = 0; lane < 4; lane = lane + 1) {
      let row = grp * 4 + lane;
      let w0 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(0, row), 0));
      let w1 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(1, row), 0));
      let w2 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(2, row), 0));
      let b  = f16(textureLoad(u_afntcWeightsTexture, vec2<i32>(3, row), 0).x);
      let pre = dot(w0, z0) + dot(w1, z1) + dot(w2, x2) + b;
      acc[lane] = select(pre * 0.125h, pre, pre > 0.0h);
    }
    hRegs[grp] = acc;
  }

  // Layer 2 (16 -> 8) in 2 vec4<f16> registers producing simultaneous 5-channel PBR
  let b2Lo = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(0, 24), 0));
  let b2Hi = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(1, 24), 0));
  var outLo = vec4<f16>(0.0h);
  var outHi = vec4<f16>(0.0h);

  for (var o: i32 = 0; o < 4; o = o + 1) {
    let rLo = 16 + o;
    let wl0 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(0, rLo), 0));
    let wl1 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(1, rLo), 0));
    let wl2 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(2, rLo), 0));
    let wl3 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(3, rLo), 0));
    outLo[o] = clamp(
      dot(wl0, hRegs[0]) + dot(wl1, hRegs[1]) + dot(wl2, hRegs[2]) + dot(wl3, hRegs[3]) + b2Lo[o],
      0.0h,
      1.0h
    );

    let rHi = 20 + o;
    let wh0 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(0, rHi), 0));
    let wh1 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(1, rHi), 0));
    let wh2 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(2, rHi), 0));
    let wh3 = vec4<f16>(textureLoad(u_afntcWeightsTexture, vec2<i32>(3, rHi), 0));
    outHi[o] = clamp(
      dot(wh0, hRegs[0]) + dot(wh1, hRegs[1]) + dot(wh2, hRegs[2]) + dot(wh3, hRegs[3]) + b2Hi[o],
      0.0h,
      1.0h
    );
  }

  let nxy = vec2<f32>(f32(outLo.w), f32(outHi.x)) * 2.0 - vec2<f32>(1.0);
  let nz = sqrt(max(0.0, 1.0 - dot(nxy, nxy)));

  var pbr: AfntcPbrSample;
  pbr.albedo = vec3<f32>(f32(outLo.x), f32(outLo.y), f32(outLo.z));
  pbr.normal = normalize(vec3<f32>(nxy.x, nxy.y, nz));
  pbr.roughness = clamp(f32(outHi.y), 0.04, 1.0);
  pbr.metalness = clamp(f32(outHi.z), 0.0, 1.0);
  pbr.ao = clamp(f32(outHi.w), 0.0, 1.0);
  return pbr;
}

@fragment fn fs_main(input: AfntcVertexOutput) -> @location(0) vec4<f32> {
  let duvdx = dpdx(input.vUv);
  let duvdy = dpdy(input.vUv);
  let pbr = afntcDecodePbr(input.vUv, duvdx, duvdy);

  let Ngeom = normalize(input.vWorldNormal);
  let up = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(Ngeom.y) < 0.99);
  let T = normalize(cross(up, Ngeom));
  let B = cross(Ngeom, T);
  let N = normalize(T * pbr.normal.x + B * pbr.normal.y + Ngeom * pbr.normal.z);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let L = normalize(vec3<f32>(0.45, 0.82, 0.35));
  let H = normalize(V + L);

  let ndotl = max(dot(N, L), 0.0);
  let ndotv = max(dot(N, V), 0.001);
  let ndoth = max(dot(N, H), 0.0);
  let vdoth = max(dot(V, H), 0.0);

  let a = pbr.roughness * pbr.roughness;
  let a2 = a * a;
  let denom = ndoth * ndoth * (a2 - 1.0) + 1.0;
  let D = a2 / max(3.14159265 * denom * denom, 0.0001);
  let k = ((pbr.roughness + 1.0) * (pbr.roughness + 1.0)) * 0.125;
  let gv = ndotv / (ndotv * (1.0 - k) + k);
  let gl = ndotl / (ndotl * (1.0 - k) + k);
  let F0 = mix(vec3<f32>(0.04), pbr.albedo, pbr.metalness);
  let F = F0 + (vec3<f32>(1.0) - F0) * pow(1.0 - vdoth, 5.0);

  let spec = (D * gv * gl * F) / max(4.0 * ndotv * ndotl, 0.001);
  let kD = (vec3<f32>(1.0) - F) * (1.0 - pbr.metalness);
  let direct = (kD * pbr.albedo / 3.14159265 + spec) * ndotl * 2.4;
  let hemi = mix(vec3<f32>(0.12, 0.13, 0.15), vec3<f32>(0.38, 0.42, 0.48), N.y * 0.5 + 0.5);
  let ambient = pbr.albedo * hemi * pbr.ao;
  return vec4<f32>(direct + ambient, 1.0);
}
`;

export const AFNTC_VERTEX_GLSL_BODY = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const AFNTC_DECODER_GLSL_BODY = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
out vec4 outColor;

struct AfntcPbrSample {
  vec3 albedo;
  vec3 normal;
  float roughness;
  float metalness;
  float ao;
};

vec2 afntcWrapUv(vec2 uv, float repeatMode) {
  return repeatMode > 0.5 ? fract(uv) : clamp(uv, vec2(0.0), vec2(1.0));
}

AfntcPbrSample afntcDecodePbr(vec2 uvRaw, vec2 duvdx, vec2 duvdy) {
  float maxAniso = clamp(u_afntcParams.x, 1.0, 16.0);
  vec2 uvScale = u_afntcParams.yz;
  float repeatMode = u_afntcParams.w;
  vec2 texSize = max(u_afntcGridSize.xy, vec2(1.0));

  vec2 uv = uvRaw * uvScale;
  vec2 gx = duvdx * uvScale;
  vec2 gy = duvdy * uvScale;
  float lenX = length(gx * texSize);
  float lenY = length(gy * texSize);

  bool majorIsX = lenX >= lenY;
  vec2 majorVec = majorIsX ? gx : gy;
  float majorLen = majorIsX ? lenX : lenY;
  float minorLen = majorIsX ? lenY : lenX;
  float anisoRatio = clamp(majorLen / max(minorLen, 0.00001), 1.0, maxAniso);
  float spanScale = min(1.0, maxAniso / max(anisoRatio, 1.0));
  vec2 stepVec = majorLen > 0.0001 ? majorVec * spanScale : vec2(0.0);

  float tapOffsets[6] = float[6](-0.4166667, -0.25, -0.0833333, 0.0833333, 0.25, 0.4166667);
  float tapWeights[6] = float[6](0.10, 0.17, 0.23, 0.23, 0.17, 0.10);

  vec4 z0 = vec4(0.0);
  vec4 z1 = vec4(0.0);
  for (int tap = 0; tap < 6; tap++) {
    vec2 tapUv = afntcWrapUv(uv + stepVec * tapOffsets[tap], repeatMode);
    float w = tapWeights[tap];
    z0 += textureLod(u_afntcLatentLo, tapUv, 0.0) * w;
    z1 += textureLod(u_afntcLatentHi, tapUv, 0.0) * w;
  }

  float footprint = clamp(max(minorLen, majorLen / maxAniso) / max(texSize.x, texSize.y), 0.0, 1.0);
  float atten = exp(-19.739209 * footprint * footprint);
  vec2 baseUv = afntcWrapUv(uv, repeatMode);
  float tau = 6.2831853;
  vec4 x2 = vec4(
    sin(baseUv.x * tau) * atten,
    cos(baseUv.x * tau) * atten,
    sin(baseUv.y * tau) * atten,
    cos(baseUv.y * tau) * atten
  );

  vec4 hRegs[4];
  for (int grp = 0; grp < 4; grp++) {
    vec4 acc = vec4(0.0);
    for (int lane = 0; lane < 4; lane++) {
      int row = grp * 4 + lane;
      vec4 w0 = texelFetch(u_afntcWeights, ivec2(0, row), 0);
      vec4 w1 = texelFetch(u_afntcWeights, ivec2(1, row), 0);
      vec4 w2 = texelFetch(u_afntcWeights, ivec2(2, row), 0);
      float b = texelFetch(u_afntcWeights, ivec2(3, row), 0).x;
      float pre = dot(w0, z0) + dot(w1, z1) + dot(w2, x2) + b;
      float act = pre > 0.0 ? pre : pre * 0.125;
      if (lane == 0) acc.x = act;
      else if (lane == 1) acc.y = act;
      else if (lane == 2) acc.z = act;
      else acc.w = act;
    }
    hRegs[grp] = acc;
  }

  vec4 b2Lo = texelFetch(u_afntcWeights, ivec2(0, 24), 0);
  vec4 b2Hi = texelFetch(u_afntcWeights, ivec2(1, 24), 0);
  vec4 outLo = vec4(0.0);
  vec4 outHi = vec4(0.0);

  for (int o = 0; o < 4; o++) {
    int rLo = 16 + o;
    vec4 wl0 = texelFetch(u_afntcWeights, ivec2(0, rLo), 0);
    vec4 wl1 = texelFetch(u_afntcWeights, ivec2(1, rLo), 0);
    vec4 wl2 = texelFetch(u_afntcWeights, ivec2(2, rLo), 0);
    vec4 wl3 = texelFetch(u_afntcWeights, ivec2(3, rLo), 0);
    float vLo = clamp(
      dot(wl0, hRegs[0]) + dot(wl1, hRegs[1]) + dot(wl2, hRegs[2]) + dot(wl3, hRegs[3]) + b2Lo[o],
      0.0,
      1.0
    );
    if (o == 0) outLo.x = vLo;
    else if (o == 1) outLo.y = vLo;
    else if (o == 2) outLo.z = vLo;
    else outLo.w = vLo;

    int rHi = 20 + o;
    vec4 wh0 = texelFetch(u_afntcWeights, ivec2(0, rHi), 0);
    vec4 wh1 = texelFetch(u_afntcWeights, ivec2(1, rHi), 0);
    vec4 wh2 = texelFetch(u_afntcWeights, ivec2(2, rHi), 0);
    vec4 wh3 = texelFetch(u_afntcWeights, ivec2(3, rHi), 0);
    float vHi = clamp(
      dot(wh0, hRegs[0]) + dot(wh1, hRegs[1]) + dot(wh2, hRegs[2]) + dot(wh3, hRegs[3]) + b2Hi[o],
      0.0,
      1.0
    );
    if (o == 0) outHi.x = vHi;
    else if (o == 1) outHi.y = vHi;
    else if (o == 2) outHi.z = vHi;
    else outHi.w = vHi;
  }

  vec2 nxy = vec2(outLo.w, outHi.x) * 2.0 - vec2(1.0);
  float nz = sqrt(max(0.0, 1.0 - dot(nxy, nxy)));

  AfntcPbrSample pbr;
  pbr.albedo = outLo.xyz;
  pbr.normal = normalize(vec3(nxy, nz));
  pbr.roughness = clamp(outHi.y, 0.04, 1.0);
  pbr.metalness = clamp(outHi.z, 0.0, 1.0);
  pbr.ao = clamp(outHi.w, 0.0, 1.0);
  return pbr;
}

void main() {
  vec2 duvdx = dFdx(vUv);
  vec2 duvdy = dFdy(vUv);
  AfntcPbrSample pbr = afntcDecodePbr(vUv, duvdx, duvdy);

  vec3 Ngeom = normalize(vWorldNormal);
  vec3 up = abs(Ngeom.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(up, Ngeom));
  vec3 B = cross(Ngeom, T);
  vec3 N = normalize(T * pbr.normal.x + B * pbr.normal.y + Ngeom * pbr.normal.z);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(vec3(0.45, 0.82, 0.35));
  vec3 H = normalize(V + L);

  float ndotl = max(dot(N, L), 0.0);
  float ndotv = max(dot(N, V), 0.001);
  float ndoth = max(dot(N, H), 0.0);
  float vdoth = max(dot(V, H), 0.0);

  float a = pbr.roughness * pbr.roughness;
  float a2 = a * a;
  float denom = ndoth * ndoth * (a2 - 1.0) + 1.0;
  float D = a2 / max(3.14159265 * denom * denom, 0.0001);
  float k = ((pbr.roughness + 1.0) * (pbr.roughness + 1.0)) * 0.125;
  float gv = ndotv / (ndotv * (1.0 - k) + k);
  float gl = ndotl / (ndotl * (1.0 - k) + k);
  vec3 F0 = mix(vec3(0.04), pbr.albedo, pbr.metalness);
  vec3 F = F0 + (vec3(1.0) - F0) * pow(1.0 - vdoth, 5.0);

  vec3 spec = (D * gv * gl * F) / max(4.0 * ndotv * ndotl, 0.001);
  vec3 kD = (vec3(1.0) - F) * (1.0 - pbr.metalness);
  vec3 direct = (kD * pbr.albedo / 3.14159265 + spec) * ndotl * 2.4;
  vec3 hemi = mix(vec3(0.12, 0.13, 0.15), vec3(0.38, 0.42, 0.48), N.y * 0.5 + 0.5);
  vec3 ambient = pbr.albedo * hemi * pbr.ao;
  outColor = vec4(direct + ambient, 1.0);
}
`;

/** Standalone GLSL ES 3.00 vertex shader directly valid in WebGL2 & glslangValidator. */
export const AFNTC_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
${AFNTC_VERTEX_GLSL_BODY}`;

/** Standalone GLSL ES 3.00 fragment decoder/fallback shader directly valid in WebGL2 & glslangValidator. */
export const AFNTC_DECODER_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform vec4 u_afntcParams;
uniform vec4 u_afntcGridSize;
uniform vec4 u_afntcFallbackFlags;
uniform sampler2D u_afntcLatentLo;
uniform sampler2D u_afntcLatentHi;
uniform sampler2D u_afntcWeights;
${AFNTC_DECODER_GLSL_BODY}`;

/* -------------------------------------------------------------------------- */
/* Shader Spec Factory                                                        */
/* -------------------------------------------------------------------------- */

/** Build a paired WebGPU (`shader-f16`) + WebGL2 (`GLSL ES 3.00`) shader spec for `material.neuralPBR(...)`. */
export function createNeuralPbrShaderSpec(options: NeuralPbrOptionsInput): AfntcShaderSpec {
  const normalized = validateNeuralPbrOptions(options);
  const webgpuF16Plan = resolveAfntcRuntimePath(
    { backend: "webgpu", shaderF16: true, ktx2: true, webp: true, maxAnisotropy: AFNTC_MAX_ANISO },
    normalized
  );
  const fallbackPlan = resolveAfntcRuntimePath(
    { backend: "webgpu", shaderF16: false, ktx2: true, webp: true, maxAnisotropy: AFNTC_MAX_ANISO },
    normalized
  );

  const uniforms: Readonly<Record<string, AfntcUniformSpec>> = Object.freeze({
    u_afntcParams: Object.freeze({
      type: "vec4" as const,
      value: Object.freeze([normalized.aniso, normalized.scale[0], normalized.scale[1], 1])
    }),
    u_afntcGridSize: Object.freeze({
      type: "vec4" as const,
      value: Object.freeze([256, 256, 32, 32])
    }),
    u_afntcFallbackFlags: Object.freeze({
      type: "vec4" as const,
      value: Object.freeze([
        normalized.hasFallback ? 1 : 0,
        normalized.fallback?.texture ? 1 : 0,
        normalized.fallback?.normal ? 1 : 0,
        normalized.fallback?.roughnessMap ? 1 : 0
      ])
    }),
    u_afntcLatentLo: Object.freeze({ type: "texture2d" as const, colorSpace: "linear" as const }),
    u_afntcLatentHi: Object.freeze({ type: "texture2d" as const, colorSpace: "linear" as const }),
    u_afntcWeights: Object.freeze({ type: "texture2d" as const, colorSpace: "linear" as const })
  });

  return Object.freeze({
    id: "neural-pbr-afntc",
    glsl: Object.freeze({
      vertex: AFNTC_VERTEX_GLSL_BODY,
      fragment: AFNTC_DECODER_GLSL_BODY
    }),
    standaloneGlsl: Object.freeze({
      vertex: AFNTC_VERTEX_GLSL,
      fragment: AFNTC_DECODER_GLSL
    }),
    wgsl: Object.freeze({
      vertex: AFNTC_VERTEX_WGSL,
      fragment: AFNTC_DECODER_WGSL
    }),
    uniforms,
    metadata: Object.freeze({
      format: "afntc" as const,
      channels: AFNTC_PBR_CHANNELS,
      scalarChannels: AFNTC_SCALAR_CHANNELS,
      assetUrl: normalized.assetUrl,
      ...(normalized.assetId !== undefined ? { assetId: normalized.assetId } : {}),
      ...(normalized.assetSha256 !== undefined ? { assetSha256: normalized.assetSha256 } : {}),
      aniso: normalized.aniso,
      scale: normalized.scale,
      hasFallback: normalized.hasFallback,
      webgpuF16Plan,
      fallbackPlan
    })
  });
}
