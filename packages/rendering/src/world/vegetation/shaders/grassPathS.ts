/**
 * The Path S grass program (`prd10.grass`) for both backends: GLSL ES 3.00 for
 * WebGL2 and a portable-binding WGSL twin for WebGPU, drawn by `GrassRuntime`
 * around the camera with one instance per blade: up to `GRASS_MAX_CHUNKS_PER_DRAW` 8 m
 * chunks share a draw, `u_grassBladeCount` consecutive instances each.
 *
 * Self-contained on purpose: the earlier GLSL spliced the `a3d_prd10_grass`
 * and `a3d_prd10_wind` chunks, which did not compile (`int * float` in the
 * hash) and needed an `A3DWind` uniform block plus a noise texture the pass
 * never bound. Here the blade hash is integer-only (identical on both
 * backends), wind is an analytic gust/sway field from plain uniforms, and the
 * same program draws blades (`u_cards = 0`, `a_blade = [t, side]`) or the Low
 * tier camera-facing cards (`u_cards = 1`, `a_blade = [x, y]` of the quad).
 *
 * Blades are placed on a stratified `ceil(sqrt(n))` grid inside the chunk,
 * dropped (zero height) outside the terrain rectangle `u_terrain` and beyond the
 * per-blade density radius, and rooted on the terrain with the bilinear height
 * fetch the terrain itself uses.
 */
import type { PortableShaderBinding, ShaderSources } from "../../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../../webgpu/ProjectionClip.js";

/** Chunks one draw can cover (the length of `u_grassChunks`). */
export const GRASS_MAX_CHUNKS_PER_DRAW = 64;

/** Uniforms and textures of the Path S grass program. */
export const GRASS_PATH_S_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_grassChunks", kind: "vec4", arrayLength: GRASS_MAX_CHUNKS_PER_DRAW },
  { name: "u_grassBladeCount", kind: "float" },
  { name: "u_grassRadius", kind: "float" },
  { name: "u_grassBladeHeight", kind: "vec2" },
  { name: "u_grassBladeWidth", kind: "float" },
  { name: "u_terrain", kind: "vec4" },
  { name: "u_heightScale", kind: "float" },
  { name: "u_heightTexSize", kind: "vec2" },
  { name: "u_grassMaskSize", kind: "vec2" },
  { name: "u_windDirStrength", kind: "vec4" },
  { name: "u_windGust", kind: "vec4" },
  { name: "u_grassColor", kind: "vec4" },
  { name: "u_tipColor", kind: "vec3" },
  { name: "u_cards", kind: "float" },
  { name: "u_height", kind: "texture2d" },
  { name: "u_grassMask", kind: "texture2d" }
];

export const GRASS_PATH_S_VERT_GLSL = /* glsl */ `#version 300 es
// prd10.grass — RenderDevice shader marker
precision highp float;
precision highp int;
in vec2 a_blade;
uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform vec4 u_grassChunks[${GRASS_MAX_CHUNKS_PER_DRAW}]; // per chunk: origin xz, size, seed
uniform float u_grassBladeCount;
uniform float u_grassRadius;
uniform vec2 u_grassBladeHeight;   // shortest, tallest (m)
uniform float u_grassBladeWidth;
uniform vec4 u_terrain;          // terrain origin xz, size xz
uniform float u_heightScale;
uniform vec2 u_heightTexSize;
uniform highp sampler2D u_height;
uniform vec2 u_grassMaskSize;
uniform highp sampler2D u_grassMask; // r < 0.5: bare ground
uniform vec4 u_windDirStrength;  // dir xz, strength, time (s)
uniform vec4 u_windGust;         // gust strength, 1 / gust scale
uniform vec4 u_grassColor;       // base rgb, tip mix
uniform vec3 u_tipColor;
uniform float u_cards;
out vec3 v_color;
out vec2 v_uv;

float heightBilinear(vec2 xz) {
  vec2 uv = (xz - u_terrain.xy) / u_terrain.zw;
  vec2 p = uv * (u_heightTexSize - 1.0);
  ivec2 i = ivec2(floor(p));
  ivec2 hi = ivec2(u_heightTexSize) - ivec2(1);
  vec2 f = fract(p);
  float h00 = texelFetch(u_height, clamp(i, ivec2(0), hi), 0).r;
  float h10 = texelFetch(u_height, clamp(i + ivec2(1, 0), ivec2(0), hi), 0).r;
  float h01 = texelFetch(u_height, clamp(i + ivec2(0, 1), ivec2(0), hi), 0).r;
  float h11 = texelFetch(u_height, clamp(i + ivec2(1, 1), ivec2(0), hi), 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y) * u_heightScale;
}

vec4 grassHash(uint seed, uint i) {
  uint h = i * 1013904223u + seed * 1664525u + 374761393u;
  h ^= h >> 16u; h *= 2246822519u; h ^= h >> 13u; h *= 3266489917u; h ^= h >> 16u;
  uvec4 v = uvec4(h, h * 3266489917u + 1u, h ^ 668265263u, h * 374761393u);
  return vec4(v >> 8u) * (1.0 / 16777216.0);
}

void main() {
  int blades = int(u_grassBladeCount);
  vec4 chunk = u_grassChunks[gl_InstanceID / blades];
  int blade = gl_InstanceID % blades;
  float fi = float(blade);
  vec4 h = grassHash(uint(abs(chunk.w)), uint(blade));
  float n = max(1.0, ceil(sqrt(u_grassBladeCount)));
  vec2 cell = vec2(mod(fi, n), floor(fi / n)) / n;
  vec2 xz = chunk.xy + (cell + (h.xy * 0.9 + 0.05) / n) * chunk.z;
  float yaw = h.z * 6.2831853;
  float height = mix(u_grassBladeHeight.x, u_grassBladeHeight.y, h.w);
  float bend = 0.15 + 0.35 * h.y;
  float phase = h.x * 6.2831853;
  vec2 tuv = (xz - u_terrain.xy) / u_terrain.zw;
  bool inside = tuv.x >= 0.0 && tuv.y >= 0.0 && tuv.x <= 1.0 && tuv.y <= 1.0;
  float d = distance(u_cameraPosition.xz, xz);
  bool bare = inside && texelFetch(u_grassMask, ivec2(min(tuv * u_grassMaskSize, u_grassMaskSize - 1.0)), 0).r < 0.5;
  if (!inside || bare || d > u_grassRadius * (0.5 + 0.5 * h.w)) height = 0.0;
  vec3 root = vec3(xz.x, heightBilinear(xz), xz.y);
  float t;
  vec3 p;
  if (u_cards > 0.5) {
    t = a_blade.y;
    vec3 toCam = vec3(u_cameraPosition.x - root.x, 0.0, u_cameraPosition.z - root.z);
    vec3 fwd = length(toCam) > 1e-4 ? normalize(toCam) : vec3(0.0, 0.0, 1.0);
    vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
    p = root + right * (a_blade.x * u_grassBladeWidth * 3.0) + vec3(0.0, t * height, 0.0);
  } else {
    t = a_blade.x;
    vec2 facing = vec2(cos(yaw), sin(yaw));
    vec2 side = vec2(-facing.y, facing.x);
    vec2 lean = facing * bend * t * t;
    p = vec3(root.x + lean.x * height, root.y + t * height, root.z + lean.y * height);
    p.xz += side * (u_grassBladeWidth * mix(1.0, 0.05, t * t) * a_blade.y);
  }
  // Analytic wind: travelling gust bands plus per-blade sway, quadratic toward the tip.
  vec2 dir = u_windDirStrength.xy;
  float strength = u_windDirStrength.z;
  float time = u_windDirStrength.w;
  float gust = (0.5 + 0.5 * sin(dot(root.xz, dir) * max(u_windGust.y, 1e-3) * 6.2831853 - time * 1.7)) * u_windGust.x;
  float sway = sin(time * (1.1 + h.y) + dot(root.xz, vec2(0.37, 0.71)) + phase) * 0.25 * strength;
  vec2 windOffset = dir * (strength + gust + sway) * t * t * 0.35 * height;
  p.xz += windOffset;
  p.y -= dot(windOffset, windOffset) * 0.5 / max(height, 0.01);
  v_uv = u_cards > 0.5 ? a_blade : vec2(a_blade.y, t);
  v_color = mix(u_grassColor.rgb, u_tipColor, t * u_grassColor.a);
  gl_Position = u_viewProjection * vec4(p, 1.0);
}
`;

export const GRASS_PATH_S_FRAG_GLSL = /* glsl */ `#version 300 es
// prd10.grass — RenderDevice shader marker
precision highp float;
in vec3 v_color;
in vec2 v_uv;
uniform float u_cards;
out vec4 o_color;
void main() {
  float t = v_uv.y;
  // Card: taper to a point at the top (alpha-tested silhouette).
  if (u_cards > 0.5 && abs(v_uv.x) > 1.0 - t) discard;
  float ao = mix(0.45, 1.0, t);
  o_color = vec4(v_color * ao, 1.0);
}
`;

const GRASS_VARYINGS_WGSL = /* wgsl */ `
struct GrassVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) color: vec3<f32>,
  @location(1) uv: vec2<f32>,
};
`;

export const GRASS_PATH_S_VERT_WGSL = /* wgsl */ `
// prd10.grass — RenderDevice shader marker (WGSL twin of GRASS_PATH_S_VERT_GLSL)
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${GRASS_VARYINGS_WGSL}
fn heightBilinear(xz: vec2<f32>) -> f32 {
  let uv = (xz - aura.u_terrain.xy) / aura.u_terrain.zw;
  let p = uv * (aura.u_heightTexSize - vec2<f32>(1.0));
  let i = vec2<i32>(floor(p));
  let hi = vec2<i32>(aura.u_heightTexSize) - vec2<i32>(1);
  let f = fract(p);
  let h00 = textureLoad(u_heightTexture, clamp(i, vec2<i32>(0), hi), 0).r;
  let h10 = textureLoad(u_heightTexture, clamp(i + vec2<i32>(1, 0), vec2<i32>(0), hi), 0).r;
  let h01 = textureLoad(u_heightTexture, clamp(i + vec2<i32>(0, 1), vec2<i32>(0), hi), 0).r;
  let h11 = textureLoad(u_heightTexture, clamp(i + vec2<i32>(1, 1), vec2<i32>(0), hi), 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y) * aura.u_heightScale;
}

fn grassHash(seed: u32, i: u32) -> vec4<f32> {
  var h = i * 1013904223u + seed * 1664525u + 374761393u;
  h = h ^ (h >> 16u); h = h * 2246822519u; h = h ^ (h >> 13u); h = h * 3266489917u; h = h ^ (h >> 16u);
  let v = vec4<u32>(h, h * 3266489917u + 1u, h ^ 668265263u, h * 374761393u);
  return vec4<f32>(v >> vec4<u32>(8u)) * (1.0 / 16777216.0);
}

@vertex
fn vs_main(@location(0) a_blade: vec2<f32>, @builtin(instance_index) instance: u32) -> GrassVarying {
  let blades = u32(aura.u_grassBladeCount);
  let chunk = aura.u_grassChunks[instance / blades];
  let blade = instance % blades;
  let fi = f32(blade);
  let h = grassHash(u32(abs(chunk.w)), blade);
  let n = max(1.0, ceil(sqrt(aura.u_grassBladeCount)));
  let cell = vec2<f32>(fi - n * floor(fi / n), floor(fi / n)) / n;
  let xz = chunk.xy + (cell + (h.xy * 0.9 + vec2<f32>(0.05)) / n) * chunk.z;
  let yaw = h.z * 6.2831853;
  var height = mix(aura.u_grassBladeHeight.x, aura.u_grassBladeHeight.y, h.w);
  let bend = 0.15 + 0.35 * h.y;
  let phase = h.x * 6.2831853;
  let tuv = (xz - aura.u_terrain.xy) / aura.u_terrain.zw;
  let inside = tuv.x >= 0.0 && tuv.y >= 0.0 && tuv.x <= 1.0 && tuv.y <= 1.0;
  let d = distance(aura.u_cameraPosition.xz, xz);
  let maskTexel = vec2<i32>(clamp(tuv * aura.u_grassMaskSize, vec2<f32>(0.0), aura.u_grassMaskSize - vec2<f32>(1.0)));
  let bare = textureLoad(u_grassMaskTexture, maskTexel, 0).r < 0.5;
  if (!inside || bare || d > aura.u_grassRadius * (0.5 + 0.5 * h.w)) { height = 0.0; }
  let root = vec3<f32>(xz.x, heightBilinear(xz), xz.y);
  var t: f32;
  var p: vec3<f32>;
  if (aura.u_cards > 0.5) {
    t = a_blade.y;
    let toCam = vec3<f32>(aura.u_cameraPosition.x - root.x, 0.0, aura.u_cameraPosition.z - root.z);
    let fwd = select(vec3<f32>(0.0, 0.0, 1.0), normalize(toCam), length(toCam) > 1e-4);
    let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), fwd));
    p = root + right * (a_blade.x * aura.u_grassBladeWidth * 3.0) + vec3<f32>(0.0, t * height, 0.0);
  } else {
    t = a_blade.x;
    let facing = vec2<f32>(cos(yaw), sin(yaw));
    let side = vec2<f32>(-facing.y, facing.x);
    let lean = facing * bend * t * t;
    p = vec3<f32>(root.x + lean.x * height, root.y + t * height, root.z + lean.y * height);
    let widthOffset = side * (aura.u_grassBladeWidth * mix(1.0, 0.05, t * t) * a_blade.y);
    p = vec3<f32>(p.x + widthOffset.x, p.y, p.z + widthOffset.y);
  }
  let dir = aura.u_windDirStrength.xy;
  let strength = aura.u_windDirStrength.z;
  let time = aura.u_windDirStrength.w;
  let gust = (0.5 + 0.5 * sin(dot(root.xz, dir) * max(aura.u_windGust.y, 1e-3) * 6.2831853 - time * 1.7)) * aura.u_windGust.x;
  let sway = sin(time * (1.1 + h.y) + dot(root.xz, vec2<f32>(0.37, 0.71)) + phase) * 0.25 * strength;
  let windOffset = dir * (strength + gust + sway) * t * t * 0.35 * height;
  p = vec3<f32>(p.x + windOffset.x, p.y - dot(windOffset, windOffset) * 0.5 / max(height, 0.01), p.z + windOffset.y);
  var out: GrassVarying;
  out.uv = select(vec2<f32>(a_blade.y, t), a_blade, aura.u_cards > 0.5);
  out.color = mix(aura.u_grassColor.rgb, aura.u_tipColor, t * aura.u_grassColor.a);
  let clip = aura.u_viewProjection * vec4<f32>(p, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

export const GRASS_PATH_S_FRAG_WGSL = /* wgsl */ `
// prd10.grass — RenderDevice shader marker (WGSL twin of GRASS_PATH_S_FRAG_GLSL)
/* @aura3d-bindings */
${GRASS_VARYINGS_WGSL}
@fragment
fn fs_main(in: GrassVarying) -> @location(0) vec4<f32> {
  let t = in.uv.y;
  if (aura.u_cards > 0.5 && abs(in.uv.x) > 1.0 - t) { discard; }
  let ao = mix(0.45, 1.0, t);
  return vec4<f32>(in.color * ao, 1.0);
}
`;

/** The Path S grass program for `RenderDevice.createShaderProgram` (GLSL on WebGL2, WGSL on WebGPU). */
export function grassPathSShaderSources(): ShaderSources {
  return {
    label: "prd10.grass",
    marker: "prd10.grass",
    vertex: GRASS_PATH_S_VERT_GLSL,
    fragment: GRASS_PATH_S_FRAG_GLSL,
    webgpu: { vertex: GRASS_PATH_S_VERT_WGSL, fragment: GRASS_PATH_S_FRAG_WGSL },
    portableBindings: GRASS_PATH_S_PORTABLE_BINDINGS
  };
}

/** Index list for the 4-vertex Low tier card (`grassCardVertices`): two triangles. */
export function grassCardIndices(): Uint16Array {
  return Uint16Array.from([0, 1, 2, 2, 1, 3]);
}
