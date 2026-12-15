import { beginTimedCompute } from "../webgpu/PassTimestamps";
interface SumBuffer {
  destroy(): void;
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
}

interface SumPipeline {
  getBindGroupLayout(index: number): unknown;
}

/** Subset of the renderer's native WebGPU device. The caller retains device ownership. */
export interface LightmapComputeDevice {
  createBuffer(descriptor: { size: number; usage: number }): SumBuffer;
  createShaderModule(descriptor: { code: string }): unknown;
  createComputePipeline(descriptor: { layout: "auto"; compute: { module: unknown; entryPoint: string } }): SumPipeline;
  createBindGroup(descriptor: { layout: unknown; entries: { binding: number; resource: { buffer: SumBuffer } }[] }): unknown;
  createCommandEncoder(): {
    beginComputePass(): {
      setPipeline(pipeline: SumPipeline): void;
      setBindGroup(index: number, group: unknown): void;
      dispatchWorkgroups(count: number): void;
      end(): void;
    };
    copyBufferToBuffer(src: SumBuffer, srcOffset: number, dst: SumBuffer, dstOffset: number, size: number): void;
    finish(): unknown;
  };
  readonly queue: {
    writeBuffer(buffer: SumBuffer, offset: number, data: Float32Array<ArrayBuffer>): void;
    submit(commands: unknown[]): void;
  };
}

const shader = `
@group(0) @binding(0) var<storage, read> prior: array<vec4f>;
@group(0) @binding(1) var<storage, read> incoming: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> sums: array<vec4f>;
@compute @workgroup_size(128)
fn accumulate(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= arrayLength(&sums)) { return; }
  let v = incoming[id.x];
  sums[id.x] = prior[id.x] + vec4f(v.rgb * v.a, v.a);
}`;

/** RGBA holds weighted linear RGB sums and total weight. Buffers are initially zero per WebGPU. */
export class LightmapSums {
  private readonly pipeline: SumPipeline;
  private readonly buffers: SumBuffer[] = [];
  private readonly sample: SumBuffer;
  private readonly staging: SumBuffer;
  private read: SumBuffer;
  private write: SumBuffer;

  constructor(private readonly device: LightmapComputeDevice, size: number) {
    this.pipeline = device.createComputePipeline({ layout: "auto", compute: {
      module: device.createShaderModule({ code: shader }), entryPoint: "accumulate"
    } });
    const allocate = (usage: number) => {
      const buffer = device.createBuffer({ size, usage });
      this.buffers.push(buffer);
      return buffer;
    };
    try {
      this.read = allocate(0x80 | 0x04); // storage, copy source
      this.write = allocate(0x80 | 0x04);
      this.sample = allocate(0x80 | 0x08); // storage, copy destination
      this.staging = allocate(0x01 | 0x08); // map read, copy destination
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  async add(sample: Float32Array<ArrayBuffer>): Promise<Float32Array> {
    const group = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [this.read, this.sample, this.write].map((buffer, binding) => ({ binding, resource: { buffer } }))
    });
    this.device.queue.writeBuffer(this.sample, 0, sample);
    const encoder = this.device.createCommandEncoder();
    const pass = beginTimedCompute(this.device, encoder, "LightmapSums.pass");
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(sample.length / (4 * 128)));
    pass.end();
    encoder.copyBufferToBuffer(this.write, 0, this.staging, 0, sample.byteLength);
    this.device.queue.submit([encoder.finish()]);
    await this.staging.mapAsync(1);
    try {
      const result = new Float32Array(this.staging.getMappedRange()).slice();
      [this.read, this.write] = [this.write, this.read];
      return result;
    } finally {
      this.staging.unmap();
    }
  }

  dispose(): void {
    for (const buffer of this.buffers.splice(0)) buffer.destroy();
  }
}
