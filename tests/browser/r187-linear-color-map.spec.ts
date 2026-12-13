import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-134 ${backend}: the live base-color slot decodes sRGB exactly once`, async ({ page }, testInfo) => {
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const result = await page.evaluate(async backend => {
        const path = "/packages/rendering/src/index.ts";
        const { Geometry, Renderer, Texture, TextureBinding, TexturedUnlitMaterial } =
          await import(path) as typeof import("../../packages/rendering/src");
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 16;
        const renderer = await Renderer.create({ backend, canvas, width: 16, height: 16, antialias: false });
        const device = renderer.device;
        const target = device.createRenderTarget({ width: 16, height: 16, format: "rgba16f", depth: false });
        const geometry = Geometry.litPlane({ textured: true });
        const patch = (colorSpace: "srgb" | "linear", alpha: number) => new Texture({
          width: 1, height: 1, colorSpace, generateMipmaps: false, data: new Uint8Array([128, 128, 128, alpha])
        });
        const initial = patch("srgb", 129);
        const linear = patch("linear", 65);
        const replacement = patch("srgb", 193);
        const material = new TexturedUnlitMaterial({ texture: initial, color: [1, 1, 1, 1],
          renderState: { cullMode: "none", depthTest: false, depthWrite: false, blend: false } });
        const source = {
          cameraPolicy: "identity" as const, renderTarget: target, shadow: { enabled: false },
          renderItems: [{ geometry, material, modelMatrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1] }]
        };
        try {
          if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
          const pixels = [];
          for (const texture of [initial, linear, replacement]) {
            if (texture !== initial) material.setParameter("u_baseColorTexture", new TextureBinding({ name: "u_baseColorTexture", texture }));
            await renderer.renderAsync(source);
            pixels.push(Array.from(await device.readRenderTargetPixels({ target, x: 8, y: 8, width: 1, height: 1 })));
          }
          return { backend: device.kind, pixels };
        } finally {
          renderer.dispose();
          target.dispose();
          material.dispose();
          geometry.dispose();
          initial.dispose();
          linear.dispose();
          replacement.dispose();
        }
      }, backend);
      await reportR187Metric(testInfo, "linear-base-color", result);
      expect(result.backend).toBe(backend);
      for (const [index, [rgb, alpha]] of [[0.216, 129 / 255], [128 / 255, 65 / 255], [0.216, 193 / 255]].entries()) {
        const pixel = result.pixels[index]!;
        expect(pixel).toHaveLength(4);
        for (const value of pixel.slice(0, 3)) expect(Math.abs(value - rgb!)).toBeLessThanOrEqual(0.003);
        expect(Math.abs(pixel[3]! - alpha!)).toBeLessThanOrEqual(0.001);
      }
    } finally { await server.close(); }
  });
}
