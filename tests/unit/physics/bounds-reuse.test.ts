import assert from "node:assert/strict";
import { test } from "vitest";
import { Collider } from "../../../packages/physics/src/Collider.js";
import { PhysicsWorld, Shape, timeOfImpact } from "../../../packages/physics/src/index.js";
import { rotateVec3ByQuat, type Vec3 } from "../../../packages/physics/src/Shape.js";

/** The original AABB: rotate and offset each local vertex with tuple helpers, then fold min / max. */
function referenceBounds(vertices: readonly Vec3[], position: Vec3, quaternion: readonly [number, number, number, number]) {
  // Shape.bounds re-normalises the rotation first (scale by the largest component, then divide by the length).
  const scale = Math.max(...quaternion.map(Math.abs));
  const scaled = quaternion.map((value) => value / scale);
  const length = Math.hypot(...scaled);
  const rotation = [scaled[0]! / length, scaled[1]! / length, scaled[2]! / length, scaled[3]! / length] as const;
  const world = vertices.map((vertex) => {
    const rotated = rotateVec3ByQuat(vertex, rotation);
    return [position[0] + rotated[0], position[1] + rotated[1], position[2] + rotated[2]] as const;
  });
  const min = [...world[0]!] as number[];
  const max = [...world[0]!] as number[];
  for (const vertex of world.slice(1)) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis]!, vertex[axis]!);
      max[axis] = Math.max(max[axis]!, vertex[axis]!);
    }
  }
  return { min, max };
}

const normalize = (q: readonly number[]): [number, number, number, number] => {
  const length = Math.hypot(...q);
  return [q[0]! / length, q[1]! / length, q[2]! / length, q[3]! / length];
};

test("box and mesh bounds stay bit-identical to the per-vertex tuple fold", () => {
  const rotation = normalize([0.21, -0.43, 0.17, 0.86]);
  const position: Vec3 = [3.25, -1.5, 7.125];
  const [x, y, z] = [0.7, 1.3, 0.45];
  const corners: Vec3[] = [[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z], [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]];
  assert.deepEqual(Shape.bounds(Shape.box(x, y, z), position, rotation), referenceBounds(corners, position, rotation));

  const vertices: Vec3[] = Array.from({ length: 64 }, (_, i) => [Math.sin(i * 1.7) * 4, Math.cos(i * 0.9) * 2, Math.sin(i * 0.37) * 3]);
  const indices = Array.from({ length: 62 * 3 }, (_, i) => (Math.floor(i / 3) + (i % 3)) % vertices.length);
  const mesh = Shape.mesh(vertices, indices);
  assert.deepEqual(Shape.bounds(mesh, position, rotation), referenceBounds(vertices, position, rotation));
});

test("a collider reuses its bounds for an unchanged pose and recomputes after a move or turn", () => {
  const collider = new Collider(1, 1, { shape: Shape.box(1, 2, 3) });
  const rotation = normalize([0, 0.38, 0, 0.92]);
  const first = collider.bounds([1, 2, 3], rotation);
  assert.equal(collider.bounds([1, 2, 3], [...rotation] as [number, number, number, number]), first);
  const unrotated = collider.bounds([1, 2, 3]);
  assert.deepEqual(unrotated, Shape.bounds(Shape.box(1, 2, 3), [1, 2, 3]));
  // Rotated and unrotated queries are remembered separately.
  assert.equal(collider.bounds([1, 2, 3], rotation), first);
  assert.equal(collider.bounds([1, 2, 3]), unrotated);
  const moved = collider.bounds([1, 2, 3.5], rotation);
  assert.notEqual(moved, first);
  assert.deepEqual(moved, Shape.bounds(Shape.box(1, 2, 3), [1, 2, 3.5], rotation));
  const turned = collider.bounds([1, 2, 3.5], normalize([0, 0.5, 0, 0.87]));
  assert.deepEqual(turned, Shape.bounds(Shape.box(1, 2, 3), [1, 2, 3.5], normalize([0, 0.5, 0, 0.87])));
  assert.throws(() => collider.bounds([Number.NaN, 0, 0], rotation), /finite/);
});

test("the continuous-collision sweep reports the same earliest time of impact as the pairwise query", () => {
  const world = new PhysicsWorld({ backend: "rapier", gravity: [0, 0, 0], enableSleeping: false, continuousCollision: { mode: "adaptive-substeps", maxSubSteps: 256, motionThreshold: 0.5 } });
  const ground = world.createRigidBody({ type: "static", position: [0, -1, 0] });
  world.createCollider(ground, { shape: Shape.box(20, 0.5, 20) });
  const fast = world.createRigidBody({ position: [0, 4, 0], velocity: [0, -300, 0] });
  world.createCollider(fast, { shape: Shape.sphere(0.25) });
  const slow = world.createRigidBody({ position: [6, 2, 0], velocity: [0, -150, 0] });
  world.createCollider(slow, { shape: Shape.box(0.5, 0.5, 0.5) });
  const dt = 1 / 60;
  const expected = [
    timeOfImpact(Shape.sphere(0.25), [0, 4, 0], [0, -300, 0], Shape.box(20, 0.5, 20), [0, -1, 0], [0, 0, 0], dt)?.time,
    timeOfImpact(Shape.box(0.5, 0.5, 0.5), [6, 2, 0], [0, -150, 0], Shape.box(20, 0.5, 20), [0, -1, 0], [0, 0, 0], dt)?.time
  ].filter((time): time is number => time !== undefined);
  world.step(dt);
  const ccd = world.snapshot().backend.continuousCollision;
  assert.equal(ccd.active, true);
  assert.equal(expected.length, 2);
  assert.equal(ccd.lastTimeOfImpact, Math.min(...expected));
});
