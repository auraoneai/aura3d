/**
 * Rendered check for batched.mesh geometry management, shared by the WebGL2 and the WebGPU spec.
 *
 * A batch holds a box, a sphere and a cone, one instance each, side by side. The test looks at the three screen
 * regions where they are drawn and changes the batch between frames:
 * 1. all three are drawn;
 * 2. `deleteGeometry(box)` empties the left region and leaves the other two unchanged;
 * 3. `setGeometryAt(sphere, "box")` makes the middle shape cover the corner pixels a sphere does not reach;
 * 4. `addGeometry` reuses the freed id, and a new instance of it is drawn on the left again;
 * 5. `optimize()` changes nothing on screen.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

export function defineBatchedGeometryTests(backend: "webgl2" | "webgpu"): void {
  test.describe(`batched.mesh geometry management, rendered (${backend})`, () => {
    test.setTimeout(180_000);
    let server: ExampleDevServer;

    test.beforeAll(async () => { server = await startExampleDevServer(); });
    test.afterAll(async () => { await server.close(); });

    test("deleting, replacing and re-adding a geometry changes what is drawn", async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/__parity_batched_geometry__.html", (route) => route.fulfill({
        status: 200, contentType: "text/html", body: "<!doctype html><html><body style=\"margin:0;background:#000\"></body></html>"
      }));
      await page.goto(`${server.origin}/__parity_batched_geometry__.html`, { waitUntil: "domcontentloaded" });

      const result = await page.evaluate(async ({ origin, backend }) => {
        const { batched, camera, createAuraApp, environments, lights, material, scene } = await import(`${origin}/packages/engine/src/public/index.ts`);
        const SIZE = 240;
        const canvas = document.createElement("canvas");
        canvas.width = SIZE; canvas.height = SIZE;
        canvas.style.width = `${SIZE}px`; canvas.style.height = `${SIZE}px`;
        document.body.append(canvas);

        const at = (x: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
        const batch = batched.mesh({ name: "props", maxInstances: 8, material: material.pbr({ color: "#ffffff", roughness: 1 }) });
        const box = batch.addGeometry("box");
        const sphere = batch.addGeometry("sphere");
        const cone = batch.addGeometry("cone");
        batch.setMatrixAt(batch.addInstance(box), at(-2));
        batch.setMatrixAt(batch.addInstance(sphere), at(0));
        batch.setMatrixAt(batch.addInstance(cone), at(2));

        // Straight-on orthographic view 6 units tall: the three unit shapes sit at x = -2, 0, 2 and look the same
        // wherever they are, so a shape can be compared with the same shape drawn in another place.
        const HALF_VIEW = 3;
        const view = { position: [0, 0, 8], target: [0, 0, 0], orthographicSize: HALF_VIEW, aspect: 1, near: 0.1, far: 100 } as const;
        const app = createAuraApp(canvas, {
          pixelRatio: 1, resize: false, autoStart: false, preserveDrawingBuffer: true,
          renderer: { backend },
          scene: scene().background("#000000").camera(camera.orthographic(view))
            .add(environments.none())
            // Ambient light too, so every covered pixel has some colour whatever way its surface faces:
            // the test measures which pixels a shape covers, not how they are shaded.
            .add(lights.ambient({ color: "#ffffff", intensity: 1 }))
            .add(lights.directional({ color: "#ffffff", intensity: 2, position: [0, 0, 10], target: [0, 0, 0] }))
            .add(batch)
        });
        try {
          await app.ready();
          const started = performance.now();
          while ((app.diagnostics().drawCalls ?? 0) === 0 && performance.now() - started < 30_000) {
            app.step(1 / 60); await new Promise((done) => setTimeout(done, 50));
          }
          // World units to pixels: 40 px per unit, so each shape centre falls on a whole pixel.
          const toPixel = (world: number): number => Math.round((world / HALF_VIEW * 0.5 + 0.5) * SIZE);
          let last = "";
          const capture = async () => {
            for (let i = 0; i < 3; i += 1) app.step(1 / 60);
            const bitmap = await app.capture({ type: "image-bitmap" }) as ImageBitmap;
            const read = document.createElement("canvas"); read.width = bitmap.width; read.height = bitmap.height;
            const ctx = read.getContext("2d");
            if (!ctx) throw new Error("2D pixel readback is not available");
            ctx.drawImage(bitmap, 0, 0); bitmap.close();
            const frame = ctx.getImageData(0, 0, read.width, read.height);
            last = read.toDataURL("image/png");
            // The background is pure black and every surface gets ambient light, so any colour at all means a
            // shape covers the pixel.
            const lit = (x: number, y: number): boolean => { const i = (y * frame.width + x) * 4; return frame.data[i]! + frame.data[i + 1]! + frame.data[i + 2]! > 0; };
            // Lit pixels in the 1.2-unit square around each shape's centre, and at one pixel near its top-right corner.
            const region = (centerX: number) => {
              let count = 0;
              for (let y = toPixel(-0.6); y < toPixel(0.6); y += 1) for (let x = toPixel(centerX - 0.6); x < toPixel(centerX + 0.6); x += 1) if (lit(x, y)) count += 1;
              // 0.42 right and 0.42 up of the centre: inside a unit box, outside a unit-diameter sphere (0.59 from the centre).
              const corner = lit(toPixel(centerX + 0.42), SIZE - toPixel(0.42));
              return { count, corner };
            };
            return { left: region(-2), middle: region(0), right: region(2), size: [frame.width, frame.height] };
          };

          const initial = await capture();
          batch.deleteGeometry(box);
          const afterDelete = await capture();
          batch.setGeometryAt(sphere, "box");
          const afterReplace = await capture();
          const reused = batch.addGeometry("sphere");
          batch.setMatrixAt(batch.addInstance(reused), at(-2));
          const afterReAdd = await capture();
          const optimized = batch.optimize();
          const afterOptimize = await capture();
          return {
            initial, afterDelete, afterReplace, afterReAdd, afterOptimize, optimized,
            ids: { box, sphere, cone, reused }, count: batch.count, geometryCount: batch.geometryCount,
            backend: app.diagnostics().backend ?? null, png: last
          };
        } finally {
          app.dispose();
        }
      }, { origin: server.origin, backend });

      const shotDir = process.env.PARITY_SHOT_DIR ?? testInfo.outputDir;
      mkdirSync(shotDir, { recursive: true });
      writeFileSync(resolve(shotDir, `parity-batched-geometry-${backend}.png`), Buffer.from(result.png.replace(/^data:image\/png;base64,/, ""), "base64"));
      const { png: _png, ...evidence } = result;
      console.log(`BATCHED_GEOMETRY ${JSON.stringify(evidence)}`);

      expect(errors).toEqual([]);
      expect(result.backend).toBe(backend);
      const { initial, afterDelete, afterReplace, afterReAdd, afterOptimize } = result;

      // 1. Box, sphere, cone. A unit box is 40 x 40 px here (1600 px); a unit-diameter disc is about 1257 px and
      // a cone seen from the side is a triangle of about 800 px. A box fills its corner; the others do not.
      expect(Math.abs(initial.left.count - 1600)).toBeLessThanOrEqual(80);
      expect(Math.abs(initial.middle.count - 1257)).toBeLessThanOrEqual(120);
      expect(Math.abs(initial.right.count - 800)).toBeLessThanOrEqual(120);
      expect([initial.left.corner, initial.middle.corner, initial.right.corner]).toEqual([true, false, false]);
      // A box covers more of its square than a sphere, and a sphere more than a cone.
      expect(initial.left.count).toBeGreaterThan(initial.middle.count);
      expect(initial.middle.count).toBeGreaterThan(initial.right.count);

      // 2. The box and its instance are gone; the others are untouched.
      expect(afterDelete.left.count).toBe(0);
      expect(afterDelete.middle).toEqual(initial.middle);
      expect(afterDelete.right).toEqual(initial.right);

      // 3. The sphere's instance is a box now: same place, and it covers what the box covered at the start.
      expect(afterReplace.middle.corner).toBe(true);
      expect(afterReplace.middle.count).toBe(initial.left.count);
      expect(afterReplace.left.count).toBe(0);
      expect(afterReplace.right).toEqual(initial.right);

      // 4. The freed id is reused, and its new instance draws a sphere on the left.
      expect(result.ids.reused).toBe(result.ids.box);
      expect(afterReAdd.left).toEqual(initial.middle);
      expect(afterReAdd.middle).toEqual(afterReplace.middle);
      expect([result.count, result.geometryCount]).toEqual([3, 3]);

      // 5. optimize() is not visible.
      expect(afterOptimize).toEqual(afterReAdd);
      expect(result.optimized.geometries).toBe(3);
      expect(result.optimized.packed).toBe(true);
    });
  });
}
