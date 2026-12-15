export const SPECIAL_SURFACE_VERTEX_GLSL = `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vSpecialWorld;
out vec3 vSpecialNormal;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vSpecialWorld = world.xyz;
  vSpecialNormal = normalMatrix * normal;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

export const SPECIAL_SURFACE_VERTEX_WGSL = `
override a3dZeroToOneProjection: bool = false;
struct SpecialVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> SpecialVertexOutput {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var output: SpecialVertexOutput;
  output.world = world.xyz;
  output.normal = (aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz;
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * world;
  output.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return output;
}`;

export const shadowFragmentGLSL = (output = "outColor = vec4(shadowColor, shadowOpacity * clamp(1.0 - visibility, 0.0, 1.0));"): string => `
#include <a3d_shadow>
in vec3 vSpecialWorld;
in vec3 vSpecialNormal;
out vec4 outColor;
void main() {
  vec3 n = normalize(vSpecialNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec4 lightClip = u_shadowMapMatrix * vec4(vSpecialWorld + n * u_shadowMapNormalBias, 1.0);
  float depth = lightClip.z / max(lightClip.w, 0.0001);
  float visibility = lightClip.w <= 0.0 || depth < -1.0 || depth > 1.0 ? 1.0 : a3dSunShadowAuto(vSpecialWorld, n);
  ${output}
}`;

export const shadowFragmentWGSL = (output = "return vec4<f32>(aura.u_shadowColor, aura.u_shadowOpacity * clamp(1.0 - visibility, 0.0, 1.0));"): string => `
fn specialShadowVisibility(world: vec3<f32>, normal: vec3<f32>) -> f32 {
  if (aura.u_shadowMapEnabled < 0.5) { return 1.0; }
  let light = normalize(aura.u_a3dSunDirection);
  let clip = aura.u_shadowMapMatrix * vec4<f32>(world + normal * aura.u_shadowMapNormalBias, 1.0);
  if (clip.w <= 0.0) { return 1.0; }
  let projected = clip.xyz / clip.w;
  let uv = projected.xy * 0.5 + vec2<f32>(0.5);
  if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0)) || projected.z < -1.0 || projected.z > 1.0) { return 1.0; }
  let cosine = clamp(abs(dot(normal, light)), 0.0, 1.0);
  let tangent = min(sqrt(max(1.0 - cosine * cosine, 0.0)) / max(cosine, 0.05), 8.0);
  let slope = tangent * aura.u_shadowMapSlopeBias * max(aura.u_shadowMapTexelSize.x, aura.u_shadowMapTexelSize.y);
  let depth = clamp(projected.z * 0.5 + 0.5, 0.0, 1.0);
  let count = clamp(i32(aura.u_shadowPcfSampleCount), 1, 32);
  var blocked = 0.0;
  var total = 0.0;
  for (var i = 0; i < count; i += 1) {
    let tap = aura.u_shadowPcfSamples[u32(i)];
    let offset = tap.xy * aura.u_shadowMapTexelSize;
    let sampleUv = vec2<f32>(uv.x + offset.x, 1.0 - uv.y - offset.y);
    let stored = textureSampleLevel(u_shadowMapTextureTexture, u_shadowMapTextureSampler, sampleUv, 0.0).r;
    let bias = aura.u_shadowMapBias + slope * max(1.0, length(tap.xy));
    let weight = max(tap.z, 0.0);
    blocked += select(0.0, weight, depth - bias > stored);
    total += weight;
  }
  let occlusion = select(0.0, blocked / max(total, 0.00001), total > 0.0);
  return 1.0 - clamp(aura.u_shadowMapStrength, 0.0, 1.0) * occlusion;
}
@fragment fn fs_main(@location(0) world: vec3<f32>, @location(1) normal: vec3<f32>, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
  let n = normalize(normal) * select(-1.0, 1.0, front);
  let visibility = specialShadowVisibility(world, n);
  ${output}
}`;

export const SHADOW_FRAGMENT_GLSL = shadowFragmentGLSL();

export const SHADOW_FRAGMENT_WGSL = shadowFragmentWGSL();
