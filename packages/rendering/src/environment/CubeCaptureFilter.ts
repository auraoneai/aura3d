import { cubeCaptureShader } from "../shaders/cubeCapture";
import { mipRoughness, mipCountForFaceSize, type PrefilterCubeSource, type PrefilterResult } from "./workers/cpuPrefilter";
import type { RenderDevice, RenderResourceCopyOptions, RenderTarget, UniformValue } from "../RenderDevice";
import { RenderPipeline } from "../RenderPipeline";
import { ShaderModule } from "../ShaderModule";
import { TextureBinding } from "../TextureBinding";
import { VertexBuffer } from "../VertexBuffer";
import { Texture } from "../Texture";
import { CUBE_FACE_ORDER, floatToHalf } from "./probeBuild";
import { VertexFormat } from "../VertexFormat";

/** One scratch target per level, valid only until the next iteration. */
function* filteredFaces(device: RenderDevice, source: Texture, levels: number, first: number, samples: number, signal?: AbortSignal) {
  const vertices = new VertexBuffer(VertexFormat.P3, 3);
  const shader = new ShaderModule(cubeCaptureShader);
  let pipeline: RenderPipeline | undefined;
  try {
    vertices.setAttribute(0, "position", [-1, -1, 0]);
    vertices.setAttribute(1, "position", [3, -1, 0]);
    vertices.setAttribute(2, "position", [-1, 3, 0]);
    const vertexBuffer = vertices.upload(device);
    pipeline = new RenderPipeline({ label: "cube-capture-ggx", shader: shader.compile(device), vertexFormat: vertices.format,
      topology: "triangles", renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false } });
    const binding = new TextureBinding({ name: "u_source", texture: source, expectedDimension: "cube", required: true });
    for (let level = first; level < levels; level++) {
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
                uniforms: new Map<string, UniformValue>([["u_source", binding], ["u_settings", [face, roughness ** 4, samples, 0]]]) });
              if (device.drawChecked) device.drawChecked(command);
              else device.draw(command);
            } finally { device.endFrame(); }
          } finally { if (!device.disposed) device.setRenderTarget(previous); }
          yield { scratch, face, level };
        }
      } finally { scratch.dispose(); }
    }
  } finally {
    pipeline?.dispose();
    vertices.dispose();
    shader.dispose();
  }
}


/** GPU GGX for synchronous probes. Keep mip zero exact and stop at the BRDF mip floor. */
export function filterProbeSync(device: RenderDevice, input: PrefilterCubeSource, samples: number, signal?: AbortSignal): PrefilterResult {
  signal?.throwIfAborted();
  const size = input.faceSize;
  const mipCount = mipCountForFaceSize(size);
  const levels = Array.from({ length: mipCount }, (_, i) => ({
    faceSize: size >> i, faces: i === 0 ? input.faces.slice() : new Array<Float32Array>(6)
  }));
  const source = new Texture({ width: size, height: size, format: "rgba16f",
    cubeFaces: CUBE_FACE_ORDER.map((face, i) => ({ face, mipLevels: [
      { width: size, height: size, data: Uint16Array.from(input.faces[i]!, floatToHalf) }
    ] }))
  });
  try {
    for (const { scratch, face, level } of filteredFaces(device, source, mipCount, 1, samples, signal)) {
      const previous = device.getRenderTarget?.() ?? null;
      try {
        device.setRenderTarget(scratch);
        levels[level]!.faces[face] = device.readFloatPixels(0, 0, scratch.width, scratch.height);
      } finally { if (!device.disposed) device.setRenderTarget(previous); }
    }
    signal?.throwIfAborted();
    return { faceSize: size, mipCount, levels };
  } finally { source.dispose(); }
}

/** Pause before overwriting scratch until the current layer copy has been queued. */
function* filterSteps(device: RenderDevice, source: RenderTarget, signal?: AbortSignal): Generator<RenderResourceCopyOptions, RenderTarget> {
  const levels = 1 + Math.floor(Math.log2(source.width));
  let cube: RenderTarget | undefined;
  try {
    cube = device.createRenderTarget({ width: source.width, height: source.height, format: "rgba16f", depth: false,
      label: source.label + "-ggx", dimension: "cube", mipLevelCount: levels });
    for (const { scratch, face, level } of filteredFaces(device, source.colorTexture, levels, 0, 64, signal)) {
      yield { source: scratch, destination: cube, destinationLayer: face, destinationMipLevel: level, signal };
    }
    signal?.throwIfAborted();
    return cube;
  } catch (error) {
    cube?.dispose();
    throw error;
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
