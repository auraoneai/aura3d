import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.describe("Stream E XR replay on software WebGL2", () => {
  test.setTimeout(180_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("R187-760 renders a concave plane and retires its buffers", async ({ page }, testInfo) => {
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`, { waitUntil: "domcontentloaded" });
    const evidence = await page.evaluate(async (engineUrl) => {
      const { camera, createAuraApp, material, primitives, scene, xr } = await import(engineUrl);
      const size = 160;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      document.body.append(canvas);
      const app = createAuraApp(canvas, {
        autoStart: false, resize: false, pixelRatio: 1, strict: true,
        renderer: { qualityProfile: "production", backend: "webgl2", allowFallback: false, shaderFailures: "throw" },
        output: { toneMapping: "none", dither: false },
        scene: scene().background("#000000")
          .camera(camera.orthographic({ position: [0, 5, 0.001], target: [0, 0, 0], orthographicSize: 4 }))
          .add(primitives.box({ position: [0, -12, 0], material: material.basic({ color: "#000000" }) }))
      });
      const listeners = new Map<string, (event: unknown) => void>();
      const runtime = { on(event: string, callback: (event: unknown) => void) {
        listeners.set(event, callback);
        return () => { listeners.delete(event); };
      } };
      const planes = xr.planes({ runtime, nodes: app.nodes, mode: "polygon", material: material.basic({ color: "#ff0000", side: "double" }) });
      const points = [[0, 0, 0], [2, 0, 0], [2, 0, 1], [1, 0, 1], [1, 0, 2], [0, 0, 2]];
      const publish = (x: number, present = true) => listeners.get("pose")?.({ sample: { planes: present ? [{
        id: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, -1, 1],
        polygon: points.map((point) => [...point])
      }] : [] } });
      const read = async () => {
        for (let i = 0; i < 3; i++) await app.stepAsync(1 / 60);
        const bitmap = await createImageBitmap(await app.capture({ type: "png-blob" }));
        const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const { data } = ctx.getImageData(0, 0, size, size);
        let count = 0, sumX = 0;
        for (let i = 0; i < size * size; i++) if (data[i * 4] > 180 && data[i * 4 + 1] < 40) {
          count++;
          sumX += i % size;
        }
        return { count, centreX: count ? sumX / count : null, buffers: app.info.memory.geometries, handles: app.nodes.ids().filter((id: string) => id.startsWith("xr-planes/")).length };
      };
      try {
        await app.ready();
        const before = await read();
        publish(-2);
        const first = await read();
        publish(0);
        const moved = await read();
        points[1][0] = points[2][0] = 3;
        publish(0);
        const revised = await read();
        publish(0, false);
        const removed = await read();
        publish(0);
        await read();
        listeners.get("sessionend")?.({});
        const exited = await read();
        return { before, first, moved, revised, removed, exited, backend: app.backend };
      } finally { planes.dispose(); app.dispose(); canvas.remove(); }
    }, `${server.origin}/packages/engine/src/public/index.ts`);
    await testInfo.attach("R187-760-plane-buffers.json", { body: JSON.stringify(evidence), contentType: "application/json" });
    const { before, first, moved, revised, removed, exited } = evidence;
    expect(evidence.backend).toBe("webgl2");
    expect(before.count).toBe(0);
    const pixelArea = (160 / 8) ** 2;
    expect(Math.abs(first.count / pixelArea - 3) / 3).toBeLessThan(0.01);
    expect(Math.abs(revised.count / pixelArea - 4) / 4).toBeLessThan(0.01);
    expect(Math.abs(moved.centreX! - first.centreX! - 40)).toBeLessThanOrEqual(1);
    expect([first.handles, moved.handles, revised.handles]).toEqual([1, 1, 1]);
    expect(first.buffers).toBeGreaterThan(before.buffers);
    expect([moved.buffers, revised.buffers]).toEqual([first.buffers, first.buffers]);
    expect(removed).toEqual(before);
    expect(exited).toEqual(before);
  });
});
