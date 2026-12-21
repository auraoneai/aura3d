import { describe, expect, it } from "vitest";
import { Collider } from "../../../packages/physics/src/Collider.js";
import { RigidBody, type Quat, type RigidBodyDescriptor } from "../../../packages/physics/src/RigidBody.js";
import { Shape, rotateVec3ByQuat, type PhysicsShape, type Vec3 } from "../../../packages/physics/src/Shape.js";
import { nativeProjectPointOutOfCollider, type NativePointPenetration } from "../../../packages/physics/src/native/NativeQueries.js";
import * as solverless from "../../../packages/physics/src/solverless.js";

function fixture(shape: PhysicsShape, descriptor: RigidBodyDescriptor = {}, sensor = false) {
  const body = new RigidBody(7, { type: "static", ...descriptor });
  return { body, collider: new Collider(11, body.id, { shape, sensor }) };
}
function close(actual: readonly number[], expected: Vec3, digits = 6): void {
  expect(actual).toHaveLength(3);
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, digits));
}
const len = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** World point for a body-local point. */
const toWorld = (p: Vec3, position: Vec3, rotation: Quat): Vec3 => add(rotateVec3ByQuat(p, rotation), position);
const toWorldDir = (d: Vec3, rotation: Quat): Vec3 => rotateVec3ByQuat(d, rotation);

const POSE = { position: [3, -2, 5] as Vec3, rotation: [0.2, 0.4, -0.1, 0.89] as Quat };
const unitQ = (q: Quat): Quat => { const n = Math.hypot(...q); return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]; };
const ROT = unitQ(POSE.rotation);

function project(shape: PhysicsShape, localPoint: Vec3, radius: number, pose = true) {
  const { body, collider } = fixture(shape, pose ? POSE : {});
  const point = pose ? toWorld(localPoint, POSE.position, ROT) : localPoint;
  return nativeProjectPointOutOfCollider(point, radius, collider, body);
}
/** Check a hit against expected body-local normal, surface point and depth. */
function expectHit(hit: NativePointPenetration | undefined, localNormal: Vec3, localSurface: Vec3, radius: number, depth: number, pose = true): void {
  expect(hit).toBeDefined();
  const normal = pose ? toWorldDir(localNormal, ROT) : localNormal;
  const surface = pose ? toWorld(localSurface, POSE.position, ROT) : localSurface;
  expect(len(hit!.normal)).toBeCloseTo(1, 9);
  close(hit!.normal, normal);
  close(hit!.position, add(surface, [normal[0] * radius, normal[1] * radius, normal[2] * radius]));
  expect(hit!.depth).toBeGreaterThan(0);
  expect(hit!.depth).toBeCloseTo(depth, 6);
}

const boxVertices: Vec3[] = [[-1, -0.5, -1], [1, -0.5, -1], [1, 0.5, -1], [-1, 0.5, -1], [-1, -0.5, 1], [1, -0.5, 1], [1, 0.5, 1], [-1, 0.5, 1]];
const boxIndices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];

describe("nativeProjectPointOutOfCollider", () => {
  it("is reachable from the solver-free entry", () => {
    expect(solverless.nativeProjectPointOutOfCollider).toBe(nativeProjectPointOutOfCollider);
  });

  it("ignores sensors and rejects bad input", () => {
    const { body, collider } = fixture(Shape.sphere(1), {}, true);
    expect(nativeProjectPointOutOfCollider([0, 0, 0], 0.1, collider, body)).toBeUndefined();
    const solid = fixture(Shape.sphere(1));
    expect(() => nativeProjectPointOutOfCollider([0, 0, 0], -1, solid.collider, solid.body)).toThrow(/radius/);
    expect(() => nativeProjectPointOutOfCollider([0, Number.NaN, 0], 0, solid.collider, solid.body)).toThrow();
    const other = new RigidBody(8, { type: "static" });
    expect(() => nativeProjectPointOutOfCollider([0, 0, 0], 0, solid.collider, other)).toThrow(/match/);
  });

  describe("sphere", () => {
    const shape = Shape.sphere(1);
    it("outside, touching and inside", () => {
      expect(project(shape, [0, 2, 0], 0.5)).toBeUndefined();
      expect(project(shape, [0, 1.5, 0], 0.5)).toBeUndefined();
      expect(project(shape, [0, 1, 0], 0)).toBeUndefined();
      expectHit(project(shape, [0, 1.2, 0], 0.5), [0, 1, 0], [0, 1, 0], 0.5, 0.3);
      expectHit(project(shape, [0.6, 0, 0], 0), [1, 0, 0], [1, 0, 0], 0, 0.4);
      expectHit(project(shape, [0, 0, -0.1], 0.25), [0, 0, -1], [0, 0, -1], 0.25, 1.15);
    });
    it("deep inside at the exact centre picks a unit direction", () => {
      expectHit(project(shape, [0, 0, 0], 0.2), [0, 1, 0], [0, 1, 0], 0.2, 1.2);
    });
  });

  describe("box", () => {
    const shape = Shape.box(2, 1, 0.5);
    it("outside face, edge and corner", () => {
      expect(project(shape, [0, 1.6, 0], 0.5)).toBeUndefined();
      expectHit(project(shape, [0, 1.3, 0], 0.5), [0, 1, 0], [0, 1, 0], 0.5, 0.2);
      const d = Math.SQRT1_2;
      expectHit(project(shape, [2.1, 1.1, 0], 0.5), [d, d, 0], [2, 1, 0], 0.5, 0.5 - 0.1 * Math.SQRT2);
      expect(project(shape, [2.3, 1.3, 0], 0.4)).toBeUndefined();
    });
    it("inside exits through the nearest face", () => {
      expectHit(project(shape, [1.8, 0, 0.1], 0), [1, 0, 0], [2, 0, 0.1], 0, 0.2);
      expectHit(project(shape, [0.3, 0.2, -0.4], 0.1), [0, 0, -1], [0.3, 0.2, -0.5], 0.1, 0.2);
      expectHit(project(shape, [0, 0, 0], 0.1), [0, 0, 1], [0, 0, 0.5], 0.1, 0.6);
    });
    it("surface point with radius > 0 and radius 0", () => {
      expectHit(project(shape, [0, -1, 0], 0.3), [0, -1, 0], [0, -1, 0], 0.3, 0.3);
      expect(project(shape, [0, -1, 0], 0)).toBeUndefined();
    });
  });

  describe("capsule", () => {
    const shape = Shape.capsule(0.5, 1);
    it("cylinder wall and caps", () => {
      expectHit(project(shape, [0.4, 0.3, 0], 0), [1, 0, 0], [0.5, 0.3, 0], 0, 0.1);
      expectHit(project(shape, [0, 1.4, 0], 0.2), [0, 1, 0], [0, 1.5, 0], 0.2, 0.3);
      expectHit(project(shape, [0, -1.6, 0], 0.2), [0, -1, 0], [0, -1.5, 0], 0.2, 0.1);
      expect(project(shape, [0, 0, 0.8], 0.2)).toBeUndefined();
    });
    it("on the axis exits radially", () => {
      expectHit(project(shape, [0, 0, 0], 0), [1, 0, 0], [0.5, 0, 0], 0, 0.5);
      expectHit(project(shape, [0, 0.7, 0], 0.1), [1, 0, 0], [0.5, 0.7, 0], 0.1, 0.6);
    });
  });

  describe("plane (half-space)", () => {
    const shape = Shape.plane([0, 1, 0], 1);
    it("pushes anything below up, including deep below", () => {
      expect(project(shape, [4, 1.5, -2], 0.5)).toBeUndefined();
      expectHit(project(shape, [4, 1.2, -2], 0.5), [0, 1, 0], [4, 1, -2], 0.5, 0.3);
      expectHit(project(shape, [-3, -50, 7], 0), [0, 1, 0], [-3, 1, 7], 0, 51);
      expect(project(shape, [0, 1, 0], 0)).toBeUndefined();
    });
    it("tilted plane", () => {
      const tilted = Shape.plane([1, 1, 0], 0);
      const n: Vec3 = [Math.SQRT1_2, Math.SQRT1_2, 0];
      expectHit(project(tilted, [-1, 0, 0], 0.1), n, [-0.5, 0.5, 0], 0.1, Math.SQRT1_2 + 0.1);
    });
  });

  describe("convex hull", () => {
    const shape = Shape.convexHull(boxVertices, boxIndices);
    it("inside exits through the nearest face plane", () => {
      expectHit(project(shape, [0.2, 0.4, 0], 0), [0, 1, 0], [0.2, 0.5, 0], 0, 0.1);
      expectHit(project(shape, [-0.9, 0, 0.1], 0.05), [-1, 0, 0], [-1, 0, 0.1], 0.05, 0.15);
      expectHit(project(shape, [0, 0, 0], 0.2), [0, 1, 0], [0, 0.5, 0], 0.2, 0.7);
    });
    it("outside uses the closest hull surface point", () => {
      expectHit(project(shape, [0, 0.7, 0], 0.3), [0, 1, 0], [0, 0.5, 0], 0.3, 0.1);
      const d = Math.SQRT1_2;
      expectHit(project(shape, [1.1, 0.6, 0], 0.3), [d, d, 0], [1, 0.5, 0], 0.3, 0.3 - 0.1 * Math.SQRT2);
      expect(project(shape, [1.2, 0.7, 0], 0.25)).toBeUndefined();
      expect(project(shape, [0, 2, 0], 0.3)).toBeUndefined();
    });
    it("tetrahedron with a slanted face", () => {
      const tetra = Shape.convexHull([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], [0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3]);
      const n: Vec3 = [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)];
      const s = 0.3 * Math.sqrt(3) - 1 / Math.sqrt(3); // signed distance of (0.3, 0.3, 0.3) to the slanted face
      expect(s).toBeLessThan(0);
      const hit = project(tetra, [0.3, 0.3, 0.3], 0);
      expectHit(hit, n, [0.3 - n[0] * s, 0.3 - n[1] * s, 0.3 - n[2] * s], 0, -s);
    });
  });

  describe("mesh (two-sided shell)", () => {
    const quad = Shape.mesh([[-2, 0, -2], [2, 0, -2], [2, 0, 2], [-2, 0, 2]], [0, 2, 1, 0, 3, 2]);
    it("pushes along point - closest on either side", () => {
      expectHit(project(quad, [0.5, 0.2, 0.3], 0.5), [0, 1, 0], [0.5, 0, 0.3], 0.5, 0.3);
      expectHit(project(quad, [0.5, -0.2, 0.3], 0.5), [0, -1, 0], [0.5, 0, 0.3], 0.5, 0.3);
      expect(project(quad, [0.5, 0.6, 0.3], 0.5)).toBeUndefined();
      const d = Math.SQRT1_2;
      expectHit(project(quad, [2.1, 0.1, 0], 0.5), [d, d, 0], [2, 0, 0], 0.5, 0.5 - 0.1 * Math.SQRT2);
    });
    it("a point on the surface uses the triangle normal; radius 0 never penetrates", () => {
      const hit = project(quad, [0.5, 0, 0.3], 0.25);
      expect(hit).toBeDefined();
      expect(Math.abs(hit!.normal[0] * toWorldDir([0, 1, 0], ROT)[0] + hit!.normal[1] * toWorldDir([0, 1, 0], ROT)[1] + hit!.normal[2] * toWorldDir([0, 1, 0], ROT)[2])).toBeCloseTo(1, 9);
      expect(hit!.depth).toBeCloseTo(0.25, 9);
      expect(project(quad, [0.5, 0, 0.3], 0)).toBeUndefined();
      expect(project(quad, [0.5, -0.1, 0.3], 0)).toBeUndefined();
    });
    it("a closed mesh is still a shell (deep inside is not penetrating)", () => {
      const cube = Shape.mesh(boxVertices, boxIndices);
      expect(project(cube, [0, 0, 0], 0.1)).toBeUndefined();
      expectHit(project(cube, [0, 0.45, 0], 0.1), [0, -1, 0], [0, 0.5, 0], 0.1, 0.05);
    });
  });

  describe("heightfield (solid below the surface)", () => {
    // 3x3 samples, cellSize 1: x, z in [-1, 1]. Flat at 0 except the centre at 1.
    const flat = Shape.heightfield([[0, 0, 0], [0, 0, 0], [0, 0, 0]], 1);
    const hill = Shape.heightfield([[0, 0, 0], [0, 1, 0], [0, 0, 0]], 1);
    it("flat: below, deep below, near above, far above", () => {
      expectHit(project(flat, [0.3, -0.2, 0.4], 0), [0, 1, 0], [0.3, 0, 0.4], 0, 0.2);
      expectHit(project(flat, [-0.6, -40, 0.1], 0.5), [0, 1, 0], [-0.6, 0, 0.1], 0.5, 40.5);
      expectHit(project(flat, [0.2, 0.1, -0.7], 0.3), [0, 1, 0], [0.2, 0, -0.7], 0.3, 0.2);
      expect(project(flat, [0.2, 0.5, -0.7], 0.3)).toBeUndefined();
      expectHit(project(flat, [0.2, 0, -0.7], 0.3), [0, 1, 0], [0.2, 0, -0.7], 0.3, 0.3);
      expect(project(flat, [0.2, 0, -0.7], 0)).toBeUndefined();
    });
    it("outside the footprint only near-surface points count", () => {
      expect(project(flat, [3, -1, 0], 0.5)).toBeUndefined();
      const d = Math.SQRT1_2;
      expectHit(project(flat, [1.1, -0.1, 0], 0.5), [d, -d, 0], [1, 0, 0], 0.5, 0.5 - 0.1 * Math.SQRT2);
    });
    it("slope: below the surface leaves along the triangle normal", () => {
      // Cell row 1, col 1 spans x in [0, 1], z in [0, 1]; triangle a=(0,1,0) c=(0,0,1) b=(1,0,0) for u + v <= 1.
      const point: Vec3 = [0.2, 0.3, 0.2];
      const height = 1 - 0.2 - 0.2;
      const n: Vec3 = [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)];
      const signed = (point[1] - height) * n[1];
      const hit = project(hill, point, 0.1);
      expectHit(hit, n, [0.2, height, 0.2], 0.1, 0.1 - signed);
      // The corrected point lies `radius` above the triangle plane.
      const { body, collider } = fixture(hill, POSE);
      expect(nativeProjectPointOutOfCollider(hit!.position, 0.1, collider, body)).toBeUndefined();
    });
  });

  it("every corrected position is resolved for every shape (radius 0 and > 0, posed bodies)", () => {
    const shapes: PhysicsShape[] = [
      Shape.sphere(1), Shape.box(1, 0.5, 1), Shape.capsule(0.5, 1), Shape.plane([0, 1, 0], 0.25),
      Shape.convexHull(boxVertices, boxIndices), Shape.mesh(boxVertices, boxIndices),
      Shape.heightfield([[0, 0.2, 0], [0.1, 0.6, 0.2], [0, 0.1, 0]], 1)
    ];
    let hits = 0;
    for (const shape of shapes) for (const radius of [0, 0.15]) {
      const { body, collider } = fixture(shape, POSE);
      for (let i = 0; i < 60; i++) {
        const local: Vec3 = [Math.sin(i * 1.7) * 1.1, Math.cos(i * 2.3) * 0.7, Math.sin(i * 0.9 + 1) * 1.1];
        const hit = nativeProjectPointOutOfCollider(toWorld(local, POSE.position, ROT), radius, collider, body);
        if (!hit) continue;
        hits++;
        expect(len(hit.normal)).toBeCloseTo(1, 9);
        expect(hit.depth).toBeGreaterThan(0);
        // Projecting the corrected position again finds no further penetration (within tolerance).
        const again = nativeProjectPointOutOfCollider(hit.position, radius, collider, body);
        // A shell's inside corners are concave: one push can land within radius of the adjacent face, which the next
        // frame's projection resolves. Every solid (and the convex-from-above heightfield here) settles in one step.
        if (shape.kind !== "mesh") expect(again === undefined || again.depth < 1e-6).toBe(true);
      }
    }
    expect(hits).toBeGreaterThan(100);
  });
});
