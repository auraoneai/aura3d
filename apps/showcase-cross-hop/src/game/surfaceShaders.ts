/**
 * Cross Hop WP-14 paired GLSL 300 es + WGSL custom surface & flipbook shaders.
 * Every material provides both `glsl` and `wgsl` stages so `backend: "auto"` runs
 * natively on WebGPU and WebGL2 with zero fallback warnings.
 */
import { defineAuraAssets, material, type AuraAssetRef } from "@aura3d/engine";
import { createFlipbookAtlas, createGradingLut, type FlipbookKind } from "@aura3d/engine/game";
import { dualAnimatedWaterSpec, type DualAnimatedWaterOptions } from "../../../showcase-port-shared/dual-shaders";
import {
  WGSL_CLIP,
  WGSL_COLOR,
  WGSL_ENVIRONMENT_FOG,
  WGSL_INSTANCE_INPUTS,
  WGSL_MATH,
  WGSL_NOISE,
  WGSL_PBR_MICRO,
  wgslStage
} from "../../../showcase-port-shared/wgsl-twins";

const INSTANCED_SURFACE_VERTEX_GLSL = /* glsl */ `
out vec3 vWorld;
out vec3 vLocal;
out vec4 vInstColor;
void main() {
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vLocal = position;
  vInstColor = instanceColor;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const INSTANCED_SURFACE_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct InstancedSurfaceVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vLocal: vec3<f32>,
  @location(2) vInstColor: vec4<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  ${WGSL_INSTANCE_INPUTS},
  @location(12) a_instanceColor: vec4<f32>
) -> InstancedSurfaceVarying {
  var out: InstancedSurfaceVarying;
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let world = aura.u_modelMatrix * instanceMatrix * vec4<f32>(a_position, 1.0);
  out.vWorld = world.xyz;
  out.vLocal = a_position;
  out.vInstColor = a_instanceColor;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}`);

const SIERRA_BASIN_VERTEX_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const SIERRA_BASIN_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct BasinVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> BasinVarying {
  var out: BasinVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const SIERRA_WATER_HELPERS_GLSL = /* glsl */ `
vec2 chHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float chHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float chNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(chHash21(i), chHash21(i + vec2(1.0, 0.0)), u.x),
    mix(chHash21(i + vec2(0.0, 1.0)), chHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float chVoronoiEdge(vec2 p, float t) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = chHash22(n + g);
      o = 0.5 + 0.36 * sin(t * 0.85 + 6.2831853 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.24, sqrt(d2) - sqrt(d1));
}
float chJacobianCaustic(vec2 p, float t, float depthM) {
  vec2 d0 = normalize(vec2(0.94, 0.34));
  vec2 d1 = normalize(vec2(0.76, -0.65));
  vec2 d2 = normalize(vec2(-0.52, 0.85));
  vec2 d3 = normalize(vec2(0.96, -0.28));
  float k0 = 2.6; float k1 = 3.8; float k2 = 5.1; float k3 = 6.7;
  float c0 = -0.036 * k0 * k0 * sin(dot(d0, p) * k0 - t * 2.1 + 0.5);
  float c1 = -0.023 * k1 * k1 * sin(dot(d1, p) * k1 - t * 2.6 + 1.8);
  float c2 = -0.014 * k2 * k2 * sin(dot(d2, p) * k2 + t * 3.1 + 3.4);
  float c3 = -0.008 * k3 * k3 * sin(dot(d3, p) * k3 - t * 3.8 + 4.9);
  float hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x + c3 * d3.x * d3.x;
  float hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y + c3 * d3.y * d3.y;
  float hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y + c3 * d3.x * d3.y;
  float focal = clamp(depthM * 0.42, 0.05, 0.50);
  float jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  float focus = clamp(1.0 / max(abs(jac), 0.22) - 0.90, 0.0, 2.2);
  return focus * smoothstep(0.06, 0.34, depthM) * exp(-depthM * 0.56);
}
float chGgxD(float ndh, float alpha) {
  float a2 = alpha * alpha;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}
`;

const SIERRA_WATER_HELPERS_WGSL = /* wgsl */ `
fn chHash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}
fn chVoronoiEdge(p: vec2<f32>, t: f32) -> f32 {
  let n = floor(p);
  let f = fract(p);
  var d1 = 8.0;
  var d2 = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      var o = chHash22(n + g);
      o = vec2<f32>(0.5) + 0.36 * sin(vec2<f32>(t * 0.85) + 6.2831853 * o);
      let r = g + o - f;
      let d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.24, sqrt(d2) - sqrt(d1));
}
fn chJacobianCaustic(p: vec2<f32>, t: f32, depthM: f32) -> f32 {
  let d0 = normalize(vec2<f32>(0.94, 0.34));
  let d1 = normalize(vec2<f32>(0.76, -0.65));
  let d2 = normalize(vec2<f32>(-0.52, 0.85));
  let d3 = normalize(vec2<f32>(0.96, -0.28));
  let k0 = 2.6; let k1 = 3.8; let k2 = 5.1; let k3 = 6.7;
  let c0 = -0.036 * k0 * k0 * sin(dot(d0, p) * k0 - t * 2.1 + 0.5);
  let c1 = -0.023 * k1 * k1 * sin(dot(d1, p) * k1 - t * 2.6 + 1.8);
  let c2 = -0.014 * k2 * k2 * sin(dot(d2, p) * k2 + t * 3.1 + 3.4);
  let c3 = -0.008 * k3 * k3 * sin(dot(d3, p) * k3 - t * 3.8 + 4.9);
  let hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x + c3 * d3.x * d3.x;
  let hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y + c3 * d3.y * d3.y;
  let hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y + c3 * d3.x * d3.y;
  let focal = clamp(depthM * 0.42, 0.05, 0.50);
  let jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  let focus = clamp(1.0 / max(abs(jac), 0.22) - 0.90, 0.0, 2.2);
  return focus * smoothstep(0.06, 0.34, depthM) * exp(-depthM * 0.56);
}
fn chGgxD(ndh: f32, alpha: f32) -> f32 {
  let a2 = alpha * alpha;
  let d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}
`;

/** Single-mesh Sierra-grade animated water surface spec for river basins & previews (`#include <a3d_ssr>`). */
export function basinWaterMaterial(options: DualAnimatedWaterOptions = {}) {
  const base = dualAnimatedWaterSpec({
    deepColor: [0.05, 0.24, 0.42],
    shallowColor: [0.14, 0.56, 0.72],
    foamColor: [0.92, 0.97, 1.0],
    sunDir: [-0.46, 0.74, 0.48],
    waveScale: 0.48,
    waveSpeed: 1.35,
    opacity: 1,
    ...options
  });
  const glslFragment = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
${SIERRA_WATER_HELPERS_GLSL}
void main() {
  vec2 wp = vWorld.xz;
  float foot = max(length(dFdx(wp)), length(dFdy(wp))) + 1e-4;
  float causticLod = 1.0 - smoothstep(0.08, 0.55, foot);
  float foamLod = 1.0 - smoothstep(0.14, 0.90, foot);

  float t = uTime * waveSpeed;
  vec2 p = wp * waveScale;
  vec2 grad = vec2(0.0);
  float lostVar = 0.0;
  float crest = 0.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float wl = 3.6 / pow(1.56, fi);
    float ang = 0.25 + fi * 2.399963;
    vec2 dir = vec2(cos(ang), sin(ang));
    float k = 6.2831853 / wl;
    float omega = sqrt(9.81 * k) * 0.55;
    float steep = mix(0.055, 0.036, fi / 5.0);
    float vis = smoothstep(foot * 2.5, foot * 8.5, wl / max(waveScale, 0.15));
    float ph = k * dot(dir, p) - omega * t + fi * 1.4;
    grad += dir * (steep * cos(ph)) * vis;
    lostVar += (1.0 - vis) * 0.5 * steep * steep;
    crest += sin(ph) * vis * 0.18;
  }

  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  vec3 H = normalize(L + V);

  float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float depthM = mix(0.12, 2.2, smoothstep(0.0, 0.35, edgeDist));
  vec3 sigmaA = vec3(0.298, 0.058, 0.044);
  float cosV = clamp(dot(N, V), 0.06, 1.0);
  float cosS = clamp(L.y, 0.20, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  vec3 T2 = exp(-sigmaA * (depthM / cosTv + depthM / cosTs));
  vec3 Tv = exp(-sigmaA * (depthM / cosTv));

  vec2 bedP = p - N.xz * (depthM * 0.22) - L.xz * (depthM * 0.28);
  float caustic = chJacobianCaustic(bedP, t, depthM) * causticLod;
  vec3 bedCol = mix(shallowColor * 0.92, vec3(0.56, 0.48, 0.34), 0.45) * (0.68 + caustic * 0.72);
  vec3 scatter = mix(shallowColor, deepColor * 1.15, smoothstep(0.25, 2.0, depthM));
  vec3 body = bedCol * T2 + scatter * (vec3(1.0) - Tv) * 1.12;

  float F = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  float alphaEff = clamp(sqrt(0.0025 + lostVar * 2.2), 0.05, 0.50);
  float spec = min(chGgxD(max(dot(N, H), 0.0), alphaEff) * F * 0.55 * max(L.y, 0.0), 3.6);

  float lace = mix(0.5, chVoronoiEdge(p * 1.85 + vec2(t * 0.28, -t * 0.14), t), foamLod);
  float shoreBand = 1.0 - smoothstep(0.0, 0.14, edgeDist);
  float foam = clamp(shoreBand * smoothstep(0.25, 0.78, lace + 0.25) * 0.72 + smoothstep(0.55, 0.92, crest) * lace * 0.30, 0.0, 0.90);

  vec3 skyCol = vec3(0.54, 0.76, 0.96);
  vec3 col = mix(body, skyCol, clamp(F * 0.62, 0.02, 0.55)) + foamColor * spec;
  col = mix(col, foamColor, foam * 0.72);
  a3dWriteSsrMaterial(N, vWorld, mix(clamp(sqrt(alphaEff), 0.06, 0.42), 0.52, foam), 0.0, vec3(0.02));
  outColor = vec4(col, opacity);
}`;

  const wgslFragment = wgslStage(["#include <a3d_ssr>", WGSL_MATH, WGSL_NOISE, WGSL_PBR_MICRO, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
${SIERRA_WATER_HELPERS_WGSL}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let wp = vWorld.xz;
  let foot = max(length(dpdx(wp)), length(dpdy(wp))) + 1e-4;
  let causticLod = 1.0 - smoothstep(0.08, 0.55, foot);
  let foamLod = 1.0 - smoothstep(0.14, 0.90, foot);

  let t = aura.u_time * aura.u_waveSpeed;
  let p = wp * aura.u_waveScale;
  var grad = vec2<f32>(0.0);
  var lostVar = 0.0;
  var crest = 0.0;
  for (var i: i32 = 0; i < 6; i = i + 1) {
    let fi = f32(i);
    let wl = 3.6 / a3dPow(1.56, fi);
    let ang = 0.25 + fi * 2.399963;
    let dir = vec2<f32>(cos(ang), sin(ang));
    let k = 6.2831853 / wl;
    let omega = sqrt(9.81 * k) * 0.55;
    let steep = mix(0.055, 0.036, fi / 5.0);
    let vis = smoothstep(foot * 2.5, foot * 8.5, wl / max(aura.u_waveScale, 0.15));
    let ph = k * dot(dir, p) - omega * t + fi * 1.4;
    grad = grad + dir * (steep * cos(ph)) * vis;
    lostVar = lostVar + (1.0 - vis) * 0.5 * steep * steep;
    crest = crest + sin(ph) * vis * 0.18;
  }

  let N = normalize(vec3<f32>(-grad.x, 1.0, -grad.y));
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let L = a3dSafeNormalize3(aura.u_sunDir, vec3<f32>(0.0, 1.0, 0.0));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));

  let edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  let depthM = mix(0.12, 2.2, smoothstep(0.0, 0.35, edgeDist));
  let sigmaA = vec3<f32>(0.298, 0.058, 0.044);
  let cosV = clamp(dot(N, V), 0.06, 1.0);
  let cosS = clamp(L.y, 0.20, 1.0);
  let cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  let cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  let T2 = exp(-sigmaA * (depthM / cosTv + depthM / cosTs));
  let Tv = exp(-sigmaA * (depthM / cosTv));

  let bedP = p - N.xz * (depthM * 0.22) - L.xz * (depthM * 0.28);
  let caustic = chJacobianCaustic(bedP, t, depthM) * causticLod;
  let bedCol = mix(aura.u_shallowColor * 0.92, vec3<f32>(0.56, 0.48, 0.34), 0.45) * (0.68 + caustic * 0.72);
  let scatter = mix(aura.u_shallowColor, aura.u_deepColor * 1.15, smoothstep(0.25, 2.0, depthM));
  let body = bedCol * T2 + scatter * (vec3<f32>(1.0) - Tv) * 1.12;

  let F = a3dFresnelSchlick(cosV, vec3<f32>(0.02)).x;
  let alphaEff = clamp(sqrt(0.0025 + lostVar * 2.2), 0.05, 0.50);
  let spec = min(chGgxD(max(dot(N, H), 0.0), alphaEff) * F * 0.55 * max(L.y, 0.0), 3.6);

  let lace = mix(0.5, chVoronoiEdge(p * 1.85 + vec2<f32>(t * 0.28, -t * 0.14), t), foamLod);
  let shoreBand = 1.0 - smoothstep(0.0, 0.14, edgeDist);
  let foam = clamp(shoreBand * smoothstep(0.25, 0.78, lace + 0.25) * 0.72 + smoothstep(0.55, 0.92, crest) * lace * 0.30, 0.0, 0.90);

  let skyCol = vec3<f32>(0.54, 0.76, 0.96);
  var col = mix(body, skyCol, clamp(F * 0.62, 0.02, 0.55)) + aura.u_foamColor * spec;
  col = mix(col, aura.u_foamColor, foam * 0.72);
  let fogged = a3dApplyEnvironmentFog(col, vWorld, fragCoord.xy);
  a3dWriteSsrMaterialPbr(N, vWorld, mix(clamp(sqrt(alphaEff), 0.06, 0.42), 0.52, foam), 0.0, vec3<f32>(0.02));
  return vec4<f32>(fogged, aura.u_opacity);
}`);

  return material.custom({
    ...base,
    glsl: { vertex: SIERRA_BASIN_VERTEX_GLSL, fragment: glslFragment },
    wgsl: { vertex: SIERRA_BASIN_VERTEX_WGSL, fragment: wgslFragment }
  });
}

/**
 * Instanced Sierra crystal river lane shader (`instances.box`): two-way Beer-Lambert
 * depth shading (`[0.298, 0.058, 0.044]`, Snell `n = 1.333`), flowing directional
 * spectral ripples with screen-footprint derivative LOD, analytic Jacobian riverbed
 * caustics, GGX sun sparkle, and organic Voronoi shoreline & log-track foam lace,
 * harmonized with per-theme `instanceColor` while keeping logs/lilypads 100% readable.
 */
export function riverWaterMaterial() {
  const baseWater = dualAnimatedWaterSpec({
    deepColor: [0.04, 0.22, 0.38],
    shallowColor: [0.14, 0.54, 0.68],
    foamColor: [0.92, 0.98, 1.0],
    sunDir: [-0.46, 0.74, 0.48],
    waveScale: 0.52,
    waveSpeed: 1.28,
    opacity: 1
  });

  const fragmentGlsl = /* glsl */ `
#include <a3d_ssr>
in vec3 vWorld;
in vec3 vLocal;
in vec4 vInstColor;
out vec4 outColor;
${SIERRA_WATER_HELPERS_GLSL}
void main() {
  vec2 wp = vWorld.xz;
  // Unconditional screen-footprint derivative LOD for zero distant aliasing.
  float foot = max(length(dFdx(wp)), length(dFdy(wp))) + 1e-4;
  float causticLod = 1.0 - smoothstep(0.08, 0.55, foot);
  float foamLod = 1.0 - smoothstep(0.14, 0.88, foot);

  vec2 p = wp * waveScale;
  float t = uTime * waveSpeed;

  // Dual-band flowing directional spectral ripples (biased along the X river-flow axis)
  vec2 grad = vec2(0.0);
  float lostVar = 0.0;
  float crest = 0.0;
  vec2 adv = p + vec2(-t * 0.48, 0.0);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float wl = 3.2 / pow(1.56, fi);
    float ang = sin(fi * 2.399963 + 0.3) * mix(0.55, 1.15, step(2.5, fi));
    vec2 dir = vec2(cos(ang), sin(ang));
    float k = 6.2831853 / wl;
    float omega = sqrt(9.81 * k) * 0.52;
    float steep = mix(0.056, 0.036, fi / 5.0);
    float vis = smoothstep(foot * 2.4, foot * 8.2, wl / max(waveScale, 0.15));
    float ph = k * dot(dir, adv) - omega * t + fi * 1.65;
    float s = sin(ph);
    grad += dir * (steep * cos(ph) * exp(s * 0.35 - 0.18)) * vis;
    lostVar += (1.0 - vis) * 0.5 * steep * steep;
    crest += s * vis * 0.19;
  }

  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  vec3 H = normalize(L + V);

  // River-lane channel depth profile: shallow turquoise banks (|vLocal.z| -> 0.5), deeper emerald-cerulean center
  float bankDist = clamp(abs(vLocal.z) * 2.0, 0.0, 1.0);
  float depthM = mix(2.05, 0.14, pow(bankDist, 1.45));

  // Sierra measured two-way Beer-Lambert clear-river optics (n = 1.333)
  vec3 sigmaA = vec3(0.298, 0.058, 0.044);
  float cosV = clamp(dot(N, V), 0.06, 1.0);
  float cosS = clamp(L.y, 0.20, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  vec3 T2 = exp(-sigmaA * (depthM / cosTv + depthM / cosTs));
  vec3 Tv = exp(-sigmaA * (depthM / cosTv));

  vec3 tint = clamp(vInstColor.rgb, vec3(0.08), vec3(1.0));
  vec3 deep = mix(deepColor, tint * 0.52, 0.56);
  vec3 shallow = mix(shallowColor, tint * 1.18, 0.56);

  // Refracted sunlit gravel riverbed + sharp analytic Jacobian optical caustics (calibrated for crisp log readability)
  vec2 bedP = p - N.xz * (depthM * 0.20) - L.xz * (depthM * 0.26);
  float pebble = chNoise(bedP * 3.8);
  vec3 bedCol = mix(shallow * 0.92, vec3(0.58, 0.50, 0.36), 0.42) * (0.86 + 0.28 * pebble);
  float caustic = chJacobianCaustic(bedP, t, depthM) * causticLod;
  vec3 bedLit = bedCol * (0.72 + caustic * 0.85);

  // Diffuse skylight column backscatter + subtle wave-crest subsurface glow
  vec3 scatter = mix(shallow * 0.98, deep * 1.18, smoothstep(0.22, 1.85, depthM));
  vec3 body = bedLit * T2 + scatter * (vec3(1.0) - Tv) * 1.14;
  body *= mix(0.88, 1.12, clamp(crest * 1.2 + 0.5, 0.0, 1.0));

  // Physical Schlick Fresnel (F0 = 0.02) + variance-preserving GGX sun sparkle
  float F = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  float alphaEff = clamp(sqrt(0.0024 + lostVar * 2.2), 0.048, 0.48);
  float spec = min(chGgxD(max(dot(N, H), 0.0), alphaEff) * F * 0.62 * max(L.y, 0.0), 3.4);

  // Animated Voronoi bubble-edge shoreline foam + subtle current-aligned log-wake lace
  vec2 foamUv = p * 2.15 + vec2(-t * 0.62, 0.0);
  float laceA = chVoronoiEdge(foamUv, t * 0.95);
  float laceB = chVoronoiEdge(foamUv * 2.05 + vec2(-t * 0.35, 1.7), t * 1.25);
  float bubbleLace = mix(0.52, clamp(laceA * 0.68 + laceB * 0.46, 0.0, 1.0), foamLod);
  float bankBand = smoothstep(0.60, 0.96, bankDist + (chNoise(foamUv * 0.8) - 0.5) * 0.14);
  float bankFoam = bankBand * smoothstep(0.18, 0.78, bubbleLace * 0.85 + bankBand * 0.45) * 0.84;
  float logLaneRibbon = (1.0 - smoothstep(0.06, 0.36, bankDist)) * smoothstep(0.52, 0.90, chNoise(vec2(p.x * 0.65 - t * 0.55, p.y * 2.4))) * bubbleLace * 0.24;
  float crestFoam = smoothstep(0.56, 0.92, crest) * bubbleLace * 0.22;
  float foam = clamp(bankFoam + logLaneRibbon + crestFoam, 0.0, 0.88);

  vec3 skyRefl = mix(vec3(0.46, 0.70, 0.92), tint * 0.65 + vec3(0.32, 0.44, 0.58), 0.35);
  vec3 col = mix(body, skyRefl, clamp(F * 0.58, 0.02, 0.48)) + foamColor * spec;
  col = mix(col, foamColor, foam * 0.76);
  a3dWriteSsrMaterial(N, vWorld, mix(clamp(sqrt(alphaEff), 0.06, 0.42), 0.52, foam), 0.0, vec3(0.02));
  outColor = vec4(col, 1.0);
}`;

  const fragmentWgsl = wgslStage(["#include <a3d_ssr>", WGSL_MATH, WGSL_NOISE, WGSL_PBR_MICRO, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
${SIERRA_WATER_HELPERS_WGSL}
@fragment fn fs_main(
  @location(0) vWorld: vec3<f32>,
  @location(1) vLocal: vec3<f32>,
  @location(2) vInstColor: vec4<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let wp = vWorld.xz;
  // Unconditional screen-footprint derivative LOD in uniform control flow.
  let foot = max(length(dpdx(wp)), length(dpdy(wp))) + 1e-4;
  let causticLod = 1.0 - smoothstep(0.08, 0.55, foot);
  let foamLod = 1.0 - smoothstep(0.14, 0.88, foot);

  let p = wp * aura.u_waveScale;
  let t = aura.u_time * aura.u_waveSpeed;

  var grad = vec2<f32>(0.0);
  var lostVar = 0.0;
  var crest = 0.0;
  let adv = p + vec2<f32>(-t * 0.48, 0.0);
  for (var i: i32 = 0; i < 6; i = i + 1) {
    let fi = f32(i);
    let wl = 3.2 / a3dPow(1.56, fi);
    let ang = sin(fi * 2.399963 + 0.3) * mix(0.55, 1.15, step(2.5, fi));
    let dir = vec2<f32>(cos(ang), sin(ang));
    let k = 6.2831853 / wl;
    let omega = sqrt(9.81 * k) * 0.52;
    let steep = mix(0.056, 0.036, fi / 5.0);
    let vis = smoothstep(foot * 2.4, foot * 8.2, wl / max(aura.u_waveScale, 0.15));
    let ph = k * dot(dir, adv) - omega * t + fi * 1.65;
    let s = sin(ph);
    grad = grad + dir * (steep * cos(ph) * exp(s * 0.35 - 0.18)) * vis;
    lostVar = lostVar + (1.0 - vis) * 0.5 * steep * steep;
    crest = crest + s * vis * 0.19;
  }

  let N = normalize(vec3<f32>(-grad.x, 1.0, -grad.y));
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let L = a3dSafeNormalize3(aura.u_sunDir, vec3<f32>(0.0, 1.0, 0.0));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));

  let bankDist = clamp(abs(vLocal.z) * 2.0, 0.0, 1.0);
  let depthM = mix(2.05, 0.14, a3dPow(bankDist, 1.45));

  let sigmaA = vec3<f32>(0.298, 0.058, 0.044);
  let cosV = clamp(dot(N, V), 0.06, 1.0);
  let cosS = clamp(L.y, 0.20, 1.0);
  let cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  let cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  let T2 = exp(-sigmaA * (depthM / cosTv + depthM / cosTs));
  let Tv = exp(-sigmaA * (depthM / cosTv));

  let tint = clamp(vInstColor.rgb, vec3<f32>(0.08), vec3<f32>(1.0));
  let deep = mix(aura.u_deepColor, tint * 0.52, 0.56);
  let shallow = mix(aura.u_shallowColor, tint * 1.18, 0.56);

  let bedP = p - N.xz * (depthM * 0.20) - L.xz * (depthM * 0.26);
  let pebble = a3dValueNoise2(bedP * 3.8);
  let bedCol = mix(shallow * 0.92, vec3<f32>(0.58, 0.50, 0.36), 0.42) * (0.86 + 0.28 * pebble);
  let caustic = chJacobianCaustic(bedP, t, depthM) * causticLod;
  let bedLit = bedCol * (0.72 + caustic * 0.85);

  let scatter = mix(shallow * 0.98, deep * 1.18, smoothstep(0.22, 1.85, depthM));
  var body = bedLit * T2 + scatter * (vec3<f32>(1.0) - Tv) * 1.14;
  body = body * mix(0.88, 1.12, clamp(crest * 1.2 + 0.5, 0.0, 1.0));

  let F = a3dFresnelSchlick(cosV, vec3<f32>(0.02)).x;
  let alphaEff = clamp(sqrt(0.0024 + lostVar * 2.2), 0.048, 0.48);
  let spec = min(chGgxD(max(dot(N, H), 0.0), alphaEff) * F * 0.62 * max(L.y, 0.0), 3.4);

  let foamUv = p * 2.15 + vec2<f32>(-t * 0.62, 0.0);
  let laceA = chVoronoiEdge(foamUv, t * 0.95);
  let laceB = chVoronoiEdge(foamUv * 2.05 + vec2<f32>(-t * 0.35, 1.7), t * 1.25);
  let bubbleLace = mix(0.52, clamp(laceA * 0.68 + laceB * 0.46, 0.0, 1.0), foamLod);
  let bankBand = smoothstep(0.60, 0.96, bankDist + (a3dValueNoise2(foamUv * 0.8) - 0.5) * 0.14);
  let bankFoam = bankBand * smoothstep(0.18, 0.78, bubbleLace * 0.85 + bankBand * 0.45) * 0.84;
  let logLaneRibbon = (1.0 - smoothstep(0.06, 0.36, bankDist)) * smoothstep(0.52, 0.90, a3dValueNoise2(vec2<f32>(p.x * 0.65 - t * 0.55, p.y * 2.4))) * bubbleLace * 0.24;
  let crestFoam = smoothstep(0.56, 0.92, crest) * bubbleLace * 0.22;
  let foam = clamp(bankFoam + logLaneRibbon + crestFoam, 0.0, 0.88);

  let skyRefl = mix(vec3<f32>(0.46, 0.70, 0.92), tint * 0.65 + vec3<f32>(0.32, 0.44, 0.58), 0.35);
  var col = mix(body, skyRefl, clamp(F * 0.58, 0.02, 0.48)) + aura.u_foamColor * spec;
  col = mix(col, aura.u_foamColor, foam * 0.76);
  let fogged = a3dApplyEnvironmentFog(col, vWorld, fragCoord.xy);
  a3dWriteSsrMaterialPbr(N, vWorld, mix(clamp(sqrt(alphaEff), 0.06, 0.42), 0.52, foam), 0.0, vec3<f32>(0.02));
  return vec4<f32>(fogged, 1.0);
}`);

  return material.custom({
    glsl: { vertex: INSTANCED_SURFACE_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: INSTANCED_SURFACE_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: baseWater.uniforms,
    fog: true
  });
}

/**
 * Instanced glowing magma-fissure shader (`s-lava`): dark cooled basalt plates
 * floating over incandescent FBM convection veins.
 */
export function lavaMagmaMaterial() {
  const fragmentGlsl = /* glsl */ `
#include <a3d_ssr>
in vec3 vWorld;
in vec3 vLocal;
in vec4 vInstColor;
out vec4 outColor;
float h21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
             mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  vec2 p = vWorld.xz * magmaScale;
  float t = uTime * flowSpeed;
  float n1 = vnoise(p + vec2(t * 0.35, -t * 0.18));
  float n2 = vnoise(p * 2.35 - vec2(t * 0.52, t * 0.27));
  float ridge = 1.0 - abs((n1 * 0.6 + n2 * 0.4) * 2.0 - 1.0);
  float fissure = smoothstep(0.42, 0.94, ridge);
  float edgeGlow = smoothstep(0.35, 0.49, abs(vLocal.z));
  float heat = clamp(fissure * 0.85 + edgeGlow * 0.45, 0.0, 1.0);
  vec3 hotCore = vec3(1.55, 0.92, 0.24);
  vec3 ember = max(vInstColor.rgb, magmaColor);
  vec3 col = mix(crustColor, ember, smoothstep(0.18, 0.68, heat));
  col = mix(col, hotCore, smoothstep(0.72, 0.98, heat));
  a3dWriteSsrMaterial(vec3(0.0, 1.0, 0.0), vWorld, mix(0.84, 0.22, smoothstep(0.3, 0.85, heat)));
  outColor = vec4(col, 1.0);
}`;

  const fragmentWgsl = wgslStage(["#include <a3d_ssr>", WGSL_MATH, WGSL_NOISE, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vWorld: vec3<f32>,
  @location(1) vLocal: vec3<f32>,
  @location(2) vInstColor: vec4<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let p = vWorld.xz * aura.u_magmaScale;
  let t = aura.u_time * aura.u_flowSpeed;
  let n1 = a3dValueNoise2(p + vec2<f32>(t * 0.35, -t * 0.18));
  let n2 = a3dValueNoise2(p * 2.35 - vec2<f32>(t * 0.52, t * 0.27));
  let ridge = 1.0 - abs((n1 * 0.6 + n2 * 0.4) * 2.0 - 1.0);
  let fissure = smoothstep(0.42, 0.94, ridge);
  let edgeGlow = smoothstep(0.35, 0.49, abs(vLocal.z));
  let heat = clamp(fissure * 0.85 + edgeGlow * 0.45, 0.0, 1.0);
  let hotCore = vec3<f32>(1.55, 0.92, 0.24);
  let ember = max(vInstColor.rgb, aura.u_magmaColor);
  var col = mix(aura.u_crustColor, ember, smoothstep(0.18, 0.68, heat));
  col = mix(col, hotCore, smoothstep(0.72, 0.98, heat));
  let fogged = a3dApplyEnvironmentFog(col, vWorld, fragCoord.xy);
  a3dWriteSsrMaterial(vec3<f32>(0.0, 1.0, 0.0), vWorld, mix(0.84, 0.22, smoothstep(0.3, 0.85, heat)));
  return vec4<f32>(fogged, 1.0);
}`);

  return material.custom({
    glsl: { vertex: INSTANCED_SURFACE_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: INSTANCED_SURFACE_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {
      crustColor: { type: "color3", value: [0.09, 0.05, 0.05] },
      magmaColor: { type: "color3", value: [0.95, 0.32, 0.07] },
      magmaScale: { type: "f32", value: 0.72 },
      flowSpeed: { type: "f32", value: 0.75 }
    },
    fog: true
  });
}

const FLIPBOOK_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const FLIPBOOK_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct FlipbookVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> FlipbookVarying {
  var out: FlipbookVarying;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const FLIPBOOK_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
vec3 srgbToLin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
void main() {
  float idx = floor(clamp(progress, 0.0, 0.9999) * frameCount);
  float col = mod(idx, gridSize.x);
  float row = floor(idx / gridSize.x);
  vec2 cellUv = vec2((col + clamp(vUv.x, 0.02, 0.98)) / gridSize.x, (row + clamp(1.0 - vUv.y, 0.02, 0.98)) / gridSize.y);
  vec4 texel = texture(atlas, cellUv);
  float a = texel.a * alphaScale;
  if (a < 0.006) discard;
  outColor = vec4(srgbToLin(texel.rgb) * tintColor, a);
}`;

const FLIPBOOK_FRAGMENT_WGSL = wgslStage([WGSL_COLOR, WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let idx = floor(clamp(aura.u_progress, 0.0, 0.9999) * aura.u_frameCount);
  let col = a3dModF(idx, aura.u_gridSize.x);
  let row = floor(idx / aura.u_gridSize.x);
  let cellUv = vec2<f32>(
    (col + clamp(vUv.x, 0.02, 0.98)) / aura.u_gridSize.x,
    (row + clamp(1.0 - vUv.y, 0.02, 0.98)) / aura.u_gridSize.y
  );
  let texel = textureSample(u_atlasTexture, u_atlasSampler, cellUv);
  let a = texel.a * aura.u_alphaScale;
  if (a < 0.006) { discard; }
  return vec4<f32>(a3dSrgbToLinear(texel.rgb) * aura.u_tintColor, a);
}`);

const atlasCache = new Map<string, ReturnType<typeof createFlipbookAtlas>>();

function sharedAtlas(kind: FlipbookKind, tint: readonly [number, number, number]) {
  const key = `${kind}:${tint.join(",")}`;
  let entry = atlasCache.get(key);
  if (!entry) {
    entry = createFlipbookAtlas(kind, tint);
    atlasCache.set(key, entry);
  }
  return entry;
}

/**
 * Paired GLSL + WGSL sprite-sheet flipbook material backed by `createFlipbookAtlas("ripple" | "dust")`
 * (`8x4` = 32 procedural RGBA8 frames).
 */
export function flipbookQuadMaterial(
  kind: "ripple" | "dust",
  tintRgb255: readonly [number, number, number],
  progress = 0,
  alphaScale = 0,
  tintLinear: readonly [number, number, number] = [1, 1, 1]
) {
  const sheet = sharedAtlas(kind, tintRgb255);
  return material.custom({
    glsl: { vertex: FLIPBOOK_VERTEX_GLSL, fragment: FLIPBOOK_FRAGMENT_GLSL },
    wgsl: { vertex: FLIPBOOK_VERTEX_WGSL, fragment: FLIPBOOK_FRAGMENT_WGSL },
    uniforms: {
      atlas: { type: "texture2d", value: sheet.texture },
      gridSize: { type: "vec2", value: [sheet.columns, sheet.rows] },
      frameCount: { type: "f32", value: sheet.frameCount },
      progress: { type: "f32", value: progress },
      alphaScale: { type: "f32", value: alphaScale },
      tintColor: { type: "color3", value: [...tintLinear] }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  });
}

let cachedBroadcastLutCubeText: string | null = null;
let cachedBroadcastLutAsset: AuraAssetRef<"lut"> | null = null;

/**
 * Generates an Adobe/Resolve `.cube` 3D LUT string directly from `createGradingLut("broadcast-crisp")`,
 * suitable for `effects.colorGrade({ lut })` and `parseCubeLut(...)`.
 */
export function broadcastCrispCubeText(size = 8): string {
  if (cachedBroadcastLutCubeText && size === 8) return cachedBroadcastLutCubeText;
  const strip = createGradingLut("broadcast-crisp", size);
  const raw = (strip.texture as unknown as { data?: Uint8Array }).data;
  const lines: string[] = [
    'TITLE "Cross Hop Broadcast Crisp"',
    `LUT_3D_SIZE ${size}`,
    "DOMAIN_MIN 0.0 0.0 0.0",
    "DOMAIN_MAX 1.0 1.0 1.0"
  ];
  const width = size * size;
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        if (raw && raw.length >= width * size * 4) {
          const idx = (g * width + (b * size + r)) * 4;
          lines.push(`${(raw[idx]! / 255).toFixed(5)} ${(raw[idx + 1]! / 255).toFixed(5)} ${(raw[idx + 2]! / 255).toFixed(5)}`);
        } else {
          const nr = r / (size - 1);
          const ng = g / (size - 1);
          const nb = b / (size - 1);
          lines.push(`${nr.toFixed(5)} ${ng.toFixed(5)} ${nb.toFixed(5)}`);
        }
      }
    }
  }
  const text = lines.join("\n");
  if (size === 8) cachedBroadcastLutCubeText = text;
  return text;
}

/** Browser-ready `AuraAssetRef<"lut">` for `looks.preset({ grade: { lut } })` (`undefined` in headless Node unit tests). */
export function broadcastCrispLutAsset(): AuraAssetRef<"lut"> | undefined {
  if (typeof window === "undefined") return undefined;
  if (!cachedBroadcastLutAsset) {
    const url = `data:text/plain;charset=utf-8,${encodeURIComponent(broadcastCrispCubeText(8))}`;
    cachedBroadcastLutAsset = defineAuraAssets({
      broadcastCrisp: { type: "lut", format: "cube", url }
    }).broadcastCrisp;
  }
  return cachedBroadcastLutAsset;
}
