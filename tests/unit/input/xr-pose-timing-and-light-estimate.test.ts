/**
 * WP16 input timing and AR light estimation, with simulated sessions and frames
 * driving the real `createAuraXRRuntime`, input rig and scene helpers. Nothing
 * here ran on a headset or in a browser's WebXR implementation.
 */
import { describe, expect, it, vi } from "vitest";
import type { A3DXREventLike, A3DXRFrameLike, A3DXRSessionLike, WebXRFrameSample, WebXRLightSample } from "../../../packages/input/src/WebXRSessionController";
import { scene, xr } from "../../../packages/engine/src/public/index";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { createAuraXRRuntime } from "../../../packages/engine/src/agent-api/xr/xrRuntime";
import { createXRInputRig, XR_HAND_JOINT_NAMES } from "../../../packages/engine/src/agent-api/xr/XRInputRig";
import { attachXRSceneHelpers } from "../../../packages/engine/src/agent-api/xr/XRSceneHelpers";
import { attachXREstimatedLight, createXREstimatedLight, resolveXRLightEstimate } from "../../../packages/engine/src/agent-api/xr/XREstimatedLight";
import type { AuraXREventMap, AuraXRRuntime } from "../../../packages/engine/src/agent-api/xr/types";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";

const matrixAt = (x = 0): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
const transformAt = (x: number, y = 1, z = 0) => ({ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1], position: { x, y, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } });

class Target {
  readonly listeners = new Map<string, Set<(event: A3DXREventLike) => void>>();
  addEventListener(type: string, listener: (event: A3DXREventLike) => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: (event: A3DXREventLike) => void): void { this.listeners.get(type)?.delete(listener); }
  fire(type: string, event: A3DXREventLike = {}): void { for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event); }
}

/** A right hand whose thumb and index tips are `pinch` metres apart. */
class HandSource {
  readonly handedness = "right" as const;
  readonly targetRaySpace = { ray: true };
  readonly hand = new Map<string, unknown>(XR_HAND_JOINT_NAMES.map((name) => [name, { joint: name }]));
  pinch = 0.05;
  tracked = true;
}

class Session extends Target implements A3DXRSessionLike {
  readonly space = new Target();
  inputSources: HandSource[] = [];
  visibilityState = "visible";
  readonly enabledFeatures = ["hand-tracking", "light-estimation"];
  private readonly frames: Array<(time: number, frame: A3DXRFrameLike) => void> = [];
  readonly requestReferenceSpace = vi.fn(async () => this.space);
  readonly requestLightProbe = vi.fn(async () => ({}));
  readonly updateRenderState = vi.fn();
  readonly requestAnimationFrame = vi.fn((callback: (time: number, frame: A3DXRFrameLike) => void) => { this.frames.push(callback); return this.frames.length; });
  readonly cancelAnimationFrame = vi.fn();
  readonly end = vi.fn(async () => { this.fire("end"); });
  get pending(): number { return this.frames.length; }
  step(time: number): void {
    const callback = this.frames.shift();
    if (!callback) throw new Error("No XR frame scheduled");
    const sources = this.inputSources;
    const view = (eye: "left" | "right") => ({ eye, projectionMatrix: matrixAt(), transform: { matrix: matrixAt(), inverse: { matrix: matrixAt() } } });
    callback(time, {
      getPose: (space) => sources.some((source) => source.targetRaySpace === space && source.tracked) ? { transform: transformAt(0) } : null,
      getJointPose: (space) => {
        for (const source of sources) {
          if (!source.tracked) continue;
          const name = [...source.hand].find(([, jointSpace]) => jointSpace === space)?.[0];
          if (!name) continue;
          const x = name === "index-finger-tip" ? source.pinch : 0;
          return { transform: transformAt(x), radius: 0.01 };
        }
        return null;
      },
      getViewerPose: () => ({ transform: transformAt(0, 1.6), views: [view("left"), view("right")] }),
      getLightEstimate: () => ({ primaryLightDirection: { x: 0, y: 2, z: 0 }, primaryLightIntensity: { x: 3, y: 3, z: 3 } })
    });
  }
}

function setup() {
  const session = new Session();
  const order: string[] = [];
  class Layer {
    readonly framebuffer = {};
    readonly framebufferWidth = 100;
    readonly framebufferHeight = 50;
    getViewport() { return { x: 0, y: 0, width: 50, height: 50 }; }
  }
  const hooks: { onAdvance?: () => void } = {};
  const advanceFrame = vi.fn(() => { order.push("advance"); hooks.onAdvance?.(); });
  const renderFrame = vi.fn(() => { order.push("render"); });
  const runtime = createAuraXRRuntime({
    key: {},
    xr: { isSessionSupported: async () => true, requestSession: async () => session },
    getGL: () => ({ makeXRCompatible: async () => undefined }),
    layerConstructor: Layer,
    getDevice: () => ({ setExternalFramebuffer: () => undefined, setViewport: () => undefined, resetViewport: () => undefined }),
    getTime: () => 0,
    advanceFrame,
    renderFrame
  });
  runtime.on("pose", () => order.push("pose"));
  runtime.on("frame", () => order.push("frame"));
  const nodes = createAuraRuntimeNodeRegistry(scene().toJSON() as AuraSceneSnapshot);
  let time = 0;
  const frame = (): void => { time += 16; session.step(time); };
  return { session, runtime, nodes, order, hooks, advanceFrame, renderFrame, frame };
}

/** A minimal runtime that only emits what a test asks it to, like a runtime written before the "pose" event. */
function fakeRuntime() {
  const listeners = new Map<string, Set<(event: never) => void>>();
  const runtime = {
    on(type: string, listener: (event: never) => void) {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
      return () => { listeners.get(type)?.delete(listener); };
    }
  } as unknown as AuraXRRuntime;
  const emit = <K extends keyof AuraXREventMap>(type: K, event: AuraXREventMap[K]): void => {
    for (const listener of [...(listeners.get(type) ?? [])]) (listener as (value: AuraXREventMap[K]) => void)(event);
  };
  return { runtime, emit, count: (type: string) => listeners.get(type)?.size ?? 0 };
}

const lightSample = (light: WebXRLightSample | null): WebXRFrameSample =>
  ({ controllers: [], hands: [], planes: [], depth: [], light }) as unknown as WebXRFrameSample;
const provenance = {} as AuraXREventMap["frame"]["provenance"];

describe("xr pose timing (WP16 P0)", () => {
  it("emits pose after sampling and before simulation and both eyes, so the rig is current while the frame simulates", async () => {
    const { session, runtime, nodes, order, hooks, frame } = setup();
    const rig = createXRInputRig({ nodes, runtime, slots: 1 });
    const seenDuringSimulation: boolean[] = [];
    hooks.onAdvance = () => seenDuringSimulation.push(rig.slot(0).connected && rig.slot(0).handTracked);
    const poses: Array<AuraXREventMap["pose"]> = [];
    runtime.on("pose", (event) => poses.push(event));
    session.inputSources = [new HandSource()];
    await runtime.enter("immersive-vr");
    frame();
    expect(order).toEqual(["pose", "advance", "render", "render", "frame"]);
    expect(seenDuringSimulation).toEqual([true]);
    expect(poses).toHaveLength(1);
    expect(poses[0]!.time).toBe(16);
    expect(poses[0]!.sample).toBe(runtime.lastSample);
    await runtime.exit();
  });

  it("drops the rest of the frame when a pose listener resets the reference space", async () => {
    const { session, runtime, order, advanceFrame, renderFrame, frame } = setup();
    const off = runtime.on("pose", () => session.space.fire("reset"));
    await runtime.enter("immersive-vr");
    frame();
    expect(order).toEqual(["pose"]);
    expect(advanceFrame).not.toHaveBeenCalled();
    expect(renderFrame).not.toHaveBeenCalled();
    expect(runtime.lastSample).toBeNull();
    off();
    frame();
    expect(order).toEqual(["pose", "pose", "advance", "render", "render", "frame"]);
    await runtime.exit();
  });
});

describe("xr input rig invalidation (WP16 P0)", () => {
  it("ends an active pinch and drops joint radii on reference-space reset", async () => {
    const { session, runtime, nodes, frame } = setup();
    const rig = createXRInputRig({ nodes, runtime, slots: 1, pinchDistance: 0.015 });
    const source = new HandSource();
    session.inputSources = [source];
    const events: string[] = [];
    rig.slot(0).on("pinchstart", () => events.push("start"));
    rig.slot(0).on("pinchend", () => events.push("end"));
    await runtime.enter("immersive-vr");
    source.pinch = 0.01;
    frame();
    expect([events, rig.slot(0).pinching, rig.slot(0).jointRadius("wrist")]).toEqual([["start"], true, 0.01]);

    session.space.fire("reset");
    expect([events, rig.slot(0).pinching, rig.slot(0).jointRadius("wrist")]).toEqual([["start", "end"], false, 0]);
    expect([rig.slot(0).hand.visible, rig.slot(0).targetRay.visible]).toEqual([false, false]);
    expect(rig.slot(0).connected).toBe(true);

    frame(); // tracking resumes in the new space: a fresh pinch, not a continuation
    expect([events, rig.slot(0).pinching, rig.slot(0).hand.visible]).toEqual([["start", "end", "start"], true, true]);
    await runtime.exit();
  });

  it("hides sources and ends a pinch when the session becomes hidden, keeping the source-to-slot assignment", async () => {
    const { session, runtime, nodes, frame } = setup();
    const rig = createXRInputRig({ nodes, runtime, slots: 2, pinchDistance: 0.015 });
    const source = new HandSource();
    session.inputSources = [source];
    const ends = vi.fn();
    rig.slot(0).on("pinchend", ends);
    await runtime.enter("immersive-vr");
    source.pinch = 0.01;
    frame();
    expect(rig.slot(0).pinching).toBe(true);
    const sourceId = rig.slot(0).controller?.id;
    expect(sourceId).toBeTypeOf("number");

    session.visibilityState = "visible-blurred";
    session.fire("visibilitychange");
    expect(rig.slot(0).pinching).toBe(true);

    session.visibilityState = "hidden";
    session.fire("visibilitychange");
    expect(ends).toHaveBeenCalledOnce();
    expect([rig.slot(0).pinching, rig.slot(0).hand.visible, rig.slot(0).targetRay.visible]).toEqual([false, false, false]);
    expect([rig.slot(0).connected, rig.slot(0).controller?.id, rig.slot(1).connected]).toEqual([true, sourceId, false]);

    session.visibilityState = "visible";
    session.fire("visibilitychange");
    frame();
    expect([rig.slot(0).controller?.id, rig.slot(0).hand.visible, rig.slot(1).connected]).toEqual([sourceId, true, false]);
    await runtime.exit();
  });
});

describe("xr scene helpers on the pose event", () => {
  it("updates once per sample whether the runtime emits pose and frame or only frame", () => {
    const { runtime, emit, count } = fakeRuntime();
    const onLight = vi.fn();
    const helpers = attachXRSceneHelpers(runtime, { onLight });
    const a = lightSample({ direction: null, intensity: [1, 1, 1], sphericalHarmonics: [] });
    emit("pose", { time: 1, sample: a, provenance });
    emit("frame", { time: 1, sample: a, provenance } as AuraXREventMap["frame"]);
    expect(onLight).toHaveBeenCalledTimes(1);
    const b = lightSample(null);
    emit("frame", { time: 2, sample: b, provenance } as AuraXREventMap["frame"]);
    expect(onLight).toHaveBeenCalledTimes(2);
    emit("frame", { time: 3, sample: b, provenance } as AuraXREventMap["frame"]);
    expect(onLight).toHaveBeenCalledTimes(3);

    emit("visibilitychange", { visibilityState: "hidden" });
    expect(onLight).toHaveBeenLastCalledWith(null);
    helpers.dispose();
    expect([count("pose"), count("frame"), count("reset"), count("sessionend"), count("visibilitychange")]).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("xr estimated light (three XREstimatedLight)", () => {
  it("converts the estimate: aim opposite the light direction, intensity is the brightest channel, colour keeps the hue", () => {
    const estimate = resolveXRLightEstimate({ direction: [0, 2, 0], intensity: [4, 2, 0], sphericalHarmonics: [1, 1, 1, ...new Array(24).fill(0)] });
    expect(estimate?.direction).toEqual([0, -1, 0]);
    expect(estimate?.intensity).toBe(4);
    expect(estimate?.color).toBe("#ffbc00"); // linear 0.5 encodes to sRGB 188
    expect(estimate?.ambientIntensity).toBe(1);
    expect(estimate?.ambientColor).toBe("#f2f2f2"); // linear 0.886227
    expect(estimate?.sphericalHarmonics).toHaveLength(27);

    const dim = resolveXRLightEstimate({ direction: null, intensity: [0.2, 0.2, 0.2], sphericalHarmonics: [] });
    expect([dim?.intensity, dim?.direction, dim?.ambientColor]).toEqual([1, null, null]);
    expect(resolveXRLightEstimate({ direction: [0, 0, 0], intensity: [Number.NaN, -1, 1], sphericalHarmonics: [] })).toMatchObject({ direction: null, color: "#0000ff" });
    expect(resolveXRLightEstimate({ direction: [0, 1, 0], intensity: null, sphericalHarmonics: [] })).toBeNull();
  });

  it("writes the estimate to the targets and restores the authored values once when it is lost", () => {
    const sun = { setLight: vi.fn() };
    const sky = { setLight: vi.fn() };
    const started = vi.fn();
    const ended = vi.fn();
    const light = createXREstimatedLight({
      directional: sun, ambient: sky, onEstimationStart: started, onEstimationEnd: ended,
      authored: { directional: { intensity: 1, color: "#ffffff", direction: [0, -1, -1] }, ambient: { intensity: 0.3 } }
    });
    light.update(null);
    expect([sun.setLight.mock.calls.length, ended.mock.calls.length]).toEqual([0, 0]);

    light.update({ direction: [0, 1, 0], intensity: [2, 2, 2], sphericalHarmonics: [0.5, 0.5, 0.5] });
    light.update({ direction: [1, 0, 0], intensity: [3, 3, 3], sphericalHarmonics: [0.5, 0.5, 0.5] });
    expect(light.estimating).toBe(true);
    expect(started).toHaveBeenCalledOnce();
    expect(sun.setLight).toHaveBeenLastCalledWith({ intensity: 3, color: "#ffffff", direction: [-1, 0, 0] });
    expect(sky.setLight).toHaveBeenLastCalledWith({ intensity: 1, color: "#b2b2b2" });

    light.update(null);
    light.update(null);
    expect(light.estimating).toBe(false);
    expect(ended).toHaveBeenCalledOnce();
    expect(sun.setLight).toHaveBeenLastCalledWith({ intensity: 1, color: "#ffffff", direction: [0, -1, -1] });
    expect(sky.setLight).toHaveBeenLastCalledWith({ intensity: 0.3 });

    light.update({ direction: null, intensity: [1, 1, 1], sphericalHarmonics: [] });
    light.dispose();
    expect(ended).toHaveBeenCalledTimes(2);
    const calls = sun.setLight.mock.calls.length;
    light.update({ direction: null, intensity: [1, 1, 1], sphericalHarmonics: [] });
    expect(sun.setLight).toHaveBeenCalledTimes(calls);
  });

  it("follows the runtime: estimates from real frames and restores on reset, hidden visibility and session end", async () => {
    const { session, runtime, frame } = setup();
    const sun = { setLight: vi.fn() };
    const authored = { intensity: 1, color: "#ffffff" };
    const light = attachXREstimatedLight(runtime, { directional: sun, authored: { directional: authored } });
    expect(xr.attachEstimatedLight).toBe(attachXREstimatedLight);
    expect(xr.createEstimatedLight).toBe(createXREstimatedLight);
    await runtime.enter("immersive-ar", { lightEstimation: true });
    frame();
    expect(sun.setLight).toHaveBeenCalledTimes(1);
    expect(sun.setLight).toHaveBeenLastCalledWith({ intensity: 3, color: "#ffffff", direction: [0, -1, 0] });

    session.space.fire("reset");
    expect([light.estimating, sun.setLight.mock.lastCall?.[0]]).toEqual([false, authored]);
    frame();
    session.visibilityState = "hidden";
    session.fire("visibilitychange");
    expect([light.estimating, sun.setLight.mock.lastCall?.[0]]).toEqual([false, authored]);
    session.visibilityState = "visible";
    frame();
    expect(light.estimating).toBe(true);
    await runtime.exit();
    expect([light.estimating, sun.setLight.mock.lastCall?.[0]]).toEqual([false, authored]);
    light.dispose();
  });
});
