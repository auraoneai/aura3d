import { test } from "@playwright/test";
import { defineConeUnitSizeTests } from "./parity-cone-unit-size-checks";

/**
 * The unit cone size, rendered on the WebGPU backend with the same expectations as `parity-cone-unit-size.spec.ts`.
 *
 * Launch flags: the two Vulkan flags let headless Chrome present a WebGPU canvas on a machine without a GPU (see
 * `parity-shading-models-webgpu.spec.ts`). They select software Vulkan on every machine, so this file always measures
 * a software adapter.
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

defineConeUnitSizeTests("webgpu");
