#!/usr/bin/env tsx
/**
 * mix-broadcast.ts — Sample-exact 48 kHz stereo broadcast audio mixer & FFmpeg A/V muxer.
 *
 * Mixes speech stems + optional looped music bed at 48 kHz stereo PCM with:
 * - `-18 dB` (`0.125`) base music bed level,
 * - `>= 12 dB` speech ducking (`0.03125`, <= `0.0315`) with 120 ms attack & 280 ms release look-ahead,
 * - Smooth 1.5 s outro fade,
 * - Two-pass EBU R128 `-14 LUFS` / `<= -1.0 dBTP` mastering,
 * - Stream-copy A/V mux (`-c:v copy -c:a aac -b:a 192k -ar 48000 -movflags +faststart`).
 *
 * Usage:
 *   tsx scripts/mix-broadcast.ts --video <in.mp4> --beat-sheet <beat-sheet.json> --out <out.mp4>
 *     [--document <working.document.json>] [--target-lufs -14] [--true-peak -1.0]
 *     [--attack-ms 120] [--release-ms 280] [--fade-out-ms 1500]
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { resolveFfBinary, type BroadcastBeatSheet, type EpisodeDocumentLike } from "./audio-prism.js";
import type { FoleySfxId, ScoreBedId, SoundEvent } from "../src/episode-document.js";
import { SFX_DEFAULT_GAIN, isFoleySfxId, synthSfx } from "../src/audio/foley-synth.js";
import { isScoreBedId, synthScoreBed } from "../src/audio/score-beds.js";
import { hashSeed } from "../src/audio/prng.js";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TEMPLATE_ROOT = resolve(__dirname, "..");


/**
 * Default video for `scene mix` when `--video` is omitted: the most recent passing render listed in
 * `dist/episodes/editorial/editorial-summary.json` (the composited episode), else the raw 3D plate
 * `dist/episodes/scene/episode-3d.mp4`. Without this, `scene mix` wrote only `master.wav` and the
 * documented `mix → qc` sequence had no broadcast MP4 to check.
 */
export function resolveDefaultMixVideo(templateRoot: string): string | undefined {
  const summaryPath = join(templateRoot, "dist", "episodes", "editorial", "editorial-summary.json");
  if (existsSync(summaryPath)) {
    try {
      const summary = JSON.parse(readFileSync(summaryPath, "utf8")) as {
        readonly renders?: readonly { readonly outputPath?: string; readonly passed?: boolean }[];
      };
      const renders = (summary.renders ?? []).filter((r) => r.passed !== false && typeof r.outputPath === "string");
      for (let i = renders.length - 1; i >= 0; i -= 1) {
        const out = renders[i]!.outputPath!;
        const abs = isAbsolute(out) ? out : resolve(templateRoot, out);
        if (existsSync(abs)) return abs;
      }
    } catch {
      // A malformed summary falls through to the plate.
    }
  }
  const plate = join(templateRoot, "dist", "episodes", "scene", "episode-3d.mp4");
  return existsSync(plate) ? plate : undefined;
}

export const DEFAULT_SAMPLE_RATE = 48_000;
/** -18.06 dB base music bed level relative to full-scale speech. */
export const BASE_BED_GAIN = 0.125;
/** -12.04 dB below BASE_BED_GAIN (-30.10 dB relative to unity speech; strictly >= 12 dB duck and <= 0.0315). */
export const SPEECH_DUCKED_BED_GAIN = 0.03125;
/** Optional 50% (-6 dB) bed attenuation during intentional dramatic pauses. */
export const PAUSE_BED_GAIN = 0.0625;
export const DEFAULT_ATTACK_MS = 120;
export const DEFAULT_RELEASE_MS = 280;
export const DEFAULT_FADE_OUT_MS = 1500;
/** Default SFX attenuation while speech is active (dB, applied with the bed's duck envelope shape). */
export const DEFAULT_SFX_DUCK_UNDER_SPEECH_DB = -4;

export interface DuckEnvelopeOptions {
  readonly frameCount: number;
  readonly sampleRate?: number;
  readonly speechIntervalsMs?: ReadonlyArray<readonly [number, number]>;
  readonly pauseIntervalsMs?: ReadonlyArray<readonly [number, number]>;
  readonly baseBedGain?: number;
  readonly speechDuckedGain?: number;
  readonly pauseBedGain?: number;
  readonly attackMs?: number;
  readonly releaseMs?: number;
  readonly fadeOutMs?: number;
}

export interface Ebur128Metrics {
  readonly integratedLufs: number;
  readonly lraLu: number;
  readonly truePeakDbtp: number;
  readonly rawSummary: string;
}

export interface SpeechPlacementInput {
  readonly startSec: number;
  readonly pcmStereo: Float32Array;
  readonly gain?: number;
}

export interface MixBroadcastBuffersOptions {
  readonly durationSec: number;
  readonly sampleRate?: number;
  readonly speechClips: readonly SpeechPlacementInput[];
  readonly bedStereo?: Float32Array | null;
  readonly pauseIntervalsMs?: ReadonlyArray<readonly [number, number]>;
  readonly baseBedGain?: number;
  readonly speechDuckedGain?: number;
  readonly attackMs?: number;
  readonly releaseMs?: number;
  readonly fadeOutMs?: number;
  /** Procedural Foley clips (already gain-staged per event), summed after the ducked bed. */
  readonly sfxClips?: readonly SpeechPlacementInput[];
  /** Linear SFX bus gain (default 1). */
  readonly sfxBusGain?: number;
  /** SFX attenuation under speech in dB (default −4), following the speech duck envelope. */
  readonly sfxDuckUnderSpeechDb?: number;
}

export interface MixBroadcastBuffersResult {
  readonly pcmStereo: Float32Array;
  readonly frameCount: number;
  readonly sampleRate: number;
  readonly speechIntervalsMs: ReadonlyArray<readonly [number, number]>;
  readonly duckEnvelope: Float32Array;
  /** Number of SFX clips that landed inside the mix window. */
  readonly sfxPlaced: number;
}

export interface MixBroadcastOptions {
  readonly videoPath?: string;
  readonly beatSheetPath?: string;
  readonly outPath?: string;
  readonly documentPath?: string;
  readonly targetLufs?: number;
  readonly truePeakDbtp?: number;
  readonly attackMs?: number;
  readonly releaseMs?: number;
  readonly fadeOutMs?: number;
  readonly sampleRate?: number;
}

/** Document fields the mixer reads (legacy `EpisodeDocumentLike` + ExplainerMotion audio). */
type MixDocument = EpisodeDocumentLike & {
  readonly soundEvents?: readonly SoundEvent[];
  readonly audioMaster?: EpisodeDocumentLike["audioMaster"] & {
    readonly proceduralBed?: ScoreBedId | string;
    readonly foley?: { readonly auto?: boolean; readonly busGainDb?: number; readonly duckUnderSpeechDb?: number };
  };
};

export interface MixBroadcastResult {
  readonly outDir: string;
  readonly rawMixPath: string;
  readonly masterWavPath: string;
  readonly outVideoPath: string | null;
  readonly reportPath: string;
  readonly durationSec: number;
  readonly speechIntervalsCount: number;
  readonly masterMetrics: Ebur128Metrics;
  readonly finalMetrics: Ebur128Metrics;
}

/**
 * Computes a sample-exact music-bed gain envelope with:
 * - `-18 dB` (`0.125`) base bed gain,
 * - `>= 12 dB` speech ducking (`0.03125`) with half-attack look-ahead (`attackMs = 120`, `releaseMs = 280`),
 * - Optional pause dips (`0.0625`),
 * - Smooth linear outro fade (`fadeOutMs = 1500`).
 */
export function computeDuckEnvelope({
  frameCount,
  sampleRate = DEFAULT_SAMPLE_RATE,
  speechIntervalsMs = [],
  pauseIntervalsMs = [],
  baseBedGain = BASE_BED_GAIN,
  speechDuckedGain = SPEECH_DUCKED_BED_GAIN,
  pauseBedGain = PAUSE_BED_GAIN,
  attackMs = DEFAULT_ATTACK_MS,
  releaseMs = DEFAULT_RELEASE_MS,
  fadeOutMs = DEFAULT_FADE_OUT_MS
}: DuckEnvelopeOptions): Float32Array {
  const n = Math.max(0, Math.floor(frameCount));
  const env = new Float32Array(n);
  if (n === 0) return env;

  const target = new Float32Array(n);
  target.fill(baseBedGain);

  for (const [startMs, endMs] of pauseIntervalsMs) {
    const s0 = Math.max(0, Math.min(n, Math.round((startMs / 1000) * sampleRate)));
    const s1 = Math.max(s0, Math.min(n, Math.round((endMs / 1000) * sampleRate)));
    for (let i = s0; i < s1; i += 1) {
      if (pauseBedGain < target[i]!) target[i] = pauseBedGain;
    }
  }

  // Look-ahead by half of the attack window so the bed is already smoothly ducking at speech onset.
  const preDuckSamples = Math.round(((attackMs * 0.5) / 1000) * sampleRate);
  for (const [startMs, endMs] of speechIntervalsMs) {
    const s0 = Math.max(0, Math.min(n, Math.round((startMs / 1000) * sampleRate) - preDuckSamples));
    const s1 = Math.max(s0, Math.min(n, Math.round((endMs / 1000) * sampleRate)));
    for (let i = s0; i < s1; i += 1) {
      if (speechDuckedGain < target[i]!) target[i] = speechDuckedGain;
    }
  }

  const attackSpan = Math.max(1, Math.round((attackMs / 1000) * sampleRate));
  const releaseSpan = Math.max(1, Math.round((releaseMs / 1000) * sampleRate));
  const maxStepDown = Math.max(1e-6, (baseBedGain - speechDuckedGain) / attackSpan);
  const maxStepUp = Math.max(1e-6, (baseBedGain - speechDuckedGain) / releaseSpan);

  let current = target[0]!;
  for (let i = 0; i < n; i += 1) {
    const tgt = target[i]!;
    if (current > tgt) {
      current = Math.max(tgt, current - maxStepDown);
    } else if (current < tgt) {
      current = Math.min(tgt, current + maxStepUp);
    }
    env[i] = current;
  }

  const fadeSamples = Math.min(n, Math.max(0, Math.round((fadeOutMs / 1000) * sampleRate)));
  if (fadeSamples > 1) {
    const fadeStart = n - fadeSamples;
    for (let i = fadeStart; i < n; i += 1) {
      const rem = (n - 1 - i) / fadeSamples;
      env[i] = env[i]! * Math.max(0, rem);
    }
  }

  return env;
}

function renderLoopedBedIntoMix(
  mixStereo: Float32Array,
  bedStereo: Float32Array,
  duckEnvelope: Float32Array,
  sampleRate: number
): void {
  const totalFrames = Math.floor(mixStereo.length / 2);
  const bedFrames = Math.floor(bedStereo.length / 2);
  if (bedFrames <= 0 || totalFrames <= 0) return;

  const xfade = Math.min(Math.round(0.25 * sampleRate), Math.floor(bedFrames / 3), Math.floor(totalFrames / 2));
  const edgeFade = Math.min(Math.round(0.25 * sampleRate), Math.floor(totalFrames / 2));
  const stepFrames = Math.max(1, bedFrames - xfade);

  let cursor = 0;
  let cycle = 0;
  while (cursor < totalFrames) {
    const chunkLen = Math.min(bedFrames, totalFrames - cursor);
    for (let i = 0; i < chunkLen; i += 1) {
      const outIdx = cursor + i;
      let weight = 1.0;

      if (cycle === 0) {
        if (edgeFade > 0 && outIdx < edgeFade) {
          weight *= outIdx / edgeFade;
        }
      } else if (xfade > 0 && i < xfade) {
        weight *= i / xfade;
      }

      const nextCursor = cursor + stepFrames;
      if (xfade > 0 && nextCursor < totalFrames && i >= stepFrames) {
        const fadePos = i - stepFrames;
        weight *= Math.max(0, 1 - fadePos / xfade);
      }

      const gain = weight * (duckEnvelope[outIdx] ?? BASE_BED_GAIN);
      mixStereo[outIdx * 2] = mixStereo[outIdx * 2]! + bedStereo[i * 2]! * gain;
      mixStereo[outIdx * 2 + 1] = mixStereo[outIdx * 2 + 1]! + bedStereo[i * 2 + 1]! * gain;
    }

    if (bedFrames <= xfade || cursor + stepFrames <= cursor) break;
    cursor += stepFrames;
    cycle += 1;
  }
}

/**
 * Pure sample-exact 48 kHz stereo PCM mixer combining speech placements and an optional
 * looped background music bed with look-ahead ducking and soft-knee safety limiting.
 */
export function mixBroadcastBuffers({
  durationSec,
  sampleRate = DEFAULT_SAMPLE_RATE,
  speechClips,
  bedStereo = null,
  pauseIntervalsMs = [],
  baseBedGain = BASE_BED_GAIN,
  speechDuckedGain = SPEECH_DUCKED_BED_GAIN,
  attackMs = DEFAULT_ATTACK_MS,
  releaseMs = DEFAULT_RELEASE_MS,
  fadeOutMs = DEFAULT_FADE_OUT_MS,
  sfxClips = [],
  sfxBusGain = 1,
  sfxDuckUnderSpeechDb = DEFAULT_SFX_DUCK_UNDER_SPEECH_DB
}: MixBroadcastBuffersOptions): MixBroadcastBuffersResult {
  const frameCount = Math.max(1, Math.round(Math.max(0.1, durationSec) * sampleRate));
  const mixStereo = new Float32Array(frameCount * 2);

  const speechIntervalsMs: Array<readonly [number, number]> = [];
  for (const clip of speechClips) {
    const clipFrames = Math.floor(clip.pcmStereo.length / 2);
    if (clipFrames <= 0) continue;
    const startMs = Math.max(0, clip.startSec * 1000);
    const endMs = startMs + (clipFrames / sampleRate) * 1000;
    speechIntervalsMs.push([startMs, endMs]);
  }

  const duckEnvelope = computeDuckEnvelope({
    frameCount,
    sampleRate,
    speechIntervalsMs,
    pauseIntervalsMs,
    baseBedGain,
    speechDuckedGain,
    attackMs,
    releaseMs,
    fadeOutMs
  });

  if (bedStereo && bedStereo.length >= 2) {
    renderLoopedBedIntoMix(mixStereo, bedStereo, duckEnvelope, sampleRate);
  }

  // SFX bus: summed after the ducked bed; ducked by `sfxDuckUnderSpeechDb` using the same
  // speech envelope shape (bed base → full SFX level, bed fully ducked → SFX duck gain). The bed's
  // outro fade is deliberately not applied so a final stinger survives.
  let sfxPlaced = 0;
  if (sfxClips.length > 0) {
    const busGain = Number.isFinite(sfxBusGain) ? sfxBusGain : 1;
    const sfxDuckLinear = Math.pow(10, (Number.isFinite(sfxDuckUnderSpeechDb) ? sfxDuckUnderSpeechDb : DEFAULT_SFX_DUCK_UNDER_SPEECH_DB) / 20);
    const speechEnv = computeDuckEnvelope({
      frameCount,
      sampleRate,
      speechIntervalsMs,
      baseBedGain,
      speechDuckedGain,
      attackMs,
      releaseMs,
      fadeOutMs: 0
    });
    const span = baseBedGain - speechDuckedGain;
    for (const clip of sfxClips) {
      const clipFrames = Math.floor(clip.pcmStereo.length / 2);
      const startSample = Math.round(Math.max(0, clip.startSec) * sampleRate);
      const gain = (Number.isFinite(clip.gain) ? (clip.gain as number) : 1.0) * busGain;
      const maxFrames = Math.min(clipFrames, Math.max(0, frameCount - startSample));
      if (maxFrames <= 0) continue;
      sfxPlaced += 1;
      for (let i = 0; i < maxFrames; i += 1) {
        const idx = startSample + i;
        const duckAmount = span > 1e-9 ? Math.min(1, Math.max(0, (baseBedGain - speechEnv[idx]!) / span)) : 0;
        const g = gain * (1 - duckAmount * (1 - sfxDuckLinear));
        mixStereo[idx * 2] = mixStereo[idx * 2]! + clip.pcmStereo[i * 2]! * g;
        mixStereo[idx * 2 + 1] = mixStereo[idx * 2 + 1]! + clip.pcmStereo[i * 2 + 1]! * g;
      }
    }
  }

  for (const clip of speechClips) {
    const clipFrames = Math.floor(clip.pcmStereo.length / 2);
    const startSample = Math.round(Math.max(0, clip.startSec) * sampleRate);
    const gain = Number.isFinite(clip.gain) ? (clip.gain as number) : 1.0;
    const maxFrames = Math.min(clipFrames, Math.max(0, frameCount - startSample));
    for (let i = 0; i < maxFrames; i += 1) {
      const idx = startSample + i;
      mixStereo[idx * 2] = mixStereo[idx * 2]! + clip.pcmStereo[i * 2]! * gain;
      mixStereo[idx * 2 + 1] = mixStereo[idx * 2 + 1]! + clip.pcmStereo[i * 2 + 1]! * gain;
    }
  }

  // Soft-knee safety clamp below 1.0 prior to two-pass EBU R128 mastering.
  for (let s = 0; s < mixStereo.length; s += 1) {
    const v = mixStereo[s]!;
    if (v > 0.98) mixStereo[s] = 0.98 + 0.02 * Math.tanh((v - 0.98) * 10);
    else if (v < -0.98) mixStereo[s] = -0.98 + 0.02 * Math.tanh((v + 0.98) * 10);
  }

  return {
    pcmStereo: mixStereo,
    frameCount,
    sampleRate,
    speechIntervalsMs,
    duckEnvelope,
    sfxPlaced
  };
}

export interface FoleyClipSource {
  readonly soundEvents?: readonly SoundEvent[];
}

/**
 * Synthesize the Foley bank for `soundEvents` into gain-staged SFX placements. Events outside
 * `[0, durationSec]` are dropped; seed defaults to `hashSeed(event.id)`; gain defaults to
 * `SFX_DEFAULT_GAIN[sfx]`. Identical (sfx, seed, pan) clips are synthesized once.
 */
export function buildFoleySfxClips(
  doc: FoleyClipSource | null | undefined,
  durationSec: number,
  sampleRate = DEFAULT_SAMPLE_RATE
): SpeechPlacementInput[] {
  const bank = new Map<string, Float32Array>();
  const clips: SpeechPlacementInput[] = [];
  for (const ev of doc?.soundEvents ?? []) {
    if (!isFoleySfxId(ev.sfx) || !Number.isFinite(ev.t) || ev.t < 0 || ev.t > durationSec) continue;
    const sfx: FoleySfxId = ev.sfx;
    const seed = Number.isFinite(ev.seed) ? (ev.seed as number) >>> 0 : hashSeed(ev.id);
    const pan = Number.isFinite(ev.pan) ? Math.max(-1, Math.min(1, ev.pan as number)) : 0;
    // Contact SFX (LR-WP-7) are parametric: material / wet / intensity are part of the clip identity.
    const contact = ev.source === "contact" && ev.contact
      ? { material: ev.contact.material, wet: ev.contact.wet === true, intensity: ev.contact.intensity, effector: ev.contact.effector }
      : undefined;
    const key = `${sfx}|${seed}|${pan}${contact ? `|${contact.material}|${contact.wet}|${contact.intensity}` : ""}`;
    let pcm = bank.get(key);
    if (!pcm) {
      pcm = synthSfx(sfx, { seed, pan, sampleRate, ...(contact ? { contact } : {}) });
      bank.set(key, pcm);
    }
    const gain = Number.isFinite(ev.gain) ? (ev.gain as number) : SFX_DEFAULT_GAIN[sfx];
    clips.push({ startSec: ev.t, pcmStereo: pcm, gain });
  }
  return clips;
}

/** Encodes an interleaved Float32 stereo buffer as a standard 32-bit IEEE float WAV file. */
export function encodeWavFloat32Stereo(pcmStereo: Float32Array, sampleRate = DEFAULT_SAMPLE_RATE): Buffer {
  const numChannels = 2;
  const bitsPerSample = 32;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcmStereo.byteLength;

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(3, 20); // WAVE_FORMAT_IEEE_FLOAT
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataSize, 40);

  const payload = Buffer.from(pcmStereo.buffer, pcmStereo.byteOffset, pcmStereo.byteLength);
  return Buffer.concat([header, payload]);
}

function escapeFfmetaValue(str: string): string {
  return String(str ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/=/g, "\\=")
    .replace(/;/g, "\\;")
    .replace(/#/g, "\\#")
    .replace(/\n/g, " ");
}

/** Builds FFmpeg `FFMETADATA1` chapter markers from `EpisodeDocument.shots`. */
export function buildFfmetadataChapters(
  shots: ReadonlyArray<{ readonly startTime?: number; readonly endTime?: number; readonly chapterTitle?: string }>,
  totalDurationMs: number,
  title = ""
): string {
  const lines = [";FFMETADATA1"];
  if (title) {
    lines.push(`title=${escapeFfmetaValue(title)}`);
  }
  const chapters = shots
    .filter((s) => typeof s.chapterTitle === "string" && s.chapterTitle.trim().length > 0)
    .map((s) => ({
      startMs: Math.max(0, Math.round((s.startTime ?? 0) * 1000)),
      label: s.chapterTitle!.trim()
    }))
    .sort((a, b) => a.startMs - b.startMs);

  for (let i = 0; i < chapters.length; i += 1) {
    const start = chapters[i]!.startMs;
    const nextStart = i + 1 < chapters.length ? chapters[i + 1]!.startMs : totalDurationMs;
    const end = Math.max(start + 1000, nextStart);
    lines.push("", "[CHAPTER]", "TIMEBASE=1/1000", `START=${start}`, `END=${end}`, `title=${escapeFfmetaValue(chapters[i]!.label)}`);
  }
  return `${lines.join("\n")}\n`;
}

async function decodeClipToFloat32Stereo(filePath: string, sampleRate = DEFAULT_SAMPLE_RATE): Promise<Float32Array> {
  const ffmpeg = resolveFfBinary("ffmpeg");
  const { stdout } = await execFileAsync(
    ffmpeg,
    ["-v", "error", "-i", filePath, "-f", "f32le", "-ac", "2", "-ar", String(sampleRate), "pipe:1"],
    { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }
  );
  const floatCount = Math.floor(stdout.byteLength / 4);
  const out = new Float32Array(floatCount);
  Buffer.from(stdout.buffer, stdout.byteOffset, floatCount * 4).copy(
    Buffer.from(out.buffer, out.byteOffset, out.byteLength)
  );
  return out;
}

async function probeMediaDurationSec(mediaPath: string): Promise<number> {
  const ffprobe = resolveFfBinary("ffprobe");
  const { stdout } = await execFileAsync(
    ffprobe,
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=duration",
      "-show_entries",
      "format=duration",
      "-of",
      "json",
      mediaPath
    ],
    { encoding: "utf8" }
  );
  const parsed = JSON.parse(stdout) as {
    streams?: Array<{ duration?: string }>;
    format?: { duration?: string };
  };
  const streamDur = Number(parsed.streams?.[0]?.duration);
  const formatDur = Number(parsed.format?.duration);
  const dur = Number.isFinite(streamDur) && streamDur > 0 ? streamDur : formatDur;
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new Error(`Could not probe positive video duration for ${mediaPath}`);
  }
  return dur;
}

/** Measures Integrated Loudness (LUFS), LRA (LU), and True Peak (dBTP) via FFmpeg `ebur128=peak=true`. */
export async function measureEbur128(mediaPath: string): Promise<Ebur128Metrics> {
  const ffmpeg = resolveFfBinary("ffmpeg");
  const { stderr } = await execFileAsync(
    ffmpeg,
    ["-nostats", "-i", mediaPath, "-filter_complex", "ebur128=peak=true", "-f", "null", "-"],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }
  );

  const summaryIdx = stderr.lastIndexOf("Summary:");
  const tail = summaryIdx >= 0 ? stderr.slice(summaryIdx) : stderr;

  const iMatch = /\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS/.exec(tail);
  const lraMatch = /\bLRA:\s*(-?\d+(?:\.\d+)?)\s*LU/.exec(tail);
  const tpMatch = /\bPeak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/.exec(tail);

  return {
    integratedLufs: iMatch ? Number(iMatch[1]) : Number.NaN,
    lraLu: lraMatch ? Number(lraMatch[1]) : Number.NaN,
    truePeakDbtp: tpMatch ? Number(tpMatch[1]) : Number.NaN,
    rawSummary: tail.trim()
  };
}

async function masterToEbuR128(
  rawWavPath: string,
  masterWavPath: string,
  targetLufs = -14.0,
  truePeakDbtp = -1.0,
  sampleRate = DEFAULT_SAMPLE_RATE
): Promise<Ebur128Metrics> {
  const ffmpeg = resolveFfBinary("ffmpeg");
  // Leave 0.6 dB extra true-peak headroom so AAC 192k inter-sample peaks stay strictly <= truePeakDbtp.
  const internalTp = Math.min(-1.6, truePeakDbtp - 0.6);
  const linearCeiling = Math.min(0.89, Math.pow(10, (internalTp - 0.1) / 20));
  const limiterFilter = `alimiter=limit=${linearCeiling.toFixed(4)}:attack=5:release=50:level=false`;

  const { stderr: pass1Stderr } = await execFileAsync(
    ffmpeg,
    [
      "-nostats",
      "-i",
      rawWavPath,
      "-af",
      `loudnorm=I=${targetLufs}:TP=${internalTp.toFixed(1)}:LRA=9:print_format=json`,
      "-f",
      "null",
      "-"
    ],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }
  );

  let loudnormJson: Record<string, string> | null = null;
  const jsonBlocks = pass1Stderr.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/g);
  if (jsonBlocks && jsonBlocks.length > 0) {
    try {
      loudnormJson = JSON.parse(jsonBlocks[jsonBlocks.length - 1]!) as Record<string, string>;
    } catch {
      loudnormJson = null;
    }
  }

  const measuredI = loudnormJson ? Number(loudnormJson.input_i) : Number.NaN;
  const lnFilter =
    loudnormJson && Number.isFinite(measuredI) && measuredI > -65
      ? `loudnorm=I=${targetLufs}:TP=${internalTp.toFixed(1)}:LRA=9:` +
        `measured_I=${loudnormJson.input_i}:measured_TP=${loudnormJson.input_tp}:` +
        `measured_LRA=${loudnormJson.input_lra}:measured_thresh=${loudnormJson.input_thresh}:` +
        `offset=${loudnormJson.target_offset}:linear=true,${limiterFilter}`
      : `loudnorm=I=${targetLufs}:TP=${internalTp.toFixed(1)}:LRA=9,${limiterFilter}`;

  await execFileAsync(ffmpeg, [
    "-y",
    "-v",
    "error",
    "-i",
    rawWavPath,
    "-af",
    lnFilter,
    "-ar",
    String(sampleRate),
    "-ac",
    "2",
    "-c:a",
    "pcm_s24le",
    masterWavPath
  ]);

  let metrics = await measureEbur128(masterWavPath);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const iOk = Number.isFinite(metrics.integratedLufs) && Math.abs(metrics.integratedLufs - targetLufs) <= 0.55;
    const tpOk = Number.isFinite(metrics.truePeakDbtp) && metrics.truePeakDbtp <= truePeakDbtp - 0.35;
    if (iOk && tpOk) break;
    if (!Number.isFinite(metrics.integratedLufs) || metrics.integratedLufs <= -70) break;

    const deltaDb = targetLufs - metrics.integratedLufs;
    const tmpOut = `${masterWavPath}.trim${attempt}.wav`;
    const filterChain =
      deltaDb > 2.5
        ? `acompressor=threshold=-16dB:ratio=3:attack=5:release=60:makeup=1,volume=${deltaDb.toFixed(3)}dB,${limiterFilter}`
        : `volume=${deltaDb.toFixed(3)}dB,${limiterFilter}`;
    await execFileAsync(ffmpeg, [
      "-y",
      "-v",
      "error",
      "-i",
      masterWavPath,
      "-af",
      filterChain,
      "-ar",
      String(sampleRate),
      "-ac",
      "2",
      "-c:a",
      "pcm_s24le",
      tmpOut
    ]);
    renameSync(tmpOut, masterWavPath);
    metrics = await measureEbur128(masterWavPath);
  }

  return metrics;
}

function resolveClipPath(rawPath: string, beatSheetDir: string): string {
  if (isAbsolute(rawPath) && existsSync(rawPath)) return rawPath;
  const fromBeatSheet = resolve(beatSheetDir, rawPath);
  if (existsSync(fromBeatSheet)) return fromBeatSheet;
  const fromTemplate = resolve(TEMPLATE_ROOT, rawPath);
  if (existsSync(fromTemplate)) return fromTemplate;
  return resolve(rawPath);
}

/**
 * Full offline broadcast audio mixing & A/V muxing pipeline:
 * 1. Decodes speech lines + optional music bed from `beat-sheet.json` at 48 kHz stereo PCM.
 * 2. Mixes sample-exact PCM with look-ahead speech ducking (`-18 dB` base, `>= 12 dB` duck).
 * 3. Masters via two-pass EBU R128 (`-14 LUFS`, `<= -1.0 dBTP`).
 * 4. Muxes with `--video` (`-c:v copy -c:a aac -b:a 192k -ar 48000 -movflags +faststart`).
 */
export async function mixBroadcastAudio(options: MixBroadcastOptions = {}): Promise<MixBroadcastResult> {
  const beatSheetPath = resolve(
    options.beatSheetPath ?? join(TEMPLATE_ROOT, "dist", "episodes", "audio", "beat-sheet.json")
  );
  if (!existsSync(beatSheetPath)) {
    throw new Error(`beat-sheet.json not found: ${beatSheetPath}`);
  }
  const beatSheet = JSON.parse(readFileSync(beatSheetPath, "utf8")) as BroadcastBeatSheet;
  const beatSheetDir = dirname(beatSheetPath);

  const outPath = resolve(
    options.outPath ?? join(TEMPLATE_ROOT, "dist", "episodes", "broadcast", "episode-master.mp4")
  );
  const outDir = dirname(outPath);
  mkdirSync(outDir, { recursive: true });

  const documentPath = options.documentPath
    ? resolve(options.documentPath)
    : join(TEMPLATE_ROOT, "dist", "scene", "working.document.json");
  const doc: MixDocument | null = existsSync(documentPath)
    ? (JSON.parse(readFileSync(documentPath, "utf8")) as MixDocument)
    : null;

  const sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const targetLufs = options.targetLufs ?? doc?.audioMaster?.targetLufs ?? -14.0;
  const truePeakDbtp = options.truePeakDbtp ?? doc?.audioMaster?.truePeakDbtp ?? -1.0;
  const attackMs = options.attackMs ?? doc?.audioMaster?.duckAttackMs ?? DEFAULT_ATTACK_MS;
  const releaseMs = options.releaseMs ?? doc?.audioMaster?.duckReleaseMs ?? DEFAULT_RELEASE_MS;
  const fadeOutMs = options.fadeOutMs ?? DEFAULT_FADE_OUT_MS;

  const videoPath = options.videoPath ? resolve(options.videoPath) : resolveDefaultMixVideo(TEMPLATE_ROOT);
  if (!options.videoPath && videoPath) console.log(`[mix-broadcast] video: ${videoPath} (latest composed render; pass --video to override)`);
  const videoDurationSec = videoPath && existsSync(videoPath) ? await probeMediaDurationSec(videoPath) : null;
  const durationSec = Math.max(0.5, videoDurationSec ?? beatSheet.totalDurationSec ?? doc?.duration ?? 10);

  const pcmCache = new Map<string, Float32Array>();
  const decodeCached = async (pathStr: string): Promise<Float32Array> => {
    const abs = resolveClipPath(pathStr, beatSheetDir);
    if (!existsSync(abs)) {
      throw new Error(`Audio clip not found: ${abs}`);
    }
    const cached = pcmCache.get(abs);
    if (cached) return cached;
    const pcm = await decodeClipToFloat32Stereo(abs, sampleRate);
    pcmCache.set(abs, pcm);
    return pcm;
  };

  const speechClips: SpeechPlacementInput[] = [];
  for (const line of beatSheet.lines ?? []) {
    if (!line.audioFile) continue;
    const pcmStereo = await decodeCached(line.audioFile);
    speechClips.push({ startSec: Math.max(0, line.startSec), pcmStereo, gain: 1.0 });
  }

  let bedStereo: Float32Array | null = null;
  let bedSource: "beat-sheet" | "procedural" | null = null;
  const proceduralBed = doc?.audioMaster?.proceduralBed;
  if (beatSheet.musicBedPath) {
    bedStereo = await decodeCached(beatSheet.musicBedPath);
    bedSource = "beat-sheet";
  } else if (typeof proceduralBed === "string" && isScoreBedId(proceduralBed)) {
    bedStereo = synthScoreBed(proceduralBed, durationSec, { seed: hashSeed(`${doc?.id ?? "episode"}:${proceduralBed}`), sampleRate });
    bedSource = "procedural";
  }

  const foley = doc?.audioMaster?.foley;
  const sfxClips = buildFoleySfxClips(doc, durationSec, sampleRate);
  const sfxBusGain = Number.isFinite(foley?.busGainDb) ? Math.pow(10, (foley!.busGainDb as number) / 20) : 1;
  const sfxDuckUnderSpeechDb = Number.isFinite(foley?.duckUnderSpeechDb)
    ? (foley!.duckUnderSpeechDb as number)
    : DEFAULT_SFX_DUCK_UNDER_SPEECH_DB;

  const mixResult = mixBroadcastBuffers({
    durationSec,
    sampleRate,
    speechClips,
    bedStereo,
    attackMs,
    releaseMs,
    fadeOutMs,
    sfxClips,
    sfxBusGain,
    sfxDuckUnderSpeechDb
  });

  const rawMixPath = join(outDir, "raw-mix.wav");
  writeFileSync(rawMixPath, encodeWavFloat32Stereo(mixResult.pcmStereo, sampleRate));

  const masterWavPath = join(outDir, "master.wav");
  const masterMetrics = await masterToEbuR128(rawMixPath, masterWavPath, targetLufs, truePeakDbtp, sampleRate);

  let outVideoPath: string | null = null;
  if (videoPath && existsSync(videoPath)) {
    const ffmpeg = resolveFfBinary("ffmpeg");
    const chaptersPath = join(outDir, "chapters.ffmeta");
    const hasChapters = Array.isArray(doc?.shots) && doc.shots.some((s) => Boolean(s.chapterTitle));
    const muxArgs: string[] = ["-y", "-v", "error", "-i", videoPath, "-i", masterWavPath];

    if (hasChapters && doc?.shots) {
      writeFileSync(
        chaptersPath,
        buildFfmetadataChapters(doc.shots, Math.round(durationSec * 1000), doc.id),
        "utf8"
      );
      muxArgs.push("-f", "ffmetadata", "-i", chaptersPath);
    }

    muxArgs.push("-map", "0:v:0", "-map", "1:a:0");
    if (hasChapters) {
      muxArgs.push("-map_metadata", "2", "-map_chapters", "2");
    }
    muxArgs.push(
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      String(sampleRate),
      "-ac",
      "2",
      "-shortest",
      "-movflags",
      "+faststart",
      outPath
    );

    await execFileAsync(ffmpeg, muxArgs);
    outVideoPath = outPath;
  }

  const finalMetrics = outVideoPath ? await measureEbur128(outVideoPath) : masterMetrics;
  const reportPath = join(outDir, "mix-report.json");
  const report = {
    schema: "aura3d.mix-report/1.0",
    episodeId: beatSheet.episodeId,
    mixedAt: new Date().toISOString(),
    durationSec,
    sampleRate,
    targetLufs,
    truePeakDbtp,
    attackMs,
    releaseMs,
    fadeOutMs,
    speechIntervalsCount: mixResult.speechIntervalsMs.length,
    hasMusicBed: Boolean(bedStereo),
    bedSource,
    ...(bedSource === "procedural" ? { proceduralBed } : {}),
    sfxEvents: sfxClips.length,
    sfxPlaced: mixResult.sfxPlaced,
    masterWavPath,
    outVideoPath,
    /** Video the master was muxed onto (QC gate 9 reads its `<Composition>-<ratio>.mp4` name). */
    sourceVideoPath: videoPath && existsSync(videoPath) ? videoPath : null,
    masterMetrics,
    finalMetrics
  };
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);

  return {
    outDir,
    rawMixPath,
    masterWavPath,
    outVideoPath,
    reportPath,
    durationSec,
    speechIntervalsCount: mixResult.speechIntervalsMs.length,
    masterMetrics,
    finalMetrics
  };
}

function parseCliArgs(argv: readonly string[]): MixBroadcastOptions {
  let videoPath: string | undefined;
  let beatSheetPath: string | undefined;
  let outPath: string | undefined;
  let documentPath: string | undefined;
  let targetLufs: number | undefined;
  let truePeakDbtp: number | undefined;
  let attackMs: number | undefined;
  let releaseMs: number | undefined;
  let fadeOutMs: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = (): string | undefined => argv[i + 1];
    if (arg === "--video" && next()) videoPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--video=")) videoPath = resolve(process.cwd(), arg.slice("--video=".length));
    else if (arg === "--beat-sheet" && next()) beatSheetPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--beat-sheet=")) beatSheetPath = resolve(process.cwd(), arg.slice("--beat-sheet=".length));
    else if (arg === "--out" && next()) outPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--out=")) outPath = resolve(process.cwd(), arg.slice("--out=".length));
    else if (arg === "--document" && next()) documentPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--document=")) documentPath = resolve(process.cwd(), arg.slice("--document=".length));
    else if (arg === "--target-lufs" && next()) targetLufs = Number(argv[++i]!);
    else if (arg.startsWith("--target-lufs=")) targetLufs = Number(arg.slice("--target-lufs=".length));
    else if (arg === "--true-peak" && next()) truePeakDbtp = Number(argv[++i]!);
    else if (arg.startsWith("--true-peak=")) truePeakDbtp = Number(arg.slice("--true-peak=".length));
    else if (arg === "--attack-ms" && next()) attackMs = Number(argv[++i]!);
    else if (arg.startsWith("--attack-ms=")) attackMs = Number(arg.slice("--attack-ms=".length));
    else if (arg === "--release-ms" && next()) releaseMs = Number(argv[++i]!);
    else if (arg.startsWith("--release-ms=")) releaseMs = Number(arg.slice("--release-ms=".length));
    else if (arg === "--fade-out-ms" && next()) fadeOutMs = Number(argv[++i]!);
    else if (arg.startsWith("--fade-out-ms=")) fadeOutMs = Number(arg.slice("--fade-out-ms=".length));
  }

  return {
    videoPath,
    beatSheetPath,
    outPath,
    documentPath,
    targetLufs,
    truePeakDbtp,
    attackMs,
    releaseMs,
    fadeOutMs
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
  mixBroadcastAudio(parseCliArgs(process.argv.slice(2)))
    .then((res) => {
      console.log(
        `[mix-broadcast] ok -> ${res.outVideoPath ?? res.masterWavPath} ` +
          `(I=${res.finalMetrics.integratedLufs} LUFS, TP=${res.finalMetrics.truePeakDbtp} dBTP, ` +
          `duration=${res.durationSec.toFixed(2)}s)`
      );
    })
    .catch((err: unknown) => {
      console.error(`[mix-broadcast] FAILED: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
