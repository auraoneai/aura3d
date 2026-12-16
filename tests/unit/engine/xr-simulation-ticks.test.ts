import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const recording = vi.hoisted(() => ({
  renderers: [] as { times: number[]; eyes: (string | undefined)[]; disposed: boolean; throwRevoked: boolean }[],
  device: {
    setExternalFramebuffer: vi.fn(),
    setViewport: vi.fn(),
    resetViewport: vi.fn()
  },
  gl: { makeXRCompatible: vi.fn(async () => undefined) }
}));

vi.mock("../../../packages/engine/src/agent-api/app/mountRenderer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../packages/engine/src/agent-api/app/mountRenderer")>();
  return {
    ...actual,
    createProductionSceneRenderer: async (canvas: HTMLCanvasElement) => {
      const record = { times: [] as number[], eyes: [] as (string | undefined)[], disposed: false, throwRevoked: false };
      recording.renderers.push(record);
      return {
        backend: "production-runtime",
        diagnostics: undefined,
        auraRenderer: { device: recording.device },
        render(time: number) {
          if (record.throwRevoked) throw new Error("PRD07_RENDERER_MOUNT_REVOKED");
          if (record.disposed) throw new Error("rendered a disposed renderer");
          record.times.push(time);
          record.eyes.push(getXRViewCamera(canvas)?.eye);
          return 1;
        },
        update() {},
        resize() {},
        viewProjection: () => new Float32Array(16),
        deviceLost: () => false,
        dispose() { record.disposed = true; }
      };
    }
  };
});

import { createAuraApp, effects, primitives, scene } from "../../../packages/engine/src";
import { getXRViewCamera } from "../../../packages/engine/src/agent-api/xr/xrViewOverride";
import type { A3DXREventLike, A3DXRFrameLike } from "../../../packages/input/src/WebXRSessionController";

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const eyeView = (eye: "left" | "right") => ({
  eye,
  projectionMatrix: identity,
  transform: { matrix: identity, inverse: { matrix: identity } }
});

class MockXRSession {
  private readonly listeners = new Map<string, Set<(event: A3DXREventLike) => void>>();
  private readonly queue: Array<(time: number, frame: A3DXRFrameLike) => void> = [];
  readonly visibilityState = "visible";
  readonly inputSources = [];
  renderState: Record<string, unknown> = {};
  readonly end = vi.fn(async () => {
    for (const listener of [...(this.listeners.get("end") ?? [])]) listener({});
  });
  readonly cancelAnimationFrame = vi.fn();
  async requestReferenceSpace() { return { addEventListener() {}, removeEventListener() {} }; }
  async updateRenderState(state: Record<string, unknown>) { this.renderState = { ...this.renderState, ...state }; }
  requestAnimationFrame(cb: (time: number, frame: A3DXRFrameLike) => void) {
    this.queue.push(cb);
    return this.queue.length;
  }
  addEventListener(type: string, listener: (event: A3DXREventLike) => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: (event: A3DXREventLike) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  step(timeMs: number) {
    const cb = this.queue.shift();
    if (!cb) throw new Error("No queued XR rAF callback");
    cb(timeMs, { getViewerPose: () => ({ views: [eyeView("left"), eyeView("right")] }) });
  }
}

class FakeLayer {
  readonly framebuffer = {};
  readonly framebufferWidth = 256;
  readonly framebufferHeight = 128;
  getViewport(view: { eye?: string }) {
    return { x: view.eye === "right" ? 128 : 0, y: 0, width: 128, height: 128 };
  }
}

class FakeCanvas {
  width = 256;
  height = 128;
  clientWidth = 256;
  clientHeight = 128;
  style: Record<string, string> = { width: "256px", height: "128px" };
  dataset: Record<string, string> = {};
  parentElement = null;
  getBoundingClientRect() { return { width: 256, height: 128, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return recording.gl; }
  addEventListener() {}
  removeEventListener() {}
}

let browserRaf: ReturnType<typeof vi.fn>;

beforeEach(() => {
  recording.renderers.length = 0;
  vi.clearAllMocks();
  browserRaf = vi.fn(() => 1);
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  vi.stubGlobal("window", {
    innerWidth: 256,
    innerHeight: 128,
    location: { search: "", href: "http://localhost/" },
    addEventListener() {},
    removeEventListener() {}
  });
  vi.stubGlobal("XRWebGLLayer", FakeLayer);
  vi.stubGlobal("requestAnimationFrame", browserRaf);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("XR simulation tick pacing and revoked-lease step() guard", () => {
  it.each([
    { name: "direct", usePost: false },
    { name: "hdr-post-taa", usePost: true }
  ])("advances simulationTicks === 2 across 2 XR frames on autoStart: false ($name)", async ({ usePost }) => {
    let authored = scene().add(primitives.box({ name: "xr-cube" }));
    if (usePost) {
      authored = authored
        .add(effects.colorGrade({ contrast: 1.05, saturation: 1.05 }))
        .add(effects.antiAlias({ mode: "taa" }));
    }
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: authored,
      autoStart: false,
      resize: false,
      diagnostics: false,
      effects: usePost ? undefined : false
    });
    await app.ready();
    const renderer = recording.renderers[0]!;
    renderer.times.length = 0;
    renderer.eyes.length = 0;

    let simulationTicks = 0;
    const deltas: number[] = [];
    const pausedFlags: boolean[] = [];
    const offFrame = app.onFrame((info) => {
      simulationTicks += 1;
      deltas.push(info.dt);
      pausedFlags.push(info.paused);
    });

    const session = new MockXRSession();
    const attached = await app.xr!.attach!(session as never, {
      mode: "immersive-vr",
      ownership: "owned",
      referenceSpace: "local-floor"
    });
    expect(attached.started).toBe(true);

    session.step(16);
    session.step(32);

    // Exactly 1 simulation tick per XR frame (2 frames -> 2 ticks, never 0 or 4).
    expect(simulationTicks).toBe(2);
    expect(deltas).toEqual([0, 0.016]);
    expect(pausedFlags).toEqual([false, false]);
    expect(renderer.eyes).toEqual(["left", "right", "left", "right"]);

    // Explicit app.pause() during XR still pauses simulation until app.resume().
    app.pause();
    session.step(48);
    expect(simulationTicks).toBe(2);
    app.resume();
    session.step(64);
    expect(simulationTicks).toBe(3);

    offFrame();
    await app.xr!.exit();
    app.dispose();
  });

  it("keeps flat-screen rAF stopped after XR exit when autoStart: false", async () => {
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "xr-cube-stop" })),
      autoStart: false,
      resize: false,
      diagnostics: false
    });
    await app.ready();
    const rafCallsBeforeXR = browserRaf.mock.calls.length;

    const session = new MockXRSession();
    expect((await app.xr!.attach!(session as never, { mode: "immersive-vr", ownership: "owned" })).started).toBe(true);
    session.step(16);
    session.step(32);
    await app.xr!.exit();

    expect(browserRaf).toHaveBeenCalledTimes(rafCallsBeforeXR);
    expect(app.runtime.paused).toBe(true);
    app.dispose();
  });

  it("treats step() as a safe no-op when the PRD07 renderer lease is revoked instead of throwing PRD07_RENDERER_MOUNT_REVOKED", async () => {
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "revoked-lease-box" })),
      autoStart: false,
      resize: false,
      diagnostics: false
    });
    await app.ready();
    const renderer = recording.renderers[0]!;
    renderer.throwRevoked = true;

    expect(() => app.step(0)).not.toThrow();
    expect(app.runtime.paused).toBe(true);

    app.dispose();
    // Disposed apps preserve explicit disposed-call error semantics.
    expect(() => app.step(0)).toThrow(/disposed/i);
  });
});
