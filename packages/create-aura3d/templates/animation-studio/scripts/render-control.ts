/**
 * render-control.ts — ExplainerMotion Part II LR-WP-3: `scene render --control`.
 *
 * After the look take renders (default `dist/episodes/scene/`), the matched control take renders the
 * same document with the look recipe's `control.overrides` applied (`applyControlOverrides`), with
 * the same range, aspect, fps and seed, into `dist/episodes/scene-control/`. `compare.json` beside
 * the control take pairs both takes' stills and telemetry for the `compare_takes` MCP tool and a
 * judge prompt ("what does the look add, and does it survive motion?").
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { EpisodeDocument } from "../src/episode-document.js";
import { CONTROL_JUDGE_PROMPT, planControlTake, type ControlTakePlan } from "../src/look-control.js";
import type { LookRecipe } from "../src/style-pack.js";
import { resolveLookRecipe } from "./lib/look-recipes.js";

const TEMPLATE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const CONTROL_OUT_DIR = "dist/episodes/scene-control";
export const CONTROL_DOC_PATH = "dist/scene/control.document.json";
export const LOOK_COMPARE_SCHEMA = "aura3d.look-compare/1.0" as const;
const STILL_IDS = ["first", "dialogue", "action", "final"] as const;
const ASPECT_DIRS = [
  { aspect: "16:9", sub: "" },
  { aspect: "16:9", sub: "16x9" },
  { aspect: "9:16", sub: "9x16" }
] as const;

interface ManifestShape {
  readonly aspect?: string;
  readonly fps?: number;
  readonly frameCount?: number;
  readonly width?: number;
  readonly height?: number;
  readonly backend?: string;
  readonly glRenderer?: string;
  readonly realGpuVerified?: boolean;
  readonly stills?: Partial<Record<(typeof STILL_IDS)[number], string>>;
  readonly temporalShutter?: unknown;
  readonly control?: unknown;
}

interface SummaryShape {
  readonly ready?: { readonly lookPostPass?: string; readonly renderHost?: string };
  readonly dHashMaxHamming?: number;
  readonly determinism?: { readonly pass?: boolean; readonly maxHamming?: number };
  readonly frameRate?: number;
  readonly frameCount?: number;
}

export interface TakeTelemetry {
  readonly dir: string;
  readonly backend?: string;
  readonly glRenderer?: string;
  readonly realGpuVerified?: boolean;
  readonly renderHost?: string;
  readonly lookPostPass?: string;
  readonly fps?: number;
  readonly frameCount?: number;
  readonly width?: number;
  readonly height?: number;
  readonly dHashMaxHamming?: number;
  readonly determinismPass?: boolean;
  readonly temporalShutter?: unknown;
}

export interface LookCompareFile {
  readonly schema: typeof LOOK_COMPARE_SCHEMA;
  readonly recipeId: string;
  readonly control: { readonly description: string; readonly overrides: Readonly<Record<string, unknown>> };
  readonly changes: readonly string[];
  readonly notes: readonly string[];
  /** True when both takes have the same aspect set, fps, frame count and size. */
  readonly matched: boolean;
  readonly mismatches: readonly string[];
  readonly judgePrompt: string;
  readonly takes: { readonly look: readonly TakeTelemetry[]; readonly control: readonly TakeTelemetry[] };
  /** One entry per aspect × still; each `compareTakes` value is a ready `compare_takes` tool input. */
  readonly pairs: readonly {
    readonly aspect: string;
    readonly still: string;
    readonly look: string;
    readonly control: string;
    readonly compareTakes: { readonly takes: readonly { readonly name: string; readonly pngPath: string }[]; readonly outContactSheetPath: string };
  }[];
  readonly createdAt: string;
}

export interface CompareIo {
  readonly exists: (path: string) => boolean;
  readonly readJson: (path: string) => unknown;
}

const nodeIo: CompareIo = { exists: existsSync, readJson: (p) => JSON.parse(readFileSync(p, "utf8")) as unknown };

function takeDirs(root: string, io: CompareIo): { aspect: string; dir: string; manifest: ManifestShape; summary: SummaryShape }[] {
  const out: { aspect: string; dir: string; manifest: ManifestShape; summary: SummaryShape }[] = [];
  for (const { aspect, sub } of ASPECT_DIRS) {
    const dir = sub ? join(root, sub) : root;
    const mPath = join(dir, "plate-manifest.json");
    const sPath = join(dir, "render-live-summary.json");
    if (!io.exists(mPath) || !io.exists(sPath)) continue;
    const manifest = io.readJson(mPath) as ManifestShape;
    out.push({ aspect: manifest.aspect ?? aspect, dir, manifest, summary: io.readJson(sPath) as SummaryShape });
  }
  // `--aspect both` writes a top-level 16:9 manifest copy *and* the 16x9/ subdir; keep the subdir.
  const hasSub = out.some((t) => t.dir !== root);
  return hasSub ? out.filter((t) => t.dir !== root) : out;
}

function telemetry(t: { dir: string; manifest: ManifestShape; summary: SummaryShape }): TakeTelemetry {
  return {
    dir: t.dir,
    backend: t.manifest.backend,
    glRenderer: t.manifest.glRenderer,
    realGpuVerified: t.manifest.realGpuVerified,
    renderHost: t.summary.ready?.renderHost,
    lookPostPass: t.summary.ready?.lookPostPass,
    fps: t.manifest.fps,
    frameCount: t.manifest.frameCount,
    width: t.manifest.width,
    height: t.manifest.height,
    dHashMaxHamming: t.summary.dHashMaxHamming,
    determinismPass: t.summary.determinism?.pass,
    ...(t.manifest.temporalShutter !== undefined ? { temporalShutter: t.manifest.temporalShutter } : {})
  };
}

/** Build `compare.json` from the two take directories (reads manifests + summaries only). */
export function buildLookCompare(
  lookRoot: string,
  controlRoot: string,
  recipe: Pick<LookRecipe, "id" | "control">,
  plan: Pick<ControlTakePlan, "changes" | "notes">,
  io: CompareIo = nodeIo,
  now: Date = new Date()
): LookCompareFile {
  const look = takeDirs(lookRoot, io);
  const control = takeDirs(controlRoot, io);
  const mismatches: string[] = [];
  if (look.length === 0) mismatches.push(`no look take under ${lookRoot} (render it first: scene render)`);
  if (control.length === 0) mismatches.push(`no control take under ${controlRoot}`);
  const pairs: LookCompareFile["pairs"][number][] = [];
  for (const l of look) {
    const c = control.find((x) => x.aspect === l.aspect);
    if (!c) {
      mismatches.push(`${l.aspect}: no control take`);
      continue;
    }
    for (const key of ["fps", "frameCount", "width", "height"] as const) {
      if (l.manifest[key] !== c.manifest[key]) mismatches.push(`${l.aspect}: ${key} ${String(l.manifest[key])} (look) vs ${String(c.manifest[key])} (control)`);
    }
    for (const still of STILL_IDS) {
      const ls = l.manifest.stills?.[still];
      const cs = c.manifest.stills?.[still];
      if (!ls || !cs) continue;
      const lookPng = resolve(l.dir, ls);
      const controlPng = resolve(c.dir, cs);
      pairs.push({
        aspect: l.aspect,
        still,
        look: lookPng,
        control: controlPng,
        compareTakes: {
          takes: [{ name: "look", pngPath: lookPng }, { name: "control", pngPath: controlPng }],
          outContactSheetPath: resolve(controlRoot, "contact-sheets", `${l.aspect.replace(":", "x")}-${still}.png`)
        }
      });
    }
  }
  for (const c of control) if (!look.some((l) => l.aspect === c.aspect)) mismatches.push(`${c.aspect}: control take has no look take`);
  return {
    schema: LOOK_COMPARE_SCHEMA,
    recipeId: recipe.id,
    control: { description: recipe.control.description, overrides: recipe.control.overrides as Readonly<Record<string, unknown>> },
    changes: plan.changes,
    notes: plan.notes,
    matched: mismatches.length === 0 && pairs.length > 0,
    mismatches,
    judgePrompt: CONTROL_JUDGE_PROMPT,
    takes: { look: look.map(telemetry), control: control.map(telemetry) },
    pairs,
    createdAt: now.toISOString()
  };
}

export interface RunControlTakeOptions {
  readonly docPath: string;
  /** Directory of the look take (the plain `scene render` output). */
  readonly lookDir: string;
  /** Recipe id (default: the document's `lookRecipeId`). */
  readonly recipeId?: string;
  readonly controlDir?: string;
  /** Run the renderer with these env overrides; returns the exit status. */
  readonly run: (env: Record<string, string>) => number;
}

/** Plan, render and compare the matched control take. Returns the process exit status. */
export function runControlTake(opts: RunControlTakeOptions): number {
  const doc = JSON.parse(readFileSync(opts.docPath, "utf8")) as EpisodeDocument;
  const recipeId = opts.recipeId ?? doc.lookRecipeId;
  if (!recipeId) {
    console.error("render --control: the document has no lookRecipeId; apply a style pack or `aura3d looks apply <id>`, or pass --recipe <id>");
    return 1;
  }
  let recipe: LookRecipe;
  let plan: ControlTakePlan;
  try {
    recipe = resolveLookRecipe(recipeId).recipe;
    plan = planControlTake(doc, recipe);
  } catch (err) {
    console.error(`render --control: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
  if (plan.changes.length === 0) {
    console.error(`render --control: recipe ${recipe.id} removes nothing this episode shows, so both takes would be identical. ${plan.notes.join("; ")}`);
    return 1;
  }
  const controlDocPath = resolve(TEMPLATE_DIR, CONTROL_DOC_PATH);
  const controlDir = opts.controlDir ?? resolve(TEMPLATE_DIR, CONTROL_OUT_DIR);
  mkdirSync(dirname(controlDocPath), { recursive: true });
  mkdirSync(controlDir, { recursive: true });
  writeFileSync(controlDocPath, `${JSON.stringify(plan.doc, null, 2)}\n`);
  console.log(`[render --control] recipe ${recipe.id}: ${recipe.control.description}`);
  for (const c of plan.changes) console.log(`  ${c}`);
  for (const n of plan.notes) console.log(`  note: ${n}`);
  // render-live applies the same overrides itself (`--control`) and records them in the plate manifest;
  // control.document.json is written for inspection only.
  const status = opts.run({
    AURA_DOCUMENT: opts.docPath,
    AURA_OUTPUT_DIR: controlDir,
    AURA_CONTROL: "1",
    AURA_CONTROL_RECIPE: recipe.id
  });
  if (status !== 0) return status;
  const compare = buildLookCompare(opts.lookDir, controlDir, recipe, plan);
  const comparePath = join(controlDir, "compare.json");
  writeFileSync(comparePath, `${JSON.stringify(compare, null, 2)}\n`);
  console.log(`[render --control] ${comparePath} (${compare.pairs.length} still pair(s)${compare.matched ? "" : `; NOT matched: ${compare.mismatches.join("; ")}`})`);
  return compare.matched ? 0 : 1;
}
