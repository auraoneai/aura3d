/**
 * MlsMpmSolver WebGPU path: explicit layout, per-substep passes with pipeline + bind group, uniform
 * contents, packed positions/velocities readback into the public arrays, generation-guarded discards,
 * CPU fallback on errors / device loss, and `setSolverBudget`.
 * Uses a recording mock device (no shader execution); copies run at submit time.
 */
import { describe, expect, it } from "vitest";
import {
  MLS_MPM_ENTRY_POINTS,
  MLS_MPM_UNIFORM_BYTES,
  MLS_MPM_WGSL,
  MlsMpmSolver
} from "../../../packages/physics/src/gpu/MlsMpmContinuum.js";
import type { WebGpuComputeDeviceLike } from "../../../packages/physics/src/gpu/NeuralDeformables.js";

const MAP_READ = 0x0001;

interface MockBuffer {
  readonly id: number;
  readonly label: string;
  readonly size: number;
  readonly usage: number;
  readonly data: Uint8Array;
  destroyed: boolean;
  mapPending: boolean;
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
  getMappedRange(offset?: number, size?: number): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}

interface MockBindGroup {
  readonly label?: string;
  readonly layout: unknown;
  readonly entries: readonly { readonly binding: number; readonly resource: { buffer: MockBuffer; offset?: number; size?: number } }[];
}

interface Dispatch {
  readonly pipeline: { label?: string; entryPoint: string } | null;
  readonly bindGroup: MockBindGroup | null;
  readonly x: number;
}

interface Copy {
  readonly src: MockBuffer;
  readonly srcOffset: number;
  readonly dst: MockBuffer;
  readonly dstOffset: number;
  readonly size: number;
}

interface MockOptions {
  readonly failBeginPass?: boolean;
  readonly omit?: readonly string[];
  readonly lost?: Promise<{ reason?: string; message?: string }>;
  readonly errorScopeError?: string;
}

function createRecordingDevice(options: MockOptions = {}) {
  let nextId = 0;
  const buffers: MockBuffer[] = [];
  const bindGroups: MockBindGroup[] = [];
  const bindGroupLayouts: { entries: readonly { binding: number; buffer?: { type?: string; minBindingSize?: number } }[] }[] = [];
  const pipelineLayouts: unknown[] = [];
  const pipelines: { label?: string | undefined; layout: unknown; entryPoint: string }[] = [];
  const writes: { buffer: MockBuffer; offset: number; bytes: Uint8Array }[] = [];
  const submits: { dispatches: Dispatch[]; copies: Copy[]; uniform: Uint8Array | null }[] = [];
  const pendingMaps: { buffer: MockBuffer; resolve: () => void; reject: (e: unknown) => void }[] = [];
  let failBeginPass = options.failBeginPass ?? false;
  let uniformBuffer: MockBuffer | null = null;

  const toBytes = (data: ArrayBuffer | ArrayBufferView, dataOffset = 0, size?: number): Uint8Array => {
    const isView = ArrayBuffer.isView(data);
    const elem = isView && "BYTES_PER_ELEMENT" in data ? (data as unknown as { BYTES_PER_ELEMENT: number }).BYTES_PER_ELEMENT : 1;
    const base = isView ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
    const start = dataOffset * elem;
    const len = size !== undefined ? size * elem : base.byteLength - start;
    return base.slice(start, start + len);
  };

  const device: Record<string, unknown> = {
    queue: {
      writeBuffer(buffer: MockBuffer, offset: number, data: ArrayBuffer | ArrayBufferView, dataOffset?: number, size?: number) {
        const bytes = toBytes(data, dataOffset, size);
        if (offset + bytes.byteLength > buffer.size) throw new Error(`writeBuffer overflow on ${buffer.label}`);
        buffer.data.set(bytes, offset);
        writes.push({ buffer, offset, bytes });
      },
      submit(commands: readonly { dispatches: Dispatch[]; copies: Copy[] }[]) {
        for (const cmd of commands) {
          for (const c of cmd.copies) {
            if (c.dst.mapPending) throw new Error(`copy into pending-map buffer ${c.dst.label}`);
            if (c.srcOffset + c.size > c.src.size || c.dstOffset + c.size > c.dst.size) throw new Error("copy out of range");
            c.dst.data.set(c.src.data.subarray(c.srcOffset, c.srcOffset + c.size), c.dstOffset);
          }
          submits.push({ ...cmd, uniform: uniformBuffer ? uniformBuffer.data.slice() : null });
        }
      }
    },
    createBuffer(desc: { label?: string; size: number; usage: number }): MockBuffer {
      const buf: MockBuffer = {
        id: nextId++,
        label: desc.label ?? "",
        size: desc.size,
        usage: desc.usage,
        data: new Uint8Array(desc.size),
        destroyed: false,
        mapPending: false,
        mapAsync(mode: number) {
          if (mode !== MAP_READ) throw new Error("expected MAP_READ");
          if ((buf.usage & MAP_READ) === 0) throw new Error(`mapAsync on non-MAP_READ buffer ${buf.label}`);
          buf.mapPending = true;
          return new Promise<void>((resolve, reject) => {
            pendingMaps.push({ buffer: buf, resolve, reject });
          });
        },
        getMappedRange(offset = 0, size?: number) {
          return buf.data.slice(offset, size !== undefined ? offset + size : undefined).buffer;
        },
        unmap() {
          buf.mapPending = false;
        },
        destroy() {
          buf.destroyed = true;
        }
      };
      if (desc.label === "aura3d-mpm-uniforms") uniformBuffer = buf;
      buffers.push(buf);
      return buf;
    },
    createShaderModule(desc: { code: string }) {
      return { code: desc.code };
    },
    createBindGroupLayout(desc: { entries: readonly { binding: number; buffer?: { type?: string } }[] }) {
      const layout = { entries: desc.entries };
      bindGroupLayouts.push(layout);
      return layout;
    },
    createPipelineLayout(desc: { bindGroupLayouts: readonly unknown[] }) {
      const layout = { bindGroupLayouts: desc.bindGroupLayouts };
      pipelineLayouts.push(layout);
      return layout;
    },
    createComputePipeline(desc: { label?: string; layout: unknown; compute: { entryPoint: string } }) {
      const p = { label: desc.label, layout: desc.layout, entryPoint: desc.compute.entryPoint };
      pipelines.push(p);
      return p;
    },
    createBindGroup(desc: MockBindGroup) {
      bindGroups.push(desc);
      return desc;
    },
    createCommandEncoder() {
      const dispatches: Dispatch[] = [];
      const copies: Copy[] = [];
      return {
        beginComputePass() {
          if (failBeginPass) throw new Error("simulated encoder failure");
          let pipeline: Dispatch["pipeline"] = null;
          let bindGroup: MockBindGroup | null = null;
          return {
            setPipeline(p: Dispatch["pipeline"]) {
              pipeline = p;
            },
            setBindGroup(index: number, bg: MockBindGroup) {
              if (index !== 0) throw new Error("only group 0 exists");
              bindGroup = bg;
            },
            dispatchWorkgroups(x: number) {
              dispatches.push({ pipeline, bindGroup, x });
            },
            end() {}
          };
        },
        copyBufferToBuffer(src: MockBuffer, srcOffset: number, dst: MockBuffer, dstOffset: number, size: number) {
          copies.push({ src, srcOffset, dst, dstOffset, size });
        },
        finish() {
          return { dispatches, copies };
        }
      };
    }
  };
  if (options.lost) device.lost = options.lost;
  if (options.errorScopeError !== undefined) {
    const message = options.errorScopeError;
    device.pushErrorScope = () => {};
    device.popErrorScope = () => Promise.resolve({ message });
  }
  for (const name of options.omit ?? []) delete device[name];

  /** Resolve every pending map; `mutate` may edit staging data first (simulates GPU results). */
  const resolveMaps = (mutate?: (buffer: MockBuffer) => void) => {
    const maps = pendingMaps.splice(0);
    for (const m of maps) {
      mutate?.(m.buffer);
      m.resolve();
    }
    return maps.length;
  };
  const rejectMaps = (error: unknown) => {
    for (const m of pendingMaps.splice(0)) m.reject(error);
  };

  return {
    device: device as unknown as WebGpuComputeDeviceLike,
    buffers,
    bindGroups,
    bindGroupLayouts,
    pipelineLayouts,
    pipelines,
    writes,
    submits,
    pendingMaps,
    resolveMaps,
    rejectMaps,
    setFailBeginPass(v: boolean) {
      failBeginPass = v;
    },
    byLabel(label: string) {
      return buffers.filter((b) => b.label === label && !b.destroyed).at(-1)!;
    }
  };
}

function makeSolver(overrides: Partial<ConstructorParameters<typeof MlsMpmSolver>[0]> = {}): MlsMpmSolver {
  return new MlsMpmSolver({ material: "snow", particles: 2000, cpuParticleCap: 64, gridResolution: 12, substeps: 3, ...overrides });
}

function readUniforms(bytes: Uint8Array) {
  const f = new Float32Array(bytes.buffer, bytes.byteOffset, MLS_MPM_UNIFORM_BYTES / 4);
  const u = new Uint32Array(bytes.buffer, bytes.byteOffset, MLS_MPM_UNIFORM_BYTES / 4);
  return {
    boundsMin: [f[0], f[1], f[2]],
    dx: f[3]!,
    boundsMax: [f[4], f[5], f[6]],
    invDx: f[7]!,
    gravity: [f[8], f[9], f[10]],
    subDt: f[11]!,
    gridDims: [u[12], u[13], u[14]],
    count: u[15]!,
    mu0: f[16]!,
    lambda0: f[17]!,
    fixedPointScale: f[26]!,
    restVol: f[27]!,
    forceCoeff: f[28]!,
    wallMargin: f[30]!,
    posEps: f[31]!,
    materialId: u[32]!,
    boundaryMode: u[33]!
  };
}

/** Packed staging layout: [posMass x n][velJp x n]. */
function writeStaging(buf: MockBuffer, n: number, fill: (i: number) => { p: [number, number, number]; v: [number, number, number]; jp: number }) {
  const f = new Float32Array(buf.data.buffer);
  for (let i = 0; i < n; i++) {
    const { p, v, jp } = fill(i);
    f[i * 4] = p[0]; f[i * 4 + 1] = p[1]; f[i * 4 + 2] = p[2];
    f[n * 4 + i * 4] = v[0]; f[n * 4 + i * 4 + 1] = v[1]; f[n * 4 + i * 4 + 2] = v[2]; f[n * 4 + i * 4 + 3] = jp;
  }
}

describe("MlsMpmSolver — WebGPU path", () => {
  it("builds an explicit bind group layout / pipeline layout matching MLS_MPM_WGSL and grows arrays to GPU capacity", () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.positions.length).toBe(64 * 3);
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    expect(solver.backend).toBe("webgpu");
    expect(solver.gpuFallbackReason).toBeUndefined();
    expect(solver.particleCapacity).toBe(2000);
    expect(solver.positions.length).toBe(2000 * 3);
    expect(solver.velocities.length).toBe(2000 * 3);

    expect(mock.bindGroupLayouts).toHaveLength(1);
    const entries = mock.bindGroupLayouts[0]!.entries;
    expect(entries.map((e) => [e.binding, e.buffer?.type])).toEqual([
      [0, "uniform"],
      [1, "storage"],
      [2, "storage"],
      [3, "storage"],
      [4, "storage"],
      [5, "storage"],
      [6, "storage"],
      [7, "uniform"]
    ]);
    expect(entries[0]!.buffer?.minBindingSize).toBe(MLS_MPM_UNIFORM_BYTES);
    for (const [binding, name] of [[1, "posMass"], [2, "velJp"], [3, "affineRows"], [4, "deformRows"], [5, "gridAtomic"], [6, "gridVel"]] as const) {
      expect(MLS_MPM_WGSL).toMatch(new RegExp(`@binding\\(${binding}\\) var<storage, read_write> ${name}`));
    }
    expect(MLS_MPM_WGSL).toMatch(/@binding\(0\) var<uniform> u: MpmUniforms/);

    expect(mock.pipelineLayouts).toHaveLength(1);
    expect(mock.pipelines.map((p) => p.entryPoint)).toEqual([...MLS_MPM_ENTRY_POINTS]);
    for (const p of mock.pipelines) expect(p.layout).toBe(mock.pipelineLayouts[0]);

    const staging = mock.byLabel("aura3d-mpm-readback");
    expect(staging.usage & MAP_READ).toBe(MAP_READ);
    expect(staging.size).toBe(2000 * 32);
  });

  it("sets pipeline + bind group before every dispatch, per substep, with CPU-identical uniform scalars", () => {
    const mock = createRecordingDevice();
    const solver = makeSolver({ boundaryMode: "slip" });
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    const added = solver.emitBlock([0, 2, 0], [10, 10, 10], 0.05);
    expect(added).toBe(1000); // GPU capacity, beyond the 64-particle CPU cap
    expect(solver.count).toBe(1000);

    const stats = solver.step(0.1); // clamped to 0.04
    expect(stats.backend).toBe("webgpu");
    expect(stats.activeParticles).toBe(1000);
    expect(mock.submits).toHaveLength(1);
    const { dispatches, copies, uniform } = mock.submits[0]!;
    expect(dispatches).toHaveLength(3 * 4);
    const [nx, ny, nz] = solver.gridDims;
    const wgGrid = Math.ceil((nx * ny * nz) / 64);
    const wgParticles = Math.ceil(1000 / 64);
    for (let sub = 0; sub < 3; sub++) {
      const seq = dispatches.slice(sub * 4, sub * 4 + 4);
      expect(seq.map((d) => d.pipeline!.entryPoint)).toEqual([...MLS_MPM_ENTRY_POINTS]);
      expect(seq.map((d) => d.x)).toEqual([wgGrid, wgParticles, wgGrid, wgParticles]);
    }
    for (const d of dispatches) {
      expect(d.pipeline).not.toBeNull();
      expect(d.bindGroup).toBe(mock.bindGroups[0]);
      expect(d.bindGroup!.entries.map((e) => e.binding)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect(d.bindGroup!.entries[0]!.resource.size).toBe(MLS_MPM_UNIFORM_BYTES);
    }

    const params = readUniforms(uniform!);
    expect(params.subDt).toBeCloseTo(0.04 / 3, 7);
    expect(params.count).toBe(1000);
    expect(params.gridDims).toEqual([nx, ny, nz]);
    expect(params.dx).toBeCloseTo(solver.dx, 6);
    expect(params.invDx).toBeCloseTo(1 / solver.dx, 4);
    expect(params.boundsMin).toEqual([-2, 0, -2]);
    expect(params.boundsMax).toEqual([2, 4, 2]);
    expect(params.gravity[1]).toBeCloseTo(-9.81, 5);
    const restVol = solver.dx ** 3 * 0.125;
    expect(params.restVol).toBeCloseTo(restVol, 8);
    expect(params.forceCoeff).toBeCloseTo((-0.04 / 3) * restVol * 4 / (solver.dx * solver.dx), 6);
    expect(params.wallMargin).toBeCloseTo(solver.dx * 0.2, 6);
    expect(params.posEps).toBeCloseTo(1e-3, 8);
    expect(params.materialId).toBe(0);
    expect(params.boundaryMode).toBe(1);
    const E = 180, nu = 0.22;
    expect(params.mu0).toBeCloseTo(E / (2 * (1 + nu)), 4);
    expect(params.lambda0).toBeCloseTo((E * nu) / ((1 + nu) * (1 - 2 * nu)), 4);
    // Fixed-point scale keeps a heavy cell's momentum inside i32.
    const mass = solver.masses[0]!;
    expect(params.fixedPointScale * mass * 20_000).toBeLessThanOrEqual(2 ** 31 * 1.0001);

    // Packed readback: posMass then velJp, live prefix only.
    const staging = mock.byLabel("aura3d-mpm-readback");
    expect(copies).toEqual([
      expect.objectContaining({ src: mock.byLabel("aura3d-mpm-pos-mass"), srcOffset: 0, dst: staging, dstOffset: 0, size: 1000 * 16 }),
      expect.objectContaining({ src: mock.byLabel("aura3d-mpm-vel-jp"), srcOffset: 0, dst: staging, dstOffset: 1000 * 16, size: 1000 * 16 })
    ]);
  });

  it("does not advance CPU state while attached and keeps at most one readback in flight", () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    solver.emitSphere([0, 2, 0], 0.4, 0.1, [0, -1, 0]);
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    const pos0 = solver.positions.slice(0, solver.count * 3);
    const vel0 = solver.velocities.slice(0, solver.count * 3);
    solver.step(1 / 60);
    solver.step(1 / 60);
    solver.step(1 / 60);
    expect(solver.positions.slice(0, solver.count * 3)).toEqual(pos0);
    expect(solver.velocities.slice(0, solver.count * 3)).toEqual(vel0);
    expect(mock.submits).toHaveLength(3);
    expect(mock.submits[0]!.copies).toHaveLength(2);
    expect(mock.submits[1]!.copies).toHaveLength(0);
    expect(mock.submits[2]!.copies).toHaveLength(0);
    expect(mock.pendingMaps).toHaveLength(1);
    expect(solver.gpuPendingReadback).toBe(true);
    expect(solver.time).toBeCloseTo(3 / 60, 9);
  });

  it("lands a resolved readback into positions / velocities / jp and reports its stats", async () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    solver.emitBlock([0, 2, 0], [10, 10, 1], 0.05); // 100 particles > CPU cap of 64
    const n = solver.count;
    expect(n).toBe(100);
    solver.step(1 / 60);
    expect(solver.gpuReadbacksLanded).toBe(0);
    mock.resolveMaps((buf) => writeStaging(buf, n, (i) => ({ p: [0.01 * i, 1.5, -0.25], v: [0, -2, 0.5], jp: 0.9 })));
    await solver.whenGpuIdle();
    expect(solver.gpuReadbacksLanded).toBe(1);
    expect(solver.gpuPendingReadback).toBe(false);
    for (const i of [0, 63, 64, 99]) {
      expect(solver.positions[i * 3]).toBeCloseTo(0.01 * i, 6);
      expect(solver.positions[i * 3 + 1]).toBeCloseTo(1.5, 6);
      expect(solver.velocities[i * 3 + 1]).toBeCloseTo(-2, 6);
      expect(solver.jp[i]).toBeCloseTo(0.9, 6);
    }
    const stats = solver.step(1 / 60);
    expect(stats.backend).toBe("webgpu");
    expect(stats.activeParticles).toBe(100);
    const m = solver.masses[0]!;
    expect(stats.totalMomentum[1]).toBeCloseTo(-2 * m * 100, 6);
    expect(stats.maxSpeed).toBeCloseTo(Math.hypot(2, 0.5), 5);
    expect(stats.meanJp).toBeCloseTo(0.9, 6);
    expect(stats.centerOfMass[1]).toBeCloseTo(1.5, 5);
    // The landed state did not trigger a re-upload of particles.
    expect(mock.submits).toHaveLength(2);
    expect(mock.submits[1]!.copies).toHaveLength(2); // new readback scheduled
  });

  it("discards an in-flight readback after an impulse or markCpuStateDirty and re-uploads before the next dispatch", async () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    solver.emitBlock([0, 2, 0], [4, 4, 4], 0.1);
    const n = solver.count;
    const velBuf = mock.byLabel("aura3d-mpm-vel-jp");
    const posBuf = mock.byLabel("aura3d-mpm-pos-mass");
    solver.step(1 / 60);

    solver.applyImpulse([0, 2, 0], 1, [0, 0, 10]);
    const vzAfterImpulse = solver.velocities[2]!;
    expect(vzAfterImpulse).toBeGreaterThan(0);
    const posBefore = solver.positions.slice(0, n * 3);
    mock.resolveMaps((buf) => writeStaging(buf, n, () => ({ p: [1, 1, 1], v: [0, 0, -7], jp: 1 })));
    await solver.whenGpuIdle();
    expect(solver.gpuReadbacksLanded).toBe(0); // stale readback dropped
    expect(solver.positions.slice(0, n * 3)).toEqual(posBefore);
    expect(solver.velocities[2]).toBe(vzAfterImpulse);

    const w0 = mock.writes.length;
    solver.step(1 / 60);
    const velUpload = mock.writes.slice(w0).find((w) => w.buffer === velBuf);
    expect(velUpload).toBeDefined();
    expect(new Float32Array(velUpload!.bytes.buffer)[2]).toBeCloseTo(vzAfterImpulse, 5);

    // External direct edits + markCpuStateDirty behave the same way.
    mock.resolveMaps();
    await solver.whenGpuIdle();
    expect(solver.gpuReadbacksLanded).toBe(1);
    solver.step(1 / 60);
    solver.positions[1] = 3.25;
    solver.markCpuStateDirty();
    mock.resolveMaps((buf) => writeStaging(buf, n, () => ({ p: [0, -9, 0], v: [0, 0, 0], jp: 1 })));
    await solver.whenGpuIdle();
    expect(solver.positions[1]).toBe(3.25);
    expect(solver.gpuReadbacksLanded).toBe(1);
    const w1 = mock.writes.length;
    solver.step(1 / 60);
    const posUpload = mock.writes.slice(w1).find((w) => w.buffer === posBuf)!;
    expect(posUpload.offset).toBe(0);
    expect(new Float32Array(posUpload.bytes.buffer)[1]).toBe(3.25);

    // Steady frames do not re-upload particles.
    mock.resolveMaps();
    await solver.whenGpuIdle();
    const w2 = mock.writes.length;
    solver.step(1 / 60);
    expect(mock.writes.slice(w2).some((w) => w.buffer === posBuf || w.buffer === velBuf)).toBe(false);
  });

  it("uploads only the emitted range (with F = I) and lands the in-flight readback for older particles", async () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    solver.emitBlock([0, 2, 0], [2, 2, 2], 0.1);
    solver.step(1 / 60); // readback in flight covering 8 particles
    const w0 = mock.writes.length;
    solver.emitBlock([0.5, 2.5, 0], [2, 2, 2], 0.1);
    expect(solver.count).toBe(16);
    mock.resolveMaps((buf) => writeStaging(buf, 8, () => ({ p: [0.25, 0.75, 0.125], v: [1, 0, 0], jp: 1 })));
    await solver.whenGpuIdle();
    expect(solver.gpuReadbacksLanded).toBe(1);
    expect(solver.positions[1]).toBeCloseTo(0.75, 6);
    expect(solver.positions[8 * 3 + 1]).toBeGreaterThan(2); // new particle untouched by the old readback

    solver.step(1 / 60);
    const uploads = mock.writes.slice(w0);
    const posUp = uploads.find((w) => w.buffer === mock.byLabel("aura3d-mpm-pos-mass"))!;
    expect(posUp.offset).toBe(8 * 16);
    expect(posUp.bytes.byteLength).toBe(8 * 16);
    const deformUp = uploads.find((w) => w.buffer === mock.byLabel("aura3d-mpm-deform-f"))!;
    expect(deformUp.offset).toBe(8 * 48);
    expect(Array.from(new Float32Array(deformUp.bytes.buffer).slice(0, 12))).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);

    // clear() always discards what is in flight.
    solver.clear();
    mock.resolveMaps((buf) => writeStaging(buf, 16, () => ({ p: [9, 9, 9], v: [0, 0, 0], jp: 1 })));
    await solver.whenGpuIdle();
    expect(solver.gpuReadbacksLanded).toBe(1);
    expect(solver.count).toBe(0);
  });

  it("falls back to the CPU path with gpuFallbackReason when encoding throws, clamping to the CPU cap", () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    solver.emitBlock([0, 2, 0], [10, 10, 1], 0.05);
    expect(solver.count).toBe(100);
    mock.setFailBeginPass(true);
    const y0 = solver.positions[1]!;
    const stats = solver.step(1 / 60);
    expect(stats.backend).toBe("cpu");
    expect(solver.backend).toBe("cpu");
    expect(solver.gpuFallbackReason).toMatch(/simulated encoder failure/);
    expect(solver.count).toBe(64);
    expect(stats.activeParticles).toBe(64);
    expect(solver.positions[1]).not.toBe(y0); // CPU ran this step
    expect(mock.buffers.every((b) => b.destroyed)).toBe(true);
    expect(solver.gpuPendingReadback).toBe(false);
    expect(solver.emitBlock([0, 1, 0], [2, 2, 2], 0.1)).toBe(0); // CPU cap reached
  });

  it("falls back when device.lost resolves, a readback map rejects, or the error scope reports a validation error", async () => {
    let lose!: (info: { reason?: string; message?: string }) => void;
    const lost = new Promise<{ reason?: string; message?: string }>((r) => (lose = r));
    const mock = createRecordingDevice({ lost });
    const solver = makeSolver();
    solver.emitBlock([0, 2, 0], [2, 2, 2], 0.1);
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    solver.step(1 / 60);
    lose({ reason: "destroyed", message: "GPU reset" });
    await lost;
    await Promise.resolve();
    expect(solver.backend).toBe("cpu");
    expect(solver.gpuFallbackReason).toMatch(/device lost: GPU reset/);
    expect(solver.step(1 / 60).backend).toBe("cpu");

    const mock2 = createRecordingDevice();
    const solver2 = makeSolver();
    solver2.emitBlock([0, 2, 0], [2, 2, 2], 0.1);
    expect(solver2.attachWebGpuDevice(mock2.device)).toBe(true);
    solver2.step(1 / 60);
    mock2.rejectMaps(new Error("map aborted"));
    await solver2.whenGpuIdle();
    expect(solver2.backend).toBe("cpu");
    expect(solver2.gpuFallbackReason).toMatch(/readback failed: map aborted/);

    const mock3 = createRecordingDevice({ errorScopeError: "bad binding" });
    const solver3 = makeSolver();
    expect(solver3.attachWebGpuDevice(mock3.device)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(solver3.backend).toBe("cpu");
    expect(solver3.gpuFallbackReason).toMatch(/validation error during pipeline creation: bad binding/);
  });

  it("refuses devices lacking explicit-layout APIs and records why", () => {
    const solver = makeSolver();
    const noLayout = createRecordingDevice({ omit: ["createBindGroupLayout"] });
    expect(solver.attachWebGpuDevice(noLayout.device)).toBe(false);
    expect(solver.backend).toBe("cpu");
    expect(solver.gpuFallbackReason).toMatch(/createBindGroupLayout/);
    expect(solver.positions.length).toBe(64 * 3);

    const ok = createRecordingDevice();
    expect(solver.attachWebGpuDevice(ok.device)).toBe(true);
    expect(solver.gpuFallbackReason).toBeUndefined();
  });

  it("detachWebGpuDevice destroys every buffer and resumes CPU stepping from the landed state", async () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    solver.emitBlock([0, 2, 0], [2, 2, 2], 0.1);
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    solver.step(1 / 60);
    mock.resolveMaps((buf) => writeStaging(buf, 8, () => ({ p: [0, 3, 0], v: [0, 0, 0], jp: 1 })));
    await solver.whenGpuIdle();
    solver.detachWebGpuDevice();
    expect(solver.backend).toBe("cpu");
    expect(solver.gpuFallbackReason).toBeUndefined();
    expect(mock.buffers.every((b) => b.destroyed)).toBe(true);
    expect(Array.from(solver.deformF.slice(0, 9))).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(solver.positions[1]).toBeCloseTo(3, 6);
    const stats = solver.step(1 / 60);
    expect(stats.backend).toBe("cpu");
    expect(solver.positions[1]).toBeLessThan(3); // gravity on the CPU
  });

  it("setSolverBudget validates its fields, drops extra CPU particles deterministically and changes dispatched substeps", () => {
    const solver = makeSolver();
    expect(solver.solverBudget).toEqual({ substeps: 3, particleCap: 64 });
    expect(() => solver.setSolverBudget({ substeps: 0 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ substeps: 1.5 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ substeps: 65 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ particleCap: 0 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ particleCap: 65 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ particleCap: Number.NaN })).toThrow(RangeError);

    solver.emitBlock([0, 2, 0], [4, 4, 4], 0.1);
    expect(solver.count).toBe(64);
    const first = solver.positions.slice(0, 32 * 3);
    solver.setSolverBudget({ particleCap: 32, substeps: 2 });
    expect(solver.solverBudget).toEqual({ substeps: 2, particleCap: 32 });
    expect(solver.count).toBe(32);
    expect(solver.positions.slice(0, 32 * 3)).toEqual(first);
    expect(solver.emitBlock([0, 1, 0], [1, 1, 1])).toBe(0);
    expect(solver.step(1 / 60).activeParticles).toBe(32);

    // On WebGPU the cap is deferred; substeps apply immediately.
    const mock = createRecordingDevice();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    expect(solver.emitBlock([0, 2.5, 0], [10, 10, 1], 0.05)).toBe(100);
    solver.step(1 / 60);
    expect(mock.submits[0]!.dispatches).toHaveLength(2 * 4);
    mock.setFailBeginPass(true);
    expect(solver.step(1 / 60).activeParticles).toBe(32);
  });

  it("MLS_MPM_WGSL validates under naga when installed", async () => {
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir, homedir } = await import("node:os");
    const { join } = await import("node:path");
    const candidates = ["naga", join(homedir(), ".cargo", "bin", "naga")];
    const naga = candidates.find((bin) => {
      try {
        execFileSync(bin, ["--version"], { stdio: "pipe" });
        return true;
      } catch {
        return false;
      }
    });
    if (!naga) return; // naga not installed: static checks elsewhere still run
    const file = join(mkdtempSync(join(tmpdir(), "mls-mpm-wgsl-")), "mls-mpm.wgsl");
    writeFileSync(file, MLS_MPM_WGSL);
    expect(() => execFileSync(naga, [file], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
  });
});
