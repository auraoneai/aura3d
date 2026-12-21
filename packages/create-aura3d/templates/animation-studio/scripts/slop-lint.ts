/**
 * slop-lint.ts — `animation-scene slop [--json]` (Part III, P3-WP-2).
 *
 *   tsx scripts/slop-lint.ts [--document <json>] [--readcheck <json>] [--out <json>] [--json]
 *
 * Reads the working document (or `--document`), the readcheck report when one exists
 * (`dist/episodes/qc/readcheck.json`), and the project anti-repeat log, then writes
 * `dist/episodes/qc/slop-lint.json`. Exit codes: 0 pass, 1 floor/unwaived reflex findings, 2 usage.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { EpisodeDocument } from "../src/episode-document.js";
import { readEpisodeLog } from "../src/anti-repeat.js";
import { formatSlopReport, runSlopLint, type SlopReport } from "../src/qc/slop-lint.js";
import type { ReadcheckReport } from "../src/readcheck/core.js";
import { argFlag, argOpt, TEMPLATE_DIR, workingDocPath } from "./lib/doc-store.js";

export const DEFAULT_SLOP_REPORT_PATH = resolve(TEMPLATE_DIR, "dist", "episodes", "qc", "slop-lint.json");
export const DEFAULT_SLOP_READCHECK_PATH = resolve(TEMPLATE_DIR, "dist", "episodes", "qc", "readcheck.json");

export interface RunSlopLintFileOptions {
  readonly documentPath?: string;
  readonly document?: EpisodeDocument;
  readonly readcheckPath?: string;
  readonly projectDir?: string;
  readonly outPath?: string;
  readonly write?: boolean;
}

function readJsonIfExists<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

/** Load inputs from disk, lint, and (by default) write the report. */
export function runSlopLintFiles(opts: RunSlopLintFileOptions = {}): { report: SlopReport; reportPath: string | null } {
  const docPath = resolve(opts.documentPath ?? workingDocPath());
  const doc = opts.document ?? readJsonIfExists<EpisodeDocument>(docPath);
  if (!doc) throw new Error(`no episode document at ${docPath}. Fix: run \`scene new\` or pass --document <path>.`);
  const readcheck = readJsonIfExists<ReadcheckReport>(resolve(opts.readcheckPath ?? DEFAULT_SLOP_READCHECK_PATH));
  let log: ReturnType<typeof readEpisodeLog>["entries"] = [];
  try {
    log = readEpisodeLog(opts.projectDir).entries;
  } catch {
    log = [];
  }
  const report = runSlopLint({ doc, readcheck, log });
  let reportPath: string | null = null;
  if (opts.write !== false) {
    reportPath = resolve(opts.outPath ?? DEFAULT_SLOP_REPORT_PATH);
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }
  return { report, reportPath };
}

/** Entry point for `animation-scene slop …` (argv excludes the verb). */
export async function runSlopLintVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  if (argFlag(argv, "help")) {
    console.log("usage: slop [--document <json>] [--readcheck <json>] [--out <json>] [--json]");
    return 0;
  }
  try {
    const documentPath = argOpt(argv, "document");
    const readcheckPath = argOpt(argv, "readcheck");
    const outPath = argOpt(argv, "out");
    const { report, reportPath } = runSlopLintFiles({
      ...(documentPath ? { documentPath: resolve(process.cwd(), documentPath) } : {}),
      ...(readcheckPath ? { readcheckPath: resolve(process.cwd(), readcheckPath) } : {}),
      ...(outPath ? { outPath: resolve(process.cwd(), outPath) } : {})
    });
    if (json) console.log(JSON.stringify({ ...report, reportPath }, null, 2));
    else {
      console.log(formatSlopReport(report));
      if (reportPath) console.log(`report: ${reportPath}`);
      if (!report.passed) console.log("fix the floor findings; waive a reflex rule only with editorial.slopWaivers [{ rule, reason, evidence }]");
    }
    return report.passed ? 0 : 1;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (json) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    else console.error(`slop: ${message}`);
    return 2;
  }
}

function isDirectMain(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(realpathSync(fileURLToPath(metaUrl))).href === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return metaUrl === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMain(import.meta.url)) {
  runSlopLintVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
