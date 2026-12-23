/**
 * What `@aura3d/assets` needs from this package at run time: geometry, materials, textures, framing and the shared
 * skinning palette cache.
 *
 * The package root loads every module of the renderer. `@aura3d/engine` ships its own copy of the renderer, so an app
 * that also imports `@aura3d/assets` made its bundler parse the whole renderer twice (6.5.0: `vite build` ran out of
 * Node's default heap on a machine with 7 GB). These are the same modules the root re-exports, so classes and shared
 * state are identical through either entry. Keep it to what `@aura3d/assets` imports.
 *
 * The bare imports keep what loading the root also did: an app that pairs `@aura3d/assets` with the
 * `production-runtime` or `webgpu` entry has nothing else that provides the prd01 frame uniforms, instance buffers and
 * program cache, the physical material lobes (clearcoat, sheen, ...), or the sky of reflection probes.
 */
import "./lanes/prd01.js";
import "./atmosphere/SkyBackgroundPass";
import "./production-runtime/materials/PBRShaderFeatures";
export { Geometry } from "./Geometry";
export { IndexBuffer } from "./IndexBuffer";
export { InstancedPBRMaterial } from "./InstancedPBRMaterial";
export { InstancedUnlitMaterial } from "./InstancedUnlitMaterial";
export { Material } from "./Material";
export { PBRMaterial } from "./PBRMaterial";
export { Sampler } from "./Sampler";
export { setMaterialOpacityState } from "./forward/OpacityState";
export { SkinnedLitMaterial } from "./SkinnedLitMaterial";
export { Texture } from "./Texture";
export { TextureBinding } from "./TextureBinding";
export { TexturedPBRMaterial, isTexturedPbrTextureSlotShaderActive } from "./TexturedPBRMaterial";
export { TexturedUnlitMaterial } from "./TexturedUnlitMaterial";
export { UnlitMaterial } from "./UnlitMaterial";
export { VertexBuffer } from "./VertexBuffer";
export { createExternalParityEnvironmentLighting } from "./ExternalParityRenderPreset";
export { computePerspectiveCameraFrame } from "./CameraFraming";
export { computeSkinnedMorphTargetEnvelopeBounds } from "./SkinningBounds";
export { VertexFormat, vertexFormatHasUvSet, assignCustomAttributeLocations, customAttributeSemantic } from "./VertexFormat";
export { DEFAULT_PBR_ENVIRONMENT_INTENSITY } from "./PBRLightingDefaults";
export { DEFAULT_TEXTURED_PBR_SHADER_NAME } from "./ShaderLibraryCore";
export { applyTextureBudget, releaseTextureBudget } from "./textures/TextureBudget";
export { createLightingDefault } from "./LightingDefaults";
export { createCanonicalProductSceneRenderKit } from "./CanonicalProductScene";
export { triangulateShape } from "./geometry/Support";
export { compressedTextureByteLength } from "./textures/CompressedBlocks";
export { skinningPaletteCache } from "./lane-exports/prd06Palette";
