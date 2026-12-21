/**
 * ExplainerMotion Part II LR-WP-1 — `LookRecipe` (`aura3d.look-recipe/1.0`): one testable recipe
 * schema for everything look-shaped (engine looks, film stocks, NPR passes, set templates and the
 * `recipe` block embedded in every animation-studio style pack).
 *
 * Standalone recipes ship in `packages/aura3d-cli/data/look-recipes/*.json`; style-pack recipes are
 * read from the animation-studio template's `style-packs/*.json`. Load order: standalone first, then
 * pack recipes; a duplicate id anywhere is an error.
 *
 * The animation-studio template carries a structurally identical copy of these types and of
 * `validateLookRecipe` in `templates/animation-studio/src/style-pack.ts` (scaffolded projects cannot
 * import `@aura3d/cli` at runtime). `tests/unit/aura3d-cli/look-recipes.test.ts` asserts the two
 * key lists, id lists and verdicts stay identical.
 */

import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const LOOK_RECIPE_SCHEMA = "aura3d.look-recipe/1.0" as const;

export type LookFamily = "optics" | "cinematography" | "graphic" | "painterly" | "material" | "nature" | "architecture" | "science" | "sculpture" | "print" | "textile" | "surreal";
export type LookCamera = "locked" | "push-in" | "pull-back" | "track" | "follow" | "orbit" | "overhead" | "tilt" | "crane";
export type LookMovement = "turn" | "reveal" | "transfer" | "flow" | "impact" | "growth" | "decay" | "loop";
export type LookLight = "day" | "golden" | "overcast" | "night" | "studio" | "practical" | "underwater" | "space";
export type LookBackend = "webgpu" | "webgl2";

/** Mirrors `SetTemplate641Id` in templates/animation-studio/src/episode-document.ts. */
export type SetTemplate641Id = "studio" | "garage" | "office" | "kitchen" | "moon-garden" | "space-station" | "meadow" | "cosmic-stage" | "history-diorama" | "broadcast-desk";
/** Mirrors `SetLookPostPassId` in templates/animation-studio/src/episode-document.ts. */
export type SetLookPostPassId = "none" | "kodak-2383" | "tungsten-500t" | "edinburgh-35mm" | "engraving-hatch" | "painted-valley" | "oil-paint" | "watercolour" | "moebius-ink";

export interface LookControlOverrides {
  readonly lookPreset?: string | null;
  readonly npr?: string | null;
  readonly filmStock?: string | null;
  readonly lookPostPass?: SetLookPostPassId;
  readonly materialFamily?: Partial<Record<string, string>>;
  readonly motionBlur?: null;
  readonly weather?: null;
  /** Remove VSM / real shadow maps (`set.enhancement641.vsmShadows` + `set.realShadows` off in animation-studio). */
  readonly shadows?: null;
}

export interface LookRecipeApply {
  /** `looks.preset` id. */
  readonly lookPreset?: string;
  /** `looks.npr` id. */
  readonly npr?: string;
  /** `effects.filmStock` stock. */
  readonly filmStock?: string;
  readonly setTemplateId?: SetTemplate641Id;
  readonly lookPostPass?: SetLookPostPassId;
  /** `environments.*` builder id. */
  readonly environment?: string;
  readonly motionBlur?: { readonly shutter: number; readonly samples?: number; readonly temporalSubframes?: number };
}

export interface LookRecipe {
  readonly schema: typeof LOOK_RECIPE_SCHEMA;
  readonly id: string;
  readonly title: string;
  readonly family: LookFamily;
  readonly camera: LookCamera;
  readonly movement: LookMovement;
  readonly light: LookLight;
  readonly tags: readonly string[];
  /** One sentence: what the viewer sees that makes this look recognisable. */
  readonly signature: string;
  /** How Aura3D produces it: the engine nodes/presets/passes involved. */
  readonly mechanism: string;
  /** What usually breaks in motion with this look. */
  readonly risk: string;
  /** The one observable check to run on the moving test (frame range or beat). */
  readonly check: string;
  readonly build: { readonly form: string; readonly surface: string; readonly optics: string; readonly timing: string };
  /** Matched control: overrides that remove the look's defining mechanism, everything else locked. */
  readonly control: { readonly description: string; readonly overrides: LookControlOverrides };
  readonly transfer: { readonly keep: string; readonly change: string };
  readonly entry: readonly { readonly symbol: string; readonly note: string }[];
  readonly apply: LookRecipeApply;
  /** Optional: backends the applied look needs; omitted = both. */
  readonly backends?: readonly LookBackend[];
  readonly proof?: { readonly still?: string; readonly clip?: string; readonly verifiedAt?: string; readonly gpu?: string };
}

// ---------------------------------------------------------------------------
// Allowed values. Every id list below is copied from engine / template source; the comment names the
// source, and look-recipes.test.ts re-reads those files to prove each id still exists there.
// ---------------------------------------------------------------------------
export const LOOK_FAMILIES: readonly LookFamily[] = ["optics", "cinematography", "graphic", "painterly", "material", "nature", "architecture", "science", "sculpture", "print", "textile", "surreal"];
export const LOOK_CAMERAS: readonly LookCamera[] = ["locked", "push-in", "pull-back", "track", "follow", "orbit", "overhead", "tilt", "crane"];
export const LOOK_MOVEMENTS: readonly LookMovement[] = ["turn", "reveal", "transfer", "flow", "impact", "growth", "decay", "loop"];
export const LOOK_LIGHTS: readonly LookLight[] = ["day", "golden", "overcast", "night", "studio", "practical", "underwater", "space"];
export const LOOK_BACKENDS: readonly LookBackend[] = ["webgpu", "webgl2"];

/** packages/engine/src/contracts/world.ts `AuraBiomeId` + contracts/looks.ts `AuraStudioLookId`. */
export const ENGINE_LOOK_IDS: readonly string[] = [
  "outdoor-day", "golden-hour", "overcast", "night-city", "polar-night", "alpine-snow", "interior-warm", "interior-neutral",
  "interior-industrial", "space", "underwater",
  "product-studio", "character-showcase", "arena-fight", "neon-arcade", "portrait", "cinematic", "illustrated"
];
/** packages/engine/src/agent-api/looks/looks.ts `NPR_LOOK_PRESET_ID_SET` (also the `looks.npr` ids). */
export const NPR_PRESET_IDS: readonly string[] = ["moebius-ink", "engraving-hatch", "comic-halftone", "sumi-e-wash", "anime-cel", "ps1-retro", "oil-impasto-strokes"];
/** packages/engine/src/agent-api/looks/looks.ts `EDINBURGH_LOOK_PRESET_ID_SET` (the ids `looks.preset` routes to optics). */
export const EDINBURGH_PRESET_IDS: readonly string[] = ["after-rain-white", "after-rain-haar", "after-rain-silver", "after-rain-firth", "after-rain-gilt", "after-rain-loch", "sunfall-cinema"];
/** Every id `looks.preset(id)` accepts: engine looks, the `studio|interior|daylight` profile aliases, `plain`, NPR and Edinburgh presets. */
export const LOOK_PRESET_IDS: readonly string[] = [...ENGINE_LOOK_IDS, "studio", "interior", "daylight", "plain", ...NPR_PRESET_IDS, ...EDINBURGH_PRESET_IDS];
/** packages/rendering/src/post/StylizedLooksShaders.ts `FILM_STOCK_PRESETS` keys (`effects.filmStock({ stock })`). */
export const FILM_STOCK_IDS: readonly string[] = ["edinburgh-35mm", "kodak-2383", "tungsten-500t"];
/** templates/animation-studio/src/episode-document.ts `SetTemplate641Id`. */
export const SET_TEMPLATE_IDS: readonly SetTemplate641Id[] = ["studio", "garage", "office", "kitchen", "moon-garden", "space-station", "meadow", "cosmic-stage", "history-diorama", "broadcast-desk"];
/** templates/animation-studio/src/episode-document.ts `SetLookPostPassId`. */
export const LOOK_POST_PASS_IDS: readonly SetLookPostPassId[] = ["none", "kodak-2383", "tungsten-500t", "edinburgh-35mm", "engraving-hatch", "painted-valley", "oil-paint", "watercolour", "moebius-ink"];
/** packages/engine/src/agent-api/nodes/environments.ts `envSourceBuilders` / `prd02EnvironmentBuilders` and environments.composite.ts world builders. */
export const ENVIRONMENT_IDS: readonly string[] = ["studio", "materialLab", "productHero", "nightCinematic", "metalStudio", "glassStudio", "neutral", "outdoor", "room", "space", "underwater"];
/** templates/animation-studio/src/episode-document.ts `SetMaterialFamily` (control `materialFamily` swaps). */
export const MATERIAL_FAMILY_IDS: readonly string[] = ["standard", "velvet", "subsurface", "carPaint", "galvanizedZinc", "wetPavement", "brushedMetal", "ceramic", "wood", "meadowClover"];
/** packages/engine/src/agent-api/nodes/types.ts motion-blur v2 `samples` set (8|12|16). */
export const MOTION_BLUR_SAMPLES: readonly number[] = [8, 12, 16];

/** Top-level `LookRecipe` keys, in declaration order (the template copy must match). */
export const LOOK_RECIPE_KEYS: readonly string[] = [
  "schema", "id", "title", "family", "camera", "movement", "light", "tags", "signature", "mechanism", "risk", "check",
  "build", "control", "transfer", "entry", "apply", "backends", "proof"
];
export const LOOK_RECIPE_APPLY_KEYS: readonly string[] = ["lookPreset", "npr", "filmStock", "setTemplateId", "lookPostPass", "environment", "motionBlur"];
export const LOOK_CONTROL_OVERRIDE_KEYS: readonly string[] = ["lookPreset", "npr", "filmStock", "lookPostPass", "materialFamily", "motionBlur", "weather", "shadows"];

/** Channel handles, "inspired by" credits and subscriber counts are banned (same rule as style packs). */
export const RECIPE_FORBIDDEN_ATTRIBUTION_RE = /@[A-Za-z0-9_]{3,}|inspired by|subscribers/i;

const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SYMBOL_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nonEmpty(errors: string[], label: string, value: unknown): void {
  if (typeof value !== "string" || value.trim().length === 0) errors.push(`${label}: must be a non-empty string`);
}

function oneOf(errors: string[], label: string, value: unknown, allowed: readonly (string | number)[]): void {
  if (!(allowed as readonly unknown[]).includes(value)) errors.push(`${label}: ${JSON.stringify(value)} is not one of ${allowed.join(", ")}`);
}

function unknownKeys(errors: string[], label: string, obj: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) errors.push(`${label}: unknown key "${key}"`);
}

function forbidden(value: unknown, path: string, hits: string[]): void {
  if (typeof value === "string") {
    if (RECIPE_FORBIDDEN_ATTRIBUTION_RE.test(value)) hits.push(`${path}: forbidden attribution text "${value}"`);
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => forbidden(item, `${path}[${i}]`, hits));
  } else if (isObject(value)) {
    for (const [k, item] of Object.entries(value)) {
      if (RECIPE_FORBIDDEN_ATTRIBUTION_RE.test(k)) hits.push(`${path}: forbidden attribution text in key "${k}"`);
      forbidden(item, `${path}.${k}`, hits);
    }
  }
}

/** Number of concrete mechanisms a recipe applies (used by `looks find --simple`). */
export function applyMechanismCount(recipe: Pick<LookRecipe, "apply">): number {
  return Object.values(recipe.apply ?? {}).filter((v) => v !== undefined).length;
}

/**
 * Validate a parsed recipe. Returns every error (empty = valid); never throws. `fileId` (JSON basename)
 * must equal `id` when given.
 */
export function validateLookRecipe(input: unknown, fileId?: string): string[] {
  const errors: string[] = [];
  if (!isObject(input)) return ["recipe must be a JSON object"];
  const r = input as Record<string, any>;
  unknownKeys(errors, "recipe", r, LOOK_RECIPE_KEYS);
  if (r.schema !== LOOK_RECIPE_SCHEMA) errors.push(`schema: must be "${LOOK_RECIPE_SCHEMA}"`);
  if (typeof r.id !== "string" || !KEBAB_RE.test(r.id)) errors.push(`id: ${JSON.stringify(r.id)} must be kebab-case`);
  if (fileId !== undefined && r.id !== fileId) errors.push(`id: ${JSON.stringify(r.id)} must equal filename "${fileId}"`);
  for (const key of ["title", "signature", "mechanism", "risk", "check"] as const) nonEmpty(errors, key, r[key]);
  oneOf(errors, "family", r.family, LOOK_FAMILIES);
  oneOf(errors, "camera", r.camera, LOOK_CAMERAS);
  oneOf(errors, "movement", r.movement, LOOK_MOVEMENTS);
  oneOf(errors, "light", r.light, LOOK_LIGHTS);

  if (!Array.isArray(r.tags) || r.tags.length < 5 || r.tags.length > 20) {
    errors.push("tags: must list 5–20 search terms");
  } else {
    r.tags.forEach((t: unknown, i: number) => nonEmpty(errors, `tags[${i}]`, t));
    if (new Set(r.tags.map((t: unknown) => String(t).toLowerCase())).size !== r.tags.length) errors.push("tags: duplicate tag");
  }

  if (!isObject(r.build)) errors.push("build: required");
  else {
    unknownKeys(errors, "build", r.build, ["form", "surface", "optics", "timing"]);
    for (const key of ["form", "surface", "optics", "timing"]) nonEmpty(errors, `build.${key}`, r.build[key]);
  }
  if (!isObject(r.transfer)) errors.push("transfer: required");
  else {
    unknownKeys(errors, "transfer", r.transfer, ["keep", "change"]);
    nonEmpty(errors, "transfer.keep", r.transfer.keep);
    nonEmpty(errors, "transfer.change", r.transfer.change);
  }
  if (!Array.isArray(r.entry) || r.entry.length === 0) errors.push("entry: must list at least one API entry point");
  else r.entry.forEach((e: unknown, i: number) => {
    if (!isObject(e)) { errors.push(`entry[${i}]: must be { symbol, note }`); return; }
    if (typeof e.symbol !== "string" || !SYMBOL_RE.test(e.symbol)) errors.push(`entry[${i}].symbol: ${JSON.stringify(e.symbol)} must be a dotted identifier`);
    nonEmpty(errors, `entry[${i}].note`, e.note);
  });

  // apply
  const apply = isObject(r.apply) ? r.apply : undefined;
  if (!apply) errors.push("apply: required");
  else {
    unknownKeys(errors, "apply", apply, LOOK_RECIPE_APPLY_KEYS);
    if (applyMechanismCount({ apply } as Pick<LookRecipe, "apply">) === 0) errors.push("apply: must set at least one mechanism");
    if (apply.lookPreset !== undefined) oneOf(errors, "apply.lookPreset", apply.lookPreset, LOOK_PRESET_IDS);
    if (apply.npr !== undefined) oneOf(errors, "apply.npr", apply.npr, NPR_PRESET_IDS);
    if (apply.filmStock !== undefined) oneOf(errors, "apply.filmStock", apply.filmStock, FILM_STOCK_IDS);
    if (apply.setTemplateId !== undefined) oneOf(errors, "apply.setTemplateId", apply.setTemplateId, SET_TEMPLATE_IDS);
    if (apply.lookPostPass !== undefined) oneOf(errors, "apply.lookPostPass", apply.lookPostPass, LOOK_POST_PASS_IDS);
    if (apply.environment !== undefined) oneOf(errors, "apply.environment", apply.environment, ENVIRONMENT_IDS);
    if (apply.motionBlur !== undefined) {
      const mb = apply.motionBlur;
      if (!isObject(mb)) errors.push("apply.motionBlur: must be { shutter, samples?, temporalSubframes? }");
      else {
        unknownKeys(errors, "apply.motionBlur", mb, ["shutter", "samples", "temporalSubframes"]);
        if (typeof mb.shutter !== "number" || !(mb.shutter > 0 && mb.shutter <= 1)) errors.push("apply.motionBlur.shutter: must be an exposure fraction in (0, 1]");
        if (mb.samples !== undefined) oneOf(errors, "apply.motionBlur.samples", mb.samples, MOTION_BLUR_SAMPLES);
        if (mb.temporalSubframes !== undefined && (typeof mb.temporalSubframes !== "number" || !Number.isInteger(mb.temporalSubframes) || mb.temporalSubframes < 1 || mb.temporalSubframes > 16)) {
          errors.push("apply.motionBlur.temporalSubframes: must be an integer 1..16");
        }
      }
    }
  }

  // control: exactly one override, and it must remove/swap something the recipe really uses.
  if (!isObject(r.control)) errors.push("control: required");
  else {
    unknownKeys(errors, "control", r.control, ["description", "overrides"]);
    nonEmpty(errors, "control.description", r.control.description);
    const ov = r.control.overrides;
    if (!isObject(ov) || Object.keys(ov).length === 0) errors.push("control.overrides: must be a non-empty object");
    else {
      unknownKeys(errors, "control.overrides", ov, LOOK_CONTROL_OVERRIDE_KEYS);
      if (Object.keys(ov).length !== 1) errors.push("control.overrides: must change exactly one mechanism (one key)");
      for (const key of ["lookPreset", "npr", "filmStock"] as const) {
        if (!(key in ov)) continue;
        const allowed = key === "lookPreset" ? LOOK_PRESET_IDS : key === "npr" ? NPR_PRESET_IDS : FILM_STOCK_IDS;
        if (ov[key] !== null) oneOf(errors, `control.overrides.${key}`, ov[key], allowed);
        if (apply && apply[key] === undefined) errors.push(`control.overrides.${key}: the recipe does not apply a ${key} to remove or swap`);
        if (apply && ov[key] !== null && ov[key] === apply[key]) errors.push(`control.overrides.${key}: must differ from apply.${key}`);
      }
      if ("lookPostPass" in ov) {
        oneOf(errors, "control.overrides.lookPostPass", ov.lookPostPass, LOOK_POST_PASS_IDS);
        if (apply && apply.lookPostPass === undefined) errors.push("control.overrides.lookPostPass: the recipe does not apply a lookPostPass to swap");
        if (apply && ov.lookPostPass === apply.lookPostPass) errors.push("control.overrides.lookPostPass: must differ from apply.lookPostPass");
      }
      if ("motionBlur" in ov) {
        if (ov.motionBlur !== null) errors.push("control.overrides.motionBlur: must be null (remove)");
        if (apply && apply.motionBlur === undefined) errors.push("control.overrides.motionBlur: the recipe does not apply motion blur to remove");
      }
      if ("weather" in ov && ov.weather !== null) errors.push("control.overrides.weather: must be null (remove)");
      if ("shadows" in ov && ov.shadows !== null) errors.push("control.overrides.shadows: must be null (remove)");
      if ("materialFamily" in ov) {
        const mf = ov.materialFamily;
        if (!isObject(mf) || Object.keys(mf).length !== 1) errors.push("control.overrides.materialFamily: must swap exactly one family { from: to }");
        else for (const [from, to] of Object.entries(mf)) {
          oneOf(errors, "control.overrides.materialFamily key", from, MATERIAL_FAMILY_IDS);
          oneOf(errors, `control.overrides.materialFamily.${from}`, to, MATERIAL_FAMILY_IDS);
          if (from === to) errors.push("control.overrides.materialFamily: from and to must differ");
        }
      }
    }
  }

  if (r.backends !== undefined) {
    if (!Array.isArray(r.backends) || r.backends.length === 0) errors.push("backends: must list at least one backend when present");
    else r.backends.forEach((b: unknown, i: number) => oneOf(errors, `backends[${i}]`, b, LOOK_BACKENDS));
  }
  if (r.proof !== undefined) {
    if (!isObject(r.proof)) errors.push("proof: must be an object");
    else {
      unknownKeys(errors, "proof", r.proof, ["still", "clip", "verifiedAt", "gpu"]);
      for (const key of ["still", "clip", "verifiedAt", "gpu"]) if (r.proof[key] !== undefined) nonEmpty(errors, `proof.${key}`, r.proof[key]);
    }
  }

  const hits: string[] = [];
  forbidden(input, "$", hits);
  errors.push(...hits);
  return errors;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------
export type LookRecipeSource = "standalone" | "style-pack";

export interface LoadedLookRecipe {
  readonly recipe: LookRecipe;
  readonly source: LookRecipeSource;
  readonly file: string;
  /** Style pack id when `source` is `style-pack`. */
  readonly packId?: string;
}

export interface LookRecipeFileReport {
  readonly file: string;
  readonly id: string;
  readonly source: LookRecipeSource;
  readonly errors: readonly string[];
}

export interface LookRecipeLoadResult {
  readonly recipes: readonly LoadedLookRecipe[];
  readonly reports: readonly LookRecipeFileReport[];
  readonly errors: readonly string[];
}

/** Root of the @aura3d/cli package (holds package.json and data/). */
function cliRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      try { if ((JSON.parse(readFileSync(manifest, "utf8")) as { name?: string }).name === "@aura3d/cli") return dir; } catch { /* keep walking */ }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

/** `data/look-recipes` inside the installed (or source) @aura3d/cli package. */
export function defaultLookRecipeDir(): string {
  return join(cliRoot(), "data", "look-recipes");
}

/**
 * The style-pack directory to read pack recipes from: the project's own `style-packs/` (an
 * animation-studio scaffold) wins; else the animation-studio template inside `create-aura3d` (monorepo
 * sibling or installed dependency). Undefined when none exists.
 */
export function defaultStylePackDir(cwd: string = process.cwd()): string | undefined {
  const own = resolve(cwd, "style-packs");
  if (existsSync(own) && readdirSync(own).some((f) => f.endsWith(".json"))) return own;
  const root = cliRoot();
  for (const base of [join(root, "..", "create-aura3d"), join(root, "..", "..", "create-aura3d"), join(root, "node_modules", "create-aura3d")]) {
    const dir = join(base, "templates", "animation-studio", "style-packs");
    if (existsSync(dir)) return dir;
  }
  return undefined;
}

function jsonFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => join(dir, f));
}

/**
 * Load standalone recipes from `recipeDirs` then the `recipe` block of every pack in `stylePackDirs`.
 * Invalid recipes are reported (never silently dropped from `reports`) and excluded from `recipes`;
 * duplicate ids are errors.
 */
export function loadLookRecipes(recipeDirs: readonly string[] = [defaultLookRecipeDir()], stylePackDirs: readonly string[] = []): LookRecipeLoadResult {
  const recipes: LoadedLookRecipe[] = [];
  const reports: LookRecipeFileReport[] = [];
  const errors: string[] = [];
  const seen = new Map<string, string>();
  const visited = new Set<string>();
  const real = (dir: string): string => { try { return realpathSync(dir); } catch { return resolve(dir); } };

  const admit = (raw: unknown, file: string, source: LookRecipeSource, fileId: string | undefined, packId?: string): void => {
    const recipeErrors = validateLookRecipe(raw, fileId);
    const id = isObject(raw) && typeof raw.id === "string" ? raw.id : basename(file, ".json");
    const all = [...recipeErrors];
    const prior = seen.get(id);
    if (prior) all.push(`duplicate recipe id "${id}" (also in ${prior})`);
    reports.push({ file, id, source, errors: all });
    if (all.length > 0) {
      errors.push(...all.map((e) => `${id} (${file}): ${e}`));
      return;
    }
    seen.set(id, file);
    recipes.push({ recipe: raw as LookRecipe, source, file, ...(packId ? { packId } : {}) });
  };

  for (const dir of recipeDirs) {
    if (visited.has(real(dir))) continue;
    visited.add(real(dir));
    for (const file of jsonFiles(dir)) {
      try { admit(JSON.parse(readFileSync(file, "utf8")), file, "standalone", basename(file, ".json")); }
      catch (err) {
        const message = `invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
        reports.push({ file, id: basename(file, ".json"), source: "standalone", errors: [message] });
        errors.push(`${basename(file, ".json")} (${file}): ${message}`);
      }
    }
  }
  for (const dir of stylePackDirs) {
    if (visited.has(real(dir))) continue;
    visited.add(real(dir));
    for (const file of jsonFiles(dir)) {
      let pack: unknown;
      try { pack = JSON.parse(readFileSync(file, "utf8")); }
      catch (err) {
        const message = `invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
        reports.push({ file, id: basename(file, ".json"), source: "style-pack", errors: [message] });
        errors.push(`${basename(file, ".json")} (${file}): ${message}`);
        continue;
      }
      const packId = isObject(pack) && typeof pack.id === "string" ? pack.id : basename(file, ".json");
      if (!isObject(pack) || pack.recipe === undefined) {
        const message = `style pack ${packId} has no recipe block`;
        reports.push({ file, id: `${packId}-look`, source: "style-pack", errors: [message] });
        errors.push(`${packId}-look (${file}): ${message}`);
        continue;
      }
      admit(pack.recipe, file, "style-pack", undefined, packId);
    }
  }
  return { recipes, reports, errors };
}

/** Find a loaded recipe by id. */
export function findLookRecipe(recipes: readonly LoadedLookRecipe[], id: string): LoadedLookRecipe | undefined {
  return recipes.find((r) => r.recipe.id === id);
}
