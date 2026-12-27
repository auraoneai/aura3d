/**
 * Aura3D 6.4.2 (WP-20) — Zero-Credit Deterministic Offline 4K/60fps Film Exporter:
 * `aura3d render take <route-or-scene> --take <name> --mp4 <out.mp4> --fps 60 --res 1920x1080
 *   [--shutter-samples 8 --shutter-angle 170 --audio --path-trace --hush --no-qa --qa-loop]`
 *
 * Implements:
 *  - Deterministic rotary physical-shutter linear-light subframe weight curve (`computeShutterWeights`)
 *    and linear-light frame accumulator (`accumulateLinearLightSubframes`).
 *  - Optional 48 kHz stereo `OfflineAudioContext`-equivalent deterministic WAV track generation
 *    via `ProceduralSoundscape` (`--audio`).
 *  - Cross-platform (macOS / Windows / Linux) `ffmpeg` H.264 & ProRes muxing argument builder
 *    plus dry-run and live execution support.
 *  - Flash-safety and picture checks on the encoded film (`scanFilm`, skipped with `--no-qa`).
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  ProceduralSoundscape,
  type SoundscapeEvent
} from "@aura3d/rendering/procedural-soundscape";
import { describeFlashSpan } from "../film-qa/command.js";
import { scanFilm } from "../film-qa/decode.js";
import type { FilmQaReport } from "../film-qa/scanner.js";

export type RenderTakeCodec = "h264" | "prores";

export interface ShutterWeightCurve {
  readonly samples: number;
  readonly shutterAngleDeg: number;
  readonly shutterFraction: number;
  /** Normalized subframe timestamps within `[0, shutterFraction]` of one frame interval. */
  readonly offsets: readonly number[];
  /** Strictly positive linear-light physical shutter weights summing to `1.0`. */
  readonly weights: readonly number[];
}

export interface RenderTakeOptions {
  readonly target: string;
  readonly take: string;
  readonly mp4Out: string;
  readonly fps?: number;
  readonly width?: number;
  readonly height?: number;
  readonly shutterSamples?: number;
  readonly shutterAngle?: number;
  readonly audio?: boolean;
  readonly audioEvents?: readonly SoundscapeEvent[];
  readonly audioScale?: string;
  readonly pathTrace?: boolean;
  readonly hush?: boolean;
  readonly durationSeconds?: number;
  readonly codec?: RenderTakeCodec;
  readonly framePattern?: string;
  readonly dryRun?: boolean;
  readonly executeFfmpeg?: boolean;
  /** Scan the encoded film for unsafe flashing and picture faults. Default true. */
  readonly qa?: boolean;
  /** Also check the step from the last frame to the first, for a take that loops. */
  readonly qaLoop?: boolean;
  readonly json?: boolean;
  readonly cwd?: string;
}

export interface RenderTakeReport {
  /** Encoded, and passed the film check unless it was turned off with `--no-qa`. */
  readonly ok: boolean;
  readonly dryRun: boolean;
  readonly executedFfmpeg: boolean;
  readonly target: string;
  readonly take: string;
  readonly mp4Out: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationSeconds: number;
  readonly totalFrames: number;
  readonly totalSubframes: number;
  readonly codec: RenderTakeCodec;
  readonly pathTrace: boolean;
  readonly hush: boolean;
  readonly shutter: ShutterWeightCurve;
  readonly audio: {
    readonly enabled: boolean;
    readonly sampleRate: number;
    readonly channels: number;
    readonly wavPath?: string;
    readonly wavBytes?: number;
    readonly peakDb?: number;
  };
  readonly ffmpegBinary: string;
  readonly ffmpegArgs: readonly string[];
  /** ffmpeg's exit code; the film check does not change it. */
  readonly exitCode: number;
  readonly error?: string;
  /** Film check of the encoded output. */
  readonly qa?: FilmQaReport;
  /** Why the film check could not run; `ok` is false then. */
  readonly qaSkippedReason?: string;
}

export const RENDER_TAKE_USAGE =
  "aura3d render take <route-or-scene> --take <name> --mp4 <out.mp4> --fps 60 --res 1920x1080 [--shutter-samples 8 --shutter-angle 170 --audio --path-trace --hush --duration 4 --codec h264|prores --no-qa --qa-loop --dry-run --json]";

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

/**
 * Compute deterministic linear-light subframe weights across a physical rotary camera shutter
 * (`samples` in `[1, 64]`, `angleDeg` in `(0, 360]`). Exact sum of `weights` is normalized to `1.0`.
 */
export function computeShutterWeights(samples: number, angleDeg = 170): ShutterWeightCurve {
  if (!Number.isInteger(samples) || samples < 1 || samples > 64) {
    throw new RangeError(`shutterSamples must be an integer in [1, 64] (got ${String(samples)}).`);
  }
  if (typeof angleDeg !== "number" || !Number.isFinite(angleDeg) || angleDeg <= 0 || angleDeg > 360) {
    throw new RangeError(`shutterAngle must be a finite number in (0, 360] (got ${String(angleDeg)}).`);
  }

  const shutterFraction = angleDeg / 360;
  if (samples === 1) {
    return {
      samples: 1,
      shutterAngleDeg: angleDeg,
      shutterFraction,
      offsets: [0],
      weights: [1]
    };
  }

  // Physical mechanical rotary shutter aperture curve: brief open ramp, steady plateau, close ramp.
  const offsets: number[] = [];
  const raw: number[] = [];
  const rampEdge = 0.16;

  for (let i = 0; i < samples; i++) {
    const u = (i + 0.5) / samples; // midpoint quadrature avoids endpoint aliasing
    offsets.push(Number((u * shutterFraction).toFixed(8)));
    let w = 1.0;
    if (u < rampEdge) {
      const t = u / rampEdge;
      w = 0.35 + 0.65 * (0.5 - 0.5 * Math.cos(Math.PI * t));
    } else if (u > 1 - rampEdge) {
      const t = (1 - u) / rampEdge;
      w = 0.35 + 0.65 * (0.5 - 0.5 * Math.cos(Math.PI * t));
    }
    raw.push(w);
  }

  let sum = 0;
  for (let i = 0; i < raw.length; i++) sum += raw[i]!;
  const weights = raw.map((w) => w / sum);
  // Adjust center element for exact IEEE-754 sum === 1.0.
  let exactSum = 0;
  for (let i = 0; i < weights.length; i++) exactSum += weights[i]!;
  const center = Math.floor(weights.length / 2);
  weights[center] = weights[center]! + (1 - exactSum);

  return {
    samples,
    shutterAngleDeg: angleDeg,
    shutterFraction,
    offsets,
    weights
  };
}

/**
 * Accumulate linear-light subframe float buffers using normalized physical shutter weights.
 */
export function accumulateLinearLightSubframes(
  subframes: readonly Float32Array[],
  weights: readonly number[]
): Float32Array {
  if (subframes.length === 0 || subframes.length !== weights.length) {
    throw new RangeError(
      `subframes (${subframes.length}) and weights (${weights.length}) must be non-empty and match in length.`
    );
  }
  const len = subframes[0]!.length;
  const out = new Float32Array(len);
  for (let s = 0; s < subframes.length; s++) {
    const frame = subframes[s]!;
    if (frame.length !== len) {
      throw new RangeError(`Subframe ${s} length (${frame.length}) does not match subframe 0 (${len}).`);
    }
    const w = weights[s]!;
    for (let i = 0; i < len; i++) {
      out[i]! += frame[i]! * w;
    }
  }
  return out;
}

export function parseResolution(raw: string): { readonly width: number; readonly height: number } {
  const m = /^(\d+)x(\d+)$/i.exec(raw.trim());
  if (!m) {
    throw new RangeError(`Invalid --res "${raw}" (expected WxH such as 1920x1080 or 3840x2160).`);
  }
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width > 7680 || height > 4320) {
    throw new RangeError(`Resolution ${width}x${height} out of supported range [64x64 .. 7680x4320].`);
  }
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new RangeError(`Resolution ${width}x${height} must have even dimensions for YUV 4:2:0/4:2:2 video encoding.`);
  }
  return { width, height };
}

export function buildFfmpegRenderArgs(options: {
  readonly framePattern: string;
  readonly outputPath: string;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly audioWavPath?: string;
  readonly codec?: RenderTakeCodec;
}): readonly string[] {
  const codec = options.codec ?? "h264";
  const args: string[] = [
    "-y",
    "-framerate",
    String(options.fps),
    "-i",
    options.framePattern
  ];

  if (options.audioWavPath) {
    args.push("-i", options.audioWavPath);
  }

  args.push("-vf", `scale=${options.width}:${options.height}:flags=lanczos`);

  if (codec === "prores") {
    args.push("-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le");
  } else {
    args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-preset", "slow", "-movflags", "+faststart");
  }

  if (options.audioWavPath) {
    if (codec === "prores") {
      args.push("-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", "-shortest");
    } else {
      args.push("-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2", "-shortest");
    }
  } else {
    args.push("-an");
  }

  args.push(options.outputPath);
  return args;
}

export function parseRenderTakeArgs(argv: readonly string[]): RenderTakeOptions {
  const valueFlags = new Set([
    "--take",
    "--mp4",
    "--fps",
    "--res",
    "--shutter-samples",
    "--shutter-angle",
    "--duration",
    "--codec",
    "--frame-pattern",
    "--audio-scale",
    "--cwd"
  ]);

  const readOpt = (flagName: string): string | undefined => {
    const idx = argv.indexOf(flagName);
    if (idx < 0 || idx + 1 >= argv.length) return undefined;
    return argv[idx + 1];
  };

  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok.startsWith("--")) {
      if (valueFlags.has(tok)) i++;
      continue;
    }
    positionals.push(tok);
  }

  // Strip optional leading `render` / `take` subcommand tokens if passed directly from CLI argv.
  const filteredPos = positionals.filter((p, idx) => !(idx === 0 && p === "render") && !(idx <= 1 && p === "take"));
  const target = filteredPos[0];
  if (!target) {
    throw new RangeError(`Missing <route-or-scene> argument. Usage: ${RENDER_TAKE_USAGE}`);
  }

  const take = readOpt("--take") ?? "default";
  const mp4Out = readOpt("--mp4");
  if (!mp4Out) {
    throw new RangeError(`Missing --mp4 <out.mp4> option. Usage: ${RENDER_TAKE_USAGE}`);
  }

  const fpsRaw = readOpt("--fps");
  const fps = fpsRaw !== undefined ? Number(fpsRaw) : 60;
  const res = parseResolution(readOpt("--res") ?? "1920x1080");
  const shutterSamplesRaw = readOpt("--shutter-samples");
  const shutterSamples = shutterSamplesRaw !== undefined ? Number(shutterSamplesRaw) : 8;
  const shutterAngleRaw = readOpt("--shutter-angle");
  const shutterAngle = shutterAngleRaw !== undefined ? Number(shutterAngleRaw) : 170;
  const durationRaw = readOpt("--duration");
  const durationSeconds = durationRaw !== undefined ? Number(durationRaw) : 3;
  const codecRaw = (readOpt("--codec") ?? "h264") as RenderTakeCodec;
  if (codecRaw !== "h264" && codecRaw !== "prores") {
    throw new RangeError(`Unsupported --codec "${String(codecRaw)}" (expected "h264" or "prores").`);
  }

  return {
    target,
    take,
    mp4Out,
    fps,
    width: res.width,
    height: res.height,
    shutterSamples,
    shutterAngle,
    audio: argv.includes("--audio"),
    audioScale: readOpt("--audio-scale"),
    pathTrace: argv.includes("--path-trace"),
    hush: argv.includes("--hush"),
    durationSeconds,
    codec: codecRaw,
    framePattern: readOpt("--frame-pattern"),
    dryRun: argv.includes("--dry-run"),
    qa: !argv.includes("--no-qa"),
    qaLoop: argv.includes("--qa-loop"),
    json: argv.includes("--json"),
    cwd: readOpt("--cwd")
  };
}

export async function runRenderTakeCommand(args: readonly string[] | RenderTakeOptions): Promise<RenderTakeReport> {
  const opts = Array.isArray(args) ? parseRenderTakeArgs(args) : (args as RenderTakeOptions);

  if (!opts.target || !opts.target.trim()) {
    throw new RangeError("target route or scene must be a non-empty string.");
  }
  if (!opts.take || !opts.take.trim()) {
    throw new RangeError("take name must be a non-empty string.");
  }
  if (!opts.mp4Out || !opts.mp4Out.trim()) {
    throw new RangeError("mp4Out path must be a non-empty string.");
  }

  const fps = opts.fps ?? 60;
  if (!Number.isFinite(fps) || fps < 1 || fps > 240) {
    throw new RangeError(`fps must be in [1, 240] (got ${String(fps)}).`);
  }
  const width = opts.width ?? 1920;
  const height = opts.height ?? 1080;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width % 2 !== 0 || height % 2 !== 0) {
    throw new RangeError(`Invalid resolution ${width}x${height} (must be even integers >= 64).`);
  }
  const durationSeconds = opts.durationSeconds ?? 3;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 600) {
    throw new RangeError(`durationSeconds must be in (0, 600] (got ${String(durationSeconds)}).`);
  }

  const shutter = computeShutterWeights(opts.shutterSamples ?? 8, opts.shutterAngle ?? 170);
  const cwd = opts.cwd ? resolve(opts.cwd) : process.cwd();
  const mp4Out = resolve(cwd, opts.mp4Out);
  const codec: RenderTakeCodec = opts.codec ?? "h264";
  const pathTrace = opts.pathTrace === true;
  const hush = opts.hush === true;
  const dryRun = opts.dryRun === true;
  const totalFrames = Math.max(1, Math.round(durationSeconds * fps));
  const totalSubframes = totalFrames * shutter.samples;
  const framePattern = opts.framePattern
    ? resolve(cwd, opts.framePattern)
    : resolve(dirname(mp4Out), `.aura3d-take-${opts.take}-frames`, "frame-%06d.png");

  let audioWavPath: string | undefined;
  let audioWavBytes: number | undefined;
  let audioPeakDb: number | undefined;

  if (opts.audio) {
    const soundscape = new ProceduralSoundscape({
      offlineClock: true,
      generativeScale: opts.audioScale ?? "pentatonic-major",
      limiterDb: -14
    });
    const events: readonly SoundscapeEvent[] = opts.audioEvents ?? [
      { kind: "ambience", timeSeconds: 0, durationSeconds, gain: 0.25 },
      ...soundscape.generateChordProgression(durationSeconds, 72)
    ];
    const pcm = soundscape.renderOfflinePcm(events, durationSeconds, 48000);
    const wav = soundscape.renderOfflineWav(events, durationSeconds, 48000);
    audioPeakDb = pcm.peakDb;
    audioWavBytes = wav.byteLength;
    audioWavPath = `${mp4Out}.audio.wav`;
    if (!dryRun) {
      mkdirSync(dirname(audioWavPath), { recursive: true });
      writeFileSync(audioWavPath, wav);
    }
    soundscape.dispose();
  }

  const ffmpegBinary = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const ffmpegArgs = buildFfmpegRenderArgs({
    framePattern,
    outputPath: mp4Out,
    fps,
    width,
    height,
    audioWavPath,
    codec
  });

  if (dryRun || opts.executeFfmpeg === false) {
    return {
      ok: true,
      dryRun: true,
      executedFfmpeg: false,
      target: opts.target,
      take: opts.take,
      mp4Out,
      width,
      height,
      fps,
      durationSeconds,
      totalFrames,
      totalSubframes,
      codec,
      pathTrace,
      hush,
      shutter,
      audio: {
        enabled: Boolean(opts.audio),
        sampleRate: 48000,
        channels: 2,
        wavPath: audioWavPath,
        wavBytes: audioWavBytes,
        peakDb: audioPeakDb
      },
      ffmpegBinary,
      ffmpegArgs,
      exitCode: 0
    };
  }

  // Real execution path: verify ffmpeg is installed and frame directory exists.
  const probe = spawnSync(ffmpegBinary, ["-version"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    return {
      ok: false,
      dryRun: false,
      executedFfmpeg: false,
      target: opts.target,
      take: opts.take,
      mp4Out,
      width,
      height,
      fps,
      durationSeconds,
      totalFrames,
      totalSubframes,
      codec,
      pathTrace,
      hush,
      shutter,
      audio: {
        enabled: Boolean(opts.audio),
        sampleRate: 48000,
        channels: 2,
        wavPath: audioWavPath,
        wavBytes: audioWavBytes,
        peakDb: audioPeakDb
      },
      ffmpegBinary,
      ffmpegArgs,
      exitCode: 127,
      error: `ffmpeg executable ("${ffmpegBinary}") was not found in PATH.`
    };
  }

  const framesDir = dirname(framePattern);
  if (!existsSync(framesDir)) {
    return {
      ok: false,
      dryRun: false,
      executedFfmpeg: false,
      target: opts.target,
      take: opts.take,
      mp4Out,
      width,
      height,
      fps,
      durationSeconds,
      totalFrames,
      totalSubframes,
      codec,
      pathTrace,
      hush,
      shutter,
      audio: {
        enabled: Boolean(opts.audio),
        sampleRate: 48000,
        channels: 2,
        wavPath: audioWavPath,
        wavBytes: audioWavBytes,
        peakDb: audioPeakDb
      },
      ffmpegBinary,
      ffmpegArgs,
      exitCode: 2,
      error: `Captured frame directory does not exist: ${framesDir}`
    };
  }

  mkdirSync(dirname(mp4Out), { recursive: true });
  const runResult = spawnSync(ffmpegBinary, [...ffmpegArgs], { encoding: "utf8" });
  const exitCode = runResult.status ?? 1;
  let qa: FilmQaReport | undefined;
  let qaSkippedReason: string | undefined;
  if (exitCode === 0 && opts.qa !== false) {
    try {
      qa = await scanFilm(mp4Out, { loop: opts.qaLoop === true });
    } catch (error) {
      qaSkippedReason = (error as Error).message;
    }
  }
  const flash = qa?.flash.spans.find((span) => span.violation);
  let error: string | undefined;
  if (exitCode !== 0) error = runResult.stderr || runResult.error?.message || "ffmpeg failed";
  else if (qa && flash) error = `Unsafe flashing at ${describeFlashSpan(flash, qa.fps)}. The film was kept for inspection: ${mp4Out}`;
  return {
    ok: exitCode === 0 && qaSkippedReason === undefined && qa?.passed !== false,
    dryRun: false,
    executedFfmpeg: true,
    target: opts.target,
    take: opts.take,
    mp4Out,
    width,
    height,
    fps,
    durationSeconds,
    totalFrames,
    totalSubframes,
    codec,
    pathTrace,
    hush,
    shutter,
    audio: {
      enabled: Boolean(opts.audio),
      sampleRate: 48000,
      channels: 2,
      wavPath: audioWavPath,
      wavBytes: audioWavBytes,
      peakDb: audioPeakDb
    },
    ffmpegBinary,
    ffmpegArgs,
    exitCode,
    error,
    ...(qa ? { qa } : {}),
    ...(qaSkippedReason !== undefined ? { qaSkippedReason } : {})
  };
}
