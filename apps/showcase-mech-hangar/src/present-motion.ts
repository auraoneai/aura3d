// Fixed 60 Hz hangar sim drawn between its last two steps (M1). Pure so the
// motion gate test drives the same blend as the route.
import { createSnapshotInterpolator, mixNumber, type SnapshotInterpolator } from "@aura3d/engine/game";
import type { HangarState } from "./sim";

export interface Shown {
  heroX: number;
  enemyX: number;
  heroStride: number;
  enemyStride: number;
  yaw: number;
  seat: number;
  walkout: number;
  /** Sim clock (seconds): idle servo, stance and crane presentation. */
  time: number;
}
export function createHangarPresenter(sim: HangarState): SnapshotInterpolator<Shown> {
  return createSnapshotInterpolator<Shown>({
    snapshot: () => ({
      heroX: sim.hero.x,
      enemyX: sim.enemy.x,
      heroStride: sim.hero.stride,
      enemyStride: sim.enemy.stride,
      yaw: sim.turntableYaw,
      seat: sim.seating?.progress ?? 0,
      walkout: sim.walkoutTime,
      time: sim.time
    }),
    blend: (a, b, t) => ({
      heroX: mixNumber(a.heroX, b.heroX, t),
      enemyX: mixNumber(a.enemyX, b.enemyX, t),
      heroStride: mixNumber(a.heroStride, b.heroStride, t),
      enemyStride: mixNumber(a.enemyStride, b.enemyStride, t),
      yaw: mixNumber(a.yaw, b.yaw, t),
      seat: b.seat < a.seat ? b.seat : mixNumber(a.seat, b.seat, t),
      walkout: mixNumber(a.walkout, b.walkout, t),
      time: b.time < a.time ? b.time : mixNumber(a.time, b.time, t)
    }),
    snap: { distance: 2, position: (s) => s.heroX }
  });
}

/**
 * Idle servo motion of a standing heavy mech, from the sim clock: a slow torso yaw scan, a weight shift between the
 * feet (stance), and a small hydraulic settle. Restrained (§4.2.7): under 4 degrees of yaw and 3 cm of travel, so it
 * reads as servos holding a heavy frame, never as a bounce. `phase` de-syncs the two mechs. Moving or striking mechs
 * fade it out (`weight` 0..1) so gait and swings stay clean.
 */
export interface ServoPose {
  readonly torsoYaw: number;
  readonly armPitch: number;
  readonly shiftX: number;
  readonly settleY: number;
  readonly roll: number;
}
export function idleServo(time: number, phase: number, weight = 1): ServoPose {
  const t = time + phase;
  const w = Math.max(0, Math.min(1, weight));
  return {
    torsoYaw: Math.sin(t * 1.9) * 0.065 * w,
    armPitch: Math.sin(t * 2.3 + 0.8) * 0.09 * w,
    shiftX: Math.sin(t * 1.15) * 0.03 * w,
    settleY: (Math.sin(t * 2.6) * 0.5 - 0.5) * 0.012 * w,
    roll: Math.sin(t * 1.15) * 0.02 * w
  };
}

/** Pit crane hook travel along the back catwalk (world x), from the sim clock. */
export function pitCraneX(time: number, centre: number, span: number): number {
  return centre + Math.sin(time * 0.42) * span;
}
