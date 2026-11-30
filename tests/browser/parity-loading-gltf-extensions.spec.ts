import { defineGltfExtensionTests } from "./parity-loading-gltf-checks";

/**
 * three.js r187 parity, loading step: glTF extensions and texture-coordinate sets, rendered on WebGL2 and checked pixel
 * by pixel against values derived from the specifications. The WebGPU run is
 * `parity-loading-gltf-extensions-webgpu.spec.ts`. Renderer: software WebGL2 (SwiftShader), not evidence for a real GPU.
 */
defineGltfExtensionTests("webgl2");
