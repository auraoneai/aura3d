import { test } from "@playwright/test";
import { defineShadingModelTests } from "./parity-shading-models-checks";

/**
 * three.js r187 parity, step 8: the same rendered checks as `parity-shading-models.spec.ts`, on the WebGPU backend, so
 * the WGSL half of every classic material is executed and compared against the same pixel expectations.
 *
 * Launch flags: headless Chrome on a machine without a GPU hands out a software WebGPU adapter, but presenting a WebGPU
 * canvas destroys the device ("A valid external Instance reference no longer exists") unless the compositor also runs
 * on software Vulkan. The two Vulkan flags below are the only addition to the project's default launch flags. On a
 * machine with a GPU they select software Vulkan too, so this file always measures a software adapter.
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

defineShadingModelTests("webgpu");
