/**
 * Scene-graph methods on `SceneNode`: lookAt, sub-tree lookup, traversals, attach / detach, world-space getters,
 * local/world conversion, rotate and translate on a local axis, copy, and the before / after render hooks.
 */
import { describe, expect, it } from "vitest";
import { DirectionalLight, Group, Mesh, PerspectiveCamera, Renderable, Scene, SceneNode, deserializeScene, serializeScene } from "@aura3d/scene";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import type { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";

const close = (actual: ArrayLike<number>, expected: readonly number[], digits = 5): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) expect(actual[i]).toBeCloseTo(expected[i]!, digits);
};

/** Quaternion for a rotation of `angle` radians about a unit axis. */
const axisAngle = (axis: readonly [number, number, number], angle: number): [number, number, number, number] => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};

/** The world direction a local axis points in, read from the node's world matrix. */
const worldAxis = (node: SceneNode, column: 0 | 1 | 2): number[] => {
  node.getWorldPosition(); // refreshes the world matrix
  const m = node.transform.worldMatrix;
  const v = [m[column * 4]!, m[column * 4 + 1]!, m[column * 4 + 2]!];
  const length = Math.hypot(v[0]!, v[1]!, v[2]!);
  return v.map((value) => value / length);
};

describe("SceneNode.lookAt", () => {
  it("turns a mesh's +Z toward the target and keeps +Y near up", () => {
    const mesh = new Mesh({ name: "turret" });
    mesh.lookAt([10, 0, 0]);
    close(worldAxis(mesh, 2), [1, 0, 0]);
    close(worldAxis(mesh, 1), [0, 1, 0]);
    close(mesh.getWorldDirection(), [1, 0, 0]);

    mesh.transform.setPosition(1, 2, 3);
    mesh.lookAt([1, 2, -7]);
    close(worldAxis(mesh, 2), [0, 0, -1]);
    close(mesh.getWorldPosition(), [1, 2, 3]);

    // A target above and ahead: forward tilts up, the X axis stays horizontal.
    mesh.transform.setPosition(0, 0, 0);
    mesh.lookAt([0, 3, 4]);
    close(worldAxis(mesh, 2), [0, 0.6, 0.8]);
    expect(worldAxis(mesh, 0)[1]).toBeCloseTo(0, 6);
  });

  it("turns a camera's and a light's view direction (-Z) toward the target", () => {
    const camera = new PerspectiveCamera();
    camera.transform.setPosition(0, 0, 5);
    camera.lookAt([0, 0, 0]);
    // Already looking down -Z at the origin: no rotation.
    close(camera.getWorldQuaternion(), [0, 0, 0, 1]);
    close(camera.getWorldDirection(), [0, 0, -1]);

    camera.lookAt([5, 0, 5]);
    close(camera.getWorldDirection(), [1, 0, 0]);
    close(worldAxis(camera, 2), [-1, 0, 0]);

    const light = new DirectionalLight("sun");
    light.transform.setPosition(0, 10, 0);
    light.lookAt([0, 0, 0]);
    close(light.getWorldDirection(), [0, -1, 0]);
    // The renderer's own direction read agrees once world transforms are updated (it reads the cached matrix).
    light.updateWorldTransform();
    close(light.getDirection(), [0, -1, 0]);
  });

  it("accounts for a rotated and moved parent", () => {
    const parent = new Group({ name: "parent" });
    parent.transform.setPosition(5, 0, 0);
    const turn = axisAngle([0, 1, 0], Math.PI / 2);
    parent.transform.setRotation(...turn);
    const child = new Mesh({ name: "child" });
    child.transform.setPosition(0, 0, 2); // world (7, 0, 0) after the parent's turn
    parent.addChild(child);
    close(child.getWorldPosition(), [7, 0, 0]);

    child.lookAt([7, 0, 10]);
    close(worldAxis(child, 2), [0, 0, 1]);
    // The stored rotation is local: it undoes the parent's quarter turn.
    close(child.transform.rotation, axisAngle([0, 1, 0], -Math.PI / 2));
  });

  it("honours a custom up vector and survives a target straight above", () => {
    const mesh = new Mesh({ name: "mesh" });
    mesh.lookAt([0, 0, 10], [1, 0, 0]);
    close(worldAxis(mesh, 2), [0, 0, 1]);
    close(worldAxis(mesh, 1), [1, 0, 0]);

    mesh.lookAt([0, 5, 0]); // parallel to the default up
    close(worldAxis(mesh, 2), [0, 1, 0]);
    const q = mesh.getWorldQuaternion();
    expect(Math.hypot(...q)).toBeCloseTo(1, 6);
    expect(q.every(Number.isFinite)).toBe(true);
  });

  it("leaves the rotation alone when the target is the node's own position, and rejects bad input", () => {
    const mesh = new Mesh({ name: "mesh" });
    mesh.transform.setPosition(1, 1, 1);
    mesh.lookAt([4, 1, 1]);
    const before = [...mesh.transform.rotation];
    mesh.lookAt([1, 1, 1]);
    close(mesh.transform.rotation, before);
    expect(() => mesh.lookAt([Number.NaN, 0, 0])).toThrow(/finite/);
    mesh.dispose();
    expect(() => mesh.lookAt([0, 0, 0])).toThrow(/disposed/);
  });
});

describe("SceneNode sub-tree lookup and traversal", () => {
  const tree = () => {
    const root = new Group({ name: "root" });
    const arm = new Group({ name: "arm" });
    const hand = new Mesh({ name: "hand" });
    const other = new Mesh({ name: "hand" }); // a second node with the same name, in another branch
    const leg = new Group({ name: "leg", visible: false });
    const foot = new Mesh({ name: "foot" });
    root.addChild(arm); arm.addChild(hand);
    root.addChild(leg); leg.addChild(foot); leg.addChild(other);
    hand.userData.role = "grip";
    foot.userData.role = "grip";
    return { root, arm, hand, other, leg, foot };
  };

  it("finds by name, id and property inside the sub-tree only", () => {
    const { root, arm, hand, other, leg, foot } = tree();
    expect(root.getObjectByName("hand")).toBe(hand); // depth-first: the arm branch comes first
    expect(leg.getObjectByName("hand")).toBe(other);
    expect(arm.getObjectByName("foot")).toBeUndefined();
    expect(root.getObjectByName("root")).toBe(root); // the node itself is included
    expect(root.getObjectById(foot.id)).toBe(foot);
    expect(arm.getObjectById(foot.id)).toBeUndefined();
    expect(root.getObjectByProperty("role", "grip")).toBe(hand);
    expect(root.getObjectsByProperty("role", "grip")).toEqual([hand, foot]);
    expect(root.getObjectByProperty("visible", false)).toBe(leg); // a field of the node
    expect(root.getObjectsByProperty("name", "hand")).toEqual([hand, other]);
    expect(root.getObjectByProperty("role", "none")).toBeUndefined();
  });

  it("traverseVisible skips hidden sub-trees and traverseAncestors walks up without the node", () => {
    const { root, hand, foot, leg } = tree();
    const seen: string[] = [];
    root.traverseVisible((node) => seen.push(node.name));
    expect(seen).toEqual(["root", "arm", "hand"]);
    leg.visible = true;
    const all: string[] = [];
    root.traverseVisible((node) => all.push(node.name));
    expect(all).toEqual(["root", "arm", "hand", "leg", "foot", "hand"]);
    root.visible = false;
    const none: string[] = [];
    root.traverseVisible((node) => none.push(node.name));
    expect(none).toEqual([]);

    const path: string[] = [];
    hand.traverseAncestors((node) => path.push(node.name));
    expect(path).toEqual(["arm", "root"]);
    const top: string[] = [];
    root.traverseAncestors((node) => top.push(node.name));
    expect(top).toEqual([]);
    expect(foot.parent).toBe(leg);
  });
});

describe("SceneNode world transforms", () => {
  it("returns current world position, rotation and scale without a scene update", () => {
    const parent = new Group({ name: "parent" });
    parent.transform.setPosition(5, 0, 0);
    parent.transform.setScale(2, 2, 2);
    parent.transform.setRotation(...axisAngle([0, 0, 1], Math.PI / 2));
    const child = new Mesh({ name: "child" });
    child.transform.setPosition(1, 0, 0);
    child.transform.setScale(1, 3, 1);
    parent.addChild(child);
    // (1, 0, 0) scaled by 2, turned a quarter about Z, moved by (5, 0, 0).
    close(child.getWorldPosition(), [5, 2, 0]);
    close(child.getWorldScale(), [2, 6, 2]);
    close(child.getWorldQuaternion(), axisAngle([0, 0, 1], Math.PI / 2));

    // A later change to the parent is seen at once.
    parent.transform.setPosition(0, 0, 0);
    close(child.getWorldPosition(), [0, 2, 0]);
  });

  it("converts points between local and world coordinates, both ways", () => {
    const parent = new Group({ name: "parent" });
    parent.transform.setPosition(0, 10, 0);
    const node = new Mesh({ name: "node" });
    node.transform.setPosition(1, 0, 0);
    node.transform.setScale(2, 2, 2);
    node.transform.setRotation(...axisAngle([0, 1, 0], Math.PI / 2));
    parent.addChild(node);
    // Local (0, 0, 1): scaled to (0, 0, 2), turned to (2, 0, 0), moved to (3, 10, 0).
    close(node.localToWorld([0, 0, 1]), [3, 10, 0]);
    close(node.worldToLocal([3, 10, 0]), [0, 0, 1]);
    const point: [number, number, number] = [0.3, -1.2, 4.5];
    close(node.worldToLocal(node.localToWorld(point)), point);
    expect(() => node.localToWorld([0, Number.POSITIVE_INFINITY, 0])).toThrow(/finite/);
  });

  it("rotates and translates on the node's own axes", () => {
    const node = new Mesh({ name: "node" });
    node.rotateY(Math.PI / 2);
    close(node.transform.rotation, axisAngle([0, 1, 0], Math.PI / 2));
    node.translateZ(3); // local +Z is world +X after the turn
    close(node.transform.position, [3, 0, 0]);
    node.translateX(2); // local +X is world -Z
    close(node.transform.position, [3, 0, -2]);
    node.translateY(1);
    close(node.transform.position, [3, 1, -2]);

    const spin = new Mesh({ name: "spin" });
    spin.rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
    // Local rotations compose on the right: first about X, then about the turned Z.
    close(worldAxis(spin, 0), [0, 0, 1]);
    close(worldAxis(spin, 1), [-1, 0, 0]);
    close(worldAxis(spin, 2), [0, -1, 0]);

    const axis = new Mesh({ name: "axis" });
    axis.rotateOnAxis([0, 5, 0], Math.PI); // the axis need not be unit length
    close(axis.transform.rotation, [0, 1, 0, 0]);
    axis.translateOnAxis([0, 0, 2], 1.5);
    close(axis.transform.position, [0, 0, -1.5]);
    expect(() => axis.rotateOnAxis([0, 0, 0], 1)).toThrow(/zero/);
    expect(() => axis.translateOnAxis([1, 0, 0], Number.NaN)).toThrow(/finite/);
  });
});

describe("SceneNode attach, detach and copy", () => {
  it("attach keeps the world transform under a new parent and detach keeps it at the top level", () => {
    const carrier = new Group({ name: "carrier" });
    carrier.transform.setPosition(10, 0, 0);
    carrier.transform.setRotation(...axisAngle([0, 1, 0], Math.PI / 2));
    carrier.transform.setScale(2, 2, 2);
    const cargo = new Mesh({ name: "cargo" });
    cargo.transform.setPosition(1, 2, 3);

    carrier.attach(cargo);
    expect(cargo.parent).toBe(carrier);
    close(cargo.getWorldPosition(), [1, 2, 3]);
    close(cargo.getWorldScale(), [1, 1, 1]);
    close(cargo.transform.scale, [0.5, 0.5, 0.5]);

    carrier.transform.setPosition(20, 0, 0); // the cargo follows now
    close(cargo.getWorldPosition(), [11, 2, 3]);

    expect(carrier.detach(cargo)).toBe(true);
    expect(cargo.parent).toBeNull();
    expect(carrier.children).toEqual([]);
    close(cargo.getWorldPosition(), [11, 2, 3]);
    close(cargo.transform.position, [11, 2, 3]);
    close(cargo.getWorldScale(), [1, 1, 1]);
    carrier.transform.setPosition(0, 0, 0); // and no longer follows
    close(cargo.getWorldPosition(), [11, 2, 3]);
    expect(carrier.detach(cargo)).toBe(false);
  });

  it("copy takes the source's own state and clones its children", () => {
    const template = new Group({ name: "lamp", renderOrder: 4, visible: false, layerMask: 6 });
    template.frustumCulled = false;
    template.transform.setPosition(0, 3, 0);
    template.transform.setScale(2, 1, 2);
    template.userData.info = { watts: 40, tags: ["warm"] };
    const hook = () => {};
    template.onBeforeRender = hook;
    template.onAfterRender = hook;
    const bulb = new Mesh({ name: "bulb" });
    bulb.transform.setPosition(0, -1, 0);
    template.addChild(bulb);

    const copy = new Group().copy(template);
    expect(copy.id).not.toBe(template.id);
    expect([copy.name, copy.renderOrder, copy.visible, copy.layerMask, copy.frustumCulled]).toEqual(["lamp", 4, false, 6, false]);
    expect(copy.onBeforeRender).toBe(hook);
    expect(copy.onAfterRender).toBe(hook);
    close(copy.transform.position, [0, 3, 0]);
    close(copy.transform.scale, [2, 1, 2]);
    expect(copy.userData).toEqual({ info: { watts: 40, tags: ["warm"] } });
    expect(copy.userData.info).not.toBe(template.userData.info); // a deep copy
    expect(copy.children.map((child) => child.name)).toEqual(["bulb"]);
    expect(copy.children[0]).not.toBe(bulb);
    close(copy.children[0]!.getWorldPosition(), [0, 2, 0]);
    expect(template.children).toEqual([bulb]);

    const shallow = new Group().copy(template, false);
    expect(shallow.children).toEqual([]);
    expect(shallow.copy(shallow)).toBe(shallow);
  });

  it("clone carries the after-render hook, and serialization rejects it like the before-render hook", () => {
    const node = new Mesh({ name: "hooked" });
    const hook = () => {};
    node.onAfterRender = hook;
    expect(node.clone().onAfterRender).toBe(hook);

    const scene = new Scene();
    const registered = scene.createMesh({ name: "hooked" });
    scene.root.addChild(registered);
    registered.onAfterRender = hook;
    expect(() => serializeScene(scene)).toThrow(/onAfterRender/);
    registered.onAfterRender = undefined;
    const restored = deserializeScene(serializeScene(scene));
    expect(restored.findByName("hooked")).toHaveLength(1);
    expect(restored.root.getObjectByName("hooked")).toBe(restored.findByName("hooked")[0]);
  });
});

describe("SceneNode.toJSON", () => {
  it("writes the node and its sub-tree as plain data that survives JSON text", () => {
    const rig = new Group({ name: "rig", renderOrder: 3, layerMask: 5 });
    rig.transform.setPosition(0, 2, 0);
    rig.transform.setScale(2, 2, 2);
    rig.frustumCulled = false;
    const lamp = new Mesh({ name: "lamp", visible: false });
    lamp.setRenderable(new Renderable({ geometry: "geometry:lamp", material: "material:brass", castShadow: false }));
    lamp.transform.setRotation(...axisAngle([0, 1, 0], Math.PI / 2));
    lamp.userData = { watts: 40, tags: ["warm", "dim"], nested: { on: true }, callback: () => {}, when: new Date(0), bad: Number.NaN };
    lamp.onAfterRender = () => {};
    rig.addChild(lamp);

    const json = rig.toJSON();
    expect(json).toMatchObject({ id: rig.id, name: "rig", type: "Group", visible: true, layerMask: 5, renderOrder: 3, frustumCulled: false });
    close(json.position, [0, 2, 0]);
    close(json.scale, [2, 2, 2]);
    close(json.quaternion, [0, 0, 0, 1]);
    // The matrix is what position, rotation and scale compose to.
    close(json.matrix, [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 2, 0, 1]);
    expect(json.renderable).toBeUndefined();

    const child = json.children[0]!;
    expect(child).toMatchObject({ name: "lamp", type: "Mesh", visible: false });
    expect(child.renderable).toEqual({ geometry: "geometry:lamp", material: "material:brass", castShadow: false, receiveShadow: true });
    close(child.quaternion, axisAngle([0, 1, 0], Math.PI / 2));
    // Functions and class instances are dropped; a non-finite number becomes null.
    expect(child.userData).toEqual({ watts: 40, tags: ["warm", "dim"], nested: { on: true }, bad: null });
    expect(child.children).toEqual([]);

    // JSON.stringify uses toJSON, and the result round-trips through text unchanged.
    expect(JSON.parse(JSON.stringify(rig))).toEqual(json);
    // A cycle in userData does not hang or throw.
    const loop: Record<string, unknown> = { name: "loop" };
    loop.self = loop;
    lamp.userData = { loop };
    expect(lamp.toJSON().userData).toEqual({ loop: { name: "loop" } });
  });
});

describe("render hooks", () => {
  it("calls onBeforeRender and then onAfterRender once per drawn node, in draw order", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16 });
    const device = renderer.device as MockRenderDevice;
    const scene = new Scene();
    const geometryLibrary = { "geometry:triangle": Geometry.triangle() };
    const materialLibrary = { "material:red": new UnlitMaterial({ color: [1, 0, 0, 1] }) };
    const events: string[] = [];
    const make = (name: string, renderOrder: number, hooks: "both" | "after" | "none"): Mesh => {
      const mesh = scene.createMesh({ name, renderOrder });
      scene.root.addChild(mesh);
      mesh.setRenderable(new Renderable({ geometry: "geometry:triangle", material: "material:red" }));
      mesh.frustumCulled = false;
      if (hooks === "both") mesh.onBeforeRender = (_renderer, node) => { events.push(`before:${node.name}:${device.getDiagnostics().drawCalls}`); };
      if (hooks !== "none") mesh.onAfterRender = (_renderer, node) => { events.push(`after:${node.name}:${device.getDiagnostics().drawCalls}`); };
      return mesh;
    };
    make("first", 0, "both");
    make("second", 1, "after");
    make("plain", 2, "none");
    const hidden = make("hidden", 3, "both");
    hidden.visible = false;

    const camera = scene.createPerspectiveCamera({ name: "camera" });
    scene.root.addChild(camera);
    camera.transform.setPosition(0, 0, 3);
    const source = { scene, geometryLibrary, materialLibrary };
    renderer.render(source, camera);
    // The draw-call counter is 0 before the first draw, 1 after it, and 2 after the second.
    expect(events).toEqual(["before:first:0", "after:first:1", "after:second:2"]);
    expect(device.getDiagnostics().drawCalls).toBe(3);

    events.length = 0;
    renderer.render(source, camera);
    expect(events.map((event) => event.split(":").slice(0, 2).join(":"))).toEqual(["before:first", "after:first", "after:second"]);
    renderer.dispose();
  });

  it("an item with only onAfterRender is drawn on its own and its hook runs once per frame", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16 });
    const device = renderer.device as MockRenderDevice;
    const seen: number[] = [];
    const received: unknown[] = [];
    const geometry = Geometry.triangle();
    const material = new UnlitMaterial();
    const items = [
      { geometry, material, label: "a", renderOrder: 0 },
      { geometry, material, label: "b", renderOrder: 1, onAfterRender: (item: unknown) => { seen.push(device.getDiagnostics().drawCalls); received.push(item); } },
      { geometry, material, label: "c", renderOrder: 2 }
    ];
    renderer.render({ renderItems: items, cameraPolicy: "identity" });
    expect(seen).toEqual([2]); // after the second draw, before the third
    expect(received[0]).toBe(items[1]); // the hook gets the caller's own item
    expect(device.getDiagnostics().drawCalls).toBe(3);
    renderer.render({ renderItems: items, cameraPolicy: "identity" });
    expect(seen).toHaveLength(2);
    renderer.dispose();
  });

  it("does not call onAfterRender when the draw fails", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16 });
    let after = 0;
    const item = {
      geometry: Geometry.triangle(), material: new UnlitMaterial(),
      onBeforeRender: () => { throw new Error("draw failed"); },
      onAfterRender: () => { after += 1; }
    };
    expect(() => renderer.render({ renderItems: [item], cameraPolicy: "identity" })).toThrow("draw failed");
    expect(after).toBe(0);
    renderer.dispose();
  });

  it("calls a render item's onAfterRender once for an instanced item drawn in several batches", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16 });
    const device = renderer.device as MockRenderDevice;
    let after = 0;
    let drawsAtAfter = -1;
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const instanceTransforms = new Float32Array(Array.from({ length: 3 }, () => identity).flat());
    const item = {
      geometry: Geometry.triangle(), material: new UnlitMaterial(), instanceTransforms,
      onBeforeRender: () => {},
      onAfterRender: () => { after += 1; drawsAtAfter = device.getDiagnostics().drawCalls; }
    };
    renderer.render({ renderItems: [item], cameraPolicy: "identity" });
    expect(after).toBe(1);
    expect(drawsAtAfter).toBe(device.getDiagnostics().drawCalls);
    expect(drawsAtAfter).toBeGreaterThan(0);
    renderer.dispose();
  });
});
