// GLSL ES sources for `CallerDepthUpload.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const CALLER_DEPTH_UPLOAD_VERTEX_TEMPLATE = (marker: unknown): string => /* glsl */ `#version 300 es
// ${marker}
layout(location = 0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const CALLER_DEPTH_UPLOAD_FRAGMENT_TEMPLATE = (marker: unknown): string => /* glsl */ `#version 300 es
// ${marker}
precision highp float;
uniform sampler2D u_callerDepth;
uniform float u_reversed;
layout(location = 0) out vec4 o_color;
void main() {
  float d = clamp(texelFetch(u_callerDepth, ivec2(gl_FragCoord.xy), 0).r, 0.0, 1.0);
  gl_FragDepth = u_reversed > 0.5 ? 1.0 - d : d;
  o_color = vec4(0.0);
}
`;
