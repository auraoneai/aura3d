// Skyline Runner hero motion: picks the canonical clip, clip time and loop
// for each frame from the kit state and events. Every clip is real paid
// HY-Motion output (src/art/runner-motion.generated.ts, 11 clips). Six
// clips in assets/motion-spec.json never generated (the 2026-11-26
// post-halt submits returned nothing), so they are DERIVED here at $0 from
// the paid set and labelled as such in evidence:
//   run        `sprint`, clip time driven by distance (humanoidLocomotionTime),
//              so at running pace it plays slower than the dash sprint
//   doubleJump `jump` 0.22-0.62 s (its knee-tuck window), replayed at the
//              apex of the long-gap leaps (gap >= LEAP_GAP); the kit has no
//              second jump, so this is a presentation beat on the real jump
//   glide      `fall` at 0.45x rate while the descent is still slow
//              (vy > -GLIDE_VY), before the full fall pose
//   idle2      `idle` 1.1-2.2 s window, alternating with the full idle loop
//   stumble2   `stumble` 0-0.8 s window, used for the second hit in a run
//   sprint2    not derived (sprint itself covers the dash)
// Clips are chosen by pose (M19); none is a T-pose (tests check motion).
import type { GamePlatformerSnapshot } from "@aura3d/engine";
import type { RunnerClipName } from "./art/runner-motion.generated";
import { gapAhead, platformUnder } from "./run-sim";

export type RunnerBeat =
  | "idle" | "idle2" | "walk" | "run" | "sprint" | "jump" | "doubleJump" | "glide" | "fall"
  | "land" | "roll" | "stumble" | "stumble2" | "die" | "celebrate";

export interface RunnerMotionFrame {
  readonly beat: RunnerBeat;
  readonly clip: RunnerClipName;
  readonly loop: boolean;
  /** Distance-driven locomotion (metres) for run/walk/sprint. */
  readonly metres?: number;
  /** Air-driven: the jump clip time follows the ballistic arc. */
  readonly air?: { readonly rise: number; readonly vy: number };
  /** Clip window to play inside, with a rate. */
  readonly window?: readonly [number, number];
  readonly rate?: number;
  /** True when the beat plays a derived (windowed/rated) clip rather than a whole paid clip. */
  readonly derived: boolean;
}

export const LEAP_GAP = 1.2;
export const GLIDE_VY = 3;
const LAND_SECONDS = 0.32;
const ROLL_SECONDS = 0.9;
const ROLL_IMPACT_VY = -11;
const STUMBLE_SECONDS = 0.9;
const DIE_SECONDS = 1.1;
const IDLE_SWAP_SECONDS = 4.4;

export function createRunnerMotion() {
  let landFor = 0;
  let rollFor = 0;
  let stumbleFor = 0;
  let stumbleBeat: "stumble" | "stumble2" = "stumble";
  let hits = 0;
  let dieFor = 0;
  let idleFor = 0;
  let metres = 0;
  let takeoffY = 0;
  let leap = false;
  let lastVy = 0;

  return {
    update(state: GamePlatformerSnapshot, dt: number): RunnerMotionFrame {
      const p = state.player;
      for (const event of state.events) {
        if (event.type === "jump") {
          takeoffY = p.y;
          const roof = platformUnder(event.x, event.y);
          leap = roof !== null && gapAhead(roof) >= LEAP_GAP;
        }
        if (event.type === "land") {
          if (lastVy < ROLL_IMPACT_VY) rollFor = ROLL_SECONDS;
          else landFor = LAND_SECONDS;
        }
        if (event.type === "hazard") {
          hits += 1;
          stumbleBeat = hits % 2 === 1 ? "stumble" : "stumble2";
          stumbleFor = STUMBLE_SECONDS;
        }
        if (event.type === "fall") dieFor = DIE_SECONDS;
        if (event.type === "reset") hits = 0;
      }
      lastVy = p.vy;
      landFor = Math.max(0, landFor - dt);
      rollFor = Math.max(0, rollFor - dt);
      stumbleFor = Math.max(0, stumbleFor - dt);
      dieFor = Math.max(0, dieFor - dt);
      const speed = Math.abs(p.vx);
      metres += speed * dt;

      if (state.status === "completed") return { beat: "celebrate", clip: "celebrate", loop: false, derived: false };
      if (dieFor > 0) return { beat: "die", clip: "die", loop: false, derived: false };
      if (stumbleFor > 0) {
        return stumbleBeat === "stumble"
          ? { beat: "stumble", clip: "stumble", loop: false, derived: false }
          : { beat: "stumble2", clip: "stumble", loop: false, window: [0, 0.8], derived: true };
      }
      if (!p.grounded) {
        idleFor = 0;
        if (p.vy > 0) {
          // Near the apex of a long-gap leap: the knee-tuck window.
          if (leap && p.vy < 4) return { beat: "doubleJump", clip: "jump", loop: false, window: [0.22, 0.62], rate: 1.2, derived: true };
          return { beat: "jump", clip: "jump", loop: false, air: { rise: p.y - takeoffY, vy: p.vy }, derived: false };
        }
        if (p.vy > -GLIDE_VY) return { beat: "glide", clip: "fall", loop: true, rate: 0.45, derived: true };
        return { beat: "fall", clip: "fall", loop: true, derived: false };
      }
      if (rollFor > 0) return { beat: "roll", clip: "roll", loop: false, derived: false };
      if (landFor > 0) return { beat: "land", clip: "land", loop: false, derived: false };
      if (speed > 6) return { beat: "sprint", clip: "sprint", loop: true, metres, derived: false };
      if (speed > 2.2) return { beat: "run", clip: "sprint", loop: true, metres, derived: true };
      if (speed > 0.3) return { beat: "walk", clip: "walk", loop: true, metres, derived: false };
      idleFor += dt;
      return Math.floor(idleFor / IDLE_SWAP_SECONDS) % 2 === 1
        ? { beat: "idle2", clip: "idle", loop: true, window: [1.1, 2.2], derived: true }
        : { beat: "idle", clip: "idle", loop: true, derived: false };
    },
    reset(): void {
      landFor = rollFor = stumbleFor = dieFor = idleFor = metres = 0;
      hits = 0;
      leap = false;
      lastVy = 0;
    }
  };
}
