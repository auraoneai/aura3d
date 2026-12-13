import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";
import { defineMorphInfluenceTests } from "./parity-morph-influences-checks";

/**
 * Morph target influences on the WebGPU backend, with the same expectations as
 * `parity-morph-influences.spec.ts`.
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

defineMorphInfluenceTests("webgpu");

test("WebGPU compiles generated lit morph programs with and without skinning", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const server = await startExampleDevServer();
  try {
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const results = await page.evaluate(async () => {
      const adapter = await navigator.gpu?.requestAdapter();
      if (!adapter) throw new Error("WebGPU adapter unavailable");
      const device = await adapter.requestDevice();
      const programPath = "/packages/rendering/src/program/ProgramGenerator.ts";
      const featuresPath = "/packages/rendering/src/program/ProgramFeatures.ts";
      const pbrPath = "/packages/rendering/src/webgpu/GeneratedPbrProgram.ts";
      const deformationPath = "/packages/rendering/src/lanes/prd06/index.ts";
      try {
        await import(deformationPath);
        const { generateProgramImpl } = await import(programPath) as typeof import("../../packages/rendering/src/program/ProgramGenerator");
        const { normalizeProgramFeatures } = await import(featuresPath) as typeof import("../../packages/rendering/src/program/ProgramFeatures");
        const { createGeneratedPbrProgram } = await import(pbrPath) as typeof import("../../packages/rendering/src/webgpu/GeneratedPbrProgram");
        const reports = [];
        for (const deformation of ["skin4|morph4n|k8", "morph4t|k8", "skin8|morph4n|k8"]) {
          const features = normalizeProgramFeatures({ target: "wgsl", lighting: "lit", features: { "prd06.deform": deformation } });
          const { descriptor } = generateProgramImpl(features, { flags: { values: {}, on: () => true } });
          if (!descriptor) throw new Error(`No generated descriptor for ${deformation}`);
          const program = createGeneratedPbrProgram(descriptor);
          for (const stage of ["vertex", "fragment"] as const) {
            const module = device.createShaderModule({ label: `${deformation} ${stage}`, code: program[stage] });
            const compilation = await module.getCompilationInfo();
            reports.push({ deformation, stage, errors: compilation.messages.filter(message => message.type === "error")
              .map(({ lineNum, linePos, message }) => ({ lineNum, linePos, message })) });
          }
        }
        return { adapter: { vendor: adapter.info.vendor, device: adapter.info.device, isFallbackAdapter: adapter.info.isFallbackAdapter }, reports };
      } finally {
        device.destroy();
      }
    });
    await testInfo.attach("morph-compilation", { body: JSON.stringify(results), contentType: "application/json" });
    expect(results.reports).toHaveLength(6);
    for (const report of results.reports) expect(report.errors, `${report.deformation} ${report.stage}`).toEqual([]);
  } finally {
    await server.close();
  }
});
