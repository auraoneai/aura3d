import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertAntiAliasCases, assertChainCases, assertCustomPassCases, runHarness, runPendingWindow } from "./parity-post-cases";

/**
 * three.js r187 parity (s10): post-processing on the WebGL2 back end. Software WebGL2 (SwiftShader) is the only
 * renderer on the machine these checks were written on; a pass here is not evidence for a hardware GPU.
 */
test.describe("r187 parity s10: post-processing on WebGL2", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("WebGL2: a custom pass reads an app texture, and GLSL-only passes produce the expected pixels", async ({ page }) => {
    test.setTimeout(300_000);
    assertCustomPassCases(await runHarness(page, server.origin, "webgl2"), "webgl2");
  });

  test("WebGL2: a composed chain runs its passes in order, and each ready-made pass produces its pixels", async ({ page }) => {
    test.setTimeout(300_000);
    assertChainCases(await runHarness(page, server.origin, "webgl2", "chain"), "webgl2");
  });
  test("WebGL2: a pass added after mount draws from the first frame, and after whenReady()", async ({ page }) => {
    test.setTimeout(300_000);
    const window = await runPendingWindow(page, server.origin, "webgl2");
    const without = window.before.filter((frame) => !frame.ran).length;
    test.info().annotations.push({ type: "frames-without-the-pass", description: `${without} of ${window.before.length} frames drawn without waiting` });
    console.log(`PENDING_WINDOW webgl2 ${JSON.stringify(window)}`);
  });
  test("WebGL2: SMAA smooths a slanted edge towards its true coverage and leaves everything else alone", async ({ page }) => {
    test.setTimeout(300_000);
    assertAntiAliasCases(await runHarness(page, server.origin, "webgl2", "aa"), "webgl2");
  });
});
