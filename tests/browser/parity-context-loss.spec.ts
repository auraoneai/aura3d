import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertContextLoss, runContextLossHarness } from "./parity-context-loss-cases";

/**
 * three.js r187 parity (s11): forced context loss and restoration through the public app API on WebGL2
 * (`parity-context-loss-cases.ts` holds the assertions). Run with software WebGL2:
 * `AURA3D_FORCE_SWIFTSHADER=true AURA3D_BROWSER_PROJECT=legacy-chromium npx playwright test tests/browser/parity-context-loss.spec.ts --project legacy-chromium`.
 * A pass on SwiftShader is not evidence for a hardware GPU.
 */
test.describe("r187 parity s11: forced context loss and restore on WebGL2", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGL2: the app loses its context on request, restores it, and renders again (twice)", async ({ page }) => {
    test.setTimeout(240_000);
    assertContextLoss(await runContextLossHarness(page, server.origin, "webgl2"), "webgl2");
  });
});
