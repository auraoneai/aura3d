import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildStoryboard } from "../scripts/storyboard";
import { applyBeatSheetToDocument, type EpisodeDocumentLike } from "../scripts/audio-prism";
import { headlineFor } from "../src/director/concepts";
import { emptyDocument } from "../src/empty-document";
import type { EpisodeDocument } from "../src/episode-document";
import { hasStoryboardTiming } from "../src/storyboard-timing";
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
      r.doc.editorial!.overlays.forEach((o, i) => {
        expect(o.startSec).toBeGreaterThanOrEqual(r.doc.shots[i]!.startTime);
        expect(o.endSec).toBeLessThanOrEqual(r.doc.shots[i]!.endTime + 1e-6);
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

describe("headlineFor", () => {
  it("never stops mid-phrase", () => {
    expect(headlineFor("million years to reach your eyes.")).toBe("Million years to reach your eyes");
    expect(headlineFor("what distant stars are made of.")).toBe("What distant stars are made of");
    expect(headlineFor("Critics say towers alone cannot fix prices, compared")).toBe("Critics say towers alone cannot fix prices");
    expect(headlineFor("That growth happened quickly because the city traded tower height for public parks")).toBe("Growth happened quickly");
  });
});
