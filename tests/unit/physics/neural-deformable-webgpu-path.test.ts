/**
 * NeuralDeformableSolver WebGPU path: explicit layouts, per-slot uniform params, graph-colored
 * constraint passes, real readback into `positions`/`normals`, GPU tears applied to `indices`,
 * generation-guarded discards, solver budget, and CPU fallback on errors / device loss.
 * Uses a recording mock device (no shader execution); copies run at submit time.
 */
import { describe, expect, it } from "vitest";
import {
  NEURAL_DEFORMABLE_WGSL,
  NeuralDeformableSolver,
  bakeMeshToSdf3D,
  type NeuralDeformableOptions,
  type WebGpuComputeDeviceLike
} from "../../../packages/physics/src/gpu/NeuralDeformables.js";

const MAP_READ = 0x0001;
const SLOT_STRIDE = 1024;
const PARAMS_BYTES = 160 + 48 * 16;
const VERTEX_FLOATS = 16;
const EDGE_WORDS = 16;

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

interface MockTexture {
  readonly descriptor: Record<string, unknown>;
  destroyed: boolean;
  createView(): { texture: MockTexture };
  destroy(): void;
}

interface MockBindGroup {
  readonly label?: string;
  readonly layout: unknown;
  readonly entries: readonly { readonly binding: number; readonly resource: { buffer?: MockBuffer; offset?: number; size?: number; texture?: MockTexture } }[];
}

interface Pipeline {
  readonly label?: string;
  readonly layout: unknown;
  readonly entryPoint: string;
}

interface Dispatch {
  readonly pipeline: Pipeline | null;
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
  readonly omit?: readonly string[];
  readonly lost?: Promise<{ reason?: string; message?: string }>;
  readonly errorScopes?: boolean;
}

function createRecordingDevice(options: MockOptions = {}) {
  let nextId = 0;
  const buffers: MockBuffer[] = [];
  const textures: MockTexture[] = [];
  const textureWrites: { origin: unknown; bytes: number; size: readonly number[] }[] = [];
  const bindGroups: MockBindGroup[] = [];
  const bindGroupLayouts: { entries: readonly { binding: number; buffer?: { type?: string; minBindingSize?: number }; texture?: { sampleType?: string; viewDimension?: string } }[] }[] = [];
  const pipelines: Pipeline[] = [];
  const writes: { buffer: MockBuffer; offset: number; bytes: Uint8Array }[] = [];
  const submits: { dispatches: Dispatch[]; copies: Copy[] }[] = [];
  const pendingMaps: { buffer: MockBuffer; resolve: () => void; reject: (e: unknown) => void }[] = [];
  const scopeErrors: ({ message: string } | null)[] = [];
  let scopeDepth = 0;
  let failBeginPass = false;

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
        if (buffer.destroyed) throw new Error(`writeBuffer on destroyed ${buffer.label}`);
        if (offset + bytes.byteLength > buffer.size) throw new Error(`writeBuffer overflow on ${buffer.label}`);
        buffer.data.set(bytes, offset);
        writes.push({ buffer, offset, bytes });
      },
      writeTexture(destination: { texture: MockTexture; origin?: unknown }, data: ArrayBufferView, _layout: unknown, size: readonly number[]) {
        textureWrites.push({ origin: destination.origin, bytes: data.byteLength, size });
      },
      submit(commands: readonly { dispatches: Dispatch[]; copies: Copy[] }[]) {
        for (const cmd of commands) {
          for (const c of cmd.copies) {
            if (c.dst.mapPending) throw new Error(`copy into pending-map buffer ${c.dst.label}`);
            if (c.srcOffset + c.size > c.src.size || c.dstOffset + c.size > c.dst.size) throw new Error("copy out of range");
            if (c.size % 4 !== 0 || c.dstOffset % 4 !== 0) throw new Error("unaligned copy");
            c.dst.data.set(c.src.data.subarray(c.srcOffset, c.srcOffset + c.size), c.dstOffset);
          }
          submits.push(cmd);
        }
      }
    },
    createBuffer(desc: { label?: string; size: number; usage: number }): MockBuffer {
      if (desc.size <= 0) throw new Error(`zero-size buffer ${desc.label}`);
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
    createTexture(descriptor: Record<string, unknown>): MockTexture {
      const tex: MockTexture = {
        descriptor,
        destroyed: false,
        createView() {
          return { texture: tex };
        },
        destroy() {
          tex.destroyed = true;
        }
      };
      textures.push(tex);
      return tex;
    },
    createShaderModule(desc: { code: string }) {
      return { code: desc.code };
    },
    createBindGroupLayout(desc: (typeof bindGroupLayouts)[number]) {
      bindGroupLayouts.push(desc);
      return desc;
    },
    createPipelineLayout(desc: { bindGroupLayouts: readonly unknown[] }) {
      return { bindGroupLayouts: desc.bindGroupLayouts };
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
          let pipeline: Pipeline | null = null;
          let bindGroup: MockBindGroup | null = null;
          return {
            setPipeline(p: Pipeline) {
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
  if (options.errorScopes) {
    device.pushErrorScope = () => {
      scopeDepth++;
    };
    device.popErrorScope = () => {
      scopeDepth--;
      return Promise.resolve(scopeErrors.shift() ?? null);
    };
  }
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

  return {
    device: device as unknown as WebGpuComputeDeviceLike,
    buffers,
    textures,
    textureWrites,
    bindGroups,
    bindGroupLayouts,
    pipelines,
    writes,
    submits,
    pendingMaps,
    scopeErrors,
    get scopeDepth() {
      return scopeDepth;
    },
    resolveMaps,
    rejectMaps(error: unknown) {
      for (const m of pendingMaps.splice(0)) m.reject(error);
    },
    setFailBeginPass(v: boolean) {
      failBeginPass = v;
    },
    byLabel(label: string) {
      return buffers.filter((b) => b.label === label && !b.destroyed).at(-1)!;
    }
  };
}

type Mock = ReturnType<typeof createRecordingDevice>;

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function slotOf(dispatch: Dispatch): number {
  const entry = dispatch.bindGroup!.entries.find((e) => e.binding === 0)!;
  return entry.resource.offset! / SLOT_STRIDE;
}

function slotParams(mock: Mock, slot: number) {
  const buf = mock.byLabel("aura3d-deformable-params");
  const f32 = new Float32Array(buf.data.buffer, slot * SLOT_STRIDE, PARAMS_BYTES / 4);
  const u32 = new Uint32Array(buf.data.buffer, slot * SLOT_STRIDE, PARAMS_BYTES / 4);
  return {
    dt: f32[0]!,
    invDt: f32[1]!,
    damping: f32[2]!,
    dragScale: f32[3]!,
    gravity: [f32[4]!, f32[5]!, f32[6]!],
    wind: [f32[8]!, f32[9]!, f32[10]!],
    contactMargin: f32[12]!,
    groundY: f32[13]!,
    tearThreshold: f32[14]!,
    time: f32[15]!,
    alphaDeviatoric: f32[16]!,
    alphaHydrostatic: f32[17]!,
    gamma: f32[18]!,
    vertexCount: u32[21]!,
    midCount: u32[22]!,
    coarseCount: u32[23]!,
    mode: u32[24]!,
    phase: u32[25]!,
    colorOffset: u32[26]!,
    colorCount: u32[27]!,
    colliderCount: u32[28]!,
    strandCount: u32[29]!,
    stepIndex: u32[30]!,
    tetSection: u32[32]!,
    strandSection: u32[33]!,
    rodRestSection: u32[34]!,
    colliderSection: u32[35]!
  };
}

/** Normals the CPU reference would compute from `positions` + `indices` (area-weighted, normalized). */
function expectedNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const n = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
    const e1 = [positions[b]! - positions[a]!, positions[b + 1]! - positions[a + 1]!, positions[b + 2]! - positions[a + 2]!];
    const e2 = [positions[c]! - positions[a]!, positions[c + 1]! - positions[a + 1]!, positions[c + 2]! - positions[a + 2]!];
    const cx = e1[1]! * e2[2]! - e1[2]! * e2[1]!;
    const cy = e1[2]! * e2[0]! - e1[0]! * e2[2]!;
    const cz = e1[0]! * e2[1]! - e1[1]! * e2[0]!;
    for (const o of [a, b, c]) {
      n[o] = n[o]! + cx; n[o + 1] = n[o + 1]! + cy; n[o + 2] = n[o + 2]! + cz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const len = Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!);
    if (len > 1e-8) {
      n[i] = n[i]! / len; n[i + 1] = n[i + 1]! / len; n[i + 2] = n[i + 2]! / len;
    } else {
      n[i] = 0; n[i + 1] = 1; n[i + 2] = 0;
    }
  }
  return n;
}

function attached(options: NeuralDeformableOptions, mockOptions: MockOptions = {}) {
  const mock = createRecordingDevice(mockOptions);
  const solver = new NeuralDeformableSolver(options);
  expect(solver.attachWebGpuDevice(mock.device)).toBe(true);
  return { mock, solver };
}

/** Staging section offsets for a solver (mirrors the documented staging layout). */
function stagingLayout(solver: NeuralDeformableSolver, edgeCount: number) {
  const vertexBytes = solver.vertexCount * VERTEX_FLOATS * 4;
  const couplingBytes = solver.vertexCount * 32;
  const coupling = vertexBytes;
  const stats = coupling + couplingBytes;
  const edges = stats + 32;
  return { vertexBytes, coupling, stats, edges, edgeBytes: edgeCount * EDGE_WORDS * 4 };
}

function sphereMesh(radius: number, rings: number, sectors: number) {
  const positions: number[] = [0, radius, 0];
  for (let r = 1; r < rings; r++) {
    const phi = (Math.PI * r) / rings;
    for (let s = 0; s < sectors; s++) {
      const theta = (2 * Math.PI * s) / sectors;
      positions.push(radius * Math.sin(phi) * Math.cos(theta), radius * Math.cos(phi), radius * Math.sin(phi) * Math.sin(theta));
    }
  }
  positions.push(0, -radius, 0);
  const south = positions.length / 3 - 1;
  const indices: number[] = [];
  for (let s = 0; s < sectors; s++) indices.push(0, 1 + ((s + 1) % sectors), 1 + s);
  for (let r = 0; r < rings - 2; r++) {
    for (let s = 0; s < sectors; s++) {
      const a = 1 + r * sectors + s, b = 1 + r * sectors + ((s + 1) % sectors);
      const c = a + sectors, d = b + sectors;
      indices.push(a, b, c, b, d, c);
    }
  }
  const last = 1 + (rings - 2) * sectors;
  for (let s = 0; s < sectors; s++) indices.push(south, last + s, last + ((s + 1) % sectors));
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

describe("NeuralDeformableSolver — WebGPU path", () => {
  it("builds an explicit bind group layout / pipeline layout matching NEURAL_DEFORMABLE_WGSL", () => {
    const { mock, solver } = attached({ mode: "softbody" });
    expect(solver.backend).toBe("webgpu");
    expect(solver.gpuFallbackReason).toBeUndefined();

    expect(mock.bindGroupLayouts).toHaveLength(1);
    const entries = mock.bindGroupLayouts[0]!.entries;
    expect(entries.map((e) => [e.binding, e.buffer?.type ?? e.texture?.viewDimension])).toEqual([
      [0, "uniform"],
      [1, "storage"],
      [2, "storage"],
      [3, "storage"],
      [4, "storage"],
      [5, "storage"],
      [6, "storage"],
      [7, "read-only-storage"],
      [8, "3d"]
    ]);
    expect(entries[0]!.buffer!.minBindingSize).toBe(PARAMS_BYTES);
    expect(entries[8]!.texture!.sampleType).toBe("unfilterable-float");
    expect(NEURAL_DEFORMABLE_WGSL).toMatch(/@binding\(0\) var<uniform> params: DeformableParams/);
    expect(NEURAL_DEFORMABLE_WGSL).toMatch(/@binding\(1\) var<storage, read_write> vertices/);
    expect(NEURAL_DEFORMABLE_WGSL).toMatch(/@binding\(6\) var<storage, read_write> stats/);
    expect(NEURAL_DEFORMABLE_WGSL).toMatch(/@binding\(7\) var<storage, read> staticData/);
    expect(NEURAL_DEFORMABLE_WGSL).toMatch(/@binding\(8\) var sdfVolume: texture_3d<f32>/);
    expect(NEURAL_DEFORMABLE_WGSL).not.toMatch(/sampler/);

    expect(mock.pipelines.map((p) => p.entryPoint)).toEqual([
      "predict_and_vcycle_fine",
      "multigrid_restrict",
      "multigrid_coarse_neural_solve",
      "multigrid_prolongate",
      "solve_constraints_and_sdf_contact"
    ]);
    for (const p of mock.pipelines) {
      expect(p.layout).not.toBe("auto");
      expect(p.layout).toBeTruthy();
    }
    // Every bind group binds every layout entry; binding 0 is a 256-aligned uniform slot.
    for (const bg of mock.bindGroups) {
      expect(bg.entries.map((e) => e.binding)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
      const params = bg.entries[0]!.resource;
      expect(params.offset! % SLOT_STRIDE).toBe(0);
      expect(params.size).toBe(PARAMS_BYTES);
      expect(bg.entries[8]!.resource.texture).toBe(mock.textures.at(-1));
    }
  });

  it("sets pipeline + bind group before every dispatch and encodes the per-substep pass sequence", () => {
    const { mock, solver } = attached({ mode: "softbody", substeps: 3, vCycles: 2 });
    solver.step(1 / 60);
    expect(mock.submits).toHaveLength(1);
    const ds = mock.submits[0]!.dispatches;
    for (const d of ds) {
      expect(d.pipeline).not.toBeNull();
      expect(d.bindGroup).not.toBeNull();
      expect(d.x).toBeGreaterThanOrEqual(1);
    }
    // Walk the sequence: per substep predict(slot sub) ... contact(slot sub)
    const predicts = ds.filter((d) => d.pipeline!.entryPoint === "predict_and_vcycle_fine" && slotParams(mock, slotOf(d)).phase === 0);
    expect(predicts.map(slotOf)).toEqual([0, 1, 2]);
    const solves = ds.filter((d) => d.pipeline!.entryPoint === "solve_constraints_and_sdf_contact");
    const contacts = solves.filter((d) => slotParams(mock, slotOf(d)).phase === 0);
    expect(contacts.map(slotOf)).toEqual([0, 1, 2]);
    expect(ds.at(-1)!.pipeline!.entryPoint).toBe("solve_constraints_and_sdf_contact");
    expect(ds.filter((d) => d.pipeline!.entryPoint === "multigrid_restrict")).toHaveLength(3 * 2);
    expect(ds.filter((d) => d.pipeline!.entryPoint === "multigrid_prolongate")).toHaveLength(3 * 2);
    // Second V-cycle recomputes the fine residual (phase 1).
    expect(ds.filter((d) => d.pipeline!.entryPoint === "predict_and_vcycle_fine" && slotParams(mock, slotOf(d)).phase === 1)).toHaveLength(3);
    const edgePasses = solves.filter((d) => slotParams(mock, slotOf(d)).phase === 1);
    const tetPasses = solves.filter((d) => slotParams(mock, slotOf(d)).phase === 2);
    expect(edgePasses.length).toBeGreaterThan(0);
    expect(tetPasses.length).toBeGreaterThan(0);
    expect(edgePasses.length % (3 * 2)).toBe(0);
    expect(tetPasses.length % (3 * 2)).toBe(0);
    // Softbody never dispatches the rod sub-pass.
    expect(solves.filter((d) => slotParams(mock, slotOf(d)).phase === 3)).toHaveLength(0);

    // One readback copy set: vertices, coupling, stats (no edges/rods for softbody).
    const copies = mock.submits[0]!.copies;
    expect(copies.map((c) => c.src.label)).toEqual([
      "aura3d-deformable-vertices",
      "aura3d-deformable-coupling",
      "aura3d-deformable-stats"
    ]);
    expect(new Set(copies.map((c) => c.dst.label))).toEqual(new Set(["aura3d-deformable-readback"]));
  });

  it("writes uniform slot contents matching the CPU model and graph colors with disjoint vertices", () => {
    const { mock, solver } = attached({
      mode: "tearingCloth",
      weave: "silk",
      substeps: 2,
      damping: 0.9,
      wind: [0.5, 0, 1.5],
      gravity: [0, -9, 0.25],
      groundY: -1.5,
      contactMargin: 0.04,
      mesh: { gridCols: 5, gridRows: 4 }
    });
    solver.step(1 / 50);
    const ds = mock.submits[0]!.dispatches;
    const s0 = slotParams(mock, 0);
    const s1 = slotParams(mock, 1);
    expect(s0.dt).toBeCloseTo(0.01, 7);
    expect(s0.invDt).toBeCloseTo(100, 3);
    expect(s0.damping).toBeCloseTo(Math.sqrt(0.9), 6);
    expect(s0.dragScale).toBeCloseTo(Math.max(0.85, 1 - solver.getWeaveProperties().drag * 0.01), 6); // silk drag
    expect(s0.gravity).toEqual([0, -9, 0.25]);
    // Newtons per vertex: drag of the [0.5, 0, 1.5] m/s wind on one vertex's share of the cloth.
    expect(s0.wind[1]).toBe(0);
    expect(s0.wind[2]! / s0.wind[0]!).toBeCloseTo(3, 5);
    expect(s0.wind[2]!).toBeGreaterThan(0);
    expect(s0.wind[2]!).toBeLessThan(1);
    expect(s0.groundY).toBeCloseTo(-1.5, 6);
    expect(s0.contactMargin).toBeCloseTo(0.04, 6);
    expect(s0.tearThreshold).toBeCloseTo(solver.tearThreshold, 6);
    expect(s0.vertexCount).toBe(20);
    expect(s0.midCount).toBe(5);
    expect(s0.coarseCount).toBe(2);
    expect(s0.mode).toBe(2);
    expect(s0.stepIndex).toBe(1);
    expect(s0.colliderCount).toBe(0);
    // Each substep slot carries its own end time.
    expect(s0.time).toBeCloseTo(0.01, 6);
    expect(s1.time).toBeCloseTo(0.02, 6);

    // Edge color groups: every edge exactly once per sweep, no shared vertex within a color.
    const staticBuf = mock.byLabel("aura3d-deformable-static");
    const staticWords = new Uint32Array(staticBuf.data.buffer);
    const edgeWords = new Uint32Array(mock.byLabel("aura3d-deformable-edges").data.buffer);
    const firstSweep = ds
      .slice(0, ds.findIndex((d, i) => i > 0 && d.pipeline!.entryPoint === "predict_and_vcycle_fine"))
      .filter((d) => d.pipeline!.entryPoint === "solve_constraints_and_sdf_contact" && slotParams(mock, slotOf(d)).phase === 1);
    const seen = new Set<number>();
    for (const d of firstSweep) {
      const p = slotParams(mock, slotOf(d));
      expect(d.x).toBe(Math.ceil(p.colorCount / 64));
      const verts = new Set<number>();
      for (let k = 0; k < p.colorCount; k++) {
        const e = staticWords[p.colorOffset + k]!;
        expect(seen.has(e)).toBe(false);
        seen.add(e);
        const a = edgeWords[e * EDGE_WORDS]!, b = edgeWords[e * EDGE_WORDS + 1]!;
        expect(verts.has(a) || verts.has(b)).toBe(false);
        verts.add(a);
        verts.add(b);
      }
    }
    expect(seen.size).toBe(solver.edgeCount);
    // Readback includes the edge buffer for tearing cloth.
    expect(mock.submits[0]!.copies.map((c) => c.src.label)).toContain("aura3d-deformable-edges");
  });

  it("uploads the CPU state (positions, velocities, inverse masses) and packs tets and colliders", () => {
    const sphere = sphereMesh(0.5, 8, 12);
    const sdfA = bakeMeshToSdf3D(sphere.positions, sphere.indices, 32);
    const sdfB = bakeMeshToSdf3D(sphere.positions, sphere.indices, 32);
    const { mock, solver } = attached({ mode: "softbody", sdfColliders: [sdfA, sdfB] });
    const vd = new Float32Array(mock.byLabel("aura3d-deformable-vertices").data.buffer);
    for (let i = 0; i < solver.vertexCount; i++) {
      expect(vd[i * VERTEX_FLOATS]).toBe(solver.positions[i * 3]);
      expect(vd[i * VERTEX_FLOATS + 1]).toBe(solver.positions[i * 3 + 1]);
      expect(vd[i * VERTEX_FLOATS + 3]).toBe(solver.invMasses[i]);
    }
    // Two colliders stacked along z in one rgba16float 3D texture.
    expect(mock.textures).toHaveLength(1);
    expect(mock.textures[0]!.descriptor.size).toEqual([32, 32, 64]);
    expect(mock.textures[0]!.descriptor.format).toBe("rgba16float");
    expect(mock.textureWrites.map((w) => w.origin)).toEqual([[0, 0, 0], [0, 0, 32]]);
    expect(mock.textureWrites[0]!.bytes).toBe(32 ** 3 * 8);

    solver.step(1 / 60);
    const p = slotParams(mock, 0);
    expect(p.colliderCount).toBe(2);
    const words = new Uint32Array(mock.byLabel("aura3d-deformable-static").data.buffer);
    const f32 = new Float32Array(words.buffer);
    const c1 = p.colliderSection + 16;
    expect(words[c1 + 3]).toBe(32); // resolution
    expect(words[c1 + 7]).toBe(32); // z offset of the second collider
    expect(f32[c1]).toBeCloseTo(sdfB.boundsMin[0], 6);
    expect(f32[c1 + 8]).toBeCloseTo(sdfB.voxelSize[0], 6);
    // Tet record 0 matches the CPU Dm^-1 / rest volume packing (row-major, 16 words).
    const t0 = p.tetSection;
    expect(words[t0]! < solver.vertexCount && words[t0 + 3]! < solver.vertexCount).toBe(true);
    expect(f32[t0 + 13]).toBeGreaterThan(0);
  });

  it("does not advance CPU state while attached; the readback lands in positions, velocities and recomputed normals", async () => {
    const { mock, solver } = attached({ mode: "tearingCloth", mesh: { gridCols: 4, gridRows: 4 } });
    const before = solver.positions.slice();
    const stats = solver.step(1 / 60);
    expect(stats.backend).toBe("webgpu");
    expect(stats.step).toBe(1);
    expect(stats.time).toBeCloseTo(1 / 60, 9);
    expect(solver.positions).toEqual(before); // CPU solver did not run
    expect(solver.gpuPendingReadback).toBe(true);
    expect(solver.gpuReadbacksLanded).toBe(0);

    const layout = stagingLayout(solver, solver.edgeCount);
    // Simulated GPU result: bend the cloth (z = 0.3 * x^2) and give every vertex a velocity.
    expect(
      mock.resolveMaps((buf) => {
        const f = new Float32Array(buf.data.buffer, 0, layout.vertexBytes / 4);
        for (let i = 0; i < solver.vertexCount; i++) {
          const o = i * VERTEX_FLOATS;
          f[o + 2] = 0.3 * f[o]! * f[o]!;
          f[o + 4] = 0.5;
          f[o + 5] = -1;
          f[o + 6] = 0.25;
        }
      })
    ).toBe(1);
    await solver.whenGpuIdle();
    expect(solver.gpuPendingReadback).toBe(false);
    expect(solver.gpuReadbacksLanded).toBe(1);
    for (let i = 0; i < solver.vertexCount; i++) {
      expect(solver.positions[i * 3]).toBe(before[i * 3]);
      expect(solver.positions[i * 3 + 2]).toBeCloseTo(0.3 * before[i * 3]! ** 2, 6);
      expect(solver.velocities[i * 3 + 1]).toBe(-1);
    }
    const n = expectedNormals(solver.positions, solver.indices);
    for (let k = 0; k < n.length; k++) expect(solver.normals[k]).toBeCloseTo(n[k]!, 5);
    // Bent cloth normals are no longer all +/-Z.
    expect(solver.normals.some((v, k) => k % 3 === 0 && Math.abs(v) > 0.05)).toBe(true);
  });

  it("returns the two-way rigid coupling, contact count, max strain and min tet volume with the readback", async () => {
    const { mock, solver } = attached({ mode: "softbody" });
    solver.step(1 / 60);
    const layout = stagingLayout(solver, 0);
    mock.resolveMaps((buf) => {
      const cp = new Float32Array(buf.data.buffer, layout.coupling, solver.vertexCount * 8);
      cp[0] = 1; cp[1] = -2; cp[2] = 0.5; cp[3] = 1; cp[4] = 0.1; cp[5] = 0.2; cp[6] = 0.3;
      cp[8] = 1; cp[9] = -1; cp[10] = 0; cp[11] = 2; cp[12] = 0.1;
      const st = new Uint32Array(buf.data.buffer, layout.stats, 8);
      st[0] = new Uint32Array(Float32Array.of(0.125).buffer)[0]!;
      const vol = new Uint32Array(Float32Array.of(0.75).buffer)[0]!;
      st[1] = (vol | 0x80000000) >>> 0; // orderable key of a positive float
    });
    await solver.whenGpuIdle();
    const stats = solver.step(1 / 60);
    expect(stats.rigidCoupling.linearImpulse[0]).toBeCloseTo(2, 6);
    expect(stats.rigidCoupling.linearImpulse[1]).toBeCloseTo(-3, 6);
    expect(stats.rigidCoupling.linearImpulse[2]).toBeCloseTo(0.5, 6);
    expect(stats.rigidCoupling.angularImpulse[0]).toBeCloseTo(0.2, 6);
    expect(stats.rigidCoupling.angularImpulse[2]).toBeCloseTo(0.3, 6);
    expect(stats.rigidCoupling.contactCount).toBe(3);
    expect(stats.sdfContactCount).toBe(3);
    expect(stats.maxStrain).toBeCloseTo(0.125, 6);
    expect(stats.minTetVolumeRatio).toBeCloseTo(0.75, 6);
    // Event-like stats are reported once.
    const next = solver.step(1 / 60);
    expect(next.rigidCoupling.linearImpulse).toEqual([0, 0, 0]);
    expect(next.sdfContactCount).toBe(0);
    // The coupling + stats accumulators are reset (queue-ordered) after each readback copy.
    const resets = mock.writes.filter((w) => w.buffer.label === "aura3d-deformable-coupling");
    expect(resets.length).toBeGreaterThanOrEqual(2);
    expect(resets.at(-1)!.bytes.every((b) => b === 0)).toBe(true);
  });

  it("keeps at most one readback in flight", async () => {
    const { mock, solver } = attached({ mode: "softbody" });
    solver.step(1 / 60);
    solver.step(1 / 60);
    solver.step(1 / 60);
    expect(mock.submits).toHaveLength(3);
    expect(mock.submits[0]!.copies.length).toBeGreaterThan(0);
    expect(mock.submits[1]!.copies).toHaveLength(0);
    expect(mock.submits[2]!.copies).toHaveLength(0);
    expect(mock.pendingMaps).toHaveLength(1);
    mock.resolveMaps();
    await solver.whenGpuIdle();
    solver.step(1 / 60);
    expect(mock.submits[3]!.copies.length).toBeGreaterThan(0);
    // Zero steady-frame buffer allocations.
    const count = mock.buffers.length;
    for (let k = 0; k < 4; k++) solver.step(1 / 60);
    expect(mock.buffers.length).toBe(count);
  });

  it("discards an in-flight readback after a CPU edit and re-uploads the edited state", async () => {
    for (const edit of ["impulse", "markDirty", "pin", "position"] as const) {
      const { mock, solver } = attached({ mode: "tearingCloth", mesh: { gridCols: 4, gridRows: 4 } });
      solver.step(1 / 60);
      const vertexWrites = () => mock.writes.filter((w) => w.buffer.label === "aura3d-deformable-vertices").length;
      const uploadsBefore = vertexWrites();
      const v = 6; // an unpinned interior vertex
      if (edit === "impulse") solver.applyVertexImpulse(v, [0, 0, 2]);
      if (edit === "markDirty") {
        solver.velocities[v * 3 + 2] = 7; // e.g. the engine's collision projection
        solver.markCpuStateDirty();
      }
      if (edit === "pin") solver.setPinned(v, true);
      if (edit === "position") solver.setVertexPosition(v, [0, 3, 0]);
      const edited = solver.positions.slice();
      const editedVel = solver.velocities.slice();

      // The stale GPU result must not overwrite the edit.
      mock.resolveMaps((buf) => new Float32Array(buf.data.buffer).fill(99, 0, solver.vertexCount * VERTEX_FLOATS));
      await solver.whenGpuIdle();
      expect(solver.positions, edit).toEqual(edited);
      expect(solver.velocities, edit).toEqual(editedVel);
      expect(solver.gpuReadbacksLanded).toBe(0);

      // The next step re-uploads before dispatching.
      solver.step(1 / 60);
      expect(vertexWrites(), edit).toBe(uploadsBefore + 1);
      const vd = new Float32Array(mock.byLabel("aura3d-deformable-vertices").data.buffer);
      if (edit === "impulse") expect(vd[v * VERTEX_FLOATS + 6]).toBeCloseTo(editedVel[v * 3 + 2]!, 6);
      if (edit === "markDirty") expect(vd[v * VERTEX_FLOATS + 6]).toBe(7);
      if (edit === "pin") expect(vd[v * VERTEX_FLOATS + 3]).toBe(0);
      if (edit === "position") expect(vd[v * VERTEX_FLOATS + 1]).toBe(3);
    }
  });

  it("re-uploads SDF colliders while attached and invalidates the in-flight readback", async () => {
    const sphere = sphereMesh(0.5, 8, 12);
    const sdf = bakeMeshToSdf3D(sphere.positions, sphere.indices, 32);
    const { mock, solver } = attached({ mode: "softbody" });
    solver.step(1 / 60);
    expect(mock.textures).toHaveLength(1);
    expect(mock.textures[0]!.descriptor.size).toEqual([1, 1, 1]); // placeholder, no colliders
    solver.addSdfCollider(sdf);
    mock.resolveMaps();
    await solver.whenGpuIdle();
    expect(solver.gpuReadbacksLanded).toBe(0); // discarded
    solver.step(1 / 60);
    expect(mock.textures).toHaveLength(2);
    expect(mock.textures[0]!.destroyed).toBe(true);
    expect(mock.textures[1]!.descriptor.size).toEqual([32, 32, 32]);
    const last = mock.submits.at(-1)!.dispatches.at(-1)!;
    expect(last.bindGroup!.entries[8]!.resource.texture).toBe(mock.textures[1]);
    expect(slotParams(mock, 0).colliderCount).toBe(1);
    solver.setSdfColliders([]);
    solver.step(1 / 60);
    expect(slotParams(mock, 0).colliderCount).toBe(0);
  });

  it("applies GPU tears from the readback to indices, triangles, tear events and normals", async () => {
    const { mock, solver } = attached({ mode: "tearingCloth", tearThreshold: 0.3, mesh: { gridCols: 4, gridRows: 4 } });
    const triBefore = solver.activeTriangleCount;
    solver.step(1 / 60);
    const layout = stagingLayout(solver, solver.edgeCount);
    // Find edge records in the staging copy: tear the first warp edge (kind 0) and flag a bend
    // edge (kind 3), which must be ignored like on the CPU path.
    let warp = -1;
    let bend = -1;
    mock.resolveMaps((buf) => {
      const eu = new Uint32Array(buf.data.buffer, layout.edges, solver.edgeCount * EDGE_WORDS);
      const ef = new Float32Array(buf.data.buffer, layout.edges, solver.edgeCount * EDGE_WORDS);
      for (let e = 0; e < solver.edgeCount; e++) {
        const kind = eu[e * EDGE_WORDS + 4]!;
        if (kind === 0 && warp < 0 && eu[e * EDGE_WORDS]! >= 4) warp = e;
        if (kind === 3 && bend < 0) bend = e;
      }
      for (const e of [warp, bend]) {
        const o = e * EDGE_WORDS;
        eu[o + 5] = 1;
        ef[o + 6] = 0.42;
        ef[o + 7] = 1 / 60;
        ef[o + 8] = 0.1; ef[o + 9] = 1.2; ef[o + 10] = 0;
        eu[o + 11] = 1;
      }
    });
    await solver.whenGpuIdle();
    expect(warp).toBeGreaterThanOrEqual(0);
    expect(solver.tornEdges).toBe(1);
    expect(solver.tearEvents).toHaveLength(1);
    const ev = solver.tearEvents[0]!;
    expect(ev.edgeIndex).toBe(warp);
    expect(ev.edgeKind).toBe("warp");
    expect(ev.step).toBe(1);
    expect(ev.time).toBeCloseTo(1 / 60, 6);
    expect(ev.strain).toBeCloseTo(0.42, 6);
    expect(ev.worldPosition[1]).toBeCloseTo(1.2, 6);
    expect(ev.stressEnergy).toBeGreaterThan(0);
    // An interior warp edge borders 1 or 2 triangles; they leave the index buffer.
    expect(solver.activeTriangleCount).toBeLessThan(triBefore);
    expect(solver.indices.length).toBe(solver.activeTriangleCount * 3);
    const n = expectedNormals(solver.positions, solver.indices);
    for (let k = 0; k < n.length; k++) expect(solver.normals[k]).toBeCloseTo(n[k]!, 5);

    const stats = solver.step(1 / 60);
    expect(stats.tornThisStep).toBe(1);
    expect(stats.tornEdgeCount).toBe(1);
    expect(stats.activeEdgeCount).toBe(solver.edgeCount - 1);
    // A CPU re-upload keeps the tear (torn flag in the edge buffer).
    solver.markCpuStateDirty();
    solver.step(1 / 60);
    const eu = new Uint32Array(mock.byLabel("aura3d-deformable-edges").data.buffer);
    expect(eu[warp * EDGE_WORDS + 5]).toBe(1);
  });

  it("reads Cosserat rod frames back for hairRods and dispatches one rod pass per V-cycle", async () => {
    const { mock, solver } = attached({ mode: "hairRods", vCycles: 2, substeps: 2, mesh: { strandCount: 3, segmentsPerStrand: 4 } });
    solver.step(1 / 60);
    const ds = mock.submits[0]!.dispatches;
    const rodPasses = ds.filter((d) => d.pipeline!.entryPoint === "solve_constraints_and_sdf_contact" && slotParams(mock, slotOf(d)).phase === 3);
    expect(rodPasses).toHaveLength(2 * 2);
    expect(slotParams(mock, slotOf(rodPasses[0]!)).strandCount).toBe(3);
    const copy = mock.submits[0]!.copies.find((c) => c.src.label === "aura3d-deformable-rod-frames")!;
    expect(copy.size).toBe(3 * 4 * 16);
    const q = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
    mock.resolveMaps((buf) => {
      const rf = new Float32Array(buf.data.buffer, copy.dstOffset, 12 * 4);
      for (let k = 0; k < 12; k++) rf.set(q, k * 4);
    });
    await solver.whenGpuIdle();
    for (const frames of solver.getRodFrames()) {
      expect(frames).toHaveLength(16);
      expect(frames[0]).toBeCloseTo(Math.SQRT1_2, 6);
      expect(frames[3]).toBeCloseTo(Math.SQRT1_2, 6);
    }
  });

  it("falls back to the CPU path with a reason when encoding throws", () => {
    const { mock, solver } = attached({ mode: "softbody" });
    const before = solver.positions.slice();
    mock.setFailBeginPass(true);
    const stats = solver.step(1 / 60);
    expect(stats.backend).toBe("cpu");
    expect(solver.backend).toBe("cpu");
    expect(solver.gpuFallbackReason).toMatch(/WebGPU deformable step failed: simulated encoder failure/);
    expect(solver.positions).not.toEqual(before); // the CPU solver ran this step
    expect(mock.buffers.every((b) => b.destroyed)).toBe(true);
    expect(mock.textures.every((t) => t.destroyed)).toBe(true);
  });

  it("falls back on readback failure, validation errors and device loss", async () => {
    {
      const { mock, solver } = attached({ mode: "softbody" });
      solver.step(1 / 60);
      mock.rejectMaps(new Error("map failed"));
      await solver.whenGpuIdle();
      expect(solver.backend).toBe("cpu");
      expect(solver.gpuFallbackReason).toMatch(/readback failed: map failed/);
    }
    {
      const { mock, solver } = attached({ mode: "softbody" }, { errorScopes: true });
      expect(mock.scopeDepth).toBe(0);
      mock.scopeErrors.push({ message: "binding 8 mismatch" });
      solver.step(1 / 60);
      expect(mock.scopeDepth).toBe(0);
      await flush();
      expect(solver.backend).toBe("cpu");
      expect(solver.gpuFallbackReason).toMatch(/validation error during step dispatch: binding 8 mismatch/);
    }
    {
      let lose!: (info: { message: string }) => void;
      const lost = new Promise<{ message: string }>((resolve) => {
        lose = resolve;
      });
      const { solver } = attached({ mode: "softbody" }, { lost });
      solver.step(1 / 60);
      lose({ message: "GPU process crashed" });
      await flush();
      expect(solver.backend).toBe("cpu");
      expect(solver.gpuFallbackReason).toBe("WebGPU device lost: GPU process crashed");
      expect(solver.step(1 / 60).backend).toBe("cpu");
    }
  });

  it("refuses devices that lack required APIs and keeps the CPU path", () => {
    for (const omit of ["createBindGroupLayout", "createTexture", "createPipelineLayout"]) {
      const mock = createRecordingDevice({ omit: [omit] });
      const solver = new NeuralDeformableSolver({ mode: "softbody" });
      expect(solver.attachWebGpuDevice(mock.device)).toBe(false);
      expect(solver.backend).toBe("cpu");
      expect(solver.gpuFallbackReason).toContain(omit);
    }
    const noTextureWrite = createRecordingDevice();
    delete (noTextureWrite.device.queue as { writeTexture?: unknown }).writeTexture;
    const solver = new NeuralDeformableSolver({ mode: "softbody" });
    expect(solver.attachWebGpuDevice(noTextureWrite.device)).toBe(false);
    expect(solver.gpuFallbackReason).toContain("queue.writeTexture");
  });

  it("detaches cleanly and resumes the CPU path from the last landed state", async () => {
    const { mock, solver } = attached({ mode: "softbody" });
    solver.step(1 / 60);
    mock.resolveMaps();
    await solver.whenGpuIdle();
    const landed = solver.positions.slice();
    solver.detachWebGpuDevice();
    expect(solver.backend).toBe("cpu");
    expect(solver.gpuFallbackReason).toBeUndefined();
    expect(mock.buffers.every((b) => b.destroyed)).toBe(true);
    expect(solver.positions).toEqual(landed);
    expect(solver.step(1 / 60).backend).toBe("cpu");
    expect(solver.positions).not.toEqual(landed);
  });

  it("validates and applies setSolverBudget on both backends", () => {
    const solver = new NeuralDeformableSolver({ mode: "softbody" });
    expect(solver.solverBudget).toEqual({ substeps: 4, vCycles: 2 });
    expect(() => solver.setSolverBudget({ substeps: 0 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ substeps: 65 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ substeps: 1.5 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ vCycles: 0 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ vCycles: 17 })).toThrow(RangeError);
    expect(() => solver.setSolverBudget({ vCycles: Number.NaN })).toThrow(RangeError);
    expect(solver.solverBudget).toEqual({ substeps: 4, vCycles: 2 }); // unchanged after rejects
    solver.setSolverBudget({ substeps: 2, vCycles: 1 }); // the engine's WebGL2 CPU budget
    expect(solver.solverBudget).toEqual({ substeps: 2, vCycles: 1 });
    solver.setSolverBudget({});
    expect(solver.solverBudget).toEqual({ substeps: 2, vCycles: 1 });
    const cpu = solver.step(1 / 60);
    expect(cpu.backend).toBe("cpu");
    expect(cpu.time).toBeCloseTo(1 / 60, 9);

    // GPU: the dispatch structure follows the budget, including a rebuilt slot table.
    const { mock, solver: gpu } = attached({ mode: "softbody" });
    gpu.step(1 / 60);
    const fullBudget = mock.submits[0]!.dispatches.length;
    const bindGroupsBefore = mock.bindGroups.length;
    gpu.setSolverBudget({ substeps: 2, vCycles: 1 });
    gpu.step(1 / 60);
    const ds = mock.submits[1]!.dispatches;
    expect(ds.length).toBeLessThan(fullBudget);
    expect(ds.filter((d) => d.pipeline!.entryPoint === "multigrid_restrict")).toHaveLength(2);
    expect(mock.bindGroups.length).toBeGreaterThan(bindGroupsBefore);
    expect(mock.textures).toHaveLength(1); // a budget change does not re-upload the SDF texture
    expect(slotParams(mock, 0).dt).toBeCloseTo(1 / 120, 7);
  });

  it("NEURAL_DEFORMABLE_WGSL validates under naga when installed", async () => {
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
    if (!naga) return; // naga not installed: the structural checks above still run
    const file = join(mkdtempSync(join(tmpdir(), "neural-deformable-wgsl-")), "neural-deformable.wgsl");
    writeFileSync(file, NEURAL_DEFORMABLE_WGSL);
    expect(() => execFileSync(naga, [file], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
  });
});
