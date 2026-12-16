/**
 * `@aura3d/engine/renderer` — PRD-15 §7.2 public subpath.
 * Includes every name dispositioned here from the "." surface
 * (docs/architecture/root-export-dispositions.json). Regenerate with
 * `tools/export-surface/scaffold.ts --write`.
 */

// §7.2 core surface — the one renderer and its frame/IO types.
export { Renderer } from "@aura3d/rendering";
export { optimizeScene, type OptimizedScene, type SceneOptimizationInput } from "@aura3d/rendering";
export { expandInstances, iterateAncestors, iterateNodes, permuteInstances, reduceVertices, type SceneInstanceStreams } from "@aura3d/scene";
export type { CameraLike, RenderDeviceDiagnostics, RenderItem, RendererInput, RendererOptions, RenderSource, ResizeToDisplayOptions, ResizeToDisplayResult, RendererAnimationLoop } from "@aura3d/rendering";
export type { RendererCreateOptions, RendererFrameResult, RendererLifecycle } from "@aura3d/rendering/contracts";
export type { AuraPrecompileOptions } from "../agent-api/nodes/types/runtime.js";
export type { AuraComputeIndirectDispatchInput } from "../agent-api/nodes/compute.js";

// Scene graph + material/geometry classes the compiler emits (§7.2 curated list).
export { Scene, SceneNode, Object3D, Group, Mesh, SkinnedMesh, InstancedMesh, PerspectiveCamera, OrthographicCamera, DirectionalLight, HemisphereLight, PointLight, SpotLight, LightShadow, DirectionalLightShadow, SpotLightShadow, PointLightShadow, Renderable } from "@aura3d/scene";
export type { MeshOptions, Object3DOptions, RenderableDescriptor } from "@aura3d/scene";
export { Geometry, Material, PBRMaterial, UnlitMaterial, TexturedPBRMaterial, TexturedUnlitMaterial, SkinnedLitMaterial, InstancedPBRMaterial, TextureBinding } from "@aura3d/rendering";
export type { RenderMaterial } from "@aura3d/rendering";
// Named vertex attributes on Geometry: the attribute view, its source description and the upload statistics.
export { GeometryAttribute } from "@aura3d/rendering";
export type { BoundingSphere3, BufferUploadStats, BufferUsageHint, GeometryAttributeData, GeometryAttributeSource, GeometryJSON, ObjectLoaderGeometryJSON } from "@aura3d/rendering";
// The buffers a Geometry is built from, and the in-memory device used to check uploads without a GPU.
export { BufferUploadCounter, IndexBuffer, MockRenderDevice, VertexBuffer, VertexFormat } from "@aura3d/rendering";
export type { SceneNodeJSON, SceneNodeEvent, SceneNodeEventMap, SceneNodeListener } from "@aura3d/scene";
export type { BorrowedWebGLVertexStream, VertexAttributeType } from "@aura3d/rendering";
export { colorFromKelvin, radixSort, RadixSortScratch } from "@aura3d/rendering";

// threejs-parity SH-02/SH-10 (docs/workflows/threejs-parity-gaps.md §5.0, lane
// L1): `material.custom(spec)` compiles to `PortableShaderMaterial`; the public
// mutable `#include` registry is `registerShaderChunk(name, glsl, wgsl?)` —
// distinct from the contract-level `ShaderChunk` object registry in
// `@aura3d/rendering/contracts` (which stamps name/owner/stage metadata).
export { UniformsGroup, UniformsLib, UniformsUtils, cloneUniforms, mergeUniforms } from "@aura3d/rendering";
export type { UniformSet, UniformSetValue, UniformCollisionPolicy } from "@aura3d/rendering";
export { createShaderTemplateLibrary } from "./shaderTemplates.js";
export { ShaderLibrary, createDefaultShaderLibrary, compileShaderTemplate, type ShaderTemplateStages } from "@aura3d/rendering";
export type { ShaderTemplateDescriptor, ShaderOutputHook, ShaderVariantDescriptor, ShaderSourcePair, CompiledShaderSource } from "@aura3d/rendering";
export type { UniformGroupField, UniformGroupValue } from "@aura3d/rendering";
export { PortableShaderMaterial, ShaderPreprocessor, registerShaderChunk } from "@aura3d/rendering";
export type { PortableShaderSources, PortableShaderStagePair, PortableShaderUniform, PortableShaderMaterialOptions } from "@aura3d/rendering";
export type { RenderTarget, RenderTargetDescriptor } from "@aura3d/rendering";
// 5.0.0: `Texture` / `Sampler` are values here (procedural IBL and texture authoring), replacing the
// removed `@aura3d/engine/rendering` subpath for templates.
export { Texture, Sampler } from "@aura3d/rendering";
// SH-06 (R-06): value-level render-target factory; `render({ target })` is the consumer.
export { createRenderTarget, defineRenderTarget } from "./renderTarget.js";
// r187 parity (s11): every colour format of the shared table as a render-target format, the typed
// not-renderable error, the per-device support query, typed readback and resize.
export { getRenderTargetFormatSupport, readRenderTargetPixels, readRenderTargetPixelsSync, resizeRenderTarget } from "./renderTarget.js";
export type { RenderTargetHost } from "./renderTarget.js";
export { RenderTargetFormatError, listColorTextureFormats, textureFormatInfo, isColorTextureFormat, isIntegerTextureFormat, isTextureFormatData, toHalfFloat, fromHalfFloat, packR11G11B10F, unpackR11G11B10F, packRGB9E5, unpackRGB9E5, packRGB10A2, unpackRGB10A2, packRGBA4444, unpackRGBA4444, packRGBA5551, unpackRGBA5551, expandPackedRGBA } from "@aura3d/rendering";
// r187 parity (s11): stand-alone availability checks (three's capabilities/WebGL.js and WebGPU.js).
export { isWebGL2Available, isWebGPUAvailable, requestWebGPUAvailability, getWebGL2ErrorMessage, getWebGPUErrorMessage, WEBGL2_ERROR_TEXT, WEBGPU_ERROR_TEXT } from "@aura3d/rendering";
export type { ContextLossSupport } from "@aura3d/rendering";
// r187 parity (s11): shader failure callback (three's renderer.debug.onShaderError); apps use `app.onShaderError`.
export { onShaderFailure } from "@aura3d/rendering";
export type { ShaderFailureListener, ShaderFailureRecord } from "@aura3d/rendering";
// r187 parity (s11): the PMREM generator; `environments.pmrem()` / `environments.prefiltered()` on the root entry use it.
export { createPmremGenerator, pmremMipCount } from "@aura3d/rendering";
export type { PmremCubeSource, PmremEquirectSource, PmremFaceSize, PmremGenerator, PmremMipLevel, PmremOptions, PmremSceneOptions, PmremSceneRenderer, PrefilteredEnvironment } from "@aura3d/rendering";
export type { ColorTextureFormat, RenderTargetColorFormat, RenderTargetDepthFormat, RenderTargetFormatSupport, RenderTargetPixelReadOptions, RenderTargetPixels, TextureFormatInfo, TextureFormatKind } from "@aura3d/rendering";

/** @deprecated 3.1.0, removed 4.0.0. Alias of Renderer. */
export { Renderer as A3DRenderer } from "@aura3d/rendering";
/**
 * @deprecated 3.1.0, removed 4.0.0. Frame helpers the `renderer-imports` codemod
 * points callers at (13 showcase apps import them from this subpath).
 */
export { a3dRenderFrame, a3dRenderFrameAsync } from "../advanced-runtime/a3dCompat.js";
/** @deprecated 3.1.0, removed 4.0.0. Alias of RendererCreateOptions. */
export type { RendererCreateOptions as A3DRendererOptions } from "@aura3d/rendering/contracts";

export { A3DScene, analyzeRgbaFrameMotionRegions, createAnimationMaterialStyle, createAnimationRenderPreset, createECSRenderSource } from "../agent-api/index.js";
export type { A3DSceneMeshOptions, A3DSceneRenderSourceOptions, AnimationFrameVisualInput, AnimationFrameVisualQuality, AnimationMaterialStyle, AnimationMaterialStyleOptions, AnimationRenderPresetOptions, AnimationVisualQualityOptions, ECSRenderLibraries, ECSRenderSourceOptions, FrameBudgetDecision, FrameBudgetInput, FrameMotionRegion, FrameMotionRegionMetrics, ScatterPlan, ScatterPlanOptions } from "../agent-api/index.js";

// 5.0.0: the engine production-runtime SDK (product viewer, glTF/HDR loaders, studio lighting,
// typed GLB actors, game render presets and the performance governor). Its former subpath
// `@aura3d/engine/production-runtime` was deprecated in 4.0.0 with this entry as the destination
// and was removed in 5.0.0 (docs/migration/4-to-5.md, B15).
export * from "../production-runtime/index.js";

// 5.0.0: stylized (cel) rendering and collected-light types the animation-studio template used
// through the removed `@aura3d/engine/rendering` subpath.
export { AnimationToonMaterial, quantizeToonBand } from "@aura3d/rendering";
export type { CollectedLight } from "@aura3d/rendering";

export { getTextureFormatCapabilities, assertTextureFormatUsage, type TextureFormatCapabilities, type TextureFormatUsage } from "@aura3d/rendering";
export type { FramebufferCopyOptions } from "@aura3d/rendering";

export type { SharedTextureSource, TextureViewOptions, AuraTextureMapping, AuraTextureMatrix } from "../agent-api/index.js";

export type {
  ShadowPassLike,
  ShadowPassResolverOptions,
  ShadowPassSource,
  ShadowView,
  ShadowViewMap,
  ShadowViewerWebGL2Context,
  ShadowViewerWebGL2Options,
} from "../agent-api/nodes/shadowViewer.js";

export type {
  AuraIrradianceVolumeOptions, AuraProbeNode as AuraEnvironmentCaptureNode,
  AuraReflectionProbeOptions as AuraReflectionCaptureOptions,
  SceneLightmapOptions, LightmapComputeDevice, ProgressiveLightmap
} from "../agent-api/index.js";

/** @deprecated Use AuraEnvironmentCaptureNode. */
export type { AuraProbeNode } from "../agent-api/index.js";
/** @deprecated Use AuraReflectionCaptureOptions. */
export type { AuraReflectionProbeOptions } from "../agent-api/index.js";
/** @deprecated Import ProbeCubeSource from @aura3d/engine/lighting. */
export type { ProbeCubeSource } from "../agent-api/index.js";
/** @deprecated Import ProbeCubeReadback from @aura3d/engine/lighting. */
export type { ProbeCubeReadback } from "../agent-api/index.js";
/** @deprecated Import ProbeSceneCapture from @aura3d/engine/lighting. */
export type { ProbeSceneCapture } from "../agent-api/index.js";

export type { AuraLineNodes } from "../agent-api/nodes/lines.js";

export type { NativeImageParser } from "@aura3d/assets/importers";
export type { AuraStrokeSource } from "../agent-api/nodes/strokes.js";
export type { MaterialBindings } from "@aura3d/assets/browser";
export type { AuraMatcapMaterialOptions, AuraDepthPreviewMaterialOptions, AuraDistanceMaterialOptions, AuraShadowMaterialOptions } from "../agent-api/index.js";
export type { AuraCausticsMaterialOptions, AuraLightBeamMaterialOptions, AuraStrataMaterialOptions, AuraStrataSlopeOptions } from "../agent-api/nodes/material.visual.js";
export type { AuraClassicMaterialOptions, AuraClassicTexCoords, AuraClassicTexture, AuraClassicToonOptions, AuraLambertMaterialOptions, AuraPhongMaterialOptions, AuraShaderHook, AuraShaderHookChunk, AuraShaderHookSource, AuraShaderHookStages } from "../agent-api/nodes/material.classic.js";
export type { ModelViewerOptions, MountedModelViewer } from "./defineModelViewer.js";
export type { MountedStage, StageObject, StageOptions } from "./defineStage.js";
export type { RippleOptions, SkyDomeOptions } from "../agent-api/materials/reflectionSky.js";
