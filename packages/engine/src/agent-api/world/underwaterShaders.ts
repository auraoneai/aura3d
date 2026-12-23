/**
 * Paired GLSL ES 3.00 + WGSL `material.custom` stages that `world.waterfallVolumetric` and `world.underwater` mount
 * with `scene().add(...)`. Imported only by `underwaterAndOcean.ts`, so scenes without these builders pay nothing.
 *
 * GLSL uses the custom-material prelude (`uTime`, `cameraPosition`, `modelMatrix`, `viewMatrix`, `projectionMatrix`,
 * `instanceMatrix`, authored uniforms by their key). WGSL reads the same values from `aura.u_<name>`.
 *
 * The waterfall volume and the camera-facing particles are built with `sceneDepth: true` and read the opaque depth
 * snapshot through `a3d_scene_depth`: the volume march stops at opaque geometry and fades over `depthSoftFade` metres
 * (`u_volumetricFlags.w`) in front of it, and particles fade out over `A3D_PARTICLE_SOFT_DEPTH` metres where they meet a surface.
 */

/* ------------------------------------------------------------------------ */
/* Shared WGSL helpers                                                       */
/* ------------------------------------------------------------------------- */

const WGSL_RASTER = /* wgsl */ `override a3dZeroToOneProjection: bool = false;
fn a3dUwRaster(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}`;

const WGSL_INSTANCE_INPUTS = /* wgsl */ `  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>`;

/** Underwater distance fog, applied only while the camera is below `waterLevel`. */
const GLSL_FOG = /* glsl */ `
vec3 a3dUwFog(vec3 col, vec3 worldPos) {
  if (cameraPosition.y >= waterLevel || fogParams.w <= 0.0) return col;
  float d = length(worldPos - cameraPosition);
  float f = 1.0 - exp(-d * fogParams.w);
  return mix(col, fogParams.rgb, clamp(f, 0.0, 1.0));
}`;

const WGSL_FOG = /* wgsl */ `
fn a3dUwFog(col: vec3<f32>, worldPos: vec3<f32>) -> vec3<f32> {
  if (aura.u_cameraPosition.y >= aura.u_waterLevel || aura.u_fogParams.w <= 0.0) { return col; }
  let d = length(worldPos - aura.u_cameraPosition);
  let f = 1.0 - exp(-d * aura.u_fogParams.w);
  return mix(col, aura.u_fogParams.rgb, clamp(f, 0.0, 1.0));
}`;

/* ------------------------------------------------------------------------ */
/* 1. Volumetric waterfall (raymarched box proxy)                            */
/* ------------------------------------------------------------------------- */

export const WATERFALL_VOLUME_VERTEX_GLSL = /* glsl */ `
out vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const GLSL_WATERFALL_DENSITY = /* glsl */ `
float a3dWfSmooth(float e0, float e1, float x) {
  float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float a3dWfHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float a3dWfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(a3dWfHash(i), a3dWfHash(i + vec2(1.0, 0.0)), f.x), mix(a3dWfHash(i + vec2(0.0, 1.0)), a3dWfHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Falling strands, mean about 0.47. Rows are spaced by fall time (sqrt of the drop), so water stretches as it speeds up.
// Aperiodic noise at unrelated scales: strands never line up into a lattice the way crossed sine waves do.
float a3dWfStrands(vec3 p, float drop, float t) {
  float fall = t * volumeBounds.w;
  float row = sqrt(max(drop, 0.0) + 0.05) * volumeBounds.y;
  float sheet = a3dWfNoise(vec2(p.x * 0.9 + 3.7, row * 0.22 - fall * 0.9));
  float x = p.x + (sheet - 0.5) * 0.5 + p.z * 0.12;
  float strands = a3dWfNoise(vec2(x * 3.7, row * 0.38 - fall * 1.9)) * 0.58 + a3dWfNoise(vec2(x * 9.1 + 17.3, row * 0.71 - fall * 2.9)) * 0.42;
  return mix(0.1, 0.95, a3dWfSmooth(0.24, 0.78, strands)) * (0.62 + 0.68 * sheet);
}
// Same analytic field as VolumetricWaterfallSystem.evaluateBacklitSpraySample with falling strands in place of its
// ripple; detail = false uses the strands' mean (the self-shadow march, where they would blur out).
vec2 a3dWfDensity(vec3 p, float t, bool detail) {
  float u = p.x / volumeBounds.x + 0.5;
  float v = p.y / volumeBounds.y;
  float w = p.z / volumeBounds.z;
  if (u < 0.0 || u > 1.0 || v < 0.0 || v > 1.0 || w < 0.0 || w > 1.0) return vec2(0.0);
  float drop = 1.0 - v;
  float centerZ = 0.22 + 0.42 * sqrt(max(drop, 0.0));
  float edgeX = a3dWfSmooth(0.0, 0.16, u) * (1.0 - a3dWfSmooth(0.84, 1.0, u));
  float dz = (w - centerZ) / 0.18;
  float core = exp(-dz * dz) * edgeX;
  float dm = (w - 0.55) / 0.42;
  float plume = volumetricFlags.x * (1.0 - a3dWfSmooth(0.0, 0.42, v)) * exp(-dm * dm) * edgeX;
  float strands = detail && core > 0.004 ? a3dWfStrands(p, drop, t) : 0.47;
  float density = max(0.0, (core * strands + plume * 0.75) * scatterParams.x);
  return vec2(density, core);
}`;

export const WATERFALL_VOLUME_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorld;
out vec4 outColor;
#define A3D_WF_LIGHT_STEPS 4.0
#define A3D_WF_SOFT_DEPTH max(volumetricFlags.w, 0.05)
${GLSL_WATERFALL_DENSITY}
void main() {
  mat3 m = mat3(modelMatrix);
  float s2 = max(dot(m[0], m[0]), 1e-8);
  mat3 toObj = transpose(m) / s2;
  vec3 ro = toObj * (cameraPosition - modelMatrix[3].xyz);
  vec3 rd = normalize(toObj * normalize(vWorld - cameraPosition));
  vec3 bmin = vec3(-0.5 * volumeBounds.x, 0.0, 0.0);
  vec3 bmax = vec3(0.5 * volumeBounds.x, volumeBounds.y, volumeBounds.z);
  vec3 inv = 1.0 / (rd + sign(rd) * 1e-6 + vec3(1e-7));
  vec3 t0 = (bmin - ro) * inv;
  vec3 t1 = (bmax - ro) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tNear = max(max(max(tmin.x, tmin.y), tmin.z), 0.0);
  float tFar = min(min(tmax.x, tmax.y), tmax.z);
  if (tFar <= tNear) discard;
  float steps = clamp(scatterParams.z, 8.0, 48.0);
  float dt = (tFar - tNear) / steps;
  vec3 L = normalize(sunDir);
  vec3 V = rd;
  float g = clamp(scatterParams.y, -0.95, 0.95);
  float cosT = dot(V, L);
  float hg = (1.0 - g * g) / (12.566371 * pow(max(1.0 + g * g - 2.0 * g * cosT, 0.01), 1.5));
  float phaseGain = volumetricFlags.y > 0.5 ? mix(0.25, hg * 3.8, 0.85) : 0.35;
  // Self-shadow: march the density toward the sun from each lit sample (object space, a few steps across the volume).
  vec3 Lo = normalize(toObj * L);
  float lightStep = 0.6 * min(min(volumeBounds.x, volumeBounds.y), max(volumeBounds.z, 0.25)) / A3D_WF_LIGHT_STEPS;
  float sceneDist = a3dSceneLinearDepth(gl_FragCoord.xy);
  float T = 1.0;
  vec3 accum = vec3(0.0);
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  for (int i = 0; i < 48; i++) {
    if (float(i) >= steps) break;
    vec3 p = ro + rd * (tNear + (float(i) + jitter) * dt);
    // Opaque geometry inside the volume ends the march; samples just in front of it fade (soft intersection).
    float behind = sceneDist - a3dViewDepth((modelMatrix * vec4(p, 1.0)).xyz);
    if (behind <= 0.0) break;
    vec2 dc = a3dWfDensity(p, uTime, true);
    float dens = dc.x * clamp(behind / A3D_WF_SOFT_DEPTH, 0.0, 1.0);
    if (dens <= 1e-4) continue;
    float a = 1.0 - exp(-dens * 1.15 * dt * 2.0);
    float shadowFactor = 1.0;
    if (volumetricFlags.z > 0.5) {
      float od = 0.0;
      for (int k = 1; k <= int(A3D_WF_LIGHT_STEPS); k++) od += a3dWfDensity(p + Lo * (lightStep * float(k)), uTime, false).x;
      shadowFactor = 0.18 + 0.82 * exp(-od * lightStep * 2.3);
    }
    float hFrac = clamp(p.y / volumeBounds.y, 0.0, 1.0);
    vec3 body = mix(foamColor, waterColor, clamp(dc.y * 0.65 + hFrac * 0.25, 0.0, 1.0));
    vec3 light = sunColor * (0.42 + phaseGain) * shadowFactor + skyColor * 0.35;
    vec3 c = mix(body, mistTint, clamp(1.0 - dc.y, 0.0, 1.0) * 0.6) * light;
    accum += T * a * c;
    T *= 1.0 - a;
    if (T < 0.02) break;
  }
  float alpha = clamp(1.0 - T, 0.0, 0.96);
  if (alpha < 0.01) discard;
  outColor = vec4(accum / max(1.0 - T, 1e-3), alpha);
}`;

export const WATERFALL_VOLUME_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER}
struct WfOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> WfOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: WfOut;
  out.vWorld = wp.xyz;
  out.position = a3dUwRaster(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`;

export const WATERFALL_VOLUME_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene_depth>
const A3D_WF_LIGHT_STEPS: f32 = 4.0;
fn a3dWfSmooth(e0: f32, e1: f32, x: f32) -> f32 {
  let t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
fn a3dWfHash(p: vec2<f32>) -> f32 {
  var q = fract(p.xyx * vec3<f32>(0.1031, 0.1030, 0.0973));
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.x + q.y) * q.z);
}
fn a3dWfNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = p - i;
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(a3dWfHash(i), a3dWfHash(i + vec2<f32>(1.0, 0.0)), f.x), mix(a3dWfHash(i + vec2<f32>(0.0, 1.0)), a3dWfHash(i + vec2<f32>(1.0, 1.0)), f.x), f.y);
}
fn a3dWfStrands(p: vec3<f32>, drop: f32, t: f32) -> f32 {
  let fall = t * aura.u_volumeBounds.w;
  let row = sqrt(max(drop, 0.0) + 0.05) * aura.u_volumeBounds.y;
  let sheet = a3dWfNoise(vec2<f32>(p.x * 0.9 + 3.7, row * 0.22 - fall * 0.9));
  let x = p.x + (sheet - 0.5) * 0.5 + p.z * 0.12;
  let strands = a3dWfNoise(vec2<f32>(x * 3.7, row * 0.38 - fall * 1.9)) * 0.58 + a3dWfNoise(vec2<f32>(x * 9.1 + 17.3, row * 0.71 - fall * 2.9)) * 0.42;
  return mix(0.1, 0.95, a3dWfSmooth(0.24, 0.78, strands)) * (0.62 + 0.68 * sheet);
}
fn a3dWfDensity(p: vec3<f32>, t: f32, detail: bool) -> vec2<f32> {
  let vb = aura.u_volumeBounds;
  let u = p.x / vb.x + 0.5;
  let v = p.y / vb.y;
  let w = p.z / vb.z;
  if (u < 0.0 || u > 1.0 || v < 0.0 || v > 1.0 || w < 0.0 || w > 1.0) { return vec2<f32>(0.0); }
  let drop = 1.0 - v;
  let centerZ = 0.22 + 0.42 * sqrt(max(drop, 0.0));
  let edgeX = a3dWfSmooth(0.0, 0.16, u) * (1.0 - a3dWfSmooth(0.84, 1.0, u));
  let dz = (w - centerZ) / 0.18;
  let core = exp(-dz * dz) * edgeX;
  let dm = (w - 0.55) / 0.42;
  let plume = aura.u_volumetricFlags.x * (1.0 - a3dWfSmooth(0.0, 0.42, v)) * exp(-dm * dm) * edgeX;
  var strands: f32 = 0.47;
  if (detail && core > 0.004) { strands = a3dWfStrands(p, drop, t); }
  let density = max(0.0, (core * strands + plume * 0.75) * aura.u_scatterParams.x);
  return vec2<f32>(density, core);
}
@fragment fn fs_main(@builtin(position) fragPos: vec4<f32>, @location(0) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let mm = aura.u_modelMatrix;
  let m = mat3x3<f32>(mm[0].xyz, mm[1].xyz, mm[2].xyz);
  let s2 = max(dot(m[0], m[0]), 1e-8);
  let toObj = transpose(m) * (1.0 / s2);
  let ro = toObj * (aura.u_cameraPosition - mm[3].xyz);
  let rd = normalize(toObj * normalize(vWorld - aura.u_cameraPosition));
  let vb = aura.u_volumeBounds;
  let bmin = vec3<f32>(-0.5 * vb.x, 0.0, 0.0);
  let bmax = vec3<f32>(0.5 * vb.x, vb.y, vb.z);
  let inv = vec3<f32>(1.0) / (rd + sign(rd) * 1e-6 + vec3<f32>(1e-7));
  let t0 = (bmin - ro) * inv;
  let t1 = (bmax - ro) * inv;
  let tmin = min(t0, t1);
  let tmax = max(t0, t1);
  let tNear = max(max(max(tmin.x, tmin.y), tmin.z), 0.0);
  let tFar = min(min(tmax.x, tmax.y), tmax.z);
  if (tFar <= tNear) { discard; }
  let steps = clamp(aura.u_scatterParams.z, 8.0, 48.0);
  let dt = (tFar - tNear) / steps;
  let L = normalize(aura.u_sunDir);
  let g = clamp(aura.u_scatterParams.y, -0.95, 0.95);
  let cosT = dot(rd, L);
  let hg = (1.0 - g * g) / (12.566371 * pow(max(1.0 + g * g - 2.0 * g * cosT, 0.01), 1.5));
  let phaseGain = select(0.35, mix(0.25, hg * 3.8, 0.85), aura.u_volumetricFlags.y > 0.5);
  let Lo = normalize(toObj * L);
  let lightStep = 0.6 * min(min(vb.x, vb.y), max(vb.z, 0.25)) / A3D_WF_LIGHT_STEPS;
  let sceneDist = a3dSceneLinearDepth(fragPos.xy);
  var T: f32 = 1.0;
  var accum = vec3<f32>(0.0);
  let jitter = fract(sin(dot(fragPos.xy, vec2<f32>(12.9898, 78.233))) * 43758.5453);
  for (var i: i32 = 0; i < 48; i = i + 1) {
    if (f32(i) >= steps) { break; }
    let p = ro + rd * (tNear + (f32(i) + jitter) * dt);
    let behind = sceneDist - a3dViewDepth((mm * vec4<f32>(p, 1.0)).xyz);
    if (behind <= 0.0) { break; }
    let dc = a3dWfDensity(p, aura.u_time, true);
    let dens = dc.x * clamp(behind / max(aura.u_volumetricFlags.w, 0.05), 0.0, 1.0);
    if (dens <= 1e-4) { continue; }
    let a = 1.0 - exp(-dens * 1.15 * dt * 2.0);
    var shadowFactor: f32 = 1.0;
    if (aura.u_volumetricFlags.z > 0.5) {
      var od: f32 = 0.0;
      for (var k: i32 = 1; k <= i32(A3D_WF_LIGHT_STEPS); k = k + 1) {
        od = od + a3dWfDensity(p + Lo * (lightStep * f32(k)), aura.u_time, false).x;
      }
      shadowFactor = 0.18 + 0.82 * exp(-od * lightStep * 2.3);
    }
    let hFrac = clamp(p.y / vb.y, 0.0, 1.0);
    let body = mix(aura.u_foamColor, aura.u_waterColor, clamp(dc.y * 0.65 + hFrac * 0.25, 0.0, 1.0));
    let light = aura.u_sunColor * (0.42 + phaseGain) * shadowFactor + aura.u_skyColor * 0.35;
    let c = mix(body, aura.u_mistTint, clamp(1.0 - dc.y, 0.0, 1.0) * 0.6) * light;
    accum = accum + T * a * c;
    T = T * (1.0 - a);
    if (T < 0.02) { break; }
  }
  let alpha = clamp(1.0 - T, 0.0, 0.96);
  if (alpha < 0.01) { discard; }
  return vec4<f32>(accum / max(1.0 - T, 1e-3), alpha);
}`;

/* ------------------------------------------------------------------------ */
/* 2. Camera-facing animated particles (waterfall spray, bubbles, plankton)  */
/* ------------------------------------------------------------------------- */
// motion = (mode, speed, span, spread): mode 0 = spray rising and spreading from the plunge pool,
// 1 = bubbles rising to the surface and wrapping, 2 = plankton drifting in place.

export const PARTICLE_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out float vFade;
out vec3 vWorld;
float a3dUwHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  mat4 inst = instanceMatrix;
  vec3 base = (modelMatrix * vec4(inst[3].xyz, 1.0)).xyz;
  float size = length(inst[0].xyz);
  float seed = a3dUwHash(inst[3].xyz);
  float seed2 = a3dUwHash(inst[3].zxy + 1.7);
  float mode = motion.x;
  vec3 center = base;
  float fade = 1.0;
  float grow = 1.0;
  if (mode < 0.5) {
    float life = fract(uTime * motion.y * 0.35 + seed);
    float ang = seed2 * 6.2831853;
    vec2 dir = vec2(cos(ang), sin(ang));
    center += vec3(dir.x * motion.w * life, motion.z * (life * 1.6 - life * life), dir.y * motion.w * life * 0.6);
    fade = smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.55, 1.0, life));
    grow = 0.5 + 1.6 * life;
  } else if (mode < 1.5) {
    float life = fract(uTime * motion.y / max(motion.z, 0.1) + seed);
    center.y += life * motion.z;
    center.x += sin(uTime * 3.1 + seed * 40.0) * 0.08 * motion.w;
    center.z += cos(uTime * 2.7 + seed2 * 40.0) * 0.08 * motion.w;
    fade = smoothstep(0.0, 0.05, life) * (1.0 - smoothstep(0.92, 1.0, life));
    grow = 0.8 + 0.4 * life;
  } else {
    float t = uTime * motion.y;
    center += vec3(sin(t + seed * 30.0), sin(t * 0.7 + seed2 * 30.0) * 0.5, cos(t * 0.8 + seed * 17.0)) * motion.w;
    fade = 0.55 + 0.45 * sin(uTime * 1.3 + seed2 * 20.0);
  }
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec2 corner = uv * 2.0 - 1.0;
  vec3 wp = center + (right * corner.x + up * corner.y) * size * grow;
  vUv = uv;
  vFade = fade;
  vWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

export const PARTICLE_FRAGMENT_GLSL = /* glsl */ `
#define A3D_PARTICLE_SOFT_DEPTH 0.35
in vec2 vUv;
in float vFade;
in vec3 vWorld;
out vec4 outColor;
${GLSL_FOG}
void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c);
  if (r > 1.0) discard;
  float a;
  vec3 col = tint.rgb;
  if (motion.x > 0.5 && motion.x < 1.5) {
    float ring = smoothstep(0.62, 0.86, r) * (1.0 - smoothstep(0.9, 1.0, r));
    float glint = smoothstep(0.28, 0.0, length(c - vec2(-0.32, 0.36)));
    a = ring * 0.85 + glint * 0.9 + 0.08;
    col += vec3(glint * 0.6);
  } else {
    a = pow(1.0 - r, 1.6);
  }
  a *= tint.a * vFade * a3dSoftDepthFade(gl_FragCoord.xy, vWorld, A3D_PARTICLE_SOFT_DEPTH);
  if (a < 0.003) discard;
  outColor = vec4(a3dUwFog(col, vWorld), a);
}`;

export const PARTICLE_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER}
struct UwParticleOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vFade: f32,
  @location(2) vWorld: vec3<f32>,
};
fn a3dUwHash(p: vec3<f32>) -> f32 { return fract(sin(dot(p, vec3<f32>(12.9898, 78.233, 37.719))) * 43758.5453); }
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
${WGSL_INSTANCE_INPUTS}
) -> UwParticleOut {
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let base = (aura.u_modelMatrix * vec4<f32>(inst[3].xyz, 1.0)).xyz;
  let size = length(inst[0].xyz);
  let seed = a3dUwHash(inst[3].xyz);
  let seed2 = a3dUwHash(inst[3].zxy + vec3<f32>(1.7));
  let mo = aura.u_motion;
  let t = aura.u_time;
  var center = base;
  var fade: f32 = 1.0;
  var grow: f32 = 1.0;
  if (mo.x < 0.5) {
    let life = fract(t * mo.y * 0.35 + seed);
    let ang = seed2 * 6.2831853;
    let dir = vec2<f32>(cos(ang), sin(ang));
    center = center + vec3<f32>(dir.x * mo.w * life, mo.z * (life * 1.6 - life * life), dir.y * mo.w * life * 0.6);
    fade = smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.55, 1.0, life));
    grow = 0.5 + 1.6 * life;
  } else if (mo.x < 1.5) {
    let life = fract(t * mo.y / max(mo.z, 0.1) + seed);
    center = center + vec3<f32>(sin(t * 3.1 + seed * 40.0) * 0.08 * mo.w, life * mo.z, cos(t * 2.7 + seed2 * 40.0) * 0.08 * mo.w);
    fade = smoothstep(0.0, 0.05, life) * (1.0 - smoothstep(0.92, 1.0, life));
    grow = 0.8 + 0.4 * life;
  } else {
    let tt = t * mo.y;
    center = center + vec3<f32>(sin(tt + seed * 30.0), sin(tt * 0.7 + seed2 * 30.0) * 0.5, cos(tt * 0.8 + seed * 17.0)) * mo.w;
    fade = 0.55 + 0.45 * sin(t * 1.3 + seed2 * 20.0);
  }
  let vm = aura.u_viewMatrix;
  let right = vec3<f32>(vm[0][0], vm[1][0], vm[2][0]);
  let up = vec3<f32>(vm[0][1], vm[1][1], vm[2][1]);
  let corner = a_uv * 2.0 - vec2<f32>(1.0);
  let wp = center + (right * corner.x + up * corner.y) * size * grow + a_position * 0.0;
  var out: UwParticleOut;
  out.vUv = a_uv;
  out.vFade = fade;
  out.vWorld = wp;
  out.position = a3dUwRaster(aura.u_projectionMatrix * vm * vec4<f32>(wp, 1.0));
  return out;
}`;

export const PARTICLE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene_depth>
${WGSL_FOG}
const A3D_PARTICLE_SOFT_DEPTH: f32 = 0.35;
@fragment fn fs_main(@builtin(position) fragPos: vec4<f32>, @location(0) vUv: vec2<f32>, @location(1) vFade: f32, @location(2) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let c = vUv * 2.0 - vec2<f32>(1.0);
  let r = length(c);
  if (r > 1.0) { discard; }
  var a: f32;
  var col = aura.u_tint.rgb;
  let mode = aura.u_motion.x;
  if (mode > 0.5 && mode < 1.5) {
    let ring = smoothstep(0.62, 0.86, r) * (1.0 - smoothstep(0.9, 1.0, r));
    let glint = smoothstep(0.28, 0.0, length(c - vec2<f32>(-0.32, 0.36)));
    a = ring * 0.85 + glint * 0.9 + 0.08;
    col = col + vec3<f32>(glint * 0.6);
  } else {
    a = pow(max(1.0 - r, 0.0), 1.6);
  }
  a = a * aura.u_tint.a * vFade * a3dSoftDepthFade(fragPos.xy, vWorld, A3D_PARTICLE_SOFT_DEPTH);
  if (a < 0.003) { discard; }
  return vec4<f32>(a3dUwFog(col, vWorld), a);
}`;

/* ------------------------------------------------------------------------ */
/* 3. Plunge-pool foam disc                                                  */
/* ------------------------------------------------------------------------- */

export const FOAM_VERTEX_GLSL = /* glsl */ `
out vec2 vLocal;
out vec3 vWorld;
void main() {
  vLocal = position.xz;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const FOAM_FRAGMENT_GLSL = /* glsl */ `
in vec2 vLocal;
in vec3 vWorld;
out vec4 outColor;
float a3dFoamHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float a3dFoamNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(a3dFoamHash(i), a3dFoamHash(i + vec2(1.0, 0.0)), w.x), mix(a3dFoamHash(i + vec2(0.0, 1.0)), a3dFoamHash(i + vec2(1.0, 1.0)), w.x), w.y);
}
// Ridged octaves, each turned about 37 degrees so no lattice direction shows: lacy cells of foam.
float a3dFoamCells(vec2 p) {
  float sum = 0.0, weight = 0.5;
  for (int k = 0; k < 4; k++) {
    sum += weight * (1.0 - abs(2.0 * a3dFoamNoise(p) - 1.0));
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + 17.3;
    weight *= 0.5;
  }
  return sum;
}
void main() {
  float r = length(vLocal) / max(foamParams.x, 1e-3);
  if (r > 1.0) discard;
  float t = uTime * foamParams.y;
  // Foam drifts outward: two copies half a cycle apart, each faded out while it resets.
  vec2 outward = vLocal / (length(vLocal) + 1.5) * 1.4;
  float c0 = fract(t * 0.35), c1 = fract(t * 0.35 + 0.5);
  float cells = mix(a3dFoamCells((vLocal - outward * c0) * 1.9), a3dFoamCells((vLocal - outward * c1) * 1.9 + 41.7), abs(2.0 * c0 - 1.0));
  // Solid white under the falling water, opening into streaks and lace toward the rim.
  float n = smoothstep(0.18 + 0.5 * r, 0.42 + 0.48 * r, cells);
  float edge = 1.0 - smoothstep(0.55, 1.0, r);
  float a = (0.25 + 0.75 * n) * edge * foamParams.z;
  vec3 col = mix(waterColor, foamColor, n * edge) * (sunColor * 0.9 + skyColor * 0.4);
  if (a < 0.01) discard;
  outColor = vec4(col, a);
}`;

export const FOAM_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER}
struct FoamOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vLocal: vec2<f32>,
  @location(1) vWorld: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> FoamOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: FoamOut;
  out.vLocal = a_position.xz;
  out.vWorld = wp.xyz;
  out.position = a3dUwRaster(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`;

export const FOAM_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
fn a3dFoamHash(p: vec2<f32>) -> f32 {
  var q = fract(p.xyx * 0.1031);
  q = q + dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn a3dFoamNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(a3dFoamHash(i), a3dFoamHash(i + vec2<f32>(1.0, 0.0)), w.x), mix(a3dFoamHash(i + vec2<f32>(0.0, 1.0)), a3dFoamHash(i + vec2<f32>(1.0, 1.0)), w.x), w.y);
}
fn a3dFoamCells(start: vec2<f32>) -> f32 {
  var p = start;
  var sum = 0.0;
  var weight = 0.5;
  for (var k = 0; k < 4; k = k + 1) {
    sum = sum + weight * (1.0 - abs(2.0 * a3dFoamNoise(p) - 1.0));
    p = mat2x2<f32>(0.8, 0.6, -0.6, 0.8) * p * 2.03 + vec2<f32>(17.3);
    weight = weight * 0.5;
  }
  return sum;
}
@fragment fn fs_main(@location(0) vLocal: vec2<f32>, @location(1) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let fp = aura.u_foamParams;
  let r = length(vLocal) / max(fp.x, 1e-3);
  if (r > 1.0) { discard; }
  let t = aura.u_time * fp.y;
  let outward = vLocal / (length(vLocal) + 1.5) * 1.4;
  let c0 = fract(t * 0.35);
  let c1 = fract(t * 0.35 + 0.5);
  let cells = mix(a3dFoamCells((vLocal - outward * c0) * 1.9), a3dFoamCells((vLocal - outward * c1) * 1.9 + vec2<f32>(41.7)), abs(2.0 * c0 - 1.0));
  let n = smoothstep(0.18 + 0.5 * r, 0.42 + 0.48 * r, cells);
  let edge = 1.0 - smoothstep(0.55, 1.0, r);
  let a = (0.25 + 0.75 * n) * edge * fp.z;
  let col = mix(aura.u_waterColor, aura.u_foamColor, n * edge) * (aura.u_sunColor * 0.9 + aura.u_skyColor * 0.4);
  if (a < 0.01) { discard; }
  return vec4<f32>(col + vWorld * 0.0, a);
}`;

/* ------------------------------------------------------------------------ */
/* 4. Seabed with animated caustics, depth absorption and underwater fog     */
/* ------------------------------------------------------------------------- */

export const SEABED_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const GLSL_CAUSTICS = /* glsl */ `
float a3dCaustic(vec2 p, float t) {
  vec2 q = p;
  float c = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i) + 1.0;
    q = vec2(q.x + 0.6 * sin(q.y * 1.3 + t * 0.9 * fi), q.y + 0.6 * cos(q.x * 1.1 - t * 0.7 * fi));
    c += 1.0 / max(abs(sin(q.x * 2.1) * cos(q.y * 2.3)) * 9.0 + 0.6, 0.05);
  }
  return clamp(c / 3.0 - 0.45, 0.0, 2.5);
}`;

export const SEABED_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
${GLSL_FOG}
${GLSL_CAUSTICS}
void main() {
  vec3 N = normalize(vNormal);
  vec3 L = normalize(sunDir);
  float depth = max(waterLevel - vWorld.y, 0.0);
  vec3 trans = exp(-absorption * depth);
  float ripple = 0.5 + 0.5 * sin(vWorld.x * 0.9 + sin(vWorld.z * 0.7) * 2.0);
  vec3 sand = mix(sandColor * 0.75, sandColor, ripple);
  float ndl = clamp(dot(N, L), 0.0, 1.0);
  float caustic = a3dCaustic(vWorld.xz * causticParams.y, uTime * causticParams.z) * causticParams.x;
  float sx = (vWorld.x + vWorld.z * 0.35) * 0.18 + uTime * 0.05;
  float rays = pow(0.5 + 0.5 * sin(sx * 6.2831853) * sin(sx * 2.7 + 1.3), 4.0) * causticParams.w;
  vec3 direct = sunColor * trans * (ndl * (1.0 + caustic) + rays * 0.35);
  vec3 ambient = fogParams.rgb * 0.55 + vec3(0.02, 0.05, 0.06);
  vec3 col = sand * (direct + ambient);
  outColor = vec4(a3dUwFog(col, vWorld), 1.0);
}`;

export const SEABED_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER}
struct SeabedOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> SeabedOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: SeabedOut;
  out.vWorld = wp.xyz;
  out.vNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.position = a3dUwRaster(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`;

const WGSL_CAUSTICS = /* wgsl */ `
fn a3dCaustic(p: vec2<f32>, t: f32) -> f32 {
  var q = p;
  var c: f32 = 0.0;
  for (var i: i32 = 0; i < 3; i = i + 1) {
    let fi = f32(i) + 1.0;
    q = vec2<f32>(q.x + 0.6 * sin(q.y * 1.3 + t * 0.9 * fi), q.y + 0.6 * cos(q.x * 1.1 - t * 0.7 * fi));
    c = c + 1.0 / max(abs(sin(q.x * 2.1) * cos(q.y * 2.3)) * 9.0 + 0.6, 0.05);
  }
  return clamp(c / 3.0 - 0.45, 0.0, 2.5);
}`;

export const SEABED_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_FOG}
${WGSL_CAUSTICS}
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vNormal: vec3<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let L = normalize(aura.u_sunDir);
  let depth = max(aura.u_waterLevel - vWorld.y, 0.0);
  let trans = exp(-aura.u_absorption * depth);
  let ripple = 0.5 + 0.5 * sin(vWorld.x * 0.9 + sin(vWorld.z * 0.7) * 2.0);
  let sand = mix(aura.u_sandColor * 0.75, aura.u_sandColor, ripple);
  let ndl = clamp(dot(N, L), 0.0, 1.0);
  let cp = aura.u_causticParams;
  let caustic = a3dCaustic(vWorld.xz * cp.y, aura.u_time * cp.z) * cp.x;
  let sx = (vWorld.x + vWorld.z * 0.35) * 0.18 + aura.u_time * 0.05;
  let rays = pow(max(0.5 + 0.5 * sin(sx * 6.2831853) * sin(sx * 2.7 + 1.3), 0.0), 4.0) * cp.w;
  let direct = aura.u_sunColor * trans * (ndl * (1.0 + caustic) + rays * 0.35);
  let ambient = aura.u_fogParams.rgb * 0.55 + vec3<f32>(0.02, 0.05, 0.06);
  let col = sand * (direct + ambient);
  return vec4<f32>(a3dUwFog(col, vWorld), 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* 5. Kelp strands (instanced, wind/current sway in the vertex stage)        */
/* ------------------------------------------------------------------------- */
// Unit strand geometry: y in [0, 1]; instance scale = (frond width, height, frond width).

export const KELP_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vWorld;
out vec3 vNormal;
out float vHeight;
float a3dUwHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  mat4 inst = instanceMatrix;
  vec4 wp = modelMatrix * inst * vec4(position, 1.0);
  float h = clamp(position.y, 0.0, 1.0);
  float phase = a3dUwHash(inst[3].xyz) * 6.2831853;
  float strandH = length(inst[1].xyz);
  float sway = sin(uTime * swayParams.y + phase + h * 2.4) * swayParams.x * h * h * strandH * 0.18;
  float sway2 = cos(uTime * swayParams.y * 0.73 + phase * 1.3 + h * 3.1) * swayParams.x * h * h * strandH * 0.1;
  wp.xz += vec2(sway, sway2);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * mat3(inst) * normal);
  vHeight = h;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const KELP_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in float vHeight;
out vec4 outColor;
${GLSL_FOG}
void main() {
  vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 L = normalize(sunDir);
  float depth = max(waterLevel - vWorld.y, 0.0);
  vec3 trans = exp(-absorption * depth);
  vec3 base = mix(kelpColor * 0.45, kelpColor * 1.25, vHeight);
  float wrap = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  float back = pow(clamp(dot(normalize(cameraPosition - vWorld), -L) * 0.5 + 0.5, 0.0, 1.0), 3.0) * 0.6;
  vec3 col = base * (sunColor * trans * (wrap + back) + fogParams.rgb * 0.45);
  outColor = vec4(a3dUwFog(col, vWorld), 1.0);
}`;

export const KELP_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER}
struct KelpOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vHeight: f32,
};
fn a3dUwHash(p: vec3<f32>) -> f32 { return fract(sin(dot(p, vec3<f32>(12.9898, 78.233, 37.719))) * 43758.5453); }
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
${WGSL_INSTANCE_INPUTS}
) -> KelpOut {
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  var wp = aura.u_modelMatrix * inst * vec4<f32>(a_position, 1.0);
  let h = clamp(a_position.y, 0.0, 1.0);
  let phase = a3dUwHash(inst[3].xyz) * 6.2831853;
  let strandH = length(inst[1].xyz);
  let sp = aura.u_swayParams;
  let t = aura.u_time;
  let sway = sin(t * sp.y + phase + h * 2.4) * sp.x * h * h * strandH * 0.18;
  let sway2 = cos(t * sp.y * 0.73 + phase * 1.3 + h * 3.1) * sp.x * h * h * strandH * 0.1;
  wp = vec4<f32>(wp.x + sway, wp.y, wp.z + sway2, wp.w);
  let mm = aura.u_modelMatrix;
  let m3 = mat3x3<f32>(mm[0].xyz, mm[1].xyz, mm[2].xyz);
  let i3 = mat3x3<f32>(inst[0].xyz, inst[1].xyz, inst[2].xyz);
  var out: KelpOut;
  out.vWorld = wp.xyz;
  out.vNormal = normalize(m3 * i3 * a_normal);
  out.vHeight = h;
  out.position = a3dUwRaster(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`;

export const KELP_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_FOG}
@fragment fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vHeight: f32
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vNormal, vNormal, frontFacing));
  let L = normalize(aura.u_sunDir);
  let depth = max(aura.u_waterLevel - vWorld.y, 0.0);
  let trans = exp(-aura.u_absorption * depth);
  let base = mix(aura.u_kelpColor * 0.45, aura.u_kelpColor * 1.25, vHeight);
  let wrap = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  let back = pow(clamp(dot(normalize(aura.u_cameraPosition - vWorld), -L) * 0.5 + 0.5, 0.0, 1.0), 3.0) * 0.6;
  let col = base * (aura.u_sunColor * trans * (wrap + back) + aura.u_fogParams.rgb * 0.45);
  return vec4<f32>(a3dUwFog(col, vWorld), 1.0);
}`;

/* ------------------------------------------------------------------------ */
/* 6. Swimmers: fish schools and manta rays on looping paths                 */
/* ------------------------------------------------------------------------- */
// Instance translation = path centre, instance column lengths = (orbit radius, body scale, speed).
// swimParams = (mode: 0 fish / 1 manta, wiggle, flap, vertical bob). Mesh faces +Z, length about 1.

export const SWIM_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vWorld;
out vec3 vNormal;
out float vBelly;
float a3dUwHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  mat4 inst = instanceMatrix;
  vec3 center = inst[3].xyz;
  float radius = max(length(inst[0].xyz), 0.1);
  float bodyScale = length(inst[1].xyz);
  float speed = length(inst[2].xyz);
  float seed = a3dUwHash(center);
  float ang = uTime * speed / radius + seed * 6.2831853;
  // Figure-eight (lemniscate) for fish, a broad circle for mantas.
  float fig = swimParams.x < 0.5 ? 1.0 : 0.0;
  vec3 pathPos = vec3(cos(ang) * radius, sin(ang * 0.5 + seed * 3.0) * swimParams.w, sin(ang) * radius * mix(1.0, cos(ang), fig * 0.6));
  float ang2 = ang + 0.01;
  vec3 pathNext = vec3(cos(ang2) * radius, sin(ang2 * 0.5 + seed * 3.0) * swimParams.w, sin(ang2) * radius * mix(1.0, cos(ang2), fig * 0.6));
  vec3 fwd = normalize(pathNext - pathPos + vec3(0.0, 0.0, 1e-5));
  vec3 rightV = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 upV = cross(fwd, rightV);
  vec3 p = position;
  if (swimParams.x < 0.5) {
    p.x += sin(uTime * 9.0 * swimParams.y + seed * 20.0 + p.z * 4.0) * 0.12 * clamp(0.5 - p.z, 0.0, 1.0);
  } else {
    p.y += sin(uTime * swimParams.z + seed * 10.0 - abs(p.x) * 1.2) * 0.35 * abs(p.x);
  }
  mat3 basis = mat3(rightV, upV, fwd);
  vec3 local = basis * (p * bodyScale);
  vec4 wp = modelMatrix * vec4(center + pathPos + local, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * (basis * normal));
  vBelly = clamp(-normal.y, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const SWIM_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorld;
in vec3 vNormal;
in float vBelly;
out vec4 outColor;
${GLSL_FOG}
void main() {
  vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 L = normalize(sunDir);
  float depth = max(waterLevel - vWorld.y, 0.0);
  vec3 trans = exp(-absorption * depth);
  vec3 base = mix(bodyColor, bellyColor, vBelly);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndl = clamp(dot(N, L), 0.0, 1.0);
  float spec = pow(clamp(dot(reflect(-L, N), V), 0.0, 1.0), 24.0) * 0.4;
  vec3 col = base * (sunColor * trans * ndl + fogParams.rgb * 0.5) + sunColor * trans * spec;
  outColor = vec4(a3dUwFog(col, vWorld), 1.0);
}`;

export const SWIM_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_RASTER}
struct SwimOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vBelly: f32,
};
fn a3dUwHash(p: vec3<f32>) -> f32 { return fract(sin(dot(p, vec3<f32>(12.9898, 78.233, 37.719))) * 43758.5453); }
fn a3dSwimPath(ang: f32, radius: f32, seed: f32, fig: f32, bob: f32) -> vec3<f32> {
  return vec3<f32>(cos(ang) * radius, sin(ang * 0.5 + seed * 3.0) * bob, sin(ang) * radius * mix(1.0, cos(ang), fig * 0.6));
}
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
${WGSL_INSTANCE_INPUTS}
) -> SwimOut {
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let center = inst[3].xyz;
  let radius = max(length(inst[0].xyz), 0.1);
  let bodyScale = length(inst[1].xyz);
  let speed = length(inst[2].xyz);
  let seed = a3dUwHash(center);
  let sp = aura.u_swimParams;
  let t = aura.u_time;
  let ang = t * speed / radius + seed * 6.2831853;
  let fig = select(0.0, 1.0, sp.x < 0.5);
  let pathPos = a3dSwimPath(ang, radius, seed, fig, sp.w);
  let pathNext = a3dSwimPath(ang + 0.01, radius, seed, fig, sp.w);
  let fwd = normalize(pathNext - pathPos + vec3<f32>(0.0, 0.0, 1e-5));
  let rightV = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), fwd));
  let upV = cross(fwd, rightV);
  var p = a_position;
  if (sp.x < 0.5) {
    p.x = p.x + sin(t * 9.0 * sp.y + seed * 20.0 + p.z * 4.0) * 0.12 * clamp(0.5 - p.z, 0.0, 1.0);
  } else {
    p.y = p.y + sin(t * sp.z + seed * 10.0 - abs(p.x) * 1.2) * 0.35 * abs(p.x);
  }
  let basis = mat3x3<f32>(rightV, upV, fwd);
  let local = basis * (p * bodyScale);
  let mm = aura.u_modelMatrix;
  let wp = mm * vec4<f32>(center + pathPos + local, 1.0);
  let m3 = mat3x3<f32>(mm[0].xyz, mm[1].xyz, mm[2].xyz);
  var out: SwimOut;
  out.vWorld = wp.xyz;
  out.vNormal = normalize(m3 * (basis * a_normal));
  out.vBelly = clamp(-a_normal.y, 0.0, 1.0);
  out.position = a3dUwRaster(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`;

export const SWIM_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_FOG}
@fragment fn fs_main(
  @builtin(front_facing) frontFacing: bool,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vBelly: f32
) -> @location(0) vec4<f32> {
  let N = normalize(select(-vNormal, vNormal, frontFacing));
  let L = normalize(aura.u_sunDir);
  let depth = max(aura.u_waterLevel - vWorld.y, 0.0);
  let trans = exp(-aura.u_absorption * depth);
  let base = mix(aura.u_bodyColor, aura.u_bellyColor, vBelly);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let ndl = clamp(dot(N, L), 0.0, 1.0);
  let spec = pow(clamp(dot(reflect(-L, N), V), 0.0, 1.0), 24.0) * 0.4;
  let col = base * (aura.u_sunColor * trans * ndl + aura.u_fogParams.rgb * 0.5) + aura.u_sunColor * trans * spec;
  return vec4<f32>(a3dUwFog(col, vWorld), 1.0);
}`;
