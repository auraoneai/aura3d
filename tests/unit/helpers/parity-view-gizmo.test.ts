import { describe, expect, it } from "vitest";
import { helpers } from "../../../packages/engine/src/agent-api/index.js";
import { createViewGizmoController, projectViewGizmoAxes, viewGizmoKey, viewGizmoPose } from "../../../packages/engine/src/agent-api/nodes/viewGizmo.js";
import { createOrbitRig } from "../../../packages/engine/src/agent-api/camera/rigs/orbit.js";
import type { AuraApp, AuraVec3 } from "../../../packages/engine/src/agent-api/nodes/types.js";
import type { AuraCameraPose } from "../../../packages/engine/src/contracts/camera.js";

// three.js r187 parity, ViewHelper: axis projection for the current camera, hit testing and the camera
// snap when an axis is selected. The DOM half is covered by tests/browser/parity-view-gizmo.spec.ts.

type FrameCallback = (frame: { readonly dt: number }) => void;

function fakeApp(initial: Partial<AuraCameraPose> = {}, rig: unknown = { id: "static", update: () => initial }) {
  let pose: AuraCameraPose = { position: [3, 2, 4], target: [0, 0, 0], up: [0, 1, 0], roll: 0, fov: 50, near: 0.1, far: 100, ...initial };
  const callbacks = new Set<FrameCallback>();
  const sets: Partial<AuraCameraPose>[] = [];
  const app = {
    camera: {
      presented: () => pose,
      setPose: (next: Partial<AuraCameraPose>) => { sets.push(next); pose = { ...pose, ...next }; },
      rig
    },
    onFrame: (callback: FrameCallback) => { callbacks.add(callback); return () => { callbacks.delete(callback); }; }
  } as unknown as Pick<AuraApp, "camera" | "onFrame">;
  return { app, sets, callbacks, pose: () => pose, step: (dt: number) => { for (const callback of [...callbacks]) callback({ dt }); } };
}

const length = (v: AuraVec3) => Math.hypot(v[0], v[1], v[2]);

describe("view gizmo projection", () => {
  it("R187-784 selects every signed keyboard axis from the presented worker pose", () => {
    const { app, pose } = fakeApp();
    const presented: AuraCameraPose = { ...pose(), position: [10, 5, 4], target: [10, 0, 4] };
    const controller = createViewGizmoController(app, { duration: 0 }, () => presented);
    for (const [index, key] of ["x", "y", "z"].entries()) for (const shift of [false, true]) {
      controller.snapTo(viewGizmoKey(key, shift)!);
      const offset = pose().position.map((value, i) => value - presented.target[i]!);
      expect(length(offset as unknown as AuraVec3)).toBe(5);
      expect(offset[index]).toBe(shift ? -5 : 5);
      expect(pose().target).toEqual(presented.target);
    }
    expect(viewGizmoKey("Escape", false)).toBeUndefined();
    controller.dispose();
  });
  it("places each axis end where that world axis points on screen", () => {
    const points = projectViewGizmoAxes({ position: [0, 0, 5], target: [0, 0, 0] }, 100);
    const at = (axis: string) => points.find((point) => point.axis === axis)!;
    // Camera on +Z: +X right, +Y up (smaller y), +Z towards the camera in the centre.
    expect(at("+x").x).toBeGreaterThan(80);
    expect(at("+x").y).toBeCloseTo(50, 9);
    expect(at("-x").x).toBeLessThan(20);
    expect(at("+y").y).toBeLessThan(20);
    expect(at("+y").x).toBeCloseTo(50, 9);
    expect(at("-y").y).toBeGreaterThan(80);
    expect(at("+z").x).toBeCloseTo(50, 9);
    expect(at("+z").y).toBeCloseTo(50, 9);
    expect(at("+z").depth).toBeCloseTo(1, 9);
    expect(at("-z").depth).toBeCloseTo(-1, 9);
    // Sorted far to near, so the nearest end is drawn last and picked first.
    expect(points[0]!.axis).toBe("-z");
    expect(points[5]!.axis).toBe("+z");
    for (const point of points) {
      expect(point.x - point.radius).toBeGreaterThanOrEqual(0);
      expect(point.x + point.radius).toBeLessThanOrEqual(100);
      expect(point.y - point.radius).toBeGreaterThanOrEqual(0);
      expect(point.y + point.radius).toBeLessThanOrEqual(100);
    }
  });

  it("follows the camera: from +X, the +Z axis points left; roll turns the gizmo; a vertical view stays finite", () => {
    const side = projectViewGizmoAxes({ position: [5, 0, 0], target: [0, 0, 0] }, 100);
    expect(side.find((point) => point.axis === "+z")!.x).toBeLessThan(20);
    expect(side.find((point) => point.axis === "+x")!.depth).toBeCloseTo(1, 9);
    const rolled = projectViewGizmoAxes({ position: [0, 0, 5], target: [0, 0, 0], roll: Math.PI / 2 }, 100);
    const up = rolled.find((point) => point.axis === "+y")!;
    expect(Math.abs(up.y - 50)).toBeLessThan(1e-6);
    expect(Math.abs(up.x - 50)).toBeGreaterThan(30);
    const top = projectViewGizmoAxes({ position: [0, 5, 0], target: [0, 0, 0] }, 100);
    for (const point of top) expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
    expect(top[5]!.axis).toBe("+y");
    expect(() => projectViewGizmoAxes({ position: [0, 0, 5], target: [0, 0, 0] }, 0)).toThrow(/size/);
  });

  it("computes the pose that looks along an axis at the same distance", () => {
    const from = { position: [3, 2, 4] as AuraVec3, target: [1, 0, 0] as AuraVec3 };
    const distance = length([2, 2, 4]);
    const right = viewGizmoPose("+x", from);
    expect(right.position[0]).toBeCloseTo(1 + distance, 9);
    expect(right.position.slice(1)).toEqual([0, 0]);
    expect(right.up).toEqual([0, 1, 0]);
    expect(viewGizmoPose("+y", from).up).toEqual([0, 0, -1]);
    expect(viewGizmoPose("-y", from).up).toEqual([0, 0, 1]);
    expect(viewGizmoPose("-z", from).position[2]).toBeCloseTo(-distance, 9);
    expect(() => viewGizmoPose("w" as never, from)).toThrow(/axis/);
  });
});

describe("view gizmo controller", () => {
  it("picks the axis end under a point, nearest first", () => {
    const { app } = fakeApp({ position: [0, 0, 5] });
    const controller = helpers.viewGizmoController(app);
    const points = controller.axes(128);
    const x = points.find((point) => point.axis === "+x")!;
    expect(controller.pick(x.x, x.y, 128)).toBe("+x");
    expect(controller.pick(x.x + x.radius - 0.5, x.y, 128)).toBe("+x");
    expect(controller.pick(x.x + x.radius + 0.5, x.y, 128)).toBeUndefined();
    // +Z and -Z overlap in the centre; the one facing the camera wins.
    expect(controller.pick(64, 64, 128)).toBe("+z");
    expect(controller.pick(2, 2, 128)).toBeUndefined();
  });

  it("animates the camera along a great circle to the selected axis, keeping its distance", () => {
    const { app, sets, callbacks, pose, step } = fakeApp();
    const controller = helpers.viewGizmoController(app, { duration: 0.5 });
    const distance = length(pose().position);
    controller.snapTo("+x");
    expect(controller.animating).toBe(true);
    expect(callbacks.size).toBe(1);
    const path: AuraVec3[] = [];
    for (let i = 0; i < 10; i += 1) { step(0.05); path.push(pose().position); }
    expect(controller.animating).toBe(false);
    expect(callbacks.size).toBe(0);
    expect(sets).toHaveLength(10);
    for (const position of path) expect(length(position)).toBeCloseTo(distance, 9);
    // Monotonic approach, ending exactly on the axis.
    const toGoal = path.map((position) => Math.hypot(position[0] - distance, position[1], position[2]));
    for (let i = 1; i < toGoal.length; i += 1) expect(toGoal[i]!).toBeLessThan(toGoal[i - 1]!);
    expect(pose().position[0]).toBeCloseTo(distance, 9);
    expect(pose().position[1]).toBeCloseTo(0, 9);
    expect(pose().position[2]).toBeCloseTo(0, 9);
    expect(pose().up).toEqual([0, 1, 0]);
    expect(pose().target).toEqual([0, 0, 0]);
  });

  it("handles the top view, the opposite side and an instant snap", () => {
    const top = fakeApp({ position: [0, 0, 5] });
    helpers.viewGizmoController(top.app, { duration: 0 }).snapTo("+y");
    expect(top.callbacks.size).toBe(0);
    expect(top.pose().position[1]).toBeCloseTo(5, 9);
    expect(top.pose().up).toEqual([0, 0, -1]);

    // Front to back: the direction is exactly reversed; the camera must go round, not through the target.
    const back = fakeApp({ position: [0, 0, 5] });
    const controller = helpers.viewGizmoController(back.app, { duration: 1 });
    controller.snapTo("-z");
    let nearest = Infinity;
    for (let i = 0; i < 20; i += 1) { back.step(0.05); nearest = Math.min(nearest, length(back.pose().position)); }
    expect(nearest).toBeCloseTo(5, 6);
    expect(back.pose().position[2]).toBeCloseTo(-5, 9);
    expect(Math.abs(back.pose().position[0])).toBeLessThan(1e-9);
  });

  it("turns around a given target, reports the selection and lets the caller cancel", () => {
    const { app, pose, sets } = fakeApp({ position: [0, 0, 5] });
    const seen: string[] = [];
    const controller = helpers.viewGizmoController(app, { duration: 0, target: () => [0, 1, 0], onSelect: (axis) => { seen.push(axis); return axis !== "-x"; } });
    controller.snapTo("+x");
    expect(pose().target).toEqual([0, 1, 0]);
    expect(pose().position[0]).toBeCloseTo(Math.hypot(1, 5), 9);
    expect(pose().position[1]).toBeCloseTo(1, 9);
    const before = sets.length;
    controller.snapTo("-x");
    expect(sets).toHaveLength(before);
    expect(seen).toEqual(["+x", "-x"]);
    controller.dispose();
    controller.dispose();
    expect(controller.disposed).toBe(true);
    expect(() => controller.snapTo("+z")).toThrow(/disposed/);
  });

  it("drives an orbit rig through its own angle targets, the short way round", () => {
    const rig = createOrbitRig({ distance: 5, yaw: 170, pitch: 20 });
    const calls: [number, number][] = [];
    const wrapped = { ...rig, setAngles: (yaw: number, pitch: number) => { calls.push([yaw, pitch]); rig.setAngles(yaw, pitch); } };
    const yaw = (170 * Math.PI) / 180, pitch = (20 * Math.PI) / 180;
    const { app, sets } = fakeApp({ position: [Math.sin(yaw) * Math.cos(pitch) * 5, Math.sin(pitch) * 5, Math.cos(yaw) * Math.cos(pitch) * 5] }, wrapped);
    const controller = helpers.viewGizmoController(app);
    controller.snapTo("-z");
    // From yaw 170 to the back view (180), not to -180.
    expect(calls[0]![0]).toBeCloseTo(180, 6);
    expect(calls[0]![1]).toBe(0);
    controller.snapTo("+y");
    expect(calls[1]![1]).toBe(90);
    // The rig owns the motion: no pose override, no frame subscription.
    expect(sets).toHaveLength(0);
    expect(controller.animating).toBe(false);
  });

  it("requires a camera controller and a valid duration", () => {
    expect(() => helpers.viewGizmoController({ onFrame: () => () => undefined } as never)).toThrow(/app\.camera/);
    expect(() => helpers.viewGizmoController(fakeApp().app, { duration: -1 })).toThrow(/duration/);
    expect(() => helpers.viewGizmo({ ...fakeApp().app, nodes: {} } as never)).toThrow(/canvas/);
  });
});
