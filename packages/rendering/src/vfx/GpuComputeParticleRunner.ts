/**
 * `effects.gpuParticles` frame driver: runs a `GpuComputeParticleSystem` inside the renderer and hands the particle
 * pass one frame of instances per `prepare` (see `ParticleComputeSource`). Both GPU backends simulate every requested
 * slot and the draw reads the result straight from a GPU buffer (no readback):
 *
 * - WebGPU: the storage buffer lives on the GPU (uploaded once, then only the slots the CPU touches, e.g. `emitBurst`).
 *   One dispatch of `GPU_PARTICLES_SCENE_COMPUTE_WGSL` per frame writes the 16-float instance layout into a
 *   renderer-owned vertex buffer.
 * - WebGL2: transform feedback (`TransformFeedbackParticleSim`): two ping-pong record buffers, one
 *   `drawArrays(POINTS)` with RASTERIZER_DISCARD per frame running the GLSL twin of the WGSL kernel.
 *
 * Depth collision (`depthCollision`): the source reports `needsSceneDepth`, so the particle pass advances it in the
 * `after-opaque` phase, after this frame's opaque pass and `aura.scene.depth.copy`; the kernel then collides against
 * the depth of the frame the particles are drawn over (WebGPU binds the copy as `texture_depth_2d`, WebGL2 samples it
 * with `texelFetch` in the TF vertex shader). While the runner lives it also asks the renderer to keep a sampleable
 * forward depth texture (`retainParticleSceneDepthDemand`), so the copy exists on postprocess routes too. A frame that
 * publishes no depth copy (it renders into a target without a sampleable depth attachment, e.g. an explicit render
 * target without depth) gets the particle depth prepass instead (`ParticleDepthPrepass`: the frame's opaque items drawn
 * depth-only into an internal depth texture before the step), bound in the same slot. Only if that prepass fails at
 * run time (reported as `GPU_PARTICLES_DEPTH_PREPASS_FAILED` with the device error) does the step collide with the
 * `groundY` plane for that frame.
 *
 * The CPU mirror (`GpuComputeParticleSystem.step`, at most `cpuSlotCap` slots, ground plane) runs only on a device with
 * neither WebGPU compute nor WebGL2 transform feedback (or after a GPU failure), and reports it:
 * `GPU_PARTICLES_CPU_FALLBACK`, `GPU_PARTICLES_CPU_CAPPED`, `GPU_PARTICLES_COMPUTE_FAILED`,
 * `GPU_PARTICLES_TRANSFORM_FEEDBACK_FAILED`.
 */

import type { RenderBuffer, RenderDevice } from "../RenderDevice";
import type { FrameContributorContext } from "../contracts/frameGraph";
import type { ParticleComputeFrame, ParticleComputeSource } from "../contracts/particles";
import type { ComputeRenderOwner, ComputeGPUDeviceLike } from "../compute/types";
import { createComputeContext, type ComputeBuffer, type ComputeContext, type ComputePipeline } from "../compute/ComputeContext";
import { PARTICLE_INSTANCE_FLOATS } from "./ParticleInstanceLayout";
import { currentSceneDepthFor, type ParticleSceneDepthSnapshot } from "./ParticleBatchPass";
import { retainParticleSceneDepthDemand } from "./ParticleDepthDemand";
import { PARTICLE_DEPTH_PREPASS_FAILED_KEY } from "./ParticleDepthPrepass";
import { GPU_PARTICLES_TF_INSTANCE_OFFSET, GPU_PARTICLES_TF_RECORD_BYTES } from "./GpuParticleTransformFeedback.glsl";
import { TransformFeedbackParticleSim, supportsTransformFeedbackParticles, type TransformFeedbackParticleHost } from "./GpuParticleTransformFeedback";
import { webgl2DeviceHost } from "../webgl2/Counters";
import type { Texture } from "../Texture";
import { GPU_PARTICLE_STRIDE_FLOATS, type GpuComputeParticleSystem, type ParticleSurfaceOracle } from "./GpuComputeParticles";
import {
  GPU_PARTICLES_SCENE_COMPUTE_GROUND_WGSL,
  GPU_PARTICLES_SCENE_COMPUTE_WGSL,
  GPU_PARTICLES_SCENE_PARAM_FLOATS
} from "./GpuComputeParticleScene.wgsl";

export interface GpuComputeParticleRunnerOptions {
  /**
   * Most slots the CPU fallback simulates and draws (default 8192). Applies only to devices with neither WebGPU compute
   * nor WebGL2 transform feedback; both GPU paths always run every slot.
   */
  readonly cpuSlotCap?: number;
  /** Receives one-time degradation notes (code, message). */
  readonly onNote?: (code: string, message: string) => void;
}

export type GpuComputeParticleBackend = "webgpu-compute" | "webgl2-transform-feedback" | "cpu" | "none";

const DEFAULT_CPU_SLOT_CAP = 8192;
const FIRST_FRAME_DT = 1 / 60;

interface GpuState {
  readonly device: RenderDevice;
  readonly context: ComputeContext;
  readonly params: ComputeBuffer;
  readonly particles: ComputeBuffer;
  readonly instanceBuffer: RenderBuffer;
  readonly instances: ComputeBuffer;
  depthPipeline: ComputePipeline | null;
  groundPipeline: ComputePipeline | null;
}

/** Drives one `GpuComputeParticleSystem` for the particle pass (WebGPU compute, CPU mirror fallback). */
export class GpuComputeParticleRunner implements ParticleComputeSource {
  private readonly cpuSlotCap: number;
  private readonly onNote: ((code: string, message: string) => void) | undefined;
  private readonly noted = new Set<string>();
  private mode: GpuComputeParticleBackend = "none";
  private computeDisabled = false;
  private gpu: GpuState | null = null;
  private tf: { readonly device: RenderDevice; readonly sim: TransformFeedbackParticleSim } | null = null;
  private tfDisabled = false;
  private releaseDepthDemand: (() => void) | null = null;
  private cpuScratch: Float32Array | null = null;
  private lastTime: number | null = null;
  private lastFrameIndex = -1;
  private lastFrame: ParticleComputeFrame | null = null;
  private elapsed = 0;
  private gpuFrames = 0;
  private cpuAlive = 0;
  private readonly paramScratch = new Float32Array(GPU_PARTICLES_SCENE_PARAM_FLOATS);
  private disposed = false;

  constructor(readonly system: GpuComputeParticleSystem, options: GpuComputeParticleRunnerOptions = {}) {
    const cap = options.cpuSlotCap ?? DEFAULT_CPU_SLOT_CAP;
    this.cpuSlotCap = Number.isFinite(cap) && cap >= 1 ? Math.floor(cap) : DEFAULT_CPU_SLOT_CAP;
    this.onNote = options.onNote;
  }

  /** True when the system collides against the scene depth: the particle pass then advances it after the opaque pass. */
  get needsSceneDepth(): boolean {
    return this.system.config.depthCollisionEnabled;
  }

  /** Upper bound of instances a frame returns: every slot on WebGPU / WebGL2, `min(count, cpuSlotCap)` on the CPU path. */
  get capacity(): number {
    return this.mode === "cpu" ? Math.min(this.system.config.count, this.cpuSlotCap) : this.system.config.count;
  }

  /** Alive particles after the last frame (CPU path: exact; GPU paths: the slot count, an upper bound). */
  get liveCount(): number {
    if (this.mode === "webgpu-compute" || this.mode === "webgl2-transform-feedback") return this.system.config.count;
    return this.mode === "cpu" ? this.cpuAlive : 0;
  }

  /** Backend the last `prepare` used; `"none"` before the first frame and after `dispose()`. */
  get backend(): GpuComputeParticleBackend {
    return this.mode;
  }

  /**
   * Advance by the frame delta (`ctx.timeSeconds` difference clamped to [0, 0.1]; 1/60 s on the first frame) and
   * return this frame's instances. Repeated calls with the same `ctx.frameIndex` return the same frame.
   */
  prepare(ctx: FrameContributorContext, device: RenderDevice): ParticleComputeFrame | null {
    if (this.disposed) return null;
    if (ctx.frameIndex === this.lastFrameIndex && this.lastFrame) return this.lastFrame;
    const dt = this.lastTime === null ? FIRST_FRAME_DT : Math.min(0.1, Math.max(0, ctx.timeSeconds - this.lastTime));
    this.lastTime = ctx.timeSeconds;
    this.lastFrameIndex = ctx.frameIndex;
    let frame: ParticleComputeFrame | null = null;
    if (this.needsSceneDepth && !this.releaseDepthDemand) this.releaseDepthDemand = retainParticleSceneDepthDemand();
    if (!this.tfDisabled && device.kind === "webgl2") {
      try {
        frame = this.prepareTransformFeedback(ctx, device, dt);
      } catch (error) {
        this.tfDisabled = true;
        this.releaseTransformFeedback();
        this.note("GPU_PARTICLES_TRANSFORM_FEEDBACK_FAILED", `effects.gpuParticles: the WebGL2 transform-feedback simulation failed (${error instanceof Error ? error.message : String(error)}); continuing on the CPU simulation`);
      }
    }
    if (!frame && !this.computeDisabled && device.kind === "webgpu") {
      try {
        frame = this.prepareGpu(ctx, device, dt);
      } catch (error) {
        this.computeDisabled = true;
        this.releaseGpu();
        this.note("GPU_PARTICLES_COMPUTE_FAILED", `effects.gpuParticles: the WebGPU compute simulation failed (${error instanceof Error ? error.message : String(error)}); continuing on the CPU simulation`);
      }
    }
    if (!frame) frame = this.prepareCpu(device, dt);
    this.lastFrame = frame;
    return frame;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseGpu();
    this.releaseTransformFeedback();
    this.releaseDepthDemand?.();
    this.releaseDepthDemand = null;
    this.mode = "none";
    this.lastFrame = null;
  }

  /* ------------------------------ WebGPU ------------------------------ */

  private prepareGpu(ctx: FrameContributorContext, device: RenderDevice, dt: number): ParticleComputeFrame | null {
    const state = this.ensureGpu(device);
    if (!state) return null;
    const system = this.system;
    const dirty = system.dirtySlots();
    if (dirty) {
      const start = Math.max(0, dirty.start) * GPU_PARTICLE_STRIDE_FLOATS;
      const end = Math.min(system.config.count, dirty.end) * GPU_PARTICLE_STRIDE_FLOATS;
      if (end > start) state.particles.write(system.storageBuffer.subarray(start, end), start * 4);
      system.clearDirtySlots();
    }
    const depth = this.frameDepth(ctx);
    const useDepth = depth !== null && depth.texture !== null;
    this.elapsed += dt;
    this.gpuFrames += 1;
    state.params.write(this.packParams(dt, depth ?? cameraSnapshot(ctx), useDepth));
    let pipeline: ComputePipeline;
    if (useDepth) {
      pipeline = state.depthPipeline ??= state.context.createPipeline({
        label: "aura3d-gpu-particles-scene-depth",
        wgsl: GPU_PARTICLES_SCENE_COMPUTE_WGSL,
        entryPoint: "cs_main",
        workgroupSize: [64],
        bindings: [
          { binding: 0, type: "uniform" },
          { binding: 1, type: "storage" },
          { binding: 2, type: "storage" },
          { binding: 3, type: "sampled-texture", sampleType: "depth" }
        ]
      });
    } else {
      pipeline = state.groundPipeline ??= state.context.createPipeline({
        label: "aura3d-gpu-particles-scene-ground",
        wgsl: GPU_PARTICLES_SCENE_COMPUTE_GROUND_WGSL,
        entryPoint: "cs_main",
        workgroupSize: [64],
        bindings: [
          { binding: 0, type: "uniform" },
          { binding: 1, type: "storage" },
          { binding: 2, type: "storage" }
        ]
      });
    }
    state.context.dispatch({
      pipeline,
      items: [system.config.count],
      bindings: useDepth
        ? { 0: state.params, 1: state.particles, 2: state.instances, 3: depth!.texture }
        : { 0: state.params, 1: state.particles, 2: state.instances }
    });
    this.mode = "webgpu-compute";
    return { kind: "gpu", buffer: state.instanceBuffer, count: system.config.count };
  }

  /**
   * This frame's depth (the scene depth copy, else the particle depth prepass) + camera when the system collides
   * against depth (null otherwise). Notes a failed prepass, the one case that leaves the frame without depth.
   */
  private frameDepth(ctx: FrameContributorContext): ParticleSceneDepthSnapshot | null {
    if (!this.system.config.depthCollisionEnabled) return null;
    const depth = currentSceneDepthFor(ctx);
    const failure = ctx.blackboard.get(PARTICLE_DEPTH_PREPASS_FAILED_KEY);
    if (depth && !depth.texture && typeof failure === "string") {
      this.note("GPU_PARTICLES_DEPTH_PREPASS_FAILED", `effects.gpuParticles: the particle depth prepass failed (${failure}); the particles collide with the ground plane (y = ${this.system.config.groundY ?? 0}) this frame`);
    }
    return depth;
  }

  /* ------------------------------ WebGL2 transform feedback ------------------------------ */

  private prepareTransformFeedback(ctx: FrameContributorContext, device: RenderDevice, dt: number): ParticleComputeFrame | null {
    const sim = this.ensureTransformFeedback(device);
    if (!sim) return null;
    const system = this.system;
    const dirty = system.dirtySlots();
    if (dirty) {
      sim.uploadSlots(system.storageBuffer, dirty.start, dirty.end);
      system.clearDirtySlots();
    }
    const depth = this.frameDepth(ctx);
    const useDepth = depth !== null && depth.texture !== null;
    this.elapsed += dt;
    this.gpuFrames += 1;
    sim.step(this.packParams(dt, depth ?? cameraSnapshot(ctx), useDepth), useDepth ? depth!.texture as Texture : null);
    this.mode = "webgl2-transform-feedback";
    return { kind: "gpu", buffer: sim.output, count: sim.count, offset: GPU_PARTICLES_TF_INSTANCE_OFFSET, stride: GPU_PARTICLES_TF_RECORD_BYTES };
  }

  private ensureTransformFeedback(device: RenderDevice): TransformFeedbackParticleSim | null {
    if (this.tf && this.tf.device === device && !this.tf.sim.buffers.some((b) => b.disposed)) return this.tf.sim;
    this.releaseTransformFeedback();
    const host = webgl2TransformFeedbackHost(device);
    if (!host || !supportsTransformFeedbackParticles(host.gl)) {
      this.tfDisabled = true;
      this.note("GPU_PARTICLES_CPU_FALLBACK", "effects.gpuParticles: this WebGL2 context has no usable transform feedback; the particles run on the CPU simulation and collide with the ground plane only");
      return null;
    }
    const sim = new TransformFeedbackParticleSim(host, this.system.config.count, this.system.storageBuffer);
    this.system.clearDirtySlots();
    this.tf = { device, sim };
    return sim;
  }

  private releaseTransformFeedback(): void {
    const state = this.tf;
    this.tf = null;
    if (!state) return;
    try { state.sim.dispose(); } catch { /* the context may be lost */ }
  }

  private ensureGpu(device: RenderDevice): GpuState | null {
    if (this.gpu && this.gpu.device === device && !this.gpu.context.disposed && !this.gpu.instanceBuffer.disposed) return this.gpu;
    this.releaseGpu();
    let native: ComputeGPUDeviceLike | undefined;
    try {
      native = (device as unknown as { readonly nativeGpuDevice?: ComputeGPUDeviceLike }).nativeGpuDevice;
    } catch {
      native = undefined;
    }
    if (!native || typeof native.createComputePipeline !== "function") {
      this.note("GPU_PARTICLES_CPU_FALLBACK", "effects.gpuParticles: this WebGPU device exposes no compute pipelines; the particles run on the CPU simulation and collide with the ground plane only");
      this.computeDisabled = true;
      return null;
    }
    const context = createComputeContext(native, device as unknown as ComputeRenderOwner);
    const count = this.system.config.count;
    let instanceBuffer: RenderBuffer | null = null;
    try {
      const params = context.createBuffer({ usage: "uniform", size: GPU_PARTICLES_SCENE_PARAM_FLOATS * 4, label: "aura3d-gpu-particles-params" });
      const particles = context.createBuffer({ data: this.system.storageBuffer, label: "aura3d-gpu-particles-state" });
      this.system.clearDirtySlots();
      instanceBuffer = device.createBuffer("vertex", count * PARTICLE_INSTANCE_FLOATS * 4);
      const instances = context.borrowRenderBuffer(instanceBuffer);
      this.gpu = { device, context, params, particles, instanceBuffer, instances, depthPipeline: null, groundPipeline: null };
      return this.gpu;
    } catch (error) {
      instanceBuffer?.dispose();
      context.dispose();
      throw error;
    }
  }

  private releaseGpu(): void {
    const state = this.gpu;
    this.gpu = null;
    if (!state) return;
    try { state.context.dispose(); } catch { /* retirement is fenced by the render owner */ }
    try { state.instanceBuffer.dispose(); } catch { /* already retired with the device */ }
  }

  /** Pack `SceneParticleParams` (see GpuComputeParticleScene.wgsl.ts). */
  private packParams(dt: number, camera: CameraSnapshot, useDepth: boolean): Float32Array {
    const u = this.paramScratch;
    const c = this.system.config;
    u.fill(0);
    u.set([dt, this.elapsed, c.count, c.seed], 0);
    u.set([c.gravity[0], c.gravity[1], c.gravity[2], c.drag], 4);
    u.set([c.curlNoise, c.curlFrequency, c.bounce, c.friction], 8);
    u.set([c.depthCollisionEnabled ? 1 : 0, c.collisionThickness, c.groundY ?? 0, useDepth ? 1 : 0], 12);
    const o = this.system.origin;
    u.set([o[0], o[1], o[2], c.spread], 16);
    u.set([c.direction[0], c.direction[1], c.direction[2], c.speedRange[0]], 20);
    u.set([c.speedRange[1], c.lifetimeRange[0], c.lifetimeRange[1], c.sizeRange[0]], 24);
    u.set(c.colorStart, 28);
    u.set(c.colorEnd, 32);
    u.set([camera.cameraPosition[0], camera.cameraPosition[1], camera.cameraPosition[2], c.sizeRange[1]], 36);
    u.set([camera.cameraForward[0], camera.cameraForward[1], camera.cameraForward[2], c.looping ? 1 : 0], 40);
    u.set(camera.viewProjection.subarray(0, 16), 44);
    u.set(invert4(camera.viewProjection), 60);
    u.set(camera.linearize, 76);
    u.set([0, 0, this.gpuFrames, 0], 80);
    return u;
  }

  /* ------------------------------ CPU ------------------------------ */

  private prepareCpu(device: RenderDevice, dt: number): ParticleComputeFrame {
    const system = this.system;
    const cfg = system.config;
    if (this.mode !== "cpu") {
      this.mode = "cpu";
      if ((device.kind !== "webgpu" || !this.computeDisabled) && (device.kind !== "webgl2" || !this.tfDisabled)) {
        this.note("GPU_PARTICLES_CPU_FALLBACK", `effects.gpuParticles: the ${device.kind} backend has neither compute shaders nor transform feedback; the particles run on the CPU simulation and collide with the ground plane (y = ${cfg.groundY ?? 0}) instead of the scene depth buffer`);
      }
    }
    const slots = Math.min(cfg.count, this.cpuSlotCap);
    if (slots < cfg.count) this.note("GPU_PARTICLES_CPU_CAPPED", `effects.gpuParticles: the CPU simulation runs ${slots} of ${cfg.count} particles (cpuSlotCap)`);
    system.step(dt, cfg.depthCollisionEnabled ? groundOracle(cfg.groundY ?? 0) : undefined, slots);
    const scratch = this.cpuScratch && this.cpuScratch.length >= slots * PARTICLE_INSTANCE_FLOATS
      ? this.cpuScratch
      : (this.cpuScratch = new Float32Array(Math.max(1, slots) * PARTICLE_INSTANCE_FLOATS));
    const count = packParticleInstances(system.storageBuffer, slots, scratch);
    this.cpuAlive = count;
    return { kind: "cpu", data: scratch, count };
  }

  private note(code: string, message: string): void {
    if (this.noted.has(code)) return;
    this.noted.add(code);
    this.onNote?.(code, message);
  }
}

/**
 * Pack alive slots of a `GpuComputeParticleSystem` storage buffer into the 16-float §6.2.1 instance layout, exactly
 * as the scene compute kernel's `writeInstance` does (size doubled to a diameter). Returns the instance count.
 */
export function packParticleInstances(storage: Float32Array, slots: number, out: Float32Array): number {
  let n = 0;
  const max = Math.floor(out.length / PARTICLE_INSTANCE_FLOATS);
  for (let i = 0; i < slots && n < max; i++) {
    const o = i * GPU_PARTICLE_STRIDE_FLOATS;
    if (storage[o + 15]! < 0.5) continue;
    const d = n * PARTICLE_INSTANCE_FLOATS;
    out[d] = storage[o]!;
    out[d + 1] = storage[o + 1]!;
    out[d + 2] = storage[o + 2]!;
    out[d + 3] = storage[o + 12]! * 2;
    out[d + 4] = storage[o + 4]!;
    out[d + 5] = storage[o + 5]!;
    out[d + 6] = storage[o + 6]!;
    out[d + 7] = 0;
    out[d + 8] = storage[o + 8]!;
    out[d + 9] = storage[o + 9]!;
    out[d + 10] = storage[o + 10]!;
    out[d + 11] = storage[o + 11]!;
    out[d + 12] = storage[o + 13]!;
    out[d + 13] = 0;
    out[d + 14] = 1;
    out[d + 15] = 0;
    n += 1;
  }
  return n;
}

/** Ground-plane collision for the CPU path: a particle that crossed `y` downward this step bounces off it. */
function groundOracle(y: number): ParticleSurfaceOracle {
  return {
    kind: "surface-oracle",
    sampleCollision(px, py, pz, _prevX, prevY) {
      return py <= y && prevY >= y ? { surfacePoint: [px, y, pz], normal: [0, 1, 0] } : null;
    }
  };
}

type CameraSnapshot = Pick<ParticleSceneDepthSnapshot, "viewProjection" | "cameraPosition" | "cameraForward" | "linearize">;

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function cameraSnapshot(ctx: FrameContributorContext): CameraSnapshot {
  const camera = ctx.camera;
  if (!camera) return { viewProjection: IDENTITY, cameraPosition: [0, 0, 0], cameraForward: [0, 0, -1], linearize: [0.1, 1000, 0, 0] };
  const v = camera.viewMatrix;
  const fx = -(v[2] ?? 0), fy = -(v[6] ?? 0), fz = -(v[10] ?? 1);
  const fl = Math.hypot(fx, fy, fz) || 1;
  return {
    viewProjection: camera.viewProjectionMatrix,
    cameraPosition: camera.position,
    cameraForward: [fx / fl, fy / fl, fz / fl],
    linearize: [camera.near, camera.far, camera.projection === "orthographic" ? 1 : 0, 0]
  };
}

/** Column-major 4x4 inverse (identity when singular). */
function invert4(m: ArrayLike<number>): Float32Array {
  const a = Array.from({ length: 16 }, (_, i) => m[i] ?? 0);
  const inv = new Float32Array(16);
  inv[0] = a[5]! * a[10]! * a[15]! - a[5]! * a[11]! * a[14]! - a[9]! * a[6]! * a[15]! + a[9]! * a[7]! * a[14]! + a[13]! * a[6]! * a[11]! - a[13]! * a[7]! * a[10]!;
  inv[4] = -a[4]! * a[10]! * a[15]! + a[4]! * a[11]! * a[14]! + a[8]! * a[6]! * a[15]! - a[8]! * a[7]! * a[14]! - a[12]! * a[6]! * a[11]! + a[12]! * a[7]! * a[10]!;
  inv[8] = a[4]! * a[9]! * a[15]! - a[4]! * a[11]! * a[13]! - a[8]! * a[5]! * a[15]! + a[8]! * a[7]! * a[13]! + a[12]! * a[5]! * a[11]! - a[12]! * a[7]! * a[9]!;
  inv[12] = -a[4]! * a[9]! * a[14]! + a[4]! * a[10]! * a[13]! + a[8]! * a[5]! * a[14]! - a[8]! * a[6]! * a[13]! - a[12]! * a[5]! * a[10]! + a[12]! * a[6]! * a[9]!;
  inv[1] = -a[1]! * a[10]! * a[15]! + a[1]! * a[11]! * a[14]! + a[9]! * a[2]! * a[15]! - a[9]! * a[3]! * a[14]! - a[13]! * a[2]! * a[11]! + a[13]! * a[3]! * a[10]!;
  inv[5] = a[0]! * a[10]! * a[15]! - a[0]! * a[11]! * a[14]! - a[8]! * a[2]! * a[15]! + a[8]! * a[3]! * a[14]! + a[12]! * a[2]! * a[11]! - a[12]! * a[3]! * a[10]!;
  inv[9] = -a[0]! * a[9]! * a[15]! + a[0]! * a[11]! * a[13]! + a[8]! * a[1]! * a[15]! - a[8]! * a[3]! * a[13]! - a[12]! * a[1]! * a[11]! + a[12]! * a[3]! * a[9]!;
  inv[13] = a[0]! * a[9]! * a[14]! - a[0]! * a[10]! * a[13]! - a[8]! * a[1]! * a[14]! + a[8]! * a[2]! * a[13]! + a[12]! * a[1]! * a[10]! - a[12]! * a[2]! * a[9]!;
  inv[2] = a[1]! * a[6]! * a[15]! - a[1]! * a[7]! * a[14]! - a[5]! * a[2]! * a[15]! + a[5]! * a[3]! * a[14]! + a[13]! * a[2]! * a[7]! - a[13]! * a[3]! * a[6]!;
  inv[6] = -a[0]! * a[6]! * a[15]! + a[0]! * a[7]! * a[14]! + a[4]! * a[2]! * a[15]! - a[4]! * a[3]! * a[14]! - a[12]! * a[2]! * a[7]! + a[12]! * a[3]! * a[6]!;
  inv[10] = a[0]! * a[5]! * a[15]! - a[0]! * a[7]! * a[13]! - a[4]! * a[1]! * a[15]! + a[4]! * a[3]! * a[13]! + a[12]! * a[1]! * a[7]! - a[12]! * a[3]! * a[5]!;
  inv[14] = -a[0]! * a[5]! * a[14]! + a[0]! * a[6]! * a[13]! + a[4]! * a[1]! * a[14]! - a[4]! * a[2]! * a[13]! - a[12]! * a[1]! * a[6]! + a[12]! * a[2]! * a[5]!;
  inv[3] = -a[1]! * a[6]! * a[11]! + a[1]! * a[7]! * a[10]! + a[5]! * a[2]! * a[11]! - a[5]! * a[3]! * a[10]! - a[9]! * a[2]! * a[7]! + a[9]! * a[3]! * a[6]!;
  inv[7] = a[0]! * a[6]! * a[11]! - a[0]! * a[7]! * a[10]! - a[4]! * a[2]! * a[11]! + a[4]! * a[3]! * a[10]! + a[8]! * a[2]! * a[7]! - a[8]! * a[3]! * a[6]!;
  inv[11] = -a[0]! * a[5]! * a[11]! + a[0]! * a[7]! * a[9]! + a[4]! * a[1]! * a[11]! - a[4]! * a[3]! * a[9]! - a[8]! * a[1]! * a[7]! + a[8]! * a[3]! * a[5]!;
  inv[15] = a[0]! * a[5]! * a[10]! - a[0]! * a[6]! * a[9]! - a[4]! * a[1]! * a[10]! + a[4]! * a[2]! * a[9]! + a[8]! * a[1]! * a[6]! - a[8]! * a[2]! * a[5]!;
  const det = a[0]! * inv[0]! + a[1]! * inv[4]! + a[2]! * inv[8]! + a[3]! * inv[12]!;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-20) return new Float32Array(IDENTITY);
  for (let i = 0; i < 16; i++) inv[i] = inv[i]! / det;
  return inv;
}

/** The WebGL2 device seam the transform-feedback simulation uses (null for a device without a registered GL host). */
export function webgl2TransformFeedbackHost(device: RenderDevice): TransformFeedbackParticleHost | null {
  if (device.kind !== "webgl2") return null;
  const host = webgl2DeviceHost(device);
  if (!host) return null;
  return {
    gl: host.gl,
    createBuffer: (byteLength, data) => device.createBuffer("vertex", byteLength, data),
    updateBuffer: (buffer, byteOffset, data) => device.updateBuffer(buffer, byteOffset, data),
    nativeBuffer: (buffer) => host.drawBinder.requireBuffer(buffer).handle,
    nativeTexture: (texture) => host.textureRegistry.getTextureHandle(texture),
    invalidateState: () => host.stateCache.invalidate()
  };
}
