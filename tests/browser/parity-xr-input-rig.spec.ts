import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, XR step: the default models of `xr.inputRig` (generic controller, pointer ray, sphere
 * hand) draw where the poses put them.
 *
 * There is no XR session, headset or WebXR device here. The rig is mounted in a normal `createAuraApp` and fed
 * frame samples directly through `rig.update(sample)`, the same call the XR runtime makes each frame; the scene
 * is drawn to an ordinary canvas with a fixed camera. This checks that the nodes the rig creates are drawn by
 * the renderer at the sampled poses and are hidden when a source is untracked. It is not evidence of rendering
 * inside an XR session.
 * Renderer: software WebGL2 (SwiftShader). This is not evidence for a real GPU, for WebGPU or for a headset.
 *
 * It runs twice. With an otherwise empty scene, every `app.nodes.add` replaces the app's scene and the registry
 * hands out new node handles; the first version of the rig kept its handles and drew nothing in that case while
 * every unit test passed. With a scene that already has a drawable node, `add` compiles the new nodes in place.
 */
const OUTPUT_DIR = "/tmp/parity-s13-math-audio-xr";
const HARNESS = "/tests/browser/rendering-webgpu-harness.html";
const SIZE = 192;

interface Region { readonly lit: number; readonly red: number; readonly green: number; readonly blue: number }
interface Capture { readonly left: Region; readonly right: Region; readonly centre: Region; readonly total: number; readonly png: string }
interface Result {
  readonly empty: Capture; readonly tracked: Capture; readonly withPointer: Capture; readonly lost: Capture;
  readonly visibleIds: string[]; readonly remaining: number; readonly errors: string[];
  readonly sceneReplacements: number; readonly runtimeBackend: string;
}
const CASES = [
  { name: "empty", title: "in an otherwise empty scene", authoredMarker: false },
  { name: "content", title: "in a scene that already has a drawable node", authoredMarker: true }
] as const;

test.describe("xr input rig default models", () => {
  test.setTimeout(180_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const scenario of CASES) test(`controller, pointer and hand models are drawn at the sampled poses ${scenario.title}`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async ({ engineUrl, size, authoredMarker }) => {
      const { camera, createAuraApp, lights, primitives, scene, xr } = await import(engineUrl);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      document.body.append(canvas);
      const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
      if (!gl) throw new Error("WebGL2 context was not created");

      let authored = scene().background("#000000")
        .add(lights.ambient({ intensity: 2 }))
        .camera(camera.perspective({ position: [0, 0, 1.2], target: [0, 0, 0], fov: 50 }));
      // A small box behind the camera: drawable content for the scene, never in the picture.
      if (authoredMarker) authored = authored.add(primitives.box({ name: "behind the camera", scale: 0.05 }).position(0, 0, 5));
      const app = createAuraApp(canvas, { scene: authored, autoStart: false, resize: false, pixelRatio: 1, quality: "production" });
      await app.ready();
      // Count scene replacements: `app.nodes.add` calls `app.setScene` when the app has no compiled scene.
      let sceneReplacements = 0;
      const setScene = app.setScene.bind(app);
      app.setScene = (next: unknown) => { sceneReplacements += 1; return setScene(next); };

      // Distinct colours so each model can be told apart in the pixels: red controller, green hand, blue pointer.
      const rig = xr.inputRig({
        nodes: app.nodes,
        controllerModels: { color: "#ff2020" },
        handModels: { color: "#20ff20", fallbackJointRadius: 0.012 },
        pointers: { color: "#2040ff", length: 0.5 }
      });

      const pose = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
      // A pose turned 90 degrees about +Y: local -Z points along world -X, so the pointer lies across the view.
      const sideways = (x: number, y: number, z: number): number[] => [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, x, y, z, 1];
      const controller = (id: number, handedness: string, gripMatrix: number[] | null, targetRayMatrix: number[] | null) => ({
        id, handedness, targetRayMode: "tracked-pointer", profiles: [], triggerPressed: false, squeezePressed: false,
        primaryValue: 0, axes: [], gripMatrix, targetRayMatrix, hapticActuatorCount: 0
      });
      const hand = (id: number, originX: number) => {
        const joints: Record<string, { position: number[]; orientation: number[]; radius: number }> = {};
        // 25 joints in a 5 by 5 grid, 2.5 cm apart, centred on originX.
        xr.handJointNames.forEach((name: string, index: number) => {
          joints[name] = {
            position: [originX + ((index % 5) - 2) * 0.025, (Math.floor(index / 5) - 2) * 0.025, 0],
            orientation: [0, 0, 0, 1], radius: 0.012
          };
        });
        return { id, handedness: "right", tracked: true, jointCount: 25, joints };
      };
      const sample = (controllers: unknown[], hands: unknown[]) => ({
        mode: "immersive-vr", referenceSpace: "local-floor", active: true, controllerCount: controllers.length, controllers,
        hitTestCount: 0, hitTests: [], hands, planes: [], depth: [], light: null,
        camera: { tracked: false, position: null, orientation: null, viewMatrix: null, projectionMatrix: null },
        capabilities: {}
      });

      const pixels = new Uint8Array(size * size * 4);
      const capture = async () => {
        for (let frame = 0; frame < 6; frame += 1) {
          app.step(1 / 60);
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        // Count lit pixels and which channel dominates them, per third of the picture (x from left to right).
        const region = (from: number, to: number) => {
          let lit = 0, red = 0, green = 0, blue = 0;
          for (let y = 0; y < size; y += 1) for (let x = from; x < to; x += 1) {
            const o = (y * size + x) * 4, r = pixels[o]!, g = pixels[o + 1]!, b = pixels[o + 2]!;
            if (r + g + b <= 30) continue;
            lit += 1;
            if (r > 1.5 * g && r > 1.5 * b) red += 1;
            else if (g > 1.5 * r && g > 1.5 * b) green += 1;
            else if (b > 1.5 * r && b > 1.2 * g) blue += 1;
          }
          return { lit, red, green, blue };
        };
        const third = Math.floor(size / 3);
        const left = region(0, third), centre = region(third, 2 * third), right = region(2 * third, size);
        return { left, centre, right, total: left.lit + centre.lit + right.lit, png: canvas.toDataURL("image/png") };
      };

      const empty = await capture(); // nothing connected: every rig node is hidden

      // Slot 0: a controller on the left of the view. Slot 1: a hand on the right.
      rig.update(sample(
        [controller(11, "left", pose(-0.35, 0, 0), null), controller(12, "right", null, null)],
        [hand(12, 0.35)]
      ));
      const tracked = await capture();

      // Add a pointer: slot 0's target ray starts right of centre and points along world -X, across the middle.
      rig.update(sample(
        [controller(11, "left", pose(-0.35, 0, 0), sideways(0.1, 0.25, 0)), controller(12, "right", null, null)],
        [hand(12, 0.35)]
      ));
      const withPointer = await capture();

      // The controller loses tracking (no grip pose) and the hand source goes away.
      rig.update(sample([controller(11, "left", null, null)], []));
      const lost = await capture();

      // The slot root is a plain visible group; only the tracked nodes and their models count here.
      const visibleIds = app.nodes.all()
        .filter((node: { id: string; visible: boolean }) => /^xr-input\/\d+\/./.test(node.id) && node.visible)
        .map((node: { id: string }) => node.id);
      const replacementsBeforeDispose = sceneReplacements;
      const runtimeBackend = String(app.diagnostics().renderer?.runtime?.backend);
      rig.dispose();
      const remaining = app.nodes.ids().filter((id: string) => id.startsWith("xr-input/")).length;
      const errors = [...app.diagnostics().errors];
      await app.disposeAsync();
      canvas.remove();
      return { empty, tracked, withPointer, lost, visibleIds, remaining, errors, sceneReplacements: replacementsBeforeDispose, runtimeBackend };
    }, { engineUrl: `${server.origin}/packages/engine/src/public/index.ts`, size: SIZE, authoredMarker: scenario.authoredMarker }) as Result;

    mkdirSync(OUTPUT_DIR, { recursive: true });
    for (const name of ["empty", "tracked", "withPointer", "lost"] as const) {
      writeFileSync(`${OUTPUT_DIR}/xr-rig-${scenario.name}-${name}.png`, Buffer.from(result[name].png.split(",")[1]!, "base64"));
    }
    const summary = Object.fromEntries((["empty", "tracked", "withPointer", "lost"] as const).map((name) => {
      const { png: _png, ...counts } = result[name];
      return [name, counts];
    }));
    writeFileSync(`${OUTPUT_DIR}/xr-rig-pixels-${scenario.name}.json`, `${JSON.stringify({
      renderer: "software WebGL2 (SwiftShader)", scenario: scenario.title, size: SIZE, ...summary, visibleIds: result.visibleIds,
      remaining: result.remaining, errors: result.errors, sceneReplacements: result.sceneReplacements, runtimeBackend: result.runtimeBackend
    }, null, 2)}\n`);

    expect(result.errors).toEqual([]);
    expect(pageErrors).toEqual([]);

    // The two scenarios take different paths through the node registry. If this stops holding, the empty
    // scenario no longer exercises the handle-replacing path it exists to cover.
    if (scenario.authoredMarker) expect(result.sceneReplacements).toBe(0);
    else expect(result.sceneReplacements).toBeGreaterThanOrEqual(2);

    // Nothing connected: the rig's 150-odd nodes exist but none is drawn.
    expect(result.empty.total).toBe(0);

    // Tracked: a red controller on the left, a green hand on the right, nothing in the middle.
    expect(result.tracked.left.red).toBeGreaterThan(60);
    expect(result.tracked.left.green).toBe(0);
    expect(result.tracked.right.green).toBeGreaterThan(300);
    expect(result.tracked.right.red).toBe(0);
    expect(result.tracked.centre.lit).toBe(0);

    // With a target-ray pose: a blue ray appears across the middle; controller and hand are unchanged in place.
    expect(result.withPointer.centre.blue).toBeGreaterThan(10);
    expect(result.withPointer.left.red).toBeGreaterThan(60);
    expect(result.withPointer.right.green).toBeGreaterThan(300);

    // Tracking lost and the hand gone: nothing is drawn, and no rig node is left visible.
    expect(result.lost.total).toBe(0);
    expect(result.visibleIds).toEqual([]);
    expect(result.remaining).toBe(0);
  });
});
