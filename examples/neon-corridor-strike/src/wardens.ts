// Neon Corridor Strike — warden clip selection (pure: no DOM, no engine import).
// Picks the HY-Motion clip each warden plays from the run rules, so every visible warden is driven by real clips through
// createHumanoidAnimator (main.ts) and never freezes: patrol walk (distance-driven) or a slow guard hold while the
// player is far, an alert raise on first sight, rifle bursts while in range, a hit stagger on every hit, and a death
// collapse held until the run resets.

export type WardenClip = "patrol" | "alert" | "attack" | "hit" | "death" | "reload" | "interact";

/** Range inside which an alerted warden fires bursts (attack clip) instead of holding its scan. */
export const WARDEN_ATTACK_RANGE = 7.5;
export const WARDEN_ALERT_SECONDS = 1.1;
export const WARDEN_HIT_SECONDS = 0.55;

export interface WardenView {
  clip: WardenClip;
  loop: boolean;
  /** Seconds in the current clip state (drives one-shot exits). */
  stateTime: number;
  wasAlerted: boolean;
  dead: boolean;
  /** Sim-world facing yaw: 0 faces +Z (the warden GLB's measured forward); unalerted wardens face down the lane toward spawn. */
  yaw: number;
  lastHp: number;
}

export function createWardenView(maxHp: number): WardenView {
  return { clip: "patrol", loop: true, stateTime: 0, wasAlerted: false, dead: false, yaw: 0, lastHp: maxHp };
}

export function resetWardenView(view: WardenView, maxHp: number): void {
  Object.assign(view, createWardenView(maxHp));
}

function enter(view: WardenView, clip: WardenClip, loop: boolean): void {
  if (view.clip === clip && view.loop === loop) return;
  view.clip = clip;
  view.loop = loop;
  view.stateTime = 0;
}

export interface WardenTargetLike {
  readonly alive: boolean;
  readonly hp: number;
  readonly alerted: boolean;
  readonly center: readonly [number, number, number];
}

/** Advance one warden's presentation from its rules state and the player's floor position. */
export function stepWardenView(view: WardenView, target: WardenTargetLike, player: { readonly x: number; readonly z: number }, dt: number): WardenView {
  view.stateTime += dt;
  if (!target.alive) {
    if (!view.dead) {
      view.dead = true;
      enter(view, "death", false);
    }
    view.lastHp = target.hp;
    return view;
  }
  const dx = player.x - target.center[0];
  const dz = player.z - target.center[2];
  const tookHit = target.hp < view.lastHp;
  view.lastHp = target.hp;
  if (tookHit) {
    enter(view, "hit", false);
    view.stateTime = 0;
  } else if (target.alerted && !view.wasAlerted) {
    enter(view, "alert", false);
  }
  view.wasAlerted = target.alerted;
  if (target.alerted) view.yaw = Math.atan2(dx, dz);
  const busy = (view.clip === "hit" && view.stateTime < WARDEN_HIT_SECONDS) || (view.clip === "alert" && view.stateTime < WARDEN_ALERT_SECONDS);
  if (!busy) {
    if (target.alerted && Math.hypot(dx, dz) <= WARDEN_ATTACK_RANGE) enter(view, "attack", true);
    else enter(view, "patrol", true);
  }
  return view;
}
