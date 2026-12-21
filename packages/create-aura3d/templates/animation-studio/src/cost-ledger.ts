/**
 * cost-ledger.ts — per-episode Prism cost ledger (ExplainerMotion P3-WP-9).
 *
 * Every paid Kiro Prism call (TTS, music, LLM chat, review) is wrapped by a {@link CostRecorder}:
 *   1. estimate the call's USD before sending it,
 *   2. refuse it when the estimate would exceed the remaining `episodeBudgetUsd`
 *      (unless `--allow-over-budget`),
 *   3. append one entry after it returns — the actual USD (response usage, a Prism cost header or
 *      the provider pricing table applied to exact billed units) or, when no actual is knowable,
 *      the estimate flagged `estimated: true`.
 *
 * The ledger is append-only JSON at `dist/episodes/cost/ledger.json` with the exact shape
 * `{ "entries": CostEntry[] }` (read by `qc-broadcast.ts` for the QC `cost` section and by
 * `scene cost`). Failed calls append nothing: Prism does not bill a rejected request.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TEMPLATE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface CostEntry {
  readonly at: string;
  readonly route: string;
  readonly purpose: string;
  readonly usd: number;
  readonly estimated: boolean;
  readonly units?: Record<string, number>;
}

export interface CostLedger {
  readonly entries: readonly CostEntry[];
}

export interface CostSummary {
  readonly count: number;
  readonly totalUsd: number;
  readonly actualUsd: number;
  readonly estimatedUsd: number;
  readonly byRoute: Readonly<Record<string, number>>;
  readonly byPurpose: Readonly<Record<string, number>>;
}

/** Actual cost of a completed call. */
export interface ActualCost {
  readonly usd: number;
  readonly units?: Record<string, number>;
  /** True when `usd` is itself an estimate (no usage returned). Default false. */
  readonly estimated?: boolean;
}

export interface CostCallSpec {
  readonly route: string;
  readonly purpose: string;
  readonly estimateUsd: number;
  readonly units?: Record<string, number>;
}

export interface CostRecorderOptions {
  /** Ledger file (default `dist/episodes/cost/ledger.json` under the template root). */
  readonly ledgerPath?: string;
  /** Episode budget cap in USD (`EpisodeDocument.episodeBudgetUsd`). Absent = no cap. */
  readonly budgetUsd?: number;
  readonly allowOverBudget?: boolean;
  readonly now?: () => Date;
}

export interface CostRecorder {
  readonly ledgerPath: string;
  readonly budgetUsd: number | undefined;
  /** Throws {@link BudgetExceededError} when `estimateUsd` would exceed the remaining budget. */
  guard(spec: CostCallSpec): void;
  /** Append one entry (timestamped now). */
  record(entry: Omit<CostEntry, "at">): CostEntry;
  /**
   * Guard → call → record. `actual` maps the call's result to its actual cost; returning
   * `null`/`undefined` records the estimate with `estimated: true`.
   */
  run<T>(spec: CostCallSpec, call: () => Promise<T>, actual?: (result: T) => ActualCost | null | undefined): Promise<T>;
  /** Budget minus everything already in the ledger; `null` when no budget is set. */
  remainingUsd(): number | null;
  summary(): CostSummary;
}

export class BudgetExceededError extends Error {
  readonly route: string;
  readonly purpose: string;
  readonly estimateUsd: number;
  readonly remainingUsd: number;
  readonly budgetUsd: number;
  constructor(spec: CostCallSpec, budgetUsd: number, remainingUsd: number) {
    super(
      `BUDGET_EXCEEDED: ${spec.route} "${spec.purpose}" is estimated at $${spec.estimateUsd.toFixed(4)} but only ` +
        `$${Math.max(0, remainingUsd).toFixed(4)} of episodeBudgetUsd $${budgetUsd.toFixed(2)} remains. ` +
        "Raise episodeBudgetUsd in the document, or pass --allow-over-budget to proceed."
    );
    this.name = "BudgetExceededError";
    this.route = spec.route;
    this.purpose = spec.purpose;
    this.estimateUsd = spec.estimateUsd;
    this.remainingUsd = remainingUsd;
    this.budgetUsd = budgetUsd;
  }
}

/** Default ledger path for a template root. */
export function defaultLedgerPath(templateRoot: string = TEMPLATE_ROOT): string {
  return resolve(templateRoot, "dist", "episodes", "cost", "ledger.json");
}

export function roundUsd(usd: number): number {
  if (!Number.isFinite(usd) || usd < 0) return 0;
  return Math.round(usd * 1_000_000) / 1_000_000;
}

/** Signed rounding for balances (remaining budget may go negative after `--allow-over-budget`). */
export function roundSignedUsd(usd: number): number {
  if (!Number.isFinite(usd)) return 0;
  return Math.round(usd * 1_000_000) / 1_000_000;
}

function isCostEntry(e: unknown): e is CostEntry {
  if (!e || typeof e !== "object") return false;
  const r = e as Record<string, unknown>;
  return (
    typeof r.at === "string" &&
    typeof r.route === "string" &&
    typeof r.purpose === "string" &&
    typeof r.usd === "number" &&
    Number.isFinite(r.usd) &&
    typeof r.estimated === "boolean"
  );
}

/** Read the ledger (missing file = empty). Throws on a corrupt file rather than overwriting it. */
export function readLedger(ledgerPath: string = defaultLedgerPath()): CostLedger {
  if (!existsSync(ledgerPath)) return { entries: [] };
  const parsed = JSON.parse(readFileSync(ledgerPath, "utf8")) as { entries?: unknown };
  if (!parsed || !Array.isArray(parsed.entries)) throw new Error(`cost ledger ${ledgerPath} has no entries array`);
  const bad = parsed.entries.findIndex((e) => !isCostEntry(e));
  if (bad >= 0) throw new Error(`cost ledger ${ledgerPath} entry ${bad} is malformed`);
  return { entries: parsed.entries as CostEntry[] };
}

/** Append one entry (append-only; atomic temp-file + rename). */
export function appendCostEntry(entry: CostEntry, ledgerPath: string = defaultLedgerPath()): CostLedger {
  if (!isCostEntry(entry)) throw new Error("appendCostEntry: malformed entry");
  const current = readLedger(ledgerPath);
  const clean: CostEntry = {
    at: entry.at,
    route: entry.route,
    purpose: entry.purpose,
    usd: roundUsd(entry.usd),
    estimated: entry.estimated,
    ...(entry.units && Object.keys(entry.units).length > 0 ? { units: { ...entry.units } } : {})
  };
  const next: CostLedger = { entries: [...current.entries, clean] };
  mkdirSync(dirname(ledgerPath), { recursive: true });
  const tmp = `${ledgerPath}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(tmp, ledgerPath);
  return next;
}

export function summarizeLedger(ledger: CostLedger): CostSummary {
  const byRoute: Record<string, number> = {};
  const byPurpose: Record<string, number> = {};
  let total = 0;
  let actual = 0;
  let estimated = 0;
  for (const e of ledger.entries) {
    total += e.usd;
    if (e.estimated) estimated += e.usd;
    else actual += e.usd;
    byRoute[e.route] = roundUsd((byRoute[e.route] ?? 0) + e.usd);
    const purposeKey = e.purpose.split(" ")[0] ?? e.purpose;
    byPurpose[purposeKey] = roundUsd((byPurpose[purposeKey] ?? 0) + e.usd);
  }
  return {
    count: ledger.entries.length,
    totalUsd: roundUsd(total),
    actualUsd: roundUsd(actual),
    estimatedUsd: roundUsd(estimated),
    byRoute,
    byPurpose
  };
}

/** Pure budget check: throws when `estimateUsd` exceeds `budgetUsd − spent`. */
export function checkBudget(params: {
  readonly spec: CostCallSpec;
  readonly budgetUsd: number | undefined;
  readonly spentUsd: number;
  readonly allowOverBudget?: boolean;
}): void {
  const { spec, budgetUsd, spentUsd } = params;
  if (budgetUsd === undefined || !Number.isFinite(budgetUsd) || params.allowOverBudget) return;
  const remaining = budgetUsd - spentUsd;
  if (spec.estimateUsd > remaining + 1e-9) throw new BudgetExceededError(spec, budgetUsd, remaining);
}

export function createCostRecorder(opts: CostRecorderOptions = {}): CostRecorder {
  const ledgerPath = resolve(opts.ledgerPath ?? defaultLedgerPath());
  const now = opts.now ?? (() => new Date());
  const budgetUsd = typeof opts.budgetUsd === "number" && Number.isFinite(opts.budgetUsd) && opts.budgetUsd >= 0 ? opts.budgetUsd : undefined;
  const spent = (): number => summarizeLedger(readLedger(ledgerPath)).totalUsd;
  const recorder: CostRecorder = {
    ledgerPath,
    budgetUsd,
    guard(spec) {
      checkBudget({ spec, budgetUsd, spentUsd: budgetUsd === undefined ? 0 : spent(), allowOverBudget: opts.allowOverBudget });
    },
    record(entry) {
      const full: CostEntry = { at: now().toISOString(), ...entry };
      appendCostEntry(full, ledgerPath);
      return full;
    },
    async run(spec, call, actual) {
      recorder.guard(spec);
      const result = await call();
      const act = actual ? actual(result) : null;
      if (act && Number.isFinite(act.usd)) {
        const units = { ...(spec.units ?? {}), ...(act.units ?? {}) };
        recorder.record({ route: spec.route, purpose: spec.purpose, usd: act.usd, estimated: Boolean(act.estimated), ...(Object.keys(units).length ? { units } : {}) });
      } else {
        recorder.record({ route: spec.route, purpose: spec.purpose, usd: spec.estimateUsd, estimated: true, ...(spec.units ? { units: spec.units } : {}) });
      }
      return result;
    },
    remainingUsd() {
      return budgetUsd === undefined ? null : roundSignedUsd(budgetUsd - spent());
    },
    summary() {
      return summarizeLedger(readLedger(ledgerPath));
    }
  };
  return recorder;
}

// ---------------------------------------------------------------------------
// Pricing table + estimators (USD). Rates are list prices used for estimates and for turning
// exact billed units (tokens, characters, seconds) into an actual figure when Prism returns no
// cost header. Unknown chat models fall back to the most expensive tier so budgets stay safe.
// ---------------------------------------------------------------------------

export interface ChatModelPrice {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
}

export const PRISM_CHAT_PRICING: Readonly<Record<string, ChatModelPrice>> = {
  "claude-sonnet-5.5": { inputPerMTok: 3, outputPerMTok: 15 },
  "acct/claude-sonnet-5.5": { inputPerMTok: 3, outputPerMTok: 15 },
  "claude-opus-5.5": { inputPerMTok: 15, outputPerMTok: 75 },
  "acct/claude-opus-5.5": { inputPerMTok: 15, outputPerMTok: 75 },
  "claude-haiku-4.5": { inputPerMTok: 1, outputPerMTok: 5 }
};
const FALLBACK_CHAT_PRICE: ChatModelPrice = { inputPerMTok: 15, outputPerMTok: 75 };

/** Approximate tokens for one ≤ 768 px JPEG frame sent to a vision model. */
export const TOKENS_PER_REVIEW_FRAME = 450;
/** Approximate tokens per second of 16 kHz mono audio sent to an audio-capable model. */
export const TOKENS_PER_AUDIO_SEC = 32;

export function chatModelPrice(model: string): ChatModelPrice {
  return PRISM_CHAT_PRICING[model] ?? PRISM_CHAT_PRICING[model.replace(/^[a-z]+\//, "")] ?? FALLBACK_CHAT_PRICE;
}

export function chatTokensUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = chatModelPrice(model);
  return roundUsd((Math.max(0, inputTokens) * p.inputPerMTok + Math.max(0, outputTokens) * p.outputPerMTok) / 1e6);
}

/** Chat estimate from prompt characters (chars/4 tokens) plus an expected output budget. */
export function estimateChatUsd(params: { readonly model: string; readonly inputChars: number; readonly outputTokens: number; readonly extraInputTokens?: number }): number {
  const inputTokens = Math.ceil(Math.max(0, params.inputChars) / 4) + Math.max(0, params.extraInputTokens ?? 0);
  return chatTokensUsd(params.model, inputTokens, params.outputTokens);
}

/** Parse a Prism cost header (`x-prism-cost-usd`) when present. */
export function prismCostHeaderUsd(headers: { get(name: string): string | null } | undefined | null): number | null {
  const raw = headers?.get("x-prism-cost-usd") ?? null;
  if (raw === null) return null;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

/**
 * Actual cost of an OpenAI-compatible chat response: a Prism cost header wins, then
 * `usage.cost`/`usage.total_cost`, then tokens × the pricing table. `null` without usage.
 */
export function prismChatActual(
  payload: { readonly usage?: Record<string, unknown> } | null | undefined,
  model: string,
  headers?: { get(name: string): string | null } | null
): ActualCost | null {
  const usage = payload?.usage;
  const inputTokens = Number(usage?.prompt_tokens ?? usage?.input_tokens);
  const outputTokens = Number(usage?.completion_tokens ?? usage?.output_tokens);
  const units: Record<string, number> = {};
  if (Number.isFinite(inputTokens)) units.inputTokens = inputTokens;
  if (Number.isFinite(outputTokens)) units.outputTokens = outputTokens;
  const header = prismCostHeaderUsd(headers);
  if (header !== null) return { usd: header, units };
  const direct = Number(usage?.cost ?? usage?.total_cost);
  if (Number.isFinite(direct) && direct >= 0) return { usd: direct, units };
  if (Number.isFinite(inputTokens) && Number.isFinite(outputTokens)) return { usd: chatTokensUsd(model, inputTokens, outputTokens), units };
  return null;
}
