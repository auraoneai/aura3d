// GLSL ES sources for `SnowAccumulationField.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const SNOW_ACCUMULATION_STANDALONE_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec4 u_snowParams;
uniform vec4 u_snowGeometry;
uniform sampler2D u_snowFootprintMap;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const SNOW_ACCUMULATION_STANDALONE_FRAGMENT_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
uniform vec3 cameraPosition;
uniform vec4 u_snowParams;
uniform vec4 u_snowGeometry;
uniform vec4 u_snowWind;
uniform vec3 u_seasonGround;
uniform vec3 u_seasonAmbient;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform sampler2D u_snowFootprintMap;
${a0}`;
