import type { material } from "@aura3d/engine";

import { WGSL_CLIP, WGSL_COLOR, WGSL_MATH, WGSL_NOISE, WGSL_SSR, wgslStage } from "./wgsl";

type CustomSpec = Parameters<typeof material.custom>[0];

/**
 * GU47 AO-E2 + Aura3D 6.3.0 Sierra Coastal Bay Floor:
 * The bayside metropolis & coastal harbor 28 m below the elevated skyway deck (`y = -28`).
 * Directly beneath the skyway and waterfront tower piers sits the lit city street grid with
 * glowing window specks; beyond the curving waterfront seawalls, sweeping coastal bay channels
 * open out toward the bay ridges with Sierra-grade physical water (measured two-way Beer-Lambert
 * `[0.298, 0.058, 0.044]`, Snell `n = 1.333`, dual-band directional spectral swells with screen-
 * footprint derivative LOD, analytic Jacobian seawall caustics, Voronoi surf foam, and glare-safe
 * hyperbolic-clamped sunset GGX reflections with zero clipped white).
 */
export const HAZE_FLOOR_Y = -28;

const VERTEX = /* glsl */ `
out vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
#include <a3d_math>
#include <a3d_noise>
#include <colorspace_decode>
#include <a3d_ssr>
in vec3 vW;
out vec4 outColor;

vec2 bayHash22(vec2 q) {
  vec3 p3 = fract(vec3(q.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float bayVoronoiEdge(vec2 q, float wt) {
  vec2 n = floor(q);
  vec2 f = fract(q);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = bayHash22(n + g);
      o = 0.5 + 0.36 * sin(wt * 0.8 + 6.2831853 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.25, sqrt(d2) - sqrt(d1));
}

float bayJacobianCaustic(vec2 q, float wt, float depthM) {
  vec2 d0 = normalize(vec2(0.84, 0.54));
  vec2 d1 = normalize(vec2(-0.52, 0.85));
  vec2 d2 = normalize(vec2(0.94, -0.34));
  float k0 = 0.92; float k1 = 1.42; float k2 = 2.05;
  float c0 = -0.08 * k0 * k0 * sin(dot(d0, q) * k0 - wt * 1.2 + 0.4);
  float c1 = -0.05 * k1 * k1 * sin(dot(d1, q) * k1 - wt * 1.6 + 1.9);
  float c2 = -0.03 * k2 * k2 * sin(dot(d2, q) * k2 + wt * 2.1 + 3.5);
  float hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x;
  float hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y;
  float hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y;
  float focal = clamp(depthM * 0.30, 0.05, 0.50);
  float jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  return clamp(1.0 / max(abs(jac), 0.22) - 0.90, 0.0, 2.2) * smoothstep(0.12, 0.65, depthM) * exp(-depthM * 0.34);
}

float bayGgxD(float ndh, float alpha) {
  float a2 = alpha * alpha;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}

void main() {
  float dist = length(vW - cameraPosition);
  // world-anchored bayside city & coastal harbor plan scrolling with the run
  vec2 p = vec2(vW.x + scroll.x, vW.z + scroll.y);
  // Unconditional screen-footprint derivative LOD computed before any branch.
  float foot = max(length(dFdx(p)), length(dFdy(p))) + 1e-4;
  float causticLod = 1.0 - smoothstep(0.28, 2.4, foot);
  float foamLod = 1.0 - smoothstep(0.35, 3.4, foot);

  // Inner waterfront city grid, rooftop architecture, lit boulevard arteries & window clusters below the skyway
  vec2 block = floor(p / 32.0);
  vec2 inBlock = fract(p / 32.0);
  float street = step(inBlock.x, 0.16) + step(inBlock.y, 0.14);
  float avenue = step(mod(block.x, 3.0), 0.5) * step(inBlock.x, 0.16) + step(mod(block.y, 3.0), 0.5) * step(inBlock.y, 0.14);
  float blockTone = 0.72 + 0.52 * a3dHash31(vec3(block, 19.0));
  float roofDeck = step(0.24, inBlock.x) * step(inBlock.x, 0.92) * step(0.22, inBlock.y) * step(inBlock.y, 0.90);
  vec2 cell = floor(p / 2.4);
  vec2 f = fract(p / 2.4);
  float h = a3dHash31(vec3(cell, a3dHash31(vec3(block, 7.0)) * 31.0));
  float lit = step(1.0 - (0.14 + 0.36 * windowSpecks), h) * (1.0 - a3dSaturate(street));
  float speck = lit * step(0.26, f.x) * step(f.x, 0.74) * step(0.28, f.y) * step(f.y, 0.72);
  // The near blocks slide past up to 25 windows a second: at speed they blend into their average glow so they never flash.
  float blurNear = rush * (1.0 - smoothstep(85.0, 170.0, dist));
  speck = mix(speck, (0.14 + 0.36 * windowSpecks) * 0.21 * (1.0 - a3dSaturate(street)), blurNear);
  speck *= 1.0 - smoothstep(110.0, 360.0, dist);
  vec3 warm = a3dSrgbToLinear(speckWarm);
  vec3 cool = vec3(0.58, 0.76, 0.96);
  vec3 windows = mix(warm, cool, step(0.76, fract(h * 13.7))) * speck * (0.55 + 1.85 * windowSpecks);
  float lampDot = a3dSaturate(street) * mix(1.0 - smoothstep(0.18, 0.42, abs(fract(p.y * 0.08) - 0.5)), 0.6, blurNear) * (1.0 - smoothstep(80.0, 300.0, dist));
  vec3 streetGlow = warm * (a3dSaturate(street) * 0.08 + a3dSaturate(avenue) * 0.12 + lampDot * 0.26) * (0.45 + 0.85 * windowSpecks);
  vec3 baseCity = a3dSrgbToLinear(groundColor) * mix(0.65, 1.18 * blockTone, roofDeck);
  vec3 cityCol = baseCity + windows + streetGlow;

  // Sweeping bayside waterfront coastline flanking the expressway toward the coastal bay ridges
  float coastWave = sin(p.y * 0.0085) * 22.0 + cos(p.y * 0.019 + 1.3) * 12.0;
  float seawallEast = 58.0 + coastWave;
  float seawallWest = 68.0 - coastWave * 0.85;
  float bayDist = (p.x >= 0.0) ? (p.x - seawallEast) : (-p.x - seawallWest);
  float bayMask = smoothstep(-1.4, 2.2, bayDist);
  float seawallTrim = (1.0 - smoothstep(0.0, 3.6, abs(bayDist))) * (1.0 - bayMask);
  cityCol += warm * seawallTrim * (0.14 + 0.34 * windowSpecks);

  // Dual-band Sierra directional coastal bay swells + harbor wind chop (alias-free to horizon)
  vec2 g = vec2(0.0);
  float lostVar = 0.0;
  float crest = 0.0;
  float wt = uTime;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float wl = 58.0 / pow(1.64, fi);
    float ang = 0.48 + fi * 2.399963;
    vec2 dir = vec2(cos(ang), sin(ang));
    float k = 6.2831853 / wl;
    float omega = sqrt(9.81 * k) * mix(0.46, 0.65, step(3.5, fi));
    float steep = mix(0.044, 0.026, fi / 7.0);
    float vis = smoothstep(foot * 2.8, foot * 9.5, wl);
    float ph = k * dot(dir, p) - omega * wt + fi * 1.92;
    float s = sin(ph);
    g += dir * (steep * cos(ph) * exp(s * 0.28 - 0.14)) * vis;
    lostVar += (1.0 - vis) * 0.5 * steep * steep;
    crest += s * vis * 0.14;
  }

  vec3 waterN = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 V = normalize(cameraPosition - vW);
  vec3 L = normalize(baySunDir);
  float cosV = clamp(dot(waterN, V), 0.06, 1.0);
  float daySun = 1.0 - bayNight * 0.85;

  // Sierra measured two-way Beer-Lambert coastal bay optics (n = 1.333)
  float depthM = clamp(0.32 + max(bayDist, 0.0) * 0.22, 0.25, 22.0);
  vec3 sigmaA = vec3(0.298, 0.058, 0.044);
  float cosS = clamp(max(L.y, 0.16), 0.16, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  vec3 T2 = exp(-sigmaA * (depthM / cosTv + depthM / cosTs));
  vec3 Tv = exp(-sigmaA * (depthM / cosTv));

  vec3 skyHorLin = a3dSrgbToLinear(baySkyHorizon);
  vec3 skyTopLin = a3dSrgbToLinear(baySkyTop);
  vec3 sunLin = a3dSrgbToLinear(baySunColor);

  // Refracted shallow harbor shelf + subtle sunset Jacobian optical caustics
  vec2 bedP = p - waterN.xz * (min(depthM, 3.5) * 0.22) - L.xz * (min(depthM, 3.5) * 0.24);
  float caustic = bayJacobianCaustic(bedP, wt, depthM) * causticLod * daySun;
  vec3 shelfCol = mix(vec3(0.26, 0.30, 0.26), vec3(0.06, 0.18, 0.24), smoothstep(0.6, 5.5, depthM));
  vec3 shelfLit = shelfCol * (skyTopLin * 0.42 + sunLin * (0.28 + caustic * 0.75) * daySun + vec3(0.04, 0.07, 0.11));

  // Diffuse blue-hour skylight column backscatter (deep marine indigo -> shallow coastal jade)
  vec3 shallowScatter = mix(vec3(0.04, 0.22, 0.26), skyHorLin * 0.18 + vec3(0.05, 0.26, 0.30), daySun * 0.65);
  vec3 deepScatter = mix(vec3(0.012, 0.045, 0.11), skyTopLin * 0.28 + vec3(0.01, 0.06, 0.14), 0.55);
  vec3 colScatter = mix(shallowScatter, deepScatter, smoothstep(0.5, 6.5, depthM));
  vec3 waterBody = shelfLit * T2 + colScatter * (vec3(1.0) - Tv);

  // Physical Schlick Fresnel (F0 = 0.02) reflecting sunset/blue-hour sky dome
  float F = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  vec3 R = reflect(-V, waterN);
  R.y = abs(R.y) + 0.008;
  R = normalize(R);
  vec3 skyRefl = mix(skyHorLin * mix(0.62, 0.35, bayNight), skyTopLin * 0.85, smoothstep(0.0, 0.42, R.y));
  vec3 waterCol = mix(waterBody, skyRefl, clamp(F * 0.78, 0.02, 0.76));

  // 6.2.1 sunset glare-safe GGX shimmer: variance-widened + soft hyperbolic rolloff (zero clipped white!)
  vec3 H = normalize(L + V);
  float alphaEff = clamp(sqrt(0.0055 + lostVar * 2.4), 0.075, 0.58);
  float ggxRaw = bayGgxD(max(dot(waterN, H), 0.0), alphaEff) * F * 0.24 * daySun;
  float sunTrack = pow(max(dot(R, L), 0.0), 36.0) * 0.32 * daySun;
  float specTotal = ggxRaw + sunTrack;
  float glareSafeSpec = specTotal / (1.0 + specTotal * 0.68);
  waterCol += sunLin * min(glareSafeSpec, 1.15);

  // Warm waterfront city glow shimmering along the harbor seawall at dusk/night
  float pierGlow = exp(-max(bayDist, 0.0) * 0.045) * (0.14 + 0.45 * windowSpecks) * (0.65 + 0.35 * sin(p.y * 0.22 + waterN.x * 6.0));
  waterCol += warm * pierGlow * 0.28;

  // Organic Voronoi bubble-edge seawall surf foam + subtle bay crest wisps
  float voro = mix(0.50, bayVoronoiEdge(p * 0.28 + vec2(wt * 0.14, -wt * 0.10), wt), foamLod);
  float surge = 0.55 + 0.45 * sin(p.y * 0.14 + wt * 1.1);
  float seawallFoam = (1.0 - smoothstep(0.0, 5.2 + surge * 1.4, max(bayDist, 0.0))) * smoothstep(0.18, 0.80, voro * 0.88 + 0.28) * 0.64;
  float crestFoam = smoothstep(0.58, 0.94, crest) * voro * 0.18 * foamLod;
  float foam = clamp(seawallFoam + crestFoam, 0.0, 0.72);
  vec3 foamCol = mix(vec3(0.45, 0.52, 0.64), vec3(0.86, 0.82, 0.78), daySun) * (0.45 + 0.55 * daySun);
  waterCol = mix(waterCol, foamCol, foam);

  vec3 col = mix(cityCol, waterCol, bayMask);
  // Rich twilight mist below the elevated freeway: crisp near/mid city & bay depth instead of flat pale grey wash
  float haze = a3dSaturate(0.08 + 0.54 * (1.0 - exp(-max(dist - 40.0, 0.0) * groundFogDensity)));
  vec3 deckMist = mix(a3dSrgbToLinear(groundFogColor), skyTopLin * 0.55, 0.42);
  col = mix(col, deckMist, haze);

  vec3 ssrN = normalize(mix(vec3(0.0, 1.0, 0.0), waterN, bayMask));
  float ssrRough = mix(0.88, clamp(sqrt(alphaEff) + foam * 0.35, 0.10, 0.72), bayMask);
  vec3 ssrF0 = mix(vec3(0.04), vec3(0.02), bayMask);
  a3dWriteSsrMaterial(ssrN, vW, ssrRough, 0.0, ssrF0);
  outColor = vec4(a3dFinite(col), 1.0);
}`;

/** A3/W6 + 6.3.0: WGSL twin for WebGPU; line-for-line Sierra coastal bay parity with GLSL. */
const WGSL_VERTEX = wgslStage([WGSL_CLIP], /* wgsl */ `
struct GroundVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) w: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> GroundVarying {
  var out: GroundVarying;
  out.w = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const WGSL_FRAGMENT = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_COLOR, WGSL_SSR], /* wgsl */ `
fn bayHash22(q: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(q.x, q.y, q.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn bayVoronoiEdge(q: vec2<f32>, wt: f32) -> f32 {
  let n = floor(q);
  let f = fract(q);
  var d1 = 8.0;
  var d2 = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      var o = bayHash22(n + g);
      o = vec2<f32>(0.5) + 0.36 * sin(vec2<f32>(wt * 0.8) + 6.2831853 * o);
      let r = g + o - f;
      let d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.25, sqrt(d2) - sqrt(d1));
}

fn bayJacobianCaustic(q: vec2<f32>, wt: f32, depthM: f32) -> f32 {
  let d0 = normalize(vec2<f32>(0.84, 0.54));
  let d1 = normalize(vec2<f32>(-0.52, 0.85));
  let d2 = normalize(vec2<f32>(0.94, -0.34));
  let k0 = 0.92; let k1 = 1.42; let k2 = 2.05;
  let c0 = -0.08 * k0 * k0 * sin(dot(d0, q) * k0 - wt * 1.2 + 0.4);
  let c1 = -0.05 * k1 * k1 * sin(dot(d1, q) * k1 - wt * 1.6 + 1.9);
  let c2 = -0.03 * k2 * k2 * sin(dot(d2, q) * k2 + wt * 2.1 + 3.5);
  let hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x;
  let hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y;
  let hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y;
  let focal = clamp(depthM * 0.30, 0.05, 0.50);
  let jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  return clamp(1.0 / max(abs(jac), 0.22) - 0.90, 0.0, 2.2) * smoothstep(0.12, 0.65, depthM) * exp(-depthM * 0.34);
}

fn bayGgxD(ndh: f32, alpha: f32) -> f32 {
  let a2 = alpha * alpha;
  let d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}

@fragment fn fs_main(@location(0) vW: vec3<f32>) -> @location(0) vec4<f32> {
  let dist = length(vW - aura.u_cameraPosition);
  let p = vec2<f32>(vW.x + aura.u_scroll.x, vW.z + aura.u_scroll.y);
  // Unconditional screen-footprint derivative LOD in uniform control flow.
  let foot = max(length(dpdx(p)), length(dpdy(p))) + 1e-4;
  let causticLod = 1.0 - smoothstep(0.28, 2.4, foot);
  let foamLod = 1.0 - smoothstep(0.35, 3.4, foot);

  let block = floor(p / 32.0);
  let inBlock = fract(p / 32.0);
  let street = step(inBlock.x, 0.16) + step(inBlock.y, 0.14);
  let avenue = step(a3dModF(block.x, 3.0), 0.5) * step(inBlock.x, 0.16) + step(a3dModF(block.y, 3.0), 0.5) * step(inBlock.y, 0.14);
  let blockTone = 0.72 + 0.52 * a3dHash31(vec3<f32>(block, 19.0));
  let roofDeck = step(0.24, inBlock.x) * step(inBlock.x, 0.92) * step(0.22, inBlock.y) * step(inBlock.y, 0.90);
  let cell = floor(p / 2.4);
  let f = fract(p / 2.4);
  let h = a3dHash31(vec3<f32>(cell, a3dHash31(vec3<f32>(block, 7.0)) * 31.0));
  let lit = step(1.0 - (0.14 + 0.36 * aura.u_windowSpecks), h) * (1.0 - a3dSaturate(street));
  var speck = lit * step(0.26, f.x) * step(f.x, 0.74) * step(0.28, f.y) * step(f.y, 0.72);
  let blurNear = aura.u_rush * (1.0 - smoothstep(85.0, 170.0, dist));
  speck = mix(speck, (0.14 + 0.36 * aura.u_windowSpecks) * 0.21 * (1.0 - a3dSaturate(street)), blurNear);
  speck = speck * (1.0 - smoothstep(110.0, 360.0, dist));
  let warm = a3dSrgbToLinear(aura.u_speckWarm);
  let cool = vec3<f32>(0.58, 0.76, 0.96);
  let windows = mix(warm, cool, step(0.76, fract(h * 13.7))) * speck * (0.55 + 1.85 * aura.u_windowSpecks);
  let lampDot = a3dSaturate(street) * mix(1.0 - smoothstep(0.18, 0.42, abs(fract(p.y * 0.08) - 0.5)), 0.6, blurNear) * (1.0 - smoothstep(80.0, 300.0, dist));
  let streetGlow = warm * (a3dSaturate(street) * 0.08 + a3dSaturate(avenue) * 0.12 + lampDot * 0.26) * (0.45 + 0.85 * aura.u_windowSpecks);
  let baseCity = a3dSrgbToLinear(aura.u_groundColor) * mix(0.65, 1.18 * blockTone, roofDeck);
  var cityCol = baseCity + windows + streetGlow;

  let coastWave = sin(p.y * 0.0085) * 22.0 + cos(p.y * 0.019 + 1.3) * 12.0;
  let seawallEast = 58.0 + coastWave;
  let seawallWest = 68.0 - coastWave * 0.85;
  let bayDist = select(-p.x - seawallWest, p.x - seawallEast, p.x >= 0.0);
  let bayMask = smoothstep(-1.4, 2.2, bayDist);
  let seawallTrim = (1.0 - smoothstep(0.0, 3.6, abs(bayDist))) * (1.0 - bayMask);
  cityCol = cityCol + warm * seawallTrim * (0.14 + 0.34 * aura.u_windowSpecks);

  var g = vec2<f32>(0.0);
  var lostVar = 0.0;
  var crest = 0.0;
  let wt = aura.u_time;
  for (var i: i32 = 0; i < 8; i = i + 1) {
    let fi = f32(i);
    let wl = 58.0 / a3dPow(1.64, fi);
    let ang = 0.48 + fi * 2.399963;
    let dir = vec2<f32>(cos(ang), sin(ang));
    let k = 6.2831853 / wl;
    let omega = sqrt(9.81 * k) * mix(0.46, 0.65, step(3.5, fi));
    let steep = mix(0.044, 0.026, fi / 7.0);
    let vis = smoothstep(foot * 2.8, foot * 9.5, wl);
    let ph = k * dot(dir, p) - omega * wt + fi * 1.92;
    let s = sin(ph);
    g = g + dir * (steep * cos(ph) * exp(s * 0.28 - 0.14)) * vis;
    lostVar = lostVar + (1.0 - vis) * 0.5 * steep * steep;
    crest = crest + s * vis * 0.14;
  }

  let waterN = normalize(vec3<f32>(-g.x, 1.0, -g.y));
  let V = normalize(aura.u_cameraPosition - vW);
  let L = normalize(aura.u_baySunDir);
  let cosV = clamp(dot(waterN, V), 0.06, 1.0);
  let daySun = 1.0 - aura.u_bayNight * 0.85;

  let depthM = clamp(0.32 + max(bayDist, 0.0) * 0.22, 0.25, 22.0);
  let sigmaA = vec3<f32>(0.298, 0.058, 0.044);
  let cosS = clamp(max(L.y, 0.16), 0.16, 1.0);
  let cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  let cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  let T2 = exp(-sigmaA * (depthM / cosTv + depthM / cosTs));
  let Tv = exp(-sigmaA * (depthM / cosTv));

  let skyHorLin = a3dSrgbToLinear(aura.u_baySkyHorizon);
  let skyTopLin = a3dSrgbToLinear(aura.u_baySkyTop);
  let sunLin = a3dSrgbToLinear(aura.u_baySunColor);

  let bedP = p - waterN.xz * (min(depthM, 3.5) * 0.22) - L.xz * (min(depthM, 3.5) * 0.24);
  let caustic = bayJacobianCaustic(bedP, wt, depthM) * causticLod * daySun;
  let shelfCol = mix(vec3<f32>(0.26, 0.30, 0.26), vec3<f32>(0.06, 0.18, 0.24), smoothstep(0.6, 5.5, depthM));
  let shelfLit = shelfCol * (skyTopLin * 0.42 + sunLin * (0.28 + caustic * 0.75) * daySun + vec3<f32>(0.04, 0.07, 0.11));

  let shallowScatter = mix(vec3<f32>(0.04, 0.22, 0.26), skyHorLin * 0.18 + vec3<f32>(0.05, 0.26, 0.30), daySun * 0.65);
  let deepScatter = mix(vec3<f32>(0.012, 0.045, 0.11), skyTopLin * 0.28 + vec3<f32>(0.01, 0.06, 0.14), 0.55);
  let colScatter = mix(shallowScatter, deepScatter, smoothstep(0.5, 6.5, depthM));
  let waterBody = shelfLit * T2 + colScatter * (vec3<f32>(1.0) - Tv);

  let F = 0.02 + 0.98 * a3dPow(1.0 - cosV, 5.0);
  var R = reflect(-V, waterN);
  R.y = abs(R.y) + 0.008;
  R = normalize(R);
  let skyRefl = mix(skyHorLin * mix(0.62, 0.35, aura.u_bayNight), skyTopLin * 0.85, smoothstep(0.0, 0.42, R.y));
  var waterCol = mix(waterBody, skyRefl, clamp(F * 0.78, 0.02, 0.76));

  let H = normalize(L + V);
  let alphaEff = clamp(sqrt(0.0055 + lostVar * 2.4), 0.075, 0.58);
  let ggxRaw = bayGgxD(max(dot(waterN, H), 0.0), alphaEff) * F * 0.24 * daySun;
  let sunTrack = a3dPow(max(dot(R, L), 0.0), 36.0) * 0.32 * daySun;
  let specTotal = ggxRaw + sunTrack;
  let glareSafeSpec = specTotal / (1.0 + specTotal * 0.68);
  waterCol = waterCol + sunLin * min(glareSafeSpec, 1.15);

  let pierGlow = exp(-max(bayDist, 0.0) * 0.045) * (0.14 + 0.45 * aura.u_windowSpecks) * (0.65 + 0.35 * sin(p.y * 0.22 + waterN.x * 6.0));
  waterCol = waterCol + warm * pierGlow * 0.28;

  let voro = mix(0.50, bayVoronoiEdge(p * 0.28 + vec2<f32>(wt * 0.14, -wt * 0.10), wt), foamLod);
  let surge = 0.55 + 0.45 * sin(p.y * 0.14 + wt * 1.1);
  let seawallFoam = (1.0 - smoothstep(0.0, 5.2 + surge * 1.4, max(bayDist, 0.0))) * smoothstep(0.18, 0.80, voro * 0.88 + 0.28) * 0.64;
  let crestFoam = smoothstep(0.58, 0.94, crest) * voro * 0.18 * foamLod;
  let foam = clamp(seawallFoam + crestFoam, 0.0, 0.72);
  let foamCol = mix(vec3<f32>(0.45, 0.52, 0.64), vec3<f32>(0.86, 0.82, 0.78), daySun) * (0.45 + 0.55 * daySun);
  waterCol = mix(waterCol, foamCol, foam);

  var col = mix(cityCol, waterCol, bayMask);
  let haze = a3dSaturate(0.08 + 0.54 * (1.0 - exp(-max(dist - 40.0, 0.0) * aura.u_groundFogDensity)));
  let deckMist = mix(a3dSrgbToLinear(aura.u_groundFogColor), skyTopLin * 0.55, 0.42);
  col = mix(col, deckMist, haze);

  let ssrN = normalize(mix(vec3<f32>(0.0, 1.0, 0.0), waterN, bayMask));
  let ssrRough = mix(0.88, clamp(sqrt(alphaEff) + foam * 0.35, 0.10, 0.72), bayMask);
  let ssrF0 = mix(vec3<f32>(0.04), vec3<f32>(0.02), bayMask);
  a3dWriteSsrMaterialPbr(ssrN, vW, ssrRough, 0.0, ssrF0);
  return vec4<f32>(a3dFinite3(col), 1.0);
}`);

/** The bayside haze floor: lit waterfront city blocks flanking Sierra-grade coastal bay water. */
export function groundSpec(): CustomSpec {
  return {
    glsl: { vertex: VERTEX, fragment: FRAGMENT },
    wgsl: { vertex: WGSL_VERTEX, fragment: WGSL_FRAGMENT },
    uniforms: {
      groundColor: { type: "vec3", value: [0.05, 0.05, 0.07] },
      groundFogColor: { type: "vec3", value: [0.44, 0.42, 0.53] },
      groundFogDensity: { type: "f32", value: 0.0042 },
      speckWarm: { type: "vec3", value: [1, 0.69, 0.29] },
      windowSpecks: { type: "f32", value: 0.25 },
      rush: { type: "f32", value: 0 },
      scroll: { type: "vec2", value: [0, 0] },
      baySkyHorizon: { type: "vec3", value: [1.0, 0.541, 0.239] },
      baySkyTop: { type: "vec3", value: [0.122, 0.247, 0.659] },
      baySunColor: { type: "vec3", value: [1.0, 0.69, 0.4] },
      baySunDir: { type: "vec3", value: [0.0865, 0.1219, -0.9888] },
      bayNight: { type: "f32", value: 0 }
    }
  };
}
