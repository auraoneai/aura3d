/**
 * GpuAvbdSolver WebGPU path: explicit layouts, per-slot uniform params, real readback into
 * `bodies[]`/`welds[]`, generation-guarded discards, and CPU fallback on errors / device loss.
 * Uses a recording mock device (no shader execution); copies run at submit time.
 */
import { describe, expect, it } from "vitest";
import { GPU_AVBD_WGSL, GpuAvbdSolver } from "../../../packages/physics/src/gpu/GpuAvbdSolver.js";
import { buildBrickWallSpec } from "../../../packages/physics/src/destruction/AvbdDestruction.js";
import type { WebGpuComputeDeviceLike } from "../../../packages/physics/src/gpu/NeuralDeformables.js";

const MAP_READ = 0x0001;
const UNIFORM = 0x0040;
const SLOT_STRIDE = 256;
const BODY_FLOATS = 40;
const WELD_FLOATS = 28;

interface MockBuffer {
  readonly id: number;
  readonly label: string;
  readonly size: number;
  readonly usage: number;
  readonly data: Uint8Array;
  destroyed: boolean;
  mapPending: boolean;
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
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

interface MockOptions {
  readonly failBeginPass?: boolean;
  readonly omit?: readonly string[];
  readonly lost?: Promise<{ reason?: string; message?: string }>;
}

function createRecordingDevice(options: MockOptions = {}) {
  let nextId = 0;
  const buffers: MockBuffer[] = [];
  const bindGroups: MockBindGroup[] = [];
  const bindGroupLayouts: { entries: readonly { binding: number; buffer?: { type?: string } }[] }[] = [];
  const pipelineLayouts: unknown[] = [];
  const pipelines: { label?: string; layout: unknown; entryPoint: string }[] = [];
  const writes: { buffer: MockBuffer; offset: number; bytes: Uint8Array }[] = [];
  const submits: { dispatches: Dispatch[]; copies: { src: MockBuffer; dst: MockBuffer; size: number }[] }[] = [];
  const pendingMaps: { buffer: MockBuffer; resolve: () => void; reject: (e: unknown) => void }[] = [];
  let failBeginPass = options.failBeginPass ?? false;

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
      submit(commands: readonly { dispatches: Dispatch[]; copies: { src: MockBuffer; dst: MockBuffer; size: number }[] }[]) {
        for (const cmd of commands) {
          for (const c of cmd.copies) {
            if (c.dst.mapPending) throw new Error(`copy into pending-map buffer ${c.dst.label}`);
            c.dst.data.set(c.src.data.subarray(0, c.size));
          }
          submits.push(cmd);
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
        getMappedRange() {
          return buf.data.slice().buffer;
        },
        unmap() {
          buf.mapPending = false;
        },
        destroy() {
          buf.destroyed = true;
        }
      };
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
      const copies: { src: MockBuffer; dst: MockBuffer; size: number }[] = [];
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
          if (srcOffset !== 0 || dstOffset !== 0) throw new Error("unexpected copy offsets");
          copies.push({ src, dst, size });
        },
        finish() {
          return { dispatches, copies };
        }
      };
    }
  };
  if (options.lost) device.lost = options.lost;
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

function makeSolver(): GpuAvbdSolver {
  return new GpuAvbdSolver({ material: "brick", groundY: 0 }).createStructure(buildBrickWallSpec(3, 3, { staticBase: true }));
}

function slotParams(paramsBuf: MockBuffer, offset: number) {
  const f32 = new Float32Array(paramsBuf.data.buffer, offset, 16);
  const u32 = new Uint32Array(paramsBuf.data.buffer, offset, 16);
  return {
    gravity: [f32[0], f32[1], f32[2]],
    h: f32[3]!,
    invH: f32[4]!,
    invH2: f32[5]!,
    gamma: f32[6]!,
    beta: f32[7]!,
    linDamp: f32[8]!,
    angDamp: f32[9]!,
    groundY: f32[10]!,
    kMax: f32[11]!,
    bodyCount: u32[12]!,
    weldCount: u32[13]!,
    colorOffset: u32[14]!,
    colorCount: u32[15]!
  };
}

describe("GpuAvbdSolver — WebGPU path", () => {
  it("builds an explicit bind group layout / pipeline layout matching GPU_AVBD_WGSL", () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    expect(solver.backend).toBe("webgpu");
    expect(solver.gpuFallbackReason).toBeUndefined();

    expect(mock.bindGroupLayouts).toHaveLength(1);
    const types = mock.bindGroupLayouts[0]!.entries.map((e) => [e.binding, e.buffer?.type]);
    expect(types).toEqual([
      [0, "uniform"],
      [1, "storage"],
      [2, "storage"],
      [3, "read-only-storage"],
      [4, "read-only-storage"]
    ]);
    // WGSL declares the same access modes.
    expect(GPU_AVBD_WGSL).toMatch(/@binding\(0\) var<uniform> params/);
    expect(GPU_AVBD_WGSL).toMatch(/@binding\(1\) var<storage, read_write> bodies/);
    expect(GPU_AVBD_WGSL).toMatch(/@binding\(2\) var<storage, read_write> welds/);
    expect(GPU_AVBD_WGSL).toMatch(/@binding\(3\) var<storage, read> colorIndices/);
    expect(GPU_AVBD_WGSL).toMatch(/@binding\(4\) var<storage, read> bodyIncidentWelds/);

    expect(mock.pipelineLayouts).toHaveLength(1);
    expect(mock.pipelines).toHaveLength(5);
    for (const p of mock.pipelines) {
      expect(p.layout).not.toBe("auto");
      expect(p.layout).toBe(mock.pipelineLayouts[0]);
    }
  });

  it("sets pipeline + bind group before every dispatch, with per-slot color params and CPU-identical scalars", () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    solver.setSolverBudget({ iterations: 3, substeps: 2 });
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    const packed = solver.packGpuBuffers();
    const bodyColors = packed.bodyColorOffsets.length / 2;
    const weldColors = packed.constraintColorOffsets.length / 2;
    expect(bodyColors).toBeGreaterThan(1);
    expect(weldColors).toBeGreaterThan(1);

    const stats = solver.step(0.1); // clamped to 0.05
    expect(stats.backend).toBe("webgpu");
    expect(mock.submits).toHaveLength(1);
    const { dispatches, copies } = mock.submits[0]!;
    // Per substep: warm + predict + iterations*(B+W) + fracture + velocity
    expect(dispatches).toHaveLength(2 * (2 + 3 * (bodyColors + weldColors) + 2));
    expect(stats.dispatchedColorPasses).toBe(2 * 3 * (bodyColors + weldColors));

    const paramsBuf = mock.buffers.find((b) => (b.usage & UNIFORM) !== 0 && !b.destroyed)!;
    for (const d of dispatches) {
      expect(d.pipeline).not.toBeNull();
      expect(d.bindGroup).not.toBeNull();
      const uniformEntry = d.bindGroup!.entries.find((e) => e.binding === 0)!;
      expect(uniformEntry.resource.buffer).toBe(paramsBuf);
      expect(uniformEntry.resource.offset! % SLOT_STRIDE).toBe(0);
      expect(uniformEntry.resource.size).toBe(64);
      expect(d.bindGroup!.entries.map((e) => e.binding)).toEqual([0, 1, 2, 3, 4]);
    }

    // Exact CPU order for substep 0.
    const seq = dispatches.slice(0, dispatches.length / 2).map((d) => d.pipeline!.entryPoint);
    const expected: string[] = ["avbd_warmstart_welds", "avbd_predict_bodies"];
    for (let it = 0; it < 3; it++) {
      for (let c = 0; c < bodyColors; c++) expected.push("avbd_primal_color_pass");
      for (let c = 0; c < weldColors; c++) expected.push("avbd_dual_color_pass");
    }
    expected.push("avbd_fracture_and_derive_velocity", "avbd_fracture_and_derive_velocity");
    expect(seq).toEqual(expected);

    // Primal/dual slots carry the shared colorIndices offsets (weld groups follow body groups).
    const primal = dispatches.filter((d) => d.pipeline!.entryPoint === "avbd_primal_color_pass").slice(0, bodyColors);
    const dual = dispatches.filter((d) => d.pipeline!.entryPoint === "avbd_dual_color_pass").slice(0, weldColors);
    const bodyIdxLen = packed.bodyColorIndices.length;
    primal.forEach((d, c) => {
      const p = slotParams(paramsBuf, d.bindGroup!.entries[0]!.resource.offset!);
      expect(p.colorOffset).toBe(packed.bodyColorOffsets[c * 2]);
      expect(p.colorCount).toBe(packed.bodyColorOffsets[c * 2 + 1]);
      expect(d.x).toBe(Math.ceil(p.colorCount / 64));
    });
    dual.forEach((d, c) => {
      const p = slotParams(paramsBuf, d.bindGroup!.entries[0]!.resource.offset!);
      expect(p.colorOffset).toBe(bodyIdxLen + packed.constraintColorOffsets[c * 2]!);
      expect(p.colorCount).toBe(packed.constraintColorOffsets[c * 2 + 1]);
    });
    const colorBuf = mock.byLabel("aura3d-avbd-color-indices");
    const total = bodyIdxLen + packed.constraintColorIndices.length;
    expect(Array.from(new Uint32Array(colorBuf.data.buffer, 0, total))).toEqual([
      ...packed.bodyColorIndices,
      ...packed.constraintColorIndices
    ]);

    // Fracture vs velocity phase slots, and scalars matching the CPU reference math.
    const finals = dispatches.slice(0, dispatches.length / 2).slice(-2);
    const fracture = slotParams(paramsBuf, finals[0]!.bindGroup!.entries[0]!.resource.offset!);
    const derive = slotParams(paramsBuf, finals[1]!.bindGroup!.entries[0]!.resource.offset!);
    expect(fracture.colorOffset).toBe(0);
    expect(derive.colorOffset).toBe(1);
    const h = 0.05 / 2;
    expect(fracture.h).toBeCloseTo(h, 7);
    expect(fracture.invH).toBeCloseTo(1 / h, 3);
    expect(fracture.invH2).toBeCloseTo(1 / (h * h), 0);
    expect(fracture.gamma).toBeCloseTo(0.99, 6);
    expect(fracture.beta).toBe(12000);
    expect(fracture.linDamp).toBeCloseTo(Math.pow(0.992, 1 / 2), 6);
    expect(fracture.angDamp).toBeCloseTo(Math.pow(0.985, 1 / 2), 6);
    expect(fracture.kMax).toBe(2e7);
    expect(fracture.groundY).toBe(0);
    expect(fracture.gravity[1]).toBeCloseTo(-9.81, 5);
    expect(fracture.bodyCount).toBe(solver.bodies.length);
    expect(fracture.weldCount).toBe(solver.welds.length);

    // Readback copies were encoded after the compute pass.
    expect(copies.map((c) => c.dst.label)).toEqual(["aura3d-avbd-bodies-readback", "aura3d-avbd-welds-readback"]);
  });

  it("does not advance CPU state while attached and keeps at most one readback in flight", async () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    const before = solver.bodies.map((b) => [...b.position, ...b.rotation, ...b.velocity]);

    const s1 = solver.step(1 / 60);
    expect(s1.step).toBe(1);
    expect(solver.gpuPendingReadback).toBe(true);
    const s2 = solver.step(1 / 60);
    expect(s2.step).toBe(2);
    expect(mock.submits).toHaveLength(2);
    expect(mock.submits[1]!.copies).toHaveLength(0); // no second readback while one is pending
    expect(mock.submits[1]!.dispatches.length).toBeGreaterThan(0); // but still dispatched
    expect(solver.bodies.map((b) => [...b.position, ...b.rotation, ...b.velocity])).toEqual(before);

    expect(mock.resolveMaps()).toBe(2);
    await solver.whenGpuIdle();
    expect(solver.gpuPendingReadback).toBe(false);
    solver.step(1 / 60);
    expect(mock.submits[2]!.copies).toHaveLength(2); // next readback scheduled
  });

  it("lands a resolved readback into bodies[] / welds[] and emits fracture events", async () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    const target = solver.bodies.length - 1;
    const bindGroupsBefore = mock.bindGroups.length;
    solver.step(1 / 60);

    mock.resolveMaps((buf) => {
      if (buf.label === "aura3d-avbd-bodies-readback") {
        const f = new Float32Array(buf.data.buffer);
        const o = target * BODY_FLOATS;
        f[o] = 7.5; f[o + 1] = 3.25; f[o + 2] = -1.5;
        f[o + 4] = 0; f[o + 5] = 0.6; f[o + 6] = 0; f[o + 7] = 0.8;
        f[o + 8] = 1; f[o + 9] = 2; f[o + 10] = 3;
        f[o + 12] = 0.1; f[o + 13] = 0.2; f[o + 14] = 0.3;
      } else {
        const f = new Float32Array(buf.data.buffer);
        const u = new Uint32Array(buf.data.buffer);
        u[2] = 1; // weld 0 broken
        f[25] = 1.4; f[26] = 900; f[27] = 120;
        f[WELD_FLOATS + 25] = 0.3;
      }
    });
    await solver.whenGpuIdle();

    const b = solver.bodies[target]!;
    expect(b.position).toEqual([7.5, 3.25, -1.5]);
    expect(b.rotation[1]).toBeCloseTo(0.6, 6);
    expect(b.rotation[3]).toBeCloseTo(0.8, 6);
    expect(b.velocity).toEqual([1, 2, 3]);
    expect(b.angularVelocity[2]).toBeCloseTo(0.3, 6);

    const w0 = solver.welds[0]!;
    expect(w0.broken).toBe(true);
    expect(w0.lastStressRatio).toBeCloseTo(1.4, 6);
    expect(solver.welds[1]!.lastStressRatio).toBeCloseTo(0.3, 6);
    expect(solver.fractureEvents).toHaveLength(1);
    const ev = solver.fractureEvents[0]!;
    expect(ev).toMatchObject({ step: 1, weldIndex: 0, bodyA: w0.bodyA, bodyB: w0.bodyB, force: 900, torque: 120 });
    expect(ev.stressRatio).toBeCloseTo(1.4, 6);
    expect(ev.time).toBeCloseTo(1 / 60, 6);
    expect(ev.anchorWorld).toHaveLength(3);

    const stats = solver.step(1 / 60);
    expect(stats.fracturedThisStep).toBe(1);
    expect(stats.brokenWelds).toBe(1);
    expect(stats.maxStressRatio).toBeCloseTo(1.4, 6);
    // Coloring changed after the fracture -> bind groups rebuilt.
    expect(mock.bindGroups.length).toBeGreaterThan(bindGroupsBefore);

    // A second readback reporting the same broken weld does not duplicate the event.
    mock.resolveMaps((buf) => {
      if (buf.label === "aura3d-avbd-welds-readback") new Uint32Array(buf.data.buffer)[2] = 1;
    });
    await solver.whenGpuIdle();
    expect(solver.fractureEvents).toHaveLength(1);
    expect(solver.step(1 / 60).fracturedThisStep).toBe(0);
  });

  it("discards an in-flight readback after a CPU mutation and re-uploads before the next dispatch", async () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    const target = solver.bodies.length - 1;
    const bodyBuf = mock.byLabel("aura3d-avbd-bodies");
    solver.step(1 / 60);

    solver.applyImpulse(target, [0, 0, 10]);
    const expectedVz = 10 * solver.bodies[target]!.invMass;
    const posBefore = [...solver.bodies[target]!.position];

    mock.resolveMaps((buf) => {
      if (buf.label === "aura3d-avbd-bodies-readback") {
        const f = new Float32Array(buf.data.buffer);
        f[target * BODY_FLOATS] = 99;
        f[target * BODY_FLOATS + 10] = -5;
      }
    });
    await solver.whenGpuIdle();
    expect(solver.bodies[target]!.position).toEqual(posBefore); // stale readback dropped
    expect(solver.bodies[target]!.velocity[2]).toBeCloseTo(expectedVz, 9);

    const writesBefore = mock.writes.length;
    solver.step(1 / 60);
    const upload = mock.writes.slice(writesBefore).find((w) => w.buffer === bodyBuf);
    expect(upload).toBeDefined();
    const uploaded = new Float32Array(upload!.bytes.buffer);
    expect(uploaded[target * BODY_FLOATS + 10]).toBeCloseTo(expectedVz, 5);

    // External direct edits + markCpuStateDirty behave the same way.
    mock.resolveMaps();
    await solver.whenGpuIdle();
    solver.step(1 / 60);
    solver.bodies[target]!.position[1] = 42;
    solver.markCpuStateDirty();
    mock.resolveMaps((buf) => {
      if (buf.label === "aura3d-avbd-bodies-readback") new Float32Array(buf.data.buffer)[target * BODY_FLOATS + 1] = -3;
    });
    await solver.whenGpuIdle();
    expect(solver.bodies[target]!.position[1]).toBe(42);
    const w2 = mock.writes.length;
    solver.step(1 / 60);
    const upload2 = mock.writes.slice(w2).find((w) => w.buffer === bodyBuf)!;
    expect(new Float32Array(upload2.bytes.buffer)[target * BODY_FLOATS + 1]).toBe(42);

    // Steady frames do not re-upload bodies.
    mock.resolveMaps();
    await solver.whenGpuIdle();
    const w3 = mock.writes.length;
    solver.step(1 / 60);
    expect(mock.writes.slice(w3).some((w) => w.buffer === bodyBuf)).toBe(false);
  });

  it("falls back to the CPU path with gpuFallbackReason when encoding throws", () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    mock.setFailBeginPass(true);
    const y0 = solver.bodies.map((b) => b.position[1]);
    solver.applyImpulse(solver.bodies.length - 1, [0, 30, 0]);

    const stats = solver.step(1 / 60);
    expect(stats.backend).toBe("cpu");
    expect(solver.backend).toBe("cpu");
    expect(solver.gpuFallbackReason).toMatch(/simulated encoder failure/);
    expect(solver.bodies.map((b) => b.position[1])).not.toEqual(y0); // CPU ran this step
    expect(mock.buffers.every((b) => b.destroyed)).toBe(true);
    expect(solver.gpuPendingReadback).toBe(false);
  });

  it("falls back when device.lost resolves or a readback map rejects", async () => {
    let lose!: (info: { reason?: string; message?: string }) => void;
    const lost = new Promise<{ reason?: string; message?: string }>((r) => (lose = r));
    const mock = createRecordingDevice({ lost });
    const solver = makeSolver();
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
    expect(solver2.attachWebGpuDevice(mock2.device)).toBe(true);
    solver2.step(1 / 60);
    mock2.rejectMaps(new Error("map aborted"));
    await solver2.whenGpuIdle();
    expect(solver2.backend).toBe("cpu");
    expect(solver2.gpuFallbackReason).toMatch(/readback failed: map aborted/);
  });

  it("refuses devices lacking explicit-layout or readback APIs and records why", () => {
    const solver = makeSolver();
    const noLayout = createRecordingDevice({ omit: ["createBindGroupLayout"] });
    expect(solver.attachWebGpuDevice(noLayout.device)).toBe(false);
    expect(solver.backend).toBe("cpu");
    expect(solver.gpuFallbackReason).toMatch(/createBindGroupLayout/);

    const ok = createRecordingDevice();
    expect(solver.attachWebGpuDevice(ok.device)).toBe(true);
    expect(solver.gpuFallbackReason).toBeUndefined();
  });

  it("detachWebGpuDevice destroys every buffer and resumes CPU stepping", () => {
    const mock = createRecordingDevice();
    const solver = makeSolver();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    solver.step(1 / 60);
    solver.detachWebGpuDevice();
    expect(solver.backend).toBe("cpu");
    expect(solver.gpuFallbackReason).toBeUndefined();
    expect(mock.buffers.length).toBeGreaterThan(0);
    expect(mock.buffers.every((b) => b.destroyed)).toBe(true);
    const z = solver.bodies.map((b) => b.position.join());
    solver.applyImpulse(solver.bodies.length - 1, [0, 0, 50]);
    expect(solver.step(1 / 60).backend).toBe("cpu");
    expect(solver.bodies.map((b) => b.position.join())).not.toEqual(z);
  });

  it("setSolverBudget validates positive integers and changes the dispatched work", () => {
    const solver = makeSolver();
    expect(solver.solverBudget).toEqual({ iterations: 10, substeps: 2 });
    expect(() => solver.setSolverBudget({ iterations: 0 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ iterations: 2.5 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ substeps: 0 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ substeps: Number.NaN })).toThrow(RangeError);
    solver.setSolverBudget({ iterations: 4 });
    expect(solver.solverBudget).toEqual({ iterations: 4, substeps: 2 });
    solver.setSolverBudget({ substeps: 1 });

    const cpuStats = solver.step(1 / 60);
    const packed = solver.packGpuBuffers();
    const colors = packed.bodyColorOffsets.length / 2 + packed.constraintColorOffsets.length / 2;
    expect(cpuStats.dispatchedColorPasses).toBe(4 * colors);

    const mock = createRecordingDevice();
    expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
    expect(solver.step(1 / 60).dispatchedColorPasses).toBe(4 * colors);
  });

  it("GPU_AVBD_WGSL validates under naga when installed", async () => {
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
    const file = join(mkdtempSync(join(tmpdir(), "gpu-avbd-wgsl-")), "gpu-avbd.wgsl");
    writeFileSync(file, GPU_AVBD_WGSL);
    expect(() => execFileSync(naga, [file], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
  });
});
