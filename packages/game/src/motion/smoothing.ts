export type Vec3Tuple = [number, number, number];

/** One {@link smoothDamp} step: the new value and the velocity to pass back in on the next call. */
export interface DampResult {
  /** The value after this step, in the units of `current`. */
  readonly value: number;
  /** Rate of change in units per second. Store it and pass it as `velocity` on the next call. */
  readonly velocity: number;
}

/**
 * Critically damped follow (no overshoot, frame-rate independent). The value covers about 59% of the gap after
 * `smoothTime` seconds and about 95% after 2.4 times `smoothTime`; a `smoothTime` below 0.0001 s is raised to that.
 * `maxSpeed` caps the speed in units per second (default unlimited). Pure: returns the new value and velocity and
 * keeps no state; a `dt` of 0 or less returns the inputs unchanged.
 * @example
 * ```ts
 * import { smoothDamp } from "@aura3d/engine/game";
 *
 * let height = 0;
 * let velocity = 0;
 * function update(dt: number): void {
 *   const next = smoothDamp(height, 10, velocity, 0.3, dt);
 *   height = next.value;
 *   velocity = next.velocity; // feed it back in on the next call
 * }
 * update(1 / 60);
 * ```
 */
export function smoothDamp(
  current: number,
  target: number,
  velocity: number,
  smoothTime: number,
  dt: number,
  maxSpeed = Number.POSITIVE_INFINITY
): DampResult {
  if (!(dt > 0)) return { value: current, velocity };
  const st = Math.max(1e-4, smoothTime);
  const omega = 2 / st;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const maxChange = maxSpeed * st;
  const change = Math.max(-maxChange, Math.min(maxChange, current - target));
  const clampedTarget = current - change;
  const temp = (velocity + omega * change) * dt;
  let nextVelocity = (velocity - omega * temp) * exp;
  let value = clampedTarget + (change + temp) * exp;
  if (target - current > 0 === value > target) {
    value = target;
    nextVelocity = (value - target) / dt;
  }
  return { value, velocity: nextVelocity };
}

/**
 * A 3-vector that chases a moving target with {@link smoothDamp} on each axis, holding its own position and
 * velocity. Made by {@link createSmoothFollow3}.
 */
export interface SmoothFollow3 {
  /** Current smoothed position. The same array is updated in place by `step` and `snap`. */
  readonly position: Vec3Tuple;
  /** Current velocity per axis in units per second, updated in place. */
  readonly velocity: Vec3Tuple;
  /** Move toward `target` over `dt` seconds. Returns `position` (the same array every call, not a copy). */
  step(target: readonly [number, number, number], dt: number): Vec3Tuple;
  /** Jump to `target` and zero the velocity: use after a teleport, respawn or camera cut. */
  snap(target: readonly [number, number, number]): void;
}

/**
 * Stateful 3-axis {@link smoothDamp}: a camera eye or follower that eases toward a moving target without
 * overshoot. `start` is copied. `smoothTime` (seconds) and the optional `maxSpeed` (units per second) apply to
 * each axis separately, so the capped speed along a diagonal can exceed `maxSpeed`.
 * @example
 * ```ts
 * import { createSmoothFollow3 } from "@aura3d/engine/game";
 *
 * const cameraEye = createSmoothFollow3([0, 4, -8], { smoothTime: 0.25, maxSpeed: 40 });
 * function update(dt: number, wanted: readonly [number, number, number]): void {
 *   const [x, y, z] = cameraEye.step(wanted, dt);
 *   console.log(x, y, z);
 * }
 * update(1 / 60, [2, 4, -6]);
 * cameraEye.snap([0, 4, -8]); // after a respawn: jump there and zero the velocity
 * ```
 */
export function createSmoothFollow3(
  start: readonly [number, number, number],
  options: { readonly smoothTime: number; readonly maxSpeed?: number }
): SmoothFollow3 {
  const position: Vec3Tuple = [start[0], start[1], start[2]];
  const velocity: Vec3Tuple = [0, 0, 0];
  return {
    position,
    velocity,
    step(target, dt) {
      for (let i = 0; i < 3; i += 1) {
        const r = smoothDamp(position[i]!, target[i]!, velocity[i]!, options.smoothTime, dt, options.maxSpeed);
        position[i] = r.value;
        velocity[i] = r.velocity;
      }
      return position;
    },
    snap(target) {
      position[0] = target[0];
      position[1] = target[1];
      position[2] = target[2];
      velocity[0] = velocity[1] = velocity[2] = 0;
    }
  };
}

/**
 * Interpolates between two angles in radians along the shorter arc, so 350 degrees to 10 degrees turns 20 degrees
 * and not 340. `t` is not clamped and the result is not wrapped: it can fall outside (-PI, PI].
 * @example
 * ```ts
 * import { lerpAngle } from "@aura3d/engine/game";
 *
 * // 3 rad and -3 rad are 0.28 rad apart the short way round.
 * const halfway = lerpAngle(3, -3, 0.5); // about 3.14, where a plain lerp would give 0
 * ```
 */
export function lerpAngle(a: number, b: number, t: number): number {
  const twoPi = Math.PI * 2;
  let d = (b - a) % twoPi;
  if (d > Math.PI) d -= twoPi;
  else if (d < -Math.PI) d += twoPi;
  return a + d * t;
}

/**
 * Render-time interpolation between the last two fixed simulation states.
 * Made by {@link createRenderInterpolator}.
 */
export interface RenderInterpolator<T> {
  /** Record the state after a simulation step. The previous state becomes the blend start. */
  push(state: T): void;
  /**
   * The state to draw: `lerp(previous, current, alpha)` with `alpha` clamped to 0..1, or `undefined` before the
   * first `push` or `reset(state)`.
   */
  sample(alpha: number): T | undefined;
  /** Set both stored states to `state` (or clear them), so the next sample does not blend across a teleport. */
  reset(state?: T): void;
}

/**
 * Keeps the last two fixed-step states and blends between them with your `lerp`, so rendering can run faster
 * than the simulation. Holds references to the pushed states, not copies: push a fresh value each step.
 * @example
 * ```ts
 * import { createRenderInterpolator } from "@aura3d/engine/game";
 *
 * const x = createRenderInterpolator<number>((a, b, t) => a + (b - a) * t);
 * x.push(0); // state after one step
 * x.push(1); // state after the next step
 * const drawn = x.sample(0.25); // 0.25: a quarter of the way between the two steps
 * ```
 */
export function createRenderInterpolator<T>(lerp: (a: T, b: T, t: number) => T): RenderInterpolator<T> {
  let prev: T | undefined;
  let curr: T | undefined;
  return {
    push(state) {
      prev = curr ?? state;
      curr = state;
    },
    sample(alpha) {
      if (curr === undefined) return undefined;
      if (prev === undefined) return curr;
      return lerp(prev, curr, Math.max(0, Math.min(1, alpha)));
    },
    reset(state) {
      prev = state;
      curr = state;
    }
  };
}

/**
 * RMS of the second difference of a uniformly sampled series: near 0 for smooth motion, large for jitter.
 * Returns 0 for fewer than three samples. The result is in the units of the samples.
 * @example
 * ```ts
 * import { secondDifferenceRms } from "@aura3d/engine/game";
 *
 * const steady = secondDifferenceRms([0, 1, 2, 3, 4]); // 0: constant speed
 * const jittery = secondDifferenceRms([0, 1, 1, 3, 3]); // about 1.73
 * ```
 */
export function secondDifferenceRms(samples: readonly number[]): number {
  if (samples.length < 3) return 0;
  let sum = 0;
  for (let i = 2; i < samples.length; i += 1) {
    const d2 = samples[i]! - 2 * samples[i - 1]! + samples[i - 2]!;
    sum += d2 * d2;
  }
  return Math.sqrt(sum / (samples.length - 2));
}

/** Smoothness of a uniformly sampled series, from {@link jitterReport}. */
export interface JitterReport {
  /** Root mean square of the second difference (see {@link secondDifferenceRms}). */
  readonly rms: number;
  /** Largest absolute second difference: the single worst hitch. */
  readonly max: number;
  /** True when `rms` is at or below the threshold. `max` is reported but does not affect it. */
  readonly passed: boolean;
}

/**
 * Measures how smooth a per-frame series is (a camera coordinate, a drawn position) and compares the RMS of its
 * second difference with `threshold`, in the units of the samples. Sample at a fixed interval.
 * @example
 * ```ts
 * import { jitterReport } from "@aura3d/engine/game";
 *
 * const cameraX = [0, 0.1, 0.2, 0.31, 0.4, 0.5];
 * const report = jitterReport(cameraX, 0.02);
 * if (!report.passed) console.warn(`camera jitter: rms ${report.rms.toFixed(3)}, worst ${report.max.toFixed(3)}`);
 * ```
 */
export function jitterReport(samples: readonly number[], threshold: number): JitterReport {
  let max = 0;
  for (let i = 2; i < samples.length; i += 1) {
    max = Math.max(max, Math.abs(samples[i]! - 2 * samples[i - 1]! + samples[i - 2]!));
  }
  const rms = secondDifferenceRms(samples);
  return { rms, max, passed: rms <= threshold };
}
