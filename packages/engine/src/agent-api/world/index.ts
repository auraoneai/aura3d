/**
 * PRD-10 world agent API barrel + the `world` namespace (§7.1): terrain,
 * water, scatter/grass, splines/extrusion, kits, placement, room and street.
 */
export * from "./types.js";
export * from "./environmentProfile.js";
import { environmentProfile, environmentFrame } from "./environmentProfile.js";
export * from "./wind.js";
export * from "./biomes.js";
export * from "./queries.js";
export * from "./terrain.js";
export * from "./water.js";
export * from "./scatter.js";
export * from "./spline.js";
export * from "./kits.js";
export * from "./placement.js";
export * from "./room.js";
export * from "./street.js";
export * from "./runtime.js";
export * from "./clouds.js";
export * from "./vegetation.js";
export * from "./trails.js";

import { worldTerrain } from "./terrain.js";
import { worldWater, type AuraWaterBuilder, type AuraWaterOptions } from "./water.js";
import { worldScatter, worldGrass } from "./scatter.js";
import { worldSpline, worldExtrude } from "./spline.js";
import { worldKits } from "./kits.js";
import { worldPlaceAlong, worldPlaceGrid, worldPlacePoisson } from "./placement.js";
import { worldRoom } from "./room.js";
import { worldStreet } from "./street.js";
import { worldBiome, worldBiomes, worldTimeOfDay, worldWind } from "./timeOfDay.js";
import { setWorldBuilderFlags, withWorldBuilderFlags } from "./flags.js";
import { worldClouds } from "./clouds.js";
import { createTreeMaterials, worldInteractiveGrass, worldTree, worldForest, worldWaterfall, erodeHeightfield } from "./vegetation.js";
import { worldPaintSurface, worldGroundTrail } from "./trails.js";
import { worldDestructible } from "../packs/combatAndPhysicsFx.js";
import { effectsLightning, worldAeolianSurface, worldFlowerMeadow, worldSnowCover } from "./weatherSystems.js";
import {
  worldUnderwater,
  worldWaterNextGen,
  worldWaterfallVolumetric,
  type AuraWaterNextGenBuilder,
  type AuraWaterNextGenOptions,
  type InteractiveTankBuilderOptions
} from "./underwaterAndOcean.js";
import {
  worldCrowd,
  worldFireflies,
  worldFlock,
  worldFoliageRustle,
  worldLeaves,
  worldLivingTree,
  worldUnderstory
} from "./livingWorlds.js";
import {
  worldMetaballs,
  worldSdfVolume,
  worldVoxelDestructible
} from "./destructionAndSdf.js";
import { worldMeshCache } from "../packs/volumetricMedia.js";
import { worldCity, worldOsmCity, worldRoadSpline } from "./urbanSystems.js";
import {
  worldBlackHole,
  worldFloatingOrigin,
  worldPlanet,
  worldPortal
} from "../packs/frontierSystems.js";
import {
  worldLayers,
  worldResetDeformations,
  worldRestore,
  worldSnapshot,
  worldTerrainDem,
  worldDirector
} from "../packs/directingPack.js";
import { worldPcg } from "./pcgWorld.js";

export { setWorldBuilderFlags, withWorldBuilderFlags, worldBuilderFlags, type AuraWorldBuilderFlagSource } from "./flags.js";

function unifiedWorldWater(
  options: AuraWaterNextGenOptions & { readonly mode: "oceanFFT" | "stylized" }
): AuraWaterNextGenBuilder;
function unifiedWorldWater(
  options: AuraWaterNextGenOptions & { readonly interactiveTank: true | InteractiveTankBuilderOptions }
): AuraWaterNextGenBuilder;
function unifiedWorldWater(options: AuraWaterOptions): AuraWaterBuilder;
function unifiedWorldWater(
  options: AuraWaterOptions | AuraWaterNextGenOptions
): AuraWaterBuilder | AuraWaterNextGenBuilder {
  const nextGen = options as AuraWaterNextGenOptions;
  if (
    nextGen.mode === "oceanFFT" ||
    nextGen.mode === "stylized" ||
    nextGen.interactiveTank !== undefined ||
    nextGen.seaState !== undefined ||
    nextGen.cascades !== undefined ||
    nextGen.shoreBreakers !== undefined ||
    nextGen.stylized !== undefined
  ) {
    return worldWaterNextGen(nextGen);
  }
  return worldWater(options);
}

/**
 * §7.1 `world.*` builder namespace. GU47 E-G (WP-7): exported from the
 * `@aura3d/engine` root. `world.scatter` / `world.grass` accept a heightfield
 * sampler `heightAt: (x, z) => y`; `world.useAppFlags(qualityRebuild)` makes
 * builder-time flag reads (`water.surface`, `environments.outdoor`, ...) use
 * the declared `qualityRebuild.flags` before an app exists. For a live app,
 * `world.withAppFlags(app, () => buildScene())` scopes those reads to that app
 * for the synchronous callback without changing another app's declaration.
 */
export const world = {
  environmentProfile,
  environmentFrame,
  terrain: worldTerrain,
  water: unifiedWorldWater,
  waterNextGen: worldWaterNextGen,
  underwater: worldUnderwater,
  waterfallVolumetric: worldWaterfallVolumetric,
  clouds: worldClouds,
  scatter: worldScatter,
  grass: worldGrass,
  interactiveGrass: worldInteractiveGrass,
  tree: worldTree,
  forest: worldForest,
  createTreeMaterials,
  waterfall: worldWaterfall,
  erodeHeightfield,
  paintSurface: worldPaintSurface,
  groundTrail: worldGroundTrail,
  destructible: worldDestructible,
  snowCover: worldSnowCover,
  /** Same builder as `effects.lightning`: a branching lightning bolt node with flash light and optional ground scorch. */
  lightning: effectsLightning,
  aeolianSurface: worldAeolianSurface,
  flowerMeadow: worldFlowerMeadow,
  flock: worldFlock,
  leaves: worldLeaves,
  fireflies: worldFireflies,
  crowd: worldCrowd,
  foliageRustle: worldFoliageRustle,
  understory: worldUnderstory,
  livingTree: worldLivingTree,
  voxelDestructible: worldVoxelDestructible,
  metaballs: worldMetaballs,
  sdfVolume: worldSdfVolume,
  meshCache: worldMeshCache,
  city: worldCity,
  roadSpline: worldRoadSpline,
  osmCity: worldOsmCity,
  planet: worldPlanet,
  blackHole: worldBlackHole,
  floatingOrigin: worldFloatingOrigin,
  portal: worldPortal,
  terrainDem: worldTerrainDem,
  snapshot: worldSnapshot,
  restore: worldRestore,
  resetDeformations: worldResetDeformations,
  layers: worldLayers,
  director: worldDirector,
  pcg: worldPcg,
  spline: worldSpline,
  extrude: worldExtrude,
  kits: worldKits,
  placeAlong: worldPlaceAlong,
  placeGrid: worldPlaceGrid,
  placePoisson: worldPlacePoisson,
  room: worldRoom,
  street: worldStreet,
  biome: worldBiome,
  biomes: worldBiomes,
  timeOfDay: worldTimeOfDay,
  wind: worldWind,
  useAppFlags: setWorldBuilderFlags,
  withAppFlags: withWorldBuilderFlags
} as const;
