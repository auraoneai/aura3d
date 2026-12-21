/**
 * ExplainerMotion Part II LR-WP-3 — `aura3d look control`: the matched control take for scene projects.
 *
 * Captures the same shot list as a look-dev take with the recipe's `control.overrides` applied to
 * `aura.look.json` (one mechanism removed, everything else locked), into `<take>/control/`, then writes
 * `<take>/compare.json` pairing every look PNG with its control PNG (ready `compare_takes` inputs plus
 * a judge prompt). `aura.look.json` is restored after the capture; for a pending remote capture the
 * controlled look file is embedded in `capture-request.json` (`lookFile`) so the runner applies it.
 *
 * Animation-studio episodes use `pnpm scene render --control` instead (template `src/look-control.ts`).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { AuraCliCommand } from "../contracts/commands.js";
import { runLookCapture, type LookCaptureDeps } from "./capture.js";
import { AURA_LOOK_FILE, mergeAuraLookFile, type AuraLookFile } from "./find.js";
import { defaultLookRecipeDir, defaultStylePackDir, findLookRecipe, loadLookRecipes, type LookControlOverrides, type LookRecipe, type LookRecipeApply } from "./recipe.js";

type Io = Parameters<AuraCliCommand["run"]>[1];

export const LOOK_CONTROL_COMPARE_SCHEMA = "aura3d.look-compare/1.0" as const;
export const LOOK_CONTROL_JUDGE_PROMPT =
  "Two matched takes of the same shots: LOOK (the recipe applied) and CONTROL (the recipe's one defining mechanism removed; seed, camera, lens, lights, blocking and frames locked). What does the look add, and does it survive motion? Name the frames where the difference is clearest and any frame where the look breaks (swimming patterns, flicker, detached reflections, crawling shadow edges).";

/** Pure: `recipe.apply` with `control.overrides` applied (null removes a key; values swap it). */
export function controlledApply(apply: LookRecipeApply, overrides: LookControlOverrides): { apply: LookRecipeApply; extra: Record<string, unknown> } {
  const next: Record<string, unknown> = { ...apply };
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(overrides)) {
    if (key === "lookPreset" || key === "npr" || key === "filmStock" || key === "motionBlur") {
      if (value === null) delete next[key];
      else next[key] = value;
    } else if (key === "lookPostPass") {
      next.lookPostPass = value;
    } else {
      // materialFamily / weather / shadows have no `apply` key: the scene reads them from `control`.
      extra[key] = value;
    }
  }
  return { apply: next as LookRecipeApply, extra };
}

/** Pure: the `aura.look.json` value for the control take. */
export function controlLookFile(existing: unknown, recipe: LookRecipe): AuraLookFile {
  const base = mergeAuraLookFile(existing, recipe);
  const { apply, extra } = controlledApply(recipe.apply, recipe.control.overrides);
  return { ...base, apply, control: { recipeId: recipe.id, overrides: recipe.control.overrides, ...(Object.keys(extra).length > 0 ? { remove: extra } : {}) } };
}

function pngsUnder(dir: string): string[] {
  const out: string[] = [];
  const visit = (d: string): void => {
    if (!existsSync(d)) return;
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "control" && entry.name !== "contact-sheets") visit(p);
      } else if (entry.name.endsWith(".png")) out.push(p);
    }
  };
  visit(dir);
  return out.sort();
}

export interface LookControlCompare {
  readonly schema: typeof LOOK_CONTROL_COMPARE_SCHEMA;
  readonly recipeId: string;
  readonly control: { readonly description: string; readonly overrides: LookControlOverrides };
  readonly matched: boolean;
  readonly mismatches: readonly string[];
  readonly judgePrompt: string;
  readonly takes: { readonly look: { readonly dir: string; readonly pngs: number }; readonly control: { readonly dir: string; readonly pngs: number } };
  readonly pairs: readonly {
    readonly shot: string;
    readonly look: string;
    readonly control: string;
    readonly compareTakes: { readonly takes: readonly { readonly name: string; readonly pngPath: string }[]; readonly outContactSheetPath: string };
  }[];
  readonly createdAt: string;
}

/** Pair look and control PNGs by relative path (same shot list ⇒ same file names). */
export function buildLookControlCompare(takeDir: string, controlDir: string, recipe: LookRecipe, now: Date = new Date()): LookControlCompare {
  const look = pngsUnder(takeDir).map((p) => relative(takeDir, p));
  const control = new Set(pngsUnder(controlDir).map((p) => relative(controlDir, p)));
  const mismatches: string[] = [];
  const pairs: LookControlCompare["pairs"][number][] = [];
  for (const rel of look) {
    if (!control.has(rel)) {
      mismatches.push(`${rel}: no control capture`);
      continue;
    }
    control.delete(rel);
    const lookPng = join(takeDir, rel);
    const controlPng = join(controlDir, rel);
    pairs.push({
      shot: rel.replace(/\.png$/, ""),
      look: lookPng,
      control: controlPng,
      compareTakes: { takes: [{ name: "look", pngPath: lookPng }, { name: "control", pngPath: controlPng }], outContactSheetPath: join(takeDir, "contact-sheets", rel) }
    });
  }
  for (const rel of control) mismatches.push(`${rel}: control capture has no look capture`);
  if (look.length === 0) mismatches.push(`no look captures under ${takeDir}`);
  return {
    schema: LOOK_CONTROL_COMPARE_SCHEMA,
    recipeId: recipe.id,
    control: recipe.control,
    matched: mismatches.length === 0 && pairs.length > 0,
    mismatches,
    judgePrompt: LOOK_CONTROL_JUDGE_PROMPT,
    takes: { look: { dir: takeDir, pngs: look.length }, control: { dir: controlDir, pngs: pairs.length + control.size } },
    pairs,
    createdAt: now.toISOString()
  };
}

/** Newest numbered look-dev round under dist/lookdev (the take the control is matched to). */
export function latestLookdevRound(cwd: string): string | undefined {
  const root = resolve(cwd, "dist/lookdev");
  if (!existsSync(root)) return undefined;
  const rounds = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && /^\d+$/.test(e.name)).map((e) => Number(e.name));
  return rounds.length === 0 ? undefined : join(root, String(Math.max(...rounds)));
}

export interface LookControlDeps extends LookCaptureDeps {
  readonly recipeDirs?: readonly string[];
  readonly stylePackDirs?: readonly string[];
}

const PASSTHROUGH = ["route", "shots", "viewports", "runner", "remote-cmd", "from"];

export async function runLookControl(argv: readonly string[], io: Io, deps: LookControlDeps = {}): Promise<number> {
  const flags = new Map<string, string>();
  const switches = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags.set(a.slice(2), next);
      i += 1;
    } else switches.add(a.slice(2));
  }
  const json = switches.has("json");
  const id = flags.get("recipe");
  if (!id) {
    io.stderr(`usage: ${lookControlCommand.usage}`);
    return 2;
  }
  const packDirs = deps.stylePackDirs ?? [defaultStylePackDir(io.cwd)].filter((d): d is string => d !== undefined);
  const catalog = loadLookRecipes(deps.recipeDirs ?? [defaultLookRecipeDir()], packDirs);
  const hit = findLookRecipe(catalog.recipes, id);
  if (!hit) {
    io.stderr(`unknown look recipe "${id}" (aura3d looks find "<brief>" lists ids)`);
    return 1;
  }
  const recipe = hit.recipe;
  const takeDir = flags.has("take") ? resolve(io.cwd, flags.get("take")!) : latestLookdevRound(io.cwd);
  if (!takeDir || !existsSync(takeDir)) {
    io.stderr("no look take to match: run `aura3d look capture` first or pass --take <dir>");
    return 2;
  }
  const controlDir = join(takeDir, "control");
  mkdirSync(controlDir, { recursive: true });

  const lookPath = resolve(io.cwd, AURA_LOOK_FILE);
  const hadLook = existsSync(lookPath);
  const original = hadLook ? readFileSync(lookPath, "utf8") : undefined;
  let existing: unknown;
  if (original !== undefined) {
    try { existing = JSON.parse(original); } catch {
      io.stderr(`${lookPath}: invalid JSON; fix it first`);
      return 1;
    }
  }
  const controlled = controlLookFile(existing, recipe);
  writeFileSync(join(controlDir, "aura.look.control.json"), `${JSON.stringify(controlled, null, 2)}\n`);

  const captureArgs = ["--out", controlDir, "--json"];
  for (const key of PASSTHROUGH) {
    const v = flags.get(key);
    if (v !== undefined) captureArgs.push(`--${key}`, v);
  }
  const captured: string[] = [];
  const captureIo: Io = { ...io, stdout: (s: string) => captured.push(s), stderr: (s: string) => io.stderr(s) };
  let status: number;
  try {
    writeFileSync(lookPath, `${JSON.stringify(controlled, null, 2)}\n`);
    status = await runLookCapture(captureArgs, captureIo, deps);
  } finally {
    if (original !== undefined) writeFileSync(lookPath, original);
    else rmSync(lookPath, { force: true });
  }
  const requestPath = join(controlDir, "capture-request.json");
  if (existsSync(requestPath)) {
    const request = JSON.parse(readFileSync(requestPath, "utf8")) as Record<string, unknown>;
    writeFileSync(requestPath, `${JSON.stringify({ ...request, lookFile: { path: AURA_LOOK_FILE, contents: controlled } }, null, 2)}\n`);
  }
  if (status !== 0) {
    if (json) io.stdout(JSON.stringify({ ok: false, pending: status === 2, recipeId: recipe.id, takeDir, controlDir, capture: captured.join("\n") }, null, 2));
    else io.stderr(`control capture not complete (status ${status}); when the remote run finishes: aura3d look control --recipe ${recipe.id} --take ${takeDir} --from <reports dir>  (capture-request.json carries the controlled aura.look.json as lookFile)`);
    return status;
  }
  const compare = buildLookControlCompare(takeDir, controlDir, recipe);
  const comparePath = join(takeDir, "compare.json");
  writeFileSync(comparePath, `${JSON.stringify(compare, null, 2)}\n`);
  if (json) io.stdout(JSON.stringify({ ok: compare.matched, recipeId: recipe.id, comparePath, pairs: compare.pairs.length, mismatches: compare.mismatches }, null, 2));
  else {
    io.stdout(`control take for ${recipe.id}: ${controlDir}`);
    io.stdout(`compare: ${comparePath} (${compare.pairs.length} pair(s))`);
    for (const m of compare.mismatches) io.stderr(`  mismatch: ${m}`);
    io.stdout(`judge: ${compare.judgePrompt}`);
  }
  return compare.matched ? 0 : 1;
}

export const lookControlCommand: AuraCliCommand = {
  name: "look control",
  owner: "prd13",
  summary: "Capture the matched control take (look recipe's control.overrides applied, everything else locked) and write compare.json beside the take",
  usage: [
    "aura3d look control --recipe <id> [--take dist/lookdev/<n>] [--route /] [--shots ...] [--viewports ...] [--runner remote|local|gh-actions] [--remote-cmd <cmd>] [--from <reports-dir>] [--json]",
    "  --take  the look-dev round to match (default: the newest dist/lookdev/<n>); captures go to <take>/control/",
    "  animation-studio episodes: pnpm scene render --control"
  ].join("\n"),
  run: (argv, io) => runLookControl(argv, io)
};
