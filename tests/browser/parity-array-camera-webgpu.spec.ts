import { test } from "@playwright/test";
import { defineArrayCameraTests } from "./parity-array-camera-checks";

/**
 * The checks of `parity-array-camera-checks.ts` on the WebGPU back end.
 *
 * Launch flags: the two Vulkan flags let headless Chrome present a WebGPU canvas on a machine
 * without a GPU. They select software Vulkan on every machine, so this file always measures a
 * software adapter (SwiftShader), never a real GPU.
 */
test.use({
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu",
      "--ignore-gpu-blocklist",
      "--enable-unsafe-swiftshader",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-features=Vulkan",
      "--use-vulkan=swiftshader"
    ]
  }
});

defineArrayCameraTests("webgpu");
