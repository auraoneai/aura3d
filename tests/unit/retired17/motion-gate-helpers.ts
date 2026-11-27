// Shared driver for the retired-17 motion gate tests (PRD §8.1.4).
//
// runMotionGate alone cannot catch a route that steps its simulation once per
// display frame: such a route moves every frame (no still frames) and evenly
// (low CV), it just plays 2x fast at 120 Hz and 2.4x at 144 Hz. So every route
// test also measures how far the drawn entity travels over the same wall-clock
// window at each display rate; the 120/60 and 144/60 ratios must be 1.
import { runMotionGate, type MotionGateOptions, type MotionGateReport } from "@aura3d/engine/game";

export const DISPLAY_RATES = [60, 120, 144] as const;
/** Largest allowed difference of wall-time travel against 60 Hz. */
export const WALL_TIME_TOLERANCE = 0.03;

export interface GateRun {
  readonly report: MotionGateReport;
  /**
   * Summed per-frame displacement of the drawn values over a fixed wall-clock interval: from the first 1/12 s
   * boundary after the warmup (plus two 60 Hz frames, the gate's own skip) to the last 1/12 s boundary in the run.
   * 1/12 s is a whole number of frames at 60, 120 and 144 Hz, so every rate measures exactly the same interval.
   */
  readonly travel: number;
}

const GRID = 12;

/** runMotionGate plus the drawn path length over a display-rate-independent wall-clock interval. */
export function runGateWithTravel(options: MotionGateOptions): GateRun {
  const seconds = options.seconds ?? 8;
  const startFrame = Math.ceil(((options.warmupSeconds ?? 0) + 2 / 60) * GRID - 1e-9) * (options.displayHz / GRID);
  const endFrame = Math.floor(seconds * GRID + 1e-9) * (options.displayHz / GRID);
  let frame = 0;
  let previous: readonly number[] = [];
  let travel = 0;
  const report = runMotionGate({
    ...options,
    drawn: (alpha) => {
      const values = [...options.drawn(alpha)];
      frame += 1; // frame n is drawn at n / displayHz seconds
      if (frame > startFrame && frame <= endFrame && previous.length === values.length) {
        for (let i = 0; i < values.length; i += 1) travel += Math.abs(values[i]! - previous[i]!);
      }
      previous = values;
      return values;
    }
  });
  return { report, travel };
}

export interface WallTimeRatios { readonly r120: number; readonly r144: number; readonly travel60: number }

/** Wall-time travel at 120 and 144 Hz relative to 60 Hz, from fresh runs of `run`. */
export function wallTimeRatios(run: (displayHz: number) => GateRun): WallTimeRatios {
  const t60 = run(60).travel;
  return { r120: run(120).travel / t60, r144: run(144).travel / t60, travel60: t60 };
}
