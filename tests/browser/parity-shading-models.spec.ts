import { defineShadingModelTests } from "./parity-shading-models-checks";

/**
 * three.js r187 parity, step 8: the classic shading models, their texture slots and the shader hook, rendered on
 * WebGL2 and checked pixel by pixel. The WebGPU run is `parity-shading-models-webgpu.spec.ts`.
 */
defineShadingModelTests("webgl2");
