import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  estimateTextBox,
  evaluateReadcheckSnapshot,
  isLabelBoxesFile,
  nearestLabelSample,
  overlapRatio,
  pickSampleTimes,
  rescaleLabelBoxes,
  SAFE_ZONES,
  type LabelBoxesFile,
  type ReadcheckBox,
  type ReadcheckDocumentLike
} from "../src/readcheck/core";
import { labelBoxesAt, loadLabelBoxes, parseReadcheckArgs, runReadcheck } from "../scripts/readcheck";
import { evaluateTextSafetyGate, isMusicProvenanceRightsClean, resolveGradedComposition } from "../scripts/qc-broadcast";
import { textFingerprint } from "../src/readcheck/core";
import { parseProbeLogLine } from "../editorial/scripts/readcheck-probe";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "aura3d-readcheck-"));
  tempDirs.push(d);
  return d;
}
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function box(partial: Partial<ReadcheckBox> & Pick<ReadcheckBox, "x0" | "y0" | "x1" | "y1">): ReadcheckBox {
  return { text: "Readable text", role: "title", source: "overlay", alpha: 1, ...partial };
}

describe("overlapRatio", () => {
  it("is intersection / smaller area, symmetric, and 0 for disjoint or empty boxes", () => {
    const a = { x0: 0, y0: 0, x1: 100, y1: 100 };
    const b = { x0: 50, y0: 50, x1: 150, y1: 150 };
    expect(overlapRatio(a, b)).toBeCloseTo(0.25, 6);
    expect(overlapRatio(b, a)).toBeCloseTo(0.25, 6);
    const inner = { x0: 10, y0: 10, x1: 20, y1: 20 };
    expect(overlapRatio(a, inner)).toBe(1);
    expect(overlapRatio(a, { x0: 200, y0: 200, x1: 300, y1: 300 })).toBe(0);
    expect(overlapRatio(a, { x0: 10, y0: 10, x1: 10, y1: 50 })).toBe(0);
  });
});

describe("evaluateReadcheckSnapshot — safe zones per aspect", () => {
  it("uses Aura3D safe zones (16:9 96–1824 × 72–988; 9:16 72–1008 × 140–1700)", () => {
    expect(SAFE_ZONES["16:9"].safe).toEqual({ x0: 96, y0: 72, x1: 1824, y1: 988 });
    expect(SAFE_ZONES["9:16"].safe).toEqual({ x0: 72, y0: 140, x1: 1008, y1: 1700 });
  });

  it("passes a well-placed 16:9 title and flags the same box outside the 9:16 safe zone", () => {
    const b = box({ x0: 200, y0: 120, x1: 1100, y1: 200 });
    expect(evaluateReadcheckSnapshot([b], "16:9", { t: 1 })).toEqual([]);
    const portrait = evaluateReadcheckSnapshot([b], "9:16", { t: 1 });
    expect(portrait.map((i) => i.code)).toContain("RC_OUT_OF_FRAME");
    const inFrameUnsafe = evaluateReadcheckSnapshot([box({ x0: 80, y0: 100, x1: 600, y1: 160 })], "9:16", { t: 1 });
    expect(inFrameUnsafe.map((i) => i.code)).toEqual(["RC_OUTSIDE_SAFE_ZONE"]);
  });

  it("flags text beyond the 14 px edge pad only when alpha >= 0.45", () => {
    const edge = box({ x0: 4, y0: 500, x1: 400, y1: 560 });
    expect(evaluateReadcheckSnapshot([edge], "16:9", { t: 0 })[0]?.code).toBe("RC_OUT_OF_FRAME");
    expect(evaluateReadcheckSnapshot([{ ...edge, alpha: 0.3 }], "16:9", { t: 0 })).toEqual([]);
  });

  it("exempts role=background from the safe-zone rule", () => {
    const bg = box({ role: "background", x0: 20, y0: 20, x1: 900, y1: 200 });
    expect(evaluateReadcheckSnapshot([bg], "16:9", { t: 0 })).toEqual([]);
  });

  it("flags RC_TOO_SMALL below 28 px at 1080 short side and scales for smaller frames", () => {
    const small = box({ x0: 200, y0: 200, x1: 500, y1: 224 });
    expect(evaluateReadcheckSnapshot([small], "16:9", { t: 0 }).map((i) => i.code)).toEqual(["RC_TOO_SMALL"]);
    // 1280x720 frame: min height = 28 * 720/1080 ≈ 18.7 px.
    const scaled = box({ x0: 100, y0: 100, x1: 300, y1: 120 });
    expect(evaluateReadcheckSnapshot([scaled], "16:9", { t: 0, width: 1280, height: 720 })).toEqual([]);
  });
});

describe("evaluateReadcheckSnapshot — collisions & shorts rail", () => {
  it("flags collisions > 0.32 of the smaller box when both alpha >= 0.55", () => {
    const a = box({ text: "Headline A", x0: 200, y0: 200, x1: 800, y1: 280 });
    const b = box({ text: "Metric B", role: "metric", x0: 600, y0: 220, x1: 900, y1: 300 });
    const issues = evaluateReadcheckSnapshot([a, b], "16:9", { t: 2 });
    expect(issues.map((i) => i.code)).toEqual(["RC_COLLISION"]);
    expect(issues[0]!.boxes).toHaveLength(2);
    expect(evaluateReadcheckSnapshot([a, { ...b, alpha: 0.5 }], "16:9", { t: 2 })).toEqual([]);
    // Small overlap (below threshold) is fine.
    const c = box({ text: "Edge C", x0: 780, y0: 200, x1: 1100, y1: 280 });
    expect(evaluateReadcheckSnapshot([a, c], "16:9", { t: 2 })).toEqual([]);
  });

  it("exempts stamps and nested DOM duplicates from collisions", () => {
    const a = box({ text: "CONFIRMED", x0: 200, y0: 200, x1: 800, y1: 280 });
    const stamp = box({ text: "APPROVED", role: "stamp", x0: 300, y0: 210, x1: 700, y1: 270 });
    expect(evaluateReadcheckSnapshot([a, stamp], "16:9", { t: 0 })).toEqual([]);
    const parent = box({ text: "Big title words", rcId: "rc0", rcPath: [], x0: 200, y0: 200, x1: 900, y1: 300 });
    const child = box({ text: "title", rcId: "rc1", rcPath: ["rc0"], x0: 400, y0: 210, x1: 560, y1: 290 });
    expect(evaluateReadcheckSnapshot([parent, child], "16:9", { t: 0 })).toEqual([]);
  });

  it("does not hide a real collision just because a short label repeats words of the box it overlaps", () => {
    // A metric "40%" from another overlay lands on top of a caption that says "…grew 40% …".
    // Text substring matching used to treat this as a DOM duplicate and skip it.
    const caption = box({ text: "Rents grew 40% in a decade", role: "caption", source: "caption", rcId: "rc3", rcPath: [], x0: 300, y0: 800, x1: 1500, y1: 880 });
    const metric = box({ text: "40%", role: "value", rcId: "rc7", rcPath: ["rc6"], x0: 600, y0: 805, x1: 760, y1: 875 });
    expect(evaluateReadcheckSnapshot([caption, metric], "16:9", { t: 0 }).map((i) => i.code)).toEqual(["RC_COLLISION"]);
    // Same overlap without probe identity (preflight / 3D labels) is also a collision.
    const { rcId: _a, rcPath: _b, ...plainMetric } = metric;
    const { rcId: _c, rcPath: _d, ...plainCaption } = caption;
    expect(evaluateReadcheckSnapshot([plainCaption, plainMetric], "16:9", { t: 0 }).map((i) => i.code)).toEqual(["RC_COLLISION"]);
  });

  it("applies the 28 px minimum per rendered line when the probe reports lines", () => {
    // 21 px subtext at line-height 1.3 = 27.3 px per line; wrapped to two lines the box is 54.6 px.
    const twoLines = box({ text: "A long subtext that wraps onto two lines", x0: 300, y0: 400, x1: 900, y1: 454.6, lines: [{ y0: 400, y1: 427.3 }, { y0: 427.3, y1: 454.6 }] });
    const issues = evaluateReadcheckSnapshot([twoLines], "16:9", { t: 0 });
    expect(issues.map((i) => i.code)).toEqual(["RC_TOO_SMALL"]);
    expect(issues[0]!.message).toMatch(/27\.3px text line/);
    const bigLines = box({ x0: 300, y0: 400, x1: 900, y1: 480, lines: [{ y0: 400, y1: 440 }, { y0: 440, y1: 480 }] });
    expect(evaluateReadcheckSnapshot([bigLines], "16:9", { t: 0 })).toEqual([]);
    // Without per-line data the whole box height is used (preflight behaviour).
    const { lines: _l, ...noLines } = twoLines;
    expect(evaluateReadcheckSnapshot([noLines], "16:9", { t: 0 })).toEqual([]);
    // Rescaling keeps per-line rects in step with the box.
    const scaled = rescaleLabelBoxes([twoLines], { width: 1920, height: 1080 }, { width: 960, height: 540 })[0]!;
    expect(scaled.lines![0]!.y1).toBeCloseTo(213.65, 2);
  });

  it("flags the 9:16 Shorts right rail only when shortsSafeArea", () => {
    const railBox = box({ role: "caption", source: "caption", x0: 600, y0: 1300, x1: 980, y1: 1360 });
    expect(evaluateReadcheckSnapshot([railBox], "9:16", { t: 0 })).toEqual([]);
    expect(
      evaluateReadcheckSnapshot([railBox], "9:16", { t: 0, shortsSafeArea: true }).map((i) => i.code)
    ).toEqual(["RC_SHORTS_RAIL"]);
    const aboveRail = box({ x0: 600, y0: 400, x1: 1000, y1: 460 });
    expect(evaluateReadcheckSnapshot([aboveRail], "9:16", { t: 0, shortsSafeArea: true })).toEqual([]);
  });
});

const sampleDoc: ReadcheckDocumentLike = {
  duration: 20,
  shots: [
    { shotId: "s1", startTime: 0, endTime: 5 },
    { shotId: "s2", startTime: 5, endTime: 11 },
    { shotId: "s3", startTime: 11, endTime: 20 }
  ],
  editorial: {
    aspectRatios: ["16:9", "9:16"],
    overlays: [
      { id: "o1", startSec: 1, endSec: 4, kind: "title", headline: "Why Vancouver builds up" },
      { id: "o2", startSec: 12, endSec: 16, kind: "metric", headline: "Towers", metricValue: "312" }
    ]
  }
};

describe("pickSampleTimes", () => {
  it("returns max(12, shots × 2) sorted unique samples including overlay mids and shot starts + 0.3 s", () => {
    const times = pickSampleTimes(sampleDoc, "16:9");
    expect(times).toHaveLength(12);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(new Set(times).size).toBe(times.length);
    for (const must of [2.5, 14, 0.3, 5.3, 11.3]) {
      expect(times.some((t) => Math.abs(t - must) < 1e-9)).toBe(true);
    }
    expect(times.every((t) => t >= 0 && t < 20)).toBe(true);
    expect(pickSampleTimes(sampleDoc, "9:16")).toEqual(times);
  });

  it("honours --samples and scales with shot count", () => {
    expect(pickSampleTimes(sampleDoc, "16:9", { samples: 20 })).toHaveLength(20);
    const manyShots: ReadcheckDocumentLike = {
      duration: 40,
      shots: Array.from({ length: 10 }, (_, i) => ({ shotId: `s${i}`, startTime: i * 4, endTime: i * 4 + 4 }))
    };
    expect(pickSampleTimes(manyShots, "16:9")).toHaveLength(20);
    expect(pickSampleTimes({ duration: 0 }, "16:9")).toEqual([0]);
  });
});

describe("estimateTextBox (preflight advance tables)", () => {
  it("is monotonic in text length and font size", () => {
    let prev = 0;
    for (const text of ["A", "Ab", "Abc def", "Abc def ghij", "Abc def ghij klmnop"]) {
      const w = estimateTextBox(text, "display-grotesk", 48).width;
      expect(w).toBeGreaterThan(prev);
      prev = w;
    }
    let prevH = 0;
    let prevW = 0;
    for (const size of [16, 24, 32, 48, 72]) {
      const est = estimateTextBox("Readcheck", "editorial-serif", size);
      expect(est.width).toBeGreaterThan(prevW);
      expect(est.height).toBeGreaterThan(prevH);
      prevW = est.width;
      prevH = est.height;
    }
  });

  it("orders font tokens by advance, treats CJK as full-width, and wraps to maxWidth", () => {
    const text = "Population density";
    const condensed = estimateTextBox(text, "condensed-impact", 40).width;
    const grotesk = estimateTextBox(text, "display-grotesk", 40).width;
    const mono = estimateTextBox(text, "mono", 40).width;
    expect(condensed).toBeLessThan(grotesk);
    expect(grotesk).toBeLessThan(mono);
    expect(estimateTextBox("東京都", "display-grotesk", 40).width).toBeCloseTo(120, 6);
    const wrapped = estimateTextBox("one two three four five six seven eight", "display-grotesk", 40, { maxWidth: 300 });
    expect(wrapped.lines).toBeGreaterThan(1);
    expect(wrapped.width).toBeLessThanOrEqual(300);
    expect(estimateTextBox("   ", "mono", 40)).toEqual({ width: 0, height: 0, lines: 0 });
  });
});

describe("label-boxes.json helpers", () => {
  const file: LabelBoxesFile = {
    schema: "aura3d.label-boxes/1.0",
    aspect: "16:9",
    width: 1280,
    height: 720,
    samples: [
      { t: 1, boxes: [box({ text: "Pacific", role: "label", source: "label3d", x0: 100, y0: 100, x1: 300, y1: 140 })] },
      { t: 3, boxes: [] }
    ]
  };

  it("picks the nearest sample within 0.25 s and rescales to the frame", () => {
    expect(nearestLabelSample(file, 1.2)?.t).toBe(1);
    expect(nearestLabelSample(file, 1.5)).toBeNull();
    const scaled = rescaleLabelBoxes(file.samples[0]!.boxes, file, { width: 1920, height: 1080 });
    expect(scaled[0]).toMatchObject({ x0: 150, y0: 150, x1: 450, y1: 210, source: "label3d" });
    expect(labelBoxesAt(file, 0.9, { width: 1920, height: 1080 })).toHaveLength(1);
    expect(labelBoxesAt(null, 1, { width: 1920, height: 1080 })).toEqual([]);
    expect(isLabelBoxesFile(file)).toBe(true);
    expect(isLabelBoxesFile({ schema: "nope" })).toBe(false);
  });

  it("loads labelBoxesPath relative to the plate manifest directory", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "label-boxes.json"), JSON.stringify(file));
    const loaded = loadLabelBoxes(join(dir, "plate-manifest.json"), { labelBoxesPath: "label-boxes.json" });
    expect(loaded.file?.samples).toHaveLength(2);
    expect(loadLabelBoxes(join(dir, "plate-manifest.json"), { labelBoxesPath: "missing.json" }).warning).toMatch(/does not exist/);
    expect(loadLabelBoxes(null, null)).toEqual({ path: null, file: null });
  });
});

describe("runReadcheck --preflight", () => {
  it("passes a clean document in both aspects and writes aura3d.readcheck/1.0", async () => {
    const dir = makeTempDir();
    const outPath = join(dir, "qc", "readcheck.json");
    const { report, reportPath } = await runReadcheck({
      preflight: true,
      document: sampleDoc,
      outPath,
      log: () => undefined
    });
    expect(reportPath).toBe(outPath);
    expect(report.schema).toBe("aura3d.readcheck/1.0");
    expect(report.mode).toBe("preflight");
    expect(report.samplesPerAspect).toBe(12);
    expect(Object.keys(report.aspects).sort()).toEqual(["16:9", "9:16"]);
    expect(report.passed).toBe(true);
    expect(report.aspects["16:9"]!.boxCount).toBeGreaterThan(0);
    expect(JSON.parse(readFileSync(outPath, "utf8")).schema).toBe("aura3d.readcheck/1.0");
  });

  it("fails an overlong headline that cannot fit the portrait safe zone", async () => {
    const doc: ReadcheckDocumentLike = {
      ...sampleDoc,
      editorial: {
        aspectRatios: ["9:16"],
        overlays: [
          {
            id: "huge",
            startSec: 1,
            endSec: 4,
            kind: "title",
            headline: "Supercalifragilisticexpialidocious-Megastructures"
          }
        ]
      }
    };
    const { report } = await runReadcheck({ preflight: true, document: doc, write: false, log: () => undefined });
    expect(report.passed).toBe(false);
    const codes = report.aspects["9:16"]!.issues.map((i) => i.code);
    expect(codes.some((c) => c === "RC_OUT_OF_FRAME" || c === "RC_OUTSIDE_SAFE_ZONE")).toBe(true);
  });

  it("exact mode refuses documents without editorial inputs", async () => {
    await expect(
      runReadcheck({ document: { duration: 5 }, write: false, log: () => undefined })
    ).rejects.toThrow(/--preflight/);
  });
});

describe("CLI args & probe log parsing", () => {
  it("parses --preflight --aspect both --samples --json", () => {
    const args = parseReadcheckArgs(["--preflight", "--aspect", "both", "--samples=16", "--json"]);
    expect(args.preflight).toBe(true);
    expect(args.aspects).toEqual(["16:9", "9:16"]);
    expect(args.samples).toBe(16);
    expect(args.json).toBe(true);
    expect(() => parseReadcheckArgs(["--aspect", "4:3"])).toThrow(/Invalid/);
    expect(() => parseReadcheckArgs(["--bogus"])).toThrow(/Unknown argument/);
  });

  it("parses __AURA_RC__ lines and ignores other console output", () => {
    const line = `__AURA_RC__${JSON.stringify({ frame: 42, width: 1920, height: 1080, boxes: [box({ x0: 1, y0: 2, x1: 3, y1: 4 })] })}`;
    expect(parseProbeLogLine(line)?.frame).toBe(42);
    expect(parseProbeLogLine(line)?.boxes).toHaveLength(1);
    expect(parseProbeLogLine("hello")).toBeNull();
    expect(parseProbeLogLine("__AURA_RC__{bad json")).toBeNull();
  });
});

describe("QC gate 9 textSafety & procedural rights", () => {
  const exactPass = { schema: "aura3d.readcheck/1.0", mode: "exact", passed: true, aspects: { "16:9": { passed: true, issues: [] } } };

  it("passes only an exact, passing readcheck report", () => {
    expect(evaluateTextSafetyGate(exactPass, "/x/readcheck.json").passed).toBe(true);
    const preflight = evaluateTextSafetyGate({ ...exactPass, mode: "preflight" }, "/x/readcheck.json");
    expect(preflight.passed).toBe(false);
    expect(preflight.reason).toMatch(/exact/);
    const failing = evaluateTextSafetyGate(
      { ...exactPass, passed: false, aspects: { "9:16": { passed: false, issues: [{}, {}] } } },
      "/x/readcheck.json"
    );
    expect(failing.passed).toBe(false);
    expect(failing.issueCount).toBe(2);
  });

  it("rejects a report that did not check the video's aspect", () => {
    const g = evaluateTextSafetyGate(exactPass, "/x/readcheck.json", { requiredAspect: "9:16" });
    expect(g.passed).toBe(false);
    expect(g.reason).toMatch(/9:16 was not checked/);
    expect(evaluateTextSafetyGate(exactPass, "/x/readcheck.json", { requiredAspect: "16:9" }).passed).toBe(true);
  });

  it("rejects stale or foreign reports via episode id and text fingerprint", () => {
    const doc = { id: "ep-1", duration: 10, editorial: { overlays: [{ id: "a", headline: "Hello" }] } };
    const fp = textFingerprint(doc);
    const stamped = { ...exactPass, episodeId: "ep-1", textFingerprint: fp };
    expect(evaluateTextSafetyGate(stamped, "/x", { expectedEpisodeId: "ep-1", expectedFingerprint: fp }).passed).toBe(true);
    const edited = textFingerprint({ ...doc, editorial: { overlays: [{ id: "a", headline: "Hello world" }] } });
    expect(edited).not.toBe(fp);
    const stale = evaluateTextSafetyGate(stamped, "/x", { expectedEpisodeId: "ep-1", expectedFingerprint: edited });
    expect(stale.passed).toBe(false);
    expect(stale.reason).toMatch(/stale/);
    const foreign = evaluateTextSafetyGate(stamped, "/x", { expectedEpisodeId: "ep-2", expectedFingerprint: fp });
    expect(foreign.passed).toBe(false);
    // Unstamped (legacy) reports fail when a fingerprint is expected.
    expect(evaluateTextSafetyGate(exactPass, "/x", { expectedFingerprint: fp }).passed).toBe(false);
    // Key order does not change the fingerprint.
    expect(textFingerprint({ editorial: { overlays: [{ headline: "Hello", id: "a" }] }, duration: 10, id: "ep-1" })).toBe(fp);
  });

  it("does not trust a report when QC has no document to compare it with", () => {
    const stamped = { ...exactPass, episodeId: "ep-1", textFingerprint: "abc" };
    const g = evaluateTextSafetyGate(stamped, "/x", { expectedEpisodeId: null, expectedFingerprint: null });
    expect(g.passed).toBe(false);
    expect(g.reason).toMatch(/no EpisodeDocument/);
    // A report with no episodeId cannot match an expected episode.
    const unstamped = { ...exactPass, textFingerprint: "abc" };
    expect(evaluateTextSafetyGate(unstamped, "/x", { expectedEpisodeId: "ep-1", expectedFingerprint: "abc" }).passed).toBe(false);
  });

  it("marks the report stale when the episode title (intro slate text) changes", () => {
    const doc = { id: "ep-1", duration: 10, youtube: { title: "Short title" } };
    expect(textFingerprint({ ...doc, youtube: { title: "A much longer title that may overflow" } })).not.toBe(textFingerprint(doc));
    expect(textFingerprint({ id: "ep-1", duration: 10, prompt: "a" })).not.toBe(textFingerprint({ id: "ep-1", duration: 10, prompt: "b" }));
  });

  it("rejects a report probed on a different composition than the graded video", () => {
    const report = { ...exactPass, aspects: { "16:9": { passed: true, issues: [], composition: "EpisodeCut" } } };
    expect(evaluateTextSafetyGate(report, "/x", { requiredAspect: "16:9", expectedComposition: "EpisodeCut" }).passed).toBe(true);
    const other = evaluateTextSafetyGate(report, "/x", { requiredAspect: "16:9", expectedComposition: "DocMaster16x9" });
    expect(other.passed).toBe(false);
    expect(other.reason).toMatch(/probed EpisodeCut, but the video is DocMaster16x9/);
    const unknown = evaluateTextSafetyGate(report, "/x", { requiredAspect: "16:9", expectedComposition: null });
    expect(unknown.passed).toBe(false);
    expect(unknown.reason).toMatch(/pass --composition/);
    // A report that never recorded its composition cannot match.
    expect(evaluateTextSafetyGate(exactPass, "/x", { requiredAspect: "16:9", expectedComposition: "EpisodeCut" }).passed).toBe(false);
  });

  it("infers the graded composition from the editorial file name or the mix report", () => {
    const dir = makeTempDir();
    expect(resolveGradedComposition(join(dir, "DocMaster16x9-16x9.mp4"))).toBe("DocMaster16x9");
    expect(resolveGradedComposition(join(dir, "ShortsVertical-9x16.mp4"))).toBe("ShortsVertical");
    const master = join(dir, "episode-master.mp4");
    expect(resolveGradedComposition(master)).toBeNull();
    writeFileSync(join(dir, "mix-report.json"), JSON.stringify({ outVideoPath: master, sourceVideoPath: "/eds/EpisodeCut-16x9.mp4" }));
    expect(resolveGradedComposition(master)).toBe("EpisodeCut");
    expect(resolveGradedComposition(master, "Data15")).toBe("Data15");
    writeFileSync(join(dir, "mix-report.json"), JSON.stringify({ outVideoPath: join(dir, "other.mp4"), sourceVideoPath: "/eds/EpisodeCut-16x9.mp4" }));
    expect(resolveGradedComposition(master)).toBeNull();
  });

  it("fails a missing report unless allowMissingReadcheck", () => {
    expect(evaluateTextSafetyGate(null, null).passed).toBe(false);
    const tolerated = evaluateTextSafetyGate(null, null, { allowMissingReadcheck: true });
    expect(tolerated.passed).toBe(true);
    expect(tolerated.skipped).toBe(true);
  });

  it("treats procedural music provenance as rights-clean", () => {
    expect(isMusicProvenanceRightsClean({ source: "procedural", paidTierVerified: false })).toBe(true);
    expect(isMusicProvenanceRightsClean({ source: "eleven-music", paidTierVerified: false })).toBe(false);
    expect(isMusicProvenanceRightsClean({ source: "eleven-music", paidTierVerified: true })).toBe(true);
    expect(isMusicProvenanceRightsClean(undefined)).toBe(true);
  });
});
