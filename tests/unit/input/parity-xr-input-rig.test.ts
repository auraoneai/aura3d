/**
 * three.js r187 parity for XR input nodes: grip space, target-ray space and
 * hand joints as scene nodes that follow the input sources
 * (`renderer.xr.getControllerGrip(i)`, `getController(i)`, `getHand(i)`),
 * with the optional generic controller model, pointer ray and sphere hand.
 *
 * The session, frames, poses and input sources here are simulated objects that
 * feed known poses through the real `createAuraXRRuntime`, the real
 * `WebXRSessionController` and a real runtime node registry. The assertions
 * are on the world transforms the nodes end up with. Nothing in this file ran
 * on a headset or in a browser's WebXR implementation.
 */
import { describe, expect, it, vi } from "vitest";
import type { A3DXREventLike, A3DXRFrameLike, A3DXRInputSourceLike, A3DXRPlaneLike, A3DXRSessionLike } from "../../../packages/input/src/WebXRSessionController";
import { WebXRSessionController } from "../../../packages/input/src/WebXRSessionController";
import { group, primitives, scene, xr } from "../../../packages/engine/src/public/index";
import { createAuraRuntimeNodeRegistry, runtimeNodeQueryState } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { createAuraXRRuntime } from "../../../packages/engine/src/agent-api/xr/xrRuntime";
import { createXRInputRig, XR_HAND_JOINT_NAMES, type AuraXRInputEvent } from "../../../packages/engine/src/agent-api/xr/XRInputRig";
import type { AuraRuntimeNodeHandle, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import { normalizeGeometryAttributes } from "../../../packages/engine/src/agent-api/RootGeometry";
import { defineAuraAssets } from "../../../packages/engine/src/agent-api/nodes/assets";

type Quat = readonly [number, number, number, number];
type Vec3 = readonly [number, number, number];

/** Unit quaternion for a rotation of `radians` about a unit axis. */
const axisAngle = (axis: Vec3, radians: number): Quat => {
  const s = Math.sin(radians / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(radians / 2)];
};
/** Hamilton product a * b: apply b first, then a. */
const multiply = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
];
/** Rotate a vector by a unit quaternion: v' = v + 2w(q x v) + 2 q x (q x v). */
const rotate = (q: Quat, v: Vec3): Vec3 => {
  const [x, y, z, w] = q;
  const cx = y * v[2] - z * v[1], cy = z * v[0] - x * v[2], cz = x * v[1] - y * v[0];
  return [
    v[0] + 2 * (w * cx + y * cz - z * cy),
    v[1] + 2 * (w * cy + z * cx - x * cz),
    v[2] + 2 * (w * cz + x * cy - y * cx)
  ];
};
/** Column-major rigid transform, written out from the quaternion-to-matrix formula. */
const poseMatrix = (position: Vec3, q: Quat): number[] => {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    position[0], position[1], position[2], 1
  ];
};
const IDENTITY: Quat = [0, 0, 0, 1];

/** Two unit quaternions describe the same rotation when they are equal or opposite. */
function expectSameRotation(actual: Quat, expected: Quat, digits = 9): void {
  const dot = actual[0] * expected[0] + actual[1] * expected[1] + actual[2] * expected[2] + actual[3] * expected[3];
  expect(Math.abs(dot)).toBeCloseTo(1, digits);
}
/**
 * Compare vectors. The default of 6 decimal places is what the data supports: the registry computes world
 * poses in a Float32Array matrix, so 0.2 reads back as 0.20000000298 (single precision holds about 7 digits).
 */
function expectVec(actual: readonly number[], expected: readonly number[], digits = 6): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => expect(actual[index], `component ${index}`).toBeCloseTo(value, digits));
}
/** Where a point given in a node's local space ends up in the world, using only the node's reported world pose. */
function localToWorld(node: AuraRuntimeNodeHandle, local: Vec3): Vec3 {
  const p = node.getWorldPosition(), r = rotate(node.getWorldQuaternion() as Quat, local);
  return [p[0] + r[0], p[1] + r[1], p[2] + r[2]];
}

interface Pose { readonly position: Vec3; readonly orientation: Quat }
interface SourceOptions {
  readonly handedness: "left" | "right" | "none";
  readonly grip?: Pose | null;
  readonly ray?: Pose | null;
  readonly joints?: Readonly<Record<string, Pose & { readonly radius?: number }>>;
}

/** A simulated XRInputSource: its spaces are plain objects the simulated frame resolves to poses. */
class Source implements A3DXRInputSourceLike {
  readonly handedness: "left" | "right" | "none";
  readonly targetRayMode = "tracked-pointer" as const;
  readonly profiles = ["generic-trigger-squeeze"];
  readonly targetRaySpace = { kind: "ray" };
  readonly gripSpace = { kind: "grip" };
  readonly gamepad = { buttons: [{ pressed: false, value: 0 }, { pressed: false, value: 0 }], axes: [0, 0] };
  readonly jointSpaces = new Map<string, object>();
  hand: { entries(): IterableIterator<[string, unknown]> } | null = null;
  grip: Pose | null;
  ray: Pose | null;
  joints: Record<string, Pose & { readonly radius?: number }> = {};
  constructor(options: SourceOptions) {
    this.handedness = options.handedness;
    this.grip = options.grip === undefined ? null : options.grip;
    this.ray = options.ray === undefined ? null : options.ray;
    if (options.joints) this.setJoints(options.joints);
  }
  setJoints(joints: Readonly<Record<string, Pose & { readonly radius?: number }>> | null): void {
    if (!joints) { this.hand = null; this.joints = {}; return; }
    this.joints = { ...joints };
    for (const name of Object.keys(joints)) if (!this.jointSpaces.has(name)) this.jointSpaces.set(name, { joint: name });
    const spaces = this.jointSpaces, current = this.joints;
    this.hand = { entries: () => [...spaces.entries()].filter(([name]) => name in current)[Symbol.iterator]() as IterableIterator<[string, unknown]> };
  }
}

class Target {
  readonly listeners = new Map<string, Set<(event: A3DXREventLike) => void>>();
  addEventListener(type: string, listener: (event: A3DXREventLike) => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: (event: A3DXREventLike) => void): void { this.listeners.get(type)?.delete(listener); }
  fire(type: string, event: A3DXREventLike = {}): void { for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event); }
}

class Session extends Target implements A3DXRSessionLike {
  readonly space = new Target();
  inputSources: Source[] = [];
  detectedPlanes: A3DXRPlaneLike[] = [];
  planePose: Pose | null = null;
  readonly enabledFeatures = ["hand-tracking"];
  private readonly frames = new Map<number, (time: number, frame: A3DXRFrameLike) => void>();
  private nextFrame = 0;
  readonly requestReferenceSpace = vi.fn(async () => this.space);
  readonly updateRenderState = vi.fn();
  readonly requestAnimationFrame = vi.fn((callback: (time: number, frame: A3DXRFrameLike) => void) => {
    const id = ++this.nextFrame;
    this.frames.set(id, callback);
    return id;
  });
  readonly cancelAnimationFrame = vi.fn((id: number) => { this.frames.delete(id); });
  readonly end = vi.fn(async () => { this.fire("end"); });
  /** Deliver one animation frame whose poses come from the sources' current state. */
  step(time: number): void {
    const next = this.frames.entries().next().value;
    if (!next) throw new Error("No XR frame scheduled");
    const [id, callback] = next;
    this.frames.delete(id);
    const transform = (pose: Pose) => ({
      matrix: poseMatrix(pose.position, pose.orientation),
      position: { x: pose.position[0], y: pose.position[1], z: pose.position[2] },
      orientation: { x: pose.orientation[0], y: pose.orientation[1], z: pose.orientation[2], w: pose.orientation[3] }
    });
    const sources = this.inputSources;
    const view = (eye: "left" | "right") => ({ eye, projectionMatrix: poseMatrix([0, 0, 0], IDENTITY), transform: { matrix: poseMatrix([0, 0, 0], IDENTITY), inverse: { matrix: poseMatrix([0, 0, 0], IDENTITY) } } });
    callback(time, {
      detectedPlanes: this.detectedPlanes,
      getPose: (space) => {
        if (this.planePose && this.detectedPlanes.some((plane) => plane.planeSpace === space)) return { transform: transform(this.planePose) };
        for (const source of sources) {
          if (space === source.gripSpace) return source.grip ? { transform: transform(source.grip) } : null;
          if (space === source.targetRaySpace) return source.ray ? { transform: transform(source.ray) } : null;
        }
        return null;
      },
      getJointPose: (space) => {
        for (const source of sources) for (const [name, jointSpace] of source.jointSpaces) {
          if (space === jointSpace && source.joints[name]) return { transform: transform(source.joints[name]!), radius: source.joints[name]!.radius };
        }
        return null;
      },
      getViewerPose: () => ({ transform: transform({ position: [0, 1.6, 0], orientation: IDENTITY }), views: [view("left"), view("right")] })
    });
  }
}

function setup(rigOptions: Partial<Parameters<typeof createXRInputRig>[0]> = {}, renderFrame = () => {}) {
  const session = new Session();
  class Layer {
    readonly framebuffer = {};
    readonly framebufferWidth = 100;
    readonly framebufferHeight = 50;
    getViewport() { return { x: 0, y: 0, width: 50, height: 50 }; }
  }
  const runtime = createAuraXRRuntime({
    key: {},
    xr: { isSessionSupported: async () => true, requestSession: async () => session },
    getGL: () => ({ makeXRCompatible: async () => undefined }),
    layerConstructor: Layer,
    getDevice: () => ({ setExternalFramebuffer: () => undefined, setViewport: () => undefined, resetViewport: () => undefined }),
    getTime: () => 0,
    renderFrame
  });
  const nodes = createAuraRuntimeNodeRegistry(scene().toJSON() as AuraSceneSnapshot);
  const rig = createXRInputRig({ nodes, runtime, ...rigOptions });
  let time = 0;
  const frame = (): void => { time += 16; session.step(time); };
  return { session, runtime, nodes, rig, frame };
}

/** A hand with all 25 joints laid out along +X from the wrist, each with its own radius. */
function handJoints(origin: Vec3, orientation: Quat = IDENTITY): Record<string, Pose & { radius: number }> {
  const joints: Record<string, Pose & { radius: number }> = {};
  XR_HAND_JOINT_NAMES.forEach((name, index) => {
    joints[name] = { position: [origin[0] + index * 0.01, origin[1], origin[2]], orientation, radius: 0.005 + index * 0.0002 };
  });
  return joints;
}

describe("xr input rig: nodes exist before any session", () => {
  it("R187-760 replaces revised concave geometry and retires tracked plane handles", async () => {
    const { runtime, session, nodes, frame } = setup();
    const add = vi.spyOn(nodes, "add");
    const polygon = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]].map(([x, z]) => ({ x, y: 0, z }));
    const plane = { planeSpace: {}, polygon };
    const planes = xr.planes({ runtime, nodes, mode: "polygon" });
    const handles = () => nodes.all().filter((node) => node.id.startsWith("xr-planes/"));
    const area = () => {
      const node = add.mock.lastCall?.[0];
      if (!node || !("kind" in node) || node.kind !== "primitive" || !node.geometry) throw new Error("Missing plane geometry");
      const { positions, indices } = normalizeGeometryAttributes(node.geometry);
      let result = 0;
      for (let i = 0; i < indices!.length; i += 3) {
        const [a, b, c] = [indices![i], indices![i + 1], indices![i + 2]].map((n) => n * 3);
        result += Math.abs((positions[b] - positions[a]) * (positions[c + 2] - positions[a + 2]) -
          (positions[c] - positions[a]) * (positions[b + 2] - positions[a + 2])) / 2;
      }
      return result;
    };
    await runtime.enter();
    try {
      session.detectedPlanes = [plane];
      session.planePose = { position: [2, 3, -4], orientation: IDENTITY };
      frame();
      expect(handles()).toHaveLength(1);
      const first = handles()[0];
      expect(area()).toBeCloseTo(3, 5);
      session.planePose = { position: [1, 4, -3], orientation: axisAngle([0, 1, 0], Math.PI / 2) };
      frame();
      expect(handles()).toEqual([first]);
      expectVec(first.getWorldPosition(), [1, 4, -3]);
      polygon[1].x = polygon[2].x = 3;
      frame();
      expect(handles()).toHaveLength(1);
      expect(handles()[0]).not.toBe(first);
      expect(handles()[0].id).toBe(first.id);
      expect(area()).toBeCloseTo(4, 5);
      session.detectedPlanes = [];
      frame();
      expect(handles()).toEqual([]);
      session.detectedPlanes = [plane];
      frame();
      expect(handles()).toHaveLength(1);
    } finally {
      await runtime.exit();
      expect(handles()).toEqual([]);
      planes.dispose();
    }
  });

  it("R187-771 keeps one presentation lease and never closes a borrowed session over twenty cycles", async () => {
    const { session, runtime, frame } = setup();
    const contender = setup().runtime;
    const poses = vi.fn();
    runtime.on("pose", poses);
    for (let cycle = 0; cycle < 20; cycle++) {
      const previous = session.requestAnimationFrame.mock.lastCall?.[0];
      expect(await runtime.attach!(session, "immersive-vr", { ownership: "borrowed" })).toMatchObject({ started: true, provenance: "injected" });
      expect(await contender.attach!(session, "immersive-vr", { ownership: "borrowed" })).toMatchObject({ reason: "already-presenting" });
      previous?.(0, {});
      expect(poses).toHaveBeenCalledTimes(cycle);
      frame();
      expect(poses).toHaveBeenCalledTimes(cycle + 1);
      await runtime.exit();
      expect(runtime.isPresenting).toBe(false);
      expect(session.end).not.toHaveBeenCalled();
      expect([...session.listeners.values()].every((listeners) => listeners.size === 0)).toBe(true);
      expect(session.cancelAnimationFrame).toHaveBeenCalledTimes(cycle + 1);
    }
    session.requestAnimationFrame.mock.lastCall?.[0](0, {});
    expect(poses).toHaveBeenCalledTimes(20);
    expect(await contender.attach!(session, "immersive-vr", { ownership: "owned" })).toMatchObject({ started: true });
    await contender.exit();
    expect(session.end).toHaveBeenCalledTimes(1);
  });

  it("creates grip, target-ray and hand nodes per slot, hidden until a source is tracked", () => {
    const { rig, nodes } = setup();
    expect(rig.slots).toHaveLength(2);
    for (const slot of rig.slots) {
      expect(slot.connected).toBe(false);
      expect([slot.grip.visible, slot.targetRay.visible, slot.hand.visible]).toEqual([false, false, false]);
      expect([slot.gripTracked, slot.targetRayTracked, slot.handTracked]).toEqual([false, false, false]);
      expect(nodes.get(slot.grip.id)).toBe(slot.grip);
      expect(nodes.get(slot.targetRay.id)).toBe(slot.targetRay);
      for (const name of XR_HAND_JOINT_NAMES) expect(nodes.get(slot.joint(name).id)).toBe(slot.joint(name));
    }
    expect(rig.slot(0).grip.id).toBe("xr-input/0/grip");
    expect(rig.slot(1).joint("index-finger-tip").id).toBe("xr-input/1/hand/index-finger-tip");
    expect(XR_HAND_JOINT_NAMES).toHaveLength(25);
    expect(xr.handJointNames).toBe(XR_HAND_JOINT_NAMES);
    expect(xr.inputRig).toBe(createXRInputRig);
  });

  it("rejects a registry that cannot add nodes and invalid options", () => {
    expect(() => createXRInputRig({ nodes: {} })).toThrow(/app\.nodes/);
    const nodes = createAuraRuntimeNodeRegistry(scene().toJSON() as AuraSceneSnapshot);
    expect(() => createXRInputRig({ nodes, pinchDistance: 0 })).toThrow(/pinch distance/);
    expect(() => createXRInputRig({ nodes, slots: -1 })).toThrow(/slot count/);
    expect(() => createXRInputRig({ nodes, idPrefix: "a", pointers: { length: 0 } })).toThrow(/pointer length/);
    const rig = createXRInputRig({ nodes, idPrefix: "b", slots: 1 });
    expect(() => rig.slot(-1)).toThrow(/slot index/);
    expect(() => rig.slot(0).joint("elbow" as never)).toThrow(/Unknown XR hand joint/);
  });
});

describe("xr input rig: nodes follow the poses a session reports", () => {
  it("moves the grip and target-ray nodes to their poses, including a compound rotation", async () => {
    const { session, runtime, rig, frame } = setup();
    // 90 degrees about X, then 90 degrees about Y: a rotation that differs between Euler orders.
    const compound = multiply(axisAngle([0, 1, 0], Math.PI / 2), axisAngle([1, 0, 0], Math.PI / 2));
    const tilted = axisAngle([1, 0, 0], -Math.PI / 4);
    session.inputSources = [new Source({
      handedness: "left",
      grip: { position: [0.2, 1.1, -0.3], orientation: compound },
      ray: { position: [0.21, 1.15, -0.32], orientation: tilted }
    })];
    await runtime.enter("immersive-vr");
    frame();

    const slot = rig.slot(0);
    expect(slot.connected).toBe(true);
    expect(slot.handedness).toBe("left");
    expect([slot.gripTracked, slot.targetRayTracked]).toEqual([true, true]);
    expect([slot.grip.visible, slot.targetRay.visible]).toEqual([true, true]);
    expectVec(slot.grip.getWorldPosition(), [0.2, 1.1, -0.3]);
    expectSameRotation(slot.grip.getWorldQuaternion() as Quat, compound);
    expectVec(slot.targetRay.getWorldPosition(), [0.21, 1.15, -0.32]);
    expectSameRotation(slot.targetRay.getWorldQuaternion() as Quat, tilted);

    // Check the node's axes, not just its quaternion. Worked by hand with rotation matrices:
    // Rx(90) takes X to X, Y to Z, Z to -Y; Ry(90) then takes X to -Z, Z to X and leaves Y.
    // So the node's local X points along world -Z, its local Y along world +X, its local Z along world -Y.
    const gripRotation = slot.grip.getWorldQuaternion() as Quat;
    expectVec(rotate(gripRotation, [1, 0, 0]), [0, 0, -1]);
    expectVec(rotate(gripRotation, [0, 1, 0]), [1, 0, 0]);
    expectVec(rotate(gripRotation, [0, 0, 1]), [0, -1, 0]);
    // The pointing direction is local -Z; tilting -45 degrees about X aims it forward and down.
    expectVec(rotate(slot.targetRay.getWorldQuaternion() as Quat, [0, 0, -1]), [0, -Math.SQRT1_2, -Math.SQRT1_2]);
    await runtime.exit();
  });

  it("follows many poses frame after frame without drift", async () => {
    const { session, runtime, rig, frame } = setup();
    const source = new Source({ handedness: "right", grip: { position: [0, 0, 0], orientation: IDENTITY }, ray: { position: [0, 0, 0], orientation: IDENTITY } });
    session.inputSources = [source];
    await runtime.enter("immersive-vr");
    // Deterministic sweep through rotations about three different axes, including angles past 180 degrees.
    for (let step = 0; step < 60; step += 1) {
      const orientation = multiply(
        axisAngle([0, 1, 0], step * 0.37),
        multiply(axisAngle([1, 0, 0], step * 0.21 - 2), axisAngle([0, 0, 1], step * 0.13 + 1))
      );
      const position: Vec3 = [Math.sin(step * 0.3), 1 + 0.01 * step, -Math.cos(step * 0.2)];
      source.grip = { position, orientation };
      source.ray = { position: [position[0], position[1] + 0.05, position[2]], orientation };
      frame();
      const slot = rig.slot(0);
      expectVec(slot.grip.getWorldPosition(), position, 6);
      expectSameRotation(slot.grip.getWorldQuaternion() as Quat, orientation, 6);
      expectVec(slot.targetRay.getWorldPosition(), [position[0], position[1] + 0.05, position[2]], 6);
      expectSameRotation(slot.targetRay.getWorldQuaternion() as Quat, orientation, 6);
    }
    await runtime.exit();
  });

  it("carries an object parented to the grip node", async () => {
    const { session, runtime, nodes, rig, frame } = setup();
    const quarterTurn = axisAngle([0, 1, 0], Math.PI / 2);
    const source = new Source({ handedness: "right", grip: { position: [1, 1, 1], orientation: quarterTurn } });
    session.inputSources = [source];
    // A sword whose tip is 0.5 m in front of the hand (local -Z).
    const tip = nodes.add(group("tip", []).position(0, 0, -0.5).runtime({ id: "tip" }), { parent: rig.slot(0).grip.id });
    await runtime.enter("immersive-vr");
    frame();
    // A quarter turn about +Y takes local -Z to world -X, so the tip is 0.5 m along -X from the hand.
    expectVec(tip.getWorldPosition(), [0.5, 1, 1]);
    // Exactly 90 degrees about Y is the Euler singularity of the node's ZYX rotation; the pose must survive it.
    expectSameRotation(rig.slot(0).grip.getWorldQuaternion() as Quat, quarterTurn);
    source.grip = { position: [1, 1, 1], orientation: multiply(axisAngle([0, 1, 0], -Math.PI / 2), axisAngle([1, 0, 0], 0.7)) };
    frame();
    expectSameRotation(rig.slot(0).grip.getWorldQuaternion() as Quat, multiply(axisAngle([0, 1, 0], -Math.PI / 2), axisAngle([1, 0, 0], 0.7)), 6);
    source.grip = { position: [0, 2, 0], orientation: IDENTITY };
    frame();
    expectVec(tip.getWorldPosition(), [0, 2, -0.5]);
    await runtime.exit();
  });

  it("hides a node whose pose is lost and shows it again when tracking returns", async () => {
    const { session, runtime, rig, frame } = setup();
    const source = new Source({ handedness: "left", grip: { position: [0, 1, 0], orientation: IDENTITY }, ray: { position: [0, 1, 0], orientation: IDENTITY } });
    session.inputSources = [source];
    await runtime.enter("immersive-vr");
    frame();
    const slot = rig.slot(0);
    expect([slot.grip.visible, slot.targetRay.visible]).toEqual([true, true]);

    source.grip = null; // the device stops reporting the grip pose only
    frame();
    expect([slot.gripTracked, slot.grip.visible]).toEqual([false, false]);
    expect([slot.targetRayTracked, slot.targetRay.visible]).toEqual([true, true]);
    expect(slot.connected).toBe(true);
    // The node keeps its last pose while hidden.
    expectVec(slot.grip.getWorldPosition(), [0, 1, 0]);

    source.grip = { position: [0.5, 1, 0], orientation: IDENTITY };
    frame();
    expect([slot.gripTracked, slot.grip.visible]).toEqual([true, true]);
    expectVec(slot.grip.getWorldPosition(), [0.5, 1, 0]);
    await runtime.exit();
  });
});

describe("xr input rig: sources connect, disconnect and change slots", () => {
  it("fires connected and disconnected once per source and hides the nodes of an empty slot", async () => {
    const { session, runtime, rig, frame } = setup();
    const events: string[] = [];
    for (const index of [0, 1]) {
      rig.slot(index).on("connected", (event) => events.push(`connected ${event.index} ${event.handedness}`));
      rig.slot(index).on("disconnected", (event) => events.push(`disconnected ${event.index} ${event.handedness}`));
    }
    const left = new Source({ handedness: "left", grip: { position: [-0.2, 1, 0], orientation: IDENTITY } });
    const right = new Source({ handedness: "right", grip: { position: [0.2, 1, 0], orientation: IDENTITY } });
    session.inputSources = [left, right];
    await runtime.enter("immersive-vr");
    frame();
    frame();
    expect(events).toEqual(["connected 0 left", "connected 1 right"]);
    expect(rig.byHandedness("right")).toBe(rig.slot(1));
    expect(rig.byHandedness("left")).toBe(rig.slot(0));

    session.inputSources = [left]; // the right controller is switched off
    frame();
    expect(events).toEqual(["connected 0 left", "connected 1 right", "disconnected 1 right"]);
    expect(rig.slot(1).connected).toBe(false);
    expect(rig.slot(1).grip.visible).toBe(false);
    expect(rig.slot(1).controller).toBeUndefined();
    expect(rig.byHandedness("right")).toBeUndefined();
    expect(rig.slot(0).grip.visible).toBe(true);
    frame();
    expect(events).toHaveLength(3);
    await runtime.exit();
  });

  it("treats a different source in the same slot as a disconnect followed by a connect", async () => {
    const { session, runtime, rig, frame } = setup();
    const events: string[] = [];
    rig.slot(0).on("connected", (event) => events.push(`connected ${event.handedness}`));
    rig.slot(0).on("disconnected", (event) => events.push(`disconnected ${event.handedness}`));
    session.inputSources = [new Source({ handedness: "left", grip: { position: [0, 1, 0], orientation: IDENTITY } })];
    await runtime.enter("immersive-vr");
    frame();
    session.inputSources = [new Source({ handedness: "right", grip: { position: [0, 2, 0], orientation: IDENTITY } })];
    frame();
    expect(events).toEqual(["connected left", "disconnected left", "connected right"]);
    expect(rig.slot(0).handedness).toBe("right");
    expectVec(rig.slot(0).grip.getWorldPosition(), [0, 2, 0]);
    await runtime.exit();
  });

  it("R187-767 submits fresh grip and hand poses to both eyes without swapping reordered sources", async () => {
    const draws: number[][] = [];
    const { session, runtime, rig, frame } = setup({}, () => {
      draws.push([rig.slot(0).grip.getWorldPosition()[0], rig.slot(1).joint("wrist").getWorldPosition()[0]]);
    });
    const left = new Source({ handedness: "left", grip: { position: [1, 0, 0], orientation: IDENTITY } });
    const joints = handJoints([2, 0, 0]);
    joints["thumb-tip"] = joints["index-finger-tip"]!;
    const right = new Source({ handedness: "right", joints });
    const disconnected = vi.fn();
    rig.slot(0).on("disconnected", disconnected);
    session.inputSources = [left, right];
    await runtime.enter("immersive-vr");
    frame();
    expect(rig.slot(1).pinching).toBe(true);
    left.grip = { position: [3, 0, 0], orientation: IDENTITY };
    right.setJoints(handJoints([4, 0, 0]));
    session.inputSources = [right, left];
    frame();
    expect(draws).toEqual([[1, 2], [1, 2], [3, 4], [3, 4]]);
    expect(disconnected).not.toHaveBeenCalled();
    right.setJoints(joints);
    frame();
    expect(rig.slot(1).pinching).toBe(true);
    session.space.fire("reset");
    expect(rig.slot(1).pinching).toBe(false);
    expect(rig.slot(1).hand.visible).toBe(false);
    session.inputSources = [right];
    frame();
    expect(disconnected).toHaveBeenCalledOnce();
    session.inputSources = [right, left];
    frame();
    expect(rig.slot(0).handedness).toBe("left");
    expect(rig.slot(1).handedness).toBe("right");
    await runtime.exit();
  });

  it("adds slots when a session reports more sources than were created up front", async () => {
    const { session, runtime, rig, frame } = setup({ slots: 1 });
    expect(rig.slots).toHaveLength(1);
    session.inputSources = [0, 1, 2].map((index) => new Source({ handedness: "none", grip: { position: [index, 0, 0], orientation: IDENTITY } }));
    await runtime.enter("immersive-vr");
    frame();
    expect(rig.slots).toHaveLength(3);
    expectVec(rig.slot(2).grip.getWorldPosition(), [2, 0, 0]);
    expect(rig.slot(2).grip.id).toBe("xr-input/2/grip");
    await runtime.exit();
  });

  it("hides everything when the session ends and works again in the next session", async () => {
    const { session, runtime, rig, frame } = setup();
    const events: string[] = [];
    rig.slot(0).on("connected", () => events.push("connected"));
    rig.slot(0).on("disconnected", () => events.push("disconnected"));
    session.inputSources = [new Source({ handedness: "left", grip: { position: [0, 1, 0], orientation: IDENTITY }, joints: handJoints([0, 1, 0]) })];
    await runtime.enter("immersive-vr");
    frame();
    expect(rig.slot(0).hand.visible).toBe(true);
    await runtime.exit();
    expect(events).toEqual(["connected", "disconnected"]);
    const slot = rig.slot(0);
    expect([slot.connected, slot.grip.visible, slot.hand.visible, slot.joint("wrist").visible]).toEqual([false, false, false, false]);

    await runtime.enter("immersive-vr");
    frame();
    expect(events).toEqual(["connected", "disconnected", "connected"]);
    expect(slot.grip.visible).toBe(true);
    await runtime.exit();
  });

  it("hides stale poses on a reference-space reset until the next frame", async () => {
    const { session, runtime, rig, frame } = setup();
    session.inputSources = [new Source({ handedness: "left", grip: { position: [0, 1, 0], orientation: IDENTITY } })];
    await runtime.enter("immersive-vr");
    frame();
    expect(rig.slot(0).grip.visible).toBe(true);
    session.space.fire("reset");
    expect(rig.slot(0).grip.visible).toBe(false);
    expect(rig.slot(0).connected).toBe(true);
    frame();
    expect(rig.slot(0).grip.visible).toBe(true);
    await runtime.exit();
  });
});

describe("xr input rig: select and squeeze reach the slot of their source", () => {
  it("routes each session event to the slot that owns the input source", async () => {
    const { session, runtime, rig, frame } = setup();
    const left = new Source({ handedness: "left", grip: { position: [-0.2, 1, 0], orientation: IDENTITY } });
    const right = new Source({ handedness: "right", grip: { position: [0.2, 1, 0], orientation: IDENTITY } });
    session.inputSources = [left, right];
    const seen: Array<{ slot: number; event: string; payload: AuraXRInputEvent }> = [];
    for (const index of [0, 1]) for (const event of ["select", "selectstart", "selectend", "squeeze", "squeezestart", "squeezeend"] as const) {
      rig.slot(index).on(event, (payload) => seen.push({ slot: index, event, payload }));
    }
    await runtime.enter("immersive-vr");
    frame();

    session.fire("selectstart", { inputSource: right });
    session.fire("select", { inputSource: right });
    session.fire("selectend", { inputSource: right });
    session.fire("squeezestart", { inputSource: left });
    session.fire("squeeze", { inputSource: left });
    session.fire("squeezeend", { inputSource: left });

    expect(seen.map((entry) => `${entry.slot} ${entry.event}`)).toEqual([
      "1 selectstart", "1 select", "1 selectend", "0 squeezestart", "0 squeeze", "0 squeezeend"
    ]);
    expect(seen[0]!.payload).toMatchObject({ index: 1, handedness: "right", inputSource: right });
    expect(seen[0]!.payload.controller?.handedness).toBe("right");
    expect(seen[3]!.payload).toMatchObject({ index: 0, handedness: "left", inputSource: left });
    await runtime.exit();
  });

  it("ignores events without a source or for a source no slot holds, and stops after unsubscribe", async () => {
    const { session, runtime, rig, frame } = setup();
    const held = new Source({ handedness: "left", grip: { position: [0, 1, 0], orientation: IDENTITY } });
    session.inputSources = [held];
    const select = vi.fn();
    const off = rig.slot(0).on("select", select);
    await runtime.enter("immersive-vr");
    frame();
    session.fire("select", {});
    session.fire("select", { inputSource: new Source({ handedness: "right" }) });
    expect(select).not.toHaveBeenCalled();
    session.fire("select", { inputSource: held });
    expect(select).toHaveBeenCalledTimes(1);
    off();
    session.fire("select", { inputSource: held });
    expect(select).toHaveBeenCalledTimes(1);
    await runtime.exit();
  });

  it("keeps delivering to later listeners when one throws", async () => {
    const { session, runtime, rig, frame } = setup();
    const held = new Source({ handedness: "left", grip: { position: [0, 1, 0], orientation: IDENTITY } });
    session.inputSources = [held];
    const second = vi.fn();
    rig.slot(0).on("select", () => { throw new Error("listener failure"); });
    rig.slot(0).on("select", second);
    await runtime.enter("immersive-vr");
    frame();
    expect(() => session.fire("select", { inputSource: held })).not.toThrow();
    expect(second).toHaveBeenCalledTimes(1);
    await runtime.exit();
  });

  it("reports the runtime's input source id that matches the sampled controller", async () => {
    const { session, runtime, frame } = setup();
    const left = new Source({ handedness: "left", grip: { position: [0, 1, 0], orientation: IDENTITY } });
    const right = new Source({ handedness: "right", grip: { position: [0, 1, 0], orientation: IDENTITY } });
    session.inputSources = [left, right];
    expect(runtime.inputSourceId?.(left)).toBeUndefined(); // no session yet
    await runtime.enter("immersive-vr");
    frame();
    const sampled = runtime.lastSample!.controllers;
    expect(runtime.inputSourceId?.(left)).toBe(sampled[0]!.id);
    expect(runtime.inputSourceId?.(right)).toBe(sampled[1]!.id);
    expect(sampled[0]!.id).not.toBe(sampled[1]!.id);
    await runtime.exit();
    expect(runtime.inputSourceId?.(left)).toBeUndefined();
  });
});

describe("xr input rig: hand joints", () => {
  it("R187-753 raycasts from the pinch midpoint and suppresses hits while attached", async () => {
    const targets: AuraRuntimeNodeHandle[] = [];
    const { session, runtime, rig, nodes, frame } = setup({ pointers: { mode: "hand", targets: () => targets } });
    for (const [id, z] of [["far", -4], ["near", -2]] as const) {
      targets.push(nodes.add!(primitives.box({ position: [0, 0, z], size: 1 }).runtime({ id })));
    }
    const source = new Source({ handedness: "left", ray: { position: [5, 0, 0], orientation: IDENTITY } });
    session.inputSources = [source];
    const slot = rig.slot(0);
    const events: string[] = [];
    slot.on("pinchstart", () => events.push("start"));
    slot.on("pinchend", () => events.push("end"));
    await runtime.enter("immersive-vr");
    try {
      for (const mm of [16, 14, 16, 23]) {
        source.setJoints({
          "thumb-tip": { position: [0, 0, 0], orientation: IDENTITY },
          "index-finger-tip": { position: [mm / 1000, 0, 0], orientation: IDENTITY }
        });
        frame();
        expect(slot.pointerHit?.nodeId).toBe("near");
        expect(Math.abs(slot.pointerHit!.distance - 1.5)).toBeLessThan(0.001);
        expectVec(nodes.require("xr-input/0/hand/cursor").getWorldPosition(), [mm / 2000, 0, -1.5]);
      }
      expect(events).toEqual(["start", "end"]);
      slot.setPointerAttached(true);
      expect(slot.pointerHit).toBeUndefined();
      frame();
      expect(slot.pointerHit).toBeUndefined();
      expect(nodes.require("xr-input/0/hand/cursor").visible).toBe(false);
      slot.setPointerAttached(false);
      frame();
      expect(slot.pointerHit?.nodeId).toBe("near");
      source.setJoints(null);
      frame();
      expect(slot.pointerHit).toBeUndefined();
    } finally {
      await runtime.exit();
    }
  });

  it("moves all 25 joint nodes to their joint poses and reports each radius", async () => {
    const { session, runtime, rig, frame } = setup();
    const bent = axisAngle([0, 0, 1], 0.6);
    const joints = handJoints([0.1, 1.2, -0.4], bent);
    session.inputSources = [new Source({ handedness: "right", joints })];
    await runtime.enter("immersive-vr", { optionalFeatures: ["hand-tracking"] });
    frame();
    const slot = rig.slot(0);
    expect(slot.handTracked).toBe(true);
    expect(slot.hand.visible).toBe(true);
    // A hand source without a grip pose leaves the grip node hidden.
    expect(slot.grip.visible).toBe(false);
    XR_HAND_JOINT_NAMES.forEach((name, index) => {
      const node = slot.joint(name);
      expect(node.visible, name).toBe(true);
      expectVec(node.getWorldPosition(), [0.1 + index * 0.01, 1.2, -0.4]);
      expectSameRotation(node.getWorldQuaternion() as Quat, bent);
      expect(slot.jointRadius(name)).toBeCloseTo(0.005 + index * 0.0002, 12);
    });
    await runtime.exit();
  });

  it("hides a joint the device did not report and the whole hand when tracking stops", async () => {
    const { session, runtime, rig, frame } = setup();
    const source = new Source({ handedness: "left", joints: handJoints([0, 1, 0]) });
    session.inputSources = [source];
    await runtime.enter("immersive-vr");
    frame();
    const slot = rig.slot(0);
    expect(slot.joint("pinky-finger-tip").visible).toBe(true);

    const partial = handJoints([0, 1, 0]);
    delete partial["pinky-finger-tip"];
    source.setJoints(partial);
    frame();
    expect(slot.joint("pinky-finger-tip").visible).toBe(false);
    expect(slot.jointRadius("pinky-finger-tip")).toBe(0);
    expect(slot.joint("wrist").visible).toBe(true);

    source.setJoints(null); // the hand leaves the cameras' view
    frame();
    expect(slot.handTracked).toBe(false);
    expect(slot.hand.visible).toBe(false);
    expect(slot.joint("wrist").visible).toBe(false);
    await runtime.exit();
  });

  it("starts a pinch when thumb and index tips meet and ends it only after they separate clearly", async () => {
    const { session, runtime, rig, frame } = setup({ pinchDistance: 0.015 });
    const source = new Source({ handedness: "right" });
    session.inputSources = [source];
    const events: string[] = [];
    rig.slot(0).on("pinchstart", (event) => events.push(`start ${event.handedness}`));
    rig.slot(0).on("pinchend", () => events.push("end"));
    const pinchAt = (distance: number): void => {
      const joints = handJoints([0, 1, 0]);
      joints["thumb-tip"] = { position: [0, 1, 0], orientation: IDENTITY, radius: 0.008 };
      joints["index-finger-tip"] = { position: [distance, 1, 0], orientation: IDENTITY, radius: 0.007 };
      source.setJoints(joints);
      frame();
    };
    await runtime.enter("immersive-vr");
    pinchAt(0.05);
    expect([events, rig.slot(0).pinching]).toEqual([[], false]);
    pinchAt(0.016); // just outside the pinch distance
    expect(events).toEqual([]);
    pinchAt(0.014);
    expect([events, rig.slot(0).pinching]).toEqual([["start right"], true]);
    pinchAt(0.010);
    pinchAt(0.020); // past the pinch distance but inside the release margin (0.0225)
    expect([events, rig.slot(0).pinching]).toEqual([["start right"], true]);
    pinchAt(0.023);
    expect([events, rig.slot(0).pinching]).toEqual([["start right", "end"], false]);

    pinchAt(0.010);
    source.setJoints(null); // losing the hand ends the pinch
    frame();
    expect(events).toEqual(["start right", "end", "start right", "end"]);
    await runtime.exit();
  });
});

describe("xr input rig: default models", () => {
  it("creates no model nodes unless asked", () => {
    const { nodes } = setup();
    expect(nodes.ids().filter((id) => id.includes("/model") || id.includes("/pointer"))).toEqual([]);
  });

  it("sphere hand: one sphere per joint, sized to the joint radius and shown with the joint", async () => {
    const { session, runtime, nodes, rig, frame } = setup({ handModels: { fallbackJointRadius: 0.01 } });
    const joints = handJoints([0, 1, 0]);
    joints["thumb-tip"] = { position: [0.5, 1, 0], orientation: IDENTITY, radius: 0 }; // radius unknown
    session.inputSources = [new Source({ handedness: "left", joints })];
    const sphere = (name: string) => nodes.require(`xr-input/0/hand/${name}/model`);
    expect(sphere("wrist").visible).toBe(false);
    await runtime.enter("immersive-vr");
    frame();
    expect(nodes.ids().filter((id) => id.startsWith("xr-input/0/hand/") && id.endsWith("/model"))).toHaveLength(25);
    // A unit sphere has radius 0.5, so the scale is twice the joint radius: the wrist's radius is 0.005.
    expect(sphere("wrist").kind).toBe("primitive");
    expect(sphere("wrist").scale).toBeCloseTo(0.01, 12);
    expectVec(sphere("wrist").getWorldPosition(), [0, 1, 0]);
    expectVec(sphere("index-finger-tip").getWorldPosition(), rig.slot(0).joint("index-finger-tip").getWorldPosition());
    expect(sphere("index-finger-tip").scale).toBeCloseTo(2 * (0.005 + 9 * 0.0002), 12);
    expect(sphere("thumb-tip").scale).toBeCloseTo(0.02, 12); // twice the fallback radius
    expect(sphere("wrist").visible).toBe(true);
    await runtime.exit();
    expect(sphere("wrist").visible).toBe(false);
  });

  it("controller model and pointer: parented to grip and target ray, shown only while tracked", async () => {
    const { session, runtime, nodes, rig, frame } = setup({ controllerModels: true, pointers: { length: 3 } });
    const aim = axisAngle([0, 1, 0], Math.PI / 2); // local -Z becomes world -X
    const source = new Source({ handedness: "right", grip: { position: [1, 1, 1], orientation: IDENTITY }, ray: { position: [2, 1, 0], orientation: aim } });
    session.inputSources = [source];
    const parts = ["handle", "head", "trigger"].map((part) => nodes.require(`xr-input/0/grip/model/${part}`));
    const pointer = nodes.require("xr-input/0/target-ray/pointer");
    expect([...parts, pointer].map((node) => node.visible)).toEqual([false, false, false, false]);
    await runtime.enter("immersive-vr");
    frame();
    expect([...parts, pointer].map((node) => node.visible)).toEqual([true, true, true, true]);
    // The model stays within 12 cm of the grip origin and moves with it.
    for (const part of parts) {
      const [x, y, z] = part.getWorldPosition();
      expect(Math.hypot(x - 1, y - 1, z - 1)).toBeLessThan(0.12);
    }
    // The pointer is a 3 m box centred 1.5 m along the ray: from the ray origin (2, 1, 0) towards -X.
    expectVec(pointer.getWorldPosition(), [0.5, 1, 0]);
    expect(pointer.scale).toEqual([0.002, 0.002, 3]);
    // Its two ends, half a length either side of the centre along its own Z axis, are the ray origin and the far end.
    expectVec(localToWorld(rig.slot(0).targetRay, [0, 0, 0]), [2, 1, 0]);
    expectVec(localToWorld(rig.slot(0).targetRay, [0, 0, -3]), [-1, 1, 0]);

    source.grip = null;
    frame();
    expect(parts.map((node) => node.visible)).toEqual([false, false, false]);
    expect(pointer.visible).toBe(true);
    await runtime.exit();
    expect(pointer.visible).toBe(false);
  });

  it("R187-759 places box markers for 25 joints per hand and hides lost joints before drawing", async () => {
    const rendered: boolean[][] = [];
    let markers: AuraRuntimeNodeHandle[] = [];
    const { session, runtime, nodes, frame } = setup({ handModels: { primitive: "box", fallbackJointRadius: 0.01 } },
      () => rendered.push(markers.map((marker) => marker.visible)));
    const left = handJoints([-0.5, 1, -1]);
    const right = handJoints([0.5, 1, -1]);
    right["wrist"]!.radius = 0;
    const sources = [
      new Source({ handedness: "left", joints: left }),
      new Source({ handedness: "right", joints: right })
    ];
    session.inputSources = sources;
    markers = [left, right].flatMap((_, slot) => XR_HAND_JOINT_NAMES.map((name) => nodes.require(`xr-input/${slot}/hand/${name}/model`)));
    await runtime.enter("immersive-vr");
    frame();
    expect(rendered.at(-1)).toEqual(new Array(50).fill(true));
    for (const [i, marker] of markers.entries()) {
      const expected = (i < 25 ? left : right)[XR_HAND_JOINT_NAMES[i % 25]!]!;
      expect(runtimeNodeQueryState(marker)?.node).toMatchObject({ kind: "primitive", primitive: "box" });
      expectVec(marker.getWorldPosition(), expected.position);
      expect(marker.scale).toBeCloseTo(2 * (expected.radius || 0.01), 12);
    }
    const remaining = { ...left };
    delete remaining["index-finger-tip"];
    sources[0]!.setJoints(remaining);
    sources[1]!.setJoints(null);
    frame();
    expect(rendered.at(-1)).toEqual(markers.map((_, index) => index < 25 && XR_HAND_JOINT_NAMES[index] !== "index-finger-tip"));
    await runtime.exit();
  });

  it("R187-757 selects admitted models and replaces stale profiles before drawing", async () => {
    const assets = defineAuraAssets({
      left: { type: "model", format: "glb", url: "/left.glb", hash: "sha256-" + "a".repeat(64) },
      right: { type: "model", format: "glb", url: "/right.glb", hash: "sha256-" + "b".repeat(64) }
    });
    const min = { position: [0, 0, 0] as const, rotation: IDENTITY };
    const max = { position: [0, 0.02, 0] as const, rotation: axisAngle([1, 0, 0], Math.PI / 2) };
    const { session, runtime, nodes, frame } = setup({
      controllerModels: { profiles: {
        first: { left: { asset: assets.left, components: { trigger: { input: "trigger", min, max } } } },
        second: { right: { asset: assets.right, components: { stick: { input: { axis: 0 }, min, max } } } }
      } }
    });
    const makeSource = (handedness: "left" | "right", profiles: string[]) => {
      const source = new Source({ handedness, grip: { position: [1, 2, 3], orientation: IDENTITY } });
      source.profiles.splice(0, source.profiles.length, ...profiles);
      return source;
    };
    const left = makeSource("left", ["second", "first"]);
    session.inputSources = [left];
    await runtime.enter("immersive-vr");
    frame();
    const id = "xr-input/0/grip/profile";
    const first = nodes.require(id);
    expect(runtimeNodeQueryState(first)?.node).toMatchObject({ asset: assets.left });
    expectVec(first.getWorldPosition(), [1, 2, 3]);
    expect(nodes.require("xr-input/0/grip/model/trigger").visible).toBe(false);
    const expectResponse = (node: AuraRuntimeNodeHandle, name: string, t: number) => {
      const { position: p, rotation: q } = node.animationPose()!.bones[name]!;
      expectVec([p!.x, p!.y, p!.z], [0, 0.02 * t, 0]);
      expectSameRotation([q!.x, q!.y, q!.z, q!.w], axisAngle([1, 0, 0], Math.PI * t / 2));
    };
    expectResponse(first, "trigger", 0);
    left.gamepad.buttons[0]!.value = 0.5;
    frame();
    expect(nodes.require(id)).toBe(first);
    expectResponse(first, "trigger", 0.5);
    left.gamepad.buttons[0]!.value = 1;
    frame();
    expectResponse(first, "trigger", 1);
    const right = makeSource("right", ["second"]);
    right.gamepad.axes[0] = 1;
    session.inputSources = [right];
    frame();
    const second = nodes.require(id);
    expect(second).not.toBe(first);
    expect(runtimeNodeQueryState(first)).toBeUndefined();
    expect(runtimeNodeQueryState(second)?.node).toMatchObject({ asset: assets.right });
    expectResponse(second, "stick", 1);
    right.profiles[0] = "unrecognized";
    frame();
    expect(nodes.get(id)).toBeUndefined();
    expect(nodes.require("xr-input/0/grip/model/trigger").visible).toBe(true);
    right.profiles[0] = "second";
    frame();
    expect(nodes.get(id)).toBeDefined();
    await runtime.exit();
    expect(nodes.get(id)).toBeUndefined();
  });

  it("R187-759 submits handed local bone poses with bind offsets and hides an incomplete skin before drawing", async () => {
    const assets = defineAuraAssets({
      left: { type: "model", format: "glb", url: "/left.glb", hash: "sha256-" + "a".repeat(64) },
      right: { type: "model", format: "glb", url: "/right.glb", hash: "sha256-" + "b".repeat(64) }
    });
    const joints = (side: string) => Object.fromEntries(XR_HAND_JOINT_NAMES.map((joint) => [
      joint, {
        bone: `${side}-${joint}`,
        ...(joint === "wrist" ? {} : { parent: "wrist" }),
        ...(joint === "index-finger-tip" ? { bindPosition: [0.01, 0, 0], bindRotation: axisAngle([1, 0, 0], Math.PI / 2) } : {})
      }
    ])) as NonNullable<NonNullable<import("../../../packages/engine/src/agent-api/xr/XRInputRig").AuraXRHandModelOptions["skinned"]>["left"]>["joints"];
    const rendered: boolean[][] = [];
    let skins: AuraRuntimeNodeHandle[] = [];
    const { runtime, session, nodes, frame } = setup({
      handModels: { skinned: { left: { asset: assets.left, joints: joints("left") }, right: { asset: assets.right, joints: joints("right") } } }
    }, () => rendered.push(skins.map((skin) => skin.visible)));
    const orientation = axisAngle([0, 0, 1], Math.PI / 2);
    const left = handJoints([-0.5, 1, -1], orientation);
    const right = handJoints([0.5, 1, -1]);
    const leftSource = new Source({ handedness: "left", joints: left });
    session.inputSources = [leftSource, new Source({ handedness: "right", joints: right })];
    skins = ["0/hand/skin/left", "0/hand/skin/right", "1/hand/skin/left", "1/hand/skin/right"].map((id) => nodes.require(`xr-input/${id}`));
    await runtime.enter("immersive-vr");
    frame();
    expect(rendered.at(-1)).toEqual([true, false, false, true]);
    expect(runtimeNodeQueryState(skins[0]!)?.node).toMatchObject({ asset: assets.left, scaleMode: "world" });
    expect(runtimeNodeQueryState(skins[3]!)?.node).toMatchObject({ asset: assets.right, scaleMode: "world" });
    for (const [skin, side, samples] of [[skins[0]!, "left", left], [skins[3]!, "right", right]] as const) {
      const pose = skin.animationPose()!;
      expect(Object.keys(pose.bones)).toHaveLength(25);
      const wrist = pose.bones[`${side}-wrist`]!;
      const p = wrist.position!, q = wrist.rotation!;
      expectVec([p.x, p.y, p.z], samples["wrist"]!.position);
      expectSameRotation([q.x, q.y, q.z, q.w], samples["wrist"]!.orientation);
      for (const name of XR_HAND_JOINT_NAMES.slice(1)) {
        const local = pose.bones[`${side}-${name}`]!;
        const { x, y, z } = local.position!;
        const world = rotate([q.x, q.y, q.z, q.w], [x, y, z]);
        const sample = samples[name]!;
        const offset = name === "index-finger-tip" ? rotate(sample.orientation, [0.01, 0, 0]) : [0, 0, 0];
        expectVec([p.x + world[0], p.y + world[1], p.z + world[2]], sample.position.map((value, i) => value + offset[i]!));
      }
      const tip = pose.bones[`${side}-index-finger-tip`]!.rotation!;
      expectSameRotation([tip.x, tip.y, tip.z, tip.w], axisAngle([1, 0, 0], Math.PI / 2));
    }
    expect(nodes.require("xr-input/0/hand/index-finger-tip/model").visible).toBe(false);
    delete left["index-finger-tip"];
    leftSource.setJoints(left);
    frame();
    expect(rendered.at(-1)).toEqual([false, false, false, true]);
    expect(skins[0]!.animationPose()).toBeUndefined();
    await runtime.exit();
    expect(skins.every((skin) => !skin.visible && skin.animationPose() === undefined)).toBe(true);
  });
});

describe("xr input rig: lifetime", () => {
  it("dispose removes every node it created and stops following the runtime", async () => {
    const { session, runtime, nodes, rig, frame } = setup({ controllerModels: true, pointers: true, handModels: true });
    const other = nodes.add(primitives.box({ name: "not mine" }).runtime({ id: "app-node" }));
    session.inputSources = [new Source({ handedness: "left", grip: { position: [0, 1, 0], orientation: IDENTITY } })];
    const disconnected = vi.fn();
    rig.slot(0).on("disconnected", disconnected);
    await runtime.enter("immersive-vr");
    frame();
    expect(nodes.ids().filter((id) => id.startsWith("xr-input/")).length).toBeGreaterThan(100);

    rig.dispose();
    expect(disconnected).toHaveBeenCalledTimes(1);
    expect(nodes.ids().filter((id) => id.startsWith("xr-input/"))).toEqual([]);
    expect(nodes.get("app-node")).toBe(other);
    expect(rig.slots).toEqual([]);
    expect(() => frame()).not.toThrow(); // later frames no longer reach the rig
    expect(() => rig.dispose()).not.toThrow();
    expect(() => rig.slot(0)).toThrow(/disposed/);
    await runtime.exit();
  });

  it("works without a runtime when update is called with samples directly", async () => {
    const session = new Session();
    session.inputSources = [new Source({ handedness: "left", grip: { position: [3, 2, 1], orientation: axisAngle([0, 0, 1], 1) } })];
    const controller = new WebXRSessionController({ xr: { requestSession: async () => session } });
    await controller.start();
    const nodes = createAuraRuntimeNodeRegistry(scene().toJSON() as AuraSceneSnapshot);
    const rig = createXRInputRig({ nodes, idPrefix: "manual" });
    const transform = { matrix: poseMatrix([3, 2, 1], axisAngle([0, 0, 1], 1)) };
    rig.update(controller.sampleFrame({ getPose: (space) => space === session.inputSources[0]!.gripSpace ? { transform } : null }));
    expectVec(rig.slot(0).grip.getWorldPosition(), [3, 2, 1]);
    expectSameRotation(rig.slot(0).grip.getWorldQuaternion() as Quat, axisAngle([0, 0, 1], 1));
    rig.clear();
    expect(rig.slot(0).connected).toBe(false);
    rig.dispose();
    await controller.end();
  });

  it("two rigs with different prefixes share one registry", () => {
    const nodes = createAuraRuntimeNodeRegistry(scene().toJSON() as AuraSceneSnapshot);
    const a = createXRInputRig({ nodes, idPrefix: "a", slots: 1 });
    const b = createXRInputRig({ nodes, idPrefix: "b", slots: 1 });
    expect(a.slot(0).grip).not.toBe(b.slot(0).grip);
    a.dispose();
    expect(nodes.get("b/0/grip")).toBe(b.slot(0).grip);
    expect(nodes.get("a/0/grip")).toBeUndefined();
  });
});

describe("controller sample: pose velocities", () => {
  it("reports grip and target-ray velocities when the device supplies them and omits them otherwise", async () => {
    const session = new Session();
    const source = new Source({ handedness: "right" });
    session.inputSources = [source];
    const controller = new WebXRSessionController({ xr: { requestSession: async () => session } });
    await controller.start();
    const identity = poseMatrix([0, 0, 0], IDENTITY);
    const withVelocity = controller.sampleFrame({
      getPose: (space) => space === source.gripSpace
        ? { transform: { matrix: identity }, linearVelocity: { x: 1, y: 2, z: 3 }, angularVelocity: [0.1, 0.2, 0.3] }
        : { transform: { matrix: identity }, linearVelocity: [4, 5, 6] }
    }).controllers[0]!;
    expect(withVelocity.gripLinearVelocity).toEqual([1, 2, 3]);
    expect(withVelocity.gripAngularVelocity).toEqual([0.1, 0.2, 0.3]);
    expect(withVelocity.targetRayLinearVelocity).toEqual([4, 5, 6]);
    expect("targetRayAngularVelocity" in withVelocity).toBe(false);

    const without = controller.sampleFrame({ getPose: () => ({ transform: { matrix: identity } }) }).controllers[0]!;
    for (const key of ["gripLinearVelocity", "gripAngularVelocity", "targetRayLinearVelocity", "targetRayAngularVelocity"]) {
      expect(key in without, key).toBe(false);
    }
    expect(without.gripMatrix).toEqual(identity);
    // A non-finite velocity is dropped, not passed on.
    const broken = controller.sampleFrame({ getPose: () => ({ transform: { matrix: identity }, linearVelocity: [Number.NaN, 0, 0] }) }).controllers[0]!;
    expect("gripLinearVelocity" in broken).toBe(false);
    expect(controller.inputSourceId(source)).toBe(withVelocity.id);
    await controller.end();
  });
});
