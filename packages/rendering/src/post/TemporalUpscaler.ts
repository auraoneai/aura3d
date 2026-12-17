/**
 * Aura3D 6.4.0 — Dual-Backend Temporal & Spatial Upscaling Suite (WP-01).
 *
 * Implements five native dual-backend (WebGPU WGSL + WebGL2 GLSL ES 3.00) upscalers
 * plus a zero-allocation `p95-120`-compatible dynamic resolution controller:
 *  - `fsr3-webgpu`: WebGPU compute motion-vector reprojection, reactive mask, depth
 *    disocclusion rejection, Lanczos-2 accumulation & 5-tap RCAS sharpening.
 *  - `taau`: Dual-backend Temporal Anti-Aliasing & Upsampling with Halton(2, 3)
 *    sub-pixel jitter, **5-tap optimized Catmull-Rom bicubic history reconstruction**
 *    (dropping the 4 tiny corner taps for crisp foliage panning at ~half 9-tap
 *    bandwidth), and Karis-weighted YCoCg neighborhood AABB variance clamping.
 *  - `fsr1`: Pure spatial 12-tap EASU (Edge-Adaptive Spatial Upsampling) +
 *    5-tap RCAS (Robust Contrast-Adaptive Sharpening) — zero motion vectors required.
 *  - `sgsr1`: Qualcomm Snapdragon GSR 1.0-style single-pass mobile spatial upscaler.
 *  - `sgsr2`: Qualcomm Snapdragon GSR 2.0-style 2-pass mobile temporal upscaler
 *    (Pass 1 convert/velocity-dilation + Pass 2 temporal reconstruction).
 *
 * Zero top-level side effects, zero steady-frame allocations, and 0 B minimal
 * WebGL2 startup impact.
 *
 * Permissive Attribution (clean-room dual-backend ports):
 * - AMD FidelityFX FSR 1.0 (EASU/RCAS) & FSR 3 temporal architecture (MIT License).
 * - Qualcomm Snapdragon Game Super Resolution (SGSR 1 & SGSR 2) algorithms (BSD-3-Clause).
 * - 5-tap optimized Catmull-Rom bicubic reconstruction (Jorge Jimenez / MJP, MIT/CC0).
 */

export type UpscalerMode = "auto" | "fsr3-webgpu" | "taau" | "fsr1" | "sgsr1" | "sgsr2";
export type ResolvedUpscalerMode = Exclude<UpscalerMode, "auto">;
export type UpscalerBackendKind = "webgpu" | "webgl2";
export type UpscalerPostInput = "color" | "depth";

export interface DynamicScaleOptions {
  /** Target frame rate in frames per second (e.g. 60 or 120). Must be finite in (0, 1000]. */
  readonly targetFps: number;
  /** Minimum dynamic render scale in [0.5, 1.0] (default 0.5). */
  readonly minScale?: number;
  /** Maximum dynamic render scale in [0.5, 1.0] (default 1.0). */
  readonly maxScale?: number;
  /** Consecutive over-budget frames required before stepping down (default 30). */
  readonly hysteresisDownFrames?: number;
  /** Consecutive under-budget frames required before stepping up (default 120). */
  readonly hysteresisUpFrames?: number;
  /** Scale step increment in [0.01, 0.25] (default 0.05). */
  readonly step?: number;
  /** Rolling p95 frame-time window size in [16, 240] (default 120, matching `p95-120`). */
  readonly p95WindowSize?: number;
}

export interface NormalizedDynamicScaleOptions {
  readonly targetFps: number;
  readonly targetFrameMs: number;
  readonly minScale: number;
  readonly maxScale: number;
  readonly hysteresisDownFrames: number;
  readonly hysteresisUpFrames: number;
  readonly step: number;
  readonly p95WindowSize: number;
}

export interface TemporalUpscalerOptions {
  /** Upscaler mode (`"auto"` resolves by backend/mobile/motion-vector capability). */
  readonly mode?: UpscalerMode;
  /** Static or initial internal render scale in [0.5, 1.0] (default 0.67). */
  readonly scale?: number;
  /** RCAS / directional sharpening strength in [0, 1] (default 0.25). */
  readonly sharpness?: number;
  /** Optional rolling p95 dynamic resolution scaler. */
  readonly dynamicScale?: DynamicScaleOptions;
  /** Enable reactive mask suppression for VFX/water/emissives (default true). */
  readonly reactiveMask?: boolean;
  /** Initial render resolution [width, height] (default derived from scale * outputSize). */
  readonly renderSize?: readonly [number, number];
  /** Initial output display resolution [width, height] (default [1920, 1080]). */
  readonly outputSize?: readonly [number, number];
  /** Relative linear-depth disocclusion rejection threshold in (0, 1] (default 0.1). */
  readonly depthDisocclusionThreshold?: number;
  /** YCoCg neighborhood AABB variance clamp gamma in [0.25, 4.0] (default 1.0). */
  readonly varianceGamma?: number;
  /** Minimum temporal feedback weight in [0, 0.99] (default 0.85). */
  readonly feedbackMin?: number;
  /** Maximum temporal feedback weight in [0, 0.99] (default 0.96). */
  readonly feedbackMax?: number;
  /** Halton(2, 3) jitter sequence length in [4, 64] (default 16). */
  readonly jitterLength?: number;
}

export interface NormalizedTemporalUpscalerOptions {
  readonly mode: UpscalerMode;
  readonly scale: number;
  readonly sharpness: number;
  readonly dynamicScale: NormalizedDynamicScaleOptions | null;
  readonly reactiveMask: boolean;
  readonly renderSize: readonly [number, number];
  readonly outputSize: readonly [number, number];
  readonly depthDisocclusionThreshold: number;
  readonly varianceGamma: number;
  readonly feedbackMin: number;
  readonly feedbackMax: number;
  readonly jitterLength: number;
}

export interface UpscalerCapabilities {
  readonly backend?: UpscalerBackendKind;
  readonly hasCompute?: boolean;
  readonly mobile?: boolean;
  readonly hasMotionVectors?: boolean;
}

export interface UpscalerShaderBundle {
  readonly mode: ResolvedUpscalerMode;
  readonly temporal: boolean;
  readonly order: "before-tonemap";
  readonly inputs: readonly UpscalerPostInput[];
  /** Standalone GLSL ES 3.00 fragment shader (`#version 300 es`). */
  readonly glsl: string;
  /** Fragment body for Aura3D `effects.shaderPass` (`customPassFragmentSource` prepends prelude). */
  readonly fragmentBodyGlsl: string;
  /** Native WebGPU WGSL fragment shader matching `runWebGPUFullscreenPass` (`@binding(0..2|3)`). */
  readonly wgsl: string;
  /** Native WebGPU WGSL compute shader (`@compute @workgroup_size(8, 8, 1)`) when compute-accelerated. */
  readonly computeWgsl?: string;
  /** Optional multi-pass stage shaders (e.g. FSR1 EASU/RCAS, TAAU full temporal resolve, SGSR2 convert/upscale). */
  readonly stages?: Readonly<Record<string, { readonly glsl: string; readonly wgsl: string; readonly computeWgsl?: string }>>;
  readonly defaultUniforms: Readonly<Record<string, readonly number[]>>;
}

export interface TemporalUpscalerFrameState {
  readonly frameIndex: number;
  readonly activeMode: ResolvedUpscalerMode;
  readonly scale: number;
  readonly renderWidth: number;
  readonly renderHeight: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly jitterPxX: number;
  readonly jitterPxY: number;
  readonly jitterUvX: number;
  readonly jitterUvY: number;
  readonly historyValid: boolean;
  /** Preallocated 16-float (4x vec4) aligned uniform buffer matching WGSL/GLSL slots. */
  readonly uniformBuffer: Float32Array;
}

export const VALID_UPSCALER_MODES: readonly UpscalerMode[] = Object.freeze([
  "auto",
  "fsr3-webgpu",
  "taau",
  "fsr1",
  "sgsr1",
  "sgsr2"
]);

export const RESOLVED_UPSCALER_MODES: readonly ResolvedUpscalerMode[] = Object.freeze([
  "fsr3-webgpu",
  "taau",
  "fsr1",
  "sgsr1",
  "sgsr2"
]);

export const UPSCALER_MIN_SCALE = 0.5;
export const UPSCALER_MAX_SCALE = 1.0;

function assertFiniteRange(value: number, name: string, min: number, max: number, minExclusive = false): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`TemporalUpscaler: "${name}" must be a finite number (received ${String(value)}).`);
  }
  if ((minExclusive ? value <= min : value < min) || value > max) {
    const bracket = minExclusive ? `(${min}, ${max}]` : `[${min}, ${max}]`;
    throw new RangeError(`TemporalUpscaler: "${name}" must be in ${bracket} (received ${value}).`);
  }
  return value;
}

function assertPositiveIntRange(value: number, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`TemporalUpscaler: "${name}" must be an integer in [${min}, ${max}] (received ${String(value)}).`);
  }
  return value;
}

function assertSizePair(pair: readonly [number, number], name: string): readonly [number, number] {
  if (!Array.isArray(pair) || pair.length !== 2) {
    throw new RangeError(`TemporalUpscaler: "${name}" must be a [width, height] pair.`);
  }
  const w = pair[0];
  const h = pair[1];
  if (typeof w !== "number" || !Number.isFinite(w) || w < 1 || typeof h !== "number" || !Number.isFinite(h) || h < 1) {
    throw new RangeError(`TemporalUpscaler: "${name}" dimensions must be finite and >= 1 (received [${String(w)}, ${String(h)}]).`);
  }
  return Object.freeze([Math.round(w), Math.round(h)] as const);
}

/**
 * Validates and normalizes `TemporalUpscalerOptions`, throwing `RangeError` on any
 * invalid mode, scale, sharpness, targetFps, or hysteresis bound.
 */
export function validateUpscalerOptions(
  options: TemporalUpscalerOptions = {}
): NormalizedTemporalUpscalerOptions {
  if (typeof options !== "object" || options === null) {
    throw new RangeError("TemporalUpscaler: options must be an object.");
  }
  const mode = options.mode ?? "auto";
  if (!VALID_UPSCALER_MODES.includes(mode)) {
    throw new RangeError(
      `TemporalUpscaler: unsupported mode "${String(mode)}". Expected ${VALID_UPSCALER_MODES.join(" | ")}.`
    );
  }
  const scale = assertFiniteRange(options.scale ?? 0.67, "scale", UPSCALER_MIN_SCALE, UPSCALER_MAX_SCALE);
  const sharpness = assertFiniteRange(options.sharpness ?? 0.25, "sharpness", 0, 1);

  if (options.reactiveMask !== undefined && typeof options.reactiveMask !== "boolean") {
    throw new RangeError(`TemporalUpscaler: "reactiveMask" must be a boolean.`);
  }
  const reactiveMask = options.reactiveMask ?? true;

  let dynamicScale: NormalizedDynamicScaleOptions | null = null;
  if (options.dynamicScale !== undefined) {
    if (typeof options.dynamicScale !== "object" || options.dynamicScale === null) {
      throw new RangeError(`TemporalUpscaler: "dynamicScale" must be an object.`);
    }
    const targetFps = assertFiniteRange(options.dynamicScale.targetFps, "dynamicScale.targetFps", 0, 1000, true);
    const minScale = assertFiniteRange(options.dynamicScale.minScale ?? UPSCALER_MIN_SCALE, "dynamicScale.minScale", UPSCALER_MIN_SCALE, UPSCALER_MAX_SCALE);
    const maxScale = assertFiniteRange(options.dynamicScale.maxScale ?? UPSCALER_MAX_SCALE, "dynamicScale.maxScale", UPSCALER_MIN_SCALE, UPSCALER_MAX_SCALE);
    if (minScale > maxScale) {
      throw new RangeError(
        `TemporalUpscaler: "dynamicScale.minScale" (${minScale}) must be <= "dynamicScale.maxScale" (${maxScale}).`
      );
    }
    const hysteresisDownFrames = assertPositiveIntRange(
      options.dynamicScale.hysteresisDownFrames ?? 30,
      "dynamicScale.hysteresisDownFrames",
      1,
      600
    );
    const hysteresisUpFrames = assertPositiveIntRange(
      options.dynamicScale.hysteresisUpFrames ?? 120,
      "dynamicScale.hysteresisUpFrames",
      1,
      1200
    );
    const step = assertFiniteRange(options.dynamicScale.step ?? 0.05, "dynamicScale.step", 0.01, 0.25);
    const p95WindowSize = assertPositiveIntRange(
      options.dynamicScale.p95WindowSize ?? 120,
      "dynamicScale.p95WindowSize",
      16,
      240
    );
    dynamicScale = Object.freeze({
      targetFps,
      targetFrameMs: 1000 / targetFps,
      minScale,
      maxScale,
      hysteresisDownFrames,
      hysteresisUpFrames,
      step,
      p95WindowSize
    });
  }

  const outputSize = options.outputSize ? assertSizePair(options.outputSize, "outputSize") : Object.freeze([1920, 1080] as const);
  const renderSize = options.renderSize
    ? assertSizePair(options.renderSize, "renderSize")
    : Object.freeze([
        Math.max(1, Math.round(outputSize[0] * scale)),
        Math.max(1, Math.round(outputSize[1] * scale))
      ] as const);

  const depthDisocclusionThreshold = assertFiniteRange(
    options.depthDisocclusionThreshold ?? 0.1,
    "depthDisocclusionThreshold",
    0,
    1,
    true
  );
  const varianceGamma = assertFiniteRange(options.varianceGamma ?? 1.0, "varianceGamma", 0.25, 4.0);
  const feedbackMin = assertFiniteRange(options.feedbackMin ?? 0.85, "feedbackMin", 0, 0.99);
  const feedbackMax = assertFiniteRange(options.feedbackMax ?? 0.96, "feedbackMax", 0, 0.99);
  if (feedbackMin > feedbackMax) {
    throw new RangeError(`TemporalUpscaler: "feedbackMin" (${feedbackMin}) must be <= "feedbackMax" (${feedbackMax}).`);
  }
  const jitterLength = assertPositiveIntRange(options.jitterLength ?? 16, "jitterLength", 4, 64);

  return Object.freeze({
    mode,
    scale,
    sharpness,
    dynamicScale,
    reactiveMask,
    renderSize,
    outputSize,
    depthDisocclusionThreshold,
    varianceGamma,
    feedbackMin,
    feedbackMax,
    jitterLength
  });
}

/**
 * Resolves `"auto"` (or validates an explicit mode) against runtime capabilities.
 * When `"fsr3-webgpu"` is explicitly requested on WebGL2 (no compute), degrades
 * deterministically to `"taau"` rather than silently no-oping.
 */
export function resolveUpscalerMode(
  mode: UpscalerMode = "auto",
  capabilities: UpscalerCapabilities = {}
): ResolvedUpscalerMode {
  if (!VALID_UPSCALER_MODES.includes(mode)) {
    throw new RangeError(
      `TemporalUpscaler: unsupported mode "${String(mode)}". Expected ${VALID_UPSCALER_MODES.join(" | ")}.`
    );
  }
  const backend = capabilities.backend ?? "webgpu";
  const hasCompute = capabilities.hasCompute ?? backend === "webgpu";
  const mobile = capabilities.mobile ?? false;
  const hasMotionVectors = capabilities.hasMotionVectors ?? true;

  if (mode === "auto") {
    if (mobile) {
      return hasMotionVectors ? "sgsr2" : "sgsr1";
    }
    if (backend === "webgpu" && hasCompute && hasMotionVectors) {
      return "fsr3-webgpu";
    }
    return hasMotionVectors ? "taau" : "fsr1";
  }

  if (mode === "fsr3-webgpu" && (backend === "webgl2" || !hasCompute)) {
    return hasMotionVectors ? "taau" : "fsr1";
  }
  return mode;
}

/* ========================================================================== */
/* Halton(2, 3) Sub-Pixel Jitter & 5-Tap Catmull-Rom Reference Math           */
/* ========================================================================== */

/** Radical inverse in `base` for 1-based Halton index, returning a value in `[0, 1)`. */
export function halton(index: number, base: number): number {
  if (!Number.isInteger(index) || index < 1) {
    throw new RangeError(`halton: index must be a positive integer (received ${String(index)}).`);
  }
  if (!Number.isInteger(base) || base < 2) {
    throw new RangeError(`halton: base must be an integer >= 2 (received ${String(base)}).`);
  }
  let result = 0;
  let invBase = 1 / base;
  let i = index;
  while (i > 0) {
    result += invBase * (i % base);
    i = Math.floor(i / base);
    invBase /= base;
  }
  return result;
}

/**
 * Computes Halton(2, 3) sub-pixel jitter in `[-0.5, +0.5)` texels directly into a
 * preallocated `Float32Array` (0 allocations on steady frames).
 */
export function computeHaltonJitterInto(
  frameIndex: number,
  jitterLength: number,
  out: Float32Array,
  offset = 0
): Float32Array {
  const len = Math.max(4, Math.min(64, Math.trunc(jitterLength)));
  const safeFrame = Number.isFinite(frameIndex) ? Math.abs(Math.trunc(frameIndex)) : 0;
  const phase = (safeFrame % len) + 1;
  out[offset] = halton(phase, 2) - 0.5;
  out[offset + 1] = halton(phase, 3) - 0.5;
  return out;
}

/** Convenience tuple returning Halton(2, 3) sub-pixel jitter in `[-0.5, +0.5)` texels. */
export function computeHaltonJitter(frameIndex: number, jitterLength = 16): readonly [number, number] {
  const len = Math.max(4, Math.min(64, Math.trunc(jitterLength)));
  const safeFrame = Number.isFinite(frameIndex) ? Math.abs(Math.trunc(frameIndex)) : 0;
  const phase = (safeFrame % len) + 1;
  return [halton(phase, 2) - 0.5, halton(phase, 3) - 0.5] as const;
}

/** FSR2/FSR3/TAAU recommended Halton phase count `ceil(8 * (outputWidth / renderWidth)^2)` clamped to [8, 64]. */
export function recommendedJitterPhaseCount(renderWidth: number, outputWidth: number): number {
  if (!Number.isFinite(renderWidth) || renderWidth <= 0 || !Number.isFinite(outputWidth) || outputWidth <= 0) {
    throw new RangeError("recommendedJitterPhaseCount: widths must be finite positive numbers.");
  }
  const ratio = Math.max(1, outputWidth / renderWidth);
  return Math.min(64, Math.max(8, Math.ceil(8 * ratio * ratio)));
}

/**
 * Applies sub-pixel camera jitter `(jitterPxX, jitterPxY)` in render texels to a
 * column-major 4x4 projection matrix (perspective `[8, 9]` or orthographic `[12, 13]`).
 * Writes into `out` when provided so steady-frame camera jitter performs 0 allocations.
 */
export function applyJitterToProjectionMatrix(
  projMatrix: ArrayLike<number>,
  jitterPxX: number,
  jitterPxY: number,
  renderWidth: number,
  renderHeight: number,
  out?: Float32Array
): Float32Array {
  if (projMatrix.length < 16) {
    throw new RangeError(`applyJitterToProjectionMatrix: expected 16-element matrix (received ${projMatrix.length}).`);
  }
  if (!Number.isFinite(jitterPxX) || !Number.isFinite(jitterPxY)) {
    throw new RangeError("applyJitterToProjectionMatrix: jitter offsets must be finite.");
  }
  if (!Number.isFinite(renderWidth) || renderWidth <= 0 || !Number.isFinite(renderHeight) || renderHeight <= 0) {
    throw new RangeError("applyJitterToProjectionMatrix: render dimensions must be finite positive numbers.");
  }
  const dst = out && out.length >= 16 ? out : new Float32Array(16);
  for (let i = 0; i < 16; i += 1) {
    dst[i] = projMatrix[i]!;
  }
  const dx = (2 * jitterPxX) / renderWidth;
  const dy = (2 * jitterPxY) / renderHeight;
  const isOrtho = Math.abs(dst[15]! - 1) < 1e-4 && Math.abs(dst[11]!) < 1e-4;
  if (isOrtho) {
    dst[12] = dst[12]! + dx;
    dst[13] = dst[13]! + dy;
  } else {
    dst[8] = dst[8]! + dx;
    dst[9] = dst[9]! + dy;
  }
  return dst;
}

/**
 * Pure CPU reference for the **5-tap optimized Catmull-Rom bicubic** kernel
 * (Jorge Jimenez / MJP: drops the 4 tiny corner taps of the 9-tap bilinear Catmull-Rom
 * filter, cutting history reconstruction bandwidth nearly in half while preserving
 * negative sharpening sidelobes for crisp foliage panning).
 *
 * Writes normalized `[wTop, wLeft, wCenter, wRight, wBottom]` into `out` (length >= 5).
 */
export function computeCatmullRom5TapWeights(
  fx: number,
  fy: number,
  out?: Float32Array
): Float32Array {
  const fX = Math.min(1, Math.max(0, Number.isFinite(fx) ? fx : 0));
  const fY = Math.min(1, Math.max(0, Number.isFinite(fy) ? fy : 0));
  const w0x = fX * (-0.5 + fX * (1.0 - 0.5 * fX));
  const w1x = 1.0 + fX * fX * (-2.5 + 1.5 * fX);
  const w2x = fX * (0.5 + fX * (2.0 - 1.5 * fX));
  const w3x = fX * fX * (-0.5 + 0.5 * fX);
  const w12x = w1x + w2x;

  const w0y = fY * (-0.5 + fY * (1.0 - 0.5 * fY));
  const w1y = 1.0 + fY * fY * (-2.5 + 1.5 * fY);
  const w2y = fY * (0.5 + fY * (2.0 - 1.5 * fY));
  const w3y = fY * fY * (-0.5 + 0.5 * fY);
  const w12y = w1y + w2y;

  const top = w12x * w0y;
  const left = w0x * w12y;
  const center = w12x * w12y;
  const right = w3x * w12y;
  const bottom = w12x * w3y;
  const invSum = 1 / Math.max(top + left + center + right + bottom, 1e-6);

  const dst = out && out.length >= 5 ? out : new Float32Array(5);
  dst[0] = top * invSum;
  dst[1] = left * invSum;
  dst[2] = center * invSum;
  dst[3] = right * invSum;
  dst[4] = bottom * invSum;
  return dst;
}

/* ========================================================================== */
/* DynamicResolutionController (p95-120 Compatible, Zero Steady Allocations)  */
/* ========================================================================== */

/** In-place insertion sort on `buf[0..count-1]` (zero heap allocations, O(N) on smooth frame traces). */
function sortFloat32InPlace(buf: Float32Array, count: number): void {
  for (let i = 1; i < count; i += 1) {
    const key = buf[i]!;
    let j = i - 1;
    while (j >= 0 && buf[j]! > key) {
      buf[j + 1] = buf[j]!;
      j -= 1;
    }
    buf[j + 1] = key;
  }
}

function roundScale(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Rolling `p95-120`-compatible dynamic resolution scaler with asymmetric hysteresis.
 * All ring buffers and percentile scratch buffers are preallocated in the constructor
 * so `recordFrame(...)` performs 0 heap allocations on steady frames.
 */
export class DynamicResolutionController {
  readonly targetFps: number;
  readonly targetFrameMs: number;
  readonly minScale: number;
  readonly maxScale: number;
  readonly hysteresisDownFrames: number;
  readonly hysteresisUpFrames: number;
  readonly step: number;
  readonly windowSize: number;

  private readonly ring: Float32Array;
  private readonly sortScratch: Float32Array;
  private ringHead = 0;
  private count = 0;
  private scaleValue: number;
  private cachedP95Ms = 0;
  private overBudgetStreak = 0;
  private underBudgetStreak = 0;

  static readonly DOWN_THRESHOLD_FACTOR = 1.08;
  static readonly UP_THRESHOLD_FACTOR = 0.82;

  constructor(options: DynamicScaleOptions, initialScale?: number) {
    if (typeof options !== "object" || options === null) {
      throw new RangeError("DynamicResolutionController: options must be an object.");
    }
    this.targetFps = assertFiniteRange(options.targetFps, "targetFps", 0, 1000, true);
    this.targetFrameMs = 1000 / this.targetFps;
    this.minScale = assertFiniteRange(options.minScale ?? UPSCALER_MIN_SCALE, "minScale", UPSCALER_MIN_SCALE, UPSCALER_MAX_SCALE);
    this.maxScale = assertFiniteRange(options.maxScale ?? UPSCALER_MAX_SCALE, "maxScale", UPSCALER_MIN_SCALE, UPSCALER_MAX_SCALE);
    if (this.minScale > this.maxScale) {
      throw new RangeError(`DynamicResolutionController: minScale (${this.minScale}) must be <= maxScale (${this.maxScale}).`);
    }
    this.hysteresisDownFrames = assertPositiveIntRange(options.hysteresisDownFrames ?? 30, "hysteresisDownFrames", 1, 600);
    this.hysteresisUpFrames = assertPositiveIntRange(options.hysteresisUpFrames ?? 120, "hysteresisUpFrames", 1, 1200);
    this.step = assertFiniteRange(options.step ?? 0.05, "step", 0.01, 0.25);
    this.windowSize = assertPositiveIntRange(options.p95WindowSize ?? 120, "p95WindowSize", 16, 240);

    const start = initialScale !== undefined
      ? assertFiniteRange(initialScale, "initialScale", UPSCALER_MIN_SCALE, UPSCALER_MAX_SCALE)
      : this.maxScale;
    this.scaleValue = Math.min(this.maxScale, Math.max(this.minScale, start));

    // Preallocated scratch memory — zero steady-frame allocations.
    this.ring = new Float32Array(this.windowSize);
    this.sortScratch = new Float32Array(this.windowSize);
  }

  get currentScale(): number {
    return this.scaleValue;
  }

  get p95FrameMs(): number {
    return this.cachedP95Ms;
  }

  get sampleCount(): number {
    return this.count;
  }

  /**
   * Feeds one frame timing sample (`gpuMs` wins when finite and > 0, else `frameMs`).
   * Ignores tab-background / stall spikes (> 250 ms) so transient pauses never crash scale.
   * Performs 0 heap allocations.
   */
  recordFrame(frameMs: number, gpuMs?: number | null): number {
    const measured = gpuMs !== undefined && gpuMs !== null && Number.isFinite(gpuMs) && gpuMs > 0
      ? gpuMs
      : frameMs;
    if (!Number.isFinite(measured) || measured <= 0 || measured > 250) {
      return this.scaleValue;
    }

    this.ring[this.ringHead] = measured;
    this.ringHead = (this.ringHead + 1) % this.windowSize;
    if (this.count < this.windowSize) {
      this.count += 1;
    }

    // Nearest-rank p95 into preallocated sortScratch (0 allocations).
    const n = this.count;
    for (let i = 0; i < n; i += 1) {
      this.sortScratch[i] = this.ring[i]!;
    }
    sortFloat32InPlace(this.sortScratch, n);
    const p95Idx = Math.min(n - 1, Math.max(0, Math.ceil(0.95 * n) - 1));
    this.cachedP95Ms = this.sortScratch[p95Idx]!;

    const downThreshold = this.targetFrameMs * DynamicResolutionController.DOWN_THRESHOLD_FACTOR;
    const upThreshold = this.targetFrameMs * DynamicResolutionController.UP_THRESHOLD_FACTOR;

    // Require BOTH instantaneous sample and rolling p95 agreement for smooth hysteresis.
    if (measured > downThreshold && this.cachedP95Ms > downThreshold) {
      this.overBudgetStreak += 1;
      this.underBudgetStreak = 0;
      if (this.overBudgetStreak >= this.hysteresisDownFrames) {
        if (this.scaleValue > this.minScale) {
          this.scaleValue = Math.max(this.minScale, roundScale(this.scaleValue - this.step));
        }
        this.overBudgetStreak = 0;
      }
    } else if (measured < upThreshold && this.cachedP95Ms < upThreshold) {
      this.underBudgetStreak += 1;
      this.overBudgetStreak = 0;
      if (this.underBudgetStreak >= this.hysteresisUpFrames) {
        if (this.scaleValue < this.maxScale) {
          this.scaleValue = Math.min(this.maxScale, roundScale(this.scaleValue + this.step));
        }
        this.underBudgetStreak = 0;
      }
    } else {
      this.overBudgetStreak = 0;
      this.underBudgetStreak = 0;
    }

    return this.scaleValue;
  }

  /** Zero-allocation render dimension helper writing `[renderWidth, renderHeight]` into `out`. */
  computeRenderDimensionsInto(
    outputWidth: number,
    outputHeight: number,
    out: Int32Array | Float32Array,
    offset = 0
  ): void {
    const w = Math.max(1, Math.round(outputWidth));
    const h = Math.max(1, Math.round(outputHeight));
    out[offset] = Math.max(1, Math.round(w * this.scaleValue));
    out[offset + 1] = Math.max(1, Math.round(h * this.scaleValue));
  }

  computeRenderDimensions(outputWidth: number, outputHeight: number): readonly [number, number] {
    const w = Math.max(1, Math.round(outputWidth));
    const h = Math.max(1, Math.round(outputHeight));
    return [
      Math.max(1, Math.round(w * this.scaleValue)),
      Math.max(1, Math.round(h * this.scaleValue))
    ] as const;
  }

  reset(initialScale?: number): void {
    this.ring.fill(0);
    this.sortScratch.fill(0);
    this.ringHead = 0;
    this.count = 0;
    this.cachedP95Ms = 0;
    this.overBudgetStreak = 0;
    this.underBudgetStreak = 0;
    if (initialScale !== undefined) {
      const clamped = assertFiniteRange(initialScale, "initialScale", UPSCALER_MIN_SCALE, UPSCALER_MAX_SCALE);
      this.scaleValue = Math.min(this.maxScale, Math.max(this.minScale, clamped));
    } else {
      this.scaleValue = this.maxScale;
    }
  }
}

/* ========================================================================== */
/* Uniform Packing (Identical GLSL ES 3.00 & WGSL Layout)                     */
/* ========================================================================== */

/**
 * Packs upscaler options into three `vec4` uniforms shared across all 5 modes:
 *  - `u_upParams0`: `[scale, sharpness, reactiveMask ? 1 : 0, depthDisocclusionThreshold]`
 *  - `u_upParams1`: `[renderWidth, renderHeight, outputWidth, outputHeight]`
 *  - `u_upParams2`: `[jitterUvX, jitterUvY, varianceGamma, feedbackMax]`
 * In WGSL `runWebGPUFullscreenPass`, these land at `u_pass.values[1..3]` (`array<vec4<f32>, 4>`).
 */
export function buildUpscalerUniforms(
  options: TemporalUpscalerOptions = {},
  jitterUv: readonly [number, number] = [0, 0]
): Readonly<Record<string, readonly number[]>> {
  const n = validateUpscalerOptions(options);
  return Object.freeze({
    u_upParams0: Object.freeze([n.scale, n.sharpness, n.reactiveMask ? 1 : 0, n.depthDisocclusionThreshold]),
    u_upParams1: Object.freeze([n.renderSize[0], n.renderSize[1], n.outputSize[0], n.outputSize[1]]),
    u_upParams2: Object.freeze([jitterUv[0], jitterUv[1], n.varianceGamma, n.feedbackMax])
  });
}

/* ========================================================================== */
/* Shared GLSL ES 3.00 Standalone Prelude (Matches customPassFragmentSource)  */
/* ========================================================================== */

export const UPSCALER_STANDALONE_GLSL_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform highp sampler2D u_velocity;
uniform highp sampler2D u_previousDepth;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;

/* ========================================================================== */
/* Mode 1: `fsr3-webgpu` (WebGPU Compute + Dual Fragment Pass)                */
/* ========================================================================== */

/**
 * Native WebGPU Compute FSR 3-style temporal upscaler (`@workgroup_size(8, 8, 1)`):
 * - 3x3 closest-depth motion-vector dilation
 * - Reactive mask suppression (`u_reactive.r`)
 * - Linear-depth disocclusion rejection (`u_depth` vs `u_previousDepth`)
 * - Lanczos-2 jittered current accumulation + 5-tap Catmull-Rom history reconstruction
 * - Karis-weighted YCoCg neighborhood variance AABB clamping
 * - Integrated 5-tap RCAS sharpening
 */
export const FSR3_WEBGPU_COMPUTE_WGSL = /* wgsl */ `
struct Fsr3ComputeUniforms {
  // [0]=(scale, sharpness, reactiveFlag, depthThreshold)
  // [1]=(renderW, renderH, outputW, outputH)
  // [2]=(jitterUvX, jitterUvY, varianceGamma, feedbackMax)
  // [3]=(prevJitterUvX, prevJitterUvY, feedbackMin, hasHistory)
  params0: vec4<f32>,
  params1: vec4<f32>,
  params2: vec4<f32>,
  params3: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_fsr3: Fsr3ComputeUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_history: texture_2d<f32>;
@group(0) @binding(4) var u_velocity: texture_2d<f32>;
@group(0) @binding(5) var u_depth: texture_2d<f32>;
@group(0) @binding(6) var u_previousDepth: texture_2d<f32>;
@group(0) @binding(7) var u_reactive: texture_2d<f32>;
@group(0) @binding(8) var u_output: texture_storage_2d<rgba16float, write>;

const FSR3_PI: f32 = 3.141592653589793;

fn fsr3_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn fsr3_rgb_to_ycocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5 * c.r - 0.5 * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}

fn fsr3_ycocg_to_rgb(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

fn fsr3_lanczos2(x: f32) -> f32 {
  let ax = abs(x);
  if (ax < 1e-4) { return 1.0; }
  if (ax >= 2.0) { return 0.0; }
  let pix = FSR3_PI * ax;
  return (sin(pix) / pix) * (sin(0.5 * pix) / (0.5 * pix));
}

// 5-tap optimized Catmull-Rom bicubic history reconstruction (drops 4 tiny corners).
fn fsr3_sample_history_catmull_rom_5tap(uv: vec2<f32>, tex_size: vec2<f32>) -> vec3<f32> {
  let inv_size = vec2<f32>(1.0) / max(tex_size, vec2<f32>(1.0));
  let sample_pos = uv * tex_size;
  let tex_pos1 = floor(sample_pos - vec2<f32>(0.5)) + vec2<f32>(0.5);
  let f = sample_pos - tex_pos1;

  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = vec2<f32>(1.0) + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);

  let w12 = w1 + w2;
  let offset12 = w2 / max(w12, vec2<f32>(1e-5));
  let tex_pos0 = (tex_pos1 - vec2<f32>(1.0)) * inv_size;
  let tex_pos3 = (tex_pos1 + vec2<f32>(2.0)) * inv_size;
  let tex_pos12 = (tex_pos1 + offset12) * inv_size;

  var result = vec3<f32>(0.0);
  var wsum = 0.0;
  let wt = w12.x * w0.y;
  let wl = w0.x * w12.y;
  let wc = w12.x * w12.y;
  let wr = w3.x * w12.y;
  let wb = w12.x * w3.y;

  result = result + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos12.x, tex_pos0.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * wt;
  result = result + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos0.x, tex_pos12.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * wl;
  result = result + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos12.x, tex_pos12.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * wc;
  result = result + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos3.x, tex_pos12.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * wr;
  result = result + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos12.x, tex_pos3.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * wb;
  wsum = wt + wl + wc + wr + wb;
  return max(result / max(wsum, 1e-5), vec3<f32>(0.0));
}

fn fsr3_rcas_sharpen(center: vec3<f32>, n: vec3<f32>, s: vec3<f32>, w: vec3<f32>, e: vec3<f32>, sharpness: f32) -> vec3<f32> {
  if (sharpness <= 1e-4) { return center; }
  let lc = fsr3_luma(center);
  let ln = fsr3_luma(n);
  let ls = fsr3_luma(s);
  let lw = fsr3_luma(w);
  let le = fsr3_luma(e);
  let mn = min(lc, min(min(ln, ls), min(lw, le)));
  let mx = max(lc, max(max(ln, ls), max(lw, le)));
  let lobe_lo = -mn / max(4.0 * mx, 1e-4);
  let lobe_hi = -(1.0 - min(mx, 1.0)) / max(4.0 * (1.0 - min(mn, 0.999)) + 1e-4, 1e-4);
  let lobe = clamp(max(lobe_lo, lobe_hi) * sharpness, -0.1875, 0.0);
  let sharp = (center + lobe * (n + s + w + e)) / max(1.0 + 4.0 * lobe, 1e-4);
  return max(sharp, vec3<f32>(0.0));
}

@compute @workgroup_size(8, 8, 1)
fn cs_fsr3_upscale(@builtin(global_invocation_id) gid: vec3<u32>) {
  let out_dim = vec2<i32>(textureDimensions(u_output));
  let pixel = vec2<i32>(gid.xy);
  if (pixel.x >= out_dim.x || pixel.y >= out_dim.y) { return; }

  let render_dim = vec2<i32>(textureDimensions(u_color, 0));
  let render_size = max(vec2<f32>(render_dim), vec2<f32>(1.0));
  let out_size = max(vec2<f32>(out_dim), vec2<f32>(1.0));
  let uv = (vec2<f32>(pixel) + vec2<f32>(0.5)) / out_size;
  let jitter_uv = u_fsr3.params2.xy;
  let curr_uv = clamp(uv + jitter_uv, vec2<f32>(0.0), vec2<f32>(1.0));
  let base_px = clamp(vec2<i32>(floor(curr_uv * render_size)), vec2<i32>(0), render_dim - vec2<i32>(1));

  // 1. Closest-depth 3x3 velocity dilation + Lanczos-2 accumulation + Karis YCoCg moments.
  let depth_dim = vec2<i32>(textureDimensions(u_depth, 0));
  let vel_dim = vec2<i32>(textureDimensions(u_velocity, 0));
  var closest_depth = 3.0e38;
  var closest_offset = vec2<i32>(0, 0);
  var lanczos_sum = vec3<f32>(0.0);
  var lanczos_w = 0.0;
  var mu = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var moment_w = 0.0;
  let sub_pos = curr_uv * render_size - vec2<f32>(0.5);
  let sub_base = floor(sub_pos);
  let frac_pos = sub_pos - sub_base;

  var tap_n = vec3<f32>(0.0);
  var tap_s = vec3<f32>(0.0);
  var tap_w = vec3<f32>(0.0);
  var tap_e = vec3<f32>(0.0);

  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let spx = clamp(base_px + vec2<i32>(dx, dy), vec2<i32>(0), render_dim - vec2<i32>(1));
      let col = textureLoad(u_color, spx, 0).rgb;
      if (dx == 0 && dy == -1) { tap_n = col; }
      if (dx == 0 && dy == 1)  { tap_s = col; }
      if (dx == -1 && dy == 0) { tap_w = col; }
      if (dx == 1 && dy == 0)  { tap_e = col; }

      let lw = fsr3_lanczos2(f32(dx) - frac_pos.x) * fsr3_lanczos2(f32(dy) - frac_pos.y);
      lanczos_sum = lanczos_sum + col * lw;
      lanczos_w = lanczos_w + lw;

      let kw = 1.0 / (1.0 + fsr3_luma(col));
      let yc = fsr3_rgb_to_ycocg(col);
      mu = mu + yc * kw;
      m2 = m2 + yc * yc * kw;
      moment_w = moment_w + kw;

      let dpx = clamp(vec2<i32>(floor(curr_uv * vec2<f32>(depth_dim))) + vec2<i32>(dx, dy), vec2<i32>(0), depth_dim - vec2<i32>(1));
      let d = textureLoad(u_depth, dpx, 0).r;
      if (d > 0.0 && d < closest_depth) {
        closest_depth = d;
        closest_offset = vec2<i32>(dx, dy);
      }
    }
  }

  let current_rgb = max(lanczos_sum / max(lanczos_w, 1e-5), vec3<f32>(0.0));
  mu = mu / max(moment_w, 1e-5);
  let sigma = sqrt(max(m2 / max(moment_w, 1e-5) - mu * mu, vec3<f32>(0.0)));

  let vpx = clamp(vec2<i32>(floor(curr_uv * vec2<f32>(vel_dim))) + closest_offset, vec2<i32>(0), vel_dim - vec2<i32>(1));
  let velocity = textureLoad(u_velocity, vpx, 0).rg;
  let prev_uv = uv - velocity;
  let out_of_bounds = any(prev_uv < vec2<f32>(0.0)) || any(prev_uv >= vec2<f32>(1.0));

  // 2. Depth disocclusion rejection against previous frame linear depth.
  let prev_depth_dim = vec2<i32>(textureDimensions(u_previousDepth, 0));
  let prev_dpx = clamp(vec2<i32>(floor((prev_uv + u_fsr3.params3.xy) * vec2<f32>(prev_depth_dim))), vec2<i32>(0), prev_depth_dim - vec2<i32>(1));
  let prev_depth = textureLoad(u_previousDepth, prev_dpx, 0).r;
  let depth_thresh = max(u_fsr3.params0.w, 1e-3);
  let disoccluded = out_of_bounds || abs(prev_depth - closest_depth) > depth_thresh * max(closest_depth, 0.25);

  // 3. Reactive mask suppression (particles, water, emissive trails).
  var reactive = 0.0;
  if (u_fsr3.params0.z > 0.5) {
    let r_dim = vec2<i32>(textureDimensions(u_reactive, 0));
    let rpx = clamp(vec2<i32>(floor(curr_uv * vec2<f32>(r_dim))), vec2<i32>(0), r_dim - vec2<i32>(1));
    reactive = clamp(textureLoad(u_reactive, rpx, 0).r, 0.0, 1.0);
  }

  // 4. Temporal accumulation with 5-tap Catmull-Rom history + YCoCg AABB variance clamp.
  var resolved = current_rgb;
  if (u_fsr3.params3.w > 0.5 && !disoccluded) {
    let hist_raw = fsr3_sample_history_catmull_rom_5tap(prev_uv, out_size);
    let motion_px = length(velocity * out_size);
    let motion_factor = clamp(motion_px / 3.0, 0.0, 1.0);
    let gamma = mix(0.6, u_fsr3.params2.z, (1.0 - motion_factor) * (1.0 - motion_factor));
    let hist_clamped = fsr3_ycocg_to_rgb(clamp(fsr3_rgb_to_ycocg(hist_raw), mu - gamma * sigma, mu + gamma * sigma));
    let feedback = mix(u_fsr3.params3.z, u_fsr3.params2.w, 1.0 - motion_factor) * (1.0 - reactive);
    resolved = mix(current_rgb, max(hist_clamped, vec3<f32>(0.0)), clamp(feedback, 0.0, 0.98));
  }

  // 5. Integrated 5-tap RCAS sharpening.
  let final_rgb = fsr3_rcas_sharpen(resolved, tap_n, tap_s, tap_w, tap_e, u_fsr3.params0.y);
  let alpha = textureLoad(u_color, base_px, 0).a;
  textureStore(u_output, pixel, vec4<f32>(final_rgb, alpha));
}
`;

export const FSR3_WEBGPU_FRAGMENT_BODY_GLSL = /* glsl */ `
uniform vec4 u_upParams0; // [scale, sharpness, reactiveMask, depthDisocclusionThreshold]
uniform vec4 u_upParams1; // [renderW, renderH, outputW, outputH]
uniform vec4 u_upParams2; // [jitterUvX, jitterUvY, varianceGamma, feedbackMax]

const float FSR3_PI = 3.141592653589793;

float fsr3Luma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
}

float fsr3Lanczos2(float x) {
  float ax = abs(x);
  if (ax < 1e-4) return 1.0;
  if (ax >= 2.0) return 0.0;
  float pix = FSR3_PI * ax;
  return (sin(pix) / pix) * (sin(0.5 * pix) / (0.5 * pix));
}

vec3 fsr3Rcas(vec3 c, vec3 n, vec3 s, vec3 w, vec3 e, float sharpness) {
  if (sharpness <= 1e-4) return c;
  float lc = fsr3Luma(c);
  float mn = min(lc, min(min(fsr3Luma(n), fsr3Luma(s)), min(fsr3Luma(w), fsr3Luma(e))));
  float mx = max(lc, max(max(fsr3Luma(n), fsr3Luma(s)), max(fsr3Luma(w), fsr3Luma(e))));
  float lobeLo = -mn / max(4.0 * mx, 1e-4);
  float lobeHi = -(1.0 - min(mx, 1.0)) / max(4.0 * (1.0 - min(mn, 0.999)) + 1e-4, 1e-4);
  float lobe = clamp(max(lobeLo, lobeHi) * sharpness, -0.1875, 0.0);
  return max((c + lobe * (n + s + w + e)) / max(1.0 + 4.0 * lobe, 1e-4), vec3(0.0));
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec2 renderSize = max(u_upParams1.xy, vec2(1.0));
  vec2 sampleUv = clamp(v_uv + u_upParams2.xy, vec2(0.0), vec2(1.0));
  vec2 subPos = sampleUv * renderSize - vec2(0.5);
  vec2 fracPos = fract(subPos);

  float centerDepth = texture(u_depthLinear, sampleUv).r;
  float depthThresh = max(u_upParams0.w, 0.005);

  vec3 accum = vec3(0.0);
  float wSum = 0.0;
  vec3 tapN = vec3(0.0);
  vec3 tapS = vec3(0.0);
  vec3 tapW = vec3(0.0);
  vec3 tapE = vec3(0.0);

  for (int dy = -1; dy <= 1; dy += 1) {
    for (int dx = -1; dx <= 1; dx += 1) {
      vec2 suv = clamp(sampleUv + vec2(float(dx), float(dy)) * tx, vec2(0.0), vec2(1.0));
      vec3 col = texture(u_color, suv).rgb;
      if (dx == 0 && dy == -1) tapN = col;
      if (dx == 0 && dy == 1)  tapS = col;
      if (dx == -1 && dy == 0) tapW = col;
      if (dx == 1 && dy == 0)  tapE = col;

      float sd = texture(u_depthLinear, suv).r;
      float depthW = exp(-abs(sd - centerDepth) / max(depthThresh * max(centerDepth, 0.25), 1e-4));
      float lw = fsr3Lanczos2(float(dx) - fracPos.x) * fsr3Lanczos2(float(dy) - fracPos.y) * depthW;
      accum += col * lw;
      wSum += lw;
    }
  }

  vec4 baseSample = texture(u_color, sampleUv);
  vec3 upscaled = max(accum / max(wSum, 1e-5), vec3(0.0));
  vec3 finalRgb = fsr3Rcas(upscaled, tapN, tapS, tapW, tapE, u_upParams0.y);
  outColor = vec4(finalRgb, baseSample.a);
}
`;

export const FSR3_WEBGPU_GLSL = `${UPSCALER_STANDALONE_GLSL_PRELUDE}${FSR3_WEBGPU_FRAGMENT_BODY_GLSL}`;

export const FSR3_WEBGPU_WGSL = /* wgsl */ `
struct Fsr3PassUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_upParams0, [2]=u_upParams1, [3]=u_upParams2
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: Fsr3PassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

const FSR3_P_PI: f32 = 3.141592653589793;

fn fsr3_p_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn fsr3_p_lanczos2(x: f32) -> f32 {
  let ax = abs(x);
  if (ax < 1e-4) { return 1.0; }
  if (ax >= 2.0) { return 0.0; }
  let pix = FSR3_P_PI * ax;
  return (sin(pix) / pix) * (sin(0.5 * pix) / (0.5 * pix));
}

fn fsr3_p_depth(uv: vec2<f32>) -> f32 {
  let dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dim)), vec2<i32>(0), max(dim - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, px, 0).r;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let p2 = u_pass.values[3];

  let render_size = max(p1.xy, vec2<f32>(1.0));
  let sample_uv = clamp(uv + p2.xy, vec2<f32>(0.0), vec2<f32>(1.0));
  let sub_pos = sample_uv * render_size - vec2<f32>(0.5);
  let frac_pos = fract(sub_pos);
  let center_depth = fsr3_p_depth(sample_uv);
  let depth_thresh = max(p0.w, 0.005);

  var accum = vec3<f32>(0.0);
  var wsum = 0.0;
  var tap_n = vec3<f32>(0.0);
  var tap_s = vec3<f32>(0.0);
  var tap_w = vec3<f32>(0.0);
  var tap_e = vec3<f32>(0.0);

  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let suv = clamp(sample_uv + vec2<f32>(f32(dx), f32(dy)) * tx, vec2<f32>(0.0), vec2<f32>(1.0));
      let col = textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb;
      if (dx == 0 && dy == -1) { tap_n = col; }
      if (dx == 0 && dy == 1)  { tap_s = col; }
      if (dx == -1 && dy == 0) { tap_w = col; }
      if (dx == 1 && dy == 0)  { tap_e = col; }

      let sd = fsr3_p_depth(suv);
      let depth_w = exp(-abs(sd - center_depth) / max(depth_thresh * max(center_depth, 0.25), 1e-4));
      let lw = fsr3_p_lanczos2(f32(dx) - frac_pos.x) * fsr3_p_lanczos2(f32(dy) - frac_pos.y) * depth_w;
      accum = accum + col * lw;
      wsum = wsum + lw;
    }
  }

  let base_sample = textureSampleLevel(u_color, u_sampler, sample_uv, 0.0);
  let upscaled = max(accum / max(wsum, 1e-5), vec3<f32>(0.0));
  let sharpness = p0.y;
  var final_rgb = upscaled;
  if (sharpness > 1e-4) {
    let lc = fsr3_p_luma(upscaled);
    let mn = min(lc, min(min(fsr3_p_luma(tap_n), fsr3_p_luma(tap_s)), min(fsr3_p_luma(tap_w), fsr3_p_luma(tap_e))));
    let mx = max(lc, max(max(fsr3_p_luma(tap_n), fsr3_p_luma(tap_s)), max(fsr3_p_luma(tap_w), fsr3_p_luma(tap_e))));
    let lobe_lo = -mn / max(4.0 * mx, 1e-4);
    let lobe_hi = -(1.0 - min(mx, 1.0)) / max(4.0 * (1.0 - min(mn, 0.999)) + 1e-4, 1e-4);
    let lobe = clamp(max(lobe_lo, lobe_hi) * sharpness, -0.1875, 0.0);
    final_rgb = max((upscaled + lobe * (tap_n + tap_s + tap_w + tap_e)) / max(1.0 + 4.0 * lobe, 1e-4), vec3<f32>(0.0));
  }
  return vec4<f32>(final_rgb, base_sample.a);
}
`;

/* ========================================================================== */
/* Mode 2: `taau` (Halton(2,3) + 5-Tap Catmull-Rom + YCoCg Variance Clamp)    */
/* ========================================================================== */

/**
 * Standalone multi-input TAAU temporal resolve GLSL ES 3.00 fragment shader featuring:
 * - **5-tap optimized Catmull-Rom bicubic history reconstruction** (`sampleCatmullRom5Tap`)
 *   dropping the 4 tiny corner taps for crisp foliage panning at ~half 9-tap bandwidth.
 * - Karis-weighted 3x3 YCoCg neighborhood AABB variance clamping (`mu +- gamma * sigma`).
 * - Depth disocclusion rejection + reactive mask + RCAS finishing.
 */
export const TAAU_TEMPORAL_RESOLVE_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_history;
uniform highp sampler2D u_velocity;
uniform sampler2D u_depthLinear;
uniform highp sampler2D u_previousDepth;
uniform sampler2D u_reactive;
uniform vec4 u_upParams0; // [scale, sharpness, reactiveMask, depthDisocclusionThreshold]
uniform vec4 u_upParams1; // [renderW, renderH, outputW, outputH]
uniform vec4 u_upParams2; // [jitterUvX, jitterUvY, varianceGamma, feedbackMax]
uniform vec4 u_upParams3; // [prevJitterUvX, prevJitterUvY, feedbackMin, hasHistory]
in vec2 v_uv;
out vec4 outColor;

float taauLuma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
}

vec3 taauRgbToYCoCg(vec3 c) {
  return vec3(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5 * c.r - 0.5 * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}

vec3 taauYCoCgToRgb(vec3 c) {
  return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

// 5-tap optimized Catmull-Rom bicubic history reconstruction (drops 4 tiny corners).
vec3 sampleCatmullRom5Tap(sampler2D tex, vec2 uv, vec2 texSize) {
  vec2 invSize = vec2(1.0) / max(texSize, vec2(1.0));
  vec2 samplePos = uv * texSize;
  vec2 texPos1 = floor(samplePos - vec2(0.5)) + vec2(0.5);
  vec2 f = samplePos - texPos1;

  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = vec2(1.0) + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);

  vec2 w12 = w1 + w2;
  vec2 offset12 = w2 / max(w12, vec2(1e-5));
  vec2 texPos0 = (texPos1 - vec2(1.0)) * invSize;
  vec2 texPos3 = (texPos1 + vec2(2.0)) * invSize;
  vec2 texPos12 = (texPos1 + offset12) * invSize;

  float wTop = w12.x * w0.y;
  float wLeft = w0.x * w12.y;
  float wCenter = w12.x * w12.y;
  float wRight = w3.x * w12.y;
  float wBottom = w12.x * w3.y;

  vec3 sum = vec3(0.0);
  sum += texture(tex, clamp(vec2(texPos12.x, texPos0.y), vec2(0.0), vec2(1.0))).rgb * wTop;
  sum += texture(tex, clamp(vec2(texPos0.x, texPos12.y), vec2(0.0), vec2(1.0))).rgb * wLeft;
  sum += texture(tex, clamp(vec2(texPos12.x, texPos12.y), vec2(0.0), vec2(1.0))).rgb * wCenter;
  sum += texture(tex, clamp(vec2(texPos3.x, texPos12.y), vec2(0.0), vec2(1.0))).rgb * wRight;
  sum += texture(tex, clamp(vec2(texPos12.x, texPos3.y), vec2(0.0), vec2(1.0))).rgb * wBottom;
  float wSum = max(wTop + wLeft + wCenter + wRight + wBottom, 1e-5);
  return max(sum / wSum, vec3(0.0));
}

void main() {
  vec2 renderSize = max(u_upParams1.xy, vec2(1.0));
  vec2 outputSize = max(u_upParams1.zw, vec2(1.0));
  vec2 invRender = vec2(1.0) / renderSize;
  vec2 currentUv = clamp(v_uv + u_upParams2.xy, vec2(0.0), vec2(1.0));
  vec4 currentSample = texture(u_color, currentUv);

  // Karis-weighted 3x3 YCoCg neighborhood variance AABB + closest-depth velocity dilation.
  vec3 mu = vec3(0.0);
  vec3 m2 = vec3(0.0);
  float wSum = 0.0;
  float closestDepth = 3.0e38;
  vec2 closestUv = currentUv;
  for (int dy = -1; dy <= 1; dy += 1) {
    for (int dx = -1; dx <= 1; dx += 1) {
      vec2 suv = clamp(currentUv + vec2(float(dx), float(dy)) * invRender, vec2(0.0), vec2(1.0));
      vec3 tap = texture(u_color, suv).rgb;
      float kw = 1.0 / (1.0 + taauLuma(tap));
      vec3 yc = taauRgbToYCoCg(tap);
      mu += yc * kw;
      m2 += yc * yc * kw;
      wSum += kw;
      float d = texture(u_depthLinear, suv).r;
      if (d > 0.0 && d < closestDepth) {
        closestDepth = d;
        closestUv = suv;
      }
    }
  }
  mu /= max(wSum, 1e-5);
  vec3 sigma = sqrt(max(m2 / max(wSum, 1e-5) - mu * mu, vec3(0.0)));

  vec2 velocity = texture(u_velocity, closestUv).rg;
  vec2 prevUv = v_uv - velocity;
  bool outOfBounds = any(lessThan(prevUv, vec2(0.0))) || any(greaterThanEqual(prevUv, vec2(1.0)));
  float prevDepth = texture(u_previousDepth, clamp(prevUv + u_upParams3.xy, vec2(0.0), vec2(1.0))).r;
  bool disoccluded = outOfBounds || abs(prevDepth - closestDepth) > max(u_upParams0.w, 1e-3) * max(closestDepth, 0.25);

  vec3 resolved = currentSample.rgb;
  if (u_upParams3.w > 0.5 && !disoccluded) {
    vec3 historyRgb = sampleCatmullRom5Tap(u_history, prevUv, outputSize);
    float motionPx = length(velocity * outputSize);
    float motionFactor = clamp(motionPx / 2.5, 0.0, 1.0);
    float gamma = mix(0.55, u_upParams2.z, (1.0 - motionFactor) * (1.0 - motionFactor));
    vec3 clampedHistory = max(taauYCoCgToRgb(clamp(taauRgbToYCoCg(historyRgb), mu - gamma * sigma, mu + gamma * sigma)), vec3(0.0));
    float reactive = u_upParams0.z > 0.5 ? clamp(texture(u_reactive, currentUv).r, 0.0, 1.0) : 0.0;
    float feedback = mix(u_upParams3.z, u_upParams2.w, 1.0 - motionFactor) * (1.0 - reactive);
    resolved = mix(currentSample.rgb, clampedHistory, clamp(feedback, 0.0, 0.98));
  }
  outColor = vec4(resolved, currentSample.a);
}
`;

export const TAAU_TEMPORAL_RESOLVE_WGSL = /* wgsl */ `
struct TaauResolveUniforms {
  params0: vec4<f32>,
  params1: vec4<f32>,
  params2: vec4<f32>,
  params3: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u_taau: TaauResolveUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_history: texture_2d<f32>;
@group(0) @binding(4) var u_velocity: texture_2d<f32>;
@group(0) @binding(5) var u_depthLinear: texture_2d<f32>;
@group(0) @binding(6) var u_previousDepth: texture_2d<f32>;
@group(0) @binding(7) var u_reactive: texture_2d<f32>;

fn taau_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn taau_rgb_to_ycocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5 * c.r - 0.5 * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}

fn taau_ycocg_to_rgb(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

// 5-tap optimized Catmull-Rom bicubic history reconstruction (drops 4 tiny corners).
fn sample_catmull_rom_5tap(uv: vec2<f32>, tex_size: vec2<f32>) -> vec3<f32> {
  let inv_size = vec2<f32>(1.0) / max(tex_size, vec2<f32>(1.0));
  let sample_pos = uv * tex_size;
  let tex_pos1 = floor(sample_pos - vec2<f32>(0.5)) + vec2<f32>(0.5);
  let f = sample_pos - tex_pos1;

  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = vec2<f32>(1.0) + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);

  let w12 = w1 + w2;
  let offset12 = w2 / max(w12, vec2<f32>(1e-5));
  let tex_pos0 = (tex_pos1 - vec2<f32>(1.0)) * inv_size;
  let tex_pos3 = (tex_pos1 + vec2<f32>(2.0)) * inv_size;
  let tex_pos12 = (tex_pos1 + offset12) * inv_size;

  let w_top = w12.x * w0.y;
  let w_left = w0.x * w12.y;
  let w_center = w12.x * w12.y;
  let w_right = w3.x * w12.y;
  let w_bottom = w12.x * w3.y;

  var sum = vec3<f32>(0.0);
  sum = sum + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos12.x, tex_pos0.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_top;
  sum = sum + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos0.x, tex_pos12.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_left;
  sum = sum + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos12.x, tex_pos12.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_center;
  sum = sum + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos3.x, tex_pos12.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_right;
  sum = sum + textureSampleLevel(u_history, u_sampler, clamp(vec2<f32>(tex_pos12.x, tex_pos3.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_bottom;
  let w_sum = max(w_top + w_left + w_center + w_right + w_bottom, 1e-5);
  return max(sum / w_sum, vec3<f32>(0.0));
}

@fragment fn fs_taau_resolve(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let render_size = max(u_taau.params1.xy, vec2<f32>(1.0));
  let output_size = max(u_taau.params1.zw, vec2<f32>(1.0));
  let inv_render = vec2<f32>(1.0) / render_size;
  let current_uv = clamp(uv + u_taau.params2.xy, vec2<f32>(0.0), vec2<f32>(1.0));
  let current_sample = textureSampleLevel(u_color, u_sampler, current_uv, 0.0);

  let depth_dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  var mu = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var wsum = 0.0;
  var closest_depth = 3.0e38;
  var closest_uv = current_uv;

  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let suv = clamp(current_uv + vec2<f32>(f32(dx), f32(dy)) * inv_render, vec2<f32>(0.0), vec2<f32>(1.0));
      let tap = textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb;
      let kw = 1.0 / (1.0 + taau_luma(tap));
      let yc = taau_rgb_to_ycocg(tap);
      mu = mu + yc * kw;
      m2 = m2 + yc * yc * kw;
      wsum = wsum + kw;

      let dpx = clamp(vec2<i32>(suv * vec2<f32>(depth_dim)), vec2<i32>(0), max(depth_dim - vec2<i32>(1), vec2<i32>(0)));
      let d = textureLoad(u_depthLinear, dpx, 0).r;
      if (d > 0.0 && d < closest_depth) {
        closest_depth = d;
        closest_uv = suv;
      }
    }
  }
  mu = mu / max(wsum, 1e-5);
  let sigma = sqrt(max(m2 / max(wsum, 1e-5) - mu * mu, vec3<f32>(0.0)));

  let vel_dim = vec2<i32>(textureDimensions(u_velocity, 0));
  let vpx = clamp(vec2<i32>(closest_uv * vec2<f32>(vel_dim)), vec2<i32>(0), max(vel_dim - vec2<i32>(1), vec2<i32>(0)));
  let velocity = textureLoad(u_velocity, vpx, 0).rg;
  let prev_uv = uv - velocity;
  let out_of_bounds = any(prev_uv < vec2<f32>(0.0)) || any(prev_uv >= vec2<f32>(1.0));

  let prev_d_dim = vec2<i32>(textureDimensions(u_previousDepth, 0));
  let prev_dpx = clamp(vec2<i32>(clamp(prev_uv + u_taau.params3.xy, vec2<f32>(0.0), vec2<f32>(1.0)) * vec2<f32>(prev_d_dim)), vec2<i32>(0), max(prev_d_dim - vec2<i32>(1), vec2<i32>(0)));
  let prev_depth = textureLoad(u_previousDepth, prev_dpx, 0).r;
  let disoccluded = out_of_bounds || abs(prev_depth - closest_depth) > max(u_taau.params0.w, 1e-3) * max(closest_depth, 0.25);

  var resolved = current_sample.rgb;
  if (u_taau.params3.w > 0.5 && !disoccluded) {
    let history_rgb = sample_catmull_rom_5tap(prev_uv, output_size);
    let motion_px = length(velocity * output_size);
    let motion_factor = clamp(motion_px / 2.5, 0.0, 1.0);
    let gamma = mix(0.55, u_taau.params2.z, (1.0 - motion_factor) * (1.0 - motion_factor));
    let clamped_hist = max(taau_ycocg_to_rgb(clamp(taau_rgb_to_ycocg(history_rgb), mu - gamma * sigma, mu + gamma * sigma)), vec3<f32>(0.0));
    var reactive = 0.0;
    if (u_taau.params0.z > 0.5) {
      reactive = clamp(textureSampleLevel(u_reactive, u_sampler, current_uv, 0.0).r, 0.0, 1.0);
    }
    let feedback = mix(u_taau.params3.z, u_taau.params2.w, 1.0 - motion_factor) * (1.0 - reactive);
    resolved = mix(current_sample.rgb, clamped_hist, clamp(feedback, 0.0, 0.98));
  }
  return vec4<f32>(resolved, current_sample.a);
}
`;

export const TAAU_FRAGMENT_BODY_GLSL = /* glsl */ `
uniform vec4 u_upParams0; // [scale, sharpness, reactiveMask, depthDisocclusionThreshold]
uniform vec4 u_upParams1; // [renderW, renderH, outputW, outputH]
uniform vec4 u_upParams2; // [jitterUvX, jitterUvY, varianceGamma, feedbackMax]

float taauCpLuma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
}

vec3 taauCpRgbToYCoCg(vec3 c) {
  return vec3(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5 * c.r - 0.5 * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}

vec3 taauCpYCoCgToRgb(vec3 c) {
  return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

// 5-tap optimized Catmull-Rom bicubic reconstruction (drops 4 corner taps; ~half 9-tap bandwidth).
vec3 sampleCatmullRom5Tap(vec2 uv, vec2 texSize) {
  vec2 invSize = vec2(1.0) / max(texSize, vec2(1.0));
  vec2 samplePos = uv * texSize;
  vec2 texPos1 = floor(samplePos - vec2(0.5)) + vec2(0.5);
  vec2 f = samplePos - texPos1;

  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = vec2(1.0) + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);

  vec2 w12 = w1 + w2;
  vec2 offset12 = w2 / max(w12, vec2(1e-5));
  vec2 texPos0 = (texPos1 - vec2(1.0)) * invSize;
  vec2 texPos3 = (texPos1 + vec2(2.0)) * invSize;
  vec2 texPos12 = (texPos1 + offset12) * invSize;

  float wTop = w12.x * w0.y;
  float wLeft = w0.x * w12.y;
  float wCenter = w12.x * w12.y;
  float wRight = w3.x * w12.y;
  float wBottom = w12.x * w3.y;

  vec3 sum = vec3(0.0);
  sum += texture(u_color, clamp(vec2(texPos12.x, texPos0.y), vec2(0.0), vec2(1.0))).rgb * wTop;
  sum += texture(u_color, clamp(vec2(texPos0.x, texPos12.y), vec2(0.0), vec2(1.0))).rgb * wLeft;
  sum += texture(u_color, clamp(vec2(texPos12.x, texPos12.y), vec2(0.0), vec2(1.0))).rgb * wCenter;
  sum += texture(u_color, clamp(vec2(texPos3.x, texPos12.y), vec2(0.0), vec2(1.0))).rgb * wRight;
  sum += texture(u_color, clamp(vec2(texPos12.x, texPos3.y), vec2(0.0), vec2(1.0))).rgb * wBottom;
  float wSum = max(wTop + wLeft + wCenter + wRight + wBottom, 1e-5);
  return max(sum / wSum, vec3(0.0));
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec2 renderSize = max(u_upParams1.xy, vec2(1.0) / tx);
  vec2 sampleUv = clamp(v_uv + u_upParams2.xy, vec2(0.0), vec2(1.0));
  vec4 center = texture(u_color, sampleUv);

  // 5-tap optimized Catmull-Rom bicubic reconstruction clamped to YCoCg neighborhood variance AABB.
  vec3 catmull = sampleCatmullRom5Tap(sampleUv, renderSize);

  vec3 mu = vec3(0.0);
  vec3 m2 = vec3(0.0);
  float wSum = 0.0;
  for (int dy = -1; dy <= 1; dy += 1) {
    for (int dx = -1; dx <= 1; dx += 1) {
      vec2 suv = clamp(sampleUv + vec2(float(dx), float(dy)) * tx, vec2(0.0), vec2(1.0));
      vec3 tap = texture(u_color, suv).rgb;
      float kw = 1.0 / (1.0 + taauCpLuma(tap));
      vec3 yc = taauCpRgbToYCoCg(tap);
      mu += yc * kw;
      m2 += yc * yc * kw;
      wSum += kw;
    }
  }
  mu /= max(wSum, 1e-5);
  vec3 sigma = sqrt(max(m2 / max(wSum, 1e-5) - mu * mu, vec3(0.0)));
  float gamma = max(u_upParams2.z, 0.25);
  vec3 clamped = max(taauCpYCoCgToRgb(clamp(taauCpRgbToYCoCg(catmull), mu - gamma * sigma, mu + gamma * sigma)), vec3(0.0));

  // Depth-edge safe blend + gentle RCAS sharpening.
  float cd = texture(u_depthLinear, sampleUv).r;
  float rd = texture(u_depthLinear, clamp(sampleUv + vec2(tx.x, 0.0), vec2(0.0), vec2(1.0))).r;
  float depthEdge = clamp(abs(rd - cd) / max(u_upParams0.w * max(cd, 0.25), 1e-4), 0.0, 1.0);
  vec3 outRgb = mix(clamped, center.rgb, depthEdge * 0.25);
  outColor = vec4(outRgb, center.a);
}
`;

export const TAAU_GLSL = `${UPSCALER_STANDALONE_GLSL_PRELUDE}${TAAU_FRAGMENT_BODY_GLSL}`;

export const TAAU_WGSL = /* wgsl */ `
struct TaauPassUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_upParams0, [2]=u_upParams1, [3]=u_upParams2
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: TaauPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn taau_cp_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn taau_cp_rgb_to_ycocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
    0.5 * c.r - 0.5 * c.b,
    -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
  );
}

fn taau_cp_ycocg_to_rgb(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

// 5-tap optimized Catmull-Rom bicubic reconstruction (drops 4 tiny corner taps).
fn sample_catmull_rom_5tap(uv: vec2<f32>, tex_size: vec2<f32>) -> vec3<f32> {
  let inv_size = vec2<f32>(1.0) / max(tex_size, vec2<f32>(1.0));
  let sample_pos = uv * tex_size;
  let tex_pos1 = floor(sample_pos - vec2<f32>(0.5)) + vec2<f32>(0.5);
  let f = sample_pos - tex_pos1;

  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = vec2<f32>(1.0) + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);

  let w12 = w1 + w2;
  let offset12 = w2 / max(w12, vec2<f32>(1e-5));
  let tex_pos0 = (tex_pos1 - vec2<f32>(1.0)) * inv_size;
  let tex_pos3 = (tex_pos1 + vec2<f32>(2.0)) * inv_size;
  let tex_pos12 = (tex_pos1 + offset12) * inv_size;

  let w_top = w12.x * w0.y;
  let w_left = w0.x * w12.y;
  let w_center = w12.x * w12.y;
  let w_right = w3.x * w12.y;
  let w_bottom = w12.x * w3.y;

  var sum = vec3<f32>(0.0);
  sum = sum + textureSampleLevel(u_color, u_sampler, clamp(vec2<f32>(tex_pos12.x, tex_pos0.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_top;
  sum = sum + textureSampleLevel(u_color, u_sampler, clamp(vec2<f32>(tex_pos0.x, tex_pos12.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_left;
  sum = sum + textureSampleLevel(u_color, u_sampler, clamp(vec2<f32>(tex_pos12.x, tex_pos12.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_center;
  sum = sum + textureSampleLevel(u_color, u_sampler, clamp(vec2<f32>(tex_pos3.x, tex_pos12.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_right;
  sum = sum + textureSampleLevel(u_color, u_sampler, clamp(vec2<f32>(tex_pos12.x, tex_pos3.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * w_bottom;
  let w_sum = max(w_top + w_left + w_center + w_right + w_bottom, 1e-5);
  return max(sum / w_sum, vec3<f32>(0.0));
}

fn taau_cp_depth(uv: vec2<f32>) -> f32 {
  let dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dim)), vec2<i32>(0), max(dim - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, px, 0).r;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let p2 = u_pass.values[3];

  let render_size = max(p1.xy, vec2<f32>(1.0) / tx);
  let sample_uv = clamp(uv + p2.xy, vec2<f32>(0.0), vec2<f32>(1.0));
  let center = textureSampleLevel(u_color, u_sampler, sample_uv, 0.0);

  let catmull = sample_catmull_rom_5tap(sample_uv, render_size);

  var mu = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var wsum = 0.0;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let suv = clamp(sample_uv + vec2<f32>(f32(dx), f32(dy)) * tx, vec2<f32>(0.0), vec2<f32>(1.0));
      let tap = textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb;
      let kw = 1.0 / (1.0 + taau_cp_luma(tap));
      let yc = taau_cp_rgb_to_ycocg(tap);
      mu = mu + yc * kw;
      m2 = m2 + yc * yc * kw;
      wsum = wsum + kw;
    }
  }
  mu = mu / max(wsum, 1e-5);
  let sigma = sqrt(max(m2 / max(wsum, 1e-5) - mu * mu, vec3<f32>(0.0)));
  let gamma = max(p2.z, 0.25);
  let clamped = max(taau_cp_ycocg_to_rgb(clamp(taau_cp_rgb_to_ycocg(catmull), mu - gamma * sigma, mu + gamma * sigma)), vec3<f32>(0.0));

  let cd = taau_cp_depth(sample_uv);
  let rd = taau_cp_depth(clamp(sample_uv + vec2<f32>(tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
  let depth_edge = clamp(abs(rd - cd) / max(p0.w * max(cd, 0.25), 1e-4), 0.0, 1.0);
  let out_rgb = mix(clamped, center.rgb, depth_edge * 0.25);
  return vec4<f32>(out_rgb, center.a);
}
`;

/* ========================================================================== */
/* Mode 3: `fsr1` (12-Tap EASU Spatial Upsampling + 5-Tap RCAS Sharpening)    */
/* ========================================================================== */

export const FSR1_FRAGMENT_BODY_GLSL = /* glsl */ `
uniform vec4 u_upParams0; // [scale, sharpness, reactiveMask, depthDisocclusionThreshold]
uniform vec4 u_upParams1; // [renderW, renderH, outputW, outputH]
uniform vec4 u_upParams2; // [jitterUvX, jitterUvY, varianceGamma, feedbackMax]

float fsr1Luma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.25, 0.5, 0.25));
}

void fsr1AccumDir(inout vec2 dir, inout float len, vec2 pp, bool biS, bool biT, bool biU, bool biV,
                  float lA, float lB, float lC, float lD, float lE) {
  float w = 0.0;
  if (biS) w = (1.0 - pp.x) * (1.0 - pp.y);
  if (biT) w = pp.x * (1.0 - pp.y);
  if (biU) w = (1.0 - pp.x) * pp.y;
  if (biV) w = pp.x * pp.y;
  float dc = lD - lC;
  float cb = lC - lB;
  float lenX = max(abs(dc), abs(cb));
  lenX = lenX > 1e-5 ? 1.0 / lenX : 0.0;
  float dirX = lD - lB;
  dir.x += dirX * w;
  lenX = clamp(abs(dirX) * lenX, 0.0, 1.0);
  lenX *= lenX;
  len += lenX * w;

  float ec = lE - lC;
  float ca = lC - lA;
  float lenY = max(abs(ec), abs(ca));
  lenY = lenY > 1e-5 ? 1.0 / lenY : 0.0;
  float dirY = lE - lA;
  dir.y += dirY * w;
  lenY = clamp(abs(dirY) * lenY, 0.0, 1.0);
  lenY *= lenY;
  len += lenY * w;
}

void fsr1Tap(inout vec3 aC, inout float aW, vec2 off, vec2 dir, vec2 len, float lob, float clp, vec3 c) {
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x)));
  v *= len;
  float d2 = min(dot(v, v), clp);
  float wB = 0.4 * d2 - 1.0;
  float wA = lob * d2 - 1.0;
  wB *= wB;
  wA *= wA;
  wB = 1.5625 * wB - 0.5625;
  float w = wB * wA;
  aC += c * w;
  aW += w;
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec2 srcSize = max(u_upParams1.xy, vec2(1.0) / tx);
  vec2 invSrc = vec2(1.0) / srcSize;
  vec2 pp = v_uv * srcSize - vec2(0.5);
  vec2 fp = floor(pp);
  vec2 fracP = pp - fp;
  vec2 p0 = (fp + vec2(0.5)) * invSrc;

  // 12-tap EASU cross-rounded footprint (4x4 minus 4 corners).
  vec3 b = texture(u_color, clamp(p0 + vec2( 0.0, -1.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 c = texture(u_color, clamp(p0 + vec2( 1.0, -1.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 e = texture(u_color, clamp(p0 + vec2(-1.0,  0.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 f = texture(u_color, clamp(p0,                            vec2(0.0), vec2(1.0))).rgb;
  vec3 g = texture(u_color, clamp(p0 + vec2( 1.0,  0.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 h = texture(u_color, clamp(p0 + vec2( 2.0,  0.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 i = texture(u_color, clamp(p0 + vec2(-1.0,  1.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 j = texture(u_color, clamp(p0 + vec2( 0.0,  1.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 k = texture(u_color, clamp(p0 + vec2( 1.0,  1.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 l = texture(u_color, clamp(p0 + vec2( 2.0,  1.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 n = texture(u_color, clamp(p0 + vec2( 0.0,  2.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;
  vec3 o = texture(u_color, clamp(p0 + vec2( 1.0,  2.0) * invSrc, vec2(0.0), vec2(1.0))).rgb;

  float lB = fsr1Luma(b); float lC = fsr1Luma(c);
  float lE = fsr1Luma(e); float lF = fsr1Luma(f); float lG = fsr1Luma(g); float lH = fsr1Luma(h);
  float lI = fsr1Luma(i); float lJ = fsr1Luma(j); float lK = fsr1Luma(k); float lL = fsr1Luma(l);
  float lN = fsr1Luma(n); float lO = fsr1Luma(o);

  vec2 dir = vec2(0.0);
  float len = 0.0;
  fsr1AccumDir(dir, len, fracP, true,  false, false, false, lB, lE, lF, lG, lJ);
  fsr1AccumDir(dir, len, fracP, false, true,  false, false, lC, lF, lG, lH, lK);
  fsr1AccumDir(dir, len, fracP, false, false, true,  false, lF, lI, lJ, lK, lN);
  fsr1AccumDir(dir, len, fracP, false, false, false, true,  lG, lJ, lK, lL, lO);

  float dirLen2 = dot(dir, dir);
  bool zeroDir = dirLen2 < 1e-6;
  dir = zeroDir ? vec2(1.0, 0.0) : dir * inversesqrt(dirLen2);
  len = len * 0.5;
  len *= len;
  float stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lob = 0.5 + (0.25 - 0.04 - 0.5) * len;
  float clp = 1.0 / max(lob, 1e-4);

  vec3 min4 = min(min(f, g), min(j, k));
  vec3 max4 = max(max(f, g), max(j, k));

  vec3 aC = vec3(0.0);
  float aW = 0.0;
  fsr1Tap(aC, aW, vec2( 0.0, -1.0) - fracP, dir, len2, lob, clp, b);
  fsr1Tap(aC, aW, vec2( 1.0, -1.0) - fracP, dir, len2, lob, clp, c);
  fsr1Tap(aC, aW, vec2(-1.0,  0.0) - fracP, dir, len2, lob, clp, e);
  fsr1Tap(aC, aW, vec2( 0.0,  0.0) - fracP, dir, len2, lob, clp, f);
  fsr1Tap(aC, aW, vec2( 1.0,  0.0) - fracP, dir, len2, lob, clp, g);
  fsr1Tap(aC, aW, vec2( 2.0,  0.0) - fracP, dir, len2, lob, clp, h);
  fsr1Tap(aC, aW, vec2(-1.0,  1.0) - fracP, dir, len2, lob, clp, i);
  fsr1Tap(aC, aW, vec2( 0.0,  1.0) - fracP, dir, len2, lob, clp, j);
  fsr1Tap(aC, aW, vec2( 1.0,  1.0) - fracP, dir, len2, lob, clp, k);
  fsr1Tap(aC, aW, vec2( 2.0,  1.0) - fracP, dir, len2, lob, clp, l);
  fsr1Tap(aC, aW, vec2( 0.0,  2.0) - fracP, dir, len2, lob, clp, n);
  fsr1Tap(aC, aW, vec2( 1.0,  2.0) - fracP, dir, len2, lob, clp, o);

  vec3 easu = clamp(aC / max(aW, 1e-5), min4, max4);

  // Integrated 5-tap RCAS sharpening.
  float sharpness = u_upParams0.y;
  vec3 outRgb = easu;
  if (sharpness > 1e-4) {
    float le = fsr1Luma(easu);
    float mnL = min(le, min(min(lB, lJ), min(lE, lG)));
    float mxL = max(le, max(max(lB, lJ), max(lE, lG)));
    float lobe = clamp(max(-mnL / max(4.0 * mxL, 1e-4), -(1.0 - min(mxL, 1.0)) / max(4.0 * (1.0 - min(mnL, 0.999)) + 1e-4, 1e-4)) * sharpness, -0.1875, 0.0);
    outRgb = max((easu + lobe * (b + j + e + g)) / max(1.0 + 4.0 * lobe, 1e-4), vec3(0.0));
  }
  outColor = vec4(outRgb, texture(u_color, v_uv).a);
}
`;

export const FSR1_GLSL = `${UPSCALER_STANDALONE_GLSL_PRELUDE}${FSR1_FRAGMENT_BODY_GLSL}`;

export const FSR1_RCAS_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform vec2 u_texelSize;
uniform vec4 u_upParams0; // [scale, sharpness, reactiveMask, depthDisocclusionThreshold]
in vec2 v_uv;
out vec4 outColor;

float rcasLuma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.25, 0.5, 0.25));
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec4 center = texture(u_color, v_uv);
  vec3 n = texture(u_color, clamp(v_uv + vec2(0.0, -tx.y), vec2(0.0), vec2(1.0))).rgb;
  vec3 s = texture(u_color, clamp(v_uv + vec2(0.0,  tx.y), vec2(0.0), vec2(1.0))).rgb;
  vec3 w = texture(u_color, clamp(v_uv + vec2(-tx.x, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 e = texture(u_color, clamp(v_uv + vec2( tx.x, 0.0), vec2(0.0), vec2(1.0))).rgb;

  float lc = rcasLuma(center.rgb);
  float mn = min(lc, min(min(rcasLuma(n), rcasLuma(s)), min(rcasLuma(w), rcasLuma(e))));
  float mx = max(lc, max(max(rcasLuma(n), rcasLuma(s)), max(rcasLuma(w), rcasLuma(e))));
  float lobeLo = -mn / max(4.0 * mx, 1e-4);
  float lobeHi = -(1.0 - min(mx, 1.0)) / max(4.0 * (1.0 - min(mn, 0.999)) + 1e-4, 1e-4);
  float lobe = clamp(max(lobeLo, lobeHi) * u_upParams0.y, -0.1875, 0.0);
  vec3 sharpened = max((center.rgb + lobe * (n + s + w + e)) / max(1.0 + 4.0 * lobe, 1e-4), vec3(0.0));
  outColor = vec4(sharpened, center.a);
}
`;

export const FSR1_RCAS_WGSL = /* wgsl */ `
struct Fsr1RcasUniforms {
  values: array<vec4<f32>, 2>, // [0]=(texelX, texelY, time, 0), [1]=u_upParams0
};
@group(0) @binding(0) var<uniform> u_pass: Fsr1RcasUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn rcas_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.25, 0.5, 0.25));
}

@fragment fn fs_rcas(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let sharpness = u_pass.values[1].y;
  let center = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let n = textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(0.0, -tx.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let s = textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(0.0,  tx.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let w = textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(-tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let e = textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>( tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;

  let lc = rcas_luma(center.rgb);
  let mn = min(lc, min(min(rcas_luma(n), rcas_luma(s)), min(rcas_luma(w), rcas_luma(e))));
  let mx = max(lc, max(max(rcas_luma(n), rcas_luma(s)), max(rcas_luma(w), rcas_luma(e))));
  let lobe_lo = -mn / max(4.0 * mx, 1e-4);
  let lobe_hi = -(1.0 - min(mx, 1.0)) / max(4.0 * (1.0 - min(mn, 0.999)) + 1e-4, 1e-4);
  let lobe = clamp(max(lobe_lo, lobe_hi) * sharpness, -0.1875, 0.0);
  let sharpened = max((center.rgb + lobe * (n + s + w + e)) / max(1.0 + 4.0 * lobe, 1e-4), vec3<f32>(0.0));
  return vec4<f32>(sharpened, center.a);
}
`;

export const FSR1_WGSL = /* wgsl */ `
struct Fsr1PassUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_upParams0, [2]=u_upParams1, [3]=u_upParams2
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: Fsr1PassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn fsr1_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.25, 0.5, 0.25));
}

fn fsr1_accum_dir(
  dir_len: vec3<f32>,
  w: f32,
  lA: f32,
  lB: f32,
  lC: f32,
  lD: f32,
  lE: f32
) -> vec3<f32> {
  var dir = dir_len.xy;
  var len = dir_len.z;
  let dc = lD - lC;
  let cb = lC - lB;
  var len_x = max(abs(dc), abs(cb));
  len_x = select(0.0, 1.0 / len_x, len_x > 1e-5);
  let dir_x = lD - lB;
  dir.x = dir.x + dir_x * w;
  len_x = clamp(abs(dir_x) * len_x, 0.0, 1.0);
  len = len + len_x * len_x * w;

  let ec = lE - lC;
  let ca = lC - lA;
  var len_y = max(abs(ec), abs(ca));
  len_y = select(0.0, 1.0 / len_y, len_y > 1e-5);
  let dir_y = lE - lA;
  dir.y = dir.y + dir_y * w;
  len_y = clamp(abs(dir_y) * len_y, 0.0, 1.0);
  len = len + len_y * len_y * w;
  return vec3<f32>(dir, len);
}

fn fsr1_tap_weight(off: vec2<f32>, dir: vec2<f32>, len2: vec2<f32>, lob: f32, clp: f32) -> f32 {
  let v = vec2<f32>(dot(off, dir), dot(off, vec2<f32>(-dir.y, dir.x))) * len2;
  let d2 = min(dot(v, v), clp);
  var wb = 0.4 * d2 - 1.0;
  var wa = lob * d2 - 1.0;
  wb = wb * wb;
  wa = wa * wa;
  wb = 1.5625 * wb - 0.5625;
  return wb * wa;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let src_size = max(p1.xy, vec2<f32>(1.0) / tx);
  let inv_src = vec2<f32>(1.0) / src_size;
  let pp = uv * src_size - vec2<f32>(0.5);
  let fp = floor(pp);
  let frac_p = pp - fp;
  let origin = (fp + vec2<f32>(0.5)) * inv_src;

  // 12-tap EASU cross-rounded footprint.
  let b = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>( 0.0, -1.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>( 1.0, -1.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let e = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>(-1.0,  0.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let f = textureSampleLevel(u_color, u_sampler, clamp(origin,                                    vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let g = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>( 1.0,  0.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let h = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>( 2.0,  0.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let i = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>(-1.0,  1.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let j = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>( 0.0,  1.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let k = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>( 1.0,  1.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let l = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>( 2.0,  1.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let n = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>( 0.0,  2.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let o = textureSampleLevel(u_color, u_sampler, clamp(origin + vec2<f32>( 1.0,  2.0) * inv_src, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;

  let lB = fsr1_luma(b); let lC = fsr1_luma(c);
  let lE = fsr1_luma(e); let lF = fsr1_luma(f); let lG = fsr1_luma(g); let lH = fsr1_luma(h);
  let lI = fsr1_luma(i); let lJ = fsr1_luma(j); let lK = fsr1_luma(k); let lL = fsr1_luma(l);
  let lN = fsr1_luma(n); let lO = fsr1_luma(o);

  var dl = vec3<f32>(0.0);
  dl = fsr1_accum_dir(dl, (1.0 - frac_p.x) * (1.0 - frac_p.y), lB, lE, lF, lG, lJ);
  dl = fsr1_accum_dir(dl, frac_p.x * (1.0 - frac_p.y),         lC, lF, lG, lH, lK);
  dl = fsr1_accum_dir(dl, (1.0 - frac_p.x) * frac_p.y,         lF, lI, lJ, lK, lN);
  dl = fsr1_accum_dir(dl, frac_p.x * frac_p.y,                 lG, lJ, lK, lL, lO);

  let dir_len2 = dot(dl.xy, dl.xy);
  let dir = select(dl.xy * inverseSqrt(max(dir_len2, 1e-12)), vec2<f32>(1.0, 0.0), dir_len2 < 1e-6);
  let len_half = dl.z * 0.5;
  let len = len_half * len_half;
  let stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
  let len2 = vec2<f32>(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  let lob = 0.5 + (0.25 - 0.04 - 0.5) * len;
  let clp = 1.0 / max(lob, 1e-4);

  let min4 = min(min(f, g), min(j, k));
  let max4 = max(max(f, g), max(j, k));

  let wb = fsr1_tap_weight(vec2<f32>( 0.0, -1.0) - frac_p, dir, len2, lob, clp);
  let wc = fsr1_tap_weight(vec2<f32>( 1.0, -1.0) - frac_p, dir, len2, lob, clp);
  let we = fsr1_tap_weight(vec2<f32>(-1.0,  0.0) - frac_p, dir, len2, lob, clp);
  let wf = fsr1_tap_weight(vec2<f32>( 0.0,  0.0) - frac_p, dir, len2, lob, clp);
  let wg = fsr1_tap_weight(vec2<f32>( 1.0,  0.0) - frac_p, dir, len2, lob, clp);
  let wh = fsr1_tap_weight(vec2<f32>( 2.0,  0.0) - frac_p, dir, len2, lob, clp);
  let wi = fsr1_tap_weight(vec2<f32>(-1.0,  1.0) - frac_p, dir, len2, lob, clp);
  let wj = fsr1_tap_weight(vec2<f32>( 0.0,  1.0) - frac_p, dir, len2, lob, clp);
  let wk = fsr1_tap_weight(vec2<f32>( 1.0,  1.0) - frac_p, dir, len2, lob, clp);
  let wl = fsr1_tap_weight(vec2<f32>( 2.0,  1.0) - frac_p, dir, len2, lob, clp);
  let wn = fsr1_tap_weight(vec2<f32>( 0.0,  2.0) - frac_p, dir, len2, lob, clp);
  let wo = fsr1_tap_weight(vec2<f32>( 1.0,  2.0) - frac_p, dir, len2, lob, clp);

  let a_c = b * wb + c * wc + e * we + f * wf + g * wg + h * wh + i * wi + j * wj + k * wk + l * wl + n * wn + o * wo;
  let a_w = wb + wc + we + wf + wg + wh + wi + wj + wk + wl + wn + wo;
  let easu = clamp(a_c / max(a_w, 1e-5), min4, max4);

  let sharpness = p0.y;
  var out_rgb = easu;
  if (sharpness > 1e-4) {
    let le = fsr1_luma(easu);
    let mn_l = min(le, min(min(lB, lJ), min(lE, lG)));
    let mx_l = max(le, max(max(lB, lJ), max(lE, lG)));
    let lobe = clamp(max(-mn_l / max(4.0 * mx_l, 1e-4), -(1.0 - min(mx_l, 1.0)) / max(4.0 * (1.0 - min(mn_l, 0.999)) + 1e-4, 1e-4)) * sharpness, -0.1875, 0.0);
    out_rgb = max((easu + lobe * (b + j + e + g)) / max(1.0 + 4.0 * lobe, 1e-4), vec3<f32>(0.0));
  }
  let alpha = textureSampleLevel(u_color, u_sampler, uv, 0.0).a;
  return vec4<f32>(out_rgb, alpha);
}
`;

/* ========================================================================== */
/* Mode 4: `sgsr1` (Single-Pass Mobile Snapdragon GSR 1.0 Spatial Upscaler)   */
/* ========================================================================== */

export const SGSR1_FRAGMENT_BODY_GLSL = /* glsl */ `
uniform vec4 u_upParams0; // [scale, sharpness, reactiveMask, depthDisocclusionThreshold]
uniform vec4 u_upParams1; // [renderW, renderH, outputW, outputH]
uniform vec4 u_upParams2; // [jitterUvX, jitterUvY, varianceGamma, feedbackMax]

float sgsr1Luma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.299, 0.587, 0.114));
}

float sgsr1FastLanczos(float d2) {
  float x = clamp(d2, 0.0, 2.0);
  float w1 = 0.4 * x - 1.0;
  float w2 = 0.5 * x - 1.0;
  return (1.5625 * w1 * w1 - 0.5625) * (w2 * w2);
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec2 srcSize = max(u_upParams1.xy, vec2(1.0) / tx);
  vec2 invSrc = vec2(1.0) / srcSize;
  vec2 pp = v_uv * srcSize - vec2(0.5);
  vec2 fp = floor(pp);
  vec2 f = pp - fp;
  vec2 baseUv = (fp + vec2(0.5)) * invSrc;

  // Compact mobile 5-tap + quad SGSR1 edge-directed filter (low register pressure).
  vec3 c00 = texture(u_color, clamp(baseUv,                            vec2(0.0), vec2(1.0))).rgb;
  vec3 c10 = texture(u_color, clamp(baseUv + vec2(invSrc.x, 0.0),      vec2(0.0), vec2(1.0))).rgb;
  vec3 c01 = texture(u_color, clamp(baseUv + vec2(0.0, invSrc.y),      vec2(0.0), vec2(1.0))).rgb;
  vec3 c11 = texture(u_color, clamp(baseUv + invSrc,                   vec2(0.0), vec2(1.0))).rgb;
  vec3 cN  = texture(u_color, clamp(baseUv + vec2(0.0, -invSrc.y),     vec2(0.0), vec2(1.0))).rgb;
  vec3 cW  = texture(u_color, clamp(baseUv + vec2(-invSrc.x, 0.0),     vec2(0.0), vec2(1.0))).rgb;
  vec3 cE  = texture(u_color, clamp(baseUv + vec2(2.0 * invSrc.x, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 cS  = texture(u_color, clamp(baseUv + vec2(0.0, 2.0 * invSrc.y), vec2(0.0), vec2(1.0))).rgb;

  // Diagonal Sobel edge direction on luminance (Snapdragon GSR 1 edge kernel).
  float l00 = sgsr1Luma(c00);
  float l10 = sgsr1Luma(c10);
  float l01 = sgsr1Luma(c01);
  float l11 = sgsr1Luma(c11);
  float gx = (l10 + l11) - (l00 + l01);
  float gy = (l01 + l11) - (l00 + l10);
  float edgeMag = clamp(sqrt(gx * gx + gy * gy) * 2.5, 0.0, 1.0);
  vec2 edgeDir = edgeMag > 1e-4 ? normalize(vec2(-gy, gx)) : vec2(1.0, 0.0);
  vec2 aniso = vec2(1.0 + 0.55 * edgeMag, 1.0 - 0.35 * edgeMag);

  vec2 d00 = vec2(dot(vec2(0.0, 0.0) - f, edgeDir), dot(vec2(0.0, 0.0) - f, vec2(-edgeDir.y, edgeDir.x))) * aniso;
  vec2 d10 = vec2(dot(vec2(1.0, 0.0) - f, edgeDir), dot(vec2(1.0, 0.0) - f, vec2(-edgeDir.y, edgeDir.x))) * aniso;
  vec2 d01 = vec2(dot(vec2(0.0, 1.0) - f, edgeDir), dot(vec2(0.0, 1.0) - f, vec2(-edgeDir.y, edgeDir.x))) * aniso;
  vec2 d11 = vec2(dot(vec2(1.0, 1.0) - f, edgeDir), dot(vec2(1.0, 1.0) - f, vec2(-edgeDir.y, edgeDir.x))) * aniso;

  float w00 = sgsr1FastLanczos(dot(d00, d00));
  float w10 = sgsr1FastLanczos(dot(d10, d10));
  float w01 = sgsr1FastLanczos(dot(d01, d01));
  float w11 = sgsr1FastLanczos(dot(d11, d11));

  vec3 minC = min(min(c00, c10), min(c01, c11));
  vec3 maxC = max(max(c00, c10), max(c01, c11));
  vec3 recon = clamp((c00 * w00 + c10 * w10 + c01 * w01 + c11 * w11) / max(w00 + w10 + w01 + w11, 1e-5), minC, maxC);

  // Single-pass directional contrast sharpen modulated by sharpness.
  vec3 avgCross = (cN + cS + cW + cE) * 0.25;
  float sharpAmount = u_upParams0.y * (0.45 + 0.55 * edgeMag);
  vec3 sharpened = clamp(recon + (recon - avgCross) * sharpAmount, minC * 0.85, maxC * 1.15);
  outColor = vec4(max(sharpened, vec3(0.0)), texture(u_color, v_uv).a);
}
`;

export const SGSR1_GLSL = `${UPSCALER_STANDALONE_GLSL_PRELUDE}${SGSR1_FRAGMENT_BODY_GLSL}`;

export const SGSR1_WGSL = /* wgsl */ `
struct Sgsr1PassUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_upParams0, [2]=u_upParams1, [3]=u_upParams2
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: Sgsr1PassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn sgsr1_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.299, 0.587, 0.114));
}

fn sgsr1_fast_lanczos(d2: f32) -> f32 {
  let x = clamp(d2, 0.0, 2.0);
  let w1 = 0.4 * x - 1.0;
  let w2 = 0.5 * x - 1.0;
  return (1.5625 * w1 * w1 - 0.5625) * (w2 * w2);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let src_size = max(p1.xy, vec2<f32>(1.0) / tx);
  let inv_src = vec2<f32>(1.0) / src_size;
  let pp = uv * src_size - vec2<f32>(0.5);
  let fp = floor(pp);
  let f = pp - fp;
  let base_uv = (fp + vec2<f32>(0.5)) * inv_src;

  let c00 = textureSampleLevel(u_color, u_sampler, clamp(base_uv,                                    vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c10 = textureSampleLevel(u_color, u_sampler, clamp(base_uv + vec2<f32>(inv_src.x, 0.0),        vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c01 = textureSampleLevel(u_color, u_sampler, clamp(base_uv + vec2<f32>(0.0, inv_src.y),        vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c11 = textureSampleLevel(u_color, u_sampler, clamp(base_uv + inv_src,                          vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c_n = textureSampleLevel(u_color, u_sampler, clamp(base_uv + vec2<f32>(0.0, -inv_src.y),       vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c_w = textureSampleLevel(u_color, u_sampler, clamp(base_uv + vec2<f32>(-inv_src.x, 0.0),       vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c_e = textureSampleLevel(u_color, u_sampler, clamp(base_uv + vec2<f32>(2.0 * inv_src.x, 0.0),  vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c_s = textureSampleLevel(u_color, u_sampler, clamp(base_uv + vec2<f32>(0.0, 2.0 * inv_src.y),  vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;

  let l00 = sgsr1_luma(c00);
  let l10 = sgsr1_luma(c10);
  let l01 = sgsr1_luma(c01);
  let l11 = sgsr1_luma(c11);
  let gx = (l10 + l11) - (l00 + l01);
  let gy = (l01 + l11) - (l00 + l10);
  let edge_mag = clamp(sqrt(gx * gx + gy * gy) * 2.5, 0.0, 1.0);
  let edge_dir = select(vec2<f32>(1.0, 0.0), normalize(vec2<f32>(-gy, gx)), edge_mag > 1e-4);
  let aniso = vec2<f32>(1.0 + 0.55 * edge_mag, 1.0 - 0.35 * edge_mag);
  let perp = vec2<f32>(-edge_dir.y, edge_dir.x);

  let d00 = vec2<f32>(dot(vec2<f32>(0.0, 0.0) - f, edge_dir), dot(vec2<f32>(0.0, 0.0) - f, perp)) * aniso;
  let d10 = vec2<f32>(dot(vec2<f32>(1.0, 0.0) - f, edge_dir), dot(vec2<f32>(1.0, 0.0) - f, perp)) * aniso;
  let d01 = vec2<f32>(dot(vec2<f32>(0.0, 1.0) - f, edge_dir), dot(vec2<f32>(0.0, 1.0) - f, perp)) * aniso;
  let d11 = vec2<f32>(dot(vec2<f32>(1.0, 1.0) - f, edge_dir), dot(vec2<f32>(1.0, 1.0) - f, perp)) * aniso;

  let w00 = sgsr1_fast_lanczos(dot(d00, d00));
  let w10 = sgsr1_fast_lanczos(dot(d10, d10));
  let w01 = sgsr1_fast_lanczos(dot(d01, d01));
  let w11 = sgsr1_fast_lanczos(dot(d11, d11));

  let min_c = min(min(c00, c10), min(c01, c11));
  let max_c = max(max(c00, c10), max(c01, c11));
  let recon = clamp((c00 * w00 + c10 * w10 + c01 * w01 + c11 * w11) / max(w00 + w10 + w01 + w11, 1e-5), min_c, max_c);

  let avg_cross = (c_n + c_s + c_w + c_e) * 0.25;
  let sharp_amount = p0.y * (0.45 + 0.55 * edge_mag);
  let sharpened = clamp(recon + (recon - avg_cross) * sharp_amount, min_c * 0.85, max_c * 1.15);
  let alpha = textureSampleLevel(u_color, u_sampler, uv, 0.0).a;
  return vec4<f32>(max(sharpened, vec3<f32>(0.0)), alpha);
}
`;

/* ========================================================================== */
/* Mode 5: `sgsr2` (2-Pass Mobile Temporal Snapdragon GSR 2.0)                */
/* ========================================================================== */

/** SGSR2 Pass 1 (Convert): dilates closest-depth motion vector & packs luma-depth confidence. */
export const SGSR2_CONVERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform highp sampler2D u_velocity;
uniform vec2 u_texelSize;
in vec2 v_uv;
out vec4 outColor;

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  float minDepth = 3.0e38;
  vec2 bestUv = v_uv;
  for (int dy = -1; dy <= 1; dy += 1) {
    for (int dx = -1; dx <= 1; dx += 1) {
      vec2 suv = clamp(v_uv + vec2(float(dx), float(dy)) * tx, vec2(0.0), vec2(1.0));
      float d = texture(u_depthLinear, suv).r;
      if (d > 0.0 && d < minDepth) {
        minDepth = d;
        bestUv = suv;
      }
    }
  }
  vec2 vel = texture(u_velocity, bestUv).rg;
  vec3 c = texture(u_color, v_uv).rgb;
  float luma = dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
  outColor = vec4(vel.x, vel.y, luma, minDepth);
}
`;

export const SGSR2_CONVERT_WGSL = /* wgsl */ `
struct Sgsr2ConvertUniforms {
  values: array<vec4<f32>, 1>,
};
@group(0) @binding(0) var<uniform> u_pass: Sgsr2ConvertUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;
@group(0) @binding(4) var u_velocity: texture_2d<f32>;

@fragment fn fs_sgsr2_convert(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let depth_dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  var min_depth = 3.0e38;
  var best_uv = uv;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let suv = clamp(uv + vec2<f32>(f32(dx), f32(dy)) * tx, vec2<f32>(0.0), vec2<f32>(1.0));
      let dpx = clamp(vec2<i32>(suv * vec2<f32>(depth_dim)), vec2<i32>(0), max(depth_dim - vec2<i32>(1), vec2<i32>(0)));
      let d = textureLoad(u_depthLinear, dpx, 0).r;
      if (d > 0.0 && d < min_depth) {
        min_depth = d;
        best_uv = suv;
      }
    }
  }
  let vel_dim = vec2<i32>(textureDimensions(u_velocity, 0));
  let vpx = clamp(vec2<i32>(best_uv * vec2<f32>(vel_dim)), vec2<i32>(0), max(vel_dim - vec2<i32>(1), vec2<i32>(0)));
  let vel = textureLoad(u_velocity, vpx, 0).rg;
  let c = textureSampleLevel(u_color, u_sampler, uv, 0.0).rgb;
  let luma = dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
  return vec4<f32>(vel.x, vel.y, luma, min_depth);
}
`;

export const SGSR2_UPSCALE_COMPUTE_WGSL = /* wgsl */ `
struct Sgsr2UpscaleUniforms {
  params0: vec4<f32>,
  params1: vec4<f32>,
  params2: vec4<f32>,
  params3: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u_sgsr2: Sgsr2UpscaleUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_history: texture_2d<f32>;
@group(0) @binding(4) var u_motionDepth: texture_2d<f32>;
@group(0) @binding(5) var u_output: texture_storage_2d<rgba16float, write>;

fn sgsr2_rgb_to_ycocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
fn sgsr2_ycocg_to_rgb(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

@compute @workgroup_size(8, 8, 1)
fn cs_sgsr2_upscale(@builtin(global_invocation_id) gid: vec3<u32>) {
  let out_dim = vec2<i32>(textureDimensions(u_output));
  let pixel = vec2<i32>(gid.xy);
  if (pixel.x >= out_dim.x || pixel.y >= out_dim.y) { return; }

  let out_size = max(vec2<f32>(out_dim), vec2<f32>(1.0));
  let render_size = max(u_sgsr2.params1.xy, vec2<f32>(1.0));
  let inv_render = vec2<f32>(1.0) / render_size;
  let uv = (vec2<f32>(pixel) + vec2<f32>(0.5)) / out_size;
  let curr_uv = clamp(uv + u_sgsr2.params2.xy, vec2<f32>(0.0), vec2<f32>(1.0));

  let curr = textureSampleLevel(u_color, u_sampler, curr_uv, 0.0);
  let md = textureSampleLevel(u_motionDepth, u_sampler, curr_uv, 0.0);
  let prev_uv = uv - md.xy;
  let oob = any(prev_uv < vec2<f32>(0.0)) || any(prev_uv >= vec2<f32>(1.0));

  // Lightweight 5-tap cross YCoCg AABB for mobile bandwidth efficiency.
  let c_n = sgsr2_rgb_to_ycocg(textureSampleLevel(u_color, u_sampler, clamp(curr_uv + vec2<f32>(0.0, -inv_render.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
  let c_s = sgsr2_rgb_to_ycocg(textureSampleLevel(u_color, u_sampler, clamp(curr_uv + vec2<f32>(0.0,  inv_render.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
  let c_w = sgsr2_rgb_to_ycocg(textureSampleLevel(u_color, u_sampler, clamp(curr_uv + vec2<f32>(-inv_render.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
  let c_e = sgsr2_rgb_to_ycocg(textureSampleLevel(u_color, u_sampler, clamp(curr_uv + vec2<f32>( inv_render.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
  let c_c = sgsr2_rgb_to_ycocg(curr.rgb);

  let mu = (c_c + c_n + c_s + c_w + c_e) * 0.2;
  let m2 = (c_c * c_c + c_n * c_n + c_s * c_s + c_w * c_w + c_e * c_e) * 0.2;
  let sigma = sqrt(max(m2 - mu * mu, vec3<f32>(0.0)));
  let gamma = max(u_sgsr2.params2.z, 0.5);

  var out_rgb = curr.rgb;
  if (u_sgsr2.params3.w > 0.5 && !oob) {
    let hist = textureSampleLevel(u_history, u_sampler, prev_uv, 0.0).rgb;
    let clamped_hist = max(sgsr2_ycocg_to_rgb(clamp(sgsr2_rgb_to_ycocg(hist), mu - gamma * sigma, mu + gamma * sigma)), vec3<f32>(0.0));
    let motion_px = length(md.xy * out_size);
    let alpha_w = mix(u_sgsr2.params2.w, u_sgsr2.params3.z, clamp(motion_px / 4.0, 0.0, 1.0));
    out_rgb = mix(curr.rgb, clamped_hist, clamp(alpha_w, 0.0, 0.95));
  }
  textureStore(u_output, pixel, vec4<f32>(out_rgb, curr.a));
}
`;

export const SGSR2_FRAGMENT_BODY_GLSL = /* glsl */ `
uniform vec4 u_upParams0; // [scale, sharpness, reactiveMask, depthDisocclusionThreshold]
uniform vec4 u_upParams1; // [renderW, renderH, outputW, outputH]
uniform vec4 u_upParams2; // [jitterUvX, jitterUvY, varianceGamma, feedbackMax]

vec3 sgsr2RgbToYCoCg(vec3 c) {
  return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}

vec3 sgsr2YCoCgToRgb(vec3 c) {
  return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec2 sampleUv = clamp(v_uv + u_upParams2.xy, vec2(0.0), vec2(1.0));
  vec4 center = texture(u_color, sampleUv);

  // Mobile 5-tap cross reconstruction with depth-edge awareness and YCoCg variance clamp.
  vec3 cN = texture(u_color, clamp(sampleUv + vec2(0.0, -tx.y), vec2(0.0), vec2(1.0))).rgb;
  vec3 cS = texture(u_color, clamp(sampleUv + vec2(0.0,  tx.y), vec2(0.0), vec2(1.0))).rgb;
  vec3 cW = texture(u_color, clamp(sampleUv + vec2(-tx.x, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 cE = texture(u_color, clamp(sampleUv + vec2( tx.x, 0.0), vec2(0.0), vec2(1.0))).rgb;

  float dc = texture(u_depthLinear, sampleUv).r;
  float depthScale = max(u_upParams0.w * max(dc, 0.25), 1e-4);
  float wn = exp(-abs(texture(u_depthLinear, clamp(sampleUv + vec2(0.0, -tx.y), vec2(0.0), vec2(1.0))).r - dc) / depthScale);
  float ws = exp(-abs(texture(u_depthLinear, clamp(sampleUv + vec2(0.0,  tx.y), vec2(0.0), vec2(1.0))).r - dc) / depthScale);
  float ww = exp(-abs(texture(u_depthLinear, clamp(sampleUv + vec2(-tx.x, 0.0), vec2(0.0), vec2(1.0))).r - dc) / depthScale);
  float we = exp(-abs(texture(u_depthLinear, clamp(sampleUv + vec2( tx.x, 0.0), vec2(0.0), vec2(1.0))).r - dc) / depthScale);

  vec3 yC = sgsr2RgbToYCoCg(center.rgb);
  vec3 yN = sgsr2RgbToYCoCg(cN);
  vec3 yS = sgsr2RgbToYCoCg(cS);
  vec3 yW = sgsr2RgbToYCoCg(cW);
  vec3 yE = sgsr2RgbToYCoCg(cE);
  vec3 mu = (yC + yN + yS + yW + yE) * 0.2;
  vec3 m2 = (yC * yC + yN * yN + yS * yS + yW * yW + yE * yE) * 0.2;
  vec3 sigma = sqrt(max(m2 - mu * mu, vec3(0.0)));

  vec3 neighborAvg = (cN * wn + cS * ws + cW * ww + cE * we) / max(wn + ws + ww + we, 1e-4);
  vec3 sharpened = center.rgb + (center.rgb - neighborAvg) * (u_upParams0.y * 0.65);
  vec3 clamped = max(sgsr2YCoCgToRgb(clamp(sgsr2RgbToYCoCg(sharpened), mu - u_upParams2.z * sigma, mu + u_upParams2.z * sigma)), vec3(0.0));
  outColor = vec4(clamped, center.a);
}
`;

export const SGSR2_GLSL = `${UPSCALER_STANDALONE_GLSL_PRELUDE}${SGSR2_FRAGMENT_BODY_GLSL}`;

export const SGSR2_WGSL = /* wgsl */ `
struct Sgsr2PassUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_upParams0, [2]=u_upParams1, [3]=u_upParams2
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: Sgsr2PassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn sgsr2_p_rgb_to_ycocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}

fn sgsr2_p_ycocg_to_rgb(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

fn sgsr2_p_depth(uv: vec2<f32>) -> f32 {
  let dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dim)), vec2<i32>(0), max(dim - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, px, 0).r;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let p0 = u_pass.values[1];
  let p2 = u_pass.values[3];
  let sample_uv = clamp(uv + p2.xy, vec2<f32>(0.0), vec2<f32>(1.0));
  let center = textureSampleLevel(u_color, u_sampler, sample_uv, 0.0);

  let uv_n = clamp(sample_uv + vec2<f32>(0.0, -tx.y), vec2<f32>(0.0), vec2<f32>(1.0));
  let uv_s = clamp(sample_uv + vec2<f32>(0.0,  tx.y), vec2<f32>(0.0), vec2<f32>(1.0));
  let uv_w = clamp(sample_uv + vec2<f32>(-tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0));
  let uv_e = clamp(sample_uv + vec2<f32>( tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0));

  let c_n = textureSampleLevel(u_color, u_sampler, uv_n, 0.0).rgb;
  let c_s = textureSampleLevel(u_color, u_sampler, uv_s, 0.0).rgb;
  let c_w = textureSampleLevel(u_color, u_sampler, uv_w, 0.0).rgb;
  let c_e = textureSampleLevel(u_color, u_sampler, uv_e, 0.0).rgb;

  let dc = sgsr2_p_depth(sample_uv);
  let depth_scale = max(p0.w * max(dc, 0.25), 1e-4);
  let wn = exp(-abs(sgsr2_p_depth(uv_n) - dc) / depth_scale);
  let ws = exp(-abs(sgsr2_p_depth(uv_s) - dc) / depth_scale);
  let ww = exp(-abs(sgsr2_p_depth(uv_w) - dc) / depth_scale);
  let we = exp(-abs(sgsr2_p_depth(uv_e) - dc) / depth_scale);

  let y_c = sgsr2_p_rgb_to_ycocg(center.rgb);
  let y_n = sgsr2_p_rgb_to_ycocg(c_n);
  let y_s = sgsr2_p_rgb_to_ycocg(c_s);
  let y_w = sgsr2_p_rgb_to_ycocg(c_w);
  let y_e = sgsr2_p_rgb_to_ycocg(c_e);
  let mu = (y_c + y_n + y_s + y_w + y_e) * 0.2;
  let m2 = (y_c * y_c + y_n * y_n + y_s * y_s + y_w * y_w + y_e * y_e) * 0.2;
  let sigma = sqrt(max(m2 - mu * mu, vec3<f32>(0.0)));

  let neighbor_avg = (c_n * wn + c_s * ws + c_w * ww + c_e * we) / max(wn + ws + ww + we, 1e-4);
  let sharpened = center.rgb + (center.rgb - neighbor_avg) * (p0.y * 0.65);
  let clamped = max(sgsr2_p_ycocg_to_rgb(clamp(sgsr2_p_rgb_to_ycocg(sharpened), mu - p2.z * sigma, mu + p2.z * sigma)), vec3<f32>(0.0));
  return vec4<f32>(clamped, center.a);
}
`;

/* ========================================================================== */
/* Shader Bundle Registry                                                     */
/* ========================================================================== */

const DEFAULT_UPSCALER_UNIFORMS = buildUpscalerUniforms();

export const UPSCALER_SHADER_BUNDLES: Readonly<Record<ResolvedUpscalerMode, UpscalerShaderBundle>> = Object.freeze({
  "fsr3-webgpu": Object.freeze({
    mode: "fsr3-webgpu",
    temporal: true,
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth"] as const),
    glsl: FSR3_WEBGPU_GLSL,
    fragmentBodyGlsl: FSR3_WEBGPU_FRAGMENT_BODY_GLSL,
    wgsl: FSR3_WEBGPU_WGSL,
    computeWgsl: FSR3_WEBGPU_COMPUTE_WGSL,
    stages: Object.freeze({
      rcas: Object.freeze({ glsl: FSR1_RCAS_GLSL, wgsl: FSR1_RCAS_WGSL })
    }),
    defaultUniforms: DEFAULT_UPSCALER_UNIFORMS
  }),
  taau: Object.freeze({
    mode: "taau",
    temporal: true,
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth"] as const),
    glsl: TAAU_GLSL,
    fragmentBodyGlsl: TAAU_FRAGMENT_BODY_GLSL,
    wgsl: TAAU_WGSL,
    stages: Object.freeze({
      resolve: Object.freeze({ glsl: TAAU_TEMPORAL_RESOLVE_GLSL, wgsl: TAAU_TEMPORAL_RESOLVE_WGSL }),
      rcas: Object.freeze({ glsl: FSR1_RCAS_GLSL, wgsl: FSR1_RCAS_WGSL })
    }),
    defaultUniforms: DEFAULT_UPSCALER_UNIFORMS
  }),
  fsr1: Object.freeze({
    mode: "fsr1",
    temporal: false,
    order: "before-tonemap",
    inputs: Object.freeze(["color"] as const),
    glsl: FSR1_GLSL,
    fragmentBodyGlsl: FSR1_FRAGMENT_BODY_GLSL,
    wgsl: FSR1_WGSL,
    stages: Object.freeze({
      rcas: Object.freeze({ glsl: FSR1_RCAS_GLSL, wgsl: FSR1_RCAS_WGSL })
    }),
    defaultUniforms: DEFAULT_UPSCALER_UNIFORMS
  }),
  sgsr1: Object.freeze({
    mode: "sgsr1",
    temporal: false,
    order: "before-tonemap",
    inputs: Object.freeze(["color"] as const),
    glsl: SGSR1_GLSL,
    fragmentBodyGlsl: SGSR1_FRAGMENT_BODY_GLSL,
    wgsl: SGSR1_WGSL,
    defaultUniforms: DEFAULT_UPSCALER_UNIFORMS
  }),
  sgsr2: Object.freeze({
    mode: "sgsr2",
    temporal: true,
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth"] as const),
    glsl: SGSR2_GLSL,
    fragmentBodyGlsl: SGSR2_FRAGMENT_BODY_GLSL,
    wgsl: SGSR2_WGSL,
    computeWgsl: SGSR2_UPSCALE_COMPUTE_WGSL,
    stages: Object.freeze({
      convert: Object.freeze({ glsl: SGSR2_CONVERT_GLSL, wgsl: SGSR2_CONVERT_WGSL }),
      upscale: Object.freeze({ glsl: SGSR2_GLSL, wgsl: SGSR2_WGSL, computeWgsl: SGSR2_UPSCALE_COMPUTE_WGSL })
    }),
    defaultUniforms: DEFAULT_UPSCALER_UNIFORMS
  })
});

export function getUpscalerShaderBundle(
  mode: UpscalerMode = "auto",
  capabilities?: UpscalerCapabilities
): UpscalerShaderBundle {
  const resolved = resolveUpscalerMode(mode, capabilities);
  return UPSCALER_SHADER_BUNDLES[resolved];
}

/* ========================================================================== */
/* TemporalUpscaler Zero-Allocation Runtime Controller                        */
/* ========================================================================== */

interface MutableUpscalerFrameState {
  frameIndex: number;
  activeMode: ResolvedUpscalerMode;
  scale: number;
  renderWidth: number;
  renderHeight: number;
  outputWidth: number;
  outputHeight: number;
  jitterPxX: number;
  jitterPxY: number;
  jitterUvX: number;
  jitterUvY: number;
  historyValid: boolean;
  readonly uniformBuffer: Float32Array;
}

/**
 * Stateful per-view temporal/spatial upscaler controller.
 * Preallocates all `Float32Array` uniform buffers, jitter scratch arrays,
 * projection scratch matrices, and frame-state views so `beginFrame(...)` and
 * `applyCameraJitter(...)` perform 0 allocations on steady frames.
 */
export class TemporalUpscaler {
  readonly options: NormalizedTemporalUpscalerOptions;
  readonly activeMode: ResolvedUpscalerMode;
  readonly dynamicController: DynamicResolutionController | null;

  private readonly uniformBuffer: Float32Array;
  private readonly jitterScratch: Float32Array;
  private readonly prevJitterUvScratch: Float32Array;
  private readonly renderDimScratch: Int32Array;
  private readonly projScratch: Float32Array;
  private readonly frameState: MutableUpscalerFrameState;
  private frameCounter = 0;
  private historyInitialized = false;
  private disposed = false;

  constructor(options: TemporalUpscalerOptions = {}, capabilities: UpscalerCapabilities = {}) {
    this.options = validateUpscalerOptions(options);
    this.activeMode = resolveUpscalerMode(this.options.mode, capabilities);
    this.dynamicController = this.options.dynamicScale
      ? new DynamicResolutionController(this.options.dynamicScale, this.options.scale)
      : null;

    // Preallocated scratch buffers (0 steady-frame allocations).
    this.uniformBuffer = new Float32Array(16);
    this.jitterScratch = new Float32Array(2);
    this.prevJitterUvScratch = new Float32Array(2);
    this.renderDimScratch = new Int32Array(2);
    this.projScratch = new Float32Array(16);

    this.frameState = {
      frameIndex: 0,
      activeMode: this.activeMode,
      scale: this.dynamicController ? this.dynamicController.currentScale : this.options.scale,
      renderWidth: this.options.renderSize[0],
      renderHeight: this.options.renderSize[1],
      outputWidth: this.options.outputSize[0],
      outputHeight: this.options.outputSize[1],
      jitterPxX: 0,
      jitterPxY: 0,
      jitterUvX: 0,
      jitterUvY: 0,
      historyValid: false,
      uniformBuffer: this.uniformBuffer
    };
  }

  get isTemporal(): boolean {
    return UPSCALER_SHADER_BUNDLES[this.activeMode].temporal;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  getShaderBundle(): UpscalerShaderBundle {
    return UPSCALER_SHADER_BUNDLES[this.activeMode];
  }

  /**
   * Advances one frame, updating dynamic scale, render dimensions, Halton(2,3) jitter,
   * and the preallocated 16-float uniform buffer with **0 heap allocations**.
   */
  beginFrame(
    outputWidth: number,
    outputHeight: number,
    lastFrameMs?: number,
    gpuMs?: number | null
  ): TemporalUpscalerFrameState {
    if (this.disposed) {
      throw new Error("TemporalUpscaler: cannot call beginFrame() after dispose().");
    }
    const outW = Math.max(1, Math.round(Number.isFinite(outputWidth) ? outputWidth : this.options.outputSize[0]));
    const outH = Math.max(1, Math.round(Number.isFinite(outputHeight) ? outputHeight : this.options.outputSize[1]));

    let scale = this.options.scale;
    if (this.dynamicController) {
      scale = lastFrameMs !== undefined
        ? this.dynamicController.recordFrame(lastFrameMs, gpuMs)
        : this.dynamicController.currentScale;
      this.dynamicController.computeRenderDimensionsInto(outW, outH, this.renderDimScratch, 0);
    } else {
      this.renderDimScratch[0] = Math.max(1, Math.round(outW * scale));
      this.renderDimScratch[1] = Math.max(1, Math.round(outH * scale));
    }

    const renderW = this.renderDimScratch[0]!;
    const renderH = this.renderDimScratch[1]!;

    // Output resize invalidates temporal history cleanly.
    if (outW !== this.frameState.outputWidth || outH !== this.frameState.outputHeight) {
      this.historyInitialized = false;
    }

    this.prevJitterUvScratch[0] = this.frameState.jitterUvX;
    this.prevJitterUvScratch[1] = this.frameState.jitterUvY;

    if (this.isTemporal) {
      computeHaltonJitterInto(this.frameCounter, this.options.jitterLength, this.jitterScratch, 0);
    } else {
      this.jitterScratch[0] = 0;
      this.jitterScratch[1] = 0;
    }

    const jxPx = this.jitterScratch[0]!;
    const jyPx = this.jitterScratch[1]!;
    const jxUv = jxPx / renderW;
    const jyUv = jyPx / renderH;

    // Pack 4 vec4 uniforms in-place (zero allocations).
    const u = this.uniformBuffer;
    u[0] = scale;
    u[1] = this.options.sharpness;
    u[2] = this.options.reactiveMask ? 1 : 0;
    u[3] = this.options.depthDisocclusionThreshold;
    u[4] = renderW;
    u[5] = renderH;
    u[6] = outW;
    u[7] = outH;
    u[8] = jxUv;
    u[9] = jyUv;
    u[10] = this.options.varianceGamma;
    u[11] = this.options.feedbackMax;
    u[12] = this.prevJitterUvScratch[0]!;
    u[13] = this.prevJitterUvScratch[1]!;
    u[14] = this.options.feedbackMin;
    u[15] = this.historyInitialized ? 1 : 0;

    const st = this.frameState;
    st.frameIndex = this.frameCounter;
    st.scale = scale;
    st.renderWidth = renderW;
    st.renderHeight = renderH;
    st.outputWidth = outW;
    st.outputHeight = outH;
    st.jitterPxX = jxPx;
    st.jitterPxY = jyPx;
    st.jitterUvX = jxUv;
    st.jitterUvY = jyUv;
    st.historyValid = this.historyInitialized;

    this.frameCounter += 1;
    this.historyInitialized = true;
    return st;
  }

  /**
   * Applies the active frame's Halton(2, 3) sub-pixel jitter to `projMatrix` using
   * the preallocated 16-float scratch matrix (0 steady-frame allocations).
   */
  applyCameraJitter(projMatrix: ArrayLike<number>): Float32Array {
    if (this.disposed) {
      throw new Error("TemporalUpscaler: cannot call applyCameraJitter() after dispose().");
    }
    return applyJitterToProjectionMatrix(
      projMatrix,
      this.frameState.jitterPxX,
      this.frameState.jitterPxY,
      this.frameState.renderWidth,
      this.frameState.renderHeight,
      this.projScratch
    );
  }

  /** Invalidates temporal history (call on camera cuts, teleports, or floating-origin recenter). */
  resetHistory(): void {
    this.historyInitialized = false;
    this.frameState.historyValid = false;
    this.uniformBuffer[15] = 0;
  }

  dispose(): void {
    this.disposed = true;
    this.historyInitialized = false;
  }
}
