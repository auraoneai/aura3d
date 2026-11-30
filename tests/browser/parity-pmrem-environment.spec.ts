import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertPmrem, runPmremHarness } from "./parity-pmrem-environment-cases";

/**
 * three.js r187 parity (s11): a prefiltered environment (PMREM) lights a scene on WebGL2
 * (`parity-pmrem-environment-cases.ts` holds the cases and assertions).
 * Run with software WebGL2:
 * `AURA3D_FORCE_SWIFTSHADER=true AURA3D_BROWSER_PROJECT=legacy-chromium npx playwright test tests/browser/parity-pmrem-environment.spec.ts --project legacy-chromium`.
 * A pass on SwiftShader is not evidence for a hardware GPU.
 */

test.describe("r187 parity s11: a prefiltered environment lights a scene on WebGL2", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGL2: reflections get blurrier with roughness, intensity scales them, dispose releases them", async ({ page }) => {
    test.setTimeout(420_000);
    assertPmrem(await runPmremHarness(page, server.origin, "webgl2"), "webgl2");
  });
});
