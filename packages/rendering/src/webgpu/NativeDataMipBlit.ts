import type { WebGPUDeviceLike, WebGPURenderPassDescriptorLike, WebGPURenderPipelineDescriptorLike, WebGPURenderPipelineLike, WebGPUTextureLike } from "../WebGPUDevice";
import { WEBGPU_POST_VERTEX_WGSL } from "./WebGPUPostShaders";

/** Below this many base-level texels the CPU filter finishes faster than the passes are encoded. */
const MIN_GPU_BASE_TEXELS = 64 * 64;

/**
 * The GPU twin of `filterNativeDataMip`: each output texel is the area average of its pixel footprint, with fractional
 * coverage for odd sizes. Weights are integers (the footprint is measured in 1/output-size units), so they are exact.
 * An `-srgb` view decodes to linear light on load and encodes on store; alpha is averaged on its own.
 */
export const NATIVE_DATA_MIP_FRAGMENT_WGSL = `@group(0) @binding(0) var source: texture_2d<f32>;
@fragment
fn fs_data_mip(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let source_size = textureDimensions(source);
  let size = max(vec2u(1u), source_size / 2u);
  let low = vec2u(position.xy) * source_size;
  let high = low + source_size;
  let last = (high + size - vec2u(1u)) / size;
  var sum = vec4f(0.0);
  for (var y = low.y / size.y; y < last.y; y++) {
    let weight_y = min(high.y, (y + 1u) * size.y) - max(low.y, y * size.y);
    for (var x = low.x / size.x; x < last.x; x++) {
      let weight = weight_y * (min(high.x, (x + 1u) * size.x) - max(low.x, x * size.x));
      sum += f32(weight) * textureLoad(source, vec2u(x, y), 0);
    }
  }
  return sum / f32(source_size.x * source_size.y);
}`;

interface DataMipPrograms { readonly layout: unknown; readonly pipelines: Map<string, WebGPURenderPipelineLike>; readonly create: (format: string) => WebGPURenderPipelineLike }
const programs = new WeakMap<WebGPUDeviceLike, DataMipPrograms>();

/** Whether this device filters a data texture's missing mip levels in render passes instead of in script. */
export function filtersDataMipsOnGpu(device: WebGPUDeviceLike, width: number, height: number): boolean {
  return width * height >= MIN_GPU_BASE_TEXELS && typeof device.createShaderModule === "function" && typeof device.createRenderPipeline === "function"
    && typeof device.createBindGroupLayout === "function" && typeof device.createPipelineLayout === "function"
    && typeof device.createBindGroup === "function" && typeof device.createCommandEncoder === "function";
}

function programsFor(device: WebGPUDeviceLike): DataMipPrograms {
  const known = programs.get(device);
  if (known) return known;
  const layout = device.createBindGroupLayout!({ label: "native-data-mip-bgl",
    entries: [{ binding: 0, visibility: 2, texture: { sampleType: "float", viewDimension: "2d" } }] });
  const pipelineLayout = device.createPipelineLayout!({ label: "native-data-mip-layout", bindGroupLayouts: [layout] });
  const vertex = device.createShaderModule!({ label: "native-data-mip-vs", code: WEBGPU_POST_VERTEX_WGSL });
  const fragment = device.createShaderModule!({ label: "native-data-mip-fs", code: NATIVE_DATA_MIP_FRAGMENT_WGSL });
  const created: DataMipPrograms = { layout, pipelines: new Map(), create: (format) => device.createRenderPipeline!({
    label: `native-data-mip:${format}`, layout: pipelineLayout,
    vertex: { module: vertex, entryPoint: "vs_post" },
    fragment: { module: fragment, entryPoint: "fs_data_mip", targets: [{ format }] },
    primitive: { topology: "triangle-list" }
  } as WebGPURenderPipelineDescriptorLike) };
  programs.set(device, created);
  return created;
}

/** Filter levels `first..end - 1` of `native`, each from the level above it, in queue order after the writes already made. */
export function renderDataMips(device: WebGPUDeviceLike, native: WebGPUTextureLike, format: string, first: number, end: number): void {
  const set = programsFor(device);
  let pipeline = set.pipelines.get(format);
  if (!pipeline) set.pipelines.set(format, pipeline = set.create(format));
  const encoder = device.createCommandEncoder!({ label: "native-data-mip-encoder" });
  for (let mip = first; mip < end; mip += 1) {
    const group = device.createBindGroup!({ label: `native-data-mip-bg-${mip}`, layout: set.layout,
      entries: [{ binding: 0, resource: native.createView({ baseMipLevel: mip - 1, mipLevelCount: 1 }) }] });
    const pass = encoder.beginRenderPass({ label: `native-data-mip-pass-${mip}`,
      colorAttachments: [{ view: native.createView({ baseMipLevel: mip, mipLevelCount: 1 }), clearValue: [0, 0, 0, 0], loadOp: "clear", storeOp: "store" }]
    } as WebGPURenderPassDescriptorLike);
    pass.setPipeline(pipeline);
    pass.setBindGroup?.(0, group);
    pass.draw(3, 1, 0);
    pass.end();
  }
  device.queue.submit([encoder.finish()]);
}
