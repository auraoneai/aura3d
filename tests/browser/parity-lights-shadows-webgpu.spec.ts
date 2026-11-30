import { test } from "@playwright/test";
import { defineLightsShadowsTests } from "./parity-lights-shadows-checks";

/**
 * three.js r187 parity, step 9: the same rendered checks as `parity-lights-shadows.spec.ts`, on the WebGPU backend, so
 * the WGSL half of every shadow receiver is executed and compared against the same pixel expectations.
 *
 * Launch flags: headless Chrome on a machine without a GPU hands out a software WebGPU adapter, but presenting a WebGPU
 * canvas destroys the device unless the compositor also runs on software Vulkan. The two Vulkan flags below are the
 * only addition to the project's default launch flags, so this file always measures a software adapter.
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

defineLightsShadowsTests("webgpu");
