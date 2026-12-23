import { describe, expect, it } from "vitest";
import { PhysicsWorld, Shape } from "../../../packages/physics/src/index.js";

const DT = 1 / 60;
const ccd = { mode: "adaptive-substeps" as const, maxSubSteps: 512, motionThreshold: 0.22, onSubstepLimit: "clamp" as const };

function stack() {
  const world = new PhysicsWorld({ gravity: [0, -9.81, 0], enableSleeping: true, continuousCollision: ccd });
  const ground = world.createRigidBody({ type: "static", position: [0, -0.5, 0] });
  world.createCollider(ground.id, { shape: Shape.box(5, 0.5, 5) });
  const boxes = [0.2, 0.6].map((y) => {
    const body = world.createRigidBody({ type: "dynamic", mass: 1, position: [0, y, 0] });
    world.createCollider(body.id, { shape: Shape.box(0.2, 0.2, 0.2) });
    return body;
  });
  for (let i = 0; i < 30; i += 1) world.step(DT);
  return { world, lower: boxes[0]!, upper: boxes[1]! };
}

describe("a body put to sleep at a new position stays there", () => {
  it("does not wake when the contacts it left behind end, so it neither falls nor drives the substep count", () => {
    const { world, upper } = stack();
    upper.setPosition([3, -60, 24]);
    upper.sleep();
    for (let i = 0; i < 240; i += 1) world.step(DT);
    expect(upper.sleeping).toBe(true);
    expect(upper.position).toEqual([3, -60, 24]);
    expect(world.snapshot().backend.continuousCollision.lastSubSteps).toBeLessThan(4);
  });

  it("still wakes when something hits it, and on request", () => {
    const { world, lower, upper } = stack();
    upper.setPosition([3, 0.2, 0]);
    upper.sleep();
    world.step(DT);
    expect(upper.sleeping).toBe(true);
    const ball = world.createRigidBody({ type: "dynamic", mass: 2, position: [2, 0.3, 0], velocity: [8, 0, 0] });
    world.createCollider(ball.id, { shape: Shape.sphere(0.2) });
    for (let i = 0; i < 20; i += 1) world.step(DT);
    expect(upper.position[0]).toBeGreaterThan(3.05);

    lower.setPosition([-3, 4, 0]);
    lower.sleep();
    world.step(DT);
    expect(lower.position[1]).toBe(4);
    lower.wake();
    for (let i = 0; i < 20; i += 1) world.step(DT);
    expect(lower.position[1]).toBeLessThan(3.9);
  });

  it("wakes a neighbour that rested on the teleported body", () => {
    const { world, lower, upper } = stack();
    lower.setPosition([3, -60, 24]);
    lower.sleep();
    for (let i = 0; i < 60; i += 1) world.step(DT);
    expect(upper.position[1]).toBeLessThan(0.25);
    expect(lower.position[1]).toBe(-60);
  });
});
