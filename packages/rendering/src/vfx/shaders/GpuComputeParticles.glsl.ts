// GLSL ES sources for `GpuComputeParticles.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const GPU_PARTICLES_RENDER_STANDALONE_VERTEX_GLSL_TEMPLATE = (a0: unknown): string => `#version 300 es
precision highp float;
${a0}`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const GPU_PARTICLES_RENDER_STANDALONE_FRAGMENT_GLSL_TEMPLATE = (a0: unknown): string => `#version 300 es
precision highp float;
${a0}`;
