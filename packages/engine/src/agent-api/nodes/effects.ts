// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { OutlineStyle } from "@aura3d/rendering";
import { outlineStyleOf } from "./outlineTargets.js";
import { reflectionFields, type MirrorReflectionOptions } from "../ssrSelection.js";
import type { AuraAssetRef, AuraEffectNode, AuraTextureRef, AuraVec3 } from "../nodes/types.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import type { BloomBuilderOptions } from "./effects.post.js";
import { effects } from "../nodes/effects.composite.js";
import type { AuraBlendMode } from "@aura3d/rendering/contracts";

/** Pure flipbook-grid validation matching `@aura3d/rendering` `resolveFlipbookUv` (avoids pulling the rendering barrel into scene builders). */
function resolveFlipbookUvPure(frame: number, columns: number, rows: number): void {
  if (!Number.isInteger(frame) || frame < 0) throw new RangeError("Flipbook frame must be a non-negative integer.");
  if (!Number.isInteger(columns) || columns <= 0) throw new RangeError("Flipbook columns must be a positive integer.");
  if (!Number.isInteger(rows) || rows <= 0) throw new RangeError("Flipbook rows must be a positive integer.");
  const cellCount = columns * rows;
  if (frame >= cellCount) throw new RangeError(`Flipbook frame ${frame} exceeds sheet capacity ${cellCount}.`);
}

/** Pure beam-strip validation matching `@aura3d/rendering` `createBeamDescriptor` (avoids pulling the rendering barrel into scene builders). */
function createBeamDescriptorPure(options: {
  readonly from: readonly [number, number, number];
  readonly to: readonly [number, number, number];
  readonly widthWorld?: number;
  readonly segmentCount?: number;
}): { readonly from: readonly [number, number, number]; readonly to: readonly [number, number, number]; readonly widthWorld: number; readonly segmentCount: number } {
  for (const [label, p] of [["from", options.from], ["to", options.to]] as const) {
    if (p.length !== 3 || p.some((c) => !Number.isFinite(c))) {
      throw new RangeError(`Beam ${label} must contain three finite values.`);
    }
  }
  const widthWorld = options.widthWorld ?? 0.15;
  const segmentCount = options.segmentCount ?? 8;
  if (!Number.isFinite(widthWorld) || widthWorld <= 0) throw new RangeError("Beam widthWorld must be finite and positive.");
  if (!Number.isInteger(segmentCount) || segmentCount < 1 || segmentCount > 64) {
    throw new RangeError("Beam segmentCount must be an integer in [1, 64].");
  }
  const length = Math.hypot(
    options.to[0]! - options.from[0]!,
    options.to[1]! - options.from[1]!,
    options.to[2]! - options.from[2]!
  );
  if (length <= 1e-9) throw new RangeError("Beam endpoints must not coincide.");
  return { from: options.from, to: options.to, widthWorld, segmentCount };
}
import type { AuraLegacyParticleFields, AuraParticleEmitterOptions } from "../../contracts/effects.js";
import type { AuraHeightFogSpec, AuraVolumetricFogNoise } from "../../contracts/atmosphere.js";
import { PARTICLE_DEFAULT_ALPHA_OVER_LIFE, PARTICLE_DEFAULT_SIZE_OVER_LIFE } from "./particleDefaults.js";
import { lazyNamespace } from "../lazyNamespace.js";
import { assertWeatherTransformFields } from "../../production-runtime/effects/WeatherTransform.js";
import { resolveFlipbookAtlas, type AuraFlipbookAtlasJson } from "../../production-runtime/effects/FlipbookAtlasLayout.js";
import { ignoredOptionsNote } from "./optionDiagnostics.js";
import { auraColorToHex } from "../color.js";
import { createVolumetricFireNode, type AuraVolumetricFireKind, type AuraVolumetricFireOptions } from "../packs/volumetricFire.js";
import { effectsTireTrails } from "../world/trails.js";
import { effectsCloth, effectsBladeSlash, effectsSpell, effectsSoftParticles } from "../packs/combatAndPhysicsFx.js";
import { effectsBodycam, effectsRetroDither, effectsFilmStock, effectsAmbientOcclusion, effectsGlobalIllumination } from "../packs/stylizedAndLighting.js";
import { anamorphicFlare } from "../packs/wetUrbanMaterials.js";

export type { AuraVolumetricFireKind, AuraVolumetricFireOptions };

/**
 * `effects.fog({ color })` at its API entry: any CSS colour form is normalised to `#rrggbb` (the height-fog path
 * reads six-digit hex only); `"sky"`, arrays and `#rrggbb` pass through unchanged; an invalid value throws
 * COLOR_INVALID naming the option.
 */
function fogColor(color: unknown, where: string): unknown {
  return color === "sky" ? color : auraColorToHex(color, where);
}

/**
 * Fields scene fog reads: the legacy compile (`density`, `color`, `intensity`)
 * and the C-21 height-fog spec copied by `LiveAtmosphere` (`specFromNode`).
 */
export const FOG_OPTION_KEYS: readonly string[] = [
  "name", "mode", "depth", "interpolation", "color", "density", "heightDensity", "heightFalloff", "heightReference", "start", "maxOpacity",
  "near", "far", "absorption", "sunInscatter", "anisotropy", "ambientScale", "affectsBackground",
  "backgroundDistance", "transitionSeconds", "legacyOpacityCap", "intensity", "noise"
];

/**
 * Lane node-option surface: `AuraEffectNode` (shared `agent-api/index.ts`,
 * prd15) does not yet declare the PRD-07 §6.2.9–11 fields, so the builders
 * take a widened option bag and copy defined fields through
 * `withEmitterOptions` — identical to the §6.2 emitter-option pattern above.
 */
type VfxNodeOptions = Omit<AuraEffectNode, "kind" | "effect"> & Record<string, unknown>;
/**
 * Scene fog options: `mode` is the C-21 fog mode read by scene fog
 * (`AuraHeightFogSpec.mode`), not the anti-alias mode the shared effect node
 * declares for `effects.antiAlias`.
 */
type FogNodeOptions = Omit<AuraEffectNode, "kind" | "effect" | "mode" | "noise"> & Pick<AuraHeightFogSpec, "mode" | "depth" | "interpolation"> & {
  /** `atmosphere.volumetric.noise` — 3D density noise of the froxel medium (see `AuraVolumetricFogNoise`). */
  readonly noise?: AuraVolumetricFogNoise | boolean | number;
} & Record<string, unknown>;

/**
 * Lane effect kinds ("trail", "lightCone", "auroraRibbon", "meshParticles")
 * are not yet members of the shared `AuraEffectType` union
 * (prd15-owned; union append filed as a ccr request). The runtime lowering
 * (`EffectNodeLowering.ts`) switches on the plain string, so the cast is
 * type-surface only — no runtime difference, flag-on or flag-off.
 */
function vfxEffect(kind: string): AuraEffectNode["effect"] {
  return kind as unknown as AuraEffectNode["effect"];
}

/**
 * Copy every defined PRD-07 §6.2 emitter option onto the node value so it
 * reaches `EffectNodeLowering` on the raw spec object (AuraEffectNode carries
 * no typed slots for the new surface yet — fields ride through as data).
 */
function withEmitterOptions<T extends AuraEffectNode>(value: T, options: Readonly<Record<string, unknown>>): T {
  const target = value as Record<string, unknown>;
  for (const [key, optionValue] of Object.entries(options)) {
    if (optionValue !== undefined) target[key] = optionValue;
  }
  return value;
}

/**
 * GU47 (PRD §3.1 E-C): tilt-shift focus band on `effects.depthOfField`. The
 * builder only records it on the node; the post bridge (lane E-C) executes it
 * and defines the band units.
 */
export interface AuraDepthOfFieldTiltShift {
  readonly bandCenter: number;
  readonly bandWidth: number;
  readonly angleDeg?: number;
}

/** GU47 E-C: `effects.depthOfField` options (adds `tiltShift`). */
export type AuraDepthOfFieldOptions = Omit<AuraEffectNode, "kind" | "effect"> & { readonly tiltShift?: AuraDepthOfFieldTiltShift };
/** GU47 E-C: `effects.volumetricFog` options (adds `godRayDensity`, decoupled from scene-fog density; behaviour in E-C). */
export type AuraVolumetricFogOptions = Omit<AuraEffectNode, "kind" | "effect" | "noise"> & {
  readonly godRayDensity?: number;
  /**
   * `atmosphere.volumetric.noise`: drifting 3D density noise for the fog medium on every tier (froxel medium on
   * High/Ultra, the analytic fog integral on Low/Medium and forward surfaces). It modulates the scene fog
   * (`effects.fog` / `app.atmosphere.setFog`) when that spec has no `noise` of its own.
   */
  readonly noise?: AuraVolumetricFogNoise | boolean | number;
};
/**
 * GU47 E-C (EC-6): `effects.screenSpaceReflections` options. `maxDistance` (world units, default 18), `roughness`
 * and `thickness` (hit thickness, default 0.25) reach the v2 S3 stage. S3 reads each pixel's roughness, metalness, F0
 * and normal from the forward pass's material guides: full strength at roughness 0.35 or less, fading to none at 0.5.
 * `roughness` (default 0) only applies on frames without guides (deferred, splats, scalar volumes, custom shader draws;
 * `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`), as the roughness assumed for every pixel; 0.5 or more then gates every pixel
 * to zero (`renderer.diagnostics` warns `SSR_ROUGHNESS_GATED`).
 */
export type AuraScreenSpaceReflectionsOptions = MirrorReflectionOptions & Omit<AuraEffectNode, "kind" | "effect"> & {
  readonly maxDistance?: number;
  readonly roughness?: number;
  readonly thickness?: number;
};
/** GU47 E-E: `effects.outline` options (adds `targets`: node names written to the outline ID mask; behaviour in E-E). */
export type AuraOutlineOptions = OutlineStyle & Omit<AuraEffectNode, "kind" | "effect"> & { readonly targets?: readonly string[] };

/**
 * Record a GU47 option field on the node only when the caller passed it, so
 * existing scenes keep byte-identical node snapshots. `AuraEffectNode` (E-D
 * owned) has no typed slot for these fields yet; they ride as data like the
 * §6.2 emitter options above.
 */
function withDefinedField<T extends AuraEffectNode>(value: T, key: string, fieldValue: unknown): T {
  if (fieldValue !== undefined) (value as Record<string, unknown>)[key] = fieldValue;
  return value;
}

/**
 * Weather follows the camera. Position and pivot shift the sampled pattern,
 * while rotation turns its volume, wind, and falling streaks. Transforms must
 * be rigid: unit scale only, with no lookAt or attachTo. Sprite sizes remain
 * world units. Authored fields are copied only when provided.
 */
export type AuraWeatherEffectOptions = Omit<AuraEffectNode, "kind" | "effect" | "size"> & {
  /** Flake or drop world size, metres (a `[min, max]` range uses its midpoint); default: the weather preset. */
  readonly size?: number | readonly [number, number];
  /** Volume seed; default: a hash of the node id. */
  readonly seed?: number;
};

const weatherAuthored = (options: AuraWeatherEffectOptions): Partial<AuraEffectNode> => {
  assertWeatherTransformFields(options);
  return {
    ...(options.name !== undefined ? { name: options.name } : {}),
    ...(options.size !== undefined ? { size: options.size } : {}),
    ...(options.radius !== undefined ? { radius: options.radius } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {}),
    ...(options.position !== undefined ? { position: [...options.position] as AuraVec3 } : {}),
    ...(options.pivot !== undefined ? { pivot: [...options.pivot] as AuraVec3 } : {}),
    ...(options.rotation !== undefined ? { rotation: [...options.rotation] as AuraVec3 } : {}),
    ...(options.scale !== undefined ? { scale: typeof options.scale === "number" ? options.scale : [...options.scale] as AuraVec3 } : {}),
    ...(options.quaternion !== undefined ? { quaternion: [...options.quaternion] as NonNullable<AuraEffectNode["quaternion"]> } : {}),
    ...(options.rotationOrder !== undefined ? { rotationOrder: options.rotationOrder } : {})
  };
};

/** Full dimensions of a bounded fog volume in world units; a scalar makes a cube. */
export type AuraFogVolumeOptions = Omit<AuraEffectNode, "kind" | "effect" | "size"> & Record<string, unknown> & {
  readonly size?: number | AuraVec3;
};

function fogVolumeSize(size: AuraFogVolumeOptions["size"]): AuraVec3 {
  if (size === undefined) return [8, 4, 8];
  if (typeof size === "number" && Number.isFinite(size) && size > 0) return [size, size, size];
  if (Array.isArray(size) && size.length === 3 && [...size].every((value) => typeof value === "number" && Number.isFinite(value) && value > 0)) {
    return [size[0], size[1], size[2]];
  }
  throw new RangeError("effects.fogVolume size must be a positive finite scalar or three positive finite full dimensions.");
}

export const vfxEffectBuilders = /* @__PURE__ */ lazyNamespace(() => ({
  /**
   * §6.6/F-07-01 — the builder records ONLY authored fields; C-21 defaults are
   * applied at resolve time by compiler/fog.ts under A3D_QR_VFX_FOG (a bare
   * `effects.fog()` → height defaults; a legacy `density`-only call → exp2 +
   * maxOpacity 1). Flag-off compile reads `?? 0.12`/`?? "#9fb7d9"` so the
   * uniforms are unchanged.
   */
  fog: (rawOptions: FogNodeOptions = {}) => {
    const options: FogNodeOptions = rawOptions.color === undefined
      ? rawOptions
      : { ...rawOptions, color: fogColor(rawOptions.color, "effects.fog({ color })") as string };
    return new AuraNodeBuilder<AuraEffectNode>(
      withEmitterOptions(
        {
          kind: "effect",
          effect: "fog",
          ...(options.density !== undefined ? { density: options.density as number } : {}),
          ...(options.color !== undefined ? { color: options.color as string } : {}),
          intensity: options.intensity,
          // S5-WP19-04: the shared effect option type offers particle/post/transform
          // fields that scene fog never reads; record them as OPTION_IGNORED.
          ...ignoredOptionsNote("effects.fog", options, FOG_OPTION_KEYS)
        },
        options as Readonly<Record<string, unknown>>
      )
    );
  },
  cinematicBloom: (options: BloomBuilderOptions = {}) =>
    effects.bloom({
      ...options,
      intensity: options.intensity ?? 0.58,
      color: options.color ?? "#7dfcff",
      radius: options.radius ?? 0.42,
      threshold: options.threshold ?? 0.72,
      antiBlowout: options.antiBlowout ?? true
    }),
  /**
   * A5 volumetric fog (muse3jsparity-PRD): builds a DISTINCT "volumetric-fog"
   * node (never plain fog) that submits the depth-aware inscatter pass plus
   * forward GPU height-fog terms. quality "off" keeps forward exp2 fog only.
   */
  volumetricFog: (options: AuraVolumetricFogOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>(withDefinedField({
      kind: "effect",
      effect: "volumetric-fog",
      name: options.name ?? "volumetric fog inscatter",
      density: options.density ?? 0.18,
      // `== null` keeps the old `options.color ?? "#6f84b9"` default for an explicit null.
      color: options.color == null ? "#6f84b9" : fogColor(options.color, "effects.volumetricFog({ color })") as string,
      intensity: options.intensity ?? 0.7,
      ...(options.volumetricQuality ? { volumetricQuality: options.volumetricQuality } : {}),
      ...(options.lightPosition ? { lightPosition: options.lightPosition } : {}),
      ...(options.heightFalloff !== undefined ? { heightFalloff: options.heightFalloff } : {}),
      ...(options.heightReference !== undefined ? { heightReference: options.heightReference } : {}),
      ...(options.noise !== undefined ? { noise: options.noise as unknown as number } : {})
    }, "godRayDensity", options.godRayDensity)),
  depthFog: (options: Omit<AuraEffectNode, "kind" | "effect"> = {}) =>
    effects.fog({
      density: options.density ?? 0.14,
      color: options.color ?? "#7aa2d6",
      intensity: options.intensity ?? 0.62
    }),
  /**
   * Root outline node (muse3jsparity-PRD A3): native outline pass, width in
   * pixels clamped to the device range 1-6 by the bridge.
   */
  outline: (options: AuraOutlineOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>(withDefinedField({
      kind: "effect",
      effect: "outline",
      name: options.name ?? "outline",
      color: options.color ?? "#ff9822",
      width: options.width ?? 3,
      threshold: options.threshold ?? 0.12,
      intensity: options.intensity ?? 0.9,
      ...outlineStyleOf(options),
      ...(options.hiddenInkColor !== undefined ? { hiddenInkColor: options.hiddenInkColor } : {})
    }, "targets", options.targets !== undefined ? [...options.targets] : undefined)),
  /**
   * Root screen-space reflections node (muse3jsparity-PRD A3): submits the
   * native SSR pass against renderer-owned depth where available.
   */
  screenSpaceReflections: (options: AuraScreenSpaceReflectionsOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "screen-space-reflections",
      ...reflectionFields(options),
      name: options.name ?? "screen space reflections",
      intensity: options.intensity ?? 0.9,
      // GU47 E-C handoff (eint EC-2): the S3 fields the v2 bridge reads, only when authored.
      ...(options.maxDistance !== undefined ? { maxDistance: options.maxDistance } : {}),
      ...(options.roughness !== undefined ? { roughness: options.roughness } : {}),
      ...(options.thickness !== undefined ? { thickness: options.thickness } : {})
    } as AuraEffectNode),
  /**
   * Root depth-of-field node (muse3jsparity-PRD A3). focus is a
   * linear-distance fraction (0 = near plane, 1 = far plane); aperture widens
   * the focus transition band (game-tuned control, not a physical f-stop).
   */
  depthOfField: (options: AuraDepthOfFieldOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>(withDefinedField({
      kind: "effect",
      effect: "depth-of-field",
      name: options.name ?? "depth of field",
      focus: options.focus ?? 0.02,
      aperture: options.aperture ?? 0.35,
      maxBlur: options.maxBlur ?? 4,
      intensity: options.intensity ?? 1,
      // CCR-03-11 (PRD-03 §8.9): v2 metric fields pass through to the bridge.
      ...(options.focusDistance !== undefined ? { focusDistance: options.focusDistance } : {}),
      ...(options.fStop !== undefined ? { fStop: options.fStop } : {}),
      ...(options.sensorHeightMm !== undefined ? { sensorHeightMm: options.sensorHeightMm } : {}),
      ...(options.focalLength !== undefined ? { focalLength: options.focalLength } : {}),
      postAuthored: options.postAuthored ?? Object.keys(options).filter((key) => key !== "postAuthored")
    }, "tiltShift", options.tiltShift !== undefined ? { ...options.tiltShift } : undefined)),
  /**
   * Root motion-blur node (v2 stage S7). Blur follows the renderer-owned per-object velocity buffer on WebGL2 and
   * WebGPU: rigid, instanced (per-instance previous matrices), skinned (previous joint palette), morphed (previous
   * weights) and batched draws all blur along their own screen motion; the static background blurs only by camera
   * motion. Transparent, line and point draws are reactive and do not drag the blur. Runs on Medium, High (8 taps)
   * and Ultra (12 taps); Low reports `POST_TIER_DISABLED`. `intensity` (or `shutter`) scales the per-frame motion.
   */
  motionBlur: (options: Omit<AuraEffectNode, "kind" | "effect"> = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "motion-blur",
      name: options.name ?? "motion blur",
      intensity: options.intensity ?? 0.5,
      // CCR-03-11 (PRD-03 §8.8): carry the v2-executed fields into the node bag;
      // the v2 bridge reads shutter/maxBlur/samples/tileSize/timeScale here.
      ...(options.shutter !== undefined ? { shutter: options.shutter } : {}),
      ...(options.maxBlur !== undefined ? { maxBlur: options.maxBlur } : {}),
      ...(options.samples !== undefined ? { samples: options.samples } : {}),
      ...(options.tileSize !== undefined ? { tileSize: options.tileSize } : {}),
      ...(options.timeScale !== undefined ? { timeScale: options.timeScale } : {}),
      postAuthored: options.postAuthored ?? Object.keys(options).filter((key) => key !== "postAuthored")
    }),
  rain: (options: AuraWeatherEffectOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "rain",
      intensity: options.intensity ?? 0.4,
      density: options.density ?? 0.72,
      color: options.color ?? "#bcd7ff",
      speed: options.speed ?? 1,
      wind: options.wind ?? [-0.32, -5.4, -0.16],
      particleCount: options.particleCount,
      splashes: options.splashes ?? true,
      mist: options.mist ?? true,
      ...weatherAuthored(options)
    }),
  snow: (options: AuraWeatherEffectOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "snow",
      intensity: options.intensity ?? 0.4,
      density: options.density ?? 0.68,
      color: options.color ?? "#e8f1ff",
      speed: options.speed ?? 1,
      wind: options.wind ?? [-0.85, -1.1, -0.22],
      particleCount: options.particleCount,
      splashes: options.splashes ?? false,
      mist: options.mist ?? true,
      ...weatherAuthored(options)
    }),
  /**
   * Flipbook explosion/muzzle-flash sprite sheet (muse3jsparity-PRD D4).
   * Under A3D_QR_VFX it draws through the particle pass: one upright sprite
   * of world `size`, frame = age · `frameRate` over `spriteColumns ×
   * spriteRows` (wrapping unless `loop: false`). The sheet is, in order:
   * `texture` (GU47 E-F: a typed texture asset such as an `aura3d-game-art`
   * sheet, or a live handle such as `createFlipbookAtlas(kind).texture`;
   * straight alpha, frame 0 in the top-left cell, grid `spriteColumns ×
   * spriteRows`), a built-in atlas `sprite` name (its own grid, e.g.
   * "flame-loop"), else the built-in seeded `fireball` sheet. A texture or
   * sprite draws the soft-dot until it has loaded. `prewarm` starts the
   * sprite that many seconds in.
   *
   * `atlas` takes the sheet layout from JSON instead of `spriteColumns ×
   * spriteRows`: a grid `{ columns, rows, frames?, fps?, loop? }`, a baked
   * manifest sequence `{ manifest, sequence }` (the sequence's pixel rect on
   * its page; the page `uri` is the sheet when `texture` is omitted), or a
   * frame list `{ width, height, frames: [[x, y, w, h], ...] }` (≤ 64 pixel
   * rects, top-left origin) where each frame samples its own rect. The
   * atlas's `fps` / `loop` apply unless `frameRate` / `loop` are passed. A
   * malformed atlas throws `FLIPBOOK_ATLAS_INVALID`.
   *
   * `frameStagger` (0..1, or `true` = 1) offsets each sprite's start frame by
   * that fraction of the sequence, from the seeded per-sprite random, so
   * several sprites (`particleCount`) or flipbook nodes with different `seed`s
   * do not play in lockstep. Omitted, every sprite starts on frame 0.
   */
  flipbook: (options: Omit<AuraEffectNode, "kind" | "effect" | "size" | "texture"> & {
    readonly blend?: AuraBlendMode;
    readonly size?: number | readonly [number, number];
    readonly seed?: number;
    readonly loop?: boolean;
    readonly prewarm?: number;
    readonly sprite?: AuraParticleEmitterOptions["sprite"];
    /**
     * GU47 E-F: sprite-sheet texture asset (`assets.sheet`), URL, or (5.7.0) a live texture handle such as
     * `texture.data(...)` or `createFlipbookAtlas(kind).texture`; grid from `spriteColumns × spriteRows`.
     */
    readonly texture?: AuraAssetRef<"texture"> | AuraTextureRef | string;
    /** Sheet layout JSON: grid, `{ manifest, sequence }`, or `{ width, height, frames: [[x, y, w, h], ...] }`. */
    readonly atlas?: AuraFlipbookAtlasJson;
    /** Per-sprite start-frame offset as a fraction of the sequence (0..1, `true` = 1). */
    readonly frameStagger?: number | boolean;
  } = {}) => {
    const columns = options.spriteColumns ?? 4;
    const rows = options.spriteRows ?? 4;
    resolveFlipbookUvPure(0, columns, rows);
    // Fail at authoring time, not at mount: the lowering resolves the same JSON.
    if (options.atlas !== undefined) resolveFlipbookAtlas(options.atlas);
    return new AuraNodeBuilder<AuraEffectNode>(withEmitterOptions({
      kind: "effect",
      effect: "flipbook-sprite",
      name: options.name ?? "flipbook explosion sprite",
      intensity: options.intensity ?? 1,
      color: options.color ?? "#ffb347",
      spriteColumns: columns,
      spriteRows: rows,
      frameRate: options.frameRate ?? 24
    }, options));
  },
  /**
   * Additive thick light beam / fence strip (muse3jsparity-PRD D4): recorded
   * with a validated quad-strip descriptor and drawn by the prd07.beams pass
   * under A3D_QR_VFX (camera-facing strip from `from` to `to`).
   */
  beam: (options: Omit<AuraEffectNode, "kind" | "effect"> = {}) => {
    const descriptor = createBeamDescriptorPure({
      from: options.from ?? [0, 1, 0],
      to: options.to ?? [0, 1, -4],
      ...(options.widthWorld !== undefined ? { widthWorld: options.widthWorld } : {}),
      ...(options.segmentCount !== undefined ? { segmentCount: options.segmentCount } : {})
    });
    return new AuraNodeBuilder<AuraEffectNode>({
      kind: "effect",
      effect: "light-beam",
      name: options.name ?? "additive light beam",
      intensity: options.intensity ?? 0.9,
      color: options.color ?? "#9fd8ff",
      from: [...descriptor.from] as AuraVec3,
      to: [...descriptor.to] as AuraVec3,
      widthWorld: descriptor.widthWorld,
      segmentCount: descriptor.segmentCount
    });
  },
  /**
   * PRD-07 §6.2 emitter surface: accepts `AuraParticleEmitterOptions` plus the
   * legacy fields; every defined option rides the node to lowering.
   */
  // GU47 pass 4 (g13 DD47-v2): the node's `speed: number` no longer narrows the emitter's `speed: AuraRange`.
  particles: (options: AuraParticleEmitterOptions & AuraLegacyParticleFields & Omit<AuraEffectNode, "kind" | "effect" | "speed"> = {}) =>
    new AuraNodeBuilder<AuraEffectNode>(withEmitterOptions({
      kind: "effect",
      effect: "particles",
      name: options.name ?? `${options.emitter ?? "fountain"} particle system`,
      intensity: options.intensity ?? 0.8,
      density: options.density ?? 1,
      color: options.color ?? "#7dfcff",
      // a `[min, max]` range rides to lowering through withEmitterOptions below, as before
      speed: typeof options.speed === "number" ? options.speed : 1,
      particleCount: options.particleCount ?? 2400,
	      emitter: options.emitter ?? "fountain",
	      radius: options.radius ?? 1.15,
	      height: options.height ?? 2.4,
	      emissionRate: options.emissionRate,
	      gravity: options.gravity,
	      groundCollision: options.groundCollision,
	      lifetimeColorRamp: options.lifetimeColorRamp,
	      materialMode: options.materialMode ?? (options.emitter === "fountain" ? "additive-glow" : "soft-alpha"),
	      texturedBillboard: options.texturedBillboard ?? true,
	      sizeOverLife: options.sizeOverLife ?? PARTICLE_DEFAULT_SIZE_OVER_LIFE,
	      alphaOverLife: options.alphaOverLife ?? PARTICLE_DEFAULT_ALPHA_OVER_LIFE,
	      velocityOverLife: options.velocityOverLife ?? [1, 0.82, 0.28],
	      turbulence: options.turbulence ?? 0.16,
	      noise: options.noise ?? 0.22
	    }, options as unknown as Record<string, unknown>)),

  /**
   * P2-T5 §6.2.9 trail ribbon: the node carries the ring options; lowering
   * maps it to a `RibbonTrail` on the prd07 RibbonBatch. `target` is a runtime
   * node id or `{ node, socket }` — resolved by the production system every
   * frame (GU47 E-F), never by the builder. Optional `life` (seconds) fades
   * and drops old points (absent: a ring of `maxPoints`); optional
   * `widthOverSpeed: [min, max]` (m/s) ramps the width by the target's speed.
   * For a trail started from game code use `app.effects.trail(target, opts)`.
   */
  trail: (options: VfxNodeOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>(withEmitterOptions({
      kind: "effect",
      effect: vfxEffect("trail"),
      name: options.name ?? "trail ribbon",
      color: options.color ?? "#7dfcff",
      intensity: options.intensity ?? 1,
      width: options.width ?? 0.3,
      maxPoints: options.maxPoints ?? 48,
      minVertexDistance: options.minVertexDistance ?? 0.05,
      orientation: options.orientation ?? "camera"
    }, options as unknown as Record<string, unknown>)),

  /**
   * P2-T5 §6.2.10 / PRD 14 §8.9 light cone: open additive cone mesh attached to
   * a spot light (or free-standing via `position`/`direction`), depth-write
   * off, axial + radial falloff, soft depth.
   */
  lightCone: (options: VfxNodeOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>(withEmitterOptions({
      kind: "effect",
      effect: vfxEffect("lightCone"),
      name: options.name ?? "light cone",
      color: options.color ?? "#ffe9b0",
      intensity: options.intensity ?? 1,
      position: options.position ?? [0, 0, 0],
      direction: options.direction ?? [0, -1, 0],
      length: options.length ?? 6,
      coneAngle: options.coneAngle ?? 0.35,
      softness: options.softness ?? 0.4
    }, options as unknown as Record<string, unknown>)),

  /**
   * P2-T5 aurora ribbon (PRD 14 §8.2 geometry/fragment): an animated curtain —
   * a ribbon strip whose fragment adds curtain fold + scrolling shimmer.
   */
  auroraRibbon: (options: VfxNodeOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>(withEmitterOptions({
      kind: "effect",
      effect: vfxEffect("auroraRibbon"),
      name: options.name ?? "aurora ribbon",
      color: options.color ?? "#54f0a8",
      colorTop: options.colorTop ?? "#7a5cff",
      intensity: options.intensity ?? 1.4,
      width: options.width ?? 12,
      height: options.height ?? 8,
      segments: options.segments ?? 96,
      sway: options.sway ?? 1,
      shimmer: options.shimmer ?? 0.6
    }, options as unknown as Record<string, unknown>)),

  /**
   * P2-T5 §6.2.11 mesh particles: instanced one-mesh draw (primitive or
   * single-primitive GLB) with CPU sim — gravity, drag, spin, ground bounce,
   * sleep. Transforms come from MeshParticleBatch, never
   * `createProductionInstanceTransforms` (E17 regression guard).
   */
  meshParticles: (options: VfxNodeOptions = {}) =>
    new AuraNodeBuilder<AuraEffectNode>(withEmitterOptions({
      kind: "effect",
      effect: vfxEffect("meshParticles"),
      name: options.name ?? "mesh particles",
      particleCount: options.particleCount ?? 32,
      color: options.color ?? "#b0a89a",
      gravity: options.gravity ?? -9.8,
      drag: options.drag ?? 0.1,
      spin: options.spin ?? 1,
      groundBounce: options.groundBounce ?? 0.35,
      castShadow: options.castShadow ?? false,
      mesh: options.mesh ?? "tetrahedron"
    }, options as unknown as Record<string, unknown>)),

  /**
   * P2-T5 fog volume: a bounded density box for the volumetric path — distinct
   * from scene `fog`/`volumetric-fog` (global). Height falloff and scattering
   * ride through to the P4 volumetric pass.
   */
  fogVolume: (options: AuraFogVolumeOptions = {}) => {
    const size = fogVolumeSize(options.size);
    const node = withEmitterOptions({
      kind: "effect",
      effect: "fogVolume",
      name: options.name ?? "fog volume",
      color: options.color ?? "#9fb7d9",
      density: options.density ?? 0.25,
      position: options.position ?? [0, 0, 0],
      size,
      scatteringAnisotropy: options.scatteringAnisotropy ?? 0.3,
      heightFalloff: options.heightFalloff ?? 0.5
    }, options as unknown as Record<string, unknown>);
    // Pass-through copies authored fields, but the runtime needs full 3-D
    // extents even when the author supplied a scalar cube size.
    return new AuraNodeBuilder<AuraEffectNode>({ ...node, size });
  },

  /**
   * Zero-asset 3D volumetric raymarched fire & smoke effect (MIT `patch/fire`) on dual
   * WebGL2 GLSL ES 3.00 + WebGPU WGSL, with optional synchronized warm point light.
   */
  fire: (options: AuraVolumetricFireOptions = {}) => createVolumetricFireNode(options),
  /** Multi-surface zero-allocation tire skidmark & drift ribbons (MIT `patch/car`). */
  tireTrails: effectsTireTrails,
  /** Verlet/XPBD GPU cloth solver (`net | cape | flag | sail`, MIT `three-simplecloth`). */
  cloth: effectsCloth,
  /** 3D swept blade-slash ribbon VFX (MIT `XSXB-Slash`). */
  bladeSlash: effectsBladeSlash,
  /** 8 procedural GPU elemental spells (MIT `patch/elements`). */
  spell: effectsSpell,
  /** Depth-soft non-clipping billboard particle VFX (MIT `threejs-game-skills`). */
  softParticles: effectsSoftParticles,
  /** Equidistant fisheye optical bodycam post pass (MIT `blendi/quarantine`). */
  bodycam: effectsBodycam,
  /** Authentic 360p 4×4 Bayer ordered retro dither pass (MIT `blendi/meadow-blade`). */
  retroDither: effectsRetroDither,
  /** Analytic 35mm film-stock tone curve, luminance-bell grain & shift-lens pass (MIT `Edinburgh-Through-the-Lens`). */
  filmStock: effectsFilmStock,
  /** Ground-Truth Visibility Bitmask Ambient Occlusion (`gtvbao | n8ao | gtao`, MIT/CC0). */
  visibilityBitmaskAO: effectsAmbientOcclusion,
  /** Real-time Diffuse Global Illumination (WebGPU DDGI + universal SSGI fallback, MIT `pmndrs/gi` & `realism-effects`). */
  globalIllumination: effectsGlobalIllumination,
  /** Anamorphic lens flare + Karis anti-firefly HDR downsample pass (MIT/CC0). */
  anamorphicFlare,
}));
