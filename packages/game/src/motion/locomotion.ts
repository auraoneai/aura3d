/**
 * One movement clip (idle, walk, run, sprint) and the ground speed and stride time it was authored at. Passed
 * in {@link LocomotionOptions.gaits}.
 */
export interface LocomotionGait {
  /** Key used for this gait in `LocomotionFrame.weights` and `rates`; normally the clip name. */
  readonly name: string;
  /** Ground speed in m/s that the clip's root travels at playback rate 1. 0 for idle. */
  readonly speed: number;
  /** Seconds for one full stride cycle at playback rate 1. */
  readonly cycle: number;
}

/** Options for {@link createLocomotion}. */
export interface LocomotionOptions {
  /** At least two gaits, in any order (they are sorted by speed). The slowest is treated as idle. */
  readonly gaits: readonly LocomotionGait[];
  /** Weight change per second when blending between gaits (default 6). */
  readonly blendRate?: number;
  /** Lowest playback rate a moving gait is slowed to. Default 0.6. */
  readonly minRate?: number;
  /** Highest playback rate a moving gait is sped up to. Default 1.6. */
  readonly maxRate?: number;
}

/** What to apply to the animation layers this frame, returned by `Locomotion.update`. */
export interface LocomotionFrame {
  /** Blend weight per gait name, 0 to 1, summing to 1. */
  readonly weights: Readonly<Record<string, number>>;
  /**
   * Playback rate per gait name: ground speed divided by the gait's speed, clamped to `minRate`..`maxRate`
   * (always 1 for a gait whose speed is 0).
   */
  readonly rates: Readonly<Record<string, number>>;
  /** Stride phase of the dominant gait, 0 to 1. */
  readonly phase: number;
  /** Name of the gait with the largest weight. */
  readonly dominant: string;
  /** True when ground speed exceeds the fastest gait by more than the rate clamp can hide. */
  readonly overspeed: boolean;
}

/** A speed-driven gait blender made by {@link createLocomotion}. It keeps the smoothed weights and stride phase. */
export interface Locomotion {
  /**
   * Advance by `dt` seconds at `groundSpeed` (m/s; negative or non-finite counts as 0) and return this frame's
   * weights and rates.
   */
  update(groundSpeed: number, dt: number): LocomotionFrame;
  /** Return to full idle weight and phase 0, for a respawn or restart. */
  reset(): void;
}

/**
 * Drives idle/walk/run/sprint clips from real ground speed so feet match the ground: clip weights
 * follow speed brackets and playback rate = speed / clip speed (clamped), so planted feet do not slide.
 * Throws `LOCOMOTION_GAITS` when fewer than two gaits are given. It computes weights and rates only; applying
 * them to the animation layers is up to the caller.
 * @example
 * ```ts
 * import { createLocomotion } from "@aura3d/engine/game";
 *
 * const locomotion = createLocomotion({
 *   gaits: [
 *     { name: "idle", speed: 0, cycle: 1 },
 *     { name: "walk", speed: 1.4, cycle: 1.0 },
 *     { name: "run", speed: 5, cycle: 0.7 }
 *   ]
 * });
 * const frame = locomotion.update(3.2, 1 / 60); // ground speed in m/s, dt in seconds
 * console.log(frame.dominant, frame.weights.walk, frame.rates.run);
 * ```
 */
export function createLocomotion(options: LocomotionOptions): Locomotion {
  const gaits = [...options.gaits].sort((a, b) => a.speed - b.speed);
  if (gaits.length < 2) throw new Error("LOCOMOTION_GAITS: at least an idle and one moving gait are required.");
  const blendRate = options.blendRate ?? 6;
  const minRate = options.minRate ?? 0.6;
  const maxRate = options.maxRate ?? 1.6;
  const smooth: Record<string, number> = {};
  for (const g of gaits) smooth[g.name] = g === gaits[0] ? 1 : 0;
  let phase = 0;
  let dominant = gaits[0]!.name;

  const target = (speed: number): Record<string, number> => {
    const w: Record<string, number> = {};
    for (const g of gaits) w[g.name] = 0;
    const last = gaits[gaits.length - 1]!;
    if (speed >= last.speed) {
      w[last.name] = 1;
      return w;
    }
    for (let i = 0; i < gaits.length - 1; i += 1) {
      const a = gaits[i]!;
      const b = gaits[i + 1]!;
      if (speed >= a.speed && speed <= b.speed) {
        const t = b.speed === a.speed ? 1 : (speed - a.speed) / (b.speed - a.speed);
        w[a.name] = 1 - t;
        w[b.name] = t;
        return w;
      }
    }
    w[gaits[0]!.name] = 1;
    return w;
  };

  return {
    update(groundSpeed, dt) {
      const speed = Math.max(0, Number.isFinite(groundSpeed) ? groundSpeed : 0);
      const want = target(speed);
      const step = Math.min(1, blendRate * Math.max(0, dt));
      let total = 0;
      for (const g of gaits) {
        smooth[g.name] = smooth[g.name]! + (want[g.name]! - smooth[g.name]!) * step;
        total += smooth[g.name]!;
      }
      const weights: Record<string, number> = {};
      for (const g of gaits) weights[g.name] = total > 0 ? smooth[g.name]! / total : 0;
      const rates: Record<string, number> = {};
      const last = gaits[gaits.length - 1]!;
      for (const g of gaits) {
        if (g.speed <= 0) rates[g.name] = 1;
        else rates[g.name] = Math.max(minRate, Math.min(maxRate, speed / g.speed));
      }
      let best = gaits[0]!;
      for (const g of gaits) if (weights[g.name]! > weights[best.name]!) best = g;
      dominant = best.name;
      if (best.speed > 0) phase = (phase + (dt * rates[best.name]!) / best.cycle) % 1;
      return {
        weights,
        rates,
        phase,
        dominant,
        overspeed: speed > last.speed * maxRate
      };
    },
    reset() {
      for (const g of gaits) smooth[g.name] = g === gaits[0] ? 1 : 0;
      phase = 0;
    }
  };
}

/** Joint angles for one leg from {@link proceduralLegSwing}, in radians. */
export interface LegPose {
  /** Hip flexion, radians (positive swings the leg forward). */
  readonly hip: number;
  /** Knee flexion, radians (0 straight, positive bends). */
  readonly knee: number;
  /** Ankle pitch in radians: a quarter of the swing amplitude, opposite in sign to the hip. */
  readonly ankle: number;
}

/**
 * A whole-body walk pose computed from a stride phase by {@link proceduralLegSwing}: both legs, counter-swinging
 * arms and a pelvis bob. Angles are in radians.
 */
export interface ProceduralGait {
  readonly left: LegPose;
  readonly right: LegPose;
  /** Arm swing, radians, opposite to the same-side leg. */
  readonly armLeft: number;
  readonly armRight: number;
  /** Vertical bob of the pelvis in metres. */
  readonly bob: number;
}

/**
 * Procedural leg-swing fallback for rigs with no usable walk/run clip. `phase` is a 0..1 stride phase.
 * The right leg runs half a cycle behind the left. Amplitude scales with `groundSpeed / speedForMax` clamped to
 * 0..1 (defaults: `maxHip` 0.7 rad, `maxKnee` 1.2 rad, `speedForMax` 6 m/s), so a standing character gets a zero pose.
 * @example
 * ```ts
 * import { proceduralLegSwing } from "@aura3d/engine/game";
 *
 * let phase = 0;
 * function update(dt: number, groundSpeed: number): void {
 *   phase = (phase + dt * 1.8) % 1; // 1.8 strides per second
 *   const gait = proceduralLegSwing(phase, groundSpeed);
 *   console.log(gait.left.hip, gait.left.knee, gait.armLeft, gait.bob);
 * }
 * update(1 / 60, 3);
 * ```
 */
export function proceduralLegSwing(phase: number, groundSpeed: number, options: { readonly maxHip?: number; readonly maxKnee?: number; readonly speedForMax?: number } = {}): ProceduralGait {
  const maxHip = options.maxHip ?? 0.7;
  const maxKnee = options.maxKnee ?? 1.2;
  const k = Math.max(0, Math.min(1, groundSpeed / (options.speedForMax ?? 6)));
  const leg = (offset: number): LegPose => {
    const a = (phase + offset) * Math.PI * 2;
    const swing = Math.sin(a);
    const lift = Math.max(0, Math.cos(a));
    return {
      hip: swing * maxHip * k,
      knee: lift * maxKnee * k,
      ankle: -swing * 0.25 * k
    };
  };
  const left = leg(0);
  const right = leg(0.5);
  return {
    left,
    right,
    armLeft: right.hip * 0.8,
    armRight: left.hip * 0.8,
    bob: Math.abs(Math.sin(phase * Math.PI * 2)) * 0.03 * k
  };
}
