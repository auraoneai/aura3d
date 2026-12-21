/**
 * `a3d_scene_depth`: opaque scene depth for `material.custom` / node-material fragment stages (GLSL half; the WGSL half
 * is `A3D_SCENE_DEPTH_WGSL` below). Opt in with `material.custom({ sceneDepth: true, ... })` (the adapter adds
 * `#include <a3d_scene_depth>`) or include the chunk yourself.
 *
 * The forward renderer binds `u_a3dSceneDepth` to the single-sample snapshot of the opaque pass's depth
 * (`aura.scene.depth.copy`, the same copy soft particles, aerial perspective and scalar volumes read) for draws that
 * blend or do not write depth: they run in the transparent phase, after the copy. A frame that contains such a
 * material takes the graph route that produces the copy on WebGL2 and WebGPU. When no copy exists (an opaque material,
 * or a backend without sampleable depth), `u_a3dSceneDepthSize.z` is 0 and every helper below reports "no occluder"
 * (fade 1, depth +inf), so the material still draws, without the soft edge.
 *
 * Uniforms:
 *   - `u_a3dSceneDepth`: depth texture (`depth2d`), read with `texelFetch` at the fragment's pixel.
 *   - `u_a3dSceneDepthInfo`: `[near, far, orthographic, mode]`, mode 0 standard, 1 reversed, 2 logarithmic.
 *   - `u_a3dSceneDepthSize`: `[width, height, available, zeroToOneClip]`.
 */
export const A3D_SCENE_DEPTH_GLSL = /* glsl */ `
uniform highp sampler2D u_a3dSceneDepth;
uniform vec4 u_a3dSceneDepthInfo;
uniform vec4 u_a3dSceneDepthSize;
bool a3dSceneDepthAvailable() { return u_a3dSceneDepthSize.z > 0.5; }
float a3dLinearizeSceneDepth(float stored) {
  float n = u_a3dSceneDepthInfo.x;
  float f = u_a3dSceneDepthInfo.y;
  float z = u_a3dSceneDepthInfo.w == 1.0 ? 1.0 - stored : stored;
  if (u_a3dSceneDepthInfo.w == 2.0) return n * exp2(log2(max(f / max(n, 1e-6), 1.0)) * stored);
  if (u_a3dSceneDepthInfo.z > 0.5) return mix(n, f, z);
  if (u_a3dSceneDepthSize.w > 0.5) return (n * f) / max(f - z * (f - n), 1e-6);
  return (2.0 * n * f) / max(f + n - (z * 2.0 - 1.0) * (f - n), 1e-6);
}
float a3dSceneLinearDepth(vec2 fragCoord) {
  if (!a3dSceneDepthAvailable()) return 1e30;
  ivec2 size = ivec2(max(u_a3dSceneDepthSize.xy, vec2(1.0)));
  ivec2 p = clamp(ivec2(fragCoord), ivec2(0), size - ivec2(1));
  float stored = texelFetch(u_a3dSceneDepth, p, 0).r;
  float cleared = u_a3dSceneDepthInfo.w == 1.0 ? 0.0 : 1.0;
  if (abs(stored - cleared) < 1e-7) return 1e30;
  return a3dLinearizeSceneDepth(stored);
}
float a3dViewDepth(vec3 worldPos) { return -(u_viewMatrix * vec4(worldPos, 1.0)).z; }
float a3dSoftDepthFade(vec2 fragCoord, vec3 worldPos, float distance) {
  if (!a3dSceneDepthAvailable()) return 1.0;
  float scene = a3dSceneLinearDepth(fragCoord);
  return clamp((scene - a3dViewDepth(worldPos)) / max(distance, 1e-4), 0.0, 1.0);
}
`;

/** WGSL half of `a3d_scene_depth` (same helpers and uniforms; `u_a3dSceneDepthTexture` is a `texture_depth_2d`). */
export const A3D_SCENE_DEPTH_WGSL = /* wgsl */ `
fn a3dSceneDepthAvailable() -> bool { return aura.u_a3dSceneDepthSize.z > 0.5; }
fn a3dLinearizeSceneDepth(stored: f32) -> f32 {
  let info = aura.u_a3dSceneDepthInfo;
  let n = info.x;
  let f = info.y;
  let z = select(stored, 1.0 - stored, info.w == 1.0);
  if (info.w == 2.0) { return n * exp2(log2(max(f / max(n, 1e-6), 1.0)) * stored); }
  if (info.z > 0.5) { return mix(n, f, z); }
  if (aura.u_a3dSceneDepthSize.w > 0.5) { return (n * f) / max(f - z * (f - n), 1e-6); }
  return (2.0 * n * f) / max(f + n - (z * 2.0 - 1.0) * (f - n), 1e-6);
}
fn a3dSceneLinearDepth(fragCoord: vec2<f32>) -> f32 {
  if (!a3dSceneDepthAvailable()) { return 1e30; }
  let size = vec2<i32>(max(aura.u_a3dSceneDepthSize.xy, vec2<f32>(1.0)));
  let p = clamp(vec2<i32>(fragCoord), vec2<i32>(0), size - vec2<i32>(1));
  let stored = textureLoad(u_a3dSceneDepthTexture, p, 0);
  let cleared = select(1.0, 0.0, aura.u_a3dSceneDepthInfo.w == 1.0);
  if (abs(stored - cleared) < 1e-7) { return 1e30; }
  return a3dLinearizeSceneDepth(stored);
}
fn a3dViewDepth(worldPos: vec3<f32>) -> f32 { return -(aura.u_viewMatrix * vec4<f32>(worldPos, 1.0)).z; }
fn a3dSoftDepthFade(fragCoord: vec2<f32>, worldPos: vec3<f32>, distance: f32) -> f32 {
  if (!a3dSceneDepthAvailable()) { return 1.0; }
  let scene = a3dSceneLinearDepth(fragCoord);
  return clamp((scene - a3dViewDepth(worldPos)) / max(distance, 1e-4), 0.0, 1.0);
}
`;
