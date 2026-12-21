/**
 * Aura3D 6.4.2 — Dynamic Weather, Roof-Occluded Rain, Camera-Lens Raindrops, Snow Accumulation,
 * 3D Branching Lightning, Volumetric Tornado, Heat Haze & Aeolian Sand/Flower Meadow Agent API (WP-08):
 *   - `weatherRainOccluded({ occluded?, count?, heightMapSize?, splashes?, wind?, ripples? })`
 *   - `effectsLensRain({ intensity?, mist?, wind?, mergingDrops? })`
 *   - `worldSnowCover({ amount?, slopeBias?, sparkle?, trails?, meltRate?, season? })`
 *   - `effectsLightning({ from, to, branches?, jitter?, flashIntensity?, color?, groundDecal? })`
 *   - `effectsTornado({ position, height?, baseRadius?, topRadius?, swirlSpeed?, debrisCount?, dustSkirt? })`
 *   - `effectsHeatHaze({ strength?, riseSpeed?, startDistance?, mask? })`
 *   - `worldAeolianSurface({ biome: "sand" | "snow", glints?, gusts?, wind? })`
 *   - `worldFlowerMeadow({ budget?, species?, windStrength?, heightAt? })`
 *
 * Pure, side-effect-free builders with 0 B minimal WebGL2 cube startup impact and paired
 * WebGPU (WGSL compute/vertex/fragment) + WebGL2 (GLSL ES 3.00) shader specs.
 */

import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import type { AuraColor, AuraCustomMaterialSpec, AuraTextureRef, AuraVec3 } from "../nodes/types.js";
import { parseAuraColor } from "../color.js";
import { texture } from "../nodes/texture.js";
import { postEffectBuilders } from "../nodes/effects.post.js";
import type { AuraWorldNodeBase } from "./types.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";
import {
  OccludedRainField,
  LensRainPass,
  createOccludedRainShaderSpec,
  createLensRainPass,
  LENS_RAIN_MIST_RESOLUTION,
  SnowAccumulationSystem,
  SEASON_PROFILES,
  WEATHER_SEASONS,
  sampleSeasonMorph,
  seasonToPhase,
  createSnowAccumulationShaderSpec,
  generateLightningBolt,
  buildLightningRibbonMesh,
  createLightningShaderSpec,
  VolumetricTornadoSystem,
  createVolumetricTornadoShaderSpec,
  HeatHazePass,
  createHeatHazePass,
  AeolianSurfaceSystem,
  createAeolianSurfaceShaderSpec,
  FlowerMeadowField,
  DEFAULT_FLOWER_SPECIES,
  createFlowerMeadowShaderSpec,
  type AeolianBiome,
  type AeolianSurfaceOptions,
  type AeolianSurfaceSample,
  type FlowerInstanceSample,
  type FlowerMeadowOptions,
  type FlowerSpeciesProfile,
  type HeatHazeMaskMode,
  type HeatHazeOptions,
  type HeatHazePassDescriptor,
  type LensDroplet,
  type LensRainOptions,
  type LensRainPassDescriptor,
  type LensRainStepSummary,
  type LightningBoltGeometry,
  type LightningBoltOptions,
  type LightningFlashCurveSample,
  type LightningRibbonMesh,
  type MeadowCameraFrustum,
  type MeadowCullResult,
  type OccludedRainOptions,
  type OccludedRainStepResult,
  type RaindropSample,
  type RoofOccluderBox,
  type RoofOccluderDisc,
  type SeasonWeatherProfile,
  type SnowAccumulationOptions,
  type SnowFootprintSample,
  type SplashRippleSlot,
  type VolumetricTornadoOptions,
  type VortexForceSample,
  type WeatherSeason
} from "@aura3d/rendering/world";

export {
  OccludedRainField,
  LensRainPass,
  createOccludedRainShaderSpec,
  createLensRainPass,
  SnowAccumulationSystem,
  SEASON_PROFILES,
  WEATHER_SEASONS,
  sampleSeasonMorph,
  seasonToPhase,
  createSnowAccumulationShaderSpec,
  generateLightningBolt,
  buildLightningRibbonMesh,
  createLightningShaderSpec,
  VolumetricTornadoSystem,
  createVolumetricTornadoShaderSpec,
  HeatHazePass,
  createHeatHazePass,
  AeolianSurfaceSystem,
  createAeolianSurfaceShaderSpec,
  FlowerMeadowField,
  DEFAULT_FLOWER_SPECIES,
  createFlowerMeadowShaderSpec,
  type AeolianBiome,
  type AeolianSurfaceOptions,
  type AeolianSurfaceSample,
  type FlowerInstanceSample,
  type FlowerMeadowOptions,
  type FlowerSpeciesProfile,
  type HeatHazeMaskMode,
  type HeatHazeOptions,
  type HeatHazePassDescriptor,
  type LensDroplet,
  type LensRainOptions,
  type LensRainPassDescriptor,
  type LensRainStepSummary,
  type LightningBoltGeometry,
  type LightningBoltOptions,
  type LightningFlashCurveSample,
  type LightningRibbonMesh,
  type MeadowCameraFrustum,
  type MeadowCullResult,
  type OccludedRainOptions,
  type OccludedRainStepResult,
  type RaindropSample,
  type RoofOccluderBox,
  type RoofOccluderDisc,
  type SeasonWeatherProfile,
  type SnowAccumulationOptions,
  type SnowFootprintSample,
  type SplashRippleSlot,
  type VolumetricTornadoOptions,
  type VortexForceSample,
  type WeatherSeason
};

// ============================================================================
// Shared Pure Helpers
// ============================================================================

type WeatherColorInput = AuraColor | readonly [number, number, number];

function resolveLinearRgb(input: WeatherColorInput, where: string): readonly [number, number, number] {
  if (Array.isArray(input)) {
    if (input.length !== 3 || !input.every((c) => typeof c === "number" && Number.isFinite(c))) {
      throw new RangeError(`${where}: RGB tuple must contain 3 finite numbers`);
    }
    return [input[0]!, input[1]!, input[2]!];
  }
  if (typeof input === "string" || typeof input === "number") {
    const [r, g, b] = parseAuraColor(input);
    return [r, g, b];
  }
  throw new RangeError(`${where}: invalid color input`);
}

function createLinearDataTexture(
  data: Uint8Array,
  width: number,
  height: number,
  wrap: "clamp" | "repeat",
  filter: "linear" | "nearest"
): AuraTextureRef {
  const handle = texture.data({
    data,
    width,
    height,
    colorSpace: "linear"
  });
  handle.wrapS = wrap;
  handle.wrapT = wrap;
  handle.minFilter = filter;
  handle.magFilter = filter;
  return handle;
}

// ============================================================================
// 1. weatherRainOccluded — Roof-Occluded GPU Rain & Splash Ripples
// ============================================================================

export interface AuraOccludedRainOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly occluded?: boolean;
  readonly count?: number;
  readonly heightMapSize?: number;
  readonly worldExtent?: number;
  readonly originX?: number;
  readonly originZ?: number;
  readonly ceilingY?: number;
  readonly groundY?: number;
  readonly fallSpeed?: number;
  readonly wind?: AuraVec3;
  readonly splashes?: boolean;
  readonly ripples?: boolean;
  readonly seed?: number;
}

export interface AuraOccludedRainNode extends AuraWorldNodeBase {
  readonly kind: "occludedRain";
  readonly id: string;
  readonly options: AuraOccludedRainOptions;
}

export interface AuraOccludedRainHandle {
  readonly id: string;
  readonly field: OccludedRainField;
  readonly heightMapTexture: AuraTextureRef;
  registerBoxOccluder(box: RoofOccluderBox): void;
  registerDiscOccluder(disc: RoofOccluderDisc): void;
  bakeHeightMap(sampleHighestOccluderY: (worldX: number, worldZ: number) => number): void;
  clearOccluders(baseGroundY?: number): void;
  recenter(originX: number, originZ: number): void;
  sampleRoofHeight(worldX: number, worldZ: number): number;
  isOccluded(worldX: number, worldY: number, worldZ: number): boolean;
  step(dt: number): OccludedRainStepResult;
  sampleDrop(index: number): RaindropSample;
  getSplashRipples(): readonly SplashRippleSlot[];
  flush(): boolean;
  shaderSpec(options?: { readonly color?: WeatherColorInput; readonly opacity?: number }): AuraCustomMaterialSpec;
}

export type AuraOccludedRainBuilder = AuraWorldNodeBuilder<AuraOccludedRainNode> & {
  readonly handle: AuraOccludedRainHandle;
};

/** Occluders the app registered on `.handle`; the mounted rain re-applies them after each scene height-map bake. */
export interface OccludedRainUserOccluders {
  readonly boxes: RoofOccluderBox[];
  readonly discs: RoofOccluderDisc[];
  bake: ((worldX: number, worldZ: number) => number) | null;
}

export interface OccludedRainRecord {
  readonly node: AuraOccludedRainNode;
  readonly field: OccludedRainField;
  readonly handle: AuraOccludedRainHandle;
  readonly user: OccludedRainUserOccluders;
}

const occludedRainRecords = new Map<string, OccludedRainRecord>();
let occludedRainSeq = 0;

/** Lane-internal: the rain field and handle behind a `weather.rain` node id (the mounted handler reads it). */
export function occludedRainRecordFor(id: string): OccludedRainRecord | null {
  return occludedRainRecords.get(id) ?? null;
}

/**
 * Builder for rain occluded by scene geometry, with splash rings (`weather.rain({ occluded: true, ... })`).
 *
 * `scene().add(weather.rain(...))` mounts the rain on WebGL2 and WebGPU: `count` wind-slanted camera-facing streaks
 * falling from `ceilingY` through a `worldExtent` square volume centred on `originX/originZ` (or the node position),
 * plus splash rings, all animated in the vertex stage (one instanced draw each). With `occluded` (default on) the
 * mounted rain bakes a top-down height map of the scene's opaque geometry (every opaque render item, CPU-rasterised
 * into `heightMapSize²` texels, re-baked when the scene's items or their transforms change, at most four times a
 * second): drops stop at the highest surface under them, so nothing falls under roofs, bridges, canopies or
 * overhangs, and splashes land on roofs and open ground only. Occluders registered on `.handle` (`registerBoxOccluder`,
 * `registerDiscOccluder`, `bakeHeightMap`) are added on top of the scene bake. `.handle.step(dt)` remains a separate
 * CPU simulation for gameplay queries (`isOccluded`, `sampleRoofHeight` read the same height map).
 *
 * @example
 * scene().add(weather.rain({ occluded: true, count: 12000, worldExtent: 60 }));
 */
export function weatherRainOccluded(options: AuraOccludedRainOptions = {}): AuraOccludedRainBuilder {
  const field = new OccludedRainField({
    ...(options.occluded !== undefined ? { occluded: options.occluded } : {}),
    ...(options.count !== undefined ? { count: options.count } : {}),
    ...(options.heightMapSize !== undefined ? { heightMapSize: options.heightMapSize } : {}),
    ...(options.worldExtent !== undefined ? { worldExtent: options.worldExtent } : {}),
    ...(options.originX !== undefined ? { originX: options.originX } : {}),
    ...(options.originZ !== undefined ? { originZ: options.originZ } : {}),
    ...(options.ceilingY !== undefined ? { ceilingY: options.ceilingY } : {}),
    ...(options.groundY !== undefined ? { groundY: options.groundY } : {}),
    ...(options.fallSpeed !== undefined ? { fallSpeed: options.fallSpeed } : {}),
    ...(options.wind !== undefined ? { wind: options.wind } : {}),
    ...(options.splashes !== undefined ? { splashes: options.splashes } : {}),
    ...(options.ripples !== undefined ? { ripples: options.ripples } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {})
  });

  const id = options.id ?? `occluded-rain-${++occludedRainSeq}`;
  const node: AuraOccludedRainNode = {
    kind: "occludedRain",
    id,
    name: options.name ?? id,
    options
  };
  const user: OccludedRainUserOccluders = { boxes: [], discs: [], bake: null };

  let heightTex: AuraTextureRef | undefined;
  const ensureHeightTex = (): AuraTextureRef =>
    (heightTex ??= createLinearDataTexture(
      field.heightMapPixels,
      field.heightMapSize,
      field.heightMapSize,
      "clamp",
      "nearest"
    ));

  const handle: AuraOccludedRainHandle = {
    id,
    field,
    get heightMapTexture() { return ensureHeightTex(); },
    registerBoxOccluder: (box) => { user.boxes.push(box); field.registerBoxOccluder(box); },
    registerDiscOccluder: (disc) => { user.discs.push(disc); field.registerDiscOccluder(disc); },
    bakeHeightMap: (fn) => { user.bake = fn; field.bakeHeightMap(fn); },
    clearOccluders: (baseGroundY) => { user.boxes.length = 0; user.discs.length = 0; user.bake = null; field.clearOccluders(baseGroundY); },
    recenter: (ox, oz) => field.recenter(ox, oz),
    sampleRoofHeight: (x, z) => field.sampleRoofHeight(x, z),
    isOccluded: (x, y, z) => field.isOccluded(x, y, z),
    step: (dt) => field.step(dt),
    sampleDrop: (idx) => field.sampleDrop(idx),
    getSplashRipples: () => field.getSplashRipples(),
    flush() {
      if (field.consumeDirty() && heightTex) {
        heightTex.needsUpdate = true;
        return true;
      }
      return false;
    },
    shaderSpec(shaderOptions = {}) {
      return createOccludedRainShaderSpec({
        field,
        roofHeightMap: ensureHeightTex(),
        ...(shaderOptions.color !== undefined
          ? { color: resolveLinearRgb(shaderOptions.color, "weatherRainOccluded.color") }
          : {}),
        ...(shaderOptions.opacity !== undefined ? { opacity: shaderOptions.opacity } : {})
      }) as unknown as AuraCustomMaterialSpec;
    }
  };

  occludedRainRecords.set(id, { node, field, handle, user });

  const builder = new AuraWorldNodeBuilder<AuraOccludedRainNode>({ ...node }) as AuraOccludedRainBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

// ============================================================================
// 2. effectsLensRain — Sliding/Merging Spherical-Cap Lens Raindrops & Mist
// ============================================================================

export interface AuraLensRainBuilderOptions extends LensRainOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraLensRainHandle {
  readonly pass: LensRainPass;
  readonly descriptor: LensRainPassDescriptor;
  readonly postPass: AuraCustomPostPass;
  readonly mistTexture: AuraTextureRef;
  readonly dropletTexture: AuraTextureRef;
  step(dt: number): LensRainStepSummary;
  addDroplet(u: number, v: number, radius: number, vu?: number, vv?: number): number;
  wipeMist(u: number, v: number, radius: number, amount?: number): void;
  sampleMist(u: number, v: number): number;
  getDroplets(): readonly LensDroplet[];
  flush(): boolean;
}

/**
 * 1-line builder for multi-pass sliding/merging spherical-cap camera-lens raindrop refraction
 * and wipeable condensation mist (`effects.lensRain({ intensity?, mist?, wind?, mergingDrops? })`).
 */
export function effectsLensRain(options: AuraLensRainBuilderOptions = {}): AuraLensRainHandle {
  const pass = new LensRainPass({
    ...(options.intensity !== undefined ? { intensity: options.intensity } : {}),
    ...(options.mist !== undefined ? { mist: options.mist } : {}),
    ...(options.wind !== undefined ? { wind: options.wind } : {}),
    ...(options.mergingDrops !== undefined ? { mergingDrops: options.mergingDrops } : {}),
    ...(options.maxDroplets !== undefined ? { maxDroplets: options.maxDroplets } : {}),
    ...(options.refractionStrength !== undefined ? { refractionStrength: options.refractionStrength } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {})
  });
  const descriptor = pass.getPassDescriptor();
  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? "aura-weather:lens-rain",
    order: options.order ?? descriptor.order,
    glsl: descriptor.fragmentBodyGlsl,
    wgsl: descriptor.wgsl,
    uniforms: descriptor.uniforms,
    inputs: [...descriptor.inputs],
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  let mistTex: AuraTextureRef | undefined;
  let dropletTex: AuraTextureRef | undefined;
  const ensureMistTex = (): AuraTextureRef =>
    (mistTex ??= createLinearDataTexture(
      pass.mistPixels,
      LENS_RAIN_MIST_RESOLUTION,
      LENS_RAIN_MIST_RESOLUTION,
      "clamp",
      "linear"
    ));
  const ensureDropletTex = (): AuraTextureRef =>
    (dropletTex ??= createLinearDataTexture(
      pass.dropletPixels,
      pass.options.maxDroplets,
      1,
      "clamp",
      "nearest"
    ));

  return {
    pass,
    descriptor,
    postPass,
    get mistTexture() { return ensureMistTex(); },
    get dropletTexture() { return ensureDropletTex(); },
    step: (dt) => pass.step(dt),
    addDroplet: (u, v, radius, vu, vv) => pass.addDroplet(u, v, radius, vu, vv),
    wipeMist: (u, v, radius, amount) => pass.wipeMist(u, v, radius, amount),
    sampleMist: (u, v) => pass.sampleMist(u, v),
    getDroplets: () => pass.getDroplets(),
    flush() {
      if (pass.consumeDirty()) {
        if (mistTex) mistTex.needsUpdate = true;
        if (dropletTex) dropletTex.needsUpdate = true;
        return Boolean(mistTex || dropletTex);
      }
      return false;
    }
  };
}

// ============================================================================
// 3. worldSnowCover — Upward-Normal Snow Cover, Ping-Pong Footprints & 4-Season Morph
// ============================================================================

export interface AuraSnowCoverOptions extends AuraWorldNodeBase, SnowAccumulationOptions {
  readonly id?: string;
}

export interface AuraSnowCoverNode extends AuraWorldNodeBase {
  readonly kind: "snowCover";
  readonly id: string;
  readonly options: AuraSnowCoverOptions;
}

export interface AuraSnowCoverHandle {
  readonly id: string;
  readonly system: SnowAccumulationSystem;
  readonly footprintTexture: AuraTextureRef;
  readonly seasonProfile: SeasonWeatherProfile;
  stampFootprint(x: number, z: number, radius: number, depth?: number): void;
  computeFootprintNormal(x: number, z: number): readonly [number, number, number];
  evaluateSurfaceCover(normal: AuraVec3, altitudeMeters?: number): number;
  setAmount(amount: number): void;
  setSeason(season: WeatherSeason): void;
  setSeasonPhase(phase: number): void;
  step(dt: number, snowfallRate?: number): void;
  sampleAt(x: number, z: number): SnowFootprintSample;
  clear(): void;
  flush(): boolean;
  shaderSpec(options?: { readonly sunDir?: AuraVec3; readonly sunColor?: WeatherColorInput }): AuraCustomMaterialSpec;
}

export type AuraSnowCoverBuilder = AuraWorldNodeBuilder<AuraSnowCoverNode> & {
  readonly handle: AuraSnowCoverHandle;
};

const snowCoverRecords = new Map<string, { readonly node: AuraSnowCoverNode; readonly system: SnowAccumulationSystem }>();
let snowCoverSeq = 0;

/**
 * 1-line builder for upward-normal GPU snow cover, persistent ping-pong footprint deformation
 * with raised rim normals, view-dependent micro-crystal sparkle, melt rate, and 4-season weather morph.
 */
export function worldSnowCover(options: AuraSnowCoverOptions = {}): AuraSnowCoverBuilder {
  const system = new SnowAccumulationSystem({
    ...(options.amount !== undefined ? { amount: options.amount } : {}),
    ...(options.slopeBias !== undefined ? { slopeBias: options.slopeBias } : {}),
    ...(options.windDirection !== undefined ? { windDirection: options.windDirection } : {}),
    ...(options.sparkle !== undefined ? { sparkle: options.sparkle } : {}),
    ...(options.trails !== undefined ? { trails: options.trails } : {}),
    ...(options.meltRate !== undefined ? { meltRate: options.meltRate } : {}),
    ...(options.season !== undefined ? { season: options.season } : {}),
    ...(options.seasonPhase !== undefined ? { seasonPhase: options.seasonPhase } : {}),
    ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
    ...(options.span !== undefined ? { span: options.span } : {}),
    ...(options.maxDepth !== undefined ? { maxDepth: options.maxDepth } : {}),
    ...(options.rimHeight !== undefined ? { rimHeight: options.rimHeight } : {})
  });

  const id = options.id ?? `snow-cover-${++snowCoverSeq}`;
  const node: AuraSnowCoverNode = {
    kind: "snowCover",
    id,
    name: options.name ?? id,
    options
  };
  snowCoverRecords.set(id, { node, system });

  let footprintTex: AuraTextureRef | undefined;
  const ensureFootprintTex = (): AuraTextureRef =>
    (footprintTex ??= createLinearDataTexture(
      system.pixels,
      system.resolution,
      system.resolution,
      "repeat",
      "linear"
    ));

  const handle: AuraSnowCoverHandle = {
    id,
    system,
    get footprintTexture() { return ensureFootprintTex(); },
    get seasonProfile() { return system.seasonProfile; },
    stampFootprint: (x, z, radius, depth) => system.stampFootprint(x, z, radius, depth),
    computeFootprintNormal: (x, z) => system.computeFootprintNormal(x, z),
    evaluateSurfaceCover: (normal, altitude) => system.evaluateSurfaceCover(normal, altitude),
    setAmount: (amount) => system.setAmount(amount),
    setSeason: (season) => system.setSeason(season),
    setSeasonPhase: (phase) => system.setSeasonPhase(phase),
    step: (dt, snowfallRate) => system.step(dt, snowfallRate),
    sampleAt: (x, z) => system.sampleAt(x, z),
    clear() {
      system.clear();
      if (footprintTex) footprintTex.needsUpdate = true;
    },
    flush() {
      if (system.consumeDirty() && footprintTex) {
        footprintTex.needsUpdate = true;
        return true;
      }
      return false;
    },
    shaderSpec(shaderOptions = {}) {
      return createSnowAccumulationShaderSpec({
        system,
        footprintMap: ensureFootprintTex(),
        ...(shaderOptions.sunDir !== undefined ? { sunDir: shaderOptions.sunDir } : {}),
        ...(shaderOptions.sunColor !== undefined
          ? { sunColor: resolveLinearRgb(shaderOptions.sunColor, "worldSnowCover.sunColor") }
          : {})
      }) as unknown as AuraCustomMaterialSpec;
    }
  };

  const builder = new AuraWorldNodeBuilder<AuraSnowCoverNode>({ ...node }) as AuraSnowCoverBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

// ============================================================================
// 4. effectsLightning — 3D Branching Lightning Bolts + Sheet Flash + Thunder
// ============================================================================

export interface AuraLightningOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly from: AuraVec3;
  readonly to: AuraVec3;
  readonly branches?: number;
  readonly jitter?: number;
  readonly subdivisions?: number;
  readonly baseRadius?: number;
  readonly flashIntensity?: number;
  readonly color?: WeatherColorInput;
  readonly groundDecal?: boolean;
  readonly maxBranchDepth?: number;
  readonly seed?: number;
}

export interface AuraLightningNode extends AuraWorldNodeBase {
  readonly kind: "branchingLightning";
  readonly id: string;
  readonly options: AuraLightningOptions;
}

export interface AuraLightningHandle {
  readonly id: string;
  readonly bolt: LightningBoltGeometry;
  regenerate(nextSeed?: number): LightningBoltGeometry;
  sampleFlashCurve(ageSeconds: number, distanceMeters?: number): LightningFlashCurveSample;
  ribbonMesh(): LightningRibbonMesh;
  shaderSpec(options?: { readonly boltAlpha?: number; readonly timeSeconds?: number }): AuraCustomMaterialSpec;
}

export type AuraLightningBuilder = AuraWorldNodeBuilder<AuraLightningNode> & {
  readonly handle: AuraLightningHandle;
};

let lightningSeq = 0;

/**
 * 1-line builder for deterministic seeded recursive midpoint/Laplacian 3D branching lightning bolts,
 * internal cloud sheet-lightning flash, thunder directional light curve, and ground scorch decals.
 */
export function effectsLightning(options: AuraLightningOptions): AuraLightningBuilder {
  if (!options) {
    throw new RangeError("effectsLightning: options with `from` and `to` are required");
  }
  const colorRgb =
    options.color !== undefined ? resolveLinearRgb(options.color, "effectsLightning.color") : undefined;

  const buildBolt = (seedOverride?: number): LightningBoltGeometry =>
    generateLightningBolt({
      from: options.from,
      to: options.to,
      ...(options.branches !== undefined ? { branches: options.branches } : {}),
      ...(options.jitter !== undefined ? { jitter: options.jitter } : {}),
      ...(options.subdivisions !== undefined ? { subdivisions: options.subdivisions } : {}),
      ...(options.baseRadius !== undefined ? { baseRadius: options.baseRadius } : {}),
      ...(options.flashIntensity !== undefined ? { flashIntensity: options.flashIntensity } : {}),
      ...(colorRgb !== undefined ? { color: colorRgb } : {}),
      ...(options.groundDecal !== undefined ? { groundDecal: options.groundDecal } : {}),
      ...(options.maxBranchDepth !== undefined ? { maxBranchDepth: options.maxBranchDepth } : {}),
      ...(seedOverride !== undefined
        ? { seed: seedOverride }
        : options.seed !== undefined
          ? { seed: options.seed }
          : {})
    });

  let currentBolt = buildBolt();
  const id = options.id ?? `branching-lightning-${++lightningSeq}`;
  const node: AuraLightningNode = {
    kind: "branchingLightning",
    id,
    name: options.name ?? id,
    options
  };

  const handle: AuraLightningHandle = {
    id,
    get bolt() { return currentBolt; },
    regenerate(nextSeed) {
      currentBolt = buildBolt(nextSeed ?? ((currentBolt.seed + 0x9e3779b9) >>> 0));
      return currentBolt;
    },
    sampleFlashCurve: (ageSeconds, dist) => currentBolt.sampleFlashCurve(ageSeconds, dist),
    ribbonMesh: () => buildLightningRibbonMesh(currentBolt),
    shaderSpec(shaderOptions = {}) {
      return createLightningShaderSpec({
        color: currentBolt.color,
        flashIntensity: currentBolt.flashIntensity,
        ...(shaderOptions.boltAlpha !== undefined ? { boltAlpha: shaderOptions.boltAlpha } : {}),
        ...(shaderOptions.timeSeconds !== undefined ? { timeSeconds: shaderOptions.timeSeconds } : {})
      }) as unknown as AuraCustomMaterialSpec;
    }
  };

  const builder = new AuraWorldNodeBuilder<AuraLightningNode>({ ...node }) as AuraLightningBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

// ============================================================================
// 5. effectsTornado — Raymarched 3D Volumetric Tornado + Analytical Vortex Field
// ============================================================================

export interface AuraTornadoOptions extends AuraWorldNodeBase, VolumetricTornadoOptions {
  readonly id?: string;
}

export interface AuraTornadoNode extends AuraWorldNodeBase {
  readonly kind: "volumetricTornado";
  readonly id: string;
  readonly options: AuraTornadoOptions;
}

export interface AuraTornadoHandle {
  readonly id: string;
  readonly system: VolumetricTornadoSystem;
  sampleVortexForce(worldPos: AuraVec3, time?: number): VortexForceSample;
  sampleCenterline(worldY: number, time?: number): readonly [number, number];
  sampleFunnelRadius(normalizedHeight: number): number;
  step(dt: number): void;
  shaderSpec(options?: {
    readonly sunDir?: AuraVec3;
    readonly cloudColor?: WeatherColorInput;
    readonly dustColor?: WeatherColorInput;
    readonly densityScale?: number;
    readonly stepCount?: number;
  }): AuraCustomMaterialSpec;
}

export type AuraTornadoBuilder = AuraWorldNodeBuilder<AuraTornadoNode> & {
  readonly handle: AuraTornadoHandle;
};

let tornadoSeq = 0;
const tornadoRecords = new Map<string, AuraTornadoHandle>();

/** Lane-internal: the tornado handle behind an `effects.tornado` node id (the mounted handler reads it). */
export function tornadoRecordFor(id: string): AuraTornadoHandle | null {
  return tornadoRecords.get(id) ?? null;
}

/**
 * Builder for a raymarched volumetric twisting funnel tornado with a spinning ground dust skirt, swirling debris and an
 * analytical vortex force field.
 *
 * `scene().add(effects.tornado(...))` mounts it on WebGL2 and WebGPU: a bounding proxy around the funnel shaded by the
 * raymarched funnel and dust-skirt density (self-shadowed toward `sunDir`), animated by the tornado's clock, plus the
 * `debrisCount` debris chunks orbiting and rising in the vortex (instanced). The tornado sits at `position` offset by
 * the node transform. `.handle.sampleVortexForce(...)` pulls gameplay objects with the same field.
 *
 * @example
 * scene().add(effects.tornado({ position: [0, 0, -40], height: 48, debrisCount: 200 }));
 */
export function effectsTornado(options: AuraTornadoOptions = {}): AuraTornadoBuilder {
  const system = new VolumetricTornadoSystem({
    ...(options.position !== undefined ? { position: options.position } : {}),
    ...(options.height !== undefined ? { height: options.height } : {}),
    ...(options.baseRadius !== undefined ? { baseRadius: options.baseRadius } : {}),
    ...(options.topRadius !== undefined ? { topRadius: options.topRadius } : {}),
    ...(options.swirlSpeed !== undefined ? { swirlSpeed: options.swirlSpeed } : {}),
    ...(options.updraftSpeed !== undefined ? { updraftSpeed: options.updraftSpeed } : {}),
    ...(options.inflowStrength !== undefined ? { inflowStrength: options.inflowStrength } : {}),
    ...(options.debrisCount !== undefined ? { debrisCount: options.debrisCount } : {}),
    ...(options.dustSkirt !== undefined ? { dustSkirt: options.dustSkirt } : {}),
    ...(options.bendAmplitude !== undefined ? { bendAmplitude: options.bendAmplitude } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {})
  });

  const id = options.id ?? `volumetric-tornado-${++tornadoSeq}`;
  const node: AuraTornadoNode = {
    kind: "volumetricTornado",
    id,
    name: options.name ?? id,
    options
  };

  const handle: AuraTornadoHandle = {
    id,
    system,
    sampleVortexForce: (worldPos, time) => system.sampleVortexForce(worldPos, time),
    sampleCenterline: (worldY, time) => system.sampleCenterline(worldY, time),
    sampleFunnelRadius: (h) => system.sampleFunnelRadius(h),
    step: (dt) => system.step(dt),
    shaderSpec(shaderOptions = {}) {
      return createVolumetricTornadoShaderSpec({
        system,
        ...(shaderOptions.sunDir !== undefined ? { sunDir: shaderOptions.sunDir } : {}),
        ...(shaderOptions.cloudColor !== undefined
          ? { cloudColor: resolveLinearRgb(shaderOptions.cloudColor, "effectsTornado.cloudColor") }
          : {}),
        ...(shaderOptions.dustColor !== undefined
          ? { dustColor: resolveLinearRgb(shaderOptions.dustColor, "effectsTornado.dustColor") }
          : {}),
        ...(shaderOptions.densityScale !== undefined ? { densityScale: shaderOptions.densityScale } : {}),
        ...(shaderOptions.stepCount !== undefined ? { stepCount: shaderOptions.stepCount } : {})
      }) as unknown as AuraCustomMaterialSpec;
    }
  };

  tornadoRecords.set(id, handle);

  const builder = new AuraWorldNodeBuilder<AuraTornadoNode>({ ...node }) as AuraTornadoBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

// ============================================================================
// 6. effectsHeatHaze — Depth-Masked Rising Heat Haze Refractive Post Pass
// ============================================================================

export interface AuraHeatHazeBuilderOptions extends HeatHazeOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraHeatHazeHandle {
  readonly pass: HeatHazePass;
  readonly descriptor: HeatHazePassDescriptor;
  readonly postPass: AuraCustomPostPass;
  evaluateDepthMask(linearDepth: number, uvX?: number, uvY?: number): number;
  sampleRefractionOffset(u: number, v: number, linearDepth: number, timeSeconds: number): readonly [number, number];
}

/**
 * 1-line builder for depth-masked rising atmospheric heat-haze refraction (`mask: "horizon" | "volume"`).
 */
export function effectsHeatHaze(options: AuraHeatHazeBuilderOptions = {}): AuraHeatHazeHandle {
  const pass = new HeatHazePass({
    ...(options.strength !== undefined ? { strength: options.strength } : {}),
    ...(options.riseSpeed !== undefined ? { riseSpeed: options.riseSpeed } : {}),
    ...(options.startDistance !== undefined ? { startDistance: options.startDistance } : {}),
    ...(options.fadeRange !== undefined ? { fadeRange: options.fadeRange } : {}),
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
    ...(options.turbulenceScale !== undefined ? { turbulenceScale: options.turbulenceScale } : {}),
    ...(options.chromaticSplit !== undefined ? { chromaticSplit: options.chromaticSplit } : {}),
    ...(options.volumeScreenBounds !== undefined ? { volumeScreenBounds: options.volumeScreenBounds } : {})
  });
  const descriptor = pass.getPassDescriptor();
  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? "aura-weather:heat-haze",
    order: options.order ?? descriptor.order,
    glsl: descriptor.fragmentBodyGlsl,
    wgsl: descriptor.wgsl,
    uniforms: descriptor.uniforms,
    inputs: [...descriptor.inputs],
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  return {
    pass,
    descriptor,
    postPass,
    evaluateDepthMask: (linearDepth, uvX, uvY) => pass.evaluateDepthMask(linearDepth, uvX, uvY),
    sampleRefractionOffset: (u, v, linearDepth, timeSeconds) =>
      pass.sampleRefractionOffset(u, v, linearDepth, timeSeconds)
  };
}

// ============================================================================
// 7. worldAeolianSurface — Bufferless Aeolian Sand / Snow Dunes & Quartz Glints
// ============================================================================

export interface AuraAeolianSurfaceOptions extends AuraWorldNodeBase, AeolianSurfaceOptions {
  readonly id?: string;
  readonly biome: AeolianBiome;
}

export interface AuraAeolianSurfaceNode extends AuraWorldNodeBase {
  readonly kind: "aeolianSurface";
  readonly id: string;
  readonly options: AuraAeolianSurfaceOptions;
}

export interface AuraAeolianSurfaceHandle {
  readonly id: string;
  readonly system: AeolianSurfaceSystem;
  sampleSurface(
    worldPos: AuraVec3,
    surfaceNormal: AuraVec3,
    viewDir: AuraVec3,
    lightDir: AuraVec3,
    timeSeconds?: number
  ): AeolianSurfaceSample;
  shaderSpec(options?: {
    readonly timeSeconds?: number;
    readonly sunDir?: AuraVec3;
    readonly sunColor?: WeatherColorInput;
    readonly skyColor?: WeatherColorInput;
  }): AuraCustomMaterialSpec;
}

export type AuraAeolianSurfaceBuilder = AuraWorldNodeBuilder<AuraAeolianSurfaceNode> & {
  readonly handle: AuraAeolianSurfaceHandle;
};

let aeolianSeq = 0;

/**
 * 1-line builder for bufferless aeolian sand/snow surfaces featuring wind-exposure micro-ripple normals,
 * 3-population mineral/quartz glints, and airborne saltation gusts.
 */
export function worldAeolianSurface(options: AuraAeolianSurfaceOptions): AuraAeolianSurfaceBuilder {
  if (!options || (options.biome !== "sand" && options.biome !== "snow")) {
    throw new RangeError('worldAeolianSurface: `biome` must be "sand" or "snow"');
  }
  const system = new AeolianSurfaceSystem({
    biome: options.biome,
    ...(options.glints !== undefined ? { glints: options.glints } : {}),
    ...(options.gusts !== undefined ? { gusts: options.gusts } : {}),
    ...(options.wind !== undefined ? { wind: options.wind } : {}),
    ...(options.rippleFrequency !== undefined ? { rippleFrequency: options.rippleFrequency } : {}),
    ...(options.rippleAmplitude !== undefined ? { rippleAmplitude: options.rippleAmplitude } : {}),
    ...(options.glintIntensity !== undefined ? { glintIntensity: options.glintIntensity } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {})
  });

  const id = options.id ?? `aeolian-surface-${++aeolianSeq}`;
  const node: AuraAeolianSurfaceNode = {
    kind: "aeolianSurface",
    id,
    name: options.name ?? id,
    options
  };

  const handle: AuraAeolianSurfaceHandle = {
    id,
    system,
    sampleSurface: (wp, n, v, l, t) => system.sampleSurface(wp, n, v, l, t),
    shaderSpec(shaderOptions = {}) {
      return createAeolianSurfaceShaderSpec({
        system,
        ...(shaderOptions.timeSeconds !== undefined ? { timeSeconds: shaderOptions.timeSeconds } : {}),
        ...(shaderOptions.sunDir !== undefined ? { sunDir: shaderOptions.sunDir } : {}),
        ...(shaderOptions.sunColor !== undefined
          ? { sunColor: resolveLinearRgb(shaderOptions.sunColor, "worldAeolianSurface.sunColor") }
          : {}),
        ...(shaderOptions.skyColor !== undefined
          ? { skyColor: resolveLinearRgb(shaderOptions.skyColor, "worldAeolianSurface.skyColor") }
          : {})
      }) as unknown as AuraCustomMaterialSpec;
    }
  };

  const builder = new AuraWorldNodeBuilder<AuraAeolianSurfaceNode>({ ...node }) as AuraAeolianSurfaceBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

// ============================================================================
// 8. worldFlowerMeadow — 32×32 Hierarchical Compute-Culled 3-LOD Flower Meadow
// ============================================================================

export interface AuraFlowerMeadowOptions extends AuraWorldNodeBase, FlowerMeadowOptions {
  readonly id?: string;
}

export interface AuraFlowerMeadowNode extends AuraWorldNodeBase {
  readonly kind: "flowerMeadow";
  readonly id: string;
  readonly options: AuraFlowerMeadowOptions;
}

export interface AuraFlowerMeadowHandle {
  readonly id: string;
  readonly field: FlowerMeadowField;
  cullTiles(camera: MeadowCameraFrustum): MeadowCullResult;
  sampleFlower(tileX: number, tileZ: number, localIndex: number, timeSeconds?: number): FlowerInstanceSample;
  getSpeciesPalette(): readonly FlowerSpeciesProfile[];
  shaderSpec(options?: {
    readonly timeSeconds?: number;
    readonly sunDir?: AuraVec3;
    readonly sunColor?: WeatherColorInput;
    readonly skyColor?: WeatherColorInput;
  }): AuraCustomMaterialSpec;
}

export type AuraFlowerMeadowBuilder = AuraWorldNodeBuilder<AuraFlowerMeadowNode> & {
  readonly handle: AuraFlowerMeadowHandle;
};

let flowerMeadowSeq = 0;

/**
 * 1-line builder for hierarchical `32×32` tile compute-culled 3-LOD million-instance wildflower meadows
 * with deterministic multi-species botanical palettes, wind gusts, and terrain height sampling.
 */
export function worldFlowerMeadow(options: AuraFlowerMeadowOptions = {}): AuraFlowerMeadowBuilder {
  const field = new FlowerMeadowField({
    ...(options.budget !== undefined ? { budget: options.budget } : {}),
    ...(options.species !== undefined ? { species: options.species } : {}),
    ...(options.worldExtent !== undefined ? { worldExtent: options.worldExtent } : {}),
    ...(options.originX !== undefined ? { originX: options.originX } : {}),
    ...(options.originZ !== undefined ? { originZ: options.originZ } : {}),
    ...(options.windStrength !== undefined ? { windStrength: options.windStrength } : {}),
    ...(options.windDirection !== undefined ? { windDirection: options.windDirection } : {}),
    ...(options.lodDistances !== undefined ? { lodDistances: options.lodDistances } : {}),
    ...(options.heightAt !== undefined ? { heightAt: options.heightAt } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {})
  });

  const id = options.id ?? `flower-meadow-${++flowerMeadowSeq}`;
  const node: AuraFlowerMeadowNode = {
    kind: "flowerMeadow",
    id,
    name: options.name ?? id,
    options
  };

  const handle: AuraFlowerMeadowHandle = {
    id,
    field,
    cullTiles: (camera) => field.cullTiles(camera),
    sampleFlower: (tx, tz, idx, t) => field.sampleFlower(tx, tz, idx, t),
    getSpeciesPalette: () => field.getSpeciesPalette(),
    shaderSpec(shaderOptions = {}) {
      return createFlowerMeadowShaderSpec({
        field,
        ...(shaderOptions.timeSeconds !== undefined ? { timeSeconds: shaderOptions.timeSeconds } : {}),
        ...(shaderOptions.sunDir !== undefined ? { sunDir: shaderOptions.sunDir } : {}),
        ...(shaderOptions.sunColor !== undefined
          ? { sunColor: resolveLinearRgb(shaderOptions.sunColor, "worldFlowerMeadow.sunColor") }
          : {}),
        ...(shaderOptions.skyColor !== undefined
          ? { skyColor: resolveLinearRgb(shaderOptions.skyColor, "worldFlowerMeadow.skyColor") }
          : {})
      }) as unknown as AuraCustomMaterialSpec;
    }
  };

  const builder = new AuraWorldNodeBuilder<AuraFlowerMeadowNode>({ ...node }) as AuraFlowerMeadowBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

/** Clears internal weather builder registries (used on scene reset / unit test isolation). */
export function clearWeatherSystemRecords(): void {
  occludedRainRecords.clear();
  snowCoverRecords.clear();
}
