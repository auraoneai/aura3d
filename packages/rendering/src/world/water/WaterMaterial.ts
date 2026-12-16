/**
 * PRD-10 §8.6 / T4.2 — `WaterMaterial`: the standalone water surface program
 * upgraded with Sierra-grade physical water optics (default on, opt-out via
 * `optics: "classic"`).
 *
 * Composes the `a3d_prd10_gerstner` vertex chunk (wave displacement +
 * `v_crest`), the `a3d_prd10_water` fragment chunk (two-band mipmapped
 * directional k^-4 spectral slopes with screen-footprint LOD, two-way
 * Beer-Lambert clear-water optics, Jacobian receiver-space caustics, Voronoi
 * bubble-edge foam lace, interactive Kelvin V-wakes & ripples) and
 * `a3d_prd10_world_light_fallback` into dual GLSL ES 3.00 + WGSL `ShaderSources`.
 *
 * `A3D_PRD10_WATER_HAS_SCENE` selects the refraction path: 0 = Low (baked
 * `a_shore` depth with Beer-Lambert emerald-turquoise color transition, no
 * scene copy — §8.6 Low), 1 = scene color + depth copies (foreground-reject
 * refraction, Jacobian caustics, two-way Beer-Lambert + shore foam).
 */
import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { a3d_prd10_gerstner } from "./shaders/gerstner.js";
import { lowerWaterRadiance, waterRadiance } from "./shaders/waterRadiance.js";
import { flowBindings, waterSampling } from "./shaders/flowingWater.js";
import { a3d_prd10_water } from "./shaders/water.js";
import { a3d_prd10_world_light_fallback } from "../shared/shaders/worldLightFallback.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

const WATER_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.water — marker for the RenderDevice shader contract.
in vec3 a_position;       // unit quad grid, xz = metres, y = 0
in float a_shore;         // baked signed shore distance (metres): Low path depth; < 0 = outside the shape
uniform mat4 u_viewProjection;
uniform vec3 u_worldOffset;   // grid origin in world space
uniform float u_waterHeight;  // rest surface Y
${a3d_prd10_gerstner.glsl}
out vec3 v_worldPosition;
out vec2 v_xz;
out vec3 v_waveNormal;
out float v_crest;
out float v_shore;
void main() {
  vec3 waveN;
  vec3 p = a3dGerstner(a_position.xz + u_worldOffset.xz, waveN);
  v_worldPosition = vec3(p.x, p.y + u_waterHeight, p.z);
  v_xz = a_position.xz + u_worldOffset.xz;
  v_waveNormal = waveN;
  v_crest = a3dGerstnerCrest(v_xz);
  v_shore = a_shore;
  gl_Position = u_viewProjection * vec4(v_worldPosition, 1.0);
}
`;

const WATER_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
// prd10.water — marker for the RenderDevice shader contract.
in vec3 v_worldPosition;
in vec2 v_xz;
in vec3 v_waveNormal;
in float v_crest;
in float v_shore;
out vec4 o_color;
uniform vec3 u_cameraPosition;   // bound by WaterRuntime; the shared chunks read it but do not declare it
#ifndef A3D_PRD10_WATER_HAS_SCENE
#define A3D_PRD10_WATER_HAS_SCENE 0
#endif
${a3d_prd10_world_light_fallback.glsl}
${a3d_prd10_water.glsl}
void main() {
  vec2 footprintGradX = dFdx(v_xz);
  vec2 footprintGradY = dFdy(v_xz);
  if (v_shore < 0.0) discard; // outside the polygon / circle shape (the grid is the shape's bounding square)
  float wakeFoam = 0.0;
  vec3 n = a3dSierraNormal(v_waveNormal, v_xz, u_time, footprintGradX, footprintGradY, wakeFoam);
  vec3 V = normalize(u_cameraPosition - v_worldPosition);
  float F = a3dWaterFresnel(n, V);
  vec2 suv = gl_FragCoord.xy / u_viewport;
  float waterZ = a3dWaterLinearDepth(gl_FragCoord.z);
  float thickness;
  vec3 transmitted;
#if A3D_PRD10_WATER_HAS_SCENE
  transmitted = a3dWaterRefracted(suv, waterZ, n, V, v_worldPosition, footprintGradX, footprintGradY, thickness);
#else
  // Low path (§8.6): baked shore distance stands in for scene-depth thickness.
  thickness = max(v_shore, 0.0);
  vec3 T = exp(-max(u_absorption, vec3(0.0)) * thickness);
  if (u_sierraParams.w < 0.5) {
    transmitted = mix(u_shallowColor, u_deepColor, clamp(1.0 - T.g, 0.0, 1.0));
  } else {
    float clarity = max(u_sierraParams.x, 0.15);
    float turbidity = clamp(u_sierraParams.y, 0.0, 1.0);
    vec3 sDir = normalize(u_sunDirection);
    float sunY = max(sDir.y, 0.02);
    float cosT = sqrt(max(1.0 - (1.0 - sunY * sunY) / (1.333 * 1.333), 0.0625));
    float drop = thickness * 0.65;
    float downPath = drop / max(cosT, 0.25);
    vec3 absEff = max(u_absorption, vec3(0.0)) + vec3(0.45, 0.85, 1.10) * turbidity;
    vec3 T2 = exp(-(absEff * (thickness + downPath) + vec3(0.22) * thickness + vec3(0.03) * drop) / clarity);
    vec3 shallowBed = mix(u_shallowColor, vec3(0.06, 0.34, 0.36), 0.32);
    vec3 deepBasin = mix(u_deepColor, vec3(0.008, 0.055, 0.088), 0.38);
    float escape = smoothstep(0.105, 0.78, max(dot(V, n), 0.0));
    vec3 skyBackscatter = vec3(0.012, 0.045, 0.085) * max(u_skyHorizonColor, vec3(0.25)) * (0.3 + 0.7 * escape);
    transmitted = shallowBed * T2 + (deepBasin + skyBackscatter + u_scatterColor * u_sunColor * 0.35) * (1.0 - T2);
  }
#endif
${lowerWaterRadiance("glsl")}
}
`;


/**
 * WGSL twin (WebGPU, portable layout): the same Gerstner vertex, Sierra §8.6 water and §8.7 underwater fragments and
 * `a3d_prd10_world_light_fallback` terms as the GLSL above, reading the uniforms WaterRuntime binds by name. The device
 * injects the `aura` uniform block and `<name>Texture`/`<name>Sampler` pairs at `@aura3d-bindings` from
 * WATER_PORTABLE_BINDINGS. Clip z goes through the zero-to-one projection override like the other native scene programs.
 * Screen-footprint derivatives (`dpdx`/`dpdy`) are evaluated BEFORE `if (in.shore < 0.0) { discard; }` and every texture
 * lookup uses explicit `textureSampleLevel` so WGSL uniformity analysis passes unconditionally.
 */
const WATER_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_worldOffset", kind: "vec3" },
  { name: "u_waterHeight", kind: "float" },
  { name: "u_depthMode", kind: "vec2" },
  { name: "u_waves", kind: "vec4", arrayLength: 8 },
  { name: "u_waveSpeed", kind: "vec4", arrayLength: 8 },
  { name: "u_waveCount", kind: "float" },
  { name: "u_time", kind: "float" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_viewport", kind: "vec2" },
  { name: "u_near", kind: "float" },
  { name: "u_far", kind: "float" },
  ...flowBindings(waterRadiance.normals),
  ...Object.values(waterRadiance.inputs),
  { name: "u_viewDepth", kind: "vec4" },
  { name: "u_causticScale", kind: "float" },
  { name: "u_causticStrength", kind: "float" },
  { name: "u_absorption", kind: "vec3" },
  { name: "u_scatterColor", kind: "vec3" },
  { name: "u_deepColor", kind: "vec3" },
  { name: "u_shallowColor", kind: "vec3" },
  { name: "u_refractionStrength", kind: "float" },
  { name: "u_reflectionMode", kind: "float" },
  { name: "u_foamShoreDepth", kind: "float" },
  { name: "u_foamCrest", kind: "float" },
  { name: "u_sierraParams", kind: "vec4" },
  { name: "u_wakeRipples", kind: "vec4", arrayLength: 16 },
  { name: "u_wakeTrails", kind: "vec4", arrayLength: 16 },
  { name: "u_wakeMeta", kind: "vec4", arrayLength: 16 },
  { name: "u_skyHorizonColor", kind: "vec3" },
  { name: "u_shIrradiance", kind: "vec4", arrayLength: 9 },
  { name: "u_fogColor", kind: "vec3" },
  { name: "u_fogNearFar", kind: "vec2" },
  { name: "u_ambientSH", kind: "vec3" },
  { name: "u_surfaceColor", kind: "vec3" },
  { name: "u_deepGradient", kind: "vec3" },
  { name: "u_sceneDepth", kind: "texture2d" },
  { name: "u_sceneColor", kind: "texture2d" },
  { name: "u_planarReflection", kind: "texture2d" },
  { name: "u_foam", kind: "texture2d" }
];

const WATER_VARYINGS_WGSL = /* wgsl */ `
struct WaterVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPosition: vec3<f32>,
  @location(1) xz: vec2<f32>,
  @location(2) waveNormal: vec3<f32>,
  @location(3) crest: f32,
  @location(4) shore: f32,
};`;

const WATER_VERT_WGSL = /* wgsl */ `
// prd10.water — marker for the RenderDevice shader contract (WGSL twin of WATER_VERT_GLSL).
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${WATER_VARYINGS_WGSL}
fn a3dGerstnerPhase(i: i32, xz: vec2<f32>) -> vec3<f32> {
  let wave = aura.u_waves[i];
  let k = 6.2831853 / wave.w;
  let c = sqrt(9.81 / k) * aura.u_waveSpeed[i].x;
  return vec3<f32>(k * (dot(wave.xy, xz) - c * aura.u_time), wave.z / k, wave.z);
}
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_shore: f32) -> WaterVarying {
  var out: WaterVarying;
  let xz = a_position.xz + aura.u_worldOffset.xz;
  var p = vec3<f32>(xz.x, 0.0, xz.y);
  var tangent = vec3<f32>(1.0, 0.0, 0.0);
  var binormal = vec3<f32>(0.0, 0.0, 1.0);
  var j = 0.0;
  for (var i = 0; i < 8; i++) {
    if (f32(i) >= aura.u_waveCount) { break; }
    let d = aura.u_waves[i].xy;
    let ph = a3dGerstnerPhase(i, xz);
    let f = ph.x; let a = ph.y; let st = ph.z;
    p += vec3<f32>(d.x * a * cos(f), a * sin(f), d.y * a * cos(f));
    tangent += vec3<f32>(-d.x * d.x * st * sin(f), d.x * st * cos(f), -d.x * d.y * st * sin(f));
    binormal += vec3<f32>(-d.x * d.y * st * sin(f), d.y * st * cos(f), -d.y * d.y * st * sin(f));
    j += st * sin(f);
  }
  out.worldPosition = vec3<f32>(p.x, p.y + aura.u_waterHeight, p.z);
  out.xz = xz;
  out.waveNormal = normalize(cross(binormal, tangent));
  out.crest = 1.0 - j;
  out.shore = a_shore;
  let clip = aura.u_viewProjection * vec4<f32>(out.worldPosition, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

/** Shared fragment helpers (Sierra spectral slope field, wakes, Jacobian caustics, Voronoi foam, light fallback), WGSL. */
const WATER_HELPERS_WGSL = /* wgsl */ `
fn a3dTex(t: texture_2d<f32>, s: sampler, uv: vec2<f32>) -> vec4<f32> { return textureSampleLevel(t, s, uv, 0.0); }
fn a3dWaterLinearDepth(windowDepth: f32) -> f32 {
  let z = select(windowDepth, 1.0 - windowDepth, aura.u_depthMode.y == 1.0);
  if (aura.u_depthMode.y == 2.0) { return aura.u_near * pow(aura.u_far / aura.u_near, z); }
  if (aura.u_depthMode.x > 0.5) { return mix(aura.u_near, aura.u_far, z); }
  return (2.0 * aura.u_near * aura.u_far) / max(aura.u_far + aura.u_near - (z * 2.0 - 1.0) * (aura.u_far - aura.u_near), 1e-6);
}
fn a3dWaterSceneLinearDepth(uv: vec2<f32>) -> f32 {
  let packed = a3dTex(u_sceneDepthTexture, u_sceneDepthSampler, uv).rgb;
  let n = packed.r + packed.g / 255.0 + packed.b / 65025.0;
  return aura.u_near + n * (aura.u_far - aura.u_near);
}
${waterSampling("wgsl")}
fn a3dWaterFootprintLod(gradX: vec2f, gradY: vec2f, texelsPerMetre: f32) -> f32 {
  let dx = gradX * texelsPerMetre;
  let dy = gradY * texelsPerMetre;
  return 0.5 * log2(max(1.0, max(dot(dx, dx), dot(dy, dy))));
}
fn a3dSierraWakeEval(xz: vec2f, time: f32) -> vec3f {
  var slope = vec2f(0.0);
  var foam = 0.0;
  for (var i = 0; i < 16; i++) {
    let rip = aura.u_wakeRipples[i];
    if (rip.w <= 0.001) { continue; }
    let age = time - rip.z;
    if (age < 0.0 || age > 4.5) { continue; }
    let rel = xz - rip.xy;
    let r2 = dot(rel, rel);
    if (r2 > 64.0) { continue; }
    let r = sqrt(r2);
    let groupR = 0.25 + 1.45 * age;
    let invW = 1.0 / (0.22 + 0.24 * age);
    let envX = (r - groupR) * invW;
    let env = exp(-envX * envX);
    let phase = 14.0 * r - 24.0 * age + 2.35619;
    let decay = rip.w * exp(-0.78 * age) * (1.0 - smoothstep(3.4, 4.5, age));
    let packet = cos(phase) * env * inverseSqrt(1.0 + 3.0 * r) * decay;
    let dir = rel / max(0.02, r);
    slope += dir * (packet * 0.42);
    let splashRing = exp(-envX * envX * 1.4) * (1.0 - smoothstep(0.0, 0.9, age)) * decay;
    foam += splashRing * 0.55;
  }
  for (var i = 0; i < 16; i++) {
    let wakeMeta = aura.u_wakeMeta[i];
    if (wakeMeta.w <= 0.001) { continue; }
    let tr = aura.u_wakeTrails[i];
    let rel = xz - tr.xy;
    let r2 = dot(rel, rel);
    let beam = max(wakeMeta.y, 0.35);
    let reach = 8.0 + beam * 5.0 + wakeMeta.z * 2.5;
    if (r2 > reach * reach) { continue; }
    let fwd = tr.zw;
    let right = vec2f(fwd.y, -fwd.x);
    let along = dot(rel, fwd);
    let across = dot(rel, right);
    let astern = -along;
    let age = wakeMeta.z;
    let speedFactor = clamp(wakeMeta.x / 6.0, 0.15, 1.5);
    let fade = wakeMeta.w * speedFactor;
    let segLen = max(1.8, beam * 1.6 + age * 1.1);
    let longEnv = smoothstep(-beam * 0.9, beam * 0.35, astern) * exp(-max(astern, 0.0) * max(astern, 0.0) / (segLen * segLen * 2.2));
    if (longEnv <= 0.001) { continue; }
    let armOffset = beam * 0.48 + max(astern, 0.0) * 0.3536 + age * 0.52;
    let armWidth = 0.32 + 0.14 * beam + 0.12 * age;
    let dArm = abs(across) - armOffset;
    let armEnv = exp(-(dArm * dArm) / (armWidth * armWidth));
    let armSign = select(-1.0, 1.0, across >= 0.0);
    let kWake = 5.2 / max(0.5, sqrt(beam));
    let wavePhase = dArm * kWake - age * 6.5;
    let wedgeNormal = normalize(right * armSign - fwd * 0.3536);
    slope += wedgeNormal * (sin(wavePhase) * armEnv * longEnv * fade * 0.52);
    let transomWidth = beam * 0.44 + age * 0.28;
    let transomFoam = exp(-(across * across) / (transomWidth * transomWidth)) * longEnv * fade;
    let armFoam = armEnv * longEnv * smoothstep(-0.2, 0.8, cos(wavePhase)) * fade * 0.55;
    foam += transomFoam * 0.72 + armFoam;
  }
  return vec3f(slope, clamp(foam, 0.0, 1.0));
}
fn a3dWaterNormal(waveNormal: vec3<f32>, xz: vec2<f32>, time: f32) -> vec3<f32> {
  var gradient = vec2<f32>(0.0);
  var angle = 0.0;
  var frequency = 1.25;
  var amplitude = 1.0;
  var speed = 0.9;
  for (var i = 0; i < 5; i++) {
    let direction = vec2<f32>(sin(angle), cos(angle));
    let x = dot(direction, xz) * frequency + time * speed;
    let wave = exp(sin(x) - 1.0);
    gradient += direction * wave * cos(x) * frequency * amplitude;
    angle += 1232.399963;
    frequency *= 1.19;
    amplitude *= 0.8;
    speed *= 1.08;
  }
  gradient -= a3dWaterFlow(xz, time) * 0.6;
  let camDist = length(xz - aura.u_cameraPosition.xz);
  let distFade = 1.0 / (1.0 + camDist * 0.0085);
  gradient *= clamp(aura.u_normalScale, 0.0, 2.5) * 0.35 * distFade;
  return normalize(vec3<f32>(waveNormal.x - gradient.x, waveNormal.y, waveNormal.z - gradient.y));
}
fn a3dSierraNormal(waveNormal: vec3f, xz: vec2f, time: f32, gradX: vec2f, gradY: vec2f) -> vec4f {
  let wake = a3dSierraWakeEval(xz, time);
  if (aura.u_sierraParams.w < 0.5) {
    let classicN = a3dWaterNormal(waveNormal, xz, time);
    return vec4f(normalize(vec3f(classicN.x - wake.x, classicN.y, classicN.z - wake.y)), wake.z);
  }
  let lodMacro = clamp(a3dWaterFootprintLod(gradX, gradY, 128.0 / 26.4), 0.0, 6.5);
  let lodShort = clamp(a3dWaterFootprintLod(gradX, gradY, 128.0 / 5.82), 0.0, 6.5);
  let lodFine  = clamp(a3dWaterFootprintLod(gradX, gradY, 128.0 / 1.45), 0.0, 6.5);
  let lodAtlas = clamp(a3dWaterFootprintLod(gradX, gradY, 256.0 / 16.0), 0.0, 7.0);
  let flowVel = select(vec2f(0.46, 0.89) * 0.65, aura.u_flow0, length(aura.u_flow0) > 1e-4);
  let macroSlope = textureSampleLevel(u_normal0Texture, u_normal0Sampler, (xz - flowVel * time * 0.72) / 26.4, lodMacro).rg - vec2f(0.5);
  let q = xz + 0.16 * macroSlope;
  var micro = textureSampleLevel(u_normal0Texture, u_normal0Sampler, (q - flowVel * time * 1.15) / 5.82, lodShort).ba - vec2f(0.5);
  let chop = mat2x2f(0.2079, 0.9781, -0.9781, 0.2079);
  let chopT = mat2x2f(0.2079, -0.9781, 0.9781, 0.2079);
  let crossUv = (chop * (q + 0.12 * micro) + vec2f(0.22, -0.31) * time) / 7.8;
  let crossSlope = textureSampleLevel(u_normal0Texture, u_normal0Sampler, crossUv, max(lodShort, 0.5)).ba - vec2f(0.5);
  micro += 0.44 * (chopT * crossSlope);
  let rot = mat2x2f(0.891, 0.454, -0.454, 0.891);
  let fineUv = (rot * (q + 0.06 * micro) - flowVel * time * 0.9) / 1.45;
  let fine = textureSampleLevel(u_normal0Texture, u_normal0Sampler, fineUv, lodFine).ba - vec2f(0.5);
  let gustPatch = textureSampleLevel(u_foamTexture, u_foamSampler, (xz - flowVel * time * 1.45) * 0.022, lodAtlas);
  let gust = 0.52 + 0.48 * smoothstep(0.28, 0.74, gustPatch.b + 0.36 * (gustPatch.g - 0.5));
  let atlasSlope = (textureSampleLevel(u_foamTexture, u_foamSampler, (xz + flowVel * time * 0.45) / 4.2, lodAtlas).rg - vec2f(0.5)) * 0.32;
  var flowDetail = vec2f(0.0);
  if (aura.u_flow1.x > 0.5) { flowDetail = a3dWaterFlow(xz, time) * 0.28; }
  let camDist = length(xz - aura.u_cameraPosition.xz);
  let horizonCalm = 1.0 / (1.0 + camDist * 0.0025);
  let windForce = clamp(aura.u_sierraParams.z, 0.0, 3.0) * clamp(aura.u_normalScale, 0.0, 2.5);
  let totalSlope = (macroSlope * 0.48 + (micro * 0.44 + fine * 0.28 + atlasSlope) * gust) * windForce * horizonCalm - flowDetail + wake.xy;
  return vec4f(normalize(vec3f(waveNormal.x - totalSlope.x, waveNormal.y, waveNormal.z - totalSlope.y)), wake.z);
}
fn a3dWaterFresnel(n: vec3<f32>, V: vec3<f32>) -> f32 { return 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0); }
fn a3dWaterHash21(point: vec2f) -> f32 {
  var p = fract(point * vec2f(123.34, 456.21));
  p += vec2f(dot(p, p + vec2f(45.32)));
  return fract(p.x * p.y);
}
fn a3dWaterValueNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2f(3.0) - 2.0 * f);
  return mix(mix(a3dWaterHash21(i), a3dWaterHash21(i + vec2f(1.0, 0.0)), u.x),
             mix(a3dWaterHash21(i + vec2f(0.0, 1.0)), a3dWaterHash21(i + vec2f(1.0)), u.x), u.y);
}
fn a3dWaterCaustics(p: vec2f, time: f32) -> f32 {
  let base = floor(p);
  let cell = fract(p);
  var nearest = 8.0;
  var second = 8.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let neighbor = vec2f(f32(x), f32(y));
      let id = base + neighbor;
      let h1 = a3dWaterHash21(id);
      let h2 = a3dWaterHash21(id + vec2f(19.19, 7.71));
      let point = neighbor + vec2f(0.5) + 0.38 * vec2f(sin(time * 0.65 + h1 * 6.2831853), cos(time * 0.58 + h2 * 6.2831853));
      let d = length(point - cell);
      if (d < nearest) { second = nearest; nearest = d; } else if (d < second) { second = d; }
    }
  }
  return 1.0 - smoothstep(0.015, 0.14, second - nearest);
}
fn a3dFocusProjection(n: vec2f, r: vec2f) -> vec2f {
  return n + r * dot(n, r);
}
fn a3dSierraCaustics(receiverXZ: vec2f, drop: f32, sunDir: vec3f, gradX: vec2f, gradY: vec2f) -> f32 {
  let invPeriod = 1.0 / max(1.2, 2.91 * aura.u_causticScale);
  let lod = clamp(a3dWaterFootprintLod(gradX, gradY, 128.0 * invPeriod), 0.0, 4.0);
  let visible = smoothstep(0.03, 0.30, drop) * (1.0 - smoothstep(1.92, 5.2, drop))
              * (1.0 - smoothstep(0.5, 3.0, lod)) * smoothstep(0.04, 0.22, sunDir.y);
  if (visible < 0.002 || aura.u_causticStrength <= 0.0) { return 1.0; }
  let invCos = 0.7502 * inverseSqrt(0.43720 + 0.56280 * sunDir.y * sunDir.y);
  let r = sunDir.xz * invCos;
  let still = receiverXZ + r * drop;
  let drift = select(vec2f(0.46, 0.89) * 0.65, aura.u_flow0, length(aura.u_flow0) > 1e-4);
  let force = clamp(aura.u_sierraParams.z, 0.2, 2.5);
  let strength = 0.412 * force;
  let travel = strength * min(drop, 1.63) * (1.0 - sunDir.y * invCos);
  let m = textureSampleLevel(u_normal0Texture, u_normal0Sampler, (still - drift * aura.u_time * 0.72) / 26.4, max(0.0, lod - 1.98)).rg - vec2f(0.5);
  let slow = travel * a3dFocusProjection(m, r);
  let qWorld = still + slow + 0.16 * m - drift * aura.u_time * 1.15;
  var q = qWorld * invPeriod;
  let n0 = textureSampleLevel(u_normal0Texture, u_normal0Sampler, q, lod).ba - vec2f(0.5);
  let shift = travel * a3dFocusProjection(n0, r);
  let fast = 0.545 * shift * inverseSqrt(1.0 + 164.0 * dot(shift, shift));
  q += fast * invPeriod;
  let span = 0.058 + 0.011 * min(2.0, drop);
  let e = vec2f(span * invPeriod, 0.0);
  let sx = textureSampleLevel(u_normal0Texture, u_normal0Sampler, q + e, lod).ba - textureSampleLevel(u_normal0Texture, u_normal0Sampler, q - e, lod).ba;
  let sz = textureSampleLevel(u_normal0Texture, u_normal0Sampler, q + e.yx, lod).ba - textureSampleLevel(u_normal0Texture, u_normal0Sampler, q - e.yx, lod).ba;
  let power = 0.5 * travel / span;
  let N = 0.425 * strength * (m + n0);
  let a = power * a3dFocusProjection(sx, r) - r * N.x;
  let b = power * a3dFocusProjection(sz, r) - r * N.y;
  let trace = a.x + b.y;
  let J = 1.0 - trace + a.x * b.y - a.y * b.x;
  let strain = dot(a, a) + dot(b, b);
  let stretch = 2.0 - 2.0 * trace + strain;
  let scatter = 0.176 + 0.052 * lod;
  let variance = scatter * scatter;
  let fold = variance / (variance * (stretch + variance + 0.42) + J * J)
           - variance / (variance * (2.42 + variance) + 1.0);
  let diffuse = trace * inverseSqrt(1.0 + trace * trace);
  let local = 1.0 + 0.515 * diffuse + 2.22 * fold;
  let flux = 1.0 + clamp(dot(N, sunDir.xz) / max(0.25, sunDir.y), -0.4, 0.47);
  return clamp(mix(1.0, flux * local, visible * clamp(aura.u_causticStrength, 0.0, 2.0)), 0.45, 3.2);
}
fn a3dWaterFoam(xz: vec2f, thickness: f32, crest: f32, gradX: vec2f, gradY: vec2f, wakeFoam: f32) -> f32 {
  if (aura.u_foamCrest >= 1.5) { return 0.0; }
  let shoreBand = select(0.0, 1.0 - smoothstep(0.0, max(aura.u_foamShoreDepth, 0.02), thickness), aura.u_foamShoreDepth > 0.0 && thickness > 0.001);
  if (aura.u_sierraParams.w < 0.5) {
    let n1 = a3dWaterValueNoise(xz * 2.8 + vec2f(aura.u_time * 0.14, aura.u_time * 0.08));
    let n2 = a3dWaterValueNoise(xz * 7.2 - vec2f(aura.u_time * 0.2, 0.0));
    let laceNoise = n1 * 0.65 + n2 * 0.35;
    let shoreFoam = smoothstep(0.32, 0.62, shoreBand * (0.45 + laceNoise * 0.85));
    let crestFoam = (1.0 - smoothstep(aura.u_foamCrest - 0.15, aura.u_foamCrest, crest)) * smoothstep(0.45, 0.8, laceNoise) * 0.5;
    return clamp(clamp(shoreFoam + crestFoam, 0.0, 1.0) + wakeFoam, 0.0, 1.0);
  }
  let foamLod = clamp(a3dWaterFootprintLod(gradX, gradY, 256.0 / 3.5), 0.0, 6.0);
  let drift = select(vec2f(0.46, 0.89) * 0.35, aura.u_flow0, length(aura.u_flow0) > 1e-4);
  let fA = textureSampleLevel(u_foamTexture, u_foamSampler, xz * 0.42 - drift * aura.u_time * 0.09, foamLod);
  let fB = textureSampleLevel(u_foamTexture, u_foamSampler, xz * 0.96 + drift.yx * vec2f(-1.0, 1.0) * aura.u_time * 0.11, min(foamLod + 0.5, 6.0));
  let edgeA = 1.0 - smoothstep(0.02, 0.22, fA.a);
  let edgeB = 1.0 - smoothstep(0.02, 0.24, fB.a);
  let voronoiLace = clamp(edgeA * 0.68 + edgeB * 0.42 + fA.b * 0.12, 0.0, 1.0);
  let shoreCurve = pow(shoreBand, 1.85);
  let tightRim = pow(shoreBand, 4.2);
  let shoreFoam = clamp(tightRim * (0.42 + 0.46 * voronoiLace) + smoothstep(0.30, 0.78, shoreCurve * voronoiLace) * 0.62, 0.0, 0.82);
  let crestFoam = (1.0 - smoothstep(aura.u_foamCrest - 0.14, aura.u_foamCrest, crest)) * smoothstep(0.42, 0.82, voronoiLace) * 0.45;
  let wakeLace = wakeFoam * (0.38 + 0.68 * voronoiLace);
  return clamp(clamp(shoreFoam + crestFoam, 0.0, 0.85) + wakeLace, 0.0, 0.92);
}
fn a3dDirectSpecularGGX(n: vec3<f32>, V: vec3<f32>, L: vec3<f32>, roughness: f32) -> vec3<f32> {
  let H = normalize(V + L);
  let ndh = max(dot(n, H), 0.0);
  let a = max(roughness * roughness, 0.02);
  let a2 = a * a;
  let d = ndh * ndh * (a2 - 1.0) + 1.0;
  return aura.u_sunColor * (a2 / max(3.14159265 * d * d, 1e-4)) * 0.25;
}
fn a3dWorldEnvSpecular(R: vec3<f32>, roughness: f32) -> vec3<f32> {
  let f = pow(1.0 - clamp(R.y, 0.0, 1.0), 3.0);
  return aura.u_skyHorizonColor * (0.04 + 0.96 * f) * (1.0 - roughness * 0.8);
}
fn a3dApplyFog(color: vec3<f32>, worldPos: vec3<f32>) -> vec3<f32> {
  let d = distance(aura.u_cameraPosition, worldPos);
  let f = clamp((d - aura.u_fogNearFar.x) / max(aura.u_fogNearFar.y - aura.u_fogNearFar.x, 1e-4), 0.0, 1.0);
  return mix(color, aura.u_fogColor, f);
}
`;

function waterFragWgsl(hasScene: boolean): string {
  return /* wgsl */ `
// prd10.water — marker for the RenderDevice shader contract (WGSL twin of WATER_FRAG_GLSL, HAS_SCENE ${hasScene ? 1 : 0}).
/* @aura3d-bindings */
${WATER_VARYINGS_WGSL}
${WATER_HELPERS_WGSL}
@fragment fn fs_main(in: WaterVarying) -> @location(0) vec4<f32> {
  let footprintGradX = dpdx(in.xz);
  let footprintGradY = dpdy(in.xz);
  if (in.shore < 0.0) { discard; }
  let sierraN = a3dSierraNormal(in.waveNormal, in.xz, aura.u_time, footprintGradX, footprintGradY);
  let n = sierraN.xyz;
  let wakeFoam = sierraN.w;
  let V = normalize(aura.u_cameraPosition - in.worldPosition);
  let F = a3dWaterFresnel(n, V);
  let suv = in.position.xy / aura.u_viewport;
  let waterZ = a3dWaterLinearDepth(in.position.z);
  var thickness = 0.0;
  var transmitted = vec3<f32>(0.0);
${hasScene ? `  let sceneZ = a3dWaterSceneLinearDepth(suv);
  thickness = max(sceneZ - waterZ, 0.0);
  var ruv = suv + n.xz * vec2f(1.0, -1.0) * aura.u_refractionStrength * clamp(thickness * 0.45, 0.0, 1.0);
  let refractedZ = a3dWaterSceneLinearDepth(ruv);
  if (refractedZ < waterZ) { ruv = suv; } else { thickness = max(refractedZ - waterZ, 0.0); }
  let ray = in.worldPosition - aura.u_cameraPosition;
  let rayLen = max(length(ray), 0.0001);
  let opticalDepth = min(1000.0, thickness * select(rayLen / max(waterZ, 0.0001), 1.0, aura.u_depthMode.x > 0.5));
  let receiver = in.worldPosition + ray * (opticalDepth / rayLen);
  let drop = max(in.worldPosition.y - receiver.y, 0.0);
  var refracted = a3dTex(u_sceneColorTexture, u_sceneColorSampler, ruv).rgb;
  if (aura.u_sierraParams.w < 0.5) {
    let xz = (receiver.xz + aura.u_sunDirection.xz * drop / max(0.05, aura.u_sunDirection.y)) * (2.0 / aura.u_causticScale);
    let warp = (vec2f(a3dWaterValueNoise(xz * 0.48 + vec2f(aura.u_time * 0.07, 0.0)),
      a3dWaterValueNoise(xz * 0.48 + vec2f(5.2, 1.3) - vec2f(0.0, aura.u_time * 0.06))) - vec2f(0.5)) * 1.15;
    let cA = a3dWaterCaustics((xz + warp) * 0.68 + n.xz * 0.35, aura.u_time * 0.8);
    let cB = a3dWaterCaustics((xz - warp * 0.7) * 1.08 + vec2f(3.7, 1.9), aura.u_time * 0.68 + 2.0);
    let caustic = clamp(0.58 * cA + 0.42 * cB, 0.0, 1.0);
    let causticMask = smoothstep(0.06, 0.32, thickness) * exp(-0.82 * thickness);
    refracted = refracted * (1.0 + caustic * aura.u_causticStrength * causticMask * max(0.0, aura.u_sunDirection.y));
    let T = exp(-max(aura.u_absorption, vec3f(0.0)) * opticalDepth);
    transmitted = refracted * T + aura.u_scatterColor * aura.u_sunColor * (vec3f(1.0) - T);
  } else {
    let sDir = normalize(aura.u_sunDirection);
    let causticGain = a3dSierraCaustics(receiver.xz, drop, sDir, footprintGradX, footprintGradY);
    refracted = refracted * causticGain;
    let clarity = max(aura.u_sierraParams.x, 0.15);
    let turbidity = clamp(aura.u_sierraParams.y, 0.0, 1.0);
    let sunY = max(sDir.y, 0.02);
    let cosT = sqrt(max(1.0 - (1.0 - sunY * sunY) / (1.333 * 1.333), 0.0625));
    let downPath = min(drop / max(cosT, 0.25), opticalDepth * 1.95);
    let absorption = max(aura.u_absorption, vec3f(0.0)) + vec3f(0.45, 0.85, 1.10) * turbidity;
    let returnWeight = smoothstep(0.04, 0.35, drop) * (1.0 - smoothstep(2.5, 6.0, drop));
    let tauR = (drop / clarity) * (absorption + vec3f(0.03));
    let poly = vec3f(1.0) + tauR * (vec3f(5.8254) + tauR * (vec3f(2.6168) + vec3f(29.6214) * tauR));
    refracted = refracted * (poly / max(poly - 0.47459 * returnWeight * min(refracted, vec3f(0.81)), vec3f(0.25)));
    let tau = (absorption * (opticalDepth + downPath) + vec3f(0.22) * opticalDepth + vec3f(0.03) * drop) / clarity;
    let T = exp(-tau);
    let veil = vec3f(1.0) - exp(-(absorption + vec3f(0.22)) * opticalDepth / clarity);
    let escape = smoothstep(0.105, 0.78, max(dot(V, n), 0.0));
    let sunLit = clamp(sDir.y * 1.4, 0.15, 1.0);
    let sunward = clamp(0.66 + 1.45 * dot(n.xz, sDir.xz), 0.25, 1.25);
    let clearGlow = (vec3f(0.008, 0.052, 0.044) + vec3f(0.025, 0.088, 0.068) * exp(-0.75 * drop)) * (0.45 + 0.55 * sunLit);
    let basin = mix(clearGlow, vec3f(0.095, 0.068, 0.034), turbidity * 0.65);
    let skyReturn = (vec3f(0.014, 0.048, 0.095) + vec3f(0.006, 0.022, 0.042) * sunLit * sunward) * max(aura.u_skyHorizonColor, vec3f(0.25));
    let column = basin * (0.35 + 0.75 * escape) + skyReturn * (0.25 + 0.75 * escape) + aura.u_scatterColor * aura.u_sunColor * 0.55;
    transmitted = refracted * T + column * veil;
  }` : `  thickness = max(in.shore, 0.0);
  let T = exp(-max(aura.u_absorption, vec3f(0.0)) * thickness);
  if (aura.u_sierraParams.w < 0.5) {
    transmitted = mix(aura.u_shallowColor, aura.u_deepColor, clamp(1.0 - T.g, 0.0, 1.0));
  } else {
    let clarity = max(aura.u_sierraParams.x, 0.15);
    let turbidity = clamp(aura.u_sierraParams.y, 0.0, 1.0);
    let sDir = normalize(aura.u_sunDirection);
    let sunY = max(sDir.y, 0.02);
    let cosT = sqrt(max(1.0 - (1.0 - sunY * sunY) / (1.333 * 1.333), 0.0625));
    let drop = thickness * 0.65;
    let downPath = drop / max(cosT, 0.25);
    let absEff = max(aura.u_absorption, vec3f(0.0)) + vec3f(0.45, 0.85, 1.10) * turbidity;
    let T2 = exp(-(absEff * (thickness + downPath) + vec3f(0.22) * thickness + vec3f(0.03) * drop) / clarity);
    let shallowBed = mix(aura.u_shallowColor, vec3f(0.06, 0.34, 0.36), 0.32);
    let deepBasin = mix(aura.u_deepColor, vec3f(0.008, 0.055, 0.088), 0.38);
    let escape = smoothstep(0.105, 0.78, max(dot(V, n), 0.0));
    let skyBackscatter = vec3f(0.012, 0.045, 0.085) * max(aura.u_skyHorizonColor, vec3f(0.25)) * (0.3 + 0.7 * escape);
    transmitted = shallowBed * T2 + (deepBasin + skyBackscatter + aura.u_scatterColor * aura.u_sunColor * 0.35) * (vec3f(1.0) - T2);
  }`}
${lowerWaterRadiance("wgsl")}
}
`;
}

const UNDERWATER_FRAG_WGSL = /* wgsl */ `
// prd10.water — marker for the RenderDevice shader contract (WGSL twin of UNDERWATER_FRAG_GLSL).
/* @aura3d-bindings */
${WATER_VARYINGS_WGSL}
${WATER_HELPERS_WGSL}
@fragment fn fs_main(in: WaterVarying) -> @location(0) vec4<f32> {
  let footprintGradX = dpdx(in.xz);
  let footprintGradY = dpdy(in.xz);
  if (in.shore < 0.0) { discard; }
  let n = a3dSierraNormal(in.waveNormal, in.xz, aura.u_time, footprintGradX, footprintGradY).xyz;
  let ray = in.worldPosition - aura.u_cameraPosition;
  let path = length(ray);
  let V = ray / max(path, 1e-4);
  let cosI = clamp(dot(-V, -n), 0.0, 1.0);
  let sinT2 = 1.33 * 1.33 * (1.0 - cosI * cosI);
  let T = exp(-max(aura.u_absorption, vec3<f32>(0.0)) * min(path, 1000.0));
  var color = mix(aura.u_deepGradient, aura.u_surfaceColor, T);
  if (sinT2 <= 1.0) {
    color += T * aura.u_sunColor * 0.35 * a3dWaterFresnel(n, -V);
  }
  return vec4<f32>(a3dApplyFog(color, in.worldPosition), 1.0);
}
`;

/** Full §8.6 program. `hasScene`/`planar` bake the feature defines. */
export function waterShaderSources(options: { readonly hasScene: boolean; readonly planar: boolean }): ShaderSources {
  const defines = `#define A3D_PRD10_WATER_HAS_SCENE ${options.hasScene ? 1 : 0}\n`;
  return {
    label: "prd10-water",
    marker: "prd10.water",
    vertex: WATER_VERT_GLSL,
    // The define goes after `#version` (GLSL ES requires `#version` first; prefixing it failed every water compile).
    fragment: WATER_FRAG_GLSL.replace("#version 300 es\n", `#version 300 es\n${defines}`),
    webgpu: { vertex: WATER_VERT_WGSL, fragment: waterFragWgsl(options.hasScene) },
    portableBindings: WATER_PORTABLE_BINDINGS
  };
}

/**
 * The §8.6 underwater shell program: the surface re-drawn back-face with a
 * Snell's window (total internal reflection outside the 48.6° cone) and the
 * depth-graded underwater gradient as background tint.
 */
const UNDERWATER_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
// prd10.water — marker for the RenderDevice shader contract.
in vec3 v_worldPosition;
in vec2 v_xz;
in vec3 v_waveNormal;
in float v_crest;
in float v_shore;
out vec4 o_color;
uniform vec3 u_cameraPosition;   // bound by WaterRuntime; the shared chunks read it but do not declare it
${a3d_prd10_world_light_fallback.glsl}
${a3d_prd10_water.glsl}
uniform vec3 u_surfaceColor;   // gradient top (#2a8fb0)
uniform vec3 u_deepGradient;   // gradient bottom (#021018)
uniform float u_waterHeight;   // rest surface Y (declared in the vertex stage too)
void main() {
  vec2 footprintGradX = dFdx(v_xz);
  vec2 footprintGradY = dFdy(v_xz);
  if (v_shore < 0.0) discard; // outside the polygon / circle shape (the grid is the shape's bounding square)
  float wakeFoam = 0.0;
  vec3 n = a3dSierraNormal(v_waveNormal, v_xz, u_time, footprintGradX, footprintGradY, wakeFoam);
  vec3 ray = v_worldPosition - u_cameraPosition;
  float path = length(ray);
  vec3 V = ray / max(path, 1e-4);
  float cosI = clamp(dot(-V, -n), 0.0, 1.0);
  // Snell's window: total internal reflection beyond the 48.6° critical cone
  // (sin²θc = 1/1.33²). Below it the surface refracts the sky gradient.
  float sinT2 = 1.33 * 1.33 * (1.0 - cosI * cosI);
  vec3 T = exp(-max(u_absorption, vec3(0.0)) * min(path, 1000.0));
  vec3 color = mix(u_deepGradient, u_surfaceColor, T);
  if (sinT2 <= 1.0) {
    color += T * a3dSunIrradiance() * 0.35 * a3dWaterFresnel(n, -V);
  }
  o_color = vec4(a3dApplyFog(color, v_worldPosition), 1.0);
}
`;

/** Underwater back-face program (§8.7) — drawn when the camera is submerged. */
export function underwaterShaderSources(): ShaderSources {
  return {
    label: "prd10-water-underwater",
    marker: "prd10.water",
    vertex: WATER_VERT_GLSL,
    fragment: UNDERWATER_FRAG_GLSL,
    webgpu: { vertex: WATER_VERT_WGSL, fragment: UNDERWATER_FRAG_WGSL },
    portableBindings: WATER_PORTABLE_BINDINGS
  };
}
