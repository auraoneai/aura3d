// Neon Corridor Strike — ?autoplay=1 player bot (pure: no DOM, no engine import).
// The bot plays through the same rules as a person: it walks the deck at a cautious pace, turns at a mouse-like rate,
// fires only at wardens it can see, shoots in short bursts, ducks behind a bulkhead to break line of sight and reload,
// and pauses to clear each corner before pushing on. It returns the inputs a player would give (move, fire, reload)
// and turns the run's yaw/pitch the way raw mouse look would.
import {
  CORRIDOR,
  EYE_HEIGHT,
  MAG_SIZE,
  WARDEN_FIRE_RANGE,
  blockedAt,
  hasLineOfSight,
  nextRandom,
  playerSees,
  wardenEye,
  type RunState,
  type TargetState
} from "./rules";

export type BotMode = "advance" | "clear" | "engage" | "cover";

export interface BotState {
  mode: BotMode;
  modeClock: number;
  waypoint: number;
  targetId: string | null;
  burstLeft: number;
  shotClock: number;
  /** Where the bot stood when it opened fire (it returns here to peek). */
  peek: readonly [number, number] | null;
  cover: readonly [number, number] | null;
  aimNoise: readonly [number, number];
  /** Bot-local seeded RNG (aim noise, cadence), separate from the run's warden RNG. */
  rng: number;
}

export interface BotCommand {
  readonly forward: number;
  readonly strafe: number;
  readonly sprint: boolean;
  readonly fire: boolean;
  readonly reload: boolean;
}

/** Lane through the bulkhead openings (left bulkheads are passed at x +1.05, right ones at x -1.05). */
export const BOT_PATH: readonly (readonly [number, number])[] = [
  [0.4, 7.4], [1.05, 5.4], [1.05, 2.6], [1.05, 0.2], [-1.05, -1.4], [-1.05, -3.6],
  [1.05, -4.8], [1.05, -7.2], [-1.05, -8.6], [-1.05, -10.0], [-1.05, -11.8], [-0.5, -12.0]
];
/** Waypoints where the bot stops to clear the next bay before stepping out (corner pauses). */
const CORNER_WAYPOINTS = new Set([1, 2, 4, 5, 7, 8, 10]);
const MOVE_SCALE = 0.42;
const TURN_RATE = 2.6;
const FIRE_ALIGN = 0.035;
const AIM_NOISE = 0.022;
/** The bot only opens fire inside this range (a player closes in rather than plinking across the deck). */
const BOT_ENGAGE_RANGE = 9;

export function createBot(seed = 0x0b07): BotState {
  return { mode: "advance", modeClock: 0, waypoint: 0, targetId: null, burstLeft: 0, shotClock: 0.4, peek: null, cover: null, aimNoise: [0, 0], rng: seed >>> 0 };
}

export function resetBot(bot: BotState, seed = 0x0b07): void {
  Object.assign(bot, createBot(seed));
}

function rand(bot: BotState): number {
  return nextRandom(bot);
}

function enter(bot: BotState, mode: BotMode): void {
  bot.mode = mode;
  bot.modeClock = 0;
}

function visibleTarget(run: RunState): TargetState | null {
  let best: TargetState | null = null;
  let bestD = Infinity;
  for (const t of run.targets) {
    if (!t.alive) continue;
    const d = Math.hypot(t.center[0] - run.x, t.center[2] - run.z);
    if (d > Math.min(WARDEN_FIRE_RANGE, BOT_ENGAGE_RANGE) || d >= bestD) continue;
    if (!playerSees(run, t)) continue;
    best = t;
    bestD = d;
  }
  return best;
}

/** True when no living alerted warden can see a player eye at (x, z). */
function hiddenAt(run: RunState, x: number, z: number): boolean {
  const eye: [number, number, number] = [x, EYE_HEIGHT, z];
  return run.targets.every((t) => !t.alive || !hasLineOfSight(wardenEye(t), eye));
}

/** Nearest reachable floor spot (same bay, toward the rear) where no living warden sees the player. */
function findCover(run: RunState): readonly [number, number] | null {
  let best: readonly [number, number] | null = null;
  let bestD = Infinity;
  for (let dz = 0; dz <= 2.4; dz += 0.3) {
    for (let x = CORRIDOR.minX; x <= CORRIDOR.maxX + 1e-6; x += 0.15) {
      const z = Math.min(CORRIDOR.maxZ, run.z + dz);
      if (blockedAt(x, z) || !hiddenAt(run, x, z) || crossesCover(run.x, run.z, x, z)) continue;
      const d = Math.hypot(x - run.x, z - run.z);
      if (d < bestD) { best = [x, z]; bestD = d; }
    }
  }
  return best;
}

function crossesCover(x0: number, z0: number, x1: number, z1: number): boolean {
  return !hasLineOfSight([x0, 0.3, z0], [x1, 0.3, z1]);
}

function turnToward(run: RunState, yaw: number, pitch: number, dt: number): number {
  let dy = yaw - run.yaw;
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  const step = TURN_RATE * dt;
  run.yaw += Math.max(-step, Math.min(step, dy));
  const dp = pitch - run.pitch;
  run.pitch += Math.max(-step, Math.min(step, dp));
  return Math.hypot(dy, dp);
}

function aimAngles(run: RunState, p: readonly [number, number, number]): readonly [number, number] {
  const dx = p[0] - run.x, dy = p[1] - EYE_HEIGHT, dz = p[2] - run.z;
  return [Math.atan2(-dx, -dz), Math.atan2(dy, Math.hypot(dx, dz))];
}

/** Yaw-relative move inputs that walk the player toward a floor point. */
function moveToward(run: RunState, x: number, z: number, scale = MOVE_SCALE): { forward: number; strafe: number; arrived: boolean } {
  const dx = x - run.x, dz = z - run.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.12) return { forward: 0, strafe: 0, arrived: true };
  const wx = dx / d, wz = dz / d;
  const k = scale * Math.min(1, d / 0.5);
  const fwd = -Math.sin(run.yaw) * wx - Math.cos(run.yaw) * wz;
  const right = Math.cos(run.yaw) * wx - Math.sin(run.yaw) * wz;
  return { forward: fwd * k, strafe: right * k, arrived: false };
}

/** One bot frame: mutates look (yaw/pitch) and bot state, returns this frame's player inputs. */
export function stepBot(bot: BotState, run: RunState, dt: number): BotCommand {
  bot.modeClock += dt;
  bot.shotClock = Math.max(0, bot.shotClock - dt);
  const idle: BotCommand = { forward: 0, strafe: 0, sprint: false, fire: false, reload: false };
  if (run.status !== "playing") return idle;
  const seen = visibleTarget(run);

  if (bot.mode === "cover") {
    const spot = bot.cover;
    const move = spot ? moveToward(run, spot[0], spot[1], 0.7) : { forward: 0, strafe: 0, arrived: true };
    // Hold the rifle on the last target's bearing while tucked in, like a player waiting to re-peek.
    const t = run.targets.find((x) => x.id === bot.targetId && x.alive);
    // Small scan of the corner while tucked in (a player checks the edge rather than freezing).
    const scan = Math.sin(bot.modeClock * 1.9) * 0.16;
    if (t) { const [y, p] = aimAngles(run, t.center); turnToward(run, y + scan, p, dt); }
    else turnToward(run, run.yaw + scan * dt * 4, 0, dt);
    const wantReload = move.arrived && !run.reloading && run.ammo < MAG_SIZE - 2;
    const waited = bot.modeClock > 1.1 + (run.reloading ? 0 : 0.2);
    if (move.arrived && waited && !run.reloading) {
      bot.cover = null;
      enter(bot, bot.peek ? "engage" : "advance");
      bot.burstLeft = 2 + Math.floor(rand(bot) * 3);
    }
    return { forward: move.forward, strafe: move.strafe, sprint: false, fire: false, reload: wantReload };
  }

  if (seen && bot.mode !== "engage") {
    bot.targetId = seen.id;
    bot.peek = [run.x, run.z];
    bot.burstLeft = 2 + Math.floor(rand(bot) * 3);
    bot.shotClock = Math.max(bot.shotClock, 0.35);
    enter(bot, "engage");
  }

  if (bot.mode === "engage") {
    const target = run.targets.find((x) => x.id === bot.targetId && x.alive) ?? seen;
    if (!target) { bot.peek = null; bot.targetId = null; enter(bot, "clear"); return idle; }
    bot.targetId = target.id;
    // Step back out to the peek spot after ducking.
    const peek = bot.peek;
    // While trading fire a player keeps strafing a short step either side of the peek spot (never stands still).
    // The sway target is only used when it keeps the sight line, so the strafe never breaks the exchange.
    const sway = Math.sin(bot.modeClock * 2.6) * 0.18;
    const swayX = peek ? peek[0] + sway * Math.cos(run.yaw) : run.x;
    const swayZ = peek ? peek[1] - sway * Math.sin(run.yaw) : run.z;
    const swayOk = peek !== null && !blockedAt(swayX, swayZ) && hasLineOfSight([swayX, EYE_HEIGHT, swayZ], target.center);
    const move = peek && !playerSees(run, target)
      ? moveToward(run, peek[0], peek[1], 0.7)
      : swayOk ? { ...moveToward(run, swayX, swayZ, 0.5), arrived: true } : { forward: 0, strafe: 0, arrived: true };
    if (!playerSees(run, target) && move.arrived) {
      // Lost sight from the peek spot (the warden walked): resume the push to re-acquire.
      bot.peek = null;
      enter(bot, "advance");
      return idle;
    }
    const [y, p] = aimAngles(run, target.center);
    const err = turnToward(run, y + bot.aimNoise[0], p + bot.aimNoise[1], dt);
    if (run.reloading || run.ammo === 0 || bot.burstLeft <= 0) {
      const spot = findCover(run);
      if (spot) { bot.cover = spot; enter(bot, "cover"); }
      return { forward: move.forward, strafe: move.strafe, sprint: false, fire: false, reload: run.ammo === 0 };
    }
    const fire = err < FIRE_ALIGN && bot.shotClock <= 0 && playerSees(run, target);
    if (fire) {
      bot.burstLeft -= 1;
      bot.shotClock = 0.32 + rand(bot) * 0.3;
      bot.aimNoise = [(rand(bot) * 2 - 1) * AIM_NOISE, (rand(bot) * 2 - 1) * AIM_NOISE * 0.6];
    }
    return { forward: move.forward, strafe: move.strafe, sprint: false, fire, reload: false };
  }

  if (bot.mode === "clear") {
    // Corner pause: sweep the next bay before stepping out; top up the magazine if it is low.
    const next = BOT_PATH[Math.min(bot.waypoint, BOT_PATH.length - 1)]!;
    const sweep = Math.sin(bot.modeClock * 2.2) * 0.35;
    const [y] = aimAngles(run, [next[0], EYE_HEIGHT, next[1] - 3]);
    turnToward(run, y + sweep, 0, dt);
    const reload = !run.reloading && run.ammo <= MAG_SIZE / 2;
    if (bot.modeClock > 1.8 && !run.reloading) enter(bot, "advance");
    return { ...idle, reload };
  }

  // advance
  if (bot.waypoint >= BOT_PATH.length) {
    // End of the lane: hunt the nearest living warden.
    const t = run.targets.find((x) => x.alive);
    if (!t) return idle;
    const m = moveToward(run, t.center[0] * 0.5, t.center[2] + 2.2);
    const [y, p] = aimAngles(run, t.center);
    turnToward(run, y, p, dt);
    return { forward: m.forward, strafe: m.strafe, sprint: false, fire: false, reload: false };
  }
  const wp = BOT_PATH[bot.waypoint]!;
  const m = moveToward(run, wp[0], wp[1]);
  const lookZ = wp[1] - 4;
  const [y] = aimAngles(run, [wp[0] * 0.6, EYE_HEIGHT, lookZ]);
  turnToward(run, y, 0, dt);
  if (m.arrived) {
    const reached = bot.waypoint;
    bot.waypoint += 1;
    if (CORNER_WAYPOINTS.has(reached)) enter(bot, "clear");
  }
  return { forward: m.forward, strafe: m.strafe, sprint: false, fire: false, reload: false };
}
