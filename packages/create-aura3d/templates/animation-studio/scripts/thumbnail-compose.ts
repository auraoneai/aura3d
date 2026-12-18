#!/usr/bin/env tsx
/**
 * thumbnail-compose.ts — Generalized 1280x720 (< 2 MB) YouTube broadcast thumbnail compositor.
 *
 * Composites high-contrast SVG broadcast typography + bottom/left readability vignette onto
 * any 3D hero still (`--from-frame <png>` or extracted from `--video <mp4> --at <sec>`) via
 * `sharp`, guaranteeing an exact `1280x720` PNG strictly under YouTube's 2 MB upload limit.
 *
 * Usage:
 *   tsx scripts/thumbnail-compose.ts --from-frame <frame.png> --title "Saturn's Rings on Earth"
 *     [--subtitle "SPACE MINI-DOC"] [--accent "#f59e0b"] --out <thumbnail.png>
 *   tsx scripts/thumbnail-compose.ts --video <episode.mp4> --at 12.5 --title "..." --out <thumbnail.png>
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import sharp from "sharp";
import { resolveFfBinary } from "./audio-prism.js";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TEMPLATE_ROOT = resolve(__dirname, "..");

export const THUMBNAIL_WIDTH = 1280;
export const THUMBNAIL_HEIGHT = 720;
/** YouTube Data API v3 `thumbnails.set` hard file size ceiling (2 MiB). */
export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
export const DEFAULT_ACCENT_COLOR = "#f59e0b";

export interface ThumbnailComposeOptions {
  readonly frameInput: string | Buffer | Uint8Array;
  readonly title: string;
  readonly subtitle?: string;
  readonly accentColor?: string;
  readonly outPath?: string;
}

export interface ThumbnailComposeResult {
  readonly buffer: Buffer;
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  readonly title: string;
  readonly subtitle: string;
  readonly accentColor: string;
  readonly outPath: string | null;
}

export interface ThumbnailCliOptions {
  readonly fromFrame?: string;
  readonly videoPath?: string;
  readonly atSec?: number;
  readonly title?: string;
  readonly subtitle?: string;
  readonly accentColor?: string;
  readonly documentPath?: string;
  readonly outPath?: string;
}

function escapeXml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeHexColor(color: string | undefined): string {
  const clean = String(color ?? "").trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(clean)) {
    return clean;
  }
  return DEFAULT_ACCENT_COLOR;
}

/**
 * Word-wraps a broadcast thumbnail title cleanly into 1–3 crisp lines sized for mobile feed legibility.
 */
export function wrapThumbnailLines(text: string, maxCharsPerLine = 22, maxLines = 3): string[] {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      current = word;
      continue;
    }
    if (current.length + 1 + word.length <= maxCharsPerLine || lines.length >= maxLines - 1) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1]!.slice(0, Math.max(1, maxCharsPerLine - 1))}…`;
    return kept;
  }
  return lines;
}

/**
 * Generates a crisp `1280x720` broadcast SVG overlay with bottom/left contrast gradient vignette,
 * accent bar, optional subtitle kicker, and multi-line bold display title.
 */
export function buildThumbnailOverlaySvg(params: {
  readonly title: string;
  readonly subtitle?: string;
  readonly accentColor?: string;
}): string {
  const cleanTitle = String(params.title ?? "").replace(/\s+/g, " ").trim();
  if (!cleanTitle) {
    throw new Error("Thumbnail title must not be empty");
  }
  const cleanSubtitle = String(params.subtitle ?? "").replace(/\s+/g, " ").trim();
  const accent = sanitizeHexColor(params.accentColor);

  const lines = wrapThumbnailLines(cleanTitle, cleanTitle.length > 42 ? 26 : 20, 3);
  const longestLine = Math.max(...lines.map((l) => l.length));
  const fontSize =
    lines.length === 1 && longestLine <= 16
      ? 92
      : lines.length <= 2 && longestLine <= 20
        ? 78
        : longestLine <= 26
          ? 66
          : 56;
  const lineHeight = Math.round(fontSize * 1.12);
  const totalTextHeight = lines.length * lineHeight;

  const padLeft = 72;
  const barWidth = 10;
  const textX = padLeft + barWidth + 24;
  const bottomMargin = 62;
  const blockTopY = THUMBNAIL_HEIGHT - bottomMargin - totalTextHeight;
  const subtitleHeight = cleanSubtitle ? 44 : 0;
  const barTopY = blockTopY - (cleanSubtitle ? subtitleHeight + 8 : 6);
  const barHeight = THUMBNAIL_HEIGHT - bottomMargin - barTopY + 6;

  const subtitleMarkup = cleanSubtitle
    ? `<rect x="${textX}" y="${barTopY}" width="${Math.min(720, Math.max(180, Math.round(cleanSubtitle.length * 17 + 36)))}" height="38" rx="6" fill="${accent}" />
       <text x="${textX + 18}" y="${barTopY + 26}" fill="#0b1020" font-family="Inter, 'Helvetica Neue', Arial, system-ui, sans-serif" font-size="22" font-weight="800" letter-spacing="1.8">${escapeXml(cleanSubtitle.toUpperCase())}</text>`
    : "";

  const titleMarkup = lines
    .map((line, idx) => {
      const y = blockTopY + Math.round(fontSize * 0.92) + idx * lineHeight;
      return `<text x="${textX}" y="${y}" fill="#FFFFFF" font-family="Inter, 'Arial Black', 'Helvetica Neue', system-ui, sans-serif" font-size="${fontSize}" font-weight="900" letter-spacing="-0.8" filter="url(#titleShadow)">${escapeXml(line)}</text>`;
    })
    .join("\n      ");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${THUMBNAIL_WIDTH}" height="${THUMBNAIL_HEIGHT}" viewBox="0 0 ${THUMBNAIL_WIDTH} ${THUMBNAIL_HEIGHT}">
    <defs>
      <linearGradient id="bottomVignette" x1="0" y1="0.28" x2="0" y2="1">
        <stop offset="0%" stop-color="#050812" stop-opacity="0" />
        <stop offset="55%" stop-color="#050812" stop-opacity="0.52" />
        <stop offset="100%" stop-color="#050812" stop-opacity="0.9" />
      </linearGradient>
      <linearGradient id="leftVignette" x1="0" y1="0" x2="0.72" y2="0">
        <stop offset="0%" stop-color="#050812" stop-opacity="0.72" />
        <stop offset="65%" stop-color="#050812" stop-opacity="0.24" />
        <stop offset="100%" stop-color="#050812" stop-opacity="0" />
      </linearGradient>
      <filter id="titleShadow" x="-8%" y="-8%" width="120%" height="130%">
        <feDropShadow dx="0" dy="6" stdDeviation="10" flood-color="#000000" flood-opacity="0.78" />
      </filter>
    </defs>
    <rect x="0" y="0" width="${THUMBNAIL_WIDTH}" height="${THUMBNAIL_HEIGHT}" fill="url(#leftVignette)" />
    <rect x="0" y="0" width="${THUMBNAIL_WIDTH}" height="${THUMBNAIL_HEIGHT}" fill="url(#bottomVignette)" />
    <rect x="${padLeft}" y="${barTopY}" width="${barWidth}" height="${barHeight}" rx="5" fill="${accent}" />
    ${subtitleMarkup}
    <g>
      ${titleMarkup}
    </g>
  </svg>`;
}

/** Extracts a single PNG frame from an MP4/WebM video at `atSec` seconds via FFmpeg. */
export async function extractFrameFromVideo(videoPath: string, atSec = 1.0): Promise<Buffer> {
  const ffmpeg = resolveFfBinary("ffmpeg");
  const safeSec = Math.max(0, Number.isFinite(atSec) ? atSec : 0);
  const { stdout } = await execFileAsync(
    ffmpeg,
    [
      "-v",
      "error",
      "-ss",
      safeSec.toFixed(3),
      "-i",
      videoPath,
      "-frames:v",
      "1",
      "-f",
      "image2pipe",
      "-c:v",
      "png",
      "pipe:1"
    ],
    { encoding: "buffer", maxBuffer: 32 * 1024 * 1024 }
  );
  if (!Buffer.isBuffer(stdout) || stdout.byteLength === 0) {
    throw new Error(`Failed to extract frame at ${safeSec}s from ${videoPath}`);
  }
  return stdout;
}

/**
 * Composites high-contrast broadcast typography + vignette onto a 3D frame,
 * emitting a crisp `1280x720` PNG strictly `< 2 MB` (with automatic palette compression fallback).
 */
export async function compositeBroadcastThumbnail({
  frameInput,
  title,
  subtitle = "",
  accentColor = DEFAULT_ACCENT_COLOR,
  outPath
}: ThumbnailComposeOptions): Promise<ThumbnailComposeResult> {
  const cleanTitle = String(title ?? "").replace(/\s+/g, " ").trim();
  if (!cleanTitle) {
    throw new Error("compositeBroadcastThumbnail requires a non-empty title");
  }
  const cleanSubtitle = String(subtitle ?? "").replace(/\s+/g, " ").trim();
  const safeAccent = sanitizeHexColor(accentColor);

  const sourceBuffer =
    typeof frameInput === "string"
      ? readFileSync(resolve(frameInput))
      : Buffer.isBuffer(frameInput)
        ? frameInput
        : Buffer.from(frameInput.buffer, frameInput.byteOffset, frameInput.byteLength);

  if (sourceBuffer.byteLength === 0) {
    throw new Error("compositeBroadcastThumbnail received an empty frame input");
  }

  const overlaySvg = buildThumbnailOverlaySvg({
    title: cleanTitle,
    subtitle: cleanSubtitle,
    accentColor: safeAccent
  });
  const overlayBuf = Buffer.from(overlaySvg, "utf8");

  const baseFrame = await sharp(sourceBuffer)
    .resize(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, { fit: "cover", position: "centre" })
    .toBuffer();

  // Attempt 1: Lossless full-color PNG with max compression.
  let pngBuffer = await sharp(baseFrame)
    .composite([{ input: overlayBuf, top: 0, left: 0 }])
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();

  // Attempt 2: High-quality 256-color palette PNG fallback if lossless exceeds 2 MB.
  if (pngBuffer.byteLength >= MAX_THUMBNAIL_BYTES) {
    pngBuffer = await sharp(baseFrame)
      .composite([{ input: overlayBuf, top: 0, left: 0 }])
      .png({ compressionLevel: 9, palette: true, quality: 92, effort: 8 })
      .toBuffer();
  }

  // Attempt 3: Tighter palette fallback for noisy photographic/grainy frames.
  if (pngBuffer.byteLength >= MAX_THUMBNAIL_BYTES) {
    pngBuffer = await sharp(baseFrame)
      .composite([{ input: overlayBuf, top: 0, left: 0 }])
      .png({ compressionLevel: 9, palette: true, colours: 160, quality: 80, effort: 9 })
      .toBuffer();
  }

  if (pngBuffer.byteLength >= MAX_THUMBNAIL_BYTES) {
    throw new Error(`Thumbnail PNG (${pngBuffer.byteLength} bytes) exceeds 2 MB YouTube limit`);
  }

  const resolvedOut = outPath ? resolve(outPath) : null;
  if (resolvedOut) {
    mkdirSync(dirname(resolvedOut), { recursive: true });
    writeFileSync(resolvedOut, pngBuffer);
  }

  return {
    buffer: pngBuffer,
    width: THUMBNAIL_WIDTH,
    height: THUMBNAIL_HEIGHT,
    byteLength: pngBuffer.byteLength,
    title: cleanTitle,
    subtitle: cleanSubtitle,
    accentColor: safeAccent,
    outPath: resolvedOut
  };
}

async function runCli(opts: ThumbnailCliOptions): Promise<ThumbnailComposeResult> {
  const docPath = opts.documentPath
    ? resolve(opts.documentPath)
    : join(TEMPLATE_ROOT, "dist", "scene", "working.document.json");
  const doc = existsSync(docPath)
    ? (JSON.parse(readFileSync(docPath, "utf8")) as {
        id?: string;
        editorial?: { accentColor?: string; thumbnail?: { title?: string; subtitle?: string; atSec?: number; accentColor?: string } };
        youtube?: { title?: string };
      })
    : null;

  const title =
    opts.title ??
    doc?.editorial?.thumbnail?.title ??
    doc?.youtube?.title ??
    doc?.id ??
    "Aura3D Broadcast";
  const subtitle = opts.subtitle ?? doc?.editorial?.thumbnail?.subtitle ?? "";
  const accentColor =
    opts.accentColor ??
    doc?.editorial?.thumbnail?.accentColor ??
    doc?.editorial?.accentColor ??
    DEFAULT_ACCENT_COLOR;
  const outPath = opts.outPath ?? join(TEMPLATE_ROOT, "dist", "episodes", "broadcast", "thumbnail.png");

  let frameInput: string | Buffer;
  if (opts.fromFrame) {
    frameInput = resolve(opts.fromFrame);
  } else {
    const candidateVideo =
      opts.videoPath ??
      [
        join(TEMPLATE_ROOT, "dist", "episodes", "broadcast", "episode-master.mp4"),
        join(TEMPLATE_ROOT, "dist", "episodes", "scene", "episode-3d.mp4")
      ].find((p) => existsSync(p));
    if (candidateVideo && existsSync(candidateVideo)) {
      const atSec = opts.atSec ?? doc?.editorial?.thumbnail?.atSec ?? 1.5;
      frameInput = await extractFrameFromVideo(candidateVideo, atSec);
    } else {
      throw new Error("Provide --from-frame <png> or --video <mp4> [--at <sec>]");
    }
  }

  return compositeBroadcastThumbnail({
    frameInput,
    title,
    subtitle,
    accentColor,
    outPath
  });
}

function parseCliArgs(argv: readonly string[]): ThumbnailCliOptions {
  let fromFrame: string | undefined;
  let videoPath: string | undefined;
  let atSec: number | undefined;
  let title: string | undefined;
  let subtitle: string | undefined;
  let accentColor: string | undefined;
  let documentPath: string | undefined;
  let outPath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = (): string | undefined => argv[i + 1];
    if (arg === "--from-frame" && next()) fromFrame = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--from-frame=")) fromFrame = resolve(process.cwd(), arg.slice("--from-frame=".length));
    else if (arg === "--video" && next()) videoPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--video=")) videoPath = resolve(process.cwd(), arg.slice("--video=".length));
    else if (arg === "--at" && next()) atSec = Number(argv[++i]!);
    else if (arg.startsWith("--at=")) atSec = Number(arg.slice("--at=".length));
    else if (arg === "--title" && next()) title = argv[++i]!;
    else if (arg.startsWith("--title=")) title = arg.slice("--title=".length);
    else if (arg === "--subtitle" && next()) subtitle = argv[++i]!;
    else if (arg.startsWith("--subtitle=")) subtitle = arg.slice("--subtitle=".length);
    else if (arg === "--accent" && next()) accentColor = argv[++i]!;
    else if (arg.startsWith("--accent=")) accentColor = arg.slice("--accent=".length);
    else if (arg === "--document" && next()) documentPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--document=")) documentPath = resolve(process.cwd(), arg.slice("--document=".length));
    else if (arg === "--out" && next()) outPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--out=")) outPath = resolve(process.cwd(), arg.slice("--out=".length));
  }

  return {
    fromFrame,
    videoPath,
    atSec,
    title,
    subtitle,
    accentColor,
    documentPath,
    outPath
  };
}

function isDirectMain(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    const argUrl = pathToFileURL(realpathSync(process.argv[1])).href;
    if (metaUrl === argUrl) return true;
    return pathToFileURL(realpathSync(fileURLToPath(metaUrl))).href === argUrl;
  } catch {
    return metaUrl === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMain(import.meta.url)) {
  runCli(parseCliArgs(process.argv.slice(2)))
    .then((res) => {
      console.log(
        `[thumbnail-compose] ok -> ${res.outPath ?? "(buffer)"} ` +
          `(${res.width}x${res.height}, ${(res.byteLength / 1024).toFixed(1)} KB, title="${res.title}")`
      );
    })
    .catch((err: unknown) => {
      console.error(`[thumbnail-compose] FAILED: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
