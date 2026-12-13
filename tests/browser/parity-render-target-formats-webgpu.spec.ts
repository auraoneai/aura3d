import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertFormats, runFormatsHarness } from "./parity-render-target-formats-cases";
import { reportR187Metric } from "./r187-metric-report";

/**
 * three.js r187 parity (s11): the render-target and data-texture format cases on the WebGPU back end, with the same
 * assertions as the WebGL2 run (`parity-render-target-formats-cases.ts`).
 *
 * The launch flags add `--enable-features=Vulkan --use-vulkan=swiftshader` to the repository's flags, which is what
 * gives this machine a working software WebGPU adapter. Playwright accepts launch options only at the top level of a
 * file, which is why the WebGPU run is a file of its own.
 *
 * The adapter is software (SwiftShader). A pass here shows that the WGSL compiles, the formats allocate and the
 * expected values come back; it is not evidence for WebGPU on a hardware GPU.
 */
test.use({
  launchOptions: {
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
  }
});

test.describe("r187 parity s11: render-target and data-texture formats on WebGPU", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGPU: every colour format renders and reads back with the expected values and precision", async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const adapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string } } | null> } }).gpu;
      const found = gpu ? await gpu.requestAdapter() : null;
      return found ? { vendor: found.info?.vendor ?? null, architecture: found.info?.architecture ?? null } : null;
    });
    test.skip(adapter === null, "this browser returns no WebGPU adapter; the WebGPU side is then covered by the unit tests only");
    test.info().annotations.push({ type: "webgpu-adapter", description: JSON.stringify(adapter) });
    const result = await runFormatsHarness(page, server.origin, "webgpu");
    await reportR187Metric(testInfo, "render-target-formats", result);
    assertFormats(result, "webgpu");
  });
});
