// GLSL ES sources for `NonEuclideanPortal.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const nonEuclideanPortalVertexTemplate = (a0: unknown, a1: unknown): string => `#version 300 es
precision highp float;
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
export const nonEuclideanPortalFragmentTemplate = (a0: unknown, a1: unknown): string => `#version 300 es
precision highp float;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${a0}
${a1}`;
