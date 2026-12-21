// GLSL ES sources for `CloudNoise.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const CLOUD_NOISE_BAKE_VERTEX_GLSL_TEMPLATE = (cloudNoiseBakeMarker: unknown): string => /* glsl */ `#version 300 es
// ${cloudNoiseBakeMarker} vertex
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const CLOUD_NOISE_BAKE_FRAGMENT_GLSL_TEMPLATE = (cloudNoiseBakeMarker: unknown, bakeFunctionsGlsl: unknown, a2: unknown): string => /* glsl */ `#version 300 es
// ${cloudNoiseBakeMarker} fragment
precision highp float;
precision highp int;
uniform vec4 u_noiseSlice;
layout(location=0) out vec4 o_color;
${bakeFunctionsGlsl}
void main() {
  // Texel row r is sampled at v = (r + 0.5) / N on both back ends, so the row index is floor(gl_FragCoord.y).
  vec3 uvw = vec3(floor(gl_FragCoord.xy) + 0.5, u_noiseSlice.x + 0.5) / ${a2};
  o_color = a3dCloudNoiseTexel(uvw);
}
`;
