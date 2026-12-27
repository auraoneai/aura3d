import { describe, expect, it } from "vitest";
import { physics } from "@aura3d/engine";
import {
  PbfFluidSolver,
  WHITEWATER_BUBBLE,
  WHITEWATER_FOAM,
  WHITEWATER_SPRAY,
  WhitewaterSolver,
  type WhitewaterOptions,
  type WhitewaterSource
} from "@aura3d/physics/solverless";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import { simDriverOf, type AuraSimFrameContext } from "../../../packages/engine/src/agent-api/physics/simDrivers";

const DT = 1 / 60;

/** Two blocks of water thrown at each other. */
function splash(): PbfFluidSolver {
  const fluid = new PbfFluidSolver({ maxParticles: 512, smoothingRadius: 0.2, bounds: { min: [-1.5, 0, -0.5], max: [1.5, 2, 0.5] } });
  fluid.emitBlock([-0.6, 0.6, 0], [8, 8, 4]);
  fluid.emitBlock([0.6, 0.6, 0], [8, 8, 4]);
  for (let i = 0; i < fluid.count; i++) fluid.velocities[i * 3] = i < fluid.count / 2 ? 6 : -6;
  return fluid;
}

function runSplash(options: WhitewaterOptions = {}, steps = 40): { solver: WhitewaterSolver; emitted: number; peak: number } {
  const fluid = splash();
  const solver = new WhitewaterSolver(fluid, options);
  let emitted = 0, peak = 0;
  for (let i = 0; i < steps; i++) {
    fluid.step(DT);
    emitted += solver.step(DT).emitted;
    peak = Math.max(peak, solver.count);
  }
  return { solver, emitted, peak };
}

/** A motionless lattice of fluid with `side` particles per axis, centred on the origin. */
function lattice(side: number, spacing: number, velocity: readonly [number, number, number] = [0, 0, 0]): WhitewaterSource {
  const count = side ** 3;
  const positions = new Float32Array(count * 3), velocities = new Float32Array(count * 3);
  let o = 0;
  for (let x = 0; x < side; x++) for (let y = 0; y < side; y++) for (let z = 0; z < side; z++, o += 3) {
    positions.set([(x - (side - 1) / 2) * spacing, (y - (side - 1) / 2) * spacing, (z - (side - 1) / 2) * spacing], o);
    velocities.set(velocity, o);
  }
  return { positions, velocities, count, smoothingRadius: 0.2 };
}

/** Put one live particle into a solver's pool. */
function seed(solver: WhitewaterSolver, kind: number, position: readonly [number, number, number], velocity: readonly [number, number, number] = [0, 0, 0]): void {
  solver.positions.set(position);
  solver.velocities.set(velocity);
  solver.kinds[0] = kind;
  solver.lifetimes[0] = 2;
  solver.initialLifetimes[0] = 2;
  (solver as unknown as { activeCount: number }).activeCount = 1;
}

describe("WhitewaterSolver emission", () => {
  it("still water and evenly moving water emit nothing", () => {
    for (const source of [lattice(6, 0.1), lattice(6, 0.1, [0.5, 0, 0])]) {
      const solver = new WhitewaterSolver(source);
      for (let i = 0; i < 60; i++) expect(solver.step(DT).emitted).toBe(0);
      expect(solver.count).toBe(0);
    }
  });

  it("a fast splash emits finite particles inside the fluid's bounds", () => {
    const { solver, emitted } = runSplash();
    expect(emitted).toBeGreaterThan(50);
    for (let i = 0; i < solver.count * 3; i++) {
      const value = solver.positions[i]!;
      expect(Number.isFinite(value) && Number.isFinite(solver.velocities[i]!)).toBe(true);
      expect(value).toBeGreaterThanOrEqual([-1.5, 0, -0.5][i % 3]!);
      expect(value).toBeLessThanOrEqual([1.5, 2, 0.5][i % 3]!);
    }
  });

  it("emission scales the rate and zero turns it off", () => {
    expect(runSplash({ emission: 0 }).emitted).toBe(0);
    expect(runSplash({ emission: 3 }).emitted).toBeGreaterThan(runSplash().emitted * 1.5);
  });

  it("never exceeds the pool and replaces the oldest particles first", () => {
    const { solver, emitted, peak } = runSplash({ maxParticles: 40 });
    expect(emitted).toBeGreaterThan(40);
    expect(peak).toBe(40);
    expect(solver.count).toBeLessThanOrEqual(40);
    expect(solver.positions).toHaveLength(120);
  });

  it("the same seed gives the same particles, another seed does not", () => {
    const live = (seedValue: number): number[] => {
      const { solver } = runSplash({ seed: seedValue });
      return [...solver.positions.subarray(0, solver.count * 3), ...solver.kinds.subarray(0, solver.count)];
    };
    const first = live(7);
    expect(first.length).toBeGreaterThan(0);
    expect(live(7)).toEqual(first);
    expect(live(8)).not.toEqual(first);
  });

  it("reads the fluid without changing it", () => {
    const alone = splash(), followed = splash();
    const solver = new WhitewaterSolver(followed);
    for (let i = 0; i < 20; i++) { alone.step(DT); followed.step(DT); solver.step(DT); }
    expect(followed.positions).toEqual(alone.positions);
    expect(followed.velocities).toEqual(alone.velocities);
  });
});

describe("WhitewaterSolver motion", () => {
  it("spray falls and is slowed by the air", () => {
    const solver = new WhitewaterSolver(lattice(1, 0.1));
    seed(solver, WHITEWATER_SPRAY, [0, 5, 0], [4, 0, 0]);
    for (let i = 0; i < 30; i++) solver.step(DT);
    expect(solver.kinds[0]).toBe(WHITEWATER_SPRAY);
    expect(solver.positions[1]).toBeLessThan(4.2);
    expect(solver.velocities[0]).toBeGreaterThan(0);
    expect(solver.velocities[0]).toBeLessThan(3.5);
  });

  it("foam on the surface follows the fluid", () => {
    // 0.4 m/s is below the kinetic threshold, so nothing new is emitted.
    const solver = new WhitewaterSolver(lattice(9, 0.1, [0.4, 0, 0]));
    seed(solver, WHITEWATER_FOAM, [0, 0.45, 0]);
    solver.step(DT);
    expect(solver.kinds[0]).toBe(WHITEWATER_FOAM);
    expect(solver.velocities[0]).toBeCloseTo(0.4, 5);
    expect(solver.velocities[1]).toBeCloseTo(0, 5);
  });

  it("a bubble rises and becomes foam at the surface", () => {
    const solver = new WhitewaterSolver(lattice(9, 0.1));
    seed(solver, WHITEWATER_BUBBLE, [0.03, 0, 0.03]);
    solver.step(DT);
    expect(solver.kinds[0]).toBe(WHITEWATER_BUBBLE);
    expect(solver.velocities[1]).toBeGreaterThan(0);
    let becameFoam = false;
    for (let i = 0; i < 110 && !becameFoam; i++) { solver.step(DT); becameFoam = solver.count === 1 && solver.kinds[0] === WHITEWATER_FOAM; }
    expect(becameFoam).toBe(true);
    expect(solver.positions[1]).toBeGreaterThan(0.3);
  });

  it("fades out once the fluid is calm", () => {
    const { solver } = runSplash();
    expect(solver.count).toBeGreaterThan(0);
    (solver.source.velocities as Float32Array).fill(0);
    for (let i = 0; i < 200; i++) solver.step(DT);
    expect(solver.count).toBe(0);
  });

  it("rejects bad options and ignores a bad time step", () => {
    const source = lattice(2, 0.1);
    expect(() => new WhitewaterSolver(source, { maxParticles: 0 })).toThrow(RangeError);
    expect(() => new WhitewaterSolver(source, { maxParticles: 65537 })).toThrow(RangeError);
    expect(() => new WhitewaterSolver(source, { trappedAir: [5, 1] })).toThrow(RangeError);
    expect(() => new WhitewaterSolver(source, { lifetimeSeconds: 0 })).toThrow(RangeError);
    expect(() => new WhitewaterSolver(source, { emission: Number.NaN })).toThrow(RangeError);
    expect(new WhitewaterSolver(source).step(Number.NaN).emitted).toBe(0);
  });
});

describe("physics.whitewater", () => {
  it("streams its particles and never steps the source", () => {
    const fluid = splash();
    const foam = physics.whitewater({ source: { solver: fluid }, maxParticles: 256 });
    const node = toSceneNode(foam) as unknown as { kind: string; stream: { capacity: number; colors: string }; transparent: boolean };
    expect(node).toMatchObject({ kind: "points", stream: { capacity: 256, colors: "f32x4" }, transparent: true });
    const writes: { positions: Float32Array; count: number; colors: Float32Array }[] = [];
    const drawCounts: number[] = [];
    const handle = {
      capacity: 256,
      lease: () => undefined,
      setDrawCount: (count: number) => { drawCounts.push(count); },
      write: (positions: Float32Array, options: { count: number; colors: Float32Array }) => { writes.push({ positions, count: options.count, colors: options.colors.slice() }); }
    };
    const context: AuraSimFrameContext = {
      dt: DT, handle: handle as never, nodes: { get: () => undefined }, world: undefined, backend: "webgl2", gpuDevice: undefined,
      warn: (code, message) => { throw new Error(`${code}: ${message}`); }
    };
    const driver = simDriverOf(node)!;
    for (let i = 0; i < 30; i++) {
      fluid.step(DT);
      const time = fluid.time;
      driver.frame(context);
      expect(fluid.time).toBe(time);
    }
    expect(drawCounts.length + writes.length).toBe(30);
    const last = writes.at(-1)!;
    expect(last.count).toBe(foam.solver.count);
    expect(last.colors).toHaveLength(last.count * 4);
    for (let i = 3; i < last.colors.length; i += 4) expect(last.colors[i]! > 0 && last.colors[i]! <= 1).toBe(true);
  });

  it("rejects a missing source", () => {
    expect(() => physics.whitewater({} as never)).toThrow(TypeError);
  });
});
