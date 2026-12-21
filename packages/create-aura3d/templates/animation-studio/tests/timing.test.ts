import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  validateEpisodeDocumentShape,
  type EditorialOverlayCard,
  type EpisodeDocument,
  type Explainer3DBeat,
  type ShotSpec,
  type SoundEvent
} from "../src/episode-document";
import { emptyDocument } from "../src/empty-document";
import { describeTimeRef, isTimeRef, remapTimeRefIds, resolveTimeline } from "../src/timing";
import { repaceShotsToDialogue, type EpisodeDocumentLike } from "../scripts/audio-prism";
import { buildStoryboard } from "../scripts/storyboard";
import { evaluateRailEase } from "../src/scene-director-runtime";
import { validateEpisodeDocument } from "../src/animation-episode-validator";

const FIXTURE = readFileSync(join(__dirname, "fixtures", "explainer-vancouver.txt"), "utf8");

const shot = (shotId: string, startTime: number, endTime: number, extra: Partial<ShotSpec> = {}): ShotSpec => ({
  shotId,
  presetId: emptyDocument.shots[0]!.presetId,
  startTime,
  endTime,
  cameraSubject: [0, 1, 0],
  ...extra
});
const overlay = (id: string, extra: Partial<EditorialOverlayCard>): EditorialOverlayCard => ({
  id,
  startSec: 0,
  endSec: 0,
  kind: "callout",
  headline: id,
  ...extra
});
const sound = (id: string, extra: Partial<SoundEvent>): SoundEvent => ({ id, t: 0, sfx: "whoosh", source: "manual", ...extra });

function makeDoc(parts: {
  shots: ShotSpec[];
  overlays?: EditorialOverlayCard[];
  beats?: Explainer3DBeat[];
  sounds?: SoundEvent[];
  labels?: Record<string, number>;
  duration?: number;
}): EpisodeDocument {
  const duration = parts.duration ?? Math.max(...parts.shots.map((s) => s.endTime));
  return {
    ...emptyDocument,
    duration,
    shots: parts.shots,
    blocking: [],
    setDressing: [],
    editorial: { composition: "DocMaster16x9", fps: 30, aspectRatios: ["16:9"], overlays: parts.overlays ?? [] },
    ...(parts.beats ? { explainer3d: parts.beats } : {}),
    ...(parts.sounds ? { soundEvents: parts.sounds } : {}),
    ...(parts.labels ? { labels: parts.labels } : {})
  };
}

describe("TimeRef helpers", () => {
  it("recognises valid refs and describes them", () => {
    expect(isTimeRef(2)).toBe(true);
    expect(isTimeRef({ after: "a" })).toBe(true);
    expect(isTimeRef({ with: "a", offset: -0.2 })).toBe(true);
    expect(isTimeRef({ label: "x", offset: 1 })).toBe(true);
    expect(isTimeRef({ after: "a", with: "b" })).toBe(false);
    expect(isTimeRef({ after: "" })).toBe(false);
    expect(isTimeRef({ after: "a", offset: "1" })).toBe(false);
    expect(describeTimeRef({ after: "sb-02", offset: 0.3 })).toBe("after:sb-02+0.3");
    expect(describeTimeRef({ label: "cta" })).toBe("label:cta");
  });
});

describe("resolveTimeline", () => {
  it("returns the same document when nothing is relative", () => {
    const doc = makeDoc({ shots: [shot("a", 0, 2), shot("b", 2, 4)] });
    const r = resolveTimeline(doc);
    expect(r.errors).toEqual([]);
    expect(r.doc).toBe(doc);
  });

  it("resolves chains of after/with refs with offsets across kinds", () => {
    const doc = makeDoc({
      shots: [
        shot("s1", 0, 3),
        shot("s2", 0, 0, { start: { after: "s1" }, durationSec: 2 }),
        shot("s3", 0, 0, { start: { after: "s2" }, durationSec: 4 })
      ],
      overlays: [
        overlay("o1", { start: { with: "s3", offset: 0.3 }, durationSec: 1.5 }),
        overlay("o2", { start: { after: "o1", offset: 0.2 }, durationSec: 1 })
      ],
      beats: [
        {
          id: "b1",
          kind: "monument-type",
          startSec: 0,
          endSec: 0,
          start: { with: "s2" },
          durationSec: 2,
          params: { kind: "monument-type", text: "UP" }
        } as Explainer3DBeat
      ],
      sounds: [sound("e1", { at: { with: "o2", offset: -0.1 } }), sound("e2", { at: { after: "b1" } })],
      duration: 9
    });
    const { doc: r, errors } = resolveTimeline(doc);
    expect(errors).toEqual([]);
    expect(r.shots.map((s) => [s.startTime, s.endTime])).toEqual([[0, 3], [3, 5], [5, 9]]);
    expect(r.editorial!.overlays.map((o) => [o.startSec, o.endSec])).toEqual([[5.3, 6.8], [7, 8]]);
    expect([r.explainer3d![0]!.startSec, r.explainer3d![0]!.endSec]).toEqual([3, 5]);
    expect(r.soundEvents!.map((e) => e.t)).toEqual([6.9, 5]);
    // refs are kept on the resolved copy so it can be re-resolved
    expect(r.shots[1]!.start).toEqual({ after: "s1" });
    expect(resolveTimeline(r).doc.shots.map((s) => s.endTime)).toEqual([3, 5, 9]);
    expect(validateEpisodeDocumentShape(doc).errors).toEqual([]);
  });

  it("resolves label refs and uses the existing window as duration", () => {
    const doc = makeDoc({
      shots: [shot("s1", 0, 6)],
      overlays: [overlay("o1", { startSec: 1, endSec: 3, start: { label: "reveal", offset: 0.5 } })],
      labels: { reveal: 2 }
    });
    const { doc: r, errors } = resolveTimeline(doc);
    expect(errors).toEqual([]);
    expect([r.editorial!.overlays[0]!.startSec, r.editorial!.overlays[0]!.endSec]).toEqual([2.5, 4.5]);
  });

  it("rejects cycles", () => {
    const doc = makeDoc({
      shots: [shot("s1", 0, 4)],
      overlays: [
        overlay("a", { start: { after: "b" }, durationSec: 1 }),
        overlay("b", { start: { with: "c" }, durationSec: 1 }),
        overlay("c", { start: { after: "a" }, durationSec: 1 }),
        overlay("self", { start: { with: "self" }, durationSec: 1 })
      ]
    });
    const { errors } = resolveTimeline(doc);
    expect(errors.some((e) => /timing cycle: .*a.*b.*c.*a|timing cycle: .*b.*c.*a.*b/.test(e))).toBe(true);
    expect(errors).toContain("timing cycle: self -> self");
    expect(validateEpisodeDocumentShape(doc).ok).toBe(false);
  });

  it("rejects unknown ids, unknown labels, ambiguous ids and missing durations", () => {
    const doc = makeDoc({
      shots: [shot("s1", 0, 4), shot("dup", 4, 6)],
      overlays: [
        overlay("o1", { start: { after: "ghost" }, durationSec: 1 }),
        overlay("o2", { start: { label: "nowhere" }, durationSec: 1 }),
        overlay("dup", { startSec: 1, endSec: 2 }),
        overlay("o3", { start: { with: "dup" }, durationSec: 1 }),
        overlay("o4", { start: { with: "s1" } })
      ]
    });
    const { errors } = resolveTimeline(doc);
    expect(errors).toContain('overlay o1: start references unknown id "ghost"');
    expect(errors).toContain('overlay o2: start references unknown label "nowhere"');
    expect(errors.some((e) => e.startsWith('overlay o3: start references ambiguous id "dup"'))).toBe(true);
    expect(errors.some((e) => e.startsWith("overlay o4: relative start with:s1 needs durationSec"))).toBe(true);
    const v = validateEpisodeDocumentShape(doc);
    expect(v.ok).toBe(false);
    expect(v.errors).toContain('overlay o1: start references unknown id "ghost"');
  });

  it("rejects negative resolved times and invalid durations", () => {
    const doc = makeDoc({
      shots: [shot("s1", 0, 4)],
      overlays: [
        overlay("o1", { start: { with: "s1", offset: -1 }, durationSec: 1 }),
        overlay("o2", { start: { with: "s1" }, durationSec: 0 })
      ]
    });
    const { errors } = resolveTimeline(doc);
    expect(errors).toContain("overlay o1: resolves to negative time -1");
    expect(errors).toContain("overlay o2: durationSec must be a finite number > 0");
  });

  it("ripples a shot duration change to everything anchored to it", () => {
    const base = makeDoc({
      shots: [shot("s1", 0, 2), shot("s2", 0, 0, { start: { after: "s1" }, durationSec: 3 })],
      overlays: [overlay("o1", { start: { with: "s2", offset: 0.3 }, durationSec: 1 })],
      sounds: [sound("e1", { at: { after: "o1" } })],
      duration: 8
    });
    const before = resolveTimeline(base).doc;
    expect(before.editorial!.overlays[0]!.startSec).toBe(2.3);
    // Lengthen s1 by 1.5 s: s2, the overlay and the sound event move with it.
    const longer = { ...base, shots: [shot("s1", 0, 3.5), base.shots[1]!] };
    const after = resolveTimeline(longer).doc;
    expect(after.shots[1]!.startTime).toBe(3.5);
    expect(after.shots[1]!.endTime).toBe(6.5);
    expect(after.editorial!.overlays[0]!.startSec).toBe(3.8);
    expect(after.soundEvents![0]!.t).toBe(4.8);
  });
});

describe("storyboard emits relative overlay refs and named rail eases", () => {
  const r = buildStoryboard(emptyDocument, FIXTURE, { format: "long-form" });

  it("overlays carry { with: shotId } matching their absolute times", () => {
    const overlays = r.doc.editorial!.overlays;
    expect(overlays.length).toBeGreaterThan(0);
    for (const o of overlays) {
      expect(o.start && typeof o.start === "object" && "with" in o.start).toBe(true);
    }
    const resolved = resolveTimeline(r.doc);
    expect(resolved.errors).toEqual([]);
    resolved.doc.editorial!.overlays.forEach((o, i) => {
      expect(o.startSec).toBeCloseTo(overlays[i]!.startSec, 6);
      expect(o.endSec).toBeCloseTo(overlays[i]!.endSec, 6);
    });
    for (const b of r.doc.explainer3d ?? []) expect(b.start).toEqual({ with: expect.stringMatching(/^sb-\d+$/), offset: 0 });
  });

  it("rails use power2.inOut and validate", () => {
    for (const s of r.doc.shots) expect(s.cameraRail?.ease).toBe("power2.inOut");
    expect(validateEpisodeDocumentShape(r.doc).ok).toBe(true);
    const v = validateEpisodeDocument(r.doc);
    expect(v.errors.filter((e) => /ease/.test(e))).toEqual([]);
  });

  it("shot retiming carries the overlay", () => {
    const shots = r.doc.shots;
    const first = shots[0]!;
    const second = shots[1]!;
    const ov2 = r.doc.editorial!.overlays.find((o) => o.start && typeof o.start === "object" && "with" in o.start && o.start.with === second.shotId)!;
    const offset = ov2.startSec - second.startTime;
    // Re-anchor shot 2 after a lengthened shot 1.
    const retimed: EpisodeDocument = {
      ...r.doc,
      shots: shots.map((s) =>
        s.shotId === first.shotId
          ? { ...s, endTime: s.endTime + 1 }
          : s.shotId === second.shotId
            ? { ...s, start: { after: first.shotId }, durationSec: s.endTime - s.startTime }
            : s
      )
    };
    const out = resolveTimeline(retimed).doc;
    const moved = out.editorial!.overlays.find((o) => o.id === ov2.id)!;
    expect(moved.startSec).toBeCloseTo(second.startTime + 1 + offset, 6);
  });
});

describe("evaluateRailEase named eases", () => {
  it("maps named eases through timeline.ease and keeps legacy names", () => {
    expect(evaluateRailEase(0.5, "power2.inOut")).toBeCloseTo(0.5);
    expect(evaluateRailEase(0.25, "power2.inOut")).toBeCloseTo(4 * 0.25 ** 3);
    expect(evaluateRailEase(0.5, "expo.out")).toBeCloseTo(1 - 1 / 32);
    expect(evaluateRailEase(0.3, "steps(2)")).toBe(0);
    expect(evaluateRailEase(0.5, "linear")).toBe(0.5);
    expect(evaluateRailEase(0.5, "smoothstep")).toBe(0.5);
    expect(evaluateRailEase(0.25)).toBeCloseTo(0.15625);
  });
});

describe("TimeRefs survive audio-sync --repace", () => {
  it("remaps refs to re-cut shot ids and freezes dangling ones", () => {
    const doc = makeDoc({
      shots: [shot("a", 0, 4), shot("b", 4, 8)],
      overlays: [
        overlay("o1", { start: { with: "a", offset: 0.5 }, durationSec: 2, startSec: 0.5, endSec: 2.5 }),
        overlay("o2", { start: { after: "a" }, durationSec: 1, startSec: 4, endSec: 5 }),
        overlay("o3", { start: { with: "gone" }, durationSec: 1, startSec: 6, endSec: 7 })
      ]
    });
    const out = remapTimeRefIds(doc, new Map([["a", "shot-01"]]), new Map([["a", "shot-02"]]));
    const ov = out.editorial!.overlays;
    expect(ov[0]!.start).toEqual({ with: "shot-01", offset: 0.5 });
    expect(ov[1]!.start).toEqual({ after: "shot-02" });
    expect(ov[2]!.start).toBeUndefined();
    expect(ov[2]!.durationSec).toBeUndefined();
    expect(ov[2]!.startSec).toBe(6);
  });

  it("a storyboarded document still resolves after repacing", () => {
    const sb = buildStoryboard(emptyDocument, FIXTURE, { format: "long-form" }).doc;
    expect(sb.editorial?.overlays.some((o) => o.start !== undefined)).toBe(true);
    const repaced = repaceShotsToDialogue(sb as unknown as EpisodeDocumentLike, { format: "long-form" }) as unknown as EpisodeDocument;
    expect(repaced.shots.every((s) => s.shotId.startsWith("shot-"))).toBe(true);
    expect(resolveTimeline(repaced).errors).toEqual([]);
  });
});
