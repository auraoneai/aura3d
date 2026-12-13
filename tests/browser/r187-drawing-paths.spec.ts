import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

test("R187-080 WebGPU: each opaque drawing path preserves coverage when the environment forces forward", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const server = await startExampleDevServer();
  try {
    await page.goto(server.origin);
    const rows = await page.evaluate(async () => {
      const path = "/packages/rendering/src/index.ts";
      const { Geometry, Renderer, UnlitMaterial } = await import(path) as typeof import("../../packages/rendering/src");
      const size = 96;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      document.body.append(canvas);
      const context = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Coverage readback canvas unavailable");
      const geometry = Geometry.triangle();
      const material = new UnlitMaterial({ color: [1, 0, 0, 1] });
      const renderItems = Array.from({ length: 100 }, (_, i) => ({
        geometry, material,
        modelMatrix: [0.14, 0, 0, 0, 0, 0.14, 0, 0, 0, 0, 1, 0, -0.9 + 0.2 * (i % 10), -0.9 + 0.2 * Math.floor(i / 10), 0.5, 1]
      }));
      const source = { renderItems, cameraPolicy: "identity" as const, shadow: false };
      const fallback = { ...source, environmentLighting: { color: [1, 1, 1] as const, intensity: 0.25 } };
      const coverage = () => {
        context.clearRect(0, 0, size, size);
        context.drawImage(canvas, 0, 0);
        const pixels = context.getImageData(0, 0, size, size).data;
        return Array.from({ length: size * size }, (_, pixel) => pixels[pixel * 4]! > 128 ? 1 : 0);
      };
      const results = [];
      try {
        for (const mode of ["deferred", "meshlet", "visibility"] as const) {
          const renderer = await Renderer.create({
            backend: "webgpu", canvas, width: size, height: size, antialias: false,
            clearColor: [0, 0, 0, 1], drawingPath: { mode, allowFallback: true }
          });
          try {
            const native = await renderer.renderAsync(source);
            const nativeMask = coverage();
            const forward = await renderer.renderAsync(fallback);
            const forwardMask = coverage();
            results.push({ mode, native: native.drawingPath, fallback: renderer.drawingPathDiagnostics,
              count: nativeMask.reduce((total: number, value) => total + value, 0),
              difference: nativeMask.filter((value, index) => value !== forwardMask[index]).length,
              forwardTriangles: forward.triangles });
          } finally { renderer.dispose(); }
        }
      } finally { material.dispose(); geometry.dispose(); canvas.remove(); }
      return results;
    });
    await reportR187Metric(testInfo, "drawing-path-coverage", rows);
    expect(rows.map(({ mode }) => mode)).toEqual(["deferred", "meshlet", "visibility"]);
    for (const row of rows) {
      expect(row.native).toMatchObject({ requested: row.mode, active: row.mode, triangles: 100 });
      expect(row.fallback).toMatchObject({ requested: row.mode, active: "forward", fallbackReason: "the environment requires the full forward renderer" });
      expect(row.forwardTriangles).toBe(100);
      expect(row.count).toBeGreaterThan(500);
      expect(row.difference).toBe(0);
    }
  } finally { await server.close(); }
});
