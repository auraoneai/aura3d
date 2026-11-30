/**
 * Scene-graph queries on the engine's runtime node handle (`app.nodes.require(id)`): lookAt, world direction,
 * local/world conversion, lookup by name / id / property, and the visible and ancestor traversals.
 */
import { describe, expect, it } from "vitest";
import { createAuraApp, game, group, primitives, scene } from "../../../packages/engine/src";

const headlessApp = (builder: ReturnType<typeof scene>) => createAuraApp(null, { autoStart: false, scene: builder });
const close = (actual: ArrayLike<number>, expected: readonly number[], digits = 5): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) expect(actual[i]).toBeCloseTo(expected[i]!, digits);
};

describe("runtime node handle: lookAt and world queries", () => {
  it("lookAt turns the node's forward axis (-Z) toward a world point", () => {
    const app = headlessApp(scene().add(primitives.box({ name: "turret" }).position(1, 2, 3).runtime(game.runtimeNode("turret"))));
    const turret = app.nodes.require("turret");
    close(turret.getWorldDirection!(), [0, 0, -1]);

    turret.lookAt!([11, 2, 3]);
    close(turret.getWorldDirection!(), [1, 0, 0]);
    close(turret.getWorldPosition(), [1, 2, 3]);

    turret.lookAt!([1, 2, 13]);
    close(turret.getWorldDirection!(), [0, 0, 1]);

    // Up and ahead: the direction is the normalized offset.
    turret.lookAt!([1, 5, -1]);
    close(turret.getWorldDirection!(), [0, 0.6, -0.8]);
    // The rotation is stored as the handle's ordinary Euler rotation.
    expect(turret.rotation.every(Number.isFinite)).toBe(true);
  });

  it("lookAt accounts for a rotated parent and ignores a target at the node itself", () => {
    const app = headlessApp(scene().add(
      group("carrier", [primitives.box({ name: "gun" }).position(0, 0, -2).runtime(game.runtimeNode("gun"))])
        .position(5, 0, 0).rotate(0, Math.PI / 2, 0).runtime(game.runtimeNode("carrier"))
    ));
    const gun = app.nodes.require("gun");
    // Local (0, 0, -2) under a quarter turn about Y at (5, 0, 0): world (3, 0, 0).
    close(gun.getWorldPosition(), [3, 0, 0]);
    gun.lookAt!([3, 0, -9]);
    close(gun.getWorldDirection!(), [0, 0, -1]);
    close(gun.getWorldPosition(), [3, 0, 0]);

    const before = [...gun.rotation];
    gun.lookAt!([3, 0, 0]);
    close(gun.rotation, before);
    expect(() => gun.lookAt!([Number.NaN, 0, 0])).toThrow(/finite/);
  });

  it("converts points between local and world coordinates", () => {
    const app = headlessApp(scene().add(
      group("rig", [primitives.box({ name: "tip" }).position(1, 0, 0).scale(2).runtime(game.runtimeNode("tip"))])
        .position(0, 10, 0).runtime(game.runtimeNode("rig"))
    ));
    const tip = app.nodes.require("tip");
    // Local (0, 1, 0): scaled to (0, 2, 0), moved by (1, 0, 0), then by the rig's (0, 10, 0).
    close(tip.localToWorld!([0, 1, 0]), [1, 12, 0]);
    close(tip.worldToLocal!([1, 12, 0]), [0, 1, 0]);
    const point = [0.4, -2.5, 7] as const;
    close(tip.worldToLocal!(tip.localToWorld!(point)), point);
    expect(() => tip.localToWorld!([0, Number.POSITIVE_INFINITY, 0])).toThrow(/finite/);
  });
});

describe("runtime node handle: lookup and traversal", () => {
  const build = () => headlessApp(scene().add(
    group("car", [
      primitives.cylinder({ name: "wheel", userData: { side: "left" } }).runtime(game.runtimeNode("wheel-l")),
      primitives.cylinder({ name: "wheel", userData: { side: "right" } }).runtime(game.runtimeNode("wheel-r")),
      group("cabin", [primitives.box({ name: "seat" }).runtime(game.runtimeNode("seat"))]).runtime(game.runtimeNode("cabin"))
    ]).runtime(game.runtimeNode("car"))
  ).add(primitives.box({ name: "seat" }).runtime(game.runtimeNode("loose-seat"))));

  it("finds by name, id and property inside the node's sub-tree only", () => {
    const app = build();
    const car = app.nodes.require("car");
    expect(car.getObjectByName!("wheel")?.id).toBe("wheel-l");
    expect(car.getObjectByName!("seat")?.id).toBe("seat"); // the loose seat is outside the sub-tree
    expect(car.getObjectByName!("car")).toBe(car);
    expect(car.getObjectByName!("none")).toBeUndefined();
    expect(car.getObjectById!("wheel-r")?.name).toBe("wheel");
    expect(car.getObjectById!("loose-seat")).toBeUndefined();
    expect(car.getObjectByProperty!("side", "right")?.id).toBe("wheel-r");
    expect(car.getObjectByProperty!("kind", "group")).toBe(car);
    expect(app.nodes.require("cabin").getObjectByProperty!("side", "left")).toBeUndefined();
  });

  it("traverseVisible skips hidden sub-trees and traverseAncestors walks up", () => {
    const app = build();
    const car = app.nodes.require("car");
    const ids = (visit: (cb: (handle: { id: string }) => void) => void): string[] => { const out: string[] = []; visit((handle) => { out.push(handle.id); }); return out; };
    const everything = ids((cb) => car.traverse(cb));
    expect(ids((cb) => car.traverseVisible!(cb))).toEqual(everything);

    app.nodes.require("cabin").setVisible(false);
    const visible = ids((cb) => car.traverseVisible!(cb));
    expect(visible).toEqual(everything.filter((id) => id !== "cabin" && id !== "seat"));
    expect(visible).toContain("wheel-l");

    expect(ids((cb) => app.nodes.require("seat").traverseAncestors!(cb))).toEqual(["cabin", "car"]);
    expect(ids((cb) => car.traverseAncestors!(cb))).toEqual([]);
    // Returning false stops the walk.
    const stopped: string[] = [];
    app.nodes.require("seat").traverseAncestors!((handle) => { stopped.push(handle.id); return false; });
    expect(stopped).toEqual(["cabin"]);
  });
});
