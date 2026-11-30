import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Rendered check of the stereo camera pair: the left eye is drawn into the left half of a canvas
 * and the right eye into the right half, on WebGL2. A cube on the focus plane lands on the same
 * spot of both halves; a nearer cube and a farther cube show opposite parallax.
 */
test.describe("parity: stereo camera", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("the two eyes agree at the focus distance and differ in front of and behind it", async ({ page }) => {
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async (origin) => {
      const { Geometry, Renderer, UnlitMaterial } = await import(`${origin}/packages/rendering/src/index.ts`);
      const { PerspectiveCamera, createStereoCamera } = await import(`${origin}/packages/scene/src/index.ts`);

      const width = 480, height = 240, half = width / 2;
      const canvas = document.createElement("canvas");
      canvas.id = "stereo-canvas";
      canvas.width = width;
      canvas.height = height;
      document.body.append(canvas);
      const renderer = await Renderer.create({
        backend: "webgl2", canvas, width, height, clearColor: [0, 0, 0, 1], preserveDrawingBuffer: true
      });
      const geometry = Geometry.cube(1);
      const state = { depthTest: true, depthWrite: true, cullMode: "none" };
      const model = (x: number, y: number, z: number, s: number): readonly number[] => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1];
      // Three cubes straight ahead, stacked vertically so they do not hide each other:
      // red in front of the focus plane, green on it, blue behind it.
      const items = [
        { geometry, material: new UnlitMaterial({ color: [1, 0, 0, 1], renderState: state }), modelMatrix: model(0, 0.9, -3, 0.5), label: "near" },
        { geometry, material: new UnlitMaterial({ color: [0, 1, 0, 1], renderState: state }), modelMatrix: model(0, 0, -6, 1), label: "focus" },
        { geometry, material: new UnlitMaterial({ color: [0, 0, 1, 1], renderState: state }), modelMatrix: model(0, -3.2, -18, 3), label: "far" }
      ];

      const main = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: half / height, near: 0.1, far: 100 });
      main.transform.setPosition(0, 0, 0);
      const stereo = createStereoCamera({ eyeSeparation: 0.4, focus: 6 });

      const centroids = () => {
        const pixels: Uint8Array = renderer.device.readPixels(0, 0, width, height);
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
      const draw = () => {
        stereo.update(main);
        // One frame, two views: each eye is drawn into its own half of the canvas.
        const diagnostics = renderer.render({
          source: items,
          views: [
            { id: "left", camera: stereo.left, viewport: { x: 0, y: 0, width: half, height } },
            { id: "right", camera: stereo.right, viewport: { x: half, y: 0, width: half, height } }
          ]
        });
        return { ...centroids(), drawCalls: diagnostics.drawCalls };
      };

      const stereoFrame = draw();
      const png = canvas.toDataURL("image/png");
      stereo.eyeSeparation = 0;
      const flatFrame = draw();
      renderer.dispose();
      geometry.dispose();
      return { stereoFrame, flatFrame, png };
    }, server.origin);

    mkdirSync("/tmp/parity-s06-animation", { recursive: true });
    writeFileSync("/tmp/parity-s06-animation/stereo.png", Buffer.from(result.png.split(",")[1]!, "base64"));
    writeFileSync("/tmp/parity-s06-animation/stereo.json", JSON.stringify({ ...result, png: undefined }, null, 1));

    const { stereoFrame, flatFrame } = result;
    const [left, right] = stereoFrame.x as [number[], number[]];
    // Every cube is visible in both halves.
    for (const eye of stereoFrame.counts) for (const count of eye) expect(count).toBeGreaterThan(1000);
    expect(stereoFrame.drawCalls).toBeGreaterThanOrEqual(3);

    // Expected horizontal positions follow from the geometry (60 degree lens, eyes 0.4 apart,
    // focus 6): projecting each cube's corners gives silhouette centres of 128.2 / 111.8 for the
    // near cube, 120.6 / 119.4 for the cube on the focus plane and 115.6 / 124.4 for the far cube,
    // in pixels from the left edge of each 240 px half. A pixel centroid reads half a pixel lower.
    const expected = { left: [128.19, 120.63, 115.59], right: [111.81, 119.37, 124.41] };
    for (let colour = 0; colour < 3; colour++) {
      expect(Math.abs(left[colour]! - (expected.left[colour]! - 0.5))).toBeLessThan(1);
      expect(Math.abs(right[colour]! - (expected.right[colour]! - 0.5))).toBeLessThan(1);
    }
    // Red, nearer than the focus plane: further right in the left eye than in the right eye.
    expect(left[0]! - right[0]!).toBeGreaterThan(14);
    // Green, on the focus plane: nearly the same column in both eyes (its front face is a little
    // nearer than the focus plane, which accounts for the remaining pixel and a half).
    expect(Math.abs(left[1]! - right[1]!)).toBeLessThan(2);
    // Blue, farther: the other way round.
    expect(right[2]! - left[2]!).toBeGreaterThan(7);

    // With no eye separation the two halves are the same picture.
    const [flatLeft, flatRight] = flatFrame.x as [number[], number[]];
    for (let colour = 0; colour < 3; colour++) expect(Math.abs(flatLeft[colour]! - flatRight[colour]!)).toBeLessThan(0.01);
    expect(flatFrame.counts[0]).toEqual(flatFrame.counts[1]);
  });
});
