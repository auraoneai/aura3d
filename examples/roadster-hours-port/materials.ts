/** `material.custom` specs for the port's surfaces, apart from the scene so a unit test can compile exactly what the app draws. */
import type { material } from "@aura3d/engine";
import type { Look } from "./look";
import { DETAIL_ASSETS, DETAIL_TILES } from "./art/detail";
import { SPRAY_FRAGMENT, SPRAY_VERTEX, SPRAY_WINDOW, sprayAmount, sprayWind } from "./art/spray";
import {
  BEAM_FRAGMENT, BEAM_VERTEX, BLOB_FRAGMENT, CITY_FRAGMENT, PLUME_FRAGMENT, PLUME_VERTEX, RAMP_FRAGMENT, ROAD_FRAGMENT, ROAD_VERTEX, SEAGULL_FRAGMENT, SEAGULL_VERTEX, SKY_FRAGMENT, SKY_VERTEX, SOLID_FRAGMENT, SOLID_VERTEX, STRATA_FRAGMENT, TERRAIN_FRAGMENT, TERRAIN_VERTEX, TOWER_FRAGMENT, TOWN_FRAGMENT, TOWN_VERTEX, WATER_FRAGMENT, WATER_VERTEX
} from "./shaders";
import {
  BEAM_FRAGMENT_WGSL, BEAM_VERTEX_WGSL, BLOB_FRAGMENT_WGSL, CITY_FRAGMENT_WGSL, PLUME_FRAGMENT_WGSL, PLUME_VERTEX_WGSL, RAMP_FRAGMENT_WGSL, ROAD_FRAGMENT_WGSL,
  ROAD_VERTEX_WGSL, SEAGULL_FRAGMENT_WGSL, SEAGULL_VERTEX_WGSL, SKY_FRAGMENT_WGSL, SOLID_FRAGMENT_WGSL, SPRAY_FRAGMENT_WGSL, SPRAY_VERTEX_WGSL, STRATA_FRAGMENT_WGSL, SURFACE_VERTEX_WGSL, TERRAIN_FRAGMENT_WGSL, TOWER_FRAGMENT_WGSL,
  TOWN_FRAGMENT_WGSL, WATER_FRAGMENT_WGSL, WORLD_VERTEX_WGSL
} from "./shaders-wgsl";

export type CustomSpec = Parameters<typeof material.custom>[0];
export type Rgb = readonly [number, number, number];

export interface FogLook { readonly fogColor: Rgb; readonly fogNear: number; readonly fogFar: number }

const c3 = (value: Rgb) => ({ type: "color3" as const, value: [...value] as [number, number, number] });
const f32 = (value: number) => ({ type: "f32" as const, value });
const v2 = (value: readonly [number, number]) => ({ type: "vec2" as const, value: [...value] as [number, number] });
const v3 = (value: readonly [number, number, number]) => ({ type: "vec3" as const, value: [...value] as [number, number, number] });

/** The uniforms every lit program reads (see `ATMOS` in shaders.ts). */
export const atmosphereUniforms = (look: Look) => ({
  sunDir: v3(look.sunDir), sunColor: c3(look.sunColor), zenithColor: c3(look.zenith), horizonColor: c3(look.horizon),
  ambSky: c3(look.ambSky), ambGround: c3(look.ambGround), nightAmt: f32(look.night), fogNear: f32(look.fogNear), fogFar: f32(look.fogFar)
});

/** RH47-10: the detail strength of a look (0 on `?look=original`, which keeps today's procedural-only surfaces). */
export const detailAmount = (look: Look): number => look.row?.surfaces.detail.amount ?? 0;
/** RH47-10: the rock detail set of a look (sandstone on Redline, limestone elsewhere and on the original look). */
export const rockDetailKey = (look: Look): "limestone" | "sandstone" => look.row?.surfaces.detail.rock ?? "limestone";

export const roadSpec = (
  look: Look,
  line: Rgb,
  glow: Rgb,
  centerLine: Rgb = look.night > 0.5 ? [0.9, 0.94, 0.98] : [0.98, 0.7, 0.18]
): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: ROAD_VERTEX, fragment: ROAD_FRAGMENT },
  wgsl: { vertex: ROAD_VERTEX_WGSL, fragment: ROAD_FRAGMENT_WGSL },
  uniforms: {
    asphalt: c3(look.asphalt), lineColor: c3(line), centerLineColor: c3(centerLine), centerCalm: f32(0), glowColor: c3(glow), roadGloss: f32(look.roadGloss),
    carPos: v3([0, -1000, 0]), carDir: { type: "vec2" as const, value: [0, -1] as [number, number] }, beamAmt: f32(look.beam),
    neonPaint: f32(look.row ? 1 : 0.35), neonGain: f32(look.row ? 0.12 : 2.6),
    lampPool: f32(look.row?.surfaces.lampPool ?? 0), roadSheen: f32(look.row?.surfaces.sheen ?? 0),
    tailAmt: f32(look.row ? look.row.surfaces.tail : 0.25), tailSoft: f32(look.row ? 1 : 0),
    roadDetail: { type: "texture2d" as const, value: DETAIL_ASSETS.asphalt }, detailAmt: f32(detailAmount(look)), detailTiles: v2(DETAIL_TILES.road),
    ...atmosphereUniforms(look)
  },
  side: "double"
});


export const waterSpec = (look: Look): CustomSpec => ({
  glsl: { vertex: WATER_VERTEX, fragment: WATER_FRAGMENT },
  wgsl: { vertex: WORLD_VERTEX_WGSL, fragment: WATER_FRAGMENT_WGSL },
  uniforms: { deepWater: c3(look.deepWater), shallowWater: c3(look.shallowWater), whitecaps: f32(look.whitecaps), windVec: v2(look.wind), ...atmosphereUniforms(look) },
  side: "double"
});

const COVE_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const COVE_FRAGMENT_GLSL = /* glsl */ `
in vec2 vUv;
in vec3 vWorld;
out vec4 outColor;
vec2 cvHash22(vec2 q) {
  vec3 p3 = fract(vec3(q.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float cvVoronoiEdge(vec2 q, float wt) {
  vec2 n = floor(q);
  vec2 f = fract(q);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = cvHash22(n + g);
      o = 0.5 + 0.36 * sin(wt * 0.85 + 6.2831853 * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.25, sqrt(d2) - sqrt(d1));
}
float cvJacobianCaustic(vec2 q, float wt, float depthM) {
  vec2 d0 = normalize(vec2(0.84, 0.54));
  vec2 d1 = normalize(vec2(-0.50, 0.86));
  vec2 d2 = normalize(vec2(0.92, -0.39));
  float k0 = 0.85; float k1 = 1.32; float k2 = 1.88;
  float c0 = -0.10 * k0 * k0 * sin(dot(d0, q) * k0 - wt * 1.25 + 0.5);
  float c1 = -0.062 * k1 * k1 * sin(dot(d1, q) * k1 - wt * 1.68 + 1.9);
  float c2 = -0.038 * k2 * k2 * sin(dot(d2, q) * k2 + wt * 2.15 + 3.5);
  float hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x;
  float hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y;
  float hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y;
  float focal = clamp(depthM * 0.30, 0.05, 0.52);
  float jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  return clamp(1.0 / max(abs(jac), 0.20) - 0.88, 0.0, 2.4) * smoothstep(0.12, 0.65, depthM) * exp(-depthM * 0.34);
}
void main() {
  vec2 p = vWorld.xz;
  float foot = max(length(dFdx(p)), length(dFdy(p))) + 1e-4;
  float causticLod = 1.0 - smoothstep(0.30, 2.8, foot);
  float foamLod = 1.0 - smoothstep(0.35, 3.6, foot);
  float wt = u_time * 1.15;

  // Soft elliptical cove shelf mask so the shallow turquoise shelf feathers invisibly into the ocean
  vec2 ell = (vUv - 0.5) * 2.0;
  float r2 = dot(ell, ell);
  float shelfMask = 1.0 - smoothstep(0.38, 0.98, r2);
  float depthM = mix(4.2, 0.45, shelfMask);

  vec2 g = vec2(0.0);
  float lost = 0.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float wl = 24.0 / pow(1.62, fi);
    float ang = 0.42 + fi * 2.399963;
    vec2 dir = vec2(cos(ang), sin(ang));
    float k = 6.2831853 / wl;
    float w = sqrt(9.81 * k) * 0.55;
    float steep = mix(0.045, 0.028, fi / 5.0);
    float vis = smoothstep(foot * 2.6, foot * 9.0, wl);
    float ph = k * dot(dir, p) - w * wt + fi * 1.7;
    g += dir * (steep * cos(ph)) * vis;
    lost += (1.0 - vis) * 0.5 * steep * steep;
  }

  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(sunDir);
  float cosV = clamp(dot(N, V), 0.06, 1.0);
  float cosS = clamp(max(L.y, 0.16), 0.16, 1.0);
  float cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  float cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));

  vec3 sigmaA = vec3(0.44, 0.115, 0.036);
  vec3 T2 = exp(-sigmaA * (depthM / cosTv + depthM / cosTs));
  vec3 Tv = exp(-sigmaA * (depthM / cosTv));

  vec2 bedP = p - N.xz * (depthM * 0.24) - L.xz * (depthM * 0.28);
  float caustic = cvJacobianCaustic(bedP, wt, depthM) * causticLod;
  vec3 bedCol = mix(vec3(0.62, 0.54, 0.38), shallowWater * 1.05, 0.36);
  vec3 bedLit = bedCol * (ambSky * 1.1 + sunColor * (0.42 + caustic * 0.92) * max(L.y, 0.05));
  vec3 colScatter = mix(shallowWater, mix(deepWater, vec3(0.010, 0.064, 0.175), 0.38), smoothstep(0.6, 4.0, depthM));
  vec3 body = bedLit * T2 + colScatter * (ambSky * 1.35 + sunColor * 0.22 * max(L.y, 0.0)) * (vec3(1.0) - Tv);

  float F = 0.02 + 0.98 * pow(max(1.0 - cosV, 0.0), 5.0);
  vec3 H = normalize(L + V);
  float alphaEff = clamp(sqrt(0.0028 + lost * 2.2), 0.05, 0.52);
  float a2 = alphaEff * alphaEff;
  float ndh = max(dot(N, H), 0.0);
  float dd = ndh * ndh * (a2 - 1.0) + 1.0;
  float spec = min((a2 / max(3.14159265 * dd * dd, 1e-4)) * F * 0.45 * max(L.y + 0.12, 0.0), 12.0);

  vec3 skyCol = mix(horizonColor, zenithColor, clamp(reflect(-V, N).y * 0.8 + 0.15, 0.0, 1.0));
  vec3 col = mix(body, skyCol, clamp(F * 0.72, 0.02, 0.68)) + sunColor * spec;

  float voro = mix(0.50, cvVoronoiEdge(p * 0.18 + vec2(wt * 0.18, -wt * 0.14), wt), foamLod);
  float curlWave = smoothstep(0.62, 0.94, sin(r2 * 11.0 - wt * 1.45 + voro * 2.2)) * smoothstep(0.32, 0.88, shelfMask);
  float surfRing = clamp(smoothstep(0.52, 0.95, shelfMask) * smoothstep(0.30, 0.82, voro) * 0.42 + curlWave * 0.48, 0.0, 0.85);
  col = mix(col, vec3(0.96, 0.98, 0.99) * (ambSky * 1.52 + sunColor * 0.34 * max(L.y, 0.0) + 0.05), surfRing);

  float dist = length(vWorld - cameraPosition);
  float fogF = clamp((dist - fogNear) / max(fogFar - fogNear, 1.0), 0.0, 1.0);
  col = mix(col, mix(horizonColor, zenithColor, 0.28), fogF * fogF);
  outColor = vec4(min(col, vec3(48.0)), shelfMask * 0.82);
}`;

const COVE_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct CoveVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vWorld: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> CoveVarying {
  var out: CoveVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  let clip = aura.u_modelViewProjection * vec4<f32>(a_position, 1.0);
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const COVE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
fn cvHash22(q: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(q.x, q.y, q.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}
fn cvVoronoiEdge(q: vec2<f32>, wt: f32) -> f32 {
  let n = floor(q);
  let f = fract(q);
  var d1 = 8.0;
  var d2 = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      var o = cvHash22(n + g);
      o = vec2<f32>(0.5) + 0.36 * sin(vec2<f32>(wt * 0.85) + 6.2831853 * o);
      let r = g + o - f;
      let d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return 1.0 - smoothstep(0.03, 0.25, sqrt(d2) - sqrt(d1));
}
fn cvJacobianCaustic(q: vec2<f32>, wt: f32, depthM: f32) -> f32 {
  let d0 = normalize(vec2<f32>(0.84, 0.54));
  let d1 = normalize(vec2<f32>(-0.50, 0.86));
  let d2 = normalize(vec2<f32>(0.92, -0.39));
  let k0 = 0.85; let k1 = 1.32; let k2 = 1.88;
  let c0 = -0.10 * k0 * k0 * sin(dot(d0, q) * k0 - wt * 1.25 + 0.5);
  let c1 = -0.062 * k1 * k1 * sin(dot(d1, q) * k1 - wt * 1.68 + 1.9);
  let c2 = -0.038 * k2 * k2 * sin(dot(d2, q) * k2 + wt * 2.15 + 3.5);
  let hxx = c0 * d0.x * d0.x + c1 * d1.x * d1.x + c2 * d2.x * d2.x;
  let hyy = c0 * d0.y * d0.y + c1 * d1.y * d1.y + c2 * d2.y * d2.y;
  let hxy = c0 * d0.x * d0.y + c1 * d1.x * d1.y + c2 * d2.x * d2.y;
  let focal = clamp(depthM * 0.30, 0.05, 0.52);
  let jac = (1.0 + focal * hxx) * (1.0 + focal * hyy) - (focal * hxy) * (focal * hxy);
  return clamp(1.0 / max(abs(jac), 0.20) - 0.88, 0.0, 2.4) * smoothstep(0.12, 0.65, depthM) * exp(-depthM * 0.34);
}
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let p = vWorld.xz;
  let foot = max(length(dpdx(p)), length(dpdy(p))) + 1e-4;
  let causticLod = 1.0 - smoothstep(0.30, 2.8, foot);
  let foamLod = 1.0 - smoothstep(0.35, 3.6, foot);
  let wt = aura.u_time * 1.15;

  let ell = (vUv - vec2<f32>(0.5)) * 2.0;
  let r2 = dot(ell, ell);
  let shelfMask = 1.0 - smoothstep(0.38, 0.98, r2);
  let depthM = mix(4.2, 0.45, shelfMask);

  var g = vec2<f32>(0.0);
  var lost = 0.0;
  for (var i: i32 = 0; i < 6; i = i + 1) {
    let fi = f32(i);
    let wl = 24.0 / pow(1.62, fi);
    let ang = 0.42 + fi * 2.399963;
    let dir = vec2<f32>(cos(ang), sin(ang));
    let k = 6.2831853 / wl;
    let w = sqrt(9.81 * k) * 0.55;
    let steep = mix(0.045, 0.028, fi / 5.0);
    let vis = smoothstep(foot * 2.6, foot * 9.0, wl);
    let ph = k * dot(dir, p) - w * wt + fi * 1.7;
    g = g + dir * (steep * cos(ph)) * vis;
    lost = lost + (1.0 - vis) * 0.5 * steep * steep;
  }

  let N = normalize(vec3<f32>(-g.x, 1.0, -g.y));
  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(aura.u_sunDir);
  let cosV = clamp(dot(N, V), 0.06, 1.0);
  let cosS = clamp(max(L.y, 0.16), 0.16, 1.0);
  let cosTv = sqrt(max(1.0 - (1.0 - cosV * cosV) / 1.776889, 0.08));
  let cosTs = sqrt(max(1.0 - (1.0 - cosS * cosS) / 1.776889, 0.08));

  let sigmaA = vec3<f32>(0.44, 0.115, 0.036);
  let T2 = exp(-sigmaA * (depthM / cosTv + depthM / cosTs));
  let Tv = exp(-sigmaA * (depthM / cosTv));

  let bedP = p - N.xz * (depthM * 0.24) - L.xz * (depthM * 0.28);
  let caustic = cvJacobianCaustic(bedP, wt, depthM) * causticLod;
  let bedCol = mix(vec3<f32>(0.62, 0.54, 0.38), aura.u_shallowWater * 1.05, 0.36);
  let bedLit = bedCol * (aura.u_ambSky * 1.1 + aura.u_sunColor * (0.42 + caustic * 0.92) * max(L.y, 0.05));
  let colScatter = mix(aura.u_shallowWater, mix(aura.u_deepWater, vec3<f32>(0.010, 0.064, 0.175), 0.38), smoothstep(0.6, 4.0, depthM));
  let body = bedLit * T2 + colScatter * (aura.u_ambSky * 1.35 + aura.u_sunColor * 0.22 * max(L.y, 0.0)) * (vec3<f32>(1.0) - Tv);

  let F = 0.02 + 0.98 * pow(max(1.0 - cosV, 0.0), 5.0);
  let H = normalize(L + V);
  let alphaEff = clamp(sqrt(0.0028 + lost * 2.2), 0.05, 0.52);
  let a2 = alphaEff * alphaEff;
  let ndh = max(dot(N, H), 0.0);
  let dd = ndh * ndh * (a2 - 1.0) + 1.0;
  let spec = min((a2 / max(3.14159265 * dd * dd, 1e-4)) * F * 0.45 * max(L.y + 0.12, 0.0), 12.0);

  let skyCol = mix(aura.u_horizonColor, aura.u_zenithColor, clamp(reflect(-V, N).y * 0.8 + 0.15, 0.0, 1.0));
  var col = mix(body, skyCol, clamp(F * 0.72, 0.02, 0.68)) + aura.u_sunColor * spec;

  let voro = mix(0.50, cvVoronoiEdge(p * 0.18 + vec2<f32>(wt * 0.18, -wt * 0.14), wt), foamLod);
  let curlWave = smoothstep(0.62, 0.94, sin(r2 * 11.0 - wt * 1.45 + voro * 2.2)) * smoothstep(0.32, 0.88, shelfMask);
  let surfRing = clamp(smoothstep(0.52, 0.95, shelfMask) * smoothstep(0.30, 0.82, voro) * 0.42 + curlWave * 0.48, 0.0, 0.85);
  col = mix(col, vec3<f32>(0.96, 0.98, 0.99) * (aura.u_ambSky * 1.52 + aura.u_sunColor * 0.34 * max(L.y, 0.0) + vec3<f32>(0.05)), surfRing);

  let dist = length(vWorld - aura.u_cameraPosition);
  let fogF = clamp((dist - aura.u_fogNear) / max(aura.u_fogFar - aura.u_fogNear, 1.0), 0.0, 1.0);
  col = mix(col, mix(aura.u_horizonColor, aura.u_zenithColor, 0.28), fogF * fogF);
  return vec4<f32>(min(col, vec3<f32>(48.0)), shelfMask * 0.82);
}`;

/** Sierra shallow turquoise coastal cove shelf (paired GLSL + WGSL, softly feathered into the open sea). */
export const coveWaterSpec = (look: Look): CustomSpec => ({
  glsl: { vertex: COVE_VERTEX_GLSL, fragment: COVE_FRAGMENT_GLSL },
  wgsl: { vertex: COVE_VERTEX_WGSL, fragment: COVE_FRAGMENT_WGSL },
  uniforms: {
    deepWater: c3(look.deepWater),
    shallowWater: c3(look.shallowWater),
    ...atmosphereUniforms(look)
  },
  transparent: true,
  depthWrite: false,
  side: "double"
});

/** GU47 RH47-06: Halo's city carpet below the skyway (same plane and vertex stage as the water). */
export const citySpec = (look: Look, gain = 1): CustomSpec => ({
  glsl: { vertex: WATER_VERTEX, fragment: CITY_FRAGMENT },
  wgsl: { vertex: WORLD_VERTEX_WGSL, fragment: CITY_FRAGMENT_WGSL },
  uniforms: { cityGain: f32(gain), ...atmosphereUniforms(look) },
  side: "double"
});

export const skySpec = (look: Look): CustomSpec => ({
  glsl: { vertex: SKY_VERTEX, fragment: SKY_FRAGMENT },
  wgsl: { vertex: WORLD_VERTEX_WGSL, fragment: SKY_FRAGMENT_WGSL },
  uniforms: {
    cloudAmt: f32(look.cloudAmount), mountainAmt: f32(look.style === "coast" ? 1 : 0),
    cloudHigh: f32(look.cloudHigh), windVec: v2(look.wind), bandColor: c3(look.band), bandAmt: f32(look.bandAmount),
    bandSide: f32(look.style === "skyway" ? 0 : 1), seaSign: f32(look.seaSide),
    ...atmosphereUniforms(look)
  },
  side: "double",
  depthWrite: false
});

/** RH47-06: shoreline foam strength (the route's whitecaps; 0 on Halo's city carpet and on `?look=original`). */
export const surfAmount = (look: Look): number => (look.row && !look.cityCarpet ? look.whitecaps : 0);
/** RH47-06: foam surge speed; reduced motion slows the wash to 30%. */
export const surfSpeedFor = (reducedMotion: boolean): number => (reducedMotion ? 0.3 : 1);

export const terrainSpec = (look: Look): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: TERRAIN_VERTEX, fragment: TERRAIN_FRAGMENT },
  wgsl: { vertex: SURFACE_VERTEX_WGSL, fragment: TERRAIN_FRAGMENT_WGSL },
  uniforms: {
    rockA: c3(look.rockA), rockB: c3(look.rockB), grass: c3(look.grass), sand: c3(look.sand),
    rockDetail: { type: "texture2d" as const, value: DETAIL_ASSETS[rockDetailKey(look)] }, detailAmt: f32(detailAmount(look)), detailTiles: v2(DETAIL_TILES.rock),
    surfAmt: f32(surfAmount(look)), surfSpeed: f32(surfSpeedFor(false)),
    ...atmosphereUniforms(look)
  },
  side: "double"
});

/** Paired GLSL + WGSL sedimentary limestone/sandstone strata rock material for cliffs, sea-stacks, mesas & headlands. */
export const strataSpec = (look: Look, scale = 3.2, seam = 0.55): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: TERRAIN_VERTEX, fragment: STRATA_FRAGMENT },
  wgsl: { vertex: SURFACE_VERTEX_WGSL, fragment: STRATA_FRAGMENT_WGSL },
  uniforms: {
    rockA: c3(look.rockA), rockB: c3(look.rockB), grass: c3(look.grass), sand: c3(look.sand),
    strataScale: f32(scale), strataSeam: f32(seam),
    ...atmosphereUniforms(look)
  },
  side: "double"
});

export const towerSpec = (look: Look): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: SOLID_VERTEX, fragment: TOWER_FRAGMENT },
  wgsl: { vertex: SURFACE_VERTEX_WGSL, fragment: TOWER_FRAGMENT_WGSL },
  uniforms: { towerStyle: f32(look.row ? 1 : 0), ...atmosphereUniforms(look) },
  side: "double"
});

export const beamSpec = (gain: number, color: Rgb = [1, 0.93, 0.78]): CustomSpec => ({
  glsl: { vertex: BEAM_VERTEX, fragment: BEAM_FRAGMENT },
  wgsl: { vertex: BEAM_VERTEX_WGSL, fragment: BEAM_FRAGMENT_WGSL },
  uniforms: { beamColor: c3(color), beamGain: f32(gain) },
  side: "double",
  transparent: true,
  depthWrite: false,
  blending: "additive"
});

/** GU47 RH47-03: the roadster's contact blob (alpha blended, no depth write, drawn on the road under the car). */
export const blobSpec = (strength = 0.55): CustomSpec => ({
  glsl: { vertex: BEAM_VERTEX, fragment: BLOB_FRAGMENT },
  wgsl: { vertex: BEAM_VERTEX_WGSL, fragment: BLOB_FRAGMENT_WGSL },
  uniforms: { blobFade: f32(1), blobStrength: f32(strength) },
  side: "double",
  transparent: true,
  depthWrite: false
});

/** Contact-blob opacity for a ride height `h` (metres above the road): 1 on the ground, 0 from 4 m up (RH47-03). */
export const blobFadeFor = (h: number): number => Math.max(0, Math.min(1, 1 - h / 4)) ** 1.5;

export const rampSpec = (look: Look, glow: Rgb): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: ROAD_VERTEX, fragment: RAMP_FRAGMENT },
  wgsl: { vertex: ROAD_VERTEX_WGSL, fragment: RAMP_FRAGMENT_WGSL },
  uniforms: { glowColor: c3(glow), ...atmosphereUniforms(look) },
  side: "double"
});

export const townSpec = (look: Look): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: TOWN_VERTEX, fragment: TOWN_FRAGMENT },
  wgsl: { vertex: BEAM_VERTEX_WGSL, fragment: TOWN_FRAGMENT_WGSL },
  uniforms: { ...atmosphereUniforms(look) },
  side: "double"
});

export interface PlumeStyle {
  readonly color: Rgb; readonly alpha: number; readonly life: readonly [number, number]; readonly size: readonly [number, number];
  readonly width: number; readonly spread: number; readonly lift: number; readonly trail: number; readonly glow: number; readonly additive: boolean;
}

/** Sparks of a scrape, an impact and the boost. */
export const SPARK_PLUME: PlumeStyle = { color: [1, 0.62, 0.22], alpha: 1, life: [0.25, 0.6], size: [0.14, 0.05], width: 0.5, spread: 1.4, lift: 0.7, trail: 0.7, glow: 1, additive: true };

export const plumeSpec = (style: PlumeStyle): CustomSpec => ({
  glsl: { vertex: PLUME_VERTEX, fragment: PLUME_FRAGMENT },
  wgsl: { vertex: PLUME_VERTEX_WGSL, fragment: PLUME_FRAGMENT_WGSL },
  uniforms: {
    ptPos: v3([0, -1000, 0]), ptBack: v3([0, 0, 1]), ptSpeed: f32(0), ptAmount: f32(0),
    ptLife: { type: "vec2" as const, value: [...style.life] as [number, number] }, ptSize: { type: "vec2" as const, value: [...style.size] as [number, number] },
    ptWidth: f32(style.width), ptSpread: f32(style.spread), ptLift: f32(style.lift), ptTrail: f32(style.trail), ptGlow: f32(style.glow), ptColor: c3(style.color)
  },
  side: "double",
  transparent: true,
  depthWrite: false,
  ...(style.additive ? { blending: "additive" as const } : {})
});

/** `spangle` adds galvanised crystals; `gantryPulse` gives GU47 relay frames a coherent, reduced-motion-aware pulse. */
export const solidSpec = (look: Look, base: Rgb, glow: Rgb, glowAmount: number, rough = 0.55, metal = 0, spangle = 0, gantryPulse = 0): CustomSpec => ({
  receiveShadow: true,
  glsl: { vertex: SOLID_VERTEX, fragment: SOLID_FRAGMENT },
  wgsl: { vertex: SURFACE_VERTEX_WGSL, fragment: SOLID_FRAGMENT_WGSL },
  uniforms: {
    baseColor: c3(base), glowColor: c3(glow), glowAmount: f32(glowAmount), surfaceRough: f32(rough), surfaceMetal: f32(metal), spangle: f32(spangle), gantryPulse: f32(gantryPulse),
    ...atmosphereUniforms(look)
  },
  side: "double"
});

/** GU47 RH47-12: the crosswind spray sheets (signature); null on `?look=original`. */
export const spraySpec = (look: Look, halfWidth: number, reducedMotion = false): CustomSpec | null => {
  const spray = look.row?.spray;
  if (!spray) return null;
  const hex = parseInt(spray.color.slice(1), 16);
  const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const color: Rgb = [lin(((hex >> 16) & 255) / 255), lin(((hex >> 8) & 255) / 255), lin((hex & 255) / 255)];
  return {
    glsl: { vertex: SPRAY_VERTEX, fragment: SPRAY_FRAGMENT },
    wgsl: { vertex: SPRAY_VERTEX_WGSL, fragment: SPRAY_FRAGMENT_WGSL },
    uniforms: {
      spOrigin: v3([0, -1000, 0]), spAlong: v3([0, 0, -1]), spAcross: v3([1, 0, 0]),
      spWindow: v2(SPRAY_WINDOW), spHalfWidth: f32(halfWidth), spSeaSign: f32(look.seaSide),
      spWind: f32(sprayWind(spray, reducedMotion)), spAmount: f32(sprayAmount(spray, { reducedMotion })), spAlpha: f32(spray.alpha),
      spHeight: v2(spray.height), spSize: v2(spray.size), spColor: c3(color)
    },
    side: "double",
    transparent: true,
    depthWrite: false
  };
};

/** 6.4.2 Soaring coastal seagulls (paired GLSL + WGSL instanced wing-flap shader). */
export const seagullSpec = (look: Look, reducedMotion = false): CustomSpec => ({
  glsl: { vertex: SEAGULL_VERTEX, fragment: SEAGULL_FRAGMENT },
  wgsl: { vertex: SEAGULL_VERTEX_WGSL, fragment: SEAGULL_FRAGMENT_WGSL },
  uniforms: { flapSpeed: f32(reducedMotion ? 1.4 : 5.4), ...atmosphereUniforms(look) },
  side: "double"
});

/** One of each distinct program the scene uses. */
export const allProgramSpecs = (look: Look): readonly { readonly name: string; readonly spec: CustomSpec }[] => [
  { name: "road", spec: roadSpec(look, [0.9, 0.9, 0.85], [0.2, 0.8, 0.9]) },
  { name: "water", spec: waterSpec(look) },
  { name: "city", spec: citySpec(look) },
  { name: "sky", spec: skySpec(look) },
  { name: "terrain", spec: terrainSpec(look) },
  { name: "strata", spec: strataSpec(look) },
  { name: "cove-water", spec: coveWaterSpec(look) },
  { name: "seagull", spec: seagullSpec(look) },
  { name: "solid", spec: solidSpec(look, [0.6, 0.6, 0.65], [0.1, 0.8, 0.9], 0) },
  { name: "solid-glow", spec: solidSpec(look, [0.2, 0.8, 0.9], [0.2, 0.9, 1.0], 1.4) },
  { name: "tower", spec: towerSpec(look) },
  { name: "ramp", spec: rampSpec(look, [0.2, 0.8, 0.9]) },
  { name: "town", spec: townSpec(look) },
  { name: "plume-dust", spec: plumeSpec({ color: [0.78, 0.76, 0.72], alpha: 1, life: [0.9, 1.8], size: [0.7, 3.4], width: 1.6, spread: 1.4, lift: 1.1, trail: 0.85, glow: 0, additive: false }) },
  { name: "plume-sparks", spec: plumeSpec({ color: [1, 0.6, 0.2], alpha: 1, life: [0.25, 0.55], size: [0.18, 0.05], width: 0.5, spread: 1.2, lift: 0.6, trail: 0.6, glow: 1, additive: true }) },
  { name: "beam", spec: beamSpec(look.beam * 0.2) },
  { name: "blob", spec: blobSpec() },
  ...(look.row ? [{ name: "spray", spec: spraySpec(look, 11)! }] : []),
  { name: "rail-metal", spec: solidSpec(look, [0.7, 0.72, 0.75], [0, 0, 0], 0, 0.35, 0.9, look.row ? 1 : 0) }
];
