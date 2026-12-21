/**
 * PRD-10 world rendering barrel (`@aura3d/rendering/world`): lane modules the
 * engine/production runtime compose. Shader chunks stay registered through
 * `lanes/prd10`.
 */
export * from "./terrain/TerrainHeightTexture.js";
export * from "./terrain/TerrainCdlod.js";
export * from "./terrain/TerrainPatchGeometry.js";
export * from "./terrain/SplatBake.js";
export * from "./terrain/HydraulicErosion.js";
export * from "./terrain/shaders/terrainCdlod.js";
export * from "./terrain/shaders/terrainSplat.js";
export * from "./terrain/shaders/terrain.vert.glsl.js";
export * from "./terrain/shaders/terrainPathS.js";
export * from "./vegetation/InstanceChunkGrid.js";
export * from "./vegetation/WindField.js";
export * from "./chunks.js";
export * from "./vegetation/WindCpu.js";
export * from "./vegetation/FoliageMaterial.js";
export * from "./vegetation/ImpostorMaterial.js";
export * from "./vegetation/GrassField.js";
export * from "./vegetation/InteractiveGrassField.js";
export * from "./vegetation/ProceduralTreeGenerator.js";
export * from "./trails/GroundTrailField.js";
export * from "./vegetation/shaders/wind.js";
export * from "./vegetation/shaders/foliage.js";
export * from "./vegetation/shaders/impostor.js";
export * from "./vegetation/shaders/grass.js";
export * from "./vegetation/shaders/grassPathS.js";
export * from "./water/GerstnerWaves.js";
export * from "./water/SierraWaterSpectrum.js";
export * from "./water/WaterWakeField.js";
export * from "./water/WaterMaterial.js";
export * from "./water/SceneCopyFallback.js";
export * from "./water/ReflectionViewPass.js";
export * from "./water/UnderwaterState.js";
export * from "./water/shaders/gerstner.js";
export * from "./water/shaders/water.js";
export * from "./water/shaders/caustics.js";
export * from "./space/SpaceSkyBake.js";
export * from "./space/PlanetMaterial.js";
export * from "./space/shaders/spaceBake.js";
export * from "./space/shaders/planet.js";
// T6.5 — the lane's flag-aware entry points to EnvironmentPresetPack
// (rendering/index.ts is owner-01; the subpath is the lane's public seam).
export { presetPackExposureFactor, presetPackSsimReference } from "../EnvironmentPresetPack.js";
export type { PresetPackSsimReference } from "../EnvironmentPresetPack.js";
export * from "../atmosphere/MediumIntegrator.js";

// Aura3D 6.4.0 — Next-Gen World Systems (Weather, Underwater/FFT Ocean, Living Worlds, Marching Cubes, Urban, Space, Portals, DEM Terrain & PCG)
export * from "./weather/OccludedRainAndLens.js";
export * from "./weather/SnowAccumulationField.js";
export * from "./weather/BranchingLightning.js";
export * from "./weather/AeolianSandAndFlowers.js";
export * from "./water/UnderwaterBiome.js";
export * from "./water/OceanFftCompute.js";
export * from "./water/StylizedWaterShader.js";
export * from "./living/GpuBoidsFlock.js";
export * from "./living/GpuCrowdVatImpostor.js";
export * from "./living/UniversalOctahedralImpostor.js";
export * from "./sdf/WebGpuMarchingCubes.js";
export * from "./urban/ParallaxInteriorRoom.js";
export * from "./urban/ProceduralCityAndRoads.js";
export * from "./urban/OsmCityLoader.js";
export * from "./urban/NeonAndLedSignage.js";
export * from "./space/BrunetonPlanet.js";
export * from "./space/RelativisticBlackHole.js";
export * from "./space/AuroraAndNebula.js";
export * from "./space/FloatingOrigin.js";
export * from "./portals/NonEuclideanPortal.js";
export * from "./terrain/UsgsDemTerrainLoader.js";
export * from "./pcg/PcgBiomeGraph.js";
export * from "./vegetation/TreeLodSimplify.js";
