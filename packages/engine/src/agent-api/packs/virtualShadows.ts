/**
 * Public scene builders for the advanced shadow paths: `shadows.vsm`, `shadows.atlas` and `shadows.rayTraced`.
 *
 * Each builder returns an effect node the scene compiler reads into the PRD-02 shadow system
 * (`compiler/shadows.ts` → `source.shadow.prd02Shadows` / `prd02RayTraced`), so the same scene code drives the
 * WebGL2 and WebGPU renderers:
 * - `shadows.vsm` (`effect: "virtual-shadow-maps"`) replaces the sun's distance-split cascades with a camera-centred,
 *   page-snapped clipmap whose pages are rendered only where visible receivers need them and kept while clean.
 * - `shadows.atlas` (`effect: "shadow-atlas"`) sets the local-light (spot, point, rect) shadow atlas budget and tile
 *   sizes.
 * - `shadows.rayTraced` (`effect: "ray-traced-shadows"`) traces the sun's visibility per pixel against a BVH of the
 *   scene's triangles and feeds it to forward shading in place of the sun's shadow map.
 *
 * The CPU reference systems re-exported here (`VirtualShadowMapController`, `ShadowAtlasBuddyAllocator`,
 * `RayTracedShadowSystem`) stay available for tools and tests; the builders' helper methods create them.
 */

import type { AuraCustomPostPass, AuraPostPassOrder } from "../../contracts/post.js";
import type { AuraEffectNode, AuraVec3 } from "../nodes/types.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { ignoredOptionsNote } from "../nodes/optionDiagnostics.js";
import {
  buildRayTracedShadowUniforms,
  buildShadowAtlasUniforms,
  buildVsmShadowUniforms,
  SHADOW_ATLAS_FAIL_OPEN_GLSL,
  SHADOW_ATLAS_FAIL_OPEN_WGSL,
  SHADOW_COPY_PASS_GLSL,
  SHADOW_COPY_PASS_WGSL,
  shadowCopyPass,
  type AuraRayTracedShadowUniformPack,
  type AuraShadowAtlasUniformPack,
  type AuraVsmUniformPack
} from "./legacyShadowMembers.js";
import {
  buildBlasBvh,
  buildTlasBvh,
  normalizeRayTracedShadowOptions,
  normalizeShadowAtlasBuddyOptions,
  normalizeVirtualShadowMapOptions,
  packVsmPageEntry,
  RayTracedShadowSystem,
  RT_SHADOW_ANYHIT_GLSL,
  RT_SHADOW_EDGE_DETECT_WGSL,
  RT_SHADOW_TRACE_WGSL,
  ShadowAtlasBuddyAllocator,
  snapSunClipmapOrigin,
  unpackVsmPageEntry,
  VIRTUAL_SHADOWS_SHADER_SOURCES,
  VirtualShadowMapController,
  VSM_CLIPMAP_LEVELS,
  VSM_DESKTOP_POOL_SIZE,
  VSM_FALLBACK_GLSL,
  VSM_LEVEL0_EXTENT_METERS,
  VSM_LEVEL_SCALE_FACTOR,
  VSM_MARK_ALLOC_WGSL,
  VSM_MOBILE_POOL_SIZE,
  VSM_PAGE_ALLOCATED,
  VSM_PAGE_DIRTY,
  VSM_PAGE_DYNAMIC_OVERLAY,
  VSM_PAGE_INDEX_MASK,
  VSM_PAGE_REQUESTED,
  VSM_PAGE_STATIC_CACHED,
  VSM_PAGE_TEXELS,
  VSM_RECEIVER_WGSL,
  VSM_VIRTUAL_PAGES_PER_AXIS,
  type BlasBvh,
  type BlasMeshInput,
  type BvhNode,
  type NormalizedRayTracedShadowOptions,
  type NormalizedShadowAtlasBuddyOptions,
  type NormalizedVirtualShadowMapOptions,
  type RayTracedInstanceInput,
  type RayTracedShadowFrameInput,
  type RayTracedShadowFrameResult,
  type RayTracedShadowOptions,
  type ShadowAtlasBuddyOptions,
  type ShadowAtlasLightRequest,
  type VsmShadowAtlasSlot as ShadowAtlasSlot,
  type ShadowAtlasUpdateResult,
  type ShadowAtlasUpdateStats,
  type ShadowEdgeMaskResult,
  type SnappedClipmapOrigin,
  type TlasBvh,
  type TlasInstance,
  type VirtualShadowMapOptions,
  type VsmAabb,
  type VsmClipmapLevelState,
  type VsmFrameStats,
  type VsmPageEntry,
  type VsmPageRequest,
  type VsmPoolProfile,
  type VsmVec3
} from "@aura3d/rendering";

export {
  buildBlasBvh,
  buildTlasBvh,
  normalizeRayTracedShadowOptions,
  normalizeShadowAtlasBuddyOptions,
  normalizeVirtualShadowMapOptions,
  packVsmPageEntry,
  RayTracedShadowSystem,
  RT_SHADOW_ANYHIT_GLSL,
  RT_SHADOW_EDGE_DETECT_WGSL,
  RT_SHADOW_TRACE_WGSL,
  ShadowAtlasBuddyAllocator,
  snapSunClipmapOrigin,
  unpackVsmPageEntry,
  VIRTUAL_SHADOWS_SHADER_SOURCES,
  VirtualShadowMapController,
  VSM_CLIPMAP_LEVELS,
  VSM_DESKTOP_POOL_SIZE,
  VSM_FALLBACK_GLSL,
  VSM_LEVEL0_EXTENT_METERS,
  VSM_LEVEL_SCALE_FACTOR,
  VSM_MARK_ALLOC_WGSL,
  VSM_MOBILE_POOL_SIZE,
  VSM_PAGE_ALLOCATED,
  VSM_PAGE_DIRTY,
  VSM_PAGE_DYNAMIC_OVERLAY,
  VSM_PAGE_INDEX_MASK,
  VSM_PAGE_REQUESTED,
  VSM_PAGE_STATIC_CACHED,
  VSM_PAGE_TEXELS,
  VSM_RECEIVER_WGSL,
  VSM_VIRTUAL_PAGES_PER_AXIS
};

export type {
  BlasBvh,
  BlasMeshInput,
  BvhNode,
  NormalizedRayTracedShadowOptions,
  NormalizedShadowAtlasBuddyOptions,
  NormalizedVirtualShadowMapOptions,
  RayTracedInstanceInput,
  RayTracedShadowFrameInput,
  RayTracedShadowFrameResult,
  RayTracedShadowOptions,
  ShadowAtlasBuddyOptions,
  ShadowAtlasLightRequest,
  ShadowAtlasSlot,
  ShadowAtlasUpdateResult,
  ShadowAtlasUpdateStats,
  ShadowEdgeMaskResult,
  SnappedClipmapOrigin,
  TlasBvh,
  TlasInstance,
  VirtualShadowMapOptions,
  VsmAabb,
  VsmClipmapLevelState,
  VsmFrameStats,
  VsmPageEntry,
  VsmPageRequest,
  VsmPoolProfile,
  VsmVec3
};

/* ========================================================================== */
/* Node contracts read by the scene compiler (compiler/shadows.ts)            */
/* ========================================================================== */

/** `effect: "virtual-shadow-maps"` payload (`shadows.vsm`). Read by `createPrd02ShadowOptions`. */
export interface AuraVirtualShadowMapsSpec {
  /** Clipmap levels, 1..8. The renderer draws and samples every one (levels 5..8 share textures two per map). */
  readonly levels: number;
  /** World extent of level 0 in metres; level `l` covers `level0ExtentMeters * levelScaleFactor^l`. */
  readonly level0ExtentMeters: number;
  readonly levelScaleFactor: number;
  /** Texels per page edge. A level's map is `mapSize` texels, so it has `mapSize / pageTexels` pages per axis. */
  readonly pageTexels: number;
  /** `"mobile"` halves the per-level map size (cheaper pool); `"desktop"` uses the tier map size. */
  readonly poolProfile: VsmPoolProfile;
  /** Constant depth bias in light-space depth units. */
  readonly bias: number;
  /** Normal offset in shadow-map texels. */
  readonly normalBias: number;
  /** PCF radius in texels (0 = hard). */
  readonly pcfRadius: number;
  /** The author passed `pcfRadius`; otherwise the sun's own `shadow.softness` wins. */
  readonly pcfRadiusAuthored?: boolean;
  /** Darkness in [0, 1] added to the sun's own shadow strength; absent keeps the sun's strength. */
  readonly intensity?: number;
}

/** `effect: "shadow-atlas"` payload (`shadows.atlas`). Read by the local-shadow budget and the atlas planner. */
export interface AuraShadowAtlasSpec {
  readonly atlasSize: number;
  readonly minTileSize: number;
  readonly maxTileSize: number;
  readonly holdFrames: number;
  readonly hysteresisMargin: number;
  /** Receiver PCF radius in atlas texels. */
  readonly softPcfRadius: number;
  /** Most spot / point / rect lights that cast shadows at once. Lights over the renderer's slot cap are reported. */
  readonly maxLocalLights: number;
}

/** `effect: "ray-traced-shadows"` payload (`shadows.rayTraced`). Read into `source.shadow.prd02RayTraced`. */
export interface AuraRayTracedShadowsSpec {
  /** Sun angular radius in radians; above 0 the trace jitters rays inside the cone for a physical penumbra. */
  readonly sunAngularRadius: number;
  /** World-space ray origin offset along the surface normal, metres. */
  readonly normalBias: number;
  /** Longest traced ray, metres. */
  readonly maxRayDistance: number;
  /** Visibility strength in [0, 1]. */
  readonly intensity: number;
  /** Rays per mask pixel; `undefined` picks by tier (low/medium 1, high 2, ultra 4). */
  readonly samples?: number;
  /** Most triangles uploaded to the BVH; casters past it are traced in screen space instead (and reported). */
  readonly maxTriangles: number;
  /** `true` (default): the sun's shadow map is not rendered and the traced mask is its whole visibility. */
  readonly replaceShadowMap: boolean;
  /** Temporal blend weight of the new frame in (0, 1]; 1 disables accumulation. */
  readonly temporalAlpha: number;
}

/* ========================================================================== */
/* Public Option Contracts                                                    */
/* ========================================================================== */

export interface AuraVsmOptions extends VirtualShadowMapOptions {
  readonly name?: string;
  /**
   * Direction used by the CPU helpers (`snapOrigin`, `createController`) only. The rendered clipmap follows the scene's
   * shadow-casting directional light; a scene without one renders no sun shadow and reports `SHADOW_VSM_NO_SUN`.
   */
  readonly sunDirection?: AuraVec3;
  /**
   * Extra darkness in `[0, 1]` added to the sun's own `shadow.intensity`: the shadow strength is
   * `1 - (1 - sun) * (1 - intensity)`, so a small value never fades the sun's shadow. Omitted: the sun's own strength.
   */
  readonly intensity?: number;
  /** `false` keeps the node in the scene but renders the ordinary cascades. */
  readonly enabled?: boolean;
  /** @deprecated Has no effect: the shadow is resolved in forward lighting, not by a post pass. Reported as `option-ignored`. */
  readonly order?: AuraPostPassOrder;
}

export interface AuraShadowAtlasOptions extends ShadowAtlasBuddyOptions {
  readonly name?: string;
  /** Receiver PCF radius in atlas texels in `[0, 8]` (default `1.5`). */
  readonly softPcfRadius?: number;
  /**
   * Most local (spot, point, rect) shadow casters at once, in `[1, 1024]` (default `128`). The renderer packs up to its
   * slot cap (`MAX_LOCAL_SHADOW_LIGHTS`); requests above it keep their light but cast no shadow and are reported in
   * `app.lighting.diagnostics().droppedFeatures`.
   */
  readonly maxLocalLights?: number;
  /** Lights that lose their tile render lit (`1.0`), never black. Only `1.0` is accepted. */
  readonly failOpenVisibility?: 1.0;
}

export interface AuraRayTracedShadowsOptions extends RayTracedShadowOptions {
  readonly name?: string;
  /** Direction used by the CPU `createSystem()` helper only; the rendered trace follows the scene's shadow-casting sun. */
  readonly sunDirection?: AuraVec3;
  /** Ray-traced sun visibility strength in `[0, 1]` (default `1.0`). */
  readonly intensity?: number;
  /** Rays per mask pixel in `[1, 8]`; unset picks by quality tier. */
  readonly samples?: number;
  /**
   * Distinct traced triangles in `[1, 4194304]` (default `1048576`), summed over the bottom-level trees (an instanced
   * mesh counts once). Past it every static mesh is built at its proportional share (the BVH LOD, down to each mesh's
   * convex hull); no caster is dropped for the budget.
   */
  readonly maxTriangles?: number;
  /** Keep (`false`) or skip (`true`, default) the sun's shadow map; kept, the two visibilities multiply. */
  readonly replaceShadowMap?: boolean;
  readonly enabled?: boolean;
  /** @deprecated Has no effect: the visibility feeds forward lighting, not a post pass. Reported as `option-ignored`. */
  readonly order?: AuraPostPassOrder;
}

/* ========================================================================== */
/* Validation helpers                                                         */
/* ========================================================================== */

function normalizeSunDirection(dir: AuraVec3 | undefined, where: string): readonly [number, number, number] {
  const raw = dir ?? ([0.45, 0.78, 0.43] as const);
  if (!raw || raw.length !== 3 || !Number.isFinite(raw[0]) || !Number.isFinite(raw[1]) || !Number.isFinite(raw[2])) {
    throw new RangeError(`${where}.sunDirection must be a finite 3-element vector`);
  }
  const len = Math.hypot(raw[0], raw[1], raw[2]);
  if (!Number.isFinite(len) || len <= 1e-9) {
    throw new RangeError(`${where}.sunDirection must be non-zero`);
  }
  return [raw[0] / len, raw[1] / len, raw[2] / len];
}

/** Options `shadows.vsm` and `shadows.rayTraced` read; anything else is noted on the node. */
const VSM_OPTION_KEYS: readonly string[] = [
  "name", "sunDirection", "intensity", "enabled", "levels", "pagesPerAxis", "pageTexels", "level0ExtentMeters", "levelScaleFactor",
  "poolProfile", "sunAngleEpsilon", "bias", "normalBias", "pcfRadius"
];
const RAY_TRACED_OPTION_KEYS: readonly string[] = [
  "name", "sunDirection", "intensity", "samples", "maxTriangles", "replaceShadowMap", "enabled", "edgeThreshold", "edgeLow", "edgeHigh",
  "sunAngularRadius", "normalBias", "maxRayDistance", "svgfAlpha", "depthRejectThreshold", "normalRejectDot"
];

function assertScalarRange(value: number, min: number, max: number, label: string): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${label} must be in [${min}, ${max}], got ${value}`);
  }
}

/* ========================================================================== */
/* 1. shadows.vsm                                                             */
/* ========================================================================== */

const inertPostPasses = new WeakMap<object, AuraCustomPostPass>();
const inertPostPassWarned = new Set<string>();

/** An app written for 6.4.2 mounts `postPass` alone and would silently get no shadow: say once what to add instead. */
function warnInertPostPass(builder: string, code: string): void {
  if (inertPostPassWarned.has(code)) return;
  inertPostPassWarned.add(code);
  console.warn(`${code}: ${builder}().postPass only copies the frame. Add the builder itself: scene().add(${builder}(...)) or app.nodes.add(${builder}(...)).`);
}

export class AuraVsmShadowBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly config: NormalizedVirtualShadowMapOptions;
  readonly sunDirection: readonly [number, number, number];
  readonly intensity: number;
  readonly spec: AuraVirtualShadowMapsSpec;
  /** @deprecated The renderer packs its own uniforms from the node; this is the 6.4.2 pack of the same options. */
  readonly uniformPack: AuraVsmUniformPack;
  /** @deprecated The CPU reference shaders; the renderer uses its own programs and `postPass*` only copies the frame. */
  readonly shaders: {
    readonly markAllocWgsl: string;
    readonly receiverWgsl: string;
    readonly fallbackGlsl: string;
    readonly postPassWgsl: string;
    readonly postPassGlsl: string;
  };

  constructor(node: AuraEffectNode, config: NormalizedVirtualShadowMapOptions, sunDirection: readonly [number, number, number], intensity: number, spec: AuraVirtualShadowMapsSpec, postPass: AuraCustomPostPass) {
    super(node);
    this.config = config;
    this.sunDirection = sunDirection;
    this.intensity = intensity;
    this.spec = spec;
    this.uniformPack = buildVsmShadowUniforms(config, sunDirection, intensity);
    inertPostPasses.set(this, postPass);
    this.shaders = Object.freeze({
      markAllocWgsl: VSM_MARK_ALLOC_WGSL,
      receiverWgsl: VSM_RECEIVER_WGSL,
      fallbackGlsl: VSM_FALLBACK_GLSL,
      postPassWgsl: SHADOW_COPY_PASS_WGSL,
      postPassGlsl: SHADOW_COPY_PASS_GLSL
    });
  }

  /**
   * @deprecated The shadow is resolved in forward lighting: this pass copies the frame unchanged and is disabled. Add the
   * builder itself to the scene (or to a running app with `app.nodes.add`).
   */
  get postPass(): AuraCustomPostPass {
    if ((this.toJSON() as { readonly enabled?: boolean }).enabled !== false) warnInertPostPass("shadows.vsm", "SHADOW_VSM_POST_PASS_INERT");
    return inertPostPasses.get(this)!;
  }

  /** A CPU `VirtualShadowMapController` with this builder's options (page-table reference model for tools/tests). */
  createController(): VirtualShadowMapController {
    return new VirtualShadowMapController(this.config);
  }

  /** The Float64 sun-space snapped clipmap origin of a level (default L0) for `sunDirection`. */
  snapOrigin(cameraPosition: AuraVec3, level = 0): SnappedClipmapOrigin {
    if (!Number.isInteger(level) || level < 0 || level >= this.config.levels) {
      throw new RangeError(`shadows.vsm snapOrigin level must be in [0, ${this.config.levels - 1}], got ${level}`);
    }
    const extent = this.config.level0ExtentMeters * Math.pow(this.config.levelScaleFactor, level);
    return snapSunClipmapOrigin(cameraPosition, this.sunDirection, extent, this.config.pagesPerAxis, this.config.pageTexels);
  }
}

/**
 * Virtual shadow maps for the scene's shadow-casting sun.
 *
 * The renderer replaces the sun's distance-split cascades with a clipmap: level `l` is a square of
 * `level0ExtentMeters * levelScaleFactor^l` metres centred on the camera and snapped to whole pages in sun space (no
 * shimmer under camera motion). Each level is divided into `mapSize / pageTexels` pages per axis; a page is rendered
 * only when a visible receiver in that level's range projects into it, and a rendered page is kept on later frames
 * until a caster that overlaps it moves, the level scrolls past it or the sun turns. Every requested level (`levels`
 * 1..8, validated) is drawn and sampled on WebGL2 and WebGPU alike: up to four levels own one map each; five to eight
 * levels pack two per map (level `2k` in the left half, `2k + 1` in the right half of a map twice as wide), so the
 * generated WebGPU program still binds at most four sun shadow textures. Receiver taps clamp to their level's half.
 * A sun with a fixed `shadow.fit` box keeps that one map and gets page caching over it; a variance-filtered sun
 * (`shadow.filter: "vsm"`) keeps its moment maps, re-filtering only the redrawn pages.
 * `poolProfile: "mobile"` halves each level's map size.
 */
export function shadowsVsm(options: AuraVsmOptions = {}): AuraVsmShadowBuilder {
  const config = normalizeVirtualShadowMapOptions(options);
  const sunDirection = normalizeSunDirection(options.sunDirection, "shadows.vsm");
  const intensity = options.intensity ?? 1.0;
  assertScalarRange(intensity, 0, 1, "shadows.vsm.intensity");
  const spec: AuraVirtualShadowMapsSpec = {
    levels: config.levels,
    level0ExtentMeters: config.level0ExtentMeters,
    levelScaleFactor: config.levelScaleFactor,
    pageTexels: config.pageTexels,
    poolProfile: config.poolProfile,
    bias: config.bias,
    normalBias: config.normalBias,
    pcfRadius: config.pcfRadius,
    ...(options.pcfRadius !== undefined ? { pcfRadiusAuthored: true } : {}),
    ...(options.intensity !== undefined ? { intensity } : {})
  };
  const node = {
    kind: "effect",
    effect: "virtual-shadow-maps",
    name: options.name ?? `virtual shadow maps (${config.levels} levels, ${config.poolProfile})`,
    intensity,
    ...(options.enabled === false ? { enabled: false } : {}),
    virtualShadowMaps: spec,
    ...ignoredOptionsNote("shadows.vsm", options, VSM_OPTION_KEYS)
  } as unknown as AuraEffectNode;
  return new AuraVsmShadowBuilder(node, config, sunDirection, intensity, spec,
    shadowCopyPass(options.name ?? `vsm-shadows:${config.poolProfile}`, options.order));
}

/* ========================================================================== */
/* 2. shadows.atlas                                                           */
/* ========================================================================== */

export class AuraShadowAtlasBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly config: NormalizedShadowAtlasBuddyOptions;
  readonly softPcfRadius: number;
  readonly maxLocalLights: number;
  readonly failOpenVisibility: 1.0 = 1.0;
  readonly spec: AuraShadowAtlasSpec;
  /** @deprecated The renderer packs its own uniforms from the node; this is the 6.4.2 pack of the same options. */
  readonly uniformPack: AuraShadowAtlasUniformPack;
  /** @deprecated Standalone samplers of the fail-open contract; the renderer uses its own programs. */
  readonly shaders: {
    readonly failOpenWgsl: string;
    readonly failOpenGlsl: string;
  };

  constructor(node: AuraEffectNode, config: NormalizedShadowAtlasBuddyOptions, softPcfRadius: number, maxLocalLights: number, spec: AuraShadowAtlasSpec) {
    super(node);
    this.config = config;
    this.softPcfRadius = softPcfRadius;
    this.maxLocalLights = maxLocalLights;
    this.spec = spec;
    this.uniformPack = buildShadowAtlasUniforms(config, softPcfRadius, maxLocalLights);
    this.shaders = Object.freeze({
      failOpenWgsl: SHADOW_ATLAS_FAIL_OPEN_WGSL,
      failOpenGlsl: SHADOW_ATLAS_FAIL_OPEN_GLSL
    });
  }

  /** A CPU `ShadowAtlasBuddyAllocator` (quadtree split/merge, HOLD hysteresis, fail-open) with these options. */
  createAllocator(): ShadowAtlasBuddyAllocator {
    return new ShadowAtlasBuddyAllocator(this.config);
  }

  /** The fail-open contract: evicted or unallocated slots always return `1.0`. */
  sampleSlotVisibility(slot: ShadowAtlasSlot, sampleAtlasDepth?: () => number): number {
    if (!slot.allocated || slot.failOpen || slot.uvRect[2] <= 0) return 1.0;
    return sampleAtlasDepth ? sampleAtlasDepth() : 1.0;
  }
}

/**
 * Local-light shadow atlas: packs the shadows of many spot, point and rect lights into one atlas the forward pass
 * samples. The node sets how many local lights cast at once (`maxLocalLights`, replacing the quality tier's budget),
 * the atlas edge and the per-light tile size range; lights over the budget keep their light, cast no shadow and are
 * reported. See `compiler/shadows.ts` for the exact mapping.
 */
export function shadowsAtlas(options: AuraShadowAtlasOptions = {}): AuraShadowAtlasBuilder {
  const config = normalizeShadowAtlasBuddyOptions(options);
  const softPcfRadius = options.softPcfRadius ?? 1.5;
  const maxLocalLights = options.maxLocalLights ?? 128;
  assertScalarRange(softPcfRadius, 0, 8, "shadows.atlas.softPcfRadius");
  if (!Number.isInteger(maxLocalLights) || maxLocalLights < 1 || maxLocalLights > 1024) {
    throw new RangeError(`shadows.atlas.maxLocalLights must be an integer in [1, 1024], got ${maxLocalLights}`);
  }
  if (options.failOpenVisibility !== undefined && options.failOpenVisibility !== 1.0) {
    throw new RangeError("shadows.atlas.failOpenVisibility must be 1.0 (evicted lights must fail open to lit)");
  }
  const spec: AuraShadowAtlasSpec = {
    atlasSize: config.atlasSize,
    minTileSize: config.minTileSize,
    maxTileSize: config.maxTileSize,
    holdFrames: config.holdFrames,
    hysteresisMargin: config.hysteresisMargin,
    softPcfRadius,
    maxLocalLights
  };
  const node = {
    kind: "effect",
    effect: "shadow-atlas",
    name: options.name ?? `local shadow atlas (${config.atlasSize}², <=${maxLocalLights} lights)`,
    shadowAtlas: spec
  } as unknown as AuraEffectNode;
  return new AuraShadowAtlasBuilder(node, config, softPcfRadius, maxLocalLights, spec);
}

/* ========================================================================== */
/* 3. shadows.rayTraced                                                       */
/* ========================================================================== */

export class AuraRayTracedShadowBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly config: NormalizedRayTracedShadowOptions;
  readonly sunDirection: readonly [number, number, number];
  readonly intensity: number;
  readonly spec: AuraRayTracedShadowsSpec;
  /** @deprecated The renderer packs its own uniforms from the node; this is the 6.4.2 pack of the same options. */
  readonly uniformPack: AuraRayTracedShadowUniformPack;
  /** @deprecated The CPU reference shaders; the renderer uses its own programs and `postPass*` only copies the frame. */
  readonly shaders: {
    readonly edgeDetectWgsl: string;
    readonly traceWgsl: string;
    readonly anyHitGlsl: string;
    readonly postPassWgsl: string;
    readonly postPassGlsl: string;
  };

  constructor(node: AuraEffectNode, config: NormalizedRayTracedShadowOptions, sunDirection: readonly [number, number, number], intensity: number, spec: AuraRayTracedShadowsSpec, postPass: AuraCustomPostPass) {
    super(node);
    this.config = config;
    this.sunDirection = sunDirection;
    this.intensity = intensity;
    this.spec = spec;
    this.uniformPack = buildRayTracedShadowUniforms(config, sunDirection, intensity);
    inertPostPasses.set(this, postPass);
    this.shaders = Object.freeze({
      edgeDetectWgsl: RT_SHADOW_EDGE_DETECT_WGSL,
      traceWgsl: RT_SHADOW_TRACE_WGSL,
      anyHitGlsl: RT_SHADOW_ANYHIT_GLSL,
      postPassWgsl: SHADOW_COPY_PASS_WGSL,
      postPassGlsl: SHADOW_COPY_PASS_GLSL
    });
  }

  /**
   * @deprecated The shadow is resolved in forward lighting: this pass copies the frame unchanged and is disabled. Add the
   * builder itself to the scene (or to a running app with `app.nodes.add`).
   */
  get postPass(): AuraCustomPostPass {
    if ((this.toJSON() as { readonly enabled?: boolean }).enabled !== false) warnInertPostPass("shadows.rayTraced", "RAY_TRACED_SHADOWS_POST_PASS_INERT");
    return inertPostPasses.get(this)!;
  }

  /** A CPU `RayTracedShadowSystem` (two-level SAH BVH, any-hit rays, edge mask, SVGF) for tools and tests. */
  createSystem(): RayTracedShadowSystem {
    return new RayTracedShadowSystem(this.config);
  }
}

/**
 * Ray-traced sun shadows. Each frame a half-resolution pass reconstructs every visible surface from camera depth and
 * traces `samples` rays toward the scene's shadow-casting sun (jittered inside `sunAngularRadius` for a penumbra)
 * against a two-level BVH of the casters' triangles (one bottom-level tree per geometry, every render item and every
 * `instanceTransforms` copy an instance of it, a top-level tree over the instances rebuilt only when a caster moves).
 * The BVH lives in float data textures, so WebGL2 and WebGPU run the same trace.
 *
 * - Skinned and morphed casters are skinned / morphed on the CPU into their tree (all deformed casters and point /
 *   sprite / line casters together within 65 536 triangles) and refitted whenever the pose changes.
 * - Borrowed WebGL vertex streams (the only GPU-only vertex data; WebGPU geometry always keeps its CPU bytes) are read
 *   back synchronously every traced frame, so the traced geometry is exact from the first frame.
 * - Points, sprites and lines cast sun-facing quads of their on-screen size (points and sprites need `castShadow`).
 * - Alpha-tested and alpha-hashed casters cut their traced shadow exactly as the forward pass cuts the surface: base
 *   alpha, per-instance and per-vertex colour alpha, the base-colour map (with its UV transform, wrap and environment
 *   mapping, using the shadow ray as the view ray) and billboard masks; round points and dashed lines keep their shape.
 *   Maps are drawn into an alpha atlas on the GPU, so image, video and compressed maps work.
 * - Meshes over `maxTriangles` are traced at a BVH LOD (vertex clustering down to the mesh's convex hull);
 *   `diagnostics().contactShadows.rayTraced.lod` counts them.
 *
 * Casters the screen-space march covers instead are reported once as `RAY_TRACED_SHADOWS_PARTIAL`; each reason is a
 * case with nothing to intersect or a device texture limit (`RayTracedExclusion`). The visibility feeds the sun's direct
 * light in forward shading; with `replaceShadowMap` (default) the sun's shadow map is not rendered. Low tier keeps the effect at
 * one ray per pixel. The edge-mask and SVGF options configure the CPU `createSystem()` helper; the GPU pass accumulates
 * temporally with `svgfAlpha`.
 */
export function shadowsRayTraced(options: AuraRayTracedShadowsOptions = {}): AuraRayTracedShadowBuilder {
  const config = normalizeRayTracedShadowOptions(options);
  const sunDirection = normalizeSunDirection(options.sunDirection, "shadows.rayTraced");
  const intensity = options.intensity ?? 1.0;
  assertScalarRange(intensity, 0, 1, "shadows.rayTraced.intensity");
  if (options.samples !== undefined && (!Number.isInteger(options.samples) || options.samples < 1 || options.samples > 8)) {
    throw new RangeError(`shadows.rayTraced.samples must be an integer in [1, 8], got ${options.samples}`);
  }
  const maxTriangles = options.maxTriangles ?? 1_048_576;
  if (!Number.isInteger(maxTriangles) || maxTriangles < 1 || maxTriangles > 4_194_304) {
    throw new RangeError(`shadows.rayTraced.maxTriangles must be an integer in [1, 4194304], got ${maxTriangles}`);
  }
  const spec: AuraRayTracedShadowsSpec = {
    sunAngularRadius: config.sunAngularRadius,
    normalBias: config.normalBias,
    maxRayDistance: config.maxRayDistance,
    intensity,
    ...(options.samples !== undefined ? { samples: options.samples } : {}),
    maxTriangles,
    replaceShadowMap: options.replaceShadowMap !== false,
    temporalAlpha: config.svgfAlpha
  };
  const node = {
    kind: "effect",
    effect: "ray-traced-shadows",
    name: options.name ?? "ray-traced sun shadows",
    intensity,
    ...(options.enabled === false ? { enabled: false } : {}),
    rayTracedShadows: spec,
    ...ignoredOptionsNote("shadows.rayTraced", options, RAY_TRACED_OPTION_KEYS)
  } as unknown as AuraEffectNode;
  return new AuraRayTracedShadowBuilder(node, config, sunDirection, intensity, spec,
    shadowCopyPass(options.name ?? "rt-shadows:edge-sparse", options.order));
}

/** Namespace map spread onto `shadows` (`shadows.vsm`, `shadows.atlas`, `shadows.rayTraced`). */
export const virtualShadowBuilders = Object.freeze({
  vsm: shadowsVsm,
  atlas: shadowsAtlas,
  rayTraced: shadowsRayTraced
});
