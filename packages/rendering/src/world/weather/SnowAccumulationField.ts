/**
 * Aura3D 6.4.0 — Upward-Normal GPU Snow Cover, Ping-Pong Footprint Deformation & 4-Season Morph (WP-08).
 *
 * Dual WebGPU (WGSL compute + render) + WebGL2 (GLSL ES 3.00) dynamic snow accumulation system
 * with zero top-level side effects and zero Three.js dependencies:
 *
 * - Upward-normal snow coverage mask biased by windward slope orientation.
 * - Persistent toroidal ping-pong footprint deformation (`stampFootprint(x, z, radius, depth)`)
 *   generating concave bowl depressions, displaced raised perimeter snow rims, and analytical
 *   perturbed rim normals.
 * - View-dependent micro-crystal glint sparkle + subsurface blue-violet shadow scatter.
 * - Time-dependent melt rate and smooth cyclic 4-season weather morph (`spring | summer | autumn | winter`).
 */

import type { PortableShaderBinding } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

export type WeatherSeason = "spring" | "summer" | "autumn" | "winter";

export const WEATHER_SEASONS: readonly WeatherSeason[] = Object.freeze([
  "spring",
  "summer",
  "autumn",
  "winter"
]);

export const SNOW_FIELD_DEFAULT_RESOLUTION = 256;
export const SNOW_FIELD_DEFAULT_SPAN = 64;

export type SnowVec3 = readonly [number, number, number];

export interface SeasonWeatherProfile {
  readonly nearestSeason: WeatherSeason;
  /** Continuous phase in `[0, 4)`: 0=spring, 1=summer, 2=autumn, 3=winter. */
  readonly phase: number;
  /** Multiplier applied to snow cover amount (`0` in summer, `1` in winter). */
  readonly snowMultiplier: number;
  /** Linear RGB foliage seasonal tint. */
  readonly foliageTint: SnowVec3;
  /** Linear RGB underlying ground tint. */
  readonly groundTint: SnowVec3;
  /** Surface ambient wetness `[0, 1]`. */
  readonly wetness: number;
  /** Hoarfrost / rime sparkle boost `[0, 1]`. */
  readonly frost: number;
  /** Seasonal multiplier on `meltRate` (higher in summer, near-zero in winter). */
  readonly meltRateMultiplier: number;
  /** Linear RGB hemisphere sky ambient fill. */
  readonly ambientColor: SnowVec3;
  /** Sun color warmth scalar `[0, 1]` (cool winter -> warm summer). */
  readonly sunWarmth: number;
}

export const SEASON_PROFILES: Readonly<Record<WeatherSeason, SeasonWeatherProfile>> = Object.freeze({
  spring: Object.freeze({
    nearestSeason: "spring",
    phase: 0,
    snowMultiplier: 0.22,
    foliageTint: Object.freeze([0.38, 0.78, 0.26] as const),
    groundTint: Object.freeze([0.34, 0.42, 0.24] as const),
    wetness: 0.58,
    frost: 0.18,
    meltRateMultiplier: 1.15,
    ambientColor: Object.freeze([0.66, 0.78, 0.94] as const),
    sunWarmth: 0.62
  }),
  summer: Object.freeze({
    nearestSeason: "summer",
    phase: 1,
    snowMultiplier: 0.0,
    foliageTint: Object.freeze([0.24, 0.64, 0.18] as const),
    groundTint: Object.freeze([0.46, 0.40, 0.26] as const),
    wetness: 0.14,
    frost: 0.0,
    meltRateMultiplier: 2.5,
    ambientColor: Object.freeze([0.74, 0.84, 0.98] as const),
    sunWarmth: 0.95
  }),
  autumn: Object.freeze({
    nearestSeason: "autumn",
    phase: 2,
    snowMultiplier: 0.18,
    foliageTint: Object.freeze([0.86, 0.42, 0.12] as const),
    groundTint: Object.freeze([0.44, 0.30, 0.18] as const),
    wetness: 0.48,
    frost: 0.32,
    meltRateMultiplier: 0.68,
    ambientColor: Object.freeze([0.68, 0.64, 0.72] as const),
    sunWarmth: 0.54
  }),
  winter: Object.freeze({
    nearestSeason: "winter",
    phase: 3,
    snowMultiplier: 1.0,
    foliageTint: Object.freeze([0.26, 0.36, 0.34] as const),
    groundTint: Object.freeze([0.54, 0.58, 0.64] as const),
    wetness: 0.28,
    frost: 0.92,
    meltRateMultiplier: 0.08,
    ambientColor: Object.freeze([0.58, 0.70, 0.92] as const),
    sunWarmth: 0.24
  })
});

// ============================================================================
// Math & Validation Helpers
// ============================================================================

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: SnowVec3, b: SnowVec3, t: number): readonly [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function fractPositive(v: number): number {
  const f = v - Math.floor(v);
  return f >= 1 ? 0 : f < 0 ? f + 1 : f;
}

function wrapIndex(i: number, n: number): number {
  const r = i % n;
  return r < 0 ? r + n : r;
}

function assertFinite(v: number, name: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return v;
}

function assertRange(v: number, min: number, max: number, name: string): number {
  assertFinite(v, name);
  if (v < min || v > max) {
    throw new RangeError(`${name} must be in [${min}, ${max}], received ${v}`);
  }
  return v;
}

function assertIntegerRange(v: number, min: number, max: number, name: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}], received ${v}`);
  }
  return v;
}

function assertSeason(season: WeatherSeason): WeatherSeason {
  if (!WEATHER_SEASONS.includes(season)) {
    throw new RangeError(
      `Invalid weather season "${String(season)}". Expected ${WEATHER_SEASONS.join(" | ")}.`
    );
  }
  return season;
}

function normalizeVec3(v: SnowVec3, fallback: SnowVec3, name: string): readonly [number, number, number] {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((c) => typeof c === "number" && Number.isFinite(c))) {
    throw new RangeError(`${name} must be a 3-tuple of finite numbers`);
  }
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-8) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Converts a discrete season name into its canonical phase (`0=spring, 1=summer, 2=autumn, 3=winter`). */
export function seasonToPhase(season: WeatherSeason): number {
  assertSeason(season);
  return WEATHER_SEASONS.indexOf(season);
}

/**
 * Evaluates a smooth continuous cyclic 4-season weather morph for any finite `phase`
 * (`0 = spring`, `1 = summer`, `2 = autumn`, `3 = winter`, wrapping mod 4 seamlessly).
 */
export function sampleSeasonMorph(phase: number): SeasonWeatherProfile {
  assertFinite(phase, "sampleSeasonMorph.phase");
  const wrapped = ((phase % 4) + 4) % 4;
  const idxA = Math.floor(wrapped) % 4;
  const idxB = (idxA + 1) % 4;
  const rawT = wrapped - Math.floor(wrapped);
  // Smooth Hermite C1 blend so seasonal transitions never show derivative kinks.
  const t = rawT * rawT * (3 - 2 * rawT);

  const pA = SEASON_PROFILES[WEATHER_SEASONS[idxA]!];
  const pB = SEASON_PROFILES[WEATHER_SEASONS[idxB]!];
  const nearestIdx = Math.round(wrapped) % 4;

  return {
    nearestSeason: WEATHER_SEASONS[nearestIdx]!,
    phase: wrapped,
    snowMultiplier: lerp(pA.snowMultiplier, pB.snowMultiplier, t),
    foliageTint: lerpVec3(pA.foliageTint, pB.foliageTint, t),
    groundTint: lerpVec3(pA.groundTint, pB.groundTint, t),
    wetness: lerp(pA.wetness, pB.wetness, t),
    frost: lerp(pA.frost, pB.frost, t),
    meltRateMultiplier: lerp(pA.meltRateMultiplier, pB.meltRateMultiplier, t),
    ambientColor: lerpVec3(pA.ambientColor, pB.ambientColor, t),
    sunWarmth: lerp(pA.sunWarmth, pB.sunWarmth, t)
  };
}

// ============================================================================
// SnowAccumulationSystem
// ============================================================================

export interface SnowAccumulationOptions {
  /** Base snow coverage amount in `[0, 1]` (default `0.75`). */
  readonly amount?: number;
  /** Windward slope bias in `[0, 1]` tilting snow accumulation into the oncoming wind (default `0.45`). */
  readonly slopeBias?: number;
  /** Prevailing snowfall wind direction (default `[0.8, -0.25, 0.55]`). */
  readonly windDirection?: SnowVec3;
  /** View-dependent micro-crystal sparkle gain in `[0, 2]` (default `0.75`). */
  readonly sparkle?: number;
  /** Enable persistent ping-pong footprint deformation (default `true`). */
  readonly trails?: boolean;
  /** Base snow melt rate per second in `[0, 2]` (default `0.02`). */
  readonly meltRate?: number;
  /** Discrete starting season (default `"winter"`). */
  readonly season?: WeatherSeason;
  /** Optional continuous 4-season morph phase (`[0, 4)`), overriding `season` when specified. */
  readonly seasonPhase?: number;
  /** Square resolution of the ping-pong toroidal footprint buffer (default `256`, `[16, 2048]`). */
  readonly resolution?: number;
  /** World-space span of the toroidal footprint window in metres (default `64`). */
  readonly span?: number;
  /** Maximum snow depression depth in metres (default `0.26`). */
  readonly maxDepth?: number;
  /** Maximum displaced raised rim height in metres (default `0.12`). */
  readonly rimHeight?: number;
}

export interface SnowFootprintSample {
  /** Normalized cavity depth `[0, 1]`. */
  readonly depth: number;
  /** Normalized displaced raised perimeter rim `[0, 1]`. */
  readonly rim: number;
  /** Normalized compacted shadow-blue density `[0, 1]`. */
  readonly compaction: number;
  /** Normalized melt glaze `[0, 1]`. */
  readonly melt: number;
  /** Net signed vertical snow surface displacement in metres (`rim * rimHeight - depth * maxDepth`). */
  readonly netHeight: number;
  /** Perturbed world-space surface normal including raised rim slope. */
  readonly normal: readonly [number, number, number];
}

export class SnowAccumulationSystem {
  readonly resolution: number;
  readonly span: number;
  readonly trailsEnabled: boolean;
  readonly maxDepth: number;
  readonly rimHeight: number;
  readonly slopeBias: number;
  readonly sparkle: number;
  readonly meltRate: number;
  readonly windDirection: readonly [number, number, number];

  /** RGBA8 uploadable deformation map (`R=depth`, `G=rim`, `B=compaction`, `A=meltGlaze`). */
  readonly pixels: Uint8Array;

  private readonly pingPongBuffers: readonly [Float32Array, Float32Array];
  private _activeBufferIndex: 0 | 1 = 0;
  private _amount: number;
  private _seasonPhase: number;
  private _dirty = true;
  private _revision = 0;
  private _hasActiveFootprints = false;

  constructor(options: SnowAccumulationOptions = {}) {
    this._amount = assertRange(options.amount ?? 0.75, 0, 1, "SnowAccumulationOptions.amount");
    this.slopeBias = assertRange(options.slopeBias ?? 0.45, 0, 1, "SnowAccumulationOptions.slopeBias");
    this.sparkle = assertRange(options.sparkle ?? 0.75, 0, 2, "SnowAccumulationOptions.sparkle");
    this.meltRate = assertRange(options.meltRate ?? 0.02, 0, 2, "SnowAccumulationOptions.meltRate");
    this.resolution = assertIntegerRange(
      options.resolution ?? SNOW_FIELD_DEFAULT_RESOLUTION,
      16,
      2048,
      "SnowAccumulationOptions.resolution"
    );
    this.span = assertFinite(options.span ?? SNOW_FIELD_DEFAULT_SPAN, "SnowAccumulationOptions.span");
    if (this.span <= 0) {
      throw new RangeError("SnowAccumulationOptions.span must be positive");
    }
    this.maxDepth = assertRange(options.maxDepth ?? 0.26, 0.01, 2.0, "SnowAccumulationOptions.maxDepth");
    this.rimHeight = assertRange(options.rimHeight ?? 0.12, 0, 1.0, "SnowAccumulationOptions.rimHeight");
    this.windDirection = normalizeVec3(
      options.windDirection ?? [0.8, -0.25, 0.55],
      [0.8, -0.25, 0.55],
      "SnowAccumulationOptions.windDirection"
    );
    this.trailsEnabled = options.trails ?? true;

    if (options.seasonPhase !== undefined) {
      this._seasonPhase = ((assertFinite(options.seasonPhase, "SnowAccumulationOptions.seasonPhase") % 4) + 4) % 4;
    } else {
      this._seasonPhase = seasonToPhase(options.season ?? "winter");
    }

    const totalFloats = this.resolution * this.resolution * 4;
    this.pingPongBuffers = [new Float32Array(totalFloats), new Float32Array(totalFloats)];
    this.pixels = new Uint8Array(totalFloats);
  }

  /** Index (`0 | 1`) of the currently active ping-pong read buffer. */
  get activeBufferIndex(): 0 | 1 {
    return this._activeBufferIndex;
  }

  /** Current read buffer for GPU/CPU sampling. */
  get readBuffer(): Float32Array {
    return this.pingPongBuffers[this._activeBufferIndex];
  }

  /** Back buffer written during ping-pong simulation steps before swapping. */
  get writeBuffer(): Float32Array {
    return this.pingPongBuffers[this._activeBufferIndex === 0 ? 1 : 0];
  }

  get amount(): number {
    return this._amount;
  }

  get seasonPhase(): number {
    return this._seasonPhase;
  }

  get seasonProfile(): SeasonWeatherProfile {
    return sampleSeasonMorph(this._seasonPhase);
  }

  /** Effective snow coverage modulated by current season morph (`amount * seasonProfile.snowMultiplier`). */
  get effectiveSnowAmount(): number {
    return clamp01(this._amount * this.seasonProfile.snowMultiplier);
  }

  get dirty(): boolean {
    return this._dirty;
  }

  get revision(): number {
    return this._revision;
  }

  setAmount(amount: number): void {
    this._amount = assertRange(amount, 0, 1, "SnowAccumulationSystem.setAmount.amount");
    this._dirty = true;
    this._revision += 1;
  }

  setSeason(season: WeatherSeason): void {
    this._seasonPhase = seasonToPhase(season);
    this._dirty = true;
    this._revision += 1;
  }

  setSeasonPhase(phase: number): void {
    const p = assertFinite(phase, "SnowAccumulationSystem.setSeasonPhase.phase");
    this._seasonPhase = ((p % 4) + 4) % 4;
    this._dirty = true;
    this._revision += 1;
  }

  /**
   * Analytical CPU twin of the GPU upward-normal snow cover mask with windward slope bias.
   * Upward-facing & windward surfaces receive full cover; vertical overhangs and undersides (`N.y <= 0`) receive `0`.
   */
  evaluateSurfaceCover(normal: SnowVec3, altitudeMeters = 0): number {
    const n = normalizeVec3(normal, [0, 1, 0], "SnowAccumulationSystem.evaluateSurfaceCover.normal");
    const alt = assertFinite(altitudeMeters, "SnowAccumulationSystem.evaluateSurfaceCover.altitudeMeters");
    const eff = this.effectiveSnowAmount;
    if (eff <= 1e-4) return 0;

    // Upward normal alignment + signed windward drift / leeward scour slope bias around snow angle of repose.
    const upwindX = -this.windDirection[0];
    const upwindZ = -this.windDirection[2];
    const windDot = n[0] * upwindX + n[2] * upwindZ;
    const windShift = windDot * this.slopeBias * 0.32 * clamp01(n[1] + 0.15);
    const altitudeBoost = clamp(alt * 0.0025, -0.05, 0.18);

    // Undersides and steep overhangs strictly accumulate zero snow.
    if (n[1] <= 0.02) return 0;

    const threshold = lerp(0.95, 0.48, eff) - altitudeBoost;
    const score = n[1] + windShift;
    return clamp01(smoothstep(threshold - 0.22, threshold + 0.38, score) * eff);
  }

  /**
   * Stamps a persistent snow footprint at world `(x, z)` with depression cavity in `[0, radius]`
   * and displaced raised snow rim ring in `[radius, radius * 1.65]`, swapping the ping-pong buffers.
   */
  stampFootprint(x: number, z: number, radius: number, depth = 0.8): void {
    assertFinite(x, "SnowAccumulationSystem.stampFootprint.x");
    assertFinite(z, "SnowAccumulationSystem.stampFootprint.z");
    assertFinite(radius, "SnowAccumulationSystem.stampFootprint.radius");
    if (radius <= 0) {
      throw new RangeError("SnowAccumulationSystem.stampFootprint.radius must be positive");
    }
    const clampedDepth = assertRange(depth, 0.001, 1.0, "SnowAccumulationSystem.stampFootprint.depth");
    if (!this.trailsEnabled) return;

    const res = this.resolution;
    const cellSize = this.span / res;
    const outerRadius = radius * 1.65;
    const cellSpan = Math.min(res >> 1, Math.ceil(outerRadius / cellSize) + 1);
    const centerCellX = Math.floor(x / cellSize);
    const centerCellZ = Math.floor(z / cellSize);

    const src = this.readBuffer;
    const dst = this.writeBuffer;
    dst.set(src);

    for (let dzCell = -cellSpan; dzCell <= cellSpan; dzCell += 1) {
      const worldCellZ = centerCellZ + dzCell;
      const wz = (worldCellZ + 0.5) * cellSize;
      const relZ = wz - z;
      const tz = wrapIndex(worldCellZ, res);
      const rowOffset = tz * res;

      for (let dxCell = -cellSpan; dxCell <= cellSpan; dxCell += 1) {
        const worldCellX = centerCellX + dxCell;
        const wx = (worldCellX + 0.5) * cellSize;
        const relX = wx - x;
        const dist = Math.hypot(relX, relZ);
        const normR = dist / radius;
        if (normR >= 1.65) continue;

        const tx = wrapIndex(worldCellX, res);
        const o = (rowOffset + tx) * 4;

        let nextDepth = dst[o]!;
        let nextRim = dst[o + 1]!;
        let nextCompaction = dst[o + 2]!;
        let nextMelt = dst[o + 3]!;

        if (normR < 1.0) {
          // Concave footprint bowl depression.
          const bowl = Math.cos(normR * Math.PI * 0.5);
          const cavity = bowl * bowl * clampedDepth;
          nextDepth = Math.max(nextDepth, cavity);
          nextRim = Math.max(0, nextRim * (1 - cavity * 0.8));
          nextCompaction = Math.max(nextCompaction, clamp01(cavity * 1.15));
          nextMelt = Math.max(nextMelt, clamp01(cavity * 0.45));
        } else {
          // Displaced raised perimeter snow rim [1.0 .. 1.65].
          const ringT = (normR - 1.0) / 0.65;
          const rim = Math.sin(ringT * Math.PI) * clampedDepth * 0.88;
          nextRim = clamp01(Math.max(nextRim, nextRim * 0.4 + rim));
          nextCompaction = clamp01(Math.max(nextCompaction, rim * 0.3));
        }

        dst[o] = nextDepth;
        dst[o + 1] = nextRim;
        dst[o + 2] = nextCompaction;
        dst[o + 3] = nextMelt;
      }
    }

    this.swapPingPongAndSync();
    this._hasActiveFootprints = true;
  }

  /**
   * Computes the central-difference perturbed world-space normal at `(x, z)` arising from
   * footprint depressions and raised perimeter snow rims.
   */
  computeFootprintNormal(x: number, z: number): readonly [number, number, number] {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return [0, 1, 0];
    const cellMeters = this.span / this.resolution;
    const hL = this.sampleHeightOnly(x - cellMeters, z);
    const hR = this.sampleHeightOnly(x + cellMeters, z);
    const hD = this.sampleHeightOnly(x, z - cellMeters);
    const hU = this.sampleHeightOnly(x, z + cellMeters);
    const dhdx = (hR - hL) / (2 * cellMeters);
    const dhdz = (hU - hD) / (2 * cellMeters);
    const nx = -dhdx;
    const ny = 1.0;
    const nz = -dhdz;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }

  /** Samples decoded footprint channels, net displacement, and perturbed rim normal at world `(x, z)`. */
  sampleAt(x: number, z: number): SnowFootprintSample {
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return { depth: 0, rim: 0, compaction: 0, melt: 0, netHeight: 0, normal: [0, 1, 0] };
    }
    const o = this.worldToOffset(x, z);
    const buf = this.readBuffer;
    const depth = buf[o]!;
    const rim = buf[o + 1]!;
    const compaction = buf[o + 2]!;
    const melt = buf[o + 3]!;
    return {
      depth,
      rim,
      compaction,
      melt,
      netHeight: rim * this.rimHeight - depth * this.maxDepth,
      normal: this.computeFootprintNormal(x, z)
    };
  }

  /**
   * Advances snow melt, seasonal snowfall replenishment, and ping-pong footprint relaxation over `dt` seconds.
   */
  step(dt: number, snowfallRate = 0): void {
    const safeDt = assertFinite(dt, "SnowAccumulationSystem.step.dt");
    if (safeDt < 0) {
      throw new RangeError("SnowAccumulationSystem.step.dt must be non-negative");
    }
    const safeSnowfall = assertRange(snowfallRate, 0, 2, "SnowAccumulationSystem.step.snowfallRate");
    if (safeDt === 0) return;

    const clampedDt = Math.min(safeDt, 0.5);
    const profile = this.seasonProfile;
    const effectiveMelt = this.meltRate * profile.meltRateMultiplier * clampedDt;
    const infill = (effectiveMelt + safeSnowfall * 0.45 * clampedDt);

    // Update snow cover amount from net snowfall vs seasonal melt.
    if (safeSnowfall > 0 || effectiveMelt > 0) {
      const nextAmt = clamp01(this._amount + safeSnowfall * clampedDt - effectiveMelt * 0.5);
      if (nextAmt !== this._amount) {
        this._amount = nextAmt;
        this._dirty = true;
        this._revision += 1;
      }
    }

    if (!this._hasActiveFootprints || infill <= 0) return;

    const res = this.resolution;
    const src = this.readBuffer;
    const dst = this.writeBuffer;
    const decay = clamp(infill, 0, 0.9);
    const diffuse = clamp(decay * 0.35, 0, 0.22);
    let anyActive = false;

    for (let z = 0; z < res; z += 1) {
      const zUp = wrapIndex(z - 1, res) * res;
      const zDn = wrapIndex(z + 1, res) * res;
      const row = z * res;
      for (let x = 0; x < res; x += 1) {
        const xL = wrapIndex(x - 1, res);
        const xR = wrapIndex(x + 1, res);
        const o = (row + x) * 4;

        const r = src[o]!;
        const g = src[o + 1]!;
        const b = src[o + 2]!;
        const a = src[o + 3]!;
        if (r === 0 && g === 0 && b === 0 && a === 0) {
          dst[o] = 0;
          dst[o + 1] = 0;
          dst[o + 2] = 0;
          dst[o + 3] = 0;
          continue;
        }

        // 4-neighbor gentle rim slump & snow infill diffusion.
        const avgR = (src[(row + xL) * 4]! + src[(row + xR) * 4]! + src[(zUp + x) * 4]! + src[(zDn + x) * 4]!) * 0.25;
        const avgG = (src[(row + xL) * 4 + 1]! + src[(row + xR) * 4 + 1]! + src[(zUp + x) * 4 + 1]! + src[(zDn + x) * 4 + 1]!) * 0.25;

        const nextR = Math.max(0, lerp(r, avgR, diffuse) * (1 - decay));
        const nextG = Math.max(0, lerp(g, avgG, diffuse) * (1 - decay * 0.85));
        const nextB = Math.max(0, b * (1 - decay * 0.7));
        const nextA = Math.max(0, a * (1 - decay * 0.6) + effectiveMelt * 0.4 * r);

        const cR = nextR < 1e-4 ? 0 : nextR;
        const cG = nextG < 1e-4 ? 0 : nextG;
        const cB = nextB < 1e-4 ? 0 : nextB;
        const cA = nextA < 1e-4 ? 0 : clamp01(nextA);

        dst[o] = cR;
        dst[o + 1] = cG;
        dst[o + 2] = cB;
        dst[o + 3] = cA;
        if (cR > 0 || cG > 0 || cB > 0 || cA > 0) anyActive = true;
      }
    }

    this._hasActiveFootprints = anyActive;
    this.swapPingPongAndSync();
  }

  clear(): void {
    this.pingPongBuffers[0].fill(0);
    this.pingPongBuffers[1].fill(0);
    this.pixels.fill(0);
    this._hasActiveFootprints = false;
    this._dirty = true;
    this._revision += 1;
  }

  consumeDirty(): boolean {
    const was = this._dirty;
    this._dirty = false;
    return was;
  }

  getShaderSpec(options: SnowAccumulationShaderOptions = {}): SnowAccumulationShaderSpec {
    return createSnowAccumulationShaderSpec({ ...options, system: this });
  }

  private worldToOffset(x: number, z: number): number {
    const u = fractPositive(x / this.span);
    const v = fractPositive(z / this.span);
    const tx = Math.min(this.resolution - 1, Math.floor(u * this.resolution));
    const tz = Math.min(this.resolution - 1, Math.floor(v * this.resolution));
    return (tz * this.resolution + tx) * 4;
  }

  private sampleHeightOnly(x: number, z: number): number {
    const o = this.worldToOffset(x, z);
    const buf = this.readBuffer;
    return buf[o + 1]! * this.rimHeight - buf[o]! * this.maxDepth;
  }

  private swapPingPongAndSync(): void {
    this._activeBufferIndex = this._activeBufferIndex === 0 ? 1 : 0;
    const active = this.readBuffer;
    const px = this.pixels;
    for (let i = 0; i < active.length; i += 1) {
      px[i] = Math.round(clamp01(active[i]!) * 255);
    }
    this._dirty = true;
    this._revision += 1;
  }
}

// ============================================================================
// Dual GLSL ES 3.00 + WGSL Snow Accumulation & Ping-Pong Compute Shaders
// ============================================================================

export const SNOW_FOOTPRINT_PINGPONG_COMPUTE_WGSL = /* wgsl */ `
struct SnowPingPongParams {
  // [resolution, decay, diffuse, meltBoost]
  sim: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_snowSim: SnowPingPongParams;
@group(0) @binding(1) var u_snowRead: texture_2d<f32>;
@group(0) @binding(2) var u_snowWrite: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let res = i32(u_snowSim.sim.x + 0.5);
  let x = i32(gid.x);
  let y = i32(gid.y);
  if (x >= res || y >= res) {
    return;
  }

  let decay = clamp(u_snowSim.sim.y, 0.0, 0.9);
  let diffuse = clamp(u_snowSim.sim.z, 0.0, 0.25);
  let meltBoost = max(u_snowSim.sim.w, 0.0);

  let c = textureLoad(u_snowRead, vec2<i32>(x, y), 0);
  let xL = (x - 1 + res) % res;
  let xR = (x + 1) % res;
  let yD = (y - 1 + res) % res;
  let yU = (y + 1) % res;

  let avg = (
    textureLoad(u_snowRead, vec2<i32>(xL, y), 0) +
    textureLoad(u_snowRead, vec2<i32>(xR, y), 0) +
    textureLoad(u_snowRead, vec2<i32>(x, yD), 0) +
    textureLoad(u_snowRead, vec2<i32>(x, yU), 0)
  ) * 0.25;

  let nextR = clamp(mix(c.r, avg.r, diffuse) * (1.0 - decay), 0.0, 1.0);
  let nextG = clamp(mix(c.g, avg.g, diffuse) * (1.0 - decay * 0.85), 0.0, 1.0);
  let nextB = clamp(c.b * (1.0 - decay * 0.7), 0.0, 1.0);
  let nextA = clamp(c.a * (1.0 - decay * 0.6) + meltBoost * c.r, 0.0, 1.0);

  textureStore(u_snowWrite, vec2<i32>(x, y), vec4<f32>(nextR, nextG, nextB, nextA));
}
`;

export const SNOW_ACCUMULATION_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_snowParams", kind: "vec4" },      // [effectiveAmount, slopeBias, sparkle, resolution]
  { name: "u_snowGeometry", kind: "vec4" },    // [span, maxDepth, rimHeight, seasonPhase]
  { name: "u_snowWind", kind: "vec4" },        // [windDirX, windDirY, windDirZ, frost]
  { name: "u_seasonGround", kind: "vec3" },
  { name: "u_seasonAmbient", kind: "vec3" },
  { name: "u_sunDir", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_snowFootprintMap", kind: "texture2d" }
];

const SNOW_VERTEX_BODY_GLSL = /* glsl */ `
out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;

void main() {
  v_uv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec3 worldN = normalize(normalMatrix * normal);

  float span = max(u_snowGeometry.x, 0.001);
  vec2 uvT = fract(worldPos.xz / span);
  vec4 fp = textureLod(u_snowFootprintMap, uvT, 0.0);

  // Upward-normal snow buildup lifted along world normal, then indented by footprints + raised rims.
  float upward = smoothstep(0.25, 0.85, worldN.y) * u_snowParams.x;
  float blanketLift = upward * u_snowGeometry.y * 0.55;
  float trailDisp = (fp.g * u_snowGeometry.z - fp.r * u_snowGeometry.y) * upward;
  worldPos.xyz += worldN * (blanketLift + trailDisp);

  v_worldPos = worldPos.xyz;
  v_normal = worldN;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const SNOW_ACCUMULATION_VERTEX_GLSL = SNOW_VERTEX_BODY_GLSL;

export const SNOW_ACCUMULATION_STANDALONE_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec4 u_snowParams;
uniform vec4 u_snowGeometry;
uniform sampler2D u_snowFootprintMap;
${SNOW_VERTEX_BODY_GLSL}`;

const SNOW_FRAGMENT_BODY_GLSL = /* glsl */ `
in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
out vec4 outColor;

float a3dSnowHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 baseN = normalize(v_normal);
  float effAmt = clamp(u_snowParams.x, 0.0, 1.0);
  float slopeBias = clamp(u_snowParams.y, 0.0, 1.0);
  float sparkleAmt = max(u_snowParams.z, 0.0);
  float res = max(u_snowParams.w, 16.0);
  float span = max(u_snowGeometry.x, 0.001);
  float maxDepth = u_snowGeometry.y;
  float rimHeight = u_snowGeometry.z;
  float texelStep = 1.0 / res;

  // Upward-normal + signed windward drift / leeward scour slope bias around snow angle of repose.
  vec2 upwind = -normalize(u_snowWind.xz + vec2(1e-5, 0.0));
  float windShift = dot(baseN.xz, upwind) * slopeBias * 0.32 * clamp(baseN.y + 0.15, 0.0, 1.0);
  float thresh = mix(0.95, 0.48, effAmt);
  float snowMask = smoothstep(thresh - 0.22, thresh + 0.38, baseN.y + windShift) * effAmt * step(0.02, baseN.y);

  // Central-difference raised rim + footprint cavity normal perturbation.
  vec2 uvT = fract(v_worldPos.xz / span);
  vec4 center = texture(u_snowFootprintMap, uvT);
  vec4 sL = texture(u_snowFootprintMap, fract(uvT - vec2(texelStep, 0.0)));
  vec4 sR = texture(u_snowFootprintMap, fract(uvT + vec2(texelStep, 0.0)));
  vec4 sD = texture(u_snowFootprintMap, fract(uvT - vec2(0.0, texelStep)));
  vec4 sU = texture(u_snowFootprintMap, fract(uvT + vec2(0.0, texelStep)));

  float hL = sL.g * rimHeight - sL.r * maxDepth;
  float hR = sR.g * rimHeight - sR.r * maxDepth;
  float hD = sD.g * rimHeight - sD.r * maxDepth;
  float hU = sU.g * rimHeight - sU.r * maxDepth;
  float cellMeters = max(span * texelStep, 0.01);
  vec2 slope = vec2((hR - hL) / (2.0 * cellMeters), (hU - hD) / (2.0 * cellMeters)) * snowMask;

  vec3 N = normalize(baseN + vec3(-slope.x * 2.4, 0.0, -slope.y * 2.4));
  vec3 V = normalize(cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDir);
  vec3 H = normalize(L + V);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 0.001);
  float ndh = max(dot(N, H), 0.0);

  // Subsurface blue snow cavity scatter vs bright fresh powder rim & 4-season ground base.
  vec3 freshSnow = vec3(0.93, 0.96, 1.00) + vec3(0.04, 0.04, 0.05) * center.g;
  vec3 shadowSnow = vec3(0.56, 0.72, 0.94);
  vec3 snowAlbedo = mix(freshSnow, shadowSnow, clamp(center.b * 0.75 + center.r * 0.35, 0.0, 1.0));
  vec3 albedo = mix(u_seasonGround, snowAlbedo, snowMask);

  // View-dependent stochastic snow micro-crystal sparkle (dual-scale glittering facets).
  vec2 cellA = floor(v_worldPos.xz * 48.0 + V.xz * 0.6);
  vec3 facetA = normalize(vec3(a3dSnowHash21(cellA) - 0.5, 0.68 + 0.32 * a3dSnowHash21(cellA + 13.7), a3dSnowHash21(cellA + 5.3) - 0.5));
  float glintA = pow(max(dot(facetA, H), 0.0), 110.0) * step(0.84, a3dSnowHash21(cellA + 29.1));

  vec2 cellB = floor(v_worldPos.xz * 22.0 - V.xz * 0.35);
  vec3 facetB = normalize(vec3(a3dSnowHash21(cellB + 3.1) - 0.5, 0.72 + 0.28 * a3dSnowHash21(cellB + 17.9), a3dSnowHash21(cellB + 9.7) - 0.5));
  float glintB = pow(max(dot(facetB, H), 0.0), 72.0) * step(0.89, a3dSnowHash21(cellB + 43.3));

  float frostFactor = clamp(snowMask + u_snowWind.w * 0.35, 0.0, 1.0);
  float sparkle = (glintA * 1.45 + glintB * 0.85) * sparkleAmt * frostFactor * (1.0 - 0.6 * center.b);

  // Melt ice glaze specular sheen inside compacted tracks.
  float glaze = clamp(center.a * snowMask, 0.0, 1.0);
  float spec = pow(ndh, mix(24.0, 128.0, glaze)) * mix(0.06, 0.65, glaze);
  float fresnel = pow(1.0 - ndv, 4.0) * mix(0.08, 0.34, glaze) * snowMask;

  vec3 sssTint = mix(u_seasonAmbient, vec3(0.55, 0.72, 0.98), snowMask) * (0.45 + 0.35 * (0.5 * N.y + 0.5));
  vec3 lit = albedo * (sssTint + u_sunColor * (ndl * 0.88 + 0.12)) + u_sunColor * (spec + sparkle) + u_seasonAmbient * fresnel;
  outColor = vec4(lit, 1.0);
}
`;

export const SNOW_ACCUMULATION_FRAGMENT_GLSL = SNOW_FRAGMENT_BODY_GLSL;

export const SNOW_ACCUMULATION_STANDALONE_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 cameraPosition;
uniform vec4 u_snowParams;
uniform vec4 u_snowGeometry;
uniform vec4 u_snowWind;
uniform vec3 u_seasonGround;
uniform vec3 u_seasonAmbient;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform sampler2D u_snowFootprintMap;
${SNOW_FRAGMENT_BODY_GLSL}`;

export const SNOW_ACCUMULATION_VERTEX_WGSL = /* wgsl */ `
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}

struct SnowAccumVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) v_worldPos: vec3<f32>,
  @location(1) v_normal: vec3<f32>,
  @location(2) v_uv: vec2<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SnowAccumVarying {
  var out: SnowAccumVarying;
  out.v_uv = a_uv;
  var worldPos = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let worldN = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);

  let span = max(aura.u_snowGeometry.x, 0.001);
  let uvT = fract(worldPos.xz / span);
  let fp = textureSampleLevel(u_snowFootprintMapTexture, u_snowFootprintMapSampler, uvT, 0.0);

  let upward = smoothstep(0.25, 0.85, worldN.y) * aura.u_snowParams.x;
  let blanketLift = upward * aura.u_snowGeometry.y * 0.55;
  let trailDisp = (fp.g * aura.u_snowGeometry.z - fp.r * aura.u_snowGeometry.y) * upward;
  worldPos = vec4<f32>(worldPos.xyz + worldN * (blanketLift + trailDisp), 1.0);

  out.v_worldPos = worldPos.xyz;
  out.v_normal = worldN;
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * worldPos;
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

export const SNOW_ACCUMULATION_FRAGMENT_WGSL = /* wgsl */ `
/* @aura3d-bindings */
fn a3dSnowHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

@fragment fn fs_main(
  @location(0) v_worldPos: vec3<f32>,
  @location(1) v_normal: vec3<f32>,
  @location(2) v_uv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _uv = v_uv;
  let baseN = normalize(v_normal);
  let effAmt = clamp(aura.u_snowParams.x, 0.0, 1.0);
  let slopeBias = clamp(aura.u_snowParams.y, 0.0, 1.0);
  let sparkleAmt = max(aura.u_snowParams.z, 0.0);
  let res = max(aura.u_snowParams.w, 16.0);
  let span = max(aura.u_snowGeometry.x, 0.001);
  let maxDepth = aura.u_snowGeometry.y;
  let rimHeight = aura.u_snowGeometry.z;
  let texelStep = 1.0 / res;

  let upwind = -normalize(aura.u_snowWind.xz + vec2<f32>(1e-5, 0.0));
  let windShift = dot(baseN.xz, upwind) * slopeBias * 0.32 * clamp(baseN.y + 0.15, 0.0, 1.0);
  let thresh = mix(0.95, 0.48, effAmt);
  let snowMask = smoothstep(thresh - 0.22, thresh + 0.38, baseN.y + windShift) * effAmt * step(0.02, baseN.y);

  let uvT = fract(v_worldPos.xz / span);
  let center = textureSampleLevel(u_snowFootprintMapTexture, u_snowFootprintMapSampler, uvT, 0.0);
  let sL = textureSampleLevel(u_snowFootprintMapTexture, u_snowFootprintMapSampler, fract(uvT - vec2<f32>(texelStep, 0.0)), 0.0);
  let sR = textureSampleLevel(u_snowFootprintMapTexture, u_snowFootprintMapSampler, fract(uvT + vec2<f32>(texelStep, 0.0)), 0.0);
  let sD = textureSampleLevel(u_snowFootprintMapTexture, u_snowFootprintMapSampler, fract(uvT - vec2<f32>(0.0, texelStep)), 0.0);
  let sU = textureSampleLevel(u_snowFootprintMapTexture, u_snowFootprintMapSampler, fract(uvT + vec2<f32>(0.0, texelStep)), 0.0);

  let hL = sL.g * rimHeight - sL.r * maxDepth;
  let hR = sR.g * rimHeight - sR.r * maxDepth;
  let hD = sD.g * rimHeight - sD.r * maxDepth;
  let hU = sU.g * rimHeight - sU.r * maxDepth;
  let cellMeters = max(span * texelStep, 0.01);
  let slope = vec2<f32>((hR - hL) / (2.0 * cellMeters), (hU - hD) / (2.0 * cellMeters)) * snowMask;

  let N = normalize(baseN + vec3<f32>(-slope.x * 2.4, 0.0, -slope.y * 2.4));
  let V = normalize(aura.u_cameraPosition - v_worldPos);
  let L = normalize(aura.u_sunDir);
  let H = normalize(L + V);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 0.001);
  let ndh = max(dot(N, H), 0.0);

  let freshSnow = vec3<f32>(0.93, 0.96, 1.00) + vec3<f32>(0.04, 0.04, 0.05) * center.g;
  let shadowSnow = vec3<f32>(0.56, 0.72, 0.94);
  let snowAlbedo = mix(freshSnow, shadowSnow, clamp(center.b * 0.75 + center.r * 0.35, 0.0, 1.0));
  let albedo = mix(aura.u_seasonGround, snowAlbedo, snowMask);

  let cellA = floor(v_worldPos.xz * 48.0 + V.xz * 0.6);
  let facetA = normalize(vec3<f32>(a3dSnowHash21(cellA) - 0.5, 0.68 + 0.32 * a3dSnowHash21(cellA + vec2<f32>(13.7)), a3dSnowHash21(cellA + vec2<f32>(5.3)) - 0.5));
  let glintA = pow(max(dot(facetA, H), 0.0), 110.0) * step(0.84, a3dSnowHash21(cellA + vec2<f32>(29.1)));

  let cellB = floor(v_worldPos.xz * 22.0 - V.xz * 0.35);
  let facetB = normalize(vec3<f32>(a3dSnowHash21(cellB + vec2<f32>(3.1)) - 0.5, 0.72 + 0.28 * a3dSnowHash21(cellB + vec2<f32>(17.9)), a3dSnowHash21(cellB + vec2<f32>(9.7)) - 0.5));
  let glintB = pow(max(dot(facetB, H), 0.0), 72.0) * step(0.89, a3dSnowHash21(cellB + vec2<f32>(43.3)));

  let frostFactor = clamp(snowMask + aura.u_snowWind.w * 0.35, 0.0, 1.0);
  let sparkle = (glintA * 1.45 + glintB * 0.85) * sparkleAmt * frostFactor * (1.0 - 0.6 * center.b);

  let glaze = clamp(center.a * snowMask, 0.0, 1.0);
  let spec = pow(ndh, mix(24.0, 128.0, glaze)) * mix(0.06, 0.65, glaze);
  let fresnel = pow(1.0 - ndv, 4.0) * mix(0.08, 0.34, glaze) * snowMask;

  let sssTint = mix(aura.u_seasonAmbient, vec3<f32>(0.55, 0.72, 0.98), snowMask) * (0.45 + 0.35 * (0.5 * N.y + 0.5));
  let lit = albedo * (sssTint + aura.u_sunColor * (ndl * 0.88 + 0.12)) + aura.u_sunColor * (spec + sparkle) + aura.u_seasonAmbient * fresnel;
  return vec4<f32>(lit, 1.0);
}
`;

export interface SnowAccumulationShaderOptions {
  readonly system?: SnowAccumulationSystem;
  readonly footprintMap?: unknown;
  readonly sunDir?: SnowVec3;
  readonly sunColor?: SnowVec3;
}

export interface SnowAccumulationShaderSpec {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string; readonly compute: string };
  readonly portableBindings: readonly PortableShaderBinding[];
  readonly uniforms: Record<string, { readonly type: string; readonly value: unknown }>;
  readonly transparent: false;
  readonly depthWrite: true;
  readonly side: "front";
}

export function createSnowAccumulationShaderSpec(
  options: SnowAccumulationShaderOptions = {}
): SnowAccumulationShaderSpec {
  const sys = options.system;
  const profile = sys ? sys.seasonProfile : SEASON_PROFILES.winter;
  const sunDir = options.sunDir ?? [0.42, 0.82, 0.38];
  const sunColor = options.sunColor ?? [1.0, 0.97, 0.94];

  return {
    glsl: { vertex: SNOW_ACCUMULATION_VERTEX_GLSL, fragment: SNOW_ACCUMULATION_FRAGMENT_GLSL },
    standaloneGlsl: {
      vertex: SNOW_ACCUMULATION_STANDALONE_VERTEX_GLSL,
      fragment: SNOW_ACCUMULATION_STANDALONE_FRAGMENT_GLSL
    },
    wgsl: {
      vertex: SNOW_ACCUMULATION_VERTEX_WGSL,
      fragment: SNOW_ACCUMULATION_FRAGMENT_WGSL,
      compute: SNOW_FOOTPRINT_PINGPONG_COMPUTE_WGSL
    },
    portableBindings: SNOW_ACCUMULATION_PORTABLE_BINDINGS,
    uniforms: {
      u_snowParams: {
        type: "vec4",
        value: [
          sys ? sys.effectiveSnowAmount : 0.75,
          sys ? sys.slopeBias : 0.45,
          sys ? sys.sparkle : 0.75,
          sys ? sys.resolution : SNOW_FIELD_DEFAULT_RESOLUTION
        ]
      },
      u_snowGeometry: {
        type: "vec4",
        value: [
          sys ? sys.span : SNOW_FIELD_DEFAULT_SPAN,
          sys ? sys.maxDepth : 0.26,
          sys ? sys.rimHeight : 0.12,
          profile.phase
        ]
      },
      u_snowWind: {
        type: "vec4",
        value: [
          sys ? sys.windDirection[0] : 0.8,
          sys ? sys.windDirection[1] : -0.25,
          sys ? sys.windDirection[2] : 0.55,
          profile.frost
        ]
      },
      u_seasonGround: { type: "vec3", value: [...profile.groundTint] },
      u_seasonAmbient: { type: "vec3", value: [...profile.ambientColor] },
      u_sunDir: { type: "vec3", value: [...sunDir] },
      u_sunColor: { type: "vec3", value: [...sunColor] },
      ...(options.footprintMap !== undefined
        ? { u_snowFootprintMap: { type: "texture2d", value: options.footprintMap } }
        : {})
    },
    transparent: false,
    depthWrite: true,
    side: "front"
  };
}
