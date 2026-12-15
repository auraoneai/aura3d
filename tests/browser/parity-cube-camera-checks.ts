import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Rendered check of the cube camera on the back end under test: six differently coloured cubes
 * surround the cube camera, one on each axis. The faces are captured with `updateAsync`, which
 * works on both back ends. After it, each face of the captured cube texture must show the
 * colour of the cube on its own axis and no other colour, and moving the cube camera must change
 * what the faces see.
 */
export function defineCubeCameraTests(backend: "webgl2" | "webgpu"): void {
test.describe(`parity: cube camera (${backend})`, () => {
  test.setTimeout(60_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("renders the surroundings into six faces, one axis each", async ({ page }) => {
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async ({ origin, backend }) => {
      const { Geometry, MorphUnlitMaterial, Renderer, createCubeCamera } = await import(`${origin}/packages/rendering/src/index.ts`);

      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 64;
      document.body.append(canvas);
      const renderer = await Renderer.create({ backend, canvas, width: 64, height: 64, clearColor: [0, 0, 0, 1] });
      const geometry = Geometry.cube(1);
      const flat = (color: readonly number[]) => new MorphUnlitMaterial({ color });
      const at = (x: number, y: number, z: number): readonly number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
      // One cube 4 units out on each axis, in the face order +X, -X, +Y, -Y, +Z, -Z.
      const axes: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
      const colours: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1]];
      const items = axes.map((axis, index) => ({
        geometry, material: flat([...colours[index]!, 1]),
        modelMatrix: at(axis[0] * 4, axis[1] * 4, axis[2] * 4), label: `axis-${index}`
      }));

      const size = 32;
      const cube = createCubeCamera(renderer, { resolution: size, near: 0.1, far: 50 });
      const classify = (r: number, g: number, b: number): number => {
        const key = (r > 180 ? 4 : 0) | (g > 180 ? 2 : 0) | (b > 180 ? 1 : 0);
        const lit = [r, g, b].every(v => v > 180 || v < 80);
        return lit ? [-1, 2, 1, 5, 0, 4, 3, -1][key]! : -1; // index into `colours`, -1 for background
      };
      // Read the finished GPU attachments only for this test, after capture has returned.
      const readFaces = async () => Promise.all(cube.renderTargets.map(async (target: any, index: number) => {
        const pixels = await renderer.device.readFloatRenderTarget({ target, mipLevel: 0 });
        const data = Uint8ClampedArray.from(pixels, (value: number) => value * 255);
        for (let level = 1; level < target.colorTexture.mipLevelCount; level++) {
          const mip = await renderer.device.readFloatRenderTarget({ target, mipLevel: level });
          if (!mip.every(Number.isFinite) || !mip.some((v: number, i: number) => i % 4 === 3 && v > 0)) {
            throw new Error(`missing cube layer ${index} level ${level}`);
          }
        }
        const counts = [0, 0, 0, 0, 0, 0];
        let sumX = 0, sumY = 0, total = 0;
        for (let i = 0; i < data.length; i += 4) {
          const colour = classify(data[i]!, data[i + 1]!, data[i + 2]!);
          if (colour < 0) continue;
          counts[colour]!++;
          sumX += (i / 4) % size;
          sumY += Math.floor(i / 4 / size);
          total++;
        }
        return { face: ["px","nx","py","ny","pz","nz"][index], counts, centreX: total ? sumX / total : -1, centreY: total ? sumY / total : -1 };
      }));

      const first = await cube.updateAsync(items);
      const faces = await readFaces();
      const info = {
        dimension: first.texture.dimension, width: first.texture.width, format: first.texture.format, levels: first.texture.mipLevelCount,
        targets: cube.renderTargets.length, revision: cube.revision, changed: first.changedFaceCount,
        hasLighting: cube.environmentLighting?.environmentCubeMapTexture !== undefined
      };

      // Same scene again: nothing changes.
      await cube.updateAsync(items);
      const repeat = await readFaces();

      // Move the cube camera to within 1.5 units of the +X cube: it now fills far more of that face.
      cube.position = [2, 0, 0];
      const near = await cube.updateAsync(items);
      const nearFaces = await readFaces();
      // WebGL2 queues synchronous blits. WebGPU requires the asynchronous capture API.
      const second = createCubeCamera(renderer, { resolution: size, near: 0.1, far: 50 });
      let syncUpdate = "ok";
      try { second.update(items); } catch (error) { syncUpdate = error instanceof Error ? error.message : String(error); }
      second.dispose();
      const result = { info, faces, repeat, nearFaces, nearChanged: near.changedFaceCount, revision: cube.revision, active: renderer.device.kind, syncUpdate };
      cube.dispose();
      renderer.dispose();
      geometry.dispose();
      return result;
    }, { origin: server.origin, backend });

    mkdirSync("/tmp/parity-s06b-animation", { recursive: true });
    writeFileSync(`/tmp/parity-s06b-animation/cube-${backend}.json`, JSON.stringify(result, null, 1));

    expect(result.active).toBe(backend);
    if (backend === "webgl2") expect(result.syncUpdate).toBe("ok");
    else expect(result.syncUpdate).toMatch(/captureAsync/);
    expect(result.info).toEqual({ dimension: "cube", width: 32, format: "rgba16f", levels: 6, targets: 6, revision: 1, changed: -1, hasLighting: true });
    expect(result.faces.map((face: { face: string }) => face.face)).toEqual(["px", "nx", "py", "ny", "pz", "nz"]);
    result.faces.forEach((face: { counts: number[]; centreX: number; centreY: number }, index: number) => {
      // Each face sees the cube on its own axis and none of the others. A 1-unit cube whose front
      // face is 3.5 units from a 90 degree camera spans 1 / 7 of the 32 px face: about 4.6 px a side.
      expect(face.counts[index]).toBeGreaterThanOrEqual(16);
      expect(face.counts[index]).toBeLessThanOrEqual(36);
      face.counts.forEach((count, colour) => { if (colour !== index) expect(count).toBe(0); });
      // Centred on the face.
      expect(Math.abs(face.centreX - 15.5)).toBeLessThan(1);
      expect(Math.abs(face.centreY - 15.5)).toBeLessThan(1);
    });
    expect(result.repeat).toEqual(result.faces);

    // From [2, 0, 0] the +X cube's front face is 1.5 units away: it spans a third of the face.
    expect(result.revision).toBe(3);
    expect(result.nearChanged).toBe(-1);
    expect(result.nearFaces[0].counts[0]).toBeGreaterThan(result.faces[0].counts[0] * 3);
    // And the -X cube is now 6 units away, so it is smaller on the -X face.
    expect(result.nearFaces[1].counts[1]).toBeLessThan(result.faces[1].counts[1]);
    expect(result.nearFaces[1].counts[1]).toBeGreaterThan(0);
  });
});
}
