// Mech Hangar simulation: pure, deterministic, fixed-step. No engine, DOM or renderer imports, so unit tests drive it
// headlessly and the autopilot feeds the same input path a player does.
//
// Loop: ASSEMBLE (the crane seats legs, torso, left arm, right arm on the turntable in socket order; the player
// confirms each part) -> DUEL (the assembled mech walks out of the bay into the pit and fights the enemy mech:
// left/right move, strike is a short-range arm swing, guard halves incoming damage) -> RATED (S/A/B by time and
// hull left, or "scrapped" when the hero's hull reaches 0). Reset returns to an empty turntable.

export const SOCKET_ORDER = ["legs", "torso", "armLeft", "armRight"] as const;
export type SocketId = (typeof SOCKET_ORDER)[number];

export type HangarPhase = "assemble" | "walkout" | "duel" | "rated";
export type Rating = "S" | "A" | "B" | "scrapped";

export const FIXED_DT = 1 / 60;
/** Seconds the crane takes to lower one part onto its socket after the player confirms it. */
export const SEAT_SECONDS = 0.9;
/** Seconds the walk-out from the turntable to the pit start line lasts. */
export const WALKOUT_SECONDS = 2.2;

export const PIT_MIN_X = -5.2;
export const PIT_MAX_X = 5.2;
export const HERO_START_X = -3.2;
export const ENEMY_START_X = 3.4;
/** Closest the two hulls may come (centre distance, metres): they collide instead of passing through. */
export const BODY_GAP = 2.3;
/** Strike reaches this far past the body gap. */
export const STRIKE_REACH = 0.9;
export const HERO_SPEED = 2.1;
export const ENEMY_SPEED = 1.35;

export const HERO_HULL = 100;
export const ENEMY_HULL = 120;
export const HERO_STRIKE_DAMAGE = 14;
export const ENEMY_STRIKE_DAMAGE = 11;
/** Strike timeline: windup, active (hit lands on the first active step), recovery. */
export const STRIKE_WINDUP = 0.22;
export const STRIKE_ACTIVE = 0.12;
export const STRIKE_RECOVER = 0.36;
export const ENEMY_WINDUP = 0.42;
export const ENEMY_COOLDOWN = 1.25;
export const KNOCKBACK = 0.3;
export const GUARD_FACTOR = 0.4;
export const DUEL_SECONDS = 75;
/** Footwork between strikes: the hero steps back this long after a swing recovers (autopilot spacing). */
export const HERO_STEP_BACK = 0.32;
/** The enemy backs off this long after its own strike recovers, then closes again. */
export const ENEMY_BACK_OFF = 0.45;

export interface HangarInput {
  readonly left: boolean;
  readonly right: boolean;
  /** Edge: pressed this step. */
  readonly confirm: boolean;
  /** Edge: pressed this step. */
  readonly strike: boolean;
  readonly guard: boolean;
}

export const NO_INPUT: HangarInput = { left: false, right: false, confirm: false, strike: false, guard: false };

export type StrikeStage = "idle" | "windup" | "active" | "recover";

export interface Fighter {
  x: number;
  /** +1 faces the enemy side (+X), -1 faces back. */
  facing: 1 | -1;
  hull: number;
  stage: StrikeStage;
  stageTime: number;
  guard: boolean;
  /** Distance walked (metres), drives the procedural gait phase. */
  stride: number;
  /** Seconds since last hit taken (for flinch presentation). */
  sinceHit: number;
  hitLanded: boolean;
  /** Seconds since this fighter's last swing recovered (footwork spacing between strikes). */
  sinceStrike: number;
}

export interface HangarEvent {
  readonly type: "seat" | "assembled" | "walkout" | "duel" | "strike" | "hit" | "guarded" | "contact" | "ko" | "scrapped" | "rated" | "reset";
  readonly label: string;
  readonly step: number;
}

export interface HangarState {
  phase: HangarPhase;
  step: number;
  /** Sim seconds since the stage was built (drives idle servo, crane and crew presentation). */
  time: number;
  /** Sockets already seated, in SOCKET_ORDER. */
  seated: SocketId[];
  /** Socket currently lowering on the crane, with progress 0..1. */
  seating: { socket: SocketId; progress: number } | null;
  turntableYaw: number;
  walkoutTime: number;
  duelTime: number;
  hero: Fighter;
  enemy: Fighter;
  enemyCooldown: number;
  rating: Rating | null;
  resets: number;
  events: HangarEvent[];
  /** Pending events since the last drain (presentation reads them once). */
  pending: HangarEvent[];
}

function fighter(x: number, facing: 1 | -1, hull: number): Fighter {
  return { x, facing, hull, stage: "idle", stageTime: 0, guard: false, stride: 0, sinceHit: 99, hitLanded: false, sinceStrike: 99 };
}

export function createHangar(): HangarState {
  return {
    phase: "assemble",
    step: 0,
    time: 0,
    seated: [],
    seating: null,
    turntableYaw: 0,
    walkoutTime: 0,
    duelTime: 0,
    hero: fighter(HERO_START_X, 1, HERO_HULL),
    enemy: fighter(ENEMY_START_X, -1, ENEMY_HULL),
    enemyCooldown: 1.2,
    rating: null,
    resets: 0,
    events: [],
    pending: []
  };
}

/** Restart the same stage in place (no new object graph for presentation handles). */
export function resetHangar(state: HangarState): void {
  const fresh = createHangar();
  const resets = state.resets + 1;
  Object.assign(state, fresh, { resets });
  emit(state, "reset", "reset");
}

function emit(state: HangarState, type: HangarEvent["type"], label: string): void {
  const event = { type, label, step: state.step };
  state.events.push(event);
  if (state.events.length > 32) state.events.shift();
  state.pending.push(event);
}

export function drainEvents(state: HangarState): HangarEvent[] {
  const out = state.pending;
  state.pending = [];
  return out;
}

export function nextSocket(state: HangarState): SocketId | null {
  if (state.seating) return null;
  return SOCKET_ORDER[state.seated.length] ?? null;
}

export function ratingFor(elapsedSeconds: number, hullLeft: number): Rating {
  if (hullLeft <= 0) return "scrapped";
  if (elapsedSeconds <= 30 && hullLeft >= 60) return "S";
  if (elapsedSeconds <= 50 && hullLeft >= 30) return "A";
  return "B";
}

function advanceStrike(f: Fighter, dt: number, windup: number): boolean {
  if (f.stage === "idle") {
    f.sinceStrike += dt;
    return false;
  }
  f.stageTime += dt;
  if (f.stage === "windup" && f.stageTime >= windup) {
    f.stage = "active";
    f.stageTime = 0;
    f.hitLanded = false;
    return true;
  }
  if (f.stage === "active" && f.stageTime >= STRIKE_ACTIVE) {
    f.stage = "recover";
    f.stageTime = 0;
  } else if (f.stage === "recover" && f.stageTime >= STRIKE_RECOVER) {
    f.stage = "idle";
    f.stageTime = 0;
    f.sinceStrike = 0;
  }
  return false;
}

function inReach(state: HangarState): boolean {
  return state.enemy.x - state.hero.x <= BODY_GAP + STRIKE_REACH;
}

function resolveContact(state: HangarState): void {
  const gap = state.enemy.x - state.hero.x;
  if (gap < BODY_GAP) {
    const push = (BODY_GAP - gap) / 2;
    state.hero.x -= push;
    state.enemy.x += push;
  }
  state.hero.x = Math.max(PIT_MIN_X, Math.min(PIT_MAX_X - BODY_GAP, state.hero.x));
  state.enemy.x = Math.max(PIT_MIN_X + BODY_GAP, Math.min(PIT_MAX_X, state.enemy.x));
}

function land(state: HangarState, attacker: Fighter, target: Fighter, damage: number, who: "hero" | "enemy"): void {
  const dealt = target.guard ? Math.round(damage * GUARD_FACTOR) : damage;
  target.hull = Math.max(0, target.hull - dealt);
  target.sinceHit = 0;
  target.x += (who === "hero" ? 1 : -1) * (target.guard ? KNOCKBACK * 0.4 : KNOCKBACK);
  attacker.hitLanded = true;
  emit(state, target.guard ? "guarded" : "hit", `${who}:${target.guard ? "guarded" : "hit"}:${dealt}`);
  resolveContact(state);
}

/** One fixed step. */
export function stepHangar(state: HangarState, input: HangarInput, dt: number = FIXED_DT): void {
  state.step += 1;
  state.time += dt;
  state.hero.sinceHit += dt;
  state.enemy.sinceHit += dt;
  if (state.phase === "assemble") {
    state.turntableYaw += dt * 0.35;
    if (state.seating) {
      state.seating.progress = Math.min(1, state.seating.progress + dt / SEAT_SECONDS);
      if (state.seating.progress >= 1) {
        state.seated.push(state.seating.socket);
        emit(state, "seat", `seat:${state.seating.socket}`);
        state.seating = null;
        if (state.seated.length === SOCKET_ORDER.length) {
          emit(state, "assembled", "assembled");
        }
      }
    } else if (input.confirm) {
      const socket = nextSocket(state);
      if (socket) state.seating = { socket, progress: 0 };
      else {
        state.phase = "walkout";
        state.walkoutTime = 0;
        emit(state, "walkout", "walkout");
      }
    }
    return;
  }
  if (state.phase === "walkout") {
    state.walkoutTime += dt;
    if (state.walkoutTime >= WALKOUT_SECONDS) {
      state.phase = "duel";
      state.duelTime = 0;
      emit(state, "duel", "duel:start");
    }
    return;
  }
  if (state.phase !== "duel") return;

  state.duelTime += dt;
  const hero = state.hero;
  const enemy = state.enemy;

  // Hero: move (not during an active swing), guard, strike.
  hero.guard = input.guard && hero.stage === "idle";
  const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  if (dir !== 0 && hero.stage === "idle" && !hero.guard) {
    const before = hero.x;
    hero.x += dir * HERO_SPEED * dt;
    resolveContact(state);
    hero.stride += Math.abs(hero.x - before);
  }
  if (input.strike && hero.stage === "idle") {
    hero.stage = "windup";
    hero.stageTime = 0;
    emit(state, "strike", "hero:strike");
  }
  if (advanceStrike(hero, dt, STRIKE_WINDUP) && inReach(state)) land(state, hero, enemy, HERO_STRIKE_DAMAGE, "hero");

  // Enemy AI: close to reach, wind up a telegraphed strike, back off a step after its own swing, then close again.
  state.enemyCooldown = Math.max(0, state.enemyCooldown - dt);
  enemy.guard = enemy.sinceHit < 0.35 && enemy.stage === "idle" && hero.stage === "windup";
  if (enemy.stage === "idle" && enemy.hull > 0) {
    const gap = enemy.x - hero.x;
    if (enemy.sinceStrike < ENEMY_BACK_OFF && !enemy.guard && gap < BODY_GAP + STRIKE_REACH * 0.5) {
      const before = enemy.x;
      enemy.x += ENEMY_SPEED * 0.8 * dt;
      resolveContact(state);
      enemy.stride += Math.abs(enemy.x - before);
    } else if (gap > BODY_GAP + STRIKE_REACH * 0.95) {
      const before = enemy.x;
      enemy.x -= ENEMY_SPEED * dt;
      resolveContact(state);
      enemy.stride += Math.abs(enemy.x - before);
    } else if (state.enemyCooldown <= 0) {
      enemy.stage = "windup";
      enemy.stageTime = 0;
      state.enemyCooldown = ENEMY_COOLDOWN;
      emit(state, "strike", "enemy:strike");
    }
  }
  if (advanceStrike(enemy, dt, ENEMY_WINDUP) && inReach(state)) land(state, enemy, hero, ENEMY_STRIKE_DAMAGE, "enemy");

  const finished = enemy.hull <= 0 || hero.hull <= 0 || state.duelTime >= DUEL_SECONDS;
  if (finished) {
    if (enemy.hull <= 0) emit(state, "ko", "ko:enemy");
    if (hero.hull <= 0) emit(state, "scrapped", "scrapped:hero");
    const won = enemy.hull <= 0 && hero.hull > 0;
    state.rating = won ? ratingFor(state.duelTime, hero.hull) : hero.hull <= 0 ? "scrapped" : "B";
    state.phase = "rated";
    emit(state, "rated", `rated:${state.rating}`);
  }
}

/**
 * Autopilot: a competent player feeding the normal input path. Confirms each part once the crane is free, then in
 * the duel walks into reach, strikes when the enemy is not winding up, guards a telegraphed enemy strike, and steps
 * back for a beat after each swing before closing again (footwork between exchanges).
 */
export function autopilotInput(state: HangarState): HangarInput {
  if (state.phase === "assemble") {
    const free = state.seating === null;
    // Hold a beat between parts so each seat reads on screen.
    const ready = free && state.step % 24 === 0;
    return { ...NO_INPUT, confirm: ready };
  }
  if (state.phase !== "duel") return NO_INPUT;
  const gap = state.enemy.x - state.hero.x;
  const threatened = state.enemy.stage === "windup" && state.enemy.stageTime > ENEMY_WINDUP * 0.35 && gap <= BODY_GAP + STRIKE_REACH + 0.2;
  if (threatened && state.hero.stage === "idle") return { ...NO_INPUT, guard: true };
  if (state.hero.stage === "idle" && state.hero.sinceStrike < HERO_STEP_BACK) return { ...NO_INPUT, left: true };
  if (gap > BODY_GAP + STRIKE_REACH * 0.7) return { ...NO_INPUT, right: true };
  return { ...NO_INPUT, strike: state.hero.stage === "idle" };
}
