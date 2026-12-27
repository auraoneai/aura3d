/**
 * `aura3d film qa`: argument parsing, output and exit codes around `scanFilm`.
 *
 * The scan follows WCAG 2.2 SC 2.3.1; see `scanner.ts`, written after anomalyco/bloodshot (MIT).
 */
import { resolve } from "node:path";
import { scanFilm, type FilmScanOptions } from "./decode.js";
import type { FilmFlashSpan, FilmQaReport } from "./scanner.js";

export const FILM_QA_USAGE =
  "aura3d film qa <video|frames-dir> [--fps 60] [--max-flashes 3] [--loop] [--strict] [--hold 2..3.5]... [--json]\n" +
  "  Checks a finished film for unsafe flashing (WCAG 2.3.1), black, dark or frozen spans and one-frame pops.\n" +
  "  --fps is required for a directory of .png frames and rejected for a video. --loop also checks the step from the last\n" +
  "  frame to the first. --hold marks an intentional still range in seconds. --strict fails on picture findings too.\n" +
  "  Needs ffmpeg and ffprobe in PATH for video. A pass is evidence, not a safety certification.\n" +
  "  Exit 0 passed (warnings possible), 1 flash violation or a finding with --strict, 2 bad arguments, input or decode error.";

/** Parses the arguments after `film qa`. Throws `RangeError` on anything it does not know. */
export function parseFilmQaArgs(argv: readonly string[]): { readonly input: string; readonly json: boolean; readonly options: FilmScanOptions } {
  let input: string | undefined;
  let fps: number | undefined;
  let maxFlashesPerSecond: number | undefined;
  let loop = false;
  let strict = false;
  let json = false;
  const holds: { readonly startSeconds: number; readonly endSeconds: number }[] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith("--")) {
      if (input !== undefined) throw new RangeError(`Unexpected argument "${token}": film qa checks one film at a time.`);
      input = token;
      continue;
    }
    const equals = token.indexOf("=");
    const flag = equals < 0 ? token : token.slice(0, equals);
    const value = (): string => {
      const raw = equals < 0 ? argv[++i] : token.slice(equals + 1);
      if (raw === undefined || raw === "" || raw.startsWith("--")) throw new RangeError(`${flag} needs a value.`);
      return raw;
    };
    if (flag === "--fps") {
      fps = Number(value());
      if (!Number.isFinite(fps) || fps <= 0) throw new RangeError("--fps needs a number above 0.");
    } else if (flag === "--max-flashes") {
      maxFlashesPerSecond = Number(value());
      if (!Number.isInteger(maxFlashesPerSecond) || maxFlashesPerSecond < 0) throw new RangeError("--max-flashes needs a whole number of 0 or more.");
    } else if (flag === "--hold") {
      holds.push(parseHold(value()));
    } else if (token === "--loop") loop = true;
    else if (token === "--strict") strict = true;
    else if (token === "--json") json = true;
    else throw new RangeError(`Unknown option "${token}".`);
  }
  if (input === undefined) throw new RangeError("Missing <video|frames-dir>.");
  return {
    input,
    json,
    options: {
      loop,
      strict,
      holds,
      ...(fps !== undefined ? { fps } : {}),
      ...(maxFlashesPerSecond !== undefined ? { maxFlashesPerSecond } : {})
    }
  };
}

/** Runs `film qa` and returns its exit code. */
export async function filmQaCommand(
  argv: readonly string[],
  io: { readonly cwd: string; stdout(s: string): void; stderr(s: string): void }
): Promise<number> {
  let parsed: ReturnType<typeof parseFilmQaArgs>;
  try {
    parsed = parseFilmQaArgs(argv);
  } catch (error) {
    io.stderr(`${(error as Error).message}\nUsage: ${FILM_QA_USAGE}`);
    return 2;
  }
  let report: FilmQaReport;
  try {
    report = await scanFilm(resolve(io.cwd, parsed.input), parsed.options);
  } catch (error) {
    io.stderr(`film qa: ${(error as Error).message}`);
    return 2;
  }
  io.stdout(parsed.json ? JSON.stringify(report, null, 2) : formatFilmQaReport(report));
  return report.passed ? 0 : 1;
}

/** Text form of a report: verdict, flash peaks, violations, then warnings. */
export function formatFilmQaReport(report: FilmQaReport): string {
  const lines = [
    `film qa: ${report.passed ? "PASS" : "FAIL"} ${report.source} (${report.width}x${report.height} @ ${Number(report.fps.toFixed(3))}fps, ${report.frames} frames)`,
    `  peak flashes per second in any area: ${report.flash.peakGeneral} general, ${report.flash.peakRed} saturated red`
  ];
  for (const span of report.flash.spans) if (span.violation) lines.push(`  FLASH ${describeFlashSpan(span, report.fps)}`);
  if (report.seam?.ok) lines.push(`  loop seam: ok (${String(report.seam.stepRatio)}x its neighbours)`);
  for (const warning of report.warnings) lines.push(`  warning: ${warning}`);
  return lines.join("\n");
}

/** One flash span as text: time, kind, scope, rate, area and box. */
export function describeFlashSpan(span: FilmFlashSpan, fps: number): string {
  const { x, y, w, h } = span.box;
  const area = `${(span.peakAreaFraction * 100).toFixed(1)}% of the ${span.scope === "full-frame" ? "frame" : "local window"}`;
  return `${(span.startFrame / fps).toFixed(2)}s to ${((span.endFrame + 1) / fps).toFixed(2)}s: ${span.kind} ${span.scope}, ` +
    `${span.peakFlashesPerSecond} per second over ${area}, box ${w}x${h} at ${x},${y}`;
}

function parseHold(raw: string): { readonly startSeconds: number; readonly endSeconds: number } {
  const match = /^(\d+(?:\.\d+)?)\.\.(\d+(?:\.\d+)?)$/.exec(raw);
  const startSeconds = Number(match?.[1]);
  const endSeconds = Number(match?.[2]);
  if (!match || endSeconds <= startSeconds) throw new RangeError(`--hold needs start..end in seconds, such as 2..3.5 (got "${raw}").`);
  return { startSeconds, endSeconds };
}
