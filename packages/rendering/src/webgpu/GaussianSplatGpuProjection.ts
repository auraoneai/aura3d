import { beginTimedCompute } from "./PassTimestamps";
import type { GaussianSplatCloud } from "../GaussianSplatRenderer";
import type { NativeGpuSortDevice, NativeGpuSortBuffer } from "./NativeGpuSort";
import type { GaussianSplatGpuOrderDevice } from "./GaussianSplatGpuOrder";

// Project each oriented scale vector through the perspective Jacobian. The
// readback shares the CPU eigensolver, SH evaluation and transparent queue.
const code = `
struct Source { position: vec4f, scale: vec4f, rotation: vec4f };
struct Result { clip: vec4f, covariance: vec4f };
struct Camera { transform: mat4x4f, viewport: vec4f };
@group(0) @binding(0) var<storage, read> inputSplats: array<Source>;
@group(0) @binding(1) var<storage, read_write> outputSplats: array<Result>;
@group(0) @binding(2) var<uniform> camera: Camera;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&inputSplats)) { return; }
  let s = inputSplats[i];
  let c = camera.transform * vec4f(s.position.xyz, 1.0);
  let q = normalize(s.rotation);
  var covariance = vec3f(0.0);
  if (c.w > 1e-8) {
    for (var j = 0u; j < 3u; j++) {
      var a = vec3f(0.0);
      a[j] = s.scale[j];
      let rotated = a + 2.0 * cross(q.xyz, cross(q.xyz, a) + q.w * a);
      let d = camera.transform * vec4f(rotated, 0.0);
      let uv = (d.xy * c.w - c.xy * d.w) * camera.viewport.xy / (2.0 * c.w * c.w);
      covariance += vec3f(uv.x * uv.x, uv.x * uv.y, uv.y * uv.y);
    }
  }
  outputSplats[i] = Result(c, vec4f(covariance, 1.0));
}`;

const pipelines = new WeakMap<object, ReturnType<NonNullable<NativeGpuSortDevice["createComputePipelineAsync"]>>>();

export async function projectGaussianCloud(native: GaussianSplatGpuOrderDevice, data: GaussianSplatCloud,
  transform: number[], viewport: readonly [number, number]): Promise<Float32Array> {
  const device = native as GaussianSplatGpuOrderDevice & NativeGpuSortDevice;
  if (!device.createComputePipelineAsync) throw new Error("WebGPU compute projection unavailable");
  let pending = pipelines.get(device);
  if (!pending) {
    pending = device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint: "main" } });
    pipelines.set(device, pending);
    void pending.catch(() => pipelines.delete(device));
  }
  const pipeline = await pending;
  const owned: NativeGpuSortBuffer[] = [];
  function allocate(size: number, usage: number) {
    const buffer = native.createBuffer({ size, usage });
    owned.push(buffer);
    return buffer;
  }
  // Chunk the upload and readback to bound temporary GPU storage below 8 MiB.
  const result = new Float32Array(data.count * 8);
  for (let start = 0; start < data.count; start += 65536) {
    const count = Math.min(65536, data.count - start);
    const bytes = count * 32;
    const records = new Float32Array(count * 12);
    for (let i = 0; i < count; i++) {
      const j = start + i;
      records.set(data.positions.subarray(j * 3, j * 3 + 3), i * 12);
      records.set(data.scales.subarray(j * 3, j * 3 + 3), i * 12 + 4);
      records.set(data.rotations.subarray(j * 4, j * 4 + 4), i * 12 + 8);
    }
    try {
      const source = allocate(records.byteLength, 128 | 8);
      const target = allocate(bytes, 128 | 4);
      const camera = allocate(80, 64 | 8);
      const readback = allocate(bytes, 1 | 8) as NativeGpuSortBuffer & { mapAsync(mode: number): Promise<void>; getMappedRange(): ArrayBuffer; unmap(): void };
      native.queue.writeBuffer(source, 0, records);
      native.queue.writeBuffer(camera, 0, new Float32Array([...transform, ...viewport, 0, 0]));
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
        entries: [source, target, camera].map((buffer, binding) => ({ binding, resource: { buffer } })) });
      const encoder = native.createCommandEncoder() as ReturnType<NativeGpuSortDevice["createCommandEncoder"]> & ReturnType<GaussianSplatGpuOrderDevice["createCommandEncoder"]>;
      const pass = beginTimedCompute(native, encoder, "GaussianSplatGpuProjection.pass");
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
      pass.end();
      encoder.copyBufferToBuffer(target, 0, readback, 0, bytes);
      native.queue.submit([encoder.finish()]);
      await readback.mapAsync(1);
      result.set(new Float32Array(readback.getMappedRange()), start * 8);
      readback.unmap();
    } finally {
      for (const buffer of owned.splice(0)) buffer.destroy();
    }
  }
  if (!result.every((v, i) => i % 8 === 7 ? v === 1 : Number.isFinite(v))) throw new Error("Invalid GPU splat projection");
  return result;
}
