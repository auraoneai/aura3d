import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { EditorialOverlayCard, EpisodeDocument, SlopWaiver } from "../src/episode-document";
import { pilotBlackHoleShortDocument } from "../src/examples/pilot-black-hole-short";
import {
  extractNormalizedNumbers,
  numberSupported,
  runSlopLint,
  SLOP_RULES,
  validateSlopWaivers,
  type SlopLogEntryLike,
  type SlopReport
} from "../src/qc/slop-lint";
import type { ReadcheckBox, ReadcheckReport } from "../src/readcheck/core";
import { evaluateSlopLintGate } from "../scripts/qc-broadcast";
import { runSlopLintFiles } from "../scripts/slop-lint";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const base = (): EpisodeDocument => clone(pilotBlackHoleShortDocument);

function withEditorial(doc: EpisodeDocument, patch: Partial<NonNullable<EpisodeDocument["editorial"]>>): EpisodeDocument {
  return { ...doc, editorial: { ...doc.editorial!, ...patch } };
}

function withOverlays(doc: EpisodeDocument, overlays: EditorialOverlayCard[]): EpisodeDocument {
  return withEditorial(doc, { overlays });
}

const rules = (r: SlopReport, rule: string) => r.findings.filter((f) => f.rule === rule);
const lint = (doc: EpisodeDocument, extra: Partial<Parameters<typeof runSlopLint>[0]> = {}) => runSlopLint({ doc, ...extra });

function box(text: string, role: string, x0: number, y0: number, x1: number, y1: number, extra: Partial<ReadcheckBox> = {}): ReadcheckBox {
  return { text, role, source: "overlay", x0, y0, x1, y1, alpha: 1, ...extra };
}

function readcheckWithFrames(aspect: "16:9" | "9:16", frames: { t: number; boxes: ReadcheckBox[] }[], issues: ReadcheckReport["aspects"]["16:9"] extends infer A ? (A extends { issues: infer I } ? I : never) : never = []): ReadcheckReport {
  return {
    schema: "aura3d.readcheck/1.0",
    mode: "exact",
    passed: true,
    samplesPerAspect: frames.length,
    aspects: { [aspect]: { passed: true, issues, boxCount: frames.reduce((a, f) => a + f.boxes.length, 0), frames } as never }
  };
}

describe("slop lint — baseline", () => {
  it("the black-hole pilot is clean", () => {
    const r = lint(base());
    expect(r.schema).toBe("aura3d.slop-lint/1.0");
    expect(r.findings).toEqual([]);
    expect(r.passed).toBe(true);
    expect(r.houseStyle).toBe(false);
  });

  it("every rule has a tier", () => {
    for (const tier of Object.values(SLOP_RULES)) expect(["floor", "reflex", "finish"]).toContain(tier);
  });
});

const makeDocForCounter = (text: string) => (to: number) => ({
  id: "c", duration: 4, shots: [], blocking: [], set: {}, assets: { characters: [] },
  dialogue: { language: "en", lines: [{ lineId: "l", speakerId: "n", text, startTime: 0, endTime: 4 }] },
  editorial: { composition: "ShortsVertical", fps: 30, aspectRatios: ["9:16"], overlays: [{ id: "o", kind: "counter", startSec: 0, endSec: 3, headline: `${to} million years`, metricValue: `${to} million years`, data: { type: "counter", from: 0, to, suffix: " million years", decimals: 1 } }] }
});

describe("floor: invented statistics", () => {
  it("normalizes separators, %, $ and k/m suffixes", () => {
    const corpus = extractNormalizedNumbers("Rent rose 12% to $1200 while 3.4 million people moved and 15k left.", { words: true });
    const ok = (s: string) => extractNormalizedNumbers(s).every((n) => numberSupported(n, corpus));
    expect(ok("$1,200")).toBe(true);
    expect(ok("1.2k")).toBe(true);
    expect(ok("12%")).toBe(true);
    expect(ok("3.4M")).toBe(true);
    expect(ok("3,400,000")).toBe(true);
    expect(ok("15,000")).toBe(true);
    expect(ok("$1,250")).toBe(false);
    expect(ok("47%")).toBe(false);
  });

  it("accepts a counter whose scale word is followed by a unit", () => {
    const base = makeDocForCounter("Light travels 2.5 million years to reach us.");
    const run = (to: number) => runSlopLint({ doc: base(to) } as never).findings.filter((f) => f.rule === "invented-statistic");
    expect(run(2.5)).toEqual([]);
    expect(run(3.5).length).toBeGreaterThan(0);
  });

  it("reads spelled-out narration numbers, including compounds and decimals", () => {
    const corpus = extractNormalizedNumbers(
      "A disc two hundred eighty-two thousand kilometers across, about nine thousand five hundred kilometers up, tilted twenty-three point four degrees.",
      { words: true }
    );
    const ok = (s: string) => extractNormalizedNumbers(s).every((n) => numberSupported(n, corpus));
    expect(ok("282,000 KM")).toBe(true);
    expect(ok("9,500 km")).toBe(true);
    expect(ok("23.4°")).toBe(true);
    expect(ok("280,000 KM")).toBe(false);
  });

  it("skips identifiers glued to letters and leading chapter numbers", () => {
    expect(extractNormalizedNumbers("H2O in 3D on an M3")).toEqual([]);
    expect(extractNormalizedNumbers("01 — A RINGED SKY", { skipOrdinalPrefix: true })).toEqual([]);
  });

  it("flags an overlay number that no line or source states", () => {
    const doc = withOverlays(base(), [
      { id: "ov-stat", startSec: 3, endSec: 6, kind: "metric", headline: "STARS SWALLOWED", metricValue: "4,700 PER YEAR" }
    ]);
    const r = lint(doc);
    const f = rules(r, "invented-statistic");
    expect(f).toHaveLength(1);
    expect(f[0]!.tier).toBe("floor");
    expect(f[0]!.overlayId).toBe("ov-stat");
    expect(r.passed).toBe(false);
  });

  it("accepts a number said in dialogue (different notation)", () => {
    const doc = base();
    const lines = [...doc.dialogue!.lines, { lineId: "x", speakerId: "n", text: "About 4700 stars a year cross the horizon.", startTime: 49.7, endTime: 49.9 }];
    const r = lint(withOverlays({ ...doc, dialogue: { ...doc.dialogue!, lines } }, [
      { id: "ov-stat", startSec: 3, endSec: 6, kind: "metric", headline: "STARS SWALLOWED", metricValue: "4.7k" }
    ]));
    expect(rules(r, "invented-statistic")).toEqual([]);
  });

  it("accepts numbers from sourcePayload and checks overlay data + thumbnail hooks", () => {
    const doc: EpisodeDocument = {
      ...withOverlays(base(), [
        { id: "ov-c", startSec: 3, endSec: 6, kind: "counter", headline: "Stars", data: { type: "counter", from: 0, to: 12400 } },
        { id: "ov-b", startSec: 9, endSec: 12, kind: "bar-chart", headline: "Downloads", data: { type: "series", labels: ["a", "b"], values: [12400, 999] } }
      ]),
      sourcePayload: { kind: "github", name: "repo", tagline: "fast", stars: 12400, features: [], fetchedAt: "2026-01-01T00:00:00Z" }
    };
    const withHooks = withEditorial(doc, { thumbnail: { title: "12.4K STARS", hooks: ["90% FASTER"] } });
    const f = rules(lint(withHooks), "invented-statistic");
    expect(f.map((x) => x.evidence?.value).sort()).toEqual([90, 999]);
  });

  it("treats date-stamp dates as labels", () => {
    const doc = withOverlays(base(), [{ id: "d", startSec: 1, endSec: 3, kind: "date-stamp", headline: "JUNE 6, 1944", subtext: "06:30 LOW TIDE" }]);
    expect(rules(lint(doc), "invented-statistic")).toEqual([]);
  });
});

describe("floor: cards, density, delegated checks", () => {
  it("pure #000000 / #FFFFFF paper on a full-frame card", () => {
    const pal = { ink: "#111111", paper: "#000000", accent: "#f59e0b" };
    expect(rules(lint(withEditorial(base(), { palette: pal })), "pure-black-white-card").length).toBeGreaterThan(0);
    expect(rules(lint(withEditorial(base(), { palette: { ...pal, paper: "#FFFFFF" } })), "pure-black-white-card").length).toBeGreaterThan(0);
    expect(rules(lint(withEditorial(base(), { palette: { ...pal, paper: "#0b0f17" } })), "pure-black-white-card")).toEqual([]);
  });

  it("words-per-frame from measured readcheck boxes (9:16 limit 28)", () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
    const dense = [0, 0.5, 1, 1.5].map((t) => ({ t, boxes: [box(words(20), "callout", 0, 0, 10, 10), box(words(12), "caption", 0, 20, 10, 30, { source: "caption" })] }));
    const r = lint(base(), { readcheck: readcheckWithFrames("9:16", dense) });
    const f = rules(r, "words-per-frame");
    expect(f).toHaveLength(1);
    expect(f[0]!.evidence).toMatchObject({ aspect: "9:16", words: 32, limit: 28, source: "readcheck" });
    // Under a second of density is fine.
    const brief = [{ t: 0, boxes: dense[0]!.boxes }, { t: 0.5, boxes: dense[0]!.boxes }, { t: 1, boxes: [] }];
    expect(rules(lint(base(), { readcheck: readcheckWithFrames("9:16", brief) }), "words-per-frame")).toEqual([]);
  });

  it("words-per-frame from the preflight estimate when no readcheck exists", () => {
    const long = Array.from({ length: 45 }, (_, i) => `word${i}`).join(" ");
    const doc = withOverlays(base(), [{ id: "wall", startSec: 2, endSec: 6, kind: "quote", headline: long }]);
    const f = rules(lint(doc), "words-per-frame");
    expect(f.length).toBeGreaterThan(0);
    expect(f[0]!.evidence?.source).toBe("preflight");
  });

  it("delegates tiny text to readcheck and flashes to the WCAG gate", () => {
    const rc = readcheckWithFrames("9:16", [], [{ code: "RC_TOO_SMALL", t: 2, aspect: "9:16", message: "text 20 px tall", boxes: [box("tiny", "callout", 0, 0, 5, 20)] }]);
    expect(rules(lint(base(), { readcheck: rc }), "text-too-small")).toHaveLength(1);
    expect(rules(lint(base(), { flashSafety: { passed: false, maxGeneralFlashesPerSec: 5 } }), "flash-safety")).toHaveLength(1);
    expect(rules(lint(base(), { flashSafety: { passed: true } }), "flash-safety")).toEqual([]);
  });
});

describe("reflex rules", () => {
  it("purple → blue gradient on a dark background", () => {
    const pal = { ink: "#f1f5f9", paper: "#0b0b1a", accent: "#7c3aed", accent2: "#0ea5e9" };
    const r = lint(withEditorial(base(), { palette: pal }));
    expect(rules(r, "purple-blue-gradient")).toHaveLength(1);
    expect(r.passed).toBe(false);
    expect(rules(lint(withEditorial(base(), { palette: { ...pal, paper: "#f5f1e8" } })), "purple-blue-gradient")).toEqual([]);
    expect(rules(lint(withEditorial(base(), { palette: { ...pal, accent2: "#f59e0b" } })), "purple-blue-gradient")).toEqual([]);
  });

  it("accent coverage over 8% of a shot", () => {
    const doc = withOverlays(base(), [{ id: "big", startSec: 0, endSec: 3, kind: "highlighter", headline: "Spin", box: { x: 0.1, y: 0.1, w: 0.6, h: 0.4 } }]);
    const f = rules(lint(doc), "accent-coverage");
    expect(f.length).toBeGreaterThan(0);
    const small = withOverlays(base(), [{ id: "sm", startSec: 0, endSec: 3, kind: "highlighter", headline: "Spin", box: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 } }]);
    expect(rules(lint(small), "accent-coverage")).toEqual([]);
  });

  it("single accented word in a headline", () => {
    const one = withOverlays(base(), [{ id: "h", startSec: 1, endSec: 3, kind: "callout", headline: "Space is *really* strange here" }]);
    expect(rules(lint(one), "single-accent-word")).toHaveLength(1);
    const caps = withOverlays(base(), [{ id: "h", startSec: 1, endSec: 3, kind: "callout", headline: "Space gets REALLY strange here" }]);
    expect(rules(lint(caps), "single-accent-word")).toHaveLength(1);
    const phrase = withOverlays(base(), [{ id: "h", startSec: 1, endSec: 3, kind: "callout", headline: "Space is *really strange* here" }]);
    expect(rules(lint(phrase), "single-accent-word")).toEqual([]);
    expect(rules(lint(base()), "single-accent-word")).toEqual([]);
  });

  it("tracked-caps eyebrow at 15 px or less", () => {
    const tiny = readcheckWithFrames("9:16", [{ t: 1, boxes: [box("BREAKING", "callout-eyebrow", 0, 0, 100, 14)] }]);
    expect(rules(lint(base(), { readcheck: tiny }), "tracked-caps-eyebrow")).toHaveLength(1);
    const ok = readcheckWithFrames("9:16", [{ t: 1, boxes: [box("BREAKING", "callout-eyebrow", 0, 0, 100, 30)] }]);
    expect(rules(lint(base(), { readcheck: ok }), "tracked-caps-eyebrow")).toEqual([]);
  });

  it("buzzwords and weak CTAs in overlay and thumbnail text", () => {
    const doc = withEditorial(
      withOverlays(base(), [
        { id: "b", startSec: 1, endSec: 3, kind: "callout", headline: "A game-changer for physics" },
        { id: "c", startSec: 46, endSec: 50, kind: "end-card", headline: "Next episode", subtext: "Learn more →" }
      ]),
      { thumbnail: { title: "Unlock the black hole" } }
    );
    const r = lint(doc);
    expect(rules(r, "buzzword").map((f) => f.evidence?.word).sort()).toEqual(["game changer", "unlock"]);
    expect(rules(r, "weak-cta")).toHaveLength(1);
    expect(rules(lint(base()), "buzzword")).toEqual([]);
  });

  it("three consecutive shots with the same overlay kind", () => {
    const doc = base();
    const ovs = doc.shots.slice(0, 3).map((s, i) => ({ id: `o${i}`, startSec: s.startTime, endSec: s.endTime, kind: "callout" as const, headline: `Point ${["A", "B", "C"][i]}` }));
    expect(rules(lint(withOverlays(doc, ovs)), "repeated-overlay-kind")).toHaveLength(1);
    const varied = ovs.map((o, i) => ({ ...o, kind: (["callout", "highlighter", "callout"] as const)[i]! }));
    expect(rules(lint(withOverlays(doc, varied)), "repeated-overlay-kind")).toEqual([]);
  });

  it("card fully inside another card for more than 1 s", () => {
    const outer = { id: "outer", startSec: 1, endSec: 5, kind: "callout" as const, headline: "Outer", box: { x: 0.1, y: 0.1, w: 0.6, h: 0.4 } };
    const inner = { id: "inner", startSec: 2, endSec: 4.5, kind: "highlighter" as const, headline: "Inner", box: { x: 0.2, y: 0.2, w: 0.2, h: 0.1 } };
    expect(rules(lint(withOverlays(base(), [outer, inner])), "card-in-card")).toHaveLength(1);
    expect(rules(lint(withOverlays(base(), [outer, { ...inner, startSec: 4.5, endSec: 6 }])), "card-in-card")).toEqual([]);
  });

  it("counting marks: 24+ identical repeated elements", () => {
    const values = Array.from({ length: 24 }, () => 1);
    const doc = withOverlays(base(), [{ id: "dots", startSec: 1, endSec: 4, kind: "bar-chart", headline: "Ticks", data: { type: "series", labels: values.map((_, i) => `${i}`), values } }]);
    const r = lint(doc);
    expect(rules(r, "counting-marks")).toHaveLength(1);
    const varied = withOverlays(base(), [{ id: "dots", startSec: 1, endSec: 4, kind: "bar-chart", headline: "Ticks", data: { type: "series", labels: ["a", "b"], values: [1, 1] } }]);
    expect(rules(lint(varied), "counting-marks")).toEqual([]);
  });

  it("hero + three cards end card", () => {
    const end = { id: "end", startSec: 46, endSec: 50, kind: "end-card" as const, headline: "Next up" };
    const cards = [0, 1, 2].map((i) => ({ id: `c${i}`, startSec: 46, endSec: 50, kind: "callout" as const, headline: `Card ${"XYZ"[i]}` }));
    expect(rules(lint(withOverlays(base(), [end, ...cards])), "hero-three-cards-end-card")).toHaveLength(1);
    expect(rules(lint(withOverlays(base(), [end])), "hero-three-cards-end-card")).toEqual([]);
  });
});

describe("finish rules", () => {
  const log = (preset: string, layout: string | null = null): SlopLogEntryLike[] =>
    ["e1", "e2", "e3", "e4", "e5"].map((id, i) => ({ episodeId: id, captionPreset: i < 3 ? preset : "bold-box", thumbnailLayout: layout }));

  it("caption preset used in 3 of the last 5 episodes", () => {
    const doc = withEditorial(base(), { captionPreset: "karaoke-pop" });
    const r = lint(doc, { log: log("karaoke-pop") });
    const f = rules(r, "caption-preset-repeat");
    expect(f).toHaveLength(1);
    expect(f[0]!.tier).toBe("finish");
    expect(r.passed).toBe(true);
    expect(rules(lint(doc, { log: log("typewriter") }), "caption-preset-repeat")).toEqual([]);
  });

  it("single caption colour across a long-form episode", () => {
    const doc = { ...withEditorial(base(), { captionPreset: "cinema-yellow" }), youtube: { ...base().youtube!, format: "long-form" as const } };
    expect(rules(lint(doc), "single-caption-colour")).toHaveLength(1);
    expect(rules(lint(withEditorial(doc, { captionPreset: "karaoke-pop" })), "single-caption-colour")).toEqual([]);
    expect(rules(lint(withEditorial(base(), { captionPreset: "cinema-yellow" })), "single-caption-colour")).toEqual([]);
  });

  it("thumbnail layout repeating the previous episode", () => {
    const doc = withEditorial(base(), { thumbnail: { title: "INSIDE A SPINNING BLACK HOLE", layouts: ["center-hook"] } });
    expect(rules(lint(doc, { log: log("x", "center-hook") }), "thumbnail-layout-repeat")).toHaveLength(1);
    expect(rules(lint(doc, { log: log("x", "split-contrast") }), "thumbnail-layout-repeat")).toEqual([]);
  });
});

describe("waivers + house style", () => {
  const reflexDoc = (): EpisodeDocument =>
    withEditorial(
      withOverlays(base(), [
        { id: "b", startSec: 1, endSec: 3, kind: "callout", headline: "A seamless descent" },
        { id: "c", startSec: 46, endSec: 50, kind: "end-card", headline: "Watch next", subtext: "click here" }
      ]),
      { palette: { ink: "#f1f5f9", paper: "#0b0b1a", accent: "#7c3aed", accent2: "#0ea5e9" } }
    );
  const w = (rule: string): SlopWaiver => ({ rule, reason: "brand language for this series", evidence: "brand guide v3 p.4" });

  it("a reflex finding passes only when waived with reason + evidence", () => {
    const doc = reflexDoc();
    expect(lint(doc).passed).toBe(false);
    const waived = withEditorial(doc, { slopWaivers: [w("buzzword"), w("weak-cta"), w("purple-blue-gradient")] });
    const r = lint(waived);
    expect(r.passed).toBe(true);
    expect(r.waived).toEqual(["buzzword", "purple-blue-gradient", "weak-cta"]);
    expect(r.findings.filter((f) => f.tier === "reflex").every((f) => f.waived)).toBe(true);
    expect(r.houseStyle).toBe(false);
  });

  it("waivers without evidence, for floor rules, or unknown rules are ignored", () => {
    const { valid, invalid } = validateSlopWaivers([
      { rule: "buzzword", reason: "ok reason", evidence: "" },
      { rule: "invented-statistic", reason: "trust me", evidence: "none" },
      { rule: "nope", reason: "x y z", evidence: "x y z" }
    ]);
    expect(valid).toEqual([]);
    expect(invalid).toHaveLength(3);
    const doc = withEditorial(withOverlays(base(), [{ id: "s", startSec: 3, endSec: 6, kind: "metric", headline: "X", metricValue: "777" }]), {
      slopWaivers: [{ rule: "invented-statistic", reason: "trust me", evidence: "none here" }]
    });
    const r = lint(doc);
    expect(r.passed).toBe(false);
    expect(r.invalidWaivers.length).toBe(1);
  });

  it("more than 3 waivers sets houseStyle", () => {
    const doc = withEditorial(reflexDoc(), { slopWaivers: [w("buzzword"), w("weak-cta"), w("purple-blue-gradient"), w("accent-coverage")] });
    expect(lint(doc).houseStyle).toBe(true);
  });
});

describe("QC gate 10 + CLI", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("evaluateSlopLintGate mirrors the report and skips without a document", () => {
    const pass = evaluateSlopLintGate(base());
    expect(pass.passed).toBe(true);
    const fail = evaluateSlopLintGate(withOverlays(base(), [{ id: "s", startSec: 3, endSec: 6, kind: "metric", headline: "X", metricValue: "777" }]));
    expect(fail.passed).toBe(false);
    expect(fail.floor).toBe(1);
    expect(fail.reason).toContain("floor:invented-statistic");
    expect(evaluateSlopLintGate(null, { allowPreview: true }).passed).toBe(true);
    expect(evaluateSlopLintGate(null).passed).toBe(false);
  });

  it("runSlopLintFiles reads document + readcheck and writes the report", () => {
    dir = mkdtempSync(join(tmpdir(), "aura3d-slop-"));
    const docPath = join(dir, "doc.json");
    const outPath = join(dir, "slop.json");
    writeFileSync(docPath, JSON.stringify(withOverlays(base(), [{ id: "s", startSec: 3, endSec: 6, kind: "metric", headline: "X", metricValue: "777" }])));
    const { report, reportPath } = runSlopLintFiles({ documentPath: docPath, readcheckPath: join(dir, "missing.json"), outPath, projectDir: dir });
    expect(report.passed).toBe(false);
    expect(reportPath).toBe(outPath);
    expect(JSON.parse(readFileSync(outPath, "utf8")).schema).toBe("aura3d.slop-lint/1.0");
  });
});
