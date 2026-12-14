import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertPmrem, runPmremHarness } from "./parity-pmrem-environment-cases";

/**
 * three.js r187 parity (s11): a prefiltered environment (PMREM) lights a scene on WebGPU
 * (`parity-pmrem-environment-cases.ts` holds the cases and assertions).
 *
 * The launch flags add `--enable-features=Vulkan --use-vulkan=swiftshader` to the repository's flags, which is what
 * gives this machine a working software WebGPU adapter. The adapter is software (SwiftShader): a pass is not evidence
 * for WebGPU on a hardware GPU.
 *
 * Scene capture on WebGPU: `fromSceneAsync` runs and returns an environment, but the captured radiance is not asserted
 * here. The harness draws a low-level `PBRMaterial` through a bare `Renderer`, and on software WebGPU that draw
 * produces black pixels with or without this work (measured on the base as well), so the capture has nothing to hold.
 */
test.use({
  launchOptions: {
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
  }
});

test.describe("r187 parity s11: a prefiltered environment lights a scene on WebGPU", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGPU: reflections get blurrier with roughness, intensity scales them, dispose releases them", async ({ page }) => {
    test.setTimeout(420_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const adapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string } } | null> } }).gpu;
      const found = gpu ? await gpu.requestAdapter() : null;
      return found ? { vendor: found.info?.vendor ?? null, architecture: found.info?.architecture ?? null } : null;
    });
    test.skip(adapter === null, "this browser returns no WebGPU adapter; the WebGPU side is then covered by the unit tests only");
    test.info().annotations.push({ type: "webgpu-adapter", description: JSON.stringify(adapter) });
    assertPmrem(await runPmremHarness(page, server.origin, "webgpu"), "webgpu");
  });

  test("WebGPU: an off-center authored cube publishes oriented faces and blurs rough reflections", async ({ page }) => {
    test.setTimeout(120_000);
    const consoleIssues: string[] = [];
    page.on("console", message => {
      if (consoleIssues.length < 12 && (message.type() === "error" || message.type() === "warning")) {
        consoleIssues.push(message.text());
      }
    });
    await page.goto(`${server.origin}/tests/browser/parity-pmrem-environment-harness.html?cube`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.__R187_AUTHORED_CUBE__), undefined, { timeout: 100_000 });
    const result = await page.evaluate(() => window.__R187_AUTHORED_CUBE__);
    console.log(`R187_AUTHORED_CUBE ${JSON.stringify({ ...result, consoleIssues })}`);
    expect(result?.failure ?? "").toBe("");
    expect(result).toMatchObject({ backend: "webgpu", errors: [] });
    const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255]];
    expect(result?.samples).toHaveLength(2);
    for (const [frame, faces] of result!.samples!.entries()) {
      expect(faces).toHaveLength(6);
      faces.forEach((sample, face) => sample.forEach((value, channel) => {
        expect(Math.abs(value - colors[(face + frame) % colors.length]![channel]!), `frame ${frame} face ${face} channel ${channel}`).toBeLessThanOrEqual(3);
      }));
    }
    expect(result?.reflected?.[0]).toBeLessThan(20);
    expect(result?.reflected?.[1]).toBeGreaterThan(100);
    expect(result?.reflected?.[2]).toBeGreaterThan(100);
    expect(result?.mipCount).toBeGreaterThan(1);
    expect(result?.roughReflected).toHaveLength(3);
    // A rough reflection picks up red from neighboring faces. A simple
    // reduction in the sharp cyan reflection's brightness cannot add red.
    expect(result!.roughReflected![0]).toBeGreaterThan(result!.reflected![0]! + 5);
  });
});
