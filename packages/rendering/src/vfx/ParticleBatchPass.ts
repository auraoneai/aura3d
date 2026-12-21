// PRD-07 P1-T5/P1-T8/P1-T9 — C-20 ParticleRenderHook implementation and the
// transparent-queue draw path. One instanced draw per batch; non-additive
// batches sorted back-to-front; additive batches appended last.

import type { RenderBuffer, RenderDevice, RenderShaderProgram } from "../RenderDevice";
import { FRAME_RESOURCES, type FrameContributorContext, type TransparentQueueItem } from "../contracts/frameGraph";
import type { ParticleBatchDescriptor, ParticleBatchHandle, ParticleComputeFrame } from "../contracts/particles";
import { Sampler } from "../Sampler";
import type { Texture } from "../Texture";
import { runtimeQualityDeviceStateFor } from "../quality/RuntimeQualityGovernor";
import { TextureBinding } from "../TextureBinding";
import { glslOnlyVfxProgram } from "./webgpuGlslOnly";
import { PRD07_DEPTH_SAMPLER } from "./depthSampler";
import { PARTICLE_INSTANCE_BYTES, PARTICLE_INSTANCE_FLOATS, ParticleInstanceRing, createOwnedParticleQuad, particleInstanceAttributes } from "./ParticleInstanceLayout";
import { consumeBlendFallbackReport, resolveVfxBlend } from "./BlendFallback";
import { LowResAutoBudget, LowResParticleTarget } from "./LowResParticles";
import { ParticleSort } from "./ParticleSort";
import { resolveOutputColorSpace, resolveSceneDepth, sceneDepthCopyTexture } from "./SceneDepthAdapter";
import { PARTICLE_DEPTH_PREPASS_FAILED_KEY, PARTICLE_DEPTH_PREPASS_KEY, particleDepthPrepassFor, releaseParticleDepthPrepass } from "./ParticleDepthPrepass";
import {
  PARTICLE_SHADER_MARKER,
  particleFragmentSource,
  particleProgramKey,
  particleVertexSource,
  type ParticleProgramDefines
} from "./shaders/particle.glsl";
import { particlePortableBindings, particleWgsl } from "./shaders/particle.wgsl";
import { sceneDepthLinearizeUniform } from "../DepthConvention";

const MAX_PARTICLE_PROGRAMS = 12;

/** `effects.flipbook({ atlas })` per-frame rects packed into the 64-entry `u_frameRects` array (cached per list). */
const frameRectsCache = new WeakMap<readonly number[], Float32Array>();
function frameRectsUniform(desc: ParticleBatchDescriptor): Float32Array | null {
  const rects = desc.frameRects;
  if (!rects || rects.length < 4) return null;
  let packed = frameRectsCache.get(rects);
  if (!packed) {
    packed = new Float32Array(64 * 4);
    packed.set(rects.slice(0, 64 * 4));
    frameRectsCache.set(rects, packed);
  }
  return packed;
}
/** Largest on-screen particle diameter (share of the viewport height) for batches that do not set `maxScreen`: nothing grows into a screen-filling disc. */
export const DEFAULT_PARTICLE_MAX_SCREEN = 0.1;

export interface ParticlePassDiagnostics {
  drawCalls: number;
  instancesDrawn: number;
  compositeDrawCalls?: number;
  instanceUploadBytes?: number;
  readonly errors: { code: string; nodeId: string; message: string }[];
  /** P6-T4: half-res path state for this frame. */
  readonly lowRes?: { readonly active: boolean; readonly batches: number };
  /** C-28 device counters snapshot at report time (e.g. `readbacks` must stay 0). */
  readonly deviceCounters?: { readonly readbacks: number };
}

interface BatchState extends ParticleBatchHandle {
  desc: ParticleBatchDescriptor;
  ring: ParticleInstanceRing;
  uploaded: Float32Array;
  buffer: RenderBuffer | null;
  liveCount: number;
  sortDepth: number;
  changed: boolean;
  centre: [number, number, number];
  removed: boolean;
  /** `source: "compute"`: the frame its source prepared, keyed by the frame index it was prepared for. */
  computed: { readonly frameIndex: number; readonly frame: ParticleComputeFrame | null } | null;
  /** Byte offset / stride of the instance layout inside `buffer` (compute frames with an interleaved record). */
  instanceOffset: number;
  instanceStride: number;
}

/**
 * Scene depth and camera of one frame: the opaque depth copy (`aura.scene.depth.copy`), else the particle depth
 * prepass of the frame (`ParticleDepthPrepass`, drawn when the frame publishes no copy and a batch collides with depth;
 * null before either exists), its linearisation and the camera. `currentSceneDepthFor(ctx)` builds it for the frame
 * being rendered (what compute particle sources collide against); `lastSceneDepthFor(device)` returns the one the particle pass recorded in its
 * most recent transparent phase (diagnostics).
 */
export interface ParticleSceneDepthSnapshot {
  readonly frameIndex: number;
  readonly texture: Texture | null;
  readonly width: number;
  readonly height: number;
  /** `[near, far, orthographic, depthModeId]` exactly as `sceneDepthLinearizeUniform` packs it. */
  readonly linearize: readonly [number, number, number, number];
  /** Column-major view-projection of the frame that wrote the depth. */
  readonly viewProjection: Float32Array;
  readonly cameraPosition: readonly [number, number, number];
  /** Unit world-space camera forward (view -Z). */
  readonly cameraForward: readonly [number, number, number];
}

const lastSceneDepth = new WeakMap<RenderDevice, ParticleSceneDepthSnapshot>();

/**
 * This frame's scene depth + camera from a contributor context: the `aura.scene.depth.copy` snapshot the renderer
 * publishes after the opaque pass, else this frame's particle depth prepass target (`PARTICLE_DEPTH_PREPASS_KEY`;
 * texture null before either exists, e.g. in `collect`), the camera's view-projection, position and forward, and the
 * depth linearisation (the prepass uses the same camera and depth convention, so both read alike).
 */
export function currentSceneDepthFor(ctx: FrameContributorContext): ParticleSceneDepthSnapshot | null {
  const camera = ctx.camera;
  if (!camera?.viewMatrix || !camera.position) return null;
  const v = camera.viewMatrix;
  const fx = -(v[2] ?? 0), fy = -(v[6] ?? 0), fz = -(v[10] ?? 1);
  const fl = Math.hypot(fx, fy, fz) || 1;
  const texture = sceneDepthCopyTexture(ctx.blackboard.get(FRAME_RESOURCES.sceneDepthCopy))
    ?? sceneDepthCopyTexture(ctx.blackboard.get(PARTICLE_DEPTH_PREPASS_KEY));
  return {
    frameIndex: ctx.frameIndex,
    texture,
    width: texture?.width ?? ctx.width,
    height: texture?.height ?? ctx.height,
    linearize: sceneDepthLinearizeUniform(ctx.sceneDepth.linearize),
    viewProjection: new Float32Array(camera.viewProjectionMatrix),
    cameraPosition: [camera.position[0], camera.position[1], camera.position[2]],
    cameraForward: [fx / fl, fy / fl, fz / fl]
  };
}

/** The scene depth + camera the particle pass recorded on `device` in its most recent transparent phase, if any. */
export function lastSceneDepthFor(device: RenderDevice): ParticleSceneDepthSnapshot | null {
  const snapshot = lastSceneDepth.get(device);
  if (!snapshot) return null;
  return snapshot.texture && snapshot.texture.disposed ? { ...snapshot, texture: null } : snapshot;
}

let nearestAtlasSampler: Sampler | null = null;

export class ParticleBatchPass {
  private readonly batches = new Map<string, BatchState>();
  private readonly programs = new Map<string, RenderShaderProgram>();
  private quad: ReturnType<typeof createOwnedParticleQuad> | null = null;
  private readonly sorter = new ParticleSort();
  private programLimitWarned = false;
  private uploadBytes = 0;
  private frameDiagnostics: ParticlePassDiagnostics = { drawCalls: 0, instancesDrawn: 0, errors: [] };
  private frameDepth: ReturnType<typeof resolveSceneDepth> | null = null;
  private frameOutputColorSpace: "linear" | "srgb" = "srgb";
  private honoursBlendMode: boolean | null = null;
  // P6-T4 half-res particle path: off by default; auto via noteGpuMs budget.
  private lowResManual: boolean | null = null;
  private lowResAuto = false;
  private readonly lowResBudget = new LowResAutoBudget();
  private lowRes: LowResParticleTarget | null = null;
  private lowResUnsupportedWarned = false;

  constructor(private readonly device: RenderDevice) {}

  /* ---------------- P6-T4 half-res path ---------------- */

  /** Force the half-res path on/off; `null` restores budget auto-control. */
  setLowResEnabled(on: boolean | null): void {
    this.lowResManual = on;
  }

  /** Measured particle-GPU-ms sample; auto-enables above the tier budget. */
  noteGpuMs(particleGpuMs: number, budgetMs: number): void {
    this.lowResAuto = this.lowResBudget.note(particleGpuMs, budgetMs, this.lowResAuto);
  }

  private get supportsAdaptiveComposite(): boolean {
    return this.device.kind === "webgl2" || (this.device.kind === "webgpu" && typeof this.device.createShaderProgram === "function");
  }

  private get lowResRequested(): boolean {
    return this.lowResManual ?? (this.lowResAuto || (this.supportsAdaptiveComposite && runtimeQualityDeviceStateFor(this.device)?.halfResParticles === true));
  }

  get lowResActive(): boolean {
    return this.lowResRequested && typeof this.device.getRenderTarget === "function";
  }

  /* ---------------- C-20 ParticleRenderHook ---------------- */

  upsertBatch(desc: ParticleBatchDescriptor): ParticleBatchHandle {
    let batch = this.batches.get(desc.key);
    if (!batch) {
      batch = {
        key: desc.key,
        desc,
        ring: new ParticleInstanceRing(this.device),
        uploaded: new Float32Array(0),
        buffer: null,
        liveCount: 0,
        sortDepth: 0,
        changed: true,
        centre: [0, 0, 0],
        removed: false,
        computed: null,
        instanceOffset: 0,
        instanceStride: PARTICLE_INSTANCE_BYTES
      };
      this.batches.set(desc.key, batch);
    } else {
      batch.desc = desc;
    }
    return batch;
  }

  writeInstances(h: ParticleBatchHandle, data: Float32Array, liveCount: number): void {
    const batch = this.batches.get(h.key);
    if (!batch || batch !== h || batch.removed) return;
    const live = Number.isFinite(liveCount) ? Math.min(Math.floor(liveCount), Math.floor(data.length / PARTICLE_INSTANCE_FLOATS)) : 0;
    if (live <= 0) {
      batch.liveCount = 0;
      batch.buffer = null;
      return;
    }
    // The emitter reuses scratch storage. Compare the live prefix with a
    // private copy before rotating the GPU ring, including after a zero-dt
    // replay. A mutable input reference cannot prove that the pose is still.
    const size = live * PARTICLE_INSTANCE_FLOATS;
    if (batch.buffer && !batch.buffer.disposed && batch.liveCount === live) {
      let i = 0;
      while (i < size && Object.is(batch.uploaded[i], data[i])) i++;
      if (i === size) return;
    }
    batch.buffer = batch.ring.write(data, live);
    if (batch.uploaded.length < size) batch.uploaded = new Float32Array(batch.ring.particleCapacity * PARTICLE_INSTANCE_FLOATS);
    batch.uploaded.set(data.length === size ? data : data.subarray(0, size));
    this.uploadBytes += live * PARTICLE_INSTANCE_BYTES;
    batch.liveCount = live;
    batch.changed = true;
    // Track centre from the first particle (positions are world-space already).
    if (data.length >= 3) batch.centre = [data[0], data[1], data[2]];
  }

  removeBatch(h: ParticleBatchHandle): void {
    const batch = this.batches.get(h.key);
    if (!batch || batch !== h) return;
    batch.buffer = null;
    batch.uploaded = new Float32Array(0);
    batch.ring.dispose();
    batch.removed = true;
    batch.liveCount = 0;
    this.batches.delete(h.key);
    if (this.batches.size === 0) this.releaseGeometry();
  }

  private releaseGeometry(): void {
    this.quad?.dispose();
    this.quad = null;
    this.lowRes?.dispose();
    this.lowRes = null;
  }

  /**
   * Advance compute-sourced batches (`source: "compute"` with `compute`) once for this frame. `"no-depth"` runs in
   * `collect`, before any render pass opens; `"depth"` (sources with `needsSceneDepth`) runs in the `after-opaque`
   * pass `prd07.particles.compute`, after this frame's opaque depth copy exists and before the transparent draws.
   * `"all"` advances both. A batch not prepared here is prepared lazily when it draws. A depth-colliding batch on a
   * frame without `aura.scene.depth.copy` (a target without sampleable depth) first gets this frame's opaque depth from
   * the particle depth prepass (`ParticleDepthPrepass`), so it never collides against anything but the scene.
   */
  collectCompute(ctx: FrameContributorContext, which: "all" | "depth" | "no-depth" = "all"): void {
    for (const batch of this.batches.values()) {
      if (batch.removed || !isComputeBatch(batch)) continue;
      const depth = batch.desc.compute!.needsSceneDepth === true;
      if (which === "all" || (which === "depth") === depth) this.computeFrame(batch, ctx);
    }
  }

  /** True when a live compute batch collides against the scene depth (it then runs in `after-opaque`). */
  hasDepthComputeBatches(): boolean {
    for (const batch of this.batches.values()) {
      if (!batch.removed && isComputeBatch(batch) && batch.desc.compute!.needsSceneDepth === true) return true;
    }
    return false;
  }

  /** Release the particle depth prepass target when no depth-colliding batch is left (zero cost otherwise). */
  releaseDepthPrepassIfIdle(): void {
    if (!this.hasDepthComputeBatches()) releaseParticleDepthPrepass(this.device);
  }

  /** This frame's depth for a depth-colliding batch: the scene depth copy, else the particle depth prepass. */
  private ensureFrameDepth(ctx: FrameContributorContext): void {
    // Only the GPU simulations sample depth; the CPU simulation collides with groundY.
    if (this.device.kind !== "webgpu" && this.device.kind !== "webgl2") return;
    if (!ctx.camera || sceneDepthCopyTexture(ctx.blackboard.get(FRAME_RESOURCES.sceneDepthCopy))) return;
    if (ctx.blackboard.has(PARTICLE_DEPTH_PREPASS_KEY) || ctx.blackboard.has(PARTICLE_DEPTH_PREPASS_FAILED_KEY)) return;
    try {
      particleDepthPrepassFor(this.device).build(ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.blackboard.set(PARTICLE_DEPTH_PREPASS_FAILED_KEY, message);
      this.note("GPU_PARTICLES_DEPTH_PREPASS_FAILED", null, `particle depth prepass failed: ${message}`);
    }
  }

  private computeFrame(batch: BatchState, ctx: FrameContributorContext): ParticleComputeFrame | null {
    if (batch.computed && batch.computed.frameIndex === ctx.frameIndex) return batch.computed.frame;
    if (batch.desc.compute!.needsSceneDepth === true) this.ensureFrameDepth(ctx);
    let frame: ParticleComputeFrame | null = null;
    try {
      frame = batch.desc.compute!.prepare(ctx, this.device);
    } catch (error) {
      this.note("PARTICLE_COMPUTE_FAILED", null, `batch "${batch.key}" compute source failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    batch.computed = { frameIndex: ctx.frameIndex, frame };
    batch.instanceOffset = frame && frame.kind === "gpu" ? frame.offset ?? 0 : 0;
    batch.instanceStride = frame && frame.kind === "gpu" ? frame.stride ?? PARTICLE_INSTANCE_BYTES : PARTICLE_INSTANCE_BYTES;
    if (frame && frame.kind === "cpu") {
      const live = Math.min(frame.count, Math.floor(frame.data.length / PARTICLE_INSTANCE_FLOATS));
      if (live > 0) {
        batch.buffer = batch.ring.write(frame.data, live);
        this.uploadBytes += live * PARTICLE_INSTANCE_BYTES;
        batch.centre = [frame.data[0]!, frame.data[1]!, frame.data[2]!];
      } else batch.buffer = null;
      batch.liveCount = Math.max(0, live);
    } else if (frame && frame.kind === "gpu") {
      batch.buffer = frame.buffer.disposed ? null : frame.buffer;
      batch.liveCount = batch.buffer ? Math.max(0, Math.floor(frame.count)) : 0;
    } else {
      batch.buffer = null;
      batch.liveCount = 0;
    }
    return frame;
  }

  /* ---------------- transparent-phase draw ---------------- */

  private depthComputeFrame = -1;

  /**
   * The renderer scheduled an `after-opaque` pass that advances the depth-colliding compute batches of `frameIndex`
   * after the opaque depth copy exists; `transparentItems` then leaves them to it.
   */
  markDepthComputeScheduled(frameIndex: number): void {
    this.depthComputeFrame = frameIndex;
  }

  transparentItems(ctx: FrameContributorContext): TransparentQueueItem[] {
    this.frameDiagnostics = { drawCalls: 0, instancesDrawn: 0, errors: [], compositeDrawCalls: 0, instanceUploadBytes: this.uploadBytes };
    this.uploadBytes = 0;
    this.frameDepth = resolveSceneDepth(ctx);
    this.frameOutputColorSpace = resolveOutputColorSpace(ctx);
    if (ctx.camera?.viewMatrix && ctx.camera.position && ctx.device) recordSceneDepth(ctx, this.frameDepth);
    // Depth-colliding compute batches run in the after-opaque pass prd07.particles.compute. A route that takes no
    // after-opaque contributor pass (direct transmission) advances them here, before any draw of the frame executes,
    // against the particle depth prepass drawn on demand (computeFrame).
    if (this.depthComputeFrame !== ctx.frameIndex) this.collectCompute(ctx, "depth");
    if (this.frameDepth.pendingNote === "SOFT_DEPTH_PENDING") this.note("SOFT_DEPTH_PENDING", null, "scene depth is the C-01 stub; soft particles are off");
    else if (this.frameDepth.pendingNote === "SOFT_DEPTH_INVALID_SOURCE") this.note("SOFT_DEPTH_INVALID_SOURCE", null, "aura.scene.depth.copy has no sampleable depth texture; soft particles are off");

    const live: BatchState[] = [];
    for (const batch of this.batches.values()) {
      if (batch.removed) continue;
      if (!isComputeBatch(batch) && (batch.liveCount === 0 || batch.buffer === null)) continue;
      const res = resolveVfxBlend(batch.desc.blend, this.deviceHonoursBlendMode());
      if (res.degraded) {
        const id = consumeBlendFallbackReport(batch.key, res.degraded);
        if (id) this.note(res.degraded, null, `batch "${batch.key}" blend "${String(batch.desc.blend)}" emulated under the C-04 stub`);
      }
      if (res.skipped) continue;
      live.push(batch);
    }
    if (live.length === 0) {
      this.releaseGeometry();
      return [];
    }

    // View depth from the camera basis; additive batches draw last.
    const basis = cameraBasis(ctx);
    const additive: BatchState[] = [];
    const rest: BatchState[] = [];
    for (const b of live) {
      b.sortDepth = viewDepth(b.centre, basis);
      (b.desc.blend === "additive" ? additive : rest).push(b);
    }
    const order = this.sorter.sort(rest, basis);
    const items: TransparentQueueItem[] = [];

    // P6-T4: eligible batches divert into the half-res target when active.
    const costs = runtimeQualityDeviceStateFor(this.device)?.eligibleCosts;
    if (costs && this.supportsAdaptiveComposite && this.lowResManual === null && !this.lowResAuto && typeof this.device.getRenderTarget === "function"
        && (rest.some(canDivertSmoke) || (rest.length === 0 && additive.some(batch => batch.desc.lowRes)))) {
      costs.particleResolution = true;
    }
    const divert = this.lowResEligible();
    const lowResBatches: BatchState[] = [];
    for (const i of order) {
      const batch = rest[i];
      if (divert && canDivertSmoke(batch)) {
        lowResBatches.push(batch);
      } else {
        items.push(this.queueItem(batch, ctx));
      }
    }
    // Sparks can share the target only if all smoke is resolved in it.
    // Otherwise the transparent merger could sort sparks ahead of smoke.
    const shared = divert && items.length === 0;
    if (shared) for (const batch of additive) if (batch.desc.lowRes) lowResBatches.push(batch);
    if (lowResBatches.length > 0) {
      const target = this.lowRes ??= new LowResParticleTarget(this.device);
      let ready = false;
      items.unshift({
        sortDepth: Number.POSITIVE_INFINITY,
        draw: () => {
          ready = false;
          if (target !== this.lowRes || !lowResBatches.some(b => b.liveCount > 0)) return;
          const previous = this.device.getRenderTarget?.() ?? null;
          const offscreen = target.acquire(ctx.width, ctx.height);
          try {
            this.device.setRenderTarget(offscreen);
            this.device.clear([0, 0, 0, 0]);
            const before = this.frameDiagnostics.drawCalls;
            for (const batch of lowResBatches) this.drawBatch(batch, ctx, offscreen);
            ready = this.frameDiagnostics.drawCalls > before;
          } finally {
            this.device.setRenderTarget(previous);
          }
        }
      });
      this.frameDiagnostics = { ...this.frameDiagnostics, lowRes: { active: true, batches: lowResBatches.length } };
      items.push({
        sortDepth: lowResBatches[0].sortDepth,
        draw: () => {
          if (!ready || target !== this.lowRes) return;
          target.composite(this.frameDepth);
          this.frameDiagnostics.drawCalls++;
          this.frameDiagnostics.compositeDrawCalls = 1;
        }
      });
    } else if (this.lowRes) {
      this.lowRes.dispose();
      this.lowRes = null;
    }
    for (const batch of additive) {
      if (!shared || !batch.desc.lowRes) items.push(this.queueItem(batch, ctx));
    }
    return items;
  }

  /** Half-res path engages only when the pass is enabled AND the device can
   *  report the bound target (needed to restore after the divert). */
  private lowResEligible(): boolean {
    if (!this.lowResRequested) return false;
    if (typeof this.device.getRenderTarget !== "function") {
      if (!this.lowResUnsupportedWarned) {
        this.lowResUnsupportedWarned = true;
        this.note("LOWRES_UNSUPPORTED", null, "half-res particles need device.getRenderTarget(); staying at full res");
      }
      return false;
    }
    return true;
  }

  private queueItem(batch: BatchState, ctx: FrameContributorContext): TransparentQueueItem {
    return {
      sortDepth: batch.desc.blend === "additive" ? Number.NEGATIVE_INFINITY : batch.sortDepth,
      draw: () => this.drawBatch(batch, ctx)
    };
  }

  private drawBatch(batch: BatchState, ctx: FrameContributorContext, offscreen?: { width: number; height: number }): void {
    if (isComputeBatch(batch)) this.computeFrame(batch, ctx);
    if (!batch.buffer || batch.liveCount === 0) return;
    const res = resolveVfxBlend(batch.desc.blend, this.deviceHonoursBlendMode());
    const quad = this.quad ??= createOwnedParticleQuad();
    const vertexBuffer = quad.vertexBuffer.upload(this.device);
    const indexBuffer = quad.indexBuffer?.upload(this.device);
    const camera = ctx.camera;
    const depth = this.frameDepth;
    const softParticles = depth?.available === true && (batch.desc.softDepth || !!offscreen) && depth.source.texture !== null;
    const defines: ParticleProgramDefines = {
      stretch: batch.desc.stretch,
      frameBlend: batch.desc.frameBlend,
      softParticles,
      blendAdditive: batch.desc.blend === "additive" && !res.additiveFallback,
      blendAdditiveFallback: res.additiveFallback,
      unpremultiplyOutput: res.unpremultiplyOutput,
      proceduralSoftDot: batch.desc.atlas.width <= 1,
      fogAnalytic: false,
      straightAlpha: batch.desc.atlasStraightAlpha === true,
      ...(frameRectsUniform(batch.desc) ? { frameRects: true } : {})
    };
    // WebGPU uses the WGSL twin (shaders/particle.wgsl.ts); a device that still reports WGSL_PROGRAM_MISSING skips with one warning.
    if (this.wgslUnavailable) return;
    const shader = glslOnlyVfxProgram(this.device, "VFX_PARTICLES_WGSL_MISSING", "particle batches", () => this.program(defines));
    if (!shader) {
      this.wgslUnavailable = true;
      this.note("VFX_PARTICLES_WGSL_MISSING", null, "particle batches have no WGSL program; they are skipped on WebGPU");
      return;
    }
    const uniforms = new Map<string, import("../RenderDevice").UniformValue>([
      ["u_view", camera?.viewMatrix ?? IDENTITY],
      ["u_viewProjection", camera?.viewProjectionMatrix ?? IDENTITY],
      ["u_atlasRect", batch.desc.atlasRect ? [...batch.desc.atlasRect] : [0, 0, 1, 1]],
      ["u_grid", batch.desc.atlasGrid ? [batch.desc.atlasGrid[0], batch.desc.atlasGrid[1]] : [1, 1]],
      ["u_atlas", batch.desc.atlasFilter === "nearest"
        ? new TextureBinding({ name: "u_atlas", texture: batch.desc.atlas, sampler: nearestAtlasSampler ??= new Sampler({ minFilter: "nearest", magFilter: "nearest" }) })
        : new TextureBinding({ name: "u_atlas", texture: batch.desc.atlas })],
      ["u_nearFade", batch.desc.nearFade ?? 0.5],
      ["u_maxScreen", batch.desc.maxScreen ?? DEFAULT_PARTICLE_MAX_SCREEN],
      ["u_cameraNear", camera?.near ?? 0.1],
      ["u_softDistance", batch.desc.softDepth ? batch.desc.softDistance ?? 1 : 0],
      ["u_outputColorSpace", this.frameOutputColorSpace === "srgb" ? 1 : 0],
      ["u_fogColor", [0, 0, 0]],
      ["u_fogDensity", 0]
    ]);
    const rects = frameRectsUniform(batch.desc);
    if (rects) uniforms.set("u_frameRects", rects);
    if (softParticles && depth) {
      const raster = offscreen ?? ctx;
      const texture = depth.source.texture!;
      uniforms.set("u_depthPixelScale", [texture.width / (raster.width || texture.width), texture.height / (raster.height || texture.height)]);
      uniforms.set("u_sceneDepth", new TextureBinding({ name: "u_sceneDepth", texture, sampler: PRD07_DEPTH_SAMPLER }));
      uniforms.set("u_depthLinearize", sceneDepthLinearizeUniform(depth.source.linearize));
    }
    this.device.draw({
      label: `prd07.particles.${batch.key}`,
      topology: "triangles",
      vertexBuffer,
      vertexFormat: quad.vertexBuffer.format,
      vertexCount: 4,
      indexBuffer: indexBuffer ?? undefined,
      indexType: indexBuffer ? quad.indexBuffer?.type : undefined,
      indexCount: indexBuffer ? 6 : undefined,
      instanceCount: batch.liveCount,
      instanceAttributes: particleInstanceAttributes(batch.buffer, batch.instanceOffset, batch.instanceStride),
      shader,
      uniforms,
      renderState: res.renderState
    });
    this.frameDiagnostics.drawCalls += 1;
    this.frameDiagnostics.instancesDrawn += batch.liveCount;
  }

  /** Set once a WebGPU device has rejected the GLSL-only particle program (see drawBatch). */
  private wgslUnavailable = false;

  private program(defines: ParticleProgramDefines): RenderShaderProgram {
    const key = particleProgramKey(defines);
    let shader = this.programs.get(key);
    if (!shader) {
      if (this.programs.size >= MAX_PARTICLE_PROGRAMS && !this.programLimitWarned) {
        this.programLimitWarned = true;
        this.note("VFX_PROGRAM_LIMIT", null, `particle program cache exceeds ${MAX_PARTICLE_PROGRAMS} define combinations`);
      }
      shader = this.device.createShaderProgram({
        label: key,
        vertex: particleVertexSource(defines),
        fragment: particleFragmentSource(defines),
        marker: PARTICLE_SHADER_MARKER,
        ...(this.device.kind === "webgpu" ? { webgpu: particleWgsl(defines), portableBindings: particlePortableBindings(defines) } : {})
      });
      this.programs.set(key, shader);
    }
    return shader;
  }

  private deviceHonoursBlendMode(): boolean {
    if (this.honoursBlendMode === null) {
      // C-04 is still a stub on every shipping backend: `blendMode` is ignored
      // and `blend: true` lowers to alpha-over. "native-render-pipeline" is the
      // probe for a backend where named blends are real — extend it when C-04
      // lands an explicit capability. Until then the §6.2.7 fallback table
      // applies everywhere (honest degradation, reported once per key).
      // WebGL2: C-04 landed — MultiDraw resolves `blendMode` (named + custom
      // factors), so the alpha-over emulation (×1.6 "additive", saturating to
      // the sprite colour) no longer applies there.
      this.honoursBlendMode = this.device.kind === "webgl2" || this.device.info.capabilities?.includes("native-render-pipeline") === true;
    }
    return this.honoursBlendMode;
  }

  private note(code: string, nodeId: string | null, message: string): void {
    this.frameDiagnostics.errors.push({ code, nodeId: nodeId ?? "", message });
  }

  get diagnostics(): ParticlePassDiagnostics {
    const counters = this.device.counters?.();
    return counters === undefined
      ? this.frameDiagnostics
      : { ...this.frameDiagnostics, deviceCounters: { readbacks: counters.readbacks } };
  }

  get batchCount(): number {
    return this.batches.size;
  }

  dispose(): void {
    for (const batch of this.batches.values()) {
      batch.removed = true;
      batch.liveCount = 0;
      batch.buffer = null;
      batch.uploaded = new Float32Array(0);
      batch.ring.dispose();
    }
    this.batches.clear();
    for (const program of this.programs.values()) program.dispose?.();
    this.programs.clear();
    this.releaseGeometry();
    this.uploadBytes = 0;
  }
}

function isComputeBatch(batch: BatchState): boolean {
  return batch.desc.source === "compute" && batch.desc.compute !== undefined;
}

function recordSceneDepth(ctx: FrameContributorContext, depth: ReturnType<typeof resolveSceneDepth>): void {
  const camera = ctx.camera!;
  const v = camera.viewMatrix;
  const fx = -(v[2] ?? 0), fy = -(v[6] ?? 0), fz = -(v[10] ?? 1);
  const fl = Math.hypot(fx, fy, fz) || 1;
  const texture = depth.available ? depth.source.texture : null;
  lastSceneDepth.set(ctx.device, {
    frameIndex: ctx.frameIndex,
    texture,
    width: texture?.width ?? ctx.width,
    height: texture?.height ?? ctx.height,
    linearize: sceneDepthLinearizeUniform(depth.source.linearize),
    viewProjection: new Float32Array(camera.viewProjectionMatrix),
    cameraPosition: [camera.position[0], camera.position[1], camera.position[2]],
    cameraForward: [fx / fl, fy / fl, fz / fl]
  });
}

function canDivertSmoke({ desc }: BatchState): boolean {
  return desc.lowRes === true && (desc.blend === "alpha" || desc.blend === "premultiplied");
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** 12 floats of the view matrix (3x4 basis) for sort/skip checks. */
function cameraBasis(ctx: FrameContributorContext): Float32Array {
  const m = ctx.camera?.viewMatrix;
  if (!m || m.length < 16) return new Float32Array(12);
  return new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10], m[12], m[13], m[14]]);
}

/** View-space depth of a world point (positive = in front of the camera). */
function viewDepth(p: readonly [number, number, number], basis: Float32Array): number {
  // view-space z = row3·p + tz of the *view* matrix (column-major m[2], m[6], m[10], m[14]).
  const z = basis[2] * p[0] + basis[5] * p[1] + basis[8] * p[2] + basis[11];
  return -z;
}
