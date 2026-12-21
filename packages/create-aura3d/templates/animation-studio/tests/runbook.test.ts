import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EpisodeDocument, ShotSpec } from "../src/episode-document";
import { pilotBlackHoleShortDocument } from "../src/examples/pilot-black-hole-short";
import {
  analyzeSlideshowRisk,
  computeRunbookStatus,
  DEFAULT_RUNBOOK,
  formatRunbookStatus,
  markRunbookStage,
  matchArtifacts,
  RUNBOOK_STAGES
} from "../src/runbook";
import { evaluateSlideshowRiskGate, summarizeCostLedger } from "../scripts/qc-broadcast";
import { runStatus, runStatusVerb } from "../scripts/runbook-cli";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const base = (): EpisodeDocument => clone(pilotBlackHoleShortDocument);

/** Freeze every camera (rail from === to, no aim/zoom change) and drop overlays/3D beats. */
function stillDoc(): EpisodeDocument {
  const doc = base();
  const shots: ShotSpec[] = doc.shots.map((s) => ({
    ...s,
    cameraRail: { from: s.cameraRail!.from, to: s.cameraRail!.from, lookAtFrom: s.cameraSubject, lookAtTo: s.cameraSubject },
    cameraPortrait: undefined
  }));
  return { ...doc, shots, editorial: { ...doc.editorial!, aspectRatios: ["16:9"], overlays: [] }, explainer3d: [] };
}

describe("runbook spec", () => {
  it("has the seven default stages in order with artifact patterns", () => {
    expect(DEFAULT_RUNBOOK.map((s) => s.stage)).toEqual([...RUNBOOK_STAGES]);
    expect(RUNBOOK_STAGES).toEqual(["brief", "storyboard", "proof", "render", "compose", "review", "publish"]);
    const produced = DEFAULT_RUNBOOK.flatMap((s) => s.produces);
    for (const p of [
      "dist/scene/working.document.json",
      "dist/episodes/proof/proof.json",
      "dist/episodes/scene/plate-manifest*.json",
      "dist/episodes/editorial/editorial-summary.json",
      "dist/episodes/review/*.json"
    ]) {
      expect(produced).toContain(p);
    }
    expect(DEFAULT_RUNBOOK.find((s) => s.stage === "publish")!.requires).toContain("dist/episodes/broadcast/qc.json");
  });

  it("matches * within one path segment", () => {
    const files = ["dist/episodes/scene/plate-manifest-16x9.json", "dist/episodes/scene/plate-manifest.json", "dist/episodes/scene/a/plate-manifest.json"];
    expect(matchArtifacts("dist/episodes/scene/plate-manifest*.json", files)).toEqual(files.slice(0, 2).sort());
  });
});

describe("runbook status", () => {
  const files = (...f: string[]) => f;

  it("no document → brief stage with the `new` command", () => {
    const s = computeRunbookStatus({ files: [], doc: null });
    expect(s.current).toBe("brief");
    expect(s.missing).toEqual(["dist/scene/working.document.json"]);
    expect(s.nextCommand).toContain("scene new");
  });

  it("walks the stages as artifacts appear", () => {
    const doc = base();
    const json: Record<string, unknown> = {
      "dist/episodes/proof/proof.json": { realGpuVerified: true },
      "dist/episodes/scene/plate-manifest-9x16.json": { realGpuVerified: true },
      "dist/episodes/review/review.json": { approved: true },
      "dist/episodes/broadcast/qc.json": { passed: true }
    };
    const readJson = (p: string) => json[p] ?? null;
    const steps: [string[], string | null][] = [
      [files("dist/scene/working.document.json"), "proof"],
      [files("dist/scene/working.document.json", "dist/episodes/proof/proof.json"), "render"],
      [files("dist/scene/working.document.json", "dist/episodes/proof/proof.json", "dist/episodes/scene/plate-manifest-9x16.json"), "compose"],
      [
        files("dist/scene/working.document.json", "dist/episodes/proof/proof.json", "dist/episodes/scene/plate-manifest-9x16.json", "dist/episodes/editorial/editorial-summary.json"),
        "review"
      ],
      [
        files(
          "dist/scene/working.document.json",
          "dist/episodes/proof/proof.json",
          "dist/episodes/scene/plate-manifest-9x16.json",
          "dist/episodes/editorial/editorial-summary.json",
          "dist/episodes/review/review.json"
        ),
        "publish"
      ],
      [
        files(
          "dist/scene/working.document.json",
          "dist/episodes/proof/proof.json",
          "dist/episodes/scene/plate-manifest-9x16.json",
          "dist/episodes/editorial/editorial-summary.json",
          "dist/episodes/review/review.json",
          "dist/episodes/broadcast/qc.json",
          "dist/episodes/broadcast/youtube-manifest.json"
        ),
        null
      ]
    ];
    for (const [f, expected] of steps) {
      const s = computeRunbookStatus({ files: f, doc, readJson });
      expect(s.current, f.join(" ")).toBe(expected);
    }
  });

  it("success criteria: an unverified proof or failing QC keeps the stage open", () => {
    const doc = base();
    const s = computeRunbookStatus({
      files: ["dist/scene/working.document.json", "dist/episodes/proof/proof.json"],
      doc,
      readJson: () => ({ realGpuVerified: false })
    });
    expect(s.current).toBe("proof");
    expect(s.failedCriteria).toEqual(["proof.json is not real-GPU verified"]);
    expect(formatRunbookStatus(s)).toContain("not met: proof.json is not real-GPU verified");
  });

  it("a storyboard that would play as a slideshow blocks the storyboard stage", () => {
    const s = computeRunbookStatus({ files: ["dist/scene/working.document.json"], doc: { ...stillDoc(), editorial: { ...stillDoc().editorial!, overlays: [{ id: "o", startSec: 0, endSec: 1, kind: "title", headline: "x" }] } } });
    expect(s.current).toBe("storyboard");
    expect(s.failedCriteria[0]).toMatch(/slideshowRisk/);
  });

  it("markRunbookStage keeps stage order and is pure", () => {
    const doc = base();
    const a = markRunbookStage(doc, "render", { at: "t1" });
    const b = markRunbookStage(a, "brief", { at: "t2", note: "from prompt" });
    expect(doc.runbookState).toBeUndefined();
    expect(b.runbookState).toEqual({ completed: ["brief", "render"], updatedAt: "t2", notes: { brief: "from prompt" } });
  });
});

describe("slideshow risk", () => {
  it("the moving pilot is not flagged", () => {
    const r = analyzeSlideshowRisk(base(), "9:16");
    expect(r.flaggedFraction).toBe(0);
    expect(r.failed).toBe(false);
  });

  it("static cameras with no 3D, no walking and ≤ 1 overlay are flagged; > 30% fails", () => {
    const r = analyzeSlideshowRisk(stillDoc(), "16:9");
    expect(r.shots.every((s) => s.flagged)).toBe(true);
    expect(r.flaggedFraction).toBe(1);
    expect(r.failed).toBe(true);
  });

  it("each escape hatch un-flags a shot: rail move, 3D beat, character motion, two overlays", () => {
    const doc = stillDoc();
    const s0 = doc.shots[0]!;
    const moved: EpisodeDocument = { ...doc, shots: [{ ...s0, cameraRail: { from: s0.cameraRail!.from, to: [s0.cameraRail!.from[0] + 1, s0.cameraRail!.from[1], s0.cameraRail!.from[2]], lookAtFrom: s0.cameraSubject, lookAtTo: s0.cameraSubject } }, ...doc.shots.slice(1)] };
    expect(analyzeSlideshowRisk(moved, "16:9").shots[0]!.flagged).toBe(false);
    // A 1 cm move on a ~12 m subject distance is still a still.
    const nudged: EpisodeDocument = { ...doc, shots: [{ ...s0, cameraRail: { ...s0.cameraRail!, to: [s0.cameraRail!.from[0] + 0.01, s0.cameraRail!.from[1], s0.cameraRail!.from[2]] } }, ...doc.shots.slice(1)] };
    expect(analyzeSlideshowRisk(nudged, "16:9").shots[0]!.flagged).toBe(true);

    const with3d: EpisodeDocument = { ...doc, explainer3d: [{ id: "b", kind: "chain-reaction", startSec: s0.startTime, endSec: s0.endTime, params: { kind: "chain-reaction", pieces: 8, path: "line", spacing: 0.3, pieceSize: [0.1, 0.5, 0.2], triggerAtSec: 0.2 } }] };
    expect(analyzeSlideshowRisk(with3d, "16:9").shots[0]!.flagged).toBe(false);

    const walking: EpisodeDocument = {
      ...doc,
      blocking: [{ characterId: "c", shots: [{ shotId: s0.shotId, clip: "walk", waypoints: [{ time: 0, position: [0, 0, 0], yaw: 0 }, { time: 2, position: [0.5, 0, 0], yaw: 0 }] }] }]
    };
    expect(analyzeSlideshowRisk(walking, "16:9").shots[0]!.flagged).toBe(false);
    const shuffling: EpisodeDocument = {
      ...doc,
      blocking: [{ characterId: "c", shots: [{ shotId: s0.shotId, clip: "idle", waypoints: [{ time: 0, position: [0, 0, 0], yaw: 0 }, { time: 2, position: [0.05, 0, 0], yaw: 0 }] }] }]
    };
    expect(analyzeSlideshowRisk(shuffling, "16:9").shots[0]!.flagged).toBe(true);

    const twoCards: EpisodeDocument = {
      ...doc,
      editorial: {
        ...doc.editorial!,
        overlays: [
          { id: "a", startSec: s0.startTime, endSec: s0.endTime, kind: "callout", headline: "a" },
          { id: "b", startSec: s0.startTime, endSec: s0.endTime, kind: "highlighter", headline: "b" }
        ]
      }
    };
    expect(analyzeSlideshowRisk(twoCards, "16:9").shots[0]!.flagged).toBe(false);
  });

  it("QC gate 11: blocking at final, advisory in preview", () => {
    const final = evaluateSlideshowRiskGate(stillDoc());
    expect(final.passed).toBe(false);
    expect(final.risky).toBe(true);
    expect(final.reason).toMatch(/static/);
    const preview = evaluateSlideshowRiskGate(stillDoc(), { allowPreview: true });
    expect(preview.passed).toBe(true);
    expect(preview.advisory).toBe(true);
    expect(preview.risky).toBe(true);
    expect(evaluateSlideshowRiskGate(base()).passed).toBe(true);
  });
});

describe("QC cost section", () => {
  it("summarizes the ledger into totalUsd + byRoute", () => {
    const s = summarizeCostLedger(
      {
        entries: [
          { at: "a", route: "tts/cartesia", purpose: "narration", usd: 0.12, estimated: false },
          { at: "b", route: "llm/chat", purpose: "storyboard", usd: 0.004, estimated: true },
          { at: "c", route: "tts/cartesia", purpose: "retake", usd: 0.03, estimated: false },
          { at: "d", route: "x", purpose: "bad", usd: "free" }
        ]
      },
      "/tmp/ledger.json"
    );
    expect(s).toEqual({ ledgerPath: "/tmp/ledger.json", totalUsd: 0.154, byRoute: { "llm/chat": 0.004, "tts/cartesia": 0.15 }, entries: 3, estimatedUsd: 0.004 });
    expect(summarizeCostLedger({ nope: true }, "x")).toBeNull();
  });
});

describe("scene status CLI", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
    vi.restoreAllMocks();
  });

  it("reads the project dist/ tree and reports stage + next command", async () => {
    dir = mkdtempSync(join(tmpdir(), "aura3d-status-"));
    const put = (rel: string, v: unknown) => {
      mkdirSync(dirname(join(dir!, rel)), { recursive: true });
      writeFileSync(join(dir!, rel), JSON.stringify(v));
    };
    put("dist/scene/working.document.json", base());
    put("dist/episodes/proof/proof.json", { realGpuVerified: true });
    const s = runStatus({ projectDir: dir, documentPath: join(dir, "dist/scene/working.document.json") });
    expect(s.current).toBe("render");
    expect(s.missing).toEqual(["dist/episodes/scene/plate-manifest*.json"]);
    expect(s.nextCommand).toContain("scene render");

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await runStatusVerb(["--project", dir, "--document", join(dir, "dist/scene/working.document.json"), "--json"])).toBe(0);
    expect(JSON.parse(String(logSpy.mock.calls.at(-1)?.[0])).current).toBe("render");
    expect(await runStatusVerb(["--project", dir, "--document", join(dir, "dist/scene/working.document.json")])).toBe(0);
    expect(String(logSpy.mock.calls.at(-1)?.[0])).toContain("next: pnpm scene render");
  });
});
