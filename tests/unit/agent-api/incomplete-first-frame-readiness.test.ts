// invariant: Production readiness must reflect pending program draws even when the mocked frame callback succeeds.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

/**
 * A frame that skipped or held draws because their generated programs were still compiling
 * (`pendingProgramDraws`) was counted as the first presented frame: `first-frame` readiness settled and
 * `diagnostics().drawCalls` reported the shadow/background draws that did run, so `game.ready()` resolved on a
 * black canvas. Real GPU (Apple Metal, cold shader cache): Bank Shot reported ready at ~3.5-5 s while 40-57 draws
 * were pending and the canvas was black; the table drew only ~5 s later, once its programs compiled.
 */

interface IncompleteRenderer {
  readonly backend: "webgl2";
  readonly diagnostics: { readonly warnings: string[] };
  readonly frames: Array<() => number>;
  incomplete: boolean;
  render(time?: number): number;
  update(time?: number): void;
  deviceLost(): boolean;
  presentationIncomplete(): boolean;
  viewProjection(): Float32Array;
  dispose(): void;
}

const mocks = vi.hoisted(() => ({ renderers: [] as IncompleteRenderer[] }));

vi.mock("../../../packages/engine/src/agent-api/app/mountRenderer", () => ({
  createProductionSceneRenderer: async () => {
    const renderer = mocks.renderers.shift();
    if (!renderer) throw new Error("No synthetic renderer was queued");
    return renderer;
  }
}));

import { createAuraApp, primitives, scene } from "../../../packages/engine/src";
import type { AuraApp } from "../../../packages/engine/src/agent-api/nodes/types";

class FakeCanvas {
  width = 64;
  height = 64;
  clientWidth = 64;
  clientHeight = 64;
  style = {};
  dataset = {};
  parentElement = null;
  getBoundingClientRect() { return { width: 64, height: 64, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  toDataURL() { return "data:image/png;base64,"; }
  addEventListener() {}
  removeEventListener() {}
}

function incompleteRenderer(): IncompleteRenderer {
  const value: IncompleteRenderer = {
    backend: "webgl2",
    diagnostics: { warnings: [] },
    frames: [],
    incomplete: false,
    render() { return value.frames.shift()?.() ?? 0; },
    update() {},
    deviceLost() { return false; },
    presentationIncomplete() { return value.incomplete; },
    viewProjection() { return new Float32Array(16); },
    dispose() {}
  };
  return value;
}

const apps: AuraApp[] = [];

async function ticks(): Promise<void> {
  for (let index = 0; index < 24; index += 1) await Promise.resolve();
}

beforeEach(() => {
  mocks.renderers.length = 0;
  apps.length = 0;
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  vi.stubGlobal("window", {
    innerWidth: 64, innerHeight: 64,
    location: { search: "", href: "https://frame.example.test/" },
    addEventListener() {}, removeEventListener() {}
  });
  let next = 0;
  vi.stubGlobal("requestAnimationFrame", () => ++next);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  for (const app of apps) app.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a frame with draws waiting on programs is not the first presented frame", () => {
  it("withholds first-frame readiness and reports zero draws until a complete frame presents", async () => {
    const renderer = incompleteRenderer();
    renderer.incomplete = true;
    renderer.frames.push(() => 39);
    mocks.renderers.push(renderer);
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "box" })), resize: false, diagnostics: false, autoStart: false
    });
    apps.push(app);
    await app.ready();

    let firstFrame: unknown;
    void app.readiness!({ stage: "first-frame" }).then((outcome) => { firstFrame = outcome; });
    await ticks();
    expect(firstFrame).toBeUndefined();
    expect(app.diagnostics().drawCalls).toBe(0);
    // 6.0: the page-level route marker waits for the first complete frame too.
    expect((window as unknown as { __AURA3D_ROUTE_READY__?: unknown }).__AURA3D_ROUTE_READY__).toBeUndefined();

    renderer.incomplete = false;
    renderer.frames.push(() => 40);
    app.step(1 / 60);
    await ticks();
    expect(firstFrame).toMatchObject({ state: "ready", stage: "first-frame" });
    expect(app.diagnostics().drawCalls).toBe(40);
    expect((window as unknown as { __AURA3D_ROUTE_READY__?: { status: string } }).__AURA3D_ROUTE_READY__).toMatchObject({ status: "ready" });

    // After the first complete frame, a later frame that pops in a new program keeps its real draw count.
    renderer.incomplete = true;
    renderer.frames.push(() => 41);
    app.step(1 / 60);
    await ticks();
    expect(app.diagnostics().drawCalls).toBe(41);
  });

  it.each([["the engine drives frames", undefined], ["the app drives its own frames", false]])("finishes the replacement mount's first frame after a WebGPU loss although the game paused itself (%s)", async (_name, autoStart) => {
    // Real GPU: Iron Crown pauses on loss, its replacement mount held draws for compiling programs, and no later frame
    // was scheduled, so the game stayed on "Recovering graphics" until the 15 s limit.
    const queue: ((time: number) => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: (time: number) => void) => queue.push(callback));
    let clock = 0;
    const frame = async (): Promise<void> => { for (const callback of queue.splice(0)) callback((clock += 16)); await ticks(); };
    const webgpu = () => Object.assign(incompleteRenderer(), { backend: "webgpu" as unknown as "webgl2", frames: Array.from({ length: 40 }, () => () => 12) });
    const first = webgpu(), replacement = webgpu();
    replacement.incomplete = true;
    mocks.renderers.push(first, replacement);
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "box" })), renderer: { backend: "webgpu" }, resize: false, diagnostics: false,
      ...(autoStart === undefined ? {} : { autoStart })
    });
    apps.push(app);
    let simulated = 0, restored = 0;
    app.onFrame(() => { simulated += 1; });
    app.onDeviceLost(() => app.pause());
    app.onDeviceRestored(() => { restored += 1; });
    await app.ready();
    await frame();

    first.deviceLost = () => true;
    if (autoStart === false) app.step(1 / 60);
    for (let index = 0; index < 4; index += 1) await frame();
    expect(mocks.renderers).toHaveLength(0);
    expect(restored).toBe(0);
    const simulatedAtLoss = simulated;

    replacement.incomplete = false;
    await frame();
    expect(restored).toBe(1);
    // Still paused: nothing was simulated meanwhile, and no further frame is drawn.
    const drawn = replacement.frames.length;
    for (let index = 0; index < 4; index += 1) await frame();
    expect(simulated).toBe(simulatedAtLoss);
    expect(replacement.frames).toHaveLength(drawn);
  });

  it("fails a stalled first presentation even when no more frames arrive", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const renderer = incompleteRenderer();
      renderer.incomplete = true;
      mocks.renderers.push(renderer);
      const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
        scene: scene().add(primitives.box()), resize: false, diagnostics: false, autoStart: false
      });
      apps.push(app);
      await app.ready();
      await vi.advanceTimersByTimeAsync(15_001);
      await expect(app.readiness!({ stage: "first-frame" })).resolves.toMatchObject({ state: "failed", code: "first-frame-timeout" });
      expect(Reflect.get(window, "__AURA3D_ROUTE_READY__")).toMatchObject({ status: "error" });
    } finally { vi.useRealTimers(); }
  });

  it("the production renderer derives the state from its last frame's pending program draws", () => {
    const source = readFileSync("packages/engine/src/agent-api/compiler/renderer.ts", "utf8");
    expect(source).toContain("const pending = latestDeviceDiagnostics.pendingProgramDraws;");
    expect(source).toContain("(pending.presentationHeld === true || pending.count > 0)");
  });
});
