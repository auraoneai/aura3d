/**
 * `renderer.pathTrace` scene integration: the per-renderer progressive path tracer.
 *
 * `ScenePathTracer.frame(...)` runs once per rendered frame. It packs the frame's render items, lights and environment
 * (`PathTraceSceneBuilder`), uploads only what changed, traces `samplesPerFrame` paths per pixel into a running mean
 * while the camera and scene stay still (any change resets the mean), denoises, and returns the textures the display
 * post pass composites over the raster frame.
 *
 * - WebGL2: fragment-shader tracer (`PT_TRACE_FRAGMENT_GLSL`) into ping-pong RGBA32F multi-target framebuffers, scene
 *   buffers in RGBA32F data textures; denoise with the Hush a-trous filter (`HUSH_DENOISER_GLSL_BODY`) or the FFX /
 *   OIDN progressive beauty fallback (`OIDN_FALLBACK_BEAUTY_FRAGMENT_BODY_GLSL`). Devices without float colour
 *   targets accumulate in RGBA8 with a Reinhard encoding.
 * - WebGPU: compute tracer (`ptTraceComputeWgsl`) on the renderer's own GPUDevice through `ComputeContext`, scene in
 *   storage buffers; denoise with the FFX / OIDN fp16 compute denoiser (`OIDN_FP16_BEAUTY_COMPUTE_WGSL`, needs
 *   `shader-f16`) or the Hush compute denoiser (`HUSH_DENOISER_WGSL`).
 */

import {
  createComputeContext,
  DEFAULT_RENDER_STATE,
  DENOISER_STANDALONE_GLSL_PRELUDE,
  HUSH_DENOISER_GLSL,
  HUSH_DENOISER_WGSL,
  OIDN_FALLBACK_BEAUTY_FRAGMENT_BODY_GLSL,
  OIDN_FP16_BEAUTY_COMPUTE_WGSL,
  Sampler,
  Texture,
  TextureBinding,
  VertexBuffer,
  VertexFormat,
  buildDenoiserUniforms,
  type CollectedLight,
  type ComputeBuffer,
  type ComputeContext,
  type ComputePipeline,
  type ComputeSampler,
  type EnvironmentLightingOptions,
  type PathTraceSampler,
  type RenderDevice,
  type RenderItem,
  type RenderShaderProgram,
  type RenderTarget,
  type UniformValue,
  type RenderBuffer
} from "@aura3d/rendering";
import { invertMat4, PathTraceSceneBuilder, PT_TEXTURE_WIDTH, type PathTraceSceneBuffers } from "./sceneData.js";
import { PT_FULLSCREEN_VERTEX_GLSL, PT_MARKER, PT_TRACE_FRAGMENT_GLSL, ptTraceComputeWgsl } from "./shaders.js";
import { ptDenoiseMarkerGlsl, PT_COPY_FRAGMENT_GLSL_TEMPLATE } from "@aura3d/rendering/engine-shaders";

export type ScenePathTraceDenoise = "hush" | "oidn" | "none";

export interface ScenePathTracerSettings {
  readonly denoise: ScenePathTraceDenoise;
  readonly maxBounces: number;
  readonly samplesPerFrame: number;
  readonly progressive: boolean;
  readonly russianRouletteBounce: number;
  readonly radianceClamp: number;
  readonly sampler: PathTraceSampler;
  /** Trace resolution as a fraction of the canvas, (0, 1]. */
  readonly resolutionScale: number;
  /** Stop tracing once this many samples per pixel have accumulated (the image is kept). */
  readonly maxSamples: number;
  readonly maxTriangles: number;
  readonly atlasTileSize: number;
}

/** The frame camera fields the tracer reads (a superset-compatible view of the renderer's camera). */
export interface ScenePathTraceCamera {
  readonly viewProjectionMatrix?: ArrayLike<number>;
  readonly viewMatrix?: ArrayLike<number>;
  readonly projectionMatrix?: ArrayLike<number>;
  readonly position?: readonly [number, number, number];
  readonly near?: number;
  readonly projection?: "perspective" | "orthographic";
}

export interface ScenePathTraceFrameInput {
  readonly items: readonly RenderItem[];
  readonly lights: readonly CollectedLight[];
  readonly environment: EnvironmentLightingOptions | false | undefined;
  readonly camera: ScenePathTraceCamera;
  /** Canvas size in device pixels. */
  readonly width: number;
  readonly height: number;
}

export interface ScenePathTraceOutput {
  /** Denoised (or raw) radiance, linear HDR, premultiplied by primary-hit coverage. */
  readonly color: Texture;
  /** Alpha = fraction of the pixel covered by traced geometry. */
  readonly coverage: Texture;
  /** 1 when `color` holds Reinhard-encoded radiance (WebGL2 without float colour targets). */
  readonly encoded: boolean;
}

/** Live state of one scene path tracer, as `renderer.pathTrace(...).stats()` reports it. */
export interface ScenePathTraceStats {
  readonly backend: "webgl2" | "webgpu" | "none";
  readonly status: "starting" | "accumulating" | "converged" | "unavailable";
  /** Samples per pixel in the current running mean. */
  readonly samples: number;
  /** Frames traced into the current mean. */
  readonly frames: number;
  /** How many times the mean was reset (camera, scene, light, environment or size change). */
  readonly resets: number;
  readonly width: number;
  readonly height: number;
  readonly triangles: number;
  readonly instances: number;
  readonly lights: number;
  readonly denoiser: string;
  /** CPU time of the last `frame()` call (packing + command submission), milliseconds. */
  readonly lastFrameMs: number;
  readonly pendingTextures: number;
  /** GPU-only meshes whose first vertex readback has not landed yet. */
  readonly pendingGeometry: number;
  readonly warnings: readonly string[];
  /** Per-view tracers when the frame renders authored camera views (`cameras.array` / `cameras.stereo`). */
  readonly views?: readonly ScenePathTraceStats[];
}

const NEAREST = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });
const LINEAR = new Sampler({ minFilter: "linear", magFilter: "linear", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

function hashFloats(values: ArrayLike<number>, seed = 0x811c9dc5): number {
  const f = new Float32Array(1);
  const u = new Uint32Array(f.buffer);
  let h = seed;
  for (let i = 0; i < values.length; i += 1) { f[0] = values[i]!; h = Math.imul(h ^ u[0]!, 0x01000193) >>> 0; }
  return h;
}

/** Camera uniforms shared by both backends. */
export function pathTraceCameraUniforms(camera: ScenePathTraceCamera): { readonly invViewProj: Float32Array; readonly camera: readonly number[]; readonly ray: readonly number[] } {
  const vp = camera.viewProjectionMatrix ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const inv = invertMat4(vp) ?? new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const projection = camera.projectionMatrix;
  const orthographic = camera.projection === "orthographic" || (projection ? Math.abs(projection[15]! - 1) < 1e-6 && Math.abs(projection[11]!) < 1e-6
    : Math.abs(vp[3]!) + Math.abs(vp[7]!) + Math.abs(vp[11]!) < 1e-9);
  const view = camera.viewMatrix;
  // Everything the rays need is in the view-projection: its w row is the view direction and the eye is the one point it
  // sends to x = y = w = 0. The camera's other fields can be missing, or (a scene camera's `position`) local to a parent.
  const length = Math.hypot(vp[3]!, vp[7]!, vp[11]!);
  const forward = !orthographic && length > 1e-9 ? [vp[3]! / length, vp[7]! / length, vp[11]! / length] : view ? [-view[2]!, -view[6]!, -view[10]!] : [0, 0, -1];
  const viewInverse = view ? invertMat4(view) : null;
  const position: readonly [number, number, number] = !orthographic && Math.abs(inv[11]!) > 1e-12
    ? [inv[8]! / inv[11]!, inv[9]! / inv[11]!, inv[10]! / inv[11]!]
    : viewInverse ? [viewInverse[12]!, viewInverse[13]!, viewInverse[14]!] : camera.position ?? [0, 0, 0];
  // NDC depth of the near plane under this projection (-1 for GL clip space, 0 for [0, 1], 1 for reversed Z).
  const near = Math.max(camera.near ?? 0.1, 1e-4);
  const p = [position[0] + forward[0]! * near * 1.0001, position[1] + forward[1]! * near * 1.0001, position[2] + forward[2]! * near * 1.0001];
  const cz = vp[2]! * p[0]! + vp[6]! * p[1]! + vp[10]! * p[2]! + vp[14]!;
  const cw = vp[3]! * p[0]! + vp[7]! * p[1]! + vp[11]! * p[2]! + vp[15]!;
  const nearZ = Math.abs(cw) > 1e-9 ? Math.max(-1, Math.min(1, cz / cw)) : -1;
  return { invViewProj: inv, camera: [position[0], position[1], position[2], orthographic ? 1 : 0], ray: [forward[0]!, forward[1]!, forward[2]!, nearZ] };
}

function sceneUniformVectors(scene: PathTraceSceneBuffers): Record<string, readonly number[]> {
  const env = scene.environment;
  return {
    env: [env.mode, env.intensity, env.rotation, env.rgbe ? 1 : 0],
    ambient: [...env.ambient, env.gradient ? 1 : 0],
    hemiSky: [...(env.hemisphere?.sky ?? [0, 0, 0]), env.hemisphere ? 1 : 0],
    hemiGround: [...(env.hemisphere?.ground ?? [0, 0, 0]), 0],
    hemiUp: [...(env.hemisphere?.up ?? [0, 1, 0]), 0],
    gradSky: [...(env.gradient?.sky ?? [0, 0, 0]), 0],
    gradHorizon: [...(env.gradient?.horizon ?? [0, 0, 0]), 0],
    gradGround: [...(env.gradient?.ground ?? [0, 0, 0]), 0]
  };
}

interface Backend {
  readonly kind: "webgl2" | "webgpu";
  readonly denoiser: string;
  trace(scene: PathTraceSceneBuffers, uniforms: TraceUniforms, accumulate: boolean): ScenePathTraceOutput;
  dispose(): void;
}

interface TraceUniforms {
  readonly width: number;
  readonly height: number;
  readonly frameIndex: number;
  readonly settings: ScenePathTracerSettings;
  readonly camera: ReturnType<typeof pathTraceCameraUniforms>;
  readonly seed: number;
}

/** One progressive path tracer bound to a render device. */
export class ScenePathTracer {
  private readonly builder: PathTraceSceneBuilder;
  private backend: Backend | null = null;
  private backendError: string | null = null;
  private frameIndex = 0;
  private resets = 0;
  private cameraHash = -1;
  private sizeKey = "";
  private settingsKey = "";
  private lastOutput: ScenePathTraceOutput | null = null;
  private lastScene: PathTraceSceneBuffers | null = null;
  private lastFrameMs = 0;
  private width = 0;
  private height = 0;
  private status: ScenePathTraceStats["status"] = "starting";
  private readonly warnings = new Set<string>();

  constructor(private readonly device: RenderDevice, private settings: ScenePathTracerSettings) {
    // 256 layers is the WebGL2 minimum for MAX_ARRAY_TEXTURE_LAYERS and the WebGPU default maxTextureArrayLayers.
    this.builder = new PathTraceSceneBuilder(device, {
      atlasTileSize: settings.atlasTileSize,
      maxAtlasLayers: 256,
      maxTriangles: settings.maxTriangles,
      readStream: (buffer) => this.readVertexStream(buffer)
    });
  }

  /**
   * Reads a GPU-only vertex stream back to the CPU without stalling the frame: WebGL2 copies it into a staging buffer,
   * fences, and reads once the fence signals; WebGPU copies it into a mappable staging buffer and `mapAsync`s it
   * (or reads the device's CPU shadow when that is still valid).
   */
  private readVertexStream(buffer: VertexBuffer): Uint8Array | Promise<Uint8Array> {
    const renderBuffer = buffer.upload(this.device);
    if (this.device.kind === "webgpu") {
      try { return this.device.readBuffer(renderBuffer, 0, buffer.byteLength); } catch {
        const backend = this.ensureBackend();
        if (!(backend instanceof WebGPUPathTraceBackend)) throw new Error("no WebGPU compute context for buffer readback");
        return backend.readBuffer(renderBuffer, buffer.byteLength);
      }
    }
    return webgl2ReadBufferAsync(this.device, renderBuffer, buffer.byteLength);
  }

  updateSettings(settings: ScenePathTracerSettings): void {
    this.settings = settings;
  }

  /** Traces this frame. Returns null only when no backend can run on this device (the reason is in `stats()`). */
  frame(input: ScenePathTraceFrameInput): ScenePathTraceOutput | null {
    const started = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      const scale = Math.min(1, Math.max(0.1, this.settings.resolutionScale));
      const width = Math.max(1, Math.round(input.width * scale));
      const height = Math.max(1, Math.round(input.height * scale));
      const { scene, changed } = this.builder.update(input.items, input.lights, input.environment);
      for (const warning of this.builder.diagnostics()) this.warnings.add(warning);
      const camera = pathTraceCameraUniforms(input.camera);
      const cameraHash = hashFloats(camera.invViewProj, hashFloats(camera.camera));
      const sizeKey = `${width}x${height}`;
      const settingsKey = JSON.stringify(this.settings);
      const reset = changed || cameraHash !== this.cameraHash || sizeKey !== this.sizeKey || settingsKey !== this.settingsKey || !this.settings.progressive;
      if (reset) {
        if (this.frameIndex > 0) this.resets += 1;
        this.frameIndex = 0;
      }
      this.cameraHash = cameraHash;
      this.sizeKey = sizeKey;
      this.settingsKey = settingsKey;
      this.width = width;
      this.height = height;
      this.lastScene = scene;
      const backend = this.ensureBackend();
      if (!backend) {
        this.status = "unavailable";
        return null;
      }
      const converged = this.frameIndex * this.settings.samplesPerFrame >= this.settings.maxSamples;
      if (converged && this.lastOutput) {
        this.status = "converged";
        return this.lastOutput;
      }
      const output = backend.trace(scene, { width, height, frameIndex: this.frameIndex, settings: this.settings, camera, seed: (this.resets * 7919 + 17) >>> 0 }, this.settings.progressive);
      this.frameIndex += 1;
      this.status = this.frameIndex * this.settings.samplesPerFrame >= this.settings.maxSamples ? "converged" : "accumulating";
      this.lastOutput = output;
      return output;
    } catch (error) {
      this.warnings.add(`PATH_TRACE_FRAME_FAILED: ${error instanceof Error ? error.message : String(error)}`);
      this.status = "unavailable";
      return null;
    } finally {
      this.lastFrameMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - started;
    }
  }

  stats(): ScenePathTraceStats {
    return {
      backend: this.backend?.kind ?? "none",
      status: this.status,
      samples: this.frameIndex * this.settings.samplesPerFrame,
      frames: this.frameIndex,
      resets: this.resets,
      width: this.width,
      height: this.height,
      triangles: this.lastScene?.triangleCount ?? 0,
      instances: this.lastScene?.instanceCount ?? 0,
      lights: this.lastScene?.lightCount ?? 0,
      denoiser: this.backend?.denoiser ?? "none",
      lastFrameMs: this.lastFrameMs,
      pendingTextures: this.builder.pendingTextures,
      pendingGeometry: this.builder.pendingGeometry,
      warnings: [...this.warnings, ...(this.backendError ? [this.backendError] : [])]
    };
  }

  dispose(): void {
    this.backend?.dispose();
    this.backend = null;
  }

  private ensureBackend(): Backend | null {
    if (this.backend) return this.backend;
    if (this.backendError) return null;
    try {
      this.backend = this.device.kind === "webgpu"
        ? new WebGPUPathTraceBackend(this.device, this.settings.denoise, (w) => this.warnings.add(w))
        : new WebGL2PathTraceBackend(this.device, this.settings.denoise, (w) => this.warnings.add(w));
      return this.backend;
    } catch (error) {
      this.backendError = `PATH_TRACE_BACKEND_UNAVAILABLE: ${error instanceof Error ? error.message : String(error)}`;
      return null;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* WebGL2                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Asynchronous WebGL2 buffer readback: `copyBufferSubData` into a STREAM_READ staging buffer, `fenceSync`, poll the
 * fence on later ticks, then `getBufferSubData` (which no longer stalls). Falls back to the device's synchronous
 * `readBuffer` when the context cannot be entered (mock or non-WebGL2 devices).
 */
export function webgl2ReadBufferAsync(device: RenderDevice, buffer: RenderBuffer, byteLength: number): Uint8Array | Promise<Uint8Array> {
  const external = (device as { withExternalContext?: <T>(action: (gl: WebGL2RenderingContext) => T) => T }).withExternalContext?.bind(device);
  const handle = (buffer as { handle?: WebGLBuffer }).handle;
  if (!external || !handle) return device.readBuffer(buffer, 0, byteLength);
  let staging: WebGLBuffer | null = null;
  let sync: WebGLSync | null = null;
  external((gl) => {
    staging = gl.createBuffer();
    gl.bindBuffer(gl.COPY_READ_BUFFER, handle);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, staging);
    gl.bufferData(gl.COPY_WRITE_BUFFER, byteLength, gl.STREAM_READ);
    gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, byteLength);
    sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  });
  return new Promise<Uint8Array>((resolve, reject) => {
    const poll = (attempt: number): void => {
      try {
        const done = external((gl) => {
          const status = gl.clientWaitSync(sync!, 0, 0);
          if (status === gl.WAIT_FAILED) throw new Error("WebGL2 fence wait failed");
          if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED && attempt < 600) return null;
          const out = new Uint8Array(byteLength);
          gl.bindBuffer(gl.COPY_READ_BUFFER, staging);
          gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, out);
          gl.deleteSync(sync);
          gl.deleteBuffer(staging);
          return out;
        });
        if (done) resolve(done);
        else setTimeout(() => poll(attempt + 1), 4);
      } catch (error) {
        // A frame was active on this tick: retry on the next one.
        if ((error as { code?: string }).code === "FRAME_ALREADY_ACTIVE" && attempt < 600) setTimeout(() => poll(attempt + 1), 4);
        else reject(error);
      }
    };
    setTimeout(() => poll(0), 0);
  });
}

/** RGBA32F data texture `PT_TEXTURE_WIDTH` texels wide holding an array of vec4. */
class DataTexture {
  texture: Texture | null = null;
  private rows = 0;
  private revision = -1;
  constructor(private readonly label: string) {}

  sync(values: Float32Array, revision: number, ranges?: readonly (readonly [number, number])[]): Texture {
    if (this.texture && revision === this.revision) return this.texture;
    const vec4s = Math.max(1, Math.ceil(values.length / 4));
    const rows = Math.max(1, Math.ceil(vec4s / PT_TEXTURE_WIDTH));
    if (!this.texture || rows > this.rows) {
      this.texture?.dispose();
      const capacity = Math.max(rows, Math.ceil(this.rows * 1.5));
      const data = new Float32Array(PT_TEXTURE_WIDTH * capacity * 4);
      data.set(values.subarray(0, Math.min(values.length, data.length)));
      this.texture = new Texture({ width: PT_TEXTURE_WIDTH, height: capacity, format: "rgba32f", colorSpace: "linear", data, generateMipmaps: false, dynamic: true, flipY: false, label: this.label });
      this.rows = capacity;
    } else if (ranges && ranges.length > 0) {
      for (const [start, end] of ranges) {
        const r0 = Math.floor(start / PT_TEXTURE_WIDTH);
        const r1 = Math.ceil(end / PT_TEXTURE_WIDTH);
        const region = new Float32Array((r1 - r0) * PT_TEXTURE_WIDTH * 4);
        region.set(values.subarray(r0 * PT_TEXTURE_WIDTH * 4, Math.min(values.length, r1 * PT_TEXTURE_WIDTH * 4)));
        this.texture.update(region, { x: 0, y: r0, width: PT_TEXTURE_WIDTH, height: r1 - r0 });
      }
    } else {
      const data = new Float32Array(PT_TEXTURE_WIDTH * this.rows * 4);
      data.set(values.subarray(0, Math.min(values.length, data.length)));
      this.texture.update(data);
    }
    this.revision = revision;
    return this.texture;
  }

  dispose(): void {
    this.texture?.dispose();
    this.texture = null;
  }
}

function dummyCube(): Texture {
  const face = (name: "px" | "nx" | "py" | "ny" | "pz" | "nz") => ({ face: name, mipLevels: [{ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }] });
  return new Texture({ width: 1, height: 1, dimension: "cube", format: "rgba8", colorSpace: "linear", cubeFaces: [face("px"), face("nx"), face("py"), face("ny"), face("pz"), face("nz")], generateMipmaps: false, label: "path-trace-dummy-cube" });
}

function atlasTexture(scene: PathTraceSceneBuffers, usage?: ("sampled" | "copy-dst")[]): Texture {
  return new Texture({
    width: scene.atlas.size,
    height: scene.atlas.size,
    dimension: "2d-array",
    layers: scene.atlas.layers,
    format: "rgba8",
    colorSpace: "linear",
    data: scene.atlas.data,
    generateMipmaps: false,
    flipY: false,
    ...(usage ? { usage } : {}),
    label: "path-trace-atlas"
  });
}

const DENOISE_MARKER_GLSL = (source: string): string => ptDenoiseMarkerGlsl(source, PT_MARKER);

export const PT_COPY_FRAGMENT_GLSL = PT_COPY_FRAGMENT_GLSL_TEMPLATE(PT_MARKER);

/** The WebGL2 denoise fragment programs: Hush a-trous and the FFX / OIDN beauty fallback. */
export function pathTraceDenoiseGlsl(mode: ScenePathTraceDenoise, encodedGuide = false): string {
  // The guide holds (distance, normal): weigh the normals too, as the WebGPU kernel does, or the filter runs across
  // every edge between surfaces at a similar distance. An RGBA8 guide stores both encoded.
  if (mode === "hush") return DENOISE_MARKER_GLSL(HUSH_DENOISER_GLSL
    .replace("void main() {", `vec3 ptGuideNormal(vec2 uv) {
  vec3 n = texture(u_depthLinear, uv).yzw${encodedGuide ? " * 2.0 - 1.0" : ""};
  return normalize(n + vec3(1e-5));
}

void main() {
  vec3 centerN = ptGuideNormal(v_uv);`)
    .replace("float w = kSpatial * wL * wD;", "float w = kSpatial * wL * wD * pow(max(dot(centerN, ptGuideNormal(suv)), 0.0), 64.0);"));
  if (mode === "oidn") return DENOISE_MARKER_GLSL(`${DENOISER_STANDALONE_GLSL_PRELUDE}${OIDN_FALLBACK_BEAUTY_FRAGMENT_BODY_GLSL}`);
  return PT_COPY_FRAGMENT_GLSL;
}

/** Reinhard encode / decode wrapper of the trace program for devices without float colour targets. */
export function pathTraceEncodedTraceGlsl(): string {
  return PT_TRACE_FRAGMENT_GLSL
    .replace("uniform vec4 u_ptCounts;", "uniform vec4 u_ptCounts;\nvec4 ptEnc(vec4 c) { return vec4(c.rgb / (1.0 + c.rgb), c.a); }\nvec4 ptDec(vec4 c) { return vec4(c.rgb / max(1.0 - c.rgb, vec3(1e-3)), c.a); }")
    .replace("outColor = sampleColor;\n    outGuide = sampleGuide;", "outColor = ptEnc(sampleColor);\n    outGuide = vec4(sampleGuide.x / (1.0 + sampleGuide.x), sampleGuide.yzw * 0.5 + 0.5);")
    .replace("outColor = mix(texelFetch(u_ptPrevColor, pixel, 0), sampleColor, k);\n    outGuide = mix(texelFetch(u_ptPrevGuide, pixel, 0), sampleGuide, k);",
      "outColor = ptEnc(mix(ptDec(texelFetch(u_ptPrevColor, pixel, 0)), sampleColor, k));\n    vec4 pg = texelFetch(u_ptPrevGuide, pixel, 0);\n    vec4 prevGuide = vec4(pg.x / max(1.0 - pg.x, 1e-3), pg.yzw * 2.0 - 1.0);\n    vec4 g = mix(prevGuide, sampleGuide, k);\n    outGuide = vec4(g.x / (1.0 + g.x), g.yzw * 0.5 + 0.5);");
}

class WebGL2PathTraceBackend implements Backend {
  readonly kind = "webgl2" as const;
  readonly denoiser: string;
  private readonly floatTargets: boolean;
  private readonly tlas = new DataTexture("path-trace-tlas");
  private readonly instances = new DataTexture("path-trace-instances");
  private readonly blasNodes = new DataTexture("path-trace-blas-nodes");
  private readonly blasTris = new DataTexture("path-trace-blas-tris");
  private readonly blasAttrs = new DataTexture("path-trace-blas-attrs");
  private readonly materials = new DataTexture("path-trace-materials");
  private readonly lights = new DataTexture("path-trace-lights");
  private atlas: Texture | null = null;
  private atlasRevision = -1;
  private readonly dummy2d = new Texture({ width: 1, height: 1, format: "rgba8", colorSpace: "linear", data: new Uint8Array([0, 0, 0, 255]), generateMipmaps: false, label: "path-trace-dummy" });
  private readonly cube = dummyCube();
  private targets: [RenderTarget, RenderTarget] | null = null;
  private denoiseTargets: [RenderTarget, RenderTarget] | null = null;
  private targetKey = "";
  private current = 0;
  private readonly traceProgram: RenderShaderProgram;
  private readonly denoiseProgram: RenderShaderProgram;
  private readonly quad: VertexBuffer;

  constructor(private readonly device: RenderDevice, private readonly mode: ScenePathTraceDenoise, warn: (message: string) => void) {
    this.floatTargets = device.info?.capabilities?.includes("hdr-render-targets") ?? true;
    if (!this.floatTargets) warn("PATH_TRACE_FLOAT_TARGETS_UNAVAILABLE: this WebGL2 device cannot render to float targets; the running mean is kept Reinhard-encoded in RGBA8.");
    this.traceProgram = device.createShaderProgram({ label: "path-trace", marker: PT_MARKER, vertex: PT_FULLSCREEN_VERTEX_GLSL, fragment: this.floatTargets ? PT_TRACE_FRAGMENT_GLSL : pathTraceEncodedTraceGlsl() });
    this.denoiseProgram = device.createShaderProgram({ label: `path-trace-denoise-${mode}`, marker: PT_MARKER, vertex: PT_FULLSCREEN_VERTEX_GLSL, fragment: pathTraceDenoiseGlsl(mode, !this.floatTargets) });
    this.denoiser = mode === "hush" ? "hush-atrous-webgl2" : mode === "oidn" ? "ffx-oidn-bilateral-webgl2" : "none";
    this.quad = new VertexBuffer(VertexFormat.P3, 3);
    this.quad.setAttribute(0, "position", [-1, -1, 0]);
    this.quad.setAttribute(1, "position", [3, -1, 0]);
    this.quad.setAttribute(2, "position", [-1, 3, 0]);
  }

  private ensureTargets(width: number, height: number): void {
    const key = `${width}x${height}`;
    if (this.targets && this.targetKey === key) return;
    for (const t of [...(this.targets ?? []), ...(this.denoiseTargets ?? [])]) t.dispose();
    const accum = this.floatTargets ? "rgba32f" as const : "rgba8" as const;
    const out = this.floatTargets ? "rgba16f" as const : "rgba8" as const;
    const make = (label: string): RenderTarget => this.device.createRenderTarget({
      width, height, depth: false, label,
      colorAttachments: [{ format: accum }, { format: accum }, { format: out }]
    });
    this.targets = [make("path-trace-accum-a"), make("path-trace-accum-b")];
    const denoise = (label: string): RenderTarget => this.device.createRenderTarget({ width, height, depth: false, format: out, label });
    this.denoiseTargets = [denoise("path-trace-denoise-a"), denoise("path-trace-denoise-b")];
    this.targetKey = key;
    this.current = 0;
  }

  private draw(target: RenderTarget, shader: RenderShaderProgram, uniforms: Map<string, UniformValue>, width: number, height: number, label: string): void {
    const device = this.device;
    const previous = device.getRenderTarget?.() ?? null;
    device.beginFrame(width, height);
    try {
      device.setRenderTarget(target);
      device.draw({
        label,
        topology: "triangles",
        vertexBuffer: this.quad.upload(device),
        vertexFormat: this.quad.format,
        vertexCount: 3,
        shader,
        uniforms,
        renderState: { ...DEFAULT_RENDER_STATE, blend: false, depthTest: false, depthWrite: false, cullMode: "none" }
      });
    } finally {
      device.endFrame();
      device.setRenderTarget(previous);
    }
  }

  trace(scene: PathTraceSceneBuffers, u: TraceUniforms, accumulate: boolean): ScenePathTraceOutput {
    this.ensureTargets(u.width, u.height);
    const ranges = scene.refitRanges;
    const bind = (name: string, texture: Texture, sampler = NEAREST): [string, TextureBinding] => [name, new TextureBinding({ name, texture, sampler, required: true, ready: true })];
    const tlas = this.tlas.sync(scene.tlas, scene.revisions.instances);
    const instances = this.instances.sync(scene.instances, scene.revisions.instances);
    const nodes = this.blasNodes.sync(scene.blasNodes, scene.revisions.geometry, ranges.map((r) => r.nodes));
    const tris = this.blasTris.sync(scene.blasTris, scene.revisions.geometry, ranges.map((r) => r.tris));
    const attrs = this.blasAttrs.sync(scene.blasAttrs, scene.revisions.geometry, ranges.map((r) => r.tris));
    const materials = this.materials.sync(scene.materials, scene.revisions.materials);
    const lights = this.lights.sync(scene.lights, scene.revisions.lights);
    if (!this.atlas || this.atlasRevision !== scene.revisions.atlas) {
      this.atlas?.dispose();
      this.atlas = atlasTexture(scene);
      this.atlasRevision = scene.revisions.atlas;
    }
    const env = scene.environment;
    const read = this.targets![this.current]!;
    const write = this.targets![1 - this.current]!;
    const prev = read.colorTextures ?? [read.colorTexture];
    const vectors = sceneUniformVectors(scene);
    const uniforms = new Map<string, UniformValue>([
      bind("u_ptTlas", tlas), bind("u_ptInstances", instances), bind("u_ptBlasNodes", nodes), bind("u_ptBlasTris", tris),
      bind("u_ptBlasAttrs", attrs), bind("u_ptMaterials", materials), bind("u_ptLights", lights),
      bind("u_ptPrevColor", prev[0]!), bind("u_ptPrevGuide", prev[1]!), bind("u_ptPrevAlbedo", prev[2]!),
      bind("u_ptAtlas", this.atlas, LINEAR),
      ["u_ptEnvMap", env.mode === 1 && env.texture ? env.texture : new TextureBinding({ name: "u_ptEnvMap", texture: this.dummy2d, sampler: LINEAR, required: true, ready: true })],
      ["u_ptEnvCube", env.mode === 2 && env.texture ? env.texture : new TextureBinding({ name: "u_ptEnvCube", texture: this.cube, sampler: LINEAR, required: true, ready: true })],
      ["u_ptInvViewProj", u.camera.invViewProj],
      ["u_ptCamera", [...u.camera.camera]],
      ["u_ptRay", [...u.camera.ray]],
      ["u_ptFrame", [accumulate ? u.frameIndex : 0, u.settings.samplesPerFrame, u.settings.maxBounces, u.settings.russianRouletteBounce]],
      ["u_ptConfig", [u.width, u.height, u.settings.radianceClamp, scene.lightCount]],
      ["u_ptEnv", vectors.env!], ["u_ptAmbient", vectors.ambient!], ["u_ptHemiSky", vectors.hemiSky!], ["u_ptHemiGround", vectors.hemiGround!],
      ["u_ptHemiUp", vectors.hemiUp!], ["u_ptGradSky", vectors.gradSky!], ["u_ptGradHorizon", vectors.gradHorizon!], ["u_ptGradGround", vectors.gradGround!],
      ["u_ptCounts", [scene.instanceCount, u.seed, u.settings.sampler === "sobol" ? 1 : 0, 0]]
    ]);
    this.draw(write, this.traceProgram, uniforms, u.width, u.height, "path-trace");
    this.current = 1 - this.current;
    const accumTextures = write.colorTextures ?? [write.colorTexture];
    // Denoise into the 16-bit display target (alpha keeps coverage).
    const passes = this.mode === "none" ? [1] : [1, 2, 4];
    let input: Texture = accumTextures[0]!;
    let output: RenderTarget = this.denoiseTargets![0]!;
    passes.forEach((step, index) => {
      output = this.denoiseTargets![index % 2]!;
      const denoiseUniforms = new Map<string, UniformValue>([
        bind("u_color", input),
        ...(this.mode === "none" ? [] : [
          bind("u_depthLinear", accumTextures[1]!),
          ["u_texelSize", [1 / u.width, 1 / u.height]] as [string, UniformValue],
          ["u_time", 0] as [string, UniformValue]
        ]),
        ...(this.mode === "hush" ? [["u_hushParams", [step, 0.35, 0.08, 1.5]] as [string, UniformValue]] : []),
        ...(this.mode === "oidn"
          ? Object.entries(buildDenoiserUniforms({ oidnBeauty: true, shadows: false, reflections: false }, index, u.frameIndex, Math.max(1, (u.frameIndex + 1) * u.settings.samplesPerFrame))) as [string, UniformValue][]
          : [])
      ]);
      this.draw(output, this.denoiseProgram, denoiseUniforms, u.width, u.height, "path-trace-denoise");
      input = output.colorTexture;
    });
    return { color: output.colorTexture, coverage: output.colorTexture, encoded: !this.floatTargets };
  }

  dispose(): void {
    for (const t of [this.tlas, this.instances, this.blasNodes, this.blasTris, this.blasAttrs, this.materials, this.lights]) t.dispose();
    this.atlas?.dispose();
    this.dummy2d.dispose();
    this.cube.dispose();
    for (const t of [...(this.targets ?? []), ...(this.denoiseTargets ?? [])]) t.dispose();
    this.traceProgram.dispose?.();
    this.denoiseProgram.dispose?.();
    this.quad.dispose();
  }
}

/* -------------------------------------------------------------------------- */
/* WebGPU                                                                     */
/* -------------------------------------------------------------------------- */

class StorageBuffer {
  buffer: ComputeBuffer | null = null;
  private revision = -1;
  private capacity = 0;
  constructor(private readonly ctx: ComputeContext, private readonly label: string) {}

  sync(values: Float32Array, revision: number, ranges?: readonly (readonly [number, number])[]): ComputeBuffer {
    if (this.buffer && revision === this.revision) return this.buffer;
    const bytes = Math.max(16, values.byteLength);
    if (!this.buffer || bytes > this.capacity) {
      this.buffer?.dispose();
      this.capacity = Math.max(bytes, Math.ceil(this.capacity * 1.5 / 16) * 16);
      this.buffer = this.ctx.createBuffer({ size: this.capacity, usage: "storage", label: this.label });
      this.buffer.write(values);
    } else if (ranges && ranges.length > 0) {
      for (const [start, end] of ranges) this.buffer.write(values.subarray(start * 4, end * 4), start * 16);
    } else {
      this.buffer.write(values);
    }
    this.revision = revision;
    return this.buffer;
  }

  dispose(): void {
    this.buffer?.dispose();
    this.buffer = null;
  }
}

function storageTexture(width: number, height: number, label: string): Texture {
  return new Texture({ width, height, format: "rgba16f", colorSpace: "linear", usage: ["storage", "sampled", "copy-src", "copy-dst"], generateMipmaps: false, label });
}

class WebGPUPathTraceBackend implements Backend {
  readonly kind = "webgpu" as const;
  readonly denoiser: string;
  private readonly ctx: ComputeContext;
  private readonly tracePipelines = new Map<boolean, ComputePipeline>();
  private readonly denoisePipeline: ComputePipeline | null;
  private readonly useOidn: boolean;
  private readonly params: ComputeBuffer;
  private readonly denoiseParams: ComputeBuffer;
  private readonly weights: ComputeBuffer;
  private readonly tlas: StorageBuffer;
  private readonly instances: StorageBuffer;
  private readonly blasNodes: StorageBuffer;
  private readonly blasTris: StorageBuffer;
  private readonly blasAttrs: StorageBuffer;
  private readonly materials: StorageBuffer;
  private readonly lights: StorageBuffer;
  private accum: ComputeBuffer | null = null;
  private readonly linear: ComputeSampler;
  private atlas: Texture | null = null;
  private atlasRevision = -1;
  private readonly dummy2d: Texture;
  private readonly cube: Texture;
  private outputs: { color: Texture; albedo: Texture; normalDepth: Texture; depth: Texture; denoised: [Texture, Texture] } | null = null;
  private outputKey = "";
  private readonly float32Filterable: boolean;

  constructor(device: RenderDevice, private readonly mode: ScenePathTraceDenoise, warn: (message: string) => void) {
    const native = (device as unknown as { nativeGpuDevice?: { features?: { has(f: string): boolean } } }).nativeGpuDevice;
    if (!native) throw new Error("the WebGPU render device exposes no native GPUDevice");
    this.ctx = createComputeContext(native as never, device as never);
    this.float32Filterable = Boolean(native.features?.has("float32-filterable"));
    const f16 = Boolean(native.features?.has("shader-f16"));
    this.useOidn = mode === "oidn" && f16;
    if (mode === "oidn" && !f16) warn("PATH_TRACE_DENOISER_F16_UNAVAILABLE: this GPU lacks shader-f16, so the FFX / OIDN fp16 denoiser runs as the Hush a-trous compute denoiser.");
    this.denoiser = mode === "none" ? "none" : this.useOidn ? "ffx-oidn-fp16-webgpu" : "hush-atrous-webgpu";
    this.denoisePipeline = mode === "none" ? null : this.useOidn
      ? this.ctx.createPipeline({
          wgsl: OIDN_FP16_BEAUTY_COMPUTE_WGSL, entryPoint: "cs_oidn_fp16_beauty", workgroupSize: [8, 8, 1], label: "path-trace-oidn",
          bindings: [
            { binding: 0, type: "uniform" },
            { binding: 1, type: "sampled-texture", sampleType: "unfilterable-float" },
            { binding: 2, type: "sampled-texture", sampleType: "unfilterable-float" },
            { binding: 3, type: "sampled-texture", sampleType: "unfilterable-float" },
            { binding: 4, type: "sampled-texture", sampleType: "unfilterable-float" },
            { binding: 5, type: "read-only-storage" },
            { binding: 6, type: "storage-texture", format: "rgba16float", access: "write" }
          ]
        })
      : this.ctx.createPipeline({
          wgsl: HUSH_DENOISER_WGSL, entryPoint: "cs_main", workgroupSize: [8, 8, 1], label: "path-trace-hush",
          bindings: [
            { binding: 0, type: "uniform" },
            { binding: 1, type: "sampled-texture", sampleType: "unfilterable-float" },
            { binding: 2, type: "sampled-texture", sampleType: "unfilterable-float" },
            { binding: 3, type: "sampled-texture", sampleType: "unfilterable-float" },
            { binding: 4, type: "sampled-texture", sampleType: "unfilterable-float" },
            { binding: 5, type: "sampled-texture", sampleType: "unfilterable-float" },
            { binding: 6, type: "storage-texture", format: "rgba16float", access: "write" }
          ]
        });
    this.params = this.ctx.createBuffer({ size: 272, usage: "uniform", label: "path-trace-params" });
    this.denoiseParams = this.ctx.createBuffer({ size: 48, usage: "uniform", label: "path-trace-denoise-params" });
    // fp16 weight 1.0 (0x3c00) twice: the OIDN kernel's learned-tap weights default to identity.
    this.weights = this.ctx.createBuffer({ data: new Uint32Array([0x3c003c00]), usage: "storage", label: "path-trace-oidn-weights" });
    this.tlas = new StorageBuffer(this.ctx, "path-trace-tlas");
    this.instances = new StorageBuffer(this.ctx, "path-trace-instances");
    this.blasNodes = new StorageBuffer(this.ctx, "path-trace-blas-nodes");
    this.blasTris = new StorageBuffer(this.ctx, "path-trace-blas-tris");
    this.blasAttrs = new StorageBuffer(this.ctx, "path-trace-blas-attrs");
    this.materials = new StorageBuffer(this.ctx, "path-trace-materials");
    this.lights = new StorageBuffer(this.ctx, "path-trace-lights");
    this.linear = this.ctx.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" });
    this.dummy2d = new Texture({ width: 1, height: 1, format: "rgba8", colorSpace: "linear", data: new Uint8Array([0, 0, 0, 255]), generateMipmaps: false, label: "path-trace-dummy" });
    this.cube = dummyCube();
  }

  /** Async readback of a render buffer through a staging `mapAsync` copy. */
  readBuffer(buffer: RenderBuffer, byteLength: number): Promise<Uint8Array> {
    const borrowed = this.ctx.borrowRenderBuffer(buffer);
    return borrowed.read()
      .then((bytes) => new Uint8Array(bytes, 0, Math.min(byteLength, bytes.byteLength)))
      .finally(() => borrowed.dispose());
  }

  private tracePipeline(envFilterable: boolean): ComputePipeline {
    let pipeline = this.tracePipelines.get(envFilterable);
    if (!pipeline) {
      pipeline = this.ctx.createPipeline({
        wgsl: ptTraceComputeWgsl({ envFilterable }), entryPoint: "cs_trace", workgroupSize: [8, 8, 1], label: "path-trace",
        bindings: [
          { binding: 0, type: "uniform" },
          ...[1, 2, 3, 4, 5, 6].map((binding) => ({ binding, type: "read-only-storage" as const })),
          { binding: 7, type: "storage" },
          { binding: 8, type: "read-only-storage" },
          { binding: 9, type: "sampled-texture", viewDimension: "2d-array", sampleType: "float" },
          { binding: 10, type: "sampler", samplerType: "filtering" },
          { binding: 11, type: "sampled-texture", viewDimension: "2d", sampleType: envFilterable ? "float" : "unfilterable-float" },
          { binding: 12, type: "sampled-texture", viewDimension: "cube", sampleType: "float" },
          { binding: 13, type: "sampler", samplerType: "filtering" },
          ...[14, 15, 16, 17].map((binding) => ({ binding, type: "storage-texture" as const, format: "rgba16float", access: "write" as const }))
        ]
      });
      this.tracePipelines.set(envFilterable, pipeline);
    }
    return pipeline;
  }

  private ensureOutputs(width: number, height: number): void {
    const key = `${width}x${height}`;
    if (this.outputs && this.outputKey === key) return;
    if (this.outputs) for (const t of [this.outputs.color, this.outputs.albedo, this.outputs.normalDepth, this.outputs.depth, ...this.outputs.denoised]) t.dispose();
    this.outputs = {
      color: storageTexture(width, height, "path-trace-color"),
      albedo: storageTexture(width, height, "path-trace-albedo"),
      normalDepth: storageTexture(width, height, "path-trace-normal-depth"),
      depth: storageTexture(width, height, "path-trace-depth"),
      denoised: [storageTexture(width, height, "path-trace-denoised-a"), storageTexture(width, height, "path-trace-denoised-b")]
    };
    this.accum?.dispose();
    this.accum = this.ctx.createBuffer({ size: width * height * 48, usage: "storage", label: "path-trace-accum" });
    this.outputKey = key;
  }

  trace(scene: PathTraceSceneBuffers, u: TraceUniforms, accumulate: boolean): ScenePathTraceOutput {
    this.ensureOutputs(u.width, u.height);
    const out = this.outputs!;
    const ranges = scene.refitRanges;
    if (!this.atlas || this.atlasRevision !== scene.revisions.atlas) {
      this.atlas?.dispose();
      this.atlas = atlasTexture(scene);
      this.atlasRevision = scene.revisions.atlas;
    }
    const env = scene.environment;
    const envTexture = env.mode === 1 && env.texture?.texture ? env.texture.texture : this.dummy2d;
    const cubeTexture = env.mode === 2 && env.texture?.texture ? env.texture.texture : this.cube;
    const envFilterable = !((envTexture.format === "rgba32f" || envTexture.format === "r32f") && !this.float32Filterable);
    const vectors = sceneUniformVectors(scene);
    const params = new Float32Array(68);
    params.set(u.camera.invViewProj, 0);
    params.set(u.camera.camera, 16);
    params.set(u.camera.ray, 20);
    params.set([accumulate ? u.frameIndex : 0, u.settings.samplesPerFrame, u.settings.maxBounces, u.settings.russianRouletteBounce], 24);
    params.set([u.width, u.height, u.settings.radianceClamp, scene.lightCount], 28);
    const order = ["env", "ambient", "hemiSky", "hemiGround", "hemiUp", "gradSky", "gradHorizon", "gradGround"];
    order.forEach((name, i) => params.set(vectors[name]!, 32 + i * 4));
    params.set([scene.instanceCount, u.seed, u.settings.sampler === "sobol" ? 1 : 0, 0], 64);
    this.params.write(params);
    this.ctx.dispatch({
      pipeline: this.tracePipeline(envFilterable),
      items: [u.width, u.height],
      bindings: {
        0: this.params,
        1: this.tlas.sync(scene.tlas, scene.revisions.instances),
        2: this.instances.sync(scene.instances, scene.revisions.instances),
        3: this.blasNodes.sync(scene.blasNodes, scene.revisions.geometry, ranges.map((r) => r.nodes)),
        4: this.blasTris.sync(scene.blasTris, scene.revisions.geometry, ranges.map((r) => r.tris)),
        5: this.blasAttrs.sync(scene.blasAttrs, scene.revisions.geometry, ranges.map((r) => r.tris)),
        6: this.materials.sync(scene.materials, scene.revisions.materials),
        7: this.accum!,
        8: this.lights.sync(scene.lights, scene.revisions.lights),
        9: this.atlas,
        10: this.linear,
        11: envTexture,
        12: cubeTexture,
        13: this.linear,
        14: out.color,
        15: out.albedo,
        16: out.normalDepth,
        17: out.depth
      }
    });
    if (!this.denoisePipeline) return { color: out.color, coverage: out.color, encoded: false };
    if (this.useOidn) {
      // Three passes (steps 1, 2, 4), as the Hush filter below: one 5x5 pass cannot reach past the noise.
      let beauty = out.color, result = out.denoised[0];
      for (let index = 0; index < 3; index += 1) {
        result = out.denoised[index % 2]!;
        const dn = buildDenoiserUniforms({ oidnBeauty: true, shadows: false, reflections: false }, index, u.frameIndex, Math.max(1, (u.frameIndex + 1) * u.settings.samplesPerFrame));
        this.denoiseParams.write(new Float32Array([...dn.u_dnParams0!, ...dn.u_dnParams1!, ...dn.u_dnParams2!]));
        this.ctx.dispatch({
          pipeline: this.denoisePipeline, items: [u.width, u.height],
          bindings: { 0: this.denoiseParams, 1: beauty, 2: out.albedo, 3: out.normalDepth, 4: out.depth, 5: this.weights, 6: result }
        });
        beauty = result;
      }
      return { color: result, coverage: out.color, encoded: false };
    }
    // Hush: three a-trous passes (steps 1, 2, 4) with temporal blend 0 (the running mean is the history).
    let input = out.color;
    let target = out.denoised[0];
    [1, 2, 4].forEach((step, index) => {
      target = out.denoised[index % 2]!;
      this.denoiseParams.write(new Float32Array([u.width, u.height, step, 0, 0.35, 64, 0.08, 1.5, 0, 0, 0, 0]));
      this.ctx.dispatch({
        pipeline: this.denoisePipeline!, items: [u.width, u.height],
        bindings: { 0: this.denoiseParams, 1: input, 2: input, 3: out.normalDepth, 4: out.normalDepth, 5: out.depth, 6: target }
      });
      input = target;
    });
    return { color: target, coverage: out.color, encoded: false };
  }

  dispose(): void {
    for (const b of [this.tlas, this.instances, this.blasNodes, this.blasTris, this.blasAttrs, this.materials, this.lights]) b.dispose();
    this.accum?.dispose();
    this.params.dispose();
    this.denoiseParams.dispose();
    this.weights.dispose();
    this.atlas?.dispose();
    this.dummy2d.dispose();
    this.cube.dispose();
    if (this.outputs) for (const t of [this.outputs.color, this.outputs.albedo, this.outputs.normalDepth, this.outputs.depth, ...this.outputs.denoised]) t.dispose();
    this.ctx.dispose();
  }
}
