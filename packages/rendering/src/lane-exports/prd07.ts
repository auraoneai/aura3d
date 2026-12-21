/**
 * Side-effect-free exports and explicit registrar for rendering lane prd07
 * (particles, sky, fog, wetness, decals, volumetric fog).
 */

import { particleRenderHookSlot } from "../contracts/particles";
import { skyBackgroundSlot } from "../contracts/atmosphere";
import { registerShaderFeature } from "../contracts/program";
import { disposePrd07GpuSimsForOwner, particlePassFor, registerPrd07Contributors } from "../vfx/contributors";
import { registerPrd07DisposeGpuSimsHook } from "../program/StockRegistries";
import { skyPassFor } from "../atmosphere/SkyBackgroundPass";
import { registerParticleChunks } from "../vfx/shaders/particle.glsl";
import { registerSkyChunks } from "../atmosphere/sky.glsl";
import { registerPrd07Chunks } from "../atmosphere/fogChunks";
import { registerPrd07VolumeChunk } from "../vfx/shaders/volume.glsl";
import { PRD07_FOG_FEATURE, PRD07_WETNESS_FEATURE } from "../vfx/replayFeatureIdentity";

let registered = false;

export function registerPrd07RenderingLane(): void {
  if (registered) return;
  registered = true;

  // Bind through this module's live ESM import so spies on `vfx/contributors`
  // (`disposePrd07GpuSimsForOwner`) remain observable from `Renderer.dispose`.
  registerPrd07DisposeGpuSimsHook((device, owner) => disposePrd07GpuSimsForOwner(device, owner));
  if (!particleRenderHookSlot.provided) particleRenderHookSlot.provide((device) => particlePassFor(device));
  if (!skyBackgroundSlot.provided) skyBackgroundSlot.provide((device) => skyPassFor(device));

  registerPrd07Contributors();

  registerParticleChunks();
  registerSkyChunks();
  registerPrd07Chunks();
  registerPrd07VolumeChunk();

  try {
    registerShaderFeature(PRD07_FOG_FEATURE);
    registerShaderFeature(PRD07_WETNESS_FEATURE);
  } catch (error) {
    if (!(error instanceof Error && error.message.startsWith("SHADER_FEATURE"))) throw error;
  }
}

export { particlePassFor, notePrd07VolumetricGpuMs, froxelBudgetMs, prd07VolumetricCostFallback, lastParticleUpdateMs } from "../vfx/contributors";
export { skyPassFor, skyDrawPassFor, SkyBackgroundPass } from "../atmosphere/SkyBackgroundPass";
export { skyCloudsFrameReport, skyCloudsBudget, resolveSkyClouds, hillaireSkyAmbient, SKY_CLOUDS_BUDGETS } from "../atmosphere/SkyClouds";
export type { HillaireSkyAmbient, SkyCloudsFrameReport, SkyCloudsBudget, SkyCloudsState, WorldCloudsSourceRecord } from "../atmosphere/SkyClouds";
export { ParticleBatchPass } from "../vfx/ParticleBatchPass";
export type { ParticlePassDiagnostics } from "../vfx/ParticleBatchPass";
export { ParticleInstanceRing, PARTICLE_INSTANCE_FLOATS } from "../vfx/ParticleInstanceLayout";
export { skyFrame, evaluateSky } from "../atmosphere/SkyEval";
export {
  PRD07_FOG_DEFAULTS,
  FOG_MODE,
  resolvePrd07FogSpec,
  heightFogTau,
  fogTau,
  fogAmount,
  fogInscatter,
  absorptionTransmittance,
  applyFog,
  legacyEnvironmentFogFactor,
  legacyParityFogAmount,
  legacyUniformsFromPacked,
  packLegacy,
  packV2,
  parseFogColor,
  skyHorizonRadiance
} from "../atmosphere/HeightFog";
export type { Prd07FogSpec, LegacyFogUniforms, PackedLegacyFog, PackedFogUniforms } from "../atmosphere/HeightFog";
export {
  A3D_MAX_FOG_VOLUMES,
  rayBoxSegment,
  rayEllipsoidSegment,
  rayVolumeSegmentLength,
  fogVolumesTau,
  packFogVolumes
} from "../atmosphere/FogVolumes";
export type { Prd07FogVolume } from "../atmosphere/FogVolumes";
export { PRD07_FOG_CHUNK_GLSL, PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL } from "../atmosphere/shaders/fog.glsl";
export { ParticleGpuSim, particleGpuSimAvailable, gpuSimCpuStep, gpuSimEmit, a3dValueNoise, a3dCurlNoise } from "../vfx/ParticleGpuSim";
export type { GpuSimSpec, GpuSimEmitterSpec, ParticleGpuSimState } from "../vfx/ParticleGpuSim";
export { PRD07_GPU_SIM_MARKER, gpuSimVertexSource, gpuSimPositionFragmentSource, gpuSimVelocityFragmentSource } from "../vfx/shaders/gpu-sim.glsl";
export { ProceduralVolumeEmitter, VOLUME_PRESETS, VOLUME_SPRITE_LIMITS, volumeSpriteScreenSize, proceduralVolumePos, proceduralVolumeEdgeFade, a3dHash31Cpu } from "../vfx/ProceduralVolumeEmitter";
export type { VolumeEmitterSpec } from "../vfx/ProceduralVolumeEmitter";
export { PRD07_VOLUME_CHUNK_GLSL, registerPrd07VolumeChunk } from "../vfx/shaders/volume.glsl";
export { VolumetricFogPass, froxelGridFor, invertRigid } from "../atmosphere/VolumetricFogPass";
export type { FroxelGridSpec, VolumetricFogPassInput } from "../atmosphere/VolumetricFogPass";
export { resolveQrVolumetricFog, qrVolumetricModeForTier, qrVolumetricColor, resolveVolumetricNoise, volumetricValueNoise } from "../VolumetricFog";
export type { QrVolumetricMode, QrVolumetricFogParams, QrVolumetricResolution, ResolvedVolumetricFogNoise, VolumetricFogNoiseSpec } from "../VolumetricFog";
export { PRD07_WETNESS_CHUNK_GLSL, setPrd07WetnessState, prd07WetnessState, applyWetnessMaterialCpu, noteWetnessPending, resetWetnessPending } from "../atmosphere/shaders/wetness.glsl";
export { volumetricInjectVertexSource, volumetricInjectFragmentSource, PRD07_VOLUMETRIC_MARKER } from "../atmosphere/shaders/volumetric-inject.glsl";
export { volumetricIntegrateVertexSource, volumetricIntegrateFragmentSource } from "../atmosphere/shaders/volumetric-integrate.glsl";
export { volumetricApplyVertexSource, volumetricApplyFragmentSource } from "../atmosphere/shaders/volumetric-apply.glsl";
export { preethamFrame, preethamEvaluate, sunDirection } from "../atmosphere/PreethamSky";
export { VfxAtlas } from "../vfx/VfxAtlas";
export type { VfxAtlasDecal, VfxAtlasManifest, VfxAtlasManifestDecals, VfxAtlasOptions, VfxAtlasSequence } from "../vfx/VfxAtlas";
export { RibbonBatch, RibbonTrail, RIBBON_VERTEX_FLOATS } from "../vfx/RibbonBatch";
export type { RibbonGeometry, RibbonOrientation, RibbonPoint, RibbonTrailOptions } from "../vfx/RibbonBatch";
export { RibbonPass, RIBBON_VERTEX_FORMAT } from "../vfx/RibbonPass";
export { MeshParticleBatch, MESH_INSTANCE_FLOATS } from "../vfx/MeshParticleBatch";
export type { MeshParticleBatchOptions, MeshParticleSpawn } from "../vfx/MeshParticleBatch";
export { BeamPass } from "../vfx/BeamPass";
export type { BeamDrawSpec } from "../vfx/BeamPass";
export { MeshParticlePass } from "../vfx/MeshParticlePass";
export type { MeshParticleFeed } from "../vfx/MeshParticlePass";
export { DecalBatch, DECAL_TIER_CAP, DECAL_VERTEX_FLOATS, decalQuadGeometry, decalLifeAlpha, ribbonStripToDecalGeometry } from "../vfx/DecalBatch";
export type { DecalBlendMode, DecalGeometry, DecalSlotOptions, DecalVertexData } from "../vfx/DecalBatch";
export { DecalPass, DECAL_VERTEX_FORMAT } from "../vfx/DecalPass";
export type { DecalPassOptions, DecalTextureResolver } from "../vfx/DecalPass";
export { DECAL_SHADER_MARKER, decalVertexSource, decalFragmentSource, decalProgramKey } from "../vfx/shaders/decal.glsl";
export { PARTICLE_GPU_BUDGET_MS, particleGpuBudgetMs, LowResAutoBudget, LowResParticleTarget } from "../vfx/LowResParticles";
export { LOWRES_COMPOSITE_SHADER_MARKER, lowResCompositeVertexSource, lowResCompositeFragmentSource, lowResCompositeProgramKey } from "../vfx/shaders/lowresComposite.glsl";
export type { LowResCompositeDefines } from "../vfx/shaders/lowresComposite.glsl";
export type { DecalProgramDefines } from "../vfx/shaders/decal.glsl";
export { BEAM_SHADER_MARKER, beamVertexSource, beamFragmentSource, beamProgramKey } from "../vfx/shaders/beam.glsl";
export { MESH_PARTICLE_SHADER_MARKER, meshParticleVertexSource, meshParticleFragmentSource } from "../vfx/shaders/mesh-particle.glsl";
export {
  assertPrd07RendererLeaseAvailable,
  assertPrd07RendererOperation,
  beginPrd07RendererOperation,
  bindPrd07RendererAuthority,
  endPrd07RendererOperation,
  withBorrowedPrd07RendererOperation,
  withPrd07RendererCanvasLock,
  type Prd07RendererOperation
} from "../vfx/Prd07RendererBridge";
export { isPrd07DeviceLeaseBusy } from "../vfx/Prd07FrameAdapter";
