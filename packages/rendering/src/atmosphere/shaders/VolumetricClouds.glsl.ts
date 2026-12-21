// GLSL ES sources for `VolumetricClouds.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const VOLUMETRIC_CLOUDS_VERTEX_TEMPLATE = (a0: unknown, a1: unknown): string => `#version 300 es
// ${a0} vertex
in vec2 a_pos;
out vec2 v_clip;
void main() {
  v_clip = a_pos;
  gl_Position = vec4(a_pos, ${a1}, 1.0);
}
`;

/**
 * The WebGL2 volumetric-cloud fragment: `marker` names the program, `density` / `sunTransmittance` / `marchHelpers` are
 * the shared GLSL chunks and `marchBody` the dialect-built raymarch (`VolumetricClouds.ts`).
 */
export const VOLUMETRIC_CLOUDS_FRAGMENT_TEMPLATE = (marker: string, density: string, sunTransmittance: string, marchHelpers: string, marchBody: string): string => `#version 300 es
// ${marker} fragment
precision highp float;

uniform mat4 u_invViewProj;
uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyZenith;
uniform vec3 u_skyHorizon;
uniform vec3 u_cloudTint;
uniform vec4 u_wind;
uniform vec4 u_cloudLayer;
uniform vec4 u_cloudShape;
uniform vec4 u_cloudPhase;
uniform vec4 u_cloudMisc;

in vec2 v_clip;
layout(location=0) out vec4 o_color;

const float A3D_CLD_PI = 3.141592653589793;
const float A3D_CLD_PLANET_R = 6360000.0;

${density}
${sunTransmittance}
${marchHelpers}
void main() {
  vec4 farW = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nearW = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 dir = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  vec2 fragXY = gl_FragCoord.xy;
  vec4 outColor;
${marchBody}
  o_color = outColor;
}
`;
