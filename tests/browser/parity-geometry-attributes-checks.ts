/**
 * Rendered checks for the named-attribute API on `Geometry`, shared by the WebGL2 and the WebGPU spec.
 *
 * 1. A dynamic update: a triangle is drawn, one vertex is moved through `geometry.getAttribute("position")`, and the
 *    next frame shows the new shape while the device has uploaded exactly that vertex's 12 bytes.
 * 2. A per-vertex colour attribute stored as normalized bytes, added after the first frame, is drawn by a
 *    vertex-colour material; rewriting one colour uploads 4 bytes.
 * 3. A per-instance attribute stream is uploaded next to the vertex stream, and writing one instance uploads 12 bytes.
 * 4. Two geometries merged into one draw both appear, and a draw range then limits the draw to the first.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

export function defineGeometryAttributeTests(backend: "webgl2" | "webgpu"): void {
  test.describe(`geometry named attributes, rendered (${backend})`, () => {
    test.setTimeout(120_000);
    let server: ExampleDevServer;

    test.beforeAll(async () => { server = await startExampleDevServer(); });
    test.afterAll(async () => { await server.close(); });

    test("a dynamic attribute update changes the picture and uploads only the dirty range", async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/__parity_geometry_attributes__.html", (route) => route.fulfill({
        status: 200, contentType: "text/html", body: "<!doctype html><html><body style=\"margin:0;background:#000\"></body></html>"
      }));
      await page.goto(`${server.origin}/__parity_geometry_attributes__.html`, { waitUntil: "domcontentloaded" });

      const result = await page.evaluate(async ({ moduleUrl, flagsUrl, backend }) => {
        const { Geometry, Renderer, UnlitMaterial } = await import(moduleUrl);
        // The flags an app resolves by default; they select the generated programs, which is where the WebGPU
        // back end gets its WGSL for the built-in unlit material.
        const { resolveQrFlags } = await import(flagsUrl);
        const canvas = document.createElement("canvas");
        canvas.width = 128; canvas.height = 128;
        canvas.style.width = "128px"; canvas.style.height = "128px";
        document.body.append(canvas);
        const renderer = await Renderer.create({ backend, canvas, width: 128, height: 128, clearColor: [0, 0, 0, 1], preserveDrawingBuffer: true, qrFlags: resolveQrFlags({}) });
        const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        const flat = { depthTest: false, depthWrite: false, cullMode: "none" } as const;
        const red = new UnlitMaterial({ color: [1, 0, 0, 1], renderState: flat });
        const vertexColoured = new UnlitMaterial({ color: [1, 1, 1, 1], vertexColors: true, renderState: flat });

        // Clip-space triangle: base along y = -0.5, apex at (0, 0).
        const geometry = Geometry.triangle();
        geometry.getAttribute("position").set([-0.5, -0.5, 0, 0.5, -0.5, 0, 0, 0, 0]);
        // Second geometry: carries a per-instance stream next to its vertex stream.
        const instanced = Geometry.triangle();
        instanced.getAttribute("position").set([-0.9, 0.6, 0, -0.6, 0.6, 0, -0.75, 0.9, 0]);
        instanced.setAttribute("instanceOffset", { data: new Float32Array(300), itemSize: 3, instanced: true });
        // Third geometry: two small triangles merged into one indexed geometry (bottom right).
        const left = Geometry.triangle();
        left.getAttribute("position").set([0.55, -0.9, 0, 0.75, -0.9, 0, 0.65, -0.7, 0]);
        const right = Geometry.triangle();
        right.getAttribute("position").set([0.75, -0.9, 0, 0.95, -0.9, 0, 0.85, -0.7, 0]);
        const pair = Geometry.merge([left, right]);
        left.dispose();
        right.dispose();

        // Vertex-buffer writes only: the renderer also rewrites its frame uniform block every frame.
        const uploads = (): { updates: number; bytes: number } => {
          const stats = renderer.device.getBufferUploadStats();
          return { updates: stats.vertexUpdates, bytes: stats.vertexBytes };
        };
        // Render into an rgba8 target and read it back: the canvas itself cannot be read the same way on both back
        // ends. Readback rows run upward: clip y = +0.4 is row 90, clip y = -0.3 is row 45 of 128.
        const device = renderer.device;
        const target = device.createRenderTarget({ width: 128, height: 128, format: "rgba8", label: "parity-geometry-attributes" });
        let frame = new Uint8Array(128 * 128 * 4);
        const sample = async () => {
          device.setRenderTarget(target);
          frame = backend === "webgpu" ? await device.readPixelsAsync(0, 0, 128, 128) : device.readPixels(0, 0, 128, 128);
          device.setRenderTarget(null);
          const pixel = (x: number, y: number): number[] => Array.from(frame.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
          // pairA / pairB: inside the first and the second merged triangle (clip (0.65, -0.83) and (0.85, -0.83)).
          return { low: pixel(64, 45), high: pixel(64, 90), corner: pixel(4, 4), pairA: pixel(105, 11), pairB: pixel(118, 11) };
        };
        // renderAsync waits for the back end's pipelines (WebGPU compiles them asynchronously), so the first frame
        // already holds the triangle on both back ends.
        const draw = (material: unknown) => renderer.renderAsync({
          renderItems: [
            { geometry, material, modelMatrix: identity, modelViewProjectionMatrix: identity, label: "dynamic" },
            { geometry: instanced, material: red, modelMatrix: identity, modelViewProjectionMatrix: identity, label: "instanced-stream" },
            { geometry: pair, material: red, modelMatrix: identity, modelViewProjectionMatrix: identity, label: "merged-pair" }
          ],
          renderTarget: target,
          cameraPolicy: "identity"
        });

        await draw(red);
        const first = { pixels: await sample(), uploads: uploads() };
        await draw(red);
        const idle = { uploads: uploads() };

        // Move the apex from y = 0 to y = 0.8: the point at clip y = 0.4 is inside the triangle now.
        geometry.getAttribute("position").setXYZ(2, 0, 0.8, 0);
        await draw(red);
        const moved = { pixels: await sample(), uploads: uploads() };

        // One instance record of the second geometry.
        instanced.getAttribute("instanceOffset").setXYZ(57, 1, 2, 3);
        await draw(red);
        const instanceWrite = { uploads: uploads() };

        // A new attribute lays the vertex buffer out again: a new allocation, no partial update. The colours are
        // stored as bytes and read by the shader as 0..1.
        geometry.setAttribute("color", { data: new Uint8Array([0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255]), itemSize: 4, normalized: true });
        await draw(vertexColoured);
        const coloured = { pixels: await sample(), uploads: uploads(), names: [...geometry.attributeNames] };

        // Rewrite one vertex colour: 4 bytes.
        geometry.getAttribute("color").setXYZW(2, 0, 0, 1, 1);
        await draw(vertexColoured);
        const recoloured = { pixels: await sample(), uploads: uploads(), colorType: geometry.getAttribute("color").type };

        // Limit the merged geometry to its first three indices: the second triangle is no longer drawn.
        pair.setDrawRange(0, 3);
        await draw(vertexColoured);
        const ranged = { pixels: await sample(), uploads: uploads(), indices: Array.from(pair.getIndex()) };

        // The last frame as a PNG (flipped to image order) for the saved screenshot.
        const shot = document.createElement("canvas");
        shot.width = 128; shot.height = 128;
        const context = shot.getContext("2d")!;
        const image = context.createImageData(128, 128);
        for (let y = 0; y < 128; y += 1) image.data.set(frame.subarray((127 - y) * 512, (128 - y) * 512), y * 512);
        context.putImageData(image, 0, 0);
        const png = shot.toDataURL("image/png");
        const kind = renderer.device.kind;
        renderer.dispose();
        geometry.dispose();
        instanced.dispose();
        pair.dispose();
        return { first, idle, moved, instanceWrite, coloured, recoloured, ranged, png, kind };
      }, { moduleUrl: `${server.origin}/packages/rendering/src/index.ts`, flagsUrl: `${server.origin}/packages/engine/src/contracts/flags.ts`, backend });

      const shotDir = process.env.PARITY_SHOT_DIR ?? testInfo.outputDir;
      mkdirSync(shotDir, { recursive: true });
      writeFileSync(resolve(shotDir, `parity-geometry-attributes-${backend}.png`), Buffer.from(result.png.replace(/^data:image\/png;base64,/, ""), "base64"));
      const { png: _png, ...evidence } = result;
      console.log(`GEOMETRY_ATTRIBUTES ${JSON.stringify(evidence)}`);

      // Output is tone-mapped, so colours are judged by their dominant channel, not by exact values.
      const isRed = (p: number[]): boolean => p[0]! > 200 && p[1]! < 60 && p[2]! < 60;
      const isBlack = (p: number[]): boolean => p[0]! < 30 && p[1]! < 30 && p[2]! < 30;
      const isGreen = (p: number[]): boolean => p[1]! > 180 && p[1]! > p[0]! + 40 && p[1]! > p[2]! + 40;
      const isBlue = (p: number[]): boolean => p[2]! > 180 && p[2]! > p[0]! + 40 && p[2]! > p[1]! + 20;

      expect(errors).toEqual([]);
      expect(result.kind).toBe(backend);

      // First frame: the low sample is inside the triangle, the high one is above the apex.
      expect(isRed(result.first.pixels.low), `low ${result.first.pixels.low}`).toBe(true);
      expect(isBlack(result.first.pixels.high), `high ${result.first.pixels.high}`).toBe(true);
      expect(isBlack(result.first.pixels.corner)).toBe(true);
      expect(result.first.uploads).toEqual({ updates: 0, bytes: 0 });
      // A frame with no write uploads nothing.
      expect(result.idle.uploads).toEqual({ updates: 0, bytes: 0 });

      // After moving one vertex the high sample is covered, and exactly one vec3 of float32 was uploaded.
      expect(isRed(result.moved.pixels.high), `high after move ${result.moved.pixels.high}`).toBe(true);
      expect(isRed(result.moved.pixels.low)).toBe(true);
      expect(result.moved.uploads).toEqual({ updates: 1, bytes: 12 });

      // One instance record: 12 more bytes, in the instance stream.
      expect(result.instanceWrite.uploads).toEqual({ updates: 2, bytes: 24 });

      // The colour attribute exists and is what the vertex-colour material draws. Adding it allocated a new buffer.
      expect(result.coloured.names).toEqual(["position", "color"]);
      expect(isGreen(result.coloured.pixels.low), `low coloured ${result.coloured.pixels.low}`).toBe(true);
      expect(result.coloured.uploads).toEqual({ updates: 2, bytes: 24 });

      // One vertex colour rewritten: 4 bytes (a normalized uint8 vec4), and the apex end of the triangle turns blue
      // while the base stays green.
      expect(result.recoloured.colorType).toBe("uint8");
      expect(result.recoloured.uploads).toEqual({ updates: 3, bytes: 28 });
      expect(isGreen(result.coloured.pixels.high), `high coloured ${result.coloured.pixels.high}`).toBe(true);
      expect(isBlue(result.recoloured.pixels.high), `high recoloured ${result.recoloured.pixels.high}`).toBe(true);
      expect(isGreen(result.recoloured.pixels.low), `low recoloured ${result.recoloured.pixels.low}`).toBe(true);

      // The merged geometry draws both source triangles, until the draw range keeps only the first. A draw range
      // is metadata: it uploads nothing.
      expect(result.ranged.indices).toEqual([0, 1, 2, 3, 4, 5]);
      expect(isRed(result.first.pixels.pairA), `pairA ${result.first.pixels.pairA}`).toBe(true);
      expect(isRed(result.first.pixels.pairB), `pairB ${result.first.pixels.pairB}`).toBe(true);
      expect(isRed(result.ranged.pixels.pairA), `pairA ranged ${result.ranged.pixels.pairA}`).toBe(true);
      expect(isBlack(result.ranged.pixels.pairB), `pairB ranged ${result.ranged.pixels.pairB}`).toBe(true);
      expect(result.ranged.uploads).toEqual({ updates: 3, bytes: 28 });
    });
  });
}
