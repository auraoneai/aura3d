import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertFormats, runFormatsHarness } from "./parity-render-target-formats-cases";

import { parityAdapter } from "./parity-adapter";

parityAdapter();

test.describe("r187 parity s11: render-target and data-texture formats on WebGPU", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGPU: every colour format renders and reads back with the expected values and precision", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const adapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string } } | null> } }).gpu;
      const found = gpu ? await gpu.requestAdapter() : null;
      return found ? { vendor: found.info?.vendor ?? null, architecture: found.info?.architecture ?? null } : null;
    });
    test.skip(adapter === null, "this browser returns no WebGPU adapter; the WebGPU side is then covered by the unit tests only");
    test.info().annotations.push({ type: "webgpu-adapter", description: JSON.stringify(adapter) });
    assertFormats(await runFormatsHarness(page, server.origin, "webgpu"), "webgpu");
  });
});
