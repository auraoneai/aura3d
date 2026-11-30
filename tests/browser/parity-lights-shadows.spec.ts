import { defineLightsShadowsTests } from "./parity-lights-shadows-checks";

/**
 * three.js r187 parity, step 9: lights and shadows, rendered on WebGL2 and checked pixel by pixel. The WebGPU run is
 * `parity-lights-shadows-webgpu.spec.ts`.
 */
defineLightsShadowsTests("webgl2");
