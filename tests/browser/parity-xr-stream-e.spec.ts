import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.describe("Stream E XR replay on software WebGL2", () => {
  test.setTimeout(180_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("R187-754 projects two-sided canvas text with transparent margins in each eye", async ({ page }, testInfo) => {
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`, { waitUntil: "domcontentloaded" });
    const evidence = await page.evaluate(async (origin) => {
      const { camera, createAuraApp, geometry, material, scene, texture } = await import(`${origin}/packages/engine/src/public/index.ts`);
      const { resolveXRView, setXRViewCamera } = await import(`${origin}/packages/engine/src/agent-api/xr/xrViewOverride.ts`);
      const size = 160;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      document.body.append(canvas);
      const label = document.createElement("canvas");
      label.width = label.height = 128;
      const ctx = label.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.font = "72px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("H", 64, 64);
      const map = texture.canvas({ canvas: label });
      map.generateMipmaps = false;
      const bounds = (data: Uint8ClampedArray, width: number, channel: number, threshold: number) => {
        let left = width, right = -1, top = width, bottom = -1;
        for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
          if (data[(y * width + x) * 4 + channel]! <= threshold) continue;
          left = Math.min(left, x); right = Math.max(right, x);
          top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
        return { left, right, top, bottom };
      };
      const glyph = bounds(ctx.getImageData(0, 0, 128, 128).data, 128, 3, 127);
      const quad = geometry.custom(geometry.define({
        positions: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
        uvs: [0, 0, 1, 0, 1, 1, 0, 1],
        indices: [0, 1, 2, 0, 2, 3]
      }), { material: material.basic({ color: "#ffffff", map, side: "double", alphaTest: 0.5 }) });
      const app = createAuraApp(canvas, {
        autoStart: false, resize: false, pixelRatio: 1, strict: true,
        renderer: { qualityProfile: "production", backend: "webgl2", allowFallback: false, shaderFailures: "throw" },
        output: { toneMapping: "none", dither: false },
        scene: scene().background("#0000ff")
          .camera(camera.orthographic({ position: [0, 0, 2], target: [0, 0, 0], orthographicSize: 1.25 }))
          .add(quad)
      });
      const projectionMatrix = [0.8, 0, 0, 0, 0, 0.8, 0, 0, 0, 0, -0.2, 0, 0, 0, -1, 1];
      const measurements = [];
      try {
        await app.ready();
        for (const side of [1, -1]) for (const [eye, x] of [["left", -0.125], ["right", 0.125]] as const) {
          const view = resolveXRView({
            eye, projectionMatrix, transform: { matrix: [side, 0, 0, 0, 0, 1, 0, 0, 0, 0, side, 0, x, 0, 2 * side, 1] }
          }, { x: 0, y: 0, width: size, height: size });
          if (!view) throw new Error("Invalid injected eye");
          setXRViewCamera(canvas, view);
          for (let i = 0; i < 3; i++) await app.stepAsync(1 / 60);
          const bitmap = await createImageBitmap(await app.capture({ type: "png-blob" }));
          const read = new OffscreenCanvas(size, size).getContext("2d")!;
          read.drawImage(bitmap, 0, 0);
          bitmap.close();
          const pixels = read.getImageData(0, 0, size, size).data;
          const quadLeft = 16 - side * x * 64;
          const expected = side > 0 ? [quadLeft + glyph.left, quadLeft + glyph.right, 16 + glyph.top, 16 + glyph.bottom]
            : [quadLeft + 127 - glyph.right, quadLeft + 127 - glyph.left, 16 + glyph.top, 16 + glyph.bottom];
          const actual = bounds(pixels, size, 0, 127);
          const border = [quadLeft + 3, quadLeft + 124].flatMap((px) => [19, 140].map((py) =>
            Array.from(pixels.slice((py * size + px) * 4, (py * size + px) * 4 + 4))));
          measurements.push({ side, eye, expected, actual, border });
        }
        return { backend: app.backend, measurements };
      } finally { setXRViewCamera(canvas, undefined); app.dispose(); map.dispose(); canvas.remove(); }
    }, server.origin);
    await testInfo.attach("R187-754-text-eye-masks.json", { body: JSON.stringify(evidence), contentType: "application/json" });
    expect(evidence.backend).toBe("webgl2");
    for (const { actual, expected, border } of evidence.measurements) {
      expect(Math.max(...[actual.left, actual.right, actual.top, actual.bottom].map((v, i) => Math.abs(v - expected[i]!)))).toBeLessThanOrEqual(1);
      for (const pixel of border) expect(pixel).toEqual([0, 0, 255, 255]);
    }
  });

  test("R187-794 tints but does not obscure geometry behind either plane face", async ({ page }, testInfo) => {
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`, { waitUntil: "domcontentloaded" });
    const evidence = await page.evaluate(async (engineUrl) => {
      const { camera, createAuraApp, geometry, helpers, material, scene } = await import(engineUrl);
      const size = 160;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      document.body.append(canvas);
      const plate = geometry.custom(geometry.define({
        positions: [-2, -2, 0, 2, -2, 0, 2, 2, 0, -2, 2, 0],
        indices: [0, 1, 2, 0, 2, 3]
      }), { material: material.basic({ color: "#0000ff", side: "double" }) });
      const app = createAuraApp(canvas, {
        autoStart: false, resize: false, pixelRatio: 1, strict: true,
        renderer: { qualityProfile: "production", backend: "webgl2", allowFallback: false, shaderFailures: "throw" },
        output: { toneMapping: "none", dither: false },
        scene: scene()
      });
      const output = [];
      try {
        await app.ready();
        for (const side of [1, -1]) {
          await app.setScene(scene().background("#000000")
            .camera(camera.orthographic({ position: [0, 0, side * 3], target: [0, 0, 0], orthographicSize: 2 }))
            .add(plate.position(0, 0, -side))
            .add(helpers.planeSurface({ normal: [0, 0, 2], size: 2, color: "#ff0000" })));
          for (let i = 0; i < 3; i++) await app.stepAsync(1 / 60);
          const bitmap = await createImageBitmap(await app.capture({ type: "png-blob" }));
          const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          const sample = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
          output.push({ side, interior: sample(96, 72), exterior: sample(136, 72) });
        }
        return { backend: app.backend, output };
      } finally { app.dispose(); canvas.remove(); }
    }, `${server.origin}/packages/engine/src/public/index.ts`);
    await testInfo.attach("R187-794-plane-face.json", { body: JSON.stringify(evidence), contentType: "application/json" });
    expect(evidence.backend).toBe("webgl2");
    for (const { interior, exterior } of evidence.output) {
      expect(exterior).toEqual([0, 0, 255, 255]);
      expect(interior[0]).toBeGreaterThan(20);
      expect(interior[2]).toBeGreaterThan(170);
      expect(interior[2]).toBeLessThan(250);
      expect(interior[1]).toBe(0);
    }
  });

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
