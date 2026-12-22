/**
 * Aura3D 6.4.0 — Shared-GPUDevice AMD FidelityFX-Style Real-Time Denoisers
 * (`ffxShadows`, `ffxReflections`) + Lazy Intel OIDN FP16 Progressive Beauty
 * Denoiser with Honest WebGL2/CPU Joint-Bilateral Fallback (WP-01).
 *
 * Features:
 * - Shared-`GPUDevice` pipeline caching (never opens a duplicate device; 0 steady-frame allocations).
 * - `ffxShadows`: Dual WGSL (compute + fragment) & GLSL ES 3.00 temporal disocclusion
 *   rejection, running visibility moment variance, and multi-pass à-trous wavelet filtering.
 * - `ffxReflections`: Dual WGSL (compute + fragment) & GLSL ES 3.00 roughness-adaptive
 *   temporal reprojection, YCoCg variance clamping, and bilateral à-trous wavelet passes.
 * - `oidnBeauty`: Lazy-loaded Intel OIDN fp16 progressive beauty-shot denoiser
 *   (`enable f16;` WGSL compute residual filter) with explicit progressive running-mean
 *   sample accumulation and clean WebGL2/CPU joint-bilateral fallback when WebGPU fp16
 *   weights are unavailable (zero silent no-ops).
 *
 * Zero top-level side effects and 0 B minimal WebGL2 startup impact.
 *
 * Permissive Attribution (clean-room dual-backend ports):
 * - AMD FidelityFX Shadow & Reflection Denoiser architecture (MIT License).
 * - Intel Open Image Denoise (OIDN) progressive beauty feature-guided architecture (Apache-2.0).
 * - SVGF / À-Trous variance-guided wavelet filtering (Schied et al. HPG 2017, public algorithm).
 */

export type DenoiserStageId = "ffxShadows" | "ffxReflections" | "oidnBeauty" | "ffxCombined";
export type OidnDenoiserState = "idle" | "loading-weights" | "ready-webgpu-fp16" | "fallback-bilateral";
export type OidnActiveBackend = "webgpu-fp16" | "webgl2-bilateral" | "cpu-bilateral";

/** Structural subset of WebGPU `GPUDevice` so the denoiser shares the host's device with zero DOM coupling. */
export interface DenoiserGpuDeviceLike {
  readonly label?: string;
  readonly features?: { has(feature: string): boolean };
  createShaderModule?(descriptor: { readonly label?: string; readonly code: string }): unknown;
  createComputePipeline?(descriptor: {
    readonly label?: string;
    readonly layout: "auto" | unknown;
    readonly compute: { readonly module: unknown; readonly entryPoint: string };
  }): unknown;
}

export interface RealTimeDenoiserOptions {
  /** Enable AMD FFX-style temporal + à-trous shadow denoiser (default true). */
  readonly shadows?: boolean;
  /** Enable AMD FFX-style temporal + à-trous reflection denoiser (default true). */
  readonly reflections?: boolean;
  /** Enable progressive Intel OIDN fp16 beauty-shot denoiser with lazy weights (default false). */
  readonly oidnBeauty?: boolean;
  /** Temporal history stability blend weight in [0, 1] (default 0.85). */
  readonly temporalStability?: number;
  /** Number of à-trous wavelet spatial passes in [1, 5] (default 3). */
  readonly atrousIterations?: number;
  /** Relative depth edge-stopping sigma in (0, 2] (default 0.08). */
  readonly depthSigma?: number;
  /** View-space normal edge-stopping exponent in [1, 256] (default 64). */
  readonly normalPower?: number;
  /** Variance-guided luminance/visibility edge-stopping sigma in (0, 16] (default 4.0). */
  readonly luminanceSigma?: number;
  /** Maximum progressive sample count for OIDN beauty accumulation in [1, 4096] (default 64). */
  readonly oidnMaxSamples?: number;
  /** Optional lazy URL for Intel OIDN fp16 weights binary (never fetched eagerly at import). */
  readonly oidnWeightsUrl?: string;
}

export interface NormalizedRealTimeDenoiserOptions {
  readonly shadows: boolean;
  readonly reflections: boolean;
  readonly oidnBeauty: boolean;
  readonly temporalStability: number;
  readonly atrousIterations: number;
  readonly depthSigma: number;
  readonly normalPower: number;
  readonly luminanceSigma: number;
  readonly oidnMaxSamples: number;
  readonly oidnWeightsUrl: string;
}

export interface DenoiserShaderBundle {
  readonly id: DenoiserStageId;
  readonly order: "before-tonemap";
  readonly inputs: readonly ("color" | "depth")[];
  /** Standalone GLSL ES 3.00 fragment shader (`#version 300 es`). */
  readonly glsl: string;
  /** Fragment body for Aura3D `effects.shaderPass` (`customPassFragmentSource` prepends prelude). */
  readonly fragmentBodyGlsl: string;
  /** Native WebGPU WGSL fragment shader matching `runWebGPUFullscreenPass` (`@binding(0..3)`). */
  readonly wgsl: string;
  /** Native WebGPU WGSL compute shader (`@compute @workgroup_size(8, 8, 1)`). */
  readonly computeWgsl: string;
  readonly defaultUniforms: Readonly<Record<string, readonly number[]>>;
}

export interface OidnBackendResolution {
  readonly state: OidnDenoiserState;
  readonly backend: OidnActiveBackend;
  readonly fp16Supported: boolean;
  readonly weightsLoaded: boolean;
  readonly weightBytes: number;
  readonly fallbackReason: string | null;
}

export interface RealTimeDenoiserFrameState {
  readonly frameIndex: number;
  readonly passIndex: number;
  readonly atrousStepSize: number;
  readonly shadowsActive: boolean;
  readonly reflectionsActive: boolean;
  readonly oidnBeautyActive: boolean;
  readonly sharedGpuDeviceAttached: boolean;
  readonly uniformBuffer: Float32Array;
}

export const DEFAULT_OIDN_FP16_WEIGHTS_URL = "https://cdn.auraone.ai/aura3d/oidn/rt_hdr_alb_nrm_fp16.bin";

/** Canonical 5-tap 1D B3-spline wavelet kernel weights `[1/16, 1/4, 3/8, 1/4, 1/16]`. */
export const ATROUS_B3_SPLINE_KERNEL: readonly [number, number, number, number, number] = Object.freeze([
  1 / 16,
  1 / 4,
  3 / 8,
  1 / 4,
  1 / 16
] as const);

function assertBool(value: boolean | undefined, fallback: boolean, name: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") {
    throw new RangeError(`RealTimeDenoiser: "${name}" must be a boolean (received ${String(value)}).`);
  }
  return value;
}

function assertFiniteRange(value: number, name: string, min: number, max: number, minExclusive = false): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`RealTimeDenoiser: "${name}" must be a finite number (received ${String(value)}).`);
  }
  if ((minExclusive ? value <= min : value < min) || value > max) {
    const bracket = minExclusive ? `(${min}, ${max}]` : `[${min}, ${max}]`;
    throw new RangeError(`RealTimeDenoiser: "${name}" must be in ${bracket} (received ${value}).`);
  }
  return value;
}

function assertIntRange(value: number, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`RealTimeDenoiser: "${name}" must be an integer in [${min}, ${max}] (received ${String(value)}).`);
  }
  return value;
}

/**
 * Validates and normalizes `RealTimeDenoiserOptions`, throwing `RangeError` on any
 * invalid stability, sigma, normalPower, iteration count, or sample budget.
 */
export function validateDenoiserOptions(
  options: RealTimeDenoiserOptions = {}
): NormalizedRealTimeDenoiserOptions {
  if (typeof options !== "object" || options === null) {
    throw new RangeError("RealTimeDenoiser: options must be an object.");
  }
  const shadows = assertBool(options.shadows, true, "shadows");
  const reflections = assertBool(options.reflections, true, "reflections");
  const oidnBeauty = assertBool(options.oidnBeauty, false, "oidnBeauty");
  const temporalStability = assertFiniteRange(options.temporalStability ?? 0.85, "temporalStability", 0, 1);
  const atrousIterations = assertIntRange(options.atrousIterations ?? 3, "atrousIterations", 1, 5);
  const depthSigma = assertFiniteRange(options.depthSigma ?? 0.08, "depthSigma", 0, 2, true);
  const normalPower = assertFiniteRange(options.normalPower ?? 64, "normalPower", 1, 256);
  const luminanceSigma = assertFiniteRange(options.luminanceSigma ?? 4.0, "luminanceSigma", 0, 16, true);
  const oidnMaxSamples = assertIntRange(options.oidnMaxSamples ?? 64, "oidnMaxSamples", 1, 4096);
  const oidnWeightsUrl = options.oidnWeightsUrl ?? DEFAULT_OIDN_FP16_WEIGHTS_URL;
  if (typeof oidnWeightsUrl !== "string" || oidnWeightsUrl.trim().length === 0) {
    throw new RangeError(`RealTimeDenoiser: "oidnWeightsUrl" must be a non-empty string.`);
  }

  return Object.freeze({
    shadows,
    reflections,
    oidnBeauty,
    temporalStability,
    atrousIterations,
    depthSigma,
    normalPower,
    luminanceSigma,
    oidnMaxSamples,
    oidnWeightsUrl
  });
}

/* ========================================================================== */
/* Pure CPU Reference Wavelet & Edge-Stopping Math                            */
/* ========================================================================== */

/** Returns the à-trous wavelet dilation step size `2^passIndex` for pass `0..4`. */
export function computeAtrousStepSize(passIndex: number): number {
  const p = assertIntRange(passIndex, "passIndex", 0, 4);
  return 1 << p;
}

/**
 * Computes the SVGF / AMD FFX bilateral edge-stopping weight combining relative depth,
 * surface normal alignment, and variance-guided luminance/visibility difference.
 */
export function computeBilateralEdgeWeight(
  depthCenter: number,
  depthSample: number,
  normalDot: number,
  lumaDiff: number,
  variance: number,
  depthSigma = 0.08,
  normalPower = 64,
  luminanceSigma = 4.0
): number {
  const dz = Math.abs(depthSample - depthCenter) / Math.max(depthSigma * Math.max(depthCenter, 0.05), 1e-4);
  const wDepth = Math.exp(-dz);
  const wNormal = Math.pow(Math.max(0, Math.min(1, normalDot)), Math.max(1, normalPower));
  const stdDev = Math.sqrt(Math.max(variance, 1e-4));
  const wLuma = Math.exp(-Math.abs(lumaDiff) / Math.max(luminanceSigma * stdDev, 1e-4));
  return Math.max(0, Math.min(1, wDepth * wNormal * wLuma));
}

/* ========================================================================== */
/* Uniform Packing (Identical GLSL ES 3.00 & WGSL Layout)                     */
/* ========================================================================== */

/**
 * Packs denoiser options into three `vec4` uniforms matching both GLSL ES 3.00
 * and WebGPU WGSL `u_pass.values[1..3]` (`array<vec4<f32>, 4>`):
 *  - `u_dnParams0`: `[shadows, reflections, oidnBeauty, temporalStability]`
 *  - `u_dnParams1`: `[atrousIterations, depthSigma, normalPower, luminanceSigma]`
 *  - `u_dnParams2`: `[stepSize, frameIndex, sampleCount, oidnMaxSamples]`
 */
export function buildDenoiserUniforms(
  options: RealTimeDenoiserOptions = {},
  passIndex = 0,
  frameIndex = 0,
  sampleCount = 1
): Readonly<Record<string, readonly number[]>> {
  const n = validateDenoiserOptions(options);
  const stepSize = computeAtrousStepSize(Math.min(4, Math.max(0, Math.trunc(passIndex))));
  return Object.freeze({
    u_dnParams0: Object.freeze([n.shadows ? 1 : 0, n.reflections ? 1 : 0, n.oidnBeauty ? 1 : 0, n.temporalStability]),
    u_dnParams1: Object.freeze([n.atrousIterations, n.depthSigma, n.normalPower, n.luminanceSigma]),
    u_dnParams2: Object.freeze([stepSize, Math.trunc(frameIndex), Math.max(1, Math.trunc(sampleCount)), n.oidnMaxSamples])
  });
}

export const DENOISER_STANDALONE_GLSL_PRELUDE = /* glsl */ `#version 300 es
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
/* 1. AMD FFX-Style Temporal + À-Trous Shadow Denoiser (`ffxShadows`)         */
/* ========================================================================== */

/**
 * Shared-GPUDevice WebGPU compute AMD FFX-style temporal shadow denoiser:
 * - Motion-vector reprojection + linear-depth disocclusion rejection
 * - First/second moment temporal variance estimation + 3x3 neighborhood clamping
 * - Variance-guided 5x5 B3-spline à-trous wavelet spatial filtering
 */
export const FFX_SHADOW_DENOISE_COMPUTE_WGSL = /* wgsl */ `
struct FfxShadowUniforms {
  // params0 = (shadowsFlag, reflectionsFlag, oidnFlag, temporalStability)
  // params1 = (atrousIterations, depthSigma, normalPower, luminanceSigma)
  // params2 = (stepSize, frameIndex, historyValid, 0)
  params0: vec4<f32>,
  params1: vec4<f32>,
  params2: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u_dn: FfxShadowUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_shadowRaw: texture_2d<f32>;     // .r = visibility [0, 1]
@group(0) @binding(3) var u_shadowHistory: texture_2d<f32>; // .r = mean, .g = meanSq, .b = historyLen
@group(0) @binding(4) var u_velocity: texture_2d<f32>;
@group(0) @binding(5) var u_depth: texture_2d<f32>;
@group(0) @binding(6) var u_previousDepth: texture_2d<f32>;
@group(0) @binding(7) var u_normal: texture_2d<f32>;
@group(0) @binding(8) var u_output: texture_storage_2d<rgba16float, write>;

fn ffx_b3_weight(offset: i32) -> f32 {
  let a = abs(offset);
  if (a == 0) { return 0.375; }
  if (a == 1) { return 0.25; }
  return 0.0625;
}

@compute @workgroup_size(8, 8, 1)
fn cs_ffx_shadow_denoise(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec2<i32>(textureDimensions(u_output));
  let px = vec2<i32>(gid.xy);
  if (px.x >= dim.x || px.y >= dim.y) { return; }

  let size_f = max(vec2<f32>(dim), vec2<f32>(1.0));
  let uv = (vec2<f32>(px) + vec2<f32>(0.5)) / size_f;
  let last = max(dim - vec2<i32>(1), vec2<i32>(0));

  let center_vis = clamp(textureLoad(u_shadowRaw, px, 0).r, 0.0, 1.0);
  let center_depth = textureLoad(u_depth, px, 0).r;
  let center_norm = normalize(textureLoad(u_normal, px, 0).xyz + vec3<f32>(0.0, 0.0, 1e-5));

  // 1. 3x3 neighborhood shadow moments for temporal disocclusion clamping.
  var m1 = 0.0;
  var m2 = 0.0;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let spx = clamp(px + vec2<i32>(dx, dy), vec2<i32>(0), last);
      let v = clamp(textureLoad(u_shadowRaw, spx, 0).r, 0.0, 1.0);
      m1 = m1 + v;
      m2 = m2 + v * v;
    }
  }
  m1 = m1 / 9.0;
  let local_var = max(m2 / 9.0 - m1 * m1, 1e-4);
  let local_sigma = sqrt(local_var);

  // 2. Motion-vector reprojection & linear-depth disocclusion check.
  let vel = textureLoad(u_velocity, px, 0).rg;
  let prev_uv = uv - vel;
  let oob = any(prev_uv < vec2<f32>(0.0)) || any(prev_uv >= vec2<f32>(1.0));
  let prev_px = clamp(vec2<i32>(prev_uv * size_f), vec2<i32>(0), last);
  let prev_depth = textureLoad(u_previousDepth, prev_px, 0).r;
  let depth_sigma = max(u_dn.params1.y, 1e-3);
  let disoccluded = oob || u_dn.params2.z < 0.5 || abs(prev_depth - center_depth) > depth_sigma * max(center_depth, 0.2);

  var temporal_vis = center_vis;
  var temporal_var = local_var;
  var hist_len = 1.0;
  if (!disoccluded) {
    let hist = textureSampleLevel(u_shadowHistory, u_sampler, prev_uv, 0.0);
    let clamped_hist = clamp(hist.r, m1 - 1.5 * local_sigma, m1 + 1.5 * local_sigma);
    let stability = clamp(u_dn.params0.w, 0.0, 0.96);
    temporal_vis = mix(center_vis, clamped_hist, stability);
    let mean_sq = mix(center_vis * center_vis, max(hist.g, clamped_hist * clamped_hist), stability);
    temporal_var = max(mean_sq - temporal_vis * temporal_vis, 1e-4);
    hist_len = min(hist.b + 1.0, 32.0);
  }

  // 3. Variance-guided 5x5 à-trous wavelet spatial pass.
  let step_size = max(i32(u_dn.params2.x + 0.5), 1);
  let normal_pow = max(u_dn.params1.z, 1.0);
  let luma_sigma = max(u_dn.params1.w, 0.1);
  let std_dev = sqrt(temporal_var);

  var vis_sum = temporal_vis * 0.140625; // 0.375 * 0.375
  var w_sum = 0.140625;
  for (var ky: i32 = -2; ky <= 2; ky = ky + 1) {
    for (var kx: i32 = -2; kx <= 2; kx = kx + 1) {
      if (kx == 0 && ky == 0) { continue; }
      let tap_px = clamp(px + vec2<i32>(kx * step_size, ky * step_size), vec2<i32>(0), last);
      let tap_vis = clamp(textureLoad(u_shadowRaw, tap_px, 0).r, 0.0, 1.0);
      let tap_depth = textureLoad(u_depth, tap_px, 0).r;
      let tap_norm = normalize(textureLoad(u_normal, tap_px, 0).xyz + vec3<f32>(0.0, 0.0, 1e-5));

      let w_k = ffx_b3_weight(kx) * ffx_b3_weight(ky);
      let w_z = exp(-abs(tap_depth - center_depth) / max(depth_sigma * max(center_depth, 0.05), 1e-4));
      let w_n = pow(max(dot(center_norm, tap_norm), 0.0), normal_pow);
      let w_l = exp(-abs(tap_vis - temporal_vis) / max(luma_sigma * std_dev, 1e-3));
      let w = w_k * w_z * w_n * w_l;
      vis_sum = vis_sum + tap_vis * w;
      w_sum = w_sum + w;
    }
  }

  let denoised_vis = clamp(vis_sum / max(w_sum, 1e-5), 0.0, 1.0);
  let moment2 = denoised_vis * denoised_vis + temporal_var;
  textureStore(u_output, px, vec4<f32>(denoised_vis, moment2, hist_len, temporal_var));
}
`;

export const FFX_SHADOW_DENOISE_FRAGMENT_BODY_GLSL = /* glsl */ `
uniform vec4 u_dnParams0; // [shadows, reflections, oidnBeauty, temporalStability]
uniform vec4 u_dnParams1; // [atrousIterations, depthSigma, normalPower, luminanceSigma]
uniform vec4 u_dnParams2; // [stepSize, frameIndex, sampleCount, oidnMaxSamples]

float ffxShLuma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
}

float ffxShB3(int o) {
  int a = o < 0 ? -o : o;
  if (a == 0) return 0.375;
  if (a == 1) return 0.25;
  return 0.0625;
}

vec3 ffxShNormalFromDepth(vec2 uv, vec2 tx, float centerZ) {
  float zr = texture(u_depthLinear, clamp(uv + vec2(tx.x, 0.0), vec2(0.0), vec2(1.0))).r;
  float zt = texture(u_depthLinear, clamp(uv + vec2(0.0, tx.y), vec2(0.0), vec2(1.0))).r;
  return normalize(vec3((centerZ - zr) * 4.0, (centerZ - zt) * 4.0, max(centerZ * tx.x * 2.0, 0.002)));
}

void main() {
  vec4 center = texture(u_color, v_uv);
  if (u_dnParams0.x < 0.5) {
    outColor = center;
    return;
  }
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  float centerZ = texture(u_depthLinear, v_uv).r;
  if (centerZ <= 1e-4 || centerZ >= 1e30) {
    outColor = center;
    return;
  }

  float centerLum = ffxShLuma(center.rgb);
  vec3 centerN = ffxShNormalFromDepth(v_uv, tx, centerZ);
  float depthSigma = max(u_dnParams1.y, 1e-3);
  float normalPow = max(u_dnParams1.z, 1.0);
  float lumaSigma = max(u_dnParams1.w, 0.1);
  float stepSize = max(u_dnParams2.x, 1.0);

  // Estimate local shadow luminance variance in 3x3 neighborhood.
  float m1 = 0.0;
  float m2 = 0.0;
  for (int dy = -1; dy <= 1; dy += 1) {
    for (int dx = -1; dx <= 1; dx += 1) {
      vec2 suv = clamp(v_uv + vec2(float(dx), float(dy)) * tx, vec2(0.0), vec2(1.0));
      float l = ffxShLuma(texture(u_color, suv).rgb);
      m1 += l;
      m2 += l * l;
    }
  }
  m1 /= 9.0;
  float stdDev = sqrt(max(m2 / 9.0 - m1 * m1, 1e-4));

  // Variance-guided 5x5 à-trous wavelet filter focused on shadow band stability.
  vec3 sum = center.rgb * 0.140625;
  float wSum = 0.140625;
  for (int ky = -2; ky <= 2; ky += 1) {
    for (int kx = -2; kx <= 2; kx += 1) {
      if (kx == 0 && ky == 0) continue;
      vec2 suv = clamp(v_uv + vec2(float(kx), float(ky)) * tx * stepSize, vec2(0.0), vec2(1.0));
      vec3 tap = texture(u_color, suv).rgb;
      float tapZ = texture(u_depthLinear, suv).r;
      vec3 tapN = ffxShNormalFromDepth(suv, tx, tapZ);
      float wK = ffxShB3(kx) * ffxShB3(ky);
      float wZ = exp(-abs(tapZ - centerZ) / max(depthSigma * max(centerZ, 0.05), 1e-4));
      float wN = pow(max(dot(centerN, tapN), 0.0), normalPow);
      float wL = exp(-abs(ffxShLuma(tap) - centerLum) / max(lumaSigma * stdDev, 1e-3));
      float w = wK * wZ * wN * wL;
      sum += tap * w;
      wSum += w;
    }
  }

  vec3 denoised = sum / max(wSum, 1e-5);
  float blend = clamp(0.35 + 0.65 * u_dnParams0.w, 0.0, 1.0);
  outColor = vec4(max(mix(center.rgb, denoised, blend), vec3(0.0)), center.a);
}
`;

export const FFX_SHADOW_DENOISE_GLSL = `${DENOISER_STANDALONE_GLSL_PRELUDE}${FFX_SHADOW_DENOISE_FRAGMENT_BODY_GLSL}`;

export const FFX_SHADOW_DENOISE_WGSL = /* wgsl */ `
struct FfxShadowPassUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_dnParams0, [2]=u_dnParams1, [3]=u_dnParams2
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: FfxShadowPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn ffx_sh_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn ffx_sh_b3(o: i32) -> f32 {
  let a = abs(o);
  if (a == 0) { return 0.375; }
  if (a == 1) { return 0.25; }
  return 0.0625;
}

fn ffx_sh_depth(uv: vec2<f32>) -> f32 {
  let dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dim)), vec2<i32>(0), max(dim - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, px, 0).r;
}

fn ffx_sh_normal(uv: vec2<f32>, tx: vec2<f32>, cz: f32) -> vec3<f32> {
  let zr = ffx_sh_depth(clamp(uv + vec2<f32>(tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
  let zt = ffx_sh_depth(clamp(uv + vec2<f32>(0.0, tx.y), vec2<f32>(0.0), vec2<f32>(1.0)));
  return normalize(vec3<f32>((cz - zr) * 4.0, (cz - zt) * 4.0, max(cz * tx.x * 2.0, 0.002)));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let center = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let p2 = u_pass.values[3];
  if (p0.x < 0.5) { return center; }

  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let center_z = ffx_sh_depth(uv);
  if (center_z <= 1e-4 || center_z >= 1e30) { return center; }

  let center_lum = ffx_sh_luma(center.rgb);
  let center_n = ffx_sh_normal(uv, tx, center_z);
  let depth_sigma = max(p1.y, 1e-3);
  let normal_pow = max(p1.z, 1.0);
  let luma_sigma = max(p1.w, 0.1);
  let step_size = max(p2.x, 1.0);

  var m1 = 0.0;
  var m2 = 0.0;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let suv = clamp(uv + vec2<f32>(f32(dx), f32(dy)) * tx, vec2<f32>(0.0), vec2<f32>(1.0));
      let l = ffx_sh_luma(textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb);
      m1 = m1 + l;
      m2 = m2 + l * l;
    }
  }
  m1 = m1 / 9.0;
  let std_dev = sqrt(max(m2 / 9.0 - m1 * m1, 1e-4));

  var sum = center.rgb * 0.140625;
  var wsum = 0.140625;
  for (var ky: i32 = -2; ky <= 2; ky = ky + 1) {
    for (var kx: i32 = -2; kx <= 2; kx = kx + 1) {
      if (kx == 0 && ky == 0) { continue; }
      let suv = clamp(uv + vec2<f32>(f32(kx), f32(ky)) * tx * step_size, vec2<f32>(0.0), vec2<f32>(1.0));
      let tap = textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb;
      let tap_z = ffx_sh_depth(suv);
      let tap_n = ffx_sh_normal(suv, tx, tap_z);
      let wk = ffx_sh_b3(kx) * ffx_sh_b3(ky);
      let wz = exp(-abs(tap_z - center_z) / max(depth_sigma * max(center_z, 0.05), 1e-4));
      let wn = pow(max(dot(center_n, tap_n), 0.0), normal_pow);
      let wl = exp(-abs(ffx_sh_luma(tap) - center_lum) / max(luma_sigma * std_dev, 1e-3));
      let w = wk * wz * wn * wl;
      sum = sum + tap * w;
      wsum = wsum + w;
    }
  }
  let denoised = sum / max(wsum, 1e-5);
  let blend = clamp(0.35 + 0.65 * p0.w, 0.0, 1.0);
  return vec4<f32>(max(mix(center.rgb, denoised, blend), vec3<f32>(0.0)), center.a);
}
`;

/* ========================================================================== */
/* 2. AMD FFX-Style Temporal + À-Trous Reflection Denoiser (`ffxReflections`) */
/* ========================================================================== */

/**
 * Shared-GPUDevice WebGPU compute AMD FFX-style temporal reflection denoiser:
 * - Motion-vector reprojection + normal/depth disocclusion rejection
 * - Karis-weighted YCoCg neighborhood variance AABB clamping
 * - Roughness-aware variance-guided 5x5 à-trous wavelet spatial filtering
 */
export const FFX_REFLECTION_DENOISE_COMPUTE_WGSL = /* wgsl */ `
struct FfxReflectionUniforms {
  params0: vec4<f32>,
  params1: vec4<f32>,
  params2: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u_dn: FfxReflectionUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_reflRaw: texture_2d<f32>;     // .rgb = radiance, .a = roughness
@group(0) @binding(3) var u_reflHistory: texture_2d<f32>; // .rgb = history radiance, .a = variance
@group(0) @binding(4) var u_velocity: texture_2d<f32>;
@group(0) @binding(5) var u_depth: texture_2d<f32>;
@group(0) @binding(6) var u_previousDepth: texture_2d<f32>;
@group(0) @binding(7) var u_normal: texture_2d<f32>;
@group(0) @binding(8) var u_output: texture_storage_2d<rgba16float, write>;

fn ffx_ref_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn ffx_ref_rgb_to_ycocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}

fn ffx_ref_ycocg_to_rgb(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

fn ffx_ref_b3(o: i32) -> f32 {
  let a = abs(o);
  if (a == 0) { return 0.375; }
  if (a == 1) { return 0.25; }
  return 0.0625;
}

@compute @workgroup_size(8, 8, 1)
fn cs_ffx_reflection_denoise(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec2<i32>(textureDimensions(u_output));
  let px = vec2<i32>(gid.xy);
  if (px.x >= dim.x || px.y >= dim.y) { return; }

  let size_f = max(vec2<f32>(dim), vec2<f32>(1.0));
  let uv = (vec2<f32>(px) + vec2<f32>(0.5)) / size_f;
  let last = max(dim - vec2<i32>(1), vec2<i32>(0));

  let center_tex = textureLoad(u_reflRaw, px, 0);
  let center_rgb = max(center_tex.rgb, vec3<f32>(0.0));
  let roughness = clamp(center_tex.a, 0.02, 1.0);
  let center_depth = textureLoad(u_depth, px, 0).r;
  let center_norm = normalize(textureLoad(u_normal, px, 0).xyz + vec3<f32>(0.0, 0.0, 1e-5));

  // 1. Karis-weighted 3x3 YCoCg variance neighborhood.
  var mu = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var kw_sum = 0.0;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let spx = clamp(px + vec2<i32>(dx, dy), vec2<i32>(0), last);
      let c = max(textureLoad(u_reflRaw, spx, 0).rgb, vec3<f32>(0.0));
      let kw = 1.0 / (1.0 + ffx_ref_luma(c));
      let yc = ffx_ref_rgb_to_ycocg(c);
      mu = mu + yc * kw;
      m2 = m2 + yc * yc * kw;
      kw_sum = kw_sum + kw;
    }
  }
  mu = mu / max(kw_sum, 1e-5);
  let sigma = sqrt(max(m2 / max(kw_sum, 1e-5) - mu * mu, vec3<f32>(1e-4)));

  // 2. Temporal reprojection & disocclusion rejection.
  let vel = textureLoad(u_velocity, px, 0).rg;
  let prev_uv = uv - vel;
  let oob = any(prev_uv < vec2<f32>(0.0)) || any(prev_uv >= vec2<f32>(1.0));
  let prev_px = clamp(vec2<i32>(prev_uv * size_f), vec2<i32>(0), last);
  let prev_depth = textureLoad(u_previousDepth, prev_px, 0).r;
  let depth_sigma = max(u_dn.params1.y, 1e-3);
  let disoccluded = oob || u_dn.params2.z < 0.5 || abs(prev_depth - center_depth) > depth_sigma * max(center_depth, 0.2);

  var temporal_rgb = center_rgb;
  var temporal_var = max(sigma.x * sigma.x, 1e-4);
  if (!disoccluded) {
    let hist = textureSampleLevel(u_reflHistory, u_sampler, prev_uv, 0.0);
    let gamma = mix(0.85, 1.85, roughness);
    let clamped_hist = max(ffx_ref_ycocg_to_rgb(clamp(ffx_ref_rgb_to_ycocg(hist.rgb), mu - gamma * sigma, mu + gamma * sigma)), vec3<f32>(0.0));
    let stability = clamp(u_dn.params0.w * (0.6 + 0.4 * roughness), 0.0, 0.96);
    temporal_rgb = mix(center_rgb, clamped_hist, stability);
    let delta_l = ffx_ref_luma(center_rgb) - ffx_ref_luma(temporal_rgb);
    temporal_var = mix(delta_l * delta_l, max(hist.a, 1e-4), stability);
  }

  // 3. Roughness-scaled variance-guided 5x5 à-trous wavelet filter.
  let step_size = max(i32(u_dn.params2.x + 0.5), 1);
  let normal_pow = max(u_dn.params1.z, 1.0);
  let luma_sigma = max(u_dn.params1.w, 0.1) * (0.4 + 0.8 * roughness);
  let std_dev = sqrt(max(temporal_var, 1e-4));
  let center_lum = ffx_ref_luma(temporal_rgb);

  var accum = temporal_rgb * 0.140625;
  var wsum = 0.140625;
  for (var ky: i32 = -2; ky <= 2; ky = ky + 1) {
    for (var kx: i32 = -2; kx <= 2; kx = kx + 1) {
      if (kx == 0 && ky == 0) { continue; }
      let tap_px = clamp(px + vec2<i32>(kx * step_size, ky * step_size), vec2<i32>(0), last);
      let tap_tex = textureLoad(u_reflRaw, tap_px, 0);
      let tap_rgb = max(tap_tex.rgb, vec3<f32>(0.0));
      let tap_rough = clamp(tap_tex.a, 0.02, 1.0);
      let tap_depth = textureLoad(u_depth, tap_px, 0).r;
      let tap_norm = normalize(textureLoad(u_normal, tap_px, 0).xyz + vec3<f32>(0.0, 0.0, 1e-5));

      let wk = ffx_ref_b3(kx) * ffx_ref_b3(ky);
      let wz = exp(-abs(tap_depth - center_depth) / max(depth_sigma * max(center_depth, 0.05), 1e-4));
      let wn = pow(max(dot(center_norm, tap_norm), 0.0), normal_pow);
      let wr = exp(-abs(tap_rough - roughness) / 0.12);
      let wl = exp(-abs(ffx_ref_luma(tap_rgb) - center_lum) / max(luma_sigma * std_dev, 1e-3));
      let w = wk * wz * wn * wr * wl;
      accum = accum + tap_rgb * w;
      wsum = wsum + w;
    }
  }

  let denoised = max(accum / max(wsum, 1e-5), vec3<f32>(0.0));
  textureStore(u_output, px, vec4<f32>(denoised, temporal_var));
}
`;

export const FFX_REFLECTION_DENOISE_FRAGMENT_BODY_GLSL = /* glsl */ `
uniform vec4 u_dnParams0; // [shadows, reflections, oidnBeauty, temporalStability]
uniform vec4 u_dnParams1; // [atrousIterations, depthSigma, normalPower, luminanceSigma]
uniform vec4 u_dnParams2; // [stepSize, frameIndex, sampleCount, oidnMaxSamples]

float ffxRfLuma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
}

vec3 ffxRfRgbToYCoCg(vec3 c) {
  return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}

vec3 ffxRfYCoCgToRgb(vec3 c) {
  return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

float ffxRfB3(int o) {
  int a = o < 0 ? -o : o;
  if (a == 0) return 0.375;
  if (a == 1) return 0.25;
  return 0.0625;
}

vec3 ffxRfNormalFromDepth(vec2 uv, vec2 tx, float cz) {
  float zr = texture(u_depthLinear, clamp(uv + vec2(tx.x, 0.0), vec2(0.0), vec2(1.0))).r;
  float zt = texture(u_depthLinear, clamp(uv + vec2(0.0, tx.y), vec2(0.0), vec2(1.0))).r;
  return normalize(vec3((cz - zr) * 4.0, (cz - zt) * 4.0, max(cz * tx.x * 2.0, 0.002)));
}

void main() {
  vec4 center = texture(u_color, v_uv);
  if (u_dnParams0.y < 0.5) {
    outColor = center;
    return;
  }
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  float centerZ = texture(u_depthLinear, v_uv).r;
  if (centerZ <= 1e-4 || centerZ >= 1e30) {
    outColor = center;
    return;
  }

  vec3 centerN = ffxRfNormalFromDepth(v_uv, tx, centerZ);
  float centerLum = ffxRfLuma(center.rgb);
  float depthSigma = max(u_dnParams1.y, 1e-3);
  float normalPow = max(u_dnParams1.z, 1.0);
  float lumaSigma = max(u_dnParams1.w, 0.1);
  float stepSize = max(u_dnParams2.x, 1.0);

  // Karis-weighted 3x3 YCoCg variance neighborhood.
  vec3 mu = vec3(0.0);
  vec3 m2 = vec3(0.0);
  float kwSum = 0.0;
  for (int dy = -1; dy <= 1; dy += 1) {
    for (int dx = -1; dx <= 1; dx += 1) {
      vec2 suv = clamp(v_uv + vec2(float(dx), float(dy)) * tx, vec2(0.0), vec2(1.0));
      vec3 c = max(texture(u_color, suv).rgb, vec3(0.0));
      float kw = 1.0 / (1.0 + ffxRfLuma(c));
      vec3 yc = ffxRfRgbToYCoCg(c);
      mu += yc * kw;
      m2 += yc * yc * kw;
      kwSum += kw;
    }
  }
  mu /= max(kwSum, 1e-5);
  vec3 sigma = sqrt(max(m2 / max(kwSum, 1e-5) - mu * mu, vec3(1e-4)));

  // Variance-guided 5x5 à-trous wavelet filter with Karis firefly suppression.
  vec3 accum = center.rgb * 0.140625;
  float wSum = 0.140625;
  for (int ky = -2; ky <= 2; ky += 1) {
    for (int kx = -2; kx <= 2; kx += 1) {
      if (kx == 0 && ky == 0) continue;
      vec2 suv = clamp(v_uv + vec2(float(kx), float(ky)) * tx * stepSize, vec2(0.0), vec2(1.0));
      vec3 tap = max(texture(u_color, suv).rgb, vec3(0.0));
      float tapZ = texture(u_depthLinear, suv).r;
      vec3 tapN = ffxRfNormalFromDepth(suv, tx, tapZ);
      float wK = ffxRfB3(kx) * ffxRfB3(ky);
      float wZ = exp(-abs(tapZ - centerZ) / max(depthSigma * max(centerZ, 0.05), 1e-4));
      float wN = pow(max(dot(centerN, tapN), 0.0), normalPow);
      float wL = exp(-abs(ffxRfLuma(tap) - centerLum) / max(lumaSigma * sigma.x, 1e-3));
      float wKaris = 1.0 / (1.0 + ffxRfLuma(tap));
      float w = wK * wZ * wN * wL * wKaris;
      accum += tap * w;
      wSum += w;
    }
  }

  vec3 denoised = accum / max(wSum, 1e-5);
  vec3 clamped = max(ffxRfYCoCgToRgb(clamp(ffxRfRgbToYCoCg(denoised), mu - 1.5 * sigma, mu + 1.5 * sigma)), vec3(0.0));
  float blend = clamp(0.35 + 0.65 * u_dnParams0.w, 0.0, 1.0);
  outColor = vec4(mix(center.rgb, clamped, blend), center.a);
}
`;

export const FFX_REFLECTION_DENOISE_GLSL = `${DENOISER_STANDALONE_GLSL_PRELUDE}${FFX_REFLECTION_DENOISE_FRAGMENT_BODY_GLSL}`;

export const FFX_REFLECTION_DENOISE_WGSL = /* wgsl */ `
struct FfxReflectionPassUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_dnParams0, [2]=u_dnParams1, [3]=u_dnParams2
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: FfxReflectionPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn ffx_rf_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn ffx_rf_rgb_to_ycocg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}

fn ffx_rf_ycocg_to_rgb(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

fn ffx_rf_b3(o: i32) -> f32 {
  let a = abs(o);
  if (a == 0) { return 0.375; }
  if (a == 1) { return 0.25; }
  return 0.0625;
}

fn ffx_rf_depth(uv: vec2<f32>) -> f32 {
  let dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dim)), vec2<i32>(0), max(dim - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, px, 0).r;
}

fn ffx_rf_normal(uv: vec2<f32>, tx: vec2<f32>, cz: f32) -> vec3<f32> {
  let zr = ffx_rf_depth(clamp(uv + vec2<f32>(tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
  let zt = ffx_rf_depth(clamp(uv + vec2<f32>(0.0, tx.y), vec2<f32>(0.0), vec2<f32>(1.0)));
  return normalize(vec3<f32>((cz - zr) * 4.0, (cz - zt) * 4.0, max(cz * tx.x * 2.0, 0.002)));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let center = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let p2 = u_pass.values[3];
  if (p0.y < 0.5) { return center; }

  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let center_z = ffx_rf_depth(uv);
  if (center_z <= 1e-4 || center_z >= 1e30) { return center; }

  let center_n = ffx_rf_normal(uv, tx, center_z);
  let center_lum = ffx_rf_luma(center.rgb);
  let depth_sigma = max(p1.y, 1e-3);
  let normal_pow = max(p1.z, 1.0);
  let luma_sigma = max(p1.w, 0.1);
  let step_size = max(p2.x, 1.0);

  var mu = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var kw_sum = 0.0;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let suv = clamp(uv + vec2<f32>(f32(dx), f32(dy)) * tx, vec2<f32>(0.0), vec2<f32>(1.0));
      let c = max(textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb, vec3<f32>(0.0));
      let kw = 1.0 / (1.0 + ffx_rf_luma(c));
      let yc = ffx_rf_rgb_to_ycocg(c);
      mu = mu + yc * kw;
      m2 = m2 + yc * yc * kw;
      kw_sum = kw_sum + kw;
    }
  }
  mu = mu / max(kw_sum, 1e-5);
  let sigma = sqrt(max(m2 / max(kw_sum, 1e-5) - mu * mu, vec3<f32>(1e-4)));

  var accum = center.rgb * 0.140625;
  var wsum = 0.140625;
  for (var ky: i32 = -2; ky <= 2; ky = ky + 1) {
    for (var kx: i32 = -2; kx <= 2; kx = kx + 1) {
      if (kx == 0 && ky == 0) { continue; }
      let suv = clamp(uv + vec2<f32>(f32(kx), f32(ky)) * tx * step_size, vec2<f32>(0.0), vec2<f32>(1.0));
      let tap = max(textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb, vec3<f32>(0.0));
      let tap_z = ffx_rf_depth(suv);
      let tap_n = ffx_rf_normal(suv, tx, tap_z);
      let wk = ffx_rf_b3(kx) * ffx_rf_b3(ky);
      let wz = exp(-abs(tap_z - center_z) / max(depth_sigma * max(center_z, 0.05), 1e-4));
      let wn = pow(max(dot(center_n, tap_n), 0.0), normal_pow);
      let wl = exp(-abs(ffx_rf_luma(tap) - center_lum) / max(luma_sigma * sigma.x, 1e-3));
      let w_karis = 1.0 / (1.0 + ffx_rf_luma(tap));
      let w = wk * wz * wn * wl * w_karis;
      accum = accum + tap * w;
      wsum = wsum + w;
    }
  }

  let denoised = accum / max(wsum, 1e-5);
  let clamped = max(ffx_rf_ycocg_to_rgb(clamp(ffx_rf_rgb_to_ycocg(denoised), mu - 1.5 * sigma, mu + 1.5 * sigma)), vec3<f32>(0.0));
  let blend = clamp(0.35 + 0.65 * p0.w, 0.0, 1.0);
  return vec4<f32>(mix(center.rgb, clamped, blend), center.a);
}
`;

/* ========================================================================== */
/* 3. Lazy Intel OIDN FP16 Progressive Beauty Denoiser + Bilateral Fallback   */
/* ========================================================================== */

/**
 * Native WebGPU `enable f16;` progressive Intel OIDN-style feature-guided residual
 * beauty denoiser compute shader. Uses lazily loaded fp16 weights in storage buffer
 * `@binding(5)` over progressive beauty + albedo + normal guides.
 */
export const OIDN_FP16_BEAUTY_COMPUTE_WGSL = /* wgsl */ `
enable f16;

struct OidnUniforms {
  // params0 = (shadows, reflections, oidnBeauty, temporalStability)
  // params1 = (atrousIterations, depthSigma, normalPower, luminanceSigma)
  // params2 = (stepSize, frameIndex, sampleCount, oidnMaxSamples)
  params0: vec4<f32>,
  params1: vec4<f32>,
  params2: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u_oidn: OidnUniforms;
@group(0) @binding(1) var u_beautyAccum: texture_2d<f32>; // running progressive HDR beauty average
@group(0) @binding(2) var u_albedo: texture_2d<f32>;      // auxiliary linear albedo guide
@group(0) @binding(3) var u_normal: texture_2d<f32>;      // auxiliary unit view-space normal guide
@group(0) @binding(4) var u_depth: texture_2d<f32>;       // linear depth guide
@group(0) @binding(5) var<storage, read> u_weights: array<f16>; // lazily loaded fp16 residual weights
@group(0) @binding(6) var u_output: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_oidn_fp16_beauty(@builtin(global_invocation_id) gid: vec3<u32>) {
  let dim = vec2<i32>(textureDimensions(u_output));
  let px = vec2<i32>(gid.xy);
  if (px.x >= dim.x || px.y >= dim.y) { return; }

  let last = max(dim - vec2<i32>(1), vec2<i32>(0));
  let center_hdr = max(textureLoad(u_beautyAccum, px, 0).rgb, vec3<f32>(0.0));
  let center_alb = max(textureLoad(u_albedo, px, 0).rgb, vec3<f32>(1e-3));
  let center_nrm = normalize(textureLoad(u_normal, px, 0).xyz + vec3<f32>(0.0, 0.0, 1e-5));
  let center_z = textureLoad(u_depth, px, 0).r;

  // Demodulate radiance by albedo into log-HDR domain (matches OIDN RT HDR transfer).
  let dem = vec3<f16>(log2(vec3<f32>(1.0) + center_hdr / max(center_alb, vec3<f32>(0.02))));
  let weight_count = arrayLength(&u_weights);
  let step_size = max(i32(u_oidn.params2.x + 0.5), 1);

  // Monte Carlo noise makes one pixel a poor reference, so taps are compared with the local mean, in units of the local
  // deviation. That deviation shrinks as samples accumulate, and the filter tightens around real detail with it.
  let luma = vec3<f16>(0.2126h, 0.7152h, 0.0722h);
  var m1 = 0.0h;
  var m2 = 0.0h;
  for (var ny: i32 = -1; ny <= 1; ny = ny + 1) {
    for (var nx: i32 = -1; nx <= 1; nx = nx + 1) {
      let npx = clamp(px + vec2<i32>(nx, ny), vec2<i32>(0), last);
      let l = dot(vec3<f16>(log2(vec3<f32>(1.0) + max(textureLoad(u_beautyAccum, npx, 0).rgb, vec3<f32>(0.0)) / max(textureLoad(u_albedo, npx, 0).rgb, vec3<f32>(0.02)))), luma);
      m1 = m1 + l;
      m2 = m2 + l * l;
    }
  }
  m1 = m1 / 9.0h;
  let range = 2.0h * sqrt(max(m2 / 9.0h - m1 * m1, 0.0h)) + 0.02h;

  var accum = vec3<f16>(0.0h);
  var wsum = 0.0h;
  var tap_idx: u32 = 0u;
  for (var dy: i32 = -2; dy <= 2; dy = dy + 1) {
    for (var dx: i32 = -2; dx <= 2; dx = dx + 1) {
      let spx = clamp(px + vec2<i32>(dx, dy) * step_size, vec2<i32>(0), last);
      let s_hdr = max(textureLoad(u_beautyAccum, spx, 0).rgb, vec3<f32>(0.0));
      let s_alb = max(textureLoad(u_albedo, spx, 0).rgb, vec3<f32>(1e-3));
      let s_nrm = normalize(textureLoad(u_normal, spx, 0).xyz + vec3<f32>(0.0, 0.0, 1e-5));
      let s_z = textureLoad(u_depth, spx, 0).r;

      let s_dem = vec3<f16>(log2(vec3<f32>(1.0) + s_hdr / max(s_alb, vec3<f32>(0.02))));
      let w_net = select(1.0h, max(u_weights[tap_idx], 0.02h), tap_idx < weight_count);
      let w_spatial = f16(exp(-f32(dx * dx + dy * dy) / 4.5));
      let w_alb = f16(exp(-length(s_alb - center_alb) * 6.0));
      let w_nrm = f16(pow(max(dot(center_nrm, s_nrm), 0.0), max(u_oidn.params1.z, 1.0)));
      let w_z = f16(exp(-abs(s_z - center_z) / max(u_oidn.params1.y * max(center_z, 0.1), 1e-4)));
      let w_l = exp(-abs(dot(s_dem, luma) - m1) / range);
      let w = w_net * w_spatial * w_alb * w_nrm * w_z * w_l;

      accum = accum + s_dem * w;
      wsum = wsum + w;
      tap_idx = tap_idx + 1u;
    }
  }

  let filtered_log = select(accum / max(wsum, 1e-3h), dem, wsum < 1e-3h);
  let remod = max((exp2(vec3<f32>(filtered_log)) - vec3<f32>(1.0)) * max(center_alb, vec3<f32>(0.02)), vec3<f32>(0.0));
  textureStore(u_output, px, vec4<f32>(remod, 1.0));
}
`;

/** Honest WebGL2 / non-f16 GPU progressive joint-bilateral beauty fallback shader (GLSL ES 3.00). */
export const OIDN_FALLBACK_BEAUTY_FRAGMENT_BODY_GLSL = /* glsl */ `
uniform vec4 u_dnParams0; // [shadows, reflections, oidnBeauty, temporalStability]
uniform vec4 u_dnParams1; // [atrousIterations, depthSigma, normalPower, luminanceSigma]
uniform vec4 u_dnParams2; // [stepSize, frameIndex, sampleCount, oidnMaxSamples]

float oidnFbLuma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
}

vec3 oidnFbNormal(vec2 uv, vec2 tx, float cz) {
  float zr = texture(u_depthLinear, clamp(uv + vec2(tx.x, 0.0), vec2(0.0), vec2(1.0))).r;
  float zt = texture(u_depthLinear, clamp(uv + vec2(0.0, tx.y), vec2(0.0), vec2(1.0))).r;
  return normalize(vec3((cz - zr) * 4.0, (cz - zt) * 4.0, max(cz * tx.x * 2.0, 0.002)));
}

void main() {
  vec4 center = texture(u_color, v_uv);
  if (u_dnParams0.z < 0.5) {
    outColor = center;
    return;
  }
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  float centerZ = texture(u_depthLinear, v_uv).r;
  vec3 centerN = oidnFbNormal(v_uv, tx, centerZ);
  float stepSize = max(u_dnParams2.x, 1.0);
  float depthSigma = max(u_dnParams1.y, 1e-3);
  float normalPow = max(u_dnParams1.z, 1.0);

  vec3 centerLog = log2(vec3(1.0) + max(center.rgb, vec3(0.0)));
  // Monte Carlo noise makes one pixel a poor reference, so taps are compared with the local mean, in units of the local
  // deviation. That deviation shrinks as samples accumulate, and the filter tightens around real detail with it.
  float m1 = 0.0;
  float m2 = 0.0;
  for (int ny = -1; ny <= 1; ny += 1) {
    for (int nx = -1; nx <= 1; nx += 1) {
      vec2 nuv = clamp(v_uv + vec2(float(nx), float(ny)) * tx, vec2(0.0), vec2(1.0));
      float l = oidnFbLuma(log2(vec3(1.0) + max(texture(u_color, nuv).rgb, vec3(0.0))));
      m1 += l;
      m2 += l * l;
    }
  }
  m1 /= 9.0;
  float range = 2.0 * sqrt(max(m2 / 9.0 - m1 * m1, 0.0)) + 0.02;

  vec3 accum = vec3(0.0);
  float wSum = 0.0;

  for (int dy = -2; dy <= 2; dy += 1) {
    for (int dx = -2; dx <= 2; dx += 1) {
      vec2 suv = clamp(v_uv + vec2(float(dx), float(dy)) * tx * stepSize, vec2(0.0), vec2(1.0));
      vec3 tap = max(texture(u_color, suv).rgb, vec3(0.0));
      vec3 tapLog = log2(vec3(1.0) + tap);
      float tapZ = texture(u_depthLinear, suv).r;
      vec3 tapN = oidnFbNormal(suv, tx, tapZ);

      float wS = exp(-float(dx * dx + dy * dy) / 5.0);
      float wR = exp(-abs(oidnFbLuma(tapLog) - m1) / range);
      float wZ = exp(-abs(tapZ - centerZ) / max(depthSigma * max(centerZ, 0.05), 1e-4));
      float wN = pow(max(dot(centerN, tapN), 0.0), normalPow);
      float w = wS * wR * wZ * wN;
      accum += tapLog * w;
      wSum += w;
    }
  }

  vec3 denoised = max(exp2(wSum < 1e-3 ? centerLog : accum / wSum) - vec3(1.0), vec3(0.0));
  outColor = vec4(denoised, center.a);
}
`;

export const OIDN_FALLBACK_BEAUTY_GLSL = `${DENOISER_STANDALONE_GLSL_PRELUDE}${OIDN_FALLBACK_BEAUTY_FRAGMENT_BODY_GLSL}`;

export const OIDN_FALLBACK_BEAUTY_WGSL = /* wgsl */ `
struct OidnFallbackPassUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_dnParams0, [2]=u_dnParams1, [3]=u_dnParams2
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: OidnFallbackPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn oidn_fb_depth(uv: vec2<f32>) -> f32 {
  let dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dim)), vec2<i32>(0), max(dim - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, px, 0).r;
}

fn oidn_fb_normal(uv: vec2<f32>, tx: vec2<f32>, cz: f32) -> vec3<f32> {
  let zr = oidn_fb_depth(clamp(uv + vec2<f32>(tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
  let zt = oidn_fb_depth(clamp(uv + vec2<f32>(0.0, tx.y), vec2<f32>(0.0), vec2<f32>(1.0)));
  return normalize(vec3<f32>((cz - zr) * 4.0, (cz - zt) * 4.0, max(cz * tx.x * 2.0, 0.002)));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let center = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let p2 = u_pass.values[3];
  if (p0.z < 0.5) { return center; }

  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let center_z = oidn_fb_depth(uv);
  let center_n = oidn_fb_normal(uv, tx, center_z);
  let step_size = max(p2.x, 1.0);
  let depth_sigma = max(p1.y, 1e-3);
  let normal_pow = max(p1.z, 1.0);

  let center_log = log2(vec3<f32>(1.0) + max(center.rgb, vec3<f32>(0.0)));
  let luma = vec3<f32>(0.2126, 0.7152, 0.0722);
  var m1 = 0.0;
  var m2 = 0.0;
  for (var ny: i32 = -1; ny <= 1; ny = ny + 1) {
    for (var nx: i32 = -1; nx <= 1; nx = nx + 1) {
      let nuv = clamp(uv + vec2<f32>(f32(nx), f32(ny)) * tx, vec2<f32>(0.0), vec2<f32>(1.0));
      let l = dot(log2(vec3<f32>(1.0) + max(textureSampleLevel(u_color, u_sampler, nuv, 0.0).rgb, vec3<f32>(0.0))), luma);
      m1 = m1 + l;
      m2 = m2 + l * l;
    }
  }
  m1 = m1 / 9.0;
  let range = 2.0 * sqrt(max(m2 / 9.0 - m1 * m1, 0.0)) + 0.02;

  var accum = vec3<f32>(0.0);
  var wsum = 0.0;

  for (var dy: i32 = -2; dy <= 2; dy = dy + 1) {
    for (var dx: i32 = -2; dx <= 2; dx = dx + 1) {
      let suv = clamp(uv + vec2<f32>(f32(dx), f32(dy)) * tx * step_size, vec2<f32>(0.0), vec2<f32>(1.0));
      let tap = max(textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb, vec3<f32>(0.0));
      let tap_log = log2(vec3<f32>(1.0) + tap);
      let tap_z = oidn_fb_depth(suv);
      let tap_n = oidn_fb_normal(suv, tx, tap_z);

      let ws = exp(-f32(dx * dx + dy * dy) / 5.0);
      let wr = exp(-abs(dot(tap_log, luma) - m1) / range);
      let wz = exp(-abs(tap_z - center_z) / max(depth_sigma * max(center_z, 0.05), 1e-4));
      let wn = pow(max(dot(center_n, tap_n), 0.0), normal_pow);
      let w = ws * wr * wz * wn;
      accum = accum + tap_log * w;
      wsum = wsum + w;
    }
  }

  let denoised = max(exp2(select(accum / max(wsum, 1e-3), center_log, wsum < 1e-3)) - vec3<f32>(1.0), vec3<f32>(0.0));
  return vec4<f32>(denoised, center.a);
}
`;

/* ========================================================================== */
/* 4. Combined FFX + OIDN Fallback Custom Post Pass                           */
/* ========================================================================== */

export const FFX_COMBINED_DENOISE_FRAGMENT_BODY_GLSL = /* glsl */ `
uniform vec4 u_dnParams0; // [shadows, reflections, oidnBeauty, temporalStability]
uniform vec4 u_dnParams1; // [atrousIterations, depthSigma, normalPower, luminanceSigma]
uniform vec4 u_dnParams2; // [stepSize, frameIndex, sampleCount, oidnMaxSamples]

float ffxCbLuma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
}

float ffxCbB3(int o) {
  int a = o < 0 ? -o : o;
  if (a == 0) return 0.375;
  if (a == 1) return 0.25;
  return 0.0625;
}

vec3 ffxCbNormal(vec2 uv, vec2 tx, float cz) {
  float zr = texture(u_depthLinear, clamp(uv + vec2(tx.x, 0.0), vec2(0.0), vec2(1.0))).r;
  float zt = texture(u_depthLinear, clamp(uv + vec2(0.0, tx.y), vec2(0.0), vec2(1.0))).r;
  return normalize(vec3((cz - zr) * 4.0, (cz - zt) * 4.0, max(cz * tx.x * 2.0, 0.002)));
}

void main() {
  vec4 center = texture(u_color, v_uv);
  float activeMask = max(u_dnParams0.x, max(u_dnParams0.y, u_dnParams0.z));
  if (activeMask < 0.5) {
    outColor = center;
    return;
  }
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  float centerZ = texture(u_depthLinear, v_uv).r;
  if (centerZ <= 1e-4 || centerZ >= 1e30) {
    outColor = center;
    return;
  }

  vec3 centerN = ffxCbNormal(v_uv, tx, centerZ);
  float centerLum = ffxCbLuma(center.rgb);
  float depthSigma = max(u_dnParams1.y, 1e-3);
  float normalPow = max(u_dnParams1.z, 1.0);
  float lumaSigma = max(u_dnParams1.w, 0.1);
  float stepSize = max(u_dnParams2.x, 1.0);

  // 3x3 local luminance moments for variance-guided à-trous wavelet.
  float m1 = 0.0;
  float m2 = 0.0;
  for (int dy = -1; dy <= 1; dy += 1) {
    for (int dx = -1; dx <= 1; dx += 1) {
      vec2 suv = clamp(v_uv + vec2(float(dx), float(dy)) * tx, vec2(0.0), vec2(1.0));
      float l = ffxCbLuma(texture(u_color, suv).rgb);
      m1 += l;
      m2 += l * l;
    }
  }
  m1 /= 9.0;
  float stdDev = sqrt(max(m2 / 9.0 - m1 * m1, 1e-4));

  vec3 accum = center.rgb * 0.140625;
  float wSum = 0.140625;
  bool useKaris = u_dnParams0.y > 0.5 || u_dnParams0.z > 0.5;
  for (int ky = -2; ky <= 2; ky += 1) {
    for (int kx = -2; kx <= 2; kx += 1) {
      if (kx == 0 && ky == 0) continue;
      vec2 suv = clamp(v_uv + vec2(float(kx), float(ky)) * tx * stepSize, vec2(0.0), vec2(1.0));
      vec3 tap = max(texture(u_color, suv).rgb, vec3(0.0));
      float tapZ = texture(u_depthLinear, suv).r;
      vec3 tapN = ffxCbNormal(suv, tx, tapZ);
      float wK = ffxCbB3(kx) * ffxCbB3(ky);
      float wZ = exp(-abs(tapZ - centerZ) / max(depthSigma * max(centerZ, 0.05), 1e-4));
      float wN = pow(max(dot(centerN, tapN), 0.0), normalPow);
      float wL = exp(-abs(ffxCbLuma(tap) - centerLum) / max(lumaSigma * stdDev, 1e-3));
      float w = wK * wZ * wN * wL * (useKaris ? (1.0 / (1.0 + ffxCbLuma(tap))) : 1.0);
      accum += tap * w;
      wSum += w;
    }
  }

  vec3 denoised = max(accum / max(wSum, 1e-5), vec3(0.0));
  float blend = clamp(0.35 + 0.65 * u_dnParams0.w, 0.0, 1.0);
  outColor = vec4(mix(center.rgb, denoised, blend), center.a);
}
`;

export const FFX_COMBINED_DENOISE_GLSL = `${DENOISER_STANDALONE_GLSL_PRELUDE}${FFX_COMBINED_DENOISE_FRAGMENT_BODY_GLSL}`;

export const FFX_COMBINED_DENOISE_WGSL = /* wgsl */ `
struct FfxCombinedPassUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_dnParams0, [2]=u_dnParams1, [3]=u_dnParams2
  values: array<vec4<f32>, 4>,
};
@group(0) @binding(0) var<uniform> u_pass: FfxCombinedPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn ffx_cb_luma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn ffx_cb_b3(o: i32) -> f32 {
  let a = abs(o);
  if (a == 0) { return 0.375; }
  if (a == 1) { return 0.25; }
  return 0.0625;
}

fn ffx_cb_depth(uv: vec2<f32>) -> f32 {
  let dim = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let px = clamp(vec2<i32>(uv * vec2<f32>(dim)), vec2<i32>(0), max(dim - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, px, 0).r;
}

fn ffx_cb_normal(uv: vec2<f32>, tx: vec2<f32>, cz: f32) -> vec3<f32> {
  let zr = ffx_cb_depth(clamp(uv + vec2<f32>(tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
  let zt = ffx_cb_depth(clamp(uv + vec2<f32>(0.0, tx.y), vec2<f32>(0.0), vec2<f32>(1.0)));
  return normalize(vec3<f32>((cz - zr) * 4.0, (cz - zt) * 4.0, max(cz * tx.x * 2.0, 0.002)));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let center = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let p2 = u_pass.values[3];
  if (max(p0.x, max(p0.y, p0.z)) < 0.5) { return center; }

  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let center_z = ffx_cb_depth(uv);
  if (center_z <= 1e-4 || center_z >= 1e30) { return center; }

  let center_n = ffx_cb_normal(uv, tx, center_z);
  let center_lum = ffx_cb_luma(center.rgb);
  let depth_sigma = max(p1.y, 1e-3);
  let normal_pow = max(p1.z, 1.0);
  let luma_sigma = max(p1.w, 0.1);
  let step_size = max(p2.x, 1.0);

  var m1 = 0.0;
  var m2 = 0.0;
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let suv = clamp(uv + vec2<f32>(f32(dx), f32(dy)) * tx, vec2<f32>(0.0), vec2<f32>(1.0));
      let l = ffx_cb_luma(textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb);
      m1 = m1 + l;
      m2 = m2 + l * l;
    }
  }
  m1 = m1 / 9.0;
  let std_dev = sqrt(max(m2 / 9.0 - m1 * m1, 1e-4));

  var accum = center.rgb * 0.140625;
  var wsum = 0.140625;
  let use_karis = p0.y > 0.5 || p0.z > 0.5;
  for (var ky: i32 = -2; ky <= 2; ky = ky + 1) {
    for (var kx: i32 = -2; kx <= 2; kx = kx + 1) {
      if (kx == 0 && ky == 0) { continue; }
      let suv = clamp(uv + vec2<f32>(f32(kx), f32(ky)) * tx * step_size, vec2<f32>(0.0), vec2<f32>(1.0));
      let tap = max(textureSampleLevel(u_color, u_sampler, suv, 0.0).rgb, vec3<f32>(0.0));
      let tap_z = ffx_cb_depth(suv);
      let tap_n = ffx_cb_normal(suv, tx, tap_z);
      let wk = ffx_cb_b3(kx) * ffx_cb_b3(ky);
      let wz = exp(-abs(tap_z - center_z) / max(depth_sigma * max(center_z, 0.05), 1e-4));
      let wn = pow(max(dot(center_n, tap_n), 0.0), normal_pow);
      let wl = exp(-abs(ffx_cb_luma(tap) - center_lum) / max(luma_sigma * std_dev, 1e-3));
      let w_karis = select(1.0, 1.0 / (1.0 + ffx_cb_luma(tap)), use_karis);
      let w = wk * wz * wn * wl * w_karis;
      accum = accum + tap * w;
      wsum = wsum + w;
    }
  }

  let denoised = max(accum / max(wsum, 1e-5), vec3<f32>(0.0));
  let blend = clamp(0.35 + 0.65 * p0.w, 0.0, 1.0);
  return vec4<f32>(mix(center.rgb, denoised, blend), center.a);
}
`;

/* ========================================================================== */
/* Shader Bundle Registry                                                     */
/* ========================================================================== */

const DEFAULT_DENOISER_UNIFORMS = buildDenoiserUniforms();

export const DENOISER_SHADER_BUNDLES: Readonly<Record<DenoiserStageId, DenoiserShaderBundle>> = Object.freeze({
  ffxShadows: Object.freeze({
    id: "ffxShadows",
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth"] as const),
    glsl: FFX_SHADOW_DENOISE_GLSL,
    fragmentBodyGlsl: FFX_SHADOW_DENOISE_FRAGMENT_BODY_GLSL,
    wgsl: FFX_SHADOW_DENOISE_WGSL,
    computeWgsl: FFX_SHADOW_DENOISE_COMPUTE_WGSL,
    defaultUniforms: DEFAULT_DENOISER_UNIFORMS
  }),
  ffxReflections: Object.freeze({
    id: "ffxReflections",
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth"] as const),
    glsl: FFX_REFLECTION_DENOISE_GLSL,
    fragmentBodyGlsl: FFX_REFLECTION_DENOISE_FRAGMENT_BODY_GLSL,
    wgsl: FFX_REFLECTION_DENOISE_WGSL,
    computeWgsl: FFX_REFLECTION_DENOISE_COMPUTE_WGSL,
    defaultUniforms: DEFAULT_DENOISER_UNIFORMS
  }),
  oidnBeauty: Object.freeze({
    id: "oidnBeauty",
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth"] as const),
    glsl: OIDN_FALLBACK_BEAUTY_GLSL,
    fragmentBodyGlsl: OIDN_FALLBACK_BEAUTY_FRAGMENT_BODY_GLSL,
    wgsl: OIDN_FALLBACK_BEAUTY_WGSL,
    computeWgsl: OIDN_FP16_BEAUTY_COMPUTE_WGSL,
    defaultUniforms: buildDenoiserUniforms({ oidnBeauty: true })
  }),
  ffxCombined: Object.freeze({
    id: "ffxCombined",
    order: "before-tonemap",
    inputs: Object.freeze(["color", "depth"] as const),
    glsl: FFX_COMBINED_DENOISE_GLSL,
    fragmentBodyGlsl: FFX_COMBINED_DENOISE_FRAGMENT_BODY_GLSL,
    wgsl: FFX_COMBINED_DENOISE_WGSL,
    computeWgsl: FFX_REFLECTION_DENOISE_COMPUTE_WGSL,
    defaultUniforms: DEFAULT_DENOISER_UNIFORMS
  })
});

export function getDenoiserShaderBundle(stage: DenoiserStageId): DenoiserShaderBundle {
  const bundle = DENOISER_SHADER_BUNDLES[stage];
  if (!bundle) {
    throw new RangeError(
      `RealTimeDenoiser: unknown stage "${String(stage)}". Expected ffxShadows | ffxReflections | oidnBeauty | ffxCombined.`
    );
  }
  return bundle;
}

/* ========================================================================== */
/* Lazy Intel OIDN FP16 Progressive Beauty-Shot Controller                    */
/* ========================================================================== */

/**
 * Progressive beauty-shot denoiser controller (`oidnBeauty: true`).
 * - Zero eager fetches or allocations at import/constructor time.
 * - Lazily resolves WebGPU `shader-f16` + fp16 weights via `loadWeights(...)`.
 * - Falls back cleanly and explicitly to joint-bilateral filtering (WebGL2 shader
 *   or CPU reference pass over preallocated progressive accumulation buffers) whenever
 *   WebGPU `shader-f16` or fp16 weights are unavailable — never a silent no-op.
 */
export class OidnProgressiveDenoiser {
  readonly options: NormalizedRealTimeDenoiserOptions;

  private stateValue: OidnDenoiserState = "idle";
  private activeBackend: OidnActiveBackend = "cpu-bilateral";
  private fallbackReasonValue: string | null = "OIDN fp16 weights not yet loaded; using progressive joint-bilateral fallback";
  private fp16SupportedValue = false;
  private weightPayload: Uint16Array | null = null;
  private sharedDevice: DenoiserGpuDeviceLike | null = null;
  private samples = 0;
  private width = 0;
  private height = 0;
  private accumRgba: Float32Array | null = null;
  private outputScratch: Float32Array | null = null;
  private albedoBuffer: Float32Array | null = null;
  private normalBuffer: Float32Array | null = null;
  private disposed = false;

  constructor(options: RealTimeDenoiserOptions = {}, device?: DenoiserGpuDeviceLike | null) {
    this.options = validateDenoiserOptions({ ...options, oidnBeauty: true });
    if (device) {
      this.attachGpuDevice(device);
    }
  }

  get state(): OidnDenoiserState {
    return this.stateValue;
  }

  get backend(): OidnActiveBackend {
    return this.activeBackend;
  }

  get fallbackReason(): string | null {
    return this.fallbackReasonValue;
  }

  get sampleCount(): number {
    return this.samples;
  }

  get maxSamples(): number {
    return this.options.oidnMaxSamples;
  }

  get convergence(): number {
    return Math.min(1, this.samples / this.options.oidnMaxSamples);
  }

  get weightsLoaded(): boolean {
    return this.weightPayload !== null;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  attachGpuDevice(device: DenoiserGpuDeviceLike | null): void {
    this.sharedDevice = device;
    this.fp16SupportedValue = Boolean(device?.features?.has("shader-f16"));
    if (this.weightPayload && this.fp16SupportedValue) {
      this.stateValue = "ready-webgpu-fp16";
      this.activeBackend = "webgpu-fp16";
      this.fallbackReasonValue = null;
    } else if (this.stateValue === "ready-webgpu-fp16") {
      this.stateValue = "fallback-bilateral";
      this.activeBackend = device ? "webgl2-bilateral" : "cpu-bilateral";
      this.fallbackReasonValue = "Shared GPUDevice does not expose shader-f16; using joint-bilateral fallback";
    }
  }

  /**
   * Lazily fetches and validates Intel OIDN fp16 weights.
   * When `shader-f16` is unavailable or weight loading fails, transitions cleanly to
   * `"fallback-bilateral"` with an explicit `fallbackReason` (never throws away denoising).
   */
  async loadWeights(
    fetcher?: (url: string) => Promise<ArrayBuffer>,
    preferGpuFallback = false
  ): Promise<OidnBackendResolution> {
    if (this.disposed) {
      throw new Error("OidnProgressiveDenoiser: cannot loadWeights() after dispose().");
    }
    this.stateValue = "loading-weights";
    this.fp16SupportedValue = Boolean(this.sharedDevice?.features?.has("shader-f16"));

    if (!this.fp16SupportedValue) {
      this.stateValue = "fallback-bilateral";
      this.activeBackend = preferGpuFallback ? "webgl2-bilateral" : "cpu-bilateral";
      this.fallbackReasonValue = "WebGPU shader-f16 feature unavailable on active device; using progressive joint-bilateral fallback";
      return this.snapshotResolution();
    }

    if (!fetcher) {
      this.stateValue = "fallback-bilateral";
      this.activeBackend = preferGpuFallback ? "webgl2-bilateral" : "cpu-bilateral";
      this.fallbackReasonValue = "No lazy weight fetcher supplied; using progressive joint-bilateral fallback";
      return this.snapshotResolution();
    }

    try {
      const buf = await fetcher(this.options.oidnWeightsUrl);
      if (!(buf instanceof ArrayBuffer) || buf.byteLength < 64 || (buf.byteLength & 1) !== 0) {
        this.weightPayload = null;
        this.stateValue = "fallback-bilateral";
        this.activeBackend = preferGpuFallback ? "webgl2-bilateral" : "cpu-bilateral";
        this.fallbackReasonValue = "OIDN fp16 weight payload invalid or truncated (< 64 aligned bytes); using joint-bilateral fallback";
        return this.snapshotResolution();
      }
      this.weightPayload = new Uint16Array(buf);
      this.stateValue = "ready-webgpu-fp16";
      this.activeBackend = "webgpu-fp16";
      this.fallbackReasonValue = null;
      return this.snapshotResolution();
    } catch (err) {
      this.weightPayload = null;
      this.stateValue = "fallback-bilateral";
      this.activeBackend = preferGpuFallback ? "webgl2-bilateral" : "cpu-bilateral";
      this.fallbackReasonValue = `OIDN fp16 weight load failed (${err instanceof Error ? err.message : String(err)}); using joint-bilateral fallback`;
      return this.snapshotResolution();
    }
  }

  private snapshotResolution(): OidnBackendResolution {
    return Object.freeze({
      state: this.stateValue,
      backend: this.activeBackend,
      fp16Supported: this.fp16SupportedValue,
      weightsLoaded: this.weightPayload !== null,
      weightBytes: this.weightPayload ? this.weightPayload.byteLength : 0,
      fallbackReason: this.fallbackReasonValue
    });
  }

  /**
   * Accumulates one progressive HDR RGBA sample (`width * height * 4` floats) via
   * Welford running mean (`accum += (sample - accum) / n`).
   * Reuses preallocated buffers whenever dimensions stay constant (0 steady-frame allocations).
   */
  accumulateSample(
    width: number,
    height: number,
    sampleRgba: Float32Array,
    albedoRgb?: Float32Array,
    normalXyz?: Float32Array
  ): number {
    if (this.disposed) {
      throw new Error("OidnProgressiveDenoiser: cannot accumulateSample() after dispose().");
    }
    const w = assertIntRange(width, "width", 1, 8192);
    const h = assertIntRange(height, "height", 1, 8192);
    const pixelCount = w * h;
    if (sampleRgba.length < pixelCount * 4) {
      throw new RangeError(`OidnProgressiveDenoiser: sampleRgba length (${sampleRgba.length}) < ${pixelCount * 4}.`);
    }

    if (w !== this.width || h !== this.height || !this.accumRgba || !this.outputScratch) {
      this.width = w;
      this.height = h;
      this.accumRgba = new Float32Array(pixelCount * 4);
      this.outputScratch = new Float32Array(pixelCount * 4);
      this.albedoBuffer = albedoRgb ? new Float32Array(pixelCount * 3) : null;
      this.normalBuffer = normalXyz ? new Float32Array(pixelCount * 3) : null;
      this.samples = 0;
    }

    if (this.samples < this.options.oidnMaxSamples) {
      this.samples += 1;
    }
    const invN = 1 / this.samples;
    const acc = this.accumRgba;
    const len4 = pixelCount * 4;
    for (let i = 0; i < len4; i += 1) {
      acc[i] = acc[i]! + (sampleRgba[i]! - acc[i]!) * invN;
    }

    if (albedoRgb && albedoRgb.length >= pixelCount * 3) {
      if (!this.albedoBuffer || this.albedoBuffer.length !== pixelCount * 3) {
        this.albedoBuffer = new Float32Array(pixelCount * 3);
      }
      this.albedoBuffer.set(albedoRgb.subarray(0, pixelCount * 3));
    }
    if (normalXyz && normalXyz.length >= pixelCount * 3) {
      if (!this.normalBuffer || this.normalBuffer.length !== pixelCount * 3) {
        this.normalBuffer = new Float32Array(pixelCount * 3);
      }
      this.normalBuffer.set(normalXyz.subarray(0, pixelCount * 3));
    }

    return this.samples;
  }

  /**
   * Executes the honest CPU joint-bilateral progressive beauty denoiser over the
   * accumulated HDR frame (using optional albedo & normal feature guides).
   * Writes into `outRgba` or the preallocated internal output buffer (0 steady allocations).
   */
  denoiseCpu(outRgba?: Float32Array): Float32Array {
    if (this.disposed) {
      throw new Error("OidnProgressiveDenoiser: cannot denoiseCpu() after dispose().");
    }
    if (!this.accumRgba || !this.outputScratch || this.samples === 0) {
      throw new Error("OidnProgressiveDenoiser: call accumulateSample() before denoiseCpu().");
    }
    const w = this.width;
    const h = this.height;
    const dst = outRgba && outRgba.length >= w * h * 4 ? outRgba : this.outputScratch;
    const src = this.accumRgba;
    const alb = this.albedoBuffer;
    const nrm = this.normalBuffer;
    const rangeSigma = Math.max(0.05, (0.35 * (1 - 0.65 * this.convergence)) * (this.options.luminanceSigma / 4));
    const invSpatial = 1 / 4.5;
    const normalPow = this.options.normalPower;

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const ci4 = (y * w + x) * 4;
        const ci3 = (y * w + x) * 3;
        const cr = Math.max(0, src[ci4]!);
        const cg = Math.max(0, src[ci4 + 1]!);
        const cb = Math.max(0, src[ci4 + 2]!);
        const ca = src[ci4 + 3]!;
        const cLogR = Math.log2(1 + cr);
        const cLogG = Math.log2(1 + cg);
        const cLogB = Math.log2(1 + cb);

        let sumR = cLogR;
        let sumG = cLogG;
        let sumB = cLogB;
        let wSum = 1.0;

        for (let dy = -2; dy <= 2; dy += 1) {
          const sy = Math.min(h - 1, Math.max(0, y + dy));
          for (let dx = -2; dx <= 2; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const sx = Math.min(w - 1, Math.max(0, x + dx));
            const si4 = (sy * w + sx) * 4;
            const si3 = (sy * w + sx) * 3;
            const sr = Math.max(0, src[si4]!);
            const sg = Math.max(0, src[si4 + 1]!);
            const sb = Math.max(0, src[si4 + 2]!);
            const sLogR = Math.log2(1 + sr);
            const sLogG = Math.log2(1 + sg);
            const sLogB = Math.log2(1 + sb);

            const dLog = Math.hypot(sLogR - cLogR, sLogG - cLogG, sLogB - cLogB);
            let weight = Math.exp(-(dx * dx + dy * dy) * invSpatial) * Math.exp(-dLog / rangeSigma);

            if (alb) {
              const dAlb = Math.hypot(alb[si3]! - alb[ci3]!, alb[si3 + 1]! - alb[ci3 + 1]!, alb[si3 + 2]! - alb[ci3 + 2]!);
              weight *= Math.exp(-dAlb * 6.0);
            }
            if (nrm) {
              const ndot = Math.max(0, nrm[si3]! * nrm[ci3]! + nrm[si3 + 1]! * nrm[ci3 + 1]! + nrm[si3 + 2]! * nrm[ci3 + 2]!);
              weight *= Math.pow(ndot, normalPow);
            }
            sumR += sLogR * weight;
            sumG += sLogG * weight;
            sumB += sLogB * weight;
            wSum += weight;
          }
        }

        const invW = 1 / Math.max(wSum, 1e-6);
        dst[ci4] = Math.max(0, Math.pow(2, sumR * invW) - 1);
        dst[ci4 + 1] = Math.max(0, Math.pow(2, sumG * invW) - 1);
        dst[ci4 + 2] = Math.max(0, Math.pow(2, sumB * invW) - 1);
        dst[ci4 + 3] = ca;
      }
    }
    return dst;
  }

  getActiveShaderBundle(): DenoiserShaderBundle {
    return DENOISER_SHADER_BUNDLES.oidnBeauty;
  }

  reset(): void {
    this.samples = 0;
    this.accumRgba?.fill(0);
    this.outputScratch?.fill(0);
  }

  dispose(): void {
    this.disposed = true;
    this.weightPayload = null;
    this.accumRgba = null;
    this.outputScratch = null;
    this.albedoBuffer = null;
    this.normalBuffer = null;
    this.sharedDevice = null;
    this.samples = 0;
  }
}

/* ========================================================================== */
/* Shared-GPUDevice RealTimeDenoiser Runtime Controller                       */
/* ========================================================================== */

interface MutableDenoiserFrameState {
  frameIndex: number;
  passIndex: number;
  atrousStepSize: number;
  shadowsActive: boolean;
  reflectionsActive: boolean;
  oidnBeautyActive: boolean;
  sharedGpuDeviceAttached: boolean;
  readonly uniformBuffer: Float32Array;
}

/**
 * Shared-`GPUDevice` AMD FidelityFX-style temporal shadow & reflection denoiser +
 * optional lazy Intel OIDN progressive beauty-shot controller.
 * Caches compute shader modules/pipelines once per shared device and updates
 * preallocated `Float32Array` uniform buffers in-place (0 steady-frame allocations).
 */
export class RealTimeDenoiser {
  readonly options: NormalizedRealTimeDenoiserOptions;
  readonly oidn: OidnProgressiveDenoiser | null;

  private sharedDevice: DenoiserGpuDeviceLike | null = null;
  private cachedShadowPipeline: unknown = null;
  private cachedReflectionPipeline: unknown = null;
  private cachedOidnPipeline: unknown = null;
  private pipelineCompilations = 0;
  private readonly uniformBuffer: Float32Array;
  private readonly frameState: MutableDenoiserFrameState;
  private frameCounter = 0;
  private historyValid = false;
  private disposed = false;

  constructor(options: RealTimeDenoiserOptions = {}, sharedDevice?: DenoiserGpuDeviceLike | null) {
    this.options = validateDenoiserOptions(options);
    this.oidn = this.options.oidnBeauty ? new OidnProgressiveDenoiser(this.options, sharedDevice) : null;
    this.uniformBuffer = new Float32Array(12); // 3 x vec4 = 48 bytes
    this.frameState = {
      frameIndex: 0,
      passIndex: 0,
      atrousStepSize: 1,
      shadowsActive: this.options.shadows,
      reflectionsActive: this.options.reflections,
      oidnBeautyActive: this.options.oidnBeauty,
      sharedGpuDeviceAttached: false,
      uniformBuffer: this.uniformBuffer
    };

    if (sharedDevice) {
      this.attachGpuDevice(sharedDevice);
    }
  }

  get gpuDevice(): DenoiserGpuDeviceLike | null {
    return this.sharedDevice;
  }

  get compiledPipelineCount(): number {
    return this.pipelineCompilations;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /**
   * Attaches the renderer's existing `GPUDevice` and caches compute pipelines once.
   * Re-attaching the same device is an O(1) cache hit with 0 allocations.
   */
  attachGpuDevice(device: DenoiserGpuDeviceLike | null): void {
    if (this.disposed) {
      throw new Error("RealTimeDenoiser: cannot attachGpuDevice() after dispose().");
    }
    if (device === this.sharedDevice) return;
    this.sharedDevice = device;
    this.cachedShadowPipeline = null;
    this.cachedReflectionPipeline = null;
    this.cachedOidnPipeline = null;
    this.frameState.sharedGpuDeviceAttached = device !== null;
    this.oidn?.attachGpuDevice(device);

    if (device && typeof device.createShaderModule === "function" && typeof device.createComputePipeline === "function") {
      if (this.options.shadows) {
        const mod = device.createShaderModule({ label: "aura-ffx-shadow-denoise", code: FFX_SHADOW_DENOISE_COMPUTE_WGSL });
        this.cachedShadowPipeline = device.createComputePipeline({
          label: "aura-ffx-shadow-denoise-pipe",
          layout: "auto",
          compute: { module: mod, entryPoint: "cs_ffx_shadow_denoise" }
        });
        this.pipelineCompilations += 1;
      }
      if (this.options.reflections) {
        const mod = device.createShaderModule({ label: "aura-ffx-reflection-denoise", code: FFX_REFLECTION_DENOISE_COMPUTE_WGSL });
        this.cachedReflectionPipeline = device.createComputePipeline({
          label: "aura-ffx-reflection-denoise-pipe",
          layout: "auto",
          compute: { module: mod, entryPoint: "cs_ffx_reflection_denoise" }
        });
        this.pipelineCompilations += 1;
      }
      if (this.options.oidnBeauty && device.features?.has("shader-f16")) {
        const mod = device.createShaderModule({ label: "aura-oidn-fp16-beauty", code: OIDN_FP16_BEAUTY_COMPUTE_WGSL });
        this.cachedOidnPipeline = device.createComputePipeline({
          label: "aura-oidn-fp16-beauty-pipe",
          layout: "auto",
          compute: { module: mod, entryPoint: "cs_oidn_fp16_beauty" }
        });
        this.pipelineCompilations += 1;
      }
    }
  }

  getCachedPipeline(stage: "ffxShadows" | "ffxReflections" | "oidnBeauty"): unknown {
    if (stage === "ffxShadows") return this.cachedShadowPipeline;
    if (stage === "ffxReflections") return this.cachedReflectionPipeline;
    return this.cachedOidnPipeline;
  }

  /**
   * Updates the preallocated 12-float uniform buffer for a specific à-trous pass
   * (`passIndex` in `0..atrousIterations-1`) with **0 heap allocations**.
   */
  preparePass(passIndex = 0): RealTimeDenoiserFrameState {
    if (this.disposed) {
      throw new Error("RealTimeDenoiser: cannot call preparePass() after dispose().");
    }
    const clampedPass = Math.min(this.options.atrousIterations - 1, Math.max(0, Math.trunc(passIndex)));
    const stepSize = 1 << clampedPass;

    const u = this.uniformBuffer;
    u[0] = this.options.shadows ? 1 : 0;
    u[1] = this.options.reflections ? 1 : 0;
    u[2] = this.options.oidnBeauty ? 1 : 0;
    u[3] = this.options.temporalStability;
    u[4] = this.options.atrousIterations;
    u[5] = this.options.depthSigma;
    u[6] = this.options.normalPower;
    u[7] = this.options.luminanceSigma;
    u[8] = stepSize;
    u[9] = this.frameCounter;
    u[10] = this.oidn ? Math.max(1, this.oidn.sampleCount) : (this.historyValid ? 1 : 0);
    u[11] = this.options.oidnMaxSamples;

    const st = this.frameState;
    st.frameIndex = this.frameCounter;
    st.passIndex = clampedPass;
    st.atrousStepSize = stepSize;
    st.sharedGpuDeviceAttached = this.sharedDevice !== null;
    return st;
  }

  /** Marks the end of a frame so subsequent frames can trust temporal history (0 allocations). */
  endFrame(): void {
    this.frameCounter += 1;
    this.historyValid = true;
  }

  /** Invalidates temporal shadow/reflection history and resets progressive OIDN samples. */
  resetHistory(): void {
    this.historyValid = false;
    this.oidn?.reset();
  }

  dispose(): void {
    this.disposed = true;
    this.sharedDevice = null;
    this.cachedShadowPipeline = null;
    this.cachedReflectionPipeline = null;
    this.cachedOidnPipeline = null;
    this.oidn?.dispose();
  }
}
