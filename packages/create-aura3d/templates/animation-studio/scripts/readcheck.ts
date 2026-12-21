#!/usr/bin/env tsx
/**
 * readcheck.ts — Text-Safety Readcheck (ExplainerMotion WP-2, QC gate 9 `textSafety` input).
 *
 * Modes:
 *   --preflight  Authoring-time estimate (no browser): per-font advance tables lay out every
 *                editorial overlay + burned caption at the sampled times.
 *   (default)    Exact: real Remotion DOM `[data-rc]` boxes via `editorial/scripts/readcheck-probe.ts`
 *                (renderStill + onBrowserLog) merged with plate 3D label boxes from the
 *                plate-manifest `labelBoxesPath` (`label-boxes.json`, nearest sample <= 0.25 s).
 *
 * Writes `dist/episodes/qc/readcheck.json` (`aspects` per 16:9 / 9:16) and exits 1 on any issue.
 *
 * Usage:
 *   tsx scripts/readcheck.ts [--preflight] [--aspect 16:9|9:16|both] [--samples n] [--json]
 *     [--document <path>] [--plate-manifest <path|dir>] [--composition <id>] [--out <path>]
 */

import { workingDocPath } from "./lib/doc-store.js";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Aura3DPlateManifest, EditorialCompositionId } from "../editorial/src/types.js";
import {
  buildAspectResult,
  buildReadcheckReport,
  evaluateReadcheckSnapshot,
  estimatePreflightBoxes,
  frameSizeForAspect,
  isLabelBoxesFile,
  nearestLabelSample,
  pickSampleTimes,
  rescaleLabelBoxes,
  type LabelBoxesFile,
  type ReadcheckAspect,
  type ReadcheckAspectResult,
  type ReadcheckBox,
  type ReadcheckDocumentLike,
  type ReadcheckIssue,
  type ReadcheckReport
} from "../src/readcheck/core.js";
import {
  buildCompositionProps,
  findPlateManifestPath,
  isValidCompositionId,
  resolveCompositionForRatio,
  type EpisodeDocumentSubset
} from "./compose-editorial.js";

const __filename = fileURLToPath(import.meta.url);
const TEMPLATE_ROOT = resolve(dirname(__filename), "..");
/** Working document (honours `AURA_DOCUMENT`, same as every other scene verb). */
export const DEFAULT_READCHECK_DOC_PATH = workingDocPath();
export const DEFAULT_READCHECK_OUT_PATH = resolve(TEMPLATE_ROOT, "dist", "episodes", "qc", "readcheck.json");

export type ReadcheckAspectArg = ReadcheckAspect | "both";

export interface ReadcheckOptions {
  readonly preflight?: boolean;
  /** Aspects to check; default = document `editorial.aspectRatios` or ["16:9"]. */
  readonly aspects?: readonly ReadcheckAspect[];
  /** Samples per aspect; default `max(12, shots × 2)`. */
  readonly samples?: number;
  readonly documentPath?: string;
  /** Pre-loaded document (skips reading `documentPath`). */
  readonly document?: ReadcheckDocumentLike;
  readonly plateManifestPath?: string;
  readonly composition?: EditorialCompositionId;
  readonly outPath?: string;
  /** Write the report file (default true). */
  readonly write?: boolean;
  readonly log?: (message: string) => void;
}

export interface ReadcheckRunResult {
  readonly report: ReadcheckReport;
  readonly reportPath: string | null;
}

type ReadcheckDoc = ReadcheckDocumentLike & EpisodeDocumentSubset;

function readJson<T>(p: string): T {
  return JSON.parse(readFileSync(p, "utf8")) as T;
}

function resolveAspects(opts: ReadcheckOptions, doc: ReadcheckDocumentLike): ReadcheckAspect[] {
  if (opts.aspects && opts.aspects.length > 0) return Array.from(new Set(opts.aspects));
  const fromDoc = (doc.editorial?.aspectRatios ?? []).filter(
    (a): a is ReadcheckAspect => a === "16:9" || a === "9:16"
  );
  return fromDoc.length > 0 ? Array.from(new Set(fromDoc)) : ["16:9"];
}

/** Same default as compose-editorial `buildCompositionProps`. */
function resolveShortsSafeArea(doc: ReadcheckDocumentLike, aspect: ReadcheckAspect, composition: string): boolean {
  return doc.editorial?.shortsSafeArea ?? (aspect === "9:16" && composition === "ShortsVertical");
}

function resolveWordHighlight(doc: ReadcheckDocumentLike, aspect: ReadcheckAspect, composition: string): boolean {
  return doc.editorial?.wordHighlightCaptions ?? (aspect === "9:16" || composition === "ShortsVertical");
}

/** Loads `label-boxes.json` referenced by a plate manifest (relative to the manifest dir). */
export function loadLabelBoxes(
  manifestPath: string | null,
  manifest: Pick<Aura3DPlateManifest, "labelBoxesPath"> | null
): { readonly path: string | null; readonly file: LabelBoxesFile | null; readonly warning?: string } {
  if (!manifestPath || !manifest?.labelBoxesPath) return { path: null, file: null };
  const p = isAbsolute(manifest.labelBoxesPath)
    ? manifest.labelBoxesPath
    : resolve(dirname(manifestPath), manifest.labelBoxesPath);
  if (!existsSync(p)) return { path: p, file: null, warning: `labelBoxesPath ${p} does not exist` };
  try {
    const parsed: unknown = readJson(p);
    if (!isLabelBoxesFile(parsed)) {
      return { path: p, file: null, warning: `${p} is not an aura3d.label-boxes/1.0 file` };
    }
    return { path: p, file: parsed };
  } catch (err) {
    return { path: p, file: null, warning: `${p}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Plate 3D label boxes for time `t`, rescaled into the target frame (empty when no nearby sample). */
export function labelBoxesAt(
  file: LabelBoxesFile | null,
  t: number,
  target: { readonly width: number; readonly height: number }
): ReadcheckBox[] {
  if (!file) return [];
  const sample = nearestLabelSample(file, t);
  if (!sample) return [];
  return rescaleLabelBoxes(sample.boxes, { width: file.width, height: file.height }, target);
}

function runPreflightAspect(
  doc: ReadcheckDocumentLike,
  aspect: ReadcheckAspect,
  times: readonly number[],
  composition: string
): ReadcheckAspectResult {
  const shortsSafeArea = resolveShortsSafeArea(doc, aspect, composition);
  const layout = {
    aspect,
    shortsSafeArea,
    burnCaptions: doc.editorial?.burnCaptions ?? true,
    wordHighlightCaptions: resolveWordHighlight(doc, aspect, composition),
    ...(doc.editorial?.typography ? { typography: doc.editorial.typography } : {})
  };
  const issues: ReadcheckIssue[] = [];
  let boxCount = 0;
  for (const t of times) {
    const boxes = estimatePreflightBoxes(doc, t, layout);
    boxCount += boxes.length;
    issues.push(...evaluateReadcheckSnapshot(boxes, aspect, { t, shortsSafeArea }));
  }
  return buildAspectResult(issues, boxCount, { sampleTimes: [...times], composition });
}

async function runExactAspect(
  doc: ReadcheckDoc,
  aspect: ReadcheckAspect,
  times: readonly number[],
  composition: EditorialCompositionId,
  opts: ReadcheckOptions,
  log: (message: string) => void
): Promise<ReadcheckAspectResult> {
  const manifestPath = findPlateManifestPath(aspect, {
    ...(opts.plateManifestPath ? { explicitPlateManifestPath: opts.plateManifestPath } : {}),
    ...(doc.editorial?.plateSource ? { plateSource: doc.editorial.plateSource } : {})
  });
  const manifest = manifestPath ? readJson<Aura3DPlateManifest>(manifestPath) : null;
  const labels = loadLabelBoxes(manifestPath, manifest);
  if (labels.warning) log(`[readcheck] warning: ${labels.warning}`);
  let labelFile = labels.file;
  if (labelFile && labelFile.aspect !== aspect) {
    log(`[readcheck] warning: ${labels.path} is ${labelFile.aspect}, not ${aspect}; 3D labels skipped for ${aspect}`);
    labelFile = null;
  }

  // Text layout does not depend on the plate pixels: no asset server is started, so the plate
  // layer renders its fallback stage and the probe stays cheap.
  const inputProps = buildCompositionProps({ ratio: aspect, composition, doc, plateManifest: manifest });

  const { probeOverlayBoxesDetailed } = await import("../editorial/scripts/readcheck-probe.js");
  const probe = await probeOverlayBoxesDetailed({
    compositionId: composition,
    inputProps: { ...inputProps },
    times,
    aspect,
    onProgress: log
  });

  const shortsSafeArea = resolveShortsSafeArea(doc, aspect, composition);
  const frameSize = { width: probe.width, height: probe.height };
  const issues: ReadcheckIssue[] = [];
  let boxCount = 0;
  for (const f of probe.frames) {
    const boxes: ReadcheckBox[] = [...f.boxes, ...labelBoxesAt(labelFile, f.t, frameSize)];
    boxCount += boxes.length;
    issues.push(
      ...evaluateReadcheckSnapshot(boxes, aspect, {
        t: f.t,
        width: frameSize.width,
        height: frameSize.height,
        shortsSafeArea
      })
    );
  }
  for (const pe of probe.pageErrors) {
    issues.push({ code: "RC_PAGE_ERROR", t: pe.t, aspect, message: pe.message, boxes: [] });
  }
  issues.sort((a, b) => a.t - b.t);
  return buildAspectResult(issues, boxCount, {
    sampleTimes: probe.frames.map((f) => f.t),
    labelBoxesPath: labelFile ? labels.path : null,
    composition
  });
}

/** Runs readcheck and (by default) writes `dist/episodes/qc/readcheck.json`. */
export async function runReadcheck(opts: ReadcheckOptions = {}): Promise<ReadcheckRunResult> {
  const log = opts.log ?? ((m: string) => console.log(m));
  let doc: ReadcheckDoc;
  if (opts.document) {
    doc = opts.document as ReadcheckDoc;
  } else {
    const docPath = resolve(opts.documentPath ?? DEFAULT_READCHECK_DOC_PATH);
    if (!existsSync(docPath)) {
      throw new Error(`No episode document at ${docPath}. Fix: pass --document <path> or run \`scene new\` first.`);
    }
    doc = readJson<ReadcheckDoc>(docPath);
  }

  const preflight = Boolean(opts.preflight);
  if (!preflight && !doc.editorial) {
    throw new Error(
      "Exact readcheck needs composed editorial inputs (document.editorial). Fix: run `scene editorial …` first, or use --preflight."
    );
  }

  const aspects = resolveAspects(opts, doc);
  const multi = aspects.length > 1;
  const results: Partial<Record<ReadcheckAspect, ReadcheckAspectResult>> = {};
  let samplesPerAspect = 0;

  for (const aspect of aspects) {
    const times = pickSampleTimes(doc, aspect, opts.samples !== undefined ? { samples: opts.samples } : {});
    samplesPerAspect = Math.max(samplesPerAspect, times.length);
    const composition = resolveCompositionForRatio(aspect, opts.composition, doc, multi);
    results[aspect] = preflight
      ? runPreflightAspect(doc, aspect, times, composition)
      : await runExactAspect(doc, aspect, times, composition, opts, log);
  }

  const report = buildReadcheckReport(preflight ? "preflight" : "exact", samplesPerAspect, results, doc);
  let reportPath: string | null = null;
  if (opts.write !== false) {
    reportPath = resolve(opts.outPath ?? DEFAULT_READCHECK_OUT_PATH);
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }
  return { report, reportPath };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
export interface ReadcheckCliArgs extends ReadcheckOptions {
  readonly json: boolean;
  readonly help: boolean;
}

export function parseReadcheckArgs(argv: readonly string[]): ReadcheckCliArgs {
  let preflight = false;
  let aspectArg: ReadcheckAspectArg | undefined;
  let samples: number | undefined;
  let json = false;
  let help = false;
  let documentPath: string | undefined;
  let plateManifestPath: string | undefined;
  let composition: EditorialCompositionId | undefined;
  let outPath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i]!;
    const eq = raw.startsWith("--") ? raw.indexOf("=") : -1;
    const flag = eq > 0 ? raw.slice(0, eq) : raw;
    const take = (): string => {
      if (eq > 0) return raw.slice(eq + 1);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(`Missing value for ${flag}`);
      i += 1;
      return v;
    };
    switch (flag) {
      case "--preflight":
        preflight = true;
        break;
      case "--json":
        json = true;
        break;
      case "--help":
      case "-h":
        help = true;
        break;
      case "--aspect":
      case "--ratio": {
        const v = take();
        if (v !== "16:9" && v !== "9:16" && v !== "both") {
          throw new Error(`Invalid ${flag} "${v}". Fix: use 16:9, 9:16, or both.`);
        }
        aspectArg = v;
        break;
      }
      case "--samples": {
        const v = Number(take());
        if (!Number.isInteger(v) || v < 1) throw new Error(`Invalid --samples. Fix: pass a positive integer.`);
        samples = v;
        break;
      }
      case "--document":
        documentPath = resolve(take());
        break;
      case "--plate-manifest":
        plateManifestPath = resolve(take());
        break;
      case "--composition": {
        const v = take();
        if (!isValidCompositionId(v)) throw new Error(`Unknown --composition "${v}".`);
        composition = v;
        break;
      }
      case "--out":
        outPath = resolve(take());
        break;
      default:
        throw new Error(`Unknown argument: ${raw}. Fix: see \`readcheck --help\`.`);
    }
  }

  const aspects: readonly ReadcheckAspect[] | undefined =
    aspectArg === "both" ? ["16:9", "9:16"] : aspectArg ? [aspectArg] : undefined;
  return {
    preflight,
    json,
    help,
    ...(aspects ? { aspects } : {}),
    ...(samples !== undefined ? { samples } : {}),
    ...(documentPath ? { documentPath } : {}),
    ...(plateManifestPath ? { plateManifestPath } : {}),
    ...(composition ? { composition } : {}),
    ...(outPath ? { outPath } : {})
  };
}

const HELP_TEXT = `readcheck — text-safety report (QC gate 9 input)

  scene readcheck [--preflight] [--aspect 16:9|9:16|both] [--samples n] [--json]
                  [--document <path>] [--plate-manifest <path|dir>] [--composition <id>] [--out <path>]

  --preflight   font-table estimate of overlays + captions (no browser)
  (default)     exact Remotion DOM boxes + plate label-boxes.json (headless Chrome; run remotely)
  writes dist/episodes/qc/readcheck.json; exit 1 when any issue is found`;

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

export function formatReadcheckTable(report: ReadcheckReport): string {
  const lines: string[] = [];
  lines.push(`readcheck ${report.mode} — ${report.passed ? "PASS" : "FAIL"} (${report.samplesPerAspect} samples/aspect)`);
  for (const [aspect, res] of Object.entries(report.aspects)) {
    if (!res) continue;
    lines.push(`  ${pad(aspect, 5)} ${res.passed ? "PASS" : "FAIL"}  boxes=${res.boxCount}  issues=${res.issues.length}`);
    for (const issue of res.issues.slice(0, 40)) {
      lines.push(`    ${pad(issue.t.toFixed(2) + "s", 8)} ${pad(issue.code, 21)} ${issue.message}`);
    }
    if (res.issues.length > 40) lines.push(`    … ${res.issues.length - 40} more (see readcheck.json)`);
  }
  return lines.join("\n");
}

/** `scene readcheck` verb entry: returns the process exit code (0 pass, 1 fail/error). */
export async function runReadcheckVerb(argv: readonly string[]): Promise<number> {
  let args: ReadcheckCliArgs;
  try {
    args = parseReadcheckArgs(argv);
  } catch (err) {
    console.error(`[readcheck] ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
  if (args.help) {
    console.log(HELP_TEXT);
    return 0;
  }
  try {
    const { report, reportPath } = await runReadcheck({
      ...args,
      log: args.json ? (m: string) => console.error(m) : (m: string) => console.log(m)
    });
    if (args.json) {
      console.log(JSON.stringify({ ...report, reportPath }, null, 2));
    } else {
      console.log(formatReadcheckTable(report));
      if (reportPath) console.log(`[readcheck] wrote ${reportPath}`);
      if (!report.passed) {
        console.log("[readcheck] fix: move/shorten flagged text, set overlay box/portraitBox, or enable shortsSafeArea; re-run.");
      }
    }
    return report.passed ? 0 : 1;
  } catch (err) {
    console.error(`[readcheck] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

function isDirectMain(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(metaUrl))).href;
  } catch {
    return metaUrl === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMain(import.meta.url)) {
  runReadcheckVerb(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`[readcheck] ERROR: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
  );
}
