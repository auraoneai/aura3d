import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { EpisodeDocument } from "../src/episode-document";
import { SFX_DURATION_SEC } from "../src/audio/foley-synth";
import { hashSeed } from "../src/audio/prng";
import type { Aura3DPlateManifest } from "../editorial/src/types";
import type { BroadcastBeatSheet } from "../scripts/audio-prism";
import type { EditorialSummaryReport } from "../scripts/compose-editorial";
import {
  assignLanes,
  buildOtioTimeline,
  loadOtioInputs,
  readReviewMarkers,
  runExportVerb,
  summarizeOtio,
  trackFrames,
  writeOtio,
  type OtioClip,
  type OtioExportInputs,
  type OtioTimeline,
  type OtioTrack
} from "../scripts/export-otio";

const FPS = 30;

function doc(): EpisodeDocument {
  return {
    id: "otio-ep",
    duration: 10,
    assets: { characters: [], props: [] },
    set: { templateId: "studio" } as EpisodeDocument["set"],
    shots: [
      { shotId: "s1", presetId: "establishing", startTime: 0, endTime: 4, cameraSubject: [0, 1, 0], chapterTitle: "Intro" },
      { shotId: "s2", presetId: "establishing", startTime: 4, endTime: 10, cameraSubject: [0, 1, 0], chapterTitle: "The turn", proofBeat: true } as EpisodeDocument["shots"][number]
    ],
    blocking: [],
    setDressing: [],
    worldState: { glowSpanSeconds: 6 },
    editorial: { composition: "DocMaster16x9", fps: FPS, aspectRatios: ["16:9"], overlays: [] },
    soundEvents: [
      { id: "f1", t: 1, sfx: "whoosh", source: "auto" },
      { id: "f2", t: 1.1, sfx: "pop", seed: 42, source: "manual" },
      { id: "f3", t: 6.5, sfx: "riser", source: "auto" },
      { id: "late", t: 99, sfx: "pop", source: "auto" }
    ]
  };
}

const line = (lineId: string, startSec: number, endSec: number): BroadcastBeatSheet["lines"][number] => ({
  lineId, speakerId: "narrator", text: `line ${lineId}`, audioFile: `dist/episodes/audio/lines/${lineId}.mp3`, startSec, endSec, durationSec: endSec - startSec,
  words: [], provider: "elevenlabs", voiceId: "v1", prismKey: "k", tier: "paid"
}) as BroadcastBeatSheet["lines"][number];

function inputs(root: string, overrides: Partial<OtioExportInputs> = {}): OtioExportInputs {
  const beatSheet = {
    schema: "aura3d.beat-sheet/1.0", episodeId: "otio-ep", generatedAt: "", dryRun: false, totalDurationSec: 10, totalCharacters: 30, estimatedCostUsd: 0,
    lines: [line("l1", 0.5, 3), line("l2", 3.5, 6), line("l3", 7, 9.5)],
    musicBedPath: join(root, "dist/episodes/audio/music/procedural-editorial_pulse.wav"),
    musicDurationSec: 10,
    provenance: { provider: "elevenlabs", prismKey: "k", tier: "paid", paidTierVerified: true, date: "" }
  } as BroadcastBeatSheet;
  const plateManifest = { schema: "aura3d.plate-manifest/1.1", aspect: "16:9", fps: FPS, width: 1920, height: 1080, durationSec: 10, frameCount: 300, videoMp4: "plate.mp4", backend: "webgpu", realGpuVerified: true } as unknown as Aura3DPlateManifest;
  const editorialSummary = {
    schema: "aura3d.editorial-summary/1.0", generatedAt: "", dryRun: false, documentPath: null, outDir: join(root, "dist/episodes/editorial"), passed: true,
    renders: [{ ratio: "16:9", ratioTag: "16x9", composition: "DocMaster16x9", outputPath: join(root, "dist/episodes/editorial/DocMaster16x9-16x9.mp4"), ffprobe: { durationSec: 10 } }]
  } as unknown as EditorialSummaryReport;
  return {
    doc: doc(),
    aspect: "16:9",
    outPath: join(root, "dist/episodes/export/otio-ep.otio"),
    plateManifest,
    plateManifestPath: join(root, "dist/episodes/scene/plate-manifest.json"),
    editorialSummary,
    beatSheet,
    reviewMarkers: [{ id: "r1", t: 5, axis: "story", blocking: true, note: "The turn lands too late" }, { id: "r2", t: 8, axis: "sound", blocking: false, note: "Bed a little hot" }],
    foleyDir: join(root, "dist/episodes/audio/foley"),
    baseDir: root,
    ...overrides
  };
}

const clips = (t: OtioTrack): OtioClip[] => t.children.filter((c): c is OtioClip => c.OTIO_SCHEMA === "Clip.2");
const byName = (tl: OtioTimeline, name: string): OtioTrack => tl.tracks.children.find((t) => t.name === name)!;

describe("buildOtioTimeline", () => {
  const root = "/proj";
  const tl = buildOtioTimeline(inputs(root));

  it("writes Timeline.1 → Stack.1 → Track.1 with the five track roles in order", () => {
    expect(tl.OTIO_SCHEMA).toBe("Timeline.1");
    expect(tl.tracks.OTIO_SCHEMA).toBe("Stack.1");
    expect(tl.global_start_time).toEqual({ OTIO_SCHEMA: "RationalTime.1", rate: FPS, value: 0 });
    expect(tl.tracks.children.map((t) => [t.name, t.kind])).toEqual([
      ["Plate", "Video"], ["Editorial", "Video"], ["Narration", "Audio"], ["Music bed", "Audio"], ["Foley", "Audio"], ["Foley 2", "Audio"]
    ]);
    for (const t of tl.tracks.children) expect(t.OTIO_SCHEMA).toBe("Track.1");
  });

  it("every track sums to the episode duration in frames at the episode fps", () => {
    for (const t of tl.tracks.children) {
      expect(trackFrames(t), t.name).toBe(300);
      for (const child of t.children) {
        expect(child.source_range.OTIO_SCHEMA).toBe("TimeRange.1");
        expect(child.source_range.duration.rate).toBe(FPS);
        expect(Number.isInteger(child.source_range.duration.value)).toBe(true);
        expect(child.source_range.duration.value).toBeGreaterThan(0);
      }
    }
  });

  it("places video clips with relative ExternalReference.1 paths", () => {
    const [plate] = clips(byName(tl, "Plate"));
    expect(plate!.media_references.DEFAULT_MEDIA).toMatchObject({ OTIO_SCHEMA: "ExternalReference.1", target_url: "../scene/plate.mp4" });
    expect(plate!.source_range.duration.value).toBe(300);
    const [ed] = clips(byName(tl, "Editorial"));
    expect(ed!.media_references.DEFAULT_MEDIA.target_url).toBe("../editorial/DocMaster16x9-16x9.mp4");
  });

  it("one narration clip per beat-sheet line with gaps between", () => {
    const narration = byName(tl, "Narration");
    const c = clips(narration);
    expect(c.map((x) => x.name)).toEqual(["l1", "l2", "l3"]);
    expect(c[0]!.media_references.DEFAULT_MEDIA.target_url).toBe("../audio/lines/l1.mp3");
    expect(c[1]!.source_range.duration.value).toBe(75);
    expect(narration.children.map((x) => x.OTIO_SCHEMA)).toEqual(["Gap.1", "Clip.2", "Gap.1", "Clip.2", "Gap.1", "Clip.2", "Gap.1"]);
    expect(narration.children[0]!.source_range.duration.value).toBe(15);
  });

  it("music bed spans the episode", () => {
    const [bed] = clips(byName(tl, "Music bed"));
    expect(bed!.media_references.DEFAULT_MEDIA.target_url).toBe("../audio/music/procedural-editorial_pulse.wav");
    expect(bed!.source_range.duration.value).toBe(300);
  });

  it("one Foley clip per in-range sound event, overlaps spill to a second lane, <sfx>-<seed>.wav", () => {
    const lane1 = clips(byName(tl, "Foley"));
    const lane2 = clips(byName(tl, "Foley 2"));
    expect([...lane1, ...lane2].map((c) => c.name).sort()).toEqual(["f1", "f2", "f3"]);
    expect(lane2.map((c) => c.name)).toEqual(["f2"]);
    const f1 = lane1.find((c) => c.name === "f1")!;
    expect(f1.media_references.DEFAULT_MEDIA.target_url).toBe(`../audio/foley/whoosh-${hashSeed("f1")}.wav`);
    expect(f1.source_range.duration.value).toBe(Math.round(SFX_DURATION_SEC.whoosh * FPS));
    expect(lane2[0]!.media_references.DEFAULT_MEDIA.target_url).toBe("../audio/foley/pop-42.wav");
  });

  it("chapter, proof beat and review markers as Marker.2 on the stack", () => {
    const m = tl.tracks.markers;
    expect(m.every((x) => x.OTIO_SCHEMA === "Marker.2")).toBe(true);
    expect(m.map((x) => [x.color, x.marked_range.start_time.value])).toEqual([
      ["GREEN", 0], ["GREEN", 120], ["ORANGE", 120], ["RED", 150], ["YELLOW", 240]
    ]);
    const proof = m.find((x) => x.color === "ORANGE")!;
    expect(proof.marked_range.duration.value).toBe(180);
    expect(m.find((x) => x.color === "RED")!.comment).toBe("The turn lands too late");
  });

  it("missing inputs leave gap-only tracks and still sum to the duration", () => {
    const bare = buildOtioTimeline(inputs(root, { plateManifest: null, editorialSummary: null, beatSheet: null, reviewMarkers: [], doc: { ...doc(), soundEvents: [] } }));
    expect(bare.tracks.children.map((t) => t.name)).toEqual(["Plate", "Editorial", "Narration", "Music bed", "Foley"]);
    for (const t of bare.tracks.children) {
      expect(clips(t)).toHaveLength(0);
      expect(trackFrames(t)).toBe(300);
    }
  });

  it("clamps clips that run past the end", () => {
    const tl2 = buildOtioTimeline(inputs(root, { beatSheet: { ...inputs(root).beatSheet!, lines: [line("long", 8, 14)] } }));
    const narration = byName(tl2, "Narration");
    expect(clips(narration)[0]!.source_range.duration.value).toBe(60);
    expect(trackFrames(narration)).toBe(300);
  });

  it("assignLanes keeps each lane non-overlapping", () => {
    const lanes = assignLanes([{ name: "a", path: "", start: 0, frames: 10 }, { name: "b", path: "", start: 5, frames: 10 }, { name: "c", path: "", start: 10, frames: 2 }]);
    expect(lanes.map((l) => l.map((x) => x.name))).toEqual([["a", "c"], ["b"]]);
  });
});

describe("writeOtio / loadOtioInputs / runExportVerb", () => {
  const saved = process.env.AURA_DOCUMENT;
  afterEach(() => {
    if (saved === undefined) delete process.env.AURA_DOCUMENT;
    else process.env.AURA_DOCUMENT = saved;
  });

  it("round-trips through JSON with clip counts and durations", () => {
    const root = mkdtempSync(join(tmpdir(), "otio-"));
    const { path, summary } = writeOtio(inputs(root));
    const again = summarizeOtio(readFileSync(path, "utf8"));
    expect(again).toEqual(summary);
    expect(summary.fps).toBe(FPS);
    expect(summary.durationFrames).toBe(300);
    expect(summary.markers).toBe(5);
    expect(summary.tracks.map((t) => t.clips)).toEqual([1, 1, 3, 1, 2, 1]);
    expect(() => summarizeOtio("{}")).toThrow(/Timeline\.1/);
  });

  it("reads plate manifest, editorial summary, beat sheet and review from the project tree", () => {
    const root = mkdtempSync(join(tmpdir(), "otio-tree-"));
    const ep = join(root, "dist/episodes");
    for (const d of ["scene", "editorial", "audio", "review", "proof"]) mkdirSync(join(ep, d), { recursive: true });
    const base = inputs(root);
    writeFileSync(join(ep, "scene/plate-manifest-16x9.json"), JSON.stringify(base.plateManifest));
    writeFileSync(join(ep, "editorial/editorial-summary.json"), JSON.stringify(base.editorialSummary));
    writeFileSync(join(ep, "audio/beat-sheet.json"), JSON.stringify(base.beatSheet));
    writeFileSync(join(ep, "review/review.json"), JSON.stringify({ objections: [{ axis: "picture", t: 2, severity: "major", note: "flat" }] }));
    writeFileSync(join(ep, "proof/proof.json"), JSON.stringify({ range: [3, 7], mp4: "proof.mp4" }));
    const loaded = loadOtioInputs({ doc: doc(), templateDir: root });
    expect(loaded.aspect).toBe("16:9");
    expect(loaded.outPath).toBe(join(ep, "export/otio-ep-16x9.otio"));
    expect(loaded.plateManifestPath).toBe(join(ep, "scene/plate-manifest-16x9.json"));
    expect(loaded.reviewMarkers).toEqual([{ id: "objection-1", t: 2, axis: "picture", blocking: true, note: "flat" }]);
    expect(loaded.proof).toEqual({ range: [3, 7], mp4: "proof.mp4" });
    const tl = buildOtioTimeline(loaded);
    expect(clips(byName(tl, "Plate"))[0]!.media_references.DEFAULT_MEDIA.target_url).toBe("../scene/plate.mp4");
    expect(tl.tracks.markers.find((m) => m.color === "ORANGE")!.marked_range.duration.value).toBe(120);
  });

  it("prefers P3-WP-3 markers in review.json", () => {
    const root = mkdtempSync(join(tmpdir(), "otio-review-"));
    const p = join(root, "review.json");
    writeFileSync(p, JSON.stringify({ markers: [{ id: "m1", t: 4, axis: "story", blocking: true, note: "cut" }], objections: [{ t: 1, note: "x" }] }));
    expect(readReviewMarkers(p)).toEqual([{ id: "m1", t: 4, axis: "story", blocking: true, note: "cut" }]);
    expect(readReviewMarkers(join(root, "none.json"))).toEqual([]);
  });

  it("scene export --otio writes the file from AURA_DOCUMENT", async () => {
    const root = mkdtempSync(join(tmpdir(), "otio-cli-"));
    const docPath = join(root, "doc.json");
    writeFileSync(docPath, JSON.stringify(doc()));
    process.env.AURA_DOCUMENT = docPath;
    const out = join(root, "out.otio");
    expect(await runExportVerb(["--otio", "--out", out, "--json"])).toBe(0);
    const summary = summarizeOtio(readFileSync(out, "utf8"));
    expect(summary.durationFrames).toBe(300);
    expect(await runExportVerb([])).toBe(1);
    expect(await runExportVerb(["--otio", "--aspect", "4:3"])).toBe(1);
  });
});
