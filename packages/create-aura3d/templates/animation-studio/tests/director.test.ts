import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EXPLAINER_KIND_DATA_TYPES,
  EXPLAINER_OVERLAY_KINDS,
  validateEpisodeDocumentShape,
  type EditorialOverlayCard,
  type EpisodeDocument,
  type ExplainerOverlayKind,
  type ShotSpec
} from "../src/episode-document";
import { emptyDocument } from "../src/empty-document";
import { classifyBeat, extractNumbers, extractOverlayData, findPlaces } from "../src/director/concepts";
import { chooseHookFormula, HOOK_FORMULA_IDS, HOOK_FORMULAS } from "../src/director/hooks";
import { applyStylePack, loadStylePacks, type StylePack } from "../src/style-pack";
import {
  buildStoryboard,
  normalizeRouteToTile,
  parseLlmAnnotations,
  toMonumentText,
  runStoryboard,
  segmentBeats,
  splitSentences,
  storyboardBeatTexts
} from "../scripts/storyboard";
import { runPacingLint, wrapCaption } from "../scripts/pacing-lint";
import { validateExplainer3DBeats } from "../src/explainer3d/validate";

const FIXTURE = readFileSync(join(__dirname, "fixtures", "explainer-vancouver.txt"), "utf8");
const packs = loadStylePacks();
const pack = (id: string): StylePack => packs.find((p) => p.id === id)!;

describe("classifyBeat", () => {
  it.each([
    ["Rents rose 40% since 2015.", "trend"],
    ["A coffee here costs $7.", "market"],
    ["Trains are faster than planes on short trips.", "compare"],
    ["Most of the world's chips are made in Taiwan.", "geo"],
    ["The planet is made of a crust, a mantle and a core.", "layers"],
    ["Run npx create-aura3d to install it.", "software"],
    ["The odds of winning are tiny.", "probability"],
    ["The ship is ten times bigger than a jet.", "scale"],
    ["Cheap land leads to sprawl.", "cause-effect"],
    ["In 1886 the railway arrived.", "timeline"],
    ['She said "we will build up, not out".', "quote"],
    ["This is where the story gets strange.", "statement"]
  ])("%s → %s", (text, kind) => {
    expect(classifyBeat(text)).toBe(kind);
  });

  it("finds places without false positives and keeps city over country", () => {
    expect(findPlaces("Flights from Mexico City to Tokyo").map((p) => p.name)).toEqual(["Mexico City", "Tokyo"]);
    expect(findPlaces("let us go to the store")).toEqual([]);
    expect(findPlaces("the US and UK").map((p) => p.id)).toEqual(["united-states", "united-kingdom"]);
  });

  it("extracts currency, multipliers, percents and years", () => {
    const n = extractNumbers("$1.2 million homes, 40,000 people, 25% more, 3x taller, in 1990");
    expect(n.map((x) => [x.value, x.prefix ?? "", x.suffix ?? "", x.isYear])).toEqual([
      [1_200_000, "$", "", false],
      [40_000, "", "", false],
      [25, "", "%", false],
      [3, "", "×", false],
      [1990, "", "", true]
    ]);
  });

  it("builds payloads that satisfy EXPLAINER_KIND_DATA_TYPES", () => {
    const text = "Shipping from Shanghai to Rotterdam via Singapore grew 25% to 40% while costs leads to higher prices.";
    for (const kind of EXPLAINER_OVERLAY_KINDS) {
      const data = extractOverlayData(kind, text);
      if (data) expect(EXPLAINER_KIND_DATA_TYPES[kind as ExplainerOverlayKind], kind).toContain(data.type);
    }
    expect(extractOverlayData("map-route", "From London to Paris to Berlin")).toMatchObject({ type: "geo", routes: [{ from: "london", to: "paris" }, { from: "paris", to: "berlin" }] });
  });
});

describe("hook formulas", () => {
  it("has the six formulas, each with a moving camera", () => {
    expect([...HOOK_FORMULA_IDS].sort()).toEqual(["chokepoint-zoom", "divergence-gap", "meta-interrupt", "myth-redaction", "price-paradox", "scale-shock"]);
    for (const id of HOOK_FORMULA_IDS) expect(HOOK_FORMULAS[id].overlays.length).toBeGreaterThan(0);
  });

  it("maps first-beat concepts to formulas", () => {
    expect(chooseHookFormula("Wages grew 3% but rents grew 40%.").id).toBe("divergence-gap");
    expect(chooseHookFormula("A tiny flat costs $900,000.").id).toBe("price-paradox");
    expect(chooseHookFormula("The ship is ten times bigger than a jet.").id).toBe("scale-shock");
    expect(chooseHookFormula("Everything passes through Panama and Egypt.").id).toBe("chokepoint-zoom");
    expect(chooseHookFormula("Everyone thinks bees are dying out. That is wrong.").id).toBe("myth-redaction");
    expect(chooseHookFormula("Look at this.").id).toBe("meta-interrupt");
  });
});

describe("segmentation", () => {
  it("splits sentences without breaking abbreviations, decimals or initials", () => {
    const s = splitSentences("Dr. Smith paid $3.5 million in the U.S. last year. J. R. Tolkien wrote it! Did it work? Yes.");
    expect(s).toEqual(["Dr. Smith paid $3.5 million in the U.S. last year.", "J. R. Tolkien wrote it!", "Did it work?", "Yes."]);
  });

  it("ignores markdown headings", () => {
    expect(splitSentences("# Title\nOne line here.")).toEqual(["One line here."]);
  });

  it("merges short sentences and splits long ones into the band", () => {
    const beats = segmentBeats(["Short.", "Also short.", "Another one here.", "And the last bit of it."], [1.8, 3.5]);
    expect(beats.length).toBeLessThan(4);
    const long = segmentBeats([`${"word ".repeat(40).trim()}.`], [1.8, 3.5]);
    expect(long.length).toBeGreaterThan(1);
  });
});

describe("storyboard 3D beats", () => {
  it("normalizes terrain routes to 0..1 tile coordinates, north up", () => {
    const r = normalizeRouteToTile([{ lon: -123.1, lat: 49.3 }, { lon: 114.2, lat: 22.3 }]);
    for (const [u, v] of r) {
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThanOrEqual(1);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(r[0]![1]).toBeLessThan(r[1]![1]); // the northern place sits higher (smaller v)
    expect(normalizeRouteToTile([{ lon: 10, lat: 10 }, { lon: 10, lat: 10 }])).toEqual([[0.5, 0.5], [0.5, 0.5]]);
  });

  it("maps monument text onto the extruded glyph set", () => {
    expect(toMonumentText("10×")).toBe("10X");
    expect(toMonumentText("100,000")).toBe("100000");
    expect(toMonumentText("42%")).toBe("42 PCT");
    expect(toMonumentText("$2.5M")).toBe("USD 2.5M");
    expect(toMonumentText("café ☕")).toBe("CAF");
    expect(toMonumentText("★")).toBe("");
  });

  for (const id of ["editorial-relief-map", "flat-vector-cosmos", "data-skyline", "war-room-campaign", "kinetic-type-poster", "city-scale-compare", "chain-reaction", "orbital-network", "flight-radar-replay", "silicon-descent"]) {
    it(`emits 3D beats the stage host accepts (${id})`, () => {
      const p = pack(id);
      const r = buildStoryboard(applyStylePack(emptyDocument, p), FIXTURE, { pack: p, format: "long-form" });
      expect(validateExplainer3DBeats(r.doc.explainer3d ?? [])).toEqual([]);
    });
  }
});

describe("storyboard", () => {
  for (const format of ["short", "long-form"] as const) {
    it(`builds a valid ${format} document in the cadence band from the fixture`, () => {
      const p = pack("editorial-relief-map");
      const doc = applyStylePack(emptyDocument, p);
      const r = buildStoryboard(doc, FIXTURE, { pack: p, format });
      const [min, max] = format === "short" ? p.camera.shotLengthSec.short : p.camera.shotLengthSec.longForm;
      expect(validateEpisodeDocumentShape(r.doc)).toEqual({ ok: true, errors: [] });
      expect(r.doc.shots[0]!.startTime).toBe(0);
      expect(r.doc.shots.at(-1)!.endTime).toBeCloseTo(r.doc.duration, 6);
      for (const s of r.doc.shots) {
        expect(s.endTime - s.startTime).toBeGreaterThanOrEqual(min - 1e-6);
        expect(s.endTime - s.startTime).toBeLessThanOrEqual(max + 1e-6);
      }
      expect(r.beats[0]!.role).toBe("hook");
      expect(r.beats[0]!.hookFormula).toBe("chokepoint-zoom");
      expect(r.doc.editorial!.overlays.at(-1)!.kind).toBe("end-card");
      expect(r.doc.editorial!.overlays.at(-1)!.headline).toBe("Why Vancouver builds up");
      expect(r.doc.editorial!.overlays.some((o) => o.kind === "map-pin" && o.data?.type === "geo")).toBe(true);
      for (const o of r.doc.editorial!.overlays) {
        if (o.data && (EXPLAINER_OVERLAY_KINDS as readonly string[]).includes(o.kind)) {
          expect(EXPLAINER_KIND_DATA_TYPES[o.kind as ExplainerOverlayKind]).toContain(o.data.type);
        }
      }
      expect(r.doc.dialogue!.lines.map((l) => l.text).join(" ").replace(/\s+/g, " ")).toBe(storyboardBeatTexts(FIXTURE, format, p).join(" "));
      if (format === "short") expect(r.doc.shots.every((s) => s.cameraPortrait)).toBe(true);
      expect(runPacingLint(r.doc, p)).toEqual([]);
    });
  }

  it("labels counter overlays with the figure the counter lands on, and thumbnail hooks stay evidence-backed", async () => {
    const { deriveHooks, checkHookEvidence } = await import("../scripts/thumbnail-lab");
    const r = buildStoryboard(emptyDocument, FIXTURE, { format: "long-form" });
    const counters = (r.doc.editorial?.overlays ?? []).filter((o) => o.kind === "counter" && o.data?.type === "counter");
    expect(counters.length).toBeGreaterThan(0);
    for (const c of counters) {
      const d = c.data as { to: number; prefix?: string; suffix?: string; decimals?: number };
      const landed = `${d.prefix ?? ""}${d.to.toLocaleString("en-US", { maximumFractionDigits: d.decimals ?? 0 })}${d.suffix ?? ""}`;
      expect(c.metricValue).toBe(landed);
      expect(c.headline).toBe(landed);
    }
    for (const h of deriveHooks(r.doc)) expect(checkHookEvidence(h, r.doc).status, h).not.toBe("unsupported-claim");
  });

  it("is deterministic and keeps the cast untouched", () => {
    const a = buildStoryboard(emptyDocument, FIXTURE, { format: "long-form" });
    const b = buildStoryboard(emptyDocument, FIXTURE, { format: "long-form" });
    expect(a.doc).toEqual(b.doc);
    expect(a.doc.assets).toEqual(emptyDocument.assets);
  });

  it("places spaced storyboard sound events and falls back from --llm without a key", async () => {
    const prev = process.env.PRISM_API_KEY;
    delete process.env.PRISM_API_KEY;
    try {
      const r = await runStoryboard({ scriptText: FIXTURE, doc: emptyDocument, style: "data-skyline", format: "short", llm: true, packs });
      expect(r.saved).toBe(false);
      expect(r.llm).toMatchObject({ requested: true, used: false });
      expect(r.llm.fallbackReason).toMatch(/PRISM_API_KEY/);
      const ev = r.doc.soundEvents!;
      expect(ev.length).toBeGreaterThan(0);
      // foley-auto events keep source "auto" (so `foley auto --replace` can swap them); fallback ones are "storyboard".
      expect(ev.every((e) => (e.source === "storyboard" || e.source === "auto") && e.t >= 0 && e.t <= r.doc.duration)).toBe(true);
      for (let i = 1; i < ev.length; i += 1) expect(ev[i]!.t - ev[i - 1]!.t).toBeGreaterThanOrEqual(0.25 - 1e-9);
      expect(validateEpisodeDocumentShape(r.doc).ok).toBe(true);
    } finally {
      if (prev !== undefined) process.env.PRISM_API_KEY = prev;
    }
  });

  it("uses Prism annotations when the (mocked) call succeeds", async () => {
    const texts = storyboardBeatTexts(FIXTURE, "long-form");
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { model: string; messages: unknown[] };
      expect(body.messages.length).toBe(2);
      const beats = texts.map((text) => ({ text, concept: "statement", visual: "sketch-circle" }));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ beats }) } }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const r = await runStoryboard({ scriptText: FIXTURE, doc: emptyDocument, format: "long-form", llm: true, foley: false, prism: { apiKey: "test", fetchImpl } });
    expect(r.llm.used).toBe(true);
    expect(r.beats.every((b) => b.classifiedBy === "llm")).toBe(true);
    // The model's pick is used, but never three times running.
    const kinds = r.beats.map((b) => b.overlayKind);
    expect(kinds.slice(0, 2)).toEqual(["sketch-circle", "sketch-circle"]);
    expect(kinds.some((k, i) => i >= 2 && k === kinds[i - 1] && k === kinds[i - 2])).toBe(false);
  });

  it("rejects malformed LLM output", () => {
    expect(() => parseLlmAnnotations('{"beats":[]}', ["a"])).toThrow(/expected 1/);
    expect(() => parseLlmAnnotations('{"beats":[{"text":"a","concept":"nope"}]}', ["a"])).toThrow(/invalid concept/);
    expect(parseLlmAnnotations('```json\n{"beats":[{"text":"a","concept":"trend","visual":"line-chart","data":{"type":"geo","points":[]}}]}\n```', ["a"])).toEqual([{ concept: "trend", visual: "line-chart" }]);
  });
});

// ---------------------------------------------------------------------------
// Pacing lint: each rule fires on a crafted document.
// ---------------------------------------------------------------------------
const moving = { from: [0, 1, 6] as const, to: [0, 1, 4] as const };
function shot(id: string, start: number, end: number, extra: Partial<ShotSpec> = {}): ShotSpec {
  return { shotId: id, presetId: "medium", startTime: start, endTime: end, cameraSubject: [0, 1, 0], cameraRail: moving, ...extra };
}
function ov(id: string, kind: EditorialOverlayCard["kind"], start: number, end: number, extra: Partial<EditorialOverlayCard> = {}): EditorialOverlayCard {
  return { id, kind, startSec: start, endSec: end, headline: id, ...extra };
}
/** A clean 16:9 long-form doc: 3 × 5 s shots, staggered overlays, an end card. */
function cleanDoc(): EpisodeDocument {
  return {
    ...emptyDocument,
    duration: 15,
    shots: [shot("s1", 0, 5), shot("s2", 5, 10), shot("s3", 10, 15)],
    blocking: [],
    youtube: { format: "long-form", title: "t", description: "d", tags: [] },
    editorial: {
      composition: "DocMaster16x9",
      fps: 30,
      aspectRatios: ["16:9"],
      overlays: [ov("o1", "map-pin", 0.2, 4), ov("o2", "line-chart", 5.3, 9), ov("o3", "end-card", 10.3, 15)]
    },
    dialogue: { language: "en", lines: [{ lineId: "l1", speakerId: "n", text: "Short caption.", startTime: 0.1, endTime: 2 }] }
  };
}
const codes = (doc: EpisodeDocument, p?: StylePack): string[] => [...new Set(runPacingLint(doc, p).map((a) => a.code))];

describe("pacing lint", () => {
  it("is clean on the crafted baseline", () => {
    expect(runPacingLint(cleanDoc())).toEqual([]);
  });

  it("RL001 static title-card hook", () => {
    const d = cleanDoc();
    expect(codes({ ...d, shots: [shot("s1", 0, 5, { cameraRail: undefined }), ...d.shots.slice(1)], editorial: { ...d.editorial!, overlays: [ov("t", "title", 0.2, 4), ...d.editorial!.overlays.slice(1)] } })).toContain("RL001");
  });

  it("RL002 nothing moves in the first 0.5 s", () => {
    const d = cleanDoc();
    expect(codes({ ...d, shots: [shot("s1", 0, 5, { cameraRail: undefined }), ...d.shots.slice(1)], editorial: { ...d.editorial!, overlays: [ov("o1", "map-pin", 1, 4), ...d.editorial!.overlays.slice(1)] } })).toContain("RL002");
  });

  it("RL003 type budget", () => {
    const d = cleanDoc();
    expect(codes({ ...d, editorial: { ...d.editorial!, overlays: [...d.editorial!.overlays, ov("x1", "callout", 1, 3), ov("x2", "callout", 1.5, 3)] } })).toContain("RL003");
  });

  it("RL004 progressive build", () => {
    const d = cleanDoc();
    const burst = [1, 2, 3, 4].map((i) => ov(`b${i}`, "highlighter", 6, 7, { headline: "" }));
    expect(codes({ ...d, editorial: { ...d.editorial!, overlays: [...d.editorial!.overlays, ...burst] } })).toContain("RL004");
  });

  it("RL005 earned hold after a punch", () => {
    const d = cleanDoc();
    const o = [ov("o1", "stamp", 0.2, 1), ov("o1b", "map-pin", 1, 4), ...d.editorial!.overlays.slice(1)];
    expect(codes({ ...d, editorial: { ...d.editorial!, overlays: o } })).toContain("RL005");
  });

  it("RL006 cadence band (pack-aware)", () => {
    const d = cleanDoc();
    expect(codes({ ...d, shots: [shot("s1", 0, 2), shot("s2", 2, 10), shot("s3", 10, 15)] })).toContain("RL006");
    // Same doc as a Short: 5 s shots exceed the 1.8–3.5 s band.
    expect(codes({ ...d, youtube: { ...d.youtube!, format: "short" } })).toContain("RL006");
  });

  it("RL007 overlay-kind variety", () => {
    const d = cleanDoc();
    const o = [ov("a", "map-pin", 0.2, 4), ov("b", "map-pin", 5.3, 9), ov("c", "map-pin", 10.3, 12), ov("e", "end-card", 13.3, 15)];
    expect(codes({ ...d, editorial: { ...d.editorial!, overlays: o } })).toContain("RL007");
  });

  it("RL008 dark-UI monoculture when the pack avoids dark UI", () => {
    const p = pack("editorial-relief-map");
    const d = cleanDoc();
    const o = [ov("a", "callout", 0.2, 2), ov("b", "metric", 5.3, 7), ov("c", "callout", 8, 9), ov("e", "end-card", 10.3, 15)];
    const dark: EpisodeDocument = { ...d, editorial: { ...d.editorial!, overlays: o, palette: { ink: "#FFFFFF", paper: "#101010", accent: "#FF0000" } } };
    expect(codes(dark, p)).toContain("RL008");
    expect(codes(dark, pack("noir-dossier"))).not.toContain("RL008");
  });

  it("RL009 SFX spacing and density", () => {
    const d = cleanDoc();
    expect(codes({ ...d, soundEvents: [{ id: "a", t: 1, sfx: "pop", source: "manual" }, { id: "b", t: 1.1, sfx: "pop", source: "manual" }] })).toContain("RL009");
    const dense = Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, t: i * 0.5, sfx: "click" as const, source: "manual" as const }));
    expect(runPacingLint({ ...d, soundEvents: dense }).some((a) => a.code === "RL009" && /per 0\.6 s/.test(a.message))).toBe(true);
  });

  it("RL010 payoff", () => {
    const d = cleanDoc();
    expect(codes({ ...d, editorial: { ...d.editorial!, overlays: d.editorial!.overlays.slice(0, 2) } })).toContain("RL010");
    const cta = [...d.editorial!.overlays.slice(0, 2), ov("c", "callout", 13.5, 15, { headline: "Subscribe for part two" })];
    expect(codes({ ...d, editorial: { ...d.editorial!, overlays: cta } })).not.toContain("RL010");
  });

  it("RL011 caption length per aspect", () => {
    const d = cleanDoc();
    const withText = (text: string) => codes({ ...d, dialogue: { language: "en", lines: [{ lineId: "l", speakerId: "n", text, startTime: 0.1, endTime: 4 }] } });
    // A long sentence is fine (captions page by word); a row that cannot wrap is not.
    expect(withText("This caption line is deliberately written to be far too long to fit in two rows at forty-two characters each.")).not.toContain("RL011");
    expect(withText("x".repeat(43))).toContain("RL011");
    const vertical = { ...d, editorial: { ...d.editorial!, aspectRatios: ["9:16"] as const }, dialogue: { language: "en", lines: [{ lineId: "l", speakerId: "n", text: "y".repeat(29), startTime: 0.1, endTime: 4 }] } };
    expect(codes(vertical as EpisodeDocument)).toContain("RL011");
    expect(wrapCaption("a b c", 3)).toEqual(["a b", "c"]);
  });

  it("RL012 portrait reframe with an active 3D beat", () => {
    const d = cleanDoc();
    const doc: EpisodeDocument = {
      ...d,
      editorial: { ...d.editorial!, aspectRatios: ["16:9", "9:16"] },
      explainer3d: [{ id: "g", kind: "monument-type", startSec: 1, endSec: 4, params: { kind: "monument-type", text: "UP", depth: 0.4 } }]
    };
    expect(codes(doc)).toContain("RL012");
    const fixed = { ...doc, shots: [shot("s1", 0, 5, { cameraPortrait: { presetId: "medium" } }), ...d.shots.slice(1)] };
    expect(codes(fixed)).not.toContain("RL012");
  });
});

describe("storyboard set compatibility", () => {
  it("never places free-standing 3D geometry on a history-diorama tabletop", async () => {
    const { SET_INCOMPATIBLE_3D } = await import("../scripts/storyboard");
    for (const id of ["editorial-relief-map", "war-room-campaign", "tungsten-docu-essay"]) {
      const p = pack(id);
      const r = buildStoryboard(applyStylePack(emptyDocument, p), FIXTURE, { pack: p, format: "long-form" });
      const blocked = SET_INCOMPATIBLE_3D["history-diorama"] ?? [];
      for (const b of r.doc.explainer3d ?? []) expect(blocked).not.toContain(b.kind);
    }
  });
});

describe("storyboard content quality", () => {
  it("keeps numbers and their units on one caption row", () => {
    const rows = wrapCaption("North America, with a typical house costing $1.2 million today.", 44);
    expect(rows.some((r) => r.includes("$1.2 million"))).toBe(true);
    expect(rows.every((r) => !r.endsWith("$1.2"))).toBe(true);
  });

  it("only builds label leaders and monuments from places and figures", () => {
    const p = pack("editorial-relief-map");
    const r = buildStoryboard(applyStylePack(emptyDocument, p), FIXTURE, { pack: p, format: "long-form" });
    for (const b of r.doc.explainer3d ?? []) {
      if (b.params.kind === "label-leaders") {
        expect(b.params.anchors.length).toBeGreaterThanOrEqual(2);
        for (const a of b.params.anchors) expect(a.text).toMatch(/[0-9]|^[A-Z]/);
      }
      if (b.params.kind === "monument-type") expect(b.params.text).toMatch(/[0-9]/);
    }
  });
});

describe("storyboard text budget across 2D and 3D", () => {
  it("never pairs label-leaders callouts with a mid-frame chart/map card", async () => {
    const { LABEL_LEADER_COMPATIBLE_OVERLAYS } = await import("../scripts/storyboard");
    for (const id of ["editorial-relief-map", "flat-vector-cosmos", "orbital-network", "data-skyline"]) {
      const p = pack(id);
      for (const format of ["short", "long-form"] as const) {
        const r = buildStoryboard(applyStylePack(emptyDocument, p), FIXTURE, { pack: p, format });
        for (const b of (r.doc.explainer3d ?? []).filter((x) => x.kind === "label-leaders")) {
          const cards = (r.doc.editorial?.overlays ?? []).filter((o) => o.startSec < b.endSec && o.endSec > b.startSec);
          for (const c of cards) expect(LABEL_LEADER_COMPATIBLE_OVERLAYS.has(c.kind)).toBe(true);
        }
      }
    }
  });
});
