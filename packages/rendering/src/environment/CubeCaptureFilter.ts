import { cubeCaptureShader } from "../shaders/cubeCapture";
import { mipRoughness } from "./workers/cpuPrefilter";
import type { RenderDevice, RenderResourceCopyOptions, RenderTarget, UniformValue } from "../RenderDevice";
import { RenderPipeline } from "../RenderPipeline";
import { ShaderModule } from "../ShaderModule";
import { TextureBinding } from "../TextureBinding";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";

/** Pause before overwriting scratch until the current layer copy has been queued. */
function* filterSteps(device: RenderDevice, source: RenderTarget, signal?: AbortSignal): Generator<RenderResourceCopyOptions, RenderTarget> {
  const levels = 1 + Math.floor(Math.log2(source.width));
  const vertices = new VertexBuffer(VertexFormat.P3, 3);
  const shader = new ShaderModule(cubeCaptureShader);
  let pipeline: RenderPipeline | undefined;
  let cube: RenderTarget | undefined;
  try {
    vertices.setAttribute(0, "position", [-1, -1, 0]);
    vertices.setAttribute(1, "position", [3, -1, 0]);
    vertices.setAttribute(2, "position", [-1, 3, 0]);
    const vertexBuffer = vertices.upload(device);
    pipeline = new RenderPipeline({ label: "cube-capture-ggx", shader: shader.compile(device), vertexFormat: vertices.format,
      topology: "triangles", renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false } });
    cube = device.createRenderTarget({ width: source.width, height: source.height, format: "rgba16f", depth: false,
      label: source.label + "-ggx", dimension: "cube", mipLevelCount: levels });
    const binding = new TextureBinding({ name: "u_source", texture: source.colorTexture, expectedDimension: "cube", required: true });
    for (let level = 0; level < levels; level++) {
      const size = source.width >> level;
      const roughness = mipRoughness(level, levels);
      const scratch = device.createRenderTarget({ width: size, height: size, format: "rgba16f", depth: false, label: "cube-filter-face" });
      try {
        for (let face = 0; face < 6; face++) {
          signal?.throwIfAborted();
          const previous = device.getRenderTarget?.() ?? null;
          try {
            device.setRenderTarget(scratch);
            device.beginFrame(size, size);
            try {
              const command = pipeline.createDrawCommand({ label: "cube-capture-ggx", vertexBuffer, vertexCount: 3,
                uniforms: new Map<string, UniformValue>([["u_source", binding], ["u_settings", [face, roughness ** 4, 0, 0]]]) });
              if (device.drawChecked) device.drawChecked(command);
              else device.draw(command);
            } finally { device.endFrame(); }
          } finally { if (!device.disposed) device.setRenderTarget(previous); }
          yield { source: scratch, destination: cube, destinationLayer: face, destinationMipLevel: level, signal };
        }
      } finally { scratch.dispose(); }
    }
    signal?.throwIfAborted();
    return cube;
  } catch (error) {
    cube?.dispose();
    throw error;
  } finally {
    pipeline?.dispose();
    vertices.dispose();
    shader.dispose();
  }
}

export function filterCapturedCubeSync(device: RenderDevice, source: RenderTarget): RenderTarget {
  if (!device.copyRenderTargetSync) throw new Error("GPU cube capture requires captureAsync() on this backend.");
  const steps = filterSteps(device, source);
  let step = steps.next();
  while (!step.done) {
    try { device.copyRenderTargetSync(step.value); }
    catch (error) { steps.throw(error); throw error; }
    step = steps.next();
  }
  return step.value;
}

export async function filterCapturedCube(device: RenderDevice, source: RenderTarget, signal?: AbortSignal): Promise<RenderTarget> {
  if (!device.copyRenderTarget) throw new Error("HDR cube capture requires GPU subresource copies.");
  const steps = filterSteps(device, source, signal);
  let step = steps.next();
  while (!step.done) {
    try { await device.copyRenderTarget(step.value); }
    catch (error) { steps.throw(error); throw error; }
    step = steps.next();
  }
  return step.value;
}
