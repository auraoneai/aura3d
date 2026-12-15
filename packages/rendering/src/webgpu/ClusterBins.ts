import { beginTimedCompute } from "./PassTimestamps";
import type { Texture } from "../Texture";

interface Bounds { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
const packets = new WeakMap<Texture, { revision: number; words: Uint32Array; submitted: (elapsed: number) => void }>();

/** Snapshot per lease so later views cannot mutate a pending dispatch. */
export function registerClusterBins(texture: Texture, bounds: readonly (Bounds | null)[], width: number, height: number,
  budget: number, compare: (a: number, b: number) => number, submitted: (elapsed: number) => void): void {
  const words = new Uint32Array(4 + bounds.length * 8);
  words.set([width, height, budget, texture.height]);
  const priority = Array.from(bounds.keys()).sort(compare);
  bounds.forEach((box, i) => {
    const start = 4 + i * 8;
    if (box) words.set([box.minX, box.minY, box.minZ, box.maxX, box.maxY, box.maxZ], start);
    else words[start] = 0xffffffff;
    words[start + 6] = priority[i]!;
  });
  packets.set(texture, { revision: texture.revision, words, submitted });
}

const shader = `
struct Packet { shape: vec4u, boxes: array<u32> }
@group(0) @binding(0) var<storage, read> packet: Packet;
@group(0) @binding(1) var<storage, read_write> rows: array<vec4f>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) invocation: vec3u) {
  let row = invocation.x;
  if (row >= packet.shape.w) { return; }
  let grid = packet.shape.xy;
  let tile = vec3u(row % grid.x, row / grid.x % grid.y, row / (grid.x * grid.y));
  let size = arrayLength(&packet.boxes) / 8u;
  var count = 0u;
  // Preserve occurrence order on ordinary rows. Only overflowing rows need a priority scan.
  for (var scan = 0u; scan < 2u; scan++) {
    count = 0u;
    for (var i = 0u; i < size; i++) {
      let index = select(i, packet.boxes[i * 8u + 6u], scan == 1u);
      let j = index * 8u;
      let lo = vec3u(packet.boxes[j], packet.boxes[j+1u], packet.boxes[j+2u]);
      let hi = vec3u(packet.boxes[j+3u], packet.boxes[j+4u], packet.boxes[j+5u]);
      if (all(tile >= lo) && all(tile <= hi)) {
        if (count == packet.shape.z) { count++; break; }
        rows[row * 64u + count] = vec4f(f32(index), 0.0, 0.0, 0.0);
        count++;
      }
    }
    if (count <= packet.shape.z) { break; }
  }
  count = min(count, packet.shape.z);
  for (var i = 0u; i < count; i++) { rows[row * 64u + i].y = f32(count); }
}`;

interface BufferHandle { destroy(): void }
interface Pipeline { getBindGroupLayout(index: number): unknown }
interface ComputeDevice {
  limits?: { maxStorageBufferBindingSize?: number; maxBufferSize?: number };
  createShaderModule(desc: object): unknown;
  createComputePipeline(desc: object): Pipeline;
  createBuffer(desc: object): BufferHandle;
  createBindGroup(desc: object): unknown;
  createCommandEncoder(): {
    beginComputePass(): { setPipeline(p: Pipeline): void; setBindGroup(index: number, group: unknown): void; dispatchWorkgroups(n: number): void; end(): void };
    copyBufferToTexture(source: object, destination: object, size: object): void;
    finish(): unknown;
  };
  queue: { writeBuffer(buffer: BufferHandle, offset: number, data: Uint32Array): void; submit(commands: unknown[]): void };
}
const pipelines = new WeakMap<ComputeDevice, Pipeline>();

/** Return false for non-compute adapters or packets that require the CPU upload. */
export function dispatchClusterBins(device: object, texture: Texture, native: object): boolean {
  const packet = packets.get(texture);
  const gpu = device as ComputeDevice;
  if (!packet || packet.revision !== texture.revision || typeof gpu.createComputePipeline !== "function") return false;
  const bytes = texture.height * 1024;
  const limit = Math.min(gpu.limits?.maxBufferSize ?? Infinity, gpu.limits?.maxStorageBufferBindingSize ?? Infinity);
  if (Math.max(bytes, packet.words.byteLength) > limit || texture.height > 65535 * 64) return false;
  const started = performance.now();
  let input: BufferHandle | undefined, output: BufferHandle | undefined;
  try {
    let pipeline = pipelines.get(gpu);
    if (!pipeline) {
      pipeline = gpu.createComputePipeline({ layout: "auto", compute: { module: gpu.createShaderModule({ code: shader }), entryPoint: "main" } });
      pipelines.set(gpu, pipeline);
    }
    input = gpu.createBuffer({ size: packet.words.byteLength, usage: 128 | 8 }); // STORAGE | COPY_DST
    output = gpu.createBuffer({ size: bytes, usage: 128 | 4 }); // STORAGE | COPY_SRC
    gpu.queue.writeBuffer(input, 0, packet.words);
    const group = gpu.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: input } }, { binding: 1, resource: { buffer: output } }
    ] });
    const encoder = gpu.createCommandEncoder();
    const pass = beginTimedCompute(gpu, encoder, "ClusterBins.pass");
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(texture.height / 64));
    pass.end();
    encoder.copyBufferToTexture({ buffer: output, bytesPerRow: 1024 }, { texture: native }, { width: 64, height: texture.height });
    gpu.queue.submit([encoder.finish()]);
    packet.submitted(performance.now() - started);
    return true;
  } catch {
    return false;
  } finally {
    input?.destroy();
    output?.destroy();
  }
}
