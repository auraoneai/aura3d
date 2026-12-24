import { depthOutputHook } from "./shaders/depthOutput";
import { withBlurShutter, withBlurVelocity, withoutReactiveMotion } from "./renderer/callOptions";
import { OUTPUT_HOOK_FEATURE } from "./ShaderTemplateHooks";
import type { ShaderGraphDocument, ShaderGraphTarget } from "./program/ShaderGraphCompiler";
import type { TemporalFrameOptions, TemporalHistory } from "./TemporalHistory";
import { planForwardAttachments, type InspectedView, type ViewAttachment } from "./renderer/ViewResourcePlan";
import { prepareSsaa, SupersamplingPass } from "./renderer/Supersampling";
import { bindPostContactFrame } from "./post/CustomPassTextures";
import { clearSsrGuides, hasSsrGuides, isSsrTarget, registerSsrTarget } from "./post/SsrMaterialGuides";
import type { VelocityCoverage } from "./forward/Velocity";
import { collectEnvironmentBackground, collectEnvironmentFog, EnvironmentLightingCache } from "./renderer/Background";
import { applyRendererOwnedStaticBatching, applyRendererOwnedStaticMeshConsolidation, cullExplicitRenderItems, culledCastersReachingView, disposeBatchPlanCacheFor, explicitCullingFrustum, hasNoBatchSensitiveHooks } from "./renderer/CullingBatching";
import { isTrustedBatchExecutionDevice } from "./renderer/BatchExecutionTrust";
import { GaussianSplatColorComposite } from "./GaussianSplatColorComposite";
import { WeightedTransparency, weightedTransparencyState, type WeightedTransparencyPhase } from "./transparency/WeightedTransparency";
import { rendererDeviceIsLost, subscribeRendererDeviceLost, subscribeRendererDeviceRestored } from "./renderer/DeviceLifecycle";
import { contextLossSupport, forceDeviceContextLoss, forceDeviceContextRestore, type ContextLossSupport } from "./renderer/ContextLossControl";
import { createRendererFrameHooks, toFrameCamera } from "./renderer/FrameGraph";
import type { FrameProjectionMetadata } from "./renderer/FrameGraph";
import type { DepthConvention } from "./DepthConvention";
import { applyFrameDepthConvention, preferredFrameDepthStorage, recordFrameDepthStorage, reversedFrameUsesZeroToOne, zeroToOneReversedRasterCamera, type RasterCameraMatrices } from "./renderer/FrameDepthConvention";
import { frameContributors, potentiallyActiveFrameContributors, type AuraFramePhase, type FrameCamera, type FrameContributorContext, type TransparentQueueItem } from "./contracts/frameGraph";
import {
  assertPrd07RendererOperation, beginPrd07RendererOperation, beginPrd07RendererView,
  disposePrd07RendererAuthority, endPrd07RendererOperation, endPrd07RendererView, preparePrd07RendererView,
  prd07RendererContextSnapshot, prd07RendererLegacyFog, producePrd07RendererContext, registerPrd07RendererContext, takePrd07RendererOperation,
  type Prd07RendererOperation, type Prd07RendererView
} from "./vfx/Prd07RendererBridge";
import {
  applyRegisteredNativeWetnessMaterialCpu,
  createRegisteredProbeSkyPass,
  disposeRegisteredPrd07GpuSimsForOwner,
  isRegisteredPrd07ForwardFogActive,
  readRegisteredPrd07WetnessState,
  type ProbeSkyPassLike,
  type WetnessUniformStateLike
} from "./program/StockRegistries";
import type { AuraSkySpecLike } from "./contracts/atmosphere";
import { isTrustedQrFlags, type QrFlagName, type QrFlags } from "./contracts/core";
import { FrameCapture, type NativeFrameCapture } from "./renderer/FrameCapture";
import { RendererPostprocessPipeline, collectPostprocess, createPostprocessDiagnostics, resolvePostprocessTargetFormat, linearHdrWithoutTone, nativeDofConflicts, blurAloneReadsVelocity, motionBlurShutter, postReadsReactive, postprocessRequiresDepthTexture, validateNativeDofRoute, webgpuAutoExposureRequested, webgpuDepthOfFieldRequested, webgpuMultisampledDepthServesPost, webgpuNativeDepthPassesCover, webgpuNativeDofGap } from "./renderer/PostprocessExecution";
import { postprocessSceneClearColor } from "./renderer/postprocessClearColor";
import type { PostHistoryCompletion, RendererHost } from "./renderer/RendererHost";
import { createRenderer } from "./renderer/RendererFactory";
import { trackGeometries, geometryCount, resetGeometryCount } from "./renderer/GeometryStats";
import { beginRendererPrecompileRequest } from "./renderer/PrecompileRequest";
import { collectItemBounds, isIterable, renderableWorldBounds, sceneFromSource, toMat4 } from "./renderer/RenderShared";
import { RendererShadowOrchestrator, collectForwardShadowMap, collectRendererShadowOptions } from "./renderer/ShadowOrchestration";
import { shadowFrameCamera, type Prd02BridgeFrameCamera } from "./shadows/Prd02ShadowBridge";
import { cameraDepthOf, standardViewProjection } from "./shadows/DirectionalCascadeFitter";
import { type RenderSource } from "./contracts/renderSource";
import { createClippingBinding, validateClippingGroup, type ClippingGroupInput, type ClippingScope } from "./ClippingPlanes";
import { assertDepthClippingSupported, depthAlphaNeedsRasterCamera, skipWebGPUPointDepthCaster } from "./DepthPass";
import { beginPackedLoopFrame, createEngineBatchInstanceItem, createEnginePackedBatchItem, expandLogicalBatchItems, hasCombinedDrawIntent, isEngineBatchInstanceItem, isEnginePackedBatchItem, packedLoopMemberFor, transferBatchMembers, transferPackedLoopMember, type PackedLoopFrame } from "./batching/BatchMembers";
import { Bounds3 as SceneBounds3, Camera, DirectionalLight, Light, PerspectiveCamera, PointLight, Scene, SpotLight, TransformNode, identityMat4, invertMat4, multiplyMat4, orthographicMat4, perspectiveMat4, transformPoint, toMathMat4, type Mat4, type Vec3, type SceneNode } from "@aura3d/scene";
import { Frustum, type Ray } from "@aura3d/math";
import { createRenderDevice, type RenderBackendOptions } from "./RenderBackend";
import { PortableShaderMaterial } from "./PortableShaderMaterial";
import { drawsAfterSceneDepthCopy } from "./forward/sceneDepthBinding";
import { copyFramebuffer, type FramebufferCopyOptions } from "./renderer/FramebufferCopy";
import { type DrawCommand, type LdrPostprocessPassDescriptor, type NativeWebGPUDofFrame, type PendingProgramDraw, type RenderDevice, RenderDeviceError, type RenderDeviceDiagnostics, type RenderTarget, type RenderTargetDescriptor, type UniformValue } from "./RenderDevice";
import { ENVIRONMENT_BACKGROUND_COLOR_RESOURCE, EnvironmentBackgroundPass, type EnvironmentBackgroundOptions } from "./EnvironmentBackgroundPass";
import { authorizeRendererStaticUnlitPairs, ForwardPass, forwardProgramPreflights, sameForwardFeatureInputs, staticForwardFeatureInputs, type EnvironmentLightingOptions, type ForwardEnvironmentFogOptions, type ForwardShadowMapOptions, type RenderItem, type RenderMaterial, type SkinningPaletteBinding, type SelectiveBloomFrame } from "./ForwardPass";
import { CascadedShadowMaps, CascadedShadowPass, shadowCameraFitViewProjectionMatrix } from "./CascadedShadowMaps";
import { type CollectedLight, LightCollector } from "./LightCollector";
import { Geometry, type Bounds3 } from "./Geometry";
import { type MorphTargetDelta } from "./MorphTarget";
import { computeSkinnedGeometryBounds, computeSkinnedMorphTargetWeightedBounds } from "./SkinningBounds";
import { noteRequestedSamples } from "./DeviceRuntime";
import { guardRenderPassTarget, RenderGraph } from "./RenderGraph";
import { resourceDisposalPending } from "./ResourceLifecycle";
import { PostStageTrace, type PostStageTraceSession, type PostStageTraceEvent } from "./renderer/PostStageTrace";
import {
  FrameInspectionTiming, bindFrameInspectionView, closeFrameInspectionView,
  type InspectionGpuTimingSnapshot, type InspectionTimingCapture
} from "./quality/FrameInspectionTiming";
import { rasterCustomCamera } from "./forward/customCamera";
import { frameStatsForDevice, gpuTimingUnavailableReason } from "./quality/DeviceProbe";
import { RenderPipeline } from "./RenderPipeline";
import { ShaderModule } from "./ShaderModule";
import { VertexBuffer } from "./VertexBuffer";
import { packedUvSetFromShaderName, VertexFormat, vertexFormatHasUvSet } from "./VertexFormat";
import { BloomPass, FXAAPass, ToneMappingPass, bloomFloatPixels, bloomPixels, chromaticAberrationPixels, colorGradePixels, contactShadowPixels, createDepthTextureBinding, depthOfFieldPixels, filmGrainPixels, fusedLdrPostprocessPixels, fxaaPixels, motionBlurPixels, outlinePixels, ssaoPixels, ssrPixels, taaPixels, toneMapFloatPixels, toneMapPixels, volumetricLightPixels, writePostProcessPixels, type BloomOptions, type ChromaticAberrationOptions, type ColorGradeOptions, type ContactShadowPostProcessOptions, type DepthTextureBinding, type DepthOfFieldOptions, type FXAAOptions, type FilmGrainOptions, type FusedLdrPostProcessPass, type FusedLdrPostProcessScratch, type MotionBlurOptions, type OutlineOptions, type SSAOOptions, type SSROptions, type TAAOptions, type ToneMappingOptions, type VolumetricLightOptions } from "./PostProcessPass";
import { bindRendererSsrProjection, createRendererPostprocessPasses, createRendererPostprocessPlanDiagnostics, type RendererPostProcessPassName, type RendererPostProcessPassPlan, type RendererPostprocessPlanDiagnostics, type RendererPostprocessPlanOptions, type RendererPostprocessTargetFormat } from "./RendererPostprocessPlan";
import { DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME, type ShaderLibrary } from "./ShaderLibraryCore";
import { ShadowMap, type ShadowFilterKernel, type ShadowMapOptions } from "./ShadowMap";
import { ShadowPass } from "./ShadowPass";
import { Sampler } from "./Sampler";
import { type Texture, type TextureFormat } from "./Texture";
import { TextureBinding } from "./TextureBinding";
import { computeOrthographicCameraFrame, computePerspectiveCameraFrame, type OrthographicCameraFrameOptions, type PerspectiveCameraFrameOptions } from "./CameraFraming";
import { ResolutionGovernor } from "./ResolutionGovernor";
import { frameStatsSlot, type FrameStatsLike } from "./contracts/device";
import { resolveCanvasPixelRatio, watchDevicePixelRatio, type AuraResolutionOptions } from "./renderer/PixelRatio";
import type { AuraQualityTier, AuraQualityTierSettings } from "./contracts/quality";
import { QUALITY_TIERS } from "./contracts/quality";
import { prd11LiveQualityTier, type LiveQualityTierSource } from "./quality/liveTier";
import { MaterialInstance } from "./MaterialInstance";
import { PBRMaterial } from "./PBRMaterial";
import { UnlitMaterial } from "./UnlitMaterial";
import { renderStateHasExtendedCommandFields, type RenderState } from "./Material";
import { linearizeWebGPUDepthSample, type WebGPULinearDepthProjection } from "./post/WebGPULinearDepthMath";
import { nativeDofVertexColorSupported, validateWebGPUDepthOfFieldOptions } from "./webgpu/WebGPUDepthOfFieldValidation";
import { webgpuNativeDepthPostStages } from "./post/WebGPUNativeDepthStages";
import type { DofOptions } from "./post/PostGraph";
import type { PostPipelineOptions } from "./contracts/post";
import { materialLobes } from "./contracts/materialLobes";
import { shaderFeaturesFor } from "./contracts/program";
import { WIDE_GAMUT_COLOR } from "./program/alphaHash";
import { hasWideGamutColor } from "./wideGamutColor";
import { featuresForGeometry, materialRoutesToGeneratedProgram, PROGRAM_LAMBERT_FEATURE, plainDiffuse, withLiveAlphaCutoff } from "./program/MaterialFeatures";
import { selectShaderFeatureBits } from "./program/FeatureSelect";
import { directMultiscatterModel } from "./program/directMultiscatter";
import { DEPTH_COVERAGE_FEATURE, normalizeProgramFeatures, PROGRAM_OUTPUT_SRGB_FEATURE, PROGRAM_REVERSED_FOG_DEPTH_FEATURE, PROGRAM_TRANSPARENCY_FEATURE } from "./program/ProgramFeatures";
import { PROGRAM_OUTPUT_TONE_FEATURE, directOutputTone } from "./output/directOutputTone";
import { programKey } from "./program/ProgramKey";
import type { ProgramFeatures } from "./contracts/program";
import { collectWarmupFeatures, ProgramWarmup, type WarmupInput } from "./program/ProgramWarmup";
import { PRD01_FORWARD_TARGET, PRD03_EXPOSURE, beginRendererQrFlagBinding, rendererQrFlags, setRendererQrFlags, withRendererQrFlags, withRendererQrFrameBegin, withRendererQrProofAccess,
  installRendererPostOwner, removeRendererPostOwner, withRendererPostAccess } from "./renderer/FrameGraph";
import { bindGodRayShadow } from "./renderer/GodRayShadow";
import { recordBloomSelection } from "./renderer/BloomSelection";
import { clearTaaHistoryWrites, consumePostV2Presented, consumeTaaHistoryWritten, recordPostSkipped, postSkippedReasons, setSelectiveBloomSkipped } from "./renderer/postSkipped";
import { createSelectiveBloomTarget, selectiveBloomDecline, selectiveBloomRequested, selectiveContributorContract, setSelectiveSignalDrawBuffer, transferUnmergedBloomWeights, type SelectiveBloomTarget } from "./renderer/SelectiveBloom";
import { webgl2DeviceHost } from "./webgl2/Counters";
import { postDiagnostics, type PostDiagnosticSnapshot, type PostDiagnosticToken } from "./renderer/PostDiagnosticsScope";
import { disposeRendererProgramCaches, qrCoreGeneratorOn, qrCoreOutputOn, qrGeneratedProgramsOn, qrMaterialsLobeProgramsOn, rendererOutputPass, rendererProgramCache } from "./renderer/qrSubFlags";
import { resolveCoreOutputPostRoute, withCoreOutputOff, type CoreOutputPostSkipped } from "./renderer/coreOutputPostRoute";
import { applyPrd02EnvironmentUniforms, assertForwardClippingSupported, beginForwardSkinningPaletteFrame, forwardDrawReplaySafe, forwardWeightedReplaySafe, forwardWeightedReplayUnsafeReason, weightedItemIneligibility, forwardFogMode, forwardItemBucket, forwardLightBuckets, forwardPassFeatureAxes, generatedSkinningForGeometry, hasActiveSpecularResponse, hasForwardDrawHooks, nativeUnlitPrimitiveForGeometry, physicalVertexColorsForGeometry, prd02IblEnvironmentAvailable, selectiveItemsDecline, sortForwardRenderItems, splitForwardItems, type ForwardPassOptions } from "./ForwardPass";
import { MAX_DIRECT_LIGHTS } from "./LightUniforms";
import { PRD02_IBL_FEATURE } from "./contracts/environment";
import { setOutputAlphaPreserving } from "./output/outputAlphaPreservation";
import { prd02ItemIrradianceBindings, prd02ItemProbeBindings } from "./probes/ProbeBoxProjection";
import { inheritProbeSourceOwner } from "./probes/ProbeSourceOwner";
import { ADVANCED_LIGHTING_BINDING, advancedLightingFeatures, advancedLightingItemBinding, type AdvancedLightingFrame } from "./lighting/AdvancedLightingBindings";
import { PhotometricFrameResources, type PhotometricFrameIdentity, type PhotometricFrameLease, type PhotometricProfileIssue } from "./lighting/PhotometricFrameResources";
import type { ProjectedSpotFrameLease, ProjectedSpotResource } from "./lighting/ProjectedSpotBindings";
import type { ProjectedSpotIssue } from "./ForwardPass";
import { withLivePhysicalMapFeatures } from "./materials/PhysicalFeatures";
import { prepareLobeTexturePacks } from "./materials/LobeTexturePack";

import { defaultShaderLibraryBuiltinsUnmodified, isUnmodifiedDefaultShaderLibrary } from "./renderer/TrustedShaderLibrary";

const LEAN_DEFAULT_SHADER_LIBRARIES = Symbol.for("@aura3d/rendering/lean-default-shader-libraries/v1");

/** Built-in programs intact, extra registrations (custom shaders) allowed: the weighted-transparency library check. */
function isWeightedShaderLibrary(library: ShaderLibrary): boolean {
  return isTrustedDefaultShaderLibrary(library) || defaultShaderLibraryBuiltinsUnmodified(library);
}

function isTrustedDefaultShaderLibrary(library: ShaderLibrary): boolean {
  if (isUnmodifiedDefaultShaderLibrary(library)) return true;
  const map = (globalThis as Record<symbol, WeakMap<ShaderLibrary, number> | undefined>)[LEAN_DEFAULT_SHADER_LIBRARIES];
  return map?.get(library) === library.getRevision();
}
import { InterleavedTransparentPass } from "./renderer/InterleavedTransparentPass";
import { assertScalarVolumeFrameCurrent, assertScalarVolumeRoute, drawScalarVolumeOnWebGPU, scalarVolumeTransparentItems, snapshotScalarVolumeDraws, type ScalarVolumeDrawRecord } from "./renderer/ScalarVolumeFrame";
import { drawScalarVolumeOnWebGL2 } from "./webgl2/ScalarVolumeHost";
import { isTrustedTransmissionCapturePass, itemReportsTransmissionLobe, prd04TransmissionDiagnostics, releaseTransmissionFrame, releaseTransmissionScope, releaseTransmissionView, type Prd04TransmissionDiagnostics } from "./forward/transmissionTargetStore";
import { setContactShadowMask } from "./forward/contactShadowMaskStore";
import { ensureSceneDepthCopyTarget, SceneDepthCopyPass } from "./renderer/SceneDepthCopyPass";
import { motionSceneDepth } from "./renderer/motionSceneDepth";
import { particleSceneDepthDemanded } from "./vfx/ParticleDepthDemand";
import { probeHdrTargetFormat, DEFAULT_TONE_MAPPING, type AuraToneMappingOperatorLike, type OutputOverlayUniforms } from "./contracts/output";
import { FORWARD_DIRECT_LIGHT_CAPACITY, resolveForwardClusteredLighting } from "./forward/Lighting";
import { ClusteredForwardTexturePool, DynamicLightScheduler, type ClusteredLightingPolicy, type ClusteredForwardLightingOptions } from "./ClusteredForwardLighting";
import { assertRendererFeatures, createRendererFeatureReport, type RendererFeature, type RendererFeatureReport } from "./RendererFeatureGates";
import { armFirstFrameGate, notifyFirstFramePresented } from "./environment/FirstFrameGate";
import { batchStaticRenderItems, type StaticBatchOptions, type StaticBatchInput } from "./SceneOptimization";
import { createStaticMeshConsolidationCache, type MeshConsolidationInput, type MeshConsolidationOptions } from "./MeshConsolidation";
import type { DeferredPipeline, NativeDeferredAttachments, NativeDrawingDiagnostics, NativeDrawingOwner, NativeDrawingScene } from "./webgpu/DeferredPipeline";
import type { DeferredProbeLease } from "./webgpu/DeferredProbe";
import type { RenderPass, RenderPassContext } from "./RenderPass";
import type { MeshletPipeline } from "./webgpu/MeshletPipeline";
import type { VisibilityBufferPipeline } from "./webgpu/VisibilityBufferPipeline";
import { assertWarmupActive, waitForWarmup } from "./webgpu/NativePipelineWarmup";
import { forwardPipelineWarmRequests } from "./webgpu/ForwardPipelineWarmup";
import { isWebGL2Device } from "./webgl2/DeviceIdentity";
import type { WebGPUDevice } from "./WebGPUDevice";
import type { GaussianSplatRenderer } from "./GaussianSplatRenderer";

/** Contact-shadow forward guards attached to `ForwardPass` by its module (internal; see the end of ForwardPass.ts). */
const forwardContactGuards = (): {
  providersSafe(flags: QrFlags): boolean;
  frameUnsafeReason(items: readonly RenderItem[], flags: QrFlags, strict: boolean): string | undefined;
} => (ForwardPass as unknown as Record<symbol, never>)[Symbol.for("@aura3d/rendering:forwardContactGuards")];

/** Insert the contact producers held back by `RendererFrameHooks` just before the forward receiver (internal; see FrameGraph.ts). */
const placeContactProducers = (hooks: object, graph: RenderGraph): void =>
  (hooks as Record<symbol, (graph: RenderGraph) => void>)[Symbol.for("@aura3d/rendering:placeContactProducers")]!(graph);


// A device passed to more than one Renderer remains live until its last owner
// disposes. Per-renderer targets and histories are still released immediately.
const rendererDeviceOwners = new WeakMap<RenderDevice, Set<object>>();
// The newest last owner retains retry responsibility, including for native
// work that becomes pending after an earlier close appeared to complete.
const rendererDeviceDisposalOwners = new WeakMap<RenderDevice, object>();
const rendererDeviceDisposalsInProgress = new WeakSet<RenderDevice>();

// A history's view IDs and authored frame IDs are local to one renderer, not
// globally unique. Claim the whole history, including during construction and
// teardown, without changing standalone TemporalHistory use.
const rendererTemporalHistoryOwners = new WeakMap<TemporalHistory, object>();

function addRendererDeviceOwner(device: RenderDevice, renderer: object): void {
  let owners = rendererDeviceOwners.get(device);
  if (!owners) { owners = new Set(); rendererDeviceOwners.set(device, owners); }
  owners.add(renderer);
}

function removeRendererDeviceOwner(device: RenderDevice, renderer: object): boolean {
  const owners = rendererDeviceOwners.get(device);
  if (!owners || !owners.delete(renderer)) return false;
  if (owners.size > 0) return false;
  rendererDeviceOwners.delete(device);
  return true;
}

function throwRendererFrameCleanupFailures(frameFailure: { readonly error: unknown } | undefined, errors: readonly unknown[]): void {
  if (errors.length === 0) return;
  if (frameFailure) {
    throw new AggregateError([frameFailure.error, ...errors], "Renderer frame and cleanup failed", { cause: frameFailure.error });
  }
  if (errors.length === 1) throw errors[0];
  throw new AggregateError(errors, "Renderer frame cleanup failed", { cause: errors[0] });
}

function withRendererFrameCleanup<T>(action: () => T, cleanup: () => void): T {
  let failure: { readonly error: unknown } | undefined;
  try {
    return action();
  } catch (error) {
    failure = { error };
    throw error;
  } finally {
    try { cleanup(); } catch (error) { throwRendererFrameCleanupFailures(failure, [error]); }
  }
}

function finishRendererFrameCleanup(failure: { readonly error: unknown } | undefined, cleanup: () => void): void {
  // Called from the original async finally blocks, without adding an await turn.
  try { cleanup(); } catch (error) { throwRendererFrameCleanupFailures(failure, [error]); }
}

/** Recover the 90-degree cube-face camera from its supplied view-projection. */
function prd07ProbeCamera(viewProjection: Mat4): FrameCamera {
  // Cube captures use a 90-degree, unit-aspect perspective matrix. Its first
  // two rows equal the view's first two rows and its fourth row is minus the
  // view's third row. Keep those exact rows instead of using the app camera.
  const view = toMat4([
    viewProjection[0], viewProjection[1], -viewProjection[3], 0,
    viewProjection[4], viewProjection[5], -viewProjection[7], 0,
    viewProjection[8], viewProjection[9], -viewProjection[11], 0,
    viewProjection[12], viewProjection[13], -viewProjection[15], 1
  ], "viewMatrix", "PRD07 probe camera");
  const rows = [[view[0], view[4], view[8]], [view[1], view[5], view[9]], [view[2], view[6], view[10]]];
  if (rows.some((row) => Math.abs(Math.hypot(...row) - 1) > 1e-4) ||
      rows.some((row, index) => rows.slice(index + 1).some((other) =>
        Math.abs(row[0]! * other[0]! + row[1]! * other[1]! + row[2]! * other[2]!) > 1e-4))) {
    throw new RenderDeviceError("Managed VFX probe capture requires a 90-degree cube-face camera", "PRD07_PROBE_CAMERA_UNSUPPORTED");
  }
  const inverse = invertMat4(view);
  const position: [number, number, number] = [inverse[12], inverse[13], inverse[14]];
  const camera = toFrameCamera({ viewProjectionMatrix: viewProjection, viewMatrix: view }, viewProjection, position);
  if (!camera) throw new RenderDeviceError("Managed VFX probe camera is unavailable", "PRD07_PROBE_CAMERA_UNSUPPORTED");
  return camera;
}

/**
 * C-05 (PRD-01 §8.4-§8.6): output configuration applied by the OutputPass
 * under `A3D_QR_CORE_OUTPUT`. Flag-off records legacy opaque settings without
 * applying them; an explicit alpha-preserving request fails if no route can
 * honor it.
 */
/** #1140: OutputPass dithering default (three.js parity); `output.dithering` overrides. */
export const DEFAULT_OUTPUT_DITHERING = false;

export interface RendererOutputOptions {
  readonly toneMapping?: AuraToneMappingOperatorLike;
  readonly customToneCurve?: import("./contracts/output").OutputPassOptions["customToneCurve"];
  /** Exposure multiplier (default 1); combined with blackboard `"prd03.exposure"` upstream. */
  readonly exposure?: number;
  readonly outputColorSpace?: "srgb" | "display-p3";
  readonly alphaMode?: "opaque" | "straight" | "premultiplied";
  /**
   * Required for alpha-preserving output. The caller warrants that the
   * OutputPass input is scene-linear, premultiplied RGB with opacity in alpha,
   * including the clear, contributing draws and intermediate stages. A
   * coverage-tagged clear, or the requested output alpha mode, does not
   * establish that warranty.
   */
  readonly inputAlphaMode?: "premultiplied";
  /**
   * Triangular-dither the 8-bit write. Default false (#1140): three.js does not
   * dither by default, and the dither noise alone regressed LPIPS vs three on
   * every promotion scene (L4 run 38156934612). Opt in for banding-prone gradients.
   */
  readonly dithering?: boolean;
  /** R8 coverage attachment + unmapped-background mix (§6.5; default false). */
  readonly backgroundCoverage?: boolean;
  /** C-05 juice overlay; absent = disabled, zero-amounts = bit-identical. */
  readonly overlay?: OutputOverlayUniforms;
}

/** Console warning code: an explicit opaque clear on alpha-preserving output (the canvas background covers the page). */
export const OUTPUT_ALPHA_OPAQUE_CLEAR = "OUTPUT_ALPHA_OPAQUE_CLEAR";

/** True when the renderer's output keeps colour alpha (`alphaMode` `"straight"` or `"premultiplied"`). */
function outputPreservesAlpha(options: RendererOutputOptions): boolean {
  return options.alphaMode === "straight" || options.alphaMode === "premultiplied";
}

function validateRendererOutputAlpha(options: RendererOutputOptions): void {
  const { alphaMode, inputAlphaMode } = options;
  if (alphaMode !== undefined && alphaMode !== "opaque" && alphaMode !== "straight" && alphaMode !== "premultiplied") {
    throw new RenderDeviceError("OUTPUT_ALPHA_MODE_UNSUPPORTED: unsupported output alpha mode", "OUTPUT_ALPHA_MODE_UNSUPPORTED", { alphaMode });
  }
  if (inputAlphaMode !== undefined && inputAlphaMode !== "premultiplied") {
    throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED: expected premultiplied scene-linear opacity", "OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED", { inputAlphaMode });
  }
  if (alphaMode === "straight" || alphaMode === "premultiplied") {
    if (inputAlphaMode !== "premultiplied") {
      throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNAVAILABLE: alpha-preserving output requires a premultiplied scene-linear source", "OUTPUT_INPUT_ALPHA_MODE_UNAVAILABLE");
    }
  } else if (inputAlphaMode !== undefined) {
    throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED: opaque output uses the legacy coverage contract", "OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED");
  }
}

interface RendererGaussianSplatDraw {
  readonly renderer: GaussianSplatRenderer;
  readonly modelMatrix: Float32Array;
  readonly colorSpace: "srgb_rec709_display" | "lin_rec709_display";
  readonly layerMask?: number;
  readonly frustumCulled?: boolean;
  readonly renderOrder?: number;
  readonly worldBounds?: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
}

function collectGaussianSplatDraws(source: RenderSource | Iterable<RenderItem> | Scene): readonly RendererGaussianSplatDraw[] {
  if (source instanceof Scene || isIterable(source)) return [];
  const draws = (source as RenderSource & { readonly gaussianSplats?: readonly RendererGaussianSplatDraw[] }).gaussianSplats;
  return draws ?? [];
}

/** What the most recent OutputPass invocation actually applied (diagnostics). */
export interface RendererAppliedOutput {
  readonly toneMapping: AuraToneMappingOperatorLike;
  readonly exposure: { readonly applied: number; readonly source: "output" | "grade" | "auto" };
  readonly dithering: boolean;
  readonly targetFormat: "rgba16f" | "rgba8";
  readonly degraded?: "rgba8-no-float-target" | "hdr-msaa-mrt-unsupported" | "hdr-msaa-depth-unsupported";
}

export type RendererDrawingPath = "forward" | "deferred" | "meshlet" | "visibility";
/** Loaded only for an explicitly requested advanced WebGPU path. */
export interface RendererNativeDrawingPipelines {
  readonly DeferredPipeline: typeof import("./webgpu/DeferredPipeline").DeferredPipeline;
  readonly MeshletPipeline: typeof import("./webgpu/MeshletPipeline").MeshletPipeline;
  readonly VisibilityBufferPipeline: typeof import("./webgpu/VisibilityBufferPipeline").VisibilityBufferPipeline;
  readonly nativeDrawingSceneFromRenderItems: typeof import("./webgpu/DeferredPipeline").nativeDrawingSceneFromRenderItems;
  readonly admitNativeDeferredFeatures: typeof import("./renderer/NativeDeferredAdmission").admitNativeDeferredFeatures;
  readonly deferredProbeFromUniforms: typeof import("./webgpu/DeferredProbe").deferredProbeFromUniforms;
}
export interface RendererDrawingPathOptions {
  readonly mode: RendererDrawingPath;
  /** Permit the full forward renderer when the requested path cannot preserve the frame. */
  readonly allowFallback?: boolean;
}
export interface RendererDrawingPathDiagnostics {
  readonly requested: RendererDrawingPath;
  readonly active: RendererDrawingPath;
  readonly fallbackReason?: string;
  readonly drawCalls?: number;
  readonly triangles?: number;
  readonly trianglesAreUpperBound?: boolean;
  readonly computeDispatches?: number;
  readonly submittedMeshlets?: number;
  readonly culledMeshlets?: number;
  /**
   * Hybrid native frame: the number of opaque items drawn with their forward programs into the native path's own
   * colour and depth attachments, right after the native resolve, because the G-buffer cannot express them (a
   * material lobe or texture map beyond the native set, a custom material, deformation, instancing, clipping, ...).
   * Absent when every opaque item drew natively. The frame still reports `active` as the requested path.
   */
  readonly hybridForwardItems?: number;
}

/** Borrowed object-mask inputs from one completed frame, or its unsupported reason. */
export type RendererBenchmarkMaskFrame =
  | { readonly items: readonly RenderItem[]; readonly viewProjectionMatrix: readonly number[]; readonly layerMask?: number }
  | { readonly unsupported: string };

type AdvancedLightingPrepareFrame = (items: readonly RenderItem[], frame: AdvancedLightingFrame, stage: "before-batching" | "after-collect", beforeCollect?: readonly RenderItem[]) => readonly RenderItem[];
const ADVANCED_LIGHTING_PREPARE_FRAME = Symbol.for("a3d.advancedLighting.prepareFrame");

function advancedLightingPrepare(source: RenderSource | Iterable<RenderItem> | Scene): AdvancedLightingPrepareFrame | undefined {
  if (source instanceof Scene || isIterable(source)) return undefined;
  const value = (source as RenderSource & { readonly [ADVANCED_LIGHTING_PREPARE_FRAME]?: unknown })[ADVANCED_LIGHTING_PREPARE_FRAME];
  if (value === undefined) return undefined;
  if (typeof value !== "function") throw new RenderDeviceError("Advanced lighting frame carrier must be callable", "ADVANCED_LIGHTING_FRAME_UNAVAILABLE");
  return value as AdvancedLightingPrepareFrame;
}

function benchmarkValuesEqual(a: unknown, b: unknown): boolean {
  const aArray = Array.isArray(a) || ArrayBuffer.isView(a);
  const bArray = Array.isArray(b) || ArrayBuffer.isView(b);
  if (!aArray || !bArray) return Object.is(a, b);
  const left = a as ArrayLike<number>, right = b as ArrayLike<number>;
  return left.length === right.length && Array.from(left).every((value, index) => Object.is(value, right[index]));
}

/** Add explicit phase dependencies while retaining the contributor's full pass contract. */
function withGraphDependencies(pass: RenderPass, reads: readonly string[] = [], writes: readonly string[] = []): RenderPass {
  return { name: pass.name, reads: [...pass.reads, ...reads], writes: [...pass.writes, ...writes],
    ...(pass.space ? { space: pass.space } : {}),
    ...(pass.allowReadWriteHazards ? { allowReadWriteHazards: pass.allowReadWriteHazards } : {}),
    execute: context => pass.execute(context),
    ...(pass.executeAsync ? { executeAsync: (context: RenderPassContext) => pass.executeAsync!(context) } : {}) };
}

/**
 * Resolve the mask before scheduling scattering. Opaque packets are restored
 * with EQUAL depth after scattering, before transmission and glass. Transparent
 * surfaces are shaded later with their own analytic fog. The mask uses neither
 * scene alpha nor a duplicate callback or feature evaluation.
 */
function prepareVolumeMask(options: ForwardPassOptions, frame: FrameContributorContext): void {
  if (!frame.flags.on("A3D_QR_VFX_VOLUMETRIC") || frame.tier.volumetricFog === "analytic") return;
  let needed = false;
  for (const item of options.items) {
    const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
    if (base?.fog !== false) continue;
    const state = base.renderState;
    // A transient buffer cannot outlive its draw. Keep analytic fog for
    // these frames, and for surfaces without stable opaque depth coverage.
    if (!state.depthWrite || !state.depthTest || state.blend || state.stencil ||
        item.instanceTransforms || item.instanceAttributes || item.skinning || item.morphTargets ||
        item.geometry.topology !== "triangles" || base instanceof PortableShaderMaterial ||
        (state.depthCompareV2 ?? state.depthCompare) !== "less-equal") {
      frame.blackboard.set("prd07.volumetric.maskUnsupported", true);
      return;
    }
    needed = true;
  }
  if (needed) frame.blackboard.set("prd07.volumetric.mask", [] as DrawCommand[]);
}

function deviceShadowRenderTargetsAllocated(device: RenderDevice): number | null {
  const fast = device as RenderDevice & { readonly shadowRenderTargetsAllocatedCount?: () => number };
  if (typeof fast.shadowRenderTargetsAllocatedCount === "function") return fast.shadowRenderTargetsAllocatedCount();
  return device.getDiagnostics().shadowRenderTargetsAllocated ?? null;
}

function cloneVolumetricFogDiagnostics(
  frame: FrameContributorContext,
  completed: boolean
): RenderDeviceDiagnostics["volumetricFog"] | undefined {
  if (!completed) return undefined;
  const fog = frame.blackboard.get("prd07.volumetric.diagnostics") as RenderDeviceDiagnostics["volumetricFog"];
  return fog ? { ...fog, notes: [...fog.notes] } : undefined;
}

function volumeFrameDiagnostics(device: RenderDevice, frame: FrameContributorContext, completed: boolean): RenderDeviceDiagnostics {
  const diagnostics = device.getDiagnostics();
  const fog = cloneVolumetricFogDiagnostics(frame, completed);
  return fog ? { ...diagnostics, volumetricFog: fog } : diagnostics;
}

const RENDERER_PERF_CONTROL_SYMBOL = Symbol.for("@aura3d/rendering/perf-control/v1");

interface UnarmedInspectedViewRecord {
  app: number;
  generation: number;
  view: string | number;
  revision: number;
  width: number;
  height: number;
  output: "canvas" | "external" | "view";
  attachments: readonly ViewAttachment[];
  requestedGuides: boolean;
  resolvedGuides: boolean;
  executedGuides: boolean;
  target?: RenderTarget;
}

interface UnarmedFrameInspectionRecord {
  frameNumber: number;
  submitted: boolean;
  complete: boolean;
}

interface DirectPreflightItemSnapshot {
  readonly material: RenderItem["material"];
  readonly baseFeatureRevision: number;
  readonly overrideFeatureRevision: number;
  readonly vertexFormat: unknown;
  readonly topology: unknown;
  readonly useVertexColors: boolean;
  readonly hasInstancing: boolean;
  readonly hasInstanceColors: boolean;
  readonly hasSkinning: boolean;
  readonly skinningJoints: number;
  readonly receiveShadow: boolean;
  readonly envCubeDimension: unknown;
  readonly sceneGuideChannel: unknown;
  readonly depthOutputPacking: unknown;
  readonly depthOutputNear: number | undefined;
  readonly depthOutputFar: number | undefined;
  readonly depthOutputCutoff: unknown;
  readonly hasCameraFade: boolean;
  readonly hasLodFade: boolean;
  readonly isWindLabel: boolean;
  readonly hasLocalProbes: boolean;
  readonly hasIrradiance: boolean;
}

interface DirectPreflightSnapshot {
  readonly cache: unknown;
  readonly cacheCompiled: number;
  readonly cacheFailed: number;
  readonly deviceGeneration: number | undefined;
  readonly flags: unknown;
  readonly tier: AuraQualityTier;
  readonly shaderLibrary: ShaderLibrary;
  readonly shaderLibraryRevision: number;
  readonly warmOutputSrgb: boolean;
  readonly directTone: string;
  readonly depthMode: string | undefined;
  readonly featuresRef: readonly unknown[];
  readonly lobesRef: readonly unknown[];
  readonly fogMode: string;
  readonly hasProceduralEnv: boolean;
  readonly envCubeDim: unknown;
  readonly hasEnv2D: boolean;
  readonly prd02Ibl: boolean;
  readonly envSpecIntensity: number | undefined;
  readonly hasShadowMap: boolean;
  readonly shadowCascades: number;
  readonly shadowZero: boolean;
  readonly hasLocalShadow: boolean;
  readonly localShadowZero: boolean;
  readonly localShadowVariance: boolean;
  readonly hasPointShadow: boolean;
  readonly hasSpotShadow: boolean;
  readonly hasShadowPcss: boolean;
  readonly hasContactShadow: boolean;
  readonly hasPhotometric: boolean;
  readonly hasProjectedSpot: boolean;
  readonly hasPrd07Fog: boolean;
  readonly lightKinds: readonly string[];
  readonly lightShadowFlags: readonly number[];
  readonly items: readonly DirectPreflightItemSnapshot[];
}

interface LastFrameDiagnosticsMeta {
  collection?: RenderCollectionDiagnostics;
  postprocess?: RendererPostprocessDiagnostics;
  volumetricFog?: RenderDeviceDiagnostics["volumetricFog"];
  drawingPath?: RendererDrawingPathDiagnostics | null;
  temporal?: Partial<RenderDeviceDiagnostics>;
  pendingProgramDraws?: RenderDeviceDiagnostics["pendingProgramDraws"];
}

/** Recheck retained volume records before the graph copies or consumes depth. */
function withScalarVolumeDepthGuard(pass: RenderPass, draws: readonly ScalarVolumeDrawRecord[], device: RenderDevice,
  generation: number | undefined, revoke: () => void): RenderPass {
  return { name: pass.name, reads: pass.reads, writes: pass.writes,
    ...(pass.space ? { space: pass.space } : {}),
    ...(pass.allowReadWriteHazards ? { allowReadWriteHazards: pass.allowReadWriteHazards } : {}),
    execute(context) {
      try { assertScalarVolumeFrameCurrent(draws, device, generation); pass.execute(context); }
      catch (error) { revoke(); throw error; }
    } };
}

/** The compiler's default post bag is one final tone-map/encode pass. Other
 *  effects need their own volume/depth integration and remain unsupported. */
/**
 * A postprocess chain that scalar volumes can run under, on a WebGL2 or WebGPU device with sampleable depth textures.
 * The volume reads a single-sample copy of the forward target's opaque depth (a 4x target's depth is resolved into
 * it first: WebGL2 resolves on the target switch, WebGPU runs the resolve4x copy) and composites before the chain,
 * so the chain's effects apply to the volume like any transparent item. Single-sample and 4x forward targets are
 * admitted; other sample counts are refused explicitly.
 */
function scalarVolumePostAdmitted(device: RenderDevice, post: RendererPostProcessOptions | undefined): boolean {
  return post !== undefined && (device.kind === "webgl2" || device.kind === "webgpu")
    && (post.sampleCount === undefined || post.sampleCount === 1 || post.sampleCount === 4)
    && device.info.capabilities?.includes("depth-textures") === true;
}

function supportsWebGPUVolumeToneMap(device: RenderDevice, post: RendererPostProcessOptions | undefined): boolean {
  return device.kind === "webgpu" && !!post && Object.keys(post).every(key => key === "targetFormat" || key === "toneMapping" || key === "sampleCount") &&
    (post.targetFormat === undefined || post.targetFormat === "rgba8" || post.targetFormat === "rgba16f") &&
    (post.sampleCount === undefined || post.sampleCount === 1) && !!post.toneMapping && typeof post.toneMapping === "object";
}

/** Freeze the actual submitted bytes, and reject even unmarked CPU-view mutations. */
function benchmarkResourceGuard(items: readonly RenderItem[], device: RenderDevice): () => boolean {
  const generation = device.generation;
  const resources = items.map(item => {
    const geometry = item.geometry;
    const streams = [geometry.vertexBuffer, ...geometry.additionalVertexBuffers].map(buffer => ({ buffer, revision: buffer.revision, bytes: buffer.readBytes() }));
    const index = geometry.indexBuffer;
    const indices = index ? { buffer: index, revision: index.revision, values: index.data.slice() } : null;
    const drawRange = geometry.drawRange ? { ...geometry.drawRange } : undefined;
    const material = item.material;
    const base = material instanceof MaterialInstance ? material.baseMaterial : material;
    const materialState = base ? JSON.stringify(base.renderState) : undefined;
    const shaderKey = base?.shaderKey;
    const parameters = material?.getParameters();
    return { geometry, topology: geometry.topology, streams, indices, drawRange, material, base, materialState, shaderKey, parameters };
  });
  return () => {
    if (device.disposed || device.contextLost || device.generation !== generation) return false;
    try {
      return resources.every(({ geometry, topology, streams, indices, drawRange, material, base, materialState, shaderKey, parameters }) => {
        if (geometry.topology !== topology || geometry.getVertexBuffer(0) !== streams[0]?.buffer || geometry.additionalVertexBuffers.length !== streams.length - 1 ||
            geometry.indexBuffer !== (indices?.buffer ?? null) || geometry.drawRange?.start !== drawRange?.start || geometry.drawRange?.count !== drawRange?.count) return false;
        if (!streams.every(({ buffer, revision, bytes }, index) => {
          if ((index ? geometry.additionalVertexBuffers[index - 1] : geometry.vertexBuffer) !== buffer || buffer.revision !== revision) return false;
          buffer.readBytes(0, 0); // Checks disposal without copying the buffer again.
          return benchmarkValuesEqual(new Uint8Array(buffer.data), bytes);
        })) return false;
        if (indices && (indices.buffer.revision !== indices.revision || !benchmarkValuesEqual(indices.buffer.data, indices.values))) return false;
        if (material && parameters) {
          if (!base || base.disposed || base.shaderKey !== shaderKey || JSON.stringify(base.renderState) !== materialState) return false;
          const current = material.getParameters();
          if (current.size !== parameters.size || [...parameters].some(([name, value]) => !current.has(name) || !benchmarkValuesEqual(value, current.get(name)))) return false;
        }
        return true;
      });
    } catch {
      return false;
    }
  };
}

/**
 * Options of `Renderer.create`: the back end and canvas (`backend` defaults to `"webgl2"`, which needs a
 * `canvas`; `"mock"` needs neither a canvas nor a GPU), plus the drawing size and clear colour. `width` and
 * `height` are in backing-store pixels and default to the canvas CSS size times the device pixel ratio
 * (1 by 1 without a canvas); `clearColor` is RGBA in 0..1 and defaults to opaque black.
 *
 * @example
 * ```ts
 * import { Renderer } from "@aura3d/engine/renderer";
 * import type { RendererOptions } from "@aura3d/engine/renderer";
 *
 * const options: RendererOptions = {
 *   canvas: document.querySelector("canvas")!,
 *   antialias: true,
 *   clearColor: [0.02, 0.02, 0.03, 1]
 * };
 * const renderer = await Renderer.create(options);
 * console.log(renderer.device.kind); // "webgl2"
 * ```
 */
export interface RendererOptions extends RenderBackendOptions {
  /** Fraction of the source per dimension. Omit to follow the live quality tier. */
  readonly transmissionResolutionScale?: number;
  /** Optional WebGPU drawing path; advanced paths fail closed unless fallback is allowed. */
  readonly drawingPath?: RendererDrawingPathOptions;
  readonly width?: number;
  readonly height?: number;
  readonly clearColor?: readonly [number, number, number, number];
  /**
   * C-05 (`A3D_QR_CORE_OUTPUT`): the HDR-target clear — the linear background;
   * in the legacy opaque contract alpha is OutputPass coverage (1 = tone-mapped
   * with the scene, 0 = passed through untouched). For preserving alpha, the
   * caller's `inputAlphaMode` warranty also covers this clear; a compiler's
   * coverage-tagged clear is not proof of premultiplied opacity.
   * Absent → `clearColor` (legacy behaviour).
   */
  readonly outputClearColor?: readonly [number, number, number, number];
  /** C-05 output options (`A3D_QR_CORE_OUTPUT`); see `RendererOutputOptions`. */
  readonly output?: RendererOutputOptions;
  /**
   * §6.9 resolution policy (C-27 consumer surface): pixel-ratio request and
   * the resolution-governor knobs. Absent → legacy DPR behaviour, bit-identical.
   */
  readonly resolution?: AuraResolutionOptions;
  /** Quality tier settings that cap the canvas pixel ratio and floor the governor. */
  readonly qualityTier?: Pick<AuraQualityTierSettings, "maxPixelRatio" | "minRenderScale">;
  /** C-02 warm-then-block tier (default "high") for the generated-program warmup under A3D_QR_CORE. */
  readonly qualityTierName?: AuraQualityTier;
  readonly shaderLibrary?: ShaderLibrary;
  readonly requiredFeatures?: readonly RendererFeature[];
  /**
   * T0-28: this renderer's resolved QR flags (`createAuraApp` passes the app's
   * flags). Bound to the device so two renderers on one page never share
   * state; absent → the module-level `setRendererQrFlags` default (back-compat).
   */
  readonly qrFlags?: QrFlags;
  /** Request measured profile lighting; unsupported draws are reported before fallback. */
  readonly clusteredLighting?: ClusteredLightingPolicy;
  readonly photometricProfiles?: { readonly onUnsupported: (issue: PhotometricProfileIssue) => void };
  /** Optional app-owned projected image resources and unsupported-draw diagnostics. */
  readonly projectedSpotImages?: {
    readonly resolveResource: (asset: unknown) => ProjectedSpotResource<unknown> | undefined;
    readonly onUnsupported: (issue: ProjectedSpotIssue) => void;
  };
}

/**
 * Overrides for `Renderer.resizeToDisplay`. `cssWidth` and `cssHeight` are CSS pixels and default to the
 * canvas's laid-out size; `devicePixelRatio` defaults to the ratio set with `setPixelRatio`, otherwise to
 * the page's `devicePixelRatio` limited by the quality tier.
 *
 * @example
 * ```ts
 * import type { Renderer, ResizeToDisplayOptions } from "@aura3d/engine/renderer";
 *
 * function resizeForCapture(renderer: Renderer): void {
 *   const options: ResizeToDisplayOptions = { cssWidth: 1280, cssHeight: 720, devicePixelRatio: 1 };
 *   const { width, height } = renderer.resizeToDisplay(options);
 *   console.log(width, height); // 1280 720
 * }
 * ```
 */
export interface ResizeToDisplayOptions {
  readonly cssWidth?: number;
  readonly cssHeight?: number;
  readonly devicePixelRatio?: number;
}

/**
 * What `Renderer.resizeToDisplay` did: the CSS size and pixel ratio it used, the resulting backing-store
 * `width` and `height` in pixels (CSS size times the ratio, rounded, at least 1), and `resized`, true when
 * that size differs from the previous one and the renderer was resized.
 */
export interface ResizeToDisplayResult {
  readonly resized: boolean;
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly devicePixelRatio: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Handle of a loop started by `Renderer.startAnimationLoop`. `running` is true until `stop()` is called;
 * `stop()` cancels the pending animation frame and can be called more than once.
 */
export interface RendererAnimationClock {
  requestAnimationFrame(callback: (timeMs: number, frame?: unknown) => void): number;
  cancelAnimationFrame(id: number): void;
}

export interface RendererAnimationLoop {
  /** Switch to browser RAF, an XR session, or explicit stepping. */
  setClock?(clock: RendererAnimationClock | "manual"): void;
  step?(timeMs: number): void;
  readonly running: boolean;
  stop(): void;
}

let nextInspectionAppId = 0;

export interface RendererFrameInspection {
  readonly resourceViews?: readonly InspectedView[];
  readonly submitted?: boolean;
  readonly frameNumber: number;
  readonly passes: readonly PostStageTraceEvent[];
  readonly diagnostics: RenderDeviceDiagnostics;
  /** Whole render call on the CPU, from inspection begin to finish. */
  readonly cpuTimeMs: number | null;
  /** Whole-frame GPU duration (sum of consecutive view and non-view query ranges); null while pending, discarded or unsupported. */
  readonly gpuTimeMs: number | null;
  /** Why `gpuTimeMs` is null (unsupported extension, pending, disjoint discard). */
  readonly gpuTimeReason?: string;
  /** Measured per-view intervals; these do not cover the entire render call. */
  readonly gpuViewTiming?: InspectionGpuTimingSnapshot | null;
  /** False until direct, graph, post and backend-specific phases are fully observed. */
  readonly complete: boolean;
}

export interface RendererFrameCapture {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly diagnostics: RenderDeviceDiagnostics;
  readonly capturedAt?: string;
  readonly renderSize?: RendererFrameCaptureRenderSize;
  readonly pixelHash?: string;
  readonly pixelDigest?: RendererFrameCapturePixelDigest;
  readonly pixelStats?: RendererFrameCapturePixelStats;
  readonly diagnosticsSummary?: RendererFrameCaptureDiagnosticsSummary;
  readonly metadata?: RendererFrameCaptureMetadata;
}

export interface RendererFrameCaptureWithMetadata extends RendererFrameCapture {
  readonly capturedAt: string;
  readonly renderSize: RendererFrameCaptureRenderSize;
  readonly pixelHash: string;
  readonly pixelDigest: RendererFrameCapturePixelDigest;
  readonly pixelStats: RendererFrameCapturePixelStats;
  readonly diagnosticsSummary: RendererFrameCaptureDiagnosticsSummary;
  readonly metadata: RendererFrameCaptureMetadata;
}

export interface RendererFrameCaptureRenderSize {
  readonly width: number;
  readonly height: number;
  readonly pixelCount: number;
  readonly byteLength: number;
  readonly aspectRatio: number;
}

export interface RendererFrameCapturePixelDigest {
  readonly algorithm: "sha256";
  readonly encoding: "hex";
  readonly source: "rgba8";
  readonly value: string;
  readonly byteLength: number;
}

export interface RendererFrameCapturePixelStats {
  readonly totalPixels: number;
  readonly opaquePixels: number;
  readonly opaqueRatio: number;
  readonly transparentPixels: number;
  readonly transparentRatio: number;
  readonly nonBlankPixels: number;
  readonly nonBlankRatio: number;
  readonly underexposedPixels: number;
  readonly underexposedRatio: number;
  readonly overexposedPixels: number;
  readonly overexposedRatio: number;
  readonly clippedChannelPixels: number;
  readonly clippedChannelRatio: number;
  readonly averageLuminance: number;
  readonly minLuminance: number;
  readonly maxLuminance: number;
  readonly averageAlpha: number;
  readonly averageRgb: readonly [number, number, number];
  readonly thresholds: {
    readonly nonBlankLuminance: number;
    readonly underexposedLuminance: number;
    readonly overexposedLuminance: number;
    readonly clippedChannel: number;
  };
}

export interface RendererFrameCaptureDiagnosticsSummary {
  readonly backend: RenderDevice["kind"];
  readonly renderer: string;
  readonly vendor: string;
  readonly capabilities: readonly string[];
  readonly limitations: readonly string[];
  readonly drawCalls: number;
  readonly resources: {
    readonly buffers: number;
    readonly shaders: number;
    readonly renderTargets?: number;
    readonly textures?: number;
  };
  readonly memoryBytes?: {
    readonly buffers?: number;
    readonly textures?: number;
    readonly approximateGpu?: number;
  };
  readonly scene?: {
    readonly submittedObjects?: number;
    readonly visibleObjects?: number;
    readonly culledObjects?: number;
    readonly frustumTestedObjects?: number;
  };
  readonly postprocess?: {
    readonly passes?: number;
    readonly passNames?: readonly string[];
    readonly targetFormat?: "rgba8" | "rgba16f" | "rgba32f";
    readonly renderTargets?: number;
    readonly textures?: number;
    readonly targetWidth?: number;
    readonly targetHeight?: number;
  };
  readonly contextLost: boolean;
  readonly lastError: string | null;
}

export interface RendererFrameCaptureMetadata {
  readonly capturedAt: string;
  readonly renderSize: RendererFrameCaptureRenderSize;
  readonly pixelHash: string;
  readonly pixelDigest: RendererFrameCapturePixelDigest;
  readonly pixelStats: RendererFrameCapturePixelStats;
  readonly diagnosticsSummary: RendererFrameCaptureDiagnosticsSummary;
}

export type { RenderSource };

type TemporalRenderItem = RenderItem & { readonly temporalObjectKey?: object | string | number | symbol };

interface TemporalCameraSample {
  readonly frameId: number;
  readonly position: readonly [number, number, number];
  readonly cameraCut: boolean;
}

interface PendingTemporalView {
  prepared: boolean;
  eligible: boolean;
  cameraSample?: TemporalCameraSample;
}

interface PendingAuthoredFrame {
  readonly id: number;
  readonly explicit: boolean;
  readonly generation: number | undefined;
  readonly views: Map<string | number, PendingTemporalView>;
  readonly activeViewIds: Set<string | number>;
  readonly initialViewIds: Set<string | number>;
  pendingProgramDraws?: { count: number; draws: (PendingProgramDraw & { readonly viewId: string | number })[]; presentationHeld?: true };
  completedPasses: number;
  cancelled: boolean;
}

interface RendererNativePostTransactions {
  registerNativePostRenderer(scopeId: object): void;
  unregisterNativePostRenderer(scopeId: object): void;
  beginNativePostAuthoredFrame(scopeId: object, frameId: number): void;
  beginNativePostRendererPass(scopeId: object, frameId: number, viewId: string | number, token: PostDiagnosticToken): void;
  endNativePostRendererPass(scopeId: object, frameId: number): void;
  finishNativePostAuthoredFrame(scopeId: object, frameId: number, completed: boolean): void;
}

/**
 * One frame's worth of arguments for `Renderer.render` and `renderAsync`: what to draw (`source`), the
 * camera, and optionally where to draw it. With `target` the frame is rendered offscreen at the target's
 * own size; `viewport` and `scissor` are rectangles in target pixels with the origin at the bottom left.
 *
 * @example
 * ```ts
 * import { createRenderTarget } from "@aura3d/engine/renderer";
 * import type { CameraLike, Renderer, RendererInput, RenderSource } from "@aura3d/engine/renderer";
 *
 * function renderMinimap(renderer: Renderer, world: RenderSource, topDown: CameraLike) {
 *   const minimap = createRenderTarget(renderer, { width: 256, height: 256 });
 *   const input: RendererInput = { source: world, camera: topDown, target: minimap };
 *   renderer.render(input);
 *   return minimap; // sample minimap.colorTexture; dispose() it when done
 * }
 * ```
 */
export interface RendererInput {
  /** Ordering within each forward phase. */
  readonly sorting?: ForwardPassOptions["sorting"];
  /** Clear the scissor (default viewport). Omitted aspects clear. */
  readonly loadOps?: import("./RenderDevice").ViewLoadOps;
  readonly source: RenderSource | Iterable<RenderItem> | Scene;
  readonly camera?: CameraLike;
  /**
   * threejs-parity L7/SH-06: render into `target` instead of the canvas
   * (three's `setRenderTarget` + `render`). The frame executes at the
   * target's own dimensions; the viewport is restored afterwards.
   */
  readonly target?: RenderTarget;
  /**
   * threejs-parity L7/SC-01: raster viewport in target pixels (three's
   * `setViewport`; origin bottom-left). Defaults to the whole target.
   */
  readonly viewport?: RendererRect;
  /** threejs-parity L7/SC-01: scissor rect (three's `setScissor` + `setScissorTest(true)`); defaults to `viewport` when `viewport` is set. */
  readonly scissor?: RendererRect;
  /**
   * Render independent views into viewport-sized targets, then composite them
   * in order. Later views cover earlier ones where their scissors overlap.
   * Each view has its own depth, camera culling and postprocess history.
   */
  readonly views?: readonly RendererView[];
  /** Reuse the same integer for multiple passes of one authored frame. */
  readonly frameId?: number;
}

interface RendererPrecompileReport {
  readonly compiledPrograms: number;
  readonly durationMs: number;
  readonly maxGeneratedVariantsPerView: number | null;
  readonly variants: readonly { readonly view: number; readonly key: string; readonly ready: boolean;
    readonly kind: "program" | "pipeline"; readonly fallbackReason?: string }[];
  readonly fallbackReasons: readonly string[];
}

export interface RendererPrecompileOptions {
  /** Additional fog and environment combinations for every declared light scenario. */
  readonly anticipatedEffects?: WarmupInput["effects"];
  /** Stop waiting and prevent further native warmup work; already issued GPU compilation cannot be cancelled. */
  readonly signal?: AbortSignal;
  /** Optional time limit in milliseconds for this precompile request. */
  readonly timeoutMs?: number;
  /** Total light counts by kind for additional generated forward variants, with the mounted scene's shadow and effect settings. */
  readonly anticipatedDirectLights?: readonly Readonly<Partial<Record<CollectedLight["kind"], number>>>[];
  /** Limit distinct generated program keys per view when warming anticipated lights. Defaults to 128. */
  readonly maxGeneratedVariantsPerView?: number;
}

interface PrecompileVariantPlan {
  readonly effects?: WarmupInput["effects"];
  readonly anticipated: readonly ProgramFeatures["lights"][];
  readonly maxVariants?: number;
}

function anticipatedLightBuckets(options: RendererPrecompileOptions): readonly ProgramFeatures["lights"][] {
  const scenarios = options.anticipatedDirectLights ?? [];
  if (!Array.isArray(scenarios)) {
    throw new RenderDeviceError("Anticipated direct lights must be an array of light counts", "PRECOMPILE_LIGHT_CAPACITY_INVALID");
  }
  return scenarios.map((counts) => {
    const { directional = 0, point = 0, spot = 0, "rect-area": rect = 0 } = counts;
    if (![directional, point, spot, rect].every((count) => Number.isSafeInteger(count) && count >= 0)
        || directional + point + spot + rect > MAX_DIRECT_LIGHTS) {
      throw new RenderDeviceError(`Anticipated direct light counts must be nonnegative integers totaling at most ${MAX_DIRECT_LIGHTS}`, "PRECOMPILE_LIGHT_CAPACITY_INVALID");
    }
    return forwardLightBuckets(directional, point, spot, rect, false, false);
  });
}

/** Pixel rect, origin bottom-left (three/WebGL convention); WebGPU converts internally. */
export interface RendererRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RendererView {
  /** Draws whose textures or projection depend on this eye. */
  readonly additionalRenderItems?: readonly RenderItem[];
  /** Operations apply to this view’s independent render target. */
  readonly loadOps?: import("./RenderDevice").ViewLoadOps;
  readonly sorting?: ForwardPassOptions["sorting"];
  /** Stable across frames; defaults to the view's ordinal. */
  readonly id?: string | number;
  readonly camera: CameraLike;
  readonly viewport: RendererRect;
  readonly scissor?: RendererRect;
  /** Inherit source postprocessing when absent; false disables it for this view. */
  readonly postprocess?: RendererPostProcessOptions | boolean;
  /** Discard this view's temporal history after a deliberate camera cut. */
  readonly cameraCut?: boolean;
  /** World-space eye position for this view's specular/lighting terms. */
  readonly cameraPosition?: readonly [number, number, number];
}

export type RendererCameraPolicy = "identity" | "auto-frame" | "require";

export type RendererCameraProjection = "perspective" | "orthographic";

/**
 * Framing options accepted by auto-frame, spanning both projections.
 *
 * The two projections share every placement option (padding, yaw, pitch,
 * near/far padding) and differ only in how they establish scale: perspective
 * through `fovYRadians`, orthographic through `fitMode`. Keeping them in one
 * type means switching `cameraProjection` does not force the caller to
 * restructure the options object, and the projection-specific key is simply
 * ignored by the projection that has no use for it.
 */
export interface RendererCameraFrameOptions extends PerspectiveCameraFrameOptions, OrthographicCameraFrameOptions {}

export const DEFAULT_RENDERER_AUTO_FRAME_OPTIONS: PerspectiveCameraFrameOptions = {
  paddingRatio: 0.14,
  yawRadians: -0.38,
  pitchRadians: -0.18,
  nearPadding: 0.2,
  farPadding: 2.4
};

export const DEFAULT_RENDERER_DIRECT_LIGHTING = {
  key: {
    color: [1, 0.92, 0.78] as const,
    intensity: 2.25,
    direction: [0.42, -0.58, -0.7] as const
  },
  fill: {
    color: [0.48, 0.62, 0.9] as const,
    intensity: 0.55,
    direction: [-0.35, -0.22, -0.91] as const
  }
} as const;

export interface RendererShadowOptions extends ShadowMapOptions {
  readonly enabled?: boolean;
  readonly light?: Light;
  readonly lightMatrix?: Float32Array | readonly number[];
  readonly strength?: number;
  readonly slopeBias?: number;
  readonly texelSize?: readonly [number, number];
  readonly filterKernel?: ShadowFilterKernel;
  readonly cascadeCount?: number;
  readonly cascadeLambda?: number;
  readonly cascadePadding?: number;
  /** Disable only for stability negative controls; defaults to texel snapping. */
  readonly stabilize?: boolean;
}

export interface RendererPostProcessOptions extends RendererPostprocessPlanOptions {
  /** Average 2^sampleLevel scene renders before postprocessing, at one simulation time. */
  readonly ssaa?: { readonly sampleLevel?: number };
  readonly targetFormat?: RendererPostprocessTargetFormat;
  readonly sampleCount?: number;
  /**
   * CCR-03-1 (additive): real camera depth range for the legacy chain's
   * depth-gated passes. Forwarded into `presentLdrPostprocess`; when C-08 is
   * real the frame camera's near/far takes precedence.
   */
  readonly depthRange?: { readonly near: number; readonly far: number; readonly projection?: "perspective" | "orthographic" };
  /** C-13 (PR 0a): post pipeline descriptor for the graph path. */
  readonly pipeline?: unknown;
  /** C-13 (PR 0a): post graph v2 opt-in. */
  readonly v2?: boolean;
  /**
   * PRD-03 Phase 3 (additive): the frame camera the v2 HDR stages need
   * (projection + viewProjection + near/far). Bound by the Renderer at
   * submit time; ignored flag-off.
   */
  readonly cameraFrame?: FrameCamera | null;
  /**
   * CCR-03-12 (PRD-03 Phase 6, additive): the pieces of the
   * `FrameContributorContext` a C-13 custom post pass's `enabled()`/
   * `uniforms()` callback may read — `source`, `items`, `sceneDepth`. Bound
   * by the Renderer at submit time alongside `cameraFrame`; ignored
   * flag-off.
   */
  readonly postFrameContext?: {
    readonly source: unknown;
    readonly items: readonly RenderItem[];
    readonly scopeId?: object;
    readonly viewId?: string | number;
    readonly frameId?: number;
    readonly noiseFrameId?: number;
    readonly timeSeconds?: number;
    /** Internal renderer/view/frame attribution for post diagnostics. */
    readonly diagnosticToken?: PostDiagnosticToken;
    readonly cameraCut?: boolean;
    /** Device-issued, frame-local depth and coverage proof for native WebGPU DoF. */
    readonly nativeDepthOfFieldFrame?: NativeWebGPUDofFrame;
    /** Internal: the native DoF route the renderer chose for this frame when it is not the strict proof route. */
    readonly nativeDepthOfFieldRoute?: "scene" | "skipped";
    readonly sceneDepth: {
      readonly texture: Texture | null;
      readonly available: boolean;
      readonly linearize: { readonly near: number; readonly far: number; readonly orthographic: boolean;
        readonly depth?: DepthConvention; readonly projectionMatrixInverse?: Float32Array };
    };
  } | null;
}

export type RenderResourceLookup<T> = ReadonlyMap<string, T> | Readonly<Record<string, T>>;

export interface RenderCollectionDiagnostics {
  submittedObjects: number;
  visibleObjects: number;
  culledObjects: number;
  frustumTestedObjects: number;
}

export interface RendererPostprocessDiagnostics {
  readonly postprocessPasses: number;
  readonly postprocessPassNames: readonly RendererPostProcessPassName[];
  readonly postprocessTargetFormat: RendererPostprocessTargetFormat;
  readonly postprocessRenderTargets: number;
  readonly postprocessTextures: number;
  readonly postprocessTargetWidth: number;
  readonly postprocessTargetHeight: number;
  readonly postprocessPlan: RendererPostprocessPlanDiagnostics;
}

/**
 * The least a renderer needs from a camera: either `viewProjectionMatrix`, or `projectionMatrix` together
 * with `viewMatrix`, each 16 numbers in column-major order. A camera with neither makes `render` throw a
 * `RenderDeviceError` with code `"CAMERA_VIEW_PROJECTION_MISSING"`. When present, `resize(width, height)`
 * and then `updateCameraMatrices()` are called before each frame. `PerspectiveCamera` and
 * `OrthographicCamera` satisfy this interface.
 *
 * @example
 * ```ts
 * import type { CameraLike, Renderer, RenderSource } from "@aura3d/engine/renderer";
 *
 * function drawOverlay(renderer: Renderer, overlay: RenderSource): void {
 *   // An identity camera: positions are already in clip space (-1..1 on each axis).
 *   const screenSpace: CameraLike = {
 *     viewProjectionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
 *   };
 *   renderer.render(overlay, screenSpace);
 * }
 * ```
 */
export interface CameraLike {
  readonly projectionMatrix?: Float32Array | readonly number[];
  readonly viewMatrix?: Float32Array | readonly number[];
  readonly viewProjectionMatrix?: Float32Array | readonly number[];
  readonly projectionMatrixInverse?: Float32Array | readonly number[];
  readonly projectionMetadata?: FrameProjectionMetadata;
  readonly depthConvention?: DepthConvention;
  /**
   * Real view and projection matrices for `material.custom` programs only (their `viewMatrix` /
   * `projectionMatrix` built-ins). A camera that exposes just `viewProjectionMatrix` (the engine app
   * path) would otherwise leave those built-ins at identity, drawing custom vertex stages in NDC.
   * Deliberately NOT used for frame uniforms or shadow selection, so existing scenes are unchanged.
   */
  readonly shaderViewMatrix?: Float32Array | readonly number[];
  readonly shaderProjectionMatrix?: Float32Array | readonly number[];
  /** threejs-parity SR-04: three's `camera.layers` — nodes whose layers do not intersect this mask are absent from the frame. */
  readonly layerMask?: number;
  resize?(width: number, height: number): void;
  updateCameraMatrices?(): void;
}

export interface ScenePickHit {
  readonly node: SceneNode;
  readonly geometry: Geometry;
  readonly distance: number;
  readonly bounds: SceneBounds3;
  readonly hitPoint?: readonly [number, number, number];
  readonly pointIndex?: number;
  readonly instanceIndex?: number;
  readonly instanceId?: number;
}

export interface ScenePickOptions {
  readonly pointRadius?: number;
  readonly lineRadius?: number;
}

export { DEFAULT_RENDERER_ENVIRONMENT_LIGHTING } from "./renderer/Background";
// A failed endFrame can leave a lease ineligible for release until a later
// frame on the same device ends. Share the retry queue across device owners.
const pendingProjectedSpotLeases = new WeakMap<RenderDevice, Set<ProjectedSpotFrameLease>>();

// The scene compiler has already materialized these items for this frame. A
// weak association preserves its existing collector API without treating an
// arbitrary user-supplied collector as a replay-safe array. A copied or
// wrapped source is unregistered unless the compiler explicitly transfers it.
const staticBatchFrameItems = new WeakMap<RenderSource, {
  readonly items: readonly RenderItem[];
  readonly collect: () => readonly RenderItem[];
}>();

/** Program inputs `warmGeneratedProgramsSync` has warmed for one set of frame-wide inputs, per material. */
interface WarmedItems { readonly frame: readonly unknown[]; readonly byMaterial: WeakMap<object, (readonly unknown[])[]> }
const warmedItems = new WeakMap<object, WarmedItems>();
/** Vertex layouts and draw kinds of one material that are told apart. */
const WARMED_PER_MATERIAL = 8;

/** Record one item's inputs, `size` values of `inputs` from `start` on: the material and its revision first. False when they were known. */
function rememberWarmed(warmed: WarmedItems, inputs: readonly unknown[], start: number, size: number): boolean {
  const material = inputs[start] as object;
  let list = warmed.byMaterial.get(material);
  if (list?.some((known) => known.every((value, i) => Object.is(value, inputs[start + i])))) return false;
  // Entries of an earlier revision (base or override) can never match again.
  if (!list || list.length >= WARMED_PER_MATERIAL || list[0]![1] !== inputs[start + 1] || list[0]![2] !== inputs[start + 2]) warmed.byMaterial.set(material, list = []);
  list.push(inputs.slice(start, start + size));
  return true;
}

const CONTACT_SHADOW_DEGRADED_KEY = "prd02.contactShadowDegraded";
const contactShadowDegradedWarned = new Set<string>();
function warnContactShadowDegradedOnce(reason: string, detail?: string): void {
  if (contactShadowDegradedWarned.has(reason)) return;
  contactShadowDegradedWarned.add(reason);
  console.warn(`CONTACT_SHADOW_DEGRADED: ${reason}${detail ? ` (${detail})` : ""}. The contact shadow mask is skipped for these frames; the scene still draws.`);
}

/**
 * Warmup (precompile) only builds programs and consumes no managed atmosphere packet, and the app keeps publishing
 * atmosphere revisions while its async compiles await. Re-bind the operation to the live snapshot instead of failing
 * the boot with PRD07_ATMOSPHERE_SNAPSHOT_STALE; a revoked operation still fails in assertPrd07RendererOperation, and
 * a frame still fails closed because it draws with its captured packet. (Kept here so the public PRD07 bridge
 * declarations stay identical to 5.0.0.)
 */
function refreshPrd07WarmupSnapshot(operation: Prd07RendererOperation): void {
  const { authority } = operation.mount;
  if (operation.closed || !operation.mount.live || !authority.isLive() || authority.isCurrent(operation.snapshot)) return;
  const live = authority.capture();
  if (live && authority.isCurrent(live)) (operation as { snapshot: typeof live }).snapshot = live;
}

export interface RendererProbeFaceOptions {
  /** Temporarily fitted shadow map for scene probe batches. The capture host owns the map. */
  readonly shadowMap?: ForwardShadowMapOptions;
  readonly sky?: AuraSkySpecLike | null;
  readonly skyOnly?: boolean;
  readonly cameraPosition?: readonly [number, number, number];
  /** Supplies the individual transforms used by materials with separate view and projection uniforms. */
  readonly cameraMatrices?: {
    readonly viewMatrix: Float32Array | readonly number[];
    readonly projectionMatrix: Float32Array | readonly number[];
  };
  /**
   * Shadow the capture like the main view: with the source's `shadow` options enabled, the sun cascades and the
   * shadowed spot / point lights are rendered fitted to this camera (into capture-owned maps that never touch the
   * main frame's) and bound to the capture's draws. `viewProjectionMatrix` is the camera the cascades are fitted
   * to; pass the un-clipped frustum when the raster projection carries an oblique near plane. Ignored when
   * `shadowMap` is given.
   */
  readonly shadow?: {
    readonly viewProjectionMatrix: Float32Array | readonly number[];
    readonly viewMatrix: Float32Array | readonly number[];
    readonly cameraPosition: readonly [number, number, number];
  };
}

/** Renderer-owned, deterministic pass over validated portable material graphs. */
export interface NodesHandler {
  readonly backends: readonly ShaderGraphTarget[];
  readonly compile: (graph: ShaderGraphDocument, backend: ShaderGraphTarget) => ShaderGraphDocument;
  readonly dispose?: () => void;
}

/**
 * Draws scenes, render sources or lists of render items to a canvas or a render target through one
 * render device (WebGL2 or WebGPU). Create it with the asynchronous `Renderer.create`; the constructor is
 * for code that already owns a device. `render` is synchronous and returns the device diagnostics of the
 * frame. Call `dispose()` when done: it stops the animation loop, frees the renderer's GPU resources and
 * disposes the device unless another renderer still uses it. After that `render`, `resize` and the other
 * frame methods throw a `RenderDeviceError` with code `"DISPOSED_DEVICE"`.
 *
 * @example
 * ```ts
 * import { Geometry, PerspectiveCamera, Renderer, UnlitMaterial } from "@aura3d/engine/renderer";
 *
 * const canvas = document.querySelector("canvas")!;
 * const renderer = await Renderer.create({ canvas });
 * const camera = new PerspectiveCamera({ aspect: canvas.clientWidth / canvas.clientHeight });
 * camera.transform.setPosition(0, 0, 3);
 * const items = [{ geometry: Geometry.cube(1), material: new UnlitMaterial({ color: [1, 0.4, 0.1, 1] }) }];
 * renderer.startAnimationLoop(() => {
 *   renderer.resizeToDisplay();
 *   renderer.render(items, camera);
 * });
 * ```
 */
/** Builds the weighted transparent pass once the frame's graph reads and queue items are known. */
type WeightedPassBuilder = (args: {
  readonly reads: readonly string[];
  readonly queues: readonly TransparentQueueItem[];
  readonly contributorContext: FrameContributorContext;
}) => RenderPass;

export class Renderer {
  /** @internal Collect logical scene members before batching so each guide keeps its own identity. */
  collectSceneGuideItems(source: RenderSource, camera: CameraLike): readonly RenderItem[] {
    return collectRenderItemsWithDiagnostics(source, undefined, undefined, false, camera.layerMask, this).logicalItems;
  }

  /** @internal Bind a materialized, compiler-owned frame to the existing collector contract. */
  static bindCompilerFrameItems(source: RenderSource, items: readonly RenderItem[]): void {
    const collect = () => items;
    source.collectRenderItems = collect;
    staticBatchFrameItems.set(source, { items, collect });
  }

  /** @internal Preserve that contract only across the compiler's item-reuse copy. */
  static inheritCompilerFrameItems(source: RenderSource, copy: RenderSource, items: readonly RenderItem[]): void {
    const owned = staticBatchFrameItems.get(source);
    if (owned && source.collectRenderItems === owned.collect && source.renderItems == null && source.scene == null) {
      Renderer.bindCompilerFrameItems(copy, items);
    }
  }

  /** Copy the active or named target after resolve, or stage and present one supplied frame. */
  async copyFramebuffer(options: FramebufferCopyOptions): Promise<void> {
    this.assertAlive();
    return copyFramebuffer(this, this.width, this.height, options);
  }

  public readonly device: RenderDevice;
  private nodesInstallation?: { readonly backend: ShaderGraphTarget; readonly handler: NodesHandler };

  /** Install a pass for material.node(options, renderer) and tsl.compile(options, renderer). */
  setNodesHandler(handler?: NodesHandler): void {
    this.assertAlive();
    const previous = this.nodesInstallation?.handler;
    if (handler === previous) return;
    const backend = this.device.kind === "webgpu" ? "wgsl" : "glsl";
    if (handler !== undefined && (!Array.isArray(handler?.backends) || !handler.backends.includes(backend) ||
        typeof handler.compile !== "function" || (handler.dispose !== undefined && typeof handler.dispose !== "function"))) {
      throw new TypeError(`Nodes handler must support ${backend}`);
    }
    this.nodesInstallation = handler && Object.freeze({ backend, handler });
    previous?.dispose?.();
  }

  /** Identity changes on replacement, so cached transforms belong to exactly one installation. */
  getNodesHandler() {
    this.assertAlive();
    return this.nodesInstallation;
  }

  private readonly ownedQrFlags: QrFlags | undefined;
  private readonly graph = new RenderGraph();
  private weightedTransparency?: WeightedTransparency;
  /** This frame renders into the private HDR target because weighted transparency needs opaque depth. */
  private weightedPrivateTarget = false;
  private lastTransparency: { readonly mode: "weighted" | "sorted" | "failed"; readonly code?: string; readonly reason?: string; readonly orderIndependent?: number; readonly output?: "private-hdr-target" } | null = null;
  /**
   * Outcome of the most recent frame whose source requested
   * `transparencyMode: "weighted"`: `{ mode: "weighted" }` when the weighted
   * phases and composite ran (WebGL2 or WebGPU), `{ mode: "sorted", code,
   * reason }` when the group kept sorted transparency (for example
   * `WEIGHTED_TRANSPARENCY_ITEM_UNSUPPORTED` for a custom shader, per-draw
   * callback or non-alpha blend, `..._FLOAT_BLEND_UNSUPPORTED`,
   * `..._DEPTH_UNSUPPORTED`, `..._DEPTH_CONVENTION_UNSUPPORTED`,
   * `..._PROGRAM_UNSUPPORTED` while a variant compiles, or
   * `..._FRAME_UNSUPPORTED` for an internal benchmark-mask or unlit capture),
   * or `{ mode: "failed" }`. `{ mode: "sorted", orderIndependent }` without a `code` means nothing needed weighting: the
   * group held only additive/multiply blends, drawn in their own pass. MSAA, TAA, fog, image lighting, transmission,
   * splats, volumes, clipping, contact shadows, photometric/projected lights,
   * advanced lighting, deferred-opaque and multi-view frames run weighted.
   * `null` when the last frame did not request weighted transparency. Engine
   * apps read the same value from `app.diagnostics().transparency`.
   */
  get transparencyDiagnostics(): Readonly<{ readonly mode: "weighted" | "sorted" | "failed"; readonly code?: string; readonly reason?: string; readonly orderIndependent?: number; readonly output?: "private-hdr-target" }> | null {
    return this.lastTransparency;
  }
  private readonly frameTrace = new PostStageTrace();
  private readonly inspectionAppId = ++nextInspectionAppId;
  private readonly inspectedViews: { view: InspectedView; target?: RenderTarget }[] = [];
  private readonly inspectionTiming = new FrameInspectionTiming();
  private readonly inspectionTimingByTrace = new WeakMap<PostStageTraceSession, InspectionTimingCapture>();
  private readonly inspectionHistory: { readonly inspection: RendererFrameInspection; readonly timing: InspectionTimingCapture }[] = [];
  private activeFrameTrace: PostStageTraceSession | null = null;
  private readonly inspectionStartByTrace = new WeakMap<PostStageTraceSession, number | null>();
  private lastFrameInspection: RendererFrameInspection | null = null;
  private lastInspectionTiming: InspectionTimingCapture | null = null;
  /** Standalone `Renderer.create()` stays always-armed; app mounts opt into lazy sliding-window inspection. */
  private inspectionAlwaysArmed = true;
  private inspectionArmedFramesRemaining = 0;
  private lastUnarmedFrame: UnarmedFrameInspectionRecord | null = null;
  private readonly unarmedFrameSlot: UnarmedFrameInspectionRecord = { frameNumber: 0, submitted: false, complete: false };
  private readonly unarmedViewSlot: UnarmedInspectedViewRecord = {
    app: 0, generation: 0, view: "single", revision: 0, width: 0, height: 0,
    output: "canvas", attachments: Object.freeze([]), requestedGuides: false, resolvedGuides: false, executedGuides: false
  };
  private unarmedViewCount = 0;
  private readonly lastUnarmedExtraViews: UnarmedInspectedViewRecord[] = [];
  private lightweightFrameDiagnosticsDepth = 0;
  private lastFrameDiagMeta: LastFrameDiagnosticsMeta | null = null;
  private lastDirectPreflightState: DirectPreflightSnapshot | null = null;
  private lastDirectPreflightHeld = false;
  private readonly shaderLibrary: ShaderLibrary;
  private readonly host: RendererHost;
  /**
   * Depth target reused by the renderer-owned shadow pass across frames.
   *
   * A new `ShadowPass` is constructed per frame, so letting the pass own its target reallocated
   * textures and re-ran `checkFramebufferStatus` every frame. Keyed by size so a shadow-size change
   * still reallocates exactly once.
   */
  private shadowDepthTarget: RenderTarget | null = null;
  private lastShadowEvidence: Record<string, unknown> | null = null;
  private pendingShadowEvidence: {
    readonly shadowMap: ForwardShadowMapOptions;
    readonly stabilize: boolean;
    readonly shadowRenderTargetsAllocated: number | null;
    submissionFrameId?: number;
  } | null = null;
  private cachedViewAttachments: {
    readonly target: RenderTarget;
    readonly targetId: number;
    readonly sameOutput: boolean;
    readonly resolvedGuides: boolean;
    readonly width: number;
    readonly height: number;
    readonly samples: number;
    readonly depthOnly: boolean;
    readonly depthStorage: string | undefined;
    readonly attachments: readonly ViewAttachment[];
  } | null = null;
  private readonly syncWarmupScratch: unknown[] = [];
  private submittedShadowFrameId = 0;
  /** Actual shadow resources selected for the most recent submitted forward pass. */
  getShadowEvidence(): Readonly<Record<string, unknown>> | null {
    if (this.pendingShadowEvidence !== null) {
      const pending = this.pendingShadowEvidence;
      const sm = pending.shadowMap;
      const evidence: Record<string, unknown> = {
        lightMatrix: Array.from(sm.lightMatrix),
        cascades: sm.cascades?.map(c => ({ index: c.index, near: c.near, far: c.far, lightMatrix: Array.from(c.shadowMap.lightMatrix) })) ?? [],
        pointFaceMatrices: sm.pointLight ? Array.from(sm.pointLight.faceMatrices) : [],
        pointFaceRects: sm.pointLight ? Array.from(sm.pointLight.faceRects) : [],
        stabilize: pending.stabilize,
        shadowRenderTargetsAllocated: pending.shadowRenderTargetsAllocated,
      };
      if (pending.submissionFrameId !== undefined) evidence.submissionFrameId = pending.submissionFrameId;
      this.lastShadowEvidence = evidence;
      this.pendingShadowEvidence = null;
    }
    return this.lastShadowEvidence;
  }
  /**
   * Forward-color target reused by the postprocess path across frames.
   *
   * This was allocated fresh inside every `render()` call and pushed onto `ownedTargets`, which
   * disposes it at end of frame. Creating a render target allocates textures and runs
   * `checkFramebufferStatus` — both synchronous GPU operations — so an animating postprocess route
   * paid a full target build-and-teardown every frame.
   */
  private supersampling?: SupersamplingPass;
  private forwardColorTarget: { readonly target: RenderTarget; readonly key: string } | null = null;
  /** Single-sample HDR/depth/coverage source a 4x native depth-of-field producer resolves into. */
  private nativeDofResolveTarget: { readonly target: RenderTarget; readonly key: string } | null = null;
  private selectiveBloomTarget: (SelectiveBloomTarget & { readonly key: string }) | null = null;
  public readonly canvas?: HTMLCanvasElement | OffscreenCanvas;
  private width: number;
  private height: number;
  private clearColor: readonly [number, number, number, number];
  private outputClearColor: readonly [number, number, number, number] | undefined;
  private directLinearClearValid = true;
  private opaqueClearWarned = false;
  private disposed = false;
  private disposalInProgress = false;
  private retiredDeviceCleanupOwner = false;
  private readonly deviceDisposalOwner = {};
  private deviceDisposalVersion = 0;
  private deviceCompletionFailed = false;
  private deviceCompletionPending = false;
  private particleCleanupPending = false;
  private particleCleanupInProgress = false;
  private readonly drawingPathOptions: RendererDrawingPathOptions;
  private readonly nativeDrawingPipelines?: RendererNativeDrawingPipelines;
  private lastDrawingPath: RendererDrawingPathDiagnostics | null = null;
  private lastBenchmarkMaskFrame: RendererBenchmarkMaskFrame | null = null;
  private transmissionScale?: number;
  get transmissionResolutionScale(): number | undefined { return this.transmissionScale; }
  set transmissionResolutionScale(scale: number | undefined) {
    if (scale !== undefined && (!(scale > 0 && scale <= 1) || !Number.isFinite(scale))) {
      throw new RangeError("transmissionResolutionScale must be in (0, 1].");
    }
    this.transmissionScale = scale;
  }

  private readonly transmissionViews = new Map<string | number, { readonly frameId: number; readonly diagnostics: Prd04TransmissionDiagnostics }>();
  transmissionDiagnostics(): readonly Prd04TransmissionDiagnostics[] {
    return [...this.transmissionViews.values()].filter(entry => entry.frameId === this.authoredFrameId)
      .map(({ diagnostics }) => ({
        ...diagnostics, issues: [...diagnostics.issues],
        ...(diagnostics.targetActive || !diagnostics.dispersion ? {} : {
          dispersion: diagnostics.dispersion.map(entry => ({ ...entry, activeBands: 0 as const, bandIors: [],
            neutralizedBy: [...new Set([...entry.neutralizedBy, "capture-unavailable"])] }))
        })
      }));
  }
  private failTransmissionDiagnostics(): void {
    for (const [view, entry] of this.transmissionViews) {
      this.transmissionViews.set(view, { ...entry, diagnostics: { ...entry.diagnostics, targetActive: false, mipCount: 0 } });
    }
  }
  private capture?: FrameCapture;

  /**
   * Capture the next full-size HDR view. Zero denotes uncovered pixels unless $background is specified.
   *
   * `objectIds` maps runtime ids to the values written into the capture's `ids` attachment. Omit it, or pass an empty
   * map, to read only the linear radiance: any scene works, whether or not its items have runtime ids. With entries, every
   * item that has a runtime id must be listed (`FRAME_CAPTURE_UNKNOWN_OBJECT` otherwise); items without one draw as
   * occluders with ID 0 and are counted in the result's `unidentified`.
   */
  requestFrameCapture(frame: object, objectIds?: ReadonlyMap<string, number>, options?: { readonly includeNormals?: boolean }): void {
    this.assertAlive();
    if (this.renderingAuthoredPass) throw new Error("FRAME_CAPTURE_BUSY");
    (this.capture ??= new FrameCapture(this.device)).request(frame, objectIds, options);
  }

  /** Native handles are borrowed until the next frame, resize, cancellation or disposal. */
  getFrameCapture(frame: object): NativeFrameCapture {
    this.assertAlive();
    if (!this.capture || this.renderingAuthoredPass) throw new Error("FRAME_CAPTURE_UNAVAILABLE");
    return this.capture.get(frame);
  }

  cancelFrameCapture(): void { this.capture?.cancel(); }

  private resolveFrameCapture(scene: RenderTarget | undefined, options: ForwardPassOptions, unsupported: boolean, replayable: boolean): void {
    if (unsupported || this.renderingViews || this.activeRasterViewport) throw new Error("FRAME_CAPTURE_VIEW");
    this.capture!.resolve(scene, this.width, this.height, options.items, items => {
      const pass = new ForwardPass({ ...options, items, disableCombinedDraw: true, outputColorSpace: "linear",
        shaderLibrary: this.shaderLibrary, qualityTier: this.liveQualityTier()?.settings, blockOnPrograms: true,
        onPendingProgramDraw: () => { throw new Error("FRAME_CAPTURE_PROGRAM_PENDING"); } });
      withRendererQrFlags(this.device, () => pass.execute({ device: this.device, width: this.width, height: this.height }));
    }, replayable);
  }

  private benchmarkMaskArmed = false;
  private benchmarkMaskResourcesValid: (() => boolean) | null = null;
  /** Internal benchmark observation; geometry and materials remain renderer-owned. */
  benchmarkMaskFrame(): RendererBenchmarkMaskFrame | null {
    if (this.disposed || this.device.disposed || this.device.contextLost || (this.benchmarkMaskResourcesValid && !this.benchmarkMaskResourcesValid())) {
      this.lastBenchmarkMaskFrame = null;
      this.benchmarkMaskResourcesValid = null;
    }
    return this.lastBenchmarkMaskFrame;
  }
  /** Snapshot collection is opt-in because it copies the submitted geometry. */
  armBenchmarkMaskFrame(): () => void {
    this.assertAlive();
    if (this.benchmarkMaskArmed) throw new Error("BENCHMARK_FRAME_BUSY");
    this.benchmarkMaskArmed = true;
    this.lastBenchmarkMaskFrame = null;
    this.benchmarkMaskResourcesValid = null;
    let armed = true;
    return () => {
      if (!armed) return;
      armed = false;
      this.benchmarkMaskArmed = false;
      this.lastBenchmarkMaskFrame = null;
      this.benchmarkMaskResourcesValid = null;
    };
  }
  invalidateBenchmarkMaskFrame(): void {
    this.lastBenchmarkMaskFrame = null;
    this.benchmarkMaskResourcesValid = null;
  }
  private nativeDrawingPipeline: { readonly key: string; readonly generation: number; readonly pipeline: DeferredPipeline | MeshletPipeline | VisibilityBufferPipeline } | null = null;
  private readonly retiredNativeDrawingOwners = new Map<NativeDrawingOwner, () => void>();
  private readonly nativeDrawingRetirementWaiters = new Set<() => void>();
  private readonly nativeDrawingLossCleanupFailures: unknown[] = [];
  private readonly precompileControllers = new Set<AbortController>();
  private nativeDrawingWarmup: Promise<void> | null = null;
  /** Actual path used by the most recently submitted frame. */
  get drawingPathDiagnostics(): RendererDrawingPathDiagnostics | null { return this.lastDrawingPath; }
  private animationLoop: RendererAnimationLoopImpl | null = null;
  private readonly fusedLdrPostprocessScratch: FusedLdrPostProcessScratch = {};
  // §6.9 resolution policy state (present only when `options.resolution` is set).
  private readonly resolutionOptions?: AuraResolutionOptions;
  private readonly qualityTier?: Pick<AuraQualityTierSettings, "maxPixelRatio" | "minRenderScale">;
  private readonly qualityTierName?: AuraQualityTier;
  private programWarmup?: ProgramWarmup;
  private readonly environmentLightingCache = new EnvironmentLightingCache();
  private syncWarmup?: readonly unknown[];
  /** C-05 state: requested output options, the resolved HDR scene target, and the depth copy. */
  private outputOptions: RendererOutputOptions;
  private hdrSceneTarget: { readonly target: RenderTarget; readonly key: string } | null = null;
  private hdrMsaaMrtDegraded = false;
  private hdrMsaaDepthDegraded = false;
  private sceneDepthCopyTarget: RenderTarget | null = null;
  private lastAppliedOutput: RendererAppliedOutput | null = null;
  /** T0-07: C-36-shaped record of the last legacy postprocess chain skipped
   *  under A3D_QR_CORE_OUTPUT (`null` when nothing was skipped). Read by the
   *  engine's C-31 `output.postSkipped` section; routing through PostGraph v2
   *  is lane 03's Q-03-2/Q-03-3. */
  private lastPostSkipped: CoreOutputPostSkipped | null = null;
  get postSkipped(): CoreOutputPostSkipped | null {
    return this.lastPostSkipped;
  }
  /** False when this renderer's flags pin the HDR-target/OutputPass route off (the direct canvas path). */
  get outputPathActive(): boolean {
    return qrCoreOutputOn(rendererQrFlags(this.device));
  }
  private resolutionGovernor?: ResolutionGovernor;
  private renderScaleCeiling = 1;
  private readonly unsubscribeDprWatch?: () => void;
  /** C-28 FrameStats feeding the governor (intervalMs until lane 11's gpuMs lands). */
  private readonly frameStatsMonitor?: FrameStatsLike;
  /** PRD-02 S12: private graph for `renderProbeFace` (never the main frame graph). */
  private probeGraph?: RenderGraph;
  private probeSkyPass?: ProbeSkyPassLike;
  private readonly photometricProfiles?: RendererOptions["photometricProfiles"];
  private photometricResources?: PhotometricFrameResources;
  private readonly clusteredLighting: ClusteredForwardLightingOptions;
  private clusteredLightingPool?: ClusteredForwardTexturePool;
  private readonly projectedSpotImages?: RendererOptions["projectedSpotImages"];
  /**
   * Takes exclusive renderer ownership of `temporalHistory` until disposal and
   * any in-flight frame cleanup finish. Use a separate history per renderer.
   */
  constructor(device: RenderDevice, options: RendererOptions & { readonly shaderLibrary: ShaderLibrary; readonly nativeDrawingPipelines?: RendererNativeDrawingPipelines }, temporalHistory?: TemporalHistory) {
    this.transmissionResolutionScale = options.transmissionResolutionScale;
    if (temporalHistory) {
      if (rendererTemporalHistoryOwners.has(temporalHistory)) {
        throw new RenderDeviceError("TemporalHistory is already owned by another renderer", "TEMPORAL_HISTORY_IN_USE");
      }
      rendererTemporalHistoryOwners.set(temporalHistory, this.viewScopeId);
    }
    let constructionComplete = false;
    let lossDuringConstruction = false;
    let nativePost: RendererNativePostTransactions | undefined;
    let nativePostOwnerInstalled = false;
    let deviceOwnerAdded = false;
    try {
    this.device = device;
    validateRendererOutputAlpha(options.output ?? {});
    if (rendererDeviceDisposalsInProgress.has(device)) {
      throw new RenderDeviceError("Cannot attach a renderer during device disposal", "RENDERER_DEVICE_DISPOSAL_BUSY");
    }
    if (options.photometricProfiles !== undefined && (!options.photometricProfiles || typeof options.photometricProfiles.onUnsupported !== "function")) {
      throw new TypeError("Photometric profiles require an unsupported-draw diagnostic callback");
    }
    this.photometricProfiles = options.photometricProfiles;
    this.clusteredLighting = {
      ...options.clusteredLighting,
      maxTextureSize: device.maxShadowAtlasSize ?? 8192,
      scheduler: options.clusteredLighting?.dynamic ? new DynamicLightScheduler() : undefined
    };
    if (options.projectedSpotImages !== undefined && (!options.projectedSpotImages ||
        typeof options.projectedSpotImages.resolveResource !== "function" || typeof options.projectedSpotImages.onUnsupported !== "function")) {
      throw new TypeError("Projected spot images require a resource resolver and unsupported-draw diagnostic callback");
    }
    this.projectedSpotImages = options.projectedSpotImages;
    this.ownedQrFlags = options.qrFlags;
    this.drawingPathOptions = options.drawingPath ?? { mode: "forward" };
    if (!["forward", "deferred", "meshlet", "visibility"].includes(this.drawingPathOptions.mode)) {
      throw new RenderDeviceError("Unknown renderer drawing path.", "INVALID_DRAWING_PATH", { mode: this.drawingPathOptions.mode });
    }
    if (this.drawingPathOptions.allowFallback !== undefined && typeof this.drawingPathOptions.allowFallback !== "boolean") {
      throw new RenderDeviceError("Renderer drawing-path allowFallback must be boolean.", "INVALID_DRAWING_PATH");
    }
    this.nativeDrawingPipelines = options.nativeDrawingPipelines;
    if (this.drawingPathOptions.mode !== "forward" && !this.nativeDrawingPipelines) {
      throw new RenderDeviceError("Advanced drawing pipelines have not been loaded; construct the renderer through Renderer.create.", "NATIVE_DRAW_PATH_NOT_LOADED");
    }
    armFirstFrameGate();
    if (options.qrFlags) setRendererQrFlags(options.qrFlags, device);
    this.temporalHistory = temporalHistory;
    this.unsubscribeTemporalDeviceLoss = (device as RenderDevice & {onDeviceLost?: (listener: () => void) => () => void}).onDeviceLost?.(() => {
      if (this.disposed) return;
      if (this.temporalHistory && rendererTemporalHistoryOwners.get(this.temporalHistory) !== this.viewScopeId) return;
      if (!constructionComplete) { lossDuringConstruction = true; return; }
      this.releaseLostDeviceResources();
    });
    this.canvas = options.canvas;
    this.width = options.width ?? inferInitialCanvasDimension(options.canvas, "width");
    this.height = options.height ?? inferInitialCanvasDimension(options.canvas, "height");
    this.clearColor = options.clearColor ?? [0, 0, 0, 1];
    this.outputClearColor = options.outputClearColor;
    this.outputOptions = options.output ?? {};
    setOutputAlphaPreserving(device, outputPreservesAlpha(this.outputOptions));
    this.shaderLibrary = options.shaderLibrary;
    this.host = {
      device,
      shaderLibrary: options.shaderLibrary,
      fusedLdrPostprocessScratch: this.fusedLdrPostprocessScratch,
      frameIndex: 0
    } as unknown as RendererHost;
    const host = this.host;
    Object.defineProperty(host, "width", { enumerable: true, get: () => this.width, set: (value: number) => { this.width = value; } });
    Object.defineProperty(host, "height", { enumerable: true, get: () => this.height, set: (value: number) => { this.height = value; } });
    Object.defineProperty(host, "shadowDepthTarget", { enumerable: true, get: () => this.shadowDepthTarget, set: (value: RenderTarget | null) => { this.shadowDepthTarget = value; } });
    this.host.post = new RendererPostprocessPipeline(this.host);
    this.host.shadows = new RendererShadowOrchestrator(this.host);
    this.resolutionOptions = options.resolution;
    this.qualityTier = options.qualityTier;
    this.qualityTierName = options.qualityTierName;
    if (options.resolution !== undefined && options.resolution.dynamic !== false) {
      this.resolutionGovernor = new ResolutionGovernor({
        targetFrameMs: options.resolution.targetFrameMs ?? 16.7,
        minRenderScale: options.resolution.minRenderScale ?? options.qualityTier?.minRenderScale ?? 0.5,
        maxRenderScale: 1,
        devicePixelRatio: typeof globalThis !== "undefined" ? globalThis.devicePixelRatio : undefined,
        allowSubCssResolution: options.resolution.allowSubCssResolution
      });
      // C-28 slot: the default impl is a real FrameStats (gpuMs stays null
      // until prd11's timer queries land); flags would pick prd11's provider.
      this.frameStatsMonitor = frameStatsSlot.get({ values: {}, on: () => false })(240);
    }
    // §6.9: re-evaluate the canvas pixel ratio when the display DPR changes.
    this.unsubscribeDprWatch = options.resolution !== undefined && this.canvas
      ? watchDevicePixelRatio(() => {
          if (this.disposed) return;
          try { this.resizeToDisplay(); } catch { /* keep the current backing size on transient reads */ }
        })
      : undefined;
    this.resizeCanvas(this.width, this.height);
    if (temporalHistory && (device.kind === "mock" || device.kind === "webgl2")) this.releaseTemporalTransferTracker = temporalHistory.retainRendererDevice(device);
    nativePost = this.nativePostTransactions();
    if (nativePost) {
      installRendererPostOwner(device, this.viewScopeId, this.#nativePostOwner);
      nativePostOwnerInstalled = true;
      const post = nativePost;
      withRendererPostAccess(device, this.viewScopeId, this.#nativePostOwner, "register", undefined, undefined, undefined,
        () => post.registerNativePostRenderer(this.viewScopeId));
      this.#nativePostRegistered = true;
    }
    addRendererDeviceOwner(device, this);
    deviceOwnerAdded = true;
    if (device.kind === "webgpu") {
      (globalThis as Record<symbol, unknown>)[Symbol.for("@aura3d/rendering/activeWebGPUFeatures/v1")] = device;
    }
    webgl2DeviceHost(device)?.lifecycle.useRendererContextEvents();
    Object.defineProperty(this, RENDERER_PERF_CONTROL_SYMBOL, {
      configurable: true,
      value: {
        setLazyFrameInspection: (enabled: boolean): void => {
          this.inspectionAlwaysArmed = !enabled;
          if (!enabled) this.inspectionArmedFramesRemaining = 0;
        },
        withLightweightFrameDiagnostics: <T>(fn: () => T): T => {
          this.lightweightFrameDiagnosticsDepth += 1;
          try { return fn(); }
          finally { this.lightweightFrameDiagnosticsDepth -= 1; }
        },
        withLightweightFrameDiagnosticsAsync: async <T>(fn: () => Promise<T>): Promise<T> => {
          this.lightweightFrameDiagnosticsDepth += 1;
          try { return await fn(); }
          finally { this.lightweightFrameDiagnosticsDepth -= 1; }
        },
        hydrateLatestDiagnostics: (): RenderDeviceDiagnostics => this.hydrateLatestFrameDiagnostics()
      }
    });
    constructionComplete = true;
    if (lossDuringConstruction) this.releaseLostDeviceResources();
    } catch (error) {
      // No failed constructor may leave a callback able to retire a later
      // owner's history, even if the underlying unsubscribe itself fails.
      this.disposed = true;
      try { this.unsubscribeTemporalDeviceLoss?.(); } catch { /* Preserve the construction error. */ }
      try { this.unsubscribeDprWatch?.(); } catch { /* Preserve the construction error. */ }
      try { this.releaseTemporalTransferTracker?.(); } catch { /* Preserve the construction error. */ }
      if (nativePostOwnerInstalled) {
        const post = nativePost;
        try {
          if (post) withRendererPostAccess(device, this.viewScopeId, this.#nativePostOwner, "unregister", undefined, undefined, undefined,
            () => post.unregisterNativePostRenderer(this.viewScopeId));
        } catch { /* Registration may have failed before installing its scope. */ }
        this.#nativePostRegistered = false;
        removeRendererPostOwner(device, this.viewScopeId, this.#nativePostOwner);
      }
      if (deviceOwnerAdded) removeRendererDeviceOwner(device, this);
      if (temporalHistory && rendererTemporalHistoryOwners.get(temporalHistory) === this.viewScopeId) rendererTemporalHistoryOwners.delete(temporalHistory);
      throw error;
    }
  }
  /**
   * Create a renderer and the render device behind it. Resolves once the device exists and the default
   * shader library is loaded; nothing is drawn yet. Rejects with a `RenderDeviceError` when the back end
   * cannot start (code `"MISSING_CANVAS"` for WebGL2 without a canvas) or when one of `requiredFeatures` is
   * not supported (code `"UNSUPPORTED_RENDER_FEATURE"`); the device is disposed in that case.
   *
   * @example
   * ```ts
   * import { Renderer } from "@aura3d/engine/renderer";
   *
   * // A renderer without a GPU, for unit tests: it validates draws and counts them.
   * const renderer = await Renderer.create({ backend: "mock", width: 320, height: 180 });
   * console.log(renderer.device.kind, renderer.info.render.frame); // "mock" 0
   * renderer.dispose();
   * ```
   */
  static create(options: RendererOptions = {}): Promise<Renderer> {
    return createRenderer(options);
  }

  /** C-28 monitor (PRD-01 Phase 6): lane capture reads cpuSubmitMs percentiles. */
  get frameStats(): FrameStatsLike | undefined {
    return this.frameStatsMonitor;
  }

  /**
   * PRD-02 S12 (lane-01 half): render `source` into one reflection-probe face.
   * Signature matches `ReflectionFaceRenderer` (probes/ReflectionProbeSystem.ts)
   * so it can be passed straight to the probe system:
   *   new ReflectionProbeSystem(..., (face, target, vp) => renderer.renderProbeFace(scene, face, target, vp))
   * - `target` may be any size (128/256 px faces): the probe frame is sized to
   *   it, so RENDER_TARGET_VIEWPORT_MISMATCH does not apply.
   * - Call it OUTSIDE a frame (before `render`): it opens and closes its own
   *   device frame and throws FRAME_ALREADY_ACTIVE if one is open (no nesting).
   * - It uses a private RenderGraph, so the main frame's graph is not cleared.
   * - Linear output, scene lights + environment, no shadows / post / output
   *   encode / frame contributors (a probe is radiance input to shading).
   * Flag-independent; nothing calls it unless a probe system does.
   */
  renderProbeFace(source: RenderSource | Iterable<RenderItem> | Scene, face: 0 | 1 | 2 | 3 | 4 | 5, target: RenderTarget, viewProjection: Float32Array | readonly number[], options: RendererProbeFaceOptions = {}): RenderDeviceDiagnostics {
    const { operation, owned } = takePrd07RendererOperation(this);
    const restoreFlags = this.bindPrd07OperationFlags(operation, owned, true);
    let prd07View: Prd07RendererView | undefined;
    try {
    prd07View = beginPrd07RendererView(operation, `probe:${face}`, this.authoredFrameId);
    if (target.disposed) {
      throw new RenderDeviceError("Probe face target is disposed", "RENDER_TARGET_DISPOSED", { face });
    }
    const vp = toMat4(viewProjection, "viewProjection", `probe face ${face}`);
    // Probe faces are radiance captures with their own standard projection.
    applyFrameDepthConvention(this.device, "standard");
    if (!options.skyOnly) sceneFromSource(source)?.updateWorldTransforms();
    const items = (options.skyOnly ? [] : collectRenderItemsWithDiagnostics(source, vp, undefined, false, undefined, this).items).filter((item) => !item.environmentCube);
    const frameCamera = prd07View ? prd07ProbeCamera(vp) : null;
    const probeSky = options.sky ? (this.probeSkyPass ??= createRegisteredProbeSkyPass(this.device) ?? undefined) ?? null : null;
    if (options.sky && !probeSky) reportMissingProbeSky();
    if (probeSky && options.sky) {
      probeSky.setFog(null);
      probeSky.setSpec(options.sky, 0);
    }
    preparePrd07RendererView(prd07View, frameCamera, rendererQrFlags(this.device), this.authoredTimeSeconds);
    const hooks = prd07View ? createRendererFrameHooks({ device: this.device, source, camera: frameCamera,
      width: target.width, height: target.height, frameIndex: this.authoredFrameId, viewId: `probe:${face}`,
      postScopeId: this.viewScopeId, onContext: (context) => registerPrd07RendererContext(prd07View, context) }) : undefined;
    const frameContext = hooks?.frameContext(items);
    // 6.0: probe faces plan no transmission capture; transmissive materials draw without it (Vault Breakers threw
    // "Current frame transmission capture is unavailable" on every probe face).
    frameContext?.blackboard.set("prd01.transmissionCapturePlanned", false);
    if (frameContext) producePrd07RendererContext(prd07View, frameContext);
    const photometricFrame = this.photometricFrame(`probe:${face}`);
    const projectedSpotFrame = this.projectedSpotFrame(`probe:${face}`);
    const sharedFor = (shadowMap: ForwardShadowMapOptions | undefined): ForwardPassOptions => ({
      items,
      photometricFrame,
      projectedSpotFrame,
      lights: collectRenderLights(source),
      shadowMap,
      environmentLighting: this.environmentLightingCache.collect(this.device, source),
      environmentFog: prd07View && rendererQrFlags(this.device).on("A3D_QR_VFX_FOG")
        ? prd07RendererLegacyFog(prd07View, frameCamera) : collectEnvironmentFog(source),
      cameraViewProjectionMatrix: vp,
      cameraViewMatrix: options.cameraMatrices?.viewMatrix ?? frameCamera?.viewMatrix,
      // Callers providing only the combined transform use an identity view.
      auraFrameCamera: { projectionMatrix: options.cameraMatrices?.projectionMatrix ?? frameCamera?.projectionMatrix ?? vp },
      ...(frameContext ? { frameContext } : {}),
      cameraPosition: options.cameraPosition ?? frameCamera?.position ?? [0, 0, 0],
      outputColorSpace: "linear",
      qualityTier: this.liveQualityTier()?.settings,
      // 6.0: the renderer's own library, so every shader a scene item uses resolves in a probe face too (the lean core
      // library has no screen-space line, custom or portable shaders: Tidebound failed "Shader is not registered:
      // aura3d/screen-space-line" and fell to the safety-net reload). Sharing it also shares the device program cache.
      shaderLibrary: this.shaderLibrary
    });
    const graph = (this.probeGraph ??= new RenderGraph());
    graph.clear();
    const previous = this.device.getRenderTarget?.() ?? null;
    const ownedShadowPasses: Array<{ dispose(): void }> = [];
    const ownedShadowTargets: RenderTarget[] = [];
    this.device.beginFrame(target.width, target.height);
    const packedLoopFrame = beginPackedLoopFrame(this.device);
    try {
      const shadowMap = options.shadowMap ?? (options.shadow && !options.skyOnly
        ? this.probeFaceShadowMap(source, items, options.shadow, ownedShadowPasses, ownedShadowTargets) : undefined);
      // Probe faces have no transmission capture or opaque-phase consumers, so
      // one forward queue preserves renderOrder without a phase barrier.
      graph.addPass(new ForwardPass({ ...sharedFor(shadowMap), framePass: { name: "prd01.probe.opaque", writes: ["aura.probe.color"] } }));
      this.device.setRenderTarget(target);
      this.device.clear(this.clearColor);
      if (probeSky) probeSky.drawSky(new Float32Array(vp));
      if (!options.skyOnly) graph.execute({ device: this.device, width: target.width, height: target.height });
    } finally {
      try {
        try { this.device.setRenderTarget(previous); } finally { this.device.endFrame(); }
      } finally {
        try { this.finishPhotometricFrame(photometricFrame); }
        finally { try { this.finishProjectedSpotFrame(projectedSpotFrame); } finally { this.finishPackedLoopFrame(packedLoopFrame); } }
        graph.clear();
        for (const pass of ownedShadowPasses) pass.dispose();
        for (const owned of ownedShadowTargets) owned.dispose();
      }
    }
    return this.device.getDiagnostics();
    } finally {
      endPrd07RendererView(prd07View);
      restoreFlags();
      if (owned) endPrd07RendererOperation(operation);
    }
  }

  /** `renderProbeFace({ shadow })`: the source's shadows fitted to the capture camera (see `RendererProbeFaceOptions.shadow`). */
  private probeFaceShadowMap(
    source: RenderSource | Iterable<RenderItem> | Scene,
    receivers: readonly RenderItem[],
    camera: NonNullable<RendererProbeFaceOptions["shadow"]>,
    ownedShadowPasses: Array<{ dispose(): void }>,
    ownedTargets: RenderTarget[]
  ): ForwardShadowMapOptions | undefined {
    const shadowOptions = collectRendererShadowOptions(source);
    if (!shadowOptions || shadowOptions.enabled === false) return undefined;
    // Casters come from the whole source, not the capture-culled list: an occluder outside the capture frustum
    // still shadows what the capture sees.
    const casters = collectRenderItemsWithDiagnostics(source, undefined, undefined, false, undefined, this).items
      .filter((item) => item.castShadow !== false && !item.environmentCube);
    const viewProjection = toMat4(camera.viewProjectionMatrix, "viewProjection", "probe face shadow camera");
    return this.executeRendererShadowMap({
      shadowOptions,
      source,
      items: casters,
      lights: collectRenderLights(source),
      ownedTargets,
      ownedShadowPasses,
      cameraPosition: camera.cameraPosition,
      frameCamera: shadowFrameCamera(viewProjection, camera.cameraPosition, camera.viewMatrix),
      receivers,
      capture: true
    });
  }

  /**
   * threejs-parity L7/SR-07: `renderer.precompile` — compiles (and awaits) the
   * generated programs a source needs before first render, without submitting
   * a frame. Returns the number of programs this call compiled and wall time.
   */
  async precompile(
    sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene,
    camera?: CameraLike,
    options: RendererPrecompileOptions = {}
  ): Promise<RendererPrecompileReport> {
    this.assertAlive();
    assertWarmupActive([options.signal]);
    const anticipated = anticipatedLightBuckets(options);
    const effects = options.anticipatedEffects?.map(({ fog, environment }) => {
      if (!["none", "linear", "exp", "exp2", "height", "volumetric"].includes(fog) || !["none", "pmrem-cube", "equirect"].includes(environment)) {
        throw new RenderDeviceError("Invalid anticipated effect combination", "PRECOMPILE_EFFECT_INVALID");
      }
      return { fog, environment };
    });
    const maxVariants = options.maxGeneratedVariantsPerView ?? (anticipated.length || effects?.length ? 128 : undefined);
    if (maxVariants !== undefined && (!Number.isSafeInteger(maxVariants) || maxVariants < 1)) {
      throw new RenderDeviceError("The precompile variant budget must be a positive integer", "PRECOMPILE_VARIANT_BUDGET_INVALID");
    }
    const { controller, release } = beginRendererPrecompileRequest(options.signal, options.timeoutMs);
    this.precompileControllers.add(controller);
    let operation: Prd07RendererOperation | undefined;
    let restoreFlags: (() => void) | undefined;
    try {
      assertWarmupActive([controller.signal]);
      operation = beginPrd07RendererOperation(this);
      restoreFlags = this.bindPrd07OperationFlags(operation, true, true);
      return await this.precompileWithPrd07Operation(sourceOrInput, camera, operation, controller.signal, { anticipated, maxVariants, effects });
    } finally {
      release();
      this.precompileControllers.delete(controller);
      restoreFlags?.();
      endPrd07RendererOperation(operation);
    }
  }

  private async precompileWithPrd07Operation(
    sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene,
    camera: CameraLike | undefined,
    operation: Prd07RendererOperation | undefined,
    signal: AbortSignal,
    variantPlan: PrecompileVariantPlan
  ): Promise<RendererPrecompileReport> {
    assertWarmupActive([signal]);
    if ((variantPlan.anticipated.length || variantPlan.effects?.length) && !qrGeneratedProgramsOn(rendererQrFlags(this.device))) {
      throw new RenderDeviceError("Anticipated direct lights require generated forward programs", "PRECOMPILE_LIGHT_CAPACITY_UNAVAILABLE");
    }
    const generation = this.device.generation;
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const beforeDiagnostics = this.device.getDiagnostics();
    // Some backends expose a cumulative compile counter; others expose the
    // number of live shader programs. Both can measure this warmup, unlike a
    // missing counter defaulted to zero before and after compilation.
    const before = beforeDiagnostics.programCompileCount ?? beforeDiagnostics.shaders;
    const views = collectRendererViews(sourceOrInput);
    const normalized = normalizeRendererInput(sourceOrInput, camera);
    if (advancedLightingPrepare(normalized.source)) {
      throw new RenderDeviceError("Advanced lighting precompile requires a live frame and view", "ADVANCED_LIGHTING_PRECOMPILE_UNAVAILABLE");
    }
    // Preflight every view before invoking a source collector or warming any
    // program. A later unsupported view must not leave an earlier view partly
    // compiled. Capture the updated camera and its culling frustum now because
    // multiple views may reuse the same mutable camera with different sizes.
    const variants: RendererPrecompileReport["variants"][number][] = [];
    const fallbackReasons = new Set<string>();
    const checkedViews = views?.map((view) => {
      assertWarmupActive([signal]);
      sceneFromSource(normalized.source)?.updateWorldTransforms();
      const resolved = this.assertSupportedCameraDepth(resolveCamera(normalized.source, view.camera, view.viewport, { allowSceneCamera: true }));
      return {
        resolved,
        frameCamera: toFrameCamera(resolved, resolved?.viewProjectionMatrix, resolved?.cameraPosition),
        frustum: resolved?.camera?.frustum.clone()
      };
    });
    // A generator or collecting callback may produce a one-shot iterable.
    // Snapshot it once so later cameras warm their own visible materials too.
    const sharedSource = views ? snapshotRendererSource(normalized.source) : normalized.source;
    const cullingFrustums = checkedViews?.map(({ resolved, frustum }) =>
      frustum ?? matrixViewSceneFrustum(sharedSource, resolved));
    const inputs = views ? views.map((view) => viewFrameInput({ source: sharedSource }, camera, view)) : [normalized];
    for (let index = 0; index < inputs.length; index += 1) {
      assertWarmupActive([signal]);
      const viewId = views ? viewHistoryId(views[index]?.id ?? index) : "single";
      const prd07View = beginPrd07RendererView(operation, viewId, this.authoredFrameId);
      try {
      const { source, camera: inputCamera } = inputs[index]!;
      sceneFromSource(source)?.updateWorldTransforms();
      const viewport = views?.[index]?.viewport;
      const checkedView = checkedViews?.[index];
      const resolvedCamera = this.assertSupportedCameraDepth(checkedView ? checkedView.resolved : resolveCamera(source, inputCamera, viewport ?? { width: this.width, height: this.height }, { allowSceneCamera: true }));
      const cameraViewProjection = resolvedCamera?.viewProjectionMatrix;
      const collected = collectRenderItemsWithDiagnostics(source, cameraViewProjection, resolvedCamera?.camera, false, resolvedCamera?.layerMask, this, undefined, rendererQrFlags(this.device), this.device, cullingFrustums?.[index], !views);
      assertWarmupActive([signal]);
      const frameCamera = checkedView
        ? checkedView.frameCamera && { ...checkedView.frameCamera, position: collectSourceCameraPosition(source) ?? checkedView.frameCamera.position }
        : toFrameCamera(resolvedCamera, cameraViewProjection, collectSourceCameraPosition(source) ?? resolvedCamera?.cameraPosition);
      preparePrd07RendererView(prd07View, frameCamera, rendererQrFlags(this.device), this.authoredTimeSeconds);
      const hooks = prd07View ? createRendererFrameHooks({ device: this.device, source, camera: frameCamera,
        width: viewport?.width ?? this.width, height: viewport?.height ?? this.height,
        frameIndex: this.authoredFrameId, viewId, postScopeId: this.viewScopeId,
        onContext: (context) => registerPrd07RendererContext(prd07View, context) }) : undefined;
      const frameContext = hooks?.frameContext(collected.items);
      if (frameContext) producePrd07RendererContext(prd07View, frameContext);
      this.warmOutputSrgb = this.frameOutputsSrgb(source);
      const warmed = await waitForWarmup(this.warmGeneratedPrograms(
        collected.items,
        collectRenderLights(source),
        this.environmentLightingCache.collect(this.device, source),
        prd07View && rendererQrFlags(this.device).on("A3D_QR_VFX_FOG")
          ? prd07RendererLegacyFog(prd07View, frameCamera) : collectEnvironmentFog(source),
        collectForwardShadowMap(source),
        cameraViewProjection,
        collectRendererShadowOptions(source),
        sourceMayClip(source),
        frameContext,
        false,
        signal,
        undefined,
        variantPlan
      ), [signal]);
      if (operation) refreshPrd07WarmupSnapshot(operation), assertPrd07RendererOperation(operation);
      if (warmed) {
        for (const feature of collectWarmupFeatures(warmed.input, warmed.tier, variantPlan.maxVariants)) {
          variants.push({ view: index, key: programKey(feature), kind: "program", ready: true });
        }
      } else fallbackReasons.add("generated-programs-disabled");
      // WP-03: direct-to-canvas forward draws have a target identity known
      // before the frame; build their native pipelines now (no presentation).
      if (warmed && !views && this.warmOutputSrgb && this.drawingPathOptions.mode === "forward" && collectRenderTarget(source) === undefined) {
        const reason = await this.warmForwardPipelinesForPrecompile(collected.items, warmed, generation, signal, (key, ready, fallbackReason) => {
          variants.push({ view: index, key, kind: "pipeline", ready, ...(fallbackReason ? { fallbackReason } : {}) });
        });
        if (reason) fallbackReasons.add(reason);
      } else if (this.device.kind === "webgpu") fallbackReasons.add("target-requires-live-frame");
      } finally { endPrd07RendererView(prd07View); }
    }
    assertWarmupActive([signal]);
    if (this.device.contextLost || this.device.generation !== generation) throw new RenderDeviceError("Device changed during precompile", "DEVICE_LOST");
    // App-managed frames need contributor collection before native admission;
    // do not speculate about their native pipeline identity here.
    if (!operation) await this.warmNativeDrawingForPrecompile(sourceOrInput, normalized.source, views, generation, signal);
    else if (this.device.kind === "webgpu") fallbackReasons.add("contributors-require-live-frame");
    assertWarmupActive([signal]);
    if (operation) refreshPrd07WarmupSnapshot(operation), assertPrd07RendererOperation(operation);
    const afterDiagnostics = this.device.getDiagnostics();
    const after = beforeDiagnostics.programCompileCount === undefined
      ? afterDiagnostics.shaders
      : afterDiagnostics.programCompileCount ?? before;
    return {
      variants, maxGeneratedVariantsPerView: variantPlan.maxVariants ?? null, fallbackReasons: [...fallbackReasons],
      compiledPrograms: Math.max(0, after - before),
      durationMs: (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt
    };
  }

  /** C-28 (#91): run `fn` under the frameStats "post" scope when a monitor exists. */
  private scopePost<T>(fn: () => T): T {
    return this.frameStatsMonitor ? this.frameStatsMonitor.scope("post", fn) : fn();
  }

  /** C-05: current output configuration (`app.setOutput` / `renderer.output` seam). */
  get output(): RendererOutputOptions {
    return this.outputOptions;
  }

  /** C-05: merge output options; takes effect on the next frame under `A3D_QR_CORE_OUTPUT`. */
  setOutput(options: Partial<RendererOutputOptions>): void {
    if (options.outputColorSpace !== undefined && options.outputColorSpace !== "srgb" && options.outputColorSpace !== "display-p3") {
      throw new RenderDeviceError("Unsupported output color space", "OUTPUT_COLOR_SPACE_UNSUPPORTED", { outputColorSpace: options.outputColorSpace });
    }
    const next = { ...this.outputOptions, ...options };
    validateRendererOutputAlpha(next);
    if (options.alphaMode !== undefined) {
      const active = this.device.getPresentationAlphaMode?.();
      if (active !== undefined && active !== options.alphaMode) {
        throw new RenderDeviceError("Output alpha mode differs from the existing canvas", "OUTPUT_ALPHA_MODE_UNAVAILABLE", { requested: options.alphaMode, active });
      }
    }
    this.outputOptions = next;
    setOutputAlphaPreserving(this.device, outputPreservesAlpha(next));
  }

  /** Do not silently discard a renderer-level alpha warranty on a different output route. */
  private assertOutputAlphaRoute(postprocess: RendererPostProcessOptions | undefined, qrOutput: boolean): void {
    validateRendererOutputAlpha(this.outputOptions);
    const alphaMode = this.outputOptions.alphaMode;
    if (alphaMode !== "straight" && alphaMode !== "premultiplied") return;
    if (!postprocess) {
      if (!qrOutput) throw new RenderDeviceError("OUTPUT_ALPHA_MODE_UNAVAILABLE: alpha-preserving renderer output requires OutputPass", "OUTPUT_ALPHA_MODE_UNAVAILABLE");
      return;
    }
    const pipeline = postprocess.pipeline && typeof postprocess.pipeline === "object"
      ? postprocess.pipeline as Partial<PostPipelineOptions> : undefined;
    if (postprocess.v2 !== true || !pipeline || pipeline.alphaMode !== alphaMode || pipeline.inputAlphaMode !== this.outputOptions.inputAlphaMode) {
      throw new RenderDeviceError("POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE: the post chain must explicitly declare the renderer's alpha policy and input warranty", "POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE");
    }
  }

  /** C-05: install/replace the juice overlay (pass `null` to clear). */
  setOutputOverlay(overlay: OutputOverlayUniforms | null): void {
    this.outputOptions = { ...this.outputOptions, overlay: overlay ?? undefined };
  }

  /** What the last OutputPass call actually applied (C-05 diagnostics; null flag-off). */
  get appliedOutput(): RendererAppliedOutput | null {
    return this.lastAppliedOutput;
  }

  getFeatureReport(): RendererFeatureReport {
    return createRendererFeatureReport(this.device);
  }

  /** C-29 seam (PR 0b): renderer-side device-lifecycle delegates. */
  onDeviceLost(listener: () => void): () => void {
    return subscribeRendererDeviceLost(this.device, listener);
  }

  onDeviceRestored(listener: () => void): () => void {
    return subscribeRendererDeviceRestored(this.device, listener);
  }

  isDeviceLost(): boolean {
    return rendererDeviceIsLost(this.device);
  }

  /**
   * Lose the rendering context now, to test recovery code (three's
   * `forceContextLoss`). WebGL2 uses `WEBGL_lose_context`, so the browser
   * dispatches the real `webglcontextlost` event and `onDeviceLost` listeners
   * run as they would for a driver reset. WebGPU destroys its device, which
   * resolves `GPUDevice.lost`. Returns false when the context is already lost.
   * Throws a `RenderDeviceError` with code `CONTEXT_LOSS_UNSUPPORTED` when the
   * device cannot force a loss; ask `contextLossSupport()` first.
   *
   * @example
   * ```ts
   * import { Renderer } from "@aura3d/engine/renderer";
   *
   * async function lossIsObserved(canvas: HTMLCanvasElement): Promise<boolean> {
   *   const renderer = await Renderer.create({ backend: "webgl2", canvas });
   *   let lost = false;
   *   renderer.onDeviceLost(() => { lost = true; });
   *   renderer.forceContextLoss();
   *   await new Promise((resolve) => setTimeout(resolve, 0)); // the browser dispatches the event as a task
   *   return lost && renderer.isDeviceLost();
   * }
   * ```
   */
  forceContextLoss(): boolean {
    return forceDeviceContextLoss(this.device);
  }

  /**
   * Ask the browser to restore a context lost by `forceContextLoss` (three's
   * `forceContextRestore`). The restoration is asynchronous: `onDeviceRestored`
   * listeners run when it completes. Returns false when the context is not
   * lost. WebGL2 only: a destroyed WebGPU device cannot come back, so this
   * throws `CONTEXT_RESTORE_UNSUPPORTED` there. It also refuses, with
   * `CONTEXT_RESTORE_NOT_FORCED`, a loss this API did not cause.
   *
   * @example
   * ```ts
   * import { Renderer } from "@aura3d/engine/renderer";
   *
   * async function loseAndRestore(canvas: HTMLCanvasElement): Promise<void> {
   *   const renderer = await Renderer.create({ backend: "webgl2", canvas });
   *   const restored = new Promise<void>((resolve) => { renderer.onDeviceRestored(() => resolve()); });
   *   renderer.forceContextLoss();
   *   await new Promise((resolve) => setTimeout(resolve, 0));
   *   renderer.forceContextRestore();
   *   await restored; // GPU resources of the lost context are gone; render again from here
   * }
   * ```
   */
  forceContextRestore(): boolean {
    return forceDeviceContextRestore(this.device);
  }

  /**
   * What `forceContextLoss` and `forceContextRestore` can do on this
   * renderer's device, and how the loss is produced.
   *
   * @example
   * ```ts
   * import { Renderer } from "@aura3d/engine/renderer";
   *
   * async function canTestRecovery(canvas: HTMLCanvasElement): Promise<boolean> {
   *   const renderer = await Renderer.create({ canvas });
   *   const support = renderer.contextLossSupport();
   *   return support.loss && support.restore; // true on WebGL2 with WEBGL_lose_context
   * }
   * ```
   */
  contextLossSupport(): ContextLossSupport {
    return contextLossSupport(this.device);
  }

  /**
   * Set the drawing size in backing-store pixels and, for a canvas-backed renderer, the canvas `width` and
   * `height` attributes. Both must be positive integers, otherwise a `RenderDeviceError` with code
   * `"INVALID_FRAME_SIZE"` is thrown. It does not touch the canvas's CSS size or the camera aspect; a
   * camera passed to `render` has its own `resize` called with this size.
   *
   * @example
   * ```ts
   * import { Renderer } from "@aura3d/engine/renderer";
   *
   * const renderer = await Renderer.create({ backend: "mock", width: 320, height: 180 });
   * renderer.resize(640, 360);
   * console.log(renderer.resolutionReport.backingWidth, renderer.resolutionReport.backingHeight); // 640 360
   * ```
   */
  resize(width: number, height: number): void {
    this.assertAlive();
    this.transmissionViews.clear();
    this.lastBenchmarkMaskFrame = null;
    this.benchmarkMaskResourcesValid = null;
    if (width <= 0 || height <= 0 || !Number.isInteger(width) || !Number.isInteger(height)) {
      throw new RenderDeviceError("Renderer dimensions must be positive integers", "INVALID_FRAME_SIZE", { width, height });
    }
    const resized = this.width !== width || this.height !== height;
    if (resized) {
      this.cancelFrameCapture();
      this.lastFrameInspection = null;
      this.lastUnarmedFrame = null;
      this.unarmedViewCount = 0;
      this.lastUnarmedExtraViews.length = 0;
      this.disposeNativeDrawingPipeline();
      this.lastDrawingPath = null;
      this.selectiveBloomTarget?.dispose();
      this.selectiveBloomTarget = null;
    }
    this.width = width;
    this.height = height;
    this.resizeCanvas(width, height);
    if (resized && (rendererDeviceOwners.get(this.device)?.size ?? 0) <= 1) {
      const scale = Math.min(Math.max(this.renderScale, 0.01), 1);
      notifyDevicePostResourcesResize(
        this.device,
        Math.max(1, Math.round(width * scale)),
        Math.max(1, Math.round(height * scale))
      );
    }
  }
  /**
   * Match the backing store to the canvas's size on the page: CSS size times the pixel ratio, rounded.
   * Cheap when nothing changed, so it can be called every frame. Throws a `RenderDeviceError` with code
   * `"CANVAS_REQUIRED"` on a renderer without a canvas and `"INVALID_DISPLAY_SIZE"` for a size or ratio
   * that is not positive and finite.
   *
   * @example
   * ```ts
   * import { PerspectiveCamera, Renderer } from "@aura3d/engine/renderer";
   *
   * const renderer = await Renderer.create({ canvas: document.querySelector("canvas")! });
   * const camera = new PerspectiveCamera();
   * window.addEventListener("resize", () => {
   *   const { resized, width, height } = renderer.resizeToDisplay();
   *   if (resized) camera.resize(width, height);
   * });
   * ```
   */
  resizeToDisplay(options: ResizeToDisplayOptions = {}): ResizeToDisplayResult {
    this.assertAlive();
    if (!this.canvas) {
      throw new RenderDeviceError("resizeToDisplay requires a canvas-backed renderer", "CANVAS_REQUIRED");
    }
    const cssWidth = options.cssWidth ?? readCanvasCssSize(this.canvas, "width");
    const cssHeight = options.cssHeight ?? readCanvasCssSize(this.canvas, "height");
    // §6.9: explicit override ?? resolution.pixelRatio ?? min(dpr, tier cap) —
    // identical to `globalThis.devicePixelRatio` while `resolution`/`tier` are unset.
    const devicePixelRatio = resolveCanvasPixelRatio({
      devicePixelRatio: globalThis.devicePixelRatio ?? 1,
      tier: this.qualityTier ?? this.liveQualityTier()?.settings ?? { maxPixelRatio: Number.POSITIVE_INFINITY },
      explicit: options.devicePixelRatio ?? this.pixelRatioOverride,
      resolution: this.resolutionOptions
    });
    if (![cssWidth, cssHeight, devicePixelRatio].every(Number.isFinite) || cssWidth <= 0 || cssHeight <= 0 || devicePixelRatio <= 0) {
      throw new RenderDeviceError("Display size and DPR must be finite positive values", "INVALID_DISPLAY_SIZE", {
        cssWidth,
        cssHeight,
        devicePixelRatio
      });
    }
    const width = Math.max(1, Math.round(cssWidth * devicePixelRatio));
    const height = Math.max(1, Math.round(cssHeight * devicePixelRatio));
    const resized = width !== this.width || height !== this.height;
    if (resized) {
      this.resize(width, height);
    }
    return { resized, cssWidth, cssHeight, devicePixelRatio, width, height };
  }

  /**
   * §6.9 manual render-scale ceiling (AuraPerformanceQuality.resolutionScale,
   * request Q-15-1). Caps the scene target only; the canvas backing size is
   * untouched. `renderScale` reports `min(ceiling, governor)`.
   */
  setRenderScaleCeiling(scale: number): void {
    this.assertAlive();
    if (!Number.isFinite(scale) || scale <= 0) {
      throw new RenderDeviceError("Render-scale ceiling must be a positive finite value", "INVALID_RENDER_SCALE", { scale });
    }
    this.renderScaleCeiling = Math.min(scale, 1);
  }

  get renderScaleCeilingValue(): number {
    return this.renderScaleCeiling;
  }

  /** Effective render scale: `min(setRenderScaleCeiling, ResolutionGovernor)`. */
  get renderScale(): number {
    return Math.min(this.renderScaleCeiling, this.resolutionGovernor?.scale ?? 1);
  }

  /** C-31 `resolution` section values observed by the renderer. */
  get resolutionReport(): { readonly pixelRatio: number; readonly renderScale: number; readonly renderScaleCeiling: number; readonly backingWidth: number; readonly backingHeight: number } {
    const cssWidth = this.canvas ? readCanvasCssSize(this.canvas, "width") : this.width;
    return {
      pixelRatio: cssWidth > 0 ? this.width / cssWidth : 1,
      renderScale: this.renderScale,
      renderScaleCeiling: this.renderScaleCeiling,
      backingWidth: this.width,
      backingHeight: this.height
    };
  }

  /**
   * threejs-parity L7/SH-05: `setPixelRatio` — overrides the device pixel
   * ratio used by `resizeToDisplay` (a `devicePixelRatio` option there still
   * wins for that call). Applies immediately on a canvas-backed renderer;
   * stored for the next resize otherwise.
   */
  private pixelRatioOverride?: number;
  setPixelRatio(ratio: number): void {
    this.assertAlive();
    if (!Number.isFinite(ratio) || ratio <= 0) {
      throw new RenderDeviceError("Pixel ratio must be a positive finite number", "INVALID_PIXEL_RATIO", { ratio });
    }
    this.pixelRatioOverride = ratio;
    if (this.canvas) this.resizeToDisplay();
  }

  get pixelRatio(): number {
    return this.pixelRatioOverride ?? this.resolutionReport.pixelRatio;
  }

  /**
   * threejs-parity L7/SH-05: `setClearColor` — the default clear used when the
   * scene has no background (three's `setClearColor(color, alpha)`).
   */
  setClearColor(color: readonly [number, number, number] | readonly [number, number, number, number], alpha?: number): void {
    this.assertAlive();
    const [r, g, b, a] = color;
    const resolved: readonly [number, number, number, number] = [r ?? 0, g ?? 0, b ?? 0, alpha ?? a ?? 1];
    if (!resolved.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
      throw new RenderDeviceError("Clear color channels must be finite numbers in [0, 1]", "INVALID_CLEAR_COLOR", { color: [...color], alpha });
    }
    if (outputPreservesAlpha(this.outputOptions)) {
      // Alpha-preserving output reads the clear as premultiplied scene-linear opacity (three.js premultiplies its clear
      // on a premultiplied canvas too), and every route clears with it: a colour at alpha 0 then cannot bleed into
      // anti-aliased edges, and the post-free OutputPass route honours the clear instead of the mount-time background.
      const [cr, cg, cb, ca] = resolved;
      const premultiplied: readonly [number, number, number, number] = [cr * ca, cg * ca, cb * ca, ca];
      if (premultiplied.slice(0, 3).some((value, index) => value !== this.clearColor[index])) this.directLinearClearValid = false;
      this.clearColor = premultiplied;
      this.outputClearColor = premultiplied;
      if (ca >= 1 && !this.opaqueClearWarned) {
        this.opaqueClearWarned = true;
        console.warn(`[aura3d] ${OUTPUT_ALPHA_OPAQUE_CLEAR}: setClearColor() set an opaque clear (alpha 1) on alpha-preserving output (alphaMode "${this.outputOptions.alphaMode}"), so the canvas background covers the page. Pass alpha 0 for a transparent background.`);
      }
      return;
    }
    if (resolved.slice(0, 3).some((value, index) => value !== this.clearColor[index])) this.directLinearClearValid = false;
    this.clearColor = resolved;
  }

  get clearColorValue(): readonly [number, number, number, number] {
    return this.clearColor;
  }

  /**
   * threejs-parity L7/SR-05: three's `WebGLRenderer.info` — per-frame render
   * counters plus live resource gauges from the device diagnostics.
   */
  private submittedFrames = 0;
  get info(): {
    readonly render: {
      readonly calls: number;
      readonly triangles: number;
      readonly points: number;
      readonly lines: number;
      readonly frame: number;
    };
    readonly memory: {
      /** Unique scene geometries since device creation or restore, until disposal. */
      readonly geometries: number;
      readonly buffers: number;
      readonly shaderModules: number;
      readonly pipelines: number;
      readonly textures: number;
      readonly renderTargets?: number;
      readonly programs?: number;
    };
    readonly approximateGpuMemoryBytes?: number;
  } {
    const d = this.device.getDiagnostics();
    const memoryBytes = (d.bufferBytes ?? 0) + (d.textureBytes ?? 0);
    return {
      render: {
        calls: d.drawCalls,
        triangles: (d as { readonly triangles?: number }).triangles ?? 0,
        points: (d as { readonly points?: number }).points ?? 0,
        lines: (d as { readonly lines?: number }).lines ?? 0,
        frame: this.submittedFrames
      },
      memory: {
        geometries: geometryCount(this.device),
        buffers: d.buffers,
        shaderModules: d.shaderModules ?? 0,
        pipelines: d.pipelines ?? 0,
        textures: d.textures ?? 0,
        ...(d.renderTargets !== undefined ? { renderTargets: d.renderTargets } : {}),
        programs: d.pipelines ?? 0
      },
      ...(d.approximateGpuMemoryBytes !== undefined || memoryBytes > 0
        ? { approximateGpuMemoryBytes: d.approximateGpuMemoryBytes ?? memoryBytes }
        : {})
    };
  }

  /**
   * Feeds one frame's timings to the resolution governor (C-28 `gpuMs` wins
   * over the CPU interval when lane 11's timer queries provide it).
   */
  sampleResolutionGovernor(frameMs: number, gpuMs?: number | null): number {
    return this.resolutionGovernor?.sample(frameMs, gpuMs) ?? this.renderScale;
  }

  /**
   * Call `callback` once per display frame through `requestAnimationFrame`, with the frame time in
   * milliseconds and this renderer. The loop does not draw by itself: call `render` inside the callback.
   * Starting a loop stops the one this renderer already had. Throws where `requestAnimationFrame` does not
   * exist, such as in Node.
   *
   * @example
   * ```ts
   * import { Renderer } from "@aura3d/engine/renderer";
   * import type { RenderSource } from "@aura3d/engine/renderer";
   *
   * async function run(canvas: HTMLCanvasElement, world: RenderSource) {
   *   const renderer = await Renderer.create({ canvas });
   *   const loop = renderer.startAnimationLoop(() => { renderer.render(world); });
   *   return () => { loop.stop(); renderer.dispose(); };
   * }
   * ```
   */
  startAnimationLoop(callback: (timeMs: number, renderer: Renderer, frame?: unknown) => void,
    clock: RendererAnimationClock | "manual" = globalThis): Required<RendererAnimationLoop> {
    this.assertAlive();
    this.animationLoop?.stop();
    const loop = new RendererAnimationLoopImpl(this, callback);
    this.animationLoop = loop;
    loop.setClock(clock);
    return loop;
  }

  /** Yield the device synchronously between frames. Bindings are restored even on exceptions. */
  withExternalContext<T>(action: (gl: WebGL2RenderingContext) => T): T {
    this.assertAlive();
    if (!this.device.withExternalContext) throw new RenderDeviceError("WebGL2 context required", "CONTEXT_UNAVAILABLE");
    return this.device.withExternalContext(action);
  }

  resetState(): void {
    this.assertAlive();
    if (!this.device.resetState) throw new RenderDeviceError("WebGL2 context required", "CONTEXT_UNAVAILABLE");
    this.device.resetState();
  }

  /** Upload into the draw cache. Input textures stay caller-owned. The returned handle owns only new targets. */
  async prepareResources(options: {
    readonly textures?: readonly Texture[];
    readonly targets?: readonly RenderTargetDescriptor[];
    readonly signal?: AbortSignal;
  }): Promise<{ readonly targets: readonly RenderTarget[]; dispose(): void }> {
    const generation = this.device.generation;
    const check = () => {
      options.signal?.throwIfAborted();
      this.assertAlive();
      if (this.device.contextLost || generation !== this.device.generation) throw new RenderDeviceError("Device changed during preparation", "CONTEXT_LOST");
      if (this.device.activeFrameToken) throw new RenderDeviceError("Cannot prepare resources during rendering", "FRAME_ALREADY_ACTIVE");
    };
    const targets: RenderTarget[] = [];
    const dispose = () => {
      const errors: unknown[] = [];
      for (const target of targets) if (!target.disposed) {
        try { target.dispose(); } catch (error) { errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors, "Resource preparation cleanup failed");
    };
    try {
      check();
      for (const descriptor of options.targets ?? []) {
        targets.push(this.device.createRenderTarget(descriptor));
        await Promise.resolve();
        check();
      }
      for (const texture of new Set(options.textures)) {
        if (texture.disposed) throw new RenderDeviceError("Texture is disposed", "DISPOSED_RESOURCE");
        if (!this.device.prepareTexture) throw new RenderDeviceError("Texture preparation unavailable", "TEXTURE_PREPARATION_UNAVAILABLE");
        this.device.prepareTexture(texture);
        await Promise.resolve();
        check();
      }
      return { targets: Object.freeze(targets), dispose };
    } catch (error) {
      try { dispose(); } catch (cleanup) { throw new AggregateError([error, cleanup], "Resource preparation failed"); }
      throw error;
    }
  }
  private temporalHistory: TemporalHistory | undefined;
  private temporalHistoryLoading: Promise<TemporalHistory> | undefined;
  private releasingLostDeviceResources = false;
  private temporalOperationDepth = 0;
  private temporalCleanupPending = false;
  private readonly temporalLossCleanupFailures: unknown[] = [];
  private ensureTemporalHistory(): Promise<TemporalHistory> {
    if (this.temporalHistory) return Promise.resolve(this.temporalHistory);
    if (!this.temporalHistoryLoading) {
      this.temporalHistoryLoading = import("./TemporalHistory.js").then(({ TemporalHistory: TemporalHistoryCtor }) => {
        if (this.disposed) {
          throw new RenderDeviceError("Renderer is disposed", "DISPOSED_DEVICE");
        }
        if (this.temporalHistory) return this.temporalHistory;
        const history = new TemporalHistoryCtor();
        rendererTemporalHistoryOwners.set(history, this.viewScopeId);
        this.temporalHistory = history;
        if (this.device.kind === "mock" || this.device.kind === "webgl2") {
          this.releaseTemporalTransferTracker = history.retainRendererDevice(this.device);
        }
        return history;
      }).finally(() => {
        this.temporalHistoryLoading = undefined;
      });
    }
    return this.temporalHistoryLoading;
  }
  private releaseTemporalHistoryOwnership(): void {
    if (this.temporalHistory && this.disposed && !this.temporalCleanupPending && !this.disposalInProgress && !this.renderingAuthoredPass && !this.releasingLostDeviceResources && !this.temporalOperationDepth
        && rendererTemporalHistoryOwners.get(this.temporalHistory) === this.viewScopeId) {
      rendererTemporalHistoryOwners.delete(this.temporalHistory);
    }
  }
  private disposeTemporalHistory(): void {
    // An old renderer's later retry must never touch a successor's history.
    if (!this.temporalCleanupPending) return;
    if (!this.temporalHistory) {
      this.temporalCleanupPending = false;
      return;
    }
    if (rendererTemporalHistoryOwners.get(this.temporalHistory) !== this.viewScopeId) return;
    this.temporalHistory.dispose();
    this.temporalCleanupPending = false;
  }
  private withTemporalHistoryOperation<T>(action: () => T): T {
    this.temporalOperationDepth++;
    try { return action(); }
    finally { this.temporalOperationDepth--; this.releaseTemporalHistoryOwnership(); }
  }
  /** PRD-03 Phase 4: camera position at the last temporal frame — the >5 m
   * auto-cut detector. */
  private readonly lastTemporalCameraPosition = new Map<string | number, TemporalCameraSample>();
  private readonly unsubscribeTemporalDeviceLoss?: () => void;
  private releaseTemporalTransferTracker?: () => void;
  private readonly viewTargets = new Map<string | number, RenderTarget>();
  private readonly targetTemporalIds = new Map<RenderTarget, string>();
  private nextTargetTemporalId = 0;
  private viewComposite?: { readonly geometry: Geometry; readonly shader: ShaderModule; readonly pipeline: RenderPipeline };
  private readonly viewScopeId = {};
  #rendererFlagOwner = {};
  #nativePostOwner = {};
  #nativePostRegistered = false;
  private activePrd07Operation: Prd07RendererOperation | undefined;

  private nativePostTransactions(): RendererNativePostTransactions | undefined {
    const candidate = this.device as RenderDevice & Partial<RendererNativePostTransactions>;
    return candidate.kind === "webgpu" && typeof candidate.registerNativePostRenderer === "function" &&
      typeof candidate.beginNativePostAuthoredFrame === "function" && typeof candidate.beginNativePostRendererPass === "function" &&
      typeof candidate.endNativePostRendererPass === "function" && typeof candidate.finishNativePostAuthoredFrame === "function" &&
      typeof candidate.unregisterNativePostRenderer === "function" ? candidate as RenderDevice & RendererNativePostTransactions : undefined;
  }

  private withNativePostRendererPass<T>(token: PostDiagnosticToken, fn: () => T): T {
    const native = this.nativePostTransactions();
    if (!native) return fn();
    const frame = this.pendingAuthoredFrame;
    this.assertAuthoredFrameCurrent(frame);
    withRendererPostAccess(this.device, this.viewScopeId, this.#nativePostOwner, "begin-pass", frame.id, this.activeViewId, token,
      () => native.beginNativePostRendererPass(this.viewScopeId, frame.id, this.activeViewId, token));
    try { return fn(); }
    finally { if (this.#nativePostRegistered) withRendererPostAccess(this.device, this.viewScopeId, this.#nativePostOwner, "end-pass", frame.id, undefined, undefined,
      () => native.endNativePostRendererPass(this.viewScopeId, frame.id)); }
  }

  private async withNativePostRendererPassAsync<T>(token: PostDiagnosticToken, fn: () => Promise<T>): Promise<T> {
    const native = this.nativePostTransactions();
    if (!native) return fn();
    const frame = this.pendingAuthoredFrame;
    this.assertAuthoredFrameCurrent(frame);
    withRendererPostAccess(this.device, this.viewScopeId, this.#nativePostOwner, "begin-pass", frame.id, this.activeViewId, token,
      () => native.beginNativePostRendererPass(this.viewScopeId, frame.id, this.activeViewId, token));
    try { return await fn(); }
    finally { if (this.#nativePostRegistered) withRendererPostAccess(this.device, this.viewScopeId, this.#nativePostOwner, "end-pass", frame.id, undefined, undefined,
      () => native.endNativePostRendererPass(this.viewScopeId, frame.id)); }
  }

  private bindPrd07OperationFlags(operation: Prd07RendererOperation | undefined, endOnFailure = false, auxiliary = false): () => void {
    try {
      return beginRendererQrFlagBinding(this.device, auxiliary ? {} : this.#rendererFlagOwner,
        operation ? this.ownedQrFlags : undefined);
    } catch (error) {
      if (endOnFailure) endPrd07RendererOperation(operation);
      throw error;
    }
  }

  private beginRendererDeviceFrame(width: number, height: number): void {
    withRendererQrFrameBegin(this.device, this.#rendererFlagOwner, () => this.device.beginFrame(width, height));
  }
  private readonly activePostEffectSignatures = new Map<string | number, string>();
  private authoredFrameId = 0;
  private lastSkinningPaletteFrameId = -1;

  private beginSkinningPaletteFrame(): void {
    if (this.lastSkinningPaletteFrameId === this.authoredFrameId) return;
    this.lastSkinningPaletteFrameId = this.authoredFrameId;
    beginForwardSkinningPaletteFrame(this.device);
  }
  private authoredTimeSeconds = 0;
  private hasAuthoredFrame = false;
  private frameSerial = 0;
  private pendingAuthoredFrame: PendingAuthoredFrame | undefined;
  private lastFinishedExplicitFrame: number | undefined;
  private renderingAuthoredPass = false;
  private activeViewId: string | number = "single";
  private activeTemporalReportId: string | number = "single";
  private readonly temporalViews = new Map<string | number, { readonly resetReason?: import("./TemporalHistory").TemporalV2Frame["resetReason"]; readonly motionSource: "camera" | "object"; readonly unsupportedMotion: readonly string[]; readonly coverage: VelocityCoverage }>();
  private temporalDiagnostics() {
    return this.temporalViews.size ? { temporalViews: [...this.temporalViews].map(([viewId, value]) => ({ viewId, ...value })) } : {};
  }
  /** Detached per-view reports for this renderer's last authored frames. */
  postDiagnosticViews(): readonly PostDiagnosticSnapshot[] {
    return postDiagnostics.snapshotScope(this.viewScopeId);
  }
  /** Stable owner identity for app-scoped post pass registration. */
  postScopeId(): object { return this.viewScopeId; }

  /** Whether this renderer has an app-owned profile admission/diagnostic sink. */
  photometricProfileAdmissionEnabled(): boolean {
    return !this.disposed && typeof this.photometricProfiles?.onUnsupported === "function";
  }
  /** Whether app-owned projected images can request this renderer's bounded route. */
  projectedSpotImageAdmissionEnabled(): boolean {
    return !this.disposed && !this.device.disposed && !this.device.contextLost && (this.device.kind === "webgl2" || this.device.kind === "webgpu") && typeof this.projectedSpotImages?.resolveResource === "function" &&
      typeof this.projectedSpotImages.onUnsupported === "function";
  }
  private activeCameraCut = false;
  private renderingViews = false;
  private staticUnlitCaptureDepth = 0;

  /**
   * PRD-03 §8.6 (flag-on): the v2 S5/S7 stages own the history ping-pong.
   * When a frame was served by another chain (v2 modules still loading, an
   * unfusable pass list), the legacy native TAA wrote its own bytes (alpha =
   * depth, presentation-tuned) into the history target; promoting that seeded
   * the v2 resolve with garbage. Such frames — and TAA frames on which S5
   * did not resolve (`markTaaHistoryWritten`) — reset the history instead.
   */
  private commitTemporalHistory(taa: boolean, viewId = this.activeViewId, frameId = this.authoredFrameId, eligible?: boolean): void {
    const written = consumeTaaHistoryWritten(this.viewScopeId, viewId, frameId);
    const presented = consumePostV2Presented(this.viewScopeId, viewId, frameId);
    if (!this.temporalHistory) {
      this.lastTemporalCameraPosition.delete(viewId);
      return;
    }
    if (!(eligible ?? (!rendererQrFlags(this.device).on("A3D_QR_POST") || (taa ? written : presented)))) {
      this.temporalHistory.reset("camera-cut", viewId);
      this.lastTemporalCameraPosition.delete(viewId);
      return;
    }
    withRendererQrProofAccess(this.device, this.#rendererFlagOwner, this.temporalHistory, viewId, frameId, "commit",
      () => this.temporalHistory!.commit(viewId, frameId));
  }
  private assertAuthoredFrameCurrent(frame = this.pendingAuthoredFrame): asserts frame is PendingAuthoredFrame {
    if (!frame || frame !== this.pendingAuthoredFrame || frame.cancelled || this.disposed || this.device.disposed
      || this.device.contextLost || this.device.generation !== frame.generation) {
      throw new RenderDeviceError("The authored frame was cancelled or its device became unavailable", "TEMPORAL_FRAME_CANCELLED");
    }
  }
  private beginTemporalView(active: boolean): void {
    const frame = this.pendingAuthoredFrame;
    this.assertAuthoredFrameCurrent(frame);
    const prior = frame.views.get(this.activeViewId);
    if (!active) {
      if (prior) prior.eligible = false;
      else frame.views.set(this.activeViewId, { prepared: false, eligible: false });
      return;
    }
    if (prior) prior.prepared = true;
    else frame.views.set(this.activeViewId, { prepared: true, eligible: true });
  }
  private stageTemporalHistory(taa: boolean): void {
    const frame = this.pendingAuthoredFrame;
    this.assertAuthoredFrameCurrent(frame);
    const view = frame.views.get(this.activeViewId);
    if (!view?.prepared) throw new RenderDeviceError("Temporal view was not prepared", "TEMPORAL_FRAME_CANCELLED");
    const written = consumeTaaHistoryWritten(this.viewScopeId, this.activeViewId, frame.id);
    const presented = consumePostV2Presented(this.viewScopeId, this.activeViewId, frame.id);
    view.eligible &&= !rendererQrFlags(this.device).on("A3D_QR_POST") || (taa ? written : presented);
  }
  private abortAuthoredFrame(frame: PendingAuthoredFrame, finishingPass = false): void {
    frame.cancelled = true;
    try {
      const native = this.nativePostTransactions();
      if (native) withRendererPostAccess(this.device, this.viewScopeId, this.#nativePostOwner, "abort", frame.id, undefined, undefined,
        () => native.finishNativePostAuthoredFrame(this.viewScopeId, frame.id, false));
    } catch {}
    for (const viewId of frame.views.keys()) {
      clearTaaHistoryWrites(this.viewScopeId, viewId);
      try { this.temporalHistory?.reset("explicit-reset", viewId); } catch {}
      this.lastTemporalCameraPosition.delete(viewId);
      // Releasing the view's resources must not erase the aborted frame's
      // transmission report; it stays observable as inactive.
      const transmission = this.transmissionViews.get(viewId);
      try { this.releasePostEffectView(viewId); } catch {}
      if (transmission?.frameId === frame.id) {
        this.transmissionViews.set(viewId, { ...transmission, diagnostics: { ...transmission.diagnostics, targetActive: false, mipCount: 0 } });
      }
    }
    if (!this.renderingAuthoredPass || finishingPass) {
      try { this.retireViewTargets(frame.initialViewIds); } catch {}
      if (this.pendingAuthoredFrame === frame) this.pendingAuthoredFrame = undefined;
    }
  }
  private finishAuthoredFrame(frame: PendingAuthoredFrame): void {
    try {
      this.assertAuthoredFrameCurrent(frame);
      this.retireViewTargets(frame.activeViewIds);
      const presented = !frame.pendingProgramDraws?.presentationHeld;
      for (const [viewId, view] of frame.views) {
        if (!presented) clearTaaHistoryWrites(this.viewScopeId, viewId);
        else if (view.prepared) {
          if (view.cameraSample) this.lastTemporalCameraPosition.set(viewId, view.cameraSample);
          this.commitTemporalHistory(false, viewId, frame.id, view.eligible);
        }
      }
      const native = this.nativePostTransactions();
      if (native) withRendererPostAccess(this.device, this.viewScopeId, this.#nativePostOwner, presented ? "finish" : "abort", frame.id, undefined, undefined,
        () => native.finishNativePostAuthoredFrame(this.viewScopeId, frame.id, presented));
    } catch (error) {
      this.abortAuthoredFrame(frame);
      throw error;
    }
    if (frame.explicit) this.lastFinishedExplicitFrame = frame.id;
    if (this.pendingAuthoredFrame === frame) this.pendingAuthoredFrame = undefined;
  }
  finishTemporalFrame(frameId?: number): boolean {
    return this.withTemporalHistoryOperation(() => {
      this.assertAlive();
      if (this.renderingAuthoredPass) throw new RenderDeviceError("Cannot finish a frame during rendering", "TEMPORAL_FRAME_BUSY");
      const frame = this.pendingAuthoredFrame;
      if (!frame) return false;
      if (frameId !== undefined && frameId !== frame.id) throw new RenderDeviceError("Temporal frame ID does not match the pending frame", "TEMPORAL_FRAME_CONFLICT");
      if (!frame.completedPasses) return false;
      this.finishAuthoredFrame(frame);
      return true;
    });
  }
  cancelTemporalFrame(frameId?: number): boolean {
    return this.withTemporalHistoryOperation(() => {
      if (this.disposed) return false;
      const frame = this.pendingAuthoredFrame;
      if (!frame || frame.cancelled) return false;
      if (frameId !== undefined && frameId !== frame.id) throw new RenderDeviceError("Temporal frame ID does not match the pending frame", "TEMPORAL_FRAME_CONFLICT");
      this.abortAuthoredFrame(frame);
      return true;
    });
  }
  /** Frames drawn as a redraw of the instant before them: noise patterns repeat for those. */
  private redrawnFrames = 0;
  /** The next frame redraws the instant just drawn (a screenshot): it reuses that frame's temporal inputs. */
  rewindTemporalHistory(): void {
    if (this.disposed || this.pendingAuthoredFrame) return;
    if (this.hasAuthoredFrame && this.redrawnFrames < this.authoredFrameId) this.redrawnFrames += 1;
    this.withTemporalHistoryOperation(() => this.temporalHistory?.rewind());
  }
  resetTemporalHistory(reason = "explicit-reset"): void {
    this.withTemporalHistoryOperation(() => {
      if (this.disposed) throw new RenderDeviceError("Renderer is disposed", "DISPOSED_DEVICE");
      if (this.pendingAuthoredFrame) this.abortAuthoredFrame(this.pendingAuthoredFrame);
      this.temporalHistory?.reset(reason === "camera-cut" || reason === "resize" || reason === "tier-change"
        || reason === "scene-swap" || reason === "device-loss" ? reason : "explicit-reset");
      this.lastTemporalCameraPosition.clear();
      this.releasePostEffectScope();
    });
  }
  private finishTemporalPassCleanup(): void {
    // Keep the claim while cancellation callbacks run: they can reenter
    // dispose or try to construct another renderer with the same history.
    try {
      if (this.pendingAuthoredFrame?.cancelled) this.abortAuthoredFrame(this.pendingAuthoredFrame, true);
    } finally {
      this.renderingAuthoredPass = false;
      this.releaseTemporalHistoryOwnership();
    }
  }
  /** Predict the existing cut decision without committing a camera position. */
  private previewTemporalCameraCut(position: readonly [number, number, number]): boolean {
    const pending = this.pendingAuthoredFrame?.views.get(this.activeViewId)?.cameraSample;
    if (pending?.frameId === this.authoredFrameId) return pending.cameraCut;
    const previous = this.lastTemporalCameraPosition.get(this.activeViewId);
    if (previous?.frameId === this.authoredFrameId) return previous.cameraCut;
    const dx = previous ? position[0] - previous.position[0] : 0;
    const dy = previous ? position[1] - previous.position[1] : 0;
    const dz = previous ? position[2] - previous.position[2] : 0;
    return dx * dx + dy * dy + dz * dz > 25;
  }
  private temporalCameraCut(position: readonly [number, number, number]): boolean {
    const cameraCut = this.previewTemporalCameraCut(position);
    const view = this.pendingAuthoredFrame?.views.get(this.activeViewId);
    if (view && !view.cameraSample) {
      view.cameraSample = { frameId: this.authoredFrameId, position: [...position], cameraCut };
    }
    return cameraCut;
  }
  /**
   * threejs-parity L7/SH-06: a `{ target }` (or `source.renderTarget`) frame
   * executes at the target's own dimensions — three's `setRenderTarget` +
   * `render` semantics. Viewport state restores when the frame exits.
   */
  private adoptExplicitTargetSize<T>(source: RenderSource | Iterable<RenderItem> | Scene, run: () => T): T {
    const target = collectRenderTarget(source) ?? xrEyeViewport(source);
    if (!target || (target.width === this.width && target.height === this.height)) return run();
    const prevWidth = this.width;
    const prevHeight = this.height;
    this.width = target.width;
    this.height = target.height;
    // TemporalHistory manages dimensions per view and invalidates only the
    // resources affected by this target when it prepares the next frame.
    try {
      return run();
    } finally {
      this.width = prevWidth;
      this.height = prevHeight;
    }
  }

  private async adoptExplicitTargetSizeAsync<T>(source: RenderSource | Iterable<RenderItem> | Scene, run: () => Promise<T>): Promise<T> {
    const target = collectRenderTarget(source) ?? xrEyeViewport(source);
    if (!target || (target.width === this.width && target.height === this.height)) return run();
    const prevWidth = this.width;
    const prevHeight = this.height;
    this.width = target.width;
    this.height = target.height;
    try {
      return await run();
    } finally {
      this.width = prevWidth;
      this.height = prevHeight;
    }
  }

  /**
   * Draw one frame now and return the device diagnostics for it. Takes either one `RendererInput`, or a
   * source (a `Scene`, a `RenderSource` or an iterable of `RenderItem`) and an optional camera. A bare
   * `Scene` cannot be drawn alone: its renderables name geometries and materials by key, so pass
   * `{ scene, geometryLibrary, materialLibrary }`, otherwise a `RenderDeviceError` with code
   * `"SCENE_RENDER_RESOURCES_MISSING"` is thrown. Calling it from inside a running frame throws
   * `"TEMPORAL_FRAME_BUSY"`.
   *
   * @example
   * ```ts
   * import { Geometry, PerspectiveCamera, Renderer, Scene, UnlitMaterial } from "@aura3d/engine/renderer";
   *
   * const renderer = await Renderer.create({ backend: "mock", width: 320, height: 180 });
   * const scene = new Scene();
   * scene.root.addChild(scene.createMesh({ name: "crate", renderable: { geometry: "box", material: "paint" } }));
   * const camera = new PerspectiveCamera();
   * camera.transform.setPosition(0, 0, 4);
   * const diagnostics = renderer.render(
   *   { scene, geometryLibrary: { box: Geometry.cube(1) }, materialLibrary: { paint: new UnlitMaterial() } },
   *   camera
   * );
   * console.log(diagnostics.drawCalls); // 1
   * ```
   */
  render(input: RendererInput): RenderDeviceDiagnostics;
  render(source: RenderSource | Iterable<RenderItem> | Scene, camera?: CameraLike): RenderDeviceDiagnostics;
  render(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera?: CameraLike): RenderDeviceDiagnostics {
    this.assertAlive();
    if (this.renderingAuthoredPass) throw new RenderDeviceError("Renderer is already rendering a frame", "TEMPORAL_FRAME_BUSY");
    this.renderingAuthoredPass = true;
    let completedFrame: PendingAuthoredFrame | undefined;
    let outerFailure: { readonly error: unknown } | undefined;
    try {
      try {
        let diagnostics: RenderDeviceDiagnostics | undefined;
        const { operation, owned } = takePrd07RendererOperation(this);
        const restoreFlags = this.bindPrd07OperationFlags(operation, owned);
        let flagsFailure: { readonly error: unknown } | undefined;
        try {
          this.activePrd07Operation = operation;
          let opFailure: { readonly error: unknown } | undefined;
          try {
            const trace = this.beginFrameInspection();
            let traceFailure: { readonly error: unknown } | undefined;
            try {
              diagnostics = this.renderWithInspection(sourceOrInput, camera);
              completedFrame = this.pendingAuthoredFrame;
            } catch (error) {
              traceFailure = { error };
              throw error;
            } finally {
              try { this.finishFrameInspection(trace, diagnostics); } catch (error) { throwRendererFrameCleanupFailures(traceFailure, [error]); }
            }
          } catch (error) {
            opFailure = { error };
            throw error;
          } finally {
            try {
              this.activePrd07Operation = undefined;
              if (owned) endPrd07RendererOperation(operation);
            } catch (error) {
              throwRendererFrameCleanupFailures(opFailure, [error]);
            }
          }
          // Restore the other renderer's flags only after the sealed proof is consumed.
          this.assertAuthoredFrameCurrent(completedFrame);
          this.completeAuthoredPass(completedFrame);
        } catch (error) {
          flagsFailure = { error };
          throw error;
        } finally {
          try { restoreFlags(); } catch (error) { throwRendererFrameCleanupFailures(flagsFailure, [error]); }
        }
        const finalized = withPendingProgramDraws(diagnostics!, completedFrame);
        if (this.lastFrameDiagMeta) this.lastFrameDiagMeta.pendingProgramDraws = finalized.pendingProgramDraws;
        return finalized;
      } catch (error) {
        const cleanupErrors: unknown[] = [];
        try { if (completedFrame) this.abortAuthoredFrame(completedFrame); } catch (cleanup) { cleanupErrors.push(cleanup); }
        try { this.failTransmissionDiagnostics(); } catch (cleanup) { cleanupErrors.push(cleanup); }
        throwRendererFrameCleanupFailures({ error }, cleanupErrors);
        throw error;
      }
    } catch (error) {
      outerFailure = { error };
      throw error;
    } finally {
      try { this.finishTemporalPassCleanup(); } catch (error) { throwRendererFrameCleanupFailures(outerFailure, [error]); }
    }
  }

  private renderWithInspection(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera?: CameraLike): RenderDeviceDiagnostics {
    this.trackBatchSource(isRendererInput(sourceOrInput) ? sourceOrInput.source : sourceOrInput);
    const views = collectRendererViews(sourceOrInput);
    const frame = this.beginAuthoredFrame(sourceOrInput);
    try {
    this.lastDrawingPath = null;
    this.temporalViews.clear();
    const nativeStartedAt = inspectionNow();
    const selected = withRendererQrFlags(this.device, () => this.selectDrawingPath(sourceOrInput, camera, views));
    if (selected.rendered) {
      this.recordNativeDeviceFrame(nativeStartedAt, selected.rendered);
      this.assertAuthoredFrameCurrent(frame);
      return selected.rendered;
    }
    sourceOrInput = selected.input;
    let diagnostics: RenderDeviceDiagnostics;
    if (views) {
      diagnostics = withRendererQrFlags(this.device, () => this.renderViews(sourceOrInput, camera, views));
    } else {
      this.pendingViewState = collectSingleViewState(sourceOrInput);
      this.activeViewId = this.singleViewHistoryId(normalizeRendererInput(sourceOrInput, camera).source);
      try {
        diagnostics = withRendererQrFlags(this.device, () =>
          this.adoptExplicitTargetSize(normalizeRendererInput(sourceOrInput, camera).source, () => this.renderFrame(sourceOrInput, camera, selected.deferredInFrame))
        );
      } finally {
        this.pendingViewState = null;
        this.activeViewId = "single";
      }
    }
    const drawingPath = this.lastDrawingPath ?? selected.diagnostics;
    this.lastDrawingPath = drawingPath;
    const temporal = this.temporalDiagnostics();
    if (this.lastFrameDiagMeta) {
      this.lastFrameDiagMeta.drawingPath = drawingPath;
      this.lastFrameDiagMeta.temporal = temporal;
    }
    const result = { ...diagnostics, drawingPath, ...temporal };
    this.assertAuthoredFrameCurrent(frame);
    return result;
    } catch (error) {
      try { this.abortAuthoredFrame(frame); } catch (cleanup) { throwRendererFrameCleanupFailures({ error }, [cleanup]); }
      throw error;
    }
  }

  private isFrameInspectionArmed(): boolean {
    return this.inspectionAlwaysArmed || this.inspectionArmedFramesRemaining > 0 || Boolean(this.capture?.requested);
  }

  private hydrateLatestFrameDiagnostics(): RenderDeviceDiagnostics {
    const base = this.getDiagnostics();
    const meta = this.lastFrameDiagMeta;
    if (!meta) return base;
    const withVolume = meta.volumetricFog ? { ...base, volumetricFog: meta.volumetricFog } : base;
    const withFrame = meta.collection
      ? withRendererFrameDiagnostics(withVolume, meta.collection, meta.postprocess)
      : meta.postprocess ? { ...withVolume, ...meta.postprocess } : withVolume;
    return {
      ...withFrame,
      ...(meta.drawingPath ? { drawingPath: meta.drawingPath } : {}),
      ...(meta.temporal ?? {}),
      ...(meta.pendingProgramDraws ? { pendingProgramDraws: meta.pendingProgramDraws } : {})
    };
  }

  private buildFrameDiagnostics(
    frameContext: FrameContributorContext,
    frameCompleted: boolean,
    collectionDiagnostics: RenderCollectionDiagnostics,
    postprocess: RendererPostProcessOptions | undefined,
    ownedTargets: readonly RenderTarget[],
    postprocessTargetFormat: RendererPostprocessTargetFormat | undefined,
    nativeDofFrame: NativeWebGPUDofFrame | undefined
  ): RenderDeviceDiagnostics {
    const volumetricFog = cloneVolumetricFogDiagnostics(frameContext, frameCompleted);
    const lightweight = this.lightweightFrameDiagnosticsDepth > 0 && !this.activeFrameTrace && !this.renderingViews;
    const postprocessDiag = frameCompleted && (postprocess || !lightweight)
      ? createPostprocessDiagnostics(postprocess, ownedTargets, this.width, this.height, {
          targetFormat: postprocessTargetFormat,
          ...(nativeDofFrame ? (() => {
            const sub = this.device.getNativeDepthOfFieldFrameSubmission?.(nativeDofFrame);
            return sub ? { nativeDepthOfFieldSubmission: { frame: nativeDofFrame, ...sub } } : {};
          })() : {}),
          nativeLdrPostprocess: Boolean(this.device.presentLdrPostprocess),
          rendererDepthAvailable: Boolean(postprocess && postprocessRequiresDepthTexture(postprocess, this.viewScopeId) && this.device.info.capabilities?.includes("depth-textures"))
        })
      : undefined;
    this.lastFrameDiagMeta = {
      collection: collectionDiagnostics,
      postprocess: postprocessDiag,
      volumetricFog,
      drawingPath: undefined,
      temporal: undefined,
      pendingProgramDraws: undefined
    };
    if (lightweight) {
      return {
        drawCalls: deviceDrawCalls(this.device),
        buffers: 0,
        shaders: 0,
        lastError: null,
        contextLost: this.device.contextLost,
        submittedObjects: collectionDiagnostics.submittedObjects,
        visibleObjects: collectionDiagnostics.visibleObjects,
        culledObjects: collectionDiagnostics.culledObjects,
        frustumTestedObjects: collectionDiagnostics.frustumTestedObjects,
        ...(volumetricFog ? { volumetricFog } : {}),
        ...(postprocessDiag ?? {})
      };
    }
    const base = this.device.getDiagnostics();
    const withVolume = volumetricFog ? { ...base, volumetricFog } : base;
    return withRendererFrameDiagnostics(withVolume, collectionDiagnostics, postprocessDiag);
  }

  private buildViewAttachments(target: RenderTarget | undefined, output: RenderTarget | undefined, resolvedGuides: boolean): readonly ViewAttachment[] {
    if (!target) return EMPTY_VIEW_ATTACHMENTS;
    const samples = target.sampleCount ?? 1;
    const sameOutput = target === output;
    const depthOnly = Boolean(target.depthOnly);
    const cached = this.cachedViewAttachments;
    if (
      cached !== null &&
      cached.target === target &&
      cached.targetId === target.id &&
      cached.sameOutput === sameOutput &&
      cached.resolvedGuides === resolvedGuides &&
      cached.width === target.width &&
      cached.height === target.height &&
      cached.samples === samples &&
      cached.depthOnly === depthOnly &&
      cached.depthStorage === target.depthStorage
    ) {
      return cached.attachments;
    }
    const attachments: ViewAttachment[] = [];
    const ownership = sameOutput ? "borrowed" : "transient";
    const shape = { width: target.width, height: target.height, samples, ownership } as const;
    const colors = target.colorTextures ?? [target.colorTexture];
    if (!depthOnly) colors.forEach((texture, index) => attachments.push(Object.freeze({
      ...shape, role: index === 0 ? "color" : resolvedGuides ? index === 1 ? "normal-metallic-depth" : "f0-roughness" : `color-${index}`,
      format: texture.format, ...(samples > 1 ? { resolve: "average" as const } : {})
    })));
    if (target.depthTexture || target.multisampledDepthTexture || ownership === "transient") attachments.push(Object.freeze({
      ...shape, role: "depth", format: target.depthStorage === "float" ? "depth32f" : "depth24"
    }));
    const frozen = Object.freeze(attachments);
    this.cachedViewAttachments = {
      target,
      targetId: target.id,
      sameOutput,
      resolvedGuides,
      width: target.width,
      height: target.height,
      samples,
      depthOnly,
      depthStorage: target.depthStorage,
      attachments: frozen
    };
    return frozen;
  }

  private inspectForwardView(target: RenderTarget | undefined, output: RenderTarget | undefined, items: readonly RenderItem[], requestedGuides: boolean): void {
    const resolvedGuides = isSsrTarget(target);
    if (!this.activeFrameTrace) {
      const attachments = target ? this.buildViewAttachments(target, output, resolvedGuides) : EMPTY_VIEW_ATTACHMENTS;
      const viewOutput = this.renderingViews ? "view" as const : output ? "external" as const : "canvas" as const;
      if (this.unarmedViewCount === 0) {
        const slot = this.unarmedViewSlot;
        slot.app = this.inspectionAppId;
        slot.generation = this.device.generation ?? 0;
        slot.view = this.activeTemporalReportId;
        slot.revision = target?.id ?? 0;
        slot.width = this.width;
        slot.height = this.height;
        slot.output = viewOutput;
        slot.attachments = attachments;
        slot.requestedGuides = requestedGuides;
        slot.resolvedGuides = resolvedGuides;
        slot.executedGuides = false;
        slot.target = target && resolvedGuides ? target : undefined;
      } else {
        this.lastUnarmedExtraViews.push({
          app: this.inspectionAppId,
          generation: this.device.generation ?? 0,
          view: this.activeTemporalReportId,
          revision: target?.id ?? 0,
          width: this.width,
          height: this.height,
          output: viewOutput,
          attachments,
          requestedGuides,
          resolvedGuides,
          executedGuides: false,
          ...(target && resolvedGuides ? { target } : {})
        });
      }
      this.unarmedViewCount += 1;
      return;
    }
    const attachments = this.buildViewAttachments(target, output, resolvedGuides);
    const view = Object.freeze({
      app: this.inspectionAppId, generation: this.device.generation ?? 0, view: this.activeTemporalReportId,
      subview: "forward", revision: target?.id ?? 0, width: this.width, height: this.height,
      output: this.renderingViews ? "view" as const : output ? "external" as const : "canvas" as const,
      attachments, requestedGuides, resolvedGuides, executedGuides: false,
      drawIds: Object.freeze(items.slice(0, 128).flatMap(item => item.diagnosticNodeId ? [item.diagnosticNodeId] : []))
    });
    this.inspectedViews.push({ view, ...(target && resolvedGuides ? { target } : {}) });
  }

  private finishInspectedView(): void {
    // A later view may reuse and clear the forward target before the trace closes.
    if (!this.activeFrameTrace) {
      if (this.unarmedViewCount === 0) return;
      const entry = this.unarmedViewCount === 1
        ? this.unarmedViewSlot
        : this.lastUnarmedExtraViews[this.lastUnarmedExtraViews.length - 1];
      if (!entry?.target || entry.view !== this.activeTemporalReportId) return;
      entry.executedGuides = hasSsrGuides(entry.target);
      entry.target = undefined;
      return;
    }
    const entry = this.inspectedViews[this.inspectedViews.length - 1];
    if (!entry?.target || entry.view.view !== this.activeTemporalReportId) return;
    entry.view = Object.freeze({ ...entry.view, executedGuides: hasSsrGuides(entry.target) });
    delete entry.target;
  }

  private beginFrameInspection(): PostStageTraceSession | null {
    this.capture?.begin();
    this.inspectedViews.length = 0;
    this.transmissionViews.clear();
    this.lastBenchmarkMaskFrame = null;
    this.benchmarkMaskResourcesValid = null;
    this.unarmedViewCount = 0;
    this.lastUnarmedExtraViews.length = 0;
    this.lastUnarmedFrame = null;
    const previousTiming = this.activeFrameTrace && this.inspectionTimingByTrace.get(this.activeFrameTrace);
    if (previousTiming) this.inspectionTiming.end(previousTiming);
    this.lastFrameInspection = null;
    this.lastInspectionTiming = null;
    if (!this.isFrameInspectionArmed()) {
      this.activeFrameTrace = null;
      return null;
    }
    if (!this.inspectionAlwaysArmed && this.inspectionArmedFramesRemaining > 0) {
      this.inspectionArmedFramesRemaining -= 1;
    }
    const frameNumber = this.submittedFrames + 1;
    const session = this.frameTrace.beginFrame(frameNumber);
    this.inspectionTimingByTrace.set(session, this.inspectionTiming.begin(frameNumber,
      frameStatsForDevice(this.device), gpuTimingUnavailableReason(this.device)));
    this.activeFrameTrace = session;
    this.inspectionStartByTrace.set(session, inspectionNow());
    return session;
  }

  /**
   * Record one directly executed frame phase (shadow maps, contributor
   * phases, post, output, view composite) on the active inspection trace.
   * Graph passes are recorded by `executeInspectedGraphScoped`.
   */
  private inspectPhase<T>(name: string, reads: readonly string[], writes: readonly string[], fn: () => T): T {
    const trace = this.activeFrameTrace;
    return trace ? trace.measure({ name, reads, writes, readDrawCalls: () => deviceDrawCalls(this.device) }, fn) : fn();
  }

  private inspectPhaseAsync<T>(name: string, reads: readonly string[], writes: readonly string[], fn: () => Promise<T>): Promise<T> {
    const trace = this.activeFrameTrace;
    return trace ? trace.measureAsync({ name, reads, writes, readDrawCalls: () => deviceDrawCalls(this.device) }, fn) : fn();
  }

  /** Contributor phase executed outside the graph; recorded only when a contributor declares it. */
  private contributorPhaseActive(phase: AuraFramePhase): boolean {
    return this.activeFrameTrace !== null && frameContributors(rendererQrFlags(this.device)).some((contributor) => contributor.phases.includes(phase));
  }

  private inspectContributorPhase(phase: AuraFramePhase, fn: () => void): void {
    if (this.contributorPhaseActive(phase)) this.inspectPhase(`contributors:${phase}`, [`phase.${phase}`], [`phase.${phase}`], fn);
    else fn();
  }

  private inspectContributorPhaseAsync(phase: AuraFramePhase, fn: () => Promise<void>): Promise<void> {
    return this.contributorPhaseActive(phase) ? this.inspectPhaseAsync(`contributors:${phase}`, [`phase.${phase}`], [`phase.${phase}`], fn) : fn();
  }

  /** The native WebGPU drawing path submitted the whole frame inside admission. */
  private recordNativeDeviceFrame(startedAt: number | null, rendered: RenderDeviceDiagnostics | undefined): void {
    const trace = this.activeFrameTrace;
    if (!trace || !rendered) return;
    const end = inspectionNow();
    trace.record({ name: "native-device-frame", reads: ["scene"], writes: ["output"],
      drawCalls: Number.isSafeInteger(rendered.drawCalls) && rendered.drawCalls >= 0 ? rendered.drawCalls : null,
      cpuTimeMs: startedAt !== null && end !== null && end >= startedAt ? end - startedAt : null, gpuTimeMs: null, status: "completed" });
  }

  private finishFrameInspection(session: PostStageTraceSession | null, diagnostics?: RenderDeviceDiagnostics): void {
    if (this.disposed) return;
    if (session === null) {
      const submitted = Boolean(diagnostics && !diagnostics.pendingProgramDraws?.presentationHeld);
      this.capture?.finish(submitted);
      this.unarmedFrameSlot.frameNumber = this.submittedFrames;
      this.unarmedFrameSlot.submitted = submitted;
      this.unarmedFrameSlot.complete = Boolean(diagnostics);
      this.lastUnarmedFrame = this.unarmedFrameSlot;
      return;
    }
    if (this.activeFrameTrace !== session) return;
    this.capture?.finish(Boolean(diagnostics && !diagnostics.pendingProgramDraws?.presentationHeld));
    this.activeFrameTrace = null;
    const timing = this.inspectionTimingByTrace.get(session) ?? null;
    if (timing) this.inspectionTiming.end(timing);
    const startedAt = this.inspectionStartByTrace.get(session) ?? null;
    const endedAt = inspectionNow();
    // Whole render call on the CPU (admission, every phase and submission).
    const cpuTimeMs = startedAt !== null && endedAt !== null && endedAt >= startedAt ? endedAt - startedAt : null;
    // A render that threw did not run its remaining phases.
    if (!diagnostics) session.markIncomplete();
    session.finish();
    const trace = session.snapshot();
    const resourceViews = Object.freeze(this.inspectedViews.map(({ view }) => view));
    this.inspectedViews.length = 0;
    this.lastFrameInspection = { resourceViews, submitted: Boolean(diagnostics && !diagnostics.pendingProgramDraws?.presentationHeld), frameNumber: trace.frameNumber, passes: trace.passes, complete: trace.complete,
      diagnostics: diagnostics ?? this.getDiagnostics(), cpuTimeMs, gpuTimeMs: null,
      gpuViewTiming: timing ? this.inspectionTiming.snapshot(timing) : null };
    this.lastInspectionTiming = timing;
    if (timing) {
      this.inspectionHistory.push({ inspection: this.lastFrameInspection, timing });
      if (this.inspectionHistory.length > 120) this.inspectionHistory.shift();
    }
  }

  private materializeUnarmedFrameInspection(): RendererFrameInspection | null {
    const record = this.lastUnarmedFrame;
    if (!record) return null;
    const views: InspectedView[] = [];
    const pushView = (slot: UnarmedInspectedViewRecord): void => {
      views.push(Object.freeze({
        app: slot.app,
        generation: slot.generation,
        view: slot.view,
        subview: "forward",
        revision: slot.revision,
        width: slot.width,
        height: slot.height,
        output: slot.output,
        attachments: slot.attachments,
        requestedGuides: slot.requestedGuides,
        resolvedGuides: slot.resolvedGuides,
        executedGuides: slot.executedGuides,
        drawIds: Object.freeze([])
      }));
    };
    if (this.unarmedViewCount > 0) pushView(this.unarmedViewSlot);
    for (const extra of this.lastUnarmedExtraViews) pushView(extra);
    this.lastFrameInspection = {
      resourceViews: Object.freeze(views),
      submitted: record.submitted,
      frameNumber: record.frameNumber,
      passes: Object.freeze([]),
      complete: record.complete,
      diagnostics: this.hydrateLatestFrameDiagnostics(),
      cpuTimeMs: null,
      gpuTimeMs: null,
      gpuViewTiming: null
    };
    return this.lastFrameInspection;
  }

  /** Actual measured graph passes from the latest frame; unobserved phases are marked partial. */
  getFrameInspection(): RendererFrameInspection | null {
    const current = this.lastFrameInspection ?? this.materializeUnarmedFrameInspection();
    if (!current) return null;
    return withWholeFrameGpu(current,
      this.lastInspectionTiming ? this.inspectionTiming.snapshot(this.lastInspectionTiming) : null);
  }

  /** Copy the latest submitted output without retaining or publishing a live target. */
  async copyInspectedOutput(viewId: string | number): Promise<Uint8Array> {
    const frame = this.lastFrameInspection ?? this.materializeUnarmedFrameInspection();
    const view = frame?.resourceViews?.find(v => v.view === viewId);
    if (!frame?.submitted || !view || this.disposed || this.device.contextLost || view.generation !== (this.device.generation ?? 0)) {
      throw new Error("No current submitted view to inspect");
    }
    let pixels;
    if (view.output === "view") {
      const target = this.viewTargets.get(viewId);
      if (!target || target.disposed || !this.device.readRenderTargetPixels) throw new Error("View readback unavailable");
      pixels = await this.device.readRenderTargetPixels({ target });
    } else {
      if (view.output !== "canvas" || this.width !== view.width || this.height !== view.height) {
        throw new Error("Inspection output changed or externally owned");
      }
      if (this.device.readCanvasPixels) {
        pixels = this.device.readCanvasPixels(view.width, view.height);
      } else {
        if (this.device.getRenderTarget?.()) throw new Error("Canvas readback unavailable with an active offscreen target");
        pixels = await (this.device.readPixelsAsync?.(0, 0, view.width, view.height) ?? this.device.readPixels(0, 0, view.width, view.height));
      }
    }
    if (this.lastFrameInspection !== frame || this.disposed || this.device.contextLost || view.generation !== (this.device.generation ?? 0)
      || !(pixels instanceof Uint8Array) || pixels.length !== view.width * view.height * 4) throw new Error("Stale or invalid inspection output");
    return pixels.slice();
  }

  /** Bounded inspection history, including delayed, explicitly partial view GPU timings. */
  getFrameInspectionHistory(): readonly RendererFrameInspection[] {
    if (!this.inspectionAlwaysArmed) this.inspectionArmedFramesRemaining = 4;
    const timings = this.inspectionTiming.snapshots(this.inspectionHistory.map((entry) => entry.timing));
    return this.inspectionHistory.map((entry, index) => withWholeFrameGpu(entry.inspection, timings[index] ?? null));
  }

  /** Velocity and reactive surfaces of the temporal effects, from the scene that was just drawn. */
  private drawDeferredMotion(postprocess: RendererPostProcessOptions | undefined, scene: RenderTarget | undefined, multiSampled: boolean): void {
    const effect = (postprocess?.taa || postprocess?.motionBlur || undefined) as { readonly temporal?: import("./TemporalHistory").TemporalGpuBindings } | undefined;
    const bindings = effect?.temporal;
    if (!bindings?.v2 || !this.temporalHistory) return;
    const history = this.temporalHistory;
    const depth = multiSampled || !scene ? undefined : motionSceneDepth(this.device, scene, bindings.velocity, (width, height, storage) => this.ensureSceneDepthCopy(width, height, storage));
    const draw = (): void => history.renderDeferredMotion(bindings.velocity, depth);
    if (postReadsReactive(postprocess!, this.viewScopeId)) draw();
    else withoutReactiveMotion(history, () => withBlurShutter(history, motionBlurShutter(postprocess!, bindings.v2!.frameTime, this.viewScopeId), draw));
    if (scene) this.device.setRenderTarget(scene);
  }

  private executeSceneSamples(ssaa: ReturnType<typeof prepareSsaa> | undefined, target: RenderTarget | undefined,
    clearColor: readonly [number, number, number, number], frameHooks: ReturnType<typeof createRendererFrameHooks>): void {
    if (!ssaa) return this.executeInspectedGraph();
    if (!target) throw new RenderDeviceError("SSAA requires a scene target", "SSAA_TARGET_INVALID");
    (this.supersampling ??= new SupersamplingPass(this.device)).execute(ssaa, target, () => {
      this.device.clear(clearColor);
      clearSsrGuides(this.device, target);
      this.device.drawXRDepthOcclusion?.();
    }, matrix => frameHooks.setRasterViewProjectionMatrix(matrix), () => this.executeInspectedGraph());
  }

  private executeInspectedGraph(): void {
    withRendererQrFlags(this.device, () => this.executeInspectedGraphScoped());
  }

  private executeInspectedGraphScoped(): void {
    const context = { device: this.device, width: this.width, height: this.height };
    if (!this.activeFrameTrace) return this.graph.execute(context);
    for (const pass of this.graph.compile()) {
      this.activeFrameTrace.measure({ name: pass.name, reads: pass.reads, writes: pass.writes,
        readDrawCalls: () => deviceDrawCalls(this.device) }, () => {
        const restoreOnFailure = guardRenderPassTarget(context, pass.name);
        try {
          pass.execute(context);
        } catch (error) {
          restoreOnFailure(true);
          throw error;
        }
        restoreOnFailure(false);
      });
    }
  }

  /**
   * Negotiate the frame's depth convention and make it the device's active
   * convention (clear value; forward compares and logarithmic programs read
   * it). Every frame path calls this before clearing or drawing, so a later
   * standard camera always restores standard depth. Shadow passes scope their
   * own standard light convention; probe faces use standard depth.
   *
   * Returns the raster camera: on a device that rasterizes reversed frames in
   * a zero-to-one clip range (WebGL2 EXT_clip_control), a reversed
   * minus-one-to-one camera is rebuilt with the matching zero-to-one
   * projection. Callers must draw and cull with the returned camera.
   */
  private assertSupportedCameraDepth<T extends Pick<CameraLike, "projectionMetadata" | "depthConvention"> | undefined>(camera: T): T {
    const metadata = camera?.projectionMetadata;
    const convention = camera?.depthConvention;
    if (metadata && convention && (metadata.mode !== convention.mode || metadata.clipRange !== convention.clipRange)) {
      throw new RenderDeviceError("Camera projection and depth convention do not match.", "FRAME_DEPTH_CONVENTION_MISMATCH", { projection: metadata, depth: convention });
    }
    const mode = metadata?.mode ?? convention?.mode ?? "standard";
    const clipRange = metadata?.clipRange ?? convention?.clipRange ?? "minus-one-to-one";
    if (mode !== "standard" && mode !== "reversed" && mode !== "logarithmic") {
      throw new RenderDeviceError("Unknown camera depth mode.", "DEPTH_MODE_UNSUPPORTED", { mode, backend: this.device.kind });
    }
    const zeroToOneRaster = mode === "reversed" && reversedFrameUsesZeroToOne(this.device);
    // A reversed zero-to-one camera is accepted where the device rasterizes
    // one natively (an already rebuilt raster camera, or an authored one).
    if (clipRange !== "minus-one-to-one" && !(clipRange === "zero-to-one" && zeroToOneRaster)) {
      throw new RenderDeviceError("The active renderer requires a minus-one-to-one camera projection in every depth mode.", "DEPTH_MODE_UNSUPPORTED", { mode, clipRange, backend: this.device.kind });
    }
    if (mode === "logarithmic") {
      const near = metadata?.near, far = metadata?.far;
      if (near === undefined || far === undefined || !(near > 0) || !Number.isFinite(far) || !(far > near)) {
        throw new RenderDeviceError("Logarithmic depth requires projection metadata with finite 0 < near < far.", "DEPTH_MODE_UNSUPPORTED", { mode, near, far, backend: this.device.kind });
      }
    }
    applyFrameDepthConvention(this.device, mode, mode === "logarithmic" ? { near: metadata!.near!, far: metadata!.far!, ...(metadata!.kind !== "custom" ? { kind: metadata!.kind } : {}) } : undefined);
    return zeroToOneRaster && clipRange === "minus-one-to-one" && camera && "viewProjectionMatrix" in camera
      ? zeroToOneReversedRasterCamera(camera as unknown as RasterCameraMatrices) as unknown as T
      : camera;
  }

  /**
   * The depth convention of the most recent frame, including its precision
   * report ("full" only for zero-to-one reversed Z into float depth).
   */
  getDepthConvention(): DepthConvention | null {
    return this.device.getDepthConvention?.() ?? null;
  }

  /** Reversed frames record the storage of the depth attachment they rasterize into. */
  private recordRasterDepthStorage(target: RenderTarget | null | undefined): void {
    if ((this.device.getDepthConvention?.()?.mode ?? "standard") === "standard") return;
    recordFrameDepthStorage(this.device, target?.depthStorage ?? "fixed");
  }

  /** Renderer-owned scene targets request float depth only when it buys reversed-Z precision. */
  private frameDepthPrecision(): { readonly depthPrecision?: "float" } {
    return preferredFrameDepthStorage(this.device) === "float" ? { depthPrecision: "float" } : {};
  }

  /**
   * The native DoF route of the current frame. `undefined` with no v2 DoF or on the strict (coverage-proof) route;
   * "scene" for every other frame (lit, textured, instanced, skinned, transparent or custom draws, 4x targets, an
   * environment background, fog, frame contributors, reversed depth, deferred opaque, subviews and any post stage
   * combination): the device linearizes the frame's own depth attachment, or the transparent-aware lens depth, like
   * the WebGL2 v2 S1 stage. "skipped" is no longer chosen by the renderer and stays only in the type for callers.
   */
  private nativeDofRoute: "scene" | "skipped" | undefined;

  private planNativeDepthOfField(postprocess: RendererPostProcessOptions | undefined,
    camera: { readonly projectionMetadata?: FrameProjectionMetadata } | undefined,
    forward: { readonly projection?: Mat4; readonly consistent: boolean },
    options: { readonly environmentBackground: unknown; readonly environmentFog: unknown; readonly advanced: unknown;
      readonly explicitTarget: RenderTarget | undefined; readonly deferred: boolean;
      /** Clipping or splats this frame: the strict route refuses them later, so they take the scene route (transmission is lit, already off it). */
      readonly strictSceneExtras?: () => boolean },
    items?: readonly RenderItem[]): ReturnType<typeof nativeDofProjection> | undefined {
    this.nativeDofRoute = undefined;
    if (!nativeWebGPUDofRequested(this.device, postprocess)) return undefined;
    const device = this.device;
    const pipeline = postprocess!.pipeline as PostPipelineOptions;
    const flags = rendererQrFlags(device);
    // Row 22: the general scene route reads the frame's own depth attachment (single-sample or 4x) after every
    // forward draw, transparent surfaces included (their depth joins through `transparentDepth`), so it serves any
    // frame the native chain presents: textured, instanced, skinned, transparent and multisampled draws, explicit
    // targets, sub-viewports, subviews and every post stage combination (each legacy pass now has a native WGSL
    // stage). Only a frame the strict coverage-proof route can serve exactly takes that route instead.
    if (device.canPresentNativeDepthOfField?.() === true && device.presentLdrPostprocess && postprocess!.execution !== "cpu-deterministic") {
      const strict = !this.renderingViews && !this.pendingViewState && this.rasterViewportIsFull() && !options.explicitTarget && !options.deferred
        && nativeDofConflicts(postprocess!, pipeline, this.viewScopeId).length === 0
        && this.nativeDofStrictFrame(pipeline, flags, options, camera, forward, items);
      if (!strict) {
        this.nativeDofRoute = "scene";
        return undefined;
      }
    }
    validateNativeDofRoute(postprocess!, pipeline, this.viewScopeId);
    if (device.canPresentNativeDepthOfField?.() !== true || !device.beginNativeDepthOfFieldFrame || !device.sealNativeDepthOfFieldFrame
      || !device.cancelNativeDepthOfFieldFrame || !device.validateNativeDepthOfFieldFrame || !device.clearRenderTarget
      || !device.presentLdrPostprocess || !device.getRenderTarget || postprocess!.execution === "cpu-deterministic"
      || pipeline.backgroundPassthrough || potentiallyActiveFrameContributors(flags).length > 0
      || !isTrustedQrFlags(flags) || !qrCoreGeneratorOn(flags) || !isTrustedDefaultShaderLibrary(this.shaderLibrary)
      || this.renderingViews || this.pendingViewState || !this.rasterViewportIsFull() || options.explicitTarget || options.deferred
      || options.environmentBackground || options.environmentFog || options.advanced
      || this.clearColor[3] !== 1 || this.clearColor.slice(0, 3).some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
      throw new RenderDeviceError("Native depth of field requires a supported opaque full-view frame with no extra contributors", "NATIVE_DOF_FRAME_UNSUPPORTED");
    }
    const plan = nativeDofProjection(camera, forward);
    validateWebGPUDepthOfFieldOptions(pipeline.dof as Partial<DofOptions>, plan.maxGeometryDepthMeters, plan.skyDepthMeters);
    return plan;
  }

  /** True when the strict coverage-proof route can serve this frame (then `planNativeDepthOfField` takes it). */
  private nativeDofStrictFrame(pipeline: PostPipelineOptions, flags: QrFlags,
    options: { readonly environmentBackground: unknown; readonly environmentFog: unknown; readonly advanced: unknown; readonly strictSceneExtras?: () => boolean },
    camera: { readonly projectionMetadata?: FrameProjectionMetadata } | undefined,
    forward: { readonly projection?: Mat4; readonly consistent: boolean }, items: readonly RenderItem[] | undefined): boolean {
    const device = this.device;
    // S5 jitters the raster projection after planning. Use scene depth for S6
    // because the strict coverage proof freezes the unjittered projection.
    if (pipeline.taa || pipeline.antiAliasing === "taa") return false;
    if (!device.beginNativeDepthOfFieldFrame || !device.sealNativeDepthOfFieldFrame || !device.cancelNativeDepthOfFieldFrame
      || !device.validateNativeDepthOfFieldFrame || !device.clearRenderTarget || !device.getRenderTarget
      || pipeline.backgroundPassthrough || potentiallyActiveFrameContributors(flags).length > 0
      || !isTrustedQrFlags(flags) || !qrCoreGeneratorOn(flags) || !isTrustedDefaultShaderLibrary(this.shaderLibrary)
      || options.environmentBackground || options.environmentFog || options.advanced
      || this.clearColor[3] !== 1 || this.clearColor.slice(0, 3).some(value => !Number.isFinite(value) || value < 0 || value > 1)
      || options.strictSceneExtras?.() === true) return false;
    try {
      const plan = nativeDofProjection(camera, forward);
      validateWebGPUDepthOfFieldOptions(pipeline.dof as Partial<DofOptions>, plan.maxGeometryDepthMeters, plan.skyDepthMeters);
      if (items) assertNativeDofItems(items, flags);
      // The coverage proof models one opaque surface per pixel; blended surfaces take the scene route.
      if (items?.some(item => forwardItemBucket(item) === "transparent")) return false;
    } catch { return false; }
    return true;
  }

  /** The single-sample frame source for a forward target: itself, or the cached resolve target of a 4x producer. */
  private nativeDofSourceFor(forward: RenderTarget): RenderTarget {
    if ((forward.sampleCount ?? 1) === 1) return forward;
    const format = forward.colorTexture.format as Extract<TextureFormat, "rgba16f">;
    const depthPrecision = this.frameDepthPrecision();
    const key = `${forward.width}x${forward.height}:${format}:${depthPrecision.depthPrecision ?? "fixed"}`;
    const cached = this.nativeDofResolveTarget;
    if (cached && cached.key === key && !cached.target.disposed) return cached.target;
    cached?.target.dispose();
    const target = this.device.createRenderTarget({ width: forward.width, height: forward.height, label: "renderer-native-dof-resolve",
      format, depth: "texture", sampleCount: 1, ...depthPrecision, colorAttachments: [{ format }, { format: "rgba8" as const }] });
    this.nativeDofResolveTarget = { target, key };
    return target;
  }

  private beginNativeDofFrame(plan: ReturnType<typeof nativeDofProjection>, source: RenderTarget, items: readonly RenderItem[],
    projection: Mat4 | undefined, viewProjection: Mat4 | undefined, multisample?: RenderTarget): { readonly frame: NativeWebGPUDofFrame; readonly assertCurrent: () => void } {
    const flags = rendererQrFlags(this.device);
    assertNativeDofItems(items, flags);
    if (!projection || !viewProjection || !source.depthTexture || !source.colorTextures || source.colorTextures.length !== 2
      || source.colorTextures[0] !== source.colorTexture || source.colorTextures[1]?.format !== "rgba8"
      || source.colorTextures[1].disposed || source.depthTexture.disposed || source.sampleCount !== 1
      || (multisample && (multisample.sampleCount !== 4 || multisample.colorTextures?.length !== 2 || multisample.colorTextures[1]?.format !== "rgba8"))) {
      throw new RenderDeviceError("Native depth of field requires a live single-sample HDR/depth/coverage target", "NATIVE_DOF_TARGET_UNSUPPORTED");
    }
    const snapshotProjection = Array.from(projection), snapshotViewProjection = Array.from(viewProjection);
    const participants = items.map(item => {
      const material = item.material as UnlitMaterial | undefined;
      return { item, material, revision: material?.getRevision() };
    });
    const scopeId = this.viewScopeId, viewId = this.activeViewId, frameId = this.authoredFrameId;
    const generation = this.device.generation;
    const clear = Array.from(this.clearColor);
    const frame = this.device.beginNativeDepthOfFieldFrame!({ source, coverage: { target: source, colorAttachment: 1, encoding: "depth-coverage-red8" },
      ...plan, alpha: "opaque", depthModel: "single-surface", scopeId, viewId, frameId, ...(multisample ? { multisample } : {}) });
    // The device moves a 4x producer frame to `source` when sealing it; frame.isCurrent() checks the exact phase.
    const active = (): boolean => { const bound = this.device.getRenderTarget?.(); return bound === source || (multisample !== undefined && bound === multisample); };
    const assertCurrent = (): void => {
      if (this.disposed || this.device.disposed || this.device.generation !== generation || this.activeViewId !== viewId
        || this.authoredFrameId !== frameId || !active() || !frame.isCurrent()
        || this.clearColor.some((value, i) => value !== clear[i])
        || projection.some((value, i) => value !== snapshotProjection[i]) || viewProjection.some((value, i) => value !== snapshotViewProjection[i])
        || items.length !== participants.length || participants.some((snapshot, i) => items[i] !== snapshot.item
          || snapshot.item.material !== snapshot.material || snapshot.material?.getRevision() !== snapshot.revision)
        || potentiallyActiveFrameContributors(rendererQrFlags(this.device)).length > 0 || !isTrustedDefaultShaderLibrary(this.shaderLibrary)) {
        throw new RenderDeviceError("Native depth-of-field frame or participants changed during submission", "NATIVE_DOF_FRAME_STALE");
      }
      assertNativeDofItems(items, rendererQrFlags(this.device));
    };
    return { frame, assertCurrent };
  }

  private releasePostEffectView(viewId: string | number): void {
    this.transmissionViews.delete(viewId);
    this.activePostEffectSignatures.delete(viewId);
    clearTaaHistoryWrites(this.viewScopeId, viewId);
    const errors: unknown[] = [];
    try { this.device.releaseNativePostEffectView?.(this.viewScopeId, viewId); } catch (error) { errors.push(error); }
    try { releaseTransmissionView(this.device, this.viewScopeId, viewId); } catch (error) { errors.push(error); }
    if (errors.length) throw new AggregateError(errors, "View post-resource cleanup failed");
  }

  private releasePostEffectScope(): void {
    this.transmissionViews.clear();
    this.activePostEffectSignatures.clear();
    clearTaaHistoryWrites(this.viewScopeId);
    const errors: unknown[] = [];
    try { this.device.releaseNativePostEffectScope?.(this.viewScopeId); } catch (error) { errors.push(error); }
    try { releaseTransmissionScope(this.device, this.viewScopeId); } catch (error) { errors.push(error); }
    if (errors.length) throw new AggregateError(errors, "Renderer post-resource cleanup failed");
  }

  /** Removed or reordered temporal post effects cannot reuse old frames. */
  private updatePostEffectActivity(postprocess: RendererPostProcessOptions | undefined): void {
    const pipeline = postprocess?.pipeline;
    const nativeEffects = postprocess?.v2 && postprocess.execution !== "cpu-deterministic" && pipeline && typeof pipeline === "object"
      ? (pipeline as { readonly nativeEffects?: readonly { readonly kind?: unknown }[] }).nativeEffects
      : undefined;
    const indices = Array.isArray(nativeEffects)
      ? nativeEffects.flatMap((effect, index) => effect?.kind === "afterimage" ? [index] : [])
      : [];
    const exposure = postprocess?.v2 && postprocess.execution !== "cpu-deterministic" && pipeline && typeof pipeline === "object"
      && (pipeline as { readonly autoExposure?: unknown }).autoExposure !== undefined
      && (pipeline as { readonly autoExposure?: unknown }).autoExposure !== false;
    const next = indices.length || exposure ? `afterimage:${indices.join(",")};exposure:${String(exposure)}` : undefined;
    const previous = this.activePostEffectSignatures.get(this.activeViewId);
    if (previous !== undefined && previous !== next) this.releasePostEffectView(this.activeViewId);
    if (next !== undefined) this.activePostEffectSignatures.set(this.activeViewId, next);
  }

  private hasNativePostEffects(postprocess: RendererPostProcessOptions): boolean {
    const pipeline = postprocess.pipeline;
    return postprocess.v2 === true && pipeline !== null && typeof pipeline === "object"
      && Array.isArray((pipeline as { readonly nativeEffects?: unknown }).nativeEffects)
      && ((pipeline as { readonly nativeEffects: readonly unknown[] }).nativeEffects.length > 0);
  }

  private gaussianSplatRuns(
    draws: readonly RendererGaussianSplatDraw[],
    source: RenderSource | Iterable<RenderItem> | Scene,
    resolvedCamera: ReturnType<typeof resolveCamera>,
    postprocess: RendererPostProcessOptions | undefined,
    qrOutput: boolean,
    transparent: readonly { readonly item: RenderItem; readonly sortDepth: number }[],
    queues: readonly TransparentQueueItem[]
  ): readonly TransparentQueueItem[] {
    if (!draws.length) return [];
    const frustum = source instanceof Scene || isIterable(source) ? undefined
      : explicitCullingFrustum(source, resolvedCamera?.viewProjectionMatrix, resolvedCamera?.camera);
    const visible = draws.filter(draw => {
      if (resolvedCamera?.layerMask !== undefined && ((draw.layerMask ?? 1) & resolvedCamera.layerMask) === 0) return false;
      if (frustum && draw.frustumCulled !== false && draw.worldBounds) {
        const { min, max } = draw.worldBounds;
        if (!frustum.intersectsBox(new SceneBounds3([...min], [...max]).toMathBox())) return false;
      }
      return true;
    });
    if (!visible.length) return [];
    if (postprocess?.temporal && (postprocess.taa || postprocess.motionBlur)) {
      throw new RenderDeviceError("Gaussian splats do not yet supply temporal motion and jitter", "GAUSSIAN_SPLAT_TEMPORAL_UNSUPPORTED");
    }
    const view = resolvedCamera?.viewMatrix ?? resolvedCamera?.shaderViewMatrix;
    const projection = resolvedCamera?.projectionMatrix ?? resolvedCamera?.shaderProjectionMatrix;
    if (!view || !projection) throw new RenderDeviceError("Gaussian splats require the active view and projection matrices", "GAUSSIAN_SPLAT_CAMERA_REQUIRED");
    const cameraPosition = cameraPositionFromViewMatrix(view);
    const expectedColorSpace = postprocess || qrOutput ? "lin_rec709_display" : "srgb_rec709_display";
    const prepared = visible.map(({ renderer, modelMatrix, colorSpace, renderOrder }) => {
      if (!renderer.belongsToDevice(this.device)) throw new RenderDeviceError("Gaussian splat renderer belongs to another device", "FOREIGN_RESOURCE");
      const frame = renderer.prepare({ viewMatrix: view, projectionMatrix: projection, modelMatrix,
        viewport: [this.activeRasterViewport?.width ?? this.width, this.activeRasterViewport?.height ?? this.height], cameraPosition });
      if (frame.colorSpace !== colorSpace) {
        throw new RenderDeviceError("Gaussian splat source color space differs from the prepared cloud", "GAUSSIAN_SPLAT_COLOR_SPACE_UNSUPPORTED", { colorSpace, actualColorSpace: frame.colorSpace });
      }
      return { renderer, frame, renderOrder: renderOrder ?? 0 };
    });
    if (!this.splatColorCompositor) {
      this.splatColorCompositor = new GaussianSplatColorComposite(this.device);
      this.splatColorCompositor.beginFrame();
    }
    const compositor = this.splatColorCompositor;
    const orders = new Set(prepared.map(entry => entry.renderOrder));
    return [...orders].flatMap(renderOrder => {
      const group = prepared.filter(entry => entry.renderOrder === renderOrder);
      const boundaries = [
        ...transparent.filter(({ item }) => (item.renderOrder ?? 0) === renderOrder).map(item => item.sortDepth),
        ...queues.filter(item => (item.renderOrder ?? 0) === renderOrder).map(item => item.sortDepth)
      ];
      return group[0]!.renderer.transparentRuns(group, boundaries)
        .map(run => ({ ...run, renderOrder, draw: () => compositor.draw(run, expectedColorSpace, "independent") }));
    });
  }

  private scalarVolumeRuns(
    draws: readonly ScalarVolumeDrawRecord[],
    source: RenderSource | Iterable<RenderItem> | Scene,
    resolvedCamera: ReturnType<typeof resolveCamera>,
    cameraPosition: readonly [number, number, number] | undefined,
    generation: number | undefined
  ): readonly TransparentQueueItem[] {
    if (!draws.length) return [];
    if (!cameraPosition || generation === undefined) {
      throw new RenderDeviceError("Scalar volumes require a current camera and device", "SCALAR_VOLUME_FRAME_STALE");
    }
    const frustum = source instanceof Scene || isIterable(source) ? undefined
      : explicitCullingFrustum(source, resolvedCamera?.viewProjectionMatrix, resolvedCamera?.camera);
    const frame = { deviceGeneration: generation, assertCurrent: () => {
      if (this.disposed || this.device.disposed || this.device.contextLost || this.device.generation !== generation) {
        throw new RenderDeviceError("Scalar volume frame became stale", "SCALAR_VOLUME_FRAME_STALE");
      }
    } };
    return scalarVolumeTransparentItems(draws, cameraPosition, resolvedCamera?.layerMask,
      frustum ? bounds => frustum.intersectsBox(new SceneBounds3([...bounds.min], [...bounds.max]).toMathBox()) : undefined,
      (record, context) => {
        if (this.device.kind === "webgpu") drawScalarVolumeOnWebGPU(context, record, frame);
        else drawScalarVolumeOnWebGL2(context, record, frame);
      });
  }

  private readonly xrHistoryIds = new Set<string>();

  /** Retire transient per-eye history when the reference space changes or presentation ends. */
  releaseXRViews(): void {
    for (const id of this.xrHistoryIds) {
      this.temporalHistory?.disposeView(id);
      postDiagnostics.resetView(this.viewScopeId, id);
      this.releasePostEffectView(id);
      this.weightedTransparency?.releaseView(id);
      this.lastTemporalCameraPosition.delete(id);
    }
    this.xrHistoryIds.clear();
  }

  private singleViewHistoryId(source: RenderSource | Iterable<RenderItem> | Scene): string {
    for (const [target, id] of this.targetTemporalIds) {
      if (target.disposed) {
        this.temporalHistory?.disposeView(id);
        postDiagnostics.resetView(this.viewScopeId, id);
        this.releasePostEffectView(id);
        this.weightedTransparency?.releaseView(id);
        this.lastTemporalCameraPosition.delete(id);
        this.targetTemporalIds.delete(target);
      }
    }
    const target = collectRenderTarget(source);
    if (!target) {
      const eye = (source as { readonly xrViewId?: string }).xrViewId;
      if (!eye) return "single";
      const id = `xr:${eye}`;
      this.xrHistoryIds.add(id);
      return id;
    }
    let id = this.targetTemporalIds.get(target);
    if (!id) {
      id = `target:${++this.nextTargetTemporalId}`;
      this.targetTemporalIds.set(target, id);
    }
    return id;
  }

  private disposeNativeDrawingPipeline(): void {
    const current = this.nativeDrawingPipeline;
    this.nativeDrawingPipeline = null;
    current?.pipeline.visitNativeRetirementOwners((owner) => this.trackNativeDrawingRetirement(owner));
    current?.pipeline.dispose();
  }

  private trackNativeDrawingRetirement(owner: NativeDrawingOwner): void {
    if (this.retiredNativeDrawingOwners.has(owner)) return;
    // A pending queue fence may outlive the renderer's last external owner.
    // Do not keep the renderer alive merely through its observer callback.
    const renderer = new WeakRef(this);
    const unsubscribe = owner.observeNativeRetirement(() => renderer.deref()?.refreshNativeDrawingRetirement(owner));
    this.retiredNativeDrawingOwners.set(owner, unsubscribe);
    this.refreshNativeDrawingRetirement(owner);
  }

  private refreshNativeDrawingRetirement(owner: NativeDrawingOwner): void {
    const unsubscribe = this.retiredNativeDrawingOwners.get(owner);
    if (!unsubscribe) return;
    if (owner.nativeRetirementComplete) {
      this.retiredNativeDrawingOwners.delete(owner);
      unsubscribe();
    }
    this.notifyNativeDrawingRetirementWaiters();
  }

  private notifyNativeDrawingRetirementWaiters(): void {
    for (const notify of [...this.nativeDrawingRetirementWaiters]) notify();
  }

  private nativeDrawingRetirementFailures(): unknown[] {
    const failures = [...this.nativeDrawingLossCleanupFailures];
    for (const owner of this.retiredNativeDrawingOwners.keys()) {
      failures.push(...owner.retirementDestructionErrors);
      const fence = owner.nativeRetirementFenceFailure;
      if (fence) failures.push(fence.error);
    }
    return failures;
  }

  private retryNativeDrawingRetirements(): void {
    const errors: unknown[] = [];
    for (const owner of [...this.retiredNativeDrawingOwners.keys()]) {
      if (owner.nativeRetirementComplete) {
        this.refreshNativeDrawingRetirement(owner);
        continue;
      }
      if (!owner.retirementDestructionErrors.length && !owner.nativeRetirementFenceFailure) continue;
      let failed = false;
      try { owner.retryNativeRetirement(); } catch (error) { failed = true; errors.push(error); }
      if (!failed) {
        const remaining = owner.retirementDestructionErrors;
        if (remaining.length) errors.push(new AggregateError(remaining, "Native drawing destruction remains incomplete"));
        else if (owner.nativeRetirementFenceFailure) errors.push(owner.nativeRetirementFenceFailure.error);
      }
      this.refreshNativeDrawingRetirement(owner);
    }
    if (errors.length) throw new AggregateError(errors, "Native drawing retirement failed", { cause: errors[0] });
  }

  private whenNativeDrawingRetired(): Promise<void> {
    // A reentrant receipt must retain failures visible at its creation even if
    // the surrounding disposal subsequently retries and releases the handle.
    const observedFailures = this.nativeDrawingRetirementFailures();
    return new Promise<void>((resolve, reject) => {
      const check = (): void => {
        if (this.disposalInProgress || this.releasingLostDeviceResources) return;
        const failures = [...new Set([...observedFailures, ...this.nativeDrawingRetirementFailures()])];
        if (failures.length) {
          this.nativeDrawingRetirementWaiters.delete(check);
          reject(new AggregateError(failures, "Native drawing retirement failed", { cause: failures[0] }));
        } else if (!this.retiredNativeDrawingOwners.size) {
          this.nativeDrawingRetirementWaiters.delete(check);
          resolve();
        }
      };
      this.nativeDrawingRetirementWaiters.add(check);
      check();
    });
  }

  private abortPrecompiles(reason: Error): void {
    for (const controller of this.precompileControllers) controller.abort(reason);
  }

  private async warmForwardPipelinesForPrecompile(
    items: readonly RenderItem[],
    warmed: { readonly input: WarmupInput; readonly perItem: ReadonlyMap<RenderItem, readonly Partial<ProgramFeatures>[]>; readonly tier: AuraQualityTier; readonly cache: ReturnType<typeof rendererProgramCache> },
    generation: number | undefined,
    signal: AbortSignal,
    onVariant: (key: string, ready: boolean, reason?: string) => void
  ): Promise<string | undefined> {
    const native = this.device as RenderDevice & { warmRenderPipelines?: WebGPUDevice["warmRenderPipelines"] };
    if (this.device.kind !== "webgpu") return;
    if (typeof native.warmRenderPipelines !== "function") return "native-warmup-unavailable";
    const requests = forwardPipelineWarmRequests(items, warmed.perItem, warmed.input, warmed.tier, warmed.cache, { width: this.width, height: this.height });
    if (requests.length === 0) return items.length ? "layout-requires-live-draw" : undefined;
    assertWarmupActive([signal]);
    if (this.device.contextLost || this.device.generation !== generation) throw new RenderDeviceError("Device changed during precompile", "DEVICE_LOST");
    const outcome = await native.warmRenderPipelines.call(this.device, requests, { signal, onVariant });
    return outcome.skipped ? "native-variants-skipped" : undefined;
  }

  /**
   * Only warm targets whose eventual identity is knowable without acquiring a
   * frame surface. Unknown/mutable routes retain the ordinary draw fallback.
   */
  private nativePrecompilePlan(
    input: RendererInput | RenderSource | Iterable<RenderItem> | Scene,
    source: RenderSource | Iterable<RenderItem> | Scene,
    views: readonly RendererView[] | undefined,
    generation: number | undefined
  ): { readonly path: "deferred" | "meshlet" | "visibility"; readonly key: string; readonly format: string; readonly sampleCount: 1 | 4; readonly sharedPhysical: boolean } | undefined {
    if (this.device.kind !== "webgpu" || !this.nativeDrawingPipelines || generation === undefined || views) return undefined;
    const path = this.drawingPathOptions.mode;
    if (path !== "deferred" && path !== "meshlet" && path !== "visibility") return undefined;
    if (!(input instanceof Scene) && !isIterable(input) && isRendererInput(input) && (input.target || input.viewport || input.scissor || input.sorting || input.loadOps)) return undefined;
    const state = this.device.captureState();
    if (state.get("frameActive") !== false) return undefined;
    const native = this.device as RenderDevice & { getNativeRenderSurface?: unknown; getNativeDeferredSurface?: unknown; markNativeRenderSurfaceWritten?: unknown; hasNativeSurfaceViewOverride?: unknown };
    if (typeof native.hasNativeSurfaceViewOverride !== "function") return undefined;
    const object = source instanceof Scene || isIterable(source) ? undefined : source;
    if (object && "renderTarget" in object) {
      const target = Object.getOwnPropertyDescriptor(object, "renderTarget");
      if (!target || !("value" in target) || target.value) return undefined;
    }
    const post = object && "postprocess" in object ? Object.getOwnPropertyDescriptor(object, "postprocess") : undefined;
    if (object && "postprocess" in object && (!post || !("value" in post))) return undefined;
    if (post?.value) {
      if (typeof native.getNativeDeferredSurface !== "function" || typeof post.value !== "object") return undefined;
      // Only the explicit root HDR target is predictable outside a frame.
      const format = Object.getOwnPropertyDescriptor(post.value, "targetFormat");
      const samples = Object.getOwnPropertyDescriptor(post.value, "sampleCount");
      if (!format || !("value" in format) || format.value !== "rgba16f" ||
          !samples || !("value" in samples) || (samples.value !== 1 && samples.value !== 4)) return undefined;
      if (path === "visibility" && samples.value !== 1) return undefined;
      return { path, key: `${path}-shared:${generation}:rgba16float:${this.width}x${this.height}:${samples.value}`,
        format: "rgba16float", sampleCount: samples.value, sharedPhysical: true };
    }
    const flags = rendererQrFlags(this.device);
    if (!isTrustedQrFlags(flags) || qrCoreOutputOn(flags) || qrGeneratedProgramsOn(flags) || frameContributors(flags).length ||
        typeof native.getNativeRenderSurface !== "function" || typeof native.markNativeRenderSurfaceWritten !== "function") return undefined;
    const format = state.get("presentationFormat");
    if (typeof format !== "string" || !["rgba8unorm", "rgba8unorm-srgb", "bgra8unorm", "bgra8unorm-srgb"].includes(format)) return undefined;
    return { path, key: `${path}:${generation}:${format}:${this.width}x${this.height}`,
      format, sampleCount: 1, sharedPhysical: false };
  }

  private async warmNativeDrawingForPrecompile(
    input: RendererInput | RenderSource | Iterable<RenderItem> | Scene,
    source: RenderSource | Iterable<RenderItem> | Scene,
    views: readonly RendererView[] | undefined,
    generation: number | undefined,
    signal: AbortSignal
  ): Promise<void> {
    // One renderer publishes at most one native drawing pipeline. Other
    // precompile callers wait for this attempt and then reassess its identity.
    while (this.nativeDrawingWarmup) await waitForWarmup(this.nativeDrawingWarmup, [signal]);
    assertWarmupActive([signal]);
    const plan = this.nativePrecompilePlan(input, source, views, generation);
    if (!plan || this.nativeDrawingPipeline?.key === plan.key) return;
    let finish!: () => void;
    const barrier = new Promise<void>((resolve) => { finish = resolve; });
    this.nativeDrawingWarmup = barrier;
    const previous = this.nativeDrawingPipeline;
    let candidate: DeferredPipeline | MeshletPipeline | VisibilityBufferPipeline | undefined;
    let failure: unknown;
    let failed = false;
    try {
      const native = this.device as RenderDevice & { readonly nativeGpuDevice?: unknown };
      if (this.device.captureState().get("frameActive") !== false) return;
      const device = native.nativeGpuDevice;
      if (!device) return;
      try {
        candidate = plan.path === "meshlet"
          ? await this.nativeDrawingPipelines!.MeshletPipeline.createWarmed(device, { outputFormat: plan.format, allowFallback: false }, signal,
              plan.sharedPhysical ? { sampleCount: plan.sampleCount } : undefined)
          : plan.path === "visibility"
            ? plan.sharedPhysical
              ? await this.nativeDrawingPipelines!.VisibilityBufferPipeline.createWarmed(device, { outputFormat: plan.format, allowFallback: false }, signal, { physical: true })
              : await this.nativeDrawingPipelines!.VisibilityBufferPipeline.createWarmed(device, { outputFormat: plan.format, allowFallback: false }, signal)
            : await this.nativeDrawingPipelines!.DeferredPipeline.createWarmed(device, { outputFormat: plan.format, sampleCount: plan.sampleCount, allowFallback: false },
              { signal, sharedPhysical: plan.sharedPhysical });
      } catch {
        // This is speculative: preserve the existing draw-time capability
        // fallback and its errors instead of rejecting an otherwise valid scene.
        assertWarmupActive([signal]);
        if (this.device.contextLost || this.device.generation !== generation) throw new RenderDeviceError("Device changed during precompile", "DEVICE_LOST");
        return;
      }
      assertWarmupActive([signal]);
      this.assertAlive();
      if (this.device.contextLost || this.device.generation !== generation) throw new RenderDeviceError("Device changed during precompile", "DEVICE_LOST");
      // A resize, another frame or a source edit may have changed the target
      // while asynchronous compilation was in flight. Never overwrite it.
      if (this.nativeDrawingPipeline !== previous || this.nativePrecompilePlan(input, source, views, generation)?.key !== plan.key ||
          this.device.captureState().get("frameActive") !== false || native.nativeGpuDevice !== device) return;
      this.disposeNativeDrawingPipeline();
      assertWarmupActive([signal]);
      this.assertAlive();
      if (this.device.contextLost || this.device.generation !== generation) throw new RenderDeviceError("Device changed during precompile", "DEVICE_LOST");
      if (this.nativeDrawingPipeline !== null || this.nativePrecompilePlan(input, source, views, generation)?.key !== plan.key ||
          this.device.captureState().get("frameActive") !== false || native.nativeGpuDevice !== device) return;
      this.nativeDrawingPipeline = { key: plan.key, generation: generation!, pipeline: candidate };
      candidate = undefined;
    } catch (error) {
      failed = true;
      failure = error;
      throw error;
    } finally {
      try {
        candidate?.dispose();
      } catch (error) {
        if (failed) throw new AggregateError([failure, error], "Native drawing warmup and cleanup failed");
        throw error;
      } finally {
        if (this.nativeDrawingWarmup === barrier) this.nativeDrawingWarmup = null;
        finish();
      }
    }
  }

  /** Renderer-owned GPU objects are recreated lazily after context restoration. */
  private releaseLostDeviceResources(): void {
    if (this.disposed || this.releasingLostDeviceResources) return;
    this.abortPrecompiles(new RenderDeviceError("Device lost during precompile", "DEVICE_LOST"));
    this.releasingLostDeviceResources = true;
    try {
    if (this.pendingAuthoredFrame) this.abortAuthoredFrame(this.pendingAuthoredFrame);
    this.photometricResources?.dispose();
    this.photometricResources = undefined;
    this.clusteredLightingPool?.dispose();
    this.clusteredLightingPool = undefined;
    this.finishProjectedSpotFrame();
    this.transmissionViews.clear();
    this.lastBenchmarkMaskFrame = null;
    this.benchmarkMaskResourcesValid = null;
    const release = (action: () => void): void => { try { action(); } catch { /* loss must not prevent other owners from retiring */ } };
    release(() => this.cancelFrameCapture());
    if (!this.disposed) {
      try {
        this.temporalHistory?.dispose();
        // A disposer may have reentered renderer.dispose() while this loss
        // cleanup held the history. Its attempted cleanup was busy, but this
        // outer successful disposal is now the receipt for that same history.
        if (this.disposed) this.temporalCleanupPending = false;
      } catch (error) {
        this.temporalLossCleanupFailures.push(error);
        if (this.disposed) this.temporalCleanupPending = true;
      }
    }
    postDiagnostics.resetScope(this.viewScopeId);
    release(() => this.splatColorCompositor?.dispose());
    this.splatColorCompositor = undefined;
    release(() => this.weightedTransparency?.dispose());
    this.weightedTransparency = undefined;
    release(() => this.releasePostEffectScope());
    try { this.disposeNativeDrawingPipeline(); }
    catch (error) { this.nativeDrawingLossCleanupFailures.push(error); }
    release(() => this.shadowDepthTarget?.dispose());
    release(() => this.supersampling?.dispose());
    this.supersampling = undefined;
    release(() => this.forwardColorTarget?.target.dispose());
    release(() => this.nativeDofResolveTarget?.target.dispose());
    release(() => this.selectiveBloomTarget?.dispose());
    release(() => this.hdrSceneTarget?.target.dispose());
    release(() => this.sceneDepthCopyTarget?.dispose());
    this.shadowDepthTarget = null;
    this.forwardColorTarget = null;
    this.nativeDofResolveTarget = null;
    this.selectiveBloomTarget = null;
    this.hdrSceneTarget = null;
    this.sceneDepthCopyTarget = null;
    for (const target of this.viewTargets.values()) release(() => target.dispose());
    this.viewTargets.clear();
    release(() => this.viewComposite?.pipeline.dispose());
    release(() => this.viewComposite?.geometry.dispose());
    release(() => this.viewComposite?.shader.dispose());
    this.viewComposite = undefined;
    this.lastTemporalCameraPosition.clear();
    this.targetTemporalIds.clear();
    this.temporalViews.clear();
    this.lastDrawingPath = null;
    } finally {
      this.releasingLostDeviceResources = false;
      try { this.releaseTemporalHistoryOwnership(); }
      finally { this.notifyNativeDrawingRetirementWaiters(); }
    }
  }

  private photometricFrame(viewId: string | number): ForwardPassOptions["photometricFrame"] {
    if (!this.photometricProfiles) return undefined;
    const resources = this.photometricResources ??= new PhotometricFrameResources(this.viewScopeId, this.device);
    const identity: PhotometricFrameIdentity = { device: this.device, owner: this.viewScopeId, viewId, frameIndex: this.authoredFrameId };
    return { identity, resources, leases: [], onUnsupported: this.photometricProfiles.onUnsupported };
  }

  private finishPhotometricFrame(frame: ForwardPassOptions["photometricFrame"]): void {
    for (const lease of frame?.leases ?? []) lease.finish();
  }

  private projectedSpotFrame(viewId: string | number): ForwardPassOptions["projectedSpotFrame"] {
    if (!this.projectedSpotImages) return undefined;
    return { identity: { device: this.device, owner: this.viewScopeId, viewId, frameIndex: this.authoredFrameId },
      resolveResource: this.projectedSpotImages.resolveResource, onUnsupported: this.projectedSpotImages.onUnsupported, leases: new Set() };
  }

  /** Retain unsuccessful releases and retry after the next device frame or loss. */
  private finishProjectedSpotFrame(frame?: ForwardPassOptions["projectedSpotFrame"]): void {
    let pending = pendingProjectedSpotLeases.get(this.device);
    if (frame?.leases.size) {
      if (!pending) { pending = new Set(); pendingProjectedSpotLeases.set(this.device, pending); }
      for (const lease of frame.leases) pending.add(lease);
      frame.leases.clear();
    }
    if (!pending) return;
    for (const lease of [...pending]) {
      try { if (lease.release()) pending.delete(lease); } catch { /* Keep it until a later frame or device loss. */ }
    }
    if (pending.size === 0) pendingProjectedSpotLeases.delete(this.device);
  }

  /** Attempt the bounded native path without dropping unsupported frame features. */
  private selectDrawingPath(
    input: RendererInput | RenderSource | Iterable<RenderItem> | Scene,
    camera: CameraLike | undefined,
    views: readonly RendererView[] | undefined
  ): { readonly input: RendererInput | RenderSource | Iterable<RenderItem> | Scene; readonly diagnostics: RendererDrawingPathDiagnostics; readonly rendered?: RenderDeviceDiagnostics; readonly deferredInFrame?: boolean } {
    this.assertAlive();
    const requested = this.drawingPathOptions.mode;
    const forward: RendererDrawingPathDiagnostics = { requested, active: "forward" };
    if (requested === "forward") return { input, diagnostics: forward };
    let refreshFallbackLights: (() => RendererInput | RenderSource | Iterable<RenderItem> | Scene | undefined) | undefined;
    const fallback = (reason: string, fallbackInput = input) => {
      if (!this.drawingPathOptions.allowFallback) {
        throw new RenderDeviceError(`Renderer ${requested} path cannot render this frame: ${reason}`, "NATIVE_DRAW_INCOMPATIBLE", { requested, reason });
      }
      return { input: refreshFallbackLights?.() ?? fallbackInput, diagnostics: { ...forward, fallbackReason: reason } };
    };
    // These optional admission checks iterate lights. For the opaque native
    // paths, leave a one-shot or getter-backed collection untouched when the
    // forward fallback is available.
    if ((requested === "meshlet" || requested === "visibility") &&
        this.drawingPathOptions.allowFallback && (this.projectedSpotImages || this.photometricProfiles)) {
      const candidate = normalizeRendererInput(input, camera).source;
      if (!(candidate instanceof Scene) && !isIterable(candidate) && "collectedLights" in candidate) {
        const descriptor = Object.getOwnPropertyDescriptor(candidate, "collectedLights");
        if (!descriptor || !("value" in descriptor) || (descriptor.value !== undefined && !isOrdinaryLightArray(descriptor.value))) {
          return fallback("lights or renderer-owned batching require the full forward renderer");
        }
      }
    }
    if (this.projectedSpotImages) {
      const source = normalizeRendererInput(input, camera).source;
      if (collectRenderLights(source).some((light) => light.projectedImage !== undefined)) {
        if (this.drawingPathOptions.allowFallback) return fallback("projected spot images require the full forward renderer");
        const issueViews = views?.map((view, index) => viewHistoryId(view.id ?? index)) ?? ["single"];
        for (const viewId of issueViews) this.projectedSpotImages.onUnsupported({ reason: "drawing-path-unsupported",
          message: "The selected drawing path cannot apply projected spot images and forward fallback is disabled; the frame was stopped.",
          viewId, frameIndex: this.authoredFrameId });
        throw new RenderDeviceError("Projected spot images require the forward renderer", "PROJECTED_SPOT_DRAWING_PATH_UNSUPPORTED");
      }
    }
    if (this.photometricProfiles) {
      const source = normalizeRendererInput(input, camera).source;
      if (collectRenderLights(source).some((light) => light.photometricProfile !== undefined)) {
        if (this.drawingPathOptions.allowFallback) return fallback("photometric profiles require the full forward renderer");
        const issueViews = views?.map((view, index) => viewHistoryId(view.id ?? index)) ?? ["single"];
        for (const viewId of issueViews) this.photometricProfiles.onUnsupported({ reason: "drawing-path-unsupported",
          message: "The selected drawing path cannot apply photometric profiles and forward fallback is disabled; the frame was stopped.",
          viewId, frameIndex: this.authoredFrameId });
        throw new RenderDeviceError("Photometric profiles require the forward renderer", "PHOTOMETRIC_DRAWING_PATH_UNSUPPORTED");
      }
    }
    const native = this.device as RenderDevice & {
      readonly nativeGpuDevice?: unknown;
      readonly generation?: number;
      readonly depthConvention?: DepthConvention;
      getNativeRenderSurface?(target: RenderTarget | null): { readonly view: unknown; readonly width: number; readonly height: number; readonly format: string; readonly generation: number; readonly sampleCount: number };
      getNativeDeferredSurface?(target: RenderTarget): NativeDeferredAttachments & { readonly generation: number };
      markNativeRenderSurfaceWritten?(target: RenderTarget | null): void;
      hasNativeSurfaceViewOverride?(target: RenderTarget | null): boolean;
    };
    if (native.generation !== undefined && this.nativeDrawingPipeline && native.generation !== this.nativeDrawingPipeline.generation) this.disposeNativeDrawingPipeline();
    if (this.device.kind !== "webgpu" || !native.nativeGpuDevice || !native.getNativeRenderSurface || !native.markNativeRenderSurfaceWritten || !native.hasNativeSurfaceViewOverride) return fallback("a native WebGPU device and frame surface are required");
    if (views) return fallback("multiple views require the full forward renderer");
    if (isRendererInput(input)) {
      const ops = input.loadOps;
      if (input.sorting || (ops && (requested === "deferred" || ops.clearColor !== undefined ||
          [ops.color, ops.depth, ops.stencil].some(op => op !== undefined && op !== "clear")))) {
        return fallback("view sorting or load operations require forward rendering");
      }
      if (input.viewport || input.scissor) {
        // Full attachment clears have identical raster state to an omitted view.
        const output = input.target ?? collectRenderTarget(input.source);
        const full = (rect?: RendererRect) => !rect || (rect.x === 0 && rect.y === 0 &&
          rect.width === (output?.width ?? this.width) && rect.height === (output?.height ?? this.height));
        if (requested === "deferred" || !full(input.viewport) || !full(input.scissor)) {
          return fallback("viewport or scissor requires the full forward renderer");
        }
      }
    }
    const normalized = normalizeRendererInput(input, camera);
    const source = normalized.source;
    if (!(source instanceof Scene) && !isIterable(source) && ADVANCED_LIGHTING_PREPARE_FRAME in source) return fallback("advanced lighting requires the full forward renderer");
    if (!(source instanceof Scene) && !isIterable(source)) {
      for (const key of ["globalClipping", "materialClippingFor"] as const) {
        if (!(key in source)) continue;
        const descriptor = Object.getOwnPropertyDescriptor(source, key);
        if (!descriptor || !("value" in descriptor) || descriptor.value != null) return fallback("clipping requires the full forward renderer");
      }
    }
    // Splats and volumes are composited by the ordinary graph after the opaque pass, so on the HDR-backed native
    // route below they follow the native opaque pass. A getter-backed list is left for the forward route to consume
    // once: the lean native-only route (no HDR graph) has no compositor for them.
    const splatOrVolume = (key: "gaussianSplats" | "scalarVolumes"): "none" | "values" | "getter" => {
      if (source instanceof Scene || isIterable(source) || !(key in source)) return "none";
      const descriptor = Object.getOwnPropertyDescriptor(source, key);
      if (!descriptor || !("value" in descriptor)) return "getter";
      return descriptor.value == null || (Array.isArray(descriptor.value) && descriptor.value.length === 0) ? "none" : Array.isArray(descriptor.value) ? "values" : "getter";
    };
    const splatState = splatOrVolume("gaussianSplats"), volumeState = splatOrVolume("scalarVolumes");
    if (splatState === "getter") return fallback("Gaussian splats require the full forward renderer");
    if (volumeState === "getter") return fallback("Scalar volumes require the full forward renderer");
    // HDR-backed native frames use the ordinary graph and its ordered
    // contributor hooks; physical admission runs on the collected items.
    // Getter-backed inputs stay on the existing fallback without speculative reads.
    const post = !(source instanceof Scene) && !isIterable(source) ? Object.getOwnPropertyDescriptor(source, "postprocess") : undefined;
    const hasPostProperty = !(source instanceof Scene) && !isIterable(source) && "postprocess" in source;
    const knownPost = !hasPostProperty || (post && "value" in post);
    if ((requested === "deferred" || requested === "meshlet" || requested === "visibility") && typeof native.getNativeDeferredSurface === "function" && knownPost &&
        ((post && "value" in post && post.value) || qrCoreOutputOn(rendererQrFlags(this.device)))) {
      return { input, diagnostics: forward, deferredInFrame: true };
    }
    if (splatState !== "none") return fallback("Gaussian splats require the HDR native route (postprocessing or core output)");
    if (volumeState !== "none") return fallback("Scalar volumes require the HDR native route (postprocessing or core output)");
    if (this.activePrd07Operation) return fallback("app-managed VFX requires the full forward renderer");
    if (qrCoreOutputOn(rendererQrFlags(this.device)) || qrGeneratedProgramsOn(rendererQrFlags(this.device))) return fallback("the configured output or generated shader route requires the full forward renderer");
    if (frameContributors(rendererQrFlags(this.device)).length) return fallback("active frame contributors require the full forward renderer");
    const explicitTarget = collectRenderTarget(source);
    const shadow = collectRendererShadowOptions(source);
    if (collectPostprocess(source)) return fallback("postprocessing requires the full forward renderer");
    if (collectForwardShadowMap(source) || (shadow && shadow.enabled !== false)) return fallback("shadows require the full forward renderer");
    const multisampledMeshlet = requested === "meshlet" && explicitTarget?.sampleCount === 4 && explicitTarget.colorTexture.format === "rgba16f";
    if (explicitTarget && (requested === "deferred" || typeof native.getNativeDeferredSurface !== "function" ||
        (!multisampledMeshlet && (explicitTarget.sampleCount ?? 1) !== 1) || explicitTarget.depthOnly || (explicitTarget.colorTextures?.length ?? 1) !== 1 ||
        (explicitTarget.dimension ?? "2d") !== "2d" || !["rgba16f", "rgba32f"].includes(explicitTarget.colorTexture.format))) {
      return fallback("offscreen native drawing requires compatible HDR color and depth attachments");
    }
    if (collectEnvironmentBackground(source) || collectEnvironmentFog(source) || (!(source instanceof Scene) && !isIterable(source) && source.environmentLighting)) return fallback("the environment requires the full forward renderer");
    const sourceOptions = !(source instanceof Scene) && !isIterable(source) ? source : undefined;
    const opaqueNative = requested === "meshlet" || requested === "visibility";
    if (!opaqueNative && sourceOptions && (sourceOptions.collectedLights !== undefined || sourceOptions.staticBatching || sourceOptions.staticMeshConsolidation)) return fallback("lights or renderer-owned batching require the full forward renderer");
    const hasLightField = opaqueNative && sourceOptions !== undefined && "collectedLights" in sourceOptions;
    const lightField = hasLightField ? Object.getOwnPropertyDescriptor(sourceOptions, "collectedLights") : undefined;
    if (hasLightField && (!lightField || !("value" in lightField) || !lightField.enumerable)) return fallback("lights or renderer-owned batching require the full forward renderer");
    const lights = lightField?.value as Iterable<CollectedLight> | undefined;
    // An explicit empty array suppresses the forward renderer's default light
    // rig. Do not consume other iterables here: a fallback may need a one-shot
    // collection, and nonempty lighting is not represented by this path.
    if (lights !== undefined && (!isOrdinaryLightArray(lights) || lights.length !== 0)) return fallback("lights or renderer-owned batching require the full forward renderer");
    const batching = opaqueNative ? sourceOptions?.staticBatching : undefined;
    if (opaqueNative && (sourceOptions?.staticMeshConsolidation || (batching && batching !== true))) return fallback("lights or renderer-owned batching require the full forward renderer");
    if (sceneFromSource(source)?.collectLights().length) return fallback("scene lights require the full forward renderer");
    if (native.depthConvention?.mode && native.depthConvention.mode !== "standard") return fallback("nonstandard depth requires the full forward renderer");

    // Snapshot before inspecting items: a later fallback must retain one-shot sources.
    const snapshot = { ...snapshotRendererSource(source), cameraPolicy: collectCameraPolicy(source) };
    const fallbackInput = isRendererInput(input) ? { ...input, source: snapshot } : snapshot;
    const lightsUnchanged = (): boolean => {
      if (!opaqueNative || !sourceOptions) return true;
      if (("collectedLights" in sourceOptions) !== hasLightField) return false;
      if (!hasLightField) return true;
      const current = Object.getOwnPropertyDescriptor(sourceOptions, "collectedLights");
      return !!current && "value" in current && current.value === lights &&
        (lights === undefined || (isOrdinaryLightArray(lights) && lights.length === 0));
    };
    refreshFallbackLights = () => {
      if (lightsUnchanged()) return undefined;
      const current = { ...snapshot, collectedLights: sourceOptions?.collectedLights };
      return isRendererInput(input) ? { ...input, source: current } : current;
    };
    if (!lightsUnchanged()) return fallback("lights or renderer-owned batching require the full forward renderer", fallbackInput);
    const explicit = snapshot.renderItems ? [...snapshot.renderItems] : [];
    // Root frames request automatic batching even when there is only one
    // explicit draw. No batch can form in that case; leave the fallback source
    // unchanged and collect the native attempt without the optimization.
    if (batching && (snapshot.scene || explicit.length > 1)) return fallback("lights or renderer-owned batching require the full forward renderer", fallbackInput);
    const nativeSource = batching ? { ...snapshot, staticBatching: false } : snapshot;
    if (explicit.some((item) => item.modelViewProjectionMatrix || item.normalMatrix)) return fallback("authored model-view-projection or normal matrices require the full forward renderer", fallbackInput);
    sceneFromSource(snapshot)?.updateWorldTransforms();
    const target = collectRenderTarget(snapshot) ?? null;
    if (target !== (explicitTarget ?? null)) return fallback("offscreen target changed during collection", fallbackInput);
    validateExplicitRenderTarget(target ?? undefined);
    const width = target?.width ?? this.width, height = target?.height ?? this.height;
    const policy = collectCameraPolicy(snapshot);
    let resolved = resolveCamera(snapshot, normalized.camera, { width, height }, {
      allowSceneCamera: !(normalized.camera === undefined && (policy === "identity" || hasExplicitAutoFrameCameraPolicy(snapshot)))
    });
    if (!resolved && policy === "require") throw new RenderDeviceError("RenderSource requires an explicit camera but none was supplied or found in the scene.", "CAMERA_REQUIRED");
    resolved = this.assertSupportedCameraDepth(resolved);
    const collection = collectRenderItemsWithDiagnostics(nativeSource, resolved?.viewProjectionMatrix, resolved?.camera, false, resolved?.layerMask, this, undefined, rendererQrFlags(this.device), this.device);
    if (collection.items.some(itemMayClip)) return fallback("clipping requires the full forward renderer", fallbackInput);
    if (collection.items.some((item) => hasNegativeHandedness(toMat4(item.modelMatrix ?? identityMat4(), "modelMatrix", item.label)))) return fallback("reflected object winding requires the full forward renderer", fallbackInput);
    if (!resolved && policy === "auto-frame") resolved = createAutoFrameCamera(snapshot, collection.items, width, height);
    let scene: NativeDrawingScene;
    try {
      // These matrices were synthesized by collection. Authored overrides were
      // rejected above, and the native adapter derives both from modelMatrix.
      const ordered = sortForwardRenderItems(collection.items, collectSourceCameraPosition(snapshot) ?? resolved?.cameraPosition);
      scene = this.nativeDrawingPipelines!.nativeDrawingSceneFromRenderItems(ordered.map(({ normalMatrix: _normal, modelViewProjectionMatrix: _mvp, ...item }) => item));
    } catch (error) {
      if (error instanceof RenderDeviceError && error.code === "NATIVE_DRAW_INVALID_INPUT") return fallback(error.message, fallbackInput);
      throw error;
    }
    if (!lightsUnchanged()) return fallback("lights or renderer-owned batching require the full forward renderer", fallbackInput);
    if (opaqueNative && sceneFromSource(source)?.collectLights().length) return fallback("scene lights require the full forward renderer", fallbackInput);
    if (!target) this.ensureWebGPUCanvasSrgb();
    this.device.setRenderTarget(target);
    this.beginRendererDeviceFrame(width, height);
    let submission: NativeDrawingDiagnostics | undefined;
    let incompatible: string | undefined;
    try {
      let surface: ReturnType<NonNullable<typeof native.getNativeRenderSurface>>;
      let deferredAttachments: NativeDeferredAttachments | undefined;
      try {
        if (target) {
          // Offscreen color and depth must be updated by the same submission.
          // Explicit load operations were excluded before collecting geometry.
          const lease = native.getNativeDeferredSurface!(target);
          deferredAttachments = { ...lease, loadOp: "clear", clearColor: this.clearColor,
            submit: (commands, reads) => lease.submit(commands, reads) };
          surface = { view: lease.resolveView ?? lease.colorView, width: lease.width, height: lease.height, format: lease.colorFormat,
            sampleCount: lease.sampleCount, generation: lease.generation };
        } else surface = native.getNativeRenderSurface(null);
        if (native.hasNativeSurfaceViewOverride(target)) return fallback("a retained viewport or scissor requires the full forward renderer", fallbackInput);
        if (surface.width !== width || surface.height !== height || surface.sampleCount !== (multisampledMeshlet ? 4 : 1)) return fallback("native surface dimensions or sample count are incompatible", fallbackInput);
        const key = `${requested}:${surface.generation}:${surface.format}:${surface.width}x${surface.height}`;
        if (this.nativeDrawingPipeline?.key !== key) {
          this.disposeNativeDrawingPipeline();
          const options = { outputFormat: surface.format, allowFallback: false };
          const pipeline = requested === "deferred" ? new this.nativeDrawingPipelines!.DeferredPipeline(native.nativeGpuDevice, options)
            : requested === "meshlet" ? new this.nativeDrawingPipelines!.MeshletPipeline(native.nativeGpuDevice, options)
              : new this.nativeDrawingPipelines!.VisibilityBufferPipeline(native.nativeGpuDevice, options);
          this.nativeDrawingPipeline = { key, generation: surface.generation, pipeline };
        }
      } catch (error) {
        if (error instanceof RenderDeviceError && (error.code.startsWith("NATIVE_DRAW_") || error.code === "WEBGPU_SURFACE_UNAVAILABLE" || error.code === "WEBGPU_DEFERRED_SURFACE_UNAVAILABLE" || error.code === "WEBGPU_SURFACE_MULTISAMPLED")) return fallback(error.message, fallbackInput);
        throw error;
      }
      try {
        if (!lightsUnchanged()) return fallback("lights or renderer-owned batching require the full forward renderer", fallbackInput);
        submission = this.nativeDrawingPipeline!.pipeline.render({ scene, viewProjection: resolved?.viewProjectionMatrix ?? identityMat4(), surface, clearColor: this.clearColor,
          ...(deferredAttachments ? { deferredAttachments } : {}) });
      } catch (error) {
        // These capability errors are raised before queue submission by the
        // native pipelines. Other failures may occur after submission and must
        // propagate rather than replay the frame silently.
        if (error instanceof RenderDeviceError && (error.code === "NATIVE_DRAW_CAPABILITY_UNAVAILABLE" || error.code === "NATIVE_DRAW_INVALID_INPUT")) incompatible = error.message;
        else throw error;
      }
      if (submission && !deferredAttachments) native.markNativeRenderSurfaceWritten(target);
    } finally {
      try { this.device.endFrame(); } finally { this.finishProjectedSpotFrame(); }
    }
    if (incompatible) return fallback(incompatible, fallbackInput);
    const diagnostics = submission!;
    this.lastDrawingPath = diagnostics;
    this.markFrameSubmitted();
    const result = withRendererFrameDiagnostics({ ...this.device.getDiagnostics(), drawCalls: diagnostics.drawCalls, triangles: diagnostics.triangles, drawingPath: diagnostics }, collection.diagnostics);
    return { input: fallbackInput, diagnostics, rendered: result };
  }

  /**
   * Build the lobe texture arrays (LobeTexturePack.ts) of materials over the 16-unit budget inside the device frame,
   * before any pass encodes a draw. The plan comes from each material's bound textures alone.
   */
  private prepareLobeTexturePacks(items: readonly RenderItem[]): void {
    prepareLobeTexturePacks(this.device, items);
  }

  /** Keep unsupported native frames in this already-collected forward frame. */
  private deferredFrameFallback(reason: string): undefined {
    const requested = this.drawingPathOptions.mode === "meshlet" ? "meshlet" : this.drawingPathOptions.mode === "visibility" ? "visibility" : "deferred";
    if (!this.drawingPathOptions.allowFallback) {
      throw new RenderDeviceError(`Renderer ${requested} path cannot render this frame: ${reason}`, "NATIVE_DRAW_INCOMPATIBLE", { requested, reason });
    }
    this.lastDrawingPath = { requested, active: "forward", fallbackReason: reason };
    return undefined;
  }

  private makeBenchmarkMaskFrame(options: {
    readonly items: readonly RenderItem[];
    readonly viewProjection: Float32Array | readonly number[] | undefined;
    readonly layerMask: number | undefined;
    readonly cameraPosition: readonly [number, number, number] | undefined;
    readonly postprocess: RendererPostProcessOptions | undefined;
    readonly output: RenderTarget | undefined;
    readonly mergedIdentities: boolean;
    readonly hasExtraSceneGeometry: boolean;
    readonly hasSplats: boolean;
  }): RendererBenchmarkMaskFrame {
    const unsupported = (reason: string): RendererBenchmarkMaskFrame => ({ unsupported: reason });
    if (this.renderingViews || this.activeRasterViewport || options.output) return unsupported("multi-view, viewport and offscreen frames are unsupported");
    if (options.postprocess?.temporal) return unsupported("temporal frames are unsupported");
    if (options.mergedIdentities || options.hasSplats || options.hasExtraSceneGeometry) return unsupported("merged objects or additional contributor geometry are unsupported");
    if (!options.viewProjection || options.viewProjection.length !== 16 || !Array.from(options.viewProjection).every(Number.isFinite)) return unsupported("a finite submitted camera matrix is required");
    const split = splitForwardItems(options.items, options.cameraPosition);
    if (split.transmission.length || split.transparent.length || options.items.some(item => item.instanceTransforms || item.instanceAttributes?.length || (item.instanceCount !== undefined && item.instanceCount !== 1))) return unsupported("transparent, transmissive and instanced draws are unsupported");
    if (options.items.some(item => item.onBeforeRender)) return unsupported("per-draw callbacks are unsupported");
    const vp = toMat4(options.viewProjection, "viewProjection");
    for (const item of options.items) {
      const expected = multiplyMat4(vp, toMat4(item.modelMatrix ?? identityMat4(), "modelMatrix", item.label));
      // Projected items carry the camera product as Float32 (multiplyMat4ToFloat32), so the camera's own product
      // matches either exactly or as its float32 rounding; anything else is a custom per-item projection.
      if (item.modelViewProjectionMatrix && (item.modelViewProjectionMatrix.length !== 16 || !Array.from(item.modelViewProjectionMatrix).every((value, index) => value === expected[index] || value === Math.fround(expected[index]!)))) {
        return unsupported("custom per-item projection matrices are unsupported");
      }
    }
    const matrix = Object.freeze(Array.from(options.viewProjection));
    const items = sortForwardRenderItems(split.opaque, options.cameraPosition).map(item => {
      const copy = { ...item } as RenderItem;
      for (const key of ["modelMatrix", "geometryMatrix", "normalMatrix", "modelViewProjectionMatrix"] as const) {
        const value = item[key];
        if (value) Object.assign(copy, { [key]: Object.freeze(Array.from(value)) });
      }
      if (item.drawRange) Object.assign(copy, { drawRange: Object.freeze({ ...item.drawRange }) });
      return Object.freeze(copy);
    });
    return { items: Object.freeze(items), viewProjectionMatrix: matrix, ...(options.layerMask !== undefined ? { layerMask: options.layerMask } : {}) };
  }

  private directTransmissionPrepass(target: RenderTarget, shared: ForwardPassOptions, background: EnvironmentBackgroundOptions | undefined, viewProjection: Float32Array | readonly number[] | undefined, reads: readonly string[]): RenderPass {
    const clear = this.directLinearClearValid ? this.outputClearColor ?? this.clearColor : this.clearColor;
    const name = "prd04.direct-linear-opaque";
    const opaque = new ForwardPass({ ...shared, outputColorSpace: "linear", inputColorResource: undefined,
      onPendingProgramDraw: shared.onPendingProgramDraw && (draw => shared.onPendingProgramDraw!({ ...draw, pass: name })) });
    const sky = background ? new EnvironmentBackgroundPass({ ...background, outputColorSpace: "linear",
      inverseViewProjectionMatrix: background.inverseViewProjectionMatrix ?? invertMat4(toMat4(standardViewProjection(viewProjection ?? identityMat4(), this.device.getDepthConvention?.()), "viewProjection")), shaderLibrary: this.shaderLibrary }) : undefined;
    const prepass: RenderPass = { name, reads, writes: [name], execute: context => {
      if (!this.directTransmissionReplaySafe(shared.items, rendererQrFlags(this.device))) {
        throw new RenderDeviceError("Direct transmission replay state changed before the prepass", "TRANSMISSION_REPLAY_UNSUPPORTED");
      }
      const previous = this.device.getRenderTarget?.();
      if (previous === undefined) throw new RenderDeviceError("Direct transmission requires target state restoration", "TRANSMISSION_TARGET_STATE_UNAVAILABLE");
      try {
        this.device.setRenderTarget(target);
        this.device.clear([clear[0], clear[1], clear[2], this.clearColor[3]]);
        sky?.execute(context);
        this.device.drawXRDepthOcclusion?.();
        opaque.execute(context);
      } finally { this.device.setRenderTarget(previous); }
    } };
    const preflight = forwardProgramPreflights.get(opaque);
    if (preflight) forwardProgramPreflights.set(prepass, preflight);
    return prepass;
  }

  private directTransmissionReplaySafe(items: readonly RenderItem[], flags: QrFlags): boolean {
    return isTrustedDefaultShaderLibrary(this.shaderLibrary) && forwardDrawReplaySafe(items, flags);
  }

  private assertTrustedTransmissionFlags(items: readonly RenderItem[], flags: QrFlags): void {
    // A stateful `on` callback could report transmission disabled to the
    // preflight and enabled to material selection a moment later.
    if (!isTrustedQrFlags(flags) && items.some(itemReportsTransmissionLobe)) {
      throw new RenderDeviceError("Transmission requires stable renderer feature flags", "TRANSMISSION_FLAGS_UNTRUSTED");
    }
  }

  private checkedDirectReplayPass(pass: RenderPass, items: readonly RenderItem[]): RenderPass {
    const checked: RenderPass = { name: pass.name, reads: pass.reads, writes: pass.writes, allowReadWriteHazards: pass.allowReadWriteHazards,
      execute: context => {
        if (!this.directTransmissionReplaySafe(items, rendererQrFlags(this.device))) {
          throw new RenderDeviceError("Direct transmission replay state changed before the final draw", "TRANSMISSION_REPLAY_UNSUPPORTED");
        }
        pass.execute(context);
      } };
    const preflight = forwardProgramPreflights.get(pass);
    if (preflight) forwardProgramPreflights.set(checked, preflight);
    return checked;
  }

  private bindTransmissionPassTarget(pass: RenderPass, target: RenderTarget, blackboard: Map<string, unknown>): RenderPass {
    if (!isTrustedTransmissionCapturePass(pass)) throw new RenderDeviceError("Direct transmission cannot replay an untrusted contributor pass", "TRANSMISSION_REPLAY_UNSUPPORTED");
    return { name: pass.name, reads: pass.reads, writes: pass.writes, execute: context => {
      const previous = this.device.getRenderTarget?.();
      if (previous === undefined) throw new RenderDeviceError("Direct transmission requires target state restoration", "TRANSMISSION_TARGET_STATE_UNAVAILABLE");
      const previousTarget = blackboard.get(PRD01_FORWARD_TARGET), previousSpace = blackboard.get("prd01.outputColorSpace");
      const hadTarget = blackboard.has(PRD01_FORWARD_TARGET), hadSpace = blackboard.has("prd01.outputColorSpace");
      try {
        blackboard.set(PRD01_FORWARD_TARGET, target);
        blackboard.set("prd01.outputColorSpace", "linear");
        this.device.setRenderTarget(target);
        pass.execute(context);
      } finally {
        try { this.device.setRenderTarget(previous); } finally {
          if (hadTarget) blackboard.set(PRD01_FORWARD_TARGET, previousTarget); else blackboard.delete(PRD01_FORWARD_TARGET);
          if (hadSpace) blackboard.set("prd01.outputColorSpace", previousSpace); else blackboard.delete("prd01.outputColorSpace");
        }
      }
    } };
  }

  private deferredOpaquePass(options: {
    readonly forward: ForwardPass;
    /**
     * Builds the forward pass for a subset of `items`, with every other option of `forward`. With it the frame is
     * hybrid: items the native G-buffer cannot express (any material lobe or map other than factor-only
     * sheen/emissive-strength/iridescence, non-physical or custom materials, textures, deformation, instancing,
     * clipping, custom matrices, advanced lighting, translucency) draw with their forward programs into the same
     * colour and depth attachments right after the native resolve, and the frame stays on the native path.
     */
    readonly forwardFor?: (items: readonly RenderItem[]) => ForwardPass;
    readonly items: readonly RenderItem[];
    readonly target: RenderTarget | undefined;
    readonly postprocess: RendererPostProcessOptions | undefined;
    readonly qrOutput: boolean;
    readonly frameContext: FrameContributorContext;
    readonly lights: readonly CollectedLight[];
    readonly environment: EnvironmentLightingOptions | undefined;
    readonly fog: ForwardEnvironmentFogOptions | false | undefined;
    readonly shadow: ForwardShadowMapOptions | undefined;
    readonly background: EnvironmentBackgroundOptions | undefined;
    readonly cameraPosition: readonly [number, number, number] | undefined;
    readonly viewProjection: Float32Array | readonly number[] | undefined;
  }): RenderPass | undefined {
    const { forward, forwardFor, items, target, postprocess, qrOutput, frameContext, lights, environment, fog, shadow, background, cameraPosition, viewProjection } = options;
    prd07RendererContextSnapshot(frameContext);
    const native = this.device as RenderDevice & {
      readonly nativeGpuDevice?: unknown;
      readonly generation?: number;
      readonly depthConvention?: DepthConvention;
      getNativeDeferredSurface?(target: RenderTarget): NativeDeferredAttachments & { readonly generation: number };
      getNativeDeferredProbe?(texture: Texture): DeferredProbeLease;
      hasNativeSurfaceViewOverride?(target: RenderTarget | null): boolean;
    };
    if (!native.nativeGpuDevice || !native.getNativeDeferredSurface || !native.getNativeDeferredProbe || !native.hasNativeSurfaceViewOverride) return this.deferredFrameFallback("deferred borrowed attachments and probe support are unavailable");
    if (!target || (!postprocess && !qrOutput) || target.width !== this.width || target.height !== this.height || (target.colorTexture.format !== "rgba16f" && target.colorTexture.format !== "rgba32f") || (target.sampleCount !== 1 && target.sampleCount !== 4)) return this.deferredFrameFallback("a full-size HDR target with one or four samples is required");
    if (this.drawingPathOptions.mode === "visibility" && target.sampleCount !== 1) return this.deferredFrameFallback("physical visibility requires a single-sample rgba16f target");
    if (native.depthConvention?.mode && native.depthConvention.mode !== "standard") return this.deferredFrameFallback("nonstandard depth requires the full forward renderer");
    // TAA / motion blur: renderer-owned object motion is drawn by TemporalHistory.prepare in its own pass before
    // this one, and this pass rasterizes with the jittered `viewProjection` and writes the shared scene depth the
    // resolve reprojects from, so a temporal frame keeps the native path. A borrowed velocity MRT (written by the
    // forward programs' extra attachment) is the one input this G-buffer pass cannot produce.
    if (postprocess?.temporal && (postprocess.temporal.velocityMrtWritable || postprocess.temporal.velocity)) return this.deferredFrameFallback("a borrowed velocity MRT requires the full forward renderer");
    if (postprocess?.execution === "cpu-deterministic") return this.deferredFrameFallback("CPU postprocessing requires the full forward renderer");
    if (fog || shadow || background) return this.deferredFrameFallback("fog, shadows or an environment background require the full forward renderer");
    if (!cameraPosition || !viewProjection || !cameraPosition.every(Number.isFinite)) return this.deferredFrameFallback("a finite resolved camera is required");
    if (lights.length > 1 || lights.some(light => light.kind !== "directional")) return this.deferredFrameFallback("the deferred physical path supports at most one directional light");
    const probe = environment?.environmentProbe;
    if (!probe || probe.sh9?.length !== 27) return this.deferredFrameFallback("a resolved global PRD-02 environment probe is required");
    if (environment?.proceduralMap || !items.length) return this.deferredFrameFallback("procedural environments and empty frames require the full forward renderer");
    const pipeline = postprocess?.pipeline && typeof postprocess.pipeline === "object" ? postprocess.pipeline as { readonly alphaMode?: unknown; readonly backgroundCoverage?: unknown } : undefined;
    if (this.outputOptions.backgroundCoverage || (this.outputOptions.alphaMode && this.outputOptions.alphaMode !== "opaque") || pipeline?.backgroundCoverage || (pipeline?.alphaMode !== undefined && pipeline.alphaMode !== "opaque")) return this.deferredFrameFallback("background coverage or preserved alpha requires the full forward renderer");
    const flags = rendererQrFlags(this.device);
    let wetness: WetnessUniformStateLike | undefined;
    if (flags.on("A3D_QR_VFX")) {
      // Read the authenticated view packet before choosing the native opaque
      // path. Without puddle noise the wetness response is uniform for each
      // material, so it is applied to the native materials below. The G-buffer
      // has no noise input; a supplied noise texture keeps the forward route.
      const state = readRegisteredPrd07WetnessState(frameContext);
      if (state.wetness > 0 || state.rainRipples > 0 || state.snowCover > 0) {
        if (state.puddleNoise !== null) return this.deferredFrameFallback("PRD-07 puddle-noise textures require the full forward renderer");
        wetness = state;
      }
    }
    const tier = this.liveQualityTier()?.settings ?? QUALITY_TIERS.high;
    const materialContext = { flags, tier };
    const selectedFeatures = shaderFeaturesFor(flags), selectedLobes = materialLobes(flags);
    let indirectFraction: boolean | undefined;
    const vp = Array.from(viewProjection) as Mat4;
    // Submitted matrices are usually Float32Array products of the same model and view-projection, so an exact
    // comparison against the float64 recomputation rejected every translated object. Accept agreement within
    // float32 rounding of the accumulated product (relative 2^-16 of the row's magnitude); an authored custom
    // matrix differs by far more and still takes the forward renderer.
    const sameMatrix = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((value, index) => {
      const expected = b[index]!;
      return value === expected || Math.abs(value - expected) <= 2 ** -16 * Math.max(1, Math.abs(expected), Math.abs(value));
    });
    // Classify each item: the native G-buffer draws what it can express exactly; with `forwardFor` every other item
    // draws forward into the same attachments after the resolve. Without `forwardFor` the first inexpressible item
    // keeps the whole frame forward, as before.
    const nativeItems: RenderItem[] = [];
    const forwardItems: RenderItem[] = [];
    let firstForwardReason: string | undefined;
    const toForward = (item: RenderItem, reason: string): void => {
      forwardItems.push(item);
      firstForwardReason ??= reason;
    };
    for (const item of items) {
      const reason = ((): string | undefined => {
        if (itemHasActiveClipping(item)) return "clipping requires the full forward renderer";
        if (Symbol.for("@aura3d/rendering/advanced-lighting-bindings") in item) return "advanced lighting requires the full forward renderer";
        const material = item.material;
        if (material && "baseMaterial" in material && !(material instanceof MaterialInstance)) return "foreign material wrappers require the full forward renderer";
        const base = material instanceof MaterialInstance ? material.baseMaterial : material;
        if (!material || !base || base.shaderKey !== "aura3d/pbr-direct" || !materialRoutesToGeneratedProgram(base, { core: qrCoreGeneratorOn(flags), lobes: qrMaterialsLobeProgramsOn(flags) }, materialContext)) return "each item needs the generated physical material";
        if (prd02ItemProbeBindings(item) || prd02ItemIrradianceBindings(item)) return "local probes or irradiance volumes require the full forward renderer";
        const model = toMat4(item.modelMatrix ?? identityMat4(), "modelMatrix", item.label);
        if ((item.normalMatrix && !sameMatrix(item.normalMatrix, normalMatrixFromModel(model))) || (item.modelViewProjectionMatrix && !sameMatrix(item.modelViewProjectionMatrix, multiplyMat4(vp, model)))) return "custom per-item matrices require the full forward renderer";
        const materialFeatures = base.programFeatures(materialContext);
        const selected = { ...materialFeatures.features, ...selectShaderFeatureBits({ item, pass: "forward", tier, flags, frameContext }) };
        const admission = this.nativeDrawingPipelines!.admitNativeDeferredFeatures(selected, selectedFeatures, materialFeatures.extensions, selectedLobes);
        if (admission.reason || !admission.ibl) return admission.reason ?? "the physical probe feature is unavailable";
        if ((admission.wetness === true) !== (wetness !== undefined)) return "mixed PRD-07 wetness variants require the full forward renderer";
        if (indirectFraction !== undefined && indirectFraction !== admission.indirectFraction) return "mixed indirect-fraction variants require the full forward renderer";
        try {
          this.nativeDrawingPipelines!.nativeDrawingSceneFromRenderItems([stripSubmittedMatrices(item)], { physicalModel: "generated-metallic-roughness" });
        } catch (error) {
          if (error instanceof RenderDeviceError && error.code === "NATIVE_DRAW_INVALID_INPUT") return error.message;
          throw error;
        }
        indirectFraction = admission.indirectFraction;
        return undefined;
      })();
      if (reason === undefined) nativeItems.push(item);
      else if (!forwardFor) return this.deferredFrameFallback(reason);
      else toForward(item, reason);
    }
    if (!nativeItems.length) return this.deferredFrameFallback(firstForwardReason ?? "procedural environments and empty frames require the full forward renderer");
    // Forward items draw after every native item. That is exact for opaque depth-writing draws; an order-sensitive
    // forward draw (blended, or not writing depth) must not be overtaken by a native item the author ordered after
    // it, so such native items join the forward set and keep their relative order there.
    const orderOf = (item: RenderItem): number => item.renderOrder ?? 0;
    const orderSensitive = (item: RenderItem): boolean => {
      const material = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
      const state = material?.renderState;
      return !state || state.blend || (state.blendMode !== undefined && state.blendMode !== "opaque") || !state.depthWrite || !state.depthTest;
    };
    const earliestSensitive = Math.min(...forwardItems.filter(orderSensitive).map(orderOf));
    if (Number.isFinite(earliestSensitive)) {
      for (let index = nativeItems.length - 1; index >= 0; index--) {
        if (orderOf(nativeItems[index]!) > earliestSensitive) toForward(nativeItems.splice(index, 1)[0]!, "renderOrder after an order-sensitive forward draw");
      }
      if (!nativeItems.length) return this.deferredFrameFallback("every opaque item is ordered after an order-sensitive forward draw");
    }
    const forwardSet = new Set(forwardItems);
    const hybrid = forwardItems.length ? forwardFor!(items.filter(item => forwardSet.has(item))) : undefined;
    if (indirectFraction && target.colorTexture.format !== "rgba16f") return this.deferredFrameFallback("the indirect-fraction tag requires rgba16f");
    let scene: NativeDrawingScene;
    try {
      const ordered = sortForwardRenderItems(nativeItems, cameraPosition);
      scene = this.nativeDrawingPipelines!.nativeDrawingSceneFromRenderItems(ordered.map(stripSubmittedMatrices), { physicalModel: "generated-metallic-roughness" });
    } catch (error) {
      if (error instanceof RenderDeviceError && error.code === "NATIVE_DRAW_INVALID_INPUT") return this.deferredFrameFallback(error.message);
      throw error;
    }
    if (wetness) scene = deferredWetnessScene(scene, wetness);
    const firstMaterial = nativeItems[0]!.material!;
    const uniforms = new Map<string, UniformValue>();
    applyPrd02EnvironmentUniforms(environment, nativeItems[0]!, firstMaterial, uniforms);
    const directional = lights[0];
    const light = {
      direction: directional ? [-directional.direction[0], -directional.direction[1], -directional.direction[2]] as const : [0, 0, 1] as const,
      color: directional ? directional.color.map(value => value * directional.intensity) as [number, number, number] : [0, 0, 0] as const,
      ambient: [0, 0, 0] as const
    };
    const execute = (context: RenderPassContext): void => {
      prd07RendererContextSnapshot(frameContext);
      const previousTarget = this.device.getRenderTarget?.() ?? null;
      this.device.setRenderTarget(target);
      try {
        if (native.hasNativeSurfaceViewOverride!(target)) {
          this.deferredFrameFallback("a retained viewport or scissor requires the full forward renderer");
          forward.execute(context);
          return;
        }
        // Probe upload can submit work; acquire the single-use attachment lease
        // only after that upload and immediately before the native submission.
        const probeLease = native.getNativeDeferredProbe!(probe.specularCube);
        const physicalProbe = this.nativeDrawingPipelines!.deferredProbeFromUniforms(uniforms, probeLease);
        const attachments = native.getNativeDeferredSurface!(target);
        if (attachments.sampleCount !== 1 && attachments.sampleCount !== 4) throw new RenderDeviceError("Deferred target sample count is unsupported", "NATIVE_DRAW_CAPABILITY_UNAVAILABLE");
        const requested = this.drawingPathOptions.mode === "meshlet" ? "meshlet" : this.drawingPathOptions.mode === "visibility" ? "visibility" : "deferred";
        const key = `${requested}-shared:${attachments.generation}:${attachments.colorFormat}:${attachments.width}x${attachments.height}:${attachments.sampleCount}`;
        if (this.nativeDrawingPipeline?.key !== key) {
          this.disposeNativeDrawingPipeline();
          const pipeline = requested === "meshlet"
            ? new this.nativeDrawingPipelines!.MeshletPipeline(native.nativeGpuDevice, { outputFormat: attachments.colorFormat, allowFallback: false })
            : requested === "visibility"
              ? new this.nativeDrawingPipelines!.VisibilityBufferPipeline(native.nativeGpuDevice, { outputFormat: attachments.colorFormat, allowFallback: false })
              : new this.nativeDrawingPipelines!.DeferredPipeline(native.nativeGpuDevice, { outputFormat: attachments.colorFormat, sampleCount: attachments.sampleCount, allowFallback: false });
          this.nativeDrawingPipeline = { key, generation: attachments.generation, pipeline };
        }
        const surface = { view: attachments.resolveView ?? attachments.colorView, width: attachments.width, height: attachments.height };
        prd07RendererContextSnapshot(frameContext);
        const result = this.nativeDrawingPipeline!.pipeline.render({ scene, viewProjection: vp, surface, deferredAttachments: attachments,
          light, physical: { cameraPosition, probe: physicalProbe, indirectFraction, kullaConty: directMultiscatterModel(this.device) === "kulla-conty" } });
        if (hybrid) {
          // Same target, loaded colour and depth: the native submission cleared and wrote both.
          hybrid.execute(context);
          this.lastDrawingPath = { ...result, hybridForwardItems: forwardItems.length };
        } else {
          this.lastDrawingPath = result;
        }
      } catch (error) {
        if (error instanceof RenderDeviceError && (error.code === "NATIVE_DRAW_INVALID_INPUT" || error.code === "NATIVE_DRAW_CAPABILITY_UNAVAILABLE" || error.code === "WEBGPU_DEFERRED_SURFACE_UNAVAILABLE" || error.code === "WEBGPU_DEFERRED_PROBE_UNAVAILABLE" || error.code === "WEBGPU_FLOAT32_FILTERABLE_REQUIRED")) {
          this.deferredFrameFallback(error.message);
          forward.execute(context);
          return;
        }
        throw error;
      } finally {
        this.device.setRenderTarget(previousTarget);
      }
    };
    return { name: forward.name, reads: forward.reads, writes: forward.writes, execute };
  }

  /**
   * Contributor factories run while the interleaved graph is being built.
   * Recheck the complete opaque partition and its live inputs only after that
   * planning, so a contributor cannot make a prebuilt native scene stale.
   */
  private deferredInterleavedOpaquePass(
    options: Parameters<Renderer["deferredOpaquePass"]>[0],
    opaqueItems: readonly RenderItem[],
    transmissionItems: readonly RenderItem[] = []
  ): RenderPass {
    const { forward, items } = options;
    const opaque: RenderPass = { name: forward.name, reads: forward.reads, writes: forward.writes, execute: context => {
      prd07RendererContextSnapshot(options.frameContext);
      // The native pass replaces the forward opaque pass, so it draws exactly that pass's partition. Promoted early
      // transparent draws in it go to the hybrid forward set; transmissive, renderOrder-interleaved and transparent
      // draws are drawn by the later phase passes as in a forward frame.
      void transmissionItems;
      (this.deferredOpaquePass({ ...options, items: opaqueItems }) ?? forward).execute(context);
    } };
    const preflight = forwardProgramPreflights.get(forward);
    if (preflight) forwardProgramPreflights.set(opaque, preflight);
    return opaque;
  }

  /** SC-01: viewport/scissor requested for the frame about to bind its main target; consumed by `clearAndApplyView`. */
  private pendingViewState: PendingViewState | null = null;
  private activeRasterViewport: RendererRect | null = null;
  private splatColorCompositor: GaussianSplatColorComposite | undefined;
  private batchSource: object | undefined;
  private readonly pendingPackedLoopReleases = new Set<() => void>();

  private finishPackedLoopFrame(frame: PackedLoopFrame | undefined): void {
    frame?.finish((release) => {
      this.pendingPackedLoopReleases.add(release);
      return () => this.pendingPackedLoopReleases.delete(release);
    });
  }

  private rasterViewportIsFull(): boolean {
    if (!this.device.hasDefaultOutputOverride || this.device.hasDefaultOutputOverride()) return false;
    const full = (rect: RendererRect | undefined): boolean => !rect ||
      (rect.x === 0 && rect.y === 0 && rect.width === this.width && rect.height === this.height);
    return full(this.pendingViewState?.viewport) && full(this.pendingViewState?.scissor);
  }

  private trackBatchSource(source: RenderSource | Iterable<RenderItem> | Scene): void {
    const next = source instanceof Scene || isIterable(source) ? undefined : source;
    if (next === this.batchSource) return;
    disposeBatchPlanCacheFor(this);
    this.batchSource = next;
  }

  private releaseBatchSource(): void {
    this.batchSource = undefined;
    disposeBatchPlanCacheFor(this);
  }

  private beginAuthoredFrame(input: RendererInput | RenderSource | Iterable<RenderItem> | Scene): PendingAuthoredFrame {
    this.splatColorCompositor?.beginFrame();
    const requested = isRendererInput(input) ? input.frameId : undefined;
    if (requested !== undefined && (!Number.isSafeInteger(requested) || requested < 0)) {
      throw new RenderDeviceError("Renderer frameId must be a non-negative safe integer.", "INVALID_FRAME_ID", { frameId: requested });
    }
    const frameId = requested ?? ++this.frameSerial;
    const prior = this.pendingAuthoredFrame;
    if (prior && (prior.id !== frameId || requested === undefined)) this.finishAuthoredFrame(prior);
    if (!this.pendingAuthoredFrame && requested !== undefined && this.hasAuthoredFrame
      && this.authoredFrameId === requested && this.lastFinishedExplicitFrame === requested) {
      throw new RenderDeviceError("An explicitly finished frame cannot be resumed", "TEMPORAL_FRAME_CLOSED");
    }
    const isNewFrame = !this.pendingAuthoredFrame;
    const frame = this.pendingAuthoredFrame ?? {
      id: frameId, explicit: requested !== undefined, generation: this.device.generation,
      views: new Map(), activeViewIds: new Set(), initialViewIds: new Set(this.viewTargets.keys()),
      completedPasses: 0, cancelled: false
    };
    this.pendingAuthoredFrame = frame;
    try {
    const native = this.nativePostTransactions();
    if (isNewFrame && native) withRendererPostAccess(this.device, this.viewScopeId, this.#nativePostOwner, "begin", frame.id, undefined, undefined,
      () => native.beginNativePostAuthoredFrame(this.viewScopeId, frame.id));
    // Name the cause when a frame starts on a lost context. The generic cancelled-frame error below
    // hid it, and callers match on CONTEXT_LOST to pause until the device is restored.
    if (this.device.contextLost && !this.disposed && !this.device.disposed) {
      throw new RenderDeviceError("Render context is lost", "CONTEXT_LOST");
    }
    this.assertAuthoredFrameCurrent(frame);
    if (!this.hasAuthoredFrame || frameId !== this.authoredFrameId) {
      let sample = typeof performance !== "undefined" ? performance.now() / 1000 : Date.now() / 1000;
      if (!Number.isFinite(sample)) sample = Date.now() / 1000;
      if (!Number.isFinite(sample)) throw new RenderDeviceError("Renderer frame clock must be finite", "INVALID_FRAME_TIME");
      this.authoredTimeSeconds = sample;
      this.hasAuthoredFrame = true;
    }
    this.authoredFrameId = frameId;
    if (requested !== undefined) this.frameSerial = Math.max(this.frameSerial, requested);
    return frame;
    } catch (error) {
      this.abortAuthoredFrame(frame);
      throw error;
    }
  }

  private completeAuthoredPass(frame: PendingAuthoredFrame): void {
    this.assertAuthoredFrameCurrent(frame);
    frame.completedPasses += 1;
    if (!frame.explicit) this.finishAuthoredFrame(frame);
  }

  private readonly recordPendingProgramDraw = (draw: PendingProgramDraw): void => {
    const frame = this.pendingAuthoredFrame;
    if (!frame || frame.cancelled) return;
    const report = frame.pendingProgramDraws ??= { count: 0, draws: [] };
    report.count += 1;
    if (report.draws.length < 32) report.draws.push({ ...draw, viewId: this.activeTemporalReportId });
  };

  private holdOutputOnPendingPrograms(priorMissCount = 0): boolean {
    const report = this.pendingAuthoredFrame?.pendingProgramDraws;
    if (!report || report.count === priorMissCount) return false;
    report.presentationHeld = true;
    return true;
  }

  private buildDirectPreflightSnapshot(
    items: readonly RenderItem[],
    lights: readonly CollectedLight[],
    environmentLighting: EnvironmentLightingOptions | undefined,
    environmentFog: ForwardEnvironmentFogOptions | false | undefined,
    shadowMap: ForwardShadowMapOptions | undefined,
    flags: ReturnType<typeof rendererQrFlags>,
    hasContactShadow: boolean,
    hasPhotometric: boolean,
    hasProjectedSpot: boolean,
    hasPrd07Fog: boolean
  ): DirectPreflightSnapshot | null {
    const cache = rendererProgramCache(this.device, flags);
    const cacheStats = cache.stats();
    if (cacheStats.pending > 0) return null;
    const tier: AuraQualityTier = this.qualityTierName ?? prd11LiveQualityTier(flags)?.tier ?? "high";
    const itemSnapshots: DirectPreflightItemSnapshot[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      const mat = item.material;
      if (
        !mat ||
        item.onBeforeRender ||
        item.onAfterRender ||
        item.gpuStreams ||
        item.morphTargets?.length ||
        item.instanceAttributes?.length ||
        item.inheritedClipping?.length ||
        item.globalClipping ||
        item.materialClipping ||
        item.bundleGroup ||
        (item as { readonly [ADVANCED_LIGHTING_BINDING]?: unknown })[ADVANCED_LIGHTING_BINDING] !== undefined
      ) {
        return null;
      }
      const base = mat instanceof MaterialInstance ? mat.baseMaterial : mat;
      itemSnapshots.push({
        material: mat,
        baseFeatureRevision: base.getFeatureRevision(),
        overrideFeatureRevision: mat instanceof MaterialInstance ? mat.getFeatureOverrideRevision() : 0,
        vertexFormat: item.geometry.vertexBuffer.format,
        topology: item.geometry.topology,
        useVertexColors: item.geometry.useVertexColors === true,
        hasInstancing: item.instanceTransforms !== undefined,
        hasInstanceColors: item.instanceColors !== undefined,
        hasSkinning: item.skinning !== undefined,
        skinningJoints: item.skinning?.jointCount ?? 0,
        receiveShadow: item.receiveShadow !== false,
        envCubeDimension: item.environmentCube?.texture?.dimension,
        sceneGuideChannel: item.sceneGuide?.channel,
        depthOutputPacking: item.depthOutput?.packing,
        depthOutputNear: item.depthOutput?.near,
        depthOutputFar: item.depthOutput?.far,
        depthOutputCutoff: item.depthOutput?.alphaCutoff,
        hasCameraFade: item.cameraFade !== undefined,
        hasLodFade: item.lodFade !== undefined,
        isWindLabel: item.label?.startsWith("prd10.wind:") === true,
        hasLocalProbes: prd02ItemProbeBindings(item) !== null,
        hasIrradiance: prd02ItemIrradianceBindings(item) !== null
      });
    }
    const lightKinds: string[] = [];
    const lightShadowFlags: number[] = [];
    for (let i = 0; i < lights.length; i += 1) {
      const light = lights[i]!;
      lightKinds.push(light.kind);
      lightShadowFlags.push((light.castsShadow ? 1 : 0) | ((light as { readonly localShadowSlot?: unknown }).localShadowSlot !== undefined ? 2 : 0));
    }
    return {
      cache,
      cacheCompiled: cacheStats.compiled,
      cacheFailed: cacheStats.failed,
      deviceGeneration: this.device.generation,
      flags,
      tier,
      shaderLibrary: this.shaderLibrary,
      shaderLibraryRevision: this.shaderLibrary.getRevision(),
      warmOutputSrgb: this.warmOutputSrgb,
      directTone: directOutputTone(this.device),
      depthMode: this.device.getDepthConvention?.()?.mode,
      featuresRef: shaderFeaturesFor(flags),
      lobesRef: materialLobes(flags),
      fogMode: forwardFogMode(environmentFog),
      hasProceduralEnv: environmentLighting?.proceduralMap !== undefined,
      envCubeDim: environmentLighting?.environmentCubeMapTexture?.texture?.dimension,
      hasEnv2D: environmentLighting?.environmentMapTexture?.texture !== undefined,
      prd02Ibl: prd02IblEnvironmentAvailable(environmentLighting),
      envSpecIntensity: environmentLighting?.environmentMapSpecularIntensity,
      hasShadowMap: shadowMap !== undefined,
      shadowCascades: shadowMap?.cascades?.length ?? 0,
      shadowZero: shadowMap !== undefined && shadowMap.strength === 0,
      hasLocalShadow: (shadowMap?.localShadows?.slots.size ?? 0) > 0,
      localShadowZero: shadowMap?.localShadows !== undefined && shadowMap.localShadows.strength === 0,
      localShadowVariance: shadowMap?.localShadows?.rawTexture?.texture?.format === "rgba16f",
      hasPointShadow: shadowMap?.pointLight !== undefined && shadowMap.pointLight.strength !== 0,
      hasSpotShadow: shadowMap?.spotLight !== undefined && shadowMap.spotLight.strength !== 0,
      hasShadowPcss: shadowMap?.pcss !== undefined,
      hasContactShadow,
      hasPhotometric,
      hasProjectedSpot,
      hasPrd07Fog,
      lightKinds,
      lightShadowFlags,
      items: itemSnapshots
    };
  }

  private matchesDirectPreflightSnapshot(prev: DirectPreflightSnapshot, next: DirectPreflightSnapshot): boolean {
    if (
      prev.cache !== next.cache ||
      prev.cacheCompiled !== next.cacheCompiled ||
      prev.cacheFailed !== next.cacheFailed ||
      prev.deviceGeneration !== next.deviceGeneration ||
      prev.flags !== next.flags ||
      prev.tier !== next.tier ||
      prev.shaderLibrary !== next.shaderLibrary ||
      prev.shaderLibraryRevision !== next.shaderLibraryRevision ||
      prev.warmOutputSrgb !== next.warmOutputSrgb ||
      prev.directTone !== next.directTone ||
      prev.depthMode !== next.depthMode ||
      prev.featuresRef !== next.featuresRef ||
      prev.lobesRef !== next.lobesRef ||
      prev.fogMode !== next.fogMode ||
      prev.hasProceduralEnv !== next.hasProceduralEnv ||
      prev.envCubeDim !== next.envCubeDim ||
      prev.hasEnv2D !== next.hasEnv2D ||
      prev.prd02Ibl !== next.prd02Ibl ||
      prev.envSpecIntensity !== next.envSpecIntensity ||
      prev.hasShadowMap !== next.hasShadowMap ||
      prev.shadowCascades !== next.shadowCascades ||
      prev.shadowZero !== next.shadowZero ||
      prev.hasLocalShadow !== next.hasLocalShadow ||
      prev.localShadowZero !== next.localShadowZero ||
      prev.localShadowVariance !== next.localShadowVariance ||
      prev.hasPointShadow !== next.hasPointShadow ||
      prev.hasSpotShadow !== next.hasSpotShadow ||
      prev.hasShadowPcss !== next.hasShadowPcss ||
      prev.hasContactShadow !== next.hasContactShadow ||
      prev.hasPhotometric !== next.hasPhotometric ||
      prev.hasProjectedSpot !== next.hasProjectedSpot ||
      prev.hasPrd07Fog !== next.hasPrd07Fog ||
      prev.lightKinds.length !== next.lightKinds.length ||
      prev.items.length !== next.items.length
    ) {
      return false;
    }
    for (let i = 0; i < prev.lightKinds.length; i += 1) {
      if (prev.lightKinds[i] !== next.lightKinds[i] || prev.lightShadowFlags[i] !== next.lightShadowFlags[i]) return false;
    }
    for (let i = 0; i < prev.items.length; i += 1) {
      const a = prev.items[i]!;
      const b = next.items[i]!;
      if (
        a.material !== b.material ||
        a.baseFeatureRevision !== b.baseFeatureRevision ||
        a.overrideFeatureRevision !== b.overrideFeatureRevision ||
        a.vertexFormat !== b.vertexFormat ||
        a.topology !== b.topology ||
        a.useVertexColors !== b.useVertexColors ||
        a.hasInstancing !== b.hasInstancing ||
        a.hasInstanceColors !== b.hasInstanceColors ||
        a.hasSkinning !== b.hasSkinning ||
        a.skinningJoints !== b.skinningJoints ||
        a.receiveShadow !== b.receiveShadow ||
        a.envCubeDimension !== b.envCubeDimension ||
        a.sceneGuideChannel !== b.sceneGuideChannel ||
        a.depthOutputPacking !== b.depthOutputPacking ||
        a.depthOutputNear !== b.depthOutputNear ||
        a.depthOutputFar !== b.depthOutputFar ||
        a.depthOutputCutoff !== b.depthOutputCutoff ||
        a.hasCameraFade !== b.hasCameraFade ||
        a.hasLodFade !== b.hasLodFade ||
        a.isWindLabel !== b.isWindLabel ||
        a.hasLocalProbes !== b.hasLocalProbes ||
        a.hasIrradiance !== b.hasIrradiance
      ) {
        return false;
      }
    }
    return true;
  }

  private matchesDirectPreflightLive(
    prev: DirectPreflightSnapshot,
    items: readonly RenderItem[],
    lights: readonly CollectedLight[],
    environmentLighting: EnvironmentLightingOptions | undefined,
    environmentFog: ForwardEnvironmentFogOptions | false | undefined,
    shadowMap: ForwardShadowMapOptions | undefined,
    flags: ReturnType<typeof rendererQrFlags>,
    hasContactShadow: boolean,
    hasPhotometric: boolean,
    hasProjectedSpot: boolean,
    hasPrd07Fog: boolean
  ): boolean {
    if (prev.lightKinds.length !== lights.length || prev.items.length !== items.length) return false;
    const cache = rendererProgramCache(this.device, flags);
    if (prev.cache !== cache) return false;
    const cacheStats = cache.stats();
    if (cacheStats.pending > 0 || prev.cacheCompiled !== cacheStats.compiled || prev.cacheFailed !== cacheStats.failed) return false;
    const tier: AuraQualityTier = this.qualityTierName ?? prd11LiveQualityTier(flags)?.tier ?? "high";
    if (
      prev.deviceGeneration !== this.device.generation ||
      prev.flags !== flags ||
      prev.tier !== tier ||
      prev.shaderLibrary !== this.shaderLibrary ||
      prev.shaderLibraryRevision !== this.shaderLibrary.getRevision() ||
      prev.warmOutputSrgb !== this.warmOutputSrgb ||
      prev.directTone !== directOutputTone(this.device) ||
      prev.depthMode !== this.device.getDepthConvention?.()?.mode ||
      prev.featuresRef !== shaderFeaturesFor(flags) ||
      prev.lobesRef !== materialLobes(flags) ||
      prev.fogMode !== forwardFogMode(environmentFog) ||
      prev.hasProceduralEnv !== (environmentLighting?.proceduralMap !== undefined) ||
      prev.envCubeDim !== environmentLighting?.environmentCubeMapTexture?.texture?.dimension ||
      prev.hasEnv2D !== (environmentLighting?.environmentMapTexture?.texture !== undefined) ||
      prev.prd02Ibl !== prd02IblEnvironmentAvailable(environmentLighting) ||
      prev.envSpecIntensity !== environmentLighting?.environmentMapSpecularIntensity ||
      prev.hasShadowMap !== (shadowMap !== undefined) ||
      prev.shadowCascades !== (shadowMap?.cascades?.length ?? 0) ||
      prev.shadowZero !== (shadowMap !== undefined && shadowMap.strength === 0) ||
      prev.hasLocalShadow !== ((shadowMap?.localShadows?.slots.size ?? 0) > 0) ||
      prev.localShadowZero !== (shadowMap?.localShadows !== undefined && shadowMap.localShadows.strength === 0) ||
      prev.localShadowVariance !== (shadowMap?.localShadows?.rawTexture?.texture?.format === "rgba16f") ||
      prev.hasPointShadow !== (shadowMap?.pointLight !== undefined && shadowMap.pointLight.strength !== 0) ||
      prev.hasSpotShadow !== (shadowMap?.spotLight !== undefined && shadowMap.spotLight.strength !== 0) ||
      prev.hasShadowPcss !== (shadowMap?.pcss !== undefined) ||
      prev.hasContactShadow !== hasContactShadow ||
      prev.hasPhotometric !== hasPhotometric ||
      prev.hasProjectedSpot !== hasProjectedSpot ||
      prev.hasPrd07Fog !== hasPrd07Fog
    ) {
      return false;
    }
    for (let i = 0; i < lights.length; i += 1) {
      const light = lights[i]!;
      const shadowFlag = (light.castsShadow ? 1 : 0) | ((light as { readonly localShadowSlot?: unknown }).localShadowSlot !== undefined ? 2 : 0);
      if (prev.lightKinds[i] !== light.kind || prev.lightShadowFlags[i] !== shadowFlag) return false;
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      const mat = item.material;
      if (
        !mat ||
        item.onBeforeRender ||
        item.onAfterRender ||
        item.gpuStreams ||
        item.morphTargets?.length ||
        item.instanceAttributes?.length ||
        item.inheritedClipping?.length ||
        item.globalClipping ||
        item.materialClipping ||
        item.bundleGroup ||
        (item as { readonly [ADVANCED_LIGHTING_BINDING]?: unknown })[ADVANCED_LIGHTING_BINDING] !== undefined
      ) {
        return false;
      }
      const a = prev.items[i]!;
      const base = mat instanceof MaterialInstance ? mat.baseMaterial : mat;
      const overrideRev = mat instanceof MaterialInstance ? mat.getFeatureOverrideRevision() : 0;
      if (
        a.material !== mat ||
        a.baseFeatureRevision !== base.getFeatureRevision() ||
        a.overrideFeatureRevision !== overrideRev ||
        a.vertexFormat !== item.geometry.vertexBuffer.format ||
        a.topology !== item.geometry.topology ||
        a.useVertexColors !== (item.geometry.useVertexColors === true) ||
        a.hasInstancing !== (item.instanceTransforms !== undefined) ||
        a.hasInstanceColors !== (item.instanceColors !== undefined) ||
        a.hasSkinning !== (item.skinning !== undefined) ||
        a.skinningJoints !== (item.skinning?.jointCount ?? 0) ||
        a.receiveShadow !== (item.receiveShadow !== false) ||
        a.envCubeDimension !== item.environmentCube?.texture?.dimension ||
        a.sceneGuideChannel !== item.sceneGuide?.channel ||
        a.depthOutputPacking !== item.depthOutput?.packing ||
        a.depthOutputNear !== item.depthOutput?.near ||
        a.depthOutputFar !== item.depthOutput?.far ||
        a.depthOutputCutoff !== item.depthOutput?.alphaCutoff ||
        a.hasCameraFade !== (item.cameraFade !== undefined) ||
        a.hasLodFade !== (item.lodFade !== undefined) ||
        a.isWindLabel !== (item.label?.startsWith("prd10.wind:") === true) ||
        a.hasLocalProbes !== (prd02ItemProbeBindings(item) !== null) ||
        a.hasIrradiance !== (prd02ItemIrradianceBindings(item) !== null)
      ) {
        return false;
      }
    }
    return true;
  }

  private preflightDirectCanvas(priorMissCount: number, clearColor: readonly [number, number, number, number]): boolean {
    const context = { device: this.device, width: this.width, height: this.height };
    withRendererQrFlags(this.device, () => {
      for (const pass of this.graph.compile()) forwardProgramPreflights.get(pass)?.(context);
    });
    if (this.holdOutputOnPendingPrograms(priorMissCount)) return false;
    this.clearAndApplyView(clearColor);
    return true;
  }

  private markFrameSubmitted(): void {
    this.submittedFrames += 1;
    notifyFirstFramePresented();
    this.submittedShadowFrameId += 1;
    if (this.pendingShadowEvidence) this.pendingShadowEvidence.submissionFrameId = this.submittedShadowFrameId;
    else if (this.lastShadowEvidence) this.lastShadowEvidence = { ...this.lastShadowEvidence, submissionFrameId: this.submittedShadowFrameId };
  }

  private prepareViews(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera: CameraLike | undefined, views: readonly RendererView[]) {
    this.assertAlive();
    const input = normalizeRendererInput(sourceOrInput, camera);
    // Each view is first written offscreen, then compositeViews clears and
    // presents independently of OutputPass. It neither verifies canvas alpha
    // nor establishes a common alpha association for its clear and views.
    // Do not claim the per-view warranty applies to that final composition.
    const sourcePost = collectPostprocess(input.source);
    const preservingViewPost = views.some((view) => {
      const post = view.postprocess === undefined ? sourcePost : view.postprocess;
      if (!post || typeof post !== "object" || !post.pipeline || typeof post.pipeline !== "object") return false;
      const policy = post.pipeline as Partial<PostPipelineOptions>;
      return policy.alphaMode === "straight" || policy.alphaMode === "premultiplied" || policy.inputAlphaMode !== undefined;
    });
    validateRendererOutputAlpha(this.outputOptions);
    if (this.outputOptions.alphaMode === "straight" || this.outputOptions.alphaMode === "premultiplied" || preservingViewPost) {
      throw new RenderDeviceError("OUTPUT_ALPHA_MODE_UNAVAILABLE: multi-view composition does not establish an output alpha policy", "OUTPUT_ALPHA_MODE_UNAVAILABLE");
    }
    const output = collectRenderTarget(input.source);
    validateExplicitRenderTarget(output);
    const width = output?.width ?? this.width;
    const height = output?.height ?? this.height;
    const ids = new Set<string | number>();
    const cameras: PreparedViewCamera[] = [];
    views.forEach((view, index) => {
      const id = view.id ?? index;
      if ((typeof id !== "string" && typeof id !== "number") || (typeof id === "string" && id.length === 0) || (typeof id === "number" && !Number.isFinite(id)) || ids.has(id)) {
        throw new RenderDeviceError("Renderer view IDs must be unique non-empty strings or finite numbers.", "INVALID_VIEW_ID", { id });
      }
      ids.add(id);
      validateViewRect("viewport", view.viewport, width, height);
      validateViewRect("scissor", view.scissor ?? view.viewport, width, height);
      // Check the projection produced for this viewport, not metadata from a
      // previous camera update. Check all views before any target is drawn.
      sceneFromSource(input.source)?.updateWorldTransforms();
      const resolved = this.assertSupportedCameraDepth(resolveCamera(input.source, view.camera, view.viewport, { allowSceneCamera: true }));
      const post = view.postprocess === undefined || view.postprocess === true ? sourcePost : view.postprocess;
      if (post && typeof post === "object" && nativeWebGPUDofRequested(this.device, post)
        && (!resolved?.projectionMetadata || !resolved.projectionMatrix || !resolved.viewMatrix)) {
        throw new RenderDeviceError("Native multiview depth of field requires projection metadata and independent view and projection matrices.", "NATIVE_DOF_MULTIVIEW_UNSUPPORTED", { view: id });
      }
      cameras.push({ resolved: snapshotResolvedViewCamera(resolved) });
    });
    const authoredFrame = this.pendingAuthoredFrame;
    this.assertAuthoredFrameCurrent(authoredFrame);
    for (const id of ids) authoredFrame.activeViewIds.add(id);
    // Snapshot explicit iterables once per authored frame, then cull independently
    // for each camera. One-shot iterators must not disappear after the first view.
    const base = snapshotRendererSource(input.source);
    const preparedCameras = cameras.map((entry) => {
      const cullingFrustum = matrixViewSceneFrustum(base, entry.resolved);
      return cullingFrustum ? { ...entry, cullingFrustum } : entry;
    });
    return { source: base, output, width, height, cameras: preparedCameras };
  }

  private retireViewTargets(active: ReadonlySet<string | number>): void {
    for (const [id, target] of this.viewTargets) {
      if (active.has(id)) continue;
      target.dispose();
      this.viewTargets.delete(id);
      this.temporalHistory?.disposeView(viewHistoryId(id));
      postDiagnostics.resetView(this.viewScopeId, viewHistoryId(id));
      this.releasePostEffectView(viewHistoryId(id));
      this.lastTemporalCameraPosition.delete(viewHistoryId(id));
    }
  }

  private ensureViewTarget(id: string | number, viewport: RendererRect): RenderTarget {
    const previous = this.viewTargets.get(id);
    const depthPrecision = this.frameDepthPrecision();
    if (previous && !previous.disposed && previous.width === viewport.width && previous.height === viewport.height
      && (previous.depthStorage ?? "fixed") === (depthPrecision.depthPrecision ?? "fixed")) return previous;
    previous?.dispose();
    const target = this.device.createRenderTarget({ width: viewport.width, height: viewport.height, label: `renderer-view-${String(id)}`, format: "rgba8", depth: true, sampleCount: 1, ...depthPrecision });
    this.viewTargets.set(id, target);
    return target;
  }

  private beginViewPostHistory() {
    const completions: PostHistoryCompletion[] = [];
    this.host.deferViewPostHistory = completion => { completions.push(completion); };
    return {
      commit: () => {
        for (const completion of completions) completion.commit();
        completions.length = 0;
      },
      close: () => {
        this.host.deferViewPostHistory = undefined;
        for (const completion of completions) {
          try { completion.abort(); } catch { /* Resource invalidation can retire a lease first. */ }
        }
      }
    };
  }

  private renderViews(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera: CameraLike | undefined, views: readonly RendererView[]): RenderDeviceDiagnostics {
    const frame = this.prepareViews(sourceOrInput, camera, views);
    const priorMissCount = this.pendingAuthoredFrame?.pendingProgramDraws?.count ?? 0;
    const originalWidth = this.width, originalHeight = this.height;
    let last!: RenderDeviceDiagnostics;
    const postHistory = this.beginViewPostHistory();
    this.renderingViews = true;
    try {
      views.forEach((view, index) => {
        const viewId = view.id ?? index;
        this.activeViewId = viewHistoryId(viewId);
        this.activeTemporalReportId = viewId;
        this.activeCameraCut = view.cameraCut === true;
        this.pendingViewState = view.loadOps ? { loadOps: view.loadOps } : null;
        const target = this.ensureViewTarget(viewId, view.viewport);
        this.width = target.width;
        this.height = target.height;
        last = this.renderFrame(viewFrameInput({ source: frame.source }, camera, view, target), undefined, false, frame.cameras[index]);
      });
      this.width = frame.width;
      this.height = frame.height;
      if (this.holdOutputOnPendingPrograms(priorMissCount)) return last;
      this.inspectPhase("view-composite", ["views.color"], ["output"], () => this.compositeViews(views, frame.output));
      postHistory.commit();
      this.markFrameSubmitted();
      return last;
    } finally {
      postHistory.close();
      this.width = originalWidth;
      this.height = originalHeight;
      this.activeViewId = "single";
      this.activeTemporalReportId = "single";
      this.activeCameraCut = false;
      this.pendingViewState = null;
      this.renderingViews = false;
    }
  }

  private async renderViewsAsync(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera: CameraLike | undefined, views: readonly RendererView[]): Promise<RenderDeviceDiagnostics> {
    const frame = this.prepareViews(sourceOrInput, camera, views);
    const priorMissCount = this.pendingAuthoredFrame?.pendingProgramDraws?.count ?? 0;
    const originalWidth = this.width, originalHeight = this.height;
    let last!: RenderDeviceDiagnostics;
    const postHistory = this.beginViewPostHistory();
    this.renderingViews = true;
    try {
      for (let index = 0; index < views.length; index += 1) {
        const view = views[index]!;
        const viewId = view.id ?? index;
        this.activeViewId = viewHistoryId(viewId);
        this.activeTemporalReportId = viewId;
        this.activeCameraCut = view.cameraCut === true;
        this.pendingViewState = view.loadOps ? { loadOps: view.loadOps } : null;
        const target = this.ensureViewTarget(viewId, view.viewport);
        this.width = target.width;
        this.height = target.height;
        last = await this.renderAsyncFrame(viewFrameInput({ source: frame.source }, camera, view, target), undefined, false, frame.cameras[index]);
      }
      this.width = frame.width;
      this.height = frame.height;
      if (this.holdOutputOnPendingPrograms(priorMissCount)) return last;
      this.inspectPhase("view-composite", ["views.color"], ["output"], () => this.compositeViews(views, frame.output));
      postHistory.commit();
      this.markFrameSubmitted();
      return last;
    } finally {
      postHistory.close();
      this.width = originalWidth;
      this.height = originalHeight;
      this.activeViewId = "single";
      this.activeTemporalReportId = "single";
      this.activeCameraCut = false;
      this.pendingViewState = null;
      this.renderingViews = false;
    }
  }

  private compositeViews(views: readonly RendererView[], output?: RenderTarget): void {
    const device = this.device;
    if (!device.setViewport || !device.setScissor || !device.setScissorTest) {
      throw new RenderDeviceError("This render device does not support viewport/scissor rendering.", "VIEWPORT_UNSUPPORTED", { backend: device.kind });
    }
    const composite = this.ensureViewComposite();
    const vertexBuffer = composite.geometry.vertexBuffer.upload(device);
    if (!output) this.ensureWebGPUCanvasSrgb();
    device.setRenderTarget(output ?? null);
    this.beginRendererDeviceFrame(this.width, this.height);
    try {
      device.clear(this.clearColor);
      for (let index = 0; index < views.length; index += 1) {
        const view = views[index]!;
        const target = this.viewTargets.get(view.id ?? index)!;
        const { viewport, scissor = viewport } = view;
        device.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
        device.setScissor(scissor.x, scissor.y, scissor.width, scissor.height);
        device.setScissorTest(true);
        device.draw(composite.pipeline.createDrawCommand({
          label: "renderer-view-composite",
          vertexBuffer,
          vertexCount: 3,
          uniforms: new Map<string, UniformValue>([["u_view", new TextureBinding({ name: "u_view", texture: target.colorTexture, required: true })], ["u_opacity", 1]])
        }));
      }
    } finally {
      device.setScissorTest(false);
      device.resetFrameView?.();
      try { device.endFrame(); } finally { this.finishProjectedSpotFrame(); }
    }
  }

  private ensureViewComposite(): { readonly geometry: Geometry; readonly shader: ShaderModule; readonly pipeline: RenderPipeline } {
    if (this.viewComposite) return this.viewComposite;
    const vertices = new VertexBuffer(VertexFormat.P3, 3);
    vertices.setAttribute(0, "position", [-1, -1, 0]);
    vertices.setAttribute(1, "position", [3, -1, 0]);
    vertices.setAttribute(2, "position", [-1, 3, 0]);
    const geometry = new Geometry(vertices);
    const shader = new ShaderModule({
      label: "renderer-view-composite", marker: "aura3d.view-composite",
      vertex: `#version 300 es\n// aura3d.view-composite\nin vec3 a_position;\nout vec2 v_uv;\nvoid main(){v_uv=a_position.xy*0.5+0.5;gl_Position=vec4(a_position,1.0);}`,
      fragment: `#version 300 es\n// aura3d.view-composite\nprecision highp float;\nin vec2 v_uv;\nuniform sampler2D u_view;\nuniform float u_opacity;\nout vec4 o_color;\nvoid main(){o_color=texture(u_view,v_uv)*u_opacity;}`,
      portableBindings: [{ name: "u_opacity", kind: "float" }, { name: "u_view", kind: "texture2d", required: true }],
      webgpu: {
        vertex: `/* @aura3d-bindings */\nstruct Out { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };\n@vertex fn main(@location(0) position: vec3<f32>) -> Out { var out: Out; out.position=vec4<f32>(position,1.0); out.uv=vec2<f32>(position.x*0.5+0.5,0.5-position.y*0.5); return out; }`,
        fragment: `/* @aura3d-bindings */\n@fragment fn main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> { return textureSample(u_viewTexture,u_viewSampler,uv)*aura.u_opacity; }`
      }
    });
    const pipeline = new RenderPipeline({ label: "renderer-view-composite", shader: shader.compile(this.device), vertexFormat: vertices.format, topology: "triangles", renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false } });
    this.viewComposite = { geometry, shader, pipeline };
    return this.viewComposite;
  }

  private clearAndApplyView(clearColor: readonly [number, number, number, number]): void {
    const state = this.pendingViewState;
    this.pendingViewState = null;
    this.activeRasterViewport = state?.viewport ?? null;
    if (!state) {
      this.device.clear(clearColor);
      this.device.drawXRDepthOcclusion?.();
      return;
    }
    if (!this.device.setViewport || !this.device.setScissor || !this.device.setScissorTest) {
      throw new RenderDeviceError("This render device does not support viewport/scissor rendering.", "VIEWPORT_UNSUPPORTED", { backend: this.device.kind });
    }
    const { viewport, scissor, loadOps = {} } = state;
    if (viewport) validateViewRect("viewport", viewport, this.width, this.height);
    if (scissor) validateViewRect("scissor", scissor, this.width, this.height);
    const color = loadOps.clearColor ?? clearColor;
    if (color.length !== 4 || !color.every(Number.isFinite) ||
        [loadOps.color, loadOps.depth, loadOps.stencil].some(op => op !== undefined && op !== "clear" && op !== "load")) {
      throw new RenderDeviceError("Invalid view load operations", "INVALID_VIEW_LOAD_OPS");
    }
    if (!this.device.clearView) throw new RenderDeviceError("Scoped clears unavailable", "VIEW_CLEAR_UNSUPPORTED");
    if (scissor) {
      this.device.setScissor(scissor.x, scissor.y, scissor.width, scissor.height);
      this.device.setScissorTest(true);
    }
    this.device.clearView(color, loadOps);
    if (viewport) this.device.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
    this.device.drawXRDepthOcclusion?.();
  }

  /** Permit the pair path only for this renderer's simple, explicit-item frame. */
  private authorizeStaticUnlitPairFrame(forward: ForwardPass, source: RenderSource | Iterable<RenderItem> | Scene, incompatible: boolean): void {
    if (incompatible) return;
    const sourceItems = staticUnlitPairSourceItems(source);
    if (!sourceItems) return;
    const current = (): boolean => {
      const flags = rendererQrFlags(this.device);
      return !this.disposed && this.staticUnlitCaptureDepth === 0 && !this.renderingViews && !this.pendingViewState && !this.activeRasterViewport
        && !this.benchmarkMaskArmed && staticUnlitPairSourceItems(source) === sourceItems
        && isTrustedQrFlags(flags) && !potentiallyActiveFrameContributors(flags).length
        && isTrustedDefaultShaderLibrary(this.shaderLibrary);
    };
    if (current()) authorizeRendererStaticUnlitPairs(forward, current);
  }

  /** The first check that refuses a weighted group, for the diagnostic reason: the same proof, naming what fails. */
  private weightedReplayUnsafeReason(items: readonly RenderItem[], flags: QrFlags): string {
    if (!qrCoreGeneratorOn(flags)) return "generated programs are off";
    if (!isWeightedShaderLibrary(this.shaderLibrary)) return "a built-in shader of the library was replaced";
    const reason = forwardWeightedReplayUnsafeReason(items, flags);
    if (reason) return `draw replay (${reason})`;
    return "unknown";
  }

  /**
   * Weighted blended order-independent transparency for the frame's engine
   * transparent group. Returns a pass builder; the caller supplies the graph
   * reads and the contributor/splat/volume queue items, which are drawn once
   * (sorted among themselves) around the weighted composite: queue items
   * farther than the nearest weighted item before it, nearer ones after it.
   * A declined group records a stable `code` in `transparencyDiagnostics` and
   * the caller keeps the interleaved sorted pass.
   */
  private prepareWeightedTransparency(
    source: RenderSource | Iterable<RenderItem> | Scene,
    items: readonly RenderItem[], target: RenderTarget | undefined,
    shared: ForwardPassOptions, blockers: readonly string[]
  ): WeightedPassBuilder | undefined {
    if (source instanceof Scene || isIterable(source) || source.transparencyMode !== "weighted") return undefined;
    const decline = (code: string, reason: string): undefined => {
      this.lastTransparency = { mode: "sorted", code, reason };
      return undefined;
    };
    if (shared.sorting?.transparentSort || shared.sorting?.sortObjects === false) {
      return decline("WEIGHTED_TRANSPARENCY_CUSTOM_ORDER", "Explicit view ordering requires sorted transparency.");
    }
    if (!this.device.info.capabilities?.includes("depth-textures")) {
      return decline("WEIGHTED_TRANSPARENCY_DEPTH_UNSUPPORTED", "The device cannot sample depth textures.");
    }
    if (this.device.kind === "webgpu" && !this.device.info.capabilities?.includes("weighted-transparency-bindings")) {
      return decline("WEIGHTED_TRANSPARENCY_LIMIT_UNSUPPORTED", "The native depth group or two-texture resolve exceeds the device binding limits.");
    }
    // The accumulation targets are RGBA16F: half-float render-and-blend support is
    // enough (32-bit float blending is not needed).
    const capabilities = this.device.info.capabilities ?? [];
    if (!capabilities.includes("half-float-blending") && !capabilities.includes("float-blending")) {
      return decline("WEIGHTED_TRANSPARENCY_FLOAT_BLEND_UNSUPPORTED", "The device cannot render to and blend RGBA16F attachments (no EXT_color_buffer_float or EXT_color_buffer_half_float).");
    }
    if (blockers.length > 0) {
      return decline("WEIGHTED_TRANSPARENCY_FRAME_UNSUPPORTED", `Frame features that keep sorted transparency: ${blockers.join(", ")}.`);
    }
    // Reversed Z compares and weights with the reversed convention; logarithmic
    // frames test and weight the same logarithmic fragment depth the opaque pass
    // wrote (monotonic in view distance).
    const depthMode = this.device.getDepthConvention?.()?.mode ?? "standard";
    const depthConvention: "standard" | "reversed" | "logarithmic" = depthMode === "reversed" ? "reversed" : depthMode === "logarithmic" ? "logarithmic" : "standard";
    const samples = target?.sampleCount ?? 1;
    if ((this.device.kind !== "webgl2" && this.device.kind !== "webgpu" && this.device.kind !== "mock")
      || !target || target.disposed || target.width !== this.width || target.height !== this.height
      || !this.device.getRenderTarget || this.device.getRenderTarget() !== target
      || !this.device.setViewport || !this.device.setScissor || !this.device.setScissorTest) {
      return decline("WEIGHTED_TRANSPARENCY_TARGET_UNSUPPORTED", "The view requires a bound, full-size scene target (a direct-canvas frame has no sampleable depth).");
    }
    // Single-sample frames read the scene target's own depth texture. A
    // multisampled frame reads the renderer's resolved single-sample scene
    // depth copy (written after the opaque phase), so MSAA keeps running.
    let opaqueDepth: Texture | undefined;
    let depthCopy = false;
    if (samples === 1 && target.depthTexture && !target.depthTexture.disposed && target.depthTexture.format === "depth24") {
      opaqueDepth = target.depthTexture;
    } else if (target.depthTexture || target.multisampledDepthTexture) {
      const copy = this.ensureSceneDepthCopy(target.width, target.height, target.depthStorage ?? "fixed");
      opaqueDepth = copy.depthTexture;
      depthCopy = true;
    }
    if (!opaqueDepth || opaqueDepth.format !== "depth24" || opaqueDepth.width !== target.width || opaqueDepth.height !== target.height) {
      return decline("WEIGHTED_TRANSPARENCY_TARGET_UNSUPPORTED", "The scene target has no sampleable or resolvable depth attachment.");
    }
    const viewport = this.activeRasterViewport;
    const view = viewport && (viewport.x !== 0 || viewport.y !== 0 || viewport.width !== target.width || viewport.height !== target.height)
      ? { x: viewport.x, y: viewport.y, width: viewport.width, height: viewport.height } : undefined;
    const split = splitForwardItems(items, shared.cameraPosition);
    if (!split.transparent.length) return decline("WEIGHTED_TRANSPARENCY_QUEUE_UNSUPPORTED", "The frame has no transparent group.");
    let earliestTransparent = Infinity;
    for (const { item } of split.transparent) earliestTransparent = Math.min(earliestTransparent, item.renderOrder ?? 0);
    if (split.opaque.some((item) => (item.renderOrder ?? 0) > earliestTransparent)) return decline("WEIGHTED_TRANSPARENCY_ORDER_UNSUPPORTED", "Opaque and transparent render orders overlap.");
    // Per-draw callbacks run once per item per frame, as on the sorted path:
    // `onBeforeRender` before the item's first weighted phase, `onAfterRender`
    // after the composite. Both phases then draw a callback-free copy, so they
    // read the uniform state the callback left (one snapshot for both phases).
    const callbacks = new Map<RenderItem, RenderItem>();
    // Additive and multiply blends are order independent by themselves: they
    // are drawn in their own pass after the weighted composite and reported as
    // `orderIndependent`, not as a sorted fallback.
    const blendOf = (item: RenderItem): unknown => {
      const material = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
      return (material as { renderState?: RenderState } | undefined)?.renderState?.blendMode;
    };
    const orderIndependent = split.transparent.map(({ item }) => item).filter((item) => blendOf(item) === "additive" || blendOf(item) === "multiply");
    const transparent = split.transparent.filter(({ item }) => !orderIndependent.includes(item)).map(({ item }) => {
      if (!item.onBeforeRender && !item.onAfterRender) return item;
      const copy = { ...item, onBeforeRender: undefined, onAfterRender: undefined };
      callbacks.set(copy, item);
      return copy;
    });
    // An explicit renderOrder is honoured by weighting each order bucket on its
    // own and compositing the buckets in ascending order: inside a bucket the
    // blend is order independent, between buckets it is the authored order.
    const buckets = [...new Set(transparent.map((item) => item.renderOrder ?? 0))].sort((a, b) => a - b)
      .map((order) => transparent.filter((item) => (item.renderOrder ?? 0) === order));
    for (const item of transparent) {
      const reason = weightedItemIneligibility(item);
      if (reason) return decline("WEIGHTED_TRANSPARENCY_ITEM_UNSUPPORTED", `A transparent item needs sorted transparency: ${reason}.`);
    }
    const flags = rendererQrFlags(this.device);
    // Frame contributors are not replayed: their passes stay in the graph in
    // every phase, and their transparent queue items are drawn once, sorted,
    // around the weighted composite. Only the engine transparent items are
    // drawn twice (one draw per phase), which the replay proof covers.
    if (!qrCoreGeneratorOn(flags)
      || !forwardWeightedReplaySafe(transparent, flags)
      || !isWeightedShaderLibrary(this.shaderLibrary)) {
      return decline("WEIGHTED_TRANSPARENCY_REPLAY_UNSUPPORTED", `The frame has incompatible contributors or draw hooks: ${this.weightedReplayUnsafeReason(transparent, flags)}.`);
    }
    // Conservative per-pixel fragment bound: every submitted primitive of every
    // instance. There is no cap; groups above 1024 scale the weights.
    const fragmentBounds: number[] = [];
    for (const bucket of buckets) {
      let maxFragments = 0;
      for (const item of bucket) {
        const count = item.geometry.indexBuffer?.count ?? item.geometry.vertexBuffer.vertexCount;
        if (!Number.isSafeInteger(count) || count < 0) return decline("WEIGHTED_TRANSPARENCY_GEOMETRY_UNSUPPORTED", "The geometry has an invalid fragment bound.");
        const perPrimitive = item.geometry.topology === "points" ? 1 : item.geometry.topology === "lines" ? 2 : 3;
        const instances = Math.max(1, item.instanceCount ?? 1);
        maxFragments = Math.min(Number.MAX_SAFE_INTEGER, maxFragments + Math.ceil(count / perPrimitive) * instances);
      }
      fragmentBounds.push(maxFragments);
    }
    const depth = new TextureBinding({ name: "u_a3dOpaqueDepth", texture: opaqueDepth,
      sampler: new Sampler({ minFilter: "nearest", magFilter: "nearest" }), required: true });
    for (const phase of ["accumulation", "revealage"] as const) {
      const bindings = { state: weightedTransparencyState(phase), depth, depthOrigin: [0, 0] as const, reversedDepth: depthConvention === "reversed" ? 1 as const : 0 as const };
      const passReady = new ForwardPass({ ...shared, items: transparent, disableCombinedDraw: true,
        weightedTransparency: { phase, bindings } }).canDrawWeighted(this.device, true);
      if (!passReady) return decline("WEIGHTED_TRANSPARENCY_PROGRAM_UNSUPPORTED", "A weighted material variant is not compiled yet or failed to compile.");
    }
    const owner = (this.weightedTransparency ??= new WeightedTransparency(this.device));
    if (!owner.prepare(this.activeViewId, this.width, this.height, this.device.generation)) return decline("WEIGHTED_TRANSPARENCY_ALLOCATION_UNSUPPORTED", "Weighted attachments or composite shaders are unavailable.");
    const viewId = this.activeViewId;
    const width = this.width, height = this.height;
    const nearestSortDepth = Math.min(...split.transparent.map((entry) => entry.sortDepth).filter(Number.isFinite), Infinity);
    const depthCopyTarget = depthCopy ? this.ensureSceneDepthCopy(target.width, target.height, target.depthStorage ?? "fixed") : undefined;
    return ({ reads, queues, contributorContext }) => ({
      name: "prd01.transparent",
      reads,
      writes: ["aura.scene.color"],
      execute: (context) => {
        // Splats, scalar volumes and contributor queue items keep their own
        // sorted order; the weighted composite goes between the farther and
        // the nearer ones.
        const behind = queues.filter((queue) => !(queue.sortDepth < nearestSortDepth));
        const front = queues.filter((queue) => queue.sortDepth < nearestSortDepth);
        const drawQueues = (list: readonly TransparentQueueItem[]): void => {
          if (list.length) new InterleavedTransparentPass({ ...shared, items: [] }, [], list, contributorContext, reads).execute(context);
        };
        try {
          // A multisampled frame resolves its opaque depth into the single-sample
          // copy the weighted programs test against (the 4x WebGPU resolve or the
          // WebGL2 blit), after every opaque and transmissive draw.
          if (depthCopyTarget) new SceneDepthCopyPass(target, depthCopyTarget, []).execute(context);
          drawQueues(behind);
          if (this.device.getRenderTarget?.() !== target) this.device.setRenderTarget(target);
          let sorted: string | undefined;
          buckets.forEach((bucket, index) => {
            for (const item of bucket) { const original = callbacks.get(item); original?.onBeforeRender?.(original); }
            const result = owner.execute({ viewId, width, height, ...(view ? { view } : {}),
              sceneTarget: target, opaqueDepth, depthConvention, sampleCount: samples,
              maxFragmentsPerPixel: fragmentBounds[index]!, deviceGeneration: this.device.generation,
              support: { floatBlend: true, depthTexture: true, shaderVariants: true }, items: bucket,
              drawWeighted: (phase, drawItems, bindings) => new ForwardPass({ ...shared, items: drawItems,
                disableCombinedDraw: true, weightedTransparency: { phase, bindings } }).execute(context),
              drawSorted: (drawItems) => new ForwardPass({ ...shared, items: drawItems }).execute(context) });
            if (result.mode !== "weighted") sorted ??= result.reason;
            for (const item of bucket) { const original = callbacks.get(item); original?.onAfterRender?.(original); }
          });
          if (orderIndependent.length) new ForwardPass({ ...shared, items: orderIndependent }).execute(context);
          drawQueues(front);
          this.lastTransparency = sorted !== undefined ? { mode: "sorted", code: "WEIGHTED_TRANSPARENCY_EXECUTION_UNAVAILABLE", reason: sorted }
            : transparent.length === 0 ? { mode: "sorted", orderIndependent: orderIndependent.length }
              : orderIndependent.length ? { mode: "weighted", orderIndependent: orderIndependent.length } : { mode: "weighted" };
          if (this.weightedPrivateTarget && !this.lastTransparency.code) this.lastTransparency = { ...this.lastTransparency, output: "private-hdr-target" };
        } catch (error) {
          this.lastTransparency = { mode: "failed", reason: error instanceof Error ? error.message : String(error) };
          throw error;
        }
      }
    });
  }

  private renderFrame(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera?: CameraLike, deferredInFrame = false,
    preparedCamera?: PreparedViewCamera): RenderDeviceDiagnostics {
    const view = beginPrd07RendererView(this.activePrd07Operation, this.activeViewId, this.authoredFrameId);
    let failure: { readonly error: unknown } | undefined;
    try {
      return this.renderFrameWithPrd07View(sourceOrInput, camera, deferredInFrame, view, preparedCamera);
    } catch (error) {
      failure = { error };
      throw error;
    } finally {
      try { endPrd07RendererView(view); } catch (error) { throwRendererFrameCleanupFailures(failure, [error]); }
    }
  }

  private renderFrameWithPrd07View(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera: CameraLike | undefined,
    deferredInFrame: boolean, prd07View: Prd07RendererView | undefined, preparedCamera?: PreparedViewCamera): RenderDeviceDiagnostics {
    this.assertAlive();
    const sorting = isRendererInput(sourceOrInput) ? sourceOrInput.sorting : undefined;
    const priorMissCount = this.pendingAuthoredFrame?.pendingProgramDraws?.count ?? 0;
    this.transmissionViews.delete(this.activeViewId);
    const diagnosticToken = postDiagnostics.begin(this.viewScopeId, this.activeViewId, this.authoredFrameId);
    // §6.9: FrameStats samples every render while a governor exists (resolution opt-in).
    this.frameStatsMonitor?.begin(typeof performance !== "undefined" ? performance.now() : Date.now());
    // T0-06: reset the per-frame sync-compile bound for this render.
    {
      const flags = rendererQrFlags(this.device);
      if (qrGeneratedProgramsOn(flags)) rendererProgramCache(this.device, flags).beginFrame?.();
    }
    const { source, camera: inputCamera } = normalizeRendererInput(sourceOrInput, camera);
    const scalarVolumes = snapshotScalarVolumeDraws(source);
    const scalarVolumeGeneration = this.device.generation;
    preflightClippedShadowSource(source, rendererQrFlags(this.device));
    sceneFromSource(source)?.updateWorldTransforms();
    const cameraPolicy = collectCameraPolicy(source);
    const identityPolicyIgnoresSceneCamera = inputCamera === undefined && cameraPolicy === "identity";
    const autoFrameOverridesSceneCamera = inputCamera === undefined && hasExplicitAutoFrameCameraPolicy(source);
    let resolvedCamera = preparedCamera ? preparedCamera.resolved : resolveCamera(source, inputCamera, { width: this.width, height: this.height }, {
      allowSceneCamera: !identityPolicyIgnoresSceneCamera && !autoFrameOverridesSceneCamera
    });
    if (!resolvedCamera && cameraPolicy === "require") {
      throw new RenderDeviceError("RenderSource requires an explicit camera but none was supplied or found in the scene.", "CAMERA_REQUIRED");
    }
    resolvedCamera = this.assertSupportedCameraDepth(resolvedCamera);
    let cameraViewProjection = resolvedCamera?.viewProjectionMatrix;
    const prepareAdvanced = advancedLightingPrepare(source);
    const advancedFrame: AdvancedLightingFrame = { device: this.device, postScopeId: this.viewScopeId, viewId: this.activeViewId, frameIndex: this.authoredFrameId };
    const collectedItems = collectRenderItemsWithDiagnostics(source, cameraViewProjection, resolvedCamera?.camera, rendererQrFlags(this.device).on("A3D_QR_LIGHTING"), resolvedCamera?.layerMask, this,
      prepareAdvanced ? raw => prepareAdvanced(raw, advancedFrame, "before-batching") : undefined, rendererQrFlags(this.device), sorting ? undefined : this.device, preparedCamera?.cullingFrustum);
    const collectionDiagnostics = collectedItems.diagnostics;
    let items = collectedItems.items;
    let logicalItems = collectedItems.logicalItems;
    let mergedIdentities = collectedItems.mergedIdentities;
    this.assertTrustedTransmissionFlags(items, rendererQrFlags(this.device));
    const clippingFrame = createFrameClippingSnapshot(source, this.device, this.shaderLibrary);
    assertBatchClippingResolver(clippingFrame.hasMaterialResolver, items, collectedItems.culledShadowCasters);
    const lights = collectRenderLights(source);
    const environmentBackground = withRendererQrFlags(this.device, () => collectEnvironmentBackground(source));
    const environmentLighting = this.environmentLightingCache.collect(this.device, source);
    let environmentFog = collectEnvironmentFog(source);
    const explicitShadowMap = collectForwardShadowMap(source);
    const shadowOptions = collectRendererShadowOptions(source);
    assertClippedShadowContributors(shadowOptions, explicitShadowMap,
      clippingFrame.hasActiveGlobal() || clippingFrame.hasMaterialResolver || items.some(itemHasActiveClipping), rendererQrFlags(this.device));
    // C-02/T0-06: sync-path warm — kick generated-program compiles for the
    // exact draw feature records before the pass runs (bounded per frame).
    this.warmOutputSrgb = this.frameOutputsSrgb(source);
    // The warm itself runs after the shadow step below: with renderer-owned shadows the program key's shadow axis only exists once the map does.
    const sourceCameraPosition = collectSourceCameraPosition(source);
    const explicitRenderTarget = collectRenderTarget(source);
    validateExplicitRenderTarget(explicitRenderTarget);
    let cameraPosition = sourceCameraPosition ?? resolvedCamera?.cameraPosition;
    // C-05/T0-07: decide the frame's output route before the hooks exist, so
    // contributors see the same v2/legacy resource names the graph writes.
    const routePost = collectPostprocess(source);
    const coreRoute = resolveCoreOutputPostRoute(qrCoreOutputOn(rendererQrFlags(this.device)), routePost, routePost ? this.host.post.v2SeamDeclineFor(routePost) : null);
    // A direct-canvas frame (no postprocess, no core output pass, no explicit
    // target) has no sampleable opaque depth. When weighted transparency is
    // requested it renders into a renderer-owned single-sample HDR colour+depth
    // target instead and the core output pass (same tone mapping, exposure and
    // encoding as every HDR frame) presents it to the canvas.
    this.weightedPrivateTarget = !coreRoute.qrOutput && !routePost && !collectRenderTarget(source)
      && !(source instanceof Scene) && !isIterable(source) && source.transparencyMode === "weighted"
      && (this.device.info.capabilities ?? []).includes("hdr-render-targets")
      && (this.device.info.capabilities ?? []).includes("depth-textures");
    const route = this.weightedPrivateTarget ? { ...coreRoute, qrOutput: true } : coreRoute;
    // A left-eye visibility list cannot stand in for the other eye after
    // culling. Replay before touching view-local targets and temporal history.
    if ((collectionDiagnostics.culledObjects > 0 || routePost || route.qrOutput || explicitRenderTarget) &&
        this.device.declineXRMultiview?.()) {
      this.frameStatsMonitor?.end();
      return this.device.getDiagnostics();
    }
    this.assertOutputAlphaRoute(routePost, route.qrOutput);
    if (!resolvedCamera && cameraPolicy === "auto-frame") {
      const autoFrame = createAutoFrameCamera(source, items, this.width, this.height);
      if (autoFrame) {
        resolvedCamera = autoFrame;
        cameraViewProjection = autoFrame.viewProjectionMatrix;
        const previousItems = items;
        items = applyViewProjection(items, autoFrame.viewProjectionMatrix);
        // 4.7.x: auto-framing clones items; keep the private bloom weights in step.
        transferBloomWeightReferences(previousItems, items, collectedItems.bloomWeightAssignments);
        if (mergedIdentities) logicalItems = applyViewProjection(logicalItems, autoFrame.viewProjectionMatrix);
        cameraPosition = sourceCameraPosition ?? autoFrame.cameraPosition;
      }
    }
    const forwardCamera = resolveForwardCameraMatrices(resolvedCamera, cameraViewProjection);
    const prd07Camera = toFrameCamera(resolvedCamera, cameraViewProjection, cameraPosition);
    preparePrd07RendererView(prd07View, prd07Camera, rendererQrFlags(this.device), this.authoredTimeSeconds);
    if (prd07View && rendererQrFlags(this.device).on("A3D_QR_VFX_FOG")) environmentFog = prd07RendererLegacyFog(prd07View, prd07Camera);
    if (deferredInFrame && (this.drawingPathOptions.mode === "meshlet" || this.drawingPathOptions.mode === "visibility") && nativeWebGPUDofRequested(this.device, routePost)) {
      this.deferredFrameFallback("native depth of field requires the full forward renderer");
      deferredInFrame = false;
    }
    const ssaaLevel = routePost?.ssaa || (routePost?.pipeline as PostPipelineOptions | undefined)?.antiAliasing === "ssaa"
      ? routePost?.ssaa?.sampleLevel ?? 2 : undefined;
    if (ssaaLevel !== undefined && deferredInFrame) {
      this.deferredFrameFallback("SSAA requires the full forward renderer");
      deferredInFrame = false;
    }
    const nativeDofPlan = this.planNativeDepthOfField(routePost, resolvedCamera, forwardCamera,
      { environmentBackground, environmentFog, advanced: prepareAdvanced, explicitTarget: explicitRenderTarget, deferred: deferredInFrame,
        strictSceneExtras: () => clippingFrame.mayClip || collectGaussianSplatDraws(source).length > 0 }, items);
    if (nativeDofPlan) assertNativeDofItems(items, rendererQrFlags(this.device));
    const frameHooks = createRendererFrameHooks({
      device: this.device,
      width: this.width,
      height: this.height,
      source,
      frameIndex: this.authoredFrameId,
      postScopeId: this.viewScopeId,
      viewId: this.activeViewId,
      rasterViewportIsFull: this.rasterViewportIsFull(),
      temporalAntialiasing: Boolean(routePost?.taa && routePost.temporal),
      timeSeconds: this.authoredTimeSeconds,
      camera: prd07Camera,
      cameraCut: this.activeCameraCut || (prd07Camera != null && this.previewTemporalCameraCut(prd07Camera.position)),
      ...(prd07View ? { onContext: (context: FrameContributorContext) => registerPrd07RendererContext(prd07View, context),
        assertCurrent: () => assertPrd07RendererOperation(prd07View.operation) } : {}),
      // PRD 11: the app's live C-27 tier (A3D_QR_TIERS); undefined → high.
      tier: this.liveQualityTier()?.settings,
      ...(route.legacyGraph ? { flags: withCoreOutputOff(rendererQrFlags(this.device)) } : {})
    });
    const prd07WarmupContext = prd07View ? frameHooks.frameContext(items) : undefined;
    if (prd07WarmupContext) producePrd07RendererContext(prd07View, prd07WarmupContext);
    const cleanupFrameContext = frameHooks.frameContext(items);
    const inspectionTiming = this.activeFrameTrace && this.inspectionTimingByTrace.get(this.activeFrameTrace);
    if (inspectionTiming) bindFrameInspectionView(cleanupFrameContext.blackboard, this.inspectionTiming, inspectionTiming, this.activeTemporalReportId);
    let postprocess = collectPostprocess(source);
    this.assertOutputAlphaRoute(postprocess, route.qrOutput);
    consumeTaaHistoryWritten(this.viewScopeId, this.activeViewId, this.authoredFrameId);
    consumePostV2Presented(this.viewScopeId, this.activeViewId, this.authoredFrameId);
    this.updatePostEffectActivity(postprocess);
    this.beginTemporalView(Boolean(postprocess?.temporal && (postprocess.motionBlur || postprocess.taa)));
    if (!postprocess?.temporal || (!postprocess.motionBlur && !postprocess.taa)) { this.temporalHistory?.reset("camera-cut", this.activeViewId); this.lastTemporalCameraPosition.delete(this.activeViewId); }
    const ownedTargets: RenderTarget[] = [];
    const selectiveFrame: SelectiveBloomFrame = { enabled: false, valid: true, weights: collectedItems.bloomWeightAssignments };
    // A contributor can retain the target/depth during collect or even draw
    // immediately.  Select the frame's target before calling any contributor,
    // and never replace it if a later signal check declines.
    let selectiveRequested = Boolean(postprocess?.bloom) &&
      (Boolean(collectedItems.bloomRequestedBeforeBatching) || selectiveBloomRequested(postprocess, items));
    let selectiveCandidate = false;
    let selectiveEarlyReason: string | null = collectedItems.bloomMetadataUnsafe ? "batching" : null;
    const ownedShadowPasses: Array<{ dispose(): void }> = [];
    let nativeDofFrame: NativeWebGPUDofFrame | undefined;
    let assertNativeDofCurrent: (() => void) | undefined;
    this.graph.clear();
    // C-05 (§8.4): under A3D_QR_CORE_OUTPUT encode happens once, in OutputPass.
    // A configured legacy post chain still encodes itself (lane 03 migrates it
    // into post-hdr contributors, Q-03-2/Q-03-3), so the frame takes the legacy
    // chain and bypasses OutputPass: encode stays single, and the authored
    // effects (bloom) are kept instead of dropped. The bypass is reported.
    const qrOutput = route.qrOutput;
    const transmissionFlags = rendererQrFlags(this.device);
    const transmissionMaterialContext = { flags: transmissionFlags, tier: this.liveQualityTier()?.settings ?? QUALITY_TIERS.high };
    const generatedRoute = { core: qrCoreGeneratorOn(transmissionFlags), lobes: qrMaterialsLobeProgramsOn(transmissionFlags) };
    const needsTransmission = (item: RenderItem): boolean => {
      if (!transmissionFlags.on("A3D_QR_MATERIALS_TRANSMISSION") || !item.material || !itemReportsTransmissionLobe(item)) return false;
      const material = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
      if (material instanceof PortableShaderMaterial && material.graphTransmission) return true;
      const features = withLivePhysicalMapFeatures(material.programFeatures(transmissionMaterialContext), item.material, transmissionMaterialContext);
      return materialRoutesToGeneratedProgram(material, generatedRoute, transmissionMaterialContext, features.extensions) && features.lighting === "lit";
    };
    if (!postprocess && !qrOutput && transmissionFlags.on("A3D_QR_MATERIALS_TRANSMISSION") && items.some(itemReportsTransmissionLobe) &&
        !this.directTransmissionReplaySafe([], transmissionFlags)) {
      throw new RenderDeviceError("Direct transmission cannot replay these opaque draws", "TRANSMISSION_REPLAY_UNSUPPORTED");
    }
    const transmissionRequested = items.some(needsTransmission);
    // `a3d_scene_depth` readers drawn after the opaque snapshot need the graph route that publishes `aura.scene.depth.copy`.
    const sceneDepthReaders = items.some(itemReadsSceneDepthCopy) || skyReadsSceneDepth(source)
      || (transmissionFlags.on("A3D_QR_VFX") && particlesReadSceneDepth(source));
    // Without the core output (`-core`) and without a post chain the frame draws straight to the canvas, whose depth no
    // pass can sample, so readers got "no occluder". Give it the same single-sample linear post route the weighted
    // composite uses (collectPostprocess): a forward target with a sampleable depth texture the copy pass snapshots,
    // presented with a linear (identity) tone map. `postprocess: false` keeps the caller's direct route.
    if (!postprocess && !qrOutput && sceneDepthReaders && !explicitRenderTarget && sceneDepthPostRouteAllowed(source)
      && this.device.info.capabilities?.includes("depth-textures") === true && this.device.presentRenderTarget) {
      postprocess = { sampleCount: 1, toneMapping: { operator: "linear" } };
    }
    const scalarVolumeView = resolvedCamera?.viewMatrix ?? resolvedCamera?.shaderViewMatrix;
    const scalarVolumeCameraPosition = scalarVolumes.length
      ? (scalarVolumeView ? cameraPositionFromViewMatrix(scalarVolumeView) : cameraPosition) : undefined;
    if (scalarVolumes.length && !scalarVolumeCameraPosition) {
      throw new RenderDeviceError("Scalar volumes require an active camera position", "SCALAR_VOLUME_CAMERA_REQUIRED");
    }
    const scalarVolumeToneMap = supportsWebGPUVolumeToneMap(this.device, postprocess);
    // Scalar volumes composite in the linear HDR forward target before any postprocess chain reads it (the same
    // transparent phase Gaussian splats use), so a single-sample post chain (the default visual effects, tone
    // mapping) is admitted on both backends. A multisampled post target is still refused explicitly.
    const scalarVolumePost = scalarVolumes.length > 0 && scalarVolumePostAdmitted(this.device, postprocess);
    assertScalarVolumeRoute(scalarVolumes, { device: this.device, deviceGeneration: scalarVolumeGeneration, camera: prd07Camera,
      coreOutput: qrOutput || scalarVolumeToneMap || scalarVolumePost, postprocess: postprocess !== undefined && !scalarVolumeToneMap && !scalarVolumePost, backgroundCoverage: this.outputOptions.backgroundCoverage === true,
      explicitTarget: Boolean(explicitRenderTarget), multiView: this.renderingViews, fullViewport: this.rasterViewportIsFull(),
      renderScale: this.renderScale, globalClipping: clippingFrame.hasActiveGlobal(), transmission: transmissionRequested, deferred: deferredInFrame });
    const directTransmission = transmissionRequested && !postprocess && !qrOutput;
    frameHooks.frameContext(items).blackboard.set("prd01.transmissionCapturePlanned", transmissionRequested);
    if (this.transmissionScale !== undefined) frameHooks.frameContext(items).blackboard.set("prd04.transmissionResolutionScale", this.transmissionScale);
    if (directTransmission && (!this.device.getRenderTarget || ((!this.directLinearClearValid || !this.outputClearColor) && this.clearColor.slice(0, 3).some(value => value !== 0)))) {
      throw new RenderDeviceError("Direct transmission requires a restorable target and a known linear clear color", "TRANSMISSION_LINEAR_TARGET_REQUIRED");
    }
    if (directTransmission && this.device.kind !== "mock" && !this.device.info.capabilities?.includes("hdr-render-targets")) {
      throw new RenderDeviceError("Direct transmission requires a linear HDR capture target", "TRANSMISSION_HDR_TARGET_REQUIRED");
    }
    // §6.2.7: lane passes encode in-shader only on the legacy LDR path.
    frameHooks.setOutputColorSpace(postprocess || qrOutput ? "linear" : "srgb");
    this.lastPostSkipped = route.skipped;
    let postprocessTargetFormat: Extract<RenderTargetDescriptor["format"], "rgba8" | "rgba16f" | "rgba32f"> | undefined;
    let directCaptureTarget: RenderTarget | undefined;
    if (postprocess) {
      const format = resolvePostprocessTargetFormat(this.device, postprocess);
      postprocessTargetFormat = format;
      if ((format === "rgba16f" || format === "rgba32f") && !this.device.info.capabilities?.includes("hdr-render-targets")) {
        throw new RenderDeviceError("Renderer HDR postprocess requires an HDR-capable backend", "HDR_POSTPROCESS_UNSUPPORTED", {
          backend: this.device.kind,
          format
        });
      }
      if ((format === "rgba16f" || format === "rgba32f") && postprocess.toneMapping === false && !nativeDofPlan && this.nativeDofRoute !== "scene" && !webgpuAutoExposureRequested(this.device, postprocess) && !linearHdrWithoutTone(this.device, postprocess)) {
        throw new RenderDeviceError("Renderer HDR postprocess requires tone mapping before presentation or LDR postprocess passes", "HDR_POSTPROCESS_TONEMAPPING_REQUIRED", {
          backend: this.device.kind,
          format
        });
      }
      if (!this.device.presentRenderTarget) {
        throw new RenderDeviceError("Renderer postprocess requires a backend presentation path", "POSTPROCESS_PRESENT_UNSUPPORTED", {
          backend: this.device.kind
        });
      }
      // WebGPU serves god rays, motion blur and legacy volumetric light from the forward target's own depth
      // attachment (WebGPUDepthEffects), so those frames request no public sampleable depth texture.
      const requiresPostDepthTexture = postprocessRequiresDepthTexture(postprocess, this.viewScopeId)
        && !(this.device.kind === "webgpu" && !nativeDofPlan && webgpuNativeDepthPassesCover(postprocess, this.viewScopeId));
      // Weighted transparency samples opaque depth. WebGL2 resolves a 4x depth
      // attachment into its texture; a WebGPU 4x target keeps its multisampled
      // depth, which the scene depth copy resolves, so MSAA is kept.
      const weightedDepth = !(source instanceof Scene) && !isIterable(source) && source.transparencyMode === "weighted"
        && this.device.info.capabilities?.includes("depth-textures") === true
        && (this.device.kind !== "webgpu" || (postprocess.sampleCount ?? 1) === 1);
      const requiresDepthTexture = weightedDepth || requiresPostDepthTexture || (scalarVolumes.length > 0 && (scalarVolumeToneMap || scalarVolumePost))
        || (sceneDepthReaders && this.device.info.capabilities?.includes("depth-textures") === true);
      // W3: an explicit 4x WebGPU frame whose only depth reader is SSR reads the multisampled attachment, no capability needed.
      if (requiresPostDepthTexture && !nativeDofPlan && !this.device.info.capabilities?.includes("depth-textures")
        && !webgpuMultisampledDepthServesPost(this.device, postprocess, postprocess.sampleCount ?? 0, this.viewScopeId)) {
        throw new RenderDeviceError("Depth-aware renderer postprocess requires a backend with sampleable depth texture render targets.", "DEPTH_POSTPROCESS_UNSUPPORTED", {
          backend: this.device.kind
        });
      }
      // Temporal AA owns subpixel coverage. Pre-resolving MSAA before tone
      // mapping gives it nonlinear mixed-coverage colors while velocity remains
      // single-sample, biasing moving silhouettes and filtering them twice.
      const sampleCount = ssaaLevel !== undefined ? 1 : postprocess.sampleCount ?? (scalarVolumePost || (postprocess.taa && postprocess.temporal) ? 1 : this.device.kind === "webgpu" && (requiresDepthTexture || particleSceneDepthDemanded() || this.hasNativePostEffects(postprocess) || webgpuAutoExposureRequested(this.device, postprocess)) ? 1 : 4);
      // Reused across frames. It still occupies `ownedTargets[0]`, because the postprocess chain and
      // the diagnostics builder both read the forward target from that slot; the end-of-frame
      // disposal loop skips it via `isReusedTarget` so the reuse is safe.
      // 4x is admitted as an rgba16f producer that the device resolves into a
      // single-sample source when the frame is sealed (nativeDofSourceFor).
      if (nativeDofPlan && ((sampleCount !== 1 && !(sampleCount === 4 && format === "rgba16f")) || (format !== "rgba16f" && format !== "rgba32f"))) {
        throw new RenderDeviceError("Native depth of field requires single-sample HDR color and depth", "NATIVE_DOF_TARGET_UNSUPPORTED");
      }
      // W3: a WebGPU 4x target whose only depth reader is SSR keeps MSAA and a plain depth attachment (the trace reads it).
      // effects.gpuParticles depth collision samples the after-opaque depth copy, which needs a depth texture to copy from.
      const forwardDepthTexture = (requiresDepthTexture && !(nativeDofPlan && sampleCount > 1) && ((scalarVolumes.length > 0 && (scalarVolumeToneMap || scalarVolumePost)) || !webgpuMultisampledDepthServesPost(this.device, postprocess, sampleCount, this.viewScopeId)))
        || (particleSceneDepthDemanded() && !(nativeDofPlan && sampleCount > 1));
      const postScale = this.postSceneScale(postprocess, explicitRenderTarget, deferredInFrame);
      let forwardTarget = this.ensureForwardColorTarget(format, forwardDepthTexture, sampleCount, Boolean(nativeDofPlan), postScale,
        // 6.0: a selective-bloom request no longer blocks the guides. S3 is a pre-bloom stage, so selective bloom always
        // declines on an SSR frame (selectiveBloomDecline: "pre-bloom-stage:ssr"; WebGPU never serves it), and the
        // request alone sent Aura Hoops' glossy courts to the frame-wide roughness fallback (matte surfaces reflected).
        !deferredInFrame && !scalarVolumes.length && !collectGaussianSplatDraws(source).length &&
        postprocess.execution !== "cpu-deterministic" && postprocess.v2 === true &&
        needsMaterialGuides(postprocess.pipeline as PostPipelineOptions | undefined) && qrCoreGeneratorOn(rendererQrFlags(this.device)));
      // Native depth of field (5.0) owns colour attachment 1 for coverage, so
      // the 4.7.x selective signal (also attachment 1) declines on those frames.
      if (selectiveRequested && !selectiveEarlyReason && nativeDofPlan) selectiveEarlyReason = "native-depth-of-field";
      let targetBound = false;
      if (selectiveRequested && !selectiveEarlyReason) {
        this.device.setRenderTarget(forwardTarget);
        targetBound = true;
        const flags = route.legacyGraph ? withCoreOutputOff(rendererQrFlags(this.device)) : rendererQrFlags(this.device);
        selectiveEarlyReason = selectiveBloomDecline(this.device, postprocess, forwardTarget, flags, Boolean(environmentBackground), this.host.post.v2SeamDeclineFor(postprocess), source);
        // Draw-level declines (instanced, skinned, transparent, non-stock) are data checks the forward pass would reach later:
        // take them before the frame commits to the second-attachment target, so a request that cannot be served never pays for it.
        if (!selectiveEarlyReason) selectiveEarlyReason = selectiveItemsDecline(items);
        if (!selectiveEarlyReason) {
          const candidate = this.selectiveBloomCandidate(forwardTarget);
          if (candidate) {
            forwardTarget = candidate;
            selectiveCandidate = true;
            // Both draw buffers on while the frame clears; the frame turns the signal buffer off if it declines (see setSelectiveSignalDrawBuffer).
            selectiveFrame.setSignalWrite = (enabled) => setSelectiveSignalDrawBuffer(this.device, candidate, enabled);
            selectiveFrame.setSignalWrite(true);
            frameHooks.observeSelectiveBloom(selectiveFrame, (contributor) => selectiveContributorContract(contributor, this.device));
          } else {
            selectiveEarlyReason = sampleCount > 1 ? "signal-msaa-target-unavailable" : "signal-target-unavailable";
          }
        }
      }
      ownedTargets.push(forwardTarget);
      if (!targetBound || selectiveCandidate) this.device.setRenderTarget(forwardTarget);
      frameHooks.setForwardTarget(forwardTarget);
    } else if (qrOutput) {
      // C-05: the v2 scene always renders into the HDR target — also on the
      // no-effects route (§8.4: encode once, in OutputPass). The governor's
      // renderScale applies to this target only; OutputPass upsamples.
      const probed = probeHdrTargetFormat(this.device);
      const format = probed === "rgba8" ? "rgba8" : "rgba16f";
      const hdrTarget = this.ensureHdrSceneTarget(format, this.outputOptions.backgroundCoverage === true, scalarVolumes.length > 0 || (transmissionRequested && this.device.kind === "webgpu"));
      ownedTargets.push(hdrTarget);
      this.device.setRenderTarget(hdrTarget);
      frameHooks.setForwardTarget(hdrTarget);
    } else if (directTransmission) {
      directCaptureTarget = this.ensureForwardColorTarget("rgba16f", false, 1);
      ownedTargets.push(directCaptureTarget);
    }
    let frameCompleted = false;
    let benchmarkFrame: RendererBenchmarkMaskFrame | null = null;
    let benchmarkResourcesValid: (() => boolean) | null = null;
    const rasterTarget = ownedTargets[0] ?? explicitRenderTarget;
    this.recordRasterDepthStorage(rasterTarget);
    if (rasterTarget && (rasterTarget.width !== this.width || rasterTarget.height !== this.height)) frameHooks.setRasterViewportIsFull(false);
    const photometricFrame = this.photometricFrame(this.activeViewId);
    const projectedSpotFrame = this.projectedSpotFrame(this.activeViewId);
    if (!postprocess && !qrOutput && !explicitRenderTarget) this.ensureWebGPUCanvasSrgb();
    this.beginRendererDeviceFrame(this.width, this.height);
    // Lobe texture arrays are drawn inside the device frame, before any pass encodes a draw.
    this.prepareLobeTexturePacks(items);
    const passGroupDevice = this.device.kind === "webgpu"
      && typeof (this.device as { beginPassGroupBatch?: unknown }).beginPassGroupBatch === "function"
      && typeof (this.device as { endPassGroupBatch?: unknown }).endPassGroupBatch === "function"
      ? (this.device as unknown as { beginPassGroupBatch(): void; endPassGroupBatch(): void })
      : null;
    if (passGroupDevice) passGroupDevice.beginPassGroupBatch();
    const packedLoopFrame = beginPackedLoopFrame(this.device);
    let frameFailure: { readonly error: unknown } | undefined;
    const cleanupErrors: unknown[] = [];
    const cleanup = (action: () => void): void => {
      try { action(); } catch (error) { cleanupErrors.push(error); }
    };
    try {
      this.lastShadowEvidence = null;
      this.pendingShadowEvidence = null;
      if (mergedIdentities && (this.capture?.requested || !isTrustedBatchExecutionDevice(this.device) || hasForwardDrawHooks() || !hasNoBatchSensitiveHooks(rendererQrFlags(this.device)))) {
        items = logicalItems;
        mergedIdentities = false;
      }
      const beforeAdvancedCollect = prepareAdvanced ? items.map(item => ({ ...item })) : undefined;
      items = withRendererQrFlags(this.device, () => frameHooks.collect(items, collected => {
        assertPackedLoopLogicalItems(collected);
        if (clippingFrame.hasMaterialResolver) assertBatchClippingResolver(true, collected, []);
      }));
      if (prepareAdvanced) {
        const prepared = prepareAdvanced(items, advancedFrame, "after-collect", beforeAdvancedCollect);
        if (!Array.isArray(prepared)) throw new RenderDeviceError("Advanced lighting must return an item list", "ADVANCED_LIGHTING_FRAME_UNAVAILABLE");
        items = prepared;
      }
      assertPackedLoopLogicalItems(items);
      // Retain the ordered logical casters before clipping and shadow checks.
      // Provenance is fallback data, not permission to draw a physical batch.
      items = expandLogicalBatchItems(items);
      trackGeometries(this.device, items);
      assertSpriteFrameCamera(items, forwardCamera.consistent, routePost, rendererQrFlags(this.device));
      this.assertTrustedTransmissionFlags(items, transmissionFlags);
      if (!postprocess && !qrOutput && transmissionFlags.on("A3D_QR_MATERIALS_TRANSMISSION") && items.some(itemReportsTransmissionLobe) &&
          !this.directTransmissionReplaySafe([], transmissionFlags)) {
        throw new RenderDeviceError("Direct transmission cannot replay these opaque draws", "TRANSMISSION_REPLAY_UNSUPPORTED");
      }
      if (!transmissionRequested && items.some(needsTransmission)) {
        throw new RenderDeviceError("Contributor-added transmission requires a planned linear scene target", "TRANSMISSION_TARGET_PLANNING_REQUIRED");
      }
      if (directTransmission && !this.directTransmissionReplaySafe(splitForwardItems(items, cameraPosition).opaque, transmissionFlags)) {
        throw new RenderDeviceError("Direct transmission cannot replay these opaque draws", "TRANSMISSION_REPLAY_UNSUPPORTED");
      }
      selectiveRequested = selectiveRequested || (Boolean(postprocess?.bloom) && selectiveBloomRequested(postprocess, items));
      recordBloomSelection(this.canvas ?? this.device);
      setSelectiveBloomSkipped(this.canvas ?? this.device, selectiveRequested ? "not-prepared" : undefined);
      // C-28 (#90): scope the shadow-phase CPU submission for frameStats.
      // 02-S5: under A3D_QR_LIGHTING casters come from the pre-cull set
      // (frustum-culled casters rejoin); flag-off keeps the visible items only.
      const shadowPassEnabled = !explicitShadowMap && Boolean(shadowOptions && shadowOptions.enabled !== false);
      const needsShadowCasters = shadowPassEnabled || clippingFrame.hasMaterialResolver;
      let unsnapshottedShadowCasters: readonly RenderItem[] = EMPTY_RENDER_ITEMS;
      if (needsShadowCasters) {
        const flagsForShadow = rendererQrFlags(this.device);
        const culled = flagsForShadow.on("A3D_QR_LIGHTING") && collectedItems.culledShadowCasters.length > 0
          ? culledCastersReachingView(collectedItems.culledShadowCasters, items, collectedItems.cullingFrustum, shadowSunTravel(lights), flagsForShadow)
          : EMPTY_RENDER_ITEMS;
        const casters: RenderItem[] = [];
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i]!;
          if (item.castShadow !== false) casters.push(item);
        }
        for (let i = 0; i < culled.length; i += 1) {
          const item = culled[i]!;
          if (item.castShadow !== false) casters.push(item);
        }
        unsnapshottedShadowCasters = casters;
      }
      if (clippingFrame.hasMaterialResolver) assertBatchClippingResolver(true, items, unsnapshottedShadowCasters);
      clippingFrame.setCameraViewMatrix(forwardCamera.view, forwardRasterProjection(forwardCamera), [this.width, this.height]);
      items = snapshotRenderItems(items, clippingFrame.snapshot);
      const shadowCasterItems = shadowPassEnabled ? snapshotRenderItems(unsnapshottedShadowCasters, clippingFrame.snapshot) : EMPTY_RENDER_ITEMS;
      if (shadowPassEnabled) {
        for (let i = 0; i < shadowCasterItems.length; i += 1) {
          const caster = shadowCasterItems[i]!;
          if (!skipWebGPUPointDepthCaster(caster, this.device)) clippingFrame.assertShadow(caster);
        }
      }
      const preflightSplats = (clippingFrame.hasActiveGlobal() || nativeDofPlan) ? collectGaussianSplatDraws(source) : undefined;
      if (preflightSplats?.length) throw new RenderDeviceError("Gaussian splats do not yet support scene clipping", "GAUSSIAN_SPLAT_CLIPPING_UNSUPPORTED");
      assertClippedShadowContributors(shadowOptions, explicitShadowMap,
        clippingFrame.hasActiveGlobal() || items.some(itemHasActiveClipping), rendererQrFlags(this.device));
      this.beginSkinningPaletteFrame();
      const runRendererShadowMap = () => this.executeRendererShadowMap({
        shadowOptions,
        timeSeconds: frameHooks.timeSeconds,
        source,
        items: shadowCasterItems,
        lights,
        ownedTargets,
        ownedShadowPasses,
        camera: resolvedCamera?.camera,
        cameraPosition,
        frameCamera: shadowFrameCamera(cameraViewProjection, cameraPosition, forwardCamera.view, cameraDepthOf(resolvedCamera)),
        receivers: items
      });
      const rendererShadowMap = explicitShadowMap ?? (shadowPassEnabled
        ? (this.frameStatsMonitor ? this.frameStatsMonitor.scope("shadow", runRendererShadowMap) : runRendererShadowMap())
        : undefined);
      const shadowWrites = frameHooks.addPasses(this.graph, "shadows", items);
      const contactReads = shadowWrites.includes("prd02.contactShadowMask") ? ["prd02.contactShadowMask"] : [];
      // C-02/T0-06 sync-path warm, keyed on the shadow map this frame actually draws with (warming before it existed compiled no-shadow
      // variants nothing draws: 2 dead programs on a one-material scene, 4 with a skinned model).
      const programFlags = rendererQrFlags(this.device);
      const directCanvas = !postprocess && !qrOutput && !explicitRenderTarget && !this.renderingViews && qrGeneratedProgramsOn(programFlags);
      // Parallel drivers acquire the current variants during direct-canvas
      // preflight before clearing. Synchronous drivers still need the warmup
      // to cover material edits exceeding the per-frame compilation budget.
      const bootUnculledSync = this.takeBootUnculledItems(source, resolvedCamera?.layerMask, collectionDiagnostics.culledObjects, logicalItems);
      if (!directCanvas || !this.device.probe?.parallelShaderCompile || !this.submittedFrames || bootUnculledSync) {
        this.warmGeneratedProgramsSync(items, lights, environmentLighting, environmentFog, rendererShadowMap, cameraViewProjection, shadowOptions, false, prd07WarmupContext, Boolean(nativeDofPlan), bootUnculledSync);
      }
      this.lastShadowEvidence = null;
      this.pendingShadowEvidence = rendererShadowMap ? {
        shadowMap: rendererShadowMap,
        stabilize: shadowOptions?.stabilize !== false,
        shadowRenderTargetsAllocated: deviceShadowRenderTargetsAllocated(this.device),
      } : null;
      if (postprocess) {
        const forwardTarget = ownedTargets[0];
        if (!forwardTarget) {
          throw new RenderDeviceError("Renderer postprocess missing forward render target", "POSTPROCESS_TARGET_MISSING");
        }
        this.device.setRenderTarget(forwardTarget);
      } else if (qrOutput) {
        // §9.1: clear the HDR target to the linear background color (no ACES
        // pre-inversion — OutputPass owns the whole encode).
        this.device.setRenderTarget(ownedTargets[0] ?? null);
      } else {
        this.device.setRenderTarget(explicitRenderTarget ?? null);
      }
      this.inspectForwardView(postprocess || qrOutput ? ownedTargets[0] : explicitRenderTarget ?? undefined,
        explicitRenderTarget ?? undefined, items, needsMaterialGuides(postprocess?.pipeline as PostPipelineOptions | undefined));
      if (nativeDofPlan) {
        if (postprocess !== routePost || !postprocess || !nativeWebGPUDofRequested(this.device, postprocess)) {
          throw new RenderDeviceError("Native depth-of-field configuration changed during frame setup", "NATIVE_DOF_FRAME_STALE");
        }
        validateNativeDofRoute(postprocess, postprocess.pipeline as PostPipelineOptions, this.viewScopeId);
        validateWebGPUDepthOfFieldOptions((postprocess.pipeline as PostPipelineOptions).dof as Partial<DofOptions>,
          nativeDofPlan.maxGeometryDepthMeters, nativeDofPlan.skyDepthMeters);
        if (transmissionRequested || preflightSplats?.length || clippingFrame.mayClip || frameHooks.hasExtraSceneGeometry()) {
          throw new RenderDeviceError("Native depth of field does not support extra geometry or clipping", "NATIVE_DOF_SCENE_UNSUPPORTED");
        }
        const target = ownedTargets[0];
        if (!target) throw new RenderDeviceError("Native depth of field is missing its forward target", "NATIVE_DOF_TARGET_UNSUPPORTED");
        const dofSource = this.nativeDofSourceFor(target);
        const lease = this.beginNativeDofFrame(nativeDofPlan, dofSource, items, forwardCamera.projection, cameraViewProjection, dofSource !== target ? target : undefined);
        nativeDofFrame = lease.frame;
        assertNativeDofCurrent = lease.assertCurrent;
      }
      const clearColor = qrOutput && !postprocess ? this.outputClearColor ?? this.clearColor : postprocessSceneClearColor(this.device, postprocess, this.clearColor);
      if (directCanvas) this.activeRasterViewport = this.pendingViewState?.viewport ?? null;
      else this.clearAndApplyView(clearColor);
      clearSsrGuides(this.device, ownedTargets[0]);
      if (nativeDofFrame) {
        // The normal color/depth clear does not clear the independent coverage plane.
        this.device.clearRenderTarget!([0, 0, 0, 0], 1);
        frameHooks.setSceneDepthCoverage(nativeDofFrame.source.colorTextures![1]!);
        assertNativeDofCurrent!();
      }
      if (selectiveCandidate) {
        // Clear the signal immediately after the ordinary clear, before even
        // pass-planning callbacks can touch the selected target.
        const format = ownedTargets[0]!.colorTexture.format;
        const maxRadiance = format === "rgba16f" ? 65504 : 3.402823466e38;
        const gl = webgl2DeviceHost(this.device)?.gl;
        const clear = gl?.getParameter(gl.COLOR_CLEAR_VALUE) as Float32Array | undefined;
        if (!clear || clear.length < 3) {
          selectiveEarlyReason = "signal-target-unavailable";
        } else {
          const half = (value: number): number => Math.max(-maxRadiance, Math.min(maxRadiance, value)) * 0.5;
          this.device.clearRenderTarget!([half(clear[0]!), half(clear[1]!), half(clear[2]!), 1], 1);
          selectiveFrame.maxRadiance = maxRadiance;
        }
      }
      if (environmentBackground) {
        this.graph.addPass(new EnvironmentBackgroundPass({
          ...environmentBackground,
          outputColorSpace: postprocess || qrOutput ? "linear" : environmentBackground.outputColorSpace,
          // The background shader unprojects standard NDC z (-1 near, +1 far); a reversed camera is re-expressed first.
          inverseViewProjectionMatrix: environmentBackground.inverseViewProjectionMatrix ?? invertMat4(toMat4(standardViewProjection(cameraViewProjection ?? identityMat4(), cameraDepthOf(resolvedCamera)), "viewProjection")),
          shaderLibrary: this.shaderLibrary
        }));
        frameHooks.addPasses(this.graph, "background", items);
      }
      // PRD-03 Phase 4 (flag-on): >5 m of camera translation within one frame
      // is a cut — reprojection would smear everything, so seed fresh history.
      let temporalPrevVp: Float32Array | undefined;
      let rasterViewProjection: Float32Array | readonly number[] | undefined = cameraViewProjection;
      let rasterProjection: Float32Array | readonly number[] | undefined = forwardCamera.projection;
      let temporalAutoReset = false;
      if (postprocess?.temporal && (postprocess.motionBlur || postprocess.taa) && cameraPosition && rendererQrFlags(this.device).on("A3D_QR_POST")) {
        temporalAutoReset = this.temporalCameraCut(cameraPosition);
      }
      if (postprocess?.temporal && (postprocess.motionBlur || postprocess.taa)) {
        if (postprocess.execution === "cpu-deterministic" || !this.device.presentLdrPostprocess) throw new RenderDeviceError("Renderer temporal effects require native GPU presentation", "TEMPORAL_NATIVE_REQUIRED");
        if (!this.temporalHistory) {
          void this.ensureTemporalHistory().catch(() => {});
          // Defer temporal/TAA on this loading frame until TemporalHistory finishes
          // importing so WebGPU skips cleanly instead of throwing WEBGPU_TAA_INPUTS_REQUIRED.
          const { temporal: _temporal, taa: _taa, motionBlur: _motionBlur, ...restPost } = postprocess;
          postprocess = restPost;
        } else {
        const temporalTargetWidth = ownedTargets[0]?.width ?? this.width;
        const temporalTargetHeight = ownedTargets[0]?.height ?? this.height;
        const temporalHistory = this.temporalHistory;
        const temporal = withRendererQrProofAccess(this.device, this.#rendererFlagOwner, temporalHistory, this.activeViewId, this.authoredFrameId, "prepare",
          () => withBlurVelocity(temporalHistory, blurAloneReadsVelocity(postprocess!, this.viewScopeId), () => temporalHistory.prepare(this.device, temporalTargetWidth, temporalTargetHeight, items, cameraViewProjection, { ...postprocess!.temporal, ...rendererOwnedMotionOptions(postprocess!.temporal!, forwardCamera), depthNear: postprocess!.temporal!.depthNear ?? toFrameCamera(resolvedCamera, cameraViewProjection, cameraPosition)?.near ?? 0, viewId: this.activeViewId, frameId: this.authoredFrameId, jitter: Boolean(postprocess!.taa), ...((temporalAutoReset || this.activeCameraCut) ? { reset: true } : {}) })));
        temporalPrevVp = temporal.v2?.previous;
        if (temporal.v2) this.temporalViews.set(this.activeTemporalReportId, { ...(temporal.v2.resetReason ? { resetReason: temporal.v2.resetReason } : {}), motionSource: temporal.v2.motionSource, unsupportedMotion: temporal.v2.unsupportedMotion, coverage: { ...temporal.v2.coverage } });
        // PRD-03 §8.6 (flag-on): generated programs project through the
        // AuraFrame `u_viewProjection`, not the per-item MVP, so the TAA
        // sub-pixel jitter has to ride the camera matrix too — otherwise the
        // raster never moves and S5 has nothing to resolve.
        if (temporal.v2) {
          rasterViewProjection = temporal.v2.jittered;
          rasterProjection = temporalForwardProjection(forwardCamera, temporal.v2.jittered, temporal.v2.jitterClip);
        }
        items = temporal.renderItems;
        postprocess = { ...postprocess, ...(postprocess.motionBlur ? {motionBlur: { ...postprocess.motionBlur, temporal }} : {}), ...(postprocess.taa ? {taa: { ...postprocess.taa, temporal }} : {}) };
        this.device.setRenderTarget(ownedTargets[0]!);
        }
      }
      const ssaa = ssaaLevel === undefined ? undefined
        : prepareSsaa(ssaaLevel, items, rasterViewProjection ?? identityMat4(), rasterProjection);
      if (ssaa) {
        transferBloomWeightReferences(items, ssaa.items, collectedItems.bloomWeightAssignments);
        items = ssaa.items;
        rasterViewProjection = ssaa.viewProjection;
        rasterProjection = ssaa.projection;
      }
      frameHooks.setRasterViewProjectionMatrix(rasterViewProjection);
      const gaussianSplats = preflightSplats ?? collectGaussianSplatDraws(source);
      // XR captures from the eye-local opaque target. An arbitrary output override still has no capture mapping.
      if (transmissionRequested && !(xrEyeViewport(source) && ownedTargets[0]) &&
          (!this.device.hasDefaultOutputOverride || this.device.hasDefaultOutputOverride())) {
        throw new RenderDeviceError("Transmission requires a verified default output without a persistent viewport or external framebuffer", "TRANSMISSION_VIEWPORT_UNSUPPORTED");
      }
      if (transmissionRequested && this.activeRasterViewport && (this.activeRasterViewport.x !== 0 || this.activeRasterViewport.y !== 0 || this.activeRasterViewport.width !== this.width || this.activeRasterViewport.height !== this.height)) {
        throw new RenderDeviceError("Transmission does not support partial viewports", "TRANSMISSION_VIEWPORT_UNSUPPORTED");
      }
      const contributorFlags = route.legacyGraph ? withCoreOutputOff(transmissionFlags) : transmissionFlags;
      const hasTransparentQueues = frameContributors(contributorFlags).some((contributor) =>
        contributor.phases.includes("transparent") && contributor.transparentItems !== undefined);
      // Transmission, splats and volumes keep the native opaque pass: it writes the shared HDR scene colour and
      // depth, which the transmission capture, the opaque-depth copy and the splat/volume composites then read
      // exactly as after the forward opaque pass (see deferredInterleavedOpaquePass).
      const deferredOpaqueEligible = deferredInFrame;
      const weightedRequested = !(source instanceof Scene) && !isIterable(source) && source.transparencyMode === "weighted";
      this.lastTransparency = weightedRequested ? { mode: "sorted", code: "WEIGHTED_TRANSPARENCY_FRAME_UNSUPPORTED", reason: "The frame or transparent group is not eligible for weighted rendering." } : null;
      const weightedPass = weightedRequested ? this.prepareWeightedTransparency(source, items, ownedTargets[0], {
        items: [], frameContext: frameHooks.frameContext(items), lights, environmentLighting, environmentFog,
        shadowMap: rendererShadowMap, cameraPosition, cameraViewMatrix: forwardCamera.view,
        cameraViewProjectionMatrix: rasterViewProjection,
        auraFrameCamera: rasterProjection ? { projectionMatrix: rasterProjection } : undefined,
        customFrameCamera: rasterCustomCamera(resolvedCamera, forwardCamera.projection, rasterProjection),
        timeSeconds: frameHooks.timeSeconds, outputColorSpace: "linear", shaderLibrary: this.shaderLibrary,
        qualityTier: this.liveQualityTier()?.settings
      }, Object.entries({ benchmark: this.benchmarkMaskArmed, staticUnlitCapture: this.staticUnlitCaptureDepth })
        .filter(([, v]) => Boolean(v)).map(([k]) => k)) : undefined;
      placeContactProducers(frameHooks, this.graph);
      if (qrOutput || gaussianSplats.length > 0 || scalarVolumes.length > 0 || transmissionRequested || weightedPass || hasTransparentQueues || sceneDepthReaders) {
        // §9.1 v2 frame order: opaque → after-opaque (scene-depth copy,
        // contributors) → transmission → transmissive → transparent (engine
        // items + contributor TransparentQueueItems interleaved by sortDepth)
        // → after-transparent.
        const hdrTarget = ownedTargets[0] ?? null;
        const coverage = qrOutput && this.outputOptions.backgroundCoverage === true;
        const splatView = resolvedCamera?.viewMatrix ?? resolvedCamera?.shaderViewMatrix;
        const splitCamera = gaussianSplats.length && splatView ? cameraPositionFromViewMatrix(splatView) : cameraPosition;
        const split = splitForwardItems(items, splitCamera ?? undefined, sorting);
        const phaseOrder = planForwardPhaseOrder(items, split, transmissionRequested);
        const forwardContext = frameHooks.frameContext(items);
        const shared: ForwardPassOptions = {
          items: phaseOrder.opaque,
          sorting,
          onPendingProgramDraw: this.recordPendingProgramDraw,
          sortCameraPosition: splitCamera ?? undefined,
          photometricFrame,
          projectedSpotFrame,
          disableCombinedDraw: clippingFrame.hasMaterialResolver || !!sorting,
          frameContext: forwardContext,
          lights,
          environmentLighting,
          environmentFog,
          inputColorResource: environmentBackground ? ENVIRONMENT_BACKGROUND_COLOR_RESOURCE : undefined,
          shadowMap: rendererShadowMap,
          cameraPosition,
          cameraViewMatrix: forwardCamera.view,
          cameraViewProjectionMatrix: rasterViewProjection,
          // SH-02: `material.custom` frame built-ins (u_projectionMatrix, u_time).
          auraFrameCamera: rasterProjection ? { projectionMatrix: rasterProjection } : undefined,
          customFrameCamera: rasterCustomCamera(resolvedCamera, forwardCamera.projection, rasterProjection),
          timeSeconds: frameHooks.timeSeconds,
          outputColorSpace: postprocess || qrOutput ? "linear" : "srgb",
          shaderLibrary: this.shaderLibrary,
          backgroundCoverage: coverage,
          qualityTier: this.liveQualityTier()?.settings,
          clusteredLighting: this.clusteredLighting,
          clusteredLightingPool: this.device.kind === "webgpu" ? (this.clusteredLightingPool ??= new ClusteredForwardTexturePool()) : undefined
        };
        // The graph enforces unique names + single-producer writes; per-phase
        // resources chain the order, and `aura.scene.color` is written once —
        // by the final interleaved transparent pass.
        const opaqueColorResource = qrOutput ? "aura.scene.color.opaque" : "color";
        let captureReads: string[];
        if (directTransmission && directCaptureTarget) {
          if (!this.directTransmissionReplaySafe(phaseOrder.opaque, transmissionFlags) || frameHooks.hasExtraSceneGeometry()) throw new RenderDeviceError("Direct transmission cannot replay these opaque draws or contributor passes", "TRANSMISSION_REPLAY_UNSUPPORTED");
          if (this.activeRasterViewport || phaseOrder.opaque.some(item => item.onBeforeRender)) {
            throw new RenderDeviceError("Direct transmission cannot replay viewport or per-draw callbacks", "TRANSMISSION_REPLAY_UNSUPPORTED");
          }
          this.graph.addPass(this.directTransmissionPrepass(directCaptureTarget, shared, environmentBackground, rasterViewProjection, contactReads));
          const opaque = new ForwardPass({ ...shared, framePass: { name: "prd01.opaque", reads: ["prd04.transmission.color", ...contactReads], writes: [opaqueColorResource] } });
          this.graph.addPass(this.checkedDirectReplayPass(opaque, phaseOrder.opaque));
          frameHooks.addPasses(this.graph, "after-opaque", items);
          if (frameHooks.hasPasses("background") || frameHooks.hasPasses("after-opaque")) {
            throw new RenderDeviceError("Direct transmission cannot replay contributor color passes", "TRANSMISSION_REPLAY_UNSUPPORTED");
          }
          frameHooks.setForwardTarget(directCaptureTarget);
          frameHooks.setOutputColorSpace("linear");
          const blackboard = frameHooks.frameContext(items).blackboard;
          blackboard.set("prd01.opaqueColorResource", "prd04.direct-linear-opaque");
          let writes: readonly string[];
          try {
            writes = frameHooks.addPasses(this.graph, "transmission", items, pass => this.bindTransmissionPassTarget(pass, directCaptureTarget!, blackboard));
          } finally {
            frameHooks.setForwardTarget(null);
            frameHooks.setOutputColorSpace("srgb");
            blackboard.set("prd01.opaqueColorResource", opaqueColorResource);
          }
          captureReads = writes.includes("prd04.transmission.color") ? ["prd04.transmission.color"] : [];
          if (!captureReads.length) throw new RenderDeviceError("Direct transmission capture is unavailable", "TRANSMISSION_CAPTURE_UNAVAILABLE");
        } else {
          const forward = new ForwardPass({ ...shared, framePass: { name: "prd01.opaque", reads: contactReads, writes: [opaqueColorResource] } });
          // Admit all collected engine items, not just the opaque partition:
          // unsupported alpha/depth still falls back for the entire frame.
          const deferred = deferredOpaqueEligible ? this.deferredInterleavedOpaquePass({ forward,
            forwardFor: subset => new ForwardPass({ ...shared, items: subset, framePass: { name: "prd01.opaque.hybrid", reads: contactReads, writes: [opaqueColorResource] } }),
            items, target: ownedTargets[0], postprocess, qrOutput, frameContext: forwardContext, lights,
            environment: environmentLighting, fog: environmentFog, shadow: rendererShadowMap, background: environmentBackground,
            cameraPosition, viewProjection: rasterViewProjection }, phaseOrder.opaque, phaseOrder.transmission) : undefined;
          this.graph.addPass(deferred ?? forward);
          const depthCopySource = hdrTarget?.depthTexture || hdrTarget?.multisampledDepthTexture ? hdrTarget
            : hdrTarget || scalarVolumes.length ? null : particleDepthCopyFromExplicitTarget(explicitRenderTarget);
          if (depthCopySource) {
            const depthCopy = this.ensureSceneDepthCopy(depthCopySource.width, depthCopySource.height, depthCopySource.depthStorage ?? "fixed");
            frameHooks.setSceneDepthCopy(depthCopy);
            const copyPass = new SceneDepthCopyPass(depthCopySource, depthCopy, [opaqueColorResource], () => frameHooks.setSceneDepthCopy(null));
            this.graph.addPass(scalarVolumes.length ? withScalarVolumeDepthGuard(copyPass, scalarVolumes, this.device,
              scalarVolumeGeneration, () => frameHooks.setSceneDepthCopy(null)) : copyPass);
          } else if (scalarVolumes.length) {
            throw new RenderDeviceError("Scalar volumes require an opaque-depth copy", "SCALAR_VOLUME_DEPTH_COPY_UNAVAILABLE");
          }
          const afterOpaqueBarriers: string[] = [];
          prepareVolumeMask(shared, forwardContext);
          frameHooks.addPasses(this.graph, "after-opaque", items, transmissionRequested ? pass => {
            const barrier = `a3d.internal.transmission.after-opaque.${afterOpaqueBarriers.length}`;
            afterOpaqueBarriers.push(barrier);
            return withGraphDependencies(pass, [], [barrier]);
          } : undefined);
          frameHooks.frameContext(items).blackboard.set("prd01.opaqueColorResource", opaqueColorResource);
          const writes = frameHooks.addPasses(this.graph, "transmission", items, transmissionRequested ? pass =>
            pass.writes.includes("prd04.transmission.color") ? withGraphDependencies(pass, afterOpaqueBarriers) : pass : undefined);
          captureReads = writes.includes("prd04.transmission.color") ? ["prd04.transmission.color"] : [];
        }
        let lastColorResource = opaqueColorResource;
        if (phaseOrder.transmission.length > 0) {
          lastColorResource = "aura.scene.color.transmission";
          this.graph.addPass(new ForwardPass({
            ...shared,
            items: phaseOrder.transmission,
            framePass: { name: "prd01.transmission", reads: [opaqueColorResource, ...captureReads], writes: [lastColorResource] }
          }));
        }
        frameHooks.addTransparentContributorPasses(this.graph, items);
        const { ctx: contributorCtx, queues } = frameHooks.transparentQueues(items);
        const volumeRuns = this.scalarVolumeRuns(scalarVolumes, source, resolvedCamera, scalarVolumeCameraPosition, scalarVolumeGeneration);
        const transparentQueues = [...queues, ...volumeRuns];
        const splatRuns = this.gaussianSplatRuns(gaussianSplats, source, resolvedCamera, postprocess, qrOutput, phaseOrder.transparent.filter(entry => Number.isFinite(entry.sortDepth)), transparentQueues);
        assertForwardPhaseOrder(phaseOrder, frameHooks, contributorFlags, queues, [...transparentQueues, ...splatRuns]);
        const transparentReads = [lastColorResource, ...captureReads, ...(scalarVolumes.length ? ["aura.scene.depth.copy"] : [])];
        this.graph.addPass(weightedPass
          ? weightedPass({ reads: transparentReads, queues: [...transparentQueues, ...splatRuns], contributorContext: contributorCtx })
          : new InterleavedTransparentPass({ ...shared, items: [] }, phaseOrder.transparent, [...transparentQueues, ...splatRuns], contributorCtx, transparentReads));
        frameHooks.addPasses(this.graph, "after-transparent", items);
      } else {
        const forwardContext = frameHooks.frameContext(items);
        const forwardOptions: ForwardPassOptions = {
          items,
          sorting,
          onPendingProgramDraw: this.recordPendingProgramDraw,
          ...(assertNativeDofCurrent ? { nativeDepthCoverage: { assertCurrent: assertNativeDofCurrent } } : {}),
          photometricFrame,
          projectedSpotFrame,
          disableCombinedDraw: clippingFrame.hasMaterialResolver || !!sorting,
          framePass: contactReads.length ? { name: "forward", reads: contactReads, writes: ["color"] } : undefined,
          frameContext: forwardContext,
          lights,
          environmentLighting,
          environmentFog,
          inputColorResource: environmentBackground ? ENVIRONMENT_BACKGROUND_COLOR_RESOURCE : undefined,
          shadowMap: rendererShadowMap,
          cameraPosition,
          cameraViewMatrix: forwardCamera.view,
          cameraViewProjectionMatrix: rasterViewProjection,
          // SH-02: `material.custom` frame built-ins (u_projectionMatrix, u_time).
          auraFrameCamera: rasterProjection ? { projectionMatrix: rasterProjection } : undefined,
          customFrameCamera: rasterCustomCamera(resolvedCamera, forwardCamera.projection, rasterProjection),
          timeSeconds: frameHooks.timeSeconds,
          outputColorSpace: postprocess ? "linear" : "srgb",
          shaderLibrary: this.shaderLibrary,
          ...(selectiveRequested ? { selectiveBloom: selectiveFrame } : {})
        };
        const forward = new ForwardPass(forwardOptions);
        this.authorizeStaticUnlitPairFrame(forward, source, Boolean(postprocess || deferredInFrame || nativeDofPlan
          || environmentBackground || environmentFog || explicitRenderTarget || (shadowOptions && !compilerFrameShadowDisabled(source, shadowOptions)) || explicitShadowMap || rendererShadowMap
          || clippingFrame.mayClip || clippingFrame.hasMaterialResolver || prepareAdvanced || contactReads.length
          || photometricFrame || projectedSpotFrame));
        const deferred = deferredInFrame ? this.deferredOpaquePass({ forward,
          forwardFor: subset => new ForwardPass({ ...forwardOptions, items: subset, framePass: { name: "forward.hybrid", reads: contactReads, writes: ["color"] } }),
          items, target: ownedTargets[0], postprocess, qrOutput, frameContext: forwardContext, lights,
          environment: environmentLighting, fog: environmentFog, shadow: rendererShadowMap, background: environmentBackground,
          cameraPosition, viewProjection: rasterViewProjection }) : undefined;
        if (selectiveRequested && postprocess && ownedTargets[0]) {
          const flags = route.legacyGraph ? withCoreOutputOff(rendererQrFlags(this.device)) : rendererQrFlags(this.device);
          // The native deferred opaque pass (5.0) does not draw through ForwardPass's signal checks.
          const reason = selectiveEarlyReason ?? (deferredInFrame ? "deferred-drawing-path" : !selectiveCandidate ? "target-not-selected" :
            this.prepareSelectiveBloom(forward, selectiveFrame, postprocess, flags, Boolean(environmentBackground), ownedTargets[0], source));
          // A late decline keeps the chosen target but its draws are ordinary programs: signal buffer off before any of them runs.
          if (selectiveCandidate && reason !== null) selectiveFrame.setSignalWrite?.(false);
          setSelectiveBloomSkipped(this.canvas ?? this.device, reason ?? undefined);
        }
        this.graph.addPass(deferred ?? forward);
        frameHooks.addPasses(this.graph, "after-opaque", items);
        frameHooks.frameContext(items).blackboard.set("prd01.opaqueColorResource", "color");
        frameHooks.addPasses(this.graph, "transmission", items);
        frameHooks.addPasses(this.graph, "transparent", items);
        frameHooks.addPasses(this.graph, "after-transparent", items);
      }
      if (clippingFrame.hasActiveGlobal() && frameHooks.hasExtraSceneGeometry()) {
        if (rendererQrFlags(this.device).on("A3D_QR_STRICT")) {
          throw new RenderDeviceError("Scene clipping cannot yet cover contributor-owned geometry", "SCENE_CLIPPING_CONTRIBUTOR_UNSUPPORTED");
        }
        warnClippingContributorsDegradedOnce();
      }
      placeContactProducers(frameHooks, this.graph);
      if (contactReads.length) {
        let replayDetail: string | undefined;
        const degradeReason = !frameHooks.contactGraphIsSafe() ? "unverified-graph-passes"
          : gaussianSplats.length > 0 ? "gaussian-splats"
          : scalarVolumes.length > 0 ? "scalar-volumes"
          : !isTrustedDefaultShaderLibrary(this.shaderLibrary) ? "custom-shader-library"
          : (replayDetail = forwardContactGuards().frameUnsafeReason(items, rendererQrFlags(this.device), rendererQrFlags(this.device).on("A3D_QR_STRICT"))) !== undefined ? "unverified-draw-participants" : undefined;
        if (degradeReason) {
          // The producer pass stays in the graph (the mask resource keeps its writer), but it publishes nothing:
          // the forward draws run without the mask. Only strict mode keeps the old hard failure.
          setContactShadowMask(this.device, undefined);
          const blackboard = frameHooks.frameContext(items).blackboard;
          blackboard.delete("prd02.contactShadowMask");
          if (rendererQrFlags(this.device).on("A3D_QR_STRICT")) {
            throw new RenderDeviceError("Contact shadows require verified graph passes and depth participants", "CONTACT_SHADOW_DEPTH_UNSUPPORTED", { reason: degradeReason });
          }
          blackboard.set(CONTACT_SHADOW_DEGRADED_KEY, degradeReason);
          warnContactShadowDegradedOnce(degradeReason, replayDetail);
        }
      }
      if (this.benchmarkMaskArmed) {
        benchmarkFrame = this.makeBenchmarkMaskFrame({ items, viewProjection: rasterViewProjection, layerMask: resolvedCamera?.layerMask, cameraPosition, postprocess, output: explicitRenderTarget, mergedIdentities, hasExtraSceneGeometry: frameHooks.hasExtraSceneGeometry() || scalarVolumes.length > 0, hasSplats: gaussianSplats.length > 0 });
        if ("items" in benchmarkFrame) {
          try { benchmarkResourcesValid = benchmarkResourceGuard(items, this.device); }
          catch { benchmarkFrame = { unsupported: "submitted geometry or materials cannot be snapshotted" }; }
        }
      }
      // C-28 (#90): scope the forward-phase CPU submission for frameStats.
      const directPreflightEligible = directCanvas && !ssaa && !nativeDofPlan && !transmissionRequested && !clippingFrame.mayClip
        && !frameHooks.hasExtraSceneGeometry() && gaussianSplats.length === 0 && scalarVolumes.length === 0
        && !selectiveRequested && !hasForwardDrawHooks() && !this.device.contextLost && !this.device.disposed;
      const hasVolumetricActive = cleanupFrameContext.blackboard.has("prd07.volumetric.active");
      const skipDirectPreflight = directPreflightEligible && this.submittedFrames > 0 && !this.lastDirectPreflightHeld
        && this.lastDirectPreflightState !== null
        && this.matchesDirectPreflightLive(
          this.lastDirectPreflightState, items, lights, environmentLighting, environmentFog, rendererShadowMap,
          programFlags, contactReads.length > 0, Boolean(photometricFrame), Boolean(projectedSpotFrame), hasVolumetricActive
        );
      const directSnapshot = skipDirectPreflight
        ? this.lastDirectPreflightState
        : directPreflightEligible
          ? this.buildDirectPreflightSnapshot(items, lights, environmentLighting, environmentFog, rendererShadowMap, programFlags,
              contactReads.length > 0, Boolean(photometricFrame), Boolean(projectedSpotFrame), hasVolumetricActive)
          : null;
      let readyToDraw: boolean;
      if (!directCanvas) {
        readyToDraw = true;
      } else if (skipDirectPreflight) {
        this.clearAndApplyView(clearColor);
        readyToDraw = true;
      } else {
        readyToDraw = this.preflightDirectCanvas(priorMissCount, clearColor);
      }
      if (readyToDraw) {
        const draw = () => {
          this.executeSceneSamples(ssaa, ownedTargets[0], clearColor, frameHooks);
          this.drawDeferredMotion(postprocess, ownedTargets[0], ssaa !== undefined);
        };
        if (this.frameStatsMonitor) this.frameStatsMonitor.scope("forward", draw);
        else draw();
      }
      // Offscreen routes can also discover pending draws during graph execution.
      const holdOutput = !readyToDraw || (Boolean(directCanvas || postprocess || qrOutput || this.renderingViews) && this.holdOutputOnPendingPrograms(priorMissCount));
      if (directCanvas) {
        this.lastDirectPreflightHeld = holdOutput;
        this.lastDirectPreflightState = !holdOutput && directSnapshot ? directSnapshot : null;
      }
      const captureHdr = this.capture?.requested ? () => this.resolveFrameCapture(ownedTargets[0], {
        items, sorting, cameraPosition, cameraViewMatrix: forwardCamera.view, cameraViewProjectionMatrix: rasterViewProjection,
        auraFrameCamera: rasterProjection ? { projectionMatrix: rasterProjection } : undefined,
        timeSeconds: frameHooks.timeSeconds, frameContext: frameHooks.frameContext(items)
      }, Boolean(explicitRenderTarget), !(nativeDofFrame || ssaa || gaussianSplats.length || scalarVolumes.length || frameHooks.hasExtraSceneGeometry())) : undefined;
      if (!holdOutput && nativeDofFrame) {
        assertNativeDofCurrent!();
        this.device.sealNativeDepthOfFieldFrame!(nativeDofFrame);
        if (!this.device.validateNativeDepthOfFieldFrame!(nativeDofFrame, nativeDofFrame.source)) {
          throw new RenderDeviceError("Native depth-of-field coverage proof is unavailable", "NATIVE_DOF_FRAME_STALE");
        }
        // A 4x producer was resolved into the frame source; post reads that slot.
        if (ownedTargets[0] !== nativeDofFrame.source) ownedTargets[0] = nativeDofFrame.source;
      }
      if (!holdOutput && postprocess) {
        bindPostContactFrame(diagnosticToken, frameHooks.frameContext(items));
        postprocess = bindRendererSsrProjection(postprocess, cameraViewProjection ?? identityMat4());
        const frameCamera = toFrameCamera(resolvedCamera, cameraViewProjection, cameraPosition);
        postprocess = {
          ...postprocess,
          cameraFrame: frameCamera && temporalPrevVp ? { ...frameCamera, previousViewProjectionMatrix: temporalPrevVp } : frameCamera,
          postFrameContext: {
            source,
            items,
            scopeId: this.viewScopeId,
            viewId: this.activeViewId,
            frameId: this.authoredFrameId,
            noiseFrameId: this.authoredFrameId - this.redrawnFrames,
            timeSeconds: frameHooks.timeSeconds,
            diagnosticToken,
            cameraCut: this.activeCameraCut || temporalAutoReset,
            ...(nativeDofFrame ? { nativeDepthOfFieldFrame: nativeDofFrame } : {}),
            ...(!nativeDofFrame && this.nativeDofRoute ? { nativeDepthOfFieldRoute: this.nativeDofRoute } : {}),
            sceneDepth: {
              texture: ownedTargets[0]?.depthTexture ?? null,
              available: (ownedTargets[0]?.depthTexture ?? null) !== null,
              linearize: {
                near: frameCamera?.near ?? 0.1,
                far: frameCamera?.far ?? 1000,
                orthographic: frameCamera?.projection === "orthographic",
                // Custom depth consumers decode with the frame's convention.
                ...(frameCamera?.depth ? { depth: frameCamera.depth } : {}),
                ...(frameCamera?.projectionMatrixInverse ? { projectionMatrixInverse: frameCamera.projectionMatrixInverse } : {})
              }
            }
          }
        };
        // C-28 (#91): the post-hdr contributors and the postprocess chain report
        // under the "post" scope (lane 03 owns the chain internals).
        this.scopePost(() => {
          this.inspectContributorPhase("post-hdr", () => frameHooks.runPhase("post-hdr", items, postprocess !== undefined));
          if (nativeDofFrame) assertNativeDofCurrent!();
          assertScalarVolumeFrameCurrent(scalarVolumes, this.device, scalarVolumeGeneration);
          postprocess = this.finishSelectiveBloom(postprocess!, selectiveFrame, selectiveRequested, route.legacyGraph ? withCoreOutputOff(rendererQrFlags(this.device)) : rendererQrFlags(this.device), Boolean(environmentBackground), ownedTargets[0], source);
          if (selectiveRequested) recordBloomSelection(this.canvas ?? this.device, collectedItems.logicalItems,
            postSkippedReasons(this.canvas ?? this.device).find(reason => reason.startsWith("POST_SELECTIVE_BLOOM_UNAVAILABLE:")));
          postprocess = bindGodRayShadow(postprocess, rendererShadowMap, shadowSunTravel(lights), reason => recordPostSkipped(reason, diagnosticToken));
          postprocess = this.withPostRenderScale(postprocess!, ownedTargets[0]);
          captureHdr?.();
          this.withNativePostRendererPass(diagnosticToken, () => this.executePostprocess(postprocess!, ownedTargets, explicitRenderTarget));
        });
        if (postprocess.temporal && (postprocess.motionBlur || postprocess.taa)) this.stageTemporalHistory(Boolean(postprocess.taa));
      } else if (!holdOutput && qrOutput) {
        this.scopePost(() => this.inspectContributorPhase("post-hdr", () => frameHooks.runPhase("post-hdr", items, true)));
        assertScalarVolumeFrameCurrent(scalarVolumes, this.device, scalarVolumeGeneration);
        captureHdr?.();
        this.inspectPhase("output", ["scene.hdr"], ["output"], () => this.executeOutputPass(frameHooks, items, ownedTargets[0] ?? null, explicitRenderTarget));
      }
      if (!holdOutput) {
        this.inspectContributorPhase("after-output", () => frameHooks.runPhase("after-output", items));
        if (benchmarkFrame && frameHooks.hasExtraSceneGeometry()) benchmarkFrame = { unsupported: "additional contributor geometry is unsupported" };
        frameCompleted = true;
      }
    } catch (error) {
      frameFailure = { error };
      this.lastShadowEvidence = null;
      this.pendingShadowEvidence = null;
      cleanup(() => consumeTaaHistoryWritten(this.viewScopeId, this.activeViewId, this.authoredFrameId));
      cleanup(() => consumePostV2Presented(this.viewScopeId, this.activeViewId, this.authoredFrameId));
      if (this.activePostEffectSignatures.has(this.activeViewId)) {
        cleanup(() => this.releasePostEffectView(this.activeViewId));
      }
      if (postprocess?.temporal) {
        cleanup(() => this.temporalHistory?.reset("camera-cut", this.activeViewId));
        this.lastTemporalCameraPosition.delete(this.activeViewId);
      }
      throw error;
    } finally {
      const frameContext = cleanupFrameContext;
      const transmission: { value?: ReturnType<typeof prd04TransmissionDiagnostics> } = {};
      if (passGroupDevice) cleanup(() => { if (!this.device.disposed) passGroupDevice.endPassGroupBatch(); });
      cleanup(() => { if (!this.device.disposed) this.device.resetFrameView?.(); });
      cleanup(() => this.finishInspectedView());
      cleanup(() => closeFrameInspectionView(frameContext.blackboard));
      cleanup(() => { transmission.value = prd04TransmissionDiagnostics(frameContext); });
      cleanup(() => frameHooks.setSceneDepthCopy(null));
      cleanup(() => frameHooks.setSceneDepthCoverage(null));
      cleanup(() => { if (nativeDofFrame) this.device.cancelNativeDepthOfFieldFrame?.(nativeDofFrame); });
      cleanup(() => releaseTransmissionFrame(frameContext));
      cleanup(() => {
        if (transmission.value) this.transmissionViews.set(this.activeViewId, { frameId: this.authoredFrameId, diagnostics: frameCompleted ? transmission.value : { ...transmission.value, targetActive: false, mipCount: 0 } });
      });
      cleanup(() => {
        if (this.temporalHistory) this.temporalHistory.endDeviceFrame(this.device, this.activeViewId, this.authoredFrameId, frameCompleted);
        else this.device.endFrame();
      });
      cleanup(() => this.finishPhotometricFrame(photometricFrame));
      cleanup(() => this.finishProjectedSpotFrame(projectedSpotFrame));
      cleanup(() => this.finishPackedLoopFrame(packedLoopFrame));
      cleanup(() => {
        if (this.resolutionGovernor && this.frameStatsMonitor) {
          const frameSample = this.frameStatsMonitor.end();
          this.resolutionGovernor.sample(frameSample.intervalMs, frameSample.gpuMs);
        }
      });
      for (const shadowPass of ownedShadowPasses) {
        cleanup(() => shadowPass.dispose());
      }
      for (const target of ownedTargets) {
        // The reused forward-color target outlives the frame; disposing it here would reintroduce a
        // per-frame allocation.
        cleanup(() => { if (!this.isReusedTarget(target)) target.dispose(); });
      }
      throwRendererFrameCleanupFailures(frameFailure, cleanupErrors);
    }
    if (frameCompleted && this.benchmarkMaskArmed && benchmarkFrame) {
      this.lastBenchmarkMaskFrame = benchmarkResourcesValid && !benchmarkResourcesValid() ? { unsupported: "submitted resources changed during the frame" } : benchmarkFrame;
      this.benchmarkMaskResourcesValid = benchmarkResourcesValid;
    }
    if (frameCompleted && !this.renderingViews) this.markFrameSubmitted();
    return this.buildFrameDiagnostics(cleanupFrameContext, frameCompleted, collectionDiagnostics, postprocess, ownedTargets, postprocessTargetFormat, nativeDofFrame);
  }
  renderAsync(input: RendererInput): Promise<RenderDeviceDiagnostics>;
  renderAsync(source: RenderSource | Iterable<RenderItem> | Scene, camera?: CameraLike): Promise<RenderDeviceDiagnostics>;
  async renderAsync(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera?: CameraLike): Promise<RenderDeviceDiagnostics> {
    this.assertAlive();
    if (this.renderingAuthoredPass) throw new RenderDeviceError("Renderer is already rendering a frame", "TEMPORAL_FRAME_BUSY");
    this.renderingAuthoredPass = true;
    let completedFrame: PendingAuthoredFrame | undefined;
    let renderFailure: { readonly error: unknown } | undefined;
    try {
      let diagnostics: RenderDeviceDiagnostics | undefined;
      const { operation, owned } = takePrd07RendererOperation(this);
      const restoreFlags = this.bindPrd07OperationFlags(operation, owned);
      let flagFailure: { readonly error: unknown } | undefined;
      try {
        this.activePrd07Operation = operation;
        let operationFailure: { readonly error: unknown } | undefined;
        try {
          const trace = this.beginFrameInspection();
          let inspectionFailure: { readonly error: unknown } | undefined;
          try {
            diagnostics = await this.renderAsyncWithInspection(sourceOrInput, camera);
            completedFrame = this.pendingAuthoredFrame;
          } catch (error) {
            inspectionFailure = { error };
            throw error;
          } finally {
            finishRendererFrameCleanup(inspectionFailure, () => this.finishFrameInspection(trace, diagnostics));
          }
        } catch (error) {
          operationFailure = { error };
          throw error;
        } finally {
          this.activePrd07Operation = undefined;
          finishRendererFrameCleanup(operationFailure, () => { if (owned) endPrd07RendererOperation(operation); });
        }
        // Keep the frame's flags bound until its sealed proof is consumed.
        this.assertAuthoredFrameCurrent(completedFrame);
        this.completeAuthoredPass(completedFrame);
      } catch (error) {
        flagFailure = { error };
        throw error;
      } finally {
        finishRendererFrameCleanup(flagFailure, restoreFlags);
      }
      const finalized = withPendingProgramDraws(diagnostics!, completedFrame);
      if (this.lastFrameDiagMeta) this.lastFrameDiagMeta.pendingProgramDraws = finalized.pendingProgramDraws;
      return finalized;
    } catch (error) {
      const cleanupErrors: unknown[] = [];
      try { if (completedFrame) this.abortAuthoredFrame(completedFrame); } catch (cleanup) { cleanupErrors.push(cleanup); }
      try { this.failTransmissionDiagnostics(); } catch (cleanup) { cleanupErrors.push(cleanup); }
      const failure = cleanupErrors.length
        ? new AggregateError([error, ...cleanupErrors], "Renderer frame and cleanup failed", { cause: error })
        : error;
      renderFailure = { error: failure };
      throw failure;
    } finally {
      finishRendererFrameCleanup(renderFailure, () => this.finishTemporalPassCleanup());
    }
  }

  private async renderAsyncWithInspection(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera?: CameraLike): Promise<RenderDeviceDiagnostics> {
    this.trackBatchSource(isRendererInput(sourceOrInput) ? sourceOrInput.source : sourceOrInput);
    const views = collectRendererViews(sourceOrInput);
    const frame = this.beginAuthoredFrame(sourceOrInput);
    try {
    this.lastDrawingPath = null;
    this.temporalViews.clear();
    const nativeStartedAt = inspectionNow();
    const selected = withRendererQrFlags(this.device, () => this.selectDrawingPath(sourceOrInput, camera, views));
    if (selected.rendered) {
      this.recordNativeDeviceFrame(nativeStartedAt, selected.rendered);
      this.assertAuthoredFrameCurrent(frame);
      return selected.rendered;
    }
    sourceOrInput = selected.input;
    let diagnostics: RenderDeviceDiagnostics;
    if (views) {
      diagnostics = await this.renderViewsAsync(sourceOrInput, camera, views);
    } else {
      this.pendingViewState = collectSingleViewState(sourceOrInput);
      this.activeViewId = this.singleViewHistoryId(normalizeRendererInput(sourceOrInput, camera).source);
      try {
        diagnostics = await this.adoptExplicitTargetSizeAsync(
          normalizeRendererInput(sourceOrInput, camera).source,
          () => this.renderAsyncFrame(sourceOrInput, camera, selected.deferredInFrame)
        );
      } finally {
        this.pendingViewState = null;
        this.activeViewId = "single";
      }
    }
    const drawingPath = this.lastDrawingPath ?? selected.diagnostics;
    this.lastDrawingPath = drawingPath;
    const temporal = this.temporalDiagnostics();
    if (this.lastFrameDiagMeta) {
      this.lastFrameDiagMeta.drawingPath = drawingPath;
      this.lastFrameDiagMeta.temporal = temporal;
    }
    const result = { ...diagnostics, drawingPath, ...temporal };
    this.assertAuthoredFrameCurrent(frame);
    return result;
    } catch (error) {
      try { this.abortAuthoredFrame(frame); } catch (cleanup) { throwRendererFrameCleanupFailures({ error }, [cleanup]); }
      throw error;
    }
  }

  private async renderAsyncFrame(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera?: CameraLike, deferredInFrame = false,
    preparedCamera?: PreparedViewCamera): Promise<RenderDeviceDiagnostics> {
    const view = beginPrd07RendererView(this.activePrd07Operation, this.activeViewId, this.authoredFrameId);
    let failure: { readonly error: unknown } | undefined;
    try {
      return await this.renderAsyncFrameWithPrd07View(sourceOrInput, camera, deferredInFrame, view, preparedCamera);
    } catch (error) {
      failure = { error };
      throw error;
    } finally {
      finishRendererFrameCleanup(failure, () => endPrd07RendererView(view));
    }
  }

  private async renderAsyncFrameWithPrd07View(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene, camera: CameraLike | undefined,
    deferredInFrame: boolean, prd07View: Prd07RendererView | undefined, preparedCamera?: PreparedViewCamera): Promise<RenderDeviceDiagnostics> {
    this.assertAlive();
    const sorting = isRendererInput(sourceOrInput) ? sourceOrInput.sorting : undefined;
    const priorMissCount = this.pendingAuthoredFrame?.pendingProgramDraws?.count ?? 0;
    this.transmissionViews.delete(this.activeViewId);
    const diagnosticToken = postDiagnostics.begin(this.viewScopeId, this.activeViewId, this.authoredFrameId);
    this.frameStatsMonitor?.begin(typeof performance !== "undefined" ? performance.now() : Date.now());
    // T0-06: reset the per-frame sync-compile bound for this render.
    {
      const flags = rendererQrFlags(this.device);
      if (qrGeneratedProgramsOn(flags)) rendererProgramCache(this.device, flags).beginFrame?.();
    }
    const { source, camera: inputCamera } = normalizeRendererInput(sourceOrInput, camera);
    const scalarVolumes = snapshotScalarVolumeDraws(source);
    const scalarVolumeGeneration = this.device.generation;
    preflightClippedShadowSource(source, rendererQrFlags(this.device));
    sceneFromSource(source)?.updateWorldTransforms();
    const cameraPolicy = collectCameraPolicy(source);
    const identityPolicyIgnoresSceneCamera = inputCamera === undefined && cameraPolicy === "identity";
    const autoFrameOverridesSceneCamera = inputCamera === undefined && hasExplicitAutoFrameCameraPolicy(source);
    let resolvedCamera = preparedCamera ? preparedCamera.resolved : resolveCamera(source, inputCamera, { width: this.width, height: this.height }, {
      allowSceneCamera: !identityPolicyIgnoresSceneCamera && !autoFrameOverridesSceneCamera
    });
    if (!resolvedCamera && cameraPolicy === "require") {
      throw new RenderDeviceError("RenderSource requires an explicit camera but none was supplied or found in the scene.", "CAMERA_REQUIRED");
    }
    resolvedCamera = this.assertSupportedCameraDepth(resolvedCamera);
    let cameraViewProjection = resolvedCamera?.viewProjectionMatrix;
    const prepareAdvanced = advancedLightingPrepare(source);
    const advancedFrame: AdvancedLightingFrame = { device: this.device, postScopeId: this.viewScopeId, viewId: this.activeViewId, frameIndex: this.authoredFrameId };
    const collectedItems = collectRenderItemsWithDiagnostics(source, cameraViewProjection, resolvedCamera?.camera, rendererQrFlags(this.device).on("A3D_QR_LIGHTING"), resolvedCamera?.layerMask, this,
      prepareAdvanced ? raw => prepareAdvanced(raw, advancedFrame, "before-batching") : undefined, rendererQrFlags(this.device), sorting ? undefined : this.device, preparedCamera?.cullingFrustum);
    const collectionDiagnostics = collectedItems.diagnostics;
    let items = collectedItems.items;
    let logicalItems = collectedItems.logicalItems;
    let mergedIdentities = collectedItems.mergedIdentities;
    this.assertTrustedTransmissionFlags(items, rendererQrFlags(this.device));
    const clippingFrame = createFrameClippingSnapshot(source, this.device, this.shaderLibrary);
    assertBatchClippingResolver(clippingFrame.hasMaterialResolver, items, collectedItems.culledShadowCasters);
    const lights = collectRenderLights(source);
    const environmentBackground = withRendererQrFlags(this.device, () => collectEnvironmentBackground(source));
    const environmentLighting = this.environmentLightingCache.collect(this.device, source);
    let environmentFog = collectEnvironmentFog(source);
    const explicitShadowMap = collectForwardShadowMap(source);
    const shadowOptions = collectRendererShadowOptions(source);
    assertClippedShadowContributors(shadowOptions, explicitShadowMap,
      clippingFrame.hasActiveGlobal() || clippingFrame.hasMaterialResolver || items.some(itemHasActiveClipping), rendererQrFlags(this.device));
    const routePost = collectPostprocess(source);
    const coreRoute = resolveCoreOutputPostRoute(qrCoreOutputOn(rendererQrFlags(this.device)), routePost, routePost ? this.host.post.v2SeamDeclineFor(routePost) : null);
    // A direct-canvas frame (no postprocess, no core output pass, no explicit
    // target) has no sampleable opaque depth. When weighted transparency is
    // requested it renders into a renderer-owned single-sample HDR colour+depth
    // target instead and the core output pass (same tone mapping, exposure and
    // encoding as every HDR frame) presents it to the canvas.
    this.weightedPrivateTarget = !coreRoute.qrOutput && !routePost && !collectRenderTarget(source)
      && !(source instanceof Scene) && !isIterable(source) && source.transparencyMode === "weighted"
      && (this.device.info.capabilities ?? []).includes("hdr-render-targets")
      && (this.device.info.capabilities ?? []).includes("depth-textures");
    const route = this.weightedPrivateTarget ? { ...coreRoute, qrOutput: true } : coreRoute;
    this.assertOutputAlphaRoute(routePost, route.qrOutput);
    const earlyFlags = rendererQrFlags(this.device);
    if (!routePost && !route.qrOutput && earlyFlags.on("A3D_QR_MATERIALS_TRANSMISSION") && items.some(itemReportsTransmissionLobe)) {
      // Bucket selection can itself consult material lobes. Validate provider
      // identities before asking any material for its program features.
      if (!this.directTransmissionReplaySafe([], earlyFlags) || !this.directTransmissionReplaySafe(splitForwardItems(items).opaque, earlyFlags)) {
        throw new RenderDeviceError("Direct transmission cannot replay these opaque draws", "TRANSMISSION_REPLAY_UNSUPPORTED");
      }
    }
    // C-02 (PRD-01 §403): pre-render warm-then-block compile of the generated
    // programs this scene needs. Flag-off: nothing (sync path untouched).
    this.warmOutputSrgb = this.frameOutputsSrgb(source);
    const clippingWasPrewarmed = clippingFrame.mayClip || items.some(itemMayClip);
    const sourceCameraPosition = collectSourceCameraPosition(source);
    const explicitRenderTarget = collectRenderTarget(source);
    validateExplicitRenderTarget(explicitRenderTarget);
    let cameraPosition = sourceCameraPosition ?? resolvedCamera?.cameraPosition;
    // C-05/T0-07: decide the frame's output route before the hooks exist, so
    // contributors see the same v2/legacy resource names the graph writes.
    if (!resolvedCamera && cameraPolicy === "auto-frame") {
      const autoFrame = createAutoFrameCamera(source, items, this.width, this.height);
      if (autoFrame) {
        resolvedCamera = autoFrame;
        cameraViewProjection = autoFrame.viewProjectionMatrix;
        const previousItems = items;
        items = applyViewProjection(items, autoFrame.viewProjectionMatrix);
        // 4.7.x: auto-framing clones items; keep the private bloom weights in step.
        transferBloomWeightReferences(previousItems, items, collectedItems.bloomWeightAssignments);
        if (mergedIdentities) logicalItems = applyViewProjection(logicalItems, autoFrame.viewProjectionMatrix);
        cameraPosition = sourceCameraPosition ?? autoFrame.cameraPosition;
      }
    }
    const forwardCamera = resolveForwardCameraMatrices(resolvedCamera, cameraViewProjection);
    const prd07Camera = toFrameCamera(resolvedCamera, cameraViewProjection, cameraPosition);
    preparePrd07RendererView(prd07View, prd07Camera, rendererQrFlags(this.device), this.authoredTimeSeconds);
    if (prd07View && rendererQrFlags(this.device).on("A3D_QR_VFX_FOG")) environmentFog = prd07RendererLegacyFog(prd07View, prd07Camera);
    if (deferredInFrame && (this.drawingPathOptions.mode === "meshlet" || this.drawingPathOptions.mode === "visibility") && nativeWebGPUDofRequested(this.device, routePost)) {
      this.deferredFrameFallback("native depth of field requires the full forward renderer");
      deferredInFrame = false;
    }
    const ssaaLevel = routePost?.ssaa || (routePost?.pipeline as PostPipelineOptions | undefined)?.antiAliasing === "ssaa"
      ? routePost?.ssaa?.sampleLevel ?? 2 : undefined;
    if (ssaaLevel !== undefined && deferredInFrame) {
      this.deferredFrameFallback("SSAA requires the full forward renderer");
      deferredInFrame = false;
    }
    const nativeDofPlan = this.planNativeDepthOfField(routePost, resolvedCamera, forwardCamera,
      { environmentBackground, environmentFog, advanced: prepareAdvanced, explicitTarget: explicitRenderTarget, deferred: deferredInFrame,
        strictSceneExtras: () => clippingFrame.mayClip || collectGaussianSplatDraws(source).length > 0 }, items);
    if (nativeDofPlan) assertNativeDofItems(items, rendererQrFlags(this.device));
    const frameHooks = createRendererFrameHooks({
      device: this.device,
      width: this.width,
      height: this.height,
      source,
      frameIndex: this.authoredFrameId,
      postScopeId: this.viewScopeId,
      viewId: this.activeViewId,
      rasterViewportIsFull: this.rasterViewportIsFull(),
      temporalAntialiasing: Boolean(routePost?.taa && routePost.temporal),
      timeSeconds: this.authoredTimeSeconds,
      camera: prd07Camera,
      cameraCut: this.activeCameraCut || (prd07Camera != null && this.previewTemporalCameraCut(prd07Camera.position)),
      ...(prd07View ? { onContext: (context: FrameContributorContext) => registerPrd07RendererContext(prd07View, context),
        assertCurrent: () => assertPrd07RendererOperation(prd07View.operation) } : {}),
      // PRD 11: the app's live C-27 tier (A3D_QR_TIERS); undefined → high.
      tier: this.liveQualityTier()?.settings,
      ...(route.legacyGraph ? { flags: withCoreOutputOff(rendererQrFlags(this.device)) } : {})
    });
    const prd07WarmupContext = prd07View ? frameHooks.frameContext(items) : undefined;
    if (prd07WarmupContext) producePrd07RendererContext(prd07View, prd07WarmupContext);
    const cleanupFrameContext = frameHooks.frameContext(items);
    const inspectionTiming = this.activeFrameTrace && this.inspectionTimingByTrace.get(this.activeFrameTrace);
    if (inspectionTiming) bindFrameInspectionView(cleanupFrameContext.blackboard, this.inspectionTiming, inspectionTiming, this.activeTemporalReportId);
    const bootUnculledAsync = this.takeBootUnculledItems(source, resolvedCamera?.layerMask, collectionDiagnostics.culledObjects, logicalItems);
    if (this.submittedFrames > 0 && !routePost && !route.qrOutput && !explicitRenderTarget && !this.renderingViews && this.device.probe?.parallelShaderCompile) {
      this.warmGeneratedProgramsSync(items, lights, environmentLighting, environmentFog, explicitShadowMap, cameraViewProjection,
        shadowOptions, clippingWasPrewarmed, prd07WarmupContext, Boolean(nativeDofPlan), bootUnculledAsync);
    } else {
      await this.warmGeneratedPrograms(items, lights, environmentLighting, environmentFog, explicitShadowMap, cameraViewProjection,
        shadowOptions, clippingWasPrewarmed, prd07WarmupContext, Boolean(nativeDofPlan), undefined, bootUnculledAsync);
    }
    if (prd07View) assertPrd07RendererOperation(prd07View.operation);
    this.assertAuthoredFrameCurrent();
    if (this.disposed || this.device.disposed) {
      return withRendererFrameDiagnostics(this.device.getDiagnostics(), collectionDiagnostics);
    }
    let postprocess = collectPostprocess(source);
    if (postprocess?.temporal && (postprocess.motionBlur || postprocess.taa) && !this.temporalHistory
      && postprocess.execution !== "cpu-deterministic" && this.device.presentLdrPostprocess) {
      await this.ensureTemporalHistory();
      if (prd07View) assertPrd07RendererOperation(prd07View.operation);
      this.assertAuthoredFrameCurrent();
      if (this.disposed || this.device.disposed) {
        return withRendererFrameDiagnostics(this.device.getDiagnostics(), collectionDiagnostics);
      }
    }
    this.assertOutputAlphaRoute(postprocess, route.qrOutput);
    consumeTaaHistoryWritten(this.viewScopeId, this.activeViewId, this.authoredFrameId);
    consumePostV2Presented(this.viewScopeId, this.activeViewId, this.authoredFrameId);
    this.updatePostEffectActivity(postprocess);
    this.beginTemporalView(Boolean(postprocess?.temporal && (postprocess.motionBlur || postprocess.taa)));
    if (!postprocess?.temporal || (!postprocess.motionBlur && !postprocess.taa)) { this.temporalHistory?.reset("camera-cut", this.activeViewId); this.lastTemporalCameraPosition.delete(this.activeViewId); }
    const ownedTargets: RenderTarget[] = [];
    const selectiveFrame: SelectiveBloomFrame = { enabled: false, valid: true, weights: collectedItems.bloomWeightAssignments };
    let selectiveRequested = false;
    const ownedShadowPasses: Array<{ dispose(): void }> = [];
    let nativeDofFrame: NativeWebGPUDofFrame | undefined;
    let assertNativeDofCurrent: (() => void) | undefined;
    this.graph.clear();
    // C-05 (§8.4): under A3D_QR_CORE_OUTPUT encode happens once, in OutputPass.
    // A configured legacy post chain still encodes itself (lane 03 migrates it
    // into post-hdr contributors, Q-03-2/Q-03-3), so the frame takes the legacy
    // chain and bypasses OutputPass: encode stays single, and the authored
    // effects (bloom) are kept instead of dropped. The bypass is reported.
    const qrOutput = route.qrOutput;
    const transmissionFlags = rendererQrFlags(this.device);
    const transmissionMaterialContext = { flags: transmissionFlags, tier: this.liveQualityTier()?.settings ?? QUALITY_TIERS.high };
    const generatedRoute = { core: qrCoreGeneratorOn(transmissionFlags), lobes: qrMaterialsLobeProgramsOn(transmissionFlags) };
    const needsTransmission = (item: RenderItem): boolean => {
      if (!transmissionFlags.on("A3D_QR_MATERIALS_TRANSMISSION") || !item.material || !itemReportsTransmissionLobe(item)) return false;
      const material = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
      if (material instanceof PortableShaderMaterial && material.graphTransmission) return true;
      const features = withLivePhysicalMapFeatures(material.programFeatures(transmissionMaterialContext), item.material, transmissionMaterialContext);
      return materialRoutesToGeneratedProgram(material, generatedRoute, transmissionMaterialContext, features.extensions) && features.lighting === "lit";
    };
    if (!postprocess && !qrOutput && transmissionFlags.on("A3D_QR_MATERIALS_TRANSMISSION") && items.some(itemReportsTransmissionLobe) &&
        !this.directTransmissionReplaySafe([], transmissionFlags)) {
      throw new RenderDeviceError("Direct transmission cannot replay these opaque draws", "TRANSMISSION_REPLAY_UNSUPPORTED");
    }
    const transmissionRequested = items.some(needsTransmission);
    // `a3d_scene_depth` readers drawn after the opaque snapshot need the graph route that publishes `aura.scene.depth.copy`.
    const sceneDepthReaders = items.some(itemReadsSceneDepthCopy) || skyReadsSceneDepth(source)
      || (transmissionFlags.on("A3D_QR_VFX") && particlesReadSceneDepth(source));
    // Without the core output (`-core`) and without a post chain the frame draws straight to the canvas, whose depth no
    // pass can sample, so readers got "no occluder". Give it the same single-sample linear post route the weighted
    // composite uses (collectPostprocess): a forward target with a sampleable depth texture the copy pass snapshots,
    // presented with a linear (identity) tone map. `postprocess: false` keeps the caller's direct route.
    if (!postprocess && !qrOutput && sceneDepthReaders && !explicitRenderTarget && sceneDepthPostRouteAllowed(source)
      && this.device.info.capabilities?.includes("depth-textures") === true && this.device.presentRenderTarget) {
      postprocess = { sampleCount: 1, toneMapping: { operator: "linear" } };
    }
    const scalarVolumeView = resolvedCamera?.viewMatrix ?? resolvedCamera?.shaderViewMatrix;
    const scalarVolumeCameraPosition = scalarVolumes.length
      ? (scalarVolumeView ? cameraPositionFromViewMatrix(scalarVolumeView) : cameraPosition) : undefined;
    if (scalarVolumes.length && !scalarVolumeCameraPosition) {
      throw new RenderDeviceError("Scalar volumes require an active camera position", "SCALAR_VOLUME_CAMERA_REQUIRED");
    }
    const scalarVolumeToneMap = supportsWebGPUVolumeToneMap(this.device, postprocess);
    // Scalar volumes composite in the linear HDR forward target before any postprocess chain reads it (the same
    // transparent phase Gaussian splats use), so a single-sample post chain (the default visual effects, tone
    // mapping) is admitted on both backends. A multisampled post target is still refused explicitly.
    const scalarVolumePost = scalarVolumes.length > 0 && scalarVolumePostAdmitted(this.device, postprocess);
    assertScalarVolumeRoute(scalarVolumes, { device: this.device, deviceGeneration: scalarVolumeGeneration, camera: prd07Camera,
      coreOutput: qrOutput || scalarVolumeToneMap || scalarVolumePost, postprocess: postprocess !== undefined && !scalarVolumeToneMap && !scalarVolumePost, backgroundCoverage: this.outputOptions.backgroundCoverage === true,
      explicitTarget: Boolean(explicitRenderTarget), multiView: this.renderingViews, fullViewport: this.rasterViewportIsFull(),
      renderScale: this.renderScale, globalClipping: clippingFrame.hasActiveGlobal(), transmission: transmissionRequested, deferred: deferredInFrame });
    const directTransmission = transmissionRequested && !postprocess && !qrOutput;
    frameHooks.frameContext(items).blackboard.set("prd01.transmissionCapturePlanned", transmissionRequested);
    if (this.transmissionScale !== undefined) frameHooks.frameContext(items).blackboard.set("prd04.transmissionResolutionScale", this.transmissionScale);
    if (directTransmission && (!this.device.getRenderTarget || ((!this.directLinearClearValid || !this.outputClearColor) && this.clearColor.slice(0, 3).some(value => value !== 0)))) {
      throw new RenderDeviceError("Direct transmission requires a restorable target and a known linear clear color", "TRANSMISSION_LINEAR_TARGET_REQUIRED");
    }
    if (directTransmission && this.device.kind !== "mock" && !this.device.info.capabilities?.includes("hdr-render-targets")) {
      throw new RenderDeviceError("Direct transmission requires a linear HDR capture target", "TRANSMISSION_HDR_TARGET_REQUIRED");
    }
    // §6.2.7: lane passes encode in-shader only on the legacy LDR path.
    frameHooks.setOutputColorSpace(postprocess || qrOutput ? "linear" : "srgb");
    this.lastPostSkipped = route.skipped;
    let postprocessTargetFormat: Extract<RenderTargetDescriptor["format"], "rgba8" | "rgba16f" | "rgba32f"> | undefined;
    let directCaptureTarget: RenderTarget | undefined;
    if (postprocess) {
      const format = resolvePostprocessTargetFormat(this.device, postprocess);
      postprocessTargetFormat = format;
      if ((format === "rgba16f" || format === "rgba32f") && !this.device.info.capabilities?.includes("hdr-render-targets")) {
        throw new RenderDeviceError("Renderer HDR postprocess requires an HDR-capable backend", "HDR_POSTPROCESS_UNSUPPORTED", {
          backend: this.device.kind,
          format
        });
      }
      if ((format === "rgba16f" || format === "rgba32f") && postprocess.toneMapping === false && !nativeDofPlan && this.nativeDofRoute !== "scene" && !webgpuAutoExposureRequested(this.device, postprocess) && !linearHdrWithoutTone(this.device, postprocess)) {
        throw new RenderDeviceError("Renderer HDR postprocess requires tone mapping before presentation or LDR postprocess passes", "HDR_POSTPROCESS_TONEMAPPING_REQUIRED", {
          backend: this.device.kind,
          format
        });
      }
      if (!this.device.presentRenderTarget) {
        throw new RenderDeviceError("Renderer postprocess requires a backend presentation path", "POSTPROCESS_PRESENT_UNSUPPORTED", {
          backend: this.device.kind
        });
      }
      // WebGPU serves god rays, motion blur and legacy volumetric light from the forward target's own depth
      // attachment (WebGPUDepthEffects), so those frames request no public sampleable depth texture.
      const requiresPostDepthTexture = postprocessRequiresDepthTexture(postprocess, this.viewScopeId)
        && !(this.device.kind === "webgpu" && !nativeDofPlan && webgpuNativeDepthPassesCover(postprocess, this.viewScopeId));
      // Weighted transparency samples opaque depth. WebGL2 resolves a 4x depth
      // attachment into its texture; a WebGPU 4x target keeps its multisampled
      // depth, which the scene depth copy resolves, so MSAA is kept.
      const weightedDepth = !(source instanceof Scene) && !isIterable(source) && source.transparencyMode === "weighted"
        && this.device.info.capabilities?.includes("depth-textures") === true
        && (this.device.kind !== "webgpu" || (postprocess.sampleCount ?? 1) === 1);
      const requiresDepthTexture = weightedDepth || requiresPostDepthTexture || (scalarVolumes.length > 0 && (scalarVolumeToneMap || scalarVolumePost))
        || (sceneDepthReaders && this.device.info.capabilities?.includes("depth-textures") === true);
      // W3: an explicit 4x WebGPU frame whose only depth reader is SSR reads the multisampled attachment, no capability needed.
      if (requiresPostDepthTexture && !nativeDofPlan && !this.device.info.capabilities?.includes("depth-textures")
        && !webgpuMultisampledDepthServesPost(this.device, postprocess, postprocess.sampleCount ?? 0, this.viewScopeId)) {
        throw new RenderDeviceError("Depth-aware renderer postprocess requires a backend with sampleable depth texture render targets.", "DEPTH_POSTPROCESS_UNSUPPORTED", {
          backend: this.device.kind
        });
      }
      // Temporal AA owns subpixel coverage. Pre-resolving MSAA before tone
      // mapping gives it nonlinear mixed-coverage colors while velocity remains
      // single-sample, biasing moving silhouettes and filtering them twice.
      const sampleCount = ssaaLevel !== undefined ? 1 : postprocess.sampleCount ?? (scalarVolumePost || (postprocess.taa && postprocess.temporal) ? 1 : this.device.kind === "webgpu" && (requiresDepthTexture || particleSceneDepthDemanded() || this.hasNativePostEffects(postprocess) || webgpuAutoExposureRequested(this.device, postprocess)) ? 1 : 4);
      // Reused across frames. It still occupies `ownedTargets[0]`, because the postprocess chain and
      // the diagnostics builder both read the forward target from that slot; the end-of-frame
      // disposal loop skips it via `isReusedTarget` so the reuse is safe.
      // 4x is admitted as an rgba16f producer that the device resolves into a
      // single-sample source when the frame is sealed (nativeDofSourceFor).
      if (nativeDofPlan && ((sampleCount !== 1 && !(sampleCount === 4 && format === "rgba16f")) || (format !== "rgba16f" && format !== "rgba32f"))) {
        throw new RenderDeviceError("Native depth of field requires single-sample HDR color and depth", "NATIVE_DOF_TARGET_UNSUPPORTED");
      }
      // W3: a WebGPU 4x target whose only depth reader is SSR keeps MSAA and a plain depth attachment (the trace reads it).
      // effects.gpuParticles depth collision samples the after-opaque depth copy, which needs a depth texture to copy from.
      const forwardDepthTexture = (requiresDepthTexture && !(nativeDofPlan && sampleCount > 1) && ((scalarVolumes.length > 0 && (scalarVolumeToneMap || scalarVolumePost)) || !webgpuMultisampledDepthServesPost(this.device, postprocess, sampleCount, this.viewScopeId)))
        || (particleSceneDepthDemanded() && !(nativeDofPlan && sampleCount > 1));
      const postScale = this.postSceneScale(postprocess, explicitRenderTarget, deferredInFrame);
      const forwardTarget = this.ensureForwardColorTarget(format, forwardDepthTexture, sampleCount, Boolean(nativeDofPlan), postScale,
        // 6.0: a selective-bloom request no longer blocks the guides. S3 is a pre-bloom stage, so selective bloom always
        // declines on an SSR frame (selectiveBloomDecline: "pre-bloom-stage:ssr"; WebGPU never serves it), and the
        // request alone sent Aura Hoops' glossy courts to the frame-wide roughness fallback (matte surfaces reflected).
        !deferredInFrame && !scalarVolumes.length && !collectGaussianSplatDraws(source).length &&
        postprocess.execution !== "cpu-deterministic" && postprocess.v2 === true &&
        needsMaterialGuides(postprocess.pipeline as PostPipelineOptions | undefined) && qrCoreGeneratorOn(rendererQrFlags(this.device)));
      ownedTargets.push(forwardTarget);
      this.device.setRenderTarget(forwardTarget);
      frameHooks.setForwardTarget(forwardTarget);
    } else if (qrOutput) {
      // C-05: the v2 scene always renders into the HDR target — also on the
      // no-effects route (§8.4: encode once, in OutputPass). The governor's
      // renderScale applies to this target only; OutputPass upsamples.
      const probed = probeHdrTargetFormat(this.device);
      const format = probed === "rgba8" ? "rgba8" : "rgba16f";
      const hdrTarget = this.ensureHdrSceneTarget(format, this.outputOptions.backgroundCoverage === true, scalarVolumes.length > 0 || (transmissionRequested && this.device.kind === "webgpu"));
      ownedTargets.push(hdrTarget);
      this.device.setRenderTarget(hdrTarget);
      frameHooks.setForwardTarget(hdrTarget);
    } else if (directTransmission) {
      directCaptureTarget = this.ensureForwardColorTarget("rgba16f", false, 1);
      ownedTargets.push(directCaptureTarget);
    }
    let frameCompleted = false;
    let benchmarkFrame: RendererBenchmarkMaskFrame | null = null;
    let benchmarkResourcesValid: (() => boolean) | null = null;
    const rasterTarget = ownedTargets[0] ?? explicitRenderTarget;
    this.recordRasterDepthStorage(rasterTarget);
    if (rasterTarget && (rasterTarget.width !== this.width || rasterTarget.height !== this.height)) frameHooks.setRasterViewportIsFull(false);
    const photometricFrame = this.photometricFrame(this.activeViewId);
    const projectedSpotFrame = this.projectedSpotFrame(this.activeViewId);
    if (!postprocess && !qrOutput && !explicitRenderTarget) this.ensureWebGPUCanvasSrgb();
    this.beginRendererDeviceFrame(this.width, this.height);
    // Lobe texture arrays are drawn inside the device frame, before any pass encodes a draw.
    this.prepareLobeTexturePacks(items);
    const passGroupDevice = this.device.kind === "webgpu"
      && typeof (this.device as { beginPassGroupBatch?: unknown }).beginPassGroupBatch === "function"
      && typeof (this.device as { endPassGroupBatch?: unknown }).endPassGroupBatch === "function"
      ? (this.device as unknown as { beginPassGroupBatch(): void; endPassGroupBatch(): void })
      : null;
    if (passGroupDevice) passGroupDevice.beginPassGroupBatch();
    const packedLoopFrame = beginPackedLoopFrame(this.device);
    let frameFailure: { readonly error: unknown } | undefined;
    const cleanupErrors: unknown[] = [];
    const cleanup = (action: () => void): void => {
      try { action(); } catch (error) { cleanupErrors.push(error); }
    };
    try {
      this.lastShadowEvidence = null;
      this.pendingShadowEvidence = null;
      if (mergedIdentities && (this.capture?.requested || !isTrustedBatchExecutionDevice(this.device) || hasForwardDrawHooks() || !hasNoBatchSensitiveHooks(rendererQrFlags(this.device)))) {
        items = logicalItems;
        mergedIdentities = false;
      }
      const beforeAdvancedCollect = prepareAdvanced ? items.map(item => ({ ...item })) : undefined;
      items = withRendererQrFlags(this.device, () => frameHooks.collect(items, collected => {
        assertPackedLoopLogicalItems(collected);
        if (clippingFrame.hasMaterialResolver) assertBatchClippingResolver(true, collected, []);
      }));
      if (prepareAdvanced) {
        const prepared = prepareAdvanced(items, advancedFrame, "after-collect", beforeAdvancedCollect);
        if (!Array.isArray(prepared)) throw new RenderDeviceError("Advanced lighting must return an item list", "ADVANCED_LIGHTING_FRAME_UNAVAILABLE");
        items = prepared;
      }
      assertPackedLoopLogicalItems(items);
      items = expandLogicalBatchItems(items);
      trackGeometries(this.device, items);
      assertSpriteFrameCamera(items, forwardCamera.consistent, routePost, rendererQrFlags(this.device));
      this.assertTrustedTransmissionFlags(items, transmissionFlags);
      if (!postprocess && !qrOutput && transmissionFlags.on("A3D_QR_MATERIALS_TRANSMISSION") && items.some(itemReportsTransmissionLobe) &&
          !this.directTransmissionReplaySafe([], transmissionFlags)) {
        throw new RenderDeviceError("Direct transmission cannot replay these opaque draws", "TRANSMISSION_REPLAY_UNSUPPORTED");
      }
      if (!transmissionRequested && items.some(needsTransmission)) {
        throw new RenderDeviceError("Contributor-added transmission requires a planned linear scene target", "TRANSMISSION_TARGET_PLANNING_REQUIRED");
      }
      if (directTransmission && !this.directTransmissionReplaySafe(splitForwardItems(items, cameraPosition).opaque, transmissionFlags)) {
        throw new RenderDeviceError("Direct transmission cannot replay these opaque draws", "TRANSMISSION_REPLAY_UNSUPPORTED");
      }
      selectiveRequested = Boolean(postprocess?.bloom) && (collectedItems.bloomRequestedBeforeBatching || selectiveBloomRequested(postprocess, items));
      recordBloomSelection(this.canvas ?? this.device);
      setSelectiveBloomSkipped(this.canvas ?? this.device, selectiveRequested ? "not-prepared" : undefined);
      // C-28 (#90): scope the shadow-phase CPU submission for frameStats.
      // 02-S5: under A3D_QR_LIGHTING casters come from the pre-cull set
      // (frustum-culled casters rejoin); flag-off keeps the visible items only.
      const shadowPassEnabled = !explicitShadowMap && Boolean(shadowOptions && shadowOptions.enabled !== false);
      const needsShadowCasters = shadowPassEnabled || clippingFrame.hasMaterialResolver;
      let unsnapshottedShadowCasters: readonly RenderItem[] = EMPTY_RENDER_ITEMS;
      if (needsShadowCasters) {
        const flagsForShadow = rendererQrFlags(this.device);
        const culled = flagsForShadow.on("A3D_QR_LIGHTING") && collectedItems.culledShadowCasters.length > 0
          ? culledCastersReachingView(collectedItems.culledShadowCasters, items, collectedItems.cullingFrustum, shadowSunTravel(lights), flagsForShadow)
          : EMPTY_RENDER_ITEMS;
        const casters: RenderItem[] = [];
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i]!;
          if (item.castShadow !== false) casters.push(item);
        }
        for (let i = 0; i < culled.length; i += 1) {
          const item = culled[i]!;
          if (item.castShadow !== false) casters.push(item);
        }
        unsnapshottedShadowCasters = casters;
      }
      if (clippingFrame.hasMaterialResolver) assertBatchClippingResolver(true, items, unsnapshottedShadowCasters);
      clippingFrame.setCameraViewMatrix(forwardCamera.view, forwardRasterProjection(forwardCamera), [this.width, this.height]);
      items = snapshotRenderItems(items, clippingFrame.snapshot);
      const shadowCasterItems = shadowPassEnabled ? snapshotRenderItems(unsnapshottedShadowCasters, clippingFrame.snapshot) : EMPTY_RENDER_ITEMS;
      if (shadowPassEnabled) {
        for (let i = 0; i < shadowCasterItems.length; i += 1) {
          const caster = shadowCasterItems[i]!;
          if (!skipWebGPUPointDepthCaster(caster, this.device)) clippingFrame.assertShadow(caster);
        }
      }
      const preflightSplats = (clippingFrame.hasActiveGlobal() || nativeDofPlan) ? collectGaussianSplatDraws(source) : undefined;
      if (preflightSplats?.length) throw new RenderDeviceError("Gaussian splats do not yet support scene clipping", "GAUSSIAN_SPLAT_CLIPPING_UNSUPPORTED");
      assertClippedShadowContributors(shadowOptions, explicitShadowMap,
        clippingFrame.hasActiveGlobal() || items.some(itemHasActiveClipping), rendererQrFlags(this.device));
      this.beginSkinningPaletteFrame();
      const runRendererShadowMap = () => this.executeRendererShadowMap({
        shadowOptions,
        timeSeconds: frameHooks.timeSeconds,
        source,
        items: shadowCasterItems,
        lights,
        ownedTargets,
        ownedShadowPasses,
        camera: resolvedCamera?.camera,
        cameraPosition,
        frameCamera: shadowFrameCamera(cameraViewProjection, cameraPosition, forwardCamera.view, cameraDepthOf(resolvedCamera)),
        receivers: items
      });
      const rendererShadowMap = explicitShadowMap ?? (shadowPassEnabled
        ? (this.frameStatsMonitor ? this.frameStatsMonitor.scope("shadow", runRendererShadowMap) : runRendererShadowMap())
        : undefined);
      const shadowWrites = frameHooks.addPasses(this.graph, "shadows", items);
      const contactReads = shadowWrites.includes("prd02.contactShadowMask") ? ["prd02.contactShadowMask"] : [];
      if (!clippingWasPrewarmed && items.some(itemHasActiveClipping)) {
        // A collect contributor introduced clipping after async warmup. Start
        // the matching programs now; a pending draw retries when readiness
        // invalidates the owning static frame.
        this.warmGeneratedProgramsSync(items, lights, environmentLighting, environmentFog, rendererShadowMap, cameraViewProjection, shadowOptions, true, prd07WarmupContext, Boolean(nativeDofPlan));
      }
      this.lastShadowEvidence = null;
      this.pendingShadowEvidence = rendererShadowMap ? {
        shadowMap: rendererShadowMap,
        stabilize: shadowOptions?.stabilize !== false,
        shadowRenderTargetsAllocated: deviceShadowRenderTargetsAllocated(this.device),
      } : null;
      if (postprocess) {
        const forwardTarget = ownedTargets[0];
        if (!forwardTarget) {
          throw new RenderDeviceError("Renderer postprocess missing forward render target", "POSTPROCESS_TARGET_MISSING");
        }
        this.device.setRenderTarget(forwardTarget);
      } else if (qrOutput) {
        // §9.1: clear the HDR target to the linear background color (no ACES
        // pre-inversion — OutputPass owns the whole encode).
        this.device.setRenderTarget(ownedTargets[0] ?? null);
      } else {
        this.device.setRenderTarget(explicitRenderTarget ?? null);
      }
      this.inspectForwardView(postprocess || qrOutput ? ownedTargets[0] : explicitRenderTarget ?? undefined,
        explicitRenderTarget ?? undefined, items, needsMaterialGuides(postprocess?.pipeline as PostPipelineOptions | undefined));
      if (nativeDofPlan) {
        if (postprocess !== routePost || !postprocess || !nativeWebGPUDofRequested(this.device, postprocess)) {
          throw new RenderDeviceError("Native depth-of-field configuration changed during frame setup", "NATIVE_DOF_FRAME_STALE");
        }
        validateNativeDofRoute(postprocess, postprocess.pipeline as PostPipelineOptions, this.viewScopeId);
        validateWebGPUDepthOfFieldOptions((postprocess.pipeline as PostPipelineOptions).dof as Partial<DofOptions>,
          nativeDofPlan.maxGeometryDepthMeters, nativeDofPlan.skyDepthMeters);
        if (transmissionRequested || preflightSplats?.length || clippingFrame.mayClip || frameHooks.hasExtraSceneGeometry()) {
          throw new RenderDeviceError("Native depth of field does not support extra geometry or clipping", "NATIVE_DOF_SCENE_UNSUPPORTED");
        }
        const target = ownedTargets[0];
        if (!target) throw new RenderDeviceError("Native depth of field is missing its forward target", "NATIVE_DOF_TARGET_UNSUPPORTED");
        const dofSource = this.nativeDofSourceFor(target);
        const lease = this.beginNativeDofFrame(nativeDofPlan, dofSource, items, forwardCamera.projection, cameraViewProjection, dofSource !== target ? target : undefined);
        nativeDofFrame = lease.frame;
        assertNativeDofCurrent = lease.assertCurrent;
      }
      const directCanvas = !postprocess && !qrOutput && !explicitRenderTarget && !this.renderingViews && qrGeneratedProgramsOn(rendererQrFlags(this.device));
      const clearColor = qrOutput && !postprocess ? this.outputClearColor ?? this.clearColor : postprocessSceneClearColor(this.device, postprocess, this.clearColor);
      if (directCanvas) this.activeRasterViewport = this.pendingViewState?.viewport ?? null;
      else this.clearAndApplyView(clearColor);
      clearSsrGuides(this.device, ownedTargets[0]);
      if (nativeDofFrame) {
        // The normal color/depth clear does not clear the independent coverage plane.
        this.device.clearRenderTarget!([0, 0, 0, 0], 1);
        frameHooks.setSceneDepthCoverage(nativeDofFrame.source.colorTextures![1]!);
        assertNativeDofCurrent!();
      }
      if (environmentBackground) {
        this.graph.addPass(new EnvironmentBackgroundPass({
          ...environmentBackground,
          outputColorSpace: postprocess || qrOutput ? "linear" : environmentBackground.outputColorSpace,
          // The background shader unprojects standard NDC z (-1 near, +1 far); a reversed camera is re-expressed first.
          inverseViewProjectionMatrix: environmentBackground.inverseViewProjectionMatrix ?? invertMat4(toMat4(standardViewProjection(cameraViewProjection ?? identityMat4(), cameraDepthOf(resolvedCamera)), "viewProjection")),
          shaderLibrary: this.shaderLibrary
        }));
        frameHooks.addPasses(this.graph, "background", items);
      }
      // PRD-03 Phase 4 (flag-on): >5 m of camera translation within one frame
      // is a cut — reprojection would smear everything, so seed fresh history.
      let temporalPrevVp: Float32Array | undefined;
      let rasterViewProjection: Float32Array | readonly number[] | undefined = cameraViewProjection;
      let rasterProjection: Float32Array | readonly number[] | undefined = forwardCamera.projection;
      let temporalAutoReset = false;
      if (postprocess?.temporal && (postprocess.motionBlur || postprocess.taa) && cameraPosition && rendererQrFlags(this.device).on("A3D_QR_POST")) {
        temporalAutoReset = this.temporalCameraCut(cameraPosition);
      }
      if (postprocess?.temporal && (postprocess.motionBlur || postprocess.taa)) {
        if (postprocess.execution === "cpu-deterministic" || !this.device.presentLdrPostprocess) throw new RenderDeviceError("Renderer temporal effects require native GPU presentation", "TEMPORAL_NATIVE_REQUIRED");
        if (!this.temporalHistory) {
          void this.ensureTemporalHistory().catch(() => {});
          // Defer temporal/TAA on this loading frame until TemporalHistory finishes
          // importing so WebGPU skips cleanly instead of throwing WEBGPU_TAA_INPUTS_REQUIRED.
          const { temporal: _temporal, taa: _taa, motionBlur: _motionBlur, ...restPost } = postprocess;
          postprocess = restPost;
        } else {
        const temporalTargetWidth = ownedTargets[0]?.width ?? this.width;
        const temporalTargetHeight = ownedTargets[0]?.height ?? this.height;
        const temporalHistory = this.temporalHistory;
        const temporal = withRendererQrProofAccess(this.device, this.#rendererFlagOwner, temporalHistory, this.activeViewId, this.authoredFrameId, "prepare",
          () => withBlurVelocity(temporalHistory, blurAloneReadsVelocity(postprocess!, this.viewScopeId), () => temporalHistory.prepare(this.device, temporalTargetWidth, temporalTargetHeight, items, cameraViewProjection, { ...postprocess!.temporal, ...rendererOwnedMotionOptions(postprocess!.temporal!, forwardCamera), depthNear: postprocess!.temporal!.depthNear ?? toFrameCamera(resolvedCamera, cameraViewProjection, cameraPosition)?.near ?? 0, viewId: this.activeViewId, frameId: this.authoredFrameId, jitter: Boolean(postprocess!.taa), ...((temporalAutoReset || this.activeCameraCut) ? { reset: true } : {}) })));
        temporalPrevVp = temporal.v2?.previous;
        if (temporal.v2) this.temporalViews.set(this.activeTemporalReportId, { ...(temporal.v2.resetReason ? { resetReason: temporal.v2.resetReason } : {}), motionSource: temporal.v2.motionSource, unsupportedMotion: temporal.v2.unsupportedMotion, coverage: { ...temporal.v2.coverage } });
        // PRD-03 §8.6 (flag-on): generated programs project through the
        // AuraFrame `u_viewProjection`, not the per-item MVP, so the TAA
        // sub-pixel jitter has to ride the camera matrix too — otherwise the
        // raster never moves and S5 has nothing to resolve.
        if (temporal.v2) {
          rasterViewProjection = temporal.v2.jittered;
          rasterProjection = temporalForwardProjection(forwardCamera, temporal.v2.jittered, temporal.v2.jitterClip);
        }
        items = temporal.renderItems;
        postprocess = { ...postprocess, ...(postprocess.motionBlur ? {motionBlur: { ...postprocess.motionBlur, temporal }} : {}), ...(postprocess.taa ? {taa: { ...postprocess.taa, temporal }} : {}) };
        this.device.setRenderTarget(ownedTargets[0]!);
        }
      }
      const ssaa = ssaaLevel === undefined ? undefined
        : prepareSsaa(ssaaLevel, items, rasterViewProjection ?? identityMat4(), rasterProjection);
      if (ssaa) {
        transferBloomWeightReferences(items, ssaa.items, collectedItems.bloomWeightAssignments);
        items = ssaa.items;
        rasterViewProjection = ssaa.viewProjection;
        rasterProjection = ssaa.projection;
      }
      frameHooks.setRasterViewProjectionMatrix(rasterViewProjection);
      const gaussianSplats = preflightSplats ?? collectGaussianSplatDraws(source);
      // XR captures from the eye-local opaque target. An arbitrary output override still has no capture mapping.
      if (transmissionRequested && !(xrEyeViewport(source) && ownedTargets[0]) &&
          (!this.device.hasDefaultOutputOverride || this.device.hasDefaultOutputOverride())) {
        throw new RenderDeviceError("Transmission requires a verified default output without a persistent viewport or external framebuffer", "TRANSMISSION_VIEWPORT_UNSUPPORTED");
      }
      if (transmissionRequested && this.activeRasterViewport && (this.activeRasterViewport.x !== 0 || this.activeRasterViewport.y !== 0 || this.activeRasterViewport.width !== this.width || this.activeRasterViewport.height !== this.height)) {
        throw new RenderDeviceError("Transmission does not support partial viewports", "TRANSMISSION_VIEWPORT_UNSUPPORTED");
      }
      const contributorFlags = route.legacyGraph ? withCoreOutputOff(transmissionFlags) : transmissionFlags;
      const hasTransparentQueues = frameContributors(contributorFlags).some((contributor) =>
        contributor.phases.includes("transparent") && contributor.transparentItems !== undefined);
      // Transmission, splats and volumes keep the native opaque pass: it writes the shared HDR scene colour and
      // depth, which the transmission capture, the opaque-depth copy and the splat/volume composites then read
      // exactly as after the forward opaque pass (see deferredInterleavedOpaquePass).
      const deferredOpaqueEligible = deferredInFrame;
      const weightedRequested = !(source instanceof Scene) && !isIterable(source) && source.transparencyMode === "weighted";
      this.lastTransparency = weightedRequested ? { mode: "sorted", code: "WEIGHTED_TRANSPARENCY_FRAME_UNSUPPORTED", reason: "The frame or transparent group is not eligible for weighted rendering." } : null;
      const weightedPass = weightedRequested ? this.prepareWeightedTransparency(source, items, ownedTargets[0], {
        items: [], frameContext: frameHooks.frameContext(items), lights, environmentLighting, environmentFog,
        shadowMap: rendererShadowMap, cameraPosition, cameraViewMatrix: forwardCamera.view,
        cameraViewProjectionMatrix: rasterViewProjection,
        auraFrameCamera: rasterProjection ? { projectionMatrix: rasterProjection } : undefined,
        customFrameCamera: rasterCustomCamera(resolvedCamera, forwardCamera.projection, rasterProjection),
        timeSeconds: frameHooks.timeSeconds, outputColorSpace: "linear", shaderLibrary: this.shaderLibrary,
        qualityTier: this.liveQualityTier()?.settings
      }, Object.entries({ benchmark: this.benchmarkMaskArmed, staticUnlitCapture: this.staticUnlitCaptureDepth })
        .filter(([, v]) => Boolean(v)).map(([k]) => k)) : undefined;
      placeContactProducers(frameHooks, this.graph);
      if (qrOutput || gaussianSplats.length > 0 || scalarVolumes.length > 0 || transmissionRequested || weightedPass || hasTransparentQueues || sceneDepthReaders) {
        // §9.1 v2 frame order: opaque → after-opaque (scene-depth copy,
        // contributors) → transmission → transmissive → transparent (engine
        // items + contributor TransparentQueueItems interleaved by sortDepth)
        // → after-transparent.
        const hdrTarget = ownedTargets[0] ?? null;
        const coverage = qrOutput && this.outputOptions.backgroundCoverage === true;
        const splatView = resolvedCamera?.viewMatrix ?? resolvedCamera?.shaderViewMatrix;
        const splitCamera = gaussianSplats.length && splatView ? cameraPositionFromViewMatrix(splatView) : cameraPosition;
        const split = splitForwardItems(items, splitCamera ?? undefined, sorting);
        const phaseOrder = planForwardPhaseOrder(items, split, transmissionRequested);
        const forwardContext = frameHooks.frameContext(items);
        const shared: ForwardPassOptions = {
          items: phaseOrder.opaque,
          sorting,
          onPendingProgramDraw: this.recordPendingProgramDraw,
          sortCameraPosition: splitCamera ?? undefined,
          photometricFrame,
          projectedSpotFrame,
          disableCombinedDraw: clippingFrame.hasMaterialResolver || !!sorting,
          frameContext: forwardContext,
          lights,
          environmentLighting,
          environmentFog,
          inputColorResource: environmentBackground ? ENVIRONMENT_BACKGROUND_COLOR_RESOURCE : undefined,
          shadowMap: rendererShadowMap,
          cameraPosition,
          cameraViewMatrix: forwardCamera.view,
          cameraViewProjectionMatrix: rasterViewProjection,
          // SH-02: `material.custom` frame built-ins (u_projectionMatrix, u_time).
          auraFrameCamera: rasterProjection ? { projectionMatrix: rasterProjection } : undefined,
          customFrameCamera: rasterCustomCamera(resolvedCamera, forwardCamera.projection, rasterProjection),
          timeSeconds: frameHooks.timeSeconds,
          outputColorSpace: postprocess || qrOutput ? "linear" : "srgb",
          shaderLibrary: this.shaderLibrary,
          backgroundCoverage: coverage,
          qualityTier: this.liveQualityTier()?.settings,
          clusteredLighting: this.clusteredLighting,
          clusteredLightingPool: this.device.kind === "webgpu" ? (this.clusteredLightingPool ??= new ClusteredForwardTexturePool()) : undefined
        };
        // The graph enforces unique names + single-producer writes; per-phase
        // resources chain the order, and `aura.scene.color` is written once —
        // by the final interleaved transparent pass.
        const opaqueColorResource = qrOutput ? "aura.scene.color.opaque" : "color";
        let captureReads: string[];
        if (directTransmission && directCaptureTarget) {
          if (!this.directTransmissionReplaySafe(phaseOrder.opaque, transmissionFlags) || frameHooks.hasExtraSceneGeometry()) throw new RenderDeviceError("Direct transmission cannot replay these opaque draws or contributor passes", "TRANSMISSION_REPLAY_UNSUPPORTED");
          if (this.activeRasterViewport || phaseOrder.opaque.some(item => item.onBeforeRender)) {
            throw new RenderDeviceError("Direct transmission cannot replay viewport or per-draw callbacks", "TRANSMISSION_REPLAY_UNSUPPORTED");
          }
          this.graph.addPass(this.directTransmissionPrepass(directCaptureTarget, shared, environmentBackground, rasterViewProjection, contactReads));
          const opaque = new ForwardPass({ ...shared, framePass: { name: "prd01.opaque", reads: ["prd04.transmission.color", ...contactReads], writes: [opaqueColorResource] } });
          this.graph.addPass(this.checkedDirectReplayPass(opaque, phaseOrder.opaque));
          frameHooks.addPasses(this.graph, "after-opaque", items);
          if (frameHooks.hasPasses("background") || frameHooks.hasPasses("after-opaque")) {
            throw new RenderDeviceError("Direct transmission cannot replay contributor color passes", "TRANSMISSION_REPLAY_UNSUPPORTED");
          }
          frameHooks.setForwardTarget(directCaptureTarget);
          frameHooks.setOutputColorSpace("linear");
          const blackboard = frameHooks.frameContext(items).blackboard;
          blackboard.set("prd01.opaqueColorResource", "prd04.direct-linear-opaque");
          let writes: readonly string[];
          try {
            writes = frameHooks.addPasses(this.graph, "transmission", items, pass => this.bindTransmissionPassTarget(pass, directCaptureTarget!, blackboard));
          } finally {
            frameHooks.setForwardTarget(null);
            frameHooks.setOutputColorSpace("srgb");
            blackboard.set("prd01.opaqueColorResource", opaqueColorResource);
          }
          captureReads = writes.includes("prd04.transmission.color") ? ["prd04.transmission.color"] : [];
          if (!captureReads.length) throw new RenderDeviceError("Direct transmission capture is unavailable", "TRANSMISSION_CAPTURE_UNAVAILABLE");
        } else {
          const forward = new ForwardPass({ ...shared, framePass: { name: "prd01.opaque", reads: contactReads, writes: [opaqueColorResource] } });
          // Validate the complete engine list before using the native opaque pass.
          const deferred = deferredOpaqueEligible ? this.deferredInterleavedOpaquePass({ forward,
            forwardFor: subset => new ForwardPass({ ...shared, items: subset, framePass: { name: "prd01.opaque.hybrid", reads: contactReads, writes: [opaqueColorResource] } }),
            items, target: ownedTargets[0], postprocess, qrOutput, frameContext: forwardContext, lights,
            environment: environmentLighting, fog: environmentFog, shadow: rendererShadowMap, background: environmentBackground,
            cameraPosition, viewProjection: rasterViewProjection }, phaseOrder.opaque, phaseOrder.transmission) : undefined;
          this.graph.addPass(deferred ?? forward);
          const depthCopySource = hdrTarget?.depthTexture || hdrTarget?.multisampledDepthTexture ? hdrTarget
            : hdrTarget || scalarVolumes.length ? null : particleDepthCopyFromExplicitTarget(explicitRenderTarget);
          if (depthCopySource) {
            const depthCopy = this.ensureSceneDepthCopy(depthCopySource.width, depthCopySource.height, depthCopySource.depthStorage ?? "fixed");
            frameHooks.setSceneDepthCopy(depthCopy);
            const copyPass = new SceneDepthCopyPass(depthCopySource, depthCopy, [opaqueColorResource], () => frameHooks.setSceneDepthCopy(null));
            this.graph.addPass(scalarVolumes.length ? withScalarVolumeDepthGuard(copyPass, scalarVolumes, this.device,
              scalarVolumeGeneration, () => frameHooks.setSceneDepthCopy(null)) : copyPass);
          } else if (scalarVolumes.length) {
            throw new RenderDeviceError("Scalar volumes require an opaque-depth copy", "SCALAR_VOLUME_DEPTH_COPY_UNAVAILABLE");
          }
          const afterOpaqueBarriers: string[] = [];
          prepareVolumeMask(shared, forwardContext);
          frameHooks.addPasses(this.graph, "after-opaque", items, transmissionRequested ? pass => {
            const barrier = `a3d.internal.transmission.after-opaque.${afterOpaqueBarriers.length}`;
            afterOpaqueBarriers.push(barrier);
            return withGraphDependencies(pass, [], [barrier]);
          } : undefined);
          frameHooks.frameContext(items).blackboard.set("prd01.opaqueColorResource", opaqueColorResource);
          const writes = frameHooks.addPasses(this.graph, "transmission", items, transmissionRequested ? pass =>
            pass.writes.includes("prd04.transmission.color") ? withGraphDependencies(pass, afterOpaqueBarriers) : pass : undefined);
          captureReads = writes.includes("prd04.transmission.color") ? ["prd04.transmission.color"] : [];
        }
        let lastColorResource = opaqueColorResource;
        if (phaseOrder.transmission.length > 0) {
          lastColorResource = "aura.scene.color.transmission";
          this.graph.addPass(new ForwardPass({
            ...shared,
            items: phaseOrder.transmission,
            framePass: { name: "prd01.transmission", reads: [opaqueColorResource, ...captureReads], writes: [lastColorResource] }
          }));
        }
        frameHooks.addTransparentContributorPasses(this.graph, items);
        const { ctx: contributorCtx, queues } = frameHooks.transparentQueues(items);
        const volumeRuns = this.scalarVolumeRuns(scalarVolumes, source, resolvedCamera, scalarVolumeCameraPosition, scalarVolumeGeneration);
        const transparentQueues = [...queues, ...volumeRuns];
        const splatRuns = this.gaussianSplatRuns(gaussianSplats, source, resolvedCamera, postprocess, qrOutput, phaseOrder.transparent.filter(entry => Number.isFinite(entry.sortDepth)), transparentQueues);
        assertForwardPhaseOrder(phaseOrder, frameHooks, contributorFlags, queues, [...transparentQueues, ...splatRuns]);
        const transparentReads = [lastColorResource, ...captureReads, ...(scalarVolumes.length ? ["aura.scene.depth.copy"] : [])];
        this.graph.addPass(weightedPass
          ? weightedPass({ reads: transparentReads, queues: [...transparentQueues, ...splatRuns], contributorContext: contributorCtx })
          : new InterleavedTransparentPass({ ...shared, items: [] }, phaseOrder.transparent, [...transparentQueues, ...splatRuns], contributorCtx, transparentReads));
        frameHooks.addPasses(this.graph, "after-transparent", items);
      } else {
        const forwardContext = frameHooks.frameContext(items);
        const forwardOptions: ForwardPassOptions = {
          items,
          sorting,
          onPendingProgramDraw: this.recordPendingProgramDraw,
          ...(assertNativeDofCurrent ? { nativeDepthCoverage: { assertCurrent: assertNativeDofCurrent } } : {}),
          photometricFrame,
          projectedSpotFrame,
          disableCombinedDraw: clippingFrame.hasMaterialResolver || !!sorting,
          framePass: contactReads.length ? { name: "forward", reads: contactReads, writes: ["color"] } : undefined,
          frameContext: forwardContext,
          lights,
          environmentLighting,
          environmentFog,
          inputColorResource: environmentBackground ? ENVIRONMENT_BACKGROUND_COLOR_RESOURCE : undefined,
          shadowMap: rendererShadowMap,
          cameraPosition,
          cameraViewMatrix: forwardCamera.view,
          cameraViewProjectionMatrix: rasterViewProjection,
          // SH-02: `material.custom` frame built-ins (u_projectionMatrix, u_time).
          auraFrameCamera: rasterProjection ? { projectionMatrix: rasterProjection } : undefined,
          customFrameCamera: rasterCustomCamera(resolvedCamera, forwardCamera.projection, rasterProjection),
          timeSeconds: frameHooks.timeSeconds,
          outputColorSpace: postprocess ? "linear" : "srgb",
          shaderLibrary: this.shaderLibrary,
          ...(selectiveRequested ? { selectiveBloom: selectiveFrame } : {})
        };
        const forward = new ForwardPass(forwardOptions);
        this.authorizeStaticUnlitPairFrame(forward, source, Boolean(postprocess || deferredInFrame || nativeDofPlan
          || environmentBackground || environmentFog || explicitRenderTarget || (shadowOptions && !compilerFrameShadowDisabled(source, shadowOptions)) || explicitShadowMap || rendererShadowMap
          || clippingFrame.mayClip || clippingFrame.hasMaterialResolver || prepareAdvanced || contactReads.length
          || photometricFrame || projectedSpotFrame));
        const deferred = deferredInFrame ? this.deferredOpaquePass({ forward,
          forwardFor: subset => new ForwardPass({ ...forwardOptions, items: subset, framePass: { name: "forward.hybrid", reads: contactReads, writes: ["color"] } }),
          items, target: ownedTargets[0], postprocess, qrOutput, frameContext: forwardContext, lights,
          environment: environmentLighting, fog: environmentFog, shadow: rendererShadowMap, background: environmentBackground,
          cameraPosition, viewProjection: rasterViewProjection }) : undefined;
        if (selectiveRequested && postprocess && ownedTargets[0]) {
          // Async frames yield between forward and bloom (post-hdr hooks and
          // the deferred v2 import). Another submission could overwrite a
          // reused signal target during that gap, so keep the ordinary path.
          setSelectiveBloomSkipped(this.canvas ?? this.device, collectedItems.bloomMetadataUnsafe ? "batching" : "async-frame");
        }
        this.graph.addPass(deferred ?? forward);
        frameHooks.addPasses(this.graph, "after-opaque", items);
        frameHooks.frameContext(items).blackboard.set("prd01.opaqueColorResource", "color");
        frameHooks.addPasses(this.graph, "transmission", items);
        frameHooks.addPasses(this.graph, "transparent", items);
        frameHooks.addPasses(this.graph, "after-transparent", items);
      }
      if (clippingFrame.hasActiveGlobal() && frameHooks.hasExtraSceneGeometry()) {
        if (rendererQrFlags(this.device).on("A3D_QR_STRICT")) {
          throw new RenderDeviceError("Scene clipping cannot yet cover contributor-owned geometry", "SCENE_CLIPPING_CONTRIBUTOR_UNSUPPORTED");
        }
        warnClippingContributorsDegradedOnce();
      }
      placeContactProducers(frameHooks, this.graph);
      if (contactReads.length) {
        let replayDetail: string | undefined;
        const degradeReason = !frameHooks.contactGraphIsSafe() ? "unverified-graph-passes"
          : gaussianSplats.length > 0 ? "gaussian-splats"
          : scalarVolumes.length > 0 ? "scalar-volumes"
          : !isTrustedDefaultShaderLibrary(this.shaderLibrary) ? "custom-shader-library"
          : (replayDetail = forwardContactGuards().frameUnsafeReason(items, rendererQrFlags(this.device), rendererQrFlags(this.device).on("A3D_QR_STRICT"))) !== undefined ? "unverified-draw-participants" : undefined;
        if (degradeReason) {
          // The producer pass stays in the graph (the mask resource keeps its writer), but it publishes nothing:
          // the forward draws run without the mask. Only strict mode keeps the old hard failure.
          setContactShadowMask(this.device, undefined);
          const blackboard = frameHooks.frameContext(items).blackboard;
          blackboard.delete("prd02.contactShadowMask");
          if (rendererQrFlags(this.device).on("A3D_QR_STRICT")) {
            throw new RenderDeviceError("Contact shadows require verified graph passes and depth participants", "CONTACT_SHADOW_DEPTH_UNSUPPORTED", { reason: degradeReason });
          }
          blackboard.set(CONTACT_SHADOW_DEGRADED_KEY, degradeReason);
          warnContactShadowDegradedOnce(degradeReason, replayDetail);
        }
      }
      if (this.benchmarkMaskArmed) {
        benchmarkFrame = this.makeBenchmarkMaskFrame({ items, viewProjection: rasterViewProjection, layerMask: resolvedCamera?.layerMask, cameraPosition, postprocess, output: explicitRenderTarget, mergedIdentities, hasExtraSceneGeometry: frameHooks.hasExtraSceneGeometry() || scalarVolumes.length > 0, hasSplats: gaussianSplats.length > 0 });
        if ("items" in benchmarkFrame) {
          try { benchmarkResourcesValid = benchmarkResourceGuard(items, this.device); }
          catch { benchmarkFrame = { unsupported: "submitted geometry or materials cannot be snapshotted" }; }
        }
      }
      // C-28 (#90): scope the forward-phase CPU submission for frameStats.
      const asyncProgramFlags = rendererQrFlags(this.device);
      const asyncDirectPreflightEligible = directCanvas && !ssaa && !nativeDofPlan && !transmissionRequested && !clippingFrame.mayClip
        && !frameHooks.hasExtraSceneGeometry() && gaussianSplats.length === 0 && scalarVolumes.length === 0
        && !selectiveRequested && !hasForwardDrawHooks() && !this.device.contextLost && !this.device.disposed;
      const asyncHasVolumetricActive = cleanupFrameContext.blackboard.has("prd07.volumetric.active");
      const skipAsyncDirectPreflight = asyncDirectPreflightEligible && this.submittedFrames > 0 && !this.lastDirectPreflightHeld
        && this.lastDirectPreflightState !== null
        && this.matchesDirectPreflightLive(
          this.lastDirectPreflightState, items, lights, environmentLighting, environmentFog, rendererShadowMap,
          asyncProgramFlags, contactReads.length > 0, Boolean(photometricFrame), Boolean(projectedSpotFrame), asyncHasVolumetricActive
        );
      const asyncDirectSnapshot = skipAsyncDirectPreflight
        ? this.lastDirectPreflightState
        : asyncDirectPreflightEligible
          ? this.buildDirectPreflightSnapshot(items, lights, environmentLighting, environmentFog, rendererShadowMap, asyncProgramFlags,
              contactReads.length > 0, Boolean(photometricFrame), Boolean(projectedSpotFrame), asyncHasVolumetricActive)
          : null;
      let readyToDraw: boolean;
      if (!directCanvas) {
        readyToDraw = true;
      } else if (skipAsyncDirectPreflight) {
        this.clearAndApplyView(clearColor);
        readyToDraw = true;
      } else {
        readyToDraw = this.preflightDirectCanvas(priorMissCount, clearColor);
      }
      if (readyToDraw) {
        const draw = () => {
          this.executeSceneSamples(ssaa, ownedTargets[0], clearColor, frameHooks);
          this.drawDeferredMotion(postprocess, ownedTargets[0], ssaa !== undefined);
        };
        if (this.frameStatsMonitor) this.frameStatsMonitor.scope("forward", draw);
        else draw();
      }
      const holdOutput = !readyToDraw || (Boolean(directCanvas || postprocess || qrOutput || this.renderingViews) && this.holdOutputOnPendingPrograms(priorMissCount));
      if (directCanvas) {
        this.lastDirectPreflightHeld = holdOutput;
        this.lastDirectPreflightState = !holdOutput && asyncDirectSnapshot ? asyncDirectSnapshot : null;
      }
      const captureHdr = this.capture?.requested ? () => this.resolveFrameCapture(ownedTargets[0], {
        items, sorting, cameraPosition, cameraViewMatrix: forwardCamera.view, cameraViewProjectionMatrix: rasterViewProjection,
        auraFrameCamera: rasterProjection ? { projectionMatrix: rasterProjection } : undefined,
        timeSeconds: frameHooks.timeSeconds, frameContext: frameHooks.frameContext(items)
      }, Boolean(explicitRenderTarget), !(nativeDofFrame || ssaa || gaussianSplats.length || scalarVolumes.length || frameHooks.hasExtraSceneGeometry())) : undefined;
      if (!holdOutput && nativeDofFrame) {
        assertNativeDofCurrent!();
        this.device.sealNativeDepthOfFieldFrame!(nativeDofFrame);
        if (!this.device.validateNativeDepthOfFieldFrame!(nativeDofFrame, nativeDofFrame.source)) {
          throw new RenderDeviceError("Native depth-of-field coverage proof is unavailable", "NATIVE_DOF_FRAME_STALE");
        }
        // A 4x producer was resolved into the frame source; post reads that slot.
        if (ownedTargets[0] !== nativeDofFrame.source) ownedTargets[0] = nativeDofFrame.source;
      }
      if (!holdOutput && postprocess) {
        bindPostContactFrame(diagnosticToken, frameHooks.frameContext(items));
        postprocess = bindRendererSsrProjection(postprocess, cameraViewProjection ?? identityMat4());
        const frameCamera = toFrameCamera(resolvedCamera, cameraViewProjection, cameraPosition);
        postprocess = {
          ...postprocess,
          cameraFrame: frameCamera && temporalPrevVp ? { ...frameCamera, previousViewProjectionMatrix: temporalPrevVp } : frameCamera,
          postFrameContext: {
            source,
            items,
            scopeId: this.viewScopeId,
            viewId: this.activeViewId,
            frameId: this.authoredFrameId,
            noiseFrameId: this.authoredFrameId - this.redrawnFrames,
            timeSeconds: frameHooks.timeSeconds,
            diagnosticToken,
            cameraCut: this.activeCameraCut || temporalAutoReset,
            ...(nativeDofFrame ? { nativeDepthOfFieldFrame: nativeDofFrame } : {}),
            ...(!nativeDofFrame && this.nativeDofRoute ? { nativeDepthOfFieldRoute: this.nativeDofRoute } : {}),
            sceneDepth: {
              texture: ownedTargets[0]?.depthTexture ?? null,
              available: (ownedTargets[0]?.depthTexture ?? null) !== null,
              linearize: {
                near: frameCamera?.near ?? 0.1,
                far: frameCamera?.far ?? 1000,
                orthographic: frameCamera?.projection === "orthographic",
                // Custom depth consumers decode with the frame's convention.
                ...(frameCamera?.depth ? { depth: frameCamera.depth } : {}),
                ...(frameCamera?.projectionMatrixInverse ? { projectionMatrixInverse: frameCamera.projectionMatrixInverse } : {})
              }
            }
          }
        };
        // C-28 (#91): "post" scope. FrameStats.scope is synchronous, so on the
        // async path it times the CPU submission up to the first await.
        await this.scopePost(async () => {
          await this.inspectContributorPhaseAsync("post-hdr", () => frameHooks.runPhaseAsync("post-hdr", items, postprocess !== undefined));
          this.assertAuthoredFrameCurrent();
          if (nativeDofFrame) assertNativeDofCurrent!();
          if (prd07View) assertPrd07RendererOperation(prd07View.operation);
          if (this.disposed || this.device.disposed) return;
          postprocess = this.finishSelectiveBloom(postprocess!, selectiveFrame, selectiveRequested, route.legacyGraph ? withCoreOutputOff(rendererQrFlags(this.device)) : rendererQrFlags(this.device), Boolean(environmentBackground), ownedTargets[0], source);
          if (selectiveRequested) recordBloomSelection(this.canvas ?? this.device, collectedItems.logicalItems,
            postSkippedReasons(this.canvas ?? this.device).find(reason => reason.startsWith("POST_SELECTIVE_BLOOM_UNAVAILABLE:")));
          postprocess = bindGodRayShadow(postprocess, rendererShadowMap, shadowSunTravel(lights), reason => recordPostSkipped(reason, diagnosticToken));
          postprocess = this.withPostRenderScale(postprocess!, ownedTargets[0]);
          assertScalarVolumeFrameCurrent(scalarVolumes, this.device, scalarVolumeGeneration);
          captureHdr?.();
          await this.withNativePostRendererPassAsync(diagnosticToken, () => this.executePostprocessAsync(postprocess!, ownedTargets, explicitRenderTarget));
          if (prd07View) assertPrd07RendererOperation(prd07View.operation);
          this.assertAuthoredFrameCurrent();
        });
        if (!this.disposed && !this.device.disposed && postprocess.temporal && (postprocess.motionBlur || postprocess.taa)) this.stageTemporalHistory(Boolean(postprocess.taa));
      } else if (!holdOutput && qrOutput) {
        await this.scopePost(() => this.inspectContributorPhaseAsync("post-hdr", () => frameHooks.runPhaseAsync("post-hdr", items, true)));
        this.assertAuthoredFrameCurrent();
        if (prd07View) assertPrd07RendererOperation(prd07View.operation);
        if (!this.disposed && !this.device.disposed) {
          assertScalarVolumeFrameCurrent(scalarVolumes, this.device, scalarVolumeGeneration);
          captureHdr?.();
          this.inspectPhase("output", ["scene.hdr"], ["output"], () => this.executeOutputPass(frameHooks, items, ownedTargets[0] ?? null, explicitRenderTarget));
        }
      }
      if (!holdOutput && !this.disposed && !this.device.disposed) {
        await this.inspectContributorPhaseAsync("after-output", () => frameHooks.runPhaseAsync("after-output", items));
        if (prd07View) assertPrd07RendererOperation(prd07View.operation);
        this.assertAuthoredFrameCurrent();
        if (benchmarkFrame && frameHooks.hasExtraSceneGeometry()) benchmarkFrame = { unsupported: "additional contributor geometry is unsupported" };
        frameCompleted = true;
      }
    } catch (error) {
      frameFailure = { error };
      this.lastShadowEvidence = null;
      this.pendingShadowEvidence = null;
      cleanup(() => consumeTaaHistoryWritten(this.viewScopeId, this.activeViewId, this.authoredFrameId));
      cleanup(() => consumePostV2Presented(this.viewScopeId, this.activeViewId, this.authoredFrameId));
      if (this.activePostEffectSignatures.has(this.activeViewId)) {
        cleanup(() => this.releasePostEffectView(this.activeViewId));
      }
      if (postprocess?.temporal) {
        cleanup(() => this.temporalHistory?.reset("camera-cut", this.activeViewId));
        this.lastTemporalCameraPosition.delete(this.activeViewId);
      }
      throw error;
    } finally {
      const frameContext = cleanupFrameContext;
      const transmission: { value?: ReturnType<typeof prd04TransmissionDiagnostics> } = {};
      if (passGroupDevice) cleanup(() => { if (!this.device.disposed) passGroupDevice.endPassGroupBatch(); });
      cleanup(() => { if (!this.device.disposed) this.device.resetFrameView?.(); });
      cleanup(() => this.finishInspectedView());
      cleanup(() => closeFrameInspectionView(frameContext.blackboard));
      cleanup(() => { transmission.value = prd04TransmissionDiagnostics(frameContext); });
      cleanup(() => frameHooks.setSceneDepthCopy(null));
      cleanup(() => frameHooks.setSceneDepthCoverage(null));
      cleanup(() => { if (nativeDofFrame) this.device.cancelNativeDepthOfFieldFrame?.(nativeDofFrame); });
      cleanup(() => releaseTransmissionFrame(frameContext));
      cleanup(() => {
        if (transmission.value && !this.disposed && !this.device.disposed) this.transmissionViews.set(this.activeViewId, { frameId: this.authoredFrameId, diagnostics: frameCompleted ? transmission.value : { ...transmission.value, targetActive: false, mipCount: 0 } });
      });
      cleanup(() => {
        if (this.device.disposed) return;
        if (this.temporalHistory) this.temporalHistory.endDeviceFrame(this.device, this.activeViewId, this.authoredFrameId, frameCompleted);
        else this.device.endFrame();
      });
      cleanup(() => this.finishPhotometricFrame(photometricFrame));
      cleanup(() => this.finishProjectedSpotFrame(projectedSpotFrame));
      cleanup(() => this.finishPackedLoopFrame(packedLoopFrame));
      cleanup(() => {
        if (this.resolutionGovernor && this.frameStatsMonitor) {
          const frameSample = this.frameStatsMonitor.end();
          this.resolutionGovernor.sample(frameSample.intervalMs, frameSample.gpuMs);
        }
      });
      for (const shadowPass of ownedShadowPasses) {
        cleanup(() => shadowPass.dispose());
      }
      for (const target of ownedTargets) {
        // The reused forward-color target outlives the frame; disposing it here would reintroduce a
        // per-frame allocation.
        cleanup(() => { if (!this.isReusedTarget(target)) target.dispose(); });
      }
      throwRendererFrameCleanupFailures(frameFailure, cleanupErrors);
    }
    if (frameCompleted && !this.disposed && !this.device.disposed && this.benchmarkMaskArmed && benchmarkFrame) {
      this.lastBenchmarkMaskFrame = benchmarkResourcesValid && !benchmarkResourcesValid() ? { unsupported: "submitted resources changed during the frame" } : benchmarkFrame;
      this.benchmarkMaskResourcesValid = benchmarkResourcesValid;
    }
    if (frameCompleted && !this.renderingViews) this.markFrameSubmitted();
    return this.buildFrameDiagnostics(cleanupFrameContext, frameCompleted, collectionDiagnostics, postprocess, ownedTargets, postprocessTargetFormat, nativeDofFrame);
  }
  /**
   * C-02 (PRD-01 §8.2/§403): warm-then-block. Under `A3D_QR_CORE_GENERATOR`
   * (default-on under `A3D_QR_CORE`), precompiles the generated programs for
   * every allow-listed material in the frame — at the current tier and the
   * next-lower one — before the first draw, so the pass never async-skips in
   * steady state. Flag-off and non-generated materials are no-ops.
   */
  /**
   * Shared T0-06 warm input: the exact draw feature records the frame's
   * generated-program materials need (lights/shadow/environment axes at the
   * current tier). Returns `materials: []` early when nothing generated.
   */
  /**
   * Whether the frame being warmed writes straight to the canvas (no postprocess, no OutputPass): its generated programs
   * carry the sRGB-encode feature bit, so the warmed keys match the draw keys. Set right before each warm call.
   */
  private warmOutputSrgb = false;

  /** Direct WebGPU draws encode sRGB and must not inherit a previous P3 canvas. */
  private ensureWebGPUCanvasSrgb(): void {
    if (this.device.kind !== "webgpu") return;
    const result = this.device.negotiateOutputColorSpace?.("srgb");
    if (!result || result.active !== "srgb") {
      throw new RenderDeviceError("Direct WebGPU output requires an sRGB canvas", "WEBGPU_OUTPUT_COLOR_SPACE_UNAVAILABLE");
    }
  }

  private frameOutputsSrgb(source: RenderSource | Iterable<RenderItem> | Scene): boolean {
    // A weighted direct-canvas frame renders linear HDR into the private target (see `weightedPrivateTarget`).
    const weightedDirect = !(source instanceof Scene) && !isIterable(source) && source.transparencyMode === "weighted"
      && !collectRenderTarget(source) && (this.device.info.capabilities ?? []).includes("hdr-render-targets")
      && (this.device.info.capabilities ?? []).includes("depth-textures");
    return !collectPostprocess(source) && !qrCoreOutputOn(rendererQrFlags(this.device)) && !weightedDirect;
  }

  private collectWarmupInput(
    items: readonly RenderItem[],
    lights: readonly CollectedLight[],
    environmentLighting: EnvironmentLightingOptions | undefined,
    environmentFog: ForwardEnvironmentFogOptions | false | undefined,
    shadowMap: ForwardShadowMapOptions | undefined,
    cameraViewProjection: Float32Array | readonly number[] | undefined,
    flags: ReturnType<typeof rendererQrFlags>,
    tier: AuraQualityTier,
    shadowOptions?: RendererShadowOptions,
    prewarmClipping = false,
    frameContext?: FrameContributorContext,
    nativeDepthCoverage = false,
    perItem?: Map<RenderItem, Partial<ProgramFeatures>[]>
  ): WarmupInput {
    const ctx = { flags, tier: QUALITY_TIERS[tier] };
    // T0-05: one record per (material revision, selected feature bits) — the
    // draw key carries `ShaderFeature.select` bits per item, so the warm list
    // must too or warmed keys never match draw keys.
    const records = new Map<string, Partial<ProgramFeatures>>();
    const route = { core: qrCoreGeneratorOn(flags), lobes: qrMaterialsLobeProgramsOn(flags) };
    const fog = forwardFogMode(environmentFog);
    let axes: ReturnType<typeof forwardPassFeatureAxes> | undefined;
    const ensureAxes = () => {
      if (!axes) {
        const clustered = resolveForwardClusteredLighting(lights, this.width, this.height, cameraViewProjection, this.clusteredLightingPool, this.clusteredLighting);
        axes = forwardPassFeatureAxes({ lights, shadowMap, environmentLighting, environmentFog, clusteredLighting: this.clusteredLighting }, clustered !== null);
        clustered?.dispose();
      }
      return axes;
    };
    for (const item of items) {
      const material = item.material ?? (nativeDepthCoverage ? new UnlitMaterial() : undefined);
      const m = material instanceof MaterialInstance ? material.baseMaterial : material;
      if (!m || !material) continue;
      const mf = withLiveAlphaCutoff(withLivePhysicalMapFeatures(m.programFeatures(ctx), material, ctx), material);
      if (!materialRoutesToGeneratedProgram(m, route, ctx, mf.extensions)) continue;
      const selected = selectShaderFeatureBits({ item, pass: "forward", tier: ctx.tier, flags, frameContext });
      if (nativeDepthCoverage) selected[DEPTH_COVERAGE_FEATURE] = true;
      const advanced = advancedLightingItemBinding(item, { device: this.device, postScopeId: this.viewScopeId, viewId: this.activeViewId, frameIndex: this.authoredFrameId }, { deferLightmapContentCheck: true });
      if (advanced) {
        if (mf.lighting !== "lit") throw new RenderDeviceError("Advanced lighting requires a lit physical material", "ADVANCED_LIGHTING_PROGRAM_UNSUPPORTED", { material: m.name });
        Object.assign(selected, advancedLightingFeatures(advanced));
      }
      // E3 stage-2b: same probe-availability gate ForwardPass applies, so
      // warmed keys match draw keys for the `prd02.ibl` bit.
      if (selected[PRD02_IBL_FEATURE] !== undefined && !prd02IblEnvironmentAvailable(environmentLighting, item)) {
        delete selected[PRD02_IBL_FEATURE];
      }
      if (this.warmOutputSrgb) {
        selected[PROGRAM_OUTPUT_SRGB_FEATURE] = true;
        // Same rule as ForwardPass: direct sRGB output on WebGPU carries no indirect-fraction tag.
        if (this.device.kind === "webgpu") delete selected["prd03.indirectFraction"];
      }
      if (this.warmOutputSrgb && this.device.kind === "webgl2" && directOutputTone(this.device) === "neutral") selected[PROGRAM_OUTPUT_TONE_FEATURE] = "neutral";
      // #867 (games): same geometry-driven feature mask ForwardPass applies.
      const fmtInfo = warmupVertexFormatInfo(item.geometry.vertexBuffer.format);
      const has = fmtInfo.has;
      const selectedFeatures = { ...mf.features, ...selected };
      if (mf.lighting === "lit" && plainDiffuse(material)) selectedFeatures[PROGRAM_LAMBERT_FEATURE] = true;
      if (hasWideGamutColor(material)) selectedFeatures[WIDE_GAMUT_COLOR] = true;
      if (item.sceneGuide) selectedFeatures["a3d.sceneGuide"] = item.sceneGuide.channel;
      if (item.depthOutput) selectedFeatures[OUTPUT_HOOK_FEATURE] = depthOutputHook(item.depthOutput);
      // Warm the variant ForwardPass selects from the active frame convention.
      delete selectedFeatures["a3d.logarithmicDepth"];
      if (this.device.getDepthConvention?.()?.mode === "logarithmic") selectedFeatures["a3d.logarithmicDepth"] = true;
      delete selectedFeatures[PROGRAM_REVERSED_FOG_DEPTH_FEATURE];
      if (this.device.kind === "webgl2" && this.device.getDepthConvention?.()?.mode === "reversed") {
        selectedFeatures[PROGRAM_REVERSED_FOG_DEPTH_FEATURE] = true;
      }
      delete selectedFeatures["a3d.nativePrimitive"];
      const nativePrimitive = nativeUnlitPrimitiveForGeometry(item.geometry, this.device, mf.lighting);
      if (nativePrimitive) selectedFeatures["a3d.nativePrimitive"] = nativePrimitive;
      let record = featuresForGeometry({ ...mf, fog: m.fog === false ? "none" : fog, features: selectedFeatures }, has);
      if (item.depthOutput?.alphaCutoff !== undefined) record = { ...record, alphaMode: "mask" };
      if (record.vertexColorMode !== "off" && (record.lighting === "lit" || item.geometry.useVertexColors) && physicalVertexColorsForGeometry(item.geometry, this.device)) record = { ...record, vertexColors: true };
      // Same bone-texture skinning record ForwardPass draws; a geometry the draw rejects is not warmed.
      try { record = generatedSkinningForGeometry(record, item.geometry, m.name); } catch { continue; }
      const frameAxes = ensureAxes();
      if (record.specularAntialiasing && !hasActiveSpecularResponse(record, frameAxes, environmentLighting, item)) {
        record = { ...record, specularAntialiasing: false };
      }
      const geometryMask = fmtInfo.mask;
      const variants = prewarmClipping || itemMayClip(item)
        ? [record, { ...record, features: { ...record.features, "a3d.clipping": true } }]
        : [record];
      perItem?.set(item, variants);
      for (const variant of variants) {
        const key = programKey(variant);
        if (!records.has(key)) records.set(key, variant);
      }
    }
    if (records.size === 0) return { materials: [] };
    const resolvedAxes = ensureAxes();
    const shadows = resolvedAxes.shadows ? [resolvedAxes.shadows] : [];
    const contactOptIn = (shadowOptions as (RendererShadowOptions & { readonly prd02Contact?: unknown }) | undefined)?.prd02Contact;
    if (resolvedAxes.shadows && flags.on("A3D_QR_LIGHTING") && (flags.on("A3D_QR_LIGHTING_CONTACT") || contactOptIn != null) &&
        lights.some(light => light.kind === "directional" && light.castsShadow)) {
      // The producer publishes after warmup. Warm both the ordinary key and
      // contact keys, including item-specific disabled shadow-map axes.
      for (const cascades of new Set([resolvedAxes.shadows.cascades, 0 as const])) {
        for (const localShadows of new Set([resolvedAxes.shadows.localShadows, 0 as const])) {
          shadows.push({ ...resolvedAxes.shadows, cascades, localShadows, contact: true });
        }
      }
    }
    return {
      materials: [...records.values()],
      lights: [resolvedAxes.lights],
      shadows,
      environments: [resolvedAxes.environment],
      // Nothing draws a generated `pass: "depth"` program: shadow casters render through the PRD-02 depth shaders.
      includeDepth: false
    };
  }

  private bootSceneWarmed = false;

  /**
   * Frame-0 boot warmup helper: collects all scene/explicit `RenderItem`s without
   * frustum culling once per renderer lifetime (never re-invoking a one-shot
   * `collectRenderItems` callback) so off-frustum meshes behind the initial camera
   * are pre-warmed before `cache.markReady()` and never suffer draw-skips on a
   * rapid first camera turn.
   */
  private takeBootUnculledItems(
    source: RenderSource | Iterable<RenderItem> | Scene,
    cameraLayerMask?: number,
    culledObjects = 0,
    visibleLogicalItems?: readonly RenderItem[]
  ): readonly RenderItem[] | undefined {
    if (this.bootSceneWarmed) return undefined;
    this.bootSceneWarmed = true;
    if (culledObjects <= 0) return undefined;
    try {
      if (isIterable(source)) return undefined;
      const visibleSet = visibleLogicalItems ? new Set<RenderItem>(visibleLogicalItems) : undefined;
      if (source instanceof Scene) {
        return collectSceneRenderItems(source, {}, undefined, undefined, undefined, undefined, cameraLayerMask, undefined);
      }
      const unculled: RenderItem[] = [];
      if (source.scene) {
        unculled.push(...collectSceneRenderItems(source.scene, source, undefined, undefined, undefined, undefined, cameraLayerMask, undefined));
      }
      if (source.renderItems) {
        for (const item of source.renderItems) {
          if (visibleSet?.has(item)) continue;
          if (cameraLayerMask !== undefined && item.layerMask !== undefined && (item.layerMask & cameraLayerMask) === 0) continue;
          unculled.push(item);
        }
      }
      return unculled.length > 0 ? unculled : undefined;
    } catch {
      return undefined;
    }
  }

  private async warmGeneratedPrograms(
    items: readonly RenderItem[],
    lights: readonly CollectedLight[],
    environmentLighting: EnvironmentLightingOptions | undefined,
    environmentFog: ForwardEnvironmentFogOptions | false | undefined,
    shadowMap: ForwardShadowMapOptions | undefined,
    cameraViewProjection: Float32Array | readonly number[] | undefined,
    shadowOptions?: RendererShadowOptions,
    prewarmClipping = false,
    frameContext?: FrameContributorContext,
    nativeDepthCoverage = false,
    signal?: AbortSignal,
    bootUnculledItems?: readonly RenderItem[],
    variantPlan?: PrecompileVariantPlan
  ): Promise<{ readonly input: WarmupInput; readonly perItem: ReadonlyMap<RenderItem, readonly Partial<ProgramFeatures>[]>; readonly tier: AuraQualityTier; readonly cache: ReturnType<typeof rendererProgramCache> } | undefined> {
    const flags = rendererQrFlags(this.device);
    if (!qrGeneratedProgramsOn(flags)) return undefined;
    const tier: AuraQualityTier = this.qualityTierName ?? prd11LiveQualityTier(flags)?.tier ?? "high";
    const cache = rendererProgramCache(this.device, flags);
    const perItem = new Map<RenderItem, Partial<ProgramFeatures>[]>();
    let input = this.collectWarmupInput(items, lights, environmentLighting, environmentFog, shadowMap, cameraViewProjection, flags, tier, shadowOptions, prewarmClipping, frameContext, nativeDepthCoverage, perItem);
    if (variantPlan?.effects?.length) input = { ...input, effects: variantPlan.effects };
    const current = input.lights?.[0];
    if (current && variantPlan?.anticipated.length) {
      input = { ...input, lights: [current, ...variantPlan.anticipated.map((lights) => ({ ...lights, hemisphere: current.hemisphere }))] };
    }
    if (input.materials.length > 0) {
      const warmup = (this.programWarmup ??= new ProgramWarmup(cache));
      await warmup.warm(input, tier, variantPlan?.maxVariants);
    }
    if (bootUnculledItems && bootUnculledItems.length > 0) {
      try {
        const bootInput = this.collectWarmupInput(bootUnculledItems, lights, environmentLighting, environmentFog, shadowMap, cameraViewProjection, flags, tier, shadowOptions, prewarmClipping, frameContext, nativeDepthCoverage);
        if (bootInput.materials.length > 0) {
          const warmup = (this.programWarmup ??= new ProgramWarmup(cache));
          await warmup.warm(bootInput, tier);
        }
      } catch {
        /* Off-frustum boot warmup is best-effort and never blocks valid visible draws. */
      }
    }
    assertWarmupActive([signal]);
    // T0-06: the ready barrier for `programsCompiledSinceReady` — compiles
    // completing after the first warm count as steady-state leaks.
    cache.markReady?.();
    return { input, perItem, tier, cache };
  }

  /**
   * T0-06 / FLASH-1: the sync `render` half of warm-then-block. Uses `cache.precompile`
   * so `ProgramCache` invokes `acquireEntry(features, true)` synchronously
   * before its first `await`, bypassing `maxSyncCompilesPerFrame = 8` on sync backends
   * (`WebGPUDevice`, sync WebGL2) and preventing rapid-turn foreground mesh skips.
   */
  private warmGeneratedProgramsSync(
    items: readonly RenderItem[],
    lights: readonly CollectedLight[],
    environmentLighting: EnvironmentLightingOptions | undefined,
    environmentFog: ForwardEnvironmentFogOptions | false | undefined,
    shadowMap: ForwardShadowMapOptions | undefined,
    cameraViewProjection: Float32Array | readonly number[] | undefined,
    shadowOptions?: RendererShadowOptions,
    prewarmClipping = false,
    frameContext?: FrameContributorContext,
    nativeDepthCoverage = false,
    bootUnculledItems?: readonly RenderItem[]
  ): void {
    const flags = rendererQrFlags(this.device);
    if (!qrGeneratedProgramsOn(flags)) return;
    const tier: AuraQualityTier = this.qualityTierName ?? prd11LiveQualityTier(flags)?.tier ?? "high";
    const cache = rendererProgramCache(this.device, flags);
    let key: unknown[] | undefined;
    // What an earlier frame with the same frame-wide inputs already warmed is left out: a moving view changes the drawn
    // set nearly every frame, but only a new material, revision or vertex layout can need another program. `precompile`
    // starts every compile it is given, so nothing has to be asked for twice, whatever else the cache has pending.
    const wetness = readRegisteredPrd07WetnessState(frameContext);
    const scratch = this.syncWarmupScratch;
    scratch.length = 0;
    scratch.push(
      cache, this.device.generation, flags, tier, this.warmOutputSrgb, directOutputTone(this.device),
      this.device.getDepthConvention?.()?.mode, prewarmClipping, nativeDepthCoverage,
      shaderFeaturesFor(flags), materialLobes(flags),
      forwardFogMode(environmentFog), isRegisteredPrd07ForwardFogActive(frameContext),
      wetness.wetness > 0 || wetness.rainRipples > 0 || wetness.snowCover > 0,
      environmentLighting?.proceduralMap !== undefined,
      environmentLighting?.environmentCubeMapTexture?.texture?.dimension,
      environmentLighting?.environmentMapTexture?.texture !== undefined,
      prd02IblEnvironmentAvailable(environmentLighting),
      environmentLighting?.environmentMapSpecularIntensity,
      shadowMap !== undefined, shadowMap?.cascades?.length ?? 0,
      (shadowMap?.localShadows?.slots.size ?? 0) > 0,
      shadowMap?.pointLight !== undefined && shadowMap.pointLight.strength !== 0,
      shadowMap?.spotLight !== undefined && shadowMap.spotLight.strength !== 0,
      shadowMap?.pcss !== undefined,
      lights.length
    );
    for (let i = 0; i < lights.length; i += 1) {
      const light = lights[i]!;
      scratch.push(light.kind, light.castsShadow === true, (light as { readonly localShadowSlot?: unknown }).localShadowSlot !== undefined);
    }
    if (lights.length > FORWARD_DIRECT_LIGHT_CAPACITY || this.clusteredLighting?.enabled) scratch.push(this.clusteredLighting?.enabled, this.width, this.height, cameraViewProjection !== undefined,
      lights.some((light) => light.kind !== "directional" && light.range > 0), lights.some((light) => light.photometricProfile !== undefined));
    // Without tiles the lights beyond the direct capacity are picked by position and strength: every item is warmed again then.
    const placed = lights.length > FORWARD_DIRECT_LIGHT_CAPACITY && this.clusteredLighting?.enabled === false;
    let keyValid = true;
    // Items whose programs depend on more than their key are warmed again every frame.
    const frameInputs = scratch.length, keyed: RenderItem[] = [], always: RenderItem[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      const mat = item.material;
      if (placed || !mat || itemMayClip(item) || item.morphTargets?.length || item.instanceAttributes?.length) {
        keyValid = false;
        always.push(item);
        continue;
      }
      const base = mat instanceof MaterialInstance ? mat.baseMaterial : mat;
      keyed.push(item);
      scratch.push(
        mat,
        base.getFeatureRevision(),
        mat instanceof MaterialInstance ? mat.getFeatureOverrideRevision() : 0,
        item.geometry.vertexBuffer.format,
        item.geometry.topology,
        item.geometry.useVertexColors === true,
        item.instanceTransforms !== undefined,
        item.instanceColors !== undefined,
        item.skinning !== undefined,
        item.skinning?.jointCount ?? 0,
        item.receiveShadow !== false,
        item.environmentCube?.texture?.dimension,
        item.sceneGuide?.channel,
        item.depthOutput?.packing,
        item.depthOutput?.near,
        item.depthOutput?.far,
        item.depthOutput?.alphaCutoff
      );
    }
    if (keyValid) {
      if (!bootUnculledItems && this.syncWarmup && sameForwardFeatureInputs(this.syncWarmup, scratch)) return;
      key = scratch.slice();
    }
    const frame = scratch.slice(0, frameInputs);
    let warmed = warmedItems.get(this);
    if (!warmed || !sameForwardFeatureInputs(warmed.frame, frame)) warmed = { frame, byMaterial: new WeakMap() };
    const size = keyed.length ? (scratch.length - frameInputs) / keyed.length : 0;
    const fresh = [...keyed.filter((_, i) => rememberWarmed(warmed, scratch, frameInputs + i * size, size)), ...always];
    if (fresh.length === 0 && !bootUnculledItems) { this.syncWarmup = key; return; }
    // Kept only once the list below exists: a frame whose collection throws warms everything again.
    warmedItems.delete(this);
    const input = this.collectWarmupInput(fresh, lights, environmentLighting, environmentFog, shadowMap, cameraViewProjection, flags, tier, shadowOptions, prewarmClipping, frameContext, nativeDepthCoverage);
    const featuresList = collectWarmupFeatures(input, tier);
    this.syncWarmup = key;
    warmedItems.set(this, warmed);
    if (featuresList.length > 0) {
      void cache.precompile(featuresList).catch(() => {
        if (this.syncWarmup === key) this.syncWarmup = undefined;
        if (warmedItems.get(this) === warmed) warmedItems.delete(this);
      });
    }
    if (bootUnculledItems && bootUnculledItems.length > 0) {
      try {
        const bootInput = this.collectWarmupInput(bootUnculledItems, lights, environmentLighting, environmentFog, shadowMap, cameraViewProjection, flags, tier, shadowOptions, prewarmClipping, frameContext, nativeDepthCoverage);
        const bootFeatures = collectWarmupFeatures(bootInput, tier);
        if (bootFeatures.length > 0) {
          void cache.precompile(bootFeatures).catch(() => {});
        }
      } catch {
        /* Off-frustum boot warmup is best-effort and never blocks valid visible draws. */
      }
    }
    cache.markReady?.();
  }

  renderScene(scene: RenderSource | Scene, camera?: CameraLike): RenderDeviceDiagnostics {
    return this.render(scene, camera);
  }
  renderItems(items: Iterable<RenderItem>, camera?: CameraLike, options: Omit<RenderSource, "renderItems"> = {}): RenderDeviceDiagnostics {
    return this.render({ ...options, renderItems: items }, camera);
  }
  captureFrame(source?: RenderSource | Iterable<RenderItem> | Scene, camera?: CameraLike): RendererFrameCaptureWithMetadata {
    let diagnostics: RenderDeviceDiagnostics;
    if (source) {
      this.staticUnlitCaptureDepth += 1;
      try { diagnostics = this.render(source, camera); }
      finally { this.staticUnlitCaptureDepth -= 1; }
    } else diagnostics = this.device.getDiagnostics();
    const pixels = this.device.readPixels(0, 0, this.width, this.height);
    const metadata = createRendererFrameCaptureMetadata(this.device, this.width, this.height, pixels, diagnostics);
    return {
      width: this.width,
      height: this.height,
      pixels,
      diagnostics,
      capturedAt: metadata.capturedAt,
      renderSize: metadata.renderSize,
      pixelHash: metadata.pixelHash,
      pixelDigest: metadata.pixelDigest,
      pixelStats: metadata.pixelStats,
      diagnosticsSummary: metadata.diagnosticsSummary,
      metadata
    };
  }
  getDiagnostics(): RenderDeviceDiagnostics {
    const diagnostics = this.device.getDiagnostics();
    const cleanupIssues = [
      ...(this.temporalLossCleanupFailures.length ? ["Temporal history cleanup failed during device loss"] : []),
      ...(this.nativeDrawingRetirementFailures().length ? ["Native drawing retirement failed"] : [])
    ];
    return { ...diagnostics,
      ...(cleanupIssues.length ? { lastError: [diagnostics.lastError, ...cleanupIssues].filter(Boolean).join("; ") } : {}),
      ...(this.lastDrawingPath ? { drawingPath: this.lastDrawingPath } : {}), ...this.temporalDiagnostics() };
  }
  private disposeParticleSimulations(): void {
    if (this.particleCleanupInProgress) return;
    this.particleCleanupPending = true;
    this.particleCleanupInProgress = true;
    try {
      disposeRegisteredPrd07GpuSimsForOwner(this.device, this.viewScopeId);
      this.particleCleanupPending = false;
    } finally {
      this.particleCleanupInProgress = false;
    }
  }
  private ownsDeviceRetirement(): boolean {
    return this.retiredDeviceCleanupOwner
      && rendererDeviceDisposalOwners.get(this.device) === this.deviceDisposalOwner
      && !rendererDeviceOwners.has(this.device);
  }

  /**
   * Observe this renderer's drawing retirements and its final device release.
   * A renderer handing a shared device to a peer does not wait for that peer.
   */
  async whenOwnedDeviceDisposed(): Promise<void> {
    // Native drawing allocations are renderer-owned, even when a live peer
    // owns the shared device. Their queue fences must not be mistaken for
    // completed teardown merely because this renderer handed off the device.
    const drawing = this.disposed || this.disposalInProgress ? this.whenNativeDrawingRetired() : Promise.resolve();
    // Start the existing device receipt before yielding, so a later retry
    // cannot change which device disposal attempt this caller observes.
    const device = this.observeOwnedDeviceDisposal();
    await Promise.all([drawing, device]);
  }

  private async observeOwnedDeviceDisposal(): Promise<void> {
    const device = this.device;
    let version = this.deviceDisposalVersion;
    try {
      if (!this.ownsDeviceRetirement()) return;
      if (!device.disposed) {
        throw new RenderDeviceError("Render device disposal did not complete", "RENDERER_DEVICE_DISPOSAL_INCOMPLETE");
      }
      const whenDisposed = device.whenDisposed;
      if (!this.ownsDeviceRetirement()) return;
      if (whenDisposed) {
        const completion = whenDisposed.call(device);
        if (!this.ownsDeviceRetirement()) {
          void Promise.resolve(completion).catch(() => {});
          return;
        }
        await completion;
      }
      if (!this.ownsDeviceRetirement()) return;
      const pending = (device as RenderDevice & { readonly [resourceDisposalPending]?: boolean })[resourceDisposalPending] === true;
      this.deviceCompletionPending = pending;
      if (this.deviceCompletionPending) {
        if (!whenDisposed) {
          throw new RenderDeviceError("Render device disposal did not complete", "RENDERER_DEVICE_DISPOSAL_INCOMPLETE");
        }
        // A lane wrapper can have observed native retirement still in flight.
        // Once it succeeds, give that retryable wrapper a chance to record its
        // completed native phase; its own already-completed phases stay closed.
        this.disposeOwnedDevice();
        version = this.deviceDisposalVersion;
        if (!this.ownsDeviceRetirement()) return;
        await device.whenDisposed?.();
      }
      if (this.ownsDeviceRetirement() && (!device.disposed
          || (device as RenderDevice & { readonly [resourceDisposalPending]?: boolean })[resourceDisposalPending] === true)) {
        throw new RenderDeviceError("Render device disposal did not complete", "RENDERER_DEVICE_DISPOSAL_INCOMPLETE");
      }
      this.deviceCompletionPending = false;
      if (this.deviceDisposalVersion === version) this.deviceCompletionFailed = false;
    } catch (error) {
      if (this.deviceDisposalVersion === version && this.ownsDeviceRetirement()) this.deviceCompletionFailed = true;
      throw error;
    }
  }

  private disposeOwnedDevice(): void {
    const device = this.device;
    if (rendererDeviceDisposalOwners.get(device) !== this.deviceDisposalOwner || rendererDeviceOwners.has(device)) return;
    if (rendererDeviceDisposalsInProgress.has(device)) {
      throw new RenderDeviceError("Render device disposal is already in progress", "RENDERER_DEVICE_DISPOSAL_BUSY");
    }
    // Native devices can close before their cleanup completes; backends without
    // the optional receipt use `disposed` as their completion contract.
    if (device.disposed && !this.deviceCompletionFailed
        && (device as RenderDevice & { readonly [resourceDisposalPending]?: boolean })[resourceDisposalPending] !== true) return;
    // A completion getter can run user code; ownership may have changed while
    // querying it, just as it can during the other cleanup callbacks.
    if (rendererDeviceDisposalOwners.get(device) !== this.deviceDisposalOwner || rendererDeviceOwners.has(device)) return;
    rendererDeviceDisposalsInProgress.add(device);
    try {
      this.deviceDisposalVersion += 1;
      device.dispose();
      if (!device.disposed) {
        throw new RenderDeviceError("Render device disposal did not complete", "RENDERER_DEVICE_DISPOSAL_INCOMPLETE");
      }
      const pending = (device as RenderDevice & { readonly [resourceDisposalPending]?: boolean })[resourceDisposalPending] === true;
      if (rendererDeviceDisposalOwners.get(device) !== this.deviceDisposalOwner || rendererDeviceOwners.has(device)) return;
      // Keep the last-owner token even when a void disposer returned before
      // its receipt. whenOwnedDeviceDisposed() reports an incomplete backend
      // which cannot provide an asynchronous completion.
      this.deviceCompletionPending = pending;
      this.deviceCompletionFailed = false;
    } catch (error) {
      // An asynchronous backend retains an attempt receipt even when its
      // synchronous close failed after setting disposed. A later explicit
      // retry must refresh that receipt without repeating native destruction.
      try {
        if (device.disposed && device.whenDisposed
            && (device as RenderDevice & { readonly [resourceDisposalPending]?: boolean })[resourceDisposalPending] === true) {
          this.deviceCompletionFailed = true;
        }
      } catch { /* Preserve the disposal failure. */ }
      throw error;
    } finally {
      rendererDeviceDisposalsInProgress.delete(device);
    }
  }

  private retireRendererDevice(release: (action: () => void) => void): void {
    // The device's own sweep may visit the same targets. Keep this renderer
    // registered until its failed temporal cleanup no longer owns resources,
    // including when another renderer on the device disposes in the meantime.
    if (this.temporalCleanupPending && this.temporalHistory && rendererTemporalHistoryOwners.get(this.temporalHistory) === this.viewScopeId
        && this.temporalHistory[resourceDisposalPending]) return;
    if (!removeRendererDeviceOwner(this.device, this)) return;
    this.retiredDeviceCleanupOwner = true;
    rendererDeviceDisposalOwners.set(this.device, this.deviceDisposalOwner);
    // Own leases were already attempted above; do not retry failures twice in
    // this dispose call. Retired peers survive until the final device owner.
    release(() => this.host.post.drainRetiredChainTargets(false));
    if (rendererDeviceDisposalOwners.get(this.device) === this.deviceDisposalOwner
        && !rendererDeviceOwners.has(this.device)) {
      release(() => {
        const store = globalThis as Record<symbol, unknown>;
        const key = Symbol.for("@aura3d/rendering/activeWebGPUFeatures/v1");
        if (store[key] === this.device) delete store[key];
      });
      release(() => notifyDevicePostResourcesResize(this.device, 0, 0));
      release(() => disposeBatchPlanCacheFor(this.device));
    }
    // A cleanup callback can construct another renderer on this device.
    // Never dispose its shared caches or device after ownership returns.
    if (rendererDeviceDisposalOwners.get(this.device) === this.deviceDisposalOwner && !rendererDeviceOwners.has(this.device)) {
      resetGeometryCount(this.device);
      release(() => disposeRendererProgramCaches(this.device));
      if (!rendererDeviceOwners.has(this.device)) release(() => this.disposeOwnedDevice());
    }
    release(() => this.photometricResources?.dispose());
    release(() => this.clusteredLightingPool?.dispose());
    release(() => this.finishProjectedSpotFrame());
  }

  /**
   * Release everything the renderer owns: it stops the animation loop, frees its targets, programs and
   * per-frame resources, and disposes the render device unless another renderer still draws with it.
   * Geometries, materials and textures you created stay yours to dispose. Safe to call twice; if a cleanup
   * step fails, the remaining steps still run and the failures are thrown together as an `AggregateError`.
   *
   * @example
   * ```ts
   * import { Renderer } from "@aura3d/engine/renderer";
   *
   * const renderer = await Renderer.create({ canvas: document.querySelector("canvas")! });
   * window.addEventListener("pagehide", () => renderer.dispose(), { once: true });
   * ```
   */
  dispose(): void {
    if (this.disposalInProgress) return;
    this.disposalInProgress = true;
    try {
    const errors: unknown[] = [];
    const release = (action: () => void): void => {
      try { action(); } catch (error) { errors.push(error); }
    };
    release(() => this.cancelFrameCapture());
    errors.push(...this.temporalLossCleanupFailures.splice(0));
    errors.push(...this.nativeDrawingLossCleanupFailures.splice(0));
    if (this.disposed) {
      release(() => this.retryNativeDrawingRetirements());
      if (this.temporalCleanupPending) release(() => this.disposeTemporalHistory());
      const retainedDeviceOwner = rendererDeviceOwners.get(this.device)?.has(this) === true;
      // In-flight frames/builds may have left new failures after the first
      // teardown. Both owners retain only unfinished resources themselves.
      // Another renderer may since have become the new last device owner.
      const lastDeviceOwner = !retainedDeviceOwner && this.retiredDeviceCleanupOwner
        && rendererDeviceDisposalOwners.get(this.device) === this.deviceDisposalOwner
        && !rendererDeviceOwners.has(this.device);
      if (lastDeviceOwner) release(() => this.host.post.drainRetiredChainTargets(true));
      else release(() => this.host.post.drainRetainedChainTargets());
      release(() => this.releaseBatchSource());
      if (retainedDeviceOwner) release(() => this.retireRendererDevice(release));
      if (lastDeviceOwner && rendererDeviceDisposalOwners.get(this.device) === this.deviceDisposalOwner
          && !rendererDeviceOwners.has(this.device)) {
        release(() => disposeBatchPlanCacheFor(this.device));
        release(() => this.disposeOwnedDevice());
      }
      if (this.particleCleanupPending && !this.particleCleanupInProgress) {
        release(() => this.disposeParticleSimulations());
      }
      if (errors.length) throw new AggregateError(errors, "Renderer disposal failed.", { cause: errors[0] });
      return;
    }
    this.disposed = true;
    const nodesHandler = this.nodesInstallation?.handler;
    this.nodesInstallation = undefined;
    release(() => nodesHandler?.dispose?.());
    this.abortPrecompiles(new RenderDeviceError("Renderer disposed during precompile", "DISPOSED_DEVICE"));
    release(() => this.retryNativeDrawingRetirements());
    this.temporalCleanupPending = true;
    release(() => this.host.post.retireChainOwner());
    release(() => { if (this.pendingAuthoredFrame) this.abortAuthoredFrame(this.pendingAuthoredFrame); });
    this.transmissionViews.clear();
    this.benchmarkMaskArmed = false;
    this.lastBenchmarkMaskFrame = null;
    this.benchmarkMaskResourcesValid = null;
    this.lastShadowEvidence = null;
    this.pendingShadowEvidence = null;
    this.cachedViewAttachments = null;
    this.syncWarmupScratch.length = 0;
    this.lastDrawingPath = null;
    this.lastTransparency = null;
    this.lastFrameInspection = null;
    this.lastInspectionTiming = null;
    this.lastUnarmedFrame = null;
    this.unarmedViewCount = 0;
    this.lastUnarmedExtraViews.length = 0;
    this.lastFrameDiagMeta = null;
    this.lastDirectPreflightState = null;
    this.lastDirectPreflightHeld = false;
    this.inspectionHistory.length = 0;
    release(() => this.inspectionTiming.dispose());
    this.activeFrameTrace = null;
    release(() => this.frameTrace.dispose());
    this.temporalViews.clear();
    release(() => postDiagnostics.resetScope(this.viewScopeId));
    this.lastTemporalCameraPosition.clear();
    this.targetTemporalIds.clear();
    release(() => this.host.post.drainRetainedChainTargets());
    release(() => this.photometricResources?.dispose());
    release(() => this.clusteredLightingPool?.dispose());
    release(() => this.probeSkyPass?.dispose());
    this.probeSkyPass = undefined;
    release(() => this.finishProjectedSpotFrame());
    release(() => disposePrd07RendererAuthority(this));
    release(() => this.disposeParticleSimulations());
    release(() => this.animationLoop?.stop());
    this.animationLoop = null;
    release(() => this.shadowDepthTarget?.dispose());
    this.shadowDepthTarget = null;
    release(() => this.supersampling?.dispose());
    this.supersampling = undefined;
    release(() => this.forwardColorTarget?.target.dispose());
    this.forwardColorTarget = null;
    release(() => this.nativeDofResolveTarget?.target.dispose());
    this.nativeDofResolveTarget = null;
    release(() => this.selectiveBloomTarget?.dispose());
    this.selectiveBloomTarget = null;
    release(() => this.hdrSceneTarget?.target.dispose());
    this.hdrSceneTarget = null;
    release(() => this.sceneDepthCopyTarget?.dispose());
    this.sceneDepthCopyTarget = null;
    release(() => this.disposeNativeDrawingPipeline());
    release(() => this.unsubscribeTemporalDeviceLoss?.());
    release(() => this.unsubscribeDprWatch?.());
    release(() => this.disposeTemporalHistory());
    release(() => this.releaseTemporalTransferTracker?.());
    this.releaseTemporalTransferTracker = undefined;
    release(() => this.splatColorCompositor?.dispose());
    this.splatColorCompositor = undefined;
    release(() => this.weightedTransparency?.dispose());
    this.weightedTransparency = undefined;
    release(() => this.releasePostEffectScope());
    release(() => {
      const native = this.nativePostTransactions();
      try {
        if (native) withRendererPostAccess(this.device, this.viewScopeId, this.#nativePostOwner, "unregister", undefined, undefined, undefined,
          () => native.unregisterNativePostRenderer(this.viewScopeId));
      } finally { this.#nativePostRegistered = false; removeRendererPostOwner(this.device, this.viewScopeId, this.#nativePostOwner); }
    });
    for (const target of this.viewTargets.values()) release(() => target.dispose());
    this.viewTargets.clear();
    release(() => this.viewComposite?.pipeline.dispose());
    release(() => this.viewComposite?.geometry.dispose());
    release(() => this.viewComposite?.shader.dispose());
    this.viewComposite = undefined;
    release(() => this.releaseBatchSource());
    // Native WebGPU buffers retire through the device's own queue tracker if
    // a completion fence is still pending at renderer disposal.
    for (const finish of [...this.pendingPackedLoopReleases]) release(finish);
    release(() => this.retireRendererDevice(release));
    if (errors.length) throw new AggregateError(errors, "Renderer disposal failed.", { cause: errors[0] });
    } finally {
      this.disposalInProgress = false;
      try { this.releaseTemporalHistoryOwnership(); }
      finally { this.notifyNativeDrawingRetirementWaiters(); }
    }
  }

  /** True for renderer-lifetime targets that must survive end-of-frame disposal. */
  private isReusedTarget(target: RenderTarget): boolean {
    return target === this.forwardColorTarget?.target || target === this.nativeDofResolveTarget?.target || target === this.selectiveBloomTarget?.target || target === this.shadowDepthTarget || target === this.hdrSceneTarget?.target || target === this.sceneDepthCopyTarget || [...this.viewTargets.values()].includes(target);
  }

  /**
   * C-05 HDR scene target under `A3D_QR_CORE_OUTPUT` — renderScale-sized,
   * with a sampleable depth texture and optional BACKGROUND_COVERAGE attachment.
   */
  private ensureHdrSceneTarget(format: "rgba8" | "rgba16f", coverage: boolean, forceSingleSample = false): RenderTarget {
    const scale = Math.min(Math.max(this.renderScale, 0.01), 1);
    const width = Math.max(1, Math.round(this.width * scale));
    const height = Math.max(1, Math.round(this.height * scale));
    // C-36: WebGL2 does not support multisample MRT — coverage forces a
    // non-MSAA target and is declared via `hdr-msaa-mrt-unsupported`.
    // The 4x WebGPU depth resolve exists, but contributors can still require
    // the live single-sample sceneDepth. Until that requirement is declared,
    // keep it available and report the loss of MSAA explicitly.
    const sampleCount = coverage || forceSingleSample || this.device.kind === "webgpu" ? 1 : 4;
    const depthPrecision = this.frameDepthPrecision();
    const key = `${width}x${height}:${format}:depth-texture:${sampleCount}:${coverage ? "cov" : "std"}:${depthPrecision.depthPrecision ?? "fixed"}`;
    const cached = this.hdrSceneTarget;
    if (cached && cached.key === key && !cached.target.disposed) return cached.target;
    cached?.target.dispose();
    const target = this.device.createRenderTarget({
      width,
      height,
      label: "renderer-hdr-scene",
      format,
      ...(coverage ? { colorAttachments: [{ format }, { format: "rgba8" }] as const } : {}),
      depth: "texture",
      sampleCount,
      ...depthPrecision
    });
    noteRequestedSamples(target, 4);
    this.hdrMsaaMrtDegraded = coverage;
    this.hdrMsaaDepthDegraded = this.device.kind === "webgpu" && !coverage;
    this.hdrSceneTarget = { target, key };
    return target;
  }

  private ensureSceneDepthCopy(width: number, height: number, depthPrecision: "fixed" | "float" = "fixed"): RenderTarget {
    this.sceneDepthCopyTarget = ensureSceneDepthCopyTarget(this.device, this.sceneDepthCopyTarget, width, height, depthPrecision);
    return this.sceneDepthCopyTarget;
  }

  /**
   * C-05 OutputPass invocation (§8.4 step "output"): `u_exposure` =
   * `output.exposure × blackboard["prd03.exposure"]` (upstream defaults to 1
   * until lane 03 publishes it — Q-03-1).
   */
  private executeOutputPass(
    frameHooks: { blackboardValue<T>(key: string): T | undefined },
    _items: readonly RenderItem[],
    hdrTarget: RenderTarget | null,
    explicitRenderTarget?: RenderTarget | null
  ): void {
    if (!hdrTarget) return;
    const o = this.outputOptions;
    const upstream = frameHooks.blackboardValue<number>(PRD03_EXPOSURE);
    const appliedExposure = (o.exposure ?? 1) * (typeof upstream === "number" && Number.isFinite(upstream) ? upstream : 1);
    const format = probeHdrTargetFormat(this.device);
    const targetFormat: "rgba16f" | "rgba8" = format === "rgba8" ? "rgba8" : "rgba16f";
    const coverage = o.backgroundCoverage === true;
    this.device.setRenderTarget(explicitRenderTarget ?? null);
    rendererOutputPass(this.device).execute(hdrTarget, coverage ? hdrTarget : null, {
      toneMapping: o.toneMapping ?? DEFAULT_TONE_MAPPING,
      ...(o.toneMapping === "custom" ? { customToneCurve: o.customToneCurve } : {}),
      exposure: appliedExposure,
      dithering: o.dithering ?? DEFAULT_OUTPUT_DITHERING,
      backgroundCoverage: coverage,
      outputColorSpace: o.outputColorSpace ?? "srgb",
      alphaMode: o.alphaMode ?? "opaque",
      ...(o.inputAlphaMode !== undefined ? { inputAlphaMode: o.inputAlphaMode } : {}),
      overlay: o.overlay
    }, explicitRenderTarget ?? "canvas");
    this.lastAppliedOutput = {
      toneMapping: o.toneMapping ?? DEFAULT_TONE_MAPPING,
      exposure: { applied: appliedExposure, source: upstream !== undefined ? "grade" : "output" },
      dithering: o.dithering ?? DEFAULT_OUTPUT_DITHERING,
      targetFormat,
      degraded: targetFormat === "rgba8" ? "rgba8-no-float-target" : this.hdrMsaaMrtDegraded ? "hdr-msaa-mrt-unsupported" : this.hdrMsaaDepthDegraded ? "hdr-msaa-depth-unsupported" : undefined
    };
  }
  private postSceneScale(
    postprocess: RendererPostProcessOptions | undefined,
    explicitRenderTarget: RenderTarget | undefined,
    deferredInFrame: boolean
  ): number {
    if (
      !postprocess ||
      explicitRenderTarget ||
      deferredInFrame ||
      postprocess.execution === "cpu-deterministic" ||
      !this.device.presentLdrPostprocess ||
      this.renderScale >= 1
    ) {
      return 1;
    }
    return Math.min(Math.max(this.renderScale, 0.01), 1);
  }

  private withPostRenderScale(
    postprocess: RendererPostProcessOptions,
    forwardTarget: RenderTarget | undefined
  ): RendererPostProcessOptions {
    if (!forwardTarget || (forwardTarget.width === this.width && forwardTarget.height === this.height)) {
      return postprocess;
    }
    const pipeline = postprocess.pipeline;
    if (!pipeline || typeof pipeline !== "object" || "renderScale" in pipeline) {
      return postprocess;
    }
    const scale = Math.min(Math.max(this.renderScale, 0.01), 1);
    return {
      ...postprocess,
      pipeline: { ...(pipeline as unknown as Record<string, unknown>), renderScale: scale } as unknown as RendererPostProcessOptions["pipeline"]
    };
  }

  /** Allocates the shared forward-color target once per distinct configuration. */
  private ensureForwardColorTarget(format: Extract<TextureFormat, "rgba8" | "rgba16f" | "rgba32f">, requiresDepthTexture: boolean, sampleCount: number, nativeDepthCoverage = false, scale = 1, requestGuides = false): RenderTarget {
    // WebGPU cannot resolve depth into a public sampleable texture. Its 4x depth attachment stays
    // bindable, and the native depth readers (ambient occlusion) load it as a multisampled texture.
    if (requiresDepthTexture && sampleCount > 1 && this.device.kind === "webgpu") requiresDepthTexture = false;
    const targetWidth = scale < 1 ? Math.max(1, Math.round(this.width * scale)) : this.width;
    const targetHeight = scale < 1 ? Math.max(1, Math.round(this.height * scale)) : this.height;
    const depthPrecision = this.frameDepthPrecision();
    const guides = requestGuides && !nativeDepthCoverage && Boolean(this.device.clearRenderTarget && this.device.getRenderTarget) &&
      (this.device.kind === "webgpu" || Boolean(webgl2DeviceHost(this.device))) &&
      this.device.info.capabilities?.includes("hdr-render-targets") === true;
    const key = `${this.device.generation ?? 0}:${targetWidth}x${targetHeight}:${format}:${requiresDepthTexture ? "depth-texture" : "depth"}:${sampleCount}:${nativeDepthCoverage ? "coverage" : guides ? "ssr" : "color"}:${depthPrecision.depthPrecision ?? "fixed"}`;
    const cached = this.forwardColorTarget;
    if (cached && cached.key === key && !cached.target.disposed) return cached.target;
    cached?.target.dispose();
    const descriptor: RenderTargetDescriptor = {
      width: targetWidth,
      height: targetHeight,
      label: "renderer-forward-color",
      format,
      depth: requiresDepthTexture ? "texture" : true,
      sampleCount,
      ...depthPrecision,
      ...(nativeDepthCoverage ? { colorAttachments: [{ format }, { format: "rgba8" as const }] } : {})
    };
    let target: RenderTarget;
    const plan = planForwardAttachments(descriptor, guides);
    if (plan.fallback) {
      try {
        target = this.device.createRenderTarget(plan.primary);
        registerSsrTarget(target);
      } catch (error) {
        if (!(error instanceof RenderDeviceError)) throw error;
        // An adapter may support the HDR source without supporting this MRT configuration.
        // S3 reports the missing inputs when consuming the ordinary target.
        target = this.device.createRenderTarget(plan.fallback);
      }
    } else target = this.device.createRenderTarget(plan.primary);
    this.forwardColorTarget = { target, key };
    return target;
  }

  /** Select a candidate before contributors see the target or scene depth. */
  private selectiveBloomCandidate(original: RenderTarget): RenderTarget | null {
    const format = original.colorTexture.format;
    if (format !== "rgba16f" && format !== "rgba32f") return null;
    const samples = original.sampleCount ?? 1;
    const depthPrecision = original.depthStorage ?? "fixed";
    const key = `${original.width}x${original.height}:${format}:${original.depthTexture ? "texture" : "renderbuffer"}:${samples}:${depthPrecision}`;
    let target = this.selectiveBloomTarget?.key === key && !this.selectiveBloomTarget.target.disposed
      ? this.selectiveBloomTarget.target : undefined;
    if (!target) {
      const created = createSelectiveBloomTarget(this.device, original.width, original.height, format, Boolean(original.depthTexture), samples, depthPrecision);
      if (!created) return null;
      this.selectiveBloomTarget?.dispose();
      this.selectiveBloomTarget = { ...created, key };
      target = created.target;
    }
    return target.colorTextures?.[1] ? target : null;
  }

  /** A late decline never changes the chosen target or replays callbacks. */
  private prepareSelectiveBloom(
    pass: ForwardPass,
    frame: SelectiveBloomFrame,
    post: RendererPostProcessOptions,
    flags: QrFlags,
    hasBackground: boolean,
    target: RenderTarget,
    source: unknown
  ): string | null {
    if (!frame.valid) return frame.invalidReason ?? "frame-contributor-output";
    const reason = selectiveBloomDecline(this.device, post, target, flags, hasBackground, this.host.post.v2SeamDeclineFor(post), source);
    if (reason) return reason;
    const programReason = pass.prepareSelectiveBloom(this.device);
    if (programReason) return programReason;
    frame.enabled = true;
    return null;
  }

  /** Only the signal from this successfully completed frame may reach bloom. */
  private finishSelectiveBloom(
    post: RendererPostProcessOptions,
    frame: SelectiveBloomFrame,
    requested: boolean,
    flags: QrFlags,
    hasBackground: boolean,
    target: RenderTarget | undefined,
    source: unknown
  ): RendererPostProcessOptions {
    // Neither public bloom bag may smuggle an unverified alpha/texture signal
    // into the legacy chain. Preserve every other option on fallback. A frame
    // without any selective key returns `post` itself (no copy).
    const signalKeys = (bag: object): boolean =>
      "selective" in bag || "signalTexture" in bag || "selectiveRequested" in bag || "selectiveUnsupportedSource" in bag;
    let sanitized = post;
    if (post.bloom && typeof post.bloom === "object" && signalKeys(post.bloom)) {
      const { selective, signalTexture, selectiveRequested, selectiveUnsupportedSource, ...rest } = post.bloom as unknown as Record<string, unknown>;
      if (selective !== undefined || signalTexture !== undefined || selectiveRequested !== undefined || selectiveUnsupportedSource !== undefined) {
        sanitized = { ...post, bloom: rest as unknown as RendererPostProcessOptions["bloom"] };
      }
    }
    const pipeline = sanitized.pipeline as Record<string, unknown> | undefined;
    const bloom = pipeline?.bloom;
    if (!pipeline || !bloom || typeof bloom !== "object") return sanitized;
    if (!requested && !signalKeys(bloom)) return sanitized;
    const {
      selective: _selective,
      signalTexture: _signalTexture,
      selectiveRequested: _selectiveRequested,
      selectiveUnsupportedSource: _selectiveUnsupportedSource,
      ...rest
    } = bloom as Record<string, unknown>;
    let signal: Texture | undefined;
    if (requested && frame.enabled && target) {
      const reason = !frame.valid ? frame.invalidReason ?? "forward-program-fallback" :
        selectiveBloomDecline(this.device, post, target, flags, hasBackground, this.host.post.v2SeamDeclineFor(post), source);
      signal = reason ? undefined : target.colorTextures?.[1];
      setSelectiveBloomSkipped(this.canvas ?? this.device, reason ?? (signal ? undefined : "signal-target-unavailable"));
    }
    if (!signal && _selective === undefined && _signalTexture === undefined &&
        _selectiveRequested === undefined && _selectiveUnsupportedSource === undefined) return sanitized;
    return { ...sanitized, pipeline: { ...pipeline, bloom: { ...rest, ...(signal ? { selective: true, signalTexture: signal } : {}) } } };
  }

  /** PRD 11: this device's app-bound live C-27 tier (A3D_QR_TIERS on), else undefined. */
  private liveQualityTier(): LiveQualityTierSource | undefined {
    return prd11LiveQualityTier(rendererQrFlags(this.device));
  }

  private assertAlive(): void {
    if (this.disposed || this.device.disposed) {
      throw new RenderDeviceError("Renderer is disposed", "DISPOSED_DEVICE");
    }
  }
  private resizeCanvas(width: number, height: number): void {
    if (!this.canvas) return;
    if (this.canvas.width !== width) {
      this.canvas.width = width;
    }
    if (this.canvas.height !== height) {
      this.canvas.height = height;
    }
  }
  private executePostprocess(postprocess: RendererPostProcessOptions, ownedTargets: RenderTarget[], outputTarget?: RenderTarget): void {
    return this.inspectPhase("post-process", ["scene.color", "scene.depth"], ["output"], () => this.host.post.executePostprocess(postprocess, ownedTargets, outputTarget));
  }
  private async executePostprocessAsync(postprocess: RendererPostProcessOptions, ownedTargets: RenderTarget[], outputTarget?: RenderTarget): Promise<void> {
    return this.inspectPhaseAsync("post-process", ["scene.color", "scene.depth"], ["output"], () => this.host.post.executePostprocessAsync(postprocess, ownedTargets, outputTarget));
  }
  private executeRendererShadowMap(options: {
    readonly shadowOptions: RendererShadowOptions | undefined;
    readonly timeSeconds?: number;
    readonly source: RenderSource | Iterable<RenderItem> | Scene;
    readonly items: readonly RenderItem[];
    readonly lights: readonly CollectedLight[];
    readonly ownedTargets: RenderTarget[];
    readonly ownedShadowPasses: Array<{ dispose(): void }>;
    readonly camera?: Camera;
    readonly cameraPosition?: readonly [number, number, number];
    readonly frameCamera?: Prd02BridgeFrameCamera;
    /** Every visible item of the frame (shadow receivers); lets the sun cascades skip a cascade no item selects. */
    readonly receivers?: readonly RenderItem[];
    /** An off-frame capture (`renderProbeFace({ shadow })`): capture-owned maps, main-frame state untouched. */
    readonly capture?: boolean;
  }): ForwardShadowMapOptions | undefined {
    const run = (): ForwardShadowMapOptions | undefined => withRendererQrFlags(this.device, () => this.host.shadows.executeRendererShadowMap(options));
    return options.shadowOptions && options.shadowOptions.enabled !== false ? this.inspectPhase("shadow-maps", ["scene.shadowCasters"], ["shadow.map"], run) : run();
  }
}
export function pickSceneRenderables(
  source: Pick<RenderSource, "geometryLibrary" | "morphTargetLibrary" | "scene">,
  ray: Ray,
  options: ScenePickOptions = {}
): ScenePickHit | undefined {
  return pickSceneRenderableHits(source, ray, options)[0];
}
export function pickSceneRenderableHits(
  source: Pick<RenderSource, "geometryLibrary" | "morphTargetLibrary" | "scene">,
  ray: Ray,
  options: ScenePickOptions = {}
): readonly ScenePickHit[] {
  const pointRadius = options.pointRadius;
  const lineRadius = options.lineRadius;
  if (pointRadius !== undefined && (!Number.isFinite(pointRadius) || pointRadius <= 0)) {
    throw new RenderDeviceError("Scene point picking radius must be a finite positive number", "SCENE_PICK_RADIUS_INVALID", { pointRadius });
  }
  if (lineRadius !== undefined && (!Number.isFinite(lineRadius) || lineRadius <= 0)) {
    throw new RenderDeviceError("Scene line picking radius must be a finite positive number", "SCENE_PICK_RADIUS_INVALID", { lineRadius });
  }
  const scene = source.scene;
  if (!scene) {
    throw new RenderDeviceError("Scene picking requires a scene", "SCENE_PICKING_SCENE_MISSING");
  }
  if (!source.geometryLibrary) {
    throw new RenderDeviceError("Scene picking requires a geometryLibrary resource lookup", "SCENE_PICKING_RESOURCES_MISSING");
  }

  scene.updateWorldTransforms();
  const hits: ScenePickHit[] = [];
  for (const { node, renderable } of scene.collectRenderables()) {
    const geometry = lookupRenderResource(source.geometryLibrary, renderable.geometry);
    if (!geometry) {
      throw new RenderDeviceError("Scene pick target references missing geometry", "SCENE_PICK_GEOMETRY_MISSING", {
        node: node.name,
        geometry: renderable.geometry
      });
    }
    const morphTargets = source.morphTargetLibrary ? lookupRenderResource(source.morphTargetLibrary, renderable.geometry) : undefined;
    if (renderable.morphWeights.length > 0 && !morphTargets) {
      throw new RenderDeviceError("Scene pick target has morph weights but no morph target resource entry", "SCENE_PICK_MORPH_TARGETS_MISSING", {
        node: node.name,
        geometry: renderable.geometry,
        morphWeights: renderable.morphWeights.length
      });
    }
    const bounds = renderableWorldBounds(geometry, node.transform.worldMatrix, renderable.instanceTransforms, morphTargets, renderable.morphWeights, renderable.skinning);
    if (geometry.topology === "points" && options.pointRadius !== undefined) {
      hits.push(...pickPoints(node, geometry, ray, node.transform.worldMatrix, renderable.instanceTransforms, options.pointRadius));
      continue;
    }
    if (renderable.instanceTransforms && renderable.instanceStreams?._ID) {
      const ids = renderable.instanceStreams._ID.values;
      collectInstanceWorldMatrices(node.transform.worldMatrix, renderable.instanceTransforms).forEach((matrix, instanceIndex) => {
        const local = renderableWorldBounds(geometry, matrix, undefined, morphTargets, renderable.morphWeights, renderable.skinning);
        const box = geometry.topology === "lines" && options.lineRadius !== undefined ? expandSceneBounds(local, options.lineRadius) : local;
        const point = ray.intersectBox(box.toMathBox());
        if (point) hits.push({ node, geometry, bounds: box, distance: point.distanceTo(ray.origin), hitPoint: point.toArray(), instanceIndex, instanceId: ids[instanceIndex] });
      });
      continue;
    }
    const pickBounds = geometry.topology === "lines" && options.lineRadius !== undefined
      ? expandSceneBounds(bounds, options.lineRadius)
      : bounds;
    const hitPoint = ray.intersectBox(pickBounds.toMathBox());
    if (hitPoint) {
      hits.push({ node, geometry, bounds: pickBounds, distance: hitPoint.distanceTo(ray.origin), hitPoint: hitPoint.toArray() });
    }
  }
  return hits.sort((left, right) => left.distance - right.distance);
}
function pickPoints(
  node: SceneNode,
  geometry: Geometry,
  ray: Ray,
  modelMatrix: Mat4,
  instanceTransforms: Float32Array | readonly number[] | undefined,
  pointRadius: number
): readonly ScenePickHit[] {
  const hits: ScenePickHit[] = [];
  const radiusSquared = pointRadius * pointRadius;
  const transforms = instanceTransforms ? collectInstanceWorldMatrices(modelMatrix, instanceTransforms) : [modelMatrix];
  const positions = geometry.getAttributeBuffer("position");
  for (let instanceIndex = 0; instanceIndex < transforms.length; instanceIndex += 1) {
    const transform = transforms[instanceIndex]!;
    for (let pointIndex = 0; pointIndex < geometry.vertexBuffer.vertexCount; pointIndex += 1) {
      const position = positions.getDecodedAttribute(pointIndex, "position");
      const worldPoint = transformPoint(transform, [position[0] ?? 0, position[1] ?? 0, position[2] ?? 0]);
      const distance = distanceAlongRay(ray, worldPoint);
      if (distance < 0) continue;
      const radialDistanceSquared = squaredDistanceToRayAt(ray, worldPoint, distance);
      if (radialDistanceSquared <= radiusSquared) {
        hits.push({
          node,
          geometry,
          bounds: expandPointBounds(worldPoint, pointRadius),
          distance,
          hitPoint: worldPoint,
          pointIndex,
          instanceId: node.renderable?.instanceStreams?._ID?.values[instanceIndex],
          instanceIndex: instanceTransforms ? instanceIndex : undefined
        });
      }
    }
  }
  return hits;
}
function collectInstanceWorldMatrices(modelMatrix: Mat4, instanceTransforms: Float32Array | readonly number[]): readonly Mat4[] {
  const matrices: Mat4[] = [];
  for (let offset = 0; offset < instanceTransforms.length; offset += 16) {
    matrices.push(multiplyMat4(modelMatrix, toMat4(instanceTransforms.slice(offset, offset + 16), "instanceTransforms")));
  }
  return matrices;
}
function distanceAlongRay(ray: Ray, point: readonly [number, number, number]): number {
  return (
    (point[0] - ray.origin.x) * ray.direction.x +
    (point[1] - ray.origin.y) * ray.direction.y +
    (point[2] - ray.origin.z) * ray.direction.z
  );
}
function squaredDistanceToRayAt(ray: Ray, point: readonly [number, number, number], distance: number): number {
  const closestX = ray.origin.x + ray.direction.x * distance;
  const closestY = ray.origin.y + ray.direction.y * distance;
  const closestZ = ray.origin.z + ray.direction.z * distance;
  const dx = point[0] - closestX;
  const dy = point[1] - closestY;
  const dz = point[2] - closestZ;
  return dx * dx + dy * dy + dz * dz;
}
function expandPointBounds(center: readonly [number, number, number], radius: number): SceneBounds3 {
  return new SceneBounds3(
    [center[0] - radius, center[1] - radius, center[2] - radius],
    [center[0] + radius, center[1] + radius, center[2] + radius]
  );
}
function expandSceneBounds(bounds: SceneBounds3, radius: number): SceneBounds3 {
  return new SceneBounds3(
    [bounds.min[0] - radius, bounds.min[1] - radius, bounds.min[2] - radius],
    [bounds.max[0] + radius, bounds.max[1] + radius, bounds.max[2] + radius]
  );
}
class RendererAnimationLoopImpl implements Required<RendererAnimationLoop> {
  private requestId: number | null = null;
  private clock: RendererAnimationClock | "manual" = "manual";
  private revision = 0;
  private stopped = false;
  private ticking = false;
  get running(): boolean { return !this.stopped; }

  constructor(
    private readonly renderer: Renderer,
    private readonly callback: (timeMs: number, renderer: Renderer, frame?: unknown) => void
  ) {}

  setClock(clock: RendererAnimationClock | "manual"): void {
    if (this.stopped) return;
    if (clock !== "manual" && (typeof clock.requestAnimationFrame !== "function" || typeof clock.cancelAnimationFrame !== "function")) {
      throw new RenderDeviceError("Renderer animation loops require requestAnimationFrame", "ANIMATION_LOOP_UNAVAILABLE");
    }
    this.cancel();
    this.clock = clock;
    this.schedule();
  }

  step(timeMs: number): void {
    if (this.stopped) return;
    if (this.clock !== "manual" || this.ticking || !Number.isFinite(timeMs)) throw new RenderDeviceError("Invalid manual step", "ANIMATION_STEP_INVALID");
    this.tick(timeMs);
  }

  stop(): void {
    this.stopped = true;
    this.cancel();
  }

  private cancel(): void {
    ++this.revision;
    const id = this.requestId;
    this.requestId = null;
    if (id !== null && this.clock !== "manual") this.clock.cancelAnimationFrame(id);
  }

  private schedule(): void {
    if (this.stopped || this.clock === "manual") return;
    const revision = ++this.revision;
    this.requestId = this.clock.requestAnimationFrame((time, frame) => {
      if (revision !== this.revision || this.stopped) return;
      this.requestId = null;
      this.tick(time, frame);
      if (revision === this.revision) this.schedule();
    });
  }

  private tick(timeMs: number, frame?: unknown): void {
    this.ticking = true;
    try { this.callback(timeMs, this.renderer, frame); }
    catch (error) { this.stop(); throw error; }
    finally { this.ticking = false; }
  }
}
function readCanvasCssSize(canvas: HTMLCanvasElement | OffscreenCanvas, axis: "width" | "height"): number {
  if ("getBoundingClientRect" in canvas) {
    const bounds = canvas.getBoundingClientRect();
    const value = axis === "width" ? bounds.width : bounds.height;
    if (value > 0) {
      return value;
    }
  }
  return axis === "width" ? canvas.width : canvas.height;
}
function inferInitialCanvasDimension(canvas: HTMLCanvasElement | OffscreenCanvas | undefined, axis: "width" | "height"): number {
  if (!canvas) return 1;
  const cssSize = readCanvasCssSize(canvas, axis);
  const dpr = Number.isFinite(globalThis.devicePixelRatio) && globalThis.devicePixelRatio > 0 ? globalThis.devicePixelRatio : 1;
  const displaySize = Math.round(cssSize * dpr);
  return Math.max(1, displaySize || (axis === "width" ? canvas.width : canvas.height) || 1);
}
function xrEyeViewport(source: RenderSource | Iterable<RenderItem> | Scene): RenderSource["xrViewport"] {
  if (source instanceof Scene || isIterable(source) || !source.xrViewId) return undefined;
  const viewport = source.xrViewport;
  if (!viewport || ![viewport.width, viewport.height].every(n => Number.isSafeInteger(n) && n > 0)) return undefined;
  return viewport;
}

/**
 * A frame that renders straight into an explicit render target (no renderer-owned forward/HDR target) publishes no
 * scene depth copy. While a depth-colliding `effects.gpuParticles` simulation lives, a target that carries its own
 * single-sample, sampleable depth24 texture is copied like the forward depth, so the particles read it instead of
 * drawing the particle depth prepass (`vfx/ParticleDepthPrepass.ts`, used for targets without sampleable depth).
 */
function particleDepthCopyFromExplicitTarget(target: RenderTarget | undefined): RenderTarget | null {
  if (!target || target.disposed || !particleSceneDepthDemanded()) return null;
  const depth = target.depthTexture;
  return depth && !depth.disposed && depth.format === "depth24" && depth.dimension === "2d" && (target.sampleCount ?? 1) === 1
    && (target.dimension ?? "2d") === "2d" && depth.width === target.width && depth.height === target.height ? target : null;
}
function collectRenderTarget(source: RenderSource | Iterable<RenderItem> | Scene): RenderTarget | undefined {
  return source instanceof Scene || isIterable(source) ? undefined : source.renderTarget;
}
function validateExplicitRenderTarget(target: RenderTarget | undefined): void {
  if (!target) return;
  if (target.disposed) {
    throw new RenderDeviceError("Renderer renderTarget must be a live render target.", "RENDER_TARGET_DISPOSED", {
      renderTarget: target.label
    });
  }
  // threejs-parity L7/SH-06: no viewport-dimensions check — a `{ target }`
  // frame executes at the target's own size (`adoptExplicitTargetSize`).
}
function normalizeRendererInput(
  sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene,
  camera?: CameraLike
): RendererInput {
  if (isRendererInput(sourceOrInput)) {
    const target = sourceOrInput.target;
    const source = target ? withExplicitRenderTarget(sourceOrInput.source, target) : sourceOrInput.source;
    return { source, camera: camera ?? sourceOrInput.camera };
  }
  return { source: sourceOrInput, ...(camera ? { camera } : {}) };
}
interface PendingViewState {
  readonly viewport?: RendererRect;
  readonly scissor?: RendererRect;
  readonly loadOps?: import("./RenderDevice").ViewLoadOps;
}
function collectRendererViews(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene): readonly RendererView[] | undefined {
  if (sourceOrInput instanceof Scene || isIterable(sourceOrInput)) return undefined;
  const views = isRendererInput(sourceOrInput)
    ? sourceOrInput.views ?? (sourceOrInput.source instanceof Scene || isIterable(sourceOrInput.source) ? undefined : sourceOrInput.source.views)
    : sourceOrInput.views;
  if (!views) return undefined;
  if (views.length === 0) {
    throw new RenderDeviceError("Renderer views must contain at least one view.", "INVALID_VIEWPORT", { views: 0 });
  }
  if (isRendererInput(sourceOrInput) && (sourceOrInput.sorting || sourceOrInput.loadOps)) {
    return views.map(view => ({
      ...view,
      sorting: view.sorting ?? sourceOrInput.sorting,
      loadOps: view.loadOps ?? sourceOrInput.loadOps
    }));
  }
  return views;
}
/** Capture one authored collection for reuse by each independent view. */
function snapshotRendererSource(source: RenderSource | Iterable<RenderItem> | Scene): RenderSource {
  if (source instanceof Scene) return inheritProbeSourceOwner(source, { scene: source });
  if (isIterable(source)) return inheritProbeSourceOwner(source, { renderItems: [...source] });
  return inheritProbeSourceOwner(source, {
    ...source,
    ...(source.collectRenderItems
      ? { collectRenderItems: undefined, renderItems: [...source.collectRenderItems(), ...(source.renderItems ?? [])] }
      : source.renderItems ? { renderItems: [...source.renderItems] } : {})
  });
}
function viewHistoryId(id: string | number): string { return `view:${typeof id}:${String(id)}`; }
function collectSingleViewState(sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene): PendingViewState | null {
  if (sourceOrInput instanceof Scene || isIterable(sourceOrInput) || !isRendererInput(sourceOrInput)) return null;
  const { viewport, scissor = viewport, loadOps } = sourceOrInput;
  return viewport || scissor || loadOps ? { viewport, scissor, loadOps } : null;
}
function viewFrameInput(
  sourceOrInput: RendererInput | RenderSource | Iterable<RenderItem> | Scene,
  camera: CameraLike | undefined,
  view: RendererView,
  target?: RenderTarget
): RendererInput {
  const normalized = normalizeRendererInput(sourceOrInput, camera);
  const base: RenderSource = normalized.source instanceof Scene
    ? inheritProbeSourceOwner(normalized.source, { scene: normalized.source })
    : isIterable(normalized.source) ? inheritProbeSourceOwner(normalized.source, { renderItems: normalized.source }) : normalized.source;
  const { views: _views, ...rest } = base;
  return {
    source: inheritProbeSourceOwner(base, { ...rest,
      ...(view.additionalRenderItems?.length ? { renderItems: [...(rest.renderItems ?? []), ...view.additionalRenderItems] } : {}),
      ...(target ? { renderTarget: target } : {}), ...(view.cameraPosition ? { cameraPosition: view.cameraPosition } : {}), ...(view.postprocess !== undefined ? { postprocess: view.postprocess } : {}) }),
    camera: view.camera,
    sorting: view.sorting,
    loadOps: view.loadOps
  };
}
function validateViewRect(label: "viewport" | "scissor", rect: RendererRect, targetWidth: number, targetHeight: number): void {
  const values = [rect.x, rect.y, rect.width, rect.height];
  if (values.some((value) => !Number.isInteger(value))) {
    throw new RenderDeviceError(`Renderer ${label} values must be finite integer pixels.`, "INVALID_VIEWPORT", { label, rect });
  }
  if (rect.width <= 0 || rect.height <= 0) {
    throw new RenderDeviceError(`Renderer ${label} dimensions must be positive.`, "INVALID_VIEWPORT", { label, rect });
  }
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > targetWidth || rect.y + rect.height > targetHeight) {
    throw new RenderDeviceError(`Renderer ${label} must lie inside the ${targetWidth}x${targetHeight} target.`, "INVALID_VIEWPORT", { label, rect, targetWidth, targetHeight });
  }
}
function isRendererInput(value: RendererInput | RenderSource | Iterable<RenderItem> | Scene): value is RendererInput {
  return !(value instanceof Scene) && !isIterable(value) && isRecord(value) && "source" in value;
}
/**
 * threejs-parity L7/SH-06: fold a `{ target }` render input into the source's
 * `renderTarget` carry — Scene wraps as `{ scene }`, iterables as
 * `{ renderItems }`, a RenderSource keeps every other authored field.
 */
function withExplicitRenderTarget(
  source: RenderSource | Iterable<RenderItem> | Scene,
  target: RenderTarget
): RenderSource | Iterable<RenderItem> | Scene {
  if (source instanceof Scene) return inheritProbeSourceOwner(source, { scene: source, renderTarget: target });
  if (isIterable(source)) return inheritProbeSourceOwner(source, { renderItems: source, renderTarget: target });
  return inheritProbeSourceOwner(source, { ...source, renderTarget: target });
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Native DoF needs the current frame's raster projection, never inferred camera defaults. */
function nativeDofProjection(camera: { readonly projectionMetadata?: FrameProjectionMetadata } | undefined,
  forward: { readonly projection?: Mat4; readonly consistent: boolean }): {
    readonly projection: WebGPULinearDepthProjection; readonly maxGeometryDepthMeters: number; readonly skyDepthMeters: number;
  } {
  const metadata = camera?.projectionMetadata;
  const matrix = forward.projection;
  if (!forward.consistent || !matrix || !metadata || (metadata.kind !== "perspective" && metadata.kind !== "orthographic")
    || metadata.mode !== "standard" || metadata.clipRange !== "minus-one-to-one"
    || typeof metadata.near !== "number" || typeof metadata.far !== "number" || matrix.length !== 16
    || !Array.from(matrix).every(Number.isFinite)) {
    throw new RenderDeviceError("Native depth of field requires the exact raster projection and explicit camera depth metadata", "NATIVE_DOF_PROJECTION_UNSUPPORTED");
  }
  try {
    const inverse = invertMat4(matrix);
    const product = multiplyMat4(matrix, inverse);
    if (!Array.from(product).every((v, i) => Number.isFinite(v) && Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-4)) throw new Error("singular projection");
    const projection: WebGPULinearDepthProjection = { kind: metadata.kind, mode: "standard", clipRange: "minus-one-to-one",
      inverseProjection: Array.from(inverse), nearMeters: metadata.near, farMeters: metadata.far, viewportDepthRange: [0, 1], clearValue: 1 };
    // The distance helper reserves an f32 margin above the far plane. Keep a
    // separate, representable sky value, and reject cameras without room.
    const maxGeometryDepthMeters = Math.fround(metadata.far * (1 + 2 ** -15));
    const skyDepthMeters = 100000;
    linearizeWebGPUDepthSample(1, projection, maxGeometryDepthMeters, skyDepthMeters, 1);
    return { projection, maxGeometryDepthMeters, skyDepthMeters };
  } catch (error) {
    throw new RenderDeviceError("Native depth of field cannot reconstruct this raster projection", "NATIVE_DOF_PROJECTION_UNSUPPORTED", { cause: String(error) });
  }
}

function nativeWebGPUDofRequested(device: RenderDevice, postprocess: RendererPostProcessOptions | undefined): boolean {
  return postprocess !== undefined && webgpuDepthOfFieldRequested(device, postprocess);
}

/** Generated unlit primitives with bounded color and depth-matched coverage. */
function assertNativeDofItems(items: readonly RenderItem[], flags: QrFlags): void {
  if (!qrCoreGeneratorOn(flags) || !forwardDrawReplaySafe(items, flags)) {
    throw new RenderDeviceError("Native depth of field requires trusted generated forward draws", "NATIVE_DOF_SCENE_UNSUPPORTED");
  }
  const defaults = new Set(["u_baseColor", "u_pointSize", "u_pointMaxScreen", "u_roundPoints", "u_pointSizeAttenuation", "u_alphaCutoff",
    "u_spriteMode", "u_spriteRotation", "u_spriteCenter", "u_spriteSizeAttenuation", "u_modelViewProjection",
    "u_instanceMatrices", "u_instanceCount", "u_instanceAttributeMode"]);
  for (const item of items) {
    if ((item.geometry.topology !== "triangles" && item.geometry.topology !== "lines") || item.skinning || item.morphTargets || item.morphWeights || item.instanceTransforms
      || item.instanceCount !== undefined || item.instanceColors || item.instanceAttributes || item.instanceEmissive
      || item.environmentCube || item.cubeCameraEnvMap || item.inheritedClipping?.length || item.globalClipping || item.materialClipping
      || item.lodFade !== undefined || item.cameraFade !== undefined || item.userData || hasCombinedDrawIntent(item)) {
      throw new RenderDeviceError("Native depth of field requires opaque unlit triangles or lines without deformation or instancing", "NATIVE_DOF_SCENE_UNSUPPORTED", { label: item.label });
    }
    const material = item.material;
    if (!material) continue;
    if (!(material instanceof UnlitMaterial) || Object.getPrototypeOf(material) !== UnlitMaterial.prototype || material.disposed || material.shaderVariant !== undefined) {
      throw new RenderDeviceError("Native depth of field currently requires built-in unlit materials", "NATIVE_DOF_SCENE_UNSUPPORTED", { label: item.label });
    }
    const state = material.renderState;
    const parameters = material.getParameters();
    const color = parameters.get("u_baseColor");
    const alphaCutoff = parameters.get("u_alphaCutoff");
    const vertexColors = material.requiredAttributes.includes("a_color");
    if ((!Array.isArray(color) && !(color instanceof Float32Array)) || color.length !== 4
      || !Array.from(color).every((value, i) => Number.isFinite(value) && value >= 0 && value <= 1 && (i !== 3 || value === 1))
      || [...parameters.keys()].some(name => !defaults.has(name)) || typeof alphaCutoff !== "number" || !Number.isFinite(alphaCutoff) || alphaCutoff < 0 || alphaCutoff > 1
      || parameters.get("u_spriteMode") !== 0 || parameters.get("u_instanceCount") !== 0
      || material.requiredAttributes.some(name => name !== "a_position" && name !== "a_color")
      || (vertexColors && !nativeDofVertexColorSupported(item.geometry.vertexBuffer.format))
      || !state.depthTest || !state.depthWrite || state.depthCompare !== "less-equal"
      || (state.depthCompareV2 !== undefined && state.depthCompareV2 !== "less-equal")
      || state.blend || (state.blendMode !== undefined && state.blendMode !== "opaque")
      || state.alphaToCoverage || state.scissor || state.polygonOffset || state.stencil || !state.colorWrite.every(Boolean)
      || renderStateHasExtendedCommandFields(state)) {
      throw new RenderDeviceError("Native depth of field requires bounded opaque color and matching color/depth writes", "NATIVE_DOF_SCENE_UNSUPPORTED", { label: item.label });
    }
  }
}
function collectCameraPolicy(source: RenderSource | Iterable<RenderItem> | Scene): RendererCameraPolicy {
  if (source instanceof Scene || isIterable(source)) return "identity";
  if (source.cameraPolicy) return source.cameraPolicy;
  if (source.scene && !source.renderItems && !source.collectRenderItems) return "auto-frame";
  if ((source.renderItems || source.collectRenderItems) && !source.renderTarget) return "auto-frame";
  return "identity";
}
function collectSourceCameraPosition(source: RenderSource | Iterable<RenderItem> | Scene): readonly [number, number, number] | undefined {
  if (source instanceof Scene || isIterable(source)) return undefined;
  const position = source.cameraPosition;
  if (position === undefined) return undefined;
  if (position.length !== 3 || position.some((value) => !Number.isFinite(value))) {
    throw new RenderDeviceError("RenderSource cameraPosition must contain three finite numbers", "CAMERA_POSITION_INVALID", {
      cameraPosition: [...position]
    });
  }
  return position;
}

/** Copy clipping once per view frame so forward, camera depth and every
 * shadow caster see the same planes even if an authored group changes later. */
/**
 * Until contributor lifetimes are attested, a clipped renderer-owned shadow
 * cannot safely precede arbitrary collect or later scene-pass callbacks. This
 * registry query uses captured activation metadata and never reads a provider.
 */
function resolveForwardCameraMatrices(camera: {
  readonly viewMatrix?: Mat4; readonly projectionMatrix?: Mat4;
  readonly shaderViewMatrix?: Mat4; readonly shaderProjectionMatrix?: Mat4;
} | undefined, viewProjection: Mat4 | undefined): { readonly view?: Mat4; readonly projection?: Mat4; readonly consistent: boolean } {
  if (!camera) return { consistent: viewProjection === undefined };
  const view = camera.viewMatrix ?? camera.shaderViewMatrix;
  const projection = camera.projectionMatrix ?? camera.shaderProjectionMatrix;
  if (view && projection && viewProjection) {
    let consistent = true;
    for (let col = 0; col < 4 && consistent; col += 1) {
      const b0 = view[col * 4]!, b1 = view[col * 4 + 1]!, b2 = view[col * 4 + 2]!, b3 = view[col * 4 + 3]!;
      for (let row = 0; row < 4; row += 1) {
        const value = projection[row]! * b0 + projection[4 + row]! * b1 + projection[8 + row]! * b2 + projection[12 + row]! * b3;
        const target = viewProjection[col * 4 + row]!;
        if (Math.abs(value - target) > 1e-5 * Math.max(1, Math.abs(value), Math.abs(target))) {
          consistent = false;
          break;
        }
      }
    }
    if (consistent) return { view, projection, consistent: true };
  }
  // A shader-only pair can deliberately describe a custom material camera.
  // Do not silently promote an inconsistent pair to the generated frame.
  return { view: camera.viewMatrix, projection: camera.projectionMatrix, consistent: false };
}

/**
 * WP-06: unless the caller borrows its own motion inputs, the renderer owns and
 * renders each view's velocity and reactive surfaces, and hands the physical
 * projection to the history so previous depth is exact under any convention.
 */
function rendererOwnedMotionOptions(temporal: TemporalFrameOptions, camera: ReturnType<typeof resolveForwardCameraMatrices>): Pick<TemporalFrameOptions, "motion" | "projection" | "deferMotion"> {
  if (temporal.velocity || temporal.reactive || temporal.velocityMrtWritable || temporal.expectedPreviousDepth !== undefined) return {};
  const projection = camera.consistent ? camera.projection : undefined;
  return { motion: temporal.motion ?? "renderer", deferMotion: true, ...(temporal.projection ? {} : projection ? { projection: Float32Array.from(projection) } : {}) };
}

/** The projection of a consistent forward raster camera; an identity-policy frame rasterizes with identity matrices. */
function forwardRasterProjection(camera: ReturnType<typeof resolveForwardCameraMatrices>): Mat4 | undefined {
  if (!camera.consistent) return undefined;
  return camera.projection ?? (camera.view === undefined ? identityMat4() : undefined);
}

function assertSpriteFrameCamera(items: readonly RenderItem[], consistent: boolean,
  postprocess: RendererPostProcessOptions | undefined, flags: QrFlags): void {
  if (!qrCoreGeneratorOn(flags) || !flags.on("A3D_PARITY_LINES") ||
      !items.some(item => item.material?.getParameter("u_spriteMode") === 1)) return;
  if (!consistent || (postprocess?.taa && postprocess.temporal && !flags.on("A3D_QR_POST"))) {
    throw new RenderDeviceError("Generated sprites require matching scene view, projection and raster matrices", "SPRITE_CAMERA_MATRIX_UNSUPPORTED");
  }
}

function jitterForwardProjection(projection: Float32Array | readonly number[], jitter: readonly [number, number]): Float32Array {
  const result = Float32Array.from(projection);
  for (let column = 0; column < 4; column++) {
    result[column * 4] = result[column * 4]! + jitter[0] * result[column * 4 + 3]!;
    result[column * 4 + 1] = result[column * 4 + 1]! + jitter[1] * result[column * 4 + 3]!;
  }
  return result;
}

function temporalForwardProjection(camera: { readonly view?: Mat4; readonly projection?: Mat4; readonly consistent: boolean },
  rasterViewProjection: Float32Array | readonly number[], jitter: readonly [number, number] | undefined): Float32Array | undefined {
  if (jitter && Number.isFinite(jitter[0]) && Number.isFinite(jitter[1])) {
    return jitterForwardProjection(camera.projection ?? identityMat4(), jitter);
  }
  // A provider can supply a final raster matrix without a separate jitter
  // vector. Recover its projection only from a verified scene view, and keep
  // it absent if that relationship cannot be established.
  if (!camera.consistent || !camera.view) return undefined;
  try {
    const raster = toMat4(rasterViewProjection, "temporal raster viewProjection");
    const projection = multiplyMat4(raster, invertMat4(camera.view));
    const composed = multiplyMat4(projection, camera.view);
    if (!composed.every((value, index) => Number.isFinite(value) && Math.abs(value - raster[index]!) <=
      1e-5 * Math.max(1, Math.abs(value), Math.abs(raster[index]!)))) return undefined;
    return Float32Array.from(projection);
  } catch { return undefined; }
}

function assertBatchClippingResolver(hasResolver: boolean, items: readonly RenderItem[], casters: readonly RenderItem[]): void {
  if (hasResolver && (items.some(isEngineBatchInstanceItem) || casters.some(isEngineBatchInstanceItem))) {
    throw new RenderDeviceError("Per-member materialClippingFor is unavailable for batched instances", "BATCH_MATERIAL_CLIPPING_CALLBACK_UNSUPPORTED");
  }
}

/** Source and contributors must expose logical members before culling and observation. */
function assertPackedLoopLogicalItems(items: readonly RenderItem[]): void {
  for (const item of items) {
    const packet = packedLoopMemberFor(item);
    if (packet && packet.logicalItem !== item) {
      throw new RenderDeviceError("Packed loop carriers cannot enter logical item collection", "BATCH_LOOP_CARRIER_UNSUPPORTED");
    }
  }
}

/** Recover only the frozen engine source wrappers before culling and hooks. */
function recoverCombinedSourceItems(items: readonly RenderItem[]): readonly RenderItem[] {
  return items.map((item) => {
    const packet = packedLoopMemberFor(item);
    return packet && packet.logicalItem !== item && isEnginePackedBatchItem(item)
      && hasCombinedDrawIntent(item) && Object.isFrozen(item) ? packet.logicalItem : item;
  });
}

function assertClippedShadowContributors(shadow: RendererShadowOptions | undefined, explicit: ForwardShadowMapOptions | undefined,
  mayClip: boolean, flags: QrFlags): void {
  if (!mayClip || explicit || !shadow || shadow.enabled === false) return;
  if (!isTrustedQrFlags(flags) || potentiallyActiveFrameContributors(flags).length > 0) {
    // Contributor-owned geometry (particles, water, terrain, effects) is not clipped by scene clip planes. Outside strict mode
    // that is an optional-effect limit, not invalid input: the scene still draws and clips its own geometry.
    if (isTrustedQrFlags(flags) && !flags.on("A3D_QR_STRICT")) { warnClippingContributorsDegradedOnce(); return; }
    throw new RenderDeviceError("Scene clipping cannot yet cover contributor-owned geometry", "SCENE_CLIPPING_CONTRIBUTOR_UNSUPPORTED");
  }
}

let clippingContributorsWarned = false;
function warnClippingContributorsDegradedOnce(): void {
  if (clippingContributorsWarned) return;
  clippingContributorsWarned = true;
  console.warn("SCENE_CLIPPING_CONTRIBUTOR_DEGRADED: scene clipping clips the scene's own geometry and shadows; contributor-owned geometry (effects, water, terrain) is not clipped.");
}

/**
 * Recognize ordinary source-owned clipping/shadow configuration before the
 * source collector runs, without invoking source accessors or contributors.
 * Dynamic item/collector clipping is checked again after collection and after
 * the clipping resolver runs, before the first renderer-owned shadow draw.
 */
function preflightClippedShadowSource(source: RenderSource | Iterable<RenderItem> | Scene, flags: QrFlags): void {
  if (source instanceof Scene || isIterable(source)) return;
  const shadow = Object.getOwnPropertyDescriptor(source, "shadow");
  if (!shadow || ("value" in shadow && !shadow.value)) return;
  if ("value" in shadow && typeof shadow.value === "object" && shadow.value !== null) {
    const enabled = Object.getOwnPropertyDescriptor(shadow.value, "enabled");
    if (enabled && "value" in enabled && enabled.value === false) return;
  }
  const explicit = Object.getOwnPropertyDescriptor(source, "shadowMap");
  if (explicit && "value" in explicit && explicit.value) return;
  const global = Object.getOwnPropertyDescriptor(source, "globalClipping");
  const material = Object.getOwnPropertyDescriptor(source, "materialClippingFor");
  const hasValue = (descriptor: PropertyDescriptor | undefined): boolean => Boolean(descriptor && (!("value" in descriptor) || descriptor.value != null));
  const potentiallyActiveGroup = (descriptor: PropertyDescriptor | undefined): boolean => {
    if (!hasValue(descriptor) || !descriptor) return false;
    if (!("value" in descriptor) || typeof descriptor.value !== "object" || descriptor.value === null) return true;
    const enabled = Object.getOwnPropertyDescriptor(descriptor.value, "enabled");
    const disposed = Object.getOwnPropertyDescriptor(descriptor.value, "disposed");
    const planes = Object.getOwnPropertyDescriptor(descriptor.value, "planes");
    return !(enabled && "value" in enabled && enabled.value === false)
      && !(disposed && "value" in disposed && disposed.value === true)
      && !(planes && "value" in planes && Array.isArray(planes.value) && planes.value.length === 0);
  };
  const itemMayClip = (item: unknown): boolean => {
    if (!item || typeof item !== "object") return false;
    if (Object.getOwnPropertyDescriptor(item, "inheritedClipping") || potentiallyActiveGroup(Object.getOwnPropertyDescriptor(item, "globalClipping")) ||
        potentiallyActiveGroup(Object.getOwnPropertyDescriptor(item, "materialClipping"))) return true;
    const materialProperty = Object.getOwnPropertyDescriptor(item, "material");
    if (!materialProperty) return false;
    if (!("value" in materialProperty)) return true;
    const value: unknown = materialProperty.value;
    if (!value || typeof value !== "object") return false;
    const baseProperty = Object.getOwnPropertyDescriptor(value, "baseMaterial");
    if (baseProperty && !("value" in baseProperty)) return true;
    const base: unknown = baseProperty && "value" in baseProperty ? baseProperty.value : value;
    return !!base && typeof base === "object" && potentiallyActiveGroup(Object.getOwnPropertyDescriptor(base, "clipping"));
  };
  const renderItems = Object.getOwnPropertyDescriptor(source, "renderItems");
  let itemClipping = false;
  if (renderItems && "value" in renderItems && Array.isArray(renderItems.value)) {
    const entries = renderItems.value;
    const length = Object.getOwnPropertyDescriptor(entries, "length");
    if (!length || !("value" in length) || !Number.isSafeInteger(length.value) || length.value < 0) itemClipping = true;
    else for (let index = 0; index < length.value && !itemClipping; index++) {
      const entry = Object.getOwnPropertyDescriptor(entries, String(index));
      itemClipping = !entry || !("value" in entry) || itemMayClip(entry.value);
    }
  }
  if (potentiallyActiveGroup(global) || hasValue(material) || itemClipping) assertClippedShadowContributors({}, undefined, true, flags);
}

function createFrameClippingSnapshot(source: RenderSource | Iterable<RenderItem> | Scene, device: RenderDevice, shaderLibrary: ShaderLibrary): {
  readonly mayClip: boolean;
  readonly hasMaterialResolver: boolean;
  readonly snapshot: (item: RenderItem) => RenderItem;
  readonly assertShadow: (item: RenderItem) => void;
  /** The projection is recorded only when it composes the frame's raster matrix; `viewport` is the raster size in pixels. */
  readonly setCameraViewMatrix: (matrix: Float32Array | readonly number[] | undefined, projection?: Float32Array | readonly number[], viewport?: readonly [number, number]) => void;
  readonly hasActiveGlobal: () => boolean;
} {
  const options = source instanceof Scene || isIterable(source) ? undefined : source;
  const sourceGlobal = options?.globalClipping;
  const materialFor = options?.materialClippingFor;
  const planeLimit = options?.clippingPlaneLimit;
  let cameraViewMatrix: Float32Array | readonly number[] | undefined;
  let cameraProjectionMatrix: Float32Array | readonly number[] | undefined;
  let cameraViewport: readonly [number, number] | undefined;
  let items: WeakMap<RenderItem, RenderItem> | undefined;
  let globals: WeakMap<object, ClippingGroupInput> | undefined;
  let materials: WeakMap<object, ClippingGroupInput> | undefined;
  const snapshot = (group: ClippingGroupInput | undefined, scope: ClippingScope): ClippingGroupInput | undefined => {
    if (group == null) return undefined;
    const cache = scope === "global"
      ? (globals ??= new WeakMap<object, ClippingGroupInput>())
      : (materials ??= new WeakMap<object, ClippingGroupInput>());
    if (typeof group === "object") {
      const previous = cache.get(group);
      if (previous) return previous;
    }
    const value = validateClippingGroup(group, scope);
    const frozen = Object.freeze({ ...value, planes: Object.freeze(value.planes.map(plane =>
      Object.freeze([plane[0], plane[1], plane[2], plane[3]] as const))) });
    if (typeof group === "object") cache.set(group, frozen);
    return frozen;
  };
  const snapshotItem = (item: RenderItem): RenderItem => {
    if (items) {
      const previous = items.get(item);
      if (previous) return previous;
    }
    const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
    const rawGlobal = item.globalClipping ?? sourceGlobal;
    const rawMaterial = materialFor ? materialFor.call(options, item) : (item.materialClipping
      ?? (base as (typeof base & { readonly clipping?: ClippingGroupInput }))?.clipping);
    const hasInherited = Boolean(item.inheritedClipping && item.inheritedClipping.length > 0);
    const nodeLine = base?.shaderKey === DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME && base.getParameter("u_lineTime") !== undefined;
    // Alpha-tested / alpha-hashed points, sprites and lines need the raster camera for their depth to cut the forward footprint.
    const alphaRaster = cameraProjectionMatrix !== undefined && depthAlphaNeedsRasterCamera(item, rendererQrFlags(device));
    if (rawGlobal == null && rawMaterial == null && !hasInherited && !nodeLine && !alphaRaster && planeLimit === undefined) {
      return item;
    }
    const global = snapshot(rawGlobal, "global");
    const material = snapshot(rawMaterial, "material");
    const inherited = hasInherited ? item.inheritedClipping!.map(group => snapshot(group, "material")!) : undefined;
    if (!inherited?.length && !nodeLine && !alphaRaster && !global && !material && planeLimit === undefined) {
      (items ??= new WeakMap()).set(item, item);
      return item;
    }
    // Validate the stricter scene budget before either forward or shadow
    // submits; shadow can safely use the same snapshots with its default cap.
    const binding = createClippingBinding({ global, inherited, material, backend: device.kind, pass: "forward",
      primitive: item.geometry.topology === "lines" ? "line" : item.geometry.topology === "points" ? "point" : "mesh",
      maxPlanes: planeLimit });
    assertForwardClippingSupported(item, binding, { flags: rendererQrFlags(device), cameraViewMatrix, shaderLibrary });
    // Clipped camera-facing geometry records the raster camera that expanded
    // it, so depth and shadow passes reproduce the same clipped shape.
    const rasterView = cameraViewMatrix ?? (cameraProjectionMatrix ? identityMat4() : undefined);
    const cameraFacing = (((nodeLine || binding.groups.length > 0)
      && (base?.shaderKey === DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME || item.material?.getParameter("u_spriteMode") === 1)) || alphaRaster)
      && rasterView && cameraProjectionMatrix;
    const fields = { ...item, ...(inherited ? { inheritedClipping: Object.freeze(inherited) } : {}), ...(global ? { globalClipping: global } : {}), ...(material ? { materialClipping: material } : {}),
      ...(cameraFacing ? { clippingRasterCamera: Object.freeze({ viewMatrix: Float32Array.from(rasterView!), projectionMatrix: Float32Array.from(cameraProjectionMatrix!),
        ...(cameraViewport ? { viewport: cameraViewport } : {}) }) } : {}) };
    const result = isEnginePackedBatchItem(item) ? createEnginePackedBatchItem(fields)
      : isEngineBatchInstanceItem(item) ? createEngineBatchInstanceItem(fields) : fields;
    // The map is fallback provenance only; its presence never authorizes an
    // optimized draw. Physical clipping remains disabled until the ordered
    // logical-member fallback can be planned before contributor callbacks.
    transferBatchMembers(item, result);
    transferPackedLoopMember(item, result);
    (items ??= new WeakMap()).set(item, result);
    return result;
  };
  let emptyShadowBinding: ReturnType<typeof createClippingBinding> | undefined;
  return { mayClip: sourceGlobal != null || materialFor != null, hasMaterialResolver: materialFor != null, snapshot: snapshotItem,
    setCameraViewMatrix: (matrix, projection, viewport) => { cameraViewMatrix = matrix; cameraProjectionMatrix = projection; cameraViewport = viewport; },
    assertShadow: item => {
      const binding = item.globalClipping == null && !item.inheritedClipping?.length && item.materialClipping == null
        ? (emptyShadowBinding ??= createClippingBinding({ backend: device.kind, pass: "shadow", maxPlanes: planeLimit }))
        : createClippingBinding({
            global: item.globalClipping, inherited: item.inheritedClipping, material: item.materialClipping, backend: device.kind, pass: "shadow", maxPlanes: planeLimit
          });
      assertDepthClippingSupported(item, binding, device);
    },
    hasActiveGlobal: () => sourceGlobal == null ? false : createClippingBinding({ global: snapshot(sourceGlobal, "global"), backend: device.kind, maxPlanes: planeLimit }).groups.length > 0 };
}

type ForwardPhaseSplit = ReturnType<typeof splitForwardItems>;

interface ForwardPhaseOrder {
  /** Drawn before the opaque depth copy and the transmission capture. */
  readonly opaque: readonly RenderItem[];
  /** Drawn by the dedicated transmission pass; empty when merged into the transparent queue. */
  readonly transmission: readonly RenderItem[];
  /** Drawn after the capture by the interleaved pass, sorted by renderOrder. */
  readonly transparent: ForwardPhaseSplit["transparent"];
  readonly latestPriorOrder: number;
  readonly promoted: boolean;
  /** Opaque or transmissive items moved after the capture to honor renderOrder. */
  readonly demoted: boolean;
}

/**
 * Preserve explicit order across the split frame phases without moving opaque
 * depth past its consumers. Opaque items ordered after the first transmissive
 * item are drawn after the capture (they are absent from the refraction
 * backdrop, exactly as later draws are), and transmissive items interleave
 * with later-phase items in one renderOrder-sorted queue when orders overlap.
 */
function planForwardPhaseOrder(
  items: readonly RenderItem[], split: ForwardPhaseSplit, transmissionRequested: boolean
): ForwardPhaseOrder {
  const order = (item: RenderItem): number => {
    const value = item.renderOrder ?? 0;
    if (!Number.isFinite(value)) throw new RangeError("Render queue item renderOrder must be finite.");
    return value;
  };
  let earliestTransmission = Infinity;
  let latestTransmission = -Infinity;
  for (const item of split.transmission) {
    const value = order(item);
    earliestTransmission = Math.min(earliestTransmission, value);
    latestTransmission = Math.max(latestTransmission, value);
  }
  // Opaque items ordered after the first transmissive draw cannot precede the capture.
  const preOpaque = split.opaque.filter((item) => order(item) <= earliestTransmission);
  const lateOpaque = split.opaque.filter((item) => order(item) > earliestTransmission);
  let latestOpaque = -Infinity;
  for (const item of preOpaque) latestOpaque = Math.max(latestOpaque, order(item));

  const early = split.transparent.filter(({ item }) => order(item) < latestOpaque);
  if (early.length && (transmissionRequested || split.transmission.length)) {
    throw new RenderDeviceError("renderOrder requires transparent color before the opaque transmission capture", "RENDER_ORDER_PHASE_CONFLICT");
  }
  for (const { item } of early) {
    const material = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
    if (material?.renderState.depthWrite !== false) {
      throw new RenderDeviceError("Early transparent draws must not write the opaque depth snapshot", "RENDER_ORDER_PHASE_CONFLICT");
    }
  }
  if (early.length) {
    const preOpaqueItems = new Set([...split.opaque, ...early.map(({ item }) => item)]);
    return {
      // Retain submission order for equal sort keys; ForwardPass does the sort.
      opaque: items.filter((item) => preOpaqueItems.has(item)),
      transmission: split.transmission,
      transparent: split.transparent.filter(({ item }) => order(item) >= latestOpaque),
      latestPriorOrder: latestOpaque,
      promoted: true,
      demoted: false
    };
  }
  const later = [...lateOpaque.map(order), ...split.transparent.map(({ item }) => order(item))];
  const interleave = later.some((value) => value < latestTransmission);
  if (!lateOpaque.length && !interleave) {
    return { opaque: split.opaque, transmission: split.transmission, transparent: split.transparent,
      latestPriorOrder: Math.max(latestOpaque, latestTransmission), promoted: false, demoted: false };
  }
  // One renderOrder-sorted post-capture queue. Opaque and transmissive
  // entries precede blended entries of the same order (bucket rank) and
  // contributor queue items of that order (infinite sort depth).
  const entries = [
    ...lateOpaque.map((item) => ({ entry: { item, sortDepth: Number.POSITIVE_INFINITY, blendRank: 0 }, rank: 0 })),
    ...(interleave ? split.transmission.map((item) => ({ entry: { item, sortDepth: Number.POSITIVE_INFINITY, blendRank: 0 }, rank: 1 })) : []),
    ...split.transparent.map((entry) => ({ entry, rank: 2 }))
  ].map(({ entry, rank }, index) => ({ entry, rank, index, order: order(entry.item) }));
  entries.sort((left, right) => (left.order - right.order) || (left.rank - right.rank) || (left.index - right.index));
  return {
    opaque: preOpaque,
    transmission: interleave ? [] : split.transmission,
    transparent: entries.map(({ entry }) => entry),
    latestPriorOrder: interleave ? latestOpaque : Math.max(latestOpaque, latestTransmission),
    promoted: false,
    demoted: true
  };
}

function assertForwardPhaseOrder(
  plan: ForwardPhaseOrder,
  hooks: ReturnType<typeof createRendererFrameHooks>,
  flags: QrFlags,
  contributorQueues: readonly TransparentQueueItem[],
  queues: readonly TransparentQueueItem[]
): void {
  if (plan.promoted && (hooks.hasPasses("after-opaque") || hooks.hasPasses("transmission") || contributorQueues.length > 0
    || frameContributors(flags).some((contributor) => contributor.phases.includes("transparent") && contributor.passes))) {
    throw new RenderDeviceError("renderOrder conflicts with an opaque-only contributor phase", "RENDER_ORDER_PHASE_CONFLICT");
  }
  // Opaque-phase consumers (depth copies, AO, contributor passes) would miss
  // demoted opaque geometry; refuse rather than silently drop it from them.
  if (plan.demoted && plan.transparent.some(({ item }) => { const bucket = forwardItemBucket(item); return bucket === "opaque" || bucket === "mask"; }) && hooks.hasPasses("after-opaque")) {
    throw new RenderDeviceError("renderOrder moves opaque geometry past an opaque-phase consumer", "RENDER_ORDER_PHASE_CONFLICT");
  }
  for (const queue of queues) {
    const order = queue.renderOrder ?? 0;
    if (!Number.isFinite(order)) throw new RangeError("Transparent queue renderOrder must be finite.");
    if (order < plan.latestPriorOrder) {
      throw new RenderDeviceError("renderOrder places a contributor before the completed opaque or transmission phase", "RENDER_ORDER_PHASE_CONFLICT");
    }
  }
}

function itemMayClip(item: RenderItem): boolean {
  const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
  return !!item.inheritedClipping?.length || item.globalClipping != null || item.materialClipping != null ||
    (base as (typeof base & { readonly clipping?: ClippingGroupInput }))?.clipping != null;
}

function sourceMayClip(source: RenderSource | Iterable<RenderItem> | Scene): boolean {
  return !(source instanceof Scene) && !isIterable(source) && (source.globalClipping != null || source.materialClippingFor != null);
}

function itemHasActiveClipping(item: RenderItem): boolean {
  const active = (group: ClippingGroupInput | undefined): boolean => Boolean(group && group.enabled !== false && !group.disposed && group.planes.length);
  const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
  return !!item.inheritedClipping?.some(active) || active(item.globalClipping) || active(item.materialClipping ?? (base as (typeof base & { readonly clipping?: ClippingGroupInput }))?.clipping);
}
export function collectRenderItems(
  source: RenderSource | Iterable<RenderItem> | Scene,
  cameraViewProjection?: Mat4,
  camera?: Camera
): readonly RenderItem[] {
  return collectRenderItemsWithDiagnostics(source, cameraViewProjection, camera).items;
}
function notifyDevicePostResourcesResize(device: RenderDevice, width: number, height: number): void {
  const store = globalThis as unknown as Record<
    symbol,
    WeakMap<object, Set<{ resize(width: number, height: number): void; trim(maxIdleFrames: number): void }>> | undefined
  >;
  const hooks = store[Symbol.for("@aura3d/rendering/device-post-resources/v1")]?.get(device);
  if (!hooks) return;
  for (const hook of [...hooks]) {
    hook.resize(width, height);
    hook.trim(0);
  }
}

function collectRenderItemsWithDiagnostics(
  source: RenderSource | Iterable<RenderItem> | Scene,
  cameraViewProjection?: Mat4,
  camera?: Camera,
  keepCulledShadowCasters = false,
  cameraLayerMask?: number,
  batchCacheKey?: Renderer,
  prepareAdvancedItems?: (items: readonly RenderItem[]) => readonly RenderItem[],
  batchFlags?: QrFlags,
  batchDevice?: RenderDevice,
  cameraFrustum?: Frustum,
  skipFrustumCulling = false
): { readonly items: readonly RenderItem[]; readonly logicalItems: readonly RenderItem[]; readonly diagnostics: RenderCollectionDiagnostics; readonly culledShadowCasters: readonly RenderItem[]; readonly mergedIdentities: boolean; readonly cullingFrustum?: Frustum; readonly bloomRequestedBeforeBatching?: boolean; readonly bloomMetadataUnsafe?: boolean; readonly bloomWeightAssignments?: WeakMap<RenderItem, number> } {
  const diagnostics = createRenderCollectionDiagnostics();
  // 02-S5 (A3D_QR_LIGHTING): frustum-culled items that still cast. A caster
  // outside the view (a pole behind the camera under a low sun) must reach
  // the shadow pass. Flag-off collects nothing extra.
  const culledShadowCasters: RenderItem[] | undefined = keepCulledShadowCasters ? [] : undefined;
  if (isIterable(source)) {
    const logical = recoverCombinedSourceItems([...source]);
    assertPackedLoopLogicalItems(logical);
    const items = applyViewProjection(logical, cameraViewProjection);
    diagnostics.submittedObjects += items.length;
    diagnostics.visibleObjects += items.length;
    return { items, logicalItems: items, diagnostics, culledShadowCasters: culledShadowCasters ?? [], mergedIdentities: false };
  }
  if (source instanceof Scene) {
    const cullingFrustum = skipFrustumCulling ? undefined : cameraFrustum ?? camera?.frustum.clone();
    const items = collectSceneRenderItems(source, {}, cameraViewProjection, skipFrustumCulling ? undefined : camera, diagnostics, culledShadowCasters, cameraLayerMask ?? camera?.layerMask, cullingFrustum, batchCacheKey, camera);
    return { items, logicalItems: items, diagnostics, culledShadowCasters: culledShadowCasters ?? [], mergedIdentities: false, ...(cullingFrustum ? { cullingFrustum } : {}) };
  }
  const items: RenderItem[] = [];
  const logicalItems: RenderItem[] = [];
  let mergedIdentities = false;
  let cullingFrustum: Frustum | undefined;
  // Collection can update the live camera; keep culling aligned with the
  // camera matrices already captured for this frame.
  const frameFrustum = !skipFrustumCulling && (source.frustumCulling === true || (source.scene && source.frustumCulling !== false))
    ? cameraFrustum ?? camera?.frustum.clone() : undefined;
  const explicitFrustum = !skipFrustumCulling && source.frustumCulling === true
    ? frameFrustum ?? explicitCullingFrustum(source, cameraViewProjection, undefined) : undefined;
  if (source.scene) {
    if (prepareAdvancedItems) throw new RenderDeviceError("Advanced lighting requires explicit source items", "ADVANCED_LIGHTING_SOURCE_UNSUPPORTED");
    cullingFrustum = frameFrustum;
    const sceneItems = collectSceneRenderItems(source.scene, source, cameraViewProjection, skipFrustumCulling || source.frustumCulling === false ? undefined : camera, diagnostics, culledShadowCasters, cameraLayerMask ?? camera?.layerMask, cullingFrustum, batchCacheKey, camera);
    items.push(...sceneItems);
    logicalItems.push(...sceneItems);
  }
  const explicitItems: RenderItem[] = [];
  let bloomRequestedBeforeBatching = false;
  let bloomMetadataUnsafe = false;
  let bloomWeightAssignments: WeakMap<RenderItem, number> | undefined;
  if (source.collectRenderItems) {
    explicitItems.push(...source.collectRenderItems());
  }
  if (source.renderItems) {
    explicitItems.push(...source.renderItems);
  }
  // An item with only an after-render hook is still a callback item. The draw fast paths test
  // `onBeforeRender`, so give such an item an empty one and it is drawn on its own like any other.
  for (let index = 0; index < explicitItems.length; index += 1) {
    const item = explicitItems[index]!;
    // The hook still receives the caller's own item, not this copy.
    if (item.onAfterRender && !item.onBeforeRender) explicitItems[index] = { ...item, onBeforeRender: () => {}, onAfterRender: () => item.onAfterRender!(item) };
  }
  const recoveredItems = recoverCombinedSourceItems(explicitItems);
  assertPackedLoopLogicalItems(recoveredItems);
  const preparedItems = prepareAdvancedItems ? prepareAdvancedItems(recoveredItems) : recoveredItems;
  if (!Array.isArray(preparedItems)) throw new RenderDeviceError("Advanced lighting must return an item list", "ADVANCED_LIGHTING_FRAME_UNAVAILABLE");
  assertPackedLoopLogicalItems(preparedItems);
  if (preparedItems.length > 0) {
    cullingFrustum ??= explicitFrustum;
    const visibleItems = cullExplicitRenderItems(preparedItems, explicitFrustum, diagnostics, culledShadowCasters, cameraLayerMask ?? camera?.layerMask,
      // 6.0: the drawing renderer's flags (probe faces pass no batch flags), so skinned draws get joint-box bounds.
      batchFlags ?? (batchDevice ? rendererQrFlags(batchDevice) : batchCacheKey ? rendererQrFlags(batchCacheKey.device) : undefined));
    // A scene item, untrusted backend or draw hook may register an observer
    // after an explicit item was merged. Keep the entire frame logical until
    // execution trust and per-member fallback are available.
    const mayOptimize = !prepareAdvancedItems && items.length === 0 && batchDevice !== undefined &&
      isTrustedBatchExecutionDevice(batchDevice) && !hasForwardDrawHooks() && !sourceMayClip(source) && !visibleItems.some(itemMayClip);
    const consolidatedItems = mayOptimize ? applyRendererOwnedStaticMeshConsolidation(source, visibleItems, batchCacheKey, batchFlags) : visibleItems;
    const optimizedItems = mayOptimize ? applyRendererOwnedStaticBatching(source, consolidatedItems, batchCacheKey, batchFlags) : consolidatedItems;
    mergedIdentities = consolidatedItems.length < visibleItems.length || optimizedItems.length < consolidatedItems.length;
    const transferred = mayOptimize && (source.staticBatching || source.staticMeshConsolidation) && collectPostprocess(source)?.bloom
      ? transferUnmergedBloomWeights(visibleItems, optimizedItems)
      : { weights: undefined, requested: false, unsafe: false };
    bloomRequestedBeforeBatching = transferred.requested;
    bloomMetadataUnsafe = transferred.unsafe;
    const projectedItems = applyViewProjection(optimizedItems, cameraViewProjection);
    if (transferred.weights) {
      bloomWeightAssignments = new WeakMap<RenderItem, number>();
      projectedItems.forEach((item, index) => bloomWeightAssignments!.set(item, transferred.weights![index]!));
    }
    items.push(...projectedItems);
    logicalItems.push(...(mergedIdentities ? applyViewProjection(visibleItems, cameraViewProjection) : projectedItems));
  }
  return {
    items, logicalItems, diagnostics, culledShadowCasters: culledShadowCasters ?? [], mergedIdentities,
    ...(bloomRequestedBeforeBatching ? { bloomRequestedBeforeBatching: true } : {}),
    ...(bloomMetadataUnsafe ? { bloomMetadataUnsafe: true } : {}),
    ...(bloomWeightAssignments ? { bloomWeightAssignments } : {}),
    ...(cullingFrustum ? { cullingFrustum } : {})
  };
}

/** Auto-framing clones items; keep only the private bloom metadata in step. */
function transferBloomWeightReferences(before: readonly RenderItem[], after: readonly RenderItem[], weights?: WeakMap<RenderItem, number>): void {
  if (!weights) return;
  before.forEach((item, index) => {
    const weight = weights.get(item);
    if (weight !== undefined && after[index]) weights.set(after[index]!, weight);
  });
}
function collectSceneRenderItems(
  scene: Scene,
  source: Pick<RenderSource, "geometryLibrary" | "materialLibrary" | "morphTargetLibrary">,
  cameraViewProjection?: Mat4,
  camera?: Camera,
  diagnostics?: RenderCollectionDiagnostics,
  culledShadowCasters?: RenderItem[],
  explicitCameraLayerMask?: number,
  cameraFrustum?: Frustum,
  renderer?: Renderer,
  drawCamera?: Camera
): readonly RenderItem[] {
  scene.updateWorldTransforms();
  const renderables = scene.collectRenderables();
  if (renderables.length === 0) {
    return [];
  }
  if (!source.geometryLibrary || !source.materialLibrary) {
    throw new RenderDeviceError("Scene rendering requires geometryLibrary and materialLibrary resource lookups", "SCENE_RENDER_RESOURCES_MISSING", {
      renderables: renderables.length
    });
  }
  const items: RenderItem[] = [];
  const cameraLayerMask = explicitCameraLayerMask ?? camera?.layerMask;
  const cullingFrustum = cameraFrustum ?? camera?.frustum;
  for (const { node, renderable } of renderables) {
    // threejs-parity L7/SG-10: three's camera.layers test — a node whose
    // layers do not intersect the camera mask is absent from the frame.
    if (cameraLayerMask !== undefined && (node.layerMask & cameraLayerMask) === 0) continue;
    const geometry = lookupRenderResource(source.geometryLibrary!, renderable.geometry);
    const material = lookupRenderResource(source.materialLibrary!, renderable.material);
    if (!geometry) {
      throw new RenderDeviceError("Scene renderable references missing geometry", "SCENE_GEOMETRY_MISSING", {
        node: node.name,
        geometry: renderable.geometry
      });
    }
    if (!material) {
      throw new RenderDeviceError("Scene renderable references missing material", "SCENE_MATERIAL_MISSING", {
        node: node.name,
        material: renderable.material
      });
    }
    const morphTargets = source.morphTargetLibrary ? lookupRenderResource(source.morphTargetLibrary, renderable.geometry) : undefined;
    if (renderable.morphWeights.length > 0 && !morphTargets) {
      throw new RenderDeviceError("Scene renderable has morph weights but no morph target resource entry", "SCENE_MORPH_TARGETS_MISSING", {
        node: node.name,
        geometry: renderable.geometry,
        morphWeights: renderable.morphWeights.length
      });
    }
    const modelMatrix = node.transform.worldMatrix;
    const bounds = renderableWorldBounds(geometry, modelMatrix, renderable.instanceTransforms, morphTargets, renderable.morphWeights, renderable.skinning);
    if (diagnostics) {
      diagnostics.submittedObjects += 1;
      if (cullingFrustum) diagnostics.frustumTestedObjects += 1;
    }
    // threejs-parity L7/SG-09: `node.frustumCulled === false` skips the test
    // (three.js `object.frustumCulled` semantics).
    const culled = cullingFrustum !== undefined && node.frustumCulled !== false && !cullingFrustum.intersectsBox(bounds.toMathBox());
    if (culled && diagnostics) diagnostics.culledObjects += 1;
    if (culled && !culledShadowCasters) continue;
    if (!culled && diagnostics) diagnostics.visibleObjects += 1;
    const destination = culled ? culledShadowCasters! : items;
    const item = {
      geometry,
      material,
      temporalObjectKey: node,
      label: node.name,
      modelMatrix,
      // threejs-parity L7/SG-09: carry the node's parity fields onto the item
      // so sort/cull/onBeforeRender behave like three's Object3D.
      renderOrder: node.renderOrder,
      layerMask: node.layerMask,
      frustumCulled: node.frustumCulled,
      userData: node.userData,
      normalMatrix: normalMatrixFromModel(modelMatrix),
      modelViewProjectionMatrix: multiplyMat4(cameraViewProjection ?? identityMat4(), modelMatrix),
      ...(renderable.skinning ? { skinning: renderable.skinning } : {}),
      ...(renderable.instanceTransforms ? { instanceTransforms: renderable.instanceTransforms } : {}),
      ...(renderable.instanceColors ? { instanceColors: renderable.instanceColors } : {}),
      ...(morphTargets && renderable.morphWeights.length > 0 ? { morphTargets, morphWeights: renderable.morphWeights } : {})
    } as TemporalRenderItem;
    if (!(node.onBeforeRender || node.onAfterRender || node.onBeforeShadow || node.onAfterShadow)) {
      destination.push(item);
      continue;
    }
    const start = geometry.drawRange?.start ?? 0;
    const end = Math.min(geometry.indexBuffer?.count ?? geometry.vertexBuffer.vertexCount, start + (geometry.drawRange?.count ?? Infinity));
    if (end <= start) continue;
    for (const group of geometry.groups?.length ? geometry.groups : [null]) {
      if (group && Math.min(end, group.start + group.count) <= Math.max(start, group.start)) continue;
      const context = { renderer: renderer ?? null, camera: drawCamera ?? null, object: node, group };
      destination.push({
        ...item,
        ...(group ? { drawRange: { start: group.start, count: group.count } } : {}),
        // All callback draws must bypass batching, including shadow-only hooks.
        onBeforeRender: () => node.onBeforeRender?.(context.renderer, node, { ...context, pass: "color" }),
        ...(node.onAfterRender ? { onAfterRender: () => node.onAfterRender?.(context.renderer, node, { ...context, pass: "color" }) } : {}),
        ...(node.onBeforeShadow ? { onBeforeShadow: () => node.onBeforeShadow?.(context.renderer, node, { ...context, pass: "shadow" }) } : {}),
        ...(node.onAfterShadow ? { onAfterShadow: () => node.onAfterShadow?.(context.renderer, node, { ...context, pass: "shadow" }) } : {})
      });
    }
  }
  return items;
}
/** Travel direction of the first shadow-casting directional light (02-S5). */
function shadowSunTravel(lights: readonly CollectedLight[]): readonly [number, number, number] | undefined {
  const sun = lights.find((light) => light.kind === "directional" && light.castsShadow);
  return sun ? [sun.direction[0], sun.direction[1], sun.direction[2]] : undefined;
}
export function createRenderCollectionDiagnostics(): RenderCollectionDiagnostics {
  return {
    submittedObjects: 0,
    visibleObjects: 0,
    culledObjects: 0,
    frustumTestedObjects: 0
  };
}
const CAPTURE_NON_BLANK_LUMINANCE_THRESHOLD = 1 / 255;
const CAPTURE_UNDEREXPOSED_LUMINANCE_THRESHOLD = 5 / 255;
const CAPTURE_OVEREXPOSED_LUMINANCE_THRESHOLD = 250 / 255;
const CAPTURE_CLIPPED_CHANNEL_THRESHOLD = 254;
function createRendererFrameCaptureMetadata(
  device: RenderDevice,
  width: number,
  height: number,
  pixels: Uint8Array,
  diagnostics: RenderDeviceDiagnostics
): RendererFrameCaptureMetadata {
  const pixelDigest = createRendererFramePixelDigest(pixels);
  return {
    capturedAt: new Date().toISOString(),
    renderSize: {
      width,
      height,
      pixelCount: width * height,
      byteLength: pixels.byteLength,
      aspectRatio: roundCaptureMetric(height > 0 ? width / height : 0)
    },
    pixelHash: pixelDigest.value,
    pixelDigest,
    pixelStats: createRendererFramePixelStats(pixels, width, height),
    diagnosticsSummary: createRendererFrameDiagnosticsSummary(device, diagnostics)
  };
}
function createRendererFramePixelDigest(pixels: Uint8Array): RendererFrameCapturePixelDigest {
  return {
    algorithm: "sha256",
    encoding: "hex",
    source: "rgba8",
    value: sha256Hex(pixels),
    byteLength: pixels.byteLength
  };
}
function createRendererFramePixelStats(pixels: Uint8Array, width: number, height: number): RendererFrameCapturePixelStats {
  const totalPixels = Math.max(0, width * height);
  const divisor = totalPixels > 0 ? totalPixels : 1;
  let opaquePixels = 0;
  let transparentPixels = 0;
  let nonBlankPixels = 0;
  let underexposedPixels = 0;
  let overexposedPixels = 0;
  let clippedChannelPixels = 0;
  let luminanceSum = 0;
  let alphaSum = 0;
  let redSum = 0;
  let greenSum = 0;
  let blueSum = 0;
  let minLuminance = totalPixels > 0 ? Number.POSITIVE_INFINITY : 0;
  let maxLuminance = 0;

  for (let pixel = 0; pixel < totalPixels; pixel += 1) {
    const offset = pixel * 4;
    const red = pixels[offset] ?? 0;
    const green = pixels[offset + 1] ?? 0;
    const blue = pixels[offset + 2] ?? 0;
    const alpha = pixels[offset + 3] ?? 0;
    const luminance = ((0.2126 * red) + (0.7152 * green) + (0.0722 * blue)) / 255;

    redSum += red;
    greenSum += green;
    blueSum += blue;
    alphaSum += alpha;
    luminanceSum += luminance;
    minLuminance = Math.min(minLuminance, luminance);
    maxLuminance = Math.max(maxLuminance, luminance);

    if (alpha === 255) opaquePixels += 1;
    if (alpha === 0) transparentPixels += 1;
    if (alpha > 0 && luminance > CAPTURE_NON_BLANK_LUMINANCE_THRESHOLD) nonBlankPixels += 1;
    if (alpha > 0 && luminance <= CAPTURE_UNDEREXPOSED_LUMINANCE_THRESHOLD) underexposedPixels += 1;
    if (alpha > 0 && luminance >= CAPTURE_OVEREXPOSED_LUMINANCE_THRESHOLD) overexposedPixels += 1;
    if (
      alpha > 0 &&
      (red >= CAPTURE_CLIPPED_CHANNEL_THRESHOLD ||
        green >= CAPTURE_CLIPPED_CHANNEL_THRESHOLD ||
        blue >= CAPTURE_CLIPPED_CHANNEL_THRESHOLD)
    ) {
      clippedChannelPixels += 1;
    }
  }

  return {
    totalPixels,
    opaquePixels,
    opaqueRatio: captureRatio(opaquePixels, totalPixels),
    transparentPixels,
    transparentRatio: captureRatio(transparentPixels, totalPixels),
    nonBlankPixels,
    nonBlankRatio: captureRatio(nonBlankPixels, totalPixels),
    underexposedPixels,
    underexposedRatio: captureRatio(underexposedPixels, totalPixels),
    overexposedPixels,
    overexposedRatio: captureRatio(overexposedPixels, totalPixels),
    clippedChannelPixels,
    clippedChannelRatio: captureRatio(clippedChannelPixels, totalPixels),
    averageLuminance: roundCaptureMetric(luminanceSum / divisor),
    minLuminance: roundCaptureMetric(minLuminance),
    maxLuminance: roundCaptureMetric(maxLuminance),
    averageAlpha: roundCaptureMetric((alphaSum / divisor) / 255),
    averageRgb: [
      roundCaptureMetric((redSum / divisor) / 255),
      roundCaptureMetric((greenSum / divisor) / 255),
      roundCaptureMetric((blueSum / divisor) / 255)
    ],
    thresholds: {
      nonBlankLuminance: roundCaptureMetric(CAPTURE_NON_BLANK_LUMINANCE_THRESHOLD),
      underexposedLuminance: roundCaptureMetric(CAPTURE_UNDEREXPOSED_LUMINANCE_THRESHOLD),
      overexposedLuminance: roundCaptureMetric(CAPTURE_OVEREXPOSED_LUMINANCE_THRESHOLD),
      clippedChannel: roundCaptureMetric(CAPTURE_CLIPPED_CHANNEL_THRESHOLD / 255)
    }
  };
}
function createRendererFrameDiagnosticsSummary(device: RenderDevice, diagnostics: RenderDeviceDiagnostics): RendererFrameCaptureDiagnosticsSummary {
  const resources = {
    buffers: diagnostics.buffers,
    shaders: diagnostics.shaders,
    ...(diagnostics.renderTargets !== undefined ? { renderTargets: diagnostics.renderTargets } : {}),
    ...(diagnostics.textures !== undefined ? { textures: diagnostics.textures } : {})
  };
  const memoryBytes = {
    ...(diagnostics.bufferBytes !== undefined ? { buffers: diagnostics.bufferBytes } : {}),
    ...(diagnostics.textureBytes !== undefined ? { textures: diagnostics.textureBytes } : {}),
    ...(diagnostics.approximateGpuMemoryBytes !== undefined ? { approximateGpu: diagnostics.approximateGpuMemoryBytes } : {})
  };
  const scene = {
    ...(diagnostics.submittedObjects !== undefined ? { submittedObjects: diagnostics.submittedObjects } : {}),
    ...(diagnostics.visibleObjects !== undefined ? { visibleObjects: diagnostics.visibleObjects } : {}),
    ...(diagnostics.culledObjects !== undefined ? { culledObjects: diagnostics.culledObjects } : {}),
    ...(diagnostics.frustumTestedObjects !== undefined ? { frustumTestedObjects: diagnostics.frustumTestedObjects } : {})
  };
  const postprocess = {
    ...(diagnostics.postprocessPasses !== undefined ? { passes: diagnostics.postprocessPasses } : {}),
    ...(diagnostics.postprocessPassNames !== undefined ? { passNames: diagnostics.postprocessPassNames } : {}),
    ...(diagnostics.postprocessTargetFormat !== undefined ? { targetFormat: diagnostics.postprocessTargetFormat } : {}),
    ...(diagnostics.postprocessRenderTargets !== undefined ? { renderTargets: diagnostics.postprocessRenderTargets } : {}),
    ...(diagnostics.postprocessTextures !== undefined ? { textures: diagnostics.postprocessTextures } : {}),
    ...(diagnostics.postprocessTargetWidth !== undefined ? { targetWidth: diagnostics.postprocessTargetWidth } : {}),
    ...(diagnostics.postprocessTargetHeight !== undefined ? { targetHeight: diagnostics.postprocessTargetHeight } : {})
  };

  return {
    backend: device.kind,
    renderer: device.info.renderer,
    vendor: device.info.vendor,
    capabilities: device.info.capabilities ?? [],
    limitations: device.info.limitations ?? [],
    drawCalls: diagnostics.drawCalls,
    resources,
    ...(Object.keys(memoryBytes).length > 0 ? { memoryBytes } : {}),
    ...(Object.keys(scene).length > 0 ? { scene } : {}),
    ...(Object.keys(postprocess).length > 0 ? { postprocess } : {}),
    contextLost: diagnostics.contextLost,
    lastError: diagnostics.lastError
  };
}
function captureRatio(count: number, total: number): number {
  return roundCaptureMetric(total > 0 ? count / total : 0);
}
function roundCaptureMetric(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000000) / 1000000;
}
const SHA256_INITIAL_HASH = [
  0x6a09e667,
  0xbb67ae85,
  0x3c6ef372,
  0xa54ff53a,
  0x510e527f,
  0x9b05688c,
  0x1f83d9ab,
  0x5be0cd19
] as const;
const SHA256_ROUND_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
] as const;
function sha256Hex(bytes: Uint8Array): string {
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const bitLengthHigh = Math.floor(bytes.length / 0x20000000);
  const bitLengthLow = (bytes.length % 0x20000000) * 8;
  const hash: number[] = [...SHA256_INITIAL_HASH];
  const words = new Uint32Array(64);

  for (let block = 0; block < paddedLength; block += 64) {
    for (let index = 0; index < 16; index += 1) {
      const offset = block + index * 4;
      words[index] = (
        (sha256PaddedByte(bytes, offset, paddedLength, bitLengthHigh, bitLengthLow) << 24) |
        (sha256PaddedByte(bytes, offset + 1, paddedLength, bitLengthHigh, bitLengthLow) << 16) |
        (sha256PaddedByte(bytes, offset + 2, paddedLength, bitLengthHigh, bitLengthLow) << 8) |
        sha256PaddedByte(bytes, offset + 3, paddedLength, bitLengthHigh, bitLengthLow)
      ) >>> 0;
    }

    for (let index = 16; index < 64; index += 1) {
      const first = words[index - 15]!;
      const second = words[index - 2]!;
      const sigma0 = rightRotate32(first, 7) ^ rightRotate32(first, 18) ^ (first >>> 3);
      const sigma1 = rightRotate32(second, 17) ^ rightRotate32(second, 19) ^ (second >>> 10);
      words[index] = (words[index - 16]! + sigma0 + words[index - 7]! + sigma1) >>> 0;
    }

    let a = hash[0]!;
    let b = hash[1]!;
    let c = hash[2]!;
    let d = hash[3]!;
    let e = hash[4]!;
    let f = hash[5]!;
    let g = hash[6]!;
    let h = hash[7]!;

    for (let index = 0; index < 64; index += 1) {
      const sigma1 = rightRotate32(e, 6) ^ rightRotate32(e, 11) ^ rightRotate32(e, 25);
      const choice = (e & f) ^ (~e & g);
      const temp1 = (h + sigma1 + choice + SHA256_ROUND_CONSTANTS[index]! + words[index]!) >>> 0;
      const sigma0 = rightRotate32(a, 2) ^ rightRotate32(a, 13) ^ rightRotate32(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (sigma0 + majority) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0]! + a) >>> 0;
    hash[1] = (hash[1]! + b) >>> 0;
    hash[2] = (hash[2]! + c) >>> 0;
    hash[3] = (hash[3]! + d) >>> 0;
    hash[4] = (hash[4]! + e) >>> 0;
    hash[5] = (hash[5]! + f) >>> 0;
    hash[6] = (hash[6]! + g) >>> 0;
    hash[7] = (hash[7]! + h) >>> 0;
  }

  return hash.map((word) => word.toString(16).padStart(8, "0")).join("");
}
function sha256PaddedByte(bytes: Uint8Array, index: number, paddedLength: number, bitLengthHigh: number, bitLengthLow: number): number {
  if (index < bytes.length) return bytes[index]!;
  if (index === bytes.length) return 0x80;
  const lengthOffset = index - (paddedLength - 8);
  if (lengthOffset < 0) return 0;
  if (lengthOffset < 4) return (bitLengthHigh >>> ((3 - lengthOffset) * 8)) & 0xff;
  return (bitLengthLow >>> ((7 - lengthOffset) * 8)) & 0xff;
}
function rightRotate32(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}
function withPendingProgramDraws(diagnostics: RenderDeviceDiagnostics, frame?: PendingAuthoredFrame): RenderDeviceDiagnostics {
  const report = frame?.pendingProgramDraws;
  return report ? { ...diagnostics, pendingProgramDraws: { ...report, draws: report.draws.slice() } } : diagnostics;
}
function withRendererFrameDiagnostics(
  diagnostics: RenderDeviceDiagnostics,
  collection: RenderCollectionDiagnostics,
  postprocess?: RendererPostprocessDiagnostics
): RenderDeviceDiagnostics {
  return {
    ...diagnostics,
    submittedObjects: collection.submittedObjects,
    visibleObjects: collection.visibleObjects,
    culledObjects: collection.culledObjects,
    frustumTestedObjects: collection.frustumTestedObjects,
    ...(postprocess ?? {})
  };
}
/** Only a plain, compiler-owned disabled shadow record changes the prior guard. */
function compilerFrameShadowDisabled(source: RenderSource | Iterable<RenderItem> | Scene, shadow: RendererShadowOptions): boolean {
  try {
    if (typeof source !== "object" || source === null || !staticBatchFrameItems.has(source as RenderSource)
      || Object.getPrototypeOf(shadow) !== Object.prototype) return false;
    const enabled = Object.getOwnPropertyDescriptor(shadow, "enabled");
    return !!enabled && "value" in enabled && enabled.value === false;
  } catch { return false; }
}

/** Explicit arrays and compiler-owned materialized frame collectors may opt in. */
function staticUnlitPairSourceItems(source: RenderSource | Iterable<RenderItem> | Scene): readonly RenderItem[] | undefined {
  try {
    if (typeof source !== "object" || source === null || Object.getPrototypeOf(source) !== Object.prototype) return undefined;
    const frame = staticBatchFrameItems.get(source as RenderSource);
    const descriptors = Object.getOwnPropertyDescriptors(source);
    for (const key of Reflect.ownKeys(descriptors)) {
      const descriptor = Reflect.get(descriptors, key) as PropertyDescriptor;
      if (typeof key !== "string" || !("value" in descriptor)) return undefined;
      if (typeof descriptor.value === "function" && !(key === "collectRenderItems" && frame?.collect === descriptor.value)) return undefined;
    }
    const collector = descriptors.collectRenderItems?.value;
    const items: unknown = frame && collector === frame.collect && descriptors.renderItems?.value == null
      ? frame.items : descriptors.renderItems?.value;
    if (descriptors.staticBatching?.value !== true || descriptors.scene?.value != null
      || (collector != null && (!frame || collector !== frame.collect || descriptors.renderItems?.value != null)) || descriptors.staticMeshConsolidation?.value
      || !Array.isArray(items) || Object.getPrototypeOf(items) !== Array.prototype
      || Object.getOwnPropertyDescriptor(items, Symbol.iterator)) return undefined;
    return items as readonly RenderItem[];
  } catch { return undefined; }
}

const EMPTY_VIEW_ATTACHMENTS: readonly ViewAttachment[] = Object.freeze([]);
const EMPTY_RENDER_ITEMS: readonly RenderItem[] = Object.freeze([]);
const IDENTITY_MAT4_F32 = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]);

function snapshotRenderItems(items: readonly RenderItem[], snapshot: (item: RenderItem) => RenderItem): readonly RenderItem[] {
  let out: RenderItem[] | undefined;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const next = snapshot(item);
    if (out !== undefined) {
      out[i] = next;
    } else if (next !== item) {
      out = new Array<RenderItem>(items.length);
      for (let j = 0; j < i; j += 1) out[j] = items[j]!;
      out[i] = next;
    }
  }
  return out ?? items;
}

function toMat4Fast(value: Float32Array | readonly number[], field: string, label?: string): Mat4 {
  if (value.length !== 16) {
    throw new RenderDeviceError("Renderer matrix inputs must be finite mat4 values", "RENDERER_MATRIX_CONTRACT", {
      field,
      label,
      scalars: value.length
    });
  }
  const m0 = value[0]!, m1 = value[1]!, m2 = value[2]!, m3 = value[3]!;
  const m4 = value[4]!, m5 = value[5]!, m6 = value[6]!, m7 = value[7]!;
  const m8 = value[8]!, m9 = value[9]!, m10 = value[10]!, m11 = value[11]!;
  const m12 = value[12]!, m13 = value[13]!, m14 = value[14]!, m15 = value[15]!;
  if (
    !Number.isFinite(m0) || !Number.isFinite(m1) || !Number.isFinite(m2) || !Number.isFinite(m3) ||
    !Number.isFinite(m4) || !Number.isFinite(m5) || !Number.isFinite(m6) || !Number.isFinite(m7) ||
    !Number.isFinite(m8) || !Number.isFinite(m9) || !Number.isFinite(m10) || !Number.isFinite(m11) ||
    !Number.isFinite(m12) || !Number.isFinite(m13) || !Number.isFinite(m14) || !Number.isFinite(m15)
  ) {
    throw new RenderDeviceError("Renderer matrix inputs must be finite mat4 values", "RENDERER_MATRIX_CONTRACT", {
      field,
      label,
      scalars: 16
    });
  }
  return [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11, m12, m13, m14, m15];
}

function toMat4Float32(value: Float32Array | readonly number[], field: string, label?: string): Float32Array {
  if (value.length !== 16) {
    throw new RenderDeviceError("Renderer matrix inputs must be finite mat4 values", "RENDERER_MATRIX_CONTRACT", {
      field,
      label,
      scalars: value.length
    });
  }
  const m0 = value[0]!, m1 = value[1]!, m2 = value[2]!, m3 = value[3]!;
  const m4 = value[4]!, m5 = value[5]!, m6 = value[6]!, m7 = value[7]!;
  const m8 = value[8]!, m9 = value[9]!, m10 = value[10]!, m11 = value[11]!;
  const m12 = value[12]!, m13 = value[13]!, m14 = value[14]!, m15 = value[15]!;
  if (
    !Number.isFinite(m0) || !Number.isFinite(m1) || !Number.isFinite(m2) || !Number.isFinite(m3) ||
    !Number.isFinite(m4) || !Number.isFinite(m5) || !Number.isFinite(m6) || !Number.isFinite(m7) ||
    !Number.isFinite(m8) || !Number.isFinite(m9) || !Number.isFinite(m10) || !Number.isFinite(m11) ||
    !Number.isFinite(m12) || !Number.isFinite(m13) || !Number.isFinite(m14) || !Number.isFinite(m15)
  ) {
    throw new RenderDeviceError("Renderer matrix inputs must be finite mat4 values", "RENDERER_MATRIX_CONTRACT", {
      field,
      label,
      scalars: 16
    });
  }
  const out = new Float32Array(16);
  out[0] = m0; out[1] = m1; out[2] = m2; out[3] = m3;
  out[4] = m4; out[5] = m5; out[6] = m6; out[7] = m7;
  out[8] = m8; out[9] = m9; out[10] = m10; out[11] = m11;
  out[12] = m12; out[13] = m13; out[14] = m14; out[15] = m15;
  return out;
}

function multiplyMat4ToFloat32(a: Float32Array | readonly number[], b: Float32Array | readonly number[]): Float32Array {
  const a0 = a[0]!, a1 = a[1]!, a2 = a[2]!, a3 = a[3]!;
  const a4 = a[4]!, a5 = a[5]!, a6 = a[6]!, a7 = a[7]!;
  const a8 = a[8]!, a9 = a[9]!, a10 = a[10]!, a11 = a[11]!;
  const a12 = a[12]!, a13 = a[13]!, a14 = a[14]!, a15 = a[15]!;
  const b0 = b[0]!, b1 = b[1]!, b2 = b[2]!, b3 = b[3]!;
  const b4 = b[4]!, b5 = b[5]!, b6 = b[6]!, b7 = b[7]!;
  const b8 = b[8]!, b9 = b[9]!, b10 = b[10]!, b11 = b[11]!;
  const b12 = b[12]!, b13 = b[13]!, b14 = b[14]!, b15 = b[15]!;
  const out = new Float32Array(16);
  out[0] = a0 * b0 + a4 * b1 + a8 * b2 + a12 * b3;
  out[1] = a1 * b0 + a5 * b1 + a9 * b2 + a13 * b3;
  out[2] = a2 * b0 + a6 * b1 + a10 * b2 + a14 * b3;
  out[3] = a3 * b0 + a7 * b1 + a11 * b2 + a15 * b3;
  out[4] = a0 * b4 + a4 * b5 + a8 * b6 + a12 * b7;
  out[5] = a1 * b4 + a5 * b5 + a9 * b6 + a13 * b7;
  out[6] = a2 * b4 + a6 * b5 + a10 * b6 + a14 * b7;
  out[7] = a3 * b4 + a7 * b5 + a11 * b6 + a15 * b7;
  out[8] = a0 * b8 + a4 * b9 + a8 * b10 + a12 * b11;
  out[9] = a1 * b8 + a5 * b9 + a9 * b10 + a13 * b11;
  out[10] = a2 * b8 + a6 * b9 + a10 * b10 + a14 * b11;
  out[11] = a3 * b8 + a7 * b9 + a11 * b10 + a15 * b11;
  out[12] = a0 * b12 + a4 * b13 + a8 * b14 + a12 * b15;
  out[13] = a1 * b12 + a5 * b13 + a9 * b14 + a13 * b15;
  out[14] = a2 * b12 + a6 * b13 + a10 * b14 + a14 * b15;
  out[15] = a3 * b12 + a7 * b13 + a11 * b14 + a15 * b15;
  return out;
}

function normalMatrixFromModelFloat32(m: Float32Array): Float32Array {
  if (m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1) {
    const a = m[0]!, b = m[1]!, c = m[2]!;
    const d = m[4]!, e = m[5]!, f = m[6]!;
    const g = m[8]!, h = m[9]!, i = m[10]!;
    const c00 = e * i - f * h;
    const c10 = f * g - d * i;
    const c20 = d * h - e * g;
    const det = a * c00 + b * c10 + c * c20;
    if (Number.isFinite(det) && Math.abs(det) > 1e-12) {
      const s = (det < -1e-8 ? -1 : 1) / det;
      const out = new Float32Array(16);
      out[0] = c00 * s + 0;
      out[1] = c10 * s + 0;
      out[2] = c20 * s + 0;
      out[4] = (c * h - b * i) * s + 0;
      out[5] = (a * i - c * g) * s + 0;
      out[6] = (b * g - a * h) * s + 0;
      out[8] = (b * f - c * e) * s + 0;
      out[9] = (c * d - a * f) * s + 0;
      out[10] = (a * e - b * d) * s + 0;
      out[15] = 1;
      return out;
    }
  }
  const fallback = normalMatrixFromModel(toMat4Fast(m, "modelMatrix"));
  const out = new Float32Array(16);
  for (let idx = 0; idx < 16; idx += 1) out[idx] = fallback[idx]!;
  return out;
}

function applyViewProjection(items: readonly RenderItem[], cameraViewProjection?: Mat4): readonly RenderItem[] {
  const hasCameraViewProjection = cameraViewProjection !== undefined;
  const viewProjection = cameraViewProjection ?? IDENTITY_MAT4_F32;
  const project = (item: RenderItem): RenderItem => {
    const modelMatrix = item.modelMatrix !== undefined
      ? toMat4Float32(item.modelMatrix, "modelMatrix", item.label)
      : IDENTITY_MAT4_F32;
    const explicitModelViewProjection = item.modelViewProjectionMatrix
      ? toMat4Float32(item.modelViewProjectionMatrix, "modelViewProjectionMatrix", item.label)
      : undefined;
    const fields = {
      ...item,
      temporalObjectKey: (item as TemporalRenderItem).temporalObjectKey ?? item,
      modelMatrix,
      normalMatrix: item.normalMatrix
        ? toMat4Float32(item.normalMatrix, "normalMatrix", item.label)
        : normalMatrixFromModelFloat32(modelMatrix),
      modelViewProjectionMatrix: hasCameraViewProjection || !explicitModelViewProjection
        ? (modelMatrix === IDENTITY_MAT4_F32 && hasCameraViewProjection
            ? toMat4Float32(viewProjection, "viewProjectionMatrix", item.label)
            : multiplyMat4ToFloat32(viewProjection, modelMatrix))
        : explicitModelViewProjection
    };
    const projected = isEnginePackedBatchItem(item) ? createEnginePackedBatchItem(fields)
      : isEngineBatchInstanceItem(item) ? createEngineBatchInstanceItem(fields) : fields;
    // A packed carrier's fallback member is projected first. Preserve the
    // same projected identity in both provenance maps rather than pairing a
    // projected carrier with its original, unprojected logical item.
    const packet = packedLoopMemberFor(item);
    let projectedLogical: RenderItem | undefined;
    transferBatchMembers(item, projected, member => {
      const result = project(member);
      if (packet?.logicalItem === member) projectedLogical = result;
      return result;
    });
    transferPackedLoopMember(item, projected, projectedLogical);
    return projected;
  };
  const out = new Array<RenderItem>(items.length);
  for (let i = 0; i < items.length; i += 1) out[i] = project(items[i]!);
  return out;
}
function createAutoFrameCamera(
  source: RenderSource | Iterable<RenderItem> | Scene,
  items: readonly RenderItem[],
  width: number,
  height: number
): { readonly viewProjectionMatrix: Mat4; readonly viewMatrix: Mat4; readonly projectionMatrix: Mat4; readonly cameraPosition: readonly [number, number, number]; readonly projectionMetadata: FrameProjectionMetadata } | undefined {
  const bounds = collectCameraFrameBounds(source) ?? collectRenderItemBounds(items);
  if (!bounds || bounds.isEmpty()) {
    return undefined;
  }
  const frameOptions = {
    ...DEFAULT_RENDERER_AUTO_FRAME_OPTIONS,
    ...collectCameraFrameOptions(source)
  };
  const frame = collectCameraProjection(source) === "orthographic"
    ? computeOrthographicCameraFrame(bounds, { width, height }, frameOptions)
    : computePerspectiveCameraFrame(bounds, { width, height }, frameOptions);
  return {
    viewProjectionMatrix: frame.viewProjectionMatrix,
    viewMatrix: frame.viewMatrix,
    projectionMatrix: frame.projectionMatrix,
    cameraPosition: frame.cameraPosition,
    projectionMetadata: { kind: collectCameraProjection(source), near: frame.near, far: frame.far, mode: "standard", clipRange: "minus-one-to-one" }
  };
}
function collectRenderItemBounds(items: readonly RenderItem[]): SceneBounds3 | undefined {
  return collectItemBounds(items, true);
}
function collectCameraFrameOptions(source: RenderSource | Iterable<RenderItem> | Scene): RendererCameraFrameOptions {
  if (source instanceof Scene || isIterable(source) || !source.cameraFrameOptions) return {};
  return source.cameraFrameOptions;
}
function collectCameraProjection(source: RenderSource | Iterable<RenderItem> | Scene): RendererCameraProjection {
  if (source instanceof Scene || isIterable(source)) return "perspective";
  return source.cameraProjection ?? "perspective";
}
function collectCameraFrameBounds(source: RenderSource | Iterable<RenderItem> | Scene): SceneBounds3 | undefined {
  if (source instanceof Scene || isIterable(source) || !source.cameraFrameBounds) return undefined;
  const bounds = source.cameraFrameBounds;
  const min = bounds.min;
  const max = bounds.max;
  const values = [...min, ...max];
  if (values.length !== 6 || values.some((value) => !Number.isFinite(value))) {
    throw new RenderDeviceError("RenderSource cameraFrameBounds must contain finite min/max vectors.", "CAMERA_FRAME_BOUNDS_INVALID", {
      min: [...min],
      max: [...max]
    });
  }
  if (max[0] < min[0] || max[1] < min[1] || max[2] < min[2]) {
    throw new RenderDeviceError("RenderSource cameraFrameBounds max must be greater than or equal to min.", "CAMERA_FRAME_BOUNDS_INVALID", {
      min: [...min],
      max: [...max]
    });
  }
  return new SceneBounds3([min[0], min[1], min[2]], [max[0], max[1], max[2]]);
}
type PreparedViewCamera = {
  readonly resolved: ReturnType<typeof resolveCamera>;
  readonly cullingFrustum?: Frustum;
};

/**
 * Authored array/stereo views carry matrices rather than a scene Camera.
 * Derive a frustum only for view-based scene culling; non-view matrix cameras
 * and explicit-item sources retain their existing fallback/opt-in behavior.
 */
function matrixViewSceneFrustum(
  source: RenderSource | Iterable<RenderItem> | Scene,
  resolved: ReturnType<typeof resolveCamera>
): Frustum | undefined {
  if (!resolved || resolved.camera || !sceneFromSource(source)) return undefined;
  if (!(source instanceof Scene) && !isIterable(source) && source.frustumCulling === false) return undefined;
  const metadata = resolved.projectionMetadata;
  const convention = resolved.depthConvention;
  try {
    const frustum = Frustum.setFromProjectionMatrix(
      toMathMat4(resolved.viewProjectionMatrix),
      (metadata?.clipRange ?? convention?.clipRange ?? "minus-one-to-one") === "zero-to-one" ? "webgpu" : "webgl",
      (metadata?.mode ?? convention?.mode ?? "standard") === "reversed",
      metadata?.far === Infinity
    );
    // A custom finite matrix can still overflow or collapse a clip plane.
    // Keep the previous unculled scene fallback rather than discard geometry.
    return frustum.activePlanes.every(({ normal, constant }) =>
      Number.isFinite(normal.x) && Number.isFinite(normal.y) && Number.isFinite(normal.z) &&
      (normal.x !== 0 || normal.y !== 0 || normal.z !== 0) && Number.isFinite(constant))
      ? frustum : undefined;
  } catch (error) {
    // Frustum extraction rejects zero-normal planes. Other failures still propagate.
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/**
 * A scene camera can be shared by views and updated for the next viewport
 * before the previous one draws. Preserve its concrete camera shape for the
 * shadow paths, but detach the matrices, frustum and world transform they use.
 */
function snapshotResolvedViewCamera(resolved: ReturnType<typeof resolveCamera>): ReturnType<typeof resolveCamera> {
  const camera = resolved?.camera;
  if (!resolved || !camera) return resolved;
  const value = (entry: unknown): PropertyDescriptor => ({ value: entry, writable: true, configurable: true, enumerable: true });
  const descriptors: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(camera);
  const transform = new TransformNode();
  transform.setLocalMatrix(toMat4(camera.transform.worldMatrix, "cameraWorldMatrix"), { decompose: false, matrixAutoUpdate: false });
  transform.updateWorld(undefined, true);
  descriptors.transform = value(transform);
  descriptors.frustum = value(camera.frustum.clone());
  descriptors.viewProjectionMatrix = value(resolved.viewProjectionMatrix);
  if (resolved.viewMatrix) descriptors.viewMatrix = value(resolved.viewMatrix);
  if (resolved.projectionMatrix) descriptors.projectionMatrix = value(resolved.projectionMatrix);
  if (resolved.projectionMatrixInverse) descriptors.projectionMatrixInverse = value(resolved.projectionMatrixInverse);
  if (resolved.projectionMetadata) descriptors.projectionMetadata = value(resolved.projectionMetadata);
  if (resolved.layerMask !== undefined) descriptors.layerMask = value(resolved.layerMask);
  if (camera instanceof PerspectiveCamera) {
    descriptors.near = value(camera.near);
    descriptors.far = value(camera.far);
    descriptors.aspect = value(camera.aspect);
    descriptors.fovYRadians = value(camera.fovYRadians);
  }
  return { ...resolved, camera: Object.create(Object.getPrototypeOf(camera), descriptors) as Camera };
}

function resolveCamera(
  source: RenderSource | Iterable<RenderItem> | Scene,
  camera?: CameraLike,
  viewport?: { readonly width: number; readonly height: number },
  options: { readonly allowSceneCamera?: boolean } = {}
): { readonly viewProjectionMatrix: Mat4; readonly viewMatrix?: Mat4; readonly projectionMatrix?: Mat4; readonly projectionMatrixInverse?: Mat4; readonly projectionMetadata?: FrameProjectionMetadata; readonly depthConvention?: DepthConvention; readonly shaderViewMatrix?: Mat4; readonly shaderProjectionMatrix?: Mat4; readonly camera?: Camera; readonly cameraPosition?: readonly [number, number, number]; readonly layerMask?: number } | undefined {
  const resolved = camera ?? (options.allowSceneCamera === false ? undefined : resolveSceneCamera(source));
  if (!resolved) {
    return undefined;
  }
  const resize = maybeCameraResize(resolved);
  if (viewport && resize) {
    resize(viewport.width, viewport.height);
  }
  resolved.updateCameraMatrices?.();
  // Matrix updates may replace or mutate every camera field. Capture the
  // convention, inverse and layer together with the matrices they describe.
  const resolvedLayerMask = typeof resolved.layerMask === "number" ? { layerMask: resolved.layerMask } : {};
  const cameraMetadata = resolved as CameraLike;
  const projectionMetadata = cameraMetadata.projectionMetadata;
  const projectionMatrixInverse = cameraMetadata.projectionMatrixInverse;
  const depthConvention = cameraMetadata.depthConvention;
  const metadata = {
    ...(projectionMetadata ? { projectionMetadata: { ...projectionMetadata } } : {}),
    ...(projectionMatrixInverse ? { projectionMatrixInverse: toMat4Fast(projectionMatrixInverse, "projectionMatrixInverse") } : {}),
    ...(depthConvention ? { depthConvention: { ...depthConvention } } : {})
  };
  if (resolved.viewProjectionMatrix) {
    const viewMatrix = resolved.viewMatrix ? toMat4Fast(resolved.viewMatrix, "viewMatrix") : undefined;
    const { shaderViewMatrix: shaderView, shaderProjectionMatrix: shaderProjection } = resolved as CameraLike;
    return {
      viewProjectionMatrix: toMat4Fast(resolved.viewProjectionMatrix, "viewProjectionMatrix"),
      ...resolvedLayerMask,
      ...metadata,
      ...(viewMatrix ? { viewMatrix } : {}),
      ...(shaderView ? { shaderViewMatrix: toMat4Fast(shaderView, "shaderViewMatrix") } : {}),
      ...(shaderProjection ? { shaderProjectionMatrix: toMat4Fast(shaderProjection, "shaderProjectionMatrix") } : {}),
      // threejs-parity SH-02: custom-shader `u_projectionMatrix` source.
      ...(resolved.projectionMatrix ? { projectionMatrix: toMat4Fast(resolved.projectionMatrix, "projectionMatrix") } : {}),
      ...(resolved instanceof Camera
        ? { camera: resolved, cameraPosition: cameraWorldPosition(resolved) }
        : viewMatrix
          ? { cameraPosition: cameraPositionFromViewMatrix(viewMatrix) }
          : {})
    };
  }
  if (resolved.projectionMatrix && resolved.viewMatrix) {
    const viewMatrix = toMat4Fast(resolved.viewMatrix, "viewMatrix");
    const projectionMatrix = toMat4Fast(resolved.projectionMatrix, "projectionMatrix");
    return {
      viewProjectionMatrix: multiplyMat4(projectionMatrix, viewMatrix),
      ...resolvedLayerMask,
      ...metadata,
      viewMatrix,
      projectionMatrix,
      ...(resolved instanceof Camera
        ? { camera: resolved, cameraPosition: cameraWorldPosition(resolved) }
        : { cameraPosition: cameraPositionFromViewMatrix(viewMatrix) })
    };
  }
  throw new RenderDeviceError(
    "Renderer camera must expose a viewProjectionMatrix or projectionMatrix plus viewMatrix",
    "CAMERA_VIEW_PROJECTION_MISSING"
  );
}
function hasExplicitAutoFrameCameraPolicy(source: RenderSource | Iterable<RenderItem> | Scene): boolean {
  return !(source instanceof Scene) && !isIterable(source) && source.cameraPolicy === "auto-frame";
}
export function cameraWorldPosition(camera: Camera): readonly [number, number, number] {
  const matrix = camera.transform.worldMatrix;
  return [matrix[12] ?? 0, matrix[13] ?? 0, matrix[14] ?? 0];
}
function cameraPositionFromViewMatrix(viewMatrix: Mat4): readonly [number, number, number] {
  const inverseView = invertMat4(viewMatrix);
  return [inverseView[12] ?? 0, inverseView[13] ?? 0, inverseView[14] ?? 0];
}
function maybeCameraResize(camera: Camera | CameraLike): ((width: number, height: number) => void) | undefined {
  const candidate = (camera as { readonly resize?: unknown }).resize;
  return typeof candidate === "function" ? candidate.bind(camera) as (width: number, height: number) => void : undefined;
}
function resolveSceneCamera(source: RenderSource | Iterable<RenderItem> | Scene): Camera | undefined {
  return sceneFromSource(source)?.collectCameras()[0];
}
/** A render item without its submitted normal and MVP matrices, which the native adapter recomputes. */
function stripSubmittedMatrices(item: RenderItem): RenderItem {
  const { normalMatrix: _normal, modelViewProjectionMatrix: _mvp, ...rest } = item;
  return rest;
}
function normalMatrixFromModel(modelMatrix: Mat4): Mat4 {
  let matrix: Mat4;
  try {
    matrix = transposeMat4(invertMat4(modelMatrix));
  } catch {
    matrix = identityMat4();
  }
  const handedness = hasNegativeHandedness(modelMatrix) ? -1 : 1;
  return [
    matrix[0] * handedness, matrix[1] * handedness, matrix[2] * handedness, 0,
    matrix[4] * handedness, matrix[5] * handedness, matrix[6] * handedness, 0,
    matrix[8] * handedness, matrix[9] * handedness, matrix[10] * handedness, 0,
    0, 0, 0, 1
  ];
}
function hasNegativeHandedness(matrix: Mat4): boolean {
  const determinant =
    matrix[0] * (matrix[5] * matrix[10] - matrix[9] * matrix[6]) -
    matrix[4] * (matrix[1] * matrix[10] - matrix[9] * matrix[2]) +
    matrix[8] * (matrix[1] * matrix[6] - matrix[5] * matrix[2]);
  return Number.isFinite(determinant) && determinant < -1e-8;
}
function transposeMat4(matrix: Mat4): Mat4 {
  return [
    matrix[0], matrix[4], matrix[8], matrix[12],
    matrix[1], matrix[5], matrix[9], matrix[13],
    matrix[2], matrix[6], matrix[10], matrix[14],
    matrix[3], matrix[7], matrix[11], matrix[15]
  ];
}
function lookupRenderResource<T>(lookup: RenderResourceLookup<T>, key: string): T | undefined {
  if (isReadonlyMap(lookup)) {
    return lookup.get(key);
  }
  return lookup[key];
}
function isReadonlyMap<T>(lookup: RenderResourceLookup<T>): lookup is ReadonlyMap<string, T> {
  return typeof (lookup as ReadonlyMap<string, T>).get === "function";
}
/** Check a normal array without consuming a potentially one-shot iterable. */
function isOrdinaryLightArray(value: unknown): value is readonly CollectedLight[] {
  try {
    return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype &&
      !Object.prototype.hasOwnProperty.call(value, Symbol.iterator) &&
      Array.prototype[Symbol.iterator] === Array.prototype.values;
  } catch {
    return false;
  }
}
function collectRenderLights(source: RenderSource | Iterable<RenderItem> | Scene): readonly CollectedLight[] {
  if (source instanceof Scene) {
    return new LightCollector().collect(source);
  }
  if (isIterable(source)) {
    return [];
  }
  if (source.collectedLights !== undefined) {
    return [...source.collectedLights];
  }
  if (source.scene) {
    const collected = new LightCollector().collect(source.scene);
    if (collected.length > 0 || source.environmentLighting === false) {
      return collected;
    }
    return createDefaultRendererDirectLights();
  }
  if (source.environmentLighting !== false && (source.renderItems || source.collectRenderItems)) {
    return createDefaultRendererDirectLights();
  }
  return [];
}
function createDefaultRendererDirectLights(): readonly CollectedLight[] {
  const key = new DirectionalLight("default-renderer-key-light");
  const fill = new DirectionalLight("default-renderer-fill-light");
  const lights = [
    { source: key, ...DEFAULT_RENDERER_DIRECT_LIGHTING.key },
    { source: fill, ...DEFAULT_RENDERER_DIRECT_LIGHTING.fill }
  ] as const;
  return lights.map((light) => {
    light.source.color = [...light.color] as [number, number, number];
    light.source.intensity = light.intensity;
    return {
      kind: "directional" as const,
      color: [...light.color] as [number, number, number],
      intensity: light.intensity,
      position: [0, 0, 0] as [number, number, number],
      direction: normalizeDefaultLightDirection(light.direction),
      right: [1, 0, 0] as [number, number, number],
      up: [0, 1, 0] as [number, number, number],
      range: 0,
      width: 0,
      height: 0,
      spotAngle: 0,
      penumbra: 0,
      castsShadow: false,
      layerMask: 0xffffffff,
      source: light.source
    };
  });
}
function normalizeDefaultLightDirection(direction: readonly [number, number, number]): readonly [number, number, number] {
  const length = Math.hypot(direction[0], direction[1], direction[2]);
  if (length <= 0 || !Number.isFinite(length)) {
    return [0, 0, -1];
  }
  return [direction[0] / length, direction[1] / length, direction[2] / length];
}

/**
 * S5-DEF-02: the noise-free PRD-07 wetness response on native deferred
 * materials. It matches the forward WGSL/GLSL material edit (porosity 1,
 * neutral puddle noise). The G-buffer adds specular antialiasing after this,
 * so curved surfaces can differ from forward by that small term.
 */
function deferredWetnessScene(scene: NativeDrawingScene, wetness: WetnessUniformStateLike): NativeDrawingScene {
  return {
    ...scene,
    materials: scene.materials.map((material) => {
      if (material.shading !== "physical" || material.roughness === undefined) return material;
      const [r, g, b, a] = material.baseColor;
      const wet = applyRegisteredNativeWetnessMaterialCpu([r, g, b], Math.min(1, Math.max(0.0525, material.roughness)), wetness);
      return { ...material, baseColor: [wet.albedo[0], wet.albedo[1], wet.albedo[2], a], roughness: wet.roughness };
    })
  };
}

/** Whole-frame GPU results settle frames later; read them from the live timing snapshot. */
function withWholeFrameGpu(inspection: RendererFrameInspection, timing: InspectionGpuTimingSnapshot | null): RendererFrameInspection {
  const { gpuTimeReason: _previous, ...rest } = inspection;
  const gpuTimeMs = timing?.wholeFrameGpuTimeMs ?? null;
  const reason = gpuTimeMs === null ? timing?.wholeFrameGpuReason ?? "GPU frame timing unavailable" : undefined;
  return { ...rest, gpuTimeMs, ...(reason ? { gpuTimeReason: reason } : {}), gpuViewTiming: timing };
}

function inspectionNow(): number | null {
  try {
    const value = typeof performance !== "undefined" ? performance.now() : Date.now();
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

interface WarmupVertexFormatInfo {
  readonly mask: string;
  readonly has: (name: string) => boolean;
}

const warmupVertexFormatMemo = new WeakMap<object, WarmupVertexFormatInfo>();
const WARMUP_MASK_ATTRS = ["a_uv", "a_uv1", "a_uv2", "a_uv3", "a_color", "a_joints", "a_weights", "a_joints1", "a_weights1"] as const;

function warmupVertexFormatInfo(format: RenderItem["geometry"]["vertexBuffer"]["format"]): WarmupVertexFormatInfo {
  let info = warmupVertexFormatMemo.get(format);
  if (!info) {
    const names = new Set<string>();
    for (let i = 0; i < format.attributes.length; i += 1) {
      const a = format.attributes[i]!;
      names.add(a.semantic);
      if (a.shaderName) names.add(a.shaderName);
    }
    let mask = "";
    for (let i = 0; i < WARMUP_MASK_ATTRS.length; i += 1) {
      mask += names.has(WARMUP_MASK_ATTRS[i]!) ? "1" : "0";
    }
    // Packed UV sets 4..7 change the generated attribute types, so they belong to the format mask.
    for (let set = 4; set < 8; set += 1) mask += vertexFormatHasUvSet(format, set) ? "1" : "0";
    info = { mask, has: (name: string) => { const packed = packedUvSetFromShaderName(name); return packed !== undefined ? vertexFormatHasUvSet(format, packed) : names.has(name); } };
    warmupVertexFormatMemo.set(format, info);
  }
  return info;
}

function canonicalWarmupFeaturesKey(features: Readonly<Record<string, unknown>>): string {
  const keys = Object.keys(features);
  const len = keys.length;
  if (len === 0) return "";
  if (len === 1) {
    const k = keys[0]!;
    return `${k}:${String(features[k])}`;
  }
  keys.sort();
  let out = "";
  for (let i = 0; i < len; i += 1) {
    const k = keys[i]!;
    if (i > 0) out += "|";
    out += `${k}:${String(features[k])}`;
  }
  return out;
}

/** Draw-call counter for per-stage traces: the WebGL2 device reads its counter directly instead of assembling full diagnostics. */
function deviceDrawCalls(device: RenderDevice): number {
  const counted = device as RenderDevice & { readonly drawCallCount?: () => number };
  return typeof counted.drawCallCount === "function" ? counted.drawCallCount() : device.getDiagnostics().drawCalls;
}

/**
 * Registered hook (not an export, so the emitted declarations are unchanged): the
 * engine's backend selection reads the WebGPU native depth-of-field gap through
 * this symbol before any WebGPU context is taken on the canvas.
 */
Object.defineProperty(Renderer, Symbol.for("@aura3d/rendering/is-webgl2-device/v1"), { value: isWebGL2Device });
Object.defineProperty(Renderer, Symbol.for("@aura3d/rendering/webgpu-dof-gap/v1"), { value: webgpuNativeDofGap, configurable: true });
// W3: post stages the native WebGPU chain runs over sampleable depth, for the engine pre-mount backend check.
Object.defineProperty(Renderer, Symbol.for("@aura3d/rendering/webgpu-native-depth-stages/v1"), { value: () => webgpuNativeDepthPostStages(), configurable: true });

function needsMaterialGuides(pipeline?: PostPipelineOptions): boolean {
  return Boolean(pipeline?.ssr || (pipeline?.ao as { normalSource?: string } | undefined)?.normalSource === "shading");
}

let missingProbeSkyReported = false;
/** One console error per page: the capture still completes, without its sky. */
function reportMissingProbeSky(): void {
  if (missingProbeSkyReported) return;
  missingProbeSkyReported = true;
  console.error("[aura3d] renderProbeFace({ sky }): the sky pass is not loaded, so this capture has no sky. Await prepareProbeSky() from @aura3d/rendering first.");
}

/**
 * The prd07 sky contributor's after-opaque pass reads the opaque-depth copy for `sky.hillaire({ aerialPerspective })`
 * and for ground cloud shadows (`volumetricClouds` / `world.clouds` with `cloudShadows`, the default), so those
 * frames keep a sampleable forward depth on every route (post or not) instead of reporting "depth-unavailable".
 */
function skyReadsSceneDepth(source: unknown): boolean {
  if (!source || typeof source !== "object") return false;
  const shadows = (spec: unknown): boolean => Boolean(spec && typeof spec === "object" && (spec as { cloudShadows?: unknown }).cloudShadows !== false);
  const world = (source as { readonly "prd07.worldClouds"?: { readonly spec?: unknown } })["prd07.worldClouds"];
  if (world?.spec && shadows(world.spec)) return true;
  const sky = (source as { readonly atmosphere?: { readonly sky?: unknown } }).atmosphere?.sky as
    { readonly model?: unknown; readonly aerialPerspective?: unknown; readonly volumetricClouds?: unknown } | null | undefined;
  if (!sky || sky.model !== "hillaire") return false;
  return sky.aerialPerspective === true || (Boolean(sky.volumetricClouds) && shadows(sky.volumetricClouds));
}

/**
 * The prd07 particle pass draws soft particles (`softDepth` batches: rain, snow, smoke, `effects.softParticles`), which
 * fade against the opaque-depth copy. The engine's frame feed answers before the frame's contributors run, so the route
 * (forward target with a sampleable depth texture) is chosen in time, including `-core` frames with no post chain.
 */
function particlesReadSceneDepth(source: unknown): boolean {
  if (!source || typeof source !== "object" || source instanceof Scene || isIterable(source as never)) return false;
  const vfx = (source as { readonly vfx?: { readonly softDepthRequested?: () => boolean } | null }).vfx;
  if (!vfx || typeof vfx.softDepthRequested !== "function") return false;
  try {
    return vfx.softDepthRequested() === true;
  } catch {
    return false;
  }
}

/** A transparent-phase `material.custom` draw whose fragment stage reads `a3d_scene_depth` (`sceneDepth: true`). */
function itemReadsSceneDepthCopy(item: RenderItem): boolean {
  const material = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
  return material instanceof PortableShaderMaterial && material.readsSceneDepth && drawsAfterSceneDepthCopy(material.renderState);
}

/** A source that did not opt out of post (`postprocess: false`) may take the scene-depth post route. */
function sceneDepthPostRouteAllowed(source: unknown): boolean {
  if (!source || typeof source !== "object" || source instanceof Scene || isIterable(source as never)) return false;
  return (source as { readonly postprocess?: unknown }).postprocess !== false;
}
