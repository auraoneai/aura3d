/**
 * The Path S terrain program as one `ShaderSources` for both backends: the
 * tint-only GLSL pair (`TERRAIN_VERT_GLSL` + `TERRAIN_FRAG_SOLID_GLSL`) for
 * WebGL2 and a portable-binding WGSL twin for WebGPU. Before this the terrain
 * pass handed the device GLSL only, so on WebGPU `createShaderProgram` threw
 * `WGSL_PROGRAM_MISSING`, the pass recorded a compile failure and terrain never
 * drew there.
 *
 * The WGSL twin is the same algorithm: CDLOD patch displacement with the
 * bilinear height fetch and geometric morph, macro normal from four height
 * texels, splat weights renormalized by the solid-mode height blend (macro
 * variation only; no layer texture arrays), hole discard and the key/ambient
 * light. Every filtered fetch runs at the top of the fragment entry, in
 * uniform control flow.
 */
import type { PortableShaderBinding, ShaderSources } from "../../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../../webgpu/ProjectionClip.js";
import { TERRAIN_FRAG_SOLID_GLSL, TERRAIN_VERT_GLSL } from "./terrain.vert.glsl.js";

/** Uniforms and textures of the Path S terrain program (names match the GLSL uniforms `TerrainRuntime` binds). */
export const TERRAIN_PATH_S_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_terrain", kind: "vec4" },
  { name: "u_morph", kind: "vec4", arrayLength: 8 },
  { name: "u_heightScale", kind: "float" },
  { name: "u_heightTexSize", kind: "vec2" },
  { name: "u_gridDim", kind: "float" },
  { name: "u_layerParams", kind: "vec4", arrayLength: 8 },
  { name: "u_layerTintOrm", kind: "vec4", arrayLength: 8 },
  { name: "u_terrainWorldSize", kind: "float" },
  { name: "u_terrainHeightScale", kind: "float" },
  { name: "u_layerCount", kind: "float" },
  { name: "u_ambient", kind: "vec3" },
  { name: "u_keyLightDir", kind: "vec3" },
  { name: "u_keyLightColor", kind: "vec3" },
  { name: "u_height", kind: "texture2d" },
  { name: "u_splat0", kind: "texture2d" },
  { name: "u_splat1", kind: "texture2d" },
  { name: "u_holes", kind: "texture2d" },
  { name: "u_macroVariation", kind: "texture2d" }
];

const TERRAIN_VARYINGS_WGSL = /* wgsl */ `
struct TerrainVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPosition: vec3<f32>,
  @location(1) terrainUv: vec2<f32>,
};

fn a3dTerrainHeightBilinear(uv: vec2<f32>) -> f32 {
  let size = aura.u_heightTexSize;
  let p = uv * (size - vec2<f32>(1.0));
  let i = vec2<i32>(floor(p));
  let hi = vec2<i32>(size) - vec2<i32>(1);
  let f = fract(p);
  let h00 = textureLoad(u_heightTexture, clamp(i, vec2<i32>(0), hi), 0).r;
  let h10 = textureLoad(u_heightTexture, clamp(i + vec2<i32>(1, 0), vec2<i32>(0), hi), 0).r;
  let h01 = textureLoad(u_heightTexture, clamp(i + vec2<i32>(0, 1), vec2<i32>(0), hi), 0).r;
  let h11 = textureLoad(u_heightTexture, clamp(i + vec2<i32>(1, 1), vec2<i32>(0), hi), 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y) * aura.u_heightScale;
}
`;

/** WGSL twin of `TERRAIN_VERT_GLSL` (marker `prd10.terrain`). */
export const TERRAIN_PATH_S_VERT_WGSL = /* wgsl */ `
// prd10.terrain — RenderDevice shader marker (WGSL twin of TERRAIN_VERT_GLSL)
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${TERRAIN_VARYINGS_WGSL}
@vertex
fn vs_main(@location(0) a_grid: vec2<f32>, @location(1) a_node: vec4<f32>) -> TerrainVarying {
  var world = a_node.xy + a_grid * a_node.z;
  var h = a3dTerrainHeightBilinear((world - aura.u_terrain.xy) / aura.u_terrain.zw);
  let d = distance(aura.u_cameraPosition, vec3<f32>(world.x, h, world.y));
  let lod = clamp(i32(a_node.w), 0, 7);
  let m = aura.u_morph[lod];
  let morph = clamp((d - m.x) / (m.y - m.x), 0.0, 1.0);
  let fracPart = fract(a_grid * aura.u_gridDim * 0.5) * 2.0 / aura.u_gridDim;
  world = world - fracPart * a_node.z * morph;
  let uv = (world - aura.u_terrain.xy) / aura.u_terrain.zw;
  h = a3dTerrainHeightBilinear(uv);
  var out: TerrainVarying;
  out.worldPosition = vec3<f32>(world.x, h, world.y);
  out.terrainUv = uv;
  let clip = aura.u_viewProjection * vec4<f32>(out.worldPosition, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

/** WGSL twin of `TERRAIN_FRAG_SOLID_GLSL` (marker `prd10.terrain`). */
export const TERRAIN_PATH_S_FRAG_WGSL = /* wgsl */ `
// prd10.terrain — RenderDevice shader marker (WGSL twin of TERRAIN_FRAG_SOLID_GLSL)
/* @aura3d-bindings */
${TERRAIN_VARYINGS_WGSL}
fn a3dTerrainMacroNormal(uv: vec2<f32>) -> vec3<f32> {
  let ts = vec2<i32>(textureDimensions(u_heightTexture, 0));
  let hi = ts - vec2<i32>(1);
  let i = vec2<i32>(clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * vec2<f32>(hi));
  let texel = aura.u_terrainWorldSize / f32(ts.x);
  let hL = textureLoad(u_heightTexture, clamp(i - vec2<i32>(1, 0), vec2<i32>(0), hi), 0).r;
  let hR = textureLoad(u_heightTexture, clamp(i + vec2<i32>(1, 0), vec2<i32>(0), hi), 0).r;
  let hD = textureLoad(u_heightTexture, clamp(i - vec2<i32>(0, 1), vec2<i32>(0), hi), 0).r;
  let hU = textureLoad(u_heightTexture, clamp(i + vec2<i32>(0, 1), vec2<i32>(0), hi), 0).r;
  let s = aura.u_terrainHeightScale;
  return normalize(vec3<f32>((hL - hR) * s, 2.0 * texel, (hD - hU) * s));
}

@fragment
fn fs_main(in: TerrainVarying) -> @location(0) vec4<f32> {
  let uv = in.terrainUv;
  // Uniform control flow: every filtered fetch before the layer loop and the hole discard.
  let hole = textureSample(u_holesTexture, u_holesSampler, uv).r;
  let s0 = textureSample(u_splat0Texture, u_splat0Sampler, uv);
  let s1 = textureSample(u_splat1Texture, u_splat1Sampler, uv);
  let macroV = textureSample(u_macroVariationTexture, u_macroVariationSampler, in.worldPosition.xz / 256.0).r;
  let layerCount = i32(aura.u_layerCount + 0.5);
  let n = a3dTerrainMacroNormal(uv);
  var w = array<f32, 8>(s0.r, s0.g, s0.b, s0.a, 0.0, 0.0, 0.0, 0.0);
  if (layerCount > 4) {
    w[4] = s1.r; w[5] = s1.g; w[6] = s1.b; w[7] = s1.a;
  }
  // Solid-mode height blend: no per-layer height maps, macro variation fades in with distance.
  let viewDist = distance(aura.u_cameraPosition, in.worldPosition);
  let fade = smoothstep(20.0, 80.0, viewDist);
  var hbMax = 0.0;
  for (var i = 0; i < 8; i = i + 1) {
    if (i >= layerCount) { break; }
    w[i] = w[i] + macroV * fade * 0.05;
    hbMax = max(hbMax, w[i]);
  }
  let cut = hbMax - 0.2;
  var sum = 0.0;
  for (var i = 0; i < 8; i = i + 1) {
    w[i] = max(w[i] - cut, 0.0);
    sum = sum + w[i];
  }
  if (sum > 1e-6) {
    for (var i = 0; i < 8; i = i + 1) { w[i] = w[i] / sum; }
  }
  var albedo = vec3<f32>(0.0);
  for (var i = 0; i < 8; i = i + 1) {
    if (i >= layerCount) { break; }
    albedo = albedo + aura.u_layerTintOrm[i].rgb * (0.85 + 0.3 * macroV) * w[i];
  }
  if (hole < 0.5) { discard; }
  let ndl = max(dot(n, -aura.u_keyLightDir), 0.0);
  let col = albedo * (aura.u_ambient + aura.u_keyLightColor * ndl);
  return vec4<f32>(col, 1.0);
}
`;

/**
 * The Path S terrain program for `RenderDevice.createShaderProgram`: GLSL on
 * WebGL2, the portable WGSL twin on WebGPU (same uniform names, same output).
 */
export function terrainPathSShaderSources(): ShaderSources {
  return {
    label: "prd10.terrain",
    marker: "prd10.terrain",
    vertex: TERRAIN_VERT_GLSL,
    fragment: TERRAIN_FRAG_SOLID_GLSL,
    webgpu: { vertex: TERRAIN_PATH_S_VERT_WGSL, fragment: TERRAIN_PATH_S_FRAG_WGSL },
    portableBindings: TERRAIN_PATH_S_PORTABLE_BINDINGS
  };
}
