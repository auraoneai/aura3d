/**
 * Between-shot pacing for the parked ball, shared by the route and the sim tests.
 *
 * A parked ball is dribbled: it bounces from the shooter's dribble hand to the deck
 * while the `dribble` clip loops. The autopilot (`?autoplay=1`) waits out the
 * make/miss reaction, keeps the dribble going for AUTOPILOT_DRIBBLE_SECONDS, gathers
 * the ball for AUTOPILOT_GATHER_SECONDS (the charge rise), then releases. Releasing
 * on the step the ball is re-spotted left the shooter clamped in the jump-shot pose
 * with no ball in hand between shots.
 */
import { BALL_RADIUS } from "./hoop-sim";

export const AUTOPILOT_DRIBBLE_SECONDS = 1.0;
export const AUTOPILOT_GATHER_SECONDS = 0.35;
/** One hand-to-deck-to-hand bounce. */
export const DRIBBLE_PERIOD_SECONDS = 0.52;
/** Ball centre height at the top of the dribble (hip-high hand). */
export const DRIBBLE_HAND_HEIGHT = 0.95;

export type AutopilotAction = "wait" | "dribble" | "gather" | "release";

export interface AutopilotStep {
  /** Seconds the ball has been held since the reaction ended. */
  readonly heldSeconds: number;
  readonly action: AutopilotAction;
  /** Gather progress 0..1 (drives the charge meter and the ball lift). */
  readonly gather: number;
}

export function stepAutopilot(heldSeconds: number, reactionTimer: number, dt: number): AutopilotStep {
  if (reactionTimer > 0) return { heldSeconds: 0, action: "wait", gather: 0 };
  const held = heldSeconds + Math.max(0, dt);
  if (held < AUTOPILOT_DRIBBLE_SECONDS) return { heldSeconds: held, action: "dribble", gather: 0 };
  const gather = (held - AUTOPILOT_DRIBBLE_SECONDS) / AUTOPILOT_GATHER_SECONDS;
  if (gather < 1) return { heldSeconds: held, action: "gather", gather };
  return { heldSeconds: held, action: "release", gather: 1 };
}

/**
 * Ball centre height during the dribble, hand at phase 0 and deck at phase 0.5. The
 * hand pushes the ball down and catches it on the way up, so speed stays high at both
 * ends (a triangle wave), unlike a free bounce that hangs at the top.
 */
export function dribbleBallHeight(seconds: number): number {
  const phase = (Math.max(0, seconds) / DRIBBLE_PERIOD_SECONDS) % 1;
  const lift = Math.abs(1 - 2 * phase);
  return BALL_RADIUS + (DRIBBLE_HAND_HEIGHT - BALL_RADIUS) * lift;
}
