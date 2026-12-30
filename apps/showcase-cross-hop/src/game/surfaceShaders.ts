/**
 * Cross Hop WP-14 paired GLSL 300 es + WGSL custom surface & flipbook shaders.
 * Every material provides both `glsl` and `wgsl` stages so `backend: "auto"` runs
 * natively on WebGPU and WebGL2 with zero fallback warnings.
 */
import { defineAuraAssets, game, geometry, material, type AuraAssetRef, type AuraMaterialSpec } from "@aura3d/engine";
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

  // Physical Schlick Fresnel (F0 = 0.02) + variance-preserving GGX sun sparkle + stylized diamond glints
  float F = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  float alphaEff = clamp(sqrt(0.0022 + lostVar * 2.1), 0.045, 0.46);
  float spec = min(chGgxD(max(dot(N, H), 0.0), alphaEff) * F * 0.70 * max(L.y, 0.0), 3.6);
  vec2 spUv = p * 5.2 + vec2(-t * 1.15, t * 0.25);
  float spSeed = chHash21(floor(spUv));
  float spTwinkle = pow(max(0.0, sin(t * (3.6 + spSeed * 4.8) + spSeed * 25.13)), 7.0);
  float spDot = smoothstep(0.84, 0.99, spSeed) * (1.0 - smoothstep(0.06, 0.34, length(fract(spUv) - 0.5)));
  float waterSparkle = spDot * spTwinkle * (0.55 + 0.85 * max(dot(N, H), 0.0)) * causticLod * 1.85;

  // Animated Voronoi bubble-edge shoreline foam + lively current-aligned stylized foam ribbons
  vec2 foamUv = p * 2.15 + vec2(-t * 0.68, 0.0);
  float laceA = chVoronoiEdge(foamUv, t * 0.95);
  float laceB = chVoronoiEdge(foamUv * 2.05 + vec2(-t * 0.35, 1.7), t * 1.25);
  float bubbleLace = mix(0.52, clamp(laceA * 0.72 + laceB * 0.48, 0.0, 1.0), foamLod);
  float bankBand = smoothstep(0.56, 0.96, bankDist + (chNoise(foamUv * 0.85) - 0.5) * 0.16);
  float bankFoam = bankBand * smoothstep(0.15, 0.72, bubbleLace * 0.88 + bankBand * 0.48) * 0.92;
  float logLaneRibbon = (1.0 - smoothstep(0.06, 0.38, bankDist)) * smoothstep(0.48, 0.88, chNoise(vec2(p.x * 0.68 - t * 0.60, p.y * 2.5))) * bubbleLace * 0.32;
  float crestFoam = smoothstep(0.50, 0.88, crest) * bubbleLace * 0.30;
  float foam = clamp(bankFoam + logLaneRibbon + crestFoam, 0.0, 0.94);
  // White lace and glints sweep past the camera with every hop: near it they stay close to the water's own brightness (WCAG 2.3.1).
  float nearCam = 1.0 - smoothstep(8.0, 13.0, distance(cameraPosition, vWorld));
  foam *= 1.0 - 0.72 * nearCam;
  waterSparkle *= 1.0 - 0.85 * nearCam;
  spec *= 1.0 - 0.7 * nearCam;

  vec3 skyRefl = mix(vec3(0.46, 0.72, 0.95), tint * 0.65 + vec3(0.32, 0.46, 0.60), 0.35);
  vec3 col = mix(body, skyRefl, clamp(F * 0.58, 0.02, 0.48)) + foamColor * (spec + waterSparkle);
  col = mix(col, foamColor, foam * 0.82);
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
  let alphaEff = clamp(sqrt(0.0022 + lostVar * 2.1), 0.045, 0.46);
  let spec = min(chGgxD(max(dot(N, H), 0.0), alphaEff) * F * 0.70 * max(L.y, 0.0), 3.6);
  let spUv = p * 5.2 + vec2<f32>(-t * 1.15, t * 0.25);
  let spSeed = a3dHash21(floor(spUv));
  let spTwinkle = a3dPow(max(0.0, sin(t * (3.6 + spSeed * 4.8) + spSeed * 25.13)), 7.0);
  let spDot = smoothstep(0.84, 0.99, spSeed) * (1.0 - smoothstep(0.06, 0.34, length(fract(spUv) - vec2<f32>(0.5))));
  let waterSparkle = spDot * spTwinkle * (0.55 + 0.85 * max(dot(N, H), 0.0)) * causticLod * 1.85;

  let foamUv = p * 2.15 + vec2<f32>(-t * 0.68, 0.0);
  let laceA = chVoronoiEdge(foamUv, t * 0.95);
  let laceB = chVoronoiEdge(foamUv * 2.05 + vec2<f32>(-t * 0.35, 1.7), t * 1.25);
  let bubbleLace = mix(0.52, clamp(laceA * 0.72 + laceB * 0.48, 0.0, 1.0), foamLod);
  let bankBand = smoothstep(0.56, 0.96, bankDist + (a3dValueNoise2(foamUv * 0.85) - 0.5) * 0.16);
  let bankFoam = bankBand * smoothstep(0.15, 0.72, bubbleLace * 0.88 + bankBand * 0.48) * 0.92;
  let logLaneRibbon = (1.0 - smoothstep(0.06, 0.38, bankDist)) * smoothstep(0.48, 0.88, a3dValueNoise2(vec2<f32>(p.x * 0.68 - t * 0.60, p.y * 2.5))) * bubbleLace * 0.32;
  let crestFoam = smoothstep(0.50, 0.88, crest) * bubbleLace * 0.30;
  // White lace and glints sweep past the camera with every hop: near it they stay close to the water's own brightness (WCAG 2.3.1).
  let nearCam = 1.0 - smoothstep(8.0, 13.0, distance(aura.u_cameraPosition, vWorld));
  let foam = clamp(bankFoam + logLaneRibbon + crestFoam, 0.0, 0.94) * (1.0 - 0.72 * nearCam);
  let glint = waterSparkle * (1.0 - 0.85 * nearCam) + spec * (1.0 - 0.7 * nearCam);

  let skyRefl = mix(vec3<f32>(0.46, 0.72, 0.95), tint * 0.65 + vec3<f32>(0.32, 0.46, 0.60), 0.35);
  var col = mix(body, skyRefl, clamp(F * 0.58, 0.02, 0.48)) + aura.u_foamColor * glint;
  col = mix(col, aura.u_foamColor, foam * 0.82);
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
 * Instanced glowing pahoehoe magma-fissure shader (`s-lava`): ropy folded cooled basalt
 * crusts floating over pulsing incandescent convective magma veins (`practical: true`).
 * `glowShare` is how much of its light far lava keeps (upright screens, portraitCalm.ts).
 */
export function lavaMagmaMaterial(glowShare = 1): AuraMaterialSpec {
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
  // Domain-warped ropy pahoehoe folds flowing down the hazard lane
  vec2 warp = vec2(
    vnoise(p * 1.15 + vec2(t * 0.32, -t * 0.14)),
    vnoise(p * 1.15 + vec2(5.2 - t * 0.24, 3.1 + t * 0.18))
  );
  vec2 rp = p + (warp - 0.5) * 1.45;
  float ropeFold = 0.5 + 0.5 * sin(rp.x * 5.8 + sin(rp.y * 3.2) * 1.6 - t * 1.35);
  float n1 = vnoise(rp + vec2(t * 0.35, -t * 0.18));
  float n2 = vnoise(rp * 2.45 - vec2(t * 0.52, t * 0.27));
  float ridge = 1.0 - abs((n1 * 0.58 + n2 * 0.42) * 2.0 - 1.0);
  float fissure = smoothstep(0.46, 0.94, ridge) * 0.86 + smoothstep(0.74, 0.98, 1.0 - ropeFold) * 0.36;
  float edgeGlow = smoothstep(0.34, 0.49, abs(vLocal.z));
  float pulse = 0.86 + 0.14 * sin(t * 3.2 + n1 * 6.28318);
  float heat = clamp((fissure + edgeGlow * 0.48) * pulse, 0.0, 1.0);

  // Subtle iridescent glossy highlight along cooled ropy basalt crests
  vec3 basaltRope = crustColor * (0.72 + 0.58 * ropeFold) + vec3(0.05, 0.03, 0.04) * pow(ropeFold, 4.0);
  vec3 hotCore = vec3(1.85, 1.18, 0.36);
  vec3 ember = max(vInstColor.rgb * 1.15, magmaColor);
  vec3 col = mix(basaltRope, ember, smoothstep(0.16, 0.64, heat));
  col = mix(col, hotCore, smoothstep(0.70, 0.96, heat));
  col *= glowShare;
  // Near the camera the lane is a cooled crust in its instance colour, close to the ground beside it (laneContrast.ts):
  // whole lava lanes pass the camera with every hop (WCAG 2.3.1). Farther away it glows.
  col = mix(col, vInstColor.rgb * (0.84 + 0.32 * heat), 1.0 - smoothstep(10.5, 15.0, distance(cameraPosition, vWorld)));
  a3dWriteSsrMaterial(vec3(0.0, 1.0, 0.0), vWorld, mix(0.78, 0.18, smoothstep(0.28, 0.85, heat)));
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
  let warp = vec2<f32>(
    a3dValueNoise2(p * 1.15 + vec2<f32>(t * 0.32, -t * 0.14)),
    a3dValueNoise2(p * 1.15 + vec2<f32>(5.2 - t * 0.24, 3.1 + t * 0.18))
  );
  let rp = p + (warp - vec2<f32>(0.5)) * 1.45;
  let ropeFold = 0.5 + 0.5 * sin(rp.x * 5.8 + sin(rp.y * 3.2) * 1.6 - t * 1.35);
  let n1 = a3dValueNoise2(rp + vec2<f32>(t * 0.35, -t * 0.18));
  let n2 = a3dValueNoise2(rp * 2.45 - vec2<f32>(t * 0.52, t * 0.27));
  let ridge = 1.0 - abs((n1 * 0.58 + n2 * 0.42) * 2.0 - 1.0);
  let fissure = smoothstep(0.46, 0.94, ridge) * 0.86 + smoothstep(0.74, 0.98, 1.0 - ropeFold) * 0.36;
  let edgeGlow = smoothstep(0.34, 0.49, abs(vLocal.z));
  let pulse = 0.86 + 0.14 * sin(t * 3.2 + n1 * 6.28318);
  let heat = clamp((fissure + edgeGlow * 0.48) * pulse, 0.0, 1.0);

  let basaltRope = aura.u_crustColor * (0.72 + 0.58 * ropeFold) + vec3<f32>(0.05, 0.03, 0.04) * a3dPow(ropeFold, 4.0);
  let hotCore = vec3<f32>(1.85, 1.18, 0.36);
  let ember = max(vInstColor.rgb * 1.15, aura.u_magmaColor);
  var col = mix(basaltRope, ember, smoothstep(0.16, 0.64, heat));
  col = mix(col, hotCore, smoothstep(0.70, 0.96, heat));
  col = col * aura.u_glowShare;
  // Near the camera the lane is a cooled crust in its instance colour, close to the ground beside it (laneContrast.ts):
  // whole lava lanes pass the camera with every hop (WCAG 2.3.1). Farther away it glows.
  col = mix(col, vInstColor.rgb * (0.84 + 0.32 * heat), 1.0 - smoothstep(10.5, 15.0, distance(aura.u_cameraPosition, vWorld)));
  let fogged = a3dApplyEnvironmentFog(col, vWorld, fragCoord.xy);
  a3dWriteSsrMaterial(vec3<f32>(0.0, 1.0, 0.0), vWorld, mix(0.78, 0.18, smoothstep(0.28, 0.85, heat)));
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    ...material.custom({
      glsl: { vertex: INSTANCED_SURFACE_VERTEX_GLSL, fragment: fragmentGlsl },
      wgsl: { vertex: INSTANCED_SURFACE_VERTEX_WGSL, fragment: fragmentWgsl },
      uniforms: {
        crustColor: { type: "color3", value: [0.09, 0.05, 0.05] },
        magmaColor: { type: "color3", value: [0.98, 0.34, 0.08] },
        glowShare: { type: "f32", value: glowShare },
        magmaScale: { type: "f32", value: 0.78 },
        flowSpeed: { type: "f32", value: 0.75 }
      },
      fog: true
    }),
    practical: true
  };
}

// ---------------------------------------------------------------- Damp Reflective Tarmac Asphalt (GLSL + WGSL)

const ASPHALT_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>
#include <a3d_ssr>
in vec3 vWorld;
in vec3 vLocal;
in vec4 vInstColor;
out vec4 outColor;

float chAsphHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float chAsphNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(chAsphHash(i), chAsphHash(i + vec2(1.0, 0.0)), u.x),
    mix(chAsphHash(i + vec2(0.0, 1.0)), chAsphHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float chAsphFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * chAsphNoise(p);
    p = p * 2.07 + vec2(9.1, 4.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 wp = vWorld.xz;
  float grain = chAsphNoise(wp * 14.5) * 0.65 + chAsphNoise(wp * 34.0) * 0.35;
  float puddleField = chAsphFbm(wp * vec2(0.28, 0.62) + vec2(3.4, -1.9));
  float wetMask = smoothstep(0.46, 0.66, puddleField);
  float deepPuddle = smoothstep(0.58, 0.72, puddleField);

  // Subtle dual wheel-track sheen along road center
  float wheelTrack = exp(-pow((abs(vLocal.z) - 0.22) * 7.5, 2.0));
  float curbShade = smoothstep(0.40, 0.50, abs(vLocal.z));

  vec3 baseTarmac = clamp(vInstColor.rgb, vec3(0.015), vec3(0.65)) * (0.86 + 0.26 * grain);
  baseTarmac *= mix(1.0, 0.62, wetMask * 0.75 + deepPuddle * 0.25);
  baseTarmac *= mix(1.0, 0.80, curbShade);

  // Micro-rippled wet tarmac normal (flattens to mirror-smooth inside puddles)
  float gx = chAsphNoise((wp + vec2(0.03, 0.0)) * 11.0) - chAsphNoise((wp - vec2(0.03, 0.0)) * 11.0);
  float gz = chAsphNoise((wp + vec2(0.0, 0.03)) * 11.0) - chAsphNoise((wp - vec2(0.0, 0.03)) * 11.0);
  float bumpAmp = mix(0.24, 0.02, deepPuddle);
  vec3 N = normalize(vec3(-gx * bumpAmp, 1.0, -gz * bumpAmp));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(length(u_a3dSunDirection) > 0.1 ? u_a3dSunDirection : vec3(-0.42, 0.78, 0.45));
  vec3 H = normalize(L + V);

  float shadow = a3dSunShadowAuto(vWorld, N);
  float ndl = max(dot(N, L), 0.0);
  float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
  float rough = mix(mix(0.76, 0.34, wetMask), 0.08, deepPuddle);
  rough = max(0.06, rough - wheelTrack * 0.10);

  // Crisp glossy specular + damp puddle sky/neon reflections
  float specPow = mix(18.0, 140.0, 1.0 - rough);
  float spec = pow(max(dot(N, H), 0.0), specPow) * mix(0.10, 0.95, wetMask) * (0.4 + 0.6 * shadow);
  // Subtle neon-district reflection bands when tarmac is dark night asphalt
  float isNight = 1.0 - smoothstep(0.05, 0.18, dot(vInstColor.rgb, vec3(0.3, 0.59, 0.11)));
  float neonWave = 0.5 + 0.5 * sin(wp.x * 0.52 + uTime * 0.35);
  vec3 reflCol = mix(
    vec3(0.38, 0.50, 0.68),
    mix(vec3(0.18, 0.76, 0.96), vec3(0.96, 0.24, 0.76), neonWave) * 0.85,
    isNight
  );

  vec3 lit = baseTarmac * (0.36 + 0.82 * ndl * mix(0.38, 1.0, shadow))
           + reflCol * fresnel * (0.14 + 0.62 * deepPuddle + 0.22 * wetMask)
           + vec3(0.95, 0.92, 0.86) * spec;

  a3dWriteSsrMaterial(N, vWorld, rough, 0.0, vec3(0.04));
  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}`;

const ASPHALT_FRAGMENT_WGSL = wgslStage(["#include <a3d_scene>", "#include <a3d_shadow>", "#include <a3d_ssr>", WGSL_MATH, WGSL_NOISE, WGSL_PBR_MICRO, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
fn chAsphFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var v = 0.0;
  var a = 0.5;
  for (var i: i32 = 0; i < 3; i = i + 1) {
    v = v + a * a3dValueNoise2(p);
    p = p * 2.07 + vec2<f32>(9.1, 4.7);
    a = a * 0.5;
  }
  return v;
}

@fragment fn fs_main(
  @location(0) vWorld: vec3<f32>,
  @location(1) vLocal: vec3<f32>,
  @location(2) vInstColor: vec4<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let wp = vWorld.xz;
  let grain = a3dValueNoise2(wp * 14.5) * 0.65 + a3dValueNoise2(wp * 34.0) * 0.35;
  let puddleField = chAsphFbm(wp * vec2<f32>(0.28, 0.62) + vec2<f32>(3.4, -1.9));
  let wetMask = smoothstep(0.46, 0.66, puddleField);
  let deepPuddle = smoothstep(0.58, 0.72, puddleField);

  let wheelDelta = (abs(vLocal.z) - 0.22) * 7.5;
  let wheelTrack = exp(-(wheelDelta * wheelDelta));
  let curbShade = smoothstep(0.40, 0.50, abs(vLocal.z));

  var baseTarmac = clamp(vInstColor.rgb, vec3<f32>(0.015), vec3<f32>(0.65)) * (0.86 + 0.26 * grain);
  baseTarmac = baseTarmac * mix(1.0, 0.62, wetMask * 0.75 + deepPuddle * 0.25);
  baseTarmac = baseTarmac * mix(1.0, 0.80, curbShade);

  let gx = a3dValueNoise2((wp + vec2<f32>(0.03, 0.0)) * 11.0) - a3dValueNoise2((wp - vec2<f32>(0.03, 0.0)) * 11.0);
  let gz = a3dValueNoise2((wp + vec2<f32>(0.0, 0.03)) * 11.0) - a3dValueNoise2((wp - vec2<f32>(0.0, 0.03)) * 11.0);
  let bumpAmp = mix(0.24, 0.02, deepPuddle);
  let N = normalize(vec3<f32>(-gx * bumpAmp, 1.0, -gz * bumpAmp));
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let hasSceneSun = length(aura.u_a3dSunDirection) > 0.1;
  let L = normalize(select(vec3<f32>(-0.42, 0.78, 0.45), aura.u_a3dSunDirection, hasSceneSun));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));

  let shadow = a3dSunShadowPx(vWorld, N, L, fragCoord.xy);
  let ndl = max(dot(N, L), 0.0);
  let fresnel = 0.04 + 0.96 * a3dPow(1.0 - max(dot(N, V), 0.0), 4.0);
  var rough = mix(mix(0.76, 0.34, wetMask), 0.08, deepPuddle);
  rough = max(0.06, rough - wheelTrack * 0.10);

  let specPow = mix(18.0, 140.0, 1.0 - rough);
  let spec = a3dPow(max(dot(N, H), 0.0), specPow) * mix(0.10, 0.95, wetMask) * (0.4 + 0.6 * shadow);
  let isNight = 1.0 - smoothstep(0.05, 0.18, dot(vInstColor.rgb, vec3<f32>(0.3, 0.59, 0.11)));
  let neonWave = 0.5 + 0.5 * sin(wp.x * 0.52 + aura.u_time * 0.35);
  let reflCol = mix(
    vec3<f32>(0.38, 0.50, 0.68),
    mix(vec3<f32>(0.18, 0.76, 0.96), vec3<f32>(0.96, 0.24, 0.76), neonWave) * 0.85,
    isNight
  );

  let lit = baseTarmac * (0.36 + 0.82 * ndl * mix(0.38, 1.0, shadow))
          + reflCol * fresnel * (0.14 + 0.62 * deepPuddle + 0.22 * wetMask)
          + vec3<f32>(0.95, 0.92, 0.86) * spec;

  let fogged = a3dApplyEnvironmentFog(max(lit, vec3<f32>(0.0)), vWorld, fragCoord.xy);
  a3dWriteSsrMaterialPbr(N, vWorld, rough, 0.0, vec3<f32>(0.04));
  return vec4<f32>(fogged, 1.0);
}`);

/** Paired GLSL + WGSL damp reflective tarmac material for road & tram lanes (`s-asphalt`). */
export function dampAsphaltMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: INSTANCED_SURFACE_VERTEX_GLSL, fragment: ASPHALT_FRAGMENT_GLSL },
    wgsl: { vertex: INSTANCED_SURFACE_VERTEX_WGSL, fragment: ASPHALT_FRAGMENT_WGSL },
    receiveShadow: true,
    fog: true
  });
}

// ---------------------------------------------------------------- 3D Parallax Lit Neon Buildings & Signage (GLSL + WGSL)

const BUILDING_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vWorld;
out vec3 vLocal;
out vec3 vNormal;
out vec3 vLocalNormal;
out vec3 vInstScale;
out vec3 vInstSeed;
out vec4 vInstColor;
void main() {
  vec3 sc = vec3(
    length(instanceMatrix[0].xyz),
    length(instanceMatrix[1].xyz),
    length(instanceMatrix[2].xyz)
  );
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vLocal = position;
  vLocalNormal = normalize(normal);
  mat3 instRot = mat3(
    instanceMatrix[0].xyz / max(sc.x, 1e-4),
    instanceMatrix[1].xyz / max(sc.y, 1e-4),
    instanceMatrix[2].xyz / max(sc.z, 1e-4)
  );
  vNormal = normalize(mat3(modelMatrix) * instRot * normal);
  vInstScale = sc;
  vInstSeed = instanceMatrix[3].xyz;
  vInstColor = instanceColor;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const BUILDING_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct BuildingVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vLocal: vec3<f32>,
  @location(2) vNormal: vec3<f32>,
  @location(3) vLocalNormal: vec3<f32>,
  @location(4) vInstScale: vec3<f32>,
  @location(5) vInstSeed: vec3<f32>,
  @location(6) vInstColor: vec4<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  ${WGSL_INSTANCE_INPUTS},
  @location(12) a_instanceColor: vec4<f32>
) -> BuildingVarying {
  var out: BuildingVarying;
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let sc = vec3<f32>(
    length(instanceMatrix[0].xyz),
    length(instanceMatrix[1].xyz),
    length(instanceMatrix[2].xyz)
  );
  let world = aura.u_modelMatrix * instanceMatrix * vec4<f32>(a_position, 1.0);
  let c0 = instanceMatrix[0].xyz / max(sc.x, 1e-4);
  let c1 = instanceMatrix[1].xyz / max(sc.y, 1e-4);
  let c2 = instanceMatrix[2].xyz / max(sc.z, 1e-4);
  let instN = c0 * a_normal.x + c1 * a_normal.y + c2 * a_normal.z;
  out.vWorld = world.xyz;
  out.vLocal = a_position;
  out.vLocalNormal = normalize(a_normal);
  out.vNormal = normalize((aura.u_modelMatrix * vec4<f32>(instN, 0.0)).xyz);
  out.vInstScale = sc;
  out.vInstSeed = instanceMatrix[3].xyz;
  out.vInstColor = a_instanceColor;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}`);

const BUILDING_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_ssr>
in vec3 vWorld;
in vec3 vLocal;
in vec3 vNormal;
in vec3 vLocalNormal;
in vec3 vInstScale;
in vec3 vInstSeed;
in vec4 vInstColor;
out vec4 outColor;

float bHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(vec3(-0.35, 0.78, 0.52));
  float ndl = max(dot(N, L), 0.0);

  // Only full architectural towers get 3D parallax windows & neon storefronts; fence rails/signs/basalt stay clean!
  float isTower = step(1.22, vInstScale.x) * step(1.32, vInstScale.y) * step(1.22, vInstScale.z);
  if (isTower < 0.5) {
    vec3 col = clamp(vInstColor.rgb, vec3(0.02), vec3(1.0)) * (0.42 + 0.68 * ndl);
    a3dWriteSsrMaterial(N, vWorld, 0.66);
    outColor = vec4(col, 1.0);
    return;
  }

  float bSeed = bHash21(floor(vInstSeed.xz * 2.0));
  // Detect Neon District vibrant accent colors (high saturation pink/cyan) vs Downtown slate towers
  float maxC = max(vInstColor.r, max(vInstColor.g, vInstColor.b));
  float minC = min(vInstColor.r, min(vInstColor.g, vInstColor.b));
  float sat = (maxC - minC) / max(maxC, 1e-4);
  float isNeon = smoothstep(0.28, 0.58, sat) + step(0.18, vInstColor.b - vInstColor.r * 0.85) * 0.65;
  isNeon = clamp(isNeon, 0.0, 1.0);

  // Architectural facade base: sleek dark obsidian-slate concrete (NEVER flat solid pink or cyan!)
  vec3 neonPrimary = sat > 0.35
    ? normalize(vInstColor.rgb + vec3(0.05)) * 1.35
    : (bSeed < 0.5 ? vec3(0.18, 0.96, 1.25) : vec3(1.25, 0.22, 0.88));
  vec3 neonSecondary = bSeed < 0.5 ? vec3(1.22, 0.26, 0.82) : vec3(0.22, 0.98, 1.18);
  vec3 facadeBase = mix(
    vec3(0.20, 0.24, 0.31) * (0.85 + 0.30 * bSeed),
    vec3(0.042, 0.050, 0.088) * (0.85 + 0.30 * bSeed),
    isNeon
  );

  // Rooftop surface
  if (abs(vLocalNormal.y) > 0.65) {
    float edgeDist = max(abs(vLocal.x), abs(vLocal.z));
    float parapet = smoothstep(0.41, 0.47, edgeDist);
    float hvac = step(abs(vLocal.x - 0.08), 0.16) * step(abs(vLocal.z + 0.05), 0.14);
    vec3 roofCol = facadeBase * mix(0.68, 1.25, parapet) * (0.38 + 0.72 * ndl);
    roofCol = mix(roofCol, facadeBase * 0.45, hvac * 0.55);
    // Glowing rooftop neon crown accent rail in Neon District
    float crownRim = smoothstep(0.445, 0.485, edgeDist) * isNeon;
    roofCol += neonPrimary * crownRim * 0.95;
    a3dWriteSsrMaterial(N, vWorld, 0.72);
    outColor = vec4(mix(vec3(towerMid), roofCol, towerShare), 1.0);
    return;
  }

  // Wall-face local coordinates in world meters
  bool xFace = abs(vLocalNormal.x) > 0.5;
  float faceW = xFace ? vInstScale.z : vInstScale.x;
  float wallU = ((xFace ? vLocal.z : vLocal.x) + 0.5) * faceW;
  float wallV = (vLocal.y + 0.5) * vInstScale.y;

  // Tangent-space view ray for true 3D interior room parallax
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
  vec3 B = vec3(0.0, 1.0, 0.0);
  vec3 viewTan = vec3(dot(V, T), dot(V, B), max(dot(V, N), 0.12));

  // Window bay grid (0.58 m wide x 0.64 m floor-to-floor)
  vec2 grid = vec2(wallU / 0.58, wallV / 0.64);
  vec2 cell = floor(grid);
  vec2 f = fract(grid);

  float marginX = step(0.14, f.x) * step(f.x, 0.86);
  float marginY = step(0.16, f.y) * step(f.y, 0.82);
  float inWindow = marginX * marginY * step(0.82, wallV) * step(wallV, vInstScale.y - 0.18);

  vec3 col = facadeBase * (0.42 + 0.68 * ndl);
  // Subtle concrete panel seam lines
  float panelLine = 1.0 - smoothstep(0.0, 0.06, min(f.y, 1.0 - f.y)) * 0.28;
  col *= panelLine;

  float rough = 0.72;
  if (inWindow > 0.5) {
    // Ray-box 3D interior parallax inside the recessed room
    vec2 winUv = (vec2(f.x, f.y) - vec2(0.14, 0.16)) / vec2(0.72, 0.66);
    vec2 p2 = winUv * 2.0 - 1.0;
    vec3 rd = normalize(vec3(-viewTan.x, -viewTan.y, -viewTan.z * 1.35));
    float tx = (sign(rd.x) - p2.x) / (abs(rd.x) > 1e-4 ? rd.x : 1e-4);
    float ty = (sign(rd.y) - p2.y) / (abs(rd.y) > 1e-4 ? rd.y : 1e-4);
    float tz = -1.65 / min(rd.z, -0.08);
    float tHit = min(min(tx, ty), tz);
    vec3 hitP = vec3(p2, 0.0) + rd * tHit;

    float roomHash = bHash21(cell + vec2(bSeed * 53.0, bSeed * 29.0));
    float litProb = mix(0.45, 0.78, isNeon);
    float isLit = step(1.0 - litProb, roomHash);

    // Rich room palette: warm tungsten amber, soft jade-cyan, rose-magenta cyber studio
    float palPick = fract(roomHash * 17.3);
    vec3 roomHue = palPick < 0.45
      ? vec3(1.15, 0.80, 0.42)
      : (palPick < 0.75 ? mix(vec3(0.68, 0.90, 1.05), neonPrimary, isNeon * 0.78) : mix(vec3(0.98, 0.76, 0.62), neonSecondary, isNeon * 0.82));

    // Distinct interior ceiling, back wall, side walls, and warm ceiling lamp pool
    float isBack = step(abs(tHit - tz), 0.02);
    float isCeil = step(abs(tHit - ty), 0.02) * step(0.0, hitP.y);
    float isFloor = step(abs(tHit - ty), 0.02) * step(hitP.y, 0.0);
    float depthShade = mix(1.0, 0.56, clamp(-hitP.z / 1.65, 0.0, 1.0));
    // Venetian blind / furniture silhouette bars inside the room
    float blind = 1.0 - step(0.68, winUv.y) * (0.4 + 0.3 * sin(winUv.y * 42.0));
    float lampGlow = isCeil * (1.0 - smoothstep(0.15, 0.75, length(hitP.xz - vec2(0.0, -0.8))));

    vec3 roomCol = roomHue * depthShade * (0.55 + 0.45 * isBack + 0.55 * lampGlow - 0.32 * isFloor) * blind;
    // Slight dark reflection for unlit rooms
    float fres = 0.06 + 0.94 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
    vec3 glassRefl = mix(vec3(0.18, 0.28, 0.46), neonPrimary * 0.38 + vec3(0.08, 0.14, 0.28), isNeon);
    vec3 unlitCol = vec3(0.025, 0.035, 0.065) + glassRefl * fres;
    float flicker = 0.94 + 0.06 * sin(uTime * 2.5 + roomHash * 31.4);
    col = mix(unlitCol, roomCol * (0.95 + 0.45 * isNeon) * flicker + glassRefl * fres * 0.35, isLit);
    rough = 0.14;
  }

  // Ground-floor Neon Storefront Signage + Vertical Cyber Kanban Sign Strips
  float storefrontBand = step(0.12, wallV) * step(wallV, 0.78);
  if (storefrontBand > 0.5) {
    float su = fract(wallU * 0.92);
    float sv = (wallV - 0.12) / 0.66;
    float signFrame = step(0.08, su) * step(su, 0.92) * step(0.58, sv) * step(sv, 0.92);
    float signBorder = signFrame * (1.0 - step(0.13, su) * step(su, 0.87) * step(0.65, sv) * step(sv, 0.85));
    // Stylized glowing neon glyph strokes inside the storefront marquee
    float glyphCell = floor(su * 10.0);
    float glyphOn = step(0.32, bHash21(vec2(glyphCell, floor(vInstSeed.z * 3.0) + bSeed * 19.0)));
    float glyphStroke = signFrame * step(0.68, sv) * step(sv, 0.82) * glyphOn * step(0.22, fract(su * 10.0)) * step(fract(su * 10.0), 0.78);
    // Warm lit shop window beneath the neon marquee
    float shopGlass = step(0.12, su) * step(su, 0.88) * step(0.06, sv) * step(sv, 0.50);
    vec3 marqueeCol = mix(neonPrimary, neonSecondary, step(0.5, fract(bSeed * 5.7)));
    float signPulse = 0.88 + 0.12 * sin(uTime * 3.8 + bSeed * 18.0);
    col = mix(col, vec3(0.03, 0.035, 0.06), signFrame);
    col += marqueeCol * (signBorder * 1.15 + glyphStroke * 1.45) * (0.45 + 0.95 * isNeon) * signPulse;
    col = mix(col, vec3(0.85, 0.68, 0.42) * (0.55 + 0.45 * isNeon) + marqueeCol * 0.25, shopGlass * 0.78);
    rough = mix(rough, 0.18, shopGlass);
  }

  // Vertical neon blade sign accent along one corner edge of Neon District skyscrapers
  float cornerEdge = step(faceW - 0.24, wallU) * step(1.0, wallV) * step(wallV, vInstScale.y - 0.35);
  float cornerPulse = 0.82 + 0.18 * sin(uTime * 4.5 + vInstSeed.x);
  col += neonSecondary * cornerEdge * isNeon * 0.95 * cornerPulse;

  a3dWriteSsrMaterial(N, vWorld, rough);
  outColor = vec4(mix(vec3(towerMid), max(col, vec3(0.0)), towerShare), 1.0);
}`;

const BUILDING_FRAGMENT_WGSL = wgslStage(["#include <a3d_ssr>", WGSL_MATH, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
fn bHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

@fragment fn fs_main(
  @location(0) vWorld: vec3<f32>,
  @location(1) vLocal: vec3<f32>,
  @location(2) vNormal: vec3<f32>,
  @location(3) vLocalNormal: vec3<f32>,
  @location(4) vInstScale: vec3<f32>,
  @location(5) vInstSeed: vec3<f32>,
  @location(6) vInstColor: vec4<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));
  let L = normalize(vec3<f32>(-0.35, 0.78, 0.52));
  let ndl = max(dot(N, L), 0.0);

  let isTower = step(1.22, vInstScale.x) * step(1.32, vInstScale.y) * step(1.22, vInstScale.z);
  if (isTower < 0.5) {
    let col = clamp(vInstColor.rgb, vec3<f32>(0.02), vec3<f32>(1.0)) * (0.42 + 0.68 * ndl);
    let fogged = a3dApplyEnvironmentFog(col, vWorld, fragCoord.xy);
    a3dWriteSsrMaterial(N, vWorld, 0.66);
    return vec4<f32>(fogged, 1.0);
  }

  let bSeed = bHash21(floor(vInstSeed.xz * 2.0));
  let maxC = max(vInstColor.r, max(vInstColor.g, vInstColor.b));
  let minC = min(vInstColor.r, min(vInstColor.g, vInstColor.b));
  let sat = (maxC - minC) / max(maxC, 1e-4);
  let isNeon = clamp(smoothstep(0.28, 0.58, sat) + step(0.18, vInstColor.b - vInstColor.r * 0.85) * 0.65, 0.0, 1.0);

  let fallbackPrimary = select(vec3<f32>(1.25, 0.22, 0.88), vec3<f32>(0.18, 0.96, 1.25), bSeed < 0.5);
  let neonPrimary = select(fallbackPrimary, normalize(vInstColor.rgb + vec3<f32>(0.05)) * 1.35, sat > 0.35);
  let neonSecondary = select(vec3<f32>(0.22, 0.98, 1.18), vec3<f32>(1.22, 0.26, 0.82), bSeed < 0.5);
  let facadeBase = mix(
    vec3<f32>(0.20, 0.24, 0.31) * (0.85 + 0.30 * bSeed),
    vec3<f32>(0.042, 0.050, 0.088) * (0.85 + 0.30 * bSeed),
    isNeon
  );

  if (abs(vLocalNormal.y) > 0.65) {
    let edgeDist = max(abs(vLocal.x), abs(vLocal.z));
    let parapet = smoothstep(0.41, 0.47, edgeDist);
    let hvac = step(abs(vLocal.x - 0.08), 0.16) * step(abs(vLocal.z + 0.05), 0.14);
    var roofCol = facadeBase * mix(0.68, 1.25, parapet) * (0.38 + 0.72 * ndl);
    roofCol = mix(roofCol, facadeBase * 0.45, hvac * 0.55);
    let crownRim = smoothstep(0.445, 0.485, edgeDist) * isNeon;
    roofCol = roofCol + neonPrimary * crownRim * 0.95;
    let foggedRoof = a3dApplyEnvironmentFog(mix(vec3<f32>(aura.u_towerMid), roofCol, aura.u_towerShare), vWorld, fragCoord.xy);
    a3dWriteSsrMaterial(N, vWorld, 0.72);
    return vec4<f32>(foggedRoof, 1.0);
  }

  let xFace = abs(vLocalNormal.x) > 0.5;
  let faceW = select(vInstScale.x, vInstScale.z, xFace);
  let wallU = (select(vLocal.x, vLocal.z, xFace) + 0.5) * faceW;
  let wallV = (vLocal.y + 0.5) * vInstScale.y;

  let T = a3dSafeNormalize3(cross(vec3<f32>(0.0, 1.0, 0.0), N), vec3<f32>(1.0, 0.0, 0.0));
  let B = vec3<f32>(0.0, 1.0, 0.0);
  let viewTan = vec3<f32>(dot(V, T), dot(V, B), max(dot(V, N), 0.12));

  let grid = vec2<f32>(wallU / 0.58, wallV / 0.64);
  let cell = floor(grid);
  let f = fract(grid);

  let marginX = step(0.14, f.x) * step(f.x, 0.86);
  let marginY = step(0.16, f.y) * step(f.y, 0.82);
  let inWindow = marginX * marginY * step(0.82, wallV) * step(wallV, vInstScale.y - 0.18);

  var col = facadeBase * (0.42 + 0.68 * ndl);
  let panelLine = 1.0 - smoothstep(0.0, 0.06, min(f.y, 1.0 - f.y)) * 0.28;
  col = col * panelLine;

  var rough = 0.72;
  if (inWindow > 0.5) {
    let winUv = (vec2<f32>(f.x, f.y) - vec2<f32>(0.14, 0.16)) / vec2<f32>(0.72, 0.66);
    let p2 = winUv * 2.0 - vec2<f32>(1.0);
    let rd = normalize(vec3<f32>(-viewTan.x, -viewTan.y, -viewTan.z * 1.35));
    let dxSafe = select(1e-4, rd.x, abs(rd.x) > 1e-4);
    let dySafe = select(1e-4, rd.y, abs(rd.y) > 1e-4);
    let tx = (sign(rd.x) - p2.x) / dxSafe;
    let ty = (sign(rd.y) - p2.y) / dySafe;
    let tz = -1.65 / min(rd.z, -0.08);
    let tHit = min(min(tx, ty), tz);
    let hitP = vec3<f32>(p2.x, p2.y, 0.0) + rd * tHit;

    let roomHash = bHash21(cell + vec2<f32>(bSeed * 53.0, bSeed * 29.0));
    let litProb = mix(0.45, 0.78, isNeon);
    let isLit = step(1.0 - litProb, roomHash);

    let palPick = fract(roomHash * 17.3);
    let coolRoom = mix(vec3<f32>(0.68, 0.90, 1.05), neonPrimary, isNeon * 0.78);
    let roseRoom = mix(vec3<f32>(0.98, 0.76, 0.62), neonSecondary, isNeon * 0.82);
    let roomHue = select(select(roseRoom, coolRoom, palPick < 0.75), vec3<f32>(1.15, 0.80, 0.42), palPick < 0.45);

    let isBack = step(abs(tHit - tz), 0.02);
    let isCeil = step(abs(tHit - ty), 0.02) * step(0.0, hitP.y);
    let isFloor = step(abs(tHit - ty), 0.02) * step(hitP.y, 0.0);
    let depthShade = mix(1.0, 0.56, clamp(-hitP.z / 1.65, 0.0, 1.0));
    let blind = 1.0 - step(0.68, winUv.y) * (0.4 + 0.3 * sin(winUv.y * 42.0));
    let lampGlow = isCeil * (1.0 - smoothstep(0.15, 0.75, length(hitP.xz - vec2<f32>(0.0, -0.8))));

    let roomCol = roomHue * depthShade * (0.55 + 0.45 * isBack + 0.55 * lampGlow - 0.32 * isFloor) * blind;
    let fres = 0.06 + 0.94 * a3dPow(1.0 - max(dot(N, V), 0.0), 4.0);
    let glassRefl = mix(vec3<f32>(0.18, 0.28, 0.46), neonPrimary * 0.38 + vec3<f32>(0.08, 0.14, 0.28), isNeon);
    let unlitCol = vec3<f32>(0.025, 0.035, 0.065) + glassRefl * fres;
    let flicker = 0.94 + 0.06 * sin(aura.u_time * 2.5 + roomHash * 31.4);
    col = mix(unlitCol, roomCol * (0.95 + 0.45 * isNeon) * flicker + glassRefl * fres * 0.35, isLit);
    rough = 0.14;
  }

  let storefrontBand = step(0.12, wallV) * step(wallV, 0.78);
  if (storefrontBand > 0.5) {
    let su = fract(wallU * 0.92);
    let sv = (wallV - 0.12) / 0.66;
    let signFrame = step(0.08, su) * step(su, 0.92) * step(0.58, sv) * step(sv, 0.92);
    let signBorder = signFrame * (1.0 - step(0.13, su) * step(su, 0.87) * step(0.65, sv) * step(sv, 0.85));
    let glyphCell = floor(su * 10.0);
    let glyphOn = step(0.32, bHash21(vec2<f32>(glyphCell, floor(vInstSeed.z * 3.0) + bSeed * 19.0)));
    let glyphStroke = signFrame * step(0.68, sv) * step(sv, 0.82) * glyphOn * step(0.22, fract(su * 10.0)) * step(fract(su * 10.0), 0.78);
    let shopGlass = step(0.12, su) * step(su, 0.88) * step(0.06, sv) * step(sv, 0.50);
    let marqueeCol = mix(neonPrimary, neonSecondary, step(0.5, fract(bSeed * 5.7)));
    let signPulse = 0.88 + 0.12 * sin(aura.u_time * 3.8 + bSeed * 18.0);
    col = mix(col, vec3<f32>(0.03, 0.035, 0.06), signFrame);
    col = col + marqueeCol * (signBorder * 1.15 + glyphStroke * 1.45) * (0.45 + 0.95 * isNeon) * signPulse;
    col = mix(col, vec3<f32>(0.85, 0.68, 0.42) * (0.55 + 0.45 * isNeon) + marqueeCol * 0.25, shopGlass * 0.78);
    rough = mix(rough, 0.18, shopGlass);
  }

  let cornerEdge = step(faceW - 0.24, wallU) * step(1.0, wallV) * step(wallV, vInstScale.y - 0.35);
  let cornerPulse = 0.82 + 0.18 * sin(aura.u_time * 4.5 + vInstSeed.x);
  col = col + neonSecondary * cornerEdge * isNeon * 0.95 * cornerPulse;

  let fogged = a3dApplyEnvironmentFog(mix(vec3<f32>(aura.u_towerMid), max(col, vec3<f32>(0.0)), aura.u_towerShare), vWorld, fragCoord.xy);
  a3dWriteSsrMaterial(N, vWorld, rough);
  return vec4<f32>(fogged, 1.0);
}`);

/**
 * Paired GLSL + WGSL 3D parallax lit window & neon storefront signage shader for Cross Hop's
 * Neon District & Downtown towers (eliminates flat solid pink & cyan untextured blocks!).
 * `calm`: contrast kept, and the brightness it is kept around (upright screens, portraitCalm.ts).
 */
export function neonBuildingParallaxMaterial(calm: { readonly share: number; readonly mid: number } = { share: 1, mid: 0 }): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: BUILDING_VERTEX_GLSL, fragment: BUILDING_FRAGMENT_GLSL },
    wgsl: { vertex: BUILDING_VERTEX_WGSL, fragment: BUILDING_FRAGMENT_WGSL },
    uniforms: { towerShare: { type: "f32", value: calm.share }, towerMid: { type: "f32", value: calm.mid } },
    fog: true
  });
}

// ---------------------------------------------------------------- Drifting Blossom Petals (GLSL + WGSL)

const PETAL_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec2 vPetalUv;
out float vPetalShade;

void main() {
  // Position holds local volume anchor; normal encodes (quadX, quadY, seed)
  float seed = normal.z;
  float t = uTime * motionScale;
  float ph = seed * 6.2831853;
  float fallSpan = 5.4;
  float yDrop = mod(position.y - t * (0.55 + fract(seed * 7.3) * 0.42), fallSpan) + 0.35;
  float xDrift = mod(position.x + t * (0.75 + fract(seed * 3.7) * 0.45) + sin(t * 1.4 + ph) * 0.65 + 14.0, 28.0) - 14.0;
  float zDrift = position.z + cos(t * 1.1 + ph * 1.7) * 0.55;
  vec3 center = vec3(xDrift, yDrop, zDrift);

  // Tumbling 3D petal quad
  float rotA = t * (2.2 + fract(seed * 9.1) * 1.8) + ph;
  float rotB = t * (1.5 + fract(seed * 5.3) * 1.4) + ph * 0.7;
  float sz = 0.055 + fract(seed * 11.7) * 0.045;
  vec3 axisU = vec3(cos(rotA), sin(rotB) * 0.6, sin(rotA));
  vec3 axisV = vec3(-sin(rotA) * 0.5, cos(rotB), cos(rotA) * 0.5);
  vec3 localPos = center + (axisU * normal.x + axisV * normal.y) * sz;

  vPetalUv = uv;
  vPetalShade = 0.75 + 0.25 * sin(rotB * 2.0 + seed * 12.0);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(localPos, 1.0);
}`;

const PETAL_FRAGMENT_GLSL = /* glsl */ `
in vec2 vPetalUv;
in float vPetalShade;
out vec4 outColor;

void main() {
  vec2 p = vPetalUv * 2.0 - 1.0;
  // Soft notched blossom petal silhouette
  float notch = smoothstep(0.55, 0.95, p.y) * (1.0 - smoothstep(0.0, 0.28, abs(p.x)));
  float d = length(vec2(p.x * 1.25, p.y * 0.92)) + notch * 0.35;
  if (d > 0.94) discard;
  vec3 col = mix(vec3(1.0, 0.76, 0.86), vec3(1.0, 0.94, 0.97), smoothstep(-0.6, 0.8, p.y)) * vPetalShade;
  outColor = vec4(col, 0.92 * (1.0 - smoothstep(0.75, 0.94, d)));
}`;

const PETAL_VERTEX_WGSL = wgslStage([WGSL_CLIP, WGSL_MATH], /* wgsl */ `
struct PetalOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vPetalUv: vec2<f32>,
  @location(1) vPetalShade: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> PetalOut {
  let seed = a_normal.z;
  let t = aura.u_time * aura.u_motionScale;
  let ph = seed * 6.2831853;
  let yDrop = a3dModF(a_position.y - t * (0.55 + fract(seed * 7.3) * 0.42), 5.4) + 0.35;
  let xDrift = a3dModF(a_position.x + t * (0.75 + fract(seed * 3.7) * 0.45) + sin(t * 1.4 + ph) * 0.65 + 14.0, 28.0) - 14.0;
  let zDrift = a_position.z + cos(t * 1.1 + ph * 1.7) * 0.55;
  let center = vec3<f32>(xDrift, yDrop, zDrift);

  let rotA = t * (2.2 + fract(seed * 9.1) * 1.8) + ph;
  let rotB = t * (1.5 + fract(seed * 5.3) * 1.4) + ph * 0.7;
  let sz = 0.055 + fract(seed * 11.7) * 0.045;
  let axisU = vec3<f32>(cos(rotA), sin(rotB) * 0.6, sin(rotA));
  let axisV = vec3<f32>(-sin(rotA) * 0.5, cos(rotB), cos(rotA) * 0.5);
  let localPos = center + (axisU * a_normal.x + axisV * a_normal.y) * sz;

  var out: PetalOut;
  out.vPetalUv = a_uv;
  out.vPetalShade = 0.75 + 0.25 * sin(rotB * 2.0 + seed * 12.0);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(localPos, 1.0));
  return out;
}`);

const PETAL_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vPetalUv: vec2<f32>,
  @location(1) vPetalShade: f32
) -> @location(0) vec4<f32> {
  let p = vPetalUv * 2.0 - vec2<f32>(1.0);
  let notch = smoothstep(0.55, 0.95, p.y) * (1.0 - smoothstep(0.0, 0.28, abs(p.x)));
  let d = length(vec2<f32>(p.x * 1.25, p.y * 0.92)) + notch * 0.35;
  if (d > 0.94) { discard; }
  let col = mix(vec3<f32>(1.0, 0.76, 0.86), vec3<f32>(1.0, 0.94, 0.97), smoothstep(-0.6, 0.8, p.y)) * vPetalShade;
  return vec4<f32>(col, 0.92 * (1.0 - smoothstep(0.75, 0.94, d)));
}`);

let cachedPetalGeometry: ReturnType<typeof geometry.define> | null = null;

/** Single-draw GPU-animated drifting blossom petals following the player's lane window. */
export function createCrossHopPetalsNode(motionScale = 1) {
  if (!cachedPetalGeometry) {
    const count = 96;
    const positions = new Float32Array(count * 4 * 3);
    const normals = new Float32Array(count * 4 * 3);
    const uvs = new Float32Array(count * 4 * 2);
    const indices = new Uint16Array(count * 6);
    const corners: readonly (readonly [number, number, number, number])[] = [
      [-1, -1, 0, 0],
      [1, -1, 1, 0],
      [1, 1, 1, 1],
      [-1, 1, 0, 1]
    ];
    const hash = (n: number) => {
      const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
      return s - Math.floor(s);
    };
    for (let i = 0; i < count; i++) {
      const seed = hash(i * 19 + 5);
      const ax = (hash(i * 23 + 1) - 0.5) * 26.0;
      const ay = hash(i * 29 + 3) * 5.4;
      const az = (hash(i * 31 + 7) - 0.5) * 22.0 - 5.0;
      const vBase = i * 4;
      for (let c = 0; c < 4; c++) {
        const [cx, cy, u, v] = corners[c]!;
        const vi = vBase + c;
        positions[vi * 3] = ax;
        positions[vi * 3 + 1] = ay;
        positions[vi * 3 + 2] = az;
        normals[vi * 3] = cx;
        normals[vi * 3 + 1] = cy;
        normals[vi * 3 + 2] = seed;
        uvs[vi * 2] = u;
        uvs[vi * 2 + 1] = v;
      }
      const iOff = i * 6;
      indices[iOff] = vBase;     indices[iOff + 1] = vBase + 1; indices[iOff + 2] = vBase + 2;
      indices[iOff + 3] = vBase; indices[iOff + 4] = vBase + 2; indices[iOff + 5] = vBase + 3;
    }
    cachedPetalGeometry = geometry.define({ positions, normals, uvs, indices });
  }

  return geometry
    .custom(cachedPetalGeometry, {
      name: "crosshop-drifting-petals",
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: PETAL_VERTEX_GLSL, fragment: PETAL_FRAGMENT_GLSL },
        wgsl: { vertex: PETAL_VERTEX_WGSL, fragment: PETAL_FRAGMENT_WGSL },
        uniforms: {
          motionScale: { type: "f32", value: Math.max(0.25, motionScale) }
        },
        transparent: true,
        depthWrite: false,
        side: "double"
      })
    })
    .runtime(game.runtimeNode("crosshop-drifting-petals"));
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
