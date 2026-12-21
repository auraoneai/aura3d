// GLSL ES sources for `WebGpuPathTracer.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const HUSH_DENOISER_GLSL_TEMPLATE = (a0: unknown): string => /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform highp sampler2D u_velocity;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
${a0}`;
