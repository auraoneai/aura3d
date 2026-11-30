/**
 * Rendered check for raycasting lines, points, sprites and instances, shared by the WebGL2 and the WebGPU spec.
 *
 * One scene holds a fat line, a large point, a sprite and a row of three instanced boxes, each in its own colour.
 * For each object the test casts a ray through a pixel with `raycast({ camera, ndc })`, then reads that same
 * pixel from the rendered frame: the object the ray reports is the object drawn there. Pixels between objects
 * report no hit and show the background.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

export function defineRaycastGraphTests(backend: "webgl2" | "webgpu"): void {
  test.describe(`raycast against lines, points, sprites and instances, rendered (${backend})`, () => {
    test.setTimeout(120_000);
    let server: ExampleDevServer;

    test.beforeAll(async () => { server = await startExampleDevServer(); });
    test.afterAll(async () => { await server.close(); });

    test("the object a ray reports at a pixel is the object drawn at that pixel", async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/__parity_raycast_graph__.html", (route) => route.fulfill({
        status: 200, contentType: "text/html", body: "<!doctype html><html><body style=\"margin:0;background:#000\"></body></html>"
      }));
      await page.goto(`${server.origin}/__parity_raycast_graph__.html`, { waitUntil: "domcontentloaded" });

      const result = await page.evaluate(async ({ origin, backend }) => {
        const { camera, createAuraApp, environments, instances, lights, lines, material, points, raycast, scene, sprites } = await import(`${origin}/packages/engine/src/public/index.ts`);
        const SIZE = 256;
        const canvas = document.createElement("canvas");
        canvas.width = SIZE; canvas.height = SIZE;
        canvas.style.width = `${SIZE}px`; canvas.style.height = `${SIZE}px`;
        document.body.append(canvas);

        // One pose, used for the picture and for the rays.
        const view = { position: [0, 0, 10], target: [0, 0, 0], fov: 50, aspect: 1, near: 0.1, far: 100 } as const;
        // World x and y of the things in the scene, all on the z = 0 plane.
        const nodes = {
          line: lines.fat({ name: "line", points: [[-3, 3, 0], [3, 3, 0]], width: 6, material: { color: "#ff0000" } }),
          point: points({ name: "point", positions: [[0, 1.2, 0]], size: 24, sizeAttenuation: false, material: { color: "#00ff00" } }),
          sprite: sprites.sprite({ name: "sprite", scale: 1.2, color: "#0000ff" }).position(0, -0.8, 0),
          // A lit yellow material: an authored-node query checks triangles for the built-in lit programs.
          boxes: instances.box({
            name: "boxes", size: [1, 1, 1], material: material.pbr({ color: "#ffff00", roughness: 1 }),
            transforms: [{ position: [-2.5, -3, 0] }, { position: [0, -3, 0] }, { position: [2.5, -3, 0] }]
          })
        };
        const app = createAuraApp(canvas, {
          pixelRatio: 1, resize: false, autoStart: false, preserveDrawingBuffer: true,
          renderer: { backend },
          // No image-based environment (it would draw a floor); one light from the camera side for the boxes.
          scene: scene().background("#000000").camera(camera.perspective(view))
            .add(environments.none())
            .add(lights.directional({ color: "#ffffff", intensity: 3, position: [0, 2, 10], target: [0, 0, 0] }))
            .add(nodes.line).add(nodes.point).add(nodes.sprite).add(nodes.boxes)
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
          const frame = ctx.getImageData(0, 0, read.width, read.height);

          const authored = [nodes.line.toJSON(), nodes.point.toJSON(), nodes.sprite.toJSON(), nodes.boxes.toJSON()];
          // Half-height of the view on the z = 0 plane, 10 units from the camera.
          const halfView = Math.tan((view.fov * Math.PI) / 360) * 10;
          const probe = (worldX: number, worldY: number) => {
            const ndc: [number, number] = [worldX / halfView, worldY / halfView];
            const px = Math.round((ndc[0] * 0.5 + 0.5) * SIZE - 0.5);
            const py = Math.round((0.5 - ndc[1] * 0.5) * SIZE - 0.5);
            const at = (py * frame.width + px) * 4;
            const hit = raycast({ camera: view, ndc }, {
              nodes: authored, mode: "mesh", firstHitOnly: true,
              // A 6 px line and a 24 px point, in world units at this depth (one pixel is 2 * halfView / SIZE).
              lineThreshold: 3 * (2 * halfView / SIZE),
              pointsThreshold: 12 * (2 * halfView / SIZE),
              spriteCamera: view
            })[0];
            return {
              pixel: [frame.data[at], frame.data[at + 1], frame.data[at + 2]],
              node: hit?.nodeName ?? null,
              index: hit?.index ?? null,
              instanceId: hit?.instanceId ?? null,
              uv: hit?.uv ?? null
            };
          };
          const probes = {
            line: probe(1, 3),
            point: probe(0, 1.2),
            sprite: probe(0, -0.8),
            spriteCorner: probe(0.4, -0.5),
            boxLeft: probe(-2.5, -3),
            boxMiddle: probe(0, -3),
            boxRight: probe(2.5, -3),
            // Between objects: nothing is hit and nothing is drawn.
            gapAboveLine: probe(0, 4.2),
            gapBetweenBoxes: probe(1.25, -3),
            gapBesideSprite: probe(2, -0.8),
            gapBesidePoint: probe(1.5, 1.2)
          };
          return { probes, size: [frame.width, frame.height], backend: app.diagnostics().backend ?? null, png: read.toDataURL("image/png") };
        } finally {
          app.dispose();
        }
      }, { origin: server.origin, backend });

      const shotDir = process.env.PARITY_SHOT_DIR ?? testInfo.outputDir;
      mkdirSync(shotDir, { recursive: true });
      writeFileSync(resolve(shotDir, `parity-raycast-graph-${backend}.png`), Buffer.from(result.png.replace(/^data:image\/png;base64,/, ""), "base64"));
      console.log(`RAYCAST_GRAPH ${JSON.stringify({ probes: result.probes, size: result.size, backend: result.backend })}`);

      // Colours are judged by their dominant channel: output is tone-mapped and edges are antialiased.
      const [R, G, B] = [0, 1, 2];
      const dominant = (pixel: number[], channel: number): boolean =>
        pixel[channel]! > 120 && [0, 1, 2].filter((other) => other !== channel).every((other) => pixel[channel]! > pixel[other]! + 50);
      const yellow = (pixel: number[]): boolean => pixel[R]! > 120 && pixel[G]! > 120 && pixel[B]! < pixel[R]! - 50;
      const black = (pixel: number[]): boolean => pixel[R]! < 30 && pixel[G]! < 30 && pixel[B]! < 30;
      const { probes } = result;

      expect(errors).toEqual([]);
      expect(result.backend).toBe(backend);
      expect(result.size).toEqual([256, 256]);

      expect(probes.line.node).toBe("line");
      expect(probes.line.index).toBe(0);
      expect(dominant(probes.line.pixel, R), `line pixel ${probes.line.pixel}`).toBe(true);

      expect(probes.point.node).toBe("point");
      expect(probes.point.index).toBe(0);
      expect(dominant(probes.point.pixel, G), `point pixel ${probes.point.pixel}`).toBe(true);

      expect(probes.sprite.node).toBe("sprite");
      expect(dominant(probes.sprite.pixel, B), `sprite pixel ${probes.sprite.pixel}`).toBe(true);
      // Sprite centre is the middle of the quad; a point 0.4 right and 0.3 up of it on a 1.2-unit quad.
      expect(probes.sprite.uv![0]).toBeCloseTo(0.5, 2);
      expect(probes.sprite.uv![1]).toBeCloseTo(0.5, 2);
      expect(probes.spriteCorner.node).toBe("sprite");
      expect(probes.spriteCorner.uv![0]).toBeCloseTo(0.5 + 0.4 / 1.2, 2);
      expect(probes.spriteCorner.uv![1]).toBeCloseTo(0.5 + 0.3 / 1.2, 2);
      expect(dominant(probes.spriteCorner.pixel, B), `sprite corner pixel ${probes.spriteCorner.pixel}`).toBe(true);

      expect([probes.boxLeft.node, probes.boxMiddle.node, probes.boxRight.node]).toEqual(["boxes", "boxes", "boxes"]);
      expect([probes.boxLeft.instanceId, probes.boxMiddle.instanceId, probes.boxRight.instanceId]).toEqual([0, 1, 2]);
      for (const box of [probes.boxLeft, probes.boxMiddle, probes.boxRight]) expect(yellow(box.pixel), `box pixel ${box.pixel}`).toBe(true);

      for (const [name, gap] of Object.entries({ gapAboveLine: probes.gapAboveLine, gapBetweenBoxes: probes.gapBetweenBoxes, gapBesideSprite: probes.gapBesideSprite, gapBesidePoint: probes.gapBesidePoint })) {
        expect(gap.node, `${name} hit`).toBeNull();
        expect(black(gap.pixel), `${name} pixel ${gap.pixel}`).toBe(true);
      }
    });
  });
}
