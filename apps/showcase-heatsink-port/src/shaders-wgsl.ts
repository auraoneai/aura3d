/**
 * WGSL twins of the port's `material.custom` programs (shaders.ts), for the WebGPU backend. Each body follows its GLSL
 * original line for line: the adapter's safe `pow` is `a3dPow`, `a3d_fog`'s height fog is `a3dFogHeight`, and
 * `receiveShadow`'s `a3d_shadow` lookup is `a3dSunShadow` over the same forward-pass shadow bindings (the WebGPU shadow
 * map is sampled with its v axis flipped, as the shader-graph twin does). WebGL2 keeps drawing the GLSL, so the default
 * pixels are unchanged.
 *
 * Vertex inputs sit at the locations the geometry streams carry on WebGPU: position 0, normal 1, uv 2, then the author
 * attributes in name order from the custom pool (3, 5, 6, ...): roadColor 3 / roadUv 5, beaconColor 3, wakeAlpha 3 /
 * wakeColor 5. The point sprites (gl_PointSize) have no WebGPU form; `point-quads.ts` draws them as quads instead.
 */
import { BEACON_NEAR, OVERPASS_CALM, ROCK_CALM, ROCK_LAYERS, VEIL_CLEAR, f1 } from "./shaders";

const HEADER = /* wgsl */ `/* @aura3d-bindings */`;

const CLIP = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
fn a3dNormalToWorld(n: vec3<f32>) -> vec3<f32> {
  return (aura.u_normalMatrix * vec4<f32>(n, 0.0)).xyz;
}`;

const POW = /* wgsl */ `
fn a3dPow(x: f32, y: f32) -> f32 { return pow(max(abs(x), 1e-30), y); }`;

/** shaders.ts COMMON: noise, the height fog, the glow pools and the twilight `lit()` (gSun / gWorld are private globals). */
const COMMON = /* wgsl */ `${POW}
fn a3dFogHeight(color: vec3<f32>, fogColor: vec3<f32>, dist: f32, worldY: f32, density: f32, heightDensity: f32, heightBase: f32, heightFalloff: f32, maxFog: f32) -> vec3<f32> {
  let d = max(dist, 0.0);
  let height = max(0.0, worldY - heightBase);
  let amount = 1.0 - exp(-(density * d + heightDensity * d * exp(-heightFalloff * height)));
  return mix(color, fogColor, clamp(amount, 0.0, clamp(maxFog, 0.0, 1.0)));
}
fn hash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(123.34, 456.21));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(45.32)));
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
  for (var i = 0; i < 4; i = i + 1) { s = s + a * vnoise(p); p = p * 2.03 + vec2<f32>(17.1); a = a * 0.5; }
  return s;
}
fn hash31(p0: vec3<f32>) -> f32 {
  var p = fract(p0 * vec3<f32>(127.1, 311.7, 74.7));
  p = p + vec3<f32>(dot(p, p.yzx + vec3<f32>(33.33)));
  return fract((p.x + p.y) * p.z);
}
fn vnoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let n000 = hash31(i);
  let n100 = hash31(i + vec3<f32>(1.0, 0.0, 0.0));
  let n010 = hash31(i + vec3<f32>(0.0, 1.0, 0.0));
  let n110 = hash31(i + vec3<f32>(1.0, 1.0, 0.0));
  let n001 = hash31(i + vec3<f32>(0.0, 0.0, 1.0));
  let n101 = hash31(i + vec3<f32>(1.0, 0.0, 1.0));
  let n011 = hash31(i + vec3<f32>(0.0, 1.0, 1.0));
  let n111 = hash31(i + vec3<f32>(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}
fn fbm3(p0: vec3<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var p = p0;
  for (var i = 0; i < 4; i = i + 1) { s = s + a * vnoise3(p); p = p * 2.03 + vec3<f32>(17.1, 9.7, 23.4); a = a * 0.5; }
  return s;
}
fn applyFog(color: vec3<f32>, world: vec3<f32>) -> vec3<f32> {
  let vd = normalize(world - aura.u_cameraPosition);
  let sunward = a3dPow(max(dot(normalize(vec3<f32>(vd.x, 0.0, vd.z) + vec3<f32>(1e-4, 0.0, 0.0)), normalize(vec3<f32>(aura.u_sunDir.x, 0.0, aura.u_sunDir.z))), 0.0), 3.0);
  let horizonBand = 1.0 - smoothstep(0.0, 0.34, abs(vd.y));
  let canyonWarm = aura.u_hazeSun * (sunward * 1.65 + horizonBand * 0.72);
  return a3dFogHeight(color, aura.u_fogColor + canyonWarm, length(world - aura.u_cameraPosition), world.y, 0.0004, 0.0022, 18.0, 0.031, 0.96);
}
var<private> gSun: f32 = 1.0;
var<private> gWorld: vec3<f32> = vec3<f32>(0.0);
fn glowPools(albedo: vec3<f32>, N: vec3<f32>) -> vec3<f32> {
  var sum = vec3<f32>(0.0);
  for (var i = 0; i < 4; i = i + 1) {
    let p = aura.u_poolPos[i];
    let c = aura.u_poolCol[i];
    let d = p.xyz - gWorld;
    let f = clamp(1.0 - length(d) / max(p.w, 1e-3), 0.0, 1.0);
    let facing = 0.35 + 0.65 * max(dot(N, normalize(d + vec3<f32>(0.0, 1e-3, 0.0))), 0.0);
    sum = sum + c.rgb * (c.a * f * f * facing);
  }
  return sum * (albedo * 2.0 + vec3<f32>(0.04));
}
fn lit(albedo: vec3<f32>, N: vec3<f32>) -> vec3<f32> {
  let hemi = mix(aura.u_groundAmbient, aura.u_skyAmbient, N.y * 0.5 + 0.5);
  let ndl = max(dot(N, normalize(aura.u_sunDir)), 0.0);
  let sunFlat = normalize(vec3<f32>(aura.u_sunDir.x, 0.0, aura.u_sunDir.z) + vec3<f32>(1e-4, 0.0, 0.0));
  let bounceW = max(dot(N, sunFlat), 0.0) * (1.0 - abs(N.y)) + 0.25 * max(-N.y, 0.0);
  let topW = max(N.y, 0.0);
  return albedo * (hemi * aura.u_ambientGain + aura.u_sunColor * ndl * gSun * aura.u_sunGain + aura.u_bounceColor * bounceW + aura.u_topFill * topW) * aura.u_litScale + glowPools(albedo, N);
}`;

/** `a3d_shadow`'s `a3dSunShadow` / `a3dSunShadowAuto` (only in the `receiveShadow: true` programs, whose GLSL declares the bindings). */
const SHADOW = /* wgsl */ `
fn a3dSunShadow(worldPosition: vec3<f32>, normal: vec3<f32>, toLight: vec3<f32>) -> f32 {
  if (aura.u_shadowMapEnabled < 0.5) { return 1.0; }
  let receiverNormal = normal / max(length(normal), 0.0001);
  let receiverLightDirection = toLight / max(length(toLight), 0.0001);
  let lightPosition = aura.u_shadowMapMatrix * vec4<f32>(worldPosition + receiverNormal * aura.u_shadowMapNormalBias, 1.0);
  let projected = lightPosition.xyz / max(lightPosition.w, 0.0001);
  let uv = projected.xy * 0.5 + vec2<f32>(0.5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { return 1.0; }
  let sampleUv = vec2<f32>(uv.x, 1.0 - uv.y);
  let normalDotLight = clamp(abs(dot(receiverNormal, receiverLightDirection)), 0.0, 1.0);
  let slopeTangent = min(sqrt(max(1.0 - normalDotLight * normalDotLight, 0.0)) / max(normalDotLight, 0.05), 8.0);
  let slopeTexelBias = slopeTangent * aura.u_shadowMapSlopeBias * max(aura.u_shadowMapTexelSize.x, aura.u_shadowMapTexelSize.y);
  let projectedDepth = clamp(projected.z * 0.5 + 0.5, 0.0, 1.0);
  var shadowed = 0.0;
  var totalWeight = 0.0;
  let sampleCount = clamp(i32(aura.u_shadowPcfSampleCount), 1, 32);
  for (var i = 0; i < 32; i = i + 1) {
    if (i >= sampleCount) { break; }
    let sampleData = aura.u_shadowPcfSamples[i];
    let weight = max(sampleData.z, 0.0);
    let offset = sampleData.xy * aura.u_shadowMapTexelSize;
    // A packed shadows.vsm map holds two levels side by side: keep the tap inside this level's half.
    let tap = sampleUv + vec2<f32>(offset.x, -offset.y);
    let halfEdge = 0.5 * aura.u_shadowMapTexelSize.y;
    let packedTap = vec2<f32>((clamp(tap.x, halfEdge, 1.0 - halfEdge) + step(1.5, aura.u_shadowMapPacked)) * 0.5, tap.y);
    let storedDepth = textureSampleLevel(u_shadowMapTextureTexture, u_shadowMapTextureSampler, select(tap, packedTap, aura.u_shadowMapPacked > 0.5), 0.0).r;
    let sampleTexelDistance = max(1.0, length(sampleData.xy));
    let receiverDepth = projectedDepth - aura.u_shadowMapBias - slopeTexelBias * sampleTexelDistance;
    shadowed = shadowed + select(0.0, 1.0, receiverDepth > storedDepth) * weight;
    totalWeight = totalWeight + weight;
  }
  let occlusion = select(0.0, shadowed / totalWeight, totalWeight > 0.0);
  return mix(1.0, 1.0 - occlusion, clamp(aura.u_shadowMapStrength, 0.0, 1.0));
}
fn a3dSunShadowAuto(worldPosition: vec3<f32>, normal: vec3<f32>) -> f32 {
  return a3dSunShadow(worldPosition, normal, aura.u_a3dSunDirection);
}`;

const stage = (...parts: string[]): string => [HEADER, ...parts].join("\n");

export const ROAD_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
struct RoadVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) road: vec3<f32>,
  @location(3) roadUv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(3) roadColor: vec3<f32>, @location(5) roadUv: vec2<f32>) -> RoadVarying {
  var out: RoadVarying;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.normal = normalize(a3dNormalToWorld(a_normal));
  out.road = roadColor;
  out.roadUv = roadUv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const ROAD_FRAGMENT_WGSL = stage(COMMON, SHADOW, /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vNormal: vec3<f32>, @location(2) vRoad: vec3<f32>, @location(3) vRoadUv: vec2<f32>) -> @location(0) vec4<f32> {
  let u = vRoadUv.x;
  let s = vRoadUv.y;
  let N = normalize(vNormal);
  let mottle = fbm(vec2<f32>(u * 3.0 + 1.7, s * 0.05));
  let grain = fbm(vec2<f32>(u * 38.0, s * 1.4));
  let asphalt = vec3<f32>(0.20, 0.23, 0.29) * (aura.u_roadAlbedo / 0.23) * (0.62 + 0.55 * mottle) * (0.9 + 0.2 * grain);
  let field = fbm(vec2<f32>(u * 2.4 + 3.0, s * 0.028));
  var vein = 1.0 - smoothstep(0.0, 0.007, abs(field - 0.52));
  vein = vein * (1.0 - smoothstep(0.72, 0.96, abs(u)));
  let field2 = fbm(vec2<f32>(u * 4.1 - 5.0, s * 0.045));
  vein = vein + (1.0 - smoothstep(0.0, 0.005, abs(field2 - 0.47))) * 0.5 * (1.0 - smoothstep(0.6, 0.95, abs(u)));
  let edgeLine = (1.0 - smoothstep(0.0, 0.018, abs(abs(u) - 0.80))) * step(0.22, fract(s / 55.0));
  var dash = step(0.5, fract(s / 14.0)) * (1.0 - smoothstep(0.0, 0.025, abs(u)));
  let dashSoft = smoothstep(0.5, 0.56, fract(s / 14.0)) * (1.0 - smoothstep(0.94, 1.0, fract(s / 14.0))) * (1.0 - smoothstep(0.004, 0.018, abs(u)));
  dash = mix(dash, dashSoft * smoothstep(8.0, 26.0, length(vWorld - aura.u_cameraPosition)), aura.u_glass);
  let curb = smoothstep(0.93, 0.985, abs(u));
  let neon = mix(vRoad, vec3<f32>(0.80, 0.95, 1.0), 0.7);
  gSun = a3dSunShadowAuto(vWorld, N);
  gWorld = vWorld;
  var color = lit(asphalt, N) * 1.55;
  let camDist = length(vWorld - aura.u_cameraPosition);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let fres = a3dPow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.4);
  let Rv = reflect(-V, N);
  let mirror = mix(vec3<f32>(0.025, 0.055, 0.10), mix(vec3<f32>(0.42, 0.16, 0.08), vec3<f32>(0.05, 0.11, 0.26), smoothstep(0.0, 0.28, Rv.y)), smoothstep(-0.04, 0.08, Rv.y));
  let hx = vec2<f32>(u * 8.0, s * 0.18);
  let hc = abs(fract(vec2<f32>(hx.x + 0.5 * floor(hx.y), hx.y)) - vec2<f32>(0.5));
  let seamFade = 1.0 - smoothstep(28.0, 150.0, camDist);
  var seam = (1.0 - smoothstep(0.012, 0.048, 0.5 - max(hc.x, hc.y))) * (1.0 - smoothstep(0.72, 0.92, abs(u))) * seamFade;
  let pulse = 0.5 + 0.5 * sin(s * 0.09 - aura.u_ionSpeed * 0.09);
  let glint = a3dPow(max(dot(Rv, normalize(aura.u_sunDir)), 0.0), 34.0);
  let brushedAlloy = 0.86 + 0.14 * sin(u * 210.0 + mottle * 3.0) * (0.65 + 0.35 * grain);
  let chDist = abs(abs(u) - 0.36);
  let conduitSlot = 1.0 - smoothstep(0.008, 0.026, chDist);
  let conduitLip = 1.0 - smoothstep(0.0, 0.014, abs(chDist - 0.028));
  let chevFlow = fract(s * 0.11 - chDist * 7.0 - aura.u_time * 1.8 - aura.u_ionSpeed * 0.04);
  let nearRoad = 1.0 - smoothstep(24.0, 70.0, camDist);
  let conduitChev = mix(smoothstep(0.08, 0.22, chevFlow) * (1.0 - smoothstep(0.52, 0.68, chevFlow)), 0.45, nearRoad);
  seam = seam * (1.0 - 0.7 * nearRoad);
  let hotDist = abs(abs(u) - 0.80);
  let hotSlot = 1.0 - smoothstep(0.006, 0.020, hotDist);
  let hotWave = 0.55 + 0.45 * sin(s * 0.14 - aura.u_time * 3.2 - aura.u_ionSpeed * 0.03);
  color = mix(color, color * 0.14 * brushedAlloy + vec3<f32>(0.012, 0.018, 0.032) * brushedAlloy + mirror * (0.06 + 0.44 * fres) + vec3<f32>(1.0, 0.44, 0.10) * glint * 0.92, aura.u_glass);
  color = color * (1.0 - 0.46 * conduitSlot * aura.u_glass);
  color = color * (1.0 - 0.38 * hotSlot * aura.u_glass);
  color = color * (1.0 - aura.u_glassShadow * (1.0 - gSun) * aura.u_glass);
  let dc = vWorld - aura.u_contact.xyz;
  let t2 = normalize(aura.u_contactDir.xz + vec2<f32>(1e-4, 0.0));
  let cr = length(vec2<f32>(dot(dc.xz, t2) / 3.6, dot(dc.xz, vec2<f32>(-t2.y, t2.x)) / 2.7));
  color = color * (1.0 - aura.u_contact.w * a3dPow(1.0 - smoothstep(0.0, 1.0, cr), 1.5) * step(abs(dc.y), 3.0));
  let overpass = smoothstep(${f1(OVERPASS_CALM.above[0])}, ${f1(OVERPASS_CALM.above[1])}, vWorld.y - aura.u_cameraPosition.y) * (1.0 - smoothstep(${f1(OVERPASS_CALM.near)}, ${f1(OVERPASS_CALM.far)}, camDist));
  let lines = 1.0 - ${f1(1 - OVERPASS_CALM.keep)} * overpass;
  let bs = s - (floor((s - 22.0) / 44.0 + 0.5) * 44.0 + 22.0);
  let beaconRefl = exp(-bs * bs / 20.0) * exp(-a3dPow((abs(u) - 0.84) / 0.06, 2.0));
  let curbRefl = exp(-a3dPow((abs(u) - 0.82) / 0.085, 2.0)) * (0.42 + 0.58 * fres);
  let cyanVentRefl = exp(-a3dPow((abs(u) - 0.36) / 0.075, 2.0)) * (0.24 + 0.76 * fres);
  color = color + (vec3<f32>(1.0, 0.42, 0.08) * (beaconRefl * 1.45 + curbRefl * 0.38) + vec3<f32>(0.06, 0.88, 1.0) * cyanVentRefl * 0.28) * aura.u_neonReflect * lines;
  color = color + vec3<f32>(0.42, 0.78, 1.0) * conduitLip * (0.16 + 0.48 * glint) * aura.u_glass * lines;
  color = color + vec3<f32>(0.06, 0.92, 1.0) * conduitSlot * (0.38 + 0.88 * conduitChev) * aura.u_veinHdr * 0.72 * aura.u_glass * lines;
  color = color + vec3<f32>(1.0, 0.42, 0.07) * hotSlot * hotWave * aura.u_veinHdr * 0.92 * aura.u_glass * lines;
  color = color + vec3<f32>(0.09, 0.24, 0.44) * seam * 0.14 * aura.u_seams;
  color = color + vec3<f32>(0.10, 0.85, 0.80) * clamp(vein, 0.0, 1.0) * 0.20 * (1.0 - aura.u_glass);
  color = color + vec3<f32>(0.78, 0.88, 0.95) * edgeLine * 0.55 * (1.0 - aura.u_glass);
  color = color + vec3<f32>(0.75, 0.9, 1.0) * dash * 0.28 * (1.0 - aura.u_glass);
  color = color + mix(vec3<f32>(1.0, 0.44, 0.08), neon, 0.25) * curb * (0.48 + 0.14 * sin(aura.u_time * 2.4 + s * 0.06)) * lines;
  return vec4<f32>(applyFog(color, vWorld), 1.0);
}`);

export const SOLID_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
struct SolidVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> SolidVarying {
  var out: SolidVarying;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.normal = normalize(a3dNormalToWorld(a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const SOLID_FRAGMENT_WGSL = stage(COMMON, SHADOW, /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vNormal: vec3<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let rim = a3dPow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  let hot = vec3<f32>(1.0, 0.42, 0.08);
  gSun = a3dSunShadowAuto(vWorld, N);
  gWorld = vWorld;
  var color = lit(mix(aura.u_baseColor, hot * 0.8, aura.u_heat * 0.55), N);
  let chaseWave = 0.55 + 0.9 * a3dPow(0.5 + 0.5 * sin(length(vWorld.xz) * 0.35 - aura.u_time * 6.0), 3.0);
  let overheadGlow = 1.0 - ${f1(1 - OVERPASS_CALM.keep)} * smoothstep(${f1(OVERPASS_CALM.above[0])}, ${f1(OVERPASS_CALM.above[1])}, vWorld.y - aura.u_cameraPosition.y) * (1.0 - smoothstep(${f1(OVERPASS_CALM.near)}, ${f1(OVERPASS_CALM.far)}, length(vWorld - aura.u_cameraPosition)));
  let nearGlow = mix(aura.u_nearFade.z, 1.0, smoothstep(aura.u_nearFade.x, aura.u_nearFade.y, length(vWorld - aura.u_cameraPosition)));
  color = color + aura.u_glowColor * aura.u_glow * (0.85 + 0.15 * sin(aura.u_time * 5.0)) * mix(1.0, chaseWave, aura.u_chase) * nearGlow * overheadGlow;
  color = color + hot * aura.u_heat * (0.35 + rim * 1.4);
  color = color + vec3<f32>(1.0, 0.9, 0.7) * aura.u_flash;
  return vec4<f32>(applyFog(color, vWorld), 1.0);
}`);

export const VEIL_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
struct VeilVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) uv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> VeilVarying {
  var out: VeilVarying;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.uv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const VEIL_FRAGMENT_WGSL = stage(/* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let _w = vWorld;
  let c = vUv * 2.0 - vec2<f32>(1.0);
  let edgeBox = max(abs(c.x), abs(c.y));
  let gateFrame = smoothstep(0.68, 0.88, edgeBox) * (1.0 - smoothstep(0.92, 1.0, edgeBox));
  let gateScan = (1.0 - smoothstep(0.55, 1.0, edgeBox)) * (0.28 + 0.22 * sin(aura.u_time * 6.0 - c.y * 7.0 + sin(c.x * 4.0) * 0.5));
  let gateBand = gateFrame * 0.95 + gateScan * 0.72;
  let chevFlow = fract(vUv.y * 3.0 - abs(c.x) * 0.82 - aura.u_time * 2.8);
  let padChev = smoothstep(0.10, 0.24, chevFlow) * (1.0 - smoothstep(0.52, 0.68, chevFlow)) * (1.0 - smoothstep(0.68, 0.86, abs(c.x)));
  let padRail = smoothstep(0.74, 0.82, abs(c.x)) * (1.0 - smoothstep(0.92, 1.0, abs(c.x)));
  let padScan = 0.84 + 0.16 * sin(vUv.y * 44.0 - aura.u_time * 12.0);
  let padEnds = 1.0 - smoothstep(0.86, 1.0, abs(c.y));
  let padBand = (padChev * 0.85 + padRail * 1.15 + (1.0 - smoothstep(0.0, 0.92, abs(c.x))) * 0.16) * padScan * padEnds;
  let band = select(padBand, gateBand, aura.u_veilMode > 0.5);
  let a = band * (0.55 + aura.u_veilPulse * 1.15) * mix(1.0, smoothstep(${f1(VEIL_CLEAR[0])}, ${f1(VEIL_CLEAR[1])}, length(vWorld - aura.u_cameraPosition)), aura.u_veilMode);
  let hotCore = mix(aura.u_veilColor, vec3<f32>(0.92, 0.98, 1.0), clamp(padChev * 0.45 * (1.0 - aura.u_veilMode), 0.0, 1.0));
  return vec4<f32>(hotCore * a, min(a, 1.0));
}`);

export const SKY_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
struct SkyVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) dir: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> SkyVarying {
  var out: SkyVarying;
  out.dir = normalize(a_position);
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const SKY_FRAGMENT_WGSL = stage(COMMON, /* wgsl */ `
@fragment fn fs_main(@location(0) vDir: vec3<f32>) -> @location(0) vec4<f32> {
  let d = normalize(vDir);
  let h = d.y;
  let dHor = normalize(vec2<f32>(d.x, d.z) + vec2<f32>(1e-5, 0.0));
  let zen = vec3<f32>(0.012, 0.030, 0.090);
  let mid = vec3<f32>(0.022, 0.120, 0.175);
  let hor = vec3<f32>(0.150, 0.420, 0.450);
  var sky = select(mix(hor, vec3<f32>(0.07, 0.20, 0.24), smoothstep(0.0, 0.25, -h)), mix(hor, mix(mid, zen, smoothstep(0.12, 0.8, h)), smoothstep(0.0, 0.34, h)), h > 0.0);
  let sd = normalize(aura.u_sunDir);
  let sHor = normalize(vec2<f32>(sd.x, sd.z) + vec2<f32>(1e-5, 0.0));
  let sunAz = dot(dHor, sHor) * 0.5 + 0.5;
  let bandW = a3dPow(sunAz, 2.2) * (1.0 - smoothstep(0.0, 0.32, h)) * smoothstep(-0.06, 0.02, h);
  let band = mix(aura.u_bandLow, aura.u_bandHigh, smoothstep(0.0, 0.2, h));
  var twSky = mix(vec3<f32>(0.026, 0.072, 0.145), mix(vec3<f32>(0.012, 0.036, 0.095), vec3<f32>(0.004, 0.008, 0.030), smoothstep(0.30, 0.90, h)), smoothstep(0.06, 0.38, h));
  twSky = twSky + band * bandW * 1.15 + vec3<f32>(0.024, 0.042, 0.082) * (1.0 - smoothstep(0.0, 0.20, abs(h)));
  sky = mix(sky, twSky, aura.u_twilight);
  let cl = fbm3(vec3<f32>(d.x * 2.8 + aura.u_time * 0.012, h * 6.5, d.z * 2.8 - aura.u_time * 0.009));
  let cmask = smoothstep(0.0, 0.16, h) * (1.0 - smoothstep(0.22, 0.65, h));
  sky = sky + vec3<f32>(0.18, 0.26, 0.42) * a3dPow(smoothstep(0.45, 0.92, cl), 1.6) * cmask * 0.42;
  let c1 = 0.30 + 0.09 * (dHor.x * 0.7 + dHor.y * 0.71) + 0.05 * (2.0 * dHor.x * dHor.y) + 0.03 * sin(dHor.x * 3.1 - dHor.y * 2.7);
  let c2 = 0.47 + 0.08 * (dHor.x * dHor.x - dHor.y * dHor.y) + 0.035 * sin(dHor.y * 2.9 + dHor.x * 1.8);
  let r1 = exp(-(((h - c1) / 0.05) * ((h - c1) / 0.05)));
  let r2 = exp(-(((h - c2) / 0.07) * ((h - c2) / 0.07)));
  let tex = 0.38 + 0.62 * fbm3(vec3<f32>(d.x * 8.5, h * 14.0 + aura.u_time * 0.035, d.z * 8.5));
  let aur = (vec3<f32>(0.62, 0.24, 0.88) * r1 * tex * 1.02 + vec3<f32>(0.10, 0.84, 0.74) * r2 * tex * 0.84 + vec3<f32>(0.18, 0.78, 0.68) * r1 * 0.15) * aura.u_auroraGain;
  let pd = normalize(aura.u_planetDir);
  let pr = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), pd));
  let pu = cross(pd, pr);
  let pp = vec2<f32>(dot(d, pr), dot(d, pu)) / (0.17 * aura.u_planetScale);
  let facing = step(0.0, dot(d, pd));
  let pRad = length(pp);
  let disk = (1.0 - smoothstep(0.96, 1.0, pRad)) * facing;
  let planetHalo = (1.0 - smoothstep(0.98, 1.28, pRad)) * smoothstep(0.86, 0.99, pRad) * facing * aura.u_twilight;
  let q = mat2x2<f32>(0.94, -0.34, 0.34, 0.94) * pp;
  let ringR = length(vec2<f32>(q.x, q.y * 3.4));
  let ring = (1.0 - smoothstep(0.0, 0.16, abs(ringR - 1.85))) * facing * (1.0 - disk * 0.6);
  let sunP = normalize(vec2<f32>(dot(sd, pr), dot(sd, pu)) + vec2<f32>(1e-4, 0.0));
  let crescent = mix(1.0, 0.12 + 1.35 * smoothstep(-0.15, 0.68, dot(pp, sunP)), aura.u_twilight);
  let ringShadow = mix(1.0, 1.0 - 0.78 * step(q.y, 0.0) * (1.0 - smoothstep(0.7, 1.05, abs(q.x))), aura.u_twilight);
  let pLo = mix(vec3<f32>(0.12, 0.08, 0.22), vec3<f32>(0.05, 0.03, 0.09), aura.u_twilight);
  let pHi = mix(vec3<f32>(0.50, 0.34, 0.52), vec3<f32>(0.52, 0.22, 0.36), aura.u_twilight);
  let ringC = mix(vec3<f32>(0.55, 0.50, 0.62), vec3<f32>(0.92, 0.56, 0.22), aura.u_twilight);
  let planet = mix(pLo, pHi, fbm(pp * 3.0 + vec2<f32>(4.0))) * disk * 0.95 * crescent * (1.0 + 0.45 * aura.u_twilight)
    + ringC * ring * 0.56 * ringShadow * (1.0 + 0.35 * aura.u_twilight)
    + vec3<f32>(0.32, 0.62, 0.92) * planetHalo * 0.32;
  let moonMask = 1.0 - smoothstep(0.022, 0.026, acos(clamp(dot(d, normalize(aura.u_moonDir)), -1.0, 1.0)));
  let sun = a3dPow(max(dot(d, normalize(aura.u_sunDir)), 0.0), 160.0);
  let sg = floor(d * 520.0);
  let star = step(0.9986, hash31(sg)) * smoothstep(0.1, 0.4, h) * (1.0 - aura.u_twilight * 0.45 * (0.5 + 0.5 * sin(aura.u_time * 3.0 + hash31(sg + vec3<f32>(7.0)) * 40.0)));
  let behind = mix(sky + aur, sky * 0.35, disk * aura.u_twilight * 0.85);
  let color = behind + planet + vec3<f32>(1.0, 1.1, 1.5) * moonMask + aura.u_sunColor * sun * 0.3 + vec3<f32>(star) * 0.9 + aura.u_glowColor * 0.08 * (1.0 - abs(h));
  return vec4<f32>(color, 1.0);
}`);

export const TERRAIN_FRAGMENT_WGSL = stage(COMMON, SHADOW, /* wgsl */ `
fn ridged(p0: vec2<f32>) -> f32 {
  var a = 0.5;
  var s = 0.0;
  var p = p0;
  for (var i = 0; i < 3; i = i + 1) { s = s + a * (1.0 - abs(vnoise(p) * 2.0 - 1.0)); p = p * 2.07 + vec2<f32>(11.3); a = a * 0.5; }
  return s * 1.15;
}
fn hexRock(p: vec2<f32>) -> f32 {
  let cell = floor(p * 0.065);
  let h = hash21(cell);
  let ang = h * 6.2831853;
  let ca = cos(ang);
  let sa = sin(ang);
  let rp = mat2x2<f32>(ca, sa, -sa, ca) * (p * 0.095) + vec2<f32>(h * 19.3, h * 7.7);
  let cell2 = floor(p * 0.065 + vec2<f32>(0.5, 0.5));
  let h2 = hash21(cell2 + vec2<f32>(13.7, 5.1));
  let ang2 = h2 * 6.2831853;
  let ca2 = cos(ang2);
  let sa2 = sin(ang2);
  let rp2 = mat2x2<f32>(ca2, sa2, -sa2, ca2) * (p * 0.145) + vec2<f32>(h2 * 11.1, h2 * 23.9);
  let f = abs(fract(p * 0.065) - vec2<f32>(0.5)) * 2.0;
  let w = smoothstep(0.15, 0.95, max(f.x, f.y));
  return mix(ridged(rp), ridged(rp2), w * 0.55);
}
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vNormal: vec3<f32>) -> @location(0) vec4<f32> {
  let N0 = normalize(vNormal);
  let an = abs(N0);
  let bw0 = an * an * an * an;
  let bw = bw0 / (bw0.x + bw0.y + bw0.z + 1e-5);
  let triX = hexRock(vec2<f32>(vWorld.z, vWorld.y * 1.35));
  let triY = hexRock(vWorld.xz);
  let triZ = hexRock(vec2<f32>(vWorld.x, vWorld.y * 1.35));
  let calmRock = 1.0 - smoothstep(${f1(ROCK_CALM.near)}, ${f1(ROCK_CALM.far)}, length(vWorld - aura.u_cameraPosition));
  let rawRock = bw.x * triX + bw.y * triY + bw.z * triZ;
  let h0 = mix(rawRock, 0.55, ${ROCK_CALM.noise} * calmRock);
  let geoWarp = fbm3(vWorld * 0.014) * 16.0;
  let yStrata = vWorld.y + geoWarp;
  let bandMacro = mix(0.5 + 0.5 * sin(yStrata * 0.28 + sin(yStrata * 0.11) * 1.8), 0.5, ${ROCK_CALM.macro} * calmRock);
  let nearRock = ${ROCK_CALM.fine} * calmRock;
  let bandShelf = mix(0.5 + 0.5 * sin(yStrata * 0.92 + h0 * 2.4), 0.5, nearRock);
  let bandFine = mix(0.5 + 0.5 * sin(yStrata * 2.75 + h0 * 4.2), 0.5, nearRock);
  let relief = h0 * 0.58 + bandShelf * 0.28 + bandFine * 0.14;
  let dpdx0 = dpdx(vWorld);
  let dpdy0 = dpdy(vWorld);
  let dhx = dpdx(relief);
  let dhy = dpdy(relief);
  let r1 = cross(dpdy0, N0);
  let r2 = cross(N0, dpdx0);
  let det = dot(dpdx0, r1);
  let grad = sign(det) * (dhx * r1 + dhy * r2);
  let bumpK = 6.2 * (1.0 - smoothstep(55.0, 290.0, length(vWorld - aura.u_cameraPosition))) * (1.0 - ${ROCK_CALM.bump} * calmRock);
  let N = normalize(abs(det) * N0 - bumpK * grad);
  let macroVar = fbm3(vWorld * 0.019 + vec3<f32>(4.1, 1.3, 8.7));
  let darkBasalt = vec3<f32>(0.16, 0.08, 0.09);
  let terracotta = vec3<f32>(0.56, 0.19, 0.11);
  let burntSienna = vec3<f32>(0.76, 0.34, 0.15);
  let ochreMesa = vec3<f32>(0.88, 0.54, 0.26);
  var rock = mix(darkBasalt, terracotta, smoothstep(0.18, 0.72, h0 * 0.65 + bandMacro * 0.35));
  rock = mix(rock, burntSienna, smoothstep(0.32, 0.84, bandMacro * 0.55 + macroVar * 0.45) * 0.78);
  rock = mix(rock, ochreMesa, smoothstep(0.58, 0.92, bandShelf) * (0.45 + 0.55 * smoothstep(0.3, 0.8, N0.y)));
  rock = rock * (0.76 + 0.34 * bandFine);
  rock = rock * (0.88 + 0.24 * vnoise(vWorld.xz * 1.6 + vec2<f32>(vWorld.y * 0.85, 0.0)));
  let mesaDust = smoothstep(0.58, 0.92, N0.y) * smoothstep(aura.u_snowLine - 40.0, aura.u_snowLine + 95.0, vWorld.y);
  let tintLum = clamp(dot(aura.u_terrainTint, vec3<f32>(0.299, 0.587, 0.114)) * 1.35, 0.52, 1.25);
  let albedo = mix(rock, vec3<f32>(0.72, 0.44, 0.28), mesaDust * 0.42) * tintLum;
  let cavity = smoothstep(0.24, 0.78, relief);
  let slopeMask = a3dPow(1.0 - clamp(N0.y, 0.0, 1.0), 1.6);
  let thermalFissure = smoothstep(0.80, 0.96, h0) * smoothstep(0.60, 0.92, bandFine) * slopeMask;
  gSun = a3dSunShadowAuto(vWorld, N);
  gWorld = vWorld;
  let V = normalize(aura.u_cameraPosition - vWorld);
  let cliffRim = a3dPow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.8);
  let warmSide = max(dot(N, normalize(aura.u_sunDir)), 0.0);
  var color = lit(albedo, N) * 1.32 * (0.68 + 0.44 * cavity);
  color = color + vec3<f32>(0.98, 0.44, 0.14) * warmSide * (0.28 + cliffRim * 0.72) * (0.35 + 0.65 * slopeMask);
  color = color + vec3<f32>(0.10, 0.22, 0.36) * cliffRim * slopeMask * (1.0 - warmSide) * 0.45;
  color = color + mix(vec3<f32>(1.0, 0.46, 0.12), vec3<f32>(0.12, 0.78, 0.96), step(0.55, macroVar)) * thermalFissure * 0.52;
  let floorHaze = (1.0 - smoothstep(0.0, 48.0, max(vWorld.y + 12.0, 0.0))) * 0.18;
  color = color + vec3<f32>(0.62, 0.24, 0.09) * floorHaze;
  let layer = clamp(0.5 * sin(yStrata * 0.92 + rawRock * 2.4) + 0.32 * sin(yStrata * 2.75 + rawRock * 4.2) + 1.1 * (rawRock - 0.55), -1.0, 1.0);
  let tinted = color * mix(vec3<f32>(${ROCK_LAYERS.plum.map(f1).join(", ")}), vec3<f32>(${ROCK_LAYERS.warm.map(f1).join(", ")}), 0.5 + 0.5 * layer);
  let luma = vec3<f32>(0.2126, 0.7152, 0.0722);
  let layered = tinted * (dot(color, luma) / max(dot(tinted, luma), 1e-4) * (1.0 + ${ROCK_LAYERS.light} * layer));
  color = mix(color, layered, calmRock);
  return vec4<f32>(applyFog(color, vWorld), 1.0);
}`);

/** STREAK_VERTEX and BLOB_VERTEX are the same program (uv through, clip position). */
export const UV_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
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

export const STREAK_FRAGMENT_WGSL = stage(POW, /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  let along = a3dPow(sin(3.14159265 * clamp(vUv.y, 0.0, 1.0)), 1.2);
  let a = across * along * aura.u_streakAlpha;
  return vec4<f32>(aura.u_streakColor * a, a);
}`);

export const BLOB_FRAGMENT_WGSL = stage(POW, /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let r = length(vUv * 2.0 - vec2<f32>(1.0));
  let a = mix(1.0 - smoothstep(0.2, 1.0, r), a3dPow(1.0 - smoothstep(0.0, 1.0, r), 1.4), aura.u_blobCore) * aura.u_blobAlpha;
  return vec4<f32>(0.0, 0.0, 0.0, a);
}`);

export const WAKE_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
struct WakeVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) color: vec3<f32>,
  @location(2) alpha: f32,
  @location(3) cam: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>, @location(3) wakeAlpha: f32, @location(5) wakeColor: vec3<f32>) -> WakeVarying {
  var out: WakeVarying;
  out.uv = a_uv;
  out.cam = length((aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz - aura.u_cameraPosition);
  out.color = wakeColor;
  out.alpha = wakeAlpha;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const WAKE_FRAGMENT_WGSL = stage(POW, /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vColor: vec3<f32>, @location(2) vAlpha: f32, @location(3) vCam: f32) -> @location(0) vec4<f32> {
  let across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  let core = a3dPow(across, 0.6) + 1.4 * a3dPow(across, 6.0);
  let a = clamp(core * vAlpha * aura.u_wakeGain, 0.0, 4.0) * smoothstep(3.0, 10.0, vCam);
  return vec4<f32>(vColor * a, min(a, 1.0));
}`);

export const BEACON_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
struct BeaconVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) beacon: vec3<f32>,
  @location(3) uv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>, @location(3) beaconColor: vec3<f32>) -> BeaconVarying {
  var out: BeaconVarying;
  out.world = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.normal = normalize(a3dNormalToWorld(a_normal));
  out.beacon = beaconColor;
  out.uv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const BEACON_FRAGMENT_WGSL = stage(COMMON, /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vNormal: vec3<f32>, @location(2) vBeacon: vec3<f32>, @location(3) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  gSun = 1.0;
  gWorld = vWorld;
  var color = lit(vec3<f32>(0.08, 0.09, 0.12), N);
  let band = smoothstep(0.62, 0.7, vUv.y);
  let nearBeacon = mix(${BEACON_NEAR[2]}, 1.0, smoothstep(${f1(BEACON_NEAR[0])}, ${f1(BEACON_NEAR[1])}, length(vWorld - aura.u_cameraPosition)));
  color = color + vBeacon * band * aura.u_beaconGlow * (0.8 + 0.2 * sin(aura.u_time * 3.0 + vWorld.x * 0.05)) * nearBeacon;
  return vec4<f32>(applyFog(color, vWorld), 1.0);
}`);

export const HOLO_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
struct HoloVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) cam: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> HoloVarying {
  var out: HoloVarying;
  out.uv = a_uv;
  out.cam = length((aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz - aura.u_cameraPosition);
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const HOLO_FRAGMENT_WGSL = stage(/* wgsl */ `
fn applyLut16(c: vec3<f32>) -> vec3<f32> {
  let cl = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  let bSlice = cl.b * 15.0;
  let b0 = floor(bSlice);
  let b1 = min(15.0, b0 + 1.0);
  let uv0 = vec2<f32>((b0 * 16.0 + cl.r * 15.0 + 0.5) / 256.0, (cl.g * 15.0 + 0.5) / 16.0);
  let uv1 = vec2<f32>((b1 * 16.0 + cl.r * 15.0 + 0.5) / 256.0, (cl.g * 15.0 + 0.5) / 16.0);
  return mix(
    textureSampleLevel(u_lutMapTexture, u_lutMapSampler, uv0, 0.0).rgb,
    textureSampleLevel(u_lutMapTexture, u_lutMapSampler, uv1, 0.0).rgb,
    fract(bSlice)
  );
}
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vCam: f32) -> @location(0) vec4<f32> {
  let c = vUv * 2.0 - vec2<f32>(1.0);
  let edge = max(abs(c.x), abs(c.y));
  let frame = smoothstep(0.76, 0.90, edge) * (1.0 - smoothstep(0.92, 1.0, edge));
  let chevFlow = fract(vUv.x * 6.0 - abs(c.y) * 0.65 - aura.u_time * 1.4);
  let chev = smoothstep(0.18, 0.34, chevFlow) * (1.0 - smoothstep(0.54, 0.72, chevFlow)) * (1.0 - smoothstep(0.62, 0.88, abs(c.y)));
  let scan = 0.80 + 0.20 * sin(vUv.y * 56.0 + aura.u_time * 8.0);
  var a = (frame * 0.95 + chev * 0.65 + 0.14 * (1.0 - smoothstep(0.0, 0.94, edge))) * scan;
  let raw = clamp(aura.u_bannerColor * (0.65 + 0.75 * chev) + vec3<f32>(0.12, 0.36, 0.55) * frame, vec3<f32>(0.0), vec3<f32>(1.0));
  a = a * smoothstep(aura.u_bannerNear.x, aura.u_bannerNear.y, vCam);
  let graded = applyLut16(raw) * aura.u_bannerGain;
  return vec4<f32>(graded * a, min(a, 1.0));
}`);

export const FLIPBOOK_FRAGMENT_WGSL = stage(POW, /* wgsl */ `
fn srgbToLin3(c: vec3<f32>) -> vec3<f32> {
  let lo = c / 12.92;
  let hi = vec3<f32>(a3dPow((c.x + 0.055) / 1.055, 2.4), a3dPow((c.y + 0.055) / 1.055, 2.4), a3dPow((c.z + 0.055) / 1.055, 2.4));
  return select(hi, lo, c <= vec3<f32>(0.04045));
}
fn sampleFlip(idx: f32, uv: vec2<f32>) -> vec4<f32> {
  let col = idx - floor(idx / 8.0) * 8.0;
  let row = floor(idx / 8.0);
  let cellUv = (vec2<f32>(col, row) + clamp(uv, vec2<f32>(0.02), vec2<f32>(0.98))) / vec2<f32>(8.0, 4.0);
  return textureSampleLevel(u_atlasMapTexture, u_atlasMapSampler, cellUv, 0.0);
}
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let p = clamp(aura.u_flipProgress, 0.0, 0.999);
  let f = p * 31.0;
  let f0 = floor(f);
  let f1 = min(31.0, f0 + 1.0);
  let texel = mix(sampleFlip(f0, vUv), sampleFlip(f1, vUv), fract(f));
  let alpha = texel.a * (1.0 - smoothstep(0.76, 1.0, p));
  let col = srgbToLin3(texel.rgb) * aura.u_flipTint * aura.u_flipGain;
  return vec4<f32>(col * alpha, alpha);
}`);

/** 6.4.2 THERMAL_HAZE WGSL twin. */
export const THERMAL_HAZE_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
struct ThermalVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) seed: f32,
  @location(2) distFade: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> ThermalVarying {
  var out: ThermalVarying;
  let seed = a_normal.z;
  let span = vec3<f32>(92.0, 1.0, 92.0);
  let shifted = a_position - aura.u_hazeCenter + span * 0.5;
  let wrapped = shifted - span * floor(shifted / span) - span * 0.5;
  let basePos = vec3<f32>(aura.u_hazeCenter.x + wrapped.x, aura.u_hazeCenter.y - 1.2 + a_position.y * 0.08, aura.u_hazeCenter.z + wrapped.z);
  let toCam = normalize(aura.u_cameraPosition - basePos);
  let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), toCam));
  let wobble = sin(aura.u_time * (2.8 + seed * 2.2) + a_uv.y * 8.5 + seed * 19.0) * 0.32 * a_uv.y;
  let width = mix(1.9, 3.6, seed);
  let height = mix(6.5, 13.5, fract(seed * 7.3));
  let worldPos = basePos + right * (a_normal.x * width + wobble) + vec3<f32>(0.0, (a_normal.y * 0.5 + 0.5) * height, 0.0);
  out.uv = a_uv;
  out.seed = seed;
  let dist = length(worldPos - aura.u_cameraPosition);
  out.distFade = smoothstep(7.0, 22.0, dist) * (1.0 - smoothstep(55.0, 96.0, dist));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(worldPos, 1.0));
  return out;
}`);

export const THERMAL_HAZE_FRAGMENT_WGSL = stage(POW, /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vSeed: f32, @location(2) vDistFade: f32) -> @location(0) vec4<f32> {
  let xFade = 1.0 - smoothstep(0.18, 1.0, abs(vUv.x * 2.0 - 1.0));
  let yFade = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
  let waveA = sin(vUv.y * 22.0 - aura.u_time * (5.2 + vSeed * 2.5) + sin(vUv.x * 7.0 + aura.u_time * 2.1) * 1.6);
  let waveB = sin(vUv.y * 41.0 - aura.u_time * 8.4 + vSeed * 31.0);
  let shimmer = a3dPow(max(0.0, 0.5 + 0.35 * waveA + 0.15 * waveB), 2.4);
  let a = shimmer * xFade * yFade * vDistFade * aura.u_hazeIntensity * 0.26;
  if (a < 0.005) { discard; }
  let warmHaze = mix(vec3<f32>(1.0, 0.52, 0.18), vec3<f32>(1.0, 0.84, 0.56), shimmer);
  let col = mix(warmHaze, vec3<f32>(0.42, 0.88, 1.0), smoothstep(0.72, 0.96, vSeed) * 0.35);
  return vec4<f32>(col * a * 1.45, a);
}`);

/** 6.4.2 PLASMA_SPARKS WGSL twin. */
export const PLASMA_SPARKS_VERTEX_WGSL = stage(CLIP, /* wgsl */ `
struct SparkVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) heat: f32,
  @location(2) seed: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> SparkVarying {
  var out: SparkVarying;
  let seed = a_normal.z;
  let rate = 0.42 + fract(seed * 5.7) * 0.48;
  let life = fract(aura.u_time * rate + seed);
  let span = vec3<f32>(84.0, 1.0, 84.0);
  let drift = vec3<f32>(
    sin(seed * 23.1) * life * 5.5,
    0.0,
    cos(seed * 17.9) * life * 5.5
  );
  let shifted = a_position + drift - aura.u_sparkCenter + span * 0.5;
  let wrapped = shifted - span * floor(shifted / span) - span * 0.5;
  let bounceWave = abs(sin(life * 7.85398));
  let decay = exp(-life * 1.45);
  let peakH = mix(3.4, 9.8, fract(seed * 11.3));
  let yBounce = bounceWave * peakH * decay;
  let center = vec3<f32>(aura.u_sparkCenter.x + wrapped.x, aura.u_sparkCenter.y - 0.65 + yBounce, aura.u_sparkCenter.z + wrapped.z);
  let toCam = normalize(aura.u_cameraPosition - center);
  let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), toCam));
  let up = cross(toCam, right);
  let sizeW = mix(0.065, 0.14, fract(seed * 3.1)) * (1.0 + aura.u_sparkBoost * 0.35);
  let sizeH = sizeW * (1.3 + 2.4 * abs(cos(life * 7.85398)) * decay);
  let worldPos = center + right * (a_normal.x * sizeW) + up * (a_normal.y * sizeH);
  out.uv = a_uv;
  out.heat = (1.0 - smoothstep(0.65, 1.0, life)) * (0.65 + 0.35 * bounceWave) * (1.0 + aura.u_sparkBoost * 0.45);
  out.seed = seed;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(worldPos, 1.0));
  return out;
}`);

export const PLASMA_SPARKS_FRAGMENT_WGSL = stage(POW, /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vHeat: f32, @location(2) vSeed: f32) -> @location(0) vec4<f32> {
  let c = vUv * 2.0 - vec2<f32>(1.0);
  let r2 = dot(c, c);
  if (r2 > 1.0) { discard; }
  let core = a3dPow(max(1.0 - r2, 0.0), 2.4);
  let halo = a3dPow(max(1.0 - r2, 0.0), 1.1) * 0.45;
  let plasmaWarm = mix(vec3<f32>(1.0, 0.44, 0.08), vec3<f32>(1.0, 0.94, 0.72), core);
  let plasmaCyan = mix(vec3<f32>(0.14, 0.86, 1.0), vec3<f32>(0.92, 0.99, 1.0), core);
  let col = mix(plasmaWarm, plasmaCyan, step(0.76, vSeed));
  let a = (core + halo) * vHeat;
  return vec4<f32>(col * a * 2.1, min(a, 1.0));
}`);
