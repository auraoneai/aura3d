/** Piecewise-linear output for exposed scene-linear intensities 0, 0.18, 1 and 4. */
export const CUSTOM_TONE_GLSL = `
uniform vec4 u_toneCurve;
vec3 CustomToneMapping(vec3 c) {
  return vec3(u_toneCurve.x)
    + (u_toneCurve.y - u_toneCurve.x) * clamp(c / 0.18, 0.0, 1.0)
    + (u_toneCurve.z - u_toneCurve.y) * clamp((c - 0.18) / 0.82, 0.0, 1.0)
    + (u_toneCurve.w - u_toneCurve.z) * clamp((c - 1.0) / 3.0, 0.0, 1.0);
}
`;

export const CUSTOM_TONE_WGSL = `
fn a3dCustomCurve(c: vec3f, y: vec4f) -> vec3f {
  return vec3f(y.x)
    + (y.y - y.x) * saturate(c / 0.18)
    + (y.z - y.y) * saturate((c - vec3f(0.18)) / 0.82)
    + (y.w - y.z) * saturate((c - vec3f(1.0)) / 3.0);
}
`;

export const OUTPUT_CUSTOM_TONE_WGSL = CUSTOM_TONE_WGSL + `
fn a3dToneCustom(c: vec3f) -> vec3f { return a3dCustomCurve(c, aura.u_toneCurve); }
`;
