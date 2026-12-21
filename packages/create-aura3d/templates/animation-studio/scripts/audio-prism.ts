#!/usr/bin/env tsx
/**
 * audio-prism.ts — Audio-First Master Clock generator via Kiro Prism.
 *
 * Synthesizes narration lines via ElevenLabs (`/with-timestamps`) or Cartesia Sonic,
 * resolves reusable channel music stems (`assets/music-stems/<id>.{mp3,wav}`) or
 * generates on-demand Eleven Music beds (`$0.15/min`), verifies commercial `PAID_TIERS`
 * rights via `/admin/voice`, writes `dist/episodes/audio/beat-sheet.json`, and updates
 * `working.document.json` dialogue timing + `doc.duration` as the master clock.
 *
 * Usage:
 *   tsx scripts/audio-prism.ts [--document <doc.json>] [--out-dir <dir>]
 *     [--provider elevenlabs|cartesia] [--voice <voiceId>] [--model <modelId>]
 *     [--music-stem <id>] [--music-prompt "<prompt>"] [--procedural-bed <ScoreBedId>] [--gap-sec 0.35]
 *     [--fit-slots] [--allow-over-budget] [--dry-run] [--no-update-doc] [--allow-prototype-audio]
 *
 * Cost ledger (P3-WP-9): every voice/music call is estimated before it is sent (refused when
 * the estimate would exceed the remaining `episodeBudgetUsd` unless `--allow-over-budget`) and
 * recorded after it returns in `dist/episodes/cost/ledger.json`.
 *
 * `--fit-slots` (P3-WP-8): each take is fitted into the line's existing document window
 * (`startTime..endTime`, e.g. source-language timing kept by `localize`) — ≤ 5 % over → atempo;
 * else ≤ 2 glossary-safe Prism shortenings (re-synthesized); then atempo ≤ 1.15× with a 0.05 s
 * margin; else `RL014` (info) and the take is kept so `--repace` extends the shot.
 */

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { ScoreBedId } from "../src/episode-document.js";
import { isScoreBedId, synthScoreBed } from "../src/audio/score-beds.js";
import { hashSeed } from "../src/audio/prng.js";
import { remapTimeRefIds } from "../src/timing.js";
import { hasStoryboardTiming, retimeStoryboardShots } from "../src/storyboard-timing.js";
import type { EpisodeDocument } from "../src/episode-document.js";
import { encodeWavFloat32Stereo } from "./mix-broadcast.js";
import {
  createCostRecorder,
  defaultLedgerPath,
  prismCostHeaderUsd,
  roundUsd,
  type CostRecorder
} from "../src/cost-ledger.js";
import {
  atempoArgs,
  createPrismShortener,
  fitLineToSlot,
  scaleWordTimes,
  type FitSlotResult,
  type Shortener
} from "../src/audio/fit-to-slot.js";
import { maskGlossary, unmaskGlossary } from "./localize.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TEMPLATE_ROOT = resolve(__dirname, "..");

const DEFAULT_PRISM_BASE_URL = "https://prism.auraone.ai";
const DEFAULT_ELEVENLABS_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";
const DEFAULT_ELEVENLABS_MODEL_ID = "eleven_multilingual_v2";
const DEFAULT_CARTESIA_VOICE_ID = "a0e99841-438c-4a64-b679-ae501e7d6091";
const DEFAULT_CARTESIA_MODEL_ID = "sonic-2";

/** Commercial tiers eligible for monetized YouTube distribution via Kiro Prism. */
export const PAID_TIERS: ReadonlySet<string> = new Set([
  "payg",
  "starter",
  "creator",
  "pro",
  "scale",
  "business",
  "growing_business",
  "enterprise"
]);

export type VoiceProviderId = "elevenlabs" | "cartesia";

export interface WordTimestamp {
  readonly word: string;
  readonly startTime: number;
  readonly endTime: number;
}

export interface ElevenLabsCharAlignment {
  readonly characters: readonly string[];
  readonly character_start_times_seconds: readonly number[];
  readonly character_end_times_seconds: readonly number[];
}

export interface CartesiaWordTimestamps {
  readonly words: readonly string[];
  readonly start: readonly number[];
  readonly end: readonly number[];
}

export interface DialogueLineLike {
  readonly lineId: string;
  readonly speakerId: string;
  readonly text: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly audioFile?: string;
  readonly words?: readonly WordTimestamp[];
}

export type Vec3Like = readonly [number, number, number];

export interface ShotCameraRailLike {
  readonly from: Vec3Like;
  readonly to: Vec3Like;
  readonly lookAtFrom?: Vec3Like;
  readonly lookAtTo?: Vec3Like;
  readonly fovFrom?: number;
  readonly fovTo?: number;
  readonly ease?: "linear" | "smoothstep" | "ease-in-out";
}

export interface ShotPortraitCameraLike {
  readonly presetId?: string;
  readonly cameraSubject?: Vec3Like;
  readonly fov?: number;
  readonly rail?: ShotCameraRailLike;
}

export interface ShotSpecLike {
  readonly shotId: string;
  readonly presetId?: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly cameraSubject?: Vec3Like;
  readonly cameraRail?: ShotCameraRailLike;
  readonly cameraPortrait?: ShotPortraitCameraLike;
  readonly transitionIn?: "cut" | "fade" | "onetake-carry";
  readonly chapterTitle?: string;
  readonly [key: string]: unknown;
}

export interface BlockingBeatLike {
  readonly shotId: string;
  readonly clip?: string;
  readonly sweeping?: boolean;
  readonly waypoints?: ReadonlyArray<{ readonly time: number; readonly position: Vec3Like; readonly yaw: number }>;
  readonly [key: string]: unknown;
}

export interface CharacterBlockingLike {
  readonly characterId: string;
  readonly shots: readonly BlockingBeatLike[];
  readonly [key: string]: unknown;
}

export interface EpisodeDocumentLike {
  readonly id: string;
  readonly duration: number;
  readonly shots?: readonly ShotSpecLike[];
  readonly blocking?: readonly CharacterBlockingLike[];
  readonly dialogue?: {
    readonly language: string;
    readonly lines: readonly DialogueLineLike[];
  };
  readonly editorial?: {
    readonly composition?: string;
    readonly aspectRatios?: readonly ("16:9" | "9:16")[];
    readonly [key: string]: unknown;
  };
  readonly youtube?: {
    readonly format?: "short" | "long-form";
    readonly [key: string]: unknown;
  };
  readonly audioMaster?: {
    readonly voiceProvider?: VoiceProviderId;
    readonly voiceId?: string;
    readonly modelId?: string;
    readonly musicBedId?: string;
    readonly musicPrompt?: string;
    readonly targetLufs?: number;
    readonly truePeakDbtp?: number;
    readonly duckAttackMs?: number;
    readonly duckReleaseMs?: number;
  };
  /** Spend cap (USD) for paid provider calls on this episode (P3-WP-9). */
  readonly episodeBudgetUsd?: number;
  readonly [key: string]: unknown;
}

export type BroadcastFormat = "short" | "long-form";

export interface RepaceShotsOptions {
  readonly format?: BroadcastFormat;
  readonly minShotSec?: number;
  readonly maxShotSec?: number;
  readonly presetCycle?: readonly string[];
}

export interface ApplyBeatSheetOptions extends RepaceShotsOptions {
  readonly repace?: boolean;
}

export interface BroadcastBeatSheetLine {
  readonly lineId: string;
  readonly speakerId: string;
  readonly text: string;
  readonly audioFile: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationSec: number;
  readonly words: readonly WordTimestamp[];
  readonly provider: VoiceProviderId;
  readonly voiceId: string;
  readonly prismKey: string;
  readonly tier: string;
}

export interface MusicProvenance {
  readonly source: "stem-library" | "eleven-music" | "procedural";
  readonly stemId?: string;
  readonly prismKey?: string;
  readonly tier?: string;
  readonly paidTierVerified: boolean;
}

export interface BroadcastBeatSheet {
  readonly schema: "aura3d.beat-sheet/1.0";
  readonly episodeId: string;
  readonly generatedAt: string;
  readonly dryRun: boolean;
  readonly totalDurationSec: number;
  readonly totalCharacters: number;
  readonly estimatedCostUsd: number;
  readonly lines: readonly BroadcastBeatSheetLine[];
  readonly musicBedPath?: string;
  readonly musicBedId?: string;
  readonly musicPrompt?: string;
  readonly musicDurationSec?: number;
  readonly provenance: {
    readonly provider: VoiceProviderId;
    readonly prismKey: string;
    readonly tier: string;
    readonly paidTierVerified: boolean;
    readonly prototypeOverrideUsed?: boolean;
    readonly date: string;
    readonly musicProvenance?: MusicProvenance;
  };
  /** `--fit-slots` result per line (P3-WP-8). */
  readonly fitSlots?: readonly BeatSheetFitEntry[];
}

export interface BeatSheetFitEntry {
  readonly lineId: string;
  readonly action: FitSlotResult["action"];
  readonly slotSec: number;
  readonly atempo: number;
  readonly finalSec: number;
  readonly shortenAttempts: number;
  readonly takes: number;
  readonly textChanged: boolean;
  readonly advisory?: FitSlotResult["advisory"];
}

export interface AudioPrismOptions {
  readonly documentPath?: string;
  readonly outDir?: string;
  readonly provider?: VoiceProviderId;
  readonly voiceId?: string;
  readonly modelId?: string;
  readonly musicStem?: string;
  readonly musicPrompt?: string;
  /** $0 procedural score bed (`src/audio/score-beds.ts`); replaces stem/Eleven Music, no Prism music call. */
  readonly proceduralBed?: ScoreBedId;
  readonly gapSec?: number;
  readonly dryRun?: boolean;
  readonly updateDocument?: boolean;
  readonly repace?: boolean;
  readonly repaceOnly?: boolean;
  readonly format?: BroadcastFormat;
  readonly minShotSec?: number;
  readonly maxShotSec?: number;
  readonly allowPrototypeAudio?: boolean;
  readonly templateRoot?: string;
  readonly prismBaseUrl?: string;
  readonly env?: NodeJS.ProcessEnv;
  /** Fit each take into the line's document window (P3-WP-8). */
  readonly fitSlots?: boolean;
  /** Proceed even when a call's estimate exceeds the remaining `episodeBudgetUsd`. */
  readonly allowOverBudget?: boolean;
  /** Cost ledger recorder (default `dist/episodes/cost/ledger.json` under `templateRoot`). */
  readonly costRecorder?: CostRecorder;
  /** Line shortener for `--fit-slots` (default: Prism chat shortener, recorded in the ledger). */
  readonly shorten?: Shortener;
  /** ffmpeg runner for atempo re-timing (default: resolved ffmpeg binary). */
  readonly runFfmpeg?: (args: readonly string[]) => void;
  /** Audio duration probe (default: ffprobe). */
  readonly probeDuration?: (audioPath: string) => number;
}

export interface AudioPrismResult {
  readonly beatSheetPath: string;
  readonly beatSheet: BroadcastBeatSheet;
  readonly documentUpdated: boolean;
  readonly documentPath: string;
}

interface PrismVoicePoolKey {
  readonly id: string;
  readonly tier: string;
  readonly state: string;
  readonly remaining: number;
}

function roundSec(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 10_000) / 10_000;
}

/** Resolves `ffmpeg` or `ffprobe` via env override, `@ffmpeg-installer`, Homebrew, or PATH. */
export function resolveFfBinary(name: "ffmpeg" | "ffprobe"): string {
  const envKey = name === "ffmpeg" ? "FFMPEG_PATH" : "FFPROBE_PATH";
  const envVal = process.env[envKey];
  if (envVal && existsSync(envVal)) return envVal;

  const req = createRequire(import.meta.url);
  if (name === "ffmpeg") {
    for (const pkg of ["@ffmpeg-installer/ffmpeg", "ffmpeg-static"]) {
      try {
        const mod = req(pkg) as { path?: string; default?: string } | string;
        const candidate = typeof mod === "string" ? mod : (mod.path ?? mod.default);
        if (candidate && existsSync(candidate)) return candidate;
      } catch {
        // Not installed; continue lookup.
      }
    }
  } else {
    try {
      const mod = req("@ffprobe-installer/ffprobe") as { path?: string };
      if (mod.path && existsSync(mod.path)) return mod.path;
    } catch {
      // Not installed; continue lookup.
    }
  }

  for (const candidate of [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`]) {
    if (existsSync(candidate)) return candidate;
  }
  return name;
}

/** Returns true when a Kiro Prism voice pool tier grants commercial YouTube rights. */
export function isPaidTier(tier: string | undefined | null): boolean {
  if (!tier) return false;
  return PAID_TIERS.has(tier.trim().toLowerCase());
}

/**
 * Converts ElevenLabs character-level alignment arrays into clean word-level timestamps.
 * Groups consecutive non-whitespace characters into words with exact start/end boundaries.
 */
export function alignmentCharsToWords(
  alignment: ElevenLabsCharAlignment | null | undefined,
  timeOffsetSec = 0
): WordTimestamp[] {
  if (!alignment || !Array.isArray(alignment.characters) || alignment.characters.length === 0) {
    return [];
  }

  const chars = alignment.characters;
  const starts = Array.isArray(alignment.character_start_times_seconds)
    ? alignment.character_start_times_seconds
    : [];
  const ends = Array.isArray(alignment.character_end_times_seconds)
    ? alignment.character_end_times_seconds
    : [];

  const words: WordTimestamp[] = [];
  let currentWord = "";
  let wordStart = -1;
  let wordEnd = -1;

  const flush = (): void => {
    const trimmed = currentWord.trim();
    if (trimmed.length > 0) {
      const s = Number.isFinite(wordStart) && wordStart >= 0 ? wordStart : 0;
      const e = Number.isFinite(wordEnd) && wordEnd >= s ? wordEnd : s;
      words.push({
        word: trimmed,
        startTime: roundSec(s + timeOffsetSec),
        endTime: roundSec(e + timeOffsetSec)
      });
    }
    currentWord = "";
    wordStart = -1;
    wordEnd = -1;
  };

  for (let i = 0; i < chars.length; i += 1) {
    const ch = String(chars[i] ?? "");
    const cStart = Number(starts[i]);
    const cEnd = Number(ends[i]);

    if (/^\s*$/.test(ch)) {
      flush();
      continue;
    }

    if (currentWord.length === 0) {
      wordStart = Number.isFinite(cStart) ? cStart : wordEnd >= 0 ? wordEnd : 0;
    }
    currentWord += ch;
    if (Number.isFinite(cEnd)) {
      wordEnd = Math.max(wordEnd, cEnd);
    } else if (Number.isFinite(cStart)) {
      wordEnd = Math.max(wordEnd, cStart);
    }
  }
  flush();

  return words;
}

/**
 * Deterministic fallback word-timing distributor for `--dry-run` or raw-bytes TTS responses.
 * Distributes `durationSec` proportionally across word character lengths and punctuation pauses.
 */
export function estimateWordTimestamps(
  text: string,
  durationSec: number,
  timeOffsetSec = 0
): WordTimestamp[] {
  const tokens = String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];

  const safeDur = Math.max(0.1, Number.isFinite(durationSec) ? durationSec : 0.1);
  const weights = tokens.map((token) => {
    const base = Math.max(1, token.replace(/[^a-zA-Z0-9]/g, "").length);
    const pauseBonus = /[.!?]$/.test(token) ? 3 : /[,;:]$/.test(token) ? 1.5 : 0;
    return base + pauseBonus;
  });
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  const out: WordTimestamp[] = [];
  let cursor = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const share = (weights[i]! / totalWeight) * safeDur;
    const startTime = roundSec(timeOffsetSec + cursor);
    const endTime = roundSec(i === tokens.length - 1 ? timeOffsetSec + safeDur : timeOffsetSec + cursor + share);
    out.push({
      word: tokens[i]!,
      startTime,
      endTime: Math.max(startTime, endTime)
    });
    cursor += share;
  }
  return out;
}

/**
 * Extracts word-level timestamps from Cartesia Sonic timestamped payloads, or falls back
 * cleanly to proportional distribution when raw audio bytes lack inline timestamps.
 */
export function cartesiaTimestampsToWords(
  payload: unknown,
  text: string,
  durationSec: number,
  timeOffsetSec = 0
): WordTimestamp[] {
  if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    const wt = (obj.word_timestamps ?? obj) as Partial<CartesiaWordTimestamps>;
    if (Array.isArray(wt.words) && Array.isArray(wt.start) && Array.isArray(wt.end) && wt.words.length > 0) {
      const words: WordTimestamp[] = [];
      for (let i = 0; i < wt.words.length; i += 1) {
        const w = String(wt.words[i] ?? "").trim();
        if (!w) continue;
        const s = Number(wt.start[i] ?? 0);
        const e = Number(wt.end[i] ?? s);
        const startTime = roundSec((Number.isFinite(s) ? s : 0) + timeOffsetSec);
        const endTime = roundSec(Math.max(Number.isFinite(s) ? s : 0, Number.isFinite(e) ? e : s) + timeOffsetSec);
        words.push({ word: w, startTime, endTime });
      }
      if (words.length > 0) return words;
    }

    if (Array.isArray(obj.words)) {
      const words: WordTimestamp[] = [];
      for (const item of obj.words) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const w = String(rec.word ?? rec.text ?? "").trim();
        if (!w) continue;
        const s = Number(rec.start ?? rec.startTime ?? 0);
        const e = Number(rec.end ?? rec.endTime ?? s);
        words.push({
          word: w,
          startTime: roundSec((Number.isFinite(s) ? s : 0) + timeOffsetSec),
          endTime: roundSec(Math.max(Number.isFinite(s) ? s : 0, Number.isFinite(e) ? e : s) + timeOffsetSec)
        });
      }
      if (words.length > 0) return words;
    }
  }

  return estimateWordTimestamps(text, durationSec, timeOffsetSec);
}

/** Estimates speech duration in seconds for `--dry-run` planning (165 WPM + punctuation). */
export function estimateDryRunLineDurationSec(text: string): number {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return 0.9;
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const speaking = (wordCount / 165) * 60;
  const soft = (trimmed.match(/[,;:]/g) ?? []).length * 0.22;
  const hard = (trimmed.match(/[.!?]/g) ?? []).length * 0.38;
  return roundSec(Math.min(30, Math.max(0.9, speaking + soft + hard)));
}

/**
 * Estimates marginal USD cost for Kiro Prism TTS + optional Eleven Music generation.
 * Reusable channel stems cost `$0.00`; on-demand Eleven Music costs `$0.15/min`.
 */
export function estimateAudioPrismCost(params: {
  readonly totalCharacters: number;
  readonly provider: VoiceProviderId;
  readonly musicDurationSec?: number;
  readonly musicFromPrompt?: boolean;
}): number {
  const perCharRate = params.provider === "cartesia" ? 0.000045 : 0.0002;
  const ttsCost = Math.max(0, params.totalCharacters) * perCharRate;
  const musicCost =
    params.musicFromPrompt && (params.musicDurationSec ?? 0) > 0
      ? ((params.musicDurationSec ?? 0) / 60) * 0.15
      : 0;
  return Math.round((ttsCost + musicCost) * 10_000) / 10_000;
}

/** Per-call TTS estimate (USD) for one line of `characters` (same rates as {@link estimateAudioPrismCost}). */
export function estimateTtsLineUsd(characters: number, provider: VoiceProviderId): number {
  return roundUsd(Math.max(0, characters) * (provider === "cartesia" ? 0.000045 : 0.0002));
}

/** Per-call Eleven Music estimate (USD) for `durationSec` (`$0.15/min`, 10 s minimum length). */
export function estimateMusicUsd(durationSec: number): number {
  return roundUsd((Math.max(10, Math.min(300, durationSec)) / 60) * 0.15);
}

/** Resolves a reusable channel music stem ID from `assets/music-stems/<id>.{mp3,wav}`. */
export function resolveMusicStemPath(stemId: string, templateRoot: string = TEMPLATE_ROOT): string | null {
  const clean = String(stemId ?? "").trim();
  if (!clean) return null;

  if (isAbsolute(clean) && existsSync(clean)) return clean;

  const candidates = [
    resolve(templateRoot, clean),
    join(templateRoot, "assets", "music-stems", `${clean}.mp3`),
    join(templateRoot, "assets", "music-stems", `${clean}.wav`),
    join(templateRoot, "assets", "music-stems", clean),
    join(templateRoot, "public", "assets", "music-stems", `${clean}.mp3`),
    join(templateRoot, "public", "assets", "music-stems", `${clean}.wav`)
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Probes exact audio duration in seconds via `ffprobe`. */
export function probeAudioDurationSec(audioPath: string): number {
  const ffprobe = resolveFfBinary("ffprobe");
  const stdout = execFileSync(
    ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      audioPath
    ],
    { encoding: "utf8" }
  ).trim();
  const dur = Number(stdout);
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new Error(`Could not probe positive duration for audio file: ${audioPath}`);
  }
  return roundSec(dur);
}

const DEFAULT_REPACE_PRESETS: readonly string[] = [
  "establishing",
  "two-shot",
  "over-shoulder",
  "close-up",
  "medium",
  "tracking",
  "crane",
  "pan"
];

const CLAUSE_CONJUNCTIONS = new Set(["and", "but", "because", "while", "when", "until", "yet", "so", "then", "which", "that"]);

function lerpNum(a: number, b: number, t: number): number {
  return roundSec(a + (b - a) * t);
}

function lerpVec3(a: Vec3Like, b: Vec3Like, t: number): Vec3Like {
  return [lerpNum(a[0], b[0], t), lerpNum(a[1], b[1], t), lerpNum(a[2], b[2], t)];
}

function subInterpolateRail(rail: ShotCameraRailLike, u0: number, u1: number): ShotCameraRailLike {
  const c0 = Math.max(0, Math.min(1, u0));
  const c1 = Math.max(c0, Math.min(1, u1));
  return {
    from: lerpVec3(rail.from, rail.to, c0),
    to: lerpVec3(rail.from, rail.to, c1),
    ...(rail.lookAtFrom && rail.lookAtTo
      ? {
          lookAtFrom: lerpVec3(rail.lookAtFrom, rail.lookAtTo, c0),
          lookAtTo: lerpVec3(rail.lookAtFrom, rail.lookAtTo, c1)
        }
      : rail.lookAtFrom
        ? { lookAtFrom: rail.lookAtFrom, lookAtTo: rail.lookAtTo ?? rail.lookAtFrom }
        : {}),
    ...(typeof rail.fovFrom === "number" && typeof rail.fovTo === "number"
      ? { fovFrom: lerpNum(rail.fovFrom, rail.fovTo, c0), fovTo: lerpNum(rail.fovFrom, rail.fovTo, c1) }
      : typeof rail.fovFrom === "number"
        ? { fovFrom: rail.fovFrom, fovTo: rail.fovTo ?? rail.fovFrom }
        : {}),
    ease: rail.ease ?? "smoothstep"
  };
}

function buildSynthesizedRail(subject: Vec3Like, shotIndex: number, isPortrait: boolean): ShotCameraRailLike {
  const baseRadius = isPortrait ? 4.4 : 5.6;
  const height = subject[1] + (shotIndex % 3 === 0 ? 1.4 : shotIndex % 3 === 1 ? 0.6 : 1.0);
  const angle0 = ((shotIndex * 1.15) % (Math.PI * 2)) - Math.PI;
  const sweep = (shotIndex % 2 === 0 ? 1 : -1) * (isPortrait ? 0.24 : 0.32);
  const angle1 = angle0 + sweep;
  const r0 = baseRadius + (shotIndex % 2 === 0 ? 0.5 : -0.3);
  const r1 = baseRadius + (shotIndex % 2 === 0 ? -0.3 : 0.45);
  return {
    from: [
      roundSec(subject[0] + Math.sin(angle0) * r0),
      roundSec(height),
      roundSec(subject[2] + Math.cos(angle0) * r0)
    ],
    to: [
      roundSec(subject[0] + Math.sin(angle1) * r1),
      roundSec(height + (shotIndex % 2 === 0 ? -0.15 : 0.18)),
      roundSec(subject[2] + Math.cos(angle1) * r1)
    ],
    lookAtFrom: subject,
    lookAtTo: subject,
    fovFrom: isPortrait ? 52 : 44,
    fovTo: isPortrait ? 48 : 40,
    ease: "smoothstep"
  };
}

function inferBroadcastFormat(doc: EpisodeDocumentLike, explicitFormat?: BroadcastFormat): BroadcastFormat {
  if (explicitFormat) return explicitFormat;
  if (doc.youtube?.format === "short") return "short";
  if (doc.editorial?.composition === "ShortsVertical") return "short";
  const ratios = doc.editorial?.aspectRatios;
  if (Array.isArray(ratios) && ratios.length === 1 && ratios[0] === "9:16") return "short";
  return "long-form";
}

interface BreakCandidate {
  readonly time: number;
  readonly priority: number; // 3 = sentence end, 2 = clause break, 1 = word boundary
}

function collectDialogueBreakpoints(
  lines: readonly DialogueLineLike[],
  totalDuration: number
): BreakCandidate[] {
  const byTime = new Map<number, number>();
  const add = (t: number, priority: number): void => {
    const rt = roundSec(t);
    if (rt <= 0.05 || rt >= totalDuration - 0.05) return;
    const prev = byTime.get(rt) ?? 0;
    if (priority > prev) byTime.set(rt, priority);
  };

  for (let li = 0; li < lines.length; li += 1) {
    const line = lines[li]!;
    const lineStart = Math.max(0, Number(line.startTime) || 0);
    const lineEnd = Math.max(lineStart, Number(line.endTime) || lineStart);
    const nextLine = lines[li + 1];

    add(lineStart, 1);
    const lineBreak =
      nextLine && nextLine.startTime >= lineEnd
        ? (lineEnd + Math.min(nextLine.startTime, lineEnd + 0.35)) * 0.5
        : lineEnd;
    add(lineBreak, 3);

    const words =
      Array.isArray(line.words) && line.words.length > 0
        ? line.words
        : estimateWordTimestamps(line.text, Math.max(0.2, lineEnd - lineStart), lineStart);

    for (let wi = 0; wi < words.length; wi += 1) {
      const w = words[wi]!;
      const nextW = words[wi + 1];
      const cutTime = nextW && nextW.startTime >= w.endTime ? (w.endTime + nextW.startTime) * 0.5 : w.endTime;
      const token = w.word.trim();

      if (/[.!?]["”’')]*$/.test(token)) {
        add(cutTime, 3);
      } else if (/[,;:—–-]["”’')]*$/.test(token)) {
        add(cutTime, 2);
      } else if (nextW && CLAUSE_CONJUNCTIONS.has(nextW.word.trim().toLowerCase().replace(/[^a-z]/g, ""))) {
        add(cutTime, 2);
      } else {
        add(cutTime, 1);
      }
    }
  }

  return [...byTime.entries()]
    .map(([time, priority]) => ({ time, priority }))
    .sort((a, b) => a.time - b.time);
}

/**
 * Beat-to-Shot Auto-Repacer: aligns `doc.shots` strictly to sentence/clause dialogue beats
 * while enforcing YouTube pacing bounds (`1.8–3.5s` for Shorts, `4.0–8.0s` for Long-Form),
 * cycling distinct camera presets, preserving/interpolating `cameraRail`, `cameraPortrait`,
 * `chapterTitle`, and `blocking` references with zero gaps and zero overlaps.
 */
export function repaceShotsToDialogue<T extends EpisodeDocumentLike>(
  doc: T,
  options: RepaceShotsOptions = {}
): T {
  const format = inferBroadcastFormat(doc, options.format);
  const defaultMin = format === "short" ? 1.8 : 4.0;
  const defaultMax = format === "short" ? 3.5 : 8.0;
  const minShotSec = Math.max(0.5, Number.isFinite(options.minShotSec) ? (options.minShotSec as number) : defaultMin);
  const maxShotSec = Math.max(minShotSec, Number.isFinite(options.maxShotSec) ? (options.maxShotSec as number) : defaultMax);
  const targetShotSec = (minShotSec + maxShotSec) * 0.5;
  const presetCycle =
    options.presetCycle && options.presetCycle.length > 0 ? options.presetCycle : DEFAULT_REPACE_PRESETS;

  const lines = doc.dialogue?.lines ?? [];
  const origShots = Array.isArray(doc.shots) ? [...doc.shots].sort((a, b) => a.startTime - b.startTime) : [];
  const lastLineEnd = lines.reduce((m, l) => Math.max(m, Number(l.endTime) || 0), 0);
  const lastShotEnd = origShots.reduce((m, s) => Math.max(m, Number(s.endTime) || 0), 0);
  const totalDuration = roundSec(Math.max(doc.duration || 0, lastLineEnd, lastShotEnd));
  if (totalDuration <= 0) return doc;

  const EPS = 1e-4;
  const isFeasibleRemaining = (rem: number): boolean => {
    if (rem <= EPS) return true;
    if (rem < minShotSec - EPS) return false;
    const minCount = Math.ceil((rem - EPS) / maxShotSec);
    const maxCount = Math.floor((rem + EPS) / minShotSec);
    return minCount <= maxCount;
  };

  const candidates = collectDialogueBreakpoints(lines, totalDuration);
  const boundaries: number[] = [0];
  let cur = 0;

  while (totalDuration - cur > maxShotSec + EPS) {
    const lo = cur + minShotSec;
    const hi = Math.min(cur + maxShotSec, totalDuration - minShotSec);
    if (hi < lo - EPS) {
      // Total remaining span cannot be split without violating minShotSec; split evenly in two.
      boundaries.push(roundSec(cur + (totalDuration - cur) * 0.5));
      break;
    }

    const feasibleCandidates = candidates.filter(
      (c) => c.time >= lo - EPS && c.time <= hi + EPS && isFeasibleRemaining(totalDuration - c.time)
    );

    let chosen: number;
    if (feasibleCandidates.length > 0) {
      const ideal = cur + targetShotSec;
      feasibleCandidates.sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        return Math.abs(a.time - ideal) - Math.abs(b.time - ideal);
      });
      chosen = roundSec(Math.max(lo, Math.min(hi, feasibleCandidates[0]!.time)));
    } else {
      // Fallback: pick balanced cut strictly within [lo, hi] that keeps remaining duration feasible.
      const remaining = totalDuration - cur;
      const desiredShots = Math.max(2, Math.round(remaining / targetShotSec));
      const evenCut = cur + remaining / desiredShots;
      const probePoints = [
        Math.max(lo, Math.min(hi, evenCut)),
        Math.max(lo, Math.min(hi, cur + targetShotSec)),
        (lo + hi) * 0.5,
        lo,
        hi
      ];
      const validProbe = probePoints.find((t) => isFeasibleRemaining(totalDuration - t));
      chosen = roundSec(validProbe ?? Math.max(lo, Math.min(hi, evenCut)));
    }

    if (chosen <= cur + EPS) break;
    boundaries.push(chosen);
    cur = chosen;
  }

  boundaries.push(totalDuration);

  // Map original chapter titles to their exact nearest repaced shot without dropping or duplicating.
  const chapterByShotIndex = new Map<number, string>();
  for (const src of origShots) {
    if (!src.chapterTitle || src.chapterTitle.trim().length === 0) continue;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < boundaries.length - 1; i += 1) {
      const dist = Math.abs(boundaries[i]! - src.startTime);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (!chapterByShotIndex.has(bestIdx)) {
      chapterByShotIndex.set(bestIdx, src.chapterTitle.trim());
    }
  }

  const findOverlappingSource = (start: number, end: number): ShotSpecLike | undefined => {
    if (origShots.length === 0) return undefined;
    const mid = (start + end) * 0.5;
    return (
      origShots.find((s) => mid >= s.startTime && mid <= s.endTime) ??
      origShots.reduce((best, s) =>
        Math.abs((s.startTime + s.endTime) * 0.5 - mid) < Math.abs((best.startTime + best.endTime) * 0.5 - mid)
          ? s
          : best
      )
    );
  };

  const newShots: ShotSpecLike[] = [];
  const sourceShotIdByNewShotId = new Map<string, string>();
  let prevPreset = "";

  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const startTime = i === 0 ? 0 : newShots[i - 1]!.endTime;
    const endTime = i === boundaries.length - 2 ? totalDuration : roundSec(boundaries[i + 1]!);
    const src = findOverlappingSource(startTime, endTime);
    const shotId = `shot-${String(i + 1).padStart(2, "0")}`;
    if (src?.shotId) {
      sourceShotIdByNewShotId.set(shotId, src.shotId);
    }

    let presetId = presetCycle[i % presetCycle.length]!;
    if (i === 0 && src?.presetId && presetCycle.includes(src.presetId)) {
      presetId = src.presetId;
    }
    if (presetId === prevPreset && presetCycle.length > 1) {
      presetId = presetCycle[(presetCycle.indexOf(presetId) + 1) % presetCycle.length]!;
    }
    prevPreset = presetId;

    const subject: Vec3Like = src?.cameraSubject ?? [0, 1.2, 0];
    const srcSpan = src ? Math.max(1e-3, src.endTime - src.startTime) : 1;
    const u0 = src ? (startTime - src.startTime) / srcSpan : 0;
    const u1 = src ? (endTime - src.startTime) / srcSpan : 1;

    const cameraRail: ShotCameraRailLike = src?.cameraRail
      ? subInterpolateRail(src.cameraRail, u0, u1)
      : buildSynthesizedRail(subject, i, false);

    const cameraPortrait: ShotPortraitCameraLike | undefined = src?.cameraPortrait
      ? {
          ...src.cameraPortrait,
          presetId: src.cameraPortrait.presetId ?? presetId,
          cameraSubject: src.cameraPortrait.cameraSubject ?? subject,
          ...(src.cameraPortrait.rail ? { rail: subInterpolateRail(src.cameraPortrait.rail, u0, u1) } : {})
        }
      : format === "short"
        ? {
            presetId,
            cameraSubject: subject,
            fov: 50,
            rail: buildSynthesizedRail(subject, i, true)
          }
        : undefined;

    const chapterTitle = chapterByShotIndex.get(i);
    newShots.push({
      shotId,
      presetId,
      startTime,
      endTime,
      cameraSubject: subject,
      cameraRail,
      ...(cameraPortrait ? { cameraPortrait } : {}),
      transitionIn: i === 0 ? (src?.transitionIn ?? "cut") : "cut",
      ...(chapterTitle ? { chapterTitle } : {})
    });
  }

  // Remap character blocking shot references onto the newly repaced shotIds so validation stays 100% green.
  const origBlocking: readonly CharacterBlockingLike[] | undefined = doc.blocking;
  let nextBlocking: readonly CharacterBlockingLike[] | undefined = origBlocking;
  if (origBlocking && origBlocking.length > 0) {
    nextBlocking = origBlocking.map((charBlock) => {
      const byOldShotId = new Map<string, BlockingBeatLike>();
      for (const beat of charBlock.shots) {
        byOldShotId.set(beat.shotId, beat);
      }
      const fallbackBeat = charBlock.shots[0];
      const remappedBeats: BlockingBeatLike[] = newShots
        .map((newShot) => {
          const oldId = sourceShotIdByNewShotId.get(newShot.shotId);
          const matched = (oldId ? byOldShotId.get(oldId) : undefined) ?? fallbackBeat;
          if (!matched) return null;
          const rawWaypoints = matched.waypoints;
          const remappedWaypoints =
            rawWaypoints && rawWaypoints.length > 0
              ? rawWaypoints.map((wp, idx, arr) => ({
                  ...wp,
                  time:
                    arr.length === 1
                      ? newShot.startTime
                      : roundSec(newShot.startTime + (idx / (arr.length - 1)) * (newShot.endTime - newShot.startTime))
                }))
              : undefined;
          return {
            ...matched,
            shotId: newShot.shotId,
            ...(remappedWaypoints ? { waypoints: remappedWaypoints } : {})
          };
        })
        .filter((b): b is BlockingBeatLike => b !== null);

      return {
        ...charBlock,
        shots: remappedBeats
      };
    });
  }

  // Relative timing (P3-WP-4): refs to the old shot ids follow the re-cut shots — `with` the
  // first piece cut from that shot, `after` the last — and dangling refs are frozen to absolute.
  const firstNewByOld = new Map<string, string>();
  const lastNewByOld = new Map<string, string>();
  for (const newShot of newShots) {
    const oldId = sourceShotIdByNewShotId.get(newShot.shotId);
    if (!oldId) continue;
    if (!firstNewByOld.has(oldId)) firstNewByOld.set(oldId, newShot.shotId);
    lastNewByOld.set(oldId, newShot.shotId);
  }
  const repaced = {
    ...doc,
    duration: totalDuration,
    shots: newShots,
    ...(nextBlocking ? { blocking: nextBlocking } : {})
  };
  return remapTimeRefIds(repaced as unknown as EpisodeDocument, firstNewByOld, lastNewByOld) as unknown as typeof repaced;
}

/**
 * Pure immutable transformer: applies an Audio-First `BroadcastBeatSheet` onto an
 * `EpisodeDocument`, updating every dialogue line's `startTime`, `endTime`, `words`,
 * and `audioFile`, expanding `doc.duration`, and auto-repacing shots to dialogue beats
 * when `options.repace !== false`.
 */
export function applyBeatSheetToDocument<T extends EpisodeDocumentLike>(
  doc: T,
  beatSheet: BroadcastBeatSheet,
  options: ApplyBeatSheetOptions = {}
): T {
  const byId = new Map<string, BroadcastBeatSheetLine>();
  for (const line of beatSheet.lines) {
    byId.set(line.lineId, line);
  }

  const existingLines = doc.dialogue?.lines ?? [];
  const nextLines: DialogueLineLike[] = existingLines.map((line) => {
    const matched = byId.get(line.lineId);
    if (!matched) return line;
    return {
      ...line,
      text: matched.text,
      startTime: matched.startSec,
      endTime: matched.endSec,
      audioFile: matched.audioFile,
      words: matched.words
    };
  });

  const nextDuration = roundSec(Math.max(doc.duration, beatSheet.totalDurationSec));
  let nextShots = doc.shots;
  if (Array.isArray(doc.shots) && doc.shots.length > 0 && nextDuration > doc.duration) {
    const sorted = [...doc.shots];
    const lastIdx = sorted.length - 1;
    const last = sorted[lastIdx]!;
    if (last.endTime < nextDuration) {
      sorted[lastIdx] = { ...last, endTime: nextDuration };
      nextShots = sorted;
    }
  }

  const updated: T = {
    ...doc,
    duration: nextDuration,
    ...(nextShots ? { shots: nextShots } : {}),
    dialogue: {
      language: doc.dialogue?.language ?? "en",
      lines: nextLines
    }
  };

  if (options.repace !== false && nextLines.length > 0) {
    // Storyboarded episodes know which words each shot belongs to: move the shots, never re-cut.
    if (hasStoryboardTiming(updated as unknown as EpisodeDocument)) {
      return retimeStoryboardShots(updated as unknown as EpisodeDocument) as unknown as T;
    }
    return repaceShotsToDialogue(updated, options);
  }
  return updated;
}

async function fetchPrismVoicePool(
  baseUrl: string,
  apiKey: string,
  provider: VoiceProviderId
): Promise<PrismVoicePoolKey[]> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/admin/voice`, {
    headers: { Authorization: `Bearer ${apiKey}` }
  });
  if (!res.ok) {
    throw new Error(`Kiro Prism /admin/voice returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    providers?: Array<{
      provider?: string;
      keys?: Array<{ id?: string; tier?: string; state?: string; remaining?: number }>;
    }>;
  };
  const match = data.providers?.find((p) => p.provider?.toLowerCase() === provider);
  return (match?.keys ?? [])
    .filter((k): k is { id: string; tier?: string; state?: string; remaining?: number } => typeof k.id === "string")
    .map((k) => ({
      id: k.id,
      tier: k.tier ?? "unknown",
      state: k.state ?? "unknown",
      remaining: typeof k.remaining === "number" ? k.remaining : 0
    }));
}

async function synthesizeElevenLabsLine(params: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly voiceId: string;
  readonly modelId: string;
  readonly text: string;
  readonly outFile: string;
}): Promise<{ prismKey: string; alignment: ElevenLabsCharAlignment | null; costUsd: number | null }> {
  const endpoint = `${params.baseUrl.replace(/\/$/, "")}/v1/voice/elevenlabs/v1/text-to-speech/${encodeURIComponent(params.voiceId)}/with-timestamps?output_format=mp3_44100_128`;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        text: params.text,
        model_id: params.modelId,
        voice_settings: {
          stability: 0.55,
          similarity_boost: 0.75,
          style: 0.15,
          use_speaker_boost: true
        }
      })
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (res.ok && contentType.includes("json")) {
      const payload = (await res.json()) as {
        audio_base64?: string;
        alignment?: ElevenLabsCharAlignment;
        normalized_alignment?: ElevenLabsCharAlignment;
      };
      if (typeof payload.audio_base64 === "string" && payload.audio_base64.length > 0) {
        mkdirSync(dirname(params.outFile), { recursive: true });
        writeFileSync(params.outFile, Buffer.from(payload.audio_base64, "base64"));
        return {
          prismKey: res.headers.get("x-prism-voice-key") ?? "unknown",
          alignment: payload.alignment ?? payload.normalized_alignment ?? null,
          costUsd: prismCostHeaderUsd(res.headers)
        };
      }
    }
    const errBody = (await res.text()).slice(0, 200);
    if (attempt === 5) {
      throw new Error(`ElevenLabs /with-timestamps failed (${res.status}): ${errBody}`);
    }
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw new Error("ElevenLabs TTS exhausted retries");
}

async function synthesizeCartesiaLine(params: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly voiceId: string;
  readonly modelId: string;
  readonly text: string;
  readonly outFile: string;
}): Promise<{ prismKey: string; rawTimestamps: unknown; costUsd: number | null }> {
  const endpoint = `${params.baseUrl.replace(/\/$/, "")}/v1/voice/cartesia/tts/bytes`;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        "Content-Type": "application/json",
        "Cartesia-Version": "2024-11-13"
      },
      body: JSON.stringify({
        model_id: params.modelId,
        transcript: params.text,
        voice: { mode: "id", id: params.voiceId },
        output_format: {
          container: "mp3",
          bit_rate: 128000,
          sample_rate: 44100
        },
        add_timestamps: true
      })
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (res.ok && contentType.startsWith("audio/")) {
      mkdirSync(dirname(params.outFile), { recursive: true });
      writeFileSync(params.outFile, Buffer.from(await res.arrayBuffer()));
      const tsHeader = res.headers.get("x-cartesia-timestamps");
      let parsedTs: unknown = null;
      if (tsHeader) {
        try {
          parsedTs = JSON.parse(tsHeader);
        } catch {
          parsedTs = null;
        }
      }
      return {
        prismKey: res.headers.get("x-prism-voice-key") ?? "unknown",
        rawTimestamps: parsedTs,
        costUsd: prismCostHeaderUsd(res.headers)
      };
    }
    if (res.ok && contentType.includes("json")) {
      const payload = (await res.json()) as {
        audio_base64?: string;
        audio?: string;
        word_timestamps?: unknown;
      };
      const b64 = payload.audio_base64 ?? payload.audio;
      if (typeof b64 === "string" && b64.length > 0) {
        mkdirSync(dirname(params.outFile), { recursive: true });
        writeFileSync(params.outFile, Buffer.from(b64, "base64"));
        return {
          prismKey: res.headers.get("x-prism-voice-key") ?? "unknown",
          rawTimestamps: payload.word_timestamps ?? payload,
          costUsd: prismCostHeaderUsd(res.headers)
        };
      }
    }
    const errBody = (await res.text()).slice(0, 200);
    if (attempt === 5) {
      throw new Error(`Cartesia /tts/bytes failed (${res.status}): ${errBody}`);
    }
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw new Error("Cartesia TTS exhausted retries");
}

async function generateElevenMusicBed(params: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly prompt: string;
  readonly durationSec: number;
  readonly outFile: string;
}): Promise<{ prismKey: string; costUsd: number | null }> {
  const endpoint = `${params.baseUrl.replace(/\/$/, "")}/v1/voice/elevenlabs/v1/music?output_format=mp3_44100_128`;
  const musicLengthMs = Math.max(10_000, Math.min(300_000, Math.round(params.durationSec * 1000)));
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt: `${params.prompt.trim()}. Instrumental only, no vocals.`.slice(0, 2000),
        music_length_ms: musicLengthMs
      })
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (res.ok && contentType.startsWith("audio/")) {
      mkdirSync(dirname(params.outFile), { recursive: true });
      writeFileSync(params.outFile, Buffer.from(await res.arrayBuffer()));
      return { prismKey: res.headers.get("x-prism-voice-key") ?? "unknown", costUsd: prismCostHeaderUsd(res.headers) };
    }
    const errBody = (await res.text()).slice(0, 200);
    if (attempt === 5) {
      throw new Error(`Eleven Music failed (${res.status}): ${errBody}`);
    }
    await new Promise((r) => setTimeout(r, 3000 * attempt));
  }
  throw new Error("Eleven Music exhausted retries");
}

/** Proper nouns kept verbatim when `--fit-slots` shortens a line (cast, speakers, source, brand). */
export function audioGlossaryTerms(doc: EpisodeDocumentLike): string[] {
  const terms = new Set<string>();
  const assets = doc.assets as { characters?: readonly { id?: unknown }[] } | undefined;
  for (const c of assets?.characters ?? []) if (typeof c.id === "string") terms.add(c.id);
  for (const l of doc.dialogue?.lines ?? []) if (l.speakerId) terms.add(l.speakerId);
  const source = doc.sourcePayload as { name?: unknown; installCommand?: unknown } | undefined;
  if (typeof source?.name === "string") terms.add(source.name);
  if (typeof source?.installCommand === "string") terms.add(source.installCommand);
  const brand = doc.editorial?.brandTitle;
  if (typeof brand === "string") terms.add(brand);
  terms.delete("narrator");
  return [...terms].filter((t) => t.trim().length >= 2);
}

/**
 * Main programmatic runner for Kiro Prism Audio-First Master Clock synthesis.
 * In `--dry-run` mode, makes zero network calls while writing the planned `beat-sheet.json`.
 */
export async function runAudioPrism(options: AudioPrismOptions = {}): Promise<AudioPrismResult> {
  const templateRoot = resolve(options.templateRoot ?? TEMPLATE_ROOT);
  const env = options.env ?? process.env;
  const documentPath = resolve(
    options.documentPath ?? join(templateRoot, "dist", "scene", "working.document.json")
  );
  const outDir = resolve(options.outDir ?? join(templateRoot, "dist", "episodes", "audio"));
  const linesDir = join(outDir, "lines");
  const musicDir = join(outDir, "music");
  const dryRun = Boolean(options.dryRun);
  const updateDocument = options.updateDocument !== false;
  const allowPrototypeAudio = Boolean(options.allowPrototypeAudio);
  const gapSec = Number.isFinite(options.gapSec) && (options.gapSec ?? 0) >= 0 ? (options.gapSec as number) : 0.35;

  if (!existsSync(documentPath)) {
    throw new Error(`EpisodeDocument not found: ${documentPath}`);
  }
  const doc = JSON.parse(readFileSync(documentPath, "utf8")) as EpisodeDocumentLike;
  const docLines = doc.dialogue?.lines ?? [];

  const provider: VoiceProviderId = options.provider ?? doc.audioMaster?.voiceProvider ?? "elevenlabs";
  const voiceId =
    options.voiceId ??
    doc.audioMaster?.voiceId ??
    (provider === "cartesia" ? DEFAULT_CARTESIA_VOICE_ID : DEFAULT_ELEVENLABS_VOICE_ID);
  const modelId =
    options.modelId ??
    doc.audioMaster?.modelId ??
    (provider === "cartesia" ? DEFAULT_CARTESIA_MODEL_ID : DEFAULT_ELEVENLABS_MODEL_ID);
  const musicStem = options.musicStem ?? doc.audioMaster?.musicBedId;
  const musicPrompt = options.musicPrompt ?? doc.audioMaster?.musicPrompt;
  const baseUrl = options.prismBaseUrl ?? env.PRISM_BASE_URL ?? DEFAULT_PRISM_BASE_URL;
  const today = new Date().toISOString().slice(0, 10);

  const totalCharacters = docLines.reduce((acc, l) => acc + String(l.text ?? "").length, 0);
  const plannedMusicDur = Math.max(doc.duration || 30, 15);
  const proceduralBed = options.proceduralBed;
  if (proceduralBed !== undefined && !isScoreBedId(proceduralBed)) {
    throw new Error(`Invalid --procedural-bed "${String(proceduralBed)}".`);
  }
  const resolvedStem = !proceduralBed && musicStem ? resolveMusicStemPath(musicStem, templateRoot) : null;
  const usePromptMusic = !proceduralBed && !resolvedStem && Boolean(musicPrompt && musicPrompt.trim().length > 0);
  const proceduralBedPath = proceduralBed ? join(musicDir, `procedural-${proceduralBed}.wav`) : null;
  const writeProceduralBed = (durationSec: number): number => {
    const dur = Math.max(1, durationSec);
    const pcm = synthScoreBed(proceduralBed!, dur, { seed: hashSeed(`${doc.id}:${proceduralBed}`), sampleRate: 48_000 });
    mkdirSync(musicDir, { recursive: true });
    writeFileSync(proceduralBedPath!, encodeWavFloat32Stereo(pcm, 48_000));
    return roundSec(pcm.length / 2 / 48_000);
  };
  const proceduralProvenance: MusicProvenance = { source: "procedural", paidTierVerified: true };

  const recorder =
    options.costRecorder ??
    createCostRecorder({
      ledgerPath: defaultLedgerPath(templateRoot),
      budgetUsd: doc.episodeBudgetUsd,
      allowOverBudget: options.allowOverBudget
    });
  const probe = options.probeDuration ?? probeAudioDurationSec;
  const runFfmpeg =
    options.runFfmpeg ??
    ((args: readonly string[]): void => {
      execFileSync(resolveFfBinary("ffmpeg"), [...args], { stdio: "pipe" });
    });
  const fitSlots = Boolean(options.fitSlots);
  const fitEntries: BeatSheetFitEntry[] = [];
  const glossaryTermList = audioGlossaryTerms(doc);
  const glossary = {
    mask: (t: string) => maskGlossary(t, glossaryTermList),
    unmask: unmaskGlossary
  };
  const slotOf = (line: DialogueLineLike): number => roundSec((Number(line.endTime) || 0) - (Number(line.startTime) || 0));
  const pushFit = (line: DialogueLineLike, r: FitSlotResult): void => {
    fitEntries.push({
      lineId: line.lineId,
      action: r.action,
      slotSec: r.slotSec,
      atempo: r.atempo,
      finalSec: r.finalSec,
      shortenAttempts: r.shortenAttempts,
      takes: r.takes.length,
      textChanged: r.text !== line.text,
      ...(r.advisory ? { advisory: r.advisory } : {})
    });
  };

  mkdirSync(outDir, { recursive: true });

  if (dryRun) {
    let cursorSec = docLines.length > 0 ? Math.max(0, Math.min(docLines[0]!.startTime ?? 0, 1.0)) : 0;
    const plannedLines: BroadcastBeatSheetLine[] = [];

    for (let i = 0; i < docLines.length; i += 1) {
      const line = docLines[i]!;
      let dur = estimateDryRunLineDurationSec(line.text);
      let text = line.text;
      if (fitSlots && slotOf(line) > 0) {
        // Dry-run never calls Prism: the ladder runs on estimates without the shorten step.
        const r = await fitLineToSlot(
          { lineId: line.lineId, text, slotSec: slotOf(line), takeSec: dur },
          { measure: async (t) => estimateDryRunLineDurationSec(t) }
        );
        pushFit(line, r);
        text = r.text;
        dur = r.finalSec;
      }
      const startSec = roundSec(fitSlots ? Math.max(cursorSec, Number(line.startTime) || 0) : cursorSec);
      const endSec = roundSec(startSec + dur);
      const audioFile = join(linesDir, `${line.lineId}.mp3`);
      plannedLines.push({
        lineId: line.lineId,
        speakerId: line.speakerId,
        text,
        audioFile,
        startSec,
        endSec,
        durationSec: dur,
        words: estimateWordTimestamps(text, dur, startSec),
        provider,
        voiceId,
        prismKey: "dry-run",
        tier: "dry-run"
      });
      cursorSec = endSec + (i < docLines.length - 1 ? gapSec : 0.5);
    }

    const totalDurationSec = roundSec(
      Math.max(doc.duration || 0, plannedLines.length > 0 ? plannedLines[plannedLines.length - 1]!.endSec + 0.5 : 0)
    );
    const estimatedCostUsd = estimateAudioPrismCost({
      totalCharacters,
      provider,
      musicDurationSec: totalDurationSec || plannedMusicDur,
      musicFromPrompt: usePromptMusic
    });

    const dryProceduralDur = proceduralBed ? writeProceduralBed(totalDurationSec || plannedMusicDur) : undefined;
    const beatSheet: BroadcastBeatSheet = {
      schema: "aura3d.beat-sheet/1.0",
      episodeId: doc.id,
      generatedAt: new Date().toISOString(),
      dryRun: true,
      totalDurationSec,
      totalCharacters,
      estimatedCostUsd,
      lines: plannedLines,
      ...(fitSlots ? { fitSlots: fitEntries } : {}),
      ...(proceduralBedPath
        ? { musicBedPath: proceduralBedPath, musicDurationSec: dryProceduralDur }
        : resolvedStem
        ? { musicBedPath: resolvedStem, musicBedId: musicStem, musicDurationSec: totalDurationSec }
        : usePromptMusic
          ? {
              musicBedPath: join(musicDir, "bed.mp3"),
              musicPrompt,
              musicDurationSec: totalDurationSec || plannedMusicDur
            }
          : {}),
      provenance: {
        provider,
        prismKey: "dry-run",
        tier: "dry-run",
        paidTierVerified: false,
        date: today,
        ...(proceduralBedPath
          ? { musicProvenance: proceduralProvenance }
          : resolvedStem
          ? {
              musicProvenance: {
                source: "stem-library",
                stemId: musicStem,
                paidTierVerified: true
              }
            }
          : usePromptMusic
            ? {
                musicProvenance: {
                  source: "eleven-music",
                  prismKey: "dry-run",
                  tier: "dry-run",
                  paidTierVerified: false
                }
              }
            : {})
      }
    };

    const beatSheetPath = join(outDir, "beat-sheet.json");
    writeFileSync(beatSheetPath, `${JSON.stringify(beatSheet, null, 2)}\n`);
    return {
      beatSheetPath,
      beatSheet,
      documentUpdated: false,
      documentPath
    };
  }

  // Live synthesis via Kiro Prism (API key is never logged).
  const apiKey = env.PRISM_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) {
    throw new Error("PRISM_API_KEY is not set. Pass --dry-run for offline planning or export PRISM_API_KEY.");
  }

  const poolKeys = await fetchPrismVoicePool(baseUrl, apiKey, provider);
  const tierByKey = new Map<string, string>();
  for (const k of poolKeys) {
    tierByKey.set(k.id, k.tier);
  }
  const hasAnyPaidKey = poolKeys.some((k) => k.state === "ok" && k.remaining > 0 && isPaidTier(k.tier));
  if (!hasAnyPaidKey && !allowPrototypeAudio) {
    throw new Error(
      `PAID_TIER_REQUIRED: Kiro Prism /admin/voice reports zero active paid-tier keys for provider "${provider}". ` +
        `Commercial YouTube audio requires a paid tier (${[...PAID_TIERS].join(", ")}), or pass --allow-prototype-audio for non-broadcast local smoke tests.`
    );
  }

  // Pre-flight: refuse the whole run up front when its estimate already exceeds the budget,
  // so a capped episode is not left with half its lines synthesized.
  recorder.guard({
    route: `prism/voice/${provider}`,
    purpose: "audio-sync preflight (all lines + music)",
    estimateUsd: estimateAudioPrismCost({
      totalCharacters,
      provider,
      musicDurationSec: Math.max(plannedMusicDur, 15),
      musicFromPrompt: usePromptMusic
    })
  });

  mkdirSync(linesDir, { recursive: true });
  const synthesizedLines: BroadcastBeatSheetLine[] = [];
  let cursorSec = docLines.length > 0 ? Math.max(0, Math.min(docLines[0]!.startTime ?? 0, 1.0)) : 0;
  let lastKey = "unknown";
  let lastTier = "unknown";
  let allPaidVerified = true;
  const maxTierAttempts = 12;

  interface SynthTake {
    readonly file: string;
    readonly prismKey: string;
    readonly tier: string;
    readonly alignment: ElevenLabsCharAlignment | null;
    readonly cartesiaTs: unknown;
  }

  /** One take of `text` into `outFile`: tier-retry loop, every attempt estimated + recorded. */
  const synthTake = async (lineId: string, text: string, outFile: string, label: string): Promise<SynthTake> => {
    const characters = [...text].length;
    for (let attempt = 1; attempt <= maxTierAttempts; attempt += 1) {
      const spec = {
        route: `prism/voice/${provider}`,
        purpose: `tts ${lineId}${label}${attempt > 1 ? ` (tier retry ${attempt})` : ""}`,
        estimateUsd: estimateTtsLineUsd(characters, provider),
        units: { characters }
      };
      const res =
        provider === "elevenlabs"
          ? await recorder.run(
              spec,
              () => synthesizeElevenLabsLine({ baseUrl, apiKey, voiceId, modelId, text, outFile }),
              (r) => ({ usd: r.costUsd ?? estimateTtsLineUsd(characters, provider) })
            ).then((r) => ({ prismKey: r.prismKey, alignment: r.alignment, cartesiaTs: null as unknown }))
          : await recorder.run(
              spec,
              () => synthesizeCartesiaLine({ baseUrl, apiKey, voiceId, modelId, text, outFile }),
              (r) => ({ usd: r.costUsd ?? estimateTtsLineUsd(characters, provider) })
            ).then((r) => ({ prismKey: r.prismKey, alignment: null, cartesiaTs: r.rawTimestamps }));
      const tier = tierByKey.get(res.prismKey) ?? "unknown";
      if (isPaidTier(tier) || allowPrototypeAudio) {
        return { file: outFile, prismKey: res.prismKey, tier, alignment: res.alignment, cartesiaTs: res.cartesiaTs };
      }
      if (attempt === maxTierAttempts) {
        rmSync(outFile, { force: true });
        throw new Error(
          `PAID_TIER_REQUIRED: line "${lineId}" routed to non-paid tier "${tier}" (key ${res.prismKey}) ${attempt} times.`
        );
      }
    }
    throw new Error(`PAID_TIER_REQUIRED: line "${lineId}" exhausted tier retries`);
  };

  const shorten = options.shorten ?? createPrismShortener({ apiKey, baseUrl, recorder });

  for (let i = 0; i < docLines.length; i += 1) {
    const line = docLines[i]!;
    const outFile = join(linesDir, `${line.lineId}.mp3`);
    let chosen = await synthTake(line.lineId, line.text, outFile, "");
    let text = line.text;
    let durationSec = probe(outFile);
    let atempo = 1;

    if (fitSlots && slotOf(line) > 0) {
      const takeFiles: SynthTake[] = [chosen];
      const r = await fitLineToSlot(
        { lineId: line.lineId, text: line.text, slotSec: slotOf(line), takeSec: durationSec, lang: doc.dialogue?.language ?? "en" },
        {
          measure: async (t, idx) => {
            const take = await synthTake(line.lineId, t, join(linesDir, `${line.lineId}.take${idx}.mp3`), ` fit-to-slot take ${idx}`);
            takeFiles[idx] = take;
            return probe(take.file);
          },
          shorten,
          glossary
        }
      );
      pushFit(line, r);
      const picked = takeFiles[r.takeIndex] ?? chosen;
      if (picked.file !== outFile) copyFileSync(picked.file, outFile);
      for (const t of takeFiles) if (t && t.file !== outFile) rmSync(t.file, { force: true });
      chosen = { ...picked, file: outFile };
      text = r.text;
      atempo = r.atempo;
      if (atempo > 1) {
        const tmp = join(linesDir, `${line.lineId}.atempo.mp3`);
        runFfmpeg(atempoArgs(outFile, tmp, atempo));
        copyFileSync(tmp, outFile);
        rmSync(tmp, { force: true });
      }
      durationSec = probe(outFile);
    }

    if (!isPaidTier(chosen.tier)) {
      allPaidVerified = false;
    }
    lastKey = chosen.prismKey;
    lastTier = chosen.tier;

    const startSec = roundSec(fitSlots ? Math.max(cursorSec, Number(line.startTime) || 0) : cursorSec);
    const endSec = roundSec(startSec + durationSec);
    const rawDur = durationSec * atempo;
    const baseWords =
      provider === "elevenlabs"
        ? chosen.alignment
          ? alignmentCharsToWords(chosen.alignment, startSec)
          : estimateWordTimestamps(text, rawDur, startSec)
        : cartesiaTimestampsToWords(chosen.cartesiaTs, text, rawDur, startSec);
    const words = scaleWordTimes(baseWords, startSec, atempo);

    synthesizedLines.push({
      lineId: line.lineId,
      speakerId: line.speakerId,
      text,
      audioFile: outFile,
      startSec,
      endSec,
      durationSec,
      words,
      provider,
      voiceId,
      prismKey: chosen.prismKey,
      tier: chosen.tier
    });

    cursorSec = endSec + (i < docLines.length - 1 ? gapSec : 0.5);
  }

  const totalDurationSec = roundSec(
    Math.max(
      doc.duration || 0,
      synthesizedLines.length > 0 ? synthesizedLines[synthesizedLines.length - 1]!.endSec + 0.5 : 0
    )
  );

  let musicBedPath: string | undefined;
  let musicDurationSec: number | undefined;
  let musicProvenance: MusicProvenance | undefined;

  if (proceduralBedPath) {
    musicDurationSec = writeProceduralBed(Math.max(totalDurationSec, 1));
    musicBedPath = proceduralBedPath;
    musicProvenance = proceduralProvenance;
  } else if (resolvedStem) {
    mkdirSync(musicDir, { recursive: true });
    const ext = extname(resolvedStem) || ".mp3";
    const copiedStem = join(musicDir, `stem-${musicStem}${ext}`);
    copyFileSync(resolvedStem, copiedStem);
    musicBedPath = copiedStem;
    musicDurationSec = probeAudioDurationSec(copiedStem);
    musicProvenance = {
      source: "stem-library",
      stemId: musicStem,
      paidTierVerified: true
    };
  } else if (usePromptMusic && musicPrompt) {
    const elPool = provider === "elevenlabs" ? poolKeys : await fetchPrismVoicePool(baseUrl, apiKey, "elevenlabs");
    const elTiers = new Map<string, string>(elPool.map((k) => [k.id, k.tier]));
    const bedFile = join(musicDir, "bed.mp3");
    let bedKey = "unknown";
    let bedTier = "unknown";

    const bedDurationSec = Math.max(totalDurationSec, 15);
    for (let attempt = 1; attempt <= maxTierAttempts; attempt += 1) {
      const res = await recorder.run(
        {
          route: "prism/voice/elevenlabs-music",
          purpose: `music bed${attempt > 1 ? ` (tier retry ${attempt})` : ""}`,
          estimateUsd: estimateMusicUsd(bedDurationSec),
          units: { seconds: roundSec(bedDurationSec) }
        },
        () =>
          generateElevenMusicBed({
            baseUrl,
            apiKey,
            prompt: musicPrompt,
            durationSec: bedDurationSec,
            outFile: bedFile
          }),
        (r) => {
          const billedSec = probe(bedFile);
          return { usd: r.costUsd ?? estimateMusicUsd(billedSec), units: { seconds: billedSec } };
        }
      );
      bedKey = res.prismKey;
      bedTier = elTiers.get(bedKey) ?? "unknown";
      if (isPaidTier(bedTier) || allowPrototypeAudio) break;
      if (attempt === maxTierAttempts) {
        rmSync(bedFile, { force: true });
        throw new Error(`PAID_TIER_REQUIRED: Eleven Music routed to non-paid tier "${bedTier}" ${attempt} times.`);
      }
    }

    const musicPaid = isPaidTier(bedTier);
    if (!musicPaid) allPaidVerified = false;
    musicBedPath = bedFile;
    musicDurationSec = probe(bedFile);
    musicProvenance = {
      source: "eleven-music",
      prismKey: bedKey,
      tier: bedTier,
      paidTierVerified: musicPaid
    };
  }

  const estimatedCostUsd = estimateAudioPrismCost({
    totalCharacters,
    provider,
    musicDurationSec,
    musicFromPrompt: usePromptMusic
  });

  const beatSheet: BroadcastBeatSheet = {
    schema: "aura3d.beat-sheet/1.0",
    episodeId: doc.id,
    generatedAt: new Date().toISOString(),
    dryRun: false,
    totalDurationSec,
    totalCharacters,
    estimatedCostUsd,
    lines: synthesizedLines,
    ...(fitSlots ? { fitSlots: fitEntries } : {}),
    ...(musicBedPath ? { musicBedPath } : {}),
    ...(musicStem && !proceduralBed ? { musicBedId: musicStem } : {}),
    ...(musicPrompt && !proceduralBed ? { musicPrompt } : {}),
    ...(musicDurationSec !== undefined ? { musicDurationSec } : {}),
    provenance: {
      provider,
      prismKey: lastKey,
      tier: lastTier,
      paidTierVerified: allPaidVerified && (docLines.length === 0 || isPaidTier(lastTier)),
      ...(allowPrototypeAudio ? { prototypeOverrideUsed: true } : {}),
      date: today,
      ...(musicProvenance ? { musicProvenance } : {})
    }
  };

  const beatSheetPath = join(outDir, "beat-sheet.json");
  writeFileSync(beatSheetPath, `${JSON.stringify(beatSheet, null, 2)}\n`);

  let documentUpdated = false;
  if (updateDocument) {
    const nextDoc = applyBeatSheetToDocument(doc, beatSheet, {
      repace: options.repace,
      format: options.format,
      minShotSec: options.minShotSec,
      maxShotSec: options.maxShotSec
    });
    writeFileSync(documentPath, `${JSON.stringify(nextDoc, null, 2)}\n`);
    documentUpdated = true;
  }

  return {
    beatSheetPath,
    beatSheet,
    documentUpdated,
    documentPath
  };
}

export class AudioPrismUsageRequest extends Error {
  constructor() {
    super("usage requested");
    this.name = "AudioPrismUsageRequest";
  }
}

const AUDIO_PRISM_USAGE = `Usage: tsx scripts/audio-prism.ts [--document <doc.json>] [--out-dir <dir>]
  [--provider elevenlabs|cartesia] [--voice <voiceId>] [--model <modelId>]
  [--music-stem <id>] [--music-prompt "<prompt>"] [--procedural-bed <ScoreBedId>] [--gap-sec 0.35]
  [--format short|long-form] [--min-shot-sec <s>] [--max-shot-sec <s>] [--repace|--no-repace|--repace-only]
  [--fit-slots] [--allow-over-budget] [--dry-run] [--no-update-doc] [--allow-prototype-audio]
Without --dry-run this calls paid Kiro Prism voice/music endpoints (recorded in dist/episodes/cost/ledger.json,
capped by episodeBudgetUsd).`;

export function parseCliArgs(argv: readonly string[]): AudioPrismOptions {
  let documentPath: string | undefined;
  let outDir: string | undefined;
  let provider: VoiceProviderId | undefined;
  let voiceId: string | undefined;
  let modelId: string | undefined;
  let musicStem: string | undefined;
  let musicPrompt: string | undefined;
  let proceduralBed: ScoreBedId | undefined;
  let gapSec: number | undefined;
  let dryRun = false;
  let updateDocument = true;
  let repace = true;
  let repaceOnly = false;
  let format: BroadcastFormat | undefined;
  let minShotSec: number | undefined;
  let maxShotSec: number | undefined;
  let allowPrototypeAudio = false;
  let fitSlots = false;
  let allowOverBudget = false;

  const parseProceduralBed = (v: string): ScoreBedId => {
    if (isScoreBedId(v)) return v;
    throw new Error(`Invalid --procedural-bed "${v}". Expected a ScoreBedId (e.g. editorial_pulse, cosmic_drift).`);
  };
  const parseFormat = (v: string): BroadcastFormat => {
    if (v === "short" || v === "long-form") return v;
    throw new Error(`Invalid --format "${v}". Expected "short" or "long-form".`);
  };

  const valueFlags = new Set([
    "--document", "--out-dir", "--provider", "--voice", "--model", "--music-stem", "--music-prompt",
    "--procedural-bed", "--gap-sec", "--format", "--min-shot-sec", "--max-shot-sec"
  ]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = (): string | undefined => argv[i + 1];
    // A value flag followed by another flag (e.g. `--voice --dry-run`) must not swallow it:
    // dropping `--dry-run` that way would start a paid synthesis run.
    if (valueFlags.has(arg) && (next() === undefined || next()!.startsWith("--"))) {
      throw new Error(`Missing value for ${arg}. Run with --help for usage.`);
    }
    if (arg === "--document" && next()) documentPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--document=")) documentPath = resolve(process.cwd(), arg.slice("--document=".length));
    else if (arg === "--out-dir" && next()) outDir = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--out-dir=")) outDir = resolve(process.cwd(), arg.slice("--out-dir=".length));
    else if (arg === "--provider" && next()) {
      const val = argv[++i]!;
      if (val !== "elevenlabs" && val !== "cartesia") {
        throw new Error(`Invalid --provider "${val}". Expected "elevenlabs" or "cartesia".`);
      }
      provider = val;
    } else if (arg.startsWith("--provider=")) {
      const val = arg.slice("--provider=".length);
      if (val !== "elevenlabs" && val !== "cartesia") {
        throw new Error(`Invalid --provider "${val}". Expected "elevenlabs" or "cartesia".`);
      }
      provider = val;
    } else if (arg === "--voice" && next()) voiceId = argv[++i]!;
    else if (arg.startsWith("--voice=")) voiceId = arg.slice("--voice=".length);
    else if (arg === "--model" && next()) modelId = argv[++i]!;
    else if (arg.startsWith("--model=")) modelId = arg.slice("--model=".length);
    else if (arg === "--music-stem" && next()) musicStem = argv[++i]!;
    else if (arg.startsWith("--music-stem=")) musicStem = arg.slice("--music-stem=".length);
    else if (arg === "--music-prompt" && next()) musicPrompt = argv[++i]!;
    else if (arg.startsWith("--music-prompt=")) musicPrompt = arg.slice("--music-prompt=".length);
    else if (arg === "--procedural-bed" && next()) proceduralBed = parseProceduralBed(argv[++i]!);
    else if (arg.startsWith("--procedural-bed=")) proceduralBed = parseProceduralBed(arg.slice("--procedural-bed=".length));
    else if (arg === "--gap-sec" && next()) gapSec = Number(argv[++i]!);
    else if (arg.startsWith("--gap-sec=")) gapSec = Number(arg.slice("--gap-sec=".length));
    else if (arg === "--format" && next()) format = parseFormat(argv[++i]!);
    else if (arg.startsWith("--format=")) format = parseFormat(arg.slice("--format=".length));
    else if (arg === "--min-shot-sec" && next()) minShotSec = Number(argv[++i]!);
    else if (arg.startsWith("--min-shot-sec=")) minShotSec = Number(arg.slice("--min-shot-sec=".length));
    else if (arg === "--max-shot-sec" && next()) maxShotSec = Number(argv[++i]!);
    else if (arg.startsWith("--max-shot-sec=")) maxShotSec = Number(arg.slice("--max-shot-sec=".length));
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--no-update-doc") updateDocument = false;
    else if (arg === "--repace") repace = true;
    else if (arg === "--no-repace") repace = false;
    else if (arg === "--repace-only") repaceOnly = true;
    else if (arg === "--allow-prototype-audio") allowPrototypeAudio = true;
    else if (arg === "--fit-slots") fitSlots = true;
    else if (arg === "--allow-over-budget") allowOverBudget = true;
    else if (arg === "--help" || arg === "-h") throw new AudioPrismUsageRequest();
    else {
      // Unknown flags must never fall through to a paid synthesis run.
      throw new Error(`Unknown argument "${arg}". Run with --help for usage (use --dry-run to estimate cost).`);
    }
  }

  return {
    documentPath,
    outDir,
    provider,
    voiceId,
    modelId,
    musicStem,
    musicPrompt,
    proceduralBed,
    gapSec,
    dryRun,
    updateDocument,
    repace,
    repaceOnly,
    format,
    minShotSec,
    maxShotSec,
    allowPrototypeAudio,
    ...(fitSlots ? { fitSlots } : {}),
    ...(allowOverBudget ? { allowOverBudget } : {})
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

function parseCliArgsOrExit(argv: readonly string[]): AudioPrismOptions {
  try {
    return parseCliArgs(argv);
  } catch (err) {
    if (err instanceof AudioPrismUsageRequest) {
      console.log(AUDIO_PRISM_USAGE);
      process.exit(0);
    }
    console.error(`[audio-prism] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
}

if (isDirectMain(import.meta.url)) {
  const cliOpts = parseCliArgsOrExit(process.argv.slice(2));
  if (cliOpts.repaceOnly) {
    try {
      const docPath = resolve(cliOpts.documentPath ?? join(TEMPLATE_ROOT, "dist", "scene", "working.document.json"));
      if (!existsSync(docPath)) {
        throw new Error(`EpisodeDocument not found: ${docPath}`);
      }
      const doc = JSON.parse(readFileSync(docPath, "utf8")) as EpisodeDocumentLike;
      const repaced = repaceShotsToDialogue(doc, {
        format: cliOpts.format,
        minShotSec: cliOpts.minShotSec,
        maxShotSec: cliOpts.maxShotSec
      });
      if (cliOpts.updateDocument !== false) {
        writeFileSync(docPath, `${JSON.stringify(repaced, null, 2)}\n`);
      }
      console.log(
        `[audio-prism] repace-only ok -> ${relative(process.cwd(), docPath) || docPath} ` +
          `(shots=${repaced.shots?.length ?? 0}, duration=${repaced.duration}s)`
      );
    } catch (err: unknown) {
      console.error(`[audio-prism] FAILED: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
  } else {
    runAudioPrism(cliOpts)
      .then((res) => {
        const mode = res.beatSheet.dryRun ? "dry-run" : "live";
        console.log(
          `[audio-prism] ${mode} ok -> ${relative(process.cwd(), res.beatSheetPath) || res.beatSheetPath} ` +
            `(lines=${res.beatSheet.lines.length}, chars=${res.beatSheet.totalCharacters}, ` +
            `duration=${res.beatSheet.totalDurationSec}s, estCost=$${res.beatSheet.estimatedCostUsd.toFixed(4)}, ` +
            `paidTierVerified=${res.beatSheet.provenance.paidTierVerified})`
        );
      })
      .catch((err: unknown) => {
        console.error(`[audio-prism] FAILED: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      });
  }
}
