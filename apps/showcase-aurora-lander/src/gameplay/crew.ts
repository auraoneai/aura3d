/**
 * Aurora Lander ground crew: which captured clip the expedition astronaut
 * plays, and where it stands, as a pure function of the run state.
 *
 * During descent the astronaut paces a short beat beside the pad (walk out,
 * idle, walk back) so a body is always moving in frame. On a successful
 * touchdown it walks to the pad edge, kneels to plant the beacon (the
 * `plantBeacon` clip, played once) and then celebrates. On a crash it idles.
 * Clips are chosen by pose (M19): `walk` is upright with planted feet,
 * `plantBeacon` kneels, `celebrate` raises both arms.
 */
import type { LandingGrade } from "./touchdown";

/** Native rig is 1 m tall (idol normalized.sceneScale 1.822): suited crew height. */
export const ASTRONAUT_HEIGHT = 1.82;
/** Model forward axis (+Z), measured from the toe joints (detectHumanoidFacing: "toes"). */
export const ASTRONAUT_FORWARD = "+z" as const;
export const PLANT_SECONDS = 2.17;
export const WALK_TO_PAD_SECONDS = 1.2;
/** Walk speed matched to the clip's ground speed on this body (~0.9 m/s). */
export const CREW_WALK_SPEED = 0.9;

export type CrewClip = "idle" | "walk" | "float" | "plantBeacon" | "celebrate";
export type CrewPhase = "descent" | "site-clear" | "crashed" | "campaign-complete";

export interface CrewBeat {
  readonly clip: CrewClip;
  readonly loop: boolean;
  /** Explicit clip time for one-shot clips (deterministic under stepping). */
  readonly time?: number;
  /** 0 at the waiting spot, 1 at the pad edge. */
  readonly towardPad: number;
  /** Descent pacing offset along the waiting line, metres. */
  readonly pace: number;
  /** Pacing direction along the waiting line: +1 out (+Z), -1 back, 0 standing. */
  readonly heading: 1 | -1 | 0;
}

const PACE_PERIOD = 9;

export function astronautBeat(phase: CrewPhase, phaseTime: number, descentTime: number, grade: LandingGrade | null): CrewBeat {
  if (phase === "descent") {
    const t = ((descentTime % PACE_PERIOD) + PACE_PERIOD) % PACE_PERIOD;
    // 0-3 s walk out, 3-4.5 idle, 4.5-7.5 walk back, 7.5-9 idle.
    if (t < 3) return { clip: "walk", loop: true, towardPad: 0, pace: t * CREW_WALK_SPEED, heading: 1 };
    if (t < 4.5) return { clip: "idle", loop: true, towardPad: 0, pace: 3 * CREW_WALK_SPEED, heading: 0 };
    if (t < 7.5) return { clip: "walk", loop: true, towardPad: 0, pace: (7.5 - t) * CREW_WALK_SPEED, heading: -1 };
    return { clip: "idle", loop: true, towardPad: 0, pace: 0, heading: 0 };
  }
  if (phase === "crashed" || grade === "crash") return { clip: "idle", loop: true, towardPad: 0, pace: 0, heading: 0 };
  // Touchdown: walk to the pad edge, plant the beacon, celebrate.
  if (phaseTime < WALK_TO_PAD_SECONDS) return { clip: "walk", loop: true, towardPad: phaseTime / WALK_TO_PAD_SECONDS, pace: 0, heading: 0 };
  const planted = phaseTime - WALK_TO_PAD_SECONDS;
  if (planted < PLANT_SECONDS) return { clip: "plantBeacon", loop: false, time: planted, towardPad: 1, pace: 0, heading: 0 };
  return { clip: "celebrate", loop: true, towardPad: 1, pace: 0, heading: 0 };
}

export interface CrewStation {
  readonly x: number;
  readonly z: number;
  /** Yaw for a +Z-forward model (faceTowards convention: atan2(dx, dz)). */
  readonly yaw: number;
}

/**
 * Crew position for a beat. The waiting spot is outside the pad on the
 * camera side (+X, +Z of the pad) so the body is never under the descent
 * path; the pad edge is just inside the outer ring.
 */
export function astronautStation(pad: { readonly x: number; readonly z: number; readonly radius: number }, beat: CrewBeat): CrewStation {
  const wait = { x: pad.x + pad.radius + 3.2, z: pad.z + pad.radius * 0.4 + 1.5 };
  const edge = { x: pad.x + pad.radius * 0.78, z: pad.z + pad.radius * 0.32 };
  const k = Math.max(0, Math.min(1, beat.towardPad));
  // Descent pacing runs along +Z from the waiting spot.
  const x = wait.x + (edge.x - wait.x) * k;
  const z = wait.z + (edge.z - wait.z) * k + (1 - k) * beat.pace;
  let yaw: number;
  if (beat.towardPad > 0 && beat.towardPad < 1) yaw = Math.atan2(edge.x - wait.x, edge.z - wait.z);
  else if (beat.towardPad >= 1) yaw = Math.atan2(pad.x - edge.x, pad.z - edge.z);
  else if (beat.heading !== 0) yaw = beat.heading > 0 ? 0 : Math.PI;
  else yaw = Math.atan2(pad.x - x, pad.z - z);
  return { x, z, yaw };
}
