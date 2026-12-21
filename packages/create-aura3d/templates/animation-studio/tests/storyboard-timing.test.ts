import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acceptHeadline, buildExplainer3DParams, buildStoryboard, parseLlmAnnotations, varyFraming } from "../scripts/storyboard";
import { applyBeatSheetToDocument, type EpisodeDocumentLike } from "../scripts/audio-prism";
import { extractOverlayData, headlineFor } from "../src/director/concepts";
import { foleyMapFor } from "../scripts/lib/foley-map";
import { sanitizeLlmData } from "../src/director/llm-data";
import { emptyDocument } from "../src/empty-document";
import type { EpisodeDocument } from "../src/episode-document";
import { hasStoryboardTiming } from "../src/storyboard-timing";
import { applyStylePack, loadStylePacks } from "../src/style-pack";
import { resolveTimeline } from "../src/timing";

const SCRIPT = readFileSync(join(__dirname, "fixtures", "explainer-vancouver.txt"), "utf8");
const board = (format: "short" | "long-form"): EpisodeDocument => buildStoryboard(emptyDocument, SCRIPT, { format }).doc;

/** Fake narration: every word 0.4 s, 0.35 s between lines. */
function narrate(doc: EpisodeDocument): EpisodeDocument {
  let t = 0;
  const lines = doc.dialogue!.lines.map((l) => {
    const startSec = t;
    const words = l.text.split(/\s+/).map((word) => {
      const w = { word, startTime: +t.toFixed(3), endTime: +(t + 0.38).toFixed(3) };
      t += 0.4;
      return w;
    });
    const endSec = +t.toFixed(3);
    t += 0.35;
    return { lineId: l.lineId, speakerId: l.speakerId, text: l.text, startSec, endSec, durationSec: endSec - startSec, audioFile: "x.mp3", words };
  });
  return applyBeatSheetToDocument(doc as unknown as EpisodeDocumentLike, { lines, totalDurationSec: t } as never, {}) as unknown as EpisodeDocument;
}

for (const format of ["short", "long-form"] as const) {
  describe(`storyboard to narration (${format})`, () => {
    const doc = board(format);
    const out = narrate(doc);

    it("voices whole sentences and loses no words", () => {
      expect(doc.dialogue!.lines.every((l) => /[.!?…]["”’')\]]*$/.test(l.text))).toBe(true);
      expect(hasStoryboardTiming(doc)).toBe(true);
      for (const l of doc.dialogue!.lines) expect(l.beats!.reduce((a, b) => a + b.words, 0)).toBe(l.text.split(/\s+/).length);
    });

    it("keeps every shot and cuts only between words", () => {
      expect(out.shots.map((s) => s.shotId)).toEqual(doc.shots.map((s) => s.shotId));
      const words = out.dialogue!.lines.flatMap((l) => l.words ?? []);
      for (const s of out.shots.slice(1)) expect(words.some((w) => s.startTime > w.startTime && s.startTime < w.endTime)).toBe(false);
      out.shots.slice(1).forEach((s, i) => expect(s.startTime).toBe(out.shots[i]!.endTime));
    });

    it("keeps each card inside its own shot, and the end card to the last frame", () => {
      const r = resolveTimeline(out);
      expect(r.errors).toEqual([]);
      r.doc.editorial!.overlays.forEach((o) => {
        const shot = r.doc.shots.find((x) => x.shotId === (o.start as { with: string }).with)!;
        expect(o.startSec).toBeGreaterThanOrEqual(shot.startTime);
        expect(o.endSec).toBeLessThanOrEqual(shot.endTime + 1e-6);
        expect(o.endSec - o.startSec).toBeGreaterThanOrEqual(0.8 - 1e-6);
      });
      const end = r.doc.editorial!.overlays.at(-1)!;
      expect(end.kind).toBe("end-card");
      expect(end.endSec).toBeCloseTo(r.doc.duration, 3);
      expect(end.subtext).toBeUndefined();
    });

    it("maps stay on the story's city", () => {
      for (const o of out.editorial!.overlays) if (o.data?.type === "geo") expect(o.data.points[0]!.label).toBe("Vancouver");
    });
  });
}

describe("cards match what is said", () => {
  const doc = board("long-form");
  const cards = doc.editorial!.overlays;
  it("shows one map, without reading North America as the United States", () => {
    const maps = cards.filter((o) => o.data?.type === "geo");
    expect(maps).toHaveLength(1);
    expect(maps[0]!.data).toMatchObject({ points: [{ label: "Vancouver" }] });
  });
  it("counts a dated series from its first figure", () => {
    const pack = loadStylePacks().find((p) => p.id === "editorial-relief-map")!;
    const relief = buildStoryboard(applyStylePack(emptyDocument, pack), SCRIPT, { pack, format: "long-form" }).doc;
    expect(relief.set.enhancement641?.dynamicInputs?.osmCity?.locationName).toBe("Vancouver");
    const c = relief.editorial!.overlays.find((o) => o.data?.type === "counter" && o.data.to === 100000)!;
    expect(c.data).toMatchObject({ from: 40000, to: 100000 });
    expect(c.subtext).toBe("1990 to 2020");
  });
  it("points a flow from cause to effect", () => {
    const f = extractOverlayData("flow", "That growth happened because the city traded tower height for public parks.") as { nodes: { label: string }[] };
    expect(f.nodes.map((n) => n.label)).toEqual(["City traded tower height", "Growth happened"]);
  });
  it("frames a tabletop from above in every shot", () => {
    const rail = { from: [0, 1.4, 5], to: [0, 1.4, 5], lookAtFrom: [0, 0, 0], lookAtTo: [0, 0, 0] } as never;
    for (let i = 0; i < 5; i += 1) {
      const [x, y, z] = varyFraming(rail, "crane-scale", i, [0, 0, 0], true).to;
      expect((Math.atan2(y, Math.hypot(x, z)) * 180) / Math.PI).toBeGreaterThan(25);
    }
  });
});

describe("headlineFor", () => {
  it("never stops mid-phrase", () => {
    expect(headlineFor("million years to reach your eyes.")).toBe("Million years to reach your eyes");
    expect(headlineFor("what distant stars are made of.")).toBe("What distant stars are made of");
    expect(headlineFor("Critics say towers alone cannot fix prices, compared")).toBe("Critics say towers alone cannot fix prices");
    expect(headlineFor("That growth happened quickly because the city traded tower height for public parks")).toBe("Growth happened quickly");
  });
});

describe("card copy and sound follow the pack and the voice", () => {
  it("accepts written headlines but not invented figures or paragraphs", () => {
    const beats = ["In 1990 it had 40,000 residents; by 2020 more than 100,000."];
    expect(acceptHeadline("Downtown more than doubled.", beats)).toBe("Downtown more than doubled");
    expect(acceptHeadline("Past 100,000 residents", beats)).toBe("Past 100,000 residents");
    expect(acceptHeadline("Up 150% since 1990", beats)).toBeUndefined();
    expect(acceptHeadline("a b c d e f g h i", beats)).toBeUndefined();
  });
  it("lands a counter on the spoken figure", () => {
    const pack = loadStylePacks().find((p) => p.id === "editorial-relief-map")!;
    const out = narrate(buildStoryboard(applyStylePack(emptyDocument, pack), SCRIPT, { pack, format: "long-form" }).doc);
    const c = out.editorial!.overlays.find((o) => o.data?.type === "counter" && o.data.to === 100000)!;
    const said = out.dialogue!.lines.flatMap((l) => l.words ?? []).find((w) => w.word.startsWith("100,000"))!;
    expect((c.data as { landSec: number }).landSec).toBeCloseTo(said.endTime, 3);
  });
  it("uses the style pack's sounds, and no riser by default", () => {
    expect(foleyMapFor("editorial-relief-map").chapter?.sfx).toBe("swell_reverse");
    expect(foleyMapFor("editorial-relief-map")["overlay:map-pin"]?.sfx).toBe("pop");
    expect(foleyMapFor(undefined).chapter?.sfx).not.toBe("riser");
  });
});

describe("model-written chart data is checked before use", () => {
  const script = "A typical house costs $1.2 million. In 1990 it had 40,000 residents.";
  it("keeps the decimals the narration says and rejects other figures", () => {
    expect(sanitizeLlmData({ type: "counter", from: 0, to: 1.2, prefix: "$", suffix: " million" }, script)).toMatchObject({ to: 1.2, decimals: 1 });
    expect(sanitizeLlmData({ type: "counter", from: 0, to: 1.5, prefix: "$", suffix: " million" }, script)).toBeUndefined();
    expect(sanitizeLlmData({ type: "events", events: [{ at: 1990, label: "40,000" }, { at: 2030, label: "x" }] }, script)).toBeUndefined();
  });
  it("repairs shorthand graphs and drops undrawable ones", () => {
    expect(sanitizeLlmData({ type: "graph", nodes: ["White light", "Crystal"], edges: [["White light", "Crystal"]] }, script)).toEqual({
      type: "graph", nodes: [{ id: "n1", label: "White light" }, { id: "n2", label: "Crystal" }], edges: [{ from: "n1", to: "n2" }]
    });
    expect(sanitizeLlmData({ type: "graph", nodes: ["Alone"], edges: [] }, script)).toBeUndefined();
    expect(sanitizeLlmData({ type: "compare", left: { label: "Tower lot", value: "Ten times more homes" }, right: { label: "House lot" } }, script)).toEqual({ type: "compare", left: { label: "Tower lot" }, right: { label: "House lot" } });
  });
  it("never mixes the end of one sentence with the start of the next", () => {
    const cosmos = readFileSync(join(__dirname, "fixtures", "explainer-cosmos.txt"), "utf8");
    for (const b of buildStoryboard(emptyDocument, cosmos, { format: "short" }).beats) expect(b.text).not.toMatch(/^[a-z].*[.!?]\s+\S/);
  });
});

describe("shots are long enough to read", () => {
  const cosmos = readFileSync(join(__dirname, "fixtures", "explainer-cosmos.txt"), "utf8");
  const r = buildStoryboard(emptyDocument, cosmos, { format: "short" });
  it("splits sentences into as few pieces as fit, never a two-word scrap", () => {
    for (const b of r.beats) expect(b.text.split(/\s+/).length, b.text).toBeGreaterThanOrEqual(3);
    expect(r.beats.some((b) => /\d$/.test(b.text))).toBe(false);
  });
});

describe("stacked blocks picture counts only", () => {
  it("never stacks time, distance or money", () => {
    expect(buildExplainer3DParams("scale-stack", "travels 2.5 million years to reach your eyes", [0, 0, 0])).toBeUndefined();
    expect(buildExplainer3DParams("scale-stack", "a house costs $1.2 million", [0, 0, 0])).toBeUndefined();
    expect(buildExplainer3DParams("scale-stack", "one tower holds 300 homes", [0, 0, 0])).toMatchObject({ kind: "scale-stack" });
  });
});

describe("model card choices", () => {
  const reply = (visual: string) => JSON.stringify({ beats: [{ text: "x", concept: "statement", visual, headline: "Old light" }] });
  it("ignores structural cards and keeps explaining ones", () => {
    expect(parseLlmAnnotations(reply("chapter"), ["x"])[0]!.visual).toBeUndefined();
    expect(parseLlmAnnotations(reply("lower-third"), ["x"])[0]!.visual).toBeUndefined();
    expect(parseLlmAnnotations(reply("highlighter"), ["x"])[0]).toMatchObject({ visual: "highlighter", headline: "Old light" });
  });
});

describe("date stamps", () => {
  it("appear only when the narration gives a date", () => {
    const cosmos = readFileSync(join(__dirname, "fixtures", "explainer-cosmos.txt"), "utf8");
    const n = buildStoryboard(emptyDocument, cosmos, { format: "short" }).beats.length;
    const annotations = Array.from({ length: n }, () => ({ concept: "timeline" as const, headline: "Old light" }));
    const kinds = buildStoryboard(emptyDocument, cosmos, { format: "short", annotations }).doc.editorial!.overlays.map((o) => o.kind);
    expect(kinds).not.toContain("date-stamp");
  });
});

describe("card variety", () => {
  it("never shows three cards of one kind in a row, even if the model asks for it", () => {
    const cosmos = readFileSync(join(__dirname, "fixtures", "explainer-cosmos.txt"), "utf8");
    const n = buildStoryboard(emptyDocument, cosmos, { format: "short" }).beats.length;
    for (const visual of ["highlighter", "callout", "stamp"]) {
      const annotations = Array.from({ length: n }, () => ({ concept: "statement" as const, visual, headline: "Old light" }));
      const kinds = buildStoryboard(emptyDocument, cosmos, { format: "short", annotations }).doc.editorial!.overlays.map((o) => o.kind);
      for (let i = 2; i < kinds.length; i += 1) expect(new Set(kinds.slice(i - 2, i + 1)).size, kinds.join()).toBeGreaterThan(1);
    }
  });
});
