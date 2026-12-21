/**
 * look-recipes.ts — find a look recipe by id from a scaffolded project (Node side).
 *
 * Sources, first hit wins: every style pack's `recipe` block (`style-packs/*.json`), then standalone
 * recipes in `<project>/look-recipes/`, an installed `@aura3d/cli` (`node_modules/@aura3d/cli/data/look-recipes`)
 * and, inside the monorepo, `packages/aura3d-cli/data/look-recipes`. Each recipe is validated with the
 * template's copy of `validateLookRecipe`; an invalid recipe is an error, never a silent skip.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readStylePackFiles, STYLE_PACKS_DIR, validateLookRecipe, type LookRecipe } from "../../src/style-pack.js";

const TEMPLATE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Standalone recipe directories to search, in order (only existing ones). */
export function standaloneRecipeDirs(projectRoot: string = TEMPLATE_ROOT): string[] {
  const candidates = [
    join(projectRoot, "look-recipes"),
    join(projectRoot, "node_modules", "@aura3d", "cli", "data", "look-recipes"),
    resolve(projectRoot, "..", "..", "..", "aura3d-cli", "data", "look-recipes")
  ];
  return candidates.filter((d) => existsSync(d));
}

export interface ResolvedLookRecipe {
  readonly recipe: LookRecipe;
  readonly source: "style-pack" | "standalone";
  readonly file: string;
}

/** Resolve `id` to a validated recipe, or throw with the reason (unknown id / invalid recipe). */
export function resolveLookRecipe(
  id: string,
  opts: { readonly stylePackDir?: string; readonly recipeDirs?: readonly string[] } = {}
): ResolvedLookRecipe {
  const packDir = opts.stylePackDir ?? STYLE_PACKS_DIR;
  if (existsSync(packDir)) {
    for (const f of readStylePackFiles(packDir)) {
      const raw = (f.raw as { recipe?: unknown } | undefined)?.recipe as { id?: unknown } | undefined;
      if (!raw || raw.id !== id) continue;
      const errors = validateLookRecipe(raw);
      if (errors.length > 0) throw new Error(`look recipe ${id} (${f.file}) is invalid: ${errors.join("; ")}`);
      return { recipe: raw as unknown as LookRecipe, source: "style-pack", file: f.file };
    }
  }
  for (const dir of opts.recipeDirs ?? standaloneRecipeDirs()) {
    const file = join(dir, `${id}.json`);
    if (!existsSync(file)) continue;
    const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
    const errors = validateLookRecipe(raw, id);
    if (errors.length > 0) throw new Error(`look recipe ${id} (${file}) is invalid: ${errors.join("; ")}`);
    return { recipe: raw as LookRecipe, source: "standalone", file };
  }
  const searched = [packDir, ...(opts.recipeDirs ?? standaloneRecipeDirs())];
  const known = searched.filter((d) => existsSync(d)).flatMap((d) => readdirSync(d).filter((n) => n.endsWith(".json")).map((n) => n.replace(/\.json$/, "")));
  throw new Error(`unknown look recipe "${id}" (searched ${searched.join(", ")}; ${known.length} file(s) present)`);
}
