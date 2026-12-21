/**
 * The XR input rig on the lazily booting `createAuraApp` facade, before the core app exists (6.1.3: the first app of a
 * page boots the full runtime asynchronously). Pre-mount `setScene`, `nodes.remove` and `rig.dispose()` must drop the
 * rig's pending runtime nodes (and what the app parented under them) the way the core registry does, and the core app
 * must mount with exactly the surviving nodes. Every app is created and driven before the first await, while this
 * file's module graph has not loaded the runtime, so each really is the facade.
 *
 * Headless, no XR session: frame samples are passed to `rig.update` directly.
 */
import { describe, expect, it } from "vitest";
import { createAuraApp, group, primitives, scene, xr } from "../../../packages/engine/src/public/index";
import type { WebXRControllerSample, WebXRFrameSample } from "../../../packages/input/src/WebXRSessionController";
import { deferredRealApp, isDeferredFacade } from "../_support/fullAppRuntime";

const pose = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
function controller(id: number, gripMatrix: number[]): WebXRControllerSample {
  return { id, handedness: "left", targetRayMode: "tracked-pointer", profiles: [], triggerPressed: false, squeezePressed: false,
    primaryValue: 0, axes: [], gripMatrix, targetRayMatrix: null, hapticActuatorCount: 0 };
}
function sample(controllers: WebXRControllerSample[]): WebXRFrameSample {
  return {
    mode: "immersive-vr", referenceSpace: "local-floor", active: true, controllerCount: controllers.length, controllers,
    hitTestCount: 0, hitTests: [], hands: [], planes: [], anchors: [], depth: [], light: null,
    camera: { tracked: false, position: null, orientation: null, viewMatrix: null, projectionMatrix: null },
    capabilities: { handTracking: false, viewerPose: false, hitTest: false, haptics: false, referenceSpace: "local-floor",
      enabledFeatures: [], planeDetection: false, depthSensing: false, lightEstimation: false }
  };
}
const xrIds = (ids: readonly string[]): string[] => ids.filter((id) => id.startsWith("xr-input/"));

describe("xr input rig on a facade that has not booted", () => {
  it("drops the rig's pending nodes on setScene, rig.dispose and subtree remove, and the core mounts with the survivors", async () => {
    const replaced = createAuraApp(undefined as never, { scene: scene(), autoStart: false });
    const disposedRig = createAuraApp(undefined as never, { scene: scene(), autoStart: false });
    const removed = createAuraApp(undefined as never, { scene: scene(), autoStart: false });
    const apps = [replaced, disposedRig, removed];
    try {
      for (const app of apps) expect(isDeferredFacade(app)).toBe(true);

      // 1. setScene drops every node added at runtime, the rig's included; the next sample recreates them.
      const rigA = xr.inputRig({ nodes: replaced.nodes, controllerModels: true });
      rigA.update(sample([controller(11, pose(1, 0, 0))]));
      const before = replaced.nodes.get("xr-input/0/grip")!;
      expect(xrIds(replaced.nodes.ids()).length).toBeGreaterThan(0);
      replaced.setScene(scene().toJSON());
      expect(xrIds(replaced.nodes.ids())).toEqual([]);
      expect(replaced.nodes.get("xr-input/0/grip")).toBeUndefined();
      expect(() => before.setPosition(0, 0, 0)).toThrow(/RUNTIME_NODE_RETIRED/);
      rigA.update(sample([controller(11, pose(2, 0, 0))]));
      const recreated = xrIds(replaced.nodes.ids()).sort();
      expect(recreated.length).toBeGreaterThan(0);
      expect(replaced.nodes.get("xr-input/0/grip")!.getWorldPosition()).toEqual([2, 0, 0]);

      // 2. rig.dispose removes the rig's nodes and what the app parented under them, and leaves the rest.
      disposedRig.nodes.add!(group("mine", []).runtime({ id: "mine" }));
      const rigB = xr.inputRig({ nodes: disposedRig.nodes, controllerModels: true, pointers: true });
      const sword = disposedRig.nodes.add!(group("sword", []).runtime({ id: "sword" }), { parent: rigB.slot(0).grip.id });
      rigB.update(sample([controller(11, pose(0, 1, 0))]));
      expect(xrIds(disposedRig.nodes.ids()).length).toBeGreaterThan(10);
      expect(disposedRig.nodes.has("sword")).toBe(true);
      rigB.dispose();
      expect(disposedRig.nodes.ids()).toEqual(["mine"]);
      expect(() => sword.setPosition(1, 0, 0)).toThrow(/RUNTIME_NODE_RETIRED/);
      expect(() => rigB.update(sample([controller(11, pose(0, 1, 0))]))).not.toThrow();
      expect(disposedRig.nodes.ids()).toEqual(["mine"]);

      // 3. Removing a pending subtree root retires its descendants; a retired handle cannot remove a reused id.
      const root = removed.nodes.add!(group("root", [
        group("arm", [primitives.box().runtime({ id: "hand" })]).runtime({ id: "arm" })
      ]).runtime({ id: "root" }));
      const hand = removed.nodes.get("hand")!;
      removed.nodes.add!(group("keep", []).runtime({ id: "keep" }));
      expect(removed.nodes.remove!(root)).toBe(true);
      expect(removed.nodes.ids()).toEqual(["keep"]);
      expect(removed.nodes.remove!(hand)).toBe(false);
      expect(() => hand.setPosition(1, 0, 0)).toThrow(/RUNTIME_NODE_RETIRED/);
      const readded = removed.nodes.add!(primitives.box().runtime({ id: "hand" }));
      expect(removed.nodes.remove!(hand)).toBe(false);
      expect(removed.nodes.get("hand")).toBe(readded);

      // Everything above ran before any core app existed.
      for (const app of apps) expect(deferredRealApp(app)).toBeUndefined();
      await Promise.all(apps.map((app) => app.ready()));
      for (const app of apps) expect(deferredRealApp(app)).toBeDefined();

      // The core registries hold exactly the survivors, not the dropped generations as well.
      expect(xrIds(replaced.nodes.ids()).sort()).toEqual(recreated);
      expect(replaced.nodes.get("xr-input/0/grip")!.getWorldPosition()).toEqual([2, 0, 0]);
      expect(disposedRig.nodes.ids()).toEqual(["mine"]);
      expect([...removed.nodes.ids()].sort()).toEqual(["hand", "keep"]);
    } finally {
      for (const app of apps) app.dispose();
    }
  });
});
