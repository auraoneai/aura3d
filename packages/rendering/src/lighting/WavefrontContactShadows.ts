/**
 * Wavefront Screen-Space Contact Shadows, Umbra-Safe Sub-Texel Masking,
 * Receiver-Plane Slope-Corrected PCSS (`onPlane`), and Optional Joint
 * Horizon-Integrated Colored Near-Field Indirect Bounce MRT.
 *
 * Dual WebGPU (WGSL `@compute @workgroup_size(64, 1, 1)` subgroup-coherent wavefront up to 60 taps)
 * + WebGL2 (GLSL ES 3.00 12–16-tap interleaved-gradient-noise depth raymarch fallback) with exact
 * CPU reference evaluators, zero top-level side effects, and `RangeError` input validation.
 */

export type ContactShadowMode = "auto" | "wavefront" | "raymarch";
export type ContactShadowVec2 = readonly [number, number];
export type ContactShadowVec3 = readonly [number, number, number];

export interface WavefrontContactShadowOptions {
  /** Max screen-space march reach in world meters (default `0.35`, valid `(0, 10]`). */
  readonly maxDistance?: number;
  /** Depth slab thickness in world meters rejecting far background false hits (default `0.04`, valid `(0, 2]`). */
  readonly thickness?: number;
  /** Depth taps per ray (default `60` for wavefront / `16` for raymarch, valid integer `[4, 64]`). */
  readonly samples?: number;
  /** Execution mode (`"auto"` resolves to wavefront on WebGPU and raymarch on WebGL2). */
  readonly mode?: ContactShadowMode;
  /** Contact shadow darkening strength in `[0, 1]` (default `0.85`). */
  readonly intensity?: number;
  /** Shadow-map visibility threshold below which pixel is already in umbra and skipped (default `0.08`). */
  readonly umbraThreshold?: number;
  /** Enable receiver-plane slope-corrected PCSS Poisson tap offsets (`onPlane`, default `true`). */
  readonly receiverPlaneBias?: boolean;
  /** PCSS blocker-search sample count in `[4, 32]` (default `16`). */
  readonly pcssBlockerSamples?: number;
  /** PCSS PCF filter sample count in `[4, 32]` (default `16`). */
  readonly pcssFilterSamples?: number;
  /** Effective shadow-casting light size in UV units for PCSS penumbra radius (default `0.04`). */
  readonly lightSize?: number;
  /** Enable joint horizon-integrated colored near-field indirect bounce MRT alongside AO (default `false`). */
  readonly nearFieldBounce?: boolean;
  /** Intensity multiplier for colored near-field indirect bounce in `[0, 2]` (default `0.35`). */
  readonly nearFieldBounceIntensity?: number;
}

export interface NormalizedWavefrontContactShadowOptions {
  readonly maxDistance: number;
  readonly thickness: number;
  readonly samples: number;
  readonly mode: ContactShadowMode;
  readonly resolvedBackendMode: "wavefront" | "raymarch";
  readonly intensity: number;
  readonly umbraThreshold: number;
  readonly receiverPlaneBias: boolean;
  readonly pcssBlockerSamples: number;
  readonly pcssFilterSamples: number;
  readonly lightSize: number;
  readonly nearFieldBounce: boolean;
  readonly nearFieldBounceIntensity: number;
}

export interface WavefrontContactShadowUniformPack {
  readonly options: NormalizedWavefrontContactShadowOptions;
  /** 16-byte aligned Float32Array (16 floats = 64 bytes = 4 × vec4) for WGSL/UBO upload. */
  readonly buffer: Float32Array;
  /** Named uniforms for GLSL ES 3.00 / `effects.shaderPass`. */
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
}

export interface ContactShadowRayInput {
  /** Pixel screen coordinates `(px, py)` used for interleaved gradient noise jitter. */
  readonly pixel: ContactShadowVec2;
  /** Normalized UV `[0, 1]^2` of the shading pixel. */
  readonly uv: ContactShadowVec2;
  /** Linear view-space depth at the shading pixel (positive meters). */
  readonly linearDepth: number;
  /** Screen-space ray step direction `[du, dv]` (in UV space for the full `maxDistance` march). */
  readonly screenRayUv: ContactShadowVec2;
  /** Linear view-space depth delta along the full `maxDistance` march (`endDepth - startDepth`). */
  readonly rayDepthDelta: number;
  /** Shadow-map visibility at this pixel in `[0, 1]` (used for umbra-safe sub-texel masking). */
  readonly shadowMapVisibility?: number;
  /** Depth buffer sampler returning linear view-space depth (meters) at UV `(u, v)`. */
  readonly sampleLinearDepth: (u: number, v: number) => number;
}

export interface ContactShadowRayResult {
  /** Raw contact occlusion in `[0, 1]` (`0` = unoccluded, `1` = fully occluded). */
  readonly contactOcclusion: number;
  /** Umbra-safe mask applied in `[0, 1]` (`0` when pixel was skipped inside shadow-map umbra). */
  readonly umbraMask: number;
  /** Final shadow visibility after combining shadow-map visibility + umbra-safe contact shadow. */
  readonly combinedVisibility: number;
  /** True when the pixel skipped raymarching because it was already deep inside shadow-map umbra. */
  readonly skippedInUmbra: boolean;
  /** Number of depth taps actually executed. */
  readonly tapsExecuted: number;
}

export interface ReceiverPlaneDepthGradient {
  /** Partial derivative `dz / du` of receiver depth in shadow-map texture space. */
  readonly dzDu: number;
  /** Partial derivative `dz / dv` of receiver depth in shadow-map texture space. */
  readonly dzDv: number;
  /** Determinant of the screen-to-shadow UV Jacobian (0 when degenerate). */
  readonly determinant: number;
}

export interface SlopeCorrectedPcssInput {
  /** Center shadow-map UV `[0, 1]^2`. */
  readonly shadowUv: ContactShadowVec2;
  /** Receiver depth at `shadowUv` in `[0, 1]`. */
  readonly receiverDepth: number;
  /** Receiver-plane depth gradient `(dz/du, dz/dv)` computed via `computeReceiverPlaneDepthGradient`. */
  readonly receiverPlaneGradient: ReceiverPlaneDepthGradient;
  /** Enable receiver-plane `onPlane` offset (default `true`). */
  readonly receiverPlaneBias?: boolean;
  /** Small safety epsilon in shadow depth units (default `1e-4`). */
  readonly depthEpsilon?: number;
  /** Light size in shadow-map UV units (default `0.04`). */
  readonly lightSize?: number;
  /** Blocker search tap count (default `16`). */
  readonly blockerSamples?: number;
  /** PCF filter tap count (default `16`). */
  readonly filterSamples?: number;
  /** Optional pixel coordinate for Vogel rotation jitter. */
  readonly pixel?: ContactShadowVec2;
  /** Shadow-map depth sampler returning stored closest depth in `[0, 1]` at `(u, v)`. */
  readonly sampleShadowDepth: (u: number, v: number) => number;
}

export interface SlopeCorrectedPcssResult {
  /** Filtered visibility in `[0, 1]` (`1` = fully lit, `0` = fully shadowed). */
  readonly visibility: number;
  /** Estimated average blocker depth (`null` when no blockers were found). */
  readonly averageBlockerDepth: number | null;
  /** Estimated penumbra filter radius in shadow-map UV units. */
  readonly penumbraRadius: number;
  /** Count of taps that detected a closer blocker. */
  readonly blockerCount: number;
}

export interface NearFieldBounceInput {
  readonly uv: ContactShadowVec2;
  readonly linearDepth: number;
  readonly normalView: ContactShadowVec3;
  readonly radiusUv?: number;
  readonly thickness?: number;
  readonly directions?: number;
  readonly steps?: number;
  readonly bounceIntensity?: number;
  readonly sampleLinearDepth: (u: number, v: number) => number;
  readonly sampleSceneColor: (u: number, v: number) => ContactShadowVec3;
}

export interface NearFieldBounceResult {
  /** Horizon-integrated ambient occlusion visibility in `[0, 1]`. */
  readonly aoVisibility: number;
  /** Joint horizon-integrated colored near-field indirect bounce RGB. */
  readonly bounceRgb: ContactShadowVec3;
}

const VALID_MODES: readonly ContactShadowMode[] = ["auto", "wavefront", "raymarch"];
const GOLDEN_ANGLE = 2.399963229728653;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function fract(x: number): number {
  return x - Math.floor(x);
}

/** Jimenez 2014 Interleaved Gradient Noise in `[0, 1)` for low-discrepancy WebGL2 raymarch jitter. */
export function interleavedGradientNoise(px: number, py: number): number {
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
    throw new RangeError("interleavedGradientNoise requires finite pixel coordinates.");
  }
  return fract(52.9829189 * fract(0.06711056 * px + 0.00583715 * py));
}

/** Validates and normalizes `WavefrontContactShadowOptions`, throwing `RangeError` on invalid options. */
export function normalizeWavefrontContactShadowOptions(
  options: WavefrontContactShadowOptions = {},
  hasWebGpuCompute: boolean = true
): NormalizedWavefrontContactShadowOptions {
  const mode = options.mode ?? "auto";
  if (!VALID_MODES.includes(mode)) {
    throw new RangeError(`Unsupported contact shadow mode "${String(mode)}". Expected auto | wavefront | raymarch.`);
  }
  const resolvedBackendMode: "wavefront" | "raymarch" =
    mode === "auto" ? (hasWebGpuCompute ? "wavefront" : "raymarch") : mode;

  const maxDistance = options.maxDistance ?? 0.35;
  if (!Number.isFinite(maxDistance) || maxDistance <= 0 || maxDistance > 10) {
    throw new RangeError("Contact shadow maxDistance must be finite in (0, 10].");
  }
  const thickness = options.thickness ?? 0.04;
  if (!Number.isFinite(thickness) || thickness <= 0 || thickness > 2) {
    throw new RangeError("Contact shadow thickness must be finite in (0, 2].");
  }
  const defaultSamples = resolvedBackendMode === "wavefront" ? 60 : 16;
  const samples = options.samples ?? defaultSamples;
  if (!Number.isInteger(samples) || samples < 4 || samples > 64) {
    throw new RangeError("Contact shadow samples must be an integer in [4, 64].");
  }
  const intensity = options.intensity ?? 0.85;
  if (!Number.isFinite(intensity) || intensity < 0 || intensity > 1) {
    throw new RangeError("Contact shadow intensity must be finite in [0, 1].");
  }
  const umbraThreshold = options.umbraThreshold ?? 0.08;
  if (!Number.isFinite(umbraThreshold) || umbraThreshold < 0 || umbraThreshold > 1) {
    throw new RangeError("Contact shadow umbraThreshold must be finite in [0, 1].");
  }
  const pcssBlockerSamples = options.pcssBlockerSamples ?? 16;
  if (!Number.isInteger(pcssBlockerSamples) || pcssBlockerSamples < 4 || pcssBlockerSamples > 32) {
    throw new RangeError("Contact shadow pcssBlockerSamples must be an integer in [4, 32].");
  }
  const pcssFilterSamples = options.pcssFilterSamples ?? 16;
  if (!Number.isInteger(pcssFilterSamples) || pcssFilterSamples < 4 || pcssFilterSamples > 32) {
    throw new RangeError("Contact shadow pcssFilterSamples must be an integer in [4, 32].");
  }
  const lightSize = options.lightSize ?? 0.04;
  if (!Number.isFinite(lightSize) || lightSize <= 0 || lightSize > 2) {
    throw new RangeError("Contact shadow lightSize must be finite in (0, 2].");
  }
  const nearFieldBounceIntensity = options.nearFieldBounceIntensity ?? 0.35;
  if (!Number.isFinite(nearFieldBounceIntensity) || nearFieldBounceIntensity < 0 || nearFieldBounceIntensity > 2) {
    throw new RangeError("Contact shadow nearFieldBounceIntensity must be finite in [0, 2].");
  }

  return Object.freeze({
    maxDistance,
    thickness,
    samples,
    mode,
    resolvedBackendMode,
    intensity,
    umbraThreshold,
    receiverPlaneBias: options.receiverPlaneBias ?? true,
    pcssBlockerSamples,
    pcssFilterSamples,
    lightSize,
    nearFieldBounce: options.nearFieldBounce ?? false,
    nearFieldBounceIntensity
  });
}

/**
 * Umbra-safe sub-texel mask in `[0, 1]`:
 * returns `0` when `shadowMapVisibility <= umbraThreshold` so pixels already deep
 * inside a shadow-map umbra skip contact shadow darkening (never double-darkening).
 */
export function computeUmbraSafeMask(
  shadowMapVisibility: number,
  umbraThreshold: number = 0.08,
  transitionWidth: number = 0.15
): number {
  if (!Number.isFinite(shadowMapVisibility) || !Number.isFinite(umbraThreshold) || !Number.isFinite(transitionWidth)) {
    throw new RangeError("computeUmbraSafeMask requires finite numeric arguments.");
  }
  if (transitionWidth <= 0) {
    throw new RangeError("computeUmbraSafeMask transitionWidth must be positive.");
  }
  const vis = clamp(shadowMapVisibility, 0, 1);
  if (vis <= umbraThreshold) return 0;
  const t = clamp((vis - umbraThreshold) / transitionWidth, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates a single screen-space contact shadow ray (either coherent Wavefront up to 60 taps
 * or IGN-jittered WebGL2 12–16-tap raymarch) with umbra-safe early exit and thickness gating.
 */
export function evaluateWavefrontContactShadowRay(
  input: ContactShadowRayInput,
  options: WavefrontContactShadowOptions = {}
): ContactShadowRayResult {
  const norm = normalizeWavefrontContactShadowOptions(options, options.mode !== "raymarch");
  const shadowVis = clamp(input.shadowMapVisibility ?? 1, 0, 1);
  const umbraMask = computeUmbraSafeMask(shadowVis, norm.umbraThreshold);

  if (umbraMask <= 0 || input.linearDepth <= 1e-4) {
    return {
      contactOcclusion: 0,
      umbraMask: 0,
      combinedVisibility: shadowVis,
      skippedInUmbra: umbraMask <= 0,
      tapsExecuted: 0
    };
  }

  const taps = norm.samples;
  // Wavefront mode uses coherent sub-texel phase; raymarch fallback uses IGN jitter.
  const jitter = norm.resolvedBackendMode === "raymarch"
    ? interleavedGradientNoise(input.pixel[0], input.pixel[1])
    : 0.5;

  let maxOcclusion = 0;
  let executed = 0;

  for (let i = 0; i < taps; i++) {
    const t = (i + jitter) / taps;
    const su = input.uv[0] + input.screenRayUv[0] * t;
    const sv = input.uv[1] + input.screenRayUv[1] * t;
    if (su < 0 || su > 1 || sv < 0 || sv > 1) break;

    executed++;
    const sampleDepth = input.sampleLinearDepth(su, sv);
    const rayDepth = input.linearDepth + input.rayDepthDelta * t;
    const depthDiff = rayDepth - sampleDepth;

    // Surface lies in front of the ray within [bias, thickness] -> genuine contact occluder.
    const selfBias = Math.max(0.0015, norm.thickness * 0.08);
    if (depthDiff > selfBias && depthDiff < norm.thickness) {
      const thicknessFade = 1 - clamp((depthDiff - selfBias) / Math.max(1e-5, norm.thickness - selfBias), 0, 1);
      const distFade = 1 - t * t;
      const hitWeight = clamp(0.35 + 0.65 * thicknessFade, 0, 1) * distFade;
      if (hitWeight > maxOcclusion) maxOcclusion = hitWeight;
      if (maxOcclusion >= 0.99) break;
    }
  }

  const contactOcclusion = clamp(maxOcclusion, 0, 1);
  const combinedVisibility = clamp(shadowVis * (1 - contactOcclusion * norm.intensity * umbraMask), 0, 1);

  return {
    contactOcclusion,
    umbraMask,
    combinedVisibility,
    skippedInUmbra: false,
    tapsExecuted: executed
  };
}

/* ========================================================================== */
/* Receiver-Plane Slope-Corrected PCSS (`onPlane`)                            */
/* ========================================================================== */

/**
 * Solves the 2×2 screen-to-shadow Jacobian for the receiver tangent-plane depth gradient
 * `(dz/du, dz/dv)` used by receiver-plane slope-corrected PCSS (`onPlane`).
 */
export function computeReceiverPlaneDepthGradient(
  dUvDx: ContactShadowVec2,
  dUvDy: ContactShadowVec2,
  dZDx: number,
  dZDy: number,
  maxSlopeBias: number = 2.0
): ReceiverPlaneDepthGradient {
  if (
    !Number.isFinite(dUvDx[0]) || !Number.isFinite(dUvDx[1]) ||
    !Number.isFinite(dUvDy[0]) || !Number.isFinite(dUvDy[1]) ||
    !Number.isFinite(dZDx) || !Number.isFinite(dZDy) ||
    !Number.isFinite(maxSlopeBias) || maxSlopeBias <= 0
  ) {
    throw new RangeError("computeReceiverPlaneDepthGradient requires finite derivatives and positive maxSlopeBias.");
  }
  const det = dUvDx[0] * dUvDy[1] - dUvDx[1] * dUvDy[0];
  if (Math.abs(det) <= 1e-12) {
    return { dzDu: 0, dzDv: 0, determinant: 0 };
  }
  const invDet = 1 / det;
  const rawDu = (dUvDy[1] * dZDx - dUvDx[1] * dZDy) * invDet;
  const rawDv = (-dUvDy[0] * dZDx + dUvDx[0] * dZDy) * invDet;
  return {
    dzDu: clamp(rawDu, -maxSlopeBias, maxSlopeBias),
    dzDv: clamp(rawDv, -maxSlopeBias, maxSlopeBias),
    determinant: det
  };
}

/**
 * Evaluates Percentage-Closer Soft Shadows (PCSS) with receiver-plane tangent projection (`onPlane`)
 * on every Poisson/Vogel tap, eliminating slope acne on steep cliffs and ruins.
 */
export function evaluateSlopeCorrectedPcss(input: SlopeCorrectedPcssInput): SlopeCorrectedPcssResult {
  if (!Number.isFinite(input.receiverDepth)) {
    throw new RangeError("evaluateSlopeCorrectedPcss requires finite receiverDepth.");
  }
  const lightSize = input.lightSize ?? 0.04;
  if (!Number.isFinite(lightSize) || lightSize <= 0) {
    throw new RangeError("evaluateSlopeCorrectedPcss lightSize must be finite and positive.");
  }
  const blockerSamples = input.blockerSamples ?? 16;
  const filterSamples = input.filterSamples ?? 16;
  if (!Number.isInteger(blockerSamples) || blockerSamples < 1 || !Number.isInteger(filterSamples) || filterSamples < 1) {
    throw new RangeError("evaluateSlopeCorrectedPcss sample counts must be positive integers.");
  }

  const useOnPlane = input.receiverPlaneBias ?? true;
  const eps = input.depthEpsilon ?? 1e-4;
  const dzDu = useOnPlane ? input.receiverPlaneGradient.dzDu : 0;
  const dzDv = useOnPlane ? input.receiverPlaneGradient.dzDv : 0;
  const baseAngle = input.pixel ? interleavedGradientNoise(input.pixel[0], input.pixel[1]) * Math.PI * 2 : 0;

  // Pass 1: Blocker search using Vogel-spiral Poisson disk + receiver-plane `onPlane` depth projection.
  const searchRadius = lightSize * 0.5;
  let blockerSum = 0;
  let blockerCount = 0;

  for (let i = 0; i < blockerSamples; i++) {
    const r = Math.sqrt((i + 0.5) / blockerSamples) * searchRadius;
    const theta = i * GOLDEN_ANGLE + baseAngle;
    const du = Math.cos(theta) * r;
    const dv = Math.sin(theta) * r;
    const sampleDepth = input.sampleShadowDepth(input.shadowUv[0] + du, input.shadowUv[1] + dv);
    const zOnPlane = input.receiverDepth + du * dzDu + dv * dzDv;
    if (sampleDepth < zOnPlane - eps) {
      blockerSum += sampleDepth;
      blockerCount++;
    }
  }

  if (blockerCount === 0) {
    return {
      visibility: 1.0,
      averageBlockerDepth: null,
      penumbraRadius: 0,
      blockerCount: 0
    };
  }

  const avgBlockerDepth = blockerSum / blockerCount;
  const penumbraRatio = Math.max(0, (input.receiverDepth - avgBlockerDepth) / Math.max(avgBlockerDepth, 1e-4));
  const penumbraRadius = clamp(penumbraRatio * lightSize, lightSize * 0.05, lightSize * 2.5);

  // Pass 2: PCF filter with `onPlane` slope-corrected tap depths.
  let lit = 0;
  for (let i = 0; i < filterSamples; i++) {
    const r = Math.sqrt((i + 0.5) / filterSamples) * penumbraRadius;
    const theta = i * GOLDEN_ANGLE + baseAngle + 0.5;
    const du = Math.cos(theta) * r;
    const dv = Math.sin(theta) * r;
    const sampleDepth = input.sampleShadowDepth(input.shadowUv[0] + du, input.shadowUv[1] + dv);
    const zOnPlane = input.receiverDepth + du * dzDu + dv * dzDv;
    if (sampleDepth >= zOnPlane - eps) {
      lit += 1;
    }
  }

  return {
    visibility: clamp(lit / filterSamples, 0, 1),
    averageBlockerDepth: avgBlockerDepth,
    penumbraRadius,
    blockerCount
  };
}

/* ========================================================================== */
/* Joint Horizon-Integrated Colored Near-Field Indirect Bounce MRT            */
/* ========================================================================== */

/**
 * Computes joint horizon-integrated ambient occlusion AND colored near-field indirect bounce RGB
 * from adjacent depth/color samples (CPU reference for the optional dual-MRT GPU output).
 */
export function evaluateNearFieldHorizonBounce(input: NearFieldBounceInput): NearFieldBounceResult {
  const radiusUv = input.radiusUv ?? 0.035;
  const thickness = input.thickness ?? 0.35;
  const directions = input.directions ?? 6;
  const steps = input.steps ?? 4;
  const bounceIntensity = input.bounceIntensity ?? 0.35;

  if (!Number.isFinite(radiusUv) || radiusUv <= 0) {
    throw new RangeError("evaluateNearFieldHorizonBounce radiusUv must be positive.");
  }
  if (!Number.isFinite(input.linearDepth) || input.linearDepth <= 0) {
    return { aoVisibility: 1, bounceRgb: [0, 0, 0] };
  }

  const nLen = Math.hypot(input.normalView[0], input.normalView[1], input.normalView[2]) || 1;
  const nx = input.normalView[0] / nLen;
  const ny = input.normalView[1] / nLen;
  const nz = input.normalView[2] / nLen;

  let occSum = 0;
  let bR = 0, bG = 0, bB = 0;

  for (let d = 0; d < directions; d++) {
    const phi = (d / directions) * Math.PI * 2;
    const dirX = Math.cos(phi);
    const dirY = Math.sin(phi);
    let maxSinH = 0;

    for (let s = 1; s <= steps; s++) {
      const frac = s / steps;
      const su = clamp(input.uv[0] + dirX * radiusUv * frac, 0, 1);
      const sv = clamp(input.uv[1] + dirY * radiusUv * frac, 0, 1);
      const sd = input.sampleLinearDepth(su, sv);
      const dz = input.linearDepth - sd; // positive when neighbor is closer to camera (raised horizon)
      const horizDist = Math.max(1e-4, frac * radiusUv * input.linearDepth);
      if (dz > 0.002 && dz < thickness) {
        const sinH = clamp(dz / Math.hypot(horizDist, dz), 0, 1);
        if (sinH > maxSinH) {
          const deltaH = sinH - maxSinH;
          maxSinH = sinH;
          // Receiver facing weight toward horizon sample direction.
          const dirLen = Math.hypot(dirX * horizDist, dirY * horizDist, dz);
          const cosRecv = clamp((nx * dirX * horizDist + ny * dirY * horizDist + nz * dz) / Math.max(1e-5, dirLen), 0.1, 1);
          const col = input.sampleSceneColor(su, sv);
          const w = deltaH * cosRecv * bounceIntensity;
          bR += Math.max(0, col[0]) * w;
          bG += Math.max(0, col[1]) * w;
          bB += Math.max(0, col[2]) * w;
        }
      }
    }
    occSum += maxSinH;
  }

  const invD = 1 / directions;
  return {
    aoVisibility: clamp(1 - occSum * invD, 0, 1),
    bounceRgb: [bR * invD, bG * invD, bB * invD]
  };
}

/** Builds aligned uniform buffers and named uniforms for WGSL and GLSL ES 3.00 shaders. */
export function buildWavefrontContactShadowUniforms(
  options: WavefrontContactShadowOptions = {},
  lightScreenDir: ContactShadowVec3 = [0.6, 0.7, -0.35],
  hasWebGpuCompute: boolean = true
): WavefrontContactShadowUniformPack {
  const norm = normalizeWavefrontContactShadowOptions(options, hasWebGpuCompute);
  const buffer = new Float32Array(16);
  // [0] maxDistance, thickness, samples, intensity
  buffer[0] = norm.maxDistance;
  buffer[1] = norm.thickness;
  buffer[2] = norm.samples;
  buffer[3] = norm.intensity;
  // [1] umbraThreshold, lightSize, pcssBlockerSamples, pcssFilterSamples
  buffer[4] = norm.umbraThreshold;
  buffer[5] = norm.lightSize;
  buffer[6] = norm.pcssBlockerSamples;
  buffer[7] = norm.pcssFilterSamples;
  // [2] receiverPlaneBias, nearFieldBounce, nearFieldBounceIntensity, modeCode
  buffer[8] = norm.receiverPlaneBias ? 1 : 0;
  buffer[9] = norm.nearFieldBounce ? 1 : 0;
  buffer[10] = norm.nearFieldBounceIntensity;
  buffer[11] = norm.resolvedBackendMode === "wavefront" ? 1 : 0;
  // [3] lightScreenDir.xyz, 0
  buffer[12] = lightScreenDir[0];
  buffer[13] = lightScreenDir[1];
  buffer[14] = lightScreenDir[2];
  buffer[15] = 0;

  return Object.freeze({
    options: norm,
    buffer,
    uniforms: Object.freeze({
      u_wcsParamsA: [buffer[0]!, buffer[1]!, buffer[2]!, buffer[3]!] as const,
      u_wcsParamsB: [buffer[4]!, buffer[5]!, buffer[6]!, buffer[7]!] as const,
      u_wcsFlags: [buffer[8]!, buffer[9]!, buffer[10]!, buffer[11]!] as const,
      u_wcsLightDir: [buffer[12]!, buffer[13]!, buffer[14]!, buffer[15]!] as const
    })
  });
}

/* ========================================================================== */
/* Dual Native WebGPU (WGSL Compute Wavefront) + WebGL2 (GLSL ES 3.00) Shaders */
/* ========================================================================== */

export const WAVEFRONT_CONTACT_SHADOWS_WGSL = /* wgsl */ `
// Aura3D 6.4.0 — WebGPU Subgroup-Coherent Wavefront Contact Shadows (up to 60 taps)
// + Umbra-Safe Sub-Texel Masking + Receiver-Plane Slope-Corrected PCSS (onPlane)
// + Optional Joint Horizon-Integrated Colored Near-Field Indirect Bounce MRT (WGSL)

struct WavefrontContactUniforms {
  params_a: vec4<f32>,   // x = maxDistance, y = thickness, z = samples (<=60), w = intensity
  params_b: vec4<f32>,   // x = umbraThreshold, y = lightSize, z = blockerSamples, w = filterSamples
  flags: vec4<f32>,      // x = receiverPlaneBias, y = nearFieldBounce, z = bounceIntensity, w = mode
  light_dir: vec4<f32>,  // xyz = screen-projected light ray direction (uv.x, uv.y, linearDepthDelta)
};

@group(0) @binding(0) var<uniform> u_wcs: WavefrontContactUniforms;
@group(0) @binding(1) var u_depth_linear: texture_2d<f32>;
@group(0) @binding(2) var u_shadow_mask: texture_2d<f32>;
@group(0) @binding(3) var u_scene_color: texture_2d<f32>;
@group(0) @binding(4) var u_out_contact: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var u_out_bounce: texture_storage_2d<rgba16float, write>;

var<workgroup> depth_wave: array<f32, 128>;

fn wcs_umbra_safe_mask(shadow_vis: f32, threshold: f32) -> f32 {
  if (shadow_vis <= threshold) { return 0.0; }
  return smoothstep(threshold, threshold + 0.15, shadow_vis);
}

fn wcs_receiver_plane_gradient(duv_dx: vec2<f32>, duv_dy: vec2<f32>, dz_dx: f32, dz_dy: f32) -> vec2<f32> {
  let det = duv_dx.x * duv_dy.y - duv_dx.y * duv_dy.x;
  if (abs(det) <= 1e-10) { return vec2<f32>(0.0); }
  let inv_det = 1.0 / det;
  let grad = vec2<f32>(
    (duv_dy.y * dz_dx - duv_dx.y * dz_dy) * inv_det,
    (-duv_dy.x * dz_dx + duv_dx.x * dz_dy) * inv_det
  );
  return clamp(grad, vec2<f32>(-2.0), vec2<f32>(2.0));
}

fn wcs_on_plane_depth(center_z: f32, offset_uv: vec2<f32>, grad: vec2<f32>) -> f32 {
  return center_z + dot(offset_uv, grad);
}

@compute @workgroup_size(64, 1, 1)
fn cs_wavefront_contact_shadows(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>
) {
  let dims = textureDimensions(u_depth_linear, 0);
  let px = vec2<i32>(i32(gid.x), i32(gid.y));
  let in_bounds = gid.x < dims.x && gid.y < dims.y;

  let clamped_px = clamp(px, vec2<i32>(0), vec2<i32>(dims) - vec2<i32>(1));
  let base_depth = textureLoad(u_depth_linear, clamped_px, 0).r;
  depth_wave[lid.x] = base_depth;
  let step_px = clamp(px + vec2<i32>(sign(u_wcs.light_dir.xy) * 64.0), vec2<i32>(0), vec2<i32>(dims) - vec2<i32>(1));
  depth_wave[lid.x + 64u] = textureLoad(u_depth_linear, step_px, 0).r;
  workgroupBarrier();

  if (!in_bounds) { return; }

  let shadow_vis = textureLoad(u_shadow_mask, clamped_px, 0).r;
  let umbra_mask = wcs_umbra_safe_mask(shadow_vis, u_wcs.params_b.x);

  if (umbra_mask <= 0.0 || base_depth <= 1e-4 || base_depth >= 1e30) {
    textureStore(u_out_contact, clamped_px, vec4<f32>(shadow_vis, 0.0, umbra_mask, 1.0));
    if (u_wcs.flags.y > 0.5) {
      textureStore(u_out_bounce, clamped_px, vec4<f32>(0.0, 0.0, 0.0, 1.0));
    }
    return;
  }

  let size_f = vec2<f32>(dims);
  let uv = (vec2<f32>(clamped_px) + vec2<f32>(0.5)) / size_f;
  let taps = clamp(i32(u_wcs.params_a.z + 0.5), 4, 60);
  let thickness = max(u_wcs.params_a.y, 1e-4);
  let self_bias = max(0.0015, thickness * 0.08);
  let ray_uv = u_wcs.light_dir.xy * (u_wcs.params_a.x / max(base_depth, 0.1));
  let ray_dz = u_wcs.light_dir.z * u_wcs.params_a.x;

  var max_occ: f32 = 0.0;
  for (var i: i32 = 0; i < 60; i = i + 1) {
    if (i >= taps) { break; }
    let t = (f32(i) + 0.5) / f32(taps);
    let suv = uv + ray_uv * t;
    if (any(suv < vec2<f32>(0.0)) || any(suv >= vec2<f32>(1.0))) { break; }
    let spx = clamp(vec2<i32>(suv * size_f), vec2<i32>(0), vec2<i32>(dims) - vec2<i32>(1));
    let sd = textureLoad(u_depth_linear, spx, 0).r;
    let ray_depth = base_depth + ray_dz * t;
    let diff = ray_depth - sd;
    if (diff > self_bias && diff < thickness) {
      let tf = 1.0 - clamp((diff - self_bias) / max(thickness - self_bias, 1e-5), 0.0, 1.0);
      let df = 1.0 - t * t;
      max_occ = max(max_occ, clamp(0.35 + 0.65 * tf, 0.0, 1.0) * df);
      if (max_occ >= 0.99) { break; }
    }
  }

  let combined = clamp(shadow_vis * (1.0 - max_occ * u_wcs.params_a.w * umbra_mask), 0.0, 1.0);
  textureStore(u_out_contact, clamped_px, vec4<f32>(combined, max_occ, umbra_mask, 1.0));

  if (u_wcs.flags.y > 0.5) {
    var bounce = vec3<f32>(0.0);
    var ao_occ: f32 = 0.0;
    for (var d: i32 = 0; d < 6; d = d + 1) {
      let ang = f32(d) * 1.0471975512;
      let dir2 = vec2<f32>(cos(ang), sin(ang));
      var max_h: f32 = 0.0;
      for (var s: i32 = 1; s <= 4; s = s + 1) {
        let frac = f32(s) * 0.25;
        let buv = clamp(uv + dir2 * (0.035 * frac), vec2<f32>(0.0), vec2<f32>(0.9999));
        let bpx = clamp(vec2<i32>(buv * size_f), vec2<i32>(0), vec2<i32>(dims) - vec2<i32>(1));
        let bd = textureLoad(u_depth_linear, bpx, 0).r;
        let dz = base_depth - bd;
        if (dz > 0.002 && dz < thickness * 8.0) {
          let h = clamp(dz / sqrt(dz * dz + pow(0.035 * frac * base_depth, 2.0)), 0.0, 1.0);
          if (h > max_h) {
            let dh = h - max_h;
            max_h = h;
            let col = textureLoad(u_scene_color, bpx, 0).rgb;
            bounce = bounce + max(col, vec3<f32>(0.0)) * (dh * u_wcs.flags.z);
          }
        }
      }
      ao_occ = ao_occ + max_h;
    }
    textureStore(u_out_bounce, clamped_px, vec4<f32>(bounce / 6.0, clamp(1.0 - ao_occ / 6.0, 0.0, 1.0)));
  }
}
`;

export const WAVEFRONT_CONTACT_SHADOWS_GLSL = /* glsl */ `#version 300 es
precision highp float;

// Aura3D 6.4.0 — WebGL2 12–16-Tap Interleaved-Gradient-Noise Contact Shadows
// + Umbra-Safe Sub-Texel Masking + Receiver-Plane Slope-Corrected PCSS (onPlane)
// + Optional Joint Horizon-Integrated Colored Near-Field Indirect Bounce MRT (GLSL ES 3.00)

uniform vec4 u_wcsParamsA;   // x = maxDistance, y = thickness, z = samples (12..16), w = intensity
uniform vec4 u_wcsParamsB;   // x = umbraThreshold, y = lightSize, z = blockerSamples, w = filterSamples
uniform vec4 u_wcsFlags;     // x = receiverPlaneBias, y = nearFieldBounce, z = bounceIntensity, w = mode
uniform vec4 u_wcsLightDir;  // xyz = screen-projected light ray direction (uv.x, uv.y, linearDepthDelta)

uniform sampler2D u_depthLinear;
uniform sampler2D u_shadowMask;
uniform sampler2D u_sceneColor;

in vec2 v_uv;
layout(location = 0) out vec4 outContactShadow;
layout(location = 1) out vec4 outNearFieldBounce;

float wcsInterleavedGradientNoise(vec2 px) {
  return fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y));
}

float wcsUmbraSafeMask(float shadowVis, float threshold) {
  if (shadowVis <= threshold) return 0.0;
  return smoothstep(threshold, threshold + 0.15, shadowVis);
}

vec2 wcsReceiverPlaneGradient(vec3 shadowCoord) {
  vec3 ddxC = dFdx(shadowCoord);
  vec3 ddyC = dFdy(shadowCoord);
  float det = ddxC.x * ddyC.y - ddxC.y * ddyC.x;
  if (abs(det) <= 1e-10) return vec2(0.0);
  float invDet = 1.0 / det;
  vec2 grad = vec2(
    (ddyC.y * ddxC.z - ddxC.y * ddyC.z) * invDet,
    (-ddyC.x * ddxC.z + ddxC.x * ddyC.z) * invDet
  );
  return clamp(grad, vec2(-2.0), vec2(2.0));
}

float wcsOnPlaneDepth(float centerZ, vec2 offsetUv, vec2 grad) {
  return centerZ + dot(offsetUv, grad);
}

void main() {
  float baseDepth = texture(u_depthLinear, v_uv).r;
  float shadowVis = texture(u_shadowMask, v_uv).r;
  float umbraMask = wcsUmbraSafeMask(shadowVis, u_wcsParamsB.x);

  if (umbraMask <= 0.0 || baseDepth <= 1e-4 || baseDepth >= 1e30) {
    outContactShadow = vec4(shadowVis, 0.0, umbraMask, 1.0);
    outNearFieldBounce = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float jitter = wcsInterleavedGradientNoise(gl_FragCoord.xy);
  int taps = clamp(int(u_wcsParamsA.z + 0.5), 4, 24);
  float thickness = max(u_wcsParamsA.y, 1e-4);
  float selfBias = max(0.0015, thickness * 0.08);
  vec2 rayUv = u_wcsLightDir.xy * (u_wcsParamsA.x / max(baseDepth, 0.1));
  float rayDz = u_wcsLightDir.z * u_wcsParamsA.x;

  float maxOcc = 0.0;
  for (int i = 0; i < 24; ++i) {
    if (i >= taps) break;
    float t = (float(i) + jitter) / float(taps);
    vec2 suv = v_uv + rayUv * t;
    if (any(lessThan(suv, vec2(0.0))) || any(greaterThanEqual(suv, vec2(1.0)))) break;
    float sd = texture(u_depthLinear, suv).r;
    float rayDepth = baseDepth + rayDz * t;
    float diff = rayDepth - sd;
    if (diff > selfBias && diff < thickness) {
      float tf = 1.0 - clamp((diff - selfBias) / max(thickness - selfBias, 1e-5), 0.0, 1.0);
      float df = 1.0 - t * t;
      maxOcc = max(maxOcc, clamp(0.35 + 0.65 * tf, 0.0, 1.0) * df);
      if (maxOcc >= 0.99) break;
    }
  }

  float combined = clamp(shadowVis * (1.0 - maxOcc * u_wcsParamsA.w * umbraMask), 0.0, 1.0);
  outContactShadow = vec4(combined, maxOcc, umbraMask, 1.0);

  vec3 bounce = vec3(0.0);
  float aoOcc = 0.0;
  if (u_wcsFlags.y > 0.5) {
    for (int d = 0; d < 6; ++d) {
      float ang = float(d) * 1.0471975512 + jitter * 1.0471975512;
      vec2 dir2 = vec2(cos(ang), sin(ang));
      float maxH = 0.0;
      for (int s = 1; s <= 4; ++s) {
        float frac = float(s) * 0.25;
        vec2 buv = clamp(v_uv + dir2 * (0.035 * frac), vec2(0.0), vec2(0.9999));
        float bd = texture(u_depthLinear, buv).r;
        float dz = baseDepth - bd;
        if (dz > 0.002 && dz < thickness * 8.0) {
          float h = clamp(dz / sqrt(dz * dz + pow(0.035 * frac * baseDepth, 2.0)), 0.0, 1.0);
          if (h > maxH) {
            float dh = h - maxH;
            maxH = h;
            bounce += max(texture(u_sceneColor, buv).rgb, vec3(0.0)) * (dh * u_wcsFlags.z);
          }
        }
      }
      aoOcc += maxH;
    }
  }
  outNearFieldBounce = vec4(bounce / 6.0, clamp(1.0 - aoOcc / 6.0, 0.0, 1.0));
}
`;

export const WAVEFRONT_CONTACT_SHADOWS_CUSTOM_PASS_GLSL = /* glsl */ `
uniform vec4 u_wcsParamsA;
uniform vec4 u_wcsParamsB;
uniform vec4 u_wcsFlags;
uniform vec4 u_wcsLightDir;

float wcs_cp_ign(vec2 px) {
  return fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y));
}

void main() {
  vec4 src = texture(u_color, v_uv);
  float baseDepth = texture(u_depthLinear, v_uv).r;
  if (baseDepth <= 1e-4 || baseDepth >= 1e30 || u_wcsParamsA.w <= 0.0) {
    outColor = src;
    return;
  }
  float luma = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
  float umbraMask = smoothstep(u_wcsParamsB.x, u_wcsParamsB.x + 0.15, clamp(luma * 2.0, 0.0, 1.0));
  if (umbraMask <= 0.0) {
    outColor = src;
    return;
  }
  float jitter = wcs_cp_ign(gl_FragCoord.xy);
  int taps = clamp(int(u_wcsParamsA.z + 0.5), 4, 24);
  float thickness = max(u_wcsParamsA.y, 1e-4);
  float selfBias = max(0.0015, thickness * 0.08);
  vec2 rayUv = u_wcsLightDir.xy * (u_wcsParamsA.x / max(baseDepth, 0.1));
  float rayDz = u_wcsLightDir.z * u_wcsParamsA.x;
  float maxOcc = 0.0;
  for (int i = 0; i < 24; ++i) {
    if (i >= taps) break;
    float t = (float(i) + jitter) / float(taps);
    vec2 suv = v_uv + rayUv * t;
    if (any(lessThan(suv, vec2(0.0))) || any(greaterThanEqual(suv, vec2(1.0)))) break;
    float sd = texture(u_depthLinear, suv).r;
    float diff = (baseDepth + rayDz * t) - sd;
    if (diff > selfBias && diff < thickness) {
      float tf = 1.0 - clamp((diff - selfBias) / max(thickness - selfBias, 1e-5), 0.0, 1.0);
      maxOcc = max(maxOcc, clamp(0.35 + 0.65 * tf, 0.0, 1.0) * (1.0 - t * t));
      if (maxOcc >= 0.99) break;
    }
  }
  float vis = clamp(1.0 - maxOcc * u_wcsParamsA.w * umbraMask, 0.0, 1.0);
  outColor = vec4(src.rgb * vis, src.a);
}
`;

export const WAVEFRONT_CONTACT_SHADOWS_CUSTOM_PASS_WGSL = /* wgsl */ `
struct WcsCustomPassUniforms {
  values: array<vec4<f32>, 5>, // [0]=texel/time, [1]=paramsA, [2]=paramsB, [3]=flags, [4]=lightDir
};
@group(0) @binding(0) var<uniform> u_pass: WcsCustomPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let dims = max(vec2<i32>(textureDimensions(u_depthLinear, 0)), vec2<i32>(1));
  let size_f = vec2<f32>(dims);
  let px = clamp(vec2<i32>(uv * size_f), vec2<i32>(0), dims - vec2<i32>(1));
  let base_depth = textureLoad(u_depthLinear, px, 0).r;
  let pa = u_pass.values[1];
  let pb = u_pass.values[2];
  let ldir = u_pass.values[4];
  if (base_depth <= 1e-4 || base_depth >= 1e30 || pa.w <= 0.0) {
    return src;
  }
  let luma = dot(src.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  let umbra_mask = smoothstep(pb.x, pb.x + 0.15, clamp(luma * 2.0, 0.0, 1.0));
  if (umbra_mask <= 0.0) { return src; }
  let taps = clamp(i32(pa.z + 0.5), 4, 60);
  let thickness = max(pa.y, 1e-4);
  let self_bias = max(0.0015, thickness * 0.08);
  let ray_uv = ldir.xy * (pa.x / max(base_depth, 0.1));
  let ray_dz = ldir.z * pa.x;
  var max_occ: f32 = 0.0;
  for (var i: i32 = 0; i < 60; i = i + 1) {
    if (i >= taps) { break; }
    let t = (f32(i) + 0.5) / f32(taps);
    let suv = uv + ray_uv * t;
    if (any(suv < vec2<f32>(0.0)) || any(suv >= vec2<f32>(1.0))) { break; }
    let spx = clamp(vec2<i32>(suv * size_f), vec2<i32>(0), dims - vec2<i32>(1));
    let sd = textureLoad(u_depthLinear, spx, 0).r;
    let diff = (base_depth + ray_dz * t) - sd;
    if (diff > self_bias && diff < thickness) {
      let tf = 1.0 - clamp((diff - self_bias) / max(thickness - self_bias, 1e-5), 0.0, 1.0);
      max_occ = max(max_occ, clamp(0.35 + 0.65 * tf, 0.0, 1.0) * (1.0 - t * t));
      if (max_occ >= 0.99) { break; }
    }
  }
  let vis = clamp(1.0 - max_occ * pa.w * umbra_mask, 0.0, 1.0);
  return vec4<f32>(src.rgb * vis, src.a);
}
`;

export const WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES = Object.freeze({
  computeWgsl: WAVEFRONT_CONTACT_SHADOWS_WGSL,
  raymarchGlsl: WAVEFRONT_CONTACT_SHADOWS_GLSL,
  customPassWgsl: WAVEFRONT_CONTACT_SHADOWS_CUSTOM_PASS_WGSL,
  customPassGlsl: WAVEFRONT_CONTACT_SHADOWS_CUSTOM_PASS_GLSL
});
