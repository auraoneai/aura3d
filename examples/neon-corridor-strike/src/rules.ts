// Neon Corridor Strike — pure run rules (no DOM, no engine imports).
// This module is the headless fire-kill-win sim the salvage review found
// missing: look/move/fire/reload/win/reset are decided here against
// analytic target spheres, and src/main.ts only renders the result.

export type Vec3 = readonly [number, number, number];
export type RunStatus = "playing" | "won" | "down";

export interface TargetDef {
  readonly id: string;
  readonly center: Vec3;
  readonly radius: number;
  readonly maxHp: number;
  /** Half-width (m) of the warden's lateral patrol walk along X before it notices the player; 0 holds the post. */
  readonly patrol?: number;
}

export interface TargetState {
  readonly id: string;
  /** Live hit-sphere centre: the warden's post plus its patrol offset (the drawn body follows this). */
  center: Vec3;
  readonly home: Vec3;
  readonly radius: number;
  readonly patrol: number;
  hp: number;
  alive: boolean;
  /** Set once the player comes within WARDEN_ALERT_RANGE or lands a hit; an alerted warden holds its spot. */
  alerted: boolean;
  /** Patrol phase (rad) and metres walked, for distance-driven walk clips (no foot slide). */
  patrolPhase: number;
  patrolDistance: number;
  /** True while this warden has an unobstructed line to the player's eye inside WARDEN_FIRE_RANGE. */
  seesPlayer: boolean;
  /** Seconds until this warden's next shot at the player (reaction delay after the player breaks cover). */
  fireClock: number;
  shotsAtPlayer: number;
}

export interface RunState {
  status: RunStatus;
  /** Player feet position on the corridor floor plane. */
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  ammo: number;
  reloading: boolean;
  reloadClock: number;
  fireCooldown: number;
  shotsFired: number;
  hits: number;
  kills: number;
  score: number;
  resets: number;
  frame: number;
  /** Player health; 0 puts the run "down" (fail state, R retries). */
  hp: number;
  damageTaken: number;
  /** Frame of the last warden hit on the player (-1 = never), for the hurt flash. */
  hurtFrame: number;
  /** Seeded RNG state (warden accuracy); the same seed replays the same run. */
  rng: number;
  readonly seed: number;
  targets: TargetState[];
}

export interface FireResult {
  readonly fired: boolean;
  readonly reason?: "cooldown" | "reloading" | "won" | "empty" | "down";
  readonly hitTargetId?: string;
  /** Cover box the shot struck before reaching any warden (no line of sight). */
  readonly blockedBy?: string;
  readonly killedTargetId?: string;
  readonly hitPoint?: Vec3;
  readonly won: boolean;
}

export const LOOK_SENS = 0.0024;
export const PITCH_LIMIT = 1.35;
export const EYE_HEIGHT = 1.6;
export const MAG_SIZE = 10;
export const RELOAD_SECONDS = 1.6;
export const FIRE_COOLDOWN_SECONDS = 0.18;
export const WALK_SPEED = 4.2;
export const SPRINT_SPEED = 6.5;
export const PLAYER_START = { x: 0, z: 9 } as const;
/** Floor distance at which a warden notices the player. */
export const WARDEN_ALERT_RANGE = 11;
/** Patrol angular rate (rad/s): about 0.3 m/s at the widest patrol, a slow guard walk. */
export const WARDEN_PATROL_RATE = 0.75;
/** Walkable corridor interior (walls sit just outside these bounds). */
export const CORRIDOR = { minX: -2.2, maxX: 2.2, minZ: -14, maxZ: 10 } as const;
export const PLAYER_MAX_HP = 100;
export const PLAYER_RADIUS = 0.3;
/** Wardens only shoot a player they can see inside this range. */
export const WARDEN_FIRE_RANGE = 13;
/** Seconds a warden needs to react once the player steps into its line of sight. */
export const WARDEN_REACTION_SECONDS = 0.9;
export const WARDEN_FIRE_INTERVAL = 1.15;
export const WARDEN_DAMAGE = 6;
export const RUN_SEED = 0x5eed17;

export interface CoverBox {
  readonly id: string;
  readonly kind: "bulkhead" | "crate";
  readonly min: Vec3;
  readonly max: Vec3;
}

/**
 * Service-deck cover. Four half-width bulkheads alternate sides down the deck, so each warden past the first is out of
 * sight until the player advances past the bulkhead hiding it; crates are low cover beside them. Shots and warden fire
 * both stop at these boxes (scene.ts draws them from this list).
 */
export const BULKHEADS: readonly CoverBox[] = [
  { id: "bulkhead-0", kind: "bulkhead", min: [-2.8, 0, 3.75], max: [0.6, 2.7, 4.25] },
  { id: "bulkhead-1", kind: "bulkhead", min: [-0.6, 0, -2.75], max: [2.8, 2.7, -2.25] },
  { id: "bulkhead-2", kind: "bulkhead", min: [-2.8, 0, -6.25], max: [0.6, 2.7, -5.75] },
  { id: "bulkhead-3", kind: "bulkhead", min: [-0.6, 0, -11.05], max: [2.8, 2.7, -10.55] }
];
/** Crate footprints (x, z); the crate GLB is drawn 0.95 x 0.69 x 0.74 m. */
export const CRATE_SPOTS: readonly (readonly [number, number])[] = [
  [-1.9, 7.0], [1.9, -1.2], [-1.9, -3.3], [1.9, -9.3], [1.9, -13.0], [-1.9, -13.3]
];
export const CRATE_SIZE: Vec3 = [0.95, 0.69, 0.74];
export const COVER: readonly CoverBox[] = [
  ...BULKHEADS,
  ...CRATE_SPOTS.map(([x, z], i): CoverBox => ({
    id: `crate-${i}`, kind: "crate",
    min: [x - CRATE_SIZE[0] / 2, 0, z - CRATE_SIZE[2] / 2], max: [x + CRATE_SIZE[0] / 2, CRATE_SIZE[1], z + CRATE_SIZE[2] / 2]
  }))
];

// Five armoured wardens stationed down the service deck, one per bulkhead bay. The hit sphere sits on the torso
// (centre y 1.3 on a 1.85 m body standing on the deck). The first stands in the open ahead of spawn so the opening
// exchange is fair and learnable; each deeper warden is hidden behind a bulkhead until the player advances, and the
// last two stand in the red exit wash. The deeper three walk a short patrol until they see the player.
export const TARGETS: readonly TargetDef[] = [
  { id: "sentry-0", center: [1.2, 1.3, 0.8], radius: 0.55, maxHp: 4 },
  { id: "sentry-1", center: [-1.3, 1.3, -4.6], radius: 0.55, maxHp: 4 },
  { id: "sentry-2", center: [0.8, 1.3, -7.6], radius: 0.55, maxHp: 4, patrol: 0.5 },
  { id: "sentry-3", center: [-1.2, 1.3, -9.8], radius: 0.55, maxHp: 4, patrol: 0.6 },
  { id: "sentry-4", center: [-0.2, 1.3, -12.6], radius: 0.55, maxHp: 5, patrol: 0.7 }
];

function targetState(def: TargetDef): TargetState {
  return {
    id: def.id, center: def.center, home: def.center, radius: def.radius, patrol: def.patrol ?? 0,
    hp: def.maxHp, alive: true, alerted: false, patrolPhase: 0, patrolDistance: 0,
    seesPlayer: false, fireClock: WARDEN_REACTION_SECONDS, shotsAtPlayer: 0
  };
}

export function createRun(seed: number = RUN_SEED): RunState {
  return {
    status: "playing",
    x: PLAYER_START.x,
    z: PLAYER_START.z,
    yaw: 0,
    pitch: 0,
    ammo: MAG_SIZE,
    reloading: false,
    reloadClock: 0,
    fireCooldown: 0,
    shotsFired: 0,
    hits: 0,
    kills: 0,
    score: 0,
    resets: 0,
    frame: 0,
    hp: PLAYER_MAX_HP,
    damageTaken: 0,
    hurtFrame: -1,
    rng: seed >>> 0,
    seed: seed >>> 0,
    targets: TARGETS.map(targetState)
  };
}

/** Restore the baseline run in place; `resets` keeps counting across resets. */
export function resetRun(run: RunState): RunState {
  const fresh = createRun(run.seed);
  run.status = fresh.status;
  run.x = fresh.x;
  run.z = fresh.z;
  run.yaw = fresh.yaw;
  run.pitch = fresh.pitch;
  run.ammo = fresh.ammo;
  run.reloading = fresh.reloading;
  run.reloadClock = fresh.reloadClock;
  run.fireCooldown = fresh.fireCooldown;
  run.shotsFired = fresh.shotsFired;
  run.hits = fresh.hits;
  run.kills = fresh.kills;
  run.score = fresh.score;
  run.frame = fresh.frame;
  run.hp = fresh.hp;
  run.damageTaken = fresh.damageTaken;
  run.hurtFrame = fresh.hurtFrame;
  run.rng = fresh.rng;
  run.targets = fresh.targets;
  run.resets += 1;
  return run;
}

/**
 * Gate raw-pointer look updates on active pointer lock or an active
 * unlocked pointer drag so passive cursor motion onto the canvas never
 * rotates the camera away from the spawn target.
 */
export function shouldApplyLook(pointerLockActive: boolean, pointerDragActive: boolean): boolean {
  return pointerLockActive || pointerDragActive;
}

/** E5 raw-pointer look: pixels this frame at LOOK_SENS rad/px. */
export function applyLook(run: RunState, dx: number, dy: number): void {
  run.yaw -= dx * LOOK_SENS;
  run.pitch = clamp(run.pitch - dy * LOOK_SENS, -PITCH_LIMIT, PITCH_LIMIT);
}

export function lookDirection(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

export function eyePosition(run: RunState): Vec3 {
  return [run.x, EYE_HEIGHT, run.z];
}

/** Yaw-relative WASD locomotion, clamped to the corridor interior and blocked by bulkheads and crates. */
export function applyMove(
  run: RunState,
  input: { readonly forward: number; readonly strafe: number; readonly sprint: boolean },
  dt: number
): void {
  if (run.status !== "playing" || dt <= 0) return;
  const len = Math.hypot(input.forward, input.strafe);
  if (len === 0) return;
  const speed = (input.sprint ? SPRINT_SPEED : WALK_SPEED) * dt;
  const f = input.forward / Math.max(1, len);
  const s = input.strafe / Math.max(1, len);
  // Forward on the floor plane is (-sin yaw, -cos yaw); right is (cos yaw, -sin yaw).
  const nx = clamp(run.x + (-Math.sin(run.yaw) * f + Math.cos(run.yaw) * s) * speed, CORRIDOR.minX, CORRIDOR.maxX);
  if (!blockedAt(nx, run.z)) run.x = nx;
  const nz = clamp(run.z + (-Math.cos(run.yaw) * f - Math.sin(run.yaw) * s) * speed, CORRIDOR.minZ, CORRIDOR.maxZ);
  if (!blockedAt(run.x, nz)) run.z = nz;
}

/** True when a player body (PLAYER_RADIUS) centred at (x, z) would overlap a cover box. */
export function blockedAt(x: number, z: number): boolean {
  return COVER.some((box) =>
    x > box.min[0] - PLAYER_RADIUS && x < box.max[0] + PLAYER_RADIUS && z > box.min[2] - PLAYER_RADIUS && z < box.max[2] + PLAYER_RADIUS
  );
}

/** Manual reload (bound to E; the bot reloads in cover). No-op on a full magazine. */
export function startReload(run: RunState): boolean {
  if (run.status !== "playing" || run.reloading || run.ammo >= MAG_SIZE) return false;
  run.reloading = true;
  run.reloadClock = RELOAD_SECONDS;
  return true;
}

/** Advance cooldown/reload clocks and warden patrol/alert. An empty magazine auto-reloads. */
export function tickRun(run: RunState, dt: number): void {
  run.frame += 1;
  if (run.status === "playing" && dt > 0) stepWardens(run, dt);
  if (run.fireCooldown > 0) run.fireCooldown = Math.max(0, run.fireCooldown - dt);
  if (run.reloading) {
    run.reloadClock -= dt;
    if (run.reloadClock <= 0) {
      run.reloading = false;
      run.reloadClock = 0;
      run.ammo = MAG_SIZE;
    }
  }
}

/**
 * Hitscan from the eye along the look direction against alive target
 * spheres and the cover boxes; the nearest surface wins, so a warden behind
 * a bulkhead or crate cannot be hit.
 */
export function tryFire(run: RunState): FireResult {
  if (run.status === "won") return { fired: false, reason: "won", won: true };
  if (run.status === "down") return { fired: false, reason: "down", won: false };
  if (run.reloading) return { fired: false, reason: "reloading", won: false };
  if (run.fireCooldown > 0) return { fired: false, reason: "cooldown", won: false };
  if (run.ammo <= 0) {
    run.reloading = true;
    run.reloadClock = RELOAD_SECONDS;
    return { fired: false, reason: "empty", won: false };
  }

  run.ammo -= 1;
  run.shotsFired += 1;
  run.fireCooldown = FIRE_COOLDOWN_SECONDS;
  if (run.ammo === 0) {
    run.reloading = true;
    run.reloadClock = RELOAD_SECONDS;
  }

  const origin = eyePosition(run);
  const dir = lookDirection(run.yaw, run.pitch);
  let best: { target: TargetState; t: number } | undefined;
  for (const target of run.targets) {
    if (!target.alive) continue;
    const t = raySphere(origin, dir, target.center, target.radius);
    if (t !== undefined && (best === undefined || t < best.t)) best = { target, t };
  }
  let wall: { box: CoverBox; t: number } | undefined;
  for (const box of COVER) {
    const t = rayAabb(origin, dir, box.min, box.max);
    if (t !== undefined && (wall === undefined || t < wall.t)) wall = { box, t };
  }
  if (wall && (!best || wall.t < best.t)) {
    const p: Vec3 = [origin[0] + dir[0] * wall.t, origin[1] + dir[1] * wall.t, origin[2] + dir[2] * wall.t];
    return { fired: true, blockedBy: wall.box.id, hitPoint: p, won: false };
  }
  if (!best) return { fired: true, won: false };

  const { target, t } = best;
  target.hp -= 1;
  target.alerted = true;
  run.hits += 1;
  run.score += 25;
  const hitPoint: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
  if (target.hp > 0) return { fired: true, hitTargetId: target.id, hitPoint, won: false };

  target.alive = false;
  run.kills += 1;
  run.score += 100;
  const won = run.targets.every((candidate) => !candidate.alive);
  if (won) run.status = "won";
  return { fired: true, hitTargetId: target.id, killedTargetId: target.id, hitPoint, won };
}

/**
 * Wardens notice a player they can see inside WARDEN_ALERT_RANGE; until then patrollers walk their lateral beat.
 * An alerted warden with line of sight shoots after a reaction delay; breaking line of sight (cover) resets it.
 */
export function stepWardens(run: RunState, dt: number): void {
  const eye = eyePosition(run);
  for (const target of run.targets) {
    if (!target.alive) { target.seesPlayer = false; continue; }
    const dist = Math.hypot(run.x - target.center[0], run.z - target.center[2]);
    target.seesPlayer = dist <= WARDEN_FIRE_RANGE && hasLineOfSight(wardenEye(target), eye);
    if (!target.alerted && target.seesPlayer && dist <= WARDEN_ALERT_RANGE) target.alerted = true;
    if (target.alerted && target.seesPlayer) {
      target.fireClock -= dt;
      if (target.fireClock <= 0) {
        target.shotsAtPlayer += 1;
        target.fireClock = WARDEN_FIRE_INTERVAL + nextRandom(run) * 0.5;
        const chance = clamp(0.62 - dist * 0.035, 0.2, 0.55);
        if (nextRandom(run) < chance) {
          run.hp = Math.max(0, run.hp - WARDEN_DAMAGE);
          run.damageTaken += WARDEN_DAMAGE;
          run.hurtFrame = run.frame;
          if (run.hp <= 0) run.status = "down";
        }
      }
    } else {
      target.fireClock = Math.max(target.fireClock, WARDEN_REACTION_SECONDS);
    }
    if (run.status !== "playing") return;
    if (target.alerted || target.patrol <= 0) continue;
    const before = target.center[0];
    target.patrolPhase += dt * WARDEN_PATROL_RATE;
    const x = target.home[0] + Math.sin(target.patrolPhase) * target.patrol;
    target.patrolDistance += Math.abs(x - before);
    target.center = [x, target.home[1], target.home[2]];
  }
}

/** Warden eye point (head height on the 1.85 m body). */
export function wardenEye(target: { readonly center: Vec3 }): Vec3 {
  return [target.center[0], 1.65, target.center[2]];
}

/** True when the segment a -> b crosses no cover box. */
export function hasLineOfSight(a: Vec3, b: Vec3): boolean {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 1e-6) return true;
  const dir: Vec3 = [d[0] / len, d[1] / len, d[2] / len];
  return !COVER.some((box) => {
    const t = rayAabb(a, dir, box.min, box.max);
    return t !== undefined && t < len;
  });
}

/** Can the player's eye see this warden's torso centre (the hit sphere)? */
export function playerSees(run: RunState, target: { readonly center: Vec3 }): boolean {
  return hasLineOfSight(eyePosition(run), target.center);
}

/** Slab test: smallest non-negative ray parameter inside the box, if any. */
export function rayAabb(origin: Vec3, dir: Vec3, min: Vec3, max: Vec3): number | undefined {
  let t0 = 0;
  let t1 = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const o = origin[i]!, d = dir[i]!, lo = min[i]!, hi = max[i]!;
    if (Math.abs(d) < 1e-9) {
      if (o < lo || o > hi) return undefined;
      continue;
    }
    let a = (lo - o) / d, b = (hi - o) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return undefined;
  }
  return t0;
}

/** mulberry32 step on the run's seeded state, in [0, 1). */
export function nextRandom(run: { rng: number }): number {
  run.rng = (run.rng + 0x6d2b79f5) >>> 0;
  let t = run.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Smallest positive ray parameter entering the sphere, if any. */
export function raySphere(origin: Vec3, dir: Vec3, center: Vec3, radius: number): number | undefined {
  const ox = center[0] - origin[0];
  const oy = center[1] - origin[1];
  const oz = center[2] - origin[2];
  const tca = ox * dir[0] + oy * dir[1] + oz * dir[2];
  const d2 = ox * ox + oy * oy + oz * oz - tca * tca;
  const r2 = radius * radius;
  if (d2 > r2) return undefined;
  const thc = Math.sqrt(r2 - d2);
  const t0 = tca - thc;
  if (t0 > 0) return t0;
  const t1 = tca + thc;
  return t1 > 0 ? t1 : undefined;
}

/** Corridor z beyond which a warden stands in the red exit alarm wash (scene.ts: wash light at z -13.6). */
export const ALARM_WASH_Z = -8;
/** Half-angle (rad) of the view cone that counts a warden as in view (the camera fov is 60 deg). */
export const VIEW_HALF_ANGLE = (24 * Math.PI) / 180;

/** The corridor alarm is raised once any living warden has noticed the player or been hit. */
export function alarmRaised(run: RunState): boolean {
  return run.status === "playing" && run.targets.some((target) => target.alive && target.alerted);
}

/**
 * The nearest living warden inside the player's view cone with a clear line of sight, and whether it
 * stands in the red exit wash (the silhouette of the §6.1 frame).
 */
export function wardenInView(run: RunState): { readonly id: string; readonly inAlarmWash: boolean } | null {
  const eye = eyePosition(run);
  const dir = lookDirection(run.yaw, run.pitch);
  let best: { id: string; inAlarmWash: boolean; d: number } | null = null;
  for (const target of run.targets) {
    if (!target.alive) continue;
    const dx = target.center[0] - eye[0];
    const dy = target.center[1] - eye[1];
    const dz = target.center[2] - eye[2];
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-6) continue;
    const cos = (dx * dir[0] + dy * dir[1] + dz * dir[2]) / d;
    if (cos < Math.cos(VIEW_HALF_ANGLE)) continue;
    if (!hasLineOfSight(eye, target.center)) continue;
    if (!best || d < best.d) best = { id: target.id, inAlarmWash: target.center[2] <= ALARM_WASH_Z, d };
  }
  return best ? { id: best.id, inAlarmWash: best.inAlarmWash } : null;
}

export function targetsAlive(run: RunState): number {
  return run.targets.filter((target) => target.alive).length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
