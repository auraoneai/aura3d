import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server.close(); });

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-068 ${backend}: DPR 2 resize retains warmed targets on repeated calls`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const result = await page.evaluate(async (requested) => {
      const path = "/packages/rendering/src/index.ts";
      const { Renderer, Geometry, UnlitMaterial } = await import(path) as typeof import("../../packages/rendering/src/index.js");
      const canvas = document.createElement("canvas");
      canvas.style.width = "320px";
      canvas.style.height = "180px";
      document.body.append(canvas);
      const renderer = await Renderer.create({
        backend: requested, canvas, width: 160, height: 90, antialias: false,
        resolution: { dynamic: false }
      });
      const geometry = Geometry.triangle();
      const material = new UnlitMaterial({ color: [0.8, 0.2, 0.1, 1] });
      const targets: ReturnType<typeof renderer.device.createRenderTarget>[] = [];
      const device = renderer.device;
      const allocate = device.createRenderTarget.bind(device);
      device.createRenderTarget = (descriptor) => {
        const target = allocate(descriptor);
        targets.push(target);
        return target;
      };
      const source = {
        renderItems: [{ geometry, material, label: "resize-history-triangle" }],
        cameraPolicy: "identity" as const,
        postprocess: {
          execution: "auto" as const, toneMapping: { operator: "linear" as const },
          taa: { blend: 0.8 }, temporal: { sceneKey: "r187-resize" }
        }
      };
      const histories = () => targets.filter((target) => target.label.startsWith("renderer-temporal-history-") && !target.disposed);
      try {
        await renderer.renderAsync(source);
        await renderer.renderAsync(source);
        const originalHistory = histories();
        const first = renderer.resizeToDisplay({ devicePixelRatio: 2 });
        await renderer.renderAsync(source);
        await renderer.renderAsync(source);
        const resizedHistory = histories();
        const before = targets.length;
        const unchanged = [];
        for (let i = 0; i < 3; i++) {
          unchanged.push(renderer.resizeToDisplay({ devicePixelRatio: 2 }));
          await renderer.renderAsync(source);
        }
        const dimensions = canvas.getBoundingClientRect();
        return {
          backend: device.kind, first, unchanged, allocations: targets.length - before,
          css: [dimensions.width, dimensions.height], backing: [canvas.width, canvas.height],
          oldHistoryCount: originalHistory.length, oldHistoryDisposed: originalHistory.every((target) => target.disposed),
          historySizes: resizedHistory.map((target) => [target.width, target.height]),
          historyRetained: resizedHistory.length === histories().length && resizedHistory.every((target) => !target.disposed)
        };
      } finally {
        renderer.dispose();
        geometry.dispose();
        material.dispose();
        canvas.remove();
      }
    }, backend);
    await reportR187Metric(testInfo, "resize-reuse", result);
    expect(result.backend).toBe(backend);
    expect(result.first).toEqual({ resized: true, cssWidth: 320, cssHeight: 180, devicePixelRatio: 2, width: 640, height: 360 });
    expect(result.css).toEqual([320, 180]);
    expect(result.backing).toEqual([640, 360]);
    expect(result.unchanged).toEqual(Array.from({ length: 3 }, () => ({ ...result.first, resized: false })));
    expect(result.allocations).toBe(0);
    expect(result.oldHistoryCount).toBeGreaterThan(0);
    expect(result.oldHistoryDisposed).toBe(true);
    expect(result.historySizes.length).toBeGreaterThan(0);
    for (const size of result.historySizes) expect(size).toEqual([640, 360]);
    expect(result.historyRetained).toBe(true);
  });
}
