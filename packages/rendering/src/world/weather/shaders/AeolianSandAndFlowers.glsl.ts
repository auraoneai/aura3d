// GLSL ES sources for `AeolianSandAndFlowers.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const AEOLIAN_SURFACE_STANDALONE_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 modelViewProjectionMatrix;
uniform mat3 normalMatrix;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const AEOLIAN_SURFACE_STANDALONE_FRAGMENT_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
uniform vec3 cameraPosition;
uniform vec4 u_aeolianParams;
uniform vec4 u_aeolianWind;
uniform vec4 u_aeolianRipple;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const FLOWER_MEADOW_STANDALONE_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 u_viewProjection;
uniform vec4 u_meadowBounds;
uniform vec4 u_meadowWind;
uniform vec4 u_meadowLod;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const FLOWER_MEADOW_STANDALONE_FRAGMENT_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
uniform vec3 u_cameraPosition;
uniform vec4 u_meadowLod;
uniform vec3 u_sunDir;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
${a0}`;
