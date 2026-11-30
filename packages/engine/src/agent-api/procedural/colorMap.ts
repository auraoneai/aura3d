import type { ProceduralColor } from "./types.js";

// Scalar-to-colour lookup tables and HSV conversion (three.js r187 parity: examples/jsm/math/Lut.js and
// examples/jsm/math/ColorConverter.js). A colour map turns a data value into a colour through a small
// table of colour stops, for heat maps, elevation tints and data visualisation with vertex colours.

/** A colour stop: a position in [0, 1] and an sRGB colour as 0xRRGGBB. */
export type ColorMapStop = readonly [position: number, hex: number];

const MAPS: Record<string, readonly ColorMapStop[]> = {
  rainbow: [[0, 0x0000ff], [0.2, 0x00ffff], [0.5, 0x00ff00], [0.8, 0xffff00], [1, 0xff0000]],
  cooltowarm: [[0, 0x3c4ec2], [0.2, 0x9bbcff], [0.5, 0xdcdcdc], [0.8, 0xf6a385], [1, 0xb40426]],
  blackbody: [[0, 0x000000], [0.2, 0x780000], [0.5, 0xe63200], [0.8, 0xffff00], [1, 0xffffff]],
  grayscale: [[0, 0x000000], [0.2, 0x404040], [0.5, 0x7f7f80], [0.8, 0xbfbfbf], [1, 0xffffff]]
};

/** Names of the built-in colour maps. */
export type ColorMapName = "rainbow" | "cooltowarm" | "blackbody" | "grayscale";

/**
 * Options of `createColorMap`.
 *
 * @example
 * import type { ColorMapOptions } from "@aura3d/engine/procedural";
 *
 * const options: ColorMapOptions = { steps: 64, min: -10, max: 40, stopColorSpace: "srgb" };
 */
export interface ColorMapOptions {
  /** Number of colour steps; the table holds `steps + 1` entries. Default 32. */
  readonly steps?: number;
  /** Data value mapped to the first colour. Default 0. */
  readonly min?: number;
  /** Data value mapped to the last colour. Default 1. */
  readonly max?: number;
  /**
   * How the stop colours are read. `"srgb"` (default): a stop is the colour seen on screen, and `color()`
   * converts it to linear light. `"linear"`: a stop's channels are already linear values and `color()`
   * returns them unconverted, which is what three's `Lut.getColor` returns (its mid-tones display lighter
   * than the stop's hex).
   */
  readonly stopColorSpace?: "srgb" | "linear";
}

/**
 * A scalar-to-colour lookup table.
 *
 * @example
 * import { createColorMap } from "@aura3d/engine/procedural";
 * import type { ColorMap } from "@aura3d/engine/procedural";
 *
 * const heat: ColorMap = createColorMap("blackbody", { min: 300, max: 1500 });
 * const css = heat.css(900); // "#e63200", the middle stop
 */
export interface ColorMap {
  readonly steps: number;
  readonly min: number;
  readonly max: number;
  /** RGBA in linear light for a data value (clamped to the range), ready for a geometry `colors` attribute. */
  color(value: number): ProceduralColor;
  /** sRGB bytes `[r, g, b]` for a data value. */
  rgb(value: number): readonly [number, number, number];
  /** `#rrggbb` for a data value. */
  css(value: number): string;
  /** Linear RGBA for many values at once, packed for a geometry `colors` attribute. */
  colors(values: ArrayLike<number>): Float32Array;
  /**
   * The table as an RGBA8 strip (`width` x 1, sRGB), for a legend or a lookup texture
   * (`texture.data({ width, height: 1, data })`). Default width: one pixel per table entry.
   */
  toPixels(width?: number): Uint8Array;
}

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * Build a colour map from a built-in name (`rainbow`, `cooltowarm`, `blackbody`, `grayscale`) or from
 * your own colour stops (three's `Lut`). The table has `steps + 1` entries, sampled between the stops in
 * sRGB; a data value picks the nearest entry, so a small `steps` gives visible bands.
 *
 * @example
 * import { geometry, material, scene } from "@aura3d/engine";
 * import { createColorMap, heightfieldGeometry } from "@aura3d/engine/procedural";
 *
 * const elevation = createColorMap("cooltowarm", { min: -1, max: 1 });
 * const terrain = heightfieldGeometry({
 *   size: 20, segments: 64,
 *   heightAt: (x, z) => Math.sin(x * 0.5) * Math.cos(z * 0.5),
 *   colorAt: (_x, _z, height) => elevation.color(height)
 * });
 * // A white material lets the vertex colours show unchanged.
 * scene().add(geometry.custom(terrain, { name: "terrain", material: material.pbr({ color: "#ffffff", roughness: 0.95 }) }));
 */
export function createColorMap(map: ColorMapName | readonly ColorMapStop[] = "rainbow", options: ColorMapOptions = {}): ColorMap {
  const stops = typeof map === "string" ? MAPS[map] : map;
  if (!stops) throw new RangeError(`procedural: unknown colour map '${String(map)}' (use rainbow, cooltowarm, blackbody, grayscale or your own stops)`);
  if (stops.length < 2) throw new RangeError("procedural: a colour map needs at least two stops");
  for (let i = 0; i < stops.length; i += 1) {
    const [position, hex] = stops[i]!;
    if (!Number.isFinite(position) || !Number.isInteger(hex) || hex < 0 || hex > 0xffffff) throw new RangeError("procedural: colour map stops are [position, 0xRRGGBB]");
    if (i > 0 && position <= stops[i - 1]![0]) throw new RangeError("procedural: colour map stop positions must increase");
  }
  if (stops[0]![0] !== 0 || stops[stops.length - 1]![0] !== 1) throw new RangeError("procedural: colour map stops must start at 0 and end at 1");
  const steps = options.steps ?? 32, min = options.min ?? 0, max = options.max ?? 1;
  if (!Number.isInteger(steps) || steps < 1 || steps > 65_536) throw new RangeError("procedural: colour map steps must be an integer from 1 to 65536");
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) throw new RangeError("procedural: colour map needs finite min < max");

  const stopColorSpace = options.stopColorSpace ?? "srgb";
  if (stopColorSpace !== "srgb" && stopColorSpace !== "linear") throw new RangeError("procedural: colour map stopColorSpace must be srgb or linear");
  // Channel values in [0, 1], interpolated between the stops and kept unrounded.
  const table = new Float64Array((steps + 1) * 3);
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    let k = 1;
    while (k < stops.length - 1 && stops[k]![0] < t) k += 1;
    const [p0, c0] = stops[k - 1]!, [p1, c1] = stops[k]!;
    const f = Math.min(1, Math.max(0, (t - p0) / (p1 - p0)));
    for (let channel = 0; channel < 3; channel += 1) {
      const shift = 16 - channel * 8;
      const a = (c0 >> shift) & 255, b = (c1 >> shift) & 255;
      table[i * 3 + channel] = (a + (b - a) * f) / 255;
    }
  }
  const entry = (value: number): number => {
    if (Number.isNaN(value)) throw new RangeError("procedural: colour map value must be a number");
    const alpha = Math.min(1, Math.max(0, (value - min) / (max - min)));
    return Math.round(alpha * steps) * 3;
  };
  const rgb = (value: number): readonly [number, number, number] => {
    const i = entry(value);
    return [Math.round(table[i]! * 255), Math.round(table[i + 1]! * 255), Math.round(table[i + 2]! * 255)];
  };
  const toLinear = stopColorSpace === "linear" ? (c: number): number => c : srgbToLinear;
  return {
    steps, min, max, rgb,
    color(value) {
      const i = entry(value);
      return [toLinear(table[i]!), toLinear(table[i + 1]!), toLinear(table[i + 2]!), 1];
    },
    css(value) {
      return `#${rgb(value).map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    },
    colors(values) {
      const out = new Float32Array(values.length * 4);
      for (let i = 0; i < values.length; i += 1) {
        const k = entry(values[i]!);
        out[i * 4] = toLinear(table[k]!); out[i * 4 + 1] = toLinear(table[k + 1]!); out[i * 4 + 2] = toLinear(table[k + 2]!); out[i * 4 + 3] = 1;
      }
      return out;
    },
    toPixels(width = steps + 1) {
      if (!Number.isInteger(width) || width < 1 || width > 16_384) throw new RangeError("procedural: colour map strip width must be an integer from 1 to 16384");
      const pixels = new Uint8Array(width * 4);
      for (let x = 0; x < width; x += 1) {
        const i = Math.round((width === 1 ? 0 : x / (width - 1)) * steps) * 3;
        pixels[x * 4] = Math.round(table[i]! * 255); pixels[x * 4 + 1] = Math.round(table[i + 1]! * 255); pixels[x * 4 + 2] = Math.round(table[i + 2]! * 255); pixels[x * 4 + 3] = 255;
      }
      return pixels;
    }
  };
}

/**
 * HSV to RGB (three's `ColorConverter.setHSV`): hue as a fraction of a turn (it wraps), saturation and
 * value in [0, 1] (clamped). Returns `[r, g, b]` in [0, 1], in the same colour encoding as the input value.
 *
 * @example
 * import { hsvToRgb } from "@aura3d/engine/procedural";
 *
 * const orange = hsvToRgb(1 / 12, 1, 1); // [1, 0.5, 0]
 */
export function hsvToRgb(h: number, s: number, v: number): readonly [number, number, number] {
  if (![h, s, v].every(Number.isFinite)) throw new RangeError("procedural: hsvToRgb needs finite numbers");
  const hue = ((h % 1) + 1) % 1, saturation = Math.min(1, Math.max(0, s)), value = Math.min(1, Math.max(0, v));
  const sector = hue * 6, i = Math.floor(sector) % 6, f = sector - Math.floor(sector);
  const p = value * (1 - saturation), q = value * (1 - f * saturation), t = value * (1 - (1 - f) * saturation);
  switch (i) {
    case 0: return [value, t, p];
    case 1: return [q, value, p];
    case 2: return [p, value, t];
    case 3: return [p, q, value];
    case 4: return [t, p, value];
    default: return [value, p, q];
  }
}

/**
 * RGB to HSV (three's `ColorConverter.getHSV`): returns `{ h, s, v }`, hue as a fraction of a turn in
 * [0, 1). A grey has hue 0 and saturation 0.
 *
 * @example
 * import { rgbToHsv } from "@aura3d/engine/procedural";
 *
 * const { h, s, v } = rgbToHsv(1, 0.5, 0); // h = 1/12, s = 1, v = 1
 */
export function rgbToHsv(r: number, g: number, b: number): { readonly h: number; readonly s: number; readonly v: number } {
  if (![r, g, b].every(Number.isFinite)) throw new RangeError("procedural: rgbToHsv needs finite numbers");
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  if (delta === 0) return { h: 0, s: 0, v: max };
  const h = max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { h: h / 6, s: max === 0 ? 0 : delta / max, v: max };
}
