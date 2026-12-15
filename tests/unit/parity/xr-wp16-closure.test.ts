import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuraRuntimeNodeRegistry, runtimeNodeQueryState } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { defineAuraAssets } from "../../../packages/engine/src/agent-api/nodes/assets";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { createXRCompositionLayers } from "../../../packages/engine/src/agent-api/xr/XRCompositionLayers";
import { openXRDevicePresentation } from "../../../packages/engine/src/agent-api/xr/XRDevicePresentation";
import { attachXREstimatedLight } from "../../../packages/engine/src/agent-api/xr/XREstimatedLight";
import { nearestHandHit } from "../../../packages/engine/src/agent-api/xr/XRHandPointer";
import { resolveXRHandSkinPose } from "../../../packages/engine/src/agent-api/xr/XRHandSkin";
import { createXRInputRig, XR_HAND_JOINT_NAMES } from "../../../packages/engine/src/agent-api/xr/XRInputRig";
import { attachXRPlaneMeshes } from "../../../packages/engine/src/agent-api/xr/XRPlaneMeshes";
import { quaternionFromMatrix, quaternionToEuler } from "../../../packages/engine/src/agent-api/xr/XRSceneHelpers";
import { createXRButton, type AuraXRButtonElementLike } from "../../../packages/engine/src/agent-api/xr/xrButton";
import { createXRDepthOcclusion } from "../../../packages/engine/src/agent-api/xr/xrDepth";
import { createAuraXRRuntime } from "../../../packages/engine/src/agent-api/xr/xrRuntime";
import type { AuraXRDeviceBridge, AuraXRRuntime, AuraXREventMap } from "../../../packages/engine/src/agent-api/xr/types";
import {
  WebXRSessionController,
  type A3DXREventLike,
  type A3DXRFrameLike,
  type A3DXRInputSourceLike,
  type A3DXRReferenceSpaceLike,
  type A3DXRReferenceSpaceType,
  type A3DXRSessionLike,
  type A3DXRTransformLike,
  type WebXRHandSample,
  type WebXRPlaneSample
} from "../../../packages/input/src/WebXRSessionController";

afterEach(() => { vi.unstubAllGlobals(); });

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const PROJ = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1.02, -1, 0, 0, -0.2, 0];

function eulerZYXToMatrix(rx: number, ry: number, rz: number): number[] {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  // Column-major R = Rz * Ry * Rx (matches sceneGraph.ts)
  return [
    cz * cy, sz * cy, -sy, 0,
    cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx, 0,
    cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx, 0,
    0, 0, 0, 1
  ];
}

function triangleAreaXZ(positions: ArrayLike<number>, indices: ArrayLike<number>): number {
  let area = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
    const ux = positions[b]! - positions[a]!, uz = positions[b + 2]! - positions[a + 2]!;
    const vx = positions[c]! - positions[a]!, vz = positions[c + 2]! - positions[a + 2]!;
    area += 0.5 * Math.abs(ux * vz - uz * vx);
  }
  return area;
}

function fakeEmitterRuntime() {
  const listeners = new Map<keyof AuraXREventMap, Set<(payload: never) => void>>();
  const runtime = {
    isPresenting: true,
    mode: "immersive-ar",
    lastSample: null,
    isSupported: async () => true,
    enter: async () => ({ supported: true, started: true, mode: "immersive-ar", warnings: [], provenance: "injected" }),
    attach: async () => ({ supported: true, started: true, mode: "immersive-ar", warnings: [], provenance: "injected" }),
    layers: null,
    views: [],
    currentView: null,
    setViewOptions() {},
    setClipRange: async () => {},
    pulse: async () => 0,
    canPresent: () => true,
    exit: async () => {},
    dispose() {},
    on<K extends keyof AuraXREventMap>(event: K, listener: (payload: AuraXREventMap[K]) => void) {
      let set = listeners.get(event);
      if (!set) { set = new Set(); listeners.set(event, set); }
      set.add(listener as (payload: never) => void);
      return () => { set!.delete(listener as (payload: never) => void); };
    }
  } as unknown as AuraXRRuntime;
  const emit = <K extends keyof AuraXREventMap>(event: K, payload: AuraXREventMap[K]) => {
    for (const fn of listeners.get(event) ?? []) (fn as (value: AuraXREventMap[K]) => void)(payload);
  };
  return { runtime, emit };
}

function makeFakeSession(options: {
  supportedSpaces?: readonly A3DXRReferenceSpaceType[];
  views?: readonly { eye?: "left" | "right" | "none"; transform?: { matrix: number[] }; projectionMatrix?: number[] }[];
  endDelayMs?: number;
} = {}) {
  const listeners = new Map<string, Set<(event: A3DXREventLike) => void>>();
  const refListeners = new Map<string, Set<(event: A3DXREventLike) => void>>();
  const rafQueue: Array<(time: number, frame: A3DXRFrameLike) => void> = [];
  const spaces = new Set<A3DXRReferenceSpaceType>(options.supportedSpaces ?? ["viewer", "local", "local-floor", "bounded-floor", "unbounded"]);
  let ended = false;
  let renderState: NonNullable<A3DXRSessionLike["renderState"]> = {};
  const refSpace: A3DXRReferenceSpaceLike = {
    addEventListener(type: string, fn: (event: A3DXREventLike) => void) {
      let set = refListeners.get(type);
      if (!set) { set = new Set(); refListeners.set(type, set); }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event: A3DXREventLike) => void) { refListeners.get(type)?.delete(fn); }
  };
  const session: Omit<A3DXRSessionLike, "inputSources"> & {
    inputSources: A3DXRInputSourceLike[];
    visibilityState: "visible" | "visible-blurred" | "hidden";
    emit(type: string, payload?: A3DXREventLike): void;
    emitReset(transform?: A3DXRTransformLike): void;
    step(time: number, overrideViews?: typeof options.views): void;
  } = {
    visibilityState: "visible",
    inputSources: [],
    get renderState() { return renderState; },
    enabledFeatures: new Set(["local-floor", "layers", "webgpu", "plane-detection", "anchors", "depth-sensing", "light-estimation"]),
    depthUsage: "gpu-optimized",
    async requestReferenceSpace(type: A3DXRReferenceSpaceType) {
      if (!spaces.has(type)) throw new Error(`Unsupported reference space ${type}`);
      return refSpace;
    },
    async updateRenderState(state: unknown) {
      renderState = { ...renderState, ...(state as Record<string, unknown>) };
    },
    requestAnimationFrame(cb: (time: number, frame: A3DXRFrameLike) => void) {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    cancelAnimationFrame() {},
    addEventListener(type: string, fn: (event: A3DXREventLike) => void) {
      let set = listeners.get(type);
      if (!set) { set = new Set(); listeners.set(type, set); }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event: A3DXREventLike) => void) { listeners.get(type)?.delete(fn); },
    async end() {
      if (ended) return;
      if (options.endDelayMs) await new Promise((resolve) => setTimeout(resolve, options.endDelayMs));
      ended = true;
      session.emit("end");
    },
    emit(type: string, payload: A3DXREventLike = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(payload);
    },
    emitReset(transform?: A3DXRTransformLike) {
      for (const fn of [...(refListeners.get("reset") ?? [])]) fn({ transform });
    },
    step(time: number, overrideViews = options.views) {
      const cb = rafQueue.shift();
      if (!cb) throw new Error("No queued XR animation frame");
      const views = (overrideViews ?? [
        { eye: "left" as const, transform: { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.032, 1.6, 0, 1] }, projectionMatrix: PROJ },
        { eye: "right" as const, transform: { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.032, 1.6, 0, 1] }, projectionMatrix: PROJ }
      ]).map((v) => ({
        eye: v.eye ?? ("none" as const),
        transform: v.transform ?? { matrix: IDENTITY },
        projectionMatrix: v.projectionMatrix ?? PROJ
      }));
      const frame: A3DXRFrameLike & { session: A3DXRSessionLike } = {
        session,
        getViewerPose: () => ({
          transform: { position: { x: 0, y: 1.6, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, matrix: IDENTITY },
          views
        }),
        getPose: () => ({ transform: { matrix: IDENTITY } })
      };
      cb(time, frame);
    }
  };
  return session;
}

describe("WP16 XR closure — math, planes, hand pointers, skins & controller retry", () => {
  it("converts 2-axis, 3-axis, gimbal-lock and unnormalized quaternions with exact ZYX scene-graph parity", () => {
    const angles: readonly [number, number, number][] = [
      [0.35, 0.78, -0.52],
      [-0.6, 1.05, 0.44],
      [0.4, Math.PI / 2, -0.3],
      [-0.25, -Math.PI / 2, 0.7],
      [0, Math.PI / 3, Math.PI / 4]
    ];
    for (const [rx, ry, rz] of angles) {
      const expected = eulerZYXToMatrix(rx, ry, rz);
      const q = quaternionFromMatrix(expected);
      const [ex, ey, ez] = quaternionToEuler(q);
      const reconstructed = eulerZYXToMatrix(ex, ey, ez);
      for (let i = 0; i < 16; i++) expect(reconstructed[i]).toBeCloseTo(expected[i]!, 5);
    }
    // Unnormalized quaternion: 90 deg about +Z scaled by 4.
    const [ux, uy, uz] = quaternionToEuler([0, 0, 2 * Math.SQRT2, 2 * Math.SQRT2]);
    expect(ux).toBeCloseTo(0, 5);
    expect(uy).toBeCloseTo(0, 5);
    expect(uz).toBeCloseTo(Math.PI / 2, 5);
  });

  it("triangulates concave L-shaped planes (CW/CCW + closing vertex), rejects degenerate bounds and cleans up on reset", () => {
    const nodes = createAuraRuntimeNodeRegistry(scene().toJSON());
    const { runtime, emit } = fakeEmitterRuntime();
    const helper = attachXRPlaneMeshes(runtime, { nodes });
    const lPolygonCCW: WebXRPlaneSample["polygon"] = [
      [0, 0, 0], [1, 0, 0], [1, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, -1], [0, 0, -1], [0, 0, 0]
    ];
    const tiltedWall = eulerZYXToMatrix(0.35, 0.9, -0.25);
    tiltedWall[12] = 1.2; tiltedWall[13] = 0.8; tiltedWall[14] = -2.4;
    const baseSample = new WebXRSessionController().sampleFrame();
    const plane: WebXRPlaneSample = {
      id: 7, orientation: "vertical", semanticLabel: "wall", lastChangedTime: 100,
      matrix: tiltedWall, polygon: lPolygonCCW
    };
    emit("pose", { time: 16, provenance: "injected", sample: { ...baseSample, planes: [plane] }, createAnchor: async () => ({ id: 1, matrix: null, delete() {} }) });
    const handle = nodes.require("xr-plane/7");
    expect(handle.visible).toBe(true);
    expect(handle.position).toEqual([1.2, 0.8, -2.4]);
    const spec = runtimeNodeQueryState(handle)?.node as { geometry?: { positions: Float32Array; indices: Uint32Array } };
    const area = triangleAreaXZ(spec.geometry!.positions, spec.geometry!.indices);
    expect(Math.abs(area - 0.75) / 0.75).toBeLessThan(0.01);
    const rot = handle.rotation;
    const rebuilt = eulerZYXToMatrix(rot[0], rot[1], rot[2]);
    for (let i = 0; i < 12; i++) expect(rebuilt[i]).toBeCloseTo(tiltedWall[i]!, 5);

    // Revised polygon becomes degenerate -> node hides instead of throwing.
    emit("pose", {
      time: 32,
      provenance: "injected",
      sample: { ...baseSample, planes: [{ ...plane, lastChangedTime: 200, polygon: [[0, 0, 0], [0, 0, 0], [0, 0, 0]] }] },
      createAnchor: async () => ({ id: 1, matrix: null, delete() {} })
    });
    expect(handle.visible).toBe(false);

    // Reference-space reset removes all plane nodes.
    emit("reset", {});
    expect(nodes.get("xr-plane/7")).toBeUndefined();
    helper.dispose();

    // Bounds mode rejects collinear zero-area polygon and builds exact 1 m^2 box otherwise.
    const boundsHelper = attachXRPlaneMeshes(runtime, { nodes, id: "xr-bounds", mode: "bounds" });
    emit("pose", {
      time: 48,
      provenance: "injected",
      sample: { ...baseSample, planes: [
        { id: 1, orientation: "horizontal", semanticLabel: "floor", lastChangedTime: 1, matrix: IDENTITY, polygon: [[0, 0, 0], [1, 0, 0], [2, 0, 0]] },
        { id: 2, orientation: "horizontal", semanticLabel: "table", lastChangedTime: 1, matrix: IDENTITY, polygon: lPolygonCCW }
      ] },
      createAnchor: async () => ({ id: 1, matrix: null, delete() {} })
    });
    expect(nodes.get("xr-bounds/1")).toBeUndefined();
    const tableSpec = runtimeNodeQueryState(nodes.require("xr-bounds/2"))?.node as { geometry?: { positions: Float32Array; indices: Uint32Array } };
    expect(triangleAreaXZ(tableSpec.geometry!.positions, tableSpec.geometry!.indices)).toBeCloseTo(1.0, 5);
    boundsHelper.dispose();
  });

  it("rejects NaN, zero-length and inverted inputs in nearestHandHit and normalizes unnormalized ray directions", () => {
    const box = { id: "target", min: [-0.5, -0.5, -2.5] as const, max: [0.5, 0.5, -1.5] as const };
    expect(nearestHandHit([0, 0, 0], [0, 0, -5], 5, [box])).toEqual({ id: "target", distance: 1.5, point: [0, 0, -1.5] });
    expect(nearestHandHit([0, 0, -2], [0, 0, -1], 5, [box])).toEqual({ id: "target", distance: 0, point: [0, 0, -2] });
    expect(nearestHandHit([Number.NaN, 0, 0], [0, 0, -1], 5, [box])).toBeUndefined();
    expect(nearestHandHit([0, 0, 0], [0, 0, 0], 5, [box])).toBeUndefined();
    expect(nearestHandHit([0, 0, 0], [0, 0, -1], Number.NaN, [box])).toBeUndefined();
    expect(nearestHandHit([0, 0, 0], [0, 0, -1], 0, [box])).toBeUndefined();
    expect(nearestHandHit([0, 0, 0], [0, 0, -1], 5, [{ id: "bad", min: [1, -1, -2], max: [-1, 1, -1] }])).toBeUndefined();
  });

  it("handles missingJoint policies, skinned-to-unskinned hand switches, failed controller retries and frozen snapshots", async () => {
    const assets = defineAuraAssets({
      leftHand: { type: "model", format: "glb", url: "/left.glb" },
      pad: { type: "model", format: "glb", url: "/pad.glb" }
    });
    const skinDef = {
      asset: assets.leftHand,
      bones: {
        wrist: { name: "w" },
        "index-finger-tip": { parent: "wrist" as const, name: "tip", bindTranslation: [0.02, 0, 0] as const }
      }
    };
    const partialHand: WebXRHandSample = {
      id: 1, handedness: "left", tracked: true, jointCount: 1,
      joints: { wrist: { position: [0, 0, 0], orientation: [0, 0, 0, 1], radius: 0.01 } }
    };
    const hiddenPose = resolveXRHandSkinPose({ ...skinDef, missingJoint: "hide" }, partialHand);
    expect(hiddenPose).toBeUndefined();
    const bindPose = resolveXRHandSkinPose({ ...skinDef, missingJoint: "bind-pose" }, partialHand);
    expect(bindPose?.bones.w).toBeDefined();
    expect(bindPose?.bones.tip).toBeUndefined();

    // Switching slot 0 from skinned left hand to unskinned right hand removes stale skin node;
    // transient tracking loss keeps the node hidden in place.
    const nodes = createAuraRuntimeNodeRegistry(scene().toJSON());
    let attempt = 0;
    const prepare = vi.fn(async () => {
      if (++attempt === 1) throw new Error("transient network error");
    });
    const rig = createXRInputRig({
      nodes,
      handModels: { skins: { left: skinDef } },
      controllerModels: { prepare, profiles: { quest: { left: { asset: assets.pad } } } }
    });
    const base = new WebXRSessionController().sampleFrame();
    const makeCtrl = (id: number, handedness: "left" | "right", profile: string) => ({
      id, handedness, targetRayMode: "tracked-pointer" as const,
      gripMatrix: IDENTITY, targetRayMatrix: IDENTITY, profiles: [profile], axes: [0.25], hapticActuatorCount: 1,
      primaryValue: 0, triggerPressed: false, squeezePressed: false, buttons: [{ value: 0, pressed: false, touched: false }]
    });
    const fullHand = (id: number, handedness: "left" | "right"): WebXRHandSample => ({
      id, handedness, tracked: true, jointCount: 25,
      joints: Object.fromEntries(XR_HAND_JOINT_NAMES.map((name) => [name, { position: [0, 0, 0] as const, orientation: [0, 0, 0, 1] as const, radius: 0.008 }]))
    });

    rig.update({ ...base, controllers: [makeCtrl(10, "left", "quest")], hands: [fullHand(10, "left")] });
    expect(nodes.require("xr-input/0/hand/skin").visible).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Switch same source to right hand (unskinned) -> stale left skin node removed.
    rig.update({ ...base, controllers: [makeCtrl(10, "right", "other")], hands: [fullHand(10, "right")] });
    expect(nodes.get("xr-input/0/hand/skin")).toBeUndefined();
    // Failed prepare was evicted when source switched away; switching back retries prepare and mounts the GLB!
    rig.update({ ...base, controllers: [makeCtrl(10, "left", "quest")], hands: [] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    rig.update({ ...base, controllers: [makeCtrl(10, "left", "quest")], hands: [] });
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(nodes.get("xr-input/0/grip/profile")?.visible).toBe(true);

    // Reorder sources without false disconnect.
    const disconnected = vi.fn();
    rig.slot(0).on("disconnected", disconnected);
    rig.update({ ...base, controllers: [makeCtrl(20, "right", "other"), makeCtrl(10, "left", "quest")], hands: [] });
    expect(disconnected).not.toHaveBeenCalled();
    rig.dispose();

    // WebXRSessionController freezes profiles, axes and buttons snapshots.
    const sess = makeFakeSession();
    sess.inputSources = [{
      handedness: "left", targetRayMode: "tracked-pointer", profiles: ["generic-trigger"],
      gripSpace: {}, targetRaySpace: {},
      gamepad: { axes: [0.5, -0.5], buttons: [{ pressed: true, touched: true, value: 1 }] }
    }];
    const ctrl = new WebXRSessionController({
      xr: { isSessionSupported: async () => true, requestSession: async () => sess },
      mode: "immersive-vr",
      referenceSpace: "local-floor"
    });
    await ctrl.start();
    const sample = ctrl.sampleFrame({ getPose: () => ({ transform: { matrix: IDENTITY } }), getViewerPose: () => null });
    expect(Object.isFrozen(sample.controllers[0]!.profiles)).toBe(true);
    expect(Object.isFrozen(sample.controllers[0]!.axes)).toBe(true);
    expect(Object.isFrozen(sample.controllers[0]!.buttons)).toBe(true);
    await ctrl.end();
  });
});

describe("WP16 XR closure — button, runtime lifecycle, layers, depth VAO & light dedup", () => {
  it("recovers xrButton on sync throw and async rejection, labels inline mode as XR, and handles empty modePreference", async () => {
    type ClickableXRButtonElement = AuraXRButtonElementLike & { click(): void };
    const createElement = (): ClickableXRButtonElement => {
      const listeners = new Map<string, Set<() => void>>();
      return {
        textContent: "", disabled: false, title: "",
        style: {} as Record<string, string>,
        setAttribute() {},
        addEventListener(type: "click", fn: () => void) {
          let set = listeners.get(type);
          if (!set) { set = new Set(); listeners.set(type, set); }
          set.add(fn);
        },
        removeEventListener(type: "click", fn: () => void) { listeners.get(type)?.delete(fn); },
        click() { for (const fn of listeners.get("click") ?? []) fn(); }
      };
    };
    const { runtime } = fakeEmitterRuntime();
    (runtime as { isPresenting: boolean }).isPresenting = false;
    (runtime as { enter: AuraXRRuntime["enter"] }).enter = vi.fn()
      .mockImplementationOnce(() => { throw new Error("sync enter failure"); })
      .mockRejectedValueOnce(new Error("async enter rejection"));

    const btn = createXRButton({ app: { xr: runtime }, modePreference: ["inline"], document: { createElement } });
    await Promise.resolve();
    await Promise.resolve();
    expect(btn.state).toBe("ready");
    expect(btn.element.textContent).toBe("ENTER XR");

    (btn.element as ClickableXRButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(btn.state).toBe("ready");
    expect(btn.element.title).toContain("sync enter failure");

    (btn.element as ClickableXRButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(btn.state).toBe("ready");
    expect(btn.element.title).toContain("async enter rejection");
    btn.dispose();

    const empty = createXRButton({ app: { xr: runtime }, modePreference: [], document: { createElement } });
    await Promise.resolve();
    expect(empty.state).toBe("unsupported");
    expect(empty.element.title).toContain("No XR mode is available");
    empty.dispose();
  });

  it("negotiates all 5 reference spaces explicitly without silent downgrade and blocks stale events during exit()", async () => {
    const allSpaces: readonly A3DXRReferenceSpaceType[] = ["viewer", "local", "local-floor", "bounded-floor", "unbounded"];
    for (const space of allSpaces) {
      const session = makeFakeSession({ supportedSpaces: [space] });
      const runtime = createAuraXRRuntime({
        key: {},
        xr: { isSessionSupported: async () => true, requestSession: async () => session },
        layerConstructor: class { framebuffer = {}; framebufferWidth = 256; framebufferHeight = 128; getViewport = () => ({ x: 0, y: 0, width: 128, height: 128 }); },
        getGL: () => ({ makeXRCompatible: async () => {}, isContextLost: () => false }),
        getDevice: () => ({
          xrGLContext: { makeXRCompatible: async () => {}, isContextLost: () => false },
          setExternalFramebuffer() {}, setViewport() {}, resetViewport() {}
        } as unknown as AuraXRDeviceBridge),
        renderFrame() {}
      });
      const result = await runtime.enter("immersive-vr", { referenceSpace: space });
      expect(result.started).toBe(true);
      expect(result.capabilities?.referenceSpace).toBe(space);
      await runtime.exit();
    }

    // Requesting bounded-floor when only local is supported must fail explicitly rather than downgrading.
    const limitedSession = makeFakeSession({ supportedSpaces: ["local"] });
    const strictRuntime = createAuraXRRuntime({
      key: {},
      xr: { isSessionSupported: async () => true, requestSession: async () => limitedSession },
      layerConstructor: class { framebuffer = {}; framebufferWidth = 256; framebufferHeight = 128; getViewport = () => ({ x: 0, y: 0, width: 128, height: 128 }); },
      getGL: () => ({ makeXRCompatible: async () => {}, isContextLost: () => false }),
      getDevice: () => ({
        xrGLContext: { makeXRCompatible: async () => {}, isContextLost: () => false },
        setExternalFramebuffer() {}, setViewport() {}, resetViewport() {}
      } as unknown as AuraXRDeviceBridge),
      renderFrame() {}
    });
    const failed = await strictRuntime.enter("immersive-vr", { referenceSpace: "bounded-floor" });
    expect(failed.started).toBe(false);

    // Zero stale events while exit() is pending.
    const slowSession = makeFakeSession({ endDelayMs: 15 });
    const exitRuntime = createAuraXRRuntime({
      key: {},
      xr: { isSessionSupported: async () => true, requestSession: async () => slowSession },
      layerConstructor: class { framebuffer = {}; framebufferWidth = 256; framebufferHeight = 128; getViewport = () => ({ x: 0, y: 0, width: 128, height: 128 }); },
      getGL: () => ({ makeXRCompatible: async () => {}, isContextLost: () => false }),
      getDevice: () => ({
        xrGLContext: { makeXRCompatible: async () => {}, isContextLost: () => false },
        setExternalFramebuffer() {}, setViewport() {}, resetViewport() {}
      } as unknown as AuraXRDeviceBridge),
      renderFrame() {}
    });
    const selectSpy = vi.fn(), resetSpy = vi.fn(), endSpy = vi.fn();
    exitRuntime.on("select", selectSpy);
    exitRuntime.on("reset", resetSpy);
    exitRuntime.on("sessionend", endSpy);
    await exitRuntime.enter("immersive-vr");
    slowSession.emit("select", {});
    expect(selectSpy).toHaveBeenCalledTimes(1);
    const exitingPromise = exitRuntime.exit();
    slowSession.emit("select", {});
    slowSession.emitReset();
    await exitingPromise;
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(resetSpy).not.toHaveBeenCalled();
    expect(endSpy).toHaveBeenCalledTimes(1);
  });

  it("aborts simulation when visibility becomes hidden during pose, aborts eye 1 on mid-pair reset, reuses multiview XRWebGLBinding, and rejects mid-setup WebGL2 context loss", async () => {
    const session = makeFakeSession();
    const advanceFrame = vi.fn();
    const renderFrame = vi.fn();
    const runtime = createAuraXRRuntime({
      key: {},
      xr: { isSessionSupported: async () => true, requestSession: async () => session },
      layerConstructor: class { framebuffer = {}; framebufferWidth = 256; framebufferHeight = 128; getViewport = (v: { eye?: string }) => ({ x: v.eye === "right" ? 128 : 0, y: 0, width: 128, height: 128 }); },
      getGL: () => ({ makeXRCompatible: async () => {}, isContextLost: () => false }),
      getDevice: () => ({
        xrGLContext: { makeXRCompatible: async () => {}, isContextLost: () => false },
        setExternalFramebuffer() {}, setViewport() {}, resetViewport() {}
      } as unknown as AuraXRDeviceBridge),
      advanceFrame,
      renderFrame
    });
    runtime.on("pose", () => { session.visibilityState = "hidden"; });
    await runtime.enter("immersive-vr");
    session.step(16);
    expect(advanceFrame).not.toHaveBeenCalled();
    expect(renderFrame).not.toHaveBeenCalled();
    expect(runtime.currentView).toBeNull();
    await runtime.exit();

    // Native WebGPU driver aborts eye 1 when isCurrent returns false mid-pair & validates null viewport/colorTexture.
    const withXRView = vi.fn((_view, _w, _h, fn: () => void) => fn());
    const nativeDevice = {
      nativeGpuDevice: {},
      xrColorFormat: "bgra8unorm",
      setViewport() {},
      resetViewport() {},
      withXRView
    } as unknown as AuraXRDeviceBridge;
    const gpuBinding = {
      createProjectionLayer: () => ({ textureWidth: 128, textureHeight: 128 }),
      getViewSubImage: (_layer: unknown, view: { eye?: string }) => ({
        colorTexture: { width: 128, height: 128, format: "bgra8unorm", createView: () => ({ eye: view.eye }) },
        viewport: { x: 0, y: 0, width: 64, height: 64 }
      })
    };
    vi.stubGlobal("XRGPUBinding", class { constructor() { return gpuBinding; } });
    const gpuDriver = (await openXRDevicePresentation(nativeDevice, makeFakeSession(), "webgpu", {}))!;
    expect(gpuDriver).not.toBeNull();
    let current = true;
    const drawn = gpuDriver.draw(
      [{ eye: "left", transform: { matrix: IDENTITY }, projectionMatrix: PROJ }, { eye: "right", transform: { matrix: IDENTITY }, projectionMatrix: PROJ }],
      () => { current = false; },
      {},
      undefined,
      () => current
    );
    expect(drawn).toBe(1);
    expect(withXRView).toHaveBeenCalledTimes(1);
    gpuDriver.dispose();

    const brokenBinding = {
      createProjectionLayer: () => ({ textureWidth: 128, textureHeight: 128 }),
      getViewSubImage: () => ({ colorTexture: null, viewport: { x: 0, y: 0, width: 64, height: 64 } })
    };
    vi.stubGlobal("XRGPUBinding", class { constructor() { return brokenBinding; } });
    const brokenDriver = (await openXRDevicePresentation(nativeDevice, makeFakeSession(), "webgpu", {}))!;
    expect(() => brokenDriver.draw([{ eye: "left", transform: { matrix: IDENTITY }, projectionMatrix: PROJ }], () => {}, {})).toThrow(/WebGPU XR projection/i);
    brokenDriver.dispose();

    // WebGL multiview + depthSensing constructs XRWebGLBinding only ONCE (reuses driver.binding).
    const glBindingInstances: unknown[] = [];
    class FakeGLBinding {
      constructor() { glBindingInstances.push(this); }
      createProjectionLayer() { return { textureWidth: 128, textureHeight: 128, destroy() {} }; }
      getViewSubImage(_l: unknown, v: { eye?: string }) {
        return {
          colorTexture: {}, depthStencilTexture: {}, textureWidth: 128, textureHeight: 128,
          imageIndex: v.eye === "right" ? 1 : 0,
          viewport: { x: 0, y: 0, width: 64, height: 64 }
        };
      }
      getDepthInformation() { return null; }
    }
    vi.stubGlobal("XRWebGLBinding", FakeGLBinding);
    const mvSession = makeFakeSession();
    const fakeGL = {
      FRAMEBUFFER: 1, COLOR_ATTACHMENT0: 2, DEPTH_ATTACHMENT: 3, DEPTH_COMPONENT24: 7, TEXTURE_2D: 4, TEXTURE_2D_ARRAY: 5, FRAMEBUFFER_COMPLETE: 6,
      makeXRCompatible: async () => {},
      isContextLost: () => false,
      getExtension: () => ({ MAX_VIEWS_OVR: 9, framebufferTextureMultiviewOVR() {} }),
      getParameter: () => 2,
      createFramebuffer: () => ({}),
      deleteFramebuffer() {},
      bindFramebuffer() {},
      framebufferTexture2D() {},
      framebufferTextureLayer() {},
      checkFramebufferStatus: () => 6
    };
    const mvDevice = {
      xrGLContext: fakeGL,
      setExternalFramebuffer() {}, setViewport() {}, resetViewport() {},
      withXRMultiview: (_offset: readonly number[], fn: () => void) => { fn(); return true; },
      setXRDepthOcclusion() {}
    } as unknown as AuraXRDeviceBridge;
    const mvRuntime = createAuraXRRuntime({
      key: {},
      xr: { isSessionSupported: async () => true, requestSession: async () => mvSession },
      bindingConstructor: FakeGLBinding as unknown as new (session: A3DXRSessionLike, gl: unknown) => never,
      getGL: () => fakeGL,
      getDevice: () => mvDevice,
      renderFrame() {}
    });
    const mvRes = await mvRuntime.enter("immersive-ar", {
      presentation: "webgl-multiview",
      depthSensing: { usagePreference: ["gpu-optimized"], dataFormatPreference: ["unsigned-short"] }
    });
    expect(mvRes.started).toBe(true);
    expect(mvRes.presentation?.active).toBe("webgl-multiview");
    expect(glBindingInstances).toHaveLength(1);
    await mvRuntime.exit();

    // Direct multiview driver aborts eye 1 if isCurrent flips false mid-fallback.
    const mvDriver = (await openXRDevicePresentation(
      {
        xrGLContext: fakeGL, setExternalFramebuffer() {}, setViewport() {}, resetViewport() {},
        withXRMultiview: () => false
      } as unknown as AuraXRDeviceBridge,
      makeFakeSession(),
      "webgl-multiview",
      {}
    ))!;
    let mvCurrent = true;
    const drawEye = vi.fn(() => { mvCurrent = false; });
    mvDriver.draw(
      [{ eye: "left", transform: { matrix: IDENTITY }, projectionMatrix: PROJ }, { eye: "right", transform: { matrix: IDENTITY }, projectionMatrix: PROJ }],
      drawEye,
      {},
      undefined,
      () => mvCurrent
    );
    expect(drawEye).toHaveBeenCalledTimes(1);
    mvDriver.dispose();

    // Mid-setup WebGL2 context loss fails cleanly with session-failed.
    let lost = false;
    const lostSession = makeFakeSession();
    const origUpdate = lostSession.updateRenderState!.bind(lostSession);
    lostSession.updateRenderState = async (state: unknown) => {
      await origUpdate(state);
      lost = true;
    };
    const lostRuntime = createAuraXRRuntime({
      key: {},
      xr: { isSessionSupported: async () => true, requestSession: async () => lostSession },
      layerConstructor: class { framebuffer = {}; framebufferWidth = 256; framebufferHeight = 128; getViewport = () => ({ x: 0, y: 0, width: 128, height: 128 }); },
      getGL: () => ({ makeXRCompatible: async () => {}, isContextLost: () => lost }),
      getDevice: () => ({
        xrGLContext: { makeXRCompatible: async () => {}, isContextLost: () => lost },
        setExternalFramebuffer() {}, setViewport() {}, resetViewport() {}
      } as unknown as AuraXRDeviceBridge),
      renderFrame() {}
    });
    const lostResult = await lostRuntime.enter("immersive-vr");
    expect(lostResult.started).toBe(false);
    expect(lostResult.reason).toBe("session-failed");
  });

  it("avoids visibility flicker on fallback layer reuse, saves/restores VAO in xrDepth, and clears poseTime on reset/hidden in XREstimatedLight", async () => {
    // 1. XRCompositionLayers fallback reuse without false->true flicker.
    const session = makeFakeSession();
    const manager = createXRCompositionLayers(session, {});
    const setVisible = vi.fn();
    const fallback = { setVisible };
    expect(await manager.set({ id: "hud", kind: "quad", width: 1, height: 0.5, pixelWidth: 256, pixelHeight: 128, draw() {}, fallback })).toBe("scene");
    expect(setVisible).toHaveBeenCalledWith(true);
    setVisible.mockClear();
    expect(await manager.set({ id: "hud", kind: "quad", width: 1.2, height: 0.6, pixelWidth: 256, pixelHeight: 128, draw() {}, fallback })).toBe("scene");
    expect(setVisible).not.toHaveBeenCalledWith(false);
    expect(setVisible).toHaveBeenCalledWith(true);
    manager.dispose();

    // 2. xrDepth saves and restores VERTEX_ARRAY_BINDING and applies CLAMP_TO_EDGE.
    const previousVao = { tag: "scene-vao" };
    const vaoCalls: unknown[] = [];
    const texParams: Array<[number, number]> = [];
    const gl = {
      VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
      ACTIVE_TEXTURE: 5, TEXTURE0: 100, TEXTURE_2D: 6, TEXTURE_2D_ARRAY: 7,
      TEXTURE_BINDING_2D: 8, TEXTURE_BINDING_2D_ARRAY: 9,
      CURRENT_PROGRAM: 10, DEPTH_TEST: 11, DEPTH_WRITEMASK: 12, DEPTH_FUNC: 13,
      COLOR_WRITEMASK: 14, CULL_FACE: 15, BLEND: 16, VERTEX_ARRAY_BINDING: 17,
      UNPACK_ALIGNMENT: 18, TEXTURE_MIN_FILTER: 19, TEXTURE_MAG_FILTER: 20,
      TEXTURE_WRAP_S: 21, TEXTURE_WRAP_T: 22, NEAREST: 23, CLAMP_TO_EDGE: 24,
      ALWAYS: 25, TRIANGLES: 26, R16UI: 27, RED_INTEGER: 28, UNSIGNED_SHORT: 29,
      PIXEL_UNPACK_BUFFER: 30, PIXEL_UNPACK_BUFFER_BINDING: 31, UNPACK_ROW_LENGTH: 32,
      UNPACK_SKIP_PIXELS: 33, UNPACK_SKIP_ROWS: 34, UNPACK_FLIP_Y_WEBGL: 35,
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 36, UNPACK_COLORSPACE_CONVERSION_WEBGL: 37,
      SAMPLER_BINDING: 38, NONE: 0,
      bindBuffer() {},
      createShader: () => ({}),
      shaderSource() {},
      compileShader() {},
      getShaderParameter: () => true,
      createProgram: () => ({}),
      attachShader() {},
      linkProgram() {},
      deleteShader() {},
      deleteProgram() {},
      getProgramParameter: () => true,
      getUniformLocation: () => ({}),
      createTexture: () => ({}),
      deleteTexture() {},
      isTexture: () => true,
      isProgram: () => true,
      isContextLost: () => false,
      createSampler: () => ({}),
      deleteSampler() {},
      isSampler: () => true,
      bindSampler() {},
      samplerParameteri: (_sampler: unknown, pname: number, val: number) => { texParams.push([pname, val]); },
      getParameter: (param: number) => param === 17 ? previousVao : param === 14 ? [true, true, true, true] : param === 5 ? 100 : param === 13 ? 513 : null,
      isEnabled: () => true,
      bindVertexArray: (vao: unknown) => { vaoCalls.push(vao); },
      activeTexture() {},
      bindTexture() {},
      pixelStorei() {},
      texParameteri: (_target: number, pname: number, val: number) => { texParams.push([pname, val]); },
      texImage2D() {},
      useProgram() {},
      uniform1i() {},
      uniform1f() {},
      uniform4f() {},
      uniformMatrix4fv() {},
      colorMask() {},
      depthMask() {},
      depthFunc() {},
      enable() {},
      disable() {},
      drawArrays() {}
    };
    const occlusion = createXRDepthOcclusion();
    const apply = occlusion.forEye([{
      eye: "left", width: 2, height: 2, dataFormat: "unsigned-short", rawValueToMeters: 0.001,
      transform: IDENTITY, data: new Uint16Array([1000, 1000, 1000, 1000]), texture: null, textureType: null, imageIndex: null
    }], { eye: "left", projectionMatrix: PROJ });
    expect(apply).toBeDefined();
    apply!(gl as unknown as WebGL2RenderingContext, false);
    expect(vaoCalls).toEqual([null, previousVao]);
    expect(texParams).toContainEqual([gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE]);
    expect(texParams).toContainEqual([gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]);
    occlusion.dispose();

    // 3. XREstimatedLight poseTime deduplication resets cleanly on reset & visibilitychange("hidden").
    const { runtime, emit } = fakeEmitterRuntime();
    const setLight = vi.fn();
    const light = attachXREstimatedLight(runtime, {
      directional: { setLight },
      authored: { directional: { intensity: 1, color: "#ffffff" } }
    });
    const base = new WebXRSessionController().sampleFrame();
    const sampleWithLight = { ...base, light: { direction: [0, 1, 0] as const, intensity: [2, 2, 2] as const, sphericalHarmonics: [] } };
    emit("pose", { time: 100, provenance: "injected", sample: sampleWithLight, createAnchor: async () => ({ id: 1, matrix: null, delete() {} }) });
    emit("frame", { time: 100, viewCount: 2, provenance: "injected", sample: sampleWithLight });
    expect(setLight).toHaveBeenCalledTimes(1); // deduplicated!
    emit("reset", {});
    expect(light.estimating).toBe(false);
    // Same timestamp after reset must NOT be deduplicated away!
    emit("frame", { time: 100, viewCount: 2, provenance: "injected", sample: sampleWithLight });
    expect(light.estimating).toBe(true);
    emit("visibilitychange", { visibilityState: "hidden" });
    expect(light.estimating).toBe(false);
    emit("frame", { time: 100, viewCount: 2, provenance: "injected", sample: sampleWithLight });
    expect(light.estimating).toBe(true);
    light.dispose();
  });
});
