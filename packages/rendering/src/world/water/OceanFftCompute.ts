/**
 * Aura3D 6.4.0 (WP-09) — GPU FFT Open Ocean, Shore Breakers, Interactive 2D
 * Wave-Equation Ripple Tank & 4/9-Probe Hydrostatic Buoyant Camera Rig.
 *
 * Integrates cleanly with Aura3D 6.3.0 `SierraWaterSpectrum.ts` (`sierraDispersion`,
 * `createSierraBuoyancyProbe`, `sampleFourPointBuoyancy`), providing:
 * - 1–4-cascade WebGPU compute Stockham auto-sort IFFT Tessendorf ocean
 *   (`seaState: "harbor" | "windsea" | "squall"` + Beaufort 0–10 presets,
 *   Phillips & JONSWAP directional spectra, horizontal trochoidal chop,
 *   Jacobian whitecap foam) with exact CPU Stockham IFFT reference evaluator
 *   and graceful Sierra analytical fallback on WebGL2
 * - Plunging curling shore breakers (`shoreBreakers`), breakwater/seawall
 *   wave-impact spray sheets (`breakwaterSpray`), and beach swash run-up foam (`swashFoam`)
 * - Interactive 2D wave-equation heightfield ripple tank (`InteractiveWaterTank`,
 *   `∂²h/∂t² = c²∇²h`) with ping-pong buffers, impulse injection, CFL-clamped
 *   damping, and real-time refractive caustics (dual WGSL + GLSL ES 3.00 + compute WGSL)
 * - Clean-room 4- or 9-probe hydrostatic buoyant camera & hull rig (`BuoyantCameraRig`)
 *   computing real heave, pitch/roll restoring moments, and seamless dive transitions
 */

import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";
import {
  SIERRA_ABSORPTION,
  createSierraBuoyancyProbe,
  sierraDispersion,
  type SierraBuoyancyProbe
} from "./SierraWaterSpectrum.js";

const TAU = Math.PI * 2;
const GRAVITY = 9.81;

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let v = Math.imul(s ^ (s >>> 15), 1 | s);
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

/* ========================================================================= */
/* 1. Beaufort 0–10 & Sea-State Presets                                      */
/* ========================================================================= */

export type OceanSeaState = "harbor" | "windsea" | "squall";
export type OceanCascadeCount = 1 | 2 | 3 | 4;
export type OceanSpectrumKind = "jonswap" | "phillips";
export type OceanBackendPreference = "auto" | "webgpu" | "webgl2";

export interface BeaufortOceanPreset {
  readonly beaufort: number;
  readonly label: string;
  readonly windSpeedMps: number;
  readonly fetchMeters: number;
  readonly significantWaveHeight: number;
  readonly amplitudeScale: number;
  readonly choppiness: number;
  readonly whitecapThreshold: number;
  readonly swellBlend: number;
}

/** Standard WMO Beaufort 0–10 marine sea-state presets for Tessendorf FFT ocean synthesis. */
export const BEAUFORT_PRESETS: readonly BeaufortOceanPreset[] = [
  { beaufort: 0, label: "Calm", windSpeedMps: 0.4, fetchMeters: 12_000, significantWaveHeight: 0.03, amplitudeScale: 0.015, choppiness: 0.15, whitecapThreshold: 0.95, swellBlend: 0.85 },
  { beaufort: 1, label: "Light air", windSpeedMps: 1.5, fetchMeters: 20_000, significantWaveHeight: 0.1, amplitudeScale: 0.045, choppiness: 0.28, whitecapThreshold: 0.88, swellBlend: 0.72 },
  { beaufort: 2, label: "Light breeze", windSpeedMps: 3.1, fetchMeters: 35_000, significantWaveHeight: 0.25, amplitudeScale: 0.11, choppiness: 0.42, whitecapThreshold: 0.8, swellBlend: 0.6 },
  { beaufort: 3, label: "Gentle breeze", windSpeedMps: 5.0, fetchMeters: 55_000, significantWaveHeight: 0.55, amplitudeScale: 0.21, choppiness: 0.58, whitecapThreshold: 0.72, swellBlend: 0.48 },
  { beaufort: 4, label: "Moderate breeze", windSpeedMps: 7.2, fetchMeters: 85_000, significantWaveHeight: 1.0, amplitudeScale: 0.35, choppiness: 0.74, whitecapThreshold: 0.64, swellBlend: 0.38 },
  { beaufort: 5, label: "Fresh breeze", windSpeedMps: 9.8, fetchMeters: 130_000, significantWaveHeight: 1.7, amplitudeScale: 0.54, choppiness: 0.9, whitecapThreshold: 0.55, swellBlend: 0.3 },
  { beaufort: 6, label: "Strong breeze", windSpeedMps: 12.6, fetchMeters: 190_000, significantWaveHeight: 2.6, amplitudeScale: 0.78, choppiness: 1.04, whitecapThreshold: 0.47, swellBlend: 0.24 },
  { beaufort: 7, label: "Near gale", windSpeedMps: 15.8, fetchMeters: 270_000, significantWaveHeight: 3.8, amplitudeScale: 1.06, choppiness: 1.18, whitecapThreshold: 0.39, swellBlend: 0.2 },
  { beaufort: 8, label: "Gale", windSpeedMps: 19.2, fetchMeters: 370_000, significantWaveHeight: 5.2, amplitudeScale: 1.38, choppiness: 1.3, whitecapThreshold: 0.32, swellBlend: 0.16 },
  { beaufort: 9, label: "Strong gale", windSpeedMps: 22.8, fetchMeters: 490_000, significantWaveHeight: 6.9, amplitudeScale: 1.75, choppiness: 1.42, whitecapThreshold: 0.25, swellBlend: 0.13 },
  { beaufort: 10, label: "Storm", windSpeedMps: 26.8, fetchMeters: 640_000, significantWaveHeight: 9.0, amplitudeScale: 2.18, choppiness: 1.54, whitecapThreshold: 0.19, swellBlend: 0.1 }
];

export const SEA_STATE_BEAUFORT: Readonly<Record<OceanSeaState, number>> = {
  harbor: 2,
  windsea: 5,
  squall: 8
};

/** Default physical patch lengths (metres) for up to 4 ocean FFT cascades. */
export const DEFAULT_OCEAN_CASCADE_LENGTHS: readonly [number, number, number, number] = [250, 64, 18, 4.5];

/** Resolve a Beaufort preset (0..10, integer or fractional) or named `seaState`. */
export function resolveOceanPreset(options: {
  readonly seaState?: OceanSeaState;
  readonly beaufort?: number;
} = {}): BeaufortOceanPreset {
  if (options.seaState !== undefined && options.seaState !== "harbor" && options.seaState !== "windsea" && options.seaState !== "squall") {
    throw new RangeError(`resolveOceanPreset: invalid seaState "${String(options.seaState)}"`);
  }
  const b = options.beaufort ?? (options.seaState ? SEA_STATE_BEAUFORT[options.seaState] : SEA_STATE_BEAUFORT.windsea);
  if (!Number.isFinite(b) || b < 0 || b > 10) {
    throw new RangeError(`resolveOceanPreset: beaufort must be finite in [0, 10], got ${String(b)}`);
  }
  const loIdx = Math.floor(b);
  const hiIdx = Math.min(10, loIdx + 1);
  const frac = b - loIdx;
  if (frac <= 1e-9 || loIdx === hiIdx) {
    return BEAUFORT_PRESETS[loIdx]!;
  }
  const a = BEAUFORT_PRESETS[loIdx]!;
  const c = BEAUFORT_PRESETS[hiIdx]!;
  return {
    beaufort: b,
    label: `${a.label}–${c.label}`,
    windSpeedMps: lerp(a.windSpeedMps, c.windSpeedMps, frac),
    fetchMeters: lerp(a.fetchMeters, c.fetchMeters, frac),
    significantWaveHeight: lerp(a.significantWaveHeight, c.significantWaveHeight, frac),
    amplitudeScale: lerp(a.amplitudeScale, c.amplitudeScale, frac),
    choppiness: lerp(a.choppiness, c.choppiness, frac),
    whitecapThreshold: lerp(a.whitecapThreshold, c.whitecapThreshold, frac),
    swellBlend: lerp(a.swellBlend, c.swellBlend, frac)
  };
}

/* ========================================================================= */
/* 2. Phillips & JONSWAP Directional Spectra + Stockham Auto-Sort IFFT       */
/* ========================================================================= */

/** Classic Tessendorf Phillips directional ocean spectrum `P_h(k)`. */
export function evaluatePhillipsSpectrum(
  kx: number,
  kz: number,
  windSpeedMps: number,
  windDirX: number,
  windDirZ: number,
  amplitude = 1.0,
  smallWaveDamping = 0.001
): number {
  const k2 = kx * kx + kz * kz;
  if (k2 <= 1e-12 || windSpeedMps <= 0 || amplitude <= 0) return 0;
  const k = Math.sqrt(k2);
  const k4 = k2 * k2;
  const lMax = (windSpeedMps * windSpeedMps) / GRAVITY;
  const kL2 = k2 * lMax * lMax;
  if (kL2 <= 1e-12) return 0;
  const dirDot = (kx * windDirX + kz * windDirZ) / k;
  const directional = dirDot >= 0 ? dirDot * dirDot : 0.14 * dirDot * dirDot;
  const lSmall = lMax * smallWaveDamping;
  return amplitude * (Math.exp(-1 / kL2) / k4) * directional * Math.exp(-k2 * lSmall * lSmall);
}

/** Hasselmann et al. (1973) JONSWAP peak-enhanced wave frequency spectrum `S(ω)`. */
export function evaluateJonswapSpectrum(
  omega: number,
  windSpeedMps: number,
  fetchMeters: number,
  gamma = 3.3
): number {
  if (!Number.isFinite(omega) || omega <= 1e-6 || windSpeedMps <= 0 || fetchMeters <= 0) return 0;
  const u = Math.max(windSpeedMps, 0.25);
  const xHat = Math.max(10, (GRAVITY * fetchMeters) / (u * u));
  const alpha = 0.076 * (xHat ** -0.22);
  const omegaPeak = 22 * ((GRAVITY * GRAVITY) / (u * fetchMeters)) ** (1 / 3);
  const sigma = omega <= omegaPeak ? 0.07 : 0.09;
  const ratio = omegaPeak / omega;
  const r2 = ratio * ratio;
  const r4 = r2 * r2;
  const pm = (alpha * GRAVITY * GRAVITY) / (omega ** 5) * Math.exp(-1.25 * r4);
  const peakArg = -((omega - omegaPeak) ** 2) / (2 * sigma * sigma * omegaPeak * omegaPeak);
  const peakFactor = Math.pow(Math.max(1.0, gamma), Math.exp(Math.max(-40, peakArg)));
  const s = pm * peakFactor;
  return Number.isFinite(s) && s > 0 ? s : 0;
}

/**
 * Radix-2 Stockham auto-sort 1D inverse FFT (zero bit-reversal permutation):
 * computes `x[n] = (1/scale) * Σ_k X[k] * exp(+i * 2π * k * n / N)`.
 * Matches the GPU Stockham compute stage indexing 1:1.
 */
export function stockhamIfft1d(
  re: Float64Array,
  im: Float64Array,
  n: number,
  normalize = false
): void {
  if (!isPowerOfTwo(n) || n < 2) {
    throw new RangeError("stockhamIfft1d: n must be a power of two >= 2");
  }
  if (re.length < n || im.length < n) {
    throw new RangeError("stockhamIfft1d: input buffers smaller than n");
  }

  let srcRe = new Float64Array(n);
  let srcIm = new Float64Array(n);
  let dstRe = new Float64Array(n);
  let dstIm = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    srcRe[i] = re[i]!;
    srcIm[i] = im[i]!;
  }

  const stages = Math.round(Math.log2(n));
  for (let s = 0; s < stages; s += 1) {
    const m = 1 << s;
    const q = n >> (s + 1);
    const angleScale = Math.PI / m;
    for (let k = 0; k < m; k += 1) {
      const angle = angleScale * k;
      const wr = Math.cos(angle);
      const wi = Math.sin(angle);
      for (let p = 0; p < q; p += 1) {
        const idxA = k + p * m;
        const idxB = idxA + q * m;
        const ar = srcRe[idxA]!;
        const ai = srcIm[idxA]!;
        const br = srcRe[idxB]!;
        const bi = srcIm[idxB]!;
        const vr = br * wr - bi * wi;
        const vi = br * wi + bi * wr;
        const out0 = k + 2 * p * m;
        const out1 = out0 + m;
        dstRe[out0] = ar + vr;
        dstIm[out0] = ai + vi;
        dstRe[out1] = ar - vr;
        dstIm[out1] = ai - vi;
      }
    }
    const tmpRe = srcRe;
    srcRe = dstRe;
    dstRe = tmpRe;
    const tmpIm = srcIm;
    srcIm = dstIm;
    dstIm = tmpIm;
  }

  const invScale = normalize ? 1 / n : 1;
  for (let i = 0; i < n; i += 1) {
    re[i] = srcRe[i]! * invScale;
    im[i] = srcIm[i]! * invScale;
  }
}

/**
 * 2D Stockham auto-sort inverse FFT on an `n × n` row-major complex field.
 */
export function stockhamIfft2d(
  re: Float64Array,
  im: Float64Array,
  n: number,
  normalize = false
): void {
  if (!isPowerOfTwo(n) || n < 2) {
    throw new RangeError("stockhamIfft2d: n must be a power of two >= 2");
  }
  const size = n * n;
  if (re.length < size || im.length < size) {
    throw new RangeError("stockhamIfft2d: input buffers smaller than n*n");
  }
  const lineRe = new Float64Array(n);
  const lineIm = new Float64Array(n);

  // Horizontal Stockham passes
  for (let y = 0; y < n; y += 1) {
    const row = y * n;
    for (let x = 0; x < n; x += 1) {
      lineRe[x] = re[row + x]!;
      lineIm[x] = im[row + x]!;
    }
    stockhamIfft1d(lineRe, lineIm, n, normalize);
    for (let x = 0; x < n; x += 1) {
      re[row + x] = lineRe[x]!;
      im[row + x] = lineIm[x]!;
    }
  }

  // Vertical Stockham passes
  for (let x = 0; x < n; x += 1) {
    for (let y = 0; y < n; y += 1) {
      const idx = y * n + x;
      lineRe[y] = re[idx]!;
      lineIm[y] = im[idx]!;
    }
    stockhamIfft1d(lineRe, lineIm, n, normalize);
    for (let y = 0; y < n; y += 1) {
      const idx = y * n + x;
      re[idx] = lineRe[y]!;
      im[idx] = lineIm[y]!;
    }
  }
}

/* ========================================================================= */
/* 3. Multi-Cascade Tessendorf FFT Ocean Simulator (+ Sierra WebGL2 Fallback)*/
/* ========================================================================= */

export interface OceanFftOptions {
  /** Number of spectral cascades (`1 | 2 | 3 | 4`, default `3`). */
  readonly cascades?: OceanCascadeCount;
  /** Per-cascade FFT grid resolution (power of 2 in `[16, 256]`, default `32` for fast CPU eval, `128`/`256` on GPU). */
  readonly resolution?: number;
  /** Named sea-state preset (`"harbor" | "windsea" | "squall"`). */
  readonly seaState?: OceanSeaState;
  /** Optional WMO Beaufort scale override (`0..10`). */
  readonly beaufort?: number;
  /** Directional spectrum model (`"jonswap"` default or `"phillips"`). */
  readonly spectrum?: OceanSpectrumKind;
  /** Wind heading in degrees (`0 = +Z`, `90 = +X`, default `28`). */
  readonly windDirectionDeg?: number;
  /** Horizontal trochoidal chop scale override (defaults to Beaufort preset). */
  readonly choppiness?: number;
  /** Custom per-cascade patch lengths in metres (defaults to `[250, 64, 18, 4.5]`). */
  readonly cascadeLengths?: readonly number[];
  /** Backend preference; `"webgl2"` activates graceful Sierra analytical fallback. */
  readonly backend?: OceanBackendPreference;
  /** Deterministic PRNG seed (default `64090`). */
  readonly seed?: number;
}

export interface OceanCascadeState {
  readonly index: number;
  readonly lengthMeters: number;
  readonly resolution: number;
  readonly kMin: number;
  readonly kMax: number;
  /** Initial complex amplitudes `h0(k)` packed as `[re, im, conjRe(-k), conjIm(-k)]` per cell. */
  readonly h0: Float32Array;
  /** Angular frequency `ω(k)` per spectral cell. */
  readonly omega: Float32Array;
  /** Integrated initial spectral energy `Σ |h0(k)|²`. */
  readonly spectrumEnergy: number;
}

export interface OceanCascadeSpatialField {
  readonly resolution: number;
  readonly lengthMeters: number;
  readonly timeSeconds: number;
  /** Vertical elevation `h(x, z)` in metres. */
  readonly height: Float32Array;
  /** Horizontal trochoidal chop displacement `Dx(x, z)` in metres. */
  readonly chopX: Float32Array;
  /** Horizontal trochoidal chop displacement `Dz(x, z)` in metres. */
  readonly chopZ: Float32Array;
  /** Surface slope `∂h/∂x`. */
  readonly slopeX: Float32Array;
  /** Surface slope `∂h/∂z`. */
  readonly slopeZ: Float32Array;
  /** Surface folding Jacobian determinant `J(x, z)` (`< 1` indicates steep breaking crests). */
  readonly jacobian: Float32Array;
  /** Whitecap foam mask in `[0, 1]` derived from `max(0, threshold - J)`. */
  readonly foam: Float32Array;
}

export interface OceanSample {
  /** World-space displacement `[dx, dy, dz]` including horizontal trochoidal chop. */
  readonly displacement: readonly [number, number, number];
  /** Vertical surface elevation `y` in metres. */
  readonly height: number;
  /** Unit surface normal `[nx, ny, nz]`. */
  readonly normal: readonly [number, number, number];
  /** Folded surface Jacobian determinant (`1` = flat, `< threshold` = breaking whitecap). */
  readonly jacobian: number;
  /** Whitecap foam coverage in `[0, 1]`. */
  readonly foam: number;
}

/**
 * 1–4-cascade Tessendorf Stockham IFFT ocean simulator with Phillips/JONSWAP spectra,
 * horizontal trochoidal chop, Jacobian whitecap foam, and automatic Sierra analytical
 * fallback on WebGL2 devices without compute shaders.
 */
export class OceanFftCascadeSimulator {
  readonly cascadeCount: OceanCascadeCount;
  readonly resolution: number;
  readonly preset: BeaufortOceanPreset;
  readonly spectrumKind: OceanSpectrumKind;
  readonly windDirectionRad: number;
  readonly choppiness: number;
  readonly backend: OceanBackendPreference;
  readonly usingSierraFallback: boolean;
  readonly cascades: readonly OceanCascadeState[];

  private readonly sierraProbe: SierraBuoyancyProbe | null;
  private readonly cachedFields: (OceanCascadeSpatialField | null)[];

  constructor(options: OceanFftOptions = {}) {
    const cascades = options.cascades ?? 3;
    if (cascades !== 1 && cascades !== 2 && cascades !== 3 && cascades !== 4) {
      throw new RangeError(`OceanFftCascadeSimulator: cascades must be 1, 2, 3, or 4, got ${String(cascades)}`);
    }
    const resolution = options.resolution ?? 32;
    if (!isPowerOfTwo(resolution) || resolution < 16 || resolution > 256) {
      throw new RangeError("OceanFftCascadeSimulator: resolution must be a power of two in [16, 256]");
    }
    const spectrumKind: OceanSpectrumKind = options.spectrum ?? "jonswap";
    if (spectrumKind !== "jonswap" && spectrumKind !== "phillips") {
      throw new RangeError(`OceanFftCascadeSimulator: invalid spectrum "${String(spectrumKind)}"`);
    }
    const backend: OceanBackendPreference = options.backend ?? "auto";
    if (backend !== "auto" && backend !== "webgpu" && backend !== "webgl2") {
      throw new RangeError(`OceanFftCascadeSimulator: invalid backend "${String(backend)}"`);
    }
    const windDeg = options.windDirectionDeg ?? 28;
    if (!Number.isFinite(windDeg)) {
      throw new RangeError("OceanFftCascadeSimulator: windDirectionDeg must be finite");
    }

    this.preset = resolveOceanPreset({ seaState: options.seaState, beaufort: options.beaufort });
    const choppiness = options.choppiness ?? this.preset.choppiness;
    if (!Number.isFinite(choppiness) || choppiness < 0 || choppiness > 3) {
      throw new RangeError("OceanFftCascadeSimulator: choppiness must be finite in [0, 3]");
    }

    const lengths = options.cascadeLengths ?? DEFAULT_OCEAN_CASCADE_LENGTHS;
    if (lengths.length < cascades) {
      throw new RangeError("OceanFftCascadeSimulator: cascadeLengths must have at least cascades entries");
    }
    for (let i = 0; i < cascades; i += 1) {
      const len = lengths[i]!;
      if (!Number.isFinite(len) || len <= 0) {
        throw new RangeError(`OceanFftCascadeSimulator: cascadeLengths[${i}] must be positive finite`);
      }
    }

    this.cascadeCount = cascades;
    this.resolution = resolution;
    this.spectrumKind = spectrumKind;
    this.windDirectionRad = (windDeg * Math.PI) / 180;
    this.choppiness = choppiness;
    this.backend = backend;
    this.usingSierraFallback = backend === "webgl2";
    this.sierraProbe = this.usingSierraFallback ? createSierraBuoyancyProbe(64, false) : null;

    const windDirX = Math.sin(this.windDirectionRad);
    const windDirZ = Math.cos(this.windDirectionRad);
    const rand = mulberry32((options.seed ?? 64090) | 0);

    // Keep spectral peak well-formed even at Beaufort 0 while amplitudeScale drives exact wave height.
    const spectralWind = Math.max(this.preset.windSpeedMps, 2.2);
    const builtCascades: OceanCascadeState[] = [];
    let prevNyquist = 0;

    for (let c = 0; c < cascades; c += 1) {
      const lengthMeters = lengths[c]!;
      const dk = TAU / lengthMeters;
      const nyquist = (Math.PI * resolution) / lengthMeters;
      const kMin = c === 0 ? 0 : Math.min(prevNyquist * 0.55, nyquist * 0.35);
      const kMax = nyquist * 0.96;
      prevNyquist = nyquist;

      const h0RawRe = new Float32Array(resolution * resolution);
      const h0RawIm = new Float32Array(resolution * resolution);
      const omega = new Float32Array(resolution * resolution);
      const cascadeWeight = 1 / Math.sqrt(1 + c * 0.85);
      let rawEnergy = 0;

      for (let iy = 0; iy < resolution; iy += 1) {
        const nz = iy < resolution / 2 ? iy : iy - resolution;
        const kz = nz * dk;
        for (let ix = 0; ix < resolution; ix += 1) {
          const nx = ix < resolution / 2 ? ix : ix - resolution;
          const kx = nx * dk;
          const idx = iy * resolution + ix;
          const k = Math.hypot(kx, kz);
          if (k <= 1e-6 || k < kMin || k > kMax) {
            omega[idx] = 0;
            continue;
          }
          const w = sierraDispersion(k);
          omega[idx] = w;

          let sVal = 0;
          if (spectrumKind === "phillips") {
            sVal = evaluatePhillipsSpectrum(kx, kz, spectralWind, windDirX, windDirZ, 1.0, 0.0012);
          } else {
            // Convert 1D JONSWAP S(ω) to 2D wavenumber density S(ω) * (dω/dk) / k * D(θ).
            const dwdk = (GRAVITY + 3 * 0.000074 * k * k) / (2 * Math.max(w, 1e-5));
            const sOmega = evaluateJonswapSpectrum(w, spectralWind, this.preset.fetchMeters, 3.3);
            const cosTheta = (kx * windDirX + kz * windDirZ) / k;
            const spread = 0.06 + 0.94 * Math.pow(Math.max(0, cosTheta), 2) + 0.12 * Math.pow(Math.max(0, -cosTheta), 2);
            sVal = sOmega * (dwdk / k) * spread;
          }

          if (!Number.isFinite(sVal) || sVal <= 0) continue;
          // Box-Muller complex Gaussian draw (Hermitian conjugate paired below).
          const u1 = Math.max(1e-7, rand());
          const u2 = rand();
          const mag = Math.sqrt(-2 * Math.log(u1));
          const xiR = mag * Math.cos(TAU * u2);
          const xiI = mag * Math.sin(TAU * u2);
          const scale = Math.sqrt(0.5 * sVal * dk * dk) * cascadeWeight;
          const re = xiR * scale;
          const im = xiI * scale;
          h0RawRe[idx] = re;
          h0RawIm[idx] = im;
          rawEnergy += re * re + im * im;
        }
      }

      // Normalize cascade variance cleanly to Beaufort target significant wave height share.
      const targetBandHs = this.preset.significantWaveHeight * (cascadeWeight / Math.sqrt(cascades));
      const targetVariance = (targetBandHs / 4) ** 2;
      const normFactor = rawEnergy > 1e-18 ? Math.sqrt(targetVariance / rawEnergy) : 0;

      const h0 = new Float32Array(resolution * resolution * 4);
      let spectrumEnergy = 0;
      const mask = resolution - 1;
      for (let iy = 0; iy < resolution; iy += 1) {
        const negY = (resolution - iy) & mask;
        for (let ix = 0; ix < resolution; ix += 1) {
          const negX = (resolution - ix) & mask;
          const idx = iy * resolution + ix;
          const negIdx = negY * resolution + negX;
          const re = h0RawRe[idx]! * normFactor;
          const im = h0RawIm[idx]! * normFactor;
          const negRe = h0RawRe[negIdx]! * normFactor;
          const negIm = -h0RawIm[negIdx]! * normFactor;
          const o = idx * 4;
          h0[o] = re;
          h0[o + 1] = im;
          h0[o + 2] = negRe;
          h0[o + 3] = negIm;
          spectrumEnergy += re * re + im * im;
        }
      }

      builtCascades.push({
        index: c,
        lengthMeters,
        resolution,
        kMin,
        kMax,
        h0,
        omega,
        spectrumEnergy
      });
    }

    this.cascades = builtCascades;
    this.cachedFields = Array.from({ length: cascades }, () => null);
  }

  /** Spectral variance energy `Σ |h0(k)|²` for a single cascade (`0 .. cascadeCount - 1`). */
  computeSpectrumEnergy(cascadeIndex: number): number {
    if (!Number.isInteger(cascadeIndex) || cascadeIndex < 0 || cascadeIndex >= this.cascadeCount) {
      throw new RangeError(`OceanFftCascadeSimulator.computeSpectrumEnergy: invalid cascadeIndex ${String(cascadeIndex)}`);
    }
    return this.cascades[cascadeIndex]!.spectrumEnergy;
  }

  /** Total summed spectral variance energy across all active cascades. */
  totalSpectrumEnergy(): number {
    let sum = 0;
    for (const c of this.cascades) {
      sum += c.spectrumEnergy;
    }
    return sum;
  }

  /**
   * Evaluate one cascade at `timeSeconds` via 2D Stockham auto-sort IFFT, producing
   * vertical elevation, horizontal trochoidal chop `(Dx, Dz)`, slopes, Jacobian `J`,
   * and whitecap foam coverage.
   */
  evaluateCascadeAtTime(cascadeIndex: number, timeSeconds: number): OceanCascadeSpatialField {
    if (!Number.isInteger(cascadeIndex) || cascadeIndex < 0 || cascadeIndex >= this.cascadeCount) {
      throw new RangeError(`OceanFftCascadeSimulator.evaluateCascadeAtTime: invalid cascadeIndex ${String(cascadeIndex)}`);
    }
    if (!Number.isFinite(timeSeconds)) {
      throw new RangeError("OceanFftCascadeSimulator.evaluateCascadeAtTime: timeSeconds must be finite");
    }

    const cached = this.cachedFields[cascadeIndex];
    if (cached && cached.timeSeconds === timeSeconds) {
      return cached;
    }

    const cascade = this.cascades[cascadeIndex]!;
    const n = cascade.resolution;
    const cells = n * n;
    const dk = TAU / cascade.lengthMeters;

    const hRe = new Float64Array(cells);
    const hIm = new Float64Array(cells);
    const dxRe = new Float64Array(cells);
    const dxIm = new Float64Array(cells);
    const dzRe = new Float64Array(cells);
    const dzIm = new Float64Array(cells);
    const sxRe = new Float64Array(cells);
    const sxIm = new Float64Array(cells);
    const szRe = new Float64Array(cells);
    const szIm = new Float64Array(cells);
    const jxxRe = new Float64Array(cells);
    const jxxIm = new Float64Array(cells);
    const jzzRe = new Float64Array(cells);
    const jzzIm = new Float64Array(cells);
    const jxzRe = new Float64Array(cells);
    const jxzIm = new Float64Array(cells);

    for (let iy = 0; iy < n; iy += 1) {
      const nz = iy < n / 2 ? iy : iy - n;
      const kz = nz * dk;
      for (let ix = 0; ix < n; ix += 1) {
        const nx = ix < n / 2 ? ix : ix - n;
        const kx = nx * dk;
        const idx = iy * n + ix;
        const w = cascade.omega[idx]!;
        if (w <= 0) continue;

        const phase = w * timeSeconds;
        const c = Math.cos(phase);
        const s = Math.sin(phase);
        const o = idx * 4;
        const h0r = cascade.h0[o]!;
        const h0i = cascade.h0[o + 1]!;
        const hmr = cascade.h0[o + 2]!;
        const hmi = cascade.h0[o + 3]!;

        // h~(k, t) = h0(k) * e^(iωt) + conj(h0(-k)) * e^(-iωt)
        const tr = (h0r * c - h0i * s) + (hmr * c + hmi * s);
        const ti = (h0r * s + h0i * c) + (hmi * c - hmr * s);
        hRe[idx] = tr;
        hIm[idx] = ti;

        // Slopes: i*kx*h~, i*kz*h~
        sxRe[idx] = -kx * ti;
        sxIm[idx] = kx * tr;
        szRe[idx] = -kz * ti;
        szIm[idx] = kz * tr;

        const k = Math.hypot(kx, kz);
        if (k > 1e-6) {
          const invK = 1 / k;
          const kxn = kx * invK;
          const kzn = kz * invK;
          // Trochoidal horizontal displacement D(k) = -i * (k / |k|) * h~(k, t)
          dxRe[idx] = kxn * ti;
          dxIm[idx] = -kxn * tr;
          dzRe[idx] = kzn * ti;
          dzIm[idx] = -kzn * tr;
          // Horizontal displacement derivatives: ∂Dx/∂x = (kx²/|k|)*h~, ∂Dz/∂z = (kz²/|k|)*h~, ∂Dx/∂z = (kx*kz/|k|)*h~
          const fxx = kx * kxn;
          const fzz = kz * kzn;
          const fxz = kx * kzn;
          jxxRe[idx] = fxx * tr;
          jxxIm[idx] = fxx * ti;
          jzzRe[idx] = fzz * tr;
          jzzIm[idx] = fzz * ti;
          jxzRe[idx] = fxz * tr;
          jxzIm[idx] = fxz * ti;
        }
      }
    }

    stockhamIfft2d(hRe, hIm, n, false);
    stockhamIfft2d(dxRe, dxIm, n, false);
    stockhamIfft2d(dzRe, dzIm, n, false);
    stockhamIfft2d(sxRe, sxIm, n, false);
    stockhamIfft2d(szRe, szIm, n, false);
    stockhamIfft2d(jxxRe, jxxIm, n, false);
    stockhamIfft2d(jzzRe, jzzIm, n, false);
    stockhamIfft2d(jxzRe, jxzIm, n, false);

    const height = new Float32Array(cells);
    const chopX = new Float32Array(cells);
    const chopZ = new Float32Array(cells);
    const slopeX = new Float32Array(cells);
    const slopeZ = new Float32Array(cells);
    const jacobian = new Float32Array(cells);
    const foam = new Float32Array(cells);
    const lam = this.choppiness;
    const foamThresh = this.preset.whitecapThreshold;

    for (let i = 0; i < cells; i += 1) {
      height[i] = hRe[i]!;
      chopX[i] = lam * dxRe[i]!;
      chopZ[i] = lam * dzRe[i]!;
      slopeX[i] = sxRe[i]!;
      slopeZ[i] = szRe[i]!;
      const jxx = 1 + lam * jxxRe[i]!;
      const jzz = 1 + lam * jzzRe[i]!;
      const jxz = lam * jxzRe[i]!;
      const j = jxx * jzz - jxz * jxz;
      jacobian[i] = j;
      foam[i] = clamp((foamThresh - j) * 1.4, 0, 1);
    }

    const field: OceanCascadeSpatialField = {
      resolution: n,
      lengthMeters: cascade.lengthMeters,
      timeSeconds,
      height,
      chopX,
      chopZ,
      slopeX,
      slopeZ,
      jacobian,
      foam
    };
    this.cachedFields[cascadeIndex] = field;
    return field;
  }

  /**
   * Sample summed multi-cascade ocean displacement, unit normal, Jacobian, and whitecap foam
   * at world `(x, z, timeSeconds)`. Automatically uses the Sierra analytical fallback when
   * configured with `backend: "webgl2"`.
   */
  sampleOceanAt(x: number, z: number, timeSeconds: number): OceanSample {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(timeSeconds)) {
      throw new RangeError("OceanFftCascadeSimulator.sampleOceanAt: x, z, and timeSeconds must be finite");
    }

    if (this.usingSierraFallback && this.sierraProbe) {
      const slope: [number, number] = [0, 0];
      const scale = Math.max(0.2, this.preset.significantWaveHeight * 0.45);
      const rawH = this.sierraProbe(x, z, timeSeconds, slope);
      const h = rawH * scale;
      const sx = slope[0] * scale;
      const sz = slope[1] * scale;
      const invLen = 1 / Math.hypot(-sx, 1, -sz);
      const steepness = Math.hypot(sx, sz);
      const j = Math.max(-0.5, 1 - steepness * this.choppiness);
      const foam = clamp((this.preset.whitecapThreshold - j) * 1.25, 0, 1);
      return {
        displacement: [-sx * 0.35 * this.choppiness, h, -sz * 0.35 * this.choppiness],
        height: h,
        normal: [-sx * invLen, invLen, -sz * invLen],
        jacobian: j,
        foam
      };
    }

    let dx = 0;
    let dy = 0;
    let dz = 0;
    let sx = 0;
    let sz = 0;
    let minJ = 1;
    let maxFoam = 0;

    for (let c = 0; c < this.cascadeCount; c += 1) {
      const field = this.evaluateCascadeAtTime(c, timeSeconds);
      const n = field.resolution;
      const mask = n - 1;
      const u = ((x / field.lengthMeters) % 1 + 1) % 1 * n;
      const v = ((z / field.lengthMeters) % 1 + 1) % 1 * n;
      const ix0 = Math.floor(u) & mask;
      const iz0 = Math.floor(v) & mask;
      const ix1 = (ix0 + 1) & mask;
      const iz1 = (iz0 + 1) & mask;
      const fx = u - Math.floor(u);
      const fz = v - Math.floor(v);

      const i00 = iz0 * n + ix0;
      const i10 = iz0 * n + ix1;
      const i01 = iz1 * n + ix0;
      const i11 = iz1 * n + ix1;
      const bilerp = (arr: Float32Array): number => {
        const a = arr[i00]! * (1 - fx) + arr[i10]! * fx;
        const b = arr[i01]! * (1 - fx) + arr[i11]! * fx;
        return a * (1 - fz) + b * fz;
      };

      dx += bilerp(field.chopX);
      dy += bilerp(field.height);
      dz += bilerp(field.chopZ);
      sx += bilerp(field.slopeX);
      sz += bilerp(field.slopeZ);
      minJ = Math.min(minJ, bilerp(field.jacobian));
      maxFoam = Math.max(maxFoam, bilerp(field.foam));
    }

    const invLen = 1 / Math.hypot(-sx, 1, -sz);
    return {
      displacement: [dx, dy, dz],
      height: dy,
      normal: [-sx * invLen, invLen, -sz * invLen],
      jacobian: minJ,
      foam: maxFoam
    };
  }
}

/* ========================================================================= */
/* 4. WebGPU Compute Stockham IFFT Ocean WGSL Shaders                        */
/* ========================================================================= */

export interface OceanFftComputeShaderBundle {
  readonly initialSpectrumWgsl: string;
  readonly timeEvolutionWgsl: string;
  readonly stockhamHorizontalWgsl: string;
  readonly stockhamVerticalWgsl: string;
  readonly assembleDisplacementFoamWgsl: string;
}

const OCEAN_INITIAL_SPECTRUM_WGSL = /* wgsl */ `
struct OceanInitUniforms {
  resolution: u32,
  spectrumKind: u32,
  seed: u32,
  _pad: u32,
  patchLength: f32,
  windSpeed: f32,
  windDirX: f32,
  windDirZ: f32,
  fetchMeters: f32,
  amplitudeScale: f32,
  kMin: f32,
  kMax: f32,
};

@group(0) @binding(0) var<uniform> u_init: OceanInitUniforms;
@group(0) @binding(1) var<storage, read_write> h0Out: array<vec4<f32>>;

fn hashU32(xIn: u32) -> f32 {
  var x = xIn;
  x = ((x >> 16u) ^ x) * 0x45d9f3bu;
  x = ((x >> 16u) ^ x) * 0x45d9f3bu;
  x = (x >> 16u) ^ x;
  return f32(x) / 4294967296.0;
}

fn oceanDispersion(k: f32) -> f32 {
  let kk = max(k, 0.0);
  return sqrt(9.81 * kk + 0.000074 * kk * kk * kk);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = u_init.resolution;
  if (gid.x >= n || gid.y >= n) { return; }
  let halfN = i32(n / 2u);
  let nx = select(i32(gid.x) - i32(n), i32(gid.x), i32(gid.x) < halfN);
  let nz = select(i32(gid.y) - i32(n), i32(gid.y), i32(gid.y) < halfN);
  let dk = 6.28318530718 / max(u_init.patchLength, 0.1);
  let kx = f32(nx) * dk;
  let kz = f32(nz) * dk;
  let k = length(vec2<f32>(kx, kz));
  let idx = gid.y * n + gid.x;

  if (k <= 1e-5 || k < u_init.kMin || k > u_init.kMax) {
    h0Out[idx] = vec4<f32>(0.0);
    return;
  }

  let omega = oceanDispersion(k);
  let wSpeed = max(u_init.windSpeed, 1.5);
  let cosT = (kx * u_init.windDirX + kz * u_init.windDirZ) / k;
  let dirSpread = 0.06 + 0.94 * pow(max(0.0, cosT), 2.0) + 0.12 * pow(max(0.0, -cosT), 2.0);
  let lMax = (wSpeed * wSpeed) / 9.81;
  let k2 = k * k;
  let phillips = (exp(-1.0 / max(1e-6, k2 * lMax * lMax)) / (k2 * k2)) * dirSpread * exp(-k2 * (lMax * 0.0012) * (lMax * 0.0012));

  let xHat = max(10.0, (9.81 * u_init.fetchMeters) / (wSpeed * wSpeed));
  let alpha = 0.076 * pow(xHat, -0.22);
  let omegaP = 22.0 * pow((9.81 * 9.81) / max(1.0, wSpeed * u_init.fetchMeters), 1.0 / 3.0);
  let sigma = select(0.09, 0.07, omega <= omegaP);
  let r = omegaP / max(omega, 1e-4);
  let pm = (alpha * 9.81 * 9.81) / pow(max(omega, 1e-3), 5.0) * exp(-1.25 * r * r * r * r);
  let peak = pow(3.3, exp(max(-40.0, -pow(omega - omegaP, 2.0) / (2.0 * sigma * sigma * omegaP * omegaP))));
  let dwdk = (9.81 + 3.0 * 0.000074 * k2) / (2.0 * max(omega, 1e-4));
  let jonswap = pm * peak * (dwdk / k) * dirSpread;

  let density = select(jonswap, phillips, u_init.spectrumKind == 1u);
  let s0 = u_init.seed ^ (idx * 747796405u + 2891336453u);
  let u1 = max(1e-6, hashU32(s0));
  let u2 = hashU32(s0 ^ 0x9e3779b9u);
  let gauss = sqrt(-2.0 * log(u1));
  let amp = sqrt(max(0.0, 0.5 * density * dk * dk)) * u_init.amplitudeScale;
  h0Out[idx] = vec4<f32>(gauss * cos(6.2831853 * u2) * amp, gauss * sin(6.2831853 * u2) * amp, omega, k);
}
`;

const OCEAN_TIME_EVOLUTION_WGSL = /* wgsl */ `
struct OceanTimeUniforms {
  resolution: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  patchLength: f32,
  timeSeconds: f32,
  choppiness: f32,
  _pad3: f32,
};

@group(0) @binding(0) var<uniform> u_time: OceanTimeUniforms;
@group(0) @binding(1) var<storage, read> h0In: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> heightSpec: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read_write> chopXSpec: array<vec2<f32>>;
@group(0) @binding(4) var<storage, read_write> chopZSpec: array<vec2<f32>>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = u_time.resolution;
  if (gid.x >= n || gid.y >= n) { return; }
  let mask = n - 1u;
  let negX = (n - gid.x) & mask;
  let negY = (n - gid.y) & mask;
  let idx = gid.y * n + gid.x;
  let negIdx = negY * n + negX;

  let h0 = h0In[idx];
  let hm = h0In[negIdx];
  let phase = h0.z * u_time.timeSeconds;
  let c = cos(phase);
  let s = sin(phase);

  let tr = (h0.x * c - h0.y * s) + (hm.x * c - hm.y * s);
  let ti = (h0.x * s + h0.y * c) + (-hm.y * c - hm.x * s);
  heightSpec[idx] = vec2<f32>(tr, ti);

  let halfN = i32(n / 2u);
  let nx = select(i32(gid.x) - i32(n), i32(gid.x), i32(gid.x) < halfN);
  let nz = select(i32(gid.y) - i32(n), i32(gid.y), i32(gid.y) < halfN);
  let dk = 6.28318530718 / max(u_time.patchLength, 0.1);
  let kx = f32(nx) * dk;
  let kz = f32(nz) * dk;
  let k = max(h0.w, 1e-6);
  let kxn = kx / k;
  let kzn = kz / k;
  chopXSpec[idx] = vec2<f32>(kxn * ti, -kxn * tr) * u_time.choppiness;
  chopZSpec[idx] = vec2<f32>(kzn * ti, -kzn * tr) * u_time.choppiness;
}
`;

const OCEAN_STOCKHAM_HORIZONTAL_WGSL = /* wgsl */ `
struct StockhamStageUniforms {
  resolution: u32,
  stageM: u32,
  stageQ: u32,
  _pad: u32,
};

@group(0) @binding(0) var<uniform> u_stage: StockhamStageUniforms;
@group(0) @binding(1) var<storage, read> srcBuf: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> dstBuf: array<vec2<f32>>;

@compute @workgroup_size(64, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = u_stage.resolution;
  let halfN = n / 2u;
  if (gid.x >= halfN || gid.y >= n) { return; }
  let m = u_stage.stageM;
  let q = u_stage.stageQ;
  let p = gid.x / m;
  let k = gid.x - p * m;
  let row = gid.y * n;
  let idxA = row + k + p * m;
  let idxB = idxA + q * m;
  let angle = (3.14159265359 * f32(k)) / f32(m);
  let wr = cos(angle);
  let wi = sin(angle);
  let a = srcBuf[idxA];
  let b = srcBuf[idxB];
  let v = vec2<f32>(b.x * wr - b.y * wi, b.x * wi + b.y * wr);
  let out0 = row + k + 2u * p * m;
  dstBuf[out0] = a + v;
  dstBuf[out0 + m] = a - v;
}
`;

const OCEAN_STOCKHAM_VERTICAL_WGSL = /* wgsl */ `
struct StockhamStageUniforms {
  resolution: u32,
  stageM: u32,
  stageQ: u32,
  _pad: u32,
};

@group(0) @binding(0) var<uniform> u_stage: StockhamStageUniforms;
@group(0) @binding(1) var<storage, read> srcBuf: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> dstBuf: array<vec2<f32>>;

@compute @workgroup_size(1, 64, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = u_stage.resolution;
  let halfN = n / 2u;
  if (gid.x >= n || gid.y >= halfN) { return; }
  let m = u_stage.stageM;
  let q = u_stage.stageQ;
  let p = gid.y / m;
  let k = gid.y - p * m;
  let idxA = (k + p * m) * n + gid.x;
  let idxB = (k + (p + q) * m) * n + gid.x;
  let angle = (3.14159265359 * f32(k)) / f32(m);
  let wr = cos(angle);
  let wi = sin(angle);
  let a = srcBuf[idxA];
  let b = srcBuf[idxB];
  let v = vec2<f32>(b.x * wr - b.y * wi, b.x * wi + b.y * wr);
  let out0 = (k + 2u * p * m) * n + gid.x;
  dstBuf[out0] = a + v;
  dstBuf[out0 + m * n] = a - v;
}
`;

const OCEAN_ASSEMBLE_WGSL = /* wgsl */ `
struct AssembleUniforms {
  resolution: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  patchLength: f32,
  whitecapThreshold: f32,
  _pad3: f32,
  _pad4: f32,
};

@group(0) @binding(0) var<uniform> u_asm: AssembleUniforms;
@group(0) @binding(1) var<storage, read> heightBuf: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> chopXBuf: array<vec2<f32>>;
@group(0) @binding(3) var<storage, read> chopZBuf: array<vec2<f32>>;
@group(0) @binding(4) var<storage, read_write> displacementOut: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> normalFoamOut: array<vec4<f32>>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = u_asm.resolution;
  if (gid.x >= n || gid.y >= n) { return; }
  let mask = n - 1u;
  let xm = (gid.x + mask) & mask;
  let xp = (gid.x + 1u) & mask;
  let ym = (gid.y + mask) & mask;
  let yp = (gid.y + 1u) & mask;
  let row = gid.y * n;
  let idx = row + gid.x;
  let step2 = (2.0 * u_asm.patchLength) / f32(n);

  let h = heightBuf[idx].x;
  let dx = chopXBuf[idx].x;
  let dz = chopZBuf[idx].x;

  let dhdx = (heightBuf[row + xp].x - heightBuf[row + xm].x) / step2;
  let dhdz = (heightBuf[yp * n + gid.x].x - heightBuf[ym * n + gid.x].x) / step2;
  let dxdx = 1.0 + (chopXBuf[row + xp].x - chopXBuf[row + xm].x) / step2;
  let dzdz = 1.0 + (chopZBuf[yp * n + gid.x].x - chopZBuf[ym * n + gid.x].x) / step2;
  let dxdz = (chopXBuf[yp * n + gid.x].x - chopXBuf[ym * n + gid.x].x) / step2;
  let jacobian = dxdx * dzdz - dxdz * dxdz;
  let foam = clamp((u_asm.whitecapThreshold - jacobian) * 1.4, 0.0, 1.0);
  let normal = normalize(vec3<f32>(-dhdx, 1.0, -dhdz));

  displacementOut[idx] = vec4<f32>(dx, h, dz, jacobian);
  normalFoamOut[idx] = vec4<f32>(normal, foam);
}
`;

/** Return the 5-stage WebGPU compute WGSL Stockham IFFT ocean shader bundle. */
export function createOceanFftComputeShaders(): OceanFftComputeShaderBundle {
  return {
    initialSpectrumWgsl: OCEAN_INITIAL_SPECTRUM_WGSL,
    timeEvolutionWgsl: OCEAN_TIME_EVOLUTION_WGSL,
    stockhamHorizontalWgsl: OCEAN_STOCKHAM_HORIZONTAL_WGSL,
    stockhamVerticalWgsl: OCEAN_STOCKHAM_VERTICAL_WGSL,
    assembleDisplacementFoamWgsl: OCEAN_ASSEMBLE_WGSL
  };
}

/* ========================================================================= */
/* 5. Plunging Curling Shore Breakers, Breakwater Spray & Swash Foam         */
/* ========================================================================= */

export interface ShoreBreakerConfig {
  readonly enabled?: boolean;
  /** Depth (metres) at which incoming waves begin plunging/curling (default `2.6`). */
  readonly breakDepthMeters?: number;
  /** Forward barrel curl amplitude multiplier (default `0.85`). */
  readonly barrelCurlStrength?: number;
  /** Incoming surf wave period in seconds (default `7.2`). */
  readonly wavePeriodSeconds?: number;
  /** Unit XZ direction toward the shoreline (default `[0, 1]`). */
  readonly shoreDirection?: readonly [number, number];
  /** Enable seawall/breakwater wave-impact spray calculation (default `true`). */
  readonly breakwaterSpray?: boolean;
  /** Enable beach swash run-up foam (default `true`). */
  readonly swashFoam?: boolean;
}

export interface ShoreBreakerSample {
  /** Smooth surf-zone energy weight (`1` inside surf zone, `0` in deep water). */
  readonly energyFade: number;
  /** Bounded Green's-law shoaling amplification factor. */
  readonly shoalingFactor: number;
  /** Plunging barrel progress in `[0, 1]`. */
  readonly plungeProgress: number;
  /** Curling lip world-space displacement `[dx, dy, dz]` in metres. */
  readonly curlDisplacement: readonly [number, number, number];
  /** Aerated barrel & lip tube foam intensity in `[0, 1]`. */
  readonly tubeFoam: number;
  /** Beach swash run-up lace foam intensity in `[0, 1]`. */
  readonly swashFoam: number;
  /** Breakwater impact potential in `[0, 1]`. */
  readonly breakwaterSprayPotential: number;
}

/**
 * Evaluate plunging curling shore breakers, surf-zone shoaling, depth fade,
 * and beach swash run-up foam at `(waterDepthMeters, shoreDistanceMeters, timeSeconds)`.
 */
export function evaluateShoreBreaker(
  waterDepthMeters: number,
  shoreDistanceMeters: number,
  timeSeconds: number,
  config: ShoreBreakerConfig = {}
): ShoreBreakerSample {
  if (!Number.isFinite(waterDepthMeters) || waterDepthMeters < 0) {
    throw new RangeError("evaluateShoreBreaker: waterDepthMeters must be finite and >= 0");
  }
  if (!Number.isFinite(shoreDistanceMeters) || !Number.isFinite(timeSeconds)) {
    throw new RangeError("evaluateShoreBreaker: shoreDistanceMeters and timeSeconds must be finite");
  }
  const breakDepth = config.breakDepthMeters ?? 2.6;
  const barrelStrength = config.barrelCurlStrength ?? 0.85;
  const period = config.wavePeriodSeconds ?? 7.2;
  if (!Number.isFinite(breakDepth) || breakDepth <= 0) {
    throw new RangeError("evaluateShoreBreaker: breakDepthMeters must be finite and > 0");
  }
  if (!Number.isFinite(barrelStrength) || barrelStrength < 0) {
    throw new RangeError("evaluateShoreBreaker: barrelCurlStrength must be finite and >= 0");
  }
  if (!Number.isFinite(period) || period <= 0) {
    throw new RangeError("evaluateShoreBreaker: wavePeriodSeconds must be finite and > 0");
  }

  if (config.enabled === false) {
    return {
      energyFade: 0,
      shoalingFactor: 1,
      plungeProgress: 0,
      curlDisplacement: [0, 0, 0],
      tubeFoam: 0,
      swashFoam: 0,
      breakwaterSprayPotential: 0
    };
  }

  const rawDir = config.shoreDirection ?? [0, 1];
  const dirLen = Math.hypot(rawDir[0], rawDir[1]);
  if (!Number.isFinite(dirLen) || dirLen <= 1e-6) {
    throw new RangeError("evaluateShoreBreaker: shoreDirection must be a finite non-zero 2D vector");
  }
  const dirX = rawDir[0] / dirLen;
  const dirZ = rawDir[1] / dirLen;

  // Smooth depth fade: 1 inside surf zone, 0 cleanly in deep water (> 3.2 * breakDepth).
  const energyFade = 1 - smoothstep(breakDepth * 1.15, breakDepth * 3.2, waterDepthMeters);
  const shoalingFactor = 1 + (Math.pow(breakDepth / Math.max(waterDepthMeters, 0.25), 0.25) - 1) * energyFade;

  const wavePhase = (shoreDistanceMeters * 0.48 - (TAU / period) * timeSeconds);
  const crestWave = 0.5 + 0.5 * Math.cos(wavePhase);
  const breakBand =
    smoothstep(0.08 * breakDepth, 0.45 * breakDepth, waterDepthMeters) *
    (1 - smoothstep(0.85 * breakDepth, 1.55 * breakDepth, waterDepthMeters));
  const plungeProgress = clamp(breakBand * Math.pow(crestWave, 1.5) * energyFade, 0, 1);

  const forwardThrow = plungeProgress * barrelStrength * Math.min(waterDepthMeters * 0.65, breakDepth * 0.6);
  const crestLift = energyFade * (0.28 * waterDepthMeters * crestWave + 0.45 * plungeProgress * barrelStrength);
  const curlDisplacement: readonly [number, number, number] = [
    dirX * forwardThrow,
    crestLift,
    dirZ * forwardThrow
  ];

  const tubeFoam = clamp(plungeProgress * 1.15 * (0.65 + 0.35 * Math.sin(wavePhase + 0.7)), 0, 1);
  const swashZone = 1 - smoothstep(0.05, Math.max(0.45, breakDepth * 0.32), waterDepthMeters);
  const swashPulse = 0.55 + 0.45 * Math.sin((TAU / period) * timeSeconds - shoreDistanceMeters * 0.9);
  const swashFoam = config.swashFoam === false ? 0 : clamp(swashZone * swashPulse * energyFade, 0, 1);
  const breakwaterSprayPotential = config.breakwaterSpray === false
    ? 0
    : clamp(energyFade * crestWave * smoothstep(0.1, breakDepth * 1.2, waterDepthMeters), 0, 1);

  return {
    energyFade,
    shoalingFactor,
    plungeProgress,
    curlDisplacement,
    tubeFoam,
    swashFoam,
    breakwaterSprayPotential
  };
}

export interface BreakwaterSpraySample {
  /** Peak vertical spray plume height above seawall crest (metres). */
  readonly sprayHeightMeters: number;
  /** Spray sheet optical density / opacity in `[0, 1]`. */
  readonly sheetOpacity: number;
  /** Wind-driven horizontal throw distance over the seawall (metres). */
  readonly horizontalThrowMeters: number;
  /** Aerated descending foam veil coverage in `[0, 1]`. */
  readonly foamVeilIntensity: number;
}

/**
 * Evaluate breakwater/seawall wave-impact spray sheet dynamics from approaching wave height,
 * impact speed, proximity to the wall, wind speed, and time.
 */
export function evaluateBreakwaterSpray(
  waveHeightMeters: number,
  impactVelocityMps: number,
  wallDistanceMeters: number,
  windSpeedMps: number,
  timeSeconds: number
): BreakwaterSpraySample {
  if (
    !Number.isFinite(waveHeightMeters) || waveHeightMeters < 0 ||
    !Number.isFinite(impactVelocityMps) || impactVelocityMps < 0 ||
    !Number.isFinite(wallDistanceMeters) || wallDistanceMeters < 0 ||
    !Number.isFinite(windSpeedMps) || windSpeedMps < 0 ||
    !Number.isFinite(timeSeconds)
  ) {
    throw new RangeError("evaluateBreakwaterSpray: all inputs must be finite and non-negative");
  }

  const wallProximity = 1 - smoothstep(0.5, 6.5, wallDistanceMeters);
  if (wallProximity <= 1e-5 || waveHeightMeters <= 1e-4 || impactVelocityMps <= 1e-4) {
    return {
      sprayHeightMeters: 0,
      sheetOpacity: 0,
      horizontalThrowMeters: 0,
      foamVeilIntensity: 0
    };
  }

  const impactPulse = 0.55 + 0.45 * Math.sin(timeSeconds * 1.45) ** 2;
  const kineticHeight = (impactVelocityMps * impactVelocityMps) / (2 * GRAVITY);
  const sprayHeightMeters = (waveHeightMeters * 1.85 + kineticHeight * 0.9) * wallProximity * impactPulse;
  const horizontalThrowMeters = Math.sqrt(Math.max(0, sprayHeightMeters)) * (0.45 + 0.14 * windSpeedMps);
  const sheetOpacity = clamp(wallProximity * impactPulse * smoothstep(0.15, 2.2, waveHeightMeters + kineticHeight * 0.5), 0, 0.96);
  const foamVeilIntensity = clamp(sheetOpacity * 0.85, 0, 1);

  return {
    sprayHeightMeters,
    sheetOpacity,
    horizontalThrowMeters,
    foamVeilIntensity
  };
}

/* ========================================================================= */
/* 6. Dual GLSL ES 3.00 + WGSL Open-Ocean FFT Surface Render Shaders         */
/* ========================================================================= */

const OCEAN_FFT_SURFACE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_worldOffset", kind: "vec3" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyZenithColor", kind: "vec3" },
  { name: "u_skyHorizonColor", kind: "vec3" },
  { name: "u_deepColor", kind: "vec3" },
  { name: "u_scatterColor", kind: "vec3" },
  { name: "u_absorption", kind: "vec3" },
  { name: "u_cascadeLengths", kind: "vec4" },
  { name: "u_oceanParams", kind: "vec4" },
  { name: "u_shoreParams", kind: "vec4" },
  { name: "u_displacementMap0", kind: "texture2d" },
  { name: "u_normalFoamMap0", kind: "texture2d" },
  { name: "u_time", kind: "float" }
];

const OCEAN_FFT_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.ocean.fft — multi-cascade FFT ocean surface + shore breaker curl.
in vec3 a_position;
in float a_waterDepth;

uniform mat4 u_viewProjection;
uniform vec3 u_worldOffset;
uniform vec4 u_cascadeLengths; // [L0, L1, L2, L3]
uniform vec4 u_oceanParams;    // [waterHeight, cascadeCount, choppiness, useSierraFallback]
uniform vec4 u_shoreParams;    // [breakDepth, barrelCurl, swashEnabled, breakwaterSprayEnabled]
uniform highp sampler2D u_displacementMap0;
uniform float u_time;

out vec3 v_worldPos;
out vec2 v_worldXZ;
out float v_waterDepth;
out float v_jacobian;
out float v_plunge;

void main() {
  vec2 xz = a_position.xz + u_worldOffset.xz;
  float L0 = max(u_cascadeLengths.x, 1.0);
  float L1 = max(u_cascadeLengths.y, 1.0);
  vec4 disp0 = textureLod(u_displacementMap0, xz / L0, 0.0);
  vec4 disp1 = u_oceanParams.y > 1.5
    ? textureLod(u_displacementMap0, xz / L1 + vec2(0.17, 0.31), 0.0) * 0.45
    : vec4(0.0, 0.0, 0.0, 1.0);

  vec3 totalDisp = disp0.xyz + disp1.xyz;
  float jac = min(disp0.w, disp1.w);

  // Graceful Sierra analytical fallback path when FFT maps are unbound on WebGL2
  if (u_oceanParams.w > 0.5) {
    float w1 = sin(xz.x * 0.24 + xz.y * 0.19 + u_time * 1.45);
    float w2 = cos(xz.x * 0.52 - xz.y * 0.44 - u_time * 2.05);
    totalDisp = vec3(w1 * 0.18 * u_oceanParams.z, (w1 * 0.32 + w2 * 0.14), w2 * 0.16 * u_oceanParams.z);
    jac = 1.0 - 0.35 * abs(w1);
  }

  // Plunging curling shore breaker modulation
  float breakDepth = max(u_shoreParams.x, 0.25);
  float energyFade = 1.0 - smoothstep(breakDepth * 1.15, breakDepth * 3.2, a_waterDepth);
  float wavePhase = xz.y * 0.48 - u_time * 0.87;
  float crest = 0.5 + 0.5 * cos(wavePhase);
  float breakBand = smoothstep(0.08 * breakDepth, 0.45 * breakDepth, a_waterDepth)
                  * (1.0 - smoothstep(0.85 * breakDepth, 1.55 * breakDepth, a_waterDepth));
  float plunge = clamp(breakBand * pow(crest, 1.5) * energyFade, 0.0, 1.0);
  totalDisp.z += plunge * u_shoreParams.y * min(a_waterDepth * 0.65, breakDepth * 0.6);
  totalDisp.y += energyFade * (0.24 * a_waterDepth * crest + 0.42 * plunge * u_shoreParams.y);

  vec3 wp = vec3(xz.x + totalDisp.x, u_oceanParams.x + totalDisp.y, xz.y + totalDisp.z);
  v_worldPos = wp;
  v_worldXZ = xz;
  v_waterDepth = a_waterDepth;
  v_jacobian = jac;
  v_plunge = plunge;
  gl_Position = u_viewProjection * vec4(wp, 1.0);
}
`;

const OCEAN_FFT_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.ocean.fft — multi-cascade FFT normal, Jacobian whitecaps, swash & breakwater spray foam.
in vec3 v_worldPos;
in vec2 v_worldXZ;
in float v_waterDepth;
in float v_jacobian;
in float v_plunge;
out vec4 o_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyZenithColor;
uniform vec3 u_skyHorizonColor;
uniform vec3 u_deepColor;
uniform vec3 u_scatterColor;
uniform vec3 u_absorption;
uniform vec4 u_cascadeLengths;
uniform vec4 u_oceanParams;
uniform vec4 u_shoreParams;
uniform highp sampler2D u_normalFoamMap0;
uniform float u_time;

void main() {
  float L0 = max(u_cascadeLengths.x, 1.0);
  float L1 = max(u_cascadeLengths.y, 1.0);
  vec4 nf0 = textureLod(u_normalFoamMap0, v_worldXZ / L0, 0.0);
  vec4 nf1 = u_oceanParams.y > 1.5
    ? textureLod(u_normalFoamMap0, v_worldXZ / L1 + vec2(0.17, 0.31), 0.0)
    : vec4(0.0, 1.0, 0.0, 0.0);

  vec3 N = normalize(nf0.xyz + vec3(nf1.x, 0.0, nf1.z) * 0.55);
  if (u_oceanParams.w > 0.5) {
    float sx = 0.09 * cos(v_worldXZ.x * 0.24 + v_worldXZ.y * 0.19 + u_time * 1.45);
    float sz = -0.07 * sin(v_worldXZ.x * 0.52 - v_worldXZ.y * 0.44 - u_time * 2.05);
    N = normalize(vec3(-sx, 1.0, -sz));
  }

  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  vec3 H = normalize(L + V);
  float ndv = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  vec3 R = reflect(-V, N);
  vec3 skyRefl = mix(u_skyHorizonColor, u_skyZenithColor, clamp(R.y * 1.5, 0.0, 1.0));
  vec3 T = exp(-max(u_absorption, vec3(0.0)) * max(v_waterDepth, 0.0));
  vec3 body = mix(u_deepColor, u_scatterColor, T.g * 0.65 + 0.18);
  float sss = pow(max(dot(V, -L + N * 0.45), 0.0), 4.0) * (0.25 + 0.75 * v_plunge);
  body += u_scatterColor * u_sunColor * sss * 0.65;

  float spec = pow(max(dot(N, H), 0.0), 220.0) * 1.85;
  vec3 col = mix(body, skyRefl, fresnel) + u_sunColor * spec;

  // Jacobian whitecaps + plunging barrel tube foam + beach swash run-up foam
  float whitecap = clamp(max(nf0.w, nf1.w) + max(0.0, 0.55 - v_jacobian) * 0.9, 0.0, 1.0);
  float swashZone = (1.0 - smoothstep(0.05, max(0.45, u_shoreParams.x * 0.32), v_waterDepth)) * u_shoreParams.z;
  float swashWave = 0.55 + 0.45 * sin(u_time * 0.9 - v_worldXZ.y * 0.9);
  float sprayLift = u_shoreParams.w * v_plunge * 0.45;
  float foamMask = clamp(max(whitecap, max(v_plunge * 0.95, swashZone * swashWave)) + sprayLift, 0.0, 1.0);
  vec3 foamColor = vec3(0.94, 0.97, 1.0) * (u_skyHorizonColor * 0.45 + u_sunColor * 0.65);
  col = mix(col, foamColor, foamMask);

  o_color = vec4(col, 1.0);
}
`;

const OCEAN_FFT_VARYINGS_WGSL = /* wgsl */ `
struct OceanFftVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldXZ: vec2<f32>,
  @location(2) waterDepth: f32,
  @location(3) jacobian: f32,
  @location(4) plunge: f32,
};`;

const OCEAN_FFT_VERT_WGSL = /* wgsl */ `
// aura64.ocean.fft — WGSL twin.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${OCEAN_FFT_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_waterDepth: f32
) -> OceanFftVarying {
  var out: OceanFftVarying;
  let xz = a_position.xz + aura.u_worldOffset.xz;
  let L0 = max(aura.u_cascadeLengths.x, 1.0);
  let L1 = max(aura.u_cascadeLengths.y, 1.0);
  let disp0 = textureSampleLevel(u_displacementMap0Texture, u_displacementMap0Sampler, xz / L0, 0.0);
  let disp1 = select(
    vec4<f32>(0.0, 0.0, 0.0, 1.0),
    textureSampleLevel(u_displacementMap0Texture, u_displacementMap0Sampler, xz / L1 + vec2<f32>(0.17, 0.31), 0.0) * 0.45,
    aura.u_oceanParams.y > 1.5
  );

  var totalDisp = disp0.xyz + disp1.xyz;
  var jac = min(disp0.w, disp1.w);
  if (aura.u_oceanParams.w > 0.5) {
    let w1 = sin(xz.x * 0.24 + xz.y * 0.19 + aura.u_time * 1.45);
    let w2 = cos(xz.x * 0.52 - xz.y * 0.44 - aura.u_time * 2.05);
    totalDisp = vec3<f32>(w1 * 0.18 * aura.u_oceanParams.z, (w1 * 0.32 + w2 * 0.14), w2 * 0.16 * aura.u_oceanParams.z);
    jac = 1.0 - 0.35 * abs(w1);
  }

  let breakDepth = max(aura.u_shoreParams.x, 0.25);
  let energyFade = 1.0 - smoothstep(breakDepth * 1.15, breakDepth * 3.2, a_waterDepth);
  let wavePhase = xz.y * 0.48 - aura.u_time * 0.87;
  let crest = 0.5 + 0.5 * cos(wavePhase);
  let breakBand = smoothstep(0.08 * breakDepth, 0.45 * breakDepth, a_waterDepth)
                * (1.0 - smoothstep(0.85 * breakDepth, 1.55 * breakDepth, a_waterDepth));
  let plunge = clamp(breakBand * pow(crest, 1.5) * energyFade, 0.0, 1.0);
  totalDisp.z = totalDisp.z + plunge * aura.u_shoreParams.y * min(a_waterDepth * 0.65, breakDepth * 0.6);
  totalDisp.y = totalDisp.y + energyFade * (0.24 * a_waterDepth * crest + 0.42 * plunge * aura.u_shoreParams.y);

  let wp = vec3<f32>(xz.x + totalDisp.x, aura.u_oceanParams.x + totalDisp.y, xz.y + totalDisp.z);
  out.worldPos = wp;
  out.worldXZ = xz;
  out.waterDepth = a_waterDepth;
  out.jacobian = jac;
  out.plunge = plunge;
  let clip = aura.u_viewProjection * vec4<f32>(wp, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const OCEAN_FFT_FRAG_WGSL = /* wgsl */ `
// aura64.ocean.fft — WGSL twin.
/* @aura3d-bindings */
${OCEAN_FFT_VARYINGS_WGSL}

@fragment fn fs_main(vIn: OceanFftVarying) -> @location(0) vec4<f32> {
  let L0 = max(aura.u_cascadeLengths.x, 1.0);
  let L1 = max(aura.u_cascadeLengths.y, 1.0);
  let nf0 = textureSampleLevel(u_normalFoamMap0Texture, u_normalFoamMap0Sampler, vIn.worldXZ / L0, 0.0);
  let nf1 = select(
    vec4<f32>(0.0, 1.0, 0.0, 0.0),
    textureSampleLevel(u_normalFoamMap0Texture, u_normalFoamMap0Sampler, vIn.worldXZ / L1 + vec2<f32>(0.17, 0.31), 0.0),
    aura.u_oceanParams.y > 1.5
  );

  var N = normalize(nf0.xyz + vec3<f32>(nf1.x, 0.0, nf1.z) * 0.55);
  if (aura.u_oceanParams.w > 0.5) {
    let sx = 0.09 * cos(vIn.worldXZ.x * 0.24 + vIn.worldXZ.y * 0.19 + aura.u_time * 1.45);
    let sz = -0.07 * sin(vIn.worldXZ.x * 0.52 - vIn.worldXZ.y * 0.44 - aura.u_time * 2.05);
    N = normalize(vec3<f32>(-sx, 1.0, -sz));
  }

  let V = normalize(aura.u_cameraPosition - vIn.worldPos);
  let L = normalize(aura.u_sunDirection);
  let H = normalize(L + V);
  let ndv = max(dot(N, V), 0.0);
  let fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  let R = reflect(-V, N);
  let skyRefl = mix(aura.u_skyHorizonColor, aura.u_skyZenithColor, clamp(R.y * 1.5, 0.0, 1.0));
  let T = exp(-max(aura.u_absorption, vec3<f32>(0.0)) * max(vIn.waterDepth, 0.0));
  var body = mix(aura.u_deepColor, aura.u_scatterColor, T.g * 0.65 + 0.18);
  let sss = pow(max(dot(V, -L + N * 0.45), 0.0), 4.0) * (0.25 + 0.75 * vIn.plunge);
  body = body + aura.u_scatterColor * aura.u_sunColor * sss * 0.65;

  let spec = pow(max(dot(N, H), 0.0), 220.0) * 1.85;
  var col = mix(body, skyRefl, fresnel) + aura.u_sunColor * spec;

  let whitecap = clamp(max(nf0.w, nf1.w) + max(0.0, 0.55 - vIn.jacobian) * 0.9, 0.0, 1.0);
  let swashZone = (1.0 - smoothstep(0.05, max(0.45, aura.u_shoreParams.x * 0.32), vIn.waterDepth)) * aura.u_shoreParams.z;
  let swashWave = 0.55 + 0.45 * sin(aura.u_time * 0.9 - vIn.worldXZ.y * 0.9);
  let sprayLift = aura.u_shoreParams.w * vIn.plunge * 0.45;
  let foamMask = clamp(max(whitecap, max(vIn.plunge * 0.95, swashZone * swashWave)) + sprayLift, 0.0, 1.0);
  let foamColor = vec3<f32>(0.94, 0.97, 1.0) * (aura.u_skyHorizonColor * 0.45 + aura.u_sunColor * 0.65);
  col = mix(col, foamColor, foamMask);

  return vec4<f32>(col, 1.0);
}
`;

/** Dual GLSL ES 3.00 + WGSL `ShaderSources` for the FFT open-ocean + shore-breaker surface. */
export function createOceanFftSurfaceShaderSources(options: { readonly label?: string } = {}): ShaderSources {
  return {
    label: options.label ?? "aura64-ocean-fft-surface",
    marker: "aura64.ocean.fft",
    vertex: OCEAN_FFT_VERT_GLSL,
    fragment: OCEAN_FFT_FRAG_GLSL,
    webgpu: {
      vertex: OCEAN_FFT_VERT_WGSL,
      fragment: OCEAN_FFT_FRAG_WGSL
    },
    portableBindings: OCEAN_FFT_SURFACE_BINDINGS
  };
}

/* ========================================================================= */
/* 7. Interactive 2D Wave-Equation Heightfield Ripple Tank                   */
/* ========================================================================= */

export type InteractiveTankBoundaryMode = "absorbing" | "reflective";

export interface InteractiveWaterTankOptions {
  /** Grid resolution per side (integer in `[8, 512]`, default `128`). */
  readonly resolution?: number;
  /** Physical width/length of the square tank in metres (default `16`). */
  readonly worldSize?: number;
  /** World XZ center of the tank (default `[0, 0]`). */
  readonly origin?: readonly [number, number];
  /** Wave propagation speed `c` in m/s (default `2.6`). */
  readonly waveSpeed?: number;
  /** Reference 60 Hz damping factor in `(0, 1]` (default `0.985`). */
  readonly damping?: number;
  /** Boundary reflection policy (`"absorbing"` default or `"reflective"`). */
  readonly boundary?: InteractiveTankBoundaryMode;
  /** Enable real-time refractive floor caustics calculation (default `true`). */
  readonly refractiveCaustics?: boolean;
  /** Tank floor depth in metres used for refractive caustic convergence (default `1.2`). */
  readonly floorDepthMeters?: number;
}

/**
 * Interactive 2D wave-equation heightfield ripple tank (`∂²h/∂t² = c²∇²h`) with
 * ping-pong height buffers, pointer/body splash impulse injection, automatic CFL
 * sub-stepping, framerate-independent damping, and differential-area refractive caustics.
 */
export class InteractiveWaterTank {
  readonly resolution: number;
  readonly worldSize: number;
  readonly origin: readonly [number, number];
  readonly waveSpeed: number;
  readonly damping: number;
  readonly boundary: InteractiveTankBoundaryMode;
  readonly refractiveCaustics: boolean;
  readonly floorDepthMeters: number;

  private prevBuf: Float32Array;
  private currBuf: Float32Array;
  private nextBuf: Float32Array;
  private readonly causticBuf: Float32Array;
  private readonly packedRgba: Uint8Array;
  private simTime = 0;

  constructor(options: InteractiveWaterTankOptions = {}) {
    const resolution = options.resolution ?? 128;
    if (!Number.isInteger(resolution) || resolution < 8 || resolution > 512) {
      throw new RangeError("InteractiveWaterTank: resolution must be an integer in [8, 512]");
    }
    const worldSize = options.worldSize ?? 16;
    if (!Number.isFinite(worldSize) || worldSize <= 0) {
      throw new RangeError("InteractiveWaterTank: worldSize must be finite and > 0");
    }
    const origin = options.origin ?? [0, 0];
    if (!Array.isArray(origin) || origin.length !== 2 || !Number.isFinite(origin[0]) || !Number.isFinite(origin[1])) {
      throw new RangeError("InteractiveWaterTank: origin must be a finite [x, z] pair");
    }
    const waveSpeed = options.waveSpeed ?? 2.6;
    if (!Number.isFinite(waveSpeed) || waveSpeed <= 0) {
      throw new RangeError("InteractiveWaterTank: waveSpeed must be finite and > 0");
    }
    const damping = options.damping ?? 0.985;
    if (!Number.isFinite(damping) || damping <= 0 || damping > 1) {
      throw new RangeError("InteractiveWaterTank: damping must be finite in (0, 1]");
    }
    const boundary = options.boundary ?? "absorbing";
    if (boundary !== "absorbing" && boundary !== "reflective") {
      throw new RangeError(`InteractiveWaterTank: invalid boundary "${String(boundary)}"`);
    }
    const floorDepthMeters = options.floorDepthMeters ?? 1.2;
    if (!Number.isFinite(floorDepthMeters) || floorDepthMeters <= 0) {
      throw new RangeError("InteractiveWaterTank: floorDepthMeters must be finite and > 0");
    }

    this.resolution = resolution;
    this.worldSize = worldSize;
    this.origin = [origin[0], origin[1]];
    this.waveSpeed = waveSpeed;
    this.damping = damping;
    this.boundary = boundary;
    this.refractiveCaustics = options.refractiveCaustics ?? true;
    this.floorDepthMeters = floorDepthMeters;

    const cells = resolution * resolution;
    this.prevBuf = new Float32Array(cells);
    this.currBuf = new Float32Array(cells);
    this.nextBuf = new Float32Array(cells);
    this.causticBuf = new Float32Array(cells);
    this.packedRgba = new Uint8Array(cells * 4);
  }

  /** Elapsed simulation time in seconds. */
  get timeSeconds(): number {
    return this.simTime;
  }

  /** Read-only view of the active heightfield buffer. */
  get heights(): Float32Array {
    return this.currBuf;
  }

  /** Zero all ping-pong height buffers and reset simulation time. */
  reset(): void {
    this.prevBuf.fill(0);
    this.currBuf.fill(0);
    this.nextBuf.fill(0);
    this.causticBuf.fill(0);
    this.simTime = 0;
  }

  /**
   * Inject a smooth Gaussian splash/body impulse at normalized tank coordinates `(u, v) ∈ [0, 1]²`.
   */
  injectImpulse(u: number, v: number, strength = 0.35, radiusCells = 2.5): void {
    if (!Number.isFinite(u) || !Number.isFinite(v) || !Number.isFinite(strength) || !Number.isFinite(radiusCells)) {
      throw new RangeError("InteractiveWaterTank.injectImpulse: arguments must be finite");
    }
    if (radiusCells <= 0) {
      throw new RangeError("InteractiveWaterTank.injectImpulse: radiusCells must be > 0");
    }
    if (u < 0 || u > 1 || v < 0 || v > 1) return;

    const n = this.resolution;
    const cx = u * (n - 1);
    const cy = v * (n - 1);
    const r = Math.ceil(radiusCells * 2.5);
    const inv2Sigma2 = 1 / (2 * radiusCells * radiusCells);

    const minX = Math.max(1, Math.floor(cx) - r);
    const maxX = Math.min(n - 2, Math.ceil(cx) + r);
    const minY = Math.max(1, Math.floor(cy) - r);
    const maxY = Math.min(n - 2, Math.ceil(cy) + r);

    for (let y = minY; y <= maxY; y += 1) {
      const dy = y - cy;
      const row = y * n;
      for (let x = minX; x <= maxX; x += 1) {
        const dx = x - cx;
        const w = Math.exp(-(dx * dx + dy * dy) * inv2Sigma2);
        const idx = row + x;
        this.currBuf[idx] = clamp(this.currBuf[idx]! + strength * w, -4, 4);
      }
    }
  }

  /** Inject an impulse at world `(x, z)` mapped into the tank's footprint. */
  injectWorldImpulse(x: number, z: number, strength = 0.35, radiusMeters = 0.45): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(strength) || !Number.isFinite(radiusMeters) || radiusMeters <= 0) {
      throw new RangeError("InteractiveWaterTank.injectWorldImpulse: invalid world coordinates, strength, or radius");
    }
    const u = (x - this.origin[0]) / this.worldSize + 0.5;
    const v = (z - this.origin[1]) / this.worldSize + 0.5;
    const cellMeters = this.worldSize / Math.max(1, this.resolution - 1);
    const radiusCells = Math.max(1.0, radiusMeters / cellMeters);
    this.injectImpulse(u, v, strength, radiusCells);
  }

  /**
   * Advance the 2D wave equation by `dtSeconds` with automatic CFL sub-stepping
   * (`c * dt / dx <= 0.42`) so the ping-pong solver stays unconditionally stable.
   */
  step(dtSeconds: number): void {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
      throw new RangeError("InteractiveWaterTank.step: dtSeconds must be finite and >= 0");
    }
    if (dtSeconds === 0) return;

    const n = this.resolution;
    const dx = this.worldSize / Math.max(1, n - 1);
    const maxStableDt = (0.42 * dx) / this.waveSpeed;
    const substeps = Math.max(1, Math.min(64, Math.ceil(dtSeconds / maxStableDt)));
    const subDt = dtSeconds / substeps;
    const cfl = Math.min(0.45, (this.waveSpeed * subDt) / dx);
    const c2 = cfl * cfl;
    const damp = Math.pow(this.damping, subDt * 60);

    for (let s = 0; s < substeps; s += 1) {
      const prev = this.prevBuf;
      const curr = this.currBuf;
      const next = this.nextBuf;

      for (let y = 1; y < n - 1; y += 1) {
        const row = y * n;
        const rowUp = (y - 1) * n;
        const rowDn = (y + 1) * n;
        for (let x = 1; x < n - 1; x += 1) {
          const i = row + x;
          const lap = curr[i - 1]! + curr[i + 1]! + curr[rowUp + x]! + curr[rowDn + x]! - 4 * curr[i]!;
          let val = damp * (2 * curr[i]! - prev[i]! + c2 * lap);
          if (Math.abs(val) < 1e-9) val = 0;
          next[i] = clamp(val, -6, 6);
        }
      }

      if (this.boundary === "reflective") {
        for (let x = 0; x < n; x += 1) {
          next[x] = next[n + x]!;
          next[(n - 1) * n + x] = next[(n - 2) * n + x]!;
        }
        for (let y = 0; y < n; y += 1) {
          next[y * n] = next[y * n + 1]!;
          next[y * n + (n - 1)] = next[y * n + (n - 2)]!;
        }
      } else {
        // Absorbing sponge border absorbs outgoing ripples cleanly without reflection ringing.
        for (let x = 0; x < n; x += 1) {
          next[x] = 0;
          next[(n - 1) * n + x] = 0;
          next[n + x] = next[n + x]! * 0.72;
          next[(n - 2) * n + x] = next[(n - 2) * n + x]! * 0.72;
        }
        for (let y = 0; y < n; y += 1) {
          next[y * n] = 0;
          next[y * n + (n - 1)] = 0;
          next[y * n + 1] = next[y * n + 1]! * 0.72;
          next[y * n + (n - 2)] = next[y * n + (n - 2)]! * 0.72;
        }
      }

      // Rotate ping-pong buffers with zero allocations.
      this.prevBuf = curr;
      this.currBuf = next;
      this.nextBuf = prev;
    }

    this.simTime += dtSeconds;
  }

  /** Bilinearly sample ripple elevation at normalized `(u, v) ∈ [0, 1]²`. */
  heightAt(u: number, v: number): number {
    if (!Number.isFinite(u) || !Number.isFinite(v)) {
      throw new RangeError("InteractiveWaterTank.heightAt: u and v must be finite");
    }
    const n = this.resolution;
    const gx = clamp(u, 0, 1) * (n - 1);
    const gy = clamp(v, 0, 1) * (n - 1);
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = Math.min(n - 1, x0 + 1);
    const y1 = Math.min(n - 1, y0 + 1);
    const fx = gx - x0;
    const fy = gy - y0;
    const a = this.currBuf[y0 * n + x0]! * (1 - fx) + this.currBuf[y0 * n + x1]! * fx;
    const b = this.currBuf[y1 * n + x0]! * (1 - fx) + this.currBuf[y1 * n + x1]! * fx;
    return a * (1 - fy) + b * fy;
  }

  /** Sample ripple elevation at world `(x, z)` (`0` outside the tank footprint). */
  heightAtWorld(x: number, z: number): number {
    const u = (x - this.origin[0]) / this.worldSize + 0.5;
    const v = (z - this.origin[1]) / this.worldSize + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) return 0;
    return this.heightAt(u, v);
  }

  /** Evaluate centered-difference unit normal `[nx, ny, nz]` at normalized `(u, v)`. */
  normalAt(u: number, v: number): readonly [number, number, number] {
    const eps = 1 / Math.max(1, this.resolution - 1);
    const worldStep = 2 * eps * this.worldSize;
    const dhdx = (this.heightAt(u + eps, v) - this.heightAt(u - eps, v)) / worldStep;
    const dhdz = (this.heightAt(u, v + eps) - this.heightAt(u, v - eps)) / worldStep;
    const inv = 1 / Math.hypot(-dhdx, 1, -dhdz);
    return [-dhdx * inv, inv, -dhdz * inv];
  }

  /**
   * Compute discrete wave energy `Σ (h² + (h - h_prev)²)` across the heightfield
   * for conservation/damping verification.
   */
  computeTotalEnergy(): number {
    let energy = 0;
    const curr = this.currBuf;
    const prev = this.prevBuf;
    for (let i = 0; i < curr.length; i += 1) {
      const h = curr[i]!;
      const vel = h - prev[i]!;
      energy += h * h + vel * vel;
    }
    return energy;
  }

  /**
   * Compute real-time differential-area refractive floor caustics from the current
   * heightfield curvature (`1 / |1 + depth * (1 - 1/IOR) * ∇²h|`).
   */
  computeRefractiveCaustics(sunDirection: readonly [number, number, number] = [0.3, 0.92, 0.25]): Float32Array {
    const n = this.resolution;
    const out = this.causticBuf;
    if (!this.refractiveCaustics) {
      out.fill(1);
      return out;
    }
    const sunLen = Math.hypot(sunDirection[0], sunDirection[1], sunDirection[2]) || 1;
    const sunY = clamp(sunDirection[1] / sunLen, 0.1, 1.0);
    const dx = this.worldSize / Math.max(1, n - 1);
    const invDx2 = 1 / (dx * dx);
    const refractFactor = this.floorDepthMeters * (1 - 1 / 1.333) / sunY;

    for (let y = 0; y < n; y += 1) {
      const ym = Math.max(0, y - 1) * n;
      const y0 = y * n;
      const yp = Math.min(n - 1, y + 1) * n;
      for (let x = 0; x < n; x += 1) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(n - 1, x + 1);
        const h = this.currBuf[y0 + x]!;
        const lap = (this.currBuf[y0 + xm]! + this.currBuf[y0 + xp]! + this.currBuf[ym + x]! + this.currBuf[yp + x]! - 4 * h) * invDx2;
        const areaRatio = Math.max(0.22, 1 + refractFactor * lap);
        out[y0 + x] = clamp(1 / areaRatio, 0.15, 4.5);
      }
    }
    return out;
  }

  /**
   * Pack height (`R`), `∂h/∂x` (`G`), `∂h/∂z` (`B`), and refractive caustics (`A`)
   * into an RGBA8 `Uint8Array` ready for WebGPU/WebGL2 texture upload.
   */
  packRgba8HeightNormal(): Uint8Array {
    const n = this.resolution;
    const dx = this.worldSize / Math.max(1, n - 1);
    const caustics = this.computeRefractiveCaustics();
    const out = this.packedRgba;
    const pack = (v: number): number => Math.min(255, Math.max(0, Math.round(v * 255)));

    for (let y = 0; y < n; y += 1) {
      const ym = Math.max(0, y - 1) * n;
      const y0 = y * n;
      const yp = Math.min(n - 1, y + 1) * n;
      for (let x = 0; x < n; x += 1) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(n - 1, x + 1);
        const idx = y0 + x;
        const h = this.currBuf[idx]!;
        const gx = (this.currBuf[y0 + xp]! - this.currBuf[y0 + xm]!) / (2 * dx);
        const gz = (this.currBuf[yp + x]! - this.currBuf[ym + x]!) / (2 * dx);
        const o = idx * 4;
        out[o] = pack(0.5 + h * 0.5);
        out[o + 1] = pack(0.5 + gx * 0.5);
        out[o + 2] = pack(0.5 + gz * 0.5);
        out[o + 3] = pack(caustics[idx]! * 0.35);
      }
    }
    return out;
  }
}

const INTERACTIVE_TANK_COMPUTE_WGSL = /* wgsl */ `
struct TankSimUniforms {
  resolution: u32,
  boundaryMode: u32,
  _pad0: u32,
  _pad1: u32,
  c2: f32,
  damping: f32,
  impulseU: f32,
  impulseV: f32,
  impulseStrength: f32,
  impulseRadiusCells: f32,
  _pad2: f32,
  _pad3: f32,
};

@group(0) @binding(0) var<uniform> u_tank: TankSimUniforms;
@group(0) @binding(1) var<storage, read> prevHeight: array<f32>;
@group(0) @binding(2) var<storage, read> currHeight: array<f32>;
@group(0) @binding(3) var<storage, read_write> nextHeight: array<f32>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = u_tank.resolution;
  if (gid.x >= n || gid.y >= n) { return; }
  let idx = gid.y * n + gid.x;

  if (gid.x == 0u || gid.y == 0u || gid.x == n - 1u || gid.y == n - 1u) {
    if (u_tank.boundaryMode == 1u) {
      let cx = clamp(gid.x, 1u, n - 2u);
      let cy = clamp(gid.y, 1u, n - 2u);
      nextHeight[idx] = currHeight[cy * n + cx];
    } else {
      nextHeight[idx] = 0.0;
    }
    return;
  }

  let hC = currHeight[idx];
  let lap = currHeight[idx - 1u] + currHeight[idx + 1u] + currHeight[idx - n] + currHeight[idx + n] - 4.0 * hC;
  var nextH = u_tank.damping * (2.0 * hC - prevHeight[idx] + u_tank.c2 * lap);

  if (abs(u_tank.impulseStrength) > 1e-6 && u_tank.impulseRadiusCells > 0.0) {
    let px = u_tank.impulseU * f32(n - 1u);
    let py = u_tank.impulseV * f32(n - 1u);
    let dx = f32(gid.x) - px;
    let dy = f32(gid.y) - py;
    let r2 = dx * dx + dy * dy;
    let sigma2 = 2.0 * u_tank.impulseRadiusCells * u_tank.impulseRadiusCells;
    nextH = nextH + u_tank.impulseStrength * exp(-r2 / max(sigma2, 1e-4));
  }

  nextHeight[idx] = clamp(nextH, -6.0, 6.0);
}
`;

/** WebGPU compute WGSL shader for ping-pong 2D wave-equation heightfield simulation. */
export function createInteractiveTankComputeWgsl(): string {
  return INTERACTIVE_TANK_COMPUTE_WGSL;
}

const INTERACTIVE_TANK_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_modelMatrix", kind: "mat4" },
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_shallowColor", kind: "vec3" },
  { name: "u_deepColor", kind: "vec3" },
  { name: "u_absorption", kind: "vec3" },
  { name: "u_tankParams", kind: "vec4" },
  { name: "u_rippleField", kind: "texture2d" },
  { name: "u_time", kind: "float" }
];

const INTERACTIVE_TANK_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.water.interactiveTank — 2D wave-equation heightfield surface + refractive floor caustics.
in vec3 a_position;
in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform vec4 u_tankParams; // [worldSize, floorDepth, heightScale, causticStrength]
uniform highp sampler2D u_rippleField;

out vec3 v_worldPos;
out vec2 v_uv;
out float v_height;

void main() {
  float h = (textureLod(u_rippleField, a_uv, 0.0).r - 0.5) * 2.0 * u_tankParams.z;
  vec3 displaced = vec3(a_position.x, a_position.y + h, a_position.z);
  vec4 world4 = u_modelMatrix * vec4(displaced, 1.0);
  v_worldPos = world4.xyz;
  v_uv = a_uv;
  v_height = h;
  gl_Position = u_viewProjection * world4;
}
`;

const INTERACTIVE_TANK_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.water.interactiveTank — refractive floor caustics + Fresnel reflection.
in vec3 v_worldPos;
in vec2 v_uv;
in float v_height;
out vec4 o_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_shallowColor;
uniform vec3 u_deepColor;
uniform vec3 u_absorption;
uniform vec4 u_tankParams;
uniform highp sampler2D u_rippleField;
uniform float u_time;

void main() {
  vec4 sampleData = textureLod(u_rippleField, v_uv, 0.0);
  vec2 grad = (sampleData.gb - vec2(0.5)) * 2.0;
  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  vec3 H = normalize(L + V);

  float depth = max(0.05, u_tankParams.y + v_height);
  vec3 T = exp(-max(u_absorption, vec3(0.0)) * depth);

  // Chromatic refractive floor caustic projection through water-air Snell ratio (1 / 1.333)
  vec2 refrOffset = -grad * depth * (1.0 - 1.0 / 1.333) / max(u_tankParams.x, 0.25);
  float cR = textureLod(u_rippleField, clamp(v_uv + refrOffset * 0.96, vec2(0.0), vec2(1.0)), 0.0).a / 0.35;
  float cG = textureLod(u_rippleField, clamp(v_uv + refrOffset * 1.00, vec2(0.0), vec2(1.0)), 0.0).a / 0.35;
  float cB = textureLod(u_rippleField, clamp(v_uv + refrOffset * 1.05, vec2(0.0), vec2(1.0)), 0.0).a / 0.35;
  vec3 caustics = vec3(cR, cG, cB) * u_tankParams.w * max(L.y, 0.1);

  float ndv = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 floorCol = u_shallowColor * (0.65 + 0.55 * caustics);
  vec3 refracted = mix(u_deepColor, floorCol, T);
  vec3 reflected = mix(u_shallowColor * 0.85, vec3(0.82, 0.92, 1.0), clamp(N.y, 0.0, 1.0));
  float spec = pow(max(dot(N, H), 0.0), 160.0) * 1.65;
  float shimmer = 0.97 + 0.03 * sin(u_time * 3.0 + v_uv.x * 18.0);
  vec3 col = mix(refracted, reflected, fresnel) * shimmer + u_sunColor * spec;
  o_color = vec4(col, 0.96);
}
`;

const INTERACTIVE_TANK_VARYINGS_WGSL = /* wgsl */ `
struct TankVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) uv: vec2<f32>,
  @location(2) height: f32,
};`;

const INTERACTIVE_TANK_VERT_WGSL = /* wgsl */ `
// aura64.water.interactiveTank — WGSL twin.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${INTERACTIVE_TANK_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_uv: vec2<f32>
) -> TankVarying {
  var out: TankVarying;
  let h = (textureSampleLevel(u_rippleFieldTexture, u_rippleFieldSampler, a_uv, 0.0).r - 0.5) * 2.0 * aura.u_tankParams.z;
  let displaced = vec3<f32>(a_position.x, a_position.y + h, a_position.z);
  let world4 = aura.u_modelMatrix * vec4<f32>(displaced, 1.0);
  out.worldPos = world4.xyz;
  out.uv = a_uv;
  out.height = h;
  let clip = aura.u_viewProjection * world4;
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const INTERACTIVE_TANK_FRAG_WGSL = /* wgsl */ `
// aura64.water.interactiveTank — WGSL twin.
/* @aura3d-bindings */
${INTERACTIVE_TANK_VARYINGS_WGSL}

@fragment fn fs_main(vIn: TankVarying) -> @location(0) vec4<f32> {
  let sampleData = textureSampleLevel(u_rippleFieldTexture, u_rippleFieldSampler, vIn.uv, 0.0);
  let grad = (sampleData.gb - vec2<f32>(0.5)) * 2.0;
  let N = normalize(vec3<f32>(-grad.x, 1.0, -grad.y));
  let V = normalize(aura.u_cameraPosition - vIn.worldPos);
  let L = normalize(aura.u_sunDirection);
  let H = normalize(L + V);

  let depth = max(0.05, aura.u_tankParams.y + vIn.height);
  let T = exp(-max(aura.u_absorption, vec3<f32>(0.0)) * depth);

  let refrOffset = -grad * depth * (1.0 - 1.0 / 1.333) / max(aura.u_tankParams.x, 0.25);
  let cR = textureSampleLevel(u_rippleFieldTexture, u_rippleFieldSampler, clamp(vIn.uv + refrOffset * 0.96, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).a / 0.35;
  let cG = textureSampleLevel(u_rippleFieldTexture, u_rippleFieldSampler, clamp(vIn.uv + refrOffset * 1.00, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).a / 0.35;
  let cB = textureSampleLevel(u_rippleFieldTexture, u_rippleFieldSampler, clamp(vIn.uv + refrOffset * 1.05, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).a / 0.35;
  let caustics = vec3<f32>(cR, cG, cB) * aura.u_tankParams.w * max(L.y, 0.1);

  let ndv = max(dot(N, V), 0.0);
  let fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  let floorCol = aura.u_shallowColor * (0.65 + 0.55 * caustics);
  let refracted = mix(aura.u_deepColor, floorCol, T);
  let reflected = mix(aura.u_shallowColor * 0.85, vec3<f32>(0.82, 0.92, 1.0), clamp(N.y, 0.0, 1.0));
  let spec = pow(max(dot(N, H), 0.0), 160.0) * 1.65;
  let shimmer = 0.97 + 0.03 * sin(aura.u_time * 3.0 + vIn.uv.x * 18.0);
  let col = mix(refracted, reflected, fresnel) * shimmer + aura.u_sunColor * spec;
  return vec4<f32>(col, 0.96);
}
`;

/** Dual GLSL ES 3.00 + WGSL `ShaderSources` for the interactive 2D ripple tank + refractive caustics. */
export function createInteractiveTankShaderSources(options: { readonly label?: string } = {}): ShaderSources {
  return {
    label: options.label ?? "aura64-interactive-water-tank",
    marker: "aura64.water.interactiveTank",
    vertex: INTERACTIVE_TANK_VERT_GLSL,
    fragment: INTERACTIVE_TANK_FRAG_GLSL,
    webgpu: {
      vertex: INTERACTIVE_TANK_VERT_WGSL,
      fragment: INTERACTIVE_TANK_FRAG_WGSL
    },
    portableBindings: INTERACTIVE_TANK_BINDINGS
  };
}

/* ========================================================================= */
/* 8. Clean-Room 4- or 9-Probe Hydrostatic Buoyant Camera & Hull Rig         */
/* ========================================================================= */

export type BuoyantProbeCount = 4 | 9;

export interface BuoyantCameraRigOptions {
  /** Water elevation sampler `(x, z, timeSeconds) => worldY`. */
  readonly heightAt: (x: number, z: number, timeSeconds: number) => number;
  /** Number of hydrostatic sample probes (`4` cardinal or `9` 3×3 quadrature grid; default `9`). */
  readonly probes?: BuoyantProbeCount;
  /** Hull longitudinal span in metres (default `4.2`). */
  readonly hullLength?: number;
  /** Hull transverse beam in metres (default `1.8`). */
  readonly hullBeam?: number;
  /** Linear vertical heave damping (s⁻¹, default `3.4`). */
  readonly heaveDamping?: number;
  /** Hydrostatic pitch/roll restoring-moment responsiveness multiplier (default `1.0`). */
  readonly pitchRollResponse?: number;
  /** Angular pitch/roll damping (s⁻¹, default `3.8`). */
  readonly angularDamping?: number;
  /** Hydrostatic spring stiffness (s⁻², default `18.0`). */
  readonly buoyancyStiffness?: number;
  /** Camera eye clearance above buoyant hull reference plane in metres (default `1.35`). */
  readonly eyeHeight?: number;
  /** Forward look target distance in metres (default `12.0`). */
  readonly lookDistance?: number;
  /** Allow diving smoothly below the water surface (default `true`). */
  readonly allowDive?: boolean;
  /** Maximum dive depth below water surface in metres when `allowDive` is true (default `35.0`). */
  readonly maxDiveDepth?: number;
  /** Dive interpolation rate in s⁻¹ (default `4.5`). */
  readonly diveTransitionRate?: number;
  /** Initial XZ center `[x, y, z]` (default `[0, 0, 0]`). */
  readonly initialPosition?: readonly [number, number, number];
  /** Initial heading yaw in radians (`0 = +Z`, default `0`). */
  readonly initialYaw?: number;
}

export interface BuoyantCameraStepInput {
  /** Optional world XZ horizontal position update `[x, z]`. */
  readonly xz?: readonly [number, number];
  /** Optional heading yaw override in radians. */
  readonly yaw?: number;
  /** Optional desired dive depth below water surface in metres (`> 0` dives when `allowDive: true`). */
  readonly diveDepth?: number;
}

export interface BuoyantCameraState {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly up: readonly [number, number, number];
  readonly heave: number;
  readonly heaveVelocity: number;
  /** Pitch in radians (positive when bow rises above stern). */
  readonly pitch: number;
  /** Roll in radians (positive when starboard rises above port). */
  readonly roll: number;
  readonly pitchVelocity: number;
  readonly rollVelocity: number;
  readonly yaw: number;
  /** Quadrature-weighted water surface elevation under the hull. */
  readonly waterlineHeight: number;
  /** Positive metres below water surface (`0` when floating in air). */
  readonly submersionDepth: number;
  readonly submerged: boolean;
  /** Smooth `[0, 1]` blend between surface-buoyant mode (`0`) and submerged dive mode (`1`). */
  readonly diveBlend: number;
  /** Instantaneous water elevation sampled at each of the 4 or 9 hydrostatic probes. */
  readonly probeHeights: readonly number[];
  /** Hydrostatic restoring moments `[pitchMoment, rollMoment]` (rad/s²). */
  readonly restoringMoment: readonly [number, number];
}

interface HydrostaticProbe {
  readonly lx: number;
  readonly lz: number;
  readonly weight: number;
}

function buildHydrostaticProbes(count: BuoyantProbeCount, halfL: number, halfB: number): readonly HydrostaticProbe[] {
  if (count === 4) {
    return [
      { lx: 0, lz: halfL, weight: 0.25 },
      { lx: 0, lz: -halfL, weight: 0.25 },
      { lx: halfB, lz: 0, weight: 0.25 },
      { lx: -halfB, lz: 0, weight: 0.25 }
    ];
  }
  // 9-probe 3×3 Simpson-weighted hydrostatic hull grid (sum of weights = 16 / 16 = 1).
  const xs = [-halfB, 0, halfB];
  const zs = [-halfL, 0, halfL];
  const wx = [1, 2, 1];
  const wz = [1, 2, 1];
  const probes: HydrostaticProbe[] = [];
  for (let iz = 0; iz < 3; iz += 1) {
    for (let ix = 0; ix < 3; ix += 1) {
      probes.push({
        lx: xs[ix]!,
        lz: zs[iz]!,
        weight: (wx[ix]! * wz[iz]!) / 16
      });
    }
  }
  return probes;
}

/**
 * Clean-room 4- or 9-probe hydrostatic buoyant camera & hull rig.
 * Evaluates weighted multi-probe water heights to integrate physical heave,
 * restoring pitch/roll moments, and smooth surface ↔ submerged dive transitions.
 */
export class BuoyantCameraRig {
  readonly probeCount: BuoyantProbeCount;
  readonly hullLength: number;
  readonly hullBeam: number;
  readonly heaveDamping: number;
  readonly pitchRollResponse: number;
  readonly angularDamping: number;
  readonly buoyancyStiffness: number;
  readonly eyeHeight: number;
  readonly lookDistance: number;
  readonly allowDive: boolean;
  readonly maxDiveDepth: number;
  readonly diveTransitionRate: number;

  private readonly heightAt: (x: number, z: number, timeSeconds: number) => number;
  private readonly probes: readonly HydrostaticProbe[];
  private readonly sumWz2: number;
  private readonly sumWx2: number;

  private posX: number;
  private posZ: number;
  private yaw: number;
  private heave: number;
  private heaveVel = 0;
  private pitch = 0;
  private pitchVel = 0;
  private roll = 0;
  private rollVel = 0;
  private diveTarget = 0;
  private diveDepthCurrent = 0;
  private diveBlend = 0;
  private lastState: BuoyantCameraState;

  constructor(options: BuoyantCameraRigOptions) {
    if (!options || typeof options.heightAt !== "function") {
      throw new RangeError("BuoyantCameraRig: heightAt function is required");
    }
    const probes = options.probes ?? 9;
    if (probes !== 4 && probes !== 9) {
      throw new RangeError(`BuoyantCameraRig: probes must be 4 or 9, got ${String(probes)}`);
    }
    const hullLength = options.hullLength ?? 4.2;
    const hullBeam = options.hullBeam ?? 1.8;
    const heaveDamping = options.heaveDamping ?? 3.4;
    const pitchRollResponse = options.pitchRollResponse ?? 1.0;
    const angularDamping = options.angularDamping ?? 3.8;
    const buoyancyStiffness = options.buoyancyStiffness ?? 18.0;
    const eyeHeight = options.eyeHeight ?? 1.35;
    const lookDistance = options.lookDistance ?? 12.0;
    const maxDiveDepth = options.maxDiveDepth ?? 35.0;
    const diveTransitionRate = options.diveTransitionRate ?? 4.5;

    if (!Number.isFinite(hullLength) || hullLength <= 0) throw new RangeError("BuoyantCameraRig: hullLength must be > 0");
    if (!Number.isFinite(hullBeam) || hullBeam <= 0) throw new RangeError("BuoyantCameraRig: hullBeam must be > 0");
    if (!Number.isFinite(heaveDamping) || heaveDamping < 0) throw new RangeError("BuoyantCameraRig: heaveDamping must be >= 0");
    if (!Number.isFinite(pitchRollResponse) || pitchRollResponse < 0) throw new RangeError("BuoyantCameraRig: pitchRollResponse must be >= 0");
    if (!Number.isFinite(angularDamping) || angularDamping < 0) throw new RangeError("BuoyantCameraRig: angularDamping must be >= 0");
    if (!Number.isFinite(buoyancyStiffness) || buoyancyStiffness <= 0) throw new RangeError("BuoyantCameraRig: buoyancyStiffness must be > 0");
    if (!Number.isFinite(eyeHeight) || eyeHeight < 0) throw new RangeError("BuoyantCameraRig: eyeHeight must be >= 0");
    if (!Number.isFinite(lookDistance) || lookDistance <= 0) throw new RangeError("BuoyantCameraRig: lookDistance must be > 0");
    if (!Number.isFinite(maxDiveDepth) || maxDiveDepth <= 0) throw new RangeError("BuoyantCameraRig: maxDiveDepth must be > 0");
    if (!Number.isFinite(diveTransitionRate) || diveTransitionRate <= 0) throw new RangeError("BuoyantCameraRig: diveTransitionRate must be > 0");

    const initPos = options.initialPosition ?? [0, 0, 0];
    const initYaw = options.initialYaw ?? 0;
    if (!Array.isArray(initPos) || initPos.length !== 3 || !initPos.every(Number.isFinite)) {
      throw new RangeError("BuoyantCameraRig: initialPosition must be a finite [x, y, z] triple");
    }
    if (!Number.isFinite(initYaw)) {
      throw new RangeError("BuoyantCameraRig: initialYaw must be finite");
    }

    this.heightAt = options.heightAt;
    this.probeCount = probes;
    this.hullLength = hullLength;
    this.hullBeam = hullBeam;
    this.heaveDamping = heaveDamping;
    this.pitchRollResponse = pitchRollResponse;
    this.angularDamping = angularDamping;
    this.buoyancyStiffness = buoyancyStiffness;
    this.eyeHeight = eyeHeight;
    this.lookDistance = lookDistance;
    this.allowDive = options.allowDive ?? true;
    this.maxDiveDepth = maxDiveDepth;
    this.diveTransitionRate = diveTransitionRate;

    this.probes = buildHydrostaticProbes(probes, hullLength * 0.5, hullBeam * 0.5);
    let wz2 = 0;
    let wx2 = 0;
    for (const p of this.probes) {
      wz2 += p.weight * p.lz * p.lz;
      wx2 += p.weight * p.lx * p.lx;
    }
    this.sumWz2 = Math.max(1e-6, wz2);
    this.sumWx2 = Math.max(1e-6, wx2);

    this.posX = initPos[0];
    this.posZ = initPos[2];
    this.yaw = initYaw;
    const h0 = this.heightAt(this.posX, this.posZ, 0);
    this.heave = Number.isFinite(h0) ? h0 : initPos[1];
    this.lastState = this.step(0, 0);
  }

  /** Set desired dive depth below the surface (`0` returns smoothly to buoyant float). */
  setDiveTarget(depthMeters: number): void {
    if (!Number.isFinite(depthMeters) || depthMeters < 0) {
      throw new RangeError("BuoyantCameraRig.setDiveTarget: depthMeters must be finite and >= 0");
    }
    this.diveTarget = this.allowDive ? clamp(depthMeters, 0, this.maxDiveDepth) : 0;
  }

  /** Reset velocities and optionally reposition the rig at `[x, y, z]` and `yaw`. */
  reset(position?: readonly [number, number, number], yaw = 0): void {
    if (position) {
      this.posX = position[0];
      this.posZ = position[2];
      this.heave = position[1];
    }
    this.yaw = yaw;
    this.heaveVel = 0;
    this.pitch = 0;
    this.pitchVel = 0;
    this.roll = 0;
    this.rollVel = 0;
    this.diveTarget = 0;
    this.diveDepthCurrent = 0;
    this.diveBlend = 0;
    this.lastState = this.step(0, 0);
  }

  /** Latest integrated camera & hull hydrostatic state. */
  get state(): BuoyantCameraState {
    return this.lastState;
  }

  /** Advance the 4- or 9-probe hydrostatic buoyant rig by `dtSeconds` at `timeSeconds`. */
  step(dtSeconds: number, timeSeconds: number, input: BuoyantCameraStepInput = {}): BuoyantCameraState {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
      throw new RangeError("BuoyantCameraRig.step: dtSeconds must be finite and >= 0");
    }
    if (!Number.isFinite(timeSeconds)) {
      throw new RangeError("BuoyantCameraRig.step: timeSeconds must be finite");
    }
    if (input.xz) {
      if (!Number.isFinite(input.xz[0]) || !Number.isFinite(input.xz[1])) {
        throw new RangeError("BuoyantCameraRig.step: input.xz must be finite");
      }
      this.posX = input.xz[0];
      this.posZ = input.xz[1];
    }
    if (input.yaw !== undefined) {
      if (!Number.isFinite(input.yaw)) {
        throw new RangeError("BuoyantCameraRig.step: input.yaw must be finite");
      }
      this.yaw = input.yaw;
    }
    if (input.diveDepth !== undefined) {
      this.setDiveTarget(input.diveDepth);
    }

    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);

    const probeHeights: number[] = new Array(this.probes.length);
    let weightedMeanHeight = 0;
    for (let i = 0; i < this.probes.length; i += 1) {
      const p = this.probes[i]!;
      const wx = this.posX + fx * p.lz + rx * p.lx;
      const wz = this.posZ + fz * p.lz + rz * p.lx;
      const h = this.heightAt(wx, wz, timeSeconds);
      const safeH = Number.isFinite(h) ? h : 0;
      probeHeights[i] = safeH;
      weightedMeanHeight += p.weight * safeH;
    }

    // Weighted least-squares hull pitch & roll plane fitted to the 4 or 9 hydrostatic probes.
    let numPitch = 0;
    let numRoll = 0;
    for (let i = 0; i < this.probes.length; i += 1) {
      const p = this.probes[i]!;
      const dh = probeHeights[i]! - weightedMeanHeight;
      numPitch += p.weight * p.lz * dh;
      numRoll += p.weight * p.lx * dh;
    }
    const targetPitch = Math.atan(numPitch / this.sumWz2) * (1 - 0.72 * this.diveBlend);
    const targetRoll = Math.atan(numRoll / this.sumWx2) * (1 - 0.8 * this.diveBlend);

    let lastPitchMoment = this.buoyancyStiffness * this.pitchRollResponse * (targetPitch - this.pitch);
    let lastRollMoment = this.buoyancyStiffness * this.pitchRollResponse * (targetRoll - this.roll);

    if (dtSeconds > 0) {
      const substeps = Math.max(1, Math.min(32, Math.ceil(dtSeconds / (1 / 60))));
      const subDt = dtSeconds / substeps;
      for (let s = 0; s < substeps; s += 1) {
        const heaveAccel = this.buoyancyStiffness * (weightedMeanHeight - this.heave) - this.heaveDamping * this.heaveVel;
        this.heaveVel += heaveAccel * subDt;
        this.heave += this.heaveVel * subDt;

        lastPitchMoment = this.buoyancyStiffness * this.pitchRollResponse * (targetPitch - this.pitch);
        lastRollMoment = this.buoyancyStiffness * this.pitchRollResponse * (targetRoll - this.roll);
        const pitchAccel = lastPitchMoment - this.angularDamping * this.pitchVel;
        const rollAccel = lastRollMoment - this.angularDamping * this.rollVel;
        this.pitchVel += pitchAccel * subDt;
        this.rollVel += rollAccel * subDt;
        this.pitch = clamp(this.pitch + this.pitchVel * subDt, -1.15, 1.15);
        this.roll = clamp(this.roll + this.rollVel * subDt, -1.15, 1.15);

        const diveAlpha = 1 - Math.exp(-this.diveTransitionRate * subDt);
        this.diveDepthCurrent = lerp(this.diveDepthCurrent, this.diveTarget, diveAlpha);
        const targetBlend = this.allowDive && this.diveTarget > 0.02 ? 1 : 0;
        this.diveBlend = lerp(this.diveBlend, targetBlend, diveAlpha);
      }
    }

    const surfaceEyeY = this.heave + this.eyeHeight;
    const underwaterEyeY = weightedMeanHeight - this.diveDepthCurrent;
    const cameraY = this.allowDive
      ? lerp(surfaceEyeY, underwaterEyeY, this.diveBlend)
      : Math.max(weightedMeanHeight + 0.05, surfaceEyeY);

    const submersionDepth = Math.max(0, weightedMeanHeight - cameraY);
    const submerged = cameraY < weightedMeanHeight;

    // Construct camera forward and roll-tilted up vectors from yaw, pitch, roll.
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    const dirX = fx * cosP;
    const dirY = sinP;
    const dirZ = fz * cosP;

    const cosR = Math.cos(this.roll);
    const sinR = Math.sin(this.roll);
    // Base up perpendicular to forward in yaw-pitch plane: (-fx*sinP, cosP, -fz*sinP)
    const baseUpX = -fx * sinP;
    const baseUpY = cosP;
    const baseUpZ = -fz * sinP;
    const upX = baseUpX * cosR - rx * sinR;
    const upY = baseUpY * cosR;
    const upZ = baseUpZ * cosR - rz * sinR;
    const upLen = Math.hypot(upX, upY, upZ) || 1;

    const position: readonly [number, number, number] = [this.posX, cameraY, this.posZ];
    const target: readonly [number, number, number] = [
      this.posX + dirX * this.lookDistance,
      cameraY + dirY * this.lookDistance,
      this.posZ + dirZ * this.lookDistance
    ];
    const up: readonly [number, number, number] = [upX / upLen, upY / upLen, upZ / upLen];

    this.lastState = {
      position,
      target,
      up,
      heave: this.heave,
      heaveVelocity: this.heaveVel,
      pitch: this.pitch,
      roll: this.roll,
      pitchVelocity: this.pitchVel,
      rollVelocity: this.rollVel,
      yaw: this.yaw,
      waterlineHeight: weightedMeanHeight,
      submersionDepth,
      submerged,
      diveBlend: this.diveBlend,
      probeHeights,
      restoringMoment: [lastPitchMoment, lastRollMoment]
    };
    return this.lastState;
  }
}

/** Re-export Sierra clear-water optical absorption constant for ocean shader uniform defaults. */
export const DEFAULT_OCEAN_ABSORPTION: readonly [number, number, number] = SIERRA_ABSORPTION;
