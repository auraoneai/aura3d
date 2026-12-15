import { expect, it, vi } from "vitest";
import { createXRInputRig, XR_HAND_JOINT_NAMES } from "../../../packages/engine/src/agent-api/xr/XRInputRig";
import { defineAuraAssets } from "../../../packages/engine/src/agent-api/nodes/assets";
import type { AuraAssetRef } from "../../../packages/engine/src/agent-api/nodes/types";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { createAuraRuntimeNodeRegistry, runtimeNodeQueryState } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { WebXRSessionController, type WebXRHandSample } from "../../../packages/input/src/WebXRSessionController";

const assets = defineAuraAssets({
  a: { type: "model", format: "glb", url: "/a.glb" },
  b: { type: "model", format: "glb", url: "/b.glb" }
});
const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
const frame = new WebXRSessionController().sampleFrame();
function controller(handedness: "left" | "right", profile = "", value = 0) {
  return {
    id: handedness === "left" ? 1 : 2, handedness, targetRayMode: "tracked-pointer" as const,
    gripMatrix: identity, targetRayMatrix: identity, profiles: [profile], axes: [], hapticActuatorCount: 0,
    primaryValue: value, triggerPressed: false, squeezePressed: false,
    buttons: [{ value, pressed: false, touched: true }]
  };
}
function hand(handedness: "left" | "right", gap: number): WebXRHandSample {
  return {
    id: controller(handedness).id, handedness, tracked: true, jointCount: 25,
    joints: Object.fromEntries(XR_HAND_JOINT_NAMES.map(name => [name, {
      position: [name === "index-finger-tip" ? gap : 0, 0, 0] as const,
      orientation: [0, 0, 0, 1] as const, radius: 0.005
    }]))
  };
}

it("casts from the tips, handles pinch hysteresis, suppresses attached hits and hides both hands on loss", () => {
  const nodes = createAuraRuntimeNodeRegistry(scene().toJSON());
  const targets = vi.fn(() => [
    { id: "far", min: [-1,-1,-3], max: [1,1,-2] },
    { id: "miss", min: [1,-1,-2], max: [2,1,0] },
    { id: "near", min: [-1,-1,-2], max: [1,1,-1.123] }
  ] as const);
  const rig = createXRInputRig({ nodes, handModels: { primitive: "box" }, pointers: { mode: "hand", targets } });
  const slot = rig.slot(0), start = vi.fn(), end = vi.fn();
  slot.on("pinchstart", start);
  slot.on("pinchend", end);
  const controllers = [controller("left"), controller("right")];
  const update = (gap: number) => rig.update({ ...frame, controllers, hands: [hand("left", gap), hand("right", gap)] });
  for (const gap of [0.016, 0.014, 0.016, 0.023]) update(gap);
  expect(start).toHaveBeenCalledOnce();
  expect(end).toHaveBeenCalledOnce();
  expect(slot.pointerHit).toEqual({ id: "near", distance: 1.123, point: [0.0115, 0, -1.123] });
  expect(nodes.require("xr-input/0/hand/cursor").position).toEqual(slot.pointerHit!.point);
  for (const item of rig.slots) for (const name of XR_HAND_JOINT_NAMES) {
    const box = nodes.require(item.joint(name).id + "/model");
    expect(runtimeNodeQueryState(box)?.node).toMatchObject({ kind: "primitive", primitive: "box" });
    expect(box.visible).toBe(true);
    expect(box.getWorldPosition()[0]).toBeCloseTo(name === "index-finger-tip" ? 0.023 : 0, 6);
  }
  for (const item of rig.slots) item.setPointerAttached(true);
  targets.mockClear();
  update(0.02);
  expect(targets).not.toHaveBeenCalled();
  expect(slot.pointerHit).toBeUndefined();
  expect(nodes.require("xr-input/0/hand/cursor").visible).toBe(false);
  rig.update({ ...frame, controllers });
  for (const item of rig.slots) for (const name of XR_HAND_JOINT_NAMES) {
    expect(nodes.require(item.joint(name).id + "/model").visible).toBe(false);
  }
  rig.dispose();
});

it("cancels stale GLB preparations and shares the active asset across slots with separate component poses", async () => {
  const nodes = createAuraRuntimeNodeRegistry(scene().toJSON());
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const prepare = vi.fn(async (asset: AuraAssetRef<"model">, _signal: AbortSignal) => {
    if (asset.id === "a") await pending;
  });
  const active = { asset: assets.b, responses: [{
    input: "button", index: 0, node: "trigger", curve: (value: number) => value ** 2,
    position: [[0,0,0], [0,0,0.01]], rotation: [[0,0,0], [Math.PI / 2,0,0]]
  }] } as const;
  const rig = createXRInputRig({ nodes, controllerModels: {
    prepare, profiles: { first: { left: { asset: assets.a } }, second: { left: active, right: active } }
  } });
  const update = (profile: string, value = 1) => rig.update({ ...frame, controllers: [
    controller("left", profile, value), controller("right", profile, 0)
  ] });
  update("first");
  await Promise.resolve();
  update("second");
  expect(prepare.mock.calls[0]![1].aborted).toBe(true);
  finish();
  await new Promise(resolve => setTimeout(resolve, 0));
  update("second");
  expect(prepare).toHaveBeenCalledTimes(2);
  const pose = (index: number) => nodes.require(`xr-input/${index}/grip/profile`).animationPose()!.bones.trigger!;
  expect(pose(0).position!.z).toBeCloseTo(0.01);
  expect(pose(0).rotation!.x).toBeCloseTo(Math.SQRT1_2);
  expect(pose(1).position!.z).toBe(0);
  update("second", 0.5);
  expect(pose(0).position!.z).toBeCloseTo(0.0025, 6);
  update("unknown");
  expect(nodes.get("xr-input/0/grip/profile")).toBeUndefined();
  expect(nodes.require("xr-input/0/grip/model/trigger").visible).toBe(true);
  rig.dispose();
});

it("compensates parent bind offsets and clears a lost hand immediately", () => {
  const nodes = createAuraRuntimeNodeRegistry(scene().toJSON());
  const rig = createXRInputRig({ nodes, handModels: { skins: { left: {
    asset: assets.a, bones: {
      wrist: { name: "w", bindTranslation: [0.01,0,0], bindRotation: [0,0,Math.SQRT1_2,Math.SQRT1_2] },
      "index-finger-tip": { parent: "wrist", name: "tip", bindTranslation: [0.003,0,0] }
    }
  } } } });
  const controllers = [controller("left")];
  rig.update({ ...frame, controllers, hands: [hand("left", 0.04)] });
  const skin = nodes.require("xr-input/0/hand/skin");
  const tip = skin.animationPose()!.bones.tip!;
  expect(tip.position!.x).toBeCloseTo(0);
  expect(tip.position!.y).toBeCloseTo(-0.033);
  expect(tip.rotation!.z).toBeCloseTo(-Math.SQRT1_2);
  rig.update({ ...frame, controllers });
  expect(skin.visible).toBe(false);
  expect(skin.animationPose()).toBeUndefined();
  rig.dispose();
});

it("routes slot pulses by stable input ID after reorder and stops on clear", async () => {
  const nodes = createAuraRuntimeNodeRegistry(scene().toJSON());
  const pulse = vi.fn(async () => 1);
  const runtime = { on: () => () => {}, pulse } as unknown as import("../../../packages/engine/src/agent-api/xr/types").AuraXRRuntime;
  const rig = createXRInputRig({ nodes, runtime });
  rig.update({ ...frame, controllers: [controller("right"), controller("left")] });
  const left = rig.byHandedness("left")!;
  rig.update({ ...frame, controllers: [controller("left"), controller("right")] });
  await expect(left.pulse(0.2, 32)).resolves.toBe(1);
  rig.clear();
  await expect(left.pulse()).resolves.toBe(0);
  expect(pulse).toHaveBeenCalledExactlyOnceWith(1, 0.2, 32);
  rig.dispose();
});
