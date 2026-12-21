import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as cliRecipe from "../../../packages/aura3d-cli/src/look/recipe";
import {
  ENGINE_LOOK_IDS,
  EDINBURGH_PRESET_IDS,
  ENVIRONMENT_IDS,
  FILM_STOCK_IDS,
  LOOK_POST_PASS_IDS,
  LOOK_RECIPE_KEYS,
  MATERIAL_FAMILY_IDS,
  NPR_PRESET_IDS,
  SET_TEMPLATE_IDS,
  defaultLookRecipeDir,
  loadLookRecipes,
  validateLookRecipe,
  type LookRecipe
} from "../../../packages/aura3d-cli/src/look/recipe";
import {
  applyRecipeToEpisode,
  buildLookIndex,
  mergeAuraLookFile,
  runLooksApply,
  runLooksFind,
  runLooksShow,
  runLooksValidate,
  searchLooks
} from "../../../packages/aura3d-cli/src/look/find";
import { cliCommandFor } from "../../../packages/aura3d-cli/src/contracts/commands";
import "../../../packages/aura3d-cli/src/commands/registry";
import * as templatePack from "../../../packages/create-aura3d/templates/animation-studio/src/style-pack";
import { emptyDocument } from "../../../packages/create-aura3d/templates/animation-studio/src/empty-document";
import { validateEpisodeDocumentShape, type EpisodeDocument } from "../../../packages/create-aura3d/templates/animation-studio/src/episode-document";

const ROOT = resolve(__dirname, "../../..");
const RECIPE_DIR = join(ROOT, "packages/aura3d-cli/data/look-recipes");
const PACK_DIR = join(ROOT, "packages/create-aura3d/templates/animation-studio/style-packs");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const catalog = loadLookRecipes([RECIPE_DIR], [PACK_DIR]);
const standalone = catalog.recipes.filter((r) => r.source === "standalone").map((r) => r.recipe);
const byId = (id: string): LookRecipe => catalog.recipes.find((r) => r.recipe.id === id)!.recipe;
const deps = { recipeDirs: [RECIPE_DIR], stylePackDirs: [PACK_DIR] };

function makeIo(cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { cwd, stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) }, out, err };
}

/** Members of a `type X = | "a" | "b";` union in a source file. */
function unionMembers(src: string, name: string): string[] {
  const m = src.match(new RegExp(`export type ${name}\\s*=([\\s\\S]*?);`));
  if (!m) throw new Error(`type ${name} not found`);
  return [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
}

describe("look recipe catalog", () => {
  it("ships at least 40 valid standalone recipes plus one per style pack, no duplicate ids", () => {
    expect(catalog.errors).toEqual([]);
    expect(standalone.length).toBeGreaterThanOrEqual(40);
    expect(catalog.recipes.filter((r) => r.source === "style-pack")).toHaveLength(24);
    expect(new Set(catalog.recipes.map((r) => r.recipe.id)).size).toBe(catalog.recipes.length);
    for (const f of readdirSync(RECIPE_DIR)) {
      const text = readFileSync(join(RECIPE_DIR, f), "utf8");
      expect(text, f).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`);
    }
  });

  it("defaults to the CLI package data directory and ships it in the npm package", () => {
    expect(resolve(defaultLookRecipeDir())).toBe(RECIPE_DIR);
    const pkg = JSON.parse(read("packages/aura3d-cli/package.json")) as { files: string[] };
    expect(pkg.files).toContain("data");
  });

  it("covers every engine look surface the PRD lists", () => {
    const applied = (key: keyof LookRecipe["apply"]) => new Set(standalone.map((r) => r.apply[key]).filter(Boolean));
    for (const id of ENGINE_LOOK_IDS) expect(applied("lookPreset").has(id), id).toBe(true);
    for (const id of EDINBURGH_PRESET_IDS) expect(applied("lookPreset").has(id), id).toBe(true);
    for (const id of NPR_PRESET_IDS) expect(applied("npr").has(id), id).toBe(true);
    for (const id of FILM_STOCK_IDS) expect(applied("filmStock").has(id), id).toBe(true);
    for (const id of LOOK_POST_PASS_IDS.filter((p) => p !== "none")) expect(applied("lookPostPass").has(id), id).toBe(true);
    for (const id of SET_TEMPLATE_IDS) expect(applied("setTemplateId").has(id), id).toBe(true);
    const symbols = new Set(standalone.flatMap((r) => r.entry.map((e) => e.symbol)));
    for (const s of ["world.blackHole", "world.planet", "sky.nebula", "effects.fire", "effects.motionBlur", "shadows.vsm", "material.wetPavement", "world.terrainDem"]) {
      expect(symbols.has(s), s).toBe(true);
    }
    expect(standalone.some((r) => r.apply.motionBlur)).toBe(true);
  });

  it("every entry symbol names an identifier that exists in engine or template source", () => {
    const sources = [
      "packages/engine/src/agent-api/looks/looks.ts", "packages/engine/src/agent-api/nodes/effects.ts", "packages/engine/src/agent-api/nodes/environments.ts",
      "packages/engine/src/agent-api/nodes/environments.composite.ts", "packages/engine/src/agent-api/nodes/sky.ts", "packages/engine/src/agent-api/nodes/shadows.ts",
      "packages/engine/src/agent-api/nodes/material.ts", "packages/engine/src/agent-api/nodes/water.ts", "packages/engine/src/agent-api/nodes/weather.ts",
      "packages/engine/src/agent-api/nodes/lights.ts", "packages/engine/src/agent-api/world/index.ts"
    ];
    const known = sources.map(read).join("\n");
    const templateDir = join(ROOT, "packages/create-aura3d/templates/animation-studio/src");
    const template = readdirSync(templateDir).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(join(templateDir, f), "utf8")).join("\n");
    const engineAll = (rel: string): string => {
      const dir = join(ROOT, rel);
      return readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    };
    const haystack = [
      known, template, engineAll("packages/engine/src/agent-api/nodes"), engineAll("packages/engine/src/agent-api/looks"),
      engineAll("packages/create-aura3d/templates/animation-studio/src/explainer3d"), engineAll("packages/rendering/src/post")
    ].join("\n");
    for (const { recipe } of catalog.recipes) {
      for (const { symbol } of recipe.entry) {
        const last = symbol.split(".").pop()!;
        expect(new RegExp(`\\b${last.replace(/\$/g, "\\$")}\\b`).test(haystack), `${recipe.id}: ${symbol}`).toBe(true);
      }
    }
  });
});

describe("allowed id lists match engine and template source", () => {
  it("engine look, NPR, Edinburgh and film-stock ids", () => {
    const world = read("packages/engine/src/contracts/world.ts");
    const looksContract = read("packages/engine/src/contracts/looks.ts");
    expect([...ENGINE_LOOK_IDS].sort()).toEqual([...unionMembers(world, "AuraBiomeId"), ...unionMembers(looksContract, "AuraStudioLookId")].sort());
    const looks = read("packages/engine/src/agent-api/looks/looks.ts");
    const setBody = (name: string) => [...looks.match(new RegExp(`${name} = new Set<string>\\(\\[([\\s\\S]*?)\\]\\)`))![1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    expect(NPR_PRESET_IDS).toEqual(setBody("NPR_LOOK_PRESET_ID_SET"));
    expect(EDINBURGH_PRESET_IDS).toEqual(setBody("EDINBURGH_LOOK_PRESET_ID_SET"));
    const stocks = read("packages/rendering/src/post/StylizedLooksShaders.ts");
    for (const id of FILM_STOCK_IDS) expect(stocks).toContain(`"${id}": Object.freeze({`);
  });

  it("set templates, post passes, material families and environments", () => {
    const doc = read("packages/create-aura3d/templates/animation-studio/src/episode-document.ts");
    expect(SET_TEMPLATE_IDS).toEqual(unionMembers(doc, "SetTemplate641Id"));
    expect(LOOK_POST_PASS_IDS).toEqual(unionMembers(doc, "SetLookPostPassId"));
    expect(MATERIAL_FAMILY_IDS).toEqual(unionMembers(doc, "SetMaterialFamily"));
    const env = `${read("packages/engine/src/agent-api/nodes/environments.ts")}\n${read("packages/engine/src/agent-api/nodes/environments.composite.ts")}`;
    for (const id of ENVIRONMENT_IDS) expect(new RegExp(`\\n  ${id}[:,(]`).test(env), id).toBe(true);
  });
});

describe("template copy stays identical to the CLI schema", () => {
  it("exports the same key and id lists", () => {
    for (const name of [
      "LOOK_RECIPE_KEYS", "LOOK_RECIPE_APPLY_KEYS", "LOOK_CONTROL_OVERRIDE_KEYS", "LOOK_FAMILIES", "LOOK_CAMERAS", "LOOK_MOVEMENTS", "LOOK_LIGHTS",
      "LOOK_BACKENDS", "ENGINE_LOOK_IDS", "NPR_PRESET_IDS", "EDINBURGH_PRESET_IDS", "LOOK_PRESET_IDS", "FILM_STOCK_IDS", "ENVIRONMENT_IDS",
      "MATERIAL_FAMILY_IDS", "MOTION_BLUR_SAMPLES", "SET_TEMPLATE_IDS", "LOOK_POST_PASS_IDS", "LOOK_RECIPE_SCHEMA"
    ] as const) {
      expect((templatePack as Record<string, unknown>)[name], name).toEqual((cliRecipe as Record<string, unknown>)[name]);
    }
    expect(String(templatePack.RECIPE_FORBIDDEN_ATTRIBUTION_RE)).toBe(String(cliRecipe.RECIPE_FORBIDDEN_ATTRIBUTION_RE));
  });

  it("declares the same interface fields in both files", () => {
    const fields = (src: string, iface: string): string[] => {
      const start = src.indexOf(`export interface ${iface} {`);
      expect(start, iface).toBeGreaterThanOrEqual(0);
      let depth = 0;
      let end = start;
      for (let i = src.indexOf("{", start); i < src.length; i++) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}" && --depth === 0) { end = i; break; }
      }
      return [...src.slice(start, end).matchAll(/^ {2}readonly (\w+)\??:/gm)].map((m) => m[1]!);
    };
    const cli = read("packages/aura3d-cli/src/look/recipe.ts");
    const tpl = read("packages/create-aura3d/templates/animation-studio/src/style-pack.ts");
    for (const iface of ["LookRecipe", "LookControlOverrides", "LookRecipeApply"]) expect(fields(tpl, iface), iface).toEqual(fields(cli, iface));
    expect(fields(cli, "LookRecipe")).toEqual(LOOK_RECIPE_KEYS);
  });

  it("gives identical verdicts on every shipped recipe and on broken samples", () => {
    const samples: unknown[] = catalog.recipes.map((r) => r.recipe);
    const broken = clone(byId("rain-slick-pavement")) as unknown as Record<string, any>;
    broken.apply.lookPreset = "sunset-dream";
    broken.apply.npr = "pointillism";
    broken.control.overrides = { lookPreset: null, filmStock: null };
    broken.tags = ["a"];
    broken.extra = true;
    broken.backends = ["metal"];
    samples.push(broken, {}, null, { ...clone(byId("whip-pan-shutter")), apply: { motionBlur: { shutter: 2, samples: 5, temporalSubframes: 40 } } });
    for (const s of samples) expect(templatePack.validateLookRecipe(s)).toEqual(validateLookRecipe(s));
  });
});

describe("validateLookRecipe", () => {
  it("rejects unknown engine ids, empty strings, multi-key controls and controls that remove nothing", () => {
    const r = clone(byId("neon-night-city")) as unknown as Record<string, any>;
    r.apply.lookPreset = "vaporwave";
    r.apply.environment = "beach";
    r.mechanism = "";
    r.control.overrides = { npr: null };
    const text = validateLookRecipe(r).join("\n");
    expect(text).toMatch(/apply\.lookPreset: "vaporwave"/);
    expect(text).toMatch(/apply\.environment: "beach"/);
    expect(text).toMatch(/mechanism: must be a non-empty string/);
    expect(text).toMatch(/does not apply a npr to remove/);
    const two = clone(byId("neon-night-city")) as unknown as Record<string, any>;
    two.control.overrides = { lookPreset: null, motionBlur: null };
    expect(validateLookRecipe(two).join("\n")).toMatch(/exactly one mechanism/);
  });

  it("rejects forbidden attribution, bad ids and filename mismatch", () => {
    const r = clone(byId("golden-hour-rake")) as unknown as Record<string, any>;
    r.signature = "Warm light, inspired by a famous film";
    r.id = "Golden Hour";
    const text = validateLookRecipe(r, "golden-hour-rake").join("\n");
    expect(text).toMatch(/forbidden attribution/);
    expect(text).toMatch(/kebab-case/);
    expect(text).toMatch(/must equal filename/);
  });

  it("reports duplicate ids across standalone and pack recipes", () => {
    const dir = mkdtempSync(join(tmpdir(), "look-dup-"));
    const dup = { ...clone(byId("noir-dossier-look")) };
    writeFileSync(join(dir, "noir-dossier-look.json"), JSON.stringify(dup));
    const res = loadLookRecipes([dir], [PACK_DIR]);
    expect(res.errors.join("\n")).toMatch(/duplicate recipe id "noir-dossier-look"/);
    expect(res.recipes.filter((r) => r.recipe.id === "noir-dossier-look")).toHaveLength(1);
  });
});

describe("looks find ranking", () => {
  const index = buildLookIndex(catalog.recipes);
  const top = (brief: string, opts = {}) => searchLooks(index, brief, opts).map((h) => h.id);

  it.each([
    ["rain soaked neon reflections", "rain-slick-pavement"],
    ["spinning black hole accretion disk", "kerr-black-hole-lensing"],
    ["ringed planet atmosphere limb", "ringed-planet-limb"],
    ["engraved cross hatch relief map", "engraving-hatch-relief"],
    ["comic book halftone dots", "comic-halftone-dots"],
    ["japanese ink brush wash", "sumi-e-ink-wash"],
    ["fast whip pan motion blur", "whip-pan-shutter"],
    ["campfire flames flicker", "volumetric-campfire"],
    ["underwater caustics blue", "underwater-caustic-blue"],
    ["low poly playstation wobble", "ps1-retro-wobble"]
  ])("%s → %s in the top 3", (brief, id) => {
    const ids = top(brief);
    expect(ids.length).toBeLessThanOrEqual(3);
    expect(ids, brief).toContain(id);
  });

  it("explains each hit with matched terms and fields", () => {
    const [hit] = searchLooks(index, "rain soaked neon reflections");
    expect(hit!.id).toBe("rain-slick-pavement");
    expect(hit!.matched.map((m) => m.term)).toEqual(expect.arrayContaining(["rain", "neon"]));
    expect(hit!.reason).toMatch(/^matched /);
    expect(hit!.matched.find((m) => m.term === "neon")!.fields).toContain("tags");
  });

  it("filters by family, light and camera", () => {
    for (const hit of searchLooks(index, "light", { family: "painterly" })) expect(hit.family).toBe("painterly");
    for (const hit of searchLooks(index, "city street", { light: "night" })) expect(hit.light).toBe("night");
    for (const hit of searchLooks(index, "map", { camera: "crane" })) expect(hit.camera).toBe("crane");
    expect(searchLooks(index, "black hole", { family: "painterly" }).map((h) => h.id)).not.toContain("kerr-black-hole-lensing");
  });

  it("--simple prefers fewer mechanisms without promoting weaker matches", () => {
    const simple = searchLooks(index, "watercolour storybook meadow", { simple: true, limit: 5 });
    const full = searchLooks(index, "watercolour storybook meadow", { limit: 10 });
    expect(new Set(simple.map((h) => h.id)).size).toBe(simple.length);
    for (let i = 1; i < simple.length; i++) {
      const [a, b] = [simple[i - 1]!, simple[i]!];
      expect(a.matched.length > b.matched.length || (a.matched.length === b.matched.length && a.mechanisms <= b.mechanisms)).toBe(true);
    }
    expect(full.map((h) => h.id)).toEqual(expect.arrayContaining(simple.map((h) => h.id)));
  });

  it("returns nothing for an unrelated brief", () => {
    expect(top("zzqx quux")).toEqual([]);
  });
});

describe("looks commands", () => {
  it("are registered with usage strings", () => {
    for (const name of ["looks find", "looks show", "looks apply", "looks validate"]) {
      const cmd = cliCommandFor(name);
      expect(cmd?.owner, name).toBe("prd13");
      expect(cmd!.usage).toContain(`aura3d ${name}`);
    }
  });

  it("find prints top 3 with reasons; --json carries scores; bad flags exit 2", async () => {
    const { io, out } = makeIo(ROOT);
    expect(await runLooksFind(["rain", "soaked", "neon", "reflections"], io, deps)).toBe(0);
    expect(out[0]).toMatch(/^Top 3 of \d+ look recipes/);
    expect(out.join("\n")).toMatch(/1\. rain-slick-pavement/);
    expect(out.join("\n")).toMatch(/matched rain/);
    const json = makeIo(ROOT);
    expect(await runLooksFind(["moon garden aurora", "--light", "night", "--json"], json.io, deps)).toBe(0);
    const parsed = JSON.parse(json.out.join("\n")) as { results: { light: string; score: number }[] };
    expect(parsed.results.length).toBeGreaterThan(0);
    for (const r of parsed.results) expect(r.light).toBe("night");
    const bad = makeIo(ROOT);
    expect(await runLooksFind(["x", "--family", "nope"], bad.io, deps)).toBe(2);
    expect(await runLooksFind([], bad.io, deps)).toBe(2);
  });

  it("show prints the full recipe and suggests ids for typos", async () => {
    const { io, out } = makeIo(ROOT);
    expect(await runLooksShow(["moebius-ink-line"], io, deps)).toBe(0);
    const text = out.join("\n");
    for (const label of ["signature:", "mechanism:", "risk in motion:", "check:", "control:", "transfer:", "entry points:", "apply:"]) expect(text).toContain(label);
    const miss = makeIo(ROOT);
    expect(await runLooksShow(["moebius-ink-lin"], miss.io, deps)).toBe(2);
    expect(miss.err.join(" ")).toMatch(/did you mean "moebius-ink-line"/);
  });

  it("validate --all passes on the shipped catalog and fails on a broken file", async () => {
    const ok = makeIo(ROOT);
    expect(await runLooksValidate(["--all"], ok.io, deps)).toBe(0);
    expect(ok.out.join(" ")).toMatch(/\d+ look recipe\(s\) valid \(\d+ standalone, 24 style-pack\)/);
    const dir = mkdtempSync(join(tmpdir(), "look-bad-"));
    writeFileSync(join(dir, "bad-look.json"), JSON.stringify({ ...clone(byId("golden-hour-rake")), id: "bad-look", apply: { lookPreset: "nope" } }));
    const bad = makeIo(ROOT);
    expect(await runLooksValidate(["--all", "--json"], bad.io, { recipeDirs: [dir], stylePackDirs: [] })).toBe(1);
    expect(JSON.parse(bad.out.join("\n")).invalid[0].id).toBe("bad-look");
  });

  it("apply writes and merges aura.look.json in a scene project", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "look-apply-"));
    writeFileSync(join(cwd, "aura.look.json"), JSON.stringify({ note: "keep me", recipeId: "old", apply: { npr: "anime-cel" } }));
    const { io } = makeIo(cwd);
    expect(await runLooksApply(["neon-night-city"], io, deps)).toBe(0);
    const written = JSON.parse(readFileSync(join(cwd, "aura.look.json"), "utf8"));
    expect(written).toEqual({ note: "keep me", schema: "aura3d.look-apply/1.0", recipeId: "neon-night-city", apply: byId("neon-night-city").apply });
    const again = makeIo(cwd);
    expect(await runLooksApply(["neon-night-city", "--json"], again.io, deps)).toBe(0);
    expect(JSON.parse(again.out.join("\n")).changed).toBe(false);
    expect(mergeAuraLookFile(undefined, byId("whip-pan-shutter")).apply.motionBlur).toEqual(byId("whip-pan-shutter").apply.motionBlur);
  });

  it("apply edits an animation-studio document with undo history", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "look-apply-doc-"));
    mkdirSync(join(cwd, "dist/scene"), { recursive: true });
    const docPath = join(cwd, "dist/scene/working.document.json");
    const doc: EpisodeDocument = { ...emptyDocument, set: { ...emptyDocument.set, enhancement641: { templateId: "cosmic-stage", cosmicPreset: "nebula-deep", lookPostPass: "none" } } };
    writeFileSync(docPath, JSON.stringify(doc));
    const { io, out } = makeIo(cwd);
    expect(await runLooksApply(["engraving-hatch-relief"], io, deps)).toBe(0);
    const next = JSON.parse(readFileSync(docPath, "utf8")) as EpisodeDocument;
    expect(next.lookRecipeId).toBe("engraving-hatch-relief");
    expect(next.set.enhancement641).toMatchObject({ templateId: "history-diorama", lookPostPass: "engraving-hatch" });
    expect(next.set.enhancement641?.cosmicPreset).toBeUndefined();
    expect(next.shots).toEqual(doc.shots);
    expect(validateEpisodeDocumentShape(next).ok).toBe(true);
    const history = JSON.parse(readFileSync(join(cwd, "dist/scene/working.history.json"), "utf8")) as EpisodeDocument[];
    expect(history.at(-1)).toEqual(doc);
    expect(out.join("\n")).toMatch(/undo: pnpm scene undo/);

    const explicit = join(cwd, "episode.json");
    writeFileSync(explicit, JSON.stringify(emptyDocument));
    const plain = makeIo(cwd);
    expect(await runLooksApply(["kodak-2383-print", "--doc", "episode.json"], plain.io, deps)).toBe(0);
    const edited = JSON.parse(readFileSync(explicit, "utf8")) as EpisodeDocument;
    expect(edited.lookRecipeId).toBe("kodak-2383-print");
    expect(existsSync(`${explicit}.history.json`)).toBe(true);
  });

  it("applyRecipeToEpisode is pure and skips a post pass with no enhancement641", () => {
    const before = clone(emptyDocument) as unknown as Parameters<typeof applyRecipeToEpisode>[0];
    const res = applyRecipeToEpisode(before, byId("watercolour-wash-pass"));
    expect(before).toEqual(clone(emptyDocument));
    expect(res.doc.lookRecipeId).toBe("watercolour-wash-pass");
    if (!emptyDocument.set.enhancement641) {
      expect(res.notes.join(" ")).toMatch(/needs set\.enhancement641/);
      expect(res.doc.set.enhancement641).toBeUndefined();
    }
  });
});
