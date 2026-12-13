import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.use({
  launchOptions: {
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader",
      "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
  }
});

test.describe("R187-715 dual-input blend alpha", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(backend, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      for (const [alphaMode, expected] of [
        ["preserve", [63.75, 0, 63.75, 255]],
        ["straight-rgba", [63.75, 63.75, 63.75, 255]],
        ["associated-alpha", [0, 63.75, 63.75, 255]]
      ] as const) {
        await page.goto(`${server.origin}/tests/browser/r187-blend-alpha.html?backend=${backend}&alphaMode=${alphaMode}`);
        await page.waitForFunction(() => typeof window.r187BlendAlpha !== "undefined");
        const receipt = await page.evaluate(() => window.r187BlendAlpha);
        await testInfo.attach(alphaMode, { body: JSON.stringify(receipt), contentType: "application/json" });
        expect(receipt.backend).toBe(backend);
        expect(receipt.errors).toEqual([]);
        expect(receipt.shaderFailures).toEqual([]);
        expect(receipt.stages).toContainEqual(expect.stringMatching(/^custom:prd03\.custom\.blend-alpha\.blend(?:\.scope-\d+)?@after-tonemap$/));
        for (const [index, value] of expected.entries()) {
          expect(Math.abs(receipt.sample[index]! - value), `${alphaMode} byte ${index}: ${receipt.sample}`).toBeLessThanOrEqual(1);
        }
      }
    });
  }
});
