/**
 * Aura3D 6.4.0 (WP-09) — Underwater Biome, Optical Post-Pass & Subsurface Life Suite.
 *
 * Integrates cleanly with Aura3D 6.3.0 Sierra optical constants (`SIERRA_ABSORPTION`,
 * `SIERRA_BEAM_LOSS`, `SIERRA_DIFFUSE_LOSS`, `SIERRA_RETURN_FIT`) and `isUnderwaterPoint`.
 *
 * Features:
 * - Physical Beer-Lambert RGB spectral depth absorption (`exp(-absorption * depth)`)
 * - Volumetric underwater sunbeams & GPU-Gems Ch. 2 view-ray projected light-ray caustics
 * - Wave-broken Snell's window (`asin(1 / 1.333) ≈ 48.6°` half-angle / `~97.2°` TIR cone
 *   breaking into refracted sky islands across animated wave normals)
 * - Half-submerged split-waterline lens meniscus evaluator + shader pass
 * - Seamless dive-entry lens shock state machine (entry contrast dip, radial bloom glow,
 *   chromatic edge split & separating lens bubble burst)
 * - Chromatic differential-area seabed caustics
 * - Deterministic instanced swaying kelp canopies, rising bubbles, marine-snow plankton,
 *   and manta ray / fish school procedural biome generator + step integrator
 * - Dual GLSL ES 3.00 + WGSL `ShaderSources` (zero top-level side effects, zero Three.js)
 */

import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";
import {
  SIERRA_ABSORPTION,
  SIERRA_BEAM_LOSS,
  SIERRA_DIFFUSE_LOSS,
  SIERRA_RETURN_FIT
} from "./SierraWaterSpectrum.js";
import { isUnderwaterPoint } from "./UnderwaterState.js";

/** Standard refractive index of liquid water relative to air (at 20 °C, 589 nm). */
export const WATER_IOR = 1.333;

/** RGB dispersive refractive indices for chromatic seabed caustics (red, green, blue). */
export const WATER_CHROMA_IOR: readonly [number, number, number] = [1.331, 1.333, 1.338];

/** Half-angle of Snell's window in radians: `asin(1 / 1.333) ≈ 0.84824 rad (48.60°)`. */
export const SNELLS_WINDOW_CRITICAL_ANGLE_RAD = Math.asin(1 / WATER_IOR);

/** Half-angle of Snell's window in degrees (`≈ 48.60°`). */
export const SNELLS_WINDOW_CRITICAL_ANGLE_DEG = (SNELLS_WINDOW_CRITICAL_ANGLE_RAD * 180) / Math.PI;

/** Full cone angle of Snell's window in degrees (`≈ 97.20°`). */
export const SNELLS_WINDOW_CONE_DEG = SNELLS_WINDOW_CRITICAL_ANGLE_DEG * 2;

/** Default clear-water Beer-Lambert RGB absorption coefficients (m⁻¹) from Sierra optics. */
export const DEFAULT_UNDERWATER_ABSORPTION: readonly [number, number, number] = SIERRA_ABSORPTION;

/** Re-export Sierra auxiliary optical constants used by underwater volumetric transport. */
export const UNDERWATER_OPTICAL_CONSTANTS = {
  absorption: SIERRA_ABSORPTION,
  beamLoss: SIERRA_BEAM_LOSS,
  diffuseLoss: SIERRA_DIFFUSE_LOSS,
  returnFit: SIERRA_RETURN_FIT,
  ior: WATER_IOR,
  criticalAngleRad: SNELLS_WINDOW_CRITICAL_ANGLE_RAD,
  criticalAngleDeg: SNELLS_WINDOW_CRITICAL_ANGLE_DEG,
  coneAngleDeg: SNELLS_WINDOW_CONE_DEG
} as const;

const TAU = Math.PI * 2;
const TURBIDITY_SPECTRAL_WEIGHTS: readonly [number, number, number] = [0.45, 0.85, 1.1];

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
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

function assertFiniteVec3(vec: readonly [number, number, number], label: string): void {
  if (!Array.isArray(vec) || vec.length !== 3 || !Number.isFinite(vec[0]) || !Number.isFinite(vec[1]) || !Number.isFinite(vec[2])) {
    throw new RangeError(`${label}: expected a finite 3-component vector`);
  }
}

function normalize3(v: readonly [number, number, number], label: string): readonly [number, number, number] {
  assertFiniteVec3(v, label);
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-8) {
    throw new RangeError(`${label}: vector length must be non-zero`);
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

/* ========================================================================= */
/* 1. Beer-Lambert Spectral Depth Absorption                                 */
/* ========================================================================= */

/**
 * Evaluate physical Beer-Lambert RGB transmittance `exp(-effectiveAbsorption * depth)`
 * with Sierra clear-water spectral absorption, suspended turbidity, and clarity scaling.
 */
export function evaluateBeerLambertTransmittance(
  depthMeters: number,
  absorption: readonly [number, number, number] = DEFAULT_UNDERWATER_ABSORPTION,
  turbidity = 0,
  clarity = 1
): readonly [number, number, number] {
  if (!Number.isFinite(depthMeters) || depthMeters < 0) {
    throw new RangeError("evaluateBeerLambertTransmittance: depthMeters must be finite and >= 0");
  }
  assertFiniteVec3(absorption, "evaluateBeerLambertTransmittance(absorption)");
  if (absorption[0] < 0 || absorption[1] < 0 || absorption[2] < 0) {
    throw new RangeError("evaluateBeerLambertTransmittance: absorption components must be >= 0");
  }
  if (!Number.isFinite(turbidity) || turbidity < 0 || turbidity > 1) {
    throw new RangeError("evaluateBeerLambertTransmittance: turbidity must be finite in [0, 1]");
  }
  if (!Number.isFinite(clarity) || clarity <= 0) {
    throw new RangeError("evaluateBeerLambertTransmittance: clarity must be finite and > 0");
  }
  const invClarity = 1 / clarity;
  const r = Math.exp(-(absorption[0] + TURBIDITY_SPECTRAL_WEIGHTS[0] * turbidity) * depthMeters * invClarity);
  const g = Math.exp(-(absorption[1] + TURBIDITY_SPECTRAL_WEIGHTS[1] * turbidity) * depthMeters * invClarity);
  const b = Math.exp(-(absorption[2] + TURBIDITY_SPECTRAL_WEIGHTS[2] * turbidity) * depthMeters * invClarity);
  return [r, g, b];
}

/* ========================================================================= */
/* 2. Wave-Broken Snell's Window Evaluator                                   */
/* ========================================================================= */

export interface SnellsWindowSample {
  /** True when the refracted ray escapes into air inside the critical cone (`sinT <= 1`). */
  readonly insideWindow: boolean;
  /** Incidence angle between upward view ray and local wave normal in radians. */
  readonly incidenceAngleRad: number;
  /** Critical total-internal-reflection half-angle `asin(1 / ior)` in radians (~48.6°). */
  readonly criticalAngleRad: number;
  /** Squared sine of refracted air angle `ior² * (1 - cos²θi)`; > 1 means total internal reflection. */
  readonly sinT2: number;
  /** Unpolarized exact Fresnel internal reflectance in `[0, 1]` (`1` under TIR). */
  readonly fresnelReflectance: number;
  /** Sky transmission weight `1 - fresnelReflectance` (`0` under TIR). */
  readonly skyTransmission: number;
  /** Smooth total-internal-reflection mask in `[0, 1]`. */
  readonly tirFactor: number;
  /** Refracted air-side sky ray direction (`[0, 0, 0]` when under total internal reflection). */
  readonly refractedSkyDir: readonly [number, number, number];
}

/**
 * Evaluate wave-broken Snell's window for an underwater camera ray looking toward the
 * water surface (`viewDir` pointing from submerged camera to surface) given an animated
 * upward-pointing `waveNormal`.
 */
export function evaluateSnellsWindow(
  viewDir: readonly [number, number, number],
  waveNormal: readonly [number, number, number] = [0, 1, 0],
  ior = WATER_IOR
): SnellsWindowSample {
  if (!Number.isFinite(ior) || ior <= 1.0) {
    throw new RangeError("evaluateSnellsWindow: ior must be finite and > 1.0");
  }
  const v = normalize3(viewDir, "evaluateSnellsWindow(viewDir)");
  const n = normalize3(waveNormal, "evaluateSnellsWindow(waveNormal)");
  const criticalAngleRad = Math.asin(1 / ior);

  // Incidence angle against the upward surface normal (ray travels upward in water toward air).
  const rawCosI = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
  if (rawCosI <= 0) {
    return {
      insideWindow: false,
      incidenceAngleRad: Math.acos(clamp(rawCosI, -1, 1)),
      criticalAngleRad,
      sinT2: ior * ior,
      fresnelReflectance: 1,
      skyTransmission: 0,
      tirFactor: 1,
      refractedSkyDir: [0, 0, 0]
    };
  }

  const cosI = clamp(rawCosI, 0, 1);
  const incidenceAngleRad = Math.acos(cosI);
  const sinI2 = Math.max(0, 1 - cosI * cosI);
  const sinT2 = ior * ior * sinI2;

  if (sinT2 >= 1) {
    return {
      insideWindow: false,
      incidenceAngleRad,
      criticalAngleRad,
      sinT2,
      fresnelReflectance: 1,
      skyTransmission: 0,
      tirFactor: 1,
      refractedSkyDir: [0, 0, 0]
    };
  }

  const cosT = Math.sqrt(Math.max(0, 1 - sinT2));
  // Unpolarized Fresnel for water (n1 = ior) -> air (n2 = 1.0).
  const rsNum = ior * cosI - cosT;
  const rsDen = ior * cosI + cosT;
  const rpNum = ior * cosT - cosI;
  const rpDen = ior * cosT + cosI;
  const rs = rsDen > 1e-8 ? (rsNum / rsDen) ** 2 : 1;
  const rp = rpDen > 1e-8 ? (rpNum / rpDen) ** 2 : 1;
  const fresnelReflectance = clamp(0.5 * (rs + rp), 0, 1);
  const skyTransmission = 1 - fresnelReflectance;
  const tirFactor = smoothstep(0.86, 1.0, Math.sqrt(sinT2));

  // Vector Snell's law: T = eta * V + (cosT - eta * cosI) * N, where eta = n1 / n2 = ior.
  const k = cosT - ior * cosI;
  const tx = ior * v[0] + k * n[0];
  const ty = ior * v[1] + k * n[1];
  const tz = ior * v[2] + k * n[2];
  const tLen = Math.hypot(tx, ty, tz) || 1;

  return {
    insideWindow: true,
    incidenceAngleRad,
    criticalAngleRad,
    sinT2,
    fresnelReflectance,
    skyTransmission,
    tirFactor,
    refractedSkyDir: [tx / tLen, ty / tLen, tz / tLen]
  };
}

/* ========================================================================= */
/* 3. Half-Submerged Split-Waterline Lens Meniscus                           */
/* ========================================================================= */

export interface SplitWaterlineMeniscusInput {
  /** World Y position of the camera lens center. */
  readonly cameraY: number;
  /** Water surface elevation at the camera lens XZ position. */
  readonly waterHeightAtLens: number;
  /** Physical camera lens housing radius in metres (default `0.065`). */
  readonly lensRadiusMeters?: number;
  /** Local wave slope along camera right axis (dimensionless `dh/dx`). */
  readonly waveSlopeRight?: number;
  /** Meniscus band thickness in normalized screen UV height (default `0.024`). */
  readonly meniscusThicknessUv?: number;
  /** Animated time in seconds for subtle capillary meniscus ripple. */
  readonly timeSeconds?: number;
}

export interface SplitWaterlinePixelSample {
  /** `0` in air above the waterline, `1` submerged below the waterline. */
  readonly submergedWeight: number;
  /** Meniscus highlight/band mask in `[0, 1]` peaking right along the split interface. */
  readonly meniscusBand: number;
  /** Vertical UV refraction offset induced by the curved surface-tension meniscus. */
  readonly refractionOffsetY: number;
}

export interface SplitWaterlineMeniscusState {
  /** Fraction of the camera lens currently submerged in `[0, 1]`. */
  readonly submersionFraction: number;
  /** Normalized screen-space Y coordinate (`0 = bottom`, `1 = top`) of the waterline at center. */
  readonly waterlineScreenY: number;
  /** True when the waterline actively bisects the camera lens (`0.01 < f < 0.99`). */
  readonly isSplitLens: boolean;
  /** Screen-space meniscus band half-width in UV units. */
  readonly meniscusBandWidth: number;
  /** Apparent tilt of the waterline across the lens in radians. */
  readonly waterlineTiltRad: number;
  /** Evaluate per-pixel split mask and meniscus distortion at screen UV `(u, v)` in `[0, 1]`. */
  readonly samplePixel: (u: number, v: number) => SplitWaterlinePixelSample;
}

/**
 * Evaluate half-submerged split-waterline lens meniscus geometry and per-pixel optical split.
 */
export function evaluateSplitWaterlineMeniscus(input: SplitWaterlineMeniscusInput): SplitWaterlineMeniscusState {
  if (!Number.isFinite(input.cameraY) || !Number.isFinite(input.waterHeightAtLens)) {
    throw new RangeError("evaluateSplitWaterlineMeniscus: cameraY and waterHeightAtLens must be finite");
  }
  const lensRadius = input.lensRadiusMeters ?? 0.065;
  if (!Number.isFinite(lensRadius) || lensRadius <= 0) {
    throw new RangeError("evaluateSplitWaterlineMeniscus: lensRadiusMeters must be finite and > 0");
  }
  const slopeRight = input.waveSlopeRight ?? 0;
  if (!Number.isFinite(slopeRight)) {
    throw new RangeError("evaluateSplitWaterlineMeniscus: waveSlopeRight must be finite");
  }
  const meniscusThicknessUv = input.meniscusThicknessUv ?? 0.024;
  if (!Number.isFinite(meniscusThicknessUv) || meniscusThicknessUv <= 0 || meniscusThicknessUv > 0.5) {
    throw new RangeError("evaluateSplitWaterlineMeniscus: meniscusThicknessUv must be finite in (0, 0.5]");
  }
  const t = input.timeSeconds ?? 0;
  if (!Number.isFinite(t)) {
    throw new RangeError("evaluateSplitWaterlineMeniscus: timeSeconds must be finite");
  }

  // Delta > 0 when water sits above lens center; normalized across [-lensRadius, +lensRadius].
  const delta = input.waterHeightAtLens - input.cameraY;
  const rawFraction = 0.5 + delta / (2 * lensRadius);
  const submersionFraction = clamp(rawFraction, 0, 1);
  const waterlineScreenY = clamp(rawFraction, -0.25, 1.25);
  const isSplitLens = submersionFraction > 0.01 && submersionFraction < 0.99;
  const waterlineTiltRad = Math.atan(clamp(slopeRight, -1.5, 1.5));
  const halfBand = meniscusThicknessUv * 0.5;

  const samplePixel = (u: number, v: number): SplitWaterlinePixelSample => {
    const centeredU = clamp(u, 0, 1) - 0.5;
    const ripple =
      0.0045 * Math.sin(centeredU * 14 + t * 2.8) +
      0.0022 * Math.cos(centeredU * 27 - t * 4.1);
    const localLineY = waterlineScreenY + centeredU * Math.tan(waterlineTiltRad) * 0.45 + (isSplitLens ? ripple : 0);
    const dist = v - localLineY; // > 0 in air, < 0 underwater
    const submergedWeight = 1 - smoothstep(-halfBand, halfBand, dist);
    const meniscusBand = isSplitLens ? Math.exp(-((dist / Math.max(halfBand, 1e-4)) ** 2) * 1.45) : 0;
    const refractionOffsetY = isSplitLens ? -Math.sign(dist) * meniscusBand * meniscusThicknessUv * 0.65 : 0;
    return { submergedWeight, meniscusBand, refractionOffsetY };
  };

  return {
    submersionFraction,
    waterlineScreenY,
    isSplitLens,
    meniscusBandWidth: meniscusThicknessUv,
    waterlineTiltRad,
    samplePixel
  };
}

/* ========================================================================= */
/* 4. Seamless Dive-Entry Lens Shock State Machine                           */
/* ========================================================================= */

export interface DiveEntryBubble {
  readonly uvX: number;
  readonly uvY: number;
  readonly radius: number;
  readonly alpha: number;
  readonly velocityY: number;
}

export interface DiveEntryShockState {
  readonly active: boolean;
  /** Normalized elapsed shock progress in `[0, 1]`. */
  readonly progress: number;
  /** Brief entry contrast reduction in `[0, 0.55]` as turbulent aerated water crosses the lens. */
  readonly contrastDip: number;
  /** Radial bloom / forward-scatter burst intensity in `[0, 1.5]`. */
  readonly radialBloomGlow: number;
  /** Radial RGB chromatic dispersion offset in UV units. */
  readonly chromaticSplit: number;
  /** Overall separating bubble burst weight in `[0, 1]`. */
  readonly bubbleBurstIntensity: number;
  /** Separating lens bubbles rising and parting from the center of the viewport. */
  readonly bubbles: readonly DiveEntryBubble[];
}

export interface DiveEntryShockOptions {
  /** Total shock decay duration in seconds (default `1.35`). */
  readonly durationSeconds?: number;
  /** Number of separating entry bubbles tracked across the lens (default `24`). */
  readonly bubbleCount?: number;
  /** Deterministic PRNG seed for bubble trajectories (default `6409`). */
  readonly seed?: number;
}

interface BubbleSeed {
  readonly angle: number;
  readonly radialSpeed: number;
  readonly riseSpeed: number;
  readonly baseRadius: number;
  readonly phase: number;
}

/**
 * Stateful dive-entry lens shock controller: triggers on air -> submerged crossings
 * and emits synchronized contrast dip, radial scatter bloom, chromatic split, and
 * separating lens bubble trajectories.
 */
export class DiveEntryShockController {
  readonly durationSeconds: number;
  private readonly bubbleSeeds: readonly BubbleSeed[];
  private wasSubmerged = false;
  private elapsed = Number.POSITIVE_INFINITY;
  private intensity = 0;

  constructor(options: DiveEntryShockOptions = {}) {
    const duration = options.durationSeconds ?? 1.35;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new RangeError("DiveEntryShockController: durationSeconds must be finite and > 0");
    }
    const bubbleCount = options.bubbleCount ?? 24;
    if (!Number.isInteger(bubbleCount) || bubbleCount < 0 || bubbleCount > 256) {
      throw new RangeError("DiveEntryShockController: bubbleCount must be an integer in [0, 256]");
    }
    const seed = options.seed ?? 6409;
    if (!Number.isFinite(seed)) {
      throw new RangeError("DiveEntryShockController: seed must be finite");
    }
    this.durationSeconds = duration;
    const rand = mulberry32(seed | 0);
    const seeds: BubbleSeed[] = [];
    for (let i = 0; i < bubbleCount; i += 1) {
      seeds.push({
        angle: rand() * TAU,
        radialSpeed: 0.22 + rand() * 0.58,
        riseSpeed: 0.28 + rand() * 0.55,
        baseRadius: 0.008 + rand() * 0.022,
        phase: rand() * TAU
      });
    }
    this.bubbleSeeds = seeds;
  }

  /** Manually trigger a dive-entry shock impulse scaled by vertical entry speed (m/s). */
  trigger(entrySpeedMps = 3.2): void {
    if (!Number.isFinite(entrySpeedMps) || entrySpeedMps < 0) {
      throw new RangeError("DiveEntryShockController.trigger: entrySpeedMps must be finite and >= 0");
    }
    this.elapsed = 0;
    this.intensity = clamp(0.45 + entrySpeedMps * 0.18, 0.35, 1.5);
  }

  /** Reset shock timer and submersion memory. */
  reset(submerged = false): void {
    this.wasSubmerged = submerged;
    this.elapsed = Number.POSITIVE_INFINITY;
    this.intensity = 0;
  }

  /** Advance shock timer and detect air -> submerged entry transitions. */
  update(submerged: boolean, dtSeconds: number, verticalVelocityMps = -3.0): DiveEntryShockState {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
      throw new RangeError("DiveEntryShockController.update: dtSeconds must be finite and >= 0");
    }
    if (!Number.isFinite(verticalVelocityMps)) {
      throw new RangeError("DiveEntryShockController.update: verticalVelocityMps must be finite");
    }

    if (submerged && !this.wasSubmerged) {
      this.trigger(Math.max(1.2, Math.abs(verticalVelocityMps)));
    }
    this.wasSubmerged = submerged;

    if (this.elapsed < this.durationSeconds) {
      this.elapsed = Math.min(this.durationSeconds, this.elapsed + dtSeconds);
    }

    return this.currentState();
  }

  /** Evaluate the current dive-entry lens shock telemetry without advancing time. */
  currentState(): DiveEntryShockState {
    if (!Number.isFinite(this.elapsed) || this.elapsed >= this.durationSeconds || this.intensity <= 0) {
      return {
        active: false,
        progress: 1,
        contrastDip: 0,
        radialBloomGlow: 0,
        chromaticSplit: 0,
        bubbleBurstIntensity: 0,
        bubbles: []
      };
    }

    const p = clamp(this.elapsed / this.durationSeconds, 0, 1);
    const attack = smoothstep(0.0, 0.08, p);
    const contrastDip = clamp(0.38 * this.intensity * (1 - p) * (0.35 + 0.65 * attack) * Math.exp(-2.8 * p), 0, 0.55);
    const radialBloomGlow = clamp(0.95 * this.intensity * Math.exp(-3.4 * p) * (0.45 + 0.55 * attack), 0, 1.5);
    const chromaticSplit = clamp(0.012 * this.intensity * Math.exp(-4.2 * p), 0, 0.025);
    const bubbleBurstIntensity = clamp(this.intensity * (1 - smoothstep(0.25, 1.0, p)), 0, 1);

    const bubbles: DiveEntryBubble[] = this.bubbleSeeds.map((b) => {
      const radial = (0.04 + b.radialSpeed * p * (1.25 - 0.35 * p)) * Math.min(1.25, this.intensity);
      const wobble = 0.018 * Math.sin(p * 14 + b.phase);
      const uvX = 0.5 + Math.cos(b.angle) * radial + wobble;
      const uvY = 0.42 + Math.sin(b.angle) * radial * 0.72 + b.riseSpeed * p * p;
      const fade = (1 - smoothstep(0.35, 1.0, p)) * smoothstep(0.0, 0.06, p);
      return {
        uvX,
        uvY,
        radius: b.baseRadius * (1 + 0.35 * p),
        alpha: clamp(fade * bubbleBurstIntensity, 0, 1),
        velocityY: b.riseSpeed * (0.4 + 1.6 * p)
      };
    });

    return {
      active: true,
      progress: p,
      contrastDip,
      radialBloomGlow,
      chromaticSplit,
      bubbleBurstIntensity,
      bubbles
    };
  }
}

/* ========================================================================= */
/* 5. Chromatic Differential-Area Caustics & GPU-Gems Ch. 2 Sunbeams         */
/* ========================================================================= */

/**
 * Evaluate analytical chromatic differential-area seabed caustics at submerged world
 * point `(x, y, z)` below `waterHeight` by projecting through RGB-dispersed refractive
 * indices `[1.331, 1.333, 1.338]` and computing local wave-convergence Jacobians.
 */
export function evaluateChromaticCaustics(
  worldPos: readonly [number, number, number],
  waterHeight: number,
  sunDirection: readonly [number, number, number],
  timeSeconds: number,
  dispersion = 1.0,
  scale = 2.4
): readonly [number, number, number] {
  assertFiniteVec3(worldPos, "evaluateChromaticCaustics(worldPos)");
  if (!Number.isFinite(waterHeight) || !Number.isFinite(timeSeconds)) {
    throw new RangeError("evaluateChromaticCaustics: waterHeight and timeSeconds must be finite");
  }
  if (!Number.isFinite(dispersion) || dispersion < 0) {
    throw new RangeError("evaluateChromaticCaustics: dispersion must be finite and >= 0");
  }
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new RangeError("evaluateChromaticCaustics: scale must be finite and > 0");
  }
  const sun = normalize3(sunDirection, "evaluateChromaticCaustics(sunDirection)");
  const depth = waterHeight - worldPos[1];
  if (depth <= 0 || sun[1] <= 0.02) {
    return [0, 0, 0];
  }

  const invScale = 1 / scale;
  const depthFade = Math.exp(-depth * 0.14) * smoothstep(0.0, 0.25, depth);
  const out: [number, number, number] = [0, 0, 0];

  for (let ch = 0; ch < 3; ch += 1) {
    const ior = WATER_IOR + (WATER_CHROMA_IOR[ch]! - WATER_IOR) * dispersion;
    const sinAir = Math.sqrt(Math.max(0, 1 - sun[1] * sun[1]));
    const sinWater = sinAir / ior;
    const cosWater = Math.sqrt(Math.max(0.05, 1 - sinWater * sinWater));
    const proj = depth / cosWater;
    const sx = (worldPos[0] + (sun[0] / ior) * proj) * invScale;
    const sz = (worldPos[2] + (sun[2] / ior) * proj) * invScale;

    // Two-octave wave curvature Laplacian approximates differential area convergence 1 / |det(J)|.
    const p1 = sx * 2.1 + sz * 1.45 + timeSeconds * 1.35;
    const p2 = sx * -1.7 + sz * 2.35 - timeSeconds * 1.12;
    const p3 = (sx + sz) * 3.4 - timeSeconds * 1.85;
    const p4 = (sx - sz) * 2.9 + timeSeconds * 1.62;
    const curv =
      0.34 * Math.cos(p1) +
      0.31 * Math.cos(p2) +
      0.21 * Math.cos(p3) +
      0.14 * Math.cos(p4);
    const focus = 1 / Math.max(0.28, 1.0 - 0.62 * curv);
    const caustic = Math.max(0, focus - 0.72) ** 1.65;
    out[ch] = caustic * depthFade * sun[1];
  }

  return out;
}

/**
 * Evaluate GPU-Gems Ch. 2 view-ray projected volumetric underwater sunbeams & caustics
 * integrated along a ray segment from `rayOrigin` along `rayDir` over `maxDistanceMeters`.
 */
export function evaluateVolumetricSunbeamCaustics(
  rayOrigin: readonly [number, number, number],
  rayDir: readonly [number, number, number],
  maxDistanceMeters: number,
  waterHeight: number,
  sunDirection: readonly [number, number, number],
  timeSeconds: number,
  options: {
    readonly steps?: number;
    readonly absorption?: readonly [number, number, number];
    readonly godRayStrength?: number;
    readonly dispersion?: number;
    readonly volumetricPlaneDepth?: number;
  } = {}
): readonly [number, number, number] {
  assertFiniteVec3(rayOrigin, "evaluateVolumetricSunbeamCaustics(rayOrigin)");
  const dir = normalize3(rayDir, "evaluateVolumetricSunbeamCaustics(rayDir)");
  const sun = normalize3(sunDirection, "evaluateVolumetricSunbeamCaustics(sunDirection)");
  if (!Number.isFinite(maxDistanceMeters) || maxDistanceMeters < 0) {
    throw new RangeError("evaluateVolumetricSunbeamCaustics: maxDistanceMeters must be finite and >= 0");
  }
  const steps = options.steps ?? 16;
  if (!Number.isInteger(steps) || steps < 1 || steps > 128) {
    throw new RangeError("evaluateVolumetricSunbeamCaustics: steps must be an integer in [1, 128]");
  }
  const absorption = options.absorption ?? DEFAULT_UNDERWATER_ABSORPTION;
  const godRayStrength = options.godRayStrength ?? 1.0;
  const dispersion = options.dispersion ?? 0.85;
  const planeDepth = options.volumetricPlaneDepth ?? 24.0;
  if (!Number.isFinite(godRayStrength) || godRayStrength < 0) {
    throw new RangeError("evaluateVolumetricSunbeamCaustics: godRayStrength must be finite and >= 0");
  }
  if (!Number.isFinite(planeDepth) || planeDepth <= 0) {
    throw new RangeError("evaluateVolumetricSunbeamCaustics: volumetricPlaneDepth must be finite and > 0");
  }

  const dist = Math.min(maxDistanceMeters, planeDepth);
  if (dist <= 1e-4 || godRayStrength <= 0 || sun[1] <= 0.02) {
    return [0, 0, 0];
  }

  // Forward-peaked Henyey-Greenstein phase for underwater Tyndall sunbeam shafts.
  const cosTheta = clamp(dir[0] * sun[0] + dir[1] * sun[1] + dir[2] * sun[2], -1, 1);
  const g = 0.65;
  const phase = (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * cosTheta) ** 1.5);
  const dt = dist / steps;
  let accR = 0;
  let accG = 0;
  let accB = 0;

  for (let i = 0; i < steps; i += 1) {
    const s = (i + 0.5) * dt;
    const px = rayOrigin[0] + dir[0] * s;
    const py = rayOrigin[1] + dir[1] * s;
    const pz = rayOrigin[2] + dir[2] * s;
    if (py >= waterHeight) continue;
    const depth = waterHeight - py;
    const sunPath = depth / Math.max(sun[1], 0.15);
    const atten = evaluateBeerLambertTransmittance(s + sunPath, absorption, 0.05, 1.0);
    const c = evaluateChromaticCaustics([px, py, pz], waterHeight, sun, timeSeconds, dispersion, 3.2);
    const w = dt * godRayStrength * (0.35 + 1.45 * phase);
    accR += c[0] * atten[0] * w;
    accG += c[1] * atten[1] * w;
    accB += c[2] * atten[2] * w;
  }

  return [accR, accG, accB];
}

/* ========================================================================= */
/* 6. Underwater Biome Procedural Populator & Integrator                     */
/* ========================================================================= */

export interface UnderwaterKelpStrand {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly height: number;
  readonly segments: number;
  readonly frondWidth: number;
  readonly stiffness: number;
  phase: number;
}

export interface UnderwaterBubbleParticle {
  x: number;
  y: number;
  z: number;
  readonly originX: number;
  readonly originY: number;
  readonly originZ: number;
  readonly radius: number;
  readonly riseSpeed: number;
  readonly wobbleFreq: number;
  phase: number;
}

export interface UnderwaterPlanktonParticle {
  x: number;
  y: number;
  z: number;
  readonly size: number;
  readonly driftX: number;
  readonly driftY: number;
  readonly driftZ: number;
  readonly luminance: number;
}

export interface UnderwaterMantaAgent {
  x: number;
  y: number;
  z: number;
  heading: number;
  wingPhase: number;
  readonly orbitCenterX: number;
  readonly orbitCenterZ: number;
  readonly orbitRadius: number;
  readonly cruiseAltitude: number;
  readonly wingSpan: number;
  readonly wingFlapFreq: number;
  readonly speed: number;
}

export interface UnderwaterFishBoid {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  readonly scale: number;
  readonly speciesIndex: number;
  swimPhase: number;
}

export interface UnderwaterBiomeBounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface UnderwaterBiomeOptions {
  readonly kelpCount?: number;
  readonly bubbleCount?: number;
  readonly planktonCount?: number;
  readonly mantaCount?: number;
  readonly fishBoidCount?: number;
  readonly waterHeight?: number;
  readonly bounds?: UnderwaterBiomeBounds;
  readonly seed?: number;
}

export interface UnderwaterBiomeState {
  readonly waterHeight: number;
  readonly bounds: UnderwaterBiomeBounds;
  readonly kelp: UnderwaterKelpStrand[];
  readonly bubbles: UnderwaterBubbleParticle[];
  readonly plankton: UnderwaterPlanktonParticle[];
  readonly mantaRays: UnderwaterMantaAgent[];
  readonly fishSchool: UnderwaterFishBoid[];
}

function assertCount(value: number, max: number, label: string): number {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${label}: must be an integer in [0, ${max}]`);
  }
  return value;
}

/**
 * Deterministically populate an underwater biome with swaying kelp canopies,
 * rising bubbles, marine-snow plankton, gliding manta rays, and schooling fish boids.
 */
export function generateUnderwaterBiome(options: UnderwaterBiomeOptions = {}): UnderwaterBiomeState {
  const kelpCount = assertCount(options.kelpCount ?? 64, 8192, "generateUnderwaterBiome(kelpCount)");
  const bubbleCount = assertCount(options.bubbleCount ?? 96, 8192, "generateUnderwaterBiome(bubbleCount)");
  const planktonCount = assertCount(options.planktonCount ?? 180, 16384, "generateUnderwaterBiome(planktonCount)");
  const mantaCount = assertCount(options.mantaCount ?? 4, 256, "generateUnderwaterBiome(mantaCount)");
  const fishBoidCount = assertCount(options.fishBoidCount ?? 48, 4096, "generateUnderwaterBiome(fishBoidCount)");
  const waterHeight = options.waterHeight ?? 0;
  if (!Number.isFinite(waterHeight)) {
    throw new RangeError("generateUnderwaterBiome: waterHeight must be finite");
  }
  const bounds: UnderwaterBiomeBounds = options.bounds ?? {
    min: [-28, waterHeight - 16, -28],
    max: [28, waterHeight - 0.5, 28]
  };
  assertFiniteVec3(bounds.min, "generateUnderwaterBiome(bounds.min)");
  assertFiniteVec3(bounds.max, "generateUnderwaterBiome(bounds.max)");
  if (bounds.min[0] >= bounds.max[0] || bounds.min[1] >= bounds.max[1] || bounds.min[2] >= bounds.max[2]) {
    throw new RangeError("generateUnderwaterBiome: bounds.min must be strictly less than bounds.max on all axes");
  }

  const rand = mulberry32((options.seed ?? 90421) | 0);
  const spanX = bounds.max[0] - bounds.min[0];
  const spanY = bounds.max[1] - bounds.min[1];
  const spanZ = bounds.max[2] - bounds.min[2];
  const seabedY = bounds.min[1];

  const kelp: UnderwaterKelpStrand[] = [];
  for (let i = 0; i < kelpCount; i += 1) {
    const height = clamp(2.2 + rand() * (spanY * 0.68), 1.0, Math.max(1.0, spanY - 0.4));
    kelp.push({
      x: bounds.min[0] + rand() * spanX,
      y: seabedY,
      z: bounds.min[2] + rand() * spanZ,
      height,
      segments: 6 + Math.floor(rand() * 7),
      frondWidth: 0.22 + rand() * 0.28,
      stiffness: 0.45 + rand() * 0.55,
      phase: rand() * TAU
    });
  }

  const bubbles: UnderwaterBubbleParticle[] = [];
  for (let i = 0; i < bubbleCount; i += 1) {
    const ox = bounds.min[0] + rand() * spanX;
    const oz = bounds.min[2] + rand() * spanZ;
    const oy = seabedY + rand() * 1.2;
    bubbles.push({
      x: ox,
      y: oy + rand() * Math.max(0.5, waterHeight - oy),
      z: oz,
      originX: ox,
      originY: oy,
      originZ: oz,
      radius: 0.015 + rand() * 0.055,
      riseSpeed: 0.45 + rand() * 0.95,
      wobbleFreq: 1.5 + rand() * 3.0,
      phase: rand() * TAU
    });
  }

  const plankton: UnderwaterPlanktonParticle[] = [];
  for (let i = 0; i < planktonCount; i += 1) {
    plankton.push({
      x: bounds.min[0] + rand() * spanX,
      y: bounds.min[1] + rand() * spanY,
      z: bounds.min[2] + rand() * spanZ,
      size: 0.012 + rand() * 0.032,
      driftX: (rand() - 0.5) * 0.16,
      driftY: -0.02 - rand() * 0.06,
      driftZ: (rand() - 0.5) * 0.16,
      luminance: 0.35 + rand() * 0.65
    });
  }

  const mantaRays: UnderwaterMantaAgent[] = [];
  for (let i = 0; i < mantaCount; i += 1) {
    const cx = bounds.min[0] + spanX * (0.25 + 0.5 * rand());
    const cz = bounds.min[2] + spanZ * (0.25 + 0.5 * rand());
    const radius = Math.min(spanX, spanZ) * (0.16 + 0.22 * rand());
    const alt = bounds.min[1] + spanY * (0.45 + 0.4 * rand());
    const heading = rand() * TAU;
    mantaRays.push({
      x: cx + Math.cos(heading) * radius,
      y: alt,
      z: cz + Math.sin(heading) * radius,
      heading,
      wingPhase: rand() * TAU,
      orbitCenterX: cx,
      orbitCenterZ: cz,
      orbitRadius: Math.max(2.0, radius),
      cruiseAltitude: alt,
      wingSpan: 2.2 + rand() * 1.6,
      wingFlapFreq: 0.55 + rand() * 0.35,
      speed: 1.4 + rand() * 1.1
    });
  }

  const fishSchool: UnderwaterFishBoid[] = [];
  const schoolCenterX = bounds.min[0] + spanX * 0.5;
  const schoolCenterY = bounds.min[1] + spanY * 0.55;
  const schoolCenterZ = bounds.min[2] + spanZ * 0.5;
  for (let i = 0; i < fishBoidCount; i += 1) {
    const angle = rand() * TAU;
    const speed = 1.6 + rand() * 1.2;
    fishSchool.push({
      x: schoolCenterX + (rand() - 0.5) * Math.min(12, spanX * 0.4),
      y: schoolCenterY + (rand() - 0.5) * Math.min(4, spanY * 0.4),
      z: schoolCenterZ + (rand() - 0.5) * Math.min(12, spanZ * 0.4),
      vx: Math.cos(angle) * speed,
      vy: (rand() - 0.5) * 0.25,
      vz: Math.sin(angle) * speed,
      scale: 0.16 + rand() * 0.18,
      speciesIndex: Math.floor(rand() * 3),
      swimPhase: rand() * TAU
    });
  }

  return {
    waterHeight,
    bounds,
    kelp,
    bubbles,
    plankton,
    mantaRays,
    fishSchool
  };
}

/**
 * Advance all dynamic underwater biome entities (kelp sway phase, rising bubbles,
 * drifting marine-snow plankton, gliding manta orbits, and schooling fish boids).
 */
export function stepUnderwaterBiome(
  state: UnderwaterBiomeState,
  dtSeconds: number,
  timeSeconds: number
): void {
  if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
    throw new RangeError("stepUnderwaterBiome: dtSeconds must be finite and >= 0");
  }
  if (!Number.isFinite(timeSeconds)) {
    throw new RangeError("stepUnderwaterBiome: timeSeconds must be finite");
  }
  if (dtSeconds === 0) return;

  const { min, max } = state.bounds;
  const spanX = max[0] - min[0];
  const spanY = max[1] - min[1];
  const spanZ = max[2] - min[2];

  // 1. Kelp sway phase progression
  for (const strand of state.kelp) {
    strand.phase = (strand.phase + dtSeconds * (0.9 + 0.5 / strand.stiffness)) % TAU;
  }

  // 2. Rising bubbles wrapping back to seabed vents upon breaching water surface
  for (const b of state.bubbles) {
    b.y += b.riseSpeed * dtSeconds;
    b.phase += b.wobbleFreq * dtSeconds;
    b.x = b.originX + Math.sin(b.phase) * 0.18;
    b.z = b.originZ + Math.cos(b.phase * 0.85) * 0.18;
    if (!isUnderwaterPoint([b.x, b.y, b.z], () => state.waterHeight, timeSeconds)) {
      b.y = b.originY;
    }
  }

  // 3. Marine-snow plankton toroidal drift
  for (const p of state.plankton) {
    p.x += (p.driftX + 0.04 * Math.sin(timeSeconds * 0.7 + p.y)) * dtSeconds;
    p.y += p.driftY * dtSeconds;
    p.z += (p.driftZ + 0.04 * Math.cos(timeSeconds * 0.6 + p.x)) * dtSeconds;
    if (p.x < min[0]) p.x += spanX;
    if (p.x > max[0]) p.x -= spanX;
    if (p.y < min[1]) p.y += spanY;
    if (p.y > max[1]) p.y -= spanY;
    if (p.z < min[2]) p.z += spanZ;
    if (p.z > max[2]) p.z -= spanZ;
  }

  // 4. Gliding manta rays along gentle elliptical orbits
  for (const m of state.mantaRays) {
    const angularSpeed = m.speed / Math.max(1, m.orbitRadius);
    m.heading = (m.heading + angularSpeed * dtSeconds) % TAU;
    m.wingPhase = (m.wingPhase + m.wingFlapFreq * TAU * dtSeconds) % TAU;
    m.x = m.orbitCenterX + Math.cos(m.heading) * m.orbitRadius;
    m.z = m.orbitCenterZ + Math.sin(m.heading) * m.orbitRadius;
    m.y = clamp(m.cruiseAltitude + Math.sin(m.wingPhase) * 0.45, min[1] + 0.6, max[1] - 0.5);
  }

  // 5. Schooling fish boids (separation, alignment, cohesion + soft bounds steering)
  const fish = state.fishSchool;
  const count = fish.length;
  if (count === 0) return;

  const neighborRadius2 = 4.2 * 4.2;
  const sepRadius2 = 1.15 * 1.15;
  const maxSpeed = 3.2;
  const minSpeed = 1.1;

  for (let i = 0; i < count; i += 1) {
    const f = fish[i]!;
    let sepX = 0, sepY = 0, sepZ = 0;
    let aliX = 0, aliY = 0, aliZ = 0;
    let cohX = 0, cohY = 0, cohZ = 0;
    let neighbors = 0;

    for (let j = 0; j < count; j += 1) {
      if (i === j) continue;
      const o = fish[j]!;
      const dx = o.x - f.x;
      const dy = o.y - f.y;
      const dz = o.z - f.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > neighborRadius2 || d2 <= 1e-8) continue;
      neighbors += 1;
      aliX += o.vx;
      aliY += o.vy;
      aliZ += o.vz;
      cohX += o.x;
      cohY += o.y;
      cohZ += o.z;
      if (d2 < sepRadius2) {
        const inv = 1 / Math.sqrt(d2);
        sepX -= dx * inv;
        sepY -= dy * inv;
        sepZ -= dz * inv;
      }
    }

    let ax = sepX * 1.8;
    let ay = sepY * 1.8;
    let az = sepZ * 1.8;
    if (neighbors > 0) {
      const invN = 1 / neighbors;
      ax += (aliX * invN - f.vx) * 0.65 + (cohX * invN - f.x) * 0.35;
      ay += (aliY * invN - f.vy) * 0.65 + (cohY * invN - f.y) * 0.35;
      az += (aliZ * invN - f.vz) * 0.65 + (cohZ * invN - f.z) * 0.35;
    }

    // Soft containment inside underwater volume
    const margin = 2.0;
    if (f.x < min[0] + margin) ax += 3.5;
    if (f.x > max[0] - margin) ax -= 3.5;
    if (f.y < min[1] + 0.8) ay += 3.5;
    if (f.y > max[1] - 0.8) ay -= 3.5;
    if (f.z < min[2] + margin) az += 3.5;
    if (f.z > max[2] - margin) az -= 3.5;

    f.vx += ax * dtSeconds;
    f.vy += ay * dtSeconds;
    f.vz += az * dtSeconds;

    const spd = Math.hypot(f.vx, f.vy, f.vz) || 1;
    const targetSpd = clamp(spd, minSpeed, maxSpeed);
    const scale = targetSpd / spd;
    f.vx *= scale;
    f.vy *= scale;
    f.vz *= scale;

    f.x = clamp(f.x + f.vx * dtSeconds, min[0], max[0]);
    f.y = clamp(f.y + f.vy * dtSeconds, min[1], max[1]);
    f.z = clamp(f.z + f.vz * dtSeconds, min[2], max[2]);
    f.swimPhase = (f.swimPhase + dtSeconds * (4.0 + targetSpd * 2.4)) % TAU;
  }
}

/* ========================================================================= */
/* 7. Dual GLSL ES 3.00 + WGSL Underwater Post-Pass Shaders                  */
/* ========================================================================= */

const UNDERWATER_POST_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_sceneColor", kind: "texture2d" },
  { name: "u_sceneDepth", kind: "texture2d" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_cameraForward", kind: "vec3" },
  { name: "u_cameraRight", kind: "vec3" },
  { name: "u_cameraUp", kind: "vec3" },
  { name: "u_cameraProjParams", kind: "vec4" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyZenithColor", kind: "vec3" },
  { name: "u_skyHorizonColor", kind: "vec3" },
  { name: "u_absorption", kind: "vec3" },
  { name: "u_scatterColor", kind: "vec3" },
  { name: "u_waterlineParams", kind: "vec4" },
  { name: "u_underwaterFlags", kind: "vec4" },
  { name: "u_causticParams", kind: "vec4" },
  { name: "u_diveShock", kind: "vec4" },
  { name: "u_time", kind: "float" }
];

const UNDERWATER_POST_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.underwater.post — Beer-Lambert, Snell's window, volumetric sunbeams, split lens & dive shock.
in vec3 a_position;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_position.xy, 0.0, 1.0);
}
`;

const UNDERWATER_POST_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.underwater.post — Beer-Lambert, Snell's window, volumetric sunbeams, split lens & dive shock.
in vec2 v_uv;
out vec4 o_color;

uniform highp sampler2D u_sceneColor;
uniform highp sampler2D u_sceneDepth;
uniform vec3 u_cameraPosition;
uniform vec3 u_cameraForward;
uniform vec3 u_cameraRight;
uniform vec3 u_cameraUp;
uniform vec4 u_cameraProjParams;  // [tanHalfFovX, tanHalfFovY, near, far]
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyZenithColor;
uniform vec3 u_skyHorizonColor;
uniform vec3 u_absorption;
uniform vec3 u_scatterColor;
uniform vec4 u_waterlineParams;   // [waterHeight, submersionFraction, waterlineScreenY, meniscusWidth]
uniform vec4 u_underwaterFlags;   // [snellsWindowEnabled, splitLensEnabled, godRayStrength, causticStrength]
uniform vec4 u_causticParams;     // [dispersion, volumetricPlaneDepth, turbidity, clarity]
uniform vec4 u_diveShock;         // [contrastDip, radialBloomGlow, chromaticSplit, bubbleBurstIntensity]
uniform float u_time;

vec3 a3dUnderwaterWaveNormal(vec2 xz, float t) {
  float dx = 0.09 * cos(xz.x * 1.15 + xz.y * 0.65 + t * 1.8)
           - 0.06 * sin(xz.x * 2.4 - xz.y * 1.9 - t * 2.3);
  float dz = 0.08 * cos(xz.y * 1.3 - xz.x * 0.55 - t * 1.5)
           + 0.05 * sin(xz.x * 2.1 + xz.y * 2.6 + t * 2.7);
  return normalize(vec3(-dx, 1.0, -dz));
}

float a3dCausticPattern(vec2 p, float t) {
  float a = cos(p.x * 2.1 + p.y * 1.45 + t * 1.35);
  float b = cos(-p.x * 1.7 + p.y * 2.35 - t * 1.12);
  float c = cos((p.x + p.y) * 3.4 - t * 1.85);
  float d = cos((p.x - p.y) * 2.9 + t * 1.62);
  float curv = 0.34 * a + 0.31 * b + 0.21 * c + 0.14 * d;
  float focus = 1.0 / max(0.28, 1.0 - 0.62 * curv);
  return pow(max(0.0, focus - 0.72), 1.65);
}

vec3 a3dChromaticCaustics(vec3 worldPos, float waterH, vec3 sunDir, float t, float dispersion) {
  float depth = waterH - worldPos.y;
  if (depth <= 0.0 || sunDir.y <= 0.02) return vec3(0.0);
  float fade = exp(-depth * 0.14) * smoothstep(0.0, 0.25, depth) * sunDir.y;
  vec3 iors = vec3(1.333) + vec3(-0.002, 0.0, 0.005) * dispersion;
  vec3 outC = vec3(0.0);
  float sinAir = sqrt(max(0.0, 1.0 - sunDir.y * sunDir.y));
  for (int ch = 0; ch < 3; ch++) {
    float ior = ch == 0 ? iors.x : (ch == 1 ? iors.y : iors.z);
    float sinW = sinAir / ior;
    float cosW = sqrt(max(0.05, 1.0 - sinW * sinW));
    vec2 s = (worldPos.xz + (sunDir.xz / ior) * (depth / cosW)) / 2.4;
    float val = a3dCausticPattern(s, t) * fade;
    if (ch == 0) outC.r = val;
    else if (ch == 1) outC.g = val;
    else outC.b = val;
  }
  return outC;
}

float a3dLinearizeDepth(float rawDepth, float nearP, float farP) {
  float z = rawDepth * 2.0 - 1.0;
  return (2.0 * nearP * farP) / max(1e-4, farP + nearP - z * (farP - nearP));
}

void main() {
  float waterH = u_waterlineParams.x;
  float submersion = clamp(u_waterlineParams.y, 0.0, 1.0);
  float lineY = u_waterlineParams.z;
  float meniscusWidth = max(u_waterlineParams.w, 0.004);
  bool splitEnabled = u_underwaterFlags.y > 0.5 && submersion > 0.01 && submersion < 0.99;

  float centeredU = v_uv.x - 0.5;
  float meniscusRipple = splitEnabled
    ? (0.0045 * sin(centeredU * 14.0 + u_time * 2.8) + 0.0022 * cos(centeredU * 27.0 - u_time * 4.1))
    : 0.0;
  float distToLine = v_uv.y - (lineY + meniscusRipple);
  float halfBand = meniscusWidth * 0.5;
  float submergedMask = splitEnabled
    ? (1.0 - smoothstep(-halfBand, halfBand, distToLine))
    : step(0.5, submersion);
  float meniscusBand = splitEnabled
    ? exp(-pow(distToLine / max(halfBand, 1e-4), 2.0) * 1.45)
    : 0.0;

  vec2 uv = v_uv;
  if (splitEnabled) {
    uv.y = clamp(uv.y - sign(distToLine) * meniscusBand * meniscusWidth * 0.65, 0.0, 1.0);
  }

  // Dive-entry chromatic split + subtle underwater wave refraction
  vec2 radial = uv - vec2(0.5);
  float radialDist = length(radial);
  vec2 waveOff = vec2(sin(uv.y * 36.0 + u_time * 1.8), cos(uv.x * 32.0 - u_time * 1.5)) * 0.0028 * submergedMask;
  float chroma = u_diveShock.z * radialDist * submergedMask;
  vec2 rUv = clamp(uv + waveOff + radial * chroma, vec2(0.0), vec2(1.0));
  vec2 gUv = clamp(uv + waveOff, vec2(0.0), vec2(1.0));
  vec2 bUv = clamp(uv + waveOff - radial * chroma, vec2(0.0), vec2(1.0));
  vec3 sceneCol = vec3(
    textureLod(u_sceneColor, rUv, 0.0).r,
    textureLod(u_sceneColor, gUv, 0.0).g,
    textureLod(u_sceneColor, bUv, 0.0).b
  );
  float rawDepth = textureLod(u_sceneDepth, gUv, 0.0).r;
  float linearDepth = a3dLinearizeDepth(rawDepth, u_cameraProjParams.z, u_cameraProjParams.w);

  // Reconstruct world-space view ray
  vec2 ndc = uv * 2.0 - vec2(1.0);
  vec3 rayDir = normalize(
    u_cameraForward
    + u_cameraRight * (ndc.x * u_cameraProjParams.x)
    + u_cameraUp * (ndc.y * u_cameraProjParams.y)
  );
  vec3 worldPos = u_cameraPosition + rayDir * linearDepth;
  vec3 sunDir = normalize(u_sunDirection);

  float turbidity = clamp(u_causticParams.z, 0.0, 1.0);
  float clarity = max(u_causticParams.w, 0.15);
  vec3 effAbs = (max(u_absorption, vec3(0.0)) + vec3(0.45, 0.85, 1.10) * turbidity) / clarity;
  vec3 transmittance = exp(-effAbs * min(linearDepth, 400.0));

  // Chromatic differential-area seabed caustics
  vec3 seabedCaustics = a3dChromaticCaustics(worldPos, waterH, sunDir, u_time, u_causticParams.x);
  vec3 underwaterCol = sceneCol + seabedCaustics * u_sunColor * u_underwaterFlags.w * 0.85;

  // Beer-Lambert RGB depth absorption toward deep underwater in-scatter
  vec3 deepScatter = u_scatterColor * (0.28 + 0.72 * max(sunDir.y, 0.05));
  underwaterCol = underwaterCol * transmittance + deepScatter * (vec3(1.0) - transmittance);

  // Wave-broken Snell's window (~48.6° half-angle / ~97.2° critical TIR cone)
  if (u_underwaterFlags.x > 0.5 && rayDir.y > 0.01 && u_cameraPosition.y < waterH) {
    float tSurf = (waterH - u_cameraPosition.y) / max(rayDir.y, 0.01);
    if (tSurf > 0.0 && tSurf < linearDepth) {
      vec3 hitPos = u_cameraPosition + rayDir * tSurf;
      vec3 wNorm = a3dUnderwaterWaveNormal(hitPos.xz, u_time);
      float cosI = clamp(dot(rayDir, wNorm), 0.0, 1.0);
      float sinT2 = (1.333 * 1.333) * max(0.0, 1.0 - cosI * cosI);
      vec3 surfTrans = exp(-effAbs * min(tSurf, 400.0));
      if (sinT2 < 1.0) {
        float cosT = sqrt(max(0.0, 1.0 - sinT2));
        float rs = (1.333 * cosI - cosT) / max(1e-4, 1.333 * cosI + cosT);
        float rp = (1.333 * cosT - cosI) / max(1e-4, 1.333 * cosT + cosI);
        float fresnel = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
        vec3 skyGrad = mix(u_skyHorizonColor, u_skyZenithColor, clamp(cosT, 0.0, 1.0));
        float sunDisc = pow(max(dot(rayDir, sunDir), 0.0), 48.0);
        vec3 snellSky = (skyGrad + u_sunColor * sunDisc * 1.8) * (1.0 - fresnel);
        vec3 tirMirror = deepScatter * 1.15 * fresnel;
        underwaterCol = mix(deepScatter, snellSky + tirMirror, surfTrans);
      } else {
        // Total internal reflection outside the 48.6° critical half-angle cone
        underwaterCol = mix(underwaterCol, deepScatter * 0.88, surfTrans * 0.72);
      }
    }
  }

  // GPU-Gems Ch. 2 view-ray projected volumetric underwater sunbeams & caustics
  float godRayStrength = max(u_underwaterFlags.z, 0.0);
  if (godRayStrength > 0.001 && sunDir.y > 0.02) {
    float marchDist = min(linearDepth, max(u_causticParams.y, 4.0));
    float dt = marchDist / 12.0;
    float cosTheta = clamp(dot(rayDir, sunDir), -1.0, 1.0);
    float g = 0.65;
    float phase = (1.0 - g * g) / (12.56637 * pow(max(0.05, 1.0 + g * g - 2.0 * g * cosTheta), 1.5));
    vec3 shafts = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float s = (float(i) + 0.5) * dt;
      vec3 sp = u_cameraPosition + rayDir * s;
      if (sp.y < waterH) {
        float d = waterH - sp.y;
        vec3 att = exp(-effAbs * (s + d / max(sunDir.y, 0.15)));
        vec2 cUv = (sp.xz + sunDir.xz * (d / max(sunDir.y, 0.15))) / 3.2;
        float beam = a3dCausticPattern(cUv, u_time);
        shafts += att * beam * dt;
      }
    }
    underwaterCol += shafts * u_sunColor * godRayStrength * (0.35 + 1.45 * phase);
  }

  // Dive-entry lens shock: contrast dip, radial bloom glow & separating bubble burst ring
  float contrastDip = clamp(u_diveShock.x, 0.0, 0.55);
  float radialBloom = max(u_diveShock.y, 0.0);
  float bubbleBurst = clamp(u_diveShock.w, 0.0, 1.0);
  if (contrastDip > 0.001 || radialBloom > 0.001 || bubbleBurst > 0.001) {
    vec3 luma = vec3(dot(underwaterCol, vec3(0.2126, 0.7152, 0.0722)));
    underwaterCol = mix(underwaterCol, luma * 0.78 + deepScatter * 0.22, contrastDip);
    float bloomMask = exp(-radialDist * 2.6) * radialBloom;
    underwaterCol += (u_sunColor * 0.35 + u_scatterColor * 0.65) * bloomMask * 0.45;
    float bubbleRing = smoothstep(0.18, 0.46, radialDist) * (1.0 - smoothstep(0.46, 0.74, radialDist));
    float sparkle = pow(0.5 + 0.5 * sin(uv.x * 90.0 + u_time * 9.0) * cos(uv.y * 84.0 - u_time * 11.0), 4.0);
    underwaterCol += vec3(0.82, 0.95, 1.0) * bubbleRing * sparkle * bubbleBurst * 0.65;
  }

  vec3 finalCol = mix(sceneCol, underwaterCol, submergedMask);
  // Half-submerged meniscus refracting edge highlight
  finalCol = mix(finalCol, mix(u_skyHorizonColor, vec3(0.88, 0.98, 1.0), 0.55), meniscusBand * 0.55);
  o_color = vec4(finalCol, 1.0);
}
`;

const UNDERWATER_POST_VARYINGS_WGSL = /* wgsl */ `
struct UnderwaterPostVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};`;

const UNDERWATER_POST_VERT_WGSL = /* wgsl */ `
// aura64.underwater.post — WGSL twin.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${UNDERWATER_POST_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_uv: vec2<f32>
) -> UnderwaterPostVarying {
  var out: UnderwaterPostVarying;
  let clip = vec4<f32>(a_position.xy, 0.0, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  out.uv = a_uv;
  return out;
}
`;

const UNDERWATER_POST_FRAG_WGSL = /* wgsl */ `
// aura64.underwater.post — WGSL twin.
/* @aura3d-bindings */
${UNDERWATER_POST_VARYINGS_WGSL}

fn a3dUnderwaterWaveNormal(xz: vec2<f32>, t: f32) -> vec3<f32> {
  let dx = 0.09 * cos(xz.x * 1.15 + xz.y * 0.65 + t * 1.8)
         - 0.06 * sin(xz.x * 2.4 - xz.y * 1.9 - t * 2.3);
  let dz = 0.08 * cos(xz.y * 1.3 - xz.x * 0.55 - t * 1.5)
         + 0.05 * sin(xz.x * 2.1 + xz.y * 2.6 + t * 2.7);
  return normalize(vec3<f32>(-dx, 1.0, -dz));
}

fn a3dCausticPattern(p: vec2<f32>, t: f32) -> f32 {
  let a = cos(p.x * 2.1 + p.y * 1.45 + t * 1.35);
  let b = cos(-p.x * 1.7 + p.y * 2.35 - t * 1.12);
  let c = cos((p.x + p.y) * 3.4 - t * 1.85);
  let d = cos((p.x - p.y) * 2.9 + t * 1.62);
  let curv = 0.34 * a + 0.31 * b + 0.21 * c + 0.14 * d;
  let focus = 1.0 / max(0.28, 1.0 - 0.62 * curv);
  return pow(max(0.0, focus - 0.72), 1.65);
}

fn a3dChromaticCaustics(worldPos: vec3<f32>, waterH: f32, sunDir: vec3<f32>, t: f32, dispersion: f32) -> vec3<f32> {
  let depth = waterH - worldPos.y;
  if (depth <= 0.0 || sunDir.y <= 0.02) {
    return vec3<f32>(0.0);
  }
  let fade = exp(-depth * 0.14) * smoothstep(0.0, 0.25, depth) * sunDir.y;
  let iors = vec3<f32>(1.333) + vec3<f32>(-0.002, 0.0, 0.005) * dispersion;
  let sinAir = sqrt(max(0.0, 1.0 - sunDir.y * sunDir.y));

  let sinR = sinAir / iors.x;
  let cosR = sqrt(max(0.05, 1.0 - sinR * sinR));
  let cR = a3dCausticPattern((worldPos.xz + (sunDir.xz / iors.x) * (depth / cosR)) / 2.4, t) * fade;

  let sinG = sinAir / iors.y;
  let cosG = sqrt(max(0.05, 1.0 - sinG * sinG));
  let cG = a3dCausticPattern((worldPos.xz + (sunDir.xz / iors.y) * (depth / cosG)) / 2.4, t) * fade;

  let sinB = sinAir / iors.z;
  let cosB = sqrt(max(0.05, 1.0 - sinB * sinB));
  let cB = a3dCausticPattern((worldPos.xz + (sunDir.xz / iors.z) * (depth / cosB)) / 2.4, t) * fade;

  return vec3<f32>(cR, cG, cB);
}

fn a3dLinearizeDepth(rawDepth: f32, nearP: f32, farP: f32) -> f32 {
  let z = rawDepth * 2.0 - 1.0;
  return (2.0 * nearP * farP) / max(1e-4, farP + nearP - z * (farP - nearP));
}

@fragment fn fs_main(vIn: UnderwaterPostVarying) -> @location(0) vec4<f32> {
  let waterH = aura.u_waterlineParams.x;
  let submersion = clamp(aura.u_waterlineParams.y, 0.0, 1.0);
  let lineY = aura.u_waterlineParams.z;
  let meniscusWidth = max(aura.u_waterlineParams.w, 0.004);
  let splitEnabled = aura.u_underwaterFlags.y > 0.5 && submersion > 0.01 && submersion < 0.99;

  let centeredU = vIn.uv.x - 0.5;
  let meniscusRipple = select(
    0.0,
    0.0045 * sin(centeredU * 14.0 + aura.u_time * 2.8) + 0.0022 * cos(centeredU * 27.0 - aura.u_time * 4.1),
    splitEnabled
  );
  let distToLine = vIn.uv.y - (lineY + meniscusRipple);
  let halfBand = meniscusWidth * 0.5;
  let submergedMask = select(
    step(0.5, submersion),
    1.0 - smoothstep(-halfBand, halfBand, distToLine),
    splitEnabled
  );
  let meniscusBand = select(
    0.0,
    exp(-pow(distToLine / max(halfBand, 1e-4), 2.0) * 1.45),
    splitEnabled
  );

  var uv = vIn.uv;
  if (splitEnabled) {
    uv.y = clamp(uv.y - sign(distToLine) * meniscusBand * meniscusWidth * 0.65, 0.0, 1.0);
  }

  let radial = uv - vec2<f32>(0.5);
  let radialDist = length(radial);
  let waveOff = vec2<f32>(sin(uv.y * 36.0 + aura.u_time * 1.8), cos(uv.x * 32.0 - aura.u_time * 1.5)) * 0.0028 * submergedMask;
  let chroma = aura.u_diveShock.z * radialDist * submergedMask;
  let rUv = clamp(uv + waveOff + radial * chroma, vec2<f32>(0.0), vec2<f32>(1.0));
  let gUv = clamp(uv + waveOff, vec2<f32>(0.0), vec2<f32>(1.0));
  let bUv = clamp(uv + waveOff - radial * chroma, vec2<f32>(0.0), vec2<f32>(1.0));
  let sceneCol = vec3<f32>(
    textureSampleLevel(u_sceneColorTexture, u_sceneColorSampler, rUv, 0.0).r,
    textureSampleLevel(u_sceneColorTexture, u_sceneColorSampler, gUv, 0.0).g,
    textureSampleLevel(u_sceneColorTexture, u_sceneColorSampler, bUv, 0.0).b
  );
  let rawDepth = textureSampleLevel(u_sceneDepthTexture, u_sceneDepthSampler, gUv, 0.0).r;
  let linearDepth = a3dLinearizeDepth(rawDepth, aura.u_cameraProjParams.z, aura.u_cameraProjParams.w);

  let ndc = uv * 2.0 - vec2<f32>(1.0);
  let rayDir = normalize(
    aura.u_cameraForward
    + aura.u_cameraRight * (ndc.x * aura.u_cameraProjParams.x)
    + aura.u_cameraUp * (ndc.y * aura.u_cameraProjParams.y)
  );
  let worldPos = aura.u_cameraPosition + rayDir * linearDepth;
  let sunDir = normalize(aura.u_sunDirection);

  let turbidity = clamp(aura.u_causticParams.z, 0.0, 1.0);
  let clarity = max(aura.u_causticParams.w, 0.15);
  let effAbs = (max(aura.u_absorption, vec3<f32>(0.0)) + vec3<f32>(0.45, 0.85, 1.10) * turbidity) / clarity;
  let transmittance = exp(-effAbs * min(linearDepth, 400.0));

  let seabedCaustics = a3dChromaticCaustics(worldPos, waterH, sunDir, aura.u_time, aura.u_causticParams.x);
  var underwaterCol = sceneCol + seabedCaustics * aura.u_sunColor * aura.u_underwaterFlags.w * 0.85;

  let deepScatter = aura.u_scatterColor * (0.28 + 0.72 * max(sunDir.y, 0.05));
  underwaterCol = underwaterCol * transmittance + deepScatter * (vec3<f32>(1.0) - transmittance);

  if (aura.u_underwaterFlags.x > 0.5 && rayDir.y > 0.01 && aura.u_cameraPosition.y < waterH) {
    let tSurf = (waterH - aura.u_cameraPosition.y) / max(rayDir.y, 0.01);
    if (tSurf > 0.0 && tSurf < linearDepth) {
      let hitPos = aura.u_cameraPosition + rayDir * tSurf;
      let wNorm = a3dUnderwaterWaveNormal(hitPos.xz, aura.u_time);
      let cosI = clamp(dot(rayDir, wNorm), 0.0, 1.0);
      let sinT2 = (1.333 * 1.333) * max(0.0, 1.0 - cosI * cosI);
      let surfTrans = exp(-effAbs * min(tSurf, 400.0));
      if (sinT2 < 1.0) {
        let cosT = sqrt(max(0.0, 1.0 - sinT2));
        let rs = (1.333 * cosI - cosT) / max(1e-4, 1.333 * cosI + cosT);
        let rp = (1.333 * cosT - cosI) / max(1e-4, 1.333 * cosT + cosI);
        let fresnel = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
        let skyGrad = mix(aura.u_skyHorizonColor, aura.u_skyZenithColor, clamp(cosT, 0.0, 1.0));
        let sunDisc = pow(max(dot(rayDir, sunDir), 0.0), 48.0);
        let snellSky = (skyGrad + aura.u_sunColor * sunDisc * 1.8) * (1.0 - fresnel);
        let tirMirror = deepScatter * 1.15 * fresnel;
        underwaterCol = mix(deepScatter, snellSky + tirMirror, surfTrans);
      } else {
        underwaterCol = mix(underwaterCol, deepScatter * 0.88, surfTrans * 0.72);
      }
    }
  }

  let godRayStrength = max(aura.u_underwaterFlags.z, 0.0);
  if (godRayStrength > 0.001 && sunDir.y > 0.02) {
    let marchDist = min(linearDepth, max(aura.u_causticParams.y, 4.0));
    let dt = marchDist / 12.0;
    let cosTheta = clamp(dot(rayDir, sunDir), -1.0, 1.0);
    let g = 0.65;
    let phase = (1.0 - g * g) / (12.56637 * pow(max(0.05, 1.0 + g * g - 2.0 * g * cosTheta), 1.5));
    var shafts = vec3<f32>(0.0);
    for (var i = 0; i < 12; i = i + 1) {
      let s = (f32(i) + 0.5) * dt;
      let sp = aura.u_cameraPosition + rayDir * s;
      if (sp.y < waterH) {
        let d = waterH - sp.y;
        let att = exp(-effAbs * (s + d / max(sunDir.y, 0.15)));
        let cUv = (sp.xz + sunDir.xz * (d / max(sunDir.y, 0.15))) / 3.2;
        let beam = a3dCausticPattern(cUv, aura.u_time);
        shafts = shafts + att * beam * dt;
      }
    }
    underwaterCol = underwaterCol + shafts * aura.u_sunColor * godRayStrength * (0.35 + 1.45 * phase);
  }

  let contrastDip = clamp(aura.u_diveShock.x, 0.0, 0.55);
  let radialBloom = max(aura.u_diveShock.y, 0.0);
  let bubbleBurst = clamp(aura.u_diveShock.w, 0.0, 1.0);
  if (contrastDip > 0.001 || radialBloom > 0.001 || bubbleBurst > 0.001) {
    let luma = vec3<f32>(dot(underwaterCol, vec3<f32>(0.2126, 0.7152, 0.0722)));
    underwaterCol = mix(underwaterCol, luma * 0.78 + deepScatter * 0.22, contrastDip);
    let bloomMask = exp(-radialDist * 2.6) * radialBloom;
    underwaterCol = underwaterCol + (aura.u_sunColor * 0.35 + aura.u_scatterColor * 0.65) * bloomMask * 0.45;
    let bubbleRing = smoothstep(0.18, 0.46, radialDist) * (1.0 - smoothstep(0.46, 0.74, radialDist));
    let sparkle = pow(0.5 + 0.5 * sin(uv.x * 90.0 + aura.u_time * 9.0) * cos(uv.y * 84.0 - aura.u_time * 11.0), 4.0);
    underwaterCol = underwaterCol + vec3<f32>(0.82, 0.95, 1.0) * bubbleRing * sparkle * bubbleBurst * 0.65;
  }

  var finalCol = mix(sceneCol, underwaterCol, submergedMask);
  finalCol = mix(finalCol, mix(aura.u_skyHorizonColor, vec3<f32>(0.88, 0.98, 1.0), 0.55), meniscusBand * 0.55);
  return vec4<f32>(finalCol, 1.0);
}
`;

export interface UnderwaterShaderOptions {
  readonly label?: string;
}

/**
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) `ShaderSources` for the full-screen
 * underwater optical post-pass (Beer-Lambert absorption, wave-broken Snell's window,
 * GPU-Gems Ch. 2 volumetric sunbeams, split-waterline lens meniscus & dive-entry shock).
 */
export function createUnderwaterPostShaderSources(options: UnderwaterShaderOptions = {}): ShaderSources {
  return {
    label: options.label ?? "aura64-underwater-post",
    marker: "aura64.underwater.post",
    vertex: UNDERWATER_POST_VERT_GLSL,
    fragment: UNDERWATER_POST_FRAG_GLSL,
    webgpu: {
      vertex: UNDERWATER_POST_VERT_WGSL,
      fragment: UNDERWATER_POST_FRAG_WGSL
    },
    portableBindings: UNDERWATER_POST_PORTABLE_BINDINGS
  };
}

/* ========================================================================= */
/* 8. Dual GLSL ES 3.00 + WGSL Instanced Swaying Kelp Canopy Shaders         */
/* ========================================================================= */

const UNDERWATER_KELP_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_modelMatrix", kind: "mat4" },
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_absorption", kind: "vec3" },
  { name: "u_scatterColor", kind: "vec3" },
  { name: "u_kelpColorBase", kind: "vec3" },
  { name: "u_kelpColorTip", kind: "vec3" },
  { name: "u_currentParams", kind: "vec4" },
  { name: "u_time", kind: "float" }
];

const UNDERWATER_KELP_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.underwater.kelp — current-swaying underwater kelp canopy.
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;
in vec4 a_kelpMeta; // [heightFactor01, strandPhase, stiffness, frondMask]

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform vec4 u_currentParams; // [currentX, currentZ, swayAmplitude, waterHeight]
uniform float u_time;

out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
out float v_height01;

void main() {
  float h01 = clamp(a_kelpMeta.x, 0.0, 1.0);
  float phase = a_kelpMeta.y;
  float stiff = max(a_kelpMeta.z, 0.25);
  float bend = h01 * h01 * (u_currentParams.z / stiff);
  float waveA = sin(u_time * 1.45 + phase + h01 * 3.8);
  float waveB = cos(u_time * 2.15 - phase * 1.3 + h01 * 6.2);

  vec3 localPos = a_position;
  localPos.x += (u_currentParams.x * 0.65 + waveA * 0.72 + waveB * 0.24) * bend;
  localPos.z += (u_currentParams.y * 0.65 + waveB * 0.65 - waveA * 0.22) * bend;
  localPos.y -= 0.14 * bend * (waveA * waveA);

  vec4 world4 = u_modelMatrix * vec4(localPos, 1.0);
  v_worldPos = world4.xyz;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  v_height01 = h01;
  gl_Position = u_viewProjection * world4;
}
`;

const UNDERWATER_KELP_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.underwater.kelp — backlit subsurface kelp canopy + Beer-Lambert extinction.
in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
in float v_height01;
out vec4 o_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_absorption;
uniform vec3 u_scatterColor;
uniform vec3 u_kelpColorBase;
uniform vec3 u_kelpColorTip;
uniform vec4 u_currentParams;
uniform float u_time;

void main() {
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  float ndl = max(dot(N, L), 0.0);
  float sss = pow(max(dot(-L, V), 0.0), 3.0) * (0.45 + 0.55 * v_height01);
  vec3 albedo = mix(u_kelpColorBase, u_kelpColorTip, smoothstep(0.15, 0.95, v_height01));
  float vein = 0.9 + 0.1 * sin(v_uv.y * 28.0 + u_time * 0.5);
  vec3 lit = albedo * vein * (u_scatterColor * 0.45 + u_sunColor * (0.38 + 0.62 * ndl + sss * 0.7));

  float dist = length(u_cameraPosition - v_worldPos);
  float depth = max(0.0, u_currentParams.w - v_worldPos.y);
  vec3 T = exp(-max(u_absorption, vec3(0.0)) * (dist + depth * 0.45));
  vec3 col = mix(u_scatterColor * 0.45, lit, T);
  o_color = vec4(col, 1.0);
}
`;

const UNDERWATER_KELP_VARYINGS_WGSL = /* wgsl */ `
struct KelpVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) height01: f32,
};`;

const UNDERWATER_KELP_VERT_WGSL = /* wgsl */ `
// aura64.underwater.kelp — WGSL twin.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${UNDERWATER_KELP_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_kelpMeta: vec4<f32>
) -> KelpVarying {
  var out: KelpVarying;
  let h01 = clamp(a_kelpMeta.x, 0.0, 1.0);
  let phase = a_kelpMeta.y;
  let stiff = max(a_kelpMeta.z, 0.25);
  let bend = h01 * h01 * (aura.u_currentParams.z / stiff);
  let waveA = sin(aura.u_time * 1.45 + phase + h01 * 3.8);
  let waveB = cos(aura.u_time * 2.15 - phase * 1.3 + h01 * 6.2);

  var localPos = a_position;
  localPos.x = localPos.x + (aura.u_currentParams.x * 0.65 + waveA * 0.72 + waveB * 0.24) * bend;
  localPos.z = localPos.z + (aura.u_currentParams.y * 0.65 + waveB * 0.65 - waveA * 0.22) * bend;
  localPos.y = localPos.y - 0.14 * bend * (waveA * waveA);

  let world4 = aura.u_modelMatrix * vec4<f32>(localPos, 1.0);
  let m3 = mat3x3<f32>(
    aura.u_modelMatrix[0].xyz,
    aura.u_modelMatrix[1].xyz,
    aura.u_modelMatrix[2].xyz
  );
  out.worldPos = world4.xyz;
  out.normal = normalize(m3 * a_normal);
  out.uv = a_uv;
  out.height01 = h01;
  let clip = aura.u_viewProjection * world4;
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const UNDERWATER_KELP_FRAG_WGSL = /* wgsl */ `
// aura64.underwater.kelp — WGSL twin.
/* @aura3d-bindings */
${UNDERWATER_KELP_VARYINGS_WGSL}

@fragment fn fs_main(
  vIn: KelpVarying,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vIn.normal, vIn.normal, frontFacing));
  let V = normalize(aura.u_cameraPosition - vIn.worldPos);
  let L = normalize(aura.u_sunDirection);
  let ndl = max(dot(N, L), 0.0);
  let sss = pow(max(dot(-L, V), 0.0), 3.0) * (0.45 + 0.55 * vIn.height01);
  let albedo = mix(aura.u_kelpColorBase, aura.u_kelpColorTip, smoothstep(0.15, 0.95, vIn.height01));
  let vein = 0.9 + 0.1 * sin(vIn.uv.y * 28.0 + aura.u_time * 0.5);
  let lit = albedo * vein * (aura.u_scatterColor * 0.45 + aura.u_sunColor * (0.38 + 0.62 * ndl + sss * 0.7));

  let dist = length(aura.u_cameraPosition - vIn.worldPos);
  let depth = max(0.0, aura.u_currentParams.w - vIn.worldPos.y);
  let T = exp(-max(aura.u_absorption, vec3<f32>(0.0)) * (dist + depth * 0.45));
  let col = mix(aura.u_scatterColor * 0.45, lit, T);
  return vec4<f32>(col, 1.0);
}
`;

/**
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) `ShaderSources` for instanced
 * swaying underwater kelp canopies with backlit translucency and Beer-Lambert fog.
 */
export function createUnderwaterKelpShaderSources(options: UnderwaterShaderOptions = {}): ShaderSources {
  return {
    label: options.label ?? "aura64-underwater-kelp",
    marker: "aura64.underwater.kelp",
    vertex: UNDERWATER_KELP_VERT_GLSL,
    fragment: UNDERWATER_KELP_FRAG_GLSL,
    webgpu: {
      vertex: UNDERWATER_KELP_VERT_WGSL,
      fragment: UNDERWATER_KELP_FRAG_WGSL
    },
    portableBindings: UNDERWATER_KELP_PORTABLE_BINDINGS
  };
}
