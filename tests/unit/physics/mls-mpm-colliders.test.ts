/**
 * MLS-MPM colliders: contact and Coulomb friction inside the solver, the split of the app's Rapier colliders into the
 * ones the solver resolves and the rest, and the driver that chooses between the solver and the particle pass.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { physics } from "@aura3d/engine";
import { Collider, RigidBody, Shape } from "@aura3d/physics/solverless";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import {
  simDriverOf,
  splitAnalyticColliders,
  type AuraSimColliderWorld,
  type AuraSimCouplingOptions,
  type AuraSimFrameContext
} from "../../../packages/engine/src/agent-api/physics/simDrivers";
import {
  MLS_MPM_MAX_COLLIDERS,
  MlsMpmSolver,
  type MlsMpmCollider
} from "../../../packages/physics/src/gpu/MlsMpmContinuum.js";

type Vec3 = readonly [number, number, number];
const BOUNDS = { min: [-1, 0, -1] as Vec3, max: [1, 2, 1] as Vec3 };
const IDENTITY = { p: [0, 0, 0] as Vec3, q: [0, 0, 0, 1] as const, s: 1, identity: true };
const UPRIGHT = [0, 0, 0, 1] as const;

function sandbox(options: ConstructorParameters<typeof MlsMpmSolver>[0] = {}): MlsMpmSolver {
  return new MlsMpmSolver({ material: "sand", particles: 2000, gridResolution: 20, bounds: BOUNDS, ...options });
}

function meanVelocity(solver: MlsMpmSolver, near?: (x: number, y: number, z: number) => boolean): [number, number, number] {
  const sum: [number, number, number] = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < solver.count; i++) {
    const [x, y, z] = solver.positions.subarray(i * 3, i * 3 + 3);
    if (near && !near(x!, y!, z!)) continue;
    n += 1;
    for (let c = 0; c < 3; c++) sum[c] = sum[c]! + solver.velocities[i * 3 + c]!;
  }
  expect(n).toBeGreaterThan(0);
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}

describe("MlsMpmSolver.setColliders", () => {
  it("reproduces the solver from before colliders bit for bit when none are set", () => {
    // SHA-256 prefixes of positions, velocities and Jp, recorded from the solver at 0df03a4d3a.
    const expected = {
      snow: "95612cecdbd48032d5ca6712",
      sand: "a50537bc9b27bbc6c743d444",
      jelly: "80c5a9b855fd45b523aebf0a",
      ink: "1c50a3f70ac6be08453551f4",
      mud: "9061def9161ffccf89fb8a66"
    } as const;
    for (const material of ["snow", "sand", "jelly", "ink", "mud"] as const) {
      const solver = new MlsMpmSolver({ material, particles: 512, gridResolution: 16, bounds: BOUNDS });
      solver.setColliders([]);
      solver.emitBlock([0.1, 0.5, -0.05], [6, 8, 6], 0.07, [0.8, -1, 0.3]);
      solver.emitSphere([-0.4, 1.3, 0.2], 0.2, 0.07);
      expect(solver.count).toBe(381);
      for (let i = 0; i < 40; i++) solver.step(1 / 60);
      const hash = createHash("sha256");
      for (const state of [solver.positions.subarray(0, 381 * 3), solver.velocities.subarray(0, 381 * 3), solver.jp.subarray(0, 381)]) {
        hash.update(new Uint8Array(state.buffer, state.byteOffset, state.byteLength));
      }
      expect(hash.digest("hex").slice(0, 24), material).toBe(expected[material]);
    }
  });

  it("keeps every particle out of a static, rotated box", () => {
    const half: Vec3 = [0.3, 0.25, 0.3], angle = 0.5;
    const solver = sandbox();
    solver.setColliders([{ shape: "box", position: [0, 0.4, 0], rotation: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], dimensions: half }]);
    solver.emitBlock([0, 1.2, 0], [10, 8, 10], 0.05);
    let touched = 0;
    for (let s = 0; s < 90; s++) {
      solver.step(1 / 60);
      for (let i = 0; i < solver.count; i++) {
        const x = solver.positions[i * 3]!, y = solver.positions[i * 3 + 1]! - 0.4, z = solver.positions[i * 3 + 2]!;
        const depth = Math.max(Math.abs(x * Math.cos(angle) + y * Math.sin(angle)) - half[0], Math.abs(y * Math.cos(angle) - x * Math.sin(angle)) - half[1], Math.abs(z) - half[2]);
        if (depth < -1e-5) throw new Error(`particle ${i} is ${-depth} inside the box at step ${s}`);
        if (depth < 1e-3) touched += 1;
      }
    }
    expect(touched).toBeGreaterThan(0);
  });

  it("a moving sphere drags sand along, and a frictionless one drags less", () => {
    const drag = (friction: number): number => {
      const solver = sandbox({ particles: 2200 });
      solver.emitBlock([0, 0.2, 0], [22, 7, 14], 0.05);
      for (let s = 0; s < 10; s++) solver.step(1 / 60);
      const before = solver.positions.slice();
      const speed = 1.5;
      for (let s = 0; s < 24; s++) {
        // Half buried in the bed, whose top is at 0.3 m.
        solver.setColliders([{ shape: "sphere", position: [-0.3 + (speed * s) / 60, 0.25, 0], rotation: UPRIGHT, dimensions: [0.2, 0, 0], linearVelocity: [speed, 0, 0], friction }]);
        solver.step(1 / 60);
      }
      let moved = 0;
      for (let i = 0; i < solver.count; i++) moved += solver.positions[i * 3]! - before[i * 3]!;
      return moved / solver.count;
    };
    const rough = drag(1), smooth = drag(0);
    expect(smooth).toBeGreaterThan(0.03);
    expect(rough).toBeGreaterThan(smooth * 1.3);
  });

  it("a spinning capsule throws sand along its surface direction", () => {
    const spin = (rate: number): number => {
      const solver = sandbox();
      solver.emitBlock([0, 0.75, 0], [8, 4, 8], 0.05);
      // The capsule's axis lies along z; turning about +z moves its top towards -x.
      solver.setColliders([{ shape: "capsule", position: [0, 0.4, 0], rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], dimensions: [0.2, 0.4, 0], angularVelocity: [0, 0, rate], friction: 1 }]);
      for (let s = 0; s < 15; s++) solver.step(1 / 60);
      return meanVelocity(solver, (_x, y) => y > 0.4)[0];
    };
    expect(spin(10)).toBeLessThan(-0.2);
    expect(spin(-10)).toBeGreaterThan(0.2);
    expect(Math.abs(spin(0))).toBeLessThan(0.1);
  });

  it("validates its input, keeps the previous list on error, and takes unnormalised rotations", () => {
    const good: MlsMpmCollider = { shape: "box", position: [0, 0.5, 0], rotation: [0, 0, 0, 2], dimensions: [0.3, 0.3, 0.3] };
    const solver = sandbox();
    solver.setColliders([good]);
    const bad: Partial<MlsMpmCollider>[] = [
      { shape: "cone" as "box" },
      { position: [0, Number.NaN, 0] },
      { rotation: [0, 0, 0, 0] },
      { rotation: [0, 0, Infinity, 1] },
      { dimensions: [0.3, 0, 0.3] },
      { shape: "sphere", dimensions: [-1, 0, 0] },
      { shape: "capsule", dimensions: [0.2, 0, 0] },
      { linearVelocity: [0, Infinity, 0] },
      { angularVelocity: [Number.NaN, 0, 0] },
      { friction: -0.1 },
      { friction: Number.NaN }
    ];
    for (const change of bad) expect(() => solver.setColliders([{ ...good, ...change }]), JSON.stringify(change)).toThrow(RangeError);
    expect(() => solver.setColliders(Array.from({ length: MLS_MPM_MAX_COLLIDERS + 1 }, () => good))).toThrow(RangeError);
    solver.setColliders(Array.from({ length: MLS_MPM_MAX_COLLIDERS }, () => good));
    solver.setColliders([good]);
    expect(() => solver.setColliders([good, { ...good, friction: -1 }])).toThrow(RangeError);

    solver.addParticle(0, 0.75, 0);
    solver.step(1 / 60);
    expect(solver.positions[1]).toBeCloseTo(0.8, 5); // the surviving unit box still pushes it out through the top
  });
});

interface Entry { shape: ConstructorParameters<typeof Collider>[2]["shape"]; position?: Vec3; type?: "static" | "dynamic" | "kinematic"; velocity?: Vec3; angularVelocity?: Vec3; friction?: number; sensor?: boolean }
function worldOf(entries: readonly Entry[]): AuraSimColliderWorld & { bodies: RigidBody[] } {
  const bodies = entries.map((e, i) => new RigidBody(i + 1, { type: e.type ?? "static", position: e.position ?? [0, 0, 0], velocity: e.velocity, angularVelocity: e.angularVelocity }));
  const colliders = entries.map((e, i) => new Collider(i + 1, i + 1, { shape: e.shape, sensor: e.sensor, material: { friction: e.friction ?? 0.5 } }));
  return { bodies, colliders: () => colliders, getBody: (id) => bodies.find((b) => b.id === id) };
}
const triangle = (y: number) => Shape.mesh([[-1, y, -1], [1, y, -1], [0, y, 1]], [0, 1, 2]);

describe("splitAnalyticColliders", () => {
  it("ignores sensors and far colliders, and reports a near mesh as incomplete", () => {
    const near = { shape: Shape.sphere(0.2), position: [0, 0.5, 0] as Vec3 };
    const far = splitAnalyticColliders(worldOf([near, { shape: triangle(0), position: [0, -5, 0] }, { shape: triangle(1), sensor: true }]), IDENTITY, 16, BOUNDS);
    expect(far.complete).toBe(true);
    expect(far.analytic.map((c) => c.shape)).toEqual(["sphere"]);
    const close = splitAnalyticColliders(worldOf([{ shape: triangle(1) }, near]), IDENTITY, 16, BOUNDS);
    expect(close.complete).toBe(false);
    expect(close.analytic.map((c) => c.shape)).toEqual(["sphere"]);
    const crowded = splitAnalyticColliders(worldOf(Array.from({ length: 5 }, () => near)), IDENTITY, 4, BOUNDS);
    expect(crowded.complete).toBe(false);
    expect(crowded.analytic).toHaveLength(4);
    expect(splitAnalyticColliders(undefined, IDENTITY, 4, BOUNDS)).toEqual({ analytic: [], complete: true });
  });

  it("carries velocity and friction into the space of a moved, turned and scaled node", () => {
    const world = worldOf([
      { shape: Shape.sphere(0.4), position: [10, 1, 0], type: "dynamic", velocity: [2, 0, 0], angularVelocity: [0, 0, 3], friction: 0.9 },
      { shape: Shape.sphere(0.4), position: [10, 1, 0], type: "kinematic", velocity: [9, 9, 9] },
      { shape: Shape.sphere(0.4), position: [0, 1, 0] }
    ]);
    const node = { p: [10, 0, 0] as Vec3, q: [0, Math.SQRT1_2, 0, Math.SQRT1_2] as const, s: 2, identity: false };
    const { analytic, complete } = splitAnalyticColliders(world, node, 16, BOUNDS, () => ({ linear: [0, 4, 0], angular: [0, 1, 0] }));
    expect(complete).toBe(true);
    expect(analytic).toHaveLength(2); // the static sphere at the origin is outside the moved domain
    const [dynamic, kinematic] = analytic;
    expect(dynamic!.friction).toBe(0.9);
    // World +x is local +z for a node turned 90 degrees about y; lengths halve, angles do not.
    [0, 0, 1].forEach((v, c) => expect(dynamic!.linearVelocity[c]).toBeCloseTo(v, 6));
    [-3, 0, 0].forEach((v, c) => expect(dynamic!.angularVelocity[c]).toBeCloseTo(v, 6));
    [0, 2, 0].forEach((v, c) => expect(kinematic!.linearVelocity[c]).toBeCloseTo(v, 6));
    [0, 1, 0].forEach((v, c) => expect(kinematic!.angularVelocity[c]).toBeCloseTo(v, 6));
  });
});

function mountedMpm(world: AuraSimColliderWorld, coupling?: AuraSimCouplingOptions) {
  const mpm = physics.mpm({ material: "sand", particles: 1500, cpuParticleCap: 1500, gridResolution: 16, bounds: BOUNDS, ...(coupling ? { coupling } : {}) });
  const received: (readonly MlsMpmCollider[])[] = [];
  const setColliders = mpm.solver.setColliders.bind(mpm.solver);
  mpm.solver.setColliders = (colliders) => { received.push(colliders); setColliders(colliders); };
  const handle = {
    getWorldPosition: () => [0, 0, 0], getWorldQuaternion: () => [0, 0, 0, 1], getWorldScale: () => [1, 1, 1],
    capacity: 1500, write: () => {}, lease: () => {}, setDrawCount: () => {}
  };
  const driver = simDriverOf(toSceneNode(mpm))!;
  const frame = () => driver.frame({ dt: 1 / 60, handle: handle as never, nodes: { get: () => undefined }, world, backend: "webgl2", gpuDevice: undefined, warn: () => {} } satisfies AuraSimFrameContext);
  return { mpm, received, frame, collision: () => mpm.driver.lastCollision };
}

describe("MPM driver", () => {
  it("lets the solver resolve analytic colliders and skips the particle pass", () => {
    const { mpm, received, frame, collision } = mountedMpm(worldOf([{ shape: Shape.sphere(0.3), position: [0, 0.4, 0], friction: 0.8 }]));
    mpm.emitBlock([0, 1, 0], [6, 6, 6], 0.06);
    for (let i = 0; i < 40; i++) frame();
    expect(received.at(-1)).toHaveLength(1);
    expect(received.at(-1)![0]).toMatchObject({ shape: "sphere", friction: 0.8 });
    expect(collision()).toEqual({ colliders: 1, contacts: 0 });
    // Same clearance to the surface as the particle pass: 0.3 grid cells.
    const clearance = 0.3 + mpm.solver.dx * 0.3;
    let closest = Infinity;
    for (let i = 0; i < mpm.solver.count; i++) {
      const [x, y, z] = mpm.solver.positions.subarray(i * 3, i * 3 + 3);
      closest = Math.min(closest, Math.hypot(x!, y! - 0.4, z!));
    }
    expect(closest).toBeGreaterThan(clearance - 1e-5);
    expect(closest).toBeLessThan(clearance + mpm.solver.dx);
  });

  it("keeps the particle pass for meshes, and for two-way coupling, which gives the solver no colliders", () => {
    const mesh = mountedMpm(worldOf([{ shape: Shape.sphere(0.3), position: [0, 0.4, 0] }, { shape: triangle(0.6) }]));
    mesh.mpm.emitBlock([0, 0.63, 0], [4, 1, 4], 0.06);
    mesh.frame();
    expect(mesh.received.at(-1)).toHaveLength(1);
    expect(mesh.collision().contacts).toBeGreaterThan(0);

    const world = worldOf([{ shape: Shape.sphere(0.3), position: [0, 0.4, 0], type: "dynamic" }]);
    const twoWay = mountedMpm(world, { twoWay: true, particleMass: 0.05 });
    twoWay.mpm.emitBlock([0, 0.68, 0], [4, 2, 4], 0.06, [0, -3, 0]);
    twoWay.frame();
    expect(twoWay.received.at(-1)).toHaveLength(0);
    expect(world.bodies[0]!.velocity[1]).toBeLessThan(0);

    const off = mountedMpm(worldOf([{ shape: Shape.sphere(0.3), position: [0, 0.4, 0] }]), { collide: false });
    off.mpm.emitBlock([0, 0.6, 0], [2, 2, 2], 0.06);
    off.frame();
    expect(off.received.at(-1)).toHaveLength(0);
  });

  it("derives kinematic velocity from the pose change, with none on the first frame or after a teleport", () => {
    const world = worldOf([{ shape: Shape.box(0.2, 0.2, 0.2), position: [-0.5, 0.5, 0], type: "kinematic" }]);
    const body = world.bodies[0]!;
    const { mpm, received, frame } = mountedMpm(world);
    mpm.emitBlock([0, 0.3, 0], [2, 2, 2], 0.06);
    frame();
    expect(received.at(-1)![0]!.linearVelocity).toEqual([0, 0, 0]);
    body.setPosition([-0.45, 0.5, 0]);
    body.setRotation([0, 0, Math.sin(0.05), Math.cos(0.05)]);
    frame();
    expect(received.at(-1)![0]!.linearVelocity![0]).toBeCloseTo(3, 5);
    expect(received.at(-1)![0]!.angularVelocity![2]).toBeCloseTo(6, 5);
    frame(); // it stopped
    expect(received.at(-1)![0]!.linearVelocity![0]).toBe(0);
    body.setPosition([-9, 0.5, 0]);
    frame();
    expect(received.at(-1)).toHaveLength(0); // outside the domain
    body.setPosition([0, 0.3, 0]); // a jump longer than the domain, into the middle of the sand
    frame();
    expect(received.at(-1)![0]!.linearVelocity).toEqual([0, 0, 0]);
    expect(received.at(-1)![0]!.angularVelocity).toEqual([0, 0, 0]);
    for (const v of meanVelocity(mpm.solver)) expect(Math.abs(v)).toBeLessThan(2);
  });
});
