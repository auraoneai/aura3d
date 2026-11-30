import { test } from "@playwright/test";
import { defineHelperTests } from "./parity-helpers-checks";

/**
 * three.js r187 parity, helpers: the same rendered checks as `parity-helpers.spec.ts` on the WebGPU backend.
 *
 * Launch flags: headless Chrome on a machine without a GPU hands out a software WebGPU adapter, but presenting a
 * WebGPU canvas destroys the device unless the compositor also runs on software Vulkan. The two Vulkan flags below
 * are the only addition to the project's default launch flags, so this file always measures a software adapter.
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

defineHelperTests("webgpu");
