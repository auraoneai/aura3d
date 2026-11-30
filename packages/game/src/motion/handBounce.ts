import { resolveBone } from "./boneAttach";

/** A world-space point as an `[x, y, z]` tuple in metres, used throughout the hand-bounce (dribble) helpers. */
export type HandBounceVec3 = readonly [number, number, number];

/** The timing and palm heights of one dribble profile (standing or running). Heights are metres above the floor. */
export interface HandBounceGait {
  /** Seconds per bounce. */
  readonly period: number;
  /** Palm height above the floor at the meet (top of the bounce). */
  readonly palmTop: number;
  /** Palm height above the floor at the push (lowest the hand is asked to reach). */
  readonly palmPush: number;
}

/**
 * Options for {@link createHandBounce}, {@link resolveHandBounceConfig} and {@link measureHandBall}. Every field
 * is optional; the defaults describe a basketball dribbled by an adult-sized character, in metres and seconds.
 */
export interface HandBounceOptions {
  /** Which hand bounces the ball. Mirrors the overlay's bone roles. Default "right". */
  readonly hand?: "left" | "right";
  /** Default 0.13 (a basketball). The ball centre is on the floor plus this radius at the bounce. */
  readonly ballRadius?: number;
  /** World Y of the floor. Palm heights are relative to it. Default 0. */
  readonly floorY?: number;
  /** How far below the shoulder the arm alone can reach. Palm targets are clamped to it. Default 0.55. */
  readonly armReach?: number;
  /** Palm centroid rides this far above the ball crown while in contact. Default 0.09. */
  readonly ballGap?: number;
  /** Standing profile; defaults are the Aura Hoops numbers (0.46 s, palm 1.02 to 0.50 m). */
  readonly standing?: Partial<HandBounceGait>;
  /** Running profile (lower apex, shorter period); defaults 0.30 s, palm 0.88 to 0.54 m. */
  readonly running?: Partial<HandBounceGait>;
  /** Horizontal speed (m/s) above which the running profile applies. Default 0.45. */
  readonly runSpeed?: number;
  /** The ball never strays further than this horizontally from the palm while dribbling. Default 0.25. */
  readonly maxOffset?: number;
  /** Running only: the ball lands ahead of the hand along the direction of travel by `speed * leadGain`, at most `leadMax`. Defaults 0.02 s and 0.10 m. */
  readonly leadGain?: number;
  /** Upper limit of the running lead in metres. Default 0.10. */
  readonly leadMax?: number;
  /** Skeleton bone names; the overlay then names the bones that actually exist. */
  readonly boneNames?: readonly string[];
  /** Phase landmarks of one bounce (0 = palm meets ball at the top). */
  readonly phases?: Partial<HandBouncePhases>;
}

/**
 * Where the landmarks of one bounce fall, as fractions of the cycle from 0 (palm meets ball at the top) to 1.
 * Keep them in increasing order: `rideEnd`, `palmTurn`, `floorAt`, `catchFrom`. The order is not checked, and
 * values out of order give a broken cycle.
 */
export interface HandBouncePhases {
  /** Palm and ball ride together down to here. Default 0.35. */
  readonly rideEnd: number;
  /** The palm turns around here while the ball keeps going down. Default 0.60. */
  readonly palmTurn: number;
  /** The ball meets the floor here. Default 0.66. */
  readonly floorAt: number;
  /** The palm is back on the ball and carries it again from here. Default 0.92. */
  readonly catchFrom: number;
}

/**
 * A {@link HandBounceOptions} with every default filled in, plus the derived `floorBallY`. Returned by
 * {@link resolveHandBounceConfig} and exposed as `HandBounce.config`; the pure cycle functions take it as their
 * first argument.
 */
export interface HandBounceConfig {
  readonly hand: "left" | "right";
  readonly ballRadius: number;
  readonly floorY: number;
  readonly armReach: number;
  readonly ballGap: number;
  readonly standing: HandBounceGait;
  readonly running: HandBounceGait;
  readonly runSpeed: number;
  readonly maxOffset: number;
  readonly leadGain: number;
  readonly leadMax: number;
  readonly phases: HandBouncePhases;
  /** Ball centre height at the floor contact. */
  readonly floorBallY: number;
}

/** Palm height, ball height and body effort at one phase of the bounce, from {@link handBounceCycle}. */
export interface HandBounceCycle {
  /** Palm target height (world Y). */
  readonly palmY: number;
  /** Ball centre height following the cycle (before it is retargeted to the rendered palm). */
  readonly ballY: number;
  /** 0 to 1: how hard the body works into the push (crouch for a standing handler, waist bend for a runner). */
  readonly effort: number;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Fills in the defaults of a {@link HandBounceOptions} and returns the config the pure cycle functions take.
 * Partial `standing`, `running` and `phases` objects are merged over their defaults. `boneNames` is not part of
 * the config; only {@link createHandBounce} uses it.
 * @example
 * ```ts
 * import { resolveHandBounceConfig } from "@aura3d/engine/game";
 *
 * const config = resolveHandBounceConfig({ hand: "left", ballRadius: 0.12, standing: { period: 0.5 } });
 * console.log(config.floorBallY); // 0.12: ball centre height when it touches the floor
 * console.log(config.standing); // { period: 0.5, palmTop: 1.02, palmPush: 0.5 }
 * ```
 */
export function resolveHandBounceConfig(options: HandBounceOptions = {}): HandBounceConfig {
  const ballRadius = options.ballRadius ?? 0.13;
  const floorY = options.floorY ?? 0;
  return {
    hand: options.hand ?? "right",
    ballRadius,
    floorY,
    armReach: options.armReach ?? 0.55,
    ballGap: options.ballGap ?? 0.09,
    standing: { period: 0.46, palmTop: 1.02, palmPush: 0.5, ...options.standing },
    running: { period: 0.3, palmTop: 0.88, palmPush: 0.54, ...options.running },
    runSpeed: options.runSpeed ?? 0.45,
    maxOffset: options.maxOffset ?? 0.25,
    leadGain: options.leadGain ?? 0.02,
    leadMax: options.leadMax ?? 0.1,
    phases: { rideEnd: 0.35, palmTurn: 0.6, floorAt: 0.66, catchFrom: 0.92, ...options.phases },
    floorBallY: floorY + ballRadius
  };
}

/**
 * Palm height, ball height and body effort for phase `t` (0..1). `shoulderY` is the live world Y of the dribbling shoulder.
 * `moving` selects the running profile. The palm never rises within 0.3 m of the shoulder, and its push target is
 * held to `armReach` below the shoulder (the palm dips a further 0.06 m as it turns), so a tall shoulder keeps
 * the hand high.
 * @example
 * ```ts
 * import { handBounceCycle, resolveHandBounceConfig } from "@aura3d/engine/game";
 *
 * const config = resolveHandBounceConfig();
 * const meet = handBounceCycle(config, 0, 1.4); // { palmY: 1.02, ballY: 0.93, effort: 0 }
 * const floor = handBounceCycle(config, config.phases.floorAt, 1.4); // ballY 0.13: the ball is on the floor
 * console.log(meet.palmY, floor.ballY, floor.effort);
 * ```
 */
export function handBounceCycle(config: HandBounceConfig, t: number, shoulderY: number, moving = false): HandBounceCycle {
  const gait = moving ? config.running : config.standing;
  const { rideEnd, palmTurn, floorAt } = config.phases;
  const top = Math.min(config.floorY + gait.palmTop, shoulderY - 0.3);
  const push = Math.max(config.floorY + gait.palmPush, shoulderY - config.armReach);
  const low = push - 0.06;
  let palmY: number;
  let effort: number;
  if (t < rideEnd) {
    const s = t / rideEnd;
    effort = Math.pow(s, 1.6);
    palmY = lerp(top, push, effort);
  } else if (t < palmTurn) {
    const s = (t - rideEnd) / (palmTurn - rideEnd);
    effort = 1;
    palmY = lerp(push, low, 1 - (1 - s) * (1 - s));
  } else {
    // The palm stays at its lowest until the ball has met the floor, then rises with it (it receives the ball on the way up).
    const s = Math.max(0, (t - floorAt) / (1 - floorAt));
    // The body stays sunk a little past the floor contact (the arm cannot follow the ball down without it), then comes up.
    const e = Math.max(0, (t - floorAt - 0.08) / (1 - floorAt - 0.08));
    effort = 1 - smoothstep(e);
    palmY = lerp(low, top, smoothstep(s));
  }
  return { palmY, ballY: handBounceBallY(config, t, palmY, push - config.ballGap, top - config.ballGap), effort };
}

/**
 * Ball centre height for phase `t`. `palmY` is the palm the ball rides while in contact (pass the RENDERED palm so the ball
 * cannot leave a hand that could not follow its target); `releaseY` is the ball height when it leaves the palm and `catchY`
 * the height of the palm that receives it. In the air the ball falls to the floor and rebounds, so the bounce point is always
 * `config.floorBallY`.
 * @example
 * ```ts
 * import { handBounceBallY, resolveHandBounceConfig } from "@aura3d/engine/game";
 *
 * const config = resolveHandBounceConfig();
 * const renderedPalmY = 0.9;
 * const riding = handBounceBallY(config, 0.1, renderedPalmY, 0.41, 0.93); // 0.81: the palm height minus ballGap
 * const bounce = handBounceBallY(config, config.phases.floorAt, renderedPalmY, 0.41, 0.93); // 0.13: on the floor
 * console.log(riding, bounce);
 * ```
 */
export function handBounceBallY(config: HandBounceConfig, t: number, palmY: number, releaseY: number, catchY: number): number {
  const { rideEnd, floorAt, catchFrom } = config.phases;
  if (t < rideEnd) return palmY - config.ballGap;
  if (t < floorAt) {
    const s = (t - rideEnd) / (floorAt - rideEnd);
    return lerp(releaseY, config.floorBallY, Math.pow(s, 1.2));
  }
  if (t >= catchFrom) return palmY - config.ballGap;
  const s = (t - floorAt) / (catchFrom - floorAt);
  return lerp(config.floorBallY, catchY, 1 - Math.pow(1 - s, 1.7));
}

/**
 * 1 while the palm is on the ball (riding down, and the catch at the top), 0 while the ball is free in the air. Anything that
 * offsets the ball from the palm (stride lead, outward nudge) is scaled by `1 - weight`, so the ball is glued to the palm at the
 * contact points however fast the handler runs.
 * `phase` may be any number; it is wrapped into 0..1.
 * @example
 * ```ts
 * import { handBounceContactWeight, resolveHandBounceConfig } from "@aura3d/engine/game";
 *
 * const config = resolveHandBounceConfig();
 * const onPalm = handBounceContactWeight(config, 0.1); // 1
 * const inAir = handBounceContactWeight(config, config.phases.floorAt); // 0
 * const ikWeight = handBounceContactWeight(config, 0.95); // 1 again: the catch
 * console.log(onPalm, inAir, ikWeight);
 * ```
 */
export function handBounceContactWeight(config: HandBounceConfig, phase: number): number {
  const { rideEnd, floorAt, catchFrom } = config.phases;
  const t = ((phase % 1) + 1) % 1;
  if (t < rideEnd) return 1;
  if (t < floorAt) return 1 - smoothstep((t - rideEnd) / 0.1);
  if (t < catchFrom) return smoothstep((t - floorAt - 0.1) / (catchFrom - floorAt - 0.1));
  return 1;
}

/**
 * Horizontal ball position: directly under the palm. While the ball is in the air a runner's ball lands a little ahead of the
 * hand, only along the direction of travel and at most `leadMax`; a stationary handler gets no lead. The result is never more
 * than `maxOffset` from the palm.
 * @example
 * ```ts
 * import { handBounceBallXZ, resolveHandBounceConfig } from "@aura3d/engine/game";
 *
 * const config = resolveHandBounceConfig();
 * const palm: [number, number, number] = [0.3, 0.9, 0.2];
 * const runner = { x: 0, z: 0, vx: 0, vz: 4 }; // running at 4 m/s along +Z
 * const inAir = handBounceBallXZ(config, palm, runner, config.phases.floorAt); // { x: 0.3, z: 0.28 }: 8 cm ahead
 * const onPalm = handBounceBallXZ(config, palm, runner, 0.1); // { x: 0.3, z: 0.2 }: under the palm
 * console.log(inAir, onPalm);
 * ```
 */
export function handBounceBallXZ(
  config: HandBounceConfig,
  palm: HandBounceVec3,
  holder: { readonly x: number; readonly z: number; readonly vx: number; readonly vz: number },
  phase: number
): { x: number; z: number } {
  const free = 1 - handBounceContactWeight(config, phase);
  const speed = Math.hypot(holder.vx, holder.vz);
  let lx = 0;
  let lz = 0;
  if (speed > config.runSpeed) {
    const lead = Math.min(speed * config.leadGain, config.leadMax) * free;
    lx = (holder.vx / speed) * lead;
    lz = (holder.vz / speed) * lead;
  }
  const len = Math.hypot(lx, lz);
  const k = len > config.maxOffset ? config.maxOffset / len : 1;
  return { x: palm[0] + lx * k, z: palm[2] + lz * k };
}

/**
 * Clamp a palm target into the arm's reach sphere around the shoulder (a target the arm cannot reach makes the hand miss the ball).
 * Returns a new tuple: the target itself when it is in reach, otherwise the point on the reach sphere toward it.
 * @example
 * ```ts
 * import { clampPalmReach } from "@aura3d/engine/game";
 *
 * const shoulder: [number, number, number] = [0, 1.4, 0];
 * const wanted: [number, number, number] = [0, 0.4, 0]; // 1 m below the shoulder
 * const reachable = clampPalmReach(shoulder, wanted, 0.55); // [0, 0.85, 0]
 * console.log(reachable);
 * ```
 */
export function clampPalmReach(shoulder: HandBounceVec3, target: HandBounceVec3, reach: number): [number, number, number] {
  const dx = target[0] - shoulder[0];
  const dy = target[1] - shoulder[1];
  const dz = target[2] - shoulder[2];
  const d = Math.hypot(dx, dy, dz);
  if (d <= reach || d < 1e-9) return [target[0], target[1], target[2]];
  const k = reach / d;
  return [shoulder[0] + dx * k, shoulder[1] + dy * k, shoulder[2] + dz * k];
}

/**
 * Upper-body pitch angles (radians, forward positive) for a handler bouncing the ball: stationary handlers crouch into the push, runners bend at the waist.
 * `effort` is 0..1 (see `HandBounceCycle.effort`); `leanScale` scales the spine and chest (and, when moving, the head).
 * @example
 * ```ts
 * import { handBounceOverlayAngles } from "@aura3d/engine/game";
 *
 * const standing = handBounceOverlayAngles(1, false); // { spine: 0.85, chest: 0.6, head: -0.22 }
 * const running = handBounceOverlayAngles(0, true, 0.5); // half the default waist bend
 * console.log(standing.spine, running.spine);
 * ```
 */
export function handBounceOverlayAngles(effort: number, moving: boolean, leanScale = 1): { spine: number; chest: number; head: number } {
  if (moving) {
    const lean = (1.28 + 0.77 * effort) * leanScale;
    return { spine: lean * 0.55, chest: lean * 0.45, head: -lean * 0.6 };
  }
  return { spine: (0.3 + 0.55 * effort) * leanScale, chest: (0.2 + 0.4 * effort) * leanScale, head: -0.22 };
}

/** The extra rotation {@link HandBounceOverlay} asks for on one upper-body bone. */
export interface HandBounceOverlayBone {
  /** Pitch about the actor's local X (radians, positive bends forward over the ball). */
  readonly pitch: number;
}

/**
 * How the upper body should bend over the ball this frame, from `HandBounce.overlay`. It names bones and angles
 * only; applying them to the rig is up to the game.
 */
export interface HandBounceOverlay {
  /** "overlay" for a runner (apply on top of the locomotion clip), "pose" for a stationary handler (replace the pose). */
  readonly mode: "overlay" | "pose";
  /** Upper-body bones only. Leg, hip and foot bones are never named, so the clip keeps owning the stride. */
  readonly bones: Readonly<Record<string, HandBounceOverlayBone>>;
  /** 0 to 1: how hard the body is working into the push this frame. */
  readonly effort: number;
  /** Bone names for the dribbling arm (resolved against `boneNames` when given) for the game's arm solver. */
  readonly arm: { readonly upper: string; readonly forearm: string };
}

/**
 * What `HandBounce.step` needs each fixed step: the handler's speed and position, the live shoulder height and,
 * when the rig is live, the rendered palm.
 */
export interface HandBounceInput {
  /** Horizontal speed in m/s or an explicit flag. */
  readonly moving?: boolean;
  /** Horizontal speed in m/s. Above `runSpeed` the running profile applies. Ignored when `moving` is set. */
  readonly speed?: number;
  /** World Y of the dribbling shoulder (live from the rig). */
  readonly shoulderY: number;
  /** The palm as rendered this frame, if the rig is live; the ball rides it. Without it the cycle's palm height is used. */
  readonly palm?: HandBounceVec3;
  /** The handler's world position (`x`, `z`) and velocity (`vx`, `vz`, m/s) on the ground plane. */
  readonly holder: { readonly x: number; readonly z: number; readonly vx: number; readonly vz: number };
  /** Dead ball (check, inbound): phase is held at the meet and the ball sits in the palm. */
  readonly hold?: boolean;
}

/** Where the ball is after one `HandBounce.step` or `place`, with the phase data that produced it. */
export interface HandBounceFrame {
  /** Position in the bounce cycle, 0 to 1 (0 is the palm meeting the ball at the top). */
  readonly phase: number;
  /** True when the running profile was used. */
  readonly moving: boolean;
  /** 1 while the palm is on the ball, 0 while the ball is in the air (see {@link handBounceContactWeight}). */
  readonly contact: number;
  /** 0 to 1: how hard the body works into the push. */
  readonly effort: number;
  /** World Y of the palm: the rendered palm when one was passed, otherwise the cycle's target. */
  readonly palmY: number;
  /** Ball centre in world space. A fresh array each call. */
  readonly ball: [number, number, number];
  /** True on the steps where the ball centre is within 0.02 m of its floor height: the moment for a bounce sound. */
  readonly floorContact: boolean;
}

/**
 * A snapshot of the dribble from `HandBounce.state`: the fields of {@link HandBounceFrame} plus `releaseY` (ball
 * height when it last left the palm) and `active` (false before the first step and after `release` or `reset`).
 */
export interface HandBounceState {
  readonly phase: number;
  readonly moving: boolean;
  readonly contact: number;
  readonly effort: number;
  readonly palmY: number;
  readonly ball: readonly [number, number, number];
  readonly releaseY: number;
  readonly floorContact: boolean;
  readonly active: boolean;
}

/** The ball as it leaves the hand, from `HandBounce.release`. */
export interface HandBounceRelease {
  /** Ball centre in world space at the moment of release. */
  readonly position: [number, number, number];
  /** Finite-difference velocity of the ball at the hand: hand it to the pass or shot so the ball leaves without a pop. */
  readonly velocity: [number, number, number];
}

export interface HandBouncePlaceInput {
  readonly palm: HandBounceVec3;
  readonly holder: { readonly x: number; readonly z: number; readonly vx: number; readonly vz: number };
}

/**
 * A stateful dribble made by {@link createHandBounce}: it advances the bounce phase each fixed step and says
 * where the ball is.
 */
export interface HandBounce {
  /** The resolved options this dribble runs on. */
  readonly config: HandBounceConfig;
  /** Advance one fixed step (dt > 0, no wall clock) and place the ball. */
  step(dt: number, input: HandBounceInput): HandBounceFrame;
  /** Current phase, ball position and flags, without advancing anything. */
  state(): HandBounceState;
  /**
   * Re-place the ball for the CURRENT phase from a fresher palm without advancing the cycle. Call it after the rig has been
   * updated for the frame (the palm you passed to `step` can be one frame stale), so the ball is exactly under the hand that is drawn.
   */
  place(input: HandBouncePlaceInput): HandBounceFrame;
  /** Palm-free recipe for the body: waist bend, shoulder drop, head. Call after step(). */
  overlay(leanScale?: number): HandBounceOverlay;
  /** Leave the hand: current position and velocity for a pass, shot or drop. Stops the cycle. */
  release(): HandBounceRelease;
  /** Take a loose ball: the cycle resumes at the catch so the palm receives the ball where it is. */
  pickup(ball: HandBounceVec3): void;
  /** Return to phase 0 with the ball at the origin on the floor, inactive, for a new possession. */
  reset(): void;
}

const SIDE_PREFIX = { left: "left", right: "right" } as const;

/**
 * A dribble: one hand bounces a ball off the floor in time, with a standing and a running profile. Each `step`
 * advances the cycle by a fixed `dt` (no wall clock, so replays match) and returns the ball position; pass the
 * rendered palm so the ball stays under the hand that is drawn. It computes positions and bend angles only:
 * moving the ball node and posing the arm are up to the game. `step` throws when `dt` is not positive.
 * @example
 * ```ts
 * import { createHandBounce } from "@aura3d/engine/game";
 *
 * const dribble = createHandBounce({ hand: "right" });
 * const handler = { x: 0, z: 0, vx: 0, vz: 0 };
 * function fixedStep(dt: number, shoulderY: number): void {
 *   const frame = dribble.step(dt, { shoulderY, holder: handler, speed: Math.hypot(handler.vx, handler.vz) });
 *   console.log(frame.ball, frame.floorContact); // move the ball node here; play the bounce on floorContact
 *   const body = dribble.overlay();
 *   console.log(body.mode, body.bones); // spine, chest and head pitch to apply to the rig
 * }
 * fixedStep(1 / 60, 1.05);
 * ```
 */
export function createHandBounce(options: HandBounceOptions = {}): HandBounce {
  const config = resolveHandBounceConfig(options);
  const side = SIDE_PREFIX[config.hand];
  const names = options.boneNames;
  const pick = (role: string, fallback: string): string => (names ? resolveBone(names, role) ?? fallback : fallback);
  const spineName = pick("spine", "Spine");
  const chestName = names ? names.find((n) => /chest/i.test(n) && !/upper/i.test(n)) ?? spineName : "Chest";
  const headName = pick("head", "Head");
  const armUpper = pick(`${side}UpperArm`, config.hand === "left" ? "LeftUpperArm" : "RightUpperArm");
  const armFore = pick(`${side}Forearm`, config.hand === "left" ? "LeftForearm" : "RightForearm");

  let phase = 0;
  let moving = false;
  let releaseY = config.floorBallY + 0.4;
  let active = false;
  let contact = 1;
  let effort = 0;
  let palmY = config.floorY + config.standing.palmTop;
  let ball: [number, number, number] = [0, config.floorBallY, 0];
  let prevBall: [number, number, number] | undefined;
  let lastDt = 1 / 60;
  let floorContact = false;

  const placeOnPalm = (palm: HandBounceVec3, holder: HandBouncePlaceInput["holder"], hold: boolean): void => {
    if (hold) {
      ball = [palm[0], palm[1], palm[2]];
    } else {
      const at = handBounceBallXZ(config, palm, holder, phase);
      if (phase < config.phases.rideEnd) releaseY = palm[1] - config.ballGap;
      ball = [at.x, handBounceBallY(config, phase, palm[1], releaseY, palm[1] - config.ballGap), at.z];
    }
    palmY = palm[1];
    floorContact = ball[1] <= config.floorBallY + 0.02;
  };

  const frame = (): HandBounceFrame => ({ phase, moving, contact, effort, palmY, ball: [ball[0], ball[1], ball[2]], floorContact });

  return {
    config,
    step(dt, input) {
      if (!(dt > 0)) throw new Error("createHandBounce.step: dt must be a positive fixed step");
      moving = input.moving ?? (input.speed ?? 0) > config.runSpeed;
      const gait = moving ? config.running : config.standing;
      if (!active) {
        active = true;
        phase = 0;
        prevBall = undefined;
      }
      phase = input.hold ? 0 : (phase + dt / gait.period) % 1;
      const cyc = handBounceCycle(config, phase, input.shoulderY, moving);
      effort = input.hold ? 0 : cyc.effort;
      contact = handBounceContactWeight(config, phase);
      prevBall = [ball[0], ball[1], ball[2]];
      lastDt = dt;
      if (input.palm) {
        placeOnPalm(input.palm, input.holder, Boolean(input.hold));
      } else {
        palmY = cyc.palmY;
        ball = [input.holder.x, cyc.ballY, input.holder.z];
      }
      floorContact = ball[1] <= config.floorBallY + 0.02;
      return frame();
    },
    place(input) {
      placeOnPalm(input.palm, input.holder, false);
      return frame();
    },
    state() {
      return { phase, moving, contact, effort, palmY, ball: [ball[0], ball[1], ball[2]], releaseY, floorContact, active };
    },
    overlay(leanScale = 1) {
      const a = handBounceOverlayAngles(effort, moving, leanScale);
      return {
        mode: moving ? "overlay" : "pose",
        effort,
        bones: { [spineName]: { pitch: a.spine }, [chestName]: { pitch: a.chest }, [headName]: { pitch: a.head } },
        arm: { upper: armUpper, forearm: armFore }
      };
    },
    release() {
      const dt = Math.max(lastDt, 1e-6);
      const p = prevBall ?? ball;
      active = false;
      return {
        position: [ball[0], ball[1], ball[2]],
        velocity: [(ball[0] - p[0]) / dt, (ball[1] - p[1]) / dt, (ball[2] - p[2]) / dt]
      };
    },
    pickup(at) {
      active = true;
      phase = config.phases.catchFrom;
      releaseY = at[1];
      ball = [at[0], at[1], at[2]];
      prevBall = undefined;
    },
    reset() {
      phase = 0;
      active = false;
      moving = false;
      prevBall = undefined;
      ball = [0, config.floorBallY, 0];
    }
  };
}

/**
 * One recorded frame of a dribble for {@link measureHandBall}: the phase and the world positions of the palm
 * and the ball centre as drawn.
 */
export interface HandBounceSample {
  /** Bounce phase of the frame, as reported by `HandBounceFrame.phase`. */
  readonly phase: number;
  /** True for a running handler: the running limits apply to the sample. */
  readonly moving?: boolean;
  readonly palm: HandBounceVec3;
  readonly ball: HandBounceVec3;
  /** False when the ball is not in dribble state (loose, shot, pass): such samples are skipped. */
  readonly dribbling?: boolean;
}

/** Distances measured over a recorded dribble by {@link measureHandBall}, in metres. */
export interface HandBounceReport {
  /** Samples counted (those not marked `dribbling: false`). */
  readonly samples: number;
  /** Max palm-to-ball-centre distance at the meet and the catch (m). */
  readonly meetMax: number;
  /** Max palm-to-ball distance at the floor contact (m); NaN when no sample touched the floor. */
  readonly floorContactMax: number;
  /** Max horizontal (XZ) palm-to-ball distance at the floor contact (m); NaN when no sample touched the floor. */
  readonly floorContactXZMax: number;
  /** Highest palm height at the floor contact (m above the floor). */
  readonly floorContactPalmHeightMax: number;
  /** Lowest ball centre minus the ball radius over the floor: 0 when the ball bounces exactly on the floor. */
  readonly floorError: number;
  /** Max palm-to-ball distance over every dribble sample. */
  readonly maxDistance: number;
  /** Max horizontal palm-to-ball distance over every dribble sample. */
  readonly maxXZ: number;
  /** Samples in which the ball was at the floor. */
  readonly floorSamples: number;
  /** Samples at the meet and the catch (phase below 0.04 or just past `catchFrom`). */
  readonly meetSamples: number;
}

/**
 * The largest distances {@link measureHandBall} accepts, in metres. See {@link DEFAULT_HAND_BOUNCE_LIMITS} and
 * {@link RUNNING_HAND_BOUNCE_LIMITS}.
 */
export interface HandBounceLimits {
  /** Palm to ball centre at the meet and the catch: the ball surface touches the palm (ball radius + 0.05 m by default). */
  readonly meet: number;
  /** Palm to ball (3D) at the floor contact. */
  readonly floorContact: number;
  /** Horizontal palm to ball at the floor contact: the ball bounces under the hand. */
  readonly floorXZ: number;
  /** Highest the palm may be above the floor at the floor contact: the hand follows the ball down. */
  readonly floorPalmHeight: number;
  /** How far the lowest ball centre may be from floor plus ball radius: the ball must bounce on the floor. */
  readonly floorError: number;
  /** The ball never strays further than this horizontally from the palm while dribbling. */
  readonly maxXZ: number;
  /** The ball never strays further than this (3D) from the palm while dribbling. */
  readonly maxDistance: number;
}

/** Limits for a stationary handler (the Aura Hoops dribble is held to these). The meet limit is ball radius + 0.05 m: `measureHandBall` replaces it with the configured radius. */
export const DEFAULT_HAND_BOUNCE_LIMITS: HandBounceLimits = {
  meet: 0.18, floorContact: 0.6, floorXZ: 0.12, floorPalmHeight: 0.5, floorError: 0.02, maxXZ: 0.25, maxDistance: 0.9
};

/** Limits for a running handler: the ball may land up to 0.2 m ahead of the hand, and the hand may stay up to 0.6 m above the floor. */
export const RUNNING_HAND_BOUNCE_LIMITS: HandBounceLimits = {
  meet: 0.18, floorContact: 0.65, floorXZ: 0.2, floorPalmHeight: 0.6, floorError: 0.02, maxXZ: 0.25, maxDistance: 0.9
};

/**
 * Probe: feed per-frame palm and ball world positions of a dribble; returns the distances the game must keep small.
 * Call it from QA hooks and tools/game-checks. Returns the report plus `ok` and one readable line per limit exceeded
 * in `failures`; an empty input fails with "no dribble samples". Samples flagged `moving` are held to
 * `runningLimits`, the rest to `limits`.
 * @example
 * ```ts
 * import { createHandBounce, measureHandBall, type HandBounceSample } from "@aura3d/engine/game";
 *
 * const dribble = createHandBounce();
 * const samples: HandBounceSample[] = [];
 * for (let i = 0; i < 120; i += 1) {
 *   const frame = dribble.step(1 / 120, { shoulderY: 1.05, holder: { x: 0, z: 0, vx: 0, vz: 0 } });
 *   samples.push({ phase: frame.phase, palm: [0, frame.palmY, 0], ball: frame.ball }); // in a game: the rendered palm
 * }
 * const report = measureHandBall(samples);
 * if (!report.ok) console.warn(report.failures.join("; "));
 * ```
 */
export function measureHandBall(
  samples: readonly HandBounceSample[],
  options: HandBounceOptions & {
    readonly limits?: Partial<HandBounceLimits>;
    readonly runningLimits?: Partial<HandBounceLimits>;
    /** A sample counts as a floor contact when the ball centre is within this of floor + radius. Default 0.02; widen it for render-rate sampling. */
    readonly floorWindow?: number;
  } = {}
): HandBounceReport & { readonly ok: boolean; readonly failures: readonly string[] } {
  const config = resolveHandBounceConfig(options);
  const meetDefault = config.ballRadius + 0.05;
  const floorWindow = options.floorWindow ?? 0.02;
  const standingLimits: HandBounceLimits = { ...DEFAULT_HAND_BOUNCE_LIMITS, meet: meetDefault, ...options.limits };
  const runningLimits: HandBounceLimits = { ...RUNNING_HAND_BOUNCE_LIMITS, meet: meetDefault, ...options.runningLimits };
  let meetMax = 0;
  let floorMax = Number.NaN;
  let floorXZMax = Number.NaN;
  let floorPalm = Number.NaN;
  let maxDistance = 0;
  let maxXZ = 0;
  let lowest = Infinity;
  let floorSamples = 0;
  let meetSamples = 0;
  let used = 0;
  const failures: string[] = [];
  const fail = (message: string): void => { if (!failures.includes(message)) failures.push(message); };
  const worst = (cur: number, v: number): number => (Number.isNaN(cur) ? v : Math.max(cur, v));
  for (const s of samples) {
    if (s.dribbling === false) continue;
    used += 1;
    const lim = s.moving ? runningLimits : standingLimits;
    const mode = s.moving ? "running" : "standing";
    const d = Math.hypot(s.palm[0] - s.ball[0], s.palm[1] - s.ball[1], s.palm[2] - s.ball[2]);
    const xz = Math.hypot(s.palm[0] - s.ball[0], s.palm[2] - s.ball[2]);
    maxDistance = Math.max(maxDistance, d);
    maxXZ = Math.max(maxXZ, xz);
    lowest = Math.min(lowest, s.ball[1]);
    if (xz > lim.maxXZ) fail(`${mode}: ball strays ${xz.toFixed(3)} m horizontally from the palm > ${lim.maxXZ} m`);
    if (d > lim.maxDistance) fail(`${mode}: ball strays ${d.toFixed(3)} m from the hand > ${lim.maxDistance} m`);
    const t = ((s.phase % 1) + 1) % 1;
    if (t < 0.04 || t > config.phases.catchFrom + 0.01) {
      meetMax = Math.max(meetMax, d);
      meetSamples += 1;
      if (d > lim.meet) fail(`${mode}: palm to ball at the meet ${d.toFixed(3)} m > ${lim.meet.toFixed(2)} m`);
    }
    if (s.ball[1] <= config.floorBallY + floorWindow) {
      const h = s.palm[1] - config.floorY;
      floorMax = worst(floorMax, d);
      floorXZMax = worst(floorXZMax, xz);
      floorPalm = worst(floorPalm, h);
      floorSamples += 1;
      if (d > lim.floorContact) fail(`${mode}: palm to ball at the floor contact ${d.toFixed(3)} m > ${lim.floorContact} m`);
      if (xz > lim.floorXZ) fail(`${mode}: horizontal palm to ball at the floor contact ${xz.toFixed(3)} m > ${lim.floorXZ} m`);
      if (h > lim.floorPalmHeight) fail(`${mode}: palm ${h.toFixed(3)} m above the floor at the floor contact > ${lim.floorPalmHeight} m`);
    }
  }
  const floorError = used === 0 ? Number.NaN : Math.abs(lowest - config.floorBallY);
  if (used === 0) fail("no dribble samples");
  if (used > 0 && floorError > standingLimits.floorError) fail(`ball centre misses the floor by ${floorError.toFixed(3)} m > ${standingLimits.floorError} m`);
  return {
    samples: used,
    meetMax,
    floorContactMax: floorMax,
    floorContactXZMax: floorXZMax,
    floorContactPalmHeightMax: floorPalm,
    floorError,
    maxDistance,
    maxXZ,
    floorSamples,
    meetSamples,
    ok: failures.length === 0,
    failures
  };
}
