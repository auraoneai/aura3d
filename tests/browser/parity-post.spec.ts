import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertCustomPassCases, runHarness } from "./parity-post-cases";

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
});
