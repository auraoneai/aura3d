/**
 * §7.6 Juice facade — one `fire(event)` maps a game event to synchronized fx,
 * sound, shake, punch, hit-stop, flash/vignette and rumble through each owning
 * contract (C-22 camera layers, C-23 session time, C-05 output overlay,
 * §6.7 fx layer, Haptics). It never reports feedback it could not observe:
 * after a shake/punch trigger, `app.camera.evidence().layers` is read and
 * `shake: "applied" | "not-applied"` is recorded in the juice section.
 */
import type { EaseName } from "../util/ease.js";
import type { TweenEngine, TweenHandle, TweenableNode, TweenOptions } from "./tween.js";

/** A world-space point or direction, as an `[x, y, z]` tuple or an `{ x, y, z }` object. Juice and fx calls accept either. */
export type Vec3Like = readonly [number, number, number] | { readonly x: number; readonly y: number; readonly z: number };

/**
 * The built-in particle burst styles. Each has a preset shape, colour, speed and lifetime in `FX_PRESETS`; pass
 * one to `fx.burst` or name it in a juice preset's `fx.kind`.
 */
export type GameFxKind =
  | "spark" | "dust" | "debris" | "ring" | "streak"
  | "pickup" | "explosion-small" | "muzzle" | "splash" | "bubble";

/**
 * The part of a particle layer that Juice needs: `burst`, a live particle count and a backend name. `game.fx`
 * satisfies it, and so does the result of `createFxParticlePass`.
 */
export interface GameFxLayerLike {
  /**
   * Spawn `count` particles (default 12) of `kind` at `position`. `speed` is in m/s, `color` is `#rrggbb`, `normal` is
   * the direction to spray along (default up) and `seed` makes the burst repeatable.
   */
  burst(kind: GameFxKind, position: Vec3Like, options?: { count?: number; speed?: number; color?: string; normal?: Vec3Like; seed?: number }): void;
  readonly liveCount: number;
  readonly backend: string;
}

/**
 * The feedback one game event triggers: any mix of particles, a sound cue, camera shake, camera punch, hit-stop,
 * screen flash, vignette and gamepad rumble. Leave a field out to skip that channel. Written by hand as the
 * values of `createGame({ juice })`.
 * @example
 * ```ts
 * import { primitives, scene } from "@aura3d/engine";
 * import { createGame } from "@aura3d/engine/game";
 *
 * const game = createGame({
 *   id: "arena", target: "#game",
 *   scene: () => scene().add(primitives.box({ name: "player" })),
 *   juice: {
 *     hit: { fx: { kind: "spark", count: 16, color: "#ffd27a" }, shake: 0.4, hitStop: 0.06, flash: { color: "#ffffff", peak: 0.3 } },
 *     pickup: { fx: { kind: "pickup" }, rumble: { ms: 40, weak: 0.5 } }
 *   }
 * });
 * game.juice.fire("hit", { position: [0, 1, 0], strength: 0.8 });
 * ```
 */
export interface JuicePreset<TCue extends string = string> {
  /** Particle burst at the event position. `count` (default 12) is multiplied by the event strength; `speed` is in m/s. */
  readonly fx?: { readonly kind: GameFxKind; readonly count?: number; readonly color?: string; readonly speed?: number };
  /** Name of the sound cue to play, one of the cues given to `createGame({ sound })`. */
  readonly cue?: TCue;
  /** Camera shake trauma to add, 0 to 1, multiplied by the event strength. Reduced motion scales it to a quarter. */
  readonly shake?: number;
  /**
   * Camera punch: a field-of-view kick in degrees and a dolly along the view axis in world units, both multiplied by
   * the event strength (and halved under reduced motion). `ms` is forwarded unchanged as the camera punch layer's
   * `release` value, which the engine camera reads in seconds.
   */
  readonly punch?: { readonly fovDeg?: number; readonly dolly?: number; readonly ms?: number };
  /**
   * Seconds to freeze the simulation. Not scaled by strength or reduced motion. With `actors` on the event, only
   * those actors freeze.
   */
  readonly hitStop?: number;
  /**
   * Full-screen flash of `color` (`#rrggbb`) starting at opacity `peak` (default 0.5) and fading out over `ms`
   * (default 120). Under reduced flash it is capped at 0.15, drawn as an edge vignette, and limited to three per second.
   */
  readonly flash?: { readonly color: string; readonly peak?: number; readonly ms?: number };
  /**
   * Edge vignette pulse starting at opacity `amount` and fading out over `ms` (default 180). `color` (`#rrggbb`) defaults to white.
   */
  readonly vignette?: { readonly amount: number; readonly ms?: number; readonly color?: string };
  /** Gamepad or phone vibration for `ms` milliseconds. `strong` and `weak` are 0 to 1; one intensity is used, `strong` first. */
  readonly rumble?: { readonly ms: number; readonly strong?: number; readonly weak?: number };
}

/**
 * The table of game events and the feedback each one triggers: event name to {@link JuicePreset}. This is the
 * `juice` option of `createGame`, and its keys become the event names `juice.fire` accepts.
 */
export type JuiceEventMap<TEvent extends string, TCue extends string> = Readonly<Record<TEvent, JuicePreset<TCue>>>;

/** One active camera layer as the camera reports it: its id and its current strength, where 0 means it is having no effect. */
export interface JuiceCameraLayerEvidence {
  readonly id: string;
  readonly energy: number;
}

/**
 * The camera surface Juice drives: a shake layer, a punch layer and a report of which layers are active. The
 * engine's `app.camera` satisfies it.
 */
export interface JuiceCamera {
  readonly shake: { add(amount: number): void };
  readonly punch: { trigger(o: { fov?: number; dolly?: number; attack?: number; hold?: number; release?: number }): void };
  evidence(): { readonly layers: readonly JuiceCameraLayerEvidence[] };
}

/**
 * The session surface Juice drives: the accessibility flags it reads and the time controls it calls.
 * `game.session` satisfies it.
 */
export interface JuiceSession {
  readonly reducedMotion: boolean;
  readonly reducedFlash: boolean;
  hitStop(seconds: number, options?: { actors?: readonly string[] }): void;
  slowMo(scale: number, ms: number, options?: { ease?: EaseName | string }): void;
}

/** §7.8 overlay driver (juice/overlay.ts) — keeps backend + amounts. */
export interface JuiceOverlayDriver {
  /** Flash the whole screen with `color` (`#rrggbb`) at opacity `peak`, decaying to nothing over `ms` milliseconds. */
  flash(color: string, peak: number, ms: number): void;
  /** Pulse an edge vignette at opacity `amount`, decaying over `ms` milliseconds. `color` defaults to white. */
  vignette(amount: number, ms: number, color?: string): void;
  /**
   * Cover the screen with `color` (default white) at opacity `to01` for `ms` milliseconds, then clear it and resolve.
   * The cover is set at once, not ramped; `to01` of 0 clears it immediately.
   */
  fade(to01: number, ms: number, color?: string): Promise<void>;
  /** How the overlay is being drawn: a DOM element, the renderer's output overlay, or not at all. */
  readonly backend: "dom" | "shader" | "none";
}

/** A function that starts a vibration and may report which device carried it. `createRumbleDriver()` returns one. */
export interface JuiceRumble {
  (options: { ms: number; strong?: number; weak?: number }): { readonly via: string } | void;
}

/**
 * Everything {@link createJuice} wires together. `createGame` builds this for you; fill it in by hand only when
 * running Juice without a game shell.
 */
export interface JuiceDeps<TEvent extends string = string, TCue extends string = string> {
  /** The event table: what `fire(name)` triggers. */
  readonly events: JuiceEventMap<TEvent, TCue>;
  readonly camera: JuiceCamera;
  readonly session: JuiceSession;
  readonly fx: GameFxLayerLike;
  readonly overlay: JuiceOverlayDriver;
  /** Runs `squash` and `tween`. The owner must call its `tick` every frame. */
  readonly tweens: TweenEngine;
  /** Plays a preset's `cue`. Without it cues are skipped silently. */
  readonly sound?: { cue(cue: TCue): void };
  /** Starts a preset's `rumble`. Without it rumble is skipped silently. */
  readonly rumble?: JuiceRumble;
  /** Injectable clock for tests (seconds). */
  readonly now?: () => number;
}

/** How often one juice event has fired since the Juice was created, and the strength of its latest firing. */
export interface JuiceSnapshotEvent {
  readonly fired: number;
  readonly lastStrength?: number;
}

/** What Juice has observably done so far, for tests and evidence capture. From `juice.snapshot()`. */
export interface JuiceSnapshot {
  /** How flashes and vignettes are drawn: a DOM layer, the renderer's output overlay, or not at all. */
  readonly backend: "dom" | "shader" | "none";
  /** Whether the camera reported an active layer right after the latest shake or punch. `"none"` until one is requested. */
  readonly shake: "applied" | "not-applied" | "none";
  /** The device the latest rumble was routed to, or `"none"`. */
  readonly rumbleVia: string;
  /** Fire counts keyed by event name. Events that never fired are absent. */
  readonly events: Readonly<Partial<Record<string, JuiceSnapshotEvent>>>;
  /** Flashes skipped by the reduced-flash limit of three per second. */
  readonly droppedFlashes: number;
}

/**
 * The feedback driver of a game: `fire` a named event to trigger its whole preset, or call one channel directly.
 * `game.juice` is one.
 */
export interface Juice<TEvent extends string = string> {
  /**
   * Trigger every channel of the event's preset. `strength` (default 1) scales the particle count, shake and punch;
   * `position` places the particles (default the origin); `actors` limits the hit-stop to those actors. An event
   * missing from the table logs a warning and does nothing.
   */
  fire(event: TEvent, at?: { position?: Vec3Like; strength?: number; actors?: readonly string[] }): void;
  /** Add camera shake trauma (0 to 1). Reduced motion scales it to a quarter; zero or less does nothing. */
  shake(trauma: number): void;
  /**
   * Kick the camera's field of view by `fovDeg` degrees and dolly it `dolly` world units, halved under reduced motion.
   * `ms` is forwarded unchanged as the punch layer's `release` value, which the engine camera reads in seconds.
   */
  punch(options: { fovDeg?: number; dolly?: number; ms?: number }): void;
  /** Freeze the simulation for `seconds`, or only the listed `actors`. Not reduced by the reduced-motion setting. */
  hitStop(seconds: number, options?: { actors?: readonly string[] }): void;
  /** Run the simulation at `scale` (1 is normal speed) for `ms` milliseconds. */
  slowMo(scale: number, ms: number): void;
  /**
   * Flash the screen with `color` (`#rrggbb`) at opacity `peak` (default 0.5), fading out over `ms` (default 120).
   * Under reduced flash the peak is capped at 0.15, an edge vignette is drawn in its place, and more than three per
   * second are dropped.
   */
  flash(color: string, options?: { peak?: number; ms?: number }): void;
  /** Pulse an edge vignette at opacity `amount`, fading out over `ms` (default 180). */
  vignettePulse(options: { amount: number; ms?: number; color?: string }): void;
  /**
   * Cover the screen with `color` (`#rrggbb`, default white) at opacity `to01` for `ms` milliseconds (default 200), then
   * clear it and resolve. The cover is set at once, not ramped, and `to01` of 0 clears it immediately. Only the
   * renderer overlay draws it; the DOM overlay backend does not.
   */
  fade(to01: number, options?: { ms?: number; color?: string }): Promise<void>;
  /** Vibrate the gamepad or phone for `ms` milliseconds at `strong` or `weak` intensity (0 to 1). */
  rumble(options: { ms: number; strong?: number; weak?: number }): void;
  /**
   * Squash a node along one axis (default `"y"`) by `amount` (default 0.2, a fifth of its scale), then ease it back
   * with a slight overshoot, taking `ms` (default 140) in total. Returns the handle of the squash half.
   */
  squash(node: TweenableNode, options?: { amount?: number; ms?: number; axis?: "x" | "y" | "z" }): TweenHandle;
  /** Animate numeric fields of an object, or the position, rotation or scale of a node. See `TweenEngine.tween`. */
  tween<T extends object>(target: T | TweenableNode, to: Partial<Record<string, number | readonly number[]>>, options: TweenOptions): TweenHandle;
  /** What has fired and how it was delivered, for tests and evidence. */
  snapshot(): JuiceSnapshot;
}

const SHAKE_REDUCED = 0.25;
const PUNCH_REDUCED = 0.5;
const REDUCED_FLASH_PEAK = 0.15;
const REDUCED_FLASH_MAX_PER_SECOND = 3;

/**
 * Builds the feedback driver from its parts. `createGame` already does this and exposes the result as
 * `game.juice`; call it yourself only to run Juice without a game shell, in which case you must tick the tween
 * engine each frame. It holds no timers of its own and has nothing to dispose.
 * @example
 * ```ts
 * import { createJuice, createOverlayDriver, createRumbleDriver, createTweenEngine, type GameFxLayerLike, type JuiceCamera, type JuiceSession } from "@aura3d/engine/game";
 *
 * function wireJuice(camera: JuiceCamera, session: JuiceSession, fx: GameFxLayerLike) {
 *   const tweens = createTweenEngine();
 *   const juice = createJuice({
 *     events: { hit: { fx: { kind: "spark", count: 16 }, shake: 0.4, hitStop: 0.06 } },
 *     camera, session, fx, tweens, rumble: createRumbleDriver(),
 *     overlay: createOverlayDriver({ domElement: document.querySelector<HTMLElement>("#flash") })
 *   });
 *   return { juice, update: (dt: number) => tweens.tick(dt) };
 * }
 * console.log(wireJuice);
 * ```
 */
export function createJuice<TEvent extends string = string, TCue extends string = string>(
  deps: JuiceDeps<TEvent, TCue>
): Juice<TEvent> {
  const now = deps.now ?? (() => Date.now() / 1000);
  const fired = new Map<string, JuiceSnapshotEvent>();
  let shakeState: "applied" | "not-applied" | "none" = "none";
  let rumbleVia = "none";
  let droppedFlashes = 0;
  const flashTimes: number[] = [];

  /** True when the camera actually carried the layer (energy > 0). */
  function observeCamera(): "applied" | "not-applied" {
    return deps.camera.evidence().layers.some((l) => l.energy > 0) ? "applied" : "not-applied";
  }

  const juice: Juice<TEvent> = {
    fire(event, at) {
      const preset = deps.events[event];
      if (!preset) {
        console.warn(`[game/juice] undefined juice event "${String(event)}"`);
        return;
      }
      const strength = at?.strength ?? 1;
      fired.set(event, { fired: (fired.get(event)?.fired ?? 0) + 1, lastStrength: strength });
      if (preset.fx) {
        deps.fx.burst(preset.fx.kind, at?.position ?? [0, 0, 0], {
          count: Math.round((preset.fx.count ?? 12) * strength),
          color: preset.fx.color,
          speed: preset.fx.speed
        });
      }
      if (preset.cue !== undefined) deps.sound?.cue(preset.cue);
      if (preset.shake !== undefined && preset.shake > 0) juice.shake(preset.shake * strength);
      if (preset.punch) juice.punch({
        fovDeg: preset.punch.fovDeg !== undefined ? preset.punch.fovDeg * strength : undefined,
        dolly: preset.punch.dolly !== undefined ? preset.punch.dolly * strength : undefined,
        ms: preset.punch.ms
      });
      if (preset.hitStop !== undefined && preset.hitStop > 0) juice.hitStop(preset.hitStop, { actors: at?.actors });
      if (preset.flash) juice.flash(preset.flash.color, { peak: preset.flash.peak, ms: preset.flash.ms });
      if (preset.vignette) juice.vignettePulse(preset.vignette);
      if (preset.rumble) juice.rumble(preset.rumble);
    },

    shake(trauma) {
      const t = deps.session.reducedMotion ? trauma * SHAKE_REDUCED : trauma;
      if (t <= 0) return;
      deps.camera.shake.add(t);
      shakeState = observeCamera();
    },

    punch(options) {
      const k = deps.session.reducedMotion ? PUNCH_REDUCED : 1;
      deps.camera.punch.trigger({
        fov: options.fovDeg !== undefined ? options.fovDeg * k : undefined,
        dolly: options.dolly !== undefined ? options.dolly * k : undefined,
        release: options.ms
      });
      shakeState = observeCamera();
    },

    hitStop(seconds, options) {
      // Timing, not motion — no reduced-motion scaling (§6.6).
      deps.session.hitStop(seconds, { actors: options?.actors });
    },

    slowMo(scale, ms) {
      deps.session.slowMo(scale, ms);
    },

    flash(color, options) {
      const peak = options?.peak ?? 0.5;
      const ms = options?.ms ?? 120;
      if (deps.session.reducedFlash) {
        // WCAG 2.3.1: cap peak at 0.15 and ≤3 flashes/s; an edge vignette
        // stands in for a full-screen flash.
        const t = now();
        while (flashTimes.length && t - flashTimes[0] > 1) flashTimes.shift();
        if (flashTimes.length >= REDUCED_FLASH_MAX_PER_SECOND) {
          droppedFlashes++;
          return;
        }
        flashTimes.push(t);
        deps.overlay.vignette(Math.min(peak, REDUCED_FLASH_PEAK), ms, color);
        return;
      }
      deps.overlay.flash(color, peak, ms);
    },

    vignettePulse(options) {
      deps.overlay.vignette(options.amount, options.ms ?? 180, options.color);
    },

    fade(to01, options) {
      return deps.overlay.fade(to01, options?.ms ?? 200, options?.color);
    },

    rumble(options) {
      const r = deps.rumble?.(options);
      if (r) rumbleVia = r.via;
    },

    squash(node, options) {
      const amount = options?.amount ?? 0.2;
      const ms = options?.ms ?? 140;
      const axis = options?.axis ?? "y";
      const base = Array.isArray(node.scale) ? node.scale : [node.scale, node.scale, node.scale];
      const squashed = [...base];
      const idx = axis === "x" ? 0 : axis === "y" ? 1 : 2;
      squashed[idx] = base[idx] * (1 - amount);
      const generation = deps.tweens.cancelGeneration;
      const first = deps.tweens.tween(node, { scale: squashed as readonly number[] }, { duration: ms / 2000, ease: "quadOut" });
      void first.done.then(() => {
        // Reset/disposal may cancel this tween, or cancel the pool after its
        // promise resolved but before this continuation runs. Do not create a
        // stale return tween in either case.
        if (first.cancelled || deps.tweens.cancelGeneration !== generation) return;
        deps.tweens.tween(node, { scale: base as readonly number[] }, { duration: ms / 2000, ease: "backOut" });
      });
      return first;
    },

    tween(target, to, options) {
      return deps.tweens.tween(target, to, options);
    },

    snapshot() {
      return {
        backend: deps.overlay.backend,
        shake: shakeState,
        rumbleVia,
        events: Object.fromEntries(fired) as Partial<Record<string, JuiceSnapshotEvent>>,
        droppedFlashes
      };
    }
  };
  return juice;
}
