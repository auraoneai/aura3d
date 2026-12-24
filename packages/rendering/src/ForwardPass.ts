import { AREA_SHADOW_PCSS_FEATURE } from "./shadows/AreaShadowPcss";
import { AREA_LIGHT_SHAPES_FEATURE, AREA_LIGHT_TEXTURE_FEATURE, AREA_LIGHT_TEXTURE_UNIFORM, areaLightProgramFeatures, boundAreaLightTexture, resolveAreaLightTextures } from "./lighting/AreaLightShapes";
import { lobePackUniform, lobeTexturePackBinding } from "./materials/LobeTexturePack";
import { displacementBounds } from "./materials/displacementBounds";
import { pcssQualityCode } from "./shadows/ContactHardening.js";
import { capturedTransmissionTarget } from "./forward/transmissionTargetStore";
import { applySceneDepthUniforms, drawsAfterSceneDepthCopy } from "./forward/sceneDepthBinding";
import { OUTPUT_HOOK_FEATURE } from "./ShaderTemplateHooks";
import { applyLineNodes } from "./forward/LineNodes";
import { ALPHA_HASH, SOURCE_PREMULTIPLIED, OUTPUT_PREMULTIPLIED, WIDE_GAMUT_COLOR } from "./program/alphaHash";
import { hasWideGamutColor } from "./wideGamutColor";
import { MATERIAL_OUTPUT, materialOutputCode } from "./output/materialOutput";
import { sceneDepthLinearizeUniform, remapDepthCompare, resolveDepthDrawState, type DepthConvention } from "./DepthConvention";
import { isSsrTarget, SSR_GUIDES, submitSsrDraw } from "./post/SsrMaterialGuides";
import { conditionalLineVisible } from "./forward/ConditionalLine";
import { Geometry } from "./Geometry";
import { VertexBuffer } from "./VertexBuffer";
import { IndexBuffer } from "./IndexBuffer";
import { type CollectedLight } from "./LightCollector";
import { LightUniforms, type LocalShadowedLight, type PackedLightsWithSelection, type PackedLightUniforms } from "./LightUniforms";
import { flatUniformValuesEqual, Material, renderStateHasExtendedCommandFields, type RenderState } from "./Material";
import { isFlatUniformValue, MaterialBinding, MaterialBindingError } from "./MaterialBinding";
import { flattenPortableDataUniform } from "./webgl2/UniformDataFlatten";
import { MaterialInstance } from "./MaterialInstance";
import { PortableShaderMaterial, type PortableShaderUniformDescriptor } from "./PortableShaderMaterial";
import { depthOutputHook } from "./shaders/depthOutput";
import { DepthPreviewMaterial } from "./DepthPreviewMaterial";
import { identityInstanceAttributes, whiteInstanceColorAttribute } from "./forward/IdentityInstanceBinding";
import { INSTANCE_TEXTURE_UNIFORM, createInstanceTextureSlot, instanceTextureColors, readsInstanceTexture, writeInstanceTexture, type InstanceTextureSlot } from "./forward/InstanceTexture";
import { withPreviousOpacityState } from "./forward/OpacityState";
import { materialDrawsWireframe, wireframeLineState, wireframeRenderItem } from "./forward/WireframeDraw";
import { PBRMaterial } from "./PBRMaterial";
import { TexturedPBRMaterial } from "./TexturedPBRMaterial";
import { InstancedPBRMaterial } from "./InstancedPBRMaterial";
import { InstancedUnlitMaterial } from "./InstancedUnlitMaterial";
import { SkinnedLitMaterial } from "./SkinnedLitMaterial";
import { NormalMappedPBRMaterial } from "./NormalMappedPBRMaterial";
import { PhysicalMaterial } from "./materials/PhysicalMaterial";
import { ScreenSpaceLineMaterial } from "./ScreenSpaceLineMaterial";
import { cullInstancesToFrustum, MIN_CULLED_INSTANCES, type InstanceFrustumCullResult } from "./renderer/InstanceFrustumCull";
import { type DrawCommand, type InstanceVertexAttribute, type RecursiveUniformValue, type RenderBuffer, type RenderDevice, RenderDeviceError, type RenderShaderProgram, type UniformValue } from "./RenderDevice";
import { RenderPipeline } from "./RenderPipeline";
import { BaseRenderPass, type RenderPass, type RenderPassContext } from "./RenderPass";
import { MAX_UNIFORM_SKINNING_JOINTS as SHADER_MAX_UNIFORM_SKINNING_JOINTS } from "./ShaderChunks";
import { type SkinningCpuFallbackReason } from "./WebGPUSkinningLimits";
import { ShaderModule } from "./ShaderModule";
import { formatShaderFailure, isShaderFailureError, reportShaderFailure, resolveShaderFailureMode, shaderFailureStoreFor, type ShaderFailureMode } from "./ShaderFailures";
import { createLeanCoreShaderLibrary, DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME, DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME, DEFAULT_SKINNED_LIT_SHADER_NAME, DEFAULT_UNLIT_SHADER_MARKER, DEFAULT_UNLIT_SHADER_NAME, type ShaderLibrary } from "./ShaderLibraryCore";
import { type ShadowFilterKernel } from "./ShadowMap";
import type { ShadowPcfTapTier } from "./shadows/ShadowFilterTier";
import type { ForwardSpotShadowMapOptions } from "./shadows/SpotShadowMaps";
import { isTextureBinding, TextureBinding } from "./TextureBinding";
import { Texture } from "./Texture";
import { Sampler } from "./Sampler";
import { UnlitMaterial } from "./UnlitMaterial";
import { sortRenderQueueItems, type RenderQueueBucket, type RenderQueueSortOptionsFor } from "./performance/RenderItemSorting";
import { resolveBloomWeight, SELECTIVE_BLOOM_FEATURE } from "./postprocess/NativeBloomPyramid";
import {
  createRegisteredNativePointQuadArena,
  isRegisteredCoreReplaySafeFeature,
  isRegisteredOriginalPrd07FeatureIdentity,
  isRegisteredStockPrd04Feature,
  isRegisteredStockPrd04Lobe,
  isRegisteredStockPrd04ReplaySafeFeature,
  isRegisteredStockPrd04ReplaySafeLobe,
  isRegisteredStockSelectiveBloomFeature,
  isRegisteredStockStaticForwardFeature,
  isRegisteredStockPrd10WindDeform,
  isRegisteredVelocityFeature,
  readRegisteredPrd07WetnessState,
  registeredOriginalPrd07FeatureFlag,
  registeredPrd06SkinningPaletteCache
} from "./program/StockRegistries";
import { blendQueueForState, blendStateIsTransparent } from "./BlendModes";
import { renderStateKey } from "./contracts/blend";
import { MAX_LOCAL_SHADOW_LIGHTS } from "./contracts/shadows";
import type { PendingProgramDraw, RenderCommandState } from "./RenderDevice";
import { type RenderItem } from "./contracts/renderItem";
import { resolveItemGpuStreams } from "./webgpu/GpuStreams";
import { hasPotentiallyActiveFrameContributors, type FrameContributorContext } from "./contracts/frameGraph";
import { instanceBufferSlot, type InstanceBufferLike } from "./contracts/geometry";
import { packedUvSetFromShaderName, VertexFormat, vertexFormatHasUvSet } from "./VertexFormat";
import { MAX_LIGHTS_PER_CLUSTER, type ClusteredForwardLightingOptions, type ClusteredForwardLightingResources, type ClusteredForwardTexturePool } from "./ClusteredForwardLighting";
import { allShaderFeatures, isStaticForwardShaderFeature, potentiallyActiveShaderFeatures, programCacheSlot, shaderFeaturesFor, type ProgramCacheLike, type ProgramFeatures, type ShaderFeature } from "./contracts/program";
import { isStaticForwardMaterialLobe, materialLobes, potentiallyActiveMaterialLobes } from "./contracts/materialLobes";
import { SHADOW_CONTACT_HARDENING_FEATURE, directLightLoopBound, totalLightCount } from "./program/ProgramFeatures";
import { normalizeProgramFeatures, PROGRAM_CLIPPING_FEATURE, PROGRAM_LOG_DEPTH_FEATURE, PROGRAM_REVERSED_FOG_DEPTH_FEATURE, PROGRAM_OUTPUT_SRGB_FEATURE, PROGRAM_TRANSPARENCY_FEATURE, NATIVE_PROBE_GRID_FEATURE, NATIVE_VOXEL_INDIRECT_FEATURE, NATIVE_DDGI_FEATURE, VOXEL_REFLECTIONS_FEATURE, NATIVE_BAKED_LIGHTMAP_FEATURE, LEGACY_POINT_SHADOW_FEATURE, LEGACY_SPOT_SHADOW_FEATURE, PHOTOMETRIC_PROFILE_FEATURE, PROJECTED_SPOT_FEATURE, DEPTH_COVERAGE_FEATURE } from "./program/ProgramFeatures";
import { weightedPortableGlslFragment, weightedPortableWgslFragment, weightedShaderVariantKey } from "./transparency/WeightedPortableShader";
import { weightedTransparencyIneligibility, type WeightedTransparencyBindings, type WeightedTransparencyPhase } from "./transparency/WeightedTransparency";
import { featuresForGeometry, geometryHasSkin, PROGRAM_LAMBERT_FEATURE, plainDiffuse, materialFeatureWarning, materialRoutesToGeneratedProgram, withLiveAlphaCutoff } from "./program/MaterialFeatures";
import { bindShaderFeatureUniforms, selectShaderFeatureBits, stockArrayMatches } from "./program/FeatureSelect";
import { bindMaterialLobeUniforms, observeSelectiveLobes, withLivePhysicalMapFeatures } from "./materials/PhysicalFeatures";
import { QUALITY_TIERS, type AuraQualityTierSettings } from "./contracts/quality";
import { rendererQrFlags } from "./renderer/FrameGraph";
import { DIRECT_MULTISCATTER_UNIFORM, directMultiscatterModel } from "./program/directMultiscatter";
import { PROGRAM_OUTPUT_TONE_FEATURE, directOutputTone } from "./output/directOutputTone";
import { qrCoreGeneratorOn, qrE3CompilerLightingOn, qrGeneratedProgramsOn, qrMaterialsLobeProgramsOn, blockingProgramCache, rendererProgramCache, rendererProgramCachePeek, rendererAuraFrame } from "./renderer/qrSubFlags";
import { isTrustedQrFlags, type QrFlags } from "./contracts/core";
import { PRD02_IBL_FEATURE, type EnvironmentProbe } from "./contracts/environment";
import { packA3DEnvironmentUniforms } from "./environment/EnvUniforms";
import { dfgLutBinding, dfgLutTexture } from "./program/DFGLut";
import { markImmutableProgramFeatures } from "./program/ProgramCache";
import { PRD02_ITEM_PROBE_BINDINGS, PRD02_ITEM_IRRADIANCE_BINDINGS, PRD02_LOCAL_PROBE_FEATURE, PRD02_IRRADIANCE_VOLUME_FEATURE, prd02ItemProbeBindings, prd02ItemIrradianceBindings } from "./probes/ProbeBoxProjection";
import { ADVANCED_LIGHTING_BINDING, advancedLightingFeatures, advancedLightingItemBinding } from "./lighting/AdvancedLightingBindings";
import { hasVoxelReflectionBinding, voxelReflectionItemBinding } from "./lighting/VoxelReflectionBindings";
import { specializeForwardLights } from "./lighting/ForwardLightModulation";
import { buildPhotometricProfileBindings, type PhotometricProfileBindings } from "./lighting/PhotometricProfileBindings";
import type { PhotometricFrameIdentity, PhotometricFrameLease, PhotometricFrameResources, PhotometricProfileIssue } from "./lighting/PhotometricFrameResources";
import { buildProjectedSpotBindings, type ProjectedSpotBindings, type ProjectedSpotFrameIdentity, type ProjectedSpotFrameLease, type ProjectedSpotResource } from "./lighting/ProjectedSpotBindings";
import { createClippingBinding, createClippingUniforms, type ClippingBinding, type ClippingGroupInput } from "./ClippingPlanes";
import { batchMembersFor, expandLogicalBatchItems, hasCombinedDrawIntent, isEngineBatchInstanceItem, isEnginePackedBatchItem, packedLoopCandidate, packedLoopMemberFor } from "./batching/BatchMembers";
import { createClippedScreenSpaceLineShader, LINE_CLIP_INVERSE_TRANSFORM } from "./forward/ScreenSpaceLineClipping";
import { certifiedDefaultScreenLineSource, defaultShaderLibraryBuiltinsUnmodified, isUnmodifiedDefaultShaderLibrary } from "./renderer/TrustedShaderLibrary";

const LEAN_DEFAULT_SHADER_LIBRARIES = Symbol.for("@aura3d/rendering/lean-default-shader-libraries/v1");
const STATIC_INSTANCE_TRANSFORMS = Symbol.for("aura3d.staticInstanceTransforms");

/** Built-in programs intact, extra registrations (custom shaders) allowed: the weighted-transparency library check. */
function isWeightedShaderLibrary(library: ShaderLibrary): boolean {
  return isTrustedDefaultShaderLibrary(library) || defaultShaderLibraryBuiltinsUnmodified(library);
}

function isTrustedDefaultShaderLibrary(library: ShaderLibrary): boolean {
  if (isUnmodifiedDefaultShaderLibrary(library)) return true;
  const map = (globalThis as Record<symbol, WeakMap<ShaderLibrary, number> | undefined>)[LEAN_DEFAULT_SHADER_LIBRARIES];
  return map?.get(library) === library.getRevision();
}

function isStaticInstanceTransforms(source: Float32Array | readonly number[]): source is Float32Array {
  return source instanceof Float32Array
    && (source as Float32Array & { readonly [STATIC_INSTANCE_TRANSFORMS]?: boolean })[STATIC_INSTANCE_TRANSFORMS] === true;
}

function isSoftwareGpuRenderer(device: RenderDevice): boolean {
  const renderer = device.info?.renderer ?? "";
  return /swiftshader|llvmpipe|software|angle.*subzero|microsoft basic render/i.test(renderer);
}

const validatedStaticInstanceTransforms = new WeakSet<Float32Array>();

interface StaticCullStateEntry {
  readonly usesGeometryMatrix: boolean;
  readonly model: Float32Array;
  readonly geometry: Float32Array | null;
  readonly result: boolean;
}
const staticInstanceCullStateCache = new WeakMap<Float32Array, StaticCullStateEntry>();

interface StaticFrustumCullCacheEntry {
  readonly viewProjection: Float32Array;
  readonly model: Float32Array | null;
  readonly minX: number; readonly minY: number; readonly minZ: number;
  readonly maxX: number; readonly maxY: number; readonly maxZ: number;
  readonly colors: Float32Array | undefined;
  readonly result: InstanceFrustumCullResult | null;
}
const staticFrustumCullCache = new WeakMap<Float32Array, StaticFrustumCullCacheEntry>();

interface StaticSlotUploadCacheEntry {
  readonly source: Float32Array;
  readonly colors: Float32Array | undefined;
  readonly count: number;
  readonly bufferVersion: number;
  readonly deviceGeneration: number | undefined;
}
const staticSlotUploadCache = new WeakMap<InstanceBufferLike, StaticSlotUploadCacheEntry>();

function sameMat4Array(a: Float32Array, b: ArrayLike<number>): boolean {
  for (let i = 0; i < 16; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
import { trustedShaderVariantOptions } from "./renderer/TrustedShaderVariants";
import type { NativePointQuadArena, NativePointQuadDevice } from "./webgpu/NativePointQuads";
import type { WebGPUNativePointViewport } from "./WebGPUDevice";
import { frameUniformsSlot } from "./contracts/frameUniforms";
import { programKey } from "./program/ProgramKey";
import { webgl2DeviceHost } from "./webgl2/Counters";
import { isRegisteredPrd07ForwardFogActive } from "./program/StockRegistries";


// PR 0b-2 re-imports for moved carve-out modules (CONTRACTS.md §3.3).
import { SkinningPaletteUploadManager, applyGpuMorphUniforms, resolveRenderGeometry } from "./forward/Deform.js";
import { paletteKeyOf } from "./SkinningUniforms.js";
import { contactShadowMaskLights, resolveContactShadowMask, type ContactShadowMaskScope } from "./forward/contactShadowMaskStore.js";
import { advanceCasterInputEpoch } from "./renderer/CasterInputEpoch.js";
import { FORWARD_DIRECT_LIGHT_CAPACITY, applyClusteredLightingUniforms, applyForwardLocalShadowUniforms, applyForwardShadowMapUniforms, resolveForwardClusteredLighting, selectForwardShadowMap, DEFAULT_FORWARD_SHADOW_FILTER_KERNEL, packForwardShadowPcfSamples, prd02ShadowStrengthDefault } from "./forward/Lighting.js";
import { applyShadowPcfTapTier } from "./shadows/ShadowFilterTier";
import { createForwardDrawCommand, flushMultiDrawQueue, submitDraw, submitMaterialFaces } from "./forward/DrawSubmit.js";
import { bindVelocityUniforms, isReplaySafeVelocityBinder, velocityFramePrepared } from "./forward/Velocity.js";
import { A3D_INSTANCE_EMISSIVE_ATTRIBUTE, isInstanceColorReplaySafeFeature, isStockInstanceColorTargetFeature, materialInstanceColorTarget, registerInstanceColorTargetFeature } from "./shaders/chunks/instance_color_target.glsl";
import { outputAlphaPreserving } from "./output/outputAlphaPreservation";
import { isOriginalBatchedDrawFeature } from "./batching/shaders/ParityBatchDraw";
import { isOriginalPrd11DrawIdFeature } from "./batching/shaders/drawId.glsl";
import { isOriginalPrd11InstanceEmissiveFeature } from "./batching/shaders/instanceEmissive.glsl";
import { combinedWebGLDevice } from "./batching/CombinedWebGLDevice";
import { combinedForwardEntries } from "./batching/CombinedForwardEntries";
import { MAX_COMBINED_DRAW_PLAN_ITEMS, planCombinedDrawRuns, type CombinedDrawPlanRun } from "./batching/CombinedDrawPlanner";
import { stageCombinedDrawData, type StagedCombinedDrawData } from "./batching/CombinedDrawData";
import { withCombinedDrawCarrier, isActiveCombinedDrawCarrier } from "./batching/CombinedDrawCarrier";
import { packedLoopDrawDataCurrent, retainPackedLoopDrawData } from "./batching/BatchMembers";
import { drawDataBindingFor } from "./batching/DrawDataTexture";
import type { WebGL2Device } from "./WebGL2Device";
import { isWebGL2Device, webgl2Identity } from "./webgl2/DeviceIdentity";
import { staticGeneratedCacheCapability, type StaticGeneratedCacheCapability } from "./program/StaticGeneratedCacheCapability";

export type { RenderItem };

// This pass-local permission is installed only by the renderer's simple
// explicit-item frame. The backend independently authenticates every ticket.
const staticUnlitPairFrames = new WeakMap<ForwardPass, () => boolean>();

/** @internal Renderer-owned frame authorization; not a public batching API. */
export function authorizeRendererStaticUnlitPairs(pass: ForwardPass, isCurrent: () => boolean): void {
  staticUnlitPairFrames.set(pass, isCurrent);
}

/**
 * GU47 E-D: the `prd04.instanceColorTarget` ShaderFeature. Registered when this module loads, so the renderer warmup
 * sees it, and again (idempotently) by every ForwardPass in case a module cycle deferred the first call. It never selects
 * for a material that does not carry its parameter, so existing programs are unchanged. (The rim term is the existing
 * PRD-04 `prd04.rim` feature, registered by `lanes/prd04.ts`; see `shaders/chunks/rim.glsl.ts`.)
 */
function ensureGu47ForwardFeatures(): void {
  registerInstanceColorTargetFeature();
}
try {
  ensureGu47ForwardFeatures();
} catch {
  // contracts/program not initialised yet (import cycle): the ForwardPass constructor registers them.
}

/**
 * GU47 E-D (ED-8): per-draw uniform extension point. A hook runs for every forward draw after the built-in binds and may
 * write extra uniforms the program reflects (for example an object-ID mask a post pass reads). No hook is registered by
 * default, so draws are unchanged. Generated programs can also use `ShaderFeature.bindUniforms`.
 */
export interface ForwardDrawHook {
  readonly id: string;
  bind(item: RenderItem, shader: RenderShaderProgram, set: (name: string, value: UniformValue) => void): void;
}

const forwardDrawHooks: ForwardDrawHook[] = [];

/** Frame replay must not invoke caller-provided draw hooks a second time. */
export function hasForwardDrawHooks(): boolean { return forwardDrawHooks.length > 0; }

// A replay proof is scoped to the built-ins loaded with this module. Capture
// descriptors as well as function identities: replacing a getter, inserting a
// method or changing a prototype's parent can introduce a second user callback.
const replayPrototypes = [
  Material.prototype, MaterialInstance.prototype, PBRMaterial.prototype, TexturedPBRMaterial.prototype,
  InstancedPBRMaterial.prototype, InstancedUnlitMaterial.prototype, SkinnedLitMaterial.prototype, UnlitMaterial.prototype,
  Geometry.prototype, VertexBuffer.prototype, IndexBuffer.prototype, VertexFormat.prototype,
  TextureBinding.prototype, Texture.prototype, Sampler.prototype
].map(snapshotPrototype);

/** A prototype's parent and own descriptors, captured once; the key and descriptor lists are kept flat for the per-pass check. */
function snapshotPrototype(prototype: object): { readonly prototype: object; readonly parent: object | null; readonly keys: readonly (string | symbol)[]; readonly before: readonly PropertyDescriptor[] } {
  const descriptors = Object.getOwnPropertyDescriptors(prototype);
  const keys = Reflect.ownKeys(descriptors);
  return { prototype, parent: Object.getPrototypeOf(prototype) as object | null, keys, before: keys.map((key) => Reflect.get(descriptors, key) as PropertyDescriptor) };
}

/** Same test as before (parent, own key count, every descriptor field), run every pass: plain loops, no closures or key lists per call. */
function prototypesUnchanged(snapshots: readonly ReturnType<typeof snapshotPrototype>[]): boolean {
  for (let index = 0; index < snapshots.length; index += 1) {
    const snapshot = snapshots[index]!;
    const prototype = snapshot.prototype;
    if (Object.getPrototypeOf(prototype) !== snapshot.parent) return false;
    const keys = snapshot.keys;
    if (Reflect.ownKeys(prototype).length !== keys.length) return false;
    const saved = snapshot.before;
    for (let k = 0; k < keys.length; k += 1) {
      const before = saved[k]!;
      const after = Object.getOwnPropertyDescriptor(prototype, keys[k]!);
      if (after === undefined || after.value !== before.value || after.get !== before.get || after.set !== before.set
        || after.writable !== before.writable || after.enumerable !== before.enumerable || after.configurable !== before.configurable) return false;
    }
  }
  return true;
}

function replayPrototypesUnchanged(): boolean {
  return prototypesUnchanged(replayPrototypes);
}

export interface ReplayProofMemo {
  readonly geometries: WeakMap<Geometry, boolean>;
  readonly pooledGeometries: WeakMap<Geometry, boolean>;
  readonly pooledPrototypes: WeakMap<object, boolean>;
  readonly materials: WeakMap<object, boolean>;
  readonly materialTextures: WeakMap<object, boolean>;
  readonly passLightMaterials: WeakMap<object, boolean>;
  readonly objects: WeakMap<object, WeakMap<object, boolean>>;
  /**
   * Set by a caller that proves the same participants every frame (contact depth): a TextureBinding, Sampler or
   * Texture proven clean is trusted for `TEXTURE_PROOF_REUSE_PROOFS` later proofs before it is proven again.
   */
  readonly textureProofEpoch?: number;
}

export function createReplayProofMemo(options: { readonly reuseTextureProofs?: boolean } = {}): ReplayProofMemo {
  return {
    geometries: new WeakMap(),
    pooledGeometries: new WeakMap(),
    pooledPrototypes: new WeakMap(),
    materials: new WeakMap(),
    materialTextures: new WeakMap(),
    passLightMaterials: new WeakMap(),
    objects: new WeakMap(),
    ...(options.reuseTextureProofs ? { textureProofEpoch: ++textureProofEpochs } : {})
  };
}

/**
 * Texture objects are the bulk of a per-frame contact-depth proof (a Texture has ~44 own keys; Reflect.ownKeys plus a
 * descriptor per key for every bound texture cost 1-2 ms per frame on six 6.1.0 gate routes). The shadow depth pass
 * reads the same binding and texture fields with no proof at all, and the shared prototypes are still verified on every
 * pass, so a clean texture object is re-proven every 60th proof (about once a second) instead of every frame.
 */
const TEXTURE_PROOF_REUSE_PROOFS = 60;
let textureProofEpochs = 0;
/** Per texture object: the proof epoch it was last proven at and the answer (a refusal is reused the same way). */
const provenTextureObjects = new WeakMap<object, { readonly epoch: number; readonly ok: boolean }>();

function replayTextureObject(value: object, prototype: object, memo?: ReplayProofMemo, refresh = false): boolean {
  const epoch = memo?.textureProofEpoch;
  if (epoch === undefined) return replayBuiltinObject(value, prototype, memo);
  if (Object.getPrototypeOf(value) !== prototype) return false;
  const proven = refresh ? undefined : provenTextureObjects.get(value);
  if (proven !== undefined && epoch - proven.epoch < TEXTURE_PROOF_REUSE_PROOFS) return proven.ok;
  const ok = replayBuiltinObject(value, prototype, memo);
  provenTextureObjects.set(value, { epoch, ok });
  return ok;
}

/** Reject instance-owned methods and accessors which would bypass the snapshots. */
function replayBuiltinObject(value: object, prototype: object, memo?: ReplayProofMemo): boolean {
  if (Object.getPrototypeOf(value) !== prototype) return false;
  let byProto: WeakMap<object, boolean> | undefined;
  if (memo) {
    byProto = memo.objects.get(prototype);
    const cached = byProto?.get(value);
    if (cached !== undefined) return cached;
  }
  const keys = Reflect.ownKeys(value);
  let ok = true;
  for (let i = 0; i < keys.length; i += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, keys[i]!);
    if (descriptor === undefined || Boolean(descriptor.get) || Boolean(descriptor.set) || typeof descriptor.value === "function") {
      ok = false;
      break;
    }
  }
  if (memo) {
    if (!byProto) {
      byProto = new WeakMap();
      memo.objects.set(prototype, byProto);
    }
    byProto.set(value, ok);
  }
  return ok;
}

const POOLED_PRIMITIVE_GEOMETRY = Symbol.for("@aura3d/rendering:pooledPrimitiveGeometry");

/**
 * The compiler's pooled primitive handle (`QrSharedPrimitiveGeometry`) is a `Geometry` subclass whose only added
 * behaviour is a `dispose()` that releases a pool reference. It never runs during a draw, so contact depth may treat it
 * like a plain geometry. Proven structurally: a direct subclass of Geometry carrying the registered marker, with exactly
 * `constructor` and `dispose` on its prototype, and no own accessors or functions on the instance.
 */
function pooledPrimitiveGeometry(geometry: Geometry, memo?: ReplayProofMemo): boolean {
  const prototype = Object.getPrototypeOf(geometry) as object | null;
  if (!prototype) return false;
  // The prototype's shape is one answer per proof; every instance is still inspected.
  let pooled = memo?.pooledPrototypes.get(prototype);
  if (pooled === undefined) {
    pooled = pooledPrimitivePrototype(prototype);
    memo?.pooledPrototypes.set(prototype, pooled);
  }
  if (!pooled) return false;
  const ownKeys = Reflect.ownKeys(geometry);
  for (let i = 0; i < ownKeys.length; i += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(geometry, ownKeys[i]!);
    if (descriptor === undefined || Boolean(descriptor.get) || Boolean(descriptor.set) || typeof descriptor.value === "function") return false;
  }
  return true;
}

function pooledPrimitivePrototype(prototype: object): boolean {
  if (Object.getPrototypeOf(prototype) !== Geometry.prototype) return false;
  if (Object.getOwnPropertyDescriptor(prototype, POOLED_PRIMITIVE_GEOMETRY)?.value !== true) return false;
  const keys = Reflect.ownKeys(prototype).filter((key) => key !== POOLED_PRIMITIVE_GEOMETRY);
  return keys.length === 2 && keys.includes("constructor") && keys.includes("dispose");
}

/** `allowPooled` is for the contact-shadow depth proof only; replay and batching keep the plain-Geometry rule. */
function replayGeometrySafe(geometry: Geometry, allowPooled = false, memo?: ReplayProofMemo): boolean {
  const geoMap = memo ? (allowPooled ? memo.pooledGeometries : memo.geometries) : undefined;
  const cached = geoMap?.get(geometry);
  if (cached !== undefined) return cached;
  let ok = true;
  if (!replayBuiltinObject(geometry, Geometry.prototype, memo) && !(allowPooled && pooledPrimitiveGeometry(geometry, memo))) {
    ok = false;
  } else {
    const primary = geometry.vertexBuffer;
    if (!replayBuiltinObject(primary, VertexBuffer.prototype, memo) || !replayBuiltinObject(primary.format, VertexFormat.prototype, memo)) {
      ok = false;
    } else {
      const additional = geometry.additionalVertexBuffers;
      for (let i = 0; i < additional.length; i += 1) {
        const stream = additional[i]!;
        if (!replayBuiltinObject(stream, VertexBuffer.prototype, memo) || !replayBuiltinObject(stream.format, VertexFormat.prototype, memo)) {
          ok = false;
          break;
        }
      }
      if (ok && geometry.indexBuffer !== null && !replayBuiltinObject(geometry.indexBuffer, IndexBuffer.prototype, memo)) {
        ok = false;
      }
    }
  }
  geoMap?.set(geometry, ok);
  return ok;
}

const snapshotTextureBindingsMemo = new WeakMap<ReadonlyMap<string, RecursiveUniformValue>, readonly TextureBinding[]>();

function textureBindingsForSnapshot(snapshot: ReadonlyMap<string, RecursiveUniformValue>): readonly TextureBinding[] {
  let bindings = snapshotTextureBindingsMemo.get(snapshot);
  if (!bindings) {
    const collected: TextureBinding[] = [];
    for (const value of snapshot.values()) {
      if (isTextureBinding(value)) collected.push(value);
    }
    bindings = collected;
    snapshotTextureBindingsMemo.set(snapshot, bindings);
  }
  return bindings;
}

/**
 * A material's texture-binding list proven as a whole for a reusing caller (contact depth): the members it held, the
 * proof epoch and the answer. Lit materials carry nine or more bindings, each with a sampler and a texture, so proving
 * the list member by member cost ~27 texture-object lookups per participant per frame (about 0.9 ms on Shadowstep
 * Gauntlet). When the list's window runs out every object behind it is proven again on the spot, so the list and its
 * objects share one window and nothing is trusted for longer than the per-object reuse already allows. The answer is
 * reused only while the list still holds the same bindings.
 */
interface ProvenTextureList {
  readonly members: readonly TextureBinding[];
  readonly epoch: number;
  readonly ok: boolean;
}
const provenTextureLists = new WeakMap<readonly TextureBinding[], ProvenTextureList>();

function sameTextureListMembers(list: readonly TextureBinding[], members: readonly TextureBinding[]): boolean {
  if (list.length !== members.length) return false;
  for (let i = 0; i < members.length; i += 1) if (list[i] !== members[i]) return false;
  return true;
}

function replayTextureListSafe(bindings: readonly TextureBinding[], memo?: ReplayProofMemo): boolean {
  const epoch = memo?.textureProofEpoch;
  const proven = epoch === undefined ? undefined : provenTextureLists.get(bindings);
  if (proven !== undefined && epoch! - proven.epoch < TEXTURE_PROOF_REUSE_PROOFS && sameTextureListMembers(bindings, proven.members)) return proven.ok;
  // A list proven before (now expired or changed) re-proves its objects outright, which restarts their windows with it.
  const refresh = proven !== undefined;
  let ok = true;
  for (let i = 0; i < bindings.length; i += 1) {
    const value = bindings[i]!;
    if (!replayTextureObject(value, TextureBinding.prototype, memo, refresh) || !replayTextureObject(value.sampler, Sampler.prototype, memo, refresh)
      || (value.texture && !replayTextureObject(value.texture, Texture.prototype, memo, refresh))) {
      ok = false;
      break;
    }
  }
  if (epoch !== undefined) {
    // A first sight of the list may reuse younger object proofs; its window then starts at the oldest of them.
    let oldest = epoch;
    if (!refresh && ok) {
      for (let i = 0; i < bindings.length; i += 1) {
        const value = bindings[i]!;
        oldest = Math.min(oldest, provenTextureObjects.get(value)?.epoch ?? epoch, provenTextureObjects.get(value.sampler)?.epoch ?? epoch);
        if (value.texture) oldest = Math.min(oldest, provenTextureObjects.get(value.texture)?.epoch ?? epoch);
      }
    }
    provenTextureLists.set(bindings, { members: bindings.slice(), epoch: oldest, ok });
  }
  return ok;
}

function replayMaterialTexturesSafe(material: Material | MaterialInstance, memo?: ReplayProofMemo): boolean {
  const cached = memo?.materialTextures.get(material);
  if (cached !== undefined) return cached;
  let ok = true;
  try {
    const bindings = (material instanceof Material && material.parameterSnapshot === Material.prototype.parameterSnapshot)
      ? material.textureBindingsSnapshot()
      : (material instanceof MaterialInstance
          && material.parameterSnapshot === MaterialInstance.prototype.parameterSnapshot
          && material.baseMaterial.parameterSnapshot === Material.prototype.parameterSnapshot)
        ? material.textureBindingsSnapshot()
        : textureBindingsForSnapshot(material.parameterSnapshot());
    ok = replayTextureListSafe(bindings, memo);
  } catch {
    ok = false;
  }
  memo?.materialTextures.set(material, ok);
  return ok;
}

/** Callback-free proof of the providers that may run during a forward draw. */
export function forwardDrawProvidersSafe(flags: QrFlags, allowCombinedProviders = false): boolean {
  return forwardDrawProvidersVerified(flags, allowCombinedProviders);
}

/**
 * The yes/no answer of `forwardDrawProvidersUnsafeReason`: the same conditions, joined by "and", asked cheapest first.
 * Each condition reads identities and property descriptors only and runs no caller code, so the order cannot change the
 * answer; it changes which condition answers "no" first. The built-in prototype inspection is the costly one (it reads
 * every descriptor of 15 prototypes), so it is asked last: when a registered feature or lobe already vetoes the proof
 * the answer is "no" whatever the prototypes hold, and they are not read. Whenever everything else passes they are read
 * on that very call, so a changed prototype is seen exactly when it was before.
 */
function forwardDrawProvidersVerified(flags: QrFlags, allowCombinedProviders = false, skipFeature?: (feature: ShaderFeature) => boolean, prototypesVerified = false): boolean {
  if (!isTrustedQrFlags(flags) || forwardDrawHooks.length > 0 || !isReplaySafeVelocityBinder()) return false;
  const active = potentiallyActiveShaderFeatures(flags);
  for (let index = 0; index < active.length; index += 1) {
    const feature = active[index]!;
    if (skipFeature?.(feature)) continue;
    if (!isRegisteredCoreReplaySafeFeature(feature) && !isRegisteredStockPrd04ReplaySafeFeature(feature) && !isInstanceColorReplaySafeFeature(feature)
      && !(allowCombinedProviders && (isOriginalBatchedDrawFeature(feature) || isOriginalPrd11DrawIdFeature(feature)
        || isOriginalPrd11InstanceEmissiveFeature(feature)))) return false;
  }
  const lobes = potentiallyActiveMaterialLobes(flags);
  for (let index = 0; index < lobes.length; index += 1) if (!isRegisteredStockPrd04ReplaySafeLobe(lobes[index]!) && !isStaticForwardMaterialLobe(lobes[index]!)) return false;
  for (const feature of allShaderFeatures()) {
    if (isRegisteredOriginalPrd07FeatureIdentity(feature) && registeredOriginalPrd07FeatureFlag(feature) === undefined) return false;
  }
  return prototypesVerified || replayPrototypesUnchanged();
}

/** Why `forwardDrawProvidersSafe` is false (a short diagnostic token), or undefined when the providers are verified. */
function forwardDrawProvidersUnsafeReason(flags: QrFlags, allowCombinedProviders = false, skipFeature?: (feature: ShaderFeature) => boolean, prototypesVerified = false): string | undefined {
  if (!isTrustedQrFlags(flags)) return "untrusted-flags";
  if (forwardDrawHooks.length) return "forward-draw-hooks";
  if (!isReplaySafeVelocityBinder()) return "velocity-binder";
  if (!prototypesVerified && !replayPrototypesUnchanged()) return "modified-prototypes";
  for (const feature of allShaderFeatures()) {
    if (isRegisteredOriginalPrd07FeatureIdentity(feature) && registeredOriginalPrd07FeatureFlag(feature) === undefined) return `prd07-feature:${feature.id}`;
  }
  // Activation uses the registry's immutable registration-time flag, so this
  // list is safe to filter without touching a provider's properties. Identity
  // guards inspect descriptors only for known built-in plain objects.
  for (const feature of potentiallyActiveShaderFeatures(flags)) {
    if (skipFeature?.(feature)) continue;
    if (!isRegisteredCoreReplaySafeFeature(feature) && !isRegisteredStockPrd04ReplaySafeFeature(feature) && !isInstanceColorReplaySafeFeature(feature)
      && !(allowCombinedProviders && (isOriginalBatchedDrawFeature(feature) || isOriginalPrd11DrawIdFeature(feature)
        || isOriginalPrd11InstanceEmissiveFeature(feature)))) return `feature:${String(feature.id)}`;
  }
  for (const lobe of potentiallyActiveMaterialLobes(flags)) if (!isRegisteredStockPrd04ReplaySafeLobe(lobe) && !isStaticForwardMaterialLobe(lobe)) return `lobe:${String((lobe as { id?: unknown }).id)}`;
  return undefined;
}

/**
 * Providers a contact-shadow frame needs verified. The mask depth is drawn by its own lean library that runs no shader
 * feature, so a feature can only matter by changing the geometry or coverage a participant presents to the camera:
 * those are the deform/alpha hooks the contact contributor asks, participant by participant, and leaves out of the mask
 * depth when selected. Every other feature (fog, IBL, filters, rim, debug) cannot change that depth and is not a veto.
 * Draw hooks, unverified prototypes/velocity binder and unverified material lobes still veto.
 */
function forwardContactProvidersUnsafeReason(flags: QrFlags): string | undefined {
  return forwardDrawProvidersUnsafeReason(flags, false, () => true);
}

function forwardContactProvidersSafe(flags: QrFlags): boolean {
  return forwardDrawProvidersVerified(flags, false, skipEveryFeature);
}

const skipEveryFeature = (): boolean => true;

/**
 * Renderer-level contact guard. Strict keeps the full replay proof. Otherwise the providers above must verify and no
 * draw may run a per-draw callback (the forward pass refuses to draw with a published mask in that case); participants
 * the mask depth cannot represent are handled one by one by the contact contributor.
 */
function forwardContactFrameUnsafeReason(items: readonly RenderItem[], flags: QrFlags, strict: boolean): string | undefined {
  if (strict) return forwardDrawReplayUnsafeReason(items, flags);
  const providers = forwardContactProvidersUnsafeReason(flags);
  if (providers) return `provider ${providers}`;
  const bad = items.find(item => item.onBeforeRender);
  return bad ? `draw callback ${bad.label ?? "unlabelled"}` : undefined;
}

const forwardDegradedWarned = new Set<string>();
/** One console warning per code and material per page for a forward feature that degrades instead of failing the frame. */
function warnForwardDegradedOnce(code: string, material: string | undefined, detail: string): void {
  const key = `${code}:${material ?? ""}`;
  if (forwardDegradedWarned.has(key)) return;
  forwardDegradedWarned.add(key);
  console.warn(`${code}: material "${material ?? "unnamed"}" ${detail}`);
}

/** A repeated opaque draw may only use built-in callbacks with unchanged
 * identities. The caller must also reject custom or mutated shader libraries. */
export function forwardDrawReplaySafe(items: readonly RenderItem[], flags: QrFlags): boolean {
  if (!forwardDrawProvidersVerified(flags)) return false;
  if (items.length === 0) return true;
  const memo = createReplayProofMemo();
  for (let i = 0; i < items.length; i += 1) {
    if (!forwardBuiltinParticipantSafeMemo(items[i]!, memo)) return false;
  }
  return true;
}

/** Material classes whose draws use the generated forward program (unlit, PBR, textured, instanced, skinned, physical). */
const WEIGHTED_MATERIAL_PROTOTYPES = new Set<object>([
  PBRMaterial.prototype, TexturedPBRMaterial.prototype, InstancedPBRMaterial.prototype,
  InstancedUnlitMaterial.prototype, SkinnedLitMaterial.prototype, UnlitMaterial.prototype,
  PhysicalMaterial.prototype, NormalMappedPBRMaterial.prototype
]);

/**
 * Why a transparent item cannot join a weighted blended group, or undefined.
 * Only semantics weighted blending cannot reproduce refuse an item: a custom
 * shader whose fragment cannot be wrapped (several colour outputs, a struct
 * return, a depth write, raw WGSL), a non-alpha or depth-writing blend state, or a
 * disposed material. An explicit render order is supported (per-order buckets). Maps, skinning, morphs,
 * instancing, vertex colours, clipping and fog are supported by the generated
 * weighted programs.
 */
export function weightedItemIneligibility(item: RenderItem): string | undefined {
  const input = item.material;
  const material = input instanceof MaterialInstance ? input.baseMaterial : input;
  if (!material || material.disposed) return "missing or disposed material";
  if (material instanceof PortableShaderMaterial) {
    // Custom shaders draw a wrapped weighted variant of their own fragment stage.
    const sources = material.sources;
    if (sources.wgsl?.raw) return "raw WGSL custom shader (it owns its bind-group layout)";
    try {
      weightedPortableGlslFragment(sources.glsl.fragment, "accumulation");
      if (sources.wgsl) weightedPortableWgslFragment(sources.wgsl.fragment, "accumulation");
    } catch (error) { return error instanceof Error ? error.message : String(error); }
  } else if (!WEIGHTED_MATERIAL_PROTOTYPES.has(Object.getPrototypeOf(material))) return "custom material class without a weighted variant";
  const state = material.renderState;
  // An explicit renderOrder is honoured by the renderer's per-order weighted buckets.
  const reason = weightedTransparencyIneligibility(state, { depthConvention: "standard" });
  if (reason) return reason;
  if (state.blendMode !== undefined && state.blendMode !== "alpha" && state.blendMode !== "premultiplied") return "blend mode is not weighted alpha";
  return undefined;
}

/**
 * Replay proof for the weighted-transparency group, which draws the same
 * transparent items once per phase (accumulation, revealage). It is the
 * `forwardDrawReplaySafe` proof extended to the physical material classes and
 * the engine's pooled primitive geometry (a `Geometry` subclass whose only
 * override is a reference-counted `dispose`, never called by a draw).
 */
export function forwardWeightedReplaySafe(items: readonly RenderItem[], flags: QrFlags): boolean {
  if (!forwardDrawProvidersVerified(flags, false, stockWeightedFeature) || !passLightsExtraPrototypesUnchanged()) return false;
  const memo = createReplayProofMemo();
  return items.every(item => weightedParticipantSafe(item, memo));
}

/**
 * The engine's own shading features, recognized by identity: velocity MRT (weighted phases do not select it), PRD-04
 * material and PRD-07 fog/wetness features, PRD-10 wind, PRD-06 skin/morph deform, and the frozen static-forward
 * selectors (caustics, line/point/sprite parity). Each only selects program code from the draw's inputs, so drawing the
 * group once per phase replays it exactly. A custom feature is none of these and still vetoes the group.
 */
function stockWeightedFeature(feature: ShaderFeature): boolean {
  return stockSelectiveFeature(feature) || isRegisteredStockStaticForwardFeature(feature) || isStaticForwardShaderFeature(feature)
    || isOriginalPrd11InstanceEmissiveFeature(feature) || isRegisteredVelocityFeature(feature)
    || isRegisteredOriginalPrd07FeatureIdentity(feature) || isRegisteredStockPrd10WindDeform(feature)
    || (feature.id === "prd06.deform" && feature.owner === "prd06");
}

function weightedParticipantSafe(item: RenderItem, memo: ReplayProofMemo): boolean {
  const input = item.material;
  const material = input instanceof MaterialInstance ? input.baseMaterial : input;
  if (material instanceof PhysicalMaterial || material instanceof NormalMappedPBRMaterial || material instanceof PortableShaderMaterial) {
    return !item.onBeforeRender && replayGeometrySafe(item.geometry, true, memo)
      && replayBuiltinObject(material, Object.getPrototypeOf(material), memo) && replayMaterialTexturesSafe(input!, memo);
  }
  return builtinParticipantSafe(item, true, memo);
}

/** Diagnostic form of `forwardWeightedReplaySafe`: which provider or participant fails, or undefined when all are verified. */
export function forwardWeightedReplayUnsafeReason(items: readonly RenderItem[], flags: QrFlags): string | undefined {
  const providers = forwardDrawProvidersUnsafeReason(flags, false, stockWeightedFeature);
  if (providers) return `provider ${providers}`;
  if (!passLightsExtraPrototypesUnchanged()) return "provider modified-prototypes";
  const memo = createReplayProofMemo();
  const bad = items.find(item => !weightedParticipantSafe(item, memo));
  return bad ? `participant ${bad.label ?? "unlabelled"}` : undefined;
}

/** Diagnostic form of `forwardDrawReplaySafe`: which provider or participant fails, or undefined when all are verified. */
export function forwardDrawReplayUnsafeReason(items: readonly RenderItem[], flags: QrFlags): string | undefined {
  const providers = forwardDrawProvidersUnsafeReason(flags);
  if (providers) return `provider ${providers}`;
  const memo = createReplayProofMemo();
  const bad = items.find(item => !forwardBuiltinParticipantSafeMemo(item, memo));
  return bad ? `participant ${bad.label ?? "unlabelled"}` : undefined;
}

/** Contact depth relies on the same built-in participant methods throughout
 * the frame. Portable/custom graph carriers need a separate identity proof. */
export function forwardContactParticipantSafe(item: RenderItem, flags: QrFlags, providersVerified = false, memo?: ReplayProofMemo): boolean {
  return forwardContactGeometrySafe(item, flags, providersVerified, memo) && builtinParticipantSafe(item, true, memo);
}

/**
 * Common plain-item and geometry portion for graph-specific contact proofs. `providersVerified` lets a caller that has
 * just proven the providers for these flags (with no user code run since) skip the per-item provider re-proof.
 */
export function forwardContactGeometrySafe(item: RenderItem, flags: QrFlags, providersVerified = false, memo?: ReplayProofMemo): boolean {
  return (providersVerified || forwardContactProvidersSafe(flags)) && replayBuiltinObject(item, Object.prototype, memo)
    && !item.onBeforeRender && !item.gpuStreams && replayGeometrySafe(item.geometry, true, memo);
}

function forwardBuiltinParticipantSafe(item: RenderItem): boolean {
  return builtinParticipantSafe(item, false);
}

function forwardBuiltinParticipantSafeMemo(item: RenderItem, memo?: ReplayProofMemo): boolean {
  return builtinParticipantSafe(item, false, memo);
}

const BUILTIN_LIT_OR_UNLIT_PROTOTYPES = new Set<object>([
  PBRMaterial.prototype, TexturedPBRMaterial.prototype, InstancedPBRMaterial.prototype,
  InstancedUnlitMaterial.prototype, SkinnedLitMaterial.prototype, UnlitMaterial.prototype
]);

const PASS_LIGHTS_MATERIAL_PROTOTYPES = new Set<object>([
  PBRMaterial.prototype, TexturedPBRMaterial.prototype, InstancedPBRMaterial.prototype,
  InstancedUnlitMaterial.prototype, SkinnedLitMaterial.prototype, UnlitMaterial.prototype,
  PhysicalMaterial.prototype, NormalMappedPBRMaterial.prototype, PortableShaderMaterial.prototype
]);

const passLightsExtraPrototypes = [PhysicalMaterial.prototype, NormalMappedPBRMaterial.prototype, PortableShaderMaterial.prototype].map(snapshotPrototype);

function passLightsExtraPrototypesUnchanged(): boolean {
  return prototypesUnchanged(passLightsExtraPrototypes);
}

const passLightsSkippedFeature = (feature: ShaderFeature): boolean => stockSelectiveFeature(feature) || isRegisteredOriginalPrd07FeatureIdentity(feature);

/**
 * `sharedPrototypesVerified`: the draw-provider proof just passed in the same synchronous step. A passing proof runs no
 * caller code and saw the shared prototypes unchanged, so they are not inspected a second time.
 */
function forwardPassLightsProvidersSafe(flags: QrFlags, sharedPrototypesVerified = false): boolean {
  // Providers first, then the three extra prototypes: both must hold and neither runs caller code, so the order is free.
  return forwardDrawProvidersVerified(flags, true, passLightsSkippedFeature, sharedPrototypesVerified)
    && passLightsExtraPrototypesUnchanged();
}

/** Cheap per-draw test: a callback, or a material class of the caller's own. */
function mayRunCallerCode(item: RenderItem): boolean {
  if (item.onBeforeRender || item.onAfterRender || Object.getPrototypeOf(item) !== Object.prototype) return true;
  const input = item.material;
  if (!input) return false;
  if (input instanceof MaterialInstance && Object.getPrototypeOf(input) !== MaterialInstance.prototype) return true;
  return !PASS_LIGHTS_MATERIAL_PROTOTYPES.has(Object.getPrototypeOf(input instanceof MaterialInstance ? input.baseMaterial : input));
}

function passLightsParticipantSafe(item: RenderItem, memo: ReplayProofMemo): boolean {
  if (item.onBeforeRender || item.gpuStreams || !replayBuiltinObject(item, Object.prototype, memo) || !replayGeometrySafe(item.geometry, true, memo)) return false;
  const input = item.material;
  if (!input) return true;
  const cachedMat = memo.passLightMaterials.get(input);
  if (cachedMat !== undefined) return cachedMat;
  let ok = true;
  if (input instanceof MaterialInstance && !replayBuiltinObject(input, MaterialInstance.prototype, memo)) {
    ok = false;
  } else {
    const material = input instanceof MaterialInstance ? input.baseMaterial : input;
    const prototype = Object.getPrototypeOf(material);
    if (!PASS_LIGHTS_MATERIAL_PROTOTYPES.has(prototype) || !replayBuiltinObject(material, prototype, memo)) {
      ok = false;
    } else if (material instanceof PortableShaderMaterial) {
      ok = !material.graphMaterial
        && Array.isArray(material.uniformSchema)
        && material.uniformSchema.every((u) => u && typeof u === "object" && u.kind !== "data" && replayBuiltinObject(u, Object.prototype, memo))
        && replayMaterialTexturesSafe(input, memo);
    } else {
      ok = replayMaterialTexturesSafe(input, memo);
    }
  }
  memo.passLightMaterials.set(input, ok);
  return ok;
}

function builtinParticipantSafe(item: RenderItem, allowPooledGeometry: boolean, memo?: ReplayProofMemo): boolean {
  if (item.onBeforeRender || item.gpuStreams || !replayGeometrySafe(item.geometry, allowPooledGeometry, memo)) return false;
  const input = item.material;
  if (!input) return true;
  const cachedMat = memo?.materials.get(input);
  if (cachedMat !== undefined) return cachedMat;
  let ok = true;
  if (input instanceof MaterialInstance && !replayBuiltinObject(input, MaterialInstance.prototype, memo)) {
    ok = false;
  } else {
    const material = input instanceof MaterialInstance ? input.baseMaterial : input;
    if (material instanceof PortableShaderMaterial) {
      ok = false;
    } else {
      const prototype = Object.getPrototypeOf(material);
      if (!BUILTIN_LIT_OR_UNLIT_PROTOTYPES.has(prototype) || !replayBuiltinObject(material, prototype, memo)) {
        ok = false;
      } else {
        ok = replayMaterialTexturesSafe(input, memo);
      }
    }
  }
  memo?.materials.set(input, ok);
  return ok;
}

const staticUnlitItemFields = new Set([
  // Compiler diagnostics identify the owner and material without changing draw state.
  "diagnosticNodeId", "diagnosticMaterialName",
  "geometry", "material", "label", "temporalObjectKey", "drawRange", "includeInAutoFrame", "modelMatrix", "normalMatrix",
  "modelViewProjectionMatrix", "boundingBoxCenter", "castShadow", "receiveShadow", "renderOrder", "frustumCulled", "layerMask", "userData"
]);
const staticUnlitParameters = new Set([
  "u_baseColor", "u_pointSize", "u_pointMaxScreen", "u_roundPoints", "u_pointSizeAttenuation", "u_alphaCutoff", "u_spriteMode",
  "u_spriteRotation", "u_spriteCenter", "u_spriteSizeAttenuation", "u_modelViewProjection", "u_instanceMatrices",
  "u_instanceCount", "u_instanceAttributeMode"
]);

/** The prospective binding may inspect only built-in numeric values. */
function staticUnlitNumericValue(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (ArrayBuffer.isView(value)) {
    if (Object.getPrototypeOf(value) !== Float32Array.prototype || !(value.buffer instanceof ArrayBuffer)
      || !replayBuiltinObject(value, Float32Array.prototype)) return false;
    return (value as Float32Array).every(Number.isFinite);
  }
  if (!Array.isArray(value) || !replayBuiltinObject(value, Array.prototype)) return false;
  return value.every((entry) => typeof entry === "number" && Number.isFinite(entry));
}

function staticUnlitMaterialSafe(material: UnlitMaterial): boolean {
  if (!replayBuiltinObject(material, UnlitMaterial.prototype) || material.disposed
    || material.shaderKey !== DEFAULT_UNLIT_SHADER_NAME || material.shaderVariant !== undefined) return false;
  const state = material.renderState;
  if (!replayBuiltinObject(state, Object.prototype) || state.blend || (state.blendMode !== undefined && state.blendMode !== "opaque")
    || !state.depthTest || !state.depthWrite || state.depthCompare !== "less-equal" || state.cullMode !== "back"
    || state.scissor || state.stencil || state.polygonOffset || state.alphaToCoverage || renderStateHasExtendedCommandFields(state)
    || !Array.isArray(state.colorWrite) || !replayBuiltinObject(state.colorWrite, Array.prototype)
    || state.colorWrite.length !== 4 || state.colorWrite.some((value) => value !== true)) return false;
  const parameters: unknown = Object.getOwnPropertyDescriptor(material, "parameters")?.value;
  if (!(parameters instanceof Map) || Object.getPrototypeOf(parameters) !== Map.prototype) return false;
  for (const [name, value] of parameters) {
    if (typeof name !== "string" || !staticUnlitParameters.has(name) || !staticUnlitNumericValue(value)) return false;
  }
  for (const values of [material.requiredAttributes, material.requiredUniforms, material.uniformSchema]) {
    if (!Array.isArray(values) || !replayBuiltinObject(values, Array.prototype)) return false;
  }
  return material.requiredAttributes.every((value) => typeof value === "string")
    && material.requiredUniforms.every((value) => typeof value === "string" && value !== "u_lightCount" && value !== "u_lightData")
    && material.uniformSchema.every((value) => replayBuiltinObject(value, Object.prototype));
}

function staticGeneratedUnlitFeaturesSafe(features: ProgramFeatures): boolean {
  return features.target === "glsl300es" && features.pass === "forward" && features.lighting === "unlit"
    && features.alphaMode === "opaque" && !features.doubleSided && !features.vertexColors && !features.flatShading
    && !features.skinning && !features.morph && !features.instancing && !features.drawId
    && !(features as ProgramFeatures & { readonly graph?: unknown }).graph
    && Object.values(features.maps).every((value) => value === undefined) && features.extensions.length === 0
    && features.fog === "none" && features.environment === "none" && !features.backgroundCoverage
    && features.shadows.cascades === 0 && features.shadows.localShadows === 0 && !features.shadows.contact
    && Object.keys(features.features).length === 1 && features.features[PROGRAM_OUTPUT_SRGB_FEATURE] === true;
}

function staticUnlitItemSafe(item: RenderItem, generated = false): boolean {
  if (!replayBuiltinObject(item, Object.prototype)
    || Reflect.ownKeys(item).some((key) => typeof key !== "string" || (!staticUnlitItemFields.has(key) && !(generated && key === "geometryMatrix")))
    || item.onBeforeRender || !replayGeometrySafe(item.geometry) || item.geometry.topology !== "triangles" || !item.geometry.indexBuffer
    || !item.material || Object.getPrototypeOf(item.material) !== UnlitMaterial.prototype
    || isEngineBatchInstanceItem(item) || isEnginePackedBatchItem(item) || packedLoopMemberFor(item)) return false;
  // Unlike projected model matrices, an authored geometry matrix is not
  // copied by collection. Only a genuine non-shared typed value can be read
  // speculatively without invoking an array iterator or accessor.
  if (generated && item.geometryMatrix !== undefined && (!ArrayBuffer.isView(item.geometryMatrix)
    || !staticUnlitNumericValue(item.geometryMatrix))) return false;
  return !item.drawRange || replayBuiltinObject(item.drawRange, Object.prototype);
}

const staticPairMaterialBind = MaterialBinding.prototype.bind;
const staticPairMaterialBindRecursive = MaterialBinding.prototype.bindRecursive;
const staticPairMaterialBindGenerated = MaterialBinding.prototype.bindGenerated;
const staticPairPipelineCommand = RenderPipeline.prototype.createDrawCommand;
const staticPairShaderCompile = ShaderModule.prototype.compile;
const staticPairShaderPeek = ShaderModule.prototype.peek;
const staticGeneratedDeviceDescriptors = ["hasStaticGeneratedUnlitProgram", "prepareStaticGeneratedUnlitPair", "submitStaticGeneratedUnlitPair"];
const staticPairDeviceDescriptors = ["draw", "createBuffer", "updateBuffer", "createShaderProgram", "isDeviceLost", "disposed", "contextLost", "generation",
  "hasStaticUnlitPairBuffers", "snapshotStaticUnlitBuffer", "prepareStaticUnlitPair", "submitStaticUnlitPair"];

function webGLMethodsCurrent(device: WebGL2Device, names: readonly string[]): boolean {
  if (!webgl2Identity) return false;
  const { ctor, methods } = webgl2Identity;
  return names.every((name) => {
    const before = methods[name];
    if (!before || Object.hasOwn(device, name)) return false;
    const after = Object.getOwnPropertyDescriptor(ctor.prototype, name);
    return !!after && after.value === before.value && after.get === before.get && after.set === before.set
      && after.writable === before.writable && after.enumerable === before.enumerable && after.configurable === before.configurable;
  });
}

function staticPairDeviceCurrent(device: RenderDevice): device is WebGL2Device {
  return isWebGL2Device(device) && Object.getPrototypeOf(device) === webgl2Identity?.ctor.prototype
    && webGLMethodsCurrent(device, staticPairDeviceDescriptors);
}

function staticGeneratedDeviceCurrent(device: WebGL2Device): boolean {
  return webGLMethodsCurrent(device, staticGeneratedDeviceDescriptors);
}

interface StaticGeneratedCapture {
  readonly cache: ProgramCacheLike;
  readonly capability: StaticGeneratedCacheCapability;
  readonly features: ProgramFeatures;
  readonly program: RenderShaderProgram;
}

interface StaticUnlitCapture { command?: DrawCommand; generatedRequested?: boolean; generated?: StaticGeneratedCapture; }

// ProgramCache installs this non-enumerable discovery set only after the real
// module has already loaded. It is not an authority; the module authenticates
// its own instances before it is allowed to prewarm.
const SELECTIVE_CACHE_DISCOVERY = Symbol.for("aura3d.prd01.selectiveBloom.builtinCaches");
const stockMaterialGetParameter = Material.prototype.getParameter;
const stockMaterialGetParameters = Material.prototype.getParameters;
const stockMaterialAssertAlive = Object.getOwnPropertyDescriptor(Material.prototype, "assertAlive")?.value;
const stockPbrFeatures = PBRMaterial.prototype.programFeatures;
const stockTexturedFeatures = TexturedPBRMaterial.prototype.programFeatures;
const stockInstancedPbrFeatures = InstancedPBRMaterial.prototype.programFeatures;
const stockUnlitFeatures = Material.prototype.programFeatures;

/** Authenticate the concrete implementation, including mutable method slots. */
function stockSelectiveMaterial(material: RenderMaterial | undefined, verifiedProtoMask?: number): material is Material {
  if (!material || material instanceof MaterialInstance) return false;
  const prototype = Object.getPrototypeOf(material);
  const protoBit = prototype === PBRMaterial.prototype ? 1 :
    prototype === TexturedPBRMaterial.prototype ? 2 :
    prototype === UnlitMaterial.prototype ? 4 :
    prototype === InstancedPBRMaterial.prototype ? 8 :
    prototype === InstancedUnlitMaterial.prototype ? 16 : 0;
  if (protoBit === 0) return false;
  if (!verifiedProtoMask || (verifiedProtoMask & protoBit) === 0) {
    const inheritsUnlit = protoBit === 4 || protoBit === 16;
    const expected = protoBit === 1 ? stockPbrFeatures :
      protoBit === 2 ? stockTexturedFeatures :
      protoBit === 8 ? stockInstancedPbrFeatures : stockUnlitFeatures;
    if (Object.getPrototypeOf(prototype) !== Material.prototype ||
        Object.hasOwn(prototype, "getParameter") ||
        Object.hasOwn(prototype, "getParameters") ||
        Object.hasOwn(prototype, "assertAlive") ||
        (inheritsUnlit && Object.hasOwn(prototype, "programFeatures")) ||
        Object.getOwnPropertyDescriptor(Material.prototype, "getParameter")?.value !== stockMaterialGetParameter ||
        Object.getOwnPropertyDescriptor(Material.prototype, "getParameters")?.value !== stockMaterialGetParameters ||
        Object.getOwnPropertyDescriptor(Material.prototype, "assertAlive")?.value !== stockMaterialAssertAlive ||
        Object.getOwnPropertyDescriptor(inheritsUnlit ? Material.prototype : prototype, "programFeatures")?.value !== expected) return false;
  }
  if (Object.hasOwn(material, "programFeatures") ||
      Object.hasOwn(material, "getParameter") ||
      Object.hasOwn(material, "getParameters") ||
      Object.hasOwn(material, "assertAlive")) return false;
  const parameters = Object.getOwnPropertyDescriptor(material, "parameters")?.value;
  return Object.getOwnPropertyDescriptor(material, "disposed")?.value === false &&
    parameters instanceof Map && Object.getPrototypeOf(parameters) === Map.prototype &&
    !Object.hasOwn(parameters, "get") &&
    !Object.hasOwn(parameters, Symbol.iterator);
}

function stockSelectiveFeature(feature: ShaderFeature): boolean {
  return isRegisteredStockSelectiveBloomFeature(feature) || isRegisteredStockPrd04Feature(feature) || isStockInstanceColorTargetFeature(feature);
}

interface ForwardFeatureEntry { readonly key: readonly unknown[]; readonly features: ProgramFeatures }
/** Program features by material and geometry: the last few inputs each pair was drawn with (several passes a frame, shared materials). */
const forwardFeatureMemo = new WeakMap<RenderDevice, WeakMap<object, WeakMap<object, ForwardFeatureEntry[]>>>();
const FEATURE_ENTRIES = 4;
const forwardFeatureKeyScratch: unknown[] = [];

export function sameForwardFeatureInputs(previous: readonly unknown[], current: readonly unknown[]): boolean {
  const len = previous.length;
  if (len !== current.length) return false;
  for (let i = 0; i < len; i += 1) {
    if (!Object.is(previous[i], current[i])) return false;
  }
  return true;
}

function fillStaticForwardFeatureInputs(
  out: unknown[],
  device: RenderDevice, item: RenderItem, flags: QrFlags, frame: FrameContributorContext | undefined,
  verifiedProtoMask?: number,
  /** The frame-wide part of the key (`fillStaticFrameInputs`), when the caller has it already. */
  frameKey?: object
): boolean {
  const input = item.material;
  const material = input instanceof MaterialInstance ? input.baseMaterial : input;
  if ((device.kind !== "webgl2" && device.kind !== "webgpu") || !stockSelectiveMaterial(material, verifiedProtoMask) || !isTrustedQrFlags(flags)
    || (input instanceof MaterialInstance && (Object.getPrototypeOf(input) !== MaterialInstance.prototype
      || input.getParameter !== MaterialInstance.prototype.getParameter))
    || item.onBeforeRender || item.onAfterRender || item.gpuStreams
    || item.morphTargets?.length || item.morphWeights?.length || item.geometry.morphTargets?.length
    || item.instanceAttributes?.length || item.instanceEmissive
    || item.environmentCube || item.inheritedClipping?.length || item.bundleGroup || item.globalClipping || item.materialClipping || isActiveCombinedDrawCarrier(item)
    || hasVoxelReflectionBinding(item) || ADVANCED_LIGHTING_BINDING in item || PRD02_ITEM_PROBE_BINDINGS in item || PRD02_ITEM_IRRADIANCE_BINDINGS in item) return false;
  if (frameKey) out.push(frameKey);
  else if (!fillStaticFrameInputs(out, device, flags, frame)) return false;
  const bindings = (input ?? material).textureBindingsSnapshot();
  let disposedBindings = 0;
  for (let i = 0; i < bindings.length; i += 1) {
    if (bindings[i]!.texture?.disposed === true) disposedBindings += 1;
  }
  out.push(
    material, material.getFeatureRevision(),
    input instanceof MaterialInstance ? input.getFeatureOverrideRevision() : 0,
    surfaceEnvironment(item)?.texture?.dimension, surfaceProbeSH(item) !== undefined,
    disposedBindings,
    material.fog, item.geometry, item.geometry.vertexBuffer.format, item.receiveShadow, item.cameraFade, item.lodFade,
    item.instanceTransforms !== undefined, item.instanceColors !== undefined, materialInstanceColorTarget(material),
    item.skinning !== undefined, item.skinning?.extraInfluences === true, item.skinning?.jointCount ?? 0,
    item.label?.startsWith("prd10.wind:") === true, item.label?.startsWith("prd10.caustics:") === true,
    velocityFramePrepared(item)
  );
  return true;
}

/** Inputs every draw of a pass shares. False when a registered feature or lobe may read more than the key holds. */
function fillStaticFrameInputs(out: unknown[], device: RenderDevice, flags: QrFlags, frame: FrameContributorContext | undefined): boolean {
  const features = shaderFeaturesFor(flags);
  for (let i = 0; i < features.length; i += 1) {
    const feature = features[i]!;
    if (!(stockSelectiveFeature(feature) || isRegisteredStockStaticForwardFeature(feature)
      || isStaticForwardShaderFeature(feature) || isOriginalPrd11InstanceEmissiveFeature(feature))) return false;
  }
  const lobes = materialLobes(flags);
  for (let i = 0; i < lobes.length; i += 1) {
    const lobe = lobes[i]!;
    if (!isRegisteredStockPrd04Lobe(lobe) && !isStaticForwardMaterialLobe(lobe)) return false;
  }
  const wetness = readRegisteredPrd07WetnessState(frame);
  out.push(
    device.generation, flags, features, lobes, isRegisteredPrd07ForwardFogActive(frame),
    wetness.wetness > 0 || wetness.rainRipples > 0 || wetness.snowCover > 0, outputAlphaPreserving(device),
    device.getDepthConvention?.()?.mode, directOutputTone(device)
  );
  return true;
}

/**
 * The frame-wide key of the pass being drawn. Its draws share it for as long as none of them can run caller code: a draw
 * with a callback or a custom participant (`tainted`), and the one after it, work it out again. Passes with equal inputs
 * share one object, which stands for all of its values.
 */
const passFeatureKey: { owner: object | undefined; key: object | undefined; tainted: boolean } = { owner: undefined, key: undefined, tainted: false };
const internedFeatureKeys = new WeakMap<RenderDevice, (readonly unknown[])[]>();
function internFeatureKey(device: RenderDevice, inputs: readonly unknown[]): object {
  let known = internedFeatureKeys.get(device);
  if (!known) internedFeatureKeys.set(device, known = []);
  const found = known.find((candidate) => sameForwardFeatureInputs(candidate, inputs));
  if (found) return found;
  if (known.length >= 16) known.shift();
  known.push(inputs);
  return inputs;
}

/** Fall back for selectors that can observe arbitrary frame state or mutate draw resources. */
export function staticForwardFeatureInputs(
  device: RenderDevice, item: RenderItem, flags: QrFlags, frame: FrameContributorContext | undefined
): readonly unknown[] | undefined {
  const out: unknown[] = [];
  return fillStaticForwardFeatureInputs(out, device, item, flags, frame) ? out : undefined;
}
/** `passFeatureKey` of this pass: everything the static program key needs beyond the item itself. */
function passFeatureInputs(owner: object, options: ForwardPassOptions, clustered: boolean, device: RenderDevice, flags: QrFlags): object | undefined {
  if (passFeatureKey.owner === owner && forwardDrawHooks.length === 0 && isReplaySafeVelocityBinder()) return passFeatureKey.key;
  const { shadowMap, environmentLighting: env, lights } = options, target = device.getRenderTarget?.(), inputs: unknown[] = [];
  let key: object | undefined;
  // Lights beyond the direct capacity that no tiles hold are picked by position and strength (`forwardPassFeatureAxes`).
  const picked = !clustered && options.clusteredLighting !== undefined && (lights?.length ?? 0) > FORWARD_DIRECT_LIGHT_CAPACITY;
  if (!picked && fillStaticFrameInputs(inputs, device, flags, options.frameContext)) {
    inputs.push(
      clustered, isSsrTarget(target), target ? !target.depthOnly && target.colorTexture.format : undefined,
      options.qualityTier ?? QUALITY_TIERS.high, options.outputColorSpace, options.nativeDepthCoverage, options.backgroundCoverage,
      forwardFogMode(options.environmentFog),
      env?.proceduralMap !== undefined,
      env?.environmentProbe !== undefined,
      env?.environmentCubeMapTexture?.texture?.dimension,
      env?.environmentMapTexture?.texture !== undefined,
      prd02IblEnvironmentAvailable(env),
      env?.environmentMapSpecularIntensity,
      shadowMap !== undefined,
      shadowMap?.cascades?.length ?? 0,
      (shadowMap?.localShadows?.slots.size ?? 0) > 0,
      shadowMap?.localShadows !== undefined && shadowMap.localShadows.strength === 0,
      shadowMap?.localShadows?.rawTexture?.texture?.format === "rgba16f",
      shadowMap?.localShadows?.pcss !== undefined,
      shadowMap?.pointLight !== undefined && shadowMap.pointLight.strength !== 0,
      shadowMap?.spotLight !== undefined && shadowMap.spotLight.strength !== 0
    );
    for (const light of lights ?? []) inputs.push(light.kind, light.castsShadow === true, (light as LocalShadowedLight).localShadowSlot !== undefined);
    key = internFeatureKey(device, inputs);
  }
  passFeatureKey.owner = owner;
  passFeatureKey.key = key;
  return key;
}

const coreProviderFlags: QrFlags = {
  values: Object.freeze({ A3D_QR_CORE: true }),
  on: (name) => name === "A3D_QR_CORE"
};
interface TrustedSelectiveCompiler {
  readonly provider: ReturnType<typeof programCacheSlot.get>;
  readonly cacheModule: typeof import("./program/ProgramCache");
  readonly webgl: typeof import("./WebGL2Device");
  readonly compile: NonNullable<RenderDevice["compileAsync"]>;
}
let trustedSelectiveCompiler: TrustedSelectiveCompiler | undefined;
let selectiveCompilerLoading = false;
let selectiveCompilerUnavailable = false;

/**
 * Authenticate the actual lane provider without invoking it or importing the
 * generator on unrelated frames. C-02 is single-assignment. If the lane
 * module resolves successfully, its own `provide` succeeded; if an arbitrary
 * provider was installed first, the guarded import fails on the already
 * provided C-07 slot before changing any slot.
 */
function selectiveCompilerFor(cache: ProgramCacheLike, device: RenderDevice): TrustedSelectiveCompiler | "pending" | "unavailable" {
  if (!programCacheSlot.provided || !instanceBufferSlot.provided || !frameUniformsSlot.provided || !webgl2DeviceHost(device)) return "unavailable";
  const discovery = Object.getOwnPropertyDescriptor(programCacheSlot, SELECTIVE_CACHE_DISCOVERY);
  try {
    if (!discovery || !WeakSet.prototype.has.call(discovery.value, cache)) return "unavailable";
  } catch {
    return "unavailable";
  }
  const provider = programCacheSlot.get(coreProviderFlags);
  if (provider === programCacheSlot.stub) return "unavailable";
  if (trustedSelectiveCompiler) return trustedSelectiveCompiler.provider === provider ? trustedSelectiveCompiler : "unavailable";
  if (selectiveCompilerUnavailable) return "unavailable";
  if (!selectiveCompilerLoading) {
    selectiveCompilerLoading = true;
    void import("./lanes/prd01.js")
      .then(() => Promise.all([import("./program/ProgramCache.js"), import("./WebGL2Device.js")]))
      .then(([cacheModule, webgl]) => {
        const compile: unknown = Object.getOwnPropertyDescriptor(webgl.WebGL2Device.prototype, "compileAsync")?.value;
        if (programCacheSlot.get(coreProviderFlags) !== provider || typeof compile !== "function") {
          selectiveCompilerUnavailable = true;
          return;
        }
        trustedSelectiveCompiler = { provider, cacheModule, webgl, compile: compile as NonNullable<RenderDevice["compileAsync"]> };
      })
      .catch(() => { selectiveCompilerUnavailable = true; });
  }
  return "pending";
}

/** Do not invoke a custom device's compiler or an instrumented replacement. */
function selectiveCompilerMatchesDevice(compiler: TrustedSelectiveCompiler, device: RenderDevice): boolean {
  const prototype = compiler.webgl.WebGL2Device.prototype;
  return Object.getPrototypeOf(device) === prototype &&
    Object.getOwnPropertyDescriptor(device, "compileAsync") === undefined &&
    Object.getOwnPropertyDescriptor(prototype, "compileAsync")?.value === compiler.compile;
}

/** Registers a per-draw uniform hook; returns its unregister function. A duplicate id throws. */
export function registerForwardDrawHook(hook: ForwardDrawHook): () => void {
  if (forwardDrawHooks.some((entry) => entry.id === hook.id)) throw new Error(`FORWARD_DRAW_HOOK_DUPLICATE:${hook.id}`);
  forwardDrawHooks.push(hook);
  advanceCasterInputEpoch();
  return () => {
    const index = forwardDrawHooks.indexOf(hook);
    if (index >= 0) forwardDrawHooks.splice(index, 1);
    advanceCasterInputEpoch();
  };
}

/**
 * Run the registered forward draw hooks for a depth or shadow draw of `item`: each hook binds through `set` exactly as
 * it does on the forward draw, and only uniforms `shader` reflects are kept. A masked depth draw uses this so a hook that
 * writes an alpha input (`u_baseColor`, `u_alphaCutoff`, a base-colour map) cuts the shadow the way it cuts the surface.
 */
export function applyForwardDrawHooksToDepth(item: RenderItem, shader: RenderShaderProgram, set: (name: string, value: UniformValue) => void): void {
  if (forwardDrawHooks.length === 0) return;
  const reflected = shader.reflection.uniforms;
  for (const hook of forwardDrawHooks) hook.bind(item, shader, (name, value) => { if (reflected.has(name)) set(name, value); });
}

export interface RenderItemDrawRange {
  readonly start: number;
  readonly count: number;
}

export interface RenderItemInstanceAttribute {
  readonly shaderName: string;
  readonly components: 1 | 2 | 3 | 4;
  readonly data: Float32Array | readonly number[];
  readonly normalized?: boolean;
  readonly divisor?: number;
  /** Float elements per record and field offset within a shared source. */
  readonly stride?: number;
  readonly offset?: number;
}

/**
 * What a render item can be shaded with: a `Material` (or one of its subclasses), or a material instance,
 * which is a set of per-object parameter overrides on top of a shared base material.
 */
export type RenderMaterial = Material | MaterialInstance;

export interface SkinningPaletteBinding {
  readonly jointCount: number;
  readonly matrices: Float32Array;
  /**
   * Second influence set for eight-influence skinning. Only meaningful when the
   * geometry carries `joints1`/`weights1` attributes and the material uses an
   * eight-influence shader.
   */
  readonly extraInfluences?: boolean;
}

/** Which GPU path carried the joint palette for a submission. */
export type SkinningPalettePath = "uniform-array" | "data-texture";

export interface SkinningPaletteDiagnostics {
  readonly submissions: number;
  readonly jointsUploaded: number;
  readonly maxJointCount: number;
  readonly uniformArraySubmissions: number;
  readonly dataTextureSubmissions: number;
  readonly eightInfluenceSubmissions: number;
  readonly cpuFallbackCount: number;
  readonly maxUniformJoints: number;
  /**
   * Per-mesh palette decision (bounded: the first 64 submissions; overflow counted in
   * `decisionOverflow`). Each entry carries the CPU-fallback reason code so a claim about
   * which path carried a rig rests on observed decisions, not inference.
   */
  readonly decisions: readonly SkinningPaletteDecisionRecord[];
  readonly decisionOverflow: number;
}

/** One observed joint-palette decision for a submitted skinned mesh. */
export interface SkinningPaletteDecisionRecord {
  readonly label: string;
  readonly jointCount: number;
  readonly path: SkinningPalettePath | "cpu";
  readonly reason: SkinningCpuFallbackReason;
  readonly cpuFallback: boolean;
}

/** Joints addressable through the uniform-array palette. Re-exported for shaders. */
export const MAX_UNIFORM_SKINNING_JOINTS = SHADER_MAX_UNIFORM_SKINNING_JOINTS;

/**
 * Upper bound on joints per skin, using the data-texture palette path.
 *
 * Chosen to stay well inside a 1024-wide RGBA32F texture (1024 joints = 4096 texels =
 * a 1024x4 texture) while covering rigs far beyond anything the uniform path allows.
 */
export const MAX_SKINNING_JOINTS = 1024;



export const MAX_GPU_MORPH_VERTICES = 64;
export const MAX_GPU_MORPH_TARGETS = 4;
export const MAX_GPU_INSTANCES = 64;

export interface ProjectedSpotIssue {
  readonly reason: string;
  readonly message: string;
  readonly viewId: string | number;
  readonly frameIndex: number;
}

interface ForwardProjectedSpotCache {
  readonly packet: ProjectedSpotBindings;
  readonly selection: PackedLightsWithSelection;
  readonly lights: readonly CollectedLight[];
  readonly source: readonly CollectedLight[] | undefined;
  readonly shadow: ForwardPassOptions["shadowMap"];
  readonly sourceCurrent: () => boolean;
}

/** Shared by every forward segment in one renderer view and device frame. */
export interface ForwardProjectedSpotFrame {
  readonly identity: ProjectedSpotFrameIdentity;
  readonly resolveResource: (asset: unknown) => ProjectedSpotResource<unknown> | undefined;
  readonly onUnsupported: (issue: ProjectedSpotIssue) => void;
  readonly leases: Set<ProjectedSpotFrameLease>;
  cache?: ForwardProjectedSpotCache;
}

/** Per-frame state, shared with the post executor; never shared across frames. */
export interface SelectiveBloomFrame {
  enabled: boolean;
  valid: boolean;
  /** The first stable reason this frame's signal became unusable (reported as POST_SELECTIVE_BLOOM_UNAVAILABLE:<reason>). */
  invalidReason?: string;
  maxRadiance?: number;
  preparedKeys?: ReadonlySet<string>;
  readonly weights?: WeakMap<RenderItem, number>;
  /** Set by the renderer: turns the signal attachment's draw buffer on or off on the frame's target (see `setSelectiveSignalDrawBuffer`). */
  setSignalWrite?: (enabled: boolean) => void;
}

/** Mark a selective frame unusable; the first reason is kept, and the signal buffer goes off so later ordinary draws stay valid. */
export function invalidateSelectiveBloomFrame(frame: { valid: boolean; invalidReason?: string; setSignalWrite?: (enabled: boolean) => void }, reason: string): void {
  if (frame.valid) {
    frame.invalidReason = reason;
    frame.setSignalWrite?.(false);
  }
  frame.valid = false;
}

/**
 * Why one draw cannot write the separate signal, or null. Reads only data and
 * authenticated stock implementations; never invokes an item or material callback.
 */
function selectiveDrawDecline(item: RenderItem): string | null {
  const material = item.material;
  if (!stockSelectiveMaterial(material)) return "material-program";
  if (item.onBeforeRender || item.gpuStreams || item.skinning || item.morphTargets || item.morphWeights ||
      item.instanceTransforms || item.instanceAttributes || (item as RenderItem & { multiDraw?: unknown }).multiDraw) return "draw-producer";
  const state = material.renderState;
  if (blendStateIsTransparent(state) || state.alphaToCoverage || renderStateHasExtendedCommandFields(state) || !stockArrayMatches(state.colorWrite, [true, true, true, true]) ||
      isTransmissionRenderItem(item)) return "transparent-or-transmission";
  return null;
}

/**
 * The first data-only reason a draw in `items` cannot write the separate signal, or null. The renderer asks before it commits a
 * frame to the second-attachment target, so a request the forward pass would decline later (an instanced, skinned, transparent
 * or non-stock draw) never pays for that target. A subset of what `prepareSelectiveBloom` checks: it never declines a frame the
 * later check would accept.
 */
export function selectiveItemsDecline(items: readonly RenderItem[]): string | null {
  for (const item of items) {
    const reason = selectiveDrawDecline(item);
    if (reason) return reason;
  }
  return null;
}

export interface ForwardPassOptions {
  readonly sorting?: RenderQueueSortOptionsFor<RenderItem>;
  readonly items: readonly RenderItem[];
  /** @internal Report an actual forward draw skipped while a generated program is pending. */
  readonly onPendingProgramDraw?: (draw: PendingProgramDraw) => void;
  /** @internal One-off passes (frame capture) compile a missing program variant in this call instead of skipping the draw. */
  readonly blockOnPrograms?: boolean;
  /** @internal Sorting camera when it differs from the shading camera. */
  readonly sortCameraPosition?: readonly [number, number, number];
  /** @internal Renderer-owned weighted accumulation or revealage submission. */
  readonly weightedTransparency?: { readonly phase: WeightedTransparencyPhase; readonly bindings: WeightedTransparencyBindings };
  /** Renderer-owned opaque depth/coverage pair for the native depth-of-field route. */
  readonly nativeDepthCoverage?: { readonly assertCurrent: () => void };
  /** The current frame's owner-scoped contributor resources, when available. */
  readonly frameContext?: FrameContributorContext;
  /** Internal renderer-owned lifetime and diagnostic scope for this view. */
  readonly photometricFrame?: {
    readonly identity: PhotometricFrameIdentity;
    readonly resources: PhotometricFrameResources;
    readonly leases: PhotometricFrameLease[];
    readonly onUnsupported: (issue: PhotometricProfileIssue) => void;
  };
  /** Internal renderer-owned pool for WebGPU clustered-forward light textures. */
  readonly clusteredLighting?: ClusteredForwardLightingOptions;
  readonly clusteredLightingPool?: ClusteredForwardTexturePool;
  /** Internal per-view projected-light admission, cache and frame leases. */
  readonly projectedSpotFrame?: ForwardProjectedSpotFrame;
  readonly lights?: readonly CollectedLight[];
  readonly environmentLighting?: EnvironmentLightingOptions;
  readonly environmentFog?: ForwardEnvironmentFogOptions | false;
  readonly inputColorResource?: string;
  readonly shadowMap?: ForwardShadowMapOptions;
  /** The scene group; per-item snapshots take precedence. */
  readonly globalClipping?: ClippingGroupInput;
  /** Per-material group override; matches the depth-pass precedence. */
  readonly materialClippingFor?: (item: RenderItem) => ClippingGroupInput | undefined;
  /** Renderer already ran a per-item resolver while preparing this pass. */
  readonly disableCombinedDraw?: boolean;
  readonly clippingPlaneLimit?: number;
  readonly cameraPosition?: readonly [number, number, number];
  readonly cameraViewMatrix?: Float32Array | readonly number[];
  readonly cameraViewProjectionMatrix?: Float32Array | readonly number[];
  /** Clip range of the supplied camera projection, independent of the backend. */
  readonly projectionClipRange?: "minus-one-to-one" | "zero-to-one";
  readonly outputColorSpace?: "linear" | "srgb";
  readonly shaderLibrary?: ShaderLibrary;
  /**
   * C-02 material/feature context tier (`MaterialFeatureContext.tier`). The
   * app's quality controller supplies this under `A3D_QR_CORE=v2` (lane 15
   * wiring Q-15-*); defaults to the High tier when unset.
   */
  readonly qualityTier?: AuraQualityTierSettings;
  /** `material.custom` view/projection built-ins when the camera only exposed a combined view-projection (see `CameraLike.shaderViewMatrix`). */
  readonly customFrameCamera?: {
    readonly viewMatrix?: Float32Array | readonly number[];
    readonly projectionMatrix?: Float32Array | readonly number[];
  };
  /** C-08: fields of the AuraFrame UBO the options above do not already carry. */
  readonly auraFrameCamera?: {
    readonly projectionMatrix?: Float32Array | readonly number[];
    readonly near?: number;
    readonly far?: number;
    readonly projection?: "perspective" | "orthographic";
    readonly previousViewProjectionMatrix?: Float32Array | readonly number[];
  };
  /** C-40 exposure placeholder (default 1) until the output-options surface lands. */
  readonly exposure?: number;
  /** Seconds for `u_resolutionFarTime.w`; default 0. */
  readonly timeSeconds?: number;
  /**
   * C-05 (§6.5): the HDR target carries a BACKGROUND_COVERAGE attachment, so
   * generated programs write `outCoverage` at MRT location 1. Pass-owned;
   * applied to every generated program in the pass.
   */
  readonly backgroundCoverage?: boolean;
  /** Internal, capability-checked signal attachment; absent on ordinary frames. */
  readonly selectiveBloom?: SelectiveBloomFrame;
  /**
   * §9.1 split (C-05): the v2 frame runs several forward passes; the
   * RenderGraph requires unique names and single-producer writes, so each
   * phase pass declares its own name + write resource and optional extra
   * reads for ordering. `writes` defaults to `["color"]`.
   */
  readonly framePass?: { readonly name: string; readonly reads?: readonly string[]; readonly writes?: readonly string[] };
}

interface ForwardPhotometricBinding {
  readonly packet: PhotometricProfileBindings;
  readonly selection: PackedLightsWithSelection;
  readonly lease: PhotometricFrameLease;
  readonly sourceCurrent: () => boolean;
  active: boolean;
}

interface ForwardProjectedSpotBinding extends ForwardProjectedSpotCache { active: boolean; }

const specializedLightPrograms = new WeakSet<RenderShaderProgram>();

function supportsSpecializedLights(material: Material, device: RenderDevice): boolean {
  return material instanceof PortableShaderMaterial
    ? material.graphMaterial && material.graphSourcesPristine && material.graphLightingModel === "metallic-roughness"
    : device.kind === "webgl2" && LEGACY_PBR_DETAIL_SHADERS.has(material.shaderKey);
}

function projectedSpotItemSupported(item: RenderItem): boolean {
  return item.geometry.topology === "triangles" && !item.skinning && !item.morphTargets && !item.morphWeights &&
    !item.geometry.morphTargets?.length && !item.instanceTransforms && !item.instanceColors && !item.instanceAttributes &&
    (item.instanceCount === undefined || item.instanceCount === 1) && !isEngineBatchInstanceItem(item) &&
    !item.geometry.vertexBuffer.format.streams.some((stream) => stream.stepMode === "instance");
}

/** Conservative count: a vertex-stage sampler also consumes a numbered unit. */
function projectedSamplerBudgetAvailable(device: RenderDevice, shader: RenderShaderProgram): boolean {
  const limit = device.info.maxFragmentTextureUnits ?? (device.kind === "webgpu" ? 16 : undefined);
  if (!Number.isSafeInteger(limit) || limit! < 1) return false;
  const samplerTypes = new Set([0x8b5e, 0x8b5f, 0x8b60, 0x8b62, 0x8dc1, 0x8dc4, 0x8dc5,
    0x8dca, 0x8dcb, 0x8dcc, 0x8dcf, 0x8dd2, 0x8dd3, 0x8dd4, 0x8dd7].map(String));
  let count = 0;
  for (const detail of shader.reflection.uniformDetails.values()) {
    if (/sampler/i.test(detail.type) || samplerTypes.has(detail.type)) count += detail.arraySize ?? 1;
  }
  return count > 0 && count <= limit!;
}

export interface EnvironmentLightingOptions {
  readonly color: readonly [number, number, number];
  readonly intensity: number;
  readonly proceduralMap?: ProceduralEnvironmentMapLightingOptions;
  readonly environmentMapTexture?: TextureBinding;
  readonly environmentCubeMapTexture?: TextureBinding;
  readonly environmentMapIntensity?: number;
  readonly environmentMapSpecularIntensity?: number;
  readonly environmentMapRotation?: number;
  readonly environmentOrientation?: import("@aura3d/scene").EnvironmentRotation;
  readonly environmentProbeBlend?: { readonly next: EnvironmentProbe; readonly weight: number };
  readonly environmentMapMipCount?: number;
  readonly environmentMapEncoding?: "srgb" | "rgbe" | "linear";
  readonly environmentBrdfLutTexture?: TextureBinding;
  /**
   * E3 stage-2b: the bound C-09 probe (cube + SH9) for the PRD-02 IBL
   * uniform pack. Set by `renderer/Background` only under the E3
   * conjunction; absent/null everywhere else, where no code reads it.
   */
  readonly environmentProbe?: EnvironmentProbe | null;
  /**
   * LIGHT-05/08: authored hemisphere lights as a directional sky/ground pair (linear rgb, premultiplied by
   * intensity; `direction` is the light's unit up). `color`/`intensity` already include the pair's flat mean
   * (mean(sky, ground), its horizontal-normal value) so every program that reads only the ambient scalar keeps the
   * hemisphere; the PRD-02 IBL pack (`applyPrd02EnvironmentUniforms`) takes that mean back out of the ambient and
   * binds the pair to `u_hemiSky`/`u_hemiGround`/`u_hemiDirection`, which the chunk evaluates per normal.
   */
  readonly hemisphere?: {
    readonly probeSH?: Float32Array;
    readonly sky: readonly [number, number, number];
    readonly ground: readonly [number, number, number];
    readonly direction: readonly [number, number, number];
  } | null;
}

export interface ProceduralEnvironmentMapLightingOptions {
  readonly skyColor: readonly [number, number, number];
  readonly horizonColor: readonly [number, number, number];
  readonly groundColor: readonly [number, number, number];
  readonly specularColor: readonly [number, number, number];
  readonly intensity: number;
  readonly specularIntensity: number;
}

export type ForwardEnvironmentFogMode = "linear" | "exponential" | "exponential-squared";

export interface ForwardEnvironmentFogOptions {
  /** Eye-space depth by default. Radial measures distance from the camera. */
  readonly depth?: "view" | "radial";
  /** Linear fog eases with smoothstep by default. */
  readonly interpolation?: "smooth" | "linear";
  readonly mode: ForwardEnvironmentFogMode;
  readonly color: readonly [number, number, number];
  readonly near: number;
  readonly far: number;
  readonly density: number;
  readonly heightFalloff?: number;
  readonly heightReference?: number;
  readonly maxOpacity?: number;
  /**
   * A5 volumetric inscatter (muse3jsparity-PRD). 0/absent reproduces the
   * legacy fog path exactly; the forward pass binds these only when the
   * program declares them.
   */
  readonly volumetricIntensity?: number;
  /** World-space direction TOWARD the dominant volumetric light. */
  readonly volumetricLightDirection?: readonly [number, number, number];
  /** Linear RGB of the dominant volumetric light. */
  readonly volumetricLightColor?: readonly [number, number, number];
}

export interface ForwardShadowMapOptions {
  readonly lightId?: string;
  readonly texture: TextureBinding;
  readonly lightMatrix: Float32Array | readonly number[];
  readonly strength?: number;
  readonly bias?: number;
  readonly slopeBias?: number;
  /**
   * World-space receiver offset along the surface normal before projection
   * (three.js `shadow.normalBias`). Bound only to programs that declare
   * `u_shadowMapNormalBias` (the generated `shadow_forward` chunk); the
   * legacy shader ignores it.
   */
  readonly normalBias?: number;
  readonly texelSize?: readonly [number, number];
  readonly filterKernel?: ShadowFilterKernel;
  /**
   * PCF tap-count cap (32 / 16 / 8). A kernel with more taps is reduced to this many at upload; a kernel
   * within the cap, and an unset tier, are used as authored (PRD-2 WP-3, `shadows/ShadowFilterTier.ts`).
   */
  readonly pcfTapTier?: ShadowPcfTapTier;
  readonly pointLight?: ForwardPointShadowMapOptions;
  /**
   * B1 spot shadow path (muse3jsparity-PRD): perspective spot shadow uniforms.
   * Bound only when the program declares the `u_spotShadow*` uniforms, so
   * existing programs render exactly as before.
   */
  readonly spotLight?: ForwardSpotShadowMapOptions;
  /**
   * Sun cascades: 2..4 maps with one texture each, or 5..8 levels of a packed `shadows.vsm` clipmap where cascade `i`
   * lives in the left (`i` even) or right (`i` odd) half of texture `i >> 1` (cascades `2k` and `2k + 1` share one
   * `texture`, which is twice as wide as tall). Matrices and `texelSize` stay level-local in both layouts.
   */
  readonly cascades?: readonly ForwardShadowCascadeOptions[];
  /**
   * Set on one level of a packed `shadows.vsm` clipmap: this map is the left (0) or right (1) half of `texture`, and
   * `lightMatrix` / `texelSize` describe the level alone. Cascade receivers map each tap into the half; every stock
   * single-map receiver gets `u_shadowMapPacked` (1 left, 2 right) and clamps each tap to the half
   * (`shadows/PackedSunMap.ts`). A third-party shader without that uniform gets the matrix and texel size remapped into
   * the half instead and a one-time SHADOW_PACKED_RECEIVER_UNCLAMPED warning (`forward/Lighting.ts`).
   */
  readonly packedHalf?: 0 | 1;
  /**
   * GU47 eint (E-B handoff EB-3): set on every PRD-02 bridge frame (`shadows/Prd02ShadowBridge.ts`). The map above
   * is then the sun's, so spot / point casters never sample it; casters that got PRD-02 atlas tiles sample those
   * in the generated forward program, the others render unshadowed (`forwardShadedLights`).
   */
  readonly localShadows?: ForwardLocalShadowOptions;
  /**
   * Contact-hardening filter of this map (PCSS, `shadows/ContactHardening.ts`): receivers that declare `u_shadowPcss`
   * search for occluders and widen the penumbra with the distance to them. Unset keeps the fixed `filterKernel`.
   */
  readonly pcss?: import("./shadows/ContactHardening").ContactHardeningReceiver;
}

/** Most PRD-02 local-light atlas tiles a frame binds (`shadows/ShadowSystem.ts` MAX_LOCAL_TILES). */
export const MAX_FORWARD_LOCAL_SHADOW_TILES = MAX_LOCAL_SHADOW_LIGHTS;

/** PRD-02 local-light shadow tiles for the forward pass (GU47 eint EB-3). */
export interface ForwardLocalShadowOptions {
  /** Per slot [occlusion gain, signed depth bias, normal bias, flags (1 explicit depth, 2 world normal)]. */
  readonly receivers?: Float32Array;
  /**
   * First atlas tile of each shadowed spot / point light, keyed by the frame's collected light. A point light owns
   * six consecutive tiles (faces +X, -X, +Y, -Y, +Z, -Z). Empty when no local tile was rendered this frame.
   */
  readonly slots: ReadonlyMap<CollectedLight, number>;
  /** The local-light depth atlas with a compare sampler; set whenever `slots` is not empty. */
  readonly texture?: TextureBinding;
  /** Raw nearest-sampled atlas for portable shaders; `texture` remains the compare binding. */
  readonly rawTexture?: TextureBinding;
  /** Atlas edge in px. */
  readonly atlasSize: number;
  /** MAX_FORWARD_LOCAL_SHADOW_TILES column-major mat4: world -> tile [0,1]^3 (the tiles' sampling view-projections). */
  readonly matrices: Float32Array;
  /** MAX_FORWARD_LOCAL_SHADOW_TILES vec4: tile rect in the atlas (u0, v0, du, dv). */
  readonly rects: Float32Array;
  /** 8 floats (2 vec4, tile i at [i]): world size of one tile texel per unit of tile-axis depth, 2 tan(fov / 2) / tile px. */
  readonly texelScale: Float32Array;
  readonly strength: number;
  /** Receiver depth bias toward the light, in tile texels: `biasTexels + slopeBiasTexels * tan(incidence)`. */
  readonly biasTexels: number;
  readonly slopeBiasTexels: number;
  /** Receiver offset along its normal before the lookup, in tile texels. */
  readonly normalBiasTexels: number;
  /**
   * Area-light PCSS per tile (`shadows/AreaShadowPcss.ts`, 48 floats = 2 vec4 per tile): the emitter's half axes in
   * atlas UV at unit depth and the limits / two-sided marker. Set when a rect light holds a slot; programs shading
   * such a light then select `AREA_SHADOW_PCSS_FEATURE` and sample the raw atlas.
   */
  readonly pcss?: Float32Array;
}

/**
 * GU47 eint (EB-3): the lights as the forward programs see them. On a PRD-02 bridge frame (`localShadows` set) a
 * shadow-casting spot / point light keeps lighting but drops its `castsShadow` gate (the bound forward map is the
 * sun's), and carries `localShadowSlot` when it got atlas tiles. Any other frame returns `lights` itself.
 */
export function forwardShadedLights(
  lights: readonly CollectedLight[] | undefined,
  localShadows: ForwardLocalShadowOptions | undefined,
  standalone?: Pick<ForwardShadowMapOptions, "pointLight" | "spotLight">
): readonly CollectedLight[] {
  if (!lights) return [];
  if (!localShadows) return resolveAreaLightTextures(lights);
  let changed = false;
  const shaded = lights.map((light): CollectedLight => {
    if (!light.castsShadow || (light.kind !== "spot" && light.kind !== "point" && light.kind !== "rect-area")) return light;
    const slot = localShadows.slots.get(light);
    // A light not in the local atlas can still own the independent legacy map.
    const legacy = light.kind === "point" ? standalone?.pointLight : light.kind === "spot" ? standalone?.spotLight : undefined;
    if (slot === undefined && legacy && legacy.strength !== 0 && legacy.lightPosition?.length === 3
      && isFiniteArrayLike(legacy.lightPosition) && graphShadowPositionMatches(light.position, legacy.lightPosition)
      && (light.kind !== "spot" || (standalone?.spotLight?.lightDirection?.length === 3
        && isFiniteArrayLike(standalone.spotLight.lightDirection) && graphShadowDirectionMatches(light.direction, standalone.spotLight.lightDirection)))) return light;
    changed = true;
    const out: LocalShadowedLight = { ...light, castsShadow: false, ...(slot === undefined ? {} : { localShadowSlot: slot }) };
    return out;
  });
  // One area-light emission texture per frame; any other textured area light emits its average colour (warned once).
  return resolveAreaLightTextures(changed ? shaded : lights);
}

export interface ForwardShadowCascadeOptions {
  readonly blendStart?: number;
  readonly index: number;
  readonly near: number;
  readonly far: number;
  readonly shadowMap: Omit<ForwardShadowMapOptions, "cascades">;
}

export interface ForwardPointShadowMapOptions {
  readonly lightId?: string;
  readonly texture: TextureBinding;
  readonly lightPosition: readonly [number, number, number];
  readonly range: number;
  readonly faceMatrices: Float32Array | readonly number[];
  readonly faceRects: Float32Array | readonly number[];
  readonly strength?: number;
  readonly bias?: number;
  readonly slopeBias?: number;
  readonly texelSize?: readonly [number, number];
  readonly filterKernel?: ShadowFilterKernel;
}

type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number
];

export const MAX_FORWARD_SHADOW_PCF_SAMPLES = 32;

const INSTANCE_MATRIX_ATTRIBUTE_NAMES = [
  "a_instanceMatrix0",
  "a_instanceMatrix1",
  "a_instanceMatrix2",
  "a_instanceMatrix3"
] as const;

type NativeForwardPointDevice = NativePointQuadDevice & {
  getNativePointViewport(): WebGPUNativePointViewport;
  drawNativePointQuads: NonNullable<RenderDevice["drawNativePointQuads"]>;
};

function isNativePointQuadDevice(device: RenderDevice): device is NativeForwardPointDevice {
  const candidate = device as Partial<NativeForwardPointDevice>;
  return device.kind === "webgpu" && typeof candidate.getNativePointViewport === "function"
    && typeof candidate.getNativePointLimits === "function" && typeof candidate.createNativePointBuffer === "function"
    && typeof candidate.assertNativePointBufferStamp === "function" && typeof candidate.retireNativePointBuffer === "function"
    && typeof candidate.onNativePointInvalidated === "function" && typeof candidate.drawNativePointQuads === "function";
}

interface CombinedForwardSubmission {
  readonly items: readonly RenderItem[];
  readonly run: CombinedDrawPlanRun;
  readonly staged: StagedCombinedDrawData;
  readonly texture: Texture;
  readonly textureRevision: number;
  readonly rows: readonly Float32Array[];
  attempted: boolean;
}

/** Initial lit admission only shares a plain ambient environment, not probes or shadows. */
function combinedPbrEnvironmentSafe(options: ForwardPassOptions): boolean {
  if (options.shadowMap || options.environmentFog || (options.lights?.length ?? 0) !== 0) return false;
  const environment = options.environmentLighting;
  if (!environment) return true;
  try {
    if (Object.getPrototypeOf(environment) !== Object.prototype || Reflect.ownKeys(environment).some((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(environment, key);
      return (key !== "color" && key !== "intensity") || !descriptor || !!descriptor.get || !!descriptor.set;
    })) return false;
    return Array.isArray(environment.color) && environment.color.length === 3
      && environment.color.every(Number.isFinite) && Number.isFinite(environment.intensity);
  } catch { return false; }
}

interface RetainedExtMapSnapshot {
  readonly binding: TextureBinding;
  readonly ox: number;
  readonly oy: number;
  readonly sx: number;
  readonly sy: number;
  readonly rotation: number;
}

interface RetainedUniformSlot {
  readonly map: Map<string, UniformValue>;
  mode: "none" | "generated" | "portable";
  paramSnapshot: ReadonlyMap<string, RecursiveUniformValue> | undefined;
  features: ProgramFeatures | undefined;
  textures: readonly TextureBinding[] | undefined;
  extMapSnapshots: readonly RetainedExtMapSnapshot[] | undefined;
  portableParamSnapshot: ReadonlyMap<string, RecursiveUniformValue> | undefined;
  portableLastValues: Map<string, RecursiveUniformValue> | undefined;
  portableParamKeys: Set<string> | undefined;
  portableFloatKeys: Set<string> | undefined;
  keyMask: number;
  envLighting: EnvironmentLightingOptions | undefined;
  envCube: TextureBinding | undefined;
  itemFog: ForwardEnvironmentFogOptions | false | undefined;
  shadowCascades: number;
  blackboardSize: number;
  flags: QrFlags | undefined;
  expectedSize: number;
}

const EMPTY_PASS_READS: readonly string[] = Object.freeze([]);
const DEFAULT_PASS_WRITES: readonly string[] = Object.freeze(["color"]);

function generatedMapsBitmask(maps: ProgramFeatures["maps"]): number {
  return (
    (maps.baseColor ? 1 : 0) |
    (maps.normal ? 2 : 0) |
    (maps.metallicRoughness ? 4 : 0) |
    (maps.occlusion ? 8 : 0) |
    (maps.emissive ? 16 : 0) |
    (maps.diffuseRoughness ? 32 : 0) |
    (maps.bump ? 64 : 0)
  );
}

function sameGeneratedSlotFeatures(a: ProgramFeatures | undefined, b: ProgramFeatures | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.lighting !== b.lighting ||
    a.alphaMode !== b.alphaMode ||
    a.shadows.contact !== b.shadows.contact ||
    generatedMapsBitmask(a.maps) !== generatedMapsBitmask(b.maps) ||
    a.extensions.length !== b.extensions.length
  ) {
    return false;
  }
  for (let i = 0; i < a.extensions.length; i += 1) {
    const ea = a.extensions[i]!;
    const eb = b.extensions[i]!;
    if (ea.lobe !== eb.lobe || ea.maps.length !== eb.maps.length) return false;
  }
  const fa = a.features;
  const fb = b.features;
  return (
    fa[PRD02_IBL_FEATURE] === fb[PRD02_IBL_FEATURE] &&
    fa[PRD02_LOCAL_PROBE_FEATURE] === fb[PRD02_LOCAL_PROBE_FEATURE] &&
    fa[PRD02_IRRADIANCE_VOLUME_FEATURE] === fb[PRD02_IRRADIANCE_VOLUME_FEATURE] &&
    fa[SELECTIVE_BLOOM_FEATURE] === fb[SELECTIVE_BLOOM_FEATURE] &&
    fa["prd04.tangentFrame"] === fb["prd04.tangentFrame"] &&
    fa[PROGRAM_LAMBERT_FEATURE] === fb[PROGRAM_LAMBERT_FEATURE] &&
    fa[PROGRAM_TRANSPARENCY_FEATURE] === fb[PROGRAM_TRANSPARENCY_FEATURE]
  );
}

export const forwardProgramPreflights = new WeakMap<RenderPass, (context: RenderPassContext) => void>();

export class ForwardPass extends BaseRenderPass {
  private static readonly shaderCaches = new WeakMap<RenderDevice, WeakMap<ShaderLibrary, ShaderCacheRecord>>();
  private static readonly staticPairDrawItem = ForwardPass.prototype.drawItem;
  private static readonly staticPairGetShader = ForwardPass.prototype.getShader;
  private static readonly staticPairProgramFeatures = ForwardPass.prototype.programFeaturesFor;
  private readonly materialBinding = new MaterialBinding();
  private readonly shaderLibrary: ShaderLibrary;
  private _skinningPaletteUploads?: SkinningPaletteUploadManager;
  private get skinningPaletteUploads(): SkinningPaletteUploadManager {
    return this._skinningPaletteUploads ??= new SkinningPaletteUploadManager();
  }
  private staticPairAuraFrame: RenderBuffer | null = null;
  private clusteredLighting: ClusteredForwardLightingResources | null = null;
  private generatorProgramCache: ProgramCacheLike | undefined;

  // PRD-01 Phase 6 (submission performance): device-keyed pools — ForwardPass
  // instances are rebuilt per frame/segment, so pass-level caches would never
  // hit. Keyed by device they survive pass reconstruction (same precedent as
  // `shaderCaches`) and die with the device.
  private static readonly pipelineCaches = new WeakMap<RenderDevice, Map<string, RenderPipeline>>();
  private static readonly shaderLastPipelines = new WeakMap<RenderShaderProgram, {
    device: RenderDevice;
    vertexFormat: VertexFormat;
    topology: string;
    renderState: RenderState;
    attrs: readonly string[];
    flipKind: number;
    coverage: boolean;
    weighted: string;
    reversedDepth: boolean;
    pipeline: RenderPipeline;
  }>();
  private static readonly pointArenas = new WeakMap<NativePointQuadDevice, { readonly arena: NativePointQuadArena; failure?: unknown }>();
  private static readonly uniformPacketPools = new WeakMap<RenderDevice, {
    free: Map<string, UniformValue>[];
    used: Map<string, UniformValue>[];
    normalFree: Float32Array[];
    normalUsed: Float32Array[];
    passEpoch: number;
    retainedSlots: WeakMap<RenderShaderProgram, WeakMap<RenderMaterial, {
      epoch: number;
      cursor: number;
      slots: RetainedUniformSlot[];
    }>>;
  }>();
  // SI-3: one owner-keyed slot allocator per device, shared by every ForwardPass (opaque pass, interleaved
  // transparent segments, mirror/probe views), so an instanced item keeps its buffer across passes and frames.
  private static readonly instanceSlotAllocators = new WeakMap<RenderDevice, InstanceSlotAllocator<InstanceBufferLike>>();
  private static readonly instanceTextureAllocators = new WeakMap<RenderDevice, InstanceSlotAllocator<InstanceTextureSlot>>();
  private static readonly vertexFormatIds = new WeakMap<VertexFormat, number>();
  private static nextVertexFormatId = 1;
  private static readonly renderStateIds = new WeakMap<RenderState, number>();
  private static nextRenderStateId = 1;
  private static readonly requiredAttributeIds = new WeakMap<readonly string[], number>();
  private static nextRequiredAttributeId = 1;
  // threejs-parity SH-02: frame target dims for `u_resolution`, captured in
  // execute() because drawItem() does not carry the pass context.
  private frameWidth = 0;
  private frameHeight = 0;
  private spriteFrameCamera: { readonly view: Float32Array; readonly projection: Float32Array; readonly viewProjection: Float32Array } | undefined;
  // WP-4: which view this pass renders, so the contact-shadow mask binds only to the main camera's draws (one object per frame).
  private contactMaskScope: ContactShadowMaskScope | undefined;
  /**
   * The contact provider proof for this pass execution. A contact frame runs no user code between draws (a draw
   * callback throws, draw hooks and unverified features veto the proof), so the proof taken once holds for every draw
   * of the pass; it is re-taken if the effective flags change. Before this memo the full prototype-descriptor scan ran
   * three times per draw (about 3,000 scans per frame on a 1,000-draw scene).
   */
  private contactProvidersProof: { flags: QrFlags; safe: boolean } | undefined;
  private stockProtoMask = 0;

  constructor(private readonly options: ForwardPassOptions) {
    const frameReads = options.framePass?.reads;
    const reads = options.inputColorResource
      ? (frameReads?.length ? [options.inputColorResource, ...frameReads] : [options.inputColorResource])
      : (frameReads ?? EMPTY_PASS_READS);
    super(
      options.framePass?.name ?? "forward",
      reads,
      options.framePass?.writes ?? DEFAULT_PASS_WRITES
    );
    this.shaderLibrary = options.shaderLibrary ?? createLeanCoreShaderLibrary();
    ensureGu47ForwardFeatures();
    forwardProgramPreflights.set(this, context => this.executeItems(context, true));
  }

  /**
   * Preflight both the item contract and generated shader before any weighted draw.
   * `replayProven` is set by the renderer after its own frame-level replay proof
   * (`weightedTransparencyReplaySafe`, which also masks provably inert stock
   * features); otherwise the plain forward replay proof applies.
   */
  canDrawWeighted(device: RenderDevice, replayProven = false): boolean {
    const weighted = this.options.weightedTransparency;
    const flags = rendererQrFlags(device);
    if (!weighted || !qrCoreGeneratorOn(flags) || !(replayProven || forwardDrawReplaySafe(this.options.items, flags))
      || !isWeightedShaderLibrary(this.shaderLibrary)) return false;
    try {
      for (const item of this.options.items) {
        if (weightedItemIneligibility(item) !== undefined || !item.material) return false;
        const material = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
        if (!(material instanceof Material)) return false;
        if (material instanceof PortableShaderMaterial) {
          // A custom shader compiles its wrapped weighted phase variant; it must declare the weighted inputs.
          const program = this.legacyShader(material, device, item);
          if (program.disposed || !["u_a3dOpaqueDepth", "u_a3dTransparencyDepthOrigin", "u_a3dTransparencyReversedDepth"]
            .every((name) => program.reflection.uniforms.has(name))) return false;
          continue;
        }
        // The generated program generator is the gate for every material and
        // geometry feature (maps, skinning, morphs, instancing, vertex colours,
        // clipping, fog, lobes): it composes the weighted outputs onto the same
        // shading body or throws, and the acquired program must carry the
        // weighted opaque-depth uniforms.
        // Clipping is resolved per draw; leaving it out here asked for a different program than the draw then waited on.
        const features = this.programFeaturesFor(material, device, item, resolveForwardClipping(item, this.options, device));
        if (features.alphaMode !== "blend" || features.backgroundCoverage || features.drawId) return false;
        const handle = this.programCache(device).acquire(features);
        if (handle.status !== "ready" || !handle.program || handle.program.disposed
          || ["u_a3dOpaqueDepth", "u_a3dTransparencyDepthOrigin", "u_a3dTransparencyReversedDepth"]
            .some((name) => !handle.program!.reflection.uniforms.has(name))) return false;
      }
      return true;
    } catch { return false; }
  }

  /**
   * GU47 E-D: per-execute values the `material.custom` built-ins share (`u_lightCount`/`u_lightData` for
   * `#include <a3d_lights>`, `u_a3dInverseViewProjection` for `a3dFragWorldPosition`), computed once on first use.
   */
  private customFrame: { lights?: ReturnType<typeof LightUniforms.pack>; inverseViewProjection?: Float32Array; depth?: Pick<DepthConvention, "mode" | "clipRange"> } = {};
  private readonly customFrameCache: CustomShaderFrameCache = {
    lights: () => (this.customFrame.lights ??= LightUniforms.pack(this.shadedLights())),
    inverseViewProjection: () => (this.customFrame.inverseViewProjection ??= customShaderInverseViewProjection(this.options, this.customFrame.depth))
  };

  /** GU47 eint (EB-3): `forwardShadedLights` of this pass, computed once per execute (packed per draw). */
  private shadedLightsMemo: readonly CollectedLight[] | undefined;
  private packedLightsMemo: PackedLightUniforms | undefined;
  private passHasPhotometricLight: boolean | undefined;
  private photometricPassVerified = false;
  private replayMemo?: ReplayProofMemo;
  private get passReplayMemo(): ReplayProofMemo {
    return this.replayMemo ??= createReplayProofMemo();
  }
  private allDrawsSoFarCallbackFree = false;
  private passLightsStable = false;
  private sharedPrototypesVerifiedInPass = false;
  private generatedCascadeMemo: GeneratedCascadeUniformsPacket | undefined;

  private plainPassLightSources(memo: ReplayProofMemo): boolean {
    if (Object.getPrototypeOf(this.options) !== Object.prototype) return false;
    const lightsDesc = Object.getOwnPropertyDescriptor(this.options, "lights");
    if (lightsDesc && (Boolean(lightsDesc.get) || Boolean(lightsDesc.set))) return false;
    const shadowDesc = Object.getOwnPropertyDescriptor(this.options, "shadowMap");
    if (shadowDesc && (Boolean(shadowDesc.get) || Boolean(shadowDesc.set))) return false;
    const shadowMap = this.options.shadowMap;
    if (shadowMap !== undefined && shadowMap !== null && typeof shadowMap === "object") {
      if (Object.getPrototypeOf(shadowMap) !== Object.prototype) return false;
      const localDesc = Object.getOwnPropertyDescriptor(shadowMap, "localShadows");
      if (localDesc && (Boolean(localDesc.get) || Boolean(localDesc.set))) return false;
      const localShadows = shadowMap.localShadows;
      if (localShadows !== undefined) {
        if (!Array.isArray(localShadows) || !replayBuiltinObject(localShadows, Array.prototype, memo)) return false;
        for (let i = 0; i < localShadows.length; i += 1) {
          const entry = localShadows[i];
          if (!entry || typeof entry !== "object" || !replayBuiltinObject(entry, Object.prototype, memo)) return false;
        }
      }
    }
    const lights = this.options.lights;
    if (lights !== undefined) {
      if (!Array.isArray(lights) || !replayBuiltinObject(lights, Array.prototype, memo)) return false;
      for (let i = 0; i < lights.length; i += 1) {
        const light = lights[i];
        if (!light || typeof light !== "object" || !replayBuiltinObject(light, Object.prototype, memo)) return false;
        if (light.color !== undefined && (!Array.isArray(light.color) || !replayBuiltinObject(light.color, Array.prototype, memo))) return false;
        if (light.position !== undefined && (!Array.isArray(light.position) || !replayBuiltinObject(light.position, Array.prototype, memo))) return false;
        if (light.direction !== undefined && (!Array.isArray(light.direction) || !replayBuiltinObject(light.direction, Array.prototype, memo))) return false;
        const profile = light.photometricProfile;
        if (profile !== undefined && profile !== null && typeof profile === "object") {
          const ownKeys = Reflect.ownKeys(profile);
          for (let k = 0; k < ownKeys.length; k += 1) {
            const pd = Object.getOwnPropertyDescriptor(profile, ownKeys[k]!);
            if (!pd || Boolean(pd.get) || Boolean(pd.set)) return false;
          }
        }
      }
    }
    return true;
  }
  private shadedLights(): readonly CollectedLight[] {
    return (this.shadedLightsMemo ??= forwardShadedLights(this.options.lights, this.options.shadowMap?.localShadows, this.options.shadowMap));
  }

  private photometricCache?: Omit<ForwardPhotometricBinding, "active">;

  private photometricUnsupported(reason: string, message: string): void {
    const frame = this.options.photometricFrame;
    if (frame) frame.onUnsupported({ reason, message, viewId: frame.identity.viewId, frameIndex: frame.identity.frameIndex });
  }

  private projectedSpotUnsupported(reason: string, message: string): void {
    const frame = this.options.projectedSpotFrame;
    if (frame) frame.onUnsupported({ reason, message, viewId: frame.identity.viewId, frameIndex: frame.identity.frameIndex });
  }

  /** Reuse the exact light occurrences across separate interleaved passes. */
  private adoptProjectedSpotLights(): void {
    const frame = this.options.projectedSpotFrame;
    const cache = frame?.cache;
    if (frame && cache && cache.source === this.options.lights && cache.shadow === this.options.shadowMap &&
        cache.sourceCurrent() && cache.packet.isCurrent(frame.identity)) {
      if (this.shadedLightsMemo !== cache.lights) {
        this.shadedLightsMemo = cache.lights;
        this.packedLightsMemo = undefined;
        this.passHasPhotometricLight = undefined;
      }
    }
  }

  private projectedSpotForDraw(device: RenderDevice, item: RenderItem, material: Material,
    photometric?: ForwardPhotometricBinding): ForwardProjectedSpotBinding | undefined {
    const frame = this.options.projectedSpotFrame;
    const lights = this.shadedLights();
    if (!frame || !lights.some((light) => light.projectedImage !== undefined)) return undefined;
    const flags = rendererQrFlags(device);
    const route = { core: qrCoreGeneratorOn(flags), lobes: qrMaterialsLobeProgramsOn(flags) };
    const context = { flags, tier: this.options.qualityTier ?? QUALITY_TIERS.high };
    const features = material.programFeatures(context);
    const specialized = supportsSpecializedLights(material, device);
    if (features.lighting !== "lit" && !specialized) return undefined;
    if ((device.kind !== "webgl2" && device.kind !== "webgpu") || !projectedSpotItemSupported(item) ||
        (!specialized && ((!route.core && !route.lobes) || !materialRoutesToGeneratedProgram(material, route, context)))) {
      this.projectedSpotUnsupported("material-unsupported", "This draw cannot use the bounded projected-spot shader; scalar lighting is used.");
      return undefined;
    }
    const cache = frame.cache;
    let selection: PackedLightsWithSelection;
    try {
      selection = photometric?.active ? photometric.selection
        : cache && cache.lights === lights && cache.sourceCurrent() && cache.packet.isCurrent(frame.identity)
          ? cache.selection : LightUniforms.packWithSelection(lights);
    } catch {
      this.projectedSpotUnsupported("stale-selection", "Direct lights could not be selected for projected images; scalar lighting is used.");
      return undefined;
    }
    if (cache && cache.selection === selection && cache.lights === lights && cache.sourceCurrent() && cache.packet.isCurrent(frame.identity)) {
      return { ...cache, active: true };
    }
    const result = buildProjectedSpotBindings(lights, selection, frame.identity, frame.resolveResource, { clustered: this.clusteredLighting !== null });
    if (result.status === "not-required") return undefined;
    if (result.lease) frame.leases.add(result.lease);
    if (result.status === "unsupported") {
      this.projectedSpotUnsupported(result.reason, `${result.detail}; scalar lighting is used.`);
      return undefined;
    }
    const source = this.options.lights;
    const shadow = this.options.shadowMap;
    let occurrences: CollectedLight[], original: Float32Array;
    let metadata: Array<{ image: CollectedLight["projectedImage"]; profile: CollectedLight["photometricProfile"]; visible: CollectedLight["photometricVisible"]; dimmer: CollectedLight["photometricDimmer"] }>;
    try {
      occurrences = [...(source ?? [])];
      original = LightUniforms.pack(source ?? []).data.slice();
      metadata = (source ?? []).map((light) => ({ image: light.projectedImage, profile: light.photometricProfile,
        visible: light.photometricVisible, dimmer: light.photometricDimmer }));
    } catch {
      this.projectedSpotUnsupported("stale-selection", "Projected light data could not be retained; scalar lighting is used.");
      return undefined;
    }
    const slots = selection.selected.map((entry) => entry.inputIndex);
    const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((value, index) => Object.is(value, b[index]));
    const sourceCurrent = (): boolean => {
      try {
        const live = this.options.lights;
        if (live !== source || this.options.shadowMap !== shadow || !live || live.length !== occurrences.length ||
            live.some((light, i) => light !== occurrences[i] || light.projectedImage !== metadata[i]!.image ||
              light.photometricProfile !== metadata[i]!.profile || light.photometricVisible !== metadata[i]!.visible ||
              !Object.is(light.photometricDimmer, metadata[i]!.dimmer)) || !same(LightUniforms.pack(live).data, original)) return false;
        const remapped = forwardShadedLights(live, shadow?.localShadows, shadow);
        const fresh = LightUniforms.packWithSelection(remapped, selection.packed.diagnostics.requestedMaxLights);
        return same(fresh.packed.data, selection.packed.data) && fresh.selected.length === slots.length &&
          fresh.selected.every((entry, index) => entry.inputIndex === slots[index]) &&
          remapped.length === lights.length && remapped.every((light, index) => light.projectedImage === lights[index]?.projectedImage);
      } catch { return false; }
    };
    const projected: ForwardProjectedSpotCache = { packet: result, selection, lights, source, shadow, sourceCurrent };
    if (!sourceCurrent() || !result.isCurrent(frame.identity)) {
      this.projectedSpotUnsupported("stale-selection", "Projected light data changed during admission; scalar lighting is used.");
      return undefined;
    }
    frame.cache = projected;
    return { ...projected, active: true };
  }

  private photometricForDraw(device: RenderDevice, item: RenderItem, material: Material): ForwardPhotometricBinding | undefined {
    const frame = this.options.photometricFrame;
    if (!frame) return undefined;
    const lights = this.shadedLights();
    const hasProfiles = this.passLightsStable
      ? (this.passHasPhotometricLight ??= lights.some((light) => light.photometricProfile !== undefined))
      : lights.some((light) => light.photometricProfile !== undefined);
    if (!hasProfiles) return undefined;
    const flags = rendererQrFlags(device);
    const route = { core: qrCoreGeneratorOn(flags), lobes: qrMaterialsLobeProgramsOn(flags) };
    const context = { flags, tier: this.options.qualityTier ?? QUALITY_TIERS.high };
    const features = material.programFeatures(context);
    const specialized = supportsSpecializedLights(material, device);
    if (material instanceof PortableShaderMaterial && !specialized) {
      this.photometricUnsupported("material-unsupported", "This custom shader has no verified measured lighting inputs.");
      return undefined;
    }
    if (features.lighting !== "lit" && !specialized) return undefined;
    if (item.geometry.topology !== "triangles" || (!specialized &&
        ((!route.core && !route.lobes) || !materialRoutesToGeneratedProgram(material, route, context)))) {
      this.photometricUnsupported("material-unsupported", "This lit draw cannot use generated photometric profile lighting; scalar lighting is used.");
      return undefined;
    }
    if (this.passLightsStable && this.photometricPassVerified && this.photometricCache) {
      return { ...this.photometricCache, active: true };
    }
    const sharedFrameCache = this.photometricCache ?? sharedPhotometricCaches.get(frame);
    if (sharedFrameCache?.lease.isCurrent(frame.identity) && sharedFrameCache.sourceCurrent()) {
      const current = (this.passLightsStable ? (this.packedLightsMemo ??= LightUniforms.pack(lights)) : LightUniforms.pack(lights)).data;
      if (current.length === sharedFrameCache.selection.packed.data.length && flatUniformValuesEqual(current, sharedFrameCache.selection.packed.data)) {
        this.photometricCache = sharedFrameCache;
        if (this.passLightsStable) this.photometricPassVerified = true;
        return { ...sharedFrameCache, active: true };
      }
    }
    let selection: PackedLightsWithSelection;
    let sourceCurrent: () => boolean;
    try {
      const shared = this.options.projectedSpotFrame?.cache;
      selection = shared && shared.lights === lights && shared.sourceCurrent() &&
        shared.packet.isCurrent(this.options.projectedSpotFrame!.identity) ? shared.selection : LightUniforms.packWithSelection(lights);
      const source = this.options.lights ?? [];
      const occurrences = [...source];
      const packed = LightUniforms.pack(source).data.slice();
      const profiles = source.map((light) => ({ profile: light.photometricProfile, visible: light.photometricVisible, dimmer: light.photometricDimmer }));
      sourceCurrent = () => {
        try {
          const live = this.options.lights ?? [];
          if (live.length !== occurrences.length || live.some((light, i) => light !== occurrences[i] ||
              light.photometricProfile !== profiles[i]!.profile || light.photometricVisible !== profiles[i]!.visible ||
              !Object.is(light.photometricDimmer, profiles[i]!.dimmer))) return false;
          const current = LightUniforms.pack(live).data;
          if (current.length !== packed.length || !current.every((value, index) => Object.is(value, packed[index]))) return false;
          const shaded = forwardShadedLights(live, this.options.shadowMap?.localShadows, this.options.shadowMap);
          const currentShaded = LightUniforms.pack(shaded).data;
          return currentShaded.length === selection.packed.data.length &&
            currentShaded.every((value, index) => Object.is(value, selection.packed.data[index]));
        } catch { return false; }
      };
    }
    catch {
      this.photometricUnsupported("stale-selection", "Direct lights could not be selected for photometric profiles; scalar lighting is used.");
      return undefined;
    }
    const result = buildPhotometricProfileBindings(lights, selection, { clustered: this.clusteredLighting !== null });
    if (result.status === "not-required") return undefined;
    if (result.status === "unsupported") {
      this.photometricUnsupported(result.reason, `${result.detail}; scalar lighting is used.`);
      return undefined;
    }
    const adopted = frame.resources.adopt(frame.identity, result);
    if (adopted.status !== "ready") {
      result.dispose();
      this.photometricUnsupported(adopted.reason, "Photometric profile frame resources are unavailable; scalar lighting is used.");
      return undefined;
    }
    frame.leases.push(adopted.lease);
    this.photometricCache = { packet: result, selection, lease: adopted.lease, sourceCurrent };
    if (this.passLightsStable) this.photometricPassVerified = true;
    sharedPhotometricCaches.set(frame, this.photometricCache);
    return { ...this.photometricCache, active: true };
  }

  execute(context: RenderPassContext): void {
    this.executeItems(context, false);
  }

  // Shader preflight must validate the same float32 camera as the real pass
  // without allocating or updating the device's AuraFrame uniform buffer.
  private snapshotSpriteCamera() {
    const view = new Float32Array(toMat4Uniform(this.options.cameraViewMatrix ?? identityMatrix(), "cameraViewMatrix"));
    const projection = new Float32Array(toMat4Uniform(this.options.auraFrameCamera?.projectionMatrix ?? identityMatrix(), "auraFrameCamera.projectionMatrix"));
    const viewProjection = new Float32Array(toMat4Uniform(this.options.cameraViewProjectionMatrix ?? identityMatrix(), "cameraViewProjectionMatrix"));
    return { view, projection, viewProjection };
  }

  private executeItems(context: RenderPassContext, preflight: boolean): void {
    // Forward draws may run caller code (per-draw callbacks, feature selects): per-frame caster answers from before them
    // are not reused after them.
    advanceCasterInputEpoch();
    try { this.executeItemsBody(context, preflight); } finally { advanceCasterInputEpoch(); }
  }

  private executeItemsBody(context: RenderPassContext, preflight: boolean): void {
    if (this.options.frameContext && this.options.frameContext.device !== context.device) {
      throw new RenderDeviceError("Forward frame context belongs to another device", "FRAME_CONTEXT_DEVICE_MISMATCH");
    }
    this.customFrame = context.device.kind === "webgl2" ? { depth: context.device.getDepthConvention?.() } : {};
    this.shadedLightsMemo = undefined;
    this.packedLightsMemo = undefined;
    this.passHasPhotometricLight = undefined;
    this.photometricCache = undefined;
    this.photometricPassVerified = false;
    this.replayMemo = undefined;
    this.allDrawsSoFarCallbackFree = false;
    this.passLightsStable = false;
    this.sharedPrototypesVerifiedInPass = false;
    this.generatedCascadeMemo = undefined;
    this.stockProtoMask = 0;
    passFeatureKey.owner = undefined;
    this.frameWidth = context.width;
    this.frameHeight = context.height;
    this.spriteFrameCamera = undefined;
    this.staticPairAuraFrame = null;
    this.contactProvidersProof = undefined;
    this.contactMaskScope = { device: context.device, width: context.width, height: context.height, cameraPosition: this.options.cameraPosition ?? [0, 0, 1],
      timeSeconds: this.options.timeSeconds ?? 0, viewProjectionMatrix: this.options.cameraViewProjectionMatrix ?? identityMatrix(), frame: this.options.frameContext };
    this.beginFramePools(context.device);
    try {
      this.clusteredLighting = resolveForwardClusteredLighting(this.shadedLights(), context.width, context.height, this.options.cameraViewProjectionMatrix, this.options.clusteredLightingPool, {
        ...this.options.clusteredLighting,
        observerPosition: this.options.cameraPosition,
        zeroToOne: (this.options.projectionClipRange ?? this.options.frameContext?.camera?.depth?.clipRange) === "zero-to-one"
      });
      const flags = rendererQrFlags(context.device);
      if (!preflight && qrGeneratedProgramsOn(flags)) {
        const auraFrame = rendererAuraFrame(context.device, flags);
        let hasSprites = false;
        const passItems = this.options.items;
        for (let i = 0; i < passItems.length; i += 1) {
          if (passItems[i]!.material?.getParameter("u_spriteMode") === 1) {
            hasSprites = true;
            break;
          }
        }
        const view = hasSprites
          ? (this.spriteFrameCamera = this.snapshotSpriteCamera()).view
          : toMat4Uniform(this.options.cameraViewMatrix ?? IDENTITY_MAT4_F32, "cameraViewMatrix");
        const projection = this.spriteFrameCamera
          ? this.spriteFrameCamera.projection
          : toMat4Uniform(this.options.auraFrameCamera?.projectionMatrix ?? IDENTITY_MAT4_F32, "auraFrameCamera.projectionMatrix");
        const viewProjection = this.spriteFrameCamera
          ? this.spriteFrameCamera.viewProjection
          : toMat4Uniform(this.options.cameraViewProjectionMatrix ?? IDENTITY_MAT4_F32, "cameraViewProjectionMatrix");
        const prevViewProjection = this.options.auraFrameCamera?.previousViewProjectionMatrix
          ? toMat4Uniform(this.options.auraFrameCamera.previousViewProjectionMatrix, "auraFrameCamera.previousViewProjectionMatrix")
          : null;
        const near = this.options.auraFrameCamera?.near ?? 0.1;
        const far = this.options.auraFrameCamera?.far ?? 1000;
        const projectionKind = this.options.auraFrameCamera?.projection ?? "perspective";
        const cameraPos = this.options.cameraPosition ?? ZERO_VEC3;
        const timeSeconds = this.options.timeSeconds ?? 0;
        const exposure = this.options.exposure ?? 1;
        const passConsumesTime = forwardPassConsumesFrameTime(passItems, flags, this.options.frameContext);

        if (!isAuraFrameUnchanged(
          context.device, auraFrame, context.width, context.height,
          view, projection, viewProjection, prevViewProjection,
          near, far, projectionKind, cameraPos, timeSeconds, exposure, 0, passConsumesTime
        )) {
          if ("viewport" in auraFrame) {
            const vp = (auraFrame as { viewport?: { width: number; height: number } }).viewport;
            if (vp && typeof vp === "object" && !Object.isFrozen(vp)) {
              vp.width = context.width;
              vp.height = context.height;
            } else {
              (auraFrame as { viewport: { width: number; height: number } }).viewport = { width: context.width, height: context.height };
            }
          }
          auraFrame.update(
            {
              viewMatrix: view,
              projectionMatrix: projection,
              viewProjectionMatrix: viewProjection,
              previousViewProjectionMatrix: prevViewProjection,
              near,
              far,
              projection: projectionKind,
              position: cameraPos
            },
            timeSeconds,
            exposure,
            0
          );
          recordAuraFrameUpload(
            context.device, auraFrame, context.width, context.height,
            view, projection, viewProjection, prevViewProjection,
            near, far, projectionKind, cameraPos, timeSeconds, exposure, 0
          );
        }
        // The device binds the AuraFrame block to point 0 at link time
        // (`uniformBlockBinding`), so one global buffer bind covers every
        // generated draw this frame.
        if (auraFrame.buffer) context.device.bindUniformBuffer?.((this.staticPairAuraFrame = auraFrame.buffer), 0);
      }
      // Until a backend can attest observer-safe batch execution, recover
      // logical members before sorting or running any per-draw callbacks.
      for (let i = 0; i < this.options.items.length; i += 1) {
        const carrier = this.options.items[i]!;
        const members = batchMembersFor(carrier);
        if (members) {
          let hasDepthPreview = carrier.material !== undefined && getBaseMaterial(carrier.material) instanceof DepthPreviewMaterial;
          if (!hasDepthPreview) {
            for (let m = 0; m < members.length; m += 1) {
              const member = members[m]!;
              if (member.material && getBaseMaterial(member.material) instanceof DepthPreviewMaterial) {
                hasDepthPreview = true;
                break;
              }
            }
          }
          if (hasDepthPreview) {
            throw new RenderDeviceError("Depth preview does not support batched draws", "DEPTH_PREVIEW_BATCH_UNSUPPORTED", { label: carrier.label });
          }
        }
      }
      const logicalItems = expandLogicalBatchItems(this.options.items);
      let allDrawable = true;
      for (let i = 0; i < logicalItems.length; i += 1) {
        const item = logicalItems[i]!;
        if (isEnginePackedBatchItem(item)) {
          throw new RenderDeviceError("Packed draw rows require authenticated logical members", "PACKED_DRAW_PROVENANCE_UNAVAILABLE", {});
        }
        if (this.options.materialClippingFor && isEngineBatchInstanceItem(item)) {
          throw new RenderDeviceError("Per-member materialClippingFor is unavailable for batched instances", "BATCH_MATERIAL_CLIPPING_CALLBACK_UNSUPPORTED", {});
        }
        if (allDrawable && !hasDrawableInstances(item)) allDrawable = false;
      }
      const drawableItems = allDrawable ? logicalItems : logicalItems.filter(hasDrawableInstances);
      const ordered = sortForwardRenderItems(drawableItems, this.options.sortCameraPosition ?? this.options.cameraPosition, this.options.sorting);
      // A single logical draw cannot reuse another draw's light pack.
      // Keep the uncached path in that case, including shader preflight.
      // Decide after expanding batch carriers and filtering empty instances.
      if (ordered.length > 1) {
        const passFlags = rendererQrFlags(context.device);
        this.allDrawsSoFarCallbackFree = forwardDrawProvidersSafe(passFlags);
        if (this.allDrawsSoFarCallbackFree) this.sharedPrototypesVerifiedInPass = true;
        const passLightsProviders = forwardPassLightsProvidersSafe(passFlags, this.sharedPrototypesVerifiedInPass);
        if (passLightsProviders) this.sharedPrototypesVerifiedInPass = true;
        this.passLightsStable = passLightsProviders && this.plainPassLightSources(this.passReplayMemo);
      }
      if (preflight) {
        for (const item of ordered) this.drawItemBody(context.device, item, undefined, undefined, true);
        return;
      }
      // A live selective-bloom frame (4.7.x) draws every logical item through
      // drawItem's per-draw signal checks; combined runs and static pairs
      // (native 5.0 draw-call reductions) resume on ordinary frames.
      const selectiveLive = this.options.selectiveBloom?.enabled === true && this.options.selectiveBloom.valid;
      const canPlan = !isSsrTarget(context.device.getRenderTarget?.()) && !selectiveLive && ordered.some(hasCombinedDrawIntent) && combinedWebGLDevice(context.device) && qrCoreGeneratorOn(flags)
        && flags.on("A3D_PARITY_BATCHING") && flags.on("A3D_QR_TIERS_BATCHING")
        && !(this.options.photometricFrame && this.shadedLights().some((light) => light.photometricProfile !== undefined))
        && !this.options.projectedSpotFrame
        && !this.options.globalClipping && !this.options.materialClippingFor && !this.options.disableCombinedDraw
        && !resolveContactShadowMask(this.contactMaskScope) && isTrustedDefaultShaderLibrary(this.shaderLibrary)
        && forwardDrawProvidersVerified(flags, true, undefined, this.sharedPrototypesVerifiedInPass);
      // WebGPU records this item loop into one command encoder (see RenderDevice.beginDrawBatch); WebGL2 has no window.
      context.device.beginDrawBatch?.();
      try {
      if (!canPlan) {
        for (let index = 0; index < ordered.length;) {
          const first = ordered[index]!;
          const second = ordered[index + 1];
          const pair = second && !selectiveLive ? this.tryStaticUnlitPair(context.device, first, second) : "ineligible";
          if (pair === "submitted") index += 2;
          else if (pair === "declined" && second) {
            this.drawItem(context.device, first);
            this.drawItem(context.device, second);
            index += 2;
          } else { this.drawItem(context.device, first); index += 1; }
        }
      } else {
        // Plan bounded contiguous chunks in already-sorted order. A rejected
        // run resumes the exact ordinary member sequence at its first item.
        for (let start = 0; start < ordered.length; start += MAX_COMBINED_DRAW_PLAN_ITEMS) {
          const chunk = ordered.slice(start, start + MAX_COMBINED_DRAW_PLAN_ITEMS);
          const runs = planCombinedDrawRuns(combinedForwardEntries(context.device, chunk));
          const byStart = new Map(runs.map((run) => [run.members[0]!.itemIndex, run]));
          for (let index = 0; index < chunk.length;) {
            const run = byStart.get(index);
            if (run && this.tryCombinedRun(context.device, chunk, run)) index += run.members.length;
            else { this.drawItem(context.device, chunk[index]!); index += 1; }
          }
        }
      }
      // #181: issue any trailing multi-draw run deferred by `submitDraw`.
      flushMultiDrawQueue(context.device);
      } finally {
        context.device.endDrawBatch?.();
      }
    } finally {
      this.clusteredLighting?.dispose();
      this.clusteredLighting = null;
      passFeatureKey.owner = passFeatureKey.key = undefined;
    }
  }

  /** Recheck callback, source and resource ownership after every preparation step. */
  private staticUnlitPairCurrent(device: RenderDevice, first: RenderItem, second: RenderItem): device is WebGL2Device {
    try {
      const authorization = staticUnlitPairFrames.get(this);
      const flags = rendererQrFlags(device);
      const generated = qrGeneratedProgramsOn(flags);
      if (!authorization || !staticPairDeviceCurrent(device) || !authorization() || device.disposed || device.contextLost
        || device.draw !== webgl2Identity?.methods.draw?.value || device.hasStaticUnlitPairBuffers !== webgl2Identity?.methods.hasStaticUnlitPairBuffers?.value
        || device.prepareStaticUnlitPair !== webgl2Identity?.methods.prepareStaticUnlitPair?.value || device.submitStaticUnlitPair !== webgl2Identity?.methods.submitStaticUnlitPair?.value
        || this.drawItem !== ForwardPass.staticPairDrawItem || this.materialBinding.bind !== staticPairMaterialBind
        || this.materialBinding.bindRecursive !== staticPairMaterialBindRecursive
        || this.getShader !== ForwardPass.staticPairGetShader
        || MaterialBinding.prototype.bind !== staticPairMaterialBind || MaterialBinding.prototype.bindRecursive !== staticPairMaterialBindRecursive
        || RenderPipeline.prototype.createDrawCommand !== staticPairPipelineCommand
        || ShaderModule.prototype.compile !== staticPairShaderCompile || ShaderModule.prototype.peek !== staticPairShaderPeek
        || !isTrustedQrFlags(flags) || hasPotentiallyActiveFrameContributors(flags)
        || !forwardDrawProvidersSafe(flags) || !isTrustedDefaultShaderLibrary(this.shaderLibrary)
        || this.options.globalClipping || this.options.materialClippingFor || this.options.disableCombinedDraw
        || this.options.nativeDepthCoverage || this.options.shadowMap || this.options.photometricFrame || this.options.projectedSpotFrame
        || (device.getDepthConvention?.()?.mode ?? "standard") !== "standard"
        || resolveContactShadowMask(this.contactMaskScope)
        || !staticUnlitItemSafe(first, generated) || !staticUnlitItemSafe(second, generated)
        || first.geometry !== second.geometry || first.material !== second.material
        || !staticUnlitMaterialSafe(first.material as UnlitMaterial)) return false;

      if (generated) {
        const cache = rendererProgramCachePeek(device, flags);
        if (!qrCoreGeneratorOn(flags) || this.options.outputColorSpace !== "srgb" || !this.staticPairAuraFrame
          || !staticGeneratedDeviceCurrent(device) || device.hasStaticGeneratedUnlitProgram !== webgl2Identity?.methods.hasStaticGeneratedUnlitProgram?.value
          || device.prepareStaticGeneratedUnlitPair !== webgl2Identity?.methods.prepareStaticGeneratedUnlitPair?.value
          || device.submitStaticGeneratedUnlitPair !== webgl2Identity?.methods.submitStaticGeneratedUnlitPair?.value
          || this.programFeaturesFor !== ForwardPass.staticPairProgramFeatures || this.materialBinding.bindGenerated !== staticPairMaterialBindGenerated
          || MaterialBinding.prototype.bindGenerated !== staticPairMaterialBindGenerated
          || !cache || !staticGeneratedCacheCapability(cache)) return false;
      } else {
        // A normal frame must have compiled this exact legacy program first.
        const record = ForwardPass.shaderCaches.get(device)?.get(this.shaderLibrary);
        const module = record?.revision === this.shaderLibrary.getRevision() ? record.modules.get(DEFAULT_UNLIT_SHADER_NAME) : undefined;
        if (!module || module.compile !== staticPairShaderCompile || module.peek !== staticPairShaderPeek || !module.peek(device)) return false;
      }

      // `uploadedBuffer` is the last device's resource. Authenticate it on
      // this device before invoking the ordinary upload path for a packet.
      const geometry = first.geometry;
      const indices = geometry.indexBuffer!;
      if (!indices.uploadedBuffer || indices.getDirtyRange() !== null) return false;
      const vertices: (RenderBuffer | undefined)[] = [];
      for (const stream of geometry.vertexBuffer.format.streams) {
        if (stream.stepMode === "instance") return false;
        const vertex = geometry.getVertexBuffer(stream.slot);
        if (!vertex.uploadedBuffer || vertex.getDirtyRange() !== null) return false;
        vertices[stream.slot] = vertex.uploadedBuffer;
      }
      return device.hasStaticUnlitPairBuffers(vertices, indices.uploadedBuffer);
    } catch { return false; }
  }

  private tryStaticUnlitPair(device: RenderDevice, first: RenderItem, second: RenderItem): "ineligible" | "declined" | "submitted" {
    if (!this.staticUnlitPairCurrent(device, first, second)) return "ineligible";
    const generated = qrGeneratedProgramsOn(rendererQrFlags(device));
    const firstCapture: StaticUnlitCapture = { generatedRequested: generated };
    const secondCapture: StaticUnlitCapture = { generatedRequested: generated };
    // These calls take the ordinary selection and binding route, but cannot
    // submit. The preflight requires warm resources and callback-free owners.
    try {
      if (this.drawItem(device, first, undefined, firstCapture) !== true || !firstCapture.command
        || !this.staticUnlitPairCurrent(device, first, second)
        || this.drawItem(device, second, undefined, secondCapture) !== true || !secondCapture.command
        || !this.staticUnlitPairCurrent(device, first, second)) return "declined";
    } catch {
      // Neither logical draw was submitted. Let the ordinary path reproduce
      // its own warning or error at the original position in the queue.
      return "declined";
    }
    const firstCommand = firstCapture.command;
    const secondCommand = secondCapture.command;
    if (!firstCommand || !secondCommand) return "declined";
    if (generated) {
      const firstGenerated = firstCapture.generated;
      const secondGenerated = secondCapture.generated;
      const auraFrameBuffer = this.staticPairAuraFrame;
      if (!firstGenerated || !secondGenerated || !auraFrameBuffer || firstGenerated.cache !== secondGenerated.cache
        || firstGenerated.capability !== secondGenerated.capability || firstGenerated.program !== secondGenerated.program
        || firstCommand.shader !== firstGenerated.program || secondCommand.shader !== secondGenerated.program) return "declined";
      const cacheCurrent = (): boolean => {
        const cache = rendererProgramCachePeek(device, rendererQrFlags(device));
        return cache !== undefined && cache === firstGenerated.cache && staticGeneratedCacheCapability(cache) === firstGenerated.capability
          && firstGenerated.capability.peekReady(firstGenerated.features) === firstGenerated.program
          && firstGenerated.capability.peekReady(secondGenerated.features) === secondGenerated.program
          && staticGeneratedDeviceCurrent(device) && device.hasStaticGeneratedUnlitProgram === webgl2Identity?.methods.hasStaticGeneratedUnlitProgram?.value
          && device.hasStaticGeneratedUnlitProgram(firstGenerated.program, firstGenerated.features)
          && device.hasStaticGeneratedUnlitProgram(secondGenerated.program, secondGenerated.features);
      };
      if (!cacheCurrent()) return "declined";
      const ticket = device.prepareStaticGeneratedUnlitPair([firstCommand, secondCommand], {
        features: firstGenerated.features, auraFrameBuffer
      });
      if (!ticket || this.staticPairAuraFrame !== auraFrameBuffer || !this.staticUnlitPairCurrent(device, first, second) || !cacheCurrent()) return "declined";
      let committed = 0;
      const commit = (capture: StaticGeneratedCapture, expected: number): void => {
        if (committed !== expected || !cacheCurrent() || !capture.capability.commitReadyReuse(capture.features, capture.program, 1)) {
          throw new RenderDeviceError("The generated pair program cache changed during submission", "STATIC_BATCH_PROGRAM_CACHE_CHANGED");
        }
        committed += 1;
      };
      const result = device.submitStaticGeneratedUnlitPair(ticket, {
        onAttempt: () => {
          if (!this.staticUnlitPairCurrent(device, first, second)) {
            throw new RenderDeviceError("The generated pair changed during submission", "STATIC_BATCH_INVALIDATED");
          }
          commit(firstGenerated, 0);
        },
        onSubmitted: () => commit(secondGenerated, 1)
      });
      if ((result === "submitted" && committed !== 2) || (result === "declined" && committed !== 0)) {
        throw new RenderDeviceError("The generated pair submission did not preserve cache accounting", "STATIC_BATCH_PROGRAM_CACHE_CHANGED");
      }
      return result;
    }
    const ticket = device.prepareStaticUnlitPair([firstCommand, secondCommand]);
    if (!ticket || !this.staticUnlitPairCurrent(device, first, second)) return "declined";
    // The backend returns declined only before native submission. An exception
    // after entering native draw must escape: replay could draw a member twice.
    return device.submitStaticUnlitPair(ticket);
  }

  private combinedRunCurrent(device: RenderDevice, items: readonly RenderItem[], run: CombinedDrawPlanRun): boolean {
    const flags = rendererQrFlags(device);
    if (!combinedWebGLDevice(device) || !qrCoreGeneratorOn(flags) || !flags.on("A3D_PARITY_BATCHING")
      || !flags.on("A3D_QR_TIERS_BATCHING") || this.options.globalClipping || this.options.materialClippingFor || this.options.disableCombinedDraw
      || resolveContactShadowMask(this.contactMaskScope) || !isTrustedDefaultShaderLibrary(this.shaderLibrary)
      || !forwardDrawProvidersSafe(flags, true) || !items.every((item) => forwardBuiltinParticipantSafeMemo(item, this.passReplayMemo))
      || items.some((item) => item.material && materialInstanceColorTarget(item.material) === "emissive")) return false;
    if (items[0]?.material && [PBRMaterial.prototype, InstancedPBRMaterial.prototype].includes(Object.getPrototypeOf(items[0].material))) {
      if (!combinedPbrEnvironmentSafe(this.options)) return false;
      try {
        // Renderer projection normally supplies the standard normal matrix.
        // An authored override is only equivalent when its float32 value is
        // identical to the normal matrix used by ordinary logical drawing.
        if (items.some((item) => {
          if (!item.normalMatrix) return false;
          const packet = packedLoopMemberFor(item);
          if (!packet || item.normalMatrix.length !== 16) return true;
          const expected = normalMatrixFromModel(toMat4Values(packet.modelMatrix, "modelMatrix", item.label));
          return expected.some((value, index) => !Object.is(Math.fround(value) + 0, Math.fround(item.normalMatrix![index]!) + 0));
        })) return false;
      } catch { return false; }
    }
    const entries = combinedForwardEntries(device, items);
    const first = entries[0];
    return first !== undefined && entries.length === run.members.length && entries.every((entry, index) =>
      entry !== undefined && entry.compatibilityKey === first.compatibilityKey && entry.indexType === run.indexType
      && entry.firstIndex === run.members[index]!.firstIndex && entry.indexCount === run.members[index]!.indexCount);
  }

  private tryCombinedRun(device: RenderDevice, queue: readonly RenderItem[], run: CombinedDrawPlanRun): boolean {
    const items = run.members.map((member) => queue[member.itemIndex]!);
    if (!this.combinedRunCurrent(device, items, run)) return false;
    // WebGL2 guarantees at least 2048 texture columns. The bounded planner
    // uses at most 1536; stage against that conservative guaranteed limit.
    const staged = stageCombinedDrawData(queue, run, 1536);
    if (!staged) return false;
    let transferred = false;
    try {
      const texture = staged.drawData.upload();
      const rows = staged.members.map((_, index) => staged.drawData.drawTexels(index).slice());
      if (!retainPackedLoopDrawData(device, staged.drawData)) return false;
      transferred = true;
      const submission: CombinedForwardSubmission = { items, run, staged, texture, textureRevision: texture.revision, rows, attempted: false };
      try {
        return withCombinedDrawCarrier(items[0]!, texture, (carrier) => this.drawItem(device, carrier, submission) === true);
      } catch (error) {
        // A failed speculative preparation has no observers and can follow
        // the original path. Once device submission is entered, never replay.
        if (submission.attempted) throw error;
        return false;
      }
    } finally {
      if (!transferred) staged.drawData.dispose();
    }
  }

  /**
   * Prepare the exact extra-output programs before committing to an MRT frame.
   * Only asynchronous compiler devices participate: compiling a new signal
   * variant must not consume the normal draw's synchronous compile budget.
   * No draw, draw callback, or feature binder is invoked here.
   */
  prepareSelectiveBloom(device: RenderDevice): string | null {
    const flags = rendererQrFlags(device);
    if (!qrCoreGeneratorOn(flags) || !device.probe?.parallelShaderCompile) return "generated-programs-unavailable";
    if (this.options.backgroundCoverage || forwardDrawHooks.length > 0) return "forward-hook-or-coverage";
    if ((this.options.lights?.length ?? 0) > FORWARD_DIRECT_LIGHT_CAPACITY) return "clustered-lighting";
    // A registered feature that selects nothing for a draw adds nothing to its
    // program (e.g. the default prd06.deform on rigid items). Features that do
    // select are checked where the ordinary loop selects them (non-stock ->
    // "shader-feature"), and only an ordinary program assembled from audited
    // producers can gain the signal output (ProgramGenerator provenance).
    // The velocity MRT writes the same output location as the signal.
    if (shaderFeaturesFor(flags).some(isRegisteredVelocityFeature) && flags.on("A3D_QR_POST_VELOCITY_MRT") && velocityFramePrepared()) return "velocity-mrt";
    if (materialLobes(flags).some((lobe) => !isRegisteredStockPrd04Lobe(lobe))) return "material-lobe";
    // The normal warm-up already created this cache. Authenticate both its
    // actual lane provider and built-in implementation without calling either
    // an arbitrary provider or acquire (which can invoke a degradation sink).
    const cache = rendererProgramCachePeek(device, flags);
    if (!cache) return "generated-programs-unavailable";
    const compiler = selectiveCompilerFor(cache, device);
    if (compiler === "pending") return "signal-program-pending";
    if (compiler === "unavailable" || !selectiveCompilerMatchesDevice(compiler, device) ||
        !compiler.cacheModule.isBuiltinSelectiveBloomCache(cache, device, flags)) return "generated-programs-unavailable";
    this.generatorProgramCache = cache;
    for (const item of this.options.items) {
      const material = item.material;
      if (stockSelectiveMaterial(material) &&
          !materialRoutesToGeneratedProgram(material, { core: true, lobes: false }, { flags, tier: this.options.qualityTier ?? QUALITY_TIERS.high })) return "material-program";
      const reason = selectiveDrawDecline(item);
      if (reason) return reason;
    }
    // Reuse records already selected and generated by ordinary warmup or a
    // matching prior draw. No lobe/feature selector, binder, defines callback
    // or degradation sink is run to build these variants.
    const captured = compiler.cacheModule.prewarmCapturedSelectiveBloom(cache, device, flags, compiler.compile);
    if (!captured.handles) return captured.reason ?? "signal-program-unavailable";
    let pending = false;
    const preparedKeys = new Set<string>();
    for (const handle of captured.handles) {
      if (handle.status === "failed") return "signal-program-failed";
      if (handle.status !== "ready" || !handle.program) { pending = true; continue; }
      if (!handle.program.reflection.uniforms.has("u_a3dBloomWeight") ||
          !handle.program.reflection.uniforms.has("u_a3dBloomMaxRadiance")) return "signal-program-unavailable";
      preparedKeys.add(handle.key);
    }
    if (pending) return "signal-program-pending";
    if (this.options.selectiveBloom) this.options.selectiveBloom.preparedKeys = preparedKeys;
    return null;
  }

  private contactProvidersSafe(device: RenderDevice): boolean {
    const flags = rendererQrFlags(device);
    const proof = this.contactProvidersProof;
    if (proof && proof.flags === flags) return proof.safe;
    const safe = forwardDrawProvidersVerified(flags, false, skipEveryFeature, this.sharedPrototypesVerifiedInPass);
    if (safe) this.sharedPrototypesVerifiedInPass = true;
    this.contactProvidersProof = { flags, safe };
    return safe;
  }

  private drawItem(device: RenderDevice, sourceItem: RenderItem, combined?: CombinedForwardSubmission, staticCapture?: StaticUnlitCapture): boolean | void {
    const afterRender = sourceItem.onAfterRender;
    // A capture-only call (static pair preflight) and a combined run never carry callback items. While one
    // item's hook is pending, its internal re-draws (instance batches, the shader-failure debug item) copy
    // the item and would carry the hook along; they draw without calling it again.
    if (!afterRender || combined || staticCapture || this.afterRenderPending) return this.drawItemBody(device, sourceItem, combined, staticCapture);
    this.afterRenderPending = true;
    let result: boolean | void;
    try {
      result = this.drawItemBody(device, sourceItem, combined, staticCapture);
    } finally {
      this.afterRenderPending = false;
    }
    // Runs once, after the item's draws have been submitted. A draw that threw does not reach it.
    this.sharedPrototypesVerifiedInPass = false;
    afterRender(sourceItem);
    return result;
  }

  /** True while an item's `onAfterRender` is waiting for that item's draws to finish. */
  private afterRenderPending = false;

  private drawItemBody(device: RenderDevice, sourceItem: RenderItem, combined?: CombinedForwardSubmission, staticCapture?: StaticUnlitCapture, preflight = false): boolean | void {
    let item = sourceItem;
    if (item.conditionalLine && !conditionalLineVisible(item.conditionalLine, item.modelMatrix, this.options.cameraViewProjectionMatrix)) return;
    // An instanced item with zero instances draws nothing (never a contract throw that blanks the frame).
    if (item.instanceTransforms !== undefined && item.instanceTransforms.length === 0) return;
    if (item.instanceCount !== undefined && (!Number.isSafeInteger(item.instanceCount) || item.instanceCount < 1)) {
      throw new RenderDeviceError("instanceCount must be a positive integer", "INVALID_INSTANCE_COUNT", { instanceCount: item.instanceCount });
    }
    if (item.instanceCount !== undefined && item.instanceTransforms !== undefined && item.instanceCount !== item.instanceTransforms.length / 16) {
      throw new RenderDeviceError("instanceCount must match the number of instance transforms", "INSTANCE_COUNT_MISMATCH", { instanceCount: item.instanceCount });
    }
    if (resolveContactShadowMask(this.contactMaskScope)
      && (item.onBeforeRender || !this.contactProvidersSafe(device))) {
      throw new RenderDeviceError("Contact shadows require stable forward providers and draw participants", "CONTACT_SHADOW_DEPTH_STALE", { label: item.label });
    }
    const selective = this.options.selectiveBloom;
    if (selective?.enabled && selective.valid) {
      const reason = selectiveDrawDecline(item) ?? (forwardDrawHooks.length > 0 ? "forward-hook-or-coverage" : null);
      if (reason) invalidateSelectiveBloomFrame(selective, reason);
    }
    if (item.onBeforeRender || !this.allDrawsSoFarCallbackFree || !forwardBuiltinParticipantSafeMemo(item, this.passReplayMemo)) {
      this.allDrawsSoFarCallbackFree = false;
    }
    const runsCallerCode = mayRunCallerCode(item);
    if (runsCallerCode || passFeatureKey.tainted) passFeatureKey.owner = undefined;
    passFeatureKey.tainted = runsCallerCode;
    if (item.onBeforeRender || !this.passLightsStable || !passLightsParticipantSafe(item, this.passReplayMemo)) {
      this.passLightsStable = false;
      this.photometricPassVerified = false;
      this.generatedCascadeMemo = undefined;
    }
    // threejs-parity L7/SG-09: three's Object3D.onBeforeRender fires
    // immediately before the draw call.
    if (!preflight && item.onBeforeRender && !readyRetry) {
      this.sharedPrototypesVerifiedInPass = false;
      item.onBeforeRender(item);
    }
    item = wireframeRenderItem(sourceItem) ?? sourceItem;
    if (item !== sourceItem && (combined || staticCapture)) return false;
    // Local-shadow remapping can copy a light. Rebuild that list after the
    // user callback so profile visibility and transforms are from this draw.
    if (!this.passLightsStable && (this.options.photometricFrame || this.options.projectedSpotFrame)) {
      this.shadedLightsMemo = undefined;
      this.packedLightsMemo = undefined;
      this.passHasPhotometricLight = undefined;
    }
    this.adoptProjectedSpotLights();
    if (resolveContactShadowMask(this.contactMaskScope)
      && (item.onBeforeRender || !this.contactProvidersSafe(device))) {
      throw new RenderDeviceError("Contact shadows require stable forward providers and draw participants", "CONTACT_SHADOW_DEPTH_STALE", { label: item.label });
    }
    const material = item.material ?? new UnlitMaterial();
    const baseMaterial = getBaseMaterial(material);
    const previewClipRange = baseMaterial instanceof DepthPreviewMaterial
      ? validateDepthPreviewDraw(sourceItem, baseMaterial, this.options, device) : undefined;
    // A portable/custom point material whose WGSL vertex stage declares `@aura3d-point-list` draws as a plain WebGPU
    // point list (one pixel per point: WebGPU has no point size) through the ordinary draw path, like any custom draw.
    const nativePoint = device.kind === "webgpu" && item.geometry.topology === "points" && !declaresWebgpuPointList(baseMaterial);
    // A custom (non built-in unlit) point material has no point-quad program. Its shader is still resolved first so a
    // custom shader without WGSL takes the ordinary skip path (CUSTOM_SHADER_WGSL_MISSING, every other draw continues)
    // instead of failing the mount; a resolvable one is rejected below, before anything is submitted.
    const customNativePoint = nativePoint && (Object.getPrototypeOf(baseMaterial) !== UnlitMaterial.prototype
      || (material instanceof MaterialInstance && Object.getPrototypeOf(material) !== MaterialInstance.prototype));
    if (nativePoint && !customNativePoint) {
      if (!isNativePointQuadDevice(device) || !qrCoreGeneratorOn(rendererQrFlags(device))) {
        throw new RenderDeviceError("Generated WebGPU points require the point-quad path", "NATIVE_UNLIT_POINTS_UNSUPPORTED", { material: baseMaterial.name });
      }
      if (item.skinning || item.morphTargets || item.morphWeights || item.geometry.morphTargets?.length
        || item.instanceTransforms || item.instanceColors || item.instanceAttributes || (item.instanceCount !== undefined && item.instanceCount !== 1)
        || item.geometry.vertexBuffer.format.streams.some(stream => stream.stepMode !== "vertex")) {
        throw new RenderDeviceError("WebGPU point quads do not support deformation or instancing", "WEBGPU_POINT_SOURCE_UNSUPPORTED", { label: item.label });
      }
    }
    const nativeSprite = device.kind === "webgpu" && (baseMaterial instanceof UnlitMaterial || baseMaterial instanceof InstancedUnlitMaterial)
      && material.getParameter("u_spriteMode") === 1;
    // Native billboards exist only as the generated unlit program's prd15.paritySprite variant (selected under A3D_PARITY_LINES).
    if (nativeSprite && (!qrCoreGeneratorOn(rendererQrFlags(device)) || !rendererQrFlags(device).on("A3D_PARITY_LINES"))) {
      throw new RenderDeviceError("Native WebGPU billboard sprites require a dedicated shader", "NATIVE_UNLIT_SPRITE_UNSUPPORTED", { material: baseMaterial.name });
    }
    const clipping = resolveForwardClipping(item, this.options, device);
    assertForwardClippingSupported(item, clipping, { flags: rendererQrFlags(device), cameraViewMatrix: this.spriteFrameCamera?.view ?? this.options.cameraViewMatrix, shaderLibrary: this.shaderLibrary });
    const advancedLighting = advancedLightingItemBinding(item, this.options.frameContext, { deferLightmapContentCheck: true });
    const graphProbeGrid = baseMaterial instanceof PortableShaderMaterial && baseMaterial.graphUsesProbeGrid;
    if (graphProbeGrid && advancedLighting?.kind !== "probe-grid") {
      throw new RenderDeviceError("lightProbeGrid requires an attached grid", "ADVANCED_LIGHTING_RESOURCE_UNAVAILABLE", {});
    }
    if (advancedLighting) {
      if (prd02ItemIrradianceBindings(item, device)) throw new RenderDeviceError("An item cannot combine advanced and volume diffuse lighting", "ADVANCED_LIGHTING_SOURCE_CONFLICT", {});
      if (advancedLighting.kind === "lightmap") {
        const semantic = advancedLighting.uvSet === 1 ? "uv1" : "uv";
        const name = advancedLighting.uvSet === 1 ? "a_uv1" : "a_uv";
        const location = advancedLighting.uvSet === 1 ? 7 : 2;
        const attribute = item.geometry.vertexBuffer.format.attributes.find((candidate) => candidate.semantic === semantic || candidate.shaderName === name);
        if (!attribute || attribute.components !== 2 || attribute.shaderLocation !== location || attribute.integer) {
          throw new RenderDeviceError("The baked lightmap UV channel is missing or incompatible", "ADVANCED_LIGHTING_UV_UNSUPPORTED", { semantic, location });
        }
      }
    }
    if (baseMaterial instanceof PortableShaderMaterial && baseMaterial.graphRequiresWebGPU && device.kind !== "webgpu") {
      throw new RenderDeviceError("Shader graph storage resources require WebGPU", "GRAPH_STORAGE_BACKEND_UNSUPPORTED", { material: baseMaterial.name });
    }
    validateGraphGeometry(baseMaterial, item, device);
    const graphLightingMode = graphLightingModeOf(baseMaterial);
    const graphReceiver = graphLightingMode !== undefined;
    const graphContactIndex = graphReceiver ? contactShadowLightIndex(this.contactMaskScope, item, this.shadedLights()) : -1;
    graphDrawShaderKey(baseMaterial, item, device, this.options.shadowMap, this.shadedLights(), this.options.environmentLighting, this.contactMaskScope);
    if (graphLightingMode === "metallic-roughness"
        && this.shadedLights().some((light) => light.kind === "rect-area")) {
      throw new RenderDeviceError("Physical shader graphs do not yet support rectangular area lights", "GRAPH_RECT_LIGHT_UNSUPPORTED", { material: baseMaterial.name });
    }
    if (graphReceiver) {
      const shadow = this.options.shadowMap;
      const directionalShadowActive = shadow && ((shadow.cascades?.length ?? 0) > 0
        ? shadow.cascades!.some((cascade) => cascade.shadowMap.strength !== 0)
        : shadow.strength !== 0);
      if (item.receiveShadow !== false && directionalShadowActive
        && this.shadedLights().filter((light) => light.kind === "directional" && light.castsShadow).length > 1) {
        throw new RenderDeviceError("Graph directional shadow maps cannot distinguish multiple shadow-casting directional lights", "GRAPH_MULTIPLE_DIRECTIONAL_SHADOWS_UNSUPPORTED", { material: baseMaterial.name });
      }
      if (item.receiveShadow !== false && shadow) {
        validateGraphLocalShadowSources(baseMaterial, shadow, this.shadedLights());
      }
    }
    // A combined candidate may still fall back before submission. Avoid the
    // public material writes here; reproduce them only after a successful
    // native call, once for each logical draw that it replaced.
    const photometric = combined ? undefined : this.photometricForDraw(device, item, baseMaterial);
    const projected = combined ? undefined : this.projectedSpotForDraw(device, item, baseMaterial, photometric);
    if (!combined && !preflight) this.applyLightUniforms(material, photometric?.selection.packed ?? projected?.selection.packed);
    let shader: RenderShaderProgram | undefined;
    const clippedLine = clipping.groups.length > 0 && baseMaterial instanceof ScreenSpaceLineMaterial;
    const knownFailure = item.sceneGuide || clippedLine || photometric || projected || this.options.weightedTransparency ? undefined : this.shaderFailureOutcome(baseMaterial, device, item);
    if (knownFailure !== undefined && selective?.enabled) invalidateSelectiveBloomFrame(selective, "shader-failure");
    if (knownFailure === undefined) {
      try {
        shader = this.getShader(baseMaterial, device, item, clipping, photometric, projected, staticCapture);
      } catch (error) {
        if (item.sceneGuide || this.options.weightedTransparency) throw error;
        if (this.options.nativeDepthCoverage) throw error;
        if (combined && isShaderFailureError(error)) return false;
        if (clipping.groups.length > 0) throw error;
        if (!isShaderFailureError(error)) throw error;
        if (preflight) return;
        if (selective?.enabled) invalidateSelectiveBloomFrame(selective, "shader-failure");
        this.lastProgramFeatures = undefined;
        const mode = this.handleShaderFailure(error, baseMaterial, device, item);
        if (mode === "magenta") {
          this.drawItem(device, { ...item, onBeforeRender: undefined, material: shaderFailureDebugMaterial() });
        }
        return;
      }
    } else {
      if (this.options.nativeDepthCoverage) throw new RenderDeviceError("The native depth-coverage program failed", "NATIVE_DOF_COVERAGE_PROGRAM_UNAVAILABLE");
      if (combined) return false;
      // A program that already failed is not recompiled every frame: skip, or draw the magenta debug item.
      if (clipping.groups.length > 0) throw new RenderDeviceError("The clipping shader is unavailable", "FORWARD_CLIPPING_PROGRAM_UNSUPPORTED", { material: baseMaterial.name });
      if (advancedLighting) throw new RenderDeviceError("The advanced-lighting shader is unavailable", "ADVANCED_LIGHTING_PROGRAM_UNSUPPORTED", {});
      if (!preflight && knownFailure === "magenta") {
        this.drawItem(device, { ...item, onBeforeRender: undefined, material: shaderFailureDebugMaterial() });
      }
      return;
    }
    if (shader === undefined) {
      if (!combined && !staticCapture && !photometric && !projected
        && drawWithReadyProgram(this as unknown as ForwardLightState, this.programCache(device), baseMaterial, () => this.drawItemBody(device, sourceItem, undefined, undefined, preflight))) return;
      if (preflight) return this.reportPendingProgramDraw(item, baseMaterial);
      if (this.options.weightedTransparency) throw new RenderDeviceError("The weighted transparency program is not ready", "WEIGHTED_TRANSPARENCY_PROGRAM_UNAVAILABLE");
      if (this.options.nativeDepthCoverage) throw new RenderDeviceError("The native depth-coverage program is not ready", "NATIVE_DOF_COVERAGE_PROGRAM_UNAVAILABLE");
      if (projected?.active) this.projectedSpotUnsupported("shader-pending", "The projected-spot program is not ready; this draw was skipped.");
      if (selective?.enabled) invalidateSelectiveBloomFrame(selective, "program-pending");
      if (!combined) this.reportPendingProgramDraw(item, baseMaterial);
      return; // A3D_QR_CORE_GENERATOR async-skip (C-02 §A.2)
    }
    if (photometric?.active && ((!specializedLightPrograms.has(shader) && this.lastProgramFeatures?.features[PHOTOMETRIC_PROFILE_FEATURE] !== true) ||
        ["u_a3dPhotometricOffsets", "u_a3dPhotometricMeta", "u_a3dPhotometricAtlas"].some((name) => !shader!.reflection.uniforms.has(name)))) {
      this.photometricUnsupported("shader-contract", "The selected shader cannot bind photometric profiles; scalar lighting is used.");
      photometric.active = false;
      shader = this.getShader(baseMaterial, device, item, clipping, photometric, projected);
      if (!shader) return this.reportPendingProgramDraw(item, baseMaterial);
    }
    if (projected?.active && ((!specializedLightPrograms.has(shader) && this.lastProgramFeatures?.features[PROJECTED_SPOT_FEATURE] !== true) ||
        Object.keys(projected.packet.uniforms).some((name) => !shader!.reflection.uniforms.has(name)) || !projectedSamplerBudgetAvailable(device, shader))) {
      this.projectedSpotUnsupported("shader-contract", "The projected-spot shader or sampler budget is unavailable; scalar lighting is used.");
      projected.active = false;
      shader = this.getShader(baseMaterial, device, item, clipping, photometric, projected);
      if (!shader) return this.reportPendingProgramDraw(item, baseMaterial);
    }
    if (preflight) return;
    const localShadowAtlas = this.options.shadowMap?.localShadows;
    const activeLocalShadows = localShadowAtlas !== undefined && localShadowAtlas.strength !== 0
      && this.shadedLights().some((light) => (light as LocalShadowedLight).localShadowSlot !== undefined);
    const litPhysical = this.lastProgramFeatures?.lighting === "lit" || LEGACY_PBR_DETAIL_SHADERS.has(baseMaterial.shaderKey)
      || baseMaterial.shaderKey === "aura3d/pbr-normal-map"
      || graphReceiver;
    const receiverContactIndex = litPhysical ? contactShadowLightIndex(this.contactMaskScope, item, this.shadedLights()) : -1;
    if ((graphReceiver && receiverContactIndex !== graphContactIndex)
      || (this.lastProgramFeatures?.lighting === "lit" && this.lastProgramFeatures.shadows.contact !== (receiverContactIndex >= 0))) {
      throw new RenderDeviceError("The contact shadow selection changed during shader acquisition", "CONTACT_SHADOW_MASK_STALE", {});
    }
    validateContactShadowReceiver(baseMaterial, receiverContactIndex, this.contactMaskScope);
    if (litPhysical && item.receiveShadow !== false && localShadowAtlas && activeLocalShadows
      && !shader.reflection.uniforms.has("u_localShadowAtlas")
      && (!(baseMaterial instanceof PortableShaderMaterial) || graphReceiver)) {
      throw new RenderDeviceError("The selected physical shader cannot receive local shadow atlas tiles", "LOCAL_SHADOW_RECEIVER_UNSUPPORTED", { material: baseMaterial.name });
    }
    if (baseMaterial instanceof PortableShaderMaterial && (baseMaterial.graphMaterial || baseMaterial.graphSkinningShaderKeys) && item.skinning) {
      const attributes = ["a_joints", "a_weights", ...(item.skinning.extraInfluences ? ["a_joints1", "a_weights1"] : [])];
      const uniforms = ["u_jointMatrices", "u_jointCount", "u_jointPaletteMode", "u_jointPaletteTexture", "u_jointPaletteTextureSize"];
      const reflection = shader.reflection;
      if (attributes.some((name) => !reflection.attributes.has(name)) || uniforms.some((name) => !reflection.uniforms.has(name))) {
        throw new RenderDeviceError("Shader graph skinning variant lacks the palette or attribute contract", "GRAPH_SKINNING_SHADER_UNSUPPORTED", { material: baseMaterial.name });
      }
    }
    // Generated iff getShader resolved a generated program for this draw (a
    // compile-failed fallback or an unskinnable skinned item is a legacy draw).
    if (customNativePoint) {
      throw new RenderDeviceError("Generated WebGPU points require the point-quad path", "NATIVE_UNLIT_POINTS_UNSUPPORTED", { material: baseMaterial.name });
    }
    let generated = this.lastProgramFeatures !== undefined;
    if (nativeSprite && (!generated || this.lastProgramFeatures?.features["prd15.paritySprite"] !== true)) {
      throw new RenderDeviceError("Native WebGPU billboard sprites require a dedicated shader", "NATIVE_UNLIT_SPRITE_UNSUPPORTED", { material: baseMaterial.name });
    }
    if (selective?.enabled && (!generated || this.lastProgramFeatures?.features[SELECTIVE_BLOOM_FEATURE] !== true)) {
      invalidateSelectiveBloomFrame(selective, generated ? "signal-program-unprepared" : "legacy-program");
    }
    if (clipping.groups.length > 0 && !generated && !clippedLine
      && !PortableShaderMaterial.hasGraphClippingContract(baseMaterial, shader.label)) {
      throw new RenderDeviceError("Clipping requires a generated forward shader", "FORWARD_CLIPPING_PROGRAM_UNSUPPORTED", { material: baseMaterial.name });
    }
    if (advancedLighting && !generated && !graphProbeGrid) throw new RenderDeviceError("Advanced lighting requires a generated lit physical program", "ADVANCED_LIGHTING_PROGRAM_UNSUPPORTED", { material: baseMaterial.name });
    if (!generated && "requiresGeneratedLobes" in baseMaterial && baseMaterial.requiresGeneratedLobes) {
      throw new RenderDeviceError("Mixed physical maps require a generated program", "GENERATED_PHYSICAL_MAPS_REQUIRED", { material: baseMaterial.name });
    }
    if (!generated && litPhysical && hasLiveDiffuseTransmission(material)) {
      throw new RenderDeviceError("Diffuse transmission requires the generated physical receiver", "GENERATED_DIFFUSE_TRANSMISSION_LOBE_UNAVAILABLE", { material: baseMaterial.name });
    }
    const deform = this.lastProgramFeatures?.features["prd06.deform"];
    if (generated && item.skinning && typeof deform === "string" && /(?:^|\|)skin[48](?:\||$)/.test(deform)) {
      this.skinningPaletteUploads.validateGenerated(item, item.skinning);
    }
    // Large instanced draws: submit only the instances whose bounding sphere meets this pass's view frustum.
    // Compaction changes the original instance indices used by TSL and the shadow pass.
    const gpuStreams = resolveItemGpuStreams(device, item);
    const culled = shader.reflection.uniforms.has("u_a3dInstanceBase") || gpuStreams?.instanceMatrices || gpuInstanceStream(item, device, "forward") ? null : this.cullInstancesToView(item, baseMaterial, device);
    if (culled !== null) {
      if (culled.count === 0) return;
      item = { ...item, instanceTransforms: culled.transforms, ...(item.instanceCount !== undefined ? { instanceCount: culled.count } : {}), ...(culled.colors ? { instanceColors: culled.colors } : {}) };
    }
    const usesGeometryMatrix = shader.reflection.uniforms.has("u_geometryMatrix")
      && (generated || (baseMaterial instanceof PortableShaderMaterial && baseMaterial.graphSourcesPristine
        && (baseMaterial.graphMaterial || baseMaterial.pairedClipping || baseMaterial.sources.wgsl?.rawTransforms?.includes("u_geometryMatrix") === true)));
    if (item.instanceTransforms && !gpuStreams?.instanceMatrices && !gpuInstanceStream(item, device, "forward") && (baseMaterial.renderState.cullMode !== "none" || baseMaterial.renderState.forceSinglePass === false) && instancedItemNeedsPerInstanceCullState(item, usesGeometryMatrix)) {
      if (hasInstanceVertexStreams(item.geometry)) throw new RenderDeviceError("Per-instance vertex streams cannot be expanded for mixed culling", "INSTANCE_STREAM_EXPANSION_UNSUPPORTED", {});
      for (const expanded of expandInstancedRenderItem(item, this.options.cameraViewProjectionMatrix, !item.instanceAttributes?.length)) {
        this.drawItem(device, expanded);
      }
      return;
    }
    // GU47 E-D: a `material.custom` vertex shader that reads `instanceMatrix` / `instanceColor` draws every instance in
    // one call from the same per-instance attribute buffer the generated path uses (no split, no per-instance expansion).
    const authorInstancing = item.instanceTransforms !== undefined && !generated && supportsAuthorInstancing(shader);
    const activeAttributes = shader.reflection.attributes;
    const namedInstancing = item.instanceTransforms !== undefined && !generated && !authorInstancing
      && baseMaterial instanceof PortableShaderMaterial
      && item.instanceAttributes?.some(field => activeAttributes.has(field.shaderName));
    // Phase 6: generated programs only know attribute-matrix instancing — the
    // uniform fallback (`u_instanceMatrices[64]`) exists only in the frozen
    // legacy library, so the >64 split and no-support expansion never apply
    // on this path.
    if (item.instanceTransforms && !generated && !authorInstancing && !namedInstancing && !supportsInstanceAttributes(shader) && instanceTransformCount(item) > MAX_GPU_INSTANCES) {
      if (hasInstanceVertexStreams(item.geometry)) throw new RenderDeviceError("Per-instance vertex streams cannot be split across legacy draws", "INSTANCE_STREAM_SPLIT_UNSUPPORTED", {});
      let base = instanceBase(item);
      for (const batch of splitInstanceTransforms(item.instanceTransforms)) {
        const split = { ...item, [INSTANCE_BASE]: base, instanceTransforms: batch, ...(item.instanceCount !== undefined ? { instanceCount: batch.length / 16 } : {}) };
        this.drawItem(device, split);
        base += batch.length / 16;
      }
      return;
    }
    if (item.instanceTransforms && !generated && !authorInstancing && !namedInstancing && !supportsInstanceAttributes(shader) && !supportsInstanceUniforms(shader)) {
      if (hasInstanceVertexStreams(item.geometry)) throw new RenderDeviceError("Per-instance vertex streams cannot be expanded for this shader", "INSTANCE_STREAM_EXPANSION_UNSUPPORTED", {});
      for (const expanded of expandInstancedRenderItem(item, this.options.cameraViewProjectionMatrix)) {
        this.drawItem(device, expanded);
      }
      return;
    }
    const drawFlags = rendererQrFlags(device);
    const e3Conjunction = qrE3CompilerLightingOn(drawFlags);
    const prd02Ibl = generated && e3Conjunction && this.lastProgramFeatures?.features[PRD02_IBL_FEATURE] !== undefined;
    const graphLighting = baseMaterial instanceof PortableShaderMaterial && baseMaterial.graphLightingModel === "metallic-roughness";
    const localProbes = (generated && this.lastProgramFeatures?.features[PRD02_LOCAL_PROBE_FEATURE] === true) || graphLighting
      ? prd02ItemProbeBindings(item, device) : null;
    const taggedProbes = prd02ItemProbeBindings(item);
    const environmentItem = taggedProbes ? globalEnvironmentItem(item, taggedProbes) : item;
    const opaqueBoard = this.options.framePass?.name === "prd01.opaque" ? this.options.frameContext?.blackboard : undefined;
    const deferFog = opaqueBoard?.get("prd07.volumetric.deferFog") === true;
    const itemFog = baseMaterial.fog === false || (!generated && deferFog) ? false : this.options.environmentFog;
    const selectedShadow = selectForwardShadowMap(this.options.shadowMap, item, this.options.cameraViewMatrix, this.options.cameraPosition);
    const effectiveShadow = selectedShadow && this.options.shadowMap && selectedShadow !== this.options.shadowMap
      ? { ...selectedShadow, pointLight: this.options.shadowMap.pointLight, spotLight: this.options.shadowMap.spotLight }
      : selectedShadow;
    const atlas = this.options.shadowMap?.localShadows;
    const rawStages = baseMaterial instanceof PortableShaderMaterial && baseMaterial.sources.wgsl?.raw;
    const standardParamSnapshot =
      material.parameterSnapshot === Material.prototype.parameterSnapshot ||
      material.parameterSnapshot === MaterialInstance.prototype.parameterSnapshot;
    const retainedSlotEligible =
      device.kind !== "mock" &&
      !staticCapture &&
      !combined &&
      standardParamSnapshot &&
      clipping.groups.length === 0 &&
      !advancedLighting &&
      !photometric?.active &&
      !projected?.active &&
      previewClipRange === undefined &&
      forwardDrawHooks.length === 0 &&
      !this.options.weightedTransparency &&
      !item.sceneGuide &&
      !item.morphTargets &&
      !item.morphWeights &&
      !rawStages &&
      !velocityFramePrepared(item);
    const shadowCascades = effectiveShadow?.cascades?.length ?? 0;
    const blackboardSize = this.options.frameContext?.blackboard?.size ?? 0;
    const slotKeyMask = retainedSlotEligible
      ? (
        (this.clusteredLighting !== null ? 1 : 0) |
        (itemFog ? 2 : 0) |
        (effectiveShadow !== undefined ? 4 : 0) |
        (shadowCascades > 0 ? 8 : 0) |
        (effectiveShadow?.pointLight ? 16 : 0) |
        (effectiveShadow?.spotLight ? 32 : 0) |
        (atlas ? 64 : 0) |
        (activeLocalShadows ? 128 : 0) |
        (item.receiveShadow !== false ? 256 : 0) |
        (this.options.selectiveBloom?.enabled ? 512 : 0) |
        (item.wrinkleStrength !== undefined ? 1024 : 0) |
        (item.instanceTransforms ? 2048 : 0) |
        (item.instanceColors ? 4096 : 0) |
        (item.skinning ? 8192 : 0) |
        (item.modelViewProjectionMatrix ? 16384 : 0) |
        (this.options.cameraViewMatrix ? 32768 : 0) |
        (this.options.customFrameCamera?.projectionMatrix || this.options.auraFrameCamera?.projectionMatrix ? 65536 : 0) |
        (this.contactMaskScope ? 131072 : 0) |
        (device.getDepthConvention?.()?.mode === "logarithmic" ? 262144 : 0) |
        (opaqueBoard ? 524288 : 0) |
        (localProbes ? 1048576 : 0) |
        (prd02Ibl ? 2097152 : 0) |
        (this.options.frameContext?.sceneDepth?.linearize ? 4194304 : 0) |
        (this.options.frameContext?.sceneDepth?.linearize?.projectionMatrixInverse ? 8388608 : 0) |
        (authorInstancing ? 16777216 : 0) |
        (namedInstancing ? 33554432 : 0) |
        (e3Conjunction ? 67108864 : 0) |
        (deferFog ? 134217728 : 0)
      )
      : -1;
    let retainedSlot: RetainedUniformSlot | undefined;
    let retainedReuse = false;
    let retainedAuthoredParams: ReadonlyMap<string, RecursiveUniformValue> | undefined;
    let uniforms: Map<string, UniformValue>;
    if (retainedSlotEligible) {
      retainedSlot = this.acquireRetainedUniformSlot(device, shader, material);
      uniforms = retainedSlot.map;
    } else {
      uniforms = generated ? this.acquireUniformPacket(device) : new Map<string, UniformValue>();
    }
    // Legacy WebGL can recover from a generated binding failure; a native
    // generated program must not silently lose features through that fallback.
    let binding: ReturnType<MaterialBinding["bindRecursive"]> | null = null;
    const bindMaterial = (currentShader: RenderShaderProgram) => {
      let hasNonFlat = false;
      if (baseMaterial instanceof PortableShaderMaterial) {
        hasNonFlat = baseMaterial.uniformSchema.some((uniform) => uniform.kind === "data");
        if (!hasNonFlat) {
          for (const value of material.parameterSnapshot().values()) {
            if (!isFlatUniformValue(value)) { hasNonFlat = true; break; }
          }
        }
      }
      const requiredAttributes = legacyRequiredAttributes(baseMaterial, item);
      return hasNonFlat ? this.materialBinding.bindRecursive(material, currentShader, requiredAttributes) : this.materialBinding.bind(material, currentShader, requiredAttributes);
    };
    const slotContextMatches =
      retainedSlot !== undefined &&
      retainedSlot.keyMask === slotKeyMask &&
      retainedSlot.envLighting === this.options.environmentLighting &&
      retainedSlot.envCube === environmentItem.environmentCube &&
      retainedSlot.itemFog === itemFog &&
      retainedSlot.shadowCascades === shadowCascades &&
      retainedSlot.blackboardSize === blackboardSize &&
      retainedSlot.flags === drawFlags &&
      retainedSlot.map.size === retainedSlot.expectedSize;
    let skipPortableCopy = false;
    if (
      generated &&
      slotContextMatches &&
      retainedSlot!.mode === "generated" &&
      !(baseMaterial instanceof PortableShaderMaterial) &&
      this.materialBinding.bindGenerated === staticPairMaterialBindGenerated &&
      sameGeneratedSlotFeatures(retainedSlot!.features, this.lastProgramFeatures)
    ) {
      const paramSnap = material.parameterSnapshot();
      if (retainedSlot!.paramSnapshot === paramSnap) {
        let texturesValid = true;
        const textures = retainedSlot!.textures;
        if (textures) {
          for (let t = 0; t < textures.length; t += 1) {
            if (textures[t]!.texture?.disposed) { texturesValid = false; break; }
          }
        }
        const extMaps = retainedSlot!.extMapSnapshots;
        if (texturesValid && extMaps) {
          for (let e = 0; e < extMaps.length; e += 1) {
            const snap = extMaps[e]!;
            const b = snap.binding;
            if (
              b.texture?.disposed ||
              b.offset[0] !== snap.ox || b.offset[1] !== snap.oy ||
              b.scale[0] !== snap.sx || b.scale[1] !== snap.sy ||
              b.rotation !== snap.rotation
            ) {
              texturesValid = false;
              break;
            }
          }
        }
        if (texturesValid) {
          retainedReuse = true;
          retainedAuthoredParams = paramSnap;
        }
      }
    } else if (
      !generated &&
      slotContextMatches &&
      retainedSlot!.mode === "portable" &&
      baseMaterial instanceof PortableShaderMaterial &&
      this.materialBinding.bind === staticPairMaterialBind &&
      this.materialBinding.bindRecursive === staticPairMaterialBindRecursive
    ) {
      const paramSnap = material.parameterSnapshot();
      if (retainedSlot!.portableParamSnapshot === paramSnap) {
        let texturesValid = true;
        const textures = retainedSlot!.textures;
        if (textures) {
          for (let t = 0; t < textures.length; t += 1) {
            const tex = textures[t]!;
            if (tex.texture?.disposed || !tex.validate().ok) { texturesValid = false; break; }
          }
        }
        if (texturesValid) {
          retainedReuse = true;
          skipPortableCopy = true;
          retainedAuthoredParams = paramSnap;
        }
      } else {
        const paramKeys = retainedSlot!.portableParamKeys;
        const floatKeys = retainedSlot!.portableFloatKeys;
        const lastValues = retainedSlot!.portableLastValues;
        if (paramKeys && floatKeys && lastValues && paramSnap.size === paramKeys.size) {
          let portableFastValid = true;
          paramSnap.forEach((value, name) => {
            if (!portableFastValid) return;
            if (!paramKeys.has(name)) { portableFastValid = false; return; }
            const prev = lastValues.get(name);
            if (Object.is(prev, value)) {
              if (isTextureBinding(value) && (value.texture?.disposed || !value.validate().ok)) {
                portableFastValid = false;
              }
            } else if (!(typeof value === "number" && Number.isFinite(value) && floatKeys.has(name))) {
              portableFastValid = false;
            }
          });
          if (portableFastValid) {
            paramSnap.forEach((value, name) => {
              if (!Object.is(lastValues.get(name), value)) {
                uniforms.set(name, value as UniformValue);
                lastValues.set(name, value);
              }
            });
            retainedSlot!.portableParamSnapshot = paramSnap;
            retainedReuse = true;
            skipPortableCopy = true;
            retainedAuthoredParams = paramSnap;
          }
        }
      }
    }
    if (!retainedReuse) {
      if (retainedSlot) {
        retainedSlot.mode = "none";
        retainedSlot.map.clear();
      }
      try {
        binding = generated
          ? this.materialBinding.bindGenerated(material, shader, this.lastProgramFeatures, uniforms)
          : bindMaterial(shader);
      } catch (error) {
        if ((photometric?.active || projected?.active) && error instanceof MaterialBindingError) {
          if (photometric?.active) {
            this.photometricUnsupported("material-binding-unsupported", "The profile material bindings are unavailable; scalar lighting is used.");
            photometric.active = false;
          }
          if (projected?.active) {
            this.projectedSpotUnsupported("material-binding-unsupported", "The projected image material bindings are unavailable; scalar lighting is used.");
            projected.active = false;
          }
          shader = this.getShader(baseMaterial, device, item, clipping, photometric, projected);
          if (!shader) return this.reportPendingProgramDraw(item, baseMaterial);
          generated = this.lastProgramFeatures !== undefined;
          retainedSlot = undefined;
          uniforms = generated ? this.acquireUniformPacket(device) : new Map<string, UniformValue>();
          binding = generated
            ? this.materialBinding.bindGenerated(material, shader, this.lastProgramFeatures, uniforms)
            : bindMaterial(shader);
        } else {
        if (combined && error instanceof MaterialBindingError) return false;
        if (item.sceneGuide || item.depthOutput || this.options.weightedTransparency || !(error instanceof MaterialBindingError) || rendererQrFlags(device).on("A3D_QR_STRICT") || advancedLighting || clipping.groups.length > 0
          || (generated && (device.kind === "webgpu" || (this.lastProgramFeatures && requiresGeneratedEffectsProgram(this.lastProgramFeatures))))) throw error;
        if (selective?.enabled) invalidateSelectiveBloomFrame(selective, "material-binding");
        warnBindingOnce(item, baseMaterial, error, generated);
        if (!generated) return;
        this.lastProgramFeatures = undefined;
        generated = false;
        retainedSlot = undefined;
        shader = this.legacyShader(baseMaterial, device, item);
        uniforms = new Map<string, UniformValue>();
        try {
          binding = bindMaterial(shader);
        } catch (legacyError) {
          if (!(legacyError instanceof MaterialBindingError)) throw legacyError;
          warnBindingOnce(item, baseMaterial, legacyError, false);
          return;
        }
        }
      }
    }
    // Keep structured values out of the legacy packet and carry them separately
    // until an explicitly capable WebGPU portable submission is selected.
    let portableUniforms: Map<string, RecursiveUniformValue> | undefined;
    if (!generated && !skipPortableCopy && binding) for (const [name, value] of binding.uniforms) {
      const descriptor = baseMaterial instanceof PortableShaderMaterial
        ? baseMaterial.uniformSchema.find((uniform) => uniform.name === name) : undefined;
      if (descriptor?.kind === "data" && device.kind === "webgl2") {
        // S5-WP05-03: WebGL2 binds a data uniform as its GL leaf uniforms.
        for (const [leaf, leafValue] of flattenPortableDataUniform(descriptor as PortableShaderUniformDescriptor, value, baseMaterial.name)) uniforms.set(leaf, leafValue);
      } else if (descriptor?.kind === "data" || !isFlatUniformValue(value)) {
        if (!descriptor || device.kind !== "webgpu" || !device.drawPortable) {
          throw new RenderDeviceError("Structured material uniforms require portable WebGPU submission", "PORTABLE_UNIFORM_BACKEND_UNSUPPORTED", { material: baseMaterial.name, uniform: name });
        }
        (portableUniforms ??= new Map<string, RecursiveUniformValue>()).set(name, value);
      } else uniforms.set(name, value);
    }
    if (combined && (baseMaterial instanceof PBRMaterial || baseMaterial instanceof InstancedPBRMaterial)) {
      const packed = LightUniforms.pack(this.shadedLights());
      uniforms.set("u_lightCount", packed.lightCount);
      uniforms.set("u_lightData", packed.data);
    }
    applyClusteredLightingUniforms(this.clusteredLighting, shader, uniforms);
    if (shader.reflection.uniforms.has(AREA_LIGHT_TEXTURE_UNIFORM)) uniforms.set(AREA_LIGHT_TEXTURE_UNIFORM, areaLightTextureBinding(this.shadedLights()));
    // Lobe texture arrays (LobeTexturePack.ts): built before the frame's passes; looked up (or built) per device.
    if (generated && this.lastProgramFeatures?.extensions.some((ext) => ext.mapPacks !== undefined)) {
      const packs = new Set<number>();
      for (const ext of this.lastProgramFeatures.extensions) for (const entry of Object.values(ext.mapPacks ?? {})) packs.add(entry.pack);
      for (const pack of packs) {
        const name = lobePackUniform(pack);
        const bound = lobeTexturePackBinding(device, material as { getParameter(name: string): unknown }, name);
        if (!bound) throw new RenderDeviceError("Packed lobe textures have no texture array for this material", "LOBE_TEXTURE_PACK_UNAVAILABLE", { material: baseMaterial.name, uniform: name });
        uniforms.set(name, bound);
      }
    }
    applyEnvironmentLightingUniforms(this.options.environmentLighting, environmentItem, shader, uniforms, { conjunction: e3Conjunction, generated });
    if (shader.reflection.uniforms.has(DIRECT_MULTISCATTER_UNIFORM) || (generated && device.kind === "webgpu")) {
      uniforms.set(DIRECT_MULTISCATTER_UNIFORM, directMultiscatterModel(device) === "kulla-conty" ? 1 : 0);
    }
    if (generated) applyGeneratedEnvironmentMapUniforms(this.options.environmentLighting, environmentItem, shader, uniforms, drawFlags);
    if (generated) applyGeneratedProceduralEnvironmentUniforms(this.options.environmentLighting, environmentItem, shader, uniforms, prd02Ibl);
    if (localProbes) {
      if (graphLighting) validateGraphEnvironmentUniforms(shader, [...GRAPH_LOCAL_PROBE_UNIFORMS, "u_a3dLocalProbeIntensity"], baseMaterial.name);
      for (const [name, value] of Object.entries(localProbes.uniforms)) uniforms.set(name, value);
      if (graphLighting) ensureGraphProbeCubeBindings(uniforms, baseMaterial.name);
      const intensity = uniforms.get("u_materialEnvironmentIntensity");
      uniforms.set("u_a3dLocalProbeIntensity", typeof intensity === "number" && Number.isFinite(intensity) ? Math.max(0, intensity) : 1);
    }
    if ((generated && this.lastProgramFeatures?.features[PRD02_IRRADIANCE_VOLUME_FEATURE] === true) || graphLighting) {
      const volume = prd02ItemIrradianceBindings(item, device);
      if (!volume && generated && this.lastProgramFeatures?.features[PRD02_IRRADIANCE_VOLUME_FEATURE] === true) {
        throw new RenderDeviceError("Selected irradiance volume is unavailable for this device", "IRRADIANCE_VOLUME_UNAVAILABLE", {});
      }
      if (volume) {
        if (graphLighting) validateGraphEnvironmentUniforms(shader, GRAPH_IRRADIANCE_VOLUME_UNIFORMS, baseMaterial.name);
        for (const [name, value] of Object.entries(volume.uniforms)) uniforms.set(name, value);
        if (graphLighting) validateGraphIrradianceBindings(uniforms, baseMaterial.name);
      }
    }
    if (graphLighting) {
      const cube = graphGlobalEnvironmentCube(this.options.environmentLighting, environmentItem);
      if (cube) {
        validateGraphEnvironmentUniforms(shader, ["u_graphGlobalEnvCube", "u_graphGlobalEnvCubeInfo", "u_graphGlobalEnvCubeEncoding", "u_graphGlobalEnvCubeDiffuseIntensity"], baseMaterial.name);
        uniforms.set("u_graphGlobalEnvCube", cube.binding);
        uniforms.set("u_graphGlobalEnvCubeInfo", cube.info);
        uniforms.set("u_graphGlobalEnvCubeEncoding", cube.encoding);
        uniforms.set("u_graphGlobalEnvCubeDiffuseIntensity", cube.diffuseIntensity);
      }
    }
    applyEnvironmentFogUniforms(itemFog, this.options.cameraViewMatrix, item, shader, uniforms);
    if (generated) applyGeneratedFogUniforms(itemFog, shader, uniforms, retainedAuthoredParams);
    applyForwardShadowMapUniforms(
      effectiveShadow,
      item,
      shader,
      uniforms,
      this.contactMaskScope
    );
    if (shader.reflection.uniforms.has("u_csmFar")) {
      const packet = this.passLightsStable
        ? (this.generatedCascadeMemo ??= buildGeneratedCascadeUniformsPacket(this.options, item))
        : buildGeneratedCascadeUniformsPacket(this.options, item);
      applyGeneratedCascadeUniformsPacket(packet, uniforms);
    }
    if (graphContactIndex >= 0 && ["u_contactShadowMask", "u_contactShadowMaskViewport", "u_contactShadowMaskStrength", "u_contactShadowMaskLayout", "u_contactShadowLightSlots"]
      .some((name) => !shader.reflection.uniforms.has(name))) {
      throw new RenderDeviceError("The selected graph shader lacks the contact shadow contract", "GRAPH_CONTACT_SHADOW_CONTRACT", { material: baseMaterial.name });
    }
    if (!generated && litPhysical) {
      const index = contactShadowLightIndex(this.contactMaskScope, item, this.shadedLights());
      if (index >= 0 && !shader.reflection.uniforms.has("u_contactShadowMask")) {
        throw new RenderDeviceError("The selected physical shader cannot receive the contact mask", "CONTACT_SHADOW_RECEIVER_UNSUPPORTED", { material: baseMaterial.name });
      }
      if (index >= 0 && !shader.reflection.uniforms.has("u_contactShadowLightIndex")) {
        throw new RenderDeviceError("The selected legacy shader cannot identify the contact-shadow light", "CONTACT_SHADOW_LEGACY_LIGHT_UNSUPPORTED", { material: baseMaterial.name });
      }
      if (index < 0 && shader.reflection.uniforms.has("u_contactShadowMaskStrength")) uniforms.set("u_contactShadowMaskStrength", 0);
      if (index >= 0 && shader.reflection.uniforms.has("u_contactShadowLightIndex")) uniforms.set("u_contactShadowLightIndex", index);
      if (index >= 0) {
        if (!shader.reflection.uniforms.has("u_contactShadowLightSlots")) {
          throw new RenderDeviceError("The selected legacy shader cannot map contact-shadow lights", "CONTACT_SHADOW_LEGACY_LIGHT_UNSUPPORTED", { material: baseMaterial.name });
        }
        uniforms.set("u_contactShadowLightSlots", contactShadowLightSlotTable(this.contactMaskScope, item, this.shadedLights())!);
      }
    }
    if (graphContactIndex >= 0) uniforms.set("u_contactShadowLightSlots", contactShadowLightSlotTable(this.contactMaskScope, item, this.shadedLights())!);
    if (generated && this.lastProgramFeatures?.shadows.contact) {
      const index = contactShadowLightIndex(this.contactMaskScope, item, this.shadedLights());
      if (index < 0) throw new RenderDeviceError("The contact shadow light changed during the draw", "CONTACT_SHADOW_MASK_STALE", {});
      uniforms.set("u_contactShadowLightIndex", index);
      uniforms.set("u_contactShadowLightSlots", contactShadowLightSlotTable(this.contactMaskScope, item, this.shadedLights())!);
    }
    // Portable graphs and native generated WebGPU programs consume the raw
    // atlas; generated WebGL retains the depth-comparison sampler.
    const graphRawAtlas = baseMaterial instanceof PortableShaderMaterial && shader.reflection.uniforms.has("u_localShadowAtlas");
    // Area PCSS (`AREA_SHADOW_PCSS_FEATURE`) reads raw depth on WebGL2 too.
    const areaPcssProgram = generated && this.lastProgramFeatures?.features[AREA_SHADOW_PCSS_FEATURE] === true;
    if ((graphRawAtlas || (generated && (device.kind === "webgpu" || atlas?.rawTexture?.texture?.format === "rgba16f" || areaPcssProgram))) && shader.reflection.uniforms.has("u_localShadowAtlas")) {
      if (item.receiveShadow !== false && atlas && activeLocalShadows) {
        const raw = atlas.rawTexture;
        if (!raw || !raw.texture || !raw.validate().ok || raw.texture.dimension !== "2d" || raw.sampler.compare !== undefined
          || raw.sampler.minFilter !== "nearest" || raw.sampler.magFilter !== "nearest"
          || (device.kind === "webgpu" && raw.texture.format === "depth24")) {
          throw new RenderDeviceError("Local shadows require a live nearest-sampled noncomparison atlas", graphRawAtlas ? "GRAPH_LOCAL_SHADOW_ATLAS_UNAVAILABLE" : "LOCAL_SHADOW_RAW_ATLAS_UNAVAILABLE", { material: baseMaterial.name });
        }
        applyForwardLocalShadowUniforms({ ...atlas, texture: raw }, item, shader, uniforms);
      } else {
        applyForwardLocalShadowUniforms(undefined, item, shader, uniforms);
        uniforms.set("u_localShadowAtlas", GRAPH_EMPTY_LOCAL_SHADOW_ATLAS);
      }
    } else {
      if (litPhysical && item.receiveShadow !== false && atlas && activeLocalShadows && shader.reflection.uniforms.has("u_localShadowAtlas")
        && (!atlas.texture || !atlas.texture.texture || !atlas.texture.validate().ok)) {
        throw new RenderDeviceError("The selected shader requires a live comparison shadow atlas", "LOCAL_SHADOW_ATLAS_UNAVAILABLE", { material: baseMaterial.name });
      }
      applyForwardLocalShadowUniforms(atlas, item, shader, uniforms);
    }
    applyOutputColorSpaceUniform(this.options.outputColorSpace ?? "srgb", item, shader, uniforms);
    if (!rawStages) applyCameraUniforms(this.options.cameraPosition, item, shader, uniforms);
    applyAlphaCutoffUniform(item, shader, uniforms, retainedAuthoredParams);
    if (item.sceneGuide?.channel === "id") uniforms.set("u_sceneId", item.sceneGuide.bytes);
    if (item.sceneGuide?.channel === "velocity") {
      uniforms.set("u_scenePrevious", item.sceneGuide.previousClip);
      uniforms.set("u_sceneHalfSize", item.sceneGuide.halfSize);
    }
    applyWrinkleUniform(item, shader, uniforms, retainedAuthoredParams);
    if (this.options.weightedTransparency) {
      const { phase, bindings } = this.options.weightedTransparency;
      const portableWeighted = !generated && baseMaterial instanceof PortableShaderMaterial;
      if (!portableWeighted && (!generated || this.lastProgramFeatures?.features[PROGRAM_TRANSPARENCY_FEATURE] !== phase)) {
        throw new RenderDeviceError("The weighted transparency shader is unavailable", "WEIGHTED_TRANSPARENCY_PROGRAM_UNAVAILABLE");
      }
      uniforms.set("u_a3dOpaqueDepth", bindings.depth);
      uniforms.set("u_a3dTransparencyDepthOrigin", bindings.depthOrigin);
      uniforms.set("u_a3dTransparencyReversedDepth", bindings.reversedDepth);
      uniforms.set("u_a3dTransparencyInputPremultiplied", 0);
      uniforms.set("u_a3dTransparencyWeightScale", bindings.weightScale ?? 1);
    }
    if (!rawStages) applyTransformUniforms(item, shader, uniforms, this.options.cameraViewProjectionMatrix,
      baseMaterial instanceof PortableShaderMaterial && baseMaterial.graphMaterial,
      () => this.acquireNormalMatrix(device));
    else if (baseMaterial instanceof PortableShaderMaterial && baseMaterial.sources.wgsl?.rawTransforms?.length) {
      const transforms = new Map<string, UniformValue>();
      applyTransformUniforms(item, shader, transforms, this.options.cameraViewProjectionMatrix, true,
        () => this.acquireNormalMatrix(device));
      for (const name of baseMaterial.sources.wgsl.rawTransforms) {
        const matrix = transforms.get(name);
        if (matrix !== undefined) uniforms.set(name, matrix);
      }
    }
    // threejs-parity SH-02: the frame-scoped built-ins `material.custom` shaders
    // may declare (u_time/u_resolution/u_viewMatrix/u_projectionMatrix) — bound
    // only when the program actually reflects them, mirroring applyCameraUniforms.
    if (!rawStages) applyCustomShaderFrameUniforms(this.options, this.frameWidth, this.frameHeight, shader, uniforms, retainedAuthoredParams);
    if (clippedLine && typeof uniforms.get("u_lineWorldUnits") === "number" && (uniforms.get("u_lineWorldUnits") as number) > 0.5) {
      bindClippedLineRasterCamera(this.options, uniforms);
    }
    // GU47 E-D: `a3d_lights` / sun / hemisphere / fog built-ins for `material.custom` programs (reflection-guarded).
    if (!rawStages && baseMaterial instanceof PortableShaderMaterial) {
      applyCustomShaderLightingUniforms(this.options, itemFog, shader, uniforms, this.customFrameCache, retainedAuthoredParams);
      const linearize = this.options.frameContext?.sceneDepth?.linearize;
      if (linearize && shader.reflection.uniforms.has("u_a3dDepthLinearize")) {
        uniforms.set("u_a3dDepthLinearize", sceneDepthLinearizeUniform(linearize));
      }
      if (linearize?.projectionMatrixInverse && shader.reflection.uniforms.has("u_a3dInverseProjection")) {
        uniforms.set("u_a3dInverseProjection", linearize.projectionMatrixInverse);
      }
      if (shader.reflection.uniforms.has("u_a3dDepthState")) {
        const depth = device.getDepthConvention?.() ?? linearize?.depth;
        uniforms.set("u_a3dDepthState", [depth?.clearValue ?? 1, depth?.biasSign ?? 1,
          (this.options.projectionClipRange ?? linearize?.depth?.clipRange) === "zero-to-one" ? 1 : 0,
          depth?.precision === "full" ? 1 : depth?.precision === "reduced" ? -1 : 0]);
      }
      // `a3d_scene_depth` (`material.custom({ sceneDepth: true })`): the opaque depth snapshot for transparent-phase draws.
      applySceneDepthUniforms(device, shader, uniforms, this.options.frameContext, drawsAfterSceneDepthCopy(baseMaterial.renderState),
        (this.options.projectionClipRange ?? linearize?.depth?.clipRange) === "zero-to-one");
      if (baseMaterial.graphLightingModel === "metallic-roughness") {
        if (shader.reflection.uniforms.has("u_dfgLut")) uniforms.set("u_dfgLut", dfgLutBinding());
        if (shader.reflection.uniforms.has("u_graphBackdrop")) {
          const capture = capturedTransmissionTarget(this.options.frameContext);
          if (!capture) throw new RenderDeviceError("Graph transmission requires an opaque frame capture", "TRANSMISSION_CAPTURE_UNAVAILABLE");
          uniforms.set("u_graphBackdrop", new TextureBinding({ name: "u_graphBackdrop", texture: capture.texture,
            sampler: Sampler.trilinear({ wrap: "clamp" }), required: true, expectedDimension: "2d" }));
          uniforms.set("u_graphBackdropSize", new Float32Array([capture.width, capture.height]));
        }
        applyGraphEnvironmentShIntensity(this.options.environmentLighting, uniforms, item);
      }
      if (graphReceiver) applyGraphCascadeUniforms(this.options, item, device, shader, uniforms);
      if (shader.reflection.uniforms.has("u_a3dClipRange") && (baseMaterial.graphMaterial || PortableShaderMaterial.hasGraphClippingContract(baseMaterial))) {
        // The frame camera's convention names its projection range (zero-to-one
        // for a reversed WebGPU frame rebuilt for native clip depth).
        uniforms.set("u_a3dClipRange", (this.options.projectionClipRange ?? this.options.frameContext?.camera?.depth?.clipRange) === "zero-to-one" ? 1 : 0);
      }
      if (shader.reflection.uniforms.has("u_a3dInstanceBase")) uniforms.set("u_a3dInstanceBase", instanceBase(item));
      // `instanceColor` reads white unless this instanced draw carries per-instance colours.
      if (shader.reflection.uniforms.has("u_a3dInstanceColors")) {
        uniforms.set("u_a3dInstanceColors", authorInstancing && item.instanceColors !== undefined ? 1 : 0);
      }
    }
    bindVelocityUniforms?.(item, uniforms);
    if (forwardDrawHooks.length > 0) {
      for (const hook of forwardDrawHooks) hook.bind(item, shader, (name, value) => uniforms.set(name, value));
    }
    if (generated && this.lastProgramFeatures) {
      // Reused generated programs must reset both switches on ordinary draws.
      if (this.lastProgramFeatures.lighting === "lit") {
        // Zero identifies authored tangent data, 1..4 identify generated UV0..UV3.
        if (this.lastProgramFeatures.features["prd04.tangentFrame"]) {
          uniforms.set("u_generatedTangentUv", (item.geometry.generatedTangentUvSet ?? -1) + 1);
        }
        if (!uniforms.has("u_emissionOnly")) uniforms.set("u_emissionOnly", 0);
        if (!uniforms.has("u_specularGlossinessMap")) uniforms.set("u_specularGlossinessMap", 0);
      }
      // C-02 `ShaderFeature.bindUniforms` for the features this draw selected.
      bindShaderFeatureUniforms(this.lastProgramFeatures.features, rendererQrFlags(device), item,
        (name, value) => uniforms.set(name, value), this.options.frameContext,
        selective?.enabled && selective.valid ? (feature) => { if (!stockSelectiveFeature(feature)) invalidateSelectiveBloomFrame(selective, "shader-feature"); } : undefined);
      if (item.skinning) {
        registeredPrd06SkinningPaletteCache()?.prime(paletteKeyOf(item.skinning) ?? item.skinning, device);
      }
      // The post-opaque froxel pass owns these media exactly once. Retain
      // the same generated program and uniform layout for transparent draws.
      if (opaqueBoard && uniforms.has("u_fogMode")) {
        if (deferFog) uniforms.set("u_fogMode", 0);
        else if (opaqueBoard.get("prd07.volumetric.deferVolumes")) uniforms.set("u_fogVolumes", new Float32Array(64));
      }
      // E3 stage-2b bind site: `prd02.ibl` has no feature-local bind (the
      // probe, knob and ambient are pass state, not item state), so the
      // PRD-02 environment pack is bound here, in the feature-bind slot.
      if (prd02Ibl) applyPrd02EnvironmentUniforms(this.options.environmentLighting, environmentItem, material, uniforms);
      // C-03 `lobe.bind` (04-LOBES): descriptor factors and lobe textures for the
      // lobes this record carries. Material parameters stay authoritative.
      // When reusing a retained generated slot (unchanged material, params,
      // features, and flags), all lobe uniforms are already present in `uniforms`.
      if (!retainedReuse || (selective?.enabled && selective.valid && this.lastProgramFeatures.extensions.length > 0)) {
        bindMaterialLobeUniforms(this.lastProgramFeatures.extensions, baseMaterial, rendererQrFlags(device),
          (name, value) => { if (!uniforms.has(name)) uniforms.set(name, value); },
          selective?.enabled && selective.valid ? (lobe) => { if (!isRegisteredStockPrd04Lobe(lobe)) invalidateSelectiveBloomFrame(selective, "material-lobe"); } : undefined);
      }
    }
    if (generated && this.lastProgramFeatures?.features[SELECTIVE_BLOOM_FEATURE] === true && this.options.selectiveBloom?.enabled) {
      uniforms.set("u_a3dBloomWeight", resolveBloomWeight(this.options.selectiveBloom.weights?.get(sourceItem) ?? item.bloomWeight));
      uniforms.set("u_a3dBloomMaxRadiance", this.options.selectiveBloom.maxRadiance ?? 65504);
    }
    if (previewClipRange !== undefined && baseMaterial instanceof DepthPreviewMaterial) {
      // Draw hooks can mutate the item or frame after the initial preflight.
      const currentRange = validateDepthPreviewDraw(sourceItem, baseMaterial, this.options, device);
      bindDepthPreviewFrameUniforms(this.options, item, baseMaterial, shader, uniforms, currentRange);
    }
    let transientPalette: TextureBinding | undefined;
    try {
      if (item.skinning && !generated) {
        // Legacy skinned programs take the u_jointMatrices palette; on the
        // generated path prd06.deform's bindUniforms binds the bone texture, and
        // a generated draw without it has no skin attributes (featuresForGeometry).
        const graphSkinning = baseMaterial instanceof PortableShaderMaterial && (baseMaterial.graphMaterial || !!baseMaterial.graphSkinningShaderKeys);
        if (graphSkinning) for (const name of ["u_jointMatrices", "u_jointCount", "u_jointPaletteMode", "u_jointPaletteTexture", "u_jointPaletteTextureSize"]) uniforms.delete(name);
        transientPalette = this.skinningPaletteUploads.bind(item, item.skinning, baseMaterial, shader, uniforms, device);
        if (graphSkinning && (!uniforms.has("u_jointMatrices") || !uniforms.has("u_jointCount") || !uniforms.has("u_jointPaletteMode") || !uniforms.has("u_jointPaletteTexture") || !uniforms.has("u_jointPaletteTextureSize"))) {
          throw new RenderDeviceError("Shader graph skinning palette was not bound", "GRAPH_SKINNING_PALETTE_UNAVAILABLE", { material: baseMaterial.name });
        }
      }
      // A texture-instanced program (A3D_INSTANCE_TEXTURE) reads the CPU instance list from its instance texture.
      const gpuInstances = gpuStreams?.instanceMatrices && !readsInstanceTexture(shader) && (generated || authorInstancing || supportsInstanceAttributes(shader)) ? gpuStreams : undefined;
      const instanceBinding = gpuInstances
        ? gpuInstanceBinding(item, shader, uniforms, gpuInstances.instanceMatrices!, gpuInstances.instanceColors, device, generated || authorInstancing)
        : namedInstancing
        ? namedInstanceBinding(device, item)
        : item.instanceTransforms ? this.applyInstanceBinding(device, item, shader, uniforms, generated || authorInstancing)
        : plainInstanceBinding(device, shader, item.instanceCount ?? 1, generated || hasInstanceVertexStreams(item.geometry));
      let geometry: Geometry | undefined;
      try {
        if (authorInstancing) uniforms.set("u_a3dInstancing", 1);
        const gpuMorph = item.morphTargets || item.morphWeights ? applyGpuMorphUniforms(item, shader, uniforms) : false;
        geometry = gpuMorph ? item.geometry : resolveRenderGeometry(item);
        // The legacy descriptor may require attributes intentionally omitted
        // from the generated variant; validate its own geometry contract here.
        if (!generated) validateMaterialGeometryContract(item, baseMaterial, geometry);
        const drawRange = resolveDrawRange(geometry, item.drawRange);
        // three's setDrawRange(0, 0) draws nothing; the device rejects zero-count draws, so skip here.
        if (drawRange.count === 0) return;
        const safeFeatures = this.lastProgramFeatures && this.lastProgramFeatures.extensions.length === 0 &&
          Object.keys(this.lastProgramFeatures.features).every((name) => ["a3d.nativePrimitive", "a3d.output.srgb", "a3d.clipping", PROGRAM_LAMBERT_FEATURE,
            "prd02.ibl", "prd02.shadowFilter", "prd03.indirectFraction"].includes(name));
        const candidate = combined && geometry === item.geometry ? packedLoopCandidate(device, combined.items[0]!)
          : !nativePoint && generated && safeFeatures && packedLoopMemberFor(item) && geometry === item.geometry &&
          [UnlitMaterial.prototype, PBRMaterial.prototype, TexturedPBRMaterial.prototype,
            InstancedUnlitMaterial.prototype, InstancedPBRMaterial.prototype].includes(Object.getPrototypeOf(baseMaterial)) &&
          isTrustedDefaultShaderLibrary(this.shaderLibrary) ? packedLoopCandidate(device, item) : undefined;
        const usePacked = candidate && drawRange.start === candidate.sourceRange.start && drawRange.count === candidate.sourceRange.count;
        if (combined && !usePacked) return false;
        let submittedGeometry = usePacked ? candidate.packedGeometry : geometry;
        let submittedRange = usePacked ? candidate.packedRange : drawRange;
        let submittedVertices: readonly (RenderBuffer | undefined)[] | undefined;
        let submittedVertex: RenderBuffer | undefined;
        let submittedIndex: RenderBuffer | undefined;
        if (!nativePoint) {
          submittedVertices = submittedGeometry.uploadVertexBuffers(device, instanceBinding.count);
          // RenderItem.gpuStreams.vertex: the producer's buffer replaces slot 0 (same record layout); nothing is uploaded for it.
          if (gpuStreams?.vertex && !usePacked && submittedGeometry === item.geometry) submittedVertices = [gpuStreams.vertex, ...submittedVertices.slice(1)];
          submittedVertex = submittedVertices[0];
          if (!submittedVertex) throw new RenderDeviceError("Geometry has no primary vertex stream", "MISSING_VERTEX_BUFFER", {});
          submittedIndex = submittedGeometry.indexBuffer?.upload(device);
          if (!preflight && gpuStreams && (gpuInstances || gpuStreams.vertex)) item.gpuStreams?.onBind?.();
        }
        const pipeline = nativePoint ? undefined : this.pipelineFor(device, item, baseMaterial, shader, geometry, usesGeometryMatrix);
        const nativeStorageBindings = baseMaterial instanceof PortableShaderMaterial && baseMaterial.graphRequiresWebGPU
          ? baseMaterial.graphStorageBindings("forward") : undefined;
        if (clipping.groups.length > 0) {
          assertForwardClippingSupported(item, clipping, { flags: rendererQrFlags(device), cameraViewMatrix: this.spriteFrameCamera?.view ?? this.options.cameraViewMatrix, shaderLibrary: this.shaderLibrary });
          if (generated ? this.lastProgramFeatures?.features[PROGRAM_CLIPPING_FEATURE] !== true
            : !clippedLine && !PortableShaderMaterial.hasGraphClippingContract(baseMaterial, shader.label)) {
            throw new RenderDeviceError("The selected shader does not preserve clipping", "FORWARD_CLIPPING_PROGRAM_UNSUPPORTED", { material: baseMaterial.name });
          }
          for (const [name, value] of createClippingUniforms(clipping)) {
            if (!shader.reflection.uniforms.has(name)) throw new RenderDeviceError("The selected shader lacks a clipping uniform", "FORWARD_CLIPPING_SHADER_CONTRACT", { material: baseMaterial.name, name });
            uniforms.set(name, value);
          }
          if (material.getParameter("u_spriteMode") === 1) {
            const model = uniforms.get("u_modelMatrix");
            const viewInverse = spriteClipInverse(this.spriteFrameCamera?.view ?? this.options.cameraViewMatrix ?? identityMatrix());
            const modelInverse = model instanceof Float32Array || Array.isArray(model) ? spriteClipInverse(model) : undefined;
            if (!viewInverse || (clipping.groups.some((group) => group.space === "local") && !modelInverse)) {
              throw new RenderDeviceError("Clipped sprites require finite, affine and invertible view and local transforms", "FORWARD_CLIPPING_SPRITE_TRANSFORM", { label: item.label });
            }
            for (const name of ["u_a3dSpriteViewToWorld", "u_a3dSpriteWorldToObject"]) {
              if (!shader.reflection.uniforms.has(name)) throw new RenderDeviceError("The selected sprite shader lacks a clipping transform", "FORWARD_CLIPPING_SHADER_CONTRACT", { material: baseMaterial.name, name });
            }
            uniforms.set("u_a3dSpriteViewToWorld", viewInverse);
            uniforms.set("u_a3dSpriteWorldToObject", modelInverse ?? new Float32Array(identityMatrix()));
          }
          if (clippedLine) bindClippedLineInverse(uniforms, shader, item);
        } else if (baseMaterial instanceof PortableShaderMaterial
          && shader.reflection.uniforms.has("u_a3dClipGroupCount")
          && (PortableShaderMaterial.hasGraphClippingContract(baseMaterial, shader.label)
            || (baseMaterial.graphMaterial && material.getParameter("u_a3dClipGroupCount") === undefined))) {
          // A reused graph shader must never retain the previous draw's groups.
          uniforms.set("u_a3dClipGroupCount", 0);
        }
        const logDepth = device.getDepthConvention?.();
        if (logDepth?.mode === "logarithmic") {
          // Every draw of a logarithmic frame must write the same encoded
          // fragment depth; a program that cannot would mis-order surfaces.
          if (!generated || this.lastProgramFeatures?.features[PROGRAM_LOG_DEPTH_FEATURE] !== true
            || !shader.reflection.uniforms.has("u_a3dLogDepthView") || !shader.reflection.uniforms.has("u_a3dLogDepthRange")) {
            throw new RenderDeviceError("The selected shader does not write logarithmic fragment depth", "FORWARD_LOG_DEPTH_PROGRAM_UNSUPPORTED", { material: baseMaterial.name, label: item.label });
          }
          const view = this.spriteFrameCamera?.view ?? this.options.cameraViewMatrix;
          const range = logDepth.logRange;
          if (!view || !range) throw new RenderDeviceError("Logarithmic depth requires the frame view matrix and near/far range", "FORWARD_LOG_DEPTH_FRAME_UNAVAILABLE", { label: item.label });
          uniforms.set("u_a3dLogDepthView", new Float32Array(toMat4Values(view, "cameraViewMatrix", item.label)));
          uniforms.set("u_a3dLogDepthRange", [range.near, range.far]);
        }
        if (advancedLighting) {
          // User hooks and geometry resolution can change attachments. Check
          // the ticket and certificate after them, directly before submission.
          const current = advancedLightingItemBinding(item, this.options.frameContext);
          if (!current) throw new RenderDeviceError("Advanced lighting disappeared during draw", "ADVANCED_LIGHTING_RESOURCE_CHANGED", {});
          for (const [name, value] of Object.entries(advancedLightingFeatures(current))) {
            if (!graphProbeGrid && this.lastProgramFeatures?.features[name] !== value) {
              throw new RenderDeviceError("Advanced lighting changed after shader selection", "ADVANCED_LIGHTING_RESOURCE_CHANGED", { name });
            }
          }
          for (const [name, value] of Object.entries(current.uniforms)) {
            if (!shader.reflection.uniforms.has(name)) throw new RenderDeviceError("Generated program lacks an advanced lighting binding", "ADVANCED_LIGHTING_SHADER_CONTRACT", { name });
            uniforms.set(name, value);
          }
        }
        if (this.lastProgramFeatures?.features[VOXEL_REFLECTIONS_FEATURE] === true) {
          const reflection = this.options.frameContext ? voxelReflectionItemBinding(item, this.options.frameContext) : null;
          if (!reflection) throw new RenderDeviceError("Voxel reflections disappeared during draw", "ADVANCED_LIGHTING_RESOURCE_CHANGED", {});
          for (const [name, value] of Object.entries(reflection)) {
            if (!shader.reflection.uniforms.has(name)) throw new RenderDeviceError("Generated program lacks a voxel reflection binding", "ADVANCED_LIGHTING_SHADER_CONTRACT", { name });
            uniforms.set(name, value);
          }
        }
        const generatedContact = generated && this.lastProgramFeatures?.shadows.contact === true;
        if (resolveContactShadowMask(this.contactMaskScope) && !this.contactProvidersSafe(device)) {
          throw new RenderDeviceError("Contact shadow forward providers changed during the draw", "CONTACT_SHADOW_DEPTH_STALE", { label: item.label });
        }
        validateContactShadowReceiver(baseMaterial, receiverContactIndex, this.contactMaskScope);
        if (litPhysical && contactShadowLightIndex(this.contactMaskScope, item, this.shadedLights()) !== receiverContactIndex) {
          throw new RenderDeviceError("The contact shadow selection changed during the draw", "CONTACT_SHADOW_MASK_STALE", {});
        }
        if (generatedContact || receiverContactIndex >= 0) {
          const mask = resolveContactShadowMask(this.contactMaskScope);
          const binding = uniforms.get("u_contactShadowMask");
          if (!mask || !isTextureBinding(binding) || binding.texture !== mask.texture
            || uniforms.get("u_contactShadowMaskStrength") !== Math.min(1, mask.strength)
            || uniforms.get("u_contactShadowLightIndex") !== contactShadowLightIndex(this.contactMaskScope, item, this.shadedLights())) {
            throw new RenderDeviceError("The scoped contact shadow mask changed during the draw", "CONTACT_SHADOW_MASK_STALE", {});
          }
        }
        if (photometric?.active) {
          const frame = this.options.photometricFrame!;
          if ((!specializedLightPrograms.has(shader) && (!generated || this.lastProgramFeatures?.features[PHOTOMETRIC_PROFILE_FEATURE] !== true)) ||
              !photometric.lease.isCurrent(frame.identity) || !photometric.sourceCurrent()) {
            this.photometricUnsupported("draw-changed", "Photometric light data changed during the draw; this draw was skipped.");
            return;
          }
          uniforms.set("u_lightCount", photometric.selection.packed.lightCount);
          uniforms.set("u_lightData", photometric.selection.packed.data);
          uniforms.set("u_a3dPhotometricOffsets", photometric.packet.offsets);
          uniforms.set("u_a3dPhotometricMeta", photometric.packet.meta);
          uniforms.set("u_a3dPhotometricAtlas", photometric.packet.binding);
        }
        if (nativePoint) {
          if (!generated || !isNativePointQuadDevice(device) || geometry !== item.geometry
            || this.lastProgramFeatures?.features["a3d.nativePrimitive"] !== "points") {
            throw new RenderDeviceError("Generated WebGPU points require the point-quad path", "NATIVE_UNLIT_POINTS_UNSUPPORTED", { material: baseMaterial.name });
          }
          // Preserve the logical item through callbacks; only the checked
          // submission needs the implicit default material made explicit.
          this.submitNativePoint(device, item.material ? item : { ...item, material }, drawRange, shader, uniforms, baseMaterial);
          return;
        }
        if (combined) {
          const features = this.lastProgramFeatures;
          const bytes = combined.texture.data;
          if (!generated || !features || features.features["parity.batchDraw"] !== "multi-draw"
            || features.features["prd11.drawId"] !== undefined || features.extensions.length !== 0 || features.instancing !== undefined
            || features.vertexColors || Object.values(features.maps).some(Boolean)
            || [...INSTANCE_MATRIX_ATTRIBUTE_NAMES, "a_instanceColor"].some((name) => shader.reflection.attributes.has(name))
            || Object.keys(features.features).some((name) => !["parity.batchDraw", "a3d.nativePrimitive", "a3d.output.srgb", PROGRAM_LAMBERT_FEATURE].includes(name))
            || !shader.reflection.uniforms.has("u_a3dDrawData") || shader.reflection.uniforms.has("u_drawId")
            || uniforms.get("u_a3dDrawData") !== drawDataBindingFor(combined.texture)
            || combined.texture.disposed || combined.texture.revision !== combined.textureRevision || !(bytes instanceof Float32Array)
            || bytes.length !== combined.rows.length * 24 || combined.rows.some((row, rowIndex) => {
              const current = combined.staged.drawData.drawTexels(rowIndex);
              return row.some((value, index) => !Object.is(value, current[index]) || !Object.is(value, bytes[rowIndex * 24 + index]));
            }) || !pipeline || !submittedVertex || !submittedIndex || !submittedGeometry.indexBuffer
            || !this.combinedRunCurrent(device, combined.items, combined.run)
            || !packedLoopDrawDataCurrent(device, combined.staged.drawData) || !combinedWebGLDevice(device)) return false;
          const base = pipeline.createDrawCommand({ label: item.label, vertexBuffer: submittedVertex,
            ...(submittedVertices === undefined ? {} : { vertexBuffers: submittedVertices }),
            vertexCount: submittedGeometry.vertexBuffer.vertexCount, uniforms, indexBuffer: submittedIndex,
            indexType: submittedGeometry.indexBuffer.type, indexCount: combined.run.members[0]!.indexCount,
            firstIndex: combined.run.members[0]!.firstIndex, instanceCount: 1 });
          const commands = combined.run.members.map((member) => ({ ...base, firstIndex: member.firstIndex, indexCount: member.indexCount }));
          // No fallback is allowed after the device enters a native attempt;
          // false means its combined-only method performed no draw at all.
          combined.attempted = true;
          let submitted: boolean;
          try { submitted = device.tryMultiDrawElementsInstanced(commands); }
          catch (error) {
            // An ordinary failed first draw has already performed one logical
            // material update. Preserve it, without replaying any member.
            this.applyLightUniforms(material);
            throw error;
          }
          if (submitted) for (const _member of combined.items) this.applyLightUniforms(material);
          return submitted;
        }
        // Shader selection and all item callbacks use the logical geometry.
        // A synchronous loop may then replace just its equivalent vertex/index
        // storage and range, leaving one ordinary device draw per member.
        // Uploads and feature binders can invoke code after the initial check.
        // Fall back to the source if a member or supported device entry moved.
        if (usePacked && packedLoopCandidate(device, item) !== candidate) {
          submittedGeometry = geometry;
          submittedRange = drawRange;
          submittedVertices = geometry.uploadVertexBuffers(device, instanceBinding.count);
          submittedVertex = submittedVertices[0];
          if (!submittedVertex) throw new RenderDeviceError("Geometry has no primary vertex stream", "MISSING_VERTEX_BUFFER", {});
          submittedIndex = geometry.indexBuffer?.upload(device);
        }
        if (!pipeline || !submittedVertex) throw new RenderDeviceError("Forward draw resources are unavailable", "MISSING_VERTEX_BUFFER", {});
        if (this.options.nativeDepthCoverage) {
          this.options.nativeDepthCoverage.assertCurrent();
          if (!generated || this.lastProgramFeatures?.features[DEPTH_COVERAGE_FEATURE] !== true || nativePoint || combined || usePacked) {
            throw new RenderDeviceError("The selected draw cannot preserve native depth coverage", "NATIVE_DOF_COVERAGE_DRAW_UNSUPPORTED");
          }
        }
        if (projected?.active) {
          const frame = this.options.projectedSpotFrame!;
          if (!projectedSpotItemSupported(item) || (!specializedLightPrograms.has(shader) && (!generated ||
              this.lastProgramFeatures?.features[PROJECTED_SPOT_FEATURE] !== true || this.lastProgramFeatures.instancing ||
              this.lastProgramFeatures.skinning || this.lastProgramFeatures.morph || this.lastProgramFeatures.drawId ||
              this.lastProgramFeatures.features["prd06.deform"] !== undefined)) ||
              !projected.sourceCurrent() || !projected.packet.isCurrent(frame.identity) ||
              (photometric?.active && (photometric.selection !== projected.selection ||
                !photometric.lease.isCurrent(this.options.photometricFrame!.identity) || !photometric.sourceCurrent()))) {
            this.projectedSpotUnsupported("draw-changed", "Projected light data changed during the draw; this draw was skipped.");
            return;
          }
          uniforms.set("u_lightCount", projected.selection.packed.lightCount);
          uniforms.set("u_lightData", projected.selection.packed.data);
          for (const [name, value] of Object.entries(projected.packet.uniforms)) uniforms.set(name, value);
          const usedSamplers = [...uniforms].filter(([name, value]) => shader!.reflection.uniforms.has(name) && isTextureBinding(value)).length;
          const limit = device.info.maxFragmentTextureUnits ?? (device.kind === "webgpu" ? 16 : undefined);
          if (!Number.isSafeInteger(limit) || usedSamplers > limit!) {
            this.projectedSpotUnsupported("sampler-budget", "The projected image exceeds the available texture units; this draw was skipped.");
            return;
          }
        }
        if (retainedSlot && !retainedReuse && uniforms === retainedSlot.map && !portableUniforms?.size) {
          if (
            generated &&
            !(baseMaterial instanceof PortableShaderMaterial) &&
            this.materialBinding.bindGenerated === staticPairMaterialBindGenerated &&
            this.lastProgramFeatures !== undefined
          ) {
            const paramSnap = material.parameterSnapshot();
            let extMapSnapshots: RetainedExtMapSnapshot[] | undefined;
            const exts = this.lastProgramFeatures.extensions;
            for (let i = 0; i < exts.length; i += 1) {
              const slots = exts[i]!.maps;
              for (let j = 0; j < slots.length; j += 1) {
                const candidate = paramSnap.get(`u_${slots[j]!}Texture`);
                if (isTextureBinding(candidate)) {
                  (extMapSnapshots ??= []).push({
                    binding: candidate,
                    ox: candidate.offset[0] ?? 0,
                    oy: candidate.offset[1] ?? 0,
                    sx: candidate.scale[0] ?? 1,
                    sy: candidate.scale[1] ?? 1,
                    rotation: candidate.rotation
                  });
                }
              }
            }
            retainedSlot.mode = "generated";
            retainedSlot.paramSnapshot = paramSnap;
            retainedSlot.features = this.lastProgramFeatures;
            retainedSlot.textures = textureBindingsForSnapshot(paramSnap);
            retainedSlot.extMapSnapshots = extMapSnapshots;
            retainedSlot.keyMask = slotKeyMask;
            retainedSlot.envLighting = this.options.environmentLighting;
            retainedSlot.envCube = environmentItem.environmentCube;
            retainedSlot.itemFog = itemFog;
            retainedSlot.shadowCascades = shadowCascades;
            retainedSlot.blackboardSize = blackboardSize;
            retainedSlot.flags = drawFlags;
            retainedSlot.expectedSize = uniforms.size;
          } else if (
            !generated &&
            baseMaterial instanceof PortableShaderMaterial &&
            this.materialBinding.bind === staticPairMaterialBind &&
            this.materialBinding.bindRecursive === staticPairMaterialBindRecursive &&
            !baseMaterial.uniformSchema.some((u) => u.kind === "data")
          ) {
            const paramSnap = material.parameterSnapshot();
            let allFlat = true;
            const paramKeys = new Set<string>();
            const floatKeys = new Set<string>();
            const lastValues = new Map<string, RecursiveUniformValue>();
            paramSnap.forEach((value, name) => {
              if (!isFlatUniformValue(value)) { allFlat = false; return; }
              paramKeys.add(name);
              lastValues.set(name, value);
              if (typeof value === "number") {
                const desc = baseMaterial.uniformSchema.find((u) => u.name === name);
                if (!desc || desc.kind === "float") floatKeys.add(name);
              }
            });
            if (allFlat) {
              retainedSlot.mode = "portable";
              retainedSlot.portableParamSnapshot = paramSnap;
              retainedSlot.portableLastValues = lastValues;
              retainedSlot.textures = textureBindingsForSnapshot(paramSnap);
              retainedSlot.portableParamKeys = paramKeys;
              retainedSlot.portableFloatKeys = floatKeys;
              retainedSlot.keyMask = slotKeyMask;
              retainedSlot.envLighting = this.options.environmentLighting;
              retainedSlot.envCube = environmentItem.environmentCube;
              retainedSlot.itemFog = itemFog;
              retainedSlot.shadowCascades = shadowCascades;
              retainedSlot.blackboardSize = blackboardSize;
              retainedSlot.flags = drawFlags;
              retainedSlot.expectedSize = uniforms.size;
            }
          }
        }
        const drawBindings = { item, vertexBuffer: submittedVertex,
          mirrored: pipeline.renderState.forceSinglePass === false && renderItemHasNegativeHandedness(item, usesGeometryMatrix),
          vertexBuffers: submittedVertices, indexBuffer: submittedIndex, drawRange: submittedRange, uniforms, instanceBinding, nativeStorageBindings,
          checked: (receiverContactIndex >= 0 && device.kind === "webgpu") || Boolean(this.options.nativeDepthCoverage) };
        if (staticCapture) {
          if (generated !== (staticCapture.generatedRequested === true)
            || (generated && (!staticCapture.generated || staticCapture.generated.program !== shader
              || !staticGeneratedUnlitFeaturesSafe(staticCapture.generated.features)))
            || nativePoint || combined || usePacked || ("indirect" in instanceBinding && instanceBinding.indirect !== undefined) || geometry !== item.geometry || !submittedIndex || customSsrShaderKeyFor(baseMaterial, device) !== undefined
            || pipeline.createDrawCommand !== staticPairPipelineCommand || advancedLighting || photometric?.active || projected?.active
            || clipping.groups.length || generatedContact || receiverContactIndex >= 0 || this.options.nativeDepthCoverage) return false;
          staticCapture.command = createForwardDrawCommand(pipeline, submittedGeometry, instanceBinding.count, submittedRange, drawBindings);
          return true;
        }
        // Retain the resolved opaque packet for depth-equal restoration only.
        // No user callbacks, shader features or uniform binders run a second time.
        if (baseMaterial.fog === false && opaqueBoard) {
          const mask = opaqueBoard.get("prd07.volumetric.mask") as DrawCommand[] | undefined;
          if (mask) {
            const draw = createForwardDrawCommand(pipeline, submittedGeometry, instanceBinding.count, submittedRange, drawBindings);
            mask.push({ ...draw, uniforms: new Map(uniforms),
              renderState: { ...pipeline.renderState, depthWrite: false, depthCompareV2: "equal" } });
          }
        }
        const groups = baseMaterial instanceof PortableShaderMaterial ? baseMaterial.uniformGroups : undefined;
        try {
          if (groups?.length) {
            flushMultiDrawQueue(device);
            groups.forEach((group, index) => group.bind(device, index));
          }
          if (portableUniforms && portableUniforms.size) {
            if (device.kind !== "webgpu" || !device.drawPortable) {
              throw new RenderDeviceError("Portable uniform submission is unavailable", "PORTABLE_UNIFORM_BACKEND_UNSUPPORTED", { material: baseMaterial.name });
            }
            const combinedUniforms = new Map<string, RecursiveUniformValue>(uniforms);
            for (const [name, value] of portableUniforms) {
              if (combinedUniforms.has(name)) {
                throw new RenderDeviceError("A forward binding overwrote a portable data uniform", "PORTABLE_UNIFORM_BINDING_COLLISION", { material: baseMaterial.name, uniform: name });
              }
              combinedUniforms.set(name, value);
            }
            const command = createForwardDrawCommand(pipeline, submittedGeometry, instanceBinding.count, submittedRange, drawBindings);
            const drawFaces = (): void => submitMaterialFaces(command, pipeline.renderState, drawBindings.mirrored,
              face => device.drawPortable!({ ...face, uniforms: combinedUniforms }, drawBindings.checked));
            // 6.0 a3d_ssr: a WGSL guide variant with portable data uniforms marks the target's guides written too.
            if (!generated && customSsrShaderKeyFor(baseMaterial, device) !== undefined) submitSsrDraw(device, drawFaces);
            else drawFaces();
          } else if ((generated && this.lastProgramFeatures?.features[SSR_GUIDES] === true) || (!generated && customSsrShaderKeyFor(baseMaterial, device) !== undefined)) {
            submitSsrDraw(device, () => submitDraw(device, pipeline, submittedGeometry, instanceBinding.count, submittedRange, drawBindings));
          } else {
            submitDraw(device, pipeline, submittedGeometry, instanceBinding.count, submittedRange, drawBindings);
          }
        } catch (error) {
          if (photometric?.active) this.photometricUnsupported("submission-failed", "Photometric draw submission failed; the frame was stopped.");
          if (projected?.active) this.projectedSpotUnsupported("submission-failed", "Projected-spot draw submission failed; the frame was stopped.");
          throw error;
        }
        if (item.geometry.submittedPrograms && item.temporalObjectKey && typeof item.temporalObjectKey === "object") {
          item.geometry.submittedPrograms.set(item.temporalObjectKey, {
            material: baseMaterial, features: this.lastProgramFeatures, uniforms: shader.reflection.uniforms
          });
        }
        // The packet's lifetime is scoped to this draw; do not leave it in a
        // deferred multi-draw queue across another item's mutation callback.
        if (groups?.length || advancedLighting || photometric?.active || projected?.active || clipping.groups.length > 0 || generatedContact || receiverContactIndex >= 0 || this.options.nativeDepthCoverage) flushMultiDrawQueue(device);
      } finally {
        try {
          if ((instanceBinding.buffers?.length ?? 0) > 0 || (geometry && geometry !== item.geometry)) flushMultiDrawQueue(device);
        } finally {
          for (const buffer of instanceBinding.buffers ?? []) buffer.dispose();
          if (geometry && geometry !== item.geometry) geometry.dispose();
        }
      }
    } finally {
      if (transientPalette) {
        try { flushMultiDrawQueue(device); } finally { transientPalette.texture?.dispose(); }
      }
    }
  }

  private submitNativePoint(device: NativeForwardPointDevice, item: RenderItem, range: RenderItemDrawRange,
    shader: RenderShaderProgram, uniforms: Map<string, UniformValue>, material: Material): void {
    let owner = ForwardPass.pointArenas.get(device);
    if (!owner) {
      owner = { arena: createRegisteredNativePointQuadArena(device, { maxCpuBytes: 64 * 1024 * 1024, maxGpuBytes: 32 * 1024 * 1024, maxStreamBytes: 32 * 1024 * 1024 }) };
      ForwardPass.pointArenas.set(device, owner);
    }
    if (owner.failure !== undefined) {
      throw new RenderDeviceError("A previous point resource retirement failed", "WEBGPU_POINT_RETIREMENT_FAILED", { cause: String(owner.failure) });
    }
    const viewport = device.getNativePointViewport();
    uniforms.set("u_a3dPointViewport", [viewport.width, viewport.height]);
    const lease = owner.arena.acquire(item.geometry, range);
    try {
      const buffers = lease.upload();
      const vertexBuffer = buffers[0];
      if (!vertexBuffer) throw new RenderDeviceError("Point quad has no primary vertex stream", "MISSING_VERTEX_BUFFER", {});
      device.drawNativePointQuads({ label: item.label, topology: "triangles", renderState: renderStateForDepthConvention({ ...material.renderState, cullMode: "none" }, device.getDepthConvention?.()),
        vertexBuffer, vertexBuffers: buffers, vertexFormat: lease.vertexFormat, vertexCount: lease.vertexCount, shader, uniforms },
      { lease, item, range, viewport });
    } finally {
      const pointOwner = owner;
      void lease.release().catch(error => { pointOwner.failure = error; });
    }
  }

  /**
   * Per-instance frustum culling for large instanced items (see renderer/InstanceFrustumCull.ts). Only the main camera of this pass is used,
   * and only for plain meshes: skinned/morphed/custom-attribute items, custom shader materials (vertex displacement) and items that opt out
   * with `frustumCulled: false` always draw every instance.
   */
  private cullInstancesToView(item: RenderItem, baseMaterial: Material, device: RenderDevice): InstanceFrustumCullResult | null {
    const transforms = item.instanceTransforms;
    const viewProjection = this.options.cameraViewProjectionMatrix;
    if (!(transforms instanceof Float32Array) || viewProjection === undefined || viewProjection.length < 16 || hasInstanceVertexStreams(item.geometry)) return null;
    if (transforms.length < MIN_CULLED_INSTANCES * 16) return null;
    if (instanceCullExcluded(item, baseMaterial instanceof PortableShaderMaterial)) return null;
    const colors = item.instanceColors;
    if (colors !== undefined && !(colors instanceof Float32Array)) return null;
    const typedColors = colors instanceof Float32Array ? colors : undefined;
    const isStatic = isStaticInstanceTransforms(transforms);
    const count = transforms.length / 16;
    // Static instance batches on hardware GPUs upload once into a persistent VBO and let
    // the GPU clip off-screen instances, avoiding O(N) CPU compaction + bufferSubData per frame.
    if (isStatic && (device.kind === "webgl2" || device.kind === "webgpu") && !isSoftwareGpuRenderer(device) && count <= 32768) {
      return null;
    }
    const bounds = displacementBounds(item.geometry.bounds, item.material);
    if (isStatic) {
      const cached = staticFrustumCullCache.get(transforms);
      const model = item.modelMatrix;
      if (
        cached &&
        cached.colors === typedColors &&
        cached.minX === bounds.min[0] && cached.minY === bounds.min[1] && cached.minZ === bounds.min[2] &&
        cached.maxX === bounds.max[0] && cached.maxY === bounds.max[1] && cached.maxZ === bounds.max[2] &&
        sameMat4Array(cached.viewProjection, viewProjection) &&
        ((cached.model === null && model === undefined) || (cached.model !== null && model !== undefined && sameMat4Array(cached.model, model)))
      ) {
        return cached.result;
      }
      const result = cullInstancesToFrustum({ viewProjection, modelMatrix: model, bounds, transforms, ...(typedColors ? { colors: typedColors } : {}) });
      const cachedResult: InstanceFrustumCullResult | null = result === null
        ? null
        : {
            transforms: new Float32Array(result.transforms),
            ...(result.colors ? { colors: new Float32Array(result.colors) } : {}),
            count: result.count,
            total: result.total
          };
      const vpCopy = new Float32Array(16);
      for (let i = 0; i < 16; i += 1) vpCopy[i] = viewProjection[i]!;
      let modelCopy: Float32Array | null = null;
      if (model !== undefined) {
        modelCopy = new Float32Array(16);
        for (let i = 0; i < 16; i += 1) modelCopy[i] = model[i]!;
      }
      staticFrustumCullCache.set(transforms, {
        viewProjection: vpCopy,
        model: modelCopy,
        minX: bounds.min[0], minY: bounds.min[1], minZ: bounds.min[2],
        maxX: bounds.max[0], maxY: bounds.max[1], maxZ: bounds.max[2],
        colors: typedColors,
        result: cachedResult
      });
      return cachedResult;
    }
    return cullInstancesToFrustum({ viewProjection, modelMatrix: item.modelMatrix, bounds, transforms, ...(typedColors ? { colors: typedColors } : {}) });
  }

  /**
   * Generated-path instancing (Phase 6): attribute matrices only — the
   * `u_instanceMatrices[64]` uniform path exists solely in the frozen legacy
   * library. Matrices (and colors) ride a persistent per-slot `InstanceBuffer`;
   * `buffers` carries only transient extra-attribute buffers, which the draw
   * finally-block disposes.
   */
  private applyInstanceBinding(
    device: RenderDevice,
    item: RenderItem,
    shader: RenderShaderProgram,
    uniforms: Map<string, UniformValue>,
    generated: boolean
  ): { readonly count: number; readonly attributes?: readonly InstanceVertexAttribute[]; readonly buffers?: readonly RenderBuffer[]; readonly indirect?: DrawCommand["indirect"] } {
    if (!generated) return applyInstanceBinding(device, item, shader, uniforms);
    // Eight-influence skinning + instancing + UV stream 2: the instance block rides the instance texture, not attributes.
    if (readsInstanceTexture(shader)) return this.applyInstanceTextureBinding(device, item, uniforms);
    // WebGPU GPU-driven instances (`RenderItem.gpuInstances`): compute-written matrices, indirect draw.
    const gpu = gpuInstanceStream(item, device, "forward");
    const authored = gpu ? gpuIndirectInstanceBinding(device, item, shader, gpu) : this.applyGeneratedInstanceBinding(device, item, shader, uniforms);
    // A WGSL stage that reads the instance colour needs a stream even when the item has no colours (white).
    if (!item.instanceColors && !authored.attributes?.some((attribute) => attribute.shaderName === "a_instanceColor")) {
      const white = whiteInstanceColorAttribute(device, shader, authored.count);
      if (white) return { ...authored, attributes: [...(authored.attributes ?? []), white] };
    }
    return authored;
  }

  /**
   * `A3D_INSTANCE_TEXTURE` programs (eight-influence skinning, instancing and UV set 2 or 6 exceed 16 vertex
   * attributes): the matrices and colours go to a persistent per-owner RGBA32F instance texture (forward/InstanceTexture.ts)
   * read with gl_InstanceID / instance_index. Extra instance streams other than the colour still bind as attributes.
   */
  private applyInstanceTextureBinding(
    device: RenderDevice,
    item: RenderItem,
    uniforms: Map<string, UniformValue>
  ): { readonly count: number; readonly attributes?: readonly InstanceVertexAttribute[]; readonly buffers?: readonly RenderBuffer[] } {
    const source = validateInstanceTransformSource(item);
    const count = source.length / 16;
    let allocator = ForwardPass.instanceTextureAllocators.get(device);
    if (!allocator) {
      allocator = new InstanceSlotAllocator<InstanceTextureSlot>((capacity) => createInstanceTextureSlot(capacity), (slot) => slot.texture.dispose());
      ForwardPass.instanceTextureAllocators.set(device, allocator);
    }
    const slot = allocator.acquire(item.label ? allocator.labelKey(item.label) : source, count, false).buffer;
    writeInstanceTexture(slot, source, instanceTextureColors(item, count), count);
    uniforms.set(INSTANCE_TEXTURE_UNIFORM, slot.binding);
    const extra = createExtraInstanceAttributeBindings(device, { ...item, instanceAttributes: item.instanceAttributes?.filter((field) => field.shaderName !== "a_instanceColor") }, count, false);
    return { count, attributes: extra.attributes, ...(extra.buffers.length > 0 ? { buffers: extra.buffers } : {}) };
  }

  private applyGeneratedInstanceBinding(
    device: RenderDevice,
    item: RenderItem,
    shader: RenderShaderProgram,
    uniforms: Map<string, UniformValue>
  ): { readonly count: number; readonly attributes?: readonly InstanceVertexAttribute[]; readonly buffers?: readonly RenderBuffer[] } {
    const source = validateInstanceTransformSource(item);
    const count = source.length / 16;
    const slot = this.instanceSlotFor(device, item.label, source, count, item.instanceColors !== undefined);
    const typedColors = item.instanceColors instanceof Float32Array ? item.instanceColors : undefined;
    const isStatic = isStaticInstanceTransforms(source) && (item.instanceColors === undefined || typedColors !== undefined);
    const cachedUpload = isStatic ? staticSlotUploadCache.get(slot.buffer) : undefined;
    const skipUpload = cachedUpload !== undefined
      && cachedUpload.source === source
      && cachedUpload.colors === typedColors
      && cachedUpload.count === count
      && cachedUpload.bufferVersion === slot.buffer.version
      && cachedUpload.deviceGeneration === device.generation
      && slot.buffer.count === count;
    if (!skipUpload) {
      slot.buffer.setMatrices(source instanceof Float32Array ? source : new Float32Array(source), count);
      if (item.instanceColors) {
        slot.buffer.setColors(typedColors ?? new Float32Array(item.instanceColors));
      }
      if (isStatic) {
        staticSlotUploadCache.set(slot.buffer, {
          source,
          colors: typedColors,
          count,
          bufferVersion: slot.buffer.version,
          deviceGeneration: device.generation
        });
      } else {
        staticSlotUploadCache.delete(slot.buffer);
      }
    }
    const bound = slot.buffer.bind();
    const extra = createExtraInstanceAttributeBindings(device, item, count, false);
    // GU47 E-D: `instanceColorTarget: "emissive"` — the colours feed the emissive term only (prd04.instanceColorTarget).
    // The generated WebGPU program reads the "emissive" colours at the instance colour location (GeneratedPbrProgram).
    const colorAttribute = materialInstanceColorTarget(item.material) === "emissive" && device.kind !== "webgpu" ? A3D_INSTANCE_EMISSIVE_ATTRIBUTE : "a_instanceColor";
    // WebGL2 binds instance streams by name, so a program that never reads the colours (a `material.custom` twin with
    // only the matrix inputs, e.g. Cross Hop's sun-shade decal) silently skips them. WebGPU validates every stream against
    // the shader's inputs, so the unread colour stream is left out there instead of failing the mount.
    const bindColors = bound.colorBuffer !== undefined && (device.kind !== "webgpu" || shader.reflection.attributes.has(colorAttribute));
    return {
      count,
      attributes: [
        ...INSTANCE_MATRIX_ATTRIBUTE_NAMES.map((shaderName, column) => ({
          buffer: bound.matrixBuffer,
          shaderName,
          components: 4 as const,
          offset: column * 16,
          stride: 64,
          divisor: 1
        })),
        ...(bindColors && bound.colorBuffer ? [{
          buffer: bound.colorBuffer,
          shaderName: colorAttribute,
          components: 4 as const,
          offset: 0,
          stride: 16,
          divisor: 1
        }] : []),
        ...extra.attributes
      ],
      ...(extra.buffers.length > 0 ? { buffers: extra.buffers } : {})
    };
  }

  private applyLightUniforms(material: RenderMaterial, selected?: PackedLightUniforms): void {
    const baseMaterial = getBaseMaterial(material);
    if (!baseMaterial.requiredUniforms.includes("u_lightCount") || !baseMaterial.requiredUniforms.includes("u_lightData")) {
      return;
    }
    const packed = selected ?? ((this.allDrawsSoFarCallbackFree || this.passLightsStable)
      ? (this.packedLightsMemo ??= LightUniforms.pack(this.shadedLights()))
      : LightUniforms.pack(this.shadedLights()));
    if (material instanceof MaterialInstance) {
      material.setOverride("u_lightCount", packed.lightCount);
      material.setOverride("u_lightData", packed.data);
    } else {
      material.setParameter("u_lightCount", packed.lightCount);
      material.setParameter("u_lightData", packed.data);
    }
  }

  private readonly failedShaders = new WeakMap<Material, { readonly revision: number; readonly variantKey: string; readonly mode: ShaderFailureMode }>();

  /** Outcome for a material whose program already failed (undefined: not failed, or the shader library changed since). */
  private shaderFailureOutcome(material: Material, device: RenderDevice, item?: RenderItem): ShaderFailureMode | undefined {
    const failed = this.failedShaders.get(material);
    if (!failed) return undefined;
    if (failed.revision !== this.shaderLibrary.getRevision()) {
      this.failedShaders.delete(material);
      return undefined;
    }
    if (failed.variantKey !== shaderCacheKey(material, this.legacyDetailDefines(material, device, item), item && graphDrawShaderKey(material, item, device, this.options.shadowMap, this.shadedLights(), this.options.environmentLighting, this.contactMaskScope))) return undefined;
    return failed.mode;
  }

  /** Records a compile/link/WGSL failure, logs it once, and returns how the item is handled. Strict rethrows. */
  private handleShaderFailure(error: unknown, material: Material, device: RenderDevice, item?: RenderItem): ShaderFailureMode {
    const strict = rendererQrFlags(device).on("A3D_QR_STRICT");
    const mode = resolveShaderFailureMode(strict, shaderFailureStoreFor(device));
    let sources: { vertex?: string; fragment?: string } = {};
    const defines = this.legacyDetailDefines(material, device, item);
    const key = item ? graphDrawShaderKey(material, item, device, this.options.shadowMap, this.shadedLights(), this.options.environmentLighting, this.contactMaskScope) : material.shaderKey;
    try {
      const compiled = material.shaderVariant && key === material.shaderKey
        ? this.shaderLibrary.compileVariant(key, material.shaderVariant, trustedShaderVariantOptions(defines))
        : this.shaderLibrary.compileSource(key, { defines });
      sources = { vertex: compiled.vertex, fragment: compiled.fragment };
    } catch {
      // the source registry no longer has the pair: the record keeps the driver log only
    }
    const authored = (material as { readonly shaderAuthoredSource?: { readonly vertex?: string; readonly fragment?: string } }).shaderAuthoredSource;
    const record = reportShaderFailure(
      error,
      { name: material.name, shaderKey: key, drawId: item?.label ?? material.name },
      { ...sources, ...(authored ? { authored } : {}) },
      mode,
      mode === "throw" ? "Strict mode: failing the frame." : mode === "magenta" ? "Drawing it magenta; other draws continue." : "The item is skipped; every other draw continues.",
      shaderFailureStoreFor(device)
    );
    if (mode === "throw") {
      throw new RenderDeviceError(formatShaderFailure(record), record.code, { material: record.material, stage: record.stage, log: record.log, locations: record.locations });
    }
    this.failedShaders.set(material, { revision: this.shaderLibrary.getRevision(), variantKey: shaderCacheKey(material, defines, key), mode });
    return mode;
  }

  private reportPendingProgramDraw(item: RenderItem, material: Material): void {
    if (readyRetry) { readyRetry.missed = true; return; }
    if (this.lastPendingProgramKey !== undefined) {
      this.options.onPendingProgramDraw?.({
        programKey: this.lastPendingProgramKey,
        pass: this.name,
        material: material.name,
        nodeId: item.diagnosticNodeId,
        label: item.label
      });
    }
  }

  private getShader(material: Material, device: RenderDevice, item?: RenderItem, clipping?: ClippingBinding, photometric?: ForwardPhotometricBinding,
    projected?: ForwardProjectedSpotBinding, staticCapture?: StaticUnlitCapture): RenderShaderProgram | undefined {
    const flags = rendererQrFlags(device);
    this.lastProgramFeatures = undefined;
    this.lastPendingProgramKey = undefined;
    if (material instanceof ScreenSpaceLineMaterial && (material.lineProgram || clipping?.groups.length)) {
      const clipped = Boolean(clipping?.groups.length);
      const cache = getForwardPassShaderCache(device, this.shaderLibrary);
      const key = `${DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME}:${clipped ? "clipped" : "plain"}:${material.lineProgram?.key ?? ""}`;
      let module = cache.get(key);
      if (!module) {
        const source = certifiedDefaultScreenLineSource(this.shaderLibrary);
        if (!source) throw new RenderDeviceError("Clipped screen-space lines require an authenticated shader source", "FORWARD_CLIPPING_SPECIALIZED_GEOMETRY_UNSUPPORTED", { material: material.name });
        module = new ShaderModule(applyLineNodes(clipped ? createClippedScreenSpaceLineShader(source) : source, material.lineProgram));
        cache.set(key, module);
      }
      return module.compile(device);
    }
    // PRD-04 lobe-bearing materials need the generated shader even without
    // core; an explicit sRGB output selects the generator's encode variant.
    const route = {
      core: qrCoreGeneratorOn(flags),
      lobes: qrMaterialsLobeProgramsOn(flags)
    };
    if (this.options.selectiveBloom?.enabled && !route.core) invalidateSelectiveBloomFrame(this.options.selectiveBloom, "generated-programs-unavailable");
    const materialContext = { flags, tier: this.options.qualityTier ?? QUALITY_TIERS.high };
    const liveExtensions = route.lobes && item?.material instanceof MaterialInstance
      ? withLivePhysicalMapFeatures(material.programFeatures(materialContext), item.material, materialContext).extensions : undefined;
    if ((route.core || route.lobes) && materialRoutesToGeneratedProgram(material, route, materialContext, liveExtensions)) {
      const warning = materialFeatureWarning(material);
      if (warning) console.warn(`[prd01] ${warning}`);
      this.lastProgramFeatures = this.programFeaturesFor(material, device, item, clipping, photometric?.active === true, projected?.active === true);
      const selective = this.options.selectiveBloom;
      const compiler = trustedSelectiveCompiler;
      const cache = this.generatorProgramCache;
      if (selective?.enabled && this.lastProgramFeatures.features[SELECTIVE_BLOOM_FEATURE] === true &&
          (!selective.preparedKeys?.has(programKey(this.lastProgramFeatures)) || !compiler || !cache ||
           !selectiveCompilerMatchesDevice(compiler, device) ||
           !compiler.cacheModule.capturedSelectiveBloomReady(cache, device, flags, programKey(this.lastProgramFeatures)))) {
        // State or feature selection changed after preflight. Do not compile a
        // new optional variant (which could skip this draw or invoke app
        // callbacks); acquire the exact ordinary variant and ignore the signal.
        invalidateSelectiveBloomFrame(selective, "signal-program-unprepared");
        const { [SELECTIVE_BLOOM_FEATURE]: _signal, ...features } = this.lastProgramFeatures.features;
        this.lastProgramFeatures = { ...this.lastProgramFeatures, features };
      }
      if (this.lastProgramFeatures.features["prd15.paritySprite"] === true && !spriteCameraMatchesRaster(this.spriteFrameCamera ??= this.snapshotSpriteCamera())) {
        throw new RenderDeviceError("Sprite view and projection do not match the raster camera", "SPRITE_CAMERA_MATRIX_UNSUPPORTED", { material: material.name });
      }
      if (this.lastProgramFeatures.features["prd11.drawId"] !== undefined
        || this.lastProgramFeatures.features["parity.batchDraw"] !== undefined) {
        if (!item || !isActiveCombinedDrawCarrier(item) || device.kind !== "webgl2"
          || this.lastProgramFeatures.features["parity.batchDraw"] !== "multi-draw"
          || this.lastProgramFeatures.features["prd11.drawId"] !== undefined) {
          throw new RenderDeviceError("Packed draw rows require authenticated logical members", "PACKED_DRAW_PROVENANCE_UNAVAILABLE", { material: material.name });
        }
      }
      if (clipping && clipping.groups.length > 0 && (item?.material ?? material).getParameter("u_spriteMode") === 1
        && this.lastProgramFeatures.features["prd15.paritySprite"] !== true) {
        throw new RenderDeviceError("Clipped sprites require the generated billboard feature", "FORWARD_CLIPPING_SPRITE_UNSUPPORTED", { material: material.name });
      }
      if (device.kind === "webgpu" && this.lastProgramFeatures.lighting === "unlit"
        && this.lastProgramFeatures.features["a3d.nativePrimitive"] === "points" && !isNativePointQuadDevice(device)) {
        throw new RenderDeviceError("Generated WebGPU points require the point-quad path", "NATIVE_UNLIT_POINTS_UNSUPPORTED", { material: material.name });
      }
      const effectiveMaterial = item?.material ?? material;
      if (this.lastProgramFeatures.lighting === "lit" && hasLiveTransmission(effectiveMaterial)
        && (!this.lastProgramFeatures.extensions.some((extension) => extension.lobe === "transmission" || extension.lobe === "KHR_materials_transmission")
          || this.lastProgramFeatures.features["prd04.transmissionTarget"] !== true)) {
        // 4.7.x drew such a material without transmission. Strict mode keeps the failure; otherwise degrade and say so once.
        if (rendererQrFlags(device).on("A3D_QR_STRICT")) throw new RenderDeviceError("Generated transmission requires its physical lobe and frame capture", "TRANSMISSION_CAPTURE_UNAVAILABLE", { material: material.name });
        warnForwardDegradedOnce("TRANSMISSION_DEGRADED", material.name, "needs a transmission lobe and frame capture this program lacks; it draws without transmission.");
      }
      if (this.lastProgramFeatures.lighting === "lit" && hasLiveDiffuseTransmission(effectiveMaterial)
        && !this.lastProgramFeatures.extensions.some((extension) => extension.lobe === "diffuse-transmission" || extension.lobe === "KHR_materials_diffuse_transmission")) {
        if (rendererQrFlags(device).on("A3D_QR_STRICT")) throw new RenderDeviceError("Diffuse transmission requires its generated physical lobe", "GENERATED_DIFFUSE_TRANSMISSION_LOBE_UNAVAILABLE", { material: material.name });
        warnForwardDegradedOnce("DIFFUSE_TRANSMISSION_DEGRADED", material.name, "needs a diffuse-transmission lobe this program lacks; it draws without it.");
      }
      // #867: a skinned draw needs its program to skin. When no registered
      // deform feature (prd06.deform, A3D_QR_ANIMATION) selected this item,
      // the generated program has no skinning, so the draw keeps the legacy
      // skinned shaderKey program instead of rendering the bind pose.
      // Missing skin attributes must not turn a skinned item into a rigid draw.
      if (item?.skinning && !geometryHasSkin((a) => geometryHasAttribute(item.geometry, a))) {
        throw new RenderDeviceError("Skinned render item geometry requires joint and weight attributes", "SKINNING_GEOMETRY_CONTRACT", { material: material.name });
      }
      if (item?.skinning && geometryHasSkin((a) => geometryHasAttribute(item.geometry, a)) && this.lastProgramFeatures.features["prd06.deform"] === undefined) {
        if (item.sceneGuide) throw new RenderDeviceError("Scene guides require generated skinning", "POST_SCENE_SKINNING_UNSUPPORTED");
        if (photometric?.active) {
          this.photometricUnsupported("skinning-unsupported", "The generated profile shader cannot skin this draw; scalar lighting is used.");
          photometric.active = false;
          this.lastProgramFeatures = undefined;
          return this.legacyShader(material, device, item);
        }
        if (requiresGeneratedEffectsProgram(this.lastProgramFeatures)) throw new RenderDeviceError("The selected shading features require a generated skinning program", "GENERATED_EFFECT_SKINNING_UNSUPPORTED", {});
        if (device.kind === "webgpu") throw new RenderDeviceError("This draw requires a generated skinning program", "GENERATED_SKINNING_UNSUPPORTED", {});
        this.lastProgramFeatures = undefined;
        return this.legacyShader(material, device, item);
      }
      if (staticCapture?.generatedRequested) {
        if (!staticGeneratedUnlitFeaturesSafe(this.lastProgramFeatures)) return undefined;
        const cache = rendererProgramCachePeek(device, flags);
        const capability = cache && staticGeneratedCacheCapability(cache);
        const features = this.lastProgramFeatures;
        const program = capability?.peekReady(features);
        if (!cache || !capability || !program || !isWebGL2Device(device) || !staticGeneratedDeviceCurrent(device)
          || device.hasStaticGeneratedUnlitProgram !== webgl2Identity?.methods.hasStaticGeneratedUnlitProgram?.value
          || !device.hasStaticGeneratedUnlitProgram(program, features)) return undefined;
        staticCapture.generated = { cache, capability, features, program };
        return program;
      }
      let handle: ReturnType<ProgramCacheLike["acquire"]>;
      try { handle = this.programCache(device).acquire(this.lastProgramFeatures); }
      catch (error) {
        if (projected?.active) {
          this.projectedSpotUnsupported("shader-unsupported", "The projected-spot program is unavailable; scalar lighting is used.");
          projected.active = false;
          return this.getShader(material, device, item, clipping, photometric, projected);
        }
        if (!photometric?.active) throw error;
        this.photometricUnsupported("shader-unsupported", `The profile program is unavailable; scalar lighting is used. ${String(error)}`);
        photometric.active = false;
        return this.getShader(material, device, item, clipping, photometric, projected);
      }
      if (handle.status === "failed") {
        if (this.options.weightedTransparency) throw new RenderDeviceError("Weighted transparency program failed", "WEIGHTED_TRANSPARENCY_PROGRAM_UNAVAILABLE");
        if (projected?.active) {
          this.projectedSpotUnsupported("shader-unsupported", "The projected-spot program failed to compile; scalar lighting is used.");
          projected.active = false;
          return this.getShader(material, device, item, clipping, photometric, projected);
        }
        if (photometric?.active) {
          this.photometricUnsupported("shader-unsupported", `The profile program failed to compile; scalar lighting is used. ${handle.error ?? handle.key}`);
          photometric.active = false;
          return this.getShader(material, device, item, clipping, photometric, projected);
        }
        // T0-03: the cache already emitted `program-compile-failed` (C-36) +
        // console.error. WebGPU variants may carry features absent from the
        // legacy program, so only WebGL can use its non-strict fallback.
        if (flags.on("A3D_QR_STRICT") || requiresGeneratedEffectsProgram(this.lastProgramFeatures) || device.kind === "webgpu") {
          throw new RenderDeviceError(`generated program failed to compile: ${handle.error ?? handle.key}`, "PROGRAM_COMPILE_FAILED", { key: handle.key });
        }
        // The fallback draw is a legacy draw: bind it as one.
        this.lastProgramFeatures = undefined;
      } else {
        if (handle.status === "ready") {
          if (handle.program) rememberReadyLightVariant(this.programCache(device), material, this.lastProgramFeatures, handle.program, this.options.lights);
          return handle.program;
        }
        // A pending variant whose only difference from a ready one is the direct-light bucket (a transient VFX
        // point light entering/leaving changes `lights.point`) keeps drawing with the ready program until the new
        // one compiles. The borrowed program must have enough room for the
        // requested packet, and its loop still breaks at the live `u_lightCount`.
        if (!photometric?.active && !projected?.active && !this.options.weightedTransparency && !this.options.nativeDepthCoverage
          && this.lastProgramFeatures.features[SELECTIVE_BLOOM_FEATURE] !== true) {
          const fallback = readyLightVariantFallback(this.programCache(device), material, this.lastProgramFeatures);
          if (fallback) {
            this.lastProgramFeatures = fallback.features;
            return fallback.program;
          }
        }
        // async-skip: a not-yet-ready program with no ready light-bucket sibling skips the draw this frame
        // (C-02 §A.2 semantics; warm-then-block warmup renders them ready up front).
        this.lastPendingProgramKey = handle.key;
        return undefined;
      }
    }
    if (item?.sceneGuide) throw new RenderDeviceError("Scene guides require a generated surface", "POST_SCENE_PROGRAM_UNSUPPORTED");
    if (item?.depthOutput) throw new RenderDeviceError("Depth output requires the generated surface program", "DEPTH_OUTPUT_UNSUPPORTED");
    if (staticCapture?.generatedRequested) return undefined;
    if (this.options.nativeDepthCoverage) throw new RenderDeviceError("Native depth coverage requires a generated forward program", "NATIVE_DOF_COVERAGE_PROGRAM_UNAVAILABLE");
    if (photometric?.active || projected?.active) {
      try {
        return this.legacyShader(material, device, item, photometric?.active === true, projected?.active ? projected.packet.count : 0);
      } catch {
        if (photometric?.active) {
          this.photometricUnsupported("shader-unsupported", "This forward shader cannot apply measured lighting.");
          photometric.active = false;
        }
        if (projected?.active) {
          this.projectedSpotUnsupported("shader-unsupported", "This forward shader cannot apply projected images.");
          projected.active = false;
        }
      }
    }
    return this.legacyShader(material, device, item);
  }

  /** Frozen legacy shaderKey program (flag-off path, and generated-path fallbacks). */
  private legacyShader(material: Material, device: RenderDevice, item?: RenderItem, photometric = false, projections = 0): RenderShaderProgram {
    const defines = this.legacyDetailDefines(material, device, item);
    const baseKey = item ? graphDrawShaderKey(material, item, device, this.options.shadowMap, this.shadedLights(), this.options.environmentLighting, this.contactMaskScope) : material.shaderKey;
    // A custom (portable) shader in a weighted phase draws its wrapped phase variant.
    const weightedPhase = this.options.weightedTransparency?.phase;
    const key = weightedPhase && material instanceof PortableShaderMaterial ? weightedShaderVariantKey(this.shaderLibrary, baseKey, weightedPhase) : baseKey;
    const tiled = this.clusteredLighting !== null;
    const variant = photometric || projections ? `:lighting:${photometric}:${projections}:${tiled}` : "";
    const cacheKey = shaderCacheKey(material, defines, key) + variant;
    const shaderCache = getForwardPassShaderCache(device, this.shaderLibrary);
    let module = shaderCache.get(cacheKey);
    if (!module) {
      const options = trustedShaderVariantOptions(defines);
      const source = material.shaderVariant && key === material.shaderKey
        ? this.shaderLibrary.compileVariant(key, material.shaderVariant, options)
        : this.shaderLibrary.compileSource(key, options);
      module = new ShaderModule(specializeForwardLights(source, photometric, projections, tiled));
      const variantName = key === material.shaderKey ? material.shaderVariant : undefined;
      moduleDependencies.set(module, { key, variantName, revision: this.shaderLibrary.programRevision(key, variantName) });
      shaderCache.set(cacheKey, module);
    }
    const shader = module.compile(device);
    if (variant) specializedLightPrograms.add(shader);
    return shader;
  }

  /** Only active maps allocate legacy sampler units. Existing material variants
   * already budget their other samplers, so absent detail must not cost units. */
  private legacyDetailDefines(material: Material, device: RenderDevice, item?: RenderItem): Record<string, true> {
    const contact = item ? this.legacyContactDefines(material, item) : undefined;
    const detail = this.legacyMapDefines(material, device, item);
    return contact ? { ...detail, ...contact } : detail;
  }

  /**
   * A receiver of a published contact mask compiles the per-light lookup (`A3D_CONTACT_MASK_LIGHTS`). The
   * sampler-tight textured extension variants (no clustered lighting) keep their sampler count by declaring only the
   * environment sampler this draw binds (`A3D_PBR_ENV_CUBE_ONLY` / `A3D_PBR_ENV_EQUIRECT_ONLY`) in place of both.
   * Draws without a mask get no define, so their programs are unchanged.
   */
  private legacyContactDefines(material: Material, item: RenderItem): Record<string, true> | undefined {
    if (!LEGACY_CONTACT_SHADERS.has(material.shaderKey)) return undefined;
    if (contactShadowLightIndex(this.contactMaskScope, item, this.shadedLights()) < 0) return undefined;
    const defines: Record<string, true> = { A3D_CONTACT_MASK_LIGHTS: true };
    if (material.shaderKey === "aura3d/pbr-textured" && material.shaderVariant !== undefined) {
      const environment = this.options.environmentLighting ? withItemEnvironmentCube(this.options.environmentLighting, item) : undefined;
      defines[environment?.environmentCubeMapTexture ? "A3D_PBR_ENV_CUBE_ONLY" : "A3D_PBR_ENV_EQUIRECT_ONLY"] = true;
    }
    return defines;
  }

  private legacyMapDefines(material: Material, device: RenderDevice, item?: RenderItem): Record<string, true> {
    if (!LEGACY_PBR_DETAIL_SHADERS.has(material.shaderKey)) return {};
    const flags = rendererQrFlags(device);
    const tier = this.options.qualityTier ?? QUALITY_TIERS.high;
    const live = withLivePhysicalMapFeatures(material.programFeatures({ flags, tier }), item?.material ?? material, { flags, tier });
    const features = item ? featuresForGeometry(live, (name) => geometryHasAttribute(item.geometry, name)) : live;
    return {
      ...(features.maps.diffuseRoughness ? { A3D_PBR_DIFFUSE_ROUGHNESS_MAP: true as const } : {}),
      ...(features.maps.bump ? { A3D_PBR_BUMP_MAP: true as const } : {})
    };
  }

  /** Feature record for the program `getShader` most recently resolved (C-02). */
  private lastProgramFeatures: ProgramFeatures | undefined;
  private lastPendingProgramKey: string | undefined;

  private programCache(device: RenderDevice): ProgramCacheLike {
    this.generatorProgramCache ??= this.options.blockOnPrograms ? blockingProgramCache(device, rendererQrFlags(device)) : rendererProgramCache(device, rendererQrFlags(device));
    return this.generatorProgramCache;
  }

  private programFeaturesFor(material: Material, device: RenderDevice, item?: RenderItem, clipping?: ClippingBinding, photometric = false, projected = false): ProgramFeatures {
    const flags = rendererQrFlags(device);
    const tier = this.options.qualityTier ?? QUALITY_TIERS.high;
    const options = this.options;
    const canStatic = !item?.sceneGuide && !material.renderState.alphaHash && material.renderState.premultipliedAlpha === undefined
      && !materialOutputCode(material.renderState) && !options.selectiveBloom?.enabled && !options.weightedTransparency
      && !clipping?.groups.length && !photometric && !projected
      && item?.material !== undefined;
    const outputHook = item?.sceneGuide ? undefined : item?.depthOutput ? depthOutputHook(item.depthOutput) : this.shaderLibrary.outputFeature(material.shaderKey, material.shaderVariant);
    let keyValid = false;
    const scratch = forwardFeatureKeyScratch;
    if (canStatic && item) {
      scratch.length = 0;
      const protoMask = this.allDrawsSoFarCallbackFree ? this.stockProtoMask : 0;
      const passKey = passFeatureInputs(this, options, this.clusteredLighting !== null, device, flags);
      if (passKey && fillStaticForwardFeatureInputs(scratch, device, item, flags, options.frameContext, protoMask, passKey)) {
        if (this.allDrawsSoFarCallbackFree) {
          const baseProto = Object.getPrototypeOf(material);
          if (baseProto === PBRMaterial.prototype) this.stockProtoMask |= 1;
          else if (baseProto === TexturedPBRMaterial.prototype) this.stockProtoMask |= 2;
          else if (baseProto === UnlitMaterial.prototype) this.stockProtoMask |= 4;
          else if (baseProto === InstancedPBRMaterial.prototype) this.stockProtoMask |= 8;
          else if (baseProto === InstancedUnlitMaterial.prototype) this.stockProtoMask |= 16;
        }
        keyValid = true;
        const shadowMap = options.shadowMap;
        const selectedShadow = shadowMap
          ? selectForwardShadowMap(shadowMap, item, options.cameraViewMatrix, options.cameraPosition)
          : undefined;
        scratch.push(
          contactShadowLightIndex(this.contactMaskScope, item, this.shadedLights()) >= 0, outputHook, item.depthOutput?.alphaCutoff,
          selectedShadow !== undefined && selectedShadow.strength === 0, selectedShadow?.pcss !== undefined
        );
      }
    }
    const effective = item?.material;
    let entries: ForwardFeatureEntry[] | undefined;
    if (keyValid && effective) {
      let byMaterial = forwardFeatureMemo.get(device);
      if (!byMaterial) forwardFeatureMemo.set(device, byMaterial = new WeakMap());
      let byGeometry = byMaterial.get(effective);
      if (!byGeometry) byMaterial.set(effective, byGeometry = new WeakMap());
      entries = byGeometry.get(item!.geometry);
      if (!entries) byGeometry.set(item!.geometry, entries = []);
      for (const entry of entries) if (sameForwardFeatureInputs(entry.key, scratch)) return entry.features;
    }
    const missedKey = keyValid && effective ? scratch.slice() : undefined;
    let base = this.computeProgramFeatures(material, device, flags, tier, item, clipping, photometric, projected);
    if (item?.sceneGuide) {
      if (base.lighting !== "lit" || base.alphaMode === "blend" || item.depthOutput) {
        throw new RenderDeviceError("Scene guides require opaque or masked PBR surfaces", "POST_SCENE_PROGRAM_UNSUPPORTED");
      }
      base = { ...base, features: { ...base.features, "a3d.sceneGuide": item.sceneGuide.channel } };
    }
    if (item?.depthOutput?.alphaCutoff !== undefined) base = { ...base, alphaMode: "mask" };
    const features = outputHook ? { ...base, features: { ...base.features, [OUTPUT_HOOK_FEATURE]: outputHook } } : base;
    if (missedKey && entries) {
      markImmutableProgramFeatures(features);
      if (entries.length >= FEATURE_ENTRIES) entries.pop();
      entries.unshift({ key: missedKey, features });
    }
    return features;
  }

  private computeProgramFeatures(material: Material, device: RenderDevice, flags: QrFlags, tier: AuraQualityTierSettings,
    item: RenderItem | undefined, clipping: ClippingBinding | undefined, photometric: boolean, projected: boolean): ProgramFeatures {
    const selective = this.options.selectiveBloom;
    if (selective?.enabled && selective.valid) {
      observeSelectiveLobes({ flags, tier }, (lobe) => { if (!isRegisteredStockPrd04Lobe(lobe)) invalidateSelectiveBloomFrame(selective, "material-lobe"); });
    }
    const effectiveMaterial = item?.material ?? material;
    const mf = withLiveAlphaCutoff(withLivePhysicalMapFeatures(material.programFeatures({ flags, tier }), effectiveMaterial, { flags, tier }), effectiveMaterial);
    const passAxes = forwardPassFeatureAxes(this.options, this.clusteredLighting !== null);
    const selectedShadow = item ? selectForwardShadowMap(this.options.shadowMap, item, this.options.cameraViewMatrix, this.options.cameraPosition) : undefined;
    const punctual = item && item.receiveShadow !== false && mf.lighting === "lit"
      ? selectLegacyPunctualShadows(this.options.shadowMap, this.shadedLights(), material, device) : { point: false, spot: false };
    const hasCommonCaster = this.shadedLights().some((light) => light.castsShadow && (light.kind === "directional" || (light.kind === "spot" && !punctual.spot)));
    const hasLocalCaster = this.shadedLights().some((light) => (light as LocalShadowedLight).localShadowSlot !== undefined);
    const activeContact = item !== undefined && mf.lighting === "lit" && contactShadowLightIndex(this.contactMaskScope, item, this.shadedLights()) >= 0;
    const axes = item ? { ...passAxes, shadows: { ...passAxes.shadows,
      cascades: item.receiveShadow === false || !hasCommonCaster || selectedShadow?.strength === 0 ? 0 as const : passAxes.shadows.cascades,
      localShadows: item.receiveShadow === false || !hasLocalCaster || this.options.shadowMap?.localShadows?.strength === 0 ? 0 as const : passAxes.shadows.localShadows,
      contact: activeContact
    } } : passAxes;
    // T0-05: registered ShaderFeatures select their bits per draw (C-02 §A.2:
    // at acquire time); the warmup applies the same selection per item.
    // Observe the ordinary selection loop rather than selecting anything a
    // second time (4.7.x selective bloom). Registry changes invalidate this frame before consumption.
    const selected: Record<string, string | number | boolean> = item ? selectShaderFeatureBits(
      { item, pass: "forward", tier, flags, frameContext: this.options.frameContext },
      selective?.enabled && selective.valid ? (feature) => { if (!stockSelectiveFeature(feature)) invalidateSelectiveBloomFrame(selective, "shader-feature"); } : undefined
    ) : {};
    if (device.kind === "webgl2" && axes.shadows.localShadows && this.options.shadowMap?.localShadows?.rawTexture?.texture?.format === "rgba16f") {
      selected["a3d.varianceAtlas"] = true;
    }
    if (selective?.enabled && selective.valid) selected[SELECTIVE_BLOOM_FEATURE] = true;
    // WebGPU: the f_ind alpha tag needs a floating colour target (`validateGeneratedPbrTarget`). A display-space rgba8 scene
    // target (`output.toneMapping: "none"`) refused the whole mount; such a draw keeps its untagged program instead.
    const INDIRECT_FRACTION_FEATURE_ID = "prd03.indirectFraction";
    if (device.kind === "webgpu" && selected[INDIRECT_FRACTION_FEATURE_ID] !== undefined) {
      const target = device.getRenderTarget?.();
      // Direct sRGB output (no post chain) has no AO apply to read the tag, and its alpha is the display's.
      if (this.options.outputColorSpace === "srgb"
        || (target && !target.depthOnly && target.colorTexture.format !== "rgba16f" && target.colorTexture.format !== "rgba32f")) delete selected[INDIRECT_FRACTION_FEATURE_ID];
    }
    // Alpha-preserving output keeps opacity in colour alpha, so no draw writes the f_ind tag there (both backends; the
    // feature's own `select` applies the same rule when the frame context names this device).
    if (selected[INDIRECT_FRACTION_FEATURE_ID] !== undefined && outputAlphaPreserving(device)) delete selected[INDIRECT_FRACTION_FEATURE_ID];
    if (this.options.weightedTransparency) {
      selected[PROGRAM_TRANSPARENCY_FEATURE] = this.options.weightedTransparency.phase;
      // Weighted phases draw into single-attachment accumulation targets: the
      // temporal velocity/reactive MRT outputs are not written by transparents
      // (TAA reprojects them with the opaque velocity behind them).
      delete selected["prd03.velocity"];
    }
    if (this.options.nativeDepthCoverage) selected[DEPTH_COVERAGE_FEATURE] = true;
    if (mf.lighting === "lit" && mf.alphaMode !== "blend" && !this.options.weightedTransparency &&
        !this.options.backgroundCoverage && !this.options.nativeDepthCoverage && !selective?.enabled &&
        isSsrTarget(device.getRenderTarget?.())) selected[SSR_GUIDES] = true;
    if (photometric) selected[PHOTOMETRIC_PROFILE_FEATURE] = true;
    // Contact-hardening sun shadow: only a lit draw that samples a map carrying `pcss` values gets the variant.
    if (item && mf.lighting === "lit" && axes.shadows.cascades > 0 && selectedShadow?.pcss !== undefined) selected[SHADOW_CONTACT_HARDENING_FEATURE] = true;
    if (punctual.point) selected[LEGACY_POINT_SHADOW_FEATURE] = true;
    if (punctual.spot) selected[LEGACY_SPOT_SHADOW_FEATURE] = true;
    const advanced = item ? advancedLightingItemBinding(item, this.options.frameContext, { deferLightmapContentCheck: true }) : null;
    if (advanced) {
      if (mf.lighting !== "lit") throw new RenderDeviceError("Advanced lighting requires a lit physical material", "ADVANCED_LIGHTING_PROGRAM_UNSUPPORTED", { material: material.name });
      Object.assign(selected, advancedLightingFeatures(advanced));
    }
    if (item && mf.lighting === "lit" && this.options.frameContext && voxelReflectionItemBinding(item, this.options.frameContext)) selected[VOXEL_REFLECTIONS_FEATURE] = true;
    const localProbes = item && mf.lighting === "lit" ? prd02ItemProbeBindings(item, device) : null;
    const taggedProbes = item ? prd02ItemProbeBindings(item) : null;
    const environmentItem = item && taggedProbes ? globalEnvironmentItem(item, taggedProbes) : item;
    if (localProbes) selected[PRD02_LOCAL_PROBE_FEATURE] = true;
    if (item && mf.lighting === "lit" && prd02ItemIrradianceBindings(item, device)) selected[PRD02_IRRADIANCE_VOLUME_FEATURE] = true;
    // E3 stage-2b: `prd02.ibl` shades from a C-09 probe cube; without one
    // (bare preset/procedural lighting) the default indirect body stays.
    if (selected[PRD02_IBL_FEATURE] !== undefined && !prd02IblEnvironmentAvailable(this.options.environmentLighting, environmentItem)) {
      delete selected[PRD02_IBL_FEATURE];
    }
    // Direct render path (frame output colour space is sRGB: no post chain, no OutputPass): the generated program
    // tone-maps and encodes its own output. Explicit "srgb" only; an unset option keeps the linear program.
    if (this.options.outputColorSpace === "srgb") selected[PROGRAM_OUTPUT_SRGB_FEATURE] = true;
    // Plain look on the direct path: the same Khronos PBR Neutral curve the output pass runs for it.
    if (this.options.outputColorSpace === "srgb" && device.kind === "webgl2" && directOutputTone(device) === "neutral") selected[PROGRAM_OUTPUT_TONE_FEATURE] = "neutral";
    const selectedFeatures = { ...mf.features, ...selected };
    if (mf.lighting === "lit" && plainDiffuse(item?.material ?? material)) selectedFeatures[PROGRAM_LAMBERT_FEATURE] = true;
    if (material.renderState.alphaHash) selectedFeatures[ALPHA_HASH] = true;
    if (hasWideGamutColor(effectiveMaterial)) selectedFeatures[WIDE_GAMUT_COLOR] = true;
    if (material.renderState.premultipliedAlpha) selectedFeatures[SOURCE_PREMULTIPLIED] = true;
    if (material.renderState.premultipliedAlpha !== undefined && material.renderState.blendMode === "premultiplied"
        && !this.options.weightedTransparency) selectedFeatures[OUTPUT_PREMULTIPLIED] = true;
    const outputPolicy = materialOutputCode(material.renderState);
    if (outputPolicy) {
      const format = device.getRenderTarget?.()?.colorTexture?.format;
      const canTag = (format === "rgba16f" || format === "rgba32f") && mf.alphaMode !== "blend"
        && !material.renderState.alphaToCoverage && !outputAlphaPreserving(device)
        && !this.options.nativeDepthCoverage && !this.options.weightedTransparency;
      if (this.options.outputColorSpace === "srgb" || canTag) selectedFeatures[MATERIAL_OUTPUT] = outputPolicy;
    }
    // This feature is issued only by the frame-owned checked packet, never by
    // a material or a registered shader feature.
    delete selectedFeatures[PROJECTED_SPOT_FEATURE];
    delete selectedFeatures["a3d.projectedSpotCount"];
    if (projected) {
      selectedFeatures[PROJECTED_SPOT_FEATURE] = true;
      const count = this.options.projectedSpotFrame?.cache?.packet.count ?? 1;
      if (count > 1) selectedFeatures["a3d.projectedSpotCount"] = count;
    }
    // Shaped / textured / anisotropic area lights select the extended rect integral (lighting/AreaLightShapes.ts).
    // Pass-owned like the light buckets: never a material's choice. Plain rect lights leave the program unchanged.
    delete selectedFeatures[AREA_LIGHT_SHAPES_FEATURE];
    delete selectedFeatures[AREA_LIGHT_TEXTURE_FEATURE];
    if (mf.lighting === "lit" && axes.lights.rect > 0) Object.assign(selectedFeatures, areaLightProgramFeatures(this.shadedLights()));
    // Rect shadows through the atlas: real PCSS over the projected emitter and two-sided tile selection.
    delete selectedFeatures[AREA_SHADOW_PCSS_FEATURE];
    if (mf.lighting === "lit" && axes.lights.rect > 0 && axes.shadows.localShadows > 0 && this.options.shadowMap?.localShadows?.pcss
        && this.shadedLights().some((light) => light.kind === "rect-area" && (light as LocalShadowedLight).localShadowSlot !== undefined)) {
      selectedFeatures[AREA_SHADOW_PCSS_FEATURE] = true;
    }
    delete selectedFeatures[PROGRAM_CLIPPING_FEATURE];
    if (clipping && clipping.groups.length > 0) selectedFeatures[PROGRAM_CLIPPING_FEATURE] = true;
    // The variant follows the active frame convention, never the material.
    delete selectedFeatures[PROGRAM_LOG_DEPTH_FEATURE];
    if (device.getDepthConvention?.()?.mode === "logarithmic") selectedFeatures[PROGRAM_LOG_DEPTH_FEATURE] = true;
    delete selectedFeatures[PROGRAM_REVERSED_FOG_DEPTH_FEATURE];
    // WebGL2 generated programs only (WebGPU emits its own WGSL fog).
    if (device.kind === "webgl2" && device.getDepthConvention?.()?.mode === "reversed") selectedFeatures[PROGRAM_REVERSED_FOG_DEPTH_FEATURE] = true;
    delete selectedFeatures["a3d.nativePrimitive"];
    const nativePrimitive = item && nativeUnlitPrimitiveForGeometry(item.geometry, device, mf.lighting);
    if (nativePrimitive) selectedFeatures["a3d.nativePrimitive"] = nativePrimitive;
    let record = item ? featuresForGeometry({ ...mf, features: selectedFeatures }, (a) => geometryHasAttribute(item.geometry, a)) : { ...mf, features: selectedFeatures };
    if (item) {
      // A glTF/custom-geometry color belongs to the draw's geometry, not to a
      // shared physical material. Select it independently for each lit draw.
      if (record.vertexColorMode !== "off" && (record.lighting === "lit" || item.geometry.useVertexColors) && physicalVertexColorsForGeometry(item.geometry, device)) {
        record = { ...record, vertexColors: true };
      }
      const before = mf.extensions.find((extension) => extension.lobe === "diffuse-transmission" || extension.lobe === "KHR_materials_diffuse_transmission");
      const after = record.extensions.find((extension) => extension.lobe === "diffuse-transmission" || extension.lobe === "KHR_materials_diffuse_transmission");
      if (before?.maps.some((slot) => !after?.maps.includes(slot))) {
        throw new RenderDeviceError("Diffuse transmission requires its selected texture coordinate attributes", "DIFFUSE_TRANSMISSION_UV_UNAVAILABLE", { material: material.name });
      }
    }
    if (item) record = generatedSkinningForGeometry(record, item.geometry, material.name);
    if (item && record.features["prd04.geometryTangent"] === true) {
      const tangent = item.geometry.vertexBuffer.format.attributes.find((attribute) => attribute.semantic === "tangent" || attribute.shaderName === "a_tangent");
      if (!tangent || tangent.components !== 4 || tangent.shaderLocation !== 3 || tangent.integer
        || (device.kind === "webgpu" && tangent.type !== "float32" && !tangent.normalized)) {
        throw new RenderDeviceError("Physical shading requires a compatible four-component tangent at location 3", "PHYSICAL_TANGENT_FORMAT_UNSUPPORTED", { material: material.name });
      }
    }
    const effectiveEnv = surfaceEnvironment(environmentItem)?.texture?.dimension === "2d" ? "equirect" as const
      : surfaceEnvironment(environmentItem)?.texture?.dimension === "cube" || environmentItem?.environmentCube?.texture?.dimension === "cube"
        ? "pmrem-cube" as const : axes.environment;
    const specularAntialiasing = record.specularAntialiasing
      && hasActiveSpecularResponse(record, { lights: axes.lights, environment: effectiveEnv }, this.options.environmentLighting, environmentItem);
    const normalized = normalizeProgramFeatures({
      ...record,
      ...axes,
      specularAntialiasing,
      // threejs-parity L7/SR-02: `material.fog === false` selects a fog-free
      // program variant so the draw carries no FOG_* defines at all.
      ...(material.fog === false ? { fog: "none" as const } : {}),
      // Phase 6: instancing is item-driven — a material's own feature record
      // only declares it when authored instanced; the draw's program must
      // cover the union (attribute matrices are the only generated path).
      // GU47 E-D: `instanceColorTarget: "emissive"` keeps the base colour (no USE_INSTANCING_COLOR base multiply).
      // Only the private combined carrier has already folded each member's
      // model and tint into draw-data rows and deliberately has no instance
      // stream. Some built-in materials request instancing unconditionally;
      // retaining that request would require attributes we do not bind.
      ...(item && isActiveCombinedDrawCarrier(item) ? { instancing: undefined }
        : item?.instanceTransforms ? { instancing: { color: item.instanceColors !== undefined && materialInstanceColorTarget(material) !== "emissive" } } : {}),
      // #1140: a per-item probe cube (PRD-02 S12) is sampled as a cube.
      ...(effectiveEnv !== axes.environment ? { environment: effectiveEnv } : {}),
      backgroundCoverage: this.options.backgroundCoverage === true,
      pass: "forward",
      target: this.options.weightedTransparency && device.kind === "webgpu" ? "wgsl" : "glsl300es"
    });
    return normalized;
  }

  // ── Phase 6 submission-perf pools ──────────────────────────────────────

  private static packetPoolFor(device: RenderDevice): {
    free: Map<string, UniformValue>[];
    used: Map<string, UniformValue>[];
    normalFree: Float32Array[];
    normalUsed: Float32Array[];
    passEpoch: number;
    retainedSlots: WeakMap<RenderShaderProgram, WeakMap<RenderMaterial, {
      epoch: number;
      cursor: number;
      slots: RetainedUniformSlot[];
    }>>;
  } {
    let pool = ForwardPass.uniformPacketPools.get(device);
    if (!pool) {
      pool = { free: [], used: [], normalFree: [], normalUsed: [], passEpoch: 0, retainedSlots: new WeakMap() };
      ForwardPass.uniformPacketPools.set(device, pool);
    }
    return pool;
  }

  private beginFramePools(device: RenderDevice): void {
    const pool = ForwardPass.packetPoolFor(device);
    pool.passEpoch += 1;
    const usedLen = pool.used.length;
    if (usedLen > 0) {
      for (let i = 0; i < usedLen; i += 1) pool.free.push(pool.used[i]!);
      pool.used.length = 0;
    }
    const normalLen = pool.normalUsed.length;
    if (normalLen > 0) {
      for (let i = 0; i < normalLen; i += 1) pool.normalFree.push(pool.normalUsed[i]!);
      pool.normalUsed.length = 0;
    }
    ForwardPass.instanceSlotAllocators.get(device)?.beginPass();
    ForwardPass.instanceTextureAllocators.get(device)?.beginPass();
  }

  /**
   * Per-(device, shader, material) retained uniform map slot. Preserves V8's
   * OrderedHashMap table across frames without `.clear()` rehashing and allows
   * multiple draws sharing one material to hold distinct maps within a pass.
   */
  private acquireRetainedUniformSlot(
    device: RenderDevice,
    shader: RenderShaderProgram,
    material: RenderMaterial
  ): RetainedUniformSlot {
    const pool = ForwardPass.packetPoolFor(device);
    let byMaterial = pool.retainedSlots.get(shader);
    if (!byMaterial) {
      byMaterial = new WeakMap();
      pool.retainedSlots.set(shader, byMaterial);
    }
    let bucket = byMaterial.get(material);
    if (!bucket) {
      bucket = { epoch: pool.passEpoch, cursor: 0, slots: [] };
      byMaterial.set(material, bucket);
    } else if (bucket.epoch !== pool.passEpoch) {
      bucket.epoch = pool.passEpoch;
      bucket.cursor = 0;
    }
    const index = bucket.cursor++;
    let slot = bucket.slots[index];
    if (!slot) {
      slot = {
        map: new Map<string, UniformValue>(),
        mode: "none",
        paramSnapshot: undefined,
        features: undefined,
        textures: undefined,
        extMapSnapshots: undefined,
        portableParamSnapshot: undefined,
        portableLastValues: undefined,
        portableParamKeys: undefined,
        portableFloatKeys: undefined,
        keyMask: -1,
        envLighting: undefined,
        envCube: undefined,
        itemFog: undefined,
        shadowCascades: -1,
        blackboardSize: -1,
        flags: undefined,
        expectedSize: -1
      };
      bucket.slots[index] = slot;
    }
    return slot;
  }

  /** A cleared per-item scratch map; recycled after the next execute begins. */
  private acquireUniformPacket(device: RenderDevice): Map<string, UniformValue> {
    const pool = ForwardPass.packetPoolFor(device);
    const packet = pool.free.pop() ?? new Map<string, UniformValue>();
    packet.clear();
    pool.used.push(packet);
    return packet;
  }

  /** A pooled 16-float normal matrix buffer; recycled after the next execute begins. */
  private acquireNormalMatrix(device: RenderDevice): Float32Array {
    const pool = ForwardPass.packetPoolFor(device);
    const matrix = pool.normalFree.pop() ?? new Float32Array(16);
    pool.normalUsed.push(matrix);
    return matrix;
  }

  /** Identity ids for the pipeline key — avoids serializing descriptors per draw. */
  private static weakId<T extends object>(map: WeakMap<T, number>, next: () => number, key: T): number {
    const existing = map.get(key);
    if (existing !== undefined) return existing;
    const id = next();
    map.set(key, id);
    return id;
  }

  /**
   * One `RenderPipeline` per (shader, vertex format, topology, render state,
   * required attributes) — previously constructed per item per frame. The
   * pipeline is a pure descriptor: no GL resources, safe to reuse.
   */
  private pipelineFor(
    device: RenderDevice,
    item: RenderItem,
    baseMaterial: Material,
    shader: RenderShaderProgram,
    geometry: { readonly vertexBuffer: { readonly format: VertexFormat }; readonly topology?: RenderItem["geometry"]["topology"] },
    usesGeometryMatrix: boolean
  ): RenderPipeline {
    const depthConvention = device.getDepthConvention?.();
    const reversedDepth = depthConvention?.mode === "reversed";
    // r187 parity (s04b): the edge lines of a wireframe material have no facing and take no polygon offset.
    const wireframeLines = geometry.topology === "lines" && materialDrawsWireframe(item.material);
    const itemState = wireframeLines ? wireframeLineState(baseMaterial.renderState) : renderStateForItem(baseMaterial.renderState, item, usesGeometryMatrix);
    const topology = geometry.topology ?? "triangles";
    const flipKind = wireframeLines ? 2 : itemState === baseMaterial.renderState ? 0 : 1;
    const coverage = Boolean(this.options.nativeDepthCoverage);
    const weighted = this.options.weightedTransparency?.phase ?? "none";
    const vertexFormat = geometry.vertexBuffer.format;
    if (!item.instanceAttributes) {
      const last = ForwardPass.shaderLastPipelines.get(shader);
      if (
        last !== undefined &&
        last.device === device &&
        last.vertexFormat === vertexFormat &&
        last.topology === topology &&
        last.renderState === baseMaterial.renderState &&
        last.attrs === baseMaterial.requiredAttributes &&
        last.flipKind === flipKind &&
        last.coverage === coverage &&
        last.weighted === weighted &&
        last.reversedDepth === reversedDepth
      ) {
        return last.pipeline;
      }
    }
    // Material compares and offsets are authored in standard-depth terms.
    const originalState = reversedDepth ? renderStateForDepthConvention(itemState, depthConvention) : itemState;
    const renderState = this.options.nativeDepthCoverage ? { ...originalState,
      colorAttachments: [undefined, { colorWrite: [true, false, false, false] as const, blendMode: "opaque" as const }] }
      : this.options.weightedTransparency ? { ...originalState, ...this.options.weightedTransparency.bindings.state } : originalState;
    const vertexFormatId = ForwardPass.weakId(ForwardPass.vertexFormatIds, () => ForwardPass.nextVertexFormatId++, vertexFormat);
    const renderStateId = ForwardPass.weakId(ForwardPass.renderStateIds, () => ForwardPass.nextRenderStateId++, baseMaterial.renderState);
    const attrsId = ForwardPass.weakId(ForwardPass.requiredAttributeIds, () => ForwardPass.nextRequiredAttributeId++, baseMaterial.requiredAttributes);
    // `renderStateForItem` returns the SAME object for the unflipped case, so
    // the flip bit is the only per-item term needed in the key.
    const instanceLayout = item.instanceAttributes?.map(field => [field.shaderName, field.components, field.stride, field.offset, field.divisor]);
    const key = `${shader.id}|${vertexFormatId}|${instanceLayout ? JSON.stringify(instanceLayout) : ""}|${topology}|${renderStateId}:${flipKind}|${attrsId}|coverage:${coverage ? 1 : 0}|weighted:${weighted}|depth:${reversedDepth ? "reversed" : "standard"}`;
    let cache = ForwardPass.pipelineCaches.get(device);
    if (!cache) {
      cache = new Map();
      ForwardPass.pipelineCaches.set(device, cache);
    }
    let pipeline = cache.get(key);
    if (!pipeline || pipeline.shader !== shader) {
      pipeline = new RenderPipeline({
        label: item.label ?? baseMaterial.name,
        shader,
        vertexFormat,
        topology: geometry.topology,
        renderState,
        requiredAttributes: this.lastProgramFeatures
          ? baseMaterial.requiredAttributes.filter((attribute) =>
              !["a_uv", "a_uv1", "a_uv2", "a_uv3", "a_color", "a_tangent", "a_joints", "a_weights", "a_joints1", "a_weights1"].includes(attribute)
              || vertexFormat.attributes.some((a) => a.semantic === attribute || a.shaderName === attribute))
          : legacyRequiredAttributes(baseMaterial, item).filter(name => !item.instanceAttributes?.some(field => field.shaderName === name))
      });
      cache.set(key, pipeline);
    }
    if (!item.instanceAttributes) {
      ForwardPass.shaderLastPipelines.set(shader, {
        device, vertexFormat, topology, renderState: baseMaterial.renderState, attrs: baseMaterial.requiredAttributes,
        flipKind, coverage, weighted, reversedDepth, pipeline
      });
    }
    return pipeline;
  }

  /**
   * Persistent attribute-matrix slot for the generated path (Phase 6). SI-3: slots are keyed by the item's
   * transform array (its owner), not by draw order inside one pass. The order-keyed cursor restarted at 0 in every
   * ForwardPass, so the opaque pass and each transparent segment wrote different items into slot 0 and the
   * content-compare upload skip never hit when several passes drew instanced items.
   */
  private instanceSlotFor(device: RenderDevice, label: string | undefined, transforms: object, count: number, colors: boolean): { readonly buffer: InstanceBufferLike; readonly capacity: number } {
    let allocator = ForwardPass.instanceSlotAllocators.get(device);
    if (!allocator) {
      allocator = new InstanceSlotAllocator<InstanceBufferLike>(
        (capacity, withColors) => instanceBufferSlot.get(rendererQrFlags(device))(device, capacity, { colors: withColors }),
        (buffer) => buffer.dispose()
      );
      ForwardPass.instanceSlotAllocators.set(device, allocator);
    }
    return allocator.acquire(label ? allocator.labelKey(label) : transforms, count, colors);
  }
}

/**
 * SI-3: owner-keyed pool of persistent instance buffers. The owner is the item label (with its occurrence index in
 * the pass, so two items sharing a label keep two slots), or the transform array when the item has no label; labels
 * survive the per-frame RenderItem rebuilds that replace arrays. `acquire(owner)` returns the slot that owner used last
 * (re-created only when its capacity or colour layout no longer fits); a new owner takes a slot idle for at least
 * `staleAfterPasses` pass executions, then a new slot up to `maxSlots`, then the least recently used one. Sharing a
 * slot between two draws is still correct (GL orders the uploads), it only costs a re-upload.
 */
export class InstanceSlotAllocator<B> {
  private readonly slots: { buffer: B; colors: boolean; capacity: number; owner: object | string | null; lastUse: number }[] = [];
  // Strong keys, bounded: an owner's entry is deleted when its slot is taken over, so it never exceeds maxSlots.
  private readonly byOwner = new Map<object | string, number>();
  private readonly labelCounts = new Map<string, number>();
  private pass = 0;

  constructor(
    private readonly create: (capacity: number, colors: boolean) => B,
    private readonly dispose: (buffer: B) => void,
    private readonly maxSlots = 256,
    private readonly staleAfterPasses = 16
  ) {}

  /** One pass execution started (the idle clock). */
  beginPass(): void {
    this.pass += 1;
    this.labelCounts.clear();
  }

  /** `label#n`: the n-th draw with this label in the current pass. */
  labelKey(label: string): string {
    const n = this.labelCounts.get(label) ?? 0;
    this.labelCounts.set(label, n + 1);
    return `${label}#${n}`;
  }

  get size(): number {
    return this.slots.length;
  }

  acquire(owner: object | string, count: number, colors: boolean): { readonly buffer: B; readonly capacity: number } {
    const capacity = Math.max(64, 2 ** Math.ceil(Math.log2(Math.max(1, count))));
    const owned = this.byOwner.get(owner);
    let index = owned !== undefined && this.slots[owned]?.owner === owner ? owned : -1;
    if (index < 0) {
      index = this.slots.findIndex((slot) => slot.owner === null || slot.lastUse <= this.pass - this.staleAfterPasses);
      if (index < 0 && this.slots.length >= this.maxSlots) {
        index = 0;
        for (let i = 1; i < this.slots.length; i += 1) if (this.slots[i]!.lastUse < this.slots[index]!.lastUse) index = i;
      }
    }
    if (index < 0) {
      this.slots.push({ buffer: this.create(capacity, colors), colors, capacity, owner, lastUse: this.pass });
      index = this.slots.length - 1;
    }
    const slot = this.slots[index]!;
    if (slot.colors !== colors || slot.capacity < count) {
      this.dispose(slot.buffer);
      slot.buffer = this.create(capacity, colors);
      slot.colors = colors;
      slot.capacity = capacity;
    }
    if (slot.owner !== owner) {
      if (slot.owner) this.byOwner.delete(slot.owner);
      slot.owner = owner;
    }
    slot.lastUse = this.pass;
    this.byOwner.set(owner, index);
    return slot;
  }
}

/**
 * Items the per-instance frustum cull must draw whole: three's `frustumCulled: false`, CPU-unknown vertex motion
 * (skinning, morphs, custom attributes, custom shader materials), draw ranges, and SI-8 `prd10.wind` vegetation. Wind
 * bends a plant's top by up to about 0.74 of its height while the cull sphere (1.15 x the bounds radius) covers about
 * 0.625 of it, so a strongly bent plant at the view edge was culled while still on screen.
 */
export function instanceCullExcluded(
  item: Pick<RenderItem, "frustumCulled" | "skinning" | "morphTargets" | "morphWeights" | "instanceAttributes" | "drawRange" | "label">,
  customShaderMaterial: boolean
): boolean {
  if (item.frustumCulled === false || item.skinning || item.morphTargets || item.morphWeights || item.instanceAttributes || item.drawRange) return true;
  if (customShaderMaterial) return true;
  return item.label?.startsWith("prd10.wind:") === true;
}

/**
 * Last ready generated programs per (program cache, material), so a draw whose new light-bucket variant is still
 * compiling (async `KHR_parallel_shader_compile` / WebGPU pipeline, or the T0-06 per-frame sync bound) can keep
 * drawing with a ready sibling instead of being skipped.
 */
interface ReadyLightVariant {
  readonly features: ProgramFeatures;
  readonly program: RenderShaderProgram;
  family?: string;
  /** The lights of the last pass that drew the material with this program. */
  lights?: readonly CollectedLight[];
}
const READY_LIGHT_VARIANTS_PER_MATERIAL = 8;
const readyLightVariants = new WeakMap<ProgramCacheLike, WeakMap<Material, ReadyLightVariant[]>>();

/** Program key with the per-kind direct-light buckets erased (keeps clustered/hemisphere, rect presence, any-light). */
function lightFamilyKey(features: ProgramFeatures): string {
  const lights = features.lights;
  const total = totalLightCount(lights);
  return programKey({ ...features, lights: { ...lights, dir: total > 0 ? 1 : 0, point: 0, spot: 0, rect: lights.rect > 0 ? 1 : 0 } });
}

function rememberReadyLightVariant(cache: ProgramCacheLike, material: Material, features: ProgramFeatures, program: RenderShaderProgram, lights: readonly CollectedLight[] | undefined): void {
  let byMaterial = readyLightVariants.get(cache);
  if (!byMaterial) readyLightVariants.set(cache, byMaterial = new WeakMap());
  let list = byMaterial.get(material);
  if (!list) byMaterial.set(material, list = []);
  for (let i = 0; i < list.length; i += 1) {
    if (list[i]!.program === program) {
      list[i]!.lights = lights;
      if (i !== list.length - 1) list.push(list.splice(i, 1)[0]!);
      return;
    }
  }
  list.push({ features, program, lights });
  if (list.length > READY_LIGHT_VARIANTS_PER_MATERIAL) list.shift();
}

function readyLightVariantFallback(cache: ProgramCacheLike, material: Material, features: ProgramFeatures): ReadyLightVariant | undefined {
  const list = readyLightVariants.get(cache)?.get(material);
  if (!list || list.length === 0) return undefined;
  let family: string;
  try { family = lightFamilyKey(features); } catch { return undefined; }
  // Check the compiled packet capacity. The light buckets can differ even
  // when both shaders compile for the full direct-light packet.
  const needed = directLightLoopBound(features.lights);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const candidate = list[i]!;
    if (candidate.program.disposed) { list.splice(i, 1); continue; }
    try { candidate.family ??= lightFamilyKey(candidate.features); } catch { continue; }
    if (candidate.family === family && directLightLoopBound(candidate.features.lights) >= needed) return candidate;
  }
  return undefined;
}

/** The pass state an item's lights reach its features, uniforms and shadow slots through. */
interface ForwardLightState {
  options: ForwardPassOptions;
  clusteredLighting: unknown;
  shadedLightsMemo: unknown;
  packedLightsMemo: unknown;
  passHasPhotometricLight: unknown;
  generatedCascadeMemo: unknown;
  lastProgramFeatures: unknown;
  lastPendingProgramKey: string | undefined;
}

/** Set while an item is drawn again with a ready program; its hooks already ran and its miss is not reported. */
let readyRetry: { missed: boolean } | undefined;

/** Draw an item whose program is still compiling as it was before the change that needs it. False when nothing was ready. */
function drawWithReadyProgram(pass: ForwardLightState, cache: ProgramCacheLike, material: Material, draw: () => unknown): boolean {
  if (readyRetry) return false;
  if (drawWithReadyLights(pass, cache, material, draw)) return true;
  // A model that starts or ends a fade keeps its last look until the other blend mode's program is ready.
  const { lastProgramFeatures, lastPendingProgramKey } = pass;
  const retry = readyRetry = { missed: false };
  try {
    if (withPreviousOpacityState(material, draw) && !retry.missed) return true;
  } finally { readyRetry = undefined; }
  Object.assign(pass, { lastProgramFeatures, lastPendingProgramKey });
  return false;
}

/**
 * A light that arrives (a VFX flash) needs programs that are still compiling. Until they are ready, draw the item with the
 * lights it had in its last drawn frame, at their current values: those programs exist, so the item stays on screen and
 * only the new light is late. Returns false when no such program is ready.
 */
function drawWithReadyLights(pass: ForwardLightState, cache: ProgramCacheLike, material: Material, draw: () => unknown): boolean {
  const lights = pass.options.lights;
  const variants = readyLightVariants.get(cache)?.get(material);
  if (!lights?.length || !variants) return false;
  const saved = { options: pass.options, clusteredLighting: pass.clusteredLighting, shadedLightsMemo: pass.shadedLightsMemo,
    packedLightsMemo: pass.packedLightsMemo, passHasPhotometricLight: pass.passHasPhotometricLight, generatedCascadeMemo: pass.generatedCascadeMemo,
    lastProgramFeatures: pass.lastProgramFeatures, lastPendingProgramKey: pass.lastPendingProgramKey };
  // Newest first; drawing moves entries, so walk a copy.
  for (const variant of [...variants].reverse()) {
    if (variant.program.disposed) continue;
    const known = new Set(variant.lights?.map((light) => light.source));
    const kept = lights.filter((light) => known.has(light.source));
    if (kept.length === lights.length) continue;
    const retry = readyRetry = { missed: false };
    try {
      Object.assign(pass, { options: { ...saved.options, lights: kept }, shadedLightsMemo: undefined, packedLightsMemo: undefined,
        passHasPhotometricLight: undefined, generatedCascadeMemo: undefined,
        ...(kept.length <= FORWARD_DIRECT_LIGHT_CAPACITY ? { clusteredLighting: null } : {}) });
      draw();
      if (!retry.missed) return true;
    } finally {
      readyRetry = undefined;
      Object.assign(pass, saved);
    }
  }
  return false;
}

function lightBucket(count: number, max: 4 | 8 = 8): 0 | 1 | 2 | 4 | 8 {
  return count <= 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count <= 4 ? 4 : max;
}

export function forwardLightBuckets(
  directional: number, point: number, spot: number, rect: number, clustered: boolean, hemisphere: boolean
): ProgramFeatures["lights"] {
  return {
    dir: lightBucket(directional),
    point: lightBucket(point),
    spot: lightBucket(spot),
    rect: lightBucket(rect, 4) as 0 | 1 | 2 | 4,
    clustered: clustered || directional + point + spot + rect > FORWARD_DIRECT_LIGHT_CAPACITY,
    hemisphere
  };
}

export function forwardFogMode(fog: ForwardPassOptions["environmentFog"]): ProgramFeatures["fog"] {
  if (!fog) return "none";
  if (fog.mode === "linear") return "linear";
  if (fog.mode === "exponential") return "exp";
  return (fog.heightFalloff ?? 0) > 0 ? "height" : "exp2";
}

/**
 * Pass-owned feature axes (C-02): lights/shadows/environment/fog shared by every
 * material in the pass. `clustered` is the pass's resolved state; above
 * FORWARD_DIRECT_LIGHT_CAPACITY lights the axes report clustered regardless.
 */
export type ForwardPassFeatureAxes = Pick<ProgramFeatures, "lights" | "shadows" | "environment" | "fog">;

export function forwardPassFeatureAxes(
  options: Pick<ForwardPassOptions, "lights" | "shadowMap" | "environmentLighting" | "environmentFog" | "clusteredLighting">,
  clustered: boolean
): ForwardPassFeatureAxes {
  let directional = 0;
  let point = 0;
  let spot = 0;
  let rect = 0;
  const visible = !clustered && options.clusteredLighting && options.lights && options.lights.length > FORWARD_DIRECT_LIGHT_CAPACITY
    ? LightUniforms.packWithSelection(options.lights).selected.map(entry => entry.light) : options.lights;
  for (const light of visible ?? []) {
    if (light.kind === "directional") directional += 1;
    else if (light.kind === "point") point += 1;
    else if (light.kind === "spot") spot += 1;
    else rect += 1;
  }
  const env = options.environmentLighting;
  return {
    lights: forwardLightBuckets(directional, point, spot, rect, clustered, env?.proceduralMap !== undefined),
    shadows: options.shadowMap
      ? {
          cascades: Math.max(1, Math.min(MAX_FORWARD_SHADOW_CASCADES, options.shadowMap.cascades?.length ?? 1)) as ProgramFeatures["shadows"]["cascades"],
          pcfTaps: 4,
          // GU47 eint (EB-3): one variant for any tile count, so lights entering / leaving do not recompile.
          localShadows: (options.shadowMap.localShadows?.slots.size ?? 0) > 0 ? MAX_FORWARD_LOCAL_SHADOW_TILES : 0,
          contact: false
        }
      : { cascades: 0, pcfTaps: 4, localShadows: 0, contact: false },
    environment:
      // #1140: the generated env chunk samples exactly the texture it was
      // selected for. The prefiltered cube wins when present (the flag-off
      // shader mixes to the cube whenever it is enabled); otherwise the 2D
      // `environmentMapTexture`. Procedural-only or zero-intensity PRD-02
      // probe → no sampler at all.
      env?.environmentProbe !== undefined && !prd02IblEnvironmentAvailable(env)
        ? "none"
        : env?.environmentCubeMapTexture?.texture?.dimension === "cube"
          ? "pmrem-cube"
          : env?.environmentMapTexture?.texture !== undefined
            ? "equirect"
            : "none",
    fog: forwardFogMode(options.environmentFog)
  };
}

/**
 * Advance the shared skinning palette cache once per renderer frame (before
 * shadow, opaque, and interleaved transparent passes) instead of rotating
 * `current <-> previous` on every ForwardPass segment.
 */
export function beginForwardSkinningPaletteFrame(device?: RenderDevice): void {
  registeredPrd06SkinningPaletteCache()?.beginFrame(device);
}

export { SkinningPaletteUploadManager, releaseMorphScratchGeometry } from "./forward/Deform.js";
// Morph target texture helpers live in `./shaders/deform/forwardFeature.js` and
// are re-exported directly from the rendering root barrel to keep `ForwardPass`
// decoupled from optional prd06 deformation code.

const moduleDependencies = new WeakMap<ShaderModule, { key: string; variantName?: string; revision: number }>();

interface ShaderCacheRecord {
  revision: number;
  readonly modules: Map<string, ShaderModule>;
}

function getForwardPassShaderCache(device: RenderDevice, library: ShaderLibrary): Map<string, ShaderModule> {
  let libraryCaches = ForwardPass["shaderCaches"].get(device);
  if (!libraryCaches) {
    libraryCaches = new WeakMap<ShaderLibrary, ShaderCacheRecord>();
    ForwardPass["shaderCaches"].set(device, libraryCaches);
  }
  let record = libraryCaches.get(library);
  const revision = library.getRevision();
  if (!record) {
    record = { revision, modules: new Map<string, ShaderModule>() };
    libraryCaches.set(library, record);
  } else if (record.revision !== revision) {
    for (const [id, module] of record.modules) {
      const dep = moduleDependencies.get(module);
      if (dep && dep.revision === library.programRevision(dep.key, dep.variantName)) continue;
      module.dispose();
      record.modules.delete(id);
    }
    record.revision = revision;
  }
  return record.modules;
}

function applyOutputColorSpaceUniform(
  outputColorSpace: "linear" | "srgb",
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): void {
  if (!shader.reflection.uniforms.has("u_outputColorSpace")) return;
  if (outputColorSpace !== "linear" && outputColorSpace !== "srgb") {
    throw new RenderDeviceError("Forward pass outputColorSpace must be linear or srgb", "FORWARD_OUTPUT_COLOR_SPACE_CONTRACT", {
      label: item.label,
      outputColorSpace
    });
  }
  uniforms.set("u_outputColorSpace", outputColorSpace === "srgb" ? 1 : 0);
}

/**
 * C-02 generated-program fog. `fog_default` declares `u_fogColor`,
 * `u_fogRange`, `u_fogDensity` and `u_fogHeightFalloff` under FOG_LINEAR /
 * FOG_EXP / FOG_EXP2 / FOG_HEIGHT, and `forwardProgramFeatures` selects those defines
 * whenever the frame has fog. Nothing bound them, so every uniform read 0:
 * the exp2 factor was 1 - exp(0) = 0 and generated programs drew no fog at all
 * (scenes 09/17/18 under A3D_QR_CORE: distant surfaces kept their own colour
 * instead of blending to the fog colour).
 *
 * The values are the legacy `u_environmentFog*` inputs. The generated chunk
 * follows three.js FogExp2/Fog: view depth, and no opacity cap (legacy
 * `maxOpacity` is a legacy-only clamp). Lane 07's PRD-07 fog chunk shares
 * `u_fogColor` (#880); a value it already set is kept.
 */
export function generatedFogUniformValues(
  fog: ForwardEnvironmentFogOptions | false | undefined
): ReadonlyMap<string, UniformValue> | undefined {
  if (!fog) return undefined;
  return new Map<string, UniformValue>([
    ["u_fogColor", Array.from(fog.color)],
    ["u_fogRange", [fog.near, fog.far]],
    // Bit 0 selects radial distance, bit 1 selects an uneased linear ramp.
    ["u_fogSelection", (fog.depth === "radial" ? 1 : 0) + (fog.interpolation === "linear" ? 2 : 0)],
    ["u_fogDensity", fog.density],
    ["u_fogHeightFalloff", fog.heightFalloff ?? 0]
  ]);
}

export function applyGeneratedFogUniforms(
  fog: ForwardEnvironmentFogOptions | false | undefined,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  authoredParams?: ReadonlyMap<string, RecursiveUniformValue>
): void {
  // Reflection lists ACTIVE uniforms only: exp2 programs drop the unused
  // `u_fogRange`, linear ones drop `u_fogDensity`. Either marks fog_default
  // (forward programs declare neither otherwise; lane 07 uses u_fogA/u_fogB).
  if (!shader.reflection.uniforms.has("u_fogRange") && !shader.reflection.uniforms.has("u_fogDensity")) return;
  const values = generatedFogUniformValues(fog);
  if (!values) return;
  for (const [name, value] of values) {
    if (!shader.reflection.uniforms.has(name)) continue;
    if (name === "u_fogColor" && (authoredParams ? authoredParams.has(name) : uniforms.has(name))) continue;
    uniforms.set(name, value);
  }
}

function applyEnvironmentFogUniforms(
  fog: ForwardEnvironmentFogOptions | false | undefined,
  cameraView: Float32Array | readonly number[] | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): void {
  const requiredUniforms = [
    "u_environmentFogEnabled",
    "u_environmentFogMode",
    "u_environmentFogColor",
    "u_environmentFogNear",
    "u_environmentFogFar",
    "u_environmentFogDensity",
    "u_environmentFogHeightFalloff",
    "u_environmentFogHeightReference",
    "u_environmentFogMaxOpacity"
  ];
  if (!requiredUniforms.every((uniform) => shader.reflection.uniforms.has(uniform))) {
    return;
  }
  if (shader.reflection.uniforms.has("u_a3dFogDepthPlane")) {
    // The negative Z row maps world positions to eye depth. A camera that
    // supplies only view-projection retains the distance-based fallback.
    uniforms.set("u_a3dFogDepthPlane", fog && fog.depth !== "radial" && cameraView
      ? [-cameraView[2]!, -cameraView[6]!, -cameraView[10]!, -cameraView[14]!]
      : [0, 0, 0, 0]);
  }
  if (!fog) {
    uniforms.set("u_environmentFogEnabled", 0);
    uniforms.set("u_environmentFogMode", 1);
    uniforms.set("u_environmentFogColor", [0, 0, 0]);
    uniforms.set("u_environmentFogNear", 0);
    uniforms.set("u_environmentFogFar", 1);
    uniforms.set("u_environmentFogDensity", 0);
    uniforms.set("u_environmentFogHeightFalloff", 0);
    uniforms.set("u_environmentFogHeightReference", 0);
    uniforms.set("u_environmentFogMaxOpacity", 1);
    if (shader.reflection.uniforms.has("u_volumetricIntensity")) {
      uniforms.set("u_volumetricIntensity", 0);
    }
    return;
  }
  const color = Array.from(fog.color);
  const heightFalloff = fog.heightFalloff ?? 0;
  const heightReference = fog.heightReference ?? 0;
  const maxOpacity = fog.maxOpacity ?? 1;
  if (color.length !== 3 || !color.every((component) => Number.isFinite(component) && component >= 0 && component <= 1)) {
    throw new RenderDeviceError("Forward environment fog color must contain three finite linear RGB values in [0, 1]", "FORWARD_ENVIRONMENT_FOG_CONTRACT", {
      label: item.label,
      color
    });
  }
  if (!Number.isFinite(fog.near) || !Number.isFinite(fog.far) || fog.far <= fog.near) {
    throw new RenderDeviceError("Forward environment fog requires finite far greater than near", "FORWARD_ENVIRONMENT_FOG_CONTRACT", {
      label: item.label,
      near: fog.near,
      far: fog.far
    });
  }
  if (!Number.isFinite(fog.density) || fog.density < 0) {
    throw new RenderDeviceError("Forward environment fog density must be finite and non-negative", "FORWARD_ENVIRONMENT_FOG_CONTRACT", {
      label: item.label,
      density: fog.density
    });
  }
  if (!Number.isFinite(heightFalloff) || heightFalloff < 0) {
    throw new RenderDeviceError("Forward environment fog heightFalloff must be finite and non-negative", "FORWARD_ENVIRONMENT_FOG_CONTRACT", {
      label: item.label,
      heightFalloff
    });
  }
  if (!Number.isFinite(heightReference)) {
    throw new RenderDeviceError("Forward environment fog heightReference must be finite", "FORWARD_ENVIRONMENT_FOG_CONTRACT", {
      label: item.label,
      heightReference
    });
  }
  if (!Number.isFinite(maxOpacity) || maxOpacity < 0 || maxOpacity > 1) {
    throw new RenderDeviceError("Forward environment fog maxOpacity must be finite in [0, 1]", "FORWARD_ENVIRONMENT_FOG_CONTRACT", {
      label: item.label,
      maxOpacity
    });
  }
  uniforms.set("u_environmentFogEnabled", 1);
  uniforms.set("u_environmentFogMode", fog.mode === "linear" && fog.interpolation === "linear" ? 0 : fogModeUniform(fog.mode, item.label));
  uniforms.set("u_environmentFogColor", color);
  uniforms.set("u_environmentFogNear", fog.near);
  uniforms.set("u_environmentFogFar", fog.far);
  uniforms.set("u_environmentFogDensity", fog.density);
  uniforms.set("u_environmentFogHeightFalloff", heightFalloff);
  uniforms.set("u_environmentFogHeightReference", heightReference);
  uniforms.set("u_environmentFogMaxOpacity", maxOpacity);
  // A5: bind the volumetric inscatter terms only when the program declares
  // them; legacy programs keep the exact legacy fog response.
  const volumetricIntensity = fog.volumetricIntensity ?? 0;
  if (!Number.isFinite(volumetricIntensity) || volumetricIntensity < 0) {
    throw new RenderDeviceError("Forward environment fog volumetricIntensity must be finite and non-negative", "FORWARD_ENVIRONMENT_FOG_CONTRACT", {
      label: item.label,
      volumetricIntensity
    });
  }
  const volumetricLightDirection = fog.volumetricLightDirection ?? [0, 1, 0];
  const volumetricLightColor = fog.volumetricLightColor ?? [1, 1, 1];
  if (shader.reflection.uniforms.has("u_volumetricIntensity")) {
    uniforms.set("u_volumetricIntensity", volumetricIntensity);
  }
  if (shader.reflection.uniforms.has("u_volumetricLightDirection")) {
    uniforms.set("u_volumetricLightDirection", Array.from(volumetricLightDirection));
  }
  if (shader.reflection.uniforms.has("u_volumetricLightColor")) {
    uniforms.set("u_volumetricLightColor", Array.from(volumetricLightColor));
  }
}

function fogModeUniform(mode: ForwardEnvironmentFogMode, label: string | undefined): number {
  switch (mode) {
    case "linear":
      return 1;
    case "exponential":
      return 2;
    case "exponential-squared":
      return 3;
    default:
      throw new RenderDeviceError("Forward environment fog mode must be linear, exponential, or exponential-squared", "FORWARD_ENVIRONMENT_FOG_CONTRACT", {
        label,
        mode
      });
  }
}

function validateMaterialGeometryContract(item: RenderItem, material: Material, geometry: Geometry): void {
  const missing = legacyRequiredAttributes(material, item).filter(attribute =>
    !geometryHasAttribute(geometry, attribute) && !item.instanceAttributes?.some(field => field.shaderName === attribute));
  if (missing.length === 0) {
    return;
  }
  throw new RenderDeviceError("Render item geometry is missing attributes required by its material", "RENDER_ITEM_GEOMETRY_MATERIAL_CONTRACT", {
    label: item.label,
    material: material.name,
    topology: geometry.topology,
    vertexFormat: geometry.vertexBuffer.format.attributes.map((attribute) => attribute.shaderName),
    missingAttributes: missing
  });
}

function lodSkinningShaderKey(material: Material, item: RenderItem): string | undefined {
  if (!item.lodLevel || !item.skinning || !(material instanceof SkinnedLitMaterial)
    || material.extraInfluences === (item.skinning.extraInfluences === true)) return undefined;
  return item.skinning.extraInfluences ? DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME : DEFAULT_SKINNED_LIT_SHADER_NAME;
}

function legacyRequiredAttributes(material: Material, item: RenderItem): readonly string[] {
  const key = lodSkinningShaderKey(material, item);
  if (!key) return material.requiredAttributes;
  if (key === DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME) return [...material.requiredAttributes, "a_joints1", "a_weights1"];
  return material.requiredAttributes.filter((attribute) => attribute !== "a_joints1" && attribute !== "a_weights1");
}

export function resolveDrawRange(geometry: Geometry, range: RenderItemDrawRange | undefined): { readonly start: number; readonly count: number } {
  const available = geometry.indexBuffer?.count ?? geometry.vertexBuffer.vertexCount;
  // threejs-parity L2: three's `geometry.setDrawRange` clamps every draw to the
  // authored [start, start+count) window; a RenderItem override intersects it.
  const authored = geometry.drawRange;
  const authoredStart = authored ? Math.max(0, authored.start) : 0;
  const authoredEnd = authored ? Math.min(available, Math.max(authoredStart, authoredStart + Math.max(0, authored.count))) : available;
  if (!range) {
    return { start: authoredStart, count: Math.max(0, authoredEnd - authoredStart) };
  }
  if (!Number.isInteger(range.start) || range.start < 0 || !Number.isInteger(range.count) || range.count <= 0) {
    throw new RenderDeviceError("Render item drawRange must contain non-negative integer start and positive integer count", "RENDER_ITEM_DRAW_RANGE_INVALID", {
      start: range.start,
      count: range.count,
      available
    });
  }
  if (range.start + range.count > available) {
    throw new RenderDeviceError("Render item drawRange exceeds geometry draw count", "RENDER_ITEM_DRAW_RANGE_INVALID", {
      start: range.start,
      count: range.count,
      available
    });
  }
  const start = Math.max(range.start, authoredStart);
  const end = Math.min(range.start + range.count, authoredEnd);
  return { start, count: Math.max(0, end - start) };
}

let shaderFailureMaterial: UnlitMaterial | undefined;
function shaderFailureDebugMaterial(): UnlitMaterial {
  shaderFailureMaterial ??= new UnlitMaterial({ name: "aura3d-shader-failure", color: [1, 0, 1, 1] });
  return shaderFailureMaterial;
}

const warnedBindings = new WeakMap<Material, Set<string>>();

/** One console warning per (material, item label, path) for a non-fatal binding failure. */
function warnBindingOnce(item: RenderItem, material: Material, error: MaterialBindingError, generated: boolean): void {
  const key = `${item.label ?? ""}|${generated ? "generated" : "legacy"}`;
  const seen = warnedBindings.get(material) ?? new Set<string>();
  if (seen.has(key)) return;
  seen.add(key);
  warnedBindings.set(material, seen);
  console.warn(`[prd01] ${generated ? "generated draw falls back to the legacy program" : "draw skipped"} for "${item.label ?? material.name}": ${error.message}`);
}

function geometryHasAttribute(geometry: Geometry, attribute: string): boolean {
  const packed = packedUvSetFromShaderName(attribute);
  if (packed !== undefined) return vertexFormatHasUvSet(geometry.vertexBuffer.format, packed);
  return geometry.vertexBuffer.format.attributes.some((candidate) => candidate.semantic === attribute || candidate.shaderName === attribute);
}

/** Resolve once per draw with the same item/options/material precedence as DepthPass. */
const EMPTY_FORWARD_CLIPPING_BINDINGS = new Map<string, ClippingBinding>();

export function resolveForwardClipping(
  item: RenderItem,
  options: Pick<ForwardPassOptions, "globalClipping" | "materialClippingFor" | "clippingPlaneLimit">,
  device: Pick<RenderDevice, "kind">
): ClippingBinding {
  const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
  const material = options.materialClippingFor?.(item) ?? item.materialClipping
    ?? (base as (typeof base & { readonly clipping?: ClippingGroupInput }))?.clipping;
  const global = item.globalClipping ?? options.globalClipping;
  const primitive = item.geometry.topology === "lines" ? "line" : item.geometry.topology === "points" ? "point" : "mesh";
  if (
    global == null &&
    material == null &&
    (!item.inheritedClipping || item.inheritedClipping.length === 0) &&
    options.clippingPlaneLimit === undefined
  ) {
    const cacheKey = `${device.kind}:${primitive}`;
    let cached = EMPTY_FORWARD_CLIPPING_BINDINGS.get(cacheKey);
    if (!cached) {
      cached = createClippingBinding({ pass: "forward", primitive, backend: device.kind });
      EMPTY_FORWARD_CLIPPING_BINDINGS.set(cacheKey, cached);
    }
    return cached;
  }
  return createClippingBinding({ inherited: item.inheritedClipping, global, material, pass: "forward",
    primitive, backend: device.kind, maxPlanes: options.clippingPlaneLimit });
}

/** A preview has no clipping, deformation, packed-draw or nonstandard-depth shader. */
function validateDepthPreviewDraw(
  item: RenderItem,
  material: DepthPreviewMaterial,
  options: ForwardPassOptions,
  device: RenderDevice
): 0 | 1 {
  if (item.geometry.topology !== "triangles" || item.skinning || item.morphTargets?.length
    || item.morphWeights?.length || item.geometry.morphTargets?.length
    || item.instanceAttributes?.length || item.instanceColors?.length || item.instanceEmissive?.length
    || hasInstanceVertexStreams(item.geometry)
    || (item.instanceCount !== undefined && item.instanceCount !== 1 && !item.instanceTransforms)) {
    throw new RenderDeviceError("Depth preview requires rigid triangle geometry without instance attributes", "DEPTH_PREVIEW_GEOMETRY_UNSUPPORTED", { label: item.label });
  }
  if (isEngineBatchInstanceItem(item) || isEnginePackedBatchItem(item) || packedLoopMemberFor(item)
    || (item as RenderItem & { readonly multiDraw?: unknown }).multiDraw !== undefined) {
    throw new RenderDeviceError("Depth preview does not support batched draws", "DEPTH_PREVIEW_BATCH_UNSUPPORTED", { label: item.label });
  }
  if (item.geometryMatrix && toMat4Values(item.geometryMatrix, "geometryMatrix", item.label)
    .some((value, index) => value !== identityMatrix()[index])) {
    throw new RenderDeviceError("Depth preview does not support a separate geometry transform", "DEPTH_PREVIEW_GEOMETRY_UNSUPPORTED", { label: item.label });
  }
  const state = material.renderState;
  if (state.blend || (state.blendMode !== undefined && state.blendMode !== "opaque")
    || state.alphaToCoverage) {
    throw new RenderDeviceError("Depth preview requires opaque drawing without alpha-to-coverage", "DEPTH_PREVIEW_DEPTH_UNSUPPORTED", { label: item.label });
  }
  const cameraDepth = options.frameContext?.camera?.depth;
  const activeDepth = device.getDepthConvention?.();
  for (const depth of [cameraDepth, activeDepth]) {
    if (depth?.mode === "reversed" && depth.clearValue === 0 && depth.compare === "greater-equal" && depth.biasSign === -1) continue;
    if (depth && (depth.mode !== "standard" || (depth.requestedMode !== "standard" && !depth.fallbackReason)
      || depth.clearValue !== 1 || depth.compare !== "less-equal" || depth.biasSign !== 1)) {
      throw new RenderDeviceError("Depth preview requires the standard depth convention", "DEPTH_PREVIEW_DEPTH_UNSUPPORTED", { label: item.label });
    }
  }
  const range = options.projectionClipRange ?? cameraDepth?.clipRange ?? "minus-one-to-one";
  if ((range !== "minus-one-to-one" && range !== "zero-to-one")
    || (cameraDepth && options.projectionClipRange !== undefined && options.projectionClipRange !== cameraDepth.clipRange)) {
    throw new RenderDeviceError("Depth preview projection clip range is invalid or disagrees with the camera", "DEPTH_PREVIEW_DEPTH_UNSUPPORTED", { label: item.label });
  }
  return range === "zero-to-one" ? 1 : 0;
}

/** Bind the real frame matrices and clip convention, including a verified jittered raster projection. */
function bindDepthPreviewFrameUniforms(
  options: ForwardPassOptions,
  item: RenderItem,
  material: DepthPreviewMaterial,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  clipRange: 0 | 1
): void {
  const required = ["u_modelMatrix", "u_viewMatrix", "u_projectionMatrix", "u_a3dClipRange", "u_depthPreviewNear", "u_depthPreviewSpan"];
  if (required.some((name) => !shader.reflection.uniforms.has(name)) || !shader.reflection.attributes.has("a_position")) {
    throw new RenderDeviceError("Depth preview shader reflection is incomplete", "DEPTH_PREVIEW_SHADER_UNSUPPORTED", { label: item.label });
  }
  let view = options.customFrameCamera?.viewMatrix ?? options.cameraViewMatrix;
  let projection = options.customFrameCamera?.projectionMatrix ?? options.auraFrameCamera?.projectionMatrix;
  const raster = options.cameraViewProjectionMatrix;
  const rasterView = options.cameraViewMatrix;
  const rasterProjection = options.auraFrameCamera?.projectionMatrix;
  if (raster && rasterView && rasterProjection) {
    const product = multiplyMat4(toMat4Values(rasterProjection, "projectionMatrix"), toMat4Values(rasterView, "viewMatrix"));
    if (matricesMatchAtFloatPrecision(product, raster)) {
      view = rasterView;
      projection = rasterProjection;
    }
  }
  if ((view === undefined) !== (projection === undefined) || (raster && (!view || !projection))) {
    throw new RenderDeviceError("Depth preview requires both camera view and projection matrices", "DEPTH_PREVIEW_CAMERA_UNSUPPORTED", { label: item.label });
  }
  const viewMatrix = toMat4Uniform(view ?? identityMatrix(), "cameraViewMatrix", item.label);
  const projectionMatrix = toMat4Uniform(projection ?? identityMatrix(), "projectionMatrix", item.label);
  const modelMatrix = toMat4Uniform(item.modelMatrix ?? identityMatrix(), "modelMatrix", item.label);
  const affine = (matrix: Float32Array) => matrix.every(Number.isFinite)
    && matrix[3] === 0 && matrix[7] === 0 && matrix[11] === 0 && matrix[15] === 1;
  if (!affine(viewMatrix) || !affine(modelMatrix) || !projectionMatrix.every(Number.isFinite)) {
    throw new RenderDeviceError("Depth preview requires finite affine model and view matrices", "DEPTH_PREVIEW_CAMERA_UNSUPPORTED", { label: item.label });
  }
  if (raster) {
    const product = multiplyMat4(Array.from(projectionMatrix) as Mat4, Array.from(viewMatrix) as Mat4);
    if (!matricesMatchAtFloatPrecision(product, raster)) {
      throw new RenderDeviceError("Depth preview matrices disagree with the raster camera", "DEPTH_PREVIEW_CAMERA_UNSUPPORTED", { label: item.label });
    }
  }
  uniforms.set("u_modelMatrix", modelMatrix);
  uniforms.set("u_viewMatrix", viewMatrix);
  uniforms.set("u_projectionMatrix", projectionMatrix);
  uniforms.set("u_a3dClipRange", clipRange);
  uniforms.set("u_depthPreviewNear", material.getParameter("u_depthPreviewNear")!);
  uniforms.set("u_depthPreviewSpan", material.getParameter("u_depthPreviewSpan")!);
}

/** Check specialized paths before any forward or shadow work for a clipped item. */
export function assertForwardClippingSupported(
  item: RenderItem,
  clipping: ClippingBinding,
  options: { readonly flags?: QrFlags; readonly cameraViewMatrix?: Float32Array | readonly number[]; readonly shaderLibrary?: ShaderLibrary } = {}
): void {
  if (clipping.groups.length === 0) return;
  const material = item.material;
  const base = material ? getBaseMaterial(material) : undefined;
  if (base?.shaderKey === DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME) {
    const geometryMatrix = item.geometryMatrix && toMat4Values(item.geometryMatrix, "geometryMatrix", item.label);
    if (!(base instanceof ScreenSpaceLineMaterial) || base.shaderVariant !== undefined || !options.shaderLibrary
      || !certifiedDefaultScreenLineSource(options.shaderLibrary) || item.instanceTransforms !== undefined
      || (item.instanceCount !== undefined && item.instanceCount !== 1) || hasInstanceVertexStreams(item.geometry)
      || item.skinning || item.morphTargets || item.morphWeights
      || (geometryMatrix && geometryMatrix.some((value, index) => value !== identityMatrix()[index]))) {
      throw new RenderDeviceError("Clipped screen-space lines require an authenticated non-instanced shader source", "FORWARD_CLIPPING_SPECIALIZED_GEOMETRY_UNSUPPORTED", { material: base.name });
    }
  }
  if (material?.getParameter("u_spriteMode") === 1) {
    if (clipping.backend === "webgpu" || !options.flags || !qrCoreGeneratorOn(options.flags) || !options.flags.on("A3D_PARITY_LINES")
      || item.instanceTransforms !== undefined || (item.instanceCount !== undefined && item.instanceCount !== 1)
      || hasInstanceVertexStreams(item.geometry)) {
      throw new RenderDeviceError("Clipped sprites require the generated WebGL billboard path without instancing", "FORWARD_CLIPPING_SPRITE_UNSUPPORTED", { material: base?.name });
    }
    if (item.geometryMatrix && toMat4Values(item.geometryMatrix, "geometryMatrix", item.label).some((value, index) => value !== identityMatrix()[index])) {
      throw new RenderDeviceError("Clipped sprites do not apply a geometry transform", "FORWARD_CLIPPING_SPRITE_UNSUPPORTED", { material: base?.name });
    }
    if (!spriteClipInverse(options.cameraViewMatrix ?? identityMatrix())
      || (clipping.groups.some((group) => group.space === "local") && !spriteClipInverse(item.modelMatrix ?? identityMatrix()))) {
      throw new RenderDeviceError("Clipped sprites require finite, affine and invertible view and local transforms", "FORWARD_CLIPPING_SPRITE_TRANSFORM", { label: item.label });
    }
  }
  if ((item as RenderItem & { readonly multiDraw?: unknown }).multiDraw !== undefined) {
    throw new RenderDeviceError("Clipping is unavailable for packed multi-draw geometry", "FORWARD_CLIPPING_BATCH_UNSUPPORTED", { label: item.label });
  }
  if (clipping.backend === "webgpu" && base instanceof UnlitMaterial && item.geometry.topology === "points") {
    throw new RenderDeviceError("Generated WebGPU points require the point-quad path", "NATIVE_UNLIT_POINTS_UNSUPPORTED", { material: base.name });
  }
  if (base instanceof PortableShaderMaterial && !PortableShaderMaterial.hasGraphClippingContract(base)) {
    throw new RenderDeviceError("Portable and custom shaders do not yet provide forward clipping", "FORWARD_CLIPPING_PROGRAM_UNSUPPORTED", { material: base.name });
  }
}

function spriteClipInverse(value: Float32Array | readonly number[]): Float32Array | undefined {
  try {
    const matrix = Array.from(new Float32Array(toMat4Values(value, "spriteClipTransform"))) as Mat4;
    if (!isFiniteArrayLike(matrix) || matrix[3] !== 0 || matrix[7] !== 0 || matrix[11] !== 0 || matrix[15] !== 1) return undefined;
    const inverse = new Float32Array(invertMat4(matrix));
    return isFiniteArrayLike(inverse) ? inverse : undefined;
  } catch { return undefined; }
}

function spriteCameraMatchesRaster(camera: { readonly view: Float32Array; readonly projection: Float32Array; readonly viewProjection: Float32Array } | undefined): boolean {
  if (!camera) return false;
  const product = multiplyMat4(Array.from(camera.projection) as Mat4, Array.from(camera.view) as Mat4);
  return matricesMatchAtFloatPrecision(product, camera.viewProjection);
}

function matricesMatchAtFloatPrecision(left: ArrayLike<number>, right: ArrayLike<number>): boolean {
  if (left.length !== 16 || right.length !== 16) return false;
  return Array.from(left).every((value, index) => {
    const actual = Math.fround(value), expected = Math.fround(right[index]!);
    return Number.isFinite(actual) && Number.isFinite(expected)
      && Math.abs(actual - expected) <= 1e-5 * Math.max(1, Math.abs(actual), Math.abs(expected));
  });
}

/** Use the actual raster camera when all three frame matrices agree. Custom
 * standalone cameras retain their existing bindings if no such proof exists. */
function bindClippedLineRasterCamera(options: ForwardPassOptions, uniforms: Map<string, UniformValue>): void {
  const view = options.cameraViewMatrix, projection = options.auraFrameCamera?.projectionMatrix, raster = options.cameraViewProjectionMatrix;
  if (!view || !projection || !raster) return;
  try {
    const viewMatrix = toMat4Uniform(view, "cameraViewMatrix");
    const projectionMatrix = toMat4Uniform(projection, "auraFrameCamera.projectionMatrix");
    const rasterMatrix = toMat4Uniform(raster, "cameraViewProjectionMatrix");
    const product = multiplyMat4(Array.from(projectionMatrix) as Mat4, Array.from(viewMatrix) as Mat4);
    if (!matricesMatchAtFloatPrecision(product, rasterMatrix)) return;
    uniforms.set("u_viewMatrix", viewMatrix);
    uniforms.set("u_projectionMatrix", projectionMatrix);
  } catch {
    // The final line-transform validation retains the existing explicit error.
  }
}

/** Invert the exact transform consumed by the selected line shader after hooks. */
function bindClippedLineInverse(uniforms: Map<string, UniformValue>, shader: RenderShaderProgram, item: RenderItem): void {
  const matrix = (name: string): Mat4 => {
    const value = uniforms.get(name);
    if (!(value instanceof Float32Array) && !Array.isArray(value)) {
      throw new RenderDeviceError("Clipped screen-space lines require bound transforms", "FORWARD_CLIPPING_LINE_TRANSFORM", { label: item.label, name });
    }
    return toMat4Values(value, name, item.label);
  };
  try {
    const model = matrix("u_modelMatrix");
    if (model[3] !== 0 || model[7] !== 0 || model[11] !== 0 || model[15] !== 1) throw new Error("non-affine model");
    const worldUnits = uniforms.get("u_lineWorldUnits");
    if (typeof worldUnits !== "number" || !Number.isFinite(worldUnits)) throw new Error("invalid line width mode");
    const transform = worldUnits > 0.5
      ? multiplyMat4(multiplyMat4(matrix("u_projectionMatrix"), matrix("u_viewMatrix")), model)
      : matrix("u_modelViewProjection");
    if (worldUnits > 0.5) {
      // The built-in line shader uses MVP for near-plane trimming and the
      // separate projection/view/model uniforms for world-width expansion.
      // Both operations must describe the same raster camera.
      const mvp = matrix("u_modelViewProjection");
      if (!matricesMatchAtFloatPrecision(transform, mvp)) throw new RenderDeviceError("World-width clipped lines require matching raster transforms", "FORWARD_CLIPPING_LINE_CAMERA_MISMATCH", { label: item.label });
    }
    const inverse = new Float32Array(invertMat4(Array.from(new Float32Array(transform)) as Mat4));
    if (!isFiniteArrayLike(inverse) || !shader.reflection.uniforms.has(LINE_CLIP_INVERSE_TRANSFORM)) throw new Error("invalid inverse or missing uniform");
    uniforms.set(LINE_CLIP_INVERSE_TRANSFORM, inverse);
  } catch (error) {
    if (error instanceof RenderDeviceError && error.code === "FORWARD_CLIPPING_LINE_CAMERA_MISMATCH") throw error;
    throw new RenderDeviceError("Clipped screen-space lines require a finite invertible bound transform", "FORWARD_CLIPPING_LINE_TRANSFORM", { label: item.label });
  }
}

/** Local-probe collection may install a legacy dominant-cube override. A
 * generated blend instead needs the original scene/item environment. */
function globalEnvironmentItem(item: RenderItem, probes: NonNullable<ReturnType<typeof prd02ItemProbeBindings>>): RenderItem {
  return { ...item, environmentCube: probes.originalEnvironmentCube, environmentCubeMip: probes.originalEnvironmentCubeMip };
}

/** Native unlit pipelines are keyed by the original geometry topology. */
export function nativeUnlitPrimitiveForGeometry(
  geometry: Pick<Geometry, "topology">,
  device: Pick<RenderDevice, "kind">,
  lighting: ProgramFeatures["lighting"]
): Geometry["topology"] | undefined {
  return device.kind === "webgpu" && lighting === "unlit" ? geometry.topology : undefined;
}

/** Physical color selection is geometry-specific even when a material is shared. */
/**
 * A selected `prd06.deform` skin segment draws from the bone texture with the geometry's joint input types. ForwardPass
 * applies this to every generated draw record; the renderer warmup applies it too so warmed keys match draw keys.
 */
export function generatedSkinningForGeometry<T extends Pick<ProgramFeatures, "features" | "skinning">>(record: T, geometry: Geometry, materialName: string): T {
  const deform = record.features["prd06.deform"];
  const skin = typeof deform === "string" ? /(?:^|\|)skin([48])(?:\||$)/.exec(deform) : null;
  if (!skin) return record;
  const influences = Number(skin[1]) as 4 | 8;
  const attributes = geometry.vertexBuffer.format.attributes;
  const kind = (semantic: "joints" | "joints1"): "float" | "uint" | "sint" => {
    const attribute = attributes.find((candidate) => candidate.semantic === semantic);
    return !attribute?.integer ? "float" : attribute.type.startsWith("uint") ? "uint" : "sint";
  };
  if (attributes.some((attribute) => (attribute.semantic === "weights" || (influences === 8 && attribute.semantic === "weights1")) && attribute.integer)) {
    throw new RenderDeviceError("Generated skinning weights require float or normalized inputs", "GENERATED_SKINNING_WEIGHT_INPUT_UNSUPPORTED", { material: materialName });
  }
  return { ...record, skinning: { influences, palette: "texture" }, features: { ...record.features,
    "prd06.joint0Type": kind("joints"), ...(influences === 8 ? { "prd06.joint1Type": kind("joints1") } : {}) } };
}

export function physicalVertexColorsForGeometry(geometry: Geometry, device: RenderDevice): boolean {
  const color = geometry.vertexBuffer.format.attributes.find((attribute) => attribute.semantic === "color" || attribute.shaderName === "a_color");
  if (!color) return false;
  if (color.components !== 4 || color.shaderLocation !== 4 || color.integer
    || (device.kind === "webgpu" && color.type !== "float32" && !color.normalized)) {
    throw new RenderDeviceError("Physical vertex colors require compatible four-component inputs at location 4", "PHYSICAL_VERTEX_COLOR_FORMAT_UNSUPPORTED", {});
  }
  return true;
}

function hasLiveTransmission(material: Material | MaterialInstance): boolean {
  const factor = material.getParameter("u_transmissionFactor");
  if (factor !== undefined) return typeof factor === "number" && Number.isFinite(factor) && factor > 0;
  const name = "u_transmissionTexture", map = material.getParameter(name);
  return isTextureBinding(map) && !!map.texture && !map.texture.disposed && material.getParameter(`${name}Enabled`) !== 0;
}

function hasLiveDiffuseTransmission(material: Material | MaterialInstance): boolean {
  const factor = material.getParameter("u_diffuseTransmissionFactor");
  if (typeof factor === "number" && Number.isFinite(factor) && factor > 0) return true;
  for (const name of ["u_diffuseTransmissionTexture", "u_diffuseTransmissionColorTexture"] as const) {
    const map = material.getParameter(name);
    if (isTextureBinding(map) && map.texture && !map.texture.disposed && material.getParameter(`${name}Enabled`) !== 0) return true;
  }
  return false;
}

const GRAPH_LOCAL_PROBE_UNIFORMS = ["u_prd02ProbeCubeA", "u_prd02ProbeCubeB", "u_prd02ProbeCenterA", "u_prd02ProbeCenterB",
  "u_prd02ProbeOriginA", "u_prd02ProbeOriginB", "u_prd02ProbeHalfA", "u_prd02ProbeHalfB", "u_prd02ProbeWeights"] as const;
const GRAPH_IRRADIANCE_VOLUME_UNIFORMS = ["u_prd02IrradianceR", "u_prd02IrradianceG", "u_prd02IrradianceB",
  "u_prd02IrradianceMin", "u_prd02IrradianceMax", "u_prd02IrradianceGrid"] as const;

/** Resolve the same original per-item/scene cube used by the generated IBL
 * path, rather than the legacy dominant-local-probe override. */
function graphGlobalEnvironmentCube(environment: EnvironmentLightingOptions | undefined, item: RenderItem): {
  readonly binding: TextureBinding;
  readonly info: readonly [number, number, number, number];
  readonly encoding: number;
  readonly diffuseIntensity: number;
} | null {
  const env = environment ? withItemEnvironmentCube(environment, item) : undefined;
  const authored = item.environmentCube ?? env?.environmentCubeMapTexture;
  const probe = env?.environmentProbe;
  let binding: TextureBinding;
  let fromProbe = false;
  if (authored?.texture || authored?.required) {
    validateEnvironmentTextureBinding("Graph global environment cube", authored, "cube", item);
    binding = authored;
  } else if (probe) {
    fromProbe = true;
    binding = new TextureBinding({
      name: "u_graphGlobalEnvCube", texture: probe.specularCube,
      sampler: Sampler.trilinear({ wrap: "clamp" }), required: true, expectedDimension: "cube"
    });
    validateEnvironmentTextureBinding("Graph global environment probe", binding, "cube", item);
  } else {
    return null;
  }
  const intensity = env?.environmentMapSpecularIntensity ?? env?.environmentMapIntensity ?? 1;
  const diffuseIntensity = env?.environmentMapIntensity ?? 1;
  const mipCount = item.environmentCubeMip ?? env?.environmentMapMipCount
    ?? (fromProbe ? probe!.mipCount : Math.max(1, binding.texture?.cubeFaces[0]?.mipLevels.length ?? 1));
  const rotation = env?.environmentMapRotation ?? 0;
  const encoding = fromProbe ? "linear" : env?.environmentMapEncoding ?? (binding.texture?.colorSpace === "srgb" ? "srgb" : "linear");
  if (!Number.isFinite(intensity) || !Number.isFinite(Math.fround(intensity)) || intensity < 0
    || !Number.isFinite(diffuseIntensity) || !Number.isFinite(Math.fround(diffuseIntensity)) || diffuseIntensity < 0
    || !Number.isSafeInteger(mipCount) || mipCount < 1
    || !Number.isFinite(rotation) || !Number.isFinite(Math.fround(rotation))
    || (encoding !== "srgb" && encoding !== "rgbe" && encoding !== "linear")) {
    throw new RenderDeviceError("Graph global environment cube options are invalid", "ENVIRONMENT_LIGHTING_CONTRACT", { label: item.label });
  }
  return {
    binding: new TextureBinding({ name: "u_graphGlobalEnvCube", texture: binding.texture, sampler: binding.sampler,
      required: true, ready: binding.ready, expectedColorSpace: binding.expectedColorSpace, expectedDimension: "cube" }),
    info: [1, intensity, mipCount - 1, rotation],
    encoding: encoding === "rgbe" ? 1 : encoding === "linear" ? 2 : 0,
    diffuseIntensity
  };
}

function validateGraphEnvironmentUniforms(shader: RenderShaderProgram, names: readonly string[], material: string): void {
  if (names.some((name) => !shader.reflection.uniforms.has(name))) {
    throw new RenderDeviceError("Graph shader lacks selected environment bindings", "GRAPH_ENVIRONMENT_BINDING_UNSUPPORTED", { material, names });
  }
}

function applyGraphEnvironmentShIntensity(environment: EnvironmentLightingOptions | undefined, uniforms: Map<string, UniformValue>, item: RenderItem): void {
  if (uniforms.get("u_a3dEnvShEnabled") !== 1) return;
  const sh = uniforms.get("u_a3dEnvSh");
  const intensity = environment?.environmentMapIntensity ?? 1;
  if (!(sh instanceof Float32Array) || !Number.isFinite(intensity) || intensity < 0) {
    throw new RenderDeviceError("Graph environment irradiance options are invalid", "ENVIRONMENT_LIGHTING_CONTRACT", { label: item.label });
  }
  const scaled = Float32Array.from(sh, (coefficient) => coefficient * intensity);
  if (!scaled.every(Number.isFinite)) {
    throw new RenderDeviceError("Graph environment irradiance exceeds GPU precision", "ENVIRONMENT_LIGHTING_CONTRACT", { label: item.label });
  }
  uniforms.set("u_a3dEnvSh", scaled);
}

function validateGraphIrradianceBindings(uniforms: Map<string, UniformValue>, material: string): void {
  for (const name of GRAPH_IRRADIANCE_VOLUME_UNIFORMS.slice(0, 3)) {
    const value = uniforms.get(name);
    if (!isTextureBinding(value) || !value.texture || value.texture.dimension !== "2d-array" || value.texture.format !== "rgba16f" || !value.validate().ok) {
      throw new RenderDeviceError("Graph irradiance volume texture is unavailable", "GRAPH_IRRADIANCE_VOLUME_BINDING_UNAVAILABLE", { material, name });
    }
  }
  const vectors = GRAPH_IRRADIANCE_VOLUME_UNIFORMS.slice(3).map((name) => uniforms.get(name));
  if (vectors.some((value) => !(value instanceof Float32Array) || value.length !== 4 || !value.every(Number.isFinite))) {
    throw new RenderDeviceError("Graph irradiance volume parameters are unavailable", "GRAPH_IRRADIANCE_VOLUME_BINDING_UNAVAILABLE", { material });
  }
  const [minimum, maximum, grid] = vectors as Float32Array[];
  if (grid![3]! < 0 || [0, 1, 2].some((axis) => maximum![axis]! <= minimum![axis]! || !Number.isInteger(grid![axis]!) || grid![axis]! < 1)) {
    throw new RenderDeviceError("Graph irradiance volume parameters are invalid", "GRAPH_IRRADIANCE_VOLUME_BINDING_UNAVAILABLE", { material });
  }
}

/** Portable native layouts require both cube views even when one weight is 0. */
function ensureGraphProbeCubeBindings(uniforms: Map<string, UniformValue>, material: string): void {
  for (const name of GRAPH_LOCAL_PROBE_UNIFORMS.slice(2, 8)) {
    const value = uniforms.get(name);
    if (!(value instanceof Float32Array) || value.length !== 4 || !value.every(Number.isFinite)) {
      throw new RenderDeviceError("Graph reflection probe parameters are unavailable", "GRAPH_PROBE_BINDING_UNAVAILABLE", { material, name });
    }
  }
  const weights = uniforms.get("u_prd02ProbeWeights");
  if (!(weights instanceof Float32Array) || weights.length < 4 || !Array.from(weights).every(Number.isFinite)
    || weights[0]! < 0 || weights[1]! < 0) {
    throw new RenderDeviceError("Graph reflection probe weights are invalid", "GRAPH_PROBE_BINDING_UNAVAILABLE", { material });
  }
  const names = ["u_prd02ProbeCubeA", "u_prd02ProbeCubeB"] as const;
  const cubes = names.map((name) => {
    const value = uniforms.get(name);
    return isTextureBinding(value) && value.texture && value.texture.dimension === "cube" && value.validate().ok ? value : null;
  });
  if (names.some((_, index) => weights[index]! > 0 && !cubes[index])) {
    throw new RenderDeviceError("Graph reflection probe cube is unavailable", "GRAPH_PROBE_BINDING_UNAVAILABLE", { material });
  }
  const fallback = cubes[0] ?? cubes[1];
  if (!fallback) throw new RenderDeviceError("Graph reflection probe cubes are unavailable", "GRAPH_PROBE_BINDING_UNAVAILABLE", { material });
  for (let index = 0; index < names.length; index += 1) {
    if (!cubes[index]) uniforms.set(names[index]!, new TextureBinding({
      name: names[index]!, texture: fallback.texture, sampler: fallback.sampler, required: true, expectedDimension: "cube"
    }));
  }
}

function requiresGeneratedEffectsProgram(features: ProgramFeatures): boolean {
  return features.features[ALPHA_HASH] === true || features.features[SOURCE_PREMULTIPLIED] === true
    || features.features[OUTPUT_PREMULTIPLIED] === true || features.features[MATERIAL_OUTPUT] !== undefined
    || features.extensions.length > 0 || features.shadows.contact || features.lights.rect > 0 || features.features[PROGRAM_CLIPPING_FEATURE] === true
    || features.features[LEGACY_POINT_SHADOW_FEATURE] === true || features.features[LEGACY_SPOT_SHADOW_FEATURE] === true
    || features.features[PRD02_LOCAL_PROBE_FEATURE] === true || features.features[PRD02_IRRADIANCE_VOLUME_FEATURE] === true
    || features.features[NATIVE_PROBE_GRID_FEATURE] === true || features.features[NATIVE_VOXEL_INDIRECT_FEATURE] === true || features.features[NATIVE_DDGI_FEATURE] === true || features.features[VOXEL_REFLECTIONS_FEATURE] === true
    || features.features[NATIVE_BAKED_LIGHTMAP_FEATURE] !== undefined;
}

/** Both packed and clustered light data retain input order for their active
 * paths, so the producer's actual light identity selects exactly one entry. */
const AREA_LIGHT_TEXTURE_SAMPLER = Sampler.trilinear({ wrap: "clamp" });
const ABSENT_AREA_LIGHT_TEXTURE = new TextureBinding({ name: AREA_LIGHT_TEXTURE_UNIFORM, required: false });
const areaLightTextureBindings = new WeakMap<Texture, TextureBinding>();

/** The frame's one textured area light's emission texture (`resolveAreaLightTextures` kept at most one). */
function areaLightTextureBinding(lights: readonly CollectedLight[]): TextureBinding {
  const bound = boundAreaLightTexture(lights);
  if (!bound) return ABSENT_AREA_LIGHT_TEXTURE;
  let binding = areaLightTextureBindings.get(bound.texture);
  if (!binding) {
    binding = new TextureBinding({ name: AREA_LIGHT_TEXTURE_UNIFORM, texture: bound.texture, sampler: AREA_LIGHT_TEXTURE_SAMPLER, required: true, expectedDimension: "2d" });
    areaLightTextureBindings.set(bound.texture, binding);
  }
  return binding;
}

/**
 * Forward light index of the first marched light this receiver shades (-1: the draw takes no mask). Every light whose
 * scene identity is in the published mask (`ContactShadowMaskFrame.sourceLights`: shadow-casting directional, spot
 * and point lights) is matched by identity, so local-atlas copies of a caster (whose forward `castsShadow` is false)
 * still match. A light listed twice in the forward list is ambiguous and throws.
 */
function contactShadowLightIndex(scope: ContactShadowMaskScope | undefined, item: RenderItem, lights: readonly CollectedLight[]): number {
  const slots = contactShadowLightSlotTable(scope, item, lights);
  if (!slots) return -1;
  for (let index = 0; index < slots.length; index += 1) if (slots[index]! > 0) return index;
  return -1;
}

const contactSlotTables = new WeakMap<object, WeakMap<readonly CollectedLight[], Float32Array | null>>();

/**
 * `u_contactShadowLightSlots`: for forward light index `i` (0..63), mask slot + 1 of that light, or 0 when the light is
 * not marched. Null when the receiver takes no mask. Cached per published mask frame and light list.
 */
function contactShadowLightSlotTable(scope: ContactShadowMaskScope | undefined, item: RenderItem, lights: readonly CollectedLight[]): Float32Array | null {
  if (item.receiveShadow === false) return null;
  const mask = resolveContactShadowMask(scope);
  if (!mask) return null;
  // A receiver whose own depth state differs from the camera depth the mask was built from cannot take the mask: outside
  // strict mode it simply does not receive (and was left out of the mask depth), instead of failing the frame.
  if (item.material && scope?.frame?.flags && !scope.frame.flags.on("A3D_QR_STRICT") && !contactReceiverCompatible(getBaseMaterial(item.material), scope)) return null;
  let byLights = contactSlotTables.get(mask);
  if (!byLights) contactSlotTables.set(mask, byLights = new WeakMap());
  const cached = byLights.get(lights);
  if (cached !== undefined) return cached;
  const sources = contactShadowMaskLights(mask);
  const table = new Float32Array(MAX_CONTACT_SHADOW_LIGHT_INDICES);
  const seen = new Set<object>();
  let any = false;
  for (let index = 0; index < lights.length; index += 1) {
    const light = lights[index]!;
    if (light.kind === "rect-area") continue;
    const slot = sources.indexOf(light.source);
    if (slot < 0) continue;
    if (seen.has(light.source)) throw new RenderDeviceError("Contact shadow light identity is ambiguous", "CONTACT_SHADOW_LIGHT_AMBIGUOUS", {});
    seen.add(light.source);
    // Cluster tiles retain at most the first 64 candidates in input order, and the slot table spans the same 64
    // indices. A directional appears in every tile, so an earlier index is guaranteed to survive; beyond that point
    // it may disappear in some tiles. Do not silently count or bind a contact receiver whose source can be dropped.
    if (index >= MAX_LIGHTS_PER_CLUSTER) {
      throw new RenderDeviceError("The contact shadow light exceeds the clustered light capacity", "CONTACT_SHADOW_LIGHT_CAPACITY_EXCEEDED", { index });
    }
    table[index] = slot + 1;
    any = true;
  }
  const result = any ? table : null;
  byLights.set(lights, result);
  return result;
}

const MAX_CONTACT_SHADOW_LIGHT_INDICES = 64;

/** The mask is computed from a single camera-depth surface per pixel. These
 * receiver states can select a different surface or coverage than its depth
 * prepass, so accepting them would apply another object's shadow. */
function contactReceiverCompatible(material: Material, scope: ContactShadowMaskScope | undefined): boolean {
  const state = material.renderState;
  const frameDepth = scope?.frame?.camera?.depth;
  const depthCompare = frameDepth?.mode === "reversed" ? "greater-equal" : "less-equal";
  if (blendStateIsTransparent(state) || !state.depthTest || !state.depthWrite
    || remapDepthCompare(state.depthCompareV2 ?? state.depthCompare, frameDepth) !== depthCompare
    || state.alphaToCoverage === true || state.polygonOffset != null || state.stencil != null || state.scissor != null
    || renderStateHasExtendedCommandFields(state)) return false;
  if (material instanceof PortableShaderMaterial && material.graphMaterial
    && (!material.graphSourcesPristine || material.graphDisplaced || typeof (material as Material & { readonly customDepthShaderKey?: unknown }).customDepthShaderKey === "string")) return false;
  return true;
}

function validateContactShadowReceiver(material: Material, index: number, scope: ContactShadowMaskScope | undefined): void {
  if (index < 0) return;
  const state = material.renderState;
  // Receiver states are authored in standard-depth terms and remapped for a
  // reversed frame exactly like the camera depth prepass.
  const frameDepth = scope?.frame?.camera?.depth;
  const depthCompare = frameDepth?.mode === "reversed" ? "greater-equal" : "less-equal";
  if (blendStateIsTransparent(state) || !state.depthTest || !state.depthWrite
    || remapDepthCompare(state.depthCompareV2 ?? state.depthCompare, frameDepth) !== depthCompare
    || state.alphaToCoverage === true || state.polygonOffset != null || state.stencil != null || state.scissor != null
    || renderStateHasExtendedCommandFields(state)) {
    throw new RenderDeviceError("Contact shadows require an opaque receiver matching the camera depth prepass", "CONTACT_SHADOW_RECEIVER_DEPTH_UNSUPPORTED", { material: material.name });
  }
  if (material instanceof PortableShaderMaterial && material.graphMaterial && !material.graphSourcesPristine) {
    throw new RenderDeviceError("Reloaded graph sources require a rebuilt contact depth contract", "GRAPH_CONTACT_SHADOW_SOURCE_UNSUPPORTED", { material: material.name });
  }
  if (material instanceof PortableShaderMaterial && material.graphMaterial
    && (material.graphDisplaced || typeof (material as Material & { readonly customDepthShaderKey?: unknown }).customDepthShaderKey === "string")) {
    throw new RenderDeviceError("Displaced graph contact receivers require a matching camera depth prepass", "GRAPH_CONTACT_SHADOW_DEPTH_UNSUPPORTED", { material: material.name });
  }
}

/** Legacy programs that include `contact_shadow_mask` and apply it per light under `A3D_CONTACT_MASK_LIGHTS`. */
const LEGACY_CONTACT_SHADERS = new Set([
  "aura3d/pbr-direct", "aura3d/instanced-pbr", "aura3d/skinned-lit", "aura3d/skinned-lit-8", "aura3d/pbr-textured", "aura3d/pbr-normal-map"
]);

const LEGACY_PBR_DETAIL_SHADERS = new Set([
  "aura3d/pbr-direct", "aura3d/instanced-pbr", "aura3d/skinned-lit", "aura3d/skinned-lit-8", "aura3d/pbr-textured"
]);

const GRAPH_EMPTY_LOCAL_SHADOW_ATLAS = new TextureBinding({ name: "u_localShadowAtlas", required: false,
  sampler: new Sampler({ minFilter: "nearest", magFilter: "nearest" }), expectedDimension: "2d" });

const GRAPH_EMPTY_CASCADE_TEXTURES = Array.from({ length: 4 }, (_, index) => new TextureBinding({
  name: `u_graphCascadeTexture${index}`, required: false,
  sampler: new Sampler({ minFilter: "nearest", magFilter: "nearest" }), expectedDimension: "2d"
}));

interface GeneratedCascadeUniformsPacket {
  /** One binding per cascade texture: one per cascade up to four, one per level pair when packed. */
  readonly textures: readonly TextureBinding[];
  /** 5..8 cascades: levels 4..7 (`u_csm*2`). */
  readonly packed?: { readonly far: Float32Array; readonly start: Float32Array; readonly normal: Float32Array; readonly radius: Float32Array; readonly matrices: Float32Array };
  readonly depth: readonly [number, number, number, number];
  readonly matrix0: Float32Array;
  readonly far: Float32Array;
  readonly start: Float32Array;
  readonly normal: Float32Array;
  readonly radius: Float32Array;
  readonly matrices: Float32Array;
}

const CSM_MAP_UNIFORM_NAMES = ["u_shadowMapTexture", "u_csmMap1", "u_csmMap2", "u_csmMap3"] as const;

/** Most sun cascades a forward program samples: eight `shadows.vsm` levels packed two per texture. */
export const MAX_FORWARD_SHADOW_CASCADES = 8;

/**
 * 5..8 cascades are a packed clipmap: cascade `i` is half `i & 1` of texture `i >> 1`. Every cascade must say so and
 * each pair must share one texture; anything else would sample the wrong level.
 */
function assertPackedCascades(cascades: readonly ForwardShadowCascadeOptions[], code: string, label: string | undefined): void {
  if (cascades.length <= 4) return;
  for (let index = 0; index < cascades.length; index += 1) {
    const map = cascades[index]!.shadowMap;
    const pair = cascades[index & ~1]!.shadowMap;
    if (map.packedHalf !== (index & 1) || map.texture.texture !== pair.texture.texture) {
      throw new RenderDeviceError("Five to eight cascades must pack two levels per texture", code, { index, label });
    }
  }
}

/** Directional filters share one kernel and differ in their light-space conversions. */
function buildGeneratedCascadeUniformsPacket(options: ForwardPassOptions, item: RenderItem): GeneratedCascadeUniformsPacket {
  const cascades = options.shadowMap?.cascades;
  if (!cascades || cascades.length < 2 || cascades.length > MAX_FORWARD_SHADOW_CASCADES)
    throw new RenderDeviceError("Missing directional cascade maps", "SHADOW_CASCADE_BINDING_INVALID");
  assertPackedCascades(cascades, "SHADOW_CASCADE_BINDING_INVALID", item.label);
  const lanes = cascades.length > 4 ? 8 : 4;
  const far = new Float32Array(lanes), start = new Float32Array(lanes), normal = new Float32Array(lanes);
  const radius = new Float32Array(lanes), matrices = new Float32Array(lanes * 16);
  const textures: TextureBinding[] = [];
  for (let index = 0; index < cascades.length; index += 1) {
    const split = cascades[index]!;
    const map = split.shadowMap;
    far[index] = split.far;
    start[index] = split.blendStart ?? split.far;
    normal[index] = map.normalBias ?? 0;
    radius[index] = map.pcss?.radiusPerDepth ?? 0;
    matrices.set(toMat4Uniform(map.lightMatrix, "cascade.lightMatrix", item.label), index * 16);
    if (lanes === 4 || (index & 1) === 0) textures.push(map.texture);
  }
  const view = options.customFrameCamera?.viewMatrix ?? options.cameraViewMatrix;
  const depth: readonly [number, number, number, number] = view && view.length === 16 && isFiniteArrayLike(view)
    ? [-view[2]!, -view[6]!, -view[10]!, -view[14]!] : [0, 0, 0, options.cameraPosition ? 0 : -1];
  if (lanes === 4) return { textures, depth, matrix0: matrices.subarray(0, 16), far, start, normal, radius, matrices };
  return {
    textures, depth, matrix0: matrices.subarray(0, 16),
    far: far.subarray(0, 4), start: start.subarray(0, 4), normal: normal.subarray(0, 4), radius: radius.subarray(0, 4), matrices: matrices.subarray(0, 64),
    packed: { far: far.subarray(4), start: start.subarray(4), normal: normal.subarray(4), radius: radius.subarray(4), matrices: matrices.subarray(64) }
  };
}

function applyGeneratedCascadeUniformsPacket(packet: GeneratedCascadeUniformsPacket, uniforms: Map<string, UniformValue>): void {
  for (let index = 0; index < packet.textures.length; index += 1) {
    uniforms.set(CSM_MAP_UNIFORM_NAMES[index]!, packet.textures[index]!);
  }
  uniforms.set("u_csmDepth", packet.depth);
  uniforms.set("u_shadowMapMatrix", packet.matrix0);
  uniforms.set("u_csmFar", packet.far);
  uniforms.set("u_csmStart", packet.start);
  uniforms.set("u_csmNormal", packet.normal);
  uniforms.set("u_csmRadius", packet.radius);
  uniforms.set("u_csmMatrices", packet.matrices);
  if (packet.packed) {
    uniforms.set("u_csmFar2", packet.packed.far);
    uniforms.set("u_csmStart2", packet.packed.start);
    uniforms.set("u_csmNormal2", packet.packed.normal);
    uniforms.set("u_csmRadius2", packet.packed.radius);
    uniforms.set("u_csmMatrices2", packet.packed.matrices);
  }
}

/** Per-fragment graph cascade packet. Every map retains its own filter and
 * bias, and disabled receivers get zero cascades and safe fallback textures. */
function applyGraphCascadeUniforms(options: ForwardPassOptions, item: RenderItem, device: RenderDevice, shader: RenderShaderProgram, uniforms: Map<string, UniformValue>): void {
  if (!shader.reflection.uniforms.has("u_graphCascadeCount")) return;
  const cascades = item.receiveShadow === false ? [] : options.shadowMap?.cascades ?? [];
  if (cascades.length > MAX_FORWARD_SHADOW_CASCADES) throw new RenderDeviceError("Graph shadow receivers support at most eight cascades", "GRAPH_CASCADE_CONTRACT", { count: cascades.length });
  assertPackedCascades(cascades, "GRAPH_CASCADE_CONTRACT", item.label);
  // A packed clipmap (5..8 levels) shares one PCF kernel (u_graphCascadeSamples[32]); its levels come from one sun config.
  const packed = cascades.length > 4;
  const capacity = Math.max(1, cascades.length);
  const splits = new Float32Array(packed ? 8 : 4), matrices = new Float32Array(capacity * 16), params = new Float32Array(capacity * 4);
  const pcss = new Float32Array(capacity * 4);
  const texels = new Float32Array(capacity * 4), samples = new Float32Array((packed ? 1 : capacity) * MAX_FORWARD_SHADOW_PCF_SAMPLES * 4);
  let previousFar = 0;
  let sharedKernel: Float32Array | undefined;
  for (let index = 0; index < capacity; index += 1) {
    const cascade = cascades[index];
    if (!cascade) {
      uniforms.set(`u_graphCascadeTexture${index}`, GRAPH_EMPTY_CASCADE_TEXTURES[index]!);
      continue;
    }
    const map = cascade.shadowMap;
    const texture = map.texture;
    const strength = map.strength ?? prd02ShadowStrengthDefault();
    const bias = map.bias ?? 0.001, slopeBias = map.slopeBias ?? 1, normalBias = map.normalBias ?? 0;
    const texel = map.texelSize ?? [1 / Math.max(1, texture.texture?.width ?? 1), 1 / Math.max(1, texture.texture?.height ?? 1)];
    if (!Number.isFinite(cascade.near) || !Number.isFinite(cascade.far) || cascade.near < 0 || cascade.far <= cascade.near
      || (index > 0 && cascade.far <= previousFar)
      || !texture.texture || !texture.validate().ok || texture.texture.dimension !== "2d" || texture.sampler.compare !== undefined
      || (device.kind === "webgpu" && texture.texture.format === "depth24")
      || !Number.isFinite(strength) || strength < 0 || strength > 1
      || !Number.isFinite(bias) || !Number.isFinite(slopeBias) || slopeBias < 0 || !Number.isFinite(normalBias) || normalBias < 0
      || texel.length !== 2 || !texel.every((value) => Number.isFinite(value) && value > 0)) {
      throw new RenderDeviceError("Invalid graph cascade shadow binding", "GRAPH_CASCADE_CONTRACT", { index, material: item.label });
    }
    const kernel = applyShadowPcfTapTier(map.filterKernel ?? DEFAULT_FORWARD_SHADOW_FILTER_KERNEL, map.pcfTapTier);
    const kernelSamples = packForwardShadowPcfSamples(kernel, item.label);
    if (packed && sharedKernel && (sharedKernel.length !== kernelSamples.length || sharedKernel.some((value, i) => value !== kernelSamples[i]))) {
      throw new RenderDeviceError("Packed graph cascades share one PCF kernel", "GRAPH_CASCADE_CONTRACT", { index, material: item.label });
    }
    sharedKernel ??= kernelSamples;
    splits[index] = cascade.far;
    matrices.set(toMat4Uniform(map.lightMatrix, "cascade.lightMatrix", item.label), index * 16);
    if (map.pcss) pcss.set([map.pcss.radiusPerDepth, map.pcss.minRadius, map.pcss.maxRadius, pcssQualityCode(map.pcss)], index * 4);
    params.set([strength, bias, slopeBias, normalBias], index * 4);
    texels.set([texel[0]!, texel[1]!, kernel.samples.length, cascade.blendStart ?? cascade.far], index * 4);
    if (!packed) samples.set(kernelSamples, index * MAX_FORWARD_SHADOW_PCF_SAMPLES * 4);
    else if (index === 0) samples.set(kernelSamples, 0);
    // Packed: texture `index >> 1` holds levels index & ~1 and index | 1.
    if (!packed) uniforms.set(`u_graphCascadeTexture${index}`, texture);
    else if ((index & 1) === 0) uniforms.set(`u_graphCascadeTexture${index >> 1}`, texture);
    previousFar = cascade.far;
  }
  const view = options.customFrameCamera?.viewMatrix ?? options.cameraViewMatrix;
  const viewMode = view !== undefined && view.length === 16 && isFiniteArrayLike(view) ? 0 : options.cameraPosition && isFiniteArrayLike(options.cameraPosition) ? 1 : 2;
  uniforms.set("u_graphCascadeCount", cascades.length);
  uniforms.set("u_graphCascadeViewMode", viewMode);
  uniforms.set("u_graphCascadeSplits", packed ? splits.subarray(0, 4) : splits);
  if (packed) uniforms.set("u_graphCascadeSplits2", splits.subarray(4));
  uniforms.set("u_graphCascadeMatrices", matrices);
  uniforms.set("u_graphCascadePcss", pcss);
  uniforms.set("u_graphCascadeParams", params);
  uniforms.set("u_graphCascadeTexels", texels);
  uniforms.set("u_graphCascadeSamples", samples);
}

function shaderCacheKey(material: Material, defines: Readonly<Record<string, true>> = {}, key = material.shaderKey): string {
  const base = material.shaderVariant && key === material.shaderKey ? `${key}:${material.shaderVariant}` : key;
  const axes = Object.keys(defines).sort();
  return axes.length ? `${base}:${axes.join(",")}` : base;
}

/** Match the graph shader's legacy shadow-map identity checks. A single map
 * cannot represent two distinct casters at the same position and direction. */
function validateGraphLocalShadowSources(material: Material, shadow: ForwardShadowMapOptions, lights: readonly CollectedLight[]): void {
  const point = shadow.pointLight;
  if (point && point.strength !== 0 && lights.filter((light) => light.kind === "point" && light.castsShadow
    && graphShadowPositionMatches(light.position, point.lightPosition)).length > 1) {
    throw new RenderDeviceError("Graph point shadow maps cannot distinguish multiple matching shadow-casting lights", "GRAPH_AMBIGUOUS_POINT_SHADOW", { material: material.name });
  }
  const spot = shadow.spotLight;
  if (spot && spot.strength !== 0 && lights.filter((light) => light.kind === "spot" && light.castsShadow
    && graphShadowPositionMatches(light.position, spot.lightPosition)
    && graphShadowDirectionMatches(light.direction, spot.lightDirection)).length > 1) {
    throw new RenderDeviceError("Graph spot shadow maps cannot distinguish multiple matching shadow-casting lights", "GRAPH_AMBIGUOUS_SPOT_SHADOW", { material: material.name });
  }
}

/** The legacy packet has no light ID, so select it only when its position
 * (and spot axis) identify a single shadow-casting light in the packed data. */
function selectLegacyPunctualShadows(shadow: ForwardShadowMapOptions | undefined, lights: readonly CollectedLight[], material: Material, device: RenderDevice): { point: boolean; spot: boolean } {
  const selected = { point: false, spot: false };
  for (const kind of ["point", "spot"] as const) {
    const map = kind === "point" ? shadow?.pointLight : shadow?.spotLight;
    const candidates = lights.filter((light) => light.kind === kind && light.castsShadow);
    if (!map || map.strength === 0 || candidates.length === 0) continue;
    if ((map.strength !== undefined && (!Number.isFinite(map.strength) || map.strength < 0 || map.strength > 1))
      || !map.lightPosition || map.lightPosition.length !== 3 || !isFiniteArrayLike(map.lightPosition)
      || (kind === "spot" && (!shadow?.spotLight?.lightDirection || shadow.spotLight.lightDirection.length !== 3
        || !isFiniteArrayLike(shadow.spotLight.lightDirection) || Math.hypot(...shadow.spotLight.lightDirection) <= 0.0001))) {
      throw new RenderDeviceError("Invalid standalone shadow light identity", "GENERATED_PUNCTUAL_SHADOW_CONTRACT", { material: material.name, kind });
    }
    const matching = candidates.filter((light) => graphShadowPositionMatches(light.position, map.lightPosition)
      && (kind !== "spot" || graphShadowDirectionMatches(light.direction, shadow!.spotLight!.lightDirection)));
    if (matching.length > 1) {
      throw new RenderDeviceError("Standalone shadow map cannot distinguish multiple matching shadow-casting lights", "GENERATED_PUNCTUAL_SHADOW_AMBIGUOUS", { material: material.name, kind });
    }
    if (matching.length === 0) continue;
    const binding = map.texture;
    if (!binding?.texture || !binding.validate().ok || binding.texture.dimension !== "2d" || binding.sampler.compare !== undefined
      || (device.kind === "webgpu" && binding.texture.format === "depth24")) {
      throw new RenderDeviceError("Invalid standalone shadow texture binding", "GENERATED_PUNCTUAL_SHADOW_CONTRACT", { material: material.name, kind });
    }
    selected[kind] = true;
  }
  return selected;
}

function graphShadowPositionMatches(a: readonly number[], b: readonly number[]): boolean {
  // Both packed light vectors and map uniforms reach GLSL/WGSL as f32.
  const distance = Math.hypot(Math.fround(a[0]!) - Math.fround(b[0]!), Math.fround(a[1]!) - Math.fround(b[1]!), Math.fround(a[2]!) - Math.fround(b[2]!));
  return distance <= 0.000100001;
}

function graphShadowDirectionMatches(a: readonly number[], b: readonly number[]): boolean {
  const av = a.map(Math.fround);
  const bv = b.map(Math.fround);
  const denominator = Math.max(Math.hypot(...av), 0.0001) * Math.max(Math.hypot(...bv), 0.0001);
  // Give the CPU check a small conservative margin for f32 dot/normalize rounding.
  return (av[0]! * bv[0]! + av[1]! * bv[1]! + av[2]! * bv[2]!) / denominator >= 0.999899;
}

/** Graph skin variants match each joint stream's numeric input type and use
 * the common legacy palette binder. Unsupported layouts fail explicitly. */
function graphSkinningShaderKey(material: Material, item: RenderItem, device: RenderDevice): string {
  if (!(material instanceof PortableShaderMaterial) || (!material.graphMaterial && !material.graphSkinningShaderKeys) || !item.skinning) return material.shaderKey;
  const attributes = item.geometry.vertexBuffer.format.attributes;
  const hasSecondSet = attributes.some((attribute) => attribute.semantic === "joints1" || attribute.semantic === "weights1" || attribute.shaderName === "a_joints1" || attribute.shaderName === "a_weights1");
  if (hasSecondSet && !item.skinning.extraInfluences) {
    throw new RenderDeviceError("Graph skinning must enable all geometry influence sets", "GRAPH_SKINNING_INFLUENCE_MISMATCH", { material: material.name });
  }
  const semantics = item.skinning.extraInfluences ? ["joints", "weights", "joints1", "weights1"] : ["joints", "weights"];
  const locations: Readonly<Record<string, number>> = { joints: 5, weights: 6, joints1: 8, weights1: 9 };
  const jointKinds: ("float" | "uint" | "sint")[] = [];
  for (const semantic of semantics) {
    const attribute = attributes.find((candidate) => candidate.semantic === semantic || candidate.shaderName === `a_${semantic}`);
    if (!attribute || attribute.components !== 4) {
      throw new RenderDeviceError("Skinned shader graph geometry requires four-component joint and weight attributes", "GRAPH_SKINNING_GEOMETRY_UNSUPPORTED", { material: material.name, semantic });
    }
    if (attribute.shaderLocation !== locations[semantic]) {
      throw new RenderDeviceError("Shader graph skinning attribute has an incompatible location", "GRAPH_SKINNING_LOCATION_UNSUPPORTED", { material: material.name, semantic, location: attribute.shaderLocation });
    }
    if (semantic.startsWith("joints") && attribute.normalized) {
      throw new RenderDeviceError("Shader graph joint indices must not be normalized", "GRAPH_SKINNING_INTEGER_ATTRIBUTE_UNSUPPORTED", { material: material.name, semantic });
    }
    if (semantic.startsWith("joints")) {
      if (device.kind === "webgpu" && attribute.type !== "float32" && !attribute.integer) {
        throw new RenderDeviceError("WebGPU joint storage must use an integer shader input", "GRAPH_SKINNING_INTEGER_ATTRIBUTE_UNSUPPORTED", { material: material.name, semantic });
      }
      jointKinds.push(attribute.integer ? (attribute.type.startsWith("uint") ? "uint" : "sint") : "float");
    } else if (attribute.integer || (device.kind === "webgpu" && attribute.type !== "float32" && !attribute.normalized)) {
      throw new RenderDeviceError("Shader graph weights require float or normalized storage", "GRAPH_SKINNING_WEIGHT_ATTRIBUTE_UNSUPPORTED", { material: material.name, semantic });
    }
  }
  const key = material.graphSkinningVariant(item.skinning.extraInfluences ? 8 : 4, jointKinds[0]!, jointKinds[1] ?? "float", "forward");
  if (!key) throw new RenderDeviceError("Shader graph material has no compatible skinning variant", "GRAPH_SKINNING_UNSUPPORTED", { material: material.name });
  return key;
}

/**
 * 6.0 `a3d_ssr`: the guide variant of a `material.custom` stage that includes the chunk (`customSsrShaderKey` on the
 * engine's custom material), when this draw lands in a forward target carrying the SSR material guides (WebGL2, or WebGPU
 * when the WGSL twin includes the chunk too: `customSsrWebGpu`). Blended
 * or depth-less draws keep the ordinary program: blending would mix the guides, and S3 matches a guide by depth.
 */
export function customSsrShaderKeyFor(material: Material, device: RenderDevice): string | undefined {
  if (!(material instanceof PortableShaderMaterial) || material.graphMaterial) return undefined;
  // 6.0: WebGPU when the variant carries a WGSL program that returns the guides (customSsrWebGpu).
  if (device.kind !== "webgl2" && !(device.kind === "webgpu" && (material as { readonly customSsrWebGpu?: unknown }).customSsrWebGpu === true)) return undefined;
  const key = (material as { readonly customSsrShaderKey?: unknown }).customSsrShaderKey;
  if (typeof key !== "string" || material.renderState.blend === true || material.renderState.depthWrite === false) return undefined;
  return isSsrTarget(device.getRenderTarget?.()) ? key : undefined;
}

function graphLightingModeOf(material: Material): "metallic-roughness" | "visibility-only" | undefined {
  if (!(material instanceof PortableShaderMaterial)) return undefined;
  return material.graphLightingModel ?? (material as { readonly graphLightingMode?: "metallic-roughness" | "visibility-only" }).graphLightingMode;
}

/** Graph shadows are per-draw variants so inactive resources consume no slots. */
function graphDrawShaderKey(material: Material, item: RenderItem, device: RenderDevice, shadow: ForwardShadowMapOptions | undefined, lights: readonly CollectedLight[], environment: EnvironmentLightingOptions | undefined, contactMaskScope?: ContactShadowMaskScope): string {
  const base = lodSkinningShaderKey(material, item) ?? graphSkinningShaderKey(material, item, device);
  const graphLightingMode = graphLightingModeOf(material);
  if (!(material instanceof PortableShaderMaterial) || !graphLightingMode) {
    return base === material.shaderKey ? customSsrShaderKeyFor(material, device) ?? base : base;
  }
  let mask = 0;
  if (item.receiveShadow !== false && shadow) {
    const directional = lights.some((light) => light.kind === "directional" && light.castsShadow);
    const cascadeCount = shadow.cascades?.length ?? 0;
    if (directional && cascadeCount > MAX_FORWARD_SHADOW_CASCADES) throw new RenderDeviceError("Graph shadow receivers support at most eight cascades", "GRAPH_CASCADE_CONTRACT", { count: cascadeCount });
    if (directional && cascadeCount > 0) {
      // Bits 5-6: (count - 1) & 3; bit 8: a packed clipmap of 5..8 levels (count = 5 + bits 5-6).
      if (shadow.cascades!.some((cascade) => cascade.shadowMap.strength !== 0)) mask |= 16 | (((cascadeCount - 1) & 3) << 5) | (cascadeCount > 4 ? 256 : 0);
    } else if (directional && shadow.strength !== 0) mask |= 1;
    if (shadow.pointLight && shadow.pointLight.strength !== 0 && lights.some((light) => light.kind === "point" && light.castsShadow)) mask |= 2;
    if (shadow.spotLight && shadow.spotLight.strength !== 0 && lights.some((light) => light.kind === "spot" && light.castsShadow)) mask |= 4;
    if (shadow.localShadows && shadow.localShadows.strength !== 0 && lights.some((light) => (light as LocalShadowedLight).localShadowSlot !== undefined)) mask |= 8;
  }
  if (contactShadowLightIndex(contactMaskScope, item, lights) >= 0) mask |= 128;
  let environmentMask = 0;
  if (graphLightingMode === "metallic-roughness") {
    const probes = prd02ItemProbeBindings(item, device);
    const volume = prd02ItemIrradianceBindings(item, device);
    const taggedProbes = prd02ItemProbeBindings(item);
    const globalCube = graphGlobalEnvironmentCube(environment, taggedProbes ? globalEnvironmentItem(item, taggedProbes) : item);
    environmentMask = (probes ? 1 : 0) | (volume ? 2 : 0) | (globalCube ? 4 : 0);
  }
  const key = material.graphLightingVariant(base, mask, environmentMask);
  if (!key) throw new RenderDeviceError("Shader graph has no compatible lighting variant", "GRAPH_LIGHTING_VARIANT_UNSUPPORTED", { material: material.name, mask, environmentMask });
  return key;
}

function validateGraphGeometry(material: Material, item: RenderItem, device: RenderDevice): void {
  if (!(material instanceof PortableShaderMaterial)) return;
  if (material.requiredAttributes.includes("a_uv2") && (material.graphMaterial || material.sources.glsl.vertex.includes("@aura3d-tsl-attributes:"))) {
    const channel = item.geometry.vertexBuffer.format.attributes.find(attribute => attribute.shaderName === "a_uv2");
    // A four-component stream packs TEXCOORD_6 in `.zw`; the graph reads its `.xy`.
    if (!channel || (channel.components !== 2 && channel.components !== 4) || channel.integer || channel.shaderLocation !== 13) {
      throw new RenderDeviceError("TSL uv2 requires a floating-point vec2 at location 13", "GRAPH_VERTEX_LOCATION_UNSUPPORTED", { material: material.name, attribute: "a_uv2" });
    }
  }
  if (device.kind !== "webgpu" || !material.graphMaterial) return;
  const locations: Readonly<Record<string, number>> = { a_position: 0, a_normal: 1, a_uv: 2, a_uv1: 7 };
  for (const name of material.requiredAttributes) {
    const location = locations[name];
    if (location === undefined) continue;
    const attribute = item.geometry.vertexBuffer.format.attributes.find((candidate) => candidate.shaderName === name || `a_${candidate.semantic}` === name);
    if (!attribute || attribute.shaderLocation !== location) {
      throw new RenderDeviceError("Shader graph geometry has an incompatible attribute location", "GRAPH_VERTEX_LOCATION_UNSUPPORTED", { material: material.name, attribute: name, location });
    }
  }
}

function supportsInstanceUniforms(shader: RenderShaderProgram): boolean {
  return shader.reflection.uniforms.has("u_instanceMatrices") && shader.reflection.uniforms.has("u_instanceCount");
}

function supportsInstanceAttributes(shader: RenderShaderProgram): boolean {
  return shader.reflection.uniforms.has("u_instanceAttributeMode") &&
    shader.reflection.uniforms.has("u_instanceCount") &&
    INSTANCE_MATRIX_ATTRIBUTE_NAMES.every((name) => shader.reflection.attributes.has(name));
}

/** Map a standard-sense material state to the active frame convention (see `resolveDepthDrawState`). */
export function renderStateForDepthConvention<T extends RenderState>(renderState: T, convention: Pick<DepthConvention, "mode"> | undefined): T {
  return resolveDepthDrawState(renderState, convention);
}

function renderStateForItem(renderState: RenderState, item: RenderItem, usesGeometryMatrix: boolean): RenderState {
  if (renderState.cullMode === "none") return renderState;
  if (!renderItemHasNegativeHandedness(item, usesGeometryMatrix)) return renderState;
  return {
    ...renderState,
    cullMode: renderState.cullMode === "back" ? "front" : "back"
  };
}

/** Winding follows model × geometry for a non-instanced draw. */
function determinant3x3FromMat4(m: ArrayLike<number>): number {
  const m0 = m[0]!, m1 = m[1]!, m2 = m[2]!;
  const m4 = m[4]!, m5 = m[5]!, m6 = m[6]!;
  const m8 = m[8]!, m9 = m[9]!, m10 = m[10]!;
  return m0 * (m5 * m10 - m6 * m9) - m4 * (m1 * m10 - m2 * m9) + m8 * (m1 * m6 - m2 * m5);
}

export function renderItemHasNegativeHandedness(item: RenderItem, usesGeometryMatrix: boolean): boolean {
  const rawModel = item.modelMatrix;
  if (rawModel) {
    if (rawModel.length !== 16 || !isFiniteArrayLike(rawModel)) {
      toMat4Values(rawModel, "modelMatrix", item.label);
    }
  }
  const rawGeometry = usesGeometryMatrix ? item.geometryMatrix : undefined;
  if (rawGeometry) {
    if (rawGeometry.length !== 16 || !isFiniteArrayLike(rawGeometry)) {
      toMat4Values(rawGeometry, "geometryMatrix", item.label);
    }
  }
  if (!rawModel && !rawGeometry) return false;
  if (!rawGeometry) return determinant3x3FromMat4(rawModel!) < 0;
  if (!rawModel) return determinant3x3FromMat4(rawGeometry) < 0;
  if (rawModel[3] === 0 && rawModel[7] === 0 && rawModel[11] === 0 &&
      rawGeometry[3] === 0 && rawGeometry[7] === 0 && rawGeometry[11] === 0) {
    return determinant3x3FromMat4(rawModel) * determinant3x3FromMat4(rawGeometry) < 0;
  }
  const model = toMat4Values(rawModel, "modelMatrix", item.label);
  const geometry = toMat4Values(rawGeometry, "geometryMatrix", item.label);
  return hasNegativeHandedness(multiplyMat4(model, geometry));
}

export function instancedItemNeedsPerInstanceCullState(item: RenderItem, usesGeometryMatrix: boolean): boolean {
  const source = validateInstanceTransformSource(item);
  const rawModel = item.modelMatrix ?? identityMatrix();
  const rawGeom = usesGeometryMatrix ? item.geometryMatrix : undefined;
  const isStatic = isStaticInstanceTransforms(source);
  if (isStatic) {
    const cached = staticInstanceCullStateCache.get(source);
    if (
      cached &&
      cached.usesGeometryMatrix === usesGeometryMatrix &&
      sameMat4Array(cached.model, rawModel) &&
      ((cached.geometry === null && rawGeom === undefined) || (cached.geometry !== null && rawGeom !== undefined && sameMat4Array(cached.geometry, rawGeom)))
    ) {
      return cached.result;
    }
  }
  const base = toMat4Values(rawModel, "modelMatrix", item.label);
  const geometry = rawGeom ? toMat4Values(rawGeom, "geometryMatrix", item.label) : undefined;
  const baseNegative = hasNegativeHandedness(geometry ? multiplyMat4(base, geometry) : base);
  // Allocation-free: a 10,000-instance draw runs this every pass. Only the upper 3x3 of
  // `base * instance` feeds the handedness test, so build it from scalars (same sums as
  // `multiplyMat4`, rows 0..2 / columns 0..2) instead of two arrays per instance.
  let result = false;
  for (let offset = 0; offset < source.length; offset += 16) {
    const negative = geometry
      ? hasNegativeHandedness(multiplyMat4(multiplyMat4(base, mat4FromArrayLike(source, offset)), geometry))
      : instanceProductHasNegativeHandedness(base, source, offset);
    // A draw whose instances all share the model's winding flips its cull state once (`renderStateForItem`).
    if (negative !== baseNegative) { result = true; break; }
  }
  if (isStatic) {
    const modelCopy = new Float32Array(16);
    for (let i = 0; i < 16; i += 1) modelCopy[i] = base[i]!;
    let geomCopy: Float32Array | null = null;
    if (geometry) {
      geomCopy = new Float32Array(16);
      for (let i = 0; i < 16; i += 1) geomCopy[i] = geometry[i]!;
    }
    staticInstanceCullStateCache.set(source, { usesGeometryMatrix, model: modelCopy, geometry: geomCopy, result });
  }
  return result;
}

function instanceProductHasNegativeHandedness(base: Mat4, source: ArrayLike<number>, offset: number): boolean {
  const o = offset;
  const c00 = base[0 * 4 + 0] * source[o]! + base[1 * 4 + 0] * source[o + 1]! + base[2 * 4 + 0] * source[o + 2]! + base[3 * 4 + 0] * source[o + 3]!;
  const c01 = base[0 * 4 + 1] * source[o]! + base[1 * 4 + 1] * source[o + 1]! + base[2 * 4 + 1] * source[o + 2]! + base[3 * 4 + 1] * source[o + 3]!;
  const c02 = base[0 * 4 + 2] * source[o]! + base[1 * 4 + 2] * source[o + 1]! + base[2 * 4 + 2] * source[o + 2]! + base[3 * 4 + 2] * source[o + 3]!;
  const c10 = base[0 * 4 + 0] * source[o + 4]! + base[1 * 4 + 0] * source[o + 5]! + base[2 * 4 + 0] * source[o + 6]! + base[3 * 4 + 0] * source[o + 7]!;
  const c11 = base[0 * 4 + 1] * source[o + 4]! + base[1 * 4 + 1] * source[o + 5]! + base[2 * 4 + 1] * source[o + 6]! + base[3 * 4 + 1] * source[o + 7]!;
  const c12 = base[0 * 4 + 2] * source[o + 4]! + base[1 * 4 + 2] * source[o + 5]! + base[2 * 4 + 2] * source[o + 6]! + base[3 * 4 + 2] * source[o + 7]!;
  const c20 = base[0 * 4 + 0] * source[o + 8]! + base[1 * 4 + 0] * source[o + 9]! + base[2 * 4 + 0] * source[o + 10]! + base[3 * 4 + 0] * source[o + 11]!;
  const c21 = base[0 * 4 + 1] * source[o + 8]! + base[1 * 4 + 1] * source[o + 9]! + base[2 * 4 + 1] * source[o + 10]! + base[3 * 4 + 1] * source[o + 11]!;
  const c22 = base[0 * 4 + 2] * source[o + 8]! + base[1 * 4 + 2] * source[o + 9]! + base[2 * 4 + 2] * source[o + 10]! + base[3 * 4 + 2] * source[o + 11]!;
  // Column-major: matrix[0..2] = c00,c01,c02; [4..6] = c10,c11,c12; [8..10] = c20,c21,c22 (see hasNegativeHandedness).
  const determinant = c00 * (c11 * c22 - c21 * c12) - c10 * (c01 * c22 - c21 * c02) + c20 * (c01 * c12 - c11 * c02);
  return Number.isFinite(determinant) && determinant < -1e-8;
}

function hasInstanceVertexStreams(geometry: Geometry): boolean {
  return geometry.vertexBuffer.format.streams.some((stream) => stream.stepMode === "instance");
}

function isCollapsed3x3Transform(source: ArrayLike<number>, offset: number): boolean {
  const m0 = Math.abs(source[offset] ?? 0);
  const m1 = Math.abs(source[offset + 1] ?? 0);
  const m2 = Math.abs(source[offset + 2] ?? 0);
  const m4 = Math.abs(source[offset + 4] ?? 0);
  const m5 = Math.abs(source[offset + 5] ?? 0);
  const m6 = Math.abs(source[offset + 6] ?? 0);
  const m8 = Math.abs(source[offset + 8] ?? 0);
  const m9 = Math.abs(source[offset + 9] ?? 0);
  const m10 = Math.abs(source[offset + 10] ?? 0);
  const m3 = Math.abs(source[offset + 3] ?? 0);
  const m7 = Math.abs(source[offset + 7] ?? 0);
  const m11 = Math.abs(source[offset + 11] ?? 0);
  if (m3 > 1e-8 || m7 > 1e-8 || m11 > 1e-8) return false;
  const max3 = Math.max(m0, m1, m2, m4, m5, m6, m8, m9, m10);
  if (max3 <= 1e-8) return true;
  // Sub-millimeter parked pool instances far underground (e.g. PARKED_BLOCK at y=-120, scale=1e-4)
  if (max3 <= 2e-4 && (source[offset + 13] ?? 0) <= -80) return true;
  return false;
}

// A private symbol keeps offsets on internal redraws without adding a user-facing render option.
const INSTANCE_BASE = Symbol("instanceBase");
function instanceBase(item: RenderItem & { readonly [INSTANCE_BASE]?: number }): number {
  return item[INSTANCE_BASE] ?? 0;
}

/**
 * One draw per instance. `keepInstance` keeps each draw a batch of one (identity transform plus its own colour), so a
 * program compiled for instancing still receives its instance attributes and the instance colour still applies; without
 * it the draws are plain items for shaders that cannot instance.
 */
function expandInstancedRenderItem(item: RenderItem, cameraViewProjection?: Float32Array | readonly number[], keepInstance = false): readonly RenderItem[] {
  const source = validateInstanceTransformSource(item);
  const baseModel = toMat4Values(item.modelMatrix ?? identityMatrix(), "modelMatrix", item.label);
  const baseModelViewProjection = item.modelViewProjectionMatrix
    ? toMat4Values(item.modelViewProjectionMatrix, "modelViewProjectionMatrix", item.label)
    : multiplyMat4(toMat4Values(cameraViewProjection ?? identityMatrix(), "cameraViewProjectionMatrix"), baseModel);
  const { instanceTransforms: _instanceTransforms, instanceCount: _instanceCount, normalMatrix: _normalMatrix, instanceColors, ...baseItem } = item;
  const colorStride = instanceColors ? instanceColors.length / (source.length / 16) : 0;
  const skipCollapsed = item.geometry.topology !== "points";
  const expanded: (RenderItem & { [INSTANCE_BASE]: number })[] = [];
  for (let offset = 0; offset < source.length; offset += 16) {
    if (skipCollapsed && isCollapsed3x3Transform(source, offset)) continue;
    const index = offset / 16;
    const instanceMatrix = mat4FromArrayLike(source, offset);
    const modelMatrix = multiplyMat4(baseModel, instanceMatrix);
    expanded.push({
      ...baseItem,
      ...(keepInstance ? {
        instanceTransforms: new Float32Array(identityMatrix()),
        ...(instanceColors ? { instanceColors: Float32Array.from(instanceColors.slice(index * colorStride, (index + 1) * colorStride) as ArrayLike<number>) } : {})
      } : instanceColors ? { instanceColors } : {}),
      [INSTANCE_BASE]: instanceBase(item) + index,
      label: item.label ? `${item.label}#instance-${index}` : undefined,
      modelMatrix: new Float32Array(modelMatrix),
      modelViewProjectionMatrix: new Float32Array(multiplyMat4(baseModelViewProjection, instanceMatrix)),
      normalMatrix: new Float32Array(normalMatrixFromModel(modelMatrix))
    });
  }
  return expanded;
}

function multiplyMat4(left: Mat4, right: Mat4): Mat4 {
  const out = new Array(16).fill(0) as Mat4;
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[column * 4 + row] =
        left[0 * 4 + row] * right[column * 4 + 0] +
        left[1 * 4 + row] * right[column * 4 + 1] +
        left[2 * 4 + row] * right[column * 4 + 2] +
        left[3 * 4 + row] * right[column * 4 + 3];
    }
  }
  return out;
}

export function normalMatrixFromModel(modelMatrix: Mat4): Mat4 {
  const inverted = invertMat4OrNull(modelMatrix);
  const matrix: Mat4 = inverted ? transposeMat4(inverted) : ([...identityMatrix()] as Mat4);
  // WebGL's front-face winding remains CCW when Aura represents a mirrored
  // draw by swapping front/back culling (and double-sided draws do not cull at
  // all). The PBR shaders use gl_FrontFacing to orient double-sided normals, so
  // compensate the inverse-transpose here just as a renderer that flips the
  // native front-face winding would. Without this sign, negatively-scaled glTF
  // meshes receive direct light from the opposite side.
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

function invertMat4OrNull(matrix: Mat4): Mat4 | null {
  const [
    a00, a01, a02, a03,
    a10, a11, a12, a13,
    a20, a21, a22, a23,
    a30, a31, a32, a33
  ] = matrix;
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) <= 1e-12 || !Number.isFinite(det)) {
    return null;
  }
  const invDet = 1 / det;
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * invDet,
    (a02 * b10 - a01 * b11 - a03 * b09) * invDet,
    (a31 * b05 - a32 * b04 + a33 * b03) * invDet,
    (a22 * b04 - a21 * b05 - a23 * b03) * invDet,
    (a12 * b08 - a10 * b11 - a13 * b07) * invDet,
    (a00 * b11 - a02 * b08 + a03 * b07) * invDet,
    (a32 * b02 - a30 * b05 - a33 * b01) * invDet,
    (a20 * b05 - a22 * b02 + a23 * b01) * invDet,
    (a10 * b10 - a11 * b08 + a13 * b06) * invDet,
    (a01 * b08 - a00 * b10 - a03 * b06) * invDet,
    (a30 * b04 - a31 * b02 + a33 * b00) * invDet,
    (a21 * b02 - a20 * b04 - a23 * b00) * invDet,
    (a11 * b07 - a10 * b09 - a12 * b06) * invDet,
    (a00 * b09 - a01 * b07 + a02 * b06) * invDet,
    (a31 * b01 - a30 * b03 - a32 * b00) * invDet,
    (a20 * b03 - a21 * b01 + a22 * b00) * invDet
  ];
}

function invertMat4(matrix: Mat4): Mat4 {
  const inv = invertMat4OrNull(matrix);
  if (!inv) {
    throw new RenderDeviceError("Instance transform fallback requires invertible model matrices", "INSTANCING_CONTRACT");
  }
  return inv;
}

export { selectForwardShadowMap } from "./forward/Lighting.js";









export { applyForwardSpotShadowMapUniforms } from "./forward/Lighting.js";







/**
 * Frozen-namespace environment binds (`u_environmentColor` /
 * `u_environmentIntensity` / procedural / sampled), shared by both program
 * families.
 *
 * E3 step 4 (frozen family, bind-level by design): the frozen shaders
 * (ShaderLibraryCore lean PBR + ShaderLibrary duplicates) are fallback-only
 * and their sources must stay byte-identical flag-off, so under the
 * conjunction a frozen draw's stacked terms are suppressed here instead of
 * by shader-body surgery: the procedural diffuse+specular are zeroed, the
 * duplicated ambient is zeroed when a sampled term shades from a
 * non-probe bundle, and absent sampled intensities read 0 (step-3 parity
 * with the generated binder). The sampled term — the single knob under the
 * conjunction — is kept. NOT bind-removable, so deliberately left and
 * UNVERIFIED until the L4 capture: the shader-constant sampled-specular
 * fudges (ShaderLibraryCore `mix(1.1, 0.65, roughness)`, ShaderLibrary
 * `mix(0.84, 0.58, …)` variants) and the extension environment re-add
 * (`a3dPbrExtensionEnvironmentLight` reuses the sampled radiance for its
 * lobes; zeroing it at the bind layer would mean zeroing the material
 * extension factors that also drive direct extension light). Its input is
 * de-stacked (procedural removed) by the zeroing above.
 *
 * E3 step 5 (0.18 at the bind layer): `DEFAULT_PBR_ENVIRONMENT_INTENSITY`
 * (PBRLightingDefaults, public API at index.ts) is a material-constructor
 * default for `u_environmentIntensity`. With an environment present this
 * function overwrites it per draw — always the case on production engine
 * paths, where compileScene's RenderSource resolves through
 * `collectEnvironmentLighting`, which never returns undefined for a
 * RenderSource. It otherwise survives only when the pass has no
 * environment at all: Renderer `Scene`/iterable sources and direct
 * ForwardPass use (both public `@aura3d/rendering` surfaces, not
 * production engine paths). Under the conjunction that branch now binds
 * `u_environmentIntensity = 0` (absent knob means zero, step-3 rule), so
 * the stale constructor default never reaches a conjunction draw; the
 * public constant and every conjunction-off packet are unchanged.
 */
export function applyEnvironmentLightingUniforms(
  environment: EnvironmentLightingOptions | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  e3: { readonly conjunction?: boolean; readonly generated?: boolean } = {}
): void {
  if (!environment && surfaceEnvironment(item)) environment = { color: [0, 0, 0], intensity: 0 };
  const generatedE3Conjunction = e3.conjunction === true && e3.generated === true;
  const frozenE3Conjunction = e3.conjunction === true && e3.generated !== true;
  if (!environment) {
    clearProceduralEnvironmentMapUniforms(shader, uniforms);
    clearSampledEnvironmentMapUniforms(shader, uniforms);
    clearEnvironmentBrdfLutUniforms(shader, uniforms);
    // E3 step 5: see header note — never let the 0.18 constructor default
    // (or any material-side ambient scalar) survive a no-environment
    // conjunction draw. Conjunction-off the packet is untouched.
    if (e3.conjunction === true && shader.reflection.uniforms.has("u_environmentIntensity")) {
      uniforms.set("u_environmentIntensity", 0);
    }
    return;
  }
  if (!shader.reflection.uniforms.has("u_environmentColor") || !shader.reflection.uniforms.has("u_environmentIntensity")) {
    return;
  }
  const color = environment.color;
  if (color.length !== 3 || !isFiniteColor(color)) {
    throw new RenderDeviceError("Environment lighting color must contain three finite values in [0, 1]", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      color
    });
  }
  if (!Number.isFinite(environment.intensity) || environment.intensity < 0) {
    throw new RenderDeviceError("Environment lighting intensity must be finite and non-negative", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      intensity: environment.intensity
    });
  }
  uniforms.set("u_environmentColor", color);
  uniforms.set("u_environmentIntensity", environment.intensity);
  applyProceduralEnvironmentMapUniforms(surfaceEnvironment(item) ? undefined : environment.proceduralMap, item, shader, uniforms, generatedE3Conjunction);
  const sampledEnvironment = withItemEnvironmentCube(environment, item);
  applySampledEnvironmentMapUniforms(sampledEnvironment, item, shader, uniforms, frozenE3Conjunction);
  if (frozenE3Conjunction) {
    // E3 step 4 frozen suppression (see header note): when a sampled
    // environment is present, procedural terms are zeroed after their
    // validating bind (matching `#ifndef A3D_ENV_SAMPLE` in the generated
    // shader), so conjunction-off packets, procedural-only fallbacks, and
    // error behavior are unchanged. The ambient scalar is a stacked
    // duplicate of the sampled knob only for non-probe bundles with a
    // sampled term: probe-path lighting carries the authored ambient in
    // `intensity` (additive outside IBL, F-02-01), and with no sampled
    // term the ambient and procedural terms remain active.
    const sampledPresent = sampledEnvironment.environmentMapTexture !== undefined
      || sampledEnvironment.environmentCubeMapTexture !== undefined;
    if (sampledPresent) {
      clearProceduralEnvironmentMapUniforms(shader, uniforms);
    }
    if (sampledPresent && !environment.environmentProbe) {
      uniforms.set("u_environmentIntensity", 0);
    }
  }
}

/**
 * #1140: generated-program environment map (`indirect_default` chunk). The
 * legacy binder above only fills the frozen library's `u_environmentMapTexture*`
 * names, so a generated program's sampler used to stay unbound (sampling
 * whatever its texture unit held). Binds whichever sampler the program
 * declares: `u_environmentCubeMap` (ENVMAP_TYPE_CUBE_UV — the prefiltered
 * cube, honouring the per-item probe cube) or `u_environmentMap`
 * (ENVMAP_TYPE_EQUIRECT — the 2D map), plus the shared intensity / rotation /
 * mip range / encoding uniforms.
 */
export function applyGeneratedEnvironmentMapUniforms(
  environment: EnvironmentLightingOptions | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  flags?: QrFlags
): void {
  const reflectsCube = shader.reflection.uniforms.has("u_environmentCubeMap");
  const reflectsEquirect = shader.reflection.uniforms.has("u_environmentMap");
  if (!reflectsCube && !reflectsEquirect) return;
  const env = environment || surfaceEnvironment(item)
    ? withItemEnvironmentCube(environment ?? { color: [0,0,0], intensity: 0 }, item) : undefined;
  // Source-text reflection (WebGPU) lists both samplers of indirect_default's
  // #if/#elif; pick the one forwardPassFeatureAxes compiled for (the cube wins
  // only when the environment supplies a cube texture).
  const cube = reflectsCube && (!reflectsEquirect || env?.environmentCubeMapTexture?.texture?.dimension === "cube");
  const binding = cube ? env?.environmentCubeMapTexture : env?.environmentMapTexture;
  if (!env || !binding?.texture) {
    // forwardPassFeatureAxes never selects a sampler whose texture is absent;
    // a stale program draws with no environment contribution, never garbage.
    uniforms.set("u_environmentMapIntensity", 0);
    return;
  }
  const dimension = cube ? "cube" : "2d";
  validateEnvironmentTextureBinding(cube ? "Environment cube map texture" : "Environment map texture", binding, dimension, item);
  // E3 stage-2b (step 3): under the conjunction the stage-2a knob is the
  // only IBL intensity source — an absent field means zero, never the
  // legacy absent-field default of 1. Conjunction-off keeps `?? 1`.
  const intensity = flags !== undefined && qrE3CompilerLightingOn(flags)
    ? env.environmentMapIntensity ?? 0
    : env.environmentMapIntensity ?? 1;
  const rotation = env.environmentMapRotation ?? 0;
  const mipCount = env.environmentMapMipCount ?? 1;
  const encoding = env.environmentMapEncoding ?? "srgb";
  if (!Number.isFinite(intensity) || intensity < 0 || !Number.isFinite(rotation) || !Number.isInteger(mipCount) || mipCount < 1) {
    throw new RenderDeviceError("Sampled environment map options are invalid", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      intensity,
      rotation,
      mipCount
    });
  }
  const name = cube ? "u_environmentCubeMap" : "u_environmentMap";
  uniforms.set(name, cachedGeneratedEnvironmentBinding(binding, name, dimension));
  // Generated sampled shaders consume a single combined multiplier. Frozen
  // shaders and the probe path multiply by the material gain separately.
  const gain = item.material?.getParameter?.("u_materialEnvironmentIntensity");
  uniforms.set("u_environmentMapIntensity", intensity * (typeof gain === "number" ? gain : 1));
  uniforms.set("u_environmentMapRotation", rotation);
  uniforms.set("u_environmentMapMaxLod", Math.max(mipCount - 1, 0));
  uniforms.set("u_environmentMapEncoding", encoding === "rgbe" ? 1 : encoding === "linear" ? 2 : 0);
}

/**
 * Generated-program procedural environment (`indirect_default` LIGHT_HEMISPHERE
 * block). Same validation as the frozen binder below, under the generator's
 * own `u_a3dProcedural*` names; a program compiled for a procedural map whose
 * environment no longer has one draws with zero procedural contribution.
 */
export function applyGeneratedProceduralEnvironmentUniforms(
  environment: EnvironmentLightingOptions | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  suppressProcedural = false
): void {
  if (!shader.reflection.uniforms.has("u_a3dProceduralIntensity")) return;
  // E3 stage-2b: a PRD-02-IBL draw takes no procedural term at all (the
  // stage-2a knob already zeroed it in the bundle; bare-path bundles are
  // zeroed here so the sampled/probe term can never double-count).
  if (suppressProcedural || surfaceEnvironment(item)) {
    uniforms.set("u_a3dProceduralIntensity", 0);
    uniforms.set("u_a3dProceduralSpecularIntensity", 0);
    return;
  }
  const proceduralMap = environment?.proceduralMap;
  if (!proceduralMap) {
    uniforms.set("u_a3dProceduralIntensity", 0);
    uniforms.set("u_a3dProceduralSpecularIntensity", 0);
    return;
  }
  if (!Number.isFinite(proceduralMap.intensity) || proceduralMap.intensity < 0
    || !Number.isFinite(proceduralMap.specularIntensity) || proceduralMap.specularIntensity < 0) {
    throw new RenderDeviceError("Procedural environment map intensities must be finite and non-negative", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      intensity: proceduralMap.intensity,
      specularIntensity: proceduralMap.specularIntensity
    });
  }
  uniforms.set("u_a3dProceduralSkyColor", toEnvironmentColor(proceduralMap.skyColor, "proceduralMap.skyColor", item.label));
  uniforms.set("u_a3dProceduralHorizonColor", toEnvironmentColor(proceduralMap.horizonColor, "proceduralMap.horizonColor", item.label));
  uniforms.set("u_a3dProceduralGroundColor", toEnvironmentColor(proceduralMap.groundColor, "proceduralMap.groundColor", item.label));
  uniforms.set("u_a3dProceduralSpecularColor", toEnvironmentColor(proceduralMap.specularColor, "proceduralMap.specularColor", item.label));
  uniforms.set("u_a3dProceduralIntensity", proceduralMap.intensity);
  uniforms.set("u_a3dProceduralSpecularIntensity", proceduralMap.specularIntensity);
}

/**
 * E3 stage-2b: `prd02.ibl` can only shade when a real SH-bearing C-09
 * probe exists (27-float `sh9`, the probe contract length). A cube-only
 * source — a scene `environmentCubeMapTexture` or a per-item
 * `environmentCube` with no SH — must NOT select the replacement body:
 * the pack would bind zeroed SH and diffuse IBL would vanish, where the
 * default indirect body samples that cube for diffuse. Such draws keep
 * the default body (which already honours the selected cube via
 * `withItemEnvironmentCube`). A per-item cube still wins for specular
 * when a scene SH probe exists (see the pack below); `_item` is kept in
 * the signature so the draw path and the Renderer warmup share one gate
 * and their program keys agree on the feature bit.
 */
export function hasActiveSpecularResponse(
  record: Pick<ProgramFeatures, "lighting" | "extensions" | "features">,
  axes: Pick<ForwardPassFeatureAxes, "lights" | "environment">,
  environment?: EnvironmentLightingOptions,
  item?: RenderItem
): boolean {
  if (record.lighting !== "lit") return false;
  if (
    axes.lights.dir > 0 ||
    axes.lights.point > 0 ||
    axes.lights.spot > 0 ||
    axes.lights.rect > 0 ||
    axes.lights.clustered ||
    axes.lights.hemisphere
  ) {
    return true;
  }
  const f = record.features;
  if (
    f[SSR_GUIDES] !== undefined ||
    f["a3d.sceneGuide"] !== undefined ||
    f[PRD02_LOCAL_PROBE_FEATURE] !== undefined ||
    f[NATIVE_PROBE_GRID_FEATURE] !== undefined ||
    f[NATIVE_VOXEL_INDIRECT_FEATURE] !== undefined ||
    f[NATIVE_DDGI_FEATURE] !== undefined ||
    f[VOXEL_REFLECTIONS_FEATURE] !== undefined
  ) {
    return true;
  }
  if (record.extensions.length > 0) return true;
  if (item?.environmentCube !== undefined || surfaceEnvironment(item) !== undefined) return true;
  if (axes.environment !== "none" || f[PRD02_IBL_FEATURE] !== undefined) {
    const spec = environment?.environmentMapSpecularIntensity;
    if (spec === undefined || spec > 0) return true;
  }
  return false;
}

export function prd02IblEnvironmentAvailable(
  environment: EnvironmentLightingOptions | undefined,
  _item?: RenderItem
): boolean {
  if (surfaceEnvironment(_item)) return surfaceProbeSH(_item) !== undefined;
  if (environment?.environmentProbe?.sh9?.length !== 27) return false;
  if (
    environment.environmentMapIntensity === undefined &&
    environment.environmentMapSpecularIntensity === undefined
  ) {
    return true;
  }
  return (
    (environment.environmentMapIntensity ?? 0) > 0 ||
    (environment.environmentMapSpecularIntensity ?? 0) > 0 ||
    environment.hemisphere !== undefined ||
    (environment.environmentProbeBlend !== undefined && environment.environmentProbeBlend.weight > 0) ||
    _item?.environmentCube !== undefined
  );
}

/**
 * E3 stage-2b bind site for the PRD-02 IBL chunk: packs
 * `packA3DEnvironmentUniforms` (previously zero production callers) from the
 * pass environment and writes it into the draw's uniform packet.
 *
 * Single intensity source (step 3): diffuse/specular intensities are the
 * stage-2a knob (`environmentMapIntensity` /
 * `environmentMapSpecularIntensity`, authored-equal under the conjunction;
 * an absent field is 0, never a legacy default), multiplied ONCE by the
 * per-material `envMapIntensity` (`u_materialEnvironmentIntensity`, kept as
 * a multiplier pending the owner decision). No preset scalar stack is read
 * here. Ambient rides `color`/`intensity` (under the probe path these are
 * the authored-ambient term, additive outside IBL per F-02-01); hemisphere
 * is not passed — the probe SH already carries sky/ground, and the
 * procedural map is suppressed on this path.
 *
 * Frozen-family scoping (step 1): this bind runs only for generated draws
 * that selected `prd02.ibl`. The frozen shader family (ShaderLibraryCore
 * lean PBR + ShaderLibrary duplicates) serves fallback-only draws
 * (unskinnable skinned items, compile failure, binding failure); since
 * step 4 those draws get bind-level suppression of their stacked terms in
 * `applyEnvironmentLightingUniforms` under the conjunction, while
 * conjunction-off every draw stays byte-identical.
 */
export function applyPrd02EnvironmentUniforms(
  environment: EnvironmentLightingOptions | undefined,
  item: RenderItem,
  material: Material | MaterialInstance,
  uniforms: Map<string, UniformValue>
): void {
  const env = environment || surfaceEnvironment(item)
    ? withItemEnvironmentCube(environment ?? { color: [0, 0, 0], intensity: 0 }, item) : undefined;
  const cubeTexture = env?.environmentCubeMapTexture?.texture ?? undefined;
  const sceneProbe = env?.environmentProbe ?? null;
  // A selected per-item cube (`withItemEnvironmentCube` already folded it
  // into `env.environmentCubeMapTexture`, e.g. from
  // `applyProbeEnvironmentCubes`) wins for specular; diffuse SH still
  // comes from the scene probe — the item cube carries no SH of its own.
  const selectedCubeMips = cubeTexture?.cubeFaces[0]?.mipLevels.length;
  const probe = sceneProbe && cubeTexture && cubeTexture.dimension === "cube" && cubeTexture !== sceneProbe.specularCube
    ? {
        specularCube: cubeTexture,
        mipCount: item.environmentCubeMip
          ?? (selectedCubeMips !== undefined && selectedCubeMips > 0
            ? selectedCubeMips
            : env?.environmentMapMipCount ?? sceneProbe.mipCount),
        sh9: sceneProbe.sh9
      }
    : sceneProbe
      ?? (cubeTexture
        ? {
            specularCube: cubeTexture,
            mipCount: env?.environmentMapMipCount ?? Math.max(1, cubeTexture.cubeFaces[0]?.mipLevels.length ?? 1),
            sh9: surfaceProbeSH(item) ?? new Float32Array(0)
          }
        : null);
  const knobDiffuse = env?.environmentMapIntensity ?? 0;
  const knobSpecular = env?.environmentMapSpecularIntensity ?? knobDiffuse;
  // Effective (instance-overridden) multiplier, resolved the way the
  // generated binding resolved it: `MaterialBinding.bindGenerated` fills
  // this packet from `materialLike.getParameters()`, and
  // `MaterialInstance.getParameter` is override-first. Prefer the value
  // already bound into the packet; fall back to asking the material
  // itself (never the stripped base material) for direct callers.
  const boundMultiplier = uniforms.get("u_materialEnvironmentIntensity");
  const materialMultiplierRaw = typeof boundMultiplier === "number"
    ? boundMultiplier
    : material.getParameter?.("u_materialEnvironmentIntensity");
  const materialMultiplier = typeof materialMultiplierRaw === "number" && Number.isFinite(materialMultiplierRaw) && materialMultiplierRaw >= 0
    ? materialMultiplierRaw
    : 1;
  if (!Number.isFinite(knobDiffuse) || knobDiffuse < 0 || !Number.isFinite(knobSpecular) || knobSpecular < 0) {
    throw new RenderDeviceError("PRD-02 IBL knob intensities must be finite and non-negative", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      knobDiffuse,
      knobSpecular
    });
  }
  const diffuseIntensity = knobDiffuse * materialMultiplier;
  const specularIntensity = knobSpecular * materialMultiplier;
  const rotation = (env?.environmentMapRotation ?? 0) * Math.PI * 2;
  const localCube = probe !== sceneProbe;
  const cachedEntries = !localCube && env === environment && env
    ? lookupPrd02EnvironmentCache(env, probe, rotation, diffuseIntensity, specularIntensity)
    : undefined;
  if (cachedEntries) {
    for (let i = 0; i < cachedEntries.length; i += 1) {
      const entry = cachedEntries[i]!;
      uniforms.set(entry[0], entry[1]);
    }
  } else {
    const packed = packA3DEnvironmentUniforms({
      probe,
      ...(env ? prd02AmbientAndHemisphere(env) : {}),
      // EnvironmentLightingOptions rotation is in turns (indirect_default);
      // the PRD-02 chunk's u_envRotation is radians.
      rotation,
      orientation: env?.environmentOrientation,
      blend: env?.environmentProbeBlend,
      localCube,
      diffuseIntensity,
      specularIntensity
    });
    if (!localCube && env === environment && env) {
      storePrd02EnvironmentCache(env, probe, rotation, diffuseIntensity, specularIntensity, packed.uniforms);
    }
    for (const [name, value] of packed.uniforms) uniforms.set(name, value);
  }
  // The chunk declares `u_envDfgLut` (its own split-sum entry, unused by the
  // stage-2b call body, which routes through the r185 multiscatter helpers);
  // bind the renderer DFG LUT so the sampler never reads a stale unit.
  uniforms.set("u_envDfgLut", envDfgLutBinding());
}

let cachedEnvDfgLutBinding: { readonly texture: ReturnType<typeof dfgLutTexture>; readonly binding: TextureBinding } | null = null;

function envDfgLutBinding(): TextureBinding {
  const texture = dfgLutTexture();
  if (cachedEnvDfgLutBinding && cachedEnvDfgLutBinding.texture === texture) {
    return cachedEnvDfgLutBinding.binding;
  }
  const binding = new TextureBinding({
    name: "u_envDfgLut",
    texture,
    sampler: dfgLutBinding().sampler,
    expectedColorSpace: "linear"
  });
  cachedEnvDfgLutBinding = { texture, binding };
  return binding;
}

/**
 * LIGHT-05/08: splits the pass ambient (which carries the hemisphere's flat mean for the programs that read only
 * the ambient scalar) back into the constant ambient and the directional hemisphere pair for the PRD-02 chunk.
 * With no hemisphere the ambient is passed through unchanged (byte-identical packet).
 */
export function prd02AmbientAndHemisphere(env: EnvironmentLightingOptions): {
  readonly ambient: { readonly color: readonly [number, number, number]; readonly intensity: number };
  readonly hemisphere?: { readonly probeSH?: Float32Array; readonly sky: readonly [number, number, number]; readonly ground: readonly [number, number, number]; readonly intensity: number; readonly direction: readonly [number, number, number] };
} {
  const hemi = env.hemisphere;
  if (!hemi) return { ambient: { color: env.color, intensity: env.intensity } };
  const rest: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    const value = env.color[i]! * env.intensity - (hemi.sky[i]! + hemi.ground[i]!) / 2;
    // Float residue of the add-then-subtract round trip is clamped; a real ambient is never negative.
    rest[i] = value > 1e-7 ? value : 0;
  }
  return {
    ambient: { color: rest, intensity: 1 },
    hemisphere: { ...hemi, intensity: 1 }
  };
}

function applyProceduralEnvironmentMapUniforms(
  proceduralMap: ProceduralEnvironmentMapLightingOptions | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  generatedE3Conjunction = false
): void {
  if (!proceduralMap) {
    clearProceduralEnvironmentMapUniforms(shader, uniforms);
    return;
  }
  const requiredUniforms = [
    "u_environmentSkyColor",
    "u_environmentHorizonColor",
    "u_environmentGroundColor",
    "u_environmentSpecularColor",
    "u_environmentMapIntensity",
    "u_environmentSpecularIntensity"
  ];
  if (!requiredUniforms.every((uniform) => shader.reflection.uniforms.has(uniform))) {
    return;
  }
  const skyColor = toEnvironmentColor(proceduralMap.skyColor, "proceduralMap.skyColor", item.label);
  const horizonColor = toEnvironmentColor(proceduralMap.horizonColor, "proceduralMap.horizonColor", item.label);
  const groundColor = toEnvironmentColor(proceduralMap.groundColor, "proceduralMap.groundColor", item.label);
  const specularColor = toEnvironmentColor(proceduralMap.specularColor, "proceduralMap.specularColor", item.label);
  if (!Number.isFinite(proceduralMap.intensity) || proceduralMap.intensity < 0) {
    throw new RenderDeviceError("Procedural environment map intensity must be finite and non-negative", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      intensity: proceduralMap.intensity
    });
  }
  if (!Number.isFinite(proceduralMap.specularIntensity) || proceduralMap.specularIntensity < 0) {
    throw new RenderDeviceError("Procedural environment map specularIntensity must be finite and non-negative", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      specularIntensity: proceduralMap.specularIntensity
    });
  }
  uniforms.set("u_environmentSkyColor", skyColor);
  uniforms.set("u_environmentHorizonColor", horizonColor);
  uniforms.set("u_environmentGroundColor", groundColor);
  uniforms.set("u_environmentSpecularColor", specularColor);
  // E3 stage-2b (step 3): `u_environmentMapIntensity` is the generated
  // program's SAMPLED-map (knob) uniform; the frozen namespace reuses the
  // same name for its procedural diffuse. On a generated conjunction draw
  // the procedural write is dropped so the knob owns the name outright.
  // Frozen draws keep this legacy write here; step 4 zeroes it afterwards
  // in applyEnvironmentLightingUniforms on frozen conjunction draws.
  if (!generatedE3Conjunction) {
    uniforms.set("u_environmentMapIntensity", proceduralMap.intensity);
  }
  uniforms.set("u_environmentSpecularIntensity", proceduralMap.specularIntensity);
}

function clearProceduralEnvironmentMapUniforms(
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): void {
  if (shader.reflection.uniforms.has("u_environmentMapIntensity")) {
    uniforms.set("u_environmentMapIntensity", 0);
  }
  if (shader.reflection.uniforms.has("u_environmentSpecularIntensity")) {
    uniforms.set("u_environmentSpecularIntensity", 0);
  }
}

/**
 * PRD-02 S12 (lane-01 half): a RenderItem's `environmentCube` (a captured
 * reflection probe) replaces the scene environment's cube for that draw only.
 * Items without one get `environment` back unchanged (same object).
 */
function surfaceEnvironment(item?: RenderItem): TextureBinding | undefined {
  const binding = item?.material?.getParameter?.("u_surfaceEnvironment");
  return isTextureBinding(binding) && binding.texture ? binding : undefined;
}

function surfaceProbeSH(item?: RenderItem): Float32Array | undefined {
  const sh = item?.material?.getParameter?.("u_surfaceSH");
  if (sh instanceof Float32Array && sh.length === 27) return sh;
  return Array.isArray(sh) && sh.length === 27 ? new Float32Array(sh) : undefined;
}

function withItemEnvironmentCube(environment: EnvironmentLightingOptions, item: RenderItem): EnvironmentLightingOptions {
  const surface = surfaceEnvironment(item);
  const yaw = item.material?.getParameter?.("u_surfaceYawEnabled") === 1
    ? item.material.getParameter("u_surfaceYaw") : undefined;
  // The material API uses radians while the sampled-lighting packet uses turns.
  const turns = typeof yaw === "number" ? yaw / (2 * Math.PI) : undefined;
  if (surface?.texture) {
    const cube = surface.texture.dimension === "cube";
    const mips = item.material?.getParameter("u_surfaceMips");
    return {
      ...environment, environmentProbe: undefined, environmentProbeBlend: undefined, environmentOrientation: undefined,
      environmentMapTexture: cube ? undefined : surface,
      environmentCubeMapTexture: cube ? surface : undefined,
      environmentMapEncoding: surface.texture.colorSpace === "srgb" ? "srgb" : "linear",
      environmentMapIntensity: 1, environmentMapSpecularIntensity: 1,
      environmentMapRotation: turns ?? 0,
      environmentMapMipCount: typeof mips === "number" ? mips : surface.texture.mipLevelCount
    };
  }
  if (turns !== undefined) environment = { ...environment, environmentMapRotation: turns, environmentOrientation: undefined };
  if (!item.environmentCube) return environment;
  // threejs-parity SC-01: the scene's sampled-environment knobs describe the
  // scene environment map, not a draw's own cube. three's `material.envMap`
  // ignores `scene.environmentIntensity`, so a cube-camera binding
  // (`item.cubeCameraEnvMap`) reflects at the material's own intensity, and any
  // other per-draw cube on a scene with no sampled environment (the compiler
  // fills explicit 0s) must not be scaled to nothing either.
  const sceneHasSampledEnvironment = environment.environmentMapTexture !== undefined
    || environment.environmentCubeMapTexture !== undefined
    || (environment.environmentProbe ?? null) !== null;
  const ownsEnvMap = item.cubeCameraEnvMap !== undefined;
  return {
    ...environment,
    ...(ownsEnvMap || !sceneHasSampledEnvironment ? { environmentMapIntensity: 1, environmentMapSpecularIntensity: 1 } : {}),
    environmentCubeMapTexture: item.environmentCube,
    ...(item.environmentCubeMip !== undefined ? { environmentMapMipCount: item.environmentCubeMip } : {})
  };
}

function applySampledEnvironmentMapUniforms(
  environment: EnvironmentLightingOptions,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  frozenE3Conjunction = false
): void {
  const environmentMapTexture = environment.environmentMapTexture;
  const environmentCubeMapTexture = environment.environmentCubeMapTexture;
  if (!environmentMapTexture && !environmentCubeMapTexture) {
    clearSampledEnvironmentMapUniforms(shader, uniforms);
    clearEnvironmentBrdfLutUniforms(shader, uniforms);
    return;
  }
  // A contact-mask receiver of a sampler-tight textured variant declares only the environment sampler it binds.
  if (!shader.reflection.uniforms.has(environmentCubeMapTexture ? "u_environmentCubeMapTexture" : "u_environmentMapTexture")
    && !shader.reflection.uniforms.has("u_environmentMapTexture")) {
    return;
  }
  const requiredUniforms = [
    "u_environmentMapTextureEnabled",
    "u_environmentMapTextureIntensity",
    "u_environmentMapTextureSpecularIntensity",
    "u_environmentMapTextureRotation",
    "u_environmentMapTextureMipCount"
  ];
  if (!requiredUniforms.every((uniform) => shader.reflection.uniforms.has(uniform))) {
    return;
  }
  if (environmentMapTexture) {
    validateEnvironmentTextureBinding("Environment map texture", environmentMapTexture, "2d", item);
  }
  if (environmentCubeMapTexture) {
    validateEnvironmentTextureBinding("Environment cube map texture", environmentCubeMapTexture, "cube", item);
  }
  // E3 step 4: on a frozen conjunction draw an absent sampled intensity
  // is zero (single-knob rule, step-3 parity with the generated binder),
  // never the legacy absent-field defaults of 1 / 0.5.
  const intensity = frozenE3Conjunction ? environment.environmentMapIntensity ?? 0 : environment.environmentMapIntensity ?? 1;
  const specularIntensity = frozenE3Conjunction ? environment.environmentMapSpecularIntensity ?? 0 : environment.environmentMapSpecularIntensity ?? 0.5;
  const rotation = environment.environmentMapRotation ?? 0;
  const mipCount = environment.environmentMapMipCount ?? 1;
  const encoding = environment.environmentMapEncoding ?? "srgb";
  if (!Number.isFinite(intensity) || intensity < 0) {
    throw new RenderDeviceError("Sampled environment map intensity must be finite and non-negative", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      intensity
    });
  }
  if (!Number.isFinite(specularIntensity) || specularIntensity < 0) {
    throw new RenderDeviceError("Sampled environment map specular intensity must be finite and non-negative", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      specularIntensity
    });
  }
  if (!Number.isFinite(rotation)) {
    throw new RenderDeviceError("Sampled environment map rotation must be finite", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      rotation
    });
  }
  if (!Number.isInteger(mipCount) || mipCount < 1) {
    throw new RenderDeviceError("Sampled environment map mip count must be a positive integer", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      mipCount
    });
  }
  if (encoding !== "srgb" && encoding !== "rgbe" && encoding !== "linear") {
    throw new RenderDeviceError("Sampled environment map encoding must be srgb, rgbe, or linear", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      encoding
    });
  }
  if (shader.reflection.uniforms.has("u_environmentMapTexture")) {
    uniforms.set(
      "u_environmentMapTexture",
      environmentMapTexture ?? new TextureBinding({ name: "u_environmentMapTexture", required: false, expectedDimension: "2d" })
    );
  }
  if (shader.reflection.uniforms.has("u_environmentCubeMapTexture")) {
    uniforms.set(
      "u_environmentCubeMapTexture",
      environmentCubeMapTexture ?? new TextureBinding({ name: "u_environmentCubeMapTexture", required: false, expectedDimension: "cube" })
    );
  }
  uniforms.set("u_environmentMapTextureEnabled", 1);
  if (shader.reflection.uniforms.has("u_environmentCubeMapTextureEnabled")) {
    uniforms.set("u_environmentCubeMapTextureEnabled", environmentCubeMapTexture ? 1 : 0);
  }
  uniforms.set("u_environmentMapTextureIntensity", intensity);
  uniforms.set("u_environmentMapTextureSpecularIntensity", specularIntensity);
  uniforms.set("u_environmentMapTextureRotation", rotation);
  uniforms.set("u_environmentMapTextureMipCount", mipCount);
  if (shader.reflection.uniforms.has("u_environmentMapTextureEncoding")) {
    uniforms.set("u_environmentMapTextureEncoding", encoding === "rgbe" ? 1 : encoding === "linear" ? 2 : 0);
  }
  applyEnvironmentBrdfLutUniforms(environment, item, shader, uniforms);
}

function clearSampledEnvironmentMapUniforms(
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): void {
  if (shader.reflection.uniforms.has("u_environmentMapTexture")) {
    uniforms.set("u_environmentMapTexture", new TextureBinding({ name: "u_environmentMapTexture", required: false, expectedDimension: "2d" }));
  }
  if (shader.reflection.uniforms.has("u_environmentCubeMapTexture")) {
    uniforms.set("u_environmentCubeMapTexture", new TextureBinding({ name: "u_environmentCubeMapTexture", required: false, expectedDimension: "cube" }));
  }
  if (shader.reflection.uniforms.has("u_environmentMapTextureEnabled")) {
    uniforms.set("u_environmentMapTextureEnabled", 0);
  }
  if (shader.reflection.uniforms.has("u_environmentCubeMapTextureEnabled")) {
    uniforms.set("u_environmentCubeMapTextureEnabled", 0);
  }
  if (shader.reflection.uniforms.has("u_environmentMapTextureIntensity")) {
    uniforms.set("u_environmentMapTextureIntensity", 0);
  }
  if (shader.reflection.uniforms.has("u_environmentMapTextureSpecularIntensity")) {
    uniforms.set("u_environmentMapTextureSpecularIntensity", 0);
  }
  if (shader.reflection.uniforms.has("u_environmentMapTextureEncoding")) {
    uniforms.set("u_environmentMapTextureEncoding", 0);
  }
}

function validateEnvironmentTextureBinding(
  label: string,
  binding: TextureBinding,
  expectedDimension: "2d" | "cube",
  item: RenderItem
): void {
  const validation = binding.validate();
  if (!validation.ok) {
    throw new RenderDeviceError(`${label} binding validation failed`, "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      diagnostics: validation.diagnostics
    });
  }
  if (binding.texture?.dimension !== expectedDimension) {
    throw new RenderDeviceError(`${label} must bind a ${expectedDimension} texture`, "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      texture: binding.name,
      expectedDimension,
      actualDimension: binding.texture?.dimension ?? null
    });
  }
}

function applyEnvironmentBrdfLutUniforms(
  environment: EnvironmentLightingOptions,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): void {
  if (!environment.environmentBrdfLutTexture) {
    clearEnvironmentBrdfLutUniforms(shader, uniforms);
    return;
  }
  if (!shader.reflection.uniforms.has("u_environmentBrdfLutTexture") || !shader.reflection.uniforms.has("u_environmentBrdfLutEnabled")) {
    return;
  }
  const validation = environment.environmentBrdfLutTexture.validate();
  if (!validation.ok) {
    throw new RenderDeviceError("Environment BRDF LUT texture binding validation failed", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label: item.label,
      diagnostics: validation.diagnostics
    });
  }
  uniforms.set("u_environmentBrdfLutTexture", environment.environmentBrdfLutTexture);
  uniforms.set("u_environmentBrdfLutEnabled", 1);
}

const EMPTY_ENV_BRDF_LUT_BINDING = new TextureBinding({ name: "u_environmentBrdfLutTexture", required: false });

function clearEnvironmentBrdfLutUniforms(
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): void {
  if (shader.reflection.uniforms.has("u_environmentBrdfLutTexture")) {
    uniforms.set("u_environmentBrdfLutTexture", EMPTY_ENV_BRDF_LUT_BINDING);
  }
  if (shader.reflection.uniforms.has("u_environmentBrdfLutEnabled")) {
    uniforms.set("u_environmentBrdfLutEnabled", 0);
  }
}

function toEnvironmentColor(value: readonly number[], field: string, label?: string): readonly number[] {
  if (value.length !== 3 || !isFiniteColor(value)) {
    throw new RenderDeviceError("Procedural environment map colors must contain three finite values in [0, 1]", "ENVIRONMENT_LIGHTING_CONTRACT", {
      label,
      field,
      color: value
    });
  }
  return value;
}

const DEFAULT_CAMERA_POSITION_VEC3 = new Float32Array([0, 0, 1]);
let lastCamPosX = NaN, lastCamPosY = NaN, lastCamPosZ = NaN;
let lastCamPosVec3: Float32Array = DEFAULT_CAMERA_POSITION_VEC3;

function applyCameraUniforms(
  cameraPosition: readonly [number, number, number] | undefined,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): void {
  if (!shader.reflection.uniforms.has("u_cameraPosition")) return;
  if (!cameraPosition) {
    uniforms.set("u_cameraPosition", DEFAULT_CAMERA_POSITION_VEC3);
    return;
  }
  const x = cameraPosition[0], y = cameraPosition[1], z = cameraPosition[2];
  if (cameraPosition.length !== 3 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw new RenderDeviceError("Forward pass camera position must be a finite vec3", "FORWARD_CAMERA_CONTRACT", {
      label: item.label,
      cameraPosition: [...cameraPosition]
    });
  }
  if (x !== lastCamPosX || y !== lastCamPosY || z !== lastCamPosZ) {
    lastCamPosX = x; lastCamPosY = y; lastCamPosZ = z;
    lastCamPosVec3 = new Float32Array([x, y, z]);
  }
  uniforms.set("u_cameraPosition", lastCamPosVec3);
}

function applyAlphaCutoffUniform(
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  authoredParams?: ReadonlyMap<string, RecursiveUniformValue>
): void {
  if (!shader.reflection.uniforms.has("u_alphaCutoff")) return;
  if (item.depthOutput?.alphaCutoff !== undefined) uniforms.set("u_alphaCutoff", item.depthOutput.alphaCutoff);
  else if (!(authoredParams ? authoredParams.has("u_alphaCutoff") : uniforms.has("u_alphaCutoff"))) uniforms.set("u_alphaCutoff", 0);
}

/**
 * Wrinkle-detail intensity (E1 face-rig demo): mirrors the morph-uniform pattern — only
 * shaders declaring `u_wrinkleStrength` are touched, and an absent item value uploads 0,
 * which every such shader treats as "today's rendering exactly".
 */
function applyWrinkleUniform(
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  authoredParams?: ReadonlyMap<string, RecursiveUniformValue>
): void {
  if (!shader.reflection.uniforms.has("u_wrinkleStrength") || (authoredParams ? authoredParams.has("u_wrinkleStrength") : uniforms.has("u_wrinkleStrength"))) return;
  const strength = item.wrinkleStrength ?? 0;
  uniforms.set("u_wrinkleStrength", Number.isFinite(strength) ? Math.max(0, strength) : 0);
}

export function writeNormalMatrixFromModel(
  modelMatrix: ArrayLike<number>,
  out: Float32Array,
  label?: string
): Float32Array {
  const m0 = modelMatrix[0]!, m1 = modelMatrix[1]!, m2 = modelMatrix[2]!, m3 = modelMatrix[3]!;
  const m4 = modelMatrix[4]!, m5 = modelMatrix[5]!, m6 = modelMatrix[6]!, m7 = modelMatrix[7]!;
  const m8 = modelMatrix[8]!, m9 = modelMatrix[9]!, m10 = modelMatrix[10]!, m11 = modelMatrix[11]!;
  const m15 = modelMatrix[15]!;
  if (m3 === 0 && m7 === 0 && m11 === 0 && m15 === 1) {
    const c00 = m5 * m10 - m6 * m9;
    const c10 = m6 * m8 - m4 * m10;
    const c20 = m4 * m9 - m5 * m8;
    const det = m0 * c00 + m1 * c10 + m2 * c20;
    if (Number.isFinite(det) && Math.abs(det) > 1e-8) {
      const invAbsDet = 1 / Math.abs(det);
      out[0] = c00 * invAbsDet;
      out[1] = c10 * invAbsDet;
      out[2] = c20 * invAbsDet;
      out[3] = 0;
      out[4] = (m9 * m2 - m10 * m1) * invAbsDet;
      out[5] = (m10 * m0 - m8 * m2) * invAbsDet;
      out[6] = (m8 * m1 - m9 * m0) * invAbsDet;
      out[7] = 0;
      out[8] = (m1 * m6 - m2 * m5) * invAbsDet;
      out[9] = (m2 * m4 - m0 * m6) * invAbsDet;
      out[10] = (m0 * m5 - m1 * m4) * invAbsDet;
      out[11] = 0;
      out[12] = 0;
      out[13] = 0;
      out[14] = 0;
      out[15] = 1;
      return out;
    }
  }
  out.set(normalMatrixFromModel(toMat4Values(modelMatrix, "modelMatrix", label)));
  return out;
}

function applyTransformUniforms(
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  cameraViewProjection: Float32Array | readonly number[] | undefined,
  graphMaterial: boolean,
  acquireNormalMatrix?: () => Float32Array
): void {
  const modelMatrix = shader.reflection.uniforms.has("u_modelMatrix") || shader.reflection.uniforms.has("u_normalMatrix")
    ? toMat4Uniform(item.modelMatrix ?? identityMatrix(), "modelMatrix", item.label)
    : undefined;
  if (item.modelViewProjectionMatrix && shader.reflection.uniforms.has("u_modelViewProjection")) {
    uniforms.set("u_modelViewProjection", toMat4Uniform(item.modelViewProjectionMatrix, "modelViewProjectionMatrix", item.label));
  } else if (graphMaterial && shader.reflection.uniforms.has("u_modelViewProjection")) {
    const camera = toMat4Values(cameraViewProjection ?? identityMatrix(), "cameraViewProjectionMatrix");
    const model = toMat4Values(item.modelMatrix ?? identityMatrix(), "modelMatrix", item.label);
    uniforms.set("u_modelViewProjection", new Float32Array(multiplyMat4(camera, model)));
  }
  if (modelMatrix && shader.reflection.uniforms.has("u_modelMatrix")) {
    uniforms.set("u_modelMatrix", modelMatrix);
  }
  if (shader.reflection.uniforms.has("u_geometryMatrix")) {
    uniforms.set(
      "u_geometryMatrix",
      toMat4Uniform(item.geometryMatrix ?? identityMatrix(), "geometryMatrix", item.label)
    );
  }
  if (shader.reflection.uniforms.has("u_normalMatrix")) {
    uniforms.set(
      "u_normalMatrix",
      item.normalMatrix
        ? toMat4Uniform(item.normalMatrix, "normalMatrix", item.label)
        : writeNormalMatrixFromModel(
            modelMatrix ?? identityMatrix(),
            acquireNormalMatrix ? acquireNormalMatrix() : new Float32Array(16),
            item.label
          )
    );
  }
}

/**
 * threejs-parity SH-02 — frame-scoped built-ins for `material.custom` programs
 * (`u_time`, `u_resolution`, `u_viewMatrix`, `u_projectionMatrix`). Every bind
 * is guarded by reflection so non-custom programs render exactly as before;
 * when a value is unavailable the uniform simply stays unbound (the adapter
 * documents which names are populated).
 */
function applyCustomShaderFrameUniforms(
  options: ForwardPassOptions,
  frameWidth: number,
  frameHeight: number,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  authoredParams?: ReadonlyMap<string, RecursiveUniformValue>
): void {
  const reflected = shader.reflection.uniforms;
  const hasAuthored = (name: string) => authoredParams ? authoredParams.has(name) : uniforms.has(name);
  if (reflected.has("u_time") && !hasAuthored("u_time")) {
    uniforms.set("u_time", options.timeSeconds ?? 0);
  }
  if (reflected.has("u_resolution") && !hasAuthored("u_resolution")) {
    const rw = Math.max(1, frameWidth);
    const rh = Math.max(1, frameHeight);
    if (rw !== lastCustomResW || rh !== lastCustomResH) {
      lastCustomResW = rw; lastCustomResH = rh;
      lastCustomResVec2 = new Float32Array([rw, rh]);
    }
    uniforms.set("u_resolution", lastCustomResVec2);
  }
  if (reflected.has("u_viewMatrix") && !hasAuthored("u_viewMatrix")) {
    uniforms.set("u_viewMatrix", toMat4Uniform(options.customFrameCamera?.viewMatrix ?? options.cameraViewMatrix ?? IDENTITY_MAT4_F32, "cameraViewMatrix"));
  }
  if (reflected.has("u_a3dSunDirection") && !hasAuthored("u_a3dSunDirection")) {
    // `#include <a3d_shadow>` and the GU47 sun built-ins: direction from the surface toward the sun (the shadow-casting
    // directional light, else the first directional light; straight up when the scene has none).
    const d = customShaderSun(options.lights)?.direction ?? DEFAULT_SUN_DIRECTION_VEC3;
    const length = Math.hypot(d[0], d[1], d[2]) || 1;
    const sx = -d[0] / length, sy = -d[1] / length, sz = -d[2] / length;
    if (sx !== lastCustomSunX || sy !== lastCustomSunY || sz !== lastCustomSunZ) {
      lastCustomSunX = sx; lastCustomSunY = sy; lastCustomSunZ = sz;
      lastCustomSunVec3 = new Float32Array([sx, sy, sz]);
    }
    uniforms.set("u_a3dSunDirection", lastCustomSunVec3);
  }
  if (reflected.has("u_projectionMatrix") && !hasAuthored("u_projectionMatrix")) {
    uniforms.set("u_projectionMatrix", toMat4Uniform(options.customFrameCamera?.projectionMatrix ?? options.auraFrameCamera?.projectionMatrix ?? IDENTITY_MAT4_F32, "auraFrameCamera.projectionMatrix"));
  }
  // GU47 E-D: `instanceMatrix` / `instanceColor` read identity / white on a non-instanced draw (the instanced path sets 1).
  if (reflected.has("u_a3dInstancing") && !hasAuthored("u_a3dInstancing")) uniforms.set("u_a3dInstancing", 0);
}

/** The light the custom-shader sun built-ins describe: the shadow-casting directional light, else the first directional one. */
function customShaderSun(lights: readonly CollectedLight[] | undefined): CollectedLight | undefined {
  return lights?.find((light) => light.castsShadow && light.kind === "directional") ?? lights?.find((light) => light.kind === "directional");
}

/** Exp2 density whose fog reaches 98% at `far`, so a linear-fog scene still gives `u_a3dFogDensity` a matching value. */
const LINEAR_FOG_EXP2_EQUIVALENT = Math.sqrt(-Math.log(0.02));

/**
 * GU47 E-D (PRD §3.1): lighting built-ins for `material.custom` programs, each bound only when the program reflects it:
 *   - `u_a3dSunColor` (linear rgb) / `u_a3dSunIntensity`: the sun `u_a3dSunDirection` points at (0 when there is none).
 *   - `u_a3dHemiSky` / `u_a3dHemiGround`: the authored hemisphere pair (linear rgb, premultiplied by intensity; 0 when none).
 *   - `u_a3dFogColor` / `u_a3dFogDensity`: the scene fog for this draw (exp2 density; a linear fog gets the density that
 *     reaches 98% at `far`; 0 when the scene has no fog or the material opts out with `fog: false`).
 *   - `u_lightCount` / `u_lightData`: the packed direct lights `#include <a3d_lights>` loops over (same packing as the
 *     built-in lit programs; the clustered textures are bound by `applyClusteredLightingUniforms`).
 *   - `u_a3dInverseViewProjection`: inverse(projection * view) of the camera the other custom built-ins describe, for
 *     `a3dFragWorldPosition()`.
 *   - `#include <a3d_ibl>`: `u_a3dEnvAmbient` (environment colour * intensity), `u_a3dEnvSh` / `u_a3dEnvShEnabled` (the
 *     scene probe's SH9), `u_a3dEnvSky` / `u_a3dEnvHorizon` / `u_a3dEnvGround` (procedural map * intensity) and the
 *     equirect `u_a3dEnvMap` with `u_a3dEnvMapEnabled` / `Intensity` / `Rotation` / `MaxLod` / `Encoding` (same values the
 *     generated programs' `u_environmentMap*` get; the white fallback with enabled 0 when the scene has none).
 */
export function applyCustomShaderLightingUniforms(
  options: Pick<ForwardPassOptions, "lights" | "environmentLighting">,
  fog: ForwardEnvironmentFogOptions | false | undefined,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  frame: CustomShaderFrameCache,
  authoredParams?: ReadonlyMap<string, RecursiveUniformValue>
): void {
  const reflected = shader.reflection.uniforms;
  const wants = (name: string) => reflected.has(name) && !(authoredParams ? authoredParams.has(name) : uniforms.has(name));
  if (wants("u_a3dInverseViewProjection")) uniforms.set("u_a3dInverseViewProjection", frame.inverseViewProjection());
  applyCustomShaderEnvironmentUniforms(options.environmentLighting, wants, uniforms);
  if (wants("u_a3dSunColor") || wants("u_a3dSunIntensity")) {
    const sun = customShaderSun(options.lights);
    if (wants("u_a3dSunColor")) uniforms.set("u_a3dSunColor", sun ? [sun.color[0], sun.color[1], sun.color[2]] : [0, 0, 0]);
    if (wants("u_a3dSunIntensity")) uniforms.set("u_a3dSunIntensity", sun && Number.isFinite(sun.intensity) ? Math.max(0, sun.intensity) : 0);
  }
  const hemisphere = options.environmentLighting?.hemisphere;
  if (wants("u_a3dHemiSky")) uniforms.set("u_a3dHemiSky", hemisphere ? [...hemisphere.sky] : [0, 0, 0]);
  if (wants("u_a3dHemiGround")) uniforms.set("u_a3dHemiGround", hemisphere ? [...hemisphere.ground] : [0, 0, 0]);
  if (wants("u_a3dFogColor")) uniforms.set("u_a3dFogColor", fog ? Array.from(fog.color) : [0, 0, 0]);
  if (wants("u_a3dFogDensity")) {
    const density = !fog ? 0
      : fog.mode === "linear" ? (Number.isFinite(fog.far) && fog.far > 0 ? LINEAR_FOG_EXP2_EQUIVALENT / fog.far : 0)
        : Math.max(0, Number.isFinite(fog.density) ? fog.density : 0);
    uniforms.set("u_a3dFogDensity", density);
  }
  if (wants("u_lightCount") || wants("u_lightData")) {
    const packed = frame.lights();
    if (wants("u_lightCount")) uniforms.set("u_lightCount", packed.lightCount);
    if (wants("u_lightData")) uniforms.set("u_lightData", packed.data);
  }
}

/** GU47 E-D: per-execute values shared by every `material.custom` draw (computed on first use). */
export interface CustomShaderFrameCache {
  /** The packed direct lights (`LightUniforms.pack`). */
  lights(): ReturnType<typeof LightUniforms.pack>;
  /** inverse(projection * view) of the custom built-ins' camera (`customShaderInverseViewProjection`). */
  inverseViewProjection(): Float32Array;
}

/** inverse(projection * view) of the camera `applyCustomShaderFrameUniforms` binds as `u_projectionMatrix` / `u_viewMatrix`. */
export function customShaderInverseViewProjection(
  options: Pick<ForwardPassOptions, "customFrameCamera" | "cameraViewMatrix" | "auraFrameCamera">,
  depth?: Pick<DepthConvention, "mode" | "clipRange">
): Float32Array {
  const view = Array.from(options.customFrameCamera?.viewMatrix ?? options.cameraViewMatrix ?? identityMatrix());
  const projection = Array.from(options.customFrameCamera?.projectionMatrix ?? options.auraFrameCamera?.projectionMatrix ?? identityMatrix());
  if (view.length !== 16 || projection.length !== 16 || !isFiniteArrayLike(view) || !isFiniteArrayLike(projection)) return new Float32Array(identityMatrix());
  try {
    const viewProjection = Array.from(multiplyMat4(projection as Mat4, view as Mat4));
    // `a3dFragWorldPosition` decodes gl_FragCoord.z * 2 - 1. A WebGL2 reversed zero-to-one frame (EXT_clip_control) stores
    // clip z / w directly, so the z row r is re-expressed as 2r - w; minus-one-to-one frames (standard or reversed) already match.
    if (depth?.mode === "reversed" && depth.clipRange === "zero-to-one") {
      for (let column = 0; column < 4; column++) viewProjection[column * 4 + 2] = 2 * viewProjection[column * 4 + 2]! - viewProjection[column * 4 + 3]!;
    }
    const inverse = invertMat4(viewProjection as Mat4);
    return new Float32Array(isFiniteArrayLike(inverse) ? inverse : identityMatrix());
  } catch {
    // Singular camera (degenerate projection): `a3dFragWorldPosition` reads clip space instead of NaN.
    return new Float32Array(identityMatrix());
  }
}

const ZERO_SH9 = new Float32Array(27);
const CUSTOM_ENV_MAP_FALLBACK = new TextureBinding({ name: "u_a3dEnvMap", required: false });

/** `#include <a3d_ibl>` uniforms (see `applyCustomShaderLightingUniforms`). */
function applyCustomShaderEnvironmentUniforms(
  environment: EnvironmentLightingOptions | undefined,
  wants: (name: string) => boolean,
  uniforms: Map<string, UniformValue>
): void {
  if (wants("u_a3dEnvAmbient")) {
    const k = environment && Number.isFinite(environment.intensity) ? Math.max(0, environment.intensity) : 0;
    uniforms.set("u_a3dEnvAmbient", environment ? [environment.color[0] * k, environment.color[1] * k, environment.color[2] * k] : [0, 0, 0]);
  }
  if (wants("u_a3dEnvSh") || wants("u_a3dEnvShEnabled")) {
    const sh9 = environment?.environmentProbe?.sh9;
    const valid = sh9 !== undefined && sh9.length === 27 && isFiniteArrayLike(sh9);
    if (wants("u_a3dEnvSh")) uniforms.set("u_a3dEnvSh", valid ? sh9 : ZERO_SH9);
    if (wants("u_a3dEnvShEnabled")) uniforms.set("u_a3dEnvShEnabled", valid ? 1 : 0);
  }
  if (wants("u_a3dEnvSky") || wants("u_a3dEnvHorizon") || wants("u_a3dEnvGround")) {
    const procedural = environment?.proceduralMap;
    const k = procedural && Number.isFinite(procedural.intensity) ? Math.max(0, procedural.intensity) : 0;
    const scaled = (color: readonly [number, number, number] | undefined) => color ? [color[0] * k, color[1] * k, color[2] * k] : [0, 0, 0];
    if (wants("u_a3dEnvSky")) uniforms.set("u_a3dEnvSky", scaled(procedural?.skyColor));
    if (wants("u_a3dEnvHorizon")) uniforms.set("u_a3dEnvHorizon", scaled(procedural?.horizonColor));
    if (wants("u_a3dEnvGround")) uniforms.set("u_a3dEnvGround", scaled(procedural?.groundColor));
  }
  if (!wants("u_a3dEnvMap") && !wants("u_a3dEnvMapEnabled")) return;
  const binding = environment?.environmentMapTexture;
  const texture = binding?.texture;
  const usable = texture !== null && texture !== undefined && texture.dimension !== "cube";
  if (wants("u_a3dEnvMap")) {
    uniforms.set("u_a3dEnvMap", usable && binding
      ? new TextureBinding({ name: "u_a3dEnvMap", texture, sampler: binding.sampler, required: false, ready: binding.ready, expectedColorSpace: binding.expectedColorSpace, expectedDimension: "2d" })
      : CUSTOM_ENV_MAP_FALLBACK);
  }
  if (wants("u_a3dEnvMapEnabled")) uniforms.set("u_a3dEnvMapEnabled", usable ? 1 : 0);
  const intensity = environment?.environmentMapIntensity ?? 1;
  const mipCount = environment?.environmentMapMipCount ?? 1;
  const encoding = environment?.environmentMapEncoding ?? "srgb";
  if (wants("u_a3dEnvMapIntensity")) uniforms.set("u_a3dEnvMapIntensity", usable && Number.isFinite(intensity) ? Math.max(0, intensity) : 0);
  if (wants("u_a3dEnvMapRotation")) uniforms.set("u_a3dEnvMapRotation", Number.isFinite(environment?.environmentMapRotation) ? environment!.environmentMapRotation! : 0);
  if (wants("u_a3dEnvMapMaxLod")) uniforms.set("u_a3dEnvMapMaxLod", Number.isInteger(mipCount) && mipCount >= 1 ? mipCount - 1 : 0);
  if (wants("u_a3dEnvMapEncoding")) uniforms.set("u_a3dEnvMapEncoding", encoding === "rgbe" ? 1 : encoding === "linear" ? 2 : 0);
}

/** The instance binding of a draw without instance transforms: on WebGPU a custom vertex stage that reads the instance matrix gets one identity instance. */
function plainInstanceBinding(device: RenderDevice, shader: RenderShaderProgram, count: number, ownStreams: boolean): { readonly count: number; readonly attributes?: readonly InstanceVertexAttribute[]; readonly buffers?: readonly RenderBuffer[] } {
  // No `buffers`: the draw disposes those when it is done, and the identity buffer is shared by every such draw.
  // A generated program, or a geometry that carries per-instance streams of its own, already supplies its inputs.
  const attributes = ownStreams ? undefined : identityInstanceAttributes(device, shader, count);
  return attributes ? { count, attributes } : { count };
}

/** GU47 E-D: a `material.custom` vertex shader that reads `instanceMatrix` (the adapter declares these inputs for it). */
/**
 * The GPU-written instance stream of an item for this pass, or undefined when the item has none, the buffers belong to
 * another device, or the device is not WebGPU (the item then draws `instanceTransforms`).
 */
export function gpuInstanceStream(item: Pick<RenderItem, "gpuInstances">, device: RenderDevice, pass: "forward" | "shadow"): import("./contracts/renderItem").RenderItemGpuInstanceStream | undefined {
  const gpu = item.gpuInstances;
  if (!gpu || gpu.device !== device || device.kind !== "webgpu") return undefined;
  return pass === "shadow" ? gpu.shadow ?? gpu : gpu;
}

function gpuIndirectInstanceBinding(
  device: RenderDevice,
  item: RenderItem,
  shader: RenderShaderProgram,
  gpu: import("./contracts/renderItem").RenderItemGpuInstanceStream
): { readonly count: number; readonly attributes: readonly InstanceVertexAttribute[]; readonly indirect: NonNullable<DrawCommand["indirect"]> } {
  const colorAttribute = materialInstanceColorTarget(item.material) === "emissive" && device.kind !== "webgpu" ? A3D_INSTANCE_EMISSIVE_ATTRIBUTE : "a_instanceColor";
  const bindColors = gpu.colors !== undefined && shader.reflection.attributes.has(colorAttribute);
  return {
    count: item.instanceTransforms ? item.instanceTransforms.length / 16 : 1,
    attributes: [
      ...INSTANCE_MATRIX_ATTRIBUTE_NAMES.map((shaderName, column) => ({ buffer: gpu.matrices, shaderName, components: 4 as const, offset: column * 16, stride: 64, divisor: 1 })),
      ...(bindColors ? [{ buffer: gpu.colors!, shaderName: colorAttribute, components: 4 as const, offset: 0, stride: 16, divisor: 1 }] : [])
    ],
    indirect: { buffer: gpu.indirect.buffer, offset: gpu.indirect.offset }
  };
}

function supportsAuthorInstancing(shader: RenderShaderProgram): boolean {
  return shader.reflection.uniforms.has("u_a3dInstancing") && INSTANCE_MATRIX_ATTRIBUTE_NAMES.every((name) => shader.reflection.attributes.has(name));
}

export function toMat4Uniform(value: Float32Array | readonly number[], field: string, label?: string): Float32Array {
  if (value.length !== 16 || !isFiniteArrayLike(value)) {
    throw new RenderDeviceError("Render item transform uniforms must be finite mat4 values", "RENDER_ITEM_TRANSFORM_CONTRACT", {
      label,
      field,
      scalars: value.length
    });
  }
  return value instanceof Float32Array ? value : new Float32Array(value);
}

function toMat4Values(value: ArrayLike<number>, field: string, label?: string): Mat4 {
  if (value.length !== 16 || !isFiniteArrayLike(value)) {
    throw new RenderDeviceError("Render item transform uniforms must be finite mat4 values", "RENDER_ITEM_TRANSFORM_CONTRACT", {
      label,
      field,
      scalars: value.length
    });
  }
  return mat4FromArrayLike(value, 0);
}

const IDENTITY_MAT4_F32 = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]);
const ZERO_VEC3: readonly [number, number, number] = Object.freeze([0, 0, 0]);
const DEFAULT_SUN_DIRECTION_VEC3: readonly [number, number, number] = Object.freeze([0, -1, 0]);
let lastCustomResW = NaN, lastCustomResH = NaN;
let lastCustomResVec2 = new Float32Array([1, 1]);
let lastCustomSunX = NaN, lastCustomSunY = NaN, lastCustomSunZ = NaN;
let lastCustomSunVec3 = new Float32Array([0, 1, 0]);

interface AuraFrameUploadSnapshot {
  generation: number | undefined;
  buffer: RenderBuffer | null;
  updateFn: unknown;
  width: number;
  height: number;
  near: number;
  far: number;
  projectionKind: "perspective" | "orthographic";
  timeSeconds: number;
  exposure: number;
  flags: number;
  hasPrev: boolean;
  pos0: number;
  pos1: number;
  pos2: number;
  readonly view: Float32Array;
  readonly projection: Float32Array;
  readonly viewProjection: Float32Array;
  readonly prevViewProjection: Float32Array;
}

const auraFrameUploadSnapshots = new WeakMap<RenderDevice, WeakMap<object, AuraFrameUploadSnapshot>>();

function sameFloat32Mat4(a: Float32Array, b: Float32Array): boolean {
  for (let i = 0; i < 16; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function forwardPassConsumesFrameTime(
  items: readonly RenderItem[],
  flags: QrFlags,
  frame: FrameContributorContext | undefined
): boolean {
  const wetness = readRegisteredPrd07WetnessState(frame);
  if (wetness.wetness > 0 || wetness.rainRipples > 0 || wetness.snowCover > 0) return true;
  const features = shaderFeaturesFor(flags);
  for (let i = 0; i < features.length; i += 1) {
    const feature = features[i]!;
    if (!(stockSelectiveFeature(feature) || isRegisteredStockStaticForwardFeature(feature)
      || isStaticForwardShaderFeature(feature) || isOriginalPrd11InstanceEmissiveFeature(feature))) {
      return true;
    }
  }
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.label?.startsWith("prd10.wind:") || item.label?.startsWith("prd10.caustics:")) return true;
    const mat = item.material;
    if (!mat) continue;
    const base = mat instanceof MaterialInstance ? mat.baseMaterial : mat;
    if (!stockSelectiveMaterial(base)) return true;
  }
  return false;
}

function isAuraFrameUnchanged(
  device: RenderDevice,
  auraFrame: { readonly buffer?: RenderBuffer | null; readonly update?: unknown },
  width: number,
  height: number,
  view: Float32Array,
  projection: Float32Array,
  viewProjection: Float32Array,
  prevViewProjection: Float32Array | null,
  near: number,
  far: number,
  projectionKind: "perspective" | "orthographic",
  position: readonly [number, number, number],
  timeSeconds: number,
  exposure: number,
  flags: number,
  checkTime: boolean
): boolean {
  const buffer = auraFrame.buffer ?? null;
  if (!buffer || buffer.disposed) return false;
  const cached = auraFrameUploadSnapshots.get(device)?.get(auraFrame);
  if (!cached) return false;
  const hasPrev = prevViewProjection !== null;
  return (
    cached.generation === device.generation &&
    cached.buffer === buffer &&
    cached.updateFn === auraFrame.update &&
    cached.width === width &&
    cached.height === height &&
    cached.near === Math.fround(near) &&
    cached.far === Math.fround(far) &&
    cached.projectionKind === projectionKind &&
    (!checkTime || cached.timeSeconds === Math.fround(timeSeconds)) &&
    cached.exposure === Math.fround(exposure) &&
    cached.flags === flags &&
    cached.hasPrev === hasPrev &&
    cached.pos0 === Math.fround(position[0]) &&
    cached.pos1 === Math.fround(position[1]) &&
    cached.pos2 === Math.fround(position[2]) &&
    sameFloat32Mat4(cached.view, view) &&
    sameFloat32Mat4(cached.projection, projection) &&
    sameFloat32Mat4(cached.viewProjection, viewProjection) &&
    (!hasPrev || sameFloat32Mat4(cached.prevViewProjection, prevViewProjection!))
  );
}

function recordAuraFrameUpload(
  device: RenderDevice,
  auraFrame: { readonly buffer?: RenderBuffer | null; readonly update?: unknown },
  width: number,
  height: number,
  view: Float32Array,
  projection: Float32Array,
  viewProjection: Float32Array,
  prevViewProjection: Float32Array | null,
  near: number,
  far: number,
  projectionKind: "perspective" | "orthographic",
  position: readonly [number, number, number],
  timeSeconds: number,
  exposure: number,
  flags: number
): void {
  const buffer = auraFrame.buffer ?? null;
  if (!buffer || buffer.disposed) return;
  let perDevice = auraFrameUploadSnapshots.get(device);
  if (!perDevice) {
    perDevice = new WeakMap();
    auraFrameUploadSnapshots.set(device, perDevice);
  }
  let cached = perDevice.get(auraFrame);
  if (!cached) {
    cached = {
      generation: device.generation,
      buffer,
      updateFn: auraFrame.update,
      width,
      height,
      near: Math.fround(near),
      far: Math.fround(far),
      projectionKind,
      timeSeconds: Math.fround(timeSeconds),
      exposure: Math.fround(exposure),
      flags,
      hasPrev: prevViewProjection !== null,
      pos0: Math.fround(position[0]),
      pos1: Math.fround(position[1]),
      pos2: Math.fround(position[2]),
      view: new Float32Array(16),
      projection: new Float32Array(16),
      viewProjection: new Float32Array(16),
      prevViewProjection: new Float32Array(16)
    };
    perDevice.set(auraFrame, cached);
  } else {
    cached.generation = device.generation;
    cached.buffer = buffer;
    cached.updateFn = auraFrame.update;
    cached.width = width;
    cached.height = height;
    cached.near = Math.fround(near);
    cached.far = Math.fround(far);
    cached.projectionKind = projectionKind;
    cached.timeSeconds = Math.fround(timeSeconds);
    cached.exposure = Math.fround(exposure);
    cached.flags = flags;
    cached.hasPrev = prevViewProjection !== null;
    cached.pos0 = Math.fround(position[0]);
    cached.pos1 = Math.fround(position[1]);
    cached.pos2 = Math.fround(position[2]);
  }
  cached.view.set(view);
  cached.projection.set(projection);
  cached.viewProjection.set(viewProjection);
  if (prevViewProjection) cached.prevViewProjection.set(prevViewProjection);
}

const generatedEnvBindingCache = new WeakMap<TextureBinding, {
  readonly name: string;
  readonly texture: TextureBinding["texture"];
  readonly sampler: TextureBinding["sampler"];
  readonly ready: boolean;
  readonly expectedColorSpace: TextureBinding["expectedColorSpace"];
  readonly expectedDimension: "2d" | "cube";
  readonly wrapped: TextureBinding;
}>();

function cachedGeneratedEnvironmentBinding(
  binding: TextureBinding,
  name: string,
  dimension: "2d" | "cube"
): TextureBinding {
  const cached = generatedEnvBindingCache.get(binding);
  if (
    cached &&
    cached.name === name &&
    cached.texture === binding.texture &&
    cached.sampler === binding.sampler &&
    cached.ready === binding.ready &&
    cached.expectedColorSpace === binding.expectedColorSpace &&
    cached.expectedDimension === dimension
  ) {
    return cached.wrapped;
  }
  const wrapped = new TextureBinding({
    name,
    texture: binding.texture,
    sampler: binding.sampler,
    required: true,
    ready: binding.ready,
    expectedColorSpace: binding.expectedColorSpace,
    expectedDimension: dimension
  });
  generatedEnvBindingCache.set(binding, {
    name,
    texture: binding.texture,
    sampler: binding.sampler,
    ready: binding.ready,
    expectedColorSpace: binding.expectedColorSpace,
    expectedDimension: dimension,
    wrapped
  });
  return wrapped;
}

interface Prd02EnvironmentPackCacheEntry {
  readonly probe: unknown;
  readonly probeCube: unknown;
  readonly probeMipCount: unknown;
  readonly probeSh9: unknown;
  readonly intensity: number | undefined;
  readonly color0: number | undefined;
  readonly color1: number | undefined;
  readonly color2: number | undefined;
  readonly hemiSky0: number | undefined;
  readonly hemiSky1: number | undefined;
  readonly hemiSky2: number | undefined;
  readonly hemiGround0: number | undefined;
  readonly hemiGround1: number | undefined;
  readonly hemiGround2: number | undefined;
  readonly hemiDir0: number | undefined;
  readonly hemiDir1: number | undefined;
  readonly hemiDir2: number | undefined;
  readonly hemiProbeSh: unknown;
  readonly ambientRef: unknown;
  readonly orientationRef: unknown;
  readonly blendRef: unknown;
  readonly rotation: number;
  readonly diffuseIntensity: number;
  readonly specularIntensity: number;
  readonly entries: readonly (readonly [string, UniformValue])[];
}

const prd02EnvironmentPackCache = new WeakMap<EnvironmentLightingOptions, Prd02EnvironmentPackCacheEntry>();

function lookupPrd02EnvironmentCache(
  env: EnvironmentLightingOptions,
  probe: { readonly specularCube?: unknown; readonly mipCount?: unknown; readonly sh9?: unknown } | null,
  rotation: number,
  diffuseIntensity: number,
  specularIntensity: number
): readonly (readonly [string, UniformValue])[] | undefined {
  const cached = prd02EnvironmentPackCache.get(env);
  if (!cached) return undefined;
  const color = env.color;
  const hemi = env.hemisphere;
  if (
    cached.probe === probe &&
    cached.probeCube === probe?.specularCube &&
    cached.probeMipCount === probe?.mipCount &&
    cached.probeSh9 === probe?.sh9 &&
    cached.intensity === env.intensity &&
    cached.color0 === color?.[0] &&
    cached.color1 === color?.[1] &&
    cached.color2 === color?.[2] &&
    cached.hemiSky0 === hemi?.sky?.[0] &&
    cached.hemiSky1 === hemi?.sky?.[1] &&
    cached.hemiSky2 === hemi?.sky?.[2] &&
    cached.hemiGround0 === hemi?.ground?.[0] &&
    cached.hemiGround1 === hemi?.ground?.[1] &&
    cached.hemiGround2 === hemi?.ground?.[2] &&
    cached.hemiDir0 === hemi?.direction?.[0] &&
    cached.hemiDir1 === hemi?.direction?.[1] &&
    cached.hemiDir2 === hemi?.direction?.[2] &&
    cached.hemiProbeSh === (hemi as { readonly probeSH?: unknown } | undefined)?.probeSH &&
    cached.ambientRef === (env as { readonly ambient?: unknown }).ambient &&
    cached.orientationRef === env.environmentOrientation &&
    cached.blendRef === env.environmentProbeBlend &&
    cached.rotation === rotation &&
    cached.diffuseIntensity === diffuseIntensity &&
    cached.specularIntensity === specularIntensity
  ) {
    return cached.entries;
  }
  return undefined;
}

function storePrd02EnvironmentCache(
  env: EnvironmentLightingOptions,
  probe: { readonly specularCube?: unknown; readonly mipCount?: unknown; readonly sh9?: unknown } | null,
  rotation: number,
  diffuseIntensity: number,
  specularIntensity: number,
  uniformsMap: ReadonlyMap<string, UniformValue>
): void {
  const entries: [string, UniformValue][] = [];
  for (const [name, value] of uniformsMap) entries.push([name, value]);
  const color = env.color;
  const hemi = env.hemisphere;
  prd02EnvironmentPackCache.set(env, {
    probe,
    probeCube: probe?.specularCube,
    probeMipCount: probe?.mipCount,
    probeSh9: probe?.sh9,
    intensity: env.intensity,
    color0: color?.[0],
    color1: color?.[1],
    color2: color?.[2],
    hemiSky0: hemi?.sky?.[0],
    hemiSky1: hemi?.sky?.[1],
    hemiSky2: hemi?.sky?.[2],
    hemiGround0: hemi?.ground?.[0],
    hemiGround1: hemi?.ground?.[1],
    hemiGround2: hemi?.ground?.[2],
    hemiDir0: hemi?.direction?.[0],
    hemiDir1: hemi?.direction?.[1],
    hemiDir2: hemi?.direction?.[2],
    hemiProbeSh: (hemi as { readonly probeSH?: unknown } | undefined)?.probeSH,
    ambientRef: (env as { readonly ambient?: unknown }).ambient,
    orientationRef: env.environmentOrientation,
    blendRef: env.environmentProbeBlend,
    rotation,
    diffuseIntensity,
    specularIntensity,
    entries
  });
}

export function identityMatrix(): readonly number[] {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  ];
}

function getBaseMaterial(material: RenderMaterial): Material {
  return material instanceof MaterialInstance ? material.baseMaterial : material;
}

export function sortForwardRenderItems(
  items: readonly RenderItem[],
  cameraPosition: readonly [number, number, number] | undefined,
  sorting?: RenderQueueSortOptionsFor<RenderItem>
): readonly RenderItem[] {
  if (items.length <= 1) return items;
  return sortRenderQueueItems(items.map((item) => {
    const queue = blendQueueForState(getBaseMaterial(item.material ?? new UnlitMaterial()).renderState);
    return {
      item,
      bucket: forwardItemBucket(item),
      // renderOrder is primary within this queue; split frame phases still constrain it.
      renderOrder: item.renderOrder ?? 0,
      depth: cameraPosition ? Math.sqrt(distanceSquaredFromCamera(item, cameraPosition)) : 0,
      pipelineKey: renderItemPipelineKey(item),
      batchKey: renderItemPipelineKey(item),
      blendRank: queue === "transparent-unordered" ? 1 : 0,
      instanceCount: item.instanceTransforms ? instanceTransformCount(item) : item.instanceCount ?? 1
    };
  }), sorting).items;
}

function isTransparentRenderItem(item: RenderItem): boolean {
  const material = item.material ?? new UnlitMaterial();
  return blendStateIsTransparent(getBaseMaterial(material).renderState);
}

/** C-04 bucket an item lands in for sorting and the v2 frame-order split (§9.1). */
export type ForwardBucket = RenderQueueBucket;

/**
 * Bucket one item the same way `sortForwardRenderItems` does. A non-blended,
 * non-transmissive cutout uses its live `u_alphaCutoff`; shader-only discards
 * without that metadata remain opaque for routing purposes.
 */
export function forwardItemBucket(item: RenderItem): ForwardBucket {
  const material = item.material ?? new UnlitMaterial();
  const baseMaterial = getBaseMaterial(material);
  const queue = blendQueueForState(baseMaterial.renderState);
  if (queue !== "opaque") return "transparent";
  // A masked transmissive material still needs the post-opaque capture; a
  // blended transmissive material must remain in the transparent phase.
  if (isTransmissionRenderItem(item)) return "transmission";
  const cutoff = material.getParameter("u_alphaCutoff");
  return typeof cutoff === "number" && cutoff > 0 ? "mask" : "opaque";
}

/**
 * §9.1 split: opaque and masked items feed the opaque phase; transmission
 * draws after the backdrop capture, then transparent items are interleaved
 * with contributors (`sortDepth` is larger for farther items). Each phase can
 * honor renderOrder internally, but an order across phases cannot override
 * these capture and depth dependencies.
 */
export function splitForwardItems(
  items: readonly RenderItem[],
  cameraPosition?: readonly [number, number, number],
  sorting?: RenderQueueSortOptionsFor<RenderItem>
): {
  readonly opaque: readonly RenderItem[];
  readonly transmission: readonly RenderItem[];
  readonly transparent: readonly { readonly item: RenderItem; readonly sortDepth: number; readonly blendRank: number }[];
} {
  const opaque: RenderItem[] = [];
  const transmission: RenderItem[] = [];
  const transparent: RenderItem[] = [];
  for (const item of items) {
    if (!hasDrawableInstances(item)) continue;
    const bucket = forwardItemBucket(item);
    if (bucket === "opaque" || bucket === "mask") {
      opaque.push(item);
    } else if (bucket === "transmission") {
      transmission.push(item);
    } else {
      transparent.push(item);
    }
  }
  // Use the same ordering as each later ForwardPass, including the stable
  // additive/multiply policy, so contributor boundaries cannot reorder a run.
  const orderedTransparent = sortForwardRenderItems(transparent, cameraPosition, sorting).map((item) => {
    const material = getBaseMaterial(item.material ?? new UnlitMaterial());
    return {
      item,
      sortDepth: cameraPosition ? Math.sqrt(distanceSquaredFromCamera(item, cameraPosition)) : 0,
      blendRank: blendQueueForState(material.renderState) === "transparent-unordered" ? 1 : 0
    };
  });
  return { opaque, transmission, transparent: orderedTransparent };
}

function isTransmissionRenderItem(item: RenderItem): boolean {
  const material = item.material ?? new UnlitMaterial();
  const baseMaterial = getBaseMaterial(material);
  if (blendQueueForState(baseMaterial.renderState) !== "opaque") return false;
  if (baseMaterial instanceof PortableShaderMaterial && baseMaterial.graphTransmission) return true;
  if (!hasLiveTransmission(material)) return false;
  const flags = { values: {}, on: () => false };
  return baseMaterial.programFeatures({ flags, tier: QUALITY_TIERS.high }).lighting === "lit";
}

function distanceSquaredFromCamera(item: RenderItem, cameraPosition: readonly [number, number, number]): number {
  const center = item.boundingBoxCenter;
  const tx = center?.[0] ?? item.modelMatrix?.[12] ?? 0;
  const ty = center?.[1] ?? item.modelMatrix?.[13] ?? 0;
  const tz = center?.[2] ?? item.modelMatrix?.[14] ?? 0;
  const x = tx - cameraPosition[0];
  const y = ty - cameraPosition[1];
  const z = tz - cameraPosition[2];
  return x * x + y * y + z * z;
}

function renderItemPipelineKey(item: RenderItem): string {
  const material = item.material ?? new UnlitMaterial();
  const baseMaterial = getBaseMaterial(material);
  const state = baseMaterial.renderState;
  const blendToken = state.blendMode === undefined
    ? (state.blend ? "blend" : "opaque")
    : typeof state.blendMode === "string" ? state.blendMode : `custom:${renderStateKey(state as RenderCommandState)}`;
  return `${baseMaterial.name}|${state.depthTest ? "dt" : "ndt"}|${state.depthWrite ? "dw" : "ndw"}|${state.cullMode}|${blendToken}`;
}

function instanceTransformCount(item: RenderItem): number {
  return validateInstanceTransformSource(item).length / 16;
}

function splitInstanceTransforms(transforms: Float32Array | readonly number[]): Float32Array[] {
  const source = transforms instanceof Float32Array ? transforms : new Float32Array(transforms);
  const batches: Float32Array[] = [];
  for (let offset = 0; offset < source.length; offset += MAX_GPU_INSTANCES * 16) {
    batches.push(source.subarray(offset, Math.min(source.length, offset + MAX_GPU_INSTANCES * 16)));
  }
  return batches;
}

function applyInstanceUniforms(
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): number {
  if (!shader.reflection.uniforms.has("u_instanceMatrices") || !shader.reflection.uniforms.has("u_instanceCount")) {
    throw new RenderDeviceError("Instanced render items require a shader with instance matrix uniforms", "INSTANCING_SHADER_CONTRACT", {
      label: item.label
    });
  }
  const source = validateInstanceTransformSource(item);
  const instanceCount = source.length / 16;
  if (instanceCount > MAX_GPU_INSTANCES) {
    throw new RenderDeviceError("Instanced shader path exceeds the supported uniform instance count", "GPU_INSTANCE_LIMIT", {
      label: item.label,
      instanceCount,
      maxInstances: MAX_GPU_INSTANCES
    });
  }
  const packed = new Float32Array(MAX_GPU_INSTANCES * 16);
  packed.set(source);
  uniforms.set("u_instanceMatrices", packed);
  uniforms.set("u_instanceCount", instanceCount);
  uniforms.set("u_instanceAttributeMode", 0);
  return instanceCount;
}

function applyInstanceBinding(
  device: RenderDevice,
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>
): { readonly count: number; readonly attributes?: readonly InstanceVertexAttribute[]; readonly buffers?: readonly RenderBuffer[] } {
  const source = validateInstanceTransformSource(item);
  const instanceCount = source.length / 16;
  const extraBindings = createExtraInstanceAttributeBindings(device, item, instanceCount);
  // The WGSL twin of the built-in unlit program reads instance matrices from attributes only.
  const attributesOnly = device.kind === "webgpu" && shader.marker === DEFAULT_UNLIT_SHADER_MARKER;
  if (supportsInstanceAttributes(shader) && (attributesOnly || instanceCount > MAX_GPU_INSTANCES)) {
    const data = source instanceof Float32Array ? source : new Float32Array(source);
    const buffer = device.createBuffer("vertex", data.byteLength, data);
    uniforms.set("u_instanceCount", instanceCount);
    uniforms.set("u_instanceAttributeMode", 1);
    return {
      count: instanceCount,
      buffers: [buffer, ...extraBindings.buffers],
      attributes: [
        ...INSTANCE_MATRIX_ATTRIBUTE_NAMES.map((shaderName, column) => ({
        buffer,
        shaderName,
        components: 4 as const,
        offset: column * 16,
        stride: 64,
        divisor: 1
        })),
        ...extraBindings.attributes
      ]
    };
  }
  return {
    count: applyInstanceUniforms(item, shader, uniforms),
    ...(extraBindings.attributes.length > 0 ? { attributes: extraBindings.attributes } : {}),
    ...(extraBindings.buffers.length > 0 ? { buffers: extraBindings.buffers } : {})
  };
}

/** A custom shader can use named offsets without declaring matrix or color inputs. */
/**
 * `RenderItem.gpuStreams.instanceMatrices` / `instanceColors`: bind the producer's buffers as the per-instance matrix
 * (4 x vec4, stride 64) and colour (vec4, stride 16) streams. The CPU `instanceTransforms` supply only the count.
 */
function gpuInstanceBinding(
  item: RenderItem,
  shader: RenderShaderProgram,
  uniforms: Map<string, UniformValue>,
  matrices: RenderBuffer,
  colors: RenderBuffer | undefined,
  device: RenderDevice,
  generated: boolean
): { readonly count: number; readonly attributes: readonly InstanceVertexAttribute[]; readonly buffers?: undefined } {
  // `buffers` stays empty: the streams are producer-owned and borrowed, never disposed by the draw.
  const count = validateInstanceTransformSource(item).length / 16;
  if (matrices.byteLength < count * 64) throw new RenderDeviceError("GPU instance matrix stream is shorter than the instance count", "GPU_STREAM_TOO_SHORT", { label: item.label });
  if (colors && colors.byteLength < count * 16) throw new RenderDeviceError("GPU instance colour stream is shorter than the instance count", "GPU_STREAM_TOO_SHORT", { label: item.label });
  if (!generated) {
    uniforms.set("u_instanceCount", count);
    uniforms.set("u_instanceAttributeMode", 1);
  }
  const colorAttribute = materialInstanceColorTarget(item.material) === "emissive" && device.kind !== "webgpu" ? A3D_INSTANCE_EMISSIVE_ATTRIBUTE : "a_instanceColor";
  const bindColors = colors !== undefined && shader.reflection.attributes.has(colorAttribute);
  return {
    count,
    attributes: [
      ...INSTANCE_MATRIX_ATTRIBUTE_NAMES.map((shaderName, column) => ({ buffer: matrices, shaderName, components: 4 as const, offset: column * 16, stride: 64, divisor: 1 })),
      ...(bindColors ? [{ buffer: colors!, shaderName: colorAttribute, components: 4 as const, offset: 0, stride: 16, divisor: 1 }] : [])
    ]
  };
}

function namedInstanceBinding(device: RenderDevice, item: RenderItem) {
  const count = validateInstanceTransformSource(item).length / 16;
  return { count, ...createExtraInstanceAttributeBindings(device, item, count, false) };
}

function createExtraInstanceAttributeBindings(
  device: RenderDevice,
  item: RenderItem,
  instanceCount: number,
  includeColors = true
): { readonly attributes: readonly InstanceVertexAttribute[]; readonly buffers: readonly RenderBuffer[] } {
  const descriptors: RenderItemInstanceAttribute[] = [];
  if (item.instanceColors && includeColors) {
    descriptors.push({
      shaderName: "a_instanceColor",
      components: 4,
      data: item.instanceColors
    });
  }
  if (item.instanceAttributes) descriptors.push(...item.instanceAttributes);
  if (descriptors.length === 0) return { attributes: [], buffers: [] };

  const attributes: InstanceVertexAttribute[] = [];
  const buffers: RenderBuffer[] = [];
  for (const descriptor of descriptors) validateInstanceAttributeDescriptor(descriptor, instanceCount, item.label);
  const shared = new Map<RenderItemInstanceAttribute["data"], RenderBuffer>();
  for (const descriptor of descriptors) {
    const data = descriptor.data instanceof Float32Array ? descriptor.data : new Float32Array(descriptor.data);
    const stride = (descriptor.stride ?? descriptor.components) * 4;
    let buffer = shared.get(descriptor.data);
    if (!buffer) {
      buffer = device.createBuffer("vertex", data.byteLength, data);
      shared.set(descriptor.data, buffer);
      buffers.push(buffer);
    }
    attributes.push({
      buffer,
      shaderName: descriptor.shaderName,
      components: descriptor.components,
      offset: (descriptor.offset ?? 0) * 4,
      stride,
      normalized: descriptor.normalized ?? false,
      divisor: descriptor.divisor ?? 1
    });
  }
  return { attributes, buffers };
}

function validateInstanceAttributeDescriptor(descriptor: RenderItemInstanceAttribute, instanceCount: number, label: string | undefined): void {
  if (!descriptor.shaderName.trim()) {
    throw new RenderDeviceError("Instance attribute shaderName is required", "INSTANCE_ATTRIBUTE_CONTRACT", { label });
  }
  if (![1, 2, 3, 4].includes(descriptor.components)) {
    throw new RenderDeviceError("Instance attribute components must be 1, 2, 3, or 4", "INSTANCE_ATTRIBUTE_CONTRACT", {
      label,
      shaderName: descriptor.shaderName,
      components: descriptor.components
    });
  }
  const data = descriptor.data instanceof Float32Array ? descriptor.data : new Float32Array(descriptor.data);
  const { divisor = 1, stride = descriptor.components, offset = 0 } = descriptor;
  const expectedLength = Math.ceil(instanceCount / divisor) * stride;
  if (!Number.isSafeInteger(divisor) || divisor < 1 || !Number.isSafeInteger(stride) || !Number.isSafeInteger(offset)
    || offset < 0 || offset + descriptor.components > stride || data.length !== expectedLength || !data.every(Number.isFinite)) {
    throw new RenderDeviceError("Instance attribute data must contain finite values for every instance", "INSTANCE_ATTRIBUTE_CONTRACT", {
      label,
      shaderName: descriptor.shaderName,
      components: descriptor.components,
      dataLength: data.length,
      expectedLength
    });
  }
}







/**
 * Packs a joint palette into an RGBA32F texture, one texel per matrix column.
 *
 * Width is a multiple of four so no matrix straddles a row boundary, which keeps the
 * shader's texel addressing a simple divide and avoids per-column row recomputation.
 */






/** An instanced item with zero instances draws nothing; it must never reach sorting/validation (a throw blanks the frame). */
function hasDrawableInstances(item: RenderItem): boolean {
  return item.instanceTransforms === undefined || item.instanceTransforms.length > 0;
}

function validateInstanceTransformSource(item: RenderItem): Float32Array | readonly number[] {
  const source = item.instanceTransforms ?? [];
  if (source.length === 0 || source.length % 16 !== 0) {
    throw new RenderDeviceError("Instance transforms must contain one or more mat4 values", "INSTANCING_CONTRACT", {
      label: item.label,
      scalars: source.length
    });
  }
  if (isStaticInstanceTransforms(source) && validatedStaticInstanceTransforms.has(source)) {
    return source;
  }
  if (!isFiniteArrayLike(source)) {
    throw new RenderDeviceError("Instance transforms must contain finite mat4 values", "INSTANCING_CONTRACT", {
      label: item.label
    });
  }
  if (isStaticInstanceTransforms(source)) {
    validatedStaticInstanceTransforms.add(source);
  }
  return source;
}

const sharedPhotometricCaches = new WeakMap<object, NonNullable<ForwardPass["photometricCache"]>>();

export function isFiniteArrayLike(values: ArrayLike<number>): boolean {
  if (values instanceof Float32Array) {
    for (let index = 0; index < values.length; index += 1) {
      const v = values[index]!;
      if (v - v !== 0) return false;
    }
    return true;
  }
  for (let index = 0; index < values.length; index += 1) {
    if (!Number.isFinite(values[index])) return false;
  }
  return true;
}

function isFiniteColor(values: ArrayLike<number>): boolean {
  for (let index = 0; index < values.length; index += 1) {
    const channel = values[index];
    if (!Number.isFinite(channel) || channel < 0 || channel > 1) return false;
  }
  return true;
}

function mat4FromArrayLike(values: ArrayLike<number>, offset: number): Mat4 {
  return [
    values[offset]!, values[offset + 1]!, values[offset + 2]!, values[offset + 3]!,
    values[offset + 4]!, values[offset + 5]!, values[offset + 6]!, values[offset + 7]!,
    values[offset + 8]!, values[offset + 9]!, values[offset + 10]!, values[offset + 11]!,
    values[offset + 12]!, values[offset + 13]!, values[offset + 14]!, values[offset + 15]!
  ];
}

// Internal bridge for the renderer and the contact contributor: the contact-shadow forward guards stay module-private so
// the published declarations of this module are unchanged in a patch release. They are attached to the class under a
// registered symbol (not an export, not part of any entry point); readers cast.
Object.defineProperty(ForwardPass, Symbol.for("@aura3d/rendering:forwardContactGuards"), {
  value: { providersSafe: forwardContactProvidersSafe, frameUnsafeReason: forwardContactFrameUnsafeReason }
});

/** `@aura3d-point-list` in a portable material's WGSL vertex stage: the author accepts one-pixel WebGPU points. */
function declaresWebgpuPointList(material: Material): boolean {
  return material instanceof PortableShaderMaterial && /@aura3d-point-list\b/.test(material.sources.wgsl?.vertex ?? "");
}
