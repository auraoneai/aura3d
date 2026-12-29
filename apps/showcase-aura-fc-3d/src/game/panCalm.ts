// Aura FC 3D — the crowd softens while the camera pans. Rows of bright supporters on dark stands cross each point of the
// view several times a second during a pan, which is a flashing hazard (WCAG 2.3.1). A still camera keeps full contrast.

import { MotionComfort, type ComfortHost } from "../../../../examples/shared/motion-comfort";

type Vec3 = readonly [number, number, number];

/**
 * The shared motion fade over the whole picture: after a long ball the camera swings across bright players, white lines and
 * mown stripes faster than three changes a second. The ball and whoever is on it stay sharp.
 */
export function createPitchComfort(host: ComfortHost): { update(dt: number, aspect: number, ballX: number, ballZ: number): void } {
  const pass = new MotionComfort(host), ball = { x: 0, y: 0.9, z: 0, halfWidth: 1.2, halfHeight: 1.3, halfDepth: 2 };
  return { update(dt, aspect, ballX, ballZ) { ball.x = ballX; ball.z = ballZ; pass.update(dt, aspect, ball); } };
}

/**
 * Pan speed (degrees a second) at which the softening starts, and at which it is complete. Following the ball takes 8 at
 * the median and 21 for the fastest tenth of a match; the measured flashing came at about 30.
 */
export const PAN_RANGE = [9, 20] as const;
/** Most of the crowd's contrast that is taken away. */
export const PAN_SOFTEN = 0.65;
/** Quick to soften, slow to come back, so the softening itself never pulses. */
const RISE_SECONDS = 0.12, FALL_SECONDS = 1.2;

export interface PanCalm {
  /** Softening 0..PAN_SOFTEN for this frame's camera; `cut` marks a change of shot. */
  step(eye: Vec3, target: Vec3, dt: number, cut: boolean): number;
}

export function createPanCalm(): PanCalm {
  let x = 0, y = 0, z = 0, seen = false, level = 0;
  return {
    step(eye, target, dt, cut) {
      const dx = target[0] - eye[0], dy = target[1] - eye[1], dz = target[2] - eye[2], l = Math.hypot(dx, dy, dz) || 1;
      const nx = dx / l, ny = dy / l, nz = dz / l;
      const angle = seen && !cut ? 2 * Math.asin(Math.min(1, Math.hypot(nx - x, ny - y, nz - z) / 2)) : 0;
      x = nx; y = ny; z = nz; seen = true;
      if (dt <= 0) return level;
      const t = Math.max(0, Math.min(1, ((angle * 180) / Math.PI / dt - PAN_RANGE[0]) / (PAN_RANGE[1] - PAN_RANGE[0])));
      const want = PAN_SOFTEN * t * t * (3 - 2 * t);
      level += (want - level) * (1 - Math.exp(-dt / (want > level ? RISE_SECONDS : FALL_SECONDS)));
      return level;
    }
  };
}
