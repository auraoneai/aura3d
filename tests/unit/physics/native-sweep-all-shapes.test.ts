import { describe, expect, it } from "vitest";
import { Collider } from "../../../packages/physics/src/Collider.js";
import { RigidBody, type Quat } from "../../../packages/physics/src/RigidBody.js";
import { Shape, rotateVec3ByQuat, type BoxShape, type CapsuleShape, type PhysicsShape, type SphereShape, type Vec3 } from "../../../packages/physics/src/Shape.js";
import { nativeRaycastCollider, nativeSweepCollider, nativeWheelRaycastCollider } from "../../../packages/physics/src/native/NativeQueries.js";

type V = [number, number, number];
const add = (a: Vec3, b: Vec3): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): V => mul(a, 1 / length(a));
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));
const inverse = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
function axisAngle(axis: Vec3, angle: number): Quat {
  const n = unit(axis), s = Math.sin(angle / 2);
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)];
}
function closeVec(actual: readonly number[], expected: Vec3, digits = 6): void {
  expect(actual).toHaveLength(3);
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, digits));
}
function closestSegment(p: Vec3, a: Vec3, b: Vec3): V {
  const e = sub(b, a);
  return add(a, mul(e, clamp(dot(sub(p, a), e) / dot(e, e), 0, 1)));
}

// --- Fixtures -------------------------------------------------------------

function boxMesh(hx: number, hy: number, hz: number): { vertices: Vec3[]; indices: number[] } {
  const vertices: Vec3[] = [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz], [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]];
  const indices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
  return { vertices, indices };
}

/** Signed "on the surface" residual in the target's local frame (0 on the surface). */
type SurfaceResidual = (p: Vec3) => number;

interface TargetCase {
  readonly name: string;
  readonly shape: PhysicsShape;
  /** Local outward normal of the approached surface patch. */
  readonly normal: Vec3;
  /** Support distance of the target along `normal` from its local origin. */
  readonly support: number;
  /** Flat targets have an exact head-on answer; round ones are solved independently. */
  readonly flat: boolean;
  /** Whether a 10 m lateral shift misses (false for infinite planes). */
  readonly bounded: boolean;
  readonly residual: SurfaceResidual;
}

const boxHalf: Vec3 = [1.5, 1.2, 1.4];
const boxResidual: SurfaceResidual = (p) => Math.max(...p.map((value, axis) => Math.abs(value) - boxHalf[axis]!));
const capsuleTarget = { radius: 0.5, halfHeight: 0.9 };
const capsuleResidual: SurfaceResidual = (p) => length(sub(p, closestSegment(p, [0, -capsuleTarget.halfHeight, 0], [0, capsuleTarget.halfHeight, 0]))) - capsuleTarget.radius;
const planeShape = Shape.plane([0.3, 1, 0.2], 0.25);
const mesh = boxMesh(...boxHalf);
const heightRows = Array.from({ length: 5 }, () => [0.5, 0.5, 0.5, 0.5, 0.5]);

const targets: readonly TargetCase[] = [
  { name: "box", shape: Shape.box(...boxHalf), normal: [1, 0, 0], support: boxHalf[0], flat: true, bounded: true, residual: boxResidual },
  { name: "sphere", shape: Shape.sphere(0.8), normal: unit([1, 1, 0]), support: 0.8, flat: false, bounded: true, residual: (p) => length(p) - 0.8 },
  { name: "capsule side", shape: Shape.capsule(capsuleTarget.radius, capsuleTarget.halfHeight), normal: [0, 0, 1], support: capsuleTarget.radius, flat: false, bounded: true, residual: capsuleResidual },
  { name: "capsule cap", shape: Shape.capsule(capsuleTarget.radius, capsuleTarget.halfHeight), normal: [0, 1, 0], support: capsuleTarget.radius + capsuleTarget.halfHeight, flat: false, bounded: true, residual: capsuleResidual },
  { name: "plane", shape: planeShape, normal: planeShape.kind === "plane" ? planeShape.normal : [0, 1, 0], support: 0.25, flat: true, bounded: false, residual: (p) => dot(planeShape.kind === "plane" ? planeShape.normal : [0, 1, 0], p) - 0.25 },
  { name: "convex-hull", shape: Shape.convexHull(mesh.vertices, mesh.indices), normal: [0, 1, 0], support: boxHalf[1], flat: true, bounded: true, residual: boxResidual },
  { name: "mesh", shape: Shape.mesh(mesh.vertices, mesh.indices), normal: [0, 0, -1], support: boxHalf[2], flat: true, bounded: true, residual: boxResidual },
  { name: "heightfield", shape: Shape.heightfield(heightRows, 1), normal: [0, 1, 0], support: 0.5, flat: true, bounded: true, residual: (p) => (Math.abs(p[0]) <= 2 + 1e-9 && Math.abs(p[2]) <= 2 + 1e-9 ? p[1] - 0.5 : Infinity) }
];

interface MovingCase { readonly name: string; readonly shape: SphereShape | CapsuleShape | BoxShape; readonly rotation: Quat }
const general = axisAngle([0.4, -1, 0.7], 0.9);
const moving: readonly MovingCase[] = [
  { name: "sphere", shape: Shape.sphere(0.3), rotation: [0, 0, 0, 1] },
  { name: "upright capsule", shape: Shape.capsule(0.2, 0.4), rotation: [0, 0, 0, 1] },
  { name: "rotated capsule", shape: Shape.capsule(0.2, 0.4), rotation: general },
  { name: "axis-aligned box", shape: Shape.box(0.3, 0.2, 0.25), rotation: [0, 0, 0, 1] },
  { name: "rotated box", shape: Shape.box(0.3, 0.2, 0.25), rotation: axisAngle([1, 0.5, -0.3], 0.6) }
];

const poses: readonly { name: string; position: Vec3; rotation: Quat }[] = [
  { name: "translated", position: [1.5, -0.7, 2.3], rotation: [0, 0, 0, 1] },
  { name: "translated+rotated", position: [-2.1, 0.4, 1.7], rotation: axisAngle([1, 2, 3], 0.7) }
];

// --- Independent reference geometry ----------------------------------------

/** Support distance of the moving shape along world unit direction u. */
function movingExtent(m: MovingCase, u: Vec3): number {
  const shape = m.shape;
  if (shape.kind === "sphere") return shape.radius;
  if (shape.kind === "capsule") return shape.radius + shape.halfHeight * Math.abs(dot(rotateVec3ByQuat([0, 1, 0], m.rotation), u));
  const local = rotateVec3ByQuat(u, inverse(m.rotation));
  return Math.abs(local[0]) * shape.halfExtents[0] + Math.abs(local[1]) * shape.halfExtents[1] + Math.abs(local[2]) * shape.halfExtents[2];
}

/** Distance from world point p to the moving shape centred at c (0 inside). */
function pointToMoving(m: MovingCase, c: Vec3, p: Vec3): number {
  const shape = m.shape;
  if (shape.kind === "sphere") return Math.max(0, length(sub(p, c)) - shape.radius);
  if (shape.kind === "capsule") {
    const axis = rotateVec3ByQuat([0, shape.halfHeight, 0], m.rotation);
    return Math.max(0, length(sub(p, closestSegment(p, sub(c, axis), add(c, axis)))) - shape.radius);
  }
  const local = rotateVec3ByQuat(sub(p, c), inverse(m.rotation));
  const outside = local.map((value, axis) => Math.max(0, Math.abs(value) - shape.halfExtents[axis]!)) as V;
  return length(outside);
}

/** Distance between the moving shape at c and a round target (world sphere or capsule core). */
function roundTargetDistance(m: MovingCase, c: Vec3, target: PhysicsShape, body: RigidBody): number {
  if (target.kind === "sphere") return Math.max(0, pointToMoving(m, c, body.position) - target.radius);
  if (target.kind !== "capsule") throw new Error("round target expected");
  const a = add(body.position, rotateVec3ByQuat([0, -target.halfHeight, 0], body.rotation));
  const b = add(body.position, rotateVec3ByQuat([0, target.halfHeight, 0], body.rotation));
  // Distance from a point on a line to a convex set is convex: ternary search.
  let lo = 0, hi = 1;
  const f = (s: number) => pointToMoving(m, c, add(a, mul(sub(b, a), s)));
  for (let i = 0; i < 200; i++) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    if (f(m1) <= f(m2)) hi = m2; else lo = m1;
  }
  return Math.max(0, f((lo + hi) / 2) - target.radius);
}

/** First fraction where the swept distance reaches offset (distance is convex in time). */
function referenceFraction(distanceAt: (t: number) => number, offset: number): number {
  let lo = 0, hi = 1;
  expect(distanceAt(lo)).toBeGreaterThan(offset);
  expect(distanceAt(hi)).toBeLessThanOrEqual(offset);
  for (let i = 0; i < 200; i++) {
    const middle = (lo + hi) / 2;
    if (distanceAt(middle) > offset) lo = middle; else hi = middle;
  }
  return (lo + hi) / 2;
}

function fixture(shape: PhysicsShape, position: Vec3, rotation: Quat) {
  const body = new RigidBody(3, { type: "static", position, rotation });
  return { body, collider: new Collider(5, body.id, { shape }) };
}

// --- Sweep matrix ------------------------------------------------------------

const matrix = targets.flatMap((target) => moving.flatMap((m) => poses.flatMap((pose) => [0, 0.05].map((offset) => ({ target, m, pose, offset })))));

describe("nativeSweepCollider: every moving shape against every target kind", () => {
  it.each(matrix.map((entry) => [`${entry.m.name} -> ${entry.target.name} (${entry.pose.name}, offset ${entry.offset})`, entry] as const))("%s", (_, { target, m, pose, offset }) => {
    const { body, collider } = fixture(target.shape, pose.position, pose.rotation);
    const n = unit(rotateVec3ByQuat(target.normal, pose.rotation)); // world outward normal
    const u = mul(n, -1); // motion direction
    const tangent = unit(rotateVec3ByQuat(Math.abs(target.normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], pose.rotation));
    const bitangent: V = [n[1] * tangent[2] - n[2] * tangent[1], n[2] * tangent[0] - n[0] * tangent[2], n[0] * tangent[1] - n[1] * tangent[0]];
    const lateral = add(mul(sub(tangent, mul(n, dot(tangent, n))), 0.13), mul(bitangent, 0.07));
    const gap = 1, travel = 2, extent = movingExtent(m, u);
    const surfaceCenter = add(pose.position, mul(n, target.support));
    const start = add(add(surfaceCenter, mul(n, extent + offset + gap)), lateral);
    const displacement = mul(u, travel);

    const hit = nativeSweepCollider(m.shape, start, m.rotation, displacement, collider, body, offset);
    expect(hit).toBeDefined();
    expect(hit!.collider).toBe(collider);
    expect(hit!.body).toBe(body);
    expect(hit!.fraction).toBeGreaterThanOrEqual(0);
    expect(hit!.fraction).toBeLessThanOrEqual(1);
    expect(length(hit!.normal)).toBeCloseTo(1, 9);

    const local = rotateVec3ByQuat(sub(hit!.point, pose.position), inverse(pose.rotation));
    expect(Math.abs(target.residual(local))).toBeLessThan(1e-6);

    if (target.flat) {
      expect(hit!.fraction).toBeCloseTo(gap / travel, 6);
      closeVec(hit!.normal, n);
    } else {
      const expected = referenceFraction((t) => roundTargetDistance(m, add(start, mul(displacement, t)), target.shape, body), offset);
      expect(hit!.fraction).toBeCloseTo(expected, 5);
      // The normal of a round target is radial at the reported contact point.
      const core = target.shape.kind === "sphere"
        ? pose.position
        : add(pose.position, rotateVec3ByQuat(closestSegment(local, [0, -capsuleTarget.halfHeight, 0], [0, capsuleTarget.halfHeight, 0]), pose.rotation));
      closeVec(hit!.normal, unit(sub(hit!.point, core)), 5);
      expect(dot(hit!.normal, displacement)).toBeLessThan(0);
    }

    // Too short to reach the target.
    expect(nativeSweepCollider(m.shape, start, m.rotation, mul(u, gap * 0.9), collider, body, offset)).toBeUndefined();
    // Moving away.
    expect(nativeSweepCollider(m.shape, start, m.rotation, mul(n, travel), collider, body, offset)).toBeUndefined();
    // Passing well to the side (infinite planes cannot be missed).
    if (target.bounded) {
      expect(nativeSweepCollider(m.shape, add(start, mul(bitangent, 10)), m.rotation, displacement, collider, body, offset)).toBeUndefined();
    }
  });

  it("applies the skin offset as an exact reduction of travel for flat targets", () => {
    const { body, collider } = fixture(Shape.box(1, 1, 1), [0, 0, 0], [0, 0, 0, 1]);
    const plain = nativeSweepCollider(Shape.sphere(0.25), [3, 0, 0], [0, 0, 0, 1], [-2, 0, 0], collider, body)!;
    const skinned = nativeSweepCollider(Shape.sphere(0.25), [3, 0, 0], [0, 0, 0, 1], [-2, 0, 0], collider, body, 0.1)!;
    expect(plain.fraction).toBeCloseTo(1.75 / 2, 9);
    expect(skinned.fraction).toBeCloseTo(1.65 / 2, 9);
    closeVec(skinned.point, [1, 0, 0]);
  });

  it("names an unknown target kind instead of reporting an unimplemented pair", () => {
    const body = new RigidBody(3, { type: "static" });
    const bogus = { id: 5, bodyId: body.id, sensor: false, filter: { layer: 1, mask: 0xffffffff }, shape: { kind: "torus" } } as unknown as Collider;
    expect(() => nativeSweepCollider(Shape.sphere(0.3), [3, 0, 0], [0, 0, 0, 1], [-2, 0, 0], bogus, body)).toThrow(/unknown collider shape kind 'torus'/);
    expect(() => nativeSweepCollider(Shape.capsule(0.2, 0.4), [3, 0, 0], [0, 0, 0, 1], [-2, 0, 0], bogus, body)).toThrow(/unknown collider shape kind 'torus'/);
    expect(() => nativeSweepCollider(Shape.box(0.3, 0.3, 0.3), [3, 0, 0], [0, 0, 0, 1], [-2, 0, 0], bogus, body, 0.05)).toThrow(/unknown collider shape kind 'torus'/);
  });
});

// --- Inside-origin capsule wheel rays ----------------------------------------

describe("nativeWheelRaycastCollider: inside a capsule in arbitrary directions", () => {
  const shape = Shape.capsule(0.5, 1);
  const inside = (p: Vec3) => length(sub(p, closestSegment(p, [0, -1, 0], [0, 1, 0]))) <= 0.5;
  /** Independent exit by bisection along the local ray, plus the inward normal there. */
  function referenceExit(o: Vec3, d: Vec3): { distance: number; normal: V } {
    let lo = 0, hi = 10;
    for (let i = 0; i < 200; i++) { const middle = (lo + hi) / 2; if (inside(add(o, mul(d, middle)))) lo = middle; else hi = middle; }
    const p = add(o, mul(d, lo));
    return { distance: lo, normal: unit(sub(closestSegment(p, [0, -1, 0], [0, 1, 0]), p)) };
  }
  const cases: readonly { name: string; origin: Vec3; direction: Vec3 }[] = [
    { name: "exit through the cylinder wall", origin: [0.1, 0.2, -0.05], direction: [0.6, 0.3, 0.2] },
    { name: "exit through the upper cap", origin: [0.05, 0.9, 0.1], direction: [0.2, 1, -0.3] },
    { name: "exit through the lower cap from the cylinder region", origin: [-0.2, -0.6, 0.1], direction: [-0.3, -1, 0.15] },
    { name: "start inside a cap, exit through the wall", origin: [0, 1.2, 0], direction: [1, -0.4, 0.2] },
    { name: "off-axis legacy direction", origin: [0, 0, 0], direction: [0, -Math.cos(1.75), -Math.sin(1.75)] }
  ];
  for (const pose of [{ position: [0, 0, 0] as Vec3, rotation: [0, 0, 0, 1] as Quat }, { position: [2, -1, 3] as Vec3, rotation: axisAngle([1, 2, 3], 0.7) }]) {
    for (const { name, origin: localOrigin, direction: localDirection } of cases) {
      it(`${name} (${pose.position.join(",")})`, () => {
        const { body, collider } = fixture(shape, pose.position, pose.rotation);
        const d = unit(localDirection), reference = referenceExit(localOrigin, d);
        const origin = add(pose.position, rotateVec3ByQuat(localOrigin, pose.rotation));
        const direction = rotateVec3ByQuat(d, pose.rotation);
        const wheel = nativeWheelRaycastCollider(origin, direction, collider, body, { maxDistance: reference.distance + 0.05 })!;
        expect(wheel.distance).toBe(0);
        closeVec(wheel.point, origin);
        closeVec(wheel.normal, rotateVec3ByQuat(reference.normal, pose.rotation), 6);
        // A ray that ends inside the capsule: the radial inward normal (origin towards the core segment), the same at every
        // short length, never a throw.
        const toCore = sub(closestSegment(localOrigin, [0, -1, 0], [0, 1, 0]), localOrigin);
        const radial = rotateVec3ByQuat(unit(toCore), pose.rotation);
        for (const fraction of [0.5, 0.1, 0]) {
          const short = nativeWheelRaycastCollider(origin, direction, collider, body, { maxDistance: reference.distance * fraction })!;
          expect(short.distance).toBe(0);
          closeVec(short.point, origin);
          if (length(toCore) > 1e-9) closeVec(short.normal, radial, 9);
          else closeVec(short.normal, nativeRaycastCollider(origin, direction, collider, body, { maxDistance: 1 })!.normal, 9);
        }
      });
    }
  }

  it("returns the ordinary hit for boundary origins and keeps the axis-symmetric results", () => {
    const { body, collider } = fixture(shape, [0, 0, 0], [0, 0, 0, 1]);
    for (const [origin, direction] of [[[0.5, 0.3, 0], [0.3, -1, 0]], [[0, 1.5, 0], [0, -1, 0.2]]] as [Vec3, Vec3][]) {
      expect(nativeWheelRaycastCollider(origin, direction, collider, body, { maxDistance: 1 })).toEqual(nativeRaycastCollider(origin, direction, collider, body, { maxDistance: 1 }));
    }
    // Axial ray from the centre: exit 1.5 away is beyond 0.7, so the ordinary normal stays.
    closeVec(nativeWheelRaycastCollider([0, 0, 0], [0, -1, 0], collider, body, { maxDistance: 0.7 })!.normal, [0, 1, 0]);
    // Transverse ray from the centre exits the wall at 0.5 with inward normal (0, 0, 1).
    closeVec(nativeWheelRaycastCollider([0, 0, 0], [0, 0, -1], collider, body, { maxDistance: 0.7 })!.normal, [0, 0, 1]);
    // Outside origins are ordinary raycasts.
    const outside = nativeWheelRaycastCollider([0, 3, 0], [0, -1, 0], collider, body, { maxDistance: 5 })!;
    expect(outside.distance).toBeCloseTo(1.5, 9);
    closeVec(outside.normal, [0, 1, 0]);
  });
});
