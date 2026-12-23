/**
 * Aura3D 6.3.0 Persistent Ground Trails & Surface Deformation Agent API:
 *   - `worldPaintSurface({ width?, depth?, resolution?, drySeconds?, meniscusLip?, ripples?, palette? })`
 *   - `worldGroundTrail({ mode: "snow" | "sand" | "mud", span?, resolution?, windInfill?, sparkle? })`
 *   - `effectsTireTrails({ maxSegments?, width?, surfaces?, fadeSeconds? })`
 *
 * All three builders are pure/side-effect-free on import (0 B minimal WebGL2 cube startup impact)
 * and back paired WebGL2 (GLSL 300 es) + WebGPU (WGSL) custom material specs.
 */

import { reportedHandle } from "./recordCalls.js";
import type { AuraColor, AuraCustomMaterialSpec, AuraTextureRef } from "../nodes/types.js";
import { parseAuraColor } from "../color.js";
import { texture } from "../nodes/texture.js";
import type { AuraWorldNodeBase } from "./types.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";
import {
  DEFAULT_PAINT_PALETTE,
  MAX_PAINT_RIPPLES,
  TIRE_SURFACE_STYLES,
  PaintSurfaceField,
  DeformableGroundField,
  TireTrailRibbonBuffer,
  createPaintSurfaceShaderSpec,
  createDeformableGroundShaderSpec,
  createTireTrailShaderSpec,
  type DeformableGroundMode,
  type DeformableGroundSample,
  type PaintRipplePack,
  type PaintSurfaceSample,
  type TireEmissionDescriptor,
  type TireSurfaceStyle,
  type TireTrailGeometryBuffers,
  type TireTrailSample,
  type TireTrailSurface,
  type TrailRgb
} from "@aura3d/rendering/world";

export {
  DEFAULT_PAINT_PALETTE,
  MAX_PAINT_RIPPLES,
  TIRE_SURFACE_STYLES,
  PaintSurfaceField,
  DeformableGroundField,
  TireTrailRibbonBuffer,
  createPaintSurfaceShaderSpec,
  createDeformableGroundShaderSpec,
  createTireTrailShaderSpec,
  type DeformableGroundMode,
  type DeformableGroundSample,
  type PaintRipplePack,
  type PaintSurfaceSample,
  type TireEmissionDescriptor,
  type TireSurfaceStyle,
  type TireTrailGeometryBuffers,
  type TireTrailSample,
  type TireTrailSurface,
  type TrailRgb
};

// ============================================================================
// Helpers
// ============================================================================

type TrailColorInput = AuraColor | TrailRgb;

function resolveLinearRgb(input: TrailColorInput, where: string): TrailRgb {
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
// 1. worldPaintSurface
// ============================================================================

export interface AuraPaintSurfaceOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly width?: number;
  readonly depth?: number;
  readonly originX?: number;
  readonly originZ?: number;
  readonly resolution?: number | readonly [number, number];
  readonly drySeconds?: number;
  readonly meniscusLip?: number;
  readonly ripples?: boolean;
  readonly rippleDurationSeconds?: number;
  readonly wallDripStrength?: number;
  readonly palette?: readonly TrailColorInput[];
  /**
   * Runtime nodes that paint the surface as they move (mounted surface only): each frame a splat of `radius`
   * (default 0.6 m) in `team`'s colour is stamped under the node once it has moved `radius / 2` since its last splat,
   * while it is within `maxHeight` (default 1.5 m) of the surface. Projectiles and players use `.handle.splat(...)`.
   */
  readonly splatBy?: readonly AuraPaintSplatter[];
}

/** A runtime node that paints `world.paintSurface` as it moves (`splatBy`). */
export interface AuraPaintSplatter {
  /** Runtime node id (`.runtime({ id })`). */
  readonly node: string;
  /** Palette team id (1-based). */
  readonly team: number;
  readonly radius?: number;
  readonly maxHeight?: number;
}

export interface AuraPaintSurfaceNode extends AuraWorldNodeBase {
  readonly kind: "paintSurface";
  readonly id: string;
  readonly options: AuraPaintSurfaceOptions;
}

export interface AuraPaintSurfaceShaderOptions {
  readonly baseColor?: TrailColorInput;
  readonly sunDir?: readonly [number, number, number];
  readonly sunColor?: TrailColorInput;
  readonly skyColor?: TrailColorInput;
}

export interface AuraPaintSurfaceHandle {
  readonly id: string;
  readonly field: PaintSurfaceField;
  readonly atlasTexture: AuraTextureRef;
  readonly paletteTexture: AuraTextureRef;
  readonly rippleTexture: AuraTextureRef;
  splat(x: number, z: number, radius: number, teamId: number, nowSeconds?: number): boolean;
  addRipple(x: number, z: number, radius?: number, teamId?: number, nowSeconds?: number, strength?: number): void;
  step(dt: number, nowSeconds?: number): void;
  sampleTeamAt(x: number, z: number): number;
  sampleAt(x: number, z: number): PaintSurfaceSample;
  coverageFraction(teamId?: number): number;
  flush(): boolean;
  clear(): void;
  shaderSpec(options?: AuraPaintSurfaceShaderOptions): AuraCustomMaterialSpec;
}

export interface PaintSurfaceRecord {
  readonly node: AuraPaintSurfaceNode;
  readonly options: AuraPaintSurfaceOptions;
  readonly field: PaintSurfaceField;
  readonly handle: AuraPaintSurfaceHandle;
}

export type AuraPaintSurfaceBuilder = AuraWorldNodeBuilder<AuraPaintSurfaceNode> & {
  readonly handle: AuraPaintSurfaceHandle;
};

const paintSurfaceRecords = new Map<string, PaintSurfaceRecord>();
let paintSurfaceSeq = 0;

export function paintSurfaceRecordFor(id: string): PaintSurfaceRecord | null {
  return paintSurfaceRecords.get(id) ?? null;
}

/**
 * Builder for a persistent wet-paint turf surface (splat silhouettes with cubic B-spline edges, a raised wet-meniscus
 * lip, 24 expanding impact ripples, wall drips and wetness-driven specular drying; `blendi/inkwave`, MIT).
 *
 * `scene().add(world.paintSurface(...))` mounts a `width × depth` surface centred on `originX/originZ` at the node's
 * height, on WebGL2 and WebGPU. Every frame the mounted surface stamps the `splatBy` runtime nodes, advances drying and
 * ripples (`handle.step`), and re-uploads the paint atlas and ripple textures when they changed, so `.handle.splat(...)`
 * and `.handle.addRipple(...)` calls from gameplay appear on the next frame. `.handle.coverageFraction(team)` scores turf.
 *
 * @example
 * const turf = world.paintSurface({ width: 30, depth: 30, splatBy: [{ node: "player", team: 1 }] });
 * scene().add(turf);
 * turf.handle.splat(2, -3, 1.2, 2); // team 2 paint ball
 */
export function worldPaintSurface(options: AuraPaintSurfaceOptions = {}): AuraPaintSurfaceBuilder {
  const palette = options.palette?.map((c, idx) => resolveLinearRgb(c, `worldPaintSurface.palette[${idx}]`));
  const field = new PaintSurfaceField({
    ...(options.width !== undefined ? { width: options.width } : {}),
    ...(options.depth !== undefined ? { depth: options.depth } : {}),
    ...(options.originX !== undefined ? { originX: options.originX } : {}),
    ...(options.originZ !== undefined ? { originZ: options.originZ } : {}),
    ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
    ...(options.drySeconds !== undefined ? { drySeconds: options.drySeconds } : {}),
    ...(options.meniscusLip !== undefined ? { meniscusLip: options.meniscusLip } : {}),
    ...(options.ripples !== undefined ? { ripples: options.ripples } : {}),
    ...(options.rippleDurationSeconds !== undefined ? { rippleDurationSeconds: options.rippleDurationSeconds } : {}),
    ...(options.wallDripStrength !== undefined ? { wallDripStrength: options.wallDripStrength } : {}),
    ...(palette && palette.length > 0 ? { palette } : {})
  });

  const id = options.id ?? `paint-surface-${++paintSurfaceSeq}`;
  const node: AuraPaintSurfaceNode = {
    kind: "paintSurface",
    id,
    name: options.name ?? id,
    options
  };

  let atlasTex: AuraTextureRef | undefined;
  let paletteTex: AuraTextureRef | undefined;
  let rippleTex: AuraTextureRef | undefined;

  const ensureAtlasTex = (): AuraTextureRef =>
    (atlasTex ??= createLinearDataTexture(field.pixels, field.resolutionX, field.resolutionZ, "clamp", "linear"));
  const ensurePaletteTex = (): AuraTextureRef =>
    (paletteTex ??= createLinearDataTexture(field.palettePixels, 256, 1, "clamp", "nearest"));
  const ensureRippleTex = (): AuraTextureRef =>
    (rippleTex ??= createLinearDataTexture(field.ripplePixels, MAX_PAINT_RIPPLES, 1, "clamp", "nearest"));

  const handle: AuraPaintSurfaceHandle = {
    id,
    field,
    get atlasTexture() { return ensureAtlasTex(); },
    get paletteTexture() { return ensurePaletteTex(); },
    get rippleTexture() { return ensureRippleTex(); },
    splat: (x, z, radius, teamId, nowSeconds) => field.splat(x, z, radius, teamId, nowSeconds),
    addRipple: (x, z, radius, teamId, nowSeconds, strength) => field.addRipple(x, z, radius, teamId, nowSeconds, strength),
    step: (dt, nowSeconds) => field.step(dt, nowSeconds),
    sampleTeamAt: (x, z) => field.sampleTeamAt(x, z),
    sampleAt: (x, z) => field.sampleAt(x, z),
    coverageFraction: (teamId) => field.coverageFraction(teamId),
    flush() {
      let updated = false;
      if (field.consumeDirty() && atlasTex) {
        atlasTex.needsUpdate = true;
        updated = true;
      }
      if (field.consumeRipplesDirty() && rippleTex) {
        rippleTex.needsUpdate = true;
        updated = true;
      }
      return updated;
    },
    clear() {
      field.clear();
      if (atlasTex) atlasTex.needsUpdate = true;
      if (rippleTex) rippleTex.needsUpdate = true;
    },
    shaderSpec(shaderOptions = {}) {
      return createPaintSurfaceShaderSpec({
        paintAtlas: ensureAtlasTex(),
        paletteMap: ensurePaletteTex(),
        rippleMap: ensureRippleTex(),
        field,
        ...(shaderOptions.baseColor !== undefined ? { baseColor: resolveLinearRgb(shaderOptions.baseColor, "worldPaintSurface.baseColor") } : {}),
        ...(shaderOptions.sunDir !== undefined ? { sunDir: shaderOptions.sunDir } : {}),
        ...(shaderOptions.sunColor !== undefined ? { sunColor: resolveLinearRgb(shaderOptions.sunColor, "worldPaintSurface.sunColor") } : {}),
        ...(shaderOptions.skyColor !== undefined ? { skyColor: resolveLinearRgb(shaderOptions.skyColor, "worldPaintSurface.skyColor") } : {})
      }) as unknown as AuraCustomMaterialSpec;
    }
  };

  reportedHandle(id, handle, ["splat", "addRipple", "clear"]);
  paintSurfaceRecords.set(id, { node, options, field, handle });

  const builder = new AuraWorldNodeBuilder<AuraPaintSurfaceNode>({ ...node }) as AuraPaintSurfaceBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

// ============================================================================
// 2. worldGroundTrail
// ============================================================================

export interface AuraGroundTrailOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly mode: DeformableGroundMode;
  readonly span?: number;
  readonly resolution?: number;
  readonly windInfill?: number;
  readonly sparkle?: number;
  readonly maxDepth?: number;
  readonly bermHeight?: number;
  readonly windDirectionDeg?: number;
  /** Runtime nodes that leave footprints (mounted trail only): a footprint every stride, oriented along their motion. */
  readonly trampleBy?: readonly string[];
  /** Footprint radius in metres (default 0.16). */
  readonly footprintRadius?: number;
  /** Runtime nodes (wheels, sleds) that carve continuous ruts from their previous to their current position. */
  readonly rutsBy?: readonly string[];
  /** Rut width in metres (default 0.3). */
  readonly rutWidth?: number;
  /** Runtime node the trail field and its surface follow (toroidal recentring, no copy); default: fixed at the node. */
  readonly follow?: string;
  /** Surface mesh grid segments per side (default 160; displacement detail of the mounted surface). */
  readonly meshSegments?: number;
}

export interface AuraGroundTrailNode extends AuraWorldNodeBase {
  readonly kind: "groundTrail";
  readonly id: string;
  readonly options: AuraGroundTrailOptions;
}

export interface AuraGroundTrailShaderOptions {
  readonly sunDir?: readonly [number, number, number];
  readonly sunColor?: TrailColorInput;
  readonly skyColor?: TrailColorInput;
}

export interface AuraGroundTrailHandle {
  readonly id: string;
  readonly mode: DeformableGroundMode;
  readonly field: DeformableGroundField;
  readonly trailTexture: AuraTextureRef;
  stampFootprint(x: number, z: number, radius: number, depth?: number, headingRad?: number): void;
  stampTireRut(x0: number, z0: number, x1: number, z1: number, width: number, depth?: number): void;
  recenter(focusX: number, focusZ: number): void;
  step(dt: number): void;
  sampleAt(x: number, z: number): DeformableGroundSample;
  flush(): boolean;
  clear(): void;
  shaderSpec(options?: AuraGroundTrailShaderOptions): AuraCustomMaterialSpec;
}

export interface GroundTrailRecord {
  readonly node: AuraGroundTrailNode;
  readonly options: AuraGroundTrailOptions;
  readonly field: DeformableGroundField;
  readonly handle: AuraGroundTrailHandle;
}

export type AuraGroundTrailBuilder = AuraWorldNodeBuilder<AuraGroundTrailNode> & {
  readonly handle: AuraGroundTrailHandle;
};

const groundTrailRecords = new Map<string, GroundTrailRecord>();
let groundTrailSeq = 0;

export function groundTrailRecordFor(id: string): GroundTrailRecord | null {
  return groundTrailRecords.get(id) ?? null;
}

/**
 * Builder for deformable snow, sand or mud ground with persistent tracks (toroidal `uv = fract(worldXZ / span)`
 * addressing with zero-copy recentring, displaced shoulder berms, slump and wind infill; `Noniv/snowflow_demo`, MIT).
 *
 * `scene().add(world.groundTrail(...))` mounts a `span × span` displaced surface at the node position on WebGL2 and
 * WebGPU, shaded per mode (snow sparkle, sand dunes, mud glaze). Every frame the mounted trail stamps footprints for the
 * `trampleBy` runtime nodes and ruts for `rutsBy`, advances infill (`handle.step`), and re-uploads the trail texture when
 * it changed; with `follow` the field and surface recentre on that node. `.handle.stampFootprint(...)` and
 * `.handle.stampTireRut(...)` calls appear on the next frame.
 *
 * @example
 * scene().add(world.groundTrail({ mode: "snow", span: 40, trampleBy: ["hero"], rutsBy: ["sled"] }));
 */
export function worldGroundTrail(options: AuraGroundTrailOptions): AuraGroundTrailBuilder {
  if (!options || (options.mode !== "snow" && options.mode !== "sand" && options.mode !== "mud")) {
    throw new RangeError(`worldGroundTrail: mode must be "snow", "sand", or "mud"`);
  }
  const field = new DeformableGroundField({
    mode: options.mode,
    ...(options.span !== undefined ? { span: options.span } : {}),
    ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
    ...(options.windInfill !== undefined ? { windInfill: options.windInfill } : {}),
    ...(options.sparkle !== undefined ? { sparkle: options.sparkle } : {}),
    ...(options.maxDepth !== undefined ? { maxDepth: options.maxDepth } : {}),
    ...(options.bermHeight !== undefined ? { bermHeight: options.bermHeight } : {}),
    ...(options.windDirectionDeg !== undefined ? { windDirectionDeg: options.windDirectionDeg } : {})
  });

  const id = options.id ?? `ground-trail-${++groundTrailSeq}`;
  const node: AuraGroundTrailNode = {
    kind: "groundTrail",
    id,
    name: options.name ?? id,
    options
  };

  let trailTex: AuraTextureRef | undefined;
  const ensureTrailTex = (): AuraTextureRef =>
    (trailTex ??= createLinearDataTexture(field.pixels, field.resolution, field.resolution, "repeat", "linear"));

  const handle: AuraGroundTrailHandle = {
    id,
    mode: field.mode,
    field,
    get trailTexture() { return ensureTrailTex(); },
    stampFootprint: (x, z, radius, depth, headingRad) => field.stampFootprint(x, z, radius, depth, headingRad),
    stampTireRut: (x0, z0, x1, z1, width, depth) => field.stampTireRut(x0, z0, x1, z1, width, depth),
    recenter: (focusX, focusZ) => field.recenter(focusX, focusZ),
    step: (dt) => field.step(dt),
    sampleAt: (x, z) => field.sampleAt(x, z),
    flush() {
      if (field.consumeDirty() && trailTex) {
        trailTex.needsUpdate = true;
        return true;
      }
      return false;
    },
    clear() {
      field.clear();
      if (trailTex) trailTex.needsUpdate = true;
    },
    shaderSpec(shaderOptions = {}) {
      return createDeformableGroundShaderSpec({
        trailMap: ensureTrailTex(),
        field,
        ...(shaderOptions.sunDir !== undefined ? { sunDir: shaderOptions.sunDir } : {}),
        ...(shaderOptions.sunColor !== undefined ? { sunColor: resolveLinearRgb(shaderOptions.sunColor, "worldGroundTrail.sunColor") } : {}),
        ...(shaderOptions.skyColor !== undefined ? { skyColor: resolveLinearRgb(shaderOptions.skyColor, "worldGroundTrail.skyColor") } : {})
      }) as unknown as AuraCustomMaterialSpec;
    }
  };

  reportedHandle(id, handle, ["stampFootprint", "stampTireRut", "recenter", "clear"]);
  groundTrailRecords.set(id, { node, options, field, handle });

  const builder = new AuraWorldNodeBuilder<AuraGroundTrailNode>({ ...node }) as AuraGroundTrailBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

// ============================================================================
// 3. effectsTireTrails
// ============================================================================

export interface AuraTireTrailsOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly maxSegments?: number;
  readonly width?: number;
  readonly surfaces?: Partial<Record<TireTrailSurface, Partial<TireSurfaceStyle>>>;
  readonly fadeSeconds?: number;
  readonly liftY?: number;
  readonly minSegmentLength?: number;
  readonly maxSegmentLength?: number;
  /** Runtime wheel nodes that lay marks as they move (mounted trails only). */
  readonly wheels?: readonly AuraTireTrailWheel[];
}

/** A runtime node whose ground contact lays tire marks (`effects.tireTrails({ wheels })`). */
export interface AuraTireTrailWheel {
  /** Runtime node id (`.runtime({ id })`); its world position is the contact point. */
  readonly node: string;
  readonly surface?: TireTrailSurface;
  /** Contact width in metres (default: the trail `width`). */
  readonly width?: number;
  /**
   * Slip in [0, 1+] (mark opacity and emission). Default: measured each frame as the sideways share of the node's
   * velocity relative to its facing (+Z), so marks appear when it drifts or skids.
   */
  readonly slip?: number;
  /** Contact height above the tire-trails node's world Y above which no mark is laid (default 0.6 m; airborne wheels leave none). */
  readonly maxHeight?: number;
}

export interface AuraTireTrailsNode extends AuraWorldNodeBase {
  readonly kind: "tireTrails";
  readonly id: string;
  readonly options: AuraTireTrailsOptions;
}

export interface AuraTireTrailsShaderOptions {
  readonly treadContrast?: number;
  readonly opacity?: number;
  readonly sunDir?: readonly [number, number, number];
}

export interface AuraTireTrailsHandle {
  readonly id: string;
  readonly buffer: TireTrailRibbonBuffer;
  addSample(sample: TireTrailSample): TireEmissionDescriptor | null;
  beginTrack(trackId?: string): void;
  breakTrack(trackId?: string): void;
  emitDescriptorFor(
    surface: TireTrailSurface,
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    slip: number,
    speed: number
  ): TireEmissionDescriptor;
  step(dt: number): void;
  clear(): void;
  geometryBuffers(): TireTrailGeometryBuffers;
  shaderSpec(options?: AuraTireTrailsShaderOptions): AuraCustomMaterialSpec;
}

export interface TireTrailsRecord {
  readonly node: AuraTireTrailsNode;
  readonly options: AuraTireTrailsOptions;
  readonly buffer: TireTrailRibbonBuffer;
  readonly handle: AuraTireTrailsHandle;
}

export type AuraTireTrailsBuilder = AuraWorldNodeBuilder<AuraTireTrailsNode> & {
  readonly handle: AuraTireTrailsHandle;
};

const tireTrailsRecords = new Map<string, TireTrailsRecord>();
let tireTrailsSeq = 0;

export function tireTrailsRecordFor(id: string): TireTrailsRecord | null {
  return tireTrailsRecords.get(id) ?? null;
}

/**
 * Builder for ring-buffer tire skidmarks and drift ribbons keyed by surface (`"tarmac" | "gravel" | "grass" | "sand" |
 * "snow"`) with an age fade and surface-keyed dust, smoke and mud emission descriptors (`patch/car`, MIT).
 *
 * `scene().add(effects.tireTrails(...))` mounts the ribbon on WebGL2 and WebGPU (one transparent draw of the ring
 * buffer, world space). Every frame the mounted trails sample the `wheels` runtime nodes (one track each), age the
 * marks (`handle.step`) and re-upload the ribbon vertices when they changed; `.handle.addSample(...)` from a vehicle
 * controller works the same way.
 *
 * @example
 * scene().add(effects.tireTrails({ wheels: [{ node: "wheel-rl", surface: "tarmac" }, { node: "wheel-rr", surface: "tarmac" }] }));
 */
export function effectsTireTrails(options: AuraTireTrailsOptions = {}): AuraTireTrailsBuilder {
  const buffer = new TireTrailRibbonBuffer({
    ...(options.maxSegments !== undefined ? { maxSegments: options.maxSegments } : {}),
    ...(options.width !== undefined ? { width: options.width } : {}),
    ...(options.surfaces !== undefined ? { surfaces: options.surfaces } : {}),
    ...(options.fadeSeconds !== undefined ? { fadeSeconds: options.fadeSeconds } : {}),
    ...(options.liftY !== undefined ? { liftY: options.liftY } : {}),
    ...(options.minSegmentLength !== undefined ? { minSegmentLength: options.minSegmentLength } : {}),
    ...(options.maxSegmentLength !== undefined ? { maxSegmentLength: options.maxSegmentLength } : {})
  });

  const id = options.id ?? `tire-trails-${++tireTrailsSeq}`;
  const node: AuraTireTrailsNode = {
    kind: "tireTrails",
    id,
    name: options.name ?? id,
    options
  };

  const handle: AuraTireTrailsHandle = {
    id,
    buffer,
    addSample: (sample) => buffer.addSample(sample),
    beginTrack: (trackId) => buffer.beginTrack(trackId),
    breakTrack: (trackId) => buffer.breakTrack(trackId),
    emitDescriptorFor: (surface, x, y, z, dirX, dirZ, slip, speed) =>
      buffer.emitDescriptorFor(surface, x, y, z, dirX, dirZ, slip, speed),
    step: (dt) => buffer.step(dt),
    clear: () => buffer.clear(),
    geometryBuffers: () => buffer.getGeometryBuffers(),
    shaderSpec: (shaderOptions = {}) => createTireTrailShaderSpec(shaderOptions) as unknown as AuraCustomMaterialSpec
  };

  reportedHandle(id, handle, ["addSample", "beginTrack", "breakTrack", "clear"]);
  tireTrailsRecords.set(id, { node, options, buffer, handle });

  const builder = new AuraWorldNodeBuilder<AuraTireTrailsNode>({ ...node }) as AuraTireTrailsBuilder;
  Object.defineProperty(builder, "handle", { value: handle, enumerable: true });
  return builder;
}

/** Clears internal builder registries (used on scene reset / unit test isolation). */
export function clearTrailRecords(): void {
  paintSurfaceRecords.clear();
  groundTrailRecords.clear();
  tireTrailsRecords.clear();
}
