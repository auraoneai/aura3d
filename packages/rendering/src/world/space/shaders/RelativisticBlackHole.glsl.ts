// GLSL ES sources for `RelativisticBlackHole.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const relativisticBlackHoleVertexTemplate = (a0: unknown, a1: unknown): string => `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${a0}
${a1}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const relativisticBlackHoleFragmentTemplate = (a0: unknown, a1: unknown): string => `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${a0}
${a1}`;
