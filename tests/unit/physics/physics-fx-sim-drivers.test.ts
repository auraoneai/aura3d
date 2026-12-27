import { describe, expect, it } from "vitest";
import { createAuraApp, effects, physics, primitives, scene } from "@aura3d/engine";
import { buildBrickWallSpec } from "@aura3d/engine/physics";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import { Collider, RigidBody, Shape } from "@aura3d/physics/solverless";
import {
  AURA_SIM_DRIVER,
  GpuSolverBinding,
  analyticColliders,
  collideFragments,
  collidePointSet,
  resolveCoupling,
  simDriverOf,
  writeFragmentMatrix,
  type AuraSimColliderWorld,
  type AuraSimFrameContext,
  type GpuSolverLike
} from "../../../packages/engine/src/agent-api/physics/simDrivers";

/**
 * Audit row 12: the physics-FX builders' solver state must reach the rendered node, stepped by the app loop, and
 * collide with the app's Rapier colliders. These tests drive the drivers with recording handles (the headless app has
 * no renderer resources) and through a real headless `createAuraApp` for the loop integration.
 */

const IDENTITY = { p: [0, 0, 0] as const, q: [0, 0, 0, 1] as const, s: 1, identity: true };

function staticWorld(entries: readonly { shape: ConstructorParameters<typeof Collider>[2]["shape"]; position?: readonly [number, number, number]; type?: "static" | "dynamic" }[]): AuraSimColliderWorld & { bodies: RigidBody[] } {
  const bodies: RigidBody[] = [];
  const colliders: Collider[] = [];
  entries.forEach((entry, index) => {
    const body = new RigidBody(index + 1, { type: entry.type ?? "static", position: entry.position ?? [0, 0, 0], mass: 1 });
    bodies.push(body);
    colliders.push(new Collider(index + 1, body.id, { shape: entry.shape }));
  });
  return { bodies, colliders: () => colliders, getBody: (id) => bodies.find((b) => b.id === id) };
}

interface Recorded { calls: { name: string; args: unknown[] }[] }
function recordingHandle(extra: Record<string, unknown> = {}): Recorded & Record<string, unknown> {
  const rec: Recorded & Record<string, unknown> = {
    calls: [],
    getWorldPosition: () => [0, 0, 0],
    getWorldQuaternion: () => [0, 0, 0, 1],
    getWorldScale: () => [1, 1, 1],
    ...extra
  };
  for (const name of ["updateAttribute", "setGeometry", "setInstanceMatrices", "write", "lease", "setDrawCount"]) {
    rec[name] = (...args: unknown[]) => { rec.calls.push({ name, args: args.map((a) => (a instanceof Float32Array ? a.slice() : a && typeof a === "object" && "array" in (a as object) ? { ...(a as object), array: ((a as { array: Float32Array }).array).slice() } : a)) }); };
  }
  rec.capacity = 100000;
  return rec;
}

function frame(handle: unknown, extra: Partial<AuraSimFrameContext> = {}, nodes: Record<string, unknown> = {}): AuraSimFrameContext & { warnings: string[] } {
  const warnings: string[] = [];
  return {
    dt: 1 / 60,
    handle: handle as never,
    nodes: { get: (id: string) => nodes[id] as never },
    world: undefined,
    backend: "webgl2",
    gpuDevice: undefined,
    warn: (code, message) => { warnings.push(`${code}: ${message}`); },
    warnings,
    ...extra
  };
}

describe("physics-FX builders attach a driver and a runtime id", () => {
  it("every builder node carries a driver under the global symbol and a runtime id; the symbol survives builder copies", () => {
    const nodes = [
      physics.particleFluids({ maxParticles: 32 }),
      physics.mpm({ particles: 64, cpuParticleCap: 64 }),
      physics.rope({ from: [0, 2, 0], to: [1, 2, 0], segments: 6, pinStart: true }),
      physics.destructible({ blocks: buildBrickWallSpec(2, 2) }),
      physics.gpuAvbd({ blocks: buildBrickWallSpec(2, 2) }),
      physics.deformable(null, { mode: "tearingCloth" }),
      effects.cloth({ segmentsX: 4, segmentsY: 4 })
    ];
    expect(AURA_SIM_DRIVER).toBe(Symbol.for("aura3d.physicsFx.simDriver"));
    for (const builder of nodes) {
      const json = toSceneNode(builder) as { runtime?: { id?: string } };
      expect(simDriverOf(json), JSON.stringify(json.runtime)).toBeDefined();
      expect(json.runtime?.id).toMatch(/^aura-sim-/);
      // `.position()` returns a copy: the driver must ride along.
      expect(simDriverOf(toSceneNode(builder.position(1, 2, 3)))).toBe(simDriverOf(json));
      // An explicit runtime id replaces the default one and keeps the driver.
      expect(simDriverOf(toSceneNode(builder.runtime({ id: "mine" })))).toBe(simDriverOf(json));
    }
  });

  it("particle sims are round attenuated point streams with per-particle colour; meshes opt out of culling", () => {
    const water = toSceneNode(physics.particleFluids({ maxParticles: 50 })) as unknown as { kind: string; stream: { capacity: number; colors: string }; round: boolean; sizeAttenuation: boolean };
    expect(water.kind).toBe("points");
    expect(water.stream).toMatchObject({ capacity: 50, colors: "f32x4" });
    expect(water.round).toBe(true);
    expect(water.sizeAttenuation).toBe(true);
    const mpm = toSceneNode(physics.mpm({ particles: 500, cpuParticleCap: 100 })) as unknown as { stream: { capacity: number } };
    expect(mpm.stream.capacity).toBe(500); // GPU capacity, CPU draws at most cpuParticleCap.
    expect((effects.cloth().toJSON() as { frustumCulled?: boolean }).frustumCulled).toBe(false);
    const wall = physics.destructible({ blocks: buildBrickWallSpec(3, 2) }).toJSON();
    expect(wall.kind).toBe("group");
    const batch = wall.children[0] as unknown as { instances: unknown[]; runtime: { id: string } };
    expect(batch.instances).toHaveLength(6);
    expect(batch.runtime.id).toMatch(/-brick$/);
  });
});

describe("drivers publish solver state to the node", () => {
  it("fluid: auto-steps, then writes positions + speed colours to the point stream", () => {
    const water = physics.particleFluids({ maxParticles: 64, bounds: { min: [-1, 0, -1], max: [1, 3, 1] } });
    water.emitBlock([0, 2, 0], [3, 3, 3]);
    const handle = recordingHandle();
    const driver = simDriverOf(toSceneNode(water))!;
    const y0 = water.solver.positions[1]!;
    for (let i = 0; i < 30; i++) driver.frame(frame(handle));
    expect(water.solver.positions[1]!).toBeLessThan(y0);
    const writes = handle.calls.filter((c) => c.name === "write");
    expect(writes.length).toBe(30);
    const [positions, options] = writes.at(-1)!.args as [Float32Array, { count: number; colors: Float32Array }];
    expect(options.count).toBe(27);
    expect(positions[1]).toBeCloseTo(water.solver.positions[1]!, 6);
    expect(options.colors.length).toBe(27 * 4);
    expect(options.colors[3]).toBe(1);
  });

  it("mpm: mixed materials keep their own colours in one node", () => {
    const bed = physics.mpm({ material: "snow", color: "#ff0000", particles: 64, cpuParticleCap: 64, gridResolution: 16, gravity: [0, 0, 0] });
    bed.emitBlock([-0.5, 1, 0], [2, 2, 2]);
    bed.emitBlock([0.5, 1, 0], [2, 2, 2], undefined, undefined, "mud");
    const handle = recordingHandle();
    simDriverOf(toSceneNode(bed))!.frame(frame(handle));
    const [, { colors }] = handle.calls.filter((c) => c.name === "write").at(-1)!.args as [Float32Array, { colors: Float32Array }];
    const [snow, mud] = [Array.from(colors.subarray(0, 3)), Array.from(colors.subarray(8 * 4, 8 * 4 + 3))];
    expect(snow[0]).toBeCloseTo(1, 2);
    expect(snow[1]).toBeLessThan(0.05);
    expect(mud[0]).toBeLessThan(0.3);
    expect(mud[1]).toBeGreaterThan(0.02);
  });

  it("a manual step during the frame replaces the automatic one (no double stepping)", () => {
    const water = physics.particleFluids({ maxParticles: 8 });
    water.emitBlock([0, 2, 0], [2, 1, 1]);
    const driver = simDriverOf(toSceneNode(water))!;
    const handle = recordingHandle();
    water.step(1 / 60);
    const t1 = water.solver.time;
    driver.frame(frame(handle));
    expect(water.solver.time).toBeCloseTo(t1, 9);
    driver.frame(frame(handle));
    expect(water.solver.time).toBeGreaterThan(t1);
  });

  it("autoStep: false never steps from the loop but still publishes manual steps", () => {
    const water = physics.particleFluids({ maxParticles: 8, autoStep: false });
    water.emitBlock([0, 2, 0], [2, 1, 1]);
    const driver = simDriverOf(toSceneNode(water))!;
    const handle = recordingHandle();
    driver.frame(frame(handle));
    driver.frame(frame(handle));
    expect(water.solver.time).toBe(0);
    water.step(1 / 60);
    driver.frame(frame(handle));
    expect(handle.calls.filter((c) => c.name === "write")).toHaveLength(2); // first publish + after manual step
  });

  it("cloth: position + normal attribute updates each frame, vertex count unchanged, no setGeometry", () => {
    const cloth = effects.cloth({ preset: "flag", segmentsX: 6, segmentsY: 4, wind: [6, 0, 2] });
    const handle = recordingHandle();
    const driver = simDriverOf(toSceneNode(cloth))!;
    const rest = cloth.simulation.positions.slice();
    for (let i = 0; i < 20; i++) driver.frame(frame(handle));
    const updates = handle.calls.filter((c) => c.name === "updateAttribute");
    expect(updates.map((c) => c.args[0])).toContain("position");
    expect(updates.map((c) => c.args[0])).toContain("normal");
    expect(handle.calls.some((c) => c.name === "setGeometry")).toBe(false);
    const last = updates.filter((c) => c.args[0] === "position").at(-1)!.args[1] as { array: Float32Array };
    expect(last.array.length).toBe(rest.length);
    let moved = 0;
    for (let i = 0; i < rest.length; i++) moved = Math.max(moved, Math.abs(last.array[i]! - rest[i]!));
    expect(moved).toBeGreaterThan(0.01);
  });

  it("rope: tube re-skinned every frame; a snap publishes a new topology with setGeometry", () => {
    const rope = physics.rope({ from: [-1, 2, 0], to: [1, 2, 0], segments: 10, pinStart: true, pinEnd: true, breakForce: 1e9 });
    const handle = recordingHandle();
    const driver = simDriverOf(toSceneNode(rope))!;
    for (let i = 0; i < 10; i++) driver.frame(frame(handle));
    expect(handle.calls.filter((c) => c.name === "updateAttribute").length).toBeGreaterThanOrEqual(20);
    expect(handle.calls.some((c) => c.name === "setGeometry")).toBe(false);
    // The middle node sags under gravity.
    expect(rope.rope.getNodePosition(5)[1]).toBeLessThan(2);
    // Snap a segment: the tube splits into two chains.
    (rope.rope.segmentIntact as Uint8Array)[4] = 0;
    driver.frame(frame(handle));
    expect(handle.calls.filter((c) => c.name === "setGeometry")).toHaveLength(1);
    expect(rope.currentTubeGeometry.chainCount).toBe(2);
  });

  it("destructible: every fragment pose goes to its batch with setInstanceMatrices; explosion makes fragments move", () => {
    const wall = physics.destructible({ material: "brick", blocks: buildBrickWallSpec(3, 3, { staticBase: true }), breakThreshold: 0.2 });
    const json = wall.toJSON();
    const batchId = (json.children[0] as unknown as { runtime: { id: string } }).runtime.id;
    const batch = recordingHandle();
    const root = recordingHandle();
    const driver = simDriverOf(json)!;
    driver.frame(frame(root, {}, { [batchId]: batch }));
    wall.applyExplosion([0, 0.5, 0.4], 2, 40);
    for (let i = 0; i < 30; i++) driver.frame(frame(root, {}, { [batchId]: batch }));
    const writes = batch.calls.filter((c) => c.name === "setInstanceMatrices");
    expect(writes.length).toBe(31);
    const first = writes[0]!.args[0] as Float32Array, last = writes.at(-1)!.args[0] as Float32Array;
    expect(writes.at(-1)!.args[1]).toBe(wall.solver.bodies.length);
    let moved = 0;
    for (let i = 12; i < first.length; i += 16) moved = Math.max(moved, Math.hypot(last[i]! - first[i]!, last[i + 1]! - first[i + 1]!, last[i + 2]! - first[i + 2]!));
    expect(moved).toBeGreaterThan(0.05);
  });

  it("writeFragmentMatrix encodes T·R·S of a unit box", () => {
    const out = new Float32Array(16);
    const s = Math.SQRT1_2;
    writeFragmentMatrix({ isStatic: false, halfExtents: [1, 0.5, 0.25], position: [3, 4, 5], rotation: [0, 0, s, s], velocity: [0, 0, 0] }, out, 0);
    // 90° about z: x axis -> +y, scaled by 2.
    expect(out[0]).toBeCloseTo(0, 6); expect(out[1]).toBeCloseTo(2, 6);
    expect(out[4]).toBeCloseTo(-1, 6); expect(out[5]).toBeCloseTo(0, 6);
    expect(out[10]).toBeCloseTo(0.5, 6);
    expect([out[12], out[13], out[14], out[15]]).toEqual([3, 4, 5, 1]);
  });
});

describe("collision with Rapier colliders", () => {
  it("particles are pushed out of a static box and lose their inward velocity", () => {
    const world = staticWorld([{ shape: Shape.box(1, 0.5, 1), position: [0, 0, 0] }]);
    const positions = new Float32Array([0, 0.3, 0, 0, 2, 0]);
    const velocities = new Float32Array([0, -3, 0, 0, -3, 0]);
    const stats = collidePointSet({ positions, velocities, count: 2, radius: 0.05 }, world, IDENTITY, resolveCoupling(undefined, 0.01), 1 / 60);
    expect(stats.contacts).toBe(1);
    expect(positions[1]).toBeCloseTo(0.55, 5);
    expect(velocities[1]).toBeCloseTo(0, 6);
    expect(positions[4]).toBe(2); // untouched point
    expect(velocities[4]).toBe(-3);
  });

  it("respects the node transform (local positions under a translated, scaled node)", () => {
    const world = staticWorld([{ shape: Shape.box(1, 0.5, 1), position: [10, 0, 0] }]);
    const positions = new Float32Array([0, 0.1, 0]);
    collidePointSet({ positions, count: 1, radius: 0 }, world, { p: [10, 0, 0], q: [0, 0, 0, 1], s: 2, identity: false }, resolveCoupling(undefined, 0.01), 1 / 60);
    // World y = 0.2 inside the slab top (0.5): pushed to 0.5, local = 0.25.
    expect(positions[1]).toBeCloseTo(0.25, 5);
  });

  it("pinned points (inverse mass 0) are never moved; sensors and collide:false are ignored", () => {
    const world = staticWorld([{ shape: Shape.sphere(1) }]);
    const positions = new Float32Array([0, 0.5, 0]);
    collidePointSet({ positions, count: 1, radius: 0, inverseMass: new Float32Array([0]) }, world, IDENTITY, resolveCoupling(undefined, 1), 1 / 60);
    expect(positions[1]).toBe(0.5);
    collidePointSet({ positions, count: 1, radius: 0 }, world, IDENTITY, resolveCoupling({ collide: false }, 1), 1 / 60);
    expect(positions[1]).toBe(0.5);
  });

  it("two-way coupling pushes a dynamic body with the removed momentum", () => {
    const world = staticWorld([{ shape: Shape.sphere(0.5), position: [0, 0, 0], type: "dynamic" }]);
    const positions = new Float32Array([0, 0.4, 0]);
    const velocities = new Float32Array([0, -5, 0]);
    collidePointSet({ positions, velocities, count: 1, radius: 0 }, world, IDENTITY, resolveCoupling({ twoWay: true, particleMass: 0.2 }, 0.01), 1 / 60);
    expect(world.bodies[0]!.velocity[1]).toBeCloseTo(-1, 5); // 0.2 kg * 5 m/s / 1 kg
    // One-way by default.
    const world2 = staticWorld([{ shape: Shape.sphere(0.5), type: "dynamic" }]);
    collidePointSet({ positions: new Float32Array([0, 0.4, 0]), velocities: new Float32Array([0, -5, 0]), count: 1, radius: 0 }, world2, IDENTITY, resolveCoupling(undefined, 0.2), 1 / 60);
    expect(world2.bodies[0]!.velocity[1]).toBe(0);
  });

  it("verlet sims (cloth) correct previous positions so the point does not tunnel back", () => {
    const world = staticWorld([{ shape: Shape.plane([0, 1, 0], 0) }]);
    const positions = new Float32Array([0.3, -0.1, 0]);
    const previous = new Float32Array([0.2, 0.05, 0]);
    collidePointSet({ positions, previous, count: 1, radius: 0 }, world, IDENTITY, resolveCoupling(undefined, 0.01), 1 / 60);
    expect(positions[1]).toBeCloseTo(0, 6);
    // Tangential motion kept (x), normal motion removed (y).
    expect(positions[0]! - previous[0]!).toBeCloseTo(0.1, 6);
    expect(positions[1]! - previous[1]!).toBeCloseTo(0, 6);
  });

  it("fragments resting into a static slab are lifted out by the deepest corner", () => {
    const world = staticWorld([{ shape: Shape.box(5, 0.5, 5), position: [0, -0.5, 0] }]);
    const body = { isStatic: false, halfExtents: [0.5, 0.5, 0.5] as [number, number, number], position: [0, 0.3, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], velocity: [0, -2, 0] as [number, number, number] };
    const stats = collideFragments([body], world, IDENTITY, resolveCoupling(undefined, 1), 1 / 60);
    expect(stats.moved).toBe(1);
    expect(body.position[1]).toBeCloseTo(0.5, 5);
    expect(body.velocity[1]).toBeCloseTo(0, 6);
  });

  it("rope: a hose that swings onto a bar at 60 Hz stays whole and rests on it", () => {
    const rope = physics.rope({ from: [-2, 3, 0], to: [1.8, 3, 0], segments: 40, style: "hose", radius: 0.06, pinStart: true, pinEnd: false });
    const handle = recordingHandle();
    const driver = simDriverOf(toSceneNode(rope))!;
    const bar = staticWorld([{ shape: Shape.sphere(0.15), position: [0, 1.6, 0] }]);
    for (let i = 0; i < 240; i++) driver.frame(frame(handle, { world: bar }));
    expect(rope.rope.breakEvents).toHaveLength(0);
    let clearance = Infinity, over = -Infinity;
    for (let i = 0; i < rope.rope.nodeCount; i++) {
      const [x, y] = rope.rope.getNodePosition(i);
      clearance = Math.min(clearance, Math.hypot(x, y - 1.6));
      if (x > 0.1) over = Math.max(over, y);
    }
    expect(clearance).toBeGreaterThan(0.15);
    expect(over).toBeGreaterThan(0);
  });

  it("drivers collide with the world the app loop passes in (rope drapes over a static box)", () => {
    const rope = physics.rope({ from: [-1, 1, 0], to: [1, 1, 0], segments: 12, pinStart: true, pinEnd: true });
    const world = staticWorld([{ shape: Shape.box(0.3, 0.5, 0.5), position: [0, 0.4, 0] }]);
    const driver = simDriverOf(toSceneNode(rope))!;
    const handle = recordingHandle();
    for (let i = 0; i < 120; i++) driver.frame(frame(handle, { world }));
    const mid = rope.rope.getNodePosition(6);
    expect(mid[1]).toBeGreaterThan(0.9 - 0.05); // held up by the box top (0.9) instead of sagging through it
  });
});

describe("GPU solver binding", () => {
  function fakeSolver(attachResult: boolean): GpuSolverLike & { attached: unknown[]; budgets: unknown[]; dirty: number; backendValue: "webgpu" | "cpu"; landed: number } {
    const solver = {
      attached: [] as unknown[], budgets: [] as unknown[], dirty: 0, backendValue: "cpu" as "webgpu" | "cpu", landed: 0,
      get backend() { return solver.backendValue; },
      get gpuReadbacksLanded() { return solver.landed; },
      gpuFallbackReason: attachResult ? undefined : "device lacks mapAsync",
      attachWebGpuDevice(device: never) { solver.attached.push(device); if (attachResult) solver.backendValue = "webgpu"; return attachResult; },
      detachWebGpuDevice() { solver.backendValue = "cpu"; },
      markCpuStateDirty() { solver.dirty += 1; },
      setSolverBudget(budget: never) { solver.budgets.push(budget); }
    };
    return solver;
  }

  it("attaches the app's WebGPU device and gates CPU edits on landed readbacks", () => {
    const solver = fakeSolver(true);
    const binding = new GpuSolverBinding(solver, "physics.test", { substeps: 1 }, () => "cpu");
    const device = {};
    const warnings: string[] = [];
    binding.prepare(frame(recordingHandle(), { backend: "webgpu", gpuDevice: device }), (c) => warnings.push(c));
    expect(solver.attached).toEqual([device]);
    expect(binding.mode).toBe("webgpu");
    expect(warnings).toEqual([]);
    expect(solver.budgets).toEqual([]);
    expect(binding.allowCpuEdit()).toBe(false);
    solver.landed = 1;
    expect(binding.allowCpuEdit()).toBe(true);
    binding.afterCpuEdit();
    expect(solver.dirty).toBe(1);
    expect(binding.allowCpuEdit()).toBe(false);
  });

  it("WebGL2 runs the CPU solver at the lower budget with a PHYSICS_FX_CPU_FALLBACK diagnostic", () => {
    const solver = fakeSolver(true);
    const binding = new GpuSolverBinding(solver, "physics.test", { substeps: 1 }, () => "64 particles");
    const warnings: string[] = [];
    binding.prepare(frame(recordingHandle(), { backend: "webgl2" }), (c, m) => warnings.push(`${c} ${m}`));
    expect(solver.attached).toEqual([]);
    expect(solver.budgets).toEqual([{ substeps: 1 }]);
    expect(warnings[0]).toMatch(/^PHYSICS_FX_CPU_FALLBACK .*64 particles/);
    expect(binding.allowCpuEdit()).toBe(true);
  });

  it("a device the solver cannot use falls back with PHYSICS_FX_GPU_FALLBACK and the solver's reason", () => {
    const solver = fakeSolver(false);
    const binding = new GpuSolverBinding(solver, "physics.test", { substeps: 1 }, () => "cpu");
    const warnings: string[] = [];
    const ctx = frame(recordingHandle(), { backend: "webgpu", gpuDevice: {} });
    binding.prepare(ctx, (c, m) => warnings.push(`${c} ${m}`));
    binding.prepare(ctx, (c, m) => warnings.push(`${c} ${m}`));
    expect(solver.attached).toHaveLength(1); // not retried every frame
    expect(warnings[0]).toMatch(/^PHYSICS_FX_GPU_FALLBACK .*mapAsync/);
    expect(solver.budgets).toHaveLength(1);
  });

  it("a solver that drops off the GPU mid-run is reported and runs on the CPU budget", () => {
    const solver = fakeSolver(true);
    const binding = new GpuSolverBinding(solver, "physics.test", { substeps: 1 }, () => "cpu");
    const warnings: string[] = [];
    const ctx = frame(recordingHandle(), { backend: "webgpu", gpuDevice: {} });
    binding.prepare(ctx, (c) => warnings.push(c));
    solver.backendValue = "cpu";
    binding.prepare(ctx, (c) => warnings.push(c));
    expect(warnings).toEqual(["PHYSICS_FX_GPU_FALLBACK"]);
    expect(solver.budgets).toHaveLength(1);
  });

  it("gives a solver its own budget back when the device arrives after a CPU frame", () => {
    const solver = { ...fakeSolver(true), solverBudget: { substeps: 32, particleCap: 4096 } as Record<string, number> };
    Object.defineProperty(solver, "backend", { get: () => solver.backendValue });
    solver.attachWebGpuDevice = () => { solver.backendValue = "webgpu"; return true; };
    solver.setSolverBudget = (budget: never) => { solver.solverBudget = { ...solver.solverBudget, ...(budget as Record<string, number>) }; };
    const binding = new GpuSolverBinding(solver, "physics.test", { substeps: 2 }, () => "cpu");
    const early = frame(recordingHandle(), { backend: "webgpu" });
    binding.prepare(early, () => undefined);
    expect(solver.solverBudget).toEqual({ substeps: 2, particleCap: 4096 });
    binding.prepare(frame(recordingHandle(), { backend: "webgpu", gpuDevice: {} }), () => undefined);
    expect(solver.solverBudget).toEqual({ substeps: 32, particleCap: 4096 });

    // A budget the app set while waiting is the app's choice.
    solver.backendValue = "cpu";
    const waiting = new GpuSolverBinding(solver, "physics.test", { substeps: 2 }, () => "cpu");
    waiting.prepare(early, () => undefined);
    solver.setSolverBudget({ substeps: 6 } as never);
    waiting.prepare(frame(recordingHandle(), { backend: "webgpu", gpuDevice: {} }), () => undefined);
    expect(solver.solverBudget.substeps).toBe(6);
  });

  it("physics.mpm keeps its automatic substep ceiling when the device is late", () => {
    const bed = physics.mpm({ particles: 64, cpuParticleCap: 64, gridResolution: 16, substeps: "auto" });
    const driver = simDriverOf(toSceneNode(bed))!;
    expect(bed.solver.solverBudget.substeps).toBe(32);
    driver.frame(frame(recordingHandle(), { backend: "webgpu" }));
    expect(bed.solver.solverBudget.substeps).toBe(2);
    let attached = false;
    Object.defineProperty(bed.solver, "backend", { get: () => (attached ? "webgpu" : "cpu") });
    bed.solver.attachWebGpuDevice = () => { attached = true; return true; };
    driver.frame(frame(recordingHandle(), { backend: "webgpu", gpuDevice: {} }));
    expect(bed.solver.solverBudget.substeps).toBe(32);
  });

  it("real gpuAvbd / mpm / deformable drivers report the CPU fallback on WebGL2", () => {
    for (const builder of [physics.gpuAvbd({ blocks: buildBrickWallSpec(2, 1) }), physics.mpm({ particles: 32, cpuParticleCap: 32 }), physics.deformable(null, { mode: "softbody" })]) {
      const json = toSceneNode(builder) as { runtime: { id: string }; children?: { runtime: { id: string } }[] };
      const nodes: Record<string, unknown> = {};
      for (const child of json.children ?? []) nodes[child.runtime.id] = recordingHandle();
      const ctx = frame(recordingHandle(), {}, nodes);
      simDriverOf(json)!.frame(ctx);
      expect(ctx.warnings.some((w) => w.startsWith("PHYSICS_FX_CPU_FALLBACK")), json.runtime.id).toBe(true);
    }
  });
});

describe("app loop integration (headless createAuraApp)", () => {
  it("app.step advances every mounted sim without any onFrame code", async () => {
    const water = physics.particleFluids({ maxParticles: 64, bounds: { min: [-1, 0, -1], max: [1, 2, 1] } });
    water.emitBlock([0, 1.2, 0], [3, 3, 3]);
    const cloth = effects.cloth({ preset: "flag", segmentsX: 4, segmentsY: 4, wind: [4, 0, 0] });
    const rope = physics.rope({ from: [3, 2, 0], to: [4, 2, 0], segments: 6, pinStart: true, pinEnd: true });
    const wall = physics.destructible({ blocks: buildBrickWallSpec(2, 2), position: [6, 0, 0] });
    const app = createAuraApp(undefined as never, { scene: scene().add(water).add(cloth).add(rope).add(wall) });
    await app.ready();
    const t = [water.solver.time, cloth.simulation.time, rope.rope.getNodePosition(3)[1]];
    app.step(1 / 60);
    app.step(1 / 60);
    expect(water.solver.time).toBeGreaterThan(t[0]!);
    expect(cloth.simulation.time).toBeGreaterThan(t[1]!);
    expect(rope.rope.getNodePosition(3)[1]).toBeLessThan(t[2]!);
    expect(app.diagnostics().errors.filter((e) => /PHYSICS_FX/.test(e))).toEqual([]);
    app.dispose();
  });

  it("onFrame + builder.step() keeps working without double stepping", async () => {
    const cloth = effects.cloth({ segmentsX: 4, segmentsY: 4 });
    const app = createAuraApp(undefined as never, { scene: scene().add(cloth) });
    await app.ready();
    let calls = 0;
    app.onFrame(({ dt }) => { calls += 1; cloth.step(dt); });
    const before = cloth.simulation.time;
    app.step(1 / 60);
    app.step(1 / 60);
    expect(calls).toBe(2);
    expect(cloth.simulation.time - before).toBeCloseTo(2 / 60, 6);
    app.dispose();
  });

  it("sims collide with the app's declared static Rapier colliders", async () => {
    const water = physics.particleFluids({ maxParticles: 64, bounds: { min: [-1, -1, -1], max: [1, 3, 1] }, gravity: [0, -9.81, 0] });
    water.emitBlock([0, 1, 0], [3, 2, 3]);
    const app = createAuraApp(undefined as never, {
      scene: scene()
        .add(primitives.box({ name: "shelf", size: [4, 0.2, 4] }).position(0, 0.2, 0).physics({ type: "static", shape: "box", halfExtents: [2, 0.1, 2] }))
        .add(water)
    });
    await app.ready();
    await app.physics.ready?.();
    for (let i = 0; i < 90; i++) app.advance(1 / 60);
    let minY = Infinity;
    for (let i = 0; i < water.solver.count; i++) minY = Math.min(minY, water.solver.positions[i * 3 + 1]!);
    // Without the shelf collider the fluid would rest on its bounds floor (-1); the shelf top is at 0.3.
    expect(minY).toBeGreaterThan(0.25);
    app.dispose();
  });

  it("scenes without physics-FX nodes produce no sim drivers (regression)", async () => {
    const app = createAuraApp(undefined as never, { scene: scene().add(primitives.box({ name: "b" })) });
    await app.ready();
    app.step(1 / 60);
    expect(app.diagnostics().warnings.filter((w) => /PHYSICS_FX/.test(w))).toEqual([]);
    app.dispose();
  });
});

describe("analytic colliders for GPU contact", () => {
  it("moves spheres, boxes and capsules into the sim's space and refuses shapes without a closed form", () => {
    const world = staticWorld([
      { shape: Shape.sphere(0.7), position: [2, 1.2, 0.2] },
      { shape: Shape.box(1, 0.5, 2), position: [0, 0, 0] }
    ]);
    const half = Math.SQRT1_2;
    const list = analyticColliders(world, { p: [1, 0, 0], q: [0, half, 0, half], s: 2, identity: false }, 16)!;
    expect(list.map((c) => c.shape)).toEqual(["sphere", "box"]);
    expect(list[0]!.dimensions[0]).toBeCloseTo(0.35, 6);
    // World +X from the node is -(-Z) in a node turned 90 degrees about Y.
    expect(list[0]!.position[0]).toBeCloseTo(-0.1, 6);
    expect(list[0]!.position[1]).toBeCloseTo(0.6, 6);
    expect(list[0]!.position[2]).toBeCloseTo(0.5, 6);
    expect(Math.hypot(...list[1]!.rotation)).toBeCloseTo(1, 6);
    expect(analyticColliders(world, IDENTITY, 1)).toBeUndefined();
  });
});
