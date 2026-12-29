/**
 * WGSL twins for every `material.custom` program in `shaders.ts` (`?backend=webgpu` / `backend: "auto"`).
 * Uses `/* @aura3d-bindings * /` via `wgslStage`, `a3dRasterPosition(...)` for clip-space depth remap,
 * and `aura.u_<uniform>` bindings so WebGPU and WebGL2 render with 100% dual-backend parity.
 */
import { WGSL_CLIP, wgslStage } from "../shared/wgsl-twins";

const POW = /* wgsl */ `
fn a3dPow(x: f32, y: f32) -> f32 { return pow(max(abs(x), 1e-30), y); }
`;

/** The sky fragments' `hash` / `noise`. */
const SKY_NOISE = /* wgsl */ `
fn hash(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453); }
fn noise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2<f32>(1.0, 0.0)), f.x), mix(hash(i + vec2<f32>(0.0, 1.0)), hash(i + vec2<f32>(1.0)), f.x), f.y);
}
`;

const SURFACE_NOISE = /* wgsl */ `
fn hash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(123.34, 456.21));
  p = p + dot(p, p + vec2<f32>(45.32));
  return fract(p.x * p.y);
}
fn vnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2<f32>(1.0, 0.0)), u.x), mix(hash21(i + vec2<f32>(0.0, 1.0)), hash21(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}
fn fbm(p0: vec2<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var p = p0;
  for (var i = 0; i < 4; i = i + 1) {
    s = s + a * vnoise(p);
    p = p * 2.03 + vec2<f32>(17.1);
    a = a * 0.5;
  }
  return s;
}
`;

const ROAD_WGSL = /* wgsl */ `
fn roadX(z: f32) -> f32 { return 82.0 + sin(z * 0.006) * 8.0; }
`;

export const SKY_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct SkyVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) skyDirection: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> SkyVarying {
  var out: SkyVarying;
  out.skyDirection = a_position;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const SKY_FRAGMENT_WGSL = wgslStage([POW, SKY_NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) skyDirection: vec3<f32>) -> @location(0) vec4<f32> {
  let dir = normalize(skyDirection);
  let h = smoothstep(-0.12, 0.62, dir.y);
  var day = mix(aura.u_skyBottom, aura.u_skyTop, vec3<f32>(h));
  let cp = dir.xz / max(0.18, dir.y + 0.25) * 1.6;
  let cl = noise(cp * 1.2) * 0.6 + noise(cp * 2.7 + vec2<f32>(7.0)) * 0.4;
  let dayCloud = smoothstep(0.5, 0.8, cl) * smoothstep(0.02, 0.2, dir.y) * (1.0 - smoothstep(0.55, 0.95, dir.y));
  day = mix(day, mix(vec3<f32>(1.0, 0.84, 0.7), aura.u_skyBottom * 1.15, vec3<f32>(0.3)), vec3<f32>(dayCloud * 0.7));
  var dark = mix(vec3<f32>(0.013, 0.029, 0.059), vec3<f32>(0.002, 0.005, 0.019), vec3<f32>(h));
  let p = vec2<f32>(atan2(dir.x, dir.z), asin(dir.y));
  let band = exp(-a3dPow((p.y - 0.16 - sin(p.x * 2.0) * 0.10) * 9.0, 2.0));
  let cloud = noise(dir.xz * 18.0 + vec2<f32>(dir.y * 7.0)) * 0.6 + noise(dir.xz * 43.0 + vec2<f32>(dir.y * 19.0)) * 0.3;
  dark = dark + mix(vec3<f32>(0.008, 0.026, 0.085), vec3<f32>(0.018, 0.115, 0.096), vec3<f32>(cloud)) * band * 0.65;
  let starP = p * 800.0;
  let sparkle = a3dPow(max(0.0, 1.0 - length(fract(starP) - vec2<f32>(0.5)) * 2.0), 12.0) * step(0.996, hash(floor(starP)));
  dark = dark + vec3<f32>(0.24, 0.36, 0.42) * sparkle * smoothstep(0.04, 0.3, dir.y);
  return vec4<f32>(mix(day, dark, vec3<f32>(aura.u_skyNight)), 1.0);
}`);

export const SKY_INK_FRAGMENT_WGSL = wgslStage([POW, SKY_NOISE], /* wgsl */ `
@fragment fn fs_main(@builtin(position) fragCoord: vec4<f32>, @location(0) skyDirection: vec3<f32>) -> @location(0) vec4<f32> {
  let dir = normalize(skyDirection);
  let sd = normalize(aura.u_sunDir);
  let h = smoothstep(-0.08, 0.72, dir.y);
  let grain = (noise(dir.xz * 24.0 + vec2<f32>(dir.y * 19.0, 4.3)) - 0.5) * 0.045;
  let ySmooth = clamp(dir.y + grain * (0.4 + 0.6 * smoothstep(0.1, 0.7, dir.y)), -0.2, 1.0);
  let midBand = mix(aura.u_skyBottom * vec3<f32>(1.08, 0.94, 0.82), aura.u_skyTop, vec3<f32>(0.44));
  var c = mix(mix(aura.u_skyBottom, midBand, vec3<f32>(smoothstep(-0.08, 0.30, ySmooth))), aura.u_skyTop, vec3<f32>(smoothstep(0.14, 0.88, ySmooth)));
  c = c + vec3<f32>((hash(floor(fragCoord.xy)) - 0.5) * (1.5 / 255.0));
  let cosA = dot(dir, sd);
  let mie = a3dPow(max(0.0, cosA), 7.0) * exp(-max(0.0, dir.y) * 5.2) * aura.u_skyGlow * 0.42;
  let glow = a3dPow(max(0.0, cosA), 26.0) * aura.u_skyGlow + a3dPow(max(0.0, cosA), 4.0) * aura.u_skyGlow * 0.22 * (1.0 - h) + mie;
  c = c + aura.u_sunColor * glow * (1.0 - aura.u_skyStorm * 0.85);
  let disc = smoothstep(cos(aura.u_sunSize * 1.1), cos(aura.u_sunSize * 0.96), cosA);
  c = mix(c, aura.u_sunColor * 2.65, vec3<f32>(disc * (1.0 - aura.u_skyStorm)));
  let p = vec2<f32>(atan2(dir.x, dir.z), dir.y);
  let n = noise(vec2<f32>(p.x * 9.0, p.y * 3.0) + vec2<f32>(3.1)) * 0.68 + noise(vec2<f32>(p.x * 21.0 - 1.7, p.y * 7.5)) * 0.32;
  let band1 = exp(-a3dPow((p.y - 0.22 - sin(p.x * 1.5) * 0.04) * 36.0, 2.0));
  let band2 = exp(-a3dPow((p.y - 0.37 - sin(p.x * 2.3 + 1.7) * 0.05) * 50.0, 2.0));
  let band3 = exp(-a3dPow((p.y - 0.13 - cos(p.x * 1.9 - 0.8) * 0.03) * 44.0, 2.0)) * 0.55;
  let cirrus = (band1 + band2 * 0.72 + band3) * smoothstep(0.34, 0.72, n) * aura.u_skyCirrus;
  c = mix(c, mix(aura.u_skyBottom, aura.u_sunColor, vec3<f32>(0.52)) * 1.12, vec3<f32>(clamp(cirrus, 0.0, 1.0) * 0.78));
  let dust = exp(-a3dPow(dir.y * 9.5, 2.0)) * (0.72 + 0.28 * noise(vec2<f32>(p.x * 14.0, dir.y * 6.0))) * aura.u_skyDust;
  c = mix(c, mix(aura.u_skyBottom, aura.u_sunColor, vec3<f32>(0.22)) * vec3<f32>(1.08, 0.98, 0.86), vec3<f32>(clamp(dust, 0.0, 1.0) * 0.66));
  let deck = noise(dir.xz / max(0.15, dir.y + 0.3) * 2.2) * 0.6 + noise(dir.xz / max(0.15, dir.y + 0.3) * 5.1) * 0.4;
  c = mix(c, mix(aura.u_skyTop, aura.u_skyBottom, vec3<f32>(0.2)) * (0.62 + 0.45 * deck), vec3<f32>(aura.u_skyStorm * smoothstep(0.03, 0.42, dir.y) * 0.85));
  let starP = vec2<f32>(atan2(dir.x, dir.z), asin(dir.y)) * 800.0;
  let sparkle = a3dPow(max(0.0, 1.0 - length(fract(starP) - vec2<f32>(0.5)) * 2.0), 12.0) * step(0.996, hash(floor(starP)));
  c = c + vec3<f32>(0.55, 0.62, 0.78) * sparkle * smoothstep(0.04, 0.3, dir.y) * aura.u_skyStars;
  c = c + vec3<f32>(0.82, 0.86, 1.0) * aura.u_skyFlash * (0.35 + 0.65 * smoothstep(-0.05, 0.45, dir.y));
  return vec4<f32>(c, 1.0);
}`);

export const WATER_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct WaterVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> WaterVarying {
  var out: WaterVarying;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const WATER_FRAGMENT_WGSL = wgslStage([POW, SURFACE_NOISE, ROAD_WGSL], /* wgsl */ `
fn hash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}
fn voronoiEdge(p: vec2<f32>, t: f32) -> f32 {
  let base = floor(p);
  let cell = fract(p);
  var f1 = 8.0;
  var f2 = 8.0;
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      let rnd = hash22(base + g);
      let pt = g + vec2<f32>(0.5) + 0.36 * sin(vec2<f32>(t * 0.85) + 6.2831853 * rnd);
      let dist = length(pt - cell);
      if (dist < f1) { f2 = f1; f1 = dist; }
      else if (dist < f2) { f2 = dist; }
    }
  }
  return f2 - f1;
}
fn jacobianCaustic(p: vec2<f32>, t: f32) -> f32 {
  let p1 = p * 1.15 + vec2<f32>(t * 0.32, -t * 0.24);
  let p2 = p * 1.72 + vec2<f32>(-t * 0.27, t * 0.36);
  let p3 = vec2<f32>(p.x * 0.82 - p.y * 0.57, p.x * 0.57 + p.y * 0.82) * 2.25 + vec2<f32>(t * 0.41, t * 0.19);
  let s1 = sin(p1.x + cos(p1.y * 0.92));
  let c1 = cos(p1.x + cos(p1.y * 0.92));
  let s2 = sin(p2.y - cos(p2.x * 1.07));
  let c2 = cos(p2.y - cos(p2.x * 1.07));
  let s3 = sin(p3.x * 0.9 + p3.y * 0.85);
  let divX = -0.34 * s1 - 0.24 * c2 * 0.7 - 0.18 * s3;
  let divZ = -0.32 * s2 - 0.22 * c1 * 0.65 - 0.18 * s3;
  let crossXZ = 0.20 * (c1 * s2 - s1 * c2);
  let detJ = max((1.0 + divX) * (1.0 + divZ) - crossXZ * crossXZ, 0.22);
  let focus = clamp(1.0 / detJ - 0.72, 0.0, 2.1);
  let web = 1.0 - smoothstep(0.02, 0.20, voronoiEdge(p * 0.92 + vec2<f32>(c1, s2) * 0.18, t * 0.9));
  return focus * (0.45 + 0.85 * web);
}
@fragment fn fs_main(@location(0) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  // Uniform control flow: screen-footprint derivative LOD evaluated before any branch.
  let pxStep = abs(dpdx(vWorld.xz)) + abs(dpdy(vWorld.xz));
  let pxFoot = max(length(pxStep), 1e-4);

  let d = abs(vWorld.x - (roadX(vWorld.z) - aura.u_canalShift));
  let edgeT = clamp(d / max(aura.u_canalHalf, 1.0), 0.0, 1.0);
  let bedUndulate = 0.86 + 0.28 * vnoise(vWorld.xz * 0.055);
  let depth = max(0.02, 2.85 * max(0.0, 1.0 - a3dPow(edgeT, 3.0)) * bedUndulate);

  let xz = vec2<f32>(vWorld.x, vWorld.z + aura.u_siltTime * 1.15);
  var slope = vec2<f32>(0.0, 0.0);
  var filteredVar = 0.0;
  var angle = 0.38;
  var freq = 0.42;
  var amp = 0.095;
  var spd = 1.05;
  for (var i = 0; i < 6; i = i + 1) {
    let dir = vec2<f32>(sin(angle), cos(angle));
    let lod = smoothstep(0.60, 0.13, pxFoot * freq * 0.31830988);
    let ph = dot(dir, xz) * freq - aura.u_siltTime * spd;
    let w = exp(sin(ph) - 1.0);
    let kAmp = freq * amp;
    slope = slope + dir * (w * cos(ph) * kAmp * lod);
    filteredVar = filteredVar + (1.0 - lod) * kAmp * kAmp;
    angle = angle + 1.09;
    freq = freq * 1.56;
    amp = amp * 0.62;
    spd = spd * 1.16;
  }
  let flow = vec2<f32>(vWorld.x * 0.12, vWorld.z * 0.05 + aura.u_siltTime * 0.35);
  let ripple = fbm(flow * 3.0) * 0.6 + fbm(flow * 9.0 + vec2<f32>(3.7)) * 0.4;
  let calmEdge = 1.0 - smoothstep(aura.u_canalHalf - 3.5, aura.u_canalHalf, d) * 0.45;
  let N = normalize(vec3<f32>(-slope.x * calmEdge, 1.0, -slope.y * calmEdge));

  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(aura.u_sunDir);
  let ndv = max(dot(N, V), 0.001);
  let F = 0.02 + 0.98 * a3dPow(1.0 - ndv, 5.0);

  let SIGMA = vec3<f32>(0.298, 0.058, 0.044);
  let cosView = max(V.y, 0.08);
  let sinT2 = (1.0 - cosView * cosView) / 1.776889;
  let cosT = sqrt(max(1.0 - sinT2, 0.08));
  let pathUp = depth / cosT;
  let pathDown = depth / max(L.y, 0.18);
  let T_twoWay = exp(-SIGMA * (pathDown + pathUp));
  let T_view = exp(-SIGMA * pathUp);

  let bedXZ = vWorld.xz + L.xz * (depth / max(L.y, 0.22)) + N.xz * (depth * 0.34);
  let bedGrain = fbm(bedXZ * 0.22);
  let bedPebble = vnoise(bedXZ * 1.15);
  let sandBed = mix(vec3<f32>(0.42, 0.31, 0.18), vec3<f32>(0.68, 0.54, 0.34), vec3<f32>(bedGrain * 0.72 + bedPebble * 0.28));
  let sunElev = max(L.y, 0.06);
  let causticLod = smoothstep(0.65, 0.12, pxFoot * 0.42);
  let causticMask = smoothstep(0.04, 0.34, depth) * exp(-depth * 0.52) * causticLod;
  let caustic = jacobianCaustic(bedXZ * 0.44, aura.u_siltTime * 1.1) * causticMask;
  let bedLit = sandBed * (mix(vec3<f32>(0.22, 0.26, 0.30), aura.u_inkSky, vec3<f32>(aura.u_inkLook)) * 0.36 + aura.u_sunColor * (0.68 * sunElev + caustic * 0.95));

  let scatterBase = mix(aura.u_waterColor * 0.68, vec3<f32>(0.032, 0.25, 0.27), vec3<f32>(0.46));
  let scatterLit = scatterBase * (0.28 + 0.72 * sunElev) * mix(vec3<f32>(0.92, 0.96, 1.0), aura.u_sunColor, vec3<f32>(0.55));
  let transmitted = bedLit * T_twoWay + scatterLit * (vec3<f32>(1.0) - T_view);

  let R = reflect(-V, N);
  let ry = max(R.y, 0.01);
  let origSky = mix(mix(aura.u_waterColor * 1.5, vec3<f32>(0.76, 0.86, 0.92), vec3<f32>(0.58)), vec3<f32>(0.32, 0.56, 0.78), vec3<f32>(smoothstep(0.02, 0.55, ry)));
  let inkedSky = mix(aura.u_inkSky, aura.u_inkSkyTop, vec3<f32>(smoothstep(0.02, 0.56, ry)));
  var skyRef = mix(origSky, inkedSky, vec3<f32>(aura.u_inkLook));
  let sunAureole = a3dPow(max(dot(R, L), 0.0), 8.0) * exp(-ry * 3.8) * 0.34;
  skyRef = skyRef + aura.u_sunColor * sunAureole * mix(0.45, 1.0, aura.u_inkLook);

  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);
  let rough = clamp(0.032 + sqrt(filteredVar) * 0.14, 0.032, 0.38);
  let a2 = rough * rough;
  let denom = ndh * ndh * (a2 - 1.0) + 1.0;
  let ggxD = a2 / max(3.14159265 * denom * denom, 1e-4);
  let specMask = smoothstep(0.0, 0.14, L.y);
  var sunSpec = aura.u_sunColor * min(ggxD * F * 0.24, 3.2) * specMask;
  let trail = a3dPow(max(dot(R, L), 0.0), 34.0) * (0.20 + 0.36 * ripple) * specMask;
  sunSpec = sunSpec + aura.u_sunColor * trail * mix(0.45, 0.95, aura.u_inkLook);

  var c = mix(transmitted, skyRef, vec3<f32>(clamp(F * 0.92 + 0.06 * aura.u_inkLook, 0.0, 0.96))) + sunSpec;

  let lap = 0.5 + 0.5 * sin(vWorld.z * 0.16 - aura.u_siltTime * 1.5 + vnoise(vWorld.xz * 0.22) * 3.2);
  let shoreBand = smoothstep(aura.u_canalHalf - 3.8 - lap * 1.05, aura.u_canalHalf - 0.65, d);
  let foamLod = smoothstep(0.70, 0.14, pxFoot * 0.85);
  let vor = voronoiEdge(vec2<f32>(vWorld.x * 0.95, vWorld.z * 0.55 + aura.u_siltTime * 0.65), aura.u_siltTime * 0.8);
  let bubbleWeb = (1.0 - smoothstep(0.03, 0.24, vor)) * (0.55 + 0.45 * vnoise(flow * 14.0));
  let shoreFoam = shoreBand * mix(0.48, 0.28 + 0.92 * bubbleWeb, foamLod);
  let crestFoam = smoothstep(0.28, 0.54, length(slope)) * bubbleWeb * 0.26 * foamLod;
  let foamMask = clamp(shoreFoam + crestFoam, 0.0, 0.92);
  let foamLit = vec3<f32>(0.95, 0.96, 0.92) * (mix(vec3<f32>(0.35), aura.u_inkSky, vec3<f32>(aura.u_inkLook)) * 0.42 + aura.u_sunColor * (0.58 * max(sunElev, 0.22)));
  c = mix(c, foamLit, vec3<f32>(foamMask * 0.82));

  let streak = smoothstep(0.68, 0.93, vnoise(vec2<f32>(vWorld.x * 0.55, vWorld.z * 0.022 + aura.u_siltTime * 0.85))) * aura.u_inkLook;
  c = mix(c, vec3<f32>(0.84, 0.76, 0.60) * (0.45 + 0.55 * sunElev), vec3<f32>(streak * 0.12 * (1.0 - foamMask)));

  let fogT = smoothstep(280.0, max(1450.0, aura.u_fogFar), length(vWorld - aura.u_cameraPosition));
  let bankFeather = 1.0 - smoothstep(aura.u_canalHalf - 1.15, aura.u_canalHalf, d);
  let alpha = clamp(mix(0.92, 0.99, clamp(F + (1.0 - T_view.x) * 0.6 + foamMask, 0.0, 1.0)) * bankFeather, 0.0, 1.0);
  return vec4<f32>(mix(c, aura.u_fogColor, vec3<f32>(fogT * fogT * 0.32)), alpha);
}`);

const LIT_WORLD_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct WorldVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> WorldVarying {
  var out: WorldVarying;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const RING_VERTEX_WGSL = LIT_WORLD_VERTEX_WGSL;

export const RING_FRAGMENT_WGSL = wgslStage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vNormal: vec3<f32>, @location(1) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let rim = a3dPow(1.0 - abs(dot(N, normalize(aura.u_cameraPosition - vWorld))), 1.6);
  let pulse = 0.65 + 0.35 * sin(aura.u_siltTime * 3.0 + vWorld.z * 0.05);
  let c = aura.u_ringColor * (0.3 + 0.8 * rim) * mix(1.0, pulse, aura.u_ringActive);
  return vec4<f32>(c, mix(0.3, 0.85, aura.u_ringActive));
}`);

export const DUNE_SAND_VERTEX_WGSL = LIT_WORLD_VERTEX_WGSL;

export const DUNE_SAND_FRAGMENT_WGSL = wgslStage(["#include <a3d_ssr>", "#include <a3d_shadow>", POW, SURFACE_NOISE, ROAD_WGSL], /* wgsl */ `
@fragment fn fs_main(@location(0) vNormal: vec3<f32>, @location(1) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let dist = length(aura.u_cameraPosition - vWorld);

  let warp = fbm(vWorld.xz * 0.042 + vec2<f32>(3.1, 1.7));
  let phaseA = vWorld.x * 2.45 + vWorld.z * 0.88 + warp * 6.4;
  let phaseB = vWorld.x * 1.15 - vWorld.z * 2.10 + fbm(vWorld.xz * 0.085 + vec2<f32>(4.3)) * 4.2;
  let waveA = 0.5 + 0.5 * sin(phaseA);
  let asymA = a3dPow(max(waveA, 0.0001), 1.55) * 2.0 - 1.0;
  let asymB = sin(phaseB) * 0.55 + sin(phaseA * 2.1 - phaseB * 0.5) * 0.25;
  let ripple = asymA * 0.72 + asymB * 0.28;
  let broadDune = fbm(vWorld.xz * 0.011 + vec2<f32>(9.2, 5.4));
  let fineGrain = vnoise(vWorld.xz * 14.0) * 0.6 + vnoise(vWorld.xz * 32.0 + vec2<f32>(7.1)) * 0.4;

  // Near the glider the ripples cross the screen 4 to 7 times a second, so they fade towards flat sand there (WCAG 2.3.1).
  let ripNear = 0.55 * (1.0 - smoothstep(30.0, 90.0, dist));
  let ripFade = (1.0 - smoothstep(55.0, 320.0, dist)) * (1.0 - ripNear);
  let dWave = cos(phaseA) * a3dPow(max(waveA, 0.0001), 0.55) * 0.34;
  let dCross = cos(phaseB) * 0.14;
  let N = normalize(vNormal + vec3<f32>(dWave + (fineGrain - 0.5) * 0.08, 0.0, dCross + (fineGrain - 0.5) * 0.08) * ripFade);

  let ndl = clamp(dot(N, L), 0.0, 1.0);
  let sunVis = a3dSunShadow(vWorld, N, L);
  let crest = mix(smoothstep(-0.32, 0.68, ripple), 0.42, ripNear);
  let litTone = mix(aura.u_sandSlope, aura.u_sandCrest, vec3<f32>(clamp(crest * 0.78 + broadDune * 0.32, 0.0, 1.0)));
  var sandBase = mix(aura.u_sandShadow, litTone, vec3<f32>(smoothstep(0.02, 0.80, ndl * (0.34 + 0.66 * sunVis) * 0.88 + 0.14)));
  sandBase = sandBase * mix(0.91, 1.09, fineGrain);

  let fres = a3dPow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 0.0001), 2.8);
  sandBase = sandBase + aura.u_sunColor * fres * (0.16 + 0.20 * max(0.0, dot(-V, L))) * (0.35 + 0.65 * sunVis);

  let H = normalize(L + V);
  let spec = a3dPow(max(0.0, dot(N, H)), 20.0);
  let q1 = hash21(floor(vWorld.xz * 26.0));
  let q2 = hash21(floor(vWorld.xz * 44.0 + vec2<f32>(13.7, 7.9)));
  let q3 = hash21(floor(vWorld.xz * 68.0 + vec2<f32>(29.3, 19.1)));
  let parallax = dot(vWorld.xz, V.xz) * 5.2 + aura.u_siltTime * 2.4;
  let tw1 = 0.5 + 0.5 * sin(q1 * 62.83 + parallax);
  let tw2 = 0.5 + 0.5 * sin(q2 * 62.83 - parallax * 1.15);
  let quartz = (step(0.960, q1) * tw1 + step(0.974, q2) * tw2 * 0.95 + step(0.986, q3) * 0.85)
    * (0.42 + 1.85 * spec) * smoothstep(0.05, 0.42, ndl) * (0.28 + 0.72 * sunVis)
    * (1.0 - smoothstep(16.0, 190.0, dist));
  var c = sandBase + mix(vec3<f32>(1.0, 0.95, 0.82), aura.u_sunColor, vec3<f32>(0.40)) * quartz * 2.15;

  let fogT = smoothstep(280.0, max(1450.0, aura.u_fogFar), dist);
  c = mix(c, aura.u_fogColor, vec3<f32>(fogT * fogT * 0.26));
  var alpha = 1.0;
  if (aura.u_duneVeil > 0.5) {
    let rx = roadX(vWorld.z);
    let clearRoad = smoothstep(7.5, 14.5, abs(vWorld.x - rx));
    let clearCanal = smoothstep(aura.u_canalHalf + 0.6, aura.u_canalHalf + 6.5, abs(vWorld.x - (rx - aura.u_canalShift)));
    let slopeMask = smoothstep(0.32, 0.72, N.y);
    let farFade = 1.0 - smoothstep(320.0, 680.0, dist);
    alpha = clamp(0.92 * clearRoad * clearCanal * slopeMask * farFade, 0.0, 0.94);
    if (alpha < 0.02) { discard; }
  }
  a3dWriteSsrMaterial(N, vWorld, mix(0.86, 0.26, clamp(quartz, 0.0, 1.0)));
  return vec4<f32>(c, alpha);
}`);

export const STRATA_CLIFF_VERTEX_WGSL = LIT_WORLD_VERTEX_WGSL;

export const STRATA_CLIFF_FRAGMENT_WGSL = wgslStage(["#include <a3d_ssr>", POW, SURFACE_NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) vNormal: vec3<f32>, @location(1) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let warp = (fbm(vec2<f32>(vWorld.x * 0.05 + vWorld.z * 0.05, vWorld.y * 0.08)) - 0.5) * 2.2;
  let grain = fbm(vec2<f32>(vWorld.x * 0.35 - vWorld.z * 0.28, vWorld.y * 0.65)) - 0.5;
  let f = vWorld.y * 0.34 + warp * 0.85;
  let layer = floor(f);
  let within = f - layer;
  let m = layer - 4.0 * floor(layer / 4.0);
  let b0 = vec3<f32>(0.72, 0.31, 0.18);
  let b1 = vec3<f32>(0.86, 0.49, 0.27);
  let b2 = vec3<f32>(0.54, 0.23, 0.15);
  let b3 = vec3<f32>(0.93, 0.68, 0.41);
  var albedo = select(select(select(b3, b2, m < 2.5), b1, m < 1.5), b0, m < 0.5);
  let seam = smoothstep(0.0, 0.08, within) * (1.0 - smoothstep(0.92, 1.0, within));
  albedo = albedo * (0.72 + 0.28 * seam) * (1.0 + grain * 0.28);
  let ledge = smoothstep(0.68, 0.88, N.y);
  albedo = mix(albedo, aura.u_sandCap * (0.96 + grain * 0.2), vec3<f32>(ledge));
  let ndl = clamp(dot(N, L), 0.0, 1.0);
  let hemi = 0.36 + 0.28 * (0.5 * N.y + 0.5);
  let rim = a3dPow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0) * 0.18;
  let lit = albedo * (aura.u_skyAmbient * hemi + aura.u_sunColor * (ndl * 0.96)) + aura.u_sunColor * rim;
  let fogT = smoothstep(280.0, max(1450.0, aura.u_fogFar), length(aura.u_cameraPosition - vWorld));
  a3dWriteSsrMaterial(N, vWorld, mix(0.86, 0.72, ledge));
  return vec4<f32>(mix(lit, aura.u_fogColor, vec3<f32>(fogT * fogT * 0.32)), 1.0);
}`);
