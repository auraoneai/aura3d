import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

test("R187-386 animated curve instances cover CPU shadow silhouettes and emit motion", async ({ page }, info) => {
  test.setTimeout(120_000);
  const server = await startExampleDevServer();
  try {
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`);
    const results = await page.evaluate(async origin => {
      const { WebGL2Device } = await import(`${origin}/packages/rendering/src/index.ts`);
      const { WebGPUDevice } = await import(`${origin}/packages/rendering/src/webgpu.ts`);
      const { createAuraCurveModifierGPU, deformAuraMeshAlongCurve } = await import(`${origin}/packages/engine/src/public/geometry-tools.ts`);
      const size = 500;
      // Ten ribbons per path. The light projects the varying depth into horizontal
      // displacement. Row centers are at half-cell boundaries on both backends.
      const curves = Array.from({ length: 10 }, (_, row) => ({
        getPoint: (t: number) => [1.96 * t - 0.98, 0.2 * row - 0.9, 0.06 * Math.sin(t * 6)]
      }));
      const source = {
        kind: "aura-custom-geometry",
        positions: [0, -0.025, 0, 0, 0.025, 0, 0, 0.025, 1, 0, -0.025, 1],
        indices: [0, 1, 2, 2, 3, 0]
      };
      const initial = Array.from({ length: 100 }, (_, i) => ({ curve: Math.floor(i / 10), offset: 0.1 * (i % 10), span: 0.06 }));
      const next = initial.map(instance => ({ ...instance, offset: instance.offset + 0.02 }));
      const camera = Float32Array.from({ length: 16 }, (_, i) => Number(i % 5 === 0));
      const light = camera.slice();
      light[8] = 0.6;
      const expected = next.map(({ curve, offset, span }) => {
        const cpu = deformAuraMeshAlongCurve(source, {
          curve: { getPoint: (t: number) => curves[curve]!.getPoint(offset + span * t) }
        }).geometry.positions;
        return [0, 6].map(i => (cpu[i] + light[8]! * cpu[i + 2] + 1) * size / 2);
      });
      const results = [];
      for (const backend of ["webgl2", "webgpu"]) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const device = backend === "webgl2"
          ? WebGL2Device.create({ canvas, antialias: false, errorCheckMode: "strict" })
          : await WebGPUDevice.create({ canvas, requireNativeRendering: true });
        try {
          const target = device.createRenderTarget({ width: size, height: size, depth: true, format: "rgba8" });
          const flow = createAuraCurveModifierGPU(device, source, { curves, instances: initial });
          const render = async (pass: string): Promise<Uint8Array> => {
            device.beginFrame(size, size);
            device.setRenderTarget(target);
            device.clear([0, 0, 0, 0]);
            flow.draw(pass, pass === "shadow" ? light : camera);
            device.endFrame();
            return device.readRenderTarget({ target });
          };
          const before = await render("color");
          flow.update(next);
          const after = await render("color");
          const shadow = await render("shadow");
          // Motion is strictly positive here, so its red component survives UNORM.
          const motion = await render("motion");
          flow.update(next);
          const stopped = await render("motion");
          let maxEdgeError = 0;
          let spans = 0;
          for (let y = 25; y < size; y += 50) {
            let active = false;
            const edges: number[] = [];
            for (let x = 0; x <= size; x++) {
              const covered = x < size && shadow[(y * size + x) * 4]! > 0;
              if (covered !== active) edges.push(x);
              active = covered;
            }
            if (edges.length !== 20) throw Error(`${backend} row ${y} has ${edges.length} edges`);
            for (let j = 0; j < 10; j++) {
              const [left, right] = expected[spans++]!;
              maxEdgeError = Math.max(maxEdgeError, Math.abs(edges[j * 2]! - left!), Math.abs(edges[j * 2 + 1]! - right!));
            }
          }
          const red = (pixels: Uint8Array) => pixels.reduce((sum, value, i) => sum + Number(i % 4 === 0 && value > 0), 0);
          const moved = after.reduce((sum, value, i) => sum + Number(i % 4 === 0 && value !== before[i]), 0);
          results.push({ backend, spans, maxEdgeError, moved, movingPixels: red(motion), stationaryPixels: red(stopped) });
          flow.dispose();
          target.dispose();
        } finally {
          device.dispose();
        }
      }
      return results;
    }, server.origin);
    await info.attach("curve-motion-shadow", { body: JSON.stringify(results), contentType: "application/json" });
    for (const result of results) {
      expect(result.spans).toBe(100);
      expect(result.maxEdgeError).toBeLessThanOrEqual(1);
      expect(result.moved).toBeGreaterThan(10_000);
      expect(result.movingPixels).toBeGreaterThan(30_000);
      expect(result.stationaryPixels).toBe(0);
    }
  } finally {
    await server.close();
  }
});
