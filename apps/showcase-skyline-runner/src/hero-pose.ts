// Drawn hero pose for one frame: the clip request runner-motion.ts picks,
// sampled through the humanoid animator, with the clip's baked hips lift
// removed while airborne.
//
// The paid `jump` clip lifts its hips up to 2.83 hip heights (about 2.7 m on
// this rig) and humanoidAirTime syncs that clip to the ballistic arc, so the
// kit already supplies the rise. Keeping both doubled the jump height on
// screen: at the §6.1 signature step (mid-leap over the longest gap) the drawn
// body projected above the top of the frame. Airborne beats keep the clip's
// limbs and any crouch (negative offset) but never its upward hips travel.
import {
  createHumanoidAnimator,
  humanoidAirTime,
  humanoidLocomotionTime,
  type HumanoidPoseInput
} from "@aura3d/engine/animation";
import { RUNNER_CLIPS } from "./art/runner-motion.generated";
import { SKYLINE_PLAYER_HEIGHT } from "./level";
import { MOTION } from "./run-sim";
import type { RunnerBeat, RunnerMotionFrame } from "./runner-motion";

/** Drawn hero height (the scene fits the rig to this). */
export const HERO_HEIGHT = SKYLINE_PLAYER_HEIGHT * 1.9;
/** Hero hip height from the clips' source ratio (0.9372 m hips on a 1.75 m SMPL body). */
export const HIP_HEIGHT = HERO_HEIGHT * (0.9372 / 1.75);

const AIR_BEATS: ReadonlySet<RunnerBeat> = new Set(["jump", "doubleJump", "glide", "fall"]);

/** Strip upward hips travel on airborne beats: the sim's arc is the only vertical motion. */
export function airbornePose(pose: HumanoidPoseInput, beat: RunnerBeat): HumanoidPoseInput {
  if (!AIR_BEATS.has(beat) || !pose.hipsOffset) return pose;
  const [x, y, z] = pose.hipsOffset;
  return y > 0 ? { ...pose, hipsOffset: [x, 0, z] } : pose;
}

export function createHeroPoser() {
  const animator = createHumanoidAnimator(RUNNER_CLIPS);
  return {
    animator,
    /** Advance the animator by `realDt` for `frame` and return the canonical pose to draw. */
    update(frame: RunnerMotionFrame, realDt: number): HumanoidPoseInput {
      const dt = Math.min(0.25, Math.max(0, realDt));
      const clip = RUNNER_CLIPS[frame.clip];
      let time: number | undefined;
      if (frame.metres !== undefined) time = humanoidLocomotionTime(clip, frame.metres, HIP_HEIGHT);
      if (frame.air) time = humanoidAirTime(clip, frame.air.rise, frame.air.vy, MOTION.gravity, 0.12);
      if (frame.window) {
        const [w0, w1] = frame.window;
        const span = w1 - w0;
        const prev = animator.current === frame.clip ? animator.time : w0;
        const next = prev + dt * (frame.rate ?? 1);
        time = frame.loop ? w0 + ((((next - w0) % span) + span) % span) : Math.min(w1, Math.max(w0, next));
      }
      const pose = animator.update(dt, {
        clip: frame.clip,
        loop: frame.loop,
        fade: 0.14,
        ...(time !== undefined ? { time } : frame.rate !== undefined ? { rate: frame.rate } : {})
      });
      return airbornePose(pose, frame.beat);
    }
  };
}
