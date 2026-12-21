// GLSL ES sources for `BranchingLightning.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const LIGHTNING_BOLT_STANDALONE_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 modelViewProjectionMatrix;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const LIGHTNING_BOLT_STANDALONE_FRAGMENT_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
uniform vec4 u_boltColor;
uniform vec4 u_boltAnim;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const TORNADO_FUNNEL_STANDALONE_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 modelViewProjectionMatrix;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const TORNADO_FUNNEL_STANDALONE_FRAGMENT_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
uniform vec3 cameraPosition;
uniform vec4 u_tornadoOrigin;
uniform vec4 u_tornadoShape;
uniform vec4 u_tornadoStyle;
uniform vec3 u_sunDir;
uniform vec3 u_cloudColor;
uniform vec3 u_dustColor;
${a0}`;

export const STANDALONE_HEAT_HAZE_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;
