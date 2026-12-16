import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HOT_STATE_STORE_SYMBOL,
  PRESENTATION_ACTIVITY_EVENT,
  createHotState,
  createPresentationMode,
  emitAiActivity,
  preserveHotState,
  shouldEnablePresentationMode,
  type PresentationCameraPose,
  type ViteHotContext
} from "@aura3d/engine/game";

function makeMockPresentationApp() {
  const frameCallbacks = new Set<(frame: { dt: number }) => void>();
  const canvas = new EventTarget();
  const poses: Array<{ position: readonly [number, number, number]; target: readonly [number, number, number]; fov?: number }> = [];
  const app = {
    canvas,
    camera: {
      setPose: vi.fn((pose: { position: readonly [number, number, number]; target: readonly [number, number, number]; fov?: number }) => {
        poses.push(pose);
      })
    },
    onFrame: (cb: (frame: { dt: number }) => void) => {
      frameCallbacks.add(cb);
      return () => {
        frameCallbacks.delete(cb);
      };
    }
  };
  const tick = (dt = 1 / 60) => {
    for (const cb of [...frameCallbacks]) cb({ dt });
  };
  return { app, canvas, poses, tick, frameCallbacks };
}

class FakeElement extends EventTarget {
  public readonly tagName: string;
  public readonly children: FakeElement[] = [];
  public parentElement: FakeElement | null = null;
  public style: Record<string, string> = { cssText: "", display: "" };
  public dataset: Record<string, string> = {};
  public attributes = new Map<string, string>();
  public type = "";
  private _textContent = "";

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }

  get textContent(): string {
    return this._textContent;
  }

  set textContent(value: string) {
    this._textContent = value;
    if (value === "") this.children.length = 0;
  }

  appendChild<T extends FakeElement>(child: T): T {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  removeChild<T extends FakeElement>(child: T): T {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    child.parentElement = null;
    return child;
  }

  remove(): void {
    this.parentElement?.removeChild(this);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  collectText(): string {
    const nested = this.children.map((c) => c.collectText()).join(" ");
    return `${this._textContent} ${nested}`.trim();
  }
}

function createFakeHmr(initialData: Record<string, unknown> = {}) {
  const disposeCallbacks: Array<(data: Record<string, unknown>) => void> = [];
  const hot: ViteHotContext = {
    data: initialData,
    dispose(cb) {
      disposeCallbacks.push(cb);
    }
  };
  const triggerReload = () => {
    const nextData: Record<string, unknown> = {};
    for (const cb of disposeCallbacks) cb(nextData);
    return createFakeHmr(nextData);
  };
  return { hot, triggerReload };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  const root = globalThis as Record<PropertyKey, unknown>;
  const store = root[HOT_STATE_STORE_SYMBOL];
  if (store instanceof Map) store.clear();
});

describe("shouldEnablePresentationMode", () => {
  it("enables presentation mode for ?present=1 and ?presentation=true", () => {
    expect(shouldEnablePresentationMode("https://aura3d.auraone.ai/apps/relay-workcell/?present=1")).toBe(true);
    expect(shouldEnablePresentationMode("https://aura3d.auraone.ai/apps/relay-workcell/?presentation=true")).toBe(true);
    expect(shouldEnablePresentationMode("?present=1")).toBe(true);
    expect(shouldEnablePresentationMode("?foo=bar&presentation=TRUE")).toBe(true);
    expect(shouldEnablePresentationMode(new URL("https://example.test/?present=1"))).toBe(true);

    expect(shouldEnablePresentationMode("https://aura3d.auraone.ai/apps/relay-workcell/")).toBe(false);
    expect(shouldEnablePresentationMode("?present=0")).toBe(false);
    expect(shouldEnablePresentationMode("?presentation=false")).toBe(false);
    expect(shouldEnablePresentationMode("")).toBe(false);
  });

  it("reads location.href when called without arguments", () => {
    vi.stubGlobal("location", { href: "https://aura3d.auraone.ai/?present=1" });
    expect(shouldEnablePresentationMode()).toBe(true);

    vi.stubGlobal("location", { href: "https://aura3d.auraone.ai/" });
    expect(shouldEnablePresentationMode()).toBe(false);
  });
});

describe("createPresentationMode", () => {
  it("drives smooth orbit math via app.camera.setPose and supports custom onPose", () => {
    const h = makeMockPresentationApp();
    const pres = createPresentationMode(h.app, {
      target: [1, 0.5, -2],
      radius: 3,
      height: 1.5,
      fov: 40,
      speedRadPerSec: 0.5,
      elevationAmplitude: 0.2,
      initialYaw: 0,
      showFeed: false
    });

    expect(pres.isOrbiting()).toBe(true);
    h.tick(0.2);
    expect(h.poses).toHaveLength(1);
    const first = h.poses[0]!;
    expect(first.target).toEqual([1, 0.5, -2]);
    expect(first.fov).toBe(40);
    // Horizontal distance from target must equal radius = 3.
    const distXZ = Math.hypot(first.position[0] - 1, first.position[2] - -2);
    expect(distXZ).toBeCloseTo(3, 6);
    // Vertical coordinate stays within target.y + height ± elevationAmplitude.
    expect(Math.abs(first.position[1] - (0.5 + 1.5))).toBeLessThanOrEqual(0.2 + 1e-6);

    h.tick(0.2);
    expect(h.poses).toHaveLength(2);
    expect(h.poses[1]!.position[0]).not.toBeCloseTo(first.position[0], 4);
    pres.dispose();

    // Custom onPose overrides app.camera.setPose.
    const customPoses: PresentationCameraPose[] = [];
    const h2 = makeMockPresentationApp();
    const pres2 = createPresentationMode(h2.app, {
      target: [0, 0, 0],
      radius: 5,
      height: 2,
      speedRadPerSec: 1,
      elevationAmplitude: 0,
      initialYaw: 0,
      showFeed: false,
      onPose: (pose) => customPoses.push(pose)
    });
    h2.tick(0.25);
    expect(h2.app.camera.setPose).not.toHaveBeenCalled();
    expect(customPoses).toHaveLength(1);
    expect(customPoses[0]!.yaw).toBeCloseTo(0.25, 6);
    expect(customPoses[0]!.position[0]).toBeCloseTo(Math.sin(0.25) * 5, 6);
    expect(customPoses[0]!.position[1]).toBeCloseTo(2, 6);
    expect(customPoses[0]!.position[2]).toBeCloseTo(Math.cos(0.25) * 5, 6);
    expect(customPoses[0]!.pitch).toBeLessThan(0);
    pres2.dispose();
  });

  it("pauses immediately on pointerdown/wheel/keydown and auto-resumes after idle timeout", () => {
    let clockMs = 1000;
    const win = new EventTarget();
    vi.stubGlobal("window", win);

    const h = makeMockPresentationApp();
    const pres = createPresentationMode(h.app, {
      autoResumeIdleMs: 4000,
      showFeed: false,
      now: () => clockMs
    });

    h.tick(0.1);
    expect(h.poses).toHaveLength(1);
    expect(pres.isOrbiting()).toBe(true);

    // User pointerdown pauses orbit immediately.
    h.canvas.dispatchEvent(new Event("pointerdown"));
    expect(pres.isOrbiting()).toBe(false);
    h.tick(0.1);
    expect(h.poses).toHaveLength(1);

    // Still paused at 3999ms; another wheel resets idle timer.
    clockMs += 3000;
    h.canvas.dispatchEvent(new Event("wheel"));
    clockMs += 2000;
    expect(pres.isOrbiting()).toBe(false);
    h.tick(0.1);
    expect(h.poses).toHaveLength(1);

    // After 4000ms from last interaction, orbit auto-resumes cleanly.
    clockMs += 2000;
    expect(pres.isOrbiting()).toBe(true);
    h.tick(0.1);
    expect(h.poses).toHaveLength(2);

    // Keydown on window also pauses.
    win.dispatchEvent(new Event("keydown"));
    expect(pres.isOrbiting()).toBe(false);

    // Manual pause stays paused even past autoResumeIdleMs until resume/toggle.
    pres.pause();
    clockMs += 10000;
    expect(pres.isOrbiting()).toBe(false);
    pres.toggle();
    expect(pres.isOrbiting()).toBe(true);
    pres.toggle();
    expect(pres.isOrbiting()).toBe(false);
    pres.resume();
    expect(pres.isOrbiting()).toBe(true);

    pres.dispose();
    expect(pres.isOrbiting()).toBe(false);
    expect(h.frameCallbacks.size).toBe(0);
  });

  it("caps activity feed, receives aura3d:ai-activity CustomEvent via emitAiActivity, and renders/cleans up HUD", () => {
    const win = new EventTarget();
    const body = new FakeElement("body");
    const fakeDoc = {
      body,
      createElement: (tag: string) => new FakeElement(tag)
    };
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", fakeDoc);

    const h = makeMockPresentationApp();
    const pres = createPresentationMode(h.app, {
      title: "Workcell Live",
      badge: "LIVE · AI BUILD",
      maxFeedItems: 3,
      showFeed: true
    });

    expect(body.children).toHaveLength(1);
    const hud = body.children[0]!;
    expect(hud.dataset.auraPresentationHud).toBe("true");
    expect(hud.collectText()).toContain("Workcell Live");

    pres.pushActivity({ tool: "aura.scene.check", summary: "PASS", status: "pass", durationMs: 22 });
    pres.pushActivity({ tool: "aura.material.preview", summary: "3 lights PASS", status: "pass" });
    emitAiActivity({ agent: "builder", tool: "aura.playtest", summary: "60 FPS", status: "running", durationMs: 120 });
    emitAiActivity({ tool: "aura.deploy", summary: "Cloudflare Pages LIVE", status: "pass" });

    // Malformed CustomEvent detail is ignored safely.
    win.dispatchEvent(new CustomEvent(PRESENTATION_ACTIVITY_EVENT, { detail: { bogus: true } }));

    const list = pres.getActivities();
    expect(list).toHaveLength(3);
    expect(list.map((a) => a.tool)).toEqual(["aura.material.preview", "aura.playtest", "aura.deploy"]);
    expect(hud.collectText()).toContain("aura.deploy");
    expect(hud.collectText()).not.toContain("aura.scene.check");

    pres.setFeedVisible(false);
    expect(hud.style.display).toBe("none");
    pres.setFeedVisible(true);
    expect(hud.style.display).toBe("");

    pres.dispose();
    expect(body.children).toHaveLength(0);
    // Dispatched activity after dispose is ignored.
    emitAiActivity({ tool: "after.dispose", summary: "ignored" });
    expect(pres.getActivities()).toHaveLength(3);
  });
});

describe("createHotState and preserveHotState across simulated Vite HMR reloads", () => {
  it("persists state and increments version across simulated Vite HMR reloads", () => {
    const first = createFakeHmr();
    const s0 = createHotState("camera-rig", { yaw: 0, zoom: 4, label: "hero" }, first.hot);
    expect(s0.version).toBe(0);
    expect(s0.get()).toEqual({ yaw: 0, zoom: 4, label: "hero" });

    s0.patch({ yaw: 1.25 });
    expect(s0.get()).toEqual({ yaw: 1.25, zoom: 4, label: "hero" });
    s0.set((prev) => ({ ...prev, zoom: prev.zoom + 1 }));
    expect(s0.get()).toEqual({ yaw: 1.25, zoom: 5, label: "hero" });

    // Simulate Vite HMR reload #1.
    const second = first.triggerReload();
    const s1 = createHotState("camera-rig", { yaw: 0, zoom: 4, label: "hero" }, second.hot);
    expect(s1.version).toBe(1);
    expect(s1.get()).toEqual({ yaw: 1.25, zoom: 5, label: "hero" });

    // Simulate Vite HMR reload #2.
    const third = second.triggerReload();
    const s2 = createHotState("camera-rig", { yaw: 0, zoom: 4, label: "hero" }, third.hot);
    expect(s2.version).toBe(2);
    expect(s2.get()).toEqual({ yaw: 1.25, zoom: 5, label: "hero" });

    // reset() restores initial state cleanly.
    expect(s2.reset()).toEqual({ yaw: 0, zoom: 4, label: "hero" });

    // clear() purges hot.data and global Symbol store so next load starts fresh at version 0.
    s2.clear();
    const fourth = third.triggerReload();
    const s3 = createHotState("camera-rig", { yaw: 0, zoom: 4, label: "hero" }, fourth.hot);
    expect(s3.version).toBe(0);
    expect(s3.get()).toEqual({ yaw: 0, zoom: 4, label: "hero" });
  });

  it("falls back to global Symbol.for('aura3d.hotState.v1') when hot context is omitted", () => {
    const a = createHotState("global-only", { count: 1 });
    expect(a.version).toBe(0);
    a.set({ count: 9 });

    const b = createHotState("global-only", { count: 1 });
    expect(b.version).toBe(1);
    expect(b.get()).toEqual({ count: 9 });
    b.clear();
  });

  it("preserves and restores arbitrary module state via preserveHotState across HMR reloads", () => {
    // Production / no-HMR case is a clean no-op.
    const noopRestore = vi.fn();
    const noHot = preserveHotState(undefined, "no-hot-key", () => ({ a: 1 }), noopRestore);
    expect(noHot.restored).toBe(false);
    expect(noHot.state).toBeUndefined();
    expect(noopRestore).not.toHaveBeenCalled();

    // Cold load under Vite HMR.
    let liveState = { pick: [-0.45, 0.095, 0.48], cycleCount: 0 };
    const hmr1 = createFakeHmr();
    const restore1 = vi.fn((saved: typeof liveState) => {
      liveState = saved;
    });
    const handle1 = preserveHotState(hmr1.hot, "workcell", () => ({ ...liveState }), restore1);
    expect(handle1.restored).toBe(false);
    expect(restore1).not.toHaveBeenCalled();

    // User edits live workcell coordinates before saving a shader/script edit.
    liveState.pick = [-0.25, 0.095, 0.6];
    liveState.cycleCount = 4;

    // Simulate HMR reload -> restore2 runs with the exact captured state.
    const hmr2 = hmr1.triggerReload();
    let nextModuleState = { pick: [-0.45, 0.095, 0.48], cycleCount: 0 };
    const restore2 = vi.fn((saved: typeof nextModuleState) => {
      nextModuleState = saved;
    });
    const handle2 = preserveHotState(hmr2.hot, "workcell", () => ({ ...nextModuleState }), restore2);
    expect(handle2.restored).toBe(true);
    expect(handle2.state).toEqual({ pick: [-0.25, 0.095, 0.6], cycleCount: 4 });
    expect(restore2).toHaveBeenCalledTimes(1);
    expect(nextModuleState).toEqual({ pick: [-0.25, 0.095, 0.6], cycleCount: 4 });

    // clear() prevents stale restoration on the next reload.
    handle2.clear();
    const hmr3 = hmr2.triggerReload();
    const restore3 = vi.fn();
    const handle3 = preserveHotState(hmr3.hot, "workcell", () => ({ pick: [0, 0, 0], cycleCount: 0 }), restore3);
    expect(handle3.restored).toBe(false);
    expect(restore3).not.toHaveBeenCalled();
  });
});
