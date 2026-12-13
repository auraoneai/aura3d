import { describe, expect, it } from "vitest";
import { InputSnapshot } from "@aura3d/input";
import { Bounds3, SceneNode } from "@aura3d/scene";
import {
  ArcballControls, Controls, ControlVector3, DragControls, FirstPersonControls, FlyControls, MapControls, OrbitControls,
  PointerLockControls, TrackballControls, TransformControls, type ControlObject3DLike
} from "@aura3d/controls";

/** A headless element: listeners, pointer capture, a style and a rectangle. No DOM library. */
class FakeElement extends EventTarget {
  readonly style = { touchAction: "", cursor: "" };
  readonly captured = new Set<number>();
  readonly window = new EventTarget();
  readonly ownerDocument = { defaultView: this.window };
  readonly registrations = new Map<string, number>();
  readonly clientWidth = 400;
  readonly clientHeight = 400;
  readonly offsetWidth = 400;
  readonly offsetHeight = 400;
  readonly clientLeft = 0;
  readonly clientTop = 0;
  getBoundingClientRect() { return { left: 0, top: 0, width: 400, height: 400 }; }
  setPointerCapture(id: number): void { this.captured.add(id); }
  hasPointerCapture(id: number): boolean { return this.captured.has(id); }
  releasePointerCapture(id: number): void { this.captured.delete(id); }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void {
    this.registrations.set(args[0], (this.registrations.get(args[0]) ?? 0) + 1);
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void {
    this.registrations.set(args[0], (this.registrations.get(args[0]) ?? 0) - 1);
    super.removeEventListener(...args);
  }
  /** Listeners currently attached to this element. */
  get listenerCount(): number { return [...this.registrations.values()].reduce((sum, count) => sum + count, 0); }
  get element(): HTMLElement { return this as unknown as HTMLElement; }
}

function emit(target: EventTarget, type: string, init: Record<string, unknown> = {}): Event {
  const event = Object.assign(new Event(type, { cancelable: true }), init);
  target.dispatchEvent(event);
  return event;
}
const mouse = (clientX: number, clientY: number, button = 0, buttons = 1) => ({ clientX, clientY, button, buttons, pointerId: 1, pointerType: "mouse" });
const flyCamera = () => ({ position: new ControlVector3(0, 0, 0), rotation: new ControlVector3(0, 0, 0) });

describe("every control extends the shared Controls base", () => {
  it("is an instance of Controls with object, domElement, enabled, connect, disconnect and dispose", () => {
    const camera = flyCamera();
    const orbitCamera = { position: new ControlVector3(0, 0, 5) };
    const made: readonly (readonly [string, Controls<unknown, string>, unknown])[] = [
      ["OrbitControls", new OrbitControls(orbitCamera) as Controls<unknown, string>, orbitCamera],
      ["MapControls", new MapControls(orbitCamera) as Controls<unknown, string>, orbitCamera],
      ["TrackballControls", new TrackballControls(orbitCamera) as Controls<unknown, string>, orbitCamera],
      ["FlyControls", new FlyControls(camera) as Controls<unknown, string>, camera],
      ["FirstPersonControls", new FirstPersonControls(camera) as Controls<unknown, string>, camera],
      ["PointerLockControls", new PointerLockControls(camera) as Controls<unknown, string>, camera],
      ["ArcballControls", new ArcballControls(orbitCamera) as Controls<unknown, string>, orbitCamera],
      ["TransformControls", new TransformControls() as Controls<unknown, string>, null],
      ["DragControls", new DragControls() as Controls<unknown, string>, undefined]
    ];
    for (const [name, control, object] of made) {
      expect(control, name).toBeInstanceOf(Controls);
      expect(control.object, `${name} object`).toBe(object);
      expect(control.domElement, `${name} domElement`).toBeNull();
      expect(control.enabled, `${name} enabled`).toBe(true);
      control.enabled = false;
      expect(control.enabled, `${name} disabled`).toBe(false);
      control.enabled = true;
      for (const method of ["connect", "disconnect", "dispose", "update", "addEventListener", "removeEventListener", "hasEventListener", "dispatchEvent"] as const) {
        expect(typeof control[method], `${name}.${method}`).toBe("function");
      }
      control.dispose();
      expect(control.domElement, `${name} after dispose`).toBeNull();
    }
  });

  it("connect attaches listeners, disconnect removes all of them, and a second connect moves them", () => {
    const camera = flyCamera();
    const orbitCamera = () => ({ position: new ControlVector3(0, 0, 5) });
    const node = new SceneNode({ name: "box" });
    const factories: readonly (readonly [string, () => Controls<unknown, string>])[] = [
      ["FlyControls", () => new FlyControls(camera) as Controls<unknown, string>],
      ["FirstPersonControls", () => new FirstPersonControls(camera) as Controls<unknown, string>],
      ["PointerLockControls", () => new PointerLockControls(camera) as Controls<unknown, string>],
      ["ArcballControls", () => new ArcballControls(orbitCamera()) as Controls<unknown, string>],
      ["TransformControls", () => new TransformControls() as Controls<unknown, string>],
      ["DragControls", () => new DragControls<SceneNode>({ root: node, rayFromPointer: () => ({ origin: { x: 0, y: 0, z: 5 }, direction: { x: 0, y: 0, z: -1 } }) }) as Controls<unknown, string>]
    ];
    for (const [name, make] of factories) {
      const control = make();
      const first = new FakeElement();
      const second = new FakeElement();
      control.connect(first as never);
      expect(control.domElement, name).toBe(first);
      expect(first.listenerCount, `${name} attached`).toBeGreaterThan(0);
      control.connect(second as never);
      expect(first.listenerCount, `${name} moved off the first element`).toBe(0);
      expect(second.listenerCount, `${name} on the second element`).toBeGreaterThan(0);
      control.disconnect();
      expect(control.domElement, `${name} disconnected`).toBeNull();
      expect(second.listenerCount, `${name} removed`).toBe(0);
      // It can be connected again, and dispose removes everything.
      control.connect(first as never);
      expect(first.listenerCount).toBeGreaterThan(0);
      control.dispose();
      expect(first.listenerCount, `${name} disposed`).toBe(0);
      expect(control.domElement).toBeNull();
    }
  });

  it("reconnects between hosts 100 times and never writes while disabled (641)", () => {
    const camera = flyCamera();
    const control = new FlyControls(camera);
    const hosts = [new FakeElement(), new FakeElement()];
    control.enabled = false;
    for (let i = 0; i < 100; i++) {
      const host = hosts[i % 2]!;
      const previous = hosts[1 - i % 2]!;
      control.connect(host.element);
      expect(previous.listenerCount).toBe(0);
      emit(host.window, "keydown", { code: "KeyW" });
      expect(control.update(1)).toBe(false);
      expect([camera.position.x, camera.position.y, camera.position.z]).toEqual([0, 0, 0]);
    }
    control.dispose();
    for (const host of hosts) expect(host.listenerCount).toBe(0);
  });
});

describe("FlyControls bound to an element", () => {
  it("moves with held keys at movementSpeed units per second", () => {
    const camera = flyCamera();
    const element = new FakeElement();
    const fly = new FlyControls(camera, { element: element as never, movementSpeed: 4 });
    expect(fly.domElement).toBe(element);
    const changes: string[] = [];
    fly.addEventListener("change", event => changes.push(event.type));

    // Nothing held: update does nothing and reports no change.
    expect(fly.update(0.5)).toBe(false);
    expect(changes).toEqual([]);

    // W held for half a second at 4 units per second: 2 units. The control's forward at yaw 0 is
    // +Z, the same direction applyInput moves for KeyW.
    emit(element.window, "keydown", { code: "KeyW" });
    expect(fly.update(0.5)).toBe(true);
    expect(camera.position.z).toBeCloseTo(2, 9);
    expect(camera.position.x).toBeCloseTo(0, 9);
    expect(changes).toEqual(["change"]);
    // Still held on the next frame: another 0.4 units for 0.1 s.
    fly.update(0.1);
    expect(camera.position.z).toBeCloseTo(2.4, 9);
    // Released: no more motion.
    emit(element.window, "keyup", { code: "KeyW" });
    expect(fly.update(0.5)).toBe(false);
    expect(camera.position.z).toBeCloseTo(2.4, 9);
    // The bound path and the snapshot path agree.
    const reference = flyCamera();
    const viaSnapshot = new FlyControls(reference, { movementSpeed: 4 });
    viaSnapshot.applyInput(new InputSnapshot({ keys: new Set(["KeyW"]) }), 0.6);
    expect(reference.position.z).toBeCloseTo(camera.position.z, 9);

    // D strafes right (+X), E lifts (+Y), Shift multiplies by the fast factor (default 4).
    emit(element.window, "keydown", { code: "KeyD" });
    emit(element.window, "keydown", { code: "KeyE" });
    fly.update(0.25);
    expect(camera.position.x).toBeCloseTo(1, 9);
    expect(camera.position.y).toBeCloseTo(1, 9);
    emit(element.window, "keyup", { code: "KeyD" });
    emit(element.window, "keyup", { code: "KeyE" });
    fly.dispose();
  });

  it("looks while a look button is dragged and ignores a hover", () => {
    const camera = flyCamera();
    const element = new FakeElement();
    const fly = new FlyControls(camera, { element: element as never, lookSpeed: 0.01 });
    // Hover without a button: dragToLook is on by default, so nothing turns.
    emit(element, "pointermove", mouse(100, 100, 0, 0));
    emit(element, "pointermove", mouse(150, 100, 0, 0));
    expect(fly.update(1 / 60)).toBe(false);
    expect(camera.rotation.y).toBe(0);
    // Right button (2) held and dragged 50 px right and 20 px down at 0.01 radians per pixel:
    // yaw -0.5 (turning right), pitch -0.2 (looking down).
    emit(element, "pointerdown", mouse(150, 100, 2, 2));
    expect(element.captured.has(1)).toBe(true);
    emit(element, "pointermove", mouse(200, 120, 2, 2));
    expect(fly.update(1 / 60)).toBe(true);
    expect(camera.rotation.y).toBeCloseTo(-0.5, 9);
    expect(camera.rotation.x).toBeCloseTo(-0.2, 9);
    // The movement is spent: the next frame does not turn again.
    expect(fly.update(1 / 60)).toBe(false);
    emit(element, "pointerup", mouse(200, 120, 2, 0));
    expect(element.captured.has(1)).toBe(false);
    // The right button's menu is suppressed while the control is enabled.
    expect(emit(element, "contextmenu").defaultPrevented).toBe(true);
    fly.enabled = false;
    expect(emit(element, "contextmenu").defaultPrevented).toBe(false);
    fly.dispose();
  });

  it("drops held keys when disabled, on blur and on disconnect", () => {
    const camera = flyCamera();
    const element = new FakeElement();
    const fly = new FlyControls(camera, { element: element as never, movementSpeed: 1 });
    emit(element.window, "keydown", { code: "KeyW" });
    emit(element.window, "blur");
    expect(fly.update(1)).toBe(false);
    emit(element.window, "keydown", { code: "KeyW" });
    fly.enabled = false;
    fly.enabled = true;
    expect(fly.update(1)).toBe(false);
    emit(element.window, "keydown", { code: "KeyW" });
    fly.disconnect();
    fly.connect(element as never);
    expect(fly.update(1)).toBe(false);
    expect(camera.position.z).toBe(0);
    // Without an element update() does nothing; applyInput still drives the control.
    fly.disconnect();
    emit(element.window, "keydown", { code: "KeyW" });
    expect(fly.update(1)).toBe(false);
    fly.moveForward(1);
    expect(camera.position.z).toBeCloseTo(-1, 9);
  });
});

describe("FirstPersonControls bound to an element", () => {
  it("walks with W A S D and looks with a left-button drag", () => {
    const camera = flyCamera();
    const element = new FakeElement();
    const walk = new FirstPersonControls(camera, { element: element as never, moveSpeed: 2, lookSpeed: 0.01 });
    expect(walk.domElement).toBe(element);
    emit(element.window, "keydown", { code: "KeyW" });
    walk.update(0.5);
    // 2 units per second for half a second along the control's forward, +Z at yaw 0.
    expect(camera.position.z).toBeCloseTo(1, 9);
    emit(element.window, "keyup", { code: "KeyW" });
    emit(element, "pointerdown", mouse(100, 100, 0, 1));
    emit(element, "pointermove", mouse(130, 100, 0, 1));
    expect(walk.update(1 / 60)).toBe(true);
    // 30 px at 0.01 radians per pixel: yaw -0.3.
    expect(camera.rotation.y).toBeCloseTo(-0.3, 9);
    emit(element, "pointerup", mouse(130, 100, 0, 0));
    walk.dispose();
    expect(element.listenerCount).toBe(0);
  });
});

describe("PointerLockControls on the base", () => {
  it("keeps its lock, unlock and change events and reports them as { type, target }", () => {
    const controls = new PointerLockControls(flyCamera());
    const seen: string[] = [];
    let target: unknown;
    const off = controls.addEventListener("change", event => { seen.push(event.type); target = event.target; });
    controls.addEventListener("lock", event => seen.push(event.type));
    controls.addEventListener("unlock", event => seen.push(event.type));
    controls.lock();
    controls.look(0.2, 0);
    expect(seen).toEqual(["lock", "change"]);
    expect(target).toBe(controls);
    expect(controls.hasEventListener("lock", () => {})).toBe(false);
    off();
    controls.look(0.2, 0);
    controls.unlock();
    expect(seen).toEqual(["lock", "change", "unlock"]);
    controls.dispose();
  });
});

describe("ArcballControls on the base", () => {
  it("dispatches start, change and end and honours enabled", () => {
    const camera = { position: new ControlVector3(0, 0, 5) };
    const element = new FakeElement();
    const controls = new ArcballControls(camera, { element: element.element });
    expect(controls.domElement).toBe(element);
    const seen: string[] = [];
    controls.addEventListener("change", event => seen.push(event.type));
    controls.rotate(40, 0);
    expect(seen).toEqual(["change"]);
    const turned = { ...camera.position };
    expect(Math.abs(turned.x)).toBeGreaterThan(0.1);
    // A call that changes nothing reports nothing.
    controls.rotate(0, 0);
    expect(seen).toEqual(["change"]);
    controls.enabled = false;
    expect(controls.state.enabled).toBe(false);
    controls.rotate(40, 0);
    expect(camera.position.x).toBe(turned.x);
    expect(seen).toEqual(["change"]);
    controls.enabled = true;
    // A pointer drag on the element turns the camera and reports it.
    emit(element, "pointerdown", mouse(100, 100));
    emit(element, "pointermove", mouse(140, 100));
    emit(element, "pointerup", mouse(140, 100, 0, 0));
    expect(camera.position.x).not.toBe(turned.x);
    expect(seen.length).toBeGreaterThan(1);
    controls.dispose();
    expect(element.listenerCount).toBe(0);
  });
});

describe("TransformControls on the base", () => {
  const box = (): ControlObject3DLike => ({
    position: new ControlVector3(0, 0, 0), rotation: new ControlVector3(0, 0, 0), scale: new ControlVector3(1, 1, 1)
  });
  // The pointer's x and y are world x and y; rays go straight down -Z from z = 5.
  const rayFromPointer = (event: { clientX: number; clientY: number }) => ({ origin: { x: event.clientX, y: event.clientY, z: 5 }, direction: { x: 0, y: 0, z: -1 } });

  it("attach sets object, and a drag dispatches mouseDown, dragging-changed, objectChange, change and mouseUp", () => {
    const object = box();
    const gizmo = new TransformControls({ pickTolerance: 0.2 });
    expect(gizmo.object).toBeNull();
    gizmo.attach(object);
    expect(gizmo.object).toBe(object);
    const seen: string[] = [];
    for (const type of ["mouseDown", "dragging-changed", "objectChange", "change", "mouseUp"] as const) {
      gizmo.addEventListener(type, event => seen.push(`${event.type}:${gizmo.dragging}`));
    }
    const ray = (x: number, y: number) => rayFromPointer({ clientX: x, clientY: y });
    expect(gizmo.pointerDown(ray(0.6, 0))).toBe(true);
    expect(gizmo.dragging).toBe(true);
    // 0.4 further along the X arm, and 0.75 up: only X counts.
    gizmo.pointerMove(ray(1.0, 0.75));
    expect(object.position.x).toBeCloseTo(0.4, 6);
    expect(object.position.y).toBe(0);
    gizmo.pointerUp();
    expect(gizmo.dragging).toBe(false);
    expect(seen).toEqual([
      "mouseDown:true", "dragging-changed:true", "change:true",
      "objectChange:true", "change:true",
      "mouseUp:false", "dragging-changed:false", "change:false"
    ]);
    gizmo.detach();
    expect(gizmo.object).toBeNull();
  });

  it("keeps the object under the pointer over a drag of many moves", () => {
    // A press at 0.6 on the X arm, then moves to 1.0, 1.6, 2.6 and 4.6: the object's X is the
    // pointer's travel from the press, 0.4, 1.0, 2.0 and 4.0, however many moves it took.
    const object = box();
    const gizmo = new TransformControls({ pickTolerance: 0.2 });
    gizmo.attach(object);
    const ray = (x: number, y = 0) => rayFromPointer({ clientX: x, clientY: y });
    expect(gizmo.pointerDown(ray(0.6))).toBe(true);
    const totals: number[] = [];
    for (const x of [1.0, 1.6, 2.6, 4.6]) {
      totals.push(gizmo.pointerMove(ray(x, 0.3))!.totalDelta);
      expect(object.position.x, `pointer at ${x}`).toBeCloseTo(x - 0.6, 6);
    }
    expect(totals.map(value => +value.toFixed(6))).toEqual([0.4, 1, 2, 4]);
    expect(gizmo.pointerUp()!.totalDelta).toBeCloseTo(4, 6);
    expect(object.position.y).toBe(0);
    // The gizmo followed the object, and a second drag starts from where the first ended.
    expect(gizmo.state().origin[0]).toBeCloseTo(4, 6);
    expect(gizmo.pointerDown(ray(4.6))).toBe(true);
    gizmo.pointerMove(ray(4.1));
    gizmo.pointerMove(ray(3.6));
    expect(object.position.x).toBeCloseTo(3, 6);
    gizmo.pointerUp();

    // The same holds along Y, and with snapping the total is a multiple of the step.
    const snapped = box();
    const stepper = new TransformControls({ pickTolerance: 0.2, snap: { enabled: true, position: 0.5 } });
    stepper.attach(snapped);
    expect(stepper.pointerDown(rayFromPointer({ clientX: 0, clientY: 0.6 }))).toBe(true);
    for (const y of [0.8, 1.3, 1.9, 2.75]) stepper.pointerMove(rayFromPointer({ clientX: 0.2, clientY: y }));
    // 2.75 - 0.6 = 2.15, snapped to 2.
    expect(snapped.position.y).toBeCloseTo(2, 6);
    expect(snapped.position.x).toBe(0);
  });

  it("handles the pointer itself when connected with rayFromPointer", () => {
    const object = box();
    const element = new FakeElement();
    const gizmo = new TransformControls({ pickTolerance: 0.2, rayFromPointer });
    gizmo.attach(object);
    gizmo.connect(element as never);
    emit(element, "pointermove", mouse(0.6, 0, 0, 0));
    expect(gizmo.state().hoveredHandle).toBe("x");
    emit(element, "pointerdown", mouse(0.6, 0));
    expect(gizmo.dragging).toBe(true);
    expect(element.captured.has(1)).toBe(true);
    emit(element, "pointermove", mouse(1.1, 0.3));
    expect(object.position.x).toBeCloseTo(0.5, 6);
    emit(element, "pointerup", mouse(1.1, 0.3, 0, 0));
    expect(gizmo.dragging).toBe(false);
    expect(element.captured.has(1)).toBe(false);
    // A press that misses every handle starts nothing, so a viewport can select the scene.
    emit(element, "pointerdown", mouse(9, 9));
    expect(gizmo.dragging).toBe(false);
    // Disabled: presses are ignored.
    gizmo.enabled = false;
    emit(element, "pointerdown", mouse(1.1 + 0.6, 0));
    expect(gizmo.dragging).toBe(false);
    gizmo.dispose();
    expect(element.listenerCount).toBe(0);
  });

  it("a cancelled pointer ends the drag and reports it", () => {
    const element = new FakeElement();
    const gizmo = new TransformControls({ pickTolerance: 0.2, rayFromPointer });
    gizmo.attach(box());
    gizmo.connect(element as never);
    const seen: boolean[] = [];
    gizmo.addEventListener("dragging-changed", () => seen.push(gizmo.dragging));
    emit(element, "pointerdown", mouse(0.6, 0));
    emit(element, "pointercancel", mouse(0.6, 0));
    expect(seen).toEqual([true, false]);
    emit(element, "pointerdown", mouse(0.6, 0));
    gizmo.disconnect();
    expect(seen).toEqual([true, false, true, false]);
  });
});

describe("DragControls on the base", () => {
  const bounded = (name: string): SceneNode => {
    const node = new SceneNode({ name });
    node.setLocalBounds(new Bounds3([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]));
    return node;
  };
  const rayFromPointer = (event: PointerEvent) => ({ origin: { x: event.clientX, y: event.clientY, z: 10 }, direction: { x: 0, y: 0, z: -1 } });

  it("connect() after construction drags like the element option, and events reach addEventListener", () => {
    const root = new SceneNode({ name: "root" });
    const node = bounded("crate");
    root.addChild(node);
    const element = new FakeElement();
    const drag = new DragControls<SceneNode>({ root, rayFromPointer });
    expect(drag.object).toBe(root);
    expect(drag.domElement).toBeNull();
    const seen: string[] = [];
    for (const type of ["dragstart", "drag", "dragend"] as const) drag.addEventListener(type, event => seen.push(event.type));
    drag.connect(element.element);
    expect(drag.domElement).toBe(element);
    emit(element, "pointerdown", { ...mouse(0, 0), pointerType: "touch" });
    emit(element, "pointermove", { ...mouse(2, 1), pointerType: "touch" });
    expect(drag.dragging).toBe(node);
    // The ray moved 2 along X and 1 along Y in a plane facing the ray: the node follows.
    expect(node.transform.position[0]).toBeCloseTo(2, 6);
    expect(node.transform.position[1]).toBeCloseTo(1, 6);
    emit(element, "pointerup", { ...mouse(2, 1, 0, 0), pointerType: "touch" });
    expect(drag.dragging).toBeNull();
    expect(seen[0]).toBe("dragstart");
    expect(seen).toContain("drag");
    expect(seen.at(-1)).toBe("dragend");

    // disconnect() in the middle of a drag cancels it and releases the capture.
    emit(element, "pointerdown", { ...mouse(2, 1), pointerType: "touch" });
    emit(element, "pointermove", { ...mouse(3, 1), pointerType: "touch" });
    expect(drag.dragging).toBe(node);
    drag.disconnect();
    expect(drag.dragging).toBeNull();
    expect(element.captured.size).toBe(0);
    expect(element.listenerCount).toBe(0);
    drag.dispose();
  });

  it("refuses to connect without a way to cast rays or find objects", () => {
    const element = new FakeElement();
    expect(() => new DragControls().connect(element.element)).toThrow(/requires a camera or rayFromPointer/);
    expect(() => new DragControls({ element: element.element })).toThrow(/requires a camera or rayFromPointer/);
    expect(element.listenerCount).toBe(0);
  });
});
