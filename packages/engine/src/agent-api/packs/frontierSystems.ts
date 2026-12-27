/**
 * Aura3D 6.4.2 — Public Pure Builders for Package 16 & Package 17 Frontier Systems:
 *
 * Package 16 (Space & Planetary):
 * - `worldPlanet` (`world.planet`)
 * - `worldBlackHole` (`world.blackHole`)
 * - `skyAurora` (`sky.aurora`)
 * - `skyNebula` (`sky.nebula`)
 * - `effectsWarpLines` (`effects.warpLines`)
 * - `worldFloatingOrigin` (`world.floatingOrigin`)
 *
 * Package 17 (Path Tracer, Cinemachine, Cutaway, Portals, Pacejka Vehicles & Edinburgh/Sunfall Optics):
 * - `rendererPathTrace` (`renderer.pathTrace`)
 * - `cameraDirector` (`camera.director`)
 * - `cameraIsometricCutaway` (`camera.isometricCutaway`)
 * - `worldPortal` (`world.portal`)
 * - `physicsVehicle` (`physics.vehicle`)
 * - `looksEdinburghOrSunfall` (`looks.preset("after-rain-*" | "sunfall-cinema")`)
 * - `materialChippedPaint` (`material.chippedPaint`)
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

import type { AuraCameraRig, AuraEaseName } from "../../contracts/camera.js";
import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import { assertPureCustomMaterialSpec, parsePureAuraColorLinear } from "../sceneMathCore.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { PATH_TRACE_USER_DATA_KEY, readPathTraceStats, type AuraPathTraceNodeSpec, type ScenePathTraceStats } from "../pathtrace/state.js";
import { postEffectBuilders } from "../nodes/effects.post.js";
import { lights } from "../nodes/lights.js";
import { primitives } from "../nodes/primitives.js";
import type {
  AuraColor,
  AuraCustomMaterialSpec,
  AuraCustomUniformSpec,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraSceneNode,
  AuraVec3
} from "../nodes/types.js";
import {
  BRUNETON_PLANET_PRESETS,
  bakeBrunetonTransmittanceLut,
  createBrunetonPlanetShaderSpec,
  createSaturnianRingShaderSpec,
  evaluateBrunetonTransmittance,
  evaluatePlanetBiome,
  projectCubeFaceToSphere,
  type BrunetonAtmosphereMode,
  type BrunetonAtmosphereParams,
  type BrunetonPlanetOptions,
  type BrunetonPlanetPreset,
  type BrunetonRingOptions,
  type BrunetonShaderSpec,
  type BrunetonTransmittanceLut,
  type BrunetonTransmittanceLutOptions
} from "@aura3d/rendering/world";
import {
  SCHWARZSCHILD_CRITICAL_IMPACT_RS,
  SCHWARZSCHILD_PHOTON_SPHERE_RS,
  bakeSchwarzschildDeflectionLut,
  blackbodyKelvinToRgb,
  computeKerrISCO,
  createBlackHoleShaderSpec,
  createWarpLinesShaderSpec,
  evaluateRelativisticDopplerFactor,
  evaluateSchwarzschildDeflection,
  generateWarpLineInstances,
  type AccretionDiskOptions,
  type BlackHoleMode,
  type BlackHoleShaderSpec,
  type RelativisticBlackHoleOptions,
  type SchwarzschildDeflectionLut,
  type SchwarzschildLutOptions,
  type WarpLineInstanceData,
  type WarpLinesOptions
} from "@aura3d/rendering/world";
import {
  NEBULA_PALETTES,
  bakeNebulaEquirectangular,
  computeAuroraGroundTint,
  createAuroraShaderSpec,
  createNebulaShaderSpec,
  type AuroraMode,
  type AuroraOptions,
  type BakedNebulaEquirectangular,
  type NebulaMode,
  type NebulaOptions,
  type NebulaPalette,
  type SpaceSkyShaderSpec
} from "@aura3d/rendering/world";
import {
  FloatingOriginController,
  type FloatingOriginOptions,
  type FloatingOriginRecenterEvent,
  type FloatingOriginState
} from "@aura3d/rendering/world";
import {
  HUSH_DENOISER_GLSL,
  HUSH_DENOISER_GLSL_BODY,
  HUSH_DENOISER_WGSL,
  WEBGPU_PATHTRACE_WGSL,
  buildPathTraceBvh,
  createPathTracerConfig,
  createPathTracerFallbackPass,
  intersectPathTraceBvh,
  traceCpuProgressiveSample,
  type PathTraceBvh,
  type PathTraceCameraInput,
  type PathTraceDenoiserMode,
  type PathTraceMaterial,
  type PathTraceRayHit,
  type PathTraceSampler,
  type PathTraceTriangleMesh,
  type PathTracerDescriptor,
  type PathTracerOptions
} from "@aura3d/rendering";
import {
  CinemachineDirector,
  evaluateDollySpline,
  type AuraVirtualCameraShot,
  type CinemachineDirectorOptions,
  type CinemachineDirectorUpdateResult,
  type CinemachineSubjectResolver,
  type DollyTrackBodyConfig,
  type FixedAimConfig,
  type FixedBodyConfig,
  type FollowBodyConfig,
  type HardLookAtAimConfig
} from "../camera/CinemachineDirector.js";
import {
  IsometricCutawayController,
  createIsometricCutawayShaderSpec,
  evaluateCutawayMask,
  type CutawayMaskEvaluation,
  type IsometricCutawayOptions,
  type IsometricCutawayShaderBundle,
  type IsometricCutawayState
} from "../camera/IsometricCutaway.js";
import {
  buildPortalWorldMatrix,
  checkPortalTraversal,
  computeObliqueProjectionMatrix,
  computePortalTeleportTransform,
  computeRecursivePortalViews,
  createPortalSurfaceShaderSpec,
  transformDirectionThroughPortal,
  transformPointThroughPortal,
  type PortalPlane,
  type PortalSurfaceShaderSpec,
  type PortalTransformSpec,
  type PortalTraversalResult,
  type RecursivePortalView
} from "@aura3d/rendering/world";
import {
  PACEJKA_VEHICLE_PRESETS,
  PacejkaVehicleController,
  VEHICLE_SURFACE_PROFILES,
  evaluateCombinedPacejkaForces,
  evaluateEngineTorque,
  evaluatePacejkaForce,
  type PacejkaCoefficients,
  type PacejkaVehicleOptions,
  type PacejkaVehiclePreset,
  type PacejkaVehicleState,
  type VehicleControlInput,
  type VehicleSurfaceType,
  type WheelGroundRaycastFn
} from "@aura3d/physics/solverless";
import {
  EDINBURGH_AFTER_RAIN_PRESET_IDS,
  EDINBURGH_OPTICS_GLSL,
  EDINBURGH_OPTICS_PRESETS,
  EDINBURGH_OPTICS_WGSL,
  SHUTTER_BLUR_GLSL,
  SHUTTER_BLUR_WGSL,
  createChippedPaintShaderSpec,
  createEdinburghOpticsPass,
  createShutterBlurPass,
  evaluateEdinburghPresetGrade,
  evaluateSunfallCinemaGrade,
  type ChippedPaintOptions,
  type ChippedPaintShaderSpec,
  type DualHdriSkySplitConfig,
  type EdinburghAfterRainPresetId,
  type EdinburghOpticsPassDescriptor,
  type EdinburghOpticsPassOptions,
  type EdinburghOpticsPresetDescriptor,
  type EdinburghOpticsPresetId,
  type ShutterBlurOptions,
  type ShutterBlurPassDescriptor
} from "@aura3d/rendering";

export {
  BRUNETON_PLANET_PRESETS,
  CinemachineDirector,
  EDINBURGH_AFTER_RAIN_PRESET_IDS,
  EDINBURGH_OPTICS_GLSL,
  EDINBURGH_OPTICS_PRESETS,
  EDINBURGH_OPTICS_WGSL,
  FloatingOriginController,
  HUSH_DENOISER_GLSL,
  HUSH_DENOISER_GLSL_BODY,
  HUSH_DENOISER_WGSL,
  IsometricCutawayController,
  NEBULA_PALETTES,
  PACEJKA_VEHICLE_PRESETS,
  PacejkaVehicleController,
  SCHWARZSCHILD_CRITICAL_IMPACT_RS,
  SCHWARZSCHILD_PHOTON_SPHERE_RS,
  SHUTTER_BLUR_GLSL,
  SHUTTER_BLUR_WGSL,
  VEHICLE_SURFACE_PROFILES,
  WEBGPU_PATHTRACE_WGSL,
  bakeBrunetonTransmittanceLut,
  bakeNebulaEquirectangular,
  bakeSchwarzschildDeflectionLut,
  blackbodyKelvinToRgb,
  buildPathTraceBvh,
  buildPortalWorldMatrix,
  checkPortalTraversal,
  computeAuroraGroundTint,
  computeKerrISCO,
  computeObliqueProjectionMatrix,
  computePortalTeleportTransform,
  computeRecursivePortalViews,
  createAuroraShaderSpec,
  createBlackHoleShaderSpec,
  createBrunetonPlanetShaderSpec,
  createChippedPaintShaderSpec,
  createEdinburghOpticsPass,
  createIsometricCutawayShaderSpec,
  createNebulaShaderSpec,
  createPathTracerConfig,
  createPathTracerFallbackPass,
  createPortalSurfaceShaderSpec,
  createSaturnianRingShaderSpec,
  createShutterBlurPass,
  createWarpLinesShaderSpec,
  evaluateBrunetonTransmittance,
  evaluateCombinedPacejkaForces,
  evaluateCutawayMask,
  evaluateDollySpline,
  evaluateEdinburghPresetGrade,
  evaluateEngineTorque,
  evaluatePacejkaForce,
  evaluatePlanetBiome,
  evaluateRelativisticDopplerFactor,
  evaluateSchwarzschildDeflection,
  evaluateSunfallCinemaGrade,
  generateWarpLineInstances,
  intersectPathTraceBvh,
  projectCubeFaceToSphere,
  traceCpuProgressiveSample,
  transformDirectionThroughPortal,
  transformPointThroughPortal
};

export type {
  AccretionDiskOptions,
  AuroraMode,
  AuroraOptions,
  AuraVirtualCameraShot,
  BakedNebulaEquirectangular,
  BlackHoleMode,
  BlackHoleShaderSpec,
  BrunetonAtmosphereMode,
  BrunetonAtmosphereParams,
  BrunetonPlanetOptions,
  BrunetonPlanetPreset,
  BrunetonRingOptions,
  BrunetonShaderSpec,
  BrunetonTransmittanceLut,
  BrunetonTransmittanceLutOptions,
  ChippedPaintOptions,
  ChippedPaintShaderSpec,
  CinemachineDirectorOptions,
  CinemachineDirectorUpdateResult,
  CinemachineSubjectResolver,
  CutawayMaskEvaluation,
  DollyTrackBodyConfig,
  DualHdriSkySplitConfig,
  EdinburghAfterRainPresetId,
  EdinburghOpticsPassDescriptor,
  EdinburghOpticsPassOptions,
  EdinburghOpticsPresetDescriptor,
  EdinburghOpticsPresetId,
  FixedAimConfig,
  FixedBodyConfig,
  FloatingOriginOptions,
  FloatingOriginRecenterEvent,
  FloatingOriginState,
  FollowBodyConfig,
  HardLookAtAimConfig,
  IsometricCutawayOptions,
  IsometricCutawayShaderBundle,
  IsometricCutawayState,
  NebulaMode,
  NebulaOptions,
  NebulaPalette,
  PacejkaCoefficients,
  PacejkaVehicleOptions,
  PacejkaVehiclePreset,
  PacejkaVehicleState,
  PathTraceBvh,
  PathTraceCameraInput,
  PathTraceDenoiserMode,
  PathTraceMaterial,
  PathTraceRayHit,
  PathTraceSampler,
  PathTraceTriangleMesh,
  PathTracerDescriptor,
  PathTracerOptions,
  PortalPlane,
  PortalSurfaceShaderSpec,
  PortalTransformSpec,
  PortalTraversalResult,
  RecursivePortalView,
  RelativisticBlackHoleOptions,
  SchwarzschildDeflectionLut,
  SchwarzschildLutOptions,
  ShutterBlurOptions,
  ShutterBlurPassDescriptor,
  SpaceSkyShaderSpec,
  VehicleControlInput,
  VehicleSurfaceType,
  WarpLineInstanceData,
  WarpLinesOptions,
  WheelGroundRaycastFn
};

function resolveLinearRgb(
  color: AuraColor | readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number]
): readonly [number, number, number] {
  if (color === undefined) return fallback;
  if (Array.isArray(color) && color.length === 3) {
    return [Number(color[0]), Number(color[1]), Number(color[2])] as const;
  }
  const [r, g, b] = parsePureAuraColorLinear(color as AuraColor);
  return [r, g, b] as const;
}

interface GenericShaderSpec {
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Readonly<Record<string, { readonly type: string; readonly value: number | boolean | readonly number[] }>>;
  readonly transparent?: boolean;
  readonly depthWrite?: boolean;
  readonly doubleSided?: boolean;
}

function lowerCustomMaterial(spec: GenericShaderSpec, owner: string): AuraMaterialSpec {
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  for (const [name, u] of Object.entries(spec.uniforms)) {
    uniforms[name] = {
      type: u.type,
      value: Array.isArray(u.value) ? [...u.value] : u.value
    } as AuraCustomUniformSpec;
  }
  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: spec.glsl.vertex, fragment: spec.glsl.fragment },
    wgsl: { vertex: spec.wgsl.vertex, fragment: spec.wgsl.fragment },
    uniforms,
    ...(spec.transparent !== undefined ? { transparent: spec.transparent } : {}),
    ...(spec.depthWrite !== undefined ? { depthWrite: spec.depthWrite } : {}),
    ...(spec.doubleSided ? { side: "double" as const } : {})
  };
  assertPureCustomMaterialSpec(custom, owner);
  return { kind: "custom", custom };
}

/* -------------------------------------------------------------------------- */
/* Package 16 — Space, Planets, Black Holes, Aurora, Nebulae & FloatingOrigin */
/* -------------------------------------------------------------------------- */

export interface AuraWorldPlanetOptions extends BrunetonPlanetOptions {
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraWorldPlanetBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly preset: BrunetonPlanetPreset;
  readonly radius: number;
  readonly shaderSpec: BrunetonShaderSpec;
  readonly ringShaderSpec: BrunetonShaderSpec | null;

  constructor(
    node: AuraGroupNode,
    preset: BrunetonPlanetPreset,
    radius: number,
    shaderSpec: BrunetonShaderSpec,
    ringShaderSpec: BrunetonShaderSpec | null
  ) {
    super(node);
    this.preset = preset;
    this.radius = radius;
    this.shaderSpec = shaderSpec;
    this.ringShaderSpec = ringShaderSpec;
  }

  bakeTransmittanceLut(options?: BrunetonTransmittanceLutOptions): BrunetonTransmittanceLut {
    return bakeBrunetonTransmittanceLut(this.preset, options);
  }
}

/** `world.planet(...)` — Bruneton Rayleigh/Mie/Ozone ground-to-orbit planet + optional shadowed Saturnian rings. */
export function worldPlanet(options: AuraWorldPlanetOptions): AuraWorldPlanetBuilder {
  const preset = options.preset ?? "earth";
  const center = options.position ?? options.center ?? [0, 0, 0];
  const shaderSpec = createBrunetonPlanetShaderSpec({ ...options, preset, center });
  const presetDesc = BRUNETON_PLANET_PRESETS[preset];
  const ringsCfg = options.rings === undefined ? presetDesc.defaultRings : options.rings;
  const ringShaderSpec =
    ringsCfg && typeof ringsCfg === "object"
      ? createSaturnianRingShaderSpec({
          planetRadius: options.radius,
          inner: ringsCfg.inner,
          outer: ringsCfg.outer,
          divisions: ringsCfg.divisions,
          tint: ringsCfg.tint,
          opacity: ringsCfg.opacity,
          sunDirection: options.sunDirection,
          planetCenter: center
        })
      : null;

  const planetMat = lowerCustomMaterial(shaderSpec, "worldPlanet");
  const children: AuraSceneNode[] = [
    primitives.sphere({
      name: `${options.name ?? preset}-surface`,
      size: options.radius * 2,
      material: planetMat
    }).toJSON()
  ];

  if (ringShaderSpec && ringsCfg && typeof ringsCfg === "object") {
    const ringMat = lowerCustomMaterial(ringShaderSpec, "worldPlanet.rings");
    children.push(
      primitives.ring({
        name: `${options.name ?? preset}-rings`,
        params: {
          innerRadius: ringsCfg.inner * options.radius,
          outerRadius: ringsCfg.outer * options.radius
        },
        rotation: [-Math.PI * 0.5, 0, 0],
        material: ringMat
      }).toJSON()
    );
  }

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? `world-planet:${preset}`,
    position: [...center],
    children,
    userData: {
      auraPlanet: {
        preset,
        radius: options.radius,
        atmosphere: options.atmosphere ?? "bruneton",
        hasRings: ringShaderSpec !== null
      }
    }
  };
  return new AuraWorldPlanetBuilder(groupNode, preset, options.radius, shaderSpec, ringShaderSpec);
}

export interface AuraWorldBlackHoleOptions extends RelativisticBlackHoleOptions {
  readonly name?: string;
  readonly position?: AuraVec3;
}

export class AuraWorldBlackHoleBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly radius: number;
  readonly spin: number;
  readonly iscoRs: number;
  readonly shaderSpec: BlackHoleShaderSpec;

  constructor(node: AuraGroupNode, radius: number, spin: number, iscoRs: number, shaderSpec: BlackHoleShaderSpec) {
    super(node);
    this.radius = radius;
    this.spin = spin;
    this.iscoRs = iscoRs;
    this.shaderSpec = shaderSpec;
  }

  bakeDeflectionLut(options?: SchwarzschildLutOptions): SchwarzschildDeflectionLut {
    return bakeSchwarzschildDeflectionLut(options);
  }
}

/** `world.blackHole(...)` — Relativistic Schwarzschild LUT / Kerr spin black hole with Doppler-beamed accretion disk. */
export function worldBlackHole(options: AuraWorldBlackHoleOptions): AuraWorldBlackHoleBuilder {
  const center = options.position ?? options.center ?? [0, 0, 0];
  const shaderSpec = createBlackHoleShaderSpec({ ...options, center });
  const spin = options.spin ?? 0.72;
  const iscoRs = computeKerrISCO(options.mode === "lut" ? 0 : spin);
  const outerRs = Number(shaderSpec.metadata.outerRs ?? 14);
  const mat = lowerCustomMaterial(shaderSpec, "worldBlackHole");

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? "world-black-hole",
    position: [...center],
    children: [
      primitives.sphere({
        name: `${options.name ?? "black-hole"}-volume`,
        size: options.radius * outerRs * 2.4,
        material: mat
      }).toJSON()
    ],
    userData: {
      auraBlackHole: shaderSpec.metadata
    }
  };
  return new AuraWorldBlackHoleBuilder(groupNode, options.radius, spin, iscoRs, shaderSpec);
}

export interface AuraSkyAuroraOptions extends Omit<AuroraOptions, "colors"> {
  readonly name?: string;
  readonly colors?: readonly (AuraColor | readonly [number, number, number])[];
}

export class AuraSkyAuroraBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly shaderSpec: SpaceSkyShaderSpec;
  readonly groundTintRgb: readonly [number, number, number];

  constructor(node: AuraGroupNode, shaderSpec: SpaceSkyShaderSpec, groundTintRgb: readonly [number, number, number]) {
    super(node);
    this.shaderSpec = shaderSpec;
    this.groundTintRgb = groundTintRgb;
  }
}

/** `sky.aurora(...)` — Dual WGSL+GLSL raymarched or ribbon Aurora Borealis curtains with ground-reflection tint. */
export function skyAurora(options: AuraSkyAuroraOptions = {}): AuraSkyAuroraBuilder {
  const { colors, name, ...rest } = options;
  const resolvedColors = colors
    ? colors.map((c) => resolveLinearRgb(c, [0.12, 0.96, 0.48]))
    : undefined;
  const shaderSpec = createAuroraShaderSpec({
    ...rest,
    ...(resolvedColors ? { colors: resolvedColors } : {})
  });
  const groundTintRgb = computeAuroraGroundTint({
    ...rest,
    ...(resolvedColors ? { colors: resolvedColors } : {})
  });
  const mat = lowerCustomMaterial(shaderSpec, "skyAurora");

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: name ?? `sky-aurora:${options.mode ?? "raymarched"}`,
    children: [
      primitives.sphere({
        name: `${name ?? "aurora"}-dome`,
        size: 400,
        material: mat
      }).toJSON()
    ],
    userData: {
      auraAurora: {
        ...shaderSpec.metadata,
        groundTintRgb
      }
    }
  };
  return new AuraSkyAuroraBuilder(groupNode, shaderSpec, groundTintRgb);
}

export interface AuraSkyNebulaOptions extends NebulaOptions {
  readonly name?: string;
}

export class AuraSkyNebulaBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly palette: NebulaPalette;
  readonly shaderSpec: SpaceSkyShaderSpec;
  private readonly opts: NebulaOptions;

  constructor(node: AuraGroupNode, palette: NebulaPalette, shaderSpec: SpaceSkyShaderSpec, opts: NebulaOptions) {
    super(node);
    this.palette = palette;
    this.shaderSpec = shaderSpec;
    this.opts = opts;
  }

  bakeEquirectangular(dims?: { readonly width?: number; readonly height?: number }): BakedNebulaEquirectangular {
    return bakeNebulaEquirectangular({ ...this.opts, ...dims });
  }
}

/** `sky.nebula(...)` — Baked or raymarched Milky Way & emission nebulae (`carina | orion | crab | deep-violet`). */
export function skyNebula(options: AuraSkyNebulaOptions = {}): AuraSkyNebulaBuilder {
  const palette: NebulaPalette = options.palette ?? "carina";
  const shaderSpec = createNebulaShaderSpec(options);
  const mat = lowerCustomMaterial(shaderSpec, "skyNebula");
  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? `sky-nebula:${palette}`,
    children: [
      primitives.sphere({
        name: `${options.name ?? palette}-sky`,
        size: 500,
        material: mat
      }).toJSON()
    ],
    userData: {
      auraNebula: shaderSpec.metadata
    }
  };
  return new AuraSkyNebulaBuilder(groupNode, palette, shaderSpec, options);
}

export interface AuraWarpLinesOptions extends Omit<WarpLinesOptions, "tint"> {
  readonly name?: string;
  readonly tint?: AuraColor | readonly [number, number, number];
}

export class AuraWarpLinesBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly shaderSpec: BlackHoleShaderSpec;
  readonly instances: WarpLineInstanceData;

  constructor(node: AuraGroupNode, shaderSpec: BlackHoleShaderSpec, instances: WarpLineInstanceData) {
    super(node);
    this.shaderSpec = shaderSpec;
    this.instances = instances;
  }
}

/** `effects.warpLines(...)` — Instanced hyperspace warp starlines with dual WGSL+GLSL shaders. */
export function effectsWarpLines(options: AuraWarpLinesOptions = {}): AuraWarpLinesBuilder {
  const { tint, name, ...rest } = options;
  const resolvedTint = resolveLinearRgb(tint, [0.76, 0.88, 1.0]);
  const shaderSpec = createWarpLinesShaderSpec({ ...rest, tint: resolvedTint });
  const instances = generateWarpLineInstances(options.count ?? 2048, options.seed ?? 1337);
  const mat = lowerCustomMaterial(shaderSpec, "effectsWarpLines");

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: name ?? "effects-warp-lines",
    children: [
      primitives.box({
        name: `${name ?? "warp-lines"}-streak-proto`,
        size: [0.03, 0.03, 1.2],
        material: mat
      }).toJSON()
    ],
    userData: {
      auraWarpLines: {
        ...shaderSpec.metadata,
        instanceCount: instances.count
      }
    }
  };
  return new AuraWarpLinesBuilder(groupNode, shaderSpec, instances);
}

export interface AuraFloatingOriginBuilderOptions extends FloatingOriginOptions {
  readonly name?: string;
}

export class AuraFloatingOriginBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly controller: FloatingOriginController;

  constructor(node: AuraGroupNode, controller: FloatingOriginController) {
    super(node);
    this.controller = controller;
  }
}

/** `world.floatingOrigin(...)` — Continuous float64→float32 floating-origin recentering controller. */
export function worldFloatingOrigin(options: AuraFloatingOriginBuilderOptions = {}): AuraFloatingOriginBuilder {
  const controller = new FloatingOriginController(options);
  const state = controller.getState();
  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? "world-floating-origin",
    children: [],
    userData: {
      auraFloatingOrigin: {
        recenterDistance: state.recenterDistance,
        trackCamera: state.trackCamera,
        gridSnap: state.gridSnap,
        origin: state.origin
      }
    }
  };
  return new AuraFloatingOriginBuilder(groupNode, controller);
}

/* -------------------------------------------------------------------------- */
/* Package 17 — Path Tracer, Cinemachine, Cutaway, Portals, Vehicle & Optics  */
/* -------------------------------------------------------------------------- */

export interface AuraPathTraceBuilderOptions extends PathTracerOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  /** `false` keeps the node in the scene but draws the raster frame (default `true`). */
  readonly enabled?: boolean;
  /**
   * Trace resolution as a fraction of the canvas, in (0, 1]. Default from the quality tier: `low` 0.5, `medium` 0.75,
   * `high` and `ultra` 1. The traced image is upsampled bilinearly onto the frame.
   */
  readonly resolutionScale?: number;
  /** Samples per pixel after which tracing stops and the converged image is kept (default 4096). */
  readonly maxSamples?: number;
  /** Triangle budget over all distinct meshes (default 4 000 000); meshes past it stay raster-only with a warning. */
  readonly maxTriangles?: number;
  /** Edge of the per-texture tile in the material texture atlas (default by tier: 256 low/medium, 512 high/ultra). */
  readonly textureSize?: number;
}

/** What the mounted path tracer reports; see {@link AuraPathTraceBuilder.stats}. */
export type AuraPathTraceStats = ScenePathTraceStats;

export interface AuraPathTraceHandle {
  readonly descriptor: PathTracerDescriptor;
  readonly fallbackPostPass: AuraCustomPostPass;
  buildBvh(mesh: PathTraceTriangleMesh, maxLeafTriangles?: number): PathTraceBvh;
  /** Live state of the tracer this node mounted (backend, samples accumulated, resets, timings, warnings). */
  stats(): AuraPathTraceStats;
}

let pathTraceSequence = 0;

/**
 * Scene node returned by `renderer.pathTrace(...)`. Add it to a scene and every frame of that app is path traced on
 * the GPU: a BVH is built from the frame's render items (static meshes are cached, skinned and morphed meshes are
 * refitted), materials keep their base colour, metallic-roughness, normal and emissive textures, alpha cut-outs,
 * transmission and unlit surfaces, directional / point / spot / rect-area lights are sampled with shadow rays, and
 * escaped paths read the environment (HDRI map, cube probe, hemisphere, gradient or ambient). Samples accumulate
 * while the camera, scene, lights and environment stay still and reset on any change; the running mean is denoised
 * and composited over the raster frame before bloom and tone mapping, so the frame's post stack still applies and
 * pixels whose primary ray hits nothing keep the raster background (sky, HDRI backdrop, particles).
 *
 * Custom shader materials (`material.custom`) keep their own raster shading where camera rays hit them; reflections
 * and bounced light of them use their declared colour / emissive uniforms and colour texture. Meshes whose vertex data
 * lives only on the GPU (WebGL2 borrowed streams, GPU-written buffers) are read back asynchronously (fenced copy on
 * WebGL2, `mapAsync` on WebGPU) and join the BVH when the data lands (`stats().pendingGeometry` counts them meanwhile).
 * Frames with authored views (`cameras.array`, `cameras.stereo`) trace every view from its own camera with its own
 * running mean; `stats().views` lists them.
 *
 * WebGPU traces in a compute shader on the renderer's own device; WebGL2 traces in a fragment shader with the scene
 * packed into float textures. Both read the same packed scene and produce matching images.
 */
export class AuraPathTraceBuilder extends AuraNodeBuilder<AuraGroupNode> implements AuraPathTraceHandle {
  readonly descriptor: PathTracerDescriptor;
  readonly fallbackPostPass: AuraCustomPostPass;
  /** Id the mounted tracer publishes its stats under. */
  readonly pathTraceId: string;

  constructor(node: AuraGroupNode, descriptor: PathTracerDescriptor, fallbackPostPass: AuraCustomPostPass, id: string) {
    super(node);
    this.descriptor = descriptor;
    this.fallbackPostPass = fallbackPostPass;
    this.pathTraceId = id;
  }

  buildBvh(mesh: PathTraceTriangleMesh, maxLeafTriangles?: number): PathTraceBvh {
    return buildPathTraceBvh(mesh, maxLeafTriangles);
  }

  stats(): AuraPathTraceStats {
    return readPathTraceStats(this.pathTraceId);
  }
}

/**
 * `renderer.pathTrace(...)`: a progressive GPU path tracer for the whole scene. Add the returned node to a scene
 * (`scene().add(renderer.pathTrace({ maxBounces: 6 }))`); see {@link AuraPathTraceBuilder} for what is traced.
 * `denoise` picks the denoiser applied to the running mean: `"hush"` (default, edge-stopping a-trous on depth and
 * normal), `"oidn"` (the FFX / OIDN progressive beauty denoiser: fp16 compute on WebGPU with `shader-f16`, its
 * joint-bilateral fallback on WebGL2) or `"none"`. `sampler: "sobol"` replaces the default `"random"` hash sequence with
 * Owen-scrambled Sobol points, which lowered or matched the error in every scene measured; changing it restarts the
 * accumulation. `descriptor`, `fallbackPostPass` and `buildBvh` remain available
 * for apps that drive the kernels themselves.
 *
 * @example
 * ```ts
 * import { createAuraApp, lights, material, primitives, renderer, scene } from "@aura3d/engine";
 *
 * const pathTrace = renderer.pathTrace({ maxBounces: 6, denoise: "oidn" });
 * const world = scene()
 *   .add(primitives.sphere({ size: [1, 1, 1], position: [0, 0.5, 0], material: material.pbr({ color: "#ffffff", metallic: 1, roughness: 0.1 }) }))
 *   .add(primitives.plane({ size: [10, 1, 10], material: material.pbr({ color: "#808080" }) }))
 *   .add(lights.sun({ elevationDeg: 40, intensity: 3 }))
 *   .add(pathTrace);
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: world });
 * app.onFrame(() => console.log(pathTrace.stats().samples));
 * ```
 */
export function rendererPathTrace(options: AuraPathTraceBuilderOptions = {}): AuraPathTraceBuilder {
  const descriptor = createPathTracerConfig(options);
  const fallbackPostPass = postEffectBuilders.shaderPass({
    name: options.name ?? `path-trace-denoise:${descriptor.denoise}`,
    order: options.order ?? descriptor.fallbackPass.order,
    glsl: descriptor.fallbackPass.fragmentBodyGlsl,
    wgsl: descriptor.fallbackPass.wgsl,
    uniforms: descriptor.fallbackPass.uniforms,
    inputs: descriptor.fallbackPass.inputs,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });
  const positive = (value: number | undefined, label: string, max = Infinity): number | undefined => {
    if (value === undefined) return undefined;
    if (!Number.isFinite(value) || value <= 0 || value > max) throw new RangeError(`renderer.pathTrace: ${label} must be in (0, ${max}] (got ${value}).`);
    return value;
  };
  const resolutionScale = positive(options.resolutionScale, "resolutionScale", 1);
  const maxSamples = positive(options.maxSamples, "maxSamples") ?? 4096;
  const maxTriangles = positive(options.maxTriangles, "maxTriangles") ?? 4_000_000;
  const textureSize = positive(options.textureSize, "textureSize", 4096);
  if (textureSize !== undefined && !Number.isInteger(textureSize)) throw new RangeError("renderer.pathTrace: textureSize must be an integer.");
  pathTraceSequence += 1;
  const id = `${options.name ?? "path-trace"}#${pathTraceSequence}`;
  const spec: AuraPathTraceNodeSpec = {
    id,
    enabled: options.enabled !== false,
    denoise: descriptor.denoise,
    maxBounces: descriptor.maxBounces,
    samplesPerFrame: descriptor.samplesPerFrame,
    progressive: descriptor.progressive,
    russianRouletteBounce: descriptor.russianRouletteBounce,
    radianceClamp: descriptor.radianceClamp,
    sampler: descriptor.sampler,
    ...(resolutionScale !== undefined ? { resolutionScale } : {}),
    maxSamples: Math.ceil(maxSamples),
    maxTriangles: Math.ceil(maxTriangles),
    ...(textureSize !== undefined ? { textureSize } : {})
  };
  const node: AuraGroupNode = { kind: "group", name: options.name ?? "path-trace", children: [], userData: { [PATH_TRACE_USER_DATA_KEY]: spec } };
  return new AuraPathTraceBuilder(node, descriptor, fallbackPostPass, id);
}

export interface AuraCameraDirectorHandle {
  readonly director: CinemachineDirector;
  readonly rig: AuraCameraRig;
  update(dt: number, subjectResolver?: CinemachineSubjectResolver): CinemachineDirectorUpdateResult;
  activateShot(id: string, options?: { readonly blendSeconds?: number; readonly ease?: AuraEaseName }): void;
  cutToShot(id: string): void;
  setPriority(id: string, priority: number): void;
  reset(): void;
}

/** `camera.director(...)` — Cinemachine priority virtual camera director with spring damping & dolly tracks. */
export function cameraDirector(options: CinemachineDirectorOptions): AuraCameraDirectorHandle {
  const director = new CinemachineDirector(options);
  const rig = director.asRig("camera.director");
  return Object.freeze({
    director,
    rig,
    update: (dt: number, subjectResolver?: CinemachineSubjectResolver) => director.update(dt, subjectResolver),
    activateShot: (id: string, blendOpts?: { readonly blendSeconds?: number; readonly ease?: AuraEaseName }) =>
      director.activateShot(id, blendOpts),
    cutToShot: (id: string) => director.cutToShot(id),
    setPriority: (id: string, priority: number) => director.setPriority(id, priority),
    reset: () => director.reset()
  });
}

export interface AuraIsometricCutawayHandle {
  readonly controller: IsometricCutawayController;
  readonly shaders: IsometricCutawayShaderBundle;
  readonly wallMaterial: AuraMaterialSpec;
  readonly capMaterial: AuraMaterialSpec;
  update(cameraPosition: AuraVec3, resolvedTargetPosition?: AuraVec3): IsometricCutawayState;
  evaluatePoint(worldPoint: AuraVec3, isShadowPass?: boolean): CutawayMaskEvaluation;
}

/** `camera.isometricCutaway(...)` — 360° orbit near-wall cutaway with shadow-safe clipping & stencil cut caps. */
export function cameraIsometricCutaway(options: IsometricCutawayOptions): AuraIsometricCutawayHandle {
  const controller = new IsometricCutawayController(options);
  const shaders = createIsometricCutawayShaderSpec({
    radius: controller.radius,
    feather: controller.feather,
    keepShadows: controller.keepShadows,
    capColor: controller.capColor
  });
  const wallMaterial = lowerCustomMaterial(shaders.wallShader, "cameraIsometricCutaway.wall");
  const capMaterial = options.capMaterial ?? lowerCustomMaterial(shaders.capShader, "cameraIsometricCutaway.cap");
  return Object.freeze({
    controller,
    shaders,
    wallMaterial,
    capMaterial,
    update: (cameraPosition: AuraVec3, resolvedTargetPosition?: AuraVec3) =>
      controller.update(cameraPosition, resolvedTargetPosition),
    evaluatePoint: (worldPoint: AuraVec3, isShadowPass?: boolean) =>
      controller.evaluatePoint(worldPoint, isShadowPass)
  });
}

export interface AuraWorldPortalOptions extends PortalTransformSpec {
  readonly name?: string;
  readonly rimColor?: AuraColor | readonly [number, number, number];
  readonly fallbackColor?: AuraColor | readonly [number, number, number];
}

export class AuraWorldPortalBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly portal: PortalTransformSpec;
  readonly shaderSpec: PortalSurfaceShaderSpec;
  readonly surfaceMaterial: AuraMaterialSpec;

  constructor(
    node: AuraGroupNode,
    portal: PortalTransformSpec,
    shaderSpec: PortalSurfaceShaderSpec,
    surfaceMaterial: AuraMaterialSpec
  ) {
    super(node);
    this.portal = portal;
    this.shaderSpec = shaderSpec;
    this.surfaceMaterial = surfaceMaterial;
  }

  computeTeleportTo(target: PortalTransformSpec): Float32Array {
    return computePortalTeleportTransform(this.portal, target);
  }

  computeRecursiveViews(
    cameraWorldMatrix: ArrayLike<number>,
    baseProjectionMatrix: ArrayLike<number>,
    target: PortalTransformSpec
  ): readonly RecursivePortalView[] {
    return computeRecursivePortalViews(cameraWorldMatrix, baseProjectionMatrix, this.portal, target);
  }
}

/** `world.portal(...)` — Recursive oblique-frustum non-Euclidean portal with scale-ratio teleportation. */
export function worldPortal(options: AuraWorldPortalOptions): AuraWorldPortalBuilder {
  const rimColor = resolveLinearRgb(options.rimColor, [0.22, 0.72, 1.0]);
  const fallbackColor = resolveLinearRgb(options.fallbackColor, [0.06, 0.12, 0.22]);
  const shaderSpec = createPortalSurfaceShaderSpec({
    ...options,
    rimColor,
    fallbackColor
  });
  const surfaceMaterial = lowerCustomMaterial(shaderSpec, "worldPortal");
  const pos = options.position ?? [0, 0, 0];

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? `world-portal:${options.id}`,
    position: [...pos],
    children: [
      primitives.plane({
        name: `${options.id}-aperture`,
        size: [options.size[0], options.size[1]],
        material: surfaceMaterial
      }).toJSON()
    ],
    userData: {
      auraPortal: {
        id: options.id,
        linkedTo: options.linkedTo,
        size: options.size,
        scaleRatio: options.scaleRatio ?? 1.0,
        maxRecursion: options.maxRecursion ?? 3
      }
    }
  };
  return new AuraWorldPortalBuilder(groupNode, options, shaderSpec, surfaceMaterial);
}

export interface AuraPhysicsVehicleOptions extends PacejkaVehicleOptions {
  readonly name?: string;
}

export class AuraPacejkaVehicleBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly preset: PacejkaVehiclePreset;
  readonly surfaces: readonly VehicleSurfaceType[];
  readonly controller: PacejkaVehicleController;

  constructor(node: AuraGroupNode, controller: PacejkaVehicleController) {
    super(node);
    this.controller = controller;
    this.preset = controller.preset;
    this.surfaces = controller.surfaces;
  }

  step(dt: number, input: VehicleControlInput, groundRaycast?: WheelGroundRaycastFn): PacejkaVehicleState {
    return this.controller.step(dt, input, groundRaycast);
  }

  reset(): void {
    this.controller.reset();
  }
}

/** `physics.vehicle(...)` — Magic Formula Pacejka 4-wheel raycast suspension vehicle rig & controller. */
export function physicsVehicle(options: AuraPhysicsVehicleOptions = {}): AuraPacejkaVehicleBuilder {
  const controller = new PacejkaVehicleController(options);
  const st = controller.getState();
  const halfTrack = controller.trackWidthM * 0.5;
  const halfWB = controller.wheelbaseM * 0.5;
  const wheelOffsets: readonly [string, AuraVec3][] = [
    ["wheel-FL", [-halfTrack, controller.wheelRadiusM, halfWB]],
    ["wheel-FR", [halfTrack, controller.wheelRadiusM, halfWB]],
    ["wheel-RL", [-halfTrack, controller.wheelRadiusM, -halfWB]],
    ["wheel-RR", [halfTrack, controller.wheelRadiusM, -halfWB]]
  ];

  const children: AuraSceneNode[] = [
    primitives.box({
      name: `${options.name ?? controller.preset}-chassis`,
      size: [controller.trackWidthM * 1.12, 0.72, controller.wheelbaseM * 1.55],
      position: [0, controller.cgHeightM + 0.2, 0]
    }).toJSON(),
    ...wheelOffsets.map(([label, pos]) =>
      primitives.cylinder({
        name: `${options.name ?? controller.preset}-${label}`,
        size: [controller.wheelRadiusM * 2, 0.26, controller.wheelRadiusM * 2],
        position: pos,
        rotation: [0, 0, Math.PI * 0.5]
      }).toJSON()
    )
  ];

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? `physics-vehicle:${controller.preset}`,
    position: [...st.position],
    children,
    userData: {
      auraPacejkaVehicle: {
        preset: controller.preset,
        massKg: controller.massKg,
        wheelbaseM: controller.wheelbaseM,
        trackWidthM: controller.trackWidthM,
        suspensionTravelM: controller.suspensionTravelM,
        surfaces: controller.surfaces
      }
    }
  };
  return new AuraPacejkaVehicleBuilder(groupNode, controller);
}

export interface AuraEdinburghLookOptions extends EdinburghOpticsPassOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
  readonly shutterBlur?: ShutterBlurOptions | false;
}

export class AuraEdinburghLookBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly preset: EdinburghOpticsPresetId;
  readonly descriptor: EdinburghOpticsPresetDescriptor;
  readonly skySplit: DualHdriSkySplitConfig;
  readonly postPass: AuraCustomPostPass;
  readonly shutterBlurPass: AuraCustomPostPass | null;

  constructor(
    node: AuraGroupNode,
    preset: EdinburghOpticsPresetId,
    descriptor: EdinburghOpticsPresetDescriptor,
    postPass: AuraCustomPostPass,
    shutterBlurPass: AuraCustomPostPass | null
  ) {
    super(node);
    this.preset = preset;
    this.descriptor = descriptor;
    this.skySplit = descriptor.skySplit;
    this.postPass = postPass;
    this.shutterBlurPass = shutterBlurPass;
  }
}

/**
 * `looks.preset("after-rain-white" | ... | "sunfall-cinema")` — Dual-HDRI sky/IBL
 * split + Edinburgh rain-clearing / `sunfall-cinema` polarized daylight film print
 * grade + optional 180° foreground-discontinuity-safe shutter blur.
 */
export function looksEdinburghOrSunfall(
  preset: EdinburghOpticsPresetId,
  options: AuraEdinburghLookOptions = {}
): AuraEdinburghLookBuilder {
  const pass = createEdinburghOpticsPass(preset, options);
  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? `aura-optics:${preset}`,
    order: options.order ?? pass.order,
    glsl: pass.fragmentBodyGlsl,
    wgsl: pass.wgsl,
    uniforms: pass.uniforms,
    inputs: pass.inputs,
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  const sb = options.shutterBlur === false ? null : createShutterBlurPass(options.shutterBlur ?? {});
  const shutterBlurPass = sb
    ? postEffectBuilders.shaderPass({
        name: `${options.name ?? preset}-shutter-blur`,
        order: sb.order,
        glsl: sb.fragmentBodyGlsl,
        wgsl: sb.wgsl,
        uniforms: sb.uniforms,
        inputs: sb.inputs,
        ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
      })
    : null;

  const d = pass.descriptor;
  const keyHex = `#${d.keyColor.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0")).join("")}`;

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? `aura-look:${preset}`,
    children: [
      lights.directional({
        name: `${preset} key sun`,
        color: keyHex,
        intensity: d.keyIntensity,
        position: [d.sunDirection[0] * 30, d.sunDirection[1] * 30, d.sunDirection[2] * 30],
        castShadow: true
      }).toJSON()
    ],
    userData: {
      auraEdinburghOptics: {
        preset,
        category: d.category,
        skySplit: d.skySplit,
        fogColor: d.fogColor,
        fogDensity: d.fogDensity,
        postPass,
        shutterBlurPass
      }
    }
  };
  return new AuraEdinburghLookBuilder(groupNode, preset, d, postPass, shutterBlurPass);
}

export interface AuraChippedPaintOptions extends Omit<ChippedPaintOptions, "baseColor" | "primerColor" | "metalColor"> {
  readonly baseColor?: AuraColor | readonly [number, number, number];
  readonly primerColor?: AuraColor | readonly [number, number, number];
  readonly metalColor?: AuraColor | readonly [number, number, number];
}

/** `material.chippedPaint(...)` — Convex-edge curvature paint-chipping material over primer & bare metal. */
export function materialChippedPaint(options: AuraChippedPaintOptions = {}): AuraMaterialSpec {
  const { baseColor, primerColor, metalColor, ...rest } = options;
  const spec = createChippedPaintShaderSpec({
    ...rest,
    ...(baseColor !== undefined ? { baseColor: resolveLinearRgb(baseColor, [0.18, 0.34, 0.28]) } : {}),
    ...(primerColor !== undefined ? { primerColor: resolveLinearRgb(primerColor, [0.58, 0.56, 0.52]) } : {}),
    ...(metalColor !== undefined ? { metalColor: resolveLinearRgb(metalColor, [0.66, 0.68, 0.72]) } : {})
  });
  return lowerCustomMaterial(spec, "materialChippedPaint");
}
