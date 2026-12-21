// GLSL ES sources for `GpuSlugMsdfText.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const GPU_SLUG_TEXT_STANDALONE_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => `#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const GPU_SLUG_TEXT_STANDALONE_FRAGMENT_GLSL_TEMPLATE = (a0: unknown): string => `#version 300 es
precision highp float;
uniform sampler2D u_slugCurveTex;
uniform vec3 u_textColor;
uniform vec3 u_outlineColor;
uniform vec4 u_textParams;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const GPU_MSDF_TEXT_STANDALONE_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => `#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const GPU_MSDF_TEXT_STANDALONE_FRAGMENT_GLSL_TEMPLATE = (a0: unknown): string => `#version 300 es
precision highp float;
uniform sampler2D u_msdfAtlas;
uniform vec3 u_textColor;
uniform vec3 u_outlineColor;
uniform vec4 u_textParams;
${a0}`;
