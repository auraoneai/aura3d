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

/** Frame clock for RAF timestamps (milliseconds). Readings remain in seconds until the next update. */
export class FrameTimer {
  private previous?: number;
  private elapsed = 0;
  private delta = 0;
  private scale = 1;
  private source?: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;
  private readonly visibilityChanged = () => {
    this.previous = undefined;
    this.delta = 0;
  };

  update(timestamp = performance.now()): this {
    if (!Number.isFinite(timestamp)) throw new RangeError("Timer timestamp must be finite.");
    if (this.source?.hidden) this.visibilityChanged();
    else {
      this.delta = Math.max(0, timestamp - (this.previous ?? timestamp)) * this.scale / 1000;
      this.previous = Math.max(this.previous ?? timestamp, timestamp);
      this.elapsed += this.delta;
    }
    return this;
  }

  getDelta(): number { return this.delta; }
  getElapsed(): number { return this.elapsed; }
  getTimescale(): number { return this.scale; }
  setTimescale(scale: number): this {
    if (!Number.isFinite(scale) || scale < 0) throw new RangeError("Timer scale must be finite and non-negative.");
    this.scale = scale;
    return this;
  }

  /** Rebase without discarding accumulated simulation time. */
  reset(timestamp?: number): this {
    if (timestamp !== undefined && !Number.isFinite(timestamp)) throw new RangeError("Timer timestamp must be finite.");
    this.previous = timestamp;
    this.delta = 0;
    return this;
  }

  connect(source: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">): this {
    if (this.source === source) return this;
    this.disconnect();
    this.source = source;
    source.addEventListener("visibilitychange", this.visibilityChanged);
    return this;
  }

  disconnect(): this {
    this.source?.removeEventListener("visibilitychange", this.visibilityChanged);
    this.source = undefined;
    return this.reset();
  }

  dispose(): void { this.disconnect(); }
}
