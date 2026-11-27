/**
 * Clip choice for the two animated rigs (assets/motion/rooftop*A.animated.glb),
 * chosen by pose rather than by name (M19). Pure, so tests pin every state.
 *
 * Shooter clips: idle 1.97 s, dribble 1.57 s, jumpShot 1.37 s, release 0.87 s,
 * rebound 1.47 s, celebrate 2.27 s, disappointment 1.97 s.
 * Defender clips: idle, defensiveSlide, jumpBlock, rebound, contest, celebrate.
 */
import type { DefenderTelegraph } from "./rim";

/** The jump-shot rise plays for the first part of the flight, then the follow-through holds. */
export const JUMP_SHOT_SECONDS = 0.55;
/** The release clip's length: the follow-through after the jump-shot rise. */
export const RELEASE_SECONDS = 0.87;
/** How long the make/miss reaction plays after a shot settles. */
export const REACTION_SECONDS = 1.6;

export type ShooterClip = "idle" | "dribble" | "jumpShot" | "release" | "rebound" | "celebrate" | "disappointment";
export type DefenderClip = "defensiveSlide" | "jumpBlock" | "contest" | "rebound";

export interface ShooterClipInput {
  readonly inFlight: boolean;
  readonly flightTime: number;
  readonly charging: boolean;
  readonly reactionTimer: number;
  readonly reactionMade: boolean;
  readonly terminal: "victory" | "game-over" | null;
}

export function shooterClipFor(state: ShooterClipInput): { readonly clip: ShooterClip; readonly loop: boolean } {
  if (state.terminal === "victory") return { clip: "celebrate", loop: true };
  if (state.terminal === "game-over") return { clip: "disappointment", loop: true };
  if (state.inFlight) {
    if (state.flightTime < JUMP_SHOT_SECONDS) return { clip: "jumpShot", loop: false };
    if (state.flightTime < JUMP_SHOT_SECONDS + RELEASE_SECONDS) return { clip: "release", loop: false };
    // A long flight would otherwise hold the clamped last release frame: crash the boards instead.
    return { clip: "rebound", loop: false };
  }
  if (state.reactionTimer > 0) return { clip: state.reactionMade ? "celebrate" : "disappointment", loop: false };
  // Charging gathers the ball; between shots the shooter keeps a live dribble, never a still bind pose.
  return { clip: "dribble", loop: true };
}

export function defenderClipFor(telegraph: DefenderTelegraph, ballInFlight: boolean): { readonly clip: DefenderClip; readonly loop: boolean } {
  if (telegraph === "contest") return { clip: "jumpBlock", loop: false };
  if (telegraph === "windup") return { clip: "contest", loop: true };
  if (telegraph === "recover" || (ballInFlight && telegraph !== "inactive")) return { clip: "rebound", loop: false };
  return { clip: "defensiveSlide", loop: true };
}
