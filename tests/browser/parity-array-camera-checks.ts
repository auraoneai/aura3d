import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Rendered check of the array camera: four cameras draw one scene into a 2 x 2 grid of a single
 * canvas on the back end under test. Each camera looks at a different coloured cube, so each cell must show its
 * own colour, centred in its own rectangle, and nothing may leak across the cell borders.
 */
export function defineArrayCameraTests(backend: "webgl2" | "webgpu"): void {
test.describe(`parity: array camera (${backend})`, () => {
  test.setTimeout(120_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("four cameras fill four cells of one canvas, each with its own viewpoint", async ({ page }) => {
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async ({ origin, backend }) => {
      const { Geometry, MorphUnlitMaterial, Renderer, PBRMaterial } = await import(`${origin}/packages/rendering/src/index.ts`);
      const { PerspectiveCamera, createArrayCamera } = await import(`${origin}/packages/scene/src/index.ts`);

      const width = 320, height = 240;
      const canvas = document.createElement("canvas");
      canvas.id = "array-canvas";
      canvas.width = width;
      canvas.height = height;
      document.body.append(canvas);
      const renderer = await Renderer.create({ backend, canvas, width, height, clearColor: [0, 0, 0, 1], preserveDrawingBuffer: true });
      // Freeze the presented image synchronously. Direct drawImage(GPUCanvas)
      // can see a transparent surface before Chromium resolves the GPU copy.
      const scratch = document.createElement("canvas");
      scratch.width = width;
      scratch.height = height;
      const scratchContext = scratch.getContext("2d", { willReadFrequently: true })!;
      const readFrame = async (url: string): Promise<Uint8Array> => {
        scratchContext.clearRect(0, 0, width, height);
        const snapshot = new Image();
        snapshot.src = url;
        await snapshot.decode();
        scratchContext.drawImage(snapshot, 0, 0);
        const top = scratchContext.getImageData(0, 0, width, height).data;
        const rows = new Uint8Array(top.length);
        for (let y = 0; y < height; y++) rows.set(top.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
        return rows;
      };
      const geometry = Geometry.litCube(1);
      const flat = (color: readonly number[]) => new MorphUnlitMaterial({ color });
      const at = (x: number): readonly number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
      // Four cubes far apart on the X axis: red, green, blue, yellow.
      const colours: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0]];
      const items = colours.map((colour, index) => ({
        geometry, material: flat([...colour, 1]), modelMatrix: at(index * 40), label: `cube-${index}`
      }));

      // One camera per cube, each 4 units in front of its own cube.
      const array = createArrayCamera(colours.map((_, index) => {
        const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, near: 0.1, far: 30 });
        camera.transform.setPosition(index * 40, 0, 4);
        return { id: `cell-${index}`, camera, viewport: { x: (index % 2) / 2, y: Math.floor(index / 2) / 2, width: 0.5, height: 0.5 } };
      }));

      const views = array.views(width, height);
      const diagnostics = renderer.render({ source: items, views });
      const png = canvas.toDataURL("image/png");
      const pixels = await readFrame(png);
      const classify = (r: number, g: number, b: number): number =>
        r > 180 && g < 80 && b < 80 ? 0 : g > 180 && r < 80 && b < 80 ? 1 : b > 180 && r < 80 && g < 80 ? 2 : r > 180 && g > 180 && b < 80 ? 3 : -1;
      // Per cell (bottom-left origin, as readPixels returns rows bottom-up): pixel count per colour and centroid.
      const cells = views.map((view: any) => {
        const counts = [0, 0, 0, 0];
        let sumX = 0, sumY = 0, total = 0;
        const { x, y, width: w, height: h } = view.viewport;
        for (let py = y; py < y + h; py++) {
          for (let px = x; px < x + w; px++) {
            const i = (py * width + px) * 4;
            const colour = classify(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!);
            if (colour < 0) continue;
            counts[colour]!++;
            sumX += px - x;
            sumY += py - y;
            total++;
          }
        }
        return { id: view.id, viewport: view.viewport, counts, centreX: total ? sumX / total : -1, centreY: total ? sumY / total : -1, aspect: view.camera.aspect };
      });

      // Changing one camera changes only its own cell.
      array.cameras[2]!.camera.transform.setPosition(80, 0, 2);
      renderer.render({ source: items, views: array.views(width, height) });
      const after = await readFrame(canvas.toDataURL("image/png"));
      const changedPerCell = views.map((view: any) => {
        let changed = 0;
        const { x, y, width: w, height: h } = view.viewport;
        for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) {
          const i = (py * width + px) * 4;
          if (pixels[i] !== after[i] || pixels[i + 1] !== after[i + 1] || pixels[i + 2] !== after[i + 2]) changed++;
        }
        return changed;
      });
      // Rotate each camera to another ID every frame, so a stale image cannot
      // pass a static quadrant check. Both backends run the same materials.
      const lit = items.map((item, i) => ({ ...item, material: new PBRMaterial({
        baseColor: [...colours[i]!, 1], metallic: 0, roughness: 1, emissiveColor: colours[i], emissiveStrength: 1
      }) }));
      // Sample the submitted composite directly for the long replay. A 2D
      // canvas snapshot can trail a WebGPU swapchain on physical adapters.
      const target = renderer.device.createRenderTarget({ width, height, format: "rgba8", depth: false, label: "array-replay" });
      const replay = [];
      for (const batch of [items, lit]) {
        // R187-633. Check the entire RGBA footprint, including background and
        // unclassified edge pixels that an ID histogram alone cannot check.
        let reference: Uint8Array | undefined;
        const frames = [];
        const family = batch === items ? "unlit" : "pbr";
        for (let frame = 0; frame < 120; frame++) {
          for (let cell = 0; cell < 4; cell++) {
            array.cameras[cell]!.camera.transform.setPosition(((frame + cell) % 4) * 40, 0, 4);
          }
          const report = renderer.render({ source: { renderItems: batch, environmentLighting: false, shadow: false, renderTarget: target }, views: array.views(width, height) });
          const image = await renderer.device.readRenderTarget({ target });
          if (image.length !== width * height * 4) throw new Error(`${family} truncated frame ${frame}`);
          reference ??= new Uint8Array(image);
          const counts = [];
          for (let cell = 0; cell < 4; cell++) {
            const { x, y, width: w, height: h } = views[cell]!.viewport;
            const expected = (frame + cell) % 4;
            const base = views[expected]!.viewport;
            const delta = ((base.y - y) * width + base.x - x) * 4;
            let hits = 0;
            for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) {
              const i = (py * width + px) * 4;
              for (let c = i; c < i + 4; c++) {
                if (image[c] !== reference[c + delta]) {
                  throw new Error(`${family} ID ${expected} differs at pixel (${px}, ${py}) in cell ${cell}, frame ${frame}`);
                }
              }
              const actual = classify(image[i]!, image[i + 1]!, image[i + 2]!);
              if (actual === expected) hits++;
              else if (actual >= 0) throw new Error(`${family} stale ID ${actual} in cell ${cell}, frame ${frame}`);
            }
            counts.push({ expected, hits });
            if (hits < 700 || hits > 1100) {
              const offset = ((y + h / 2) * width + x + w / 2) * 4;
              throw new Error(`${family} cell ${cell}, frame ${frame} has ${hits} correct pixels, center ${image.slice(offset, offset + 4)}, draws ${report.drawCalls}, error ${report.lastError}`);
            }
          }
          frames.push({ frame, counts, drawCalls: report.drawCalls });
        }
        replay.push({ family, frames });
        for (const item of batch) item.material.dispose();
      }
      target.dispose();
      const active = renderer.device.kind;
      renderer.dispose();
      geometry.dispose();
      return { cells, replay, drawCalls: diagnostics.drawCalls, changedPerCell, png, active };
    }, { origin: server.origin, backend });

    mkdirSync("/tmp/parity-s06b-animation", { recursive: true });
    writeFileSync(`/tmp/parity-s06b-animation/array-${backend}.png`, Buffer.from(result.png.split(",")[1]!, "base64"));
    writeFileSync(`/tmp/parity-s06b-animation/array-${backend}.json`, JSON.stringify({ ...result, png: undefined }, null, 1));

    expect(result.active).toBe(backend);
    expect(result.replay.map(({ family, frames }) => [family, frames.length])).toEqual([["unlit", 120], ["pbr", 120]]);
    expect(result.cells.map((cell: { viewport: unknown }) => cell.viewport)).toEqual([
      { x: 0, y: 0, width: 160, height: 120 }, { x: 160, y: 0, width: 160, height: 120 },
      { x: 0, y: 120, width: 160, height: 120 }, { x: 160, y: 120, width: 160, height: 120 }
    ]);
    result.cells.forEach((cell: { counts: number[]; centreX: number; centreY: number; aspect: number }, index: number) => {
      // The cell shows its own cube and no other colour. A 1-unit cube whose front face is 3.5
      // units from a 60 degree camera covers about 29.7 x 29.7 px of a 120 px high cell.
      expect(cell.counts[index]).toBeGreaterThan(700);
      expect(cell.counts[index]).toBeLessThan(1100);
      cell.counts.forEach((count, colour) => { if (colour !== index) expect(count).toBe(0); });
      // Centred in its own rectangle.
      expect(Math.abs(cell.centreX - 79.5)).toBeLessThan(1);
      expect(Math.abs(cell.centreY - 59.5)).toBeLessThan(1);
      expect(cell.aspect).toBeCloseTo(160 / 120, 12);
    });
    // Moving the third camera closer changed its cell and left the other three untouched.
    expect(result.changedPerCell[2]).toBeGreaterThan(500);
    expect([result.changedPerCell[0], result.changedPerCell[1], result.changedPerCell[3]]).toEqual([0, 0, 0]);
  });
});
}
