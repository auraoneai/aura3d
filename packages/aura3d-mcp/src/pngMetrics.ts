// Pure-Node zero-dependency PNG decoder/encoder, perceptual pixel metrics, Three Lights critic, and PNG comparator.
import { deflateSync, inflateSync } from "node:zlib";

export interface RgbImage {
  readonly width: number;
  readonly height: number;
  /** Tightly packed 8-bit RGB triples, length = width * height * 3. */
  readonly rgb: Uint8Array;
}

export interface PngMetrics {
  readonly width: number;
  readonly height: number;
  /** Rec.709 mean luminance normalized to [0, 1]. */
  readonly meanLuminance: number;
  readonly p5Luminance: number;
  readonly p50Luminance: number;
  readonly p95Luminance: number;
  readonly p99Luminance: number;
  /** Percentage (0..100) of pixels with normalized luminance > 0.96. */
  readonly clippedWhitePct: number;
  /** Percentage (0..100) of pixels with normalized luminance < 0.04. */
  readonly crushedBlackPct: number;
  /** p95Luminance - p5Luminance in [0, 1]. */
  readonly dynamicRange: number;
  /** Mean HSV saturation in [0, 1] over non-near-black pixels. */
  readonly meanSaturation: number;
}

export type ThreeLightsRigName = "afternoon-sun" | "backlight" | "dusk";

export type MaterialCriticCode =
  | "BLOWOUT_WHITE_GLARE"
  | "BACKLIGHT_CLEARCOAT_CLIP"
  | "CRUSHED_DARK_SCENE"
  | "DUSK_BLACKOUT"
  | "FLAT_LOW_CONTRAST";

export interface MaterialCriticIssue {
  readonly severity: "error" | "warning" | "info";
  readonly code: MaterialCriticCode;
  readonly rig: ThreeLightsRigName;
  readonly message: string;
  readonly fix: string;
}

export interface PngDiffMetrics {
  readonly width: number;
  readonly height: number;
  readonly dimensionMismatch: boolean;
  /** Root-mean-square per-channel error in [0, 1]. */
  readonly rmse: number;
  /** Mean absolute per-channel error in [0, 1]. */
  readonly mae: number;
  /** Percentage (0..100) of pixels whose max normalized channel delta exceeds `threshold`. */
  readonly changedPixelsPct: number;
  /** meanLuminance(current) - meanLuminance(baseline). */
  readonly luminanceDelta: number;
  /** clippedWhitePct(current) - clippedWhitePct(baseline). */
  readonly clippedWhiteDeltaPct: number;
  /** crushedBlackPct(current) - crushedBlackPct(baseline). */
  readonly crushedBlackDeltaPct: number;
  readonly clippingRegression: boolean;
  readonly baseline: PngMetrics;
  readonly current: PngMetrics;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const CHANNELS_BY_COLOR_TYPE: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const round = (value: number, digits = 4): number => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

/** Decode an 8-bit non-interlaced PNG (gray, gray+alpha, RGB, RGBA, or indexed palette) into packed RGB. */
export function decodePng(buf: Buffer): RgbImage {
  if (buf.length < 33 || !PNG_SIGNATURE.every((byte, i) => buf[i] === byte)) {
    throw new Error("Invalid PNG signature");
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];
  let palette: Buffer | null = null;

  while (pos + 8 <= buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    if (pos + 12 + length > buf.length) throw new Error(`Truncated PNG chunk: ${type}`);
    const data = buf.subarray(pos + 8, pos + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      interlace = data[12]!;
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + length;
  }

  if (!width || !height) throw new Error("PNG missing IHDR dimensions");
  if (bitDepth !== 8 || interlace !== 0 || !(colorType in CHANNELS_BY_COLOR_TYPE)) {
    throw new Error(`Unsupported PNG format (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace})`);
  }
  if (colorType === 3 && !palette) throw new Error("Indexed PNG missing PLTE chunk");

  const channels = CHANNELS_BY_COLOR_TYPE[colorType]!;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idatChunks));
  if (raw.length < (stride + 1) * height) throw new Error("Truncated inflated PNG scanlines");

  const unfiltered = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? unfiltered[dstRow + x - channels]! : 0;
      const b = y > 0 ? unfiltered[dstRow - stride + x]! : 0;
      const c = x >= channels && y > 0 ? unfiltered[dstRow - stride + x - channels]! : 0;
      let val = raw[srcRow + x]!;
      if (filter === 1) {
        val += a;
      } else if (filter === 2) {
        val += b;
      } else if (filter === 3) {
        val += (a + b) >> 1;
      } else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        val += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) {
        throw new Error(`Unsupported PNG filter type ${filter}`);
      }
      unfiltered[dstRow + x] = val & 0xff;
    }
  }

  const pixelCount = width * height;
  const rgb = new Uint8Array(pixelCount * 3);
  for (let i = 0; i < pixelCount; i++) {
    let r: number;
    let g: number;
    let b: number;
    let alpha = 255;
    if (colorType === 2) {
      r = unfiltered[i * 3]!;
      g = unfiltered[i * 3 + 1]!;
      b = unfiltered[i * 3 + 2]!;
    } else if (colorType === 6) {
      r = unfiltered[i * 4]!;
      g = unfiltered[i * 4 + 1]!;
      b = unfiltered[i * 4 + 2]!;
      alpha = unfiltered[i * 4 + 3]!;
    } else if (colorType === 0) {
      r = g = b = unfiltered[i]!;
    } else if (colorType === 4) {
      r = g = b = unfiltered[i * 2]!;
      alpha = unfiltered[i * 2 + 1]!;
    } else {
      const idx = unfiltered[i]! * 3;
      r = palette![idx] ?? 0;
      g = palette![idx + 1] ?? 0;
      b = palette![idx + 2] ?? 0;
    }
    const factor = alpha / 255;
    rgb[i * 3] = Math.round(r * factor);
    rgb[i * 3 + 1] = Math.round(g * factor);
    rgb[i * 3 + 2] = Math.round(b * factor);
  }

  return { width, height, rgb };
}

let crcTable: Uint32Array | undefined;
function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length, 0);
  header.write(type, 4, 4, "latin1");
  const crcPayload = Buffer.concat([header.subarray(4), data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcPayload), 0);
  return Buffer.concat([header, data, crcBuf]);
}

/** Encode an 8-bit RGB image to a valid PNG buffer (pure Node, used by tests and diagnostics). */
export function encodeRgbPng(image: RgbImage): Buffer {
  const { width, height, rgb } = image;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3;
  const scanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    scanlines[y * (stride + 1)] = 0; // filter None
    scanlines.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const compressed = deflateSync(scanlines);
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function toRgbImage(input: Buffer | RgbImage): RgbImage {
  return Buffer.isBuffer(input) ? decodePng(input) : input;
}

/** Compute perceptual luminance, percentiles, clipping, dynamic range, and saturation metrics for a PNG. */
export function analyzePngMetrics(input: Buffer | RgbImage): PngMetrics {
  const { width, height, rgb } = toRgbImage(input);
  const pixelCount = width * height;
  if (pixelCount === 0) {
    return {
      width,
      height,
      meanLuminance: 0,
      p5Luminance: 0,
      p50Luminance: 0,
      p95Luminance: 0,
      p99Luminance: 0,
      clippedWhitePct: 0,
      crushedBlackPct: 0,
      dynamicRange: 0,
      meanSaturation: 0
    };
  }

  // 1024-bin histogram gives <0.001 precision for luminance percentiles without sorting millions of floats.
  const BINS = 1024;
  const hist = new Uint32Array(BINS);
  let lumSum = 0;
  let clippedCount = 0;
  let crushedCount = 0;
  let satSum = 0;
  let satEligible = 0;

  for (let i = 0; i < pixelCount; i++) {
    const r = rgb[i * 3]! / 255;
    const g = rgb[i * 3 + 1]! / 255;
    const b = rgb[i * 3 + 2]! / 255;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumSum += luma;
    if (luma > 0.96) clippedCount++;
    if (luma < 0.04) crushedCount++;

    const bin = Math.min(BINS - 1, Math.max(0, Math.floor(luma * (BINS - 1))));
    hist[bin]!++;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC > 0.05) {
      satSum += (maxC - minC) / maxC;
      satEligible++;
    }
  }

  const percentile = (p: number): number => {
    const target = pixelCount * p;
    let acc = 0;
    for (let bin = 0; bin < BINS; bin++) {
      acc += hist[bin]!;
      if (acc >= target) return bin / (BINS - 1);
    }
    return 1;
  };

  const p5 = percentile(0.05);
  const p50 = percentile(0.5);
  const p95 = percentile(0.95);
  const p99 = percentile(0.99);

  return {
    width,
    height,
    meanLuminance: round(lumSum / pixelCount, 4),
    p5Luminance: round(p5, 4),
    p50Luminance: round(p50, 4),
    p95Luminance: round(p95, 4),
    p99Luminance: round(p99, 4),
    clippedWhitePct: round((clippedCount / pixelCount) * 100, 2),
    crushedBlackPct: round((crushedCount / pixelCount) * 100, 2),
    dynamicRange: round(Math.max(0, p95 - p5), 4),
    meanSaturation: round(satEligible > 0 ? satSum / satEligible : 0, 4)
  };
}

/** Evaluate Three Lights Check critic flags with concrete parameter fixes for a lighting rig. */
export function evaluateRigCritic(rig: ThreeLightsRigName, metrics: PngMetrics): MaterialCriticIssue[] {
  const issues: MaterialCriticIssue[] = [];

  if (metrics.clippedWhitePct > 8 || (metrics.p99Luminance > 0.985 && metrics.p95Luminance > 0.9)) {
    issues.push({
      severity: metrics.clippedWhitePct > 18 ? "error" : "warning",
      code: "BLOWOUT_WHITE_GLARE",
      rig,
      message: `${rig} shows ${metrics.clippedWhitePct}% clipped white pixels (p95=${metrics.p95Luminance}, p99=${metrics.p99Luminance}).`,
      fix: "Lower output.exposure to 0.95-1.10, cap material.envMapIntensity <= 1.25, and keep bloom threshold >= 1.15 with antiBlowout: true."
    });
  }

  if (rig === "backlight" && (metrics.clippedWhitePct > 5 || (metrics.p99Luminance > 0.97 && metrics.p95Luminance > 0.78))) {
    issues.push({
      severity: metrics.clippedWhitePct > 12 ? "error" : "warning",
      code: "BACKLIGHT_CLEARCOAT_CLIP",
      rig,
      message: `Backlight rim clipping detected (${metrics.clippedWhitePct}% clipped, p99=${metrics.p99Luminance}) — grazing Fresnel / clearcoat lobe is blowing out.`,
      fix: "Raise clearcoatRoughness (e.g. 0.02 -> 0.08-0.14), reduce clearcoat (1.0 -> 0.65-0.85) or envMapIntensity (<= 1.15), or lower rear rim intensity."
    });
  }

  if (rig === "dusk" && (metrics.meanLuminance < 0.045 || metrics.p95Luminance < 0.12 || metrics.crushedBlackPct > 72)) {
    issues.push({
      severity: metrics.meanLuminance < 0.025 ? "error" : "warning",
      code: "DUSK_BLACKOUT",
      rig,
      message: `Dusk rig is near-blackout (mean=${metrics.meanLuminance}, p95=${metrics.p95Luminance}, crushedBlack=${metrics.crushedBlackPct}%).`,
      fix: "Raise dusk hemisphere sky fill intensity (>= 0.45), keep envMapIntensity >= 0.75, or add subtle emissive/albedo lift so dark materials hold silhouette."
    });
  } else if (metrics.crushedBlackPct > 65 || (metrics.p95Luminance < 0.15 && metrics.meanLuminance < 0.07)) {
    issues.push({
      severity: metrics.meanLuminance < 0.03 ? "error" : "warning",
      code: "CRUSHED_DARK_SCENE",
      rig,
      message: `${rig} has crushed shadows (${metrics.crushedBlackPct}% crushed blacks, mean=${metrics.meanLuminance}, p95=${metrics.p95Luminance}).`,
      fix: "Increase output.exposure (>= 0.95), add a hemisphere bounce light (intensity 0.35-0.55), or raise base albedo / envMapIntensity."
    });
  }

  if (metrics.dynamicRange < 0.16 && metrics.meanLuminance >= 0.05) {
    issues.push({
      severity: "warning",
      code: "FLAT_LOW_CONTRAST",
      rig,
      message: `${rig} reads flat with compressed dynamic range (p95-p5=${metrics.dynamicRange}, mean=${metrics.meanLuminance}).`,
      fix: "Increase key-to-fill light ratio (3:1 or higher), widen specular/roughness contrast, or add directional rim separation."
    });
  }

  return issues;
}

/** Pixel-level comparison between a baseline PNG and a current PNG. */
export function comparePngBuffers(baselineInput: Buffer | RgbImage, currentInput: Buffer | RgbImage, threshold = 0.03): PngDiffMetrics {
  const a = toRgbImage(baselineInput);
  const b = toRgbImage(currentInput);
  const metricsA = analyzePngMetrics(a);
  const metricsB = analyzePngMetrics(b);
  const dimensionMismatch = a.width !== b.width || a.height !== b.height;

  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  const pixelCount = width * height;

  if (pixelCount === 0) {
    return {
      width,
      height,
      dimensionMismatch,
      rmse: dimensionMismatch ? 1 : 0,
      mae: dimensionMismatch ? 1 : 0,
      changedPixelsPct: dimensionMismatch ? 100 : 0,
      luminanceDelta: round(metricsB.meanLuminance - metricsA.meanLuminance, 4),
      clippedWhiteDeltaPct: round(metricsB.clippedWhitePct - metricsA.clippedWhitePct, 2),
      crushedBlackDeltaPct: round(metricsB.crushedBlackPct - metricsA.crushedBlackPct, 2),
      clippingRegression: false,
      baseline: metricsA,
      current: metricsB
    };
  }

  let sqSum = 0;
  let absSum = 0;
  let changedPixels = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ia = (y * a.width + x) * 3;
      const ib = (y * b.width + x) * 3;
      const dr = Math.abs(b.rgb[ib]! - a.rgb[ia]!) / 255;
      const dg = Math.abs(b.rgb[ib + 1]! - a.rgb[ia + 1]!) / 255;
      const db = Math.abs(b.rgb[ib + 2]! - a.rgb[ia + 2]!) / 255;
      sqSum += dr * dr + dg * dg + db * db;
      absSum += dr + dg + db;
      if (Math.max(dr, dg, db) > threshold) changedPixels++;
    }
  }

  const rmse = Math.sqrt(sqSum / (pixelCount * 3));
  const mae = absSum / (pixelCount * 3);
  const changedPixelsPct = (changedPixels / pixelCount) * 100;
  const luminanceDelta = metricsB.meanLuminance - metricsA.meanLuminance;
  const clippedWhiteDeltaPct = metricsB.clippedWhitePct - metricsA.clippedWhitePct;
  const crushedBlackDeltaPct = metricsB.crushedBlackPct - metricsA.crushedBlackPct;
  const clippingRegression = clippedWhiteDeltaPct > 2.5 || crushedBlackDeltaPct > 8;

  return {
    width,
    height,
    dimensionMismatch,
    rmse: round(rmse, 4),
    mae: round(mae, 4),
    changedPixelsPct: round(changedPixelsPct, 2),
    luminanceDelta: round(luminanceDelta, 4),
    clippedWhiteDeltaPct: round(clippedWhiteDeltaPct, 2),
    crushedBlackDeltaPct: round(crushedBlackDeltaPct, 2),
    clippingRegression,
    baseline: metricsA,
    current: metricsB
  };
}
