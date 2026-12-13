import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-066 ${backend}: warmed render and renderAsync agree before and after device loss`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const result = await page.evaluate(async backend => {
        const path = "/packages/rendering/src/index.ts";
        const { Geometry, Renderer, UnlitMaterial } = await import(path) as typeof import("../../packages/rendering/src");
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 32;
        document.body.append(canvas);
        const renderer = await Renderer.create({ backend, canvas, width: 32, height: 32, antialias: false });
        const device = renderer.device;
        const geometry = Geometry.triangle();
        const opaque = new UnlitMaterial({ color: [1, 0, 0, 1] });
        const transparent = new UnlitMaterial({ color: [0, 1, 0, 0.5], renderState: { blendMode: "alpha" } });
        const target = device.createRenderTarget({ width: 32, height: 32, format: "rgba8", depth: true });
        const source = {
          cameraPolicy: "identity" as const, renderTarget: target, shadow: { enabled: false },
          renderItems: [
            { label: "transparent", geometry, material: transparent, modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.25, 0, 0, 1] },
            { label: "opaque", geometry, material: opaque }
          ]
        };
        const draw = device.draw.bind(device);
        const ids: string[] = [];
        try {
          await renderer.renderAsync(source);
          await renderer.renderAsync(source);
          if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
          device.draw = command => {
            if (command.label && /^(opaque|transparent)(?:-|$)/.test(command.label)) ids.push(command.label);
            draw(command);
          };
          renderer.render(source);
          const sync = { ids: ids.splice(0), pixels: Array.from(await device.readRenderTargetPixels({ target })) };
          await renderer.renderAsync(source);
          const async = { ids: ids.splice(0), pixels: Array.from(await device.readRenderTargetPixels({ target })) };
          const lost = new Promise<void>(resolve => renderer.onDeviceLost(resolve));
          if (!renderer.forceContextLoss()) throw new Error("The live renderer did not accept device loss");
          await lost;
          const failure = async (operation: () => unknown) => {
            try { await operation(); return null; } catch (error) {
              return { name: (error as Error).name, code: (error as { code?: string }).code ?? null };
            }
          };
          const errors = [await failure(() => renderer.render(source)), await failure(() => renderer.renderAsync(source))];
          return { backend: device.kind, sync, async, errors, staleDraws: ids };
        } finally {
          device.draw = draw;
          target.dispose();
          renderer.dispose();
          opaque.dispose();
          transparent.dispose();
          geometry.dispose();
          canvas.remove();
        }
      }, backend);
      const maxByteDelta = Math.max(...result.sync.pixels.map((value, index) => Math.abs(value - result.async.pixels[index]!)));
      const center = result.sync.pixels.slice((16 * 32 + 16) * 4, (16 * 32 + 16) * 4 + 4);
      await reportR187Metric(testInfo, "render-entrypoints", {
        backend: result.backend, syncIds: result.sync.ids, asyncIds: result.async.ids, maxByteDelta, center,
        errors: result.errors, staleDraws: result.staleDraws
      });
      expect(result.backend).toBe(backend);
      expect(result.sync.ids.map(id => id.split("-")[0])).toEqual(["opaque", "transparent"]);
      expect(result.async.ids).toEqual(result.sync.ids);
      expect(result.sync.pixels).toHaveLength(32 * 32 * 4);
      expect(result.async.pixels).toHaveLength(result.sync.pixels.length);
      expect(center[0]).toBeGreaterThan(0);
      expect(center[1]).toBeGreaterThan(0);
      expect(maxByteDelta).toBeLessThanOrEqual(1);
      expect(result.errors[0]?.code).toBe("CONTEXT_LOST");
      expect(result.errors[1]).toEqual(result.errors[0]);
      expect(result.staleDraws).toEqual([]);
    } finally { await server.close(); }
  });
}
