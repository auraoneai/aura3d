// GLSL ES sources for `RefractiveOpticsShaders.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const commonTemplate = (a0: unknown): string => `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${a0}
`;
