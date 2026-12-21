// ExplainerMotion Part III P3-WP-1: episode editing MCP tools (look / inspect / patch / frame).
// No rendering: episode_frame is exercised only in plan mode (AURA3D_RENDER_HOST unset).
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyJsonPatch,
  diffPointers,
  documentFingerprint,
  episodePaths,
  getAtPointer,
  hintsForPointer,
  HISTORY_LIMIT,
  JsonPatchError,
  loadEpisodeHistory,
  parsePointer,
  parseValidateOutput,
  planEpisodeFrame,
  runEpisodeFrame,
  runEpisodePatch,
  saveEpisodeDocument,
  summarizeEpisode,
  type EpisodeValidator,
  type Json
} from "../../../packages/aura3d-mcp/src/episodeTools.js";
import { TOOLS, type ToolResult } from "../../../packages/aura3d-mcp/src/tools.js";
import { context, repoRoot } from "./helpers.js";

const TEMPLATE_DIR = join(repoRoot, "packages/create-aura3d/templates/animation-studio");

function sampleDoc(): { [key: string]: Json } {
  return {
    id: "ep-test",
    duration: 12,
    assets: { characters: [], props: [] },
    set: { templateId: "studio" },
    shots: [
      { shotId: "s1", presetId: "establishing", startTime: 0, endTime: 6, cameraSubject: [0, 1, 0], chapterTitle: "Intro" },
      { shotId: "s2", presetId: "medium", startTime: 6, endTime: 12, cameraSubject: [0, 1, 0], proofBeat: true, transitionIn: "cut" }
    ],
    blocking: [],
    setDressing: [],
    worldState: { glowSpanSeconds: 6 },
    dialogue: { language: "en", lines: [{ lineId: "l1", speakerId: "narrator", text: "Hello world", startTime: 0.5, endTime: 3 }] },
    editorial: {
      composition: "DocMaster16x9",
      fps: 30,
      aspectRatios: ["16:9", "9:16"],
      overlays: [
        { id: "o1", startSec: 1, endSec: 4, kind: "title", headline: "Big idea", position: "top-left" },
        { id: "o2", startSec: 7, endSec: 10, kind: "bar-chart", headline: "Growth", data: { type: "series", values: [1, 2] }, box: { x: 0.1, y: 0.1, w: 0.4, h: 0.3 }, portraitBox: { x: 0.05, y: 0.5, w: 0.9, h: 0.3 } }
      ]
    },
    soundEvents: [{ id: "f1", t: 6, sfx: "whoosh", source: "auto" }],
    explainer3d: [{ id: "b1", kind: "globe-arcs", startSec: 6, endSec: 9, params: {} }]
  };
}

const passValidator: EpisodeValidator = async () => ({ ok: true, errors: [], warnings: [], command: "fake validate" });
const failValidator: EpisodeValidator = async () => ({ ok: false, errors: ["overlay o1: endSec must be > startSec"], warnings: [], command: "fake validate" });

let project: string;
let savedEnv: { doc?: string; host?: string; project?: string };

beforeEach(() => {
  savedEnv = { doc: process.env.AURA_DOCUMENT, host: process.env.AURA3D_RENDER_HOST, project: process.env.AURA3D_PROJECT_DIR };
  delete process.env.AURA_DOCUMENT;
  delete process.env.AURA3D_RENDER_HOST;
  delete process.env.AURA3D_PROJECT_DIR;
  project = mkdtempSync(join(tmpdir(), "aura3d-episode-"));
  mkdirSync(join(project, "dist", "scene"), { recursive: true });
  writeFileSync(join(project, "dist", "scene", "working.document.json"), `${JSON.stringify(sampleDoc(), null, 2)}\n`);
});

afterEach(() => {
  for (const [key, value] of [["AURA_DOCUMENT", savedEnv.doc], ["AURA3D_RENDER_HOST", savedEnv.host], ["AURA3D_PROJECT_DIR", savedEnv.project]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const readDoc = (): Json => JSON.parse(readFileSync(join(project, "dist", "scene", "working.document.json"), "utf8")) as Json;
const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
  const tool = TOOLS.find((t) => t.name === name)!;
  return tool.call({ projectDir: project, ...args }, context(project));
};

describe("JSON Pointer (RFC 6901)", () => {
  it("parses escapes and the root", () => {
    expect(parsePointer("")).toEqual([]);
    expect(parsePointer("/a~1b/c~0d/0")).toEqual(["a/b", "c~d", "0"]);
    expect(() => parsePointer("a/b")).toThrow(JsonPatchError);
    expect(() => parsePointer("/a~2")).toThrow(/invalid escape/);
  });
  it("reads values and reports missing paths as undefined", () => {
    const doc = sampleDoc();
    expect(getAtPointer(doc, "/editorial/overlays/1/kind")).toBe("bar-chart");
    expect(getAtPointer(doc, "")).toBe(doc);
    expect(getAtPointer(doc, "/editorial/overlays/9")).toBeUndefined();
    expect(getAtPointer(doc, "/shots/-")).toBeUndefined();
  });
});

describe("JSON Patch (RFC 6902)", () => {
  // RFC 6902 Appendix A examples.
  it("A.1 add an object member / A.2 add an array element / A.16 append with -", () => {
    expect(applyJsonPatch({ foo: "bar" }, [{ op: "add", path: "/baz", value: "qux" }])).toEqual({ foo: "bar", baz: "qux" });
    expect(applyJsonPatch({ foo: ["bar", "baz"] }, [{ op: "add", path: "/foo/1", value: "qux" }])).toEqual({ foo: ["bar", "qux", "baz"] });
    expect(applyJsonPatch({ foo: ["bar"] }, [{ op: "add", path: "/foo/-", value: ["abc", "def"] }])).toEqual({ foo: ["bar", ["abc", "def"]] });
  });
  it("A.3/A.4 remove, A.5 replace, A.6/A.7 move, copy", () => {
    expect(applyJsonPatch({ baz: "qux", foo: "bar" }, [{ op: "remove", path: "/baz" }])).toEqual({ foo: "bar" });
    expect(applyJsonPatch({ foo: ["bar", "qux", "baz"] }, [{ op: "remove", path: "/foo/1" }])).toEqual({ foo: ["bar", "baz"] });
    expect(applyJsonPatch({ baz: "qux", foo: "bar" }, [{ op: "replace", path: "/baz", value: "boo" }])).toEqual({ baz: "boo", foo: "bar" });
    expect(applyJsonPatch({ foo: { bar: "baz", waldo: "fred" }, qux: { corge: "grault" } }, [{ op: "move", from: "/foo/waldo", path: "/qux/thud" }])).toEqual({ foo: { bar: "baz" }, qux: { corge: "grault", thud: "fred" } });
    expect(applyJsonPatch({ foo: ["all", "grass", "cows", "eat"] }, [{ op: "move", from: "/foo/1", path: "/foo/3" }])).toEqual({ foo: ["all", "cows", "eat", "grass"] });
    expect(applyJsonPatch({ a: { b: [1] } }, [{ op: "copy", from: "/a/b", path: "/c" }])).toEqual({ a: { b: [1] }, c: [1] });
  });
  it("A.8 test success, A.9 test failure, A.10 add nested, A.12 add to nonexistent target fails", () => {
    expect(applyJsonPatch({ baz: "qux", foo: ["a", 2, "c"] }, [{ op: "test", path: "/baz", value: "qux" }, { op: "test", path: "/foo/1", value: 2 }])).toEqual({ baz: "qux", foo: ["a", 2, "c"] });
    expect(() => applyJsonPatch({ baz: "qux" }, [{ op: "test", path: "/baz", value: "bar" }])).toThrow(/test failed/);
    expect(applyJsonPatch({ foo: "bar" }, [{ op: "add", path: "/child", value: { grandchild: {} } }])).toEqual({ foo: "bar", child: { grandchild: {} } });
    expect(() => applyJsonPatch({ foo: "bar" }, [{ op: "add", path: "/baz/bat", value: "qux" }])).toThrow(/does not exist/);
  });
  it("A.14 ~ escapes, A.15 test compares numbers strictly, deep equality ignores key order", () => {
    expect(applyJsonPatch({ "/": 9, "~1": 10 }, [{ op: "test", path: "/~01", value: 10 }])).toEqual({ "/": 9, "~1": 10 });
    expect(() => applyJsonPatch({ "/": 9, "~1": 10 }, [{ op: "test", path: "/~01", value: "10" }])).toThrow(/test failed/);
    expect(applyJsonPatch({ o: { a: 1, b: [1, { c: 2 }] } }, [{ op: "test", path: "/o", value: { b: [1, { c: 2 }], a: 1 } }])).toBeTruthy();
  });
  it("rejects bad ops, bad indexes and moving into a child; is atomic", () => {
    const doc = { a: [1, 2] } as Json;
    expect(() => applyJsonPatch(doc, [{ op: "frobnicate", path: "/a" }])).toThrow(/unknown op/);
    expect(() => applyJsonPatch(doc, [{ op: "add", path: "/a/5", value: 0 }])).toThrow(/out of bounds/);
    expect(() => applyJsonPatch(doc, [{ op: "add", path: "/a/01", value: 0 }])).toThrow(/not a valid array index/);
    expect(() => applyJsonPatch(doc, [{ op: "replace", path: "/missing", value: 0 }])).toThrow(/does not exist/);
    expect(() => applyJsonPatch(doc, [{ op: "remove", path: "/a/-" }])).toThrow(/not a valid array index/);
    expect(() => applyJsonPatch({ a: { b: 1 } }, [{ op: "move", from: "/a", path: "/a/b/c" }])).toThrow(/own child/);
    expect(() => applyJsonPatch(doc, [{ op: "add", path: "/x", value: 1 }, { op: "test", path: "/x", value: 2 }])).toThrow(/op 1: test failed/);
    expect(doc).toEqual({ a: [1, 2] });
  });
  it("replaces the root and diffs leaf pointers", () => {
    expect(applyJsonPatch({ a: 1 }, [{ op: "replace", path: "", value: { b: 2 } }])).toEqual({ b: 2 });
    expect(diffPointers({ a: 1, b: [1, 2], c: { d: 1 } }, { a: 1, b: [1, 3, 4], c: {} })).toEqual(["/b/1", "/b/2", "/c/d"]);
  });
});

describe("episode_look", () => {
  it("summarizes every collection with JSON Pointers and a fingerprint", async () => {
    const r = await call("episode_look", {});
    expect(r.isError).toBeFalsy();
    expect(r.text).toContain(`fingerprint ${documentFingerprint(sampleDoc())}`);
    expect(r.text).toContain("/shots/0 s1 0.00-6.00 preset=establishing chapter=\"Intro\"");
    expect(r.text).toContain("/shots/1 s2 6.00-12.00 preset=medium in=cut PROOF");
    expect(r.text).toContain("/editorial/overlays/1 o2 bar-chart 7.00-10.00 \"Growth\" box 0.10,0.10 0.40x0.30 data=series");
    expect(r.text).toContain("/explainer3d/0 b1 globe-arcs");
    expect(r.text).toContain("/soundEvents/0 f1 whoosh @6.00");
    expect(r.text).toContain("/dialogue/lines/0 l1 narrator");
  });
  it("filters by time and uses portrait boxes for 9:16", async () => {
    const summary = summarizeEpisode(sampleDoc(), { at: 8, aspect: "9:16" });
    expect(summary).toContain("/shots/1 s2");
    expect(summary).not.toContain("/shots/0 ");
    expect(summary).toContain("/editorial/overlays/1 o2 bar-chart 7.00-10.00 \"Growth\" box 0.05,0.50 0.90x0.30");
    expect(summary).not.toContain("/editorial/overlays/0");
    expect(summary).not.toContain("/soundEvents/0");
    expect(summary).toContain("portrait-camera=none");
    expect(summarizeEpisode(sampleDoc(), { at: 6.2 })).toContain("/soundEvents/0");
    expect(summarizeEpisode(sampleDoc(), { at: 11.5 })).not.toContain("/explainer3d/0");
  });
  it("errors without a working document and on bad args", async () => {
    const empty = mkdtempSync(join(tmpdir(), "aura3d-episode-empty-"));
    const r = await call("episode_look", { projectDir: empty });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/no working scene/);
    expect((await call("episode_look", { at: "soon" })).isError).toBe(true);
    expect((await call("episode_look", { aspect: "4:3" })).isError).toBe(true);
  });
  it("honours AURA_DOCUMENT and its sibling history file", () => {
    const paths = episodePaths("/proj", { AURA_DOCUMENT: "docs/ep.json" });
    expect(paths).toEqual({ docPath: resolve("/proj", "docs/ep.json"), historyPath: `${resolve("/proj", "docs/ep.json")}.history.json` });
    expect(episodePaths("/proj", {})).toEqual({ docPath: "/proj/dist/scene/working.document.json", historyPath: "/proj/dist/scene/working.history.json" });
  });
});

describe("episode_inspect", () => {
  it("returns the value at a pointer with schema hints and allowed values", async () => {
    const r = await call("episode_inspect", { path: "/editorial/overlays/1" });
    expect(r.isError).toBeFalsy();
    const body = JSON.parse(r.text) as { exists: boolean; value: { id: string }; schema: string; allowed: Record<string, string[]> };
    expect(body.exists).toBe(true);
    expect(body.value.id).toBe("o2");
    expect(body.schema).toMatch(/EditorialOverlayCard/);
    expect(body.allowed.kind).toEqual(expect.arrayContaining(["title", "bar-chart", "halftone-panel"]));
    expect(body.allowed["data.type"]).toEqual(["series", "multi-series"]);
  });
  it("reports array length, sound-event and caption allowed values", async () => {
    const shots = JSON.parse((await call("episode_inspect", { path: "/shots" })).text) as { length: number; allowed: Record<string, string[]> };
    expect(shots.length).toBe(2);
    expect(shots.allowed.transitionIn).toEqual(["cut", "fade", "onetake-carry"]);
    expect(hintsForPointer(sampleDoc(), "/soundEvents/0/sfx").allowed?.sfx).toContain("whoosh");
    expect(hintsForPointer(sampleDoc(), "/editorial/captionPreset").allowed?.captionPreset).toContain("karaoke-pop");
    expect(hintsForPointer(sampleDoc(), "/explainer3d/0").allowed?.kind).toContain("globe-arcs");
  });
  it("flags a missing path", async () => {
    const r = await call("episode_inspect", { path: "/editorial/overlays/7" });
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.text).exists).toBe(false);
    expect((await call("episode_inspect", {})).isError).toBe(true);
  });
});

describe("episode_patch", () => {
  const paths = () => episodePaths(project, {});

  it("applies, validates, writes and pushes undo history; undo restores the previous document", async () => {
    const before = readDoc();
    const result = await runEpisodePatch({ projectDir: project, env: {}, validate: passValidator, ops: [{ op: "replace", path: "/editorial/overlays/0/headline", value: "Sharper idea" }, { op: "remove", path: "/soundEvents/0" }] });
    expect(result.ok).toBe(true);
    expect(result.applied).toBe(true);
    expect(result.changed).toEqual(["/editorial/overlays/0/headline", "/soundEvents/0"]);
    expect(result.fingerprintAfter).not.toBe(result.fingerprintBefore);
    expect(getAtPointer(readDoc(), "/editorial/overlays/0/headline")).toBe("Sharper idea");
    const history = loadEpisodeHistory(paths());
    expect(history).toHaveLength(1);
    expect(history[0]).toEqual(before);
    // `scene undo` semantics: pop the last history entry and persist it.
    const prev = history.pop()!;
    writeFileSync(paths().docPath, `${JSON.stringify(prev, null, 2)}\n`);
    writeFileSync(paths().historyPath, `${JSON.stringify(history, null, 2)}\n`);
    expect(readDoc()).toEqual(before);
  });

  it("dryRun validates without writing the document or history", async () => {
    const before = readFileSync(paths().docPath, "utf8");
    const result = await runEpisodePatch({ projectDir: project, env: {}, validate: passValidator, dryRun: true, ops: [{ op: "add", path: "/editorial/overlays/-", value: { id: "o3", startSec: 2, endSec: 3, kind: "stamp", headline: "OK" } }] });
    expect(result.ok).toBe(true);
    expect(result.applied).toBe(false);
    expect(result.changed).toEqual(["/editorial/overlays/2"]);
    expect(readFileSync(paths().docPath, "utf8")).toBe(before);
    expect(existsSync(paths().historyPath)).toBe(false);
  });

  it("rejects validation errors and failed ops without changing anything", async () => {
    const before = readFileSync(paths().docPath, "utf8");
    const invalid = await runEpisodePatch({ projectDir: project, env: {}, validate: failValidator, ops: [{ op: "replace", path: "/editorial/overlays/0/endSec", value: 0 }] });
    expect(invalid.ok).toBe(false);
    expect(invalid.error).toMatch(/REJECTED/);
    expect(invalid.validation?.errors).toEqual(["overlay o1: endSec must be > startSec"]);
    const badOp = await runEpisodePatch({ projectDir: project, env: {}, validate: passValidator, ops: [{ op: "test", path: "/id", value: "other" }, { op: "remove", path: "/shots" }] });
    expect(badOp.ok).toBe(false);
    expect(badOp.error).toMatch(/op 0: test failed/);
    const empty = await runEpisodePatch({ projectDir: project, env: {}, validate: passValidator, ops: [] });
    expect(empty.error).toMatch(/non-empty/);
    expect(readFileSync(paths().docPath, "utf8")).toBe(before);
    expect(existsSync(paths().historyPath)).toBe(false);
    expect(readdirNoTemp()).toBe(true);
  });

  it("a no-op patch writes nothing", async () => {
    const result = await runEpisodePatch({ projectDir: project, env: {}, validate: failValidator, ops: [{ op: "test", path: "/id", value: "ep-test" }] });
    expect(result.ok).toBe(true);
    expect(result.applied).toBe(false);
    expect(result.changed).toEqual([]);
  });

  it("caps undo history at 50 steps like the scene CLI", () => {
    let prev = sampleDoc() as Json;
    for (let i = 0; i < HISTORY_LIMIT + 5; i += 1) {
      const next = applyJsonPatch(prev, [{ op: "replace", path: "/duration", value: 20 + i }]);
      saveEpisodeDocument(paths(), next, prev);
      prev = next;
    }
    const history = loadEpisodeHistory(paths());
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(getAtPointer(history.at(-1)!, "/duration")).toBe(20 + HISTORY_LIMIT + 3);
  });

  it("the MCP tool rejects a project without the scene validator", async () => {
    const r = await call("episode_patch", { ops: [{ op: "replace", path: "/duration", value: 11 }] });
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.text).validation.errors[0]).toMatch(/animation-studio project/);
    expect((await call("episode_patch", { ops: "nope" })).isError).toBe(true);
  });

  it("parses scene validate output", () => {
    expect(parseValidateOutput("coherence: PASS\n  warn: no characters yet\n", "", "c")).toEqual({ ok: true, errors: [], warnings: ["no characters yet"], command: "c" });
    expect(parseValidateOutput("coherence: FAIL\n  ERROR: shot s1 ends before it starts\n", "", "c").errors).toEqual(["shot s1 ends before it starts"]);
    expect(parseValidateOutput("", "Error: boom", "c").ok).toBe(false);
  });

  it("validates with the real template `scene validate` (AURA_DOCUMENT temp copy)", async () => {
    const docPath = join(project, "episode.json");
    const { explainer3d: _beats, ...doc } = sampleDoc();
    writeFileSync(docPath, `${JSON.stringify(doc, null, 2)}\n`);
    const env = { AURA_DOCUMENT: docPath };
    const bad = await runEpisodePatch({ projectDir: TEMPLATE_DIR, env, ops: [{ op: "replace", path: "/shots/0/endTime", value: -1 }] });
    expect(bad.ok).toBe(false);
    expect(bad.validation?.command).toContain("scripts/animation-scene.ts validate");
    expect(bad.validation?.errors.length).toBeGreaterThan(0);
    expect(existsSync(`${docPath}.history.json`)).toBe(false);
    const good = await runEpisodePatch({ projectDir: TEMPLATE_DIR, env, ops: [{ op: "replace", path: "/editorial/overlays/0/headline", value: "Validated" }] });
    expect(good.validation?.errors).toEqual([]);
    expect(good.ok).toBe(true);
    expect(getAtPointer(JSON.parse(readFileSync(docPath, "utf8")) as Json, "/editorial/overlays/0/headline")).toBe("Validated");
    expect(JSON.parse(readFileSync(`${docPath}.history.json`, "utf8"))).toHaveLength(1);
  }, 120_000);
});

function readdirNoTemp(): boolean {
  return !readdirSync(join(project, "dist", "scene")).some((f) => f.startsWith(".episode-patch-"));
}

describe("episode_frame", () => {
  it("returns exact plate and editorial commands when AURA3D_RENDER_HOST is unset", async () => {
    const plate = JSON.parse((await call("episode_frame", { t: 7.5, aspect: "16:9", layer: "plate" })).text) as { executed: boolean; plan: { command: string; pngPath: string }; note: string };
    expect(plate.executed).toBe(false);
    expect(plate.plan.command).toContain("render --range 7.5-7.5 --aspect 16:9 --out-dir dist/episodes/frames/plate-t7_500-16x9");
    expect(plate.plan.command).toContain(`AURA_DOCUMENT=${join(project, "dist/scene/working.document.json")}`);
    expect(plate.plan.pngPath).toBe(join(project, "dist/episodes/frames/plate-t7_500-16x9/frames/first.png"));
    expect(plate.note).toMatch(/AURA3D_RENDER_HOST/);

    const editorial = JSON.parse((await call("episode_frame", { t: 2, aspect: "9:16", layer: "editorial" })).text) as { executed: boolean; plan: { command: string; pngPath: string; helperPath: string } };
    expect(editorial.executed).toBe(false);
    expect(editorial.plan.command).toContain("dist/scene/.mcp/episode-still.ts --t 2 --aspect 9:16 --out dist/episodes/frames/editorial-t2_000-9x16.png");
    expect(readFileSync(editorial.plan.helperPath, "utf8")).toContain("renderer.renderStill");
  });
  it("uses the monorepo tsconfig for the in-repo template", () => {
    const plan = planEpisodeFrame(TEMPLATE_DIR, 1, "16:9", "plate", { AURA_DOCUMENT: "/tmp/x.json" });
    expect(plan.command).toContain(`--tsconfig ${join(repoRoot, "tsconfig.base.json")} scripts/animation-scene.ts render --range 1-1`);
    expect(plan.args).toEqual(expect.arrayContaining(["scripts/animation-scene.ts", "render", "--range", "1-1", "--aspect", "16:9"]));
    expect(plan.env).toEqual({ AURA_DOCUMENT: "/tmp/x.json" });
  });
  it("executes through the project's tsx when AURA3D_RENDER_HOST is set and returns the PNG", async () => {
    // A stand-in tsx that records its argv/env and writes the plate still where render-live would.
    mkdirSync(join(project, "node_modules", ".bin"), { recursive: true });
    const fakeTsx = join(project, "node_modules", ".bin", "tsx");
    writeFileSync(fakeTsx, [
      "#!/bin/sh",
      'echo "$@" > "$PWD/tsx-args.txt"',
      'echo "$AURA_DOCUMENT|$AURA3D_RENDER_HOST" > "$PWD/tsx-env.txt"',
      'mkdir -p "$PWD/dist/episodes/frames/plate-t1_000-16x9/frames"',
      'printf png > "$PWD/dist/episodes/frames/plate-t1_000-16x9/frames/first.png"',
      ""
    ].join("\n"));
    chmodSync(fakeTsx, 0o755);
    const result = await runEpisodeFrame(project, 1, "16:9", "plate", { ...process.env, AURA3D_RENDER_HOST: "local-gpu" });
    expect(result.executed).toBe(true);
    expect(result.renderHost).toBe("local-gpu");
    expect(result.ok).toBe(true);
    expect(result.png).toBe(join(project, "dist/episodes/frames/plate-t1_000-16x9/frames/first.png"));
    expect(readFileSync(join(project, "tsx-args.txt"), "utf8").trim()).toBe("scripts/animation-scene.ts render --range 1-1 --aspect 16:9 --out-dir dist/episodes/frames/plate-t1_000-16x9");
    expect(readFileSync(join(project, "tsx-env.txt"), "utf8").trim()).toBe(`${join(project, "dist/scene/working.document.json")}|local-gpu`);
  }, 60_000);
  it("validates arguments", async () => {
    expect((await call("episode_frame", { t: -1, aspect: "16:9", layer: "plate" })).isError).toBe(true);
    expect((await call("episode_frame", { t: 1, aspect: "1:1", layer: "plate" })).isError).toBe(true);
    expect((await call("episode_frame", { t: 1, aspect: "16:9", layer: "both" })).isError).toBe(true);
    expect((await call("episode_frame", { t: 99, aspect: "16:9", layer: "plate" })).text).toMatch(/past the episode duration/);
  });
});
