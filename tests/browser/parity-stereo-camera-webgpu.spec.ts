import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { parityAdapter } from "./parity-adapter";
import { defineStereoCameraTests } from "./parity-stereo-camera-checks";

/**
 * The checks of `parity-stereo-camera-checks.ts` on the WebGPU back end,
 * using `parityAdapter()` so physical GPU runs prove a real hardware adapter
 * while software CI preserves SwiftShader by default.
 */
parityAdapter();

defineStereoCameraTests("webgpu");

test.describe("parity: stereo camera 120-frame replay (webgpu)", () => {
  test.setTimeout(120_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("replays 120 unlit and PBR stereo frames with live eye separation changes and zero stale pixels", async ({ page }) => {
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async ({ origin }) => {
      const { Geometry, MorphUnlitMaterial, PBRMaterial, Renderer } = await import(`${origin}/packages/rendering/src/index.ts`);
      const { PerspectiveCamera, createStereoCamera } = await import(`${origin}/packages/scene/src/index.ts`);

      const width = 480, height = 240, half = width / 2;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      document.body.append(canvas);
      const renderer = await Renderer.create({ backend: "webgpu", canvas, width, height, clearColor: [0, 0, 0, 1], preserveDrawingBuffer: true });
      const geometry = Geometry.litCube(1);
      const model = (x: number, y: number, z: number, s: number): readonly number[] => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1];
      const colours: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
      const placements = [
        { modelMatrix: model(0, 0.9, -3, 0.5), label: "near" },
        { modelMatrix: model(0, 0, -6.5, 1), label: "focus" },
        { modelMatrix: model(0, -3.2, -18, 3), label: "far" }
      ];
      const unlit = placements.map((entry, i) => ({
        ...entry,
        geometry,
        material: new MorphUnlitMaterial({ color: [...colours[i]!, 1] })
      }));
      const pbr = placements.map((entry, i) => ({
        ...entry,
        geometry,
        material: new PBRMaterial({
          baseColor: [...colours[i]!, 1], metallic: 0, roughness: 1, emissiveColor: colours[i], emissiveStrength: 1
        })
      }));
      const main = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: half / height, near: 0.1, far: 100 });
      main.transform.setPosition(0, 0, 0);
      const stereo = createStereoCamera({ eyeSeparation: 0.4, focus: 6 });
      const target = renderer.device.createRenderTarget({ width, height, format: "rgba8", depth: false, label: "stereo-replay-webgpu" });
      const separations = [0.2, 0.4, 0.6, 0] as const;

      const centroids = (pixels: Uint8Array) => {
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

      const replay = [];
      for (const batch of [unlit, pbr]) {
        const family = batch === unlit ? "unlit" : "pbr";
        const references: (Uint8Array | undefined)[] = [undefined, undefined, undefined, undefined];
        const parallaxByPhase = [0, 0, 0, 0];
        let frameCount = 0;
        for (let frame = 0; frame < 120; frame++) {
          const phase = frame % separations.length;
          const separation = separations[phase]!;
          stereo.eyeSeparation = separation;
          stereo.update(main);
          const report = renderer.render({
            source: { renderItems: batch, environmentLighting: false, shadow: false, renderTarget: target },
            views: [
              { id: "left", camera: stereo.left, viewport: { x: 0, y: 0, width: half, height } },
              { id: "right", camera: stereo.right, viewport: { x: half, y: 0, width: half, height } }
            ]
          });
          const image = await renderer.device.readRenderTarget({ target });
          if (image.length !== width * height * 4) throw new Error(`${family} truncated stereo frame ${frame}`);
          const ref = references[phase];
          if (!ref) {
            references[phase] = new Uint8Array(image);
            const metrics = centroids(image);
            for (const eye of metrics.counts) for (const count of eye) {
              if (count <= 1000) throw new Error(`${family} missing cube pixels at phase ${phase} (draws=${report.drawCalls}, err=${report.lastError})`);
            }
            const [left, right] = metrics.x as [number[], number[]];
            if (separation === 0) {
              for (let c = 0; c < 3; c++) {
                if (Math.abs(left[c]! - right[c]!) > 0.01) throw new Error(`${family} non-zero parallax at separation 0`);
              }
            } else {
              if (!(left[0]! - right[0]! > 6)) throw new Error(`${family} near parallax too small at separation ${separation}`);
              if (Math.abs(left[1]! - right[1]!) > 1) throw new Error(`${family} focus plane drift at separation ${separation}`);
              if (!(right[2]! - left[2]! > 3)) throw new Error(`${family} far parallax too small at separation ${separation}`);
            }
            parallaxByPhase[phase] = left[0]! - right[0]!;
          } else {
            for (let i = 0; i < image.length; i++) {
              if (image[i] !== ref[i]) throw new Error(`${family} stereo frame ${frame} phase ${phase} drifted at byte ${i}`);
            }
          }
          frameCount++;
        }
        replay.push({ family, frameCount, parallaxByPhase });
        for (const item of batch) item.material.dispose();
      }
      target.dispose();
      const active = renderer.device.kind;
      renderer.dispose();
      geometry.dispose();
      return { active, replay };
    }, { origin: server.origin });

    expect(result.active).toBe("webgpu");
    expect(result.replay.map(({ family, frameCount }) => [family, frameCount])).toEqual([["unlit", 120], ["pbr", 120]]);
    for (const entry of result.replay) {
      expect(entry.parallaxByPhase[3]).toBeCloseTo(0, 2);
      expect(entry.parallaxByPhase[0]!).toBeGreaterThan(6);
      expect(entry.parallaxByPhase[1]!).toBeGreaterThan(entry.parallaxByPhase[0]!);
      expect(entry.parallaxByPhase[2]!).toBeGreaterThan(entry.parallaxByPhase[1]!);
    }
  });
});
