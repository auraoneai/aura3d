import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeApproval,
  planContactSheets,
  deriveMarkers,
  findApprovedReview,
  parseReviewArgs,
  parseReviewResponse,
  planAudioWindows,
  planReviewFrames,
  REVIEW_FRAME_CAP,
  reviewResponseSchema,
  runReview,
  runReviewFixLoop,
  sha256File,
  type ReviewMediaRunner,
  type ReviewReport
} from "../scripts/review";
import { buildYouTubeReleaseManifest, checkPublishReview } from "../scripts/publish-youtube";
import { createCostRecorder, readLedger } from "../src/cost-ledger";

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "aura3d-review-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Coverage planning
// ---------------------------------------------------------------------------
describe("coverage planning", () => {
  it("samples every boundary ±0.5 s at source cadence and every 0.5 s elsewhere", () => {
    const p = planReviewFrames({ durationSec: 10, sourceFps: 30, shotBoundaries: [4] });
    const inWin = p.times.filter((t) => t >= 3.5 && t <= 4.5);
    expect(inWin.length).toBe(31); // 30 fps × 1 s window, inclusive
    expect(p.times).toContain(4);
    expect(p.times).toContain(3.967); // last frame before the cut
    const outside = p.times.filter((t) => t < 3.5 || t > 4.5);
    for (let i = 1; i < outside.length; i += 1) {
      const gap = outside[i]! - outside[i - 1]!;
      if (outside[i - 1]! < 3.5 && outside[i]! > 4.5) continue;
      expect(gap).toBeLessThanOrEqual(0.5 + 1e-6);
    }
    expect(p.times[0]).toBe(0);
    expect(p.times[p.times.length - 1]).toBeLessThan(10);
    expect(p.dropped).toBe(0);
  });

  it("caps at 240 frames keeping boundary essentials", () => {
    const boundaries = Array.from({ length: 40 }, (_, i) => 5 + i * 5);
    const p = planReviewFrames({ durationSec: 210, sourceFps: 60, shotBoundaries: boundaries });
    expect(p.times.length).toBeLessThanOrEqual(REVIEW_FRAME_CAP);
    expect(p.dropped).toBeGreaterThan(0);
    for (const b of boundaries) {
      expect(p.times).toContain(b);
      expect(p.times).toContain(b - 0.5);
      expect(p.times).toContain(b + 0.5);
    }
  });

  it("hook mode only samples the first 3 s", () => {
    const p = planReviewFrames({ durationSec: 60, sourceFps: 30, shotBoundaries: [2, 10], windowEndSec: 3, stepSec: 0.25 });
    expect(p.times.every((t) => t < 3)).toBe(true);
    expect(p.times).toContain(2);
  });

  it("audio windows are contiguous, ≤ 30 s, and cover the duration", () => {
    const w = planAudioWindows(75);
    expect(w).toEqual([[0, 25], [25, 50], [50, 75]]);
    expect(planAudioWindows(12)).toEqual([[0, 12]]);
    expect(planAudioWindows(0)).toEqual([]);
    const odd = planAudioWindows(61.7);
    expect(odd[0]![0]).toBe(0);
    expect(odd[odd.length - 1]![1]).toBe(61.7);
    for (let i = 1; i < odd.length; i += 1) expect(odd[i]![0]).toBe(odd[i - 1]![1]);
    expect(odd.every(([a, b]) => b - a <= 30)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Verdict aggregation + markers
// ---------------------------------------------------------------------------
describe("verdict aggregation", () => {
  const all = ["story", "picture", "performance", "sound"] as const;
  const keep = { story: "KEEP", picture: "KEEP", performance: "KEEP", sound: "KEEP" } as const;
  it("approves only all-KEEP, no major objection and firstWord ship", () => {
    expect(computeApproval({ verdicts: keep, applicableAxes: all, objections: [], firstWord: "ship" })).toBe(true);
    expect(computeApproval({ verdicts: keep, applicableAxes: all, objections: [], firstWord: "fix" })).toBe(false);
    expect(computeApproval({ verdicts: { ...keep, sound: "REVISE" }, applicableAxes: all, objections: [], firstWord: "ship" })).toBe(false);
    expect(computeApproval({ verdicts: keep, applicableAxes: all, objections: [{ axis: "picture", t: 1, severity: "major", note: "x" }], firstWord: "ship" })).toBe(false);
    expect(computeApproval({ verdicts: keep, applicableAxes: all, objections: [{ axis: "picture", t: 1, severity: "minor", note: "x" }], firstWord: "ship" })).toBe(true);
    // sound absent but applicable → not approved; not applicable (verified silent) → approved
    const { sound: _s, ...noSound } = keep;
    expect(computeApproval({ verdicts: noSound, applicableAxes: all, objections: [], firstWord: "ship" })).toBe(false);
    expect(computeApproval({ verdicts: noSound, applicableAxes: ["story", "picture", "performance"], objections: [], firstWord: "ship" })).toBe(true);
  });

  it("derives one marker per objection with the blocking rule", () => {
    const m = deriveMarkers(
      [
        { axis: "picture", t: 2, severity: "minor", note: "soft focus" },
        { axis: "story", t: 5, severity: "minor", note: "unclear claim" },
        { axis: "sound", t: 7, severity: "major", note: "clipping" }
      ],
      { story: "REVISE", picture: "KEEP", performance: "KEEP", sound: "REVISE" },
      [{ id: "clip", t: 7.1, axis: "sound", blocking: true, note: "model note" }, { id: "extra", t: 9, axis: "performance", blocking: false, note: "stiff wave" }]
    );
    expect(m.map((x) => [x.id, x.blocking])).toEqual([
      ["m1", false],
      ["m2", true],
      ["clip", true],
      ["extra", false]
    ]);
  });
});

// ---------------------------------------------------------------------------
// Schema validation
// ---------------------------------------------------------------------------
function reply(over: Record<string, unknown> = {}, pass: "cold" | "informed" = "cold"): string {
  return JSON.stringify({
    firstWord: "ship",
    ...(pass === "cold" ? { firstImpression: "A crisp explainer about rings." } : {}),
    verdicts: { story: "KEEP", picture: "KEEP", performance: "KEEP", sound: "KEEP" },
    findings: [{ rank: 1, axis: "picture", t: 1.5, note: "Strong opening composition." }],
    mustNotDilute: ["the ring reveal at 2 s"],
    objections: [],
    markers: [],
    strongestMoment: { t: 2, why: "ring reveal" },
    ...over
  });
}

describe("response schema", () => {
  const ctx = { pass: "cold" as const, axes: ["story", "picture", "performance", "sound"] as const, durationSec: 10 };
  it("accepts a valid cold reply and ranks findings", () => {
    const r = parseReviewResponse(
      "```json\n" + reply({ findings: [{ rank: 2, axis: "story", t: null, note: "b" }, { rank: 1, axis: "picture", t: 3, note: "a" }] }) + "\n```",
      ctx
    );
    expect(r.firstWord).toBe("ship");
    expect(r.findings.map((f) => [f.rank, f.note])).toEqual([[1, "a"], [2, "b"]]);
  });

  it("rejects missing firstImpression, bad verdicts, > 8 findings, out-of-range t", () => {
    expect(() => parseReviewResponse(reply({ firstImpression: undefined }), ctx)).toThrow(/firstImpression/);
    expect(() => parseReviewResponse(reply({ verdicts: { story: "GOOD" } }), ctx)).toThrow(/verdicts.story/);
    expect(() => parseReviewResponse(reply({ findings: Array.from({ length: 9 }, (_, i) => ({ rank: i + 1, axis: "story", t: 1, note: "n" })) }), ctx)).toThrow(/max 8/);
    expect(() => parseReviewResponse(reply({ objections: [{ axis: "story", t: 99, severity: "minor", note: "n" }] }), ctx)).toThrow(/outside/);
    expect(() => parseReviewResponse("not json", ctx)).toThrow(/not a JSON object/);
  });

  it("schema requires firstImpression only on the cold pass and drops absent axes", () => {
    expect((reviewResponseSchema("cold", ["story"]) as { required: string[] }).required).toContain("firstImpression");
    expect((reviewResponseSchema("informed", ["story"]) as { required: string[] }).required).not.toContain("firstImpression");
    const s = reviewResponseSchema("cold", ["story", "picture"]) as { properties: { verdicts: { required: string[] } } };
    expect(s.properties.verdicts.required).toEqual(["story", "picture"]);
  });
});

// ---------------------------------------------------------------------------
// runReview with injected ffmpeg + Prism
// ---------------------------------------------------------------------------
interface Harness {
  readonly root: string;
  readonly video: string;
  readonly media: ReviewMediaRunner & { frames: number[]; audio: [number, number][]; sheets: number[] };
}

function harness(opts: { hasAudio?: boolean; maxDb?: number | null; durationSec?: number } = {}): Harness {
  const root = tmp();
  mkdirSync(join(root, "dist", "scene"), { recursive: true });
  writeFileSync(
    join(root, "dist", "scene", "working.document.json"),
    JSON.stringify({ id: "ep", duration: 10, shots: [{ startTime: 0 }, { startTime: 4 }], dialogue: { lines: [{ text: "Rings over Earth." }] }, youtube: { title: "Rings" } })
  );
  const video = join(root, "episode-master.mp4");
  writeFileSync(video, Buffer.from("synthetic-mp4-v1"));
  const frames: number[] = [];
  const audio: [number, number][] = [];
  const media = {
    frames,
    audio,
    async probe() {
      return { durationSec: opts.durationSec ?? 10, fps: 30, hasAudio: opts.hasAudio ?? true };
    },
    async extractFrame(_v: string, t: number, out: string, width: number) {
      expect(width).toBe(768);
      frames.push(t);
      writeFileSync(out, Buffer.from([0xff, 0xd8, 0xff, Math.round(t * 10) & 0xff]));
    },
    async extractAudio(_v: string, s: number, d: number, out: string) {
      audio.push([s, s + d]);
      writeFileSync(out, Buffer.from("ID3audio"));
    },
    async maxVolumeDb() {
      return opts.maxDb === undefined ? -3 : opts.maxDb;
    },
    sheets: [] as number[],
    async tileFrames(paths: readonly string[], out: string, cols: number) {
      expect(cols).toBe(6);
      media.sheets.push(paths.length);
      writeFileSync(out, Buffer.from([0xff, 0xd8, 0xff, paths.length & 0xff]));
    }
  };
  return { root, video, media };
}

type FetchCall = { url: string; body: { model: string; messages: { role: string; content: unknown }[]; response_format: { json_schema: { schema: { required: string[] } } } }; auth: string };

function fakePrism(replies: (string | { status: number; body: string })[], calls: FetchCall[]): typeof fetch {
  return (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization! });
    const r = replies.shift();
    if (r === undefined) throw new Error("unexpected Prism call");
    if (typeof r !== "string") return new Response(r.body, { status: r.status });
    return new Response(JSON.stringify({ choices: [{ message: { content: r } }], usage: { prompt_tokens: 50_000, completion_tokens: 1_000 } }), { status: 200 });
  }) as unknown as typeof fetch;
}

const ENV = { PRISM_API_KEY: "sk-secret-123", PRISM_BASE_URL: "https://prism.test" } as NodeJS.ProcessEnv;

describe("runReview", () => {
  it("cold pass sends only media + duration, writes <sha>.json, history and markers", async () => {
    const h = harness();
    const calls: FetchCall[] = [];
    const r = await runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([reply()], calls), env: ENV });
    const sha = sha256File(h.video);
    expect(r.report.fileSha256).toBe(sha);
    expect(r.report.reviewer).toMatchObject({ model: "gemini-4-neon", route: "prism", pass: "cold" });
    expect(r.report.approved).toBe(true);
    expect(r.reportPath).toBe(join(h.root, "dist", "episodes", "review", `${sha}.json`));
    expect(existsSync(join(h.root, "dist", "episodes", "review", "review-history.json"))).toBe(true);
    expect(JSON.parse(readFileSync(r.markersPath, "utf8"))).toMatchObject({ reviewMarkers: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://prism.test/v1/chat/completions");
    expect(calls[0]!.auth).toBe("Bearer sk-secret-123");
    const userParts = calls[0]!.body.messages[1]!.content as { type: string; text?: string }[];
    expect(userParts.some((p) => p.type === "input_audio")).toBe(true);
    // Prism forwards ≤ 8 images: every sampled frame is packed into ≤ 8 contact sheets.
    expect(userParts.filter((p) => p.type === "image_url")).toHaveLength(8);
    expect(r.report.coverage.contactSheets).toBe(8);
    expect(h.media.sheets.reduce((a, n) => a + n, 0)).toBe(r.report.coverage.framesSampled);
    expect(userParts.filter((p) => p.type === "text" && /^sheet \d\/8/.test(p.text ?? ""))).toHaveLength(8);
    expect(JSON.stringify(calls[0]!.body)).not.toMatch(/Rings over Earth|Brief and script/);
    // boundary window at 4 s sampled at 30 fps
    expect(h.media.frames.filter((t) => t >= 3.5 && t <= 4.5).length).toBe(31);
    expect(h.media.audio).toEqual([[0, 10]]);
    // cost ledger
    const ledger = readLedger(join(h.root, "dist", "episodes", "cost", "ledger.json"));
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ route: "prism/review", estimated: false, usd: 0.825 });
    expect(JSON.stringify(r.report)).not.toContain("sk-secret-123");
  });

  it("informed pass requires the cold report and includes brief + cold report", async () => {
    const h = harness();
    const calls: FetchCall[] = [];
    await expect(runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([], calls), env: ENV, pass: "informed" })).rejects.toThrow(/cold review of this exact file first/);
    await runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([reply()], calls), env: ENV });
    const r = await runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([reply({}, "informed")], calls), env: ENV, pass: "informed", model: "custom/model" });
    expect(r.report.reviewer.pass).toBe("informed");
    expect(r.report.reviewer.label).toMatch(/^informed/);
    expect(r.report.reviewer.model).toBe("custom/model");
    expect(r.report.firstImpression).toBe("A crisp explainer about rings.");
    const body = JSON.stringify(calls[calls.length - 1]!.body);
    expect(body).toContain("Rings over Earth.");
    expect(body).toContain("Cold report");
    expect(calls[calls.length - 1]!.body.response_format.json_schema.schema.required).not.toContain("firstImpression");
  });

  it("PRISM_REVIEW_MODEL overrides the default model", async () => {
    const h = harness();
    const calls: FetchCall[] = [];
    const r = await runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([reply()], calls), env: { ...ENV, PRISM_REVIEW_MODEL: "acct/other" } });
    expect(r.report.reviewer.model).toBe("acct/other");
    expect(calls[0]!.body.model).toBe("acct/other");
  });

  it("retries once with a schema reminder on invalid JSON, then fails without writing", async () => {
    const h = harness();
    const calls: FetchCall[] = [];
    const ok = await runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism(["{oops", reply()], calls), env: ENV });
    expect(ok.report.attempts).toBe(2);
    const reminder = calls[1]!.body.messages[calls[1]!.body.messages.length - 1]!.content as string;
    expect(reminder).toMatch(/did not match the required JSON schema/);

    const h2 = harness();
    await expect(runReview({ templateRoot: h2.root, videoPath: h2.video, media: h2.media, fetchImpl: fakePrism(["{oops", '{"firstWord":"maybe"}'], []), env: ENV })).rejects.toThrow(/invalid JSON twice/);
    expect(existsSync(join(h2.root, "dist", "episodes", "review"))).toBe(false);
  });

  it("gateway rejecting audio → re-sent without audio, sound verdict absent, gap recorded, not approved", async () => {
    const h = harness();
    const calls: FetchCall[] = [];
    const noSound = reply({ verdicts: { story: "KEEP", picture: "KEEP", performance: "KEEP" } });
    const r = await runReview({
      templateRoot: h.root,
      videoPath: h.video,
      media: h.media,
      fetchImpl: fakePrism([{ status: 400, body: '{"error":"input_audio content is not supported by this model"}' }, noSound], calls),
      env: ENV
    });
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1]!.body.messages)).not.toContain("input_audio");
    expect(r.report.verdicts.sound).toBeUndefined();
    expect(r.report.coverage.gaps.join(" ")).toMatch(/rejected audio input/);
    expect(r.report.coverage.audioWindowsSec).toEqual([]);
    expect(r.report.approved).toBe(false);
    // the rejected request is not billed
    expect(readLedger(join(h.root, "dist", "episodes", "cost", "ledger.json")).entries).toHaveLength(1);
  });

  it("verified-silent mix skips the sound axis and can still be approved", async () => {
    const h = harness({ maxDb: -Infinity });
    const calls: FetchCall[] = [];
    const r = await runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([reply({ verdicts: { story: "KEEP", picture: "KEEP", performance: "KEEP" } })], calls), env: ENV });
    expect(r.report.applicableAxes).toEqual(["story", "picture", "performance"]);
    expect(r.report.approved).toBe(true);
    expect(h.media.audio).toEqual([]);
  });

  it("Prism unavailable → no review file", async () => {
    const h = harness();
    await expect(runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([{ status: 503, body: "down" }], []), env: ENV })).rejects.toThrow(/no review was written/);
    await expect(runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, env: { PRISM_BASE_URL: "x" } })).rejects.toThrow(/PRISM_API_KEY is not set/);
    expect(existsSync(join(h.root, "dist", "episodes", "review"))).toBe(false);
  });

  it("--hook reviews only the first 3 s and never approves", async () => {
    const h = harness({ durationSec: 40 });
    const r = await runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([reply()], []), env: ENV, hook: true });
    expect(r.report.hook).toBe(true);
    expect(r.report.durationSec).toBe(3);
    expect(h.media.frames.every((t) => t < 3)).toBe(true);
    expect(h.media.audio).toEqual([[0, 3]]);
    expect(r.report.approved).toBe(false);
    expect(r.reportPath.endsWith(".hook.json")).toBe(true);
    expect(findApprovedReview(r.report.fileSha256, join(h.root, "dist", "episodes", "review"))).toBeNull();
  });

  it("budget guard blocks the review call before Prism is contacted", async () => {
    const h = harness();
    const calls: FetchCall[] = [];
    const recorder = createCostRecorder({ ledgerPath: join(h.root, "ledger.json"), budgetUsd: 0.01 });
    await expect(runReview({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([reply()], calls), env: ENV, costRecorder: recorder })).rejects.toThrow(/BUDGET_EXCEEDED/);
    expect(calls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Fix loop
// ---------------------------------------------------------------------------
describe("fix loop", () => {
  const blockingReply = reply({
    firstWord: "fix",
    verdicts: { story: "REVISE", picture: "KEEP", performance: "KEEP", sound: "KEEP" },
    objections: [{ axis: "story", t: 4.2, severity: "major", note: "claim at 4.2 s is unsupported" }],
    markers: [{ id: "claim", t: 4.2, axis: "story", blocking: true, note: "cut or source the claim" }]
  });

  it("re-reviews when the video changes and stops at zero blocking markers", async () => {
    const h = harness();
    const logs: string[] = [];
    const loop = await runReviewFixLoop({
      templateRoot: h.root,
      videoPath: h.video,
      media: h.media,
      fetchImpl: fakePrism([blockingReply, reply()], []),
      env: ENV,
      max: 3,
      log: (l) => logs.push(l),
      waitForChange: async (prevSha, iteration, blocking) => {
        expect(prevSha).toBe(sha256File(h.video));
        expect(iteration).toBe(1);
        expect(blocking.map((b) => b.id)).toEqual(["claim"]);
        writeFileSync(h.video, Buffer.from("synthetic-mp4-v2-fixed"));
        return true;
      }
    });
    expect(loop.stopReason).toBe("clean");
    expect(loop.iterations).toHaveLength(2);
    expect(loop.remainingBlocking).toEqual([]);
    expect(logs.join("\n")).toMatch(/BLOCKING claim/);
    const hist = JSON.parse(readFileSync(join(h.root, "dist", "episodes", "review", "review-history.json"), "utf8")) as { entries: { iteration: number; blockingMarkers: string[]; fileSha256: string }[] };
    expect(hist.entries.map((e) => [e.iteration, e.blockingMarkers])).toEqual([[1, ["claim"]], [2, []]]);
    expect(hist.entries[0]!.fileSha256).not.toBe(hist.entries[1]!.fileSha256);
  });

  it("stops when the video does not change, leaving blocking markers", async () => {
    const h = harness();
    const loop = await runReviewFixLoop({ templateRoot: h.root, videoPath: h.video, media: h.media, fetchImpl: fakePrism([blockingReply], []), env: ENV, max: 3, log: () => undefined, waitSec: 0 });
    expect(loop.stopReason).toBe("video-unchanged");
    expect(loop.remainingBlocking).toHaveLength(1);
  });

  it("stops at --max iterations", async () => {
    const h = harness();
    let n = 0;
    const loop = await runReviewFixLoop({
      templateRoot: h.root,
      videoPath: h.video,
      media: h.media,
      fetchImpl: fakePrism([blockingReply, blockingReply], []),
      env: ENV,
      max: 2,
      log: () => undefined,
      waitForChange: async () => {
        writeFileSync(h.video, Buffer.from(`v${(n += 1)}`));
        return true;
      }
    });
    expect(loop.stopReason).toBe("max-iterations");
    expect(loop.iterations).toHaveLength(2);
  });

  it("parses CLI flags", () => {
    expect(parseReviewArgs(["--pass", "informed", "--fix-loop", "--max", "2", "--hook", "--json", "--model=acct/x"])).toMatchObject({ pass: "informed", fixLoop: true, max: 2, hook: true, json: true, model: "acct/x" });
    expect(() => parseReviewArgs(["--pass", "warm"])).toThrow(/cold or informed/);
    expect(() => parseReviewArgs(["--max", "0"])).toThrow(/--max/);
    expect(() => parseReviewArgs(["--bogus"])).toThrow(/unknown flag/);
    expect(() => parseReviewArgs(["--video"])).toThrow(/missing value/);
  });
});

// ---------------------------------------------------------------------------
// Publish gate
// ---------------------------------------------------------------------------
describe("publish --privacy public review gate", () => {
  function publishDir(): { dir: string; video: string; reviewDir: string } {
    const dir = tmp();
    const video = join(dir, "episode-master.mp4");
    writeFileSync(video, Buffer.from("final-master"));
    writeFileSync(join(dir, "qc.json"), JSON.stringify({ passed: true, episodeId: "ep", videoPath: video }));
    writeFileSync(join(dir, "working.document.json"), JSON.stringify({ id: "ep", youtube: { title: "T", description: "D", tags: [], format: "short" } }));
    return { dir, video, reviewDir: join(dir, "review") };
  }

  function writeReview(reviewDir: string, sha: string, patch: Partial<ReviewReport>): void {
    mkdirSync(reviewDir, { recursive: true });
    writeFileSync(join(reviewDir, `${sha}.json`), JSON.stringify({ schema: "aura3d.review/1.0", fileSha256: sha, approved: true, hook: false, firstWord: "ship", ...patch }));
  }

  it("blocks public without an approved review for the exact SHA; warns for unlisted", () => {
    const { dir, video, reviewDir } = publishDir();
    const warnings: string[] = [];
    expect(() => buildYouTubeReleaseManifest({ dir, privacy: "public", reviewDir, warn: (m) => warnings.push(m) })).toThrow(/REVIEW_REQUIRED/);
    const unlisted = buildYouTubeReleaseManifest({ dir, privacy: "unlisted", reviewDir, warn: (m) => warnings.push(m) });
    expect(unlisted.review.approved).toBe(false);
    expect(warnings.join(" ")).toMatch(/no independent review/);

    const sha = sha256File(video);
    writeReview(reviewDir, sha, { approved: false, firstWord: "fix" });
    expect(() => buildYouTubeReleaseManifest({ dir, privacy: "public", reviewDir })).toThrow(/not approved/);

    writeReview(reviewDir, sha, { hook: true });
    expect(() => buildYouTubeReleaseManifest({ dir, privacy: "public", reviewDir })).toThrow(/REVIEW_REQUIRED/);

    writeReview(reviewDir, sha, {});
    const m = buildYouTubeReleaseManifest({ dir, privacy: "public", reviewDir });
    expect(m.review).toMatchObject({ approved: true, videoSha256: sha });
    expect(m.videosInsert.requestBody.status.privacyStatus).toBe("public");

    // Re-rendered file → old approval no longer applies.
    writeFileSync(video, Buffer.from("final-master-v2"));
    expect(() => checkPublishReview(video, "public", reviewDir)).toThrow(/REVIEW_REQUIRED/);
  });
});

describe("planContactSheets", () => {
  it("splits frames into at most 8 contiguous near-equal groups covering every frame", () => {
    const g = planContactSheets(239);
    expect(g).toHaveLength(8);
    expect(g.flat()).toEqual(Array.from({ length: 239 }, (_, i) => i));
    expect(Math.max(...g.map((x) => x.length)) - Math.min(...g.map((x) => x.length))).toBeLessThanOrEqual(1);
    expect(planContactSheets(5)).toHaveLength(5);
    expect(planContactSheets(0)).toEqual([]);
  });
});
