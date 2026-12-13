import { describe, expect, it } from "vitest";
import { PhysicsWorld, Shape } from "../../../packages/physics/src/index.js";
import { catmullRomCurve, sweepGeometry } from "@aura3d/engine/procedural";

// Evidence for R187-170-373 rows that stay not-applicable: R187-243 AmmoPhysics, R187-261 JoltPhysics
// (backend-brand exclusions over the Rapier solver) and R187-346 procedural sweep helpers (Aura addition).

describe("R187-243 / R187-261 physics backend exclusions", () => {
  it("rejects Ammo and Jolt backend selections before any step", () => {
    for (const backend of ["ammo", "jolt", "aura-js", "cannon-es"]) {
      expect(() => new PhysicsWorld({ backend } as never)).toThrow(/Unknown physics backend/);
    }
    expect(new PhysicsWorld({ backend: "rapier" } as never).snapshot().stats.contacts).toBe(0);
  });

  it("repeats a drop fixture under the supported solver and an excluded collision pair makes no contacts", () => {
    const drop = (filter?: { layer: number; mask: number }) => {
      const world = new PhysicsWorld({ gravity: [0, -9.81, 0] });
      const ground = world.createRigidBody({ type: "static", position: [0, 0, 0] });
      world.createCollider(ground, { shape: Shape.box(5, 0.5, 5), filter: { layer: 1, mask: 0xffffffff } });
      const box = world.createRigidBody({ position: [0, 2, 0] });
      world.createCollider(box, { shape: Shape.box(0.5, 0.5, 0.5), ...(filter ? { filter } : {}) });
      let contacts = 0;
      for (let i = 0; i < 120; i += 1) { world.step(1 / 60); contacts = Math.max(contacts, world.snapshot().stats.contacts); }
      return { y: box.position[1], contacts };
    };
    const first = drop(), second = drop();
    expect(first.y).toBeGreaterThan(0.9);
    expect(first.y).toBeLessThan(1.1);
    expect(first.contacts).toBeGreaterThan(0);
    expect(second).toEqual(first);
    const excluded = drop({ layer: 2, mask: 0xfffe });
    expect(excluded.contacts).toBe(0);
    expect(excluded.y).toBeLessThan(0);
  });
});

describe("R187-346 procedural sweep helpers", () => {
  it("sweeps a closed hoop with a seam error below 1e-5, no cap triangles and finite unit normals", () => {
    const steps = 72, radialSegments = 12;
    const hoop = sweepGeometry({ path: catmullRomCurve([[2, 0, 0], [0, 0, 2], [-2, 0, 0], [0, 0, -2]], { closed: true }), steps, radius: 0.1, radialSegments });
    const positions = hoop.positions as Float32Array, normals = hoop.normals as Float32Array;
    const indices = Array.from(hoop.indices as ArrayLike<number>);
    expect(indices.length).toBe(radialSegments * steps * 6);
    const row = steps + 1;
    let seam = 0;
    for (let column = 0; column < (positions.length / 3) / row; column += 1) {
      const a = column * row, b = a + steps;
      for (let axis = 0; axis < 3; axis += 1) seam = Math.max(seam, Math.abs(positions[a * 3 + axis]! - positions[b * 3 + axis]!));
    }
    expect(seam).toBeLessThan(1e-5);
    for (let i = 0; i < normals.length; i += 3) {
      expect(Math.abs(Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!) - 1)).toBeLessThan(1e-5);
    }
  });
});
