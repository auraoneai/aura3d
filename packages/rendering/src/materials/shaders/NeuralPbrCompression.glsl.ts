// GLSL ES sources for `NeuralPbrCompression.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const AFNTC_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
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
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const AFNTC_DECODER_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform vec4 u_afntcParams;
uniform vec4 u_afntcGridSize;
uniform vec4 u_afntcFallbackFlags;
uniform sampler2D u_afntcLatentLo;
uniform sampler2D u_afntcLatentHi;
uniform sampler2D u_afntcWeights;
${a0}`;
