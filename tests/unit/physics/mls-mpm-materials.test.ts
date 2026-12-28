/**
 * MLS-MPM materials and time stepping: cohesive wet sand, several materials in one solver on both backends, the
 * uniform layout, and automatic substeps.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { physics } from "@aura3d/engine";
import {
  MLS_MPM_MATERIALS,
  MLS_MPM_UNIFORM_BYTES,
  MLS_MPM_WGSL,
  MlsMpmSolver,
  type MlsMpmMaterialPreset
} from "../../../packages/physics/src/gpu/MlsMpmContinuum.js";
import type { WebGpuComputeDeviceLike } from "../../../packages/physics/src/gpu/NeuralDeformables.js";

const BOUNDS = { min: [-1, 0, -1] as const, max: [1, 2, 1] as const };

/** A device that stores buffer writes and counts dispatches; shaders do not run and readbacks never land. */
function storingDevice() {
  const buffers = new Map<string, Uint8Array>();
  const counts = { dispatches: 0 };
  const device = {
    queue: {
      writeBuffer(buffer: { label: string }, offset: number, data: ArrayBuffer | Float32Array, dataOffset = 0, size?: number) {
        const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
        const unit = ArrayBuffer.isView(data) ? data.BYTES_PER_ELEMENT : 1;
        buffers.get(buffer.label)!.set(bytes.subarray(dataOffset * unit, size === undefined ? undefined : (dataOffset + size) * unit), offset);
      },
      submit() {}
    },
    createBuffer({ label, size }: { label: string; size: number }) {
      buffers.set(label, new Uint8Array(size));
      return { label, mapAsync: () => new Promise<void>(() => {}), getMappedRange: () => new ArrayBuffer(0), unmap() {}, destroy() {} };
    },
    createShaderModule: () => ({}), createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
    createComputePipeline: () => ({}), createBindGroup: () => ({}),
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() { counts.dispatches += 1; }, end() {} }),
      copyBufferToBuffer() {},
      finish: () => ({})
    })
  };
  return { device: device as unknown as WebGpuComputeDeviceLike, counts, floats: (label: string) => new Float32Array(buffers.get(label)!.buffer), words: (label: string) => new Uint32Array(buffers.get(label)!.buffer) };
}

describe("wet sand", () => {
  it("a wet-sand column keeps more height than a dry one", () => {
    const slump = (material: MlsMpmMaterialPreset): number => {
      const solver = new MlsMpmSolver({ material, particles: 1280, gridResolution: 24, bounds: BOUNDS });
      solver.emitBlock([0, 0.5, 0], [8, 20, 8], 0.05); // 0.4 m wide, top at 0.975 m
      for (let s = 0; s < 90; s++) solver.step(1 / 60);
      const heights = Array.from({ length: solver.count }, (_, i) => solver.positions[i * 3 + 1]!).sort((a, b) => a - b);
      return heights[Math.floor(heights.length * 0.98)]!;
    };
    expect(slump("sand")).toBeLessThan(0.15);
    expect(slump("wet-sand")).toBeGreaterThan(0.45);
  });

  it("is available from physics.mpm, and dry presets have no cohesion", () => {
    expect(MLS_MPM_MATERIALS["wet-sand"]).toMatchObject({ materialId: 5, density: 1.9, frictionAngleDeg: 37 });
    expect(MLS_MPM_MATERIALS["wet-sand"].cohesion).toBeGreaterThan(0);
    for (const material of ["snow", "sand", "jelly", "ink", "mud"] as const) expect(MLS_MPM_MATERIALS[material].cohesion).toBe(0);
    const node = physics.mpm({ material: "wet-sand", particles: 64, substeps: "auto" });
    expect(node.emitBlock([0, 1, 0], [2, 2, 2], 0.1, [0, 0, 0], "snow")).toBe(8);
    expect(node.emitSphere([0, 2, 0], 0.1, 0.1)).toBe(7);
    expect(Array.from(node.solver.materialIds.subarray(0, 15))).toEqual([...Array(8).fill(0), ...Array(7).fill(5)]);
  });
});

describe("mixed materials", () => {
  it("keeps snow and mud ids across emit, upload and detach", () => {
    const solver = new MlsMpmSolver({ material: "snow", particles: 400, cpuParticleCap: 64, gridResolution: 12, bounds: BOUNDS });
    expect(solver.emitBlock([-0.4, 1, 0], [3, 3, 3], 0.08)).toBe(27);
    expect(solver.emitBlock([0.4, 1, 0], [3, 3, 3], 0.08, [0, 0, 0], "mud")).toBe(27);
    const ids = [...Array(27).fill(0), ...Array(27).fill(4)];
    expect(Array.from(solver.materialIds.subarray(0, 54))).toEqual(ids);
    expect(solver.masses[27]! / solver.masses[0]!).toBeCloseTo(1.65 / 0.45, 5);
    solver.step(1 / 60);

    const gpu = storingDevice();
    expect(solver.attachWebGpuDevice(gpu.device)).toBe(true);
    expect(solver.emitSphere([0, 1.6, 0], 0.05, 0.05, [0, 0, 0], "mud")).toBe(7);
    ids.push(...Array(7).fill(4));
    expect(solver.step(1 / 60).backend).toBe("webgpu");
    const rows = gpu.floats("aura3d-mpm-deform-f");
    expect(ids.map((_, i) => rows[i * 12 + 3])).toEqual(ids);
    expect(MLS_MPM_WGSL).toMatch(/deformRows\[i \* 3u\] = vec4<f32>\(F\[0\], F\[1\], F\[2\], matRow\)/);

    solver.detachWebGpuDevice();
    expect(solver.count).toBe(61);
    expect(Array.from(solver.materialIds.subarray(0, 61))).toEqual(ids);
    expect(solver.step(1 / 60).backend).toBe("cpu");
  });

  it("evaluates each particle with its own material", () => {
    const run = (primary: MlsMpmMaterialPreset, block: MlsMpmMaterialPreset) => {
      // Far from the walls, so the primary material's floor friction plays no part.
      const solver = new MlsMpmSolver({ material: primary, particles: 125, gridResolution: 16, bounds: BOUNDS, gravity: [0, 0, 0] });
      solver.emitBlock([-0.2, 1, 0], [3, 5, 5], 0.06, [1, 0, 0], block);
      solver.emitBlock([0.2, 1, 0], [2, 5, 5], 0.06, [-1, 0, 0], block);
      for (let s = 0; s < 12; s++) solver.step(1 / 60);
      return solver.positions.slice(0, solver.count * 3);
    };
    expect(run("mud", "jelly")).toEqual(run("jelly", "jelly"));
    expect(run("jelly", "mud")).not.toEqual(run("jelly", "jelly"));
    const solver = new MlsMpmSolver({ particles: 8 });
    expect(() => solver.addParticle(0, 1, 0, 0, 0, 0, undefined, "lava" as "mud")).toThrow(RangeError);
    expect(() => solver.emitBlock([0, 1, 0], [1, 1, 1], 0.1, [0, 0, 0], "lava" as "mud")).toThrow(RangeError);
    expect(solver.count).toBe(0);
  });
});

describe("uniform block", () => {
  it("keeps the original 144 bytes and puts the material table and the colliders in their own block", () => {
    const gpu = storingDevice();
    const solver = new MlsMpmSolver({ material: "mud", particles: 64, gridResolution: 12, bounds: BOUNDS });
    solver.emitBlock([0, 1, 0], [2, 2, 2], 0.1);
    solver.setColliders([
      { shape: "sphere", position: [1, 2, 3], rotation: [0, 0, 0, 1], dimensions: [0.5, 0, 0] },
      { shape: "capsule", position: [0, 1, 0], rotation: [0, 0, 0, 2], dimensions: [0.25, 0.75, 0], linearVelocity: [4, 5, 6], angularVelocity: [7, 8, 9], friction: 0.125 }
    ]);
    expect(solver.attachWebGpuDevice(gpu.device)).toBe(true);
    solver.step(1 / 60);
    const f = gpu.floats("aura3d-mpm-uniforms"), u = gpu.words("aura3d-mpm-uniforms");
    const t = gpu.floats("aura3d-mpm-tables");
    expect(MLS_MPM_UNIFORM_BYTES).toBe(144);
    expect(f.byteLength).toBe(144);
    expect(t.byteLength).toBe(1568);
    expect(u[32]).toBe(4);
    expect(u[34]).toBe(2);
    const row = (at: number, from = t) => Array.from(from.subarray(at, at + 4));
    const mud = 4 * 12;
    expect(row(mud)).toEqual(row(16, f)); // the primary material's scalars stay where they were
    expect(row(mud + 4)).toEqual(row(20, f));
    expect(t[mud + 8]).toBe(f[24]);
    expect(t[mud + 9]).toBe(f[25]);
    expect(t[mud + 11]).toBe(f[29]);
    expect(t[1 * 12 + 10]).toBe(0);
    const { cohesion } = MLS_MPM_MATERIALS["wet-sand"], phi = (37 * Math.PI) / 180, wet = 5 * 12;
    expect(t[wet + 10]).toBeCloseTo((3 * cohesion! * Math.cos(phi)) / ((3 * t[wet + 1]! + 2 * t[wet]!) * Math.sin(phi)), 7);
    expect([72, 76, 80, 84, 88].map((at) => row(at))).toEqual([[1, 2, 3, 0], [0, 0, 0, 1], [0.5, 0, 0, 0.5], [0, 0, 0, 0], [0, 0, 0, 0]]);
    expect([92, 96, 100, 104, 108].map((at) => row(at))).toEqual([[0, 1, 0, 2], [0, 0, 0, 1], [0.25, 0.75, 0, 0.125], [4, 5, 6, 0], [7, 8, 9, 0]]);
  });

  it("MLS_MPM_WGSL validates under naga when installed", (context) => {
    const naga = ["naga", join(homedir(), ".cargo", "bin", "naga")].find((bin) => {
      try { execFileSync(bin, ["--version"], { stdio: "pipe" }); return true; } catch { return false; }
    });
    if (!naga) return context.skip();
    const dir = mkdtempSync(join(tmpdir(), "mls-mpm-wgsl-"));
    try {
      const file = join(dir, "mls-mpm.wgsl");
      writeFileSync(file, MLS_MPM_WGSL);
      expect(() => execFileSync(naga, [file], { stdio: "pipe" })).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("automatic substeps", () => {
  const dt = 1 / 60;
  const solverAt = (speed: number, substeps: number | "auto" = "auto", material: MlsMpmMaterialPreset = "ink") => {
    const solver = new MlsMpmSolver({ material, particles: 64, gridResolution: 24, bounds: BOUNDS, substeps });
    solver.emitBlock([0, 1, 0], [2, 2, 2], 0.05, [speed, 0, 0]);
    return solver;
  };
  const rule = (solver: MlsMpmSolver, wave: number, speed: number) => Math.ceil((dt * (wave + speed + 9.81 * dt)) / (0.35 * solver.dx));
  const waveSpeed = (material: MlsMpmMaterialPreset) => {
    const { youngsModulus: E, poissonsRatio: nu, density } = MLS_MPM_MATERIALS[material];
    return Math.sqrt((E * (1 - nu)) / ((1 + nu) * (1 - 2 * nu)) / density);
  };

  it("rise with particle speed, collider speed and stiffness, up to 32", () => {
    const slow = solverAt(0), fast = solverAt(20);
    const slowCount = slow.step(dt).substeps, fastCount = fast.step(dt).substeps;
    expect(slowCount).toBe(rule(slow, waveSpeed("ink"), 0));
    expect(fastCount).toBe(rule(fast, waveSpeed("ink"), 20));
    expect(fastCount).toBeGreaterThan(slowCount!);
    const pushed = solverAt(0);
    // Far away, so only its speed matters: 5 m/s plus 10 rad/s at 0.5 m.
    pushed.setColliders([{ shape: "sphere", position: [50, 0, 0], rotation: [0, 0, 0, 1], dimensions: [0.5, 0, 0], linearVelocity: [5, 0, 0], angularVelocity: [0, 10, 0] }]);
    expect(pushed.step(dt).substeps).toBe(rule(pushed, waveSpeed("ink"), 10));
    const mixed = solverAt(0);
    mixed.addParticle(0.5, 1, 0, 0, 0, 0, undefined, "snow");
    expect(mixed.step(dt).substeps).toBe(rule(mixed, waveSpeed("snow"), 0));
    expect(solverAt(500).step(0.04).substeps).toBe(32);
  });

  it("treat setSolverBudget as a ceiling; fixed counts are reported unchanged", () => {
    const solver = solverAt(20);
    expect(solver.solverBudget.substeps).toBe(32);
    solver.setSolverBudget({ substeps: 2 });
    expect(solver.step(dt).substeps).toBe(2);
    solver.setSolverBudget({ substeps: 64 });
    expect(solver.solverBudget.substeps).toBe(32);
    expect(solverAt(20, 5).step(dt).substeps).toBe(5);
    expect(new MlsMpmSolver().step(dt).substeps).toBe(0);
    expect(() => new MlsMpmSolver({ substeps: "fast" as "auto" })).toThrow(RangeError);
  });

  it("cover less time instead of longer substeps when the budget is too small", () => {
    const roomy = solverAt(0, "auto", "mud"), tight = solverAt(0, "auto", "mud");
    tight.setSolverBudget({ substeps: 2 });
    const free = roomy.step(dt), capped = tight.step(dt);
    expect(free.advancedSeconds).toBe(dt);
    expect(capped.substeps).toBe(2);
    expect(capped.advancedSeconds).toBeLessThan(dt);
    expect(tight.time).toBeCloseTo(capped.advancedSeconds!, 12);
    // Longer frames do not lengthen the substeps much further: only gravity's share of the speed grows with dt.
    expect(tight.step(0.04).advancedSeconds! / capped.advancedSeconds!).toBeCloseTo(1, 1);
  });

  it("leave a fixed count covering the whole step, also under a lower budget", () => {
    const fixed = solverAt(20, 4, "mud");
    expect(fixed.step(dt).advancedSeconds).toBe(dt);
    fixed.setSolverBudget({ substeps: 2 });
    expect(fixed.step(dt)).toMatchObject({ substeps: 2, advancedSeconds: dt });
  });

  it("leaves a mud bed at rest after a box is dragged through it on the CPU budget of 2 substeps", () => {
    const bed = new MlsMpmSolver({ material: "mud", particles: 2200, cpuParticleCap: 2200, gridResolution: 20, bounds: { min: [-1, 0, -0.6], max: [1, 1, 0.6] }, substeps: "auto" });
    bed.setSolverBudget({ substeps: 2 });
    const spacing = bed.dx * 0.5;
    bed.emitBlock([0, spacing * 3.2, 0], [26, 6, 14], spacing);
    for (let time = 0; time < 5; time = bed.time) {
      const moving = time < 3;
      bed.setColliders([{ shape: "box", position: [moving ? Math.sin(time * 1.6) * 0.7 : 5, 0.12, 0], rotation: [0, 0, 0, 1], dimensions: [0.06, 0.12, 0.3], linearVelocity: [moving ? Math.cos(time * 1.6) * 1.12 : 0, 0, 0] }]);
      bed.step(dt);
    }
    let energy = 0;
    for (const v of bed.velocities.subarray(0, bed.count * 3)) energy += v * v;
    expect(Math.sqrt(energy / bed.count)).toBeLessThan(0.05); // 0.134 when the capped substeps covered the whole frame
  }, 60_000);

  it("add a 25% margin on WebGPU and dispatch that many substeps", () => {
    const gpu = storingDevice();
    const solver = solverAt(8);
    const cpuCount = rule(solver, waveSpeed("ink"), 8);
    expect(solver.attachWebGpuDevice(gpu.device)).toBe(true);
    const { substeps, backend } = solver.step(dt);
    expect(backend).toBe("webgpu");
    expect(substeps).toBe(Math.ceil(cpuCount * 1.25));
    expect(gpu.counts.dispatches).toBe(substeps! * 4);
    expect(gpu.floats("aura3d-mpm-uniforms")[11]).toBeCloseTo(dt / substeps!, 7);
  });
});
