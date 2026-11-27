/**
 * Patrol Wing cannon rounds: the drawn half of every cannon shot.
 *
 * Hit RESOLUTION stays in the combat world (drones.ts, a generous burst box
 * ahead of the nose). This pool owns what the player sees: each shot spawns a
 * tracer round at the muzzle that flies toward the drone the burst box can hit
 * (gun convergence), or straight ahead when no drone is in the cone. Rounds are
 * pure data stepped on the fixed flight step, so they are deterministic and
 * replayable; the renderer only re-poses a fixed node pool from `rounds`.
 */
import type { Vec3 } from "./flight";

export const ROUND_SPEED = 120;
export const ROUND_LIFE_SECONDS = 0.42;
/** Muzzle sits ahead of the hub along the nose so the round leaves the spinner. */
export const MUZZLE_AHEAD = 2.1;
/** Convergence cone: drones within this half-angle and range pull the tracer line. */
export const CONVERGENCE_COS = Math.cos((28 * Math.PI) / 180);
export const CONVERGENCE_RANGE = 34;
export const ROUND_POOL = 12;

export interface CannonRound {
  readonly id: number;
  position: Vec3;
  readonly velocity: Vec3;
  age: number;
  /** Drone the round converges on (null: fired straight ahead). */
  readonly targetId: string | null;
}

export interface RoundTarget {
  readonly id: string;
  readonly position: Vec3;
}

/** Nearest drone inside the convergence cone, or null. */
export function convergenceTarget(muzzle: Vec3, forward: Vec3, targets: readonly RoundTarget[]): RoundTarget | null {
  let best: RoundTarget | null = null;
  let bestDistance = Infinity;
  for (const target of targets) {
    const dx = target.position[0] - muzzle[0];
    const dy = target.position[1] - muzzle[1];
    const dz = target.position[2] - muzzle[2];
    const distance = Math.hypot(dx, dy, dz);
    if (distance < 1e-6 || distance > CONVERGENCE_RANGE) continue;
    const cos = (dx * forward[0] + dy * forward[1] + dz * forward[2]) / distance;
    if (cos < CONVERGENCE_COS) continue;
    if (distance < bestDistance) {
      best = target;
      bestDistance = distance;
    }
  }
  return best;
}

export class RoundPool {
  private readonly live: CannonRound[] = [];
  private nextId = 0;
  private firedValue = 0;

  get rounds(): readonly CannonRound[] {
    return this.live;
  }

  get fired(): number {
    return this.firedValue;
  }

  reset(): void {
    this.live.length = 0;
    this.nextId = 0;
    this.firedValue = 0;
  }

  /** Spawn one tracer round at the muzzle. Returns the round (for muzzle-flash placement). */
  fire(muzzle: Vec3, forward: Vec3, planeVelocity: Vec3, targets: readonly RoundTarget[]): CannonRound {
    const target = convergenceTarget(muzzle, forward, targets);
    let dir: Vec3 = forward;
    if (target) {
      const dx = target.position[0] - muzzle[0];
      const dy = target.position[1] - muzzle[1];
      const dz = target.position[2] - muzzle[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      dir = [dx / len, dy / len, dz / len];
    }
    const round: CannonRound = {
      id: this.nextId++,
      position: [muzzle[0], muzzle[1], muzzle[2]],
      velocity: [
        dir[0] * ROUND_SPEED + planeVelocity[0],
        dir[1] * ROUND_SPEED + planeVelocity[1],
        dir[2] * ROUND_SPEED + planeVelocity[2]
      ],
      age: 0,
      targetId: target?.id ?? null
    };
    this.firedValue += 1;
    this.live.push(round);
    // The drawn pool is fixed; the oldest round retires first.
    while (this.live.length > ROUND_POOL) this.live.shift();
    return round;
  }

  step(dt: number): void {
    for (const round of this.live) {
      round.age += dt;
      round.position = [
        round.position[0] + round.velocity[0] * dt,
        round.position[1] + round.velocity[1] * dt,
        round.position[2] + round.velocity[2] * dt
      ];
    }
    for (let i = this.live.length - 1; i >= 0; i -= 1) {
      if (this.live[i]!.age >= ROUND_LIFE_SECONDS) this.live.splice(i, 1);
    }
  }
}
