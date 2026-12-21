// GLSL ES sources for `OccludedRainAndLens.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const OCCLUDED_RAIN_STANDALONE_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform vec4 u_rainBounds;
uniform vec4 u_rainVertical;
uniform vec4 u_rainWind;
uniform vec4 u_rainColor;
uniform sampler2D u_roofHeightMap;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const OCCLUDED_RAIN_STANDALONE_FRAGMENT_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
uniform vec4 u_rainColor;
${a0}`;

export const STANDALONE_LENS_GLSL_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;
