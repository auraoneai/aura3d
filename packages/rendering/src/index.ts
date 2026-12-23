export type {
  BufferUsage,
  BufferUsageHint,
  BufferUploadStats,
  DrawCommand,
  IndexType,
  NativeShaderStages,
  NativeShaderStorageLayout,
  PortableShaderBinding,
  PortableShaderBindingKind,
  PrimitiveTopology,
  RecursiveUniformValue,
  RenderBackendKind,
  RenderBuffer,
  RenderDeviceCapability,
  RenderDevice,
  RenderDeviceDiagnostics,
  RenderDeviceInfo,
  RenderTarget,
  RenderTargetDescriptor,
  RenderShaderProgram,
  ShaderAttributeReflection,
  ShaderReflection,
  ShaderUniformReflection,
  ShaderSources,
  UniformDataValue,
  UniformValue
} from "./RenderDevice";
export type {
  ShaderDataField,
  ShaderDataLayout,
  ShaderDataMemberLayout,
  ShaderDataScalar,
  ShaderDataTarget,
  ShaderDataType,
  ShaderDataValue
} from "./webgpu/ShaderDataLayout";
export { BufferUploadCounter, MockRenderBuffer, MockRenderDevice, MockRenderTarget, MockShaderProgram, RenderDeviceError, getRenderAttachmentIdentity, validateRenderAttachmentAccess, validateRenderTargetDescriptor } from "./RenderDevice";
export type { FramebufferCopyOptions } from "./renderer/FramebufferCopy";
export type { RenderAttachmentIdentity, RenderResourceCopyOptions, RenderResourceReadbackOptions, RenderOutputColorSpace, RenderOutputColorSpaceNegotiation, NativeStorageBinding } from "./RenderDevice";
export {
  buildGpuTargetInventory,
  GPU_TARGET_BUDGET_BYTES,
  resolveGpuTargetOwner,
  spreadGpuTargetInventory
} from "./RenderDevice";
export type { GpuTargetInventory, GpuTargetInventoryEntry, GpuTargetKind, GpuTargetOwner } from "./RenderDevice";
export { createRenderDevice } from "./RenderBackend";
export type { RenderBackendOptions } from "./RenderBackend";
export { WebGL2Device } from "./webgl2/PublicDevice";
export { webGL2MaxTextureSize } from "./RenderBackend";
export type { WebGL2BloomDiagnostics, WebGL2DeviceOptions } from "./WebGL2Device";
export { WebGL2StateCache } from "./WebGL2StateCache";
export type { WebGL2StateCacheDescriptor, WebGL2StateCacheSnapshot, WebGL2StateCacheStats } from "./WebGL2StateCache";
export { MAX_WEBGPU_SKINNING_JOINTS, decideSkinningPalettePath } from "./WebGPUSkinningLimits";
export type { SkinningCpuFallbackReason, SkinningPaletteDecision } from "./WebGPUSkinningLimits";
/*
 * WS-2.2 — TYPE-ONLY. The value moved to `./webgpu` (`@aura3d/rendering/webgpu`).
 *
 * A value re-export here is a static graph edge, so every consumer of this barrel downloaded the
 * ~74 KB WebGPU device even when it only ever asked for `webgl2` — silently undoing the deliberate
 * `await import("./WebGPUDevice")` in `createRenderDevice` one file away. Measured on a one-cube
 * scene: an 18,689-byte gzip chunk on the critical path. A type-only export erases at build time.
 */
export type {
  WebGPUAdapterLike,
  WebGPUBufferDescriptorLike,
  WebGPUBufferLike,
  WebGPUDeviceLike,
  WebGPUDeviceOptions,
  WebGPULike,
  WebGPUQueueLike,
  WebGPUSamplerDescriptorLike
} from "./WebGPUDevice";
export {
  isWebGPURenderTarget,
  runWebGPURenderToTextureProof
} from "./WebGPURenderToTextureProof";
export type {
  WebGPURenderToTextureProof,
  WebGPURenderToTextureProofOptions
} from "./WebGPURenderToTextureProof";
export type { AdvancedRendererSource } from "./advanced-runtime";

export { VertexAttribute, VertexFormat, vertexAttributeComponentBytes } from "./VertexFormat";
export type { VertexAttributeDescriptor, VertexAttributeSemantic, VertexAttributeType, VertexStream, VertexStreamDescriptor, VertexStepMode } from "./VertexFormat";
export { CUSTOM_ATTRIBUTE_LOCATION_POOL, assignCustomAttributeLocations, customAttributeSemantic, isCustomAttributeSemantic } from "./VertexFormat";
export { MAX_UV_SETS, UV_STREAM_SEMANTICS, uvSetShaderAttribute, uvSetStream, vertexFormatHasUvSet } from "./VertexFormat";
export type { UvStreamSemantic } from "./VertexFormat";
export { VertexBuffer } from "./VertexBuffer";
export type { BorrowedWebGLVertexStream } from "./VertexBuffer";
export { radixSort, RadixSortScratch } from "./RadixSort";
export { IndexBuffer } from "./IndexBuffer";
export { Geometry, computeBounds } from "./Geometry";
export { GeometryAttribute } from "./geometry/GeometryAttribute";
export type { GeometryAttributeData, GeometryAttributeSource } from "./geometry/GeometryAttribute";
export type { ObjectLoaderGeometryJSON } from "./geometry/ObjectLoaderGeometry";
export type { BoundingSphere3, GeometryJSON } from "./geometry/GeometryOps";
export type { Bounds3, BoxGeometryOptions, CapsuleGeometryOptions, CylinderGeometryOptions, GeometryDrawRange, GeometryGroup, GeometryMorphTarget, PlaneGeometryOptions, ScreenSpaceLineSegment, TorusGeometryOptions, UVSphereGeometryOptions } from "./Geometry";
export { createPrimitiveGeometry, clearPrimitiveGeometryCache, primitiveGeometryCacheSize } from "./geometry/Primitives";
export type { AuraPrimitiveKind, AuraParityPrimitiveParams } from "./geometry/Primitives";
// Geometry generators retain their existing public signatures and topology contracts.
export { parityMeshToGeometry, resolveCurve3, resolveShape2D, triangulateShape, isClockWise, shapeArea, earcut, Curve3Adapter, computeVertexNormals, computeParityBounds } from "./geometry/Support";
export type { ParityMesh, ParityBounds, ResolvedShape2D } from "./geometry/Support";
export { coneParityMesh, cylinderParityMesh } from "./geometry/Cone";
export type { ConeParityParams, CylinderParityParams } from "./geometry/Cone";
export { circleParityMesh } from "./geometry/Circle";
export type { CircleParityParams } from "./geometry/Circle";
export { ringParityMesh } from "./geometry/Ring";
export type { RingParityParams } from "./geometry/Ring";
export { torusKnotParityMesh } from "./geometry/TorusKnot";
export type { TorusKnotParityParams } from "./geometry/TorusKnot";
export { polyhedronParityMesh, polyhedronParityMeshFromBase } from "./geometry/Polyhedron";
export type { PolyhedronParityParams, PolyhedronVariant } from "./geometry/Polyhedron";
export { roundedBoxParityMesh, boxParityMesh, meshToNonIndexed } from "./geometry/RoundedBox";
export type { RoundedBoxParityParams } from "./geometry/RoundedBox";
export { tubeParityMesh } from "./geometry/Tube";
export type { TubeParityParams } from "./geometry/Tube";
export { latheParityMesh } from "./geometry/Lathe";
export type { LatheParityParams } from "./geometry/Lathe";
export { extrudeParityMesh } from "./geometry/Extrude";
export type { ExtrudeParityParams } from "./geometry/Extrude";
export { shapeParityMesh } from "./geometry/Shape";
export type { ShapeParityParams } from "./geometry/Shape";
export { convexParityMesh } from "./geometry/Convex";
export type { ConvexParityParams, ConvexPointInput } from "./geometry/Convex";
export { edgesParityMesh } from "./geometry/Edges";
export type { EdgesInput } from "./geometry/Edges";
export { wireframeParityMesh, wireframeStrokeGeometry, type WireframeStrokeGeometry } from "./geometry/Wireframe";
export { wireframeGeometryBuildCount, wireframeGeometryFor, wireframeLineIndices } from "./geometry/WireframeGeometry";
export { applyMaterialOpacityState, setMaterialOpacityState, type MaterialOpacityState } from "./forward/OpacityState";
export { MATERIAL_WIREFRAME_PARAM, materialDrawsWireframe, setMaterialWireframe, wireframeRenderItem } from "./forward/WireframeDraw";
export type { WireframeInput } from "./geometry/Wireframe";
export { InstanceBuffer } from "./resources/InstanceBuffer";
export { UniformBlock, FrameUniforms, layoutStd140, uniformBlockGlsl, AURA_FRAME_BINDING, AURA_LIGHTS_BINDING } from "./resources/UniformBlock";
export type { Std140Field, Std140Layout } from "./resources/UniformBlock";
export { normalizeProgramFeatures, DEFAULT_PROGRAM_FEATURES, totalLightCount } from "./program/ProgramFeatures";
export { programKey } from "./program/ProgramKey";
export { generateProgramImpl, registerProgramWgslEmitter, programDegradationLog, GENERATED_PROGRAM_MARKER } from "./program/ProgramGeneratorCore";
export type { ProgramDegradation, GenerateProgramOptions } from "./program/ProgramGeneratorCore";
export { ProgramCache, subscribeProgramReadiness } from "./program/ProgramCache";
export { ProgramWarmup, collectWarmupFeatures } from "./program/ProgramWarmup";
export type { WarmupInput, WarmupResult } from "./program/ProgramWarmup";
export { defaultProgramFeatures, materialFeatureWarning, materialUsesGeneratedProgram, materialRoutesToGeneratedProgram, ALLOWLIST_PROGRAM_SHADERS } from "./program/MaterialFeatures";
export type { ProjectedSpotResource } from "./lighting/ProjectedSpotBindings";
export { qrCoreGeneratorOn, qrCoreOutputOn, qrE3CompilerLightingOn, rendererProgramCache, rendererProgramCachePeek, rendererAuraFrame, rendererOutputPass, setRendererProgramDegradationSink } from "./renderer/qrSubFlags";
export { createPrd06ProgramCacheWarmup, type Prd06ShaderWarmupOptions } from "./renderer/Prd06ShaderWarmup";
export { resolveHdrGradeUniforms, applyHdrGrade, type HdrGradeUniforms, type HdrGradeInput } from "./renderer/hdrGradeUniforms";
export { preloadLegacySmaa, legacySmaaLoaded } from "./webgl2/legacySmaaModules";
export { OutputPass } from "./output/OutputPass";
export { createHdrTarget, ensureHdrTarget, type HdrTargetOptions } from "./output/HdrTarget";
export {
  OUTPUT_VERTEX_GLSL,
  OUTPUT_FRAGMENT_PROLOGUE_GLSL,
  OUTPUT_FRAGMENT_EPILOGUE_GLSL,
  TONE_MAPPING_OPERATORS_GLSL,
  TONE_MAP_OPERATOR_FUNCTIONS,
  outputFragmentGlsl
} from "./output/ToneMappingOperators.glsl";
export { InterleavedTransparentPass, mergeTransparentSegments, type TransparentEngineItem } from "./renderer/InterleavedTransparentPass";
export { SceneDepthCopyPass, ensureSceneDepthCopyTarget } from "./renderer/SceneDepthCopyPass";
export { blendQueueForState, blendStateIsTransparent, blendModeDefaultDepthWrite, blendEquationName, QUEUE_BY_MODE } from "./BlendModes";
export type { BlendQueue } from "./BlendModes";
export { ResolutionGovernor, RESOLUTION_GOVERNOR_STEP, RESOLUTION_GOVERNOR_DOWN_FACTOR, RESOLUTION_GOVERNOR_UP_FACTOR } from "./ResolutionGovernor";
export type { ResolutionGovernorOptions } from "./ResolutionGovernor";
export { CanvasTarget, XRRenderTarget } from "./DisplayTargets";
export { resolveCanvasPixelRatio, resolveCanvasContextAttributes, watchDevicePixelRatio } from "./renderer/PixelRatio";
export type { AuraResolutionOptions, AuraCanvasContextAttributes } from "./renderer/PixelRatio";
export { applyMorphTargets, computeMorphTargetEnvelopeBounds, computeMorphTargetWeightedBounds } from "./MorphTarget";
export type { MorphTargetDelta } from "./MorphTarget";
export { morphTargetsToAbsolute, morphTargetsToRelative } from "./MorphTargetModes";
export type { MorphTargetBase } from "./MorphTargetModes";
export { computeAnimatedSkinnedBoundsUnion, computeSkinnedGeometryBounds, computeSkinnedMorphTargetEnvelopeBounds, computeSkinnedMorphTargetWeightedBounds } from "./SkinningBounds";
export type { SkinningBoundsPalette } from "./SkinningBounds";
export { Texture, bytesPerPixel, compressedBlockByteLength, compressedTextureByteLength, isCompressedTextureFormat } from "./Texture";
export type { TextureColorSpace, TextureCompressedFormat, TextureCubeFace, TextureCubeFaceDescriptor, TextureCubeFaceLevel, TextureDescriptor, TextureDimension, TextureFormat, TextureMipLevel, TextureMipLevelDescriptor, TextureMipUpdateOptions, TexturePixelData, TextureUpdateRegion, TextureUsage } from "./Texture";
export {
  createEnvironmentMapResourceSet,
  decodeRgba8EnvironmentToLinear,
  decodeRgbeEnvironmentMap,
  encodeLinearHdrEnvironmentToRgba8,
  encodeLinearHdrEnvironmentToRgba16f,
  generateApproximateBrdfLutPixels,
  generateDiffuseIrradianceRgba8,
  generateRgba8EnvironmentMipLevels,
  generateRgba16fEnvironmentMipLevels,
  generateRgba16fDiffuseIrradianceMipLevel,
  generateRgba16fSpecularPrefilterMipLevels,
  generateSpecularPrefilterMipLevels,
  linearChannelToSrgb,
  srgbChannelToLinear
} from "./EnvironmentMapResources";
export {
  convolveEnvironmentIrradiance,
  evaluateShIrradiance,
  prefilterGgxEnvironmentLevels,
  projectEnvironmentIrradianceSh,
  specularPrefilterLevelRoughness
} from "./SpecularPrefilter";
export type {
  GgxPrefilteredEnvironmentLevel,
  GgxSpecularPrefilterOptions,
  LinearHdrEnvironmentMapOutput,
  ShIrradianceCoefficients
} from "./SpecularPrefilter";
export {
  createEnvironmentCapabilityReport,
  createEnvironmentFogProfile,
  createEnvironmentPreset,
  createEnvironmentStage,
  createEnvironmentUnsupportedRequestDisclosures,
  createInfiniteGroundGrid,
  applyEnvironmentFogToColor,
  createProceduralSkyDome,
  listEnvironmentCapabilities,
  sampleEnvironmentFogFactor
} from "./EnvironmentPlatform";
export type {
  EnvironmentCapability,
  EnvironmentCapabilityId,
  EnvironmentCapabilityReport,
  EnvironmentCapabilityStatus,
  EnvironmentFeatureRequest,
  EnvironmentFogInput,
  EnvironmentFogMode,
  EnvironmentFogOptions,
  EnvironmentFogPresetId,
  EnvironmentFogProfile,
  EnvironmentFogTelemetry,
  EnvironmentFogUniforms,
  EnvironmentPreset,
  EnvironmentPresetBackground,
  EnvironmentPresetGround,
  EnvironmentPresetLighting,
  EnvironmentPresetOptions,
  EnvironmentPresetType,
  EnvironmentStage,
  EnvironmentStageOptions,
  EnvironmentStagePresetId,
  EnvironmentUnsupportedRequestDisclosure,
  EnvironmentUnsupportedRequestDisclosureOptions
} from "./EnvironmentPlatform";
export {
  createEnvironmentPresetReport,
  createNamedEnvironmentPreset,
  listNamedEnvironmentPresets
} from "./EnvironmentPreset";
export type {
  EnvironmentPresetReport,
  NamedEnvironmentPresetDescriptor,
  NamedEnvironmentPresetId
} from "./EnvironmentPreset";
export {
  composeEnvironmentLighting
} from "./EnvironmentLighting";
export type {
  EnvironmentLightingCompositionOptions
} from "./EnvironmentLighting";
export {
  EXTERNAL_PARITY_TEXTURE_COLOR_POLICY,
  convertColorPrimaries,
  convertColorSpace,
  convertManagedColor,
  convertManagedTextureColor,
  createColorConversionSamples,
  createExternalParityColorManagementPolicy,
  decodeColorTransfer,
  encodeColorTransfer,
  linearToSrgbChannel,
  srgbToLinearChannel,
  transformColorForOutput,
  validateTextureColorSpace
} from "./ColorManagement";
export type {
  A3DColorConversionSample,
  A3DColorGamutMapping,
  A3DColorManagementPolicy,
  A3DColorOutputOptions,
  A3DColorPrimaries,
  A3DColorSpace,
  A3DColorToneMapping,
  A3DColorTransfer,
  A3DAlphaMode,
  A3DManagedColorConversionOptions,
  A3DManagedColorSpace,
  A3DTextureColorSpaceValidation,
  A3DTextureSemantic
} from "./ColorManagement";
export {
  applyExternalParityToneMappingPreset,
  createExternalParityToneMappingPolicy,
  listExternalParityToneMappingPresets,
  toneMapExternalParityHdrPixels,
  toneMapExternalParityPixels
} from "./ToneMapping";
export type {
  ExternalParityToneMappingIntent,
  ExternalParityToneMappingPolicy
} from "./ToneMapping";
export {
  analyzeExternalParityExposure,
  createExternalParityExposurePolicy
} from "./Exposure";
export type {
  ExternalParityExposureAnalysis,
  ExternalParityExposurePolicy
} from "./Exposure";
export {
  createExternalParityHdrPipeline,
  executeExternalParityToneMapPass
} from "./HDRRenderPipeline";
export type {
  ExternalParityHdrPipeline,
  ExternalParityHdrPipelineDescriptor,
  ExternalParityHdrPipelineMode,
  ExternalParityHdrRenderTargetFormat
} from "./HDRRenderPipeline";
export {
  createRendererVisualPipelineReport,
  evaluateRendererCanvasBacking,
  evaluateRendererCaptureQuality,
  evaluateRendererFrameCadence,
  evaluateRendererScreenshotConsistency
} from "./RendererVisualPipelineReport";
export type {
  RendererCanvasBackingInput,
  RendererCanvasBackingReport,
  RendererCaptureQualityInput,
  RendererCaptureQualityReport,
  RendererFrameCadenceInput,
  RendererFrameCadenceReport,
  RendererScreenshotConsistencyInput,
  RendererScreenshotConsistencyReport,
  RendererUnsupportedVisualCapability,
  RendererVisualColorReport,
  RendererVisualHdrTargetReport,
  RendererVisualPipelineReport,
  RendererVisualPipelineReportOptions,
  RendererVisualPipelineStatus,
  RendererVisualPostprocessDescriptor,
  RendererVisualPostprocessPassName,
  RendererVisualPostprocessReport,
  RendererVisualTargetFormat,
  RendererVisualToneMappingReport
} from "./RendererVisualPipelineReport";
export {
  EXTERNAL_PARITY_REQUIRED_DEBUG_VIEWS,
  createExternalParityDebugView,
  createExternalParityDebugViewSet,
  encodeLinearDebugColor
} from "./RenderDebugViews";
export type {
  ExternalParityDebugViewInput,
  ExternalParityDebugViewResult,
  ExternalParityRenderDebugView
} from "./RenderDebugViews";
export {
  createExternalParityBrdfLut
} from "./BRDFLut";
export type { ExternalParityBrdfLut } from "./BRDFLut";
export {
  createExternalParityPmrem
} from "./PMREM";
export type { ExternalParityPmrem, ExternalParityPmremLevel } from "./PMREM";
export {
  resolveVolumetricFog,
  resolveVolumetricQuality,
  selectVolumetricLight,
  volumetricLightDirection
} from "./VolumetricFog";
export type {
  VolumetricFogEffectParams,
  VolumetricFogQuality,
  VolumetricFogResolution,
  VolumetricQualityResolution
} from "./VolumetricFog";
export {
  createExternalParityIblResources
} from "./IBL";
export type { ExternalParityIblOptions, ExternalParityIblResourceSet } from "./IBL";
export {
  createExternalParityEnvironmentPipeline,
  listExternalParityEnvironmentTargets
} from "./EnvironmentPipeline";
export type {
  ExternalParityEnvironmentPipeline,
  ExternalParityEnvironmentPipelineOptions,
  ExternalParityEnvironmentTarget
} from "./EnvironmentPipeline";
export {
  EXTERNAL_PARITY_MATERIAL_EXTENSION_SUPPORT,
  analyzeMaterialExtensionCombination,
  createExternalParityMaterialExtensionDiagnostics,
  getExternalParityMaterialExtensionState
} from "./materials/MaterialExtensions";
export type {
  ExternalParityMaterialExtension,
  ExternalParityMaterialExtensionState,
  MaterialExtensionCombinationOptions,
  MaterialExtensionCombinationDiagnostics
} from "./materials/MaterialExtensions";
export {
  EXTERNAL_PARITY_PHYSICAL_MATERIAL_MATRIX,
  ExternalParityPhysicalMaterial,
  analyzeExternalParityMaterialMatrix,
  createExternalParityPhysicalMaterial
} from "./materials/PhysicalMaterial";
export type {
  ExternalParityMaterialKind,
  ExternalParityPhysicalMaterialAnalysis,
  ExternalParityPhysicalMaterialDescriptor
} from "./materials/PhysicalMaterial";
export {
  sortExternalParityAlphaItems
} from "./materials/AlphaSorting";
export type { ExternalParityAlphaSortItem } from "./materials/AlphaSorting";
export { createExternalParityContactShadow } from "./shadows/ContactShadows";
export type { ExternalParityContactShadow, ExternalParityContactShadowOptions } from "./shadows/ContactShadows";
export { createExternalParityCascadedShadowPipeline } from "./shadows/CascadedShadowPipeline";
export type { ExternalParityCascadeDescriptor, ExternalParityCascadedShadowPipeline } from "./shadows/CascadedShadowPipeline";
export { createExternalParityShadowDebugViews } from "./shadows/ShadowDebugViews";
export type { ExternalParityShadowDebugView } from "./shadows/ShadowDebugViews";
export { createExternalParityBloomEvidence, runExternalParityBloom } from "./postprocess/BloomPass";
export type { ExternalParityBloomEvidence } from "./postprocess/BloomPass";
export { createExternalParityDepthBinding, runExternalParitySSAO } from "./postprocess/SSAOPass";
export { runExternalParityDepthOfField } from "./postprocess/DepthOfFieldPass";
export { runExternalParityColorGrade } from "./postprocess/ColorGradingPass";
export type { ExternalParityColorGradePreset } from "./postprocess/ColorGradingPass";
export { smaaPixels, smaaEdgeModeIndex, validateSmaaOptions } from "./reference/SmaaPixels";
export type { SmaaEdgeMode, SmaaOptions, SmaaResult } from "./reference/SmaaPixels";
export { PostProcessComposer, createPostProcessCapabilityReport } from "./postprocess/EffectComposer";
export type { PostGraphReport, PostInsertAt, PostPassDescriptor, PostPipelineOptions, PostSpace } from "./contracts/post";
export type { NativePostEffect } from "./post/NativeEffectShaders";
export { customPostPassProgramsSettled, prepareCustomPostPassPrograms } from "./post/CustomPassReadiness";
export {
  bloomPyramidCompositeGain,
  normalizeBloomQualityPreset,
  resolveBloomPyramidPlan,
} from "./postprocess/NativeBloomPyramid";
export type {
  BloomPyramidMip,
  BloomPyramidPlan,
  BloomQualityPreset,
} from "./postprocess/NativeBloomPyramid";
export type {
  PostProcessCapabilityReport,
  PostProcessComposerDiagnostics,
  PostProcessComposerOptions,
  PostProcessComposerPass,
  PostProcessComposerRenderOptions,
  PostProcessUnsupportedEffect
} from "./postprocess/EffectComposer";
export { CINEMATIC_POSTPROCESS_EFFECT_IDS, analyzeCinematicPostprocessClarity, createCinematicDiagnosticsReport } from "./postprocess/CinematicDiagnostics";
export type {
  CinematicCapabilityArea,
  CinematicCapabilityEntry,
  CinematicCapabilityStatus,
  CinematicDiagnosticId,
  CinematicDiagnosticsBackendInfo,
  CinematicDiagnosticsReport,
  CinematicPostprocessClarityFinding,
  CinematicPostprocessClarityFindingId,
  CinematicPostprocessClarityInput,
  CinematicPostprocessClarityReport,
  CinematicPostprocessClaritySeverity,
  CinematicPostprocessClarityStatus,
  CinematicPostprocessFrameMetrics,
  CinematicPostprocessPipelineDescriptor,
  CinematicPostProcessEffectId
} from "./postprocess/CinematicDiagnostics";
export { createRendererStats } from "./performance/RendererStats";
export type { RendererStats, RendererStatsInput } from "./performance/RendererStats";
export { evaluateResourceBudget } from "./performance/ResourceBudget";
export type { ResourceBudget, ResourceBudgetReport, ResourceBudgetUsage } from "./performance/ResourceBudget";
export { sortRenderItems, sortRenderQueueItems } from "./performance/RenderItemSorting";
export type {
  SortableRenderItem,
  RenderQueueBucket,
  RenderQueueComparator,
  RenderQueuePlan,
  RenderQueueSortDiagnostics,
  RenderQueueSortItem,
  RenderQueueSortOptions,
  RenderQueueSortOptionsFor
} from "./performance/RenderItemSorting";
export { createDefaultPerformanceLodLevels, selectPerformanceLodLevel } from "./performance/LOD";
export type { PerformanceLodLevel } from "./performance/LOD";
export type {
  BrdfLutDescriptor,
  DiffuseIrradianceGenerationOptions,
  EnvironmentColorSpace,
  EnvironmentHdrEncodeOptions,
  EnvironmentInputEncoding,
  EnvironmentMapResourceInput,
  EnvironmentMapResourceSet,
  EnvironmentMipGenerationOptions,
  EnvironmentResourceSetOptions,
  EnvironmentToneMappingOperator,
  LinearHdrEnvironmentMapSource,
  Rgba8EnvironmentMapSource,
  RgbeEnvironmentMapSource
} from "./EnvironmentMapResources";
export { auraWrapMode, DEFAULT_SAMPLER_ANISOTROPY, resolveSamplerAnisotropy, SAMPLER_ANISOTROPY_STEPS, Sampler, threeToMagFilter, threeToMinFilter, threeToWrapMode } from "./Sampler";
export type { SamplerAnisotropyRequest, SamplerAnisotropyResolution, SamplerDescriptor, TextureAddressMode, TextureFilter, TextureMagFilter, TextureMinFilter } from "./Sampler";
export { UniformsGroup, UniformsLib } from "./UniformsGroup";
export type { UniformGroupField, UniformGroupValue } from "./UniformsGroup";
export { UniformLayout } from "./UniformLayout";
export type { UniformFieldDescriptor, UniformFieldLayout, UniformFieldType } from "./UniformLayout";
export { depthBindings, depthBindingError, isDepthBindingKind } from "./DepthBinding";
export type { DepthBindingKind, DepthAttachmentDescriptor } from "./DepthBinding";
export { isTextureBinding, TextureBinding } from "./TextureBinding";
export type { TextureBindingDescriptor, TextureBindingValidation, TextureTransformDescriptor } from "./TextureBinding";
/*
 * WS-3.4 — `./threejs-compatibility` is deleted, not re-exported from somewhere else.
 *
 * 49 files / 1,033 lines of bookkeeping objects that reported success without touching a GPU. It had no
 * device, no context and no draw call, and three of its outputs were fabricated:
 *
 *   SceneRenderer.ts:19-33   returned a hardcoded { meshes: 72, instances: 12000, skinnedMeshes: 4 }
 *   ThreeCompatRenderer:44   captureScreenshot() returned a URI string — there was never an image
 *   ThreeCompatRenderer:48   handleDeviceLost() set lost = true then immediately false, so it ALWAYS
 *                            reported { recovered: true }
 *
 * Its unit test asserted `canClaimRendererBreadth === true` and `instances >= 10000` against those
 * constants: a test that could not fail. Ten 4-line facade apps existed to give it a consumer, which is how
 * it satisfied the "parity requires a consumer" rule.
 *
 * `packages/three-compat/` was a DIFFERENT thing and is now deleted (PRD-15 T6.2); its migration
 * surface lives in `aura3d migrate three` (packages/aura3d-cli/src/migrate-three/).
 * `packages/animation/src/threejs-compatibility/` is also different and also real: it holds
 * `AnimationMixerThreeCompat`, `SkeletonThreeCompat` and `MorphTargetMixerThreeCompat`, the symbols WS-1.6
 * found the parity generator was failing to grep. Only the rendering one was fabricated.
 *
 * Retrievable from git history; recorded in `docs/archive/docs/architecture/2.0-removals.md`.
 */
export {
  ProductionWebGL2Renderer,
  ProductionRuntimeRenderer,
  ProductionWebGPURenderer,
  analyzePixels,
  bindTransmissionBackdropCapture,
  createSceneColorMipLevels,
  createTransmissionBackdropSource,
  createContactShadowPass,
  createProductionOrbitControlPreset,
  createDualProbeEnvironmentLightingResources,
  createProductionEnvironmentLightingResources,
  createProductionPbrHdrPipelineFromLinear,
  createProductionPbrHdrPipelineFromRadiance,
  createProductionToneMappingPolicy,
  createProductionWebGPUReport,
  describeWebGPULostDevice,
  resolveProductionRuntimeRendererBackend,
  screenWebGPURenderBundlePrototype,
  WEBGPU_PARITY_PLAN,
  loadProductionHdrEnvironmentFile,
  loadProductionHdrEnvironment,
  normalizeTransmissionBackdropCapture,
  parseProductionRadianceHDR,
  rendererFeatureReport,
  rendererInteractiveFeatureReport,
  rendererProofCapture,
  rendererShadowReport,
  validateProductionRendererInput,
  summarizeProductionAnimationWorkflow,
  summarizeProductionProductionProof,
  summarizeProductionWebGL2Proof
} from "./production-runtime";
export type {
  ProductionAnimationMetadataInput,
  ProductionAnimationWorkflowSummary,
  DualProbeEnvironmentLightingOptions,
  ProductionOrbitControlPreset,
  ProductionEnvironmentLightingResources,
  ProductionHdrEnvironmentLoaderOptions,
  ProductionHdrEnvironmentFileLoaderOptions,
  ProductionHdrEnvironmentFileSource,
  ProductionLoadedHdrEnvironment,
  ProductionImportedAssetRenderMetadata,
  ProductionPbrHdrPipeline,
  ProductionPbrHdrPipelineOptions,
  ProductionPixelMetrics,
  ProductionProductionRenderer,
  ProductionRadianceHDR,
  ProductionRenderProof,
  ProductionRendererBackend,
  ProductionRendererFeature,
  ProductionRendererFeatureState,
  ProductionRendererInput,
  RendererTimingDiagnostics,
  ProductionToneMappingOperator,
  ProductionToneMappingPolicy,
  ProductionWebGPUAdapterLike,
  ProductionWebGPULike,
  ProductionWebGPUReport,
  ProductionWebGPUStatus,
  ContactShadowPassDiagnostics,
  ProductionRuntimeRendererBackendPreference,
  ProductionRuntimeRendererBackendSelection,
  ProductionRuntimeRendererOptions,
  ProductionWebGL2RendererOptions,
  ProductionWebGPURendererOptions,
  WebGPULostDeviceReport,
  WebGPUParityFeatureId,
  WebGPUParityFeatureRow,
  WebGPUParityFeatureStatus,
  WebGPURenderBundlePrototype,
  RuntimeParityTransmissionBackdropCaptureOptions,
  RuntimeParityTransmissionBackdropCaptureProof,
  TransmissionBackdropSource
} from "./production-runtime";

export { compileShaderTemplate, type ShaderTemplateStages } from "./ShaderTemplateCompiler";
export { ShaderModule } from "./ShaderModule";
export { assertPortableUniformData, PortableShaderCompilationError, PortableShaderMaterial } from "./PortableShaderMaterial";
export { DepthPreviewMaterial, depthPreviewValue, resolveDepthPreviewMaterialOptions } from "./DepthPreviewMaterial";
export type { DepthPreviewMaterialOptions, ResolvedDepthPreviewMaterialOptions } from "./DepthPreviewMaterial";
export type {
  PortableShaderCompilationResult,
  PortableShaderMaterialOptions,
  PortableShaderSources,
  PortableShaderStagePair,
  PortableShaderUniform,
  PortableShaderUniformDescriptor
} from "./PortableShaderMaterial";
export { RenderPipeline } from "./RenderPipeline";
export type { PipelineDrawDescriptor, RenderPipelineDescriptor } from "./RenderPipeline";
export { ShaderPreprocessor } from "./ShaderPreprocessor";
export type { ShaderPreprocessOptions, ShaderPreprocessResult, ShaderSourceMapEntry } from "./ShaderPreprocessor";
export {
  DEFAULT_DEPTH_SHADER_MARKER,
  DEFAULT_DEPTH_SHADER_NAME,
  DEFAULT_ENVIRONMENT_BACKGROUND_SHADER_MARKER,
  DEFAULT_ENVIRONMENT_BACKGROUND_SHADER_NAME,
  DEFAULT_INSTANCED_PBR_SHADER_MARKER,
  DEFAULT_INSTANCED_PBR_SHADER_NAME,
  DEFAULT_INSTANCED_UNLIT_SHADER_MARKER,
  DEFAULT_INSTANCED_UNLIT_SHADER_NAME,
  DEFAULT_MORPH_UNLIT_SHADER_MARKER,
  DEFAULT_MORPH_UNLIT_SHADER_NAME,
  DEFAULT_NORMAL_MAPPED_PBR_SHADER_MARKER,
  DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME,
  DEFAULT_TEXTURED_PBR_CLEARCOAT_SPECULAR_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_CLEARCOAT_TRANSMISSION_VOLUME_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_CLEARCOAT_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_IRIDESCENCE_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_SHADER_MARKER,
  DEFAULT_TEXTURED_PBR_SHADER_NAME,
  DEFAULT_TEXTURED_PBR_SPECULAR_SHEEN_ANISOTROPY_IRIDESCENCE_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_SPECULAR_SHEEN_ANISOTROPY_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_TRANSMISSION_VOLUME_TEXTURES_VARIANT,
  DEFAULT_SKINNED_LIT_SHADER_MARKER,
  DEFAULT_SCREEN_SPACE_LINE_SHADER_MARKER,
  DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME,
  DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_MARKER,
  DEFAULT_SKINNED_LIT_EIGHT_INFLUENCE_SHADER_NAME,
  DEFAULT_SKINNED_LIT_SHADER_NAME,
  DEFAULT_SKINNED_UNLIT_SHADER_MARKER,
  DEFAULT_SKINNED_UNLIT_EIGHT_INFLUENCE_SHADER_MARKER,
  DEFAULT_SKINNED_UNLIT_EIGHT_INFLUENCE_SHADER_NAME,
  DEFAULT_SKINNED_UNLIT_SHADER_NAME,
  DEFAULT_TEXTURED_UNLIT_SHADER_MARKER,
  DEFAULT_TEXTURED_UNLIT_SHADER_NAME,
  DEFAULT_UNLIT_SHADER_MARKER,
  DEFAULT_UNLIT_SHADER_NAME,
  ShaderLibrary,
  createDefaultShaderLibrary,
  // threejs-parity SH-10 (L1): public mutable `#include` chunk registry.
  registerShaderChunk,
  globalShaderChunkRevision,
  globalShaderChunkNames,
  // SH-02: the engine adapter's process-wide portable shader-source store.
  registerGlobalShaderSource,
  unregisterGlobalShaderSource,
  globalShaderSource,
  globalShaderChunkEntries,
  globalShaderWgslChunkSource
} from "./ShaderLibrary";
export type { CompiledShaderSource, ShaderSourcePair } from "./ShaderLibrary";
export type { ShaderVariantDescriptor, ShaderTemplateDescriptor, ShaderOutputHook } from "./ShaderLibrary";
export { UniformsUtils, cloneUniforms, mergeUniforms } from "./UniformsUtils";
export type { UniformSet, UniformSetValue, UniformCollisionPolicy } from "./UniformsUtils";
export { MAX_UNIFORM_SKINNING_JOINTS, SHADER_CHUNKS, validateShaderChunks } from "./ShaderChunks";
export type { ShaderChunk } from "./ShaderChunks";
export { A3D_AUTHOR_GLSL_CHUNKS, A3D_AUTHOR_GLSL_CHUNK_NAMES, type A3dAuthorGlslChunk } from "./shaders/chunks/author";
export { A3D_AUTHOR_WGSL_CHUNKS, A3D_SCENE_WGSL, A3D_SHADOW_WGSL } from "./shaders/chunks/author/shadow.wgsl";

export { DEFAULT_RENDER_STATE, Material, validateRenderState } from "./Material";
export type {
  CullMode,
  DepthCompare,
  MaterialDescriptor,
  MaterialUniformDescriptor,
  MaterialUniformKind,
  RenderState
} from "./Material";
export { cloneMaterialUniformValue, materialUniformValuesEqual, MaterialInstance } from "./MaterialInstance";
export { MaterialBinding, MaterialBindingError } from "./MaterialBinding";
export type { MaterialBindingResult } from "./MaterialBinding";
export { UnlitMaterial } from "./UnlitMaterial";
export type { UnlitMaterialOptions } from "./UnlitMaterial";
export { InstancedUnlitMaterial, MAX_INSTANCED_UNLIT_INSTANCES } from "./InstancedUnlitMaterial";
export type { InstancedUnlitMaterialOptions } from "./InstancedUnlitMaterial";
export { InstancedPBRMaterial, MAX_INSTANCED_PBR_INSTANCES } from "./InstancedPBRMaterial";
export type { InstancedPBRMaterialOptions } from "./InstancedPBRMaterial";
export { TexturedUnlitMaterial } from "./TexturedUnlitMaterial";
export type { TexturedUnlitMaterialOptions } from "./TexturedUnlitMaterial";
export { ScreenSpaceLineMaterial } from "./ScreenSpaceLineMaterial";
export type { ScreenSpaceLineCap, ScreenSpaceLineMaterialOptions } from "./ScreenSpaceLineMaterial";
export { MAX_DATA_TEXTURE_SKINNING_JOINTS, SkinnedUnlitMaterial } from "./SkinnedUnlitMaterial";
export type { SkinnedUnlitMaterialOptions } from "./SkinnedUnlitMaterial";
export { SkinnedLitMaterial } from "./SkinnedLitMaterial";
export type { SkinnedLitMaterialOptions } from "./SkinnedLitMaterial";
export { MorphUnlitMaterial } from "./MorphUnlitMaterial";
export type { MorphUnlitMaterialOptions } from "./MorphUnlitMaterial";
export { DEFAULT_PBR_SHADER_MARKER, DEFAULT_PBR_SHADER_NAME, PBRMaterial } from "./PBRMaterial";
export { diffuseCharacterFrame, createCharacterDiffusionPasses } from "./post/CharacterDiffusion";
export { cappedTextureDimensions, decompressTexture } from "./TextureDecompress";
export type { DecompressTextureOptions, DecompressedTextureResult } from "./TextureDecompress";
export type { CharacterDiffusionInput, CharacterDiffusionResult, CharacterDiffusionPlanes } from "./post/CharacterDiffusion";
export { hairCoverageMips, resolveHairOptics, resolveSkinOptics, skinTransmittance } from "./materials/CharacterSurface";
export type { CharacterSurface, SkinOptics, HairOptics, CharacterRgb } from "./materials/CharacterSurface";
export type { PBRMaterialOptions } from "./PBRMaterial";
export { DEFAULT_PBR_ENVIRONMENT_INTENSITY, DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP } from "./PBRLightingDefaults";
export { NormalMappedPBRMaterial } from "./NormalMappedPBRMaterial";
export type { NormalMappedPBRMaterialOptions } from "./NormalMappedPBRMaterial";
export {
  TexturedPBRMaterial,
  isTexturedPbrTextureSlotShaderActive,
  texturedPbrShaderActiveTextureSlots
} from "./TexturedPBRMaterial";
export type { TexturedPBRMaterialOptions, TexturedPBRTextureSlot } from "./TexturedPBRMaterial";
export {
  MaterialPresetRegistry,
  createPhysicalMaterialPreset,
  defaultMaterialPresets,
  listPhysicalMaterialPresets,
  physicalMaterialPresetDescriptor
} from "./MaterialPresets";
export type {
  MaterialFactory,
  MaterialPresetDescriptor,
  MaterialPresetKind,
  MaterialPresetOptions,
  PhysicalMaterialPresetDescriptor,
  PhysicalMaterialPresetName
} from "./MaterialPresets";

export { BaseRenderPass } from "./RenderPass";
export type { RenderPass, RenderPassContext } from "./RenderPass";
export { ENVIRONMENT_BACKGROUND_COLOR_RESOURCE, EnvironmentBackgroundPass, createEnvironmentBackgroundUniforms } from "./EnvironmentBackgroundPass";
export type { EnvironmentBackgroundEncoding, EnvironmentBackgroundOptions, EnvironmentBackgroundProjection } from "./EnvironmentBackgroundPass";
export {
  ENVIRONMENT_BACKGROUND_CUBE_FACES,
  createCubemapEnvironmentBackgroundOptions,
  createEquirectEnvironmentBackgroundOptions,
  validateEnvironmentBackgroundResourceOptions
} from "./EnvironmentBackgroundResources";
export type {
  CubemapEnvironmentBackgroundFacePixels,
  CubemapEnvironmentBackgroundResourceOptions,
  EnvironmentBackgroundPixelFormat,
  EnvironmentBackgroundResourceOptions,
  EquirectEnvironmentBackgroundResourceOptions
} from "./EnvironmentBackgroundResources";
export { RenderGraph } from "./RenderGraph";
export type { RenderGraphPlan, RenderGraphResourceLifetime } from "./RenderGraph";
export { buildRenderDebugOverlaySnapshot, captureRenderDebugIssue, formatRenderDebugIssue } from "./RendererDebugOverlay";
export type { RenderDebugIssue, RenderDebugIssueKind, RenderDebugOverlaySnapshot } from "./RendererDebugOverlay";
export { RendererTimingCollector, createCpuFallbackGpuTimingBackend, createImmediateGpuTimingBackend, createWebGL2GpuTimingBackend } from "./RendererTiming";
export type {
  RendererGpuTimingBackend,
  RendererGpuTimingResult,
  RendererGpuTimingToken,
  RendererTimingCollectorOptions,
  RendererTimingSample,
  RendererTimingSampleSource,
  RendererTimingSnapshot
} from "./RendererTiming";
export { authoredLineOffset, buildShaderFailure, describeShaderFailure, reportShaderFailure, clearShaderFailures, formatShaderFailure, getShaderFailures, isShaderFailureError, parseShaderLog, recordShaderFailure, resolveShaderFailureMode, setShaderFailureMode, sourceWindow, ShaderFailureStore, createShaderFailureStore, shaderFailureStoreFor, bindShaderFailureStore, sanitizeShaderDiagnosticText, type ShaderFailureCode, type ShaderFailureLocation, type ShaderFailureMode, type ShaderFailureRecord, type ShaderFailureSourceLine, type ShaderFailureSources } from "./ShaderFailures";
export { ForwardPass, SkinningPaletteUploadManager, applyForwardSpotShadowMapUniforms, forwardPassFeatureAxes, splitForwardItems, forwardItemBucket, type ForwardBucket } from "./ForwardPass";
export { MAX_GPU_INSTANCES, MAX_GPU_MORPH_TARGETS, MAX_GPU_MORPH_VERTICES, MAX_SKINNING_JOINTS } from "./ForwardPass";
export { releaseMorphScratchGeometry } from "./ForwardPass";
export { ensureMorphTargetTexture, releaseMorphTargetTexture, morphTextureDiagnostics } from "./shaders/deform/forwardFeature.js";
export {
  createSpotShadowProjection,
  defaultSpotShadowKernel,
  projectSpotShadowUv,
  resolveSpotShadowFactor,
  selectSpotShadowAtlasTier,
} from "./shadows/SpotShadowMaps";
export type { ForwardSpotShadowMapOptions, SpotShadowAtlasTier, SpotShadowFactorInput, SpotShadowProjection } from "./shadows/SpotShadowMaps";
export {
  computeShimmerScore,
  createCascadeBiasTable,
  selectCascadeWithHysteresis,
} from "./shadows/CascadeHysteresis";
export type { CascadeBiasTableEntry, CascadeHysteresisInput, HysteresisCascadeSplit, ShimmerSample, ShimmerScore } from "./shadows/CascadeHysteresis";
export { createShadowAtlasPlan } from "./ShadowMap";
export type { ShadowAtlasFallback, ShadowAtlasPlan, ShadowAtlasPlanRequest } from "./ShadowMap";
export {
  createContactTelemetryFrame,
  resolveContactDarkening,
  resolveDepthAwareContactRadius,
} from "./shadows/ContactShadows";
export type { ContactDarkeningSample, ContactOccluder, ContactReceiverSample, ContactTelemetryFrame } from "./shadows/ContactShadows";
export {
  computeObliqueClipProjection,
  computePlanarMirrorCamera,
  computePlanarViewMatrix,
  createPlanarProjectionMatrix,
  createSsrPassDescriptor,
  GlassRefractionCapture,
  multiplyPlanarMatrices,
  PlanarReflectionCapture,
  resolveGlassRefractionParams,
  resolveWaterReflectionRefraction,
} from "./PlanarReflection";
export type {
  GlassRefractionCaptureOptions,
  GlassRefractionCaptureResult,
  GlassRefractionParams,
  GlassRefractionSceneRenderer,
  ObliqueClipProjection,
  PlanarMirrorCamera,
  PlanarReflectionCaptureOptions,
  PlanarReflectionCaptureResult,
  PlanarReflectionFrame,
  PlanarReflectionSceneRenderer,
  SsrPassDescriptor,
  WaterReflectionRefractionParams
} from "./PlanarReflection";
export {
  consolidateBatchedMeshes,
  instancingPathMatrix,
  resetInstancingFallbackWarnings,
  warnOnInstancingFallback,
} from "./InstancingDiagnostics";
export type { BatchedMeshResult, BatchedMeshTelemetry, InstancingFallbackReason, InstancingFallbackReport, InstancingPathEntry, InstancingPathSupport } from "./InstancingDiagnostics";
export {
  auditRenderOrder,
  createTerrainTileGrid,
  enforceFrameBudget,
  planScatterInstances,
  queryTerrainHeight,
  resolveTerrainSlopeBlend,
  scatterWindOffset,
} from "./TerrainTiles";
export type { FrameBudgetDecision, FrameBudgetInput, RenderOrderAuditEntry, ScatterPlan, ScatterPlanOptions, ScatterWindOffset, TerrainBlendLayer } from "./TerrainTiles";
export { toHeightTexture } from "./TerrainHeightfield";
export type { TerrainHeightTexture } from "./TerrainHeightfield";
export {
  createBeamDescriptor,
  resolveBillboardCorners,
  resolveFlipbookUv,
} from "./SpriteFlipbook";
export type { BeamDescriptor, BillboardCorners, BillboardMode, BillboardOptions, FlipbookFrame } from "./SpriteFlipbook";
export {
  createMorphTargetPlan,
  planMorphTargets,
  resolveWrinkleMapStrength,
  DEFAULT_MORPH_DEVICE_LIMITS,
  MORPH_UNIFORM_MAX_TARGETS,
  MORPH_UNIFORM_MAX_VERTICES
} from "./MorphTargetPlan";
export type { MorphDeviceLimits, MorphPlanDecision, MorphPlanMode, MorphTargetPlan, WrinkleMapBinding, WrinkleMapHook } from "./MorphTargetPlan";
export type { EnvironmentLightingOptions, ForwardEnvironmentFogMode, ForwardEnvironmentFogOptions, ForwardPassOptions, ForwardShadowMapOptions, RenderItem, RenderItemDrawRange, RenderMaterial, SkinningPaletteBinding, SkinningPaletteDecisionRecord, SkinningPaletteDiagnostics, SkinningPalettePath } from "./ForwardPass";
export { optimizeScene, type SceneOptimizationInput, type OptimizedScene } from "./OptimizeScene";
export { batchStaticRenderItems, buildStaticBoundsBvh, queryStaticBoundsBvh, raycastStaticBoundsBvh, selectLodLevel, updateStaticBoundsBvh } from "./SceneOptimization";
export { consolidateStaticMeshes, deindexGeometryToNonIndexed } from "./MeshConsolidation";
export type { MeshConsolidationInput, MeshConsolidationOptions, MeshConsolidationResult } from "./MeshConsolidation";
export type {
  LodLevel,
  LodSelection,
  LodSelectionInput,
  StaticBatchInput,
  StaticBatchOptions,
  StaticBatchResult,
  StaticBoundsBvh,
  StaticBoundsBvhBuildDiagnostics,
  StaticBoundsBvhNode,
  StaticBoundsBvhOptions,
  StaticBoundsBvhQueryOptions,
  StaticBoundsBvhQueryResult,
  StaticBoundsBvhRaycastDiagnostics,
  StaticBoundsBvhRaycastHit,
  StaticBoundsBvhRaycastResult,
  StaticBoundsBvhTraversalDiagnostics,
  StaticBoundsBvhUpdateResult,
  StaticBoundsIntersector,
  StaticSpatialBounds,
  StaticSpatialItem
} from "./SceneOptimization";
export { computeOrthographicCameraFrame, computeOrthographicCameraView, computePerspectiveCameraFrame } from "./CameraFraming";
export type { CameraFrameBounds, CameraFrameViewport, OrthographicCameraFrame, OrthographicCameraFrameFitMode, OrthographicCameraFrameOptions, OrthographicCameraViewOptions, PerspectiveCameraFrame, PerspectiveCameraFrameOptions } from "./CameraFraming";
export {
  BUILTIN_GLYPH_CELLS,
  SDF_FONT_SCOPE_NOTE,
  SDF_OCCLUDED_OPACITY,
  SDF_SUPPORTED_GLYPHS,
  applySdfTextOcclusion,
  LoadedFontGlyphAtlas,
  createDynamicSdfText,
  createSdfFontAtlas,
  createSdfTextQuadMesh,
  describeSdfTextPixelBacking,
  layoutSdfText,
  rasterizeSdfTextLabelImage,
  resolveSdfTextFrameOpacity,
  sampleSdfCoverage,
  sharedLoadedFontGlyphAtlasStats,
  sdfTextLodFade,
  summarizeTextSurfaces
} from "./SdfText";
export type {
  DynamicSdfText,
  DynamicSdfTextOptions,
  LoadedFontGlyphAtlasOptions,
  LoadedFontGlyphAtlasStats,
  SdfFontAtlas,
  SdfFontAtlasOptions,
  SdfGlyphMetrics,
  SdfPixelBacking,
  SdfPixelBackingInput,
  SdfTextFrameOpacity,
  SdfTextFrameOpacityInput,
  SdfTextLayout,
  SdfTextLayoutOptions,
  SdfTextOcclusionPolicy,
  SdfTextQuad,
  SdfTextQuadMesh,
  SdfTextRasterImage,
  SdfTextRasterOptions,
  SdfTextResolvedStyle,
  SdfTextRgba,
  SdfTextStyle,
  TextSurfaceSummary
} from "./SdfText";
export { loadFont } from "./text/FontLoader";
export type { FontAsset, FontAssetMetadata, FontLoadOptions, FontLoaderPlatform, LoadedFont } from "./text/FontLoader";
export { shapeText } from "./text/TextShaper";
export type { TextDirection, TextMeasureContext, TextShapingOptions, ShapedText, ShapedTextLine } from "./text/TextShaper";
export { GlyphAtlas } from "./text/GlyphAtlas";
export type { GlyphAtlasOptions, GlyphAtlasTexture, GlyphBitmap, GlyphAtlasEntry, GlyphAtlasUpdate } from "./text/GlyphAtlas";
export { createStereoCameraRig } from "./StereoCameraRig";
export type { StereoCameraRig, StereoCameraRigOptions, StereoEye, StereoEyeView, StereoLayout, StereoViewport } from "./StereoCameraRig";
export { createAnaglyphCompositePlan, createAnaglyphPixelComposite, createParallaxBarrierInterleavePlan, createParallaxBarrierPixelComposite, createStereoEffectPlan } from "./StereoEffects";
export { createCinematicDepthCompositionPlan, createCinematicLightingRig, createCinematicMaterialPreset, createCinematicPBRMaterial, createCinematicPostProcessStack, createDomOverlayEvidenceFlag, createEmissivePracticalLightSystem, createFogVolumeSystem, createGlowCardSystem, createRainParticleSystem, createRendererOwnedEvidenceFlag, createWetReflectionApproximation, listCinematicLightingRigs, listCinematicMaterialPresets, resolveCinematicMaterialPresetId, selectCinematicLightingRig, validateRendererOwnedCinematicEvidence } from "./cinematic/index";
export type { CinematicEvidenceFeature, CinematicRendererEvidenceFlag, CinematicRendererEvidenceValidation, CinematicRuntimeLight } from "./cinematic/index";
export type { AnaglyphCompositePlan, AnaglyphPixelComposite, AnaglyphPixelCompositeOptions, ParallaxBarrierInterleavePlan, ParallaxBarrierPixelComposite, ParallaxBarrierPixelCompositeOptions, StereoEffectMode, StereoEffectPlan, StereoEffectPlanOptions } from "./StereoEffects";
export { analyzeRgbaFrameMotionRegions, analyzeRgbaFrameVisualMetrics, evaluateFrameVisualQuality } from "./FrameVisualMetrics";
export type {
  FrameVisualBounds,
  FrameVisualMetrics,
  FrameVisualMetricsOptions,
  FrameMotionRegion,
  FrameMotionRegionMetrics,
  FrameVisualQualityResult,
  FrameVisualQualityThresholds
} from "./FrameVisualMetrics";
export { LightCollector, collectLight, collectHemisphereLights } from "./LightCollector";
export type { CollectedLight, CollectedLightKind, CollectedHemisphereLight, LightCollectorOptions } from "./LightCollector";
export { LightUniforms, MAX_DIRECT_LIGHTS } from "./LightUniforms";
export type { PackedLightUniforms } from "./LightUniforms";
export { DynamicLightScheduler, CLUSTER_TILE_SIZE, MAX_LIGHTS_PER_CLUSTER, clusterDepthSlice01, createClusteredForwardLighting, resetClusteredForwardLightingWarnings } from "./ClusteredForwardLighting";
export type { ClusteredLightingPolicy, ClusteredForwardFallbackPolicy, ClusteredForwardLightingDiagnostics, ClusteredForwardLightingOptions, ClusteredForwardLightingResources } from "./ClusteredForwardLighting";
export { DepthMaterial, DepthPass } from "./DepthPass";
export type { DepthPassOptions } from "./DepthPass";
export { DENSE_SHADOW_CASTER_INSTANCES, QUALITY_TIER_SHADOW_PCF_TAPS, SHADOW_PCF_TAP_TIERS, applyShadowPcfTapTier, isShadowPcfTapTier, resolveShadowPcfTapTier } from "./shadows/ShadowFilterTier";
export type { ShadowPcfTapTier, ShadowPcfTapTierDecision, ShadowPcfTapTierReason } from "./shadows/ShadowFilterTier";
export { ShadowMap, computeShadowDepthBias, createPoissonDiskShadowKernel, createShadowAtlasLayout, createShadowFilterKernel } from "./ShadowMap";
export type {
  ShadowAtlasAllocation,
  ShadowAtlasLayout,
  ShadowAtlasRequest,
  ShadowFilterDistribution,
  ShadowFilterKernel,
  ShadowFilterMode,
  ShadowFilterSample,
  ShadowMapOptions
} from "./ShadowMap";
export { ShadowPass } from "./ShadowPass";
export type { ShadowPassOptions, ShadowPassReason, ShadowPassResult, ShadowTextureKind } from "./ShadowPass";
export { ShadowProjectionBuilder } from "./ShadowProjection";
export type { ShadowProjection, ShadowProjectionOptions, ShadowTriangleProjection, ShadowTriangleProjectionOptions, Vec3Tuple } from "./ShadowProjection";
export {
  BloomPass,
  DepthVisualizationPass,
  FXAAPass,
  ToneMappingPass,
  applyToneMappingPreset,
  bloomFloatPixels,
  bloomPixels,
  chromaticAberrationPixels,
  colorGradePixels,
  contactShadowPixels,
  computeAutoExposureFromHistogram,
  computeExposureHistogramFromPixels,
  createDepthTextureBinding,
  createToneMappingCalibration,
  depthTextureStats,
  depthOfFieldPixels,
  filmGrainPixels,
  fxaaPixels,
  motionBlurPixels,
  outlinePixels,
  ssaoPixels,
  ssrPixels,
  taaPixels,
  toneMapFloatPixels,
  toneMapPixels,
  toneMappingPresets,
  volumetricLightPixels,
  resolveToneMappingPreset,
  visualizeDepthTexture
} from "./PostProcessPass";
export type {
  AutoExposureOptions,
  AutoExposureResult,
  BloomOptions,
  BloomPassOptions,
  BloomResult,
  ChromaticAberrationOptions,
  ChromaticAberrationResult,
  ColorGradeOptions,
  ColorGradeResult,
  ContactShadowPostProcessOptions,
  ContactShadowPostProcessResult,
  DepthTextureBinding,
  DepthTextureFormat,
  DepthTextureStats,
  DepthVisualizationPassOptions,
  DepthVisualizationResult,
  DepthOfFieldOptions,
  DepthOfFieldResult,
  FilmGrainOptions,
  FilmGrainResult,
  FXAAOptions,
  FXAAPassOptions,
  FXAAResult,
  HdrToneMappingResult,
  ExposureHistogram,
  ExposureHistogramOptions,
  MotionBlurOptions,
  MotionBlurResult,
  OutlineOptions,
  OutlineResult,
  PostProcessColorSpace,
  SSAOOptions,
  SSAOResult,
  SSROptions,
  SSRResult,
  TAAOptions,
  TAAResult,
  ToneMappingCalibration,
  ToneMappingCalibrationSample,
  ToneMappingOperator,
  ToneMappingOptions,
  ToneMappingPassOptions,
  ToneMappingPreset,
  ToneMappingPresetName,
  ToneMappingPresetResult,
  ToneMappingResult,
  VolumetricLightOptions,
  VolumetricLightResult
} from "./PostProcessPass";
export {
  architecturalMaterialCatalogSummary,
  architecturalMaterialDescriptor,
  createArchitecturalMaterial,
  createArchitecturalMaterialCatalog
} from "./MaterialPresets";
export type {
  ArchitecturalMaterialCatalogSummary,
  ArchitecturalMaterialCategory,
  ArchitecturalMaterialDescriptor
} from "./MaterialPresets";
export { createArchitecturalLightingState, colorFromKelvin } from "./ArchitecturalLighting";
export type {
  ArchitectureInteriorLight,
  ArchitecturalLightingState,
  ArchitecturalLightingOptions,
  ArchitectureLightingPreset,
  ArchitectureLightKind,
  ArchitectureRgb,
  ArchitectureVector3
} from "./ArchitecturalLighting";
export { createArchitecturalMeasurementSet } from "./ArchitecturalMeasurement";
export type {
  ArchitecturalMeasurementSet,
  ArchitecturalMeasurementOptions,
  ArchitecturalMeasurementResult,
  ArchitecturalMeasurementType,
  ArchitecturalMeasurementUnit,
  ArchitecturalPoint3
} from "./ArchitecturalMeasurement";
export {
  createProceduralTexture,
  createProceduralTextureFixture,
  createProceduralTextureFixtureManifest,
  hashRgba8,
  normalFromHeightMap,
  proceduralTextureFixtureKinds
} from "./ProceduralTexture";
export type { ProceduralTextureFixture, ProceduralTextureFixtureKind, ProceduralTextureFixtureOptions } from "./ProceduralTexture";
export { createProductTurntableFixture, createProductTurntableRenderKit } from "./ProductTurntable";
export type {
  ProductTurntableBatchTaskKind,
  ProductTurntableCaptureFormat,
  ProductTurntableCapturePlan,
  ProductTurntableDirection,
  ProductTurntableFixture,
  ProductTurntableFixtureOptions,
  ProductTurntableHotspot,
  ProductTurntableLighting,
  ProductTurntableLightingPreset,
  ProductTurntableRenderKit,
  ProductTurntableRenderKitOptions
} from "./ProductTurntable";
export { createCanonicalProductSceneRenderKit } from "./CanonicalProductScene";
export type { CanonicalProductSceneFixture, CanonicalProductSceneRenderKit } from "./CanonicalProductScene";
export { createLightingDefault } from "./LightingDefaults";
export type { LightingDefault, LightingDefaultPreset } from "./LightingDefaults";
export { auditPrimitiveSubmission, formatPrimitiveSubmissionAudit } from "./PrimitiveSubmissionAudit";
export type {
  PrimitiveFrustumVerdict,
  PrimitiveSubmissionAudit,
  PrimitiveSubmissionAuditOptions,
  PrimitiveSubmissionBlocker,
  PrimitiveSubmissionRecord
} from "./PrimitiveSubmissionAudit";
export { arenaShowdown, cinematicNight, createLightingRig, evaluateLightingRigLightAt, listLightingRigPresets, productHero, resolveSubjectRimPlacement } from "./LightingRig";
export type {
  LightingRig,
  LightingRigDiagnostics,
  LightingRigSubject,
  SubjectRimPlacement,
  SubjectRimPlacementOptions,
  LightingRigLightDescriptor,
  LightingRigProfileData,
  LightingRigPhotometricProfile,
  LightingRigProjectedImage,
  LightingRigOptions,
  LightingRigPreset,
  LightingRigUnsupportedFeature
} from "./LightingRig";
export { createTerrainHeightfieldFixture, createTerrainHeightfieldGeometry, sampleTerrainHeightfield } from "./TerrainHeightfield";
export type {
  TerrainFixtureBiome,
  TerrainHeightfieldColliderDescriptor,
  TerrainHeightfieldFixture,
  TerrainHeightfieldFixtureOptions,
  TerrainHeightfieldGeometry,
  TerrainHeightfieldGeometryOptions,
  TerrainHeightfieldSample
} from "./TerrainHeightfield";
export { createWeatherState } from "./Weather";
export type { WeatherOptions, WeatherState, WeatherType, WeatherPuddlePatch, WeatherVisualDrop } from "./Weather";
export { sampleVegetationFixture } from "./VegetationScatter";
export type { VegetationFixtureInstance, VegetationFixtureLayer, VegetationFixtureLod, VegetationFixtureOptions, VegetationFixtureSample, VegetationLSystemBranchSegment, VegetationLSystemFixture } from "./VegetationScatter";
export { createVoxelWorld } from "./VoxelWorld";
export type {
  VoxelBlockDescriptor,
  VoxelBlockType,
  VoxelLod,
  VoxelWorldOptions,
  VoxelVisibleBlock,
  VoxelWorldState
} from "./VoxelWorld";
export { sampleOceanFixture } from "./OceanSurface";
export { createDayNightSky, sampleCloudNoise, DAY_NIGHT_SKY_CLAIM_BOUNDARY } from "./DayNightSky";
export type {
  DayNightSkyCloudCell,
  DayNightSkyDisc,
  DayNightSkyOptions,
  DayNightSkyStar,
  DayNightSkyState
} from "./DayNightSky";
export {
  applyWetnessToColor,
  applyWetnessToRoughness,
  describeWetMaterial,
  sampleLightningFlash,
  samplePuddleMask
} from "./AtmosphereWetness";
export type { LightningFlashSample, WetnessMaterialResponse, WetnessProbe } from "./AtmosphereWetness";
export {
  createWaterSurface,
  WATER_SURFACE_CLAIM_BOUNDARY,
  WATER_SURFACE_PLANAR_DEPENDENCY
} from "./WaterSurface";
export type {
  WaterDepthBand,
  WaterFoamMask,
  WaterSurfaceBoat,
  WaterSurfaceOptions,
  WaterSurfacePreset,
  WaterSurfaceState,
  WaterWakeSegment
} from "./WaterSurface";
export { WaterReflectionRefractionCapture } from "./OceanSurface";
export type {
  OceanBuoyancySample,
  OceanFixtureOptions,
  OceanFixturePreset,
  OceanFixtureSample,
  OceanFoamPatch,
  OceanWaveDescriptor,
  OceanWaveSample,
  WaterCaptureFrame,
  WaterReflectionRefractionOptions,
  WaterReflectionRefractionResult,
  WaterReflectionSceneRenderer,
  WaterRefractionSceneRenderer
} from "./OceanSurface";
export { createSpaceEnvironment } from "./SpaceEnvironment";
export type {
  SpaceEnvironmentDustParticle,
  SpaceEnvironmentState,
  SpaceEnvironmentNebula,
  SpaceEnvironmentStar
} from "./SpaceEnvironment";
export { LightingDebug } from "./LightingDebug";
export type { DebugLine } from "./LightingDebug";
export { CascadedShadowMaps, CascadedShadowPass, supportsCascadedShadowLight } from "./CascadedShadowMaps";
export type {
  CascadedShadowMapsOptions,
  CascadedShadowPassOptions,
  CascadedShadowPassResult,
  CascadeShadowPassResult,
  CascadeSplit,
  CascadeSplitOptions,
  ShadowCascade
} from "./CascadedShadowMaps";
export { inspectForwardResources } from "./renderer/ViewResourcePlan";
export type { ViewResourcePlan, InspectedView } from "./renderer/ViewResourcePlan";
export { DEFAULT_RENDERER_AUTO_FRAME_OPTIONS, DEFAULT_RENDERER_DIRECT_LIGHTING, DEFAULT_RENDERER_ENVIRONMENT_LIGHTING, Renderer } from "./Renderer";
export { packGaussianSplatBands, unpackGaussianSplatBands, gaussianSplatOpacity, gaussianSplatBaseColor, gaussianSplatCovariance } from "./GaussianSplatUtils.js";
export { GaussianSplatRenderer, gaussianSphericalHarmonicBasis, gaussianSplatGpuInstanceBytes, GAUSSIAN_SPLAT_DEFAULT_MAX_GPU_BYTES, GAUSSIAN_SPLAT_DEFAULT_MAX_SPLATS, GAUSSIAN_SPLAT_SHADER } from "./GaussianSplatRenderer.js";
export type { GaussianSplatCloud, GaussianSplatDrawInput, GaussianSplatFrame, GaussianSplatGpuSortStatus, GaussianSplatPreparedFrame, GaussianSplatRenderOptions, GaussianSplatTransparentRun } from "./GaussianSplatRenderer.js";
export { pickSceneRenderableHits, pickSceneRenderables } from "./Renderer";
export type { RendererPrecompileOptions } from "./Renderer";
export type { CameraLike, RendererAnimationLoop, RendererCameraFrameOptions, RendererCameraPolicy, RendererCameraProjection, RendererFrameCapture, RendererFrameCaptureDiagnosticsSummary, RendererFrameCaptureMetadata, RendererFrameCapturePixelDigest, RendererFrameCapturePixelStats, RendererFrameCaptureRenderSize, RendererFrameCaptureWithMetadata, RendererAppliedOutput, RendererInput, RendererRect, RendererView, RendererOptions, RendererOutputOptions, RendererPostProcessOptions, RendererShadowOptions, RenderSource, ResizeToDisplayOptions, ResizeToDisplayResult, ScenePickHit, ScenePickOptions, RendererProbeFaceOptions } from "./Renderer";
export type { OutlineStyle } from "./renderer/OutlineStyle";
export { createRendererPostprocessPasses, createRendererPostprocessPlanDiagnostics } from "./RendererPostprocessPlan";
export type { RendererPostProcessPassName, RendererPostProcessPassPlan, RendererPostprocessChainCostEstimate, RendererPostprocessExecutionMode, RendererPostprocessPassDiagnostics, RendererPostprocessPlanContext, RendererPostprocessPlanDiagnostics, RendererPostprocessPlannedVsActual, RendererPostprocessPlanOptions, RendererPostprocessTargetFormat } from "./RendererPostprocessPlan";
export { assertRendererFeatures, createRendererFeatureReport, rendererFeatureCatalog } from "./RendererFeatureGates";
export type { RendererFeature, RendererFeatureReport, RendererFeatureStatus } from "./RendererFeatureGates";
export {
  createExternalParityEnvironmentLighting,
  createExternalParityDirectionalShadowEvidence,
  createExternalParityFlagshipRenderPresetEvidence,
  createExternalParityGeneratedEnvironmentMapSource,
  createExternalParityGeneratedHdrEnvironmentMapSource,
  createExternalParityRenderPresetEvidence,
  sampleExternalParityLdrPostprocessReadback,
  externalParityActiveFeature,
  externalParityBlockedFeature,
  externalParityUnsupportedFeature
} from "./ExternalParityRenderPreset";
export {
  AURA_INDOOR_OUTDOOR_NIGHT_PRESET_PACK,
  applyPresetPackExposure,
  meanLinearLuma
} from "./EnvironmentPresetPack";
export type {
  EnvironmentPresetPack,
  EnvironmentPresetPackEntry,
  EnvironmentPresetPackSlot
} from "./EnvironmentPresetPack";
export type {
  ExternalParityEnvironmentLightingBundle,
  ExternalParityEnvironmentPreset,
  ExternalParityDirectionalShadowEvidence,
  ExternalParityLdrPostprocessSummary,
  ExternalParityReadbackDevice,
  ExternalParityRenderPresetEvidence,
  ExternalParityRenderPresetEvidenceOptions,
  ExternalParityRenderPresetFeature,
  ExternalParityRenderPresetFeatureStatus
} from "./ExternalParityRenderPreset";
export {
  PBR_REFERENCE_EPSILON,
  PBR_REFERENCE_INV_PI,
  PBR_REFERENCE_MIN_ROUGHNESS,
  PBR_REFERENCE_PI,
  pbrAnisotropicDistribution,
  pbrCausticsConformanceSuite,
  pbrCausticsTransmissionResponse,
  pbrCharlieSheen,
  pbrDiffuseBurley,
  pbrDirectLight,
  pbrDistributionGgx,
  pbrEncodeOutput,
  pbrEnvironmentFogFactor,
  pbrEnvironmentLight,
  pbrEnvironmentLightSplitSum,
  pbrF0,
  pbrFresnelSchlick,
  pbrFresnelSchlickRoughness,
  pbrFresnelSchlickRoughnessSpecular,
  pbrFresnelSchlickSpecular,
  pbrGeometrySmithGgxCorrelated,
  pbrIridescenceColor,
  pbrLinearToSrgbChannel,
  pbrPhotometricConformanceSuite,
  pbrReferenceFinite,
  pbrReferenceLuminance,
  pbrSaturate,
  pbrTransmissionVolumeConformanceSuite,
  pbrTransmissionVolumeResponse
} from "./PbrReference";
export type {
  PbrDirectLightInput,
  PbrEnvironmentLightInput,
  PbrCausticsConformanceReport,
  PbrCausticsTransmissionInput,
  PbrCausticsTransmissionResponse,
  PbrFogFactorInput,
  PbrPhotometricConformanceCategory,
  PbrPhotometricConformanceCheck,
  PbrPhotometricConformanceReport,
  PbrPhotometricConformanceSample,
  PbrSplitSumEnvironmentInput,
  PbrTransmissionVolumeConformanceReport,
  PbrTransmissionVolumeInput,
  PbrTransmissionVolumeResponse,
  Vec3
} from "./PbrReference";
export { createProjectedDecalGeometry, createRaycastProjectedDecalGeometry } from "./production-runtime/geometry/ProjectedDecalGeometry";
export type { ProjectedDecalBox, ProjectedDecalRaycastOptions, ProjectedDecalTriangleMesh } from "./production-runtime/geometry/ProjectedDecalGeometry";
// T5.3: "./DecalGeometry.js" names had no importers — removed from the barrel.
// T5.3: "./GeometryPrimitives.js" names had no importers — removed from the barrel.
// T5.3: "./Instancing.js" names had no importers — removed from the barrel.
// T5.3: "./LineGeometry.js" names had no importers — removed from the barrel.
// T5.3: "./SpriteGeometry.js" names had no importers — removed from the barrel.
// T5.3: "./Raycaster.js" names had no importers — removed from the barrel.
export { CubeCameraReflectionCapture } from "./ReflectionProbe.js";
export { createCubeCamera } from "./CubeCamera.js";
export type { CubeCamera, CubeCameraOptions } from "./CubeCamera.js";
export { createReflectionSurface } from "./ReflectionSurfaces.js";
export {
  LiveReflectionSurface,
  LiveReflectionSurfaceMaterial,
  fitLiveReflectionPaneFrustum,
  liveReflectionPaneAxes,
  liveReflectionSurfaceUniforms,
  resolveLiveReflectionSurfaceOptions
} from "./LiveReflectionSurface.js";
export type {
  LiveReflectionCaptureSource,
  LiveReflectionSurfaceFrame,
  LiveReflectionSurfaceKind,
  LiveReflectionSurfaceOptions,
  LiveReflectionSurfaceUpdate,
  ResolvedLiveReflectionSurfaceOptions
} from "./LiveReflectionSurface.js";
export { liveReflectionSurfaceShader, type LiveReflectionSurfaceShaderVariant } from "./LiveReflectionSurfaceShader.js";
export {
  MIN_REFLECTION_CAPTURE_RESOLUTION,
  REFLECTION_CAPTURE_TIERS,
  reflectionCaptureQuality,
  reflectionCaptureQualityFor,
  type ReflectionCaptureQuality
} from "./quality/reflectionCaptureQuality.js";
// T5.3: "./RenderQueue.js" names had no importers — removed from the barrel.
// T5.3: "./RenderState.js" names had no importers — removed from the barrel.
// T5.3: "./ResourceLifecycle.js" names had no importers — removed from the barrel.
// T5.3: "./UniformBinder.js" names had no importers — removed from the barrel.
// T5.3: "./performance/FrustumCuller.js" names had no importers — removed from the barrel.
// T5.3: "./performance/BVH.js" names had no importers — removed from the barrel.
// T5.3: "./performance/Octree.js" names had no importers — removed from the barrel.
// T5.3: "./performance/Batcher.js" names had no importers — removed from the barrel.
// T5.3: "./webgpu/WebGPUBuffer.js" names had no importers — removed from the barrel.
// T5.3: "./webgpu/WebGPUPipelineCache.js" names had no importers — removed from the barrel.
// T5.3: "./webgpu/WebGPUPostProcess.js" names had no importers — removed from the barrel.
// T5.3: "./webgpu/WebGPUTexture.js" names had no importers — removed from the barrel.
export { createParticle } from "./effects/Particle.js";
export type { Particle } from "./effects/Particle.js";
export { ParticleEmitter } from "./effects/ParticleEmitter.js";
export type { ParticleModule, ParticleUpdateContext } from "./effects/ParticleModule.js";
export { VelocityModule } from "./effects/VelocityModule.js";
export { ColorModule } from "./effects/ColorModule.js";
export { SizeModule } from "./effects/SizeModule.js";
export { ForceModule, WindModule } from "./effects/ForceModule.js";
export { CollisionModule } from "./effects/CollisionModule.js";
export { TrailModule, buildTrailRibbon, decodeTrailRingBuffer, encodeTrailCaptureDepth } from "./effects/TrailModule.js";
export type { TrailPoint } from "./effects/TrailModule.js";
export { TurbulenceModule, createCurlNoiseLUT, sampleCurlNoiseLUT } from "./effects/TurbulenceModule.js";
export { HeightfieldModule, HeightfieldSampler, createSineHeightfield, resolveHeightfieldContact } from "./effects/HeightfieldModule.js";
export { LightingModule, computeLitParticleColor } from "./effects/LightingModule.js";
export { SubEmitterModule } from "./effects/SubEmitterModule.js";
export { ParticleRenderer, SOFT_PARTICLE_WGSL, computeSoftParticleFade } from "./effects/ParticleRenderer.js";
export type { ParticleRenderBatch, ParticleSortMode } from "./effects/ParticleRenderer.js";
export { ParticleRenderPass } from "./effects/ParticleRenderPass.js";
export { GPU_PARTICLE_EFFECT_HEIGHTFIELD, GPU_PARTICLE_EFFECT_LIFE_CURVES, GPU_PARTICLE_EFFECT_LIGHTING, GPU_PARTICLE_EFFECT_PLANES, GPU_PARTICLE_EFFECT_SIZE_CURVES, GPU_PARTICLE_EFFECT_SUB_EMITTERS, GPU_PARTICLE_EFFECT_TRAILS, GPU_PARTICLE_EFFECT_TURBULENCE, GPU_PARTICLE_EFFECT_WIND, GPU_PARTICLE_UNIFORM_BYTE_LENGTH, UnsupportedGPUParticleBackend, WebGPUParticleBackend, createBaseAttributeSnapshot, createEffectsParticleComputeShader, createTrailRingInit, encodeGPUParticleEffects, queryGPUParticleBackendCapabilities } from "./effects/GPUParticleBackend.js";
export type { GPUParticleBackend, GPUParticleEffectsInput, GPUParticleSpawnInput, GPUParticleUpdateInput } from "./effects/GPUParticleBackend.js";
export { ParticleSystem, collectGPUParticleEffects } from "./effects/ParticleSystem.js";
export { createParticleEffectPreset } from "./effects/ParticleEffectPresets.js";
export { createLayeredParticleBudgetPlan, createParticleBatchDiagnostics, summarizeParticleBatchDiagnostics } from "./effects/ParticleDiagnostics.js";
export { ANIMATION_TOON_SHADER_MARKER, ANIMATION_TOON_SHADER_NAME, AnimationToonMaterial, applyAnimationRenderPreset, createAnimationMaterialStyle, createAnimationRenderPreset, createAnimationVisualQualityReport, quantizeToonBand, toonDiffuseRamp, toonRimTerm, toonShadeColor } from "./animation/index.js";
export type { AnimationFrameVisualInput, AnimationFrameVisualQuality, AnimationMaterialStyle, AnimationMaterialStyleOptions, AnimationRenderPresetEvidence, AnimationRenderPresetOptions, AnimationVisualQualityOptions, AnimationVisualQualityReport } from "./animation/index.js";


export { RESIDENT_PARTICLE_CAMERA, ResidentGPUParticleRenderer, residentLifecycleShader } from "./effects/ResidentGPUParticleRenderer.js";
export type { ResidentGPUParticleOptions, ResidentParticleCPUPhases, ResidentParticleFrame, ResidentParticlePacingControl } from "./effects/ResidentGPUParticleRenderer.js";

// Aura3D Quality Rebuild contract surface (CONTRACTS.md §3.8).
// Core lane prd01 (C-02 ProgramCache + GLSL ProgramGeneratorCore, C-07 InstanceBuffer,
// C-08 FrameUniforms) stays side-effect-retained on the root barrel (#1140);
// `@aura3d/rendering/lanes` keeps full import-time registration and
// `packages/engine/src/lanes/prd01..prd11` register per-lane.
import "./lanes/prd01.js";
export * from "./contracts/index.js";
export { generateProgram } from "./program/generateProgram.js";
export { ensureMaterialLobes } from "./materials/ensureMaterialLobes.js";
export { prepareProbeSky } from "./probes/prepareProbeSky.js";
export * from "./lane-exports/index.js";
export { DIRECT_MULTISCATTER_UNIFORM, directMultiscatterModel, setDirectMultiscatterModel, type DirectMultiscatterModel } from "./program/directMultiscatter.js";
export { neutralToneCurve, setNeutralToneCurve, type NeutralToneCurve } from "./output/neutralToneCurve.js";
export { PROGRAM_OUTPUT_TONE_FEATURE, directOutputTone, setDirectOutputTone, type DirectOutputTone } from "./output/directOutputTone.js";
// #179: PRD 11 Phase 3 batching (planner, pools, multi-draw). Named list, not
// `export *`: batching's `MAX_GPU_INSTANCES` is a separate const from the
// ForwardPass one already exported above.
export {
  geometryContentKey,
  materialSpecKey,
  materialKeyExcludesParameter,
  REASONS_NOT_BATCHED,
  BatchPlanBuildError,
  planBatches,
  BatchedGeometryPool,
  DRAW_DATA_TEXELS_PER_DRAW,
  DRAW_DATA_VISIBLE_BIT,
  DRAW_DATA_GEOMETRY_ID_SHIFT,
  DrawDataTexture,
  drawDataBindingFor,
  packDrawDataFlags,
  unpackDrawDataFlags,
  buildMultiDrawBatch,
  multiDrawCommands,
  refreshMultiDrawBatch,
  synthesizeMultiDrawItems,
  submitMultiDrawBatch,
  PRD11_DRAWID_CHUNK,
  PRD11_DRAWID_DEPTH_FEATURE,
  PRD11_DRAWID_FEATURE,
  registerPrd11DrawIdShader,
  PRD11_INSTANCE_EMISSIVE_FEATURE,
  PRD11_INSTANCE_EMISSIVE_FRAG_CHUNK,
  PRD11_INSTANCE_EMISSIVE_VTX_CHUNK,
  registerPrd11InstanceEmissiveShader
} from "./batching/index.js";
export type {
  BatchPlan,
  InstancedBatch,
  InstancedBatchChunk,
  MultiDrawGroup,
  NotBatchedReason,
  PlanBatchesOptions,
  PackedGeometryEntry,
  DrawDataEntry,
  MultiDrawBatch,
  PackedDrawCommand,
  Prd11MultiDrawItem,
  SynthesizeMultiDrawItemsOptions
} from "./batching/index.js";

// PRD-15 T5.4 restore — names dropped by the §6.1 curation that the
// deprecated-subpath contract (pre-collapse surface until 4.0.0) requires.
export { createDecalGeometry } from "./DecalGeometry.js";
export type { DecalBasis, DecalBox, DecalGeometryResult, DecalRay, DecalRaycastHit, DecalRaycastOptions, DecalRaycastResult, DecalShape, DecalTriangleMesh } from "./DecalGeometry.js";
export { createMatrixInstanceAttribute } from "./Instancing.js";
export { Raycaster } from "./Raycaster.js";
export { createReflectionProbe } from "./ReflectionProbe.js";
export { createReflectiveFloorSurface, listReflectionSurfaceKinds } from "./ReflectionSurfaces.js";
export { ResourceLifecycle } from "./ResourceLifecycle.js";
export { createSpriteQuadGeometry } from "./SpriteGeometry.js";
export { UniformBinder } from "./UniformBinder.js";
export { ANIMATION_TOON_FRAGMENT_SOURCE, ANIMATION_TOON_MAX_BANDS, ANIMATION_TOON_MIN_BANDS, ANIMATION_TOON_VERTEX_SOURCE, registerAnimationToonShader } from "./animation/AnimationToonMaterial.js";
export { defaultAnimationVisualQualityThresholds } from "./animation/AnimationVisualQuality.js";
export { createCinematicBloomPass } from "./cinematic/BloomPass.js";
export { createCinematicDepthHazePass } from "./cinematic/DepthHazePass.js";
export { createCinematicFilmGrainPass } from "./cinematic/FilmGrainPass.js";
export { createCinematicVignettePass } from "./cinematic/VignettePass.js";
export { gravityForce } from "./effects/ForceModule.js";
export { createGPUParticleBackend, detectGPUParticleBackend } from "./effects/GPUParticleBackend.js";
export { addScaledVector3, cloneColor, cloneVector3, createColor, createVector3, normalizedParticleAge, setVector3 } from "./effects/Particle.js";
export { applyParticleModules } from "./effects/ParticleModule.js";
export { constantVelocity } from "./effects/VelocityModule.js";
export { cullStaticItems } from "./performance/FrustumCuller.js";
export { createFlatOctree } from "./performance/Octree.js";
export { raycastProjectedDecalMesh } from "./production-runtime/geometry/ProjectedDecalGeometry.js";
export type { WebGPUParticleBackendOptions } from "./webgpu/WebGPUCompute.js";
export type { WideLineSegment } from "./Geometry.js";
export type { InstanceAttributePlan } from "./Instancing.js";
export type { ColorWriteMask, PolygonOffsetState, ScissorRect, StencilCompare, StencilOperation, StencilState } from "./Material.js";
export type { RaycastHit, RaycastTarget } from "./Raycaster.js";
export type { CubeCameraReflectionCaptureOptions, CubeCameraReflectionCaptureResult, CubeCameraReflectionFace, CubeCameraReflectionFaceRenderer, ReflectionProbe } from "./ReflectionProbe.js";
export type { ReflectionSurface, ReflectionSurfaceKind, ReflectionSurfaceOptions, ReflectionSurfaceReport, ReflectionSurfaceSupportStatus } from "./ReflectionSurfaces.js";
export type { AnimationMaterialTreatment } from "./MaterialPresets.js";
export type { AnimationToonMaterialOptions, AnimationToonShaderRegistrar, ToonShadeInputs } from "./animation/AnimationToonMaterial.js";
export type { AnimationRenderPresetLightingDescriptor, ApplyAnimationRenderPresetFrame, ApplyAnimationRenderPresetOptions, ApplyAnimationRenderPresetResult } from "./animation/applyAnimationRenderPreset.js";
export type { CinematicBloomPass } from "./cinematic/BloomPass.js";
export type { CinematicDepthCompositionPlan } from "./cinematic/CinematicDepthComposition.js";
export type { CinematicDomOverlayRejection } from "./cinematic/CinematicEvidence.js";
export type { CinematicLightRole, CinematicLightType, CinematicLightingRig, CinematicLightingRigId } from "./cinematic/CinematicLightingRig.js";
export type { CinematicMaterialPreset, CinematicMaterialPresetId } from "./MaterialPresets.js";
export type { CinematicColorGradePreset, CinematicPostProcessStack } from "./cinematic/CinematicPostProcess.js";
export type { CinematicDepthHazePass } from "./cinematic/DepthHazePass.js";
export type { CinematicEmissivePractical, CinematicEmissivePracticalLightSystem } from "./cinematic/EmissivePracticalLightSystem.js";
export type { CinematicFilmGrainPass } from "./cinematic/FilmGrainPass.js";
export type { CinematicFogVolumeSystem } from "./cinematic/FogVolumeSystem.js";
export type { CinematicGlowCard, CinematicGlowCardSystem } from "./cinematic/GlowCardSystem.js";
export type { CinematicRainParticleSystem } from "./cinematic/RainParticleSystem.js";
export type { CinematicVignettePass } from "./cinematic/VignettePass.js";
export type { CinematicWetReflectionApproximation } from "./cinematic/WetReflectionApproximation.js";
export type { CollisionPlane } from "./effects/CollisionModule.js";
export type { ColorKeyframe } from "./effects/ColorModule.js";
export type { GPUParticleBackendCapabilities, GPUParticleSpawnResult, GPUParticleUpdateResult } from "./effects/GPUParticleBackend.js";
export type { ColorLike, ParticleInitialState, Vector3Like } from "./effects/Particle.js";
export type { LayeredParticleBudgetOptions, LayeredParticleBudgetPlan, ParticleBatchDiagnostics, ParticleBatchDiagnosticsInput, ParticleBatchDiagnosticsOptions, ParticleDensityTier, ParticleLayerBudget, ParticleLayerBudgetInput } from "./effects/ParticleDiagnostics.js";
export type { ParticleEffectPresetName, ParticleEffectPresetOptions } from "./effects/ParticleEffectPresets.js";
export type { EmissionResult, ParticleBurst, ParticleEmitterOptions, ParticleEmitterShape } from "./effects/ParticleEmitter.js";
export type { ParticleRenderPassOptions, ParticleRenderPassUpdateMode, ParticleRenderPassUpdateOptions } from "./effects/ParticleRenderPass.js";
export type { ParticleBatchBounds, ParticleDrawTarget, ParticleRenderOptions, ParticleSprite } from "./effects/ParticleRenderer.js";
export type { ParticleSystemOptions, ParticleSystemStats } from "./effects/ParticleSystem.js";
export type { SizeKeyframe } from "./effects/SizeModule.js";
export type { TrailModuleOptions } from "./effects/TrailModule.js";
export type { VectorKeyframe } from "./effects/VelocityModule.js";
export type { OctreeNode } from "./performance/Octree.js";
// SH-04 / L1-12: public WebGPU-only compute surface (WGSL required).
export { COMPUTE_BUFFER_USAGE, ComputeBuffer, ComputeContext, ComputeError, ComputeLimits, ComputePipeline, createComputeContext } from "./compute/index.js";
export type { ComputeBindingSpec, ComputeBindingType, ComputeBufferSpec, ComputeBufferUsage, ComputeDispatchInput, ComputeDispatchResult, ComputeErrorCode, ComputeGPUBufferLike, ComputeGPUDeviceLike, ComputePipelineSpec, ComputeWorkgroups, ComputeWorkgroupSize } from "./compute/index.js";
export type { ComputeIndirectDispatchInput } from "./compute/index.js";
export { ComputeSampler } from "./compute/ComputeContext.js";
export type { ComputeRenderOwner, ComputeSamplerSpec } from "./compute/types.js";
export type { ProjectedDecalBasis, ProjectedDecalGeometryResult, ProjectedDecalRay, ProjectedDecalRaycastHit, ProjectedDecalRaycastResult, ProjectedDecalShape } from "./production-runtime/geometry/ProjectedDecalGeometry.js";
// beat-three.js L-P1: direct (single-pass canvas MSAA) vs HDR multisampled render path.
export { QUALITY_MODES, directPathItemBlockers, isQualityMode, resolveRenderPath, withDirectPath } from "./quality/DirectPath.js";
export type { AuraQualityMode, AuraRenderPath, DirectPathItemLike, RenderPathDecision, RenderPathInput } from "./quality/DirectPath.js";
// PRD beat-threejs-2 WP-1: bloom pass-fusion selection (`AuraBloomFusion` lives in contracts/quality).
export { FUSED_2D_BLOOM_FUSION, SEPARABLE_BLOOM_FUSION, bloomLevelBlursIn2d, resolveBloomFusionConfig } from "./webgl2/BloomFusion.js";
export type { BloomFusionConfig } from "./webgl2/BloomFusion.js";
export { DEFAULT_CLIPPING_PLANE_LIMIT, normalizeClippingPlane, validateClippingGroup, transformClippingPlane, createClippingBinding, createClippingUniforms, clippingRetainsPoint, classifyClippingBounds } from "./ClippingPlanes";
export type { ClippingPlane, ClippingSpace, ClippingCombination, ClippingScope, ClippingPass, ClippingPrimitive, ClippingGroupInput, ClippingGroup, ClippingGroupBinding, ClippingBinding, ClippingBindingOptions, ClippingBounds } from "./ClippingPlanes";
export { negotiateDepthConvention, encodeViewDepth, linearizeDepth, reconstructViewPosition, remapDepthCompare, depthModeId, isStandardDepthConvention, toStandardWindowDepth, classifyDepthPrecision, zeroToOneReversedProjection } from "./DepthConvention";
export type { DepthMode, DepthClipRange, DepthOptions, DepthCapabilities, DepthConvention, DepthDistanceRange, DepthPrecision, DepthCompareFunction, DepthStorage, DepthPrecisionSupport } from "./DepthConvention";
export { parametricGeometry } from "./geometry/ParametricGeometry";
export type { ParametricGeometryOptions, SurfacePoint } from "./geometry/ParametricGeometry";
export { loftGeometry } from "./geometry/LoftGeometry";
export type { LoftGeometryOptions, LoftPoint2 } from "./geometry/LoftGeometry";
export { teapotGeometry } from "./geometry/TeapotGeometry";
export type { TeapotGeometryOptions } from "./geometry/TeapotGeometry";
export { WeightedTransparency, weightedTransparencyState, weightedTransparencyIneligibility, weightedTransparencyWeight, accumulateWeightedTransparency, resolveWeightedTransparency } from "./transparency/WeightedTransparency";
export { createEngineBatchInstanceItem, createEnginePackedBatchItem, rememberPackedLoopMember, packedLoopMemberFor, transferPackedLoopMember, PackedLoopProducerState, registerPackedLoopProducerSnapshot, packedLoopProducerMemberCurrent } from "./batching/BatchMembers.js";
export { registerBatchedDrawShader } from "./batching/shaders/ParityBatchDraw.js";
export type { PackedLoopMemberInput, PackedLoopMember, PackedLoopProducerSnapshot } from "./batching/BatchMembers.js";
export type { PackedGeometryLease } from "./batching/BatchedGeometryPool.js";
export type { WeightedTransparencyPhase, WeightedTransparencyViewId, WeightedTransparencyDepth, WeightedTransparencyRect, WeightedTransparencyView, WeightedTransparencySupport, WeightedTransparencyBindings, WeightedTransparencyRequest, WeightedTransparencyResult, WeightedTransparencyAccumulator, WeightedTransparencyFragment } from "./transparency/WeightedTransparency";
// r187 parity (s11): shared colour format table, typed readback and the typed not-renderable error.
export { RenderTargetFormatError } from "./textures/RenderTargetFormatError";
export { textureFormatInfo, listColorTextureFormats, isColorTextureFormat, isIntegerTextureFormat, isTextureFormatData, toHalfFloat, fromHalfFloat, packR11G11B10F, unpackR11G11B10F, packRGB9E5, unpackRGB9E5, packRGB10A2, unpackRGB10A2, packRGBA4444, unpackRGBA4444, packRGBA5551, unpackRGBA5551, expandPackedRGBA } from "./textures/TextureFormatInfo";
export type { ColorTextureFormat, ExtendedColorTextureFormat, LegacyColorTextureFormat, RenderTargetFormatSupport, RenderTargetPixels, TextureFormatArray, TextureFormatInfo, TextureFormatKind, TextureFormatRenderability } from "./textures/TextureFormatInfo";
export type { RenderTargetColorFormat, RenderTargetDepthFormat, RenderTargetPixelReadOptions } from "./RenderDevice";
// r187 parity (s11): the public PMREM generator (prefiltered environment from an equirect, a cube map or a scene).
export { createPmremGenerator, pmremMipCount } from "./environment/PmremGenerator.js";
export type { PmremCubeSource, PmremEquirectSource, PmremFaceSize, PmremGenerator, PmremMipLevel, PmremOptions, PmremSceneOptions, PmremSceneRenderer, PrefilteredEnvironment } from "./environment/PmremGenerator.js";
// r187 parity (s11): forced context loss and restore for testing recovery code.
export type { ContextLossSupport } from "./renderer/ContextLossControl";
// r187 parity (s11): stand-alone availability checks with a ready-made message element.
export { isWebGL2Available, isWebGPUAvailable, requestWebGPUAvailability, getWebGL2ErrorMessage, getWebGPUErrorMessage, WEBGL2_ERROR_TEXT, WEBGPU_ERROR_TEXT } from "./capabilities/Availability";
// r187 parity (s11): be told about shader failures (three's renderer.debug.onShaderError).
export { onShaderFailure } from "./ShaderFailures";
export type { ShaderFailureListener } from "./ShaderFailures";
export { TileShadowNode, TileShadowNodeHelper, type TileShadowAtlas, type TileShadowGraph, type TileShadowKey } from "./shadows/TileShadowNode";
export type { ComputeDispatchReceipt } from "./compute/types.js";
export { createTextureSimulation, type SimulationVariable, type TextureSimulation } from "./compute/TextureSimulation.js";

export { getTextureFormatCapabilities, assertTextureFormatUsage, type TextureFormatCapabilities, type TextureFormatUsage } from "./textures/TextureFormatUsage";
export {
  StaticInstanceBatchCache,
  StaticInstanceBatchImpl,
  getOrCreateStaticInstanceBatch,
  getCachedStaticInstanceBatch,
  invalidateStaticInstanceBatch,
  staticInstanceBatchFor,
  staticInstanceRevisionFor,
  packStaticInstanceTransforms,
  packStaticInstanceColors,
  computeStaticInstanceWorldBounds,
  STATIC_INSTANCE_BATCH_SYMBOL,
  STATIC_INSTANCE_REVISION_SYMBOL,
  STATIC_INSTANCE_TRANSFORMS_SYMBOL,
  type StaticInstanceBatch
} from "./renderer/StaticInstanceBatch";
export {
  VOLUMETRIC_FIRE_LOOP_SECONDS,
  VOLUMETRIC_FIRE_KINDS,
  VOLUMETRIC_FIRE_PRESETS,
  VOLUMETRIC_FIRE_VERTEX_GLSL,
  VOLUMETRIC_FIRE_FRAGMENT_GLSL,
  VOLUMETRIC_FIRE_VERTEX_WGSL,
  VOLUMETRIC_FIRE_FRAGMENT_WGSL,
  VOLUMETRIC_FIRE_SHADER_SOURCES,
  fireFlicker,
  fireWindBend,
  buildVolumetricFireState
} from "./vfx/VolumetricFireShader";
export type {
  VolumetricFireKind,
  VolumetricFireRowsShape,
  VolumetricFireOnShape,
  VolumetricFirePreset,
  VolumetricFireOptions,
  VolumetricFireUniforms,
  VolumetricFireBounds,
  VolumetricFireState
} from "./vfx/VolumetricFireShader";
export {
  STYLISED_SKY_EARTH_RADIUS,
  STYLISED_SKY_WEATHERS,
  STYLISED_SKY_TOD_TABLE,
  STYLISED_SKY_WEATHER_PRESETS,
  STYLISED_SKY_SHADOW_GLSL,
  STYLISED_SKY_SHADOW_WGSL,
  STYLISED_SKY_VERTEX_GLSL,
  STYLISED_SKY_FRAGMENT_GLSL,
  STYLISED_SKY_VERTEX_WGSL,
  STYLISED_SKY_FRAGMENT_WGSL,
  STYLISED_SKY_SHADER_SOURCES,
  evaluateStylisedSkyPalette,
  computeStylisedSkyCelestial,
  morphStylisedSkyWeather,
  buildStylisedSkyUniforms,
  bakeStylisedSkyWeatherMap,
  bakeStylisedSkyErosionVolume,
  sampleStylisedSkyCloudShadow
} from "./atmosphere/StylisedSkyShader";
export type {
  StylisedSkyWeather,
  StylisedSkyRgb,
  StylisedSkyTodStop,
  StylisedSkyPalette,
  StylisedSkyWeatherState,
  StylisedSkyOptions,
  StylisedSkyCelestialState,
  StylisedSkyUniforms,
  StylisedSkyBuildResult,
  StylisedSkyBakedMap2D,
  StylisedSkyBakedVolume3D
} from "./atmosphere/StylisedSkyShader";
export * from "./atmosphere/HillaireAtmosphere";
export * from "./atmosphere/VolumetricClouds";
export * from "./vfx/ClothAndSlashVfx";
export * from "./post/StylizedLooksShaders";
export * from "./post/VisibilityBitmaskAO";
export * from "./lighting/DiffuseGI";
export * from "./materials/WetUrbanShaders";
export * from "./post/AnamorphicLensFlare";

// Aura3D 6.4.0 — 26-System Next-Gen Rendering, Lighting, Materials, VFX, Splats, Path Tracing, Audio, Virtual Geometry & VSM
export * from "./post/TemporalUpscaler";
export * from "./post/RealTimeDenoiser";
export * from "./materials/NeuralPbrCompression";
export {
  LTC_LUT_SIZE as LTC_AREA_LUT_SIZE,
  normalizeAreaLightSpec,
  generateLtcLutTables,
  getLtcLutTables,
  sampleLtcLut,
  evaluateLtcRect,
  evaluateLtcTube,
  evaluateLtcDisc,
  evaluateLtcSphere,
  evaluateLtcAreaLight,
  packLtcAreaLightUniforms,
  LTC_AREA_LIGHTS_WGSL,
  LTC_AREA_LIGHTS_GLSL,
  LTC_AREA_LIGHTS_SHADER_SOURCES
} from "./lighting/LtcAreaLights";
export type {
  LtcAreaLightShape,
  LtcVec3,
  LtcLutTables,
  LtcSample,
  LtcAreaLightSpec,
  NormalizedLtcAreaLight,
  LtcSurfaceSample,
  LtcEvaluationResult,
  LtcAreaLightUniformPack
} from "./lighting/LtcAreaLights";
export * from "./lighting/VoxelConeReflections";
export * from "./lighting/WavefrontContactShadows";
export * from "./lighting/ClusteredLightGrid";
export * from "./vfx/GpuDecalSystem";
export * from "./vfx/UvMeshPaint";
export * from "./materials/CharacterRealismShaders";
export * from "./materials/HexTilingAndSpom";
export * from "./materials/ProceduralStudiesWave2";
export * from "./materials/RefractiveOpticsShaders";
export * from "./vfx/GpuComputeParticles";
export * from "./vfx/GpuComputeParticleRunner";
export * from "./vfx/GpuComputeParticleScene.wgsl";
export { lastSceneDepthFor, type ParticleSceneDepthSnapshot } from "./vfx/ParticleBatchPass";
export * from "./vfx/EnergyCombatVfx";
export * from "./vfx/AudioReactiveDriver";
export * from "./vfx/PixelVfxCatalog";
export * from "./post/NprStylizedLooks";
export * from "./post/OpticalFilmPost";
export * from "./text/GpuSlugMsdfText";
export * from "./splats/GaussianSplatEngine";
export * from "./splats/SdfPixelSplatDiorama";
export * from "./vfx/OpenVdbVolume";
export {
  FROXEL_DEFAULT_WIDTH,
  FROXEL_DEFAULT_HEIGHT,
  FROXEL_DEFAULT_DEPTH,
  FROXEL_DEFAULT_NEAR,
  FROXEL_DEFAULT_FAR,
  FROXEL_MAX_VOLUMES,
  FROXEL_MAX_SPOT_LIGHTS,
  FROXEL_FOG_SHAPES,
  createFroxelGridConfig,
  toVolumetricFogPassGridSpec,
  froxelSliceToDepth,
  depthToFroxelSlice,
  worldToFroxelUvz,
  froxelUvzToWorld,
  henyeyGreensteinPhase as froxelHenyeyGreensteinPhase,
  computeFroxelTemporalJitter,
  normalizeFroxelFogVolume,
  normalizeFroxelSpotLight,
  rayConeSegment,
  evaluateFroxelVolumeDensity,
  toPrd07FogVolume,
  packFroxelFogVolumeBuffer,
  packFroxelSpotLightBuffer,
  FROXEL_INJECT_WGSL,
  FROXEL_ACCUMULATE_WGSL,
  FROXEL_APPLY_WGSL,
  FROXEL_FALLBACK_GLSL,
  FROXEL_FALLBACK_WGSL,
  createFroxelFallbackShaderSpec,
  FroxelFogVolumeSystem
} from "./vfx/FroxelFogVolumes";
export type {
  FroxelVec3,
  FroxelFogShape,
  FroxelGridConfig,
  FroxelGridConfigOptions,
  FroxelCameraMatrices,
  FroxelUvz,
  FroxelFogVolumeInput,
  FroxelFogVolumeDescriptor,
  FroxelSpotLightInput,
  FroxelSpotLightDescriptor,
  FroxelFallbackShaderSpec,
  FroxelRayAccumulation
} from "./vfx/FroxelFogVolumes";
export * from "./pathtracing/WebGpuPathTracer";
export {
  EDINBURGH_OPTICS_PRESETS,
  EDINBURGH_AFTER_RAIN_PRESET_IDS,
  EDINBURGH_OPTICS_GLSL,
  EDINBURGH_OPTICS_WGSL,
  SHUTTER_BLUR_GLSL,
  SHUTTER_BLUR_WGSL,
  evaluateEdinburghPresetGrade,
  evaluateSunfallCinemaGrade,
  createEdinburghOpticsPass,
  createShutterBlurPass,
  createChippedPaintShaderSpec
} from "./post/EdinburghOpticsExt";
export type {
  EdinburghAfterRainPresetId,
  EdinburghOpticsPresetId,
  DualHdriSkySplitConfig,
  EdinburghOpticsGradeParams,
  EdinburghOpticsPresetDescriptor,
  EdinburghOpticsPassOptions,
  EdinburghOpticsPassDescriptor,
  ShutterBlurOptions,
  ShutterBlurPassDescriptor,
  ChippedPaintOptions,
  ChippedPaintShaderSpec,
  OpticsUniformType as EdinburghOpticsUniformType,
  OpticsUniformSpec as EdinburghOpticsUniformSpec
} from "./post/EdinburghOpticsExt";
export * from "./vfx/ImpactCrumpleAndSplinters";
export * from "./audio/ProceduralSoundscape";
export * from "./audio/RaytracedAcoustics";
export * from "./audio/MetaSoundsAudioGraph";
export * from "./virtualgeometry/VirtualGeometryMeshlets";
export {
  VSM_CLIPMAP_LEVELS,
  VSM_VIRTUAL_PAGES_PER_AXIS,
  VSM_PAGE_TEXELS,
  VSM_LEVEL0_EXTENT_METERS,
  VSM_LEVEL_SCALE_FACTOR,
  VSM_DESKTOP_POOL_SIZE,
  VSM_MOBILE_POOL_SIZE,
  VSM_PAGE_INDEX_MASK,
  VSM_PAGE_ALLOCATED,
  VSM_PAGE_DIRTY,
  VSM_PAGE_STATIC_CACHED,
  VSM_PAGE_DYNAMIC_OVERLAY,
  VSM_PAGE_REQUESTED,
  packVsmPageEntry,
  unpackVsmPageEntry,
  snapSunClipmapOrigin,
  normalizeVirtualShadowMapOptions,
  VirtualShadowMapController,
  normalizeShadowAtlasBuddyOptions,
  ShadowAtlasBuddyAllocator,
  buildBlasBvh,
  buildTlasBvh,
  normalizeRayTracedShadowOptions,
  RayTracedShadowSystem,
  VSM_MARK_ALLOC_WGSL,
  VSM_RECEIVER_WGSL,
  SHADOW_ATLAS_FAIL_OPEN_GLSL,
  VSM_FALLBACK_GLSL,
  RT_SHADOW_EDGE_DETECT_WGSL,
  RT_SHADOW_TRACE_WGSL,
  RT_SHADOW_ANYHIT_GLSL,
  VIRTUAL_SHADOWS_SHADER_SOURCES
} from "./shadows/VirtualShadowMaps";
export type {
  VsmVec3,
  VsmPoolProfile,
  VsmAabb,
  VsmPageEntry,
  SnappedClipmapOrigin,
  VirtualShadowMapOptions,
  NormalizedVirtualShadowMapOptions,
  VsmPageRequest,
  VsmClipmapLevelState,
  VsmFrameStats,
  ShadowAtlasBuddyOptions,
  NormalizedShadowAtlasBuddyOptions,
  ShadowAtlasLightRequest,
  ShadowAtlasSlot as VsmShadowAtlasSlot,
  ShadowAtlasUpdateStats,
  ShadowAtlasUpdateResult,
  BvhNode,
  BlasMeshInput,
  BlasBvh,
  RayTracedInstanceInput,
  TlasInstance,
  TlasBvh,
  RayTracedShadowOptions,
  NormalizedRayTracedShadowOptions,
  ShadowEdgeMaskResult,
  RayTracedShadowFrameInput,
  RayTracedShadowFrameResult
} from "./shadows/VirtualShadowMaps";
