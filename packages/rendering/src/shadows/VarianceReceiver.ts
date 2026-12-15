/** Cantelli visibility for a tagged variance texel. Untagged depth uses a regular comparison. */
export const VARIANCE_RECEIVER_WGSL = `
fn a3dShadowVisibility(s: vec4f, reference: f32) -> f32 {
  if (s.a >= 0.0) { return select(0.0, 1.0, reference <= s.r); }
  let d = max(0.0, reference - (s.r + s.b));
  let v = max(s.g * s.g, 1e-8);
  let bleed = clamp(-s.a - 1.0, 0.0, 0.99);
  return clamp((v / (v + d * d) - bleed) / (1.0 - bleed), 0.0, 1.0);
}
`;
export const VARIANCE_RECEIVER_GLSL = `
float a3dShadowVisibility(vec4 s, float reference) {
  if (s.a >= 0.0) return step(reference, s.r);
  float d = max(0.0, reference - (s.r + s.b));
  float v = max(s.g * s.g, 1e-8);
  float bleed = clamp(-s.a - 1.0, 0.0, 0.99);
  return clamp((v / (v + d * d) - bleed) / (1.0 - bleed), 0.0, 1.0);
}
`;
