/**
 * Aura3D 6.4.2 — CLI command for AF-NTC Neural PBR Texture Compression:
 *   `aura3d assets compress <input> --format afntc --out <file.afntc> [--verify] [--admit --name <id>]`
 *
 * Compresses 5-channel PBR material packs (albedo RGB, normal XY, roughness, metalness, AO)
 * into compact `.afntc` binary containers (`<= 25%` of packed BC7 baseline), computes SHA-256
 * digests, reports compression ratios, performs optional round-trip PSNR & footer verification,
 * and supports direct admission into `aura.assets.json`.
 */

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { DEFAULT_AURA_ASSET_MANIFEST } from "../asset-constants.js";
import type { AuraCliAssetEntry, AuraCliAssetManifest } from "../asset-core-types.js";
import { readAssetManifest, writeAssetManifest } from "../asset-manifest.js";

export interface AfntcCliEncodeInput {
  readonly width: number;
  readonly height: number;
  readonly data?: Float32Array;
  readonly albedo?: Float32Array | Uint8Array;
  readonly normal?: Float32Array | Uint8Array;
  readonly roughness?: Float32Array | Uint8Array;
  readonly metalness?: Float32Array | Uint8Array;
  readonly ao?: Float32Array | Uint8Array;
}

export interface AfntcCliEncodeOptions {
  readonly latentWidth?: number;
  readonly latentHeight?: number;
  readonly latentChannels?: 4 | 8;
  readonly hiddenDim?: 8 | 16;
  readonly maxAniso?: number;
  readonly iterations?: number;
  readonly learningRate?: number;
  readonly wrapMode?: "clamp" | "repeat";
  readonly seed?: number;
}

export interface AfntcCliChannelPsnr {
  readonly overall: number;
  readonly albedo: number;
  readonly normal: number;
  readonly roughness: number;
  readonly metalness: number;
  readonly ao: number;
  readonly mse: number;
}

export interface AfntcCliHeader {
  readonly magic: string;
  readonly version: number;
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
  readonly footerByteOffset: number;
  readonly encodedPsnrDb: number;
  readonly bc7BaselineRatio: number;
  readonly totalBytes: number;
}

export interface AfntcCliEncodeResult {
  readonly bytes: Uint8Array;
  readonly header: AfntcCliHeader;
  readonly sha256Hex: string;
  readonly crc32: number;
  readonly bc7BaselineBytes: number;
  readonly rawBaselineBytes: number;
  readonly bc7Ratio: number;
  readonly rawRatio: number;
  readonly psnr: AfntcCliChannelPsnr;
}

export interface AfntcCliIntegrityResult {
  readonly valid: boolean;
  readonly crc32Valid: boolean;
  readonly sha256Valid: boolean;
  readonly expectedCrc32: number;
  readonly actualCrc32: number;
  readonly expectedSha256Hex: string;
  readonly actualSha256Hex: string;
}

export interface AfntcCliCodec {
  readonly encodeAfntcBuffer: (input: AfntcCliEncodeInput, options?: AfntcCliEncodeOptions) => AfntcCliEncodeResult;
  readonly decodeAfntcHeader: (bytes: Uint8Array | ArrayBuffer) => AfntcCliHeader;
  readonly decodeAfntcBuffer: (bytes: Uint8Array | ArrayBuffer, options?: { readonly verifyIntegrity?: boolean }) => unknown;
  readonly verifyAfntcIntegrity: (bytes: Uint8Array | ArrayBuffer) => AfntcCliIntegrityResult;
  readonly computeAfntcPsnr: (target: Float32Array, decoded: unknown) => AfntcCliChannelPsnr;
  readonly computeBc7BaselineBytes: (width: number, height: number) => number;
  readonly computeRawPbrBaselineBytes: (width: number, height: number) => number;
}

export interface CompressAfntcIo {
  readonly cwd?: string;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
  readonly codec?: AfntcCliCodec;
}

export interface AfntcManifestAdmissionResult {
  readonly manifestPath: string;
  readonly assetId: string;
  readonly outputPath: string;
  readonly url: string;
  readonly integrityDigest: string;
  readonly sizeBytes: number;
}

export interface CompressAfntcReport {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly inputPath: string;
  readonly outputPath: string;
  readonly format: "afntc";
  readonly width: number;
  readonly height: number;
  readonly latentWidth: number;
  readonly latentHeight: number;
  readonly compressedBytes: number;
  readonly bc7BaselineBytes: number;
  readonly rawBaselineBytes: number;
  readonly bc7Ratio: number;
  readonly rawRatio: number;
  readonly fileSha256: string;
  readonly payloadSha256: string;
  readonly integrityDigest: string;
  readonly crc32: number;
  readonly encodedPsnrDb: number;
  readonly verified: boolean;
  readonly verification?: {
    readonly integrityValid: boolean;
    readonly crc32Valid: boolean;
    readonly sha256Valid: boolean;
    readonly roundTripPsnrDb: number;
    readonly channelPsnrDb: {
      readonly albedo: number;
      readonly normal: number;
      readonly roughness: number;
      readonly metalness: number;
      readonly ao: number;
    };
  };
  readonly manifestAdmission?: AfntcManifestAdmissionResult;
  readonly stdout: string;
  readonly stderr: string;
}

export const COMPRESS_AFNTC_USAGE =
  "aura3d assets compress <input> --format afntc --out <file.afntc> [--verify] [--aniso 1..16] [--latent-width N] [--latent-height N] [--iterations N] [--wrap clamp|repeat] [--min-psnr dB] [--admit --name <id> --project-dir <dir>] [--json]";

/* -------------------------------------------------------------------------- */
/* Codec Resolution (@aura3d/rendering primary + spec-identical built-in)     */
/* -------------------------------------------------------------------------- */

const HEADER_BYTES = 64;
const FOOTER_BYTES = 36;
const SCALAR_CHANNELS = 8;
const LEAKY_SLOPE = 0.125;
const TWO_PI = Math.PI * 2;

function f32ToF16(value: number): number {
  if (!Number.isFinite(value)) {
    if (Number.isNaN(value)) return 0x0000;
    return value < 0 ? 0xfbff : 0x7bff;
  }
  const sign = value < 0 || Object.is(value, -0) ? 0x8000 : 0x0000;
  const abs = Math.abs(value);
  if (abs === 0) return sign;
  if (abs >= 65504) return sign | 0x7bff;
  if (abs < 6.103515625e-5) {
    const mant = Math.round(abs * 16777216);
    if (mant >= 1024) return sign | 0x0400;
    return sign | (mant & 0x03ff);
  }
  const exp = Math.floor(Math.log2(abs));
  const scaled = abs / Math.pow(2, exp) - 1.0;
  let mant = Math.round(scaled * 1024);
  let biased = exp + 15;
  if (mant >= 1024) {
    mant = 0;
    biased += 1;
  }
  if (biased >= 31) return sign | 0x7bff;
  return sign | ((biased & 0x1f) << 10) | (mant & 0x03ff);
}

function f16ToF32(bits: number): number {
  const s = (bits & 0x8000) !== 0 ? -1 : 1;
  const e = (bits >>> 10) & 0x1f;
  const m = bits & 0x03ff;
  if (e === 0) return m === 0 ? (s < 0 ? -0 : 0) : s * (m / 16777216);
  if (e === 31) return m === 0 ? s * Infinity : Number.NaN;
  return s * Math.pow(2, e - 15) * (1 + m / 1024);
}

function crc32Bytes(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function sha256Buffer(bytes: Uint8Array): Uint8Array {
  const digest = createHash("sha256").update(bytes).digest();
  return new Uint8Array(digest.buffer, digest.byteOffset, digest.byteLength);
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function builtinBc7Baseline(width: number, height: number): number {
  return Math.ceil(width / 4) * Math.ceil(height / 4) * 16 * 3;
}

function builtinRawBaseline(width: number, height: number): number {
  return width * height * SCALAR_CHANNELS;
}

function createBuiltinAfntcCodec(): AfntcCliCodec {
  const mulberry = (seed: number) => {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  const sampleBilin = (
    lat: Float32Array,
    gw: number,
    gh: number,
    lc: number,
    u: number,
    v: number,
    repeat: boolean,
    out: Float32Array
  ) => {
    let x0: number;
    let x1: number;
    let y0: number;
    let y1: number;
    let fx: number;
    let fy: number;
    if (repeat) {
      const gx = (((u % 1) + 1) % 1) * gw - 0.5;
      const gy = (((v % 1) + 1) % 1) * gh - 0.5;
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);
      fx = gx - ix;
      fy = gy - iy;
      x0 = ((ix % gw) + gw) % gw;
      x1 = (x0 + 1) % gw;
      y0 = ((iy % gh) + gh) % gh;
      y1 = (y0 + 1) % gh;
    } else {
      const gx = clamp01(u) * (gw - 1);
      const gy = clamp01(v) * (gh - 1);
      x0 = Math.min(gw - 1, Math.floor(gx));
      y0 = Math.min(gh - 1, Math.floor(gy));
      x1 = Math.min(gw - 1, x0 + 1);
      y1 = Math.min(gh - 1, y0 + 1);
      fx = gx - x0;
      fy = gy - y0;
    }
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    const i00 = (y0 * gw + x0) * lc;
    const i10 = (y0 * gw + x1) * lc;
    const i01 = (y1 * gw + x0) * lc;
    const i11 = (y1 * gw + x1) * lc;
    for (let c = 0; c < lc; c += 1) {
      out[c] = lat[i00 + c]! * w00 + lat[i10 + c]! * w10 + lat[i01 + c]! * w01 + lat[i11 + c]! * w11;
    }
    return { x0, x1, y0, y1, w00, w10, w01, w11 };
  };

  interface BuiltinDecoded {
    readonly header: AfntcCliHeader & { readonly wrapRepeat: boolean };
    readonly w1: Float32Array;
    readonly b1: Float32Array;
    readonly w2: Float32Array;
    readonly b2: Float32Array;
    readonly latents: Float32Array;
    readonly crc32: number;
    readonly sha256Hex: string;
  }

  const decodeHeader = (input: Uint8Array | ArrayBuffer): AfntcCliHeader & { readonly wrapRepeat: boolean } => {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.byteLength < HEADER_BYTES + FOOTER_BYTES) {
      throw new RangeError(`AF-NTC: buffer too small (${bytes.byteLength} bytes).`);
    }
    const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
    if (magic !== "AFNT") throw new RangeError(`AF-NTC: invalid magic "${magic}".`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = view.getUint16(4, true);
    if (version !== 1) throw new RangeError(`AF-NTC: unsupported version ${version}.`);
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
    const footerByteOffset = view.getUint32(48, true);
    const encodedPsnrDb = view.getFloat32(52, true);
    const bc7BaselineRatio = view.getFloat32(56, true);
    return {
      magic,
      version,
      wrapRepeat: (flags & 1) !== 0,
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
      footerByteOffset,
      encodedPsnrDb,
      bc7BaselineRatio,
      totalBytes: footerByteOffset + FOOTER_BYTES
    };
  };

  const verifyIntegrity = (input: Uint8Array | ArrayBuffer): AfntcCliIntegrityResult => {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const header = decodeHeader(bytes);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const expectedCrc32 = view.getUint32(header.footerByteOffset, true);
    const expectedSha256Hex = Buffer.from(bytes.subarray(header.footerByteOffset + 4, header.footerByteOffset + 36)).toString("hex");
    const payload = bytes.subarray(0, header.footerByteOffset);
    const actualCrc32 = crc32Bytes(payload);
    const actualSha256Hex = createHash("sha256").update(payload).digest("hex");
    const crc32Valid = expectedCrc32 === actualCrc32;
    const sha256Valid = expectedSha256Hex === actualSha256Hex;
    return {
      valid: crc32Valid && sha256Valid,
      crc32Valid,
      sha256Valid,
      expectedCrc32,
      actualCrc32,
      expectedSha256Hex,
      actualSha256Hex
    };
  };

  const decodeBuffer = (input: Uint8Array | ArrayBuffer, options?: { readonly verifyIntegrity?: boolean }): BuiltinDecoded => {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const header = decodeHeader(bytes);
    const integrity = verifyIntegrity(bytes);
    if (options?.verifyIntegrity !== false && !integrity.valid) {
      throw new RangeError("AF-NTC: integrity verification failed.");
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const mlpByteOffset = view.getUint32(32, true);
    const mlpByteLength = view.getUint32(36, true);
    const latentByteOffset = view.getUint32(40, true);
    const latentByteLength = view.getUint32(44, true);

    const w1Len = header.hiddenDim * header.inputDim;
    const b1Len = header.hiddenDim;
    const w2Len = header.scalarChannels * header.hiddenDim;
    const b2Len = header.scalarChannels;
    const w1 = new Float32Array(w1Len);
    const b1 = new Float32Array(b1Len);
    const w2 = new Float32Array(w2Len);
    const b2 = new Float32Array(b2Len);

    let off = mlpByteOffset;
    for (let i = 0; i < w1Len; i += 1, off += 2) w1[i] = f16ToF32(view.getUint16(off, true));
    for (let i = 0; i < b1Len; i += 1, off += 2) b1[i] = f16ToF32(view.getUint16(off, true));
    for (let i = 0; i < w2Len; i += 1, off += 2) w2[i] = f16ToF32(view.getUint16(off, true));
    for (let i = 0; i < b2Len; i += 1, off += 2) b2[i] = f16ToF32(view.getUint16(off, true));
    if (off - mlpByteOffset !== mlpByteLength) throw new RangeError("AF-NTC: unexpected MLP section size.");

    const latCount = latentByteLength / 2;
    const latents = new Float32Array(latCount);
    for (let i = 0; i < latCount; i += 1) {
      latents[i] = f16ToF32(view.getUint16(latentByteOffset + i * 2, true));
    }
    return {
      header,
      w1,
      b1,
      w2,
      b2,
      latents,
      crc32: integrity.actualCrc32,
      sha256Hex: integrity.actualSha256Hex
    };
  };

  const computePsnr = (target: Float32Array, rawDecoded: unknown): AfntcCliChannelPsnr => {
    const dec = rawDecoded as BuiltinDecoded;
    const { width, height, latentWidth, latentHeight, latentChannels, hiddenDim, inputDim, wrapRepeat } = dec.header;
    const texels = width * height;
    const inp = new Float32Array(inputDim);
    const hid = new Float32Array(hiddenDim);
    const out = new Float32Array(SCALAR_CHANNELS);
    let sseTotal = 0;
    let sseA = 0;
    let sseN = 0;
    let sseR = 0;
    let sseM = 0;
    let sseO = 0;
    for (let y = 0; y < height; y += 1) {
      const v = height > 1 ? y / (height - 1) : 0.5;
      for (let x = 0; x < width; x += 1) {
        const u = width > 1 ? x / (width - 1) : 0.5;
        sampleBilin(dec.latents, latentWidth, latentHeight, latentChannels, u, v, wrapRepeat, inp);
        inp[latentChannels + 0] = Math.sin(TWO_PI * u);
        inp[latentChannels + 1] = Math.cos(TWO_PI * u);
        inp[latentChannels + 2] = Math.sin(TWO_PI * v);
        inp[latentChannels + 3] = Math.cos(TWO_PI * v);
        for (let h = 0; h < hiddenDim; h += 1) {
          let sum = dec.b1[h]!;
          const row = h * inputDim;
          for (let i = 0; i < inputDim; i += 1) sum += dec.w1[row + i]! * inp[i]!;
          hid[h] = sum > 0 ? sum : sum * LEAKY_SLOPE;
        }
        for (let o = 0; o < SCALAR_CHANNELS; o += 1) {
          let sum = dec.b2[o]!;
          const row = o * hiddenDim;
          for (let h = 0; h < hiddenDim; h += 1) sum += dec.w2[row + h]! * hid[h]!;
          out[o] = clamp01(sum);
        }
        const base = (y * width + x) * SCALAR_CHANNELS;
        const d0 = out[0]! - target[base + 0]!;
        const d1 = out[1]! - target[base + 1]!;
        const d2 = out[2]! - target[base + 2]!;
        const d3 = out[3]! - target[base + 3]!;
        const d4 = out[4]! - target[base + 4]!;
        const d5 = out[5]! - target[base + 5]!;
        const d6 = out[6]! - target[base + 6]!;
        const d7 = out[7]! - target[base + 7]!;
        const aErr = d0 * d0 + d1 * d1 + d2 * d2;
        const nErr = d3 * d3 + d4 * d4;
        sseA += aErr;
        sseN += nErr;
        sseR += d5 * d5;
        sseM += d6 * d6;
        sseO += d7 * d7;
        sseTotal += aErr + nErr + d5 * d5 + d6 * d6 + d7 * d7;
      }
    }
    const psnr = (mse: number) => (mse <= 1e-12 ? 120.0 : -10 * Math.log10(mse));
    const mse = sseTotal / (texels * SCALAR_CHANNELS);
    return {
      overall: psnr(mse),
      albedo: psnr(sseA / (texels * 3)),
      normal: psnr(sseN / (texels * 2)),
      roughness: psnr(sseR / texels),
      metalness: psnr(sseM / texels),
      ao: psnr(sseO / texels),
      mse
    };
  };

  const encodeBuffer = (input: AfntcCliEncodeInput, options: AfntcCliEncodeOptions = {}): AfntcCliEncodeResult => {
    const { width, height } = input;
    const texels = width * height;
    const target = input.data ?? packSplitInputToFloat32(input);
    const bc7BaselineBytes = builtinBc7Baseline(width, height);
    const rawBaselineBytes = builtinRawBaseline(width, height);
    const small = bc7BaselineBytes < 6000;
    const latentChannels: 4 | 8 = options.latentChannels ?? (small ? 4 : 8);
    const hiddenDim: 8 | 16 = options.hiddenDim ?? (small ? 8 : 16);
    const inputDim = latentChannels + 4;
    const maxAniso = Math.round(options.maxAniso ?? 16);
    const repeat = options.wrapMode === "repeat";
    const iterations = Math.max(0, Math.round(options.iterations ?? 70));
    const baseLr = options.learningRate ?? 0.032;

    const mlpParams = hiddenDim * inputDim + hiddenDim + SCALAR_CHANNELS * hiddenDim + SCALAR_CHANNELS;
    const fixedBytes = HEADER_BYTES + mlpParams * 2 + FOOTER_BYTES;
    let lw: number;
    let lh: number;
    if (options.latentWidth !== undefined || options.latentHeight !== undefined) {
      lw = options.latentWidth ?? Math.max(2, Math.round((options.latentHeight! * width) / height));
      lh = options.latentHeight ?? Math.max(2, Math.round((options.latentWidth! * height) / width));
    } else {
      const budget = Math.floor(bc7BaselineBytes * 0.22);
      const avail = Math.max(4 * 4 * latentChannels * 2, budget - fixedBytes);
      const maxT = Math.max(4, Math.floor(avail / (latentChannels * 2)));
      const aspect = width / height;
      lw = Math.max(2, Math.min(Math.floor(Math.sqrt(maxT * aspect)), Math.max(2, Math.ceil(width / 4))));
      lh = Math.max(2, Math.min(Math.floor(Math.sqrt(maxT / aspect)), Math.max(2, Math.ceil(height / 4))));
      while (lw * lh > maxT && (lw > 2 || lh > 2)) {
        if (lw >= lh && lw > 2) lw -= 1;
        else if (lh > 2) lh -= 1;
        else break;
      }
    }

    const latents = new Float32Array(lw * lh * latentChannels);
    for (let gy = 0; gy < lh; gy += 1) {
      const v = repeat ? (gy + 0.5) / lh : lh > 1 ? gy / (lh - 1) : 0.5;
      const py = v * (height - 1);
      const y0 = Math.floor(py);
      const y1 = Math.min(height - 1, y0 + 1);
      const fy = py - y0;
      for (let gx = 0; gx < lw; gx += 1) {
        const u = repeat ? (gx + 0.5) / lw : lw > 1 ? gx / (lw - 1) : 0.5;
        const px = u * (width - 1);
        const x0 = Math.floor(px);
        const x1 = Math.min(width - 1, x0 + 1);
        const fx = px - x0;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        const t00 = (y0 * width + x0) * SCALAR_CHANNELS;
        const t10 = (y0 * width + x1) * SCALAR_CHANNELS;
        const t01 = (y1 * width + x0) * SCALAR_CHANNELS;
        const t11 = (y1 * width + x1) * SCALAR_CHANNELS;
        const dst = (gy * lw + gx) * latentChannels;
        if (latentChannels === 8) {
          for (let c = 0; c < 8; c += 1) {
            latents[dst + c] = target[t00 + c]! * w00 + target[t10 + c]! * w10 + target[t01 + c]! * w01 + target[t11 + c]! * w11;
          }
        } else {
          const s = new Float32Array(8);
          for (let c = 0; c < 8; c += 1) {
            s[c] = target[t00 + c]! * w00 + target[t10 + c]! * w10 + target[t01 + c]! * w01 + target[t11 + c]! * w11;
          }
          latents[dst + 0] = (s[0]! + s[1]! + s[2]!) / 3;
          latents[dst + 1] = s[0]! - s[2]! + 0.5;
          latents[dst + 2] = 0.5 * (s[3]! + s[5]!);
          latents[dst + 3] = 0.5 * (s[4]! + s[6]!);
        }
      }
    }

    const rng = mulberry(options.seed ?? 1337);
    const w1 = new Float32Array(hiddenDim * inputDim);
    const b1 = new Float32Array(hiddenDim);
    const w2 = new Float32Array(SCALAR_CHANNELS * hiddenDim);
    const b2 = new Float32Array(SCALAR_CHANNELS);
    if (latentChannels === 8 && hiddenDim >= 8) {
      for (let k = 0; k < 8; k += 1) {
        w1[k * inputDim + k] = 1.0;
        w2[k * hiddenDim + k] = 1.0;
      }
      for (let h = 8; h < hiddenDim; h += 1) {
        for (let i = 0; i < inputDim; i += 1) w1[h * inputDim + i] = (rng() * 2 - 1) * 0.12;
        b1[h] = (rng() * 2 - 1) * 0.05;
        for (let o = 0; o < SCALAR_CHANNELS; o += 1) w2[o * hiddenDim + h] = (rng() * 2 - 1) * 0.02;
      }
    } else {
      for (let k = 0; k < 4; k += 1) w1[k * inputDim + k] = 1.0;
      for (let h = 4; h < hiddenDim; h += 1) {
        for (let i = 0; i < inputDim; i += 1) w1[h * inputDim + i] = (rng() * 2 - 1) * 0.25;
        b1[h] = (rng() * 2 - 1) * 0.05;
      }
      for (let o = 0; o < SCALAR_CHANNELS; o += 1) {
        let m = 0;
        for (let i = 0; i < texels; i += 1) m += target[i * SCALAR_CHANNELS + o]!;
        b2[o] = m / texels;
        for (let h = 0; h < hiddenDim; h += 1) w2[o * hiddenDim + h] = (rng() * 2 - 1) * 0.15;
      }
    }

    const gLat = new Float32Array(latents.length);
    const gW1 = new Float32Array(w1.length);
    const gB1 = new Float32Array(b1.length);
    const gW2 = new Float32Array(w2.length);
    const gB2 = new Float32Array(b2.length);
    const mLat = new Float32Array(latents.length);
    const vLat = new Float32Array(latents.length);
    const mW1 = new Float32Array(w1.length);
    const vW1 = new Float32Array(w1.length);
    const mB1 = new Float32Array(b1.length);
    const vB1 = new Float32Array(b1.length);
    const mW2 = new Float32Array(w2.length);
    const vW2 = new Float32Array(w2.length);
    const mB2 = new Float32Array(b2.length);
    const vB2 = new Float32Array(b2.length);

    const inp = new Float32Array(inputDim);
    const hPre = new Float32Array(hiddenDim);
    const hAct = new Float32Array(hiddenDim);
    const pred = new Float32Array(SCALAR_CHANNELS);
    const dOut = new Float32Array(SCALAR_CHANNELS);
    const dHid = new Float32Array(hiddenDim);
    const dLat = new Float32Array(latentChannels);
    const stride = Math.max(1, Math.floor(texels / Math.min(texels, 1024)));

    const stepAdam = (p: Float32Array, g: Float32Array, m: Float32Array, v: Float32Array, lr: number, inv: number, bc1: number, bc2: number) => {
      for (let i = 0; i < p.length; i += 1) {
        const gi = g[i]! * inv;
        const mi = 0.9 * m[i]! + 0.1 * gi;
        const vi = 0.999 * v[i]! + 0.001 * gi * gi;
        m[i] = mi;
        v[i] = vi;
        p[i] = p[i]! - lr * (mi / bc1) / (Math.sqrt(vi / bc2) + 1e-8);
      }
    };

    for (let iter = 1; iter <= iterations; iter += 1) {
      gLat.fill(0);
      gW1.fill(0);
      gB1.fill(0);
      gW2.fill(0);
      gB2.fill(0);
      const start = (iter * 7919) % stride;
      let count = 0;
      for (let idx = start; idx < texels; idx += stride) {
        const x = idx % width;
        const y = (idx - x) / width;
        const u = width > 1 ? x / (width - 1) : 0.5;
        const v = height > 1 ? y / (height - 1) : 0.5;
        const b = sampleBilin(latents, lw, lh, latentChannels, u, v, repeat, inp);
        inp[latentChannels + 0] = Math.sin(TWO_PI * u);
        inp[latentChannels + 1] = Math.cos(TWO_PI * u);
        inp[latentChannels + 2] = Math.sin(TWO_PI * v);
        inp[latentChannels + 3] = Math.cos(TWO_PI * v);
        for (let h = 0; h < hiddenDim; h += 1) {
          let sum = b1[h]!;
          const row = h * inputDim;
          for (let i = 0; i < inputDim; i += 1) sum += w1[row + i]! * inp[i]!;
          hPre[h] = sum;
          hAct[h] = sum > 0 ? sum : sum * LEAKY_SLOPE;
        }
        const base = idx * SCALAR_CHANNELS;
        for (let o = 0; o < SCALAR_CHANNELS; o += 1) {
          let sum = b2[o]!;
          const row = o * hiddenDim;
          for (let h = 0; h < hiddenDim; h += 1) sum += w2[row + h]! * hAct[h]!;
          pred[o] = sum;
          dOut[o] = 2 * (sum - target[base + o]!);
          gB2[o] = gB2[o]! + dOut[o]!;
        }
        dHid.fill(0);
        for (let o = 0; o < SCALAR_CHANNELS; o += 1) {
          const go = dOut[o]!;
          const row = o * hiddenDim;
          for (let h = 0; h < hiddenDim; h += 1) {
            gW2[row + h] = gW2[row + h]! + go * hAct[h]!;
            dHid[h] = dHid[h]! + go * w2[row + h]!;
          }
        }
        dLat.fill(0);
        for (let h = 0; h < hiddenDim; h += 1) {
          const gh = dHid[h]! * (hPre[h]! > 0 ? 1 : LEAKY_SLOPE);
          gB1[h] = gB1[h]! + gh;
          const row = h * inputDim;
          for (let i = 0; i < inputDim; i += 1) gW1[row + i] = gW1[row + i]! + gh * inp[i]!;
          for (let c = 0; c < latentChannels; c += 1) dLat[c] = dLat[c]! + gh * w1[row + c]!;
        }
        const i00 = (b.y0 * lw + b.x0) * latentChannels;
        const i10 = (b.y0 * lw + b.x1) * latentChannels;
        const i01 = (b.y1 * lw + b.x0) * latentChannels;
        const i11 = (b.y1 * lw + b.x1) * latentChannels;
        for (let c = 0; c < latentChannels; c += 1) {
          const dc = dLat[c]!;
          gLat[i00 + c] = gLat[i00 + c]! + dc * b.w00;
          gLat[i10 + c] = gLat[i10 + c]! + dc * b.w10;
          gLat[i01 + c] = gLat[i01 + c]! + dc * b.w01;
          gLat[i11 + c] = gLat[i11 + c]! + dc * b.w11;
        }
        count += 1;
      }
      const lr = baseLr * (0.15 + 0.85 * 0.5 * (1 + Math.cos((Math.PI * iter) / Math.max(1, iterations))));
      const inv = 1 / Math.max(1, count * SCALAR_CHANNELS);
      const bc1 = 1 - Math.pow(0.9, iter);
      const bc2 = 1 - Math.pow(0.999, iter);
      stepAdam(latents, gLat, mLat, vLat, lr * 1.4, inv, bc1, bc2);
      stepAdam(w1, gW1, mW1, vW1, lr * 0.45, inv, bc1, bc2);
      stepAdam(b1, gB1, mB1, vB1, lr * 0.45, inv, bc1, bc2);
      stepAdam(w2, gW2, mW2, vW2, lr * 0.45, inv, bc1, bc2);
      stepAdam(b2, gB2, mB2, vB2, lr * 0.45, inv, bc1, bc2);
    }

    const mlpFp16 = new Uint16Array(mlpParams);
    let c = 0;
    for (let i = 0; i < w1.length; i += 1) mlpFp16[c++] = f32ToF16(w1[i]!);
    for (let i = 0; i < b1.length; i += 1) mlpFp16[c++] = f32ToF16(b1[i]!);
    for (let i = 0; i < w2.length; i += 1) mlpFp16[c++] = f32ToF16(w2[i]!);
    for (let i = 0; i < b2.length; i += 1) mlpFp16[c++] = f32ToF16(b2[i]!);

    const latFp16 = new Uint16Array(latents.length);
    for (let i = 0; i < latents.length; i += 1) latFp16[i] = f32ToF16(latents[i]!);

    const mlpByteOffset = HEADER_BYTES;
    const mlpByteLength = mlpFp16.length * 2;
    const latentByteOffset = mlpByteOffset + mlpByteLength;
    const latentByteLength = latFp16.length * 2;
    const footerByteOffset = latentByteOffset + latentByteLength;
    const totalBytes = footerByteOffset + FOOTER_BYTES;
    const bc7Ratio = totalBytes / bc7BaselineBytes;
    const rawRatio = totalBytes / rawBaselineBytes;
    const flags = (repeat ? 1 : 0) | 2 | 4 | 8;

    const bytes = new Uint8Array(totalBytes);
    const view = new DataView(bytes.buffer);
    bytes[0] = 0x41;
    bytes[1] = 0x46;
    bytes[2] = 0x4e;
    bytes[3] = 0x54;
    view.setUint16(4, 1, true);
    view.setUint16(6, flags, true);
    view.setUint32(8, width, true);
    view.setUint32(12, height, true);
    view.setUint8(16, 5);
    view.setUint8(17, SCALAR_CHANNELS);
    view.setUint8(18, latentChannels);
    view.setUint8(19, hiddenDim);
    view.setUint8(20, inputDim);
    view.setUint8(21, maxAniso);
    view.setUint16(22, 0, true);
    view.setUint32(24, lw, true);
    view.setUint32(28, lh, true);
    view.setUint32(32, mlpByteOffset, true);
    view.setUint32(36, mlpByteLength, true);
    view.setUint32(40, latentByteOffset, true);
    view.setUint32(44, latentByteLength, true);
    view.setUint32(48, footerByteOffset, true);
    view.setFloat32(52, 0, true);
    view.setFloat32(56, bc7Ratio, true);
    view.setUint32(60, 0, true);

    for (let i = 0; i < mlpFp16.length; i += 1) view.setUint16(mlpByteOffset + i * 2, mlpFp16[i]!, true);
    for (let i = 0; i < latFp16.length; i += 1) view.setUint16(latentByteOffset + i * 2, latFp16[i]!, true);

    // Measure quantized PSNR before finalizing footer
    const prelimPayload = bytes.subarray(0, footerByteOffset);
    view.setUint32(footerByteOffset, crc32Bytes(prelimPayload), true);
    bytes.set(sha256Buffer(prelimPayload), footerByteOffset + 4);
    const prelimDec = decodeBuffer(bytes, { verifyIntegrity: true });
    const psnr = computePsnr(target, prelimDec);

    view.setFloat32(52, psnr.overall, true);
    const finalPayload = bytes.subarray(0, footerByteOffset);
    const crc32 = crc32Bytes(finalPayload);
    const shaBytes = sha256Buffer(finalPayload);
    const sha256Hex = Buffer.from(shaBytes).toString("hex");
    view.setUint32(footerByteOffset, crc32, true);
    bytes.set(shaBytes, footerByteOffset + 4);

    return {
      bytes,
      header: decodeHeader(bytes),
      sha256Hex,
      crc32,
      bc7BaselineBytes,
      rawBaselineBytes,
      bc7Ratio,
      rawRatio,
      psnr
    };
  };

  return {
    encodeAfntcBuffer: encodeBuffer,
    decodeAfntcHeader: decodeHeader,
    decodeAfntcBuffer: decodeBuffer,
    verifyAfntcIntegrity: verifyIntegrity,
    computeAfntcPsnr: computePsnr,
    computeBc7BaselineBytes: builtinBc7Baseline,
    computeRawPbrBaselineBytes: builtinRawBaseline
  };
}

async function resolveAfntcCodec(override?: AfntcCliCodec): Promise<AfntcCliCodec> {
  if (override) return override;
  try {
    // The narrow codec module, not the rendering barrel: the barrel pulls the whole GPU runtime graph
    // (~14.6 s cold under vite-node, seconds in Node) for seven pure functions.
    const rendering = (await import("@aura3d/rendering/neural-pbr-compression")) as Record<string, unknown>;
    if (
      typeof rendering.encodeAfntcBuffer === "function" &&
      typeof rendering.decodeAfntcHeader === "function" &&
      typeof rendering.decodeAfntcBuffer === "function" &&
      typeof rendering.verifyAfntcIntegrity === "function" &&
      typeof rendering.computeAfntcPsnr === "function" &&
      typeof rendering.computeBc7BaselineBytes === "function" &&
      typeof rendering.computeRawPbrBaselineBytes === "function"
    ) {
      return rendering as unknown as AfntcCliCodec;
    }
  } catch {
    // Fall back to built-in spec-identical AF-NTC codec when barrel export is unavailable.
  }
  return createBuiltinAfntcCodec();
}

/* -------------------------------------------------------------------------- */
/* Input Loader (JSON Pack, PBR Directory, Image + Sidecars via sharp, Raw)   */
/* -------------------------------------------------------------------------- */

function packSplitInputToFloat32(input: AfntcCliEncodeInput): Float32Array {
  const { width, height } = input;
  const texels = width * height;
  if (input.data) {
    if (input.data.length !== texels * SCALAR_CHANNELS) {
      throw new RangeError(`AF-NTC CLI: packed data length ${input.data.length} != ${texels * SCALAR_CHANNELS}.`);
    }
    return input.data;
  }
  const out = new Float32Array(texels * SCALAR_CHANNELS);
  const readVal = (arr: Float32Array | Uint8Array, idx: number): number =>
    arr instanceof Uint8Array ? arr[idx]! / 255 : arr[idx]!;
  const aStride = input.albedo ? Math.round(input.albedo.length / texels) : 0;
  const nStride = input.normal ? Math.round(input.normal.length / texels) : 0;
  const rStride = input.roughness ? Math.round(input.roughness.length / texels) : 0;
  const mStride = input.metalness ? Math.round(input.metalness.length / texels) : 0;
  const oStride = input.ao ? Math.round(input.ao.length / texels) : 0;

  let normalSigned = false;
  if (input.normal instanceof Float32Array) {
    for (let i = 0; i < input.normal.length; i += 1) {
      if (input.normal[i]! < -0.001) {
        normalSigned = true;
        break;
      }
    }
  }

  for (let i = 0; i < texels; i += 1) {
    const o = i * SCALAR_CHANNELS;
    if (input.albedo && aStride >= 3) {
      out[o + 0] = clamp01(readVal(input.albedo, i * aStride + 0));
      out[o + 1] = clamp01(readVal(input.albedo, i * aStride + 1));
      out[o + 2] = clamp01(readVal(input.albedo, i * aStride + 2));
    } else {
      out[o + 0] = 0.5;
      out[o + 1] = 0.5;
      out[o + 2] = 0.5;
    }
    if (input.normal && nStride >= 2) {
      const rx = readVal(input.normal, i * nStride + 0);
      const ry = readVal(input.normal, i * nStride + 1);
      out[o + 3] = clamp01(normalSigned ? rx * 0.5 + 0.5 : rx);
      out[o + 4] = clamp01(normalSigned ? ry * 0.5 + 0.5 : ry);
    } else {
      out[o + 3] = 0.5;
      out[o + 4] = 0.5;
    }
    out[o + 5] = input.roughness ? clamp01(readVal(input.roughness, rStride >= 3 ? i * rStride + 1 : i * rStride)) : 0.5;
    out[o + 6] = input.metalness ? clamp01(readVal(input.metalness, mStride >= 3 ? i * mStride + 2 : i * mStride)) : 0.0;
    out[o + 7] = input.ao ? clamp01(readVal(input.ao, i * oStride)) : 1.0;
  }
  return out;
}

interface SharpDecodedImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

type SharpFactory = (input: string | Buffer) => {
  ensureAlpha(): {
    resize?: (w: number, h: number, opts?: { fit?: string }) => unknown;
    raw(): { toBuffer(opts: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number } }> };
  };
};

function loadSharpSync(): SharpFactory | null {
  try {
    const req = createRequire(import.meta.url);
    const mod = req("sharp") as { default?: SharpFactory } & SharpFactory;
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

async function decodeImageRgba(filePath: string, targetW?: number, targetH?: number): Promise<SharpDecodedImage> {
  const sharp = loadSharpSync();
  if (!sharp) {
    throw new Error(`AF-NTC CLI: image decoding for "${filePath}" requires sharp to be installed.`);
  }
  let pipe = sharp(filePath).ensureAlpha() as {
    resize(w: number, h: number, opts?: { fit?: string }): unknown;
    raw(): { toBuffer(opts: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number } }> };
  };
  if (targetW !== undefined && targetH !== undefined) {
    pipe = pipe.resize(targetW, targetH, { fit: "fill" }) as typeof pipe;
  }
  const { data, info } = await pipe.raw().toBuffer({ resolveWithObject: true });
  return {
    width: info.width,
    height: info.height,
    rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  };
}

interface LoadedPbrInput {
  readonly encodeInput: AfntcCliEncodeInput;
  readonly packedTarget: Float32Array;
}

async function loadPbrInputFromPaths(
  inputPath: string,
  sidecars: {
    readonly normal?: string;
    readonly roughness?: string;
    readonly metalness?: string;
    readonly ao?: string;
    readonly orm?: string;
    readonly width?: number;
    readonly height?: number;
  }
): Promise<LoadedPbrInput> {
  if (!existsSync(inputPath)) {
    throw new Error(`AF-NTC CLI: input path does not exist: ${inputPath}`);
  }
  const stat = statSync(inputPath);

  if (stat.isDirectory()) {
    const files = readdirSync(inputPath);
    const findMap = (re: RegExp): string | undefined => {
      const hit = files.find((f) => re.test(f) && /\.(png|webp|jpg|jpeg)$/i.test(f));
      return hit ? join(inputPath, hit) : undefined;
    };
    const albedoPath = findMap(/^(albedo|basecolor|base_color|diffuse|color)\./i);
    if (!albedoPath) {
      throw new Error(`AF-NTC CLI: directory "${inputPath}" must contain an albedo/basecolor image (.png/.webp/.jpg).`);
    }
    const ormPath = sidecars.orm ?? findMap(/^(orm|metallicroughness|occlusionroughnessmetallic)\./i);
    const normalPath = sidecars.normal ?? findMap(/^(normal|nor|nrm)\./i);
    const roughPath = sidecars.roughness ?? findMap(/^(roughness|rough)\./i) ?? ormPath;
    const metalPath = sidecars.metalness ?? findMap(/^(metalness|metallic|metal)\./i) ?? ormPath;
    const aoPath = sidecars.ao ?? findMap(/^(ao|occlusion|ambientocclusion)\./i) ?? ormPath;

    const albedoImg = await decodeImageRgba(albedoPath);
    const normalImg = normalPath ? await decodeImageRgba(normalPath, albedoImg.width, albedoImg.height) : undefined;
    const roughImg = roughPath ? await decodeImageRgba(roughPath, albedoImg.width, albedoImg.height) : undefined;
    const metalImg = metalPath ? await decodeImageRgba(metalPath, albedoImg.width, albedoImg.height) : undefined;
    const aoImg = aoPath ? await decodeImageRgba(aoPath, albedoImg.width, albedoImg.height) : undefined;

    const encodeInput: AfntcCliEncodeInput = {
      width: albedoImg.width,
      height: albedoImg.height,
      albedo: albedoImg.rgba,
      ...(normalImg ? { normal: normalImg.rgba } : {}),
      ...(roughImg ? { roughness: roughImg.rgba } : {}),
      ...(metalImg ? { metalness: metalImg.rgba } : {}),
      ...(aoImg ? { ao: aoImg.rgba } : {})
    };
    return { encodeInput, packedTarget: packSplitInputToFloat32(encodeInput) };
  }

  const ext = extname(inputPath).toLowerCase();
  if (ext === ".json") {
    const raw = JSON.parse(readFileSync(inputPath, "utf8")) as {
      width?: number;
      height?: number;
      data?: number[];
      albedo?: number[];
      normal?: number[];
      roughness?: number[];
      metalness?: number[];
      ao?: number[];
      maps?: {
        albedo?: string;
        normal?: string;
        roughness?: string;
        metalness?: string;
        ao?: string;
        orm?: string;
      };
    };
    if (raw.maps?.albedo) {
      const baseDir = dirname(inputPath);
      const albedoImg = await decodeImageRgba(resolve(baseDir, raw.maps.albedo));
      const ormPath = raw.maps.orm ? resolve(baseDir, raw.maps.orm) : undefined;
      const normalImg = raw.maps.normal ? await decodeImageRgba(resolve(baseDir, raw.maps.normal), albedoImg.width, albedoImg.height) : undefined;
      const roughPath = raw.maps.roughness ? resolve(baseDir, raw.maps.roughness) : ormPath;
      const metalPath = raw.maps.metalness ? resolve(baseDir, raw.maps.metalness) : ormPath;
      const aoPath = raw.maps.ao ? resolve(baseDir, raw.maps.ao) : ormPath;
      const roughImg = roughPath ? await decodeImageRgba(roughPath, albedoImg.width, albedoImg.height) : undefined;
      const metalImg = metalPath ? await decodeImageRgba(metalPath, albedoImg.width, albedoImg.height) : undefined;
      const aoImg = aoPath ? await decodeImageRgba(aoPath, albedoImg.width, albedoImg.height) : undefined;
      const encodeInput: AfntcCliEncodeInput = {
        width: albedoImg.width,
        height: albedoImg.height,
        albedo: albedoImg.rgba,
        ...(normalImg ? { normal: normalImg.rgba } : {}),
        ...(roughImg ? { roughness: roughImg.rgba } : {}),
        ...(metalImg ? { metalness: metalImg.rgba } : {}),
        ...(aoImg ? { ao: aoImg.rgba } : {})
      };
      return { encodeInput, packedTarget: packSplitInputToFloat32(encodeInput) };
    }
    if (!Number.isInteger(raw.width) || !Number.isInteger(raw.height) || raw.width! < 2 || raw.height! < 2) {
      throw new RangeError(`AF-NTC CLI: JSON input "${inputPath}" must declare integer width and height >= 2.`);
    }
    const encodeInput: AfntcCliEncodeInput = {
      width: raw.width!,
      height: raw.height!,
      ...(raw.data ? { data: Float32Array.from(raw.data) } : {}),
      ...(raw.albedo ? { albedo: Float32Array.from(raw.albedo) } : {}),
      ...(raw.normal ? { normal: Float32Array.from(raw.normal) } : {}),
      ...(raw.roughness ? { roughness: Float32Array.from(raw.roughness) } : {}),
      ...(raw.metalness ? { metalness: Float32Array.from(raw.metalness) } : {}),
      ...(raw.ao ? { ao: Float32Array.from(raw.ao) } : {})
    };
    return { encodeInput, packedTarget: packSplitInputToFloat32(encodeInput) };
  }

  if (ext === ".raw" || ext === ".bin") {
    if (!sidecars.width || !sidecars.height) {
      throw new RangeError("AF-NTC CLI: raw binary PBR input requires --width and --height.");
    }
    const buf = readFileSync(inputPath);
    const texels = sidecars.width * sidecars.height;
    let data: Float32Array;
    if (buf.byteLength === texels * SCALAR_CHANNELS) {
      data = new Float32Array(texels * SCALAR_CHANNELS);
      for (let i = 0; i < data.length; i += 1) data[i] = buf[i]! / 255;
    } else if (buf.byteLength === texels * SCALAR_CHANNELS * 4) {
      data = new Float32Array(buf.buffer, buf.byteOffset, texels * SCALAR_CHANNELS);
    } else {
      throw new RangeError(
        `AF-NTC CLI: raw buffer length ${buf.byteLength} does not match ${sidecars.width}x${sidecars.height}x8 uint8 or float32.`
      );
    }
    const encodeInput: AfntcCliEncodeInput = { width: sidecars.width, height: sidecars.height, data };
    return { encodeInput, packedTarget: data };
  }

  // Image file (.png / .webp / .jpg / .jpeg) + optional sidecar PBR maps
  const albedoImg = await decodeImageRgba(inputPath);
  const normalImg = sidecars.normal ? await decodeImageRgba(sidecars.normal, albedoImg.width, albedoImg.height) : undefined;
  const roughPath = sidecars.roughness ?? sidecars.orm;
  const metalPath = sidecars.metalness ?? sidecars.orm;
  const aoPath = sidecars.ao ?? sidecars.orm;
  const roughImg = roughPath ? await decodeImageRgba(roughPath, albedoImg.width, albedoImg.height) : undefined;
  const metalImg = metalPath ? await decodeImageRgba(metalPath, albedoImg.width, albedoImg.height) : undefined;
  const aoImg = aoPath ? await decodeImageRgba(aoPath, albedoImg.width, albedoImg.height) : undefined;

  const encodeInput: AfntcCliEncodeInput = {
    width: albedoImg.width,
    height: albedoImg.height,
    albedo: albedoImg.rgba,
    ...(normalImg ? { normal: normalImg.rgba } : {}),
    ...(roughImg ? { roughness: roughImg.rgba } : {}),
    ...(metalImg ? { metalness: metalImg.rgba } : {}),
    ...(aoImg ? { ao: aoImg.rgba } : {})
  };
  return { encodeInput, packedTarget: packSplitInputToFloat32(encodeInput) };
}

/* -------------------------------------------------------------------------- */
/* Optional Manifest Admission Helper                                         */
/* -------------------------------------------------------------------------- */

export interface AdmitAfntcToManifestOptions {
  readonly projectDir: string;
  readonly afntcFilePath: string;
  readonly assetId: string;
  readonly sourcePath?: string;
}

/** Admit a compressed `.afntc` texture payload into `aura.assets.json` with SHA-256 integrity metadata. */
export function admitAfntcAssetToManifest(options: AdmitAfntcToManifestOptions): AfntcManifestAdmissionResult {
  const projectDir = resolve(options.projectDir);
  const afntcAbs = resolve(options.afntcFilePath);
  if (!existsSync(afntcAbs)) {
    throw new Error(`AF-NTC manifest admission failed: file does not exist: ${afntcAbs}`);
  }
  const id = options.assetId.trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
    throw new RangeError(`AF-NTC manifest admission: invalid asset id "${options.assetId}".`);
  }

  const manifest = readAssetManifest(projectDir);
  const outDirAbs = resolve(projectDir, manifest.outputDir);
  mkdirSync(outDirAbs, { recursive: true });
  const targetFileName = `${id}.afntc`;
  const targetAbs = join(outDirAbs, targetFileName);
  if (resolve(targetAbs) !== afntcAbs) {
    copyFileSync(afntcAbs, targetAbs);
  }

  const fileBytes = readFileSync(targetAbs);
  const sha256Hex = createHash("sha256").update(fileBytes).digest("hex");
  const integrityDigest = `sha256-${sha256Hex}`;
  const relOutputPath = relative(projectDir, targetAbs).split("\\").join("/");
  const basePath = manifest.assetBasePath.endsWith("/") ? manifest.assetBasePath : `${manifest.assetBasePath}/`;
  const url = `${basePath}${targetFileName}`;
  const sourceRel = options.sourcePath
    ? relative(projectDir, resolve(options.sourcePath)).split("\\").join("/")
    : relOutputPath;

  const entry: AuraCliAssetEntry = {
    id,
    type: "texture",
    format: "afntc",
    formatMetadata: {
      version: "1",
      mediaType: "application/vnd.aura3d.afntc",
      adapter: "af-ntc-v1",
      source: {
        format: extname(sourceRel).replace(/^\./, "") || "pbr-pack",
        conversion: "offline"
      }
    },
    source: sourceRel,
    outputPath: relOutputPath,
    url,
    hash: integrityDigest,
    sha256: sha256Hex,
    integrity: {
      version: 1,
      digest: integrityDigest
    },
    sizeBytes: fileBytes.byteLength,
    materials: [],
    animations: [],
    textures: [relOutputPath],
    role: "texture-set",
    warnings: []
  };

  const nextAssets = [...manifest.assets.filter((item) => item.id !== id), entry];
  const updated: AuraCliAssetManifest = { ...manifest, assets: nextAssets };
  writeAssetManifest(projectDir, updated);

  return {
    manifestPath: resolve(projectDir, DEFAULT_AURA_ASSET_MANIFEST),
    assetId: id,
    outputPath: relOutputPath,
    url,
    integrityDigest,
    sizeBytes: fileBytes.byteLength
  };
}

/* -------------------------------------------------------------------------- */
/* CLI Argument Parser & Handler                                              */
/* -------------------------------------------------------------------------- */

function readFlagValue(args: readonly string[], name: string, shortName?: string): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (token === name || (shortName && token === shortName)) {
      const next = args[i + 1];
      return next && !next.startsWith("-") ? next : undefined;
    }
    if (token.startsWith(`${name}=`)) {
      return token.slice(name.length + 1);
    }
  }
  return undefined;
}

function hasFlag(args: readonly string[], name: string, shortName?: string): boolean {
  return args.includes(name) || (shortName !== undefined && args.includes(shortName));
}

function extractPositionalInput(args: readonly string[]): string | undefined {
  const valueFlags = new Set([
    "--input",
    "-i",
    "--format",
    "--out",
    "-o",
    "--aniso",
    "--latent-width",
    "--latent-height",
    "--iterations",
    "--wrap",
    "--min-psnr",
    "--width",
    "--height",
    "--normal",
    "--roughness",
    "--metalness",
    "--ao",
    "--orm",
    "--name",
    "--project-dir"
  ]);
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (valueFlags.has(token)) {
      i += 1;
      continue;
    }
    if (token.startsWith("-")) continue;
    return token;
  }
  return undefined;
}

/**
 * CLI handler implementing:
 *   `aura3d assets compress <input> --format afntc --out <file.afntc> [--verify] [--admit --name <id>]`
 */
export async function runCompressAfntcCommand(
  args: readonly string[],
  io: CompressAfntcIo = {}
): Promise<CompressAfntcReport> {
  const cwd = resolve(io.cwd ?? process.cwd());
  const outLines: string[] = [];
  const errLines: string[] = [];
  const emitOut = (line: string): void => {
    outLines.push(line);
    io.stdout?.(line);
  };
  const emitErr = (line: string): void => {
    errLines.push(line);
    io.stderr?.(line);
  };

  const makeFailure = (exitCode: number, inputPath = "", outputPath = ""): CompressAfntcReport => ({
    ok: false,
    exitCode,
    inputPath,
    outputPath,
    format: "afntc",
    width: 0,
    height: 0,
    latentWidth: 0,
    latentHeight: 0,
    compressedBytes: 0,
    bc7BaselineBytes: 0,
    rawBaselineBytes: 0,
    bc7Ratio: 0,
    rawRatio: 0,
    fileSha256: "",
    payloadSha256: "",
    integrityDigest: "",
    crc32: 0,
    encodedPsnrDb: 0,
    verified: false,
    stdout: outLines.join("\n"),
    stderr: errLines.join("\n")
  });

  if (hasFlag(args, "--help", "-h")) {
    emitOut(`Usage: ${COMPRESS_AFNTC_USAGE}`);
    return {
      ...makeFailure(0),
      ok: true
    };
  }

  const format = (readFlagValue(args, "--format") ?? "afntc").toLowerCase();
  if (format !== "afntc") {
    emitErr(`Unsupported --format "${format}". Only "--format afntc" is supported. Usage: ${COMPRESS_AFNTC_USAGE}`);
    return makeFailure(2);
  }

  const rawInput = readFlagValue(args, "--input", "-i") ?? extractPositionalInput(args);
  const rawOut = readFlagValue(args, "--out", "-o");
  if (!rawInput || !rawOut) {
    emitErr(`Missing required <input> or --out <file.afntc>. Usage: ${COMPRESS_AFNTC_USAGE}`);
    return makeFailure(2, rawInput ?? "", rawOut ?? "");
  }

  const inputPath = resolve(cwd, rawInput);
  const outputPath = resolve(cwd, rawOut);

  const parseOptionalNumber = (flagName: string): number | undefined => {
    const val = readFlagValue(args, flagName);
    if (val === undefined) return undefined;
    const num = Number(val);
    if (!Number.isFinite(num)) {
      throw new RangeError(`Invalid numeric value for ${flagName}: "${val}".`);
    }
    return num;
  };

  try {
    const aniso = parseOptionalNumber("--aniso");
    const latentWidth = parseOptionalNumber("--latent-width");
    const latentHeight = parseOptionalNumber("--latent-height");
    const iterations = parseOptionalNumber("--iterations");
    const minPsnr = parseOptionalNumber("--min-psnr");
    const width = parseOptionalNumber("--width");
    const height = parseOptionalNumber("--height");
    const wrapFlag = readFlagValue(args, "--wrap");
    if (wrapFlag !== undefined && wrapFlag !== "clamp" && wrapFlag !== "repeat") {
      emitErr(`Invalid --wrap "${wrapFlag}". Expected "clamp" or "repeat".`);
      return makeFailure(2, inputPath, outputPath);
    }

    const resolveSidecar = (flagName: string): string | undefined => {
      const value = readFlagValue(args, flagName);
      return value ? resolve(cwd, value) : undefined;
    };

    const loaded = await loadPbrInputFromPaths(inputPath, {
      normal: resolveSidecar("--normal"),
      roughness: resolveSidecar("--roughness"),
      metalness: resolveSidecar("--metalness"),
      ao: resolveSidecar("--ao"),
      orm: resolveSidecar("--orm"),
      width,
      height
    });

    const codec = await resolveAfntcCodec(io.codec);
    const encoded = codec.encodeAfntcBuffer(loaded.encodeInput, {
      ...(aniso !== undefined ? { maxAniso: aniso } : {}),
      ...(latentWidth !== undefined ? { latentWidth } : {}),
      ...(latentHeight !== undefined ? { latentHeight } : {}),
      ...(iterations !== undefined ? { iterations } : {}),
      ...(wrapFlag !== undefined ? { wrapMode: wrapFlag } : {})
    });

    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, encoded.bytes);

    const writtenBytes = readFileSync(outputPath);
    const fileSha256 = createHash("sha256").update(writtenBytes).digest("hex");
    const integrityDigest = `sha256-${fileSha256}`;

    const verifyRequested = hasFlag(args, "--verify");
    let verification: CompressAfntcReport["verification"];

    if (verifyRequested) {
      const diskView = new Uint8Array(writtenBytes.buffer, writtenBytes.byteOffset, writtenBytes.byteLength);
      const integrity = codec.verifyAfntcIntegrity(diskView);
      const decodedDisk = codec.decodeAfntcBuffer(diskView, { verifyIntegrity: true });
      const rtPsnr = codec.computeAfntcPsnr(loaded.packedTarget, decodedDisk);
      verification = {
        integrityValid: integrity.valid,
        crc32Valid: integrity.crc32Valid,
        sha256Valid: integrity.sha256Valid,
        roundTripPsnrDb: rtPsnr.overall,
        channelPsnrDb: {
          albedo: rtPsnr.albedo,
          normal: rtPsnr.normal,
          roughness: rtPsnr.roughness,
          metalness: rtPsnr.metalness,
          ao: rtPsnr.ao
        }
      };
      if (!integrity.valid) {
        emitErr(`AF-NTC round-trip integrity check failed for ${outputPath}.`);
        return makeFailure(1, inputPath, outputPath);
      }
      if (minPsnr !== undefined && rtPsnr.overall < minPsnr) {
        emitErr(
          `AF-NTC verification PSNR ${rtPsnr.overall.toFixed(2)} dB is below required --min-psnr ${minPsnr.toFixed(2)} dB.`
        );
        return makeFailure(1, inputPath, outputPath);
      }
    }

    let manifestAdmission: AfntcManifestAdmissionResult | undefined;
    if (hasFlag(args, "--admit")) {
      const projectDir = resolve(cwd, readFlagValue(args, "--project-dir") ?? ".");
      const assetId = readFlagValue(args, "--name") ?? basename(outputPath, extname(outputPath));
      manifestAdmission = admitAfntcAssetToManifest({
        projectDir,
        afntcFilePath: outputPath,
        assetId,
        sourcePath: inputPath
      });
    }

    const report: CompressAfntcReport = {
      ok: true,
      exitCode: 0,
      inputPath,
      outputPath,
      format: "afntc",
      width: encoded.header.width,
      height: encoded.header.height,
      latentWidth: encoded.header.latentWidth,
      latentHeight: encoded.header.latentHeight,
      compressedBytes: encoded.bytes.byteLength,
      bc7BaselineBytes: encoded.bc7BaselineBytes,
      rawBaselineBytes: encoded.rawBaselineBytes,
      bc7Ratio: encoded.bc7Ratio,
      rawRatio: encoded.rawRatio,
      fileSha256,
      payloadSha256: encoded.sha256Hex,
      integrityDigest,
      crc32: encoded.crc32,
      encodedPsnrDb: encoded.psnr.overall,
      verified: verifyRequested,
      ...(verification !== undefined ? { verification } : {}),
      ...(manifestAdmission !== undefined ? { manifestAdmission } : {}),
      stdout: "",
      stderr: ""
    };

    if (hasFlag(args, "--json")) {
      emitOut(JSON.stringify(report, null, 2));
    } else {
      const bc7Pct = (report.bc7Ratio * 100).toFixed(2);
      const rawPct = (report.rawRatio * 100).toFixed(2);
      emitOut(
        `AF-NTC compressed ${report.width}x${report.height} (latent ${report.latentWidth}x${report.latentHeight}) -> ${outputPath}: ` +
          `${report.compressedBytes} B (${bc7Pct}% of BC7 ${report.bc7BaselineBytes} B, ${rawPct}% of raw ${report.rawBaselineBytes} B), ` +
          `PSNR ${report.encodedPsnrDb.toFixed(2)} dB, ${report.integrityDigest}`
      );
      if (verification) {
        emitOut(
          `  verified: integrity=${verification.integrityValid} roundTripPSNR=${verification.roundTripPsnrDb.toFixed(2)} dB ` +
            `(albedo=${verification.channelPsnrDb.albedo.toFixed(1)}, normal=${verification.channelPsnrDb.normal.toFixed(1)}, ` +
            `roughness=${verification.channelPsnrDb.roughness.toFixed(1)}, metalness=${verification.channelPsnrDb.metalness.toFixed(1)}, ao=${verification.channelPsnrDb.ao.toFixed(1)})`
        );
      }
      if (manifestAdmission) {
        emitOut(`  admitted: ${manifestAdmission.assetId} -> ${manifestAdmission.outputPath} (${manifestAdmission.url})`);
      }
    }

    return {
      ...report,
      stdout: outLines.join("\n"),
      stderr: errLines.join("\n")
    };
  } catch (error) {
    emitErr(error instanceof Error ? error.message : String(error));
    return makeFailure(1, inputPath, outputPath);
  }
}
