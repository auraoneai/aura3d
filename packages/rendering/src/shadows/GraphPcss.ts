import { SHADOW_CONTACT_HARDENING_CHUNK_GLSL } from "../program/chunks/shadow_forward.glsl";

// Contact-hardening sun shadow (PCSS), the WGSL form of `a3dForwardShadowFactorPcss` (shadow_forward.glsl.ts).
// Emitted only for a program with the `a3d.shadowContactHardening` feature. material.localShadowTexel.z is the radius
// in texels per unit of map depth between occluder and receiver, .w the smallest radius; the largest is 32 texels.
export const FORWARD_SHADOW_PCSS_WGSL = `fn generatedShadowDiskTap(index: i32, count: f32, rotation: f32) -> vec2f {
  let angle = f32(index) * 2.39996323 + rotation;
  return sqrt((f32(index) + 0.5) / count) * vec2f(cos(angle), sin(angle));
}
fn generatedShadowPlaneDepthGradient(normal: vec3f) -> vec2f {
  let m = material.shadowMatrix;
  let rowU = vec3f(m[0][0], m[1][0], m[2][0]); let rowV = vec3f(m[0][1], m[1][1], m[2][1]); let rowD = vec3f(m[0][2], m[1][2], m[2][2]);
  let vCrossN = cross(rowV, normal);
  let det = dot(rowU, vCrossN);
  if (abs(det) < 0.0001 * length(rowU) * length(rowV)) { return vec2f(0.0); }
  let gradient = vec2f(dot(rowD, vCrossN), dot(rowD, cross(normal, rowU))) / det;
  let cap = 8.0 * length(rowD) / max(min(length(rowU), length(rowV)), 0.000001);
  let magnitude = length(gradient);
  if (magnitude > cap) { return gradient * (cap / magnitude); }
  return gradient;
}
fn generatedShadowMapDepth(uv: vec2f) -> f32 {
  return textureSampleLevel(u_shadowMapTextureTexture, u_shadowMapTextureSampler, vec2f(uv.x, 1.0 - uv.y), 0.0).r;
}
fn generatedForwardShadowPcss(world: vec3f, normal: vec3f, fragCoord: vec2f) -> f32 {
  if (material.shadowParams.x < 0.5) { return 1.0; }
  let receiverNormal = normalize(normal);
  let lightPosition = material.shadowMatrix * vec4f(world + receiverNormal * material.shadowTexel.z, 1.0);
  let projected = lightPosition.xyz / max(lightPosition.w, 0.0001);
  let uv = projected.xy * 0.5 + vec2f(0.5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { return 1.0; }
  let receiver = clamp(projected.z * 0.5 + 0.5, 0.0, 1.0);
  let gradient = generatedShadowPlaneDepthGradient(receiverNormal);
  let texel = material.shadowTexel.xy;
  let bias = material.shadowParams.z + abs(gradient.x) * texel.x + abs(gradient.y) * texel.y;
  let rotation = 6.2831853 * fract(52.9829189 * fract(dot(fragCoord, vec2f(0.06711056, 0.00583715))));
  let signedCap = material.shadowSamples[0].w;
  let blockers = select(16, 8, signedCap < 0.0);
  let taps = select(blockers * 2, 12, material.shadowSamples[1].w > 0.5);
  let limits = vec3f(material.localShadowTexel.z, material.localShadowTexel.w, abs(signedCap));
  let searchRadius = clamp(receiver * limits.x, limits.y, limits.z);
  var occluderDistance = 0.0; var occluders = 0.0;
  for (var i = 0; i < blockers; i += 1) {
    let tap = generatedShadowDiskTap(i, f32(blockers), rotation) * searchRadius * texel;
    let gap = receiver + dot(gradient, tap) - bias - generatedShadowMapDepth(uv + tap);
    if (gap > 0.0) { occluderDistance += gap; occluders += 1.0; }
  }
  if (occluders < 0.5) { return 1.0; }
  let radius = clamp(occluderDistance / occluders * limits.x, limits.y, limits.z);
  var shadowed = 0.0;
  for (var i = 0; i < taps; i += 1) {
    let tap = generatedShadowDiskTap(i, f32(taps), rotation) * radius * texel;
    shadowed += select(0.0, 1.0, receiver + dot(gradient, tap) - bias > generatedShadowMapDepth(uv + tap));
  }
  return mix(1.0, 1.0 - shadowed / f32(taps), clamp(material.shadowParams.y, 0.0, 1.0));
}`;

/** Retarget the generated filters to graph bindings, preserving the depth
 * gradient, sample rotation, blocker search and tap tiers. */
export function graphPcssGlsl(cascade: boolean): string {
  const source = SHADOW_CONTACT_HARDENING_CHUNK_GLSL.split("// The sun takes")[0]!;
  if (!cascade) return source;
  return source
    .replace("uniform vec4 u_shadowPcss;", "uniform vec4 u_graphCascadePcss[4];")
    // Route every gradient call to this cascade regardless of the normal expression.
    .replace(/a3dShadowPlaneDepthGradient\((?!\s*vec3\b)/g, "a3dShadowPlaneDepthGradient(cascade, ")
    .replace("a3dShadowPlaneDepthGradient(vec3 normal)", "a3dShadowPlaneDepthGradient(int cascade, vec3 normal)")
    .replace("a3dForwardShadowFactorPcss(vec3", "a3dForwardShadowFactorPcss(int cascade, vec3")
    .replaceAll("u_shadowMapMatrix", "u_graphCascadeMatrices[cascade]")
    .replaceAll("u_shadowMapEnabled", "u_graphCascadeCount")
    .replaceAll("u_shadowPcss", "u_graphCascadePcss[cascade]")
    .replaceAll("u_shadowMapBias", "u_graphCascadeParams[cascade].y")
    .replaceAll("u_shadowMapStrength", "u_graphCascadeParams[cascade].x")
    .replaceAll("u_shadowMapTexelSize", "u_graphCascadeTexels[cascade].xy")
    .replaceAll("texture(u_shadowMapTexture, ", "auraGraphCascadeDepth(cascade, ");
}

export function graphPcssWgsl(cascade: boolean): string {
  const pcss = cascade ? "aura.u_graphCascadePcss[cascade]" : "aura.u_shadowPcss";
  const params = "aura.u_graphCascadeParams[cascade]";
  const source = FORWARD_SHADOW_PCSS_WGSL
    .replaceAll("material.shadowMatrix", cascade ? "aura.u_graphCascadeMatrices[cascade]" : "aura.u_shadowMapMatrix")
    .replace("material.shadowParams.x", cascade ? "aura.u_graphCascadeCount" : "aura.u_shadowMapEnabled")
    .replace("material.shadowParams.z", cascade ? params + ".y" : "aura.u_shadowMapBias")
    .replace("material.shadowParams.y", cascade ? params + ".x" : "aura.u_shadowMapStrength")
    .replace("material.shadowTexel.z", cascade ? params + ".w" : "aura.u_shadowMapNormalBias")
    .replace("material.shadowTexel.xy", cascade ? "aura.u_graphCascadeTexels[cascade].xy" : "aura.u_shadowMapTexelSize")
    .replace("material.shadowSamples[1].w > 0.5", `${pcss}.w > 1.5`)
    .replace("material.shadowSamples[0].w", `select(${pcss}.z, -${pcss}.z, ${pcss}.w > 0.5)`)
    .replace("material.localShadowTexel.z, material.localShadowTexel.w", pcss + ".xy");
  if (!cascade) return source;
  return source
    .replace("generatedShadowPlaneDepthGradient(normal:", "generatedShadowPlaneDepthGradient(cascade: u32, normal:")
    .replace("generatedShadowPlaneDepthGradient(receiverNormal)", "generatedShadowPlaneDepthGradient(cascade, receiverNormal)")
    .replace("generatedForwardShadowPcss(world:", "generatedForwardShadowPcss(cascade: u32, world:")
    .replace(/fn generatedShadowMapDepth[^}]+}/, "")
    .replaceAll("generatedShadowMapDepth(uv + tap)", "auraGraphCascadeDepth(cascade, uv + tap).r");
}
