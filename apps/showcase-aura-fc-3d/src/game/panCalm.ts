// Aura FC 3D — the crowd softens while the camera pans. Rows of bright supporters on dark stands cross each point of the
// view several times a second during a pan, which is a flashing hazard (WCAG 2.3.1). A still camera keeps full contrast.

import { MotionComfort, type ComfortHost, type ComfortStrength } from "../../../../examples/shared/motion-comfort";

type Vec3 = readonly [number, number, number];

/** What the smear is given during a goal replay: a camera that never moves, far from the pitch so that both ends count as cuts. */
const STILL = { position: [0, 1000, 0], target: [0, 999, -1], fov: 34 } as const;

/**
 * Open play must stay readable in a pan, so players and lines are hardly smeared: at most 1.6% of the width. The brightness limit
 * and the softened crowd (`PAN_SOFTEN`) carry the flash safety instead.
 */
export const PITCH_SMEAR: ComfortStrength = {
  from: 0.12, full: 0.35, smear: { seconds: 0.012, longest: 0.016, spacing: 5, taps: 5, behind: 0.15 },
  limit: { knee: 0.02, bright: 0.08, dark: 0.1 }, gain: [0.4, 1.8], centre: 1
};

/**
 * The shared motion smear over the whole picture: after a long ball the camera swings across bright players, white lines and
 * mown stripes faster than three changes a second. The ball and whoever is on it stay sharp. A goal replay is not smeared at
 * all, or the goal could not be seen: there the stands are softened instead (`REPLAY_SOFTEN`), the only part that flashed.
 */
export function createPitchComfort(host: ComfortHost): { update(dt: number, aspect: number, ballX: number, ballZ: number, replay: boolean): void } {
  let still = false;
  const ball = { x: 0, y: 0.9, z: 0, halfWidth: 1.2, halfHeight: 1.3, halfDepth: 2 };
  const pass = new MotionComfort({ post: host.post, diagnostics: () => host.diagnostics?.(), camera: { presented: () => (still ? STILL : host.camera!.presented()) } }, { strength: PITCH_SMEAR });
  return { update(dt, aspect, ballX, ballZ, replay) { ball.x = ballX; ball.z = ballZ; still = replay || !host.camera; pass.update(dt, aspect, ball); } };
}

/**
 * Pan speed (degrees a second) at which the softening starts, and at which it is complete. Following the ball takes 8 at
 * the median and 21 for the fastest tenth of a match; the measured flashing came at about 30.
 */
export const PAN_RANGE = [8.5, 12] as const;
/** Most of the crowd's contrast that is taken away. */
export const PAN_SOFTEN = 0.85;
/** The same during a goal replay, from its first frame: its low camera sees the stands close by, and nothing else is softened. */
export const REPLAY_SOFTEN = 0.97;
/** Quick to soften, slow to come back, so the softening itself never pulses. */
const RISE_SECONDS = 0.04, FALL_SECONDS = 4;

export interface PanCalm {
  /** Softening 0..1 for this frame's camera; `cut` marks a change of shot, `replay` a goal replay. */
  step(eye: Vec3, target: Vec3, dt: number, cut: boolean, replay?: boolean): number;
}

export function createPanCalm(): PanCalm {
  let x = 0, y = 0, z = 0, seen = false, level = 0;
  return {
    step(eye, target, dt, cut, replay = false) {
      const dx = target[0] - eye[0], dy = target[1] - eye[1], dz = target[2] - eye[2], l = Math.hypot(dx, dy, dz) || 1;
      const nx = dx / l, ny = dy / l, nz = dz / l;
      const angle = seen && !cut ? 2 * Math.asin(Math.min(1, Math.hypot(nx - x, ny - y, nz - z) / 2)) : 0;
      x = nx; y = ny; z = nz; seen = true;
      if (replay) return level = REPLAY_SOFTEN;
      if (dt <= 0) return level;
      const t = Math.max(0, Math.min(1, ((angle * 180) / Math.PI / dt - PAN_RANGE[0]) / (PAN_RANGE[1] - PAN_RANGE[0])));
      const want = PAN_SOFTEN * t * t * (3 - 2 * t);
      level += (want - level) * (1 - Math.exp(-dt / (want > level ? RISE_SECONDS : FALL_SECONDS)));
      return level;
    }
  };
}
