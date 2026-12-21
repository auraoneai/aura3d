/**
 * Aura3D 6.4.2 — Package 3: Next-Gen Lighting Quartet Public Builders
 *
 * One-line, scene-graph compatible, dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) builders for:
 * - `lightsArea` — Analytic Heitz LTC Rect, Tube, Disc, Sphere & Anisotropic Area Lights
 * - `lightsFromEnvironment` — HDRI Importance-Sampled Shadow-Light Extraction (+ residual SH9)
 * - `effectsVoxelReflections` — Camera-Independent Voxel Cone Reflections + DDA Mirror Rays + SSR Blend
 * - `lightingRadianceCache` — Zero-Bake Online Multi-Bounce Diffuse GI
 * - `lightingBakeLightMap` — Progressive In-Browser Diffuse / AO / SH9 Lightmap Baker
 * - `shadowsContact` — Wavefront Screen-Space Contact Shadows + Umbra-Safe Mask + Receiver-Plane PCSS
 * - `lightingClustered` — Exponential-Z 3D Frustum Clustered Lighting (<= 2048 dynamic lights)
 *
 * Pure, zero top-level side-effect builders with strict `RangeError` input guards.
 */

import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import type {
  AuraAssetRef,
  AuraColor,
  AuraEffectNode,
  AuraGroupNode,
  AuraLightNode,
  AuraSceneNode,
  AuraTextureRef,
  AuraVec3
} from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import { postEffectBuilders } from "./effects.post.js";
import { lights } from "./lights.js";
import { assertAuraColorOption, auraColorToHex, parseAuraColorLinear } from "../color.js";
import {
  buildWavefrontContactShadowUniforms,
  CLUSTERED_LIGHT_GRID_SHADER_SOURCES,
  ClusteredLightGrid,
  evaluateLtcAreaLight,
  extractLightsFromEnvironment,
  getLtcLutTables,
  LightMapBaker,
  LTC_AREA_LIGHTS_SHADER_SOURCES,
  normalizeAreaLightSpec,
  normalizeClusteredLightGridConfig,
  normalizeRadianceCacheOptions,
  normalizeVoxelReflectionsOptions,
  normalizeWavefrontContactShadowOptions,
  packLtcAreaLightUniforms,
  RadianceCacheSystem,
  VOXEL_LIGHTING_SHADER_SOURCES,
  VoxelRadianceGrid,
  WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES,
  type ClusteredLightGridConfig,
  type EnvironmentLightExtractionOptions,
  type EnvironmentLightExtractionResult,
  type EquirectangularHdrBuffer,
  type ExtractedEnvironmentLight,
  type LightMapBakerOptions,
  type LightMapTexelSample,
  type LtcAreaLightShape,
  type LtcAreaLightSpec,
  type LtcAreaLightUniformPack,
  type LtcEvaluationResult,
  type LtcSurfaceSample,
  type NormalizedClusteredLightGridConfig,
  type NormalizedLtcAreaLight,
  type NormalizedRadianceCacheOptions,
  type NormalizedVoxelReflectionsOptions,
  type NormalizedWavefrontContactShadowOptions,
  type RadianceCacheOptions,
  type VoxelBounds,
  type VoxelReflectionsOptions,
  type WavefrontContactShadowOptions,
  type WavefrontContactShadowUniformPack
} from "@aura3d/rendering";

/* ========================================================================== */
/* Public Section-3 Option Contracts                                          */
/* ========================================================================== */

export interface AuraAreaLightOptions {
  readonly name?: string;
  readonly shape: LtcAreaLightShape;
  readonly position: AuraVec3;
  readonly direction?: AuraVec3;
  readonly up?: AuraVec3;
  /** `[width, height]` for rect, `[length, radius]` for tube, `[radius, radius]` for disc/sphere. */
  readonly size: readonly [number, number];
  readonly color?: AuraColor;
  readonly intensity?: number;
  readonly twoSided?: boolean;
  /** Emission texture (a live `texture.*` handle) multiplied into the emission over the emitter; see `lightsArea`. */
  readonly textured?: AuraTextureRef;
  /** Anisotropic specular along the light's right axis; see `lightsArea`. */
  readonly anisotropic?: boolean;
  /** Anisotropy in [-0.95, 0.95] when `anisotropic` (default 0.5); ignored otherwise. */
  readonly anisotropy?: number;
  /**
   * Cast a soft shadow through the local shadow atlas (physical lighting path): a 120 degree tile from the emitter
   * centre along its direction, receiver filtering widened with the emitter size. Not with `twoSided`, and a `sphere`
   * casts along `direction` only. Counts toward the local shadow budget (`shadows.atlas` / quality tier).
   */
  readonly shadow?: boolean | import("../../contracts/lighting.js").AuraLocalShadowOptions;
}

export type AuraEnvironmentLightSource =
  | AuraAssetRef
  | string
  | EquirectangularHdrBuffer;

export interface AuraEnvironmentLightExtractionOptions extends EnvironmentLightExtractionOptions {
  readonly name?: string;
  /** World distance from origin at which extracted directional/spot lights are positioned (default `25`). */
  readonly distance?: number;
}

export interface AuraVoxelReflectionsOptions extends VoxelReflectionsOptions {
  readonly name?: string;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraRadianceCacheOptions extends RadianceCacheOptions {
  readonly name?: string;
}

export interface AuraBakeLightMapOptions extends LightMapBakerOptions {
  readonly name?: string;
  readonly bounds?: VoxelBounds;
  readonly voxelResolution?: 32 | 64 | 128;
}

export interface AuraWavefrontContactShadowOptions extends WavefrontContactShadowOptions {
  readonly name?: string;
  readonly lightScreenDir?: AuraVec3;
  readonly order?: AuraPostPassOrder;
  readonly enabled?: boolean;
}

export interface AuraClusteredLightsConfig extends ClusteredLightGridConfig {
  readonly name?: string;
}

/* ========================================================================== */
/* Helpers                                                                    */
/* ========================================================================== */

function resolveLinearRgb(color: AuraColor | undefined, where: string): readonly [number, number, number] {
  if (color === undefined) return [1, 1, 1];
  assertAuraColorOption(color, where);
  const rgba = parseAuraColorLinear(color);
  return [rgba[0], rgba[1], rgba[2]];
}

function linearRgbToHex(rgb: readonly [number, number, number]): string {
  const toSrgbByte = (linear: number): string => {
    const c = Math.max(0, Math.min(1, Number.isFinite(linear) ? linear : 0));
    const srgb = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.round(Math.max(0, Math.min(1, srgb)) * 255).toString(16).padStart(2, "0");
  };
  return `#${toSrgbByte(rgb[0])}${toSrgbByte(rgb[1])}${toSrgbByte(rgb[2])}`;
}

function isEquirectBuffer(value: unknown): value is EquirectangularHdrBuffer {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<EquirectangularHdrBuffer>;
  return (
    typeof candidate.width === "number" &&
    typeof candidate.height === "number" &&
    candidate.data instanceof Float32Array
  );
}

/* ========================================================================== */
/* 1. lightsArea (Analytic Heitz LTC Rect / Tube / Disc / Sphere / Aniso)     */
/* ========================================================================== */

export class AuraAreaLightBuilder extends AuraNodeBuilder<AuraLightNode> {
  readonly spec: NormalizedLtcAreaLight;
  readonly uniformPack: LtcAreaLightUniformPack;
  readonly texturedRef: AuraTextureRef | undefined;
  readonly shaders: typeof LTC_AREA_LIGHTS_SHADER_SOURCES;

  constructor(
    node: AuraLightNode,
    spec: NormalizedLtcAreaLight,
    uniformPack: LtcAreaLightUniformPack,
    texturedRef?: AuraTextureRef
  ) {
    super(node);
    this.spec = spec;
    this.uniformPack = uniformPack;
    this.texturedRef = texturedRef;
    this.shaders = LTC_AREA_LIGHTS_SHADER_SOURCES;
  }

  /** Evaluates this area light analytically via the 64×64 Heitz LTC tables on CPU. */
  evaluate(surface: LtcSurfaceSample): LtcEvaluationResult {
    return evaluateLtcAreaLight(surface, this.spec, getLtcLutTables());
  }
}

/**
 * Area light builder (`rect`, `tube`, `disc`, `sphere`, with `twoSided`, `textured` and `anisotropic`).
 *
 * Renders as a rect area light node whose shape, emission texture and anisotropy reach the renderer
 * (`areaShape`, `areaTexture`, `anisotropy`, `areaRight` on the node). The generated forward programs (WebGL2 and
 * WebGPU) integrate the emitter with the adaptive emitter-surface quadrature, exact GGX at every sample, over the
 * shape's silhouette from the shading point:
 * - `rect`: `size = [width, height]`.
 * - `disc`: `size = [radiusX, radiusY]`, the ellipse in the light plane (one-sided unless `twoSided`).
 * - `sphere`: `size = [radius, radius]` (the mean is used); integrated as the disc that faces the shading point with
 *   the sphere's exact solid angle. Always emits toward every point outside it.
 * - `tube`: `size = [length, radius]`, a capsule along the builder's `right` axis; integrated as the stadium through
 *   the axis that faces the shading point, with the capsule's apparent width.
 * - `textured`: a live texture handle (`texture.load` / `texture.data` / `texture.canvas`) multiplied into the
 *   emission at each sample's emitter uv (top-left origin over the shape's bounding rectangle, `right` = +u,
 *   `up` = -v), sampled at the mip that matches the quadrature cell (prefiltered, like LTC texture filtering). One
 *   textured area light per frame is sampled per pixel; others (and textured spheres) emit the texture's average
 *   colour with a one-time `AREA_LIGHT_TEXTURE_LIMIT` / `AREA_LIGHT_TEXTURE_SHAPE` warning.
 * - `anisotropic` / `anisotropy` (default 0.5 when `anisotropic`): this light's GGX base specular uses
 *   `alpha_t = alpha (1 + a)` along `right` projected on the surface and `alpha_b = alpha (1 - a)`, so `a > 0`
 *   stretches the highlight along `right`. Clearcoat, sheen and iridescence stay isotropic.
 *
 * `evaluate()` is the CPU Heitz LTC reference for the same light (the shader integral matches its diffuse form
 * factor within a few percent; see tests/unit/lighting/area-light-shapes.test.ts).
 */
export function lightsArea(options: AuraAreaLightOptions): AuraAreaLightBuilder {
  const colorLinear = resolveLinearRgb(options.color, "lights.area({ color })");
  const colorHex = options.color !== undefined
    ? (auraColorToHex(options.color, "lights.area({ color })") as string)
    : "#ffffff";

  const rawSpec: LtcAreaLightSpec = {
    shape: options.shape,
    position: options.position,
    ...(options.direction !== undefined ? { direction: options.direction } : {}),
    ...(options.up !== undefined ? { up: options.up } : {}),
    size: options.size,
    color: colorLinear,
    ...(options.intensity !== undefined ? { intensity: options.intensity } : {}),
    ...(options.twoSided !== undefined ? { twoSided: options.twoSided } : {}),
    textured: options.textured !== undefined,
    ...(options.anisotropic !== undefined ? { anisotropic: options.anisotropic } : {}),
    ...(options.anisotropy !== undefined ? { anisotropy: options.anisotropy } : {})
  };

  const spec = normalizeAreaLightSpec(rawSpec);
  const uniformPack = packLtcAreaLightUniforms(spec);
  const target: AuraVec3 = [
    spec.position[0] + spec.direction[0],
    spec.position[1] + spec.direction[1],
    spec.position[2] + spec.direction[2]
  ];

  const node = {
    kind: "light",
    light: "rect",
    name: options.name ?? `ltc ${spec.shape} area light`,
    position: spec.position,
    target,
    color: colorHex,
    intensity: spec.intensity,
    // Bounding rectangle of the shape in the right/up plane (CollectedLight.areaShape).
    width: spec.shape === "rect" || spec.shape === "tube" ? spec.size[0]
      : spec.shape === "disc" ? 2 * spec.size[0] : spec.size[0] + spec.size[1],
    height: spec.shape === "rect" ? spec.size[1]
      : spec.shape === "disc" ? 2 * spec.size[1] : spec.shape === "tube" ? 2 * spec.size[1] : spec.size[0] + spec.size[1],
    twoSided: spec.twoSided,
    ...(options.shadow !== undefined ? { shadow: options.shadow } : {}),
    ...(spec.shape !== "rect" ? { areaShape: spec.shape } : {}),
    ...(spec.shape !== "rect" || spec.anisotropic || options.textured !== undefined ? { areaRight: spec.right } : {}),
    ...(spec.anisotropic && spec.anisotropy !== 0 ? { anisotropy: spec.anisotropy } : {}),
    ...(options.textured !== undefined ? { areaTexture: options.textured } : {}),
    userData: {
      auraLtcAreaLight: {
        shape: spec.shape,
        direction: spec.direction,
        right: spec.right,
        up: spec.up,
        size: spec.size,
        twoSided: spec.twoSided,
        textured: spec.textured,
        texturedRef: options.textured,
        anisotropic: spec.anisotropic,
        anisotropy: spec.anisotropy,
        uniforms: uniformPack.uniforms
      }
    }
  } as unknown as AuraLightNode;

  return new AuraAreaLightBuilder(node, spec, uniformPack, options.textured);
}

/* ========================================================================== */
/* 2. lightsFromEnvironment (HDRI Shadow-Light Extractor + Residual SH9)      */
/* ========================================================================== */

export class AuraEnvironmentLightsBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly envRef: AuraEnvironmentLightSource;
  readonly extractionOptions: Required<Pick<EnvironmentLightExtractionOptions, "maxLights" | "castShadows" | "sunThreshold" | "minSeparationDeg">>;
  readonly extractedLights: readonly ExtractedEnvironmentLight[];
  readonly residualAmbientSh9: readonly (readonly [number, number, number])[];

  constructor(
    node: AuraGroupNode,
    envRef: AuraEnvironmentLightSource,
    extractionOptions: Required<Pick<EnvironmentLightExtractionOptions, "maxLights" | "castShadows" | "sunThreshold" | "minSeparationDeg">>,
    extractedLights: readonly ExtractedEnvironmentLight[],
    residualAmbientSh9: readonly (readonly [number, number, number])[]
  ) {
    super(node);
    this.envRef = envRef;
    this.extractionOptions = extractionOptions;
    this.extractedLights = extractedLights;
    this.residualAmbientSh9 = residualAmbientSh9;
  }

  /** Runs HDRI shadow-light extraction on a decoded equirectangular HDR float buffer. */
  extractFromBuffer(hdr: EquirectangularHdrBuffer): EnvironmentLightExtractionResult {
    return extractLightsFromEnvironment(hdr, this.extractionOptions);
  }
}

/**
 * Automatically extracts top `K` real shadow-casting directional/spot lights (plus non-overlapping
 * residual SH9 ambient irradiance) from any equirectangular HDRI environment.
 */
export function lightsFromEnvironment(
  envRef: AuraEnvironmentLightSource,
  options: AuraEnvironmentLightExtractionOptions = {}
): AuraEnvironmentLightsBuilder {
  const maxLights = options.maxLights ?? 3;
  if (!Number.isInteger(maxLights) || maxLights < 1 || maxLights > 16) {
    throw new RangeError("lights.fromEnvironment maxLights must be an integer in [1, 16].");
  }
  const castShadows = options.castShadows ?? true;
  const sunThreshold = options.sunThreshold ?? 4.0;
  if (!Number.isFinite(sunThreshold) || sunThreshold <= 0) {
    throw new RangeError("lights.fromEnvironment sunThreshold must be finite and positive.");
  }
  const minSeparationDeg = options.minSeparationDeg ?? 12;
  if (!Number.isFinite(minSeparationDeg) || minSeparationDeg < 1 || minSeparationDeg > 90) {
    throw new RangeError("lights.fromEnvironment minSeparationDeg must be finite in [1, 90].");
  }
  const distance = options.distance ?? 25;
  if (!Number.isFinite(distance) || distance <= 0) {
    throw new RangeError("lights.fromEnvironment distance must be finite and positive.");
  }

  const extractionOptions = Object.freeze({ maxLights, castShadows, sunThreshold, minSeparationDeg });

  let extractedLights: readonly ExtractedEnvironmentLight[] = [];
  let residualAmbientSh9: readonly (readonly [number, number, number])[] = Array.from({ length: 9 }, () => [0, 0, 0] as const);
  const children: AuraSceneNode[] = [];

  if (isEquirectBuffer(envRef)) {
    const result = extractLightsFromEnvironment(envRef, extractionOptions);
    extractedLights = result.lights;
    residualAmbientSh9 = result.residualAmbientSh9;

    for (let i = 0; i < extractedLights.length; i++) {
      const l = extractedLights[i]!;
      const pos: AuraVec3 = [l.direction[0] * distance, l.direction[1] * distance, l.direction[2] * distance];
      const hex = linearRgbToHex(l.color);
      if (l.kind === "spot") {
        children.push(
          lights.spot({
            name: `${options.name ?? "env-light"}-${i}`,
            position: pos,
            target: [0, 0, 0],
            color: hex,
            intensity: l.intensity,
            angle: Math.min(Math.PI * 0.45, Math.max(0.15, l.angularRadiusRad * 1.5)),
            penumbra: 0.45,
            castShadow: l.castShadow
          }).toJSON()
        );
      } else {
        children.push(
          lights.directional({
            name: `${options.name ?? "env-light"}-${i}`,
            position: pos,
            target: [0, 0, 0],
            color: hex,
            intensity: l.intensity,
            castShadow: l.castShadow
          }).toJSON()
        );
      }
    }
  }

  const groupNode: AuraGroupNode = {
    kind: "group",
    name: options.name ?? "environment-extracted-lights",
    children,
    userData: {
      auraEnvironmentLights: {
        envRef: isEquirectBuffer(envRef) ? { width: envRef.width, height: envRef.height } : envRef,
        options: extractionOptions,
        extractedCount: extractedLights.length,
        residualAmbientSh9
      }
    }
  };

  return new AuraEnvironmentLightsBuilder(groupNode, envRef, extractionOptions, extractedLights, residualAmbientSh9);
}

/* ========================================================================== */
/* 3. effectsVoxelReflections (Camera-Independent 32³/64³/128³ Voxel Cones)   */
/* ========================================================================== */

export class AuraVoxelReflectionsBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly options: NormalizedVoxelReflectionsOptions;
  readonly postPass: AuraCustomPostPass;
  readonly shaders: typeof VOXEL_LIGHTING_SHADER_SOURCES.reflections;

  constructor(
    node: AuraEffectNode,
    options: NormalizedVoxelReflectionsOptions,
    postPass: AuraCustomPostPass
  ) {
    super(node);
    this.options = options;
    this.postPass = postPass;
    this.shaders = VOXEL_LIGHTING_SHADER_SOURCES.reflections;
  }

  /** Creates a camera-independent `VoxelRadianceGrid` matching this builder's options. */
  createGrid(): VoxelRadianceGrid {
    return new VoxelRadianceGrid(this.options);
  }
}

/**
 * One-line camera-independent voxel cone reflections builder with 3D DDA mirror rays
 * (`roughness < 0.12`), 6-cone rough mip sampling, and smooth SSR edge fallback.
 */
export function effectsVoxelReflections(
  options: AuraVoxelReflectionsOptions = {}
): AuraVoxelReflectionsBuilder {
  const norm = normalizeVoxelReflectionsOptions(options);
  const mipCount = Math.floor(Math.log2(norm.resolution)) + 1;
  const uniforms = Object.freeze({
    u_voxelBoundsMin: [norm.bounds.min[0], norm.bounds.min[1], norm.bounds.min[2], norm.resolution] as const,
    u_voxelBoundsMax: [norm.bounds.max[0], norm.bounds.max[1], norm.bounds.max[2], mipCount] as const,
    u_voxelParams: [
      norm.mirrorRoughnessThreshold,
      norm.ssrEdgeFade,
      norm.roughnessCones ? 1 : 0,
      norm.fallbackWithSsr ? 1 : 0
    ] as const
  });

  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? "voxel-reflections",
    order: options.order ?? "before-tonemap",
    glsl: VOXEL_LIGHTING_SHADER_SOURCES.reflections.customPassGlsl,
    wgsl: VOXEL_LIGHTING_SHADER_SOURCES.reflections.customPassWgsl,
    uniforms,
    inputs: ["color", "depth"],
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  const node = {
    kind: "effect",
    effect: "screen-space-reflections",
    name: options.name ?? `voxel cone reflections (${norm.resolution}³)`,
    userData: {
      auraVoxelReflections: {
        ...norm,
        mipCount,
        postPass
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraVoxelReflectionsBuilder(node, norm, postPass);
}

/* ========================================================================== */
/* 4. lightingRadianceCache (Zero-Bake Online Multi-Bounce Diffuse GI)        */
/* ========================================================================== */

export class AuraRadianceCacheBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly options: NormalizedRadianceCacheOptions;
  readonly shaders: typeof VOXEL_LIGHTING_SHADER_SOURCES.radianceCache;

  constructor(node: AuraEffectNode, options: NormalizedRadianceCacheOptions) {
    super(node);
    this.options = options;
    this.shaders = VOXEL_LIGHTING_SHADER_SOURCES.radianceCache;
  }

  /** Creates a live online multi-bounce `RadianceCacheSystem` configured by this builder. */
  createSystem(): RadianceCacheSystem {
    return new RadianceCacheSystem(this.options);
  }
}

/**
 * One-line zero-bake online multi-bounce diffuse GI radiance cache builder
 * reacting instantaneously to moving lights and dynamic geometry.
 */
export function lightingRadianceCache(
  options: AuraRadianceCacheOptions = {}
): AuraRadianceCacheBuilder {
  const norm = normalizeRadianceCacheOptions(options);
  const node = {
    kind: "effect",
    effect: "indirect-light",
    name: options.name ?? `radiance cache (${norm.resolution}³, ${norm.bounces} bounces)`,
    intensity: norm.energyConservation,
    userData: {
      auraRadianceCache: norm
    }
  } as unknown as AuraEffectNode;

  return new AuraRadianceCacheBuilder(node, norm);
}

/* ========================================================================== */
/* 5. lightingBakeLightMap (Progressive Diffuse / AO / SH9 Lightmap Baker)    */
/* ========================================================================== */

export class AuraLightMapBakeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly samples: number;
  readonly resolution: number;
  readonly sh9: boolean;
  readonly aoRadius: number;
  readonly maxDistance: number | undefined;
  readonly bounds: VoxelBounds | undefined;
  readonly voxelResolution: 32 | 64 | 128;
  readonly shaders: typeof VOXEL_LIGHTING_SHADER_SOURCES.lightmapBaker;

  constructor(
    node: AuraEffectNode,
    config: {
      readonly samples: number;
      readonly resolution: number;
      readonly sh9: boolean;
      readonly aoRadius: number;
      readonly maxDistance?: number;
      readonly bounds?: VoxelBounds;
      readonly voxelResolution: 32 | 64 | 128;
    }
  ) {
    super(node);
    this.samples = config.samples;
    this.resolution = config.resolution;
    this.sh9 = config.sh9;
    this.aoRadius = config.aoRadius;
    this.maxDistance = config.maxDistance;
    this.bounds = config.bounds;
    this.voxelResolution = config.voxelResolution;
    this.shaders = VOXEL_LIGHTING_SHADER_SOURCES.lightmapBaker;
  }

  /** Creates a resumable `LightMapBaker` bound to `grid` (or an internal `VoxelRadianceGrid`). */
  createBaker(grid?: VoxelRadianceGrid, texels?: readonly LightMapTexelSample[]): LightMapBaker {
    const targetGrid = grid ?? new VoxelRadianceGrid({
      resolution: this.voxelResolution,
      ...(this.bounds ? { bounds: this.bounds } : {})
    });
    return new LightMapBaker(
      targetGrid,
      {
        samples: this.samples,
        resolution: this.resolution,
        sh9: this.sh9,
        aoRadius: this.aoRadius,
        ...(this.maxDistance !== undefined ? { maxDistance: this.maxDistance } : {})
      },
      texels
    );
  }
}

/**
 * One-line progressive in-browser diffuse / AO / SH9 lightmap baker builder.
 */
export function lightingBakeLightMap(
  options: AuraBakeLightMapOptions = {}
): AuraLightMapBakeBuilder {
  const samples = options.samples ?? 64;
  if (!Number.isInteger(samples) || samples < 1 || samples > 4096) {
    throw new RangeError("lighting.bakeLightMap samples must be an integer in [1, 4096].");
  }
  const resolution = options.resolution ?? 64;
  if (!Number.isInteger(resolution) || resolution < 4 || resolution > 2048) {
    throw new RangeError("lighting.bakeLightMap resolution must be an integer in [4, 2048].");
  }
  const aoRadius = options.aoRadius ?? 2.5;
  if (!Number.isFinite(aoRadius) || aoRadius <= 0) {
    throw new RangeError("lighting.bakeLightMap aoRadius must be finite and positive.");
  }
  if (options.maxDistance !== undefined && (!Number.isFinite(options.maxDistance) || options.maxDistance <= 0)) {
    throw new RangeError("lighting.bakeLightMap maxDistance must be finite and positive.");
  }
  const voxelResolution = options.voxelResolution ?? 32;
  if (voxelResolution !== 32 && voxelResolution !== 64 && voxelResolution !== 128) {
    throw new RangeError("lighting.bakeLightMap voxelResolution must be 32, 64, or 128.");
  }
  const sh9 = options.sh9 ?? true;

  const node = {
    kind: "effect",
    effect: "indirect-light",
    name: options.name ?? `lightmap baker (${resolution}×${resolution}, ${samples} spp)`,
    userData: {
      auraLightMapBake: {
        samples,
        resolution,
        sh9,
        aoRadius,
        maxDistance: options.maxDistance,
        bounds: options.bounds,
        voxelResolution
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraLightMapBakeBuilder(node, {
    samples,
    resolution,
    sh9,
    aoRadius,
    maxDistance: options.maxDistance,
    bounds: options.bounds,
    voxelResolution
  });
}

/* ========================================================================== */
/* 6. shadowsContact (Wavefront Contact Shadows + Umbra Mask + PCSS onPlane)  */
/* ========================================================================== */

export class AuraWavefrontContactShadowBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly options: NormalizedWavefrontContactShadowOptions;
  readonly uniformPack: WavefrontContactShadowUniformPack;
  readonly postPass: AuraCustomPostPass;
  readonly shaders: typeof WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES;

  constructor(
    node: AuraEffectNode,
    options: NormalizedWavefrontContactShadowOptions,
    uniformPack: WavefrontContactShadowUniformPack,
    postPass: AuraCustomPostPass
  ) {
    super(node);
    this.options = options;
    this.uniformPack = uniformPack;
    this.postPass = postPass;
    this.shaders = WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES;
  }
}

/**
 * One-line Wavefront screen-space contact shadow builder (WebGPU subgroup-coherent wavefront
 * up to 60 taps + WebGL2 12–16-tap IGN raymarch fallback, umbra-safe sub-texel masking,
 * receiver-plane slope-corrected PCSS `onPlane`, and optional colored near-field indirect bounce MRT).
 */
export function shadowsContact(
  options: AuraWavefrontContactShadowOptions = {}
): AuraWavefrontContactShadowBuilder {
  const norm = normalizeWavefrontContactShadowOptions(options, options.mode !== "raymarch");
  const uniformPack = buildWavefrontContactShadowUniforms(
    norm,
    options.lightScreenDir ?? [0.6, 0.7, -0.35],
    norm.resolvedBackendMode === "wavefront"
  );

  const postPass = postEffectBuilders.shaderPass({
    name: options.name ?? `contact-shadows:${norm.resolvedBackendMode}`,
    order: options.order ?? "before-tonemap",
    glsl: WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES.customPassGlsl,
    wgsl: WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES.customPassWgsl,
    uniforms: uniformPack.uniforms,
    inputs: ["color", "depth"],
    ...(options.enabled !== undefined ? { enabled: options.enabled } : {})
  });

  const node = {
    kind: "effect",
    effect: "contact-occlusion",
    name: options.name ?? `wavefront contact shadows (${norm.resolvedBackendMode})`,
    intensity: norm.intensity,
    radius: norm.maxDistance,
    userData: {
      auraWavefrontContactShadows: {
        ...norm,
        postPass
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraWavefrontContactShadowBuilder(node, norm, uniformPack, postPass);
}

/* ========================================================================== */
/* 7. lightingClustered (Exponential-Z 3D Frustum Clustered Light Grid)       */
/* ========================================================================== */

export class AuraClusteredLightsBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly config: NormalizedClusteredLightGridConfig;
  readonly shaders: typeof CLUSTERED_LIGHT_GRID_SHADER_SOURCES;

  constructor(node: AuraEffectNode, config: NormalizedClusteredLightGridConfig) {
    super(node);
    this.config = config;
    this.shaders = CLUSTERED_LIGHT_GRID_SHADER_SOURCES;
  }

  /** Creates a live `ClusteredLightGrid` configured for WebGPU compute or WebGL2 RGBA8 LUT binning. */
  createGrid(hasWebGpuCompute: boolean = this.config.resolvedBackend === "compute"): ClusteredLightGrid {
    return new ClusteredLightGrid(this.config, hasWebGpuCompute);
  }
}

/**
 * One-line Exponential-Z 3D frustum clustered lighting builder (`<= 2048` dynamic lights,
 * shadow atlas, localized cubemap reflection probes, WebGPU compute + WebGL2 RGBA8 LUT).
 */
export function lightingClustered(
  options: AuraClusteredLightsConfig = {}
): AuraClusteredLightsBuilder {
  const config = normalizeClusteredLightGridConfig(options, options.backend !== "raster-webgl2");
  const node = {
    kind: "effect",
    effect: "indirect-light",
    name: options.name ?? `clustered lighting (${config.maxLights} lights, ${config.depthSlices} slices)`,
    userData: {
      auraClusteredLighting: config
    }
  } as unknown as AuraEffectNode;

  return new AuraClusteredLightsBuilder(node, config);
}
