import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertContextLoss, runContextLossHarness } from "./parity-context-loss-cases";

/**
 * three.js r187 parity (s11): forced device loss through the public app API on WebGPU, and the app's recovery on a
 * replacement device (`parity-context-loss-cases.ts` holds the assertions).
 *
 * The launch flags add `--enable-features=Vulkan --use-vulkan=swiftshader` to the repository's flags, which is what
 * gives this machine a working software WebGPU adapter. The adapter is software (SwiftShader): a pass is not evidence
 * for WebGPU on a hardware GPU.
 *
 * Shader errors on WebGPU: the callback is checked with a material that has no WGSL program, which the engine detects.
 * A WGSL stage that is present but does not compile is not covered: measured here, the browser reports it
 * asynchronously, the engine records no failure, and the invalid pipeline voids that frame's command buffer, so the
 * other draws of the frame are lost too. That is a defect of the WebGPU back end, outside this step.
 */
test.use({
  launchOptions: {
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
  }
});

test.describe("r187 parity s11: forced device loss and recovery on WebGPU", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGPU: the app loses its device on request, mounts a replacement, and renders again", async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const adapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string } } | null> } }).gpu;
      const found = gpu ? await gpu.requestAdapter() : null;
      return found ? { vendor: found.info?.vendor ?? null, architecture: found.info?.architecture ?? null } : null;
    });
    test.skip(adapter === null, "this browser returns no WebGPU adapter; the WebGPU side is then covered by the unit tests only");
    test.info().annotations.push({ type: "webgpu-adapter", description: JSON.stringify(adapter) });
    assertContextLoss(await runContextLossHarness(page, server.origin, "webgpu"), "webgpu");
  });
});
