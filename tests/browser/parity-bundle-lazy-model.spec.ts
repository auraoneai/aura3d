import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Bundle-size parity, lazy GLB actor stack: the code that loads and animates a `model()` is fetched with
 * `import()` on the first model, and nothing an app can observe may move because of it.
 *
 * Each test mounts one model scene and records
 *  - what a model handle answers in the same task as `createAuraApp` (before anything could have loaded),
 *  - the frame on the canvas when `app.ready()` resolves and after each of the next steps taken without
 *    yielding, and how many of its pixels belong to the model,
 *  - the frame once the scene has stopped changing, and what the handle answers then.
 *
 * The record is written to `PARITY_BUNDLE_FRAME_DIR` (default `/tmp/parity-s02b-bundle/frames`). When
 * `PARITY_BUNDLE_REFERENCE_DIR` names a directory holding the record of another build of the engine, every
 * frame hash and every observation must equal that record exactly. That is how a change to the loading
 * path is compared with the code before it.
 *
 * The model must be in the frame `ready()` resolves on for the unskinned scene. For the skinned scene the
 * test records how many pixels of that frame are the model and compares the number with the reference
 * build, without requiring a value. `timing` (steps until the canvas stops changing) depends on machine
 * load and is reported, not compared.
 *
 * Renderer: software WebGL2 (SwiftShader). This is not evidence for a real GPU or for WebGPU.
 */
const OUTPUT_DIR = process.env.PARITY_BUNDLE_FRAME_DIR ?? "/tmp/parity-s02b-bundle/frames";
const REFERENCE_DIR = process.env.PARITY_BUNDLE_REFERENCE_DIR;
const HARNESS = "/tests/browser/rendering-webgpu-harness.html";
const WIDTH = 160;
const HEIGHT = 120;
/** Steps taken straight after `ready()`, without yielding to the browser. */
const STEPS = 3;
/** Upper bound of yielded steps while waiting for an unanimated scene to stop changing. */
const SETTLE_STEPS = 240;
/** Yielded steps taken by an animated scene, whose canvas never stops changing. */
const ANIMATED_STEPS = 60;
/** Consecutive identical frames that count as settled. */
const SETTLE_STABLE = 12;

interface SceneCase {
  readonly name: string;
  readonly fixture: string;
  readonly path: string;
  readonly nodeId: string;
  /** Height the engine fits the model to; absent keeps the engine's default fit. */
  readonly targetHeight?: number;
  readonly cameraPosition: readonly [number, number, number];
  readonly cameraTarget: readonly [number, number, number];
  /** Clip played from the scene description; absent for a model with no animation. */
  readonly clip?: string;
  /** True when the GLB has a skin. An unskinned model must be on the canvas when `ready()` resolves. */
  readonly skinned: boolean;
  /** A node of the GLB that `handle.part(name)` must resolve once the model has loaded. */
  readonly partName: string;
  /** Root, middle and tip bone of a limb, for a weight-0 `animation.ik.add` after the model has loaded. */
  readonly ikChain?: readonly [string, string, string];
}

const CASES: readonly SceneCase[] = [
  {
    name: "static-model",
    fixture: "tests/fixtures/gltf-multipart/body-and-four-wheels.glb",
    path: "/fixtures/parity-bundle/body-and-four-wheels.glb",
    nodeId: "car",
    cameraPosition: [4, 2.5, 5],
    cameraTarget: [0, 0.6, 0],
    skinned: false,
    partName: "wheelFrontL"
  },
  {
    name: "rigged-model",
    fixture: "tests/assets/corpus/khronos/Fox/Fox.glb",
    path: "/fixtures/parity-bundle/fox.glb",
    nodeId: "fox",
    targetHeight: 1.5,
    cameraPosition: [3.5, 1.6, 2.5],
    cameraTarget: [0, 0.7, 0],
    clip: "Survey",
    skinned: true,
    partName: "b_Head_05",
    ikChain: ["b_LeftLeg01_015", "b_LeftLeg02_016", "b_LeftFoot01_017"]
  }
];

interface FrameRecord {
  /** FNV-1a hash of the RGBA bytes read back from the canvas. */
  readonly hash: string;
  /** Pixels that differ from the same scene drawn with the model hidden at the same moment. */
  readonly modelPixels: number;
}

interface SceneRecord {
  readonly ready: string;
  /** Read in the same task as `createAuraApp`, before any `await`. */
  readonly beforeLoad: {
    readonly handleKind: string;
    readonly partType: string;
    readonly partAnswer: string;
    readonly animationType: string;
    readonly ikAddType: string;
    readonly springBonesAddType: string;
    readonly handleExtensionMembers: readonly string[];
    /** Own keys of the handle from `part` onwards, in creation order. */
    readonly handleMemberOrder: readonly string[];
    /** Every registry the engine entry can enumerate (`*All()` exports), as ordered entry ids. */
    readonly registries: Readonly<Record<string, readonly string[] | string>>;
  };
  readonly frameAtReady: FrameRecord;
  /** Frames of the steps taken straight after `ready()`. */
  readonly frames: readonly FrameRecord[];
  /** The last frame: the scene has stopped changing, or an animated scene has taken its fixed steps. */
  readonly settledFrame: FrameRecord;
  /** Read after the last step. */
  readonly afterLoad: {
    readonly partName: string;
    readonly unknownPart: string;
    readonly animationState: string;
    readonly ikDisposerType: string;
  };
  readonly drawCalls: number;
  readonly errors: readonly string[];
  /** Key paths of `app.diagnostics()` to depth two, in order. Values are not recorded. */
  readonly diagnosticsKeys: readonly string[];
  /** Machine-dependent. Reported, never compared. */
  readonly timing: {
    /** Yielded steps until the frame first differed from the frame at `ready()`; -1 when it never did. */
    readonly yieldedStepsUntilFrameChanged: number;
    readonly yieldedSteps: number;
    readonly settled: boolean;
  };
  readonly readyPng: string;
  readonly settledPng: string;
}

async function runScene(page: Page, engineUrl: string, scene: SceneCase, sha256: string): Promise<SceneRecord> {
  return await page.evaluate(async ({ engineUrl, scene, sha256, steps, settleSteps, settleStable, animatedSteps, width, height }) => {
    const engine = await import(engineUrl);
    const { camera, createAuraApp, defineModelAssets, model, nodeHandleExtensionsAll } = engine;
    const ref = defineModelAssets({ subject: { url: scene.path, sha256 } }, { license: "MIT" }).refs.subject;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    document.body.append(canvas);
    const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL2 context was not created");
    const read = (): Uint8Array => {
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const hashOf = (pixels: Uint8Array): string => {
      let hash = 0x811c9dc5;
      for (let index = 0; index < pixels.length; index += 1) {
        hash ^= pixels[index]!;
        hash = Math.imul(hash, 0x01000193);
      }
      return (hash >>> 0).toString(16).padStart(8, "0");
    };
    const changed = (left: Uint8Array, right: Uint8Array): number => {
      let count = 0;
      for (let offset = 0; offset < left.length; offset += 4) {
        if (left[offset] !== right[offset] || left[offset + 1] !== right[offset + 1] || left[offset + 2] !== right[offset + 2]) count += 1;
      }
      return count;
    };
    const describe = (value: unknown): string => value === undefined ? "undefined" : value === null ? "null" : typeof value;

    let node = model(ref, { name: `${scene.nodeId}-model`, ...(scene.targetHeight === undefined ? {} : { targetHeight: scene.targetHeight }) }).runtime({ id: scene.nodeId });
    if (scene.clip) node = node.animate({ clip: scene.clip, loop: true, captureTime: 0.5, speed: 1 });
    const app = createAuraApp(canvas, {
      scene: engine.scene().background("#101820")
        .camera(camera.perspective({ position: scene.cameraPosition, target: scene.cameraTarget, fov: 45 }))
        .add(node),
      autoStart: false, resize: false, pixelRatio: 1, quality: "production"
    });
    // Same task as createAuraApp: nothing asynchronous has run yet.
    const handle = app.nodes.get(scene.nodeId);
    const beforeLoad = {
      handleKind: String(handle?.kind),
      partType: typeof handle?.part,
      partAnswer: describe(handle?.part?.(scene.partName)),
      animationType: typeof handle?.animation,
      ikAddType: typeof handle?.animation?.ik?.add,
      springBonesAddType: typeof handle?.animation?.springBones?.add,
      handleExtensionMembers: nodeHandleExtensionsAll().map((extension: { readonly member: string }) => extension.member),
      handleMemberOrder: Object.keys(handle ?? {}).slice(Math.max(0, Object.keys(handle ?? {}).indexOf("part"))),
      registries: Object.fromEntries(Object.keys(engine)
        .filter((name) => /All$/.test(name) && typeof engine[name] === "function" && engine[name].length === 0)
        .sort()
        .map((name) => {
          try {
            const entries: unknown = engine[name]();
            return [name, Array.isArray(entries)
              ? entries.map((entry: { readonly id?: unknown; readonly member?: unknown; readonly key?: unknown; readonly name?: unknown }) => String(entry?.id ?? entry?.member ?? entry?.key ?? entry?.name ?? typeof entry))
              : typeof entries];
          } catch {
            return [name, "threw"];
          }
        }))
    };

    let ready = "resolved";
    try {
      await app.ready();
    } catch (error) {
      ready = `rejected: ${error instanceof Error ? error.message : String(error)}`;
    }
    // No await between ready() and these reads: this is the frame an app sees when ready() resolves.
    const readyPixels = read();
    const readyPng = canvas.toDataURL("image/png");
    const stepPixels: Uint8Array[] = [];
    for (let step = 0; step < steps && ready === "resolved"; step += 1) {
      app.step(1 / 60);
      stepPixels.push(read());
    }
    // The same early frame without the model, taken in the same task. The lighting environment arrives a few
    // frames after ready(), so an early frame can only be measured against an early frame.
    const early = app.nodes.get(scene.nodeId);
    early?.setVisible(false);
    app.step(0);
    const hiddenEarlyPixels = read();
    early?.setVisible(true);
    app.step(0);
    // Step with yields until the canvas has stopped changing (a skinned model appears during this).
    let settledPixels = stepPixels[stepPixels.length - 1] ?? readyPixels;
    let stable = 0;
    let yieldedSteps = 0;
    let yieldedStepsUntilFrameChanged = -1;
    const stepLimit = scene.clip ? animatedSteps : settleSteps;
    while (ready === "resolved" && yieldedSteps < stepLimit && (scene.clip !== undefined || stable < settleStable)) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      app.step(1 / 60);
      yieldedSteps += 1;
      const pixels = read();
      if (yieldedStepsUntilFrameChanged < 0 && changed(pixels, readyPixels) > 0) yieldedStepsUntilFrameChanged = yieldedSteps;
      stable = changed(pixels, settledPixels) === 0 ? stable + 1 : 0;
      settledPixels = pixels;
    }
    const settledPng = canvas.toDataURL("image/png");
    const loaded = app.nodes.get(scene.nodeId);
    const part = loaded?.part?.(scene.partName);
    const ikDisposer = scene.ikChain
      ? loaded?.animation?.ik?.add({ kind: "two-bone", root: scene.ikChain[0], mid: scene.ikChain[1], tip: scene.ikChain[2], target: [0, 0, 1], weight: 0 })
      : undefined;
    const afterLoad = {
      partName: String(part?.name),
      unknownPart: describe(loaded?.part?.("no-such-node")),
      animationState: JSON.stringify(loaded?.animation?.animationState?.() ?? null),
      ikDisposerType: typeof ikDisposer
    };
    if (typeof ikDisposer === "function") ikDisposer();
    const diagnostics = app.diagnostics();
    const drawCalls = Number(diagnostics.drawCalls ?? 0);
    const errors = [...diagnostics.errors];
    const diagnosticsKeys = Object.keys(diagnostics).flatMap((key) => {
      const value: unknown = (diagnostics as Record<string, unknown>)[key];
      return value !== null && typeof value === "object" && !Array.isArray(value) ? [key, ...Object.keys(value).map((child) => `${key}.${child}`)] : [key];
    });
    // The settled scene without the model.
    loaded?.setVisible(false);
    app.step(0);
    const hiddenSettledPixels = read();
    const frame = (pixels: Uint8Array, hidden: Uint8Array) => ({ hash: hashOf(pixels), modelPixels: changed(pixels, hidden) });
    const record = {
      ready,
      beforeLoad,
      frameAtReady: frame(readyPixels, hiddenEarlyPixels),
      frames: stepPixels.map((pixels) => frame(pixels, hiddenEarlyPixels)),
      settledFrame: frame(settledPixels, hiddenSettledPixels),
      afterLoad,
      drawCalls,
      errors,
      diagnosticsKeys,
      timing: { yieldedStepsUntilFrameChanged, yieldedSteps, settled: scene.clip !== undefined || stable >= settleStable },
      readyPng,
      settledPng
    };
    await app.disposeAsync();
    canvas.remove();
    return record;
  }, { engineUrl, scene, sha256, steps: STEPS, settleSteps: SETTLE_STEPS, settleStable: SETTLE_STABLE, animatedSteps: ANIMATED_STEPS, width: WIDTH, height: HEIGHT });
}

function savePng(name: string, dataUrl: string): void {
  if (!dataUrl) return;
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(`${OUTPUT_DIR}/${name}.png`, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
}

/** The comparable part of a record: everything except the PNG payloads and the machine-dependent timing. */
function comparable(record: SceneRecord): Omit<SceneRecord, "readyPng" | "settledPng" | "timing"> {
  const { readyPng: _ready, settledPng: _settled, timing: _timing, ...rest } = record;
  return rest;
}

test.describe("bundle size: a model scene is unchanged by loading the GLB actor stack on first use", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  for (const scene of CASES) {
    test(`${scene.name}: handle members, ready() and the first frames`, async ({ page }) => {
      test.setTimeout(180_000);
      const bytes = readFileSync(scene.fixture);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      await page.route(`**${scene.path}`, async (route) => {
        await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: bytes });
      });
      const pageErrors: string[] = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

      const record = await runScene(page, `${server.origin}/packages/engine/src/public/index.ts`, scene, sha256);
      savePng(`${scene.name}-at-ready`, record.readyPng);
      savePng(`${scene.name}-settled`, record.settledPng);
      mkdirSync(OUTPUT_DIR, { recursive: true });
      writeFileSync(`${OUTPUT_DIR}/${scene.name}.json`, `${JSON.stringify(comparable(record), null, 2)}\n`);
      writeFileSync(`${OUTPUT_DIR}/${scene.name}.timing.json`, `${JSON.stringify(record.timing)}\n`);

      expect(record.ready).toBe("resolved");
      expect(record.errors).toEqual([]);
      expect(pageErrors).toEqual([]);

      // A model handle carries its members before the model, or any code that loads it, has arrived.
      expect(record.beforeLoad.handleKind).toBe("model");
      expect(record.beforeLoad.partType).toBe("function");
      expect(record.beforeLoad.partAnswer).toBe("undefined");
      expect(record.beforeLoad.animationType).toBe("object");
      expect(record.beforeLoad.ikAddType).toBe("function");
      expect(record.beforeLoad.springBonesAddType).toBe("function");
      expect(record.beforeLoad.handleExtensionMembers).toEqual(expect.arrayContaining(["part", "materials", "animation"]));
      expect(record.beforeLoad.handleMemberOrder.slice(0, 3)).toEqual(["part", "materials", "animation"]);

      // The model ends up on the canvas, and an unanimated scene stops changing.
      expect(record.timing.settled).toBe(true);
      expect(record.settledFrame.modelPixels).toBeGreaterThan(300);
      expect(record.drawCalls).toBeGreaterThan(0);
      expect(record.frames).toHaveLength(STEPS);
      if (!scene.skinned) {
        // ready() resolves only when the scene can draw: the model is in the frame it resolves on, and the
        // steps taken straight after it draw the same frame.
        expect(record.frameAtReady.modelPixels).toBeGreaterThan(300);
        for (const frame of record.frames) expect(frame.hash).toBe(record.frameAtReady.hash);
      }

      // Once loaded, the same handle resolves parts of the GLB.
      expect(record.afterLoad.partName).toBe(scene.partName);
      expect(record.afterLoad.unknownPart).toBe("undefined");
      if (scene.ikChain) expect(record.afterLoad.ikDisposerType).toBe("function");

      if (REFERENCE_DIR) {
        const referencePath = `${REFERENCE_DIR}/${scene.name}.json`;
        expect(existsSync(referencePath), `reference record ${referencePath}`).toBe(true);
        const reference = JSON.parse(readFileSync(referencePath, "utf8")) as ReturnType<typeof comparable>;
        expect(comparable(record)).toEqual(reference);
      }
    });
  }
});
