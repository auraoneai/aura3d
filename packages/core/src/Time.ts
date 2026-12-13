export interface TimeSnapshot {
  readonly frame: number;
  readonly elapsed: number;
  readonly unscaledElapsed: number;
  readonly delta: number;
  readonly unscaledDelta: number;
  readonly smoothedDelta: number;
  readonly timeScale: number;
}

export class Time {
  private frameValue = 0;
  private elapsedValue = 0;
  private unscaledElapsedValue = 0;
  private deltaValue = 0;
  private unscaledDeltaValue = 0;
  private smoothedDeltaValue = 0;

  constructor(
    private readonly maxDelta: number,
    private timeScaleValue = 1
  ) {
    if (!Number.isFinite(maxDelta) || maxDelta <= 0) throw new RangeError("maxDelta must be finite and positive.");
    this.setTimeScale(timeScaleValue);
  }

  setTimeScale(timeScale: number): void {
    if (!Number.isFinite(timeScale) || timeScale < 0) throw new RangeError("timeScale must be finite and non-negative.");
    this.timeScaleValue = timeScale;
  }

  update(unscaledDelta: number): TimeSnapshot {
    if (!Number.isFinite(unscaledDelta) || unscaledDelta < 0) throw new RangeError("delta must be finite and non-negative.");
    this.unscaledDeltaValue = Math.min(unscaledDelta, this.maxDelta);
    this.deltaValue = this.unscaledDeltaValue * this.timeScaleValue;
    this.unscaledElapsedValue += this.unscaledDeltaValue;
    this.elapsedValue += this.deltaValue;
    this.frameValue++;
    this.smoothedDeltaValue = this.frameValue === 1 ? this.deltaValue : this.smoothedDeltaValue * 0.9 + this.deltaValue * 0.1;
    return this.snapshot();
  }

  snapshot(): TimeSnapshot {
    return Object.freeze({
      frame: this.frameValue,
      elapsed: this.elapsedValue,
      unscaledElapsed: this.unscaledElapsedValue,
      delta: this.deltaValue,
      unscaledDelta: this.unscaledDeltaValue,
      smoothedDelta: this.smoothedDeltaValue,
      timeScale: this.timeScaleValue
    });
  }
}

/** The part of `Document` a `Timer` reads to pause while the page is hidden. */
export interface TimerVisibilitySource extends EventTarget {
  readonly hidden: boolean;
}

/**
 * A timestamp-driven clock (three's `Timer`). Call `update()` once per frame, then read `getDelta()` and
 * `getElapsed()` as often as needed: the values only change on `update`. Times are in seconds and scaled
 * by `setTimescale`. After `connect(document)` a hidden page yields zero deltas and the first frame after
 * it is shown again does not jump by the hidden duration.
 *
 * @example
 * import { Timer } from "@aura3d/core";
 *
 * const timer = new Timer();
 * timer.connect(document);
 * requestAnimationFrame(function frame(timestamp) {
 *   timer.update(timestamp);
 *   spin(timer.getDelta());
 *   requestAnimationFrame(frame);
 * });
 */
export class Timer {
  private previousMs = 0;
  private currentMs = 0;
  private readonly startMs: number;
  private deltaMs = 0;
  private elapsedMs = 0;
  private timescale = 1;
  private visibility?: { readonly source: TimerVisibilitySource; readonly listener: () => void };

  constructor(private readonly now: () => number = () => performance.now()) {
    this.startMs = now();
  }

  /** Pause on a hidden page and resume without a jump. Replaces an earlier connection. */
  connect(source: TimerVisibilitySource): this {
    this.disconnect();
    const listener = (): void => { if (!source.hidden) this.reset(); };
    source.addEventListener("visibilitychange", listener);
    this.visibility = { source, listener };
    return this;
  }

  /** Remove the visibility listener added by `connect`. */
  disconnect(): this {
    const visibility = this.visibility;
    this.visibility = undefined;
    visibility?.source.removeEventListener("visibilitychange", visibility.listener);
    return this;
  }

  /** Seconds between the last two updates, scaled. */
  getDelta(): number { return this.deltaMs / 1000; }

  /** Scaled seconds accumulated by `update`. */
  getElapsed(): number { return this.elapsedMs / 1000; }

  getTimescale(): number { return this.timescale; }

  setTimescale(timescale: number): this {
    if (!Number.isFinite(timescale) || timescale < 0) throw new RangeError("timescale must be finite and non-negative.");
    this.timescale = timescale;
    return this;
  }

  /** Restart delta measurement from now, so the next update does not include time spent before it. */
  reset(): this {
    this.currentMs = this.now() - this.startMs;
    return this;
  }

  /** Advance to `timestamp` (milliseconds on the same clock as `performance.now()`, default now). */
  update(timestamp?: number): this {
    if (timestamp !== undefined && !Number.isFinite(timestamp)) throw new RangeError("timestamp must be finite.");
    if (this.visibility?.source.hidden) {
      this.deltaMs = 0;
      return this;
    }
    this.previousMs = this.currentMs;
    this.currentMs = (timestamp ?? this.now()) - this.startMs;
    this.deltaMs = Math.max(0, this.currentMs - this.previousMs) * this.timescale;
    this.elapsedMs += this.deltaMs;
    return this;
  }

  /** Disconnect; the timer can still be updated manually. */
  dispose(): void { this.disconnect(); }
}
