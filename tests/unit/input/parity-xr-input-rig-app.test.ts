/**
 * The XR input rig inside a real `createAuraApp`, where the node registry behaves differently from a bare
 * registry: when the app's scene has nothing to draw, every `app.nodes.add` and `remove` replaces the scene
 * (`app.setScene`) and the registry creates new handles for all nodes. A handle kept from before then accepts
 * calls without error and changes nothing that is drawn.
 *
 * The first version of the rig kept handles and passed every test written against a bare registry while
 * drawing nothing in such an app. These tests run the rig through that path. The app here is headless (no
 * canvas, no renderer): they prove which handles and transforms the registry ends up with, not pixels.
 * Pixels are checked in tests/browser/parity-xr-input-rig.spec.ts.
 *
 * Nothing here ran in an XR session or on a headset: frame samples are passed to `rig.update` directly.
 */
import { describe, expect, it } from "vitest";
import { createAuraApp, group, primitives, scene, xr } from "../../../packages/engine/src/public/index";
import { XR_HAND_JOINT_NAMES } from "../../../packages/engine/src/agent-api/xr/XRInputRig";
import type { WebXRControllerSample, WebXRFrameSample, WebXRHandSample } from "../../../packages/input/src/WebXRSessionController";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";

type Vec3 = readonly [number, number, number];
const pose = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
/** Turned 90 degrees about +Y: local -Z points along world -X. */
const sideways = (x: number, y: number, z: number): number[] => [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, x, y, z, 1];

function controller(id: number, handedness: "left" | "right", gripMatrix: number[] | null, targetRayMatrix: number[] | null = null): WebXRControllerSample {
  return { id, handedness, targetRayMode: "tracked-pointer", profiles: [], triggerPressed: false, squeezePressed: false,
    primaryValue: 0, axes: [], gripMatrix, targetRayMatrix, hapticActuatorCount: 0 };
}
function hand(id: number, origin: Vec3): WebXRHandSample {
  const joints: Record<string, { position: Vec3; orientation: readonly [number, number, number, number]; radius: number }> = {};
  XR_HAND_JOINT_NAMES.forEach((name, index) => {
    joints[name] = { position: [origin[0] + index * 0.01, origin[1], origin[2]], orientation: [0, 0, 0, 1], radius: 0.01 };
  });
  return { id, handedness: "right", tracked: true, jointCount: 25, joints };
}
function sample(controllers: WebXRControllerSample[], hands: WebXRHandSample[] = []): WebXRFrameSample {
  return {
    mode: "immersive-vr", referenceSpace: "local-floor", active: true, controllerCount: controllers.length, controllers,
    hitTestCount: 0, hitTests: [], hands, planes: [], depth: [], light: null,
    camera: { tracked: false, position: null, orientation: null, viewMatrix: null, projectionMatrix: null },
    capabilities: { handTracking: hands.length > 0, viewerPose: false, hitTest: false, haptics: false, referenceSpace: "local-floor",
      enabledFeatures: [], planeDetection: false, depthSensing: false, lightEstimation: false }
  };
}
function expectVec(actual: readonly number[] | undefined, expected: readonly number[]): void {
  expect(actual).toBeDefined();
  expected.forEach((value, index) => expect(actual![index], `component ${index}`).toBeCloseTo(value, 6));
}

/** A headless app whose scene has nothing to draw, with a counter of scene replacements. */
function emptyApp() {
  const app = createAuraApp(undefined as never, { scene: scene(), autoStart: false });
  let replacements = 0;
  const original = app.setScene.bind(app);
  (app as { setScene: typeof app.setScene }).setScene = (next) => { replacements += 1; return original(next); };
  return { app, replacements: () => replacements };
}

describe("the registry behaviour the rig has to survive", () => {
  it("in an app with nothing to draw, adding a node replaces the scene and makes earlier handles stale", () => {
    const { app, replacements } = emptyApp();
    const kept = app.nodes.add!(group("g", []).runtime({ id: "g" }));
    expect(app.nodes.get("g")).toBe(kept);
    const child = app.nodes.add!(primitives.box({ scale: 0.2 }).runtime({ id: "c" }), { parent: "g" });
    expect(replacements()).toBe(2);
    // The handle add() returned for the group is no longer the registry's handle for that id.
    expect(app.nodes.get("g")).not.toBe(kept);
    // Moving the stale handle throws nothing and moves nothing.
    kept.setPosition(1, 2, 3);
    expectVec(app.nodes.get("c")!.getWorldPosition(), [0, 0, 0]);
    expectVec(child.getWorldPosition(), [0, 0, 0]);
    // Moving the current handle works.
    app.nodes.get("g")!.setPosition(4, 5, 6);
    expectVec(app.nodes.get("c")!.getWorldPosition(), [4, 5, 6]);
    // A transform set through the current handle survives the next replacement.
    app.nodes.add!(group("other", []).runtime({ id: "other" }));
    expectVec(app.nodes.get("c")!.getWorldPosition(), [4, 5, 6]);
    app.dispose();
  });
});

describe("xr input rig in a real app with nothing else in the scene", () => {
  it("moves the nodes the registry holds, not stale copies", () => {
    const { app, replacements } = emptyApp();
    const rig = xr.inputRig({ nodes: app.nodes, controllerModels: true, pointers: { length: 2 }, handModels: true });
    // One scene replacement per slot: each slot's tree is added in a single call.
    expect(replacements()).toBe(2);

    rig.update(sample(
      [controller(11, "left", pose(-0.3, 1, 0), sideways(0.1, 1.2, 0)), controller(12, "right", null)],
      [hand(12, [0.3, 1, -0.2])]
    ));

    // Everything is read back through app.nodes, as the renderer would see it.
    const node = (id: string) => app.nodes.get(id)!;
    expectVec(node("xr-input/0/grip").getWorldPosition(), [-0.3, 1, 0]);
    expect(node("xr-input/0/grip").visible).toBe(true);
    expect(node("xr-input/0/grip/model/head").visible).toBe(true);
    // The controller head sits 3.5 cm in front of and 1 cm above the grip origin.
    expectVec(node("xr-input/0/grip/model/head").getWorldPosition(), [-0.3, 1.01, -0.035]);
    // The pointer is a 2 m box centred 1 m along the ray, which points along world -X from (0.1, 1.2, 0).
    expect(node("xr-input/0/target-ray/pointer").visible).toBe(true);
    expectVec(node("xr-input/0/target-ray/pointer").getWorldPosition(), [-0.9, 1.2, 0]);
    // Slot 1 has a hand and no grip pose.
    expect(node("xr-input/1/grip").visible).toBe(false);
    expect(node("xr-input/1/hand").visible).toBe(true);
    XR_HAND_JOINT_NAMES.forEach((name, index) => {
      expect(node(`xr-input/1/hand/${name}`).visible, name).toBe(true);
      expectVec(node(`xr-input/1/hand/${name}`).getWorldPosition(), [0.3 + index * 0.01, 1, -0.2]);
      expectVec(node(`xr-input/1/hand/${name}/model`).getWorldPosition(), [0.3 + index * 0.01, 1, -0.2]);
      expect(node(`xr-input/1/hand/${name}/model`).visible, name).toBe(true);
      expect(node(`xr-input/1/hand/${name}/model`).scale).toBeCloseTo(0.02, 12); // twice the 1 cm joint radius
    });
    // The slot's own accessors return the registry's handles.
    expect(rig.slot(0).grip).toBe(node("xr-input/0/grip"));
    expect(rig.slot(1).joint("wrist")).toBe(node("xr-input/1/hand/wrist"));
    app.dispose();
  });

  it("keeps following after the app adds its own nodes, including one parented to a grip", () => {
    const { app, replacements } = emptyApp();
    const rig = xr.inputRig({ nodes: app.nodes, controllerModels: true });
    rig.update(sample([controller(11, "left", pose(1, 1, 1))]));
    const gripBefore = app.nodes.get("xr-input/0/grip");

    // The app adds a sword under the grip and an unrelated node: both replace the scene in this app.
    app.nodes.add!(group("sword", []).position(0, 0, -0.5).runtime({ id: "sword" }), { parent: rig.slot(0).grip.id });
    app.nodes.add!(group("lamp", []).runtime({ id: "lamp" }));
    expect(replacements()).toBe(4);
    expect(app.nodes.get("xr-input/0/grip")).not.toBe(gripBefore);

    // The pose set before the replacements is still there, and the sword hangs off it.
    expectVec(app.nodes.get("xr-input/0/grip")!.getWorldPosition(), [1, 1, 1]);
    expect(app.nodes.get("xr-input/0/grip")!.visible).toBe(true);
    expectVec(app.nodes.get("sword")!.getWorldPosition(), [1, 1, 0.5]);

    // The next frame moves the current nodes: the sword follows.
    rig.update(sample([controller(11, "left", sideways(0, 2, 0))]));
    expectVec(app.nodes.get("xr-input/0/grip")!.getWorldPosition(), [0, 2, 0]);
    expectVec(app.nodes.get("sword")!.getWorldPosition(), [-0.5, 2, 0]); // local -Z is world -X
    expect(app.nodes.get("xr-input/0/grip/model/handle")!.visible).toBe(true);

    // Tracking lost: hidden through the current handles.
    rig.update(sample([controller(11, "left", null)]));
    expect(app.nodes.get("xr-input/0/grip")!.visible).toBe(false);
    expect(app.nodes.get("xr-input/0/grip/model/handle")!.visible).toBe(false);
    app.dispose();
  });

  it("comes back after the app replaces its whole scene", () => {
    const { app } = emptyApp();
    const rig = xr.inputRig({ nodes: app.nodes, handModels: true });
    rig.update(sample([controller(11, "left", pose(1, 0, 0))], [hand(11, [0, 1, 0])]));
    expect(app.nodes.get("xr-input/0/hand/wrist")!.visible).toBe(true);

    // A level change: every node added at runtime is dropped, the rig's included.
    app.setScene(scene().toJSON() as AuraSceneSnapshot);
    expect(app.nodes.ids().filter((id) => id.startsWith("xr-input/"))).toEqual([]);

    // The next frame sample recreates the slot's nodes and poses them.
    rig.update(sample([controller(11, "left", pose(2, 0, 0))], [hand(11, [0, 1.5, 0])]));
    expectVec(app.nodes.get("xr-input/0/grip")!.getWorldPosition(), [2, 0, 0]);
    expect(app.nodes.get("xr-input/0/grip")!.visible).toBe(true);
    expectVec(app.nodes.get("xr-input/0/hand/wrist")!.getWorldPosition(), [0, 1.5, 0]);
    expect(app.nodes.get("xr-input/0/hand/wrist/model")!.visible).toBe(true);
    // Slot 1 was never touched by this sample; reading it recreates it, hidden.
    expect(rig.slot(1).grip.visible).toBe(false);
    expect(app.nodes.get("xr-input/1/grip")).toBe(rig.slot(1).grip);
    app.dispose();
  });

  it("adds a third slot mid-session without losing the first two", () => {
    const { app } = emptyApp();
    const rig = xr.inputRig({ nodes: app.nodes });
    rig.update(sample([controller(11, "left", pose(1, 0, 0)), controller(12, "right", pose(2, 0, 0))]));
    rig.update(sample([controller(11, "left", pose(1, 0, 0)), controller(12, "right", pose(2, 0, 0)), controller(13, "left", pose(3, 0, 0))]));
    expect(rig.slots).toHaveLength(3);
    for (const [index, x] of [[0, 1], [1, 2], [2, 3]] as const) {
      expectVec(app.nodes.get(`xr-input/${index}/grip`)!.getWorldPosition(), [x, 0, 0]);
      expect(app.nodes.get(`xr-input/${index}/grip`)!.visible).toBe(true);
    }
    app.dispose();
  });

  it("dispose removes the rig's nodes and what the app parented under them, and leaves the rest", () => {
    const { app } = emptyApp();
    app.nodes.add!(group("mine", []).runtime({ id: "mine" }));
    const rig = xr.inputRig({ nodes: app.nodes, controllerModels: true, pointers: true, handModels: true });
    app.nodes.add!(group("sword", []).runtime({ id: "sword" }), { parent: rig.slot(0).grip.id });
    rig.update(sample([controller(11, "left", pose(0, 1, 0))]));
    expect(app.nodes.ids().filter((id) => id.startsWith("xr-input/")).length).toBeGreaterThan(100);
    rig.dispose();
    expect(app.nodes.ids()).toEqual(["mine"]);
    expect(() => rig.update(sample([controller(11, "left", pose(0, 1, 0))]))).not.toThrow();
    expect(app.nodes.ids()).toEqual(["mine"]);
    app.dispose();
  });
});

describe("xr input rig in an app whose scene already has content", () => {
  // In a browser, an app with drawable content mounts a compiled scene and `add` no longer replaces the scene
  // (measured in the browser spec). Headless there is no renderer, so the scene is still replaced on every
  // add: this test covers "authored content present", not the compiled path.
  it("follows poses and cleans up when the authored scene is not empty", () => {
    const app = createAuraApp(undefined as never, { scene: scene().add(primitives.box({ name: "floor" })), autoStart: false });
    const rig = xr.inputRig({ nodes: app.nodes, controllerModels: true });
    rig.update(sample([controller(11, "right", sideways(0.5, 1, -1))]));
    expectVec(app.nodes.get("xr-input/0/grip")!.getWorldPosition(), [0.5, 1, -1]);
    expect(app.nodes.get("xr-input/0/grip/model/trigger")!.visible).toBe(true);
    expect(rig.slot(0).grip).toBe(app.nodes.get("xr-input/0/grip"));
    rig.dispose();
    expect(app.nodes.ids().filter((id) => id.startsWith("xr-input/"))).toEqual([]);
    app.dispose();
  });
});
