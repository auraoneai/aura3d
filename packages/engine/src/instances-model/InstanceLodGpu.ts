/**
 * WebGPU GPU-driven path of `instances.model({ lod, chunkSize, impostor, shadowLod, maxInstancesPerDraw })`.
 *
 * One compute pass per view, recorded before the view's draws on the device queue:
 * - `cull` (one invocation per instance) selects the instance's LOD level from its distance to the camera with the
 *   batch's hysteresis (the level is kept per instance in `state`), tests the instance's bounding sphere and its
 *   chunk's sphere against the view frustum, and appends `root * meshLocal` (and the instance colour) to every
 *   bucket whose level range holds the level (colour buckets also need the frustum test; shadow buckets do not).
 * - `finalize` (one invocation per draw) writes each draw's indexed-indirect record from the bucket counts, split
 *   into draws of at most `maxInstancesPerDraw`.
 * Each draw's instances are then copied into its own vertex buffer, which the forward and shadow passes bind as the
 * instance stream of an indirect draw (`RenderItem.gpuInstances`).
 */
import type { RenderBuffer, RenderDevice } from "@aura3d/rendering";

interface NativeBuffer { readonly size: number; readonly usage: number; destroy(): void }
interface NativePass { setPipeline(p: unknown): void; setBindGroup(i: number, g: unknown): void; dispatchWorkgroups(x: number): void; end(): void }
interface NativeEncoder { beginComputePass(d?: object): NativePass; copyBufferToBuffer(a: unknown, ao: number, b: unknown, bo: number, size: number): void; finish(): unknown }
interface NativeDevice {
  readonly limits?: Readonly<Record<string, number>>;
  createShaderModule(d: { label?: string; code: string }): unknown;
  createComputePipeline(d: object): { getBindGroupLayout(i: number): unknown };
  createBindGroup(d: object): unknown;
  createCommandEncoder(d?: object): NativeEncoder;
}
interface GpuOwner extends RenderDevice {
  readonly nativeGpuDevice: NativeDevice;
  getNativeStorageBuffer(buffer: RenderBuffer): NativeBuffer;
  createIndirectStorageBuffer(byteLength: number): RenderBuffer;
  readonly resourceInterop: { submit(commands: readonly unknown[]): number };
}

/** WGSL of the two compute stages (exported for validation tests). */
export const INSTANCE_LOD_CULL_WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read> cfg: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> roots: array<mat4x4<f32>>;
@group(0) @binding(2) var<storage, read> colorsIn: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> state: array<u32>;
@group(0) @binding(4) var<storage, read_write> counters: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> outM: array<mat4x4<f32>>;
@group(0) @binding(6) var<storage, read_write> outC: array<vec4<f32>>;

fn asU(v: f32) -> u32 { return bitcast<u32>(v); }

fn sphereVisible(c: vec3<f32>, r: f32) -> bool {
  for (var p = 0u; p < 6u; p = p + 1u) {
    let plane = cfg[3u + p];
    if (dot(plane.xyz, c) + plane.w < -r) { return false; }
  }
  return true;
}

fn threshold(k: u32) -> f32 {
  let row = cfg[9u + k / 4u];
  let lane = k % 4u;
  if (lane == 0u) { return row.x; }
  if (lane == 1u) { return row.y; }
  if (lane == 2u) { return row.z; }
  return row.w;
}

@compute @workgroup_size(64)
fn cull(@builtin(global_invocation_id) gid: vec3<u32>) {
  let header = cfg[1];
  let count = asU(header.x);
  let bucketCount = asU(header.y);
  let thresholdCount = asU(header.z);
  let i = gid.x;
  if (i >= count) { return; }
  let rowLayout = cfg[13];
  let bucketBase = asU(rowLayout.x);
  let chunkBase = asU(rowLayout.y);
  let root = roots[i];
  let sphere = cfg[2];
  let center = (root * vec4<f32>(sphere.xyz, 1.0)).xyz;
  let scale = max(length(root[0].xyz), max(length(root[1].xyz), length(root[2].xyz)));
  let eye = cfg[0];
  let distanceToEye = distance(center, eye.xyz);
  let hysteresis = eye.w;
  let packed = state[i];
  let chunk = packed >> 8u;
  let previous = packed & 255u;
  var level = thresholdCount;
  if (previous == 255u) {
    for (var k = 0u; k < thresholdCount; k = k + 1u) {
      if (distanceToEye <= threshold(k)) { level = k; break; }
    }
  } else {
    level = previous;
    loop {
      if (level >= thresholdCount) { break; }
      if (distanceToEye > threshold(level) + hysteresis) { level = level + 1u; } else { break; }
    }
    if (level == previous) {
      loop {
        if (level == 0u) { break; }
        if (distanceToEye < max(0.0, threshold(level - 1u) - hysteresis)) { level = level - 1u; } else { break; }
      }
    }
  }
  state[i] = (chunk << 8u) | level;
  let chunkSphere = cfg[chunkBase + chunk];
  let visible = sphereVisible(chunkSphere.xyz, chunkSphere.w) && sphereVisible(center, sphere.w * scale);
  for (var b = 0u; b < bucketCount; b = b + 1u) {
    let o = bucketBase + b * 5u;
    let bucketMeta = cfg[o + 4u];
    let lmin = asU(bucketMeta.x);
    let lmax = asU(bucketMeta.y);
    let needsView = asU(bucketMeta.z);
    let base = asU(bucketMeta.w);
    if (level >= lmin && level <= lmax && (needsView == 0u || visible)) {
      let slot = atomicAdd(&counters[b], 1u);
      let local = mat4x4<f32>(cfg[o], cfg[o + 1u], cfg[o + 2u], cfg[o + 3u]);
      outM[base + slot] = root * local;
      outC[base + slot] = colorsIn[i];
    }
  }
}
`;

export const INSTANCE_LOD_FINALIZE_WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read> cfg: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> counters: array<u32>;
@group(0) @binding(2) var<storage, read_write> args: array<u32>;

@compute @workgroup_size(64)
fn finalize(@builtin(global_invocation_id) gid: vec3<u32>) {
  let rowLayout = cfg[13];
  let splitBase = bitcast<u32>(rowLayout.z);
  let splitCount = bitcast<u32>(rowLayout.w);
  let s = gid.x;
  if (s >= splitCount) { return; }
  let split = cfg[splitBase + s];
  let bucket = bitcast<u32>(split.x);
  let k = bitcast<u32>(split.y);
  let maxPerDraw = bitcast<u32>(split.z);
  let total = counters[bucket];
  let start = k * maxPerDraw;
  var instances = 0u;
  if (total > start) { instances = min(maxPerDraw, total - start); }
  args[s * 5u] = bitcast<u32>(split.w);
  args[s * 5u + 1u] = instances;
  args[s * 5u + 2u] = 0u;
  args[s * 5u + 3u] = 0u;
  args[s * 5u + 4u] = 0u;
}
`;

/** One output bucket: instances whose level lies in `[minLevel, maxLevel]`, composed with `local`. */
export interface InstanceLodGpuBucket {
  readonly minLevel: number;
  readonly maxLevel: number;
  readonly local: ArrayLike<number>;
  /** Colour buckets also require the instance and its chunk to be in the view frustum. */
  readonly needsView: boolean;
  /** Index count of the geometry its draws use (indexed-indirect `indexCount`). */
  readonly indexCount: number;
}

export interface InstanceLodGpuSetup {
  readonly roots: Float32Array;
  readonly colors?: Float32Array;
  /** Chunk index per instance. */
  readonly chunkOf: Uint32Array;
  /** Chunk bounding spheres (x, y, z, r). */
  readonly chunkSpheres: Float32Array;
  readonly modelCenter: readonly [number, number, number];
  readonly modelRadius: number;
  readonly thresholds: readonly number[];
  readonly hysteresis: number;
  readonly buckets: readonly InstanceLodGpuBucket[];
  readonly maxPerDraw: number;
}

/** One draw's GPU instance stream. */
export interface InstanceLodGpuDraw {
  readonly bucket: number;
  readonly split: number;
  readonly matrices: RenderBuffer;
  readonly colors: RenderBuffer;
  readonly indirect: { readonly buffer: RenderBuffer; readonly offset: number };
}

const MAX_THRESHOLDS = 16;
const MAX_SPLITS_PER_BUCKET = 64;

/** Why the GPU path cannot run on `device`, or undefined when it can. */
export function instanceLodGpuUnsupported(device: RenderDevice, setup: Pick<InstanceLodGpuSetup, "roots" | "buckets" | "thresholds" | "maxPerDraw">): string | undefined {
  if (device.kind !== "webgpu") return "not a WebGPU device";
  const owner = device as Partial<GpuOwner>;
  let native: NativeDevice | undefined;
  try { native = owner.nativeGpuDevice; } catch { return "the WebGPU device is not available"; }
  if (!native || typeof native.createComputePipeline !== "function" || typeof native.createCommandEncoder !== "function") return "the WebGPU device has no compute pipelines";
  if (typeof owner.createIndirectStorageBuffer !== "function" || typeof owner.getNativeStorageBuffer !== "function" || !owner.resourceInterop) return "the WebGPU device has no indirect storage buffers";
  if ((native.limits?.maxStorageBuffersPerShaderStage ?? 8) < 7) return "the device allows fewer than 7 storage buffers per compute stage";
  if (setup.thresholds.length > MAX_THRESHOLDS || setup.thresholds.length > 250) return `more than ${MAX_THRESHOLDS} LOD levels`;
  const count = setup.roots.length / 16;
  const splits = Math.ceil(count / Math.min(setup.maxPerDraw, Math.max(1, count)));
  if (splits > MAX_SPLITS_PER_BUCKET) return `maxInstancesPerDraw splits each bucket into more than ${MAX_SPLITS_PER_BUCKET} draws`;
  const outputBytes = setup.buckets.length * count * 64;
  const limit = Math.min(native.limits?.maxStorageBufferBindingSize ?? 134_217_728, native.limits?.maxBufferSize ?? 268_435_456);
  if (outputBytes > limit) return "the instance output exceeds the device storage-buffer limit";
  return undefined;
}

export class InstanceLodGpu {
  readonly draws: readonly InstanceLodGpuDraw[];
  private readonly owner: GpuOwner;
  private readonly cfgBuffer: RenderBuffer;
  private readonly cfg: Float32Array;
  private readonly cfgWords: Uint32Array;
  private readonly countersBuffer: RenderBuffer;
  private readonly zeroCounters: Uint32Array;
  private readonly owned: RenderBuffer[] = [];
  private readonly cullPipeline: { getBindGroupLayout(i: number): unknown };
  private readonly finalizePipeline: { getBindGroupLayout(i: number): unknown };
  private readonly cullGroup: unknown;
  private readonly finalizeGroup: unknown;
  private readonly instanceCount: number;
  private readonly splitCount: number;
  private readonly capacity: number;
  private readonly outM: NativeBuffer;
  private readonly outC: NativeBuffer;
  private disposed = false;
  /** Dispatches recorded so far (diagnostics). */
  dispatches = 0;

  constructor(device: RenderDevice, setup: InstanceLodGpuSetup) {
    const reason = instanceLodGpuUnsupported(device, setup);
    if (reason) throw new Error(`INSTANCE_LOD_GPU_UNSUPPORTED: ${reason}`);
    this.owner = device as GpuOwner;
    const native = this.owner.nativeGpuDevice;
    const count = this.instanceCount = setup.roots.length / 16;
    const bucketCount = setup.buckets.length;
    const perDraw = Math.max(1, Math.min(setup.maxPerDraw, count));
    const splitsPerBucket = Math.max(1, Math.ceil(count / perDraw));
    this.capacity = perDraw;
    this.splitCount = bucketCount * splitsPerBucket;
    const chunkCount = setup.chunkSpheres.length / 4;
    const bucketBase = 14, chunkBase = bucketBase + bucketCount * 5, splitBase = chunkBase + chunkCount;
    const rows = splitBase + this.splitCount;
    this.cfg = new Float32Array(rows * 4);
    this.cfgWords = new Uint32Array(this.cfg.buffer);
    const header = (row: number, values: readonly number[], words = false) => values.forEach((v, i) => { if (words) this.cfgWords[row * 4 + i] = v; else this.cfg[row * 4 + i] = v; });
    header(0, [0, 0, 0, setup.hysteresis]);
    header(1, [count, bucketCount, setup.thresholds.length, chunkCount], true);
    header(2, [setup.modelCenter[0], setup.modelCenter[1], setup.modelCenter[2], setup.modelRadius]);
    for (let k = 0; k < MAX_THRESHOLDS; k += 1) this.cfg[9 * 4 + k] = k < setup.thresholds.length ? Math.min(setup.thresholds[k]!, 3.0e38) : 3.0e38;
    header(13, [bucketBase, chunkBase, splitBase, this.splitCount], true);
    setup.buckets.forEach((bucket, b) => {
      for (let i = 0; i < 16; i += 1) this.cfg[(bucketBase + b * 5) * 4 + i] = bucket.local[i] ?? 0;
      header(bucketBase + b * 5 + 4, [bucket.minLevel, bucket.maxLevel, bucket.needsView ? 1 : 0, b * count], true);
    });
    this.cfg.set(setup.chunkSpheres, chunkBase * 4);
    const draws: InstanceLodGpuDraw[] = [];
    const indirect = this.owner.createIndirectStorageBuffer(this.splitCount * 20);
    this.owned.push(indirect);
    let s = 0;
    for (let b = 0; b < bucketCount; b += 1) {
      for (let k = 0; k < splitsPerBucket; k += 1, s += 1) {
        header(splitBase + s, [b, k, perDraw, setup.buckets[b]!.indexCount], true);
        const matrices = device.createBuffer("vertex", perDraw * 64);
        const colors = device.createBuffer("vertex", perDraw * 16);
        this.owned.push(matrices, colors);
        draws.push({ bucket: b, split: k, matrices, colors, indirect: { buffer: indirect, offset: s * 20 } });
      }
    }
    this.draws = draws;
    const colorsIn = setup.colors ?? new Float32Array(count * 4).fill(1);
    const state = new Uint32Array(count);
    for (let i = 0; i < count; i += 1) state[i] = (setup.chunkOf[i]! << 8) | 255;
    this.cfgBuffer = device.createBuffer("storage", this.cfg.byteLength, this.cfg);
    const rootsBuffer = device.createBuffer("storage", setup.roots.byteLength, setup.roots);
    const colorsBuffer = device.createBuffer("storage", colorsIn.byteLength, colorsIn);
    const stateBuffer = device.createBuffer("storage", state.byteLength, state);
    this.zeroCounters = new Uint32Array(Math.max(1, bucketCount));
    this.countersBuffer = device.createBuffer("storage", this.zeroCounters.byteLength, this.zeroCounters);
    const outMBuffer = device.createBuffer("storage", Math.max(64, bucketCount * count * 64));
    const outCBuffer = device.createBuffer("storage", Math.max(16, bucketCount * count * 16));
    this.owned.push(this.cfgBuffer, rootsBuffer, colorsBuffer, stateBuffer, this.countersBuffer, outMBuffer, outCBuffer);
    const nativeOf = (buffer: RenderBuffer) => this.owner.getNativeStorageBuffer(buffer);
    this.outM = nativeOf(outMBuffer);
    this.outC = nativeOf(outCBuffer);
    this.cullPipeline = native.createComputePipeline({ label: "aura3d-instance-lod-cull", layout: "auto", compute: { module: native.createShaderModule({ label: "aura3d-instance-lod-cull", code: INSTANCE_LOD_CULL_WGSL }), entryPoint: "cull" } });
    this.finalizePipeline = native.createComputePipeline({ label: "aura3d-instance-lod-finalize", layout: "auto", compute: { module: native.createShaderModule({ label: "aura3d-instance-lod-finalize", code: INSTANCE_LOD_FINALIZE_WGSL }), entryPoint: "finalize" } });
    const entries = (buffers: readonly RenderBuffer[]) => buffers.map((buffer, binding) => ({ binding, resource: { buffer: nativeOf(buffer) } }));
    this.cullGroup = native.createBindGroup({ layout: this.cullPipeline.getBindGroupLayout(0), entries: entries([this.cfgBuffer, rootsBuffer, colorsBuffer, stateBuffer, this.countersBuffer, outMBuffer, outCBuffer]) });
    this.finalizeGroup = native.createBindGroup({ layout: this.finalizePipeline.getBindGroupLayout(0), entries: entries([this.cfgBuffer, this.countersBuffer, indirect]) });
  }

  /**
   * Record the cull, finalize and copy passes for one view. `eye` is the LOD camera (the frame's main camera, so all
   * views of a frame agree on levels); `viewProjection` is the view being drawn (frustum test).
   */
  dispatch(eye: readonly [number, number, number], viewProjection: ArrayLike<number>): void {
    if (this.disposed) return;
    this.cfg[0] = eye[0]; this.cfg[1] = eye[1]; this.cfg[2] = eye[2];
    const planes = frustumPlanes(viewProjection);
    this.cfg.set(planes, 3 * 4);
    this.owner.updateBuffer(this.cfgBuffer, 0, this.cfg.subarray(0, 4));
    this.owner.updateBuffer(this.cfgBuffer, 3 * 16, this.cfg.subarray(12, 36));
    this.owner.updateBuffer(this.countersBuffer, 0, this.zeroCounters);
    const native = this.owner.nativeGpuDevice;
    const encoder = native.createCommandEncoder({ label: "aura3d-instance-lod" });
    const cull = encoder.beginComputePass({ label: "aura3d-instance-lod-cull" });
    cull.setPipeline(this.cullPipeline);
    cull.setBindGroup(0, this.cullGroup);
    cull.dispatchWorkgroups(Math.ceil(this.instanceCount / 64));
    cull.end();
    const finalize = encoder.beginComputePass({ label: "aura3d-instance-lod-finalize" });
    finalize.setPipeline(this.finalizePipeline);
    finalize.setBindGroup(0, this.finalizeGroup);
    finalize.dispatchWorkgroups(Math.ceil(this.splitCount / 64));
    finalize.end();
    for (const draw of this.draws) {
      const first = draw.bucket * this.instanceCount + draw.split * this.capacity;
      const instances = Math.min(this.capacity, this.instanceCount - draw.split * this.capacity);
      if (instances <= 0) continue;
      encoder.copyBufferToBuffer(this.outM, first * 64, this.owner.getNativeStorageBuffer(draw.matrices), 0, instances * 64);
      encoder.copyBufferToBuffer(this.outC, first * 16, this.owner.getNativeStorageBuffer(draw.colors), 0, instances * 16);
    }
    this.owner.resourceInterop.submit([encoder.finish()]);
    this.dispatches += 1;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const buffer of this.owned) { try { buffer.dispose(); } catch { /* device already lost */ } }
  }
}

/** Normalized frustum planes (a, b, c, d per plane; inside when a*x + b*y + c*z + d >= 0) of a column-major VP. */
export function frustumPlanes(vp: ArrayLike<number>): Float32Array {
  const m = (c: number, r: number) => vp[c * 4 + r]!;
  const out = new Float32Array(24);
  const row = (r: number) => [m(0, r), m(1, r), m(2, r), m(3, r)];
  const w = row(3), x = row(0), y = row(1), z = row(2);
  const planes = [w.map((v, i) => v + x[i]!), w.map((v, i) => v - x[i]!), w.map((v, i) => v + y[i]!), w.map((v, i) => v - y[i]!), w.map((v, i) => v + z[i]!), w.map((v, i) => v - z[i]!)];
  planes.forEach((plane, index) => {
    const length = Math.hypot(plane[0]!, plane[1]!, plane[2]!) || 1;
    for (let c = 0; c < 4; c += 1) out[index * 4 + c] = plane[c]! / length;
  });
  return out;
}
