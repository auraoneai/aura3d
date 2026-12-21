// GLSL ES sources for `EnergyCombatVfx.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const vertexTemplate = (a0: unknown, a1: unknown, a2: unknown): string => `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
${a0}${a1}${a2}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const fragmentTemplate = (a0: unknown, a1: unknown): string => `#version 300 es
precision highp float;
precision highp int;
${a0}${a1}`;
