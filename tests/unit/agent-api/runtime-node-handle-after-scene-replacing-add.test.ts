import { describe, expect, it } from "vitest";
import { createAuraApp, group, material, primitives, scene } from "../../../packages/engine/src/public/index";
import { runtimeNodeQueryState } from "../../../packages/engine/src/agent-api/app/runtimeNodes";

const emptyApp = () => createAuraApp(undefined as never, { scene: scene(), autoStart: false });

describe("runtime handles across scene edits", () => {
  it("keeps a group and its descendants live across additions and removals without a mounted renderer", () => {
    const app = emptyApp();
    try {
      const parent = app.nodes.add!(group("g", []).runtime({ id: "g" }));
      parent.setPosition(1, 2, 3);
      parent.setScale(2);
      parent.setVisible(false);
      const child = app.nodes.add!(primitives.box().position(0, 0, -1).runtime({ id: "c" }), { parent: "g" });
      expect(app.nodes.get("g")).toBe(parent);
      expect(child.getWorldPosition()).toEqual([1, 2, 1]);

      const layers = child.layers;
      for (let cycle = 0; cycle < 100; cycle += 1) {
        const other = app.nodes.add!(group("other", []).runtime({ id: "other" }));
        expect(app.nodes.remove!(other)).toBe(true);
        expect(app.nodes.get("other")).toBeUndefined();
        expect(app.nodes.get("c")).toBe(child);
        expect(app.nodes.get("g")).toBe(parent);
        child.setPosition(cycle, 0, -1);
        expect(child.getWorldPosition()).toEqual([1 + 2 * cycle, 2, 1]);
      }
      layers.enable(3);
      expect(child.layers.isEnabled(3)).toBe(true);
      child.setPosition(0, 0, -1);
      parent.setPosition(4, 5, 6);
      parent.setVisible(true);
      expect(app.nodes.get("g")!.visible).toBe(true);
      expect(child.getWorldPosition()).toEqual([4, 5, 4]);
      expect(app.diagnostics().errors).toEqual([]);
    } finally {
      app.dispose();
    }
  });

  it("preserves explicit parenting, material and morph state across unrelated edits", async () => {
    const app = emptyApp();
    try {
      const parent = app.nodes.add!(group("g", []).runtime({ id: "g" }));
      const child = app.nodes.add!(primitives.box().position(1, 0, 0).runtime({ id: "c" }));
      parent.attach(child);
      parent.setPosition(2, 0, 0);
      const metal = material.metal({ color: "#aa4400" });
      child.setMaterial(metal);
      child.setMorphTarget("shape", 0.5);
      const other = app.nodes.add!(group("other", []).runtime({ id: "other" }));
      expect(app.nodes.remove!(other)).toBe(true);
      expect(parent.getObjectById?.("c")).toBe(child);
      expect(app.nodes.get("c")).toBe(child);
      expect(child.getWorldPosition()).toEqual([3, 0, 0]);
      // The compiled node state is the mounted core's: once the app has mounted, the handle taken before (on a cold
      // page, the lazily booting facade's) resolves to the core handle it was bound to.
      await app.ready();
      expect(runtimeNodeQueryState(child)?.node.material).toEqual(metal);
      expect(child.morphInfluence("shape")).toBe(0.5);
    } finally {
      app.dispose();
    }
  });

  it("retires removed subtrees and refreshes reused IDs on explicit scene replacement", () => {
    const app = emptyApp();
    try {
      const parent = app.nodes.add!(group("root", [
        group("arm", [primitives.box().runtime({ id: "hand" })]).runtime({ id: "arm" })
      ]).runtime({ id: "root" }));
      const hand = app.nodes.get("hand")!;
      expect([...app.nodes.ids()].sort()).toEqual(["arm", "hand", "root"]);
      expect(app.nodes.remove!(parent)).toBe(true);
      expect(app.nodes.ids()).toEqual([]);

      const readded = app.nodes.add!(primitives.box().runtime({ id: "hand" }));
      expect(app.nodes.remove!(hand)).toBe(false);
      expect(app.nodes.get("hand")).toBe(readded);

      app.setScene(scene().add(primitives.box().position(5, 0, 0).runtime({ id: "hand" })));
      const replacement = app.nodes.get("hand");
      expect(replacement).not.toBe(readded);
      expect(() => readded.setPosition(2, 0, 0)).toThrow(/RUNTIME_NODE_RETIRED/);
      expect(() => readded.setMorphTarget("shape", 1)).toThrow(/RUNTIME_NODE_RETIRED/);
      expect(replacement!.position).toEqual([5, 0, 0]);
      expect(app.nodes.remove!(readded)).toBe(false);
    } finally {
      app.dispose();
    }
  });
});
