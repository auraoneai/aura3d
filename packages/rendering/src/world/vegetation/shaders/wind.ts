/**
 * `a3d_prd10_wind` — PRD-10 §8.2 wind chunk (frozen C-26 `WIND_CHUNK`).
 * Shared by foliage, grass and the depth pass (`prd10.wind` feature, hook
 * `vertex:deform`). Length-preserving offset, quadratic-in-height bend.
 */
import { shaderChunk, type ShaderChunk } from "../../../contracts/program.js";
import { registerStockPrd10WindDeformHooks } from "../../../program/StockRegistries.js";

/** `a3dWindOffset` body, shared by the Path S UBO chunk and the Path G deform chunk. */
const WIND_OFFSET_FN_GLSL = /* glsl */ `
vec3 a3dWindOffset(vec3 localPos, vec3 instanceOrigin, vec4 weights /* vertex colour */, float assetHeight) {
  vec2 dir = u_windDirStrength.xy; float strength = u_windDirStrength.z; float t = u_windDirStrength.w;
  vec2 gustUv = instanceOrigin.xz * u_windGust.y - dir * t * 0.08;
  float gust = texture(u_windNoise, gustUv).r * u_windGust.x;
  float h = clamp(localPos.y / max(assetHeight, 0.01), 0.0, 1.0);
  float bend = (strength + gust) * h * h * weights.r;                  // trunk/branch bend, quadratic in height
  float sway = sin(t * (1.1 + weights.b) + dot(instanceOrigin.xz, vec2(0.37, 0.71))) * 0.25 * strength * weights.r;
  vec3 offset = vec3(dir.x, 0.0, dir.y) * (bend + sway) * 0.35 * assetHeight;
  float flutter = sin(t * 7.3 + weights.b * 6.2831 + dot(localPos, vec3(2.1, 1.7, 2.9))) * 0.035 * (strength + gust) * weights.g;
  offset += vec3(flutter, flutter * 0.4, -flutter);
  // length preservation: keep the vertex on a sphere around the root to avoid stretching
  vec3 bent = localPos + offset;
  float len = length(localPos);
  if (len < 1e-5) return vec3(0.0);                                    // root vertex (WindCpu parity)
  return normalize(bent) * len - localPos;                             // length-preserving offset
}
`;

const glsl = /* glsl */ `
layout(std140) uniform A3DWind {
  vec4 u_windDirStrength;   // dir.xz, strength, time
  vec4 u_windGust;          // gustStrength, 1/gustScale, -, -
};
uniform sampler2D u_windNoise; // 64² RG8, repeat
${WIND_OFFSET_FN_GLSL}`;

const wgsl = /* wgsl */ `
struct A3DWind {
  dirStrength : vec4f,   // dir.xz, strength, time
  gust : vec4f,          // gustStrength, 1/gustScale, -, -
};
@group(0) @binding(0) var<uniform> u_wind : A3DWind;
@group(0) @binding(1) var u_windNoise : texture_2d<f32>;
@group(0) @binding(2) var u_windNoiseSampler : sampler;

fn a3dWindOffset(localPos : vec3f, instanceOrigin : vec3f, weights : vec4f, assetHeight : f32) -> vec3f {
  let dir = u_wind.dirStrength.xy;
  let strength = u_wind.dirStrength.z;
  let t = u_wind.dirStrength.w;
  let gustUv = instanceOrigin.xz * u_wind.gust.y - dir * t * 0.08;
  let gust = textureSample(u_windNoise, u_windNoiseSampler, gustUv).r * u_wind.gust.x;
  let h = clamp(localPos.y / max(assetHeight, 0.01), 0.0, 1.0);
  let bend = (strength + gust) * h * h * weights.r;
  let sway = sin(t * (1.1 + weights.b) + dot(instanceOrigin.xz, vec2f(0.37, 0.71))) * 0.25 * strength * weights.r;
  var offset = vec3f(dir.x, 0.0, dir.y) * (bend + sway) * 0.35 * assetHeight;
  let flutter = sin(t * 7.3 + weights.b * 6.2831 + dot(localPos, vec3f(2.1, 1.7, 2.9))) * 0.035 * (strength + gust) * weights.g;
  offset = offset + vec3f(flutter, flutter * 0.4, -flutter);
  let bent = localPos + offset;
  return normalize(bent) * length(localPos) - localPos;
}
`;

export const a3d_prd10_wind: ShaderChunk = {
  name: "a3d_prd10_wind",
  owner: "prd10",
  stage: "vertex",
  glsl,
  wgsl
};

/**
 * #1143 — `a3d_prd10_wind_deform`: the generated-program (C-02, Path G) form
 * of the wind chunk at `vertex:deform`. The generated path binds per-draw
 * uniforms by name and only assigns binding points for AuraFrame/AuraLights,
 * so an `A3DWind` block there would alias binding 0 (AuraFrame). This chunk
 * declares the same two vec4s as plain uniforms (bound by the `prd10.wind`
 * feature's `bindUniforms`) and defines the canonical C-18 entry
 * `a3dDeform(inout vec4, inout vec3, inout vec4)` that the generator and the
 * PRD-02 depth library call.
 *
 * Instance origin: the attribute-instancing translation column when present.
 * Weights: vertex colour when present, else a trunk-bend default. A program
 * that already defines a C-18 entry (prd06.deform, emitted first by id
 * order) sets `A3D_DEFORM_ENTRY` and exports `a3dDeformBeforeWind`, so wind
 * composes after morph/skin instead of silently suppressing either effect.
 */
const deformGlsl = /* glsl */ `
uniform vec4 u_windDirStrength;   // dir.xz, strength, time
uniform vec4 u_windGust;          // gustStrength, 1/gustScale, -, -
uniform sampler2D u_windNoise;    // 64² RG8, repeat
uniform float u_windAssetHeight;  // metres, asset bounds height
${WIND_OFFSET_FN_GLSL}
void a3dDeform(inout vec4 localPos, inout vec3 localNormal, inout vec4 localTangent) {
#ifdef A3D_DEFORM_ENTRY
  a3dDeformBeforeWind(localPos, localNormal, localTangent);
#endif
  vec3 origin = vec3(0.0);
#if defined(USE_INSTANCING) && defined(A3D_STAGE_VERTEX)
  origin = a_instanceMatrix3.xyz;
#endif
  vec4 weights = vec4(1.0, 1.0, 0.5, 1.0);
#if defined(VERTEX_COLORS) && defined(A3D_STAGE_VERTEX)
  weights = a_color;
#endif
  localPos.xyz += a3dWindOffset(localPos.xyz, origin, weights, max(u_windAssetHeight, 0.01));
}
`;

export const a3d_prd10_wind_deform: ShaderChunk = {
  name: "a3d_prd10_wind_deform",
  owner: "prd10",
  stage: "vertex",
  glsl: deformGlsl,
  wgsl
};

/**
 * True when a feature is the stock `prd10.wind` deform: its only chunk is the registered built-in
 * `a3d_prd10_wind_deform` object, so native WGSL twins (generated PBR, PRD-02 depth) reproduce exactly
 * what the GLSL programs splice. A replaced chunk or feature is never trusted by id alone.
 */
export function isStockPrd10WindDeform(feature: { readonly id: string; readonly chunks: readonly string[] }): boolean {
  return feature.id === "prd10.wind" && feature.chunks.length === 1 && feature.chunks[0] === a3d_prd10_wind_deform.name
    && shaderChunk(a3d_prd10_wind_deform.name) === a3d_prd10_wind_deform;
}

/**
 * WGSL twin of `a3dWindOffset` reading the plain deform uniforms from a struct (`m.windDirStrength`, `m.windGust`)
 * and the gust noise as `<tex>`/`<sampler>`. Vertex stages have no derivatives, so the noise is read at LOD 0
 * (what GLSL texture() does in a vertex shader).
 */
export function prd10WindOffsetWgsl(fn: string, dirStrength: string, gustParams: string, texture: string, sampler: string): string {
  return `
fn ${fn}(localPos: vec3<f32>, instanceOrigin: vec3<f32>, weights: vec4<f32>, assetHeight: f32) -> vec3<f32> {
  let dir = ${dirStrength}.xy;
  let strength = ${dirStrength}.z;
  let t = ${dirStrength}.w;
  let gustUv = instanceOrigin.xz * ${gustParams}.y - dir * t * 0.08;
  let gust = textureSampleLevel(${texture}, ${sampler}, gustUv, 0.0).r * ${gustParams}.x;
  let h = clamp(localPos.y / max(assetHeight, 0.01), 0.0, 1.0);
  let bend = (strength + gust) * h * h * weights.r;
  let sway = sin(t * (1.1 + weights.b) + dot(instanceOrigin.xz, vec2<f32>(0.37, 0.71))) * 0.25 * strength * weights.r;
  var offset = vec3<f32>(dir.x, 0.0, dir.y) * (bend + sway) * 0.35 * assetHeight;
  let flutter = sin(t * 7.3 + weights.b * 6.2831 + dot(localPos, vec3<f32>(2.1, 1.7, 2.9))) * 0.035 * (strength + gust) * weights.g;
  offset = offset + vec3<f32>(flutter, flutter * 0.4, -flutter);
  let bent = localPos + offset;
  let len = length(localPos);
  if (len < 1e-5) { return vec3<f32>(0.0); }
  return normalize(bent) * len - localPos;
}`;
}

registerStockPrd10WindDeformHooks(isStockPrd10WindDeform, prd10WindOffsetWgsl);
