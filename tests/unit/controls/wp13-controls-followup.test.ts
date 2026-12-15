import { describe, expect, it, vi } from "vitest";
import { InputSnapshot } from "@aura3d/input";
import { Quaternion, Vector3 } from "@aura3d/math";
import { Bounds3, CameraUtils, PerspectiveCamera, SceneNode } from "@aura3d/scene";
import { ArcballControls, createSceneCameraControlAdapter, DragControls, EditorFlyControls, FirstPersonControls, FlyControls, TrackballControls, TransformControls, type Vector3Like } from "@aura3d/controls";

const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });
const pose = () => ({ position: vec(), rotation: vec() });
const appliedKeys = (...codes: string[]) => new InputSnapshot({ keys: new Set(codes) });
const positiveZ = new Vector3(0, 0, 1);
const xyz = ({ x, y, z }: Vector3Like) => new Vector3(x, y, z);
const orientation = ({ x, y, z }: Vector3Like) => Quaternion.fromEuler(x, y, z);

class PointerSurface extends EventTarget {
  readonly style = { touchAction: "" };
  readonly width = 200;
  readonly height = 100;
  cssWidth = 200;
  getBoundingClientRect() { return { left: 0, top: 0, width: this.cssWidth, height: 100 }; }
  pointer(type: string, clientX: number, clientY = 10) {
    this.dispatchEvent(Object.assign(new Event(type), {
      pointerId: 1, pointerType: "mouse", button: 0, buttons: /up|cancel/.test(type) ? 0 : 1,
      clientX, clientY
    }));
  }
  get element(): HTMLElement { return this as unknown as HTMLElement; }
}

const ray = ({ clientX }: PointerEvent) => ({ origin: vec(clientX, 0, 10), direction: vec(0, 0, -1) });

describe("DragControls follow-up", () => {
  it("rotates compatibility objects with the configured speed without translating them", () => {
    const element = new PointerSurface();
    const target = { ...pose(), type: "Mesh", pickRadius: 1 };
    const drag = new DragControls({ element: element.element, root: target, rayFromPointer: ray, mode: "rotate", rotateSpeed: 2 });
    element.pointer("pointerdown", 0);
    expect(drag.transforms.mode).toBe("rotate");
    element.pointer("pointermove", 20);
    expect(target.rotation.y).toBeCloseTo(0.4);
    expect(target.position).toEqual(vec());
    element.pointer("pointercancel", 20);
    element.pointer("pointermove", 40);
    expect(target.rotation.y).toBeCloseTo(0.4);
  });

  it("moves and rotates a native root rather than its nested hit child", () => {
    const element = new PointerSurface();
    const root = new SceneNode();
    const parent = new SceneNode();
    const child = new SceneNode();
    child.setLocalBounds(new Bounds3([-1, -1, -1], [1, 1, 1]));
    root.addChild(parent);
    parent.addChild(child);
    const drag = new DragControls({ element: element.element, root, rayFromPointer: ray, transformGroup: true });
    element.pointer("pointerdown", 0);
    expect(drag.dragging).toBe(root);
    element.pointer("pointermove", 3);
    element.pointer("pointerup", 3);
    expect(root.transform.position).toEqual([3, 0, 0]);
    drag.mode = "rotate";
    element.pointer("pointerdown", 3);
    element.pointer("pointermove", 23);
    expect(root.transform.rotation[1]).toBeCloseTo(Math.sin(0.1));
    expect(child.transform.position).toEqual([0, 0, 0]);
    expect(child.transform.rotation).toEqual([0, 0, 0, 1]);
  });

  it("skips grandchildren in shallow compatibility and native bounds picking", () => {
    const grandchild = { ...pose(), type: "Mesh", pickRadius: 1 };
    const root = { position: vec(), children: [{ position: vec(), children: [grandchild] }] };
    const nativeRoot = new SceneNode(), nativeChild = new SceneNode(), nativeGrandchild = new SceneNode();
    nativeRoot.addChild(nativeChild);
    nativeChild.addChild(nativeGrandchild);
    nativeGrandchild.setLocalBounds(new Bounds3([-1, -1, -1], [1, 1, 1]));
    for (const candidate of [root, nativeRoot]) {
      const element = new PointerSurface();
      const drag = new DragControls({ element: element.element, root: candidate, rayFromPointer: ray, recursive: false });
      element.pointer("pointerdown", 0);
      expect(drag.dragging).toBeNull();
      drag.recursive = true;
      element.pointer("pointerdown", 0);
      expect(drag.dragging).toBe(candidate === nativeRoot ? nativeGrandchild : grandchild);
    }
  });
});

describe("TrackballControls quaternion tumble", () => {
  it("orbits over the pole via bound input, keeps orthogonal up, rolls and resets", () => {
    const element = new PointerSurface();
    const camera = { position: vec(0, 0, 5), up: vec(0, 1), lookAt: vi.fn() };
    const controls = new TrackballControls(camera, { element, rotateSpeed: 0.01 });
    element.pointer("pointerdown", 0, 10);
    for (const y of [150, 170, 220]) element.pointer("pointermove", 0, y);
    expect(camera.position.z).toBeCloseTo(5 * Math.cos(2.1));
    expect(camera.up.y).toBeCloseTo(Math.cos(2.1));
    expect(xyz(camera.position).dot(xyz(camera.up))).toBeCloseTo(0, 12);
    const before = { ...camera.position };
    controls.roll(Math.PI / 2);
    expect(xyz(camera.position).distanceTo(xyz(before))).toBeCloseTo(0, 12);
    expect(Math.abs(camera.up.x)).toBeCloseTo(1);
    controls.noRoll = true;
    controls.roll(Math.PI);
    expect(Math.abs(camera.up.x)).toBeCloseTo(1);
    controls.reset();
    expect(camera.position).toEqual(vec(0, 0, 5));
    expect(camera.up).toEqual(vec(0, 1));
  });

  it("composes detached rotations over the pole and rejects invalid deltas", () => {
    const ball = new TrackballControls();
    ball.rotate(0, 1.2);
    ball.rotate(0, 1.2);
    const forward = orientation(ball.state.rotation).rotateVector(positiveZ);
    expect(forward.z).toBeCloseTo(Math.cos(2.4));
    expect(forward.y).toBeCloseTo(-Math.sin(2.4));
    const before = ball.state.rotation.clone();
    ball.rotate(Infinity, 1);
    ball.roll(NaN);
    expect(ball.state.rotation).toEqual(before);
  });
});

describe("FlyControls free tumble", () => {
  it("crosses the pitch pole and moves along the rolled local axes in both APIs", () => {
    const camera = pose(), engineCamera = pose();
    const fly = new FlyControls(camera, { freeTumble: true, lookSpeed: 0.01, dragToLook: false, rollSpeed: Math.PI / 2 });
    const engine = new EditorFlyControls(engineCamera, { freeTumble: true, baseSpeed: 1, lookSpeed: 0.01, dragToLook: false, rollSpeed: Math.PI / 2 });
    for (const update of [fly.applyInput.bind(fly), engine.update.bind(engine)]) {
      update(new InputSnapshot({ pointer: { deltaY: -210 } }), 0);
      update(appliedKeys("KeyR", "KeyW"), 1);
      update(appliedKeys("KeyD"), 1);
      update(appliedKeys("KeyE"), 1);
    }
    const expected = Quaternion.fromEuler(2.1, 0, 0).multiply(Quaternion.fromEuler(0, 0, Math.PI / 2));
    const position = expected.rotateVector(new Vector3(1, 1, 1));
    expect(xyz(camera.position).distanceTo(position)).toBeCloseTo(0, 12);
    const actual = orientation(camera.rotation);
    expect(Math.abs(actual.x * expected.x + actual.y * expected.y + actual.z * expected.z + actual.w * expected.w)).toBeCloseTo(1, 12);
    expect(engineCamera).toEqual(camera);
  });

  it("writes the same quaternion to the native scene camera adapter", () => {
    const camera = new PerspectiveCamera();
    const fly = new FlyControls(createSceneCameraControlAdapter(camera), { freeTumble: true, dragToLook: false, lookSpeed: 0.01 });
    fly.applyInput(new InputSnapshot({ pointer: { deltaX: -60, deltaY: -210 } }), 0);
    const expected = Quaternion.fromEuler(2.1, 0.6, 0, "YXZ");
    const actual = new Quaternion(...camera.transform.rotation);
    expect(actual.rotateVector(positiveZ).distanceTo(expected.rotateVector(positiveZ))).toBeCloseTo(0, 12);
  });
});

describe("FirstPersonControls look and drag", () => {
  it("reports active drag immediately and gates pointer look without disabling movement", () => {
    const element = new PointerSurface(), camera = pose();
    const walk = new FirstPersonControls(camera, { element, activeLook: false, lookSpeed: 0.01 });
    expect(walk.mouseDragOn).toBe(false);
    element.pointer("pointerdown", 0);
    expect(walk.mouseDragOn).toBe(true);
    element.pointer("pointermove", 20);
    walk.update();
    expect(camera.rotation.y).toBe(0);
    walk.applyInput(appliedKeys("KeyW"), 1);
    expect(camera.position).toEqual(vec(0, 0, 1));
    walk.activeLook = true;
    element.pointer("pointermove", 30);
    walk.update();
    expect(camera.rotation.y).toBeCloseTo(-0.1);
    element.pointer("pointercancel", 30);
    expect(walk.mouseDragOn).toBe(false);
  });

  it("targets vector and numeric points, keeps subsequent look relative, and ignores a coincident point", () => {
    const camera = pose(), walk = new FirstPersonControls(camera);
    walk.lookAt(vec(2, 1, -2));
    expect(camera.rotation.y).toBeCloseTo(-Math.PI / 4);
    expect(camera.rotation.x).toBeCloseTo(Math.atan2(1, Math.sqrt(8)));
    walk.activeLook = false;
    walk.look(0.1, 0);
    expect(camera.rotation.y).toBeCloseTo(-Math.PI / 4 + 0.1);
    expect(walk.mouseDragOn).toBe(false);
    walk.lookAt(0, 0, -2);
    expect(camera.rotation.y).toBe(0);
    walk.lookAt(camera.position);
    expect(camera.rotation.x).toBe(0);
  });

  it("refreshes the cached viewport dimensions used by bound pointer input", () => {
    const element = new PointerSurface(), camera = pose();
    const walk = new FirstPersonControls(camera, { element, lookSpeed: 0.01 });
    element.pointer("pointerdown", 0);
    element.cssWidth = 100;
    element.pointer("pointermove", 10);
    walk.update();
    expect(camera.rotation.y).toBeCloseTo(-0.1);
    walk.handleResize();
    element.pointer("pointermove", 20);
    walk.update();
    expect(camera.rotation.y).toBeCloseTo(-0.3);
    walk.disconnect();
    expect(walk.mouseDragOn).toBe(false);
  });
});

describe("WP13 TransformControls, ArcballControls and CameraUtils hardening", () => {
  it("cancels TransformControls drag on window blur, ignores stale lostpointercapture, and unwraps rotation past ±π", () => {
    const view = new EventTarget();
    let captured = false;
    const surface = Object.assign(new PointerSurface(), {
      ownerDocument: { defaultView: view },
      setPointerCapture: () => { captured = true; },
      releasePointerCapture: () => { captured = false; },
      hasPointerCapture: () => captured
    });
    const raySpy = vi.fn(({ clientX, clientY }: { clientX: number; clientY: number }) => ({
      origin: vec(clientX, clientY, 5),
      direction: vec(0, 0, -1)
    }));
    const target = { position: vec(0, 0, 0), rotation: vec(0, 0, 0), scale: vec(1, 1, 1) };
    const gizmo = new TransformControls({ mode: "rotate", size: 1, pickTolerance: 0.25, rayFromPointer: raySpy });
    gizmo.attach(target);
    gizmo.connect(surface);

    // Pick Z rotation ring at angle +170 deg, then drag to -170 deg across the ±π seam.
    const a0 = (170 * Math.PI) / 180;
    const a1 = (-170 * Math.PI) / 180;
    surface.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 1, button: 0, clientX: Math.cos(a0), clientY: Math.sin(a0) }));
    expect(gizmo.dragging).toBe(true);

    // Foreign pointerdown while dragging short-circuits before calling rayFromPointer.
    const callsBeforeForeign = raySpy.mock.calls.length;
    surface.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 2, button: 0, clientX: 0, clientY: 0 }));
    expect(raySpy.mock.calls.length).toBe(callsBeforeForeign);

    // Stale lostpointercapture while pointer capture is still active must not cancel the drag.
    surface.dispatchEvent(Object.assign(new Event("lostpointercapture"), { pointerId: 1 }));
    expect(gizmo.dragging).toBe(true);

    // Drag across ±π: delta should be +20° (not -340°).
    surface.dispatchEvent(Object.assign(new Event("pointermove"), { pointerId: 1, clientX: Math.cos(a1), clientY: Math.sin(a1) }));
    expect(target.rotation.z).toBeCloseTo((20 * Math.PI) / 180, 5);

    // Window blur cancels the active drag cleanly.
    view.dispatchEvent(new Event("blur"));
    expect(gizmo.dragging).toBe(false);
    gizmo.dispose();
  });

  it("balances ArcballControls focus start/end events on re-entrant focus, disable and disconnect", () => {
    const camera = { position: vec(0, 0, 5), up: vec(0, 1, 0), lookAt: vi.fn() };
    const controls = new ArcballControls(camera);
    const events: string[] = [];
    controls.addEventListener("start", () => events.push("start"));
    controls.addEventListener("end", () => events.push("end"));

    controls.focus(vec(2, 0, 0), 1);
    controls.focus(vec(4, 0, 0), 1);
    expect(events).toEqual(["start", "end", "start"]);

    controls.enabled = false;
    expect(events).toEqual(["start", "end", "start", "end"]);

    controls.enabled = true;
    controls.focus(vec(6, 0, 0), 1);
    controls.disconnect();
    expect(events).toEqual(["start", "end", "start", "end", "start", "end"]);
    controls.dispose();
  });

  it("frames portal corners accurately under a rotated grandparent and when inheritParentRotation is false (R187-635)", () => {
    const bl: [number, number, number] = [-1, 0, 0];
    const br: [number, number, number] = [1, 0, 0];
    const tl: [number, number, number] = [-1, 2, 0];

    // Rotated grandparent + translated parent (without manual updateWorldTransform).
    const grand = new SceneNode({ name: "grand" });
    const parent = new SceneNode({ name: "parent" });
    const cam = new PerspectiveCamera({ near: 0.1, far: 100 });
    grand.addChild(parent);
    parent.addChild(cam);
    grand.transform.setRotation(0, Math.SQRT1_2, 0, Math.SQRT1_2); // 90 deg Y
    parent.transform.setPosition(-3, 1, 0); // maps to world (0, 1, 3) under grand's +90 deg Y rotation
    CameraUtils.frameCorners(cam, bl, br, tl);
    const m = cam.transform.worldMatrix;
    // Camera world basis must align with rectangle axes: right=+X, up=+Y, normal=+Z.
    expect(m[0]).toBeCloseTo(1, 5);
    expect(m[5]).toBeCloseTo(1, 5);
    expect(m[10]).toBeCloseTo(1, 5);

    // Gyroscope camera (inheritParentRotation = false) under rotated parent.
    const gyroCam = new PerspectiveCamera({ near: 0.1, far: 100 });
    gyroCam.transform.setInheritParentRotation(false);
    parent.addChild(gyroCam);
    CameraUtils.frameCorners(gyroCam, bl, br, tl);
    const gm = gyroCam.transform.worldMatrix;
    expect(gm[0]).toBeCloseTo(1, 5);
    expect(gm[5]).toBeCloseTo(1, 5);
    expect(gm[10]).toBeCloseTo(1, 5);
  });
});
