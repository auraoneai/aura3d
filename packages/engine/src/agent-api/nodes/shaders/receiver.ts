import { shadowFragmentGLSL, shadowFragmentWGSL } from "../../materials/shadowSurface.js";

export function punctualShadowFragmentGlsl(light: "point" | "spot", helper = false): string {
  const prefix = `u_${light}Shadow`;
  const projection = light === "point" ? `
  vec3 direction = abs(delta);
  int face = direction.x >= direction.y && direction.x >= direction.z
    ? (delta.x >= 0.0 ? 0 : 1)
    : direction.y >= direction.z ? (delta.y >= 0.0 ? 2 : 3) : (delta.z >= 0.0 ? 4 : 5);
  vec4 clip = u_pointShadowFaceMatrices[face] * vec4(world, 1.0);
  vec4 rect = u_pointShadowFaceRects[face];` : `
  if (dot(delta / radial, normalize(u_spotShadowLightDirection)) < cos(u_spotShadowCone.x)) return 1.0;
  vec4 clip = u_spotShadowMatrix * vec4(world, 1.0);
  vec4 rect = vec4(0.0, 0.0, 1.0, 1.0);`;
  const shape = light === "point"
    ? "uniform mat4 u_pointShadowFaceMatrices[6];\nuniform vec4 u_pointShadowFaceRects[6];"
    : "uniform vec3 u_spotShadowLightDirection;\nuniform mat4 u_spotShadowMatrix;\nuniform vec2 u_spotShadowCone;";
  return `
uniform sampler2D ${prefix}MapTexture;
uniform float ${prefix}MapEnabled;
uniform vec3 ${prefix}LightPosition;
uniform float ${prefix}Range;
${shape}
uniform float ${prefix}Strength;
uniform float ${prefix}Bias;
uniform float ${prefix}SlopeBias;
uniform vec2 ${prefix}TexelSize;
uniform float ${prefix}PcfSampleCount;
uniform vec4 ${prefix}PcfSamples[32];
${helper ? "" : `in vec3 vSpecialWorld;
in vec3 vSpecialNormal;
out vec4 outColor;`}
float ${helper ? light : "special"}PunctualVisibility(vec3 world, vec3 n) {
  if (${prefix}MapEnabled < 0.5) return 1.0;
  vec3 delta = world - ${prefix}LightPosition;
  float radial = length(delta);
  if (radial <= 0.00001 || radial > ${prefix}Range) return 1.0;
  ${projection}
  if (clip.w <= 0.0) return 1.0;
  vec3 projected = clip.xyz / clip.w;
  vec2 localUv = projected.xy * 0.5 + 0.5;
  if (any(lessThan(localUv, vec2(0.0))) || any(greaterThan(localUv, vec2(1.0))) || projected.z < -1.0 || projected.z > 1.0) return 1.0;
  vec2 uv = rect.xy + localUv * rect.zw;
  vec2 lower = rect.xy + ${prefix}TexelSize * 0.5;
  vec2 upper = max(lower, rect.xy + rect.zw - ${prefix}TexelSize * 0.5);
  float cosine = clamp(abs(dot(n, -delta / radial)), 0.0, 1.0);
  float tangent = min(sqrt(max(1.0 - cosine * cosine, 0.0)) / max(cosine, 0.05), 8.0);
  float slope = tangent * ${prefix}SlopeBias * max(${prefix}TexelSize.x, ${prefix}TexelSize.y);
  float depth = clamp(projected.z * 0.5 + 0.5, 0.0, 1.0);
  int count = clamp(int(${prefix}PcfSampleCount), 1, 32);
  float blocked = 0.0;
  float total = 0.0;
  for (int i = 0; i < 32; ++i) {
    if (i >= count) break;
    vec4 tap = ${prefix}PcfSamples[i];
    vec2 sampleUv = clamp(uv + tap.xy * ${prefix}TexelSize, lower, upper);
    float stored = texture(${prefix}MapTexture, sampleUv).r;
    float bias = ${prefix}Bias + slope * max(1.0, length(tap.xy));
    float weight = max(tap.z, 0.0);
    blocked += (depth - bias > stored ? weight : 0.0);
    total += weight;
  }
  float occlusion = total > 0.0 ? blocked / total : 0.0;
  return 1.0 - clamp(${prefix}Strength, 0.0, 1.0) * occlusion;
}
${helper ? "" : `void main() {
  vec3 n = normalize(vSpecialNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  float visibility = specialPunctualVisibility(vSpecialWorld, n);
  outColor = vec4(shadowColor, shadowOpacity * clamp(1.0 - visibility, 0.0, 1.0));
}`}`;
}

export function punctualShadowFragmentWgsl(light: "point" | "spot", helper = false): string {
  const prefix = `u_${light}Shadow`;
  const projection = light === "point" ? `
  let axes = abs(delta);
  var face = 0u;
  if (axes.x >= axes.y && axes.x >= axes.z) {
    face = select(1u, 0u, delta.x >= 0.0);
  } else if (axes.y >= axes.z) {
    face = select(3u, 2u, delta.y >= 0.0);
  } else {
    face = select(5u, 4u, delta.z >= 0.0);
  }
  let clip = aura.u_pointShadowFaceMatrices[face] * vec4<f32>(world, 1.0);
  let rect = aura.u_pointShadowFaceRects[face];` : `
  if (dot(delta / radial, normalize(aura.u_spotShadowLightDirection)) < cos(aura.u_spotShadowCone.x)) { return 1.0; }
  let clip = aura.u_spotShadowMatrix * vec4<f32>(world, 1.0);
  let rect = vec4<f32>(0.0, 0.0, 1.0, 1.0);`;
  return `
fn ${helper ? light : "special"}PunctualVisibility(world: vec3<f32>, n: vec3<f32>) -> f32 {
  if (aura.${prefix}MapEnabled < 0.5) { return 1.0; }
  let delta = world - aura.${prefix}LightPosition;
  let radial = length(delta);
  if (radial <= 0.00001 || radial > aura.${prefix}Range) { return 1.0; }
  ${projection}
  if (clip.w <= 0.0) { return 1.0; }
  let projected = clip.xyz / clip.w;
  let localUv = projected.xy * 0.5 + vec2<f32>(0.5);
  if (any(localUv < vec2<f32>(0.0)) || any(localUv > vec2<f32>(1.0)) || projected.z < -1.0 || projected.z > 1.0) { return 1.0; }
  let uv = rect.xy + localUv * rect.zw;
  let lower = rect.xy + aura.${prefix}TexelSize * 0.5;
  let upper = max(lower, rect.xy + rect.zw - aura.${prefix}TexelSize * 0.5);
  let cosine = clamp(abs(dot(n, -delta / radial)), 0.0, 1.0);
  let tangent = min(sqrt(max(1.0 - cosine * cosine, 0.0)) / max(cosine, 0.05), 8.0);
  let slope = tangent * aura.${prefix}SlopeBias * max(aura.${prefix}TexelSize.x, aura.${prefix}TexelSize.y);
  let depth = clamp(projected.z * 0.5 + 0.5, 0.0, 1.0);
  let count = clamp(i32(aura.${prefix}PcfSampleCount), 1, 32);
  var blocked = 0.0;
  var total = 0.0;
  for (var i = 0; i < count; i += 1) {
    let tap = aura.${prefix}PcfSamples[u32(i)];
    let sampleUv = clamp(uv + tap.xy * aura.${prefix}TexelSize, lower, upper);
    let stored = textureSampleLevel(${prefix}MapTextureTexture, ${prefix}MapTextureSampler, vec2<f32>(sampleUv.x, 1.0 - sampleUv.y), 0.0).r;
    let bias = aura.${prefix}Bias + slope * max(1.0, length(tap.xy));
    let weight = max(tap.z, 0.0);
    blocked += select(0.0, weight, depth - bias > stored);
    total += weight;
  }
  let occlusion = select(0.0, blocked / max(total, 0.00001), total > 0.0);
  return 1.0 - clamp(aura.${prefix}Strength, 0.0, 1.0) * occlusion;
}
${helper ? "" : `@fragment fn fs_main(@location(0) world: vec3<f32>, @location(1) normal: vec3<f32>, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
  let n = normalize(normal) * select(-1.0, 1.0, front);
  let visibility = specialPunctualVisibility(world, n);
  return vec4<f32>(aura.u_shadowColor, aura.u_shadowOpacity * clamp(1.0 - visibility, 0.0, 1.0));
}`}`;
}


/** Independent occluders multiply transmittance, so overlap never exceeds the tint opacity. */
export function combinedShadow(language: "glsl" | "wgsl"): string {
  if (language === "glsl") {
    return punctualShadowFragmentGlsl("point", true) + punctualShadowFragmentGlsl("spot", true) +
      shadowFragmentGLSL(`visibility *= pointPunctualVisibility(vSpecialWorld, n) * spotPunctualVisibility(vSpecialWorld, n);
        outColor = vec4(shadowColor, shadowOpacity * clamp(1.0 - visibility, 0.0, 1.0));`);
  }
  return punctualShadowFragmentWgsl("point", true) + punctualShadowFragmentWgsl("spot", true) +
    shadowFragmentWGSL(`let combined = visibility * pointPunctualVisibility(world, n) * spotPunctualVisibility(world, n);
      return vec4<f32>(aura.u_shadowColor, aura.u_shadowOpacity * clamp(1.0 - combined, 0.0, 1.0));`);
}
