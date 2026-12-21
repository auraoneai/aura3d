/**
 * Aura3D 6.4.2 (WP-09) — Public Pure Builders for Underwater Biome, Underwater
 * Optical Post-Pass, Buoyant Dive Camera, Next-Gen Open Ocean / Stylized / Ripple-Tank
 * Water, and 3D Volumetric Backlit Waterfalls.
 *
 * Pure, side-effect-free builders (zero top-level side effects, zero Three.js).
 */

import type { ShaderSources } from "@aura3d/rendering";
import {
  BuoyantCameraRig,
  DEFAULT_UNDERWATER_ABSORPTION,
  DiveEntryShockController,
  InteractiveWaterTank,
  OceanFftCascadeSimulator,
  VolumetricWaterfallSystem,
  createInteractiveTankComputeWgsl,
  createInteractiveTankShaderSources,
  createOceanFftComputeShaders,
  createOceanFftSurfaceShaderSources,
  createStylizedWaterShaderSources,
  createUnderwaterKelpShaderSources,
  createUnderwaterPostShaderSources,
  evaluateBeerLambertTransmittance,
  evaluateBreakwaterSpray,
  evaluateChromaticCaustics,
  evaluateShoreBreaker,
  evaluateSnellsWindow,
  evaluateSplitWaterlineMeniscus,
  evaluateStylizedWaterBand,
  evaluateVolumetricSunbeamCaustics,
  generateUnderwaterBiome,
  isUnderwaterPoint,
  packStylizedWaterUniforms,
  resolveOceanPreset,
  resolveStylizedWaterConfig,
  sampleFourPointBuoyancy,
  stepUnderwaterBiome,
  type BeaufortOceanPreset,
  type BreakwaterSpraySample,
  type BuoyantCameraState,
  type BuoyantCameraStepInput,
  type BuoyantProbeCount,
  type DiveEntryShockState,
  type InteractiveTankBoundaryMode,
  type OceanBackendPreference,
  type OceanCascadeCount,
  type OceanFftComputeShaderBundle,
  type OceanSample,
  type OceanSeaState,
  type OceanSpectrumKind,
  type ShoreBreakerConfig,
  type ShoreBreakerSample,
  type SnellsWindowSample,
  type SplitWaterlineMeniscusState,
  type StylizedWaterBandSample,
  type StylizedWaterConfig,
  type StylizedWaterOptions,
  type StylizedWaterUniformValues,
  type UnderwaterBiomeBounds,
  type UnderwaterBiomeState,
  type VolumetricWaterfallGeometryData,
  type VolumetricWaterfallSpraySample
} from "@aura3d/rendering/world";
import type { AuraCameraPose, AuraCameraRig, AuraCameraRigContext } from "../../contracts/camera.js";
import { parseAuraColorLinear } from "../color.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import type { AuraColor, AuraSceneNode, AuraVec3 } from "../nodes/types.js";
import type { AuraWorldNodeBase } from "./types.js";
import {
  worldWater,
  type AuraWaterBuoyancy,
  type AuraWaterHandle,
  type AuraWaterNode,
  type AuraWaterOptions
} from "./water.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";
import { registerEffectHandle } from "../../production-runtime/effects/EffectHandleRegistry.js";
import type { AuraCustomPostPass } from "../../contracts/post.js";
import { createUnderwaterPostDriver, createUnderwaterPostPass, type UnderwaterPostParams } from "./underwaterPostPass.js";

function toLinearRgb(
  color: AuraColor | readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number],
  where: string
): readonly [number, number, number] {
  if (color === undefined) return fallback;
  if (Array.isArray(color)) {
    if (color.length !== 3 || !Number.isFinite(color[0]) || !Number.isFinite(color[1]) || !Number.isFinite(color[2])) {
      throw new RangeError(`${where}: expected finite [r, g, b] triple`);
    }
    if (color[0] < 0 || color[1] < 0 || color[2] < 0) {
      throw new RangeError(`${where}: RGB channels must be >= 0`);
    }
    return [color[0], color[1], color[2]];
  }
  const rgba = parseAuraColorLinear(color as string | number);
  return [rgba[0], rgba[1], rgba[2]];
}

let underwaterSeq = 0;
let underwaterFxSeq = 0;
let buoyantCamSeq = 0;
let waterNextGenSeq = 0;
let waterfallVolSeq = 0;

/* ========================================================================= */
/* 1. worldUnderwater                                                        */
/* ========================================================================= */

export interface WorldUnderwaterMarineLifeOptions {
  readonly manta?: number;
  readonly fishBoids?: number;
}

export interface WorldUnderwaterOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly kelp?: number;
  readonly godRays?: boolean;
  readonly caustics?: boolean;
  readonly marineLife?: WorldUnderwaterMarineLifeOptions;
  readonly bubbles?: number;
  readonly plankton?: number;
  readonly waterHeight?: number;
  readonly bounds?: UnderwaterBiomeBounds;
  readonly seed?: number;
}

export interface ResolvedWorldUnderwaterSpec {
  readonly kelp: number;
  readonly godRays: boolean;
  readonly caustics: boolean;
  readonly manta: number;
  readonly fishBoids: number;
  readonly bubbles: number;
  readonly plankton: number;
  readonly waterHeight: number;
  readonly bounds: UnderwaterBiomeBounds;
  readonly seed: number;
}

export interface AuraWorldUnderwaterNode extends AuraWorldNodeBase {
  readonly kind: "world-underwater";
  readonly id: string;
  readonly name: string;
  readonly spec: ResolvedWorldUnderwaterSpec;
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

export interface AuraWorldUnderwaterHandle {
  readonly id: string;
  readonly spec: ResolvedWorldUnderwaterSpec;
  readonly state: UnderwaterBiomeState;
  readonly kelpShaderSources: ShaderSources;
  readonly postShaderSources: ShaderSources;
  step(dtSeconds: number, timeSeconds: number): void;
}

export type AuraWorldUnderwaterBuilder = AuraWorldNodeBuilder<AuraWorldUnderwaterNode> & {
  readonly id: string;
  readonly handle: AuraWorldUnderwaterHandle;
};

/**
 * Pure builder for an underwater biome (`world.underwater`): swaying kelp canopies,
 * rising bubbles, marine-snow plankton, gliding manta rays, schooling fish boids,
 * volumetric god rays & chromatic caustics.
 */
export function worldUnderwater(options: WorldUnderwaterOptions = {}): AuraWorldUnderwaterBuilder {
  const waterHeight = options.waterHeight ?? 0;
  if (!Number.isFinite(waterHeight)) {
    throw new RangeError("worldUnderwater: waterHeight must be finite");
  }
  const kelp = options.kelp ?? 64;
  const bubbles = options.bubbles ?? 96;
  const plankton = options.plankton ?? 180;
  const manta = options.marineLife?.manta ?? 4;
  const fishBoids = options.marineLife?.fishBoids ?? 48;
  const seed = options.seed ?? 90421;
  if (!Number.isFinite(seed)) {
    throw new RangeError("worldUnderwater: seed must be finite");
  }

  const state = generateUnderwaterBiome({
    kelpCount: kelp,
    bubbleCount: bubbles,
    planktonCount: plankton,
    mantaCount: manta,
    fishBoidCount: fishBoids,
    waterHeight,
    bounds: options.bounds,
    seed
  });

  const spec: ResolvedWorldUnderwaterSpec = {
    kelp,
    godRays: options.godRays ?? true,
    caustics: options.caustics ?? true,
    manta,
    fishBoids,
    bubbles,
    plankton,
    waterHeight,
    bounds: state.bounds,
    seed
  };

  const id = options.id ?? `world-underwater-${++underwaterSeq}`;
  const node: AuraWorldUnderwaterNode = {
    kind: "world-underwater",
    id,
    name: options.name ?? id,
    spec,
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  const handle: AuraWorldUnderwaterHandle = {
    id,
    spec,
    state,
    kelpShaderSources: createUnderwaterKelpShaderSources(),
    postShaderSources: createUnderwaterPostShaderSources(),
    step: (dtSeconds: number, timeSeconds: number) => stepUnderwaterBiome(state, dtSeconds, timeSeconds)
  };

  const builder = new AuraWorldNodeBuilder<AuraWorldUnderwaterNode>({ ...node }) as AuraWorldUnderwaterBuilder;
  Object.defineProperties(builder, {
    id: { value: id, enumerable: true },
    handle: { value: handle, enumerable: true }
  });
  return builder;
}

/* ========================================================================= */
/* 2. effectsUnderwater                                                      */
/* ========================================================================= */

export type WaterHeightSource = number | ((x: number, z: number, timeSeconds?: number) => number);

export interface EffectsUnderwaterCausticsOptions {
  readonly dispersion?: number;
  readonly volumetricPlaneDepth?: number;
  readonly strength?: number;
}

export interface EffectsUnderwaterOptions {
  readonly name?: string;
  readonly waterHeight: WaterHeightSource;
  readonly absorption?: AuraVec3;
  readonly caustics?: boolean | EffectsUnderwaterCausticsOptions;
  readonly godRays?: number | boolean;
  readonly snellsWindow?: boolean;
  readonly splitLens?: boolean;
  readonly diveEntryShock?: boolean;
  readonly turbidity?: number;
  readonly clarity?: number;
  readonly lensRadiusMeters?: number;
  readonly meniscusThicknessUv?: number;
  readonly shockDurationSeconds?: number;
  /** Direction toward the sun (world space) for caustics, sunbeams and the Snell's window sun disc. Default `[0.3, 0.9, 0.2]`. */
  readonly sunDirection?: AuraVec3;
  /** Sun radiance (linear RGB or colour). Default `[1.6, 1.5, 1.3]`. */
  readonly sunColor?: AuraColor | AuraVec3;
  /** Deep-water in-scatter colour the absorbed light tends to (linear RGB or colour). Default `[0.02, 0.16, 0.22]`. */
  readonly scatterColor?: AuraColor | AuraVec3;
  /** Sky colour seen straight up through Snell's window. Default `[0.35, 0.62, 0.95]`. */
  readonly skyZenithColor?: AuraColor | AuraVec3;
  /** Sky colour at the edge of Snell's window and on the meniscus band. Default `[0.72, 0.86, 0.98]`. */
  readonly skyHorizonColor?: AuraColor | AuraVec3;
}

export interface ResolvedEffectsUnderwaterSpec {
  readonly absorption: AuraVec3;
  readonly causticStrength: number;
  readonly causticDispersion: number;
  readonly volumetricPlaneDepth: number;
  readonly godRays: number;
  readonly snellsWindow: boolean;
  readonly splitLens: boolean;
  readonly diveEntryShock: boolean;
  readonly turbidity: number;
  readonly clarity: number;
  readonly lensRadiusMeters: number;
  readonly meniscusThicknessUv: number;
}

export interface AuraUnderwaterEffectNode {
  readonly kind: "effect";
  readonly effect: "underwater";
  readonly id: string;
  readonly name: string;
  readonly spec: ResolvedEffectsUnderwaterSpec;
  /**
   * `auraPostPasses`: the optical post pass the effect system mounts while the node is in the scene and visible;
   * `auraPostDriver`: id of the per-frame driver that writes the camera/water uniforms into it.
   */
  readonly userData: {
    readonly auraPostPasses: readonly AuraCustomPostPass[];
    readonly auraPostDriver: string;
  };
}

export interface AuraUnderwaterEffectHandle {
  readonly id: string;
  readonly spec: ResolvedEffectsUnderwaterSpec;
  /** The post pass the node mounts automatically (also usable with `app.post.addPostPass` on a node-less setup). */
  readonly postPass: AuraCustomPostPass;
  /** Standalone full-screen ShaderSources for custom renderers (not used by the auto-mounted pass). */
  readonly shaderSources: ShaderSources;
  readonly diveShock: DiveEntryShockController;
  sampleWaterHeight(x: number, z: number, timeSeconds?: number): number;
  isSubmerged(point: AuraVec3, timeSeconds?: number): boolean;
  evaluateAbsorption(depthMeters: number): readonly [number, number, number];
  evaluateSnellsWindow(viewDir: AuraVec3, waveNormal?: AuraVec3): SnellsWindowSample;
  evaluateMeniscus(cameraY: number, x: number, z: number, timeSeconds?: number, waveSlopeRight?: number): SplitWaterlineMeniscusState;
  evaluateCaustics(worldPos: AuraVec3, sunDir: AuraVec3, timeSeconds: number): readonly [number, number, number];
  evaluateSunbeams(rayOrigin: AuraVec3, rayDir: AuraVec3, maxDistance: number, sunDir: AuraVec3, timeSeconds: number): readonly [number, number, number];
  stepDiveShock(cameraPosition: AuraVec3, dtSeconds: number, verticalVelocityMps?: number, timeSeconds?: number): DiveEntryShockState;
}

export type AuraUnderwaterEffectBuilder = AuraNodeBuilder<AuraSceneNode> & {
  readonly id: string;
  readonly handle: AuraUnderwaterEffectHandle;
};

/**
 * Underwater optical look (`effects.underwater`). Add the returned node to the scene: while it is in the scene and
 * visible, the engine mounts its post pass (linear HDR, before tone mapping, WebGL2 and WebGPU) and drives it every
 * frame from the camera, so the image turns underwater exactly when the camera is below `waterHeight` (sampled at the
 * camera's x/z; a function sampler is evaluated on the CPU each frame). Submerged pixels get Beer-Lambert RGB
 * absorption by view distance (`absorption`, `turbidity`, `clarity`) toward `scatterColor`, chromatic seabed caustics
 * (`caustics`), the wave-broken Snell's window (`snellsWindow`), view-ray sunbeams (`godRays`), the split-waterline
 * meniscus band when the waterline crosses the lens (`splitLens`, `lensRadiusMeters`, `meniscusThicknessUv`) and a
 * dive-entry lens shock when the camera goes under (`diveEntryShock`, `shockDurationSeconds`). Above the water the
 * pass is an identity copy, so the node can stay in the scene. `handle` keeps the CPU evaluators (`isSubmerged`,
 * `evaluateAbsorption`, ...) and `handle.postPass` for manual mounting.
 */
export function effectsUnderwater(options: EffectsUnderwaterOptions): AuraUnderwaterEffectBuilder {
  if (!options || (typeof options.waterHeight !== "number" && typeof options.waterHeight !== "function")) {
    throw new RangeError("effectsUnderwater: waterHeight must be a finite number or sampler function");
  }
  if (typeof options.waterHeight === "number" && !Number.isFinite(options.waterHeight)) {
    throw new RangeError("effectsUnderwater: waterHeight must be finite");
  }

  const absorption: AuraVec3 = options.absorption ?? DEFAULT_UNDERWATER_ABSORPTION;
  if (!Array.isArray(absorption) || absorption.length !== 3 || !absorption.every((v) => Number.isFinite(v) && v >= 0)) {
    throw new RangeError("effectsUnderwater: absorption must be a non-negative finite [r, g, b] triple");
  }
  const turbidity = options.turbidity ?? 0.05;
  const clarity = options.clarity ?? 1.0;
  if (!Number.isFinite(turbidity) || turbidity < 0 || turbidity > 1) {
    throw new RangeError("effectsUnderwater: turbidity must be finite in [0, 1]");
  }
  if (!Number.isFinite(clarity) || clarity <= 0) {
    throw new RangeError("effectsUnderwater: clarity must be finite and > 0");
  }

  const causticsInput = options.caustics;
  const causticStrength =
    causticsInput === false
      ? 0
      : typeof causticsInput === "object" && causticsInput !== null
        ? (causticsInput.strength ?? 1.0)
        : 1.0;
  const causticDispersion =
    typeof causticsInput === "object" && causticsInput !== null
      ? (causticsInput.dispersion ?? 1.0)
      : 1.0;
  const volumetricPlaneDepth =
    typeof causticsInput === "object" && causticsInput !== null
      ? (causticsInput.volumetricPlaneDepth ?? 24.0)
      : 24.0;
  if (!Number.isFinite(causticStrength) || causticStrength < 0) {
    throw new RangeError("effectsUnderwater: caustics.strength must be finite and >= 0");
  }
  if (!Number.isFinite(causticDispersion) || causticDispersion < 0) {
    throw new RangeError("effectsUnderwater: caustics.dispersion must be finite and >= 0");
  }
  if (!Number.isFinite(volumetricPlaneDepth) || volumetricPlaneDepth <= 0) {
    throw new RangeError("effectsUnderwater: caustics.volumetricPlaneDepth must be finite and > 0");
  }

  const godRays =
    typeof options.godRays === "number"
      ? options.godRays
      : options.godRays === false
        ? 0
        : 1.0;
  if (!Number.isFinite(godRays) || godRays < 0) {
    throw new RangeError("effectsUnderwater: godRays must be finite and >= 0");
  }

  const lensRadiusMeters = options.lensRadiusMeters ?? 0.065;
  const meniscusThicknessUv = options.meniscusThicknessUv ?? 0.024;
  if (!Number.isFinite(lensRadiusMeters) || lensRadiusMeters <= 0) {
    throw new RangeError("effectsUnderwater: lensRadiusMeters must be finite and > 0");
  }
  if (!Number.isFinite(meniscusThicknessUv) || meniscusThicknessUv <= 0 || meniscusThicknessUv > 0.5) {
    throw new RangeError("effectsUnderwater: meniscusThicknessUv must be finite in (0, 0.5]");
  }

  const spec: ResolvedEffectsUnderwaterSpec = {
    absorption: [absorption[0], absorption[1], absorption[2]],
    causticStrength,
    causticDispersion,
    volumetricPlaneDepth,
    godRays,
    snellsWindow: options.snellsWindow ?? true,
    splitLens: options.splitLens ?? true,
    diveEntryShock: options.diveEntryShock ?? true,
    turbidity,
    clarity,
    lensRadiusMeters,
    meniscusThicknessUv
  };

  const sampleWaterHeight = (x: number, z: number, timeSeconds = 0): number =>
    typeof options.waterHeight === "function" ? options.waterHeight(x, z, timeSeconds) : options.waterHeight;

  const diveShock = new DiveEntryShockController({
    durationSeconds: options.shockDurationSeconds ?? 1.35
  });

  const id = `effects-underwater-${++underwaterFxSeq}`;
  const sunDirection = options.sunDirection ?? [0.3, 0.9, 0.2];
  if (!Array.isArray(sunDirection) || sunDirection.length !== 3 || !sunDirection.every(Number.isFinite) || Math.hypot(...sunDirection) <= 1e-6) {
    throw new RangeError("effectsUnderwater: sunDirection must be a finite non-zero [x, y, z]");
  }
  const sunLen = Math.hypot(sunDirection[0], sunDirection[1], sunDirection[2]);
  const postParams: UnderwaterPostParams = {
    absorption: spec.absorption,
    scatterColor: toLinearRgb(options.scatterColor, [0.02, 0.16, 0.22], "effectsUnderwater.scatterColor"),
    sunDirection: [sunDirection[0] / sunLen, sunDirection[1] / sunLen, sunDirection[2] / sunLen],
    sunColor: toLinearRgb(options.sunColor, [1.6, 1.5, 1.3], "effectsUnderwater.sunColor"),
    skyZenithColor: toLinearRgb(options.skyZenithColor, [0.35, 0.62, 0.95], "effectsUnderwater.skyZenithColor"),
    skyHorizonColor: toLinearRgb(options.skyHorizonColor, [0.72, 0.86, 0.98], "effectsUnderwater.skyHorizonColor"),
    causticStrength: spec.causticStrength,
    causticDispersion: spec.causticDispersion,
    volumetricPlaneDepth: spec.volumetricPlaneDepth,
    godRays: spec.godRays,
    snellsWindow: spec.snellsWindow,
    splitLens: spec.splitLens,
    turbidity: spec.turbidity,
    clarity: spec.clarity,
    meniscusThicknessUv: spec.meniscusThicknessUv
  };
  const postPass = createUnderwaterPostPass(`aura-underwater:${id}`, postParams);

  const handle: AuraUnderwaterEffectHandle = {
    id,
    spec,
    postPass,
    shaderSources: createUnderwaterPostShaderSources(),
    diveShock,
    sampleWaterHeight,
    isSubmerged: (point, timeSeconds = 0) => isUnderwaterPoint(point, (x, z, t) => sampleWaterHeight(x, z, t), timeSeconds),
    evaluateAbsorption: (depthMeters) => evaluateBeerLambertTransmittance(depthMeters, spec.absorption, spec.turbidity, spec.clarity),
    evaluateSnellsWindow: (viewDir, waveNormal) => evaluateSnellsWindow(viewDir, waveNormal),
    evaluateMeniscus: (cameraY, x, z, timeSeconds = 0, waveSlopeRight = 0) =>
      evaluateSplitWaterlineMeniscus({
        cameraY,
        waterHeightAtLens: sampleWaterHeight(x, z, timeSeconds),
        lensRadiusMeters: spec.lensRadiusMeters,
        waveSlopeRight,
        meniscusThicknessUv: spec.meniscusThicknessUv,
        timeSeconds
      }),
    evaluateCaustics: (worldPos, sunDir, timeSeconds) =>
      evaluateChromaticCaustics(
        worldPos,
        sampleWaterHeight(worldPos[0], worldPos[2], timeSeconds),
        sunDir,
        timeSeconds,
        spec.causticDispersion
      ),
    evaluateSunbeams: (rayOrigin, rayDir, maxDistance, sunDir, timeSeconds) =>
      evaluateVolumetricSunbeamCaustics(
        rayOrigin,
        rayDir,
        maxDistance,
        sampleWaterHeight(rayOrigin[0], rayOrigin[2], timeSeconds),
        sunDir,
        timeSeconds,
        {
          absorption: spec.absorption,
          godRayStrength: spec.godRays,
          dispersion: spec.causticDispersion,
          volumetricPlaneDepth: spec.volumetricPlaneDepth
        }
      ),
    stepDiveShock: (cameraPosition, dtSeconds, verticalVelocityMps = -3.0, timeSeconds = 0) => {
      if (!spec.diveEntryShock) {
        return {
          active: false,
          progress: 1,
          contrastDip: 0,
          radialBloomGlow: 0,
          chromaticSplit: 0,
          bubbleBurstIntensity: 0,
          bubbles: []
        };
      }
      const submerged = isUnderwaterPoint(cameraPosition, (x, z, t) => sampleWaterHeight(x, z, t), timeSeconds);
      return diveShock.update(submerged, dtSeconds, verticalVelocityMps);
    }
  };

  const driver = createUnderwaterPostDriver(postPass.name, handle, postParams);
  const userData = { auraPostPasses: [postPass] as readonly AuraCustomPostPass[], auraPostDriver: "" };
  userData.auraPostDriver = registerEffectHandle("underwater-post", driver, userData);
  const node: AuraUnderwaterEffectNode = {
    kind: "effect",
    effect: "underwater",
    id,
    name: options.name ?? id,
    spec,
    userData
  };

  const builder = new AuraNodeBuilder(node as unknown as AuraSceneNode) as AuraUnderwaterEffectBuilder;
  Object.defineProperties(builder, {
    id: { value: id, enumerable: true },
    handle: { value: handle, enumerable: true }
  });
  return builder;
}

/* ========================================================================= */
/* 3. cameraBuoyant                                                          */
/* ========================================================================= */

export type BuoyantWaterTarget =
  | number
  | ((x: number, z: number, timeSeconds: number) => number)
  | { readonly heightAt: (x: number, z: number, timeSeconds: number) => number }
  | { readonly handle: { readonly heightAt: (x: number, z: number, timeSeconds: number) => number } }
  | OceanFftCascadeSimulator
  | InteractiveWaterTank;

export interface CameraBuoyantOptions {
  readonly id?: string;
  /** Water surface, builder, handle, simulator, ripple tank, sampler, or constant Y height. */
  readonly water: BuoyantWaterTarget;
  /** Number of hydrostatic probes (`4` or `9`, default `9`). */
  readonly probes?: BuoyantProbeCount;
  /** Linear vertical heave damping (s⁻¹, default `3.4`). */
  readonly heaveDamping?: number;
  /** Hydrostatic pitch/roll restoring-moment responsiveness multiplier (default `1.0`). */
  readonly pitchRollResponse?: number;
  /** Allow diving seamlessly below the water surface (default `true`). */
  readonly allowDive?: boolean;
  readonly hullLength?: number;
  readonly hullBeam?: number;
  readonly eyeHeight?: number;
  readonly lookDistance?: number;
  readonly maxDiveDepth?: number;
  readonly position?: AuraVec3;
  readonly yaw?: number;
  readonly fov?: number;
  readonly near?: number;
  readonly far?: number;
}

export interface AuraBuoyantCameraRig extends AuraCameraRig {
  readonly rig: BuoyantCameraRig;
  readonly state: BuoyantCameraState;
  step(dtSeconds: number, timeSeconds: number, input?: BuoyantCameraStepInput): BuoyantCameraState;
  setDiveTarget(depthMeters: number): void;
}

function resolveHeightSampler(water: BuoyantWaterTarget): (x: number, z: number, t: number) => number {
  if (typeof water === "number") {
    if (!Number.isFinite(water)) throw new RangeError("cameraBuoyant: numeric water height must be finite");
    return () => water;
  }
  if (typeof water === "function") {
    return water;
  }
  if (water && typeof water === "object") {
    if (water instanceof OceanFftCascadeSimulator) {
      return (x, z, t) => water.sampleOceanAt(x, z, t).height;
    }
    if (water instanceof InteractiveWaterTank) {
      return (x, z) => water.heightAtWorld(x, z);
    }
    if ("heightAt" in water && typeof water.heightAt === "function") {
      return (x, z, t) => water.heightAt(x, z, t);
    }
    if ("handle" in water && water.handle && typeof water.handle.heightAt === "function") {
      const h = water.handle;
      return (x, z, t) => h.heightAt(x, z, t);
    }
  }
  throw new RangeError("cameraBuoyant: water must be a water handle, builder, FFT simulator, ripple tank, height sampler, or finite number");
}

/**
 * Pure builder for the 4- or 9-probe hydrostatic buoyant dive camera (`camera.buoyant`).
 * Implements `AuraCameraRig` (`update(ctx) => AuraCameraPose`) and exposes direct
 * hydrostatic `step(...)` and `setDiveTarget(...)` control.
 */
export function cameraBuoyant(options: CameraBuoyantOptions): AuraBuoyantCameraRig {
  const heightAt = resolveHeightSampler(options.water);
  const fov = options.fov ?? 58;
  const near = options.near ?? 0.1;
  const far = options.far ?? 1000;
  if (!Number.isFinite(fov) || fov <= 1 || fov >= 175) throw new RangeError("cameraBuoyant: fov must be in (1, 175)");
  if (!Number.isFinite(near) || near <= 0) throw new RangeError("cameraBuoyant: near must be > 0");
  if (!Number.isFinite(far) || far <= near) throw new RangeError("cameraBuoyant: far must be > near");

  const rig = new BuoyantCameraRig({
    heightAt,
    probes: options.probes ?? 9,
    heaveDamping: options.heaveDamping,
    pitchRollResponse: options.pitchRollResponse,
    allowDive: options.allowDive ?? true,
    hullLength: options.hullLength,
    hullBeam: options.hullBeam,
    eyeHeight: options.eyeHeight,
    lookDistance: options.lookDistance,
    maxDiveDepth: options.maxDiveDepth,
    initialPosition: options.position,
    initialYaw: options.yaw
  });

  const id = options.id ?? `buoyant-camera-${++buoyantCamSeq}`;

  return {
    id,
    continuous: true,
    rig,
    get state(): BuoyantCameraState {
      return rig.state;
    },
    step: (dtSeconds, timeSeconds, input) => rig.step(dtSeconds, timeSeconds, input),
    setDiveTarget: (depthMeters) => rig.setDiveTarget(depthMeters),
    update: (ctx: AuraCameraRigContext): AuraCameraPose => {
      const s = rig.step(Math.max(0, ctx.dt), ctx.time);
      return {
        position: s.position,
        target: s.target,
        up: s.up,
        roll: s.roll,
        fov,
        near,
        far
      };
    },
    reset: (pose?: AuraCameraPose) => {
      rig.reset(pose?.position ?? options.position, options.yaw ?? 0);
    }
  };
}

/* ========================================================================= */
/* 4. worldWaterNextGen (`oceanFFT` | `stylized` | `interactiveTank`)        */
/* ========================================================================= */

export type AuraWaterNextGenMode = "sierra" | "classic" | "oceanFFT" | "stylized";

export interface InteractiveTankBuilderOptions {
  readonly resolution?: 128 | 256 | number;
  readonly damping?: number;
  readonly refractiveCaustics?: boolean;
  readonly worldSize?: number;
  readonly origin?: readonly [number, number];
  readonly waveSpeed?: number;
  readonly boundary?: InteractiveTankBoundaryMode;
  readonly floorDepthMeters?: number;
}

export interface AuraWaterNextGenOptions extends AuraWaterOptions {
  /** Water optics & synthesis mode (default `"sierra"`). */
  readonly mode?: AuraWaterNextGenMode;
  /** Number of ocean FFT spectral cascades (`1 | 2 | 3 | 4`, default `3`). */
  readonly cascades?: OceanCascadeCount;
  /** FFT per-cascade resolution (power of 2 in `[16, 256]`, default `32`). */
  readonly fftResolution?: number;
  /** Named open-ocean sea-state preset (`"harbor" | "windsea" | "squall"`). */
  readonly seaState?: OceanSeaState;
  /** WMO Beaufort scale override (`0..10`). */
  readonly beaufort?: number;
  /** Ocean spectral model (`"jonswap"` | `"phillips"`). */
  readonly spectrum?: OceanSpectrumKind;
  /** Enable plunging curling shore breakers (`true` or detailed config). */
  readonly shoreBreakers?: boolean | ShoreBreakerConfig;
  /** Enable breakwater/seawall wave-impact spray sheets. */
  readonly breakwaterSpray?: boolean;
  /** Enable beach swash run-up foam. */
  readonly swashFoam?: boolean;
  /** Enable interactive 2D wave-equation heightfield ripple tank (`true` or config). */
  readonly interactiveTank?: boolean | InteractiveTankBuilderOptions;
  /** Optional stylized anime/cel water overrides when `mode: "stylized"`. */
  readonly stylized?: StylizedWaterOptions;
  /** Backend preference for FFT ocean (`"auto" | "webgpu" | "webgl2"`). */
  readonly backend?: OceanBackendPreference;
  /** Deterministic PRNG seed for FFT wave phases. */
  readonly seed?: number;
}

export interface AuraWaterNextGenNode extends AuraWorldNodeBase {
  readonly kind: "water";
  readonly id: string;
  readonly mode: AuraWaterNextGenMode;
  readonly options: AuraWaterNextGenOptions;
  readonly baseNode: AuraWaterNode;
}

export interface AuraWaterNextGenHandle extends AuraWaterHandle {
  readonly mode: AuraWaterNextGenMode;
  readonly preset?: BeaufortOceanPreset;
  readonly oceanFft?: OceanFftCascadeSimulator;
  readonly oceanComputeShaders?: OceanFftComputeShaderBundle;
  readonly oceanSurfaceShaders?: ShaderSources;
  readonly stylizedConfig?: StylizedWaterConfig;
  readonly stylizedShaders?: ShaderSources;
  readonly tank?: InteractiveWaterTank;
  readonly tankComputeWgsl?: string;
  readonly tankShaders?: ShaderSources;
  readonly shoreBreakerConfig?: ShoreBreakerConfig;
  sampleOcean?(x: number, z: number, timeSeconds: number): OceanSample;
  evaluateShoreBreaker?(waterDepthMeters: number, shoreDistanceMeters: number, timeSeconds: number): ShoreBreakerSample;
  evaluateBreakwaterSpray?(waveHeight: number, impactVelocity: number, wallDistance: number, windSpeed: number, timeSeconds: number): BreakwaterSpraySample;
  evaluateStylizedBand?(depthMeters: number, timeSeconds?: number): StylizedWaterBandSample;
  packStylizedUniforms?(timeSeconds: number): StylizedWaterUniformValues;
  stepTank?(dtSeconds: number): void;
}

export type AuraWaterNextGenBuilder = AuraWorldNodeBuilder<AuraWaterNextGenNode> & {
  readonly id: string;
  readonly handle: AuraWaterNextGenHandle;
};

/**
 * Pure next-generation `world.water` builder extending Sierra/classic water with:
 * - `mode: "oceanFFT"` (1–4-cascade WebGPU Stockham IFFT ocean + shore breakers + WebGL2 Sierra fallback)
 * - `mode: "stylized"` (dual WGSL+GLSL anime/cel Uber Stylized Water)
 * - `interactiveTank` (2D wave-equation ripple tank + refractive floor caustics composable with any mode)
 */
export function worldWaterNextGen(options: AuraWaterNextGenOptions): AuraWaterNextGenBuilder {
  const mode: AuraWaterNextGenMode = options.mode ?? options.optics ?? "sierra";
  if (mode !== "sierra" && mode !== "classic" && mode !== "oceanFFT" && mode !== "stylized") {
    throw new RangeError(`worldWaterNextGen: invalid mode "${String(mode)}"`);
  }

  const baseId = options.id ?? `water-nextgen-${++waterNextGenSeq}`;
  const baseWater = worldWater({
    ...options,
    id: baseId,
    optics: mode === "classic" ? "classic" : "sierra"
  });
  const baseHandle = baseWater.handle;
  const restHeight = options.height ?? options.environment?.waterLevel ?? 0;

  // Optional 1–4-cascade FFT Ocean subsystem
  let oceanFft: OceanFftCascadeSimulator | undefined;
  let preset: BeaufortOceanPreset | undefined;
  let oceanComputeShaders: OceanFftComputeShaderBundle | undefined;
  let oceanSurfaceShaders: ShaderSources | undefined;
  if (mode === "oceanFFT") {
    preset = resolveOceanPreset({ seaState: options.seaState, beaufort: options.beaufort });
    oceanFft = new OceanFftCascadeSimulator({
      cascades: options.cascades ?? 3,
      resolution: options.fftResolution ?? 32,
      seaState: options.seaState,
      beaufort: options.beaufort,
      spectrum: options.spectrum ?? "jonswap",
      windDirectionDeg: options.flowDirectionDeg ?? 28,
      backend: options.backend ?? "auto",
      seed: options.seed
    });
    oceanComputeShaders = createOceanFftComputeShaders();
    oceanSurfaceShaders = createOceanFftSurfaceShaderSources();
  }

  // Optional anime/cel Stylized Water subsystem
  let stylizedConfig: StylizedWaterConfig | undefined;
  let stylizedShaders: ShaderSources | undefined;
  if (mode === "stylized") {
    stylizedConfig = resolveStylizedWaterConfig({
      ...(options.stylized ?? {}),
      ...(options.shallowColor !== undefined && options.stylized?.shallowColor === undefined
        ? { shallowColor: toLinearRgb(options.shallowColor, [0.16, 0.84, 0.86], "worldWaterNextGen(shallowColor)") }
        : {}),
      ...(options.deepColor !== undefined && options.stylized?.deepColor === undefined
        ? { deepColor: toLinearRgb(options.deepColor, [0.02, 0.16, 0.42], "worldWaterNextGen(deepColor)") }
        : {})
    });
    stylizedShaders = createStylizedWaterShaderSources();
  }

  // Optional Interactive 2D Ripple Tank subsystem (works standalone or layered onto any mode)
  let tank: InteractiveWaterTank | undefined;
  let tankComputeWgsl: string | undefined;
  let tankShaders: ShaderSources | undefined;
  if (options.interactiveTank) {
    const tankOpts = options.interactiveTank === true ? {} : options.interactiveTank;
    const defaultSize = options.shape.kind === "circle" ? options.shape.radius * 2 : 16;
    const defaultOrigin: readonly [number, number] = options.shape.kind === "circle" ? options.shape.center : [0, 0];
    tank = new InteractiveWaterTank({
      resolution: tankOpts.resolution ?? 128,
      damping: tankOpts.damping ?? 0.985,
      refractiveCaustics: tankOpts.refractiveCaustics ?? true,
      worldSize: tankOpts.worldSize ?? defaultSize,
      origin: tankOpts.origin ?? defaultOrigin,
      waveSpeed: tankOpts.waveSpeed ?? 2.6,
      boundary: tankOpts.boundary ?? "absorbing",
      floorDepthMeters: tankOpts.floorDepthMeters ?? 1.2
    });
    tankComputeWgsl = createInteractiveTankComputeWgsl();
    tankShaders = createInteractiveTankShaderSources();
  }

  const shoreBreakerConfig: ShoreBreakerConfig | undefined =
    options.shoreBreakers || options.breakwaterSpray || options.swashFoam
      ? {
          ...(typeof options.shoreBreakers === "object" && options.shoreBreakers !== null ? options.shoreBreakers : {}),
          enabled: options.shoreBreakers !== false,
          breakwaterSpray: options.breakwaterSpray ?? true,
          swashFoam: options.swashFoam ?? true
        }
      : undefined;

  const heightAt = (x: number, z: number, timeSeconds: number): number => {
    const baseY = oceanFft ? restHeight + oceanFft.sampleOceanAt(x, z, timeSeconds).height : baseHandle.heightAt(x, z, timeSeconds);
    return baseY + (tank ? tank.heightAtWorld(x, z) : 0);
  };

  const normalAt = (x: number, z: number, timeSeconds: number): AuraVec3 => {
    if (oceanFft) {
      return oceanFft.sampleOceanAt(x, z, timeSeconds).normal;
    }
    return baseHandle.normalAt(x, z, timeSeconds);
  };

  const handle: AuraWaterNextGenHandle = {
    id: baseId,
    mode,
    ...(preset ? { preset } : {}),
    ...(oceanFft ? { oceanFft } : {}),
    ...(oceanComputeShaders ? { oceanComputeShaders } : {}),
    ...(oceanSurfaceShaders ? { oceanSurfaceShaders } : {}),
    ...(stylizedConfig ? { stylizedConfig } : {}),
    ...(stylizedShaders ? { stylizedShaders } : {}),
    ...(tank ? { tank } : {}),
    ...(tankComputeWgsl ? { tankComputeWgsl } : {}),
    ...(tankShaders ? { tankShaders } : {}),
    ...(shoreBreakerConfig ? { shoreBreakerConfig } : {}),
    reflectionStatus: (viewId) => baseHandle.reflectionStatus(viewId),
    heightAt,
    normalAt,
    isUnderwater: (point, timeSeconds) => isUnderwaterPoint(point, heightAt, timeSeconds),
    ripple: (x, z, strength, radius) => {
      baseHandle.ripple(x, z, strength, radius);
      if (tank) {
        tank.injectWorldImpulse(x, z, strength ?? 0.35, radius ?? 0.45);
      }
    },
    setWake: (id, x, z, dirX, dirZ, speed, beam) => baseHandle.setWake(id, x, z, dirX, dirZ, speed, beam),
    clearWake: (id) => baseHandle.clearWake(id),
    sampleBuoyancy: (x, z, timeSeconds, length = 4.2, beam = 1.6, yawRad = 0): AuraWaterBuoyancy =>
      sampleFourPointBuoyancy(heightAt, x, z, timeSeconds, length, beam, yawRad),
    ...(oceanFft ? { sampleOcean: (x: number, z: number, t: number) => oceanFft.sampleOceanAt(x, z, t) } : {}),
    ...(shoreBreakerConfig
      ? {
          evaluateShoreBreaker: (depth: number, shoreDist: number, t: number) =>
            evaluateShoreBreaker(depth, shoreDist, t, shoreBreakerConfig),
          evaluateBreakwaterSpray: (h: number, v: number, d: number, w: number, t: number) =>
            evaluateBreakwaterSpray(h, v, d, w, t)
        }
      : {}),
    ...(stylizedConfig
      ? {
          evaluateStylizedBand: (depthMeters: number, timeSeconds = 0) =>
            evaluateStylizedWaterBand(depthMeters, stylizedConfig, timeSeconds),
          packStylizedUniforms: (timeSeconds: number) => packStylizedWaterUniforms(stylizedConfig, timeSeconds)
        }
      : {}),
    ...(tank ? { stepTank: (dtSeconds: number) => tank.step(dtSeconds) } : {})
  };

  const node: AuraWaterNextGenNode = {
    kind: "water",
    id: baseId,
    name: options.name ?? baseId,
    mode,
    options,
    baseNode: baseWater.toJSON(),
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  const builder = new AuraWorldNodeBuilder<AuraWaterNextGenNode>({ ...node }) as AuraWaterNextGenBuilder;
  Object.defineProperties(builder, {
    id: { value: baseId, enumerable: true },
    handle: { value: handle, enumerable: true }
  });
  return builder;
}

/* ========================================================================= */
/* 5. worldWaterfallVolumetric                                               */
/* ========================================================================= */

export interface AuraVolumetricWaterfallOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly position?: AuraVec3;
  readonly width?: number;
  readonly height?: number;
  readonly depth?: number;
  readonly flowSpeed?: number;
  readonly volumetricMist?: boolean;
  readonly backlitSpray?: boolean;
  readonly shadowReceivers?: boolean;
  readonly depthSoftFade?: number;
  readonly raymarchSteps?: number;
  readonly backscatterAnisotropy?: number;
  readonly mistDensity?: number;
  readonly waterColor?: AuraColor | readonly [number, number, number];
  readonly foamColor?: AuraColor | readonly [number, number, number];
  readonly mistTint?: AuraColor | readonly [number, number, number];
}

export interface AuraVolumetricWaterfallNode extends AuraWorldNodeBase {
  readonly kind: "waterfall-volumetric";
  readonly id: string;
  readonly name: string;
  readonly options: AuraVolumetricWaterfallOptions;
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

export interface AuraVolumetricWaterfallHandle {
  readonly id: string;
  readonly system: VolumetricWaterfallSystem;
  readonly geometry: VolumetricWaterfallGeometryData;
  readonly shaderSources: ShaderSources;
  uniformValues(
    timeSeconds: number,
    sunDirection?: AuraVec3,
    sunColor?: AuraVec3,
    skyColor?: AuraVec3
  ): Readonly<Record<string, Float32Array | number>>;
  evaluateBacklitSpray(
    localPos: AuraVec3,
    viewDir: AuraVec3,
    sunDir: AuraVec3,
    shadowVisibility?: number,
    timeSeconds?: number
  ): VolumetricWaterfallSpraySample;
}

export type AuraVolumetricWaterfallBuilder = AuraWorldNodeBuilder<AuraVolumetricWaterfallNode> & {
  readonly id: string;
  readonly handle: AuraVolumetricWaterfallHandle;
};

/**
 * Pure builder for the 3D volumetric backlit waterfall (`world.waterfall` 6.4.2 upgrade):
 * raymarched 3D vapor curtain, cascaded shadow-map self-lighting, sunlit Henyey-Greenstein
 * backscatter spray plumes, and depth-soft scene intersection fade.
 */
export function worldWaterfallVolumetric(options: AuraVolumetricWaterfallOptions = {}): AuraVolumetricWaterfallBuilder {
  const waterColor = toLinearRgb(options.waterColor, [0.12, 0.48, 0.58], "worldWaterfallVolumetric(waterColor)");
  const foamColor = toLinearRgb(options.foamColor, [0.94, 0.97, 1.0], "worldWaterfallVolumetric(foamColor)");
  const mistTint = toLinearRgb(options.mistTint, [0.88, 0.94, 0.98], "worldWaterfallVolumetric(mistTint)");

  const system = new VolumetricWaterfallSystem({
    width: options.width,
    height: options.height,
    depth: options.depth,
    flowSpeed: options.flowSpeed,
    volumetricMist: options.volumetricMist,
    backlitSpray: options.backlitSpray,
    shadowReceivers: options.shadowReceivers,
    depthSoftFade: options.depthSoftFade,
    raymarchSteps: options.raymarchSteps,
    backscatterAnisotropy: options.backscatterAnisotropy,
    mistDensity: options.mistDensity,
    waterColor,
    foamColor,
    mistTint
  });

  const geometry = system.createVolumeProxyGeometry();
  const id = options.id ?? `waterfall-volumetric-${++waterfallVolSeq}`;
  const node: AuraVolumetricWaterfallNode = {
    kind: "waterfall-volumetric",
    id,
    name: options.name ?? id,
    options,
    ...(options.position ? { position: options.position } : {}),
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  const handle: AuraVolumetricWaterfallHandle = {
    id,
    system,
    geometry,
    shaderSources: system.shaderSources,
    uniformValues: (timeSeconds, sunDirection, sunColor, skyColor) =>
      system.packUniforms(timeSeconds, sunDirection, sunColor, skyColor),
    evaluateBacklitSpray: (localPos, viewDir, sunDir, shadowVisibility = 1, timeSeconds = 0) =>
      system.evaluateBacklitSpraySample(localPos, viewDir, sunDir, shadowVisibility, timeSeconds)
  };

  const builder = new AuraWorldNodeBuilder<AuraVolumetricWaterfallNode>({ ...node }) as AuraVolumetricWaterfallBuilder;
  Object.defineProperties(builder, {
    id: { value: id, enumerable: true },
    handle: { value: handle, enumerable: true }
  });
  return builder;
}
