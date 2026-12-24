/**
 * render-parallel.ts — Shot-boundary parallel broadcast render & lossless FFmpeg concat.
 *
 * Splits an EpisodeDocument strictly along `doc.shots` boundaries (zero mid-shot splits,
 * zero TAA / camera-rail discontinuity, exact contiguous `0..duration` coverage), invokes
 * `render-live.ts` in parallel worker processes (forwarding `--aspect`, `--format`, `--fps`,
 * `--quality`, `--export-plates`, `--alpha`, `--backend`, `--require-real-gpu`,
 * `--allow-swiftshader`), losslessly concatenates `.mp4` and/or `.webm` slices via
 * `ffmpeg -f concat -c copy`, renumbers optional `frames/seq/frame-%04d.png`, and emits
 * a unified merged `plate-manifest.json` (+ `plate-manifest-16x9.json` / `plate-manifest-9x16.json`
 * when `--aspect both`).
 *
 * Usage:
 *   pnpm exec tsx --tsconfig tsconfig.base.json \
 *     packages/create-aura3d/templates/animation-studio/scripts/render-parallel.ts \
 *     --document <doc.json|doc.ts> --out <dir> --workers 4 \
 *     --aspect 16:9|9:16|both --format mp4|webm|both --fps 30 --export-plates
 */

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Aura3DPlateManifest, EpisodeDocument, ShotSpec } from "../src/episode-document.js";
import { resolveFfBinary, writeCaptionsVttSrt } from "./render-core.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TEMPLATE_ROOT = resolve(__dirname, "..");
const MONOREPO_ROOT = resolve(TEMPLATE_ROOT, "../../../..");
const RENDER_LIVE_SCRIPT = resolve(__dirname, "render-live.ts");


interface SliceLabelBoxesFile {
  readonly schema: "aura3d.label-boxes/1.0";
  readonly aspect: "16:9" | "9:16";
  readonly width: number;
  readonly height: number;
  readonly samples: readonly { readonly t: number; readonly boxes: readonly unknown[] }[];
}

/** Merge shard `label-boxes.json` files (absolute sample times) into one sorted file, or null when none exist. */
export function mergeSliceLabelBoxes(paths: readonly string[]): SliceLabelBoxesFile | null {
  const files: SliceLabelBoxesFile[] = [];
  for (const p of paths) {
    if (!existsSync(p)) continue;
    const parsed = JSON.parse(readFileSync(p, "utf8")) as SliceLabelBoxesFile;
    if (parsed && parsed.schema === "aura3d.label-boxes/1.0" && Array.isArray(parsed.samples)) files.push(parsed);
  }
  const first = files[0];
  if (!first) return null;
  const byT = new Map<number, SliceLabelBoxesFile["samples"][number]>();
  for (const f of files) for (const sample of f.samples) if (!byT.has(sample.t)) byT.set(sample.t, sample);
  return {
    schema: "aura3d.label-boxes/1.0",
    aspect: first.aspect,
    width: first.width,
    height: first.height,
    samples: [...byT.values()].sort((a, b) => a.t - b.t)
  };
}

export type ParallelAspectArg = "16:9" | "9:16" | "both";
export type ParallelFormatArg = "webm" | "mp4" | "both";
export type ParallelQualityArg = "preview" | "final";
export type ParallelBackendArg = "auto" | "webgpu" | "webgl2";

export interface ShotSlice {
  readonly index: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
  readonly shotIds: readonly string[];
}

export interface RenderParallelCliConfig {
  readonly documentPath: string;
  readonly outputDir: string;
  readonly workers: number;
  readonly aspect: ParallelAspectArg;
  readonly format?: ParallelFormatArg;
  readonly fps?: number;
  readonly quality: ParallelQualityArg;
  readonly exportPlates: boolean;
  readonly alpha: boolean;
  readonly backend?: ParallelBackendArg;
  readonly requireRealGpu: boolean;
  readonly allowSwiftshader: boolean;
}

/**
 * Partition an episode timeline into `<= workerCount` contiguous slices strictly aligned
 * to `doc.shots` boundaries (zero mid-shot splits, exact `0..duration` coverage).
 *
 * Uses optimal contiguous partition dynamic programming (minimizing the longest worker
 * slice duration) so multi-worker renders finish balanced without ever cutting mid-shot.
 */
export function partitionShotsIntoSlices(
  shots: readonly ShotSpec[],
  duration: number,
  workerCount: number
): readonly ShotSlice[] {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  if (safeDuration <= 0) return [];

  const maxWorkers = Math.max(1, Math.floor(Number.isFinite(workerCount) ? workerCount : 1));

  if (!shots || shots.length === 0) {
    const k = maxWorkers;
    const step = safeDuration / k;
    return Array.from({ length: k }, (_, i) => {
      const startSec = i === 0 ? 0 : +(i * step).toFixed(6);
      const endSec = i === k - 1 ? safeDuration : +((i + 1) * step).toFixed(6);
      return {
        index: i,
        startSec,
        endSec,
        durationSec: +(endSec - startSec).toFixed(6),
        shotIds: []
      };
    });
  }

  const sorted = [...shots].sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
  const n = sorted.length;
  const k = Math.min(maxWorkers, n);

  // Build normalized contiguous shot durations within [0, safeDuration] for balanced DP grouping.
  const shotDurations: number[] = [];
  const prefix: number[] = [0];
  for (let i = 0; i < n; i += 1) {
    const s = sorted[i]!;
    const rawStart = i === 0 ? 0 : Math.max(0, Math.min(safeDuration, s.startTime));
    const rawEnd = i === n - 1 ? safeDuration : Math.max(rawStart, Math.min(safeDuration, s.endTime));
    const d = Math.max(1e-6, rawEnd - rawStart);
    shotDurations.push(d);
    prefix.push(prefix[i]! + d);
  }

  // Optimal contiguous partition into exactly `k` non-empty shot groups (minimizing max group duration).
  const dp: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY));
  const split: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = 1; i <= n; i += 1) {
    dp[1]![i] = prefix[i]!;
    split[1]![i] = 0;
  }

  for (let p = 2; p <= k; p += 1) {
    for (let i = p; i <= n; i += 1) {
      let bestCost = Number.POSITIVE_INFINITY;
      let bestSplit = p - 1;
      for (let j = p - 1; j < i; j += 1) {
        const rightCost = prefix[i]! - prefix[j]!;
        const candidate = Math.max(dp[p - 1]![j]!, rightCost);
        if (candidate < bestCost) {
          bestCost = candidate;
          bestSplit = j;
        }
      }
      dp[p]![i] = bestCost;
      split[p]![i] = bestSplit;
    }
  }

  // Backtrack shot index boundaries `[startIdx, endIdx)`.
  const groups: Array<{ startIdx: number; endIdx: number }> = [];
  let cursor = n;
  for (let p = k; p >= 1; p -= 1) {
    const prev = split[p]![cursor]!;
    groups.push({ startIdx: prev, endIdx: cursor });
    cursor = prev;
  }
  groups.reverse();

  const slices: ShotSlice[] = [];
  let prevEnd = 0;
  for (let idx = 0; idx < groups.length; idx += 1) {
    const g = groups[idx]!;
    const groupShots = sorted.slice(g.startIdx, g.endIdx);
    const startSec = idx === 0 ? 0 : prevEnd;
    const rawEnd =
      idx === groups.length - 1
        ? safeDuration
        : Math.max(startSec, Math.min(safeDuration, groupShots[groupShots.length - 1]!.endTime));
    const endSec = +rawEnd.toFixed(6);
    prevEnd = endSec;
    slices.push({
      index: idx,
      startSec,
      endSec,
      durationSec: +(endSec - startSec).toFixed(6),
      shotIds: groupShots.map((s) => s.shotId)
    });
  }

  return slices;
}

export function parseRenderParallelConfig(
  argv: readonly string[] = process.argv.slice(2),
  env: Record<string, string | undefined> = process.env
): RenderParallelCliConfig {
  let documentPath = env.AURA_DOCUMENT
    ? resolve(env.AURA_DOCUMENT)
    : resolve(TEMPLATE_ROOT, "dist/scene/working.document.json");
  let outputDir = resolve(TEMPLATE_ROOT, env.AURA_OUTPUT_DIR ?? "dist/episodes/scene");
  let workers = Math.max(1, Math.min(8, Math.floor(Number(env.AURA_PARALLEL ?? "4") || 4)));
  let aspect: ParallelAspectArg =
    env.AURA_ASPECT === "9:16" || env.AURA_ASPECT === "both" ? env.AURA_ASPECT : "16:9";
  let format: ParallelFormatArg | undefined =
    env.AURA_FORMAT === "mp4" || env.AURA_FORMAT === "webm" || env.AURA_FORMAT === "both"
      ? env.AURA_FORMAT
      : undefined;
  let fps: number | undefined =
    env.AURA_FPS && Number.isFinite(Number(env.AURA_FPS)) ? Math.round(Number(env.AURA_FPS)) : undefined;
  let quality: ParallelQualityArg =
    env.AURA_LOW_FIDELITY === "1" ? "preview" : env.AURA_QUALITY === "final" ? "final" : "preview";
  let exportPlates = env.AURA_EXPORT_PLATES === "1" || env.AURA_EXPORT_PLATES === "true";
  let alpha = env.AURA_ALPHA === "1" || env.AURA_ALPHA === "true";
  let backend: ParallelBackendArg | undefined =
    env.AURA_BACKEND === "auto" || env.AURA_BACKEND === "webgpu" || env.AURA_BACKEND === "webgl2"
      ? env.AURA_BACKEND
      : undefined;
  let allowSwiftshader = env.AURA_ALLOW_SWIFTSHADER === "1" || env.AURA_ALLOW_SWIFTSHADER === "true";
  let requireRealGpuExplicit: boolean | undefined =
    env.AURA_REQUIRE_REAL_GPU === "1" || env.AURA_REQUIRE_REAL_GPU === "true"
      ? true
      : env.AURA_REQUIRE_REAL_GPU === "0" || env.AURA_REQUIRE_REAL_GPU === "false"
        ? false
        : undefined;

  const readVal = (idx: number, flag: string): string => {
    const v = argv[idx + 1];
    if (!v || v.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    return v;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--document" || arg === "--doc") {
      documentPath = resolve(readVal(i, arg));
      i += 1;
    } else if (arg.startsWith("--document=")) {
      documentPath = resolve(arg.slice("--document=".length));
    } else if (arg === "--out" || arg === "--out-dir") {
      outputDir = resolve(readVal(i, arg));
      i += 1;
    } else if (arg.startsWith("--out-dir=")) {
      outputDir = resolve(arg.slice("--out-dir=".length));
    } else if (arg.startsWith("--out=")) {
      outputDir = resolve(arg.slice("--out=".length));
    } else if (arg === "--workers" || arg === "--parallel") {
      const n = Number(readVal(i, arg));
      if (!Number.isFinite(n) || n < 1) throw new Error(`Invalid ${arg} "${argv[i + 1]}"`);
      workers = Math.max(1, Math.min(8, Math.floor(n)));
      i += 1;
    } else if (arg.startsWith("--workers=")) {
      const n = Number(arg.slice("--workers=".length));
      if (!Number.isFinite(n) || n < 1) throw new Error(`Invalid ${arg}`);
      workers = Math.max(1, Math.min(8, Math.floor(n)));
    } else if (arg.startsWith("--parallel=")) {
      const n = Number(arg.slice("--parallel=".length));
      if (!Number.isFinite(n) || n < 1) throw new Error(`Invalid ${arg}`);
      workers = Math.max(1, Math.min(8, Math.floor(n)));
    } else if (arg === "--aspect") {
      const v = readVal(i, arg);
      if (v !== "16:9" && v !== "9:16" && v !== "both") throw new Error(`Invalid --aspect "${v}"`);
      aspect = v;
      i += 1;
    } else if (arg.startsWith("--aspect=")) {
      const v = arg.slice("--aspect=".length);
      if (v !== "16:9" && v !== "9:16" && v !== "both") throw new Error(`Invalid --aspect "${v}"`);
      aspect = v;
    } else if (arg === "--format") {
      const v = readVal(i, arg);
      if (v !== "webm" && v !== "mp4" && v !== "both") throw new Error(`Invalid --format "${v}"`);
      format = v;
      i += 1;
    } else if (arg.startsWith("--format=")) {
      const v = arg.slice("--format=".length);
      if (v !== "webm" && v !== "mp4" && v !== "both") throw new Error(`Invalid --format "${v}"`);
      format = v;
    } else if (arg === "--fps") {
      const v = Number(readVal(i, arg));
      if (!Number.isFinite(v) || v <= 0) throw new Error(`Invalid --fps "${argv[i + 1]}"`);
      fps = Math.round(v);
      i += 1;
    } else if (arg.startsWith("--fps=")) {
      const v = Number(arg.slice("--fps=".length));
      if (!Number.isFinite(v) || v <= 0) throw new Error(`Invalid --fps "${arg}"`);
      fps = Math.round(v);
    } else if (arg === "--quality") {
      const v = readVal(i, arg);
      if (v !== "preview" && v !== "final") throw new Error(`Invalid --quality "${v}"`);
      quality = v;
      i += 1;
    } else if (arg.startsWith("--quality=")) {
      const v = arg.slice("--quality=".length);
      if (v !== "preview" && v !== "final") throw new Error(`Invalid --quality "${v}"`);
      quality = v;
    } else if (arg === "--export-plates") {
      exportPlates = true;
    } else if (arg === "--alpha") {
      alpha = true;
    } else if (arg === "--backend") {
      const v = readVal(i, arg);
      if (v !== "auto" && v !== "webgpu" && v !== "webgl2") throw new Error(`Invalid --backend "${v}"`);
      backend = v;
      i += 1;
    } else if (arg.startsWith("--backend=")) {
      const v = arg.slice("--backend=".length);
      if (v !== "auto" && v !== "webgpu" && v !== "webgl2") throw new Error(`Invalid --backend "${v}"`);
      backend = v;
    } else if (arg === "--require-real-gpu") {
      requireRealGpuExplicit = true;
    } else if (arg === "--allow-swiftshader") {
      allowSwiftshader = true;
    }
  }

  const requireRealGpu = allowSwiftshader
    ? false
    : requireRealGpuExplicit !== undefined
      ? requireRealGpuExplicit
      : quality === "final";

  return {
    documentPath,
    outputDir,
    workers,
    aspect,
    format,
    fps,
    quality,
    exportPlates,
    alpha,
    backend,
    requireRealGpu,
    allowSwiftshader
  };
}

async function loadDocumentForParallel(docPath: string): Promise<EpisodeDocument> {
  const abs = resolve(docPath);
  if (!existsSync(abs)) {
    throw new Error(`Document not found: ${abs}`);
  }
  const ext = extname(abs).toLowerCase();
  if (ext === ".ts" || ext === ".mts" || ext === ".js" || ext === ".mjs") {
    const mod = (await import(pathToFileURL(abs).href)) as Record<string, unknown>;
    const candidate =
      mod.default ??
      Object.values(mod).find(
        (v) =>
          Boolean(v) &&
          typeof v === "object" &&
          typeof (v as { id?: unknown }).id === "string" &&
          typeof (v as { duration?: unknown }).duration === "number" &&
          Array.isArray((v as { shots?: unknown }).shots)
      );
    if (!candidate) {
      throw new Error(`No EpisodeDocument export found in module: ${abs}`);
    }
    return candidate as EpisodeDocument;
  }
  return JSON.parse(readFileSync(abs, "utf8")) as EpisodeDocument;
}

function escapeConcatPath(filePath: string): string {
  return filePath.replace(/'/g, "'\\''");
}

function concatMediaLossless(inputPaths: readonly string[], outPath: string): void {
  if (inputPaths.length === 0) {
    throw new Error(`concatMediaLossless: no input slices for ${outPath}`);
  }
  if (inputPaths.length === 1) {
    copyFileSync(inputPaths[0]!, outPath);
    return;
  }
  const listPath = `${outPath}.concat.txt`;
  const lines = inputPaths.map((p) => `file '${escapeConcatPath(p)}'`).join("\n") + "\n";
  writeFileSync(listPath, lines, "utf8");
  try {
    const ffmpeg = resolveFfBinary("ffmpeg");
    const args = ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy"];
    if (outPath.endsWith(".mp4")) {
      args.push("-movflags", "+faststart");
    }
    args.push(outPath);
    const res = spawnSync(ffmpeg, args, { encoding: "utf8" });
    if (res.status !== 0) {
      throw new Error(
        `ffmpeg concat failed for ${outPath} (exit=${res.status}): ${(res.stderr || res.stdout || "").trim()}`
      );
    }
  } finally {
    rmSync(listPath, { force: true });
  }
}

interface SliceProcessResult {
  readonly slice: ShotSlice;
  readonly sliceDir: string;
  readonly exitCode: number;
  readonly stderrTail: string;
}

function runSliceWorker(
  slice: ShotSlice,
  sliceDir: string,
  aspect: "16:9" | "9:16",
  effectiveFormat: ParallelFormatArg,
  config: RenderParallelCliConfig
): Promise<SliceProcessResult> {
  mkdirSync(sliceDir, { recursive: true });
  const args = [
    "exec",
    "tsx",
    "--tsconfig",
    "tsconfig.base.json",
    RENDER_LIVE_SCRIPT,
    "--document",
    config.documentPath,
    "--out",
    sliceDir,
    "--aspect",
    aspect,
    "--format",
    effectiveFormat,
    "--quality",
    config.quality,
    "--range",
    `${slice.startSec}-${slice.endSec}`
  ];
  if (config.fps !== undefined) {
    args.push("--fps", String(config.fps));
  }
  if (config.exportPlates) {
    args.push("--export-plates");
  }
  if (config.alpha) {
    args.push("--alpha");
  }
  if (config.backend) {
    args.push("--backend", config.backend);
  }
  if (config.allowSwiftshader) {
    args.push("--allow-swiftshader");
  } else if (config.requireRealGpu) {
    args.push("--require-real-gpu");
  }

  return new Promise<SliceProcessResult>((resolvePromise) => {
    const child = spawn("pnpm", args, {
      cwd: MONOREPO_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env }
    });
    const stderrChunks: string[] = [];
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderrChunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
      if (stderrChunks.length > 40) stderrChunks.shift();
    });
    child.stdout?.on("data", () => {
      // Drain stdout so child process never blocks on full pipe buffer.
    });
    child.on("close", (code) => {
      resolvePromise({
        slice,
        sliceDir,
        exitCode: code ?? 1,
        stderrTail: stderrChunks.join("").slice(-2000)
      });
    });
  });
}

async function renderParallelSingleAspect(params: {
  readonly doc: EpisodeDocument;
  readonly aspect: "16:9" | "9:16";
  readonly outDir: string;
  readonly slices: readonly ShotSlice[];
  readonly config: RenderParallelCliConfig;
}): Promise<Aura3DPlateManifest> {
  const { doc, aspect, outDir, slices, config } = params;
  mkdirSync(outDir, { recursive: true });

  let effectiveFormat: ParallelFormatArg =
    config.format ?? (config.exportPlates || Boolean(doc.editorial) ? "both" : "webm");
  if (config.alpha && effectiveFormat === "mp4") {
    effectiveFormat = "both";
  }
  const wantMp4 = effectiveFormat === "mp4" || effectiveFormat === "both";
  const wantWebm = effectiveFormat === "webm" || effectiveFormat === "both";

  const scratchRoot = resolve(outDir, ".parallel-slices");
  rmSync(scratchRoot, { recursive: true, force: true });
  mkdirSync(scratchRoot, { recursive: true });

  console.log(
    `[render-parallel] aspect=${aspect} duration=${doc.duration}s slices=${slices.length} format=${effectiveFormat}`
  );
  for (const s of slices) {
    console.log(
      `  slice-${s.index}: ${s.startSec.toFixed(2)}s..${s.endSec.toFixed(2)}s (${s.durationSec.toFixed(2)}s) shots=[${s.shotIds.join(", ")}]`
    );
  }

  const t0 = Date.now();
  const results = await Promise.all(
    slices.map((slice) =>
      runSliceWorker(slice, resolve(scratchRoot, `slice-${slice.index}`), aspect, effectiveFormat, config)
    )
  );

  const failed = results.filter((r) => r.exitCode !== 0);
  if (failed.length > 0) {
    const details = failed
      .map((f) => `slice-${f.slice.index} (exit=${f.exitCode}): ${f.stderrTail}`)
      .join("\n---\n");
    throw new Error(`render-parallel failed (${failed.length}/${results.length} slices):\n${details}`);
  }

  console.log(
    `[render-parallel] all ${results.length} slices finished in ${((Date.now() - t0) / 1000).toFixed(1)}s; merging ...`
  );

  // Load each slice's Aura3DPlateManifest for verification & merged metadata.
  const sliceManifests = results.map((r) => {
    const p = resolve(r.sliceDir, "plate-manifest.json");
    if (!existsSync(p)) {
      throw new Error(`Slice ${r.slice.index} did not emit plate-manifest.json at ${p}`);
    }
    return JSON.parse(readFileSync(p, "utf8")) as Aura3DPlateManifest;
  });

  // Merge per-slice 3D label boxes (readcheck input). Sample times are absolute episode seconds,
  // so the merge is a sorted concatenation de-duplicated by timestamp.
  const mergedLabelBoxes = mergeSliceLabelBoxes(
    results.map((r, i) => {
      const rel = sliceManifests[i]?.labelBoxesPath;
      return rel ? resolve(r.sliceDir, rel) : resolve(r.sliceDir, "label-boxes.json");
    })
  );
  if (mergedLabelBoxes) {
    writeFileSync(resolve(outDir, "label-boxes.json"), `${JSON.stringify(mergedLabelBoxes, null, 2)}\n`, "utf8");
  }

  // Concatenate MP4 and/or WebM losslessly via `ffmpeg -f concat -c copy`.
  let mergedMp4Rel = "";
  let mergedWebmRel: string | undefined;
  if (wantMp4) {
    const mp4Inputs = results.map((r) => resolve(r.sliceDir, "episode-3d.mp4"));
    concatMediaLossless(mp4Inputs, resolve(outDir, "episode-3d.mp4"));
    mergedMp4Rel = "./episode-3d.mp4";
  }
  if (wantWebm) {
    const webmInputs = results.map((r) => resolve(r.sliceDir, "episode-3d.webm"));
    concatMediaLossless(webmInputs, resolve(outDir, "episode-3d.webm"));
    mergedWebmRel = "./episode-3d.webm";
  }

  // Merge representative fidelity stills & optional sequential PNG plates.
  const framesDir = resolve(outDir, "frames");
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });

  const firstSliceDir = results[0]!.sliceDir;
  const midSliceDir = results[Math.floor((results.length - 1) * 0.4)]!.sliceDir;
  const lateSliceDir = results[Math.floor((results.length - 1) * 0.7)]!.sliceDir;
  const lastSliceDir = results[results.length - 1]!.sliceDir;

  const copyStill = (srcDir: string, preferred: string, dstName: string): void => {
    const preferredPath = resolve(srcDir, "frames", preferred);
    const fallbackPath = resolve(srcDir, "frames", "first.png");
    const src = existsSync(preferredPath) ? preferredPath : fallbackPath;
    if (existsSync(src)) {
      copyFileSync(src, resolve(framesDir, dstName));
    }
  };
  copyStill(firstSliceDir, "first.png", "first.png");
  copyStill(midSliceDir, "dialogue.png", "dialogue.png");
  copyStill(lateSliceDir, "action.png", "action.png");
  copyStill(lastSliceDir, "final.png", "final.png");

  let mergedSeqFrames = 0;
  if (config.exportPlates) {
    const seqDir = resolve(framesDir, "seq");
    mkdirSync(seqDir, { recursive: true });
    for (const r of results) {
      const sliceSeqDir = resolve(r.sliceDir, "frames", "seq");
      if (!existsSync(sliceSeqDir)) continue;
      const files = readdirSync(sliceSeqDir)
        .filter((f) => f.endsWith(".png"))
        .sort();
      for (const f of files) {
        mergedSeqFrames += 1;
        const dstName = `frame-${String(mergedSeqFrames).padStart(4, "0")}.png`;
        copyFileSync(resolve(sliceSeqDir, f), resolve(seqDir, dstName));
      }
    }
  }

  writeCaptionsVttSrt(doc.dialogue, outDir);

  const firstManifest = sliceManifests[0]!;
  const totalFrames =
    mergedSeqFrames > 0
      ? mergedSeqFrames
      : sliceManifests.reduce((sum, m) => sum + (Number.isFinite(m.frameCount) ? m.frameCount : 0), 0);
  const allRealGpu = sliceManifests.every((m) => m.realGpuVerified === true);
  const minDpr = Math.min(...sliceManifests.map((m) => m.dpr));
  const maxStride = Math.max(...sliceManifests.map((m) => m.frameStride));

  const mergedManifest: Aura3DPlateManifest = {
    schema: "aura3d.plate-manifest/1.1",
    engineVersion: "6.6.1",
    backend: firstManifest.backend,
    glRenderer: firstManifest.glRenderer,
    realGpuVerified: allRealGpu,
    dpr: minDpr,
    frameStride: maxStride,
    aspect,
    ...(firstManifest.alphaMode ? { alphaMode: firstManifest.alphaMode } : {}),
    fps: firstManifest.fps,
    width: firstManifest.width,
    height: firstManifest.height,
    durationSec: Number(doc.duration.toFixed(3)),
    frameCount: totalFrames,
    ...(mergedWebmRel ? { videoWebm: mergedWebmRel } : {}),
    videoMp4: mergedMp4Rel || mergedWebmRel || "./episode-3d.mp4",
    ...(config.exportPlates ? { framePattern: "./frames/seq/frame-%04d.png" } : {}),
    stills: {
      first: "./frames/first.png",
      dialogue: "./frames/dialogue.png",
      action: "./frames/action.png",
      final: "./frames/final.png"
    },
    captionsVtt: "./captions.vtt",
    captionsSrt: "./captions.srt",
    dialogue: (doc.dialogue?.lines ?? []).map((line) => ({
      id: line.lineId,
      speaker: line.speakerId,
      text: line.text,
      startSec: line.startTime,
      endSec: line.endTime,
      ...(line.words ? { words: line.words } : {})
    })),
    shots: doc.shots.map((shot) => ({
      shotId: shot.shotId,
      startSec: shot.startTime,
      endSec: shot.endTime,
      ...(shot.chapterTitle ? { chapterTitle: shot.chapterTitle } : {})
    })),
    audioOwnedBy: doc.audioMaster ? "prism" : "auravoice",
    engineTts: false,
    ...(mergedLabelBoxes ? { labelBoxesPath: "label-boxes.json" } : {})
  };

  writeFileSync(resolve(outDir, "plate-manifest.json"), `${JSON.stringify(mergedManifest, null, 2)}\n`, "utf8");

  // Clean up scratch slice directories after successful merge.
  rmSync(scratchRoot, { recursive: true, force: true });

  console.log(
    `[render-parallel] merged ${aspect} → ${resolve(outDir, "plate-manifest.json")} (${totalFrames} frames, total ${((Date.now() - t0) / 1000).toFixed(1)}s)`
  );
  return mergedManifest;
}

export async function runRenderParallel(config: RenderParallelCliConfig): Promise<readonly Aura3DPlateManifest[]> {
  const doc = await loadDocumentForParallel(config.documentPath);
  const slices = partitionShotsIntoSlices(doc.shots, doc.duration, config.workers);
  if (slices.length === 0) {
    throw new Error(`EpisodeDocument "${doc.id}" has zero renderable duration (${doc.duration}).`);
  }

  mkdirSync(config.outputDir, { recursive: true });
  const targetAspects: readonly ("16:9" | "9:16")[] =
    config.aspect === "both" ? ["16:9", "9:16"] : [config.aspect];

  const manifests: Aura3DPlateManifest[] = [];
  for (const aspect of targetAspects) {
    const ratioTag = aspect === "9:16" ? "9x16" : "16x9";
    const aspectDir = targetAspects.length > 1 ? resolve(config.outputDir, ratioTag) : config.outputDir;
    const manifest = await renderParallelSingleAspect({
      doc,
      aspect,
      outDir: aspectDir,
      slices,
      config
    });
    manifests.push(manifest);

    if (targetAspects.length > 1) {
      const prefixed = (p: string): string => `${ratioTag}/${p.replace(/^\.\//, "")}`;
      const topManifest: Aura3DPlateManifest = {
        ...manifest,
        ...(manifest.videoWebm ? { videoWebm: prefixed(manifest.videoWebm) } : {}),
        videoMp4: prefixed(manifest.videoMp4),
        ...(manifest.framePattern ? { framePattern: prefixed(manifest.framePattern) } : {}),
        stills: {
          first: prefixed(manifest.stills.first),
          dialogue: prefixed(manifest.stills.dialogue),
          action: prefixed(manifest.stills.action),
          final: prefixed(manifest.stills.final)
        },
        captionsVtt: prefixed(manifest.captionsVtt),
        captionsSrt: prefixed(manifest.captionsSrt),
        ...(manifest.labelBoxesPath ? { labelBoxesPath: prefixed(manifest.labelBoxesPath) } : {})
      };
      writeFileSync(
        resolve(config.outputDir, `plate-manifest-${ratioTag}.json`),
        `${JSON.stringify(topManifest, null, 2)}\n`,
        "utf8"
      );
      if (aspect === "16:9") {
        writeFileSync(
          resolve(config.outputDir, "plate-manifest.json"),
          `${JSON.stringify(topManifest, null, 2)}\n`,
          "utf8"
        );
      }
    }
  }

  return manifests;
}

const isDirectExecution =
  typeof process.argv[1] === "string" && resolve(process.argv[1]) === resolve(__filename);

if (isDirectExecution) {
  const cfg = parseRenderParallelConfig(process.argv.slice(2), process.env);
  runRenderParallel(cfg).catch((error: unknown) => {
    console.error("render-parallel failed:", error instanceof Error ? error.stack ?? error.message : error);
    process.exitCode = 1;
  });
}
