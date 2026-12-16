/**
 * three.js r187 parity (s11): `app.forceContextLoss()`, `app.forceContextRestore()` and `app.contextLossSupport()`
 * reach the mounted renderer, are safe before it mounts, and report an unsupported renderer with a typed error.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({ mounts: [] as any[] }));

vi.mock("../../../packages/engine/src/agent-api/app/frameLoop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../packages/engine/src/agent-api/app/frameLoop")>();
  return {
    ...actual,
    startProductionRender: (...args: any[]) => new Promise((resolve, reject) => {
      harness.mounts.push({ snapshot: args[1], options: args[3], readiness: args[12], signal: args[13], resolve, reject });
    })
  };
});

import { createAuraApp, primitives, scene } from "../../../packages/engine/src";
import { RenderDeviceError } from "../../../packages/rendering/src";

class FakeCanvas {
  width = 64; height = 64; style: Record<string, string> = {}; dataset: Record<string, string> = {}; parentElement = null;
  clientWidth = 64; clientHeight = 64;
  getBoundingClientRect() { return { width: 64, height: 64, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  addEventListener() {}
  removeEventListener() {}
}

/** A render controller whose renderer loses and restores its context the way the WebGL2 renderer does. */
function makeController(support: { loss: boolean; restore: boolean; method: string } = { loss: true, restore: true, method: "WEBGL_lose_context" }) {
  const lostListeners = new Set<() => void>();
  const restoredListeners = new Set<() => void>();
  let lost = false;
  const calls: string[] = [];
  const auraRenderer = {
    forceContextLoss() {
      calls.push("forceContextLoss");
      if (!support.loss) throw new RenderDeviceError("This device cannot force a context loss", "CONTEXT_LOSS_UNSUPPORTED");
      if (lost) return false;
      lost = true;
      for (const listener of [...lostListeners]) listener();
      return true;
    },
    forceContextRestore() {
      calls.push("forceContextRestore");
      if (!support.restore) throw new RenderDeviceError("A destroyed WebGPU device cannot be restored", "CONTEXT_RESTORE_UNSUPPORTED");
      if (!lost) return false;
      lost = false;
      for (const listener of [...restoredListeners]) listener();
      return true;
    },
    contextLossSupport: () => support
  };
  return {
    calls, auraRenderer,
    render: vi.fn(), dispose: vi.fn(), whenIdle: vi.fn(() => Promise.resolve()), busy: () => false,
    onDeviceLost(listener: () => void) { lostListeners.add(listener); return () => { lostListeners.delete(listener); }; },
    onDeviceRestored(listener: () => void) { restoredListeners.add(listener); return () => { restoredListeners.delete(listener); }; },
    deviceLost: () => lost
  };
}

const makeApp = () => createAuraApp(
  new FakeCanvas() as unknown as HTMLCanvasElement,
  { scene: scene().add(primitives.box({ name: "box" })), renderer: { backend: "webgl2" }, autoStart: false, resize: false, diagnostics: false }
);
const flush = async () => {
  for (let i = 0; i < 32; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 32; i += 1) await Promise.resolve();
};
async function waitForMount(index: number): Promise<void> {
  for (let attempt = 0; attempt < 50 && !harness.mounts[index]; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
function readyMount(index: number, controller: ReturnType<typeof makeController>) {
  const mount = harness.mounts[index]!;
  mount.readiness.onRendererReady("webgl2", controller);
  mount.readiness.onFirstFrame("webgl2");
  mount.resolve(controller);
  return controller;
}

beforeEach(() => {
  harness.mounts.length = 0;
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  vi.stubGlobal("window", { innerWidth: 64, innerHeight: 64, location: { search: "", href: "http://localhost/" }, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("app.forceContextLoss / forceContextRestore / contextLossSupport", () => {
  it("is safe before the renderer has mounted: nothing to lose, nothing supported yet", async () => {
    const app = makeApp();
    await flush();
    expect(app.contextLossSupport!()).toEqual({ loss: false, restore: false, method: "none" });
    expect(app.forceContextLoss!()).toBe(false);
    expect(app.forceContextRestore!()).toBe(false);
    expect(app.deviceLost()).toBe(false);
    app.dispose();
  });

  it("loses and restores the mounted renderer's context, and the app's observers see both", async () => {
    const app = makeApp();
    await waitForMount(0);
    const controller = readyMount(0, makeController());
    await flush();
    const events: string[] = [];
    app.onDeviceLost(() => events.push("lost"));
    app.onDeviceRestored(() => events.push("restored"));
    expect(app.contextLossSupport!()).toEqual({ loss: true, restore: true, method: "WEBGL_lose_context" });

    expect(app.forceContextLoss!()).toBe(true);
    expect(events).toEqual(["lost"]);
    expect(app.deviceLost()).toBe(true);
    expect(app.forceContextLoss!()).toBe(false);

    const mountsBefore = harness.mounts.length;
    expect(app.forceContextRestore!()).toBe(true);
    expect(events).toEqual(["lost", "restored"]);
    expect(app.deviceLost()).toBe(false);
    // After the app's own handlers the engine mounts the scene again, as it does for a real restore.
    await flush();
    expect(harness.mounts.length).toBe(mountsBefore + 1);
    expect(app.diagnostics().warnings.some((warning) => warning.startsWith("DEVICE_RESTORED_REMOUNT"))).toBe(true);
    expect(controller.calls).toEqual(["forceContextLoss", "forceContextLoss", "forceContextRestore"]);
    app.dispose();
  });

  it("turns the renderer's refusal into an AuraRuntimeError with a stable code", async () => {
    const app = makeApp();
    await waitForMount(0);
    readyMount(0, makeController({ loss: false, restore: false, method: "none" }));
    await flush();
    expect(app.contextLossSupport!()).toEqual({ loss: false, restore: false, method: "none" });
    expect(() => app.forceContextLoss!()).toThrowError(expect.objectContaining({ name: "AuraRuntimeError", code: "context-loss-unsupported" }));
    expect(() => app.forceContextRestore!()).toThrowError(expect.objectContaining({ name: "AuraRuntimeError", code: "context-restore-unsupported" }));
    app.dispose();
  });

  it("does nothing after the app is disposed", async () => {
    const app = makeApp();
    await waitForMount(0);
    const controller = readyMount(0, makeController());
    await flush();
    app.dispose();
    expect(app.forceContextLoss!()).toBe(false);
    expect(app.forceContextRestore!()).toBe(false);
    expect(app.contextLossSupport!()).toEqual({ loss: false, restore: false, method: "none" });
    expect(controller.calls).toEqual([]);
  });
});

describe("app.onShaderError", () => {
  it("is available before the renderer mounts and returns an unsubscribe function", async () => {
    const app = makeApp();
    await flush();
    const stop = app.onShaderError!(() => undefined);
    expect(stop).toBeTypeOf("function");
    expect(() => stop()).not.toThrow();
    app.dispose();
  });
});
