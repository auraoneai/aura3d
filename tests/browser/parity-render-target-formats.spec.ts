import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertFormats, runFormatsHarness } from "./parity-render-target-formats-cases";
import { reportR187Metric } from "./r187-metric-report";

/**
 * three.js r187 parity (s11): render-target and data-texture formats on WebGL2.
 *
 * Renders into every colour format of the shared format table and reads it back with the expected values and
 * precision (`parity-render-target-formats-cases.ts`). Run with software WebGL2:
 * `AURA3D_FORCE_SWIFTSHADER=true AURA3D_BROWSER_PROJECT=legacy-chromium npx playwright test tests/browser/parity-render-target-formats.spec.ts --project legacy-chromium`.
 * A pass on SwiftShader is not evidence for a hardware GPU.
 */
test.describe("r187 parity s11: render-target and data-texture formats on WebGL2", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGL2: every colour format renders and reads back with the expected values and precision", async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const result = await runFormatsHarness(page, server.origin, "webgl2");
    await reportR187Metric(testInfo, "render-target-formats", result);
    assertFormats(result, "webgl2");
  });
});
