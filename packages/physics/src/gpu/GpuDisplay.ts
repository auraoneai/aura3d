/**
 * Same-frame GPU display for the WebGPU solvers (`GpuAvbdSolver`, `MlsMpmSolver`, `NeuralDeformableSolver`).
 *
 * A solver that runs on WebGPU keeps its state in storage buffers and only reads it back to the CPU asynchronously
 * (for gameplay queries and Rapier coupling), so CPU-side arrays lag the GPU by at least one frame. A display pack is a
 * small compute pass appended to the solver's step submit: it converts the simulation state into the exact vertex /
 * instance layout a renderer draws (instance matrices, instance colours, interleaved position + normal + uv records)
 * in buffers with `VERTEX | STORAGE` usage. The renderer binds those buffers directly
 * (`RenderItem.gpuStreams`), and queue order puts the step submit before the render submit, so the frame shows the
 * state solved in that same frame with no CPU round trip.
 */

import type { WebGpuComputeBufferLike, WebGpuComputeCommandEncoderLike, WebGpuComputeDeviceLike } from "./NeuralDeformables.js";

const GPU_BUFFER_USAGE_VERTEX = 0x0020;
const GPU_BUFFER_USAGE_STORAGE = 0x0080;
const GPU_BUFFER_USAGE_UNIFORM = 0x0040;
const GPU_BUFFER_USAGE_COPY_DST = 0x0008;
const GPU_BUFFER_USAGE_COPY_SRC = 0x0004;
const GPU_SHADER_STAGE_COMPUTE = 0x4;

/** One display output: a native buffer the renderer can bind as a vertex / instance stream. */
export interface GpuDisplayBuffer {
  /** The native `GPUBuffer` (usage `VERTEX | STORAGE | COPY_SRC`). Owned by the solver; destroyed on detach. */
  readonly native: WebGpuComputeBufferLike;
  /** Bytes the renderer may read. */
  readonly byteLength: number;
  /** The `GPUDevice` the buffer lives on (the device the solver is attached to). */
  readonly producer: WebGpuComputeDeviceLike;
}

/** Usage flags of every display output buffer. */
export const GPU_DISPLAY_BUFFER_USAGE = GPU_BUFFER_USAGE_VERTEX | GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_SRC;

type BindingKind = "uniform" | "read" | "write";

interface PackPipeline {
  readonly layout: unknown;
  readonly pipeline: unknown;
}

function createPackPipeline(device: WebGpuComputeDeviceLike, label: string, code: string, entryPoint: string, bindings: readonly BindingKind[]): PackPipeline {
  if (typeof device.createBindGroupLayout !== "function" || typeof device.createPipelineLayout !== "function" || typeof device.createBindGroup !== "function") {
    throw new Error("GPU display needs createBindGroupLayout/createPipelineLayout/createBindGroup");
  }
  const module = device.createShaderModule({ label: `${label}-wgsl`, code });
  const layout = device.createBindGroupLayout({
    label: `${label}-bind-group-layout`,
    entries: bindings.map((kind, binding) => ({
      binding,
      visibility: GPU_SHADER_STAGE_COMPUTE,
      buffer: { type: kind === "uniform" ? "uniform" as const : kind === "read" ? "read-only-storage" as const : "storage" as const }
    }))
  });
  const pipelineLayout = device.createPipelineLayout({ label: `${label}-pipeline-layout`, bindGroupLayouts: [layout] });
  const pipeline = device.createComputePipeline({ label, layout: pipelineLayout, compute: { module, entryPoint } });
  return { layout, pipeline };
}

function bindGroup(device: WebGpuComputeDeviceLike, label: string, layout: unknown, buffers: readonly { readonly buffer: WebGpuComputeBufferLike; readonly size?: number }[]): unknown {
  return device.createBindGroup!({
    label,
    layout,
    entries: buffers.map((entry, binding) => ({ binding, resource: entry.size === undefined ? { buffer: entry.buffer } : { buffer: entry.buffer, offset: 0, size: entry.size } }))
  });
}

function align4(bytes: number): number {
  return Math.max(4, Math.ceil(bytes / 4) * 4);
}

/* ------------------------------------------------------------------------- */
/* AVBD rigid fragments -> instance matrices                                  */
/* ------------------------------------------------------------------------- */

/**
 * `avbd_pack_instances`: one column-major `T * R * S(2 * halfExtents)` matrix per output slot, for the body named by
 * `slots[start + i]` (the CPU `writeFragmentMatrix` layout, normalised quaternion included).
 */
export const GPU_AVBD_DISPLAY_WGSL = /* wgsl */ `
struct GpuAvbdBody {
  posMass: vec4<f32>,
  rot: vec4<f32>,
  velInvMass: vec4<f32>,
  angVelFric: vec4<f32>,
  halfExtents: vec4<f32>,
  inertiaCount: vec4<f32>,
  prevPos: vec4<f32>,
  prevRot: vec4<f32>,
  inertialPos: vec4<f32>,
  inertialRot: vec4<f32>,
};

struct PackParams {
  count: u32,
  start: u32,
  pad0: u32,
  pad1: u32,
};

@group(0) @binding(0) var<uniform> pack: PackParams;
@group(0) @binding(1) var<storage, read> bodies: array<GpuAvbdBody>;
@group(0) @binding(2) var<storage, read> slots: array<u32>;
@group(0) @binding(3) var<storage, read_write> outMatrices: array<mat4x4<f32>>;

@compute @workgroup_size(64)
fn avbd_pack_instances(@builtin(global_invocation_id) id: vec3<u32>) {
  let i = id.x;
  if (i >= pack.count) { return; }
  let body = bodies[slots[pack.start + i]];
  var q = body.rot;
  let len = length(q);
  q = select(vec4<f32>(0.0, 0.0, 0.0, 1.0), q / len, len > 0.0);
  let s = body.halfExtents.xyz * 2.0;
  let xx = q.x * q.x; let yy = q.y * q.y; let zz = q.z * q.z;
  let xy = q.x * q.y; let xz = q.x * q.z; let yz = q.y * q.z;
  let wx = q.w * q.x; let wy = q.w * q.y; let wz = q.w * q.z;
  outMatrices[i] = mat4x4<f32>(
    vec4<f32>((1.0 - 2.0 * (yy + zz)) * s.x, 2.0 * (xy + wz) * s.x, 2.0 * (xz - wy) * s.x, 0.0),
    vec4<f32>(2.0 * (xy - wz) * s.y, (1.0 - 2.0 * (xx + zz)) * s.y, 2.0 * (yz + wx) * s.y, 0.0),
    vec4<f32>(2.0 * (xz + wy) * s.z, 2.0 * (yz - wx) * s.z, (1.0 - 2.0 * (xx + yy)) * s.z, 0.0),
    vec4<f32>(body.posMass.xyz, 1.0)
  );
}
`;

/** Per-batch instance matrices for an AVBD structure (one output buffer per batch). */
export class GpuAvbdDisplay {
  readonly outputs: readonly GpuDisplayBuffer[];
  private readonly pipeline: PackPipeline;
  private readonly groups: readonly unknown[];
  private readonly counts: readonly number[];
  private readonly owned: WebGpuComputeBufferLike[] = [];
  private destroyed = false;

  constructor(private readonly device: WebGpuComputeDeviceLike, bodyBuf: WebGpuComputeBufferLike, batches: readonly (readonly number[])[]) {
    this.pipeline = createPackPipeline(device, "aura3d-avbd-display", GPU_AVBD_DISPLAY_WGSL, "avbd_pack_instances", ["uniform", "read", "read", "write"]);
    const flat = new Uint32Array(Math.max(1, batches.reduce((sum, batch) => sum + batch.length, 0)));
    let cursor = 0;
    for (const batch of batches) for (const index of batch) flat[cursor++] = index;
    const slots = this.make("aura3d-avbd-display-slots", flat.byteLength, GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST);
    device.queue.writeBuffer(slots, 0, flat);
    const outputs: GpuDisplayBuffer[] = [];
    const groups: unknown[] = [];
    let start = 0;
    batches.forEach((batch, b) => {
      const params = this.make(`aura3d-avbd-display-params-${b}`, 16, GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST);
      device.queue.writeBuffer(params, 0, new Uint32Array([batch.length, start, 0, 0]));
      const byteLength = Math.max(64, batch.length * 64);
      const out = this.make(`aura3d-avbd-display-matrices-${b}`, byteLength, GPU_DISPLAY_BUFFER_USAGE);
      outputs.push({ native: out, byteLength, producer: device });
      groups.push(bindGroup(device, `aura3d-avbd-display-${b}`, this.pipeline.layout, [{ buffer: params, size: 16 }, { buffer: bodyBuf }, { buffer: slots }, { buffer: out }]));
      start += batch.length;
    });
    this.outputs = outputs;
    this.groups = groups;
    this.counts = batches.map((batch) => batch.length);
  }

  private make(label: string, size: number, usage: number): WebGpuComputeBufferLike {
    const buffer = this.device.createBuffer({ label, size: align4(size), usage });
    this.owned.push(buffer);
    return buffer;
  }

  /** Append the pack pass to the step encoder (after the simulation passes). */
  encode(encoder: WebGpuComputeCommandEncoderLike): void {
    if (this.destroyed) return;
    const pass = encoder.beginComputePass({ label: "aura3d-avbd-display-pack" });
    pass.setPipeline(this.pipeline.pipeline);
    this.groups.forEach((group, b) => {
      if (this.counts[b]! === 0) return;
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(this.counts[b]! / 64));
    });
    pass.end();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const buffer of this.owned) buffer.destroy?.();
  }
}

/* ------------------------------------------------------------------------- */
/* MLS-MPM particles -> instance matrices + colours                          */
/* ------------------------------------------------------------------------- */

/**
 * `mpm_pack_instances`: one `T * S(diameter)` matrix per live particle (an instanced unit sphere draws it) and a linear
 * RGBA colour blended from `base` to `fast` by smoothstep(speed / foamSpeed), the CPU `ParticleSimDriver` look. The
 * pair comes from the particle's material id (the `w` of its first `deformRows` entry).
 */
const GPU_MPM_PALETTE_SIZE = 6;
const GPU_MPM_PARAM_BYTES = 32 + GPU_MPM_PALETTE_SIZE * 32;

export const GPU_MPM_DISPLAY_WGSL = /* wgsl */ `
struct PackParams {
  counts: vec4<u32>,     // x = live particle count
  shape: vec4<f32>,      // x = diameter, y = foamSpeed, z = alpha
  palette: array<vec4<f32>, ${GPU_MPM_PALETTE_SIZE * 2}>, // base, fast per material id
};

@group(0) @binding(0) var<uniform> pack: PackParams;
@group(0) @binding(1) var<storage, read> posMass: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> velJp: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> outMatrices: array<mat4x4<f32>>;
@group(0) @binding(4) var<storage, read_write> outColors: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> deformRows: array<vec4<f32>>;

@compute @workgroup_size(64)
fn mpm_pack_instances(@builtin(global_invocation_id) id: vec3<u32>) {
  let i = id.x;
  if (i >= pack.counts.x) { return; }
  let d = pack.shape.x;
  outMatrices[i] = mat4x4<f32>(
    vec4<f32>(d, 0.0, 0.0, 0.0),
    vec4<f32>(0.0, d, 0.0, 0.0),
    vec4<f32>(0.0, 0.0, d, 0.0),
    vec4<f32>(posMass[i].xyz, 1.0)
  );
  let t = clamp(length(velJp[i].xyz) / max(pack.shape.y, 1e-6), 0.0, 1.0);
  let k = t * t * (3.0 - 2.0 * t);
  let m = min(u32(deformRows[i * 3u].w + 0.5), ${GPU_MPM_PALETTE_SIZE - 1}u) * 2u;
  outColors[i] = vec4<f32>(mix(pack.palette[m].xyz, pack.palette[m + 1u].xyz, k), pack.shape.z);
}
`;

/** Display look of an MPM continuum: sphere diameter and the speed colour ramp. */
export interface GpuMpmDisplayLook {
  readonly diameter: number;
  readonly foamSpeed: number;
  readonly alpha: number;
  readonly base: readonly [number, number, number];
  readonly fast: readonly [number, number, number];
  /** Colour ramp per material id, for a solver that mixes materials. Ids without an entry use `base` and `fast`. */
  readonly palette?: readonly { readonly base: readonly [number, number, number]; readonly fast: readonly [number, number, number] }[];
}

/** Instance matrices and colours for every particle slot of an MPM solver. */
export class GpuMpmDisplay {
  readonly matrices: GpuDisplayBuffer;
  readonly colors: GpuDisplayBuffer;
  private readonly pipeline: PackPipeline;
  private readonly group: unknown;
  private readonly params: WebGpuComputeBufferLike;
  private readonly paramBytes = new ArrayBuffer(GPU_MPM_PARAM_BYTES);
  private readonly owned: WebGpuComputeBufferLike[] = [];
  private destroyed = false;

  constructor(private readonly device: WebGpuComputeDeviceLike, posMass: WebGpuComputeBufferLike, velJp: WebGpuComputeBufferLike, capacity: number, private readonly look: GpuMpmDisplayLook, deformRows?: WebGpuComputeBufferLike) {
    this.pipeline = createPackPipeline(device, "aura3d-mpm-display", GPU_MPM_DISPLAY_WGSL, "mpm_pack_instances", ["uniform", "read", "read", "write", "write", "read"]);
    this.params = this.make("aura3d-mpm-display-params", GPU_MPM_PARAM_BYTES, GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST);
    const slots = Math.max(1, capacity);
    const matrices = this.make("aura3d-mpm-display-matrices", slots * 64, GPU_DISPLAY_BUFFER_USAGE);
    const colors = this.make("aura3d-mpm-display-colors", slots * 16, GPU_DISPLAY_BUFFER_USAGE);
    // Without the solver's rows every particle reads material id 0 from a zeroed buffer.
    const rows = deformRows ?? this.make("aura3d-mpm-display-rows", slots * 48, GPU_BUFFER_USAGE_STORAGE);
    this.matrices = { native: matrices, byteLength: slots * 64, producer: device };
    this.colors = { native: colors, byteLength: slots * 16, producer: device };
    this.group = bindGroup(device, "aura3d-mpm-display", this.pipeline.layout, [{ buffer: this.params, size: GPU_MPM_PARAM_BYTES }, { buffer: posMass }, { buffer: velJp }, { buffer: matrices }, { buffer: colors }, { buffer: rows }]);
  }

  private make(label: string, size: number, usage: number): WebGpuComputeBufferLike {
    const buffer = this.device.createBuffer({ label, size: align4(size), usage });
    this.owned.push(buffer);
    return buffer;
  }

  /** Append the pack pass for the first `count` particles to the step encoder. */
  encode(encoder: WebGpuComputeCommandEncoderLike, count: number): void {
    if (this.destroyed || count <= 0) return;
    const u = new Uint32Array(this.paramBytes), f = new Float32Array(this.paramBytes), look = this.look;
    u[0] = count;
    f[4] = look.diameter; f[5] = look.foamSpeed; f[6] = look.alpha;
    for (let m = 0; m < GPU_MPM_PALETTE_SIZE; m++) {
      const { base, fast } = look.palette?.[m] ?? look;
      f.set(base, 8 + m * 8);
      f.set(fast, 12 + m * 8);
    }
    this.device.queue.writeBuffer(this.params, 0, this.paramBytes);
    const pass = encoder.beginComputePass({ label: "aura3d-mpm-display-pack" });
    pass.setPipeline(this.pipeline.pipeline);
    pass.setBindGroup(0, this.group);
    pass.dispatchWorkgroups(Math.ceil(count / 64));
    pass.end();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const buffer of this.owned) buffer.destroy?.();
  }
}

/* ------------------------------------------------------------------------- */
/* Neural deformables -> interleaved position / normal / uv vertices         */
/* ------------------------------------------------------------------------- */

/**
 * `deformable_pack_vertices`: writes the custom-geometry vertex record of every vertex (position at float 0, normal at
 * float 3, uv at `uvOffset` when `hasUv`, `stride` floats per record). Normals are the area-weighted sum over the
 * triangles incident to the vertex (CSR `vertexTriangles`, the CPU `recomputeNormals` rule), normalised, `+Y` when
 * degenerate.
 */
export const GPU_DEFORMABLE_DISPLAY_WGSL = /* wgsl */ `
struct VertexState {
  pos: vec4<f32>,
  vel: vec4<f32>,
  pred: vec4<f32>,
  residual: vec4<f32>,
};

struct PackParams {
  vertexCount: u32,
  stride: u32,
  hasUv: u32,
  uvOffset: u32,
};

@group(0) @binding(0) var<uniform> pack: PackParams;
@group(0) @binding(1) var<storage, read> vertices: array<VertexState>;
@group(0) @binding(2) var<storage, read> topology: array<u32>;   // [0, vertexCount]: CSR offsets, then triangle ids
@group(0) @binding(3) var<storage, read> indices: array<u32>;
@group(0) @binding(4) var<storage, read> uvs: array<vec2<f32>>;
@group(0) @binding(5) var<storage, read_write> outVertices: array<f32>;

@compute @workgroup_size(64)
fn deformable_pack_vertices(@builtin(global_invocation_id) id: vec3<u32>) {
  let v = id.x;
  if (v >= pack.vertexCount) { return; }
  let base = pack.vertexCount + 1u;
  var n = vec3<f32>(0.0);
  for (var k = topology[v]; k < topology[v + 1u]; k = k + 1u) {
    let t = topology[base + k];
    let a = vertices[indices[t * 3u]].pos.xyz;
    let b = vertices[indices[t * 3u + 1u]].pos.xyz;
    let c = vertices[indices[t * 3u + 2u]].pos.xyz;
    n = n + cross(b - a, c - a);
  }
  let len = length(n);
  n = select(vec3<f32>(0.0, 1.0, 0.0), n / len, len > 1e-12);
  let p = vertices[v].pos.xyz;
  let o = v * pack.stride;
  outVertices[o] = p.x; outVertices[o + 1u] = p.y; outVertices[o + 2u] = p.z;
  outVertices[o + 3u] = n.x; outVertices[o + 4u] = n.y; outVertices[o + 5u] = n.z;
  if (pack.hasUv == 1u) {
    let uv = uvs[v];
    outVertices[o + pack.uvOffset] = uv.x;
    outVertices[o + pack.uvOffset + 1u] = uv.y;
  }
}
`;

/** Layout of the custom-geometry vertex record a deformable node draws. */
export interface GpuDeformableDisplayLayout {
  /** Record stride in bytes (24 for position + normal, 32 with uv). */
  readonly strideBytes: number;
  /** Byte offset of the uv pair, or `undefined` when the record has no uv. */
  readonly uvOffsetBytes?: number;
}

/** CSR vertex -> incident triangle table for `indices` (offsets then triangle ids). */
export function buildVertexTriangleTable(vertexCount: number, indices: ArrayLike<number>): Uint32Array {
  const triangles = Math.floor(indices.length / 3);
  const counts = new Uint32Array(vertexCount + 1);
  for (let i = 0; i < triangles * 3; i++) { const k = indices[i]! + 1; counts[k] = counts[k]! + 1; }
  for (let v = 0; v < vertexCount; v++) counts[v + 1] = counts[v + 1]! + counts[v]!;
  const table = new Uint32Array(vertexCount + 1 + triangles * 3);
  table.set(counts, 0);
  const cursor = counts.slice(0, vertexCount);
  for (let t = 0; t < triangles; t++) {
    for (let c = 0; c < 3; c++) {
      const v = indices[t * 3 + c]!;
      table[vertexCount + 1 + cursor[v]!] = t;
      cursor[v] = cursor[v]! + 1;
    }
  }
  return table;
}

/** Interleaved vertex records for a deformable mesh; topology tables follow `indices` changes (tears). */
export class GpuDeformableDisplay {
  readonly vertices: GpuDisplayBuffer;
  private readonly pipeline: PackPipeline;
  private readonly params: WebGpuComputeBufferLike;
  private readonly uvBuf: WebGpuComputeBufferLike;
  private readonly out: WebGpuComputeBufferLike;
  private topologyBuf: WebGpuComputeBufferLike | null = null;
  private indexBuf: WebGpuComputeBufferLike | null = null;
  private group: unknown = null;
  private boundIndices: ArrayLike<number> | null = null;
  private boundIndexLength = -1;
  private readonly owned: WebGpuComputeBufferLike[] = [];
  private destroyed = false;

  constructor(
    private readonly device: WebGpuComputeDeviceLike,
    private readonly vertexBuf: WebGpuComputeBufferLike,
    private readonly vertexCount: number,
    uvs: Float32Array | undefined,
    layout: GpuDeformableDisplayLayout
  ) {
    if (layout.strideBytes % 4 !== 0 || layout.strideBytes < 24 || (layout.uvOffsetBytes !== undefined && (layout.uvOffsetBytes % 4 !== 0 || layout.uvOffsetBytes + 8 > layout.strideBytes))) {
      throw new RangeError("GpuDeformableDisplay: invalid vertex record layout.");
    }
    this.pipeline = createPackPipeline(device, "aura3d-deformable-display", GPU_DEFORMABLE_DISPLAY_WGSL, "deformable_pack_vertices", ["uniform", "read", "read", "read", "read", "write"]);
    this.params = this.make("aura3d-deformable-display-params", 16, GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST);
    const hasUv = layout.uvOffsetBytes !== undefined && uvs !== undefined && uvs.length >= vertexCount * 2;
    device.queue.writeBuffer(this.params, 0, new Uint32Array([vertexCount, layout.strideBytes / 4, hasUv ? 1 : 0, (layout.uvOffsetBytes ?? 0) / 4]));
    const uvData = hasUv ? uvs!.subarray(0, vertexCount * 2) : new Float32Array(2);
    this.uvBuf = this.make("aura3d-deformable-display-uvs", uvData.byteLength, GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST);
    device.queue.writeBuffer(this.uvBuf, 0, uvData);
    const byteLength = vertexCount * layout.strideBytes;
    this.out = this.make("aura3d-deformable-display-vertices", byteLength, GPU_DISPLAY_BUFFER_USAGE);
    this.vertices = { native: this.out, byteLength, producer: device };
  }

  private make(label: string, size: number, usage: number): WebGpuComputeBufferLike {
    const buffer = this.device.createBuffer({ label, size: align4(size), usage });
    this.owned.push(buffer);
    return buffer;
  }

  private bindTopology(indices: ArrayLike<number>): void {
    if (this.group && indices === this.boundIndices && indices.length === this.boundIndexLength) return;
    this.topologyBuf?.destroy?.();
    this.indexBuf?.destroy?.();
    const table = buildVertexTriangleTable(this.vertexCount, indices);
    const indexData = indices.length > 0 ? Uint32Array.from(indices) : new Uint32Array(3);
    const usage = GPU_BUFFER_USAGE_STORAGE | GPU_BUFFER_USAGE_COPY_DST;
    this.topologyBuf = this.device.createBuffer({ label: "aura3d-deformable-display-topology", size: align4(table.byteLength), usage });
    this.indexBuf = this.device.createBuffer({ label: "aura3d-deformable-display-indices", size: align4(indexData.byteLength), usage });
    this.device.queue.writeBuffer(this.topologyBuf, 0, table);
    this.device.queue.writeBuffer(this.indexBuf, 0, indexData);
    this.group = bindGroup(this.device, "aura3d-deformable-display", this.pipeline.layout, [
      { buffer: this.params, size: 16 }, { buffer: this.vertexBuf }, { buffer: this.topologyBuf }, { buffer: this.indexBuf }, { buffer: this.uvBuf }, { buffer: this.out }
    ]);
    this.boundIndices = indices;
    this.boundIndexLength = indices.length;
  }

  /** Append the pack pass to the step encoder, rebuilding the topology tables when `indices` changed. */
  encode(encoder: WebGpuComputeCommandEncoderLike, indices: ArrayLike<number>): void {
    if (this.destroyed || this.vertexCount === 0) return;
    this.bindTopology(indices);
    const pass = encoder.beginComputePass({ label: "aura3d-deformable-display-pack" });
    pass.setPipeline(this.pipeline.pipeline);
    pass.setBindGroup(0, this.group);
    pass.dispatchWorkgroups(Math.ceil(this.vertexCount / 64));
    pass.end();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const buffer of this.owned) buffer.destroy?.();
    this.topologyBuf?.destroy?.();
    this.indexBuf?.destroy?.();
  }
}
