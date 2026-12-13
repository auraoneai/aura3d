import type {} from "./r187-rgb-shift";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.use({
  launchOptions: {
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
  }
});

test.describe("R187-663 single-scale Gaussian bloom", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(backend, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.goto(`${server.origin}/tests/browser/r187-rgb-shift.html?backend=${backend}&effect=convolution-bloom`);
      await page.waitForFunction(() => typeof window.r187RgbShift !== "undefined");
      const { backend: actual, errors, shaderFailures, stages, impulsePatch } = await page.evaluate(() => window.r187RgbShift);
      await testInfo.attach("gaussian-impulse", { body: JSON.stringify({ backend: actual, errors, shaderFailures, stages, impulsePatch }), contentType: "application/json" });
      expect(actual).toBe(backend);
      expect(errors).toEqual([]);
      expect(shaderFailures).toEqual([]);
      const bloomStages = stages.filter(stage => /\.convolution-bloom-(?:h|v|composite)(?:\.|@)/.test(stage));
      expect(bloomStages.map(stage => stage.match(/convolution-bloom-(h|v|composite)/)?.[1])).toEqual(["h", "v", "composite"]);
      expect(impulsePatch).toHaveLength(9 * 10 * 4);
      const weight = (d: number): number => Math.abs(d) <= 2 ? Math.exp(-d * d / 2) : 0;
      const norm = weight(0) + 2 * (weight(1) + weight(2));
      const sample = (x: number, y: number, c: number): number => impulsePatch![(y * 9 + x) * 4 + c]!;
      const centerY = sample(4, 4, 0) > sample(4, 5, 0) ? 4 : 5;
      for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
        const dx = x - 4, dy = y - centerY;
        const expected = (dx === 0 && dy === 0 ? 96 : 0) + 192 * weight(dx) * weight(dy) / (norm * norm);
        for (let c = 0; c < 3; c++) expect(Math.abs(sample(x, y, c) - expected)).toBeLessThanOrEqual(2);
        expect(sample(x, y, 3)).toBe(255);
      }
    });
  }
});
