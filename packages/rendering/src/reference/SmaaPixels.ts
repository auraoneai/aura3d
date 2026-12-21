/**
 * CPU reference of the three-pass `smaa` antialiaser (`post/shaders/smaa.glsl.ts` / `smaa.wgsl.ts`).
 *
 * The readback post chain (`execution: "cpu-deterministic"`, devices without a native LDR present) and the public
 * `EffectComposer` run this kernel; the WebGL2 legacy chain (`webgl2/LegacyPost.ts`), the WebGL2 v2 graph (S11) and the
 * WebGPU device run the GPU passes. Every step mirrors the shader on an RGBA8 buffer whose row 0 is the bottom row
 * (the `readPixels` convention, so "down" is `y - 1`): edges and weights are quantized to bytes exactly as the GPU's
 * `rgba8` intermediates quantize them, and samples outside the frame clamp to the edge like the GPU's clamp sampler.
 */

export type SmaaEdgeMode = "color" | "luma" | "alpha";

export interface SmaaOptions {
  /** Edge detection input: per-channel colour difference (default), luma, or alpha only. */
  readonly edgeMode?: SmaaEdgeMode;
  /** `effects.antiAlias({ intensity })`: scales every blend weight, 0..1 (default 1 = full filter). */
  readonly intensity?: number;
}

export interface SmaaResult {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  /** Pixels that received any blend weight (255) — the CPU twin of a non-zero weights texel. */
  readonly edgeMask: Uint8Array;
}

const MAX_EDGE_RUN = 32;
const quantize = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 255) / 255;
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const toLinear = (c: number): number => (c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toDisplay = (c: number): number => {
  const v = Math.max(c, 0);
  return v < 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
};

export function validateSmaaOptions(options: SmaaOptions | undefined): SmaaEdgeMode {
  const mode = options?.edgeMode ?? "color";
  if (mode !== "color" && mode !== "luma" && mode !== "alpha") {
    throw new RangeError(`SMAA edgeMode must be "color", "luma" or "alpha", got ${String(mode)}.`);
  }
  return mode;
}

/** Shader `smaaEdgeMode` uniform for a mode (`u_edgeMode`): 0 colour, 1 luma, 2 alpha. */
export function smaaEdgeModeIndex(mode: SmaaEdgeMode | undefined): 0 | 1 | 2 {
  return mode === "alpha" ? 2 : mode === "luma" ? 1 : 0;
}

export function smaaPixels(pixels: Uint8Array, width: number, height: number, options: SmaaOptions = {}): SmaaResult {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || pixels.length !== width * height * 4) {
    throw new RangeError("SMAA requires an RGBA8 buffer of width * height * 4 bytes.");
  }
  const edgeMode = validateSmaaOptions(options);
  const strength = antiAliasStrength(options.intensity);
  const at = (x: number, y: number): number => (Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4;
  const channel = (index: number, c: number): number => pixels[index + c]! / 255;
  const difference = (a: number, b: number): number => {
    if (edgeMode === "alpha") return Math.abs(channel(a, 3) - channel(b, 3));
    if (edgeMode === "luma") {
      const aa = channel(a, 3), ba = channel(b, 3);
      return Math.abs((channel(a, 0) * aa - channel(b, 0) * ba) * 0.2126 + (channel(a, 1) * aa - channel(b, 1) * ba) * 0.7152
        + (channel(a, 2) * aa - channel(b, 2) * ba) * 0.0722);
    }
    let max = 0;
    for (let c = 0; c < 4; c += 1) max = Math.max(max, Math.abs(channel(a, c) - channel(b, c)));
    return max;
  };

  // Pass 1 — edges: r = left edge strength, g = lower edge strength (rgba8-quantized).
  const edgeLeft = new Float32Array(width * height);
  const edgeDown = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const center = at(x, y);
      const left = difference(center, at(x - 1, y));
      const right = difference(center, at(x + 1, y));
      const down = difference(center, at(x, y - 1));
      const up = difference(center, at(x, y + 1));
      const localMax = Math.max(left, right, down, up);
      const i = y * width + x;
      edgeLeft[i] = quantize(smoothstep(0.04, 0.1, left) * (left >= localMax * 0.35 ? 1 : 0));
      edgeDown[i] = quantize(smoothstep(0.04, 0.1, down) * (down >= localMax * 0.35 ? 1 : 0));
    }
  }
  const edge = (x: number, y: number, vertical: boolean): number => {
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    return vertical ? edgeLeft[y * width + x]! : edgeDown[y * width + x]!;
  };
  // Tangent (along the run) and the step toward the neighbour across the edge, in pixels.
  const crossing = (ex: number, ey: number, nx: number, ny: number, vertical: boolean): number => {
    const own = edge(ex, ey, !vertical);
    const other = edge(ex + nx, ey + ny, !vertical);
    if (own > 0 && other <= 0) return edge(ex - nx, ey - ny, !vertical) > 0 ? 0 : 1;
    if (other > 0 && own <= 0) return edge(ex + 2 * nx, ey + 2 * ny, !vertical) > 0 ? 0 : 2;
    return 0;
  };
  const edgeWeights = (x: number, y: number, vertical: boolean): [number, number] => {
    const strength = edge(x, y, vertical);
    if (strength <= 0) return [0, 0];
    const tx = vertical ? 0 : 1, ty = vertical ? 1 : 0;
    const nx = vertical ? -1 : 0, ny = vertical ? 0 : -1;
    let negative = 0, positive = 0;
    for (let i = 1; i <= MAX_EDGE_RUN; i += 1) { if (edge(x - tx * i, y - ty * i, vertical) <= 0) break; negative = i; }
    for (let i = 1; i <= MAX_EDGE_RUN; i += 1) { if (edge(x + tx * i, y + ty * i, vertical) <= 0) break; positive = i; }
    if (negative === MAX_EDGE_RUN && positive === MAX_EDGE_RUN) return [0, 0];
    // The GPU area lookup stores this fraction quantized to a byte for runs up to 8.
    const fraction = (2 * Math.min(negative, positive) + 1) / (negative + positive + 1);
    const area = Math.max(negative, positive) > 8 ? fraction : Math.round(fraction * 255) / 255;
    const response = strength; // identity search lookup over the byte-quantized strength
    const negativeEnd = negative < MAX_EDGE_RUN ? crossing(x - tx * negative, y - ty * negative, nx, ny, vertical) : 0;
    const positiveEnd = positive < MAX_EDGE_RUN ? crossing(x + tx * (positive + 1), y + ty * (positive + 1), nx, ny, vertical) : 0;
    let wx = 0, wy = 0;
    if (negative === positive) {
      const corner = 0.125 / (negative + positive + 1);
      wx = corner * ((negativeEnd === 1 ? 1 : 0) + (positiveEnd === 1 ? 1 : 0));
      wy = corner * ((negativeEnd === 2 ? 1 : 0) + (positiveEnd === 2 ? 1 : 0));
    } else {
      const nearEnd = negative < positive ? negativeEnd : positiveEnd;
      const coverage = 0.5 * (1 - area);
      if (nearEnd === 1) wx = coverage;
      else if (nearEnd === 2) wy = coverage;
    }
    return [wx * response, wy * response];
  };

  // Pass 2 — weights: r/g what this pixel takes from its left/lower neighbour, b/a what those take from it.
  const weights = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [lx, ly] = edgeWeights(x, y, true);
      const [dx, dy] = edgeWeights(x, y, false);
      const o = (y * width + x) * 4;
      weights[o] = quantize(lx); weights[o + 1] = quantize(dx); weights[o + 2] = quantize(ly); weights[o + 3] = quantize(dy);
    }
  }

  // Pass 3 — neighbourhood blend in linear light with associated alpha.
  const output = new Uint8Array(pixels);
  const edgeMask = new Uint8Array(width * height);
  const accumulate = (sum: number[], index: number, weight: number): void => {
    const a = channel(index, 3);
    sum[0]! += toLinear(channel(index, 0)) * a * weight;
    sum[1]! += toLinear(channel(index, 1)) * a * weight;
    sum[2]! += toLinear(channel(index, 2)) * a * weight;
    sum[3]! += a * weight;
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const left = weights[o]!;
      const down = weights[o + 1]!;
      const right = x + 1 < width ? weights[(y * width + x + 1) * 4 + 2]! : 0;
      const up = y + 1 < height ? weights[((y + 1) * width + x) * 4 + 3]! : 0;
      const sum = (left + right + down + up) * strength;
      if (sum <= 0) continue;
      edgeMask[y * width + x] = 255;
      const scale = strength / Math.max(sum, 1);
      const total = Math.min(sum, 1);
      const acc = [0, 0, 0, 0];
      accumulate(acc, o, 1 - total);
      accumulate(acc, at(x - 1, y), left * scale);
      accumulate(acc, at(x + 1, y), right * scale);
      accumulate(acc, at(x, y - 1), down * scale);
      accumulate(acc, at(x, y + 1), up * scale);
      if (acc[3]! <= 1e-8) { output[o] = 0; output[o + 1] = 0; output[o + 2] = 0; output[o + 3] = 0; continue; }
      for (let c = 0; c < 3; c += 1) output[o + c] = Math.round(Math.min(1, toDisplay(acc[c]! / acc[3]!)) * 255);
      output[o + 3] = Math.round(Math.min(1, acc[3]!) * 255);
    }
  }
  return { width, height, pixels: output, edgeMask };
}

/**
 * `effects.antiAlias({ intensity })` as a post-AA strength in [0, 1]: FXAA and SMAA scale their per-pixel blend by
 * it. Omitted or non-finite reads as 1, the full filter.
 */
export function antiAliasStrength(intensity: unknown): number {
  return typeof intensity === "number" && Number.isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 1;
}
