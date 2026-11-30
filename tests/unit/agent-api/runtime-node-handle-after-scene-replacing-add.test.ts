/**
 * Characterization of an existing defect in the runtime node registry (`app.nodes`). It is not fixed here.
 *
 * When an app has no compiled scene mounted, `app.nodes.add` and `app.nodes.remove` fall back to replacing the
 * whole scene through `app.setScene` (packages/engine/src/agent-api/app/runtimeNodes.ts, the block commented
 * "Legacy seam (C-37 PR 0b-1): append to the snapshot and remount"). `setScene` calls `registry.reset`, which
 * builds new handles for every node. A handle obtained before that call:
 *   - is no longer what `app.nodes.get(id)` returns,
 *   - still accepts `setPosition`, `setVisible`, `setScale` and `attach` without throwing,
 *   - reads back its own writes, so it looks healthy,
 *   - and has no effect on the node the app draws.
 * No warning or error is recorded.
 *
 * An app has no compiled scene when its scene contains nothing drawable (a browser app then never mounts the
 * production renderer; measured in tests/browser/parity-xr-input-rig.spec.ts, where the same adds make 0 scene
 * replacements once the scene has one drawable node), and always when headless, as in this file.
 *
 * Code that adds nodes one by one and keeps the returned handles (a rig, a pool, a HUD) breaks silently in
 * such an app. Until the registry is fixed, look handles up by id with `app.nodes.get(id)` at the point of
 * use. The assertions below describe today's behaviour. The ones marked DEFECT should be inverted by a fix.
 */
import { describe, expect, it } from "vitest";
import { createAuraApp, group, primitives, scene } from "../../../packages/engine/src/public/index";

function emptyApp() {
  const app = createAuraApp(undefined as never, { scene: scene(), autoStart: false });
  let sceneReplacements = 0;
  const setScene = app.setScene.bind(app);
  (app as { setScene: typeof app.setScene }).setScene = (next) => { sceneReplacements += 1; return setScene(next); };
  return { app, sceneReplacements: () => sceneReplacements };
}

describe("app.nodes handles after an add that replaces the scene (existing defect, characterized)", () => {
  it("add replaces the scene once per call when no compiled scene is mounted", () => {
    const { app, sceneReplacements } = emptyApp();
    app.nodes.add!(group("g", []).runtime({ id: "g" }));
    app.nodes.add!(primitives.box({ scale: 0.2 }).runtime({ id: "c" }), { parent: "g" });
    app.nodes.remove!("c");
    expect(sceneReplacements()).toBe(3);
    app.dispose();
  });

  it("DEFECT: a handle kept across a later add is replaced, and writes to it are silently lost", () => {
    const { app } = emptyApp();
    const kept = app.nodes.add!(group("g", []).runtime({ id: "g" }));
    expect(app.nodes.get("g")).toBe(kept);

    app.nodes.add!(primitives.box({ scale: 0.2 }).runtime({ id: "c" }), { parent: "g" });
    expect(app.nodes.get("g")).not.toBe(kept); // DEFECT: the registry now holds a different handle for "g"

    // Nothing signals that `kept` is dead: the calls succeed and read back.
    expect(() => { kept.setPosition(1, 2, 3); kept.setVisible(false); kept.setScale(2); }).not.toThrow();
    expect(kept.position).toEqual([1, 2, 3]);
    expect(kept.visible).toBe(false);

    // DEFECT: the node the app holds did not move and is still visible; its child stayed at the origin.
    expect(app.nodes.get("g")!.position).toEqual([0, 0, 0]);
    expect(app.nodes.get("g")!.visible).toBe(true);
    expect(app.nodes.get("c")!.getWorldPosition()).toEqual([0, 0, 0]);

    // DEFECT: nothing was reported.
    expect(app.diagnostics().errors).toEqual([]);
    expect(app.diagnostics().warnings.filter((warning) => /REMOUNT|stale|handle/i.test(warning))).toEqual([]);
    app.dispose();
  });

  it("DEFECT: a hidden group stays hidden when shown through the handle add returned, once a child was added", () => {
    const { app } = emptyApp();
    const groupHandle = app.nodes.add!(group("g", []).runtime({ id: "g" }));
    groupHandle.setVisible(false);
    app.nodes.add!(primitives.box({ scale: 0.2 }).runtime({ id: "c" }), { parent: "g" });

    groupHandle.setVisible(true);
    expect(groupHandle.visible).toBe(true);           // the kept handle says shown
    expect(app.nodes.get("g")!.visible).toBe(false);  // DEFECT: the node the app draws is still hidden
    app.dispose();
  });

  it("an unrelated add or remove also replaces the handles of every other node", () => {
    const { app } = emptyApp();
    app.nodes.add!(group("g", []).runtime({ id: "g" }));
    const beforeAdd = app.nodes.get("g");
    app.nodes.add!(group("unrelated", []).runtime({ id: "unrelated" }));
    const beforeRemove = app.nodes.get("g");
    expect(beforeRemove).not.toBe(beforeAdd);
    app.nodes.remove!("unrelated");
    expect(app.nodes.get("g")).not.toBe(beforeRemove);
    app.dispose();
  });

  it("what does work: the current handle, looked up by id, and state set through it survives replacements", () => {
    const { app } = emptyApp();
    app.nodes.add!(group("g", []).runtime({ id: "g" }));
    app.nodes.add!(primitives.box({ scale: 0.2 }).position(0, 0, -1).runtime({ id: "c" }), { parent: "g" });

    app.nodes.get("g")!.setPosition(4, 5, 6);
    app.nodes.get("g")!.setVisible(false);
    expect(app.nodes.get("c")!.getWorldPosition()).toEqual([4, 5, 5]);

    // Two more replacements: position, visibility and parenting are all carried over to the new handles.
    app.nodes.add!(group("other", []).runtime({ id: "other" }));
    app.nodes.remove!("other");
    expect(app.nodes.get("g")!.position).toEqual([4, 5, 6]);
    expect(app.nodes.get("g")!.visible).toBe(false);
    expect(app.nodes.get("c")!.getWorldPosition()).toEqual([4, 5, 5]);
    app.dispose();
  });

  it("what does work: one add of a whole subtree registers every node that has a runtime id", () => {
    const { app, sceneReplacements } = emptyApp();
    app.nodes.add!(group("root", [
      group("arm", [primitives.box({ scale: 0.1 }).runtime({ id: "root/arm/hand" })]).runtime({ id: "root/arm" })
    ]).runtime({ id: "root" }));
    expect(sceneReplacements()).toBe(1);
    expect([...app.nodes.ids()].sort()).toEqual(["root", "root/arm", "root/arm/hand"]);
    // Removing the root removes the subtree.
    expect(app.nodes.remove!("root")).toBe(true);
    expect(app.nodes.ids()).toEqual([]);
    app.dispose();
  });
});
