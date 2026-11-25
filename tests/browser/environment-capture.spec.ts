import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.describe("environment scene capture", () => {
  test.setTimeout(90_000);

  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("captures a scene probe on WebGL2 and shades pixels with it", async ({ page }) => {
    await page.goto(`${server.origin}/tests/browser/environment-capture-harness.html`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => window.__AURA3D_ENV_CAPTURE_TEST__?.status === "ready" || window.__AURA3D_ENV_CAPTURE_TEST__?.status === "error",
      undefined,
      { timeout: 60_000 }
    );
    const result = await page.evaluate(() => window.__AURA3D_ENV_CAPTURE_TEST__);
    expect(result?.status, result?.error).toBe("ready");
    expect(result?.backend).toBe("production-runtime");
    expect(result?.drawCalls).toBeGreaterThan(0);
    expect(result?.environment).toMatchObject({ preset: "capture", probeStatus: "ready" });
    expect(result?.nonBlackPixels).toBeGreaterThan(2_000);
    expect(result?.colorBuckets).toBeGreaterThan(20);
  });
});
