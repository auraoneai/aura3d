/**
 * Aura3D 6.4.1 (WP-20) — `@aura3d/mcp` `compare_takes` Multi-Take Director Comparison Tool.
 *
 * Builds a structured side-by-side comparison manifest, frame-time telemetry delta report,
 * perceptual luminance & pixel diff summary (`RMSE`, `MAE`, `% changed pixels`, clipping regression),
 * and stitched side-by-side contact sheet PNG across named cinema takes.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  analyzePngMetrics,
  comparePngBuffers,
  decodePng,
  encodeRgbPng,
  type PngMetrics,
  type RgbImage
} from "./pngMetrics.js";

export interface CompareTakeObjectInput {
  readonly name: string;
  readonly pngPath?: string;
  readonly pngBuffer?: Buffer;
  readonly frameTimeMs?: number;
  readonly drawCalls?: number;
  readonly triangles?: number;
  readonly lightingOverride?: string;
  readonly weatherOverride?: string;
  readonly durationSeconds?: number;
}

export type CompareTakeInputSpec = string | CompareTakeObjectInput;

export interface CompareTakesOptions {
  readonly url?: string;
  readonly takes: readonly CompareTakeInputSpec[];
  readonly frameTimes?: readonly number[];
  readonly captureClips?: boolean;
  readonly outContactSheetPath?: string;
  readonly projectDir?: string;
}

export interface TakeTelemetryEntry {
  readonly name: string;
  readonly frameTimeMs: number | null;
  readonly fpsEstimate: number | null;
  readonly drawCalls: number | null;
  readonly triangles: number | null;
  readonly lightingOverride?: string;
  readonly weatherOverride?: string;
  readonly durationSeconds?: number;
  readonly metrics: PngMetrics | null;
  readonly pngPath?: string;
}

export interface TakePairDiff {
  readonly baselineTake: string;
  readonly comparedTake: string;
  readonly frameTimeDeltaMs: number | null;
  readonly frameTimeDeltaPct: number | null;
  readonly luminanceDelta: number | null;
  readonly rmse: number | null;
  readonly mae: number | null;
  readonly changedPixelsPct: number | null;
  readonly clippingRegression: boolean;
}

export interface CompareTakesSummary {
  readonly fastestTake: string | null;
  readonly slowestTake: string | null;
  readonly brightestTake: string | null;
  readonly darkestTake: string | null;
  readonly maxLuminanceSpread: number;
  readonly anyClippingRegression: boolean;
}

export interface ContactSheetSummary {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly pngBytes: number;
  readonly outPath?: string;
}

export interface CompareTakesReport {
  readonly ok: boolean;
  readonly url?: string;
  readonly frameTimes: readonly number[];
  readonly captureClips: boolean;
  readonly takeCount: number;
  readonly baselineTake: string;
  readonly entries: readonly TakeTelemetryEntry[];
  readonly diffs: readonly TakePairDiff[];
  readonly summary: CompareTakesSummary;
  readonly contactSheet?: ContactSheetSummary;
}

function round(v: number, digits = 4): number {
  const s = 10 ** digits;
  return Math.round(v * s) / s;
}

function normalizeTake(raw: CompareTakeInputSpec, index: number): CompareTakeObjectInput {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) throw new RangeError(`takes[${index}] must be a non-empty take name.`);
    return { name: trimmed };
  }
  if (!raw || typeof raw !== "object" || typeof raw.name !== "string" || !raw.name.trim()) {
    throw new RangeError(`takes[${index}] must be a string or an object with a non-empty name.`);
  }
  if (raw.frameTimeMs !== undefined && (!Number.isFinite(raw.frameTimeMs) || raw.frameTimeMs <= 0)) {
    throw new RangeError(`takes[${index}].frameTimeMs must be finite and > 0.`);
  }
  return { ...raw, name: raw.name.trim() };
}

/**
 * Stitch N RGB images horizontally into a side-by-side contact sheet separated by dark divider bars.
 */
export function stitchSideBySideContactSheet(images: readonly RgbImage[], gapPx = 6): RgbImage {
  if (images.length === 0) {
    throw new RangeError("stitchSideBySideContactSheet requires at least 1 image.");
  }
  const gap = Math.max(0, Math.floor(gapPx));
  const totalWidth = images.reduce((acc, img) => acc + img.width, 0) + gap * (images.length - 1);
  const maxHeight = images.reduce((acc, img) => Math.max(acc, img.height), 0);
  const rgb = new Uint8Array(totalWidth * maxHeight * 3);
  // Subtle charcoal backdrop & divider bar.
  for (let i = 0; i < totalWidth * maxHeight; i++) {
    rgb[i * 3] = 16;
    rgb[i * 3 + 1] = 20;
    rgb[i * 3 + 2] = 28;
  }

  let cursorX = 0;
  for (const img of images) {
    for (let y = 0; y < img.height; y++) {
      const srcOff = y * img.width * 3;
      const dstOff = (y * totalWidth + cursorX) * 3;
      rgb.set(img.rgb.subarray(srcOff, srcOff + img.width * 3), dstOff);
    }
    cursorX += img.width + gap;
  }

  return { width: totalWidth, height: maxHeight, rgb };
}

export function handleCompareTakesTool(options: CompareTakesOptions): CompareTakesReport {
  if (!Array.isArray(options.takes) || options.takes.length < 2) {
    throw new RangeError("compare_takes requires at least 2 takes to compare.");
  }

  const baseDir = options.projectDir ? resolve(options.projectDir) : process.cwd();
  const normalized = options.takes.map((item, idx) => normalizeTake(item, idx));
  const seenNames = new Set<string>();
  for (const take of normalized) {
    if (seenNames.has(take.name)) {
      throw new RangeError(`Duplicate take name "${take.name}" in compare_takes.`);
    }
    seenNames.add(take.name);
  }

  const frameTimes = Array.isArray(options.frameTimes)
    ? options.frameTimes.map((t, idx) => {
        const num = Number(t);
        if (!Number.isFinite(num) || num < 0) {
          throw new RangeError(`frameTimes[${idx}] must be a finite number >= 0.`);
        }
        return round(num, 4);
      })
    : [0];

  const entries: TakeTelemetryEntry[] = [];
  const decodedByTake = new Map<string, RgbImage>();
  const orderedImages: RgbImage[] = [];

  for (const take of normalized) {
    let img: RgbImage | null = null;
    let absPngPath: string | undefined;

    if (take.pngBuffer) {
      img = decodePng(take.pngBuffer);
    } else if (take.pngPath) {
      absPngPath = resolve(baseDir, take.pngPath);
      if (!existsSync(absPngPath)) {
        throw new RangeError(`Take "${take.name}" PNG does not exist: ${absPngPath}`);
      }
      img = decodePng(readFileSync(absPngPath));
    }

    if (img) {
      decodedByTake.set(take.name, img);
      orderedImages.push(img);
    }

    const metrics = img ? analyzePngMetrics(img) : null;
    const frameTimeMs = take.frameTimeMs !== undefined ? round(take.frameTimeMs, 3) : null;
    const fpsEstimate = frameTimeMs !== null ? round(1000 / frameTimeMs, 2) : null;

    entries.push({
      name: take.name,
      frameTimeMs,
      fpsEstimate,
      drawCalls: take.drawCalls ?? null,
      triangles: take.triangles ?? null,
      lightingOverride: take.lightingOverride,
      weatherOverride: take.weatherOverride,
      durationSeconds: take.durationSeconds,
      metrics,
      pngPath: absPngPath
    });
  }

  const baseline = entries[0]!;
  const baselineImg = decodedByTake.get(baseline.name) ?? null;
  const diffs: TakePairDiff[] = [];

  for (let i = 1; i < entries.length; i++) {
    const current = entries[i]!;
    const currentImg = decodedByTake.get(current.name) ?? null;

    let frameTimeDeltaMs: number | null = null;
    let frameTimeDeltaPct: number | null = null;
    if (baseline.frameTimeMs !== null && current.frameTimeMs !== null) {
      frameTimeDeltaMs = round(current.frameTimeMs - baseline.frameTimeMs, 3);
      frameTimeDeltaPct = round(((current.frameTimeMs - baseline.frameTimeMs) / baseline.frameTimeMs) * 100, 2);
    }

    if (baselineImg && currentImg) {
      const diff = comparePngBuffers(baselineImg, currentImg);
      diffs.push({
        baselineTake: baseline.name,
        comparedTake: current.name,
        frameTimeDeltaMs,
        frameTimeDeltaPct,
        luminanceDelta: diff.luminanceDelta,
        rmse: diff.rmse,
        mae: diff.mae,
        changedPixelsPct: diff.changedPixelsPct,
        clippingRegression: diff.clippingRegression
      });
    } else {
      diffs.push({
        baselineTake: baseline.name,
        comparedTake: current.name,
        frameTimeDeltaMs,
        frameTimeDeltaPct,
        luminanceDelta: null,
        rmse: null,
        mae: null,
        changedPixelsPct: null,
        clippingRegression: false
      });
    }
  }

  // Compute telemetry & luminance leaderboard summary.
  let fastestTake: string | null = null;
  let slowestTake: string | null = null;
  let minFrameMs = Infinity;
  let maxFrameMs = -Infinity;

  let brightestTake: string | null = null;
  let darkestTake: string | null = null;
  let minLuma = Infinity;
  let maxLuma = -Infinity;

  for (const e of entries) {
    if (e.frameTimeMs !== null) {
      if (e.frameTimeMs < minFrameMs) {
        minFrameMs = e.frameTimeMs;
        fastestTake = e.name;
      }
      if (e.frameTimeMs > maxFrameMs) {
        maxFrameMs = e.frameTimeMs;
        slowestTake = e.name;
      }
    }
    if (e.metrics !== null) {
      if (e.metrics.meanLuminance > maxLuma) {
        maxLuma = e.metrics.meanLuminance;
        brightestTake = e.name;
      }
      if (e.metrics.meanLuminance < minLuma) {
        minLuma = e.metrics.meanLuminance;
        darkestTake = e.name;
      }
    }
  }

  const maxLuminanceSpread = Number.isFinite(maxLuma - minLuma) ? round(Math.max(0, maxLuma - minLuma), 4) : 0;
  const anyClippingRegression = diffs.some((d) => d.clippingRegression);

  let contactSheet: ContactSheetSummary | undefined;
  if (orderedImages.length >= 2) {
    const sheet = stitchSideBySideContactSheet(orderedImages, 6);
    const png = encodeRgbPng(sheet);
    let outPath: string | undefined;
    if (options.outContactSheetPath) {
      outPath = resolve(baseDir, options.outContactSheetPath);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, png);
    }
    contactSheet = {
      width: sheet.width,
      height: sheet.height,
      columns: orderedImages.length,
      pngBytes: png.byteLength,
      outPath
    };
  }

  return {
    ok: true,
    url: options.url,
    frameTimes,
    captureClips: options.captureClips === true,
    takeCount: entries.length,
    baselineTake: baseline.name,
    entries,
    diffs,
    summary: {
      fastestTake,
      slowestTake,
      brightestTake,
      darkestTake,
      maxLuminanceSpread,
      anyClippingRegression
    },
    ...(contactSheet ? { contactSheet } : {})
  };
}
