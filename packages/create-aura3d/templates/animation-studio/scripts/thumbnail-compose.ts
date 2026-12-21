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
import type { ThumbnailLayoutId } from "../src/episode-document.js";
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
  /** Thumbnail Lab layout (omit for the classic bottom-left broadcast layout). */
  readonly layoutId?: ThumbnailLayoutId;
  /** Canvas width override (default 1280; 1080 for vertical covers). */
  readonly width?: number;
  /** Canvas height override (default 720; 1920 for vertical covers). */
  readonly height?: number;
}): string {
  if (params.layoutId !== undefined) {
    return buildThumbnailLayoutOverlay({
      hook: params.title,
      subtitle: params.subtitle,
      accentColor: params.accentColor,
      layoutId: params.layoutId,
      width: params.width,
      height: params.height
    }).svg;
  }
  const W = Math.round(params.width ?? THUMBNAIL_WIDTH);
  const H = Math.round(params.height ?? THUMBNAIL_HEIGHT);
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
  const blockTopY = H - bottomMargin - totalTextHeight;
  const subtitleHeight = cleanSubtitle ? 44 : 0;
  const barTopY = blockTopY - (cleanSubtitle ? subtitleHeight + 8 : 6);
  const barHeight = H - bottomMargin - barTopY + 6;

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

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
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
    <rect x="0" y="0" width="${W}" height="${H}" fill="url(#leftVignette)" />
    <rect x="0" y="0" width="${W}" height="${H}" fill="url(#bottomVignette)" />
    <rect x="${padLeft}" y="${barTopY}" width="${barWidth}" height="${barHeight}" rx="5" fill="${accent}" />
    ${subtitleMarkup}
    <g>
      ${titleMarkup}
    </g>
  </svg>`;
}

// ---------------------------------------------------------------------------
// Thumbnail Lab layouts (additive; the classic layout above is unchanged).
// ---------------------------------------------------------------------------

/** Display stack used by every Lab layout (heavy grotesk, system fonts only). */
export const THUMBNAIL_DISPLAY_FONT = "Inter, 'Arial Black', 'Helvetica Neue', system-ui, sans-serif";
/** Average advance of an uppercase heavy glyph as a fraction of font size (layout estimate). */
export const THUMBNAIL_GLYPH_ADVANCE = 0.66;
/** Cap height as a fraction of font size for the display stack. */
export const THUMBNAIL_CAP_HEIGHT_RATIO = 0.72;
/** Default scrim opacity behind Lab text (raised by the Lab when contrast fails). */
export const DEFAULT_THUMBNAIL_SCRIM = 0.78;

/** A laid-out text run in output pixel space (used by Lab legibility checks). */
export interface ThumbnailTextBox {
  readonly role: "hook" | "kicker";
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly fontSize: number;
  /** Fill colour of the glyphs (hex). */
  readonly color: string;
}

export interface ThumbnailLayoutOverlay {
  readonly layoutId: ThumbnailLayoutId;
  readonly width: number;
  readonly height: number;
  /** Full overlay (scrims, accents and text). */
  readonly svg: string;
  /** Same overlay without glyphs: what the text actually sits on (for contrast sampling). */
  readonly backgroundSvg: string;
  readonly textBoxes: readonly ThumbnailTextBox[];
}

interface TextRun {
  readonly text: string;
  readonly x: number;
  readonly baseline: number;
  readonly fontSize: number;
  readonly color: string;
  readonly anchor: "start" | "middle";
  readonly role: "hook" | "kicker";
}

function estimateRunWidth(text: string, fontSize: number): number {
  return Math.ceil(text.length * fontSize * THUMBNAIL_GLYPH_ADVANCE);
}

function runToBox(run: TextRun): ThumbnailTextBox {
  const w = estimateRunWidth(run.text, run.fontSize);
  const x = run.anchor === "middle" ? run.x - w / 2 : run.x;
  return {
    role: run.role,
    text: run.text,
    x: Math.round(x),
    y: Math.round(run.baseline - run.fontSize * 0.8),
    w,
    h: Math.round(run.fontSize * 0.98),
    fontSize: run.fontSize,
    color: run.color
  };
}

function runToSvg(run: TextRun): string {
  const shadow = run.color.toLowerCase() === "#ffffff" ? ` filter="url(#labShadow)"` : "";
  return `<text x="${Math.round(run.x)}" y="${Math.round(run.baseline)}" text-anchor="${run.anchor}" fill="${run.color}" font-family="${THUMBNAIL_DISPLAY_FONT.replace(/"/g, "'")}" font-size="${run.fontSize}" font-weight="900" letter-spacing="-0.5"${shadow}>${escapeXml(run.text)}</text>`;
}

/** Largest font that fits `lines` into `availW × availH` (capped at `maxFont`). */
function fitFont(lines: readonly string[], availW: number, availH: number, maxFont: number, lineGap = 1.08): number {
  const longest = Math.max(1, ...lines.map((l) => l.length));
  const byW = Math.floor(availW / (longest * THUMBNAIL_GLYPH_ADVANCE));
  const byH = Math.floor(availH / (Math.max(1, lines.length) * lineGap));
  return Math.max(8, Math.min(maxFont, byW, byH));
}

function stackRuns(
  lines: readonly string[],
  opts: { x: number; top: number; fontSize: number; color: string; anchor: "start" | "middle"; role?: "hook" | "kicker"; lineGap?: number }
): TextRun[] {
  const gap = Math.round(opts.fontSize * (opts.lineGap ?? 1.08));
  return lines.map((text, i) => ({
    text,
    x: opts.x,
    baseline: Math.round(opts.top + opts.fontSize * 0.8 + i * gap),
    fontSize: opts.fontSize,
    color: opts.color,
    anchor: opts.anchor,
    role: opts.role ?? "hook"
  }));
}

const NUMBER_TOKEN_RE = /[$€£¥]?\d[\d,.]*(?:[%xX×+]|[kKmMbB]\b)?/;

/** Split a hook for the split-contrast layout ("A VS B", "A → B", "A / B", else word halves). */
export function splitContrastHook(hook: string): readonly [string, string] {
  const clean = hook.replace(/\s+/g, " ").trim();
  const m = clean.match(/^(.+?)\s*(?:\bvs\.?\b|\bversus\b|→|->|\/|\|)\s*(.+)$/i);
  if (m) return [m[1]!.trim(), m[2]!.trim()];
  const words = clean.split(" ");
  if (words.length < 2) return [clean, ""];
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(" "), words.slice(half).join(" ")];
}

/**
 * Builds one of the 7 Thumbnail Lab layouts at `width × height` (1280×720 landscape or
 * 1080×1920 vertical). Text never enters the lower-right 20 % × 18 % (YouTube timestamp).
 */
export function buildThumbnailLayoutOverlay(params: {
  readonly hook: string;
  readonly layoutId: ThumbnailLayoutId;
  readonly subtitle?: string;
  readonly accentColor?: string;
  readonly width?: number;
  readonly height?: number;
  /** 0..1 scrim opacity behind text (default 0.78). */
  readonly scrimOpacity?: number;
}): ThumbnailLayoutOverlay {
  const W = Math.round(params.width ?? THUMBNAIL_WIDTH);
  const H = Math.round(params.height ?? THUMBNAIL_HEIGHT);
  const vertical = H > W;
  const accent = sanitizeHexColor(params.accentColor);
  const scrim = Math.min(1, Math.max(0, params.scrimOpacity ?? DEFAULT_THUMBNAIL_SCRIM)).toFixed(3);
  const hook = String(params.hook ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  const kicker = String(params.subtitle ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  const layoutId = params.layoutId;
  if (!hook && layoutId !== "no-text") throw new Error(`Thumbnail layout ${layoutId} requires a non-empty hook`);

  const decor: string[] = [];
  const runs: TextRun[] = [];
  const white = "#FFFFFF";
  const ink = "#0b1020";
  const padX = Math.round(W * 0.06);
  const padY = Math.round(H * (vertical ? 0.06 : 0.09));
  // Text must stay out of x >= 0.8W && y >= 0.82H; columns are sized to stay left of 0.8W
  // or above 0.82H.
  const safeRight = Math.round(W * 0.8) - Math.round(W * 0.02);
  const safeBottom = Math.round(H * 0.82) - Math.round(H * 0.02);

  const leftScrim = (stopAt: number): void => {
    decor.push(
      `<linearGradient id="labLeft" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#050812" stop-opacity="${scrim}" /><stop offset="${Math.round(stopAt * 70)}%" stop-color="#050812" stop-opacity="${scrim}" /><stop offset="${Math.round(stopAt * 100)}%" stop-color="#050812" stop-opacity="0" /></linearGradient>`,
      `<rect x="0" y="0" width="${W}" height="${H}" fill="url(#labLeft)" />`
    );
  };
  const topScrim = (stopAt: number): void => {
    decor.push(
      `<linearGradient id="labTop" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#050812" stop-opacity="${scrim}" /><stop offset="${Math.round(stopAt * 70)}%" stop-color="#050812" stop-opacity="${scrim}" /><stop offset="${Math.round(stopAt * 100)}%" stop-color="#050812" stop-opacity="0" /></linearGradient>`,
      `<rect x="0" y="0" width="${W}" height="${H}" fill="url(#labTop)" />`
    );
  };

  switch (layoutId) {
    case "big-number-left": {
      const m = hook.match(NUMBER_TOKEN_RE);
      const big = m ? m[0] : hook.split(" ")[0]!;
      const rest = (m ? hook.replace(m[0], " ") : hook.split(" ").slice(1).join(" ")).replace(/\s+/g, " ").trim();
      const colW = vertical ? W - padX * 2 : Math.round(W * 0.56);
      const bigSize = fitFont([big], colW, H * (vertical ? 0.22 : 0.42), vertical ? 420 : 300, 1);
      const restLines = rest ? wrapThumbnailLines(rest, vertical ? 12 : 14, 2) : [];
      const restSize = restLines.length ? fitFont(restLines, colW, H * (vertical ? 0.14 : 0.3), Math.round(bigSize * 0.55)) : 0;
      if (vertical) topScrim(0.55);
      else leftScrim(0.72);
      const top = vertical ? padY + Math.round(H * 0.04) : Math.max(padY, Math.round((H - bigSize - restLines.length * restSize * 1.08) / 2) - Math.round(H * 0.06));
      runs.push(...stackRuns([big], { x: padX, top, fontSize: bigSize, color: white, anchor: "start", lineGap: 1 }));
      decor.push(`<rect x="${padX}" y="${top + Math.round(bigSize * 0.98)}" width="${Math.min(colW, estimateRunWidth(big, bigSize))}" height="${Math.max(6, Math.round(H * 0.012))}" rx="4" fill="${accent}" />`);
      if (restLines.length) {
        runs.push(...stackRuns(restLines, { x: padX, top: top + Math.round(bigSize * 1.08), fontSize: restSize, color: white, anchor: "start" }));
      }
      break;
    }
    case "subject-right-text-left": {
      const colW = vertical ? W - padX * 2 : Math.round(W * 0.5);
      const lines = wrapThumbnailLines(hook, vertical ? 10 : 11, 3);
      const size = fitFont(lines, colW, H * (vertical ? 0.3 : 0.62), vertical ? 190 : 150);
      if (vertical) topScrim(0.5);
      else leftScrim(0.62);
      const blockH = Math.round(lines.length * size * 1.08);
      const top = vertical ? padY + Math.round(H * 0.05) : Math.max(padY, Math.round((H - blockH) / 2));
      if (kicker) {
        const kSize = Math.max(18, Math.round(size * 0.32));
        decor.push(`<rect x="${padX}" y="${top - Math.round(kSize * 1.7)}" width="${estimateRunWidth(kicker, kSize) + 28}" height="${Math.round(kSize * 1.4)}" rx="6" fill="${accent}" />`);
        runs.push({ text: kicker, x: padX + 14, baseline: top - Math.round(kSize * 0.62), fontSize: kSize, color: ink, anchor: "start", role: "kicker" });
      }
      decor.push(`<rect x="${padX - Math.round(W * 0.018)}" y="${top}" width="${Math.max(6, Math.round(W * 0.008))}" height="${blockH}" rx="4" fill="${accent}" />`);
      runs.push(...stackRuns(lines, { x: padX, top, fontSize: size, color: white, anchor: "start" }));
      break;
    }
    case "split-contrast": {
      const [left, right] = splitContrastHook(hook);
      if (vertical) {
        decor.push(
          `<rect x="0" y="0" width="${W}" height="${Math.round(H / 2)}" fill="#050812" fill-opacity="${scrim}" />`,
          `<rect x="0" y="${Math.round(H / 2)}" width="${W}" height="${Math.round(H / 2)}" fill="${accent}" fill-opacity="0.22" />`,
          `<rect x="0" y="${Math.round(H / 2) - 6}" width="${W}" height="12" fill="${accent}" />`
        );
      } else {
        decor.push(
          `<rect x="0" y="0" width="${Math.round(W / 2)}" height="${H}" fill="#050812" fill-opacity="${scrim}" />`,
          `<rect x="${Math.round(W / 2)}" y="0" width="${Math.round(W / 2)}" height="${H}" fill="${accent}" fill-opacity="0.22" />`,
          `<rect x="${Math.round(W / 2) - 6}" y="0" width="12" height="${H}" fill="${accent}" />`
        );
      }
      const halves: Array<{ text: string; x: number; top: number; colW: number }> = vertical
        ? [
            { text: left, x: padX, top: padY, colW: W - padX * 2 },
            { text: right, x: padX, top: Math.round(H / 2) + padY, colW: W - padX * 2 }
          ]
        : [
            { text: left, x: padX, top: padY, colW: Math.round(W / 2) - padX * 2 },
            { text: right, x: Math.round(W / 2) + padX, top: padY, colW: safeRight - Math.round(W / 2) - padX }
          ];
      const sizes = halves.map((h) => (h.text ? fitFont(wrapThumbnailLines(h.text, 8, 2), h.colW, H * (vertical ? 0.2 : 0.42), vertical ? 170 : 130) : 0));
      const shared = Math.min(...sizes.filter((v) => v > 0), 999);
      for (const half of halves) {
        if (!half.text) continue;
        const lines = wrapThumbnailLines(half.text, 8, 2);
        // The right/bottom half carries a scrim chip so text never sits on raw frame pixels.
        const blockW = Math.max(...lines.map((l) => estimateRunWidth(l, shared)));
        const blockH = Math.round(lines.length * shared * 1.08);
        if (half !== halves[0]) {
          decor.push(`<rect x="${half.x - 16}" y="${half.top - 12}" width="${blockW + 32}" height="${blockH + 24}" rx="10" fill="#050812" fill-opacity="${scrim}" />`);
        }
        runs.push(...stackRuns(lines, { x: half.x, top: half.top, fontSize: shared, color: white, anchor: "start" }));
      }
      break;
    }
    case "center-hook": {
      const lines = wrapThumbnailLines(hook, vertical ? 9 : 16, 3);
      const size = fitFont(lines, W - padX * 2, H * (vertical ? 0.28 : 0.4), vertical ? 190 : 150);
      const blockH = Math.round(lines.length * size * 1.08);
      const top = Math.round((H - blockH) / 2) - (vertical ? Math.round(H * 0.08) : 0);
      const bandPad = Math.round(size * 0.35);
      decor.push(
        `<rect x="0" y="${top - bandPad}" width="${W}" height="${blockH + bandPad * 2}" fill="#050812" fill-opacity="${scrim}" />`,
        `<rect x="0" y="${top - bandPad}" width="${W}" height="${Math.max(6, Math.round(H * 0.01))}" fill="${accent}" />`,
        `<rect x="0" y="${top + blockH + bandPad - Math.max(6, Math.round(H * 0.01))}" width="${W}" height="${Math.max(6, Math.round(H * 0.01))}" fill="${accent}" />`
      );
      runs.push(...stackRuns(lines, { x: Math.round(W / 2), top, fontSize: size, color: white, anchor: "middle" }));
      break;
    }
    case "corner-stamp": {
      const lines = wrapThumbnailLines(hook, vertical ? 9 : 12, 2);
      const size = fitFont(lines, vertical ? W * 0.78 : W * 0.5, H * (vertical ? 0.18 : 0.34), vertical ? 170 : 130);
      const blockW = Math.max(...lines.map((l) => estimateRunWidth(l, size)));
      const blockH = Math.round(lines.length * size * 1.08);
      const stampPad = Math.round(size * 0.3);
      const x = padX;
      const top = padY + stampPad;
      // Axis-aligned stamp (rotation would push glyph boxes outside their measured rects).
      decor.push(
        `<rect x="${x - stampPad}" y="${top - stampPad}" width="${blockW + stampPad * 2}" height="${blockH + stampPad * 2}" rx="8" fill="${accent}" />`,
        `<rect x="${x - stampPad + 8}" y="${top - stampPad + 8}" width="${blockW + stampPad * 2 - 16}" height="${blockH + stampPad * 2 - 16}" rx="5" fill="none" stroke="${ink}" stroke-width="4" stroke-opacity="0.85" />`
      );
      runs.push(...stackRuns(lines, { x, top, fontSize: size, color: ink, anchor: "start" }));
      break;
    }
    case "arrow-reveal": {
      const lines = wrapThumbnailLines(hook, vertical ? 9 : 12, 2);
      const colW = vertical ? W - padX * 2 : Math.round(W * 0.52);
      const size = fitFont(lines, colW, H * (vertical ? 0.2 : 0.36), vertical ? 180 : 140);
      const blockW = Math.max(...lines.map((l) => estimateRunWidth(l, size)));
      const blockH = Math.round(lines.length * size * 1.08);
      const chip = Math.round(size * 0.25);
      decor.push(`<rect x="${padX - chip}" y="${padY - chip}" width="${blockW + chip * 2}" height="${blockH + chip * 2}" rx="12" fill="#050812" fill-opacity="${scrim}" />`);
      runs.push(...stackRuns(lines, { x: padX, top: padY, fontSize: size, color: white, anchor: "start" }));
      const sx = padX + Math.round(blockW * 0.6);
      const sy = padY + blockH + chip * 2;
      const tx = Math.round(W * (vertical ? 0.62 : 0.64));
      const ty = Math.round(H * (vertical ? 0.55 : 0.62));
      const stroke = Math.max(10, Math.round(W * 0.012));
      decor.push(
        `<path d="M ${sx} ${sy} Q ${sx} ${ty} ${tx - stroke * 3} ${ty}" fill="none" stroke="${accent}" stroke-width="${stroke}" stroke-linecap="round" filter="url(#labShadow)" />`,
        `<path d="M ${tx} ${ty} L ${tx - stroke * 4} ${ty - stroke * 2.4} L ${tx - stroke * 4} ${ty + stroke * 2.4} Z" fill="${accent}" />`,
        `<circle cx="${tx + stroke * 4}" cy="${ty}" r="${stroke * 3.2}" fill="none" stroke="${accent}" stroke-width="${Math.round(stroke * 0.6)}" />`
      );
      break;
    }
    case "no-text": {
      decor.push(
        `<radialGradient id="labVig" cx="50%" cy="50%" r="72%"><stop offset="60%" stop-color="#050812" stop-opacity="0" /><stop offset="100%" stop-color="#050812" stop-opacity="0.55" /></radialGradient>`,
        `<rect x="0" y="0" width="${W}" height="${H}" fill="url(#labVig)" />`
      );
      break;
    }
    default: {
      const exhaustive: never = layoutId;
      throw new Error(`Unknown thumbnail layout ${String(exhaustive)}`);
    }
  }

  // Keep text out of the lower-right timestamp zone: shift any offending run upward.
  const adjusted = runs.map((run) => {
    const box = runToBox(run);
    if (box.x + box.w > Math.round(W * 0.8) && box.y + box.h > Math.round(H * 0.82)) {
      const lift = box.y + box.h - safeBottom;
      return { ...run, baseline: run.baseline - lift };
    }
    return run;
  });

  const defs = `<filter id="labShadow" x="-8%" y="-8%" width="120%" height="130%"><feDropShadow dx="0" dy="5" stdDeviation="8" flood-color="#000000" flood-opacity="0.75" /></filter>`;
  const gradientDefs = decor.filter((d) => d.startsWith("<linearGradient") || d.startsWith("<radialGradient")).join("");
  const shapes = decor.filter((d) => !d.startsWith("<linearGradient") && !d.startsWith("<radialGradient")).join("\n    ");
  const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n    <defs>${defs}${gradientDefs}</defs>\n    ${shapes}`;
  const text = adjusted.map(runToSvg).join("\n    ");
  return {
    layoutId,
    width: W,
    height: H,
    svg: `${head}\n    ${text}\n  </svg>`,
    backgroundSvg: `${head}\n  </svg>`,
    textBoxes: adjusted.map(runToBox)
  };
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
