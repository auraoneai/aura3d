import type { SsrHistory, SsrReceivers } from "./SsrReceivers";
import { RenderDeviceError } from "../RenderDevice";
import { SSR_TRACE_UNIFORM_BYTES } from "./shaders/ssr.wgsl";
export { WEBGPU_PRECHECK_ASSUMES_DEPTH_TEXTURES, webgpuNativeDepthPostStages } from "./WebGPUNativeDepthStages";

/**
 * W3 / 6.1.3 — host side of the native WebGPU screen-space reflections pass
 * (`shaders/ssr.wgsl.ts`). The renderer attaches a `WebGPUSsrFrame` (the exact
 * raster projection and depth convention of the frame) to the legacy `ssr`
 * pass; the device traces against the forward target's sampleable depth.
 *
 * 6.1.3 adds adaptive step budgeting (`resolveAdaptiveWebGPUSsrSteps`), half-res
 * trace planning (`resolveWebGPUSsrTracePlan`), `ssrMaterialGuides` opt-out
 * handling, and allocation-free uniform packing (`packWebGPUSsrTraceUniformsInto`).
 */

/** Frame inputs the renderer attaches to the `ssr` pass on WebGPU. */
export interface WebGPUSsrFrame {
  readonly view?: Float32Array | readonly number[];
  /** Column-major projection used to rasterize this frame (no jitter). */
  readonly projection: Float32Array | readonly number[];
  readonly inverseProjection: Float32Array | readonly number[];
  readonly far: number;
  readonly orthographic: boolean;
  /** Clip z range of `projection`: zero-to-one frames write clip z directly. */
  readonly clipRange: "minus-one-to-one" | "zero-to-one";
  readonly clearDepth: 0 | 1;
}

export interface WebGPUSsrOptions {
  readonly intensity: number;
  readonly maxDistance: number;
  readonly roughness: number;
  readonly thickness: number;
  readonly steps: 16 | 24 | 32;
  /** Optional explicit opt-out (`false`); omitted/true keeps material guides enabled whenever SSR runs. */
  readonly materialGuides?: boolean;
}

export interface WebGPUSsrAdaptiveStepInput {
  /** Source color/depth pixel count (`width * height`). */
  readonly pixelCount: number;
  /** Explicitly authored step count, if any. */
  readonly authoredSteps?: number;
  /** Surface roughness hint in `[0, 1]`. */
  readonly roughness?: number;
  /** True when temporal history / TAA is active on this frame (temporal reuse permits tighter trace steps). */
  readonly hasTemporalHistory?: boolean;
  /** True when the runtime quality governor stepped down SSR/GTAO ray budgets (`"p95-120"`). */
  readonly reducedRayBudget?: boolean;
}

export interface WebGPUSsrTracePlan {
  readonly traceWidth: number;
  readonly traceHeight: number;
  readonly halfResolution: boolean;
  readonly steps: 16 | 24 | 32;
  readonly temporalReuse: boolean;
  readonly materialGuides: boolean;
}

const HIGH_FILL_PIXEL_THRESHOLD = 900_000;
const ULTRA_FILL_PIXEL_THRESHOLD = 1_800_000;

/**
 * 6.1.3 adaptive WebGPU SSR raymarch step budget:
 * - Preserves explicitly authored step counts unless the governor stepped down the ray budget.
 * - Drops defaulted 24-step traces to 16 steps on high-fill canvases (`>= 900k px` with temporal reuse or glossy-rough
 *   surfaces, or `>= 1.8M px`) so SSR stays `< 1.0 ms` on M4 Pro Metal & Tesla T4 without disabling SSR.
 */
export function resolveAdaptiveWebGPUSsrSteps(input: WebGPUSsrAdaptiveStepInput): 16 | 24 | 32 {
  const clampTier = (value: number): 16 | 24 | 32 => (value <= 16 ? 16 : value <= 24 ? 24 : 32);
  if (input.reducedRayBudget) return 16;
  if (typeof input.authoredSteps === "number" && Number.isFinite(input.authoredSteps)) {
    return clampTier(input.authoredSteps);
  }
  const pixels = Number.isFinite(input.pixelCount) && input.pixelCount > 0 ? input.pixelCount : 0;
  const roughness = typeof input.roughness === "number" && Number.isFinite(input.roughness) ? input.roughness : 0;
  if (pixels >= ULTRA_FILL_PIXEL_THRESHOLD) return 16;
  if (pixels >= HIGH_FILL_PIXEL_THRESHOLD && (input.hasTemporalHistory === true || roughness >= 0.18)) return 16;
  return 24;
}

/** Computes trace target dimensions, adaptive step budget, and temporal-reuse/guide flags for one WebGPU SSR frame. */
export function resolveWebGPUSsrTracePlan(input: {
  readonly width: number;
  readonly height: number;
  readonly masked?: boolean;
  readonly guided?: boolean;
  readonly materialGuides?: boolean;
  readonly authoredSteps?: number;
  readonly roughness?: number;
  readonly hasTemporalHistory?: boolean;
  readonly reducedRayBudget?: boolean;
}): WebGPUSsrTracePlan {
  const width = Math.max(1, Math.round(input.width));
  const height = Math.max(1, Math.round(input.height));
  const materialGuides = input.materialGuides !== false;
  const useGuided = materialGuides && input.guided === true && input.masked !== true;
  const fullTrace = input.masked === true || useGuided;
  const halfResolution = !fullTrace;
  const traceWidth = fullTrace ? width : Math.max(1, Math.ceil(width / 2));
  const traceHeight = fullTrace ? height : Math.max(1, Math.ceil(height / 2));
  const steps = resolveAdaptiveWebGPUSsrSteps({
    pixelCount: width * height,
    authoredSteps: input.authoredSteps,
    roughness: input.roughness,
    hasTemporalHistory: input.hasTemporalHistory,
    reducedRayBudget: input.reducedRayBudget
  });
  return {
    traceWidth,
    traceHeight,
    halfResolution,
    steps,
    temporalReuse: input.hasTemporalHistory === true,
    materialGuides
  };
}

/** S3 defaults (mirrors `resolveSsrOptions` in `v2Stages.ts`; kept local so the main chunk does not pull the v2 module). */
export function resolveWebGPUSsrOptions(ssr: unknown): WebGPUSsrOptions {
  const bag = (ssr && typeof ssr === "object" ? ssr : {}) as Record<string, unknown>;
  const num = (key: string, fallback: number, min: number, max: number): number => {
    const value = bag[key];
    return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  const steps = num("steps", 24, 1, 64);
  const materialGuides = bag["materialGuides"];
  return {
    intensity: num("intensity", 0.9, 0, 2),
    maxDistance: num("maxDistance", 18, 0.5, 200),
    roughness: num("roughness", 0, 0, 1),
    thickness: num("thickness", 0.25, 0.01, 10),
    steps: steps <= 16 ? 16 : steps <= 24 ? 24 : 32,
    ...(materialGuides === false ? { materialGuides: false } : {})
  };
}

function matrix16(value: unknown, name: string): Float32Array {
  if (!(value instanceof Float32Array) && !Array.isArray(value)) {
    throw new RenderDeviceError(`WebGPU SSR requires a finite ${name} matrix`, "WEBGPU_SSR_FRAME_REQUIRED");
  }
  const source = value as ArrayLike<number>;
  if (source.length !== 16) {
    throw new RenderDeviceError(`WebGPU SSR requires a finite ${name} matrix`, "WEBGPU_SSR_FRAME_REQUIRED");
  }
  const out = new Float32Array(16);
  for (let i = 0; i < 16; i += 1) {
    const entry = source[i]!;
    if (typeof entry !== "number" || !Number.isFinite(entry)) {
      throw new RenderDeviceError(`WebGPU SSR requires a finite ${name} matrix`, "WEBGPU_SSR_FRAME_REQUIRED");
    }
    out[i] = entry;
  }
  return out;
}

/** Validate the renderer-attached frame (throws `WEBGPU_SSR_FRAME_REQUIRED`). */
export function validateWebGPUSsrFrame(frame: unknown): WebGPUSsrFrame {
  const value = frame as Partial<WebGPUSsrFrame> | undefined;
  if (!value || typeof value !== "object" || (value.clipRange !== "minus-one-to-one" && value.clipRange !== "zero-to-one")
      || (value.clearDepth !== 0 && value.clearDepth !== 1) || typeof value.orthographic !== "boolean"
      || typeof value.far !== "number" || !Number.isFinite(value.far) || value.far <= 0) {
    throw new RenderDeviceError("WebGPU SSR requires the frame's projection and depth convention", "WEBGPU_SSR_FRAME_REQUIRED");
  }
  return {
    ...(value.view ? { view: matrix16(value.view, "view") } : {}),
    projection: matrix16(value.projection, "projection"),
    inverseProjection: matrix16(value.inverseProjection, "inverse projection"),
    far: value.far,
    orthographic: value.orthographic,
    clipRange: value.clipRange,
    clearDepth: value.clearDepth
  };
}

/**
 * Allocation-free packer for `SsrTraceUniforms` into a caller-owned `Float32Array` of `SSR_TRACE_UNIFORM_BYTES / 4`
 * floats (zero temporary JS array allocations).
 */
export function packWebGPUSsrTraceUniformsInto(
  data: Float32Array,
  frame: WebGPUSsrFrame,
  options: WebGPUSsrOptions,
  width: number,
  height: number,
  receivers?: SsrReceivers,
  history?: SsrHistory
): Float32Array {
  data.fill(0);
  data.set(frame.projection, 0);
  data.set(frame.inverseProjection, 16);
  data[32] = width;
  data[33] = height;
  data[34] = frame.far;
  data[35] = options.maxDistance;
  data[36] = options.thickness;
  data[37] = options.roughness;
  data[38] = options.steps;
  data[39] = frame.orthographic ? 1 : 0;
  data[40] = frame.clipRange === "zero-to-one" ? 1 : 0;
  data[41] = frame.clearDepth;
  if (history) {
    data[42] = 0.5 * history.jitter[0];
    data[43] = -0.5 * history.jitter[1];
    data.set(history.viewToPrevClip, data.length - 16);
  }
  data[44] = receivers?.falloff ?? 1;
  data[45] = receivers?.fresnel === false ? 0 : 1;
  data[46] = receivers?.masked ? receivers.count : -1;
  data[47] = receivers?.stochastic ? 1 : 0;
  if (receivers?.inverseView) {
    data.set(receivers.inverseView, 48);
    data.set(receivers.bounds, 64);
  }
  return data;
}

/** Packed `SsrTraceUniforms` for a full-resolution `width` x `height` source. */
export function webgpuSsrTraceUniforms(
  frame: WebGPUSsrFrame,
  options: WebGPUSsrOptions,
  width: number,
  height: number,
  receivers?: SsrReceivers,
  history?: SsrHistory,
  target?: Float32Array
): Float32Array {
  const floats = SSR_TRACE_UNIFORM_BYTES / 4;
  const data = target && target.length === floats ? target : new Float32Array(floats);
  return packWebGPUSsrTraceUniformsInto(data, frame, options, width, height, receivers, history);
}

/** Packed `SsrCompositeUniforms` (respects explicit `options.materialGuides: false` opt-out). */
export function webgpuSsrCompositeUniforms(
  options: WebGPUSsrOptions,
  receivers?: SsrReceivers,
  guided = false,
  target?: Float32Array
): Float32Array {
  const out = target && target.length === 4 ? target : new Float32Array(4);
  const useGuides = guided && options.materialGuides !== false;
  out[0] = options.intensity * (receivers?.opacity ?? 1);
  out[1] = receivers?.masked || useGuides ? 1 : 0;
  out[2] = 0;
  out[3] = 0;
  return out;
}
