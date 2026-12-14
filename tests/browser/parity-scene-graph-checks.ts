/**
 * Rendered checks for the scene graph, shared by the WebGL2 and the WebGPU spec.
 *
 * A `Scene` with a camera and two meshes is drawn through `Renderer`:
 * 1. `camera.lookAt(point)` decides what is in view: looking at the mesh puts it in the middle of the frame, and
 *    looking away leaves the frame empty.
 * 2. `onBeforeRender` and `onAfterRender` run once per drawn node per frame, in that order, with the device's draw
 *    count increasing between them; a hidden node calls neither.
 * 3. `attach` keeps a mesh where it is on screen, and it then follows its new parent.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

export function defineSceneGraphTests(backend: "webgl2" | "webgpu"): void {
  test.describe(`scene graph, rendered (${backend})`, () => {
    test.setTimeout(120_000);
    let server: ExampleDevServer;

    test.beforeAll(async () => { server = await startExampleDevServer(); });
    test.afterAll(async () => { await server.close(); });

    test("lookAt, render hooks and attach behave on a drawn scene", async ({ page }, testInfo) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/__parity_scene_graph__.html", (route) => route.fulfill({
        status: 200, contentType: "text/html", body: "<!doctype html><html><body style=\"margin:0;background:#000\"></body></html>"
      }));
      await page.goto(`${server.origin}/__parity_scene_graph__.html`, { waitUntil: "domcontentloaded" });

      const result = await page.evaluate(async ({ renderingUrl, sceneUrl, flagsUrl, backend }) => {
        const { Geometry, Renderer, UnlitMaterial } = await import(renderingUrl);
        const { createCornerFramedCamera, frameCorners, Renderable, Scene } = await import(sceneUrl);
        const { resolveQrFlags } = await import(flagsUrl);
        const canvas = document.createElement("canvas");
        canvas.width = 128; canvas.height = 128;
        document.body.append(canvas);
        const renderer = await Renderer.create({ backend, canvas, width: 128, height: 128, clearColor: [0, 0, 0, 1], qrFlags: resolveQrFlags({}) });
        const device = renderer.device;
        const target = device.createRenderTarget({ width: 128, height: 128, format: "rgba8", label: "parity-scene-graph" });
        const flat = { depthTest: false, depthWrite: false, cullMode: "none" } as const;

        const scene = new Scene();
        const source = {
          scene,
          geometryLibrary: { "geometry:box": Geometry.box() },
          materialLibrary: {
            "material:red": new UnlitMaterial({ color: [1, 0, 0, 1], renderState: flat }),
            "material:green": new UnlitMaterial({ color: [0, 1, 0, 1], renderState: flat })
          }
        };
        let camera = scene.createPerspectiveCamera({ name: "camera", fovYRadians: Math.PI / 3, aspect: 1, near: 0.1, far: 100 });
        scene.root.addChild(camera);
        camera.transform.setPosition(0, 0, 6);

        const events: string[] = [];
        const drawCalls = (): number => Number(device.captureState().get("drawCalls") ?? 0);
        const mesh = (name: string, material: string, x: number) => {
          const node = scene.createMesh({ name });
          scene.root.addChild(node);
          node.setRenderable(new Renderable({ geometry: "geometry:box", material }));
          node.transform.setPosition(x, 0, 0);
          node.onBeforeRender = (_r: unknown, n: { name: string }) => { events.push(`before:${n.name}:${drawCalls()}`); };
          node.onAfterRender = (_r: unknown, n: { name: string }) => { events.push(`after:${n.name}:${drawCalls()}`); };
          return node;
        };
        // The red box sits 8 units to the right: outside the view while the camera looks straight ahead.
        const red = mesh("red", "material:red", 8);
        const green = mesh("green", "material:green", -8);
        green.visible = false;

        let frame = new Uint8Array(128 * 128 * 4);
        const draw = async () => {
          events.length = 0;
          await renderer.renderAsync({ source, camera, target });
          device.setRenderTarget(target);
          frame = backend === "webgpu" ? await device.readPixelsAsync(0, 0, 128, 128) : device.readPixels(0, 0, 128, 128);
          device.setRenderTarget(null);
          let redPixels = 0, greenPixels = 0, minX = 128, maxX = -1;
          for (let y = 0; y < 128; y += 1) for (let x = 0; x < 128; x += 1) {
            const at = (y * 128 + x) * 4;
            // Output is tone-mapped (pure green reads about (147, 228, 89)), so classify by the dominant channel.
            const isRed = frame[at]! > 150 && frame[at]! > frame[at + 1]! + 60;
            const isGreen = frame[at + 1]! > 150 && frame[at + 1]! > frame[at]! + 60;
            if (isRed) { redPixels += 1; minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
            if (isGreen) greenPixels += 1;
          }
          const center = Array.from(frame.subarray((64 * 128 + 64) * 4, (64 * 128 + 64) * 4 + 4));
          return { redPixels, greenPixels, redCenterX: redPixels ? (minX + maxX) / 2 : null, center, events: [...events] };
        };

        const ahead = await draw();                       // looking down -Z: the red box is off to the right, out of view
        camera.lookAt([8, 0, 0]);
        const atRed = await draw();                       // the red box is centred
        camera.lookAt([-8, 0, 0]);
        const atHiddenGreen = await draw();               // the green box is there but hidden
        green.visible = true;
        const atGreen = await draw();

        // attach: put the red box under a carrier without moving it, then move the carrier.
        camera.lookAt([8, 0, 0]);
        const carrier = scene.createGroup({ name: "carrier" });
        scene.root.addChild(carrier);
        carrier.transform.setPosition(3, 4, -2);
        carrier.attach(red);
        const attached = await draw();
        const worldAfterAttach = red.getWorldPosition();
        carrier.transform.setPosition(3, 6, -2);          // 2 units up: the box moves up on screen
        const carried = await draw();
        const direction = camera.getWorldDirection();

        const shot = document.createElement("canvas");
        shot.width = 128; shot.height = 128;
        const context = shot.getContext("2d")!;
        const image = context.createImageData(128, 128);
        for (let y = 0; y < 128; y += 1) image.data.set(frame.subarray((127 - y) * 512, (128 - y) * 512), y * 512);
        context.putImageData(image, 0, 0);
        const png = shot.toDataURL("image/png");

        camera = createCornerFramedCamera({ near: 0.1, far: 100 });
        camera.transform.setPosition(0.75, 1.5, 4);
        scene.root.attach(red);
        red.transform.setPosition(0.375, 1.25, 2);
        red.transform.setScale(0.2, 0.2, 0.2);
        green.transform.setPosition(0.55, 0.875, -1);
        green.transform.setScale(0.4, 0.4, 0.4);
        const corners = [[-1, 0, 0], [1, 0, 0], [-1, 2, 0]];
        frameCorners(camera, ...corners, { estimateViewFrustum: true });
        const foregroundVisible = await draw();
        frameCorners(camera, ...corners, { clipToRectangle: true });
        const foregroundClipped = await draw();
        const kind = device.kind;
        renderer.dispose();
        return { ahead, atRed, atHiddenGreen, atGreen, attached, carried, worldAfterAttach, direction, foregroundVisible, foregroundClipped, png, kind };
      }, {
        renderingUrl: `${server.origin}/packages/rendering/src/index.ts`,
        sceneUrl: `${server.origin}/packages/scene/src/index.ts`,
        flagsUrl: `${server.origin}/packages/engine/src/contracts/flags.ts`,
        backend
      });

      const shotDir = process.env.PARITY_SHOT_DIR ?? testInfo.outputDir;
      mkdirSync(shotDir, { recursive: true });
      writeFileSync(resolve(shotDir, `parity-scene-graph-${backend}.png`), Buffer.from(result.png.replace(/^data:image\/png;base64,/, ""), "base64"));
      const { png: _png, ...evidence } = result;
      console.log(`SCENE_GRAPH ${JSON.stringify(evidence)}`);

      expect(errors).toEqual([]);
      expect(result.kind).toBe(backend);
      expect(result.foregroundVisible.redPixels).toBeGreaterThan(100);
      expect(result.foregroundVisible.greenPixels).toBeGreaterThan(100);
      expect(result.foregroundClipped.redPixels).toBe(0);
      expect(result.foregroundClipped.greenPixels).toBe(result.foregroundVisible.greenPixels);

      // Looking straight ahead: nothing in view, so nothing is drawn and no hook runs.
      expect(result.ahead.redPixels).toBe(0);
      expect(result.ahead.events).toEqual([]);

      // Looking at the red box: it is centred, and its hooks ran once, before then after, around one draw.
      // A unit box 10 units away under a 60 degree view is about 11 px wide, so a face-on-ish box covers on the
      // order of 150 to 250 px of the 128 x 128 frame.
      expect(result.atRed.redPixels).toBeGreaterThan(120);
      expect(result.atRed.redPixels).toBeLessThan(300);
      expect(Math.abs(result.atRed.redCenterX! - 63.5)).toBeLessThanOrEqual(2);
      expect(result.atRed.center[0]).toBeGreaterThan(150);
      expect(result.atRed.events.map((event) => event.split(":").slice(0, 2).join(":"))).toEqual(["before:red", "after:red"]);
      const [beforeCount, afterCount] = result.atRed.events.map((event) => Number(event.split(":")[2]));
      expect(afterCount! - beforeCount!).toBe(1);

      // Looking at the hidden green box: nothing drawn, no hooks.
      expect(result.atHiddenGreen.greenPixels).toBe(0);
      expect(result.atHiddenGreen.redPixels).toBe(0);
      expect(result.atHiddenGreen.events).toEqual([]);
      // Made visible: drawn, hooks run for it only.
      expect(result.atGreen.greenPixels).toBeGreaterThan(120);
      expect(result.atGreen.redPixels).toBe(0);
      expect(result.atGreen.events.map((event) => event.split(":").slice(0, 2).join(":"))).toEqual(["before:green", "after:green"]);

      // attach kept the box where it was: same pixels as before, same world position.
      expect(result.attached.redPixels).toBe(result.atRed.redPixels);
      expect(result.attached.redCenterX).toBe(result.atRed.redCenterX);
      for (const [index, expected] of [8, 0, 0].entries()) expect(result.worldAfterAttach[index]).toBeCloseTo(expected, 5);
      // Moving the new parent 2 units up moves the box up: the centre of the frame is empty again, and the box is
      // still in view, horizontally where it was.
      expect(result.carried.center.slice(0, 3)).toEqual([0, 0, 0]);
      expect(result.carried.redPixels).toBeGreaterThan(120);
      expect(result.carried.redCenterX).toBe(result.atRed.redCenterX);
      // The camera's reported direction is the one it was pointed in.
      const length = Math.hypot(8, 0, -6);
      for (const [index, expected] of [8 / length, 0, -6 / length].entries()) expect(result.direction[index]).toBeCloseTo(expected, 5);
    });
  });
}
