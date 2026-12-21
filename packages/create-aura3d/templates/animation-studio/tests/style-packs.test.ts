import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateEpisodeDocumentShape, type EpisodeDocument } from "../src/episode-document";
import { emptyDocument } from "../src/empty-document";
import { moonGardenDocument } from "../src/examples/moon-garden.example";
import { pilotBlackHoleShortDocument } from "../src/examples/pilot-black-hole-short";
import {
  applyStylePack,
  contrastRatio,
  FORBIDDEN_ATTRIBUTION_RE,
  findForbiddenAttribution,
  loadStylePacks,
  readStylePackFiles,
  suggestStylePackId,
  validateLookRecipe,
  validateStylePack,
  type StylePack
} from "../src/style-pack";
import { runStyleVerb } from "../scripts/style-pack-cli";

const EXPECTED_IDS = [
  "editorial-relief-map", "flat-vector-cosmos", "noir-dossier", "isometric-case-room", "engineering-cutaway", "silicon-descent",
  "orbital-network", "city-scale-compare", "paper-storybook", "halftone-editorial", "kinetic-type-poster", "chalkboard-logic",
  "war-room-campaign", "data-skyline", "product-turntable", "spatial-saas-tour", "launch-day-reel", "receipt-unroll",
  "countdown-bar-race", "quiz-countdown", "before-after-split", "chain-reaction", "tungsten-docu-essay", "flight-radar-replay"
];

const packs = loadStylePacks();
const byId = (id: string): StylePack => packs.find((p) => p.id === id)!;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("style pack catalog", () => {
  it("ships exactly the 24 PRD packs, all valid", () => {
    const files = readStylePackFiles();
    expect(files.map((f) => f.fileId).sort()).toEqual([...EXPECTED_IDS].sort());
    for (const f of files) expect(f.errors, f.fileId).toEqual([]);
    expect(packs).toHaveLength(24);
  });

  it("loads sorted by category then id", () => {
    const keys = packs.map((p) => `${p.category}/${p.id}`);
    expect(keys).toEqual([...keys].sort());
  });

  it("matches the PRD set / post / bed table", () => {
    expect(byId("editorial-relief-map").set).toMatchObject({ templateId: "history-diorama", lookPostPass: "engraving-hatch" });
    expect(byId("orbital-network").set).toMatchObject({ templateId: "cosmic-stage", cosmicPreset: "earth-saturn-rings" });
    expect(byId("chain-reaction").set.templateId).toBe("garage");
    expect(byId("tungsten-docu-essay").audio.proceduralBed).toBe("archive_strings");
    expect(byId("quiz-countdown").supports).toEqual(["9:16"]);
    expect(byId("isometric-case-room").camera.grammar).toBe("locked-ortho");
  });

  it("every pack has a full 6-beat shot grammar and AA contrast", () => {
    for (const p of packs) {
      expect(p.shotGrammar.map((r) => r.beat), p.id).toEqual(["hook", "setup", "build", "reveal", "payoff", "cta"]);
      expect(contrastRatio(p.palette.ink, p.palette.paper), p.id).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("contains no channel handles, inspired-by credits or subscriber counts", () => {
    for (const p of packs) expect(findForbiddenAttribution(p), p.id).toEqual([]);
  });
});

describe("validateStylePack", () => {
  const base = byId("noir-dossier");

  it("rejects forbidden attribution anywhere (deep walk)", () => {
    expect(FORBIDDEN_ATTRIBUTION_RE.test("by @SomeChannel")).toBe(true);
    expect(FORBIDDEN_ATTRIBUTION_RE.test("Inspired By a famous show")).toBe(true);
    expect(FORBIDDEN_ATTRIBUTION_RE.test("2M subscribers")).toBe(true);
    expect(FORBIDDEN_ATTRIBUTION_RE.test("a@b")).toBe(false);
    const bad = clone(base) as unknown as { shotGrammar: { graphic: string }[]; tagline: string };
    bad.shotGrammar[3]!.graphic = "red yarn, inspired by a crime channel";
    expect(validateStylePack(bad, "noir-dossier").some((e) => e.includes("forbidden attribution"))).toBe(true);
    const bad2 = clone(base) as unknown as { tagline: string };
    bad2.tagline = "Like @famouscreator";
    expect(validateStylePack(bad2, "noir-dossier").join(" ")).toMatch(/\$\.tagline/);
  });

  it("rejects bad hex, id/filename mismatch, low contrast and bad enums", () => {
    const p = clone(base) as unknown as Record<string, any>;
    p.palette.accent = "red";
    p.set.templateId = "castle";
    p.set.lookPostPass = "sepia";
    p.editorial.transition = "star-wipe";
    p.audio.proceduralBed = "lofi";
    p.audio.foleyMap["overlay:nope"] = { sfx: "boing", gain: 2 };
    p.typography.display = "comic";
    const errors = validateStylePack(p, "other-id");
    const text = errors.join("\n");
    expect(text).toMatch(/palette\.accent/);
    expect(text).toMatch(/must equal filename "other-id"/);
    expect(text).toMatch(/set\.templateId/);
    expect(text).toMatch(/set\.lookPostPass/);
    expect(text).toMatch(/editorial\.transition/);
    expect(text).toMatch(/audio\.proceduralBed/);
    expect(text).toMatch(/foleyMap key/);
    expect(text).toMatch(/gain: must be 0\.\.1/);
    expect(text).toMatch(/typography\.display/);

    const low = clone(base) as unknown as Record<string, any>;
    low.palette.ink = "#777777";
    low.palette.paper = "#888888";
    expect(validateStylePack(low, "noir-dossier").join(" ")).toMatch(/contrast .* < 4\.5/);
  });

  it("requires supports, hook and payoff beats", () => {
    const p = clone(base) as unknown as Record<string, any>;
    p.supports = [];
    p.shotGrammar = p.shotGrammar.filter((r: { beat: string }) => r.beat !== "payoff");
    const text = validateStylePack(p, "noir-dossier").join(" ");
    expect(text).toMatch(/supports/);
    expect(text).toMatch(/"payoff"/);
  });

  it("suggests the nearest id for typos", () => {
    expect(suggestStylePackId("noir-dosier", packs.map((p) => p.id))).toBe("noir-dossier");
    expect(suggestStylePackId("zzzzzz", packs.map((p) => p.id))).toBeUndefined();
  });
});

describe("style pack look recipes", () => {
  const base = byId("noir-dossier");

  it("every pack carries a valid recipe consistent with its set", () => {
    for (const p of packs) {
      expect(validateLookRecipe(p.recipe), p.id).toEqual([]);
      expect(p.recipe.id, p.id).toBe(`${p.id}-look`);
      expect(p.recipe.apply.setTemplateId, p.id).toBe(p.set.templateId);
      expect(p.recipe.apply.lookPostPass, p.id).toBe(p.set.lookPostPass);
      expect(Object.keys(p.recipe.control.overrides), p.id).toHaveLength(1);
      expect(p.recipe.tags.length, p.id).toBeGreaterThanOrEqual(5);
      expect(p.recipe.entry.length, p.id).toBeGreaterThanOrEqual(1);
    }
    expect(new Set(packs.map((p) => p.recipe.id)).size).toBe(packs.length);
  });

  it("requires the recipe and rejects drift from the pack's set", () => {
    const missing = clone(base) as unknown as Record<string, any>;
    delete missing.recipe;
    expect(validateStylePack(missing, "noir-dossier").join(" ")).toMatch(/recipe: required/);
    const drift = clone(base) as unknown as Record<string, any>;
    drift.recipe.id = "something-else";
    drift.recipe.apply.lookPostPass = "watercolour";
    const text = validateStylePack(drift, "noir-dossier").join("\n");
    expect(text).toMatch(/recipe\.id: must be "noir-dossier-look"/);
    expect(text).toMatch(/recipe\.apply\.lookPostPass: must equal set\.lookPostPass/);
  });

  it("rejects empty fields, bad tag counts, multi-key controls and unknown engine ids", () => {
    const p = clone(base) as unknown as Record<string, any>;
    p.recipe.signature = " ";
    p.recipe.tags = ["one", "two"];
    p.recipe.entry = [];
    p.recipe.control.overrides = { lookPostPass: "none", motionBlur: null };
    p.recipe.apply.filmStock = "velvia-50";
    const text = validateStylePack(p, "noir-dossier").join("\n");
    expect(text).toMatch(/recipe\.signature: must be a non-empty string/);
    expect(text).toMatch(/recipe\.tags: must list 5–20/);
    expect(text).toMatch(/recipe\.entry: must list at least one/);
    expect(text).toMatch(/exactly one mechanism/);
    expect(text).toMatch(/recipe\.apply\.filmStock: "velvia-50"/);
  });

  it("scans the recipe with the forbidden-attribution rule", () => {
    const p = clone(base) as unknown as Record<string, any>;
    p.recipe.transfer.keep = "keep the red string, inspired by a crime channel";
    const errors = validateStylePack(p, "noir-dossier");
    expect(errors.some((e) => e.includes("$.recipe.transfer.keep") && e.includes("forbidden attribution"))).toBe(true);
    expect(validateLookRecipe(p.recipe).some((e) => e.includes("forbidden attribution"))).toBe(true);
  });
});

describe("applyStylePack", () => {
  it("is pure and preserves cast, shots, dialogue, blocking and dressing", () => {
    const before = clone(moonGardenDocument);
    const out = applyStylePack(moonGardenDocument, byId("editorial-relief-map"));
    expect(moonGardenDocument).toEqual(before);
    expect(out.assets).toEqual(before.assets);
    expect(out.shots).toEqual(before.shots);
    expect(out.dialogue).toEqual(before.dialogue);
    expect(out.blocking).toEqual(before.blocking);
    expect(out.setDressing).toEqual(before.setDressing);
    expect(validateEpisodeDocumentShape(out).ok).toBe(true);
  });

  it("is idempotent", () => {
    const pack = byId("data-skyline");
    const once = applyStylePack(pilotBlackHoleShortDocument, pack);
    expect(applyStylePack(once, pack)).toEqual(once);
  });

  it("writes set.enhancement641, editorial and audio defaults", () => {
    const pack = byId("orbital-network");
    const out = applyStylePack(emptyDocument, pack);
    expect(out.stylePackId).toBe("orbital-network");
    expect(out.lookRecipeId).toBe("orbital-network-look");
    expect(out.set.enhancement641).toMatchObject({ templateId: "cosmic-stage", lookPostPass: "none", cosmicPreset: "earth-saturn-rings" });
    expect(out.editorial).toMatchObject({ fps: 30, overlays: [], captionPreset: pack.editorial.captionPreset, transitionStyle: pack.editorial.transition, accentColor: pack.palette.accent, palette: pack.palette, typography: pack.typography, beatPunch: { enabled: pack.editorial.beatPunch } });
    expect(out.editorial!.aspectRatios).toEqual(pack.supports);
    expect(out.editorial!.composition).toBe(pack.editorial.composition16x9);
    expect(out.audioMaster).toMatchObject({ proceduralBed: "cyber_grid", foley: { auto: true } });
  });

  it("chooses the 9:16 composition for vertical documents", () => {
    const out = applyStylePack(pilotBlackHoleShortDocument, byId("noir-dossier"));
    expect(out.editorial!.aspectRatios).toEqual(["9:16"]);
    expect(out.editorial!.composition).toBe("ShortsVertical");
  });

  it("keeps a user-chosen composition that already fits the document aspect", () => {
    const withCut = { ...emptyDocument, editorial: { composition: "EpisodeCut" as const, fps: 24 as const, aspectRatios: ["16:9" as const], overlays: [] } };
    const out = applyStylePack(withCut, byId("noir-dossier"));
    expect(out.editorial!.composition).toBe("EpisodeCut");
    expect(out.editorial!.fps).toBe(24);
  });

  it("drops stale cosmic/diorama options when switching set templates", () => {
    const cosmic = applyStylePack(emptyDocument, byId("flat-vector-cosmos"));
    const relief = applyStylePack(cosmic, byId("editorial-relief-map"));
    expect(relief.set.enhancement641?.cosmicPreset).toBeUndefined();
    expect(relief.set.enhancement641?.dioramaArchetype).toBe("architectural-relief");
  });

  it("honours keepSet / keepEditorial / keepAudio", () => {
    const doc = pilotBlackHoleShortDocument as EpisodeDocument;
    const out = applyStylePack(doc, byId("paper-storybook"), { keepSet: true, keepEditorial: true, keepAudio: true });
    expect(out.set).toEqual(doc.set);
    expect(out.editorial).toEqual(doc.editorial);
    expect(out.audioMaster).toEqual(doc.audioMaster);
    expect(out.stylePackId).toBe("paper-storybook");
    expect(out.lookRecipeId).toBe(doc.lookRecipeId);
  });
});

describe("style CLI", () => {
  let dir: string;
  let logs: string[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "aura-style-"));
    process.env.AURA_DOCUMENT = join(dir, "doc.json");
    logs = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void logs.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void logs.push(a.join(" ")));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.AURA_DOCUMENT;
    rmSync(dir, { recursive: true, force: true });
  });

  it("lists, validates and applies with history; re-apply is a no-op", async () => {
    expect(await runStyleVerb(["list", "--category", "shorts", "--json"])).toBe(0);
    const listed = JSON.parse(logs.join("\n")) as { packs: { id: string; category: string }[] };
    expect(listed.packs.length).toBe(4);
    expect(listed.packs.every((p) => p.category === "shorts")).toBe(true);

    logs = [];
    expect(await runStyleVerb(["validate", "--all", "--json"])).toBe(0);
    expect(JSON.parse(logs.join("\n"))).toMatchObject({ ok: true, checked: 24 });

    const { writeFileSync } = await import("node:fs");
    writeFileSync(process.env.AURA_DOCUMENT!, JSON.stringify(moonGardenDocument));
    logs = [];
    expect(await runStyleVerb(["apply", "noir-dossier", "--json"])).toBe(0);
    expect(JSON.parse(logs.join("\n"))).toMatchObject({ ok: true, changed: true });
    const saved = JSON.parse(readFileSync(process.env.AURA_DOCUMENT!, "utf8")) as EpisodeDocument;
    expect(saved.stylePackId).toBe("noir-dossier");
    const history = JSON.parse(readFileSync(`${process.env.AURA_DOCUMENT}.history.json`, "utf8")) as unknown[];
    expect(history).toHaveLength(1);

    logs = [];
    expect(await runStyleVerb(["apply", "noir-dossier", "--json"])).toBe(0);
    expect(JSON.parse(logs.join("\n"))).toMatchObject({ ok: true, changed: false });
    expect(JSON.parse(readFileSync(`${process.env.AURA_DOCUMENT}.history.json`, "utf8"))).toHaveLength(1);
  });

  it("exits 2 with a suggestion for unknown ids", async () => {
    expect(await runStyleVerb(["show", "noir-dosier", "--json"])).toBe(2);
    expect(JSON.parse(logs.join("\n"))).toMatchObject({ ok: false, suggestion: "noir-dossier" });
  });
});
