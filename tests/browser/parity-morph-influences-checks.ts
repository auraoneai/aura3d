/**
 * Rendered check of morph target influences, shared by the WebGL2 and the WebGPU spec.
 *
 * A square of side 1 is drawn by an orthographic camera at 50 px per world unit. It has two morph
 * targets: "wide" moves its right edge 1 unit to the right, "tall" moves its top edge 1 unit up.
 * The drawn width and height are read back from the frame for several weights, for a 4-vertex
 * square (within the 4-target, 64-vertex limit of the uniform morph path) and for an 81-vertex
 * grid (above that limit). The check reads the picture only; it does not report which morph path
 * the renderer took. The weights come from a scene `Mesh`: set by name, and driven by an
 * animation clip through a mixer.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

interface Box { readonly width: number; readonly height: number; readonly pixels: number; readonly minX: number; readonly minY: number }

export function defineMorphInfluenceTests(backend: "webgl2" | "webgpu"): void {
  test.describe(`parity: morph target influences, rendered (${backend})`, () => {
    test.setTimeout(120_000);
    let server: ExampleDevServer;

    test.beforeAll(async () => { server = await startExampleDevServer(); });
    test.afterAll(async () => { await server.close(); });

    test("influences set on a mesh and driven by a clip change the drawn shape as computed", async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      await page.goto(server.origin, { waitUntil: "domcontentloaded" });

      const result = await page.evaluate(async ({ origin, backend }) => {
        const { AnimationClip, AnimationMixer, NumberKeyframeTrack } = await import(`${origin}/packages/animation/src/browser-index.ts`);
        const { Geometry, IndexBuffer, MorphUnlitMaterial, Renderer, VertexBuffer, VertexFormat, morphTargetsToRelative } =
          await import(`${origin}/packages/rendering/src/index.ts`);
        const { Mesh, OrthographicCamera } = await import(`${origin}/packages/scene/src/index.ts`);

        const size = 200;
        const canvas = document.createElement("canvas");
        canvas.width = size; canvas.height = size;
        document.body.append(canvas);
        const renderer = await Renderer.create({ backend, canvas, width: size, height: size, clearColor: [0, 0, 0, 1], preserveDrawingBuffer: true });
        const camera = new OrthographicCamera({ left: -2, right: 2, bottom: -2, top: 2, near: 0.1, far: 20 });
        camera.transform.setPosition(0, 0, 5);
        camera.updateCameraMatrices();

        /** A square from -0.5 to 0.5 with `cells` cells per side, and its two morph targets as complete shapes. */
        const square = (cells: number) => {
          const side = cells + 1;
          const positions: number[] = [], wide: number[] = [], tall: number[] = [];
          for (let row = 0; row < side; row++) {
            for (let column = 0; column < side; column++) {
              const u = column / cells, v = row / cells;
              positions.push(u - 0.5, v - 0.5, 0);
              wide.push(u - 0.5 + u, v - 0.5, 0);   // the right edge moves 1 unit right, the left edge stays
              tall.push(u - 0.5, v - 0.5 + v, 0);   // the top edge moves 1 unit up, the bottom edge stays
            }
          }
          const indices: number[] = [];
          for (let row = 0; row < cells; row++) {
            for (let column = 0; column < cells; column++) {
              const a = row * side + column, b = a + 1, c = a + side, d = c + 1;
              indices.push(a, b, d, a, d, c);
            }
          }
          const vertices = new VertexBuffer(VertexFormat.P3, side * side);
          for (let vertex = 0; vertex < side * side; vertex++) vertices.setAttribute(vertex, "position", positions.slice(vertex * 3, vertex * 3 + 3));
          const geometry = new Geometry(vertices, new IndexBuffer(indices, side * side));
          // The targets are authored as complete shapes and converted to the offsets the renderer takes.
          const relative = morphTargetsToRelative({ positions }, [{ name: "wide", positions: wide }, { name: "tall", positions: tall }]);
          const morphTargets = relative.map((target: { name: string; positions: Float32Array }) => ({
            name: target.name,
            positions: Array.from({ length: side * side }, (_, vertex) => [target.positions[vertex * 3], target.positions[vertex * 3 + 1], target.positions[vertex * 3 + 2]])
          }));
          return { geometry, morphTargets, vertexCount: side * side };
        };

        const read = document.createElement("canvas");
        read.width = size; read.height = size;
        const context = read.getContext("2d", { willReadFrequently: true })!;
        // The morph material has a shader on both back ends (the plain unlit one has none on WebGPU).
        const material = new MorphUnlitMaterial({ color: [1, 1, 1, 1] });

        const log: { label: string; attempt: number; drawCalls: number; pixels: number }[] = [];
        const measure = async (shape: ReturnType<typeof square>, weights: readonly number[], label = "") => {
          let box = { width: 0, height: 0, pixels: 0, minX: size, minY: size };
          // A back end may compile its pipeline for a new shader variant asynchronously and skip
          // the draw until it is ready, so a frame is repeated until the renderer reports a draw.
          for (let attempt = 0; attempt < 40; attempt++) {
            const diagnostics = renderer.render({ renderItems: [{ geometry: shape.geometry, material, morphTargets: shape.morphTargets, morphWeights: [...weights], label: "morph-square" }] }, camera);
            // Copy the frame out in the same task, before the canvas is presented.
            context.clearRect(0, 0, size, size);
            context.drawImage(canvas, 0, 0);
            const { data } = context.getImageData(0, 0, size, size);
            let minX = size, maxX = -1, minY = size, maxY = -1, pixels = 0;
            for (let y = 0; y < size; y++) {
              for (let x = 0; x < size; x++) {
                if (data[(y * size + x) * 4]! < 128) continue;
                pixels++;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
            box = { width: maxX - minX + 1, height: maxY - minY + 1, pixels, minX, minY };
            log.push({ label, attempt, drawCalls: diagnostics.drawCalls, pixels });
            await new Promise((done) => requestAnimationFrame(() => done(undefined)));
            if (diagnostics.drawCalls > 0 && pixels > 0) break;
          }
          return box;
        };

        const shapes = { quad: square(1), grid: square(8) };
        const out: Record<string, Record<string, unknown>> = {};
        let png = "";
        for (const [name, shape] of Object.entries(shapes)) {
          const mesh = new Mesh({ name: "face", renderable: { geometry: `${name}-geometry`, material: "white" } })
            .updateMorphTargets(shape.morphTargets.map((target: { name: string }) => target.name));
          const frames: Record<string, unknown> = { vertexCount: shape.vertexCount, dictionary: mesh.morphTargetDictionary };
          frames.rest = await measure(shape, mesh.morphTargetInfluences!, `${name} rest`);
          mesh.setMorphTargetInfluence("wide", 1);
          frames.wide = await measure(shape, mesh.morphTargetInfluences!, `${name} wide`);
          mesh.setMorphTargetInfluence("wide", 0.5).setMorphTargetInfluence("tall", 0.5);
          frames.half = await measure(shape, mesh.morphTargetInfluences!, `${name} half`);
          if (name === "grid") png = canvas.toDataURL("image/png");
          mesh.setMorphTargetInfluence("wide", 0).setMorphTargetInfluence("tall", 0);

          // A clip raises "tall" from 0 to 1 over 2 seconds; the mixer writes the mesh's influences.
          const mixer = new AnimationMixer(undefined, { root: mesh });
          const grow = mixer.clipAction(new AnimationClip({ name: "grow", tracks: [NumberKeyframeTrack("face.morphTargetInfluences[tall]", [0, 2], [0, 1])] }));
          // Play once and hold the last frame, so the end of the clip is "tall" at 1 and not the start of a second loop.
          grow.setLoop("once").clampWhenFinished = true;
          grow.play();
          mixer.update(0.5);
          frames.clipQuarter = { influences: [...mesh.morphTargetInfluences!], box: await measure(shape, mesh.morphTargetInfluences!, `${name} clip quarter`) };
          mixer.update(1.5);
          frames.clipEnd = { influences: [...mesh.morphTargetInfluences!], box: await measure(shape, mesh.morphTargetInfluences!, `${name} clip end`) };
          out[name] = frames;
        }
        const active = renderer.device.kind;
        renderer.dispose();
        return { out, png, active, log };
      }, { origin: server.origin, backend });

      mkdirSync("/tmp/parity-s06b-animation", { recursive: true });
      writeFileSync(`/tmp/parity-s06b-animation/morph-${backend}.png`, Buffer.from(result.png.split(",")[1]!, "base64"));
      writeFileSync(`/tmp/parity-s06b-animation/morph-${backend}.json`, JSON.stringify({ active: result.active, out: result.out, log: result.log }, null, 1));
      writeFileSync(`/tmp/parity-s06b-animation/morph-${backend}-errors.json`, JSON.stringify(errors, null, 1));
      expect(errors).toEqual([]);
      expect(result.active).toBe(backend);

      // 50 px per world unit. Rest: a 1 x 1 square, 50 x 50 px, centred (left edge at 75, top edge at 75).
      // "wide" at 1: the right edge moves 1 unit, so 100 x 50. Both at 0.5: 75 x 75.
      // The clip at 0.5 s of 2 s: "tall" is 0.25, so 50 x 62.5; at the end "tall" is 1: 50 x 100.
      const close = (box: Box, width: number, height: number, label: string): void => {
        expect(Math.abs(box.width - width), `${label} width ${box.width}`).toBeLessThanOrEqual(1);
        expect(Math.abs(box.height - height), `${label} height ${box.height}`).toBeLessThanOrEqual(1);
        // A filled rectangle: the pixel count is the area.
        expect(Math.abs(box.pixels - width * height), `${label} pixels ${box.pixels}`).toBeLessThanOrEqual(width + height + 2);
      };
      for (const name of ["quad", "grid"] as const) {
        const frames = result.out[name] as {
          vertexCount: number; dictionary: Record<string, number>; rest: Box; wide: Box; half: Box;
          clipQuarter: { influences: number[]; box: Box }; clipEnd: { influences: number[]; box: Box };
        };
        expect(frames.vertexCount).toBe(name === "quad" ? 4 : 81);
        expect(frames.dictionary).toEqual({ wide: 0, tall: 1 });
        close(frames.rest, 50, 50, `${name} rest`);
        expect(Math.abs(frames.rest.minX - 75)).toBeLessThanOrEqual(1);
        close(frames.wide, 100, 50, `${name} wide`);
        // The left edge did not move: only the right edge went out.
        expect(Math.abs(frames.wide.minX - 75)).toBeLessThanOrEqual(1);
        close(frames.half, 75, 75, `${name} half`);
        expect(frames.clipQuarter.influences).toEqual([0, 0.25]);
        close(frames.clipQuarter.box, 50, 62.5, `${name} clip quarter`);
        expect(frames.clipEnd.influences).toEqual([0, 1]);
        close(frames.clipEnd.box, 50, 100, `${name} clip end`);
        // The picture changed: the morphed shapes cover more pixels than the rest shape.
        expect(frames.wide.pixels).toBeGreaterThan(frames.rest.pixels * 1.9);
        expect(frames.clipEnd.box.pixels).toBeGreaterThan(frames.rest.pixels * 1.9);
      }
    });

    test("morph weights set on a runtime node of an app change a custom geometry as computed", async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error" || message.type() === "warning") errors.push(message.text()); });
      await page.route("**/__parity_morph__.html", (route) => route.fulfill({
        status: 200, contentType: "text/html", body: "<!doctype html><html><body style=\"margin:0;background:#000\"></body></html>"
      }));
      await page.goto(`${server.origin}/__parity_morph__.html`, { waitUntil: "domcontentloaded" });

      const result = await page.evaluate(async ({ origin, backend }) => {
        const { camera, createAuraApp, geometry, material, scene } = await import(`${origin}/packages/engine/src/public/index.ts`);
        const size = 200;
        const canvas = document.createElement("canvas");
        canvas.width = size; canvas.height = size;
        canvas.style.width = `${size}px`; canvas.style.height = `${size}px`;
        document.body.append(canvas);
        // A 9 x 9 grid of vertices (81, above the 64-vertex limit of the uniform morph path) from
        // -0.5 to 0.5, with two morph targets given as offsets: "wide" moves the right edge 1 unit
        // right, "tall" moves the top edge 1 unit up.
        const cells = 8, side = cells + 1;
        const positions: number[] = [], normals: number[] = [], wide: number[] = [], tall: number[] = [], indices: number[] = [];
        for (let row = 0; row < side; row++) {
          for (let column = 0; column < side; column++) {
            const u = column / cells, v = row / cells;
            positions.push(u - 0.5, v - 0.5, 0);
            normals.push(0, 0, 1);
            wide.push(u, 0, 0);
            tall.push(0, v, 0);
          }
        }
        for (let row = 0; row < cells; row++) {
          for (let column = 0; column < cells; column++) {
            const a = row * side + column, b = a + 1, c = a + side, d = c + 1;
            indices.push(a, b, d, a, d, c);
          }
        }
        const spec = geometry.define({ positions, normals, indices, morphTargets: [{ name: "wide", positions: wide }, { name: "tall", positions: tall }] });
        const app = createAuraApp(canvas, {
          pixelRatio: 1, resize: false, autoStart: false, preserveDrawingBuffer: true,
          renderer: { backend },
          scene: scene()
            .background("#000000")
            // 200 px tall, 2 units above and below the target: 50 px per world unit.
            .camera(camera.orthographic({ position: [0, 0, 8], target: [0, 0, 0], orthographicSize: 2, near: 0.1, far: 50 }))
            .add(geometry.custom(spec, { name: "face", material: material.basic({ color: "#ffffff" }) }).runtime({ id: "face" }))
        });
        try {
          await app.ready();
          const started = performance.now();
          while ((app.diagnostics().drawCalls ?? 0) === 0 && performance.now() - started < 30_000) {
            app.step(1 / 60); await new Promise((done) => setTimeout(done, 50));
          }
          const face = app.nodes.require("face");
          const measure = async (weights: Record<string, number>) => {
            face.setMorphTargets(weights);
            for (let i = 0; i < 4; i += 1) app.step(1 / 60);
            const bitmap = await app.capture({ type: "image-bitmap" }) as ImageBitmap;
            const read = document.createElement("canvas"); read.width = bitmap.width; read.height = bitmap.height;
            const context = read.getContext("2d")!;
            context.drawImage(bitmap, 0, 0); bitmap.close();
            const { data, width, height } = context.getImageData(0, 0, read.width, read.height);
            let minX = width, maxX = -1, minY = height, maxY = -1, pixels = 0;
            for (let y = 0; y < height; y++) {
              for (let x = 0; x < width; x++) {
                if (data[(y * width + x) * 4]! < 128) continue;
                pixels++;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
            return { box: { width: maxX - minX + 1, height: maxY - minY + 1, pixels, minX, minY }, png: read.toDataURL("image/png"), weights: face.morphTargets() };
          };
          const rest = await measure({ wide: 0, tall: 0 });
          const wideFrame = await measure({ wide: 1, tall: 0 });
          const half = await measure({ wide: 0.5, tall: 0.5 });
          const back = await measure({ wide: 0, tall: 0 });
          return {
            backend: app.diagnostics().backend ?? null, dictionary: face.morphTargetDictionary?.() ?? null,
            rest: rest.box, wide: wideFrame.box, half: half.box, back: back.box, halfWeights: half.weights, png: half.png
          };
        } finally {
          app.dispose();
        }
      }, { origin: server.origin, backend });

      mkdirSync("/tmp/parity-s06b-animation", { recursive: true });
      writeFileSync(`/tmp/parity-s06b-animation/morph-app-${backend}.png`, Buffer.from(result.png.split(",")[1]!, "base64"));
      writeFileSync(`/tmp/parity-s06b-animation/morph-app-${backend}.json`, JSON.stringify({ ...result, png: undefined, errors }, null, 1));
      expect(errors).toEqual([]);
      expect(result.backend).toBe(backend);
      expect(result.halfWeights).toEqual({ wide: 0.5, tall: 0.5 });
      const close = (box: Box, width: number, height: number, label: string): void => {
        expect(Math.abs(box.width - width), `${label} width ${box.width}`).toBeLessThanOrEqual(1);
        expect(Math.abs(box.height - height), `${label} height ${box.height}`).toBeLessThanOrEqual(1);
        expect(Math.abs(box.pixels - width * height), `${label} pixels ${box.pixels}`).toBeLessThanOrEqual(width + height + 2);
      };
      // 50 px per world unit: 50 x 50 at rest, 100 x 50 with "wide" at 1, 75 x 75 with both at 0.5.
      close(result.rest as Box, 50, 50, "rest");
      close(result.wide as Box, 100, 50, "wide");
      expect(Math.abs((result.wide as Box).minX - 75)).toBeLessThanOrEqual(1);
      close(result.half as Box, 75, 75, "half");
      // Weights back at 0: the rest shape again.
      close(result.back as Box, 50, 50, "back at rest");
    });
  });
}
