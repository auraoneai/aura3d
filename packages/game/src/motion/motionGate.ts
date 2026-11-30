import { createFixedStepLoop } from "@aura3d/engine/v5/internal";

/** Options for {@link runMotionGate}: the display to simulate, the simulation to drive, what is drawn, and the limits. */
export interface MotionGateOptions {
  /** Display refresh rate to simulate. */
  displayHz: number;
  /** Seconds of play to simulate. Default 8. */
  seconds?: number;
  /** Seconds at the start excluded from the statistics (acceleration from rest). Default 0. */
  warmupSeconds?: number;
  /** Fixed step length. Default 1/60. */
  stepSeconds?: number;
  /** Frame time jitter in seconds (deterministic, +/-). Default 0. */
  jitterSeconds?: number;
  /** Advance the real simulation by one step. */
  step: (stepSeconds: number, stepIndex: number) => void;
  /** Called at the end of every step (push the presenter snapshot here). */
  afterStep?: () => void;
  /** The scalar entity values drawn this frame (for example x and z of the player), read after the frame's steps. */
  drawn: (alpha: number) => readonly number[];
  /** Optional: the animation clip drawn this frame. Counts changes between frames. */
  clip?: () => string;
  /** Largest allowed share of frames where a moving entity is drawn unchanged. Default 0.05. */
  maxStillFraction?: number;
  /** Largest allowed coefficient of variation of the per-frame displacement. Default 0.25. */
  maxCv?: number;
  /** Largest allowed clip changes per 10 seconds. Default 4. */
  maxClipFlipsPer10s?: number;
}

/** Smoothness measurements from {@link runMotionGate}, taken over the frames after the warm-up. */
export interface MotionGateReport {
  /** Number of frames measured (frames after the warm-up, less the first two). */
  readonly frames: number;
  /** Frames in which every drawn value was unchanged from the frame before. */
  readonly stillFrames: number;
  readonly stillFraction: number;
  /** Coefficient of variation (standard deviation divided by mean) of the per-frame displacement. 0 is perfectly even. */
  readonly cv: number;
  readonly clipFlipsPer10s: number;
  readonly passed: boolean;
  /** One readable line per limit exceeded; empty when `passed`. */
  readonly failures: readonly string[];
}

/**
 * Drives the real fixed-step loop at a simulated display rate and reports whether the drawn entities advance
 * smoothly: no frames where they stand still, no uneven jumps, no clip flapping. Pure, no DOM.
 * Synchronous: it calls `step` for every simulated step, so it advances the real simulation state you give it.
 * Frame-time jitter uses a fixed seed, so the same inputs give the same report.
 * @example
 * ```ts
 * import { createFixedStepPresenter, runMotionGate } from "@aura3d/engine/game";
 *
 * const car = { x: 0 };
 * const presenter = createFixedStepPresenter({ snapshot: () => car.x, blend: (a, b, t) => a + (b - a) * t });
 * const report = runMotionGate({
 *   displayHz: 120,
 *   step: (dt) => { car.x += 20 * dt; },
 *   afterStep: () => presenter.afterStep(),
 *   drawn: (alpha) => [presenter.present({ alpha })]
 * });
 * if (!report.passed) console.warn(report.failures.join(", "));
 * ```
 */
export function runMotionGate(options: MotionGateOptions): MotionGateReport {
  const seconds = options.seconds ?? 8;
  const stepSeconds = options.stepSeconds ?? 1 / 60;
  const frameMs = 1000 / options.displayHz;
  const jitterMs = (options.jitterSeconds ?? 0) * 1000;
  let seed = 1234567;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff - 0.5;
  };

  let clock = 0;
  const loop = createFixedStepLoop({
    stepSeconds,
    step: (dt, index) => {
      options.step(dt, index);
      options.afterStep?.();
    },
    now: () => clock,
    schedule: () => 0,
    cancel: () => undefined
  });

  const frames = Math.round(seconds * options.displayHz);
  const warmupFrames = Math.round((options.warmupSeconds ?? 0) * options.displayHz);
  const previous: number[] = [];
  const displacement: number[] = [];
  let still = 0;
  let flips = 0;
  let lastClip: string | undefined;
  let counted = 0;

  for (let f = 0; f < frames; f += 1) {
    clock += frameMs + (jitterMs ? rand() * 2 * jitterMs : 0);
    loop.tick(clock);
    const values = options.drawn(loop.alpha);
    if (previous.length === values.length && f > 1 + warmupFrames) {
      let moved = 0;
      for (let i = 0; i < values.length; i += 1) moved += Math.abs(values[i]! - previous[i]!);
      displacement.push(moved);
      if (moved < 1e-9) still += 1;
      counted += 1;
    }
    previous.length = 0;
    previous.push(...values);
    if (options.clip) {
      const clip = options.clip();
      if (lastClip !== undefined && clip !== lastClip) flips += 1;
      lastClip = clip;
    }
  }

  const mean = displacement.reduce((s, v) => s + v, 0) / Math.max(1, displacement.length);
  const variance = displacement.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, displacement.length);
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
  const stillFraction = counted > 0 ? still / counted : 0;
  const clipFlipsPer10s = flips * (10 / seconds);
  const failures: string[] = [];
  if (stillFraction > (options.maxStillFraction ?? 0.05)) failures.push(`still frames ${(stillFraction * 100).toFixed(1)}%`);
  if (cv > (options.maxCv ?? 0.25)) failures.push(`displacement CV ${cv.toFixed(3)}`);
  if (clipFlipsPer10s > (options.maxClipFlipsPer10s ?? 4)) failures.push(`clip flips ${clipFlipsPer10s.toFixed(0)} per 10 s`);
  return { frames: counted, stillFrames: still, stillFraction, cv, clipFlipsPer10s, passed: failures.length === 0, failures };
}
