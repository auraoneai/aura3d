import { describe, expect, it, vi } from "vitest";
import { ArcballControls, OrbitControls, PointerLockControls } from "../../../packages/controls/src";

type Vec = { x: number; y: number; z: number };
const close = (a: Vec, b: Vec, digits = 9) => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
  expect(a.z).toBeCloseTo(b.z, digits);
};

describe("ArcballControls start/end events", () => {
  const camera = () => ({ position: { x: 0, y: 1, z: 6 }, lookAt() {} });
  const record = (controls: ArcballControls) => {
    const events: string[] = [];
    for (const type of ["start", "change", "end"] as const) controls.addEventListener(type, () => events.push(type));
    return events;
  };

  it("brackets a drag with one start and one end, however many fingers join", () => {
    const controls = new ArcballControls(camera());
    const events = record(controls);
    controls.pointerDown({ pointerId: 1, clientX: 10, clientY: 10, pointerType: "touch" });
    controls.pointerDown({ pointerId: 2, clientX: 50, clientY: 10, pointerType: "touch" });
    expect(events).toEqual(["start"]);
    controls.pointerMove({ pointerId: 1, clientX: 30, clientY: 40, pointerType: "touch" });
    controls.pointerUp({ pointerId: 1 });
    expect(events.at(-1)).not.toBe("end");
    controls.pointerUp({ pointerId: 2 });
    expect(events[0]).toBe("start");
    expect(events.at(-1)).toBe("end");
    expect(events.filter((type) => type === "start")).toHaveLength(1);
    expect(events.filter((type) => type === "end")).toHaveLength(1);
  });

  it("ends a gesture that is cancelled or cut off by disabling", () => {
    const controls = new ArcballControls(camera());
    const events = record(controls);
    controls.pointerDown({ pointerId: 1, clientX: 0, clientY: 0, button: 0 });
    controls.pointerCancel({ pointerId: 1 });
    expect(events).toEqual(["start", "end"]);
    controls.pointerDown({ pointerId: 2, clientX: 0, clientY: 0, button: 0 });
    controls.enabled = false;
    expect(events).toEqual(["start", "end", "start", "end"]);
    // Ignored buttons and disabled controls start nothing.
    controls.pointerDown({ pointerId: 3, clientX: 0, clientY: 0, button: 0 });
    controls.enabled = true;
    controls.pointerDown({ pointerId: 4, clientX: 0, clientY: 0, button: 3 });
    expect(events).toHaveLength(4);
  });

  it("wraps a wheel step in start and end around its change", () => {
    const element = Object.assign(new EventTarget(), {
      style: { touchAction: "" },
      ownerDocument: { defaultView: new EventTarget() },
      clientWidth: 400,
      clientHeight: 400,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400 })
    });
    const controls = new ArcballControls(camera());
    controls.connect(element as never);
    const events = record(controls);
    element.dispatchEvent(Object.assign(new Event("wheel", { cancelable: true }), { deltaY: 100, deltaMode: 0, clientX: 200, clientY: 200 }));
    expect(events).toEqual(["start", "change", "end"]);
    controls.dispose();
  });
});

describe("OrbitControls up after construction", () => {
  const camera = () => ({ position: { x: 0, y: 0, z: 10 }, fov: 60, aspect: 1, lookAt() {} });

  it("re-frames the orbit in place and orbits about the new axis", () => {
    const cam = camera();
    const controls = new OrbitControls(cam, { maxPolar: Math.PI - 0.001 });
    const changes = vi.fn();
    controls.addEventListener("change", changes);
    controls.up = { x: 0, y: 0, z: 2 };
    close(controls.up, { x: 0, y: 0, z: 1 }, 12);
    // The camera sits on the new up axis' far end only within the polar limits: it is pulled
    // just off the pole, never teleported elsewhere.
    expect(Math.hypot(cam.position.x, cam.position.y, cam.position.z)).toBeCloseTo(10, 9);
    controls.up = { x: 1, y: 0, z: 0 };
    const height = cam.position.x;
    controls.rotate(120, 0);
    // A horizontal drag about +X keeps the height along +X.
    expect(cam.position.x).toBeCloseTo(height, 9);
    expect(Math.hypot(cam.position.y, cam.position.z)).toBeGreaterThan(1);
    expect(changes).toHaveBeenCalled();
  });

  it("keeps the camera still when the new frame allows its position and reset still goes home", () => {
    const cam = { ...camera(), position: { x: 3, y: 4, z: 5 } };
    const controls = new OrbitControls(cam, { maxPolar: Math.PI - 0.001 });
    const home = { ...cam.position };
    controls.rotate(200, 50);
    const moved = { ...cam.position };
    controls.up = { x: 0, y: 0, z: 1 };
    close(cam.position, moved);
    controls.reset();
    close(cam.position, home);
  });

  it("ignores zero, non-finite and unchanged up vectors", () => {
    const cam = camera();
    const controls = new OrbitControls(cam);
    const start = { ...cam.position };
    const changes = vi.fn();
    controls.addEventListener("change", changes);
    controls.up = { x: 0, y: 0, z: 0 };
    controls.up = { x: Number.NaN, y: 1, z: 0 };
    controls.up = { x: 0, y: 5, z: 0 };
    close(controls.up, { x: 0, y: 1, z: 0 }, 12);
    close(cam.position, start, 12);
    expect(changes).not.toHaveBeenCalled();
  });
});

type Listener = (event: never) => void;
class EventHub {
  private readonly listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: Listener): void { this.listeners.get(type)?.delete(listener); }
  emit(type: string, event: object = {}): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event as never);
  }
  listenerCount(): number { return [...this.listeners.values()].reduce((count, set) => count + set.size, 0); }
}
class MockDocument extends EventHub {
  readonly defaultView = new EventHub();
  pointerLockElement: MockElement | null = null;
  visibilityState = "visible";
  readonly exitPointerLock = vi.fn(() => { this.pointerLockElement = null; this.emit("pointerlockchange"); });
  grant(element: MockElement): void { this.pointerLockElement = element; this.emit("pointerlockchange"); }
}
class MockElement extends EventHub {
  readonly requestPointerLock = vi.fn<() => void | Promise<void>>();
  readonly style = { touchAction: "", cursor: "" };
  constructor(readonly ownerDocument: MockDocument) { super(); }
  getRootNode(): MockDocument { return this.ownerDocument; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; }
  asElement(): HTMLElement { return this as unknown as HTMLElement; }
}

describe("PointerLockControls connect(element)", () => {
  const camera = () => ({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });

  it("locks the element it was connected to, not only the constructor element", () => {
    const doc = new MockDocument();
    const first = new MockElement(doc);
    const second = new MockElement(doc);
    const controls = new PointerLockControls(camera(), { element: first.asElement() });
    controls.connect(second.asElement());
    controls.lock();
    expect(first.requestPointerLock).not.toHaveBeenCalled();
    expect(second.requestPointerLock).toHaveBeenCalledOnce();
    doc.grant(second);
    expect(controls.isLocked).toBe(true);
    controls.dispose();
  });

  it("releases the old target's lock when rebinding and listens only to the new document", () => {
    const docA = new MockDocument();
    const docB = new MockDocument();
    const a = new MockElement(docA);
    const b = new MockElement(docB);
    const events: string[] = [];
    const controls = new PointerLockControls(camera(), { element: a.asElement() });
    controls.addEventListener("lock", () => events.push("lock"));
    controls.addEventListener("unlock", () => events.push("unlock"));
    controls.lock();
    docA.grant(a);
    expect(events).toEqual(["lock"]);
    controls.connect(b.asElement());
    expect(docA.exitPointerLock).toHaveBeenCalledOnce();
    expect(events).toEqual(["lock", "unlock"]);
    expect(docA.listenerCount()).toBe(0);
    expect(docA.defaultView.listenerCount()).toBe(0);
    controls.lock();
    docB.grant(b);
    expect(controls.isLocked).toBe(true);
    controls.dispose();
    expect(docB.listenerCount()).toBe(0);
  });

  it("exits a lock the browser grants late for a request abandoned by rebinding", () => {
    const docA = new MockDocument();
    const docB = new MockDocument();
    const a = new MockElement(docA);
    const b = new MockElement(docB);
    const controls = new PointerLockControls(camera(), { element: a.asElement() });
    controls.lock();
    controls.connect(b.asElement());
    docA.grant(a);
    expect(docA.exitPointerLock).toHaveBeenCalledOnce();
    expect(docA.pointerLockElement).toBeNull();
    expect(docA.listenerCount()).toBe(0);
    expect(controls.isLocked).toBe(false);
    // The new target is free to lock straight away.
    controls.lock();
    expect(b.requestPointerLock).toHaveBeenCalledOnce();
    controls.dispose();
  });

  it("stops listening on disconnect and can connect again", () => {
    const doc = new MockDocument();
    const element = new MockElement(doc);
    const controls = new PointerLockControls(camera());
    controls.connect(element.asElement());
    controls.disconnect();
    expect(doc.listenerCount()).toBe(0);
    controls.lock();
    expect(element.requestPointerLock).not.toHaveBeenCalled();
    controls.connect(element.asElement());
    controls.lock();
    expect(element.requestPointerLock).toHaveBeenCalledOnce();
    controls.dispose();
  });
});
