import { describe, expect, it } from "vitest";
import { InputSnapshot } from "@aura3d/input";
import { PointerLockControls } from "../../../packages/controls/src";

const camera = () => ({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
const mouse = (deltaX: number, deltaY: number) => new InputSnapshot({ pointer: { deltaX, deltaY } });

/** Snapshot-only controls (no element): lock() takes effect at once. */
function locked(options: ConstructorParameters<typeof PointerLockControls>[1] = {}) {
  const target = camera();
  const controls = new PointerLockControls(target, { lookSpeed: 0.01, ...options });
  controls.lock();
  return { target, controls };
}

describe("PointerLockControls direction and movement helpers", () => {
  it("getDirection is the unit view vector", () => {
    const { controls } = locked();
    expect(controls.getDirection()).toEqual({ x: 0, y: 0, z: -1 });
    controls.look(Math.PI / 2, 0); // a quarter turn of yaw
    const turned = controls.getDirection();
    expect(turned.x).toBeCloseTo(-1, 12);
    expect(turned.y).toBeCloseTo(0, 12);
    expect(turned.z).toBeCloseTo(0, 12);
    controls.look(0, 0.5); // pitch up by 0.5 rad
    const raised = controls.getDirection();
    expect(raised.y).toBeCloseTo(Math.sin(0.5), 12);
    expect(Math.hypot(raised.x, raised.y, raised.z)).toBeCloseTo(1, 12);
  });

  it("moveForward and moveRight travel on the ground plane relative to the view", () => {
    const { target, controls } = locked();
    controls.moveForward(2);
    controls.moveRight(3);
    expect(target.position).toEqual({ x: 3, y: 0, z: -2 });

    const turned = locked();
    turned.controls.look(Math.PI / 2, 0);
    turned.controls.look(0, 0.6); // looking up does not lift the walk
    turned.controls.moveForward(2);
    const direction = turned.controls.getDirection();
    const flat = Math.hypot(direction.x, direction.z);
    expect(turned.target.position.x).toBeCloseTo(2 * direction.x / flat, 10);
    expect(turned.target.position.z).toBeCloseTo(2 * direction.z / flat, 10);
    expect(turned.target.position.y).toBe(0);
    turned.controls.moveRight(1);
    // Right is perpendicular to the flat view direction.
    const moved = { x: turned.target.position.x - 2 * direction.x / flat, z: turned.target.position.z - 2 * direction.z / flat };
    expect(moved.x * direction.x + moved.z * direction.z).toBeCloseTo(0, 10);
    expect(Math.hypot(moved.x, moved.z)).toBeCloseTo(1, 10);
  });
});

describe("PointerLockControls pointer speed and polar limits", () => {
  it("pointerSpeed scales mouse movement and leaves look() in radians", () => {
    const { target, controls } = locked();
    expect(controls.pointerSpeed).toBe(1);
    controls.applyInput(mouse(10, 0), 1 / 60);
    expect(target.rotation.y).toBeCloseTo(-0.1, 12);
    controls.pointerSpeed = 2;
    controls.applyInput(mouse(10, 0), 1 / 60);
    expect(target.rotation.y).toBeCloseTo(-0.3, 12);
    controls.look(0.2, 0);
    expect(target.rotation.y).toBeCloseTo(-0.1, 12);
    controls.pointerSpeed = 0.5;
    controls.applyInput(mouse(0, 20), 1 / 60);
    expect(target.rotation.x).toBeCloseTo(-0.1, 12);
  });

  it("minPolarAngle and maxPolarAngle limit how far the view tilts", () => {
    const { target, controls } = locked();
    // By default the view may tilt almost straight up and straight down.
    expect(controls.minPolarAngle).toBeCloseTo(0.001, 12);
    expect(controls.maxPolarAngle).toBeCloseTo(Math.PI - 0.001, 12);
    controls.minPolarAngle = Math.PI / 3;       // at most 30 degrees above the horizon
    controls.maxPolarAngle = Math.PI * 2 / 3;   // at most 30 degrees below it
    controls.applyInput(mouse(0, -1000), 1 / 60);
    expect(target.rotation.x).toBeCloseTo(Math.PI / 6, 12);
    expect(controls.getDirection().y).toBeCloseTo(0.5, 12);
    controls.applyInput(mouse(0, 1000), 1 / 60);
    expect(target.rotation.x).toBeCloseTo(-Math.PI / 6, 12);
    expect(controls.minPolarAngle).toBeCloseTo(Math.PI / 3, 12);
    expect(controls.maxPolarAngle).toBeCloseTo(Math.PI * 2 / 3, 12);
  });

  it("the minPitch and maxPitch options are the same limits", () => {
    const { controls } = locked({ minPitch: -0.25, maxPitch: 0.5 });
    expect(controls.minPolarAngle).toBeCloseTo(Math.PI / 2 - 0.5, 12);
    expect(controls.maxPolarAngle).toBeCloseTo(Math.PI / 2 + 0.25, 12);
  });
});

describe("PointerLockControls events", () => {
  it("reports lock, change and unlock, and still calls onLockChange", () => {
    const seen: string[] = [];
    const changes: boolean[] = [];
    const controls = new PointerLockControls(camera(), { lookSpeed: 0.01, onLockChange: value => changes.push(value) });
    expect(controls.isLocked).toBe(false);
    const off = controls.addEventListener("change", event => seen.push(event.type));
    controls.addEventListener("lock", event => seen.push(event.type));
    controls.addEventListener("unlock", event => seen.push(event.type));

    controls.applyInput(mouse(10, 0), 1 / 60); // not locked: nothing moves
    expect(seen).toEqual([]);
    controls.lock();
    expect(controls.isLocked).toBe(true);
    expect(controls.locked).toBe(true);
    controls.applyInput(mouse(10, 0), 1 / 60);
    controls.applyInput(mouse(0, 0), 1 / 60); // no movement: no change event
    controls.look(0.1, 0);
    controls.moveForward(1); // moving is not a view change
    controls.unlock();
    expect(seen).toEqual(["lock", "change", "change", "unlock"]);
    expect(changes).toEqual([true, false]);
    expect(controls.isLocked).toBe(false);

    off();
    controls.lock();
    controls.look(0.1, 0);
    expect(seen).toEqual(["lock", "change", "change", "unlock", "lock"]);
    controls.dispose();
    expect(seen.at(-1)).toBe("unlock");
  });
});
