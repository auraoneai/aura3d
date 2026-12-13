import { describe, expect, it } from "vitest";
import { InputSnapshot } from "@aura3d/input";
import { FirstPersonControls, FlyControls, PointerLockControls } from "../../../packages/controls/src";

const camera = (y = 0) => ({ position: { x: 0, y, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
const keys = (...codes: string[]) => new InputSnapshot({ keys: new Set(codes) });
const look = (button: number | undefined, deltaX: number, deltaY: number) => new InputSnapshot({ pointer: {
  deltaX, deltaY, buttons: button === undefined ? new Map() : new Map([[button, { down: true, pressed: true, released: false }]])
} });

describe("FirstPersonControls options", () => {
  it("aims and re-centers active look after resize, with frame-rate independent travel (643)", () => {
    function replay(hz: number) {
      const target = camera();
      const walk = new FirstPersonControls(target, { activeLook: true, lookSpeed: 0.01, moveSpeed: 2 });
      const pointer = (x: number, y: number, movement = false) => new InputSnapshot({
        keys: new Set(movement ? ["KeyW"] : []),
        pointer: { primaryId: 1, clientX: x, clientY: y }
      });
      walk.lookAt(1, 0, -1);
      expect(target.rotation.y).toBeCloseTo(-Math.PI / 4, 12);
      walk.handleResize(100, 80);
      walk.applyInput(pointer(50, 40), 1 / hz);
      expect(target.rotation.y).toBeCloseTo(-Math.PI / 4, 12);
      walk.handleResize(200, 100);
      walk.applyInput(keys(), 1 / hz);
      for (let step = 0; step < hz; step++) walk.applyInput(pointer(120, 50), 1 / hz);
      expect(target.rotation.y).toBeCloseTo(-Math.PI / 4 - 0.2, 8);
      for (let step = 0; step < hz; step++) walk.applyInput(pointer(100, 50, true), 1 / hz);
      expect(Math.hypot(target.position.x, target.position.z)).toBeCloseTo(2, 8);
      return target;
    }
    const a = replay(30), b = replay(120);
    expect(Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z)).toBeLessThan(0.001);
    expect(Math.abs(a.rotation.y - b.rotation.y)).toBeLessThan(Math.PI / 1800);
  });

  it("keeps its defaults: no auto forward, vertical look on, no height bonus", () => {
    const target = camera(5);
    const walk = new FirstPersonControls(target, { moveSpeed: 2, lookSpeed: 0.01 });
    expect([walk.autoForward, walk.lookVertical, walk.constrainVertical, walk.heightSpeed]).toEqual([false, true, false, false]);
    walk.applyInput(keys(), 1);
    expect(target.position).toEqual({ x: 0, y: 5, z: 0 });
    walk.applyInput(keys("KeyW"), 1);
    expect(target.position.z).toBeCloseTo(2, 12);
    walk.applyInput(look(0, 0, 10), 0);
    expect(target.rotation.x).toBeCloseTo(-0.1, 12);
  });

  it("uses the resized element's viewport and stops turning after pointerleave (643)", () => {
    let width = 100;
    const element = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ left: 20, top: 30, width, height: 100 })
    });
    const target = camera();
    const walk = new FirstPersonControls(target, { element, activeLook: true, lookSpeed: 0.01 });
    const dispatch = (type: string) => element.dispatchEvent(Object.assign(new Event(type), {
      pointerId: 1, pointerType: "mouse", clientX: 120, clientY: 80, buttons: 0
    }));
    width = 160;
    walk.handleResize();
    dispatch("pointermove");
    walk.update(1);
    expect(target.rotation.y).toBeCloseTo(-0.2, 8);
    dispatch("pointerleave");
    walk.update(1);
    expect(target.rotation.y).toBeCloseTo(-0.2, 8);
    walk.dispose();
  });

  it("autoForward walks without a key and stops while the back key is held", () => {
    const target = camera();
    const walk = new FirstPersonControls(target, { moveSpeed: 2, autoForward: true });
    walk.applyInput(keys(), 0.5);
    expect(target.position.z).toBeCloseTo(1, 12);
    walk.applyInput(keys("KeyW"), 0.5); // the key adds nothing on top
    expect(target.position.z).toBeCloseTo(2, 12);
    walk.applyInput(keys("KeyS"), 0.5); // backing up wins
    expect(target.position.z).toBeCloseTo(1, 12);
    walk.autoForward = false;
    walk.applyInput(keys(), 0.5);
    expect(target.position.z).toBeCloseTo(1, 12);
  });

  it("lookVertical false keeps the view level", () => {
    const target = camera();
    const walk = new FirstPersonControls(target, { lookSpeed: 0.01, lookVertical: false });
    walk.applyInput(look(0, 20, 30), 0);
    expect(target.rotation.y).toBeCloseTo(-0.2, 12);
    expect(target.rotation.x).toBe(0);
    walk.lookVertical = true;
    walk.applyInput(look(0, 0, 30), 0);
    expect(target.rotation.x).toBeCloseTo(-0.3, 12);
  });

  it("constrainVertical keeps the tilt between verticalMin and verticalMax", () => {
    const target = camera();
    const walk = new FirstPersonControls(target, { lookSpeed: 0.01, constrainVertical: true, verticalMin: Math.PI / 3, verticalMax: Math.PI * 2 / 3 });
    walk.applyInput(look(0, 0, -1000), 0); // look up as far as allowed: 30 degrees above the horizon
    expect(target.rotation.x).toBeCloseTo(Math.PI / 6, 12);
    walk.applyInput(look(0, 0, 1000), 0);
    expect(target.rotation.x).toBeCloseTo(-Math.PI / 6, 12);
    walk.constrainVertical = false;
    walk.applyInput(look(0, 0, 1000), 0);
    expect(target.rotation.x).toBeCloseTo(-Math.PI / 2 + 0.001, 12);
  });

  it("heightSpeed adds speed with the camera's height, between heightMin and heightMax", () => {
    const speedAt = (height: number): number => {
      const target = camera(height);
      const walk = new FirstPersonControls(target, { moveSpeed: 2, heightSpeed: true, heightCoef: 0.5, heightMin: 10, heightMax: 30 });
      walk.applyInput(keys("KeyW"), 1);
      return target.position.z;
    };
    expect(speedAt(0)).toBeCloseTo(2, 12);    // below heightMin: no bonus
    expect(speedAt(10)).toBeCloseTo(2, 12);
    expect(speedAt(20)).toBeCloseTo(7, 12);   // 2 + (20 - 10) * 0.5
    expect(speedAt(30)).toBeCloseTo(12, 12);
    expect(speedAt(500)).toBeCloseTo(12, 12); // capped at heightMax
  });

  it("the options are also plain properties", () => {
    const walk = new FirstPersonControls(camera());
    walk.heightSpeed = true;
    walk.heightCoef = 3;
    walk.heightMin = 1;
    walk.heightMax = 9;
    walk.verticalMin = 0.2;
    walk.verticalMax = 2.2;
    expect([walk.heightSpeed, walk.heightCoef, walk.heightMin, walk.heightMax, walk.verticalMin, walk.verticalMax]).toEqual([true, 3, 1, 9, 0.2, 2.2]);
  });

  it("pointer-lock controls are unaffected by the walk options", () => {
    const target = camera(50);
    const locked = new PointerLockControls(target, { moveSpeed: 2 });
    locked.lock();
    locked.heightSpeed = true; // not a pointer-lock feature: stays off
    expect(locked.heightSpeed).toBe(false);
    locked.applyInput(keys("KeyW"), 1);
    expect(target.position.z).toBeCloseTo(2, 12);
  });
});

describe("FlyControls options", () => {
  it("advances along pitched local forward and banks local lift in flight mode (644)", () => {
    const target = camera();
    const fly = new FlyControls(target, { flightMode: true, movementSpeed: 2, lookSpeed: Math.PI / 4, rollSpeed: Math.PI / 2 });
    fly.applyInput(look(undefined, 0, -1), 0);
    expect(target.rotation.x).toBe(0);
    fly.applyInput(look(2, 0, -1), 0);
    fly.applyInput(keys("KeyR"), 1);
    expect(target.rotation.x).toBeCloseTo(Math.PI / 4, 5);
    expect(target.rotation.z).toBeCloseTo(Math.PI / 2, 5);
    fly.applyInput(keys("KeyW"), 0.5);
    expect(target.position.x).toBeCloseTo(0, 5);
    expect(target.position.y).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(target.position.z).toBeCloseTo(Math.SQRT1_2, 5);
    fly.applyInput(keys("KeyE"), 0.5);
    expect(target.position.x).toBeCloseTo(-1, 5);
    expect(target.position.y).toBeCloseTo(-Math.SQRT1_2, 5);
    expect(target.position.z).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it("keeps its defaults: look needs a held button, no roll, no auto forward", () => {
    const target = camera();
    const fly = new FlyControls(target, { movementSpeed: 3, lookSpeed: 0.01 });
    expect([fly.dragToLook, fly.rollSpeed, fly.autoForward]).toEqual([true, 0, false]);
    fly.applyInput(look(undefined, 20, 0), 0);
    expect(target.rotation.y).toBe(0);
    fly.applyInput(look(2, 20, 0), 0);
    expect(target.rotation.y).toBeCloseTo(-0.2, 12);
    fly.applyInput(keys("KeyR"), 1);
    expect(target.rotation.z).toBe(0);
    fly.applyInput(keys(), 1);
    expect(target.position).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("dragToLook false turns the view on every pointer movement", () => {
    const target = camera();
    const fly = new FlyControls(target, { lookSpeed: 0.01, dragToLook: false });
    fly.applyInput(look(undefined, 20, 10), 0);
    expect(target.rotation.y).toBeCloseTo(-0.2, 12);
    expect(target.rotation.x).toBeCloseTo(-0.1, 12);
    fly.dragToLook = true;
    fly.applyInput(look(undefined, 20, 10), 0);
    expect(target.rotation.y).toBeCloseTo(-0.2, 12);
  });

  it("rollSpeed rolls with R and F at that many radians per second", () => {
    const target = camera();
    const fly = new FlyControls(target, { rollSpeed: 0.5 });
    fly.applyInput(keys("KeyR"), 2);
    expect(target.rotation.z).toBeCloseTo(1, 12);
    fly.applyInput(keys("KeyF"), 1);
    expect(target.rotation.z).toBeCloseTo(0.5, 12);
    fly.applyInput(keys("KeyR", "KeyF"), 1); // both: they cancel
    expect(target.rotation.z).toBeCloseTo(0.5, 12);
    expect(fly.state.rotation.z).toBeCloseTo(0.5, 12);
    fly.rollSpeed = 2;
    fly.applyInput(keys("KeyR"), 0.25);
    expect(target.rotation.z).toBeCloseTo(1, 12);
  });

  it("autoForward flies ahead without a key", () => {
    const target = camera();
    const fly = new FlyControls(target, { movementSpeed: 4, autoForward: true });
    fly.applyInput(keys(), 0.5);
    expect(target.position.z).toBeCloseTo(2, 12);
    fly.applyInput(keys("KeyS"), 0.5);
    expect(target.position.z).toBeCloseTo(0, 12);
    fly.applyInput(keys("KeyE"), 0.5); // lifting while flying ahead
    expect(target.position.y).toBeCloseTo(2, 12);
    expect(target.position.z).toBeCloseTo(2, 12);
  });
});
