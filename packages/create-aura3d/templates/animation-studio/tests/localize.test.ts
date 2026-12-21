import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { EpisodeDocument } from "../src/episode-document";
import { emptyDocument } from "../src/empty-document";
import {
  captionCharLimit,
  collectTranslatableText,
  localeDocumentPath,
  localeTypography,
  maskGlossary,
  runLocalize,
  unmaskGlossary,
  type Translator
} from "../scripts/localize";

const doc: EpisodeDocument = {
  ...emptyDocument,
  id: "ep",
  dialogue: {
    language: "en",
    lines: [
      { lineId: "l1", speakerId: "narrator", text: "Widget is 40% faster and ships 3.5 GB less, see https://acme.dev or ping @acme.", startTime: 0, endTime: 3, words: [{ word: "Widget", startTime: 0, endTime: 0.4 }] },
      { lineId: "l2", speakerId: "narrator", text: "The trip is 120 km at 90 km/h.", startTime: 3, endTime: 6 }
    ]
  },
  editorial: {
    composition: "EpisodeCut",
    fps: 30,
    aspectRatios: ["16:9"],
    typography: { display: "editorial-serif", body: "editorial-serif", typeBudgetPerBeat: 2 },
    overlays: [
      { id: "t", startSec: 0, endSec: 2, kind: "window-terminal", headline: "Install", data: { type: "lines", lines: ["cargo install widget"], prompt: "$" } },
      { id: "c", startSec: 2, endSec: 4, kind: "compare-split", headline: "Before and after", data: { type: "compare", left: { label: "Slow" }, right: { label: "Fast" } } }
    ],
    thumbnail: { title: "Why Widget wins" }
  },
  sourcePayload: { kind: "github", name: "Widget", tagline: "x", features: [], fetchedAt: "t" }
};

/** Mock translator: uppercases words outside placeholders and tags with the language. */
const mockTranslate: Translator = async (texts, lang) => texts.map((t) => `[${lang}] ${t.replace(/(⟦\d+⟧)|([a-z]+)/g, (m, ph) => (ph ? ph : m.toUpperCase()))}`);

const tmp: string[] = [];
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("localize glossary", () => {
  it("masks numbers, units, URLs, handles and glossary terms, and restores them", () => {
    const text = doc.dialogue!.lines[0]!.text;
    const m = maskGlossary(text, ["Widget"]);
    expect(m.tokens).toEqual(["Widget", "40%", "3.5 GB", "https://acme.dev", "@acme."]);
    expect(m.masked).not.toMatch(/\d{2}|acme|Widget/);
    const un = unmaskGlossary(m.masked, m.tokens);
    expect(un.ok).toBe(true);
    expect(un.text).toBe(text);
    expect(maskGlossary("120 km at 90 km/h").tokens).toEqual(["120 km", "90 km/h"]);
  });

  it("reports dropped placeholders", () => {
    const m = maskGlossary("costs $40", []);
    const un = unmaskGlossary("cuesta", m.tokens);
    expect(un.ok).toBe(false);
    expect(un.missing).toEqual([0]);
    expect(unmaskGlossary("cuesta [[0]]", m.tokens).text).toBe("cuesta $40");
  });

  it("rejects placeholders the translator invented or repeated", () => {
    const m = maskGlossary("only 5 left", []);
    const invented = unmaskGlossary("nur ⟦0⟧ übrig ⟦1⟧", m.tokens);
    expect(invented.ok).toBe(false);
    expect(invented.unexpected).toEqual(["⟦1⟧"]);
    const repeated = unmaskGlossary("nur ⟦0⟧ übrig, ⟦0⟧!", m.tokens);
    expect(repeated.ok).toBe(false);
    expect(repeated.missing).toEqual([]);
    expect(unmaskGlossary("nur ⟦0⟧ übrig", m.tokens).ok).toBe(true);
  });

  it("scales caption limits for CJK and flags RTL", () => {
    expect(captionCharLimit("en")).toBe(42);
    expect(captionCharLimit("ja")).toBe(23);
    expect(captionCharLimit("zh-Hans")).toBe(23);
    expect(localeTypography("ar").rtl).toBe(true);
    expect(localeTypography("he").captionAlign).toBe("end");
    const ja = localeTypography("ja", doc.editorial!.typography);
    expect(ja.cjk).toBe(true);
    expect(ja.fontStack).toMatch(/PingFang SC/);
    expect(ja.typography?.display).toBe("display-grotesk");
    expect(localeTypography("es", doc.editorial!.typography).typography?.display).toBe("editorial-serif");
  });

  it("never collects terminal commands for translation", () => {
    const keys = collectTranslatableText(doc).map((s) => s.text);
    expect(keys).not.toContain("cargo install widget");
    expect(keys).toContain("Slow");
  });
});

describe("runLocalize", () => {
  it("writes locale documents with protected numbers/units and locale set", async () => {
    const out = mkdtempSync(join(tmpdir(), "localize-"));
    tmp.push(out);
    const res = await runLocalize({ langs: ["es", "ja", "ar"], voiceMap: { es: "voice-es" }, doc, translate: mockTranslate, outDir: out });
    expect(res.locales).toHaveLength(3);
    expect(localeDocumentPath("es", out)).toBe(join(out, "es.document.json"));
    for (const lang of ["es", "ja", "ar"]) expect(existsSync(join(out, `${lang}.document.json`))).toBe(true);
    const es = JSON.parse(readFileSync(join(out, "es.document.json"), "utf8")) as EpisodeDocument;
    expect(es.locale).toBe("es");
    expect(es.dialogue!.language).toBe("es");
    const line = es.dialogue!.lines[0]!;
    expect(line.text.startsWith("[es]")).toBe(true);
    for (const kept of ["40%", "3.5 GB", "https://acme.dev", "@acme", "Widget"]) expect(line.text).toContain(kept);
    expect(line.words).toBeUndefined();
    expect(es.dialogue!.lines[1]!.text).toContain("90 km/h");
    expect(es.editorial!.overlays[0]!.data).toEqual(doc.editorial!.overlays[0]!.data);
    expect(es.editorial!.thumbnail!.title).toContain("Widget");
    const ja = JSON.parse(readFileSync(join(out, "ja.document.json"), "utf8")) as EpisodeDocument;
    expect(ja.editorial!.typography!.display).toBe("display-grotesk");
    const arSidecar = JSON.parse(readFileSync(join(out, "ar.locale.json"), "utf8"));
    expect(arSidecar.rtl).toBe(true);
    expect(res.locales[0]!.nextSteps[0]).toMatch(/audio-sync --voice voice-es/);
    expect(res.locales[1]!.warnings.join(" ")).toMatch(/no voice/);
  });

  it("dry-run estimates chars/cost without calling the translator or writing files", async () => {
    const out = mkdtempSync(join(tmpdir(), "localize-dry-"));
    tmp.push(out);
    let called = false;
    const res = await runLocalize({ langs: ["es", "pt-BR"], dryRun: true, doc, outDir: out, translate: async (t) => ((called = true), [...t]) });
    expect(called).toBe(false);
    expect(res.dryRun).toBe(true);
    expect(res.totalChars).toBeGreaterThan(0);
    expect(res.estimatedUsd).toBeGreaterThan(0);
    expect(existsSync(join(out, "es.document.json"))).toBe(false);
  });

  it("keeps source text when the translator drops a placeholder; rejects bad tags", async () => {
    const out = mkdtempSync(join(tmpdir(), "localize-drop-"));
    tmp.push(out);
    const lossy: Translator = async (texts) => texts.map((t) => t.replace(/⟦\d+⟧/g, ""));
    const res = await runLocalize({ langs: ["fr"], doc, translate: lossy, outDir: out });
    const fr = JSON.parse(readFileSync(join(out, "fr.document.json"), "utf8")) as EpisodeDocument;
    expect(fr.dialogue!.lines[0]!.text).toBe(doc.dialogue!.lines[0]!.text);
    expect(res.locales[0]!.warnings.some((w) => w.includes("dropped protected token"))).toBe(true);
    await expect(runLocalize({ langs: ["not a tag"], doc, translate: mockTranslate, outDir: out })).rejects.toThrow(/BCP-47/);
  });
});
