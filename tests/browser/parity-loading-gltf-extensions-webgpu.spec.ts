import { test } from "@playwright/test";
import { defineGltfExtensionTests, WEBGPU_ARGS } from "./parity-loading-gltf-checks";

/**
 * three.js r187 parity, loading step: the checks of `parity-loading-gltf-extensions.spec.ts` on the WebGPU backend with
 * fallback refused, against the same expected pixels.
 *
 * Launch flags: headless Chrome without a GPU hands out a software WebGPU adapter, but presenting a WebGPU canvas
 * destroys the device unless the compositor also runs on software Vulkan; the two Vulkan flags add that.
 * Renderer: software WebGPU (SwiftShader), not evidence for a real GPU.
 */
test.use({ launchOptions: { args: [...WEBGPU_ARGS] } });

defineGltfExtensionTests("webgpu");
