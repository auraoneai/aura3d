import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendCostEntry,
  BudgetExceededError,
  checkBudget,
  chatTokensUsd,
  createCostRecorder,
  defaultLedgerPath,
  estimateChatUsd,
  prismChatActual,
  readLedger,
  summarizeLedger
} from "../src/cost-ledger";
import { buildCostReport, formatCostReport } from "../scripts/cost-cli";
import { estimateMusicUsd, estimateTtsLineUsd, estimateAudioPrismCost } from "../scripts/audio-prism";
import { emptyDocument } from "../src/empty-document";
import { runLocalize, type Translator } from "../scripts/localize";
import type { EpisodeDocument } from "../src/episode-document";

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "aura3d-cost-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const fixedNow = () => new Date("2026-12-21T10:00:00.000Z");

describe("cost ledger file", () => {
  it("writes exactly { entries: [{at, route, purpose, usd, estimated, units?}] } and appends", () => {
    const p = join(tmp(), "cost", "ledger.json");
    expect(readLedger(p)).toEqual({ entries: [] });
    appendCostEntry({ at: "2026-12-21T00:00:00.000Z", route: "prism/chat", purpose: "a", usd: 0.0012345678, estimated: true }, p);
    appendCostEntry({ at: "2026-12-21T00:00:01.000Z", route: "prism/voice/elevenlabs", purpose: "tts l1", usd: 0.01, estimated: false, units: { characters: 50 } }, p);
    const raw = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
    expect(Object.keys(raw)).toEqual(["entries"]);
    const entries = raw.entries as Record<string, unknown>[];
    expect(entries).toHaveLength(2);
    expect(Object.keys(entries[0]!).sort()).toEqual(["at", "estimated", "purpose", "route", "usd"]);
    expect(entries[0]!.usd).toBe(0.001235);
    expect(entries[1]).toEqual({ at: "2026-12-21T00:00:01.000Z", route: "prism/voice/elevenlabs", purpose: "tts l1", usd: 0.01, estimated: false, units: { characters: 50 } });
  });

  it("refuses to overwrite a corrupt ledger", () => {
    const p = join(tmp(), "ledger.json");
    writeFileSync(p, JSON.stringify({ entries: [{ at: 1 }] }));
    expect(() => readLedger(p)).toThrow(/malformed/);
    expect(() => appendCostEntry({ at: "x", route: "r", purpose: "p", usd: 1, estimated: true }, p)).toThrow(/malformed/);
  });

  it("summarizes totals by route and purpose", () => {
    const s = summarizeLedger({
      entries: [
        { at: "a", route: "prism/chat", purpose: "storyboard llm", usd: 0.1, estimated: false },
        { at: "b", route: "prism/chat", purpose: "localize translate es", usd: 0.05, estimated: true },
        { at: "c", route: "prism/review", purpose: "review cold abc", usd: 1.2, estimated: false }
      ]
    });
    expect(s).toMatchObject({ count: 3, totalUsd: 1.35, actualUsd: 1.3, estimatedUsd: 0.05 });
    expect(s.byRoute).toEqual({ "prism/chat": 0.15, "prism/review": 1.2 });
    expect(s.byPurpose).toEqual({ storyboard: 0.1, localize: 0.05, review: 1.2 });
  });

  it("default path is dist/episodes/cost/ledger.json", () => {
    expect(defaultLedgerPath("/x")).toBe("/x/dist/episodes/cost/ledger.json");
  });
});

describe("cost recorder", () => {
  it("records the actual after a call, or the estimate flagged estimated", async () => {
    const p = join(tmp(), "ledger.json");
    const rec = createCostRecorder({ ledgerPath: p, now: fixedNow });
    const v = await rec.run({ route: "prism/chat", purpose: "x", estimateUsd: 0.02, units: { inputChars: 10 } }, async () => 42, () => ({ usd: 0.015, units: { outputTokens: 5 } }));
    expect(v).toBe(42);
    await rec.run({ route: "prism/chat", purpose: "y", estimateUsd: 0.03 }, async () => "ok");
    expect(readLedger(p).entries).toEqual([
      { at: "2026-12-21T10:00:00.000Z", route: "prism/chat", purpose: "x", usd: 0.015, estimated: false, units: { inputChars: 10, outputTokens: 5 } },
      { at: "2026-12-21T10:00:00.000Z", route: "prism/chat", purpose: "y", usd: 0.03, estimated: true }
    ]);
  });

  it("records nothing when the call throws", async () => {
    const p = join(tmp(), "ledger.json");
    const rec = createCostRecorder({ ledgerPath: p });
    await expect(rec.run({ route: "r", purpose: "p", estimateUsd: 1 }, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(existsSync(p)).toBe(false);
  });

  it("blocks a call whose estimate exceeds the remaining budget, unless allowOverBudget", async () => {
    const p = join(tmp(), "ledger.json");
    appendCostEntry({ at: "a", route: "prism/chat", purpose: "earlier", usd: 0.9, estimated: false }, p);
    const rec = createCostRecorder({ ledgerPath: p, budgetUsd: 1 });
    expect(rec.remainingUsd()).toBe(0.1);
    let called = false;
    const err = await rec.run({ route: "prism/review", purpose: "review", estimateUsd: 0.5 }, async () => ((called = true), 1)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BudgetExceededError);
    expect(String((err as Error).message)).toMatch(/BUDGET_EXCEEDED.*episodeBudgetUsd \$1\.00.*--allow-over-budget/);
    expect(called).toBe(false);
    await rec.run({ route: "prism/chat", purpose: "small", estimateUsd: 0.05 }, async () => 1);
    const over = createCostRecorder({ ledgerPath: p, budgetUsd: 1, allowOverBudget: true });
    await over.run({ route: "prism/review", purpose: "review", estimateUsd: 0.5 }, async () => 1);
    expect(readLedger(p).entries).toHaveLength(3);
    expect(over.remainingUsd()).toBeLessThan(0);
  });

  it("checkBudget is a no-op without a budget", () => {
    expect(() => checkBudget({ spec: { route: "r", purpose: "p", estimateUsd: 1e6 }, budgetUsd: undefined, spentUsd: 0 })).not.toThrow();
    expect(() => checkBudget({ spec: { route: "r", purpose: "p", estimateUsd: 2 }, budgetUsd: 1, spentUsd: 0 })).toThrow(BudgetExceededError);
  });
});

describe("estimators", () => {
  it("prices chat tokens per model, unknown models at the top tier", () => {
    expect(chatTokensUsd("claude-sonnet-5.5", 1_000_000, 0)).toBe(3);
    expect(chatTokensUsd("acct/claude-opus-5.5", 0, 1_000_000)).toBe(75);
    expect(chatTokensUsd("mystery-model", 1_000_000, 0)).toBe(15);
    expect(estimateChatUsd({ model: "claude-sonnet-5.5", inputChars: 4000, outputTokens: 1000 })).toBe(0.018);
  });

  it("reads actual cost from a Prism header, usage.cost, or usage tokens", () => {
    const h = new Headers({ "x-prism-cost-usd": "0.0421" });
    expect(prismChatActual({ usage: { prompt_tokens: 10, completion_tokens: 2 } }, "claude-sonnet-5.5", h)).toEqual({ usd: 0.0421, units: { inputTokens: 10, outputTokens: 2 } });
    expect(prismChatActual({ usage: { cost: 0.5 } }, "claude-sonnet-5.5")?.usd).toBe(0.5);
    expect(prismChatActual({ usage: { prompt_tokens: 1_000_000, completion_tokens: 0 } }, "claude-sonnet-5.5")?.usd).toBe(3);
    expect(prismChatActual({}, "claude-sonnet-5.5")).toBeNull();
  });

  it("per-call audio estimates add up to the episode estimate", () => {
    expect(estimateTtsLineUsd(1000, "elevenlabs")).toBe(0.2);
    expect(estimateTtsLineUsd(1000, "cartesia")).toBe(0.045);
    expect(estimateMusicUsd(60)).toBe(0.15);
    expect(estimateMusicUsd(1)).toBe(0.025);
    expect(estimateTtsLineUsd(600, "elevenlabs") + estimateTtsLineUsd(400, "elevenlabs") + estimateMusicUsd(120)).toBeCloseTo(
      estimateAudioPrismCost({ totalCharacters: 1000, provider: "elevenlabs", musicDurationSec: 120, musicFromPrompt: true }),
      6
    );
  });
});

describe("scene cost report", () => {
  it("reports totals and remaining budget", () => {
    const p = join(tmp(), "ledger.json");
    appendCostEntry({ at: "a", route: "prism/chat", purpose: "storyboard llm", usd: 0.25, estimated: false }, p);
    const r = buildCostReport(p, 1);
    expect(r).toMatchObject({ schema: "aura3d.cost-report/1.0", budgetUsd: 1, remainingUsd: 0.75 });
    expect(r.summary.totalUsd).toBe(0.25);
    expect(formatCostReport(r)).toMatch(/total \$0\.2500[\s\S]*remaining \$0\.7500[\s\S]*prism\/chat/);
    expect(buildCostReport(join(tmp(), "none.json"), null).summary.count).toBe(0);
  });
});

describe("localize adoption", () => {
  it("records every translation batch through the injected recorder", async () => {
    const ledgerPath = join(tmp(), "ledger.json");
    const recorder = createCostRecorder({ ledgerPath, budgetUsd: 5, now: fixedNow });
    const doc: EpisodeDocument = {
      ...emptyDocument,
      id: "ep",
      dialogue: { language: "en", lines: [{ lineId: "l1", speakerId: "narrator", text: "Short line.", startTime: 0, endTime: 3 }] }
    };
    const translate: Translator = async (texts, lang) => {
      await recorder.run({ route: "prism/chat", purpose: `localize translate ${lang}`, estimateUsd: 0.001 }, async () => texts.map((t) => `${t} ¡`));
      return texts.map((t) => `${t} ¡`);
    };
    const res = await runLocalize({ langs: ["es"], doc, translate, outDir: join(tmp(), "loc"), costRecorder: recorder });
    expect(res.locales[0]!.fit[0]!.action).toBe("fits");
    expect(readLedger(ledgerPath).entries.map((e) => e.purpose)).toEqual(["localize translate es"]);
  });
});
