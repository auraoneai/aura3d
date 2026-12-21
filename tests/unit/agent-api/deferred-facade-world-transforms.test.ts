// Before the deferred public app finishes booting, its node handles compose parent transforms exactly like the
// mounted registry (getWorldPosition / Quaternion / Scale / Direction, localToWorld, worldToLocal, bounds), and the
// same calls answer identically once the core app has mounted.

import { describe, expect, it } from "vitest";
import { createAuraApp, scene } from "../../../packages/engine/src/public/index";
import { group, primitives } from "../../../packages/engine/src/agent-api/index";
import type { AuraRuntimeNodeHandle } from "../../../packages/engine/src/agent-api/nodes/types/runtime";

const close = (a: readonly number[], b: readonly number[], digits = 5): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));
};

function read(handle: AuraRuntimeNodeHandle) {
  return {
    position: handle.getWorldPosition(),
    quaternion: [...handle.getWorldQuaternion()],
    scale: handle.getWorldScale(),
    direction: handle.getWorldDirection!(),
    l2w: handle.localToWorld!([0, 1, 0]),
    w2l: handle.worldToLocal!([1, 2, 3])
  };
}

function hierarchyScene() {
  const box = primitives.box().position(1, 2, 3).rotation(0, 0.4, 0).scale(0.5).runtime({ id: "box" });
  const inner = group("inner", [box], { position: [0, 1, 0], rotation: [0.3, 0, 0], scale: 2 });
  const outer = group("outer", [inner], { position: [10, 0, -4], rotation: [0, Math.PI / 2, 0] }).runtime({ id: "outer" });
  return scene().add(outer).add(primitives.sphere().position(-2, 0, 0).runtime({ id: "free" }));
}

describe("deferred facade node handles compose parent transforms", () => {
  // One app: a second createAuraApp in this file would find the core module cached and mount synchronously.
  it("pre-mount world queries, parent moves and nodes.add({ parent }) match the mounted registry", async () => {
    const app = createAuraApp(null, { autoStart: false, scene: hierarchyScene() });
    const box = app.nodes.require("box");
    expect(app.nodes.all().some((h) => h.id.startsWith("__aura_anonymous_"))).toBe(false); // still the facade
    const before = read(box);
    // Local position is not the world position: the two groups move, rotate and scale it.
    expect(box.position).toEqual([1, 2, 3]);
    expect(Math.hypot(before.position[0] - 1, before.position[1] - 2, before.position[2] - 3)).toBeGreaterThan(1);
    close(app.nodes.require("free").getWorldPosition(), [-2, 0, 0]);
    close(box.bounds().center, before.position);

    // A pre-mount parent move carries the child; an added child composes under its parent.
    app.nodes.require("outer").setPosition(0, 5, 0);
    const added = app.nodes.add!(primitives.box().position(0, 0, 2).runtime({ id: "child" }), { parent: "outer" });
    const moved = read(box);
    close([moved.position[0] - before.position[0], moved.position[1] - before.position[1], moved.position[2] - before.position[2]], [-10, 5, 4]);
    // outer rotates +90 deg about Y: local +Z maps to world +X.
    const childBefore = added.getWorldPosition();
    close(childBefore, [2, 5, 0]);
    const visited: string[] = [];
    app.nodes.require("outer").traverse((h) => { visited.push(h.id); });
    expect(visited).toEqual(["outer", "box", "child"]);

    await app.ready();
    const after = read(app.nodes.require("box"));
    close(moved.position, after.position);
    close(moved.quaternion, after.quaternion);
    close(moved.scale, after.scale);
    close(moved.direction, after.direction);
    close(moved.l2w, after.l2w);
    close(moved.w2l, after.w2l);
    close(app.nodes.require("child").getWorldPosition(), childBefore);
    // The handle taken before mount now forwards to the live one.
    close(read(box).position, after.position);
    app.dispose();
  });
});
