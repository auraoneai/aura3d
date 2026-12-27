/**
 * Streaming film check for unsafe flashing, black, dark or frozen spans, one-frame pops and bad loop seams.
 *
 * Flash rules follow W3C WCAG 2.2, Success Criterion 2.3.1 "Three Flashes or Below Threshold" (general and
 * saturated-red flashes, 25% of a 341x256 window on a 1024x768 display). Written after the picture, flicker
 * and seam checks of anomalyco/bloodshot (MIT, Copyright (c) 2026 Anomaly); no source text is copied.
 *
 * A passing scan is evidence, not a safety certification.
 *
 * This file exists twice, byte for byte: `packages/aura3d-cli/src/film-qa/scanner.ts` and
 * `packages/create-aura3d/templates/animation-studio/src/qc/film-scanner.ts`. The template cannot import
 * unpublished CLI code, so keep this file free of imports and change both copies together
 * (`tests/unit/aura3d-cli/film-qa.test.ts` compares them).
 */

export interface FilmQaOptions {
  /** Most flashes (pairs of opposing changes) allowed in any one-second window. Integer >= 0, default 3. */
  readonly maxFlashesPerSecond?: number;
  /** Compare the last frame with the first, for films that repeat. Default false. */
  readonly loop?: boolean;
  /** Fail on black, dark, frozen, pop and seam findings too. Default false: they only warn. */
  readonly strict?: boolean;
  /** Intentional still ranges, left out of the frozen check only. */
  readonly holds?: readonly { readonly startSeconds: number; readonly endSeconds: number }[];
}

/** Rectangle in source pixels. */
export interface FilmQaBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Consecutive frames (zero-based, inclusive) whose preceding second holds too many flashes. */
export interface FilmFlashSpan {
  readonly kind: "general" | "saturated-red";
  readonly scope: "full-frame" | "local-window" | "small-patch";
  readonly startFrame: number;
  readonly endFrame: number;
  readonly peakFlashesPerSecond: number;
  /** Share of the frame for `full-frame`; share of the 341x256-equivalent window otherwise. */
  readonly peakAreaFraction: number;
  readonly box: FilmQaBox;
  /** False for `small-patch`, which is always a warning. */
  readonly violation: boolean;
}

/** Frame range, zero-based and inclusive. */
export interface FilmFrameSpan {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly frames: number;
}

export interface FilmQaReport {
  readonly schema: "aura3d.film-qa/1";
  readonly source: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly frames: number;
  readonly passed: boolean;
  /** Peaks are the highest rate of any single grid cell, however small the flashing area. */
  readonly flash: { readonly peakGeneral: number; readonly peakRed: number; readonly spans: readonly FilmFlashSpan[] };
  readonly blackHeadFrames: number;
  readonly blackTailFrames: number;
  readonly darkSpans: readonly FilmFrameSpan[];
  readonly frozenSpans: readonly FilmFrameSpan[];
  /** One entry per popping frame (first 64): its worst ratio and the box around every flagged patch. */
  readonly pops: readonly { readonly frame: number; readonly ratio: number; readonly box: FilmQaBox }[];
  /** Number of popping frames, including those past the first 64. */
  readonly popCount: number;
  /** Present with `loop`. `stepRatio` is null when the film jumps between still neighbours. */
  readonly seam?: { readonly stepRatio: number | null; readonly ok: boolean };
  readonly warnings: readonly string[];
}

const GRID_COLUMNS = 64;
const GRID_ROWS = 48;
/** Relative-luminance change of a general flash, and the level its darker state must stay below. */
const GENERAL_MIN_CHANGE = 0.1;
const GENERAL_DARK_LIMIT = 0.8;
/** Change of (R - G - B) x 320 of a red flash, and the red share that makes a state saturated. */
const RED_MIN_CHANGE = 20;
const RED_SATURATED_SHARE = 0.8;
const VIOLATION_AREA = 0.25;
const SMALL_PATCH_AREA = 0.02;

const BLACK_MEAN = 0.002;
const BLACK_PEAK = 0.02;
const BLACK_EDGE_FRAMES = 15;
const DARK_MEAN = 0.015;
const DARK_PEAK = 0.1;
const DARK_FRAMES = 10;
const FROZEN_DIFFERENCE = 0.0005;
const FROZEN_FRAMES = 30;

const POP_COLUMNS = 32;
const POP_ROWS = 18;
const POP_MIN_DIFFERENCE = 0.04;
const POP_MIN_RATIO = 3;
const POP_DRIFT_FLOOR = 0.01;
const MAX_REPORTED_POPS = 64;

const SEAM_MAX_RATIO = 2;
const SEAM_MIN_FRAMES = 4;
/** Mean sRGB step (0-1) at or below which two frames count as identical. */
const SEAM_STILL_STEP = 1e-6;

const MAX_FPS = 1000;

const SRGB_TO_LINEAR = Float64Array.from({ length: 256 }, (_, code) => {
  const c = code / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});

const luminance = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const round = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;

/** Cell index of every pixel along one axis; cells differ by at most one pixel in size. */
function cellOfPixel(pixels: number, cells: number): Uint16Array {
  const map = new Uint16Array(pixels);
  for (let cell = 0; cell < cells; cell++) {
    map.fill(cell, Math.floor((cell * pixels) / cells), Math.floor(((cell + 1) * pixels) / cells));
  }
  return map;
}

/** Inclusive cell rectangle that grows to cover added cells. */
class CellBounds {
  private x0 = Infinity;
  private y0 = Infinity;
  private x1 = -1;
  private y1 = -1;

  add(x: number, y: number): void {
    this.x0 = Math.min(this.x0, x);
    this.y0 = Math.min(this.y0, y);
    this.x1 = Math.max(this.x1, x);
    this.y1 = Math.max(this.y1, y);
  }

  toBox(columns: number, rows: number, width: number, height: number): FilmQaBox {
    const x = Math.floor((this.x0 * width) / columns);
    const y = Math.floor((this.y0 * height) / rows);
    return {
      x,
      y,
      w: Math.min(width, Math.ceil(((this.x1 + 1) * width) / columns)) - x,
      h: Math.min(height, Math.ceil(((this.y1 + 1) * height) / rows)) - y
    };
  }
}

/** Counts opposing changes of one signal per grid cell over a sliding window of frames. */
class FlashChannel {
  peak = 0;
  openSpan: FilmFlashSpan | undefined;
  private readonly low: Float64Array;
  private readonly high: Float64Array;
  private readonly lowQualifies: Uint8Array;
  private readonly highQualifies: Uint8Array;
  private readonly direction: Int8Array;
  private readonly rises: Uint16Array;
  private readonly falls: Uint16Array;
  /** Change recorded per window slot and cell: 1 rise, -1 fall, 0 none. */
  private readonly ring: Int8Array;

  constructor(
    readonly kind: FilmFlashSpan["kind"],
    private readonly minChange: number,
    private readonly cells: number,
    private readonly windowFrames: number
  ) {
    this.low = new Float64Array(cells);
    this.high = new Float64Array(cells);
    this.lowQualifies = new Uint8Array(cells);
    this.highQualifies = new Uint8Array(cells);
    this.direction = new Int8Array(cells);
    this.rises = new Uint16Array(cells);
    this.falls = new Uint16Array(cells);
    this.ring = new Int8Array(cells * windowFrames);
  }

  /**
   * Feeds one cell. A change counts when either of its two states qualifies: saturated for red, below the
   * dark limit for general (where the darker state is then always below it as well).
   */
  track(frame: number, cell: number, value: number, qualifies: boolean): void {
    if (frame === 0) {
      this.settle(cell, value, qualifies);
      return;
    }
    const slot = (frame % this.windowFrames) * this.cells + cell;
    const expired = this.ring[slot]!;
    if (expired > 0) this.rises[cell]!--;
    else if (expired < 0) this.falls[cell]!--;

    const direction = this.direction[cell]!;
    let turn = 0;
    if (direction <= 0) {
      if (value < this.low[cell]!) {
        this.low[cell] = value;
        this.lowQualifies[cell] = qualifies ? 1 : 0;
      } else if (value - this.low[cell]! >= this.minChange && (qualifies || this.lowQualifies[cell] === 1)) {
        turn = 1;
      }
    }
    if (turn === 0 && direction >= 0) {
      if (value > this.high[cell]!) {
        this.high[cell] = value;
        this.highQualifies[cell] = qualifies ? 1 : 0;
      } else if (this.high[cell]! - value >= this.minChange && (qualifies || this.highQualifies[cell] === 1)) {
        turn = -1;
      }
    }

    this.ring[slot] = turn;
    if (turn === 0) return;
    this.direction[cell] = turn;
    this.settle(cell, value, qualifies);
    if (turn > 0) this.rises[cell]!++;
    else this.falls[cell]!++;
  }

  /** Flashes in the current window: opposing pairs. */
  rate(cell: number): number {
    return Math.min(this.rises[cell]!, this.falls[cell]!);
  }

  private settle(cell: number, value: number, qualifies: boolean): void {
    this.low[cell] = value;
    this.high[cell] = value;
    this.lowQualifies[cell] = qualifies ? 1 : 0;
    this.highQualifies[cell] = qualifies ? 1 : 0;
  }
}

/** Scans a film one frame at a time in constant memory. Push every frame in order, then call `finish`. */
export class FilmScanner {
  private readonly sourceWidth: number;
  private readonly sourceHeight: number;
  private readonly maxFlashes: number;
  private readonly strict: boolean;
  private readonly holds: NonNullable<FilmQaOptions["holds"]>;

  private readonly columns: number;
  private readonly rows: number;
  private readonly columnOf: Uint16Array;
  private readonly rowOf: Uint16Array;
  private readonly cellPixels: Uint32Array;
  /** Mean linear RGB per cell of the current frame. */
  private readonly linear: Float64Array;
  /** Cell colours of the first frame of the current still run. */
  private readonly frozenLinear: Float64Array;
  private readonly channels: readonly FlashChannel[];
  private readonly violating: Uint8Array;
  private readonly areaTable: Uint32Array;
  private readonly flashSpans: FilmFlashSpan[] = [];

  private readonly popColumns: number;
  private readonly popRows: number;
  private readonly popColumnOf: Uint16Array;
  private readonly popRowOf: Uint16Array;
  private readonly popPixels: Uint32Array;
  /** Mean sRGB (0-1) per patch for the last three frames, indexed by frame % 3. */
  private readonly patches: readonly [Float64Array, Float64Array, Float64Array];
  private readonly pops: { readonly frame: number; readonly ratio: number; readonly box: FilmQaBox }[] = [];
  private popCount = 0;

  private frames = 0;
  private blackHeadFrames = 0;
  private blackTailFrames = 0;
  private darkRun = 0;
  private frozenRun = 0;
  private readonly darkSpans: FilmFrameSpan[] = [];
  private readonly frozenSpans: FilmFrameSpan[] = [];

  /** First, second, second-to-last and last frame; kept only for the loop check. */
  private readonly seamFrames: { first: Uint8Array; second: Uint8Array; previous: Uint8Array; last: Uint8Array } | undefined;

  /**
   * `width` and `height` are the size of the pushed frames. Pass `sourceSize` when they are scaled down, so
   * that boxes and the reported size refer to the original film.
   */
  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly fps: number,
    options: FilmQaOptions = {},
    sourceSize: { readonly width: number; readonly height: number } = { width, height }
  ) {
    for (const [label, size] of [["width", width], ["height", height], ["source width", sourceSize.width], ["source height", sourceSize.height]] as const) {
      if (!Number.isInteger(size) || size < 1) throw new RangeError(`Film ${label} must be a positive integer (got ${String(size)}).`);
    }
    if (!Number.isFinite(fps) || fps <= 0 || fps > MAX_FPS) {
      throw new RangeError(`Film fps must be in (0, ${MAX_FPS}] (got ${String(fps)}).`);
    }
    const maxFlashes = options.maxFlashesPerSecond ?? 3;
    if (!Number.isInteger(maxFlashes) || maxFlashes < 0) {
      throw new RangeError(`maxFlashesPerSecond must be an integer >= 0 (got ${String(maxFlashes)}).`);
    }
    const holds = options.holds ?? [];
    for (const { startSeconds, endSeconds } of holds) {
      if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0 || endSeconds <= startSeconds) {
        throw new RangeError(`A hold needs 0 <= start < end in seconds (got ${String(startSeconds)}..${String(endSeconds)}).`);
      }
    }
    this.sourceWidth = sourceSize.width;
    this.sourceHeight = sourceSize.height;
    this.maxFlashes = maxFlashes;
    this.strict = options.strict === true;
    this.holds = holds;

    this.columns = Math.min(width, GRID_COLUMNS);
    this.rows = Math.min(height, GRID_ROWS);
    const cells = this.columns * this.rows;
    this.columnOf = cellOfPixel(width, this.columns);
    this.rowOf = cellOfPixel(height, this.rows);
    this.cellPixels = this.countPixels(this.columnOf, this.rowOf, this.columns, cells);
    this.linear = new Float64Array(cells * 3);
    this.frozenLinear = new Float64Array(cells * 3);
    const windowFrames = Math.max(1, Math.round(fps));
    this.channels = [
      new FlashChannel("general", GENERAL_MIN_CHANGE, cells, windowFrames),
      new FlashChannel("saturated-red", RED_MIN_CHANGE, cells, windowFrames)
    ];
    this.violating = new Uint8Array(cells);
    this.areaTable = new Uint32Array((this.columns + 1) * (this.rows + 1));

    this.popColumns = Math.min(width, POP_COLUMNS);
    this.popRows = Math.min(height, POP_ROWS);
    const patchCount = this.popColumns * this.popRows;
    this.popColumnOf = cellOfPixel(width, this.popColumns);
    this.popRowOf = cellOfPixel(height, this.popRows);
    this.popPixels = this.countPixels(this.popColumnOf, this.popRowOf, this.popColumns, patchCount);
    this.patches = [new Float64Array(patchCount * 3), new Float64Array(patchCount * 3), new Float64Array(patchCount * 3)];

    const bytes = width * height * 3;
    this.seamFrames = options.loop
      ? { first: new Uint8Array(bytes), second: new Uint8Array(bytes), previous: new Uint8Array(bytes), last: new Uint8Array(bytes) }
      : undefined;
  }

  /** Adds the next frame: tightly packed sRGB RGB8. The buffer may be reused afterwards. */
  push(rgb: Uint8Array): void {
    const expected = this.width * this.height * 3;
    if (rgb.length !== expected) {
      throw new RangeError(`Frame ${this.frames} has ${rgb.length} bytes; ${this.width}x${this.height} RGB8 needs ${expected}.`);
    }
    const frame = this.frames;
    const { mean, peak } = this.averageFrame(rgb);
    this.trackFlashes(frame);
    this.trackHealth(frame, mean, peak);
    if (frame >= 2) this.checkPop(frame - 1);
    this.keepSeamFrame(rgb, frame);
    this.frames = frame + 1;
  }

  /** Builds the report for the frames pushed so far. A film without frames does not pass. */
  finish(source: string): FilmQaReport {
    const darkSpans = [...this.darkSpans, ...this.closedDarkRun()];
    const frozenSpans = [...this.frozenSpans, ...this.closedFrozenRun()];
    const seam = this.measureSeam();
    const health = this.describeHealth(darkSpans, frozenSpans, seam);
    const warnings = [
      ...(this.frames === 0 ? ["No frames were scanned."] : []),
      ...this.flashSpans
        .filter((span) => !span.violation)
        .map((span) => `Small patch with a ${span.kind} flash at ${this.time(span.startFrame)}: ${span.peakFlashesPerSecond} per second.`),
      ...health,
      ...(this.seamFrames && !seam ? [`Loop seam not checked: the film has ${this.frames} frames and needs ${SEAM_MIN_FRAMES}.`] : [])
    ];
    const flashFailed = this.flashSpans.some((span) => span.violation);
    return {
      schema: "aura3d.film-qa/1",
      source,
      width: this.sourceWidth,
      height: this.sourceHeight,
      fps: this.fps,
      frames: this.frames,
      passed: this.frames > 0 && !flashFailed && !(this.strict && health.length > 0),
      flash: {
        peakGeneral: this.channels[0]!.peak,
        peakRed: this.channels[1]!.peak,
        spans: this.flashSpans.map((span) => ({ ...span, peakAreaFraction: round(span.peakAreaFraction, 4) }))
      },
      blackHeadFrames: this.blackHeadFrames,
      blackTailFrames: this.blackTailFrames,
      darkSpans,
      frozenSpans,
      pops: [...this.pops],
      popCount: this.popCount,
      ...(seam ? { seam } : {}),
      warnings
    };
  }

  private countPixels(columnOf: Uint16Array, rowOf: Uint16Array, columns: number, cells: number): Uint32Array {
    const perColumn = new Uint32Array(columns);
    for (const column of columnOf) perColumn[column]!++;
    const counts = new Uint32Array(cells);
    for (const row of rowOf) for (let x = 0; x < columns; x++) counts[row * columns + x]! += perColumn[x]!;
    return counts;
  }

  /** Fills the linear grid and the sRGB pop grid; returns the mean and peak relative luminance. */
  private averageFrame(rgb: Uint8Array): { readonly mean: number; readonly peak: number } {
    const { width, height, columns, popColumns, columnOf, popColumnOf, linear } = this;
    const patches = this.patches[this.frames % 3]!;
    linear.fill(0);
    patches.fill(0);
    let sum = 0;
    let peak = 0;
    for (let y = 0, at = 0; y < height; y++) {
      const cellRow = this.rowOf[y]! * columns;
      const patchRow = this.popRowOf[y]! * popColumns;
      for (let x = 0; x < width; x++, at += 3) {
        const red = rgb[at]!;
        const green = rgb[at + 1]!;
        const blue = rgb[at + 2]!;
        const r = SRGB_TO_LINEAR[red]!;
        const g = SRGB_TO_LINEAR[green]!;
        const b = SRGB_TO_LINEAR[blue]!;
        const y709 = luminance(r, g, b);
        sum += y709;
        if (y709 > peak) peak = y709;
        const cell = (cellRow + columnOf[x]!) * 3;
        linear[cell]! += r;
        linear[cell + 1]! += g;
        linear[cell + 2]! += b;
        const patch = (patchRow + popColumnOf[x]!) * 3;
        patches[patch]! += red;
        patches[patch + 1]! += green;
        patches[patch + 2]! += blue;
      }
    }
    for (let i = 0; i < linear.length; i++) linear[i]! /= this.cellPixels[Math.floor(i / 3)]!;
    for (let i = 0; i < patches.length; i++) patches[i]! /= this.popPixels[Math.floor(i / 3)]! * 255;
    return { mean: sum / (width * height), peak };
  }

  private trackFlashes(frame: number): void {
    const [general, red] = this.channels as readonly [FlashChannel, FlashChannel];
    const { linear } = this;
    for (let cell = 0, at = 0; at < linear.length; cell++, at += 3) {
      const r = linear[at]!;
      const g = linear[at + 1]!;
      const b = linear[at + 2]!;
      const light = luminance(r, g, b);
      general.track(frame, cell, light, light < GENERAL_DARK_LIMIT);
      const total = r + g + b;
      red.track(frame, cell, Math.max(0, (r - g - b) * 320), total > 0 && r / total >= RED_SATURATED_SHARE);
    }
    for (const channel of this.channels) this.measureFlashArea(channel, frame);
  }

  /** Finds how much of the frame, or of its worst local window, flashes too often right now. */
  private measureFlashArea(channel: FlashChannel, frame: number): void {
    const { columns, rows, violating, areaTable } = this;
    const stride = columns + 1;
    let count = 0;
    for (let y = 0; y < rows; y++) {
      let rowCount = 0;
      for (let x = 0; x < columns; x++) {
        const cell = y * columns + x;
        const rate = channel.rate(cell);
        if (rate > channel.peak) channel.peak = rate;
        violating[cell] = rate > this.maxFlashes ? 1 : 0;
        rowCount += violating[cell]!;
        areaTable[(y + 1) * stride + x + 1] = areaTable[y * stride + x + 1]! + rowCount;
      }
      count += rowCount;
    }
    if (count === 0) return;

    const frameShare = count / (columns * rows);
    if (frameShare >= VIOLATION_AREA) {
      this.recordFlash(channel, frame, "full-frame", frameShare, 0, 0, columns, rows);
      return;
    }

    const windowColumns = Math.max(1, Math.round((columns * 341) / 1024));
    const windowRows = Math.max(1, Math.round((rows * 256) / 768));
    let best = 0;
    let bestX = 0;
    let bestY = 0;
    for (let y = 0; y + windowRows <= rows; y++) {
      const top = y * stride;
      const bottom = (y + windowRows) * stride;
      for (let x = 0; x + windowColumns <= columns; x++) {
        const right = x + windowColumns;
        const inside = areaTable[bottom + right]! - areaTable[bottom + x]! - areaTable[top + right]! + areaTable[top + x]!;
        if (inside > best) {
          best = inside;
          bestX = x;
          bestY = y;
        }
      }
    }
    const windowShare = best / (windowColumns * windowRows);
    if (windowShare < SMALL_PATCH_AREA) return;
    const scope = windowShare >= VIOLATION_AREA ? "local-window" : "small-patch";
    this.recordFlash(channel, frame, scope, windowShare, bestX, bestY, windowColumns, windowRows);
  }

  /** Extends the channel's open span, or starts one, from the violating cells inside a grid rectangle. */
  private recordFlash(
    channel: FlashChannel, frame: number, scope: FilmFlashSpan["scope"], area: number,
    left: number, top: number, columns: number, rows: number
  ): void {
    const bounds = new CellBounds();
    let rate = 0;
    for (let y = top; y < top + rows; y++) {
      for (let x = left; x < left + columns; x++) {
        const cell = y * this.columns + x;
        if (this.violating[cell] === 0) continue;
        bounds.add(x, y);
        rate = Math.max(rate, channel.rate(cell));
      }
    }
    const box = bounds.toBox(this.columns, this.rows, this.sourceWidth, this.sourceHeight);
    const open = channel.openSpan;
    if (open && open.scope === scope && open.endFrame === frame - 1) {
      const span: FilmFlashSpan = {
        ...open,
        endFrame: frame,
        peakFlashesPerSecond: Math.max(open.peakFlashesPerSecond, rate),
        ...(area > open.peakAreaFraction ? { peakAreaFraction: area, box } : {})
      };
      this.flashSpans[this.flashSpans.indexOf(open)] = span;
      channel.openSpan = span;
      return;
    }
    channel.openSpan = {
      kind: channel.kind,
      scope,
      startFrame: frame,
      endFrame: frame,
      peakFlashesPerSecond: rate,
      peakAreaFraction: area,
      box,
      violation: scope !== "small-patch"
    };
    this.flashSpans.push(channel.openSpan);
  }

  private trackHealth(frame: number, mean: number, peak: number): void {
    if (mean <= BLACK_MEAN && peak <= BLACK_PEAK) {
      if (this.blackHeadFrames === frame) this.blackHeadFrames++;
      this.blackTailFrames++;
    } else {
      this.blackTailFrames = 0;
    }

    if (mean <= DARK_MEAN && peak <= DARK_PEAK) {
      this.darkRun++;
    } else {
      this.darkSpans.push(...this.closedDarkRun());
      this.darkRun = 0;
    }

    // Compared with the first frame of the run, not the one before, so slow motion adds up and ends it.
    const { linear, frozenLinear } = this;
    let difference = 0;
    for (let i = 0; i < linear.length; i++) difference += Math.abs(linear[i]! - frozenLinear[i]!);
    if (frame > 0 && difference / linear.length <= FROZEN_DIFFERENCE) {
      this.frozenRun++;
    } else {
      this.frozenSpans.push(...this.closedFrozenRun());
      this.frozenRun = 1;
      frozenLinear.set(linear);
    }
  }

  /** The dark run ending at the last tracked frame, when it is long enough to report. */
  private closedDarkRun(): readonly FilmFrameSpan[] {
    if (this.darkRun < DARK_FRAMES) return [];
    return [{ startFrame: this.frames - this.darkRun, endFrame: this.frames - 1, frames: this.darkRun }];
  }

  /** The frozen run ending at the last tracked frame, cut into the parts outside every hold. */
  private closedFrozenRun(): readonly FilmFrameSpan[] {
    const spans: FilmFrameSpan[] = [];
    if (this.frozenRun < FROZEN_FRAMES) return spans;
    let start = this.frames - this.frozenRun;
    for (let frame = start; frame <= this.frames; frame++) {
      if (frame < this.frames && !this.isHeld(frame)) continue;
      if (frame - start >= FROZEN_FRAMES) spans.push({ startFrame: start, endFrame: frame - 1, frames: frame - start });
      start = frame + 1;
    }
    return spans;
  }

  private isHeld(frame: number): boolean {
    // The tolerance keeps a hold typed as whole frames from losing one to rounding.
    return this.holds.some((hold) => frame >= hold.startSeconds * this.fps - 1e-6 && frame < hold.endSeconds * this.fps - 1e-6);
  }

  /** Flags patches of `frame` that jump away from both neighbours; a clean cut only leaves one of them. */
  private checkPop(frame: number): void {
    const previous = this.patches[(frame - 1) % 3]!;
    const current = this.patches[frame % 3]!;
    const next = this.patches[(frame + 1) % 3]!;
    const bounds = new CellBounds();
    let worst = 0;
    for (let y = 0; y < this.popRows; y++) {
      for (let x = 0; x < this.popColumns; x++) {
        const at = (y * this.popColumns + x) * 3;
        const difference = signalSize(
          current[at]! - 0.5 * (previous[at]! + next[at]!),
          current[at + 1]! - 0.5 * (previous[at + 1]! + next[at + 1]!),
          current[at + 2]! - 0.5 * (previous[at + 2]! + next[at + 2]!)
        );
        const drift = signalSize(next[at]! - previous[at]!, next[at + 1]! - previous[at + 1]!, next[at + 2]! - previous[at + 2]!);
        const ratio = difference / (0.5 * drift + POP_DRIFT_FLOOR);
        if (difference < POP_MIN_DIFFERENCE || ratio < POP_MIN_RATIO) continue;
        bounds.add(x, y);
        worst = Math.max(worst, ratio);
      }
    }
    if (worst === 0) return;
    this.popCount++;
    if (this.pops.length < MAX_REPORTED_POPS) {
      this.pops.push({ frame, ratio: round(worst, 2), box: bounds.toBox(this.popColumns, this.popRows, this.sourceWidth, this.sourceHeight) });
    }
  }

  private keepSeamFrame(rgb: Uint8Array, frame: number): void {
    const kept = this.seamFrames;
    if (!kept) return;
    if (frame === 0) kept.first.set(rgb);
    else if (frame === 1) kept.second.set(rgb);
    [kept.previous, kept.last] = [kept.last, kept.previous];
    kept.last.set(rgb);
  }

  /** Compares the last-to-first step with the mean of the steps on either side of it. */
  private measureSeam(): FilmQaReport["seam"] {
    const kept = this.seamFrames;
    if (!kept || this.frames < SEAM_MIN_FRAMES) return undefined;
    const step = meanStep(kept.last, kept.first);
    const neighbours = 0.5 * (meanStep(kept.previous, kept.last) + meanStep(kept.first, kept.second));
    if (neighbours <= SEAM_STILL_STEP) {
      return step <= SEAM_STILL_STEP ? { stepRatio: 1, ok: true } : { stepRatio: null, ok: false };
    }
    const ratio = step / neighbours;
    return { stepRatio: round(ratio, 3), ok: ratio <= SEAM_MAX_RATIO };
  }

  /** Findings that warn by default and fail with `strict`. */
  private describeHealth(
    darkSpans: readonly FilmFrameSpan[], frozenSpans: readonly FilmFrameSpan[], seam: FilmQaReport["seam"]
  ): readonly string[] {
    const range = (span: FilmFrameSpan): string => `${this.time(span.startFrame)} to ${this.time(span.endFrame + 1)} (${span.frames} frames)`;
    const findings: string[] = [];
    if (this.blackHeadFrames >= BLACK_EDGE_FRAMES) findings.push(`The film starts with ${this.blackHeadFrames} black frames.`);
    if (this.blackTailFrames >= BLACK_EDGE_FRAMES) findings.push(`The film ends with ${this.blackTailFrames} black frames.`);
    for (const span of darkSpans) findings.push(`Nearly black from ${range(span)}.`);
    for (const span of frozenSpans) findings.push(`Frozen from ${range(span)}.`);
    if (this.popCount > 0) {
      const first = this.pops[0]!;
      findings.push(`${this.popCount} one-frame pop${this.popCount === 1 ? "" : "s"}, first at ${this.time(first.frame)} (frame ${first.frame}).`);
    }
    if (seam && !seam.ok) {
      findings.push(
        seam.stepRatio === null
          ? "Loop seam: the film jumps from its last frame to its first while the frames around it are still."
          : `Loop seam: the step from the last frame to the first is ${seam.stepRatio}x its neighbours (limit ${SEAM_MAX_RATIO}x).`
      );
    }
    return findings;
  }

  private time(frame: number): string {
    return `${(frame / this.fps).toFixed(2)}s`;
  }
}

/** Size of an RGB difference: luminance or the channel mean, whichever is larger, so pure hue changes count. */
function signalSize(r: number, g: number, b: number): number {
  return Math.max(Math.abs(luminance(r, g, b)), (Math.abs(r) + Math.abs(g) + Math.abs(b)) / 3);
}

/** Mean absolute sRGB difference (0-1) of two frames of the same size. */
function meanStep(a: Uint8Array, b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / (a.length * 255);
}
