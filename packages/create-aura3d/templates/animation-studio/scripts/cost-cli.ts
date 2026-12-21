/**
 * cost-cli.ts — `scene cost [--json] [--ledger <path>]` (ExplainerMotion P3-WP-9).
 *
 * Prints the per-episode Prism cost ledger (`dist/episodes/cost/ledger.json`): total, actual vs
 * estimated, per-route and per-purpose totals, and the remaining `episodeBudgetUsd` when the
 * working document sets one. Never makes a network call.
 */
import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { defaultLedgerPath, readLedger, roundSignedUsd, summarizeLedger, type CostEntry, type CostSummary } from "../src/cost-ledger.js";
import { argFlag, argOpt, workingDocPath } from "./lib/doc-store.js";

export interface CostReport {
  readonly schema: "aura3d.cost-report/1.0";
  readonly ledgerPath: string;
  readonly summary: CostSummary;
  readonly budgetUsd: number | null;
  readonly remainingUsd: number | null;
  readonly entries: readonly CostEntry[];
}

export function buildCostReport(ledgerPath: string, budgetUsd: number | null): CostReport {
  const ledger = readLedger(ledgerPath);
  const summary = summarizeLedger(ledger);
  return {
    schema: "aura3d.cost-report/1.0",
    ledgerPath,
    summary,
    budgetUsd,
    remainingUsd: budgetUsd === null ? null : roundSignedUsd(budgetUsd - summary.totalUsd),
    entries: ledger.entries
  };
}

function readBudget(docPath: string): number | null {
  if (!existsSync(docPath)) return null;
  try {
    const doc = JSON.parse(readFileSync(docPath, "utf8")) as { episodeBudgetUsd?: unknown };
    return typeof doc.episodeBudgetUsd === "number" && Number.isFinite(doc.episodeBudgetUsd) ? doc.episodeBudgetUsd : null;
  } catch {
    return null;
  }
}

export function formatCostReport(r: CostReport): string {
  const usd = (n: number): string => `$${n.toFixed(4)}`;
  const lines = [
    `[cost] ${relative(process.cwd(), r.ledgerPath) || r.ledgerPath}: ${r.summary.count} call(s), total ${usd(r.summary.totalUsd)} ` +
      `(actual ${usd(r.summary.actualUsd)}, estimated ${usd(r.summary.estimatedUsd)})`
  ];
  if (r.budgetUsd !== null) lines.push(`  budget ${usd(r.budgetUsd)}, remaining ${usd(r.remainingUsd ?? 0)}${(r.remainingUsd ?? 0) < 0 ? " (OVER BUDGET)" : ""}`);
  const routes = Object.entries(r.summary.byRoute).sort((a, b) => b[1] - a[1]);
  if (routes.length > 0) {
    lines.push("  by route:");
    for (const [route, v] of routes) lines.push(`    ${route.padEnd(28)} ${usd(v)}`);
  }
  const purposes = Object.entries(r.summary.byPurpose).sort((a, b) => b[1] - a[1]);
  if (purposes.length > 0) {
    lines.push("  by purpose:");
    for (const [p, v] of purposes) lines.push(`    ${p.padEnd(28)} ${usd(v)}`);
  }
  return lines.join("\n");
}

/** CLI entry (`animation-scene cost …`). Returns an exit code. */
export async function runCostVerb(argv: readonly string[]): Promise<number> {
  try {
    if (argFlag(argv, "help") || argv.includes("-h")) {
      console.log("Usage: pnpm scene cost [--json] [--ledger <path>]");
      return 0;
    }
    const ledgerPath = resolve(argOpt(argv, "ledger") ?? defaultLedgerPath());
    const report = buildCostReport(ledgerPath, readBudget(workingDocPath()));
    if (argFlag(argv, "json")) console.log(JSON.stringify(report, null, 2));
    else console.log(formatCostReport(report));
    return 0;
  } catch (err) {
    console.error(`[cost] FAILED: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}
