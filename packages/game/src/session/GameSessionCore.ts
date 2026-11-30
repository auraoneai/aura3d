/**
 * session/GameSessionCore.ts — PRD-09 day-0 (C-24 §7.3).
 *
 * Real GameSession: legal state transitions, pause/reason stacks, time
 * delegation to the mounted C-23 `AuraTimeController` (or a local
 * `StubTimeController` until PR 0b-2 mounts `app.time`), per-actor hit-stop
 * freeze sets expiring on REAL time, and slow-mo ramping through the
 * controller. Session state never depends on capture flags.
 */

import { StubTimeController } from "@aura3d/engine/v5/internal";
import type {
  AuraTimeController,
  GameSession,
  GameSessionState,
  PauseReason
} from "@aura3d/engine/v5/internal";

export type SessionEvent = "state" | "pause" | "resume" | "settings";

/** Transitions legal per §7.3; everything else throws. */
const LEGAL: Readonly<Record<GameSessionState, readonly GameSessionState[]>> = {
  booting: ["loading", "disposed"],
  loading: ["title", "playing", "disposed"],
  title: ["playing", "loading", "disposed"],
  playing: ["paused", "transitioning", "results", "title", "context-lost", "disposed"],
  paused: ["playing", "title", "context-lost", "disposed"],
  results: ["playing", "title", "loading", "disposed"],
  transitioning: ["playing", "title", "loading", "disposed"],
  "context-lost": ["paused", "disposed"],
  disposed: []
};

export interface GameSessionOptions {
  readonly seed: number;
  readonly time?: AuraTimeController;
  /**
   * Who advances `time`. Default "session": tick() advances it once per real
   * frame. "driver": a C-23 FixedStepDriver's presentTick already advances it,
   * so tick() only reads the scale (no double advance, #617 risk 3).
   */
  readonly timeAdvancedBy?: "session" | "driver";
}

/**
 * The session behind `game.session`: the game's state (`booting` through `disposed`), a stack of pause reasons, and
 * time control (time scale, slow motion, global and per-actor hit-stop). Illegal state changes throw
 * `GAME_SESSION_ILLEGAL_TRANSITION`. It has no clock: its owner calls `tick(realDt)` once per frame and passes 0
 * while paused, because `tick` advances time regardless of the pause; `createGame` does both for you. Construct one
 * yourself only to run game logic without a game shell, such as in a test.
 * @example
 * ```ts
 * import { GameSessionImpl } from "@aura3d/engine/game";
 *
 * const session = new GameSessionImpl({ seed: 7 });
 * session.transition("loading");
 * session.transition("playing");
 * session.on("pause", () => console.log("paused because", session.pauseReasons));
 * session.hitStop(0.1); // freeze for 0.1 s of real time
 * function frame(realDt: number): void {
 *   const simDt = session.tick(realDt); // 0 during the freeze, realDt * timeScale otherwise
 *   console.log(simDt, session.simTime);
 * }
 * frame(1 / 60);
 * ```
 */
export class GameSessionImpl implements GameSession {
  /** Current state. Change it with `transition`, `pause` and `resume`: assigning it directly skips the checks and the events. */
  public state: GameSessionState = "booting";
  private pauseStack: PauseReason[] = [];
  private readonly listeners = new Map<SessionEvent, Set<(s: GameSession) => void>>();
  private controller: AuraTimeController;
  /** Per-actor freeze remaining in REAL seconds — decremented in tick(). */
  private readonly actorFreezes = new Map<string, number>();
  private readonly hitStopOwner = {};
  /** Scaled dt produced by the last tick — feeds scaledDt()/simTime accounting. */
  private lastScaledDt = 0;
  /** Seed for the game's random streams, fixed at construction. */
  public readonly seed: number;
  private accessibility?: { readonly values: { reducedMotion: boolean; reducedFlash: boolean; highContrast: boolean } };

  public constructor(options: GameSessionOptions) {
    this.seed = options.seed;
    this.controller = options.time ?? new StubTimeController();
    this.controllerAdvancedExternally = options.timeAdvancedBy === "driver";
  }

  /**
   * True only when a C-23 FixedStepDriver owns the controller (opt-in via
   * `timeAdvancedBy: "driver"`). No package creates a FixedStepDriver today, so
   * by default tick() advances the controller, or hitStop/slowMo/scaleTo on
   * `app.time` would never decay.
   */
  private controllerAdvancedExternally: boolean;

  /** Swap the delegate (e.g. once the app mounts `app.time`). */
  public bindTimeController(controller: AuraTimeController, o?: { readonly advancedBy?: "session" | "driver" }): void {
    if (controller !== this.controller) this.controller.clearOwnedHitStop?.(this.hitStopOwner);
    this.controller = controller;
    this.controllerAdvancedExternally = o?.advancedBy === "driver";
  }

  /** Called once per real frame by the runtime hook — advances real + sim time. */
  public tick(realDt: number): number {
    for (const [actor, remaining] of [...this.actorFreezes]) {
      const next = remaining - realDt;
      if (next <= 0) this.actorFreezes.delete(actor);
      else this.actorFreezes.set(actor, next);
    }
    // C-23: when a FixedStepDriver owns the controller (bindTimeController
    // advancedBy "driver") its presentTick already advanced it; advancing again
    // would double sim time. Otherwise the session is the only advancer.
    const owned = this.controller as AuraTimeController & { advance?(dt: number): number };
    this.lastScaledDt = !this.controllerAdvancedExternally && typeof owned.advance === "function"
      ? owned.advance(realDt)
      : realDt * this.controller.scale;
    return this.lastScaledDt;
  }

  /** Replace the reduced-motion, reduced-flash and high-contrast flags and notify `settings` listeners. */
  public setAccessibility(values: { reducedMotion: boolean; reducedFlash: boolean; highContrast: boolean }): void {
    this.accessibility = { values };
    this.emit("settings");
  }

  /** True while the state is `paused`. */
  public get paused(): boolean {
    return this.state === "paused";
  }

  /** Effective scale = user scale × slow-mo × (hit-stop ? 0 : 1). */
  public get timeScale(): number {
    return this.controller.hitStopRemaining > 0 ? 0 : this.controller.scale;
  }

  /**
   * Simulated seconds so far, as the time controller reports them: scaled by the time scale and held during a global hit-stop.
   */
  public get simTime(): number {
    return this.controller.simTime;
  }

  public get reducedMotion(): boolean {
    return this.accessibility?.values.reducedMotion ?? false;
  }
  public get reducedFlash(): boolean {
    return this.accessibility?.values.reducedFlash ?? false;
  }
  public get highContrast(): boolean {
    return this.accessibility?.values.highContrast ?? false;
  }

  /**
   * Move to another state and notify `state` listeners. A move the state machine does not allow throws
   * `GAME_SESSION_ILLEGAL_TRANSITION:<from>-><to>`; moving to the current state does nothing.
   */
  public transition(to: GameSessionState): void {
    if (this.state === to) return;
    if (!LEGAL[this.state].includes(to)) {
      throw new Error(`GAME_SESSION_ILLEGAL_TRANSITION:${this.state}->${to}`);
    }
    if (to === "disposed") this.clearRunHitStops();
    this.state = to;
    this.emit("state");
  }

  /**
   * Add a pause reason and, when playing or at the title, enter `paused`. Reasons stack: the session resumes only
   * when every reason has been released.
   */
  public pause(reason: PauseReason = "user"): void {
    this.pauseStack.push(reason);
    if (this.state === "playing" || this.state === "title") {
      this.state = "paused";
      this.emit("state");
      this.emit("pause");
    }
  }

  /** Drop every pause reason and return to `playing`. */
  public resume(): void {
    this.pauseStack = [];
    if (this.state === "paused") {
      this.state = "playing";
      this.emit("state");
      this.emit("resume");
    }
  }

  /** Remove one pause reason; the session returns to `playing` when none is left. */
  public releasePause(reason: PauseReason): void {
    this.pauseStack = this.pauseStack.filter((r) => r !== reason);
    if (this.state === "paused" && this.pauseStack.length === 0) {
      this.state = "playing";
      this.emit("state");
      this.emit("resume");
    }
  }

  /**
   * Set the simulation speed, clamped to 0..4 (1 is normal). `rampMs` eases to it over that many milliseconds.
   * Throws `GAME_TIMESCALE_NAN` for a value that is not finite.
   */
  public setTimeScale(scale: number, o?: { rampMs?: number }): void {
    if (!Number.isFinite(scale)) {
      throw new Error(`GAME_TIMESCALE_NAN: setTimeScale(${String(scale)}) requires a finite number.`);
    }
    const clamped = Math.min(4, Math.max(0, scale));
    if (o?.rampMs !== undefined && o.rampMs > 0) {
      this.controller.scaleTo(clamped, o.rampMs / 1000);
    } else {
      this.controller.scale = clamped;
    }
  }

  /**
   * Freeze the simulation for `seconds` of real time. With `actors`, only those actor ids freeze (read through
   * `scaledDt(dt, id)` and `isFrozen(id)`) and the rest of the game carries on.
   */
  public hitStop(seconds: number, o?: { actors?: readonly string[] }): void {
    if (o?.actors !== undefined && o.actors.length > 0) {
      for (const actor of o.actors) {
        this.actorFreezes.set(actor, Math.max(this.actorFreezes.get(actor) ?? 0, seconds));
      }
    } else {
      if (this.controller.hitStopOwned && this.controller.clearOwnedHitStop) {
        this.controller.hitStopOwned(seconds, this.hitStopOwner);
      } else {
        // Older supplied controllers have no owner-aware cancellation. Keep
        // their existing delegation behavior rather than cancel another
        // caller's independently requested stop at reset or disposal.
        this.controller.hitStop(seconds, { scope: "global" });
      }
    }
  }

  /** Run at `scale` of normal speed for `ms` milliseconds, then ease back. */
  public slowMo(scale: number, ms: number, o?: { ease?: string }): void {
    const easeOut = o?.ease === undefined || o.ease === "linear" ? 0.1 : Math.min(ms / 1000, 0.35);
    this.controller.slowMo(scale, ms / 1000, { easeOut });
  }

  /** The time step to simulate with: `rawDt` times the time scale, or 0 during a hit-stop or while `actorId` is frozen. */
  public scaledDt(rawDt: number, actorId?: string): number {
    if (actorId !== undefined && this.actorFreezes.has(actorId)) return 0;
    if (this.controller.hitStopRemaining > 0) return 0;
    return rawDt * this.controller.scale;
  }

  /** With an id: whether that actor is in a per-actor freeze. Without: whether the session is paused or in a global hit-stop. */
  public isFrozen(actorId?: string): boolean {
    if (actorId !== undefined) return this.actorFreezes.has(actorId);
    return this.paused || this.controller.hitStopRemaining > 0;
  }

  /** Clear session-owned freezes; independent stops and pause reasons remain. */
  public clearRunHitStops(): void {
    this.actorFreezes.clear();
    this.controller.clearOwnedHitStop?.(this.hitStopOwner);
    this.lastScaledDt = 0;
  }

  /** The pause reasons currently held, in the order they were added. */
  public get pauseReasons(): readonly PauseReason[] {
    return this.pauseStack;
  }

  /** Listen for `state`, `pause`, `resume` or `settings` (accessibility changed). Returns an unsubscribe function. */
  public on(event: SessionEvent, cb: (s: GameSession) => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(cb);
    this.listeners.set(event, set);
    return () => set.delete(cb);
  }

  /** Call every listener of `event` with this session. The session calls it itself on each change. */
  public emit(event: SessionEvent): void {
    for (const cb of [...(this.listeners.get(event) ?? [])]) cb(this);
  }
}
