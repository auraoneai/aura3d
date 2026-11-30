/**
 * C-24 — GameShell, Session, HUD, Touch, capture context (CONTRACTS.md). Provider: PRD 09.
 * Flag: A3D_QR_GAME. The stub lives in `./stubs/game.ts`.
 */

import type { AuraVec3, AuraSceneSnapshot } from "../agent-api/nodes/types.js";
import type { AuraApp } from "../agent-api/nodes/types/runtime.js";
import type { GameAudio } from "../game/GameAudio";

/**
 * Where a game is in its life: `booting` and `loading` before play, `title` at the start screen, `playing`, `paused`,
 * `results` after a run, `transitioning` during a scene swap, `context-lost` while the graphics device is gone, and
 * `disposed` at the end.
 */
export type GameSessionState = "booting" | "loading" | "title" | "playing" | "paused" | "results" | "transitioning" | "context-lost" | "disposed";
export type PauseReason = "user" | "blur" | "visibility" | "menu" | "context-lost";
export interface TransitionSpec { readonly kind: "fade" | "cut" | "wipe"; readonly ms?: number; readonly color?: string; }
/**
 * The running state of a game, as `game.session`: its state, pause control, time scale, slow motion, hit-stop and the
 * player's accessibility flags. `scaledDt(rawDt, actorId?)` is the time step to simulate with (0 while frozen);
 * `on(event, cb)` returns an unsubscribe function. `seed` comes from `?seed=` (default 0).
 */
export interface GameSession { readonly state: GameSessionState; readonly paused: boolean; readonly timeScale: number; readonly simTime: number; readonly seed: number; readonly reducedMotion: boolean; readonly reducedFlash: boolean; readonly highContrast: boolean; pause(reason?: PauseReason): void; resume(): void; setTimeScale(scale: number, o?: { rampMs?: number }): void; hitStop(seconds: number, o?: { actors?: readonly string[] }): void; slowMo(scale: number, ms: number, o?: { ease?: string }): void; scaledDt(rawDt: number, actorId?: string): number; isFrozen(actorId?: string): boolean; on(event: "state" | "pause" | "resume" | "settings", cb: (s: GameSession) => void): () => void; }
/**
 * The screens around the game, as `game.shell`: `showResults(values)` shows an end-of-run screen and resolves with the
 * button chosen; `transition(run, spec)` covers a scene change with a fade; `track(promise, weight)` and
 * `setLoadingProgress(fraction, label)` drive a loading indicator; `openMenu` pauses with reason `menu` and
 * `closeMenus` releases it.
 */
export interface GameShell { readonly state: GameSessionState; showResults(values: Readonly<Record<string, number>>): Promise<"retry" | "title" | "next">; transition<T>(run: () => T | Promise<T>, spec?: TransitionSpec): Promise<T>; openMenu(id: "pause" | "settings" | "about"): void; closeMenus(): void; setLoadingProgress(fraction: number, label?: string): void; track(promise: Promise<unknown>, weight: number): void; }
export type GameShellLayout = "full-bleed" | "letterbox-16x9" | "letterbox-4x3";
export interface HudWidgetSpec { readonly id: string; readonly kind: string; readonly anchor: "top-left" | "top" | "top-right" | "left" | "center" | "right" | "bottom-left" | "bottom" | "bottom-right"; readonly label?: string; }
/**
 * The heads-up display, as `game.hud`: `set(id, value)` updates a widget, `banner` and `toast` show messages,
 * `damageNumber` floats a number at a world position, and `snapshot()` reports each widget's value and screen
 * coverage. Without a `hud` option (or outside a browser) it only records values.
 */
export interface Hud { set(id: string, value: unknown): void; banner(text: string, o?: { holdMs?: number; style?: string }): Promise<void>; toast(text: string, o?: { ms?: number }): void; damageNumber(value: number, world: AuraVec3, o?: { color?: string; crit?: boolean }): void; setVisible(v: boolean): void; snapshot(): { readonly widgets: readonly { readonly id: string; readonly value: unknown; readonly screenFraction: number }[] }; dispose(): void; }
export interface HudMountOptions { readonly theme?: "arcade-neon" | "motorsport" | "sports-broadcast" | "sci-fi-telemetry" | "fighting" | "tabletop" | "plain" | Readonly<Record<`--a3g-${string}`, string>>; readonly widgets: readonly HudWidgetSpec[]; readonly maxScreenFraction?: number; }
export type TouchPreset = "twin-stick" | "dpad-2btn" | "dpad-4btn" | "steer-pedals" | "aim-drag" | "flight" | "lane-swipe" | "flippers";
/**
 * On-screen touch controls, as `game.touch` (`null` when the `touch` option is absent or there is no DOM).
 * `setVisible` shows or hides them; `dispose` removes them.
 */
export interface TouchControls { readonly visible: boolean; setVisible(v: boolean): void; dispose(): void; }
export type GameFxKind = "spark" | "dust" | "debris" | "ring" | "streak" | "pickup" | "explosion-small" | "muzzle" | "splash" | "bubble";
/**
 * The built-in particle layer, as `game.fx`. `burst(kind, position, options)` spawns up to `count` particles (default
 * 12) of a preset kind at a world position; `liveCount` is how many are alive. On the `"primitive-pool"` backend that
 * `createGame` uses, `trail` throws.
 */
export interface GameFxLayer { burst(kind: GameFxKind, position: AuraVec3, o?: { count?: number; speed?: number; color?: string; normal?: AuraVec3; seed?: number }): void; trail(target: string, o: { width: number; life: number; color?: string }): { stop(): void }; readonly liveCount: number; readonly backend: "primitive-pool" | "particle-pass"; }
/**
 * What the page URL asked for, as `game.capture`: `mode` is `"scenario"` when any of `?scenario=`, `?seed=`,
 * `?freezeAt=` or `?cameraPose=` is present and `"play"` otherwise. `seed` and `freezeAt` are numbers parsed from the
 * URL. When the game's `scenarios` option has an entry named by `scenario`, its `setup` runs after the first presented
 * frame.
 */
export interface CaptureContext { readonly mode: "play" | "scenario"; readonly scenario?: string; readonly seed?: number; readonly freezeAt?: number; readonly cameraPose?: string; }
export interface GameScenario { readonly description: string; setup(game: unknown /* Game */): void | Promise<void>; }
/**
 * The object published as `window.__AURA3D_GAME__` for test tools: the route, the session `state`, the frame counter,
 * when the first frame was presented and when the session started (both in epoch milliseconds). A page is ready for
 * capture when `state` is `"playing"`. The object is frozen and replaced on each change. The live `app`, `scene` and
 * `session` handles are attached as non-enumerable properties, so serialising the beacon leaves them out.
 */
export interface GameBeacon { readonly route: string; readonly state: GameSessionState; readonly frame: number; readonly firstFrameAt: number | null; readonly sessionStartedAt: number; /** Live mounted app (snapshotForAudit + budget lanes read app.scene / app.diagnostics()); absent before mount. */ readonly app?: { readonly scene?: unknown; diagnostics?: () => Record<string, unknown> }; readonly scene?: unknown; readonly session?: unknown; }
// window.__AURA3D_GAME__: GameBeacon; readiness: window.__AURA3D_GAME__?.state === "playing"
// window.__AURA3D_GAME_EVIDENCE__[route]: lazy getter object with sections session/sound/juice/hud/perf/capture (+ route sections)
/** Worker request accepted by `createGame`. With `createWorker` the game renders in that worker while its loop stays on the main thread (K2); `fallback: "main-thread"` alone runs the game on the main thread. */
export interface AuraGameWorkerOptions { readonly createWorker?: (() => Worker) | undefined; readonly fallback?: "error" | "main-thread" | undefined; readonly disposeTimeoutMs?: number | undefined; }
/**
 * The engine-contract options of `createGame`: a unique `id`, the `target` element, a `scene` factory, and optional
 * `hud`, `touch`, `sound` (cue map), `juice` (event presets) and `qualityRebuild.flags`. `@aura3d/engine/game` accepts
 * the wider `Prd09CreateGameOptions`, which also takes a selector or canvas as `target`.
 */
export interface CreateGameOptions<TCue extends string, TEvent extends string> { readonly id: string; readonly target: HTMLElement; readonly scene: () => unknown; readonly layout?: GameShellLayout; readonly hud?: HudMountOptions; readonly touch?: { readonly preset: TouchPreset; readonly bindings: Readonly<Record<string, string>> }; readonly sound?: unknown /* C-25 GameSoundOptions<TCue> */; readonly juice?: Readonly<Record<TEvent, unknown>>; readonly qualityRebuild?: { readonly flags?: readonly string[] };
  /** 5.1 additive passthrough to the app renderer options (`backend`, `allowFallback`, ...). */
  readonly renderer?: import("../agent-api/nodes/types/runtime.js").AuraCreateAppOptions["renderer"];
  /** 5.1 additive passthrough to the app output options (`outputColorSpace`, ...). */
  readonly output?: import("../agent-api/nodes/types/runtime.js").AuraCreateAppOptions["output"];
  /** 5.1 additive. With `createWorker` the game renders in a worker (logic, input, HUD and audio stay on the main thread); `fallback: "main-thread"` alone runs on the main thread; any other value throws `worker-unsupported`. */
  readonly worker?: AuraGameWorkerOptions | undefined;
}
/** Juice driver facade (PRD-09 §7.6): `fire(event)` maps a game event to synchronized fx/audio/rumble. */
export interface GameJuice<TEvent extends string = string> { fire(event: TEvent, at?: { position?: AuraVec3; strength?: number; actors?: readonly string[] }): void; }
/**
 * A running game as the engine contract defines it: the mounted `app` and its `session`, `shell`, `hud`, `touch`,
 * `fx`, `capture`, `juice` and optional `sound`. `ready()` resolves once a frame that drew something has been
 * presented; `start()` begins the loop; `setScene` swaps the scene (optionally under a transition); `dispose()` tears
 * everything down and resolves when the app has released its resources.
 */
export interface Game<TCue extends string = string, TEvent extends string = string> { readonly id: string; readonly app: AuraApp; readonly session: GameSession; readonly shell: GameShell; readonly hud: Hud; readonly touch: TouchControls | null; readonly fx: GameFxLayer; readonly capture: CaptureContext; /** Juice driver built from `options.juice`. */ readonly juice: GameJuice<TEvent>; /** C-25 audio facade; present only when `options.sound` was provided. */ readonly sound?: GameAudio<TCue>; ready(): Promise<void>; start(): void; setScene(scene: AuraSceneSnapshot, o?: { transition?: TransitionSpec | false }): Promise<void>; dispose(): Promise<void>; }
export { createGame } from "./stubs/game";

/** PR 0a: real — pure URL parsing. `?capture=review|overview` warns and is ignored. */
export function captureFromUrl(url?: URL): CaptureContext {
  if (url === undefined || typeof URL === "undefined") return { mode: "play" };
  const captureMatch = /(?:^\?|&)capture=(review|overview)(?:&|$)/.exec(url.search);
  if (captureMatch !== null) {
    if (typeof console !== "undefined") console.warn(`capture:${captureMatch[1]} is ignored`);
    return { mode: "play" };
  }
  const scenario = url.searchParams.get("scenario") ?? undefined;
  const seedRaw = url.searchParams.get("seed");
  const freezeAtRaw = url.searchParams.get("freezeAt");
  const cameraPose = url.searchParams.get("cameraPose") ?? undefined;
  if (scenario === undefined && seedRaw === null && freezeAtRaw === null && cameraPose === undefined) {
    return { mode: "play" };
  }
  return {
    mode: "scenario",
    scenario,
    seed: seedRaw !== null ? Number(seedRaw) : undefined,
    freezeAt: freezeAtRaw !== null ? Number(freezeAtRaw) : undefined,
    cameraPose
  };
}

// T0-32: bf1789b0 dropped `createFrameLoop` from "." — re-export under C-24
// (the game/frame-loop entry lane-08 owns) so scaffold keeps it live.
export { createFrameLoop } from "../agent-api/FrameLoop.js";
export type { FrameLoopCallback, FrameLoopFrame, FrameLoopOptions, FrameLoopSnapshot, FrameLoopSource } from "../agent-api/FrameLoop.js";
