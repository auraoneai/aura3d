// PR 0b-2 carve-out (CONTRACTS.md §3.3) — verbatim move from WebGL2Device.ts; 0 changed logic lines.

import { invertSsrProjection } from "../ProjectionMath";
import { RenderDeviceError, resolveGpuTargetOwner, type GpuTargetInventoryEntry, type LdrPostprocessPassDescriptor, type LdrPostprocessPresentationOptions, type RenderTarget } from "../RenderDevice";
import type { TemporalGpuBindings } from "../TemporalHistory";
import { temporalAccumulationWeight } from "../TemporalMath";
import { WebGL2RenderTarget, type WebGL2BloomDiagnostics } from "../WebGL2Device";
import { Texture } from "../Texture";
import { BLOOM_WEIGHT_GLSL, normalizeBloomQualityPreset, resolveBloomPyramidBlurRadii, resolveBloomPyramidPlan, resolveBloomPyramidResponseGain, resolveBloomPyramidV2Response, type BloomPyramidPlan, type BloomQualityPreset } from "../postprocess/NativeBloomPyramid";
import { BLOOM_BRIGHT_LUT_HEIGHT, BLOOM_BRIGHT_LUT_WIDTH, BLOOM_COMPOSITE_LUT_SIZE, OUTLINE_BLEND_LUT_WIDTH, OUTLINE_LIMB_RADIX, createBloomBrightThresholdLut, createBloomCompositeLut, createOutlineBlendLut, createOutlineGradientBound } from "../postprocess/NativeLdrEffectLuts";
import type { WebGL2TextureUnit0Snapshot, WebGL2TextureUnitBindingSnapshot } from "./ContextLifecycle";
import type { WebGL2DeviceHost } from "./DeviceHost";
import { BLOOM_FUSED_BLUR_TAP_BUDGET, bloomLevelBlursIn2d } from "./BloomFusion";
// PRD-03 Phase 1 — the r185 FXAA finalize (post/shaders/fxaa.glsl.ts). The
// split is opt-in via `fxaa: { variant: "r185" }`; the legacy in-shader
// `u_hasFxaa` taps stay the default path.
import { FXAA_185_FRAGMENT_GLSL } from "../post/shaders/fxaa.glsl";
import { antiAliasStrength, smaaEdgeModeIndex, type SmaaEdgeMode } from "../reference/SmaaPixels";

// The legacy chain's SMAA 1x runs the same three programs the v2 graph's S11 stage runs. Like S11 (§8.14) the
// programs and lookup tables load lazily, so a flag-off frame without SMAA never carries them. A mount whose post bag
// submits `smaa` preloads them (`preloadLegacySmaa`, awaited with the scene compile), so its first frame is
// anti-aliased; a pass added later presents without SMAA and records `SMAA_PENDING` until they arrive (never silent).
type LegacySmaaModules = {
  readonly glsl: typeof import("../post/shaders/smaa.glsl");
  readonly textures: typeof import("../post/smaa/textures");
};
let legacySmaaModules: LegacySmaaModules | null = null;
let legacySmaaLoad: Promise<void> | null = null;

/** Settles once the legacy SMAA programs/lookups requested so far have loaded (or failed). */
export function legacySmaaSettled(): Promise<void> {
  return legacySmaaLoad ?? Promise.resolve();
}

/**
 * Starts loading the legacy chain's SMAA programs and lookup tables (idempotent) and settles when they are in. Mounts
 * whose post bag submits a `smaa` pass await it before the first frame, so that frame is anti-aliased instead of
 * recording `SMAA_PENDING`. A failed load settles (never rejects); the frame path retries it.
 */
export function preloadLegacySmaa(): Promise<void> {
  legacySmaaReady();
  return legacySmaaSettled();
}

/** True once the legacy SMAA modules are loaded (the next `smaa` frame runs the three S11 programs). */
export function legacySmaaLoaded(): boolean {
  return legacySmaaModules !== null;
}

function legacySmaaReady(): LegacySmaaModules | null {
  if (legacySmaaModules) return legacySmaaModules;
  legacySmaaLoad ??= Promise.all([import("../post/shaders/smaa.glsl"), import("../post/smaa/textures")])
    .then(([glsl, textures]) => { legacySmaaModules = { glsl, textures }; })
    .catch(() => { legacySmaaLoad = null; });
  return null;
}
import { recordPostSkipped, recordPostStage, setSelectiveBloomSkipped } from "../renderer/postSkipped";
import { vignetteColorRgb } from "../post/vignetteColor";
import type { PostPipelineOptions } from "../contracts/post";
import type { AuraToneMappingOperatorLike, OutputColorGradeUniforms, OutputVignetteUniforms } from "../contracts/output";
import { executeOutputPassToEncodedDisplaySurface, outputPassForDevice } from "../output/OutputPass";
import { isExplicitEncodedPostLease, issueEncodedDisplaySurface, type EncodedDisplaySurfaceLease } from "../output/EncodedDisplaySurface";
import { TONE_MAP_OPERATOR_FUNCTIONS } from "../output/ToneMappingOperators.glsl";
import type { FrameCamera } from "../contracts/frameGraph";
import type { LdrPostprocessPassName } from "../RenderDevice";
import { ldrFragmentSource, ldrVariantKey, type LdrProgramVariant } from "./LdrPostprocessShader";
import { neutralToneCurve, type NeutralToneCurve as NeutralToneCurveName } from "../output/neutralToneCurve";
import { cachedUniformLocation } from "./UniformLocationCache";

/** A texture the after-bloom hook reads or returns (`PostColorInput` in `post/v2Stages`). */
export interface LdrPresentColorInput {
  readonly colorHandle: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

/**
 * R-03b: `afterBloom` runs once, between the native bloom composite and the
 * fused tone-map/output stage (§6.1 S9/S10 → before-tonemap → OUT). It only
 * fires when bloom is active on an HDR source; callers that pass it must
 * check `afterBloomRan` semantics themselves (see `executePostGraphWebGL2`).
 */
export type WebGL2LdrPostprocessPresentationOptions = LdrPostprocessPresentationOptions & {
  readonly afterBloom?: (input: LdrPresentColorInput) => LdrPresentColorInput;
};

export interface NativeBloomOptions {
  readonly threshold: number;
  readonly intensity: number;
  readonly radius: number;
  readonly quality: BloomQualityPreset;
  readonly softKnee: number;
  readonly shoulder: number;
  /**
   * PRD-03 §6.6 (flag-on `v2` stamp only): the HDR bright extract keeps the
   * soft-knee *excess* over threshold and the composite applies no response
   * gain, so an input of excess E blooms E · intensity (S9 "no hidden gain").
   * Absent flag-off: the legacy full-colour gate and response heuristic.
   */
  readonly excess?: true;
  /**
   * PRD-03 §6.6 (flag-on only): normalised 0..1 halo spread (the authored
   * bloom `radius`); moves per-mip weight from fine to wide mips
   * (`resolveBloomPyramidV2Response`). Absent flag-off.
   */
  readonly spread?: number;
  /**
   * Selective bloom reads separately written, half-weighted linear radiance.
   * Alpha retains its existing coverage/indirect-light meaning.
   */
  readonly selective?: true;
  readonly signalTexture?: Texture;
}

export interface NativeDepthOfFieldOptions {
  readonly focusDepth: number;
  readonly focusRange: number;
  readonly maxRadius: number;
}

export interface NativeMotionBlurOptions {
  readonly samples: number;
  readonly scale: number;
  readonly velocity?: Float32Array;
  readonly temporal?: TemporalGpuBindings;
}

export interface NativeOutlineOptions {
  readonly width: number;
  readonly threshold: number;
  readonly opacity: number;
  readonly color: readonly [number, number, number, number];
}

export interface NativeSsaoOptions {
  readonly radius: number;
  readonly intensity: number;
  readonly bias: number;
}

export interface NativeSsrOptions {
  readonly intensity: number;
  readonly maxDistance: number;
  readonly maxSteps?: number;
  readonly thickness?: number;
  readonly projection?: Float32Array;
  readonly inverseProjection?: Float32Array;
  readonly normalMask?: WebGLTexture;
}

export interface NativeTaaOptions {
  readonly blend: number;
  readonly history?: Uint8Array;
  readonly temporal?: TemporalGpuBindings;
}

export interface WebGL2BloomPingPongResources {
  readonly width: number;
  readonly height: number;
  readonly hdr: boolean;
  readonly textures: readonly [WebGLTexture, WebGLTexture];
  readonly framebuffers: readonly [WebGLFramebuffer, WebGLFramebuffer];
}

/** Pass fusion (auto/cinematic): the fused mip sum samples at most this many mips in one pass. */
export const BLOOM_FUSED_MAX_MIPS = 5;
export { BLOOM_FUSED_BLUR_TAP_BUDGET };

/** Texture units the fullscreen presentation snapshot saves and restores: 0..4 (the fused bloom mip sum samples five). */
export const PRESENTATION_TEXTURE_UNITS = BLOOM_FUSED_MAX_MIPS;

export interface WebGL2BloomPyramidResources {
  readonly plan: BloomPyramidPlan;
  readonly hdr: boolean;
  readonly textures: readonly WebGLTexture[];
  readonly framebuffers: readonly WebGLFramebuffer[];
  readonly accumulatorTextureA: WebGLTexture;
  readonly accumulatorFramebufferA: WebGLFramebuffer;
  readonly accumulatorTextureB: WebGLTexture;
  readonly accumulatorFramebufferB: WebGLFramebuffer;
}

export interface WebGL2FullscreenPresentationStateSnapshot {
  readonly framebuffer: WebGLFramebuffer | null;
  readonly program: WebGLProgram | null;
  readonly textureUnit0: WebGL2TextureUnit0Snapshot;
  readonly textureUnit1: WebGL2TextureUnitBindingSnapshot;
  readonly textureUnit2: WebGL2TextureUnitBindingSnapshot;
  /** Units 3 and up that post passes bind (the fused bloom mip sum samples units 0..4), restored on exit. */
  readonly extraTextureUnits: readonly { readonly unit: number; readonly binding: WebGL2TextureUnitBindingSnapshot }[];
  readonly vertexArray: WebGLVertexArrayObject | null;
  readonly viewport: Int32Array | readonly number[];
  readonly colorMask: readonly boolean[];
  readonly depthTestEnabled: boolean;
  readonly cullFaceEnabled: boolean;
  readonly blendEnabled: boolean;
  readonly scissorTestEnabled: boolean;
  readonly stencilTestEnabled: boolean;
  readonly polygonOffsetFillEnabled: boolean;
  readonly depthMask: boolean;
}

export class WebGL2LegacyPostPipeline {
  constructor(readonly host: WebGL2DeviceHost) {}

  private uniformLocation(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    return cachedUniformLocation(this.host.gl, program, name);
  }

  bloomAccumulateProgram: WebGLProgram | null = null;
  /** Look-neutral pass fusion (auto/cinematic only): single-pass 2-D Gaussian for small mips, one-pass weighted mip sum, upsample folded into the composite. */
  bloomBlur2dProgram: WebGLProgram | null = null;
  bloomFusedAccumulateProgram: WebGLProgram | null = null;
  bloomFusedCompositeProgram: WebGLProgram | null = null;
  bloomPrefilterDownsampleProgram: WebGLProgram | null = null;
  /** Selective-bloom twins: compiled only after the renderer verified a frame's separate signal attachment. */
  bloomPrefilterDownsampleSelectiveProgram: WebGLProgram | null = null;
  bloomBrightExtractSelectiveProgram: WebGLProgram | null = null;
  /** True when the last `executeNativeBloomPyramidPasses` returned the level-0 accumulator (not a full-resolution copy). */
  lastPyramidFused = false;

  bloomBlurProgram: WebGLProgram | null = null;

  bloomBrightExtractProgram: WebGLProgram | null = null;

  bloomBrightLutTexture: WebGLTexture | null = null;

  bloomBrightLutThreshold: number | null = null;

  bloomCompositeLutIntensity: number | null = null;

  bloomCompositeLutShoulder: number | null = null;

  bloomCompositeLutTexture: WebGLTexture | null = null;

  bloomCompositeProgram: WebGLProgram | null = null;

  bloomDownsampleProgram: WebGLProgram | null = null;

  bloomPingPongResources: WebGL2BloomPingPongResources | null = null;

  bloomPyramidResources: WebGL2BloomPyramidResources | null = null;

  depthOfFieldProgram: WebGLProgram | null = null;

  lastBloomDiagnostics: WebGL2BloomDiagnostics | null = null;

  /** One compiled program per feature variant (see `ldrFragmentSource`). */
  readonly ldrPostprocessPrograms = new Map<string, WebGLProgram>();

  /** Legacy-chain `color-grade` `.cube` LUTs, one RGBA8 TEXTURE_3D per source (LRU 4). */
  readonly legacyGradeLuts = new Map<string, WebGLTexture>();

  motionBlurProgram: WebGLProgram | null = null;

  nativeFxaaFinalizeProgram: WebGLProgram | null = null;

  smaaEdgesProgram: WebGLProgram | null = null;

  smaaWeightsProgram: WebGLProgram | null = null;

  smaaBlendProgram: WebGLProgram | null = null;

  /** R8 area (81x1, LINEAR) and search (256x1, NEAREST) lookups, generated once (`post/smaa/textures.ts`). */
  smaaAreaTexture: WebGLTexture | null = null;

  smaaSearchTexture: WebGLTexture | null = null;

  /** Source-sized RGBA8 edges + weights intermediates of the legacy SMAA stage. */
  smaaResources: { readonly width: number; readonly height: number; readonly textures: readonly [WebGLTexture, WebGLTexture]; readonly framebuffers: readonly [WebGLFramebuffer, WebGLFramebuffer] } | null = null;

  motionBlurVelocitySize: { readonly width: number; readonly height: number } | null = null;

  motionBlurVelocityTexture: WebGLTexture | null = null;

  outlineBlendLutKey: string | null = null;

  outlineBlendLutTexture: WebGLTexture | null = null;

  outlineProgram: WebGLProgram | null = null;

  presentationProgram: WebGLProgram | null = null;

  presentationVertexArray: WebGLVertexArrayObject | null = null;

  ssaoProgram: WebGLProgram | null = null;

  ssrProgram: WebGLProgram | null = null;

  taaHistorySize: { readonly width: number; readonly height: number } | null = null;

  taaHistoryTexture: WebGLTexture | null = null;

  taaPresentationProgram: WebGLProgram | null = null;

  taaProgram: WebGLProgram | null = null;

  presentRenderTarget(source: RenderTarget): void {
    this.host.lifecycle.assertAlive();
    if (!(source instanceof WebGL2RenderTarget) || !this.host.renderTargets.has(source) || source.disposed) {
      throw new RenderDeviceError("Render target is not a live WebGL2 resource owned by this device", "INVALID_RESOURCE", {
        targetId: source.id
      });
    }
    (this.host.resolveMultisampleTarget as (target: WebGL2RenderTarget, discardMultisample?: boolean) => void)(source, true);
    const outputWidth = this.host.lifecycle.viewportWidth || this.host.gl.drawingBufferWidth;
    const outputHeight = this.host.lifecycle.viewportHeight || this.host.gl.drawingBufferHeight;
    this.drawRenderTargetToBackbuffer(source, outputWidth, outputHeight);
    this.host.activeRenderTarget = null;
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, this.host.lifecycle.defaultFramebuffer());
    if (!this.host.lifecycle.shouldSamplePostError || this.host.lifecycle.shouldSamplePostError()) {
      this.host.lifecycle.lastError = this.host.lifecycle.readError();
    }
    if (this.host.lifecycle.lastError) {
      throw new RenderDeviceError(`WebGL2 render-target presentation failed: ${this.host.lifecycle.lastError}`, "WEBGL_PRESENT_FAILED", {
        targetId: source.id,
        error: this.host.lifecycle.lastError
      });
    }
  }

  executeReflectionSurfaceSsr(source: RenderTarget, normalMask: RenderTarget, output: RenderTarget,
    options: { projection: Float32Array; inverseProjection: Float32Array; maxSteps: number; maxDistance: number; thickness: number; intensity: number }): void {
    this.host.lifecycle.assertAlive();
    for (const target of [source, normalMask, output]) {
      if (!(target instanceof WebGL2RenderTarget) || !this.host.renderTargets.has(target) || target.disposed) {
        throw new RenderDeviceError("SSR inputs must be live targets owned by this device", "INVALID_RESOURCE");
      }
    }
    const color = source as WebGL2RenderTarget, normals = normalMask as WebGL2RenderTarget, destination = output as WebGL2RenderTarget;
    if (!color.depthTextureHandle || color === destination || normals === destination
      || color.width !== normals.width || color.height !== normals.height) {
      throw new RenderDeviceError("SSR requires sampleable scene depth, matching normal-mask input, and a separate output", "INVALID_RESOURCE");
    }
    this.host.resolveMultisampleTarget(color);
    this.host.resolveMultisampleTarget(normals);
    const state = this.prepareFullscreenPresentation(destination.framebuffer, destination.width, destination.height);
    try {
      this.drawSsrKernel(color.colorHandle, color.depthTextureHandle, destination.width, destination.height,
        { ...options, normalMask: normals.colorHandle }, this.ensurePresentationVertexArray(), { near: 0.1, far: 1000 });
    } finally {
      this.restoreFullscreenPresentationState(state, destination.width, destination.height);
    }
  }

  presentLdrPostprocess(source: RenderTarget, options: WebGL2LdrPostprocessPresentationOptions, compact = false): void {
    this.host.lifecycle.assertAlive();
    if (!(source instanceof WebGL2RenderTarget) || !this.host.renderTargets.has(source) || source.disposed) {
      throw new RenderDeviceError("Render target is not a live WebGL2 resource owned by this device", "INVALID_RESOURCE", {
        targetId: source.id
      });
    }
    (this.host.resolveMultisampleTarget as (target: WebGL2RenderTarget, discardMultisample?: boolean) => void)(source, true);
    const tonePass = options.passes.find((pass) => pass.name === "tone-mapping");
    const bloomPass = options.passes.find((pass) => pass.name === "bloom");
    const depthOfFieldPass = options.passes.find((pass) => pass.name === "depth-of-field");
    const motionBlurPass = options.passes.find((pass) => pass.name === "motion-blur");
    const ssaoPass = options.passes.find((pass) => pass.name === "ssao");
    const ssrPass = options.passes.find((pass) => pass.name === "ssr");
    const taaPass = options.passes.find((pass) => pass.name === "taa");
    const outlinePass = options.passes.find((pass) => pass.name === "outline");
    if (source.colorTexture.format !== "rgba8" && !tonePass) {
      throw new RenderDeviceError("WebGL2 HDR postprocess presentation requires a tone-mapping pass before LDR output.", "WEBGL_LDR_POSTPROCESS_FORMAT_UNSUPPORTED", {
        targetId: source.id,
        format: source.colorTexture.format
      });
    }
    if (source.colorTexture.format !== "rgba8" && (depthOfFieldPass || motionBlurPass || ssaoPass || ssrPass || taaPass || outlinePass) && !tonePass) {
      throw new RenderDeviceError("WebGL2 byte-kernel postprocess requires rgba8 input or a preceding tone-mapping pass.", "WEBGL_LDR_POSTPROCESS_FORMAT_UNSUPPORTED", {
        targetId: source.id,
        format: source.colorTexture.format,
        pass: depthOfFieldPass ? "depth-of-field" : motionBlurPass ? "motion-blur" : ssaoPass ? "ssao" : ssrPass ? "ssr" : taaPass ? "taa" : "outline"
      });
    }
    if ((depthOfFieldPass || ssaoPass || ssrPass) && !source.depthTextureHandle) {
      throw new RenderDeviceError("WebGL2 native depth postprocess requires a renderer-owned sampleable depth texture.", "WEBGL_LDR_POSTPROCESS_DEPTH_REQUIRED", {
        targetId: source.id,
        pass: depthOfFieldPass ? "depth-of-field" : ssaoPass ? "ssao" : "ssr"
      });
    }
    // Raw GL depth is nonlinear (0.1/1000 defaults park the play area past
    // 0.97), which blinded every depth-gated native pass. SSR and DOF compare
    // linearized depth; SSAO keeps its legacy response (documented partial).
    const depthRange = normalizeLdrDepthRange(options.depthRange);
    const outputTarget = options.outputTarget;
    if (outputTarget && (!(outputTarget instanceof WebGL2RenderTarget) || !this.host.renderTargets.has(outputTarget) || outputTarget.disposed)) {
      throw new RenderDeviceError("Output render target is not a live WebGL2 resource owned by this device", "INVALID_RESOURCE", {
        targetId: outputTarget.id
      });
    }
    if (outputTarget && outputTarget.colorTexture.format !== "rgba8") {
      throw new RenderDeviceError("WebGL2 LDR postprocess output target must be rgba8.", "WEBGL_LDR_POSTPROCESS_OUTPUT_FORMAT_UNSUPPORTED", {
        targetId: outputTarget.id,
        format: outputTarget.colorTexture.format
      });
    }
    if (outputTarget && (outputTarget.width !== source.width || outputTarget.height !== source.height)) {
      throw new RenderDeviceError("WebGL2 LDR postprocess source and output dimensions must match.", "WEBGL_LDR_POSTPROCESS_SIZE_MISMATCH", {
        sourceWidth: source.width,
        sourceHeight: source.height,
        targetWidth: outputTarget.width,
        targetHeight: outputTarget.height
      });
    }
    const webglOutputTarget = outputTarget as WebGL2RenderTarget | undefined;

    const colorPass = options.passes.find((pass) => pass.name === "color-grade");
    const fxaaPass = options.passes.find((pass) => pass.name === "fxaa");
    // SMAA 1x (compat.post "3.0" / flag-off chain): the finished LDR frame lands in a ping-pong slot and the three
    // S11 programs write the output. Absent, the present path is unchanged.
    const requestedSmaa = options.passes.find((pass) => pass.name === "smaa");
    const smaaModules = requestedSmaa ? legacySmaaReady() : null;
    if (requestedSmaa && !smaaModules) recordPostSkipped("SMAA_PENDING:legacy-chain", options.postFrameContext?.diagnosticToken);
    const smaaPass = smaaModules ? requestedSmaa : undefined;
    const bloomOptions = bloomPass ? normalizeNativeBloomOptions(bloomPass.options) : undefined;
    const depthOfFieldOptions = depthOfFieldPass ? normalizeNativeDepthOfFieldOptions(depthOfFieldPass.options) : undefined;
    const motionBlurOptions = motionBlurPass
      ? normalizeNativeMotionBlurOptions(motionBlurPass.options, source.width, source.height)
      : undefined;
    const ssaoOptions = ssaoPass ? normalizeNativeSsaoOptions(ssaoPass.options) : undefined;
    const ssrOptions = ssrPass ? normalizeNativeSsrOptions(ssrPass.options) : undefined;
    const taaOptions = taaPass ? normalizeNativeTaaOptions(taaPass.options, source.width, source.height) : undefined;
    const outlineOptions = outlinePass ? normalizeNativeOutlineOptions(outlinePass.options) : undefined;
    const vertexArray = this.ensurePresentationVertexArray();
    const sourceIsHdr = source.colorTexture.format !== "rgba8";
    // PRD-03 Phase 1: `fxaa.variant === "r185"` splits the finalize — the
    // legacy stage presents tone/grade into an RGBA8 intermediate and the
    // dedicated r185 FXAA + triangular-dither program writes the output, so
    // the FXAA taps no longer re-run `finalColorAt` per tap.
    const fxaaSplit = (fxaaPass?.options as { readonly variant?: unknown } | undefined)?.variant === "r185";
    const bloomResources = bloomOptions || depthOfFieldOptions || motionBlurOptions || ssaoOptions || ssrOptions || taaOptions || outlineOptions || fxaaSplit || smaaPass
      ? this.ensureBloomPingPongResources(source.width, source.height, sourceIsHdr && Boolean(bloomOptions))
      : undefined;
    if (bloomOptions && !sourceIsHdr) {
      this.ensureBloomLutTextures(bloomOptions);
    }
    if (outlineOptions) {
      this.ensureOutlineBlendLutTexture(outlineOptions);
    }
    if (motionBlurOptions?.velocity) {
      this.ensureMotionBlurVelocityTexture(source.width, source.height, motionBlurOptions.velocity);
    }
    if (taaOptions?.history) {
      this.ensureTaaHistoryTexture(source.width, source.height, taaOptions.history);
    }
    const outputWidth = webglOutputTarget?.width ?? (this.host.lifecycle.viewportWidth || this.host.gl.drawingBufferWidth);
    const outputHeight = webglOutputTarget?.height ?? (this.host.lifecycle.viewportHeight || this.host.gl.drawingBufferHeight);
    const previousState = this.prepareFullscreenPresentation(webglOutputTarget?.framebuffer ?? null, outputWidth, outputHeight);
    try {
      let ldrSourceHandle = source.colorHandle;
      let temporarySourceIndex: -1 | 0 | 1 = -1;
      if (bloomOptions && bloomResources) {
        if (bloomOptions.quality === "performance") {
          ldrSourceHandle = this.executeNativeBloomPasses(ldrSourceHandle, bloomResources, bloomOptions, vertexArray, sourceIsHdr);
          temporarySourceIndex = 1;
          this.recordBloomDiagnostics(bloomOptions, source.width, source.height, sourceIsHdr, 1);
        } else {
          const plan = resolveBloomPyramidPlan(source.width, source.height, bloomOptions.quality, sourceIsHdr);
          const pyramid = this.ensureBloomPyramidResources(plan, sourceIsHdr);
          const pyramidResult = this.executeNativeBloomPyramidPasses(
            ldrSourceHandle,
            source.width,
            source.height,
            pyramid,
            {
              textureA: bloomResources.textures[0],
              framebufferA: bloomResources.framebuffers[0],
              textureB: bloomResources.textures[1],
              framebufferB: bloomResources.framebuffers[1]
            },
            bloomOptions,
            vertexArray,
            sourceIsHdr,
            compact
          );
          // The pyramid sum lands in ping-pong texture A; composite it with the
          // source through the proven single-scale composite program.
          this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, bloomResources.framebuffers[1]);
          this.host.gl.viewport(0, 0, source.width, source.height);
          const pyramidComposite = this.lastPyramidFused ? this.ensureBloomFusedCompositeProgram() : this.ensureBloomCompositeProgram();
          this.host.gl.useProgram(pyramidComposite);
          this.host.gl.bindVertexArray(vertexArray);
          this.bindFullscreenTexture(0, ldrSourceHandle);
          this.bindFullscreenTexture(1, pyramidResult);
          if (!this.lastPyramidFused) this.bindFullscreenLutTexture(2, this.bloomCompositeLutTexture);
          this.host.gl.uniform1i(this.uniformLocation(pyramidComposite, "u_source"), 0);
          this.host.gl.uniform1i(this.uniformLocation(pyramidComposite, "u_blurred"), 1);
          if (!this.lastPyramidFused) {
            this.host.gl.uniform1i(this.uniformLocation(pyramidComposite, "u_compositeLut"), 2);
            this.host.gl.uniform1i(this.uniformLocation(pyramidComposite, "u_hdr"), sourceIsHdr ? 1 : 0);
          }
          this.host.gl.uniform1f(
            this.uniformLocation(pyramidComposite, "u_intensity"),
            bloomOptions.intensity * nativeBloomResponseGain(plan, bloomOptions)
          );
          this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
          ldrSourceHandle = bloomResources.textures[1];
          // `temporarySourceIndex` names the ping-pong slot that HOLDS the
          // current source (every later pass writes the other slot). The
          // composite lives in texture B, so the index is 1. It was 0, which
          // made the next pass (r185 FXAA split under A3D_QR_POST, ssao, ...)
          // write framebuffer B while sampling texture B — a WebGL feedback
          // loop (GL_INVALID_OPERATION 0x502, WEBGL_LDR_POSTPROCESS_FAILED).
          temporarySourceIndex = 1;
          this.recordBloomDiagnostics(bloomOptions, source.width, source.height, sourceIsHdr, plan.mipCount);
        }
        if (sourceIsHdr && options.afterBloom) {
          // The pass output is a pooled texture outside the ping-pong pair, so
          // later stages index from the "external source" slot (-1).
          const afterBloom = options.afterBloom({ colorHandle: ldrSourceHandle, width: source.width, height: source.height });
          if (afterBloom.colorHandle !== ldrSourceHandle) {
            ldrSourceHandle = afterBloom.colorHandle;
            temporarySourceIndex = -1;
          }
        }
      }
      if ((depthOfFieldOptions || motionBlurOptions || ssaoOptions || ssrOptions || taaOptions || outlineOptions) && bloomResources) {
        if (tonePass || colorPass) {
          const baseTargetIndex = 0 as const;
          this.drawNativeLdrStage(
            ldrSourceHandle,
            bloomResources.framebuffers[baseTargetIndex],
            source.width,
            source.height,
            vertexArray,
            tonePass,
            colorPass,
            undefined,
            options.toneMappingDefaults
          );
          ldrSourceHandle = bloomResources.textures[baseTargetIndex];
          temporarySourceIndex = baseTargetIndex;
        }
        if (depthOfFieldOptions && source.depthTextureHandle) {
          const depthOfFieldTargetIndex: 0 | 1 = temporarySourceIndex === 0 ? 1 : 0;
          ldrSourceHandle = this.executeNativeDepthOfFieldPass(
            ldrSourceHandle,
            source.depthTextureHandle,
            bloomResources,
            depthOfFieldOptions,
            vertexArray,
            depthOfFieldTargetIndex,
            depthRange
          );
          temporarySourceIndex = depthOfFieldTargetIndex;
        }
        if (motionBlurOptions) {
          const motionBlurTargetIndex: 0 | 1 = temporarySourceIndex === 0 ? 1 : 0;
          ldrSourceHandle = this.executeNativeMotionBlurPass(
            ldrSourceHandle,
            bloomResources,
            motionBlurOptions,
            vertexArray,
            motionBlurTargetIndex
          );
          temporarySourceIndex = motionBlurTargetIndex;
        }
        if (ssaoOptions && source.depthTextureHandle) {
          const ssaoTargetIndex: 0 | 1 = temporarySourceIndex === 0 ? 1 : 0;
          ldrSourceHandle = this.executeNativeSsaoPass(
            ldrSourceHandle,
            source.depthTextureHandle,
            bloomResources,
            ssaoOptions,
            vertexArray,
            ssaoTargetIndex
          );
          temporarySourceIndex = ssaoTargetIndex;
        }
        if (ssrOptions && source.depthTextureHandle) {
          const ssrTargetIndex: 0 | 1 = temporarySourceIndex === 0 ? 1 : 0;
          ldrSourceHandle = this.executeNativeSsrPass(
            ldrSourceHandle,
            source.depthTextureHandle,
            bloomResources,
            ssrOptions,
            vertexArray,
            ssrTargetIndex,
            depthRange
          );
          temporarySourceIndex = ssrTargetIndex;
        }
        if (taaOptions) {
          const taaTargetIndex: 0 | 1 = temporarySourceIndex === 0 ? 1 : 0;
          ldrSourceHandle = this.executeNativeTaaPass(
            ldrSourceHandle,
            bloomResources,
            taaOptions,
            vertexArray,
            taaTargetIndex
          );
          temporarySourceIndex = taaTargetIndex;
        }
      }
      if (outlineOptions && bloomResources) {
        const outlineTargetIndex: 0 | 1 = temporarySourceIndex === 0 ? 1 : 0;
        ldrSourceHandle = this.executeNativeOutlinePasses(
          ldrSourceHandle,
          bloomResources,
          outlineOptions,
          vertexArray,
          outlineTargetIndex
        );
        temporarySourceIndex = outlineTargetIndex;
      }
      const spatialPasses = depthOfFieldOptions || motionBlurOptions || ssaoOptions || ssrOptions || taaOptions || outlineOptions;
      if (smaaPass && bloomResources) {
        // The plan never pairs SMAA with FXAA; an `fxaa` descriptor here keeps its in-shader taps.
        const smaaSourceIndex: 0 | 1 = temporarySourceIndex === 0 ? 1 : 0;
        this.drawNativeLdrStage(
          ldrSourceHandle,
          bloomResources.framebuffers[smaaSourceIndex],
          source.width,
          source.height,
          vertexArray,
          spatialPasses ? undefined : tonePass,
          spatialPasses ? undefined : colorPass,
          fxaaPass,
          options.toneMappingDefaults
        );
        this.executeNativeSmaa(
          bloomResources.textures[smaaSourceIndex],
          webglOutputTarget?.framebuffer ?? null,
          outputWidth,
          outputHeight,
          source.width,
          source.height,
          vertexArray,
          (smaaPass.options as { readonly edgeMode?: SmaaEdgeMode }).edgeMode,
          (smaaPass.options as { readonly intensity?: number }).intensity,
          smaaModules!
        );
      } else if (fxaaSplit && bloomResources) {
        const fxaaScratchIndex: 0 | 1 = temporarySourceIndex === 0 ? 1 : 0;
        this.drawNativeLdrStage(
          ldrSourceHandle,
          bloomResources.framebuffers[fxaaScratchIndex],
          source.width,
          source.height,
          vertexArray,
          depthOfFieldOptions || motionBlurOptions || ssaoOptions || ssrOptions || taaOptions || outlineOptions ? undefined : tonePass,
          depthOfFieldOptions || motionBlurOptions || ssaoOptions || ssrOptions || taaOptions || outlineOptions ? undefined : colorPass,
          undefined,
          options.toneMappingDefaults
        );
        this.executeNativeFxaaFinalize(
          bloomResources.textures[fxaaScratchIndex],
          webglOutputTarget?.framebuffer ?? null,
          outputWidth,
          outputHeight,
          source.width,
          source.height,
          vertexArray,
          (fxaaPass?.options as { readonly intensity?: number } | undefined)?.intensity
        );
      } else {
        this.drawNativeLdrStage(
          ldrSourceHandle,
          webglOutputTarget?.framebuffer ?? null,
          outputWidth,
          outputHeight,
          vertexArray,
          depthOfFieldOptions || motionBlurOptions || ssaoOptions || ssrOptions || taaOptions || outlineOptions ? undefined : tonePass,
          depthOfFieldOptions || motionBlurOptions || ssaoOptions || ssrOptions || taaOptions || outlineOptions ? undefined : colorPass,
          fxaaPass,
          options.toneMappingDefaults
        );
      }
      this.host.gl.flush();
    } finally {
      this.restoreFullscreenPresentationState(previousState, outputWidth, outputHeight);
    }
    if (!this.host.lifecycle.shouldSamplePostError || this.host.lifecycle.shouldSamplePostError()) {
      this.host.lifecycle.lastError = this.host.lifecycle.readError();
    }
    if (this.host.lifecycle.lastError) {
      throw new RenderDeviceError(`WebGL2 LDR postprocess presentation failed: ${this.host.lifecycle.lastError}`, "WEBGL_LDR_POSTPROCESS_FAILED", {
        targetId: source.id,
        error: this.host.lifecycle.lastError
      });
    }
    this.host.device.setRenderTarget(webglOutputTarget ?? null);
  }

  /**
   * PostGraph v2 bloom stage: runs the native HDR bloom over `source` and writes the
   * composite (source + bloom) into the rgba16f `destination`, so the single tone map
   * and encode run afterwards in the OutputPass. The same passes `presentLdrPostprocess`
   * runs for a bloom descriptor, minus the fused tone/grade/FXAA stage.
   */
  presentHdrBloom(source: RenderTarget, bloomOptionsRaw: Readonly<Record<string, unknown>>, destination: RenderTarget, compact = false): void {
    this.host.lifecycle.assertAlive();
    if (!(source instanceof WebGL2RenderTarget) || !this.host.renderTargets.has(source) || source.disposed) {
      throw new RenderDeviceError("Render target is not a live WebGL2 resource owned by this device", "INVALID_RESOURCE", { targetId: source.id });
    }
    if (!(destination instanceof WebGL2RenderTarget) || !this.host.renderTargets.has(destination) || destination.disposed
      || destination.colorTexture.format !== "rgba16f" || destination.width !== source.width || destination.height !== source.height) {
      throw new RenderDeviceError("HDR bloom destination must be a live rgba16f WebGL2 target matching the source size.", "INVALID_RESOURCE", { targetId: destination.id });
    }
    if (source.colorTexture.format === "rgba8") {
      throw new RenderDeviceError("HDR bloom requires a floating-point source target.", "WEBGL_LDR_POSTPROCESS_FORMAT_UNSUPPORTED", { targetId: source.id });
    }
    (this.host.resolveMultisampleTarget as (target: WebGL2RenderTarget, discardMultisample?: boolean) => void)(source, true);
    const bloomOptions = normalizeNativeBloomOptions({ ...bloomOptionsRaw, v2: true });
    const vertexArray = this.ensurePresentationVertexArray();
    const previousState = this.prepareFullscreenPresentation(destination.framebuffer, source.width, source.height);
    try {
      if (bloomOptions.quality === "performance") {
        const resources = this.ensureBloomPingPongResources(source.width, source.height, true);
        this.executeNativeBloomPasses(source.colorHandle, resources, bloomOptions, vertexArray, true, destination);
        this.recordBloomDiagnostics(bloomOptions, source.width, source.height, true, 1);
      } else {
        const plan = resolveBloomPyramidPlan(source.width, source.height, bloomOptions.quality, true);
        const pyramid = this.ensureBloomPyramidResources(plan, true);
        const mipCount = plan.mips.length;
        const level0 = plan.mips[0]!;
        const fused = this.host.device.bloomFusedPasses === true && mipCount <= BLOOM_FUSED_MAX_MIPS;
        const fusion = this.host.device.bloomFusion;
        const needsFullResStaging = !(
          fused &&
          fusion.extract &&
          fusion.accumulate &&
          level0.width * 2 === source.width &&
          level0.height * 2 === source.height
        );
        const resources = needsFullResStaging ? this.ensureBloomPingPongResources(source.width, source.height, true) : undefined;
        const pyramidResult = this.executeNativeBloomPyramidPasses(
          source.colorHandle,
          source.width,
          source.height,
          pyramid,
          resources
            ? {
                textureA: resources.textures[0],
                framebufferA: resources.framebuffers[0],
                textureB: resources.textures[1],
                framebufferB: resources.framebuffers[1]
              }
            : undefined,
          bloomOptions,
          vertexArray,
          true,
          compact
        );
        this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, destination.framebuffer);
        this.host.gl.viewport(0, 0, source.width, source.height);
        const composite = this.lastPyramidFused ? this.ensureBloomFusedCompositeProgram() : this.ensureBloomCompositeProgram();
        this.host.gl.useProgram(composite);
        this.host.gl.bindVertexArray(vertexArray);
        this.bindFullscreenTexture(0, source.colorHandle);
        this.bindFullscreenTexture(1, pyramidResult);
        if (!this.lastPyramidFused) this.bindFullscreenLutTexture(2, this.bloomCompositeLutTexture);
        this.host.gl.uniform1i(this.uniformLocation(composite, "u_source"), 0);
        this.host.gl.uniform1i(this.uniformLocation(composite, "u_blurred"), 1);
        if (!this.lastPyramidFused) {
          this.host.gl.uniform1i(this.uniformLocation(composite, "u_compositeLut"), 2);
          this.host.gl.uniform1i(this.uniformLocation(composite, "u_hdr"), 1);
        }
        this.host.gl.uniform1f(
          this.uniformLocation(composite, "u_intensity"),
          bloomOptions.intensity * nativeBloomResponseGain(plan, bloomOptions)
        );
        this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
        this.recordBloomDiagnostics(bloomOptions, source.width, source.height, true, plan.mipCount);
      }
    } finally {
      this.restoreFullscreenPresentationState(previousState, source.width, source.height);
      this.host.stateCache.invalidate();
    }
    if (!this.host.lifecycle.shouldSamplePostError || this.host.lifecycle.shouldSamplePostError()) {
      this.host.lifecycle.lastError = this.host.lifecycle.readError();
    }
    if (this.host.lifecycle.lastError) {
      throw new RenderDeviceError(`WebGL2 HDR bloom failed: ${this.host.lifecycle.lastError}`, "WEBGL_LDR_POSTPROCESS_FAILED", {
        targetId: source.id,
        error: this.host.lifecycle.lastError
      });
    }
  }

  drawRenderTargetToBackbuffer(source: WebGL2RenderTarget, outputWidth: number, outputHeight: number): void {
    const program = this.ensurePresentationProgram();
    const vertexArray = this.ensurePresentationVertexArray();
    const previousState = this.prepareFullscreenPresentation(null, outputWidth, outputHeight);
    this.host.gl.useProgram(program);
    this.host.gl.bindVertexArray(vertexArray);
    this.host.gl.activeTexture(this.host.gl.TEXTURE0);
    this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, source.colorHandle);
    this.host.gl.bindSampler(0, null);
    try {
      const uniformLocation = this.uniformLocation(program, "u_source");
      this.host.gl.uniform1i(uniformLocation, 0);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
      this.host.gl.flush();
    } finally {
      this.restoreFullscreenPresentationState(previousState, outputWidth, outputHeight);
    }
  }

  ensureBloomPingPongResources(width: number, height: number, hdr = false): WebGL2BloomPingPongResources {
    const current = this.bloomPingPongResources;
    if (current && current.width === width && current.height === height && current.hdr === hdr) {
      return current;
    }
    this.disposeBloomPingPongResources();
    this.disposeBloomPyramidResources();

    const textureUnit0 = this.host.lifecycle.captureTextureUnit0();
    const previousFramebuffer = this.host.gl.getParameter(this.host.gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const textures: WebGLTexture[] = [];
    const framebuffers: WebGLFramebuffer[] = [];
    try {
      for (let index = 0; index < 2; index += 1) {
        const texture = this.host.gl.createTexture();
        const framebuffer = this.host.gl.createFramebuffer();
        if (!texture || !framebuffer) {
          if (texture) this.host.gl.deleteTexture(texture);
          if (framebuffer) this.host.gl.deleteFramebuffer(framebuffer);
          throw new RenderDeviceError("Failed to allocate WebGL2 bloom ping-pong resources", "WEBGL_ALLOCATION_FAILED", {
            width,
            height,
            index
          });
        }
        textures.push(texture);
        framebuffers.push(framebuffer);
        this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, texture);
        this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_MIN_FILTER, this.host.gl.NEAREST);
        this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_MAG_FILTER, this.host.gl.NEAREST);
        this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_WRAP_S, this.host.gl.CLAMP_TO_EDGE);
        this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_WRAP_T, this.host.gl.CLAMP_TO_EDGE);
        this.host.gl.texImage2D(this.host.gl.TEXTURE_2D, 0, hdr ? this.host.gl.RGBA16F : this.host.gl.RGBA8, width, height, 0, this.host.gl.RGBA, hdr ? this.host.gl.HALF_FLOAT : this.host.gl.UNSIGNED_BYTE, null);
        this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, framebuffer);
        this.host.gl.framebufferTexture2D(this.host.gl.FRAMEBUFFER, this.host.gl.COLOR_ATTACHMENT0, this.host.gl.TEXTURE_2D, texture, 0);
        const status = this.host.gl.checkFramebufferStatus(this.host.gl.FRAMEBUFFER);
        if (status !== this.host.gl.FRAMEBUFFER_COMPLETE) {
          throw new RenderDeviceError("WebGL2 bloom ping-pong framebuffer status is invalid", "FRAMEBUFFER_INVALID", {
            width,
            height,
            index,
            status
          });
        }
      }
      const resources: WebGL2BloomPingPongResources = {
        width,
        height,
        hdr,
        textures: [textures[0]!, textures[1]!],
        framebuffers: [framebuffers[0]!, framebuffers[1]!]
      };
      this.bloomPingPongResources = resources;
      return resources;
    } catch (error) {
      for (const texture of textures) this.host.gl.deleteTexture(texture);
      for (const framebuffer of framebuffers) this.host.gl.deleteFramebuffer(framebuffer);
      throw error;
    } finally {
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, previousFramebuffer);
      this.host.lifecycle.restoreTextureUnit0(textureUnit0);
      this.host.stateCache.invalidate();
    }
  }

  ensureBloomLutTextures(options: NativeBloomOptions): void {
    const updateBright = this.bloomBrightLutThreshold !== options.threshold;
    const updateComposite =
      this.bloomCompositeLutIntensity !== options.intensity ||
      this.bloomCompositeLutShoulder !== options.shoulder;
    if (this.bloomBrightLutTexture && this.bloomCompositeLutTexture && !updateBright && !updateComposite) {
      return;
    }

    const textureUnit0 = this.host.lifecycle.captureTextureUnit0();
    try {
      if (!this.bloomBrightLutTexture) {
        this.bloomBrightLutTexture = this.createNativeBloomDataTexture();
      }
      if (updateBright) {
        const pixels = createBloomBrightThresholdLut(options.threshold);
        this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, this.bloomBrightLutTexture);
        this.host.gl.texImage2D(
          this.host.gl.TEXTURE_2D,
          0,
          this.host.gl.RGBA8,
          BLOOM_BRIGHT_LUT_WIDTH,
          BLOOM_BRIGHT_LUT_HEIGHT,
          0,
          this.host.gl.RGBA,
          this.host.gl.UNSIGNED_BYTE,
          pixels
        );
        this.bloomBrightLutThreshold = options.threshold;
      }

      if (!this.bloomCompositeLutTexture) {
        this.bloomCompositeLutTexture = this.createNativeBloomDataTexture();
      }
      if (updateComposite) {
        const pixels = createBloomCompositeLut(options.intensity, { shoulder: options.shoulder });
        this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, this.bloomCompositeLutTexture);
        this.host.gl.texImage2D(
          this.host.gl.TEXTURE_2D,
          0,
          this.host.gl.RGBA8,
          BLOOM_COMPOSITE_LUT_SIZE,
          BLOOM_COMPOSITE_LUT_SIZE,
          0,
          this.host.gl.RGBA,
          this.host.gl.UNSIGNED_BYTE,
          pixels
        );
        this.bloomCompositeLutIntensity = options.intensity;
        this.bloomCompositeLutShoulder = options.shoulder;
      }
    } finally {
      this.host.lifecycle.restoreTextureUnit0(textureUnit0);
      this.host.stateCache.invalidate();
    }
  }

  createNativeBloomDataTexture(): WebGLTexture {
    const texture = this.host.gl.createTexture();
    if (!texture) {
      throw new RenderDeviceError("Failed to allocate WebGL2 bloom lookup texture", "WEBGL_ALLOCATION_FAILED");
    }
    this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, texture);
    this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_MIN_FILTER, this.host.gl.NEAREST);
    this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_MAG_FILTER, this.host.gl.NEAREST);
    this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_WRAP_S, this.host.gl.CLAMP_TO_EDGE);
    this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_WRAP_T, this.host.gl.CLAMP_TO_EDGE);
    return texture;
  }

  ensureOutlineBlendLutTexture(options: NativeOutlineOptions): void {
    const combinedAlpha = options.opacity * (options.color[3] / 255);
    const key = `${options.color.join(",")}|${combinedAlpha}`;
    if (this.outlineBlendLutTexture && this.outlineBlendLutKey === key) return;

    const textureUnit0 = this.host.lifecycle.captureTextureUnit0();
    try {
      if (!this.outlineBlendLutTexture) {
        this.outlineBlendLutTexture = this.createNativeBloomDataTexture();
      }
      this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, this.outlineBlendLutTexture);
      this.host.gl.texImage2D(
        this.host.gl.TEXTURE_2D,
        0,
        this.host.gl.RGBA8,
        OUTLINE_BLEND_LUT_WIDTH,
        1,
        0,
        this.host.gl.RGBA,
        this.host.gl.UNSIGNED_BYTE,
        createOutlineBlendLut(options.color, combinedAlpha)
      );
      this.outlineBlendLutKey = key;
    } finally {
      this.host.lifecycle.restoreTextureUnit0(textureUnit0);
      this.host.stateCache.invalidate();
    }
  }

  ensureMotionBlurVelocityTexture(width: number, height: number, velocity: Float32Array): void {
    const textureUnit0 = this.host.lifecycle.captureTextureUnit0();
    try {
      if (!this.motionBlurVelocityTexture) {
        this.motionBlurVelocityTexture = this.createNativeBloomDataTexture();
      }
      this.motionBlurVelocitySize = { width, height };
      this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, this.motionBlurVelocityTexture);
      this.host.gl.texImage2D(
        this.host.gl.TEXTURE_2D,
        0,
        this.host.gl.RG32F,
        width,
        height,
        0,
        this.host.gl.RG,
        this.host.gl.FLOAT,
        velocity
      );
    } finally {
      this.host.lifecycle.restoreTextureUnit0(textureUnit0);
      this.host.stateCache.invalidate();
    }
  }

  ensureTaaHistoryTexture(width: number, height: number, history: Uint8Array): void {
    const textureUnit0 = this.host.lifecycle.captureTextureUnit0();
    try {
      if (!this.taaHistoryTexture) {
        this.taaHistoryTexture = this.createNativeBloomDataTexture();
      }
      this.taaHistorySize = { width, height };
      this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, this.taaHistoryTexture);
      this.host.gl.texImage2D(
        this.host.gl.TEXTURE_2D,
        0,
        this.host.gl.RGBA8,
        width,
        height,
        0,
        this.host.gl.RGBA,
        this.host.gl.UNSIGNED_BYTE,
        history
      );
    } finally {
      this.host.lifecycle.restoreTextureUnit0(textureUnit0);
      this.host.stateCache.invalidate();
    }
  }

  drawNativeLdrStage(
    sourceTexture: WebGLTexture,
    framebuffer: WebGLFramebuffer | null,
    width: number,
    height: number,
    vertexArray: WebGLVertexArrayObject,
    tonePass: LdrPostprocessPassDescriptor | undefined,
    colorPass: LdrPostprocessPassDescriptor | undefined,
    fxaaPass: LdrPostprocessPassDescriptor | undefined,
    toneMappingDefaults: Readonly<Record<string, unknown>> | undefined
  ): void {
    const toneOptions = { ...(toneMappingDefaults ?? {}), ...(tonePass?.options ?? {}) };
    const colorOptions = colorPass?.options ?? {};
    const fxaaOptions = fxaaPass?.options ?? {};
    const toneVignette = tonePass ? linearVignetteOption(toneOptions) : undefined;
    const toneOperator = toneMappingOperatorId(stringOption(toneOptions, "operator", "reinhard"), neutralToneCurve(this.host.device));
    // Legacy-chain grade extras (engine `legacyChainGradeFields`): the S10 linear grade and the `.cube` display LUT.
    const linearGrade = colorPass ? legacyLinearGradeOf(colorOptions) : undefined;
    const gradeLut = colorPass ? this.legacyGradeLutTexture(colorOptions) : null;
    const program = this.ensureLdrPostprocessProgram({
      toneMapping: Boolean(tonePass),
      vignette: toneVignette !== undefined,
      operator: toneOperator,
      inputSrgb: colorSpaceId(stringOption(toneOptions, "inputColorSpace", "linear")) === 1,
      outputSrgb: colorSpaceId(stringOption(toneOptions, "outputColorSpace", "linear")) === 1,
      grade: Boolean(colorPass),
      sharpening: Boolean(colorPass) && numberOption(colorOptions, "sharpening", 0) > 0,
      fxaa: Boolean(fxaaPass),
      ...(linearGrade ? { linearGrade: true } : {}),
      ...(gradeLut ? { lut: true } : {})
    });
    this.host.lifecycle.bindOutput(framebuffer, width, height);
    this.host.gl.useProgram(program);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    const gl = this.host.gl;
    let loc: WebGLUniformLocation | null;
    if ((loc = this.uniformLocation(program, "u_source")) !== null) gl.uniform1i(loc, 0);
    if ((loc = this.uniformLocation(program, "u_texelSize")) !== null) gl.uniform2f(loc, 1 / width, 1 / height);
    if ((loc = this.uniformLocation(program, "u_hasToneMapping")) !== null) gl.uniform1i(loc, tonePass ? 1 : 0);
    if ((loc = this.uniformLocation(program, "u_toneOperator")) !== null) gl.uniform1i(loc, toneOperator);
    if ((loc = this.uniformLocation(program, "u_inputColorSpace")) !== null) gl.uniform1i(loc, colorSpaceId(stringOption(toneOptions, "inputColorSpace", "linear")));
    if ((loc = this.uniformLocation(program, "u_outputColorSpace")) !== null) gl.uniform1i(loc, colorSpaceId(stringOption(toneOptions, "outputColorSpace", "linear")));
    if ((loc = this.uniformLocation(program, "u_deferMaterialOutput")) !== null) gl.uniform1i(loc, toneOptions.deferMaterialOutput ? 1 : 0);
    if ((loc = this.uniformLocation(program, "u_exposure")) !== null) gl.uniform1f(loc, numberOption(toneOptions, "exposure", 1));
    if ((loc = this.uniformLocation(program, "u_whitePoint")) !== null) gl.uniform1f(loc, Math.max(0.0001, numberOption(toneOptions, "whitePoint", 1)));
    if ((loc = this.uniformLocation(program, "u_gamma")) !== null) gl.uniform1f(loc, Math.max(0.0001, numberOption(toneOptions, "gamma", 2.2)));
    if ((loc = this.uniformLocation(program, "u_hasColorGrade")) !== null) gl.uniform1i(loc, colorPass ? 1 : 0);
    if ((loc = this.uniformLocation(program, "u_contrast")) !== null) gl.uniform1f(loc, numberOption(colorOptions, "contrast", 1));
    if ((loc = this.uniformLocation(program, "u_temperature")) !== null) gl.uniform1f(loc, numberOption(colorOptions, "temperature", 0));
    if ((loc = this.uniformLocation(program, "u_tint")) !== null) gl.uniform1f(loc, numberOption(colorOptions, "tint", 0));
    if ((loc = this.uniformLocation(program, "u_saturation")) !== null) gl.uniform1f(loc, numberOption(colorOptions, "saturation", 1));
    if ((loc = this.uniformLocation(program, "u_vibrance")) !== null) gl.uniform1f(loc, numberOption(colorOptions, "vibrance", 0));
    if ((loc = this.uniformLocation(program, "u_vignette")) !== null) gl.uniform1f(loc, numberOption(colorOptions, "vignette", 0));
    if ((loc = this.uniformLocation(program, "u_sharpening")) !== null) gl.uniform1f(loc, numberOption(colorOptions, "sharpening", 0));
    if (linearGrade) {
      const rows: ReadonlyArray<readonly [string, readonly [number, number, number]]> = [["u_lgWhiteBalance", linearGrade.whiteBalance], ["u_lgLift", linearGrade.lift],
        ["u_lgGamma", linearGrade.gamma], ["u_lgGain", linearGrade.gain], ["u_lgShadows", linearGrade.shadows], ["u_lgMidtones", linearGrade.midtones], ["u_lgHighlights", linearGrade.highlights]];
      for (const [name, value] of rows) if ((loc = this.uniformLocation(program, name)) !== null) gl.uniform3f(loc, value[0], value[1], value[2]);
    }
    if (gradeLut) {
      gl.activeTexture(gl.TEXTURE0 + 3);
      gl.bindTexture(gl.TEXTURE_3D, gradeLut.texture);
      gl.bindSampler(3, null);
      if ((loc = this.uniformLocation(program, "u_gradeLut")) !== null) gl.uniform1i(loc, 3);
      if ((loc = this.uniformLocation(program, "u_gradeLutBypass")) !== null) gl.uniform1f(loc, 1 - gradeLut.intensity);
    }
    if ((loc = this.uniformLocation(program, "u_hasFxaa")) !== null) gl.uniform1i(loc, fxaaPass ? 1 : 0);
    if ((loc = this.uniformLocation(program, "u_edgeThreshold")) !== null) gl.uniform1f(loc, numberOption(fxaaOptions, "edgeThreshold", 0.125));
    // `effects.antiAlias({ intensity })` scales the blend toward the neighbour average (1 = unchanged).
    if ((loc = this.uniformLocation(program, "u_subpixelBlend")) !== null) {
      const strength = antiAliasStrength(fxaaOptions.intensity);
      const blend = numberOption(fxaaOptions, "subpixelBlend", 0.75);
      gl.uniform1f(loc, strength === 1 ? blend : blend * strength);
    }
    if (toneVignette) {
      if ((loc = this.uniformLocation(program, "u_vignetteIntensity")) !== null) gl.uniform1f(loc, toneVignette.intensity);
      if ((loc = this.uniformLocation(program, "u_vignetteSmoothness")) !== null) gl.uniform1f(loc, toneVignette.smoothness);
      if ((loc = this.uniformLocation(program, "u_vignetteRoundness")) !== null) gl.uniform1f(loc, toneVignette.roundness);
      if ((loc = this.uniformLocation(program, "u_vignetteColor")) !== null) gl.uniform3f(loc, toneVignette.color[0], toneVignette.color[1], toneVignette.color[2]);
    }
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    if (gradeLut) {
      // Leave unit 3 clean for later passes that declare only 2-D samplers there.
      gl.activeTexture(gl.TEXTURE0 + 3);
      gl.bindTexture(gl.TEXTURE_3D, null);
      gl.activeTexture(gl.TEXTURE0);
    }
  }

  executeNativeBloomPasses(
    sourceTexture: WebGLTexture,
    resources: WebGL2BloomPingPongResources,
    options: NativeBloomOptions,
    vertexArray: WebGLVertexArrayObject,
    hdr: boolean,
    destination?: WebGL2RenderTarget
  ): WebGLTexture {
    const brightLut = this.bloomBrightLutTexture;
    const compositeLut = this.bloomCompositeLutTexture;
    if (!hdr && (!brightLut || !compositeLut)) {
      throw new RenderDeviceError("WebGL2 bloom lookup textures were not initialized", "WEBGL_ALLOCATION_FAILED");
    }
    const [textureA, textureB] = resources.textures;
    const [framebufferA, framebufferB] = resources.framebuffers;

    const signal = this.selectiveBloomSignal(options);
    const brightProgram = signal ? this.ensureBloomBrightExtractSelectiveProgram() : this.ensureBloomBrightExtractProgram();
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, framebufferA);
    this.host.gl.viewport(0, 0, resources.width, resources.height);
    this.host.gl.useProgram(brightProgram);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    this.bindFullscreenLutTexture(1, brightLut);
    if (signal) this.bindFullscreenTexture(2, signal);
    this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_source"), 0);
    this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_brightLut"), 1);
    if (signal) this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_bloomWeights"), 2);
    this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_hdr"), hdr ? 1 : 0);
    this.host.gl.uniform1f(this.uniformLocation(brightProgram, "u_threshold"), options.threshold);
    this.host.gl.uniform1f(this.uniformLocation(brightProgram, "u_softKnee"), options.softKnee);
    this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_excess"), options.excess === true ? 1 : 0);
    this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_bloomSelective"), signal ? 1 : 0);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);

    const blurProgram = this.ensureBloomBlurProgram();
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, framebufferB);
    this.host.gl.useProgram(blurProgram);
    this.bindFullscreenTexture(0, textureA);
    this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_source"), 0);
    this.host.gl.uniform2i(this.uniformLocation(blurProgram, "u_size"), resources.width, resources.height);
    this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_radius"), options.radius);
    this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_horizontal"), 1);
    this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_hdr"), hdr ? 1 : 0);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);

    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, framebufferA);
    this.bindFullscreenTexture(0, textureB);
    this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_horizontal"), 0);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);

    const compositeProgram = this.ensureBloomCompositeProgram();
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, destination?.framebuffer ?? framebufferB);
    this.host.gl.useProgram(compositeProgram);
    this.bindFullscreenTexture(0, sourceTexture);
    this.bindFullscreenTexture(1, textureA);
    this.bindFullscreenLutTexture(2, compositeLut);
    this.host.gl.uniform1i(this.uniformLocation(compositeProgram, "u_source"), 0);
    this.host.gl.uniform1i(this.uniformLocation(compositeProgram, "u_blurred"), 1);
    this.host.gl.uniform1i(this.uniformLocation(compositeProgram, "u_compositeLut"), 2);
    this.host.gl.uniform1i(this.uniformLocation(compositeProgram, "u_hdr"), hdr ? 1 : 0);
    this.host.gl.uniform1f(this.uniformLocation(compositeProgram, "u_intensity"), options.intensity);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    return destination ? destination.colorHandle : textureB;
  }

  executeNativeBloomPyramidPasses(
    sourceTexture: WebGLTexture,
    sourceWidth: number,
    sourceHeight: number,
    resources: WebGL2BloomPyramidResources,
    fullResStaging: {
      textureA: WebGLTexture;
      framebufferA: WebGLFramebuffer;
      textureB: WebGLTexture;
      framebufferB: WebGLFramebuffer;
    } | undefined,
    options: NativeBloomOptions,
    vertexArray: WebGLVertexArrayObject,
    hdr: boolean,
    compact = false
  ): WebGLTexture {
    const plan = resources.plan;
    const mipCount = plan.mips.length;
    // Flag-on (§6.6): fixed widening kernels + spread-weighted mips; flag-off
    // keeps the radius-scaled kernels and the legacy preset weights.
    const v2Response = options.excess === true ? resolveBloomPyramidV2Response(plan, options.spread ?? 0.7) : undefined;
    const blurRadii = v2Response ? v2Response.blurRadii : resolveBloomPyramidBlurRadii(plan, options.radius);
    const downsampleProgram = this.ensureBloomDownsampleProgram();
    const brightProgram = this.ensureBloomBrightExtractProgram();
    const blurProgram = this.ensureBloomBlurProgram();
    const accumulateProgram = this.ensureBloomAccumulateProgram();
    const brightLut = this.bloomBrightLutTexture;
    // Verified selective frames only; ordinary bloom keeps the programs and bindings above.
    const signal = this.selectiveBloomSignal(options);

    const mipTexture = (level: number, slot: 0 | 1): WebGLTexture => resources.textures[level * 2 + slot]!;
    const mipFramebuffer = (level: number, slot: 0 | 1): WebGLFramebuffer => resources.framebuffers[level * 2 + slot]!;
    const mipSize = (level: number): { width: number; height: number } => plan.mips[level]!;
    // Pass fusion (hdr-msaa path under quality auto/cinematic; `production` never sets the device flag): small mips blur in one
    // 2-D pass, the mip sum is one pass, and the final full-resolution upsample is folded into the composite.
    const fused = hdr && this.host.device.bloomFusedPasses === true && mipCount <= BLOOM_FUSED_MAX_MIPS;
    const fusion = this.host.device.bloomFusion;
    const fuseAccumulate = fused && fusion.accumulate;
    // On multi-effect HDR frames fold the box filter into the first blur of each mip.
    // Keep the selected blur mode and bound extra texture reads (odd sources need more taps).
    const foldBoxes = compact && fuseAccumulate && fusion.extract && !!v2Response && !signal;
    this.lastPyramidFused = fuseAccumulate;
    // Every level settles in slot 0 after the two-pass vertical blur; a single-pass 2-D blur settles in slot 1.
    const settledSlot: (0 | 1)[] = [];
    const blurredSlot = (level: number): 0 | 1 => settledSlot[level] ?? 0;
    const blur2dProgram = fused && fusion.blur2dFromLevel < mipCount ? this.ensureBloomBlur2dProgram() : null;

    const drawDownsample = (
      fromTexture: WebGLTexture,
      fromWidth: number,
      fromHeight: number,
      toFramebuffer: WebGLFramebuffer,
      toWidth: number,
      toHeight: number
    ): void => {
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, toFramebuffer);
      this.host.gl.viewport(0, 0, toWidth, toHeight);
      this.host.gl.useProgram(downsampleProgram);
      this.host.gl.bindVertexArray(vertexArray);
      this.bindFullscreenTexture(0, fromTexture);
      this.host.gl.uniform1i(this.uniformLocation(downsampleProgram, "u_source"), 0);
      this.host.gl.uniform2f(
        this.uniformLocation(downsampleProgram, "u_texelSize"),
        1 / fromWidth,
        1 / fromHeight
      );
      this.host.gl.uniform2f(
        this.uniformLocation(downsampleProgram, "u_targetSize"),
        toWidth,
        toHeight
      );
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    };

    const drawBrightExtract = (fromTexture: WebGLTexture, toFramebuffer: WebGLFramebuffer, size: { width: number; height: number }): void => {
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, toFramebuffer);
      this.host.gl.viewport(0, 0, size.width, size.height);
      this.host.gl.useProgram(brightProgram);
      this.host.gl.bindVertexArray(vertexArray);
      this.bindFullscreenTexture(0, fromTexture);
      this.bindFullscreenLutTexture(1, brightLut);
      this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_source"), 0);
      this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_brightLut"), 1);
      this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_hdr"), hdr ? 1 : 0);
      this.host.gl.uniform1f(this.uniformLocation(brightProgram, "u_threshold"), options.threshold);
      this.host.gl.uniform1f(this.uniformLocation(brightProgram, "u_softKnee"), options.softKnee);
      this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_excess"), options.excess === true ? 1 : 0);
      this.host.gl.uniform1i(this.uniformLocation(brightProgram, "u_bloomSelective"), options.selective === true ? 1 : 0);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    };

    const drawSeparableBlur = (
      readTexture: WebGLTexture,
      tmpTexture: WebGLTexture,
      tmpFramebuffer: WebGLFramebuffer,
      outFramebuffer: WebGLFramebuffer,
      size: { width: number; height: number },
      radius: number,
      horizontalDone = false
    ): void => {
      // Horizontal into the temp target, vertical back into the output target.
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, tmpFramebuffer);
      this.host.gl.viewport(0, 0, size.width, size.height);
      this.host.gl.useProgram(blurProgram);
      this.host.gl.bindVertexArray(vertexArray);
      this.bindFullscreenTexture(0, readTexture);
      this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_source"), 0);
      this.host.gl.uniform2i(this.uniformLocation(blurProgram, "u_size"), size.width, size.height);
      this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_radius"), radius);
      this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_hdr"), hdr ? 1 : 0);
      if (!horizontalDone) {
        this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_horizontal"), 1);
        this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
      }
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, outFramebuffer);
      this.bindFullscreenTexture(0, tmpTexture);
      this.host.gl.uniform1i(this.uniformLocation(blurProgram, "u_horizontal"), 0);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    };

    // Blur one mip that was just downsampled into slot 0. Two passes (H into slot 1, V back into slot 0) normally; a single
    // 2-D pass (slot 0 into slot 1) when fusion is on and the tap count stays under the budget.
    const blurLevel = (level: number, size: { width: number; height: number }, radius: number, input = mipTexture(level, 0)): void => {
      if (blur2dProgram && bloomLevelBlursIn2d(fusion, level, size, radius)) {
        this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, mipFramebuffer(level, 1));
        this.host.gl.viewport(0, 0, size.width, size.height);
        this.host.gl.useProgram(blur2dProgram);
        this.host.gl.bindVertexArray(vertexArray);
        this.bindFullscreenTexture(0, input);
        this.host.gl.uniform1i(this.uniformLocation(blur2dProgram, "u_source"), 0);
        this.host.gl.uniform2i(this.uniformLocation(blur2dProgram, "u_size"), size.width, size.height);
        this.host.gl.uniform1i(this.uniformLocation(blur2dProgram, "u_radius"), radius);
        this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
        settledSlot[level] = 1;
        return;
      }
      drawSeparableBlur(input, mipTexture(level, 1), mipFramebuffer(level, 1), mipFramebuffer(level, 0), size, radius);
      settledSlot[level] = 0;
    };

    // Extract highlights at the source resolution before the first downsample.
    // Downsampling the complete scene first averaged narrow emissive sources
    // below the authored threshold, so balanced/cinematic bloom could execute
    // all native passes yet remain pixel-identical to disabled output.
    // Level 0 downsamples the extracted highlight field, then blurs H into
    // slot 1 and V back into slot 0. The result therefore settles in slot 0.
    const level0 = mipSize(0);
    // Extract + level-0 downsample in one pass when the source is exactly 2:1: each destination texel averages the four
    // source texels the unfused box downsample reads (its taps land on texel centres), extracting each first, so the
    // result matches the two-pass chain without the full-resolution extract target or its pass.
    const extractFolded = fused && fusion.extract && level0.width * 2 === sourceWidth && level0.height * 2 === sourceHeight;
    // Each prefilter sample extracts four HDR texels before averaging. Keep this fold
    // to small targets, where recomputing the box stays within the per-mip tap budget.
    const preblur = foldBoxes && extractFolded && fusion.blur2dFromLevel > 0 &&
      level0.width * level0.height * 4 * (2 * blurRadii[0]! + 1) <= BLOOM_FUSED_BLUR_TAP_BUDGET;
    if (extractFolded) {
      const prefilter = signal ? this.ensureBloomPrefilterDownsampleSelectiveProgram() : this.ensureBloomPrefilterDownsampleProgram();
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, mipFramebuffer(0, preblur ? 1 : 0));
      this.host.gl.viewport(0, 0, level0.width, level0.height);
      this.host.gl.useProgram(prefilter);
      this.host.gl.bindVertexArray(vertexArray);
      this.bindFullscreenTexture(0, sourceTexture);
      if (signal) this.bindFullscreenTexture(2, signal);
      this.host.gl.uniform1i(this.uniformLocation(prefilter, "u_source"), 0);
      if (signal) this.host.gl.uniform1i(this.uniformLocation(prefilter, "u_bloomWeights"), 2);
      else this.host.gl.uniform1i(this.uniformLocation(prefilter, "u_preblurRadius"), preblur ? blurRadii[0]! : 0);
      this.host.gl.uniform1f(this.uniformLocation(prefilter, "u_threshold"), options.threshold);
      this.host.gl.uniform1f(this.uniformLocation(prefilter, "u_softKnee"), options.softKnee);
      this.host.gl.uniform1i(this.uniformLocation(prefilter, "u_excess"), options.excess === true ? 1 : 0);
      this.host.gl.uniform1i(this.uniformLocation(prefilter, "u_bloomSelective"), signal ? 1 : 0);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    } else {
      if (!fullResStaging) {
        throw new Error("Unfused bloom pyramid extract requires full-resolution staging resources");
      }
      const extractProgram = signal ? this.ensureBloomBrightExtractSelectiveProgram() : brightProgram;
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, fullResStaging.framebufferA);
      this.host.gl.viewport(0, 0, sourceWidth, sourceHeight);
      this.host.gl.useProgram(extractProgram);
      this.host.gl.bindVertexArray(vertexArray);
      this.bindFullscreenTexture(0, sourceTexture);
      this.bindFullscreenLutTexture(1, brightLut);
      if (signal) this.bindFullscreenTexture(2, signal);
      this.host.gl.uniform1i(this.uniformLocation(extractProgram, "u_source"), 0);
      this.host.gl.uniform1i(this.uniformLocation(extractProgram, "u_brightLut"), 1);
      if (signal) this.host.gl.uniform1i(this.uniformLocation(extractProgram, "u_bloomWeights"), 2);
      this.host.gl.uniform1i(this.uniformLocation(extractProgram, "u_hdr"), hdr ? 1 : 0);
      this.host.gl.uniform1f(this.uniformLocation(extractProgram, "u_threshold"), options.threshold);
      this.host.gl.uniform1f(this.uniformLocation(extractProgram, "u_softKnee"), options.softKnee);
      this.host.gl.uniform1i(this.uniformLocation(extractProgram, "u_excess"), options.excess === true ? 1 : 0);
      this.host.gl.uniform1i(this.uniformLocation(extractProgram, "u_bloomSelective"), signal ? 1 : 0);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
      drawDownsample(fullResStaging.textureA, sourceWidth, sourceHeight, mipFramebuffer(0, 0), level0.width, level0.height);
    }
    if (preblur) {
      drawSeparableBlur(mipTexture(0, 0), mipTexture(0, 1), mipFramebuffer(0, 1), mipFramebuffer(0, 0), level0, blurRadii[0]!, true);
    } else {
      blurLevel(0, level0, blurRadii[0]!);
    }

    for (let level = 1; level < mipCount; level += 1) {
      const size = mipSize(level);
      const previous = mipSize(level - 1);
      const input = mipTexture(level - 1, blurredSlot(level - 1));
      const radius = blurRadii[level]!;
      const width = 2 * radius + 1;
      const boxSamples = (1 + previous.width % 2) * (1 + previous.height % 2);
      const blurSamples = bloomLevelBlursIn2d(fusion, level, size, radius) ? width * width : width;
      if (foldBoxes && boxSamples * blurSamples * size.width * size.height <= BLOOM_FUSED_BLUR_TAP_BUDGET) {
        blurLevel(level, size, radius, input);
      } else {
        drawDownsample(input, previous.width, previous.height, mipFramebuffer(level, 0), size.width, size.height);
        blurLevel(level, size, radius);
      }
    }

    if (fuseAccumulate) {
      // Weighted mip sum in one pass (smallest to largest, as the sequential passes accumulate), left at level-0 size.
      const fusedWeights = v2Response ? v2Response.weights : plan.weights;
      const fusedProgram = this.ensureBloomFusedAccumulateProgram();
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, resources.accumulatorFramebufferA);
      this.host.gl.viewport(0, 0, level0.width, level0.height);
      this.host.gl.useProgram(fusedProgram);
      this.host.gl.bindVertexArray(vertexArray);
      const weightValues = new Float32Array(5);
      for (let level = 0; level < 5; level += 1) {
        // Unused samplers still need a valid texture; bind mip 0 so no unit is left pointing at the target.
        const bound = level < mipCount ? level : 0;
        this.bindFullscreenTexture(level, mipTexture(bound, blurredSlot(bound)));
        this.host.gl.uniform1i(this.uniformLocation(fusedProgram, `u_mip${level}`), level);
        weightValues[level] = level < mipCount ? fusedWeights[level]! : 0;
      }
      this.host.gl.uniform1fv(this.uniformLocation(fusedProgram, "u_weights"), weightValues);
      this.host.gl.uniform1i(this.uniformLocation(fusedProgram, "u_count"), mipCount);
      this.host.gl.uniform2f(this.uniformLocation(fusedProgram, "u_targetSize"), level0.width, level0.height);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
      return resources.accumulatorTextureA;
    }

    // Accumulate smallest-to-largest, ping-ponging between the two
    // accumulators (a pass must never sample its own bound target).
    const weights = v2Response ? v2Response.weights : plan.weights;
    let readAccumulator = { texture: resources.accumulatorTextureA, framebuffer: resources.accumulatorFramebufferA };
    let writeAccumulator = { texture: resources.accumulatorTextureB, framebuffer: resources.accumulatorFramebufferB };
    // Clear both accumulators; the seed reads the cleared sibling, never the
    // bound target (feedback loop).
    for (const acc of [readAccumulator, writeAccumulator]) {
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, acc.framebuffer);
      this.host.gl.viewport(0, 0, level0.width, level0.height);
      this.host.gl.clearColor(0, 0, 0, 0);
      this.host.gl.clear(this.host.gl.COLOR_BUFFER_BIT);
    }
    // Seed: smallest mip onto the cleared sibling accumulator.
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, writeAccumulator.framebuffer);
    this.host.gl.viewport(0, 0, level0.width, level0.height);
    this.host.gl.useProgram(accumulateProgram);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, readAccumulator.texture);
    this.bindFullscreenTexture(1, mipTexture(mipCount - 1, blurredSlot(mipCount - 1)));
    this.host.gl.uniform1i(this.uniformLocation(accumulateProgram, "u_base"), 0);
    this.host.gl.uniform1i(this.uniformLocation(accumulateProgram, "u_bloom"), 1);
    this.host.gl.uniform1f(this.uniformLocation(accumulateProgram, "u_weight"), weights[mipCount - 1]!);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    for (let level = mipCount - 2; level >= 0; level -= 1) {
      const nextRead = writeAccumulator;
      const nextWrite = readAccumulator;
      readAccumulator = nextRead;
      writeAccumulator = nextWrite;
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, writeAccumulator.framebuffer);
      this.host.gl.viewport(0, 0, level0.width, level0.height);
      this.host.gl.useProgram(accumulateProgram);
      this.host.gl.bindVertexArray(vertexArray);
      this.bindFullscreenTexture(0, readAccumulator.texture);
      this.bindFullscreenTexture(1, mipTexture(level, blurredSlot(level)));
      this.host.gl.uniform1i(this.uniformLocation(accumulateProgram, "u_base"), 0);
      this.host.gl.uniform1i(this.uniformLocation(accumulateProgram, "u_bloom"), 1);
      this.host.gl.uniform1f(this.uniformLocation(accumulateProgram, "u_weight"), weights[level]!);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    }
    // Upsample the weighted sum onto full-resolution staging target A, using
    // the cleared staging target B as the zero base (never sample A while
    // rendering into it).
    if (!fullResStaging) {
      throw new Error("Unfused bloom pyramid accumulate requires full-resolution staging resources");
    }
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, fullResStaging.framebufferB);
    this.host.gl.viewport(0, 0, sourceWidth, sourceHeight);
    this.host.gl.clearColor(0, 0, 0, 0);
    this.host.gl.clear(this.host.gl.COLOR_BUFFER_BIT);
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, fullResStaging.framebufferA);
    this.host.gl.viewport(0, 0, sourceWidth, sourceHeight);
    this.host.gl.useProgram(accumulateProgram);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, fullResStaging.textureB);
    this.bindFullscreenTexture(1, writeAccumulator.texture);
    this.host.gl.uniform1i(this.uniformLocation(accumulateProgram, "u_base"), 0);
    this.host.gl.uniform1i(this.uniformLocation(accumulateProgram, "u_bloom"), 1);
    this.host.gl.uniform1f(this.uniformLocation(accumulateProgram, "u_weight"), 1);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    return fullResStaging.textureA;
  }

  executeNativeOutlinePasses(
    sourceTexture: WebGLTexture,
    resources: WebGL2BloomPingPongResources,
    options: NativeOutlineOptions,
    vertexArray: WebGLVertexArrayObject,
    targetIndex: 0 | 1
  ): WebGLTexture {
    const blendLut = this.outlineBlendLutTexture;
    if (!blendLut) {
      throw new RenderDeviceError("WebGL2 outline lookup texture was not initialized", "WEBGL_ALLOCATION_FAILED");
    }
    const program = this.ensureOutlineProgram();
    const targetTexture = resources.textures[targetIndex];
    const targetFramebuffer = resources.framebuffers[targetIndex];
    const bound = createOutlineGradientBound(options.threshold);
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, targetFramebuffer);
    this.host.gl.viewport(0, 0, resources.width, resources.height);
    this.host.gl.useProgram(program);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    this.bindFullscreenTexture(1, blendLut);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_source"), 0);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_blendLut"), 1);
    this.host.gl.uniform2i(this.uniformLocation(program, "u_size"), resources.width, resources.height);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_width"), options.width);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_boundHigh"), bound.highWord);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_boundLow"), bound.lowWord);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    return targetTexture;
  }

  /**
   * Depth-reading post kernels (SSAO, SSR, depth of field) decode the frame's
   * depth buffer in the device's active convention: reversed depth stores the
   * far plane at 0, and a zero-to-one (clip control) projection stores clip z
   * directly. Standard frames bind 0/0, the kernels' historical arithmetic.
   */
  private bindDepthConvention(program: WebGLProgram): void {
    const uniforms = legacyPostDepthUniforms(this.host.device.getDepthConvention?.());
    // Not every kernel declares both (SSAO and depth of field only flip reversed samples).
    const reversed = this.uniformLocation(program, "u_depthReversed");
    if (reversed) this.host.gl.uniform1i(reversed, uniforms.reversed);
    const zeroToOne = this.uniformLocation(program, "u_depthZeroToOne");
    if (zeroToOne) this.host.gl.uniform1i(zeroToOne, uniforms.zeroToOne);
  }

  executeNativeSsaoPass(
    sourceTexture: WebGLTexture,
    depthTexture: WebGLTexture,
    resources: WebGL2BloomPingPongResources,
    options: NativeSsaoOptions,
    vertexArray: WebGLVertexArrayObject,
    targetIndex: 0 | 1
  ): WebGLTexture {
    const program = this.ensureSsaoProgram();
    const targetTexture = resources.textures[targetIndex];
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, resources.framebuffers[targetIndex]);
    this.host.gl.viewport(0, 0, resources.width, resources.height);
    this.host.gl.useProgram(program);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    this.bindFullscreenTexture(1, depthTexture);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_source"), 0);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_depth"), 1);
    this.host.gl.uniform2i(this.uniformLocation(program, "u_size"), resources.width, resources.height);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_radius"), options.radius);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_intensity"), options.intensity);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_bias"), options.bias);
    this.bindDepthConvention(program);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    return targetTexture;
  }

  executeNativeSsrPass(
    sourceTexture: WebGLTexture,
    depthTexture: WebGLTexture,
    resources: WebGL2BloomPingPongResources,
    options: NativeSsrOptions,
    vertexArray: WebGLVertexArrayObject,
    targetIndex: 0 | 1,
    depthRange: { readonly near: number; readonly far: number }
  ): WebGLTexture {
    const targetTexture = resources.textures[targetIndex];
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, resources.framebuffers[targetIndex]);
    this.drawSsrKernel(sourceTexture, depthTexture, resources.width, resources.height, options, vertexArray, depthRange);
    return targetTexture;
  }

  drawSsrKernel(sourceTexture: WebGLTexture, depthTexture: WebGLTexture, width: number, height: number,
    options: NativeSsrOptions, vertexArray: WebGLVertexArrayObject, depthRange: { readonly near: number; readonly far: number }): void {
    const program = this.ensureSsrProgram();
    this.host.gl.viewport(0, 0, width, height);
    this.host.gl.useProgram(program);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    this.bindFullscreenTexture(1, depthTexture);
    this.bindFullscreenTexture(2, options.normalMask ?? sourceTexture);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_source"), 0);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_depth"), 1);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_normalMask"), 2);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_hasNormalMask"), options.normalMask ? 1 : 0);
    this.host.gl.uniform2i(this.uniformLocation(program, "u_size"), width, height);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_intensity"), options.intensity);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_maxDistance"), options.maxDistance);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_maxSteps"), options.maxSteps ?? 32);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_thickness"), options.thickness ?? 0.2);
    if (options.projection && options.inverseProjection) {
      this.host.gl.uniformMatrix4fv(this.uniformLocation(program, "u_projection"), false, options.projection);
      this.host.gl.uniformMatrix4fv(this.uniformLocation(program, "u_inverseProjection"), false, options.inverseProjection);
    }
    this.host.gl.uniform1f(this.uniformLocation(program, "u_depthNear"), depthRange.near);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_depthFar"), depthRange.far);
    this.bindDepthConvention(program);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
  }

  executeNativeDepthOfFieldPass(
    sourceTexture: WebGLTexture,
    depthTexture: WebGLTexture,
    resources: WebGL2BloomPingPongResources,
    options: NativeDepthOfFieldOptions,
    vertexArray: WebGLVertexArrayObject,
    targetIndex: 0 | 1,
    depthRange: { readonly near: number; readonly far: number }
  ): WebGLTexture {
    const program = this.ensureDepthOfFieldProgram();
    const targetTexture = resources.textures[targetIndex];
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, resources.framebuffers[targetIndex]);
    this.host.gl.viewport(0, 0, resources.width, resources.height);
    this.host.gl.useProgram(program);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    this.bindFullscreenTexture(1, depthTexture);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_source"), 0);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_depth"), 1);
    this.host.gl.uniform2i(this.uniformLocation(program, "u_size"), resources.width, resources.height);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_focusDepth"), options.focusDepth);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_focusRange"), options.focusRange);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_maxRadius"), options.maxRadius);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_depthNear"), depthRange.near);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_depthFar"), depthRange.far);
    this.bindDepthConvention(program);
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    return targetTexture;
  }

  executeNativeMotionBlurPass(
    sourceTexture: WebGLTexture,
    resources: WebGL2BloomPingPongResources,
    options: NativeMotionBlurOptions,
    vertexArray: WebGLVertexArrayObject,
    targetIndex: 0 | 1
  ): WebGLTexture {
    const velocityTexture = options.temporal ? this.requireTemporalTarget(options.temporal.velocity, resources.width, resources.height).colorHandle : this.motionBlurVelocityTexture;
    if (!velocityTexture) {
      throw new RenderDeviceError("WebGL2 motion-blur velocity texture was not initialized", "WEBGL_ALLOCATION_FAILED");
    }
    const program = this.ensureMotionBlurProgram();
    const targetTexture = resources.textures[targetIndex];
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, resources.framebuffers[targetIndex]);
    this.host.gl.viewport(0, 0, resources.width, resources.height);
    this.host.gl.useProgram(program);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    this.bindFullscreenTexture(1, velocityTexture);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_source"), 0);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_velocity"), 1);
    this.host.gl.uniform2i(this.uniformLocation(program, "u_size"), resources.width, resources.height);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_samples"), options.samples);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_scale"), options.scale);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_velocityUv"), options.temporal ? 1 : 0);
    if (options.temporal) { this.host.counters.nativeTemporalPasses++; this.host.counters.nativeTemporalBindings++; }
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    return targetTexture;
  }

  executeNativeTaaPass(
    sourceTexture: WebGLTexture,
    resources: WebGL2BloomPingPongResources,
    options: NativeTaaOptions,
    vertexArray: WebGLVertexArrayObject,
    targetIndex: 0 | 1
  ): WebGLTexture {
    const temporal = options.temporal;
    const historyTarget = temporal ? this.requireTemporalTarget(temporal.history, resources.width, resources.height) : undefined;
    const historyTexture = historyTarget?.colorHandle ?? this.taaHistoryTexture;
    if (!historyTexture) {
      throw new RenderDeviceError("WebGL2 TAA history texture was not initialized", "WEBGL_ALLOCATION_FAILED");
    }
    const accumulationProgram = this.ensureTaaProgram();
    const targetTexture = resources.textures[targetIndex];
    this.host.gl.viewport(0, 0, resources.width, resources.height);
    this.host.gl.useProgram(accumulationProgram);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    this.bindFullscreenTexture(1, historyTexture);
    this.host.gl.uniform1i(this.uniformLocation(accumulationProgram, "u_source"), 0);
    this.host.gl.uniform1i(this.uniformLocation(accumulationProgram, "u_history"), 1);
    this.host.gl.uniform1f(this.uniformLocation(accumulationProgram, "u_blend"), temporal && !temporal.historyValid ? 0 : temporalAccumulationWeight(options.blend, temporal?.historyFrames));
    this.host.gl.uniform1i(this.uniformLocation(accumulationProgram, "u_temporal"), temporal ? 1 : 0);
    if (temporal) {
      const velocity = this.requireTemporalTarget(temporal.velocity, resources.width, resources.height);
      const destination = this.requireTemporalTarget(temporal.historyOutput, resources.width, resources.height);
      if (destination === historyTarget || destination === velocity || historyTarget === velocity) throw new RenderDeviceError("Temporal targets must not alias", "TEMPORAL_TARGET_ALIAS");
      this.bindFullscreenTexture(2, velocity.colorHandle);
      this.host.gl.uniform1i(this.uniformLocation(accumulationProgram, "u_velocity"), 2);
      // Resolve exactly once into the next history target. Presentation reads
      // this immutable result through a separate program, so display tuning
      // cannot alter the accumulated history shader or its stored bytes.
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, destination.framebuffer);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);

      const presentationProgram = this.ensureTaaPresentationProgram();
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, resources.framebuffers[targetIndex]);
      this.host.gl.useProgram(presentationProgram);
      this.bindFullscreenTexture(0, sourceTexture);
      this.bindFullscreenTexture(1, destination.colorHandle);
      this.host.gl.uniform1i(this.uniformLocation(presentationProgram, "u_source"), 0);
      this.host.gl.uniform1i(this.uniformLocation(presentationProgram, "u_accumulated"), 1);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
      this.host.counters.nativeTemporalPasses++; this.host.counters.nativeTemporalBindings += 3;
    } else {
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, resources.framebuffers[targetIndex]);
      this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
    }
    return targetTexture;
  }

  requireTemporalTarget(target: RenderTarget, width: number, height: number): WebGL2RenderTarget {
    if (!(target instanceof WebGL2RenderTarget) || !this.host.renderTargets.has(target) || target.disposed || target.width !== width || target.height !== height || target.colorTexture.format !== "rgba16f") throw new RenderDeviceError("Temporal input must be a live same-device same-size RGBA16F target", "TEMPORAL_TARGET_INVALID");
    return target;
  }

  bindFullscreenTexture(unit: number, texture: WebGLTexture): void {
    this.host.gl.activeTexture(this.host.gl.TEXTURE0 + unit);
    this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, texture);
    this.host.gl.bindSampler(unit, null);
  }

  /**
   * Binds a bloom lookup texture, or the 1x1 RGBA8 fallback when it does not exist (HDR sources never build the LDR
   * LUTs). The program still declares the sampler, and WebGL validates every active sampler at draw time whether or not
   * the shader branch reads it: leaving the unit unbound kept whatever an earlier pass left there (after a resize, a
   * depth texture with a compare sampler), and the draw failed with GL_INVALID_OPERATION ("texture format / sampler type
   * mismatch"), surfacing as WEBGL_LDR_POSTPROCESS_FAILED 0x502 and stopping the frame loop.
   */
  bindFullscreenLutTexture(unit: number, texture: WebGLTexture | null): void {
    this.bindFullscreenTexture(unit, texture ?? this.host.textureRegistry.getFallbackTextureHandle());
  }

  /**
   * The separate selective-bloom signal for a normalized, renderer-verified
   * frame (`normalizeNativeBloomOptions` keeps `selective` only with a live
   * signal texture); `null` keeps the ordinary programs and bindings.
   */
  private selectiveBloomSignal(options: NativeBloomOptions): WebGLTexture | null {
    if (options.selective !== true || !options.signalTexture || options.signalTexture.disposed) return null;
    return this.host.textureRegistry.getTextureHandle(options.signalTexture);
  }

  disposeBloomPingPongResources(): void {
    if (!this.bloomPingPongResources) return;
    for (const texture of this.bloomPingPongResources.textures) this.host.gl.deleteTexture(texture);
    for (const framebuffer of this.bloomPingPongResources.framebuffers) this.host.gl.deleteFramebuffer(framebuffer);
    this.bloomPingPongResources = null;
  }

  getBloomDiagnostics(): WebGL2BloomDiagnostics | null {
    return this.lastBloomDiagnostics;
  }

  recordBloomDiagnostics(
    options: NativeBloomOptions,
    sourceWidth: number,
    sourceHeight: number,
    hdr: boolean,
    mipCount: number
  ): void {
    const plan = resolveBloomPyramidPlan(sourceWidth, sourceHeight, options.quality, hdr);
    const pingPongBytes = sourceWidth * sourceHeight * 4 * (hdr ? 2 : 1) * 2;
    const bytesPerChannel = plan.halfFloat ? 2 : 1;
    const level0 = plan.mips[0]!;
    const accumulatorBytes = level0.width * level0.height * 4 * bytesPerChannel;
    this.lastBloomDiagnostics = {
      quality: options.quality,
      mipCount,
      targetCount: options.quality === "performance" ? 2 : plan.mips.length * 2 + 1,
      targetBytes: (options.quality === "performance" ? pingPongBytes : plan.targetBytes + accumulatorBytes + pingPongBytes),
      compositeGain: options.intensity * nativeBloomResponseGain(plan, options),
      threshold: options.threshold,
      intensity: options.intensity,
      softKnee: options.softKnee,
      shoulder: options.shoulder,
      halfFloat: hdr || plan.halfFloat,
    };
  }

  describeGpuTargetInventory(liveRenderTargets: readonly WebGL2RenderTarget[]): GpuTargetInventoryEntry[] {
    // Layer views share their parent's texture and framebuffer storage.
    let layerViews: Set<RenderTarget> | undefined;
    for (const target of liveRenderTargets) {
      if (!target.layerTargets?.length) continue;
      layerViews ??= new Set();
      for (const layer of target.layerTargets) layerViews.add(layer);
    }
    const entries: GpuTargetInventoryEntry[] = [];
    for (const target of liveRenderTargets) {
      if (layerViews?.has(target)) continue;
      const colors = target.depthOnly ? [] : target.colorTextures ?? [target.colorTexture];
      const sampledColorBytes = colors.reduce((sum, texture) => sum + texture.byteLength, 0);
      const sampledDepthBytes = target.depthTexture?.byteLength ?? 0;
      // Multisampled targets use renderbuffers in addition to the sampled
      // resolve textures. These estimates describe allocated pixel storage;
      // sampled-texture budget accounting remains separate.
      const multisampleColorBytes = target.multisampleColorHandle ? sampledColorBytes * target.sampleCount : 0;
      const depthRenderbufferBytes = target.depthHandle ? target.width * target.height * 4 * target.sampleCount : 0;
      entries.push({
        label: target.label,
        kind: "render-target" as const,
        bytes: sampledColorBytes + sampledDepthBytes + multisampleColorBytes + depthRenderbufferBytes,
        owner: resolveGpuTargetOwner(target.label)
      });
    }
    const pyramid = this.bloomPyramidResources;
    if (pyramid) {
      const bytesPerPixel = pyramid.hdr ? 8 : 4;
      pyramid.plan.mips.forEach((mip, index) => {
        for (const side of ["a", "b"] as const) {
          entries.push({
            label: `bloom-pyramid-mip${index}${side}`,
            kind: "pyramid-mip",
            bytes: mip.width * mip.height * bytesPerPixel,
            owner: "a1-bloom"
          });
        }
      });
      const level0 = pyramid.plan.mips[0];
      if (level0) {
        for (const side of ["a", "b"] as const) {
          entries.push({
            label: `bloom-pyramid-accumulator-${side}`,
            kind: "pyramid-accumulator",
            bytes: level0.width * level0.height * bytesPerPixel,
            owner: "a1-bloom"
          });
        }
      }
    }
    const pingPong = this.bloomPingPongResources;
    if (pingPong) {
      const bytesPerPixel = pingPong.hdr ? 8 : 4;
      for (const side of ["a", "b"] as const) {
        entries.push({
          label: `bloom-ping-pong-${side}`,
          kind: "ping-pong",
          bytes: pingPong.width * pingPong.height * bytesPerPixel,
          owner: "a1-bloom"
        });
      }
    }
    if (this.bloomBrightLutTexture) {
      entries.push({
        label: "bloom-bright-lut",
        kind: "lut",
        bytes: BLOOM_BRIGHT_LUT_WIDTH * BLOOM_BRIGHT_LUT_HEIGHT * 4,
        owner: "a1-bloom"
      });
    }
    if (this.bloomCompositeLutTexture) {
      entries.push({
        label: "bloom-composite-lut",
        kind: "lut",
        bytes: BLOOM_COMPOSITE_LUT_SIZE * BLOOM_COMPOSITE_LUT_SIZE * 4,
        owner: "a1-bloom"
      });
    }
    if (this.outlineBlendLutTexture) {
      entries.push({ label: "outline-blend-lut", kind: "lut", bytes: OUTLINE_BLEND_LUT_WIDTH * 4, owner: "post" });
    }
    if (this.motionBlurVelocityTexture && this.motionBlurVelocitySize) {
      entries.push({
        label: "motion-blur-velocity",
        kind: "history",
        bytes: this.motionBlurVelocitySize.width * this.motionBlurVelocitySize.height * 8,
        owner: "post"
      });
    }
    if (this.taaHistoryTexture && this.taaHistorySize) {
      entries.push({
        label: "taa-history",
        kind: "history",
        bytes: this.taaHistorySize.width * this.taaHistorySize.height * 4,
        owner: "post"
      });
    }
    return entries;
  }

  disposeBloomPyramidResources(): void {
    if (!this.bloomPyramidResources) return;
    for (const texture of this.bloomPyramidResources.textures) this.host.gl.deleteTexture(texture);
    for (const framebuffer of this.bloomPyramidResources.framebuffers) this.host.gl.deleteFramebuffer(framebuffer);
    this.host.gl.deleteTexture(this.bloomPyramidResources.accumulatorTextureA);
    this.host.gl.deleteFramebuffer(this.bloomPyramidResources.accumulatorFramebufferA);
    this.host.gl.deleteTexture(this.bloomPyramidResources.accumulatorTextureB);
    this.host.gl.deleteFramebuffer(this.bloomPyramidResources.accumulatorFramebufferB);
    this.bloomPyramidResources = null;
  }

  ensureBloomPyramidResources(plan: BloomPyramidPlan, hdr: boolean): WebGL2BloomPyramidResources {
    const current = this.bloomPyramidResources;
    if (
      current && current.plan.quality === plan.quality && current.hdr === (hdr || plan.halfFloat) &&
      current.plan.mips.length === plan.mips.length &&
      current.plan.mips.every((mip, index) => mip.width === plan.mips[index]!.width && mip.height === plan.mips[index]!.height)
    ) {
      return current;
    }
    this.disposeBloomPyramidResources();

    const textureUnit0 = this.host.lifecycle.captureTextureUnit0();
    const previousFramebuffer = this.host.gl.getParameter(this.host.gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const textures: WebGLTexture[] = [];
    const framebuffers: WebGLFramebuffer[] = [];
    const useHalfFloat = hdr || plan.halfFloat;
    const allocateTarget = (width: number, height: number, label: string): { texture: WebGLTexture; framebuffer: WebGLFramebuffer } => {
      const texture = this.host.gl.createTexture();
      const framebuffer = this.host.gl.createFramebuffer();
      if (!texture || !framebuffer) {
        if (texture) this.host.gl.deleteTexture(texture);
        if (framebuffer) this.host.gl.deleteFramebuffer(framebuffer);
        throw new RenderDeviceError(`Failed to allocate WebGL2 bloom pyramid ${label}`, "WEBGL_ALLOCATION_FAILED", { width, height });
      }
      textures.push(texture);
      framebuffers.push(framebuffer);
      this.host.gl.bindTexture(this.host.gl.TEXTURE_2D, texture);
      this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_MIN_FILTER, this.host.gl.LINEAR);
      this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_MAG_FILTER, this.host.gl.LINEAR);
      this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_WRAP_S, this.host.gl.CLAMP_TO_EDGE);
      this.host.gl.texParameteri(this.host.gl.TEXTURE_2D, this.host.gl.TEXTURE_WRAP_T, this.host.gl.CLAMP_TO_EDGE);
      this.host.gl.texImage2D(this.host.gl.TEXTURE_2D, 0, useHalfFloat ? this.host.gl.RGBA16F : this.host.gl.RGBA8, width, height, 0, this.host.gl.RGBA, useHalfFloat ? this.host.gl.HALF_FLOAT : this.host.gl.UNSIGNED_BYTE, null);
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, framebuffer);
      this.host.gl.framebufferTexture2D(this.host.gl.FRAMEBUFFER, this.host.gl.COLOR_ATTACHMENT0, this.host.gl.TEXTURE_2D, texture, 0);
      const status = this.host.gl.checkFramebufferStatus(this.host.gl.FRAMEBUFFER);
      if (status !== this.host.gl.FRAMEBUFFER_COMPLETE) {
        throw new RenderDeviceError("WebGL2 bloom pyramid framebuffer status is invalid", "FRAMEBUFFER_INVALID", { width, height, status });
      }
      return { texture, framebuffer };
    };
    try {
      // Two ping-pong targets per mip (separable blur needs distinct read/write
      // targets at the same size), plus two level-0-sized accumulators: the
      // weighted sum ping-pongs between them so no pass ever samples the
      // texture of its own bound framebuffer (feedback loop).
      for (const mip of plan.mips) {
        allocateTarget(mip.width, mip.height, "mip");
        allocateTarget(mip.width, mip.height, "mip");
      }
      const level0 = plan.mips[0]!;
      const accumulatorA = allocateTarget(level0.width, level0.height, "accumulator-a");
      const accumulatorB = allocateTarget(level0.width, level0.height, "accumulator-b");
      const finalResources: WebGL2BloomPyramidResources = {
        plan,
        hdr: useHalfFloat,
        textures,
        framebuffers,
        accumulatorTextureA: accumulatorA.texture,
        accumulatorFramebufferA: accumulatorA.framebuffer,
        accumulatorTextureB: accumulatorB.texture,
        accumulatorFramebufferB: accumulatorB.framebuffer
      };
      this.bloomPyramidResources = finalResources;
      return finalResources;
    } catch (error) {
      for (const texture of textures) this.host.gl.deleteTexture(texture);
      for (const framebuffer of framebuffers) this.host.gl.deleteFramebuffer(framebuffer);
      throw error;
    } finally {
      this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, previousFramebuffer);
      this.host.lifecycle.restoreTextureUnit0(textureUnit0);
      this.host.stateCache.invalidate();
    }
  }

  prepareFullscreenPresentation(framebuffer: WebGLFramebuffer | null, outputWidth: number, outputHeight: number): WebGL2FullscreenPresentationStateSnapshot {
    // Inside a frame the state cache and sampler registry already shadow every binding the snapshot needs, so only the
    // exact-state modes (`frame`, `strict`) query GL. `off` (the default since 5.9.0) must take this path too: the
    // fallback issues ~16 synchronous getParameter/isEnabled reads per post presentation, and a sync read drains the
    // GPU command queue, so on a GPU-heavy scene the CPU stalls on the GPU every frame instead of pipelining.
    if (this.host.lifecycle?.frameActive && (this.host.errorCheckMode === "sampled" || this.host.errorCheckMode === "off")) {
      const gl = this.host.gl;
      const cache = this.host.stateCache;
      const samplers = this.host.samplers;
      const hasDirectGetters = typeof cache.getProgram === "function";
      const cacheSnap = hasDirectGetters ? undefined : cache.snapshot();
      const activeIndex = samplers && samplers.activeTextureUnitIndex >= 0
        ? samplers.activeTextureUnitIndex
        : ((hasDirectGetters ? cache.getActiveTextureUnit() : cacheSnap!.activeTextureUnit) ?? 0);
      const tex2dKey = gl.TEXTURE_2D;
      const unitBindings = samplers?.textureUnitBindings;
      const samplerAt = (unit: number): WebGLSampler | null =>
        ((hasDirectGetters ? cache.getSampler(unit) : cacheSnap!.samplers[unit]) as WebGLSampler | null | undefined) ?? null;
      const unitBinding = (unit: number): WebGL2TextureUnitBindingSnapshot => ({
        texture2d: (unitBindings?.get(unit * 0x10000 + tex2dKey) as WebGLTexture | undefined) ?? null,
        sampler: samplerAt(unit)
      });
      const extraTextureUnits: { unit: number; binding: WebGL2TextureUnitBindingSnapshot }[] = [];
      for (let unit = 3; unit < PRESENTATION_TEXTURE_UNITS; unit += 1) {
        extraTextureUnits.push({ unit, binding: unitBinding(unit) });
      }
      const cachedProgram = hasDirectGetters ? cache.getProgram() : cacheSnap!.program;
      const cachedVao = hasDirectGetters ? cache.getVertexArray() : cacheSnap!.vertexArray;
      const snapshot: WebGL2FullscreenPresentationStateSnapshot = {
        framebuffer: this.host.activeRenderTarget?.drawFramebuffer ?? this.host.lifecycle.defaultFramebuffer(),
        program: typeof cachedProgram === "object" ? (cachedProgram as WebGLProgram | null) : null,
        textureUnit0: {
          activeTexture: gl.TEXTURE0 + activeIndex,
          ...unitBinding(0)
        },
        textureUnit1: unitBinding(1),
        textureUnit2: unitBinding(2),
        extraTextureUnits,
        vertexArray: typeof cachedVao === "object" ? (cachedVao as WebGLVertexArrayObject | null) : null,
        viewport: (hasDirectGetters ? cache.getViewport() : cacheSnap!.viewport) ?? [0, 0, outputWidth, outputHeight],
        colorMask: (hasDirectGetters ? cache.getColorMask() : cacheSnap!.colorMask) ?? [true, true, true, true],
        depthTestEnabled: hasDirectGetters ? cache.isEnabled(gl.DEPTH_TEST) : (cacheSnap!.enabled[gl.DEPTH_TEST] ?? false),
        cullFaceEnabled: hasDirectGetters ? cache.isEnabled(gl.CULL_FACE) : (cacheSnap!.enabled[gl.CULL_FACE] ?? false),
        blendEnabled: hasDirectGetters ? cache.isEnabled(gl.BLEND) : (cacheSnap!.enabled[gl.BLEND] ?? false),
        scissorTestEnabled: hasDirectGetters ? cache.isEnabled(gl.SCISSOR_TEST) : (cacheSnap!.enabled[gl.SCISSOR_TEST] ?? false),
        stencilTestEnabled: hasDirectGetters ? cache.isEnabled(gl.STENCIL_TEST) : (cacheSnap!.enabled[gl.STENCIL_TEST] ?? false),
        polygonOffsetFillEnabled: hasDirectGetters ? cache.isEnabled(gl.POLYGON_OFFSET_FILL) : (cacheSnap!.enabled[gl.POLYGON_OFFSET_FILL] ?? false),
        depthMask: (hasDirectGetters ? cache.getDepthMask() : cacheSnap!.depthMask) ?? true
      };
      this.host.lifecycle.bindOutput(framebuffer, outputWidth, outputHeight);
      gl.colorMask(true, true, true, true);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.depthMask(false);
      return snapshot;
    }
    const textureUnit0 = this.host.lifecycle.captureTextureUnit0();
    const textureUnit1 = this.host.lifecycle.captureTextureUnitBinding(1);
    const textureUnit2 = this.host.lifecycle.captureTextureUnitBinding(2);
    const extraTextureUnits: { unit: number; binding: WebGL2TextureUnitBindingSnapshot }[] = [];
    for (let unit = 3; unit < PRESENTATION_TEXTURE_UNITS; unit += 1) {
      extraTextureUnits.push({ unit, binding: this.host.lifecycle.captureTextureUnitBinding(unit) });
    }
    this.host.gl.activeTexture(textureUnit0.activeTexture);
    const snapshot: WebGL2FullscreenPresentationStateSnapshot = {
      framebuffer: this.host.gl.getParameter(this.host.gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null,
      program: this.host.gl.getParameter(this.host.gl.CURRENT_PROGRAM) as WebGLProgram | null,
      textureUnit0,
      textureUnit1,
      textureUnit2,
      extraTextureUnits,
      vertexArray: this.host.gl.getParameter(this.host.gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null,
      viewport: this.host.gl.getParameter(this.host.gl.VIEWPORT) as Int32Array | readonly number[],
      colorMask: this.host.gl.getParameter(this.host.gl.COLOR_WRITEMASK) as readonly boolean[],
      depthTestEnabled: this.host.gl.isEnabled(this.host.gl.DEPTH_TEST),
      cullFaceEnabled: this.host.gl.isEnabled(this.host.gl.CULL_FACE),
      blendEnabled: this.host.gl.isEnabled(this.host.gl.BLEND),
      scissorTestEnabled: this.host.gl.isEnabled(this.host.gl.SCISSOR_TEST),
      stencilTestEnabled: this.host.gl.isEnabled(this.host.gl.STENCIL_TEST),
      polygonOffsetFillEnabled: this.host.gl.isEnabled(this.host.gl.POLYGON_OFFSET_FILL),
      depthMask: this.host.gl.getParameter(this.host.gl.DEPTH_WRITEMASK) as boolean
    };
    this.host.lifecycle.bindOutput(framebuffer, outputWidth, outputHeight);
    this.host.gl.colorMask(true, true, true, true);
    this.host.gl.disable(this.host.gl.SCISSOR_TEST);
    this.host.gl.disable(this.host.gl.STENCIL_TEST);
    this.host.gl.disable(this.host.gl.POLYGON_OFFSET_FILL);
    this.host.gl.disable(this.host.gl.DEPTH_TEST);
    this.host.gl.disable(this.host.gl.CULL_FACE);
    this.host.gl.disable(this.host.gl.BLEND);
    this.host.gl.depthMask(false);
    return snapshot;
  }

  restoreFullscreenPresentationState(snapshot: WebGL2FullscreenPresentationStateSnapshot, fallbackWidth: number, fallbackHeight: number): void {
    this.host.gl.bindVertexArray(snapshot.vertexArray);
    for (let index = snapshot.extraTextureUnits.length - 1; index >= 0; index -= 1) {
      const extra = snapshot.extraTextureUnits[index]!;
      this.host.lifecycle.restoreTextureUnitBinding(extra.unit, extra.binding);
    }
    this.host.lifecycle.restoreTextureUnitBinding(2, snapshot.textureUnit2);
    this.host.lifecycle.restoreTextureUnitBinding(1, snapshot.textureUnit1);
    this.host.lifecycle.restoreTextureUnit0(snapshot.textureUnit0);
    this.host.gl.useProgram(snapshot.program);
    if (snapshot.depthTestEnabled) this.host.gl.enable(this.host.gl.DEPTH_TEST);
    else this.host.gl.disable(this.host.gl.DEPTH_TEST);
    if (snapshot.cullFaceEnabled) this.host.gl.enable(this.host.gl.CULL_FACE);
    else this.host.gl.disable(this.host.gl.CULL_FACE);
    if (snapshot.blendEnabled) this.host.gl.enable(this.host.gl.BLEND);
    else this.host.gl.disable(this.host.gl.BLEND);
    if (snapshot.scissorTestEnabled) this.host.gl.enable(this.host.gl.SCISSOR_TEST);
    else this.host.gl.disable(this.host.gl.SCISSOR_TEST);
    if (snapshot.stencilTestEnabled) this.host.gl.enable(this.host.gl.STENCIL_TEST);
    else this.host.gl.disable(this.host.gl.STENCIL_TEST);
    if (snapshot.polygonOffsetFillEnabled) this.host.gl.enable(this.host.gl.POLYGON_OFFSET_FILL);
    else this.host.gl.disable(this.host.gl.POLYGON_OFFSET_FILL);
    const colorMask = snapshot.colorMask ?? [true, true, true, true];
    this.host.gl.colorMask(colorMask[0] ?? true, colorMask[1] ?? true, colorMask[2] ?? true, colorMask[3] ?? true);
    this.host.gl.depthMask(snapshot.depthMask);
    this.host.gl.bindFramebuffer(this.host.gl.FRAMEBUFFER, snapshot.framebuffer);
    const viewport = snapshot.viewport ?? [0, 0, fallbackWidth, fallbackHeight];
    this.host.gl.viewport(viewport[0] ?? 0, viewport[1] ?? 0, viewport[2] ?? fallbackWidth, viewport[3] ?? fallbackHeight);
    this.host.stateCache.invalidate();
  }

  ensurePresentationVertexArray(): WebGLVertexArrayObject {
    if (this.presentationVertexArray) return this.presentationVertexArray;
    const vertexArray = this.host.gl.createVertexArray();
    if (!vertexArray) {
      throw new RenderDeviceError("Failed to allocate WebGL presentation vertex array", "WEBGL_ALLOCATION_FAILED");
    }
    this.presentationVertexArray = vertexArray;
    return vertexArray;
  }

  ensurePresentationProgram(): WebGLProgram {
    if (this.presentationProgram) {
      return this.presentationProgram;
    }
    const vertex = this.host.device.compileShader(this.host.gl.VERTEX_SHADER, `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = position;
  gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}
`, "webgl2-present-render-target");
    const fragment = this.host.device.compileShader(this.host.gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
uniform sampler2D u_source;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = texture(u_source, v_uv);
}
`, "webgl2-present-render-target");
    const program = this.host.gl.createProgram();
    if (!program) {
      this.host.gl.deleteShader(vertex);
      this.host.gl.deleteShader(fragment);
      throw new RenderDeviceError("Failed to allocate WebGL presentation shader", "WEBGL_ALLOCATION_FAILED");
    }
    this.host.gl.attachShader(program, vertex);
    this.host.gl.attachShader(program, fragment);
    this.host.gl.linkProgram(program);
    this.host.counters.programCompiles += 1;
    this.host.gl.deleteShader(vertex);
    this.host.gl.deleteShader(fragment);
    if (!this.host.gl.getProgramParameter(program, this.host.gl.LINK_STATUS)) {
      const log = this.host.gl.getProgramInfoLog(program) ?? "Unknown presentation shader link error";
      this.host.gl.deleteProgram(program);
      throw new RenderDeviceError("WebGL presentation shader link failed", "SHADER_LINK_FAILED", { log });
    }
    this.presentationProgram = program;
    return program;
  }

  ensureBloomBrightExtractProgram(): WebGLProgram {
    if (this.bloomBrightExtractProgram) {
      return this.bloomBrightExtractProgram;
    }
    this.bloomBrightExtractProgram = this.createFullscreenProgram(BLOOM_BRIGHT_EXTRACT_GLSL, "webgl2-bloom-bright-extract");
    return this.bloomBrightExtractProgram;
  }

  /** Selective-bloom twin of `ensureBloomBrightExtractProgram`; compiled only on a verified signal frame. */
  ensureBloomBrightExtractSelectiveProgram(): WebGLProgram {
    if (this.bloomBrightExtractSelectiveProgram) return this.bloomBrightExtractSelectiveProgram;
    this.bloomBrightExtractSelectiveProgram = this.createFullscreenProgram(BLOOM_BRIGHT_EXTRACT_SELECTIVE_GLSL, "webgl2-bloom-bright-extract-selective");
    return this.bloomBrightExtractSelectiveProgram;
  }

  ensureBloomBlurProgram(): WebGLProgram {
    if (this.bloomBlurProgram) {
      return this.bloomBlurProgram;
    }
    this.bloomBlurProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform ivec2 u_size;
uniform int u_radius;
uniform int u_horizontal;
uniform int u_hdr;
out vec4 outColor;

${BLOOM_BLUR_SOURCE_GLSL}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  float sigma = max(float(u_radius) / 3.0, 0.5);
  float coefficient = 0.39894 / sigma;
  vec4 sum = sourcePixel(pixel) * coefficient;
  float weightSum = coefficient;
  // 24 covers the flag-on §6.6 kernels (≤ 22); flag-off radii stay ≤ 16.
  for (int offset = 1; offset <= 24; offset += 1) {
    if (offset > u_radius) continue;
    float distance = float(offset);
    float weight = coefficient * exp(-0.5 * distance * distance / (sigma * sigma));
    ivec2 delta = u_horizontal == 1 ? ivec2(offset, 0) : ivec2(0, offset);
    sum += (sourcePixel(pixel + delta) + sourcePixel(pixel - delta)) * weight;
    weightSum += 2.0 * weight;
  }
  outColor = sum / max(weightSum, 0.000001);
}
`, "webgl2-bloom-blur");
    return this.bloomBlurProgram;
  }

  ensureBloomCompositeProgram(): WebGLProgram {
    if (this.bloomCompositeProgram) {
      return this.bloomCompositeProgram;
    }
    this.bloomCompositeProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_blurred;
uniform sampler2D u_compositeLut;
uniform int u_hdr;
uniform float u_intensity;
out vec4 outColor;

uvec4 byteTexel(sampler2D source, ivec2 coordinate) {
  return uvec4(texelFetch(source, coordinate, 0) * 255.0 + 0.5);
}

float compositeChannel(uint source, uint blurred) {
  return texelFetch(u_compositeLut, ivec2(int(source), int(blurred)), 0).r;
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  if (u_hdr == 1) {
    vec4 source = texelFetch(u_source, pixel, 0);
    vec3 blurred = texelFetch(u_blurred, pixel, 0).rgb;
    outColor = vec4(source.rgb + blurred * u_intensity, source.a);
    return;
  }
  uvec4 source = byteTexel(u_source, pixel);
  uvec4 blurred = byteTexel(u_blurred, pixel);
  outColor = vec4(
    compositeChannel(source.r, blurred.r),
    compositeChannel(source.g, blurred.g),
    compositeChannel(source.b, blurred.b),
    float(source.a) / 255.0
  );
}
`, "webgl2-bloom-composite");
    return this.bloomCompositeProgram;
  }

  ensureBloomDownsampleProgram(): WebGLProgram {
    if (this.bloomDownsampleProgram) return this.bloomDownsampleProgram;
    this.bloomDownsampleProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
uniform sampler2D u_source;
uniform vec2 u_texelSize;
uniform vec2 u_targetSize;
out vec4 outColor;
vec4 a3dFinite(vec4 c) { return (any(isnan(c)) || any(isinf(c))) ? vec4(0.0) : c; }
void main() {
  // gl_FragCoord is expressed in destination pixels. Normalize by the
  // destination size so every downsample covers the complete source image;
  // multiplying by source texel size cropped a half-size target to the
  // lower-left quarter of the preceding level.
  vec2 uv = gl_FragCoord.xy / u_targetSize;
  vec2 e = u_texelSize * 0.5;
  vec4 sum = a3dFinite(texture(u_source, uv - e)) + a3dFinite(texture(u_source, uv + vec2(e.x, -e.y)))
    + a3dFinite(texture(u_source, uv + vec2(-e.x, e.y))) + a3dFinite(texture(u_source, uv + e));
  outColor = sum * 0.25;
}
`, "webgl2-bloom-downsample");
    return this.bloomDownsampleProgram;
  }

  /**
   * Single-pass 2-D Gaussian: the product of the two normalised 1-D kernels the separable blur applies, with the same
   * per-axis edge clamp, so it equals horizontal-then-vertical (up to the half-float round trip the two-pass version
   * stores between passes). Used only for mips small enough that (2r+1)^2 taps cost less than a draw.
   */
  ensureBloomBlur2dProgram(): WebGLProgram {
    if (this.bloomBlur2dProgram) return this.bloomBlur2dProgram;
    this.bloomBlur2dProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform ivec2 u_size;
uniform int u_radius;
out vec4 outColor;

${BLOOM_BLUR_SOURCE_GLSL}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  float sigma = max(float(u_radius) / 3.0, 0.5);
  float coefficient = 0.39894 / sigma;
  // One-dimensional weights, identical to the separable pass.
  float kernel[25];
  float weightSum = coefficient;
  kernel[0] = coefficient;
  for (int offset = 1; offset <= 24; offset += 1) {
    float distance = float(offset);
    float weight = coefficient * exp(-0.5 * distance * distance / (sigma * sigma));
    kernel[offset] = offset > u_radius ? 0.0 : weight;
    if (offset <= u_radius) weightSum += 2.0 * weight;
  }
  weightSum = max(weightSum, 0.000001);
  vec4 sum = vec4(0.0);
  for (int dy = -24; dy <= 24; dy += 1) {
    int ay = abs(dy);
    if (ay > u_radius) continue;
    float wy = kernel[ay];
    for (int dx = -24; dx <= 24; dx += 1) {
      int ax = abs(dx);
      if (ax > u_radius) continue;
      sum += sourcePixel(pixel + ivec2(dx, dy)) * (kernel[ax] * wy);
    }
  }
  outColor = sum / (weightSum * weightSum);
}
`, "webgl2-bloom-blur-2d");
    return this.bloomBlur2dProgram;
  }

  /** Weighted sum of up to five blurred mips, bilinearly upsampled to level-0 size, in one pass (smallest mip first, like the sequential accumulate). */
  ensureBloomFusedAccumulateProgram(): WebGLProgram {
    if (this.bloomFusedAccumulateProgram) return this.bloomFusedAccumulateProgram;
    this.bloomFusedAccumulateProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
uniform sampler2D u_mip0;
uniform sampler2D u_mip1;
uniform sampler2D u_mip2;
uniform sampler2D u_mip3;
uniform sampler2D u_mip4;
uniform float u_weights[5];
uniform int u_count;
uniform vec2 u_targetSize;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / u_targetSize;
  vec3 sum = vec3(0.0);
  if (u_count > 4) sum += texture(u_mip4, uv).rgb * u_weights[4];
  if (u_count > 3) sum += texture(u_mip3, uv).rgb * u_weights[3];
  if (u_count > 2) sum += texture(u_mip2, uv).rgb * u_weights[2];
  if (u_count > 1) sum += texture(u_mip1, uv).rgb * u_weights[1];
  sum += texture(u_mip0, uv).rgb * u_weights[0];
  outColor = vec4(sum, 0.0);
}
`, "webgl2-bloom-fused-accumulate");
    return this.bloomFusedAccumulateProgram;
  }

  /** HDR bloom composite that upsamples the level-0 accumulator itself (bilinear at the pixel centre) instead of reading a full-resolution copy. */
  ensureBloomFusedCompositeProgram(): WebGLProgram {
    if (this.bloomFusedCompositeProgram) return this.bloomFusedCompositeProgram;
    this.bloomFusedCompositeProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_blurred;
uniform float u_intensity;
out vec4 outColor;
void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec4 source = texelFetch(u_source, pixel, 0);
  vec3 blurred = texture(u_blurred, gl_FragCoord.xy / vec2(textureSize(u_source, 0))).rgb;
  outColor = vec4(source.rgb + blurred * u_intensity, source.a);
}
`, "webgl2-bloom-fused-composite");
    return this.bloomFusedCompositeProgram;
  }

  /** Bright extract (HDR) + level-0 box downsample in one pass over an exactly 2:1 source; see `executeNativeBloomPyramidPasses`. */
  ensureBloomPrefilterDownsampleProgram(): WebGLProgram {
    if (this.bloomPrefilterDownsampleProgram) return this.bloomPrefilterDownsampleProgram;
    this.bloomPrefilterDownsampleProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform float u_threshold;
uniform float u_softKnee;
uniform int u_excess;
uniform int u_bloomSelective;
uniform int u_preblurRadius;
out vec4 outColor;
${BLOOM_WEIGHT_GLSL}
vec4 a3dFinite(vec4 c) { return (any(isnan(c)) || any(isinf(c))) ? vec4(0.0) : c; }
vec4 extractTexel(ivec2 pixel) {
  vec4 source = texelFetch(u_source, pixel, 0);
  float luma = dot(source.rgb, vec3(0.2126, 0.7152, 0.0722));
  if (u_excess == 1) {
    float knee = max(u_softKnee, 0.0);
    float soft = clamp(luma - u_threshold + knee, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee + 1e-5);
    float excessWeight = max(soft, luma - u_threshold) / max(luma, 1e-5) * auraBloomWeight(source.a, u_bloomSelective);
    return vec4(source.rgb * excessWeight, source.a);
  }
  float kneeLow = max(u_threshold - u_softKnee, 0.0);
  float kneeHigh = min(u_threshold + u_softKnee, 1.0);
  float weight = u_softKnee <= 0.0
    ? (luma >= u_threshold ? 1.0 : 0.0)
    : smoothstep(kneeLow, kneeHigh, luma);
  return source * weight;
}
vec4 boxAt(ivec2 pixel) {
  ivec2 base = pixel * 2;
  vec4 sum = a3dFinite(extractTexel(base)) + a3dFinite(extractTexel(base + ivec2(1, 0)))
    + a3dFinite(extractTexel(base + ivec2(0, 1))) + a3dFinite(extractTexel(base + ivec2(1, 1)));
  return sum * 0.25;
}
void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec4 sum = boxAt(pixel);
  if (u_preblurRadius == 0) { outColor = sum; return; }
  int last = textureSize(u_source, 0).x / 2 - 1;
  float sigma = max(float(u_preblurRadius) / 3.0, 0.5);
  float total = 1.0;
  for (int i = 1; i <= u_preblurRadius; ++i) {
    float weight = exp(-0.5 * float(i * i) / (sigma * sigma));
    sum += weight * (boxAt(ivec2(min(last, pixel.x + i), pixel.y)) + boxAt(ivec2(max(0, pixel.x - i), pixel.y)));
    total += 2.0 * weight;
  }
  outColor = sum / total;
}
`, "webgl2-bloom-prefilter-downsample");
    return this.bloomPrefilterDownsampleProgram;
  }

  /** Selective-bloom twin of `ensureBloomPrefilterDownsampleProgram`; compiled only on a verified signal frame. */
  ensureBloomPrefilterDownsampleSelectiveProgram(): WebGLProgram {
    if (this.bloomPrefilterDownsampleSelectiveProgram) return this.bloomPrefilterDownsampleSelectiveProgram;
    this.bloomPrefilterDownsampleSelectiveProgram = this.createFullscreenProgram(BLOOM_PREFILTER_DOWNSAMPLE_SELECTIVE_GLSL, "webgl2-bloom-prefilter-downsample-selective");
    return this.bloomPrefilterDownsampleSelectiveProgram;
  }

  ensureBloomAccumulateProgram(): WebGLProgram {
    if (this.bloomAccumulateProgram) return this.bloomAccumulateProgram;
    this.bloomAccumulateProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
uniform sampler2D u_base;
uniform sampler2D u_bloom;
uniform float u_weight;
out vec4 outColor;
void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec4 base = texelFetch(u_base, pixel, 0);
  vec2 uv = (vec2(pixel) + 0.5) / vec2(textureSize(u_base, 0));
  vec3 bloom = texture(u_bloom, uv).rgb;
  outColor = vec4(base.rgb + bloom * u_weight, base.a);
}
`, "webgl2-bloom-accumulate");
    return this.bloomAccumulateProgram;
  }

  ensureOutlineProgram(): WebGLProgram {
    if (this.outlineProgram) return this.outlineProgram;
    this.outlineProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_blendLut;
uniform ivec2 u_size;
uniform int u_width;
uniform float u_boundHigh;
uniform float u_boundLow;
out vec4 outColor;

uvec4 sourceByte(ivec2 coordinate) {
  ivec2 bounded = clamp(coordinate, ivec2(0), u_size - ivec2(1));
  return uvec4(texelFetch(u_source, bounded, 0) * 255.0 + 0.5);
}

uint lumaNumerator(ivec2 coordinate) {
  uvec3 source = sourceByte(coordinate).rgb;
  return 2126u * source.r + 7152u * source.g + 722u * source.b;
}

uvec2 squareWords(int signedValue) {
  uint value = uint(abs(signedValue));
  uint high = value >> 12u;
  uint low = value & 4095u;
  uint middle = 2u * high * low;
  uint lowWord = low * low + (middle & 4095u) * 4096u;
  uint highWord = high * high + (middle >> 12u);
  highWord += lowWord / ${OUTLINE_LIMB_RADIX}u;
  lowWord %= ${OUTLINE_LIMB_RADIX}u;
  return uvec2(highWord, lowWord);
}

bool edgeAt(ivec2 pixel) {
  int nw = int(lumaNumerator(pixel + ivec2(-1, -1)));
  int n = int(lumaNumerator(pixel + ivec2(0, -1)));
  int ne = int(lumaNumerator(pixel + ivec2(1, -1)));
  int w = int(lumaNumerator(pixel + ivec2(-1, 0)));
  int e = int(lumaNumerator(pixel + ivec2(1, 0)));
  int sw = int(lumaNumerator(pixel + ivec2(-1, 1)));
  int s = int(lumaNumerator(pixel + ivec2(0, 1)));
  int se = int(lumaNumerator(pixel + ivec2(1, 1)));
  int gx = -nw - 2 * w - sw + ne + 2 * e + se;
  int gy = -nw - 2 * n - ne + sw + 2 * s + se;
  uvec2 x = squareWords(gx);
  uvec2 y = squareWords(gy);
  uint low = x.y + y.y;
  uint high = x.x + y.x;
  if (low >= ${OUTLINE_LIMB_RADIX}u) {
    low -= ${OUTLINE_LIMB_RADIX}u;
    high += 1u;
  }
  uint boundHigh = uint(u_boundHigh);
  uint boundLow = uint(u_boundLow);
  return high != boundHigh ? high > boundHigh : low >= boundLow;
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  bool outlined = false;
  for (int offsetY = -6; offsetY <= 6 && !outlined; offsetY += 1) {
    for (int offsetX = -6; offsetX <= 6; offsetX += 1) {
      if (abs(offsetX) > u_width || abs(offsetY) > u_width) continue;
      if (offsetX * offsetX + offsetY * offsetY > u_width * u_width) continue;
      ivec2 candidate = clamp(pixel + ivec2(offsetX, offsetY), ivec2(0), u_size - ivec2(1));
      if (edgeAt(candidate)) {
        outlined = true;
        break;
      }
    }
  }
  uvec4 source = sourceByte(pixel);
  if (!outlined) {
    outColor = vec4(source) / 255.0;
    return;
  }
  outColor = vec4(
    texelFetch(u_blendLut, ivec2(int(source.r), 0), 0).r,
    texelFetch(u_blendLut, ivec2(int(source.g), 0), 0).g,
    texelFetch(u_blendLut, ivec2(int(source.b), 0), 0).b,
    float(source.a) / 255.0
  );
}
`, "webgl2-outline");
    return this.outlineProgram;
  }

  ensureSsaoProgram(): WebGLProgram {
    if (this.ssaoProgram) return this.ssaoProgram;
    this.ssaoProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_depth;
uniform ivec2 u_size;
uniform int u_radius;
uniform float u_intensity;
uniform float u_bias;
uniform int u_depthReversed; // 1: reversed depth, compared as standard window depth (1 - d)
out vec4 outColor;

float depthAt(ivec2 coordinate) {
  float d = texelFetch(u_depth, clamp(coordinate, ivec2(0), u_size - ivec2(1)), 0).r;
  return u_depthReversed == 1 ? 1.0 - d : d;
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  float centerDepth = depthAt(pixel);
  float occlusion = 0.0;
  float samples = 0.0;
  for (int stepY = -1; stepY <= 1; stepY += 1) {
    for (int stepX = -1; stepX <= 1; stepX += 1) {
      if (stepX == 0 && stepY == 0) continue;
      float sampleDepth = depthAt(pixel + ivec2(stepX * u_radius, stepY * u_radius));
      occlusion += clamp(
        (centerDepth - sampleDepth - u_bias) / (0.14 + float(u_radius) * 0.04),
        0.0,
        1.0
      );
      samples += 1.0;
    }
  }
  float factor = max(0.18, 1.0 - (occlusion / max(1.0, samples)) * u_intensity * 0.72);
  vec4 source = texelFetch(u_source, pixel, 0);
  outColor = vec4(source.rgb * factor, source.a);
}
`, "webgl2-ssao");
    return this.ssaoProgram;
  }

  ensureSsrProgram(): WebGLProgram {
    if (this.ssrProgram) return this.ssrProgram;
    this.ssrProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_depth;
uniform sampler2D u_normalMask;
uniform ivec2 u_size;
uniform float u_intensity;
uniform float u_maxDistance;
uniform int u_maxSteps;
uniform float u_thickness;
uniform int u_hasNormalMask;
uniform mat4 u_projection;
uniform mat4 u_inverseProjection;
// Depth convention of the frame matrix and depth buffer: reversed stores the
// far plane at 0; zero-to-one projections store clip z directly.
uniform int u_depthReversed;
uniform int u_depthZeroToOne;
out vec4 outColor;
vec3 positionAtDepth(vec2 uv, float depth) {
  vec4 p = u_inverseProjection * vec4(uv * 2.0 - 1.0, u_depthZeroToOne == 1 ? depth : depth * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
vec3 positionAt(vec2 uv) {
  return positionAtDepth(uv, texture(u_depth, uv).r);
}
bool isSkyDepth(float depth) {
  return u_depthReversed == 1 ? depth <= 0.000001 : depth >= 0.999999;
}
vec3 viewDirection(vec2 uv) {
  if (u_depthReversed == 1) return normalize(positionAtDepth(uv, 0.001) - positionAtDepth(uv, 1.0));
  return normalize(positionAtDepth(uv, 0.999) - positionAtDepth(uv, 0.0));
}
vec2 projectPosition(vec3 p) {
  vec4 clip = u_projection * vec4(p, 1.0);
  return clip.xy / clip.w * 0.5 + 0.5;
}
float depthDifference(vec3 p, vec2 uv) {
  return dot(p - positionAt(uv), viewDirection(uv));
}
void main() {
  vec2 uv = gl_FragCoord.xy / vec2(u_size);
  vec4 base = texture(u_source, uv);
  outColor = base;
  vec3 origin = positionAt(uv);
  vec4 normalMask = texture(u_normalMask, uv);
  vec3 normal = u_hasNormalMask == 1 ? normalize(normalMask.xyz * 2.0 - 1.0) : normalize(cross(dFdx(origin), dFdy(origin)));
  float roughness = u_hasNormalMask == 1 ? normalMask.a : 0.25;
  if (isSkyDepth(texture(u_depth, uv).r) || (u_hasNormalMask == 1 && normalMask.a == 0.0) || roughness >= 1.0) return;
  vec3 ray = normalize(reflect(viewDirection(uv), normal));
  float stepSize = u_maxDistance / float(u_maxSteps);
  vec3 start = origin + normal * u_thickness;
  float previous = 0.0;
  for (int i = 1; i <= 64; ++i) {
    if (i > u_maxSteps) break;
    float distanceAlong = float(i) * stepSize;
    vec3 candidate = start + ray * distanceAlong;
    vec4 candidateClip = u_projection * vec4(candidate, 1.0);
    if (candidateClip.w <= 0.0 || (u_depthZeroToOne == 1 ? (candidateClip.z < 0.0 || candidateClip.z >= candidateClip.w) : abs(candidateClip.z) >= candidateClip.w)) break;
    vec2 hitUV = projectPosition(candidate);
    if (any(lessThanEqual(hitUV, vec2(0.0))) || any(greaterThanEqual(hitUV, vec2(1.0)))) break;
    float difference = depthDifference(candidate, hitUV);
    if (difference >= 0.0 && previous < 0.0) {
      float lo = distanceAlong - stepSize, hi = distanceAlong;
      for (int j = 0; j < 5; ++j) {
        float mid = (lo + hi) * 0.5;
        vec3 point = start + ray * mid;
        if (depthDifference(point, projectPosition(point)) >= 0.0) hi = mid; else lo = mid;
      }
      candidate = start + ray * hi;
      hitUV = projectPosition(candidate);
      difference = depthDifference(candidate, hitUV);
      if (difference > u_thickness || isSkyDepth(texture(u_depth, hitUV).r)) break;
      float edge = smoothstep(0.0, 0.08, min(min(hitUV.x, hitUV.y), min(1.0 - hitUV.x, 1.0 - hitUV.y)));
      float response = clamp(u_intensity * edge * (1.0 - roughness) * (1.0 - hi / u_maxDistance), 0.0, 1.0);
      outColor = vec4(mix(base.rgb, texture(u_source, hitUV).rgb, response), base.a);
      break;
    }
    previous = difference;
  }
}
`, "webgl2-ssr");
    return this.ssrProgram;
  }

  ensureDepthOfFieldProgram(): WebGLProgram {
    if (this.depthOfFieldProgram) return this.depthOfFieldProgram;
    this.depthOfFieldProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_depth;
uniform ivec2 u_size;
uniform float u_focusDepth;
uniform float u_focusRange;
uniform int u_maxRadius;
uniform float u_depthNear;
uniform float u_depthFar;
uniform int u_depthReversed; // 1: reversed depth, linearized as standard window depth (1 - d)
out vec4 outColor;

// Same linearization contract as the SSR program, except focus is authored
// directly as a linear-distance fraction (0 = near plane, 1 = far plane):
// buffer-unit focus values are unusable once depth is linearized, because the
// projection curve parks the whole play area inside a sliver of buffer units.
// The CPU byte kernel keeps buffer-unit semantics; the divergence is
// documented at normalizeLdrDepthRange.
float a3dDofLinearDepth(float depth) {
  if (u_depthReversed == 1) depth = 1.0 - depth;
  float viewZ = u_depthNear * u_depthFar / max(u_depthFar - depth * (u_depthFar - u_depthNear), 0.0001);
  return clamp((viewZ - u_depthNear) / max(u_depthFar - u_depthNear, 0.0001), 0.0, 1.0);
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec4 source = texelFetch(u_source, pixel, 0);
  float linearDepth = a3dDofLinearDepth(texelFetch(u_depth, pixel, 0).r);
  float normalizedBlur = max(0.0, abs(linearDepth - u_focusDepth) - u_focusRange)
    / max(u_focusRange, 0.001) * float(u_maxRadius);
  int radius = min(u_maxRadius, int(round(normalizedBlur)));
  if (radius == 0) {
    outColor = source;
    return;
  }
  vec3 sum = vec3(0.0);
  float samples = 0.0;
  for (int offsetY = -8; offsetY <= 8; offsetY += 1) {
    for (int offsetX = -8; offsetX <= 8; offsetX += 1) {
      if (abs(offsetX) > radius || abs(offsetY) > radius) continue;
      if (offsetX * offsetX + offsetY * offsetY > radius * radius) continue;
      ivec2 samplePixel = clamp(pixel + ivec2(offsetX, offsetY), ivec2(0), u_size - ivec2(1));
      sum += texelFetch(u_source, samplePixel, 0).rgb;
      samples += 1.0;
    }
  }
  outColor = vec4(sum / max(1.0, samples), source.a);
}
`, "webgl2-depth-of-field");
    return this.depthOfFieldProgram;
  }

  ensureMotionBlurProgram(): WebGLProgram {
    if (this.motionBlurProgram) return this.motionBlurProgram;
    this.motionBlurProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_velocity;
uniform bool u_velocityUv;
uniform ivec2 u_size;
uniform int u_samples;
uniform float u_scale;
out vec4 outColor;

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec4 source = texelFetch(u_source, pixel, 0);
  vec2 velocity = texelFetch(u_velocity, pixel, 0).rg * u_scale;
  if (u_velocityUv) velocity *= vec2(u_size);
  velocity = clamp(velocity, vec2(-64.0), vec2(64.0));
  if (length(velocity) < 0.01) {
    outColor = source;
    return;
  }
  vec3 sum = vec3(0.0);
  for (int sampleIndex = 0; sampleIndex < 16; sampleIndex += 1) {
    if (sampleIndex >= u_samples) continue;
    float t = float(sampleIndex) / float(u_samples - 1) - 0.5;
    ivec2 samplePixel = ivec2(floor(vec2(pixel) - velocity * t + vec2(0.5)));
    samplePixel = clamp(samplePixel, ivec2(0), u_size - ivec2(1));
    sum += texelFetch(u_source, samplePixel, 0).rgb;
  }
  outColor = vec4(sum / float(u_samples), source.a);
}
`, "webgl2-motion-blur");
    return this.motionBlurProgram;
  }

  ensureTaaProgram(): WebGLProgram {
    if (this.taaProgram) return this.taaProgram;
    this.taaProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
uniform sampler2D u_source;
uniform sampler2D u_history;
uniform sampler2D u_velocity;
uniform float u_blend;
uniform bool u_temporal;
out vec4 outColor;
vec4 cubicWeights(float f) {
  float f2=f*f, f3=f2*f;
  return vec4(-0.5*f+f2-0.5*f3,1.0-2.5*f2+1.5*f3,0.5*f+2.0*f2-1.5*f3,-0.5*f2+0.5*f3);
}
vec4 historyAt(vec2 uv) {
  ivec2 size=textureSize(u_history,0);
  vec2 position=uv*vec2(size)-0.5;
  ivec2 base=ivec2(floor(position));
  vec4 wx=cubicWeights(fract(position.x)), wy=cubicWeights(fract(position.y));
  vec4 result=vec4(0.0);
  // Repeated bilinear history reconstruction diffuses a moving edge every
  // frame. Cubic reconstruction preserves it; the resolve's current-neighbor
  // clipping below bounds ringing before accumulation.
  for(int y=0;y<4;y++) for(int x=0;x<4;x++) {
    result+=texelFetch(u_history,clamp(base+ivec2(x-1,y-1),ivec2(0),size-1),0)*wx[x]*wy[y];
  }
  return result;
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(u_source, 0);
  vec2 outputUV=(vec2(pixel)+0.5)/vec2(size);
  // Raster jitter supplies quadrature samples inside the output pixel.
  // Keep that sample on its pixel's accumulation grid; undoing the jitter
  // spatially filters it and defeats temporal coverage integration.
  vec2 sourceUV=outputUV;
  ivec2 sourcePixel=clamp(ivec2(floor(sourceUV*vec2(size))),ivec2(0),size-1);
  // Reconstruct current color on the stable output grid before accumulation.
  vec4 source = texelFetch(u_source, pixel, 0);
  vec4 motion = u_temporal ? texelFetch(u_velocity, sourcePixel, 0) : vec4(0.0);
  // A currently uncovered sample may still carry integrated foreground
  // coverage in history. Track nearby foreground motion for that coverage,
  // but retain this pixel's own current/previous depth tags: copying RGBA
  // wholesale falsely labels background color as a foreground surface.
  if (u_temporal) {
    float nearestDepth=motion.b;
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) {
      vec4 candidate=texelFetch(u_velocity,clamp(pixel+ivec2(x,y),ivec2(0),size-1),0);
      if(candidate.b<nearestDepth) {nearestDepth=candidate.b;motion.xy=candidate.xy;}
    }
  }
  vec2 previousUV = outputUV-motion.xy;
  vec4 history = u_temporal ? historyAt(previousUV) : texture(u_history, previousUV);
  float weight = u_blend;
  if (u_temporal) {
    // Reprojected history incurs reconstruction error as the footprint moves
    // across the pixel grid. Reduce its confidence with displacement instead
    // of repeatedly giving a softened moving edge the stationary .9 weight.
    // Physical motion itself remains fully represented in previousUV.
    weight /= 1.0 + length(motion.xy * vec2(size));
    // Depth is categorical at a silhouette: bilinear alpha interpolation creates
    // nonexistent surfaces and rejects valid history on every jittered edge.
    // Test surface presence in the central history footprint. RGB remains
    // an integrated coverage value reconstructed from the wider cubic kernel.
    ivec2 previousBase=ivec2(floor(previousUV*vec2(size)-vec2(0.5)));
    float depthError=1.0;
    for(int y=0;y<2;y++) for(int x=0;x<2;x++) {
      float previousDepth=texelFetch(u_history,clamp(previousBase+ivec2(x,y),ivec2(0),size-1),0).a;
      depthError=min(depthError,abs(previousDepth-motion.a));
    }
    if (any(lessThan(previousUV,vec2(0.0))) || any(greaterThanEqual(previousUV,vec2(1.0))) || depthError>0.002) weight=0.0;
    vec3 lo=source.rgb, hi=source.rgb;
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) { vec3 tap=texelFetch(u_source,clamp(pixel+ivec2(x,y),ivec2(0),size-1),0).rgb; lo=min(lo,tap); hi=max(hi,tap); }
    history.rgb=clamp(history.rgb,lo,hi);
  }
  vec3 resolved=mix(source.rgb,history.rgb,weight);
  outColor=vec4(resolved,u_temporal?motion.b:source.a);
}
`, "webgl2-taa-accumulation");
    return this.taaProgram;
  }

  ensureTaaPresentationProgram(): WebGLProgram {
    if (this.taaPresentationProgram) return this.taaPresentationProgram;
    this.taaPresentationProgram = this.createFullscreenProgram(`#version 300 es
precision highp float;
uniform sampler2D u_source;
uniform sampler2D u_accumulated;
out vec4 outColor;
void main() {
  ivec2 pixel=ivec2(gl_FragCoord.xy);
  ivec2 size=textureSize(u_source,0);
  vec4 source=texelFetch(u_source,pixel,0);
  vec3 accumulated=texelFetch(u_accumulated,pixel,0).rgb;
  // Retained native pixels isolate the remaining spatial excess to the
  // horizontally moving silhouette. Apply a bounded three-tap unsharp resolve
  // to presentation only; accumulated history remains immutable.
  vec3 center=mix(source.rgb,accumulated,0.90);
  ivec2 leftPixel=clamp(pixel+ivec2(-1,0),ivec2(0),size-1);
  ivec2 rightPixel=clamp(pixel+ivec2(1,0),ivec2(0),size-1);
  vec3 left=mix(texelFetch(u_source,leftPixel,0).rgb,texelFetch(u_accumulated,leftPixel,0).rgb,0.90);
  vec3 right=mix(texelFetch(u_source,rightPixel,0).rgb,texelFetch(u_accumulated,rightPixel,0).rgb,0.90);
  outColor=vec4(clamp(center*1.04-(left+right)*0.02,0.0,1.0),source.a);
}
`, "webgl2-taa-presentation");
    return this.taaPresentationProgram;
  }

  ensureNativeFxaaFinalizeProgram(): WebGLProgram {
    if (this.nativeFxaaFinalizeProgram) {
      return this.nativeFxaaFinalizeProgram;
    }
    this.nativeFxaaFinalizeProgram = this.createFullscreenProgram(FXAA_185_FRAGMENT_GLSL, "webgl2-fxaa-185-finalize");
    return this.nativeFxaaFinalizeProgram;
  }

  /**
   * PRD-03 Phase 1 — the split finalize for `fxaa.variant === "r185"`: samples
   * the completed LDR intermediate (source resolution) and writes the r185
   * FXAA blend plus the ±1-LSB triangular dither to the output.
   */
  executeNativeFxaaFinalize(
    sourceTexture: WebGLTexture,
    framebuffer: WebGLFramebuffer | null,
    outputWidth: number,
    outputHeight: number,
    sourceWidth: number,
    sourceHeight: number,
    vertexArray: WebGLVertexArrayObject,
    intensity?: number
  ): void {
    const program = this.ensureNativeFxaaFinalizeProgram();
    this.host.lifecycle.bindOutput(framebuffer, outputWidth, outputHeight);
    this.host.gl.useProgram(program);
    this.host.gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    this.host.gl.uniform1i(this.uniformLocation(program, "u_source"), 0);
    this.host.gl.uniform2f(this.uniformLocation(program, "u_texelSize"), 1 / sourceWidth, 1 / sourceHeight);
    this.host.gl.uniform2f(this.uniformLocation(program, "u_outputTexel"), 1 / outputWidth, 1 / outputHeight);
    this.host.gl.uniform1f(this.uniformLocation(program, "u_aaIntensity"), antiAliasStrength(intensity));
    this.host.gl.drawArrays(this.host.gl.TRIANGLES, 0, 3);
  }

  /**
   * SMAA 1x on the legacy chain: edges -> weights -> neighbourhood blend, the same programs as the v2 S11 stage
   * (`post/shaders/smaa.glsl.ts`). `sourceTexture` is the finished display-encoded frame at source size; the blend
   * writes `framebuffer` at the output size (the blend's taps step one source texel).
   */
  executeNativeSmaa(
    sourceTexture: WebGLTexture,
    framebuffer: WebGLFramebuffer | null,
    outputWidth: number,
    outputHeight: number,
    sourceWidth: number,
    sourceHeight: number,
    vertexArray: WebGLVertexArrayObject,
    edgeMode: SmaaEdgeMode | undefined,
    intensity: number | undefined,
    modules: LegacySmaaModules
  ): void {
    const gl = this.host.gl;
    const resources = this.ensureSmaaResources(sourceWidth, sourceHeight);
    const { area, search } = this.ensureSmaaLookupTextures(modules.textures);
    this.smaaEdgesProgram ??= this.createFullscreenProgram(modules.glsl.SMAA_EDGES_GLSL, "webgl2-legacy-smaa-edges", true);
    this.smaaWeightsProgram ??= this.createFullscreenProgram(modules.glsl.SMAA_WEIGHTS_GLSL, "webgl2-legacy-smaa-weights", true);
    this.smaaBlendProgram ??= this.createFullscreenProgram(modules.glsl.SMAA_BLEND_GLSL, "webgl2-legacy-smaa-blend", true);
    const texel = [1 / sourceWidth, 1 / sourceHeight] as const;

    this.host.lifecycle.bindOutput(resources.framebuffers[0], sourceWidth, sourceHeight);
    gl.useProgram(this.smaaEdgesProgram);
    gl.bindVertexArray(vertexArray);
    this.bindFullscreenTexture(0, sourceTexture);
    gl.uniform1i(this.uniformLocation(this.smaaEdgesProgram, "u_color"), 0);
    gl.uniform1i(this.uniformLocation(this.smaaEdgesProgram, "u_edgeMode"), smaaEdgeModeIndex(edgeMode));
    gl.uniform2f(this.uniformLocation(this.smaaEdgesProgram, "u_resolution"), texel[0], texel[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    this.host.lifecycle.bindOutput(resources.framebuffers[1], sourceWidth, sourceHeight);
    gl.useProgram(this.smaaWeightsProgram);
    this.bindFullscreenTexture(0, resources.textures[0]);
    this.bindFullscreenTexture(1, area);
    this.bindFullscreenTexture(2, search);
    gl.uniform1i(this.uniformLocation(this.smaaWeightsProgram, "u_edges"), 0);
    gl.uniform1i(this.uniformLocation(this.smaaWeightsProgram, "u_area"), 1);
    gl.uniform1i(this.uniformLocation(this.smaaWeightsProgram, "u_search"), 2);
    gl.uniform2f(this.uniformLocation(this.smaaWeightsProgram, "u_resolution"), texel[0], texel[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    this.host.lifecycle.bindOutput(framebuffer, outputWidth, outputHeight);
    gl.useProgram(this.smaaBlendProgram);
    this.bindFullscreenTexture(0, resources.textures[1]);
    this.bindFullscreenTexture(1, sourceTexture);
    gl.uniform1i(this.uniformLocation(this.smaaBlendProgram, "u_weights"), 0);
    gl.uniform1i(this.uniformLocation(this.smaaBlendProgram, "u_color"), 1);
    gl.uniform2f(this.uniformLocation(this.smaaBlendProgram, "u_resolution"), texel[0], texel[1]);
    gl.uniform1f(this.uniformLocation(this.smaaBlendProgram, "u_aaIntensity"), antiAliasStrength(intensity));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.host.stateCache.invalidate();
  }

  ensureSmaaLookupTextures(lookups: LegacySmaaModules["textures"]): { readonly area: WebGLTexture; readonly search: WebGLTexture } {
    if (this.smaaAreaTexture && this.smaaSearchTexture) return { area: this.smaaAreaTexture, search: this.smaaSearchTexture };
    const gl = this.host.gl;
    const textureUnit0 = this.host.lifecycle.captureTextureUnit0();
    const created: WebGLTexture[] = [];
    try {
      const upload = (pixels: Uint8Array, filter: number): WebGLTexture => {
        const texture = gl.createTexture();
        if (!texture) throw new RenderDeviceError("Failed to allocate WebGL2 SMAA lookup texture", "WEBGL_ALLOCATION_FAILED");
        created.push(texture);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, pixels.length, 1, 0, gl.RED, gl.UNSIGNED_BYTE, pixels);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return texture;
      };
      const area = upload(lookups.generateSmaaAreaData(), gl.LINEAR);
      const search = upload(lookups.generateSmaaSearchData(), gl.NEAREST);
      this.smaaAreaTexture = area;
      this.smaaSearchTexture = search;
      return { area, search };
    } catch (error) {
      for (const texture of created) gl.deleteTexture(texture);
      throw error;
    } finally {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      this.host.lifecycle.restoreTextureUnit0(textureUnit0);
      this.host.stateCache.invalidate();
    }
  }

  ensureSmaaResources(width: number, height: number): NonNullable<WebGL2LegacyPostPipeline["smaaResources"]> {
    const current = this.smaaResources;
    if (current && current.width === width && current.height === height) return current;
    this.disposeSmaaResources();
    const gl = this.host.gl;
    const textureUnit0 = this.host.lifecycle.captureTextureUnit0();
    const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const textures: WebGLTexture[] = [];
    const framebuffers: WebGLFramebuffer[] = [];
    try {
      for (let index = 0; index < 2; index += 1) {
        const texture = gl.createTexture();
        const fb = gl.createFramebuffer();
        if (texture) textures.push(texture);
        if (fb) framebuffers.push(fb);
        if (!texture || !fb) throw new RenderDeviceError("Failed to allocate WebGL2 SMAA targets", "WEBGL_ALLOCATION_FAILED", { width, height, index });
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (status !== gl.FRAMEBUFFER_COMPLETE) {
          throw new RenderDeviceError("WebGL2 SMAA framebuffer status is invalid", "FRAMEBUFFER_INVALID", { width, height, index, status });
        }
      }
      const resources = { width, height, textures: [textures[0]!, textures[1]!] as const, framebuffers: [framebuffers[0]!, framebuffers[1]!] as const };
      this.smaaResources = resources;
      return resources;
    } catch (error) {
      for (const texture of textures) gl.deleteTexture(texture);
      for (const fb of framebuffers) gl.deleteFramebuffer(fb);
      throw error;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
      this.host.lifecycle.restoreTextureUnit0(textureUnit0);
      this.host.stateCache.invalidate();
    }
  }

  disposeSmaaResources(): void {
    if (!this.smaaResources) return;
    for (const texture of this.smaaResources.textures) this.host.gl.deleteTexture(texture);
    for (const fb of this.smaaResources.framebuffers) this.host.gl.deleteFramebuffer(fb);
    this.smaaResources = null;
  }

  createFullscreenProgram(fragmentSource: string, label: string, withUv = false): WebGLProgram {
    // `withUv`: the S11 SMAA programs read `v_uv` (the v2 graph's fullscreen varying); the triangle covers [0, 2] so
    // the visible [0, 1] range maps to the frame.
    const vertex = this.host.device.compileShader(this.host.gl.VERTEX_SHADER, `#version 300 es
precision highp float;
${withUv ? "out vec2 v_uv;\n" : ""}void main() {
  vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
${withUv ? "  v_uv = position;\n" : ""}  gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}
`, label);
    const fragment = this.host.device.compileShader(this.host.gl.FRAGMENT_SHADER, fragmentSource, label);
    const program = this.host.gl.createProgram();
    if (!program) {
      this.host.gl.deleteShader(vertex);
      this.host.gl.deleteShader(fragment);
      throw new RenderDeviceError("Failed to allocate WebGL2 fullscreen shader program", "WEBGL_ALLOCATION_FAILED", { label });
    }
    this.host.gl.attachShader(program, vertex);
    this.host.gl.attachShader(program, fragment);
    this.host.gl.linkProgram(program);
    this.host.counters.programCompiles += 1;
    this.host.gl.deleteShader(vertex);
    this.host.gl.deleteShader(fragment);
    if (!this.host.gl.getProgramParameter(program, this.host.gl.LINK_STATUS)) {
      const log = this.host.gl.getProgramInfoLog(program) ?? "Unknown fullscreen shader link error";
      this.host.gl.deleteProgram(program);
      throw new RenderDeviceError("WebGL2 fullscreen shader link failed", "SHADER_LINK_FAILED", { label, log });
    }
    return program;
  }

  /**
   * The legacy `color-grade` pass's `.cube` LUT as an RGBA8 TEXTURE_3D (uploaded once per source, LRU 4), or null when
   * the pass carries none. The lattice is sampled with the half-texel remap, as the v2 S10b stage does.
   */
  legacyGradeLutTexture(options: Readonly<Record<string, unknown>>): { readonly texture: WebGLTexture; readonly intensity: number } | null {
    const lut = options["lut"] as { readonly source?: unknown; readonly data?: { readonly size?: unknown; readonly data?: unknown }; readonly intensity?: unknown } | undefined;
    if (!lut || typeof lut.source !== "string" || !lut.data || !Number.isInteger(lut.data.size) || !(lut.data.data instanceof Float32Array)) return null;
    const gl = this.host.gl;
    let texture = this.legacyGradeLuts.get(lut.source);
    if (texture) {
      this.legacyGradeLuts.delete(lut.source);
      this.legacyGradeLuts.set(lut.source, texture);
    } else {
      const n = lut.data.size as number;
      const values = lut.data.data;
      const bytes = new Uint8Array(n * n * n * 4);
      for (let i = 0; i < bytes.length; i += 1) {
        const v = values[i] ?? 1;
        bytes[i] = Math.round(Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0)) * 255);
      }
      const created = gl.createTexture();
      if (!created) throw new RenderDeviceError("Legacy grade LUT texture allocation failed", "WEBGL_ALLOCATION_FAILED");
      gl.activeTexture(gl.TEXTURE0 + 3);
      gl.bindTexture(gl.TEXTURE_3D, created);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, n, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_3D, null);
      gl.activeTexture(gl.TEXTURE0);
      texture = created;
      this.legacyGradeLuts.set(lut.source, texture);
      while (this.legacyGradeLuts.size > 4) {
        const [oldest, value] = this.legacyGradeLuts.entries().next().value!;
        this.legacyGradeLuts.delete(oldest);
        gl.deleteTexture(value);
      }
    }
    const intensity = typeof lut.intensity === "number" && Number.isFinite(lut.intensity) ? Math.min(1, Math.max(0, lut.intensity)) : 1;
    return { texture, intensity };
  }

  ensureLdrPostprocessProgram(variant: LdrProgramVariant): WebGLProgram {
    const key = ldrVariantKey(variant);
    const cached = this.ldrPostprocessPrograms.get(key);
    if (cached) return cached;
    const vertex = this.host.device.compileShader(this.host.gl.VERTEX_SHADER, `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = position;
  gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}
`, "webgl2-ldr-postprocess");
    const fragment = this.host.device.compileShader(this.host.gl.FRAGMENT_SHADER, ldrFragmentSource(variant), "webgl2-ldr-postprocess");
    const program = this.host.gl.createProgram();
    if (!program) {
      this.host.gl.deleteShader(vertex);
      this.host.gl.deleteShader(fragment);
      throw new RenderDeviceError("Failed to allocate WebGL2 LDR postprocess shader", "WEBGL_ALLOCATION_FAILED");
    }
    this.host.gl.attachShader(program, vertex);
    this.host.gl.attachShader(program, fragment);
    this.host.gl.linkProgram(program);
    this.host.counters.programCompiles += 1;
    this.host.gl.deleteShader(vertex);
    this.host.gl.deleteShader(fragment);
    if (!this.host.gl.getProgramParameter(program, this.host.gl.LINK_STATUS)) {
      const log = this.host.gl.getProgramInfoLog(program) ?? "Unknown LDR postprocess shader link error";
      this.host.gl.deleteProgram(program);
      throw new RenderDeviceError("WebGL2 LDR postprocess shader link failed", "SHADER_LINK_FAILED", { log });
    }
    this.ldrPostprocessPrograms.set(key, program);
    return program;
  }
}

function bloomNumberOption(options: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = options[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RenderDeviceError(`Bloom ${key} must be a finite number.`, "INVALID_POSTPROCESS_OPTIONS", { key, value });
  }
  return value;
}

/** The legacy `color-grade` pass's resolved S10 linear grade (`legacyChainGradeFields`), when well-formed. */
function legacyLinearGradeOf(options: Readonly<Record<string, unknown>>): {
  readonly whiteBalance: readonly [number, number, number]; readonly lift: readonly [number, number, number]; readonly gamma: readonly [number, number, number];
  readonly gain: readonly [number, number, number]; readonly shadows: readonly [number, number, number]; readonly midtones: readonly [number, number, number];
  readonly highlights: readonly [number, number, number];
} | undefined {
  const grade = options["linearGrade"] as Record<string, unknown> | undefined;
  if (!grade || typeof grade !== "object") return undefined;
  const keys = ["whiteBalance", "lift", "gamma", "gain", "shadows", "midtones", "highlights"] as const;
  for (const key of keys) {
    const row = grade[key];
    if (!Array.isArray(row) || row.length < 3 || row.slice(0, 3).some((v) => typeof v !== "number" || !Number.isFinite(v))) {
      throw new RenderDeviceError(`Legacy color-grade linearGrade.${key} must be three finite numbers.`, "INVALID_POSTPROCESS_OPTIONS", { key });
    }
  }
  return grade as unknown as ReturnType<typeof legacyLinearGradeOf>;
}

function colorSpaceId(value: string): number {
  return value === "srgb" ? 1 : 0;
}

function depthOfFieldNumberOption(options: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = options[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RenderDeviceError(`Depth-of-field ${key} must be a finite number.`, "INVALID_POSTPROCESS_OPTIONS", { key, value });
  }
  return value;
}

function motionBlurNumberOption(options: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = options[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RenderDeviceError(`Motion blur ${key} must be a finite number.`, "INVALID_POSTPROCESS_OPTIONS", { key, value });
  }
  return value;
}

function normalizeLdrDepthRange(range: { readonly near: number; readonly far: number } | undefined): {
  readonly near: number;
  readonly far: number;
} {
  const near = range && Number.isFinite(range.near) && range.near > 0 ? range.near : 0.1;
  const far = range && Number.isFinite(range.far) && range.far > near ? range.far : 1000;
  return { near, far };
}

/**
 * Composite response for the native bloom. Flag-on (`excess`, §6.6): the
 * normalized pyramid weights sum to 1 and nothing else scales the halo, so an
 * excess E composites as E · intensity ("no hidden gain"). Flag-off keeps the
 * legacy `resolveBloomPyramidResponseGain` heuristic (deleted in Phase 8).
 */
export function nativeBloomResponseGain(plan: BloomPyramidPlan, options: Pick<NativeBloomOptions, "excess">): number {
  return options.excess === true ? 1 : resolveBloomPyramidResponseGain(plan);
}

export function normalizeNativeBloomOptions(options: Readonly<Record<string, unknown>>): NativeBloomOptions {
  // PRD-03 §7.2 carve (0b-2): flag-on (`v2` stamp) accepts the HDR option
  // ranges — threshold [0,64], `knee` ratio [0,1] — and drops the
  // `softKnee ≤ 0.5` throw. §7.1 deprecated fields map while the
  // transitional legacy chain still executes: `knee` feeds the soft-knee
  // slot (§6.6 `threshold × kneeRatio` absolute width), authored
  // `scatter`/`radius` map onto the legacy `radius` integer, and
  // `maxIntensity`/`antiBlowout`/`clampLuminance`/`quality`/`shoulder` are
  // accepted and ignored (deprecation diagnostics live in the bridge).
  const v2 = options["v2"] === true;
  const threshold = bloomNumberOption(options, "threshold", 0.75);
  const intensity = bloomNumberOption(options, "intensity", 0.35);
  const knee = bloomNumberOption(options, "knee", NaN);
  const scatter = bloomNumberOption(options, "scatter", NaN);
  const radius = Number.isFinite(scatter)
    ? Math.round(scatter)
    : bloomNumberOption(options, "radius", 1);
  if (threshold < 0 || threshold > (v2 ? 64 : 1)) {
    throw new RenderDeviceError(
      v2 ? "Bloom threshold must be finite and in [0, 64]." : "Bloom threshold must be finite and in [0, 1].",
      "INVALID_POSTPROCESS_OPTIONS",
      { threshold }
    );
  }
  if (intensity < 0) {
    throw new RenderDeviceError("Bloom intensity must be finite and non-negative.", "INVALID_POSTPROCESS_OPTIONS", { intensity });
  }
  if (!Number.isInteger(radius) || radius < 0 || radius > 16) {
    throw new RenderDeviceError("Bloom radius must be an integer in [0, 16].", "INVALID_POSTPROCESS_OPTIONS", { radius });
  }
  if (v2 && Number.isFinite(knee) && (knee < 0 || knee > 1)) {
    throw new RenderDeviceError("Bloom knee must be finite and in [0, 1].", "INVALID_POSTPROCESS_OPTIONS", { knee });
  }
  const authoredSoftKnee = bloomNumberOption(options, "softKnee", 0);
  const softKnee = v2 && Number.isFinite(knee) ? Math.min(0.5, threshold * knee) : authoredSoftKnee;
  if (!v2 && (!(authoredSoftKnee >= 0) || authoredSoftKnee > 0.5)) {
    throw new RenderDeviceError("Bloom softKnee must be finite and in [0, 0.5].", "INVALID_POSTPROCESS_OPTIONS", { softKnee });
  }
  const shoulder = bloomNumberOption(options, "shoulder", 0);
  if (!(shoulder >= 0) || shoulder > 1) {
    throw new RenderDeviceError("Bloom shoulder must be finite and in [0, 1].", "INVALID_POSTPROCESS_OPTIONS", { shoulder });
  }
  let quality: BloomQualityPreset;
  try {
    // Flag-on S9: an unauthored quality runs the 5-mip pyramid (the
    // UnrealBloomPass-class wide halo) instead of the single 1-scale blur,
    // whose few-pixel fringe left the halo below one display LSB.
    quality = v2 && options.quality === undefined ? "cinematic" : normalizeBloomQualityPreset(options.quality);
  } catch {
    throw new RenderDeviceError("Bloom quality must be one of performance|balanced|cinematic.", "INVALID_POSTPROCESS_OPTIONS", { quality: options.quality });
  }
  const spread = bloomNumberOption(options, "spread", 0.7);
  if (v2 && (!(spread >= 0) || spread > 1)) {
    throw new RenderDeviceError("Bloom spread must be finite and in [0, 1].", "INVALID_POSTPROCESS_OPTIONS", { spread });
  }
  const signalTexture = options["signalTexture"] instanceof Texture && !options["signalTexture"].disposed
    ? options["signalTexture"] : undefined;
  return {
    threshold, intensity, radius, quality, softKnee, shoulder,
    ...(v2 ? { excess: true as const, spread, ...(options["selective"] === true && signalTexture ? { selective: true as const, signalTexture } : {}) } : {})
  };
}

function normalizeNativeDepthOfFieldOptions(options: Readonly<Record<string, unknown>>): NativeDepthOfFieldOptions {
  const focusDepth = depthOfFieldNumberOption(options, "focusDepth", 0.5);
  const focusRange = depthOfFieldNumberOption(options, "focusRange", 0.12);
  const maxRadius = depthOfFieldNumberOption(options, "maxRadius", 2);
  if (focusDepth < 0 || focusDepth > 1) {
    throw new RenderDeviceError("Depth-of-field focusDepth must be finite and in [0, 1].", "INVALID_POSTPROCESS_OPTIONS", { focusDepth });
  }
  if (focusRange < 0.001 || focusRange > 1) {
    throw new RenderDeviceError("Depth-of-field focusRange must be finite and in [0.001, 1].", "INVALID_POSTPROCESS_OPTIONS", { focusRange });
  }
  if (!Number.isInteger(maxRadius) || maxRadius < 0 || maxRadius > 8) {
    throw new RenderDeviceError("Depth-of-field maxRadius must be an integer in [0, 8].", "INVALID_POSTPROCESS_OPTIONS", { maxRadius });
  }
  return { focusDepth, focusRange, maxRadius };
}

function normalizeNativeMotionBlurOptions(
  options: Readonly<Record<string, unknown>>,
  width: number,
  height: number
): NativeMotionBlurOptions {
  const samples = motionBlurNumberOption(options, "samples", 5);
  const scale = motionBlurNumberOption(options, "scale", 1);
  if (options.temporal) {
    if (!Number.isInteger(samples) || samples < 2 || samples > 16 || scale < 0 || scale > 8) throw new RenderDeviceError("Invalid motion blur samples/scale", "INVALID_POSTPROCESS_OPTIONS");
    return { samples, scale, temporal: options.temporal as TemporalGpuBindings };
  }
  const value = options.velocity;
  if (!(value instanceof Float32Array) && !Array.isArray(value)) {
    throw new RenderDeviceError("Motion blur requires a velocity Float32Array or number array.", "WEBGL_LDR_POSTPROCESS_VELOCITY_REQUIRED");
  }
  const velocity = value instanceof Float32Array ? value : new Float32Array(value as number[]);
  if (velocity.length !== width * height * 2) {
    throw new RenderDeviceError("Motion blur velocity must contain width * height * 2 float samples.", "INVALID_POSTPROCESS_OPTIONS", {
      expectedLength: width * height * 2,
      actualLength: velocity.length
    });
  }
  if (!Number.isInteger(samples) || samples < 2 || samples > 16) {
    throw new RenderDeviceError("Motion blur samples must be an integer in [2, 16].", "INVALID_POSTPROCESS_OPTIONS", { samples });
  }
  if (scale < 0 || scale > 8) {
    throw new RenderDeviceError("Motion blur scale must be finite and in [0, 8].", "INVALID_POSTPROCESS_OPTIONS", { scale });
  }
  return { samples, scale, velocity };
}

function normalizeNativeOutlineOptions(options: Readonly<Record<string, unknown>>): NativeOutlineOptions {
  const width = outlineNumberOption(options, "width", 1);
  const threshold = outlineNumberOption(options, "threshold", 0.22);
  const opacity = outlineNumberOption(options, "opacity", 0.85);
  const value = options.color;
  const sourceColor = value === undefined ? [255, 188, 64, 255] : value;
  if (
    !Array.isArray(sourceColor)
    || (sourceColor.length !== 3 && sourceColor.length !== 4)
    || sourceColor.some((channel) => typeof channel !== "number" || !Number.isFinite(channel) || channel < 0 || channel > 255)
  ) {
    throw new RenderDeviceError("Outline color must contain three or four finite channels in [0, 255].", "INVALID_POSTPROCESS_OPTIONS", { color: value });
  }
  if (!Number.isInteger(width) || width < 1 || width > 6) {
    throw new RenderDeviceError("Outline width must be an integer in [1, 6].", "INVALID_POSTPROCESS_OPTIONS", { width });
  }
  if (threshold < 0 || threshold > 4) {
    throw new RenderDeviceError("Outline threshold must be finite and in [0, 4].", "INVALID_POSTPROCESS_OPTIONS", { threshold });
  }
  if (opacity < 0 || opacity > 1) {
    throw new RenderDeviceError("Outline opacity must be finite and in [0, 1].", "INVALID_POSTPROCESS_OPTIONS", { opacity });
  }
  const color: readonly [number, number, number, number] = [
    sourceColor[0] as number,
    sourceColor[1] as number,
    sourceColor[2] as number,
    (sourceColor[3] ?? 255) as number
  ];
  return { width, threshold, opacity, color };
}

function normalizeNativeSsaoOptions(options: Readonly<Record<string, unknown>>): NativeSsaoOptions {
  const rawRadius = ssaoNumberOption(options, "radius", 2);
  const radius = rawRadius > 0 && rawRadius < 1
    ? Math.max(1, Math.min(8, Math.round(rawRadius * 8)))
    : rawRadius;
  const intensity = ssaoNumberOption(options, "intensity", 0.38);
  const bias = ssaoNumberOption(options, "bias", 0.015);
  if (!Number.isInteger(radius) || radius < 1 || radius > 8) {
    throw new RenderDeviceError("SSAO radius must be an integer in [1, 8].", "INVALID_POSTPROCESS_OPTIONS", { radius: rawRadius });
  }
  if (intensity < 0 || intensity > 2) {
    throw new RenderDeviceError("SSAO intensity must be finite and in [0, 2].", "INVALID_POSTPROCESS_OPTIONS", { intensity });
  }
  if (bias < 0 || bias > 0.25) {
    throw new RenderDeviceError("SSAO bias must be finite and in [0, 0.25].", "INVALID_POSTPROCESS_OPTIONS", { bias });
  }
  return { radius, intensity, bias };
}

function normalizeNativeSsrOptions(options: Readonly<Record<string, unknown>>): NativeSsrOptions {
  const intensity = ssrNumberOption(options, "intensity", 0.32);
  const maxDistance = ssrNumberOption(options, "maxDistance", 16);
  if (intensity < 0 || intensity > 2) {
    throw new RenderDeviceError("SSR intensity must be finite and in [0, 2].", "INVALID_POSTPROCESS_OPTIONS", { intensity });
  }
  if (!Number.isInteger(maxDistance) || maxDistance < 1 || maxDistance > 64) {
    throw new RenderDeviceError("SSR maxDistance must be an integer in [1, 64].", "INVALID_POSTPROCESS_OPTIONS", { maxDistance });
  }
  const projection = options["projection"];
  if (!(projection instanceof Float32Array)) throw new RenderDeviceError("Native SSR requires the actual frame projection or view-projection matrix.", "INVALID_POSTPROCESS_OPTIONS");
  const inverseProjection = invertSsrProjection(projection);
  return { intensity, maxDistance, projection, inverseProjection };
}

function normalizeNativeTaaOptions(
  options: Readonly<Record<string, unknown>>,
  width: number,
  height: number
): NativeTaaOptions {
  const blend = taaNumberOption(options, "blend", 0.18);
  if (options.temporal) {
    if (blend < 0 || blend > .95) throw new RenderDeviceError("Invalid TAA blend", "INVALID_POSTPROCESS_OPTIONS");
    return { blend, temporal: options.temporal as TemporalGpuBindings };
  }
  const history = options.history;
  if (!(history instanceof Uint8Array)) {
    throw new RenderDeviceError("TAA requires a Uint8Array history buffer.", "WEBGL_LDR_POSTPROCESS_HISTORY_REQUIRED");
  }
  if (history.byteLength !== width * height * 4) {
    throw new RenderDeviceError("TAA history must contain width * height * 4 RGBA bytes.", "INVALID_POSTPROCESS_OPTIONS", {
      expectedLength: width * height * 4,
      actualLength: history.byteLength
    });
  }
  if (blend < 0 || blend > 0.95) {
    throw new RenderDeviceError("TAA blend must be finite and in [0, 0.95].", "INVALID_POSTPROCESS_OPTIONS", { blend });
  }
  return { blend, history };
}

function numberOption(options: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = options[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function outlineNumberOption(options: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = options[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RenderDeviceError(`Outline ${key} must be a finite number.`, "INVALID_POSTPROCESS_OPTIONS", { key, value });
  }
  return value;
}

function ssaoNumberOption(options: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = options[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RenderDeviceError(`SSAO ${key} must be a finite number.`, "INVALID_POSTPROCESS_OPTIONS", { key, value });
  }
  return value;
}

function ssrNumberOption(options: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = options[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RenderDeviceError(`SSR ${key} must be a finite number.`, "INVALID_POSTPROCESS_OPTIONS", { key, value });
  }
  return value;
}

function stringOption(options: Readonly<Record<string, unknown>>, key: string, fallback: string): string {
  const value = options[key];
  return typeof value === "string" ? value : fallback;
}

function taaNumberOption(options: Readonly<Record<string, unknown>>, key: string, fallback: number): number {
  const value = options[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RenderDeviceError(`TAA ${key} must be a finite number.`, "INVALID_POSTPROCESS_OPTIONS", { key, value });
  }
  return value;
}

interface LinearVignette {
  readonly intensity: number;
  readonly smoothness: number;
  readonly roundness: number;
  readonly color: readonly [number, number, number];
}

/** The linear-light vignette a tone-mapping descriptor carries (`options.vignette`), or undefined when it is off. */
function linearVignetteOption(toneOptions: Readonly<Record<string, unknown>>): LinearVignette | undefined {
  const raw = toneOptions.vignette;
  if (raw === null || typeof raw !== "object") return undefined;
  const v = raw as { intensity?: unknown; smoothness?: unknown; roundness?: unknown; color?: unknown };
  const intensity = typeof v.intensity === "number" && Number.isFinite(v.intensity) ? v.intensity : 0;
  if (intensity <= 0) return undefined;
  const finite = (n: unknown, fallback: number): number => (typeof n === "number" && Number.isFinite(n) ? n : fallback);
  return {
    intensity,
    smoothness: finite(v.smoothness, 1),
    roundness: finite(v.roundness, 1),
    color: vignetteColorRgb(v.color)
  };
}

function toneMappingOperatorId(value: string, neutralCurve: NeutralToneCurveName = "legacy"): number {
  if (value === "neutral" && neutralCurve === "khronos") return 7;
  if (value === "linear") return 0;
  if (value === "reinhard") return 1;
  if (value === "aces") return 2;
  if (value === "cineon") return 8;
  if (value === "filmic") return 3;
  if (value === "uncharted2") return 4;
  if (value === "agx") return 5;
  return 6;
}

/* ------------------------------------------------------------------------- */
/* C-13 v2 seam (PRD-03 Phase 2, CCR-03-5)                                    */
/* ------------------------------------------------------------------------- */

/**
 * The §6.1 OUT stage adapted onto the proven native tone program (C-05
 * OutputPass stub): single tonemap operator + sRGB encode. `exposure`
 * defaults to the pipeline bag's §6.4 product — while the transitional
 * chain applies exposure here, the final graph applies it in S10 composite
 * and this pass receives `1`.
 */
export function createLegacyOutputPass(
  pipeline: PostPipelineOptions,
  base?: Readonly<Record<string, unknown>>,
  /** The authored vignette, folded into the OUT stage so it composes in linear light before the single tone map. */
  vignette?: PostPipelineOptions["vignette"]
): LdrPostprocessPassDescriptor {
  const operator = pipeline.toneMapping === "none" ? "linear" : pipeline.toneMapping;
  return {
    name: "tone-mapping",
    options: {
      ...(base ?? {}),
      ...(vignette ? { vignette } : {}),
      operator,
      exposure: pipeline.exposure,
      inputColorSpace: "srgb-linear",
      outputColorSpace: "srgb",
      // §6.1 OUT.dithering: false — the S12 finalize owns the triangular
      // dither; a second dither here would double-dither.
      ...(pipeline.dither === false ? { dithering: false } : {})
    }
  };
}

interface OutputPassRouteTone {
  readonly operator: AuraToneMappingOperatorLike;
  readonly vignette: OutputVignetteUniforms | undefined;
  /** The legacy `color-grade` descriptor, folded into the OutputPass epilogue (Display-P3 route only). */
  readonly colorGrade?: OutputColorGradeUniforms;
  /** A legacy `fxaa` descriptor: the v2 LDR tail runs its fused FXAA instead (Display-P3 route only). */
  readonly fxaa?: boolean;
}

const GRADE_RANGES: ReadonlyArray<readonly [keyof OutputColorGradeUniforms, number, number, number]> = [
  ["contrast", 1, 0, 3], ["temperature", 0, -1, 1], ["tint", 0, -1, 1], ["saturation", 1, 0, 3], ["vibrance", 0, -1, 1], ["vignette", 0, 0, 1]
];

/**
 * The legacy `color-grade` descriptor as OutputPass grade uniforms, or undefined when the epilogue cannot reproduce it
 * (sharpening samples neighbours; unknown or out-of-range fields keep the fused present, which validates them).
 */
function outputPassColorGrade(options: Readonly<Record<string, unknown>>): OutputColorGradeUniforms | undefined {
  const sharpening = options["sharpening"];
  if (sharpening !== undefined && sharpening !== 0) return undefined;
  const known = new Set<string>([...GRADE_RANGES.map(([name]) => name), "sharpening"]);
  if (Object.keys(options).some((key) => !known.has(key) && options[key] !== undefined)) return undefined;
  const grade: Record<string, number> = {};
  for (const [name, fallback, min, max] of GRADE_RANGES) {
    const raw = options[name];
    const value = raw === undefined ? fallback : raw;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) return undefined;
    grade[name] = value;
  }
  return grade as unknown as OutputColorGradeUniforms;
}

/**
 * The OutputPass HDR route (4.3.0) is opt-in: `globalThis.__A3D_HDR_OUTPUT_PASS__ = true` or `?hdrout=1`. It was proven on
 * software WebGL2 only; real GPUs rendered some scenes dark, so the shipped 4.2.0 fused present stays the default.
 */
export function hdrOutputPassEnabled(): boolean {
  const g = globalThis as { __A3D_HDR_OUTPUT_PASS__?: boolean; location?: { search?: string } };
  if (g.__A3D_HDR_OUTPUT_PASS__ === true) return true;
  try {
    return typeof g.location?.search === "string" && new URLSearchParams(g.location.search).get("hdrout") === "1";
  } catch {
    return false;
  }
}

/**
 * The linear-light vignette in the OUT stage (4.3.0) is opt-in: `globalThis.__A3D_LINEAR_VIGNETTE__ = true` or `?linearvig=1`.
 * It moved Aura Slam's frame (brighter, no S12 dither) and was proven on software WebGL2 only; the 4.2.0 display-space
 * vignette in the LDR tail is the default again.
 */
export function linearVignetteEnabled(): boolean {
  const g = globalThis as { __A3D_LINEAR_VIGNETTE__?: boolean; location?: { search?: string } };
  if (g.__A3D_LINEAR_VIGNETTE__ === true) return true;
  try {
    return typeof g.location?.search === "string" && new URLSearchParams(g.location.search).get("linearvig") === "1";
  } catch {
    return false;
  }
}

/** rgba16f colour attachments need EXT_color_buffer_float or EXT_color_buffer_half_float; fake hosts without a GL pass through. */
function halfFloatColorRenderable(host: WebGL2DeviceHost): boolean {
  const gl = (host as { gl?: { getExtension?: (name: string) => unknown } }).gl;
  if (typeof WebGL2RenderingContext === "undefined" || !(gl instanceof WebGL2RenderingContext)) return true;
  return Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
}

/** The OutputPass OUT-stage configuration for a v2 chain, or undefined when the chain needs the fused present. */
function outputPassRouteTone(
  passes: readonly LdrPostprocessPassDescriptor[],
  pipeline: PostPipelineOptions,
  source: RenderTarget,
  host: WebGL2DeviceHost,
  requirePolicy = false,
  /**
   * Display-P3 canvas requests only: fold a legacy `color-grade` descriptor into the OutputPass epilogue and hand an
   * `fxaa` descriptor to the v2 tail's fused FXAA. sRGB chains never set this, so their fused present is unchanged.
   */
  admitDisplayPasses = false,
  /** The v2 HDR stages produced a new depth-less target (the legacy SSR descriptor would be skipped), so S3 owns a declared SSR. */
  hdrStagesRan = false
): OutputPassRouteTone | undefined {
  if (source.colorTexture.format === "rgba8" || !host.device) return undefined;
  if ((!requirePolicy && !hdrOutputPassEnabled()) || !halfFloatColorRenderable(host)) return undefined;
  let colorGrade: OutputColorGradeUniforms | undefined;
  let fxaa = false;
  for (const pass of passes) {
    if (pass.name === ("tone-mapping" as LdrPostprocessPassName) || pass.name === ("bloom" as LdrPostprocessPassName)) continue;
    // The v2 S3 stage owns SSR when the pipeline declares it; the legacy descriptor's native pass only ever ran on the
    // depth-less HDR stage output and was skipped (WEBGL_LDR_POSTPROCESS_DEPTH_REQUIRED:ssr), so it adds nothing here.
    if (admitDisplayPasses && hdrStagesRan && pass.name === ("ssr" as LdrPostprocessPassName) && pipeline.ssr) continue;
    if (admitDisplayPasses && pass.name === ("color-grade" as LdrPostprocessPassName) && !colorGrade) {
      colorGrade = outputPassColorGrade(pass.options ?? {});
      if (colorGrade) continue;
    }
    if (admitDisplayPasses && pass.name === ("fxaa" as LdrPostprocessPassName) && !fxaa
        && (pipeline.antiAliasing === "off" || pipeline.antiAliasing === "msaa" || pipeline.antiAliasing === "fxaa" || pipeline.antiAliasing === "taa")) {
      fxaa = true;
      continue;
    }
    return undefined;
  }
  const tonePass = passes.find((pass) => pass.name === ("tone-mapping" as LdrPostprocessPassName));
  const whitePoint = tonePass?.options?.whitePoint;
  if (whitePoint !== undefined && whitePoint !== 1) return undefined;
  const operator: AuraToneMappingOperatorLike = pipeline.toneMapping === "none" ? "linear" : pipeline.toneMapping;
  if (!TONE_MAP_OPERATOR_FUNCTIONS[operator]) return undefined;
  const vignette = linearVignetteOption({ vignette: pipeline.vignette });
  return {
    operator,
    vignette: vignette ? { intensity: vignette.intensity, smoothness: vignette.smoothness, roundness: vignette.roundness, color: vignette.color as [number, number, number] } : undefined,
    ...(colorGrade ? { colorGrade } : {}),
    ...(fxaa ? { fxaa: true } : {})
  };
}

/**
 * The neutral curve the v2 OUT stage's OutputPass runs. An sRGB chain presents opaque frames through the fused LDR shader,
 * whose `toneMapping: "neutral"` follows the device's selection (`output/neutralToneCurve.ts`: legacy per-channel unless
 * the plain look chose Khronos). Only an alpha-preserving request moves that chain onto this OutputPass, so it takes the
 * same curve: turning transparency on must not change colour. Display-P3 and `?hdrout=1` already present opaque frames
 * here with Khronos PBR Neutral, so they keep it (empty result: the OutputPass default), and opaque output is unchanged.
 */
export function outputPassNeutralCurve(
  pipeline: Pick<PostPipelineOptions, "alphaMode" | "outputColorSpace" | "toneMapping">,
  device: object | null | undefined
): { readonly neutralCurve?: NeutralToneCurveName } {
  const preservesAlpha = pipeline.alphaMode === "straight" || pipeline.alphaMode === "premultiplied";
  if (!preservesAlpha || pipeline.toneMapping !== "neutral" || pipeline.outputColorSpace === "display-p3" || hdrOutputPassEnabled()) return {};
  return { neutralCurve: neutralToneCurve(device) };
}

/** Diagnostic detail for a Display-P3 request that has no OutputPass route (appended to the fallback reason). */
function outputPassRouteBlocker(passes: readonly LdrPostprocessPassDescriptor[], pipeline: PostPipelineOptions, source: RenderTarget, host: WebGL2DeviceHost): string {
  if (source.colorTexture.format === "rgba8") return "ldr-scene-target";
  if (!halfFloatColorRenderable(host)) return "no-half-float-target";
  const operator = pipeline.toneMapping === "none" ? "linear" : pipeline.toneMapping;
  if (!TONE_MAP_OPERATOR_FUNCTIONS[operator]) return `tone-operator:${String(operator)}`;
  const tonePass = passes.find((pass) => pass.name === ("tone-mapping" as LdrPostprocessPassName));
  const whitePoint = tonePass?.options?.whitePoint;
  if (whitePoint !== undefined && whitePoint !== 1) return "white-point";
  const blocked = passes.filter((pass) => pass.name !== ("tone-mapping" as LdrPostprocessPassName) && pass.name !== ("bloom" as LdrPostprocessPassName))
    .map((pass) => pass.name === ("color-grade" as LdrPostprocessPassName) ? "color-grade(sharpening or invalid option)" : pass.name);
  return blocked.length ? `passes:${blocked.join(",")}` : "unknown";
}

/**
 * `executePostGraphWebGL2` — the C-13 device carve (CONTRACTS §3.1 /
 * PRD-03 §7.2). It receives the device's GL internals (the registered
 * `WebGL2DeviceHost`) plus the already-planned LDR descriptors, replaces
 * the legacy `tone-mapping` descriptor with `createLegacyOutputPass`,
 * stamps `v2` on bloom options (the §7.2 field-range carve), and runs the
 * proven native fused path. Phases 3–6 grow this seam stage-by-stage into
 * the real v2 GPU loop (S1–S12) without touching `WebGL2Device.ts`.
 */
/** Keep older v2 module providers working while capturing one release per acquisition. */
function acquireV2TargetForPresent(
  host: WebGL2DeviceHost,
  v2: typeof import("../post/v2Entry"),
  key: { readonly width: number; readonly height: number; readonly format: string }
): import("../post/PostResources").PostTargetLease {
  if (typeof v2.acquireV2TargetLease === "function") return v2.acquireV2TargetLease(host, key);
  const target = v2.acquireV2Target(host, key);
  let released = false;
  return { target, release: () => {
    if (released) return;
    released = true;
    v2.releaseV2Target(host, target);
  } };
}

export function executePostGraphWebGL2(
  host: WebGL2DeviceHost | null,
  source: RenderTarget,
  request: {
    readonly pipeline: PostPipelineOptions;
    readonly passes: readonly LdrPostprocessPassDescriptor[];
    /**
     * The deferred `post/v2Entry` module bag (import()ed by the async path —
     * the only `post/` GPU code edge in the renderer). Undefined on the sync
     * path; the transitional fused mapping does not need it.
     */
    readonly v2?: typeof import("../post/v2Entry");
    /** C-38 frame camera for the v2 HDR stages (S1/S2/S4) — Phase 3. */
    readonly cameraFrame?: FrameCamera;
    /** CCR-03-12 (Phase 6): `source`/`items`/`sceneDepth` for C-13 custom-pass callbacks. */
    readonly frameContext?: {
      readonly source: unknown;
      readonly items: readonly import("../ForwardPass").RenderItem[];
      readonly scopeId?: object;
      readonly diagnosticToken?: import("../renderer/PostDiagnosticsScope").PostDiagnosticToken;
      readonly sceneDepth: {
        readonly texture: import("../Texture").Texture | null;
        readonly available: boolean;
        readonly linearize: { readonly near: number; readonly far: number; readonly orthographic: boolean };
      };
    };
    /** Phase 4: flag-on TemporalHistory bindings (C-14 matrices + surfaces). */
    readonly temporal?: import("../TemporalHistory").TemporalGpuBindings;
    readonly deferHistory?: (completion: import("../renderer/RendererHost").PostHistoryCompletion) => void;
    readonly outputTarget?: RenderTarget;
    readonly depthRange?: { readonly near: number; readonly far: number };
    /** Row 22: S6 lens depth with the frame's dominant transparent surfaces (`renderer/DofTransparentDepth.ts`). */
    readonly dofLensDepth?: RenderTarget;
  }
): void {
  if (!host) {
    throw new RenderDeviceError("PostGraph v2 requires a WebGL2 device host.", "POST_GRAPH_V2_UNSUPPORTED");
  }
  const v2 = request.v2;
  const pipeline = request.pipeline;
  // This declaration concerns the texture *entering* OUT, after every HDR
  // stage and bloom/custom pass. It is a caller warranty, never an inference
  // from the desired destination alpha mode. Validate before running stages
  // so an unsupported/missing declaration cannot be lost to a fused fallback.
  const inputAlphaMode = pipeline.inputAlphaMode;
  if (inputAlphaMode !== undefined && inputAlphaMode !== "premultiplied") {
    throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED: expected premultiplied scene-linear opacity", "OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED");
  }
  if ((pipeline.alphaMode === "straight" || pipeline.alphaMode === "premultiplied") && inputAlphaMode !== "premultiplied") {
    throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNAVAILABLE: alpha-preserving output requires a premultiplied scene-linear source", "OUTPUT_INPUT_ALPHA_MODE_UNAVAILABLE");
  }
  if ((pipeline.alphaMode === undefined || pipeline.alphaMode === "opaque") && inputAlphaMode !== undefined) {
    throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED: opaque output uses the legacy coverage contract", "OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED");
  }
  // Only a renderer-validated signal may enable selective prefiltering.
  const bloomSignal = pipeline.bloom as { readonly selective?: unknown; readonly signalTexture?: unknown } | undefined;
  const selectiveRequested = bloomSignal?.selective === true;
  // Phase 3: real S1/S2/S4 + CA run on the HDR target before the fused
  // present; S10b/S11/S12 run as the LDR tail after it.
  let workSource = source;
  // R-03b: bloom composites inside the fused present, so `before-tonemap`
  // custom passes must run from its after-bloom hook to honour the §6.1 order
  // (S9/S10 bloom → before-tonemap → OUT). Without an active HDR bloom there
  // is nothing to order against and they stay in the HDR stage driver.
  const deferBeforeTonemap = Boolean(v2)
    && request.passes.some((pass) => pass.name === ("bloom" as LdrPostprocessPassName))
    && source.colorTexture.format !== "rgba8";
  let afterBloomStage: import("../post/v2Entry").DeferredAfterBloomStage | undefined;
  let workSourceLease: import("../post/PostResources").PostTargetLease | undefined;
  const historyCompletions: import("../renderer/RendererHost").PostHistoryCompletion[] = [];
  const deferTailHistory = request.deferHistory
    ? (completion: import("../renderer/RendererHost").PostHistoryCompletion) => historyCompletions.push(completion)
    : undefined;
  let afterBloomRan = false;
  if (v2) {
    const hdrResult = v2.runV2HdrStages(
      host, source, pipeline, request.cameraFrame, request.temporal, request.frameContext,
      { deferExposureCommit: true, retainOutputLease: true, ...(deferBeforeTonemap ? { deferBeforeTonemap: true } : {}),
        ...(request.dofLensDepth ? { dofLensDepth: request.dofLensDepth } : {}) }
    );
    workSource = hdrResult.target;
    workSourceLease = hdrResult.outputLease;
    afterBloomStage = hdrResult.afterBloom;
    if (hdrResult.exposureCompletion) historyCompletions.push(hdrResult.exposureCompletion);
  }
  const selectiveBloom = selectiveRequested && Boolean(v2) && workSource === source &&
    (source.sampleCount === 1 || (source instanceof WebGL2RenderTarget && source.selectiveMultisampleAttachments)) &&
    bloomSignal?.signalTexture instanceof Texture && bloomSignal.signalTexture === source.colorTextures?.[1] &&
    bloomSignal.signalTexture.width === source.width && bloomSignal.signalTexture.height === source.height;
  if (selectiveBloom) recordPostStage("S9:selective-bloom", request.frameContext?.diagnosticToken);
  else if (selectiveRequested) setSelectiveBloomSkipped(host.lifecycle.canvas, "signal-source-transformed");
  else if (request.passes.some((pass) => pass.name === "bloom" && pass.options["selective"] === true)) {
    setSelectiveBloomSkipped(host.lifecycle.canvas, "external-signal-unsupported");
  }
  const verifiedBloomOptions = (options: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => {
    const { selective: _selective, signalTexture: _signalTexture, ...ordinary } = options;
    return selectiveBloom ? { ...ordinary, selective: true, signalTexture: bloomSignal!.signalTexture } : ordinary;
  };
  let ldrTailTarget: RenderTarget | undefined;
  let ldrTailLease: import("../post/PostResources").PostTargetLease | undefined;
  let encodedSurface: EncodedDisplaySurfaceLease | undefined;
  let tailOutputScope: ReturnType<WebGL2DeviceHost["device"]["beginSrgbOutputFallbackScope"]> | undefined;
  const present = (): void => {
  let failed = false;
  try {
  // The vignette is a light falloff: it composes in linear light inside the single OUT
  // stage (before the one tone map and encode) instead of darkening display-referred
  // bytes in the LDR tail. The OUT stage always exists on this route — a tone-mapping
  // descriptor, or the linear OutputPass injected for `toneMapping: "none"`.
  const vignetteInOut = linearVignetteEnabled() && Boolean(pipeline.vignette)
    && (request.passes.some((pass) => pass.name === ("tone-mapping" as LdrPostprocessPassName)) || pipeline.toneMapping === "none");
  let tailPipeline: PostPipelineOptions = vignetteInOut ? { ...pipeline, vignette: undefined } : pipeline;
  // §6.9/T0-17 (FLAG-ON-4): on the v2 chain the HDR stages own their
  // effects — S2 GTAO (ssao), S6 (depth-of-field), S7 (motion-blur),
  // S5 (taa). The legacy twin must not double-run, and its native depth
  // read would throw WEBGL_LDR_POSTPROCESS_DEPTH_REQUIRED per frame on
  // the pooled depth-less stage output.
  const v2Passes = request.passes
    .filter((pass) => !(v2 && (
      (pipeline.ao && pass.name === ("ssao" as LdrPostprocessPassName))
      || (pipeline.dof && pass.name === ("depth-of-field" as LdrPostprocessPassName))
      || (pipeline.motionBlur && pass.name === ("motion-blur" as LdrPostprocessPassName))
      || ((pipeline.antiAliasing === "taa" || Boolean(pipeline.taa)) && pass.name === ("taa" as LdrPostprocessPassName))
    )));
  // The single tone map and sRGB encode run in the OutputPass whenever the remaining
  // descriptors are only bloom and tone mapping (every effect before them composes in
  // linear HDR); chains with legacy display-space kernels (ssr, outline, grade, fxaa
  // descriptors) or a non-default white point keep the fused present. A Display-P3
  // canvas request additionally admits a legacy colour grade (folded into the OutputPass
  // epilogue) and FXAA (run by the v2 tail); sRGB output never takes that route.
  const customTone = pipeline.toneMapping === "custom";
  const requiresOutputPolicy = customTone || pipeline.outputColorSpace === "display-p3" || (pipeline.alphaMode !== undefined && pipeline.alphaMode !== "opaque");
  const admitDisplayPasses = customTone || (pipeline.outputColorSpace === "display-p3" && !request.outputTarget);
  const outputPassTone = v2 ? outputPassRouteTone(v2Passes, pipeline, source, host, requiresOutputPolicy, admitDisplayPasses,
    workSource !== source && !(workSource as WebGL2RenderTarget).depthTextureHandle) : undefined;
  if (customTone && !outputPassTone) {
    throw new RenderDeviceError("This post chain cannot apply a custom HDR tone curve", "POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE");
  }
  if (outputPassTone?.fxaa) tailPipeline = { ...tailPipeline, antiAliasing: "fxaa" };
  // Use the original HDR source for the policy and protected RGB. Intervening
  // HDR filters are free to replace alpha and accumulate bloom.
  const materialSource = request.frameContext?.items.some(({ material }) => {
    const state = material && ("baseMaterial" in material ? material.baseMaterial : material).renderState;
    return state && (state.dithering !== undefined || state.toneMapped === false);
  }) ? source : undefined;
  const needsTail = Boolean(v2 && (materialSource || outputPassTone?.fxaa || v2.v2NeedsLdrTail(tailPipeline, request.frameContext?.diagnosticToken, request.frameContext?.scopeId)));
  ldrTailLease = needsTail && v2
    ? acquireV2TargetForPresent(host, v2, { width: source.width, height: source.height, format: "rgba8" })
    : undefined;
  ldrTailTarget = ldrTailLease?.target;
  // With a real S12 the fused OUT must not emit the legacy dither — the
  // finalize pass owns the single triangular dither for the frame.
  const pipelineForOut = needsTail && pipeline.dither !== false
    ? { ...pipeline, dither: false as const }
    : pipeline;
  const p3TailFallback = Boolean(ldrTailTarget && !request.outputTarget && pipeline.outputColorSpace === "display-p3");
  const requiresAlphaPolicy = pipeline.alphaMode !== undefined && pipeline.alphaMode !== "opaque";
  if (requiresOutputPolicy && !outputPassTone && (!p3TailFallback || requiresAlphaPolicy)) {
    // An alpha policy or an explicit offscreen target cannot be honored without the
    // OutputPass route. A P3-only canvas request degrades to the verified sRGB
    // fallback (recorded on the output negotiation, released in the finally).
    if (requiresAlphaPolicy || request.outputTarget) {
      throw new RenderDeviceError("The active post chain cannot apply the requested output color or alpha policy", "POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE");
    }
    if (!p3TailFallback) tailOutputScope = host.device.beginSrgbOutputFallbackScope(`Display-P3 is unavailable for this post chain: ${outputPassRouteBlocker(v2Passes, pipeline, source, host)}`);
  }
  // A P3 tail requires the explicit, frame-owned surface capability and a
  // snapshotted sequence whose stages preserve the encoded display gamut.
  // Older target-only providers and unadmitted effects keep the sRGB fallback.
  const p3TailPlan = p3TailFallback && outputPassTone && v2 && ldrTailLease
    && isExplicitEncodedPostLease(ldrTailLease, host.device)
    && typeof v2.prepareP3DisplayTail === "function" && typeof v2.acquireV2TargetLease === "function"
    ? v2.prepareP3DisplayTail(tailPipeline, request.frameContext?.diagnosticToken, request.frameContext?.scopeId)
    : undefined;
  let tailCanvasColorSpace: "srgb" | "display-p3" | undefined;
  if (ldrTailTarget && !request.outputTarget) {
    const canvasAlpha = host.device.getPresentationAlphaMode?.();
    if (pipeline.alphaMode && pipeline.alphaMode !== "opaque" && canvasAlpha !== pipeline.alphaMode) {
      throw new RenderDeviceError("Output alpha mode does not match the canvas", "OUTPUT_ALPHA_MODE_UNAVAILABLE", { requested: pipeline.alphaMode, active: canvasAlpha });
    }
    const verifiedCanvasAlpha = canvasAlpha === "opaque" || canvasAlpha === "straight" || canvasAlpha === "premultiplied";
    if (p3TailFallback) {
      tailOutputScope = p3TailPlan && verifiedCanvasAlpha
        ? host.device.beginP3DisplayOutputScope()
        : host.device.beginSrgbOutputFallbackScope(`Display-P3 is unavailable for the encoded postprocess tail: ${
          !outputPassTone ? outputPassRouteBlocker(v2Passes, pipeline, source, host)
            : !verifiedCanvasAlpha ? "canvas-alpha-unverified"
            : (typeof v2?.p3DisplayTailBlocker === "function" ? v2.p3DisplayTailBlocker(tailPipeline, request.frameContext?.diagnosticToken, request.frameContext?.scopeId) : undefined) ?? "display-surface-unavailable"}`);
    }
    const result = tailOutputScope?.negotiation ?? host.device.negotiateOutputColorSpace(pipeline.outputColorSpace ?? "srgb");
    if (result.active !== "srgb" && result.active !== "display-p3") {
      throw new RenderDeviceError("The postprocess tail has no verified drawing-buffer color space", "OUTPUT_COLOR_SPACE_UNAVAILABLE");
    }
    tailCanvasColorSpace = result.active;
    if (result.active === "display-p3") {
      if (!p3TailPlan || !ldrTailLease) throw new RenderDeviceError("A Display-P3 tail requires an owned encoded surface", "OUTPUT_COLOR_SPACE_UNAVAILABLE");
      const scratchAlpha = pipeline.alphaMode === "straight" || pipeline.alphaMode === "premultiplied" ? "straight" : "opaque";
      encodedSurface = issueEncodedDisplaySurface(ldrTailLease, host.device, scratchAlpha);
      tailPipeline = p3TailPlan;
    } else if (p3TailFallback) {
      tailPipeline = { ...tailPipeline, outputColorSpace: "srgb" };
    }
  }
  if (v2 && outputPassTone) {
    const bloomPass = v2Passes.find((pass) => pass.name === ("bloom" as LdrPostprocessPassName));
    const owned: Array<import("../post/PostResources").PostTargetLease> = [];
    try {
      let current: RenderTarget = workSource;
      if (bloomPass) {
        const bloomLease = acquireV2TargetForPresent(host, v2, { width: source.width, height: source.height, format: "rgba16f" });
        const bloomed = bloomLease.target;
        owned.push(bloomLease);
        host.post.presentHdrBloom(workSource, verifiedBloomOptions(bloomPass.options), bloomed, Boolean(pipeline.ao));
        current = bloomed;
        if (afterBloomStage) {
          afterBloomRan = true;
          current = afterBloomStage.run(bloomed as unknown as import("../post/v2Stages").PostColorInput) as unknown as RenderTarget;
        }
      } else {
        (host.resolveMultisampleTarget as (target: WebGL2RenderTarget, discardMultisample?: boolean) => void)(
          workSource as WebGL2RenderTarget,
          true
        );
      }
      // Bind the final destination first: the OutputPass restores the previously bound target, so the
      // frame ends on the default framebuffer (or the explicit output target), never on an HDR target.
      host.device.setRenderTarget(request.outputTarget ?? null);
      // `dither: false`: the S12 finalize owns the one triangular dither when a tail exists, and
      // the fused OUT this replaces never dithered; the chain's output must not change.
      const outputColorSpace = tailCanvasColorSpace ?? pipeline.outputColorSpace;
      const outputOptions = {
        toneMapping: outputPassTone.operator,
        ...(customTone ? { customToneCurve: pipeline.customToneCurve } : {}),
        exposure: pipelineForOut.exposure,
        dithering: false,
        deferMaterialOutput: !!materialSource,
        backgroundCoverage: false,
        fullCoverage: true,
        outputColorSpace,
        // Display effects consume straight alpha; associate only at S12.
        alphaMode: ldrTailTarget && pipeline.alphaMode === "premultiplied" ? "straight" : pipeline.alphaMode,
        inputAlphaMode,
        ...(vignetteInOut && outputPassTone.vignette ? { vignette: outputPassTone.vignette } : {}),
        ...(outputPassTone.colorGrade ? { colorGrade: outputPassTone.colorGrade } : {}),
        ...outputPassNeutralCurve(pipeline, host.device)
      } as const;
      const outputPass = outputPassForDevice(host.device);
      if (encodedSurface && ldrTailTarget) {
        executeOutputPassToEncodedDisplaySurface(outputPass, current, null, outputOptions, ldrTailTarget, encodedSurface);
      } else {
        outputPass.execute(current, null, outputOptions, ldrTailTarget ?? request.outputTarget ?? "canvas");
      }
    } finally {
      for (const lease of owned) lease.release();
    }
    if (ldrTailTarget) {
      v2.runV2LdrTail(host, ldrTailTarget, tailPipeline, request.outputTarget, request.frameContext, encodedSurface, deferTailHistory, materialSource);
      tailOutputScope?.assertCurrent();
    }
    host.device.setRenderTarget(request.outputTarget ?? null);
    recordPostStage("out:output-pass", request.frameContext?.diagnosticToken);
    return;
  }
  const mappedPasses = v2Passes
    .map((pass) => {
    if (pass.name === ("tone-mapping" as LdrPostprocessPassName)) {
      return createLegacyOutputPass(pipelineForOut, pass.options, vignetteInOut ? pipeline.vignette : undefined);
    }
    if (pass.name === ("bloom" as LdrPostprocessPassName)) {
      return { name: pass.name, options: { ...verifiedBloomOptions(pass.options), v2: true } } as LdrPostprocessPassDescriptor;
    }
    return pass;
  });
  // T0-17/FLAG-ON-4: the pooled HDR-stage output carries no depth texture —
  // any remaining native depth pass would throw
  // WEBGL_LDR_POSTPROCESS_DEPTH_REQUIRED per frame; degrade it to a
  // recorded skip instead.
  const workSourceDepthless = workSource !== source && !(workSource as WebGL2RenderTarget).depthTextureHandle;
  const depthSkippedPasses = workSourceDepthless
    ? mappedPasses.filter((pass) => {
      if (pass.name === "depth-of-field" || pass.name === "ssao" || pass.name === "ssr") {
        recordPostSkipped(`WEBGL_LDR_POSTPROCESS_DEPTH_REQUIRED:${pass.name}`, request.frameContext?.diagnosticToken);
        return false;
      }
      return true;
    })
    : mappedPasses;
  // T0-17/FLAG-ON-3: `output.toneMapping:'none'` drops the legacy tone pass,
  // but an HDR workSource (HDR stages ran, or an rgba16f forward target)
  // still needs the §6.1 OUT stage to reach LDR — inject the linear
  // OutputPass (createLegacyOutputPass maps 'none' to the linear operator)
  // instead of throwing WEBGL_LDR_POSTPROCESS_FORMAT_UNSUPPORTED per frame.
  const passes = pipeline.toneMapping === "none" && !depthSkippedPasses.some((pass) => pass.name === ("tone-mapping" as LdrPostprocessPassName))
    ? [...depthSkippedPasses, createLegacyOutputPass(pipelineForOut, undefined, vignetteInOut ? pipeline.vignette : undefined)]
    : depthSkippedPasses;
    host.post.presentLdrPostprocess(workSource, {
      passes,
      ...(ldrTailTarget ?? request.outputTarget ? { outputTarget: ldrTailTarget ?? request.outputTarget } : {}),
      toneMappingDefaults: { outputColorSpace: "srgb", ...(needsTail && materialSource ? { deferMaterialOutput: true } : {}) },
      depthRange: {
        near: request.depthRange?.near ?? request.pipeline.depthRange?.near ?? 0.1,
        far: request.depthRange?.far ?? request.pipeline.depthRange?.far ?? 1000
      },
      ...(afterBloomStage ? {
        afterBloom: (input: LdrPresentColorInput) => {
          afterBloomRan = true;
          return afterBloomStage!.run(input);
        }
      } : {})
    }, Boolean(pipeline.ao));
    if (afterBloomStage && !afterBloomRan) {
      // The present declined the hook (no HDR bloom reached it): the deferred
      // passes were never applied. Surface it instead of dropping silently.
      recordPostSkipped("POSTPROCESS_AFTER_BLOOM_UNUSED:before-tonemap-custom-passes", request.frameContext?.diagnosticToken);
    }
  if (ldrTailTarget && v2) {
    v2.runV2LdrTail(host, ldrTailTarget, tailPipeline, request.outputTarget, request.frameContext, encodedSurface, deferTailHistory, materialSource);
    tailOutputScope?.assertCurrent();
  }
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    const errors: unknown[] = [];
    const release = (action: () => void): void => { try { action(); } catch (error) { errors.push(error); } };
    release(() => afterBloomStage?.release());
    if (workSourceLease) release(() => workSourceLease!.release());
    else if (v2 && workSource !== source) release(() => v2.releaseV2Target(host, workSource));
    if (ldrTailLease) release(() => ldrTailLease!.release());
    if (tailOutputScope) release(() => tailOutputScope!.release());
    if (errors.length && !failed) throw new AggregateError(errors, "Post presentation resource release failed");
  }
  };
  try {
    present();
    for (const completion of historyCompletions) {
      if (request.deferHistory) request.deferHistory(completion);
      else completion.commit();
    }
  } catch (error) {
    for (const completion of historyCompletions) {
      try { completion.abort(); } catch { /* Preserve the original presentation failure. */ }
    }
    throw error;
  }
}

/**
 * Native bloom bright-extract fragment (exported for the glslang unit gate).
 * HDR sources: flag-on (`u_excess`) keeps the §6.6 soft-knee excess over
 * threshold; flag-off keeps the legacy full-colour gate. LDR sources use the
 * packed bright LUT.
 *
 * This ordinary program is unchanged by selective bloom and always runs with
 * `u_bloomSelective = 0` (an HDR alpha weight is never enabled). A verified
 * selective frame uses `BLOOM_BRIGHT_EXTRACT_SELECTIVE_GLSL` instead.
 */
export const BLOOM_BRIGHT_EXTRACT_GLSL = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_brightLut;
uniform int u_hdr;
uniform float u_threshold;
uniform float u_softKnee;
uniform int u_excess;
uniform int u_bloomSelective;
out vec4 outColor;
${BLOOM_WEIGHT_GLSL}
uvec4 byteTexel(sampler2D source, ivec2 coordinate) {
  return uvec4(texelFetch(source, coordinate, 0) * 255.0 + 0.5);
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  if (u_hdr == 1) {
    vec4 source = texelFetch(u_source, pixel, 0);
    float luma = dot(source.rgb, vec3(0.2126, 0.7152, 0.0722));
    if (u_excess == 1) {
      // PRD-03 §6.6 soft-knee threshold weight (bloom.glsl prefilter twin):
      // keep only the excess over threshold — quadratic inside the knee,
      // linear above it — so bloom energy is proportional to the excess.
      // u_softKnee is the absolute knee width (threshold × knee ratio).
      // GU47 E-C (EC-7): selective bloom weights the excess by the material
      // bloom weight in alpha (exactly 1.0 when u_bloomSelective is 0).
      float knee = max(u_softKnee, 0.0);
      float soft = clamp(luma - u_threshold + knee, 0.0, 2.0 * knee);
      soft = soft * soft / (4.0 * knee + 1e-5);
      float excessWeight = max(soft, luma - u_threshold) / max(luma, 1e-5) * auraBloomWeight(source.a, u_bloomSelective);
      outColor = vec4(source.rgb * excessWeight, source.a);
      return;
    }
    float kneeLow = max(u_threshold - u_softKnee, 0.0);
    float kneeHigh = min(u_threshold + u_softKnee, 1.0);
    float weight = u_softKnee <= 0.0
      ? (luma >= u_threshold ? 1.0 : 0.0)
      : smoothstep(kneeLow, kneeHigh, luma);
    outColor = source * weight;
    return;
  }
  uvec4 source = byteTexel(u_source, pixel);
  uint colorIndex = (source.r << 16u) | (source.g << 8u) | source.b;
  uint byteIndex = colorIndex >> 3u;
  uint texelIndex = byteIndex >> 2u;
  ivec2 lutCoordinate = ivec2(
    int(texelIndex % ${BLOOM_BRIGHT_LUT_WIDTH}u),
    int(texelIndex / ${BLOOM_BRIGHT_LUT_WIDTH}u)
  );
  uvec4 packed = byteTexel(u_brightLut, lutCoordinate);
  uint component = byteIndex & 3u;
  uint packedByte = component == 0u
    ? packed.r
    : component == 1u
      ? packed.g
      : component == 2u
        ? packed.b
        : packed.a;
  bool bright = ((packedByte >> (colorIndex & 7u)) & 1u) == 1u;
  outColor = bright ? vec4(source) / 255.0 : vec4(0.0);
}
`;

/**
 * Selective-bloom twin of `BLOOM_BRIGHT_EXTRACT_GLSL`, used only when the
 * renderer verified this frame's separate signal attachment (`u_bloomWeights`:
 * half-weighted linear radiance, resolved with the HDR colour). The soft-knee
 * excess is still measured on the unweighted colour; only the extracted colour
 * is weighted. HDR alpha keeps its coverage and indirect-light meanings.
 */
export const BLOOM_BRIGHT_EXTRACT_SELECTIVE_GLSL = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_brightLut;
uniform sampler2D u_bloomWeights;
uniform int u_hdr;
uniform float u_threshold;
uniform float u_softKnee;
uniform int u_excess;
uniform int u_bloomSelective;
out vec4 outColor;
uvec4 byteTexel(sampler2D source, ivec2 coordinate) {
  return uvec4(texelFetch(source, coordinate, 0) * 255.0 + 0.5);
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  if (u_hdr == 1) {
    vec4 source = texelFetch(u_source, pixel, 0);
    float luma = dot(source.rgb, vec3(0.2126, 0.7152, 0.0722));
    if (u_excess == 1) {
      float knee = max(u_softKnee, 0.0);
      float soft = clamp(luma - u_threshold + knee, 0.0, 2.0 * knee);
      soft = soft * soft / (4.0 * knee + 1e-5);
      vec3 bloomColor = u_bloomSelective == 1 ? 2.0 * texelFetch(u_bloomWeights, pixel, 0).rgb : source.rgb;
      float excessWeight = max(soft, luma - u_threshold) / max(luma, 1e-5);
      outColor = vec4(bloomColor * excessWeight, source.a);
      return;
    }
    float kneeLow = max(u_threshold - u_softKnee, 0.0);
    float kneeHigh = min(u_threshold + u_softKnee, 1.0);
    float weight = u_softKnee <= 0.0
      ? (luma >= u_threshold ? 1.0 : 0.0)
      : smoothstep(kneeLow, kneeHigh, luma);
    outColor = source * weight;
    return;
  }
  uvec4 source = byteTexel(u_source, pixel);
  uint colorIndex = (source.r << 16u) | (source.g << 8u) | source.b;
  uint byteIndex = colorIndex >> 3u;
  uint texelIndex = byteIndex >> 2u;
  ivec2 lutCoordinate = ivec2(
    int(texelIndex % ${BLOOM_BRIGHT_LUT_WIDTH}u),
    int(texelIndex / ${BLOOM_BRIGHT_LUT_WIDTH}u)
  );
  uvec4 packed = byteTexel(u_brightLut, lutCoordinate);
  uint component = byteIndex & 3u;
  uint packedByte = component == 0u
    ? packed.r
    : component == 1u
      ? packed.g
      : component == 2u
        ? packed.b
        : packed.a;
  bool bright = ((packedByte >> (colorIndex & 7u)) & 1u) == 1u;
  outColor = bright ? vec4(source) / 255.0 : vec4(0.0);
}
`;

/** Selective-bloom twin of the fused HDR prefilter + level-0 downsample (`ensureBloomPrefilterDownsampleProgram`). */
export const BLOOM_PREFILTER_DOWNSAMPLE_SELECTIVE_GLSL = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_source;
uniform sampler2D u_bloomWeights;
uniform float u_threshold;
uniform float u_softKnee;
uniform int u_excess;
uniform int u_bloomSelective;
out vec4 outColor;
vec4 a3dFinite(vec4 c) { return (any(isnan(c)) || any(isinf(c))) ? vec4(0.0) : c; }
vec4 extractTexel(ivec2 pixel) {
  vec4 source = texelFetch(u_source, pixel, 0);
  float luma = dot(source.rgb, vec3(0.2126, 0.7152, 0.0722));
  if (u_excess == 1) {
    float knee = max(u_softKnee, 0.0);
    float soft = clamp(luma - u_threshold + knee, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee + 1e-5);
    vec3 bloomColor = u_bloomSelective == 1 ? 2.0 * texelFetch(u_bloomWeights, pixel, 0).rgb : source.rgb;
    float excessWeight = max(soft, luma - u_threshold) / max(luma, 1e-5);
    return vec4(bloomColor * excessWeight, source.a);
  }
  float kneeLow = max(u_threshold - u_softKnee, 0.0);
  float kneeHigh = min(u_threshold + u_softKnee, 1.0);
  float weight = u_softKnee <= 0.0
    ? (luma >= u_threshold ? 1.0 : 0.0)
    : smoothstep(kneeLow, kneeHigh, luma);
  return source * weight;
}
void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * 2;
  vec4 sum = a3dFinite(extractTexel(base)) + a3dFinite(extractTexel(base + ivec2(1, 0)))
    + a3dFinite(extractTexel(base + ivec2(0, 1))) + a3dFinite(extractTexel(base + ivec2(1, 1)));
  outColor = sum * 0.25;
}
`;

/**
 * @internal Depth-convention uniforms of the WebGL2 depth-reading post kernels:
 * reversed 1 when the frame stores reversed depth, zeroToOne 1 when its
 * projection (and so the stored depth) is zero-to-one.
 */
export function legacyPostDepthUniforms(convention: { readonly mode: string; readonly clipRange: string } | undefined): { readonly reversed: 0 | 1; readonly zeroToOne: 0 | 1 } {
  return { reversed: convention?.mode === "reversed" ? 1 : 0, zeroToOne: convention?.clipRange === "zero-to-one" ? 1 : 0 };
}

// The blur reads either a ready mip or its LINEAR, CLAMP_TO_EDGE parent.
// Clamp on the destination grid first. On an exactly halved axis the two
// half-texel offsets hit texel centres, so a single linear fetch averages
// both. Odd axes retain both offsets from the standalone box shader.
const BLOOM_BLUR_SOURCE_GLSL = `
vec4 boxTap(vec2 uv) {
  vec4 c = textureLod(u_source, uv, 0.0);
  return (any(isnan(c)) || any(isinf(c))) ? vec4(0.0) : c;
}
vec4 sourcePixel(ivec2 coordinate) {
  ivec2 p = clamp(coordinate, ivec2(0), u_size - ivec2(1));
  ivec2 src = textureSize(u_source, 0);
  if (all(equal(src, u_size))) return texelFetch(u_source, p, 0);
  vec2 uv = (vec2(p) + 0.5) / vec2(u_size);
  vec2 e = 0.5 / vec2(src);
  if (src.x == 2 * u_size.x) e.x = 0.0;
  if (src.y == 2 * u_size.y) e.y = 0.0;
  if (e.x == 0.0 && e.y == 0.0) return boxTap(uv);
  vec4 pair = boxTap(uv - e) + boxTap(uv + e);
  if (e.x == 0.0 || e.y == 0.0) return pair * 0.5;
  return (pair + boxTap(uv + vec2(e.x, -e.y)) + boxTap(uv + vec2(-e.x, e.y))) * 0.25;
}
`;
