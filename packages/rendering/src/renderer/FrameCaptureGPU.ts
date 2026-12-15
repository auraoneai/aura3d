import type { RenderTarget } from "../RenderDevice";
import type { WebGPUDevice, WebGPUTextureLike } from "../WebGPUDevice";

const code = `
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var guide: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1., 3., i == 1u), select(-1., 3., i == 2u), 0., 1.);
}
struct Outputs { @location(0) color: vec4f, @location(1) id: u32 }
@fragment fn fs(@builtin(position) pos: vec4f) -> Outputs {
  let p = vec2i(pos.xy);
  return Outputs(textureLoad(scene, p, 0), pack4x8unorm(textureLoad(guide, p, 0)));
}`;

export function gpuFrameCapture(device: WebGPUDevice, width: number, height: number) {
  const gpu = device.nativeGpuDevice;
  const label = "renderer-frame-capture";
  const module = gpu.createShaderModule!({ label, code });
  const layout = gpu.createBindGroupLayout!({ label, entries: [0, 1].map(binding => ({
    binding, visibility: 2, texture: { sampleType: "unfilterable-float", viewDimension: "2d" }
  })) });
  const formats = ["rgba32float", "r32uint"];
  const pipeline = gpu.createRenderPipeline!({
    label, layout: gpu.createPipelineLayout!({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: "vs", buffers: [] },
    fragment: { module, entryPoint: "fs", targets: formats.map(format => ({ format })) },
    primitive: { topology: "triangle-list" }
  });
  const textures: WebGPUTextureLike[] = [];
  const dispose = () => { for (const texture of textures) texture.destroy(); };
  try {
    // RENDER_ATTACHMENT | COPY_SRC. Both outputs are resolved and independent
    // of the lifetime of the forward target and its MSAA backing storage.
    for (const format of formats) textures.push(gpu.createTexture!({ label, format, size: [width, height, 1], usage: 0x11 }));
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    dispose,
    resolve(scene: RenderTarget, guide: RenderTarget) {
      device.flushDrawBatch();
      const entries = [scene, guide].map((target, binding) => {
        const native = (target as RenderTarget & { nativeTexture?: WebGPUTextureLike }).nativeTexture;
        if (!native) throw new Error("FRAME_CAPTURE_SOURCE");
        return { binding, resource: native.createView({ mipLevelCount: 1 }) };
      });
      const group = gpu.createBindGroup!({ label, layout, entries });
      const encoder = gpu.createCommandEncoder!({ label });
      const pass = encoder.beginRenderPass({ label, colorAttachments: textures.map(texture => ({
        view: texture.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store"
      })) });
      pass.setPipeline(pipeline);
      pass.setBindGroup!(0, group);
      pass.draw(3);
      pass.end();
      gpu.queue.submit([encoder.finish()]);
      return { gpu, radiance: textures[0], ids: textures[1] };
    }
  };
}
