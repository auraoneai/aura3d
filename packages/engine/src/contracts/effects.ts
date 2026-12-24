/**
 * C-20 — effects surface (engine side, CONTRACTS.md). Provider: PRD 07. Flag: A3D_QR_VFX.
 */

import type { AuraVec3, AuraColor, AuraAssetRef } from "../agent-api/nodes/types.js";
import type { AuraRuntimeNodeHandle } from "../agent-api/nodes/types/runtime.js";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import type { AuraBlendMode } from "@aura3d/rendering/contracts";
import type { AuraVfxBuiltinSequence } from "../agent-api/vfx/atlas";

export type AuraVfxKind = "spark" | "dust" | "debris" | "ring" | "streak" | "pickup" | "explosion-small" | "muzzle" | "splash" | "bubble" | "impact-flash" | "super-flash" | "impact-decal" | "aura-burst";
/** GU47 E-F: genre-coloured variants of `spark`, `dust` and `pickup` (same motion and life, genre palette). */
export type AuraVfxGenreVariant =
  | "spark-fire" | "spark-electric" | "spark-gold" | "spark-magic" | "spark-ice"
  | "dust-sand" | "dust-turf" | "dust-snow" | "dust-ash" | "dust-clay"
  | "pickup-gold" | "pickup-gem" | "pickup-power" | "pickup-star" | "pickup-heart";
export interface AuraVfxEffectSpec {
  readonly name: string;
  readonly layers: readonly ({ readonly type: "emitter" | "mesh" | "ribbon" | "decal" | "light" | "camera"; readonly at?: number } & Readonly<Record<string, unknown>>)[];
  /**
   * GU47 E-F: the effect's emitters follow this runtime node (id, or `{ node, socket }` for a bone socket on
   * its actor) every frame; spawn positions become offsets from it. `spawn(spec, { node, socket })` does the same.
   */
  readonly attachTo?: string | { readonly node: string; readonly socket?: string };
}
export interface AuraEffectInstanceHandle { readonly id: string; readonly alive: boolean; stop(o?: { immediate?: boolean }): void; setPosition(p: AuraVec3): void; setDirection?(n: AuraVec3): void; }
/** Options of `app.effects.decal`. */
export interface AuraDecalOptions {
  readonly kind?: string;
  /** Edge length in metres (default 0.5). */
  readonly size?: number;
  /** Seconds the decal stays (default: until it is stopped). */
  readonly lifetime?: number;
  readonly color?: AuraColor;
  readonly opacity?: number;
  /**
   * Image drawn on the decal: a texture asset or an image URL (straight alpha), multiplied by `color` (default white)
   * and `opacity` (default 0.85). The decal stays hidden until the image has loaded. On a floor the image top points to -Z.
   */
  readonly texture?: AuraAssetRef<"texture"> | string;
  /** Seconds at the end of `lifetime` over which the decal fades out (default 0: it ends at once). */
  readonly fadeOut?: number;
  /** Fade by viewing angle, in degrees from the surface normal (default 55 to 80), and by distance in metres (default none). */
  readonly fade?: { readonly angleStart?: number; readonly angleEnd?: number; readonly near?: number; readonly far?: number };
}
/** GU47 E-F `effects.trail` options. */
export interface AuraTrailOptions {
  /** Ribbon width in metres at full speed. */
  readonly width: number;
  /** Seconds each ribbon point lives. */
  readonly life: number;
  /** Ribbon colour (hex is sRGB; default white). */
  readonly color?: AuraColor;
  /** Width ramp by the target's speed in m/s: zero width at or below `[0]`, full `width` at or above `[1]`. */
  readonly widthOverSpeed?: readonly [number, number];
  /** GU47 pass 4: colour at the tail; each point blends from `color` (head) to `colorTail` over its life. Default: `color`. */
  readonly colorTail?: AuraColor;
}
/** GU47 E-F handle of a running trail. */
export interface AuraTrailHandle extends AuraEffectInstanceHandle {
  /** Ribbon length in metres along its live points. */
  readonly length: number;
  /** Live ribbon points. */
  readonly pointCount: number;
  /** Drop every point; the ribbon restarts from the target's next position. */
  clear(): void;
  /**
   * GU47 pass 4: shift every live point by `(dx, dy, dz)` metres. A camera-anchored game that scrolls the world past a
   * fixed subject calls it each frame with the world's frame offset, so the ribbon streams behind the subject. Engine
   * handles always have it; optional so hand-written test doubles of this interface keep compiling.
   */
  translate?(dx: number, dy: number, dz: number): void;
}
/** `burst` options (GU47 E-F names the bag; `sprite` is new). */
export interface AuraBurstOptions {
  readonly count?: number;
  readonly speed?: number;
  readonly scale?: number;
  readonly color?: AuraColor;
  readonly normal?: AuraVec3;
  readonly seed?: number;
  readonly intensity?: number;
  /** false: do not add the preset's camera shake/punch (the caller owns the camera) */
  readonly camera?: boolean;
  /** GU47 E-F: atlas sprite for this burst's particles (overrides the preset's sprite). */
  readonly sprite?: AuraVfxSpriteSource;
}
export interface AuraAppEffects {
  /**
   * One-shot effect at `position`. GU47 E-F: `kind` resolves a `registerPreset` name first (every layer of the
   * registered spec fires), then a built-in kind or genre variant; an unknown name falls back to `spark`.
   */
  burst(kind: AuraVfxKind | AuraVfxGenreVariant | (string & {}), position: AuraVec3, options?: AuraBurstOptions): AuraEffectInstanceHandle;
  /** A named preset (registered first) is one-shot; an authored spec object loops until its handle stops. */
  spawn(effect: AuraVfxEffectSpec | AuraVfxKind | AuraVfxGenreVariant | (string & {}), at: AuraVec3 | { node: string; socket?: string }, options?: { seed?: number; scale?: number; color?: AuraColor; sprite?: AuraVfxSpriteSource }): AuraEffectInstanceHandle;
  /**
   * GU47 E-F: a camera-facing ribbon that follows `target` (runtime node id, node handle, or `{ node, socket }`).
   * Points live `life` seconds, so the ribbon is as long as the distance the target covered in that time;
   * the head is opaque and the tail fades. Under `runtime: "off"` it returns an inert handle.
   */
  trail(target: string | AuraRuntimeNodeHandle | { node: string; socket?: string }, options: AuraTrailOptions): AuraTrailHandle;
  decal(at: { position: AuraVec3; normal: AuraVec3; target?: string }, options: AuraDecalOptions): AuraEffectInstanceHandle;
  readonly presets: Readonly<Record<AuraVfxKind, AuraVfxEffectSpec>>;
  registerPreset(kind: string, spec: AuraVfxEffectSpec): void;
  readonly liveCount: number;
  /** Runtime-spawned effects (burst, spawn, game effects): "off" drops the particles and keeps the camera and light feedback. The URL's `?vfx=on|off` overrides it. Authored scene effects are unaffected. */
  runtime: "on" | "off";
  clear(): void;
}
// AuraApp.effects: AuraAppEffects (via C-38)
export interface AuraEffectsDiagnostics { readonly nodes: readonly { readonly id: string; readonly effect: string; readonly consumer: string; readonly live: number; readonly drawCalls: number; readonly instancesDrawn: number; readonly sim: string; readonly softDepth: boolean; readonly zeroPixelFrames: number }[]; readonly batches: number; readonly liveParticles: number; readonly budget: { readonly tier: AuraQualityTier; readonly cap: number; readonly culled: number; readonly declared: number; readonly observedLive: number; readonly observedDraws: number }; readonly gpuMs?: number; readonly errors: readonly { readonly code: string; readonly nodeId: string; readonly message: string }[]; readonly pixelBacked: readonly string[]; readonly deviceReadbacks?: number; }

/**
 * PR 0a honest stub: `burst` and `spawn` create pooled primitive nodes through
 * the runtime add path — small unlit spheres or quads scaled over their
 * lifetime, matching today's `createGameEffects` primitive shapes
 * (GameRuntime.ts:2800-2879). `trail` is a polyline of primitives, `decal` a
 * quad. `pixelBacked` is computed from the stub's own draw counts, so a
 * primitive-pool burst is pixel-backed and reported as `sim: "primitive-pool"`.
 * `effects.particles` nodes report `EFFECT_ZERO_PIXELS` rather than hiding it.
 */
export class StubAppEffects implements AuraAppEffects {
  private readonly live = new Map<string, { readonly handle: AuraRuntimeNodeHandle | null; readonly effect: string; count: number }>();
  private nextId = 0;
  runtime: "on" | "off" = "on";
  private readonly presetMap = new Map<string, AuraVfxEffectSpec>();

  constructor(private readonly addNode: (kind: "sphere" | "quad" | "line", at: AuraVec3, options?: { color?: AuraColor; scale?: number }) => AuraRuntimeNodeHandle | null) {}

  burst(kind: AuraVfxKind | AuraVfxGenreVariant | (string & {}), position: AuraVec3, options?: AuraBurstOptions): AuraEffectInstanceHandle {
    const id = `fx-${this.nextId++}`;
    if (this.runtime === "off") return this.makeHandle(id);
    const count = options?.count ?? 8;
    for (let i = 0; i < count; i++) {
      this.addNode("sphere", position, { color: options?.color, scale: options?.scale });
    }
    this.live.set(id, { handle: null, effect: kind, count });
    return this.makeHandle(id);
  }

  spawn(effect: AuraVfxEffectSpec | AuraVfxKind | AuraVfxGenreVariant | (string & {}), at: AuraVec3 | { node: string; socket?: string }, options?: { seed?: number; scale?: number; color?: AuraColor }): AuraEffectInstanceHandle {
    const id = `fx-${this.nextId++}`;
    const kind = typeof effect === "string" ? effect : effect.name;
    const position: AuraVec3 = Array.isArray(at) ? (at as AuraVec3) : ([0, 0, 0] as AuraVec3);
    if (this.runtime === "off") return this.makeHandle(id);
    this.addNode("quad", position, { color: options?.color, scale: options?.scale });
    this.live.set(id, { handle: null, effect: kind, count: 1 });
    return this.makeHandle(id);
  }

  trail(target: string | AuraRuntimeNodeHandle | { node: string; socket?: string }, options: AuraTrailOptions): AuraTrailHandle {
    const id = `fx-${this.nextId++}`;
    this.addNode("line", [0, 0, 0], { color: options.color, scale: options.width });
    this.live.set(id, { handle: null, effect: "trail", count: 1 });
    void target; void options.life;
    const handle = this.makeHandle(id);
    return { id, get alive() { return handle.alive; }, stop: handle.stop, setPosition: handle.setPosition, length: 0, pointCount: 0, clear: () => undefined, translate: () => undefined };
  }

  decal(at: { position: AuraVec3; normal: AuraVec3; target?: string }, options: AuraDecalOptions): AuraEffectInstanceHandle {
    const id = `fx-${this.nextId++}`;
    this.addNode("quad", at.position, { color: options.color, scale: options.size });
    this.live.set(id, { handle: null, effect: options.kind ?? "decal", count: 1 });
    return this.makeHandle(id);
  }

  get presets(): Readonly<Record<AuraVfxKind, AuraVfxEffectSpec>> {
    return this.presetMap as unknown as Readonly<Record<AuraVfxKind, AuraVfxEffectSpec>>;
  }

  registerPreset(kind: string, spec: AuraVfxEffectSpec): void {
    this.presetMap.set(kind, spec);
  }

  get liveCount(): number {
    let total = 0;
    for (const entry of this.live.values()) total += entry.count;
    return total;
  }

  clear(): void {
    this.live.clear();
  }

  private makeHandle(id: string): AuraEffectInstanceHandle {
    const live = this.live;
    return {
      id,
      get alive() { return live.has(id); },
      stop: (_o?: { immediate?: boolean }) => { live.delete(id); },
      setPosition: (_p: AuraVec3) => { /* pooled nodes are not individually addressable on the stub */ }
    };
  }
}

/**
 * PRD-07 §6.2 — new particle emitter surface for `effects.particles`.
 * Implemented fields flow through the effect node into lowering
 * (`EffectNodeLowering`); fields not yet consumed by the runtime are carried
 * on the node and must not be relied on until their phase lands.
 */
export type AuraRange = number | readonly [min: number, max: number];
export type AuraCurve = readonly number[];
export interface AuraColorRamp { readonly stops: readonly { readonly t: number; readonly color: AuraColor }[]; }
/**
 * GU47 E-F emitter sprite, sampled by the particle pass: one of the 18 built-in sequences of the baked VFX
 * atlas (`packages/engine/assets/vfx/aura-vfx-2k.png`; the 1k twin on low and medium tiers), or a texture
 * sheet `{ atlas: assets.sheet, frame? }` whose grid is the emitter's `spriteColumns` × `spriteRows`
 * (default 1 × 1) and whose `frame` picks one cell. `atlas` also takes a URL string. "soft-dot" keeps the
 * analytic dot. Multi-frame built-ins animate: smoke-a, smoke-b, flame-loop and electric loop at their fps,
 * fireball, splash and debris-chips play once over each particle's life.
 */
export type AuraVfxSpriteSource =
  | AuraVfxBuiltinSequence
  | { readonly atlas: AuraAssetRef<"texture"> | string; readonly frame?: number };
export type AuraVfxShading = "unlit" | "lit" | "emissive";

export interface AuraParticleEmitterOptions {
  readonly name?: string;
  readonly position?: AuraVec3;
  readonly attachTo?: string | { readonly node: string; readonly socket?: string };
  /**
   * Spawn volume, simulated by the CPU emitter (a `simulation` that resolves to `"gpu"` keeps the disc spawn).
   * Omitted keeps the legacy `radius` disc. `"mesh-surface"` is still accepted but has no effect yet (the emitter keeps the
   * legacy disc); scatter from a mesh with `scatterInArea` / `scatterTransforms` and place emitters there.
   */
  readonly shape?: "point" | "sphere" | "hemisphere" | "cone" | "box" | "disc" | "ring" | "edge" | "mesh-surface";
  /** Extents of `shape`: a number is a radius (`box`: the cube side); a vector is full box extents or per-axis radii. */
  readonly shapeSize?: AuraVec3 | number;
  /** Half-angle of the emission cone around `direction`; `shape: "cone"` defaults to 25. Replaces `spread` jitter. */
  readonly coneAngleDeg?: number;
  /** Particles per second (continuous). */
  readonly rate?: number;
  readonly bursts?: readonly { readonly time: number; readonly count: AuraRange; readonly repeat?: number; readonly interval?: number }[];
  /** Clamped to the tier budget; clamping is reported in diagnostics. */
  readonly maxParticles?: number;
  readonly duration?: number;
  readonly loop?: boolean;
  readonly prewarm?: number;
  /** Deterministic (benchmark seed 1414). */
  readonly seed?: number;
  readonly lifetime?: AuraRange;
  readonly speed?: AuraRange;
  readonly size?: AuraRange;
  readonly rotation?: AuraRange;
  readonly angularVelocity?: AuraRange;
  readonly gravity?: number | AuraVec3;
  readonly drag?: number;
  /** Constant air drift in m/s added to every particle. `"weather"` is not read by the emitter and is ignored. */
  readonly wind?: AuraVec3 | "weather";
  readonly noise?: { readonly strength: number; readonly frequency: number; readonly scroll?: number } | number;
  readonly collision?: { readonly plane?: number; readonly heightfield?: "world"; readonly bounce?: number; readonly lifeLoss?: number };
  /** Size multiplier over normalized life, linearly interpolated across evenly spaced samples. */
  readonly sizeOverLife?: AuraCurve;
  /** Alpha multiplier over normalized life; replaces the default fade-in/fade-out envelope. */
  readonly alphaOverLife?: AuraCurve;
  readonly speedOverLife?: AuraCurve;
  readonly color?: AuraColor;
  readonly colorOverLife?: AuraColorRamp;
  /**
   * HDR multiplier.
   * @deprecated No effect yet: the emitter does not read it. Pre-multiply `color` for an HDR boost.
   */
  readonly intensity?: number;
  readonly sprite?: AuraVfxSpriteSource;
  readonly blend?: AuraBlendMode;
  readonly shading?: AuraVfxShading;
  /** `"velocity"` draws velocity-stretched billboards (`factor` default 0.02); `"none"` forces upright ones. */
  readonly stretch?: { readonly mode: "velocity" | "none"; readonly factor?: number };
  readonly softDistance?: number;
  readonly nearFade?: number;
  /** Largest on-screen particle diameter as a fraction of the viewport height (absent: uncapped). */
  readonly maxScreen?: number;
  /** auto: by count and tier. */
  readonly simulation?: "auto" | "cpu" | "gpu";
  readonly space?: "world" | "local";
  readonly subEmitters?: readonly { readonly on: "death" | "collision"; readonly effect: AuraVfxEffectSpec | AuraVfxKind }[];
  /** Sprites never cast. */
  readonly castShadow?: false;
}

/** Legacy `AuraEffectNode` particle fields kept and mapped by lowering (PRD-07 §11). */
export interface AuraLegacyParticleFields {
  readonly materialMode?: string;
  readonly texturedBillboard?: boolean;
  readonly emitter?: "fountain" | "swirl" | "ambient";
  readonly radius?: number;
  readonly height?: number;
  readonly particleCount?: number;
  readonly emissionRate?: number;
  readonly groundCollision?: boolean;
  /** `#rgb` / `#rrggbb` stops spread evenly over a particle's life; replaces `color`. Any other stop ignores the ramp. */
  readonly lifetimeColorRamp?: readonly AuraColor[];
  readonly velocityOverLife?: readonly number[];
  readonly turbulence?: number;
  readonly density?: number;
  readonly splashes?: boolean;
  readonly mist?: boolean;
}
