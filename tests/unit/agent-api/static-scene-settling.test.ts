import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  renderers: [] as {
    canvas: HTMLCanvasElement;
    draws: number;
    wetness: number[];
    resourceChanged?: () => void;
    disposed: boolean;
  }[],
  mountGate: undefined as Promise<void> | undefined,
  frameGate: undefined as Promise<void> | undefined
}));

vi.mock("../../../packages/engine/src/agent-api/app/mountRenderer", () => ({
  createProductionSceneRenderer: async (canvas: HTMLCanvasElement) => {
    await state.mountGate;
    const record = { canvas, draws: 0, wetness: [] as number[], resourceChanged: undefined as (() => void) | undefined, disposed: false };
    state.renderers.push(record);
    return {
      backend: "webgl2", diagnostics: undefined, deviceLost: () => false,
      render: () => { record.draws++; return 1; },
      renderAsync: async () => {
        record.draws++;
        const source = getRootRenderSource(canvas)?.source as { atmosphere?: { state(): { wetness: number } } } | undefined;
        record.wetness.push(source?.atmosphere?.state().wetness ?? -1);
        if (record.draws === 2) await state.frameGate;
        return 1;
      },
      onResourceChange: (listener: () => void) => { record.resourceChanged = listener; return () => { record.resourceChanged = undefined; }; },
      viewProjection: () => new Float32Array(16), dispose() { record.disposed = true; }
    };
  }
}));

import { startProductionRender } from "../../../packages/engine/src/agent-api/app/frameLoop";
import { createInitialDiagnostics } from "../../../packages/engine/src/agent-api/diagnostics";
import { getRootRenderSource } from "../../../packages/engine/src/agent-api/RootRuntimeSupport";
import { onPostLutSettled, recordSubmittedPostprocess } from "../../../packages/engine/src/agent-api/postBridge";
import { primitives, scene } from "../../../packages/engine/src";

class FakeCanvas {
  width = 64; height = 64; clientWidth = 64; clientHeight = 64;
  style = {}; dataset = {}; parentElement = null;
  getBoundingClientRect() { return { width: 64, height: 64, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  addEventListener() {}
  removeEventListener() {}
}

const ticks = async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); };
const callbacks = new Map<number, FrameRequestCallback>();
let nextId = 0;
function fireFrame(time: number) {
  const next = [...callbacks.entries()][0];
  if (!next) throw new Error("No frame is scheduled");
  callbacks.delete(next[0]);
  next[1](time);
}
function beginMount(
  canvas: HTMLCanvasElement,
  isPaused: () => boolean = () => false,
  readiness?: Parameters<typeof startProductionRender>[12]
) {
  const snapshot = scene().add(primitives.box()).toJSON();
  return startProductionRender(canvas, snapshot, createInitialDiagnostics(snapshot, undefined),
    { scene: snapshot, autoStart: true, resize: false, frameMode: "async" }, undefined, undefined, isPaused,
    undefined, undefined, undefined, undefined, undefined, readiness);
}

beforeEach(() => {
  state.renderers.length = 0; state.mountGate = undefined; state.frameGate = undefined; callbacks.clear(); nextId = 0;
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  vi.stubGlobal("window", { innerWidth: 64, innerHeight: 64, location: { search: "", href: "https://site.test/" }, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { const id = ++nextId; callbacks.set(id, callback); return id; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => callbacks.delete(id));
});
afterEach(() => vi.unstubAllGlobals());

describe("a static scene settles before it stops drawing", () => {
  const drain = async (from: number) => { let n = 0; while (callbacks.size && n < 200) { fireFrame(from + ++n * 16); await ticks(); } return n; };

  it("keeps drawing while temporal accumulation converges, once per change", async () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    recordSubmittedPostprocess({ temporal: { sceneKey: {} } } as never, { renderWidth: 64, renderHeight: 64, temporalRequested: true, authored: {} as never, canvas: canvas as never });
    const controller = await beginMount(canvas);
    expect(await drain(0)).toBe(32);
    controller.invalidate!();
    expect(await drain(1000)).toBe(33); // the change itself, then a new convergence
    controller.dispose();
  });

  it("draws once without temporal accumulation", async () => {
    const controller = await beginMount(new FakeCanvas() as unknown as HTMLCanvasElement);
    expect(await drain(0)).toBe(0);
    controller.dispose();
  });

  it("draws again when a requested .cube arrives", async () => {
    const { legacyChainGradeFields } = await import("../../../packages/engine/src/agent-api/postBridge");
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, text: async () => "LUT_3D_SIZE 2\n" + "0 0 0\n".repeat(8) }));
    const controller = await beginMount(new FakeCanvas() as unknown as HTMLCanvasElement);
    const settled = new Promise<void>((resolve) => { onPostLutSettled(resolve); });
    legacyChainGradeFields({ kind: "effect", effect: "color-grade", lut: "/late.cube" } as never, []);
    await settled;
    expect(callbacks.size).toBe(1);
    controller.dispose();
  });
});
