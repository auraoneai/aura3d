import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-135 ${backend}: linear bump slope vanishes at zero and doubles with gain`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const server = await startExampleDevServer();
    try {
      await page.goto(`${server.origin}?a3d-cold-start-look=0`);
      const result = await page.evaluate(async backend => {
        const path = "/packages/engine/src/public/index.ts";
        const { camera, createAuraApp, geometry, lights, material, scene, texture } =
          await import(path) as typeof import("../../packages/engine/src/public/index");
        const ramp = texture.data({ width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]), colorSpace: "linear" });
        ramp.minFilter = ramp.magFilter = "linear";
        ramp.wrapS = ramp.wrapT = "clamp";
        ramp.generateMipmaps = false;
        const quad = geometry.dynamic({
          positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
          normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
          uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
          indices: [0, 1, 2, 0, 2, 3]
        });
        const linear = (byte: number) => {
          const s = byte / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        const measure = async (gain: number | undefined, side: number) => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 64;
          document.body.append(canvas);
          const surface = material.lambert({ color: "#ffffff", ...(gain === undefined ? {} : { bumpMap: ramp, bumpScale: gain }) });
          const app = createAuraApp(canvas, {
            autoStart: false, resize: false, pixelRatio: 1, strict: true,
            renderer: { backend, allowFallback: false, shaderFailures: "throw", output: { toneMapping: "none", dither: false } },
            scene: scene().background("#000000")
              .camera(camera.orthographic({ position: [0, 0, 4], target: [0, 0, 0], orthographicSize: 1.1 }))
              .add(geometry.custom(quad, { material: surface }))
              .add(lights.directional({ position: [side, 0, 1], target: [0, 0, 0], intensity: 0.7 }))
          });
          try {
            await app.ready();
            if (app.backend !== backend) throw new Error(`Expected ${backend}, got ${app.backend}`);
            for (let i = 0; i < 3; i++) await app.stepAsync(1 / 60);
            const image = await app.capture?.({ type: "image-bitmap" });
            if (!(image instanceof ImageBitmap)) throw new Error("Expected a rendered image");
            try {
              const ctx = new OffscreenCanvas(64, 64).getContext("2d");
              if (!ctx) throw new Error("Expected a capture context");
              ctx.drawImage(image, 0, 0);
              const pixels = ctx.getImageData(28, 28, 8, 8).data;
              return Array.from({ length: 64 }, (_, i) => linear(pixels[i * 4]!)).reduce((a, b) => a + b, 0) / 64;
            } finally { image.close(); }
          } finally { await app.disposeAsync(); canvas.remove(); }
        };
        const values = [];
        for (const gain of [undefined, 0, 0.19, 0.38]) {
          const left = await measure(gain, -1), right = await measure(gain, 1);
          values.push({ left, right, slope: (left - right) / (left + right) });
        }
        return values;
      }, backend);
      await reportR187Metric(testInfo, "bump-slope", result);
      for (const { left, right } of result) {
        expect(Math.min(left, right)).toBeGreaterThan(0.01);
        expect(Math.max(left, right)).toBeLessThan(0.98);
      }
      const [flat, zero, one, two] = result;
      expect(zero).toEqual(flat);
      expect(Math.abs(zero!.slope)).toBeLessThanOrEqual(0.001);
      expect(Math.abs(one!.slope)).toBeGreaterThan(0.1);
      expect(Math.abs(two!.slope / (2 * one!.slope) - 1)).toBeLessThanOrEqual(0.03);
    } finally { await server.close(); }
  });
}
