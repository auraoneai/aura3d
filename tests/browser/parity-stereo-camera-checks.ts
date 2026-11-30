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
      const { Geometry, MorphUnlitMaterial, Renderer, UnlitMaterial } = await import(`${origin}/packages/rendering/src/index.ts`);
      const { PerspectiveCamera, createStereoCamera } = await import(`${origin}/packages/scene/src/index.ts`);

      const width = 480, height = 240, half = width / 2;
      const canvas = document.createElement("canvas");
      canvas.id = "stereo-canvas";
      canvas.width = width;
      canvas.height = height;
      document.body.append(canvas);
      const renderer = await Renderer.create({ backend, canvas, width, height, clearColor: [0, 0, 0, 1], preserveDrawingBuffer: true });
      // The frame as bytes, rows bottom-up (the order a framebuffer read gives), copied out through
      // a 2D canvas in the same task as the draw. This works on both back ends.
      const scratch = document.createElement("canvas");
      scratch.width = width;
      scratch.height = height;
      const scratchContext = scratch.getContext("2d", { willReadFrequently: true })!;
      const readFrame = (): Uint8Array => {
        scratchContext.clearRect(0, 0, width, height);
        scratchContext.drawImage(canvas, 0, 0);
        const top = scratchContext.getImageData(0, 0, width, height).data;
        const rows = new Uint8Array(top.length);
        for (let y = 0; y < height; y++) rows.set(top.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
        return rows;
      };
      const geometry = Geometry.cube(1);
      // A flat colour material, chosen per back end because no low-level unlit material works on
      // both here: UnlitMaterial has no WGSL program, so WebGPU skips it, and with
      // MorphUnlitMaterial WebGL2 leaves out the last view of a multi-view frame from the second
      // frame on (seen with two views and with four).
      const flat = (color: readonly number[]) => backend === "webgpu"
        ? new MorphUnlitMaterial({ color })
        : new UnlitMaterial({ color, renderState: { depthTest: true, depthWrite: true, cullMode: "none" } });
      const model = (x: number, y: number, z: number, s: number): readonly number[] => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1];
      // Three cubes straight ahead, stacked vertically so they do not hide each other:
      // red in front of the focus plane, green on it, blue behind it.
      const items = [
        { geometry, material: flat([1, 0, 0, 1]), modelMatrix: model(0, 0.9, -3, 0.5), label: "near" },
        { geometry, material: flat([0, 1, 0, 1]), modelMatrix: model(0, 0, -6, 1), label: "focus" },
        { geometry, material: flat([0, 0, 1, 1]), modelMatrix: model(0, -3.2, -18, 3), label: "far" }
      ];

      const main = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: half / height, near: 0.1, far: 100 });
      main.transform.setPosition(0, 0, 0);
      const stereo = createStereoCamera({ eyeSeparation: 0.4, focus: 6 });

      const centroids = () => {
        const pixels: Uint8Array = readFrame();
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
      const active = renderer.device.kind;
      renderer.dispose();
      geometry.dispose();
      return { stereoFrame, flatFrame, png, active };
    }, { origin: server.origin, backend });

    mkdirSync("/tmp/parity-s06b-animation", { recursive: true });
    writeFileSync(`/tmp/parity-s06b-animation/stereo-${backend}.png`, Buffer.from(result.png.split(",")[1]!, "base64"));
    writeFileSync(`/tmp/parity-s06b-animation/stereo-${backend}.json`, JSON.stringify({ ...result, png: undefined }, null, 1));

    expect(result.active).toBe(backend);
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
}
