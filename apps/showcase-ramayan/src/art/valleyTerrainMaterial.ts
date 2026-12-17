/**
 * Flagship paired GLSL ES 3.00 + WebGPU WGSL (`/* @aura3d-bindings *\/`) world-space triplanar
 * & multi-octave hex-noise terrain shader for Act 1 (Sunlit Valley).
 *
 * Eliminates all UV stretching and repeating carpet patterns on hills and cliffs by synthesizing:
 * - True 3-axis world-space triplanar stratified Deccan terracotta-sandstone cliff rock
 *   with sedimentary bands, vertical weathering cracks, mossy upward ledges, and micro-normal relief
 * - Non-repeating domain-warped multi-octave meadow grass/clover carpet
 * - Sun-warmed packed Deccan earthen courtyard & footpaths with sandstone grit
 * - Golden alluvial river sand transitioning into darkened specular wet capillary-zone pebbles
 * - Real PCSS sun shadows (`a3d_shadow`), live scene sun & hemisphere bounce (`a3d_scene`),
 *   polarized cool-azure shadow fill, and atmospheric aerial perspective haze.
 */
import { material, type AuraMaterialSpec } from "@aura3d/engine";
import { VALLEY_WATER_Y } from "../terrain";
import { VALLEY_SUN_DIR } from "./wave3Nature";

const VALLEY_TERRAIN_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
layout(location = 4) in vec4 a_color;

out vec3 vTerrainWorld;
out vec3 vTerrainNormal;
out vec3 vTerrainBiome;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vTerrainWorld = wp.xyz;
  vTerrainNormal = normalize(normalMatrix * normal);
  vTerrainBiome = a_color.rgb;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const VALLEY_TERRAIN_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>

in vec3 vTerrainWorld;
in vec3 vTerrainNormal;
in vec3 vTerrainBiome;
out vec4 outColor;

const float PI = 3.14159265359;

vec2 tHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float tHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float tNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(tHash21(i), tHash21(i + vec2(1.0, 0.0)), u.x),
    mix(tHash21(i + vec2(0.0, 1.0)), tHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// Rotated multi-octave FBM (zero axis-aligned grid artifacts)
float tFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * tNoise2(p);
    p = rot * p * 2.04 + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return v;
}

// Hex-lattice stochastic non-repeating noise (breaks any macro periodicity across 136 m valley)
float tHexNoise(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
  vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
  vec2 center = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? hC.xy : hC.zw + 0.5;
  vec2 local = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw;
  vec2 jitter = tHash22(center) * 6.2831853;
  float ang = jitter.x;
  mat2 r = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
  vec2 q = r * local * 2.1 + jitter.yx * 3.7;
  float cellVal = tNoise2(q);
  float edge = 1.0 - smoothstep(0.14, 0.56, length(local));
  return mix(tNoise2(p * 1.45 + vec2(4.2, 8.7)), cellVal, edge * 0.65);
}

// Cellular Voronoi distance pair: x = cell center dist, y = edge crack dist
vec2 tVoronoi(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = tHash22(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return vec2(sqrt(d1), sqrt(d2) - sqrt(d1));
}

// Stratified Deccan terracotta-sandstone cliff plane evaluator -> (rgb albedo, a height)
vec4 tSandstonePlane(vec2 uv, float worldY) {
  float macroWarp = tFbm(uv * 0.16) * 2.6 + tFbm(uv * 0.42) * 0.55;
  float strataCoord = worldY * 1.38 + macroWarp * 0.62;

  // Multi-frequency sedimentary sandstone bedding bands
  float bandA = sin(strataCoord * 3.1) * 0.5 + 0.5;
  float bandB = sin(strataCoord * 7.8 + 1.4) * 0.5 + 0.5;
  float bandC = smoothstep(0.76, 0.92, sin(strataCoord * 2.1 + 0.6) * 0.5 + 0.5);

  // Horizontal bedding ledges + vertical weathering fracture joints
  float beddingCrack = smoothstep(0.03, 0.16, abs(fract(strataCoord * 0.72) - 0.5));
  vec2 fracCell = tVoronoi(vec2(uv.x * 0.58 + macroWarp * 0.25, strataCoord * 0.55));
  float verticalCrack = smoothstep(0.025, 0.14, fracCell.y);
  float fineGrain = tHexNoise(uv * 2.2) * 0.6 + tNoise2(uv * 6.8) * 0.4;

  // Calibrated linear Deccan terracotta / ochre / iron-shale / limestone-vein palette
  vec3 colTerra = vec3(0.42, 0.115, 0.048);
  vec3 colOchre = vec3(0.64, 0.275, 0.098);
  vec3 colShale = vec3(0.145, 0.044, 0.025);
  vec3 colVein  = vec3(0.74, 0.495, 0.255);

  vec3 rock = mix(colTerra, colOchre, bandA * 0.72 + bandB * 0.28);
  rock = mix(colShale, rock, smoothstep(0.14, 0.72, bandB * 0.65 + fineGrain * 0.35));
  rock = mix(rock, colVein, bandC * 0.42 * fineGrain);

  float crevice = min(beddingCrack, mix(0.45, 1.0, verticalCrack));
  rock *= mix(0.46, 1.08, crevice) * (0.86 + 0.28 * fineGrain);

  float h = clamp((bandA * 0.42 + bandB * 0.24 + fineGrain * 0.34) * crevice, 0.0, 1.0);
  return vec4(rock, h);
}

// World-space triplanar Deccan cliff rock -> (rgb albedo, a height)
vec4 tTriplanarCliff(vec3 wp, vec3 n) {
  vec3 w = pow(abs(n) + vec3(1e-4), vec3(4.5));
  w /= max(w.x + w.y + w.z, 1e-4);
  vec4 px = tSandstonePlane(wp.zy * 0.36, wp.y);
  vec4 py = tSandstonePlane(wp.xz * 0.34, wp.y);
  vec4 pz = tSandstonePlane(wp.xy * 0.36, wp.y);
  return px * w.x + py * w.y + pz * w.z;
}

float tGgxD(float ndh, float roughness) {
  float a = max(roughness * roughness, 0.04);
  float a2 = a * a;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-4);
}

void main() {
  vec3 wp = vTerrainWorld;
  vec3 N = normalize(vTerrainNormal);
  vec3 V = normalize(cameraPosition - wp);

  // Screen-space derivative footprint LOD computed unconditionally in uniform control flow
  float foot = max(length(dFdx(wp.xz)), length(dFdy(wp.xz))) + 1e-4;
  float detailLod = 1.0 - smoothstep(0.06, 0.62, foot);

  // Non-repeating macro & micro world-space noise fields
  float macroA = tFbm(wp.xz * 0.055);
  float macroB = tHexNoise(wp.xz * 0.14);
  float microTurf = tHexNoise(wp.xz * 0.85) * 0.62 + tNoise2(wp.xz * 3.4) * 0.38;
  float edgeWarp = (macroB - 0.5) * 0.34 + (microTurf - 0.5) * 0.14;

  // Biome blend weights: vertex hints perturbed by organic world-space noise
  float pathMask = smoothstep(0.32, 0.68, vTerrainBiome.r + edgeWarp * 0.72);
  float bankMask = smoothstep(0.24, 0.66, vTerrainBiome.b + edgeWarp * 0.55);

  // Automatic geological cliff-rock mask on steep slopes AND high valley rim walls
  float slopeSteep = 1.0 - clamp(N.y, 0.0, 1.0);
  float slopeCliff = smoothstep(0.11, 0.28, slopeSteep + (macroB - 0.5) * 0.08);
  float heightCliff = smoothstep(3.35, 5.25, wp.y + (macroA - 0.5) * 1.9);
  float cliffMask = clamp(max(slopeCliff, heightCliff * smoothstep(0.03, 0.16, slopeSteep + 0.06)), 0.0, 1.0);
  // Keep terraced western high camp shelf plateau walkable grassy/earthen on its flat top
  cliffMask *= (1.0 - smoothstep(0.955, 0.992, N.y) * (1.0 - smoothstep(5.4, 6.6, wp.y)) * 0.78);

  // 1. Lush organic Deccan emerald meadow & clover ground (linear RGB)
  vec3 meadowDeep = vec3(0.028, 0.118, 0.017);
  vec3 meadowRich = vec3(0.064, 0.205, 0.026);
  vec3 meadowGold = vec3(0.135, 0.238, 0.034);
  vec3 soilSpeck  = vec3(0.105, 0.072, 0.032);
  vec3 meadowCol = mix(meadowDeep, meadowRich, smoothstep(0.22, 0.78, macroA * 0.65 + macroB * 0.35));
  meadowCol = mix(meadowCol, meadowGold, smoothstep(0.50, 0.88, macroB) * 0.58);
  meadowCol = mix(meadowCol, soilSpeck, smoothstep(0.70, 0.95, 1.0 - microTurf) * 0.22);
  meadowCol *= mix(0.84, 1.14, microTurf);

  // 2. Warm sun-baked Deccan earthen courtyard & worn dirt trails (linear RGB)
  vec2 dirtPebble = tVoronoi(wp.xz * 2.4);
  float dirtGrit = tNoise2(wp.xz * 5.2);
  vec3 earthBase = mix(vec3(0.235, 0.128, 0.052), vec3(0.375, 0.225, 0.095), macroB * 0.6 + dirtGrit * 0.4);
  vec3 earthPeb = vec3(0.46, 0.34, 0.20);
  vec3 earthCol = mix(earthBase, earthPeb, smoothstep(0.72, 0.92, 1.0 - dirtPebble.x) * 0.36 * detailLod);
  earthCol *= mix(0.86, 1.08, smoothstep(0.04, 0.22, dirtPebble.y));

  // 3. Alluvial riverbank golden sand + capillary wet darkened river pebbles (linear RGB)
  float heightAboveWater = wp.y - waterParams.x;
  float shoreWet = (1.0 - smoothstep(-0.18, 0.56, heightAboveWater)) * max(bankMask, 1.0 - smoothstep(-0.1, 0.65, heightAboveWater));
  vec2 riverStone = tVoronoi(wp.xz * 2.85 + vec2(macroB * 0.8, 0.0));
  float stoneRim = smoothstep(0.04, 0.24, riverStone.y);
  float stoneTone = tHash21(floor(wp.xz * 2.85));
  vec3 drySand = mix(vec3(0.34, 0.23, 0.105), vec3(0.48, 0.345, 0.165), microTurf);
  vec3 pebbleCol = mix(vec3(0.14, 0.125, 0.105), vec3(0.30, 0.255, 0.195), stoneTone) * mix(0.55, 1.10, stoneRim);
  vec3 bankCol = mix(drySand, pebbleCol, smoothstep(0.25, 0.85, shoreWet * 0.82 + (1.0 - stoneRim) * 0.28));
  // Capillary darkening where water saturates stones & sand
  bankCol *= mix(1.0, 0.42, shoreWet);

  // 4. World-space triplanar stratified Deccan sandstone cliff rock + mossy upward ledges
  vec4 cliffSample = tTriplanarCliff(wp, N);
  vec3 cliffCol = cliffSample.rgb;
  float ledgeMoss = smoothstep(0.48, 0.82, N.y) * smoothstep(0.36, 0.74, macroB * 0.65 + microTurf * 0.35);
  cliffCol = mix(cliffCol, meadowRich * 0.88, ledgeMoss * 0.68);

  // Compose final linear surface albedo & roughness
  vec3 groundCol = mix(meadowCol, earthCol, pathMask);
  groundCol = mix(groundCol, bankCol, bankMask);
  vec3 albedo = mix(groundCol, cliffCol, cliffMask);

  float roughness = mix(0.92, 0.86, pathMask);
  roughness = mix(roughness, mix(0.84, 0.20, shoreWet), bankMask);
  roughness = mix(roughness, mix(0.82, 0.90, ledgeMoss), cliffMask);

  // Procedural micro-normal relief (triplanar cliff strata relief + ground pebble/turf bump)
  vec3 perturbedN = N;
  if (detailLod > 0.01) {
    float eps = 0.09;
    vec3 upRef = abs(N.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(upRef, N));
    vec3 B = cross(N, T);

    float hC = mix(
      mix(microTurf * 0.55, stoneRim * 0.85, max(bankMask, pathMask * 0.5)),
      cliffSample.a * 1.45,
      cliffMask
    );
    float hT = mix(
      tNoise2((wp + T * eps).xz * 3.4) * 0.55,
      tTriplanarCliff(wp + T * eps, N).a * 1.45,
      cliffMask
    );
    float hB = mix(
      tNoise2((wp + B * eps).xz * 3.4) * 0.55,
      tTriplanarCliff(wp + B * eps, N).a * 1.45,
      cliffMask
    );
    float bumpStrength = mix(0.42, 1.65, cliffMask) * detailLod;
    perturbedN = normalize(N + (T * (hC - hT) + B * (hC - hB)) * bumpStrength);
  }

  // Real scene key sun + real PCSS contact-hardening shadows (a3d_scene + a3d_shadow)
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : sunDirFallback);
  vec3 sunRad = length(u_a3dSunColor) > 0.001 && u_a3dSunIntensity > 0.001
    ? a3dSunRadiance()
    : sunColorFallback;

  float shadow = a3dSunShadowAuto(wp, N);
  float ndl = max(dot(perturbedN, L), 0.0);

  // Energy-conserving diffuse + GGX mineral / wet-pebble specular
  vec3 H = normalize(L + V);
  float ndh = max(dot(perturbedN, H), 0.0);
  float cosV = clamp(dot(perturbedN, V), 0.02, 1.0);
  float F0 = mix(0.032, 0.055, shoreWet);
  float fresnel = F0 + (1.0 - F0) * pow(1.0 - cosV, 5.0);
  float specD = tGgxD(ndh, roughness);
  float specScale = mix(0.10, 0.72, shoreWet);
  vec3 specular = sunRad * (min(specD * fresnel * specScale, 2.2) * ndl * shadow);

  // Polarized cool-azure sky hemisphere + outdoor sky IBL bounce (matches PBR exposure, deep cool shadows!)
  vec3 hemiScene = a3dHemiLight(perturbedN);
  vec3 hemiFallback = mix(vec3(0.06, 0.08, 0.04), vec3(0.20, 0.42, 0.78), clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 hemi = length(hemiScene) > 0.001 ? hemiScene : hemiFallback;
  float upT = clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 outdoorIbl = mix(vec3(0.09, 0.11, 0.07), vec3(0.20, 0.33, 0.48), upT);
  vec3 shadowTint = mix(vec3(0.74, 0.90, 1.24), vec3(1.0), shadow);
  vec3 skyReflect = vec3(0.30, 0.54, 0.88) * fresnel * shoreWet * 0.65;

  // Soft cool-warm counter-fill matching valley-rim-fill so shadowed cliff facets stay sculpted
  vec3 rimL = normalize(vec3(0.50, 0.31, -0.81));
  float rimNdl = max(dot(perturbedN, rimL), 0.0);
  vec3 rimFill = vec3(0.14, 0.21, 0.32) * rimNdl;

  vec3 directDiffuse = (albedo / PI) * sunRad * (ndl * shadow * 1.12);
  vec3 indirect = albedo * ((hemi * 0.31830989 + outdoorIbl) * shadowTint + rimFill * 0.42);
  vec3 lit = directDiffuse + indirect + specular + skyReflect;

  // Crisp distance + far-rim aerial perspective haze (cool blue-violet mist, zero milky foreground wash)
  float dist = length(cameraPosition - wp);
  float distFog = clamp((dist - fogParams.x) / max(fogParams.y - fogParams.x, 1.0), 0.0, 1.0);
  float heightHaze = smoothstep(4.5, 16.0, wp.y) * smoothstep(32.0, 82.0, dist) * 0.26;
  float fogT = clamp(distFog * distFog * fogParams.z + heightHaze, 0.0, fogParams.w);
  lit = mix(lit, fogColor, fogT);

  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

const VALLEY_TERRAIN_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct ValleyTerrainVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) biome: vec3<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(4) a_color: vec4<f32>
) -> ValleyTerrainVertexOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: ValleyTerrainVertexOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.biome = a_color.rgb;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const VALLEY_TERRAIN_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene>
#include <a3d_shadow>

const T_PI: f32 = 3.14159265359;

fn tHash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn tHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn tNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(tHash21(i), tHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(tHash21(i + vec2<f32>(0.0, 1.0)), tHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn tFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v: f32 = 0.0;
  var a: f32 = 0.5;
  let rot = mat2x2<f32>(0.80, 0.60, -0.60, 0.80);
  for (var i: i32 = 0; i < 4; i = i + 1) {
    v = v + a * tNoise2(p);
    p = rot * p * 2.04 + vec2<f32>(17.3, 9.1);
    a = a * 0.5;
  }
  return v;
}

fn tHexNoise(p: vec2<f32>) -> f32 {
  let s = vec2<f32>(1.0, 1.7320508);
  let hC = floor(vec4<f32>(p.x, p.y, p.x - 0.5, p.y - 1.0) / vec4<f32>(s.x, s.y, s.x, s.y)) + vec4<f32>(0.5);
  let h0 = p - hC.xy * s;
  let h1 = p - (hC.zw + vec2<f32>(0.5)) * s;
  let useFirst = dot(h0, h0) < dot(h1, h1);
  let center = select(hC.zw + vec2<f32>(0.5), hC.xy, useFirst);
  let local = select(h1, h0, useFirst);
  let jitter = tHash22(center) * 6.2831853;
  let ang = jitter.x;
  let ca = cos(ang);
  let sa = sin(ang);
  let q = vec2<f32>(ca * local.x - sa * local.y, sa * local.x + ca * local.y) * 2.1 + jitter.yx * 3.7;
  let cellVal = tNoise2(q);
  let edge = 1.0 - smoothstep(0.14, 0.56, length(local));
  return mix(tNoise2(p * 1.45 + vec2<f32>(4.2, 8.7)), cellVal, edge * 0.65);
}

fn tVoronoi(p: vec2<f32>) -> vec2<f32> {
  let n = floor(p);
  let f = fract(p);
  var d1: f32 = 8.0;
  var d2: f32 = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      let o = tHash22(n + g);
      let r = g + o - f;
      let d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return vec2<f32>(sqrt(d1), sqrt(d2) - sqrt(d1));
}

fn tSandstonePlane(uv: vec2<f32>, worldY: f32) -> vec4<f32> {
  let macroWarp = tFbm(uv * 0.16) * 2.6 + tFbm(uv * 0.42) * 0.55;
  let strataCoord = worldY * 1.38 + macroWarp * 0.62;

  let bandA = sin(strataCoord * 3.1) * 0.5 + 0.5;
  let bandB = sin(strataCoord * 7.8 + 1.4) * 0.5 + 0.5;
  let bandC = smoothstep(0.76, 0.92, sin(strataCoord * 2.1 + 0.6) * 0.5 + 0.5);

  let beddingCrack = smoothstep(0.03, 0.16, abs(fract(strataCoord * 0.72) - 0.5));
  let fracCell = tVoronoi(vec2<f32>(uv.x * 0.58 + macroWarp * 0.25, strataCoord * 0.55));
  let verticalCrack = smoothstep(0.025, 0.14, fracCell.y);
  let fineGrain = tHexNoise(uv * 2.2) * 0.6 + tNoise2(uv * 6.8) * 0.4;

  let colTerra = vec3<f32>(0.42, 0.115, 0.048);
  let colOchre = vec3<f32>(0.64, 0.275, 0.098);
  let colShale = vec3<f32>(0.145, 0.044, 0.025);
  let colVein  = vec3<f32>(0.74, 0.495, 0.255);

  var rock = mix(colTerra, colOchre, bandA * 0.72 + bandB * 0.28);
  rock = mix(colShale, rock, smoothstep(0.14, 0.72, bandB * 0.65 + fineGrain * 0.35));
  rock = mix(rock, colVein, bandC * 0.42 * fineGrain);

  let crevice = min(beddingCrack, mix(0.45, 1.0, verticalCrack));
  rock = rock * (mix(0.46, 1.08, crevice) * (0.86 + 0.28 * fineGrain));

  let h = clamp((bandA * 0.42 + bandB * 0.24 + fineGrain * 0.34) * crevice, 0.0, 1.0);
  return vec4<f32>(rock, h);
}

fn tTriplanarCliff(wp: vec3<f32>, n: vec3<f32>) -> vec4<f32> {
  var w = pow(abs(n) + vec3<f32>(1e-4), vec3<f32>(4.5));
  w = w / max(w.x + w.y + w.z, 1e-4);
  let px = tSandstonePlane(wp.zy * 0.36, wp.y);
  let py = tSandstonePlane(wp.xz * 0.34, wp.y);
  let pz = tSandstonePlane(wp.xy * 0.36, wp.y);
  return px * w.x + py * w.y + pz * w.z;
}

fn tGgxD(ndh: f32, roughness: f32) -> f32 {
  let a = max(roughness * roughness, 0.04);
  let a2 = a * a;
  let d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(T_PI * d * d, 1e-4);
}

@fragment
fn fs_main(
  @builtin(position) fragPos: vec4<f32>,
  @location(0) wp: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vBiome: vec3<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - wp);

  let foot = max(length(dpdx(wp.xz)), length(dpdy(wp.xz))) + 1e-4;
  let detailLod = 1.0 - smoothstep(0.06, 0.62, foot);

  let macroA = tFbm(wp.xz * 0.055);
  let macroB = tHexNoise(wp.xz * 0.14);
  let microTurf = tHexNoise(wp.xz * 0.85) * 0.62 + tNoise2(wp.xz * 3.4) * 0.38;
  let edgeWarp = (macroB - 0.5) * 0.34 + (microTurf - 0.5) * 0.14;

  let pathMask = smoothstep(0.32, 0.68, vBiome.r + edgeWarp * 0.72);
  let bankMask = smoothstep(0.24, 0.66, vBiome.b + edgeWarp * 0.55);

  let slopeSteep = 1.0 - clamp(N.y, 0.0, 1.0);
  let slopeCliff = smoothstep(0.11, 0.28, slopeSteep + (macroB - 0.5) * 0.08);
  let heightCliff = smoothstep(3.35, 5.25, wp.y + (macroA - 0.5) * 1.9);
  var cliffMask = clamp(max(slopeCliff, heightCliff * smoothstep(0.03, 0.16, slopeSteep + 0.06)), 0.0, 1.0);
  cliffMask = cliffMask * (1.0 - smoothstep(0.955, 0.992, N.y) * (1.0 - smoothstep(5.4, 6.6, wp.y)) * 0.78);

  let meadowDeep = vec3<f32>(0.028, 0.118, 0.017);
  let meadowRich = vec3<f32>(0.064, 0.205, 0.026);
  let meadowGold = vec3<f32>(0.135, 0.238, 0.034);
  let soilSpeck  = vec3<f32>(0.105, 0.072, 0.032);
  var meadowCol = mix(meadowDeep, meadowRich, smoothstep(0.22, 0.78, macroA * 0.65 + macroB * 0.35));
  meadowCol = mix(meadowCol, meadowGold, smoothstep(0.50, 0.88, macroB) * 0.58);
  meadowCol = mix(meadowCol, soilSpeck, smoothstep(0.70, 0.95, 1.0 - microTurf) * 0.22);
  meadowCol = meadowCol * mix(0.84, 1.14, microTurf);

  let dirtPebble = tVoronoi(wp.xz * 2.4);
  let dirtGrit = tNoise2(wp.xz * 5.2);
  let earthBase = mix(vec3<f32>(0.235, 0.128, 0.052), vec3<f32>(0.375, 0.225, 0.095), macroB * 0.6 + dirtGrit * 0.4);
  let earthPeb = vec3<f32>(0.46, 0.34, 0.20);
  var earthCol = mix(earthBase, earthPeb, smoothstep(0.72, 0.92, 1.0 - dirtPebble.x) * 0.36 * detailLod);
  earthCol = earthCol * mix(0.86, 1.08, smoothstep(0.04, 0.22, dirtPebble.y));

  let heightAboveWater = wp.y - aura.u_waterParams.x;
  let shoreWet = (1.0 - smoothstep(-0.18, 0.56, heightAboveWater)) * max(bankMask, 1.0 - smoothstep(-0.1, 0.65, heightAboveWater));
  let riverStone = tVoronoi(wp.xz * 2.85 + vec2<f32>(macroB * 0.8, 0.0));
  let stoneRim = smoothstep(0.04, 0.24, riverStone.y);
  let stoneTone = tHash21(floor(wp.xz * 2.85));
  let drySand = mix(vec3<f32>(0.34, 0.23, 0.105), vec3<f32>(0.48, 0.345, 0.165), microTurf);
  let pebbleCol = mix(vec3<f32>(0.14, 0.125, 0.105), vec3<f32>(0.30, 0.255, 0.195), stoneTone) * mix(0.55, 1.10, stoneRim);
  var bankCol = mix(drySand, pebbleCol, smoothstep(0.25, 0.85, shoreWet * 0.82 + (1.0 - stoneRim) * 0.28));
  bankCol = bankCol * mix(1.0, 0.42, shoreWet);

  let cliffSample = tTriplanarCliff(wp, N);
  var cliffCol = cliffSample.rgb;
  let ledgeMoss = smoothstep(0.48, 0.82, N.y) * smoothstep(0.36, 0.74, macroB * 0.65 + microTurf * 0.35);
  cliffCol = mix(cliffCol, meadowRich * 0.88, ledgeMoss * 0.68);

  var groundCol = mix(meadowCol, earthCol, pathMask);
  groundCol = mix(groundCol, bankCol, bankMask);
  let albedo = mix(groundCol, cliffCol, cliffMask);

  var roughness = mix(0.92, 0.86, pathMask);
  roughness = mix(roughness, mix(0.84, 0.20, shoreWet), bankMask);
  roughness = mix(roughness, mix(0.82, 0.90, ledgeMoss), cliffMask);

  var perturbedN = N;
  if (detailLod > 0.01) {
    let eps: f32 = 0.09;
    let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.92);
    let T = normalize(cross(upRef, N));
    let B = cross(N, T);

    let hC = mix(
      mix(microTurf * 0.55, stoneRim * 0.85, max(bankMask, pathMask * 0.5)),
      cliffSample.a * 1.45,
      cliffMask
    );
    let hT = mix(
      tNoise2((wp + T * eps).xz * 3.4) * 0.55,
      tTriplanarCliff(wp + T * eps, N).a * 1.45,
      cliffMask
    );
    let hB = mix(
      tNoise2((wp + B * eps).xz * 3.4) * 0.55,
      tTriplanarCliff(wp + B * eps, N).a * 1.45,
      cliffMask
    );
    let bumpStrength = mix(0.42, 1.65, cliffMask) * detailLod;
    perturbedN = normalize(N + (T * (hC - hT) + B * (hC - hB)) * bumpStrength);
  }

  let hasSunDir = length(aura.u_a3dSunDirection) > 0.1;
  let L = normalize(select(aura.u_sunDirFallback, aura.u_a3dSunDirection, hasSunDir));
  let hasSunRad = length(aura.u_a3dSunColor) > 0.001 && aura.u_a3dSunIntensity > 0.001;
  let sunRad = select(aura.u_sunColorFallback, a3dSunRadiance(), hasSunRad);

  let shadow = a3dSunShadowPx(wp, N, L, fragPos.xy);
  let ndl = max(dot(perturbedN, L), 0.0);

  let H = normalize(L + V);
  let ndh = max(dot(perturbedN, H), 0.0);
  let cosV = clamp(dot(perturbedN, V), 0.02, 1.0);
  let F0 = mix(0.032, 0.055, shoreWet);
  let fresnel = F0 + (1.0 - F0) * pow(max(1.0 - cosV, 0.0), 5.0);
  let specD = tGgxD(ndh, roughness);
  let specScale = mix(0.10, 0.72, shoreWet);
  let specular = sunRad * (min(specD * fresnel * specScale, 2.2) * ndl * shadow);

  let hemiScene = a3dHemiLight(perturbedN);
  let hemiFallback = mix(vec3<f32>(0.06, 0.08, 0.04), vec3<f32>(0.20, 0.42, 0.78), clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0));
  let hemi = select(hemiFallback, hemiScene, length(hemiScene) > 0.001);
  let upT = clamp(perturbedN.y * 0.5 + 0.5, 0.0, 1.0);
  let outdoorIbl = mix(vec3<f32>(0.09, 0.11, 0.07), vec3<f32>(0.20, 0.33, 0.48), upT);
  let shadowTint = mix(vec3<f32>(0.74, 0.90, 1.24), vec3<f32>(1.0), shadow);
  let skyReflect = vec3<f32>(0.30, 0.54, 0.88) * fresnel * shoreWet * 0.65;

  let rimL = normalize(vec3<f32>(0.50, 0.31, -0.81));
  let rimNdl = max(dot(perturbedN, rimL), 0.0);
  let rimFill = vec3<f32>(0.14, 0.21, 0.32) * rimNdl;

  let directDiffuse = (albedo / T_PI) * sunRad * (ndl * shadow * 1.12);
  let indirect = albedo * ((hemi * 0.31830989 + outdoorIbl) * shadowTint + rimFill * 0.42);
  var lit = directDiffuse + indirect + specular + skyReflect;

  let dist = length(aura.u_cameraPosition - wp);
  let distFog = clamp((dist - aura.u_fogParams.x) / max(aura.u_fogParams.y - aura.u_fogParams.x, 1.0), 0.0, 1.0);
  let heightHaze = smoothstep(4.5, 16.0, wp.y) * smoothstep(32.0, 82.0, dist) * 0.26;
  let fogT = clamp(distFog * distFog * aura.u_fogParams.z + heightHaze, 0.0, aura.u_fogParams.w);
  lit = mix(lit, aura.u_fogColor, fogT);

  return vec4<f32>(max(lit, vec3<f32>(0.0)), 1.0);
}`;

/**
 * Paired GLSL + WGSL world-space triplanar + multi-octave hex-noise stratified Deccan valley terrain material.
 */
export function buildValleyTerrainMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: {
      vertex: VALLEY_TERRAIN_VERTEX_GLSL,
      fragment: VALLEY_TERRAIN_FRAGMENT_GLSL
    },
    wgsl: {
      vertex: VALLEY_TERRAIN_VERTEX_WGSL,
      fragment: VALLEY_TERRAIN_FRAGMENT_WGSL
    },
    uniforms: {
      waterParams: { type: "vec4", value: [VALLEY_WATER_Y, 0.56, 0, 0] },
      sunDirFallback: { type: "vec3", value: [...VALLEY_SUN_DIR] },
      sunColorFallback: { type: "color3", value: [4.15, 3.22, 1.98] },
      fogColor: { type: "color3", value: [0.35, 0.52, 0.78] },
      // [near, far, distMaxOpacity, totalMaxOpacity]
      fogParams: { type: "vec4", value: [54, 210, 0.34, 0.44] }
    },
    receiveShadow: true,
    fog: false
  });
}
