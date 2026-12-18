/**
 * render-core.ts — the REUSABLE capture + toon-post + encode pipeline, factored out of
 * render-live.ts so the warm render server (#7, render-server.ts) and any future caller
 * can drive it WITHOUT re-launching Vite/Chromium per render.
 *
 * render-live.ts remains the full-fidelity CLI (it keeps the per-frame proof
 * instrumentation: lip-sync A/B, staged-position pixel diffs, AuraVoice handoff record).
 * This module is the lean, parameterized path: given an already-ready Playwright page +
 * a document, it captures a frame range, applies the exact same toon treatment, burns
 * captions, and encodes a webm. Width/height/fps/low-fi are PARAMETERS here (not module
 * env constants), so one warm page can serve preview and full renders interchangeably.
 */

import { spawn, type ChildProcessByStdio } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import type { Writable, Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createServer, type ViteDevServer } from "vite";
import { quantizeToonBand } from "@aura3d/engine/renderer";
import type { Page } from "@playwright/test";
import type { DialogueLine, DialogueTrack, EpisodeDocument } from "../src/episode-document.js";

export interface RenderProfile {
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  readonly lowFi: boolean;
}

/** Standard fidelity profiles (mirrors render-live.ts: full = 960×540@12, low = 480×270@8). */
export function profileFor(lowFi: boolean): RenderProfile {
  return lowFi ? { width: 480, height: 270, frameRate: 8, lowFi: true } : { width: 960, height: 540, frameRate: 12, lowFi: false };
}

// --- sharp (PNG encode/decode) ---
export interface SharpModule {
  (input: Buffer | Uint8Array, options?: { raw: { width: number; height: number; channels: number } }): {
    png(): { toBuffer(): Promise<Buffer> };
  };
}
export function loadSharp(): SharpModule {
  try {
    const require = createRequire(import.meta.url);
    return require("sharp") as SharpModule;
  } catch {
    // Walk up from the render cwd AND from this module's location to find the pnpm
    // store copy of sharp — in the monorepo the template dir has no local sharp, but a
    // parent (repo root) does. This keeps the render working without a per-template install.
    const seeds = [process.cwd(), dirname(fileURLToPath(import.meta.url))];
    for (const seed of seeds) {
      let dir = seed;
      for (let i = 0; i < 8; i++) {
        const storePkg = resolve(dir, "node_modules/.pnpm/sharp@0.33.5/node_modules/sharp/package.json");
        if (existsSync(storePkg)) return createRequire(storePkg)("sharp") as SharpModule;
        const direct = resolve(dir, "node_modules/sharp/package.json");
        if (existsSync(direct)) return createRequire(direct)("sharp") as SharpModule;
        const parent = resolve(dir, "..");
        if (parent === dir) break;
        dir = parent;
      }
    }
    throw new Error("Could not load `sharp`. Install it: pnpm add -D sharp");
  }
}
export const sharp = loadSharp();

export async function rawRgbaToPng(pixels: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const buffer = await sharp(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength), {
    raw: { width, height, channels: 4 }
  })
    .png()
    .toBuffer();
  return new Uint8Array(buffer);
}

// --- toon post-pass (the single canonical home; render-live.ts imports these) ---
export function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
}
export function aces(x: number): number {
  const a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  const y = (x * (a * x + b)) / (x * (c * x + d) + e);
  return y < 0 ? 0 : y > 1 ? 1 : y;
}
export function inkOutline(pixels: Uint8Array, width: number, height: number, threshold: number): Uint8Array {
  const out = new Uint8Array(pixels);
  const lumaAt = (x: number, y: number): number => {
    const i = (y * width + x) * 4;
    return (0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!) / 255;
  };
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const c = lumaAt(x, y);
      const edge = Math.max(
        Math.abs(c - lumaAt(x - 1, y)), Math.abs(c - lumaAt(x + 1, y)),
        Math.abs(c - lumaAt(x, y - 1)), Math.abs(c - lumaAt(x, y + 1))
      );
      if (edge > threshold) {
        const k = Math.min(1, (edge - threshold) / 0.25);
        const f = 1 - 0.75 * k;
        const i = (y * width + x) * 4;
        out[i] = clampByte(pixels[i]! * f);
        out[i + 1] = clampByte(pixels[i + 1]! * f);
        out[i + 2] = clampByte(pixels[i + 2]! * f);
      }
    }
  }
  return out;
}
export function boxBlur(src: Float32Array, dst: Float32Array, width: number, height: number, radius: number): void {
  const norm = 1 / (radius * 2 + 1);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let x = -radius; x <= radius; x += 1) sum += src[row + Math.min(width - 1, Math.max(0, x))]!;
    for (let x = 0; x < width; x += 1) {
      dst[row + x] = sum * norm;
      sum += src[row + Math.min(width - 1, x + radius + 1)]! - src[row + Math.max(0, x - radius)]!;
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) sum += dst[Math.min(height - 1, Math.max(0, y)) * width + x]!;
    for (let y = 0; y < height; y += 1) {
      src[y * width + x] = sum * norm;
      sum += dst[Math.min(height - 1, y + radius + 1) * width + x]! - dst[Math.max(0, y - radius) * width + x]!;
    }
  }
}
export function applyBloom(pixels: Uint8Array, width: number, height: number, options: { threshold: number; intensity: number }): Uint8Array {
  const count = width * height;
  const br = new Float32Array(count), bg = new Float32Array(count), bb = new Float32Array(count);
  const inv = 1 / Math.max(1e-3, 1 - options.threshold);
  for (let p = 0, i = 0; p < count; p += 1, i += 4) {
    const r = pixels[i]! / 255, g = pixels[i + 1]! / 255, b = pixels[i + 2]! / 255;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const w = luma > options.threshold ? (luma - options.threshold) * inv : 0;
    br[p] = r * w; bg[p] = g * w; bb[p] = b * w;
  }
  const accR = new Float32Array(count), accG = new Float32Array(count), accB = new Float32Array(count);
  const scratch = new Float32Array(count);
  for (const radius of [3, 7, 15]) {
    const tr = br.slice(), tg = bg.slice(), tb = bb.slice();
    boxBlur(tr, scratch, width, height, radius);
    boxBlur(tg, scratch, width, height, radius);
    boxBlur(tb, scratch, width, height, radius);
    for (let p = 0; p < count; p += 1) { accR[p] += tr[p]!; accG[p] += tg[p]!; accB[p] += tb[p]!; }
  }
  const k = (options.intensity / 3) * 1.6;
  const out = new Uint8Array(pixels.length);
  const base = (c: number, add: number): number => {
    const bn = c / 255, an = Math.min(1, add * k);
    return clampByte((1 - (1 - bn) * (1 - an)) * 255);
  };
  for (let p = 0, i = 0; p < count; p += 1, i += 4) {
    out[i] = base(pixels[i]!, accR[p]!);
    out[i + 1] = base(pixels[i + 1]!, accG[p]!);
    out[i + 2] = base(pixels[i + 2]!, accB[p]!);
    out[i + 3] = pixels[i + 3]!;
  }
  return out;
}
export function applyVignette(pixels: Uint8Array, width: number, height: number, strength: number): Uint8Array {
  const out = new Uint8Array(pixels);
  const cx = width / 2, cy = height / 2, maxD = Math.hypot(cx, cy);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const d = Math.hypot(x - cx, y - cy) / maxD;
      const t = Math.max(0, (d - 0.6) / 0.4);
      const factor = 1 - strength * (t * t * (3 - 2 * t));
      const i = (y * width + x) * 4;
      out[i] = clampByte(pixels[i]! * factor);
      out[i + 1] = clampByte(pixels[i + 1]! * factor);
      out[i + 2] = clampByte(pixels[i + 2]! * factor);
    }
  }
  return out;
}
/** Render style: "toon" = the (tuned) cel look; "pbr" = realistic (skip cel quantize + ink outline). */
export type RenderStyle = "toon" | "pbr";

/** Resolve the effective style: explicit arg wins, else AURA_RENDER_STYLE env, else "toon". */
export function resolveRenderStyle(style?: RenderStyle): RenderStyle {
  if (style === "toon" || style === "pbr") return style;
  const env = (process.env.AURA_RENDER_STYLE ?? "").trim().toLowerCase();
  return env === "pbr" ? "pbr" : "toon";
}

export function applyToonTreatment(
  pixels: Uint8Array,
  width: number,
  height: number,
  lowFi: boolean,
  style?: RenderStyle
): Uint8Array {
  const effectiveStyle = resolveRenderStyle(style);
  // --- tone map + (optional) cel banding + saturation grade ---
  // toon: more bands + a lighter cel-mix so the asset's real texture survives the quantize;
  // pbr: no quantize at all — just the ACES grade so realistic assets read realistically.
  const bands = 8, celMix = 0.32;
  const useCel = effectiveStyle === "toon";
  const toned = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = aces(pixels[i]! / 255), g = aces(pixels[i + 1]! / 255), b = aces(pixels[i + 2]! / 255);
    let cr = r, cg = g, cb = b;
    if (useCel) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const q = quantizeToonBand(luma, bands);
      const scale = luma > 1e-4 ? q / luma : q;
      cr = (1 - celMix) * r + celMix * r * scale;
      cg = (1 - celMix) * g + celMix * g * scale;
      cb = (1 - celMix) * b + celMix * b * scale;
    }
    const l = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
    // gentle saturation lift for both styles (toon a touch warmer than pbr)
    const sat = useCel ? 1.08 : 1.04;
    cr = l + (cr - l) * sat; cg = l + (cg - l) * sat; cb = l + (cb - l) * sat;
    toned[i] = clampByte(cr * 255); toned[i + 1] = clampByte(cg * 255); toned[i + 2] = clampByte(cb * 255);
    toned[i + 3] = pixels[i + 3]!;
  }
  // ink outline only for the cel look; pbr keeps clean edges.
  const outlined = useCel ? inkOutline(toned, width, height, 0.42) : toned;
  // bloom that halos genuine highlights without flattening color (higher threshold, lower intensity).
  const bloomed = lowFi ? outlined : applyBloom(outlined, width, height, { threshold: 0.82, intensity: 0.45 });
  // softer vignette so corners aren't crushed.
  return applyVignette(bloomed, width, height, 0.18);
}

export async function compositeCaptionPng(png: Uint8Array, text: string, width: number, height: number): Promise<Uint8Array> {
  const t = (text ?? "").trim();
  if (!t) return png;
  const wrap = (s: string, max = 38): string[] => {
    const words = s.split(/\s+/); const out: string[] = []; let cur = "";
    for (const w of words) { if ((`${cur} ${w}`).trim().length > max && cur) { out.push(cur); cur = w; } else cur = `${cur} ${w}`.trim(); }
    if (cur) out.push(cur); return out;
  };
  const lines = t.split(/\r?\n/).flatMap((s) => wrap(s.trim())).filter(Boolean);
  const fontPx = Math.round(height * 0.05);
  const lineH = Math.round(fontPx * 1.22);
  const bottomMargin = Math.round(height * 0.06);
  const totalH = lines.length * lineH;
  const cx = width / 2;
  const firstBaseline = height - bottomMargin - totalH + fontPx;
  const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const tspans = lines.map((ln, i) => `<tspan x="${cx}" y="${firstBaseline + i * lineH}">${esc(ln)}</tspan>`).join("");
  const stroke = Math.max(3, Math.round(fontPx * 0.18));
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <text text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${fontPx}" font-weight="700" fill="#ffffff" stroke="rgba(8,10,18,0.92)" stroke-width="${stroke}" stroke-linejoin="round" paint-order="stroke">${tspans}</text>
</svg>`;
  const sharpAny = sharp as unknown as (input: Buffer) => { composite(items: { input: Buffer }[]): { png(): { toBuffer(): Promise<Buffer> } } };
  const out = await sharpAny(Buffer.from(png)).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
  return new Uint8Array(out);
}

/** Resolve an ffmpeg-family binary (`ffmpeg` / `ffprobe`), preferring bundled packages, else PATH. */
export function resolveFfBinary(name: "ffmpeg" | "ffprobe"): string {
  const require = createRequire(import.meta.url);
  if (name === "ffmpeg") {
    try {
      const installer = require("@ffmpeg-installer/ffmpeg") as { path?: string };
      if (installer.path && existsSync(installer.path)) return installer.path;
    } catch {
      /* fall through */
    }
    try {
      const ffmpegStatic = require("ffmpeg-static") as string | { default?: string };
      const p = typeof ffmpegStatic === "string" ? ffmpegStatic : ffmpegStatic.default;
      if (p && existsSync(p)) return p;
    } catch {
      /* fall through */
    }
  }
  return name;
}

export interface StreamingFfmpegPipeOptions {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly outPath: string;
  readonly format: "mp4" | "webm";
  readonly alpha?: boolean;
  readonly crf?: number;
  readonly inputCodec?: "png" | "mjpeg";
  readonly ffmpegPath?: string;
}

export interface StreamingFfmpegPipeResult {
  readonly outPath: string;
  readonly bytes: number;
  readonly frameCount: number;
}

export interface StreamingFfmpegPipe {
  readonly outPath: string;
  readonly format: "mp4" | "webm";
  readonly alpha: boolean;
  writeFrame(imageBytes: Uint8Array | Buffer): Promise<void>;
  finalize(): Promise<StreamingFfmpegPipeResult>;
  abort(): void;
}

/**
 * O(1)-RAM streaming FFmpeg `image2pipe` video encoder with stdin backpressure (`drain`).
 * Supports H.264 `yuv420p` (`mp4`, `+faststart`), VP9 `yuv420p` (`webm`), and VP9 `yuva420p`
 * (`webm` with `alpha: true`).
 */
export function createStreamingFfmpegPipe(opts: StreamingFfmpegPipeOptions): StreamingFfmpegPipe {
  const width = Math.max(2, Math.floor(opts.width));
  const height = Math.max(2, Math.floor(opts.height));
  const fps = Math.max(1, Number.isFinite(opts.fps) ? opts.fps : 30);
  const alpha = Boolean(opts.alpha) && opts.format === "webm";
  const inputCodec = alpha ? "png" : opts.inputCodec ?? "png";
  const outPath = resolve(opts.outPath);
  mkdirSync(dirname(outPath), { recursive: true });

  const evenW = width % 2 === 0 ? width : width - 1;
  const evenH = height % 2 === 0 ? height : height - 1;
  const scaleFilter =
    evenW !== width || evenH !== height ? ["-vf", `scale=${evenW}:${evenH}`] : [];

  const codecArgs: string[] =
    opts.format === "mp4"
      ? [
          ...scaleFilter,
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-preset",
          "medium",
          "-crf",
          String(opts.crf ?? 18),
          "-movflags",
          "+faststart",
          "-an",
          outPath
        ]
      : alpha
        ? [
            ...scaleFilter,
            "-c:v",
            "libvpx-vp9",
            "-pix_fmt",
            "yuva420p",
            "-auto-alt-ref",
            "0",
            "-crf",
            String(opts.crf ?? 24),
            "-b:v",
            "0",
            "-deadline",
            "good",
            "-cpu-used",
            "4",
            "-an",
            outPath
          ]
        : [
            ...scaleFilter,
            "-c:v",
            "libvpx-vp9",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            String(opts.crf ?? 28),
            "-b:v",
            "0",
            "-deadline",
            "good",
            "-cpu-used",
            "4",
            "-an",
            outPath
          ];

  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "image2pipe",
    "-c:v",
    inputCodec,
    "-framerate",
    String(fps),
    "-i",
    "-",
    ...codecArgs
  ];

  const bin = opts.ffmpegPath ?? resolveFfBinary("ffmpeg");
  const child = spawn(bin, args, {
    stdio: ["pipe", "ignore", "pipe"]
  }) as ChildProcessByStdio<Writable, null, Readable>;

  const stderrChunks: Buffer[] = [];
  child.stderr.on("data", (chunk: Buffer) => {
    stderrChunks.push(chunk);
  });

  let spawnErr: Error | null = null;
  let exitCode: number | null = null;
  let exitSignal: NodeJS.Signals | null = null;
  let exited = false;
  let frameCount = 0;
  let finalized = false;

  const exitPromise = new Promise<void>((res) => {
    child.on("error", (err) => {
      spawnErr = err;
      exited = true;
      res();
    });
    child.on("close", (code, signal) => {
      exitCode = code;
      exitSignal = signal;
      exited = true;
      res();
    });
  });

  const stderrText = (): string => Buffer.concat(stderrChunks).toString("utf8").trim();

  return {
    outPath,
    format: opts.format,
    alpha,
    async writeFrame(imageBytes: Uint8Array | Buffer): Promise<void> {
      if (finalized) throw new Error(`StreamingFfmpegPipe(${outPath}): already finalized.`);
      if (spawnErr) throw spawnErr;
      if (exited) {
        throw new Error(`ffmpeg exited early (code=${exitCode}, signal=${exitSignal}): ${stderrText()}`);
      }
      const buf = Buffer.isBuffer(imageBytes)
        ? imageBytes
        : Buffer.from(imageBytes.buffer, imageBytes.byteOffset, imageBytes.byteLength);
      frameCount += 1;
      const canContinue = child.stdin.write(buf);
      if (!canContinue) {
        await new Promise<void>((res, rej) => {
          const onDrain = (): void => {
            cleanup();
            res();
          };
          const onError = (err: Error): void => {
            cleanup();
            rej(err);
          };
          const onClose = (): void => {
            cleanup();
            if (spawnErr) rej(spawnErr);
            else if (exitCode && exitCode !== 0) rej(new Error(`ffmpeg exited (code=${exitCode}): ${stderrText()}`));
            else res();
          };
          const cleanup = (): void => {
            child.stdin.off("drain", onDrain);
            child.stdin.off("error", onError);
            child.off("close", onClose);
          };
          child.stdin.once("drain", onDrain);
          child.stdin.once("error", onError);
          child.once("close", onClose);
        });
      }
    },
    async finalize(): Promise<StreamingFfmpegPipeResult> {
      if (finalized) {
        const bytes = existsSync(outPath) ? statSync(outPath).size : 0;
        return { outPath, bytes, frameCount };
      }
      finalized = true;
      if (!exited && !child.stdin.destroyed && !child.stdin.writableEnded) {
        child.stdin.end();
      }
      await exitPromise;
      if (spawnErr) throw spawnErr;
      if (exitCode !== 0) {
        throw new Error(
          `ffmpeg image2pipe failed (format=${opts.format}, code=${exitCode}, signal=${exitSignal}): ${stderrText()}`
        );
      }
      if (!existsSync(outPath)) {
        throw new Error(`ffmpeg finished cleanly but output file is missing: ${outPath}`);
      }
      const bytes = statSync(outPath).size;
      if (bytes <= 0) {
        throw new Error(`ffmpeg produced 0-byte output: ${outPath}`);
      }
      return { outPath, bytes, frameCount };
    },
    abort(): void {
      finalized = true;
      try {
        if (!child.stdin.destroyed) child.stdin.destroy();
      } catch {}
      try {
        if (!exited) child.kill("SIGKILL");
      } catch {}
    }
  };
}

function formatCaptionTime(seconds: number, decimalSep: "." | ","): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hr = Math.floor(totalMin / 60);
  return `${String(hr).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}${decimalSep}${String(ms).padStart(3, "0")}`;
}

/**
 * Emit both WebVTT (`captions.vtt`) and SubRip (`captions.srt`) caption sidecars into `outDir`.
 * Uses word-level grouping when `DialogueLine.words` contains long utterances (> 12 words),
 * otherwise emits one clean cue per spoken line.
 */
export function writeCaptionsVttSrt(
  dialogue: DialogueTrack | readonly DialogueLine[] | undefined,
  outDir: string
): { readonly vttPath: string; readonly srtPath: string; readonly cueCount: number } {
  mkdirSync(outDir, { recursive: true });
  const rawLines: readonly DialogueLine[] = Array.isArray(dialogue)
    ? dialogue
    : (dialogue as DialogueTrack | undefined)?.lines ?? [];

  interface CueItem {
    readonly start: number;
    readonly end: number;
    readonly text: string;
  }

  const cues: CueItem[] = [];
  for (const line of rawLines) {
    const cleanText = (line.text ?? "").trim();
    if (!cleanText) continue;
    const words = line.words;
    if (words && words.length > 12) {
      const chunkSize = 7;
      for (let i = 0; i < words.length; i += chunkSize) {
        const slice = words.slice(i, i + chunkSize);
        const start = slice[0]!.startTime;
        const end = Math.max(start + 0.1, slice[slice.length - 1]!.endTime);
        cues.push({ start, end, text: slice.map((w) => w.word).join(" ") });
      }
    } else {
      const start = Math.max(0, line.startTime);
      const end = Math.max(start + 0.1, line.endTime);
      cues.push({ start, end, text: cleanText });
    }
  }

  cues.sort((a, b) => a.start - b.start);

  const vttBlocks = ["WEBVTT", ""];
  const srtBlocks: string[] = [];
  cues.forEach((cue, idx) => {
    vttBlocks.push(`${idx + 1}`);
    vttBlocks.push(`${formatCaptionTime(cue.start, ".")} --> ${formatCaptionTime(cue.end, ".")}`);
    vttBlocks.push(cue.text);
    vttBlocks.push("");

    srtBlocks.push(`${idx + 1}`);
    srtBlocks.push(`${formatCaptionTime(cue.start, ",")} --> ${formatCaptionTime(cue.end, ",")}`);
    srtBlocks.push(cue.text);
    srtBlocks.push("");
  });

  const vttPath = resolve(outDir, "captions.vtt");
  const srtPath = resolve(outDir, "captions.srt");
  writeFileSync(vttPath, `${vttBlocks.join("\n").trimEnd()}\n`, "utf8");
  writeFileSync(srtPath, srtBlocks.length > 0 ? `${srtBlocks.join("\n").trimEnd()}\n` : "", "utf8");
  return { vttPath, srtPath, cueCount: cues.length };
}

/**
 * Pure synchronous 64-bit perceptual difference hash (dHash) over raw RGBA/RGB/grayscale pixels.
 * Downsamples `(width x height)` into a `9 x 8` box-averaged grayscale grid and compares adjacent
 * horizontal samples into a 16-character lowercase hex string.
 */
export function computePerceptualDHash(
  rgbaBuf: Uint8Array | Buffer,
  width: number,
  height: number,
  channels: 1 | 3 | 4 = 4
): string {
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (w <= 0 || h <= 0) {
    throw new Error(`computePerceptualDHash: invalid dimensions ${width}x${height}`);
  }
  const expected = w * h * channels;
  if (!rgbaBuf || rgbaBuf.length < expected) {
    throw new Error(
      `computePerceptualDHash: buffer too short for ${w}x${h}x${channels} (need >= ${expected}, got ${rgbaBuf?.length ?? 0})`
    );
  }
  const gridW = 9;
  const gridH = 8;
  const grid = new Float64Array(gridW * gridH);
  for (let gy = 0; gy < gridH; gy += 1) {
    const y0 = Math.floor((gy * h) / gridH);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * h) / gridH));
    for (let gx = 0; gx < gridW; gx += 1) {
      const x0 = Math.floor((gx * w) / gridW);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * w) / gridW));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1 && y < h; y += 1) {
        const rowOff = y * w * channels;
        for (let x = x0; x < x1 && x < w; x += 1) {
          const off = rowOff + x * channels;
          if (channels === 1) {
            sum += rgbaBuf[off]!;
          } else {
            sum += 0.299 * rgbaBuf[off]! + 0.587 * rgbaBuf[off + 1]! + 0.114 * rgbaBuf[off + 2]!;
          }
          count += 1;
        }
      }
      grid[gy * gridW + gx] = count > 0 ? sum / count : 0;
    }
  }
  let bits = 0n;
  for (let gy = 0; gy < gridH; gy += 1) {
    const row = gy * gridW;
    for (let gx = 0; gx < 8; gx += 1) {
      bits = (bits << 1n) | (grid[row + gx]! > grid[row + gx + 1]! ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, "0");
}

/** Exact 64-bit Hamming distance between two 16-char hex perceptual dHashes (0..64). */
export function hammingDistance64(a: string, b: string): number {
  const cleanA = (a ?? "").trim();
  const cleanB = (b ?? "").trim();
  if (!/^[0-9a-f]{1,16}$/i.test(cleanA) || !/^[0-9a-f]{1,16}$/i.test(cleanB)) {
    throw new Error(`hammingDistance64: invalid hex hashes "${a}" vs "${b}"`);
  }
  let diff = BigInt(`0x${cleanA}`) ^ BigInt(`0x${cleanB}`);
  let count = 0;
  while (diff > 0n) {
    count += Number(diff & 1n);
    diff >>= 1n;
  }
  return count;
}

/** Seek the route at `time` and read back the canvas as raw RGBA, plus the seek proof. */
export async function seekAndReadPixels(page: Page, time: number, width: number, height: number): Promise<{ proof: { caption?: { text?: string }; shot?: { shotId?: string } }; raw: Uint8Array }> {
  const result = await page.evaluate(
    async ({ t, w, h }) => {
      const win = window as unknown as {
        __auraSeek__: (time: number) => unknown | Promise<unknown>;
        __auraCapturePng__?: () => Promise<string>;
      };
      const proof = await win.__auraSeek__(t);
      const canvas = document.querySelector("#live-canvas") as HTMLCanvasElement;
      if (typeof win.__auraCapturePng__ === "function" && canvas.width === w && canvas.height === h) {
        return { proof, dataUrl: await win.__auraCapturePng__() };
      }
      const copy = document.createElement("canvas");
      copy.width = w; copy.height = h;
      copy.getContext("2d")!.drawImage(canvas, 0, 0, w, h);
      return { proof, dataUrl: copy.toDataURL("image/png") };
    },
    { t: time, w: width, h: height }
  );
  const b64 = result.dataUrl.slice(result.dataUrl.indexOf(",") + 1);
  const decoded = await (sharp as unknown as (b: Buffer) => { ensureAlpha(): { raw(): { toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer }> } } })(Buffer.from(b64, "base64"))
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    proof: result.proof as { caption?: { text?: string }; shot?: { shotId?: string } },
    raw: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength)
  };
}

export interface RangeResult {
  readonly frameCount: number;
  readonly video: string;
  readonly framesDir: string;
  readonly firstSec: number;
  readonly lastSec: number;
  readonly profile: RenderProfile;
}

/**
 * Capture [firstSec, lastSec) of an already-ready page, toon-treat + caption every frame,
 * and stream directly into `episode-3d.webm` via O(1)-RAM `image2pipe`.
 */
export async function renderRange(
  page: Page,
  opts: { document: EpisodeDocument; firstSec: number; lastSec: number; profile: RenderProfile; outDir: string }
): Promise<RangeResult> {
  const { width, height, frameRate, lowFi } = opts.profile;
  const framesDir = resolve(opts.outDir, "frames");
  mkdirSync(framesDir, { recursive: true });
  const firstFrame = Math.max(0, Math.round(opts.firstSec * frameRate));
  const lastFrame = Math.min(Math.round(opts.document.duration * frameRate), Math.round(opts.lastSec * frameRate));
  if (lastFrame <= firstFrame) throw new Error("renderRange captured no frames.");

  const videoPath = resolve(opts.outDir, "episode-3d.webm");
  const pipe = createStreamingFfmpegPipe({ width, height, fps: frameRate, outPath: videoPath, format: "webm" });
  let capturedCount = 0;
  let lastPng: Uint8Array | null = null;
  try {
    for (let i = firstFrame; i < lastFrame; i += 1) {
      const t = i / frameRate;
      const { proof, raw } = await seekAndReadPixels(page, t, width, height);
      const capText = (proof.caption?.text ?? "").trim();
      const treated = applyToonTreatment(raw, width, height, lowFi);
      const basePng = await rawRgbaToPng(treated, width, height);
      const png = await compositeCaptionPng(basePng, capText, width, height);
      if (capturedCount === 0) writeFileSync(resolve(framesDir, "first.png"), png);
      lastPng = png;
      await pipe.writeFrame(png);
      capturedCount += 1;
    }
    if (lastPng) writeFileSync(resolve(framesDir, "final.png"), lastPng);
    await pipe.finalize();
  } catch (err) {
    pipe.abort();
    throw err;
  }
  return { frameCount: capturedCount, video: videoPath, framesDir, firstSec: opts.firstSec, lastSec: opts.lastSec, profile: opts.profile };
}

/** Start a Vite dev server rooted at the template, aliasing @aura3d/* to the in-repo dist build. */
export async function startWarmVite(templateRoot: string, monorepoRoot: string): Promise<ViteDevServer> {
  const DIST = (p: string): string => resolve(monorepoRoot, "dist", p);
  const distBuildExists = existsSync(DIST("engine/public/index.js")) || existsSync(DIST("engine/advanced-runtime/index.js"));
  const engineEntry = existsSync(DIST("engine/public/index.js"))
    ? DIST("engine/public/index.js")
    : DIST("engine/agent-api/index.js");
  const rendererEntry = existsSync(DIST("engine/public/renderer.js"))
    ? DIST("engine/public/renderer.js")
    : DIST("rendering/index.js");
  const server = await createServer({
    root: templateRoot,
    configFile: false,
    ...(distBuildExists
      ? {
          resolve: {
            alias: [
              { find: /^@aura3d\/engine$/, replacement: engineEntry },
              { find: /^@aura3d\/engine\/renderer$/, replacement: rendererEntry },
              { find: /^@aura3d\/engine\/advanced-runtime$/, replacement: DIST("engine/advanced-runtime/index.js") },
              { find: /^@aura3d\/engine\/production-runtime$/, replacement: DIST("engine/production-runtime/index.js") },
              { find: /^@aura3d\/engine\/assets\/browser$/, replacement: DIST("assets/browser-index.js") },
              { find: /^@aura3d\/engine\/rendering$/, replacement: DIST("rendering/index.js") },
              { find: /^@aura3d\/engine\/scene$/, replacement: DIST("scene/index.js") },
              { find: /^@aura3d\/animation$/, replacement: DIST("animation/index.js") },
              { find: /^@aura3d\/rendering$/, replacement: DIST("rendering/index.js") },
              { find: /^@aura3d\/scene$/, replacement: DIST("scene/index.js") },
              { find: /^@aura3d\/assets\/browser$/, replacement: DIST("assets/browser-index.js") }
            ]
          }
        }
      : {}),
    server: { host: "127.0.0.1", port: 0, hmr: false },
    logLevel: "warn"
  });
  await server.listen();
  return server;
}
