import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Rendered check of the stereo camera pair: the left eye is drawn into the left half of a canvas
 * and the right eye into the right half, on the back end under test. A cube on the focus plane lands on the same
 * spot of both halves; a nearer cube and a farther cube show opposite parallax.
 */
export function defineStereoCameraTests(backend: "webgl2" | "webgpu"): void {
test.describe(`parity: stereo camera (${backend})`, () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("the two eyes agree at the focus distance and differ in front of and behind it", async ({ page }) => {
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async ({ origin, backend }) => {
      const { Geometry, MorphUnlitMaterial, Renderer } = await import(`${origin}/packages/rendering/src/index.ts`);
      const { PerspectiveCamera, createStereoCamera } = await import(`${origin}/packages/scene/src/index.ts`);

      const width = 480, height = 240, half = width / 2;
      const canvas = document.createElement("canvas");
      canvas.id = "stereo-canvas";
      canvas.width = width;
      canvas.height = height;
      document.body.append(canvas);
      const renderer = await Renderer.create({ backend, canvas, width, height, clearColor: [0, 0, 0, 1], preserveDrawingBuffer: true });
      // Freeze each presented frame before decoding to avoid reading an unresolved swapchain.
      const scratch = document.createElement("canvas");
      scratch.width = width;
      scratch.height = height;
      const scratchContext = scratch.getContext("2d", { willReadFrequently: true })!;
      const readFrame = async (png: string): Promise<Uint8Array> => {
        const image = new Image();
        image.src = png;
        await image.decode();
        scratchContext.clearRect(0, 0, width, height);
        scratchContext.drawImage(image, 0, 0);
        const top = scratchContext.getImageData(0, 0, width, height).data;
        const rows = new Uint8Array(top.length);
        for (let y = 0; y < height; y++) rows.set(top.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
        return rows;
      };
      const geometry = Geometry.cube(1);
      const flat = (color: readonly number[]) => new MorphUnlitMaterial({ color });
      const model = (x: number, y: number, z: number, s: number): readonly number[] => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1];
      // Three cubes straight ahead, stacked vertically so they do not hide each other:
      // red in front of the focus plane, green on it, blue behind it.
      const items = [
        { geometry, material: flat([1, 0, 0, 1]), modelMatrix: model(0, 0.9, -3, 0.5), label: "near" },
        { geometry, material: flat([0, 1, 0, 1]), modelMatrix: model(0, 0, -6.5, 1), label: "focus" },
        { geometry, material: flat([0, 0, 1, 1]), modelMatrix: model(0, -3.2, -18, 3), label: "far" }
      ];

      const main = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: half / height, near: 0.1, far: 100 });
      main.transform.setPosition(0, 0, 0);
      const stereo = createStereoCamera({ eyeSeparation: 0.4, focus: 6 });

      const centroids = (pixels: Uint8Array) => {
        // [eye][colour] -> sum of x within the eye's half, and pixel count.
        const sums = [[0, 0, 0], [0, 0, 0]], counts = [[0, 0, 0], [0, 0, 0]];
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
            const colour = r > 180 && g < 80 && b < 80 ? 0 : g > 180 && r < 80 && b < 80 ? 1 : b > 180 && r < 80 && g < 80 ? 2 : -1;
            if (colour < 0) continue;
            const eye = x < half ? 0 : 1;
            sums[eye]![colour]! += x - eye * half;
            counts[eye]![colour]!++;
          }
        }
        return { x: sums.map((row, eye) => row.map((sum, colour) => counts[eye]![colour] ? sum / counts[eye]![colour]! : -1)), counts };
      };
      // R187-042. Cut one half to an empty camera, then the other, keeping
      // the occupied eye unchanged. This catches stale pixels and cross-eye writes.
      const empty = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: half / height, near: 0.1, far: 100 });
      empty.transform.setPosition(100, 0, 0);
      empty.updateCameraMatrices();
      const draw = async (cut?: number) => {
        stereo.update(main);
        // One frame, two views: each eye is drawn into its own half of the canvas.
        const diagnostics = renderer.render({
          source: items,
          views: [
            { id: "left", camera: cut === 0 ? empty : stereo.left, viewport: { x: 0, y: 0, width: half, height } },
            { id: "right", camera: cut === 1 ? empty : stereo.right, viewport: { x: half, y: 0, width: half, height } }
          ]
        });
        const png = canvas.toDataURL("image/png");
        const pixels = await readFrame(png);
        return { png, pixels, metrics: { ...centroids(pixels), drawCalls: diagnostics.drawCalls } };
      };

      const { metrics: stereoFrame, png, pixels } = await draw();
      const leakage = [];
      for (const cut of [0, 1]) {
        const after = await draw(cut);
        let stale = 0, changed = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const eye = (i / 4) % width < half ? 0 : 1;
          if (eye === cut) {
            if (after.pixels[i] || after.pixels[i + 1] || after.pixels[i + 2]) stale++;
          } else if (after.pixels[i] !== pixels[i] || after.pixels[i + 1] !== pixels[i + 1] || after.pixels[i + 2] !== pixels[i + 2]) changed++;
        }
        leakage.push({ stale, changed });
      }
      stereo.eyeSeparation = 0;
      const { metrics: flatFrame } = await draw();
      for (const item of items) item.material.dispose();
      const active = renderer.device.kind;
      renderer.dispose();
      geometry.dispose();
      return { stereoFrame, flatFrame, leakage, png, active };
    }, { origin: server.origin, backend });

    mkdirSync("/tmp/parity-s06b-animation", { recursive: true });
    writeFileSync(`/tmp/parity-s06b-animation/stereo-${backend}.png`, Buffer.from(result.png.split(",")[1]!, "base64"));
    writeFileSync(`/tmp/parity-s06b-animation/stereo-${backend}.json`, JSON.stringify({ ...result, png: undefined }, null, 1));

    expect(result.active).toBe(backend);
    expect(result.leakage).toEqual([{ stale: 0, changed: 0 }, { stale: 0, changed: 0 }]);
    const { stereoFrame, flatFrame } = result;
    const [left, right] = stereoFrame.x as [number[], number[]];
    // Every cube is visible in both halves.
    for (const eye of stereoFrame.counts) for (const count of eye) expect(count).toBeGreaterThan(1000);
    expect(stereoFrame.drawCalls).toBeGreaterThanOrEqual(3);

    // Expected horizontal positions follow from the geometry (60 degree lens, eyes 0.4 apart,
    // focus 6): projecting each cube's corners gives silhouette centres of 128.2 / 111.8 for the
    // near cube, 120 / 120 for the cube on the focus plane and 115.6 / 124.4 for the far cube,
    // in pixels from the left edge of each 240 px half. A pixel centroid reads half a pixel lower.
    const expected = { left: [128.19, 120, 115.59], right: [111.81, 120, 124.41] };
    for (let colour = 0; colour < 3; colour++) {
      expect(Math.abs(left[colour]! - (expected.left[colour]! - 0.5))).toBeLessThan(1);
      expect(Math.abs(right[colour]! - (expected.right[colour]! - 0.5))).toBeLessThan(1);
    }
    // Red, nearer than the focus plane: further right in the left eye than in the right eye.
    expect(left[0]! - right[0]!).toBeGreaterThan(14);
    // The green cube's visible face lies exactly at the convergence distance.
    expect(Math.abs(left[1]! - right[1]!)).toBeLessThanOrEqual(1);
    expect(left[0]!).toBeGreaterThan(left[1]!);
    expect(right[0]!).toBeLessThan(right[1]!);
    // Blue, farther: the other way round.
    expect(right[2]! - left[2]!).toBeGreaterThan(7);

    // With no eye separation the two halves are the same picture.
    const [flatLeft, flatRight] = flatFrame.x as [number[], number[]];
    for (let colour = 0; colour < 3; colour++) expect(Math.abs(flatLeft[colour]! - flatRight[colour]!)).toBeLessThan(0.01);
    expect(flatFrame.counts[0]).toEqual(flatFrame.counts[1]);
  });
});
}
