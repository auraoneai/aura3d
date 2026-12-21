import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * App-level wiring of capture label burn-in. The production frame loop is replaced by a stand-in (node has no WebGL)
 * that, like the real loop, publishes the label layer's projection into `diagnosticsState.labels` on every render.
 * The burn-in module is mocked to record what the app hands it, so the test asserts wiring and placement inputs;
 * drawing itself is covered by tests/unit/engine/label-burn-in.test.ts.
 */
const state = vi.hoisted(() => ({
  renders: 0,
  labels: [] as unknown[],
  composed: [] as { width: number; height: number; labels: unknown[]; viewport: unknown; source: unknown }[],
  overlays: [] as { width: number; height: number; labels: unknown[]; viewport: unknown }[]
}));

vi.mock("../../../packages/engine/src/agent-api/LabelBurnIn", () => ({
  screenshotWithLabels: (source: unknown, width: number, height: number, labels: unknown[], viewport: unknown) => {
    state.composed.push({ source, width, height, labels, viewport });
    return { mimeType: "image/png", dataUrl: "data:image/png;base64,burned", width, height };
  },
  frameCaptureLabels: (width: number, height: number, labels: unknown[], viewport: unknown) => {
    state.overlays.push({ width, height, labels, viewport });
    return { width, height, scaleX: 2, scaleY: 2, instructions: [], pixels: new Uint8ClampedArray(4) };
  }
}));

vi.mock("../../../packages/engine/src/agent-api/app/frameLoop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../packages/engine/src/agent-api/app/frameLoop")>();
  return {
    ...actual,
    startProductionRender: async (_canvas: unknown, _snapshot: unknown, diagnosticsState: { labels?: unknown[] }) => ({
      update() { /* stand-in */ },
      render() { state.renders += 1; diagnosticsState.labels = state.labels; },
      setPerformanceQuality() { /* stand-in */ },
      diagnostics: () => undefined,
      renderAsync: () => Promise.resolve(),
      busy: () => false,
      whenIdle: () => Promise.resolve(),
      getFrameCapture: () => ({ frame: {}, gpu: {}, radiance: {}, ids: {} }),
      resetTemporalHistory() { /* stand-in */ },
      pause() { /* stand-in */ },
      resume() { /* stand-in */ },
      dispose() { /* stand-in */ }
    })
  };
});

import { createAuraApp, primitives, scene } from "../../../packages/engine/src";

class FakeCanvas {
  width = 128;
  height = 96;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  parentElement = null;
  clientWidth = 64;
  clientHeight = 48;
  getBoundingClientRect() { return { width: 64, height: 48, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  toDataURL() { return `data:image/png;base64,frame-${state.renders}`; }
  addEventListener() { /* stand-in */ }
  removeEventListener() { /* stand-in */ }
}

const visible = { id: "tag", text: "Tag", x: 20, y: 10, anchorX: 20, anchorY: 10, visible: true, clamped: false, behindCamera: false,
  fontSize: 14, color: "#fff", background: "#000", leader: false, depth: 0, occluded: false, occlusionOpacity: 1 };

const globals = globalThis as unknown as Record<string, unknown>;
beforeEach(() => {
  state.renders = 0;
  state.labels = [];
  state.composed.length = 0;
  state.overlays.length = 0;
  globals.HTMLCanvasElement = FakeCanvas;
  globals.window = { innerWidth: 64, innerHeight: 48, location: { search: "", href: "http://localhost/" }, addEventListener() {}, removeEventListener() {} };
});
afterEach(() => {
  delete globals.HTMLCanvasElement;
  delete globals.window;
});

const makeApp = async () => {
  const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
  const app = createAuraApp(canvas, { scene: scene().add(primitives.box({ name: "probe" })), autoStart: false, diagnostics: false, resize: false });
  await app.ready();
  return { app, canvas };
};

describe("screenshot({ includeLabels })", () => {
  it("defaults to the plain readback and never touches the burn-in", async () => {
    state.labels = [visible];
    const { app } = await makeApp();
    expect(app.screenshot().dataUrl).toBe("data:image/png;base64,frame-1");
    expect((await app.screenshotAsync!()).dataUrl).toBe("data:image/png;base64,frame-2");
    expect(app.screenshot({ includeLabels: false }).dataUrl).toBe("data:image/png;base64,frame-3");
    expect(state.composed).toEqual([]);
  });

  it("returns the identical plain image when no label is visible", async () => {
    state.labels = [{ ...visible, visible: false }];
    const { app } = await makeApp();
    expect((await app.screenshotAsync!({ includeLabels: true })).dataUrl).toBe("data:image/png;base64,frame-1");
    expect(state.composed).toEqual([]);
  });

  it("burns the labels projected by the capture's own render at backing-store size over the CSS viewport", async () => {
    state.labels = [visible];
    const { app, canvas } = await makeApp();
    const shot = await app.screenshotAsync!({ includeLabels: true });
    expect(shot.dataUrl).toBe("data:image/png;base64,burned");
    expect(state.composed).toHaveLength(1);
    expect(state.composed[0]).toMatchObject({ source: canvas, width: 128, height: 96, labels: [visible], viewport: { width: 64, height: 48 } });
    // The module is loaded now, so the synchronous path works too.
    expect(app.screenshot({ includeLabels: true }).dataUrl).toBe("data:image/png;base64,burned");
  });
});

describe("getFrameCapture(frame, { includeLabels })", () => {
  it("adds the label overlay at capture resolution only when asked", async () => {
    state.labels = [visible];
    const { app } = await makeApp();
    await app.screenshotAsync!({ includeLabels: true }); // loads the module and renders once
    const plain = app.getFrameCapture!({});
    expect("labels" in plain).toBe(false);
    const withLabels = app.getFrameCapture!({}, { includeLabels: true });
    expect(withLabels.labels).toMatchObject({ width: 128, height: 96 });
    expect(state.overlays.at(-1)).toMatchObject({ width: 128, height: 96, labels: [visible], viewport: { width: 64, height: 48 } });
  });
});
