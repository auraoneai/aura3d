/**
 * WebGPU compute ray tracing for the scene-lighting systems: the flattened scene (`SceneTraceGeometry`) and its
 * BVH are uploaded to storage buffers once per build (refits rewrite them in place), and WGSL kernels
 * (`shaders/scene-trace/sceneTrace.wgsl.ts`) trace DDGI probe rays and blend the probe atlases, relight the
 * radiance-cache / voxel-reflection volumes and build their mip pyramids, and gather progressive lightmap passes.
 * The kernels mirror the CPU tracer (`SceneRayTracer`), which remains the WebGL2 implementation and the fallback
 * after device loss.
 *
 * Results stay on the GPU: the DDGI atlas and the voxel pyramid are copied into rgba32float textures that the
 * forward programs bind directly (borrowed by the renderer device, never read back). Only instrumentation (the
 * DDGI convergence metric, probe states) and finished lightmap passes (which must become certified CPU lightmaps)
 * are read back, asynchronously.
 *
 * Device limits: the triangle buffer (48 bytes per triangle) is the largest binding; a scene fits when
 * `48 · triangles <= min(maxStorageBufferBindingSize, maxBufferSize)` (the renderer requests the adapter's real
 * limits). `GpuSceneTracer.capacity` reports the exact numbers when a scene exceeds them.
 */
import type { Texture } from "../Texture";
import type { DDGIProbeField, DDGIProbeFieldRenderData } from "./DdgiProbeField";
import { RECEIVER_CHANGE_HISTORY, RECEIVER_MAX_HISTORY } from "./radianceReceivers";
import type { SceneRadianceCache } from "./SceneRadianceCache";
import type { SceneTraceGeometry } from "./SceneTraceGeometry";
import type { SceneBvh } from "./SceneBvh";
import type { SceneTraceLight } from "./SceneRayTracer";
import { sphericalFibonacci } from "./SceneRayTracer";
import type { VoxelIndirectRenderData } from "./VoxelIndirectLighting";
import { DDGI_SAMPLE_WGSL } from "../shaders/advanced-lighting/native-ddgi";
import {
  ddgiTraceWgsl, DDGI_BLEND_WGSL, DDGI_GUTTER_WGSL, LIGHTMAP_GATHER_WGSL, RADIANCE_CACHE_CLEAR_WGSL,
  RADIANCE_CACHE_PUBLISH_WGSL, RADIANCE_CACHE_RELIGHT_WGSL, VOXEL_MIP_WGSL
} from "../shaders/scene-trace/sceneTrace.wgsl";

// ---------------------------------------------------------------------------------------------------------------
// Structural WebGPU subset

export interface GpuTraceBuffer { destroy(): void; mapAsync?(mode: number): Promise<void>; getMappedRange?(): ArrayBuffer; unmap?(): void }
export interface GpuTraceTexture {
  readonly width: number; readonly height: number; readonly dimension: string; readonly depthOrArrayLayers: number;
  readonly sampleCount: number; readonly format: string; readonly usage: number; readonly mipLevelCount: number;
  createView(descriptor?: object): unknown;
  destroy(): void;
}
export interface GpuTracePipeline { getBindGroupLayout(index: number): unknown }
export interface GpuTracePass {
  setPipeline(pipeline: GpuTracePipeline): void;
  setBindGroup(index: number, group: unknown): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}
export interface GpuTraceRenderPass {
  setPipeline(pipeline: GpuTracePipeline): void;
  setBindGroup(index: number, group: unknown): void;
  setViewport(x: number, y: number, width: number, height: number, minDepth: number, maxDepth: number): void;
  setScissorRect(x: number, y: number, width: number, height: number): void;
  draw(vertexCount: number): void;
  end(): void;
}
export interface GpuTraceEncoder {
  beginComputePass(descriptor?: object): GpuTracePass;
  beginRenderPass?(descriptor: object): GpuTraceRenderPass;
  copyTextureToBuffer?(source: object, destination: object, size: readonly number[]): void;
  copyBufferToTexture(source: object, destination: object, size: readonly number[]): void;
  copyBufferToBuffer(source: GpuTraceBuffer, sourceOffset: number, destination: GpuTraceBuffer, destinationOffset: number, size: number): void;
  resolveQuerySet?(querySet: unknown, first: number, count: number, destination: GpuTraceBuffer, offset: number): void;
  finish(): unknown;
}
export interface GpuTraceDevice {
  readonly features?: { has(name: string): boolean };
  createQuerySet?(descriptor: { type: "timestamp"; count: number; label?: string }): { destroy(): void };
  readonly limits?: Readonly<Record<string, number>>;
  readonly lost?: Promise<unknown>;
  createBuffer(descriptor: { size: number; usage: number; label?: string }): GpuTraceBuffer;
  createTexture(descriptor: object): GpuTraceTexture;
  createShaderModule(descriptor: { code: string; label?: string }): unknown;
  createComputePipeline(descriptor: { layout: "auto"; compute: { module: unknown; entryPoint: string }; label?: string }): GpuTracePipeline;
  createBindGroup(descriptor: { layout: unknown; entries: { binding: number; resource: unknown }[]; label?: string }): unknown;
  createCommandEncoder(descriptor?: object): GpuTraceEncoder;
  createRenderPipeline?(descriptor: object): GpuTracePipeline;
  createSampler?(descriptor: object): unknown;
  createBindGroupLayout?(descriptor: object): unknown;
  createPipelineLayout?(descriptor: object): unknown;
  readonly queue: {
    writeBuffer(buffer: GpuTraceBuffer, offset: number, data: ArrayBufferView): void;
    writeTexture(destination: object, data: ArrayBufferView, layout: object, size: readonly number[]): void;
    submit(commands: unknown[]): void;
    onSubmittedWorkDone?(): Promise<void>;
  };
}
/** The renderer device that binds the compute outputs (`WebGPUDevice.borrowSampledTexture`). */
export interface GpuTraceOwner {
  readonly generation?: number;
  borrowSampledTexture(options: { producerDevice: object; generation: number; currentGeneration?: () => number; native: GpuTraceTexture }): Texture;
  /** The device-resident native texture of a renderer texture (uploads it first; compressed and render-target textures included). */
  getNativeTexture?(texture: Texture): GpuTraceTexture;
}

const BUFFER = { MAP_READ: 0x01, COPY_SRC: 0x04, COPY_DST: 0x08, UNIFORM: 0x40, STORAGE: 0x80, QUERY_RESOLVE: 0x200 } as const;
/** Compute passes timed per frame (GI records one or two; later ones go untimed). */
const TIMED_PASSES = 8;
const TEXTURE = { COPY_SRC: 0x01, COPY_DST: 0x02, TEXTURE_BINDING: 0x04, RENDER_ATTACHMENT: 0x10 } as const;
const WORKGROUP = 64;
const MAX_GROUPS = 65535;

/** WebGPU default limits (used when the device reports none). */
export const GPU_TRACE_DEFAULT_LIMITS = { maxStorageBufferBindingSize: 134217728, maxBufferSize: 268435456, maxTextureArrayLayers: 256 } as const;
/** Bytes per triangle in the largest scene binding. */
export const GPU_TRACE_TRIANGLE_BYTES = 48;

/** Workgroup grid for `count` invocations of a 64-wide kernel; kernels index `id.x + id.y · groups.x · 64`. */
export function dispatchGrid(count: number): [number, number] {
  const groups = Math.max(1, Math.ceil(count / WORKGROUP));
  const x = Math.min(groups, MAX_GROUPS);
  return [x, Math.ceil(groups / x)];
}

function align(bytes: number, to = 16): number { return Math.max(to, Math.ceil(bytes / to) * to); }

/** Exceeded device limit for a scene, with the exact numbers. */
export interface GpuTraceCapacityFailure {
  readonly resource: "triangles" | "bvh-nodes";
  readonly requiredBytes: number;
  readonly limitBytes: number;
  /** Most triangles (or nodes) the limit holds. */
  readonly maxElements: number;
}

/** Packs traced lights as 6 vec4 per light (the `sceneLights` layout). */
export function packSceneTraceLights(lights: readonly SceneTraceLight[]): Float32Array {
  const out = new Float32Array(Math.max(1, lights.length) * 24);
  lights.forEach((light, i) => {
    const o = i * 24;
    const kind = light.kind === "directional" ? 0 : light.kind === "point" ? 1 : light.kind === "spot" ? 2 : 3;
    out.set([...light.position, kind, ...light.direction, light.range, ...light.color, light.intensity,
      ...(light.right ?? [0, 0, 0]), light.spotAngle, ...(light.up ?? [0, 0, 0]), light.penumbra,
      light.decay ?? 2, light.castsShadow ? 1 : 0, light.twoSided ? 1 : 0, 0], o);
  });
  return out;
}

/** GPU node buffer: `(min, bitcast(leftOrFirst))`, `(max, bitcast(count))` per node. */
export function packGpuBvhNodes(bvh: SceneBvh): Float32Array {
  const out = new Float32Array(bvh.nodeCount * 8);
  const words = new Uint32Array(out.buffer);
  const nb = bvh.nodeBuffer, links = bvh.nodeLinks;
  for (let i = 0; i < bvh.nodeCount; i += 1) {
    const o = i * 8;
    out[o] = nb[o]!; out[o + 1] = nb[o + 1]!; out[o + 2] = nb[o + 2]!; words[o + 3] = links[i * 2]!;
    out[o + 4] = nb[o + 4]!; out[o + 5] = nb[o + 5]!; out[o + 6] = nb[o + 6]!; words[o + 7] = links[i * 2 + 1]!;
  }
  return out;
}

/** GPU triangle buffer: `(v0, bitcast(source))`, `(e1, bitcast(material))`, `(e2, 0)` per BVH slot. */
export function packGpuBvhTriangles(bvh: SceneBvh, geometry: Pick<SceneTraceGeometry, "materialIds">): Float32Array {
  const out = new Float32Array(bvh.triangleCount * 12);
  const words = new Uint32Array(out.buffer);
  const tb = bvh.triangleBuffer;
  for (let slot = 0; slot < bvh.triangleCount; slot += 1) {
    const o = slot * 12, t = slot * 16, src = bvh.triIndices[slot]!;
    out[o] = tb[t]!; out[o + 1] = tb[t + 1]!; out[o + 2] = tb[t + 2]!; words[o + 3] = src;
    out[o + 4] = tb[t + 4]!; out[o + 5] = tb[t + 5]!; out[o + 6] = tb[t + 6]!; words[o + 7] = geometry.materialIds[src]!;
    out[o + 8] = tb[t + 8]!; out[o + 9] = tb[t + 9]!; out[o + 10] = tb[t + 10]!;
  }
  return out;
}

/** GPU UV buffer: `(uv0, uv1)`, `(uv2, 0, 0)` per BVH slot. */
export function packGpuBvhUvs(bvh: SceneBvh, geometry: Pick<SceneTraceGeometry, "uvs">): Float32Array {
  const out = new Float32Array(bvh.triangleCount * 8);
  for (let slot = 0; slot < bvh.triangleCount; slot += 1) {
    const src = bvh.triIndices[slot]! * 6, o = slot * 8;
    for (let k = 0; k < 6; k += 1) out[o + k] = geometry.uvs[src + k]!;
  }
  return out;
}

interface SceneResources {
  readonly nodes: GpuTraceBuffer;
  readonly tris: GpuTraceBuffer;
  readonly uvs: GpuTraceBuffer;
  readonly materials: GpuTraceBuffer;
  readonly albedo: GpuTraceTexture;
  readonly albedoView: unknown;
  readonly params: GpuTraceBuffer;
  readonly triangleCount: number;
  readonly nodeCount: number;
  readonly albedoLayers: number;
}

/** Shared device state: pipelines, scene buffers, lights, and per-frame command recording. */
export class GpuSceneTracer {
  readonly device: GpuTraceDevice;
  readonly owner: GpuTraceOwner;
  readonly limits: { readonly maxStorageBufferBindingSize: number; readonly maxBufferSize: number; readonly maxTextureArrayLayers: number };
  private scene: SceneResources | null = null;
  private lights: GpuTraceBuffer | null = null;
  private lightCapacity = 0;
  private lightCount = 0;
  private sceneVersion = 0;
  private readonly pipelines = new Map<string, GpuTracePipeline>();
  private readonly sceneGroups = new WeakMap<GpuTracePipeline, { version: number; group: unknown }>();
  private encoder: GpuTraceEncoder | null = null;
  private pass: GpuTracePass | null = null;
  private readonly afterSubmit: (() => void)[] = [];
  private lostReason: string | null = null;
  private atlasLayout: [number, number] = [256, 256];
  private disposed = false;
  /**
   * GPU milliseconds of the last measured frame's GI compute passes (timestamp queries). A device without
   * `timestamp-query` reports the time from the GI submit until the queue drained, which also contains the frame's other
   * GPU work: `gpuTiming` says which. Null before the first result.
   */
  lastGpuMs: number | null = null;
  /** What `lastGpuMs` measures. */
  readonly gpuTiming: "timestamp" | "queue-completion";
  private timer: { readonly queries: { destroy(): void }; readonly resolve: GpuTraceBuffer; readonly read: GpuTraceBuffer; pending: boolean } | null = null;
  private timedPasses = 0;
  /** Dispatches recorded in the last submitted frame (kernel entry point and workgroup grid). */
  lastDispatches: { readonly kernel: string; readonly groups: readonly [number, number] }[] = [];
  private recording: { readonly kernel: string; readonly groups: readonly [number, number] }[] = [];

  constructor(device: GpuTraceDevice, owner: GpuTraceOwner) {
    this.device = device;
    this.owner = owner;
    const limits = device.limits ?? {};
    this.limits = {
      maxStorageBufferBindingSize: limits.maxStorageBufferBindingSize ?? GPU_TRACE_DEFAULT_LIMITS.maxStorageBufferBindingSize,
      maxBufferSize: limits.maxBufferSize ?? GPU_TRACE_DEFAULT_LIMITS.maxBufferSize,
      maxTextureArrayLayers: limits.maxTextureArrayLayers ?? GPU_TRACE_DEFAULT_LIMITS.maxTextureArrayLayers
    };
    this.gpuTiming = device.features?.has("timestamp-query") && device.createQuerySet ? "timestamp" : "queue-completion";
    void device.lost?.then((info) => { this.lostReason ??= `device lost (${String((info as { reason?: string; message?: string } | undefined)?.message || (info as { reason?: string } | undefined)?.reason || "unknown")})`; });
  }

  /** Why the GPU path stopped working, or null while it is usable. */
  get failure(): string | null { return this.lostReason; }
  get triangleCount(): number { return this.scene?.triangleCount ?? 0; }

  /** Mark the tracer unusable (an exception in a GPU call); the driver falls back to the CPU tracer. */
  fail(reason: string): void { this.lostReason ??= reason; }

  /** Null when the scene fits the device's storage limits, else the binding that does not fit. */
  capacity(triangles: number, nodes: number): GpuTraceCapacityFailure | null {
    const limit = Math.min(this.limits.maxStorageBufferBindingSize, this.limits.maxBufferSize);
    if (triangles * GPU_TRACE_TRIANGLE_BYTES > limit) {
      return { resource: "triangles", requiredBytes: triangles * GPU_TRACE_TRIANGLE_BYTES, limitBytes: limit, maxElements: Math.floor(limit / GPU_TRACE_TRIANGLE_BYTES) };
    }
    if (nodes * 32 > limit) return { resource: "bvh-nodes", requiredBytes: nodes * 32, limitBytes: limit, maxElements: Math.floor(limit / 32) };
    return null;
  }

  pipeline(key: string, code: string, entryPoint: string): GpuTracePipeline {
    let pipeline = this.pipelines.get(key);
    if (!pipeline) {
      pipeline = this.device.createComputePipeline({ layout: "auto", label: `aura3d-scene-trace:${key}`,
        compute: { module: this.device.createShaderModule({ code, label: `aura3d-scene-trace:${key}` }), entryPoint } });
      this.pipelines.set(key, pipeline);
    }
    return pipeline;
  }

  buffer(size: number, usage: number, label: string): GpuTraceBuffer {
    return this.device.createBuffer({ size: align(size), usage, label: `aura3d-scene-trace:${label}` });
  }

  write(buffer: GpuTraceBuffer, data: ArrayBufferView, offset = 0): void {
    this.device.queue.writeBuffer(buffer, offset, data);
  }

  /** Upload a newly built scene (replaces the previous one). */
  uploadScene(geometry: SceneTraceGeometry, bvh: SceneBvh): void {
    this.releaseScene();
    const storage = BUFFER.STORAGE | BUFFER.COPY_DST;
    const nodes = this.buffer(bvh.nodeCount * 32, storage, "bvh-nodes");
    const tris = this.buffer(bvh.triangleCount * GPU_TRACE_TRIANGLE_BYTES, storage, "triangles");
    const uvs = this.buffer(bvh.triangleCount * 32, storage, "uvs");
    const materials = this.buffer(geometry.materials.byteLength, storage, "materials");
    const params = this.buffer(16, BUFFER.UNIFORM | BUFFER.COPY_DST, "scene-params");
    const { layerSize, layers, tileSize, data } = geometry.atlas;
    const albedo = this.device.createTexture({ label: "aura3d-scene-trace:albedo", size: [layerSize, layerSize, layers], format: "rgba8unorm",
      dimension: "2d", usage: TEXTURE.TEXTURE_BINDING | TEXTURE.COPY_DST | TEXTURE.COPY_SRC | TEXTURE.RENDER_ATTACHMENT, mipLevelCount: 1, sampleCount: 1 });
    this.scene = { nodes, tris, uvs, materials, albedo, albedoView: albedo.createView({ dimension: "2d-array" }), params,
      triangleCount: bvh.triangleCount, nodeCount: bvh.nodeCount, albedoLayers: layers };
    this.write(nodes, packGpuBvhNodes(bvh));
    this.write(tris, packGpuBvhTriangles(bvh, geometry));
    this.write(uvs, packGpuBvhUvs(bvh, geometry));
    this.write(materials, geometry.materials);
    this.device.queue.writeTexture({ texture: albedo }, data, { bytesPerRow: layerSize * 4, rowsPerImage: layerSize }, [layerSize, layerSize, layers]);
    this.atlasLayout = [layerSize, tileSize];
    this.write(params, new Uint32Array([this.lightCount, layerSize, tileSize, 0]));
    this.sceneVersion += 1;
  }

  /**
   * Fill the albedo tiles of textures without CPU texels from their device copies: a render pass per tile samples
   * the source (any sampleable format, including compressed and render-target textures) with a 4×4 box filter at
   * the mip matching the tile and writes sRGB-encoded RGBA8 into the texture-array layer; the tile is then read
   * back and `onTexels(texture, rgba)` receives it (so the CPU tracer and later uploads carry it too).
   * `onFailure(texture, reason)` reports a texture the device cannot sample.
   */
  fillAlbedoTiles(tiles: readonly import("./SceneTraceGeometry").SceneTracePendingTexture[],
    onTexels: (texture: Texture, size: number, rgba: Uint8Array) => void, onFailure: (texture: Texture, reason: string) => void): number {
    const scene = this.scene;
    const device = this.device;
    if (!scene || tiles.length === 0) return 0;
    if (!device.createRenderPipeline || !device.createSampler || !device.createBindGroupLayout || !device.createPipelineLayout || !this.owner.getNativeTexture) {
      for (const tile of tiles) onFailure(tile.texture, "this WebGPU device cannot run the tile blit");
      return 0;
    }
    let filled = 0;
    for (const tile of tiles) {
      let native: GpuTraceTexture;
      try { native = this.owner.getNativeTexture(tile.texture); } catch (error) { onFailure(tile.texture, String((error as Error)?.message ?? error)); continue; }
      if (native.dimension !== "2d" || native.sampleCount !== 1) { onFailure(tile.texture, `a ${native.dimension} / ${native.sampleCount}x texture cannot be sampled as a 2D albedo map`); continue; }
      const unfilterable = /32float|32uint|32sint|depth|stencil/.test(native.format);
      if (/uint|sint|depth|stencil/.test(native.format)) { onFailure(tile.texture, `format ${native.format} holds no colour`); continue; }
      const pipeline = this.blitPipeline(unfilterable);
      const params = this.buffer(16, BUFFER.UNIFORM | BUFFER.COPY_DST, "albedo-blit-params");
      const maxDim = Math.max(native.width, native.height);
      const lod = Math.max(0, Math.min(native.mipLevelCount - 1, Math.log2(maxDim / (tile.size * 4))));
      this.write(params, new Float32Array([lod, native.mipLevelCount, 0, 0]));
      const view = native.createView({ dimension: "2d" });
      const group = device.createBindGroup({ label: "aura3d-scene-trace:albedo-blit", layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: view }, { binding: 1, resource: this.blitSampler() }, { binding: 2, resource: { buffer: params } }] });
      const encoder = this.commands();
      const pass = encoder.beginRenderPass!({ label: "aura3d-scene-trace:albedo-blit", colorAttachments: [{
        view: scene.albedo.createView({ dimension: "2d", baseArrayLayer: tile.layer, arrayLayerCount: 1 }), loadOp: "load", storeOp: "store" }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.setViewport(tile.x, tile.y, tile.size, tile.size, 0, 1);
      pass.setScissorRect(tile.x, tile.y, tile.size, tile.size);
      pass.draw(3);
      pass.end();
      this.recording.push({ kernel: "albedoBlit", groups: [tile.size, tile.size] });
      const bytesPerRow = Math.ceil(tile.size * 4 / 256) * 256;
      const readback = this.buffer(bytesPerRow * tile.size, BUFFER.MAP_READ | BUFFER.COPY_DST, "albedo-readback");
      if (encoder.copyTextureToBuffer && readback.mapAsync) {
        encoder.copyTextureToBuffer({ texture: scene.albedo, origin: [tile.x, tile.y, tile.layer] }, { buffer: readback, bytesPerRow, rowsPerImage: tile.size }, [tile.size, tile.size, 1]);
        this.onSubmitted(() => {
          void readback.mapAsync!(BUFFER.MAP_READ).then(() => {
            const bytes = new Uint8Array(readback.getMappedRange!().slice(0));
            readback.unmap!();
            const rgba = new Uint8Array(tile.size * tile.size * 4);
            for (let row = 0; row < tile.size; row += 1) rgba.set(bytes.subarray(row * bytesPerRow, row * bytesPerRow + tile.size * 4), row * tile.size * 4);
            readback.destroy();
            onTexels(tile.texture, tile.size, rgba);
          }, () => readback.destroy());
        });
      }
      this.onSubmitted(() => this.retire(params));
      filled += 1;
    }
    return filled;
  }

  private blitPipelines: [GpuTracePipeline | null, GpuTracePipeline | null] = [null, null];
  private sampler: unknown = null;
  private blitSampler(): unknown {
    this.sampler ??= this.device.createSampler!({ label: "aura3d-scene-trace:albedo-blit", magFilter: "linear", minFilter: "linear", mipmapFilter: "linear",
      addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
    return this.sampler;
  }
  private blitPipeline(unfilterable: boolean): GpuTracePipeline {
    const index = unfilterable ? 1 : 0;
    const cached = this.blitPipelines[index];
    if (cached) return cached;
    const device = this.device;
    const module = device.createShaderModule({ code: albedoBlitWgsl(unfilterable), label: "aura3d-scene-trace:albedo-blit" });
    const layout = device.createBindGroupLayout!({ label: "aura3d-scene-trace:albedo-blit", entries: [
      { binding: 0, visibility: 2, texture: { sampleType: unfilterable ? "unfilterable-float" : "float", viewDimension: "2d" } },
      { binding: 1, visibility: 2, sampler: { type: unfilterable ? "non-filtering" : "filtering" } },
      { binding: 2, visibility: 2, buffer: { type: "uniform" } }] });
    const pipeline = device.createRenderPipeline!({ label: "aura3d-scene-trace:albedo-blit",
      layout: device.createPipelineLayout!({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: "blitVertex" },
      fragment: { module, entryPoint: "blitFragment", targets: [{ format: "rgba8unorm" }] },
      primitive: { topology: "triangle-list" } });
    this.blitPipelines[index] = pipeline;
    return pipeline;
  }

  /** Rewrite node bounds and triangle positions after a refit (same topology). */
  refitScene(geometry: SceneTraceGeometry, bvh: SceneBvh): void {
    if (!this.scene || this.scene.triangleCount !== bvh.triangleCount || this.scene.nodeCount !== bvh.nodeCount) { this.uploadScene(geometry, bvh); return; }
    this.write(this.scene.nodes, packGpuBvhNodes(bvh));
    this.write(this.scene.tris, packGpuBvhTriangles(bvh, geometry));
    // The atlas may carry texels that landed since the upload (device readbacks of GPU-only textures).
    const { layerSize, layers, data } = geometry.atlas;
    if (this.scene.albedoLayers === layers) this.device.queue.writeTexture({ texture: this.scene.albedo }, data, { bytesPerRow: layerSize * 4, rowsPerImage: layerSize }, [layerSize, layerSize, layers]);
    else this.uploadScene(geometry, bvh);
  }

  setLights(lights: readonly SceneTraceLight[]): void {
    const packed = packSceneTraceLights(lights);
    if (!this.lights || this.lightCapacity < packed.byteLength) {
      this.lights?.destroy();
      this.lightCapacity = Math.max(packed.byteLength, this.lightCapacity * 2);
      this.lights = this.buffer(this.lightCapacity, BUFFER.STORAGE | BUFFER.COPY_DST, "lights");
      this.sceneVersion += 1;
    }
    this.write(this.lights, packed);
    this.lightCount = lights.length;
    if (this.scene) this.write(this.scene.params, new Uint32Array([lights.length, this.atlasLayout[0], this.atlasLayout[1], 0]));
  }

  get hasScene(): boolean { return this.scene !== null && this.lights !== null; }

  /** The scene bind group (group 0) for a traced kernel's pipeline. */
  sceneGroup(pipeline: GpuTracePipeline): unknown {
    const scene = this.scene, lights = this.lights;
    if (!scene || !lights) throw new Error("GPU scene tracer has no scene");
    const cached = this.sceneGroups.get(pipeline);
    if (cached && cached.version === this.sceneVersion) return cached.group;
    const group = this.device.createBindGroup({ label: "aura3d-scene-trace:scene", layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: scene.nodes } }, { binding: 1, resource: { buffer: scene.tris } },
      { binding: 2, resource: { buffer: scene.uvs } }, { binding: 3, resource: { buffer: scene.materials } },
      { binding: 4, resource: { buffer: lights } }, { binding: 5, resource: scene.albedoView },
      { binding: 6, resource: { buffer: scene.params } }
    ] });
    this.sceneGroups.set(pipeline, { version: this.sceneVersion, group });
    return group;
  }

  /** The frame's compute pass (opened on first use). */
  computePass(): GpuTracePass {
    if (!this.encoder) this.encoder = this.device.createCommandEncoder({ label: "aura3d-scene-trace" });
    if (!this.pass) this.pass = this.encoder.beginComputePass({ label: "aura3d-scene-trace", ...this.timedPass() });
    return this.pass;
  }

  /** Timestamp writes for the next compute pass; none while the previous measurement is still being read. */
  private timedPass(): { readonly timestampWrites?: object } {
    if (this.gpuTiming !== "timestamp" || this.timer?.pending || this.timedPasses >= TIMED_PASSES) return {};
    this.timer ??= { pending: false,
      queries: this.device.createQuerySet!({ type: "timestamp", count: TIMED_PASSES * 2, label: "aura3d-scene-trace:timer" }),
      resolve: this.buffer(TIMED_PASSES * 16, BUFFER.QUERY_RESOLVE | BUFFER.COPY_SRC, "timer-resolve"),
      read: this.buffer(TIMED_PASSES * 16, BUFFER.MAP_READ | BUFFER.COPY_DST, "timer-read") };
    const first = this.timedPasses++ * 2;
    return { timestampWrites: { querySet: this.timer.queries, beginningOfPassWriteIndex: first, endOfPassWriteIndex: first + 1 } };
  }

  /** Resolve this frame's pass timestamps and read them back without stalling. */
  private readTimer(encoder: GpuTraceEncoder): void {
    const timer = this.timer, count = this.timedPasses;
    this.timedPasses = 0;
    if (!timer || timer.pending || count === 0 || !encoder.resolveQuerySet || !timer.read.mapAsync) return;
    encoder.resolveQuerySet(timer.queries, 0, count * 2, timer.resolve, 0);
    encoder.copyBufferToBuffer(timer.resolve, 0, timer.read, 0, count * 16);
    timer.pending = true;
    this.onSubmitted(() => {
      void timer.read.mapAsync!(BUFFER.MAP_READ).then(() => {
        const stamps = new BigUint64Array(timer.read.getMappedRange!().slice(0));
        timer.read.unmap!();
        timer.pending = false;
        let nanoseconds = 0;
        for (let i = 0; i < count; i += 1) nanoseconds += Math.max(0, Number(stamps[i * 2 + 1]! - stamps[i * 2]!));
        this.lastGpuMs = nanoseconds / 1e6;
      }, () => undefined);
    });
  }

  /** Record a 1D dispatch of `count` invocations. */
  dispatch(kernel: string, pipeline: GpuTracePipeline, groups: readonly unknown[], count: number): void {
    const pass = this.computePass();
    pass.setPipeline(pipeline);
    groups.forEach((group, index) => pass.setBindGroup(index, group));
    const [x, y] = dispatchGrid(count);
    pass.dispatchWorkgroups(x, y, 1);
    this.recording.push({ kernel, groups: [x, y] });
  }

  /** Record a dispatch of exactly `workgroups` groups (one per probe). */
  dispatchGroups(kernel: string, pipeline: GpuTracePipeline, groups: readonly unknown[], workgroups: number): void {
    const pass = this.computePass();
    pass.setPipeline(pipeline);
    groups.forEach((group, index) => pass.setBindGroup(index, group));
    pass.dispatchWorkgroups(workgroups, 1, 1);
    this.recording.push({ kernel, groups: [workgroups, 1] });
  }

  /** Commands after the compute pass (copies). Closes the pass. */
  commands(): GpuTraceEncoder {
    this.pass?.end();
    this.pass = null;
    if (!this.encoder) this.encoder = this.device.createCommandEncoder({ label: "aura3d-scene-trace" });
    return this.encoder;
  }

  /** Run after this frame's submit (readback mapping). */
  onSubmitted(callback: () => void): void { this.afterSubmit.push(callback); }

  /** Submit the frame's GI work (before the renderer encodes the frame that samples it). */
  submit(): void {
    if (!this.encoder) return;
    const encoder = this.commands();
    this.readTimer(encoder);
    this.encoder = null;
    this.device.queue.submit([encoder.finish()]);
    this.lastDispatches = this.recording;
    this.recording = [];
    if (this.gpuTiming === "queue-completion") {
      const started = performance.now();
      void this.device.queue.onSubmittedWorkDone?.().then(() => { this.lastGpuMs = performance.now() - started; }, () => undefined);
    }
    for (const callback of this.afterSubmit.splice(0)) callback();
  }

  /** Destroy a native resource once the queue has finished the work using it. */
  retire(resource: { destroy(): void }): void {
    const done = this.device.queue.onSubmittedWorkDone?.();
    if (done) void done.then(() => resource.destroy(), () => resource.destroy());
    else resource.destroy();
  }

  /** Borrow a native rgba32float texture as a renderer `Texture` for the forward programs. */
  borrow(native: GpuTraceTexture): Texture {
    const generation = this.owner.generation ?? 0;
    return this.owner.borrowSampledTexture({ producerDevice: this.device, generation, currentGeneration: () => this.owner.generation ?? 0, native });
  }

  private releaseScene(): void {
    const scene = this.scene;
    if (!scene) return;
    this.scene = null;
    for (const resource of [scene.nodes, scene.tris, scene.uvs, scene.materials, scene.params, scene.albedo]) this.retire(resource);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pass = null; this.encoder = null;
    this.releaseScene();
    if (this.lights) this.retire(this.lights);
    this.lights = null;
    if (this.timer) for (const resource of [this.timer.queries, this.timer.resolve, this.timer.read]) this.retire(resource);
    this.timer = null;
  }
}

/**
 * Albedo tile blit: a full-viewport triangle; each output texel averages a 4×4 grid of samples across its footprint
 * at `params.x` mip (filtered sampling, or `textureLoad` for unfilterable float formats) and stores sRGB-encoded
 * colour with linear alpha, the encoding of `SceneTraceAlbedoAtlas`.
 */
export function albedoBlitWgsl(unfilterable: boolean): string {
  return /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: vec4f;
struct BlitOut { @builtin(position) position: vec4f, @location(0) uv: vec2f };
@vertex fn blitVertex(@builtin(vertex_index) index: u32) -> BlitOut {
  let p = vec2f(f32((index << 1u) & 2u), f32(index & 2u)) * 2.0 - vec2f(1.0);
  return BlitOut(vec4f(p, 0.0, 1.0), vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
}
fn blitEncode(c: f32) -> f32 {
  let v = clamp(c, 0.0, 1.0);
  return select(1.055 * pow(v, 1.0 / 2.4) - 0.055, v * 12.92, v <= 0.0031308);
}
fn blitTap(uv: vec2f) -> vec4f {
  ${unfilterable
    ? "let level = i32(params.x + 0.5);\n  let dims = vec2f(textureDimensions(source, level));\n  return textureLoad(source, vec2i(clamp(uv * dims, vec2f(0.0), dims - vec2f(1.0))), level);"
    : "return textureSampleLevel(source, sourceSampler, uv, params.x);"}
}
@fragment fn blitFragment(input: BlitOut) -> @location(0) vec4f {
  let texel = vec2f(dpdx(input.uv.x), dpdy(input.uv.y));
  var sum = vec4f(0.0);
  for (var y = 0; y < 4; y += 1) {
    for (var x = 0; x < 4; x += 1) {
      sum += blitTap(input.uv + (vec2f(f32(x), f32(y)) - vec2f(1.5)) * 0.25 * texel);
    }
  }
  let c = sum / 16.0;
  return vec4f(blitEncode(c.r), blitEncode(c.g), blitEncode(c.b), clamp(c.a, 0.0, 1.0));
}
`;
}

/** Copy layout of a padded buffer into a texture (rows aligned to 256 bytes). */
function rowStrideTexels(width: number): number { return Math.ceil(width * 16 / 256) * 16; }

// ---------------------------------------------------------------------------------------------------------------
// DDGI

/** GPU DDGI probe field: traces and blends probes with compute; the atlas stays on the GPU. */
export class GpuDdgiField {
  readonly field: DDGIProbeField;
  readonly maxProbesPerUpdate: number;
  private readonly tracer: GpuSceneTracer;
  private readonly width: number;
  private readonly height: number;
  private readonly stride: number;
  private readonly state: GpuTraceBuffer;
  private readonly rays: GpuTraceBuffer;
  private readonly directions: GpuTraceBuffer;
  private readonly updates: GpuTraceBuffer;
  private readonly delta: GpuTraceBuffer;
  private readonly params: GpuTraceBuffer;
  private readonly readback: GpuTraceBuffer;
  private readonly atlas: GpuTraceTexture;
  private readonly texture: Texture;
  private readonly blendGroup: unknown;
  private readonly gutterGroup: unknown;
  private traceGroup: unknown;
  private cursor = 0;
  private frame = 0;
  private version = 0;
  private reading = false;
  private totalUpdates = 0;
  /** Relative irradiance change of the last read-back update (`Σ|ΔE| / Σ|E|`), 1 before the first readback. */
  lastRelativeChange = 1;
  /** Probes updated at least once / probes marked inside geometry, from the last readback. */
  convergedProbes = 0;
  inactiveProbes = 0;

  constructor(tracer: GpuSceneTracer, field: DDGIProbeField, maxRaysPerUpdate: number) {
    this.tracer = tracer;
    this.field = field;
    const v = field.volume;
    const rays = field.raysPerProbe;
    this.maxProbesPerUpdate = Math.max(1, Math.min(v.totalProbes, Math.floor(maxRaysPerUpdate / rays)));
    const initial = field.renderData();
    this.width = initial.texture.width;
    this.height = initial.texture.height;
    this.stride = rowStrideTexels(this.width);
    const storage = BUFFER.STORAGE | BUFFER.COPY_DST;
    this.state = tracer.buffer(this.stride * this.height * 16, storage | BUFFER.COPY_SRC, "ddgi-state");
    this.rays = tracer.buffer(this.maxProbesPerUpdate * rays * 16, BUFFER.STORAGE, "ddgi-rays");
    this.directions = tracer.buffer(rays * 16, storage, "ddgi-directions");
    this.updates = tracer.buffer(v.totalProbes * 4, storage | BUFFER.COPY_SRC, "ddgi-updates");
    this.delta = tracer.buffer(16, storage | BUFFER.COPY_SRC, "ddgi-delta");
    this.params = tracer.buffer(112, BUFFER.UNIFORM | BUFFER.COPY_DST, "ddgi-params");
    this.readback = tracer.buffer(16 + v.totalProbes * 4, BUFFER.MAP_READ | BUFFER.COPY_DST, "ddgi-readback");
    const padded = new Float32Array(this.stride * this.height * 4);
    const source = initial.texture.getMipLevel(0)!.data as Float32Array;
    for (let y = 0; y < this.height; y += 1) padded.set(source.subarray(y * this.width * 4, (y + 1) * this.width * 4), y * this.stride * 4);
    tracer.write(this.state, padded);
    this.atlas = tracer.device.createTexture({ label: "aura3d-scene-trace:ddgi-atlas", size: [this.width, this.height, 1], format: "rgba32float",
      dimension: "2d", usage: TEXTURE.TEXTURE_BINDING | TEXTURE.COPY_DST, mipLevelCount: 1, sampleCount: 1 });
    this.copyToAtlas();
    this.texture = tracer.borrow(this.atlas);
    const blend = tracer.pipeline("ddgi-blend", DDGI_BLEND_WGSL, "ddgiBlend");
    this.blendGroup = tracer.device.createBindGroup({ label: "aura3d-scene-trace:ddgi-blend", layout: blend.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: { buffer: this.rays } },
      { binding: 2, resource: { buffer: this.state } }, { binding: 3, resource: { buffer: this.updates } },
      { binding: 4, resource: { buffer: this.delta } }, { binding: 5, resource: { buffer: this.directions } }
    ] });
    const gutter = tracer.pipeline("ddgi-gutter", DDGI_GUTTER_WGSL, "ddgiGutters");
    this.gutterGroup = tracer.device.createBindGroup({ label: "aura3d-scene-trace:ddgi-gutter", layout: gutter.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: { buffer: this.state } }
    ] });
  }

  get revision(): number { return this.version; }

  private copyToAtlas(): void {
    this.tracer.commands().copyBufferToTexture({ buffer: this.state, bytesPerRow: this.stride * 16, rowsPerImage: this.height }, { texture: this.atlas }, [this.width, this.height, 1]);
  }

  /** Trace and blend up to `maxProbesPerUpdate` probes (round robin) this frame. Returns the probes updated. */
  update(): number {
    const v = this.field.volume;
    const rays = this.field.raysPerProbe;
    const count = this.maxProbesPerUpdate;
    this.frame += 1;
    const dirs = sphericalFibonacci(rays, (this.frame * 2.399963) % (2 * Math.PI));
    const packedDirs = new Float32Array(rays * 4);
    for (let r = 0; r < rays; r += 1) packedDirs.set([dirs[r * 3]!, dirs[r * 3 + 1]!, dirs[r * 3 + 2]!, 0], r * 4);
    const t = this.tracer;
    t.write(this.directions, packedDirs);
    const floats = new Float32Array(28);
    const words = new Uint32Array(floats.buffer);
    floats.set([...v.origin, v.normalBias, ...v.spacing, 0, ...v.probeCount, v.irradianceOctSize,
      v.visibilityOctSize, v.irradianceAtlasHeight, v.chebyshevBias, this.stride], 0);
    words[16] = rays; words[17] = this.cursor; words[18] = count; words[19] = v.totalProbes;
    floats.set([...this.field.skyRadiance, v.hysteresis, Math.hypot(v.spacing[0], v.spacing[1], v.spacing[2]) * 1.5, 0, 0, 0], 20);
    t.write(this.params, floats);
    t.write(this.delta, new Uint32Array(4));
    const trace = t.pipeline("ddgi-trace", ddgiTraceWgsl(DDGI_SAMPLE_WGSL), "ddgiTrace");
    this.traceGroup ??= t.device.createBindGroup({ label: "aura3d-scene-trace:ddgi-trace", layout: trace.getBindGroupLayout(1), entries: [
      { binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: { buffer: this.state } },
      { binding: 2, resource: { buffer: this.rays } }, { binding: 3, resource: { buffer: this.directions } }
    ] });
    t.dispatch("ddgiTrace", trace, [t.sceneGroup(trace), this.traceGroup], rays * count);
    t.dispatchGroups("ddgiBlend", t.pipeline("ddgi-blend", DDGI_BLEND_WGSL, "ddgiBlend"), [this.blendGroup], count);
    t.dispatchGroups("ddgiGutters", t.pipeline("ddgi-gutter", DDGI_GUTTER_WGSL, "ddgiGutters"), [this.gutterGroup], count);
    this.copyToAtlas();
    if (!this.reading && this.readback.mapAsync) {
      this.reading = true;
      const encoder = t.commands();
      encoder.copyBufferToBuffer(this.delta, 0, this.readback, 0, 16);
      encoder.copyBufferToBuffer(this.updates, 0, this.readback, 16, v.totalProbes * 4);
      t.onSubmitted(() => {
        void this.readback.mapAsync!(BUFFER.MAP_READ).then(() => {
          const words = new Uint32Array(this.readback.getMappedRange!().slice(0));
          this.readback.unmap!();
          this.lastRelativeChange = words[1]! > 0 ? words[0]! / words[1]! : 0;
          let converged = 0, inactive = 0;
          for (let i = 0; i < v.totalProbes; i += 1) {
            const value = words[4 + i]!;
            if ((value & 0x7fffffff) > 0) converged += 1;
            if (value & 0x80000000) inactive += 1;
          }
          this.convergedProbes = converged; this.inactiveProbes = inactive;
          this.reading = false;
        }, () => { this.reading = false; });
      });
    }
    this.cursor = (this.cursor + count) % v.totalProbes;
    this.totalUpdates += count;
    this.version += 1;
    return count;
  }

  /** Render data for the forward programs (the GPU atlas texture). */
  renderData(): DDGIProbeFieldRenderData {
    const v = this.field.volume;
    return { texture: this.texture, origin: v.origin as unknown as DDGIProbeFieldRenderData["origin"], spacing: v.spacing as unknown as DDGIProbeFieldRenderData["spacing"],
      probeCount: v.probeCount, irradianceOctSize: v.irradianceOctSize, visibilityOctSize: v.visibilityOctSize,
      irradianceAtlasHeight: v.irradianceAtlasHeight, normalBias: v.normalBias, chebyshevBias: v.chebyshevBias, revision: this.version };
  }

  dispose(): void {
    this.texture.dispose();
    for (const resource of [this.state, this.rays, this.directions, this.updates, this.delta, this.params, this.readback, this.atlas]) this.tracer.retire(resource);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Radiance cache / voxel reflection volume

/** GPU relight of a `SceneRadianceCache` volume: one full pass over every surface cell per frame. */
export class GpuRadianceVolume {
  readonly cache: SceneRadianceCache;
  private readonly tracer: GpuSceneTracer;
  private readonly n: number;
  private readonly levels: { readonly dimensions: readonly [number, number, number]; readonly scale: number; readonly offset: number }[];
  private readonly radiance: GpuTraceBuffer;
  private readonly pyramid: GpuTraceBuffer;
  private readonly params: GpuTraceBuffer;
  private readonly mipParams: GpuTraceBuffer[];
  private readonly texture: Texture;
  private readonly native: GpuTraceTexture;
  private readonly textureHeight: number;
  /** First texel of the per-cell irradiance block (receivers). */
  private readonly irradianceOffset: number;
  private receiverHistory = 0;
  private lightsMoved = false;
  private cells: GpuTraceBuffer | null = null;
  private cellBytes = 0;
  private cellCount = 0;
  private cellOfOffset = 0;
  private groups: { relight: unknown; clear: unknown; publish: unknown } | null = null;
  private readonly mipGroups: unknown[];
  private readSection = 0;
  private passes = 0;
  private clearPending = false;
  private frame = 0;
  private version = 0;
  completedPasses = 0;

  constructor(tracer: GpuSceneTracer, cache: SceneRadianceCache) {
    this.tracer = tracer;
    this.cache = cache;
    const n = this.n = cache.resolution;
    this.levels = [];
    let offset = 0, scale = 1;
    let dims: [number, number, number] = [n, n, n];
    for (;;) {
      this.levels.push({ dimensions: dims, scale, offset });
      offset += dims[0] * dims[1] * dims[2];
      if (dims.every((d) => d === 1)) break;
      dims = dims.map((d) => Math.ceil(d / 2)) as [number, number, number];
      scale *= 2;
    }
    const width = 1024;
    this.irradianceOffset = offset;
    if (cache.receivers) offset += n ** 3;
    this.textureHeight = Math.ceil(offset / width);
    const storage = BUFFER.STORAGE | BUFFER.COPY_DST;
    this.radiance = tracer.buffer((cache.receivers ? 4 : 3) * n ** 3 * 16, storage, "cache-radiance");
    this.pyramid = tracer.buffer(width * this.textureHeight * 16, BUFFER.STORAGE | BUFFER.COPY_SRC, "cache-pyramid");
    this.params = tracer.buffer(96, BUFFER.UNIFORM | BUFFER.COPY_DST, "cache-params");
    const mip = tracer.pipeline("voxel-mip", VOXEL_MIP_WGSL, "voxelMip");
    this.mipParams = [];
    this.mipGroups = [];
    for (let l = 1; l < this.levels.length; l += 1) {
      const buffer = tracer.buffer(32, BUFFER.UNIFORM | BUFFER.COPY_DST, `voxel-mip-${l}`);
      const s = this.levels[l - 1]!, d = this.levels[l]!;
      tracer.write(buffer, new Uint32Array([...s.dimensions, s.offset, ...d.dimensions, d.offset]));
      this.mipParams.push(buffer);
      this.mipGroups.push(tracer.device.createBindGroup({ label: "aura3d-scene-trace:voxel-mip", layout: mip.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer } }, { binding: 1, resource: { buffer: this.pyramid } }] }));
    }
    this.native = tracer.device.createTexture({ label: "aura3d-scene-trace:voxel-volume", size: [width, this.textureHeight, 1], format: "rgba32float",
      dimension: "2d", usage: TEXTURE.TEXTURE_BINDING | TEXTURE.COPY_DST, mipLevelCount: 1, sampleCount: 1 });
    this.texture = tracer.borrow(this.native);
  }

  /** Upload the cache's current surface cells (call after `cache.rebuild`). */
  rebuild(): void {
    const t = this.tracer;
    const { data, cellCount, cellOfOffset } = this.cache.gpuCellData();
    if (!this.cells || this.cellBytes < data.byteLength) {
      if (this.cells) t.retire(this.cells);
      this.cellBytes = align(data.byteLength);
      this.cells = t.buffer(this.cellBytes, BUFFER.STORAGE | BUFFER.COPY_DST, "cache-cells");
      this.groups = null;
    }
    t.write(this.cells, data);
    this.cellCount = cellCount;
    this.cellOfOffset = cellOfOffset;
    if (this.cache.builds <= 1) { this.passes = 0; this.completedPasses = 0; }
    this.clearPending = true;
  }

  get surfaceCells(): number { return this.cellCount; }
  /** Passes averaged into the receivers' irradiance so far. */
  get receiverPasses(): number { return this.receiverHistory; }
  /** The traced lights changed: older receiver passes give way to new ones. */
  lightsChanged(): void { this.lightsMoved = true; }
  get revision(): number { return this.version; }

  update(): void {
    const t = this.tracer;
    if (!this.cells) return;
    const relight = t.pipeline("cache-relight", RADIANCE_CACHE_RELIGHT_WGSL, "cacheRelight");
    const clear = t.pipeline("cache-clear", RADIANCE_CACHE_CLEAR_WGSL, "cacheClear");
    const publish = t.pipeline("cache-publish", RADIANCE_CACHE_PUBLISH_WGSL, "cachePublish");
    this.groups ??= {
      relight: t.device.createBindGroup({ label: "aura3d-scene-trace:cache-relight", layout: relight.getBindGroupLayout(1), entries: [
        { binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: { buffer: this.cells } }, { binding: 2, resource: { buffer: this.radiance } }] }),
      clear: t.device.createBindGroup({ label: "aura3d-scene-trace:cache-clear", layout: clear.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: { buffer: this.cells } }, { binding: 2, resource: { buffer: this.radiance } }] }),
      publish: t.device.createBindGroup({ label: "aura3d-scene-trace:cache-publish", layout: publish.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: { buffer: this.cells } },
        { binding: 2, resource: { buffer: this.radiance } }, { binding: 3, resource: { buffer: this.pyramid } }] })
    };
    this.frame += 1;
    const c = this.cache;
    const mode = this.passes === 0 ? 0 : this.passes <= c.bounces ? 1 : 2;
    const blend = this.passes === 0 ? 1 : 1 - c.hysteresis;
    const { min, max } = c.volume.bounds;
    const floats = new Float32Array(24);
    const words = new Uint32Array(floats.buffer);
    if (this.clearPending || this.lightsMoved) this.receiverHistory = Math.min(this.receiverHistory, RECEIVER_CHANGE_HISTORY);
    this.lightsMoved = false;
    floats.set([...min, this.n, ...max, this.cellCount, ...c.sky, c.gatherRays, mode, blend, c.energyConservation, this.frame]);
    words[16] = this.readSection; words[17] = 1 - this.readSection; words[18] = 2; words[19] = this.cellOfOffset;
    words[20] = c.receivers ? 1 : 0; words[21] = this.completedPasses; words[22] = this.receiverHistory; words[23] = this.irradianceOffset;
    t.write(this.params, floats);
    const n3 = this.n ** 3;
    if (this.clearPending) { t.dispatch("cacheClear", clear, [this.groups.clear], n3); this.clearPending = false; }
    if (this.cellCount > 0) t.dispatch("cacheRelight", relight, [t.sceneGroup(relight), this.groups.relight], this.cellCount);
    t.dispatch("cachePublish", publish, [this.groups.publish], n3);
    const mip = t.pipeline("voxel-mip", VOXEL_MIP_WGSL, "voxelMip");
    for (let l = 1; l < this.levels.length; l += 1) {
      const d = this.levels[l]!.dimensions;
      t.dispatch("voxelMip", mip, [this.mipGroups[l - 1]], d[0] * d[1] * d[2]);
    }
    t.commands().copyBufferToTexture({ buffer: this.pyramid, bytesPerRow: 1024 * 16, rowsPerImage: this.textureHeight }, { texture: this.native }, [1024, this.textureHeight, 1]);
    this.readSection = 1 - this.readSection;
    if (mode !== 0) this.receiverHistory = Math.min(this.receiverHistory + 1, RECEIVER_MAX_HISTORY);
    this.passes = Math.min(this.passes + 1, c.bounces + 1);
    this.completedPasses += 1;
    this.version += 1;
  }

  renderData(): VoxelIndirectRenderData {
    const limits = this.cache.volume.tracingLimits;
    const { min, max } = this.cache.volume.bounds;
    return { texture: this.texture, bounds: { min, max }, resolution: [this.n, this.n, this.n],
      levels: this.levels.map((level) => ({ dimensions: level.dimensions, scale: level.scale, offset: level.offset })),
      sceneVisibility: limits.sceneVisibility, ...(this.cache.receivers ? { cellIrradiance: true } : {}), maxConeSteps: limits.maxConeSteps, hemisphereCones: limits.hemisphereCones, revision: this.version };
  }

  dispose(): void {
    this.texture.dispose();
    for (const resource of [this.radiance, this.pyramid, this.params, ...this.mipParams, this.native, ...(this.cells ? [this.cells] : [])]) this.tracer.retire(resource);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Progressive lightmap gather

/** One lightmap target's GPU gather: passes of `samplesPerPass` interleaved samples out of `totalSamples`. */
export class GpuLightmapGather {
  readonly texelCount: number;
  readonly totalSamples: number;
  readonly samplesPerPass: number;
  readonly passCount: number;
  private readonly tracer: GpuSceneTracer;
  private readonly texels: GpuTraceBuffer;
  private readonly accum: GpuTraceBuffer;
  private readonly params: GpuTraceBuffer;
  private readonly readback: GpuTraceBuffer;
  private readonly sky: readonly [number, number, number];
  private readonly maxDistance: number;
  private group: unknown;
  private pass = 0;
  private cursor = 0;
  private reading = false;
  private disposed = false;
  /** Called with a copy of the accumulators (`rgb sum, samples` per texel) after each completed pass. */
  onPass: ((pass: number, accum: Float32Array) => void) | null = null;

  constructor(tracer: GpuSceneTracer, texels: Float32Array, totalSamples: number, samplesPerPass: number, sky: readonly [number, number, number], maxDistance: number) {
    this.tracer = tracer;
    this.texelCount = texels.length / 8;
    this.totalSamples = totalSamples;
    this.samplesPerPass = Math.min(samplesPerPass, totalSamples);
    this.passCount = Math.ceil(totalSamples / this.samplesPerPass);
    this.sky = sky;
    this.maxDistance = maxDistance;
    this.texels = tracer.buffer(texels.byteLength, BUFFER.STORAGE | BUFFER.COPY_DST, "lightmap-texels");
    this.accum = tracer.buffer(this.texelCount * 16, BUFFER.STORAGE | BUFFER.COPY_SRC, "lightmap-accum");
    this.params = tracer.buffer(48, BUFFER.UNIFORM | BUFFER.COPY_DST, "lightmap-params");
    this.readback = tracer.buffer(this.texelCount * 16, BUFFER.MAP_READ | BUFFER.COPY_DST, "lightmap-readback");
    tracer.write(this.texels, texels);
  }

  /** Passes completed and read back. */
  get completedPasses(): number { return this.pass - (this.reading ? 1 : 0); }
  get done(): boolean { return this.pass >= this.passCount && !this.reading; }

  /** Dispatch up to `rayBudget` sample rays this frame; returns the rays dispatched. */
  step(rayBudget: number): number {
    if (this.disposed || this.reading || this.pass >= this.passCount) return 0;
    const t = this.tracer;
    const count = Math.min(this.texelCount - this.cursor, Math.max(WORKGROUP, Math.floor(rayBudget / this.samplesPerPass)));
    const pipeline = t.pipeline("lightmap-gather", LIGHTMAP_GATHER_WGSL, "lightmapGather");
    this.group ??= t.device.createBindGroup({ label: "aura3d-scene-trace:lightmap", layout: pipeline.getBindGroupLayout(1), entries: [
      { binding: 0, resource: { buffer: this.params } }, { binding: 1, resource: { buffer: this.texels } }, { binding: 2, resource: { buffer: this.accum } }] });
    const floats = new Float32Array(12);
    const words = new Uint32Array(floats.buffer);
    floats.set([...this.sky, this.maxDistance]);
    words[4] = this.cursor; words[5] = count; words[6] = this.samplesPerPass; words[7] = this.pass;
    words[8] = this.totalSamples; words[9] = this.passCount;
    t.write(this.params, floats);
    t.dispatch("lightmapGather", pipeline, [t.sceneGroup(pipeline), this.group], count);
    this.cursor += count;
    if (this.cursor >= this.texelCount) {
      this.cursor = 0;
      const completed = this.pass;
      this.pass += 1;
      if (this.readback.mapAsync) {
        this.reading = true;
        t.commands().copyBufferToBuffer(this.accum, 0, this.readback, 0, this.texelCount * 16);
        t.onSubmitted(() => {
          void this.readback.mapAsync!(BUFFER.MAP_READ).then(() => {
            const data = new Float32Array(this.readback.getMappedRange!().slice(0));
            this.readback.unmap!();
            this.reading = false;
            if (!this.disposed) this.onPass?.(completed, data);
          }, () => { this.reading = false; });
        });
      }
    }
    return count * this.samplesPerPass;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const resource of [this.texels, this.accum, this.params, this.readback]) this.tracer.retire(resource);
  }
}
