import { defineStandardSlotTests } from "./parity-standard-slots-checks";

/**
 * three.js r187 parity, step 8 (second pass): `displacementMap`, `alphaMap` and `lightMap` on `material.pbr`, rendered
 * on WebGL2 and checked pixel by pixel. The WebGPU run is `parity-standard-slots-webgpu.spec.ts`.
 */
defineStandardSlotTests("webgl2");
