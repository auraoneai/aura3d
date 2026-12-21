/**
 * C-20 — renderable particle interface (rendering side, CONTRACTS.md). Provider: PRD 07.
 * Flag: A3D_QR_VFX.
 */

import type { Texture } from "../Texture";
import type { RenderBuffer, RenderDevice } from "../RenderDevice";
import type { FrameContributorContext } from "./frameGraph";
import type { BlendMode } from "./blend";
import { defineContractSlot, type ContractSlot } from "./core";

export interface ParticleBatchDescriptor { readonly key: string; readonly capacity: number; readonly source: "cpu" | "gpu" | "procedural" | "compute"; readonly atlas: Texture; readonly blend: BlendMode; readonly shading: "unlit" | "lit"; readonly softDepth: boolean; readonly softDistance?: number; readonly nearFade?: number; /** Largest on-screen particle diameter as a fraction of the viewport height (absent or 0: uncapped). */ readonly maxScreen?: number; readonly stretch: boolean; readonly frameBlend: boolean; /** P6-T4: eligible for the optional half-resolution particle target. */ readonly lowRes?: boolean; /** Flipbook frame grid (columns, rows) on `atlas`; default 1×1. */ readonly atlasGrid?: readonly [number, number]; /** `atlas` texels are straight alpha (premultiplied in-shader). */ readonly atlasStraightAlpha?: boolean; /** Normalized `[u, v, w, h]` sub-rect of `atlas` holding the frame grid (bottom-left origin); default the whole texture. */ readonly atlasRect?: readonly [number, number, number, number]; /** Normalized per-frame rects, 4 floats per frame (≤ 64 frames, bottom-left origin): frame `f` samples rect `f` instead of a grid cell. */ readonly frameRects?: readonly number[];
  /**
   * `source: "compute"` only: the simulation that produces this batch's instances each frame. The particle pass treats
   * the batch as live without `writeInstances` and calls `compute.prepare(ctx, device)` when the batch draws.
   */
  readonly compute?: ParticleComputeSource;
  /** Atlas sampling: `"nearest"` keeps pixel-art sheets crisp (point min/mag filter); default `"linear"`. */
  readonly atlasFilter?: "linear" | "nearest"; }
/**
 * One frame of a compute-driven particle batch, in the 16-float §6.2.1 instance layout (a_posSize with size = diameter,
 * a_velStretch, a_color linear HDR + alpha, a_rotFrameMisc). Dead slots carry size 0 and alpha 0.
 * `gpu`: a renderer-owned buffer (usage "vertex"; on WebGPU it also carries STORAGE) the draw reads directly as
 * instance attributes. `offset` / `stride` (bytes, default 0 / 64) locate the 16-float instance inside a wider
 * interleaved record (the WebGL2 transform-feedback buffer stores state + instance per particle: offset 64, stride 128).
 * `cpu`: instance data the pass uploads through the batch's instance ring.
 */
export type ParticleComputeFrame =
  | { readonly kind: "gpu"; readonly buffer: RenderBuffer; readonly count: number; readonly offset?: number; readonly stride?: number }
  | { readonly kind: "cpu"; readonly data: Float32Array; readonly count: number };
/** A per-frame particle simulation the particle pass pulls from (e.g. `GpuComputeParticleRunner`). */
export interface ParticleComputeSource {
  /** Advance the simulation for this frame (idempotent per `ctx.frameIndex`) and return the instances to draw; null draws nothing. */
  prepare(ctx: FrameContributorContext, device: RenderDevice): ParticleComputeFrame | null;
  /** Upper bound of instances a frame can return. */
  readonly capacity: number;
  /**
   * True when the source collides against the scene depth. The particle pass then advances it in the `after-opaque`
   * phase (after the opaque pass and the scene-depth copy of this frame) instead of in `collect`, so it reads this
   * frame's depth.
   */
  readonly needsSceneDepth?: boolean;
}
export interface ParticleBatchHandle { readonly key: string; readonly liveCount: number; }
export interface ParticleRenderHook {
  upsertBatch(desc: ParticleBatchDescriptor): ParticleBatchHandle;
  writeInstances(h: ParticleBatchHandle, data: Float32Array, liveCount: number): void;
  removeBatch(h: ParticleBatchHandle): void;
  /** P6-T4: force the half-res particle path on/off (off by default). */
  setLowResEnabled?(on: boolean): void;
  /** P6-T4: feed a measured particle-GPU-ms sample; auto-enables the half-res
   *  path when the EWMA exceeds `budgetMs` (and disables below 75% of it). */
  noteGpuMs?(particleGpuMs: number, budgetMs: number): void;
}
/** PRD 07 registers a C-01 FrameContributor "prd07.particles" (phase "transparent") that draws all batches. */

/** PR 0a: calling the stub's methods throws PARTICLE_PASS_PENDING. */
class StubParticleRenderHook implements ParticleRenderHook {
  upsertBatch(): ParticleBatchHandle { throw new Error("PARTICLE_PASS_PENDING"); }
  writeInstances(): void { throw new Error("PARTICLE_PASS_PENDING"); }
  removeBatch(): void { /* no-op so stub handles can always be released */ }
}

export const particleRenderHookSlot: ContractSlot<(device: RenderDevice) => ParticleRenderHook> =
  defineContractSlot("C-20", "prd07", "A3D_QR_VFX", () => new StubParticleRenderHook());

export const PARTICLE_PROGRAM_DEFINES: readonly ["PARTICLE_SOURCE", "STRETCH", "SHADING_LIT", "PARTICLE_SHADOW", "SOFT_PARTICLES", "FRAME_BLEND", "BLEND_ADDITIVE", "FOG_VOLUMETRIC"] =
  ["PARTICLE_SOURCE", "STRETCH", "SHADING_LIT", "PARTICLE_SHADOW", "SOFT_PARTICLES", "FRAME_BLEND", "BLEND_ADDITIVE", "FOG_VOLUMETRIC"]; // C-07-OUT-7
