/**
 * ExplainerMotion Part II LR-WP-2 — `aura3d looks find|show|apply|validate`.
 * Registered as C-39 commands from commands/prd13/index.ts.
 *
 * `looks find "<brief>"` ranks every look recipe (standalone `data/look-recipes/*.json` plus the
 * `recipe` block of each animation-studio style pack) with BM25 over title, signature, tags (×2),
 * mechanism and the family/camera/movement/light facets, and prints the top 3 with the matched terms.
 * The BM25 here follows `@aura3d/mcp`'s `bm25.ts` (same tokenizer rules and k1/b), kept inside the
 * CLI because `@aura3d/cli` does not depend on `@aura3d/mcp`.
 *
 * `looks apply <id>` writes `recipe.apply`:
 *  - into an animation-studio EpisodeDocument (`--doc <file>`, or `dist/scene/working.document.json`
 *    when the project has one): `set.enhancement641.templateId|lookPostPass` and `lookRecipeId`, with
 *    the previous document pushed onto the same 50-step undo history `animation-scene undo` reads;
 *  - otherwise into `aura.look.json` in the project root (merged; other keys kept).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { AuraCliCommand } from "../contracts/commands.js";
import {
  LOOK_CAMERAS,
  LOOK_FAMILIES,
  LOOK_LIGHTS,
  applyMechanismCount,
  defaultLookRecipeDir,
  defaultStylePackDir,
  findLookRecipe,
  loadLookRecipes,
  type LoadedLookRecipe,
  type LookCamera,
  type LookFamily,
  type LookLight,
  type LookRecipe,
  type LookRecipeLoadResult
} from "./recipe.js";

type Io = Parameters<AuraCliCommand["run"]>[1];

export interface LooksCommandDeps {
  /** Standalone recipe directories (default: the CLI's data/look-recipes). */
  readonly recipeDirs?: readonly string[];
  /** Style-pack directories whose `recipe` blocks join the catalog (default: project or template style-packs). */
  readonly stylePackDirs?: readonly string[];
}

function loadCatalog(io: Io, deps: LooksCommandDeps): LookRecipeLoadResult {
  const packDir = deps.stylePackDirs ?? [defaultStylePackDir(io.cwd)].filter((d): d is string => d !== undefined);
  return loadLookRecipes(deps.recipeDirs ?? [defaultLookRecipeDir()], packDir);
}

// ---------------------------------------------------------------------------
// argv
// ---------------------------------------------------------------------------
const VALUE_FLAGS = new Set(["family", "light", "camera", "doc", "limit"]);

interface ParsedArgs {
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, string>;
  readonly switches: ReadonlySet<string>;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string>();
  const switches = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
      if (eq > 0) flags.set(name, arg.slice(eq + 1));
      else if (VALUE_FLAGS.has(name) && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) { flags.set(name, argv[i + 1]!); i += 1; }
      else switches.add(name);
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags, switches };
}

// ---------------------------------------------------------------------------
// BM25 search
// ---------------------------------------------------------------------------
const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "are", "you", "your", "not", "use", "can", "any", "all", "has", "have", "into", "its", "of", "to", "in", "is", "it", "or", "on", "an", "as", "be", "by", "at", "how", "do", "make", "create", "build", "look", "looks", "like", "want", "scene", "shot"]);

/** Light suffix folding so "reflections" matches "reflection", "skies" "sky" and "engraved" "engraving". */
function stem(token: string): string {
  if (token.length > 5 && token.endsWith("ing")) return token.slice(0, -3);
  if (token.length > 5 && token.endsWith("ed")) return token.slice(0, -2);
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss") && !token.endsWith("us")) return token.slice(0, -1);
  return token;
}

/** Same splitting rules as `@aura3d/mcp` bm25 `tokenize` (camelCase / snake_case / kebab parts), plus plural folding. */
export function tokenizeLook(text: string): string[] {
  const out: string[] = [];
  for (const word of text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
    out.push(word.toLowerCase());
    const parts = word.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").split(" ").map((p) => p.toLowerCase()).filter(Boolean);
    if (parts.length > 1) out.push(...parts);
  }
  return out.filter((t) => t.length > 1 && !STOP.has(t)).map(stem);
}

type LookField = "title" | "signature" | "tags" | "mechanism" | "facets";

interface IndexedRecipe {
  readonly entry: LoadedLookRecipe;
  readonly tf: Map<string, number>;
  readonly fields: ReadonlyMap<string, ReadonlySet<LookField>>;
  readonly len: number;
}

export interface LookIndex {
  readonly docs: readonly IndexedRecipe[];
  readonly df: Map<string, number>;
  readonly avg: number;
}

function recipeFields(recipe: LookRecipe): readonly (readonly [LookField, string, number])[] {
  return [
    ["title", `${recipe.title} ${recipe.id}`, 1],
    ["signature", recipe.signature, 1],
    ["tags", recipe.tags.join(" "), 2],
    ["mechanism", recipe.mechanism, 1],
    ["facets", `${recipe.family} ${recipe.camera} ${recipe.movement} ${recipe.light}`, 1]
  ];
}

export function buildLookIndex(recipes: readonly LoadedLookRecipe[]): LookIndex {
  const docs: IndexedRecipe[] = recipes.map((entry) => {
    const tf = new Map<string, number>();
    const fields = new Map<string, Set<LookField>>();
    let len = 0;
    for (const [field, text, weight] of recipeFields(entry.recipe)) {
      for (const token of tokenizeLook(text)) {
        tf.set(token, (tf.get(token) ?? 0) + weight);
        len += weight;
        let set = fields.get(token);
        if (!set) { set = new Set(); fields.set(token, set); }
        set.add(field);
      }
    }
    return { entry, tf, fields, len };
  });
  const df = new Map<string, number>();
  for (const doc of docs) for (const token of doc.tf.keys()) df.set(token, (df.get(token) ?? 0) + 1);
  const avg = docs.reduce((sum, doc) => sum + doc.len, 0) / Math.max(1, docs.length);
  return { docs, df, avg };
}

export interface LookSearchFilters {
  readonly family?: LookFamily;
  readonly light?: LookLight;
  readonly camera?: LookCamera;
}

export interface LookSearchHit {
  readonly id: string;
  readonly title: string;
  readonly source: LoadedLookRecipe["source"];
  readonly packId?: string;
  readonly family: LookFamily;
  readonly camera: LookCamera;
  readonly movement: LookRecipe["movement"];
  readonly light: LookLight;
  readonly score: number;
  readonly mechanisms: number;
  readonly matched: readonly { readonly term: string; readonly fields: readonly LookField[] }[];
  /** One line: why this recipe ranked (matched terms by field). */
  readonly reason: string;
  readonly signature: string;
}

export interface LookSearchOptions extends LookSearchFilters {
  readonly limit?: number;
  /** Re-rank the top candidates by fewest `apply` mechanisms among those matching the most brief terms (ties keep BM25 order). */
  readonly simple?: boolean;
}

/** Candidates `--simple` re-ranks (the BM25 top slice, so a weak match never jumps to first). */
const SIMPLE_POOL = 10;

export function searchLooks(index: LookIndex, query: string, options: LookSearchOptions = {}): LookSearchHit[] {
  const q = [...new Set(tokenizeLook(query))];
  const k1 = 1.2;
  const b = 0.75;
  const n = index.docs.length;
  const scored: { doc: IndexedRecipe; score: number; terms: string[] }[] = [];
  for (const doc of index.docs) {
    const r = doc.entry.recipe;
    if (options.family && r.family !== options.family) continue;
    if (options.light && r.light !== options.light) continue;
    if (options.camera && r.camera !== options.camera) continue;
    let score = 0;
    const terms: string[] = [];
    for (const token of q) {
      const f = doc.tf.get(token);
      if (!f) continue;
      const df = index.df.get(token) ?? 0;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      score += (idf * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * doc.len) / index.avg));
      terms.push(token);
    }
    if (score > 0) scored.push({ doc, score, terms });
  }
  scored.sort((a, c) => c.score - a.score || a.doc.entry.recipe.id.localeCompare(c.doc.entry.recipe.id));
  let ranked = scored;
  if (options.simple) {
    // Fewest mechanisms first, but never ahead of a recipe that matches more of the brief's terms.
    ranked = scored.slice(0, SIMPLE_POOL)
      .map((hit, rank) => ({ hit, rank, count: applyMechanismCount(hit.doc.entry.recipe) }))
      .sort((a, c) => c.hit.terms.length - a.hit.terms.length || a.count - c.count || a.rank - c.rank)
      .map((row) => row.hit);
  }
  return ranked.slice(0, options.limit ?? 3).map(({ doc, score, terms }) => {
    const r = doc.entry.recipe;
    const matched = terms.map((term) => ({ term, fields: [...(doc.fields.get(term) ?? [])] }));
    const reason = `matched ${matched.map((m) => `${m.term} (${m.fields.join(", ")})`).join("; ")}`;
    return {
      id: r.id,
      title: r.title,
      source: doc.entry.source,
      ...(doc.entry.packId ? { packId: doc.entry.packId } : {}),
      family: r.family,
      camera: r.camera,
      movement: r.movement,
      light: r.light,
      score: Math.round(score * 1000) / 1000,
      mechanisms: applyMechanismCount(r),
      matched,
      reason,
      signature: r.signature
    };
  });
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------
function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

function suggestId(query: string, ids: readonly string[]): string | undefined {
  let best: { id: string; d: number } | undefined;
  for (const id of ids) {
    const d = id.includes(query) || query.includes(id) ? 1 : levenshtein(query, id);
    if (d <= 4 && (!best || d < best.d)) best = { id, d };
  }
  return best?.id;
}

function unknownRecipe(io: Io, id: string, recipes: readonly LoadedLookRecipe[], json: boolean): number {
  const hint = suggestId(id, recipes.map((r) => r.recipe.id));
  const message = `unknown look recipe "${id}"${hint ? ` (did you mean "${hint}"?)` : ""}`;
  if (json) io.stdout(JSON.stringify({ ok: false, error: message, suggestion: hint ?? null }, null, 2));
  else io.stderr(`${message}\n  fix: aura3d looks find "<brief>"`);
  return 2;
}

function catalogErrorsAsWarnings(io: Io, catalog: LookRecipeLoadResult): void {
  if (catalog.errors.length > 0) io.stderr(`warning: ${catalog.errors.length} invalid look recipe(s) skipped; run aura3d looks validate --all`);
}

function enumFlag<T extends string>(io: Io, flags: ReadonlyMap<string, string>, name: string, allowed: readonly T[]): T | undefined | null {
  const value = flags.get(name);
  if (value === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(value)) {
    io.stderr(`--${name} "${value}" is not one of ${allowed.join(", ")}`);
    return null;
  }
  return value as T;
}

function backendWarning(recipe: LookRecipe): string | undefined {
  if (!recipe.backends || recipe.backends.includes("webgl2")) return undefined;
  return `recipe ${recipe.id} needs ${recipe.backends.join(" or ")}; WebGL2 routes fall back or skip this look`;
}

// ---------------------------------------------------------------------------
// looks find
// ---------------------------------------------------------------------------
export async function runLooksFind(argv: readonly string[], io: Io, deps: LooksCommandDeps = {}): Promise<number> {
  const args = parseArgs(argv);
  const json = args.switches.has("json");
  const query = args.positionals.join(" ").trim();
  if (!query) {
    io.stderr(`usage: ${looksFindCommand.usage}`);
    return 2;
  }
  const family = enumFlag(io, args.flags, "family", LOOK_FAMILIES);
  const light = enumFlag(io, args.flags, "light", LOOK_LIGHTS);
  const camera = enumFlag(io, args.flags, "camera", LOOK_CAMERAS);
  if (family === null || light === null || camera === null) return 2;
  const limitRaw = args.flags.get("limit");
  const limit = limitRaw === undefined ? 3 : Number(limitRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    io.stderr("--limit must be an integer 1..20");
    return 2;
  }
  const catalog = loadCatalog(io, deps);
  catalogErrorsAsWarnings(io, catalog);
  const hits = searchLooks(buildLookIndex(catalog.recipes), query, {
    ...(family ? { family } : {}), ...(light ? { light } : {}), ...(camera ? { camera } : {}), limit, simple: args.switches.has("simple")
  });
  if (json) {
    io.stdout(JSON.stringify({ query, filters: { family: family ?? null, light: light ?? null, camera: camera ?? null, simple: args.switches.has("simple") }, total: catalog.recipes.length, results: hits }, null, 2));
    return hits.length > 0 ? 0 : 1;
  }
  if (hits.length === 0) {
    io.stderr(`no look recipe matched "${query}" across ${catalog.recipes.length} recipes\n  fix: try material, light or motion words (e.g. "wet neon night", "engraved map crane")`);
    return 1;
  }
  io.stdout(`Top ${hits.length} of ${catalog.recipes.length} look recipes for "${query}":`);
  hits.forEach((hit, i) => {
    io.stdout(`${i + 1}. ${hit.id} — ${hit.title} [${hit.family} · ${hit.light} · ${hit.camera} · ${hit.mechanisms} mechanism${hit.mechanisms === 1 ? "" : "s"}]${hit.packId ? ` (style pack ${hit.packId})` : ""}`);
    io.stdout(`   ${hit.signature}`);
    io.stdout(`   ${hit.reason}`);
  });
  io.stdout(`Next: aura3d looks show <id>, then aura3d looks apply <id>`);
  return 0;
}

// ---------------------------------------------------------------------------
// looks show
// ---------------------------------------------------------------------------
export async function runLooksShow(argv: readonly string[], io: Io, deps: LooksCommandDeps = {}): Promise<number> {
  const args = parseArgs(argv);
  const json = args.switches.has("json");
  const id = args.positionals[0];
  if (!id) {
    io.stderr(`usage: ${looksShowCommand.usage}`);
    return 2;
  }
  const catalog = loadCatalog(io, deps);
  const hit = findLookRecipe(catalog.recipes, id);
  if (!hit) return unknownRecipe(io, id, catalog.recipes, json);
  const r = hit.recipe;
  if (json) {
    io.stdout(JSON.stringify(r, null, 2));
    return 0;
  }
  const lines = [
    `${r.id} — ${r.title}${hit.packId ? ` (style pack ${hit.packId})` : ""}`,
    `  family ${r.family} · camera ${r.camera} · movement ${r.movement} · light ${r.light}${r.backends ? ` · backends ${r.backends.join(", ")}` : ""}`,
    `  tags: ${r.tags.join(", ")}`,
    `signature: ${r.signature}`,
    `mechanism: ${r.mechanism}`,
    `risk in motion: ${r.risk}`,
    `check: ${r.check}`,
    "build:",
    `  form: ${r.build.form}`,
    `  surface: ${r.build.surface}`,
    `  optics: ${r.build.optics}`,
    `  timing: ${r.build.timing}`,
    `control: ${r.control.description}`,
    `  overrides: ${JSON.stringify(r.control.overrides)}`,
    `transfer: keep ${r.transfer.keep}`,
    `  change ${r.transfer.change}`,
    "entry points:",
    ...r.entry.map((e) => `  ${e.symbol} — ${e.note}`),
    `apply: ${JSON.stringify(r.apply)}`,
    ...(r.proof ? [`proof: ${JSON.stringify(r.proof)}`] : [])
  ];
  for (const line of lines) io.stdout(line);
  return 0;
}

// ---------------------------------------------------------------------------
// looks validate
// ---------------------------------------------------------------------------
export async function runLooksValidate(argv: readonly string[], io: Io, deps: LooksCommandDeps = {}): Promise<number> {
  const args = parseArgs(argv);
  const json = args.switches.has("json");
  const id = args.positionals[0];
  const catalog = loadCatalog(io, deps);
  const reports = id ? catalog.reports.filter((r) => r.id === id) : catalog.reports;
  if (id && reports.length === 0) return unknownRecipe(io, id, catalog.recipes, json);
  const bad = reports.filter((r) => r.errors.length > 0);
  if (json) {
    io.stdout(JSON.stringify({
      ok: bad.length === 0,
      total: reports.length,
      standalone: reports.filter((r) => r.source === "standalone").length,
      stylePack: reports.filter((r) => r.source === "style-pack").length,
      invalid: bad.map((r) => ({ id: r.id, file: r.file, errors: r.errors }))
    }, null, 2));
    return bad.length === 0 ? 0 : 1;
  }
  for (const r of bad) io.stderr(`✗ ${r.id} (${r.file})\n${r.errors.map((e) => `    ${e}`).join("\n")}`);
  const standalone = reports.filter((r) => r.source === "standalone").length;
  const packs = reports.length - standalone;
  if (bad.length === 0) io.stdout(`✓ ${reports.length} look recipe(s) valid (${standalone} standalone, ${packs} style-pack)`);
  else io.stderr(`${bad.length} of ${reports.length} look recipe(s) invalid`);
  return bad.length === 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------
// looks apply
// ---------------------------------------------------------------------------
export const AURA_LOOK_FILE = "aura.look.json";
export const AURA_LOOK_SCHEMA = "aura3d.look-apply/1.0" as const;

/** Undo history beside an EpisodeDocument, matching the template's scripts/lib/doc-store.ts paths. */
export function episodeHistoryPath(docPath: string): string {
  return /[\\/]dist[\\/]scene[\\/]working\.document\.json$/.test(docPath)
    ? resolve(dirname(docPath), "working.history.json")
    : `${docPath}.history.json`;
}

type EpisodeLike = Record<string, unknown> & { set: Record<string, unknown> & { enhancement641?: Record<string, unknown> } };

function isEpisodeDocument(value: unknown): value is EpisodeLike {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === "string" && typeof v.set === "object" && v.set !== null && Array.isArray(v.shots);
}

export interface EpisodeApplyResult {
  readonly doc: EpisodeLike;
  readonly changes: readonly string[];
  readonly notes: readonly string[];
}

/**
 * Pure: project `recipe.apply` onto an animation-studio EpisodeDocument. Writes
 * `set.enhancement641.templateId` / `lookPostPass` (creating `enhancement641` only when the recipe names
 * a set template), drops `cosmicPreset` / `dioramaArchetype` when the template changes away from the
 * one that owns them, and records `lookRecipeId`. Cast, shots, blocking and dressing are untouched.
 */
export function applyRecipeToEpisode(doc: EpisodeLike, recipe: LookRecipe): EpisodeApplyResult {
  const changes: string[] = [];
  const notes: string[] = [];
  const prev = doc.set.enhancement641;
  let enhancement: Record<string, unknown> | undefined = prev ? { ...prev } : undefined;
  const { setTemplateId, lookPostPass } = recipe.apply;
  if (setTemplateId) {
    enhancement = { ...(enhancement ?? {}), templateId: setTemplateId };
    if (setTemplateId !== "cosmic-stage") delete enhancement.cosmicPreset;
    if (setTemplateId !== "history-diorama") delete enhancement.dioramaArchetype;
  }
  if (lookPostPass) {
    if (enhancement) enhancement = { ...enhancement, lookPostPass };
    else notes.push(`lookPostPass "${lookPostPass}" needs set.enhancement641 (apply a style pack or a recipe with a set template first); skipped`);
  }
  const cmp = (path: string, a: unknown, b: unknown): void => {
    if (JSON.stringify(a) !== JSON.stringify(b)) changes.push(`${path}: ${JSON.stringify(a) ?? "(unset)"} -> ${JSON.stringify(b) ?? "(unset)"}`);
  };
  for (const key of new Set([...Object.keys(prev ?? {}), ...Object.keys(enhancement ?? {})])) cmp(`set.enhancement641.${key}`, prev?.[key], enhancement?.[key]);
  cmp("lookRecipeId", doc.lookRecipeId, recipe.id);
  for (const key of ["lookPreset", "npr", "filmStock", "environment", "motionBlur"] as const) {
    if (recipe.apply[key] !== undefined) notes.push(`apply.${key} ${JSON.stringify(recipe.apply[key])} is read from the recipe at render time via lookRecipeId`);
  }
  const next: EpisodeLike = { ...doc, set: { ...doc.set, ...(enhancement ? { enhancement641: enhancement } : {}) }, lookRecipeId: recipe.id };
  return { doc: next, changes, notes };
}

export interface AuraLookFile {
  readonly schema: typeof AURA_LOOK_SCHEMA;
  readonly recipeId: string;
  readonly apply: LookRecipe["apply"];
  readonly backends?: LookRecipe["backends"];
  readonly [key: string]: unknown;
}

/** Pure: merge a recipe into an existing `aura.look.json` value (unknown top-level keys survive; `apply` is replaced). */
export function mergeAuraLookFile(existing: unknown, recipe: LookRecipe): AuraLookFile {
  const base = typeof existing === "object" && existing !== null && !Array.isArray(existing) ? { ...(existing as Record<string, unknown>) } : {};
  delete base.backends;
  return {
    ...base,
    schema: AURA_LOOK_SCHEMA,
    recipeId: recipe.id,
    apply: recipe.apply,
    ...(recipe.backends ? { backends: recipe.backends } : {})
  } as AuraLookFile;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

export async function runLooksApply(argv: readonly string[], io: Io, deps: LooksCommandDeps = {}): Promise<number> {
  const args = parseArgs(argv);
  const json = args.switches.has("json");
  const id = args.positionals[0];
  if (!id) {
    io.stderr(`usage: ${looksApplyCommand.usage}`);
    return 2;
  }
  const catalog = loadCatalog(io, deps);
  const hit = findLookRecipe(catalog.recipes, id);
  if (!hit) return unknownRecipe(io, id, catalog.recipes, json);
  const recipe = hit.recipe;
  const warnings = [backendWarning(recipe)].filter((w): w is string => w !== undefined);

  const explicitDoc = args.flags.get("doc");
  if (args.switches.has("doc")) {
    io.stderr("--doc needs a path to an EpisodeDocument JSON file");
    return 2;
  }
  const workingDoc = resolve(io.cwd, "dist/scene/working.document.json");
  const docPath = explicitDoc ? resolve(io.cwd, explicitDoc) : existsSync(workingDoc) ? workingDoc : undefined;

  if (docPath) {
    if (!existsSync(docPath)) {
      io.stderr(`--doc ${docPath} does not exist`);
      return 2;
    }
    let current: unknown;
    try { current = readJson(docPath); } catch (err) {
      io.stderr(`${docPath}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
      return 1;
    }
    if (!isEpisodeDocument(current)) {
      io.stderr(`${docPath} is not an animation-studio EpisodeDocument (needs id, set, shots)`);
      return 1;
    }
    const result = applyRecipeToEpisode(current, recipe);
    const changed = result.changes.length > 0;
    if (changed) {
      writeFileSync(docPath, `${JSON.stringify(result.doc, null, 2)}\n`);
      const historyPath = episodeHistoryPath(docPath);
      const history = existsSync(historyPath) ? (readJson(historyPath) as unknown[]) : [];
      writeFileSync(historyPath, `${JSON.stringify([...(Array.isArray(history) ? history : []), current].slice(-50), null, 2)}\n`);
    }
    if (json) {
      io.stdout(JSON.stringify({ ok: true, target: "episode", path: docPath, recipeId: recipe.id, changed, changes: result.changes, notes: result.notes, warnings }, null, 2));
      return 0;
    }
    for (const w of warnings) io.stderr(`warning: ${w}`);
    io.stdout(changed ? `applied look recipe ${recipe.id} to ${docPath}` : `look recipe ${recipe.id} already applied to ${docPath} (no change)`);
    for (const c of result.changes) io.stdout(`  ${c}`);
    for (const n of result.notes) io.stdout(`  note: ${n}`);
    if (changed) io.stdout("  undo: pnpm scene undo");
    return 0;
  }

  const lookPath = resolve(io.cwd, AURA_LOOK_FILE);
  let existing: unknown;
  if (existsSync(lookPath)) {
    try { existing = readJson(lookPath); } catch (err) {
      io.stderr(`${lookPath}: invalid JSON (${err instanceof Error ? err.message : String(err)}); fix or delete it first`);
      return 1;
    }
  }
  const next = mergeAuraLookFile(existing, recipe);
  const changed = JSON.stringify(existing) !== JSON.stringify(next);
  if (changed) {
    mkdirSync(dirname(lookPath), { recursive: true });
    writeFileSync(lookPath, `${JSON.stringify(next, null, 2)}\n`);
  }
  if (json) {
    io.stdout(JSON.stringify({ ok: true, target: "aura.look.json", path: lookPath, recipeId: recipe.id, changed, apply: recipe.apply, warnings }, null, 2));
    return 0;
  }
  for (const w of warnings) io.stderr(`warning: ${w}`);
  io.stdout(changed ? `wrote ${lookPath} (recipe ${recipe.id})` : `${lookPath} already carries recipe ${recipe.id} (no change)`);
  io.stdout(`  apply: ${JSON.stringify(recipe.apply)}`);
  const first = recipe.entry[0];
  if (first) io.stdout(`  wire it in code: ${first.symbol} — ${first.note}`);
  return 0;
}

// ---------------------------------------------------------------------------
// Command registrations
// ---------------------------------------------------------------------------
export const looksFindCommand: AuraCliCommand = {
  name: "looks find",
  owner: "prd13",
  summary: "Find up to 3 look recipes for a brief (BM25 over title, signature, tags, mechanism and facets) with the matched terms",
  usage: [
    "aura3d looks find \"<brief>\" [--family <family>] [--light <light>] [--camera <camera>] [--simple] [--limit 3] [--json]",
    `  --family  one of ${LOOK_FAMILIES.join(", ")}`,
    `  --light   one of ${LOOK_LIGHTS.join(", ")}`,
    `  --camera  one of ${LOOK_CAMERAS.join(", ")}`,
    "  --simple  prefer recipes that apply the fewest mechanisms",
    "  --limit   number of results (1..20, default 3)",
    "  --json    machine-readable results with scores and matched terms"
  ].join("\n"),
  run: (argv, io) => runLooksFind(argv, io)
};

export const looksShowCommand: AuraCliCommand = {
  name: "looks show",
  owner: "prd13",
  summary: "Print a full look recipe: signature, mechanism, motion risk, check, build, control, transfer, entry points and apply block",
  usage: "aura3d looks show <id> [--json]",
  run: (argv, io) => runLooksShow(argv, io)
};

export const looksApplyCommand: AuraCliCommand = {
  name: "looks apply",
  owner: "prd13",
  summary: "Apply a look recipe to an animation-studio document (set post pass, template, lookRecipeId; undoable) or to aura.look.json",
  usage: [
    "aura3d looks apply <id> [--doc <episode.json>] [--json]",
    "  --doc   EpisodeDocument to edit (default: dist/scene/working.document.json when present, else aura.look.json in this directory)",
    "  --json  machine-readable result"
  ].join("\n"),
  run: (argv, io) => runLooksApply(argv, io)
};

export const looksValidateCommand: AuraCliCommand = {
  name: "looks validate",
  owner: "prd13",
  summary: "Validate look recipes (standalone and style-pack) against the schema and the engine's preset, stock, pass and template ids",
  usage: "aura3d looks validate [<id> | --all] [--json]",
  run: (argv, io) => runLooksValidate(argv, io)
};
