/**
 * Film input for `aura3d film qa`: probes a video with `ffprobe` and streams it from `ffmpeg`, or reads a
 * directory of PNG frames, one frame at a time into a `FilmScanner`.
 *
 * The scan follows WCAG 2.2 SC 2.3.1; see `scanner.ts`, written after anomalyco/bloodshot (MIT).
 */
import { execFile, spawn } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { decodePng } from "../verify/frame.js";
import { FilmScanner, type FilmQaOptions, type FilmQaReport } from "./scanner.js";

const execFileAsync = promisify(execFile);

/** Frames are scaled down to this width before scanning; the analysis grid is far coarser. */
const MAX_SCAN_WIDTH = 512;
/** Relative gap between the nominal and average frame rate above which a film counts as variable rate. */
const VARIABLE_RATE_TOLERANCE = 0.01;

/** The film could not be scanned: missing input, missing tool, or a decode failure. */
export class FilmInputError extends Error {}

export interface FilmScanOptions extends FilmQaOptions {
  /** Frame rate of a frame directory. Required there, rejected for a video. */
  readonly fps?: number;
}

export interface FilmProbe {
  /** Size as displayed, after any rotation stored in the file. */
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly variableRate: boolean;
}

/** Scans a video file or a directory of PNG frames. Throws `FilmInputError` when the scan cannot run. */
export async function scanFilm(input: string, options: FilmScanOptions = {}): Promise<FilmQaReport> {
  const { fps, ...qa } = options;
  const stats = statSync(input, { throwIfNoEntry: false });
  if (!stats) throw new FilmInputError(`Film not found: ${input}`);
  if (stats.isDirectory()) {
    if (fps === undefined) throw new FilmInputError("A frame directory needs --fps <frames per second>.");
    return scanFrameDirectory(input, fps, qa);
  }
  if (fps !== undefined) throw new FilmInputError("--fps is only for a frame directory; a video carries its own frame rate.");
  return scanVideo(input, qa);
}

/** Reads the size and frame rate of the first video stream. */
export async function probeFilm(input: string): Promise<FilmProbe> {
  const binary = ffBinary("ffprobe");
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(binary, [
      "-v", "error",
      "-select_streams", "v:0",
      "-show_entries", "stream=width,height,r_frame_rate,avg_frame_rate:stream_side_data=rotation",
      "-of", "json",
      input
    ], { encoding: "utf8" }));
  } catch (error) {
    throw toolFailure(binary, error as NodeJS.ErrnoException & { readonly stderr?: string }, input);
  }
  const stream = (JSON.parse(stdout) as {
    readonly streams?: readonly {
      readonly width?: number;
      readonly height?: number;
      readonly r_frame_rate?: string;
      readonly avg_frame_rate?: string;
      readonly side_data_list?: readonly { readonly rotation?: number }[];
    }[];
  }).streams?.[0];
  if (!stream?.width || !stream.height) throw new FilmInputError(`No video stream in ${input}`);
  const nominal = parseRate(stream.r_frame_rate);
  const average = parseRate(stream.avg_frame_rate);
  const fps = average || nominal;
  if (!fps) throw new FilmInputError(`No frame rate in ${input}`);
  const rotation = stream.side_data_list?.find((entry) => entry.rotation !== undefined)?.rotation ?? 0;
  const sideways = Math.abs(rotation) % 180 === 90;
  return {
    width: sideways ? stream.height : stream.width,
    height: sideways ? stream.width : stream.height,
    fps,
    variableRate: nominal > 0 && average > 0 && Math.abs(nominal - average) / average > VARIABLE_RATE_TOLERANCE
  };
}

async function scanVideo(input: string, options: FilmQaOptions): Promise<FilmQaReport> {
  const probe = await probeFilm(input);
  const width = Math.min(MAX_SCAN_WIDTH, probe.width);
  const height = Math.max(1, Math.round((probe.height * width) / probe.width));
  const scanner = new FilmScanner(width, height, probe.fps, options, probe);
  await decodeVideo(input, width, height, (frame) => scanner.push(frame));
  const report = scanner.finish(input);
  if (report.frames === 0) throw new FilmInputError(`ffmpeg decoded no frames from ${input}`);
  if (!probe.variableRate) return report;
  return { ...report, warnings: ["The film has a variable frame rate, so flash rates are approximate.", ...report.warnings] };
}

/** Streams RGB24 frames through a pipe. `onFrame` gets the same buffer every time, so memory stays constant. */
async function decodeVideo(input: string, width: number, height: number, onFrame: (rgb: Uint8Array) => void): Promise<void> {
  const binary = ffBinary("ffmpeg");
  const child = spawn(binary, [
    "-v", "error", "-nostdin", "-xerror",
    "-i", input,
    "-map", "0:v:0",
    "-vf", `scale=${width}:${height}:flags=area`,
    "-fps_mode", "passthrough",
    "-f", "rawvideo", "-pix_fmt", "rgb24",
    "pipe:1"
  ], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
  const exited = new Promise<number | null>((resolveExit, rejectExit) => {
    child.on("error", rejectExit);
    child.on("close", resolveExit);
  });
  // Awaited below; this keeps a spawn failure from surfacing as an unhandled rejection first.
  exited.catch(() => undefined);

  const frame = new Uint8Array(width * height * 3);
  let filled = 0;
  try {
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
      for (let at = 0; at < chunk.length;) {
        const part = chunk.subarray(at, at + frame.length - filled);
        frame.set(part, filled);
        filled += part.length;
        at += part.length;
        if (filled < frame.length) continue;
        onFrame(frame);
        filled = 0;
      }
    }
  } catch (error) {
    child.kill();
    throw error;
  }
  let code: number | null;
  try {
    code = await exited;
  } catch (error) {
    throw toolFailure(binary, error as NodeJS.ErrnoException, input);
  }
  if (code !== 0) throw new FilmInputError(`${binary} could not decode ${input}: ${stderr.trim() || `exit code ${String(code)}`}`);
  if (filled !== 0) throw new FilmInputError(`${binary} stopped in the middle of a frame of ${input}`);
}

function scanFrameDirectory(directory: string, fps: number, options: FilmQaOptions): FilmQaReport {
  const order = new Intl.Collator("en", { numeric: true });
  const files = readdirSync(directory).filter((file) => file.toLowerCase().endsWith(".png")).sort(order.compare);
  if (files.length === 0) throw new FilmInputError(`No .png frames in ${directory}`);
  let scanner: FilmScanner | undefined;
  let size = "";
  for (const file of files) {
    let image: ReturnType<typeof decodePng>;
    try {
      image = decodePng(readFileSync(join(directory, file)));
    } catch (error) {
      throw new FilmInputError(`Cannot decode ${join(directory, file)}: ${(error as Error).message}`);
    }
    const imageSize = `${image.width}x${image.height}`;
    if (!scanner) {
      scanner = new FilmScanner(image.width, image.height, fps, options);
      size = imageSize;
    } else if (imageSize !== size) {
      throw new FilmInputError(`Mixed frame sizes: ${file} is ${imageSize}, but ${files[0]!} is ${size}`);
    }
    scanner.push(image.rgb);
  }
  return scanner!.finish(directory);
}

function ffBinary(name: "ffmpeg" | "ffprobe"): string {
  return process.platform === "win32" ? `${name}.exe` : name;
}

function toolFailure(binary: string, error: NodeJS.ErrnoException & { readonly stderr?: string }, input: string): FilmInputError {
  if (error.code === "ENOENT") return new FilmInputError(`${binary} was not found in PATH. Install FFmpeg, which provides ffmpeg and ffprobe.`);
  return new FilmInputError(`${binary} could not read ${input}: ${error.stderr?.trim() || error.message}`);
}

/** Parses an ffprobe rate such as `30000/1001`; 0 when it is missing or undefined (`0/0`). */
function parseRate(raw: string | undefined): number {
  const [numerator, denominator = 1] = (raw ?? "").split("/").map(Number);
  const rate = Number(numerator) / denominator;
  return Number.isFinite(rate) && rate > 0 ? rate : 0;
}
