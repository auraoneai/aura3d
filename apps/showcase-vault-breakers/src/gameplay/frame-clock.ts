// Real-time stepping for the table (M1). The flow advances the Rapier table in
// whole 1/60 s steps; the route used to call flow.update(1) once per display
// frame, so the table played 2x fast at 120 Hz and 2.4x at 144 Hz. This clock
// accumulates frame time into whole steps (at most MAX_STEPS_PER_FRAME so a
// stalled tab never spirals) and keeps each ball's position from before the
// last step, so the drawn ball blends between the last two steps by `alpha`.
// The QA stepFrames hook and the unit tests still call flow.update(1) directly.
import type { VaultFlow, VaultGameEvent } from "./ball-flow";
import type { TableSimulation } from "./table";

export const TABLE_STEP_SECONDS = 1 / 60;
export const MAX_STEPS_PER_FRAME = 6;
/** A ball that moves further than this in one step (drain park, serve spawn) is drawn at its new step. */
export const BALL_SNAP_DISTANCE = 0.5;

type Vec3 = readonly [number, number, number];

export interface VaultFrameClock {
  readonly sim: TableSimulation;
  accumulator: number;
  /** Ball positions before the last step, by ball index. */
  readonly previous: Map<number, Vec3>;
  /** Leftover fraction of a step, 0..1: the blend factor for the drawn balls. */
  readonly alpha: number;
}

export function createVaultFrameClock(sim: TableSimulation): VaultFrameClock {
  return {
    sim,
    accumulator: 0,
    previous: new Map(),
    get alpha() {
      return Math.max(0, Math.min(1, this.accumulator / TABLE_STEP_SECONDS));
    }
  };
}

/** Advance the flow by `dt` of real time in whole table steps; returns the events of every step run. */
export function advanceVaultFrame(clock: VaultFrameClock, flow: VaultFlow, dt: number): VaultGameEvent[] {
  clock.accumulator += Math.max(0, dt);
  const events: VaultGameEvent[] = [];
  let steps = 0;
  while (clock.accumulator >= TABLE_STEP_SECONDS - 1e-9 && steps < MAX_STEPS_PER_FRAME) {
    clock.previous.clear();
    for (const ball of clock.sim.kinematics()) clock.previous.set(ball.index, ball.position);
    events.push(...flow.update(1));
    clock.accumulator -= TABLE_STEP_SECONDS;
    steps += 1;
  }
  if (steps === MAX_STEPS_PER_FRAME && clock.accumulator >= TABLE_STEP_SECONDS) clock.accumulator = 0;
  clock.accumulator = Math.max(0, clock.accumulator);
  return events;
}

/** Drop the carried time and blend history (reset, serve from rest). */
export function resetVaultFrameClock(clock: VaultFrameClock): void {
  clock.accumulator = 0;
  clock.previous.clear();
}

/** Drawn ball position: previous step blended toward `current` by `alpha`, snapping on large jumps. */
export function blendBallPosition(previous: Vec3 | undefined, current: Vec3, alpha: number): Vec3 {
  if (!previous || alpha >= 1) return current;
  const dx = current[0] - previous[0];
  const dy = current[1] - previous[1];
  const dz = current[2] - previous[2];
  if (Math.hypot(dx, dy, dz) > BALL_SNAP_DISTANCE) return current;
  const t = Math.max(0, alpha);
  return [previous[0] + dx * t, previous[1] + dy * t, previous[2] + dz * t];
}
