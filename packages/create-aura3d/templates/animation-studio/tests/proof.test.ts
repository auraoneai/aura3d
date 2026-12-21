import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyDocument } from "../src/empty-document";
import type { EpisodeDocument, ShotSpec } from "../src/episode-document";
import { markProofBeat, proofWindow, scoreProofBeats, selectProofBeat } from "../src/proof-beat";
import {
  PROOF_FILE,
  PROOF_SCHEMA,
  canonicalJson,
  checkProofGate,
  computeDocRenderFingerprint,
  isFullFinalRender,
  markPlateManifestsProofSkipped,
  planProof,
  sliceStereo
} from "../scripts/proof";
import { proofSkippedAdvisories } from "../scripts/qc-broadcast";

function shot(id: string, start: number, end: number, extra: Partial<ShotSpec> = {}): ShotSpec {
  return { shotId: id, presetId: "establishing", startTime: start, endTime: end, cameraSubject: [0, 1, 0], ...extra };
}

function doc(extra: Partial<EpisodeDocument> = {}): EpisodeDocument {
  return {
    ...emptyDocument,
    id: "proof-test",
    duration: 20,
    shots: [shot("s1", 0, 5), shot("s2", 5, 10), shot("s3", 10, 15), shot("s4", 15, 20)],
    ...extra
  };
}

const rail = (dist: number) => ({ from: [0, 1, 5] as const, to: [dist, 1, 5] as const });

describe("selectProofBeat", () => {
  it("returns null without shots", () => {
    expect(selectProofBeat({ ...doc(), shots: [] })).toBeNull();
  });

  it("ties go to the earliest shot", () => {
    const sel = selectProofBeat(doc());
    expect(sel?.shotId).toBe("s1");
    expect(sel?.score).toBe(0);
    expect(sel?.window).toEqual([0, 6]);
  });

  it("scores explainer3d (+3, +2 for chain-reaction/exploded-view), contacts (+2 each), camera percentile, overlays, dialogue", () => {
    const d = doc({
      shots: [
        shot("s1", 0, 5, { cameraRail: { ...rail(1) } }),
        shot("s2", 5, 10, { cameraRail: { ...rail(4) } }),
        shot("s3", 10, 15),
        shot("s4", 15, 20)
      ],
      explainer3d: [
        { id: "b1", kind: "globe-arcs", startSec: 1, endSec: 3, params: { kind: "globe-arcs" } as never },
        { id: "b2", kind: "chain-reaction", startSec: 11, endSec: 13, params: { kind: "chain-reaction" } as never }
      ],
      blocking: [
        {
          characterId: "miko",
          shots: [
            {
              shotId: "s4",
              clip: "Idle",
              waypoints: [{ time: 15, position: [0, 0, 0], yaw: 0 }],
              contacts: [
                { id: "c1", effector: "left-foot", target: { kind: "ground" }, window: [15.5, 16] },
                { id: "c2", effector: "right-foot", target: { kind: "ground" }, window: [16.2, 16.7] },
                { id: "c3", effector: "right-hand", target: { kind: "prop", propId: "cup" }, window: [17, 18] }
              ]
            }
          ]
        }
      ],
      editorial: {
        composition: "DocMaster16x9",
        overlays: [
          { id: "o1", kind: "title", headline: "a", startSec: 5.5, endSec: 7 },
          { id: "o2", kind: "metric", headline: "b", startSec: 7, endSec: 9 }
        ]
      } as never,
      dialogue: { language: "en", lines: [{ lineId: "l1", speakerId: "miko", text: "hi", startTime: 6, endTime: 8 }] }
    });
    const scores = Object.fromEntries(scoreProofBeats(d).map((s) => [s.shotId, s]));
    expect(scores.s1!.breakdown).toEqual({ explainer3d: 3, contacts: 0, cameraSpeed: 2, overlayDensity: 0, dialogue: 0 });
    expect(scores.s2!.breakdown).toEqual({ explainer3d: 0, contacts: 0, cameraSpeed: 3, overlayDensity: 1, dialogue: 1 });
    expect(scores.s3!.breakdown.explainer3d).toBe(5);
    expect(scores.s4!.breakdown.contacts).toBe(6);
    expect(scores.s4!.score).toBe(6);
    const sel = selectProofBeat(d)!;
    expect(sel.shotId).toBe("s4");
    expect(sel.window).toEqual([14, 20]);
  });

  it("markProofBeat sets exactly one proofBeat", () => {
    const d = doc({ shots: [shot("s1", 0, 5, { proofBeat: true }), shot("s2", 5, 10, { cameraRail: { ...rail(3) } })] });
    const marked = markProofBeat(d);
    expect(marked.shots.map((s) => s.proofBeat ?? false)).toEqual([false, true]);
    expect("proofBeat" in marked.shots[0]!).toBe(false);
  });

  it("proofWindow pads one second and clamps to the episode", () => {
    expect(proofWindow({ duration: 8 }, { startTime: 0.4, endTime: 7.5 })).toEqual([0, 8]);
    expect(proofWindow({ duration: 30 }, { startTime: 10, endTime: 12 })).toEqual([9, 13]);
  });
});

describe("docRenderFingerprint", () => {
  it("is stable across key order and ignores the proofBeat mark", () => {
    const a = doc();
    const reordered = JSON.parse(canonicalJson(a)) as EpisodeDocument;
    expect(computeDocRenderFingerprint(reordered)).toBe(computeDocRenderFingerprint(a));
    expect(computeDocRenderFingerprint(markProofBeat(a, "s3"))).toBe(computeDocRenderFingerprint(a));
    expect(computeDocRenderFingerprint(a)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("changes with shots, blocking, explainer3d, set, editorial and audio master settings, not with other fields", () => {
    const base = doc();
    const fp = computeDocRenderFingerprint(base);
    const variants: EpisodeDocument[] = [
      { ...base, shots: [...base.shots.slice(0, 3), shot("s4", 15, 19)] },
      { ...base, blocking: [{ characterId: "miko", shots: [] }] },
      { ...base, explainer3d: [{ id: "b", kind: "globe-arcs", startSec: 1, endSec: 2, params: { kind: "globe-arcs" } as never }] },
      { ...base, set: { ...base.set, templateId: "other" } as never },
      { ...base, editorial: { composition: "DocMaster16x9" } as never },
      { ...base, audioMaster: { voiceProvider: "elevenlabs", voiceId: "v", targetLufs: -16 } }
    ];
    for (const v of variants) expect(computeDocRenderFingerprint(v)).not.toBe(fp);
    expect(computeDocRenderFingerprint({ ...base, youtube: { format: "short", title: "t", description: "", tags: [] } })).toBe(fp);
    // Voice choice is not an audio master setting.
    const am = { voiceProvider: "elevenlabs" as const, voiceId: "a", targetLufs: -14 };
    expect(computeDocRenderFingerprint({ ...base, audioMaster: am })).toBe(computeDocRenderFingerprint({ ...base, audioMaster: { ...am, voiceId: "b" } }));
  });
});

describe("proof gate", () => {
  const dirs: string[] = [];
  const tmp = (): string => {
    const d = mkdtempSync(join(tmpdir(), "aura-proof-"));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("only a full final-quality render needs a proof", () => {
    expect(isFullFinalRender({ quality: "final" })).toBe(true);
    expect(isFullFinalRender({ quality: "final", range: "2-4" })).toBe(false);
    expect(isFullFinalRender({ quality: "preview" })).toBe(false);
    expect(isFullFinalRender({})).toBe(false);
  });

  it("refuses without a proof, naming the proof command, and passes with a matching one", () => {
    const dir = tmp();
    const d = doc();
    const missing = checkProofGate(d, dir);
    expect(missing.ok).toBe(false);
    expect(missing.message).toMatch(/scene proof/);
    expect(missing.message).toMatch(/--skip-proof/);

    const fp = computeDocRenderFingerprint(d);
    writeFileSync(join(dir, PROOF_FILE), JSON.stringify({ schema: PROOF_SCHEMA, docFingerprint: fp, docRenderFingerprint: fp, shotId: "s1", range: [0, 6] }));
    expect(checkProofGate(d, dir).ok).toBe(true);

    const edited = { ...d, shots: [...d.shots.slice(0, 3), shot("s4", 15, 18)] };
    const stale = checkProofGate(edited, dir);
    expect(stale.ok).toBe(false);
    expect(stale.message).toMatch(/was made for/);
  });

  it("--skip-proof marks every plate manifest and QC surfaces it as an advisory", () => {
    const dir = tmp();
    mkdirSync(join(dir, "16x9"));
    writeFileSync(join(dir, "plate-manifest.json"), JSON.stringify({ schema: "aura3d.plate-manifest/1.1", fps: 30 }));
    writeFileSync(join(dir, "16x9", "plate-manifest.json"), JSON.stringify({ schema: "aura3d.plate-manifest/1.1" }));
    const patched = markPlateManifestsProofSkipped(dir);
    expect(patched).toHaveLength(2);
    const m = JSON.parse(readFileSync(join(dir, "plate-manifest.json"), "utf8")) as { proofSkipped?: boolean; fps?: number };
    expect(m).toMatchObject({ proofSkipped: true, fps: 30 });
    expect(proofSkippedAdvisories(m)).toHaveLength(1);
    expect(proofSkippedAdvisories({ fps: 30 })).toEqual([]);
    expect(proofSkippedAdvisories(null)).toEqual([]);
  });
});

describe("planProof", () => {
  it("prefers --beat, then the storyboard mark, then selectProofBeat; renders final quality over the window via render-live --range", () => {
    const d = doc({ shots: [shot("s1", 0, 5), shot("s2", 5, 10, { proofBeat: true }), shot("s3", 10, 15, { cameraRail: { ...rail(9) } })] , duration: 15 });
    const marked = planProof(d, { proofDir: "/tmp/p" });
    expect(marked.shotId).toBe("s2");
    expect(marked.range).toEqual([4, 11]);
    expect(marked.renderArgs).toEqual(["--range", "4-11", "--quality", "final", "--aspect", "16:9", "--format", "mp4"]);
    expect(planProof(d, { beat: "s1" }).shotId).toBe("s1");
    const unmarked = { ...d, shots: d.shots.map(({ proofBeat: _p, ...s }) => s) };
    expect(planProof(unmarked).shotId).toBe("s3");
    const both = planProof(d, { aspect: "both", control: true });
    expect(both.aspects).toEqual(["16:9", "9:16"]);
    expect(both.renderArgs).toContain("both");
    expect(both.control).toBe(true);
    expect(() => planProof(d, { beat: "nope" })).toThrow(/not a shot id/);
  });

  it("uses the document's editorial aspect ratios by default", () => {
    const d = doc({ editorial: { composition: "ShortsVertical", aspectRatios: ["9:16"] } as never });
    expect(planProof(d).aspects).toEqual(["9:16"]);
  });
});

describe("sliceStereo", () => {
  it("cuts interleaved stereo to the window and zero-pads past the end", () => {
    const pcm = new Float32Array([1, 1, 2, 2, 3, 3, 4, 4]);
    expect(Array.from(sliceStereo(pcm, 1, 1, 3))).toEqual([2, 2, 3, 3]);
    expect(Array.from(sliceStereo(pcm, 1, 3, 6))).toEqual([4, 4, 0, 0, 0, 0]);
  });
});
