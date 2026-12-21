import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  atempoArgs,
  atempoFilter,
  createPrismShortener,
  directFit,
  fitLineToSlot,
  FIT_MARGIN_SEC,
  scaleWordTimes,
  type Shortener
} from "../src/audio/fit-to-slot";
import { maskGlossary, runLocalize, unmaskGlossary, type Translator } from "../scripts/localize";
import { runAudioPrism } from "../scripts/audio-prism";
import { createCostRecorder, readLedger } from "../src/cost-ledger";
import { emptyDocument } from "../src/empty-document";
import type { EpisodeDocument } from "../src/episode-document";

const glossary = { mask: (t: string) => maskGlossary(t, ["Aura3D"]), unmask: unmaskGlossary };
const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "aura3d-fit-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** Mock TTS: 0.1 s per character. */
const measureByChars = async (text: string): Promise<number> => [...text].length * 0.1;

describe("fit-to-slot ladder", () => {
  it("leaves a fitting take alone", async () => {
    const r = await fitLineToSlot({ lineId: "l1", text: "hi", slotSec: 2, takeSec: 1.9 }, { measure: measureByChars });
    expect(r).toMatchObject({ action: "fits", atempo: 1, shortenAttempts: 0, finalSec: 1.9 });
  });

  it("≤ 5 % over → atempo only (no shortening)", async () => {
    let shortened = false;
    const r = await fitLineToSlot(
      { lineId: "l1", text: "x", slotSec: 2, takeSec: 2.1 },
      { measure: measureByChars, shorten: async () => ((shortened = true), "y"), glossary }
    );
    expect(r.action).toBe("atempo");
    expect(r.atempo).toBe(1.05);
    expect(r.finalSec).toBe(2);
    expect(shortened).toBe(false);
    expect(directFit(2.1001, 2).action).toBe("over");
  });

  it("> 5 % over → Prism shorten keeps glossary tokens verbatim", async () => {
    const text = "Aura3D renders 120 fps scenes in the browser with no plugins at all.";
    const seen: string[] = [];
    const shorten: Shortener = async (req) => {
      seen.push(req.masked);
      expect(req.maxChars).toBeLessThan([...text].length);
      return "⟦0⟧ renders ⟦1⟧ in browsers.";
    };
    const slot = 3.5;
    const r = await fitLineToSlot({ lineId: "l1", text, slotSec: slot, takeSec: await measureByChars(text) }, { measure: measureByChars, shorten, glossary });
    expect(seen[0]).toContain("⟦0⟧");
    expect(seen[0]).not.toContain("Aura3D");
    expect(r.text).toBe("Aura3D renders 120 fps in browsers.");
    expect(r.action === "shortened" || r.action === "shortened+atempo" || r.action === "speed").toBe(true);
    expect(r.finalSec).toBeLessThanOrEqual(slot);
    expect(r.shortenAttempts).toBe(1);
    expect(r.takes).toHaveLength(2);
  });

  it("rejects a shortening that drops a protected token and tries again (≤ 2 attempts)", async () => {
    const text = "We cut latency by 40% across 12 regions last quarter, a big win.";
    let calls = 0;
    const shorten: Shortener = async () => {
      calls += 1;
      return calls === 1 ? "We cut latency a lot." : "Latency fell ⟦0⟧ in ⟦1⟧.";
    };
    const r = await fitLineToSlot({ lineId: "l2", text, slotSec: 2.6, takeSec: await measureByChars(text) }, { measure: measureByChars, shorten, glossary: { mask: (t) => maskGlossary(t), unmask: unmaskGlossary } });
    expect(calls).toBe(2);
    expect(r.notes[0]).toMatch(/altered protected token/);
    expect(r.text).toBe("Latency fell 40% in 12.");
    expect(r.finalSec).toBeLessThanOrEqual(2.6);
  });

  it("then speeds up ≤ 1.15× keeping the 0.05 s margin", async () => {
    // Shortener cannot shorten: falls through to speed.
    const r = await fitLineToSlot(
      { lineId: "l3", text: "abc", slotSec: 2, takeSec: 2.2 },
      { measure: measureByChars, shorten: async (req) => req.masked, glossary }
    );
    expect(r.action).toBe("speed");
    expect(r.atempo).toBeCloseTo(2.2 / (2 - FIT_MARGIN_SEC), 4);
    expect(r.finalSec).toBeCloseTo(2 - FIT_MARGIN_SEC, 3);
    expect(r.shortenAttempts).toBe(2);
  });

  it("else flags RL014 (info) and keeps the shortest take at 1.0×", async () => {
    const r = await fitLineToSlot({ lineId: "l4", text: "abc", slotSec: 2, takeSec: 3 }, { measure: measureByChars });
    expect(r.action).toBe("flagged");
    expect(r.atempo).toBe(1);
    expect(r.advisory).toMatchObject({ code: "RL014", severity: "info", lineId: "l4" });
    expect(r.advisory!.message).toMatch(/repace/);
    expect(r.notes.join(" ")).toMatch(/no shortener/);
  });

  it("survives a failing shortener", async () => {
    const r = await fitLineToSlot(
      { lineId: "l5", text: "abc", slotSec: 2, takeSec: 2.2 },
      { measure: measureByChars, shorten: async () => Promise.reject(new Error("HTTP 503")), glossary }
    );
    expect(r.action).toBe("speed");
    expect(r.notes.filter((n) => /HTTP 503/.test(n))).toHaveLength(2);
  });
});

describe("atempo helpers", () => {
  it("builds filters, ffmpeg args and scales word times", () => {
    expect(atempoFilter(1.1)).toBe("atempo=1.100000");
    expect(atempoFilter(3)).toBe("atempo=2.0,atempo=1.500000");
    expect(() => atempoFilter(0)).toThrow();
    expect(atempoArgs("in.mp3", "out.mp3", 1.05)).toEqual(expect.arrayContaining(["-i", "in.mp3", "-filter:a", "atempo=1.050000", "out.mp3"]));
    expect(scaleWordTimes([{ word: "a", startTime: 10, endTime: 11.1 }], 10, 1.1)).toEqual([{ word: "a", startTime: 10, endTime: 11 }]);
  });
});

describe("Prism shortener", () => {
  it("calls /v1/chat/completions, records the actual cost, never sends the key elsewhere", async () => {
    const ledgerPath = join(tmp(), "ledger.json");
    const recorder = createCostRecorder({ ledgerPath });
    let body: { model: string; messages: { content: string }[] } | undefined;
    const fetchImpl = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
      expect(url).toBe("https://prism.test/v1/chat/completions");
      expect(init.headers.Authorization).toBe("Bearer k");
      body = JSON.parse(init.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"text":"short ⟦0⟧"}' } }], usage: { prompt_tokens: 100, completion_tokens: 10 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const s = createPrismShortener({ apiKey: "k", baseUrl: "https://prism.test/", fetchImpl, recorder, model: "claude-sonnet-5.5" });
    expect(await s({ lineId: "l1", masked: "long line ⟦0⟧", maxChars: 20, lang: "es", attempt: 1 })).toBe("short ⟦0⟧");
    expect(body!.messages[1]!.content).toContain("long line ⟦0⟧");
    const e = readLedger(ledgerPath).entries;
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ route: "prism/chat", estimated: false, usd: 0.00045 });
    expect(e[0]!.purpose).toMatch(/fit-to-slot shorten l1 \(es, attempt 1\)/);
  });
});

describe("localize fit-to-slot per locale", () => {
  it("shortens over-long translations into the source slot and records the plan", async () => {
    const doc: EpisodeDocument = {
      ...emptyDocument,
      id: "ep",
      dialogue: {
        language: "en",
        lines: [
          { lineId: "l1", speakerId: "narrator", text: "Aura3D is fast.", startTime: 0, endTime: 1.6 },
          { lineId: "l2", speakerId: "narrator", text: "It ships 3 kits.", startTime: 2, endTime: 4 }
        ]
      }
    };
    const translate: Translator = async (texts) => texts.map((t, i) => (i === 0 ? `${t} y mucho más rápido que cualquier otra cosa en el mundo entero hoy` : t));
    const shorten: Shortener = async (req) => req.masked.split(" ").slice(0, 3).join(" ");
    const out = join(tmp(), "loc");
    const res = await runLocalize({ langs: ["es"], doc, translate, shorten, outDir: out, glossary: ["Aura3D"], costRecorder: createCostRecorder({ ledgerPath: join(tmp(), "l.json") }) });
    const fit = res.locales[0]!.fit;
    expect(fit.map((f) => f.lineId)).toEqual(["l1", "l2"]);
    expect(fit[0]!.action).not.toBe("fits");
    expect(fit[0]!.shortenAttempts).toBeGreaterThanOrEqual(1);
    const es = JSON.parse(readFileSync(join(out, "es.document.json"), "utf8")) as EpisodeDocument;
    expect(es.dialogue!.lines[0]!.text.startsWith("Aura3D")).toBe(true);
    expect(es.dialogue!.lines[0]!.text.length).toBeLessThan(40);
    const sidecar = JSON.parse(readFileSync(join(out, "es.locale.json"), "utf8")) as { fitSlots: { lineId: string }[] };
    expect(sidecar.fitSlots).toHaveLength(2);
    const off = await runLocalize({ langs: ["es"], doc, translate, outDir: join(tmp(), "loc2"), fitSlots: false, costRecorder: createCostRecorder({ ledgerPath: join(tmp(), "l2.json") }) });
    expect(off.locales[0]!.fit).toEqual([]);
  });
});

describe("audio-sync --fit-slots (dry-run, offline)", () => {
  it("fits planned takes into the document windows and records the plan in the beat sheet", async () => {
    const root = tmp();
    const docPath = join(root, "doc.json");
    const longText = "This line is deliberately far too long for the small window it has been given in the timeline here.";
    writeFileSync(
      docPath,
      JSON.stringify({
        ...emptyDocument,
        id: "ep",
        duration: 20,
        dialogue: {
          language: "en",
          lines: [
            { lineId: "l1", speakerId: "narrator", text: "Hello there.", startTime: 0, endTime: 2 },
            { lineId: "l2", speakerId: "narrator", text: longText, startTime: 3, endTime: 5 }
          ]
        }
      })
    );
    const res = await runAudioPrism({ documentPath: docPath, outDir: join(root, "audio"), dryRun: true, fitSlots: true, templateRoot: root });
    const fit = res.beatSheet.fitSlots!;
    expect(fit.map((f) => f.lineId)).toEqual(["l1", "l2"]);
    expect(fit[0]!.action).toBe("fits");
    expect(fit[1]!.action).toBe("flagged");
    expect(fit[1]!.advisory?.code).toBe("RL014");
    expect(res.beatSheet.lines[1]!.startSec).toBeGreaterThanOrEqual(3);
  });
});
