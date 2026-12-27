#!/usr/bin/env tsx
/**
 * qc-broadcast.ts — Generalized 11-gate YouTube Broadcast QC CLI.
 *
 * Evaluates 11 explicit broadcast gates and writes `qc.json` (`BroadcastQcReport`, schema 1.2):
 *   1. `ffprobeStream`       — 1920x1080 or 1080x1920 (or preview with `--allow-preview`), h264, yuv420p, >= 24fps, 48 kHz stereo audio
 *   2. `realGpuProvenance`   — reads `plate-manifest.json`; fails SwiftShader/llvmpipe/software, dpr < 1, or frameStride > 1 unless `--allow-swiftshader`
 *   3. `dHashMotionDelta`    — samples >= 4 timestamps via FFmpeg raw RGB24, computes 64-bit dHashes, fails if >= 50% consecutive transitions have hammingDistance === 0
 *   4. `audioLoudness`       — -14 LUFS +/- 1.5 LU and true peak <= -1.0 dBTP (bypassed with `--allow-silent`)
 *   5. `avSync`              — |videoDuration - audioDuration| <= max(0.033s, 1/fps) (bypassed with `--allow-silent`)
 *   6. `flashSafetyWcag`     — WCAG 2.3.1 sRGB-to-linear luminance + saturated-red flash tracker (<= 3 flashes/sec rolling window)
 *                              over 25% of the frame, plus `src/qc/film-scanner.ts` for 25% of a 341x256-equivalent window
 *   7. `paidTierRights`      — `beat-sheet.json` `provenance.paidTierVerified === true`; a `procedural`
 *                              music bed is rights-clean by construction (bypassed with `--allow-silent`)
 *   8. `captionsAndVariety`  — non-empty `.srt`/`.vtt` + shot variety & non-boilerplate hook title check
 *   9. `textSafety`          — `readcheck.json` exists with `mode: "exact"` and `passed: true`, covers the
 *                              video's aspect, matches the document's episode id + text fingerprint, and
 *                              probed the composition being graded (missing report tolerated only with
 *                              `--allow-preview` / `--allow-missing-readcheck`)
 *  10. `slopLint`            — `src/qc/slop-lint.ts` on the document (+ readcheck boxes, flash result and the
 *                              anti-repeat log): floor findings fail, reflex findings fail unless waived in
 *                              `editorial.slopWaivers`, finish findings are reported only
 *  11. `slideshowRisk`       — `src/runbook.ts`: > 30 % of runtime in shots where nothing moves fails; advisory
 *                              (always passes, still reported) with `--allow-preview`
 *
 * Optional non-gating `cost` section: `dist/episodes/cost/ledger.json` summarized as `{ totalUsd, byRoute }`.
 * A passing final (non-preview) run appends the episode to `<project>/.aura3d/episodes.log.json`.
 *
 * Non-blocking `advisories` (pacing lint RL001–RL012 from `scripts/pacing-lint.ts`) never affect `passed`.
 *
 * Usage:
 *   tsx scripts/qc-broadcast.ts --dir <dir> [--video <mp4>] [--plate-manifest <json>]
 *     [--beat-sheet <json>] [--document <json>] [--captions <srt|vtt>] [--readcheck <json>] [--composition <id>]
 *     [--cost-ledger <json>] [--no-episode-log]
 *     [--allow-swiftshader] [--allow-silent] [--allow-preview] [--allow-missing-readcheck]
 */

import { readEpisodeLog, recordEpisode, type EpisodeLogEntry } from "../src/anti-repeat.js";
import type { EpisodeDocument } from "../src/episode-document.js";
import { FilmScanner, type FilmFlashSpan } from "../src/qc/film-scanner.js";
import { runSlopLint, type SlopFinding, type SlopReport } from "../src/qc/slop-lint.js";
import { textFingerprint, type ReadcheckReport } from "../src/readcheck/core.js";
import { analyzeSlideshowRiskAllAspects, type SlideshowShotRisk } from "../src/runbook.js";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { PAID_TIERS, resolveFfBinary, type BroadcastBeatSheet } from "./audio-prism.js";
import { measureEbur128 } from "./mix-broadcast.js";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TEMPLATE_ROOT = resolve(__dirname, "..");

const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|software|softpipe|microsoft basic render|mesa offscreen/i;
const BOILERPLATE_HOOK_RE =
  /^(untitled|test(\s+video)?|episode\s*#?\d+|video\s*#?\d+|short\s*#?\d+|daily\s+(video|short)\s*#?\d+|auto[- ]?generated|placeholder|lorem ipsum|new scene|my scene)$/i;

// Precompute 8-bit sRGB -> linear light LUT for WCAG 2.3.1 relative luminance.
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export interface PlateManifestLike {
  readonly schema?: string;
  readonly backend?: string;
  readonly glRenderer?: string;
  readonly realGpuVerified?: boolean;
  readonly dpr?: number;
  readonly frameStride?: number;
  readonly aspect?: string;
  readonly fps?: number;
  readonly width?: number;
  readonly height?: number;
  readonly durationSec?: number;
  readonly videoMp4?: string;
  readonly captionsVtt?: string;
  readonly captionsSrt?: string;
  readonly shots?: ReadonlyArray<ShotVarietyInput>;
  /** `scene render --skip-proof` ran the full render without a matching `scene proof` (LR-WP-4). */
  readonly proofSkipped?: boolean;
}

export interface ShotVarietyInput {
  readonly shotId?: string;
  readonly presetId?: string;
  readonly startTime?: number;
  readonly endTime?: number;
  readonly startSec?: number;
  readonly endSec?: number;
  readonly cameraSubject?: readonly [number, number, number];
  readonly cameraRail?: unknown;
  readonly cameraPortrait?: unknown;
  readonly chapterTitle?: string;
}

export interface DHashMotionResult {
  readonly passed: boolean;
  readonly framesSampled: number;
  readonly hashes: readonly string[];
  readonly transitions: readonly number[];
  readonly zeroDeltaTransitions: number;
  readonly duplicateRatio: number;
  readonly minHammingDistance: number;
  readonly maxHammingDistance: number;
  readonly reason?: string;
}

export interface WcagFlashResult {
  readonly passed: boolean;
  readonly framesAnalyzed: number;
  readonly fps: number;
  readonly maxGeneralFlashesPerSec: number;
  readonly maxRedFlashesPerSec: number;
  readonly generalTransitionsTotal: number;
  readonly redTransitionsTotal: number;
  readonly worstGeneralAtSec: number;
  readonly worstRedAtSec: number;
  /** Flash spans found by `FilmScanner`, including flashes too small for the whole-frame limit. `small-patch` spans only warn. */
  readonly spans?: readonly FilmFlashSpan[];
}

export interface ShotVarietyResult {
  readonly passed: boolean;
  readonly shotCount: number;
  readonly distinctPresets: number;
  readonly distinctDurations: number;
  readonly boilerplateHookDetected: boolean;
  readonly issues: readonly string[];
}

export interface CaptionParseResult {
  readonly valid: boolean;
  readonly format: "srt" | "vtt" | "unknown";
  readonly cueCount: number;
  readonly errors: readonly string[];
}

export interface BroadcastQcGateBase {
  readonly passed: boolean;
  readonly skipped?: boolean;
  readonly reason?: string;
  readonly [key: string]: unknown;
}

/**
 * Structural mirror of `PacingAdvisory` from `scripts/pacing-lint.ts` (kept local so QC never
 * hard-depends on the linter module being present).
 */
export interface PacingAdvisoryLike {
  readonly code: string;
  readonly severity: "info" | "warn";
  readonly t?: number;
  readonly shotId?: string;
  readonly message: string;
  readonly fix?: string;
}

export interface TextSafetyGate extends BroadcastQcGateBase {
  readonly readcheckPath: string | null;
  readonly issueCount: number;
}

export interface SlopLintGate extends BroadcastQcGateBase {
  readonly floor: number;
  readonly reflexUnwaived: number;
  readonly finish: number;
  readonly waived: readonly string[];
  readonly houseStyle: boolean;
  readonly findings: readonly SlopFinding[];
}

export interface SlideshowRiskGate extends BroadcastQcGateBase {
  /** True when the gate only advises (preview): `passed` stays true even when `risky`. */
  readonly advisory: boolean;
  /** The plan would render as stills (> 30 % of runtime flagged). */
  readonly risky: boolean;
  readonly aspect: string | null;
  readonly flaggedFraction: number;
  readonly flaggedSec: number;
  readonly runtimeSec: number;
  readonly flaggedShots: readonly string[];
}

export interface CostLedgerEntryLike {
  readonly at: string;
  readonly route: string;
  readonly purpose: string;
  readonly usd: number;
  readonly estimated: boolean;
}

export interface CostSummary {
  readonly ledgerPath: string;
  readonly totalUsd: number;
  readonly byRoute: Readonly<Record<string, number>>;
  readonly entries: number;
  readonly estimatedUsd: number;
}

export interface BroadcastQcReport {
  readonly schema: "aura3d.broadcast-qc/1.2";
  readonly episodeId: string | null;
  readonly checkedAt: string;
  readonly videoPath: string;
  readonly passed: boolean;
  readonly gates: {
    readonly ffprobeStream: BroadcastQcGateBase;
    readonly realGpuProvenance: BroadcastQcGateBase;
    readonly dHashMotionDelta: DHashMotionResult;
    readonly audioLoudness: BroadcastQcGateBase;
    readonly avSync: BroadcastQcGateBase;
    readonly flashSafetyWcag: WcagFlashResult;
    readonly paidTierRights: BroadcastQcGateBase;
    readonly captionsAndVariety: BroadcastQcGateBase;
    readonly textSafety: TextSafetyGate;
    readonly slopLint: SlopLintGate;
    readonly slideshowRisk: SlideshowRiskGate;
  };
  /** Pacing lint advisories (never affect `passed`). */
  readonly advisories: readonly PacingAdvisoryLike[];
  /** Per-episode spend from `dist/episodes/cost/ledger.json` (non-gating; absent when no ledger). */
  readonly cost?: CostSummary;
  /** Anti-repeat log written by a passing final run (null when not recorded). */
  readonly episodeLog?: { readonly path: string | null; readonly error?: string };
}

export interface BroadcastQcOptions {
  readonly dir?: string;
  readonly videoPath?: string;
  readonly plateManifestPath?: string;
  readonly beatSheetPath?: string;
  readonly documentPath?: string;
  readonly captionsPath?: string;
  readonly allowSwiftshader?: boolean;
  readonly allowSilent?: boolean;
  readonly allowPreview?: boolean;
  readonly sampleCount?: number;
  /** Explicit `readcheck.json` path (default discovery: `<dir>/readcheck.json`, `<dir>/qc/readcheck.json`, `<dir>/../qc/readcheck.json`). */
  readonly readcheckPath?: string;
  /** Tolerate a missing readcheck report (defaults to `allowPreview`). */
  readonly allowMissingReadcheck?: boolean;
  /**
   * Remotion composition the video was rendered from. Default: inferred from the video name
   * (`<Composition>-<16x9|9x16>.mp4`) or, for a muxed master, from `mix-report.json`'s
   * `sourceVideoPath`.
   */
  readonly compositionId?: string;
  /** Explicit cost ledger (default discovery: `<dir>/../cost/ledger.json`, `<template>/dist/episodes/cost/ledger.json`). */
  readonly costLedgerPath?: string;
  /** Project whose `.aura3d/episodes.log.json` is read (slop finish rules) and appended (default: template root). */
  readonly projectDir?: string;
  /** Append a passing final run to the anti-repeat log (default true; never in preview). */
  readonly recordEpisodeLog?: boolean;
}

/** Pure gate-10 evaluation. `doc` null → skipped (passes only in preview). */
export function evaluateSlopLintGate(
  doc: EpisodeDocument | null,
  inputs: {
    readonly readcheck?: ReadcheckReport | null;
    readonly flashSafety?: { readonly passed: boolean; readonly maxGeneralFlashesPerSec?: number; readonly maxRedFlashesPerSec?: number } | null;
    readonly log?: readonly EpisodeLogEntry[];
    readonly allowPreview?: boolean;
  } = {}
): SlopLintGate {
  if (!doc) {
    const passed = Boolean(inputs.allowPreview);
    return {
      passed,
      skipped: true,
      floor: 0,
      reflexUnwaived: 0,
      finish: 0,
      waived: [],
      houseStyle: false,
      findings: [],
      reason: passed ? "no episode document; slop lint skipped (preview)" : "no episode document found. Fix: pass --document <json>."
    };
  }
  const report: SlopReport = runSlopLint({
    doc,
    ...(inputs.readcheck !== undefined ? { readcheck: inputs.readcheck } : {}),
    ...(inputs.flashSafety !== undefined ? { flashSafety: inputs.flashSafety } : {}),
    ...(inputs.log ? { log: inputs.log } : {})
  });
  const blocking = report.findings.filter((f) => f.tier === "floor" || (f.tier === "reflex" && !f.waived));
  return {
    passed: report.passed,
    floor: report.counts.floor,
    reflexUnwaived: report.counts.reflexUnwaived,
    finish: report.counts.finish,
    waived: report.waived,
    houseStyle: report.houseStyle,
    findings: report.findings,
    ...(report.invalidWaivers.length > 0 ? { invalidWaivers: report.invalidWaivers } : {}),
    ...(!report.passed
      ? { reason: [...new Set(blocking.map((f) => `${f.tier}:${f.rule}`))].join(", ") + ". Fix: run `scene slop` for details." }
      : {})
  };
}

/** Pure gate-11 evaluation: advisory (never failing) in preview, blocking otherwise. */
export function evaluateSlideshowRiskGate(doc: EpisodeDocument | null, opts: { readonly allowPreview?: boolean } = {}): SlideshowRiskGate {
  const advisory = Boolean(opts.allowPreview);
  if (!doc || !Array.isArray(doc.shots) || doc.shots.length === 0) {
    return {
      passed: advisory,
      skipped: true,
      advisory,
      risky: false,
      aspect: null,
      flaggedFraction: 0,
      flaggedSec: 0,
      runtimeSec: 0,
      flaggedShots: [],
      reason: advisory ? "no shots in document; slideshow risk not evaluated (preview)" : "no shots in document; slideshow risk cannot be evaluated"
    };
  }
  const r = analyzeSlideshowRiskAllAspects(doc);
  const flagged = r.shots.filter((s: SlideshowShotRisk) => s.flagged).map((s) => s.shotId);
  const risky = r.failed;
  const pct = `${(r.flaggedFraction * 100).toFixed(0)}%`;
  return {
    passed: advisory || !risky,
    advisory,
    risky,
    aspect: r.aspect,
    flaggedFraction: r.flaggedFraction,
    flaggedSec: r.flaggedSec,
    runtimeSec: r.runtimeSec,
    flaggedShots: flagged,
    ...(risky
      ? {
          reason: `${pct} of runtime (${r.aspect}) is static: no rail move ≥ 2% of subject distance, no 3D beat, no character motion, ≤ 1 overlay${advisory ? " (advisory in preview)" : ""}. Fix: add camera rails, explainer3d beats or overlays to: ${flagged.join(", ")}`
        }
      : {})
  };
}

/** Summarize a parsed cost ledger (`{ entries: CostEntry[] }`); null for anything else. */
export function summarizeCostLedger(ledger: unknown, ledgerPath: string): CostSummary | null {
  const entries = (ledger as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return null;
  const byRoute: Record<string, number> = {};
  let total = 0;
  let estimated = 0;
  let count = 0;
  for (const e of entries as Partial<CostLedgerEntryLike>[]) {
    if (!e || typeof e.usd !== "number" || !Number.isFinite(e.usd)) continue;
    const route = typeof e.route === "string" && e.route ? e.route : "unknown";
    byRoute[route] = (byRoute[route] ?? 0) + e.usd;
    total += e.usd;
    if (e.estimated === true) estimated += e.usd;
    count += 1;
  }
  const r6 = (x: number): number => Math.round(x * 1e6) / 1e6;
  return {
    ledgerPath,
    totalUsd: r6(total),
    byRoute: Object.fromEntries(Object.entries(byRoute).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, r6(v)])),
    entries: count,
    estimatedUsd: r6(estimated)
  };
}

const EDITORIAL_OUTPUT_RE = /^([A-Za-z][A-Za-z0-9]*)-(?:16x9|9x16)\.mp4$/;

/**
 * The editorial composition a broadcast video was rendered from, or null when it cannot be told.
 * Order: explicit id → `<Composition>-<ratio>.mp4` file name → `mix-report.json` next to the
 * video whose `outVideoPath` is this video and whose `sourceVideoPath` is an editorial output.
 */
export function resolveGradedComposition(videoPath: string, explicit?: string): string | null {
  if (explicit && explicit.trim()) return explicit.trim();
  const direct = EDITORIAL_OUTPUT_RE.exec(videoPath.split(/[\\/]/).pop() ?? "");
  if (direct) return direct[1]!;
  const reportPath = join(dirname(videoPath), "mix-report.json");
  if (!existsSync(reportPath)) return null;
  try {
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as { outVideoPath?: string; sourceVideoPath?: string | null };
    if (!report.outVideoPath || resolve(report.outVideoPath) !== resolve(videoPath) || !report.sourceVideoPath) return null;
    const src = EDITORIAL_OUTPUT_RE.exec(report.sourceVideoPath.split(/[\\/]/).pop() ?? "");
    return src ? src[1]! : null;
  } catch {
    return null;
  }
}

interface ReadcheckReportLike {
  readonly schema?: string;
  readonly mode?: string;
  readonly passed?: boolean;
  readonly episodeId?: string;
  readonly textFingerprint?: string;
  readonly aspects?: Readonly<
    Record<string, { readonly passed?: boolean; readonly issues?: readonly unknown[]; readonly composition?: string } | undefined>
  >;
}

/** Pure gate-9 evaluation from a parsed `readcheck.json` (null = not found). */
export function evaluateTextSafetyGate(
  report: ReadcheckReportLike | null,
  readcheckPath: string | null,
  options: {
    readonly allowMissingReadcheck?: boolean;
    /** Aspect of the video under QC; the report must contain a passing result for it. */
    readonly requiredAspect?: "16:9" | "9:16" | null;
    /** Episode id + text fingerprint of the document under QC; a mismatch means a stale report. */
    readonly expectedEpisodeId?: string | null;
    readonly expectedFingerprint?: string | null;
    /**
     * Composition the graded video was rendered from: the report's probed composition (for the
     * required aspect, else every aspect) must equal it. `null` = QC could not tell which
     * composition the video is, so the report cannot be matched; `undefined` = not checked.
     */
    readonly expectedComposition?: string | null;
  } = {}
): TextSafetyGate {
  if (!report) {
    return options.allowMissingReadcheck
      ? {
          passed: true,
          skipped: true,
          readcheckPath,
          issueCount: 0,
          reason: "readcheck.json missing; tolerated via allowMissingReadcheck (preview)"
        }
      : {
          passed: false,
          readcheckPath,
          issueCount: 0,
          reason: "readcheck.json not found. Fix: run `scene readcheck` (exact) after compose."
        };
  }
  const aspects = Object.entries(report.aspects ?? {}).filter(([, a]) => Boolean(a));
  const issueCount = aspects.reduce((n, [, a]) => n + (a?.issues?.length ?? 0), 0);
  const failedAspects = aspects.filter(([, a]) => a?.passed !== true).map(([k]) => k);
  const schemaOk = report.schema === "aura3d.readcheck/1.0";
  const exact = report.mode === "exact";
  const required = options.requiredAspect ?? null;
  const requiredOk = !required || report.aspects?.[required]?.passed === true;
  // `null` means QC found no EpisodeDocument: freshness cannot be proven, so the report is not trusted.
  // (`undefined` = caller opted out of the check.) A report without an episodeId cannot match.
  const episodeOk =
    options.expectedEpisodeId === undefined ||
    (options.expectedEpisodeId !== null && report.episodeId === options.expectedEpisodeId);
  const freshOk =
    options.expectedFingerprint === undefined ||
    (options.expectedFingerprint !== null && report.textFingerprint === options.expectedFingerprint);
  const expectedComposition = options.expectedComposition;
  const probedCompositions = (required ? aspects.filter(([k]) => k === required) : aspects).map(([, a]) => a?.composition);
  const compositionOk =
    expectedComposition === undefined ||
    (expectedComposition !== null && probedCompositions.length > 0 && probedCompositions.every((c) => c === expectedComposition));
  const ok =
    schemaOk && exact && report.passed === true && aspects.length > 0 && failedAspects.length === 0 &&
    requiredOk && episodeOk && freshOk && compositionOk;
  return {
    passed: ok,
    readcheckPath,
    issueCount,
    mode: report.mode ?? "unknown",
    aspects: aspects.map(([k]) => k),
    ...(!ok
      ? {
          reason: [
            !schemaOk ? `schema=${String(report.schema)} (expected aura3d.readcheck/1.0)` : "",
            !exact ? `mode=${String(report.mode)} (QC requires an exact readcheck, not preflight)` : "",
            aspects.length === 0 ? "no aspects checked" : "",
            !requiredOk ? `video aspect ${required} was not checked (run \`scene readcheck --aspect ${required}\`)` : "",
            options.expectedEpisodeId === null || options.expectedFingerprint === null
              ? "no EpisodeDocument found to prove the report is current (pass --document)"
              : "",
            !episodeOk && options.expectedEpisodeId ? `report is for episode "${report.episodeId}", not "${options.expectedEpisodeId}"` : "",
            expectedComposition === null
              ? "cannot tell which composition the video was rendered from (pass --composition <id>)"
              : !compositionOk
                ? `readcheck probed ${[...new Set(probedCompositions.map((c) => c ?? "(none)"))].join(", ")}, but the video is ${expectedComposition} (run \`scene readcheck --composition ${expectedComposition}\`)`
                : "",
            !freshOk && options.expectedFingerprint ? "report is stale: overlays/dialogue/shots changed since readcheck ran (re-run `scene readcheck`)" : "",
            report.passed !== true || failedAspects.length > 0
              ? `${issueCount} text-safety issue(s)${failedAspects.length ? ` in ${failedAspects.join(", ")}` : ""}`
              : ""
          ]
            .filter(Boolean)
            .join("; ")
        }
      : {})
  };
}

/** Beat-sheet music provenance is rights-clean when paid-tier verified or self-generated (`procedural`). */
export function isMusicProvenanceRightsClean(
  musicProvenance: { readonly source?: string; readonly paidTierVerified?: boolean } | undefined | null
): boolean {
  if (!musicProvenance) return true;
  return musicProvenance.paidTierVerified === true || musicProvenance.source === "procedural";
}

/** Loads the pacing linter lazily; returns [] when it is unavailable or throws. */
/** LR-WP-4 advisory: the plate was rendered with `--skip-proof` (never affects `passed`). */
export function proofSkippedAdvisories(manifest: PlateManifestLike | null | undefined): PacingAdvisoryLike[] {
  if (manifest?.proofSkipped !== true) return [];
  return [
    {
      code: "PROOF_SKIPPED",
      severity: "warn",
      message: "the full render ran with --skip-proof: the hardest beat was not proven at final quality for this document",
      fix: "run `pnpm scene proof`, review proof.json's MP4s, then re-render without --skip-proof"
    }
  ];
}

export async function loadPacingAdvisories(doc: unknown): Promise<PacingAdvisoryLike[]> {
  if (!doc) return [];
  try {
    // Cast through unknown keeps QC structurally decoupled from the linter's exact types (WP-9).
    const mod = (await import("./pacing-lint.js")) as unknown as {
      runPacingLint?: (doc: unknown, pack?: unknown) => readonly PacingAdvisoryLike[];
    };
    if (typeof mod.runPacingLint !== "function") return [];
    const out = mod.runPacingLint(doc);
    return Array.isArray(out) ? [...out] : [];
  } catch {
    return [];
  }
}

/**
 * Pure synchronous 64-bit perceptual difference hash (dHash) over raw RGB, RGBA, or grayscale pixels.
 * Downsamples `(width x height)` into a `9 x 8` box-averaged grayscale grid and compares adjacent
 * horizontal samples into a 16-character lowercase hex string.
 */
export function computePerceptualDHash(
  rgbOrRgbaBuf: Uint8Array | Buffer,
  width: number,
  height: number,
  channels: 1 | 3 | 4 = 3
): string {
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (w <= 0 || h <= 0) {
    throw new Error(`Invalid image dimensions for dHash: ${width}x${height}`);
  }
  const expected = w * h * channels;
  if (!rgbOrRgbaBuf || rgbOrRgbaBuf.length < expected) {
    throw new Error(`Pixel buffer too short for ${w}x${h}x${channels}: expected >= ${expected}, got ${rgbOrRgbaBuf?.length ?? 0}`);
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
            sum += rgbOrRgbaBuf[off]!;
          } else {
            sum +=
              0.299 * rgbOrRgbaBuf[off]! +
              0.587 * rgbOrRgbaBuf[off + 1]! +
              0.114 * rgbOrRgbaBuf[off + 2]!;
          }
          count += 1;
        }
      }
      grid[gy * gridW + gx] = count > 0 ? sum / count : 0;
    }
  }

  let bits = 0n;
  for (let y = 0; y < gridH; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const left = grid[y * gridW + x]!;
      const right = grid[y * gridW + x + 1]!;
      bits = (bits << 1n) | (left > right ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, "0");
}

/** Computes exact 64-bit Hamming distance (`0..64`) between two 16-char hex perceptual hashes. */
export function hammingDistance64(hexA: string, hexB: string): number {
  const a = BigInt(`0x${String(hexA ?? "0").trim().replace(/^0x/i, "") || "0"}`);
  const b = BigInt(`0x${String(hexB ?? "0").trim().replace(/^0x/i, "") || "0"}`);
  let xor = a ^ b;
  let dist = 0;
  while (xor > 0n) {
    dist += Number(xor & 1n);
    xor >>= 1n;
  }
  return dist;
}

/**
 * Evaluates consecutive frame dHash motion deltas.
 * FAILS if fewer than 2 hashes are supplied, or if `>= 50%` of consecutive frame transitions
 * have `hammingDistance === 0` (eliminating frozen SwiftShader captures).
 */
export function evaluateDHashMotion(hashes: readonly string[]): DHashMotionResult {
  if (hashes.length < 2) {
    return {
      passed: false,
      framesSampled: hashes.length,
      hashes,
      transitions: [],
      zeroDeltaTransitions: 0,
      duplicateRatio: 1,
      minHammingDistance: 0,
      maxHammingDistance: 0,
      reason: "Fewer than 2 frames sampled for dHash motion check"
    };
  }

  const transitions: number[] = [];
  for (let i = 0; i < hashes.length - 1; i += 1) {
    transitions.push(hammingDistance64(hashes[i]!, hashes[i + 1]!));
  }
  const zeroDeltaTransitions = transitions.filter((d) => d === 0).length;
  const duplicateRatio = zeroDeltaTransitions / transitions.length;
  const minHammingDistance = Math.min(...transitions);
  const maxHammingDistance = Math.max(...transitions);
  const passed = duplicateRatio < 0.5 && maxHammingDistance > 0;

  return {
    passed,
    framesSampled: hashes.length,
    hashes,
    transitions,
    zeroDeltaTransitions,
    duplicateRatio: Number(duplicateRatio.toFixed(4)),
    minHammingDistance,
    maxHammingDistance,
    ...(passed
      ? {}
      : {
          reason: `Frozen/static video detected: ${zeroDeltaTransitions}/${transitions.length} transitions had dHash Hamming distance 0`
        })
  };
}

/**
 * Real WCAG 2.3.1 general luminance + saturated-red flash tracker.
 * Enforces `<= 3` general flashes and `<= 3` saturated-red flashes in any rolling 1-second window.
 */
export class WcagFlashTracker {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly numPixels: number;
  readonly areaLimit: number;

  private readonly curY: Float32Array;
  private readonly curRVal: Float32Array;
  private readonly curSatRed: Uint8Array;

  private readonly genAnchorY: Float32Array;
  private readonly redAnchorVal: Float32Array;
  private readonly redAnchorSat: Uint8Array;

  private genDir = 0;
  private redDir = 0;
  private frameIndex = 0;

  private readonly genTransitionFrames: number[] = [];
  private readonly redTransitionFrames: number[] = [];

  constructor(width: number, height: number, fps = 30) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.fps = Math.max(1, Math.round(fps));
    this.numPixels = this.width * this.height;
    this.areaLimit = Math.ceil(this.numPixels * 0.25);

    this.curY = new Float32Array(this.numPixels);
    this.curRVal = new Float32Array(this.numPixels);
    this.curSatRed = new Uint8Array(this.numPixels);

    this.genAnchorY = new Float32Array(this.numPixels);
    this.redAnchorVal = new Float32Array(this.numPixels);
    this.redAnchorSat = new Uint8Array(this.numPixels);
  }

  pushRgb24Frame(rgbBuf: Uint8Array | Buffer): void {
    const expectedBytes = this.numPixels * 3;
    if (!rgbBuf || rgbBuf.length < expectedBytes) {
      throw new Error(`RGB24 frame too short: expected ${expectedBytes} bytes, got ${rgbBuf?.length ?? 0}`);
    }

    const { curY, curRVal, curSatRed, numPixels } = this;
    for (let p = 0, off = 0; p < numPixels; p += 1, off += 3) {
      const rLin = SRGB_TO_LINEAR[rgbBuf[off]!]!;
      const gLin = SRGB_TO_LINEAR[rgbBuf[off + 1]!]!;
      const bLin = SRGB_TO_LINEAR[rgbBuf[off + 2]!]!;

      curY[p] = 0.2126 * rLin + 0.7152 * gLin + 0.0722 * bLin;
      const sum = rLin + gLin + bLin;
      curSatRed[p] = sum > 1e-6 && rLin / sum >= 0.8 ? 1 : 0;
      const rDiff = (rLin - gLin - bLin) * 320;
      curRVal[p] = rDiff > 0 ? rDiff : 0;
    }

    const f = this.frameIndex;
    this.frameIndex += 1;

    if (f === 0) {
      this.genAnchorY.set(curY);
      this.redAnchorVal.set(curRVal);
      this.redAnchorSat.set(curSatRed);
      return;
    }

    // 1. General luminance flash transitions (|dY| >= 0.10 with darker state < 0.80 across >= 25% of frame).
    let brightPixels = 0;
    let darkPixels = 0;
    const genAnchor = this.genAnchorY;
    for (let p = 0; p < numPixels; p += 1) {
      const y = curY[p]!;
      const ay = genAnchor[p]!;
      const dY = y - ay;
      if (dY >= 0.1 && ay < 0.8) brightPixels += 1;
      else if (dY <= -0.1 && y < 0.8) darkPixels += 1;
    }

    if (brightPixels >= this.areaLimit && this.genDir !== 1) {
      this.genDir = 1;
      this.genTransitionFrames.push(f);
      genAnchor.set(curY);
    } else if (darkPixels >= this.areaLimit && this.genDir !== -1) {
      this.genDir = -1;
      this.genTransitionFrames.push(f);
      genAnchor.set(curY);
    } else if (this.genDir === 1) {
      for (let p = 0; p < numPixels; p += 1) {
        if (curY[p]! > genAnchor[p]!) genAnchor[p] = curY[p]!;
      }
    } else if (this.genDir === -1) {
      for (let p = 0; p < numPixels; p += 1) {
        if (curY[p]! < genAnchor[p]!) genAnchor[p] = curY[p]!;
      }
    }

    // 2. Saturated-red flash transitions (at least one state redRatio >= 0.80 and |dR_val| >= 20 across >= 25% area).
    let redUpPixels = 0;
    let redDownPixels = 0;
    const redAnchorVal = this.redAnchorVal;
    const redAnchorSat = this.redAnchorSat;
    for (let p = 0; p < numPixels; p += 1) {
      if (curSatRed[p] || redAnchorSat[p]) {
        const dR = curRVal[p]! - redAnchorVal[p]!;
        if (dR >= 20) redUpPixels += 1;
        else if (dR <= -20) redDownPixels += 1;
      }
    }

    if (redUpPixels >= this.areaLimit && this.redDir !== 1) {
      this.redDir = 1;
      this.redTransitionFrames.push(f);
      redAnchorVal.set(curRVal);
      redAnchorSat.set(curSatRed);
    } else if (redDownPixels >= this.areaLimit && this.redDir !== -1) {
      this.redDir = -1;
      this.redTransitionFrames.push(f);
      redAnchorVal.set(curRVal);
      redAnchorSat.set(curSatRed);
    } else if (this.redDir === 1) {
      for (let p = 0; p < numPixels; p += 1) {
        if (curRVal[p]! > redAnchorVal[p]!) {
          redAnchorVal[p] = curRVal[p]!;
          redAnchorSat[p] = curSatRed[p]!;
        }
      }
    } else if (this.redDir === -1) {
      for (let p = 0; p < numPixels; p += 1) {
        if (curRVal[p]! < redAnchorVal[p]!) {
          redAnchorVal[p] = curRVal[p]!;
          redAnchorSat[p] = curSatRed[p]!;
        }
      }
    }
  }

  finish(): WcagFlashResult {
    const maxInWindow = (transitionFrames: readonly number[]) => {
      let maxFlashes = 0;
      let worstWindowStartFrame = 0;
      let left = 0;
      for (let right = 0; right < transitionFrames.length; right += 1) {
        const curFrame = transitionFrames[right]!;
        while (left <= right && curFrame - transitionFrames[left]! >= this.fps) {
          left += 1;
        }
        const transitionsIn1Sec = right - left + 1;
        const flashes = Math.floor(transitionsIn1Sec / 2);
        if (flashes > maxFlashes) {
          maxFlashes = flashes;
          worstWindowStartFrame = transitionFrames[left]!;
        }
      }
      return { maxFlashes, worstWindowStartFrame };
    };

    const gen = maxInWindow(this.genTransitionFrames);
    const red = maxInWindow(this.redTransitionFrames);
    const passed = gen.maxFlashes <= 3 && red.maxFlashes <= 3;

    return {
      passed,
      framesAnalyzed: this.frameIndex,
      fps: this.fps,
      maxGeneralFlashesPerSec: gen.maxFlashes,
      maxRedFlashesPerSec: red.maxFlashes,
      generalTransitionsTotal: this.genTransitionFrames.length,
      redTransitionsTotal: this.redTransitionFrames.length,
      worstGeneralAtSec: Number((gen.worstWindowStartFrame / this.fps).toFixed(2)),
      worstRedAtSec: Number((red.worstWindowStartFrame / this.fps).toFixed(2))
    };
  }
}

/**
 * Gate 6: `WcagFlashTracker` (25% of the frame) and `FilmScanner` (also 25% of a local window) on the same
 * frames. Passes only when both do.
 */
export class FlashSafetyAnalyzer {
  private readonly tracker: WcagFlashTracker;
  private readonly scanner: FilmScanner;

  constructor(width: number, height: number, fps = 30, sourceSize?: { readonly width: number; readonly height: number }) {
    this.tracker = new WcagFlashTracker(width, height, fps);
    this.scanner = new FilmScanner(this.tracker.width, this.tracker.height, this.tracker.fps, {}, sourceSize);
  }

  pushRgb24Frame(rgbBuf: Uint8Array | Buffer): void {
    this.tracker.pushRgb24Frame(rgbBuf);
    this.scanner.push(rgbBuf.subarray(0, this.tracker.numPixels * 3));
  }

  finish(): WcagFlashResult {
    const wholeFrame = this.tracker.finish();
    const { spans } = this.scanner.finish("").flash;
    const worst = (kind: FilmFlashSpan["kind"], flashes: number, atSec: number): readonly [number, number] => {
      for (const span of spans) {
        if (!span.violation || span.kind !== kind || span.peakFlashesPerSecond <= flashes) continue;
        flashes = span.peakFlashesPerSecond;
        atSec = Number((span.startFrame / this.tracker.fps).toFixed(2));
      }
      return [flashes, atSec];
    };
    const [maxGeneralFlashesPerSec, worstGeneralAtSec] = worst("general", wholeFrame.maxGeneralFlashesPerSec, wholeFrame.worstGeneralAtSec);
    const [maxRedFlashesPerSec, worstRedAtSec] = worst("saturated-red", wholeFrame.maxRedFlashesPerSec, wholeFrame.worstRedAtSec);
    return {
      ...wholeFrame,
      passed: wholeFrame.passed && !spans.some((span) => span.violation),
      maxGeneralFlashesPerSec,
      maxRedFlashesPerSec,
      worstGeneralAtSec,
      worstRedAtSec,
      ...(spans.length > 0 ? { spans } : {})
    };
  }
}

/** Pure helper running the gate-6 `FlashSafetyAnalyzer` over an iterable of RGB24 frame buffers. */
export function analyzeFlashSequence(
  frames: Iterable<Uint8Array | Buffer>,
  options: { readonly width?: number; readonly height?: number; readonly fps?: number } = {}
): WcagFlashResult {
  const analyzer = new FlashSafetyAnalyzer(options.width ?? 160, options.height ?? 90, options.fps ?? 30);
  for (const frame of frames) {
    analyzer.pushRgb24Frame(frame);
  }
  return analyzer.finish();
}

/**
 * Evaluates shot rhythm & anti-inauthentic-content variety (YouTube repetitious-content guard).
 * Checks that episodes vary shot timings/presets/framing and avoid generic boilerplate hook titles.
 */
export function evaluateShotVariety(
  shots: readonly ShotVarietyInput[],
  options: { readonly hookTitle?: string } = {}
): ShotVarietyResult {
  const issues: string[] = [];
  const list = Array.isArray(shots) ? shots : [];

  if (list.length === 0) {
    issues.push("No shots defined; at least 2 distinct shots (or an animated rail shot) are required.");
    return {
      passed: false,
      shotCount: 0,
      distinctPresets: 0,
      distinctDurations: 0,
      boilerplateHookDetected: false,
      issues
    };
  }

  const presets = new Set<string>();
  const durationBuckets = new Set<string>();
  let totalDuration = 0;
  let animatedRailCount = 0;

  for (const shot of list) {
    const start = Number(shot.startTime ?? shot.startSec ?? 0);
    const end = Number(shot.endTime ?? shot.endSec ?? start);
    const dur = Math.max(0, end - start);
    totalDuration += dur;
    durationBuckets.add(dur.toFixed(1));
    if (shot.presetId) presets.add(String(shot.presetId));
    if (shot.cameraRail || shot.cameraPortrait) animatedRailCount += 1;
  }

  if (list.length === 1 && (totalDuration > 15 || animatedRailCount === 0)) {
    issues.push(
      `Only 1 shot covering ${totalDuration.toFixed(1)}s; add multiple shots or distinct camera choreography for YouTube variety.`
    );
  }

  if (list.length >= 3 && presets.size <= 1 && durationBuckets.size <= 1 && animatedRailCount === 0) {
    issues.push(
      `All ${list.length} shots share the exact same preset and identical duration with zero camera rails (repetitious template pattern).`
    );
  }

  const candidateHook = (options.hookTitle ?? list[0]?.chapterTitle ?? "").trim();
  const boilerplateHookDetected = candidateHook.length > 0 && BOILERPLATE_HOOK_RE.test(candidateHook);
  if (boilerplateHookDetected) {
    issues.push(`Boilerplate hook/title detected: "${candidateHook}". Use an original topic-specific hook.`);
  }

  return {
    passed: issues.length === 0,
    shotCount: list.length,
    distinctPresets: presets.size,
    distinctDurations: durationBuckets.size,
    boilerplateHookDetected,
    issues
  };
}

/** Validates non-empty `.srt` or `.vtt` caption files cleanly. */
export function parseCaptionCues(text: string): CaptionParseResult {
  const normalized = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return { valid: false, format: "unknown", cueCount: 0, errors: ["Caption file is empty"] };
  }

  const isVtt = normalized.startsWith("WEBVTT");
  const format: "srt" | "vtt" = isVtt ? "vtt" : "srt";
  const timeRe = isVtt
    ? /^(?:\d{2}:)?\d{2}:\d{2}\.\d{3}\s*-->\s*(?:\d{2}:)?\d{2}:\d{2}\.\d{3}/
    : /^\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}/;

  const blocks = normalized.split(/\n\n+/);
  const errors: string[] = [];
  let cueCount = 0;

  for (let i = 0; i < blocks.length; i += 1) {
    const lines = blocks[i]!.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    if (isVtt && i === 0 && lines[0]!.startsWith("WEBVTT")) continue;
    if (isVtt && lines[0]!.startsWith("NOTE")) continue;

    const timeIdx = lines.findIndex((l) => timeRe.test(l));
    if (timeIdx < 0) {
      errors.push(`Block #${i + 1} missing valid ${format.toUpperCase()} timestamp range`);
      continue;
    }
    const payloadText = lines.slice(timeIdx + 1).join(" ").trim();
    if (!payloadText) {
      errors.push(`Cue #${cueCount + 1} has empty caption text`);
      continue;
    }
    cueCount += 1;
  }

  if (cueCount === 0 && errors.length === 0) {
    errors.push("No caption cues found");
  }

  return {
    valid: cueCount > 0 && errors.length === 0,
    format,
    cueCount,
    errors
  };
}

function parseFrameRate(raw: string | undefined): number {
  if (!raw) return 0;
  const parts = raw.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return num / den;
  }
  const v = Number(raw);
  return Number.isFinite(v) ? v : 0;
}

interface ProbeStreamSummary {
  readonly videoCodec: string;
  readonly pixFmt: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly videoDurationSec: number;
  readonly hasAudio: boolean;
  readonly audioSampleRate: number;
  readonly audioChannels: number;
  readonly audioDurationSec: number;
}

async function probeBroadcastStreams(videoPath: string): Promise<ProbeStreamSummary> {
  const ffprobe = resolveFfBinary("ffprobe");
  const { stdout } = await execFileAsync(
    ffprobe,
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,avg_frame_rate,sample_rate,channels,duration",
      "-show_entries",
      "format=duration",
      "-of",
      "json",
      videoPath
    ],
    { encoding: "utf8" }
  );
  const parsed = JSON.parse(stdout) as {
    streams?: Array<Record<string, unknown>>;
    format?: { duration?: string };
  };
  const streams = parsed.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");
  const formatDur = Number(parsed.format?.duration ?? 0);

  const avgFps = parseFrameRate(typeof v?.avg_frame_rate === "string" ? v.avg_frame_rate : undefined);
  const rFps = parseFrameRate(typeof v?.r_frame_rate === "string" ? v.r_frame_rate : undefined);
  const fps = avgFps > 0 ? avgFps : rFps;

  const vDur = Number(v?.duration);
  const aDur = Number(a?.duration);

  return {
    videoCodec: String(v?.codec_name ?? ""),
    pixFmt: String(v?.pix_fmt ?? ""),
    width: Number(v?.width ?? 0),
    height: Number(v?.height ?? 0),
    fps: Number(fps.toFixed(3)),
    videoDurationSec: Number.isFinite(vDur) && vDur > 0 ? vDur : formatDur,
    hasAudio: Boolean(a),
    audioSampleRate: Number(a?.sample_rate ?? 0),
    audioChannels: Number(a?.channels ?? 0),
    audioDurationSec: Number.isFinite(aDur) && aDur > 0 ? aDur : a ? formatDur : 0
  };
}

async function sampleVideoDHashes(
  videoPath: string,
  durationSec: number,
  width: number,
  height: number,
  sampleCount: number
): Promise<DHashMotionResult> {
  const ffmpeg = resolveFfBinary("ffmpeg");
  const count = Math.max(4, Math.floor(sampleCount));
  const isPortrait = height > width;
  const sampleW = isPortrait ? 90 : 160;
  const sampleH = isPortrait ? 160 : 90;
  const expectedBytes = sampleW * sampleH * 3;
  const safeDur = Math.max(0.2, durationSec);

  const hashes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const frac = count === 1 ? 0.5 : 0.05 + (0.9 * i) / (count - 1);
    const ts = Math.max(0, Math.min(safeDur - 0.04, safeDur * frac));
    const { stdout } = await execFileAsync(
      ffmpeg,
      [
        "-v",
        "error",
        "-ss",
        ts.toFixed(3),
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-vf",
        `scale=${sampleW}:${sampleH}`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1"
      ],
      { encoding: "buffer", maxBuffer: 8 * 1024 * 1024 }
    );
    if (stdout.length >= expectedBytes) {
      hashes.push(computePerceptualDHash(stdout.subarray(0, expectedBytes), sampleW, sampleH, 3));
    }
  }

  return evaluateDHashMotion(hashes);
}

async function analyzeVideoFlashSafety(
  videoPath: string,
  width: number,
  height: number,
  fps: number
): Promise<WcagFlashResult> {
  const ffmpeg = resolveFfBinary("ffmpeg");
  const isPortrait = height > width;
  const w = isPortrait ? 90 : 160;
  const h = isPortrait ? 160 : 90;
  const frameBytes = w * h * 3;
  const analyzer = new FlashSafetyAnalyzer(w, h, Math.max(1, Math.round(fps || 30)), { width, height });

  await new Promise<void>((resolveStream, rejectStream) => {
    const proc = spawn(
      ffmpeg,
      [
        "-v",
        "error",
        "-i",
        videoPath,
        "-vf",
        `scale=${w}:${h}`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1"
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    let carry: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    const stderrChunks: string[] = [];

    proc.stdout.on("data", (chunk: Buffer) => {
      const combined = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk;
      let offset = 0;
      while (offset + frameBytes <= combined.length) {
        analyzer.pushRgb24Frame(combined.subarray(offset, offset + frameBytes));
        offset += frameBytes;
      }
      carry = combined.subarray(offset);
    });

    proc.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk.toString("utf8")));
    proc.on("error", rejectStream);
    proc.on("close", (code) => {
      if (code === 0) resolveStream();
      else rejectStream(new Error(`ffmpeg flash decode failed (${code}): ${stderrChunks.join("")}`));
    });
  });

  return analyzer.finish();
}

function findFirstExisting(candidates: readonly (string | undefined)[]): string | null {
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return null;
}

function discoverVideoInDir(outDir: string): string | null {
  const preferred = findFirstExisting([
    join(outDir, "episode-master.mp4"),
    join(outDir, "episode.mp4"),
    join(outDir, "episode-3d.mp4")
  ]);
  if (preferred) return preferred;
  if (!existsSync(outDir)) return null;
  const mp4 = readdirSync(outDir)
    .filter((f) => f.toLowerCase().endsWith(".mp4"))
    .sort()[0];
  return mp4 ? join(outDir, mp4) : null;
}

function discoverCaptionInDir(outDir: string, manifest: PlateManifestLike | null): string | null {
  const fromManifest = [manifest?.captionsSrt, manifest?.captionsVtt]
    .filter((p): p is string => typeof p === "string" && p.length > 0)
    .map((p) => (p.startsWith("/") ? p : resolve(outDir, p)));

  const direct = findFirstExisting([
    ...fromManifest,
    join(outDir, "captions.srt"),
    join(outDir, "captions.vtt"),
    join(outDir, "captions.en.srt"),
    join(outDir, "..", "scene", "captions.srt"),
    join(outDir, "..", "scene", "captions.vtt")
  ]);
  if (direct) return direct;

  if (!existsSync(outDir)) return null;
  const anyCap = readdirSync(outDir)
    .filter((f) => /\.(srt|vtt)$/i.test(f))
    .sort()[0];
  return anyCap ? join(outDir, anyCap) : null;
}

/**
 * Runs all 11 Broadcast QC gates (+ non-blocking pacing advisories and the cost summary) on an episode output
 * directory and writes `qc.json`.
 */
export async function runBroadcastQc(options: BroadcastQcOptions = {}): Promise<BroadcastQcReport> {
  const outDir = resolve(options.dir ?? join(TEMPLATE_ROOT, "dist", "episodes", "broadcast"));
  mkdirSync(outDir, { recursive: true });

  const videoPath = options.videoPath ? resolve(options.videoPath) : discoverVideoInDir(outDir);
  if (!videoPath || !existsSync(videoPath)) {
    throw new Error(`No broadcast MP4 video found in ${outDir}. Pass --video <path.mp4>.`);
  }

  const plateManifestPath = findFirstExisting([
    options.plateManifestPath ? resolve(options.plateManifestPath) : undefined,
    join(outDir, "plate-manifest.json"),
    join(outDir, "..", "scene", "plate-manifest.json")
  ]);
  const plateManifest: PlateManifestLike | null = plateManifestPath
    ? (JSON.parse(readFileSync(plateManifestPath, "utf8")) as PlateManifestLike)
    : null;

  const beatSheetPath = findFirstExisting([
    options.beatSheetPath ? resolve(options.beatSheetPath) : undefined,
    join(outDir, "beat-sheet.json"),
    join(outDir, "..", "audio", "beat-sheet.json")
  ]);
  const beatSheet: BroadcastBeatSheet | null = beatSheetPath
    ? (JSON.parse(readFileSync(beatSheetPath, "utf8")) as BroadcastBeatSheet)
    : null;

  const documentPath = findFirstExisting([
    options.documentPath ? resolve(options.documentPath) : undefined,
    join(outDir, "working.document.json"),
    join(TEMPLATE_ROOT, "dist", "scene", "working.document.json")
  ]);
  const doc = documentPath
    ? (JSON.parse(readFileSync(documentPath, "utf8")) as {
        id?: string;
        shots?: readonly ShotVarietyInput[];
        youtube?: { title?: string };
        editorial?: { brandTitle?: string; thumbnail?: { title?: string } };
      })
    : null;

  const allowSwiftshader = Boolean(options.allowSwiftshader);
  const allowSilent = Boolean(options.allowSilent);
  const allowPreview = Boolean(options.allowPreview);

  // Gate 1: ffprobeStream
  const probed = await probeBroadcastStreams(videoPath);
  const isFullHd =
    (probed.width === 1920 && probed.height === 1080) ||
    (probed.width === 1080 && probed.height === 1920);
  const dimsOk = allowPreview ? probed.width >= 320 && probed.height >= 180 : isFullHd;
  const codecOk = probed.videoCodec === "h264";
  const pixFmtOk = probed.pixFmt === "yuv420p";
  const fpsOk = probed.fps >= 24 - 0.05;
  const audioStreamOk = probed.hasAudio
    ? probed.audioSampleRate === 48_000 && probed.audioChannels === 2
    : allowSilent;
  const ffprobePassed = dimsOk && codecOk && pixFmtOk && fpsOk && audioStreamOk;

  const ffprobeStream: BroadcastQcGateBase = {
    passed: ffprobePassed,
    width: probed.width,
    height: probed.height,
    videoCodec: probed.videoCodec,
    pixFmt: probed.pixFmt,
    fps: probed.fps,
    videoDurationSec: Number(probed.videoDurationSec.toFixed(3)),
    hasAudio: probed.hasAudio,
    audioSampleRate: probed.audioSampleRate,
    audioChannels: probed.audioChannels,
    allowPreview,
    ...(!ffprobePassed
      ? {
          reason: [
            !dimsOk ? `dimensions ${probed.width}x${probed.height} not 1920x1080 or 1080x1920` : "",
            !codecOk ? `videoCodec=${probed.videoCodec} (expected h264)` : "",
            !pixFmtOk ? `pixFmt=${probed.pixFmt} (expected yuv420p)` : "",
            !fpsOk ? `fps=${probed.fps} (< 24)` : "",
            !audioStreamOk
              ? `audio=${probed.hasAudio ? `${probed.audioSampleRate}Hz/${probed.audioChannels}ch` : "missing"} (expected 48000Hz/2ch)`
              : ""
          ]
            .filter(Boolean)
            .join("; ")
        }
      : {})
  };

  // Gate 2: realGpuProvenance
  let realGpuProvenance: BroadcastQcGateBase;
  if (allowSwiftshader) {
    realGpuProvenance = {
      passed: true,
      overrideUsed: true,
      glRenderer: plateManifest?.glRenderer ?? "unknown",
      dpr: plateManifest?.dpr ?? null,
      frameStride: plateManifest?.frameStride ?? null,
      plateManifestPath
    };
  } else if (!plateManifest) {
    realGpuProvenance = {
      passed: false,
      reason: "plate-manifest.json not found; cannot verify real GPU provenance",
      plateManifestPath: null
    };
  } else {
    const renderer = String(plateManifest.glRenderer ?? "").trim();
    const isSoftware = renderer.length === 0 || SOFTWARE_RENDERER_RE.test(renderer);
    const dpr = Number(plateManifest.dpr ?? 0);
    const frameStride = Number(plateManifest.frameStride ?? 0);
    const dprOk = Number.isFinite(dpr) && dpr >= 1;
    const strideOk = Number.isFinite(frameStride) && frameStride === 1;
    const flagOk = plateManifest.realGpuVerified !== false;
    const gpuOk = !isSoftware && dprOk && strideOk && flagOk;
    realGpuProvenance = {
      passed: gpuOk,
      glRenderer: renderer || "missing",
      backend: plateManifest.backend ?? "unknown",
      dpr,
      frameStride,
      realGpuVerified: plateManifest.realGpuVerified ?? null,
      plateManifestPath,
      ...(!gpuOk
        ? {
            reason: [
              isSoftware ? `software/missing renderer "${renderer || "missing"}"` : "",
              !dprOk ? `dpr=${dpr} (< 1)` : "",
              !strideOk ? `frameStride=${frameStride} (must be 1)` : "",
              !flagOk ? "realGpuVerified=false" : ""
            ]
              .filter(Boolean)
              .join("; ")
          }
        : {})
    };
  }

  // Gate 3: dHashMotionDelta
  const dHashMotionDelta = await sampleVideoDHashes(
    videoPath,
    probed.videoDurationSec,
    probed.width,
    probed.height,
    options.sampleCount ?? 6
  );

  // Gate 4: audioLoudness
  let audioLoudness: BroadcastQcGateBase;
  if (allowSilent) {
    audioLoudness = { passed: true, skipped: true, reason: "bypassed via --allow-silent" };
  } else if (!probed.hasAudio) {
    audioLoudness = { passed: false, reason: "No audio stream present (pass --allow-silent for silent preview)" };
  } else {
    const ebu = await measureEbur128(videoPath);
    const lufsOk = Number.isFinite(ebu.integratedLufs) && ebu.integratedLufs >= -15.5 && ebu.integratedLufs <= -12.5;
    const tpOk = Number.isFinite(ebu.truePeakDbtp) && ebu.truePeakDbtp <= -1.0;
    const ok = lufsOk && tpOk;
    audioLoudness = {
      passed: ok,
      integratedLufs: ebu.integratedLufs,
      truePeakDbtp: ebu.truePeakDbtp,
      lraLu: ebu.lraLu,
      targetRangeLufs: [-15.5, -12.5],
      maxTruePeakDbtp: -1.0,
      ...(!ok
        ? {
            reason: `Loudness out of spec (I=${ebu.integratedLufs} LUFS, TP=${ebu.truePeakDbtp} dBTP)`
          }
        : {})
    };
  }

  // Gate 5: avSync
  let avSync: BroadcastQcGateBase;
  if (allowSilent) {
    avSync = { passed: true, skipped: true, reason: "bypassed via --allow-silent" };
  } else if (!probed.hasAudio) {
    avSync = { passed: false, reason: "No audio stream present for A/V sync verification" };
  } else {
    const driftSec = Math.abs(probed.videoDurationSec - probed.audioDurationSec);
    const toleranceSec = Math.max(0.033, 1 / Math.max(1, probed.fps || 30));
    const ok = Number.isFinite(driftSec) && driftSec <= toleranceSec;
    avSync = {
      passed: ok,
      videoDurationSec: Number(probed.videoDurationSec.toFixed(4)),
      audioDurationSec: Number(probed.audioDurationSec.toFixed(4)),
      driftSec: Number(driftSec.toFixed(4)),
      maxAllowedDriftSec: Number(toleranceSec.toFixed(4)),
      ...(!ok
        ? {
            reason: `A/V duration drift ${driftSec.toFixed(4)}s exceeds ${toleranceSec.toFixed(4)}s`
          }
        : {})
    };
  }

  // Gate 6: flashSafetyWcag
  const flashSafetyWcag = await analyzeVideoFlashSafety(videoPath, probed.width, probed.height, probed.fps);

  // Gate 7: paidTierRights
  let paidTierRights: BroadcastQcGateBase;
  if (allowSilent) {
    paidTierRights = { passed: true, skipped: true, reason: "bypassed via --allow-silent" };
  } else if (!beatSheet) {
    paidTierRights = {
      passed: false,
      reason: "beat-sheet.json not found; cannot verify paid commercial audio rights",
      beatSheetPath: null
    };
  } else {
    const prov = beatSheet.provenance;
    const lineTierFailures = (beatSheet.lines ?? [])
      .filter((l) => !PAID_TIERS.has(String(l.tier ?? "").toLowerCase()))
      .map((l) => `${l.lineId}:${l.tier ?? "unknown"}`);
    const musicOk = isMusicProvenanceRightsClean(prov?.musicProvenance);
    const ok =
      prov?.paidTierVerified === true &&
      prov?.prototypeOverrideUsed !== true &&
      lineTierFailures.length === 0 &&
      musicOk;
    paidTierRights = {
      passed: ok,
      provider: prov?.provider ?? "unknown",
      tier: prov?.tier ?? "unknown",
      paidTierVerified: Boolean(prov?.paidTierVerified),
      prototypeOverrideUsed: Boolean(prov?.prototypeOverrideUsed),
      lineTierFailures,
      musicSource: prov?.musicProvenance?.source ?? null,
      beatSheetPath,
      ...(!ok
        ? {
            reason: `Audio rights check failed (paidTierVerified=${prov?.paidTierVerified}, lineTierFailures=${lineTierFailures.join(",") || "none"})`
          }
        : {})
    };
  }

  // Gate 8: captionsAndVariety
  const captionsPath = options.captionsPath
    ? resolve(options.captionsPath)
    : discoverCaptionInDir(outDir, plateManifest);
  const captionParse: CaptionParseResult =
    captionsPath && existsSync(captionsPath)
      ? parseCaptionCues(readFileSync(captionsPath, "utf8"))
      : { valid: false, format: "unknown", cueCount: 0, errors: ["No .srt or .vtt caption file found"] };

  const shots = doc?.shots ?? plateManifest?.shots ?? [];
  const hookTitle = doc?.youtube?.title ?? doc?.editorial?.thumbnail?.title ?? doc?.editorial?.brandTitle;
  const variety =
    shots.length > 0
      ? evaluateShotVariety(shots, { hookTitle })
      : {
          passed: allowPreview,
          shotCount: 0,
          distinctPresets: 0,
          distinctDurations: 0,
          boilerplateHookDetected: false,
          issues: allowPreview ? [] : ["No shot metadata found in document or plate-manifest.json"]
        };

  const capVarOk = captionParse.valid && variety.passed;
  const captionsAndVariety: BroadcastQcGateBase = {
    passed: capVarOk,
    captionsPath,
    captionsFormat: captionParse.format,
    captionCueCount: captionParse.cueCount,
    captionErrors: captionParse.errors,
    variety,
    ...(!capVarOk
      ? {
          reason: [...captionParse.errors, ...variety.issues].join("; ")
        }
      : {})
  };

  // Gate 9: textSafety
  const readcheckPath = findFirstExisting([
    options.readcheckPath ? resolve(options.readcheckPath) : undefined,
    join(outDir, "readcheck.json"),
    join(outDir, "qc", "readcheck.json"),
    join(outDir, "..", "qc", "readcheck.json")
  ]);
  let readcheckReport: ReadcheckReportLike | null = null;
  let readcheckParseError: string | null = null;
  if (readcheckPath) {
    try {
      readcheckReport = JSON.parse(readFileSync(readcheckPath, "utf8")) as ReadcheckReportLike;
    } catch (err) {
      readcheckParseError = err instanceof Error ? err.message : String(err);
    }
  }
  const textSafety: TextSafetyGate = readcheckParseError
    ? { passed: false, readcheckPath, issueCount: 0, reason: `readcheck.json unreadable: ${readcheckParseError}` }
    : evaluateTextSafetyGate(readcheckReport, readcheckPath, {
        allowMissingReadcheck: options.allowMissingReadcheck ?? allowPreview,
        requiredAspect:
          probed.width === 1080 && probed.height === 1920
            ? "9:16"
            : probed.width === 1920 && probed.height === 1080
              ? "16:9"
              : probed.height > probed.width
                ? "9:16"
                : "16:9",
        expectedEpisodeId: doc?.id ?? null,
        expectedFingerprint: doc ? textFingerprint(doc) : null,
        expectedComposition: resolveGradedComposition(videoPath, options.compositionId)
      });

  // Gate 10: slopLint
  const episodeDoc = doc as unknown as EpisodeDocument | null;
  const projectDir = resolve(options.projectDir ?? TEMPLATE_ROOT);
  let episodeLogEntries: EpisodeLogEntry[] = [];
  try {
    episodeLogEntries = [...readEpisodeLog(projectDir).entries];
  } catch {
    episodeLogEntries = [];
  }
  const slopLint = evaluateSlopLintGate(episodeDoc, {
    readcheck: (readcheckReport as unknown as ReadcheckReport | null) ?? null,
    flashSafety: flashSafetyWcag,
    log: episodeLogEntries,
    allowPreview
  });

  // Gate 11: slideshowRisk (advisory in preview)
  const slideshowRisk = evaluateSlideshowRiskGate(episodeDoc, { allowPreview });

  const gates = {
    ffprobeStream,
    realGpuProvenance,
    dHashMotionDelta,
    audioLoudness,
    avSync,
    flashSafetyWcag,
    paidTierRights,
    captionsAndVariety,
    textSafety,
    slopLint,
    slideshowRisk
  };

  const advisories = [...(await loadPacingAdvisories(doc)), ...proofSkippedAdvisories(plateManifest)];

  // Optional cost section (non-gating).
  const costLedgerPath = findFirstExisting([
    options.costLedgerPath ? resolve(options.costLedgerPath) : undefined,
    join(outDir, "..", "cost", "ledger.json"),
    join(TEMPLATE_ROOT, "dist", "episodes", "cost", "ledger.json")
  ]);
  let cost: CostSummary | null = null;
  if (costLedgerPath) {
    try {
      cost = summarizeCostLedger(JSON.parse(readFileSync(costLedgerPath, "utf8")), costLedgerPath);
    } catch {
      cost = null;
    }
  }

  const passed = Object.values(gates).every((g) => g.passed === true);

  // Anti-repeat log: only finished (passing, non-preview) episodes are recorded.
  let episodeLog: BroadcastQcReport["episodeLog"];
  if (passed && !allowPreview && episodeDoc && options.recordEpisodeLog !== false) {
    try {
      episodeLog = { path: recordEpisode(episodeDoc, { passed }, { projectDir }).path };
    } catch (err) {
      episodeLog = { path: null, error: err instanceof Error ? err.message : String(err) };
    }
  }

  const report: BroadcastQcReport = {
    schema: "aura3d.broadcast-qc/1.2",
    episodeId: doc?.id ?? beatSheet?.episodeId ?? null,
    checkedAt: new Date().toISOString(),
    videoPath,
    passed,
    gates,
    advisories,
    ...(cost ? { cost } : {}),
    ...(episodeLog ? { episodeLog } : {})
  };

  writeFileSync(join(outDir, "qc.json"), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

function parseCliArgs(argv: readonly string[]): BroadcastQcOptions {
  let dir: string | undefined;
  let videoPath: string | undefined;
  let plateManifestPath: string | undefined;
  let beatSheetPath: string | undefined;
  let documentPath: string | undefined;
  let captionsPath: string | undefined;
  let readcheckPath: string | undefined;
  let allowSwiftshader = false;
  let allowSilent = false;
  let allowPreview = false;
  let allowMissingReadcheck = false;
  let compositionId: string | undefined;
  let costLedgerPath: string | undefined;
  let recordEpisodeLog = true;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = (): string | undefined => argv[i + 1];
    if (arg === "--dir" && next()) dir = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--dir=")) dir = resolve(process.cwd(), arg.slice("--dir=".length));
    else if (arg === "--video" && next()) videoPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--video=")) videoPath = resolve(process.cwd(), arg.slice("--video=".length));
    else if (arg === "--plate-manifest" && next()) plateManifestPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--plate-manifest=")) plateManifestPath = resolve(process.cwd(), arg.slice("--plate-manifest=".length));
    else if (arg === "--beat-sheet" && next()) beatSheetPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--beat-sheet=")) beatSheetPath = resolve(process.cwd(), arg.slice("--beat-sheet=".length));
    else if (arg === "--document" && next()) documentPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--document=")) documentPath = resolve(process.cwd(), arg.slice("--document=".length));
    else if (arg === "--captions" && next()) captionsPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--captions=")) captionsPath = resolve(process.cwd(), arg.slice("--captions=".length));
    else if (arg === "--readcheck" && next()) readcheckPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--readcheck=")) readcheckPath = resolve(process.cwd(), arg.slice("--readcheck=".length));
    else if (arg === "--allow-swiftshader") allowSwiftshader = true;
    else if (arg === "--allow-silent") allowSilent = true;
    else if (arg === "--allow-preview") allowPreview = true;
    else if (arg === "--allow-missing-readcheck") allowMissingReadcheck = true;
    else if (arg === "--composition" && next()) compositionId = argv[++i]!;
    else if (arg.startsWith("--composition=")) compositionId = arg.slice("--composition=".length);
    else if (arg === "--cost-ledger" && next()) costLedgerPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--cost-ledger=")) costLedgerPath = resolve(process.cwd(), arg.slice("--cost-ledger=".length));
    else if (arg === "--no-episode-log") recordEpisodeLog = false;
  }

  return {
    dir,
    videoPath,
    plateManifestPath,
    beatSheetPath,
    documentPath,
    captionsPath,
    ...(readcheckPath ? { readcheckPath } : {}),
    allowSwiftshader,
    allowSilent,
    allowPreview,
    ...(allowMissingReadcheck ? { allowMissingReadcheck } : {}),
    ...(compositionId ? { compositionId } : {}),
    ...(costLedgerPath ? { costLedgerPath } : {}),
    ...(recordEpisodeLog ? {} : { recordEpisodeLog })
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
  runBroadcastQc(parseCliArgs(process.argv.slice(2)))
    .then((report) => {
      const failed = Object.entries(report.gates)
        .filter(([, g]) => !g.passed)
        .map(([k]) => k);
      if (report.passed) {
        console.log(`[qc-broadcast] PASS (${report.episodeId ?? report.videoPath}): all ${Object.keys(report.gates).length} gates green`);
        if (report.gates.slideshowRisk.risky) console.log(`[qc-broadcast] advisory: ${report.gates.slideshowRisk.reason ?? "slideshow risk"}`);
        if (report.cost) console.log(`[qc-broadcast] cost: $${report.cost.totalUsd.toFixed(4)} across ${report.cost.entries} call(s)`);
        const warns = report.advisories.filter((a) => a.severity === "warn").length;
        if (report.advisories.length > 0) {
          console.log(`[qc-broadcast] advisories: ${report.advisories.length} (${warns} warn) — non-blocking, see qc.json`);
        }
        process.exit(0);
      } else {
        console.error(`[qc-broadcast] FAIL (${report.episodeId ?? report.videoPath}): failed gates = ${failed.join(", ")}`);
        process.exit(1);
      }
    })
    .catch((err: unknown) => {
      console.error(`[qc-broadcast] ERROR: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
