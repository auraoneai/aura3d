import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import {
  DEFAULT_RIG_INTEGRITY_THRESHOLDS,
  evaluateBoneDrift,
  type RigIntegrityThresholds
} from "../../packages/create-aura3d/templates/animation-studio/src/rig/contact-math.js";
import {
  BONE_DRIFT_REPORT_FILE,
  parseRigSamples,
  RIG_SAMPLES_FILE,
  type BoneDriftReport
} from "../../packages/create-aura3d/templates/animation-studio/src/rig/samples.js";

/**
 * Animation Studio RIG-INTEGRITY gate — PRD Part II LR-WP-6 (bone length drift).
 *
 * A rigid bone (upper arm, phalanx, shin) must keep its length while the character acts. A retarget
 * that writes translation onto rotation-only joints, a non-uniform scale track or a broken IK solve
 * stretches links (the classic "growing thumb"). This gate reads `rig-samples.json`, which
 * `scripts/render-live.ts` writes next to `plate-manifest.json` with the world position of every
 * skeletal joint of every character on every rendered frame, and measures each parent → child
 * segment against its frame-0 rest length:
 *
 *   drift = |len − rest| / rest        fail > 1.0 %, warn ≥ 0.5 %
 *
 * Bones tagged `stretch` in rig metadata (glTF node extras) are skipped. The §II.2.2
 * `BoneDriftReport` (`aura3d.bone-drift/1.0`, worst 10 bones) is written to `bone-drift.json` next to
 * `plate-manifest.json`.
 *
 * Fails closed: a missing or malformed `rig-samples.json`, a host that exposed no rig sampler while
 * characters were loaded, or a loaded character with no samples all fail. Never hard-codes a pass.
 */

export interface RigIntegrityGateReport {
  readonly schema: "animation-studio-rig-integrity/v1";
  readonly ok: boolean;
  readonly generatedAt: string;
  readonly rigSamplesPath: string;
  readonly rigSamplesExists: boolean;
  readonly boneDriftPath: string;
  readonly thresholds: RigIntegrityThresholds;
  readonly metrics: {
    readonly characterCount: number;
    readonly expectedCharacters: readonly string[];
    readonly framesMeasured: number;
    readonly segmentsMeasured: number;
    readonly segmentsSkippedStretch: number;
    readonly segmentsSkippedZeroLength: number;
    readonly maxDriftPct: number;
  };
  /** The §II.2.2 record, also written to `bone-drift.json`. Null when the evidence could not be read. */
  readonly boneDrift: BoneDriftReport | null;
  readonly warnings: readonly string[];
  readonly blockers: readonly string[];
}

export interface RigIntegrityGateOptions {
  /** Path (relative to root) of the render summary; `rig-samples.json` is read from its directory. */
  readonly summaryPath?: string;
  /** Directory (relative to root) holding `plate-manifest.json` + `rig-samples.json`. */
  readonly packageDir?: string;
  /** Explicit `rig-samples.json` path (relative to root); overrides the directory lookup. */
  readonly rigSamplesPath?: string;
  readonly generatedAt?: string;
  readonly thresholds?: Partial<RigIntegrityThresholds>;
  /** Write `bone-drift.json` next to the plate manifest (default true). */
  readonly writeBoneDrift?: boolean;
}

const defaultSummaryPath =
  "packages/create-aura3d/templates/animation-studio/dist/episodes/live-3d/render-live-summary.json";
const defaultOut = "tests/reports/animation-studio/rig-integrity.json";

/** Resolve the plate directory and the rig-samples path the same way for both craft gates. */
export function resolveRigSamplesLocation(
  root: string,
  options: { readonly summaryPath?: string; readonly packageDir?: string; readonly rigSamplesPath?: string }
): { readonly plateDir: string; readonly rigSamplesRel: string; readonly summaryRel: string } {
  const summaryRel = options.summaryPath ?? (options.packageDir ? join(options.packageDir, "render-live-summary.json") : defaultSummaryPath);
  const plateDir = options.packageDir ?? dirname(summaryRel);
  if (options.rigSamplesPath) return { plateDir, rigSamplesRel: options.rigSamplesPath, summaryRel };
  // Prefer the manifest's declared path; fall back to the canonical file name.
  const manifestAbs = join(root, plateDir, "plate-manifest.json");
  if (existsSync(manifestAbs)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestAbs, "utf8")) as { rigSamplesPath?: unknown };
      if (typeof manifest.rigSamplesPath === "string" && manifest.rigSamplesPath) {
        return { plateDir, rigSamplesRel: join(plateDir, manifest.rigSamplesPath), summaryRel };
      }
    } catch {
      // A malformed manifest is not this gate's verdict; fall through to the canonical name.
    }
  }
  return { plateDir, rigSamplesRel: join(plateDir, RIG_SAMPLES_FILE), summaryRel };
}

/** Characters the render summary says the live route loaded (`ready.characters[].id`). */
export function summaryCharacterIds(root: string, summaryRel: string): string[] {
  const abs = join(root, summaryRel);
  if (!existsSync(abs)) return [];
  try {
    const summary = JSON.parse(readFileSync(abs, "utf8")) as { ready?: { characters?: { id?: unknown }[] } };
    return (summary.ready?.characters ?? []).map((c) => c.id).filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
}

export function createRigIntegrityGateReport(
  root = process.cwd(),
  options: RigIntegrityGateOptions = {}
): RigIntegrityGateReport {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const thresholds: RigIntegrityThresholds = { ...DEFAULT_RIG_INTEGRITY_THRESHOLDS, ...(options.thresholds ?? {}) };
  const { plateDir, rigSamplesRel, summaryRel } = resolveRigSamplesLocation(root, options);
  const boneDriftRel = join(plateDir, BONE_DRIFT_REPORT_FILE);
  const rigAbs = join(root, rigSamplesRel);
  const blockers: string[] = [];
  const warnings: string[] = [];
  const emptyMetrics = {
    characterCount: 0,
    expectedCharacters: [] as string[],
    framesMeasured: 0,
    segmentsMeasured: 0,
    segmentsSkippedStretch: 0,
    segmentsSkippedZeroLength: 0,
    maxDriftPct: 0
  };
  const result = (boneDrift: BoneDriftReport | null, metrics: RigIntegrityGateReport["metrics"]): RigIntegrityGateReport => ({
    schema: "animation-studio-rig-integrity/v1",
    ok: blockers.length === 0 && boneDrift !== null && boneDrift.passed,
    generatedAt,
    rigSamplesPath: rigSamplesRel,
    rigSamplesExists: existsSync(rigAbs),
    boneDriftPath: boneDriftRel,
    thresholds,
    metrics,
    boneDrift,
    warnings,
    blockers
  });

  if (!existsSync(rigAbs)) {
    blockers.push(`${rigSamplesRel} is missing — run scripts/render-live.ts; bone drift cannot be measured without per-frame rig samples.`);
    return result(null, emptyMetrics);
  }
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(rigAbs, "utf8"));
  } catch {
    blockers.push(`${rigSamplesRel} is not valid JSON.`);
    return result(null, emptyMetrics);
  }
  const parsed = parseRigSamples(json);
  if (!parsed.file) {
    for (const e of parsed.errors) blockers.push(`${rigSamplesRel}: ${e}`);
    return result(null, emptyMetrics);
  }
  const file = parsed.file;
  const expected = [...new Set([...file.expectedCharacters, ...summaryCharacterIds(root, summaryRel)])];
  if (file.collector === "unavailable" && expected.length > 0) {
    blockers.push(
      `${rigSamplesRel}: the render host exposed no rig sampler (__auraCollectRigSamples__) but ${expected.length} character(s) were loaded (${expected.join(", ")}).`
    );
  }
  for (const id of expected) {
    const c = file.characters.find((x) => x.characterId === id);
    if (!c || c.frames.length === 0) blockers.push(`${id}: loaded by the route but has no rig samples in ${rigSamplesRel}.`);
  }

  const evaluation = evaluateBoneDrift(file, thresholds);
  for (const e of evaluation.errors) blockers.push(e);
  warnings.push(...evaluation.warnings);
  for (const b of evaluation.report.worst) {
    if (b.driftPct > thresholds.failDriftPct) {
      blockers.push(
        `${b.characterId}/${b.bone} length drifts ${b.driftPct.toFixed(2)} % at t=${b.t}s (rest ${(b.restLen * 1000).toFixed(1)} mm → ${(b.len * 1000).toFixed(1)} mm; fail > ${thresholds.failDriftPct} %).`
      );
    }
  }
  if (file.characters.length === 0 && expected.length === 0) {
    warnings.push("no characters in this render — rig integrity has nothing to measure.");
  }
  // Fold sampling errors into the written record so bone-drift.json never says passed with blockers.
  const boneDrift: BoneDriftReport = { ...evaluation.report, passed: evaluation.report.passed && blockers.length === 0 };
  if (options.writeBoneDrift !== false) {
    const abs = join(root, boneDriftRel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, `${JSON.stringify(boneDrift, null, 2)}\n`, "utf8");
  }
  return result(boneDrift, {
    characterCount: evaluation.characterCount,
    expectedCharacters: expected,
    framesMeasured: evaluation.framesMeasured,
    segmentsMeasured: evaluation.segmentsMeasured,
    segmentsSkippedStretch: evaluation.segmentsSkippedStretch,
    segmentsSkippedZeroLength: evaluation.segmentsSkippedZeroLength,
    maxDriftPct: evaluation.report.maxDriftPct
  });
}

export function writeRigIntegrityGateReport(root: string, report: RigIntegrityGateReport, out = defaultOut): void {
  const absoluteOut = join(root, out);
  mkdirSync(dirname(absoluteOut), { recursive: true });
  writeFileSync(absoluteOut, `${JSON.stringify(report, null, 2)}\n`);
}

function parseArgs(argv: readonly string[]) {
  const args: Record<string, string | boolean> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      args[key] = next;
      index += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

const currentScript = process.argv[1] ? relative(process.cwd(), process.argv[1]) : "";
if (
  currentScript.endsWith("tools/animation-studio-rig-integrity-gate/index.ts") ||
  currentScript.endsWith("tools/animation-studio-rig-integrity-gate/index.js")
) {
  const args = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const report = createRigIntegrityGateReport(root, {
    summaryPath: typeof args.summary === "string" ? args.summary : undefined,
    packageDir: typeof args["package-dir"] === "string" ? args["package-dir"] : undefined,
    rigSamplesPath: typeof args["rig-samples"] === "string" ? args["rig-samples"] : undefined
  });
  writeRigIntegrityGateReport(root, report, typeof args.out === "string" ? args.out : defaultOut);
  console.log(
    `${report.ok ? "PASS" : "FAIL"} rig-integrity — max drift ${report.metrics.maxDriftPct.toFixed(3)} % over ${report.metrics.segmentsMeasured} rigid segments, ${report.metrics.framesMeasured} frames`
  );
  for (const w of report.warnings) console.log(`  warn · ${w}`);
  for (const b of report.blockers) console.log(`     · ${b}`);
  if (!report.ok) process.exitCode = 1;
}
