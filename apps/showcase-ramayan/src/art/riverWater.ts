import {
  material,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec
} from "@aura3d/engine";
import { valleyRiverCenterX, valleyRiverHalfWidth } from "../terrain";

const RIVER_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vRiverWorld;
out vec3 vRiverNormal;
out vec2 vRiverUv;
void main() {
  float t = uTime;
  vec3 displaced = position;
  float swell =
    sin(position.z * 0.65 - t * 1.9 + position.x * 0.35) * 0.028 +
    cos(position.x * 1.45 + position.z * 0.9 - t * 2.4) * 0.015;
  displaced.y += swell;
  vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
  vRiverWorld = worldPos.xyz;
  vRiverNormal = normalize(normalMatrix * normal);
  vRiverUv = uv;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}`;

const RIVER_FRAGMENT_GLSL = /* glsl */ `
in vec3 vRiverWorld;
in vec3 vRiverNormal;
in vec2 vRiverUv;
out vec4 outColor;

vec3 rSrgbToLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(hi, lo, lessThanEqual(c, vec3(0.04045)));
}

vec2 rHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float rHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float rNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(rHash(i), rHash(i + vec2(1.0, 0.0)), u.x),
    mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// Organic Voronoi bubble-edge lace: returns 1.0 along cellular foam webs, 0.0 inside bubbles.
float rVoronoiEdge(vec2 p, float t) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = rHash22(n + g);
      o = 0.5 + 0.38 * sin(t * 0.9 + 6.2831853 * o);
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
  float edge = sqrt(d2) - sqrt(d1);
  return 1.0 - smoothstep(0.03, 0.24, edge);
}

// True Jacobian optical focusing caustics from analytic Hessian of refracting wavelets.
float rJacobianCaustic(vec2 p, float t, float depthM) {
  float hxx = 0.0;
  float hyy = 0.0;
  float hxy = 0.0;
  vec2 d0 = normalize(vec2(0.32, 0.95));
  vec2 d1 = normalize(vec2(-0.62, 0.78));
  vec2 d2 = normalize(vec2(0.84, 0.54));
  vec2 d3 = normalize(vec2(-0.24, 0.97));
  float k0 = 2.35; float k1 = 3.40; float k2 = 4.65; float k3 = 6.10;
  float a0 = 0.044; float a1 = 0.028; float a2 = 0.017; float a3 = 0.010;
  float s0 = sin(dot(d0, p) * k0 - t * 2.15 + 0.4);
  float s1 = sin(dot(d1, p) * k1 - t * 2.75 + 1.9);
  float s2 = sin(dot(d2, p) * k2 - t * 3.30 + 3.7);
  float s3 = sin(dot(d3, p) * k3 - t * 4.05 + 5.1);

  float c0 = -a0 * k0 * k0 * s0;
  float c1 = -a1 * k1 * k1 * s1;
  float c2 = -a2 * k2 * k2 * s2;
  float c3 = -a3 * k3 * k3 * s3;

  hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x + c3 * d3.x * d3.x;
  hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y + c3 * d3.y * d3.y;
  hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y + c3 * d3.x * d3.y;

  float focal = clamp(depthM * 0.48, 0.05, 0.56);
  float jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  float focus = clamp(1.0 / max(abs(jac), 0.19) - 0.88, 0.0, 2.8);
  return focus * smoothstep(0.05, 0.30, depthM) * exp(-depthM * 0.52);
}

float rGgxD(float ndh, float alpha) {
  float a2 = alpha * alpha;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}

void main() {
  float t = uTime;
  vec2 wp = vRiverWorld.xz;

  // Screen-footprint derivative LOD computed unconditionally before any branch.
  float foot = max(length(dFdx(wp)), length(dFdy(wp))) + 1e-4;
  float causticLod = 1.0 - smoothstep(0.10, 0.65, foot);
  float foamLod = 1.0 - smoothstep(0.18, 1.05, foot);

  // Bank-to-bank distance (0 = deep center channel, 1 = sunlit bank edge)
  float bankDist = clamp(abs(vRiverUv.y * 2.0 - 1.0), 0.0, 1.0);
  float fordDelta = (wp.y + 12.0) * 0.24;
  float fordMask = exp(-(fordDelta * fordDelta));

  // Dual-band directional spectral river wave slopes (4 macro current swells + 4 capillary ripples)
  vec2 grad = vec2(0.0);
  float lostVar = 0.0;
  float crestSum = 0.0;
  vec2 flowAdv = wp + vec2(0.0, -t * 0.72);
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float wl = 5.6 / pow(1.52, fi);
    // Bias wave vectors downstream (+Z) with natural cross-channel directional spread
    float ang = 1.5707963 + sin(fi * 2.399963 + 0.45) * mix(0.62, 1.18, step(3.5, fi));
    vec2 dir = vec2(cos(ang), sin(ang));
    float k = 6.2831853 / wl;
    float omega = sqrt(9.81 * k) * mix(0.62, 0.85, step(3.5, fi));
    float steep = mix(0.068, 0.046, fi / 7.0) * (1.0 + fordMask * 0.35);
    float vis = smoothstep(foot * 2.8, foot * 9.5, wl);
    float ph = k * dot(dir, flowAdv) - omega * t + fi * 1.73;
    float c = cos(ph);
    float s = sin(ph);
    float sharp = exp(s * 0.42 - 0.22);
    grad += dir * (steep * c * sharp) * vis;
    lostVar += (1.0 - vis) * 0.5 * steep * steep;
    crestSum += s * vis * 0.16;
  }

  vec3 N = normalize(vec3(vRiverNormal.x - grad.x, 1.0, vRiverNormal.z - grad.y));
  vec3 V = normalize(cameraPosition - vRiverWorld);
  vec3 L = normalize(sunDir);

  // Analytic Sierra river bathymetry: shallow golden-pebble banks & ford, deeper central channel
  float bedUndul = (rNoise(wp * 0.38) - 0.5) * 0.22;
  float depthM = max(0.05, mix(2.45, 0.09, pow(bankDist, 1.38)) * (1.0 - fordMask * 0.66) + bedUndul * (1.0 - bankDist * 0.7));

  vec3 shallowLin = rSrgbToLinear(shallowColor);
  vec3 deepLin = rSrgbToLinear(deepColor);
  vec3 foamLin = rSrgbToLinear(foamColor);
  vec3 horizonLin = rSrgbToLinear(skyHorizon);
  vec3 zenithLin = rSrgbToLinear(skyZenith);

  // Measured Sierra two-way Beer-Lambert clear-water optics (n = 1.333)
  vec3 sigmaA = vec3(0.298, 0.058, 0.044);
  float cosV = clamp(dot(N, V), 0.06, 1.0);
  float cosS = clamp(L.y, 0.18, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  float pathView = depthM / cosTv;
  float pathSun = depthM / cosTs;
  vec3 T2 = exp(-sigmaA * (pathView + pathSun));
  vec3 Tv = exp(-sigmaA * pathView);

  // Refracted golden-hour riverbed sand & submerged river pebbles + Jacobian caustics
  vec2 refrOffset = -N.xz * (depthM * 0.24 / cosTv);
  vec2 bedP = wp + refrOffset - L.xz * (depthM / max(L.y, 0.25)) * 0.35;
  float pebble = rNoise(bedP * 3.4) * 0.55 + rNoise(bedP * 8.5) * 0.45;
  vec3 bedSand = mix(vec3(0.42, 0.35, 0.22), vec3(0.66, 0.55, 0.35), fordMask * 0.55 + smoothstep(0.42, 0.96, bankDist) * 0.45);
  bedSand *= 0.84 + 0.32 * pebble;

  float caustic = rJacobianCaustic(bedP, t, depthM) * causticLod;
  vec3 sunWarm = rSrgbToLinear(vec3(1.0, 0.96, 0.82));
  vec3 bedLit = bedSand * (vec3(0.42, 0.48, 0.52) + sunWarm * (0.95 + caustic * 1.15));

  // Diffuse skylight column backscatter + sunlit wave-crest subsurface translucency
  float depthT = smoothstep(0.18, 2.25, depthM);
  vec3 colScatter = mix(shallowLin * 1.05, deepLin * 1.35 + horizonLin * 0.14, depthT);
  float sss = pow(clamp(dot(-V, L), 0.0, 1.0), 3.0) * smoothstep(-0.15, 0.55, crestSum) * 0.45;
  vec3 waterBody = bedLit * T2 + colScatter * (vec3(1.0) - Tv) * 1.18 + shallowLin * sunWarm * sss * 0.38;

  // Crisp wave-slope illumination contrast so golden-hour ripples read vividly
  waterBody *= mix(0.84, 1.18, clamp(crestSum * 1.35 + 0.5, 0.0, 1.0));

  // Physical Schlick Fresnel (F0 = 0.02 for n = 1.333) + cerulean sky & banyan canopy reflection
  float F = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y) + 0.01;
  R = normalize(R);
  float skyT = clamp(R.y * 0.9 + 0.08, 0.0, 1.0);
  vec3 skyEnv = mix(horizonLin, zenithLin, pow(skyT, 0.65));
  vec3 canopyTint = rSrgbToLinear(vec3(0.14, 0.42, 0.22));
  float canopyHint = smoothstep(0.32, 0.88, bankDist) * (1.0 - skyT) * 0.45;
  vec3 reflColor = mix(skyEnv, canopyTint, canopyHint);

  vec3 waterRgb = mix(waterBody, reflColor, clamp(F * 0.78, 0.02, 0.62));

  // Variance-preserving GGX golden sun specular sparkle (alias-free to the valley horizon)
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float alphaEff = clamp(sqrt(0.0024 + lostVar * 2.2), 0.045, 0.54);
  float ggxSpec = rGgxD(ndh, alphaEff) * F * 0.52 * max(L.y, 0.0);
  float sparkle = pow(ndh, 180.0) * 1.65 * (1.0 - smoothstep(0.12, 0.6, foot));
  waterRgb += sunWarm * (min(ggxSpec, 4.2) + sparkle);

  // Organic Voronoi bubble-edge bank, stepping-stone ford & rapid-crest foam
  vec2 foamUvA = wp * 1.35 + vec2(0.0, -t * 0.68);
  vec2 foamUvB = wp * 2.95 + vec2(t * 0.14, -t * 1.12);
  float voroA = rVoronoiEdge(foamUvA, t * 0.85);
  float voroB = rVoronoiEdge(foamUvB, t * 1.15);
  float bubbleLace = mix(0.55, clamp(voroA * 0.68 + voroB * 0.52, 0.0, 1.0), foamLod);

  float shoreBand = smoothstep(0.56, 0.96, bankDist);
  float shorePulse = 0.55 + 0.45 * sin((1.0 - bankDist) * 14.0 - t * 2.4 + rNoise(wp * 0.9) * 3.5);
  float shoreFoam = shoreBand * smoothstep(0.24, 0.78, shorePulse * (0.42 + bubbleLace * 0.85)) * 0.82
    + smoothstep(0.89, 0.99, bankDist) * (0.52 + 0.42 * bubbleLace);

  // Whitewater riffles & stepping-stone eddies across the stone ford at z = -12
  float stoneWave = sin((wp.x - 8.2) * 4.33) * 0.5 + 0.5;
  float fordFoam = fordMask * smoothstep(0.22, 0.82, bubbleLace * (0.72 + 0.38 * stoneWave)) * (0.52 + 0.32 * (1.0 - bankDist));
  float rapidStreak = smoothstep(0.58, 0.92, rNoise(vec2(wp.x * 1.7 + grad.x * 2.0, wp.y * 0.24 - t * 0.92))) * bubbleLace * 0.28;
  float foamAmt = clamp(shoreFoam + fordFoam + rapidStreak, 0.0, 0.92);
  waterRgb = mix(waterRgb, foamLin * (0.94 + 0.08 * crestSum), foamAmt);

  // Soft golden-hour valley atmospheric blend
  float dist = length(cameraPosition - vRiverWorld);
  float fogT = clamp((dist - 66.0) / 210.0, 0.0, 0.22);
  waterRgb = mix(waterRgb, rSrgbToLinear(fogColor), fogT);

  float alpha = mix(0.76, 0.97, clamp(smoothstep(0.06, 0.95, depthM) * 0.72 + F * 0.42 + foamAmt * 0.55, 0.0, 1.0));
  outColor = vec4(waterRgb, alpha);
}`;

const RIVER_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct RiverVertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> RiverVertexOut {
  let t = aura.u_time;
  var displaced = a_position;
  let swell =
    sin(a_position.z * 0.65 - t * 1.9 + a_position.x * 0.35) * 0.028 +
    cos(a_position.x * 1.45 + a_position.z * 0.9 - t * 2.4) * 0.015;
  displaced.y = displaced.y + swell;
  let worldPos = aura.u_modelMatrix * vec4<f32>(displaced, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * worldPos;
  var out: RiverVertexOut;
  out.world = worldPos.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const RIVER_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
fn rSrgbToLinear(c: vec3<f32>) -> vec3<f32> {
  let lo = c / 12.92;
  let hi = pow(max((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(0.0)), vec3<f32>(2.4));
  return select(hi, lo, c <= vec3<f32>(0.04045));
}

fn rHash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn rHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn rNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(rHash(i), rHash(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(rHash(i + vec2<f32>(0.0, 1.0)), rHash(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn rVoronoiEdge(p: vec2<f32>, t: f32) -> f32 {
  let n = floor(p);
  let f = fract(p);
  var d1 = 8.0;
  var d2 = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      var o = rHash22(n + g);
      o = vec2<f32>(0.5) + 0.38 * sin(vec2<f32>(t * 0.9) + 6.2831853 * o);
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
  let edge = sqrt(d2) - sqrt(d1);
  return 1.0 - smoothstep(0.03, 0.24, edge);
}

fn rJacobianCaustic(p: vec2<f32>, t: f32, depthM: f32) -> f32 {
  let d0 = normalize(vec2<f32>(0.32, 0.95));
  let d1 = normalize(vec2<f32>(-0.62, 0.78));
  let d2 = normalize(vec2<f32>(0.84, 0.54));
  let d3 = normalize(vec2<f32>(-0.24, 0.97));
  let k0 = 2.35; let k1 = 3.40; let k2 = 4.65; let k3 = 6.10;
  let a0 = 0.044; let a1 = 0.028; let a2 = 0.017; let a3 = 0.010;
  let s0 = sin(dot(d0, p) * k0 - t * 2.15 + 0.4);
  let s1 = sin(dot(d1, p) * k1 - t * 2.75 + 1.9);
  let s2 = sin(dot(d2, p) * k2 - t * 3.30 + 3.7);
  let s3 = sin(dot(d3, p) * k3 - t * 4.05 + 5.1);

  let c0 = -a0 * k0 * k0 * s0;
  let c1 = -a1 * k1 * k1 * s1;
  let c2 = -a2 * k2 * k2 * s2;
  let c3 = -a3 * k3 * k3 * s3;

  let hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x + c3 * d3.x * d3.x;
  let hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y + c3 * d3.y * d3.y;
  let hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y + c3 * d3.x * d3.y;

  let focal = clamp(depthM * 0.48, 0.05, 0.56);
  let jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  let focus = clamp(1.0 / max(abs(jac), 0.19) - 0.88, 0.0, 2.8);
  return focus * smoothstep(0.05, 0.30, depthM) * exp(-depthM * 0.52);
}

fn rGgxD(ndh: f32, alpha: f32) -> f32 {
  let a2 = alpha * alpha;
  let d = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-4);
}

@fragment
fn fs_main(
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>
) -> @location(0) vec4<f32> {
  let t = aura.u_time;
  let wp = world.xz;

  // Screen-footprint derivative LOD computed unconditionally in uniform control flow.
  let foot = max(length(dpdx(wp)), length(dpdy(wp))) + 1e-4;
  let causticLod = 1.0 - smoothstep(0.10, 0.65, foot);
  let foamLod = 1.0 - smoothstep(0.18, 1.05, foot);

  let bankDist = clamp(abs(uv.y * 2.0 - 1.0), 0.0, 1.0);
  let fordDelta = (wp.y + 12.0) * 0.24;
  let fordMask = exp(-(fordDelta * fordDelta));

  var grad = vec2<f32>(0.0);
  var lostVar = 0.0;
  var crestSum = 0.0;
  let flowAdv = wp + vec2<f32>(0.0, -t * 0.72);
  for (var i: i32 = 0; i < 8; i = i + 1) {
    let fi = f32(i);
    let wl = 5.6 / pow(1.52, fi);
    let bandMix = step(3.5, fi);
    let ang = 1.5707963 + sin(fi * 2.399963 + 0.45) * mix(0.62, 1.18, bandMix);
    let dir = vec2<f32>(cos(ang), sin(ang));
    let k = 6.2831853 / wl;
    let omega = sqrt(9.81 * k) * mix(0.62, 0.85, bandMix);
    let steep = mix(0.068, 0.046, fi / 7.0) * (1.0 + fordMask * 0.35);
    let vis = smoothstep(foot * 2.8, foot * 9.5, wl);
    let ph = k * dot(dir, flowAdv) - omega * t + fi * 1.73;
    let c = cos(ph);
    let s = sin(ph);
    let sharp = exp(s * 0.42 - 0.22);
    grad = grad + dir * (steep * c * sharp) * vis;
    lostVar = lostVar + (1.0 - vis) * 0.5 * steep * steep;
    crestSum = crestSum + s * vis * 0.16;
  }

  let N = normalize(vec3<f32>(normal.x - grad.x, 1.0, normal.z - grad.y));
  let V = normalize(aura.u_cameraPosition - world);
  let L = normalize(aura.u_sunDir);

  let bedUndul = (rNoise(wp * 0.38) - 0.5) * 0.22;
  let depthM = max(0.05, mix(2.45, 0.09, pow(max(bankDist, 0.0), 1.38)) * (1.0 - fordMask * 0.66) + bedUndul * (1.0 - bankDist * 0.7));

  let shallowLin = rSrgbToLinear(aura.u_shallowColor);
  let deepLin = rSrgbToLinear(aura.u_deepColor);
  let foamLin = rSrgbToLinear(aura.u_foamColor);
  let horizonLin = rSrgbToLinear(aura.u_skyHorizon);
  let zenithLin = rSrgbToLinear(aura.u_skyZenith);

  let sigmaA = vec3<f32>(0.298, 0.058, 0.044);
  let cosV = clamp(dot(N, V), 0.06, 1.0);
  let cosS = clamp(L.y, 0.18, 1.0);
  let cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  let cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));
  let pathView = depthM / cosTv;
  let pathSun = depthM / cosTs;
  let T2 = exp(-sigmaA * (pathView + pathSun));
  let Tv = exp(-sigmaA * pathView);

  let refrOffset = -N.xz * (depthM * 0.24 / cosTv);
  let bedP = wp + refrOffset - L.xz * (depthM / max(L.y, 0.25)) * 0.35;
  let pebble = rNoise(bedP * 3.4) * 0.55 + rNoise(bedP * 8.5) * 0.45;
  var bedSand = mix(vec3<f32>(0.42, 0.35, 0.22), vec3<f32>(0.66, 0.55, 0.35), fordMask * 0.55 + smoothstep(0.42, 0.96, bankDist) * 0.45);
  bedSand = bedSand * (0.84 + 0.32 * pebble);

  let caustic = rJacobianCaustic(bedP, t, depthM) * causticLod;
  let sunWarm = rSrgbToLinear(vec3<f32>(1.0, 0.96, 0.82));
  let bedLit = bedSand * (vec3<f32>(0.42, 0.48, 0.52) + sunWarm * (0.95 + caustic * 1.15));

  let depthT = smoothstep(0.18, 2.25, depthM);
  let colScatter = mix(shallowLin * 1.05, deepLin * 1.35 + horizonLin * 0.14, depthT);
  let sss = pow(clamp(dot(-V, L), 0.0, 1.0), 3.0) * smoothstep(-0.15, 0.55, crestSum) * 0.45;
  var waterBody = bedLit * T2 + colScatter * (vec3<f32>(1.0) - Tv) * 1.18 + shallowLin * sunWarm * sss * 0.38;
  waterBody = waterBody * mix(0.84, 1.18, clamp(crestSum * 1.35 + 0.5, 0.0, 1.0));

  let F = 0.02 + 0.98 * pow(max(1.0 - cosV, 0.0), 5.0);
  var R = reflect(-V, N);
  R.y = abs(R.y) + 0.01;
  R = normalize(R);
  let skyT = clamp(R.y * 0.9 + 0.08, 0.0, 1.0);
  let skyEnv = mix(horizonLin, zenithLin, pow(max(skyT, 0.0), 0.65));
  let canopyTint = rSrgbToLinear(vec3<f32>(0.14, 0.42, 0.22));
  let canopyHint = smoothstep(0.32, 0.88, bankDist) * (1.0 - skyT) * 0.45;
  let reflColor = mix(skyEnv, canopyTint, canopyHint);

  var waterRgb = mix(waterBody, reflColor, clamp(F * 0.78, 0.02, 0.62));

  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);
  let alphaEff = clamp(sqrt(0.0024 + lostVar * 2.2), 0.045, 0.54);
  let ggxSpec = rGgxD(ndh, alphaEff) * F * 0.52 * max(L.y, 0.0);
  let sparkle = pow(ndh, 180.0) * 1.65 * (1.0 - smoothstep(0.12, 0.6, foot));
  waterRgb = waterRgb + sunWarm * (min(ggxSpec, 4.2) + sparkle);

  let foamUvA = wp * 1.35 + vec2<f32>(0.0, -t * 0.68);
  let foamUvB = wp * 2.95 + vec2<f32>(t * 0.14, -t * 1.12);
  let voroA = rVoronoiEdge(foamUvA, t * 0.85);
  let voroB = rVoronoiEdge(foamUvB, t * 1.15);
  let bubbleLace = mix(0.55, clamp(voroA * 0.68 + voroB * 0.52, 0.0, 1.0), foamLod);

  let shoreBand = smoothstep(0.56, 0.96, bankDist);
  let shorePulse = 0.55 + 0.45 * sin((1.0 - bankDist) * 14.0 - t * 2.4 + rNoise(wp * 0.9) * 3.5);
  let shoreFoam = shoreBand * smoothstep(0.24, 0.78, shorePulse * (0.42 + bubbleLace * 0.85)) * 0.82
    + smoothstep(0.89, 0.99, bankDist) * (0.52 + 0.42 * bubbleLace);

  let stoneWave = sin((wp.x - 8.2) * 4.33) * 0.5 + 0.5;
  let fordFoam = fordMask * smoothstep(0.22, 0.82, bubbleLace * (0.72 + 0.38 * stoneWave)) * (0.52 + 0.32 * (1.0 - bankDist));
  let rapidStreak = smoothstep(0.58, 0.92, rNoise(vec2<f32>(wp.x * 1.7 + grad.x * 2.0, wp.y * 0.24 - t * 0.92))) * bubbleLace * 0.28;
  let foamAmt = clamp(shoreFoam + fordFoam + rapidStreak, 0.0, 0.92);
  waterRgb = mix(waterRgb, foamLin * (0.94 + 0.08 * crestSum), foamAmt);

  let dist = length(aura.u_cameraPosition - world);
  let fogT = clamp((dist - 66.0) / 210.0, 0.0, 0.22);
  waterRgb = mix(waterRgb, rSrgbToLinear(aura.u_fogColor), fogT);

  let alpha = mix(0.76, 0.97, clamp(smoothstep(0.06, 0.95, depthM) * 0.72 + F * 0.42 + foamAmt * 0.55, 0.0, 1.0));
  return vec4<f32>(waterRgb, alpha);
}`;

/**
 * Curved, densely subdivided river-channel surface following `valleyRiverCenterX(z)`
 * with bank-to-bank UVs (`v in [0, 1]`) so animated foam hugs both winding riverbanks.
 */
export function buildValleyRiverGeometry(zMin = -66, zMax = 66, lengthSegs = 96, widthSegs = 14): AuraCustomGeometrySpec {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= lengthSegs; i += 1) {
    const u = i / lengthSegs;
    const z = zMin + (zMax - zMin) * u;
    const cx = valleyRiverCenterX(z);
    const halfW = valleyRiverHalfWidth(z) * 1.44;
    for (let j = 0; j <= widthSegs; j += 1) {
      const v = j / widthSegs;
      const x = cx + (v * 2 - 1) * halfW;
      positions.push(x, 0, z);
      normals.push(0, 1, 0);
      uvs.push(u * 18, v);
    }
  }

  const stride = widthSegs + 1;
  for (let i = 0; i < lengthSegs; i += 1) {
    for (let j = 0; j < widthSegs; j += 1) {
      const a = i * stride + j;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // CCW upward (+Y) winding: (c - a) x (b - a) = (+Z) x (+X) = +Y
      indices.push(a, c, b, b, c, d);
    }
  }

  return {
    kind: "aura-custom-geometry",
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint16Array.from(indices)
  };
}

/**
 * Paired GLSL + WGSL Sierra-grade flowing valley river shader: two-way Beer-Lambert clear-river
 * optics (`sigmaA = [0.298, 0.058, 0.044]`, Snell `n = 1.333`), dual-band directional spectral
 * waves with screen-footprint derivative LOD, analytic Jacobian riverbed caustics, GGX golden
 * sun sparkle, and organic Voronoi bubble-edge bank & stepping-stone ford foam.
 */
export function buildValleyRiverWaterMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: {
      vertex: RIVER_VERTEX_GLSL,
      fragment: RIVER_FRAGMENT_GLSL
    },
    wgsl: {
      vertex: RIVER_VERTEX_WGSL,
      fragment: RIVER_FRAGMENT_WGSL
    },
    uniforms: {
      shallowColor: { type: "color3", value: "#2cd0d0" },
      deepColor: { type: "color3", value: "#064e7c" },
      foamColor: { type: "color3", value: "#f6feff" },
      skyHorizon: { type: "color3", value: "#78c8f8" },
      skyZenith: { type: "color3", value: "#124cc4" },
      sunDir: { type: "vec3", value: [-0.3214, 0.4553, 0.8303] },
      fogColor: { type: "color3", value: "#9cbfe8" }
    },
    transparent: true,
    depthWrite: false,
    fog: false
  });
}
