import { InputSnapshot } from "@aura3d/input";
import { describe, expect, it } from "vitest";
import { PerspectiveCamera } from "@aura3d/scene";
import { Controls, MapControls, OrbitControls, createSceneCameraControlAdapter, type ControlsElementLike } from "../../../packages/controls/src";

const R = 10;
const camera = () => ({ position: { x: 0, y: 0, z: R }, fov: 60, aspect: 2, lookAt() {} });
/** Lets the camera sit level with the target (the default upper polar limit would lift it). */
const level = { maxPolar: Math.PI - 0.001 };
const drag = (button: number, deltaX: number, deltaY = 0, keys: string[] = []) => new InputSnapshot({
  keys: new Set(keys),
  pointer: { deltaX, deltaY, buttons: new Map([[button, { down: true, pressed: true, released: false }]]) }
});
const wheel = (wheelY: number) => new InputSnapshot({ pointer: { wheelY } });
const touches = (points: number[][]) => new InputSnapshot({ pointer: { touches: points.map(([x, y], id) => ({ id, x: x!, y: y! })) } });
const idle = () => new InputSnapshot();
/** The camera has not moved from its start on the +Z axis (the engine places it with sin and cos). */
function expectAtStart(cam: { position: { x: number; y: number; z: number } }): void {
  expect(cam.position.x).toBeCloseTo(0, 12);
  expect(cam.position.y).toBeCloseTo(0, 12);
  expect(cam.position.z).toBeCloseTo(R, 12);
}

/** A headless element: listeners, pointer capture, a style and a rectangle. No DOM library. */
class FakeElement extends EventTarget {
  readonly style = { touchAction: "", cursor: "" };
  readonly captured = new Set<number>();
  readonly ownerDocument = { defaultView: new EventTarget() };
  added = 0;
  removed = 0;
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 400 }; }
  setPointerCapture(id: number): void { this.captured.add(id); }
  hasPointerCapture(id: number): boolean { return this.captured.has(id); }
  releasePointerCapture(id: number): void { this.captured.delete(id); }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void {
    this.added++;
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void {
    this.removed++;
    super.removeEventListener(...args);
  }
}

function emit(target: EventTarget, type: string, init: Record<string, unknown> = {}): Event {
  const event = Object.assign(new Event(type, { cancelable: true }), init);
  target.dispatchEvent(event);
  return event;
}
const mouse = (clientX: number, clientY: number, button = 0, buttons = 1) => ({ clientX, clientY, button, buttons, pointerId: 1, pointerType: "mouse" });
const finger = (pointerId: number, clientX: number, clientY: number) => ({ clientX, clientY, button: 0, buttons: 1, pointerId, pointerType: "touch" });

describe("OrbitControls auto-rotate", () => {
  it("is off by default and orbits once every 30 seconds at speed 2", () => {
    const still = camera();
    new OrbitControls(still, level).update(5);
    expectAtStart(still);

    const cam = camera();
    const controls = new OrbitControls(cam, { ...level, autoRotate: true });
    expect(controls.autoRotateSpeed).toBe(2);
    for (let frame = 0; frame < 450; frame++) controls.update(1 / 60); // 7.5 s: a quarter orbit
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-Math.PI / 2, 9);
    expect(cam.position.x).toBeCloseTo(-R, 9);
    expect(cam.position.z).toBeCloseTo(0, 9);
    expect(controls.getDistance()).toBe(R);
  });

  it("scales with autoRotateSpeed, reverses with a negative speed and waits while the user drags", () => {
    const cam = camera();
    const controls = new OrbitControls(cam, level);
    controls.autoRotate = true;
    controls.autoRotateSpeed = -4;
    for (let frame = 0; frame < 225; frame++) controls.update(1 / 60); // 3.75 s at double speed
    expect(controls.getAzimuthalAngle()).toBeCloseTo(Math.PI / 2, 9);
    const held = controls.getAzimuthalAngle();
    controls.applyInput(drag(0, 0, 0), 1);
    expect(controls.getAzimuthalAngle()).toBe(held);
    controls.applyInput(idle(), 1);
    expect(controls.getAzimuthalAngle()).toBeGreaterThan(held);
  });
});

describe("OrbitControls angle limits", () => {
  it("stops a long drag at the azimuth limit it reaches", () => {
    const controls = new OrbitControls(camera(), { ...level, minAzimuthAngle: -Math.PI / 4, maxAzimuthAngle: Math.PI / 3 });
    controls.rotate(4000, 0); // 20 rad of drag
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-Math.PI / 4, 12);
    controls.rotate(-4000, 0);
    expect(controls.getAzimuthalAngle()).toBeCloseTo(Math.PI / 3, 12);
    controls.rotate(40, 0);
    expect(controls.getAzimuthalAngle()).toBeCloseTo(Math.PI / 3 - 0.2, 12);
  });

  it("applies azimuth limits set after construction, and none by default", () => {
    const controls = new OrbitControls(camera(), level);
    expect(controls.minAzimuthAngle).toBe(-Infinity);
    expect(controls.maxAzimuthAngle).toBe(Infinity);
    controls.rotate(-2000, 0);
    expect(controls.getAzimuthalAngle()).toBeCloseTo(10, 12);
    controls.minAzimuthAngle = -0.5;
    controls.maxAzimuthAngle = 0.5;
    controls.update();
    // 10 rad is the same direction as 10 - 4 PI = -2.57 rad, so the nearer limit is the lower one.
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.5, 12);
    controls.rotate(-150, 0);
    expect(controls.getAzimuthalAngle()).toBeCloseTo(0.25, 12);
  });

  it("clamps the polar angle to minPolarAngle and maxPolarAngle", () => {
    const cam = camera();
    const controls = new OrbitControls(cam, level);
    controls.minPolarAngle = Math.PI / 3;
    controls.maxPolarAngle = Math.PI / 2;
    controls.rotate(0, 10_000);
    expect(controls.getPolarAngle()).toBeCloseTo(Math.PI / 3, 12);
    expect(cam.position.y).toBeCloseTo(R * Math.cos(Math.PI / 3), 9);
    controls.rotate(0, -10_000);
    expect(controls.getPolarAngle()).toBeCloseTo(Math.PI / 2, 12);
    expect(cam.position.y).toBeCloseTo(0, 9);
  });
});

describe("OrbitControls distance and zoom limits", () => {
  it("keeps a perspective camera between minDistance and maxDistance", () => {
    const controls = new OrbitControls(camera(), level);
    controls.minDistance = 4;
    controls.maxDistance = 25;
    controls.applyInput(wheel(-100_000));
    expect(controls.getDistance()).toBe(4);
    controls.applyInput(wheel(100_000));
    expect(controls.getDistance()).toBe(25);
    // A limit tightened later pulls the camera in on the next update.
    controls.maxDistance = 12;
    controls.update();
    expect(controls.getDistance()).toBe(12);
  });

  it("keeps an orthographic camera between minZoom and maxZoom", () => {
    const cam = { ...camera(), isOrthographicCamera: true, left: -4, right: 4, top: 2, bottom: -2, zoom: 1, updateProjectionMatrix() {} };
    const controls = new OrbitControls(cam, level);
    controls.minZoom = 0.5;
    controls.maxZoom = 3;
    controls.applyInput(wheel(-100_000));
    expect(cam.zoom).toBe(3);
    controls.applyInput(wheel(100_000));
    expect(cam.zoom).toBe(0.5);
    expect(controls.getDistance()).toBe(R);
  });
});

describe("OrbitControls input maps", () => {
  it("remaps the mouse buttons", () => {
    const controls = new OrbitControls(camera(), level);
    expect(controls.mouseButtons).toEqual({ left: "rotate", middle: "pan", right: "pan" });
    controls.mouseButtons.left = "pan";
    controls.mouseButtons.right = "rotate";
    controls.mouseButtons.middle = "dolly";

    controls.applyInput(drag(0, 10, 0));
    expect(controls.getAzimuthalAngle()).toBe(0);
    expect(controls.state.target.x).toBeCloseTo(-10 * R * 0.002, 12);

    controls.applyInput(drag(2, 100, 0));
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.5, 12);

    controls.applyInput(drag(1, 0, 100)); // dragging down by 100 px is one wheel notch out
    expect(controls.getDistance()).toBeCloseTo(R / 0.95, 12);
  });

  it("turns a button off with null and accepts the map as an option", () => {
    const cam = camera();
    const controls = new OrbitControls(cam, { ...level, mouseButtons: { left: null, middle: "rotate" } });
    controls.applyInput(drag(0, 200, 50));
    expectAtStart(cam);
    controls.applyInput(drag(1, 100, 0));
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.5, 12);
    expect(controls.mouseButtons.right).toBe("pan");
  });

  it("pans with a rotate button while Shift is held", () => {
    const controls = new OrbitControls(camera(), level);
    controls.applyInput(drag(0, 10, 0, ["ShiftLeft"]));
    expect(controls.getAzimuthalAngle()).toBe(0);
    expect(controls.state.target.x).toBeCloseTo(-0.2, 12);
  });

  it("remaps one-finger and two-finger touches", () => {
    const rotate = new OrbitControls(camera(), level);
    expect(rotate.touches).toEqual({ one: "rotate", two: "dolly-pan" });
    rotate.applyInput(touches([[100, 100]]));
    rotate.applyInput(touches([[110, 100]]));
    expect(rotate.getAzimuthalAngle()).toBeCloseTo(-0.05, 12);

    const pan = new OrbitControls(camera(), { ...level, touches: { one: "pan", two: "dolly-rotate" } });
    pan.applyInput(touches([[100, 100]]));
    pan.applyInput(touches([[110, 100]]));
    expect(pan.getAzimuthalAngle()).toBe(0);
    expect(pan.state.target.x).toBeCloseTo(-0.2, 12);
    pan.applyInput(idle());
    // Two fingers moving together by 20 px rotate; they do not pan.
    pan.applyInput(touches([[100, 100], [200, 100]]));
    pan.applyInput(touches([[120, 100], [220, 100]]));
    expect(pan.getAzimuthalAngle()).toBeCloseTo(-0.1, 12);
    expect(pan.state.target.x).toBeCloseTo(-0.2, 12);
    expect(pan.getDistance()).toBeCloseTo(R, 12);

    const off = new OrbitControls(camera(), { ...level, touches: { one: null, two: null } });
    off.applyInput(touches([[100, 100]]));
    off.applyInput(touches([[180, 140]]));
    off.applyInput(idle());
    off.applyInput(touches([[100, 100], [200, 100]]));
    off.applyInput(touches([[100, 100], [400, 100]]));
    expect(off.getAzimuthalAngle()).toBe(0);
    expect(off.getDistance()).toBe(R);
  });
});

describe("OrbitControls keys", () => {
  it("pans by keyPanSpeed pixels per arrow key", () => {
    const controls = new OrbitControls(camera(), level);
    expect(controls.keyPanSpeed).toBe(7);
    expect(controls.handleKeyDown("ArrowLeft")).toBe(true);
    expect(controls.state.target.x).toBeCloseTo(-7 * R * 0.002, 12);
    expect(controls.handleKeyDown("ArrowRight")).toBe(true);
    expect(controls.state.target.x).toBeCloseTo(0, 12);
    controls.keyPanSpeed = 20;
    expect(controls.handleKeyDown("ArrowUp")).toBe(true);
    expect(controls.state.target.y).toBeCloseTo(20 * R * 0.002, 12);
    expect(controls.handleKeyDown("KeyQ")).toBe(false);
    expect(controls.getAzimuthalAngle()).toBe(0);
  });

  it("rotates when Ctrl, Meta or Shift is held", () => {
    const controls = new OrbitControls(camera(), level);
    controls.keyRotateSpeed = 10;
    controls.handleKeyDown("ArrowLeft", { shift: true });
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.05, 12);
    controls.handleKeyDown("ArrowUp", { ctrl: true });
    expect(controls.getPolarAngle()).toBeCloseTo(Math.PI / 2 - 0.05, 12);
    expect(controls.state.target.x).toBe(0);
  });

  it("uses custom key codes and respects the enable flags", () => {
    const controls = new OrbitControls(camera(), { ...level, keys: { left: "KeyA", right: "KeyD" } });
    expect(controls.keys).toEqual({ left: "KeyA", up: "ArrowUp", right: "KeyD", bottom: "ArrowDown" });
    expect(controls.handleKeyDown("ArrowLeft")).toBe(false);
    expect(controls.handleKeyDown("KeyA")).toBe(true);
    expect(controls.state.target.x).toBeCloseTo(-0.14, 12);
    controls.enablePan = false;
    expect(controls.handleKeyDown("KeyA")).toBe(false);
    controls.enabled = false;
    expect(controls.handleKeyDown("KeyA", { shift: true })).toBe(false);
  });

  it("listenToKeyEvents applies keydown events until stopped", () => {
    const controls = new OrbitControls(camera(), level);
    const keyboard = new EventTarget();
    controls.listenToKeyEvents(keyboard);
    const handled = emit(keyboard, "keydown", { code: "ArrowLeft" });
    expect(controls.state.target.x).toBeCloseTo(-0.14, 12);
    expect(handled.defaultPrevented).toBe(true);
    expect(emit(keyboard, "keydown", { code: "KeyZ" }).defaultPrevented).toBe(false);
    emit(keyboard, "keydown", { code: "ArrowLeft", shiftKey: true });
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.005, 12);
    controls.stopListenToKeyEvents();
    emit(keyboard, "keydown", { code: "ArrowLeft" });
    expect(controls.state.target.x).toBeCloseTo(-0.14, 12);
  });
});

describe("OrbitControls pan modes", () => {
  it("screen panning moves the target in the camera plane", () => {
    const cam = camera();
    const controls = new OrbitControls(cam, { ...level, panMode: "screen" });
    controls.rotate(-100, -120); // azimuth 0.5, camera tilted 0.6 rad above the horizon
    const before = { ...controls.state.target };
    const view = { x: cam.position.x - before.x, y: cam.position.y - before.y, z: cam.position.z - before.z };
    controls.pan(30, 40);
    const moved = { x: controls.state.target.x - before.x, y: controls.state.target.y - before.y, z: controls.state.target.z - before.z };
    expect(Math.hypot(moved.x, moved.y, moved.z)).toBeCloseTo(50 * R * 0.002, 10);
    // No component along the view direction: the pan stays in the screen plane.
    expect(moved.x * view.x + moved.y * view.y + moved.z * view.z).toBeCloseTo(0, 10);
    expect(moved.z).not.toBeCloseTo(0, 3);

    // The default mode moves along world X and Y only, whatever the camera angle.
    const world = new OrbitControls(camera(), level);
    world.rotate(-100, -120);
    world.pan(30, 40);
    expect(world.state.target.z).toBe(0);
    expect(world.panMode).toBe("world-xy");
  });

  it("with a viewport, one pixel of screen pan is one pixel of scene travel at the target", () => {
    const controls = new OrbitControls(camera(), { ...level, panMode: "screen", viewport: () => ({ x: 0, y: 0, width: 800, height: 400 }) });
    controls.pan(40, 0);
    // The view is 2 * 10 * tan(30 deg) world units tall over 400 px.
    expect(controls.state.target.x).toBeCloseTo(-40 * 2 * R * Math.tan(Math.PI / 6) / 400, 10);
  });
});

describe("OrbitControls target and cursor", () => {
  it("follows a target edited in place and keeps it within maxTargetRadius of the cursor", () => {
    const cam = camera();
    const controls = new OrbitControls(cam, level);
    controls.target.y = 2;
    controls.update();
    expect(cam.position.y).toBeCloseTo(2, 12);
    expect(controls.state.target.y).toBe(2);

    controls.cursor.y = 2;
    controls.maxTargetRadius = 1.5;
    controls.pan(-5000, 0);
    expect(controls.state.target.x).toBeCloseTo(1.5, 12);
    expect(controls.state.target.y).toBeCloseTo(2, 12);
    controls.minTargetRadius = 1;
    controls.pan(60, 0); // would bring the target to x = 0.3
    expect(controls.state.target.x).toBeCloseTo(1, 12);
  });

  it("saves and restores the view", () => {
    const cam = camera();
    const controls = new OrbitControls(cam, level);
    controls.rotate(100, 0);
    controls.pan(10, 0);
    // Before saving, the stored view is the one the controls were created with.
    expect(controls.target0).toEqual({ x: 0, y: 0, z: 0 });
    expect(controls.position0.z).toBeCloseTo(R, 12);
    expect(controls.zoom0).toBe(1);
    controls.saveState();
    const saved = { ...cam.position };
    expect(controls.target0.x).toBeCloseTo(controls.state.target.x, 12);
    expect(controls.position0.x).toBeCloseTo(saved.x, 12);
    expect(controls.position0.z).toBeCloseTo(saved.z, 12);
    controls.rotate(300, 40);
    controls.applyInput(wheel(-400));
    controls.reset();
    expect(cam.position.x).toBeCloseTo(saved.x, 12);
    expect(cam.position.y).toBeCloseTo(saved.y, 12);
    expect(cam.position.z).toBeCloseTo(saved.z, 12);
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.5, 12);
  });
});

describe("OrbitControls up vector", () => {
  const zUp = { up: { x: 0, y: 0, z: 1 }, maxPolar: Math.PI - 0.001 };
  /** A camera on the +Y axis of a Z-up scene, level with the target. */
  const zUpCamera = () => {
    const calls: { target: unknown; up: unknown }[] = [];
    return { position: { x: 0, y: R, z: 0 }, fov: 60, aspect: 2, calls, lookAt(target: unknown, up?: unknown) { calls.push({ target, up }); } };
  };

  it("defaults to +Y and keeps calling lookAt with the target only", () => {
    const calls: unknown[][] = [];
    const cam = { position: { x: 0, y: 0, z: R }, lookAt(...args: unknown[]) { calls.push(args); } };
    const controls = new OrbitControls(cam, level);
    expect(controls.up).toEqual({ x: 0, y: 1, z: 0 });
    controls.rotate(40, 0);
    expect(calls.every(args => args.length === 1)).toBe(true);
  });

  it("turns around the Z axis and measures the polar angle from it in a Z-up scene", () => {
    const cam = zUpCamera();
    const controls = new OrbitControls(cam, zUp);
    expect(controls.up).toEqual({ x: 0, y: 0, z: 1 });
    expect(controls.getPolarAngle()).toBeCloseTo(Math.PI / 2, 12);
    expect(controls.getDistance()).toBeCloseTo(R, 12);
    // The camera has not been moved by attaching the controls.
    expect(cam.position.x).toBeCloseTo(0, 12);
    expect(cam.position.y).toBeCloseTo(R, 12);
    expect(cam.position.z).toBeCloseTo(0, 12);

    controls.rotate(100, 0); // a horizontal drag: 0.5 rad around Z, height unchanged
    expect(cam.position.z).toBeCloseTo(0, 12);
    expect(Math.hypot(cam.position.x, cam.position.y)).toBeCloseTo(R, 12);
    expect(Math.abs(Math.atan2(cam.position.x, cam.position.y))).toBeCloseTo(0.5, 12);

    controls.rotate(0, 100); // a vertical drag: the camera rises along Z
    expect(controls.getPolarAngle()).toBeCloseTo(Math.PI / 2 - 0.5, 12);
    expect(cam.position.z).toBeCloseTo(R * Math.sin(0.5), 12);
    expect(Math.hypot(cam.position.x, cam.position.y, cam.position.z)).toBeCloseTo(R, 12);
    // The camera is told which way is up.
    expect(cam.calls.at(-1)!.up).toEqual({ x: 0, y: 0, z: 1 });
  });

  it("clamps the polar angle against the Z axis and auto-rotates around it", () => {
    const cam = zUpCamera();
    const controls = new OrbitControls(cam, { ...zUp, maxPolar: Math.PI / 2, autoRotate: true });
    controls.rotate(0, -10_000); // try to go below the ground plane
    expect(cam.position.z).toBeCloseTo(0, 9);
    for (let frame = 0; frame < 450; frame++) controls.update(1 / 60); // a quarter orbit
    expect(cam.position.z).toBeCloseTo(0, 9);
    expect(Math.abs(cam.position.x)).toBeCloseTo(R, 9);
    expect(cam.position.y).toBeCloseTo(0, 9);
  });

  it("pans on the ground plane of a Z-up scene", () => {
    const controls = new OrbitControls(zUpCamera(), { ...zUp, panMode: "ground" });
    controls.pan(30, 40);
    expect(controls.state.target.z).toBeCloseTo(0, 12);
    expect(Math.hypot(controls.state.target.x, controls.state.target.y)).toBeCloseTo(50 * R * 0.002, 12);
  });

  it("refreshes a live up basis without a jump or lost ground pan damping (646)", () => {
    const cam = zUpCamera();
    cam.position.z = 3;
    const controls = new OrbitControls(cam, { ...zUp, up: { x: 0, y: 1, z: 0 }, panMode: "ground", enableDamping: true });
    controls.pan(30, 40);
    const position = { ...cam.position };
    const { x, y, z } = controls.state.target;
    controls.refreshUpBasis({ x: 0, y: 0, z: 2 });
    expect(controls.up).toEqual({ x: 0, y: 0, z: 1 });
    expect(cam.position).toEqual(position);
    expect([controls.state.target.x, controls.state.target.y, controls.state.target.z]).toEqual([x, y, z]);
    controls.update(1 / 60);
    expect(controls.state.target.z).toBeCloseTo(z, 6);
    expect(Math.hypot(controls.state.target.x - x, controls.state.target.y - y)).toBeGreaterThan(0);
    controls.pan(40, 30);
    expect(controls.state.target.z).toBeCloseTo(z, 6);
  });

  it("keeps world Z pointing up the screen on a real scene camera", () => {
    const camera = new PerspectiveCamera({ aspect: 1, fovYRadians: Math.PI / 3, near: 0.1, far: 100 });
    camera.transform.setPosition(0, R, 0);
    const controls = new OrbitControls(createSceneCameraControlAdapter(camera), zUp);
    const ndc = (x: number, y: number, z: number): [number, number] => {
      camera.updateCameraMatrices();
      const m = camera.viewProjectionMatrix;
      const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
      return [(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w, (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w];
    };
    for (const [dx, dy] of [[0, 0], [150, 0], [-90, 60], [300, -40]] as const) {
      controls.rotate(dx, dy);
      // The target is at the centre of the picture and a point above it on Z is straight up from it.
      const centre = ndc(0, 0, 0);
      expect(centre[0]).toBeCloseTo(0, 9);
      expect(centre[1]).toBeCloseTo(0, 9);
      const above = ndc(0, 0, 1);
      expect(above[0]).toBeCloseTo(0, 9);
      expect(above[1]).toBeGreaterThan(0.05);
    }
  });

  it("normalizes the up vector and rejects a zero one", () => {
    expect(new OrbitControls(zUpCamera(), { up: { x: 0, y: 0, z: 5 } }).up).toEqual({ x: 0, y: 0, z: 1 });
    expect(() => new OrbitControls(zUpCamera(), { up: { x: 0, y: 0, z: 0 } })).toThrow(/up/);
  });
});

describe("OrbitControls events and switches", () => {
  it("reports start, change and end around a gesture", () => {
    const controls = new OrbitControls(camera(), level);
    const seen: string[] = [];
    const off = controls.addEventListener("change", event => {
      expect(event.target).toBe(controls);
      seen.push(event.type);
    });
    controls.addEventListener("start", event => seen.push(event.type));
    controls.addEventListener("end", event => seen.push(event.type));
    controls.applyInput(drag(0, 0, 0));
    controls.applyInput(drag(0, 50, 0));
    controls.applyInput(drag(0, 0, 0)); // held still: no change
    controls.applyInput(idle());
    expect(seen).toEqual(["start", "change", "end"]);
    controls.applyInput(wheel(-100));
    expect(seen).toEqual(["start", "change", "end", "start", "change", "end"]);
    controls.update(); // nothing moved
    expect(seen).toHaveLength(6);
    off();
    controls.rotate(10, 0);
    expect(seen).toHaveLength(6);
  });

  it("enableRotate, enableZoom, enablePan and enabled switch input off", () => {
    const cam = camera();
    const controls = new OrbitControls(cam, level);
    controls.enableRotate = false;
    controls.applyInput(drag(0, 100, 0));
    controls.enableZoom = false;
    controls.applyInput(wheel(-500));
    controls.enablePan = false;
    controls.applyInput(drag(2, 100, 0));
    expectAtStart(cam);
    controls.enableRotate = true;
    controls.enabled = false;
    expect(controls.state.enabled).toBe(false);
    controls.applyInput(drag(0, 100, 0));
    expectAtStart(cam);
    controls.enabled = true;
    controls.applyInput(drag(0, 100, 0));
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.5, 12);
  });
});

describe("OrbitControls element binding", () => {
  it("rotates on a mouse drag, ignores hover, captures the pointer and blocks the context menu", () => {
    const element = new FakeElement();
    const cam = camera();
    const controls = new OrbitControls(cam, { ...level, element });
    expect(controls.domElement).toBe(element);
    expect(controls.object).toBe(cam);
    expect(element.style.touchAction).toBe("none");
    const seen: string[] = [];
    for (const type of ["start", "change", "end"] as const) controls.addEventListener(type, event => seen.push(event.type));

    emit(element, "pointermove", mouse(40, 40, 0, 0)); // hover
    expectAtStart(cam);
    emit(element, "pointerdown", mouse(100, 100));
    expect(element.captured.has(1)).toBe(true);
    emit(element, "pointermove", mouse(150, 100));
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.25, 12);
    expect(cam.position.x).toBeCloseTo(R * Math.sin(-0.25), 10);
    emit(element, "pointermove", mouse(150, 140));
    expect(controls.getPolarAngle()).toBeCloseTo(Math.PI / 2 - 0.2, 12);
    emit(element, "pointerup", mouse(150, 140, 0, 0));
    expect(element.captured.has(1)).toBe(false);
    expect(seen).toEqual(["start", "change", "change", "end"]);
    emit(element, "pointermove", mouse(400, 300, 0, 0)); // hover again
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.25, 12);
    expect(emit(element, "contextmenu").defaultPrevented).toBe(true);
  });

  it("pans with the right button and with Shift plus the left button", () => {
    const element = new FakeElement();
    const controls = new OrbitControls(camera(), { ...level, element });
    emit(element, "pointerdown", mouse(100, 100, 2, 2));
    emit(element, "pointermove", mouse(110, 100, 2, 2));
    emit(element, "pointerup", mouse(110, 100, 2, 0));
    expect(controls.state.target.x).toBeCloseTo(-0.2, 12);
    emit(element, "pointerdown", { ...mouse(100, 100), shiftKey: true });
    emit(element, "pointermove", { ...mouse(110, 100), shiftKey: true });
    emit(element, "pointerup", mouse(110, 100, 0, 0));
    expect(controls.state.target.x).toBeCloseTo(-0.4, 12);
    expect(controls.getAzimuthalAngle()).toBe(0);
  });

  it("dollies on the wheel and stops the page from scrolling", () => {
    const element = new FakeElement();
    const controls = new OrbitControls(camera(), { ...level, element });
    const event = emit(element, "wheel", { deltaX: 0, deltaY: -100, clientX: 400, clientY: 200 });
    expect(event.defaultPrevented).toBe(true);
    expect(controls.getDistance()).toBeCloseTo(R * 0.95, 12);
    // A wheel that reports lines counts 16 px per line.
    emit(element, "wheel", { deltaX: 0, deltaY: 6.25, deltaMode: 1, clientX: 400, clientY: 200 });
    expect(controls.getDistance()).toBeCloseTo(R, 12);
    controls.enableZoom = false;
    expect(emit(element, "wheel", { deltaX: 0, deltaY: -100, clientX: 400, clientY: 200 }).defaultPrevented).toBe(false);
    expect(controls.getDistance()).toBeCloseTo(R, 12);
  });

  it("rotates with one finger and pinches with two", () => {
    const element = new FakeElement();
    const controls = new OrbitControls(camera(), { ...level, element });
    emit(element, "pointerdown", finger(5, 100, 200));
    emit(element, "pointermove", finger(5, 120, 200));
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.1, 12);
    emit(element, "pointerup", { ...finger(5, 120, 200), buttons: 0 });

    emit(element, "pointerdown", finger(6, 100, 200));
    emit(element, "pointerdown", finger(7, 300, 200));
    emit(element, "pointermove", finger(7, 400, 200)); // spread from 200 px to 300 px
    expect(controls.getDistance()).toBeCloseTo(R / 1.5, 9);
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.1, 12);
  });

  it("with damping, events queue the motion and update() spends it", () => {
    const element = new FakeElement();
    const controls = new OrbitControls(camera(), { ...level, element, enableDamping: true, dampingFactor: 0.1 });
    emit(element, "pointerdown", mouse(100, 100));
    emit(element, "pointermove", mouse(125, 100));
    emit(element, "pointermove", mouse(150, 100));
    emit(element, "pointerup", mouse(150, 100, 0, 0));
    expect(Math.abs(controls.getAzimuthalAngle())).toBeLessThan(1e-6);
    controls.update(1 / 60);
    // 10 % of the 0.25 rad drag. Queuing the three events spent about 4e-9 rad of it already.
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.025, 7);
    for (let frame = 0; frame < 400; frame++) controls.update(1 / 60);
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.25, 9);
  });

  it("does not auto-rotate while a button is held without moving", () => {
    const element = new FakeElement();
    const controls = new OrbitControls(camera(), { ...level, element, autoRotate: true });
    emit(element, "pointerdown", mouse(100, 100));
    controls.update(1);
    expect(controls.getAzimuthalAngle()).toBe(0);
    emit(element, "pointerup", mouse(100, 100, 0, 0));
    controls.update(1);
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-2 * Math.PI / 30, 12);
  });

  it("cursorStyle grab shows a grab cursor and a grabbing cursor during a drag", () => {
    const element = new FakeElement();
    const controls = new OrbitControls(camera(), { ...level, element });
    expect(controls.cursorStyle).toBe("auto");
    emit(element, "pointerdown", mouse(100, 100));
    emit(element, "pointerup", mouse(100, 100, 0, 0));
    expect(element.style.cursor).toBe(""); // "auto" leaves the cursor alone
    controls.cursorStyle = "grab";
    expect(element.style.cursor).toBe("grab");
    emit(element, "pointerdown", mouse(100, 100));
    expect(element.style.cursor).toBe("grabbing");
    emit(element, "pointermove", mouse(140, 100));
    expect(element.style.cursor).toBe("grabbing");
    emit(element, "pointerup", mouse(140, 100, 0, 0));
    expect(element.style.cursor).toBe("grab");
    controls.cursorStyle = "auto";
    expect(element.style.cursor).toBe("auto");
    controls.cursorStyle = "grab";
    controls.disconnect();
    expect(element.style.cursor).toBe("auto");
  });

  it("disconnect and dispose remove every listener and give touch-action back", () => {
    const element = new FakeElement();
    const controls = new OrbitControls(camera(), level);
    expect(controls.domElement).toBeNull();
    controls.connect(element);
    emit(element, "pointerdown", mouse(100, 100));
    controls.disconnect();
    expect(controls.domElement).toBeNull();
    expect(element.added).toBe(element.removed);
    expect(element.added).toBeGreaterThan(5);
    expect(element.style.touchAction).toBe("");
    expect(element.captured.size).toBe(0);
    emit(element, "pointermove", mouse(300, 100));
    expect(controls.getAzimuthalAngle()).toBe(0);

    controls.connect(element);
    const keyboard = new EventTarget();
    controls.listenToKeyEvents(keyboard);
    controls.dispose();
    expect(element.added).toBe(element.removed);
    emit(element, "pointerdown", mouse(100, 100));
    emit(element, "pointermove", mouse(300, 100));
    emit(keyboard, "keydown", { code: "ArrowLeft" });
    expect(controls.getAzimuthalAngle()).toBe(0);
    expect(controls.state.target.x).toBe(0);
  });
});

describe("MapControls", () => {
  it("pans on the ground with the left button, rotates with the right, dollies with the middle", () => {
    const element = new FakeElement();
    const cam = camera();
    const controls = new MapControls(cam, { ...level, element });
    expect(controls.mouseButtons).toEqual({ left: "pan", middle: "dolly", right: "rotate" });
    emit(element, "pointerdown", mouse(100, 100));
    emit(element, "pointermove", mouse(110, 120));
    emit(element, "pointerup", mouse(110, 120, 0, 0));
    expect(controls.state.target.x).toBeCloseTo(-0.2, 12);
    expect(controls.state.target.y).toBe(0);
    expect(controls.state.target.z).toBeCloseTo(0.4, 12);
    expect(controls.getAzimuthalAngle()).toBe(0);
    controls.applyInput(drag(2, 100, 0));
    expect(controls.getAzimuthalAngle()).toBeCloseTo(-0.5, 12);
    const before = controls.getDistance();
    controls.applyInput(drag(1, 0, -100));
    expect(controls.getDistance()).toBeCloseTo(before * 0.95, 12);
  });
});

describe("Controls base class", () => {
  class CountingControls extends Controls<{ value: number }, "change"> {
    connected: ControlsElementLike[] = [];
    disconnected: ControlsElementLike[] = [];
    protected onConnect(element: ControlsElementLike): void { this.connected.push(element); }
    protected onDisconnect(element: ControlsElementLike): void { this.disconnected.push(element); }
  }

  it("tracks the object, the element and the enabled flag", () => {
    const object = { value: 1 };
    const controls = new CountingControls(object);
    expect(controls.object).toBe(object);
    expect(controls.domElement).toBeNull();
    expect(controls.enabled).toBe(true);
    controls.enabled = false;
    expect(controls.enabled).toBe(false);
    expect(controls.update(1 / 60)).toBe(false);
  });

  it("connects to one element at a time and disconnects on dispose", () => {
    const first = new FakeElement();
    const second = new FakeElement();
    const controls = new CountingControls({ value: 1 });
    controls.connect(first);
    controls.connect(first); // same element: nothing to do
    controls.connect(second);
    expect(controls.connected).toEqual([first, second]);
    expect(controls.disconnected).toEqual([first]);
    expect(controls.domElement).toBe(second);
    controls.dispose();
    expect(controls.disconnected).toEqual([first, second]);
    expect(controls.domElement).toBeNull();
    controls.disconnect(); // already disconnected
    expect(controls.disconnected).toHaveLength(2);
  });

  it("dispatches typed events to its listeners", () => {
    const controls = new CountingControls({ value: 1 });
    const seen: unknown[] = [];
    const listener = (event: { type: string; target: unknown }) => seen.push(event.target);
    const off = controls.addEventListener("change", listener);
    expect(controls.hasEventListener("change", listener)).toBe(true);
    controls.dispatchEvent("change");
    expect(seen).toEqual([controls]);
    off();
    expect(controls.hasEventListener("change", listener)).toBe(false);
    controls.dispatchEvent("change");
    expect(seen).toHaveLength(1);
  });

  it("is the base of the orbit controls", () => {
    expect(new OrbitControls(camera())).toBeInstanceOf(Controls);
    expect(new MapControls()).toBeInstanceOf(Controls);
  });
});
