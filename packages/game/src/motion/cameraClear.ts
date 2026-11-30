/** A world-space point as an `[x, y, z]` tuple, used by the camera clearance helpers. */
export type CameraVec3 = readonly [number, number, number];

/**
 * Input to {@link clearCameraEye} and `CameraClearance.update`: where the camera looks, where it wants to sit,
 * and a test for solid space.
 */
export interface ClearEyeOptions {
  /** What the camera looks at (the rider, ball or car), already above the ground. */
  readonly focus: CameraVec3;
  /** Where the chase rig wants the eye. */
  readonly eye: CameraVec3;
  /** True when a point is inside solid space (a collider with margin, or below the floor). */
  readonly blocked: (x: number, y: number, z: number) => boolean;
  /** Never pull closer than this to the focus unless the focus itself is blocked. Default 2. */
  readonly minDistance?: number;
  /** Samples along the focus-to-eye segment. Default 24. */
  readonly samples?: number;
}

/** Result of {@link clearCameraEye}. */
export interface ClearEye {
  /** The eye position to use, on the segment from the focus to the wanted eye. */
  readonly eye: [number, number, number];
  /** 1 when the wanted eye is clear, lower when the eye was pulled toward the focus. */
  readonly t: number;
}

/**
 * Pulls the camera eye along the focus-to-eye segment to just before the first solid sample, so a chase camera never sits inside scenery.
 * Calls `blocked` up to `samples` times plus six refinement tests per call, so keep it cheap. Obstacles thinner than
 * one sample spacing can be missed. Keeps at least `minDistance` from the focus even if that point is blocked.
 * @example
 * ```ts
 * import { clearCameraEye } from "@aura3d/engine/game";
 *
 * // A wall fills everything behind z = -3; the chase rig wants the eye at z = -6.
 * const { eye, t } = clearCameraEye({
 *   focus: [0, 1.5, 0],
 *   eye: [0, 3, -6],
 *   blocked: (_x, _y, z) => z < -3
 * });
 * console.log(eye, t); // the eye stops just in front of the wall; t is about 0.5
 * ```
 */
export function clearCameraEye(options: ClearEyeOptions): ClearEye {
  const { focus, eye, blocked } = options;
  const samples = Math.max(2, Math.trunc(options.samples ?? 24));
  const dx = eye[0] - focus[0], dy = eye[1] - focus[1], dz = eye[2] - focus[2];
  const length = Math.hypot(dx, dy, dz);
  const point = (t: number): [number, number, number] => [focus[0] + dx * t, focus[1] + dy * t, focus[2] + dz * t];
  if (length < 1e-6) return { eye: point(1), t: 1 };
  const tMin = Math.min(1, (options.minDistance ?? 2) / length);
  let clear = 0;
  let hit = -1;
  for (let i = 1; i <= samples; i += 1) {
    const t = i / samples;
    const p = point(t);
    if (blocked(p[0], p[1], p[2])) { hit = t; break; }
    clear = t;
  }
  if (hit < 0) return { eye: point(1), t: 1 };
  let lo = clear, hi = hit;
  for (let i = 0; i < 6; i += 1) {
    const mid = (lo + hi) / 2;
    const p = point(mid);
    if (blocked(p[0], p[1], p[2])) hi = mid; else lo = mid;
  }
  const t = Math.max(Math.min(lo, 1), Math.min(tMin, 1));
  return { eye: point(t), t };
}

/** Smoothing rates for {@link createCameraClearance}. */
export interface CameraClearanceOptions {
  /** Exponential rate (1/s) at which the eye moves in when something blocks it. Default 18. */
  readonly pullRate?: number;
  /** Exponential rate (1/s) at which it moves back out once clear. Default 2. */
  readonly releaseRate?: number;
}

/** A smoothed camera pull-in made by {@link createCameraClearance}. Keep one per camera. */
export interface CameraClearance {
  /** Smoothed clearance factor in (0, 1]: 1 means the full chase distance. */
  readonly factor: number;
  /** Advance the smoothing by `dt` seconds and return the eye position to use this frame (a new array). */
  update(dt: number, options: ClearEyeOptions): [number, number, number];
  /** Restore the full chase distance at once, for a camera cut or respawn. */
  reset(): void;
}

/**
 * Stateful wrapper: snaps in fast when blocked and eases back out, so the camera does not pop at a doorway.
 * Call `update` once per frame with the rig's wanted eye; it runs {@link clearCameraEye} once, or twice on a frame
 * where the smoothed eye would still be inside something.
 * @example
 * ```ts
 * import { createCameraClearance } from "@aura3d/engine/game";
 *
 * const clearance = createCameraClearance({ pullRate: 18, releaseRate: 2 });
 * function update(dt: number, focus: readonly [number, number, number], wanted: readonly [number, number, number]): void {
 *   const eye = clearance.update(dt, { focus, eye: wanted, blocked: (_x, y) => y < 0 });
 *   console.log(eye, clearance.factor);
 * }
 * update(1 / 60, [0, 1.5, 0], [0, 3, -6]);
 * ```
 */
export function createCameraClearance(options: CameraClearanceOptions = {}): CameraClearance {
  const pullRate = options.pullRate ?? 18;
  const releaseRate = options.releaseRate ?? 2;
  let factor = 1;
  return {
    get factor() { return factor; },
    update(dt, eyeOptions) {
      const { t } = clearCameraEye(eyeOptions);
      const rate = t < factor ? pullRate : releaseRate;
      const k = dt > 0 ? 1 - Math.exp(-dt * rate) : 1;
      factor += (t - factor) * k;
      if (t >= 1 && factor > 0.9995) factor = 1;
      const f = eyeOptions.focus, e = eyeOptions.eye;
      const wanted = Math.min(factor, 1);
      const out: [number, number, number] = [f[0] + (e[0] - f[0]) * wanted, f[1] + (e[1] - f[1]) * wanted, f[2] + (e[2] - f[2]) * wanted];
      // The smoothed eye can lag behind a hard wall on the pull-in frame: never return a blocked point when a clear one exists.
      if (eyeOptions.blocked(out[0], out[1], out[2])) {
        const clear = clearCameraEye(eyeOptions);
        factor = Math.min(factor, clear.t);
        return clear.eye;
      }
      return out;
    },
    reset() { factor = 1; }
  };
}
