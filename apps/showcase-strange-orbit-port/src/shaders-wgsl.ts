/**
 * WGSL twins of the port's `material.custom` programs (shaders.ts), for `?backend=webgpu`. Each stage follows its GLSL
 * original line for line, per look where the GLSL varies (`gouache` / `original`), so WebGPU computes the same values;
 * WebGL2 keeps drawing the untouched GLSL (default pixels unchanged). Authored uniform `foo` reads as `aura.u_foo`.
 *
 * Mapping notes:
 *   - The GLSL adapter wraps `pow` as `pow(max(abs(x), 1e-30), y)`; the twins call `a3dPow` / `a3dPow3` with that body.
 *   - `a3d_lights` / `a3d_scene` / `a3d_shadow` are the shared WGSL halves in ../shared/wgsl-author-lights.ts.
 *   - `normalMatrix` is `mat3(u_normalMatrix)` (`a3dMat3Mul`); `dFdx` / `dFdy` are `dpdx` / `dpdy`. The track's screen-space
 *     bump is invariant to WebGPU's flipped y derivative (r1, det and dFdy(h) all change sign together).
 *   - Vertex inputs sit at the WebGPU geometry locations: position 0, normal 1, uv 2, then author attributes from the custom
 *     pool in name order (track: paintOriginal 3, pigmentBase 5, pigmentChalk 6, pigmentVein 8; points: fade 3, size 5, tint 6).
 *   - Point sprites: WebGPU has no `gl_PointSize` / `gl_PointCoord`, so the points twin draws one-pixel points
 *     (`@aura3d-point-list`) with the sprite centre's value (the documented WebGPU difference).
 */
import { WGSL_CLIP, wgslStage } from "../../../examples/shared/wgsl-twins";
import { WGSL_A3D_IBL, WGSL_A3D_LIGHTS, WGSL_A3D_SCENE, WGSL_A3D_SHADOW } from "../../../examples/shared/wgsl-author-lights";
import { EARTHRISE_POSITION, GIANT_POSITION, LOOKS } from "./art/look";
import { EARTHRISE_COS, ROAD_GLARE, TRACK_GLAZE, TRACK_MARK_WARP } from "./shaders";

const POW = /* wgsl */ `
fn a3dPow(x: f32, y: f32) -> f32 { return pow(max(abs(x), 1e-30), y); }
`;

/** shaders.ts NOISE. */
const NOISE = /* wgsl */ `
fn hash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(123.34, 456.21));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(45.32)));
  return fract(p.x * p.y);
}
fn hash22(p0: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p0.x, p0.y, p0.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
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
  for (var i = 0; i < 4; i = i + 1) { s = s + a * vnoise(p); p = p * 2.03 + vec2<f32>(17.1); a = a * 0.5; }
  return s;
}
fn regolithVoronoi(p: vec2<f32>) -> vec4<f32> {
  let n = floor(p);
  let f = fract(p);
  var bestD = 8.0;
  var bestId = 0.0;
  var bestOff = vec2<f32>(0.0);
  for (var j = -1; j <= 1; j = j + 1) {
    for (var i = -1; i <= 1; i = i + 1) {
      let g = vec2<f32>(f32(i), f32(j));
      let rnd = hash22(n + g);
      let r = g + vec2<f32>(0.15) + 0.7 * rnd - f;
      let d = dot(r, r);
      if (d < bestD) {
        bestD = d;
        bestId = hash21(n + g + vec2<f32>(19.3, 7.1));
        bestOff = r;
      }
    }
  }
  return vec4<f32>(sqrt(bestD), bestId, bestOff.x, bestOff.y);
}
`;

const HEMI_GAIN = 1.8;

/** shaders.ts `lighting(gouache)`: split tone, direct plus hemisphere/environment diffuse, and the fog `haze`. */
const lighting = (gouache: boolean): string => /* wgsl */ `
${WGSL_A3D_SCENE}
${WGSL_A3D_SHADOW}
${WGSL_A3D_LIGHTS}${gouache ? `
${WGSL_A3D_IBL}` : ""}
const HEMI_GAIN: f32 = ${HEMI_GAIN.toFixed(2)};
fn splitTone(c0: vec3<f32>) -> vec3<f32> {
  var c = c0;${gouache ? `
  let l = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  let w = smoothstep(0.04, 0.55, l);
  c = c * mix(vec3<f32>(0.84, 0.93, 1.22), vec3<f32>(1.10, 1.0, 0.84), vec3<f32>(w));` : ""}
  return c;
}
fn shadeRough(albedo: vec3<f32>, N: vec3<f32>, emissive: vec3<f32>, world: vec3<f32>, rough: f32) -> vec3<f32> {
  let V = normalize(aura.u_cameraPosition - world);
  let direct = a3dDirect(N, V, albedo, rough, world);
  let indirect = ${gouache ? "albedo * a3dEnvDiffuse(N) * HEMI_GAIN" : "albedo * a3dHemiLight(N) * (HEMI_GAIN / 3.14159265)"};
  return splitTone(direct + indirect) + emissive;
}
fn shade(albedo: vec3<f32>, N: vec3<f32>, emissive: vec3<f32>, world: vec3<f32>) -> vec3<f32> {
  return shadeRough(albedo, N, emissive, world, 0.9);
}
fn haze(c: vec3<f32>, world: vec3<f32>) -> vec3<f32> {
  let d = length(world - aura.u_cameraPosition);
  let x = max(aura.u_a3dFogDensity, 0.0) * d;
  var f = 1.0 - exp(-x * x);${gouache ? `
  let below = clamp(-world.y / 28.0, 0.0, 1.0);
  f = max(f, below * 0.12 * (1.0 - exp(-d / 240.0)));
  return mix(c, aura.u_a3dFogColor, vec3<f32>(clamp(f, 0.0, 0.24)));` : `
  return mix(c, aura.u_a3dFogColor, vec3<f32>(clamp(f, 0.0, 0.28)));`}
}
`;

export const TRACK_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct TrackVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) base: vec3<f32>,
  @location(4) vein: vec3<f32>,
  @location(5) chalk: vec3<f32>,
  @location(6) original: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>,
  @location(3) paintOriginal: f32, @location(5) pigmentBase: vec3<f32>, @location(6) pigmentChalk: vec3<f32>, @location(8) pigmentVein: vec3<f32>) -> TrackVarying {
  var out: TrackVarying;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.world = world.xyz;
  out.normal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.uv = a_uv;
  out.base = pigmentBase;
  out.vein = pigmentVein;
  out.chalk = pigmentChalk;
  out.original = paintOriginal;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const REGOLITH_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct RutVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) up: vec3<f32>,
  @location(2) uv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> RutVarying {
  var out: RutVarying;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.up = a_normal;
  out.uv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const REGOLITH_FRAGMENT_WGSL = wgslStage([POW, NOISE, lighting(true)], /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vUp: vec3<f32>, @location(2) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let strength = length(vUp);
  let N = vUp / max(strength, 0.0001);
  let dpx = dpdx(vWorld);
  let dpy = dpdy(vWorld);
  let r1 = cross(dpy, N);
  let r2 = cross(N, dpx);
  let det = dot(dpx, r1);
  var side = sign(det) * (dpdx(vUv.x) * r1 + dpdy(vUv.x) * r2);
  side = side / max(length(side), 0.000001);
  let across = vUv.x + 0.1 * (vnoise(vec2<f32>(vUv.y * 0.07, 3.7)) - 0.5);
  let a = abs(across);
  let wall = smoothstep(0.16, 0.36, a) * (1.0 - smoothstep(0.42, 0.62, a));
  let back = smoothstep(0.6, 0.72, a) * (1.0 - smoothstep(0.8, 1.0, a));
  let trough = 1.0 - smoothstep(0.24, 0.6, a);
  let bent = normalize(N + side * sign(across) * (back * 0.4 - wall * 0.75));
  let L = normalize(aura.u_a3dSunDirection);
  let relief = (dot(bent, L) - dot(N, L)) * smoothstep(-0.05, 0.25, dot(N, L));
  let dark = trough * 0.6 + max(-relief, 0.0) * 0.95 + wall * 0.1;
  let light = max(relief, 0.0) * 0.5 * (1.0 - trough);
  let edge = 1.0 - smoothstep(0.86, 1.0, abs(vUv.x));
  let alpha = min(dark + light, 0.82) * strength * edge * (0.82 + 0.18 * aura.u_rutFresh) * (1.0 - smoothstep(90.0, 190.0, length(aura.u_cameraPosition - vWorld)));
  if (alpha < 0.004) { discard; }
  return vec4<f32>(mix(vec3<f32>(0.012, 0.013, 0.024), vec3<f32>(0.34, 0.3, 0.36), vec3<f32>(light / max(dark + light, 0.001))), alpha);
}`);

/** shaders.ts GIANT_COS (the gas giant's angular radius from the orbit ring). */
const GIANT_COS = Math.cos(Math.atan(LOOKS.gouache.planet.size / 2 / Math.hypot(GIANT_POSITION[0], GIANT_POSITION[2])));

/** shaders.ts `trackFragment(gouache)`. */
export const trackFragmentWgsl = (gouache: boolean): string => wgslStage([POW, NOISE, lighting(gouache)], /* wgsl */ `
const TRACK_MARK_WARP: f32 = ${TRACK_MARK_WARP.toFixed(1)};
const GLAZE: f32 = ${TRACK_GLAZE.toFixed(2)};
const GIANT_COS: f32 = ${GIANT_COS.toFixed(4)};
const EARTHRISE_COS: f32 = ${EARTHRISE_COS.toFixed(4)};
fn paintNoise(p: vec2<f32>) -> f32 { return fbm(p + vec2<f32>(fbm(p * 0.35) * 4.0, 0.0)); }
fn markNoise(p: vec2<f32>) -> f32 { return fbm(p + vec2<f32>(fbm(p * 0.35) * TRACK_MARK_WARP, 0.0)); }
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vNormal: vec3<f32>, @location(2) vUv: vec2<f32>, @location(3) vBase: vec3<f32>,
  @location(4) vVein: vec3<f32>, @location(5) vChalk: vec3<f32>, @location(6) vOriginal: f32) -> @location(0) vec4<f32> {
  let N0 = normalize(vNormal);
  var bw = a3dPow3(abs(N0), vec3<f32>(4.0));
  bw = bw / (bw.x + bw.y + bw.z + 1e-5);
  let wq = vWorld * 0.42;
  let streak = bw.x * markNoise(wq.yz) + bw.y * markNoise(wq.xz) + bw.z * markNoise(wq.xy);
  let grain = vnoise(wq.xz * 6.0 + vec2<f32>(wq.y * 3.1, 0.0));
  let sampled = mix(vec3<f32>(0.50, 0.36, 0.30), vec3<f32>(0.93, 0.74, 0.58), vec3<f32>(streak)) * (0.9 + 0.2 * grain);
  let lum = dot(sampled, vec3<f32>(0.2126, 0.7152, 0.0722));
  let warm = smoothstep(-0.005, 0.12, sampled.r - sampled.g);
  var pigment = mix(vVein, vBase, vec3<f32>(warm));
  pigment = mix(pigment, vChalk, vec3<f32>(smoothstep(0.29, 0.73, lum) * 0.84));
  var original = sampled;
  let warmMask = smoothstep(0.015, 0.18, original.r - original.g);
  original = mix(original, vec3<f32>(0.56, 0.285, 0.245) * (0.65 + lum), vec3<f32>(warmMask * 0.38));
  original = mix(original, vec3<f32>(lum), vec3<f32>(0.09));
  original = original * mix(vec3<f32>(0.94), vec3<f32>(0.88, 0.67, 0.55), vec3<f32>(warmMask));
  var albedo = mix(pigment * (0.24 + 1.38 * a3dPow(max(0.0, lum), 0.65)), original, vec3<f32>(vOriginal));
  var N = normalize(vNormal);
  if (dot(N, aura.u_cameraPosition - vWorld) < 0.0) { N = -N; }
  let vq = vWorld * 0.16;
  let veinNoise = bw.x * paintNoise(vq.yz * 1.6) + bw.y * paintNoise(vq.xz * 1.6) + bw.z * paintNoise(vq.xy * 1.6);
  let vein = smoothstep(0.5, 0.68, veinNoise);
  albedo = mix(albedo, vec3<f32>(0.06, 0.24, 0.34), vec3<f32>(vein * 0.55));
  albedo = albedo * vec3<f32>(0.32, 0.35, 0.44);
  let across = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
  albedo = albedo * mix(0.45, 1.0, across);${gouache ? `
  let line = smoothstep(0.14, 0.34, vUv.y) * smoothstep(0.86, 0.66, vUv.y);
  let tireGroove = 0.86 + 0.14 * sin(vUv.y * 188.0 + fbm(wq.xz * 1.35) * 3.0);
  let worn = line * mix(0.55, 1.0, smoothstep(0.36, 0.62, streak)) * tireGroove;
  albedo = mix(albedo * 1.08, albedo * vec3<f32>(0.72, 0.78, 0.92), vec3<f32>(line * 0.72));` : ""}
${gouache ? `
  let roadN = N;
  let glare = smoothstep(0.2, 0.75, dot(reflect(normalize(vWorld - aura.u_cameraPosition), N), normalize(aura.u_a3dSunDirection)));
  let polish = mix(worn, line * 0.75, glare);` : ""}
  let h = bw.x * fbm(wq.yz * 2.2) + bw.y * fbm(wq.xz * 2.2) + bw.z * fbm(wq.xy * 2.2);
  let dpx = dpdx(vWorld);
  let dpy = dpdy(vWorld);
  let r1 = cross(dpy, N);
  let r2 = cross(N, dpx);
  let det = dot(dpx, r1);
  N = normalize(abs(det) * N - ${gouache ? "0.09" : "0.05"} * sign(det) * (dpdx(h) * r1 + dpdy(h) * r2));
${gouache ? `
  N = normalize(mix(N, roadN, vec3<f32>(glare)));` : ""}
  let guideNear = 1.0 - smoothstep(14.0, 42.0, length(aura.u_cameraPosition - vWorld));
  let guideDash = mix(smoothstep(0.45, 0.55, fract(vWorld.x * 0.04 + vWorld.z * 0.04)), 0.5, guideNear) * (1.0 - 0.7 * guideNear);
  let centerGuide = (1.0 - smoothstep(0.004, 0.016, abs(vUv.y - 0.5))) * guideDash;
  let emissive = albedo * ${gouache ? "0.06" : "0.1"} + ${gouache ? "vec3<f32>(0.14, 0.84, 1.0)" : "vec3<f32>(0.18, 0.72, 0.66)"} * (1.0 - across) * 1.55 + ${gouache ? "vec3<f32>(1.0, 0.66, 0.24) * centerGuide * 1.15" : "vec3<f32>(0.0)"};${gouache ? `
  let trackRough = mix(0.68, 0.36, polish);
  var lit = shadeRough(albedo, N, vec3<f32>(0.0), vWorld, trackRough);
  let Vg = normalize(aura.u_cameraPosition - vWorld);
  let Rg = reflect(-Vg, N);
  let fres = 0.06 + 0.94 * a3dPow(1.0 - max(dot(N, Vg), 0.0), 4.2);
  let toGiant = normalize(vec3<f32>(${GIANT_POSITION.map((v) => v.toFixed(1)).join(", ")}) - vWorld);
  let gd = dot(Rg, toGiant);
  let toEarth = normalize(vec3<f32>(${EARTHRISE_POSITION.map((v) => v.toFixed(1)).join(", ")}) - vWorld);
  let ed = dot(Rg, toEarth);
  var refl = mix(vec3<f32>(0.015, 0.035, 0.075), vec3<f32>(0.08, 0.26, 0.44), vec3<f32>(smoothstep(-0.05, 0.55, Rg.y)));
  let giantBands = 0.85 + 0.15 * sin(Rg.y * 90.0);
  refl = mix(refl, vec3<f32>(0.98, 0.70, 0.46) * giantBands, vec3<f32>(smoothstep(GIANT_COS - 0.008, GIANT_COS + 0.008, gd)));
  refl = mix(refl, vec3<f32>(0.36, 0.76, 1.0) * 1.25, vec3<f32>(smoothstep(EARTHRISE_COS - 0.006, EARTHRISE_COS + 0.006, ed) * 0.92));
  let sunDir = normalize(aura.u_a3dSunDirection);
  let sunVis = a3dSunShadowAuto(vWorld, N);
  refl = refl + normalize(aura.u_a3dSunColor + vec3<f32>(1e-4)) * a3dPow(max(dot(Rg, sunDir), 0.0), 220.0) * 4.2 * sunVis;
  lit = lit + refl * fres * polish * 0.92;
  let cell = regolithVoronoi(vWorld.xz * 24.0 + vec2<f32>(vWorld.y * 11.0, vWorld.x * 3.0));
  let tilt2 = hash22(floor(vWorld.xz * 24.0) + vec2<f32>(cell.y * 37.0)) * 2.0 - vec2<f32>(1.0);
  let nGrain = normalize(N + vec3<f32>(tilt2.x, 0.15, tilt2.y) * 0.44);
  let H = normalize(sunDir + Vg);
  let beadMask = smoothstep(0.84, 0.97, cell.y) * (1.0 - smoothstep(0.08, 0.42, cell.x));
  let sparkle = a3dPow(max(dot(nGrain, H), 0.0), 512.0) * beadMask * (1.0 - line * 0.72) * sunVis;
  lit = lit + mix(vec3<f32>(1.0, 0.93, 0.82), vec3<f32>(0.76, 0.92, 1.0), vec3<f32>(cell.y)) * sparkle * 4.6;
  let shine = dot(lit, vec3<f32>(0.2126, 0.7152, 0.0722));
  lit = lit * select(1.0, (${ROAD_GLARE[0].toFixed(2)} + ${(ROAD_GLARE[1] - ROAD_GLARE[0]).toFixed(2)} * (1.0 - exp((${ROAD_GLARE[0].toFixed(2)} - shine) / ${(ROAD_GLARE[1] - ROAD_GLARE[0]).toFixed(2)}))) / max(shine, 0.0001), shine > ${ROAD_GLARE[0].toFixed(2)});
  lit = lit + emissive;` : `
  let lit = shade(albedo, N, emissive, vWorld);`}
  return vec4<f32>(haze(lit, vWorld), 1.0);
}`);

/** MINERAL_VERTEX, SOLID_VERTEX, and EARTHRISE_VERTEX (object 0, normal 1, world 2). */
export const OBJECT_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct ObjectVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) object: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) world: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> ObjectVarying {
  var out: ObjectVarying;
  out.object = a_position;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.normal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

/** shaders.ts `mineralFragment(gouache)`. */
export const mineralFragmentWgsl = (gouache: boolean): string => wgslStage(gouache ? [POW, NOISE, lighting(gouache)] : [POW, lighting(gouache)], /* wgsl */ `
@fragment fn fs_main(@location(0) vObject: vec3<f32>, @location(1) vNormal: vec3<f32>, @location(2) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let strata = sin(vObject.y * 3.6 + sin(vObject.z * 1.8) * 1.1 + sin(vObject.x * 2.1));
  let fine = sin(vObject.y * 37.0 + sin(vObject.z * 11.0) * 1.6);
  var albedo = aura.u_baseColor * (0.9 + 0.08 * strata + 0.02 * fine);
  if (aura.u_opal > 0.5) { albedo = albedo * mix(vec3<f32>(0.64, 0.88, 1.0), vec3<f32>(1.0, 0.69, 0.86), vec3<f32>(strata * 0.5 + 0.5)); }
  var N = normalize(vNormal);
  if (dot(N, aura.u_cameraPosition - vWorld) < 0.0) { N = -N; }${gouache ? `
  let warp = fbm(vWorld.xz * 0.022 + vec2<f32>(vWorld.y * 0.035, 4.2));
  let bandCoord = vWorld.y * 0.075 + warp * 1.65;
  let layer = floor(bandCoord);
  let within = bandCoord - layer;
  let seam = smoothstep(0.0, 0.08, within) * (1.0 - smoothstep(0.92, 1.0, within));
  let layerTone = fract(sin(layer * 12.9898 + 4.1414) * 43758.5453);
  if (aura.u_opal < 0.5) {
    let p1 = vWorld.xz * 0.0115;
    let p2 = vec2<f32>(vWorld.x * 0.815 - vWorld.z * 0.579, vWorld.x * 0.579 + vWorld.z * 0.815) * 0.038 + vec2<f32>(11.3, 4.7);
    let cr1 = regolithVoronoi(p1);
    let cr2 = regolithVoronoi(p2);
    let d1 = cr1.x;
    let d2 = cr2.x;
    let bowl1 = (1.0 - smoothstep(0.14, 0.46, d1)) * smoothstep(0.32, 0.88, cr1.y);
    let rim1 = exp(-a3dPow((d1 - 0.42) / 0.085, 2.0)) * smoothstep(0.32, 0.88, cr1.y);
    let bowl2 = (1.0 - smoothstep(0.12, 0.42, d2)) * smoothstep(0.28, 0.86, cr2.y);
    let rim2 = exp(-a3dPow((d2 - 0.39) / 0.09, 2.0)) * smoothstep(0.28, 0.86, cr2.y);
    let ang1 = atan2(cr1.w, cr1.z);
    let ejecta = (0.5 + 0.5 * sin(ang1 * 7.0 + cr1.y * 19.0)) * (1.0 - smoothstep(0.36, 0.76, d1)) * smoothstep(0.28, 0.44, d1) * smoothstep(0.55, 0.92, cr1.y);
    let regolithGrit = fbm(vWorld.xz * 0.22 + vec2<f32>(vWorld.y * 0.19, 3.1));
    let mareBasalt = aura.u_baseColor * vec3<f32>(0.46, 0.50, 0.64);
    let highlandDust = aura.u_baseColor * vec3<f32>(1.18, 1.22, 1.32);
    let breccia = aura.u_baseColor * vec3<f32>(1.06, 0.90, 0.84);
    var rockBand = mix(mareBasalt, highlandDust, vec3<f32>(smoothstep(0.20, 0.84, layerTone) * 0.65 + regolithGrit * 0.35));
    rockBand = mix(rockBand, breccia, vec3<f32>(smoothstep(0.58, 0.96, sin(layer * 2.3 + cr1.y * 4.0) * 0.5 + 0.5) * 0.36));
    rockBand = rockBand * mix(0.68, 1.0, seam);
    rockBand = rockBand * (1.0 - (bowl1 * 0.34 + bowl2 * 0.24));
    rockBand = rockBand + highlandDust * (rim1 * 0.46 + rim2 * 0.28 + ejecta * 0.24);
    let flatTalus = smoothstep(0.52, 0.86, abs(N.y));
    albedo = mix(rockBand, mix(highlandDust * 0.82, highlandDust * 1.12, vec3<f32>(clamp(rim1 + ejecta * 0.5, 0.0, 1.0))), vec3<f32>(flatTalus * 0.48));
  }
  let cp1 = vWorld.xz * 0.0115;
  let cp2 = vec2<f32>(vWorld.x * 0.815 - vWorld.z * 0.579, vWorld.x * 0.579 + vWorld.z * 0.815) * 0.038 + vec2<f32>(11.3, 4.7);
  let vcr1 = regolithVoronoi(cp1);
  let vcr2 = regolithVoronoi(cp2);
  let craterRelief = (exp(-a3dPow((vcr1.x - 0.42) / 0.085, 2.0)) - (1.0 - smoothstep(0.14, 0.46, vcr1.x)) * 0.8) * 0.65
    + (exp(-a3dPow((vcr2.x - 0.39) / 0.09, 2.0)) - (1.0 - smoothstep(0.12, 0.42, vcr2.x)) * 0.7) * 0.35;
  let cliffRelief = strata * 0.28 + warp * 0.42 + select(craterRelief * 0.95, 0.0, aura.u_opal > 0.5);
  let dpx = dpdx(vWorld);
  let dpy = dpdy(vWorld);
  let r1 = cross(dpy, N);
  let r2 = cross(N, dpx);
  let det = dot(dpx, r1);
  let bumpAmp = select(0.16, 0.05, aura.u_opal > 0.5);
  N = normalize(abs(det) * N - bumpAmp * sign(det) * (dpdx(cliffRelief) * r1 + dpdy(cliffRelief) * r2));` : ""}
  let glow = select(0.025, 0.17, aura.u_opal > 0.5);
  let rough = ${gouache ? "select(0.84, 0.34, aura.u_opal > 0.5)" : "0.9"};
  return vec4<f32>(haze(shadeRough(albedo, N, albedo * glow, vWorld, rough), vWorld), 1.0);
}`);

/** shaders.ts `solidFragment(gouache)`. */
export const solidFragmentWgsl = (gouache: boolean): string => wgslStage([POW, NOISE, lighting(gouache)], /* wgsl */ `
@fragment fn fs_main(@location(0) vObject: vec3<f32>, @location(1) vNormal: vec3<f32>, @location(2) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  var albedo = aura.u_baseColor;
  if (aura.u_banding > 0.0) {
    let pdir = normalize(vObject + vec3<f32>(1e-5));
    let lat = pdir.y;
    let lon = atan2(pdir.z, pdir.x);
    let jetShear = fbm(vec2<f32>(lat * 6.5, lon * 1.4 + sin(lat * 11.0) * 0.45));
    let bandWave = sin((lat * 15.0 + jetShear * 2.6) * max(0.35, min(aura.u_banding * 0.25, 1.4))) * 0.5 + 0.5;
    let fineCloud = fbm(vec2<f32>(lat * 18.0 + jetShear * 3.0, lon * 3.2 + jetShear * 2.0));
    let stormD = length(vec2<f32>((lat + 0.22) * 3.4, sin(lon - 0.8) * 1.7));
    let storm = 1.0 - smoothstep(0.08, 0.46, stormD);
    let creamBelt = mix(aura.u_baseColor, vec3<f32>(1.0, 0.92, 0.80), vec3<f32>(0.42));
    let rustBelt = mix(aura.u_glowColor, vec3<f32>(0.76, 0.28, 0.14), vec3<f32>(0.35));
    let slateZone = mix(aura.u_baseColor * vec3<f32>(0.62, 0.76, 0.92), aura.u_glowColor * 0.7, vec3<f32>(0.35));
    albedo = mix(rustBelt, creamBelt, vec3<f32>(smoothstep(0.18, 0.84, bandWave * 0.72 + fineCloud * 0.28)));
    albedo = mix(albedo, slateZone, vec3<f32>(smoothstep(0.55, 0.92, abs(lat)) * 0.52));
    albedo = mix(albedo, vec3<f32>(0.98, 0.48, 0.24), vec3<f32>(storm * (0.6 + 0.4 * fineCloud)));
  }
  var N = normalize(vNormal);
  if (dot(N, aura.u_cameraPosition - vWorld) < 0.0) { N = -N; }
  let unbanded = select(1.0, 0.0, aura.u_banding > 0.0);
  let emissive = aura.u_glowColor * aura.u_glow * unbanded;
  let V = normalize(aura.u_cameraPosition - vWorld);
  let keyDir = normalize(aura.u_a3dSunDirection);
  let fres = a3dPow(1.0 - max(dot(N, V), 0.0), 3.0);
  let spec = a3dPow(max(dot(N, normalize(keyDir + V)), 0.0), 36.0);
  let gKey = a3dSunShadowAuto(vWorld, N);
  var lit = shade(albedo, N, emissive, vWorld);
  lit = lit + vec3<f32>(0.42, 0.58, 0.95) * fres * 0.34 * unbanded;
  lit = lit + normalize(aura.u_a3dSunColor + vec3<f32>(1e-4)) * 1.6 * spec * 0.28 * gKey * unbanded;${gouache ? `
  if (aura.u_banding > 0.0) {
    let pSun = dot(N, keyDir);
    let terminator = exp(-a3dPow((pSun + 0.06) * 4.0, 2.0));
    let limb = a3dPow(1.0 - max(dot(N, V), 0.0), 2.5);
    let rayleighRim = mix(vec3<f32>(0.32, 0.66, 1.0), vec3<f32>(1.0, 0.58, 0.28), vec3<f32>(terminator)) * limb * (0.35 + 1.15 * smoothstep(-0.35, 0.55, pSun));
    lit = max(lit, albedo * vec3<f32>(0.68, 0.46, 0.38)) + rayleighRim * 0.85;
  }` : ""}
  return vec4<f32>(mix(lit, haze(lit, vWorld), vec3<f32>(select(1.0, 0.35, aura.u_banding > 0.0))), 1.0);
}`);

/** VEIL_VERTEX and RIDER_SHADOW_VERTEX (uv only). */
export const UV_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct UvVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> UvVarying {
  var out: UvVarying;
  out.uv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const VEIL_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let at = vec2<f32>((vUv.x - 0.5) * 23.0, vUv.y * 13.0);
  let corner = abs(at - vec2<f32>(0.0, 4.2)) - vec2<f32>(8.0, 5.8);
  let outside = length(max(corner, vec2<f32>(0.0))) + min(max(corner.x, corner.y), 0.0) - 2.2;
  let core = 1.0 - smoothstep(0.0, 0.22, abs(outside + 0.25));
  let glow = select(0.0, 0.42 / (1.0 + outside * outside * 2.6), outside < 0.0);
  let climb = fract(at.y * 0.21 - aura.u_veilTime * 0.16);
  let sheet = smoothstep(0.0, 0.08, climb) * (1.0 - smoothstep(0.08, 0.55, climb));
  let body = select(0.0, sheet * (0.035 + 0.13 * smoothstep(3.0, 9.5, abs(at.x))), outside < 0.0);
  let ground = smoothstep(0.0, 0.8, at.y);
  let warm = smoothstep(3.0, 12.0, at.y + sin(aura.u_veilTime * 0.7) * 1.5);
  let tint = mix(vec3<f32>(0.28, 1.7, 2.1), vec3<f32>(2.2, 1.45, 0.55), vec3<f32>(warm * 0.75));
  let alpha = (core * 0.7 + glow + body) * ground;
  return vec4<f32>(tint, alpha * (1.0 + aura.u_veilPulse * 2.0) * aura.u_veilFade);
}`);

export const RIDER_SHADOW_FRAGMENT_WGSL = wgslStage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let x = vUv.x;
  let y = vUv.y * 2.0 - 1.0;
  let blob = exp(-a3dPow((x - 0.3) / 0.16, 2.0) - a3dPow(y / 0.62, 2.0));
  let width = mix(0.5, 0.22, smoothstep(0.3, 1.0, x));
  let streak = smoothstep(0.12, 0.3, x) * (1.0 - smoothstep(0.65, 1.0, x)) * exp(-a3dPow(y / width, 2.0));
  let a = max(blob, streak * 0.75) * aura.u_shadowStrength;
  return vec4<f32>(0.07, 0.04, 0.10, a);
}`);

/** POINTS_VERTEX: one-pixel WebGPU points (no gl_PointSize); `size` is declared at its location but has no WebGPU effect. */
export const POINTS_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
// @aura3d-point-list: one-pixel WebGPU points (no gl_PointSize)
struct PointVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) tint: vec3<f32>,
  @location(1) fade: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(3) fade: f32, @location(5) size: f32, @location(6) tint: vec3<f32>) -> PointVarying {
  var out: PointVarying;
  out.tint = tint;
  out.fade = fade;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

/** POINTS_FRAGMENT at the sprite centre (gl_PointCoord = 0.5: d = 0, soft = 1). */
export const POINTS_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vTint: vec3<f32>, @location(1) vFade: f32) -> @location(0) vec4<f32> {
  return vec4<f32>(vTint * select(1.0, 1.4, aura.u_additive > 0.5), vFade);
}`);

/** NEBULA_VERTEX. */
export const NEBULA_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct NebulaVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) dir: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> NebulaVarying {
  var out: NebulaVarying;
  out.dir = normalize(a_position);
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

/** shaders.ts `nebulaFragment(gouache)`. */
export const nebulaFragmentWgsl = (gouache: boolean): string => wgslStage([POW], /* wgsl */ `
fn h31(p0: vec3<f32>) -> f32 {
  var p = fract(p0 * 0.3183099 + vec3<f32>(0.1));
  p = p * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
fn n3(x: vec3<f32>) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * (vec3<f32>(3.0) - 2.0 * f);
  return mix(
    mix(mix(h31(i), h31(i + vec3<f32>(1.0, 0.0, 0.0)), f.x), mix(h31(i + vec3<f32>(0.0, 1.0, 0.0)), h31(i + vec3<f32>(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(h31(i + vec3<f32>(0.0, 0.0, 1.0)), h31(i + vec3<f32>(1.0, 0.0, 1.0)), f.x), mix(h31(i + vec3<f32>(0.0, 1.0, 1.0)), h31(i + vec3<f32>(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
fn fbm3(p0: vec3<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var p = p0;
  for (var i = 0; i < 5; i = i + 1) { s = s + a * n3(p); p = p * 2.02 + vec3<f32>(7.1, 3.7, 1.3); a = a * 0.5; }
  return s;
}
@fragment fn fs_main(@location(0) vDir: vec3<f32>) -> @location(0) vec4<f32> {
  let d = normalize(vDir);
  var col = ${gouache ? "mix(vec3<f32>(0.001, 0.002, 0.007), vec3<f32>(0.004, 0.009, 0.024), vec3<f32>(d.y * 0.5 + 0.5))" : "mix(vec3<f32>(0.012, 0.016, 0.045), vec3<f32>(0.035, 0.028, 0.085), vec3<f32>(d.y * 0.5 + 0.5))"};
  let band = exp(-a3dPow(dot(d, normalize(vec3<f32>(0.28, 0.92, -0.26))) * 3.1, 2.0));
  let coreBulge = exp(-a3dPow(length(d - normalize(vec3<f32>(0.58, 0.20, 0.78))) * 2.2, 2.0));
  let c1 = fbm3(d * 2.4 + vec3<f32>(1.7, 0.3, 4.1));
  let c2 = fbm3(d * 5.2 + vec3<f32>(c1 * 1.65) + vec3<f32>(9.2, 2.2, 0.7));
  let c3 = fbm3(d * 9.6 + vec3<f32>(c2 * 1.2, 3.1, 5.4));
  let cloud = a3dPow(clamp(c1 * 1.28, 0.0, 1.0), 2.1);
  let purple = ${gouache ? "vec3<f32>(0.14, 0.16, 0.54)" : "vec3<f32>(0.30, 0.11, 0.46)"};
  let teal = ${gouache ? "vec3<f32>(0.05, 0.48, 0.68)" : "vec3<f32>(0.04, 0.34, 0.42)"};
  let rose = ${gouache ? "vec3<f32>(0.78, 0.22, 0.46)" : "vec3<f32>(0.55, 0.18, 0.36)"};
  let amber = ${gouache ? "vec3<f32>(0.92, 0.48, 0.18)" : "vec3<f32>(0.66, 0.30, 0.11)"};
  var neb = mix(purple, teal, vec3<f32>(smoothstep(0.28, 0.74, c2)));
  neb = mix(neb, rose, vec3<f32>(smoothstep(0.54, 0.86, c3) * 0.48));
  neb = mix(neb, amber, vec3<f32>(smoothstep(0.58, 0.90, fbm3(d * 1.7 + vec3<f32>(3.3, 8.8, 1.1))) * 0.56));
  col = col + neb * cloud * (${gouache ? "0.07 + 0.92 * band" : "0.10 + 0.55 * band"});
  col = col + ${gouache ? "vec3<f32>(0.36, 0.42, 0.58)" : "vec3<f32>(0.20, 0.17, 0.30)"} * band * a3dPow(c2, 1.6) * ${gouache ? "0.46" : "0.5"};
  col = col + ${gouache ? "vec3<f32>(1.0, 0.82, 0.58) * coreBulge * band * (0.38 + 0.42 * c2)" : "vec3<f32>(0.0)"};
  let starDust = a3dPow(clamp(fbm3(d * 34.0 + vec3<f32>(2.1, 6.7, 1.3)), 0.0, 1.0), 4.2);
  col = col + ${gouache ? "vec3<f32>(0.78, 0.88, 1.0) * starDust * band * 1.15" : "vec3<f32>(0.0)"};
  let lane = smoothstep(0.50, 0.72, fbm3(d * 3.6 + vec3<f32>(5.5, 1.2, 7.7)));
  col = col * (1.0 - 0.62 * lane * band);
  let a = aura.u_nebulaShift * 6.2831853;
  let k = vec3<f32>(0.57735);
  col = col * cos(a) + cross(k, col) * sin(a) + k * dot(k, col) * (1.0 - cos(a));${gouache ? `
  let lensDir = normalize(vec3<f32>(0.26, 0.36, 0.896));
  let lensRight = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), lensDir));
  let lensUp = cross(lensDir, lensRight);
  let lp = vec2<f32>(dot(d, lensRight), dot(d, lensUp));
  let lAhead = smoothstep(0.65, 0.92, dot(d, lensDir));
  let lRot = vec2<f32>(lp.x * 0.951 - lp.y * 0.309, lp.x * 0.309 + lp.y * 0.951);
  let lr = length(lRot);
  let shadowMask = smoothstep(0.0155, 0.0195, lr);
  col = mix(col, col * shadowMask, vec3<f32>(lAhead));
  let photonRing = exp(-a3dPow((lr - 0.0205) / 0.0022, 2.0));
  let einsteinHalo = exp(-a3dPow((lr - 0.025) / 0.0085, 2.0)) * 0.45;
  let discY = lRot.y * 5.2;
  let discR = length(vec2<f32>(lRot.x, discY));
  let discBand = exp(-a3dPow((discR - 0.036) / 0.013, 2.0)) * smoothstep(0.017, 0.023, lr);
  let doppler = mix(0.62, 1.55, smoothstep(-0.045, 0.045, -lRot.x));
  let lensedArch = exp(-a3dPow((lr - 0.0245) / 0.0042, 2.0)) * smoothstep(0.004, 0.018, abs(lRot.y));
  let discCol = mix(vec3<f32>(1.0, 0.42, 0.14), vec3<f32>(0.95, 0.94, 1.0), vec3<f32>(smoothstep(0.55, 1.45, doppler)));
  let ringCol = vec3<f32>(1.0, 0.86, 0.64) * photonRing * 2.1 + vec3<f32>(0.45, 0.72, 1.0) * einsteinHalo;
  col = col + (ringCol + discCol * (discBand * doppler * 1.35 + lensedArch * 0.95)) * lAhead;` : ""}
  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}`);

/** ATMOS_VERTEX. */
export const ATMOS_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct AtmosVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) n: vec3<f32>,
  @location(1) world: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> AtmosVarying {
  var out: AtmosVarying;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.n = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const ATMOS_FRAGMENT_WGSL = wgslStage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vN: vec3<f32>, @location(1) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vN);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let sunDir = normalize(aura.u_a3dSunDirection);
  let ndotv = max(dot(N, V), 0.0);
  let ndotl = dot(N, sunDir);
  let limb = a3dPow(1.0 - ndotv, 2.35);
  let outerHalo = a3dPow(1.0 - ndotv, 4.6);
  let dayMask = smoothstep(-0.32, 0.45, ndotl);
  let terminator = exp(-a3dPow((ndotl + 0.04) * 3.6, 2.0));
  let mie = a3dPow(max(dot(-V, sunDir), 0.0), 7.0) * limb;
  let rayleigh = mix(aura.u_atmoColor, vec3<f32>(0.38, 0.74, 1.0), vec3<f32>(0.35));
  let sunset = vec3<f32>(1.0, 0.54, 0.24);
  let col = mix(rayleigh, sunset, vec3<f32>(terminator * 0.58)) * limb * (0.35 + 1.45 * dayMask)
    + vec3<f32>(1.0, 0.88, 0.72) * (mie * 0.75 + outerHalo * dayMask * 0.55);
  return vec4<f32>(col, clamp(limb * (0.45 + 0.55 * dayMask), 0.0, 0.95));
}`);

/** shaders.ts `EARTHRISE_FRAGMENT` WGSL twin (shares `OBJECT_VERTEX_WGSL`). */
export const EARTHRISE_FRAGMENT_WGSL = wgslStage([POW], /* wgsl */ `
fn eh31(p0: vec3<f32>) -> f32 {
  var p = fract(p0 * 0.3183099 + vec3<f32>(0.1));
  p = p * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
fn en3(x: vec3<f32>) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * (vec3<f32>(3.0) - 2.0 * f);
  return mix(
    mix(mix(eh31(i), eh31(i + vec3<f32>(1.0, 0.0, 0.0)), f.x), mix(eh31(i + vec3<f32>(0.0, 1.0, 0.0)), eh31(i + vec3<f32>(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(eh31(i + vec3<f32>(0.0, 0.0, 1.0)), eh31(i + vec3<f32>(1.0, 0.0, 1.0)), f.x), mix(eh31(i + vec3<f32>(0.0, 1.0, 1.0)), eh31(i + vec3<f32>(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
fn efbm3(p0: vec3<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var p = p0;
  for (var i = 0; i < 5; i = i + 1) { s = s + a * en3(p); p = p * 2.04 + vec3<f32>(4.3, 1.9, 6.7); a = a * 0.5; }
  return s;
}
@fragment fn fs_main(@location(0) vObject: vec3<f32>, @location(1) vNormal: vec3<f32>, @location(2) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let dir = normalize(vObject);
  let sunDir = normalize(aura.u_a3dSunDirection);
  let ndotl = dot(N, sunDir);
  let crescent = smoothstep(-0.08, 0.24, ndotl);
  let continent = efbm3(dir * 2.6 + vec3<f32>(1.2, 3.4, 0.7));
  let landMask = smoothstep(0.49, 0.56, continent);
  let arid = smoothstep(0.46, 0.72, efbm3(dir * 5.2 + vec3<f32>(8.1, 0.5, 2.9)));
  let ocean = mix(vec3<f32>(0.03, 0.14, 0.36), vec3<f32>(0.08, 0.34, 0.62), vec3<f32>(smoothstep(-0.1, 0.65, ndotl)));
  let land = mix(vec3<f32>(0.11, 0.34, 0.19), vec3<f32>(0.58, 0.46, 0.28), vec3<f32>(arid));
  let polar = smoothstep(0.74, 0.92, abs(dir.y) + (continent - 0.5) * 0.18);
  var surface = mix(ocean, land, vec3<f32>(landMask));
  surface = mix(surface, vec3<f32>(0.92, 0.95, 0.99), vec3<f32>(polar));
  let swirl = efbm3(dir * 3.8 + vec3<f32>(continent * 1.3, 2.1, -1.4));
  let clouds = smoothstep(0.47, 0.72, efbm3(dir * 6.4 + vec3<f32>(swirl * 1.8, -0.6, 3.1)));
  surface = mix(surface, vec3<f32>(0.96, 0.98, 1.0), vec3<f32>(clouds * 0.78));
  let H = normalize(sunDir + V);
  let seaGlint = a3dPow(max(dot(N, H), 0.0), 42.0) * (1.0 - landMask) * (1.0 - clouds * 0.8) * crescent;
  let limb = a3dPow(1.0 - max(dot(N, V), 0.0), 3.0);
  let day = surface * (0.18 + 1.35 * max(ndotl, 0.0)) + vec3<f32>(1.0, 0.95, 0.86) * seaGlint * 0.55;
  let night = surface * vec3<f32>(0.03, 0.05, 0.09) + vec3<f32>(0.02, 0.05, 0.11) * limb;
  let col = mix(night, day, vec3<f32>(crescent)) + vec3<f32>(0.26, 0.62, 1.0) * limb * (0.22 + 0.95 * smoothstep(-0.22, 0.45, ndotl));
  return vec4<f32>(col * aura.u_earthGain, 1.0);
}`);

/** 6.4.2 PLANET_RING WGSL twin. */
export const PLANET_RING_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct RingVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) object: vec3<f32>,
  @location(1) world: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> RingVarying {
  var out: RingVarying;
  out.object = a_position;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const PLANET_RING_FRAGMENT_WGSL = wgslStage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vObject: vec3<f32>, @location(1) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let r = length(vObject.xy);
  let u = clamp((r - aura.u_ringMetrics.y) / max(aura.u_ringMetrics.z - aura.u_ringMetrics.y, 1.0), 0.0, 1.0);
  let edgeFade = smoothstep(0.0, 0.07, u) * (1.0 - smoothstep(0.92, 1.0, u));
  let bandA = mix(0.5 + 0.5 * sin(u * 88.0 + sin(u * 23.0) * 1.4), 0.5, aura.u_ringCalm);
  let bandB = mix(0.5 + 0.5 * sin(u * 210.0 + 1.7), 0.5, aura.u_ringCalm);
  let gap = 1.0 - 0.85 * aura.u_ringCalm;
  let cassini = 1.0 - 0.88 * gap * exp(-a3dPow((u - 0.65) / 0.042, 2.0));
  let encke = 1.0 - 0.68 * gap * exp(-a3dPow((u - 0.86) / 0.014, 2.0));
  let cRing = mix(0.38, 1.0, smoothstep(0.06, 0.24, u));
  let density = (0.55 + 0.30 * bandA + 0.15 * bandB) * cassini * encke * cRing * edgeFade;
  let sunDir = normalize(aura.u_a3dSunDirection);
  let rel = vWorld - aura.u_ringPlanetCenter;
  let proj = dot(rel, sunDir);
  let perpSq = dot(rel, rel) - proj * proj;
  let pRad = aura.u_ringMetrics.x;
  let inShadow = select(0.0, 1.0 - smoothstep(pRad * pRad * 0.90, pRad * pRad * 1.08, perpSq), proj < 0.0);
  let litMask = 1.0 - inShadow * 0.78;
  let V = normalize(aura.u_cameraPosition - vWorld);
  let mie = a3dPow(max(dot(-V, sunDir), 0.0), 5.0);
  let innerTone = vec3<f32>(0.76, 0.62, 0.52);
  let mainTone = vec3<f32>(0.98, 0.86, 0.70);
  let iceRim = vec3<f32>(0.84, 0.92, 1.0);
  var col = mix(innerTone, mainTone, vec3<f32>(smoothstep(0.12, 0.55, u)));
  col = mix(col, iceRim, vec3<f32>(smoothstep(0.72, 0.98, u) * 0.48));
  col = col * (0.62 + 0.46 * bandA) * (0.28 + 0.98 * litMask);
  col = col + vec3<f32>(1.0, 0.90, 0.76) * mie * litMask * 0.48;
  return vec4<f32>(col, clamp(density * 0.88, 0.0, 0.92));
}`);

/** 6.4.2 BOOST_WARP WGSL twin. */
export const BOOST_WARP_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct WarpVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) seed: f32,
  @location(2) fade: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> WarpVarying {
  var out: WarpVarying;
  let seed = a_normal.x;
  let speed = 1.4 + a_normal.y * 1.8;
  let cycle = fract(seed + aura.u_warpTime * speed);
  var p = a_position;
  let streakLen = mix(3.2, 11.5, clamp(aura.u_warpStrength, 0.0, 1.0));
  p.z = mix(18.0, -4.5, cycle) + (a_uv.x - 0.5) * streakLen;
  out.uv = a_uv;
  out.seed = seed;
  out.fade = smoothstep(0.0, 0.16, cycle) * (1.0 - smoothstep(0.76, 1.0, cycle));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(p, 1.0));
  return out;
}`);

export const BOOST_WARP_FRAGMENT_WGSL = wgslStage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vSeed: f32, @location(2) vFade: f32) -> @location(0) vec4<f32> {
  let along = smoothstep(0.0, 0.35, vUv.x) * (1.0 - smoothstep(0.70, 1.0, vUv.x));
  let across = 1.0 - smoothstep(0.0, 0.5, abs(vUv.y - 0.5));
  let core = a3dPow(max(across, 0.0), 2.2) * along * vFade * clamp(aura.u_warpStrength, 0.0, 1.0);
  if (core < 0.01) { discard; }
  var col = mix(vec3<f32>(0.32, 0.86, 1.0), vec3<f32>(1.0, 0.86, 0.58), vec3<f32>(step(0.68, vSeed)));
  col = mix(col, vec3<f32>(1.0), vec3<f32>(across * 0.55));
  // Up to 11 lines a second cross each part of the screen, so they stay faint streaks instead of white bars (WCAG 2.3.1).
  return vec4<f32>(col, core * 0.2);
}`);

/** 6.4.2 LUNAR_DUST WGSL twin. */
export const LUNAR_DUST_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct DustVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) twinkle: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> DustVarying {
  var out: DustVarying;
  let span = vec3<f32>(32.0, 11.0, 32.0);
  let seed = a_normal.z;
  let drift = vec3<f32>(
    sin(aura.u_dustTime * (0.45 + seed * 0.35) + seed * 17.3) * 1.4,
    fract(a_position.y / span.y + aura.u_dustTime * (0.04 + seed * 0.045) + seed) * span.y - span.y * 0.35,
    cos(aura.u_dustTime * (0.40 + seed * 0.30) + seed * 29.1) * 1.4
  );
  let raw = a_position + vec3<f32>(drift.x, 0.0, drift.z);
  let shifted = raw - aura.u_dustCenter + span * 0.5;
  let wrapped = shifted - span * floor(shifted / span) - span * 0.5;
  let center = aura.u_dustCenter + vec3<f32>(wrapped.x, drift.y, wrapped.z);
  let toCam = normalize(aura.u_cameraPosition - center);
  let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), toCam));
  let up = cross(toCam, right);
  let size = mix(0.045, 0.115, seed) * (1.0 + clamp(aura.u_dustSpeed / 55.0, 0.0, 0.55));
  let worldPos = center + right * (a_normal.x * size) + up * (a_normal.y * size);
  out.uv = a_uv;
  out.twinkle = (0.55 + 0.45 * sin(aura.u_dustTime * (2.6 + seed * 3.8) + seed * 41.0)) * smoothstep(6.0, 15.0, length(aura.u_cameraPosition - center));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(worldPos, 1.0));
  return out;
}`);

export const LUNAR_DUST_FRAGMENT_WGSL = wgslStage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vTwinkle: f32) -> @location(0) vec4<f32> {
  let c = vUv * 2.0 - vec2<f32>(1.0);
  let r2 = dot(c, c);
  if (r2 > 1.0) { discard; }
  let soft = a3dPow(max(1.0 - r2, 0.0), 1.9);
  let col = mix(vec3<f32>(0.84, 0.90, 1.0), vec3<f32>(1.0, 0.92, 0.78), vec3<f32>(vTwinkle));
  return vec4<f32>(col * 1.35, soft * vTwinkle * 0.68);
}`);
