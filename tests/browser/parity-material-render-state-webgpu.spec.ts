import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertBackendsAgree, assertBuilderCases, assertCases, assertModelCases, assertToneCases, assertWireframeCases, runHarness } from "./parity-material-render-state-cases";

/**
 * three.js r187 parity (s04): the material render-state cases on the WebGPU back end, with the same pixel
 * assertions as the WebGL2 run (`parity-material-render-state-cases.ts`).
 *
 * This file adds `--enable-features=Vulkan --use-vulkan=swiftshader` to the launch flags. With the repository's
 * default flags the browser returns a software WebGPU adapter, but the first frame presented to a WebGPU canvas
 * destroys the device, so no app mounts on WebGPU. Playwright accepts launch options only at the top level of a
 * file, which is why the WebGPU run is a file of its own.
 *
 * The adapter is software (SwiftShader). A pass here is not evidence for WebGPU on a hardware GPU.
 */
test.use({
  launchOptions: {
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
  }
});

test.describe("r187 parity s04: material render-state options change the rendered pixels on WebGPU", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGPU: depth, polygon offset, colour mask, stencil, custom blend and side change the same pixels", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const adapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string } } | null> } }).gpu;
      const found = gpu ? await gpu.requestAdapter() : null;
      return found ? { vendor: found.info?.vendor ?? null, architecture: found.info?.architecture ?? null } : null;
    });
    test.skip(adapter === null, "this browser returns no WebGPU adapter; the WebGPU side is then covered by the pipeline-state unit tests only");
    test.info().annotations.push({ type: "webgpu-adapter", description: JSON.stringify(adapter) });
    const cases = await runHarness(page, server.origin, "webgpu");
    assertCases(cases, "webgpu");
    assertToneCases(cases, "webgpu");
    assertBuilderCases(cases, "webgpu");
    assertModelCases(cases, "webgpu");
    assertWireframeCases(cases, "webgpu");
    // The same browser draws the tone-curve and transparent cases on WebGL2, so the two back ends are compared
    // directly: the tone curve within 2 levels, a blended draw over a background within 6.
    const toneWorst = assertBackendsAgree(cases, await runHarness(page, server.origin, "webgl2", "tone-"), "tone-", 2);
    const alphaWorst = assertBackendsAgree(cases, await runHarness(page, server.origin, "webgl2", "alpha-"), "alpha-", 6);
    // Lines are rasterised by each back end; over a 5x5 mean the two agree within 8 levels.
    const wireWorst = assertBackendsAgree(cases, await runHarness(page, server.origin, "webgl2", "wire-"), "wire-", 8);
    test.info().annotations.push({ type: "largest-backend-difference", description: JSON.stringify({ tone: toneWorst, alpha: alphaWorst, wireframe: wireWorst }) });
  });
});
