import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import {
  DEFAULT_CONTACT_THRESHOLDS,
  evaluateContacts,
  type ContactEvaluationEntry,
  type ContactThresholds
} from "../../packages/create-aura3d/templates/animation-studio/src/rig/contact-math.js";
import { declaredContacts } from "../../packages/create-aura3d/templates/animation-studio/src/rig/build-samples.js";
import {
  CONTACT_REPORT_FILE,
  parseRigSamples,
  type ContactReport,
  type DeclaredContact
} from "../../packages/create-aura3d/templates/animation-studio/src/rig/samples.js";
import type { EpisodeDocument } from "../../packages/create-aura3d/templates/animation-studio/src/episode-document.js";
import { resolveRigSamplesLocation } from "../animation-studio-rig-integrity-gate/index.js";

/**
 * Animation Studio CONTACT gate — PRD Part II LR-WP-6 (grip / plant contact).
 *
 * Every `ContactSpec` the document declares (`blocking[].shots[].contacts`) must hold on screen:
 * for each rendered frame inside the window, the signed gap from the effector (hand: palm + fingertip
 * joints averaged; foot: heel/foot + toe tip; or a named bone), less the bind-pose skin depth under
 * those joints, to the target surface (ground plane, prop box from its mesh bounds, or a capsule
 * around another character's bone) must stay in [−2, +3] mm, tangential slip over the hold must stay
 * ≤ 5 mm, and ground stances must not drift more than 2 mm vertically.
 *
 * Reads `rig-samples.json` (written by `scripts/render-live.ts` next to `plate-manifest.json`) and
 * writes the §II.2.2 `ContactReport` (`aura3d.contact/1.0`) to `contact.json` beside it.
 *
 * Fails closed: missing / malformed samples, or any declared contact with no samples (unknown
 * character, unresolvable effector, unsampled target, no frames in the window). With `documentPath`
 * the contacts come from the document itself, so a render that dropped them cannot pass. Contacts
 * outside a `--range` proof render are listed, not evaluated. Never hard-codes a pass.
 */

export interface ContactGateReport {
  readonly schema: "animation-studio-contact/v1";
  readonly ok: boolean;
  readonly generatedAt: string;
  readonly rigSamplesPath: string;
  readonly rigSamplesExists: boolean;
  readonly contactReportPath: string;
  readonly thresholds: ContactThresholds;
  readonly metrics: {
    readonly declaredContacts: number;
    readonly evaluatedContacts: number;
    readonly failingContacts: number;
    readonly missingContacts: number;
    readonly outOfRangeContacts: number;
    readonly contactSource: "document" | "rig-samples";
  };
  readonly contacts: readonly ContactEvaluationEntry[];
  /** The §II.2.2 record, also written to `contact.json`. Null when the evidence could not be read. */
  readonly contactReport: ContactReport | null;
  readonly warnings: readonly string[];
  readonly blockers: readonly string[];
}

export interface ContactGateOptions {
  readonly summaryPath?: string;
  readonly packageDir?: string;
  readonly rigSamplesPath?: string;
  /** EpisodeDocument JSON (relative to root); when given, its declared contacts are authoritative. */
  readonly documentPath?: string;
  readonly generatedAt?: string;
  readonly thresholds?: Partial<ContactThresholds>;
  /** Write `contact.json` next to the plate manifest (default true). */
  readonly writeContactReport?: boolean;
}

const defaultOut = "tests/reports/animation-studio/contact.json";

export function createContactGateReport(root = process.cwd(), options: ContactGateOptions = {}): ContactGateReport {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const thresholds: ContactThresholds = { ...DEFAULT_CONTACT_THRESHOLDS, ...(options.thresholds ?? {}) };
  const { plateDir, rigSamplesRel } = resolveRigSamplesLocation(root, options);
  const contactRel = join(plateDir, CONTACT_REPORT_FILE);
  const rigAbs = join(root, rigSamplesRel);
  const blockers: string[] = [];
  const warnings: string[] = [];

  let docContacts: DeclaredContact[] | null = null;
  if (options.documentPath) {
    const docAbs = join(root, options.documentPath);
    if (!existsSync(docAbs)) blockers.push(`${options.documentPath} is missing — cannot read the declared contacts.`);
    else {
      try {
        docContacts = declaredContacts(JSON.parse(readFileSync(docAbs, "utf8")) as EpisodeDocument);
      } catch {
        blockers.push(`${options.documentPath} is not a valid EpisodeDocument JSON.`);
      }
    }
  }

  const result = (
    contactReport: ContactReport | null,
    contacts: readonly ContactEvaluationEntry[],
    metrics: ContactGateReport["metrics"]
  ): ContactGateReport => ({
    schema: "animation-studio-contact/v1",
    ok: blockers.length === 0 && contactReport !== null && contactReport.passed,
    generatedAt,
    rigSamplesPath: rigSamplesRel,
    rigSamplesExists: existsSync(rigAbs),
    contactReportPath: contactRel,
    thresholds,
    metrics,
    contacts,
    contactReport,
    warnings,
    blockers
  });
  const noMetrics = (declared: number): ContactGateReport["metrics"] => ({
    declaredContacts: declared,
    evaluatedContacts: 0,
    failingContacts: 0,
    missingContacts: declared,
    outOfRangeContacts: 0,
    contactSource: docContacts ? "document" : "rig-samples"
  });

  if (!existsSync(rigAbs)) {
    blockers.push(`${rigSamplesRel} is missing — run scripts/render-live.ts; contacts cannot be measured without per-frame rig samples.`);
    return result(null, [], noMetrics(docContacts?.length ?? 0));
  }
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(rigAbs, "utf8"));
  } catch {
    blockers.push(`${rigSamplesRel} is not valid JSON.`);
    return result(null, [], noMetrics(docContacts?.length ?? 0));
  }
  const parsed = parseRigSamples(json);
  if (!parsed.file) {
    for (const e of parsed.errors) blockers.push(`${rigSamplesRel}: ${e}`);
    return result(null, [], noMetrics(docContacts?.length ?? 0));
  }
  const file = parsed.file;
  const contacts = docContacts ?? file.contacts;
  if (docContacts) {
    const inFile = new Set(file.contacts.map((c) => c.spec.id));
    const dropped = docContacts.filter((c) => !inFile.has(c.spec.id));
    if (dropped.length > 0) {
      warnings.push(`rig-samples was rendered without contact(s) ${dropped.map((c) => c.spec.id).join(", ")} — evaluated from the document.`);
    }
  }
  if (contacts.length > 0 && file.collector === "unavailable") {
    blockers.push(`${rigSamplesRel}: the render host exposed no rig sampler, but ${contacts.length} contact(s) are declared.`);
  }

  const evaluation = evaluateContacts(file, { thresholds, contacts, ...(file.range ? { range: file.range } : {}) });
  warnings.push(...evaluation.warnings);
  for (const m of evaluation.missing) blockers.push(`contact ${m.id} (${m.characterId}): ${m.reason} — fails closed.`);
  for (const o of evaluation.outOfRange) warnings.push(`contact ${o.id} window [${o.window[0]}, ${o.window[1]}] s is outside the rendered range; not evaluated.`);
  for (const e of evaluation.entries) {
    for (const f of e.failures) blockers.push(`contact ${e.id} (${e.characterId} ${e.effector} → ${e.target}): ${f}.`);
  }
  if (contacts.length === 0) warnings.push("no contacts declared — the contact gate has nothing to measure.");

  const contactReport: ContactReport = { ...evaluation.report, passed: evaluation.report.passed && blockers.length === 0 };
  if (options.writeContactReport !== false) {
    const abs = join(root, contactRel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, `${JSON.stringify(contactReport, null, 2)}\n`, "utf8");
  }
  return result(contactReport, evaluation.entries, {
    declaredContacts: contacts.length,
    evaluatedContacts: evaluation.entries.length,
    failingContacts: evaluation.entries.filter((e) => e.failures.length > 0).length,
    missingContacts: evaluation.missing.length,
    outOfRangeContacts: evaluation.outOfRange.length,
    contactSource: docContacts ? "document" : "rig-samples"
  });
}

export function writeContactGateReport(root: string, report: ContactGateReport, out = defaultOut): void {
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
  currentScript.endsWith("tools/animation-studio-contact-gate/index.ts") ||
  currentScript.endsWith("tools/animation-studio-contact-gate/index.js")
) {
  const args = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const report = createContactGateReport(root, {
    summaryPath: typeof args.summary === "string" ? args.summary : undefined,
    packageDir: typeof args["package-dir"] === "string" ? args["package-dir"] : undefined,
    rigSamplesPath: typeof args["rig-samples"] === "string" ? args["rig-samples"] : undefined,
    documentPath: typeof args.document === "string" ? args.document : undefined
  });
  writeContactGateReport(root, report, typeof args.out === "string" ? args.out : defaultOut);
  console.log(
    `${report.ok ? "PASS" : "FAIL"} contact — ${report.metrics.evaluatedContacts}/${report.metrics.declaredContacts} contacts measured, ${report.metrics.failingContacts} failing, ${report.metrics.missingContacts} without samples`
  );
  for (const w of report.warnings) console.log(`  warn · ${w}`);
  for (const b of report.blockers) console.log(`     · ${b}`);
  if (!report.ok) process.exitCode = 1;
}
