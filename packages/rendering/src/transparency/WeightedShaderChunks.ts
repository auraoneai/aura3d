// GLSL ES 3.00 weighted-transparency helpers; kept in its own module so custom-shader variants need not load the program generator.
/** Weighted opaque-depth test and accumulation helpers shared by generated and custom (portable) weighted variants. */
export const WEIGHTED_TRANSPARENCY_GLSL = `
uniform sampler2D u_a3dOpaqueDepth;
uniform vec2 u_a3dTransparencyDepthOrigin;
uniform float u_a3dTransparencyReversedDepth;
uniform float u_a3dTransparencyInputPremultiplied;
// Uniform weight factor (1 for groups of at most 1024 fragments per pixel). It
// cancels in the composite (sum(c*a*w) / sum(a*w)) and keeps the RGBA16F sums
// finite for any group size.
uniform float u_a3dTransparencyWeightScale;
void a3dTestOpaqueDepth(float fragmentDepth) {
  ivec2 pixel = ivec2(gl_FragCoord.xy) + ivec2(u_a3dTransparencyDepthOrigin);
  ivec2 size = textureSize(u_a3dOpaqueDepth, 0);
  if (any(lessThan(pixel, ivec2(0))) || any(greaterThanEqual(pixel, size))) discard;
  float sceneDepth = texelFetch(u_a3dOpaqueDepth, pixel, 0).r;
  if (u_a3dTransparencyReversedDepth > 0.5 ? fragmentDepth < sceneDepth : fragmentDepth > sceneDepth) discard;
}
vec4 a3dWeightedAccumulation(vec3 color, float alpha, float fragmentDepth) {
  float a = clamp(alpha, 0.0, 1.0);
  vec3 straight = u_a3dTransparencyInputPremultiplied > 0.5 ? (a > 0.0 ? color / a : vec3(0.0)) : color;
  float nearDepth = u_a3dTransparencyReversedDepth > 0.5 ? 1.0 - fragmentDepth : fragmentDepth;
  float weight = (0.25 + 0.75 * pow(1.0 - clamp(nearDepth, 0.0, 1.0), 3.0)) * u_a3dTransparencyWeightScale;
  return vec4(clamp(straight, vec3(-32.0), vec3(32.0)) * a * weight, a * weight);
}`;
