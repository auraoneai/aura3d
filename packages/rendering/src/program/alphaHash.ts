/** Stable across camera motion, jitter, light projections and temporal passes. */
export const SOURCE_PREMULTIPLIED = "a3d.sourcePremultiplied";
export const OUTPUT_PREMULTIPLIED = "a3d.outputPremultiplied";
export const ALPHA_HASH = "a3d.alphaHash";
/** A base or emissive colour outside sRGB (a negative linear component): the surface keeps it instead of clamping at zero. */
export const WIDE_GAMUT_COLOR = "a3d.wideGamutColor";
export const ALPHA_HASH_GLSL = `float a3dAlphaHash(vec3 worldPosition) {
  return fract(52.9829189 * fract(dot(floor(worldPosition * 256.0), vec3(0.06711056, 0.00583715, 0.03452843))));
}`;
export const ALPHA_HASH_WGSL = `fn a3dAlphaHash(worldPosition: vec3f) -> f32 {
  return fract(52.9829189 * fract(dot(floor(worldPosition * 256.0), vec3f(0.06711056, 0.00583715, 0.03452843))));
}`;
