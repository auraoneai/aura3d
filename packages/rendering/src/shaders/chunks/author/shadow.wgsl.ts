import { A3D_SSR_WGSL } from "./ssr.wgsl";
import { A3D_SCENE_DEPTH_WGSL } from "./sceneDepth.glsl";
import { PACKED_SUN_MAP_WGSL } from "../../../shadows/PackedSunMap";
/**
 * WGSL halves of the `material.custom` author chunks `a3d_scene` and `a3d_shadow` (`shadow.glsl.ts`), for hand-written
 * WebGPU twins: `#include <a3d_shadow>` (or `<a3d_scene>`) on its own line in `spec.wgsl.fragment`. They read the same
 * forward-pass bindings as the GLSL (`aura.u_a3d*`, `aura.u_shadowMap*`, `aura.u_shadowPcf*`, `aura.u_shadowPcss`), which
 * the forward pass binds because the GLSL twin declares them (include `a3d_shadow`, or set `receiveShadow: true`, there
 * too). Each author chunk expands at most once per stage, like the GLSL ones.
 *
 * Differences from the GLSL, all inherent to WebGPU:
 *   - shadow-map taps flip v (WebGPU textures have a top-left origin), as the generated WGSL program does;
 *   - the variance (VSM) receive branch of the GLSL fixed kernel is not carried (custom receivers read depth maps);
 *   - WGSL has no `gl_FragCoord` global, so the contact-hardening disk rotation of `a3dSunShadow` is keyed to the
 *     receiver's shadow-map position; `a3dSunShadowPx(worldPosition, normal, toLight, fragCoord)` takes the fragment
 *     position (`@builtin(position)`.xy) for the per-pixel rotation of the GLSL and the generated programs.
 */

/** `a3d_scene`: sun radiance, the hemisphere light and the scene fog over the `u_a3d*` scene built-ins. */
export const A3D_SCENE_WGSL = /* wgsl */ `
fn a3dSunRadiance() -> vec3<f32> {
  return aura.u_a3dSunColor * max(aura.u_a3dSunIntensity, 0.0);
}
fn a3dHemiLight(n: vec3<f32>) -> vec3<f32> {
  let up = clamp(n.y / max(length(n), 1e-4) * 0.5 + 0.5, 0.0, 1.0);
  return mix(aura.u_a3dHemiGround, aura.u_a3dHemiSky, vec3<f32>(up));
}
fn a3dSceneFog(color: vec3<f32>, viewDistance: f32) -> vec3<f32> {
  let x = max(aura.u_a3dFogDensity, 0.0) * max(viewDistance, 0.0);
  return mix(color, aura.u_a3dFogColor, vec3<f32>(1.0 - exp(-x * x)));
}
`;

/**
 * `a3d_shadow`: `a3dSunShadow(worldPosition, normal, toLight)`, `a3dSunShadowAuto(worldPosition, normal)` and
 * `a3dSunShadowPx(worldPosition, normal, toLight, fragCoord)` over the key light's shadow map. When the map carries
 * contact-hardening values (`aura.u_shadowPcss.x > 0`) they take the blocker search and penumbra filter of the built-in
 * lit programs (`a3dForwardShadowFactorPcss`); otherwise the light's fixed PCF kernel. Needs no other chunk.
 */
export const A3D_SHADOW_WGSL = /* wgsl */ `
${PACKED_SUN_MAP_WGSL}
fn a3dShadowMapDepth(level: vec2<f32>) -> f32 {
  // One level of a packed vsm clipmap: clamp the tap to the level's half (PackedSunMap.ts).
  let uv = a3dShadowPackedUv(level, aura.u_shadowMapPacked, aura.u_shadowMapTexelSize.y);
  return textureSampleLevel(u_shadowMapTextureTexture, u_shadowMapTextureSampler, vec2<f32>(uv.x, 1.0 - uv.y), 0.0).r;
}
fn a3dShadowDiskTap(index: i32, count: f32, rotation: f32) -> vec2<f32> {
  let angle = f32(index) * 2.39996323 + rotation;
  return sqrt(max((f32(index) + 0.5) / max(count, 1.0), 0.0)) * vec2<f32>(cos(angle), sin(angle));
}
fn a3dShadowPlaneDepthGradient(normal: vec3<f32>) -> vec2<f32> {
  let m = aura.u_shadowMapMatrix;
  let rowU = vec3<f32>(m[0][0], m[1][0], m[2][0]);
  let rowV = vec3<f32>(m[0][1], m[1][1], m[2][1]);
  let rowD = vec3<f32>(m[0][2], m[1][2], m[2][2]);
  let vCrossN = cross(rowV, normal);
  let det = dot(rowU, vCrossN);
  if (abs(det) <= 0.0001 * length(rowU) * length(rowV)) { return vec2<f32>(0.0); }
  let gradient = vec2<f32>(dot(rowD, vCrossN), dot(rowD, cross(normal, rowU))) / det;
  let cap = 8.0 * length(rowD) / max(min(length(rowU), length(rowV)), 0.000001);
  let magnitude = length(gradient);
  if (magnitude > cap) { return gradient * (cap / magnitude); }
  return gradient;
}
fn a3dSunShadowPcssAt(worldPosition: vec3<f32>, normal: vec3<f32>, rotationKey: vec2<f32>, keyIsMapTexel: bool) -> f32 {
  let lightPosition = aura.u_shadowMapMatrix * vec4<f32>(worldPosition, 1.0);
  let projected = lightPosition.xyz / max(lightPosition.w, 0.0001);
  let uv = projected.xy * 0.5 + vec2<f32>(0.5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { return 1.0; }
  let projectedDepth = clamp(projected.z * 0.5 + 0.5, 0.0, 1.0);
  let gradient = a3dShadowPlaneDepthGradient(normal / max(length(normal), 0.0001));
  let texel = aura.u_shadowMapTexelSize;
  let bias = aura.u_shadowMapBias + abs(gradient.x) * texel.x + abs(gradient.y) * texel.y;
  let key = select(rotationKey, floor(uv / max(texel, vec2<f32>(1e-6)) * 4.0), keyIsMapTexel);
  let rotation = 6.2831853 * fract(52.9829189 * fract(dot(key, vec2<f32>(0.06711056, 0.00583715))));
  let searchRadius = clamp(projectedDepth * aura.u_shadowPcss.x, aura.u_shadowPcss.y, aura.u_shadowPcss.z);
  var occluderDistance = 0.0;
  var occluders = 0.0;
  for (var i = 0; i < 16; i = i + 1) {
    let tap = a3dShadowDiskTap(i, 16.0, rotation) * searchRadius * texel;
    let gap = projectedDepth + dot(gradient, tap) - bias - a3dShadowMapDepth(uv + tap);
    if (gap > 0.0) { occluderDistance = occluderDistance + gap; occluders = occluders + 1.0; }
  }
  if (occluders < 0.5) { return 1.0; }
  let radius = clamp(occluderDistance / occluders * aura.u_shadowPcss.x, aura.u_shadowPcss.y, aura.u_shadowPcss.z);
  var shadowed = 0.0;
  for (var i = 0; i < 32; i = i + 1) {
    let tap = a3dShadowDiskTap(i, 32.0, rotation) * radius * texel;
    shadowed = shadowed + select(0.0, 1.0, projectedDepth + dot(gradient, tap) - bias > a3dShadowMapDepth(uv + tap));
  }
  return mix(1.0, 1.0 - shadowed / 32.0, clamp(aura.u_shadowMapStrength, 0.0, 1.0));
}
fn a3dSunShadowKeyed(worldPosition: vec3<f32>, normal: vec3<f32>, toLight: vec3<f32>, rotationKey: vec2<f32>, keyIsMapTexel: bool) -> f32 {
  if (aura.u_shadowMapEnabled < 0.5) { return 1.0; }
  let receiverNormal = normal / max(length(normal), 0.0001);
  if (aura.u_shadowPcss.x > 0.0) {
    return a3dSunShadowPcssAt(worldPosition + receiverNormal * aura.u_shadowMapNormalBias, receiverNormal, rotationKey, keyIsMapTexel);
  }
  let receiverLightDirection = toLight / max(length(toLight), 0.0001);
  let lightPosition = aura.u_shadowMapMatrix * vec4<f32>(worldPosition + receiverNormal * aura.u_shadowMapNormalBias, 1.0);
  let projected = lightPosition.xyz / max(lightPosition.w, 0.0001);
  let uv = projected.xy * 0.5 + vec2<f32>(0.5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { return 1.0; }
  let normalDotLight = clamp(abs(dot(receiverNormal, receiverLightDirection)), 0.0, 1.0);
  let slopeTangent = min(sqrt(max(1.0 - normalDotLight * normalDotLight, 0.0)) / max(normalDotLight, 0.05), 8.0);
  let slopeTexelBias = slopeTangent * aura.u_shadowMapSlopeBias * max(aura.u_shadowMapTexelSize.x, aura.u_shadowMapTexelSize.y);
  let projectedDepth = clamp(projected.z * 0.5 + 0.5, 0.0, 1.0);
  var shadowed = 0.0;
  var totalWeight = 0.0;
  let sampleCount = clamp(i32(aura.u_shadowPcfSampleCount), 1, 32);
  for (var i = 0; i < 32; i = i + 1) {
    if (i >= sampleCount) { break; }
    let sampleData = aura.u_shadowPcfSamples[u32(i)];
    let weight = max(sampleData.z, 0.0);
    let tapOffset = sampleData.xy * aura.u_shadowMapTexelSize;
    let storedDepth = a3dShadowMapDepth(uv + tapOffset);
    let sampleTexelDistance = max(1.0, length(sampleData.xy));
    let receiverDepth = projectedDepth - aura.u_shadowMapBias - slopeTexelBias * sampleTexelDistance;
    shadowed = shadowed + select(0.0, 1.0, receiverDepth > storedDepth) * weight;
    totalWeight = totalWeight + weight;
  }
  let occlusion = select(0.0, shadowed / totalWeight, totalWeight > 0.0);
  return mix(1.0, 1.0 - occlusion, clamp(aura.u_shadowMapStrength, 0.0, 1.0));
}
fn a3dSunShadow(worldPosition: vec3<f32>, normal: vec3<f32>, toLight: vec3<f32>) -> f32 {
  return a3dSunShadowKeyed(worldPosition, normal, toLight, vec2<f32>(0.0), true);
}
fn a3dSunShadowPx(worldPosition: vec3<f32>, normal: vec3<f32>, toLight: vec3<f32>, fragCoord: vec2<f32>) -> f32 {
  return a3dSunShadowKeyed(worldPosition, normal, toLight, fragCoord, false);
}
fn a3dSunShadowAuto(worldPosition: vec3<f32>, normal: vec3<f32>) -> f32 {
  return a3dSunShadow(worldPosition, normal, aura.u_a3dSunDirection);
}
`;

/** WGSL author chunks by `#include` name (`material.custom({ wgsl })`). */
export const A3D_AUTHOR_WGSL_CHUNKS: Readonly<Record<string, string>> = Object.freeze({
  a3d_scene: A3D_SCENE_WGSL,
  a3d_shadow: A3D_SHADOW_WGSL,
  a3d_ssr: A3D_SSR_WGSL,
  a3d_scene_depth: A3D_SCENE_DEPTH_WGSL
});
