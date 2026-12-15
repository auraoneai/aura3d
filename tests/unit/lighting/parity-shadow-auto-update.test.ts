/**
 * three.js r187 parity, step 9: `renderer.shadowMap.autoUpdate` / `needsUpdate`.
 *
 * The shadow bridge redrew every shadow map each frame. A source carrying `shadow.prd02ShadowUpdate` with
 * `autoUpdate: false` now keeps the maps of the last rendered frame (no caster draw) until its `version` changes or the
 * frame no longer matches what was drawn; `app.lighting.setShadowAutoUpdate` / `requestShadowUpdate` drive it.
 */
import { afterEach, describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { PerspectiveCamera, identityMat4 } from "@aura3d/scene";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { executePrd02BridgedShadowMap, prd02ShadowBridgeReason, prd02ShadowUpdateStats } from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";
import { frozenShadowKey, shadowUpdateRequestOf } from "../../../packages/rendering/src/shadows/ShadowUpdatePolicy";
import { requestRuntimeShadowUpdate, runtimeShadowUpdateRequest, seedRuntimeShadowAutoUpdate, setRuntimeShadowAutoUpdate } from "../../../packages/engine/src/agent-api/compiler/shadowUpdate";
import { Prd02LightingRuntime } from "../../../packages/engine/src/lanes/prd02";
import { StubLightingRuntime } from "../../../packages/engine/src/contracts/lighting";

import { prd02ShadowDiagnostics } from "../../../packages/rendering/src/shadows/Prd02ShadowDiagnostics";
import { createProductionRuntimeCollectedLights } from "../../../packages/engine/src/agent-api/compiler/observations";
import { updateRuntimeLight, queueRuntimeLightPatch } from "../../../packages/engine/src/agent-api/compiler/lights";
import { resolveShadowSystemConfig } from "../../../packages/engine/src/agent-api/compiler/shadows";

const FLAGS_ON = resolveQrFlags({ options: { A3D_QR_LIGHTING: true } });
const BASE = resolveQrFlags({ options: ["none"] });
afterEach(() => setRendererQrFlags(BASE));

const FIT = { center: [0, 0, 0], halfExtents: [8, 8], depth: 30 } as const;
function shadows(fit?: typeof FIT) {
  return { enabled: true, mapSize: 1024, cascades: 1, maxDistance: 150, splitLambda: 0.75, blend: 0.1, filter: "pcf", strength: 1, bias: 0, normalBias: 1.5, sceneRadius: 20, ...(fit ? { fit } : {}) };
}
function sunLight(direction: readonly [number, number, number] = [-0.5, -0.7, -0.5]): CollectedLight {
  return { kind: "directional", color: [1, 1, 1], intensity: 2, position: [6, 12, 4], direction, range: 0, spotAngle: 0, penumbra: 0, castsShadow: true, layerMask: 1, source: { id: "sun", name: "sun", visible: true } } as unknown as CollectedLight;
}
function camera(x = 0): PerspectiveCamera {
  const cam = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 1, near: 0.1, far: 80 });
  cam.transform.setPosition(x, 12, 24);
  cam.updateCameraMatrices();
  return cam;
}
const caster = (x = 0): RenderItem => ({ geometry: Geometry.triangle(), modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1], label: "caster" }) as unknown as RenderItem;

interface FrameOptions { readonly item?: RenderItem; readonly update?: { autoUpdate: boolean; version: number }; readonly fit?: typeof FIT; readonly cameraX?: number; readonly casterX?: number; readonly lights?: readonly CollectedLight[] }

/** Runs one bridge frame on `device` and returns the map and how many draws the frame submitted. */
function frame(device: MockRenderDevice, options: FrameOptions = {}) {
  const source = { shadow: { enabled: true, prd02Shadows: shadows(options.fit), ...(options.update ? { prd02ShadowUpdate: options.update } : {}) }, collectedLights: options.lights ?? [sunLight()] } as never;
  device.beginFrame(256, 256);
  const map = executePrd02BridgedShadowMap({ device, source, items: [options.item ?? caster(options.casterX)], camera: camera(options.cameraX), flags: FLAGS_ON });
  const draws = device.getDiagnostics().drawCalls;
  device.endFrame();
  return { map: map!, draws, reason: prd02ShadowBridgeReason(device) };
}

describe("shadow bridge: autoUpdate false keeps the shadow maps", () => {
  const frozen = (version = 0) => ({ autoUpdate: false, version });

  it("by default every frame draws the casters into the shadow map", () => {
    const device = new MockRenderDevice();
    const first = frame(device);
    const second = frame(device, { casterX: 3 });
    expect(first.draws).toBeGreaterThan(0);
    expect(second.draws).toBe(first.draws);
    expect(second.reason).toBe("rendered");
    expect(prd02ShadowUpdateStats(device)).toEqual({ autoUpdate: true, renders: 2, reuses: 0 });
  });

  it("with autoUpdate false the second frame draws nothing and returns the same maps, even though the caster moved", () => {
    const device = new MockRenderDevice();
    const first = frame(device, { update: frozen(), fit: FIT });
    const second = frame(device, { update: frozen(), fit: FIT, casterX: 3 });
    expect(first.draws).toBeGreaterThan(0);
    expect(second.draws).toBe(0);
    expect(second.reason).toBe("reused");
    expect(second.map).toBe(first.map);
    expect(prd02ShadowUpdateStats(device)).toEqual({ autoUpdate: false, renders: 1, reuses: 1 });
  });

  it("keeps receiver edits out of depth allocation and redraws only one named spot on request", () => {
    const device = new MockRenderDevice();
    const owner = {};
    setRuntimeShadowAutoUpdate(owner, false);
    const nodes = ["left", "right"].map(name => ({
      kind: "light", light: "spot", name, runtime: { id: name }, position: [0, 5, 0], lookAt: [0, 0, 0], angle: 0.6,
      intensity: 20, distance: 10, shadow: { mapSize: [384, 192], camera: { near: 0.1, far: 9 } }
    }));
    const lights = createProductionRuntimeCollectedLights({ nodes } as never, resolveQrFlags({ options: ["compiler", "lighting"] }), { maxLocalShadowLights: 2 });
    const draw = () => frame(device, { lights, update: runtimeShadowUpdateRequest(owner)! });
    const first = draw();
    expect(first.draws).toBe(2);
    expect(draw().draws).toBe(0);
    const handle = { id: "right", position: [0, 5, 0], visible: true };
    const apply = (shadow: NonNullable<Parameters<typeof queueRuntimeLightPatch>[1]["shadow"]>) => {
      queueRuntimeLightPatch(handle, { shadow });
      updateRuntimeLight(nodes[1] as never, handle as never, lights, 1);
      return draw();
    };
    const gain = apply({ intensity: 0, bias: 0, normalBias: 0.25, normalBiasUnits: "world" });
    expect(gain.draws).toBe(0);
    expect(gain.map.localShadows!.rawTexture!.texture).toBe(first.map.localShadows!.rawTexture!.texture);
    expect(Array.from(gain.map.localShadows!.receivers!.slice(4, 8))).toEqual([0, 0, 0.25, 3]);
    expect(lights[0]!.localShadow?.intensity).toBeUndefined();
    expect(lights[1]!.intensity).toBe(20);
    expect(apply({ camera: { near: 0.4, focus: 0.5 } }).draws).toBe(1);
    expect(prd02ShadowDiagnostics(device)!.shadows[2]).toMatchObject({
      camera: { width: 384, height: 192, near: 0.4, far: 9, fov: 0.6 }, receiver: { intensity: 0, bias: 0, normalBias: 0.25, normalBiasUnits: "world" }
    });
    requestRuntimeShadowUpdate(owner, "left");
    expect(draw().draws).toBe(1);
    expect(draw().draws).toBe(0);
    const resized = apply({ mapSize: [1536, 768] });
    expect(resized.map.localShadows!.rawTexture!.texture).not.toBe(first.map.localShadows!.rawTexture!.texture);
    expect(prd02ShadowDiagnostics(device)!.shadows[2]?.camera).toMatchObject({ width: 1536, height: 768 });
    expect(draw().draws).toBe(0);
  });

  it("distinguishes signed and automatic depth bias and converts the normal offset once per view", () => {
    const device = new MockRenderDevice();
    const light = sunLight();
    const draw = (mapSize: number, bias?: number, normalBiasUnits?: "world" | "texel") => {
      const config = resolveShadowSystemConfig({ nodes: [] } as never, [{
        kind: "directional", shadowRequested: true, shadowOptions: {
          fit: { center: [0, 0, 0], extent: 8, depth: 30 }, bias, mapSize, intensity: 0, normalBiasUnits
        }
      }], "high");
      device.beginFrame(256, 256);
      const map = executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows: config }, collectedLights: [light] } as never, items: [caster()], camera: camera(), flags: FLAGS_ON });
      device.endFrame();
      return map!;
    };
    expect(draw(1024).bias).toBe(0.001);
    expect(draw(1024, 0)).toMatchObject({ bias: 0, strength: 0, normalBias: 1.5 * 16 / 1024 });
    expect(draw(2048, -0.01)).toMatchObject({ bias: -0.01, normalBias: 1.5 * 16 / 2048 });
    expect(draw(2048, 0.01, "world")).toMatchObject({ bias: 0.01, normalBias: 1.5 });
    expect(draw(1024, 0, "world").normalBias).toBe(1.5);
    const planes = prd02ShadowDiagnostics(device)!.shadows[0]!.camera!;
    expect(planes.far! - planes.near!).toBeCloseTo(30);
  });

  it("a new version redraws once, then the maps are kept again", () => {
    const device = new MockRenderDevice();
    const first = frame(device, { update: frozen(0), fit: FIT });
    const requested = frame(device, { update: frozen(1), fit: FIT, casterX: 3 });
    const after = frame(device, { update: frozen(1), fit: FIT, casterX: 5 });
    expect(requested.draws).toBe(first.draws);
    expect(requested.map).not.toBe(first.map);
    expect(after.draws).toBe(0);
    expect(after.map).toBe(requested.map);
    expect(prd02ShadowUpdateStats(device)).toEqual({ autoUpdate: false, renders: 2, reuses: 1 });
  });

  it("a sun with a fit box keeps its maps while the camera moves; a camera-fit sun is redrawn", () => {
    const boxed = new MockRenderDevice();
    frame(boxed, { update: frozen(), fit: FIT });
    expect(frame(boxed, { update: frozen(), fit: FIT, cameraX: 6 }).draws).toBe(0);
    const fitted = new MockRenderDevice();
    const first = frame(fitted, { update: frozen() });
    expect(frame(fitted, { update: frozen() }).draws).toBe(0);
    expect(frame(fitted, { update: frozen(), cameraX: 6 }).draws).toBe(first.draws);
  });

  it("moving the shadow light redraws the maps", () => {
    const device = new MockRenderDevice();
    const first = frame(device, { update: frozen(), fit: FIT });
    const moved = frame(device, { update: frozen(), fit: FIT, lights: [sunLight([0.4, -0.8, 0.2])] });
    expect(moved.draws).toBe(first.draws);
    expect(moved.reason).toBe("rendered");
  });

  it("local lights: the same light objects reuse the kept frame, other objects in the same place redraw", () => {
    const lamp = (): CollectedLight => ({ kind: "point", color: [1, 1, 1], intensity: 40, position: [0, 3, 0], direction: [0, -1, 0], range: 20, spotAngle: 0, penumbra: 0, castsShadow: true, layerMask: 1, source: { id: "lamp", name: "lamp", visible: true }, localShadow: {} }) as unknown as CollectedLight;
    const device = new MockRenderDevice();
    const first = lamp();
    const drawn = frame(device, { update: frozen(), lights: [first] });
    expect(drawn.draws).toBeGreaterThan(0);
    const kept = frame(device, { update: frozen(), lights: [first] });
    expect(kept.draws).toBe(0);
    expect(kept.map.localShadows!.slots.has(first)).toBe(true);
    // A new scene: a different light object at the same position. Its slot must exist in the map it gets.
    const second = lamp();
    const redrawn = frame(device, { update: frozen(), lights: [second] });
    expect(redrawn.draws).toBe(drawn.draws);
    expect(redrawn.map.localShadows!.slots.has(second)).toBe(true);
  });

  it("retains clean automatic local depth, reports the reuse and refreshes after a same-face move", () => {
    const device = new MockRenderDevice();
    const lamp: CollectedLight = { ...sunLight(), kind: "point", position: [0, 4, 0], range: 10, localShadow: {} };
    const matrix = new Float32Array(identityMat4());
    const item = { ...caster(), modelMatrix: matrix };
    const draw = () => frame(device, { lights: [lamp], item });
    try {
      expect(draw().draws).toBe(1);
      expect(draw()).toMatchObject({ draws: 0, reason: "reused" });
      expect(prd02ShadowDiagnostics(device)?.shadows[1]).toMatchObject({
        sampled: true, reused: true, faceDrawCounts: [0, 0, 0, 0, 0, 0]
      });
      matrix[12] = 0.25;
      expect(draw()).toMatchObject({ draws: 1, reason: "rendered" });
      expect(prd02ShadowDiagnostics(device)?.shadows[1]).toMatchObject({
        sampled: true, reused: false, faceDrawCounts: [0, 0, 0, 1, 0, 0]
      });
      expect(prd02ShadowUpdateStats(device)).toEqual({ autoUpdate: true, renders: 2, reuses: 1 });
    } finally { device.dispose(); }
  });

  it("turning automatic updates back on draws every frame again", () => {
    const device = new MockRenderDevice();
    const first = frame(device, { update: frozen(), fit: FIT });
    frame(device, { update: frozen(), fit: FIT });
    expect(frame(device, { fit: FIT }).draws).toBe(first.draws);
    expect(frame(device, { update: { autoUpdate: true, version: 4 }, fit: FIT }).draws).toBe(first.draws);
  });

  it("reads the request only from a source that turns updates off", () => {
    expect(shadowUpdateRequestOf({ shadow: { prd02ShadowUpdate: { autoUpdate: false, version: 3 } } })).toEqual({ autoUpdate: false, version: 3 });
    expect(shadowUpdateRequestOf({ shadow: { prd02ShadowUpdate: { autoUpdate: true, version: 3 } } })).toBeUndefined();
    expect(shadowUpdateRequestOf({ shadow: true })).toBeUndefined();
    expect(shadowUpdateRequestOf([])).toBeUndefined();
  });

  it("the key ignores the camera for a boxed sun and follows it for a camera-fit sun", () => {
    const base = { generation: 1, mapSize: 1024, cascades: 1, maxDistance: 150, sunDirection: [0, -1, 0], localLights: [] } as const;
    const a = new Float32Array(16).fill(1);
    const b = new Float32Array(16).fill(2);
    expect(frozenShadowKey({ ...base, fit: FIT, cameraViewProjection: a })).toBe(frozenShadowKey({ ...base, fit: FIT, cameraViewProjection: b }));
    expect(frozenShadowKey({ ...base, fit: undefined, cameraViewProjection: a })).not.toBe(frozenShadowKey({ ...base, fit: undefined, cameraViewProjection: b }));
    const lamp = { kind: "point", position: [0, 3, 0], direction: [0, -1, 0], range: 20 };
    expect(frozenShadowKey({ ...base, fit: FIT, cameraViewProjection: a, localLights: [lamp] }))
      .not.toBe(frozenShadowKey({ ...base, fit: FIT, cameraViewProjection: a, localLights: [{ ...lamp, position: [1, 3, 0] }] }));
  });
});

describe("app.lighting shadow update state", () => {
  it("is absent until updates are turned off, and a request bumps the version", () => {
    const owner = {};
    expect(runtimeShadowUpdateRequest(owner)).toBeUndefined();
    requestRuntimeShadowUpdate(owner);
    expect(runtimeShadowUpdateRequest(owner)).toBeUndefined();
    setRuntimeShadowAutoUpdate(owner, false);
    const first = runtimeShadowUpdateRequest(owner)!;
    expect(first.autoUpdate).toBe(false);
    requestRuntimeShadowUpdate(owner);
    expect(runtimeShadowUpdateRequest(owner)!.version).toBe(first.version + 1);
    setRuntimeShadowAutoUpdate(owner, true);
    expect(runtimeShadowUpdateRequest(owner)).toBeUndefined();
    // Turning updates off again starts from a fresh render.
    setRuntimeShadowAutoUpdate(owner, false);
    expect(runtimeShadowUpdateRequest(owner)!.version).toBeGreaterThan(first.version + 1);
  });

  it("the mount option seeds the mode unless the app already chose one", () => {
    const seeded = {};
    seedRuntimeShadowAutoUpdate(seeded, false);
    expect(runtimeShadowUpdateRequest(seeded)).toEqual({ autoUpdate: false, version: 0 });
    const chosen = {};
    setRuntimeShadowAutoUpdate(chosen, true);
    seedRuntimeShadowAutoUpdate(chosen, false);
    expect(runtimeShadowUpdateRequest(chosen)).toBeUndefined();
    const untouched = {};
    seedRuntimeShadowAutoUpdate(untouched, undefined);
    expect(runtimeShadowUpdateRequest(untouched)).toBeUndefined();
  });

  it("the lighting runtime drives the state of its app and rejects a non-boolean", () => {
    const owner = {};
    const lighting = new Prd02LightingRuntime(undefined, owner);
    lighting.setShadowAutoUpdate(false);
    const version = runtimeShadowUpdateRequest(owner)!.version;
    lighting.requestShadowUpdate();
    expect(runtimeShadowUpdateRequest(owner)).toEqual({ autoUpdate: false, version: version + 1 });
    expect(() => lighting.setShadowAutoUpdate("no" as never)).toThrow(TypeError);
    const stub = new StubLightingRuntime();
    expect(() => { stub.setShadowAutoUpdate(false); stub.requestShadowUpdate(); }).not.toThrow();
  });
});
