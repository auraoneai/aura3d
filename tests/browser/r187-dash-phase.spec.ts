import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-098 ${backend}: three connected segments retain dash period and phase at DPR 1 and 2`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const rows = await page.evaluate(async backend => {
        const path = "/packages/engine/src/public/index.ts";
        const { camera, createAuraApp, lines, scene } = await import(path) as typeof import("../../packages/engine/src/public/index");
        const results = [];
        for (const dpr of [1, 2]) {
          const canvas = document.createElement("canvas");
          canvas.style.width = canvas.style.height = "160px";
          canvas.width = canvas.height = 160 * dpr;
          document.body.append(canvas);
          const app = createAuraApp(canvas, {
            autoStart: false, resize: false, pixelRatio: dpr, strict: true,
            renderer: { backend, allowFallback: false, shaderFailures: "throw" },
            qualityRebuild: { flags: ["A3D_PARITY_LINES"], allowUrlFlags: false },
            scene: scene().background("#000000")
              .camera(camera.orthographic({ position: [0, 0, 4], target: [0, 0, 0], orthographicSize: 1 }))
              .add(lines.fat({
                points: [[-0.8, 0, 0], [-0.29, 0, 0], [0.23, 0, 0], [0.8, 0, 0]], width: 8,
                dashed: true, dashSize: 0.145, gapSize: 0.095, dashOffset: 0.038, material: { color: "#ffffff" }
              }))
          });
          try {
            await app.ready();
            await app.stepAsync(1 / 60);
            const image = await app.capture?.({ type: "image-bitmap" });
            if (!(image instanceof ImageBitmap)) throw new Error("Expected an image bitmap capture");
            try {
              const context = new OffscreenCanvas(canvas.width, canvas.height).getContext("2d");
              if (!context) throw new Error("Expected a capture context");
              context.drawImage(image, 0, 0);
              const pixels = context.getImageData(0, canvas.height / 2, canvas.width, 1).data;
              results.push({ backend: app.backend, dpr, size: [image.width, image.height],
                mask: Array.from({ length: canvas.width }, (_, x) => pixels[x * 4]! > 127) });
            } finally { image.close(); }
          } finally { app.dispose(); canvas.remove(); }
        }
        return results;
      }, backend);
      const results = rows.map(({ mask, dpr, ...row }) => {
        const scale = 80 * dpr;
        const start = 0.2 * scale;
        const end = 1.8 * scale;
        const expected: number[] = [];
        for (let cycle = 0; cycle <= 7; cycle++) {
          for (const edge of [0, 0.145]) {
            const x = start + (cycle * 0.24 + edge - 0.038) * scale;
            if (x > start + 2 && x < end - 2) expected.push(x);
          }
        }
        const actual = mask.flatMap((on, x) => x > start + 2 && x < end - 2 && on !== mask[x - 1] ? [x] : []);
        return { ...row, dpr, actual, expected };
      });
      await reportR187Metric(testInfo, "dash-phase", results);
      expect(results.map(({ dpr }) => dpr)).toEqual([1, 2]);
      for (const { backend: actualBackend, dpr, size, actual, expected } of results) {
        expect(actualBackend).toBe(backend);
        expect(size).toEqual([160 * dpr, 160 * dpr]);
        expect(actual).toHaveLength(expected.length);
        expect(expected.length).toBeGreaterThan(10);
        for (const [index, edge] of expected.entries()) expect(Math.abs(actual[index]! - edge)).toBeLessThanOrEqual(1);
      }
    } finally { await server.close(); }
  });
}
