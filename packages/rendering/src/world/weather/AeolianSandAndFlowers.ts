/**
 * Aura3D 6.4.0 — Bufferless Aeolian Sand/Snow Surfaces & 32×32 Compute-Culled Flower Meadows (WP-08).
 *
 * Dual WebGPU (WGSL compute + render) + WebGL2 (GLSL ES 3.00 instanced fallback) world systems with
 * zero top-level side effects and zero Three.js dependencies:
 *
 * 1. `AeolianSurfaceSystem`:
 *    - Bufferless procedural aeolian sand & wind-packed snow shading:
 *      - Wind-exposure directional micro-ripple normal synthesis (crisp stoss ripples vs smooth lee slipfaces).
 *      - 3-population view-dependent mineral/quartz/ice micro-facet glints.
 *      - Airborne saltation / spindrift blowing gusts advected downwind.
 *    - Dual WGSL (compute wind-exposure baker + render stages) and GLSL ES 3.00 shaders.
 *
 * 2. `FlowerMeadowField`:
 *    - Hierarchical `32×32` (`1024`) tile compute-culled 3-LOD million-instance wildflower meadow.
 *    - Deterministic seeded multi-species wildflower palette (`1..8` species), terrain `heightAt(x, z)`
 *      sampling, traveling wind gust waves, indirect draw argument packing (`LOD0/LOD1/LOD2`),
 *      WGSL tile-culling compute shader, and paired GLSL ES 3.00 instanced fallback shaders.
 */

import type { PortableShaderBinding } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

export type AeolianVec2 = readonly [number, number];
export type AeolianVec3 = readonly [number, number, number];

export type AeolianBiome = "sand" | "snow";

export const FLOWER_MEADOW_TILE_GRID = 32 as const;
export const FLOWER_MEADOW_TOTAL_TILES = 1024 as const;
export const FLOWER_MEADOW_DEFAULT_BUDGET = 1_000_000;
export const FLOWER_MEADOW_MAX_BUDGET = 1_500_000;
export const FLOWER_MEADOW_MAX_SPECIES = 8;

// ============================================================================
// Deterministic Math & Validation Helpers
// ============================================================================

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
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

function assertVec2(v: AeolianVec2, name: string): readonly [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) {
    throw new RangeError(`${name} must be a 2-tuple of finite numbers`);
  }
  return [v[0], v[1]];
}

function assertVec3(v: AeolianVec3, name: string): readonly [number, number, number] {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  ) {
    throw new RangeError(`${name} must be a 3-tuple of finite numbers`);
  }
  return [v[0], v[1], v[2]];
}

function normalize3(v: AeolianVec3, fallback: AeolianVec3): readonly [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-8) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function hash21(x: number, y: number): number {
  const px = x * 0.1031 - Math.floor(x * 0.1031);
  const py = y * 0.1031 - Math.floor(y * 0.1031);
  const pz = px;
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  const v = (px + d + py + d) * (pz + d);
  return v - Math.floor(v);
}

function hash4(a: number, b: number, c: number, seed: number): readonly [number, number, number, number] {
  const mix = (n: number): number => {
    let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d) >>> 0;
    h ^= h >>> 15;
    h = Math.imul(h, 0x846ca68b) >>> 0;
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  const base = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ seed) >>> 0;
  return [mix(base), mix(base + 1013904223), mix(base + 2246822519), mix(base + 3266489917)];
}

// ============================================================================
// 1. AeolianSurfaceSystem — Bufferless Aeolian Sand / Snow Surface
// ============================================================================

export interface AeolianSurfaceOptions {
  /** Surface biome preset (`"sand"` or `"snow"`, default `"sand"`). */
  readonly biome?: AeolianBiome;
  /** Enable 3-population stochastic mineral/quartz/ice glints (default `true`). */
  readonly glints?: boolean;
  /** Airborne saltation / spindrift blowing gust strength in `[0, 2]` (default `0.65`). */
  readonly gusts?: number;
  /** Prevailing 3D wind velocity vector in m/s (default `[6.0, 0.0, 2.2]`). */
  readonly wind?: AeolianVec3;
  /** Micro-ripple spatial frequency in rad/m (`0.5..60`, default `8.5`). */
  readonly rippleFrequency?: number;
  /** Ripple normal perturbation amplitude (`0..1`, default `0.24`). */
  readonly rippleAmplitude?: number;
  /** Overall 3-population glint luminance gain (`0..4`, default `1.2`). */
  readonly glintIntensity?: number;
  /** Deterministic pattern seed (default `0x41454f4c`). */
  readonly seed?: number;
}

export interface AeolianSurfaceSample {
  /** Windward stoss exposure in `[0, 1]` (higher on wind-facing slopes, lower on lee slipfaces). */
  readonly windExposure: number;
  /** Perturbed world-space micro-ripple normal `[nx, ny, nz]`. */
  readonly rippleNormal: readonly [number, number, number];
  /** Individual glint responses for the 3 mineral/crystal facet populations `[fine, medium, broad]`. */
  readonly glintPopulations: readonly [number, number, number];
  /** Combined weighted glint energy (`0` when `glints === false`). */
  readonly totalGlint: number;
  /** Airborne saltation / spindrift blowing dust density `[0, 1]`. */
  readonly saltationMask: number;
}

export class AeolianSurfaceSystem {
  readonly biome: AeolianBiome;
  readonly glints: boolean;
  readonly gusts: number;
  readonly wind: readonly [number, number, number];
  readonly windDirXZ: readonly [number, number];
  readonly windSpeed: number;
  readonly rippleFrequency: number;
  readonly rippleAmplitude: number;
  readonly glintIntensity: number;
  readonly seed: number;

  constructor(options: AeolianSurfaceOptions = {}) {
    const biome = options.biome ?? "sand";
    if (biome !== "sand" && biome !== "snow") {
      throw new RangeError(`AeolianSurfaceOptions.biome must be "sand" or "snow", received "${String(biome)}"`);
    }
    this.biome = biome;
    this.glints = options.glints ?? true;
    this.gusts = assertRange(options.gusts ?? 0.65, 0, 2, "AeolianSurfaceOptions.gusts");
    this.wind = assertVec3(options.wind ?? [6.0, 0.0, 2.2], "AeolianSurfaceOptions.wind");
    const wLen = Math.hypot(this.wind[0], this.wind[2]);
    this.windSpeed = wLen;
    this.windDirXZ = wLen > 1e-6 ? [this.wind[0] / wLen, this.wind[2] / wLen] : [1, 0];
    this.rippleFrequency = assertRange(options.rippleFrequency ?? 8.5, 0.5, 60, "AeolianSurfaceOptions.rippleFrequency");
    this.rippleAmplitude = assertRange(options.rippleAmplitude ?? 0.24, 0, 1, "AeolianSurfaceOptions.rippleAmplitude");
    this.glintIntensity = assertRange(options.glintIntensity ?? 1.2, 0, 4, "AeolianSurfaceOptions.glintIntensity");
    this.seed = assertFinite(options.seed ?? 0x41454f4c, "AeolianSurfaceOptions.seed") >>> 0;
  }

  /**
   * Bufferless analytical CPU twin of the aeolian GPU shader: evaluates wind-exposure stoss/leeward
   * ripple suppression, asymmetric wind-sculpted micro-ripple normal, 3-population mineral/quartz
   * glints, and airborne saltation gust intensity at any world point.
   */
  sampleSurface(
    worldPos: AeolianVec3,
    surfaceNormal: AeolianVec3,
    viewDir: AeolianVec3,
    lightDir: AeolianVec3,
    timeSeconds = 0
  ): AeolianSurfaceSample {
    const wp = assertVec3(worldPos, "AeolianSurfaceSystem.sampleSurface.worldPos");
    const N = normalize3(assertVec3(surfaceNormal, "AeolianSurfaceSystem.sampleSurface.surfaceNormal"), [0, 1, 0]);
    const V = normalize3(assertVec3(viewDir, "AeolianSurfaceSystem.sampleSurface.viewDir"), [0, 1, 0]);
    const L = normalize3(assertVec3(lightDir, "AeolianSurfaceSystem.sampleSurface.lightDir"), [0.4, 0.85, 0.35]);
    const t = assertFinite(timeSeconds, "AeolianSurfaceSystem.sampleSurface.timeSeconds");

    const [wx, wz] = this.windDirXZ;
    const crossX = -wz;
    const crossZ = wx;

    // 1. Wind-exposure stoss vs leeward slipface classification.
    // Facing into oncoming wind (-windDir) produces high exposure; leeward slopes collapse ripples into smooth slipfaces.
    const facingIntoWind = -(N[0] * wx + N[2] * wz);
    const windExposure = clamp01(0.55 + facingIntoWind * 0.95) * smoothstep(0.15, 0.72, N[1]);

    // 2. Asymmetric aeolian micro-ripples perpendicular to prevailing wind with transverse sinuosity.
    const along = wp[0] * wx + wp[2] * wz;
    const across = wp[0] * crossX + wp[2] * crossZ;
    const sinuosity = Math.sin(across * 0.85 + Math.cos(along * 0.32) * 1.4) * 1.35;
    const phase = along * this.rippleFrequency + sinuosity;
    // Asymmetric sawtooth-like dune ripple derivative (gentle stoss climb, steep leeward crest).
    const rippleSlope = (Math.cos(phase) + 0.38 * Math.cos(phase * 2.0 + 0.55)) * this.rippleAmplitude * windExposure;
    const secondarySlope = Math.sin(across * this.rippleFrequency * 0.42 + along * 1.2) * this.rippleAmplitude * 0.18 * windExposure;

    const perturbX = N[0] - (wx * rippleSlope + crossX * secondarySlope);
    const perturbY = N[1];
    const perturbZ = N[2] - (wz * rippleSlope + crossZ * secondarySlope);
    const rippleNormal = normalize3([perturbX, perturbY, perturbZ], N);

    // 3. Three distinct mineral / quartz / ice micro-facet glint populations.
    const H = normalize3([L[0] + V[0], L[1] + V[1], L[2] + V[2]], [0, 1, 0]);
    const evalGlintPop = (cellScale: number, densityThresh: number, specPower: number, salt: number): number => {
      if (!this.glints || this.glintIntensity <= 0) return 0;
      const cx = Math.floor(wp[0] * cellScale + V[0] * 0.45 + salt);
      const cz = Math.floor(wp[2] * cellScale + V[2] * 0.45 - salt * 0.7);
      const gate = hash21(cx + 17.3 + salt, cz + 31.7 - salt);
      if (gate < densityThresh) return 0;
      const fx = hash21(cx * 1.31 + salt, cz * 0.97) - 0.5;
      const fy = 0.62 + 0.38 * hash21(cx * 0.73, cz * 1.47 + salt);
      const fz = hash21(cx * 1.13 - salt, cz * 0.83) - 0.5;
      const facet = normalize3([fx, fy, fz], [0, 1, 0]);
      const ndh = Math.max(0, facet[0] * H[0] + facet[1] * H[1] + facet[2] * H[2]);
      return Math.pow(ndh, specPower);
    };

    const isSnow = this.biome === "snow";
    const pop1 = evalGlintPop(isSnow ? 64 : 56, 0.74, isSnow ? 128 : 96, 1.3);   // Fine micro-quartz / diamond dust
    const pop2 = evalGlintPop(isSnow ? 30 : 26, 0.80, isSnow ? 68 : 54, 11.7);   // Mid feldspar / crystal plates
    const pop3 = evalGlintPop(isSnow ? 14 : 12, 0.86, isSnow ? 36 : 28, 29.1);   // Rare broad mica / frost glints
    const totalGlint = this.glints
      ? (pop1 * 1.15 + pop2 * 0.85 + pop3 * 0.65) * this.glintIntensity
      : 0;

    // 4. Airborne saltation / spindrift blowing gusts traveling downwind.
    const gustAdvect = along * 0.14 - t * (1.2 + this.windSpeed * 0.35);
    const streakWave =
      0.5 +
      0.32 * Math.sin(gustAdvect * 2.4 + Math.sin(across * 0.55) * 1.6) +
      0.18 * Math.cos(gustAdvect * 5.3 - across * 1.15);
    const saltationMask = clamp01(smoothstep(0.32, 0.88, streakWave) * this.gusts * (0.35 + 0.65 * windExposure));

    return {
      windExposure,
      rippleNormal,
      glintPopulations: [pop1, pop2, pop3],
      totalGlint,
      saltationMask
    };
  }

  getShaderSpec(options: AeolianShaderOptions = {}): AeolianSurfaceShaderSpec {
    return createAeolianSurfaceShaderSpec({ ...options, system: this });
  }
}

// --- Dual Aeolian Sand/Snow Shaders (WGSL Compute + Render + GLSL ES 3.00) ---

export const AEOLIAN_WIND_EXPOSURE_COMPUTE_WGSL = /* wgsl */ `
struct AeolianWindBakeParams {
  // [gridSize, worldExtent, windDirX, windDirZ]
  cfg: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u_aeoCfg: AeolianWindBakeParams;
@group(0) @binding(1) var u_terrainHeight: texture_2d<f32>;
@group(0) @binding(2) var u_windExposureOut: texture_storage_2d<rgba8unorm, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let size = i32(u_aeoCfg.cfg.x + 0.5);
  let x = i32(gid.x);
  let y = i32(gid.y);
  if (x >= size || y >= size) {
    return;
  }

  let cellMeters = max(u_aeoCfg.cfg.y / f32(size), 0.05);
  let xL = max(x - 1, 0);
  let xR = min(x + 1, size - 1);
  let yD = max(y - 1, 0);
  let yU = min(y + 1, size - 1);

  let hL = textureLoad(u_terrainHeight, vec2<i32>(xL, y), 0).r;
  let hR = textureLoad(u_terrainHeight, vec2<i32>(xR, y), 0).r;
  let hD = textureLoad(u_terrainHeight, vec2<i32>(x, yD), 0).r;
  let hU = textureLoad(u_terrainHeight, vec2<i32>(x, yU), 0).r;

  let n = normalize(vec3<f32>(-(hR - hL) / (2.0 * cellMeters), 1.0, -(hU - hD) / (2.0 * cellMeters)));
  let windDir = normalize(u_aeoCfg.cfg.zw + vec2<f32>(1e-5, 0.0));
  let exposure = clamp(0.55 - dot(n.xz, windDir) * 0.95, 0.0, 1.0) * smoothstep(0.15, 0.72, n.y);
  textureStore(u_windExposureOut, vec2<i32>(x, y), vec4<f32>(n.x * 0.5 + 0.5, n.z * 0.5 + 0.5, exposure, 1.0));
}
`;

export const AEOLIAN_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_aeolianParams", kind: "vec4" }, // [biome (0=sand,1=snow), glintsEnabled, gusts, glintIntensity]
  { name: "u_aeolianWind", kind: "vec4" },   // [windDirX, windDirZ, windSpeed, timeSeconds]
  { name: "u_aeolianRipple", kind: "vec4" }, // [rippleFreq, rippleAmp, seedNorm, 0]
  { name: "u_sunDir", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" }
];

const AEOLIAN_VERTEX_BODY_GLSL = /* glsl */ `
out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
void main() {
  v_uv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  v_worldPos = wp.xyz;
  v_normal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}
`;

export const AEOLIAN_SURFACE_VERTEX_GLSL = AEOLIAN_VERTEX_BODY_GLSL;

export const AEOLIAN_SURFACE_STANDALONE_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 modelViewProjectionMatrix;
uniform mat3 normalMatrix;
${AEOLIAN_VERTEX_BODY_GLSL}`;

const AEOLIAN_FRAGMENT_BODY_GLSL = /* glsl */ `
in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
out vec4 outColor;

float aeoHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float aeoGlintPop(vec2 xz, vec2 viewXZ, vec3 H, float cellScale, float thresh, float specPow, float salt) {
  vec2 cell = floor(xz * cellScale + viewXZ * 0.45 + vec2(salt, -salt * 0.7));
  float gate = aeoHash21(cell + vec2(17.3 + salt, 31.7 - salt));
  if (gate < thresh) return 0.0;
  vec3 facet = normalize(vec3(
    aeoHash21(cell * 1.31 + salt) - 0.5,
    0.62 + 0.38 * aeoHash21(cell * 0.73 + vec2(0.0, salt)),
    aeoHash21(cell * 1.13 - salt) - 0.5
  ));
  return pow(max(dot(facet, H), 0.0), specPow);
}

void main() {
  float isSnow = step(0.5, u_aeolianParams.x);
  float glintsOn = step(0.5, u_aeolianParams.y);
  float gusts = max(u_aeolianParams.z, 0.0);
  float glintGain = max(u_aeolianParams.w, 0.0);

  vec2 wDir = normalize(u_aeolianWind.xy + vec2(1e-5, 0.0));
  vec2 wCross = vec2(-wDir.y, wDir.x);
  float windSpeed = max(u_aeolianWind.z, 0.0);
  float timeSec = u_aeolianWind.w;
  float freq = max(u_aeolianRipple.x, 0.5);
  float amp = clamp(u_aeolianRipple.y, 0.0, 1.0);

  vec3 baseN = normalize(v_normal);
  float windExposure = clamp(0.55 - dot(baseN.xz, wDir) * 0.95, 0.0, 1.0) * smoothstep(0.15, 0.72, baseN.y);

  // Bufferless asymmetric wind-sculpted ripples (stoss ripples vs smooth leeward avalanche slipfaces).
  float along = dot(v_worldPos.xz, wDir);
  float across = dot(v_worldPos.xz, wCross);
  float sinuosity = sin(across * 0.85 + cos(along * 0.32) * 1.4) * 1.35;
  float phase = along * freq + sinuosity;
  float rippleSlope = (cos(phase) + 0.38 * cos(phase * 2.0 + 0.55)) * amp * windExposure;
  float crossSlope = sin(across * freq * 0.42 + along * 1.2) * amp * 0.18 * windExposure;

  vec2 totalSlope = wDir * rippleSlope + wCross * crossSlope;
  vec3 N = normalize(baseN + vec3(-totalSlope.x, 0.0, -totalSlope.y));

  vec3 V = normalize(cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDir);
  vec3 H = normalize(L + V);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 0.001);

  // Oren-Nayar inspired rough diffuse shading + biome sand/snow palette.
  vec3 sandCol = mix(vec3(0.76, 0.58, 0.36), vec3(0.89, 0.75, 0.51), windExposure);
  vec3 snowCol = mix(vec3(0.78, 0.86, 0.96), vec3(0.95, 0.97, 1.00), windExposure);
  vec3 albedo = mix(sandCol, snowCol, isSnow);

  // 3-population stochastic mineral / quartz / snow-crystal glints.
  float glint = 0.0;
  if (glintsOn > 0.5) {
    float p1 = aeoGlintPop(v_worldPos.xz, V.xz, H, mix(56.0, 64.0, isSnow), 0.74, mix(96.0, 128.0, isSnow), 1.3);
    float p2 = aeoGlintPop(v_worldPos.xz, V.xz, H, mix(26.0, 30.0, isSnow), 0.80, mix(54.0, 68.0, isSnow), 11.7);
    float p3 = aeoGlintPop(v_worldPos.xz, V.xz, H, mix(12.0, 14.0, isSnow), 0.86, mix(28.0, 36.0, isSnow), 29.1);
    glint = (p1 * 1.15 + p2 * 0.85 + p3 * 0.65) * glintGain * (0.35 + 0.65 * ndl);
  }

  // Airborne saltation / spindrift wind gust streaks skimming dune crests.
  float gustAdvect = along * 0.14 - timeSec * (1.2 + windSpeed * 0.35);
  float gustWave = 0.5 + 0.32 * sin(gustAdvect * 2.4 + sin(across * 0.55) * 1.6) + 0.18 * cos(gustAdvect * 5.3 - across * 1.15);
  float saltation = clamp(smoothstep(0.32, 0.88, gustWave) * gusts * (0.35 + 0.65 * windExposure), 0.0, 1.0);
  float grazing = pow(1.0 - ndv, 2.2);

  vec3 saltationCol = mix(vec3(0.92, 0.78, 0.56), vec3(0.92, 0.96, 1.00), isSnow);
  vec3 hemi = mix(albedo * 0.38, u_skyColor * 0.58, 0.5 * N.y + 0.5);
  vec3 lit = albedo * (hemi + u_sunColor * (ndl * 0.92 + 0.08)) + u_sunColor * glint;
  lit = mix(lit, saltationCol * (0.72 + 0.35 * ndl), saltation * (0.18 + 0.42 * grazing));

  outColor = vec4(lit, 1.0);
}
`;

export const AEOLIAN_SURFACE_FRAGMENT_GLSL = AEOLIAN_FRAGMENT_BODY_GLSL;

export const AEOLIAN_SURFACE_STANDALONE_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 cameraPosition;
uniform vec4 u_aeolianParams;
uniform vec4 u_aeolianWind;
uniform vec4 u_aeolianRipple;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
${AEOLIAN_FRAGMENT_BODY_GLSL}`;

export const AEOLIAN_SURFACE_VERTEX_WGSL = /* wgsl */ `
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}

struct AeolianVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) v_worldPos: vec3<f32>,
  @location(1) v_normal: vec3<f32>,
  @location(2) v_uv: vec2<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> AeolianVarying {
  var out: AeolianVarying;
  out.v_uv = a_uv;
  out.v_worldPos = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.v_normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  let clip = aura.u_modelViewProjection * vec4<f32>(a_position, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

export const AEOLIAN_SURFACE_FRAGMENT_WGSL = /* wgsl */ `
/* @aura3d-bindings */
fn aeo_hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn aeo_glint_pop(xz: vec2<f32>, viewXZ: vec2<f32>, H: vec3<f32>, cellScale: f32, thresh: f32, specPow: f32, salt: f32) -> f32 {
  let cell = floor(xz * cellScale + viewXZ * 0.45 + vec2<f32>(salt, -salt * 0.7));
  let gate = aeo_hash21(cell + vec2<f32>(17.3 + salt, 31.7 - salt));
  if (gate < thresh) {
    return 0.0;
  }
  let facet = normalize(vec3<f32>(
    aeo_hash21(cell * 1.31 + vec2<f32>(salt)) - 0.5,
    0.62 + 0.38 * aeo_hash21(cell * 0.73 + vec2<f32>(0.0, salt)),
    aeo_hash21(cell * 1.13 - vec2<f32>(salt)) - 0.5
  ));
  return pow(max(dot(facet, H), 0.0), specPow);
}

@fragment fn fs_main(
  @location(0) v_worldPos: vec3<f32>,
  @location(1) v_normal: vec3<f32>,
  @location(2) v_uv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _uv = v_uv;
  let isSnow = step(0.5, aura.u_aeolianParams.x);
  let glintsOn = step(0.5, aura.u_aeolianParams.y);
  let gusts = max(aura.u_aeolianParams.z, 0.0);
  let glintGain = max(aura.u_aeolianParams.w, 0.0);

  let wDir = normalize(aura.u_aeolianWind.xy + vec2<f32>(1e-5, 0.0));
  let wCross = vec2<f32>(-wDir.y, wDir.x);
  let windSpeed = max(aura.u_aeolianWind.z, 0.0);
  let timeSec = aura.u_aeolianWind.w;
  let freq = max(aura.u_aeolianRipple.x, 0.5);
  let amp = clamp(aura.u_aeolianRipple.y, 0.0, 1.0);

  let baseN = normalize(v_normal);
  let windExposure = clamp(0.55 - dot(baseN.xz, wDir) * 0.95, 0.0, 1.0) * smoothstep(0.15, 0.72, baseN.y);

  let along = dot(v_worldPos.xz, wDir);
  let across = dot(v_worldPos.xz, wCross);
  let sinuosity = sin(across * 0.85 + cos(along * 0.32) * 1.4) * 1.35;
  let phase = along * freq + sinuosity;
  let rippleSlope = (cos(phase) + 0.38 * cos(phase * 2.0 + 0.55)) * amp * windExposure;
  let crossSlope = sin(across * freq * 0.42 + along * 1.2) * amp * 0.18 * windExposure;

  let totalSlope = wDir * rippleSlope + wCross * crossSlope;
  let N = normalize(baseN + vec3<f32>(-totalSlope.x, 0.0, -totalSlope.y));

  let V = normalize(aura.u_cameraPosition - v_worldPos);
  let L = normalize(aura.u_sunDir);
  let H = normalize(L + V);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 0.001);

  let sandCol = mix(vec3<f32>(0.76, 0.58, 0.36), vec3<f32>(0.89, 0.75, 0.51), windExposure);
  let snowCol = mix(vec3<f32>(0.78, 0.86, 0.96), vec3<f32>(0.95, 0.97, 1.00), windExposure);
  let albedo = mix(sandCol, snowCol, isSnow);

  var glint = 0.0;
  if (glintsOn > 0.5) {
    let p1 = aeo_glint_pop(v_worldPos.xz, V.xz, H, mix(56.0, 64.0, isSnow), 0.74, mix(96.0, 128.0, isSnow), 1.3);
    let p2 = aeo_glint_pop(v_worldPos.xz, V.xz, H, mix(26.0, 30.0, isSnow), 0.80, mix(54.0, 68.0, isSnow), 11.7);
    let p3 = aeo_glint_pop(v_worldPos.xz, V.xz, H, mix(12.0, 14.0, isSnow), 0.86, mix(28.0, 36.0, isSnow), 29.1);
    glint = (p1 * 1.15 + p2 * 0.85 + p3 * 0.65) * glintGain * (0.35 + 0.65 * ndl);
  }

  let gustAdvect = along * 0.14 - timeSec * (1.2 + windSpeed * 0.35);
  let gustWave = 0.5 + 0.32 * sin(gustAdvect * 2.4 + sin(across * 0.55) * 1.6) + 0.18 * cos(gustAdvect * 5.3 - across * 1.15);
  let saltation = clamp(smoothstep(0.32, 0.88, gustWave) * gusts * (0.35 + 0.65 * windExposure), 0.0, 1.0);
  let grazing = pow(1.0 - ndv, 2.2);

  let saltationCol = mix(vec3<f32>(0.92, 0.78, 0.56), vec3<f32>(0.92, 0.96, 1.00), isSnow);
  let hemi = mix(albedo * 0.38, aura.u_skyColor * 0.58, 0.5 * N.y + 0.5);
  var lit = albedo * (hemi + aura.u_sunColor * (ndl * 0.92 + 0.08)) + aura.u_sunColor * glint;
  lit = mix(lit, saltationCol * (0.72 + 0.35 * ndl), saltation * (0.18 + 0.42 * grazing));

  return vec4<f32>(lit, 1.0);
}
`;

export interface AeolianShaderOptions {
  readonly system?: AeolianSurfaceSystem;
  readonly timeSeconds?: number;
  readonly sunDir?: AeolianVec3;
  readonly sunColor?: AeolianVec3;
  readonly skyColor?: AeolianVec3;
}

export interface AeolianSurfaceShaderSpec {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string; readonly compute: string };
  readonly portableBindings: readonly PortableShaderBinding[];
  readonly uniforms: Record<string, { readonly type: string; readonly value: unknown }>;
  readonly transparent: false;
  readonly depthWrite: true;
  readonly side: "front";
}

export function createAeolianSurfaceShaderSpec(options: AeolianShaderOptions = {}): AeolianSurfaceShaderSpec {
  const sys = options.system;
  return {
    glsl: { vertex: AEOLIAN_SURFACE_VERTEX_GLSL, fragment: AEOLIAN_SURFACE_FRAGMENT_GLSL },
    standaloneGlsl: {
      vertex: AEOLIAN_SURFACE_STANDALONE_VERTEX_GLSL,
      fragment: AEOLIAN_SURFACE_STANDALONE_FRAGMENT_GLSL
    },
    wgsl: {
      vertex: AEOLIAN_SURFACE_VERTEX_WGSL,
      fragment: AEOLIAN_SURFACE_FRAGMENT_WGSL,
      compute: AEOLIAN_WIND_EXPOSURE_COMPUTE_WGSL
    },
    portableBindings: AEOLIAN_PORTABLE_BINDINGS,
    uniforms: {
      u_aeolianParams: {
        type: "vec4",
        value: [
          sys?.biome === "snow" ? 1 : 0,
          sys?.glints ?? true ? 1 : 0,
          sys?.gusts ?? 0.65,
          sys?.glintIntensity ?? 1.2
        ]
      },
      u_aeolianWind: {
        type: "vec4",
        value: [
          sys?.windDirXZ[0] ?? 0.94,
          sys?.windDirXZ[1] ?? 0.34,
          sys?.windSpeed ?? 6.4,
          options.timeSeconds ?? 0
        ]
      },
      u_aeolianRipple: {
        type: "vec4",
        value: [
          sys?.rippleFrequency ?? 8.5,
          sys?.rippleAmplitude ?? 0.24,
          ((sys?.seed ?? 0x41454f4c) % 4096) / 4096,
          0
        ]
      },
      u_sunDir: { type: "vec3", value: [...(options.sunDir ?? [0.55, 0.72, 0.42])] },
      u_sunColor: { type: "vec3", value: [...(options.sunColor ?? [1.0, 0.94, 0.84])] },
      u_skyColor: { type: "vec3", value: [...(options.skyColor ?? [0.52, 0.74, 0.98])] }
    },
    transparent: false,
    depthWrite: true,
    side: "front"
  };
}

// ============================================================================
// 2. FlowerMeadowField — Hierarchical 32×32 Compute-Culled 3-LOD Flower Meadow
// ============================================================================

export interface FlowerSpeciesProfile {
  readonly id: number;
  readonly name: string;
  readonly petalColor: AeolianVec3;
  readonly centerColor: AeolianVec3;
  readonly stemColor: AeolianVec3;
  readonly heightRange: readonly [number, number];
  readonly petalWidth: number;
  readonly swayFlexibility: number;
}

export const DEFAULT_FLOWER_SPECIES: readonly FlowerSpeciesProfile[] = Object.freeze([
  Object.freeze({
    id: 0,
    name: "buttercup",
    petalColor: Object.freeze([0.98, 0.82, 0.14] as const),
    centerColor: Object.freeze([0.82, 0.56, 0.06] as const),
    stemColor: Object.freeze([0.22, 0.48, 0.16] as const),
    heightRange: Object.freeze([0.28, 0.52] as const),
    petalWidth: 0.085,
    swayFlexibility: 0.85
  }),
  Object.freeze({
    id: 1,
    name: "meadow-lavender",
    petalColor: Object.freeze([0.62, 0.42, 0.94] as const),
    centerColor: Object.freeze([0.38, 0.24, 0.68] as const),
    stemColor: Object.freeze([0.26, 0.44, 0.28] as const),
    heightRange: Object.freeze([0.42, 0.74] as const),
    petalWidth: 0.072,
    swayFlexibility: 1.0
  }),
  Object.freeze({
    id: 2,
    name: "field-poppy",
    petalColor: Object.freeze([0.94, 0.22, 0.16] as const),
    centerColor: Object.freeze([0.12, 0.09, 0.08] as const),
    stemColor: Object.freeze([0.24, 0.46, 0.18] as const),
    heightRange: Object.freeze([0.38, 0.66] as const),
    petalWidth: 0.115,
    swayFlexibility: 0.95
  }),
  Object.freeze({
    id: 3,
    name: "oxeye-daisy",
    petalColor: Object.freeze([0.97, 0.97, 0.94] as const),
    centerColor: Object.freeze([0.95, 0.74, 0.12] as const),
    stemColor: Object.freeze([0.20, 0.45, 0.15] as const),
    heightRange: Object.freeze([0.34, 0.62] as const),
    petalWidth: 0.105,
    swayFlexibility: 0.9
  }),
  Object.freeze({
    id: 4,
    name: "cornflower",
    petalColor: Object.freeze([0.20, 0.46, 0.96] as const),
    centerColor: Object.freeze([0.14, 0.22, 0.56] as const),
    stemColor: Object.freeze([0.25, 0.46, 0.24] as const),
    heightRange: Object.freeze([0.40, 0.70] as const),
    petalWidth: 0.092,
    swayFlexibility: 0.92
  }),
  Object.freeze({
    id: 5,
    name: "rose-campion",
    petalColor: Object.freeze([0.92, 0.28, 0.62] as const),
    centerColor: Object.freeze([0.96, 0.82, 0.28] as const),
    stemColor: Object.freeze([0.28, 0.44, 0.26] as const),
    heightRange: Object.freeze([0.36, 0.64] as const),
    petalWidth: 0.096,
    swayFlexibility: 0.88
  }),
  Object.freeze({
    id: 6,
    name: "goldenrod",
    petalColor: Object.freeze([0.96, 0.68, 0.08] as const),
    centerColor: Object.freeze([0.74, 0.44, 0.04] as const),
    stemColor: Object.freeze([0.26, 0.46, 0.16] as const),
    heightRange: Object.freeze([0.52, 0.92] as const),
    petalWidth: 0.082,
    swayFlexibility: 1.08
  }),
  Object.freeze({
    id: 7,
    name: "white-clover",
    petalColor: Object.freeze([0.94, 0.90, 0.92] as const),
    centerColor: Object.freeze([0.82, 0.66, 0.74] as const),
    stemColor: Object.freeze([0.18, 0.44, 0.16] as const),
    heightRange: Object.freeze([0.18, 0.34] as const),
    petalWidth: 0.075,
    swayFlexibility: 0.65
  })
]);

export interface FlowerMeadowOptions {
  /** Maximum active flower instance budget across the 32×32 tiles (`1024..1_500_000`, default `1_000_000`). */
  readonly budget?: number;
  /** Number of active wildflower species from the deterministic palette (`1..8`, default `5`). */
  readonly species?: number;
  /** Total square world span covered by the 32×32 tile hierarchy in metres (default `256`). */
  readonly worldExtent?: number;
  /** Meadow center X in world metres (default `0`). */
  readonly originX?: number;
  /** Meadow center Z in world metres (default `0`). */
  readonly originZ?: number;
  /** Wind gust sway multiplier (`0..5`, default `0.75`). */
  readonly windStrength?: number;
  /** Prevailing 2D horizontal wind direction (default `[0.86, 0.51]`). */
  readonly windDirection?: AeolianVec2;
  /** Strictly increasing `[lod0MaxDist, lod1MaxDist, lod2MaxDist]` cutoffs in metres (default `[24, 72, 168]`). */
  readonly lodDistances?: readonly [number, number, number];
  /** Optional terrain height callback sampled for every tile AABB & flower root. */
  readonly heightAt?: (x: number, z: number) => number;
  /** Deterministic PRNG seed (default `0x4d454144`). */
  readonly seed?: number;
}

export interface MeadowTileDescriptor {
  readonly tileIndex: number;
  readonly tileX: number;
  readonly tileZ: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly minY: number;
  readonly maxY: number;
  /** Assigned LOD (`0` hero, `1` mid, `2` far billboard, `-1` culled). */
  readonly lod: -1 | 0 | 1 | 2;
  readonly instanceCount: number;
  readonly instanceOffset: number;
  readonly visible: boolean;
}

export interface MeadowCameraFrustum {
  readonly cameraPos: AeolianVec3;
  readonly forward: AeolianVec3;
  /** Vertical field of view in radians (default `Math.PI / 3` = 60°). */
  readonly fovYRad?: number;
  /** Viewport width / height aspect ratio (default `16 / 9`). */
  readonly aspect?: number;
  /** Optional hard far clip distance overriding `lodDistances[2]`. */
  readonly maxDistance?: number;
}

export interface MeadowCullResult {
  readonly tileGrid: 32;
  readonly totalTiles: 1024;
  readonly visibleTiles: number;
  readonly culledTiles: number;
  /** Number of visible tiles assigned to `[LOD0, LOD1, LOD2]`. */
  readonly lodTileCounts: readonly [number, number, number];
  /** Total flower instances drawn per `[LOD0, LOD1, LOD2]`. */
  readonly lodInstanceCounts: readonly [number, number, number];
  readonly totalVisibleInstances: number;
  /**
   * GPU indirect draw arguments buffer (`3 × 4` u32 entries: `[vertexCount, instanceCount, firstVertex, firstInstance]`)
   * for `LOD0` (24 verts), `LOD1` (12 verts), and `LOD2` (6 verts).
   */
  readonly indirectDrawArgs: Uint32Array;
  readonly tiles: readonly MeadowTileDescriptor[];
}

export interface FlowerInstanceSample {
  readonly worldX: number;
  readonly worldY: number;
  readonly worldZ: number;
  readonly speciesIndex: number;
  readonly speciesName: string;
  readonly height: number;
  readonly yawRad: number;
  readonly petalColor: AeolianVec3;
  readonly windBendX: number;
  readonly windBendZ: number;
}

const LOD_VERTEX_COUNTS: readonly [number, number, number] = [24, 12, 6];
const LOD_DENSITY_FACTORS: readonly [number, number, number] = [1.0, 0.55, 0.25];

interface StaticTileBounds {
  readonly tileIndex: number;
  readonly tileX: number;
  readonly tileZ: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly minY: number;
  readonly maxY: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly centerZ: number;
  readonly boundRadius: number;
}

export class FlowerMeadowField {
  readonly tileGrid = FLOWER_MEADOW_TILE_GRID;
  readonly totalTiles = FLOWER_MEADOW_TOTAL_TILES;
  readonly budget: number;
  readonly speciesCount: number;
  readonly worldExtent: number;
  readonly originX: number;
  readonly originZ: number;
  readonly tileSize: number;
  readonly windStrength: number;
  readonly windDirection: readonly [number, number];
  readonly lodDistances: readonly [number, number, number];
  readonly seed: number;

  private readonly heightAtFn: (x: number, z: number) => number;
  private readonly speciesPalette: readonly FlowerSpeciesProfile[];
  private readonly staticTiles: readonly StaticTileBounds[];
  /** Packed tile AABB buffer `[minX, minY, minZ, maxX, maxY, maxZ, baseInstances, tileId]` (`1024 × 8`). */
  readonly tileBoundsBuffer: Float32Array;

  constructor(options: FlowerMeadowOptions = {}) {
    this.budget = assertIntegerRange(
      options.budget ?? FLOWER_MEADOW_DEFAULT_BUDGET,
      1024,
      FLOWER_MEADOW_MAX_BUDGET,
      "FlowerMeadowOptions.budget"
    );
    this.speciesCount = assertIntegerRange(
      options.species ?? 5,
      1,
      FLOWER_MEADOW_MAX_SPECIES,
      "FlowerMeadowOptions.species"
    );
    this.worldExtent = assertFinite(options.worldExtent ?? 256, "FlowerMeadowOptions.worldExtent");
    if (this.worldExtent <= 0) {
      throw new RangeError("FlowerMeadowOptions.worldExtent must be positive");
    }
    this.originX = assertFinite(options.originX ?? 0, "FlowerMeadowOptions.originX");
    this.originZ = assertFinite(options.originZ ?? 0, "FlowerMeadowOptions.originZ");
    this.windStrength = assertRange(options.windStrength ?? 0.75, 0, 5, "FlowerMeadowOptions.windStrength");
    const rawWind = assertVec2(options.windDirection ?? [0.86, 0.51], "FlowerMeadowOptions.windDirection");
    const wLen = Math.hypot(rawWind[0], rawWind[1]);
    this.windDirection = wLen > 1e-6 ? [rawWind[0] / wLen, rawWind[1] / wLen] : [1, 0];

    const lods = options.lodDistances ?? [24, 72, 168];
    if (
      !Array.isArray(lods) ||
      lods.length !== 3 ||
      !lods.every((d) => typeof d === "number" && Number.isFinite(d) && d > 0) ||
      !(lods[0] < lods[1] && lods[1] < lods[2])
    ) {
      throw new RangeError("FlowerMeadowOptions.lodDistances must be 3 strictly increasing positive finite numbers");
    }
    this.lodDistances = [lods[0], lods[1], lods[2]];
    this.seed = assertFinite(options.seed ?? 0x4d454144, "FlowerMeadowOptions.seed") >>> 0;
    this.heightAtFn = options.heightAt ?? (() => 0);
    this.tileSize = this.worldExtent / FLOWER_MEADOW_TILE_GRID;
    this.speciesPalette = Object.freeze(DEFAULT_FLOWER_SPECIES.slice(0, this.speciesCount));
    this.tileBoundsBuffer = new Float32Array(FLOWER_MEADOW_TOTAL_TILES * 8);
    this.staticTiles = this.buildStaticTileHierarchy();
  }

  /** Returns the active deterministic wildflower species palette. */
  getSpeciesPalette(): readonly FlowerSpeciesProfile[] {
    return this.speciesPalette;
  }

  /**
   * Hierarchical `32×32` tile frustum + 3-LOD distance culler mirroring the WGSL compute pass.
   * Respects `this.budget` strictly and emits WebGPU/WebGL2 indirect draw argument tuples.
   */
  cullTiles(camera: MeadowCameraFrustum): MeadowCullResult {
    const camPos = assertVec3(camera.cameraPos, "MeadowCameraFrustum.cameraPos");
    const fwd = normalize3(assertVec3(camera.forward, "MeadowCameraFrustum.forward"), [0, 0, -1]);
    const fovY = assertRange(camera.fovYRad ?? Math.PI / 3, 0.1, Math.PI - 0.05, "MeadowCameraFrustum.fovYRad");
    const aspect = assertRange(camera.aspect ?? 16 / 9, 0.2, 8, "MeadowCameraFrustum.aspect");
    const farLimit = Math.min(
      this.lodDistances[2],
      camera.maxDistance !== undefined
        ? assertRange(camera.maxDistance, 1, 10000, "MeadowCameraFrustum.maxDistance")
        : this.lodDistances[2]
    );

    // Bounding-cone half angle around camera forward covering frustum diagonal cleanly.
    const tanHalfY = Math.tan(fovY * 0.5);
    const tanHalfDiag = Math.hypot(tanHalfY * aspect, tanHalfY);
    const halfConeAngle = Math.atan(tanHalfDiag);
    const sinHalfCone = Math.sin(halfConeAngle);
    const cosHalfCone = Math.cos(halfConeAngle);

    // Base hero instances per tile before distance LOD density scaling & budget normalization.
    const basePerTile = Math.max(16, Math.ceil((this.budget * 2.2) / FLOWER_MEADOW_TOTAL_TILES));

    const prelim: { tile: StaticTileBounds; lod: -1 | 0 | 1 | 2; rawInstances: number }[] = [];
    let rawSum = 0;

    for (let i = 0; i < FLOWER_MEADOW_TOTAL_TILES; i += 1) {
      const tile = this.staticTiles[i]!;
      const dx = tile.centerX - camPos[0];
      const dy = tile.centerY - camPos[1];
      const dz = tile.centerZ - camPos[2];
      const dist = Math.hypot(dx, dy, dz);

      if (dist - tile.boundRadius > farLimit) {
        prelim.push({ tile, lod: -1, rawInstances: 0 });
        continue;
      }

      // Frustum cone sphere test: keep tiles intersecting or inside view cone (plus camera-containing tiles).
      const alongForward = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      const insideCone =
        dist <= tile.boundRadius * 1.15 ||
        (alongForward + tile.boundRadius >= 0 &&
          alongForward * cosHalfCone + tile.boundRadius >= dist * cosHalfCone * cosHalfCone - dist * sinHalfCone * 0.01 &&
          (alongForward / Math.max(dist, 1e-5)) >= cosHalfCone - tile.boundRadius / Math.max(dist, 1e-5));

      if (!insideCone) {
        prelim.push({ tile, lod: -1, rawInstances: 0 });
        continue;
      }

      const effDist = Math.max(0, dist - tile.boundRadius * 0.5);
      const lod: 0 | 1 | 2 =
        effDist < this.lodDistances[0] ? 0 : effDist < this.lodDistances[1] ? 1 : 2;
      const rawInstances = Math.max(1, Math.round(basePerTile * LOD_DENSITY_FACTORS[lod]));
      rawSum += rawInstances;
      prelim.push({ tile, lod, rawInstances });
    }

    const scale = rawSum > this.budget ? this.budget / rawSum : 1.0;
    const lodTileCounts: [number, number, number] = [0, 0, 0];
    const lodInstanceCounts: [number, number, number] = [0, 0, 0];
    const tiles: MeadowTileDescriptor[] = [];
    let visibleTiles = 0;
    let totalVisibleInstances = 0;
    let runningOffset = 0;

    for (let i = 0; i < prelim.length; i += 1) {
      const entry = prelim[i]!;
      const t = entry.tile;
      if (entry.lod === -1) {
        tiles.push({
          tileIndex: t.tileIndex,
          tileX: t.tileX,
          tileZ: t.tileZ,
          minX: t.minX,
          maxX: t.maxX,
          minZ: t.minZ,
          maxZ: t.maxZ,
          minY: t.minY,
          maxY: t.maxY,
          lod: -1,
          instanceCount: 0,
          instanceOffset: runningOffset,
          visible: false
        });
        continue;
      }

      let count = Math.max(1, Math.floor(entry.rawInstances * scale));
      if (totalVisibleInstances + count > this.budget) {
        count = Math.max(0, this.budget - totalVisibleInstances);
      }
      const isVisible = count > 0;
      const finalLod: -1 | 0 | 1 | 2 = isVisible ? entry.lod : -1;

      if (isVisible) {
        visibleTiles += 1;
        lodTileCounts[entry.lod] += 1;
        lodInstanceCounts[entry.lod] += count;
        totalVisibleInstances += count;
      }

      tiles.push({
        tileIndex: t.tileIndex,
        tileX: t.tileX,
        tileZ: t.tileZ,
        minX: t.minX,
        maxX: t.maxX,
        minZ: t.minZ,
        maxZ: t.maxZ,
        minY: t.minY,
        maxY: t.maxY,
        lod: finalLod,
        instanceCount: count,
        instanceOffset: runningOffset,
        visible: isVisible
      });
      runningOffset += count;
    }

    const indirectDrawArgs = new Uint32Array(12);
    let firstInstance = 0;
    for (let lod = 0; lod < 3; lod += 1) {
      const o = lod * 4;
      indirectDrawArgs[o] = LOD_VERTEX_COUNTS[lod]!;
      indirectDrawArgs[o + 1] = lodInstanceCounts[lod]!;
      indirectDrawArgs[o + 2] = 0;
      indirectDrawArgs[o + 3] = firstInstance;
      firstInstance += lodInstanceCounts[lod]!;
    }

    return {
      tileGrid: FLOWER_MEADOW_TILE_GRID,
      totalTiles: FLOWER_MEADOW_TOTAL_TILES,
      visibleTiles,
      culledTiles: FLOWER_MEADOW_TOTAL_TILES - visibleTiles,
      lodTileCounts,
      lodInstanceCounts,
      totalVisibleInstances,
      indirectDrawArgs,
      tiles
    };
  }

  /**
   * Samples deterministic world placement, terrain elevation (`heightAt`), species palette,
   * and traveling wind gust lean for flower `(tileX, tileZ, localIndex)`.
   */
  sampleFlower(tileX: number, tileZ: number, localIndex: number, timeSeconds = 0): FlowerInstanceSample {
    const tx = assertIntegerRange(tileX, 0, FLOWER_MEADOW_TILE_GRID - 1, "FlowerMeadowField.sampleFlower.tileX");
    const tz = assertIntegerRange(tileZ, 0, FLOWER_MEADOW_TILE_GRID - 1, "FlowerMeadowField.sampleFlower.tileZ");
    const idx = assertIntegerRange(localIndex, 0, 100_000, "FlowerMeadowField.sampleFlower.localIndex");
    const t = assertFinite(timeSeconds, "FlowerMeadowField.sampleFlower.timeSeconds");

    const tile = this.staticTiles[tz * FLOWER_MEADOW_TILE_GRID + tx]!;
    const [h0, h1, h2, h3] = hash4(tx, tz, idx, this.seed);
    const worldX = tile.minX + h0 * this.tileSize;
    const worldZ = tile.minZ + h1 * this.tileSize;
    const rawY = this.heightAtFn(worldX, worldZ);
    const worldY = Number.isFinite(rawY) ? rawY : 0;

    // Clumped wildflower species patch field so flowers form natural botanical colonies.
    const patchWave = 0.5 + 0.5 * Math.sin(worldX * 0.17 + Math.cos(worldZ * 0.13) * 1.8);
    const speciesIndex = Math.floor(((patchWave * 0.55 + h2 * 0.45) % 1) * this.speciesCount) % this.speciesCount;
    const sp = this.speciesPalette[speciesIndex]!;
    const height = sp.heightRange[0] + (sp.heightRange[1] - sp.heightRange[0]) * h3;
    const yawRad = h2 * Math.PI * 2;

    const [wx, wz] = this.windDirection;
    const gustPhase = (worldX * wx + worldZ * wz) * 0.24 - t * (1.8 + this.windStrength * 0.8);
    const gust = (0.5 + 0.35 * Math.sin(gustPhase) + 0.15 * Math.sin(gustPhase * 2.3 + h0 * 6.283)) * this.windStrength * sp.swayFlexibility;

    return {
      worldX,
      worldY,
      worldZ,
      speciesIndex,
      speciesName: sp.name,
      height,
      yawRad,
      petalColor: sp.petalColor,
      windBendX: wx * gust * 0.38,
      windBendZ: wz * gust * 0.38
    };
  }

  getShaderSpec(options: FlowerMeadowShaderOptions = {}): FlowerMeadowShaderSpec {
    return createFlowerMeadowShaderSpec({ ...options, field: this });
  }

  private buildStaticTileHierarchy(): readonly StaticTileBounds[] {
    const out: StaticTileBounds[] = [];
    const minWorldX = this.originX - this.worldExtent * 0.5;
    const minWorldZ = this.originZ - this.worldExtent * 0.5;
    const basePerTile = Math.max(16, Math.ceil(this.budget / FLOWER_MEADOW_TOTAL_TILES));

    for (let tz = 0; tz < FLOWER_MEADOW_TILE_GRID; tz += 1) {
      for (let tx = 0; tx < FLOWER_MEADOW_TILE_GRID; tx += 1) {
        const tileIndex = tz * FLOWER_MEADOW_TILE_GRID + tx;
        const minX = minWorldX + tx * this.tileSize;
        const maxX = minX + this.tileSize;
        const minZ = minWorldZ + tz * this.tileSize;
        const maxZ = minZ + this.tileSize;
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;

        // 5-point elevation probe (4 corners + center) for tight vertical AABB bounds.
        const samples = [
          this.heightAtFn(minX, minZ),
          this.heightAtFn(maxX, minZ),
          this.heightAtFn(minX, maxZ),
          this.heightAtFn(maxX, maxZ),
          this.heightAtFn(cx, cz)
        ];
        let minY = Infinity;
        let maxY = -Infinity;
        for (const s of samples) {
          const y = Number.isFinite(s) ? s : 0;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        maxY += 1.1; // headroom for tallest wildflower stems

        const cy = (minY + maxY) * 0.5;
        const boundRadius = Math.hypot(this.tileSize * 0.5, (maxY - minY) * 0.5, this.tileSize * 0.5);

        out.push({
          tileIndex,
          tileX: tx,
          tileZ: tz,
          minX,
          maxX,
          minZ,
          maxZ,
          minY,
          maxY,
          centerX: cx,
          centerY: cy,
          centerZ: cz,
          boundRadius
        });

        const o = tileIndex * 8;
        this.tileBoundsBuffer[o] = minX;
        this.tileBoundsBuffer[o + 1] = minY;
        this.tileBoundsBuffer[o + 2] = minZ;
        this.tileBoundsBuffer[o + 3] = maxX;
        this.tileBoundsBuffer[o + 4] = maxY;
        this.tileBoundsBuffer[o + 5] = maxZ;
        this.tileBoundsBuffer[o + 6] = basePerTile;
        this.tileBoundsBuffer[o + 7] = tileIndex;
      }
    }
    return out;
  }
}

// --- Dual Flower Meadow Shaders (WGSL 32×32 Tile Cull Compute + Render + GLSL ES 3.00) ---

export const FLOWER_MEADOW_CULL_COMPUTE_WGSL = /* wgsl */ `
struct MeadowCullUniforms {
  // [camX, camY, camZ, cosHalfCone]
  camera: vec4<f32>,
  // [fwdX, fwdY, fwdZ, farLimit]
  forward: vec4<f32>,
  // [lod0Dist, lod1Dist, lod2Dist, budget]
  lodCfg: vec4<f32>,
};

struct MeadowTileBox {
  minB: vec4<f32>, // [minX, minY, minZ, baseInstances]
  maxB: vec4<f32>, // [maxX, maxY, maxZ, tileIndex]
};

struct VisibleTileOut {
  tileIndex: u32,
  lod: u32,
  instanceCount: u32,
  instanceOffset: u32,
};

@group(0) @binding(0) var<uniform> u_cull: MeadowCullUniforms;
@group(0) @binding(1) var<storage, read> tilesIn: array<MeadowTileBox>;
@group(0) @binding(2) var<storage, read_write> lodCounts: array<atomic<u32>, 4>;
@group(0) @binding(3) var<storage, read_write> visibleTiles: array<VisibleTileOut>;

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= 32u || gid.y >= 32u) {
    return;
  }
  let tileIdx = gid.y * 32u + gid.x;
  let box = tilesIn[tileIdx];

  let center = (box.minB.xyz + box.maxB.xyz) * 0.5;
  let halfExt = (box.maxB.xyz - box.minB.xyz) * 0.5;
  let radius = length(halfExt);

  let toTile = center - u_cull.camera.xyz;
  let dist = length(toTile);
  if (dist - radius > u_cull.forward.w) {
    return;
  }

  let along = dot(toTile, normalize(u_cull.forward.xyz));
  let safeDist = max(dist, 1e-4);
  let visible = (dist <= radius * 1.15) || ((along + radius >= 0.0) && (along / safeDist >= u_cull.camera.w - radius / safeDist));
  if (!visible) {
    return;
  }

  let effDist = max(0.0, dist - radius * 0.5);
  var lod: u32 = 2u;
  var density: f32 = 0.25;
  if (effDist < u_cull.lodCfg.x) {
    lod = 0u;
    density = 1.0;
  } else if (effDist < u_cull.lodCfg.y) {
    lod = 1u;
    density = 0.55;
  }

  let count = max(1u, u32(box.minB.w * density));
  let offset = atomicAdd(&lodCounts[lod], count);
  let slot = atomicAdd(&lodCounts[3], 1u);
  if (slot < 1024u) {
    visibleTiles[slot] = VisibleTileOut(tileIdx, lod, count, offset);
  }
}
`;

export const FLOWER_MEADOW_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_meadowBounds", kind: "vec4" }, // [originX, originZ, worldExtent, speciesCount]
  { name: "u_meadowWind", kind: "vec4" },   // [windDirX, windDirZ, windStrength, timeSeconds]
  { name: "u_meadowLod", kind: "vec4" },    // [lod0Dist, lod1Dist, lod2Dist, seedNorm]
  { name: "u_sunDir", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" }
];

const FLOWER_VERTEX_BODY_GLSL = /* glsl */ `
out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
out float v_species;
out float v_hash;

vec4 fmHash4(float id, float seed) {
  vec4 p4 = fract(vec4(id * 0.1031, id * 0.1030, id * 0.0973, id * 0.1099) + vec4(seed * 17.3));
  p4 += dot(p4, p4.wzxy + 33.33);
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}

void main() {
  v_uv = uv;
  float instId = float(gl_InstanceID);
  vec4 h = fmHash4(instId, u_meadowLod.w);

  float extent = max(u_meadowBounds.z, 1.0);
  vec2 baseXZ = u_meadowBounds.xy + (h.xy - 0.5) * extent;
  float yaw = h.z * 6.2831853;
  float cy = cos(yaw);
  float sy = sin(yaw);

  // Traveling wind gust lean proportional to stem height (uv.y).
  vec2 wDir = normalize(u_meadowWind.xy + vec2(1e-5, 0.0));
  float gustPhase = dot(baseXZ, wDir) * 0.24 - u_meadowWind.w * (1.8 + u_meadowWind.z * 0.8);
  float gust = (0.5 + 0.35 * sin(gustPhase) + 0.15 * sin(gustPhase * 2.3 + h.x * 6.283)) * u_meadowWind.z;
  vec2 lean = wDir * (gust * 0.38 * uv.y * uv.y);

  float scaleH = 0.28 + 0.52 * h.w;
  vec3 rotated = vec3(
    position.x * cy - position.z * sy,
    position.y * scaleH,
    position.x * sy + position.z * cy
  );
  vec3 worldPos = vec3(baseXZ.x + rotated.x + lean.x, rotated.y, baseXZ.y + rotated.z + lean.y);

  float patchWave = 0.5 + 0.5 * sin(baseXZ.x * 0.17 + cos(baseXZ.y * 0.13) * 1.8);
  v_species = floor(fract(patchWave * 0.55 + h.z * 0.45) * max(u_meadowBounds.w, 1.0));
  v_hash = h.w;
  v_worldPos = worldPos;
  v_normal = normalize(vec3(normal.x * cy - normal.z * sy, normal.y, normal.x * sy + normal.z * cy));
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const FLOWER_MEADOW_VERTEX_GLSL = FLOWER_VERTEX_BODY_GLSL;

export const FLOWER_MEADOW_STANDALONE_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 u_viewProjection;
uniform vec4 u_meadowBounds;
uniform vec4 u_meadowWind;
uniform vec4 u_meadowLod;
${FLOWER_VERTEX_BODY_GLSL}`;

const FLOWER_FRAGMENT_BODY_GLSL = /* glsl */ `
in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
in float v_species;
in float v_hash;
out vec4 outColor;

vec3 fmSpeciesPetalColor(float s) {
  if (s < 0.5) return vec3(0.98, 0.82, 0.14); // buttercup
  if (s < 1.5) return vec3(0.62, 0.42, 0.94); // lavender
  if (s < 2.5) return vec3(0.94, 0.22, 0.16); // poppy
  if (s < 3.5) return vec3(0.97, 0.97, 0.94); // oxeye daisy
  if (s < 4.5) return vec3(0.20, 0.46, 0.96); // cornflower
  if (s < 5.5) return vec3(0.92, 0.28, 0.62); // rose campion
  if (s < 6.5) return vec3(0.96, 0.68, 0.08); // goldenrod
  return vec3(0.94, 0.90, 0.92);              // clover
}

void main() {
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDir);

  float petalMask = smoothstep(0.58, 0.86, v_uv.y);
  vec3 stemCol = vec3(0.22, 0.46, 0.17) * (0.85 + 0.3 * v_hash);
  vec3 petalCol = fmSpeciesPetalColor(v_species) * (0.9 + 0.2 * v_hash);
  vec3 albedo = mix(stemCol, petalCol, petalMask);

  float ndl = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
  float translucency = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * (0.35 + 0.65 * petalMask);
  vec3 hemi = mix(vec3(0.18, 0.26, 0.14), u_skyColor * 0.58, 0.5 * N.y + 0.5);
  vec3 lit = albedo * (hemi + u_sunColor * (ndl * 0.92 + translucency * 0.65));

  float distFade = 1.0 - smoothstep(u_meadowLod.z * 0.85, u_meadowLod.z, length(v_worldPos.xz - u_cameraPosition.xz));
  if (distFade <= 0.02) discard;
  outColor = vec4(lit, distFade);
}
`;

export const FLOWER_MEADOW_FRAGMENT_GLSL = FLOWER_FRAGMENT_BODY_GLSL;

export const FLOWER_MEADOW_STANDALONE_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 u_cameraPosition;
uniform vec4 u_meadowLod;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
${FLOWER_FRAGMENT_BODY_GLSL}`;

export const FLOWER_MEADOW_VERTEX_WGSL = /* wgsl */ `
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}

struct FlowerVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) v_worldPos: vec3<f32>,
  @location(1) v_normal: vec3<f32>,
  @location(2) v_uv: vec2<f32>,
  @location(3) v_species: f32,
  @location(4) v_hash: f32,
};

fn fm_hash4(id: f32, seed: f32) -> vec4<f32> {
  var p4 = fract(vec4<f32>(id * 0.1031, id * 0.1030, id * 0.0973, id * 0.1099) + vec4<f32>(seed * 17.3));
  p4 = p4 + vec4<f32>(dot(p4, p4.wzxy + vec4<f32>(33.33)));
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @builtin(instance_index) instanceIndex: u32
) -> FlowerVarying {
  var out: FlowerVarying;
  out.v_uv = a_uv;
  let h = fm_hash4(f32(instanceIndex), aura.u_meadowLod.w);

  let extent = max(aura.u_meadowBounds.z, 1.0);
  let baseXZ = aura.u_meadowBounds.xy + (h.xy - vec2<f32>(0.5)) * extent;
  let yaw = h.z * 6.2831853;
  let cy = cos(yaw);
  let sy = sin(yaw);

  let wDir = normalize(aura.u_meadowWind.xy + vec2<f32>(1e-5, 0.0));
  let gustPhase = dot(baseXZ, wDir) * 0.24 - aura.u_meadowWind.w * (1.8 + aura.u_meadowWind.z * 0.8);
  let gust = (0.5 + 0.35 * sin(gustPhase) + 0.15 * sin(gustPhase * 2.3 + h.x * 6.283)) * aura.u_meadowWind.z;
  let lean = wDir * (gust * 0.38 * a_uv.y * a_uv.y);

  let scaleH = 0.28 + 0.52 * h.w;
  let rotated = vec3<f32>(
    a_position.x * cy - a_position.z * sy,
    a_position.y * scaleH,
    a_position.x * sy + a_position.z * cy
  );
  let worldPos = vec3<f32>(baseXZ.x + rotated.x + lean.x, rotated.y, baseXZ.y + rotated.z + lean.y);

  let patchWave = 0.5 + 0.5 * sin(baseXZ.x * 0.17 + cos(baseXZ.y * 0.13) * 1.8);
  out.v_species = floor(fract(patchWave * 0.55 + h.z * 0.45) * max(aura.u_meadowBounds.w, 1.0));
  out.v_hash = h.w;
  out.v_worldPos = worldPos;
  out.v_normal = normalize(vec3<f32>(a_normal.x * cy - a_normal.z * sy, a_normal.y, a_normal.x * sy + a_normal.z * cy));
  let clip = aura.u_viewProjection * vec4<f32>(worldPos, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

export const FLOWER_MEADOW_FRAGMENT_WGSL = /* wgsl */ `
/* @aura3d-bindings */
fn fm_species_petal_color(s: f32) -> vec3<f32> {
  if (s < 0.5) { return vec3<f32>(0.98, 0.82, 0.14); }
  if (s < 1.5) { return vec3<f32>(0.62, 0.42, 0.94); }
  if (s < 2.5) { return vec3<f32>(0.94, 0.22, 0.16); }
  if (s < 3.5) { return vec3<f32>(0.97, 0.97, 0.94); }
  if (s < 4.5) { return vec3<f32>(0.20, 0.46, 0.96); }
  if (s < 5.5) { return vec3<f32>(0.92, 0.28, 0.62); }
  if (s < 6.5) { return vec3<f32>(0.96, 0.68, 0.08); }
  return vec3<f32>(0.94, 0.90, 0.92);
}

@fragment fn fs_main(
  @location(0) v_worldPos: vec3<f32>,
  @location(1) v_normal: vec3<f32>,
  @location(2) v_uv: vec2<f32>,
  @location(3) v_species: f32,
  @location(4) v_hash: f32,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  let N = normalize(select(-v_normal, v_normal, frontFacing));
  let V = normalize(aura.u_cameraPosition - v_worldPos);
  let L = normalize(aura.u_sunDir);

  let petalMask = smoothstep(0.58, 0.86, v_uv.y);
  let stemCol = vec3<f32>(0.22, 0.46, 0.17) * (0.85 + 0.3 * v_hash);
  let petalCol = fm_species_petal_color(v_species) * (0.9 + 0.2 * v_hash);
  let albedo = mix(stemCol, petalCol, petalMask);

  let ndl = clamp((dot(N, L) + 0.35) / 1.35, 0.0, 1.0);
  let translucency = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * (0.35 + 0.65 * petalMask);
  let hemi = mix(vec3<f32>(0.18, 0.26, 0.14), aura.u_skyColor * 0.58, 0.5 * N.y + 0.5);
  let lit = albedo * (hemi + aura.u_sunColor * (ndl * 0.92 + translucency * 0.65));

  let distFade = 1.0 - smoothstep(aura.u_meadowLod.z * 0.85, aura.u_meadowLod.z, length(v_worldPos.xz - aura.u_cameraPosition.xz));
  if (distFade <= 0.02) {
    discard;
  }
  return vec4<f32>(lit, distFade);
}
`;

export interface FlowerMeadowShaderOptions {
  readonly field?: FlowerMeadowField;
  readonly timeSeconds?: number;
  readonly sunDir?: AeolianVec3;
  readonly sunColor?: AeolianVec3;
  readonly skyColor?: AeolianVec3;
}

export interface FlowerMeadowShaderSpec {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string; readonly compute: string };
  readonly portableBindings: readonly PortableShaderBinding[];
  readonly uniforms: Record<string, { readonly type: string; readonly value: unknown }>;
  readonly transparent: false;
  readonly depthWrite: true;
  readonly side: "double";
}

export function createFlowerMeadowShaderSpec(options: FlowerMeadowShaderOptions = {}): FlowerMeadowShaderSpec {
  const f = options.field;
  const lods = f?.lodDistances ?? [24, 72, 168];
  return {
    glsl: { vertex: FLOWER_MEADOW_VERTEX_GLSL, fragment: FLOWER_MEADOW_FRAGMENT_GLSL },
    standaloneGlsl: {
      vertex: FLOWER_MEADOW_STANDALONE_VERTEX_GLSL,
      fragment: FLOWER_MEADOW_STANDALONE_FRAGMENT_GLSL
    },
    wgsl: {
      vertex: FLOWER_MEADOW_VERTEX_WGSL,
      fragment: FLOWER_MEADOW_FRAGMENT_WGSL,
      compute: FLOWER_MEADOW_CULL_COMPUTE_WGSL
    },
    portableBindings: FLOWER_MEADOW_PORTABLE_BINDINGS,
    uniforms: {
      u_meadowBounds: {
        type: "vec4",
        value: [f?.originX ?? 0, f?.originZ ?? 0, f?.worldExtent ?? 256, f?.speciesCount ?? 5]
      },
      u_meadowWind: {
        type: "vec4",
        value: [
          f?.windDirection[0] ?? 0.86,
          f?.windDirection[1] ?? 0.51,
          f?.windStrength ?? 0.75,
          options.timeSeconds ?? 0
        ]
      },
      u_meadowLod: {
        type: "vec4",
        value: [lods[0], lods[1], lods[2], ((f?.seed ?? 0x4d454144) % 4096) / 4096]
      },
      u_sunDir: { type: "vec3", value: [...(options.sunDir ?? [0.45, 0.82, 0.36])] },
      u_sunColor: { type: "vec3", value: [...(options.sunColor ?? [1.0, 0.96, 0.88])] },
      u_skyColor: { type: "vec3", value: [...(options.skyColor ?? [0.56, 0.78, 0.99])] }
    },
    transparent: false,
    depthWrite: true,
    side: "double"
  };
}
