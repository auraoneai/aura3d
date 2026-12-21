import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Leftovers (coordinator follow-up): a later `setScene` that adds labels must never make the synchronous
 * `screenshot({ includeLabels: true })` throw. The real app and the real frame loop run against a synthetic
 * renderer; only the renderer factory is replaced, and `createSceneLabelLayer` is wrapped to record whether the
 * lazy burn-in module was already loaded when the layer (the only source of visible labels) was created.
 * Own file, so the lazy module starts unloaded.
 */
const mocks = vi.hoisted(() => ({
  layerCreatedWithBurnIn: [] as boolean[],
  projected: [] as unknown[]
}));

vi.mock("../../../packages/engine/src/agent-api/LabelBurnIn", () => ({
  screenshotWithLabels: (_source: unknown, width: number, height: number) => ({ mimeType: "image/png", dataUrl: "data:image/png;base64,burned", width, height }),
  frameCaptureLabels: (width: number, height: number) => ({ width, height, scaleX: 1, scaleY: 1, instructions: [], pixels: new Uint8ClampedArray(4) })
}));

vi.mock("../../../packages/engine/src/agent-api/app/mountRenderer", () => ({
  createProductionSceneRenderer: async () => ({
    backend: "webgl2",
    diagnostics: undefined,
    render: () => 1,
    renderAsync: async () => 1,
    update() { /* synthetic */ },
    deviceLost: () => false,
    onDeviceLost: () => () => undefined,
    viewProjection: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    dispose() { /* synthetic */ }
  })
}));

vi.mock("../../../packages/engine/src/agent-api/compiler/labels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../packages/engine/src/agent-api/compiler/labels")>();
  const { labelBurnInIfLoaded } = await import("../../../packages/engine/src/agent-api/lazy/labelBurnIn");
  // The frame loop asks this before it creates a layer; without a DOM it answers from the real scene check.
  const wanted = (canvas: unknown, snapshot: Parameters<typeof actual.sceneHasLabels>[0]) => Boolean(canvas) && actual.sceneHasLabels(snapshot);
  return {
    ...actual,
    sceneLabelLayerWanted: wanted,
    createSceneLabelLayer: (canvas: HTMLCanvasElement, snapshot: Parameters<typeof actual.createSceneLabelLayer>[1]) => {
      if (!wanted(canvas, snapshot)) return undefined;
      mocks.layerCreatedWithBurnIn.push(labelBurnInIfLoaded() !== undefined);
      // A DOM-free stand-in layer that projects one visible label as soon as it exists.
      return {
        setLabels() { /* stand-in */ },
        update() { /* stand-in */ },
        setOcclusionTest() { /* stand-in */ },
        snapshot: () => mocks.projected,
        dispose() { /* stand-in */ }
      };
    }
  };
});

import { createAuraApp, labels, primitives, scene } from "../../../packages/engine/src";
import { labelBurnInIfLoaded } from "../../../packages/engine/src/agent-api/lazy/labelBurnIn";

class FakeCanvas {
  width = 128; height = 96; clientWidth = 64; clientHeight = 48;
  style: Record<string, string> = {}; dataset: Record<string, string> = {}; parentElement = null;
  getBoundingClientRect() { return { width: 64, height: 48, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  toDataURL() { return "data:image/png;base64,plain"; }
  addEventListener() { /* stand-in */ }
  removeEventListener() { /* stand-in */ }
}
const visible = { id: "tag", text: "Tag", x: 20, y: 10, anchorX: 20, anchorY: 10, visible: true, clamped: false, behindCamera: false,
  fontSize: 14, color: "#fff", background: "#000", leader: false, depth: 0, occluded: false, occlusionOpacity: 1 };
const globals = globalThis as unknown as Record<string, unknown>;
beforeEach(() => {
  globals.HTMLCanvasElement = FakeCanvas;
  globals.window = { innerWidth: 64, innerHeight: 48, devicePixelRatio: 1, location: { search: "", href: "http://localhost/" }, addEventListener() {}, removeEventListener() {} };
  mocks.layerCreatedWithBurnIn.length = 0;
  mocks.projected = [visible];
});
afterEach(() => { delete globals.HTMLCanvasElement; delete globals.window; });

describe("setScene that adds labels → synchronous labelled screenshot", () => {
  it("never throws: before the new layer mounts the frame has no visible labels; once it mounts the module is loaded", async () => {
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "plain" })), autoStart: false, diagnostics: false, resize: false
    });
    await app.ready();
    expect(labelBurnInIfLoaded()).toBeUndefined(); // the label-free mount never loaded it

    app.setScene(scene().add(primitives.box({ name: "plain" })).add(labels.billboard("Tag", { name: "tag", position: [0, 1, 0] })));
    // Immediately, without awaiting anything: the labelled layer is not mounted yet, so nothing is visible.
    expect(() => app.screenshot({ includeLabels: true })).not.toThrow();

    await app.ready();
    // The layer — the only source of visible labels — was created after the burn-in module had loaded.
    expect(mocks.layerCreatedWithBurnIn).toEqual([true]);
    expect(app.screenshot({ includeLabels: true }).dataUrl).toBe("data:image/png;base64,burned");
    app.dispose();
  });

  it("every synchronous labelled capture between setScene and ready returns without throwing", async () => {
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "plain" })), autoStart: false, diagnostics: false, resize: false
    });
    await app.ready();
    app.setScene(scene().add(primitives.box({ name: "plain" })).add(labels.hud("Score 1", { name: "hud" })));
    const settled = app.ready();
    let done = false;
    void settled.then(() => { done = true; });
    for (let i = 0; i < 50 && !done; i += 1) {
      expect(() => app.screenshot({ includeLabels: true })).not.toThrow();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await settled;
    expect(mocks.layerCreatedWithBurnIn).toEqual([true]);
    expect(app.screenshot({ includeLabels: true }).dataUrl).toBe("data:image/png;base64,burned");
    app.dispose();
  });
});
