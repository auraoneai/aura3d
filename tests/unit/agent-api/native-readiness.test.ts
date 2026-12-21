import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mounts = vi.hoisted(() => ({ signals: [] as AbortSignal[], options: [] as unknown[], forwarded: [] as unknown[][] }));

vi.mock("../../../packages/engine/src/agent-api/app/mountRenderer", () => ({
  createProductionSceneRenderer: async (...args: unknown[]) => {
    mounts.forwarded.push(args);
    return { backend: "webgl2", diagnostics: undefined, render: () => 1, renderAsync: async () => 1,
      deviceLost: () => false, viewProjection: () => new Float32Array(16), dispose() {} };
  }
}));

vi.mock("../../../packages/engine/src/agent-api/app/frameLoop", async importOriginal => {
  const actual = await importOriginal<typeof import("../../../packages/engine/src/agent-api/app/frameLoop")>();
  return {
    ...actual,
    startProductionRender: (...args: unknown[]) => {
      const signal = args[13] as AbortSignal;
      mounts.signals.push(signal);
      mounts.options.push(args[3]);
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(Object.assign(new Error("mount aborted"), { name: "AbortError" })), { once: true });
      });
    }
  };
});

import { createAuraApp, primitives, scene } from "../../../packages/engine/src";
import { deferredRealApp, isDeferredFacade, loadFullAppRuntime } from "../_support/fullAppRuntime";

class FakeCanvas {
  width = 300; height = 150; style: Record<string, string> = {}; dataset: Record<string, string> = {}; parentElement = null;
  clientWidth = 64; clientHeight = 64;
  getBoundingClientRect() { return { width: 64, height: 64, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  addEventListener() {}
  removeEventListener() {}
}

beforeEach(() => {
  mounts.signals.length = 0;
  mounts.options.length = 0;
  mounts.forwarded.length = 0;
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  vi.stubGlobal("window", { innerWidth: 64, innerHeight: 64, location: { search: "", href: "http://localhost/" }, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => vi.unstubAllGlobals());

// Option validation and the pre-mount readiness states run first, while this file's runtime is still cold: every
// `createAuraApp` below them returns the lazily booting facade, which must answer exactly like the core app.
describe("option validation before canvas acquisition", () => {
  it.each(["", "   ", null, 42])("rejects invalid asset generations before acquiring a canvas: %s", (securityContext) => {
    const canvas = new FakeCanvas();
    const getContext = vi.spyOn(canvas, "getContext");
    expect(() => createAuraApp(canvas as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box()), autoStart: false,
      assets: { securityContext: securityContext as never }
    })).toThrow(/securityContext/);
    expect(getContext).not.toHaveBeenCalled();
    expect(mounts.signals).toHaveLength(0);
  });

  it("rejects invalid output policy before acquiring a canvas context or starting a mount", () => {
    const canvas = new FakeCanvas();
    const getContext = vi.spyOn(canvas, "getContext");
    expect(() => createAuraApp(canvas as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box()), autoStart: false,
      output: { alphaMode: "invalid" as never }
    })).toThrow(/Unsupported output alpha mode/);
    expect(getContext).not.toHaveBeenCalled();
    expect(mounts.signals).toHaveLength(0);
  });

  it("rejects an unknown tone-mapping name before acquiring a canvas", () => {
    const canvas = new FakeCanvas();
    const getContext = vi.spyOn(canvas, "getContext");
    expect(() => createAuraApp(canvas as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box()), autoStart: false,
      output: { toneMapping: "not-a-curve" as never }
    })).toThrow(/toneMapping/);
    expect(getContext).not.toHaveBeenCalled();
    expect(mounts.signals).toHaveLength(0);
  });
});

describe("pre-mount readiness of the lazily booting app", () => {
  it("settles superseded, cancelled and disposed waiters before the core app exists, then hands the rest to it", async () => {
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "first" })), autoStart: false, diagnostics: false
    });
    // Created in the same cold window and disposed before any boot can finish.
    const early = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "never-mounted" })), autoStart: false, diagnostics: false
    });
    expect(isDeferredFacade(app)).toBe(true);
    expect(isDeferredFacade(early)).toBe(true);
    expect(deferredRealApp(app)).toBeUndefined();
    const earlyReady = early.readiness();
    const earlyStrict = early.readyStrict();
    early.dispose();
    await expect(earlyReady).resolves.toEqual({ state: "disposed" });
    await expect(earlyStrict).rejects.toMatchObject({ code: "disposed" });
    await expect(early.ready()).resolves.toBeUndefined();

    const firstReady = app.readiness();
    // A scene replaced before the boot supersedes readiness asked for the replaced one; no mount has started.
    app.setScene(scene().add(primitives.box({ name: "second" })));
    await expect(firstReady).resolves.toEqual({ state: "superseded" });
    expect(mounts.signals).toHaveLength(0);
    // Caller cancellation is distinct from supersession.
    const caller = new AbortController();
    const cancelledReady = app.readiness({ signal: caller.signal });
    caller.abort();
    await expect(cancelledReady).resolves.toEqual({ state: "cancelled" });
    await expect(app.readiness({ signal: caller.signal })).resolves.toEqual({ state: "cancelled" });
    await expect(app.readyStrict({ signal: caller.signal })).rejects.toMatchObject({ name: "AbortError", code: "cancelled" });
    // A waiter registered before the boot is handed to the core app's mount of the current (second) scene.
    const pendingReady = app.readiness();
    await vi.waitFor(() => expect(mounts.signals).toHaveLength(1));
    expect(deferredRealApp(app)).toBeDefined();
    expect(mounts.signals[0]!.aborted).toBe(false);
    app.dispose();
    expect(mounts.signals[0]!.aborted).toBe(true);
    await expect(pendingReady).resolves.toMatchObject({ state: "disposed" });
    await expect(app.readiness()).resolves.toEqual({ state: "disposed" });
    await expect(app.readyStrict()).rejects.toMatchObject({ name: "AuraReadinessError", code: "disposed" });
  });
});

describe("mount request ownership", () => {
  // These assert the mount requests `createAuraApp` starts synchronously, which the core app does once the full
  // runtime is cached (the facade starts its mount after the asynchronous boot; covered above).
  beforeAll(() => loadFullAppRuntime());

  it("aborts superseded and disposed mounts while settling the matching readiness waiters", async () => {
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "first" })), autoStart: false, diagnostics: false
    });
    const firstReady = app.readiness();
    expect(mounts.signals).toHaveLength(1);
    expect(mounts.signals[0]!.aborted).toBe(false);
    app.setScene(scene().add(primitives.box({ name: "second" })));
    expect(mounts.signals).toHaveLength(2);
    expect(mounts.signals[0]!.aborted).toBe(true);
    expect(mounts.signals[1]!.aborted).toBe(false);
    await expect(firstReady).resolves.toMatchObject({ state: "superseded" });
    // Caller cancellation is distinct from supersession and leaves the mount running.
    const caller = new AbortController();
    const cancelledReady = app.readiness({ signal: caller.signal });
    caller.abort();
    await expect(cancelledReady).resolves.toEqual({ state: "cancelled" });
    await expect(app.readiness({ signal: caller.signal })).resolves.toEqual({ state: "cancelled" });
    expect(mounts.signals[1]!.aborted).toBe(false);
    const secondReady = app.readiness();
    app.dispose();
    expect(mounts.signals[1]!.aborted).toBe(true);
    await expect(secondReady).resolves.toMatchObject({ state: "disposed" });
    await Promise.resolve();
    expect(app.diagnostics().errors).not.toContain("mount aborted");
  });

  it("keeps the app's initial authentication generation through a scene remount", async () => {
    const assets = { securityContext: "account-a-session-1" };
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ name: "first" })), autoStart: false, assets
    });
    const firstReady = app.readiness();
    assets.securityContext = "account-b-session-2";
    app.setScene(scene().add(primitives.box({ name: "second" })));
    expect(mounts.options.map((options) => (options as { assets: { securityContext: string } }).assets.securityContext))
      .toEqual(["account-a-session-1", "account-a-session-1"]);
    expect(mounts.signals[0]?.aborted).toBe(true);
    await expect(firstReady).resolves.toMatchObject({ state: "superseded" });
    app.dispose();
    expect(mounts.signals[1]?.aborted).toBe(true);
  });

  it("forwards the active signal, decoder options and merged output through the actual frame loop", async () => {
    const { startProductionRender } = await vi.importActual<typeof import("../../../packages/engine/src/agent-api/app/frameLoop")>("../../../packages/engine/src/agent-api/app/frameLoop");
    const { createInitialDiagnostics } = await import("../../../packages/engine/src/agent-api/diagnostics");
    const snapshot = scene().add(primitives.box({ name: "forwarded" })).toJSON();
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const abort = new AbortController();
    const options = { scene: snapshot, autoStart: false, resize: false, assets: { securityContext: "account-a-session-1", decoders: { basePath: "/local-codecs/" } },
      renderer: { output: { alphaMode: "premultiplied" as const, inputAlphaMode: "premultiplied" as const, outputColorSpace: "srgb" as const } }, output: { outputColorSpace: "display-p3" as const } };
    const controller = await startProductionRender(canvas, snapshot, createInitialDiagnostics(snapshot, undefined), options,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, abort.signal);
    expect(mounts.forwarded).toHaveLength(1);
    expect(mounts.forwarded[0]![6]).toMatchObject({ output: { outputColorSpace: "display-p3", alphaMode: "premultiplied", inputAlphaMode: "premultiplied" } });
    expect(mounts.forwarded[0]![7]).toMatchObject({ request: { signal: abort.signal, securityContext: "account-a-session-1" }, assetOptions: options.assets });
    controller.dispose();
  });
});
