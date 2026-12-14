import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertBuilderCases, assertCases, assertModelCases, assertToneCases, assertWireframeCases, runHarness } from "./parity-material-render-state-cases";

/**
 * three.js r187 parity (s04): per-material render-state options, proven on pixels on the WebGL2 back end.
 * The cases and their assertions are in `parity-material-render-state-cases.ts`; the WebGPU run of the same cases
 * is `parity-material-render-state-webgpu.spec.ts`.
 */
test.describe("r187 parity s04: material render-state options change the rendered pixels", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGL2: depth, polygon offset, colour mask, stencil, custom blend and side change the pixels", async ({ page }) => {
    test.setTimeout(300_000);
    const cases = await runHarness(page, server.origin, "webgl2");
    assertCases(cases, "webgl2");
    assertToneCases(cases, "webgl2");
    assertBuilderCases(cases, "webgl2");
    assertModelCases(cases, "webgl2");
    assertWireframeCases(cases, "webgl2");
  });
});
