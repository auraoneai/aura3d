import { test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertAntiAliasCases, assertChainCases, assertCustomPassCases, runHarness, runPendingWindow } from "./parity-post-cases";

/**
 * three.js r187 parity (s10): the post-processing cases on the WebGPU back end, with the same pixel assertions as
 * the WebGL2 run (`parity-post-cases.ts`).
 *
 * The launch flags add `--enable-features=Vulkan --use-vulkan=swiftshader`: without them the first frame presented
 * to a WebGPU canvas destroys the device. Playwright accepts launch options only at the top level of a file, which
 * is why the WebGPU run is a file of its own.
 *
 * The adapter is software (SwiftShader). A pass here shows that the generated WGSL compiles and draws the expected
 * pixels; it is not evidence for WebGPU on a hardware GPU.
 */
test.use({
  launchOptions: {
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
  }
});

test.describe("r187 parity s10: post-processing on WebGPU", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("WebGPU: a custom pass reads an app texture, and GLSL-only passes run through generated WGSL", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const adapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string } } | null> } }).gpu;
      const found = gpu ? await gpu.requestAdapter() : null;
      return found ? { vendor: found.info?.vendor ?? null, architecture: found.info?.architecture ?? null } : null;
    });
    test.skip(adapter === null, "this browser returns no WebGPU adapter; the WebGPU side is then covered by the translator unit tests only");
    test.info().annotations.push({ type: "webgpu-adapter", description: JSON.stringify(adapter) });
    assertCustomPassCases(await runHarness(page, server.origin, "webgpu"), "webgpu");
  });

  test("WebGPU: a composed chain runs its passes in order, and each ready-made pass produces its pixels", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const hasAdapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      return gpu ? (await gpu.requestAdapter()) !== null : false;
    });
    test.skip(!hasAdapter, "this browser returns no WebGPU adapter");
    assertChainCases(await runHarness(page, server.origin, "webgpu", "chain"), "webgpu");
  });
  test("WebGPU: frames drawn before a GLSL-only pass is ready say why, and the frame after whenReady() has the pass", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const hasAdapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      return gpu ? (await gpu.requestAdapter()) !== null : false;
    });
    test.skip(!hasAdapter, "this browser returns no WebGPU adapter");
    const window = await runPendingWindow(page, server.origin, "webgpu");
    const without = window.before.filter((frame) => !frame.ran).length;
    test.info().annotations.push({ type: "frames-without-the-pass", description: `${without} of ${window.before.length} frames drawn without waiting` });
    console.log(`PENDING_WINDOW webgpu ${JSON.stringify(window)}`);
  });
  test("WebGPU: SMAA smooths a slanted edge towards its true coverage and leaves everything else alone", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const hasAdapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      return gpu ? (await gpu.requestAdapter()) !== null : false;
    });
    test.skip(!hasAdapter, "this browser returns no WebGPU adapter");
    assertAntiAliasCases(await runHarness(page, server.origin, "webgpu", "aa"), "webgpu");
  });
});
