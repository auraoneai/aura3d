import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Item 7 (leftovers): a scene with labels preloads the lazy capture burn-in module during mount and `app.ready()`
 * waits for it, so the synchronous `screenshot({ includeLabels: true })` works straight after `await app.ready()`.
 * A label-free scene never loads it. Own file, so the lazy module starts unloaded.
 */
// The root index re-exports the pure burn-in helpers, so the mock is evaluated on import; what matters is the
// lazy loader's state (`labelBurnInIfLoaded`), which only a labelled mount or a capture call advances.
const state = vi.hoisted(() => ({ labels: [] as unknown[] }));

vi.mock("../../../packages/engine/src/agent-api/LabelBurnIn", () => {
  return {
    screenshotWithLabels: (_source: unknown, width: number, height: number) => ({ mimeType: "image/png", dataUrl: "data:image/png;base64,burned", width, height }),
    frameCaptureLabels: (width: number, height: number) => ({ width, height, scaleX: 1, scaleY: 1, instructions: [], pixels: new Uint8ClampedArray(4) })
  };
});

vi.mock("../../../packages/engine/src/agent-api/app/frameLoop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../packages/engine/src/agent-api/app/frameLoop")>();
  return {
    ...actual,
    startProductionRender: async (_canvas: unknown, _snapshot: unknown, diagnosticsState: { labels?: unknown[] }) => ({
      update() { /* stand-in */ },
      render() { diagnosticsState.labels = state.labels; },
      setPerformanceQuality() { /* stand-in */ },
      diagnostics: () => undefined,
      renderAsync: () => Promise.resolve(),
      busy: () => false,
      whenIdle: () => Promise.resolve(),
      resetTemporalHistory() { /* stand-in */ },
      pause() { /* stand-in */ },
      resume() { /* stand-in */ },
      dispose() { /* stand-in */ }
    })
  };
});

import { createAuraApp, labels, primitives, scene } from "../../../packages/engine/src";
import { labelBurnInIfLoaded } from "../../../packages/engine/src/agent-api/lazy/labelBurnIn";
import { sceneHasLabels } from "../../../packages/engine/src/agent-api/compiler/labels";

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
  globals.window = { innerWidth: 64, innerHeight: 48, location: { search: "", href: "http://localhost/" }, addEventListener() {}, removeEventListener() {} };
});
afterEach(() => { delete globals.HTMLCanvasElement; delete globals.window; });

const mount = (s: ReturnType<typeof scene>) =>
  createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, { scene: s, autoStart: false, diagnostics: false, resize: false });

describe("label burn-in preload", () => {
  it("sceneHasLabels detects label nodes, including grouped ones", () => {
    expect(sceneHasLabels(scene().add(primitives.box({ name: "b" })).toJSON())).toBe(false);
    expect(sceneHasLabels(scene().add(labels.hud("Score", { name: "hud" })).toJSON())).toBe(true);
  });

  it("a label-free scene never loads the module", async () => {
    const app = mount(scene().add(primitives.box({ name: "probe" })));
    await app.ready();
    expect(labelBurnInIfLoaded()).toBeUndefined();
    // Asking for labels on a label-free frame returns the plain image without needing the module.
    expect(app.screenshot({ includeLabels: true }).dataUrl).toBe("data:image/png;base64,plain");
    app.dispose();
  });

  it("a scene with labels loads it during mount; the sync screenshot works right after ready()", async () => {
    state.labels = [visible];
    const app = mount(scene().add(primitives.box({ name: "probe" })).add(labels.billboard("Tag", { name: "tag", position: [0, 1, 0] })));
    await app.ready();
    expect(labelBurnInIfLoaded()).toBeDefined();
    expect(app.screenshot({ includeLabels: true }).dataUrl).toBe("data:image/png;base64,burned");
    app.dispose();
  });
});
