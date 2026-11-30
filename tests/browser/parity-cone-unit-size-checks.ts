/**
 * Rendered check for the unit cone size, shared by the WebGL2 and the WebGPU spec. An orthographic camera at 80 px per world unit looks at
 * four unlit shapes of node size [1, 1, 1]: a cylinder (the reference), `primitives.cone`, `instances.cone`, and
 * `primitives.cone` with `params: { radius: 1 }` (the former default). The drawn width of each shape is read back
 * from the frame: the two default cones are as wide as the cylinder, and the radius 1 cone is twice as wide.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

interface Extent { readonly width: number; readonly height: number; readonly pixels: number }

export function defineConeUnitSizeTests(backend: "webgl2" | "webgpu"): void {
test.describe(`unit cone size, rendered (${backend})`, () => {
  test.setTimeout(120_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("a default cone is drawn as wide as a cylinder of the same size; params.radius 1 draws it twice as wide", async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/__parity_cone__.html", (route) => route.fulfill({
      status: 200, contentType: "text/html", body: "<!doctype html><html><body style=\"margin:0;background:#000\"></body></html>"
    }));
    await page.goto(`${server.origin}/__parity_cone__.html`, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async ({ origin, backend }) => {
      const { camera, createAuraApp, instances, material, primitives, scene } = await import(`${origin}/packages/engine/src/public/index.ts`);
      const canvas = document.createElement("canvas");
      canvas.width = 640; canvas.height = 240;
      canvas.style.width = "640px"; canvas.style.height = "240px";
      document.body.append(canvas);
      const flat = (color: string) => material.basic({ color });
      const app = createAuraApp(canvas, {
        pixelRatio: 1, resize: false, autoStart: false, preserveDrawingBuffer: true,
        renderer: { backend },
        scene: scene()
          .background("#000000")
          // 240 px tall, 1.5 units above and below the target: 80 px per world unit.
          .camera(camera.orthographic({ position: [0, 0, 8], target: [0, 0, 0], orthographicSize: 1.5, near: 0.1, far: 50 }))
          .add(primitives.cylinder({ name: "cylinder", size: [1, 1, 1], position: [-3, 0, 0], material: flat("#ff0000") }))
          .add(primitives.cone({ name: "cone", size: [1, 1, 1], position: [-1.5, 0, 0], material: flat("#00ff00") }))
          .add(instances.cone({ name: "instanced cone", size: [1, 1, 1], transforms: [{ position: [0, 0, 0] }], material: flat("#0000ff") }))
          .add(primitives.cone({ name: "former cone", size: [1, 1, 1], position: [2, 0, 0], params: { radius: 1 }, material: flat("#ffff00") }))
      });
      try {
        await app.ready();
        const started = performance.now();
        while ((app.diagnostics().drawCalls ?? 0) === 0 && performance.now() - started < 30_000) {
          app.step(1 / 60); await new Promise((done) => setTimeout(done, 50));
        }
        for (let i = 0; i < 4; i += 1) app.step(1 / 60);
        const bitmap = await app.capture({ type: "image-bitmap" }) as ImageBitmap;
        const read = document.createElement("canvas"); read.width = bitmap.width; read.height = bitmap.height;
        const ctx = read.getContext("2d");
        if (!ctx) throw new Error("2D pixel readback is not available");
        ctx.drawImage(bitmap, 0, 0); bitmap.close();
        const { data, width, height } = ctx.getImageData(0, 0, read.width, read.height);
        // Classify each pixel by which channels are lit; the four materials are pure red, green, blue and yellow.
        const classify = (r: number, g: number, b: number): string | undefined => {
          const hi = (v: number) => v > 140, lo = (v: number) => v < 90;
          if (hi(r) && lo(g) && lo(b)) return "cylinder";
          if (lo(r) && hi(g) && lo(b)) return "cone";
          if (lo(r) && lo(g) && hi(b)) return "instancedCone";
          if (hi(r) && hi(g) && lo(b)) return "formerCone";
          return undefined;
        };
        const boxes: Record<string, { minX: number; maxX: number; minY: number; maxY: number; pixels: number }> = {};
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const at = (y * width + x) * 4;
            const name = classify(data[at]!, data[at + 1]!, data[at + 2]!);
            if (!name) continue;
            const box = boxes[name] ?? (boxes[name] = { minX: x, maxX: x, minY: y, maxY: y, pixels: 0 });
            box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
            box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y);
            box.pixels += 1;
          }
        }
        const extents: Record<string, { width: number; height: number; pixels: number }> = {};
        for (const [name, box] of Object.entries(boxes)) {
          extents[name] = { width: box.maxX - box.minX + 1, height: box.maxY - box.minY + 1, pixels: box.pixels };
        }
        return { extents, size: [width, height], backend: app.diagnostics().backend ?? null, png: read.toDataURL("image/png") };
      } finally {
        app.dispose();
      }
    }, { origin: server.origin, backend });

    const shotDir = process.env.PARITY_SHOT_DIR ?? testInfo.outputDir;
    mkdirSync(shotDir, { recursive: true });
    writeFileSync(resolve(shotDir, `parity-cone-unit-size-${backend}.png`), Buffer.from(result.png.replace(/^data:image\/png;base64,/, ""), "base64"));
    console.log(`CONE_UNIT_SIZE ${JSON.stringify({ extents: result.extents, size: result.size, backend: result.backend })}`);

    const extents = result.extents as Record<string, Extent>;
    expect(errors).toEqual([]);
    expect(result.backend).toBe(backend);
    expect(result.size).toEqual([640, 240]);
    // 80 px per unit: a [1, 1, 1] cylinder is 80 px wide and tall.
    expect(Math.abs(extents.cylinder!.width - 80)).toBeLessThanOrEqual(2);
    expect(Math.abs(extents.cylinder!.height - 80)).toBeLessThanOrEqual(2);
    for (const name of ["cone", "instancedCone"]) {
      expect(Math.abs(extents[name]!.width - extents.cylinder!.width), `${name} width against the cylinder`).toBeLessThanOrEqual(2);
      expect(Math.abs(extents[name]!.height - extents.cylinder!.height), `${name} height against the cylinder`).toBeLessThanOrEqual(2);
      // A triangle silhouette covers about half of the cylinder's rectangle.
      expect(extents[name]!.pixels / extents.cylinder!.pixels).toBeGreaterThan(0.4);
      expect(extents[name]!.pixels / extents.cylinder!.pixels).toBeLessThan(0.6);
    }
    expect(Math.abs(extents.formerCone!.width - 2 * extents.cylinder!.width)).toBeLessThanOrEqual(3);
    expect(Math.abs(extents.formerCone!.height - extents.cylinder!.height)).toBeLessThanOrEqual(2);
  });
});
}
