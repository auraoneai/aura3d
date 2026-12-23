// PRD-07 P1-T13 — Aura effect-node lowering (PRD-07 §6.3.1 + §11 mapping).
// Particles / flipbook-sprite / pixel-vfx lower to CpuEmitter descriptors; rain / snow
// lower to a §8.2 camera-following ProceduralVolumeEmitter spec (a point
// emitter cannot fill a weather volume — it collapsed to a 5 cm needle at
// the node origin and drew nothing); beam (light-beam) lowers to a beam
// record; gpu-compute-particles lowers to a compute batch; every other kind
// names the consumer that draws it (post, decal pass, fog, atmosphere, ...).
// An effect value no consumer handles lowers to consumer "none" WITH an
// EFFECT_NO_CONSUMER diagnostic (console warning once per effect value), so no
// effect node can silently draw nothing.

import type { EmitterDescriptor } from "./CpuEmitter";
import type { AuraVec3 } from "./CpuEmitter";
import { VOLUME_PRESETS, VOLUME_SPRITE_LIMITS, type VolumeEmitterSpec } from "@aura3d/rendering";
import { VFX_SPRITE_LAYOUT, isVfxBuiltinSprite } from "./FlipbookAtlas";
import { flipbookFrameStagger, resolveFlipbookAtlas, type ResolvedFlipbookAtlas } from "./FlipbookAtlasLayout";
import type { AuraVfxBuiltinSequence } from "../../agent-api/vfx/atlas";
import type { AuraTextureRef, AuraTransformSpec } from "../../agent-api/nodes/types.js";
import { assertWeatherTransformFields } from "./WeatherTransform.js";
import { parseAuraColor, withColorUse } from "../../agent-api/color.js";
import { PARTICLE_DEFAULT_ALPHA_OVER_LIFE, PARTICLE_DEFAULT_SIZE_OVER_LIFE, isAuthoredCurve } from "../../agent-api/nodes/particleDefaults.js";

export interface EffectNodeLike extends AuraTransformSpec {
  readonly kind: string;
  readonly effect?: string;
  readonly name?: string;
  readonly id?: string;
  readonly position?: AuraVec3;
  readonly particleCount?: number;
  readonly emitter?: "fountain" | "swirl" | "ambient";
  readonly color?: string | readonly number[];
  readonly speed?: number | readonly [number, number];
  readonly gravity?: number | AuraVec3;
  readonly emissionRate?: number;
  readonly radius?: number;
  readonly height?: number;
  readonly wind?: AuraVec3;
  readonly turbulence?: number;
  readonly materialMode?: string;
  readonly spriteColumns?: number;
  readonly spriteRows?: number;
  readonly frameRate?: number;
  /** flipbook-sprite: wrap frames (default true) or play once over life. */
  readonly loop?: boolean;
  readonly intensity?: number;
  /** 5.1 spawn volume of `effects.particles`; see `EmitterDescriptor.shape`. */
  readonly shape?: string;
  readonly shapeSize?: AuraVec3 | number;
  readonly coneAngleDeg?: number;
  /** 5.1 `effects.particles` velocity stretch: `{ mode: "velocity", factor }` or `{ mode: "none" }`. */
  readonly stretch?: { readonly mode?: string; readonly factor?: number };
  readonly sizeOverLife?: readonly number[];
  readonly alphaOverLife?: readonly number[];
  readonly lifetimeColorRamp?: readonly unknown[];
  /** weather density (0..1) — scales the rain/snow volume particle count. */
  readonly density?: number;
  readonly mist?: boolean;
  readonly splashes?: boolean;
  readonly seed?: number;
  // PRD-07 §6.2 emitter surface (options accepted by effects.particles).
  readonly blend?: "alpha" | "premultiplied" | "additive" | "multiply" | "opaque";
  /** Particle scalar/range, or three full dimensions for a fog volume. */
  readonly size?: number | readonly [number, number] | AuraVec3;
  readonly maxParticles?: number;
  readonly prewarm?: number;
  readonly rate?: number;
  readonly lifetime?: number | readonly [number, number];
  readonly drag?: number;
  readonly spread?: number;
  readonly direction?: AuraVec3;
  readonly softDistance?: number;
  readonly nearFade?: number;
  /** Largest on-screen particle diameter as a fraction of the viewport height (0 or absent: uncapped). */
  readonly maxScreen?: number;
  /** P6-T4: mark the batch eligible for the optional half-res particle path. */
  readonly lowRes?: boolean;
  /** One-shot spawn count at t=0 (effects.burst). */
  readonly burst?: number;
  // §6.2.9 trail fields (effects.trail). `path` seeds a static ring (bench
  // scenes); `target` is resolved per frame when it names a scene node.
  readonly width?: number;
  readonly maxPoints?: number;
  readonly minVertexDistance?: number;
  readonly orientation?: "camera" | "surface";
  readonly surfaceNormal?: AuraVec3;
  readonly path?: readonly (readonly number[])[];
  readonly target?: string;
  /** GU47 E-F trail: seconds a ribbon point lives (absent on scene trails: ring of `maxPoints`, no fade). */
  readonly life?: number;
  /** GU47 E-F trail: width ramp by target speed in m/s, zero at or below [0], full `width` at or above [1]. */
  readonly widthOverSpeed?: readonly [number, number];
  // §6.2.10 beam-family fields (light-beam / lightCone / auroraRibbon).
  readonly from?: AuraVec3;
  readonly to?: AuraVec3;
  readonly widthWorld?: number;
  readonly segmentCount?: number;
  readonly length?: number;
  readonly coneAngle?: number;
  readonly softness?: number;
  readonly segments?: number;
  readonly sway?: number;
  readonly shimmer?: number;
  readonly colorTop?: string | readonly number[];
  // §6.2.11 mesh-particle fields.
  readonly spin?: number;
  readonly groundBounce?: number;
  readonly castShadow?: boolean;
  readonly mesh?: string;
  // §6.9 decal descriptor on `effect: "decal"` runtime instances (P6).
  readonly decal?: {
    readonly size?: readonly [number, number];
    readonly baseOpacity?: number;
    readonly fade?: { readonly angleStart?: number; readonly angleEnd?: number; readonly near?: number; readonly far?: number };
    readonly polygonOffset?: { readonly factor: number; readonly units: number };
    readonly normalOffset?: number;
    readonly normal?: AuraVec3;
    readonly textureUrl?: string;
    readonly color?: string | readonly number[];
    /** Seconds before fade-out ends the decal (default: permanent). */
    readonly lifetime?: number;
    /** Seconds at the end of `lifetime` over which the decal fades out (default 0). */
    readonly fadeOut?: number;
  };
  /** Group nodes nest authored children; false-visible groups hide the subtree. */
  readonly children?: readonly EffectNodeLike[];
  readonly visible?: boolean;
  /** §8.3 sim backend: "gpu" forces ParticleGpuSim, "auto" picks by count. */
  readonly simulation?: "auto" | "cpu" | "gpu";
  /**
   * GU47 E-F emitter sprite: a built-in sequence of the baked VFX atlas ("smoke-a", "dust-mote", ...) or a
   * texture sheet `{ atlas: assets.sheet | url, frame? }` (grid from `spriteColumns` × `spriteRows`).
   */
  readonly sprite?: string | { readonly atlas?: unknown; readonly frame?: number };
  /** GU47 E-F `effects.flipbook({ texture })`: sprite-sheet texture asset ref or URL. */
  readonly texture?: unknown;
  /** `effects.flipbook({ atlas })`: grid, manifest-sequence or per-frame-rect atlas JSON (`FlipbookAtlasLayout.ts`). */
  readonly atlas?: unknown;
  /** `effects.flipbook({ frameStagger })`: per-sprite start-frame offset, a fraction of the sequence (true = 1). */
  readonly frameStagger?: number | boolean;
  /**
   * GU47 E-F: follow a runtime node (id, `{ node, socket }` or a node handle); `position` becomes the offset
   * from the target's world position. Resolved per frame by `ProductionEffectSystem`, never by lowering.
   */
  readonly attachTo?: unknown;
  /**
   * Builder-owned configuration of the 6.4 effect nodes (`effects.decal`, `decals.gpuPool().toNode()`,
   * `effects.gpuParticles`, `effects.pixelVfx`, `effects.audioReactive`). Read by lowering and the effect system.
   */
  readonly userData?: Readonly<Record<string, unknown>>;
  /** pixel-vfx / flipbook: frames actually used on the sheet (absent: columns × rows). */
  readonly frameCount?: number;
}

/**
 * GU47 E-F: the sprite a particle batch samples. `builtin` is a sequence of the baked VFX page (premultiplied
 * sRGB); `texture` is a whole texture asset (straight-alpha sRGB sheet) holding one fixed `frame` of its grid.
 */
export type LoweredSprite =
  | { readonly kind: "builtin"; readonly name: AuraVfxBuiltinSequence; readonly columns: number; readonly rows: number; readonly frames: number; readonly fps?: number; readonly loop?: boolean }
  | {
    readonly kind: "texture";
    /** Asset URL, or `aura-texture-ref:<id>` for a live handle (then `ref` carries the handle). */
    readonly url: string;
    readonly columns: number;
    readonly rows: number;
    readonly frames: number;
    readonly frame: number;
    /** 5.7.0: a live texture handle (`texture.data`, `createFlipbookAtlas().texture`) sampled directly, no load. */
    readonly ref?: AuraTextureRef;
    /** `atlas` JSON: normalized grid rect on the texture (bottom-left origin); absent = whole texture. */
    readonly rect?: readonly [number, number, number, number];
    /** `atlas` JSON: normalized per-frame rects, 4 floats per frame. */
    readonly frameRects?: readonly number[];
    /** A manifest page (premultiplied sRGB) rather than a straight-alpha sheet. */
    readonly premultiplied?: true;
    /** Atlas identity for the batch key. */
    readonly atlasKey?: string;
  };

export interface LoweredParticleEffect {
  readonly type: "emitter";
  readonly nodeId: string;
  readonly effect: string;
  readonly batch: LoweredBatchSpec;
  readonly emitter: EmitterDescriptor;
  readonly consumer: "particle-pass";
  readonly sim: "cpu" | "gpu";
  /** GU47 E-F: atlas sprite the batch samples (absent: the analytic soft-dot). */
  readonly sprite?: LoweredSprite;
}

export interface LoweredBeamEffect {
  readonly type: "beam";
  readonly nodeId: string;
  readonly effect: string;
  readonly consumer: "beam-pass";
  readonly sim: "procedural";
}

/**
 * §8.2 procedural weather volume (rain/snow): camera-following wrapped box
 * whose positions are a pure function of (id, t, camera) — no stepped sim.
 * `count` is the fixed live count submitted to the instanced particle pass.
 */
export interface LoweredVolumeEffect {
  readonly type: "volume";
  readonly nodeId: string;
  readonly effect: string;
  readonly batch: LoweredBatchSpec;
  readonly volume: VolumeEmitterSpec;
  readonly count: number;
  readonly consumer: "particle-pass";
  readonly sim: "procedural";
}

/**
 * `effects.gpuParticles`: a GPU particle system (WebGPU compute or WebGL2 transform feedback, every slot on the GPU,
 * collision against this frame's scene depth) drawn by the particle pass as a `source: "compute"` batch. `handleId` resolves the live
 * `GpuComputeParticleSystem` through the effect handle registry.
 */
export interface LoweredComputeEffect {
  readonly type: "compute";
  readonly nodeId: string;
  readonly effect: string;
  readonly consumer: "particle-pass";
  readonly sim: "gpu";
  readonly handleId: string | undefined;
  readonly batch: LoweredBatchSpec;
}

/**
 * Which part of the engine draws a non-particle effect node:
 * - `post`: the post chain (compiler post bridge, native post effects, or an auto-mounted builder post pass);
 * - `scene-fog`: forward/volumetric fog; `atmosphere`: live atmosphere state (wetness);
 * - `ribbon-pass` / `mesh-pass` / `decal-pass`: the matching PRD-07 frame contributor;
 * - `shadow-system`: the compiler's PRD-02 shadow system (compiler/shadows.ts: contact, virtual, atlas and ray-traced shadows);
 * - `scene-lighting`: the production renderer's scene-lighting driver (compiler/sceneLighting.ts: clustered lighting, GI,
 *   lightmaps, radiance cache, voxel reflections);
 * - `uniform-driver`: per-frame uniform/texture writes into materials and passes (`effects.audioReactive`);
 * - `none`: nothing draws it — always reported as an `EFFECT_NO_CONSUMER` diagnostic.
 */
export type EffectConsumer = "post" | "scene-fog" | "atmosphere" | "ribbon-pass" | "mesh-pass" | "decal-pass" | "shadow-system" | "scene-lighting" | "uniform-driver" | "none";

export interface LoweredOtherEffect {
  readonly type: "other";
  readonly nodeId: string;
  readonly effect: string;
  readonly consumer: EffectConsumer;
  readonly sim: "none";
  /** Set when `consumer` is "none": the effect value has no consumer and draws nothing. */
  readonly diagnostic?: { readonly code: "EFFECT_NO_CONSUMER"; readonly message: string };
}

export type LoweredEffect = LoweredParticleEffect | LoweredBeamEffect | LoweredVolumeEffect | LoweredComputeEffect | LoweredOtherEffect;

/** Effect values reported once each (console) when they lower to consumer "none". */
const noConsumerWarned = new Set<string>();

/** Diagnostic for an effect value with no consumer; warns once per value on the console. */
export function noConsumerDiagnostic(effect: string, nodeId: string): { readonly code: "EFFECT_NO_CONSUMER"; readonly message: string } {
  const message = `effect node "${nodeId}" has effect "${effect}", which no renderer pass consumes: it draws nothing`;
  if (!noConsumerWarned.has(effect)) {
    noConsumerWarned.add(effect);
    if (typeof console !== "undefined") console.warn(`EFFECT_NO_CONSUMER: ${message}`);
  }
  return { code: "EFFECT_NO_CONSUMER", message };
}

export interface LoweredBatchSpec {
  readonly blend: "alpha" | "premultiplied" | "additive" | "multiply";
  readonly shading: "unlit" | "lit";
  readonly softDepth: boolean;
  readonly softDistance?: number;
  readonly nearFade?: number;
  readonly maxScreen?: number;
  readonly stretch: boolean;
  readonly frameBlend: boolean;
  readonly atlasKey: string;
  /** P6-T4: half-res path eligibility (default off). */
  readonly lowRes?: boolean;
  /** Atlas sampling: "nearest" keeps pixel-art sheets (`effects.pixelVfx`) crisp; absent: linear. */
  readonly atlasFilter?: "nearest";
}

const COLOR_TABLE: Record<string, readonly [number, number, number]> = {
  "additive-glow": [2.0, 1.1, 0.45],
  spark: [3.0, 1.8, 0.6],
  smoke: [0.28, 0.28, 0.3],
  splash: [0.45, 0.65, 0.9],
  dust: [0.6, 0.55, 0.45],
  star: [3.0, 3.0, 2.4],
  "soft-alpha": [1, 1, 1]
};

const ADDITIVE_MODES = new Set(["additive-glow", "spark", "star"]);

const VALID_BLENDS = new Set(["alpha", "premultiplied", "additive", "multiply"]);

type Blend = "alpha" | "premultiplied" | "additive" | "multiply";

function asRange(v: number | readonly [number, number] | undefined): readonly [number, number] | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "number") return [v, v];
  return [v[0], v[1] ?? v[0]];
}

function particleSizeRange(size: EffectNodeLike["size"]): readonly [number, number] | undefined {
  if (Array.isArray(size) && size.length !== 2) {
    throw new RangeError("Particle size must be a scalar or a [min, max] range, not fog-volume dimensions.");
  }
  return asRange(size as number | readonly [number, number] | undefined);
}

const PARTICLE_SHAPES = new Set(["point", "sphere", "hemisphere", "cone", "box", "disc", "ring", "edge"]);

function shapeExtents(size: AuraVec3 | number | undefined, kind: string): AuraVec3 {
  const fallback = kind === "box" ? 1 : 0.5;
  if (typeof size === "number" && Number.isFinite(size) && size >= 0) return [size, size, size];
  if (Array.isArray(size) && size.length >= 3 && size.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) {
    return [size[0]!, size[1]!, size[2]!];
  }
  return [fallback, fallback, fallback];
}

/** Ramp stop to linear RGB: a linear triple, `#rgb` / `#rrggbb`, or any other CSS colour (invalid throws COLOR_INVALID). */
function rampColor(value: unknown): AuraVec3 | null {
  if (Array.isArray(value) && value.length >= 3 && value.every((v) => typeof v === "number")) return [value[0], value[1], value[2]];
  if (typeof value === "string" && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) {
    const [r, g, b] = withColorUse("effects.particles({ lifetimeColorRamp })", () => parseAuraColor(value));
    return [r, g, b];
  }
  if (typeof value !== "string" || !value.startsWith("#")) return null;
  const hex = value.length === 4 ? `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}` : value;
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  return [
    srgbChannelToLinear(parseInt(hex.slice(1, 3), 16) / 255),
    srgbChannelToLinear(parseInt(hex.slice(3, 5), 16) / 255),
    srgbChannelToLinear(parseInt(hex.slice(5, 7), 16) / 255)
  ];
}

/**
 * 5.1: the `effects.particles` options the CPU emitter simulates beyond the legacy surface. Only authored values
 * produce fields, so a node without them lowers exactly as before.
 */
function lowerEmitterExtras(node: EffectNodeLike): Partial<Mutable<EmitterDescriptor>> {
  const extras: Partial<Mutable<EmitterDescriptor>> = {};
  // `shapeSize` without `shape` implies a box volume.
  const shapeKind = typeof node.shape === "string" && PARTICLE_SHAPES.has(node.shape) ? node.shape : node.shape === undefined && node.shapeSize !== undefined ? "box" : undefined;
  if (shapeKind !== undefined) {
    extras.shape = { kind: shapeKind as NonNullable<EmitterDescriptor["shape"]>["kind"], size: shapeExtents(node.shapeSize, shapeKind) };
  }
  const coneDeg = typeof node.coneAngleDeg === "number" && Number.isFinite(node.coneAngleDeg) ? node.coneAngleDeg : shapeKind === "cone" ? 25 : undefined;
  if (coneDeg !== undefined) extras.coneAngle = (Math.max(0, Math.min(180, coneDeg)) * Math.PI) / 180;
  if (Array.isArray(node.wind) && node.wind.length >= 3 && node.wind.every((v) => typeof v === "number" && Number.isFinite(v))) {
    if (node.wind[0] !== 0 || node.wind[1] !== 0 || node.wind[2] !== 0) extras.wind = [node.wind[0]!, node.wind[1]!, node.wind[2]!];
  }
  if (isAuthoredCurve(node.sizeOverLife, PARTICLE_DEFAULT_SIZE_OVER_LIFE)) extras.sizeOverLife = node.sizeOverLife.slice();
  if (isAuthoredCurve(node.alphaOverLife, PARTICLE_DEFAULT_ALPHA_OVER_LIFE)) extras.alphaOverLife = node.alphaOverLife.slice();
  if (Array.isArray(node.lifetimeColorRamp) && node.lifetimeColorRamp.length > 0) {
    const ramp = node.lifetimeColorRamp.map(rampColor);
    if (ramp.every((c): c is AuraVec3 => c !== null)) extras.colorOverLife = ramp;
  }
  return extras;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function hashSeed(nodeId: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < nodeId.length; i++) {
    h ^= nodeId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function nodeColor(node: EffectNodeLike): readonly [number, number, number] {
  const c = node.color;
  if (Array.isArray(c) && c.length >= 3) return [Number(c[0]), Number(c[1]), Number(c[2])];
  if (typeof c === "string" && c.startsWith("#") && c.length === 7) {
    // Hex colours are sRGB-encoded (three.js `Color` parity): the particle
    // program shades in linear HDR, so decode before it reaches the instance.
    return [
      srgbChannelToLinear(parseInt(c.slice(1, 3), 16) / 255),
      srgbChannelToLinear(parseInt(c.slice(3, 5), 16) / 255),
      srgbChannelToLinear(parseInt(c.slice(5, 7), 16) / 255)
    ];
  }
  if (typeof c === "string" && c !== "") {
    const [r, g, b] = parseAuraColor(c);
    return [r, g, b];
  }
  return COLOR_TABLE[node.materialMode ?? "soft-alpha"] ?? [1, 1, 1];
}

/** IEC 61966-2-1 sRGB → linear for one channel in [0, 1]. */
export function srgbChannelToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * §11 legacy `emitter: "fountain"` + `radius`/`height` → shape + velocity
 * preset: launch speed whose apex (under the emitter's gravity and drag)
 * reaches `height`, so the plume fills `[0, height]` above a `radius` disc
 * instead of collapsing to a ~0.3 m mound at the base (speed 1 m/s against
 * -1.2 m/s² gravity). A scalar `speed` scales the preset (default 1).
 */
export function fountainLaunchSpeed(height: number, gravity: number, drag: number, life: number): number {
  const g = Math.max(0, -gravity);
  if (!(height > 0)) return 0;
  if (g < 0.05) return height / Math.max(life, 0.1);
  const apex = (v0: number): number => {
    let y = 0;
    let v = v0;
    for (let i = 0; i < 1200 && v > 0; i++) {
      v = v * Math.max(0, 1 - drag / 60) - g / 60;
      y += v / 60;
    }
    return y;
  };
  let lo = 0;
  let hi = Math.sqrt(2 * g * height) * 3;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (apex(mid) < height) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** §8.3 sim backend: "gpu" forces it, "auto"/unset picks gpu past the CPU cap. */
const GPU_AUTO_THRESHOLD = 4096;
function simFor(node: EffectNodeLike, count: number): "cpu" | "gpu" {
  if (node.simulation === "gpu") return "gpu";
  if (node.simulation === "cpu") return "cpu";
  return count > GPU_AUTO_THRESHOLD ? "gpu" : "cpu";
}

/** 5.7.0: a live texture handle (`kind: "aura-texture-ref"`, e.g. `texture.data(...)` or `createFlipbookAtlas().texture`). */
export function liveTextureRef(value: unknown): AuraTextureRef | null {
  if (typeof value !== "object" || value === null) return null;
  const ref = value as { kind?: unknown; id?: unknown };
  return ref.kind === "aura-texture-ref" && typeof ref.id === "string" && ref.id.length > 0 ? (value as AuraTextureRef) : null;
}

/**
 * URL of a texture asset value: an `assets.x` ref (`{ kind: "aura-asset-ref", type: "texture", url }`), a
 * texture-like object with a `url`, or a plain URL string. Null when the value carries no URL.
 */
export function textureAssetUrl(value: unknown): string | null {
  if (typeof value === "string") return value.length > 0 ? value : null;
  if (typeof value === "object" && value !== null) {
    const url = (value as { url?: unknown }).url;
    if (typeof url === "string" && url.length > 0) return url;
  }
  return null;
}

/**
 * GU47 E-F: resolve an emitter `sprite`. Built-in names other than "soft-dot" sample their atlas sequence;
 * "soft-dot", an absent sprite, an unknown name or an atlas without a URL keep the analytic soft-dot, so
 * scenes that do not opt in lower byte-identically.
 */
export function lowerSprite(node: Pick<EffectNodeLike, "sprite" | "spriteColumns" | "spriteRows">): LoweredSprite | undefined {
  const sprite = node.sprite;
  if (typeof sprite === "string") {
    if (sprite === "soft-dot" || !isVfxBuiltinSprite(sprite)) return undefined;
    const layout = VFX_SPRITE_LAYOUT[sprite];
    return {
      kind: "builtin",
      name: sprite,
      columns: layout.columns,
      rows: layout.rows,
      frames: layout.frames,
      ...(layout.fps !== undefined ? { fps: layout.fps } : {}),
      ...(layout.loop ? { loop: true } : {})
    };
  }
  if (typeof sprite === "object" && sprite !== null) {
    const url = textureAssetUrl(sprite.atlas);
    if (!url) return undefined;
    const columns = Math.max(1, Math.round(node.spriteColumns ?? 1));
    const rows = Math.max(1, Math.round(node.spriteRows ?? 1));
    const frames = columns * rows;
    const frame = Math.min(frames - 1, Math.max(0, Math.floor(sprite.frame ?? 0)));
    return { kind: "texture", url, columns, rows, frames, frame };
  }
  return undefined;
}

/** Batch atlas key of a sprite: batches merge only when they sample the same texture. */
export function spriteAtlasKey(sprite: LoweredSprite): string {
  return sprite.kind === "builtin" ? `vfx:${sprite.name}` : `tex:${sprite.url}:${sprite.columns}x${sprite.rows}${sprite.atlasKey ? `:${sprite.atlasKey}` : ""}`;
}

/** Lower one scene node; `seed` overrides hashing (benchmark scenes pin it). */
export function lowerEffectNode(node: EffectNodeLike, seedOverride?: number): LoweredEffect {
  const nodeId = node.id ?? node.name ?? `effect-${node.effect ?? "none"}`;
  const effect = node.effect ?? "particles";
  const position = node.position ?? [0, 0, 0];

  switch (effect) {
    case "particles": {
      const materialMode = node.materialMode ?? "soft-alpha";
      const additive = ADDITIVE_MODES.has(materialMode);
      const blend: Blend = node.blend && VALID_BLENDS.has(node.blend) ? (node.blend as Blend) : additive ? "additive" : "alpha";
      const count = Math.max(1, Math.min(200000, Math.round(node.maxParticles ?? node.particleCount ?? 200)));
      const gravity = typeof node.gravity === "number" ? node.gravity : Array.isArray(node.gravity) ? node.gravity[1] ?? 0 : additive ? -1.2 : -0.6;
      const drag = node.drag ?? 0.12;
      const life = asRange(node.lifetime) ?? [1.2, 2.4];
      // §11: fountain + authored height → plume preset (scalar speed scales it).
      const plume = (node.emitter ?? "fountain") === "fountain" && typeof node.height === "number" && node.height > 0 && !Array.isArray(node.speed);
      const plumeSpeed = plume ? fountainLaunchSpeed(node.height!, gravity, drag, life[1]) * (typeof node.speed === "number" ? node.speed : 1) : 0;
      const speedScalar = typeof node.speed === "number" ? node.speed : node.emitter === "fountain" ? 3 : 1;
      const speedRange: readonly [number, number] = plume && plumeSpeed > 0
        ? [plumeSpeed * 0.85, plumeSpeed]
        : asRange(node.speed) ?? [speedScalar * 0.7, speedScalar];
      // GU47 E-F: an atlas sprite replaces the analytic soft-dot (own batch key, frame blend on multi-frame sequences).
      const sprite = lowerSprite(node);
      const atlasKey = sprite ? spriteAtlasKey(sprite) : "soft-dot";
      // 5.1 `stretch`: `{ mode: "velocity", factor }` forces velocity-stretched billboards, `{ mode: "none" }` forces
      // upright ones; absent keeps the `spark` material-mode default.
      const stretchMode = node.stretch?.mode;
      const stretchOn = stretchMode === "velocity" ? true : stretchMode === "none" ? false : materialMode === "spark";
      const stretchFactor = stretchMode === "velocity" && typeof node.stretch?.factor === "number" && Number.isFinite(node.stretch.factor) && node.stretch.factor >= 0
        ? node.stretch.factor
        : stretchOn ? 0.02 : 0;
      return {
        type: "emitter",
        nodeId,
        effect,
        consumer: "particle-pass",
        sim: simFor(node, count),
        batch: {
          blend,
          shading: "unlit",
          softDepth: node.softDistance !== undefined ? true : materialMode !== "spark",
          ...(node.softDistance !== undefined ? { softDistance: node.softDistance } : {}),
          ...(node.nearFade !== undefined ? { nearFade: node.nearFade } : {}),
          ...(node.maxScreen !== undefined && node.maxScreen > 0 ? { maxScreen: node.maxScreen } : {}),
          stretch: stretchOn,
          frameBlend: sprite?.kind === "builtin" && sprite.frames > 1,
          atlasKey,
          ...(node.lowRes === true ? { lowRes: true } : {})
        },
        ...(sprite ? { sprite } : {}),
        emitter: {
          // §6.2.2 material key — identical blend/atlas/flags merge into one
          // instanced draw in ProductionEffectSystem.feed.
          // Trailing bit: lowRes batches never merge with full-res ones.
          key: `eff.${blend}.${atlasKey}.${materialMode !== "spark"}.${materialMode === "spark"}${stretchOn !== (materialMode === "spark") ? `.st${stretchOn ? 1 : 0}` : ""}.${node.lowRes === true ? 1 : 0}${node.maxScreen !== undefined && node.maxScreen > 0 ? `.m${node.maxScreen}` : ""}`, 
          nodeId,
          origin: position,
          capacity: count,
          emissionRate: node.rate ?? node.emissionRate ?? (node.burst !== undefined ? 0 : count / 2.5),
          life,
          speed: speedRange,
          // Plume preset: tight column over the `radius` spawn disc.
          spread: node.spread ?? (node.emitter === "ambient" ? 1 : node.emitter === "swirl" ? 0.35 : plume ? 0.06 : 0.18),
          ...(typeof node.radius === "number" && node.radius > 0 ? { spawnRadius: node.radius } : {}),
          direction: node.direction ?? (node.emitter === "ambient" ? [0.15, 0.4, 0.1] : [0, 1, 0]),
          gravity,
          size: particleSizeRange(node.size) ?? (node.emitter === "ambient" ? [0.04, 0.1] : [0.05, 0.14]),
          color: nodeColor(node),
          alpha: materialMode === "smoke" ? 0.35 : 0.85,
          spin: node.emitter === "swirl" ? 2.4 : 0.6,
          stretch: stretchFactor,
          drag,
          seed: seedOverride ?? (node.seed ?? hashSeed(nodeId)),
          ...(node.prewarm !== undefined ? { prewarm: node.prewarm } : {}),
          ...(node.burst !== undefined ? { burst: node.burst } : {}),
          ...lowerEmitterExtras(node)
        }
      };
    }
    case "rain":
    case "snow": {
      assertWeatherTransformFields(node);
      // §8.2 procedural weather volume: a camera-following wrapped box
      // (ProceduralVolumeEmitter). The old CpuEmitter lowering spawned a
      // ~5 cm disc at the node origin firing straight down — a needle of
      // particles below the floor that no camera ever saw (zero-pixel
      // frames). `intensity` scales alpha + count, `density` scales count,
      // `wind` shears the fall, `speed` scales the fall velocity, and
      // `size`/`color`/`particleCount`/`seed` override the §14 preset.
      const isRain = effect === "rain";
      const intensity = Math.min(1, Math.max(0, node.intensity ?? 0.4));
      const density = Math.min(1, Math.max(0, node.density ?? 1));
      const wind = node.wind ?? [0, 0, 0];
      const speed = typeof node.speed === "number" && node.speed > 0 ? node.speed : 1;
      const base = isRain ? VOLUME_PRESETS.rain : VOLUME_PRESETS.snow;
      const size = particleSizeRange(node.size);
      const count = Math.max(200, Math.min(20000, Math.round(
        node.particleCount ?? node.maxParticles ?? (isRain ? 4000 : 2400) * (0.3 + intensity * 0.7) * (0.25 + density * 0.75)
      )));
      const volume: VolumeEmitterSpec = {
        ...base,
        extent: node.radius !== undefined && node.radius > 0
          ? [node.radius * 2, base.extent[1], node.radius * 2]
          : base.extent,
        fallVelocity: [
          base.fallVelocity[0] * speed + wind[0] * (isRain ? 1.6 : 0.5),
          base.fallVelocity[1] * speed * (0.6 + intensity * 0.8) + wind[1] * (isRain ? 0.4 : 0.1),
          base.fallVelocity[2] * speed + wind[2] * (isRain ? 1.6 : 0.5)
        ],
        alpha: base.alpha * (0.5 + intensity * 0.5),
        ...(size !== undefined ? { size: (size[0] + size[1]) / 2 } : {}),
        color: nodeColor(node),
        seed: seedOverride ?? (node.seed ?? hashSeed(nodeId))
      };
      return {
        type: "volume",
        nodeId,
        effect,
        consumer: "particle-pass",
        sim: "procedural",
        batch: {
          blend: "alpha",
          shading: "unlit",
          softDepth: true,
          stretch: isRain,
          frameBlend: false,
          atlasKey: isRain ? "streak" : "soft-dot",
          // snow and rain are camera-following world-size sprites: cap their on-screen size and fade them near the lens
          maxScreen: node.maxScreen !== undefined && node.maxScreen > 0 ? node.maxScreen : (isRain ? VOLUME_SPRITE_LIMITS.rain : VOLUME_SPRITE_LIMITS.snow).maxScreen,
          nearFade: node.nearFade !== undefined ? node.nearFade : (isRain ? VOLUME_SPRITE_LIMITS.rain : VOLUME_SPRITE_LIMITS.snow).nearFade,
          ...(node.lowRes === true ? { lowRes: true } : {})
        },
        volume,
        count
      };
    }
    case "flipbook-sprite": {
      // §6.2 flipbook-sprite: one upright sprite per instance, alive from
      // t = 0 (burst), frame = age · frameRate over the sheet (wrapping when
      // `loop`, the default). Atlas = built-in seeded `fireball` sheet
      // (FlipbookAtlas.ts) on `spriteColumns × spriteRows`. The old lowering
      // re-emitted 2 sprites/s at random rotation with frame 0 pinned and
      // sampled the soft-dot fallback, so both flipbooks drew as plain discs.
      const count = Math.max(1, Math.min(64, Math.round(node.particleCount ?? 1)));
      // GU47 E-F sheet source: `texture` asset (grid from spriteColumns × spriteRows), else a built-in
      // atlas `sprite` (its own grid), else the procedural fireball sheet (unchanged default).
      // A live handle (createFlipbookAtlas().texture) keys its batch by handle id and is sampled with no load.
      // `atlas` JSON (grid / manifest sequence / per-frame rects) overrides spriteColumns × spriteRows; a manifest
      // sequence also names its page texture when the node has no `texture`.
      const atlas: ResolvedFlipbookAtlas | undefined = node.atlas !== undefined ? resolveFlipbookAtlas(node.atlas) : undefined;
      const textureRef = liveTextureRef(node.texture);
      const textureUrl = textureRef ? `aura-texture-ref:${textureRef.id}` : textureAssetUrl(node.texture) ?? atlas?.pageUri ?? null;
      const pageTexture = Boolean(atlas?.pageUri) && !textureRef && textureAssetUrl(node.texture) === null;
      const builtin = !textureUrl ? lowerSprite({ sprite: typeof node.sprite === "string" ? node.sprite : undefined }) : undefined;
      const columns = atlas && !builtin ? atlas.columns : builtin ? builtin.columns : Math.max(1, Math.round(node.spriteColumns ?? 8));
      const rows = atlas && !builtin ? atlas.rows : builtin ? builtin.rows : Math.max(1, Math.round(node.spriteRows ?? 8));
      const gridFrames = columns * rows;
      // Frame count: an `atlas` JSON's own count, a built-in sheet's, else `frameCount` (pixel-vfx sheets) within the grid.
      const frames = atlas && !builtin
        ? atlas.frames
        : builtin
          ? builtin.frames
          : typeof node.frameCount === "number" && Number.isFinite(node.frameCount) && node.frameCount >= 1
            ? Math.min(gridFrames, Math.floor(node.frameCount))
            : gridFrames;
      const frameRate = node.frameRate ?? atlas?.fps ?? 24;
      const loop = node.loop ?? atlas?.loop ?? true;
      const stagger = flipbookFrameStagger(node.frameStagger);
      const blend: Blend = node.blend && VALID_BLENDS.has(node.blend) ? (node.blend as Blend) : "alpha";
      const sheetSeed = (node.seed ?? hashSeed(nodeId)) >>> 0;
      const sprite: LoweredSprite | undefined = textureUrl
        ? {
          kind: "texture", url: textureUrl, columns, rows, frames, frame: 0, ...(textureRef ? { ref: textureRef } : {}),
          ...(atlas?.rect ? { rect: atlas.rect } : {}), ...(atlas?.frameRects ? { frameRects: atlas.frameRects } : {}),
          ...(pageTexture ? { premultiplied: true as const } : {}), ...(atlas ? { atlasKey: atlas.key } : {})
        }
        : builtin;
      const atlasKey = sprite ? spriteAtlasKey(sprite) : `flipbook.${columns}x${rows}.${sheetSeed}`;
      return {
        type: "emitter",
        nodeId,
        effect,
        consumer: "particle-pass",
        sim: simFor(node, count),
        batch: {
          blend,
          shading: "unlit",
          softDepth: false,
          stretch: false,
          frameBlend: true,
          atlasKey,
          ...(node.maxScreen !== undefined && node.maxScreen > 0 ? { maxScreen: node.maxScreen } : {}),
          ...(node.lowRes === true ? { lowRes: true } : {})
        },
        ...(sprite ? { sprite } : {}),
        emitter: {
          key: `eff.${blend}.${atlasKey}.0.0.${node.lowRes === true ? 1 : 0}`,
          nodeId,
          origin: position,
          capacity: count,
          emissionRate: 0,
          burst: count,
          life: loop ? [1e9, 1e9] : [frames / Math.max(frameRate, 1e-3), frames / Math.max(frameRate, 1e-3)],
          speed: [0, 0],
          spread: 0,
          direction: [0, 1, 0],
          gravity: 0,
          size: particleSizeRange(node.size) ?? [1, 1],
          color: nodeColor(node),
          alpha: 1,
          spin: 0,
          stretch: 0,
          drag: 0,
          spawnRadius: 1e-6,
          seed: seedOverride ?? sheetSeed,
          flipbook: { frames, frameRate, loop, columns, rows, seed: sheetSeed, ...(stagger > 0 ? { stagger } : {}) },
          ...(node.prewarm !== undefined ? { prewarm: node.prewarm } : {})
        }
      };
    }
    case "pixel-vfx":
      return lowerPixelVfx(node, nodeId, seedOverride);
    case "gpu-compute-particles":
      return lowerGpuComputeParticles(node, nodeId);
    case "light-beam":
      return { type: "beam", nodeId, effect, consumer: "beam-pass", sim: "procedural" };
    case "lightCone":
    case "auroraRibbon":
      return { type: "beam", nodeId, effect, consumer: "beam-pass", sim: "procedural" };
    case "trail":
      return { type: "other", nodeId, effect, consumer: "ribbon-pass", sim: "none" };
    case "meshParticles":
      return { type: "other", nodeId, effect, consumer: "mesh-pass", sim: "none" };
    case "decal":
    // `effects.decal(spec)` and `decals.gpuPool().toNode()`: OBB decals drawn by the merged decal pass.
    case "gpu-decal":
    case "gpu-decal-pool":
      return { type: "other", nodeId, effect, consumer: "decal-pass", sim: "none" };
    case "fogVolume":
      return { type: "other", nodeId, effect, consumer: "scene-fog", sim: "none" };
    // Read by the scene compiler into the PRD-02 shadow system (compiler/shadows.ts), not by an effect pass.
    case "virtual-shadow-maps":
    case "shadow-atlas":
    case "ray-traced-shadows":
    case "contact-shadows":
      return { type: "other", nodeId, effect, consumer: "shadow-system", sim: "none" };
    case "fog":
    case "volumetric-fog":
    case "height-fog":
      return { type: "other", nodeId, effect, consumer: "scene-fog", sim: "none" };
    // `weather.wet`: drives the live atmosphere wetness.
    case "wetness":
      return { type: "other", nodeId, effect, consumer: "atmosphere", sim: "none" };
    // `effects.audioReactive`: per-frame uniform/texture writes (AudioReactiveDriver).
    case "audio-reactive":
      return { type: "other", nodeId, effect, consumer: "uniform-driver", sim: "none" };
    // `effects.underwater`: its optical post pass is mounted by the effect system.
    case "underwater":
      return { type: "other", nodeId, effect, consumer: "post", sim: "none" };
    case "bloom":
    case "indirect-light":
    case "ambient-occlusion":
    case "contact-occlusion":
    case "color-grade":
    case "anti-alias":
    case "outline":
    case "screen-space-reflections":
    case "depth-of-field":
    case "motion-blur":
    // The post bridge renders these display stages too (postBridge.ts reads
    // `vignette`, `film-grain` and `chromatic-aberration` nodes).
    case "vignette":
    case "film-grain":
    case "chromatic-aberration":
    case "god-rays":
    // Native display-space post effects (postBridge.ts nativePostEffects).
    case "pixelation":
    case "halftone":
    case "dot-screen":
    case "glitch":
    case "transition":
    case "lens-dirt":
    case "mask":
    case "clear-mask":
    case "afterimage":
      return { type: "other", nodeId, effect, consumer: "post", sim: "none" };
    // Read at mount by the production renderer's scene-lighting driver (compiler/sceneLighting.ts).
    case "clustered-lighting":
    case "global-illumination":
    case "lightmap-bake":
    case "radiance-cache":
    case "voxel-reflections":
      return { type: "other", nodeId, effect, consumer: "scene-lighting", sim: "none" };
    default:
      return { type: "other", nodeId, effect, consumer: "none", sim: "none", diagnostic: noConsumerDiagnostic(effect, nodeId) };
  }
}

/** Every effect value `lowerEffectNode` routes to a consumer (the default branch reports EFFECT_NO_CONSUMER). */
export const CONSUMED_EFFECT_VALUES: readonly string[] = Object.freeze([
  "particles", "rain", "snow", "flipbook-sprite", "pixel-vfx", "gpu-compute-particles", "light-beam", "lightCone",
  "auroraRibbon", "trail", "meshParticles", "decal", "gpu-decal", "gpu-decal-pool", "fogVolume", "fog", "volumetric-fog",
  "height-fog", "wetness", "contact-shadows", "virtual-shadow-maps", "shadow-atlas", "ray-traced-shadows",
  "clustered-lighting", "global-illumination", "lightmap-bake", "radiance-cache", "voxel-reflections", "audio-reactive", "underwater", "bloom", "indirect-light",
  "ambient-occlusion", "contact-occlusion", "color-grade", "anti-alias", "outline", "screen-space-reflections",
  "depth-of-field", "motion-blur", "vignette", "film-grain", "chromatic-aberration", "god-rays", "pixelation",
  "halftone", "dot-screen", "glitch", "transition", "lens-dirt", "mask", "clear-mask", "afterimage"
]);

function userDataRecord(node: EffectNodeLike, key: string): Readonly<Record<string, unknown>> | undefined {
  const value = node.userData?.[key];
  return value !== null && typeof value === "object" ? value as Readonly<Record<string, unknown>> : undefined;
}

/**
 * `effects.pixelVfx(preset)`: the builder bakes the preset's procedural flipbook into a live sheet texture
 * (`userData.auraPixelVfx.texture`); it plays as a camera-facing flipbook sprite of `size` metres at the node
 * position, sampled with nearest filtering so the pixel art stays crisp. Without a sheet texture (a worker-cloned
 * node) the procedural fireball sheet stands in and the EFFECT_PIXEL_VFX_SHEET_MISSING note is raised by the system.
 */
function lowerPixelVfx(node: EffectNodeLike, nodeId: string, seedOverride: number | undefined): LoweredEffect {
  const data = userDataRecord(node, "auraPixelVfx") ?? userDataRecord(node, "auraVfx") ?? node.userData ?? {};
  const columns = Math.max(1, Math.round(Number(data.columns ?? node.spriteColumns ?? 1)));
  const rows = Math.max(1, Math.round(Number(data.rows ?? node.spriteRows ?? 1)));
  const frameCount = Math.max(1, Math.round(Number(data.frameCount ?? columns * rows)));
  const fps = Number(data.fps ?? node.frameRate ?? 12);
  const size = typeof node.size === "number" ? node.size : typeof data.worldSize === "number" ? data.worldSize : 1;
  const flip = lowerEffectNode({
    ...node,
    effect: "flipbook-sprite",
    id: nodeId,
    texture: data.texture ?? node.texture,
    spriteColumns: columns,
    spriteRows: rows,
    frameCount,
    frameRate: Number.isFinite(fps) && fps > 0 ? fps : 12,
    size: [size, size],
    loop: data.loop === false ? false : node.loop !== false,
    blend: node.blend ?? "alpha"
  }, seedOverride);
  if (flip.type !== "emitter") return flip;
  // One authored sprite of `worldSize` metres: the 10 %-of-screen cap for drifting glow discs does not apply (0 = none).
  return { ...flip, effect: "pixel-vfx", batch: { ...flip.batch, atlasFilter: "nearest", maxScreen: node.maxScreen ?? 0 } };
}

/**
 * `effects.gpuParticles(options)`: a compute particle batch. Additive presets (sparks, magic) blend additively; smoke
 * and debris alpha-blend. Soft depth uses the preset's `softDepthFade` distance.
 */
function lowerGpuComputeParticles(node: EffectNodeLike, nodeId: string): LoweredComputeEffect {
  const data = userDataRecord(node, "auraGpuParticles") ?? node.userData ?? {};
  const preset = typeof data.preset === "string" ? data.preset : "sparks";
  const additive = preset === "sparks" || preset === "magic";
  const blend: Blend = node.blend && VALID_BLENDS.has(node.blend) ? (node.blend as Blend) : additive ? "additive" : "alpha";
  const softFade = typeof data.softDepthFade === "number" && data.softDepthFade > 0 ? data.softDepthFade : undefined;
  return {
    type: "compute",
    nodeId,
    effect: "gpu-compute-particles",
    consumer: "particle-pass",
    sim: "gpu",
    handleId: typeof data.handleId === "string" ? data.handleId : undefined,
    batch: {
      blend,
      shading: "unlit",
      softDepth: softFade !== undefined,
      ...(softFade !== undefined ? { softDistance: softFade } : {}),
      stretch: false,
      frameBlend: false,
      atlasKey: "soft-dot"
    }
  };
}
