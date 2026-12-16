/**
 * Gridlock Courier (GU47 WP-28 GC-S4 / Aura3D 6.3.0 Sierra Coastal Harbor Water):
 * Animated physical harbour water (`material.custom` paired GLSL 300 es + WGSL on the
 * harbour quad, zero extra draws). Measured two-way Beer-Lambert clear-harbour optics
 * (`sigmaA = [0.298, 0.058, 0.044]`, Snell `n = 1.333`), dual-band directional spectral
 * swells with screen-footprint derivative LOD, analytic Jacobian quay-shelf caustics,
 * variance-preserving GGX sun glitter, organic Voronoi bubble-edge quay foam, and
 * skyline-matched exp2 aerial fog.
 */
import type { CustomSpec } from "./headlights";
import { WGSL_CLIP, WGSL_FOG, WGSL_MATH, wgslStage } from "../shared/wgsl-twins";

/** World z of the quay edge (look.ts `waterPlane`). */
export const QUAY_Z = 510;

export const WATER_VERTEX = /* glsl */ `
out vec3 vW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

export const WATER_FRAGMENT = /* glsl */ `
#include <a3d_fog>
in vec3 vW;
out vec4 outColor;

vec2 hHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float hHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hHash21(i), hHash21(i + vec2(1.0, 0.0)), u.x),
    mix(hHash21(i + vec2(0.0, 1.0)), hHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float hVoronoiEdge(vec2 p, float wt) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = hHash22(n + g);
      o = 0.5 + 0.36 * sin(wt * 0.85 + 6.2831853 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.25, sqrt(d2) - sqrt(d1));
}

float hJacobianCaustic(vec2 p, float wt, float depthM) {
  vec2 d0 = normalize(vec2(0.80, 0.60));
  vec2 d1 = normalize(vec2(-0.50, 0.87));
  vec2 d2 = normalize(vec2(0.95, -0.31));
  vec2 d3 = normalize(vec2(-0.22, -0.97));
  float k0 = 1.45; float k1 = 2.20; float k2 = 3.15; float k3 = 4.30;
  float c0 = -0.042 * k0 * k0 * sin(dot(d0, p) * k0 + wt * 1.45 + 0.4);
  float c1 = -0.026 * k1 * k1 * sin(dot(d1, p) * k1 + wt * 1.95 + 1.8);
  float c2 = -0.015 * k2 * k2 * sin(dot(d2, p) * k2 + wt * 2.55 + 3.5);
  float c3 = -0.009 * k3 * k3 * sin(dot(d3, p) * k3 + wt * 3.15 + 5.0);
  float hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x + c3 * d3.x * d3.x;
  float hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y + c3 * d3.y * d3.y;
  float hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y + c3 * d3.x * d3.y;
  float focal = clamp(depthM * 0.36, 0.05, 0.52);
  float jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  float focus = clamp(1.0 / max(abs(jac), 0.20) - 0.88, 0.0, 2.4);
  return focus * smoothstep(0.08, 0.45, depthM) * exp(-depthM * 0.36);
}

float hGgxD(float ndh, float alpha) {
  float a2 = alpha * alpha;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}

void main() {
  vec2 p = vW.xz;
  float wt = waterTime;
  // Unconditional screen-footprint derivative LOD for alias-free harbour swells to the skyline.
  float foot = max(length(dFdx(p)), length(dFdy(p))) + 1e-4;
  float causticLod = 1.0 - smoothstep(0.12, 0.85, foot);
  float foamLod = 1.0 - smoothstep(0.22, 1.45, foot);

  // Dual-band directional spectral harbour swells + capillary wind chop
  vec2 g = vec2(0.0);
  float lostVar = 0.0;
  float crest = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float wl = 18.0 / pow(1.58, fi);
    float ang = 0.64 + fi * 2.399963;
    vec2 dir = vec2(cos(ang), sin(ang));
    float k = 6.2831853 / wl;
    float omega = sqrt(9.81 * k) * mix(0.48, 0.66, step(3.5, fi));
    float steep = mix(0.048, 0.030, fi / 7.0);
    float vis = smoothstep(foot * 2.8, foot * 9.5, wl);
    float ph = k * dot(dir, p) + omega * wt + fi * 1.85;
    float s = sin(ph);
    g += dir * (steep * cos(ph) * exp(s * 0.32 - 0.16)) * vis;
    lostVar += (1.0 - vis) * 0.5 * steep * steep;
    crest += s * vis * 0.14;
  }

  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 v = normalize(cameraPosition - vW);
  vec3 sd = normalize(waterSun);
  float cosV = clamp(dot(n, v), 0.06, 1.0);
  float daySun = smoothstep(-0.05, 0.12, sd.y);

  // Quay distance & harbour bathymetry (shallow sunlit apron off quay at z = 510 -> deep harbour basin)
  float q = max(vW.z - ${QUAY_Z.toFixed(1)}, 0.0);
  float shoalVar = (hNoise(p * 0.025) - 0.5) * 0.65;
  float depthM = max(0.18, 0.24 + q * 0.22 + shoalVar * smoothstep(2.0, 14.0, q));
  float optDepth = min(depthM, 18.0);

  // Sierra measured two-way Beer-Lambert clear-harbour optics (n = 1.333)
  vec3 sigmaA = vec3(0.298, 0.058, 0.044);
  float cosS = clamp(max(sd.y, 0.16), 0.16, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  vec3 T2 = exp(-sigmaA * (optDepth / cosTv + optDepth / cosTs));
  vec3 Tv = exp(-sigmaA * (optDepth / cosTv));

  // Refracted quay stone apron + Jacobian optical focusing caustics in shallow harbour water
  vec2 bedP = p - n.xz * (min(depthM, 3.5) * 0.22) - sd.xz * (min(depthM, 3.5) * 0.26);
  vec3 apronAlbedo = mix(vec3(0.42, 0.39, 0.30), vec3(0.16, 0.28, 0.32), smoothstep(0.5, 5.5, depthM));
  float caustic = hJacobianCaustic(bedP, wt, depthM) * causticLod * daySun;
  vec3 apronLit = apronAlbedo * (waterHorizon * 0.36 + waterGlow * (0.48 + caustic * 0.95) * daySun + vec3(0.06, 0.09, 0.12));

  // Diffuse skylight column backscatter transitioning from turquoise quay shallows to deep harbour blue
  vec3 shallowScatter = mix(waterDeep * 1.45 + vec3(0.04, 0.20, 0.18), waterHorizon * 0.35 + vec3(0.05, 0.26, 0.28), 0.55);
  vec3 colScatter = mix(shallowScatter, waterDeep, smoothstep(0.4, 5.5, depthM));
  float sss = pow(clamp(dot(-v, sd), 0.0, 1.0), 3.0) * smoothstep(-0.1, 0.5, crest) * daySun * 0.35;
  vec3 body = apronLit * T2 + colScatter * (vec3(1.0) - Tv) + shallowScatter * waterGlow * sss;

  // Physical Schlick Fresnel (F0 = 0.02) + sky reflection
  float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  vec3 r = reflect(-v, n);
  r.y = abs(r.y) + 0.006;
  r = normalize(r);
  vec3 sky = mix(waterHorizon, waterTop, smoothstep(0.0, 0.6, max(r.y, 0.0)));
  vec3 col = mix(body, sky, clamp(fres * 0.88, 0.02, 0.92));

  // Variance-preserving GGX sun glitter path toward the camera (zero harsh distant aliasing)
  vec3 H = normalize(sd + v);
  float alphaEff = clamp(sqrt(0.0022 + lostVar * 2.2), 0.045, 0.55);
  float ggxSpec = hGgxD(max(dot(n, H), 0.0), alphaEff) * fres * 0.42 * daySun;
  float pathLobe = pow(max(dot(r, sd), 0.0), 72.0) * 1.8 * daySun;
  float rawSpec = (min(ggxSpec, 8.0) + pathLobe) * waterGlitter;
  col += waterGlow * (rawSpec / (1.0 + rawSpec * 0.12));

  // Organic Voronoi bubble-edge quay foam band on the first 4.2 m + subtle harbour chop whitecaps
  float surge = 0.52 + 0.48 * sin(vW.x * 0.42 + wt * 1.15 + hNoise(p * 0.25) * 3.0);
  float voro = mix(0.55, hVoronoiEdge(p * 0.95 + vec2(wt * 0.16, -wt * 0.24), wt), foamLod);
  float quayBand = 1.0 - smoothstep(0.0, 3.8 + surge * 0.9, q);
  float quayFoam = quayBand * smoothstep(0.16, 0.78, voro * 0.85 + quayBand * 0.45) * 0.78;
  float chopFoam = smoothstep(0.58, 0.94, crest) * voro * 0.22 * foamLod;
  float foam = clamp(quayFoam + chopFoam, 0.0, 0.85);
  col = mix(col, waterFoam, foam);

  float dist = length(vW - cameraPosition);
  outColor = vec4(a3dFogExp2(col, waterFogColor, dist, waterFogDensity), 1.0);
}`;

/** A3/W6 + 6.3.0: WGSL twin for the WebGPU backend; line-for-line Sierra optics parity with WATER_FRAGMENT. */
export const WATER_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct WaterVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) w: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> WaterVarying {
  var out: WaterVarying;
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.w = wp.xyz;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * wp);
  return out;
}`);

export const WATER_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_FOG], /* wgsl */ `
fn hHash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn hHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn hNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(hHash21(i), hHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(hHash21(i + vec2<f32>(0.0, 1.0)), hHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn hVoronoiEdge(p: vec2<f32>, wt: f32) -> f32 {
  let n = floor(p);
  let f = fract(p);
  var d1 = 8.0;
  var d2 = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      var o = hHash22(n + g);
      o = vec2<f32>(0.5) + 0.36 * sin(vec2<f32>(wt * 0.85) + 6.2831853 * o);
      let r = g + o - f;
      let d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.25, sqrt(d2) - sqrt(d1));
}

fn hJacobianCaustic(p: vec2<f32>, wt: f32, depthM: f32) -> f32 {
  let d0 = normalize(vec2<f32>(0.80, 0.60));
  let d1 = normalize(vec2<f32>(-0.50, 0.87));
  let d2 = normalize(vec2<f32>(0.95, -0.31));
  let d3 = normalize(vec2<f32>(-0.22, -0.97));
  let k0 = 1.45; let k1 = 2.20; let k2 = 3.15; let k3 = 4.30;
  let c0 = -0.042 * k0 * k0 * sin(dot(d0, p) * k0 + wt * 1.45 + 0.4);
  let c1 = -0.026 * k1 * k1 * sin(dot(d1, p) * k1 + wt * 1.95 + 1.8);
  let c2 = -0.015 * k2 * k2 * sin(dot(d2, p) * k2 + wt * 2.55 + 3.5);
  let c3 = -0.009 * k3 * k3 * sin(dot(d3, p) * k3 + wt * 3.15 + 5.0);
  let hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x + c3 * d3.x * d3.x;
  let hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y + c3 * d3.y * d3.y;
  let hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y + c3 * d3.x * d3.y;
  let focal = clamp(depthM * 0.36, 0.05, 0.52);
  let jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  let focus = clamp(1.0 / max(abs(jac), 0.20) - 0.88, 0.0, 2.4);
  return focus * smoothstep(0.08, 0.45, depthM) * exp(-depthM * 0.36);
}

fn hGgxD(ndh: f32, alpha: f32) -> f32 {
  let a2 = alpha * alpha;
  let d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}

@fragment fn fs_main(@location(0) vW: vec3<f32>) -> @location(0) vec4<f32> {
  let p = vW.xz;
  let wt = aura.u_waterTime;
  // Unconditional screen-footprint derivative LOD in uniform control flow.
  let foot = max(length(dpdx(p)), length(dpdy(p))) + 1e-4;
  let causticLod = 1.0 - smoothstep(0.12, 0.85, foot);
  let foamLod = 1.0 - smoothstep(0.22, 1.45, foot);

  var g = vec2<f32>(0.0);
  var lostVar = 0.0;
  var crest = 0.0;
  for (var i: i32 = 0; i < 8; i = i + 1) {
    let fi = f32(i);
    let wl = 18.0 / a3dPow(1.58, fi);
    let ang = 0.64 + fi * 2.399963;
    let dir = vec2<f32>(cos(ang), sin(ang));
    let k = 6.2831853 / wl;
    let omega = sqrt(9.81 * k) * mix(0.48, 0.66, step(3.5, fi));
    let steep = mix(0.048, 0.030, fi / 7.0);
    let vis = smoothstep(foot * 2.8, foot * 9.5, wl);
    let ph = k * dot(dir, p) + omega * wt + fi * 1.85;
    let s = sin(ph);
    g = g + dir * (steep * cos(ph) * exp(s * 0.32 - 0.16)) * vis;
    lostVar = lostVar + (1.0 - vis) * 0.5 * steep * steep;
    crest = crest + s * vis * 0.14;
  }

  let n = normalize(vec3<f32>(-g.x, 1.0, -g.y));
  let v = normalize(aura.u_cameraPosition - vW);
  let sd = normalize(aura.u_waterSun);
  let cosV = clamp(dot(n, v), 0.06, 1.0);
  let daySun = smoothstep(-0.05, 0.12, sd.y);

  let q = max(vW.z - ${QUAY_Z.toFixed(1)}, 0.0);
  let shoalVar = (hNoise(p * 0.025) - 0.5) * 0.65;
  let depthM = max(0.18, 0.24 + q * 0.22 + shoalVar * smoothstep(2.0, 14.0, q));
  let optDepth = min(depthM, 18.0);

  let sigmaA = vec3<f32>(0.298, 0.058, 0.044);
  let cosS = clamp(max(sd.y, 0.16), 0.16, 1.0);
  let cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  let cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  let T2 = exp(-sigmaA * (optDepth / cosTv + optDepth / cosTs));
  let Tv = exp(-sigmaA * (optDepth / cosTv));

  let bedP = p - n.xz * (min(depthM, 3.5) * 0.22) - sd.xz * (min(depthM, 3.5) * 0.26);
  let apronAlbedo = mix(vec3<f32>(0.42, 0.39, 0.30), vec3<f32>(0.16, 0.28, 0.32), smoothstep(0.5, 5.5, depthM));
  let caustic = hJacobianCaustic(bedP, wt, depthM) * causticLod * daySun;
  let apronLit = apronAlbedo * (aura.u_waterHorizon * 0.36 + aura.u_waterGlow * (0.48 + caustic * 0.95) * daySun + vec3<f32>(0.06, 0.09, 0.12));

  let shallowScatter = mix(aura.u_waterDeep * 1.45 + vec3<f32>(0.04, 0.20, 0.18), aura.u_waterHorizon * 0.35 + vec3<f32>(0.05, 0.26, 0.28), 0.55);
  let colScatter = mix(shallowScatter, aura.u_waterDeep, smoothstep(0.4, 5.5, depthM));
  let sss = a3dPow(clamp(dot(-v, sd), 0.0, 1.0), 3.0) * smoothstep(-0.1, 0.5, crest) * daySun * 0.35;
  let body = apronLit * T2 + colScatter * (vec3<f32>(1.0) - Tv) + shallowScatter * aura.u_waterGlow * sss;

  let fres = 0.02 + 0.98 * a3dPow(1.0 - cosV, 5.0);
  var r = reflect(-v, n);
  r.y = abs(r.y) + 0.006;
  r = normalize(r);
  let sky = mix(aura.u_waterHorizon, aura.u_waterTop, vec3<f32>(smoothstep(0.0, 0.6, max(r.y, 0.0))));
  var col = mix(body, sky, vec3<f32>(clamp(fres * 0.88, 0.02, 0.92)));

  let H = normalize(sd + v);
  let alphaEff = clamp(sqrt(0.0022 + lostVar * 2.2), 0.045, 0.55);
  let ggxSpec = hGgxD(max(dot(n, H), 0.0), alphaEff) * fres * 0.42 * daySun;
  let pathLobe = a3dPow(max(dot(r, sd), 0.0), 72.0) * 1.8 * daySun;
  let rawSpec = (min(ggxSpec, 8.0) + pathLobe) * aura.u_waterGlitter;
  col = col + aura.u_waterGlow * (rawSpec / (1.0 + rawSpec * 0.12));

  let surge = 0.52 + 0.48 * sin(vW.x * 0.42 + wt * 1.15 + hNoise(p * 0.25) * 3.0);
  let voro = mix(0.55, hVoronoiEdge(p * 0.95 + vec2<f32>(wt * 0.16, -wt * 0.24), wt), foamLod);
  let quayBand = 1.0 - smoothstep(0.0, 3.8 + surge * 0.9, q);
  let quayFoam = quayBand * smoothstep(0.16, 0.78, voro * 0.85 + quayBand * 0.45) * 0.78;
  let chopFoam = smoothstep(0.58, 0.94, crest) * voro * 0.22 * foamLod;
  let foam = clamp(quayFoam + chopFoam, 0.0, 0.85);
  col = mix(col, aura.u_waterFoam, vec3<f32>(foam));

  let dist = length(vW - aura.u_cameraPosition);
  return vec4<f32>(a3dFogExp2(col, aura.u_waterFogColor, dist, aura.u_waterFogDensity), 1.0);
}`);

export interface WaterUniforms {
  waterTime: number;
  waterSun: readonly [number, number, number];
  waterDeep: readonly [number, number, number];
  waterHorizon: readonly [number, number, number];
  waterTop: readonly [number, number, number];
  waterGlow: readonly [number, number, number];
  waterFoam: readonly [number, number, number];
  waterGlitter: number;
  waterFogColor: readonly [number, number, number];
  waterFogDensity: number;
}

export const WATER_UNIFORM_NAMES = ["waterTime", "waterSun", "waterDeep", "waterHorizon", "waterTop", "waterGlow", "waterFoam", "waterGlitter", "waterFogColor", "waterFogDensity"] as const;

export const waterSpec = (u: WaterUniforms): CustomSpec => ({
  glsl: { vertex: WATER_VERTEX, fragment: WATER_FRAGMENT },
  wgsl: { vertex: WATER_VERTEX_WGSL, fragment: WATER_FRAGMENT_WGSL },
  uniforms: Object.fromEntries(
    WATER_UNIFORM_NAMES.map((k) => {
      const v = u[k];
      return [k, typeof v === "number" ? { type: "f32", value: v } : { type: "color3", value: [...v] }];
    })
  ) as CustomSpec["uniforms"],
  depthWrite: true,
  depthTest: true,
  side: "double"
});
