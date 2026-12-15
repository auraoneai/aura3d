import { DebugLineCanvasRenderer, PhysicsDebugAdapter, type DebugRenderLine } from "@aura3d/debug";
import { createRapierPhysics, type RapierWorldDebugSnapshot } from "@aura3d/physics-rapier";
import { describe, expect, it } from "vitest";

function projectedEndpoints(lines: readonly DebugRenderLine[], axis: "xy" | "xz"): number[][] {
  const points: number[][] = [];
  const point = (x: number, y: number): void => { points.push([x, y]); };
  const context = {
    save() {}, restore() {}, beginPath() {}, moveTo: point, lineTo: point, stroke() {}
  } as unknown as CanvasRenderingContext2D;
  const result = new DebugLineCanvasRenderer().render(context, lines, { scale: 80, origin: [400, 600], axis });
  expect(result.lineCount).toBe(lines.length);
  return points;
}

describe("R187-779 live Rapier geometry", () => {
  it("projects the eight corners of a rotated, falling box and drops all lines after removal", async () => {
    const world = await createRapierPhysics();
    const helper = new PhysicsDebugAdapter().bindRapier(world);
    try {
      expect(helper.lines()).toEqual([]);
      const angle = Math.PI / 6;
      const body = world.createBody({
        position: [1, 5, 2], rotation: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)],
        shape: { kind: "box", halfExtents: [1, 0.5, 0.25] }
      });
      const initial: RapierWorldDebugSnapshot = world.debugSnapshot();
      expect(initial.bodies[0]?.id).toBe(body.id);
      expect(initial.colliders[0]?.bodyId).toBe(body.id);
      expect(initial.colliders[0]?.rotation[2]).toBeCloseTo(Math.sin(angle / 2));
      const initialVertices = Array.from(initial.vertices);
      for (let frame = 0; frame < 30; frame++) {
        world.step();
        const [cx, cy, cz] = body.position();
        expect(cy).toBeLessThan(5);
        const lines = helper.update();
        const xy = projectedEndpoints(lines, "xy");
        const xz = projectedEndpoints(lines, "xz");
        for (const x of [-1, 1]) for (const y of [-0.5, 0.5]) for (const z of [-0.25, 0.25]) {
          const px = 400 + 80 * (cx + x * Math.cos(angle) - y * Math.sin(angle));
          const py = 600 - 80 * (cy + x * Math.sin(angle) + y * Math.cos(angle));
          const pz = 600 - 80 * (cz + z);
          expect(xy.some((p, i) =>
            Math.hypot(p[0]! - px, p[1]! - py) < 1 && Math.hypot(xz[i]![0]! - px, xz[i]![1]! - pz) < 1
          )).toBe(true);
        }
      }
      expect(initial.bodies[0]?.position).toEqual([1, 5, 2]);
      expect(Array.from(initial.vertices)).toEqual(initialVertices);
      helper.setVisible(false);
      expect(helper.update()).toEqual([]);
      helper.setVisible(true);
      expect(helper.lines().length).toBeGreaterThan(0);
      body.remove();
      expect(helper.update()).toEqual([]);
      expect(world.debugSnapshot()).toMatchObject({ bodies: [], colliders: [] });
    } finally {
      helper.dispose();
      world.dispose();
    }
  });

  it("resolves local collider offsets after a teleport without ticking the solver and releases the binding", async () => {
    const world = await createRapierPhysics();
    const helper = new PhysicsDebugAdapter().bindRapier(world);
    try {
      const body = world.createRigidBody({ rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] });
      const collider = world.createCollider(body, { shape: { kind: "box", halfExtents: [1, 2, 3] }, sensor: true });
      collider.unsafeRapierCollider().setTranslationWrtParent({ x: 2, y: 0, z: 0 });
      body.setPosition([1, 4, 2]);
      const snapshot = world.debugSnapshot();
      expect(snapshot.colliders[0]).toMatchObject({ id: collider.id, bodyId: body.id, sensor: true });
      expect(snapshot.colliders[0]!.position[0]).toBeCloseTo(1);
      expect(snapshot.colliders[0]!.position[1]).toBeCloseTo(6);
      expect(helper.update().some(line => Math.abs(line.from[1] - 7) < 1e-5)).toBe(true);
      expect(body.position()).toEqual([1, 4, 2]);
      expect(body.velocity()).toEqual([0, 0, 0]);
      expect(world.queriesStale).toBe(true);
      collider.remove();
      expect(world.debugSnapshot().colliders).toEqual([]);
      expect(helper.update().some(line => line.from[1] > 5)).toBe(false);
      world.dispose();
      expect(helper.update()).toEqual([]);
      expect(() => world.debugSnapshot()).toThrow(/disposed/);
      helper.dispose();
      expect(helper.lines()).toEqual([]);
      expect(() => helper.update()).toThrow(/disposed/);
    } finally {
      helper.dispose();
      world.dispose();
    }
  });

  it("clears stale geometry when the line producer fails or returns incomplete colors", () => {
    const data = { vertices: new Float32Array([0, 0, 0, 1, 1, 1]), colors: new Float32Array(8) };
    const helper = new PhysicsDebugAdapter().bindRapier({ disposed: false, debugSnapshot: () => data });
    expect(helper.lines()).toHaveLength(1);
    data.colors = new Float32Array(4);
    expect(() => helper.update()).toThrow(/RGBA/);
    expect(helper.lines()).toEqual([]);
    data.colors = new Float32Array(8);
    data.vertices = new Float32Array([0, Number.NaN, 0, 1, 1, 1]);
    expect(() => helper.update()).toThrow(/finite/);
    expect(helper.lines()).toEqual([]);
    helper.dispose();
  });

  it("tracks 3D arbitrary-quaternion rotation of a surviving body after removing a sibling body", async () => {
    const world = await createRapierPhysics();
    const helper = new PhysicsDebugAdapter().bindRapier(world);
    try {
      const qx = Math.sin(0.35), qw = Math.cos(0.35);
      const qy = Math.sin(0.5), qwy = Math.cos(0.5);
      // Combined quaternion qy * qx (normalized)
      const q: [number, number, number, number] = [qwy * qx, qy * qw, -qy * qx, qwy * qw];
      const norm = Math.hypot(q[0], q[1], q[2], q[3]);
      const rq: [number, number, number, number] = [q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm];

      const kept = world.createBody({
        type: "kinematic-position",
        position: [-2, 3, 1],
        rotation: rq,
        shape: { kind: "box", halfExtents: [0.8, 0.4, 0.6] }
      });
      const removed = world.createBody({
        type: "dynamic",
        position: [6, 5, -2],
        rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
        shape: { kind: "box", halfExtents: [0.5, 0.5, 0.5] }
      });
      const bothCount = helper.update().length;
      expect(bothCount).toBeGreaterThan(12);

      removed.remove();
      const lines = helper.update();
      expect(lines.length).toBeLessThan(bothCount);
      // No line endpoint may remain near the removed body at x = 6.
      expect(lines.some((line) => line.from[0] > 2 || line.to[0] > 2)).toBe(false);

      const rotateByQ = (v: readonly [number, number, number]): [number, number, number] => {
        const [x, y, z, w] = rq;
        const tx = 2 * (y * v[2] - z * v[1]);
        const ty = 2 * (z * v[0] - x * v[2]);
        const tz = 2 * (x * v[1] - y * v[0]);
        return [
          v[0] + w * tx + (y * tz - z * ty),
          v[1] + w * ty + (z * tx - x * tz),
          v[2] + w * tz + (x * ty - y * tx)
        ];
      };
      const [cx, cy, cz] = kept.position();
      const xy = projectedEndpoints(lines, "xy");
      const xz = projectedEndpoints(lines, "xz");
      for (const hx of [-0.8, 0.8]) for (const hy of [-0.4, 0.4]) for (const hz of [-0.6, 0.6]) {
        const [rx, ry, rz] = rotateByQ([hx, hy, hz]);
        const px = 400 + 80 * (cx + rx);
        const py = 600 - 80 * (cy + ry);
        const pz = 600 - 80 * (cz + rz);
        expect(xy.some((p, i) =>
          Math.hypot(p[0]! - px, p[1]! - py) < 1 && Math.hypot(xz[i]![0]! - px, xz[i]![1]! - pz) < 1
        )).toBe(true);
      }
    } finally {
      helper.dispose();
      world.dispose();
    }
  });
});
