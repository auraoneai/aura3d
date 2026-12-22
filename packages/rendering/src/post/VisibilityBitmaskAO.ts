/**
 * Ground-Truth Visibility Bitmask Ambient Occlusion (GT-VBAO) + Depth-Aware Bilateral Denoise.
 *
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) shaders, uniform packing, and exact CPU
 * reference math for 32-bit horizon sector visibility bitmasks.
 *
 * Unlike single-horizon GTAO, GT-VBAO models every depth sample as a finite-thickness
 * slab `[backHorizon, frontHorizon]` and ORs its projected angular interval into a 32-bit
 * visibility bitmask per slice direction (`bitCount` / `countOneBits`). Thin geometry
 * (railings, pillars, foliage, cabinet seams) therefore blocks only its true solid angle
 * instead of casting over-occluded dark halos behind it.
 *
 * Attribution:
 * - GT-VBAO bitmask algorithm adapted from `norio/three-gtvbao` (MIT License) &
 *   Therrien & Levesque 2023 ("Screen Space Indirect Lighting with Visibility Bitmask")
 * - Bilateral spatial denoise & multi-bounce curve adapted from `andrewslabmd/n8ao-webgpu` (CC0-1.0)
 */

export type AmbientOcclusionModel = "gtvbao" | "gtao" | "n8ao";

export interface VisibilityBitmaskAOOptions {
  /** AO algorithm variant (`"gtvbao"` default, `"gtao"`, `"n8ao"`). */
  readonly model?: AmbientOcclusionModel;
  /** World-space occlusion sampling radius in metres (default 0.75). */
  readonly radius?: number;
  /** Occlusion intensity in [0, 3]; <= 1 linear scale, > 1 crevice exponent (default 1.0). */
  readonly intensity?: number;
  /** Finite slab thickness in metres for thin-geometry bitmask spans (default 0.28). */
  readonly thickness?: number;
  /** Horizon visibility bitmask sector count per slice in [8, 32] (default 32). */
  readonly bitmaskSectors?: number;
  /** Slice directions per pixel in [2, 8] (default 4). */
  readonly directions?: number;
  /** Steps marched along each side of a slice in [2, 8] (default 4). */
  readonly steps?: number;
  /** Run AO trace at half resolution with bilateral upsample (default true). */
  readonly halfRes?: boolean;
  /** Distance falloff exponent (default 1.2). */
  readonly falloff?: number;
  /** Enable Jimenez 2016 multi-bounce albedo proxy boost (default true). */
  readonly multiBounce?: boolean;
  /** Bilateral denoise relative depth edge sensitivity (default 0.045). */
  readonly denoiseDepthSigma?: number;
  /** Orthographic camera flag (default false). */
  readonly ortho?: boolean;
  /** Camera near plane in metres (default 0.1). */
  readonly near?: number;
  /** Camera far plane in metres (default 1000). */
  readonly far?: number;
}

export interface NormalizedVisibilityBitmaskAOOptions {
  readonly model: AmbientOcclusionModel;
  readonly radius: number;
  readonly intensity: number;
  readonly thickness: number;
  readonly bitmaskSectors: number;
  readonly directions: number;
  readonly steps: number;
  readonly halfRes: boolean;
  readonly falloff: number;
  readonly multiBounce: boolean;
  readonly denoiseDepthSigma: number;
  readonly ortho: boolean;
  readonly near: number;
  readonly far: number;
}

export interface VisibilityBitmaskAOUniformPack {
  readonly options: NormalizedVisibilityBitmaskAOOptions;
  /** 16-byte aligned WGSL / UBO buffer (40 floats = 160 bytes: 2 mat4 + 2 vec4). */
  readonly buffer: Float32Array;
  /** Named uniform record for GLSL / `effects.shaderPass`. */
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
}

const IDENTITY_MAT4: readonly number[] = Object.freeze([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]);

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
}

/** Validates and normalizes GT-VBAO options. */
export function normalizeVisibilityBitmaskAOOptions(
  options: VisibilityBitmaskAOOptions = {}
): NormalizedVisibilityBitmaskAOOptions {
  const model = options.model ?? "gtvbao";
  if (model !== "gtvbao" && model !== "gtao" && model !== "n8ao") {
    throw new RangeError(`Unsupported ambient occlusion model "${String(model)}". Expected gtvbao | gtao | n8ao.`);
  }
  const bitmaskSectors = Math.round(clamp(options.bitmaskSectors ?? 32, 8, 32));
  const directions = Math.round(clamp(options.directions ?? (model === "n8ao" ? 6 : 4), 2, 8));
  const steps = Math.round(clamp(options.steps ?? 4, 2, 8));
  return Object.freeze({
    model,
    radius: clamp(options.radius ?? 0.75, 0.01, 32),
    intensity: clamp(options.intensity ?? 1.0, 0, 3),
    thickness: clamp(options.thickness ?? 0.28, 0.005, 16),
    bitmaskSectors,
    directions,
    steps,
    halfRes: options.halfRes ?? true,
    falloff: clamp(options.falloff ?? 1.2, 0.05, 8),
    multiBounce: options.multiBounce ?? true,
    denoiseDepthSigma: clamp(options.denoiseDepthSigma ?? 0.045, 0.002, 0.5),
    ortho: options.ortho ?? false,
    near: clamp(options.near ?? 0.1, 1e-4, 1e5),
    far: clamp(options.far ?? 1000, 0.1, 1e7)
  });
}

/* ========================================================================== */
/* Pure CPU Reference Bitmask Math (exact match to GLSL & WGSL shaders)       */
/* ========================================================================== */

/**
 * Maps a normalized horizon angular interval `[minNorm, maxNorm]` in `[0, 1]`
 * (corresponding to `[-pi/2, +pi/2]` around the projected surface normal) into
 * an unsigned 32-bit visibility bitmask with `sectors` (8..32) bits.
 * UB-free: never shifts by >= 32.
 */
export function computeSectorBitmask(
  minNorm: number,
  maxNorm: number,
  sectors = 32
): number {
  if (!Number.isFinite(minNorm) || !Number.isFinite(maxNorm)) return 0;
  const a = clamp(minNorm, 0, 1);
  const b = clamp(maxNorm, 0, 1);
  if (b <= a) return 0;
  const sc = Math.round(clamp(sectors, 8, 32));
  const startBit = Math.min(Math.floor(a * sc), sc - 1);
  const endBit = Math.min(Math.ceil(b * sc), sc);
  if (endBit <= startBit) return 0;
  const count = endBit - startBit;
  const widthMask = count >= 32 ? 0xffffffff : ((1 << count) - 1) >>> 0;
  const sectorClamp = sc >= 32 ? 0xffffffff : ((1 << sc) - 1) >>> 0;
  return (((widthMask << startBit) & sectorClamp) >>> 0);
}

/** Exact 32-bit population count (`bitCount` in GLSL / `countOneBits` in WGSL). */
export function countSetBits32(mask: number): number {
  let x = mask >>> 0;
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Evaluates the visibility bitmask contributed by a finite-thickness occluder slab
 * spanning elevation angles `[frontAngle, backAngle]` relative to `normalAngle` (radians).
 */
export function evaluateThinOccluderBitmask(
  frontAngle: number,
  backAngle: number,
  normalAngle: number,
  sectors = 32
): number {
  const halfPi = Math.PI * 0.5;
  const h0 = clamp(frontAngle - normalAngle, -halfPi, halfPi);
  const h1 = clamp(backAngle - normalAngle, -halfPi, halfPi);
  const lo = Math.min(h0, h1);
  const hi = Math.max(h0, h1);
  return computeSectorBitmask((lo + halfPi) / Math.PI, (hi + halfPi) / Math.PI, sectors);
}

/**
 * Evaluates final GT-VBAO visibility in `[0, 1]` across per-slice bitmasks,
 * applying Aura3D's intensity scaling (`k <= 1` linear, `k > 1` crevice exponent)
 * and optional Jimenez 2016 multi-bounce polynomial (`albedoProxy = 0.5`).
 */
export function evaluateBitmaskVisibility(
  sliceMasks: readonly number[],
  sectors = 32,
  intensity = 1.0,
  multiBounce = false
): number {
  if (sliceMasks.length === 0) return 1.0;
  const sc = Math.round(clamp(sectors, 8, 32));
  let occludedSum = 0;
  for (let i = 0; i < sliceMasks.length; i += 1) {
    occludedSum += countSetBits32(sliceMasks[i]!) / sc;
  }
  const occluded = clamp(occludedSum / sliceMasks.length, 0, 1);
  const k = clamp(intensity, 0, 3);
  const rawVis = k <= 1.0 ? 1.0 - k * occluded : Math.pow(Math.max(1.0 - occluded, 0), k);
  if (!multiBounce) return clamp(rawVis, 0, 1);
  const rho = 0.5;
  const a = 2.0404 * rho - 0.3324;
  const b = -4.7951 * rho + 0.6417;
  const c = 2.7552 * rho + 0.6903;
  return clamp(Math.max(rawVis, ((rawVis * a + b) * rawVis + c) * rawVis), 0, 1);
}

/* ========================================================================== */
/* Uniform Builder                                                            */
/* ========================================================================== */

export function buildVisibilityBitmaskAOUniforms(
  options: VisibilityBitmaskAOOptions = {},
  projMatrix: ArrayLike<number> = IDENTITY_MAT4,
  invProjMatrix: ArrayLike<number> = IDENTITY_MAT4,
  resolution: readonly [number, number] = [1280, 720],
  frameIndex = 0
): VisibilityBitmaskAOUniformPack {
  const norm = normalizeVisibilityBitmaskAOOptions(options);
  const proj = projMatrix.length >= 16 ? Array.from({ length: 16 }, (_, i) => Number(projMatrix[i] ?? 0)) : [...IDENTITY_MAT4];
  const invProj = invProjMatrix.length >= 16 ? Array.from({ length: 16 }, (_, i) => Number(invProjMatrix[i] ?? 0)) : [...IDENTITY_MAT4];
  const width = Math.max(1, Math.round(resolution[0]));
  const height = Math.max(1, Math.round(resolution[1]));
  const frame = Math.trunc(Number.isFinite(frameIndex) ? frameIndex : 0) & 0xffffff;

  // 40 floats (160 bytes) — matches WGSL GtvbaoParams struct exactly
  const buffer = new Float32Array(44);
  buffer.set(proj, 0);        // [0..15]  proj_matrix
  buffer.set(invProj, 16);    // [16..31] inv_proj_matrix
  buffer[32] = norm.radius;
  buffer[33] = norm.intensity;
  buffer[34] = norm.thickness;
  buffer[35] = norm.falloff;
  buffer[36] = norm.bitmaskSectors;
  buffer[37] = norm.directions;
  buffer[38] = norm.steps;
  buffer[39] = frame;
  buffer[40] = norm.ortho ? 1 : 0;
  buffer[41] = norm.multiBounce ? 1 : 0;
  buffer[42] = norm.denoiseDepthSigma;
  buffer[43] = norm.halfRes ? 0.5 : 1.0;

  const uniforms: Record<string, number | readonly number[]> = {
    u_gtvbaoParamsA: [norm.radius, norm.intensity, norm.thickness, norm.falloff],
    u_gtvbaoParamsB: [norm.bitmaskSectors, norm.directions, norm.steps, frame],
    u_gtvbaoFlags: [norm.ortho ? 1 : 0, norm.multiBounce ? 1 : 0, norm.denoiseDepthSigma, width / height],
    u_gtvbaoProj: proj,
    u_gtvbaoInvProj: invProj
  };

  return { options: norm, buffer, uniforms };
}

/* ========================================================================== */
/* Standalone GT-VBAO Shaders (Dual GLSL ES 3.00 + WGSL)                      */
/* ========================================================================== */

export const GTVBAO_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform highp sampler2D u_linearDepth;
uniform mat4 u_projMatrix;
uniform mat4 u_invProjMatrix;
uniform vec4 u_paramsA; // x: radius, y: intensity, z: thickness, w: falloff
uniform vec4 u_paramsB; // x: bitmaskSectors, y: directions, z: steps, w: frameIndex
uniform vec4 u_flags;   // x: ortho, y: multiBounce, z: denoiseDepthSigma, w: halfResScale
out vec4 o_color;

const float GTVBAO_PI = 3.141592653589793;
const float GTVBAO_HALF_PI = 1.5707963267948966;

float gtvbaoHash(ivec2 pixel, int frame) {
  uint h = uint(pixel.x) * 1664525u ^ uint(pixel.y) * 2654435761u ^ uint(frame) * 2246822519u;
  h ^= h >> 15u;
  h *= 3266489917u;
  h ^= h >> 16u;
  return float(h & 0x00ffffffu) / 16777216.0;
}

float gtvbaoDepth(ivec2 p) {
  ivec2 last = textureSize(u_linearDepth, 0) - ivec2(1);
  return texelFetch(u_linearDepth, clamp(p, ivec2(0), max(last, ivec2(0))), 0).r;
}

vec3 gtvbaoViewPos(vec2 uv, float depth, bool ortho) {
  vec4 h = u_invProjMatrix * vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  if (ortho) return vec3(h.xy / max(abs(h.w), 1e-6), -depth);
  return vec3(h.xy * (depth / max(-h.z, 1e-6)), -depth);
}

vec3 gtvbaoReconstructNormal(ivec2 p, vec2 texel, vec3 center, float depth, bool ortho) {
  float l = gtvbaoDepth(p + ivec2(-1, 0));
  float r = gtvbaoDepth(p + ivec2( 1, 0));
  float b = gtvbaoDepth(p + ivec2(0, -1));
  float t = gtvbaoDepth(p + ivec2(0,  1));
  vec2 uv = (vec2(p) + 0.5) * texel;
  vec3 pL = gtvbaoViewPos(uv - vec2(texel.x, 0.0), l < 1e30 ? l : depth, ortho);
  vec3 pR = gtvbaoViewPos(uv + vec2(texel.x, 0.0), r < 1e30 ? r : depth, ortho);
  vec3 pB = gtvbaoViewPos(uv - vec2(0.0, texel.y), b < 1e30 ? b : depth, ortho);
  vec3 pT = gtvbaoViewPos(uv + vec2(0.0, texel.y), t < 1e30 ? t : depth, ortho);
  vec3 dx = abs(l - depth) < abs(r - depth) ? (center - pL) : (pR - center);
  vec3 dy = abs(b - depth) < abs(t - depth) ? (center - pB) : (pT - center);
  vec3 n = cross(dx, dy);
  float len = length(n);
  if (len < 1e-12) return vec3(0.0, 0.0, 1.0);
  n /= len;
  vec3 toCam = ortho ? vec3(0.0, 0.0, 1.0) : -center;
  return dot(n, toCam) < 0.0 ? -n : n;
}

uint gtvbaoSectorMask(float minNorm, float maxNorm, uint sectorCount) {
  float a = clamp(minNorm, 0.0, 1.0);
  float b = clamp(maxNorm, 0.0, 1.0);
  if (b <= a) return 0u;
  uint sc = clamp(sectorCount, 8u, 32u);
  uint startBit = min(uint(floor(a * float(sc))), sc - 1u);
  uint endBit = min(uint(ceil(b * float(sc))), sc);
  if (endBit <= startBit) return 0u;
  uint count = endBit - startBit;
  uint widthMask = count >= 32u ? 0xffffffffu : ((1u << count) - 1u);
  uint clampMask = sc >= 32u ? 0xffffffffu : ((1u << sc) - 1u);
  return (widthMask << startBit) & clampMask;
}

uint gtvbaoBitCount(uint x) {
  x = x - ((x >> 1u) & 0x55555555u);
  x = (x & 0x33333333u) + ((x >> 2u) & 0x33333333u);
  return (((x + (x >> 4u)) & 0x0f0f0f0fu) * 0x01010101u) >> 24u;
}

float gtvbaoMultiBounce(float vis) {
  float a = 2.0404 * 0.5 - 0.3324;
  float b = -4.7951 * 0.5 + 0.6417;
  float c = 2.7552 * 0.5 + 0.6903;
  return max(vis, ((vis * a + b) * vis + c) * vis);
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec2 size = vec2(textureSize(u_linearDepth, 0));
  vec2 texel = 1.0 / max(size, vec2(1.0));
  bool ortho = u_flags.x > 0.5;
  float depth = gtvbaoDepth(pixel);
  float radius = u_paramsA.x;
  float intensity = u_paramsA.y;
  float thickness = u_paramsA.z;
  float falloff = max(u_paramsA.w, 0.05);

  if (depth >= 1e30 || (!ortho && depth <= 0.0) || radius <= 0.0 || intensity <= 0.0) {
    o_color = vec4(1.0, 0.0, 0.0, 1.0);
    return;
  }

  vec2 uv = (vec2(pixel) + 0.5) * texel;
  vec3 center = gtvbaoViewPos(uv, depth, ortho);
  vec3 normal = gtvbaoReconstructNormal(pixel, texel, center, depth, ortho);
  vec3 viewDir = ortho ? vec3(0.0, 0.0, 1.0) : normalize(-center);

  float projRadius = radius * abs(u_projMatrix[1][1]) * size.y * 0.5;
  float radiusPx = min(projRadius / (ortho ? 1.0 : max(depth, 1e-4)), 96.0);

  int dirCount = clamp(int(u_paramsB.y + 0.5), 2, 8);
  int stepCount = clamp(int(u_paramsB.z + 0.5), 2, 8);
  uint sectors = uint(clamp(int(u_paramsB.x + 0.5), 8, 32));
  int frame = int(u_paramsB.w);
  float rotNoise = gtvbaoHash(pixel, frame);
  float stepJitter = gtvbaoHash(pixel + ivec2(17, 31), frame);

  float occAccum = 0.0;
  float weightAccum = 0.0;

  for (int d = 0; d < 8; ++d) {
    if (d >= dirCount) break;
    float phi = GTVBAO_PI * (float(d) + rotNoise) / float(dirCount);
    vec2 omega = vec2(cos(phi), sin(phi));
    vec3 dirVec = vec3(omega, 0.0);
    vec3 orthoDir = normalize(dirVec - viewDir * dot(dirVec, viewDir));
    vec3 sliceNormal = normalize(cross(orthoDir, viewDir));
    vec3 projNormal = normal - sliceNormal * dot(normal, sliceNormal);
    float projLen = max(length(projNormal), 1e-5);
    float cosN = clamp(dot(projNormal / projLen, viewDir), -1.0, 1.0);
    float nAngle = sign(dot(projNormal, orthoDir)) * acos(cosN);

    uint bitmask = 0u;
    for (int side = -1; side <= 1; side += 2) {
      float sideSign = float(side);
      for (int s = 0; s < 8; ++s) {
        if (s >= stepCount) break;
        float progress = pow((float(s) + 0.35 + 0.65 * stepJitter) / float(stepCount), 1.35);
        vec2 sampleUv = uv + omega * (sideSign * radiusPx * progress) * texel;
        if (any(lessThan(sampleUv, vec2(0.0))) || any(greaterThanEqual(sampleUv, vec2(1.0)))) continue;
        ivec2 sp = ivec2(sampleUv * size);
        float sd = gtvbaoDepth(sp);
        if (sd >= 1e30 || (!ortho && sd <= 0.0)) continue;
        vec3 samplePos = gtvbaoViewPos((vec2(sp) + 0.5) * texel, sd, ortho);
        vec3 frontVec = samplePos - center;
        float dist = length(frontVec);
        if (dist < 1e-5 || dist >= radius) continue;

        // Finite-thickness back horizon prevents over-occlusion halos on thin geometry
        float slabThick = thickness * (1.0 + 0.25 * depth * 0.05);
        vec3 backVec = frontVec - viewDir * slabThick;
        float frontElev = atan(dot(frontVec, viewDir), max(abs(dot(frontVec, orthoDir)), 1e-5));
        float backElev = atan(dot(backVec, viewDir), max(abs(dot(backVec, orthoDir)), 1e-5));
        float hFront = GTVBAO_HALF_PI - frontElev;
        float hBack = GTVBAO_HALF_PI - backElev;
        float a0 = clamp(sideSign * hFront - nAngle, -GTVBAO_HALF_PI, GTVBAO_HALF_PI);
        float a1 = clamp(sideSign * hBack - nAngle, -GTVBAO_HALF_PI, GTVBAO_HALF_PI);

        // Distance attenuation narrows the sector span smoothly near the radius boundary
        float atten = pow(clamp(1.0 - dist / radius, 0.0, 1.0), falloff);
        float mid = 0.5 * (a0 + a1);
        float halfSpan = 0.5 * abs(a1 - a0) * atten;
        float lo = (mid - halfSpan + GTVBAO_HALF_PI) / GTVBAO_PI;
        float hi = (mid + halfSpan + GTVBAO_HALF_PI) / GTVBAO_PI;
        bitmask |= gtvbaoSectorMask(lo, hi, sectors);
      }
    }

    float sliceOcc = float(gtvbaoBitCount(bitmask)) / float(sectors);
    occAccum += sliceOcc * projLen;
    weightAccum += projLen;
  }

  float occluded = clamp(occAccum / max(weightAccum, 1e-4), 0.0, 1.0);
  float k = clamp(intensity, 0.0, 3.0);
  float visibility = k <= 1.0 ? 1.0 - k * occluded : pow(max(1.0 - occluded, 0.0), k);
  if (u_flags.y > 0.5) {
    visibility = gtvbaoMultiBounce(visibility);
  }
  o_color = vec4(clamp(visibility, 0.0, 1.0), 0.0, 0.0, 1.0);
}
`;

export const GTVBAO_WGSL = /* wgsl */ `
struct GtvbaoParams {
  proj_matrix: mat4x4<f32>,
  inv_proj_matrix: mat4x4<f32>,
  params_a: vec4<f32>, // x: radius, y: intensity, z: thickness, w: falloff
  params_b: vec4<f32>, // x: bitmaskSectors, y: directions, z: steps, w: frameIndex
  flags: vec4<f32>,    // x: ortho, y: multiBounce, z: denoiseDepthSigma, w: halfResScale
};

@group(0) @binding(0) var<uniform> u_params: GtvbaoParams;
@group(0) @binding(1) var u_linear_depth_tex: texture_2d<f32>;

const GTVBAO_PI: f32 = 3.141592653589793;
const GTVBAO_HALF_PI: f32 = 1.5707963267948966;

fn gtvbao_hash(pixel: vec2<i32>, frame: i32) -> f32 {
  var h = (u32(pixel.x) * 1664525u) ^ (u32(pixel.y) * 2654435761u) ^ (u32(frame) * 2246822519u);
  h = h ^ (h >> 15u);
  h = h * 3266489917u;
  h = h ^ (h >> 16u);
  return f32(h & 0x00ffffffu) / 16777216.0;
}

fn gtvbao_depth(p: vec2<i32>) -> f32 {
  let last = max(vec2<i32>(textureDimensions(u_linear_depth_tex, 0)) - vec2<i32>(1), vec2<i32>(0));
  return textureLoad(u_linear_depth_tex, clamp(p, vec2<i32>(0), last), 0).r;
}

fn gtvbao_view_pos(uv: vec2<f32>, depth: f32, ortho: bool) -> vec3<f32> {
  let ndc = vec2<f32>(uv.x, 1.0 - uv.y) * 2.0 - vec2<f32>(1.0);
  let h = u_params.inv_proj_matrix * vec4<f32>(ndc, 0.0, 1.0);
  if (ortho) { return vec3<f32>(h.xy / max(abs(h.w), 1e-6), -depth); }
  return vec3<f32>(h.xy * (depth / max(-h.z, 1e-6)), -depth);
}

fn gtvbao_reconstruct_normal(p: vec2<i32>, texel: vec2<f32>, center: vec3<f32>, depth: f32, ortho: bool) -> vec3<f32> {
  let l = gtvbao_depth(p + vec2<i32>(-1, 0));
  let r = gtvbao_depth(p + vec2<i32>( 1, 0));
  let b = gtvbao_depth(p + vec2<i32>(0, -1));
  let t = gtvbao_depth(p + vec2<i32>(0,  1));
  let uv = (vec2<f32>(p) + vec2<f32>(0.5)) * texel;
  let p_l = gtvbao_view_pos(uv - vec2<f32>(texel.x, 0.0), select(depth, l, l < 1e30), ortho);
  let p_r = gtvbao_view_pos(uv + vec2<f32>(texel.x, 0.0), select(depth, r, r < 1e30), ortho);
  let p_b = gtvbao_view_pos(uv - vec2<f32>(0.0, texel.y), select(depth, b, b < 1e30), ortho);
  let p_t = gtvbao_view_pos(uv + vec2<f32>(0.0, texel.y), select(depth, t, t < 1e30), ortho);
  let dx = select(p_r - center, center - p_l, abs(l - depth) < abs(r - depth));
  let dy = select(p_t - center, center - p_b, abs(b - depth) < abs(t - depth));
  var n = cross(dx, dy);
  let len = length(n);
  if (len < 1e-12) { return vec3<f32>(0.0, 0.0, 1.0); }
  n = n / len;
  let to_cam = select(-center, vec3<f32>(0.0, 0.0, 1.0), ortho);
  if (dot(n, to_cam) < 0.0) { return -n; }
  return n;
}

fn gtvbao_sector_mask(min_norm: f32, max_norm: f32, sector_count: u32) -> u32 {
  let a = clamp(min_norm, 0.0, 1.0);
  let b = clamp(max_norm, 0.0, 1.0);
  if (b <= a) { return 0u; }
  let sc = clamp(sector_count, 8u, 32u);
  let start_bit = min(u32(floor(a * f32(sc))), sc - 1u);
  let end_bit = min(u32(ceil(b * f32(sc))), sc);
  if (end_bit <= start_bit) { return 0u; }
  let count = end_bit - start_bit;
  let width_mask = select((1u << count) - 1u, 0xffffffffu, count >= 32u);
  let clamp_mask = select((1u << sc) - 1u, 0xffffffffu, sc >= 32u);
  return (width_mask << start_bit) & clamp_mask;
}

fn gtvbao_multi_bounce(vis: f32) -> f32 {
  let a = 2.0404 * 0.5 - 0.3324;
  let b = -4.7951 * 0.5 + 0.6417;
  let c = 2.7552 * 0.5 + 0.6903;
  return max(vis, ((vis * a + b) * vis + c) * vis);
}

@fragment
fn fs_gtvbao(@builtin(position) frag_coord: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(frag_coord.xy);
  let size = vec2<f32>(textureDimensions(u_linear_depth_tex, 0));
  let texel = vec2<f32>(1.0) / max(size, vec2<f32>(1.0));
  let ortho = u_params.flags.x > 0.5;
  let depth = gtvbao_depth(pixel);
  let radius = u_params.params_a.x;
  let intensity = u_params.params_a.y;
  let thickness = u_params.params_a.z;
  let falloff = max(u_params.params_a.w, 0.05);

  if (depth >= 1e30 || (!ortho && depth <= 0.0) || radius <= 0.0 || intensity <= 0.0) {
    return vec4<f32>(1.0, 0.0, 0.0, 1.0);
  }

  let uv = (vec2<f32>(pixel) + vec2<f32>(0.5)) * texel;
  let center = gtvbao_view_pos(uv, depth, ortho);
  let normal = gtvbao_reconstruct_normal(pixel, texel, center, depth, ortho);
  let view_dir = select(normalize(-center), vec3<f32>(0.0, 0.0, 1.0), ortho);

  let proj_radius = radius * abs(u_params.proj_matrix[1][1]) * size.y * 0.5;
  let radius_px = min(proj_radius / select(max(depth, 1e-4), 1.0, ortho), 96.0);

  let dir_count = clamp(i32(u_params.params_b.y + 0.5), 2, 8);
  let step_count = clamp(i32(u_params.params_b.z + 0.5), 2, 8);
  let sectors = u32(clamp(i32(u_params.params_b.x + 0.5), 8, 32));
  let frame = i32(u_params.params_b.w);
  let rot_noise = gtvbao_hash(pixel, frame);
  let step_jitter = gtvbao_hash(pixel + vec2<i32>(17, 31), frame);

  var occ_accum = 0.0;
  var weight_accum = 0.0;

  for (var d: i32 = 0; d < 8; d = d + 1) {
    if (d >= dir_count) { break; }
    let phi = GTVBAO_PI * (f32(d) + rot_noise) / f32(dir_count);
    let omega = vec2<f32>(cos(phi), sin(phi));
    let dir_vec = vec3<f32>(omega, 0.0);
    let ortho_dir = normalize(dir_vec - view_dir * dot(dir_vec, view_dir));
    let slice_normal = normalize(cross(ortho_dir, view_dir));
    let proj_normal = normal - slice_normal * dot(normal, slice_normal);
    let proj_len = max(length(proj_normal), 1e-5);
    let cos_n = clamp(dot(proj_normal / proj_len, view_dir), -1.0, 1.0);
    let n_angle = sign(dot(proj_normal, ortho_dir)) * acos(cos_n);

    var bitmask: u32 = 0u;
    for (var side_idx: i32 = 0; side_idx < 2; side_idx = side_idx + 1) {
      let side_sign = select(-1.0, 1.0, side_idx == 1);
      for (var s: i32 = 0; s < 8; s = s + 1) {
        if (s >= step_count) { break; }
        let progress = pow((f32(s) + 0.35 + 0.65 * step_jitter) / f32(step_count), 1.35);
        let sample_uv = uv + omega * (side_sign * radius_px * progress) * texel;
        if (any(sample_uv < vec2<f32>(0.0)) || any(sample_uv >= vec2<f32>(1.0))) { continue; }
        let sp = vec2<i32>(sample_uv * size);
        let sd = gtvbao_depth(sp);
        if (sd >= 1e30 || (!ortho && sd <= 0.0)) { continue; }
        let sample_pos = gtvbao_view_pos((vec2<f32>(sp) + vec2<f32>(0.5)) * texel, sd, ortho);
        let front_vec = sample_pos - center;
        let dist = length(front_vec);
        if (dist < 1e-5 || dist >= radius) { continue; }

        let slab_thick = thickness * (1.0 + 0.25 * depth * 0.05);
        let back_vec = front_vec - view_dir * slab_thick;
        let front_elev = atan2(dot(front_vec, view_dir), max(abs(dot(front_vec, ortho_dir)), 1e-5));
        let back_elev = atan2(dot(back_vec, view_dir), max(abs(dot(back_vec, ortho_dir)), 1e-5));
        let h_front = GTVBAO_HALF_PI - front_elev;
        let h_back = GTVBAO_HALF_PI - back_elev;
        let a0 = clamp(side_sign * h_front - n_angle, -GTVBAO_HALF_PI, GTVBAO_HALF_PI);
        let a1 = clamp(side_sign * h_back - n_angle, -GTVBAO_HALF_PI, GTVBAO_HALF_PI);

        let atten = pow(clamp(1.0 - dist / radius, 0.0, 1.0), falloff);
        let mid = 0.5 * (a0 + a1);
        let half_span = 0.5 * abs(a1 - a0) * atten;
        let lo = (mid - half_span + GTVBAO_HALF_PI) / GTVBAO_PI;
        let hi = (mid + half_span + GTVBAO_HALF_PI) / GTVBAO_PI;
        bitmask = bitmask | gtvbao_sector_mask(lo, hi, sectors);
      }
    }

    let slice_occ = f32(countOneBits(bitmask)) / f32(sectors);
    occ_accum = occ_accum + slice_occ * proj_len;
    weight_accum = weight_accum + proj_len;
  }

  let occluded = clamp(occ_accum / max(weight_accum, 1e-4), 0.0, 1.0);
  let k = clamp(intensity, 0.0, 3.0);
  var visibility = select(pow(max(1.0 - occluded, 0.0), k), 1.0 - k * occluded, k <= 1.0);
  if (u_params.flags.y > 0.5) {
    visibility = gtvbao_multi_bounce(visibility);
  }
  return vec4<f32>(clamp(visibility, 0.0, 1.0), 0.0, 0.0, 1.0);
}
`;

/* ========================================================================== */
/* Depth-Aware Bilateral Spatial Denoise Shaders (Dual GLSL ES 3.00 + WGSL)   */
/* ========================================================================== */

export const GTVBAO_DENOISE_GLSL = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D u_ao;
uniform highp sampler2D u_linearDepth;
uniform vec2 u_dir;        // (1/w, 0) for H-pass, (0, 1/h) for V-pass
uniform float u_depthSigma; // relative depth threshold (default 0.045)
out vec4 o_color;

const float GTVBAO_GAUSS[5] = float[5](0.06136, 0.24477, 0.38774, 0.24477, 0.06136);

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 sz = textureSize(u_ao, 0);
  ivec2 last = max(sz - ivec2(1), ivec2(0));
  float centerAo = texelFetch(u_ao, clamp(p, ivec2(0), last), 0).r;
  float centerZ = texelFetch(u_linearDepth, clamp(p, ivec2(0), last), 0).r;
  if (centerZ >= 1e30) {
    o_color = vec4(1.0, 0.0, 0.0, 1.0);
    return;
  }

  float denom = max(u_depthSigma * max(centerZ, 0.1), 1e-4);
  float sum = centerAo * GTVBAO_GAUSS[2];
  float total = GTVBAO_GAUSS[2];
  ivec2 stepAxis = ivec2(round(u_dir * vec2(sz)));

  for (int i = -2; i <= 2; ++i) {
    if (i == 0) continue;
    ivec2 s = clamp(p + stepAxis * i, ivec2(0), last);
    float z = texelFetch(u_linearDepth, s, 0).r;
    float w = GTVBAO_GAUSS[i + 2] * exp(-abs(z - centerZ) / denom);
    sum += texelFetch(u_ao, s, 0).r * w;
    total += w;
  }
  o_color = vec4(sum / max(total, 1e-5), 0.0, 0.0, 1.0);
}
`;

export const GTVBAO_DENOISE_WGSL = /* wgsl */ `
struct GtvbaoDenoiseParams {
  dir: vec2<f32>,
  depth_sigma: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> u_denoise: GtvbaoDenoiseParams;
@group(0) @binding(1) var u_ao_tex: texture_2d<f32>;
@group(0) @binding(2) var u_linear_depth_tex: texture_2d<f32>;

@fragment
fn fs_gtvbao_denoise(@builtin(position) frag_coord: vec4<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(frag_coord.xy);
  let sz = vec2<i32>(textureDimensions(u_ao_tex, 0));
  let last = max(sz - vec2<i32>(1), vec2<i32>(0));
  let center_ao = textureLoad(u_ao_tex, clamp(p, vec2<i32>(0), last), 0).r;
  let center_z = textureLoad(u_linear_depth_tex, clamp(p, vec2<i32>(0), last), 0).r;
  if (center_z >= 1e30) {
    return vec4<f32>(1.0, 0.0, 0.0, 1.0);
  }

  var gauss = array<f32, 5>(0.06136, 0.24477, 0.38774, 0.24477, 0.06136);
  let denom = max(u_denoise.depth_sigma * max(center_z, 0.1), 1e-4);
  var sum = center_ao * gauss[2];
  var total = gauss[2];
  let step_axis = vec2<i32>(round(u_denoise.dir * vec2<f32>(sz)));

  for (var i: i32 = -2; i <= 2; i = i + 1) {
    if (i == 0) { continue; }
    let s = clamp(p + step_axis * i, vec2<i32>(0), last);
    let z = textureLoad(u_linear_depth_tex, s, 0).r;
    let w = gauss[i + 2] * exp(-abs(z - center_z) / denom);
    sum = sum + textureLoad(u_ao_tex, s, 0).r * w;
    total = total + w;
  }
  return vec4<f32>(sum / max(total, 1e-5), 0.0, 0.0, 1.0);
}
`;

/* ========================================================================== */
/* Custom-Pass Ready GT-VBAO Composite (for `effects.shaderPass` integration) */
/* ========================================================================== */

export const GTVBAO_CUSTOM_PASS_GLSL = /* glsl */ `
uniform vec4 u_gtvbaoParamsA; // radius, intensity, thickness, falloff
uniform vec4 u_gtvbaoParamsB; // bitmaskSectors, directions, steps, frameIndex
uniform vec4 u_gtvbaoFlags;   // ortho, multiBounce, denoiseDepthSigma, aspect
uniform mat4 u_gtvbaoProj;
uniform mat4 u_gtvbaoInvProj;

const float GTVBAO_CP_PI = 3.141592653589793;
const float GTVBAO_CP_HALF_PI = 1.5707963267948966;

float gtvbaoCpDepth(ivec2 p) {
  ivec2 last = max(textureSize(u_depthLinear, 0) - ivec2(1), ivec2(0));
  return texelFetch(u_depthLinear, clamp(p, ivec2(0), last), 0).r;
}

vec3 gtvbaoCpViewPos(vec2 uv, float depth, bool ortho) {
  vec4 h = u_gtvbaoInvProj * vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  if (ortho) return vec3(h.xy / max(abs(h.w), 1e-6), -depth);
  return vec3(h.xy * (depth / max(-h.z, 1e-6)), -depth);
}

uint gtvbaoCpSectorMask(float minNorm, float maxNorm, uint sectorCount) {
  float a = clamp(minNorm, 0.0, 1.0);
  float b = clamp(maxNorm, 0.0, 1.0);
  if (b <= a) return 0u;
  uint sc = clamp(sectorCount, 8u, 32u);
  uint startBit = min(uint(floor(a * float(sc))), sc - 1u);
  uint endBit = min(uint(ceil(b * float(sc))), sc);
  if (endBit <= startBit) return 0u;
  uint count = endBit - startBit;
  uint widthMask = count >= 32u ? 0xffffffffu : ((1u << count) - 1u);
  uint clampMask = sc >= 32u ? 0xffffffffu : ((1u << sc) - 1u);
  return (widthMask << startBit) & clampMask;
}

uint gtvbaoCpBitCount(uint x) {
  x = x - ((x >> 1u) & 0x55555555u);
  x = (x & 0x33333333u) + ((x >> 2u) & 0x33333333u);
  return (((x + (x >> 4u)) & 0x0f0f0f0fu) * 0x01010101u) >> 24u;
}

void main() {
  vec4 src = texture(u_color, v_uv);
  ivec2 sz = textureSize(u_depthLinear, 0);
  vec2 size = max(vec2(sz), vec2(1.0));
  vec2 texel = 1.0 / size;
  ivec2 pixel = ivec2(v_uv * size);
  bool ortho = u_gtvbaoFlags.x > 0.5;
  float depth = gtvbaoCpDepth(pixel);
  float radius = u_gtvbaoParamsA.x;
  float intensity = u_gtvbaoParamsA.y;
  float thickness = u_gtvbaoParamsA.z;
  float falloff = max(u_gtvbaoParamsA.w, 0.05);

  if (depth <= 0.0001 || depth >= 1e30 || radius <= 0.0 || intensity <= 0.0) {
    outColor = src;
    return;
  }

  vec3 center = gtvbaoCpViewPos(v_uv, depth, ortho);
  float l = gtvbaoCpDepth(pixel + ivec2(-1, 0));
  float r = gtvbaoCpDepth(pixel + ivec2( 1, 0));
  float b = gtvbaoCpDepth(pixel + ivec2(0, -1));
  float t = gtvbaoCpDepth(pixel + ivec2(0,  1));
  vec3 dx = abs(l - depth) < abs(r - depth)
    ? (center - gtvbaoCpViewPos(v_uv - vec2(texel.x, 0.0), l < 1e30 ? l : depth, ortho))
    : (gtvbaoCpViewPos(v_uv + vec2(texel.x, 0.0), r < 1e30 ? r : depth, ortho) - center);
  vec3 dy = abs(b - depth) < abs(t - depth)
    ? (center - gtvbaoCpViewPos(v_uv - vec2(0.0, texel.y), b < 1e30 ? b : depth, ortho))
    : (gtvbaoCpViewPos(v_uv + vec2(0.0, texel.y), t < 1e30 ? t : depth, ortho) - center);
  vec3 normal = normalize(length(cross(dx, dy)) > 1e-10 ? cross(dx, dy) : vec3(0.0, 0.0, 1.0));
  vec3 viewDir = ortho ? vec3(0.0, 0.0, 1.0) : normalize(-center);
  if (dot(normal, viewDir) < 0.0) normal = -normal;

  float projScale = max(abs(u_gtvbaoProj[1][1]), 1.0);
  float radiusPx = min((radius * projScale * size.y * 0.5) / (ortho ? 1.0 : max(depth, 1e-4)), 64.0);
  int dirCount = clamp(int(u_gtvbaoParamsB.y + 0.5), 2, 8);
  int stepCount = clamp(int(u_gtvbaoParamsB.z + 0.5), 2, 8);
  uint sectors = uint(clamp(int(u_gtvbaoParamsB.x + 0.5), 8, 32));
  uint h = uint(pixel.x) * 1664525u ^ uint(pixel.y) * 2654435761u ^ uint(int(u_gtvbaoParamsB.w)) * 2246822519u;
  h ^= h >> 15u; h *= 3266489917u; h ^= h >> 16u;
  float rot = float(h & 0x00ffffffu) / 16777216.0;

  float occAccum = 0.0;
  float wAccum = 0.0;
  for (int d = 0; d < 8; ++d) {
    if (d >= dirCount) break;
    float phi = GTVBAO_CP_PI * (float(d) + rot) / float(dirCount);
    vec2 omega = vec2(cos(phi), sin(phi));
    vec3 dirVec = vec3(omega, 0.0);
    vec3 orthoDir = normalize(dirVec - viewDir * dot(dirVec, viewDir));
    vec3 sliceN = normalize(cross(orthoDir, viewDir));
    vec3 projN = normal - sliceN * dot(normal, sliceN);
    float projLen = max(length(projN), 1e-5);
    float nAngle = sign(dot(projN, orthoDir)) * acos(clamp(dot(projN / projLen, viewDir), -1.0, 1.0));
    uint bitmask = 0u;
    for (int side = -1; side <= 1; side += 2) {
      float sideSign = float(side);
      for (int s = 0; s < 8; ++s) {
        if (s >= stepCount) break;
        float progress = pow((float(s) + 0.5) / float(stepCount), 1.35);
        vec2 suv = v_uv + omega * (sideSign * radiusPx * progress) * texel;
        if (any(lessThan(suv, vec2(0.0))) || any(greaterThanEqual(suv, vec2(1.0)))) continue;
        float sd = gtvbaoCpDepth(ivec2(suv * size));
        if (sd <= 0.0001 || sd >= 1e30) continue;
        vec3 frontVec = gtvbaoCpViewPos(suv, sd, ortho) - center;
        float dist = length(frontVec);
        if (dist < 1e-5 || dist >= radius) continue;
        vec3 backVec = frontVec - viewDir * thickness;
        float hf = GTVBAO_CP_HALF_PI - atan(dot(frontVec, viewDir), max(abs(dot(frontVec, orthoDir)), 1e-5));
        float hb = GTVBAO_CP_HALF_PI - atan(dot(backVec, viewDir), max(abs(dot(backVec, orthoDir)), 1e-5));
        float a0 = clamp(sideSign * hf - nAngle, -GTVBAO_CP_HALF_PI, GTVBAO_CP_HALF_PI);
        float a1 = clamp(sideSign * hb - nAngle, -GTVBAO_CP_HALF_PI, GTVBAO_CP_HALF_PI);
        float atten = pow(clamp(1.0 - dist / radius, 0.0, 1.0), falloff);
        float mid = 0.5 * (a0 + a1);
        float halfSpan = 0.5 * abs(a1 - a0) * atten;
        bitmask |= gtvbaoCpSectorMask((mid - halfSpan + GTVBAO_CP_HALF_PI) / GTVBAO_CP_PI, (mid + halfSpan + GTVBAO_CP_HALF_PI) / GTVBAO_CP_PI, sectors);
      }
    }
    occAccum += (float(gtvbaoCpBitCount(bitmask)) / float(sectors)) * projLen;
    wAccum += projLen;
  }
  float occ = clamp(occAccum / max(wAccum, 1e-4), 0.0, 1.0);
  float k = clamp(intensity, 0.0, 3.0);
  float vis = k <= 1.0 ? 1.0 - k * occ : pow(max(1.0 - occ, 0.0), k);
  if (u_gtvbaoFlags.y > 0.5) {
    vis = max(vis, ((vis * 0.6878 - 1.75585) * vis + 2.0679) * vis);
  }
  outColor = vec4(src.rgb * clamp(vis, 0.0, 1.0), src.a);
}
`;

export const GTVBAO_CUSTOM_PASS_WGSL = /* wgsl */ `
struct GtvbaoCustomPassUniforms {
  values: array<vec4<f32>, 12>, // [0]=texel/time, [1]=paramsA, [2]=paramsB, [3]=flags, [4..7]=proj, [8..11]=invProj
};
@group(0) @binding(0) var<uniform> u_pass: GtvbaoCustomPassUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

const GTVBAO_CP_PI: f32 = 3.141592653589793;
const GTVBAO_CP_HALF_PI: f32 = 1.5707963267948966;

fn gtvbao_cp_depth(p: vec2<i32>) -> f32 {
  let last = max(vec2<i32>(textureDimensions(u_depthLinear, 0)) - vec2<i32>(1), vec2<i32>(0));
  return textureLoad(u_depthLinear, clamp(p, vec2<i32>(0), last), 0).r;
}

fn gtvbao_cp_view_pos(uv: vec2<f32>, depth: f32, ortho: bool) -> vec3<f32> {
  let inv_proj = mat4x4<f32>(u_pass.values[8], u_pass.values[9], u_pass.values[10], u_pass.values[11]);
  let ndc = vec2<f32>(uv.x, 1.0 - uv.y) * 2.0 - vec2<f32>(1.0);
  let h = inv_proj * vec4<f32>(ndc, 0.0, 1.0);
  if (ortho) { return vec3<f32>(h.xy / max(abs(h.w), 1e-6), -depth); }
  return vec3<f32>(h.xy * (depth / max(-h.z, 1e-6)), -depth);
}

fn gtvbao_cp_sector_mask(min_norm: f32, max_norm: f32, sector_count: u32) -> u32 {
  let a = clamp(min_norm, 0.0, 1.0);
  let b = clamp(max_norm, 0.0, 1.0);
  if (b <= a) { return 0u; }
  let sc = clamp(sector_count, 8u, 32u);
  let start_bit = min(u32(floor(a * f32(sc))), sc - 1u);
  let end_bit = min(u32(ceil(b * f32(sc))), sc);
  if (end_bit <= start_bit) { return 0u; }
  let count = end_bit - start_bit;
  let width_mask = select((1u << count) - 1u, 0xffffffffu, count >= 32u);
  let clamp_mask = select((1u << sc) - 1u, 0xffffffffu, sc >= 32u);
  return (width_mask << start_bit) & clamp_mask;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let size = max(vec2<f32>(textureDimensions(u_depthLinear, 0)), vec2<f32>(1.0));
  let texel = vec2<f32>(1.0) / size;
  let pixel = vec2<i32>(uv * size);
  let params_a = u_pass.values[1];
  let params_b = u_pass.values[2];
  let flags = u_pass.values[3];
  let ortho = flags.x > 0.5;
  let depth = gtvbao_cp_depth(pixel);
  let radius = params_a.x;
  let intensity = params_a.y;
  let thickness = params_a.z;
  let falloff = max(params_a.w, 0.05);

  if (depth <= 0.0001 || depth >= 1e30 || radius <= 0.0 || intensity <= 0.0) {
    return src;
  }

  let center = gtvbao_cp_view_pos(uv, depth, ortho);
  let l = gtvbao_cp_depth(pixel + vec2<i32>(-1, 0));
  let r = gtvbao_cp_depth(pixel + vec2<i32>( 1, 0));
  let b = gtvbao_cp_depth(pixel + vec2<i32>(0, -1));
  let t = gtvbao_cp_depth(pixel + vec2<i32>(0,  1));
  let dx = select(
    gtvbao_cp_view_pos(uv + vec2<f32>(texel.x, 0.0), select(depth, r, r < 1e30), ortho) - center,
    center - gtvbao_cp_view_pos(uv - vec2<f32>(texel.x, 0.0), select(depth, l, l < 1e30), ortho),
    abs(l - depth) < abs(r - depth)
  );
  let dy = select(
    gtvbao_cp_view_pos(uv + vec2<f32>(0.0, texel.y), select(depth, t, t < 1e30), ortho) - center,
    center - gtvbao_cp_view_pos(uv - vec2<f32>(0.0, texel.y), select(depth, b, b < 1e30), ortho),
    abs(b - depth) < abs(t - depth)
  );
  let raw_n = cross(dx, dy);
  var normal = normalize(select(vec3<f32>(0.0, 0.0, 1.0), raw_n, length(raw_n) > 1e-10));
  let view_dir = select(normalize(-center), vec3<f32>(0.0, 0.0, 1.0), ortho);
  if (dot(normal, view_dir) < 0.0) { normal = -normal; }

  let proj_scale = max(abs(u_pass.values[5].y), 1.0);
  let radius_px = min((radius * proj_scale * size.y * 0.5) / select(max(depth, 1e-4), 1.0, ortho), 64.0);
  let dir_count = clamp(i32(params_b.y + 0.5), 2, 8);
  let step_count = clamp(i32(params_b.z + 0.5), 2, 8);
  let sectors = u32(clamp(i32(params_b.x + 0.5), 8, 32));
  var h = (u32(pixel.x) * 1664525u) ^ (u32(pixel.y) * 2654435761u) ^ (u32(i32(params_b.w)) * 2246822519u);
  h = h ^ (h >> 15u); h = h * 3266489917u; h = h ^ (h >> 16u);
  let rot = f32(h & 0x00ffffffu) / 16777216.0;

  var occ_accum = 0.0;
  var w_accum = 0.0;
  for (var d: i32 = 0; d < 8; d = d + 1) {
    if (d >= dir_count) { break; }
    let phi = GTVBAO_CP_PI * (f32(d) + rot) / f32(dir_count);
    let omega = vec2<f32>(cos(phi), sin(phi));
    let dir_vec = vec3<f32>(omega, 0.0);
    let ortho_dir = normalize(dir_vec - view_dir * dot(dir_vec, view_dir));
    let slice_n = normalize(cross(ortho_dir, view_dir));
    let proj_n = normal - slice_n * dot(normal, slice_n);
    let proj_len = max(length(proj_n), 1e-5);
    let n_angle = sign(dot(proj_n, ortho_dir)) * acos(clamp(dot(proj_n / proj_len, view_dir), -1.0, 1.0));
    var bitmask: u32 = 0u;
    for (var side_idx: i32 = 0; side_idx < 2; side_idx = side_idx + 1) {
      let side_sign = select(-1.0, 1.0, side_idx == 1);
      for (var s: i32 = 0; s < 8; s = s + 1) {
        if (s >= step_count) { break; }
        let progress = pow((f32(s) + 0.5) / f32(step_count), 1.35);
        let suv = uv + omega * (side_sign * radius_px * progress) * texel;
        if (any(suv < vec2<f32>(0.0)) || any(suv >= vec2<f32>(1.0))) { continue; }
        let sd = gtvbao_cp_depth(vec2<i32>(suv * size));
        if (sd <= 0.0001 || sd >= 1e30) { continue; }
        let front_vec = gtvbao_cp_view_pos(suv, sd, ortho) - center;
        let dist = length(front_vec);
        if (dist < 1e-5 || dist >= radius) { continue; }
        let back_vec = front_vec - view_dir * thickness;
        let hf = GTVBAO_CP_HALF_PI - atan2(dot(front_vec, view_dir), max(abs(dot(front_vec, ortho_dir)), 1e-5));
        let hb = GTVBAO_CP_HALF_PI - atan2(dot(back_vec, view_dir), max(abs(dot(back_vec, ortho_dir)), 1e-5));
        let a0 = clamp(side_sign * hf - n_angle, -GTVBAO_CP_HALF_PI, GTVBAO_CP_HALF_PI);
        let a1 = clamp(side_sign * hb - n_angle, -GTVBAO_CP_HALF_PI, GTVBAO_CP_HALF_PI);
        let atten = pow(clamp(1.0 - dist / radius, 0.0, 1.0), falloff);
        let mid = 0.5 * (a0 + a1);
        let half_span = 0.5 * abs(a1 - a0) * atten;
        bitmask = bitmask | gtvbao_cp_sector_mask((mid - half_span + GTVBAO_CP_HALF_PI) / GTVBAO_CP_PI, (mid + half_span + GTVBAO_CP_HALF_PI) / GTVBAO_CP_PI, sectors);
      }
    }
    occ_accum = occ_accum + (f32(countOneBits(bitmask)) / f32(sectors)) * proj_len;
    w_accum = w_accum + proj_len;
  }

  let occ = clamp(occ_accum / max(w_accum, 1e-4), 0.0, 1.0);
  let k = clamp(intensity, 0.0, 3.0);
  var vis = select(pow(max(1.0 - occ, 0.0), k), 1.0 - k * occ, k <= 1.0);
  if (flags.y > 0.5) {
    vis = max(vis, ((vis * 0.6878 - 1.75585) * vis + 2.0679) * vis);
  }
  return vec4<f32>(src.rgb * clamp(vis, 0.0, 1.0), src.a);
}
`;

export const GTVBAO_SHADER_SOURCES = Object.freeze({
  ao: Object.freeze({ glsl: GTVBAO_GLSL, wgsl: GTVBAO_WGSL }),
  denoise: Object.freeze({ glsl: GTVBAO_DENOISE_GLSL, wgsl: GTVBAO_DENOISE_WGSL }),
  customPass: Object.freeze({ glsl: GTVBAO_CUSTOM_PASS_GLSL, wgsl: GTVBAO_CUSTOM_PASS_WGSL })
});
