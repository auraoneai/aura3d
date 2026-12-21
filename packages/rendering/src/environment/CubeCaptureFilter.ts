import { cubeCaptureShader } from "../shaders/cubeCapture";
import { mipRoughness, mipCountForFaceSize, sourcePyramid, type PrefilterCubeSource, type PrefilterResult } from "./workers/cpuPrefilter";
import type { RenderDevice, RenderResourceCopyOptions, RenderTarget, UniformValue } from "../RenderDevice";
import { RenderPipeline } from "../RenderPipeline";
import { ShaderModule } from "../ShaderModule";
import { Sampler } from "../Sampler";
import { TextureBinding } from "../TextureBinding";
import { VertexBuffer } from "../VertexBuffer";
import { Texture } from "../Texture";
import { CUBE_FACE_ORDER, floatToHalf } from "./probeBuild";
import { VertexFormat } from "../VertexFormat";

interface FilterResources {
  readonly shader: ShaderModule;
  readonly pipeline: RenderPipeline;
  readonly vertices: VertexBuffer;
  readonly vertexBuffer: ReturnType<VertexBuffer["upload"]>;
}

/**
 * The GGX filter program, pipeline and triangle are built once per device. Building them for every capture
 * compiled and linked a program (WebGL2) or created a shader module and pipeline (WebGPU) per capture; a cube camera
 * that captures every frame recompiled every frame, and on WebGPU the new pipeline was still compiling when its draws
 * were issued. They live as long as the device (a few hundred bytes of GPU state).
 */
const filterResources = new WeakMap<RenderDevice, FilterResources>();

function filterResourcesFor(device: RenderDevice): FilterResources {
  const cached = filterResources.get(device);
  // A lost and restored context (or a disposed program) rebuilds them.
  if (cached && cached.shader.peek(device) === cached.pipeline.shader && !(cached.vertexBuffer as { readonly disposed?: boolean }).disposed) return cached;
  if (cached) {
    filterResources.delete(device);
    try { cached.pipeline.dispose(); cached.vertices.dispose(); cached.shader.dispose(); } catch { /* The lost context already released them. */ }
  }
  const vertices = new VertexBuffer(VertexFormat.P3, 3);
  const shader = new ShaderModule(cubeCaptureShader);
  try {
    vertices.setAttribute(0, "position", [-1, -1, 0]);
    vertices.setAttribute(1, "position", [3, -1, 0]);
    vertices.setAttribute(2, "position", [-1, 3, 0]);
    const vertexBuffer = vertices.upload(device);
    const pipeline = new RenderPipeline({ label: "cube-capture-ggx", shader: shader.compile(device), vertexFormat: vertices.format,
      topology: "triangles", renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false } });
    const resources = { shader, pipeline, vertices, vertexBuffer };
    filterResources.set(device, resources);
    return resources;
  } catch (error) {
    vertices.dispose();
    shader.dispose();
    throw error;
  }
}

/** One scratch target per level, valid only until the next iteration. */
function* filteredFaces(device: RenderDevice, source: Texture, levels: number, first: number, samples: number, signal?: AbortSignal) {
  const { pipeline, vertexBuffer } = filterResourcesFor(device);
  const mipSize = source.mipLevelCount > 1 ? source.width : 0;
  // The default sampler has no mip filter, so textureLod would keep reading level 0.
  const binding = new TextureBinding({ name: "u_source", texture: source, expectedDimension: "cube", required: true,
    ...(mipSize ? { sampler: Sampler.trilinear({ wrap: "clamp" }) } : {}) });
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
              uniforms: new Map<string, UniformValue>([["u_source", binding], ["u_settings", [face, roughness ** 4, samples, mipSize]]]) });
            if (device.drawChecked) device.drawChecked(command);
            else device.draw(command);
          } finally { device.endFrame(); }
        } finally { if (!device.disposed) device.setRenderTarget(previous); }
        yield { scratch, face, level };
      }
    } finally { scratch.dispose(); }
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
  const pyramid = sourcePyramid(input);
  const source = new Texture({ width: size, height: size, format: "rgba16f",
    cubeFaces: CUBE_FACE_ORDER.map((face, i) => ({ face, mipLevels: pyramid.map((level) => (
      { width: level.faceSize, height: level.faceSize, data: Uint16Array.from(level.faces[i]!, floatToHalf) }
    )) }))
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
    // Captured sources allocate their mips; the filter reads them per sample.
    if (source.colorTexture.mipLevelCount > 1) device.generateRenderTargetMipmaps!(source);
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
    // Queue order already puts each copy before the next draw into the scratch face and before any later use of the
    // cube, so only the encoding is awaited: waiting for the GPU queue after each of the 6 x mip copies cost one GPU
    // round trip per copy (48 for a 128 px cube) on every capture.
    try { await device.copyRenderTarget({ ...step.value, waitForQueue: false }); }
    catch (error) { steps.throw(error); throw error; }
    step = steps.next();
  }
  return step.value;
}
