/** Optional controls on a targeted outline. Hidden channels inherit the
 * visible style, but require hiddenInkColor and scene depth to draw. */
export interface OutlineStyle {
  /** Opacity of a two-pixel halo beyond the solid ring, 0..1. */
  readonly glow?: number;
  /** Pulses per second. Zero keeps opacity constant. */
  readonly pulseFrequency?: number;
  /** Screen-space ink pattern, in framebuffer pixels. */
  readonly pattern?: "solid" | "stripes" | "dots";
  readonly hiddenWidth?: number;
  readonly hiddenGlow?: number;
  readonly hiddenPulseFrequency?: number;
  readonly hiddenPattern?: "solid" | "stripes" | "dots";
}

function bounded(value: number, max: number): number {
  if (!Number.isFinite(value)) throw new RangeError("Outline style must be finite");
  return Math.min(max, Math.max(0, value));
}

function channel(width: number, glow: number, frequency: number, pattern: string, time: number) {
  const kind = ["solid", "stripes", "dots"].indexOf(pattern);
  if (kind < 0) throw new RangeError("Unsupported outline pattern");
  const phase = (time * bounded(frequency, 60)) % 1;
  return [Math.max(1, Math.round(bounded(width, 6))), bounded(glow, 1), 0.75 + 0.25 * Math.cos(2 * Math.PI * phase), kind] as const;
}

/** Compute the pulse once per frame, using the same clock as the pose. */
export function outlineInkStyles(options: OutlineStyle, width: number, time = 0) {
  if (!Number.isFinite(time)) throw new RangeError("Outline time must be finite");
  const { glow = 0, pulseFrequency = 0, pattern = "solid" } = options;
  const visible = channel(width, glow, pulseFrequency, pattern, time);
  const hidden = channel(options.hiddenWidth ?? width, options.hiddenGlow ?? glow,
    options.hiddenPulseFrequency ?? pulseFrequency, options.hiddenPattern ?? pattern, time);
  const reach = (style: typeof visible) => style[0] + (style[1] > 0 ? 2 : 0);
  return { visible, hidden, reach: Math.max(reach(visible), reach(hidden)) };
}
