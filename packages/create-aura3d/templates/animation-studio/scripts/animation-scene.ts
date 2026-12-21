/**
 * animation-scene.ts — the AGENT-NATIVE Scene-Tool & Broadcast Factory CLI.
 *
 * The "AI prompt studio" does NOT need its own LLM. The creator is already in a signed-in
 * coding agent (Claude Code, Codex, …) — THAT agent is the director. It reads the creator's
 * natural language and drives the scene by running these commands. No separate model, no API
 * key. Every command edits a persisted EpisodeDocument through the validated scene tools, so
 * the agent has scene-authoring powers, not arbitrary-code powers.
 *
 * Core scene authoring:
 *   animation-scene new --prompt "<scene>" [--characters a,b] [--full] | --from <doc.json>
 *   animation-scene show | validate | undo
 *   animation-scene set <templateId> | set --query "<setting>"
 *   animation-scene set-look --style <toon|pbr> [--post <id>] [--cosmic <preset>] [--diorama <archetype>]
 *     [--render-host auto|aura-app|low-level] [--vsm on|off] [--foliage on|off] [--water on|off] [--aurora on|off]
 *   animation-scene cast add --id <id> (--query "..." | --file <path.glb>) [--scale s]
 *   animation-scene prop add --id <id> --query "..."
 *   animation-scene block --character <id> --shot <id> --to x,z [--yaw r] [--clip name]
 *   animation-scene camera --shot <id> [--preset establishing|two-shot|close-up] [--subject x,y,z]
 *   animation-scene gesture --character <id> --shot <id> --clip <name>
 *   animation-scene dress --prop <id> --at x,z [--scale s] [--feet f]  |  clear-props [--prop <id>]
 *   animation-scene dialogue --line <id> --speaker <id> --text "..." --start s [--end s] | --remove --line <id>
 *   animation-scene shot add|remove|retime --id <id> ...  |  retime  |  scale --character <id> --to s
 *
 * Unified Editorial & YouTube Broadcast Factory:
 *   animation-scene audio-sync [--provider elevenlabs|cartesia] [--voice <id>] [--music-stem <id>] [--music-prompt "..."] [--dry-run]
 *   animation-scene repace [--format short|long-form] [--min-shot <s>] [--max-shot <s>]
 *   animation-scene editorial set --composition <id> [--fps 24|30|60] [--ratios 16:9,9:16] [--brand "..."] [--accent "#..."] [--captions on|off] [--word-highlight on|off] [--shorts-safe on|off]
 *   animation-scene editorial overlay --id <id> --kind <...> --headline "..." --start <s> --end <s> [--subtext "..."] [--metric "..."] [--position "..."] | --remove --id <id>
 *   animation-scene editorial cutaway --id <id> --image <path> --layout <pip|split|full-frame> --start <s> --end <s> [--caption "..."] [--credit "..."] | --remove --id <id>
 *   animation-scene editorial fetch-cutaway --query "..." --id <id> --start <s> --end <s> [--source nasa|wikimedia|prism-image] [--layout pip|split|full-frame] [--dry-run]
 *   animation-scene render [--range a-b] [--aspect 16:9|9:16|both] [--fps 24|30|60] [--export-plates] [--alpha] [--format webm|mp4|both] [--parallel <N>] [--require-real-gpu] [--allow-swiftshader] [--backend auto|webgpu|webgl2]
 *   animation-scene proof [--beat <shotId>] [--aspect 16:9|9:16|both] [--control] [--dry-run]   (render refuses a full final render without it; --skip-proof overrides)
 *   animation-scene compose [--composition <id>] [--ratio 16:9|9:16|both] [--render-plates] [--dry-run]
 *   animation-scene mix [--video <mp4>] [--beat-sheet <json>] [--out <mp4>]
 *   animation-scene qc [--dir <dir>] [--video <mp4>] [--allow-swiftshader] [--allow-silent]
 *   animation-scene thumbnail [--at <s>] [--from-frame <png>] [--video <mp4>] [--title "..."] [--subtitle "..."] [--accent "#..."] [--out <png>]
 *   animation-scene publish [--dir <dir>] [--privacy unlisted|private|public] [--publish-at <iso>] [--dry-run] [--unpublish <videoId>]
 *
 * Run via: pnpm exec tsx --tsconfig tsconfig.base.json packages/create-aura3d/templates/animation-studio/scripts/animation-scene.ts <cmd> ...
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compilePromptEpisodePlan, type CameraPresetId } from "@aura3d/engine";
import {
  EXPLAINER_OVERLAY_KINDS,
  summarizeDocument,
  type CaptionPresetId,
  type CosmicStagePreset,
  type NormalizedBox,
  type OverlayDataPayload,
  type TransitionStyleId,
  type DioramaArchetype,
  type EditorialCompositionId,
  type EditorialCutawayCard,
  type EditorialOverlayCard,
  type EditorialSpec,
  type EpisodeDocument,
  type SetLookPostPassId,
  type SetRenderHost,
  type Vec3
} from "../src/episode-document.js";
import { validateEpisodeDocument } from "../src/animation-episode-validator.js";
import {
  addShot,
  clearProps,
  placeProp,
  removeDialogueLine,
  removeEditorialCutaway,
  removeEditorialOverlay,
  removeShot,
  retimeDialogue,
  retimeShot,
  setBlocking,
  setCamera,
  setCharacterScale,
  setDialogueLine,
  setEditorialConfig,
  setGesture,
  setLookConfig,
  upsertEditorialCutaway,
  upsertEditorialOverlay,
  type SetLookConfigOptions
} from "../src/studio/scene-tools.js";
import { compileEpisodeDocument } from "../src/director/compile-episode-document.js";
import type { DirectorSceneInput } from "../src/director/director-heuristics.js";
import { generateSceneFromPrompt } from "../src/director/prompt-scene.js";
import { SET_TEMPLATES, getSetTemplate, pickSetForPrompt } from "../src/set-templates.js";
import { resolveAsset, resolveLocalGlb, type ResolvedAsset } from "./resolve-asset.js";
import { readJsonArg } from "./lib/doc-store.js";
import { checkAudioSyncArgs } from "./lib/audio-sync-args.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_DIR = resolve(__dirname, "..");
const REPO = resolve(__dirname, "..", "..", "..", "..", "..");
const IS_MONOREPO =
  existsSync(resolve(REPO, "tsconfig.base.json")) &&
  existsSync(resolve(REPO, "packages", "create-aura3d", "templates", "animation-studio", "scripts", "animation-scene.ts"));

const STATE_DIR = resolve(TEMPLATE_DIR, "dist", "scene");
const DOC_PATH = process.env.AURA_DOCUMENT ? resolve(process.env.AURA_DOCUMENT) : resolve(STATE_DIR, "working.document.json");
const HISTORY_PATH = process.env.AURA_DOCUMENT
  ? `${DOC_PATH}.history.json`
  : resolve(STATE_DIR, "working.history.json");

const VALID_COMPOSITIONS = new Set<EditorialCompositionId>([
  "ShortsVertical",
  "DocMaster16x9",
  "EpisodeCut",
  "Hero3D12",
  "Demo30",
  "Trailer15",
  "Data15",
  "Portrait12",
  "Voice20"
]);

const PORTRAIT_COMPOSITIONS = new Set<EditorialCompositionId>(["ShortsVertical", "Portrait12"]);

const VALID_POST_PASSES = new Set<SetLookPostPassId>([
  "none",
  "kodak-2383",
  "tungsten-500t",
  "edinburgh-35mm",
  "engraving-hatch",
  "painted-valley",
  "oil-paint",
  "watercolour",
  "moebius-ink"
]);

const VALID_COSMIC_PRESETS = new Set<CosmicStagePreset>([
  "earth-saturn-rings",
  "kerr-black-hole",
  "mars-orbit",
  "nebula-deep"
]);

const VALID_DIORAMA_ARCHETYPES = new Set<DioramaArchetype>([
  "tactical-map",
  "artifact-pedestal",
  "architectural-relief",
  "naval-coast",
  "timeline-zoom"
]);

const VALID_RENDER_HOSTS = new Set<SetRenderHost>(["auto", "aura-app", "low-level"]);

const VALID_OVERLAY_KINDS = new Set<EditorialOverlayCard["kind"]>([
  "title",
  "chapter",
  "lower-third",
  "date-stamp",
  "callout",
  "metric",
  "end-card",
  ...EXPLAINER_OVERLAY_KINDS
]);

const VALID_TRANSITIONS = new Set<TransitionStyleId>([
  "onetake-carry", "cut", "cross-dissolve", "flash", "whip-pan", "paper-tear", "ink-wipe", "glitch", "iris", "push-slide"
]);

const VALID_CAPTION_PRESETS = new Set<CaptionPresetId>([
  "word-highlight", "cinema-yellow", "bold-box", "karaoke-pop", "editorial-serif", "typewriter", "outline-impact", "lower-ticker"
]);

function parseNormalizedBox(raw: string | undefined, flag: string): NormalizedBox | undefined {
  if (raw === undefined) return undefined;
  const parts = raw.split(",").map((v) => Number(v.trim()));
  if (parts.length !== 4 || parts.some((v) => !Number.isFinite(v) || v < 0 || v > 1)) {
    console.error(`invalid --${flag} "${raw}" (expected x,y,w,h with each value in 0..1)`);
    process.exit(1);
  }
  return { x: parts[0]!, y: parts[1]!, w: parts[2]!, h: parts[3]! };
}

/** Runs an ExplainerMotion sub-CLI (module exporting `run*Verb(argv): Promise<number>`). */
async function runExplainerVerb(load: () => Promise<(argv: readonly string[]) => Promise<number>>, rest: readonly string[]): Promise<void> {
  try {
    const verb = await load();
    process.exitCode = await verb(rest);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

const VALID_OVERLAY_POSITIONS = new Set<NonNullable<EditorialOverlayCard["position"]>>([
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-center",
  "center"
]);

const VALID_CUTAWAY_LAYOUTS = new Set<EditorialCutawayCard["layout"]>(["pip", "split", "full-frame"]);

const argv = process.argv.slice(2);
const cmd = argv[0];

/** Read `--name value` or `--name=value` from argv. */
function opt(name: string): string | undefined {
  const flag = `--${name}`;
  const eqPrefix = `${flag}=`;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a === flag) return argv[i + 1];
    if (a.startsWith(eqPrefix)) return a.slice(eqPrefix.length);
  }
  return undefined;
}

function hasFlag(name: string): boolean {
  const flag = `--${name}`;
  return argv.includes(flag);
}

function parseOnOff(raw: string | undefined, flagName: string): boolean | undefined {
  if (raw === undefined) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "on" || v === "true" || v === "1" || v === "yes") return true;
  if (v === "off" || v === "false" || v === "0" || v === "no") return false;
  console.error(`invalid --${flagName} "${raw}" (expected on|off)`);
  process.exit(1);
}

function vec(s: string | undefined, fallbackY = 0): Vec3 | undefined {
  if (!s) return undefined;
  const n = s.split(",").map(Number);
  if (n.length === 2) return [n[0]!, fallbackY, n[1]!];
  if (n.length === 3) return [n[0]!, n[1]!, n[2]!];
  return undefined;
}

function loadDoc(): EpisodeDocument {
  if (!existsSync(DOC_PATH)) {
    console.error("no working scene. Run: animation-scene new");
    process.exit(1);
  }
  return JSON.parse(readFileSync(DOC_PATH, "utf8")) as EpisodeDocument;
}

function loadHistory(): EpisodeDocument[] {
  return existsSync(HISTORY_PATH) ? (JSON.parse(readFileSync(HISTORY_PATH, "utf8")) as EpisodeDocument[]) : [];
}

function persist(doc: EpisodeDocument, history: EpisodeDocument[]): void {
  mkdirSync(dirname(DOC_PATH), { recursive: true });
  writeFileSync(DOC_PATH, `${JSON.stringify(doc, null, 2)}\n`);
  writeFileSync(HISTORY_PATH, `${JSON.stringify(history.slice(-50), null, 2)}\n`);
}

/**
 * Spawn a sibling template script (`scripts/<scriptName>`) cleanly in both monorepo
 * development mode and standalone scaffolded `create-aura3d` projects.
 */
function runTemplateScript(
  scriptName: string,
  args: string[],
  extraEnv: Record<string, string | undefined> = {}
): number {
  const mergedEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v !== undefined) mergedEnv[k] = v;
  }
  if (IS_MONOREPO) {
    const scriptRel = `packages/create-aura3d/templates/animation-studio/scripts/${scriptName}`;
    const r = spawnSync("pnpm", ["exec", "tsx", "--tsconfig", "tsconfig.base.json", scriptRel, ...args], {
      cwd: REPO,
      stdio: "inherit",
      env: mergedEnv
    });
    return r.status ?? 1;
  }
  const r = spawnSync("npx", ["tsx", resolve(__dirname, scriptName), ...args], {
    cwd: TEMPLATE_DIR,
    stdio: "inherit",
    env: mergedEnv
  });
  return r.status ?? 1;
}

/**
 * Run an external mutating script (e.g. `audio-prism.ts` or `fetch-cutaways.ts`) and push
 * the prior working document onto undo history if the script mutated `DOC_PATH`.
 */
function runDocMutatingScript(
  scriptName: string,
  args: string[],
  extraEnv: Record<string, string | undefined> = {}
): number {
  const hadDoc = existsSync(DOC_PATH);
  const beforeRaw = hadDoc ? readFileSync(DOC_PATH, "utf8") : null;
  const code = runTemplateScript(scriptName, args, extraEnv);
  if (code === 0 && hadDoc && beforeRaw !== null && existsSync(DOC_PATH)) {
    const afterRaw = readFileSync(DOC_PATH, "utf8");
    if (afterRaw !== beforeRaw) {
      try {
        const beforeDoc = JSON.parse(beforeRaw) as EpisodeDocument;
        const history = [...loadHistory(), beforeDoc].slice(-50);
        writeFileSync(HISTORY_PATH, `${JSON.stringify(history, null, 2)}\n`);
      } catch {
        // Non-fatal history snapshot failure; document edit already persisted.
      }
    }
  }
  return code;
}

/**
 * Build the per-character clip lists the validator needs so its clip-existence guardrail can
 * fire. Each CharacterAsset carries a resolved clip list (`availableClips`/`clips`) and always a
 * `defaultClip`; we expose every name we know so scheduled clips can be fuzzy-matched against it.
 */
function availableClipsByCharacter(doc: EpisodeDocument): Record<string, readonly string[]> {
  const map: Record<string, readonly string[]> = {};
  for (const c of doc.assets.characters) {
    const resolved = c as { availableClips?: readonly string[]; clips?: readonly string[] };
    const clips = resolved.availableClips ?? resolved.clips ?? (c.defaultClip ? [c.defaultClip] : []);
    if (clips.length > 0) map[c.id] = clips;
  }
  return map;
}

/** Apply a validated edit: validate (with the clip-existence guardrail) → commit or reject. */
function applyEdit(transform: (d: EpisodeDocument) => EpisodeDocument): void {
  const current = loadDoc();
  const next = transform(current);
  const v = validateEpisodeDocument(next, { availableClipsByCharacter: availableClipsByCharacter(next) });
  if (!v.ok) {
    console.error(`REJECTED — edit would break the scene:\n - ${v.errors.join("\n - ")}`);
    process.exit(1);
  }
  persist(next, [...loadHistory(), current]);
  console.log(`ok${v.warnings.length ? ` (warnings: ${v.warnings.length})` : ""}`);
  for (const w of v.warnings) console.log(`  warn: ${w}`);
}

/**
 * Suggest 1–3 cast ids from the prompt so the directing agent has concrete `cast add` targets.
 * Pulls capitalized names first (e.g. "Miko and Luma"); otherwise derives generic ids from the
 * acting nouns (robots → robot-1/robot-2). Never invents a final cast — these are suggestions.
 */
function suggestCastIds(prompt: string): string[] {
  const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const stop = new Set(["the", "a", "an", "and", "on", "in", "at", "of", "to", "with", "two", "three", "their", "his", "her"]);
  // 1. Proper names ("Miko and Luma argue …").
  const names = (prompt.match(/\b[A-Z][a-z]{2,}\b/g) ?? []).map(slug).filter((n) => n && !stop.has(n));
  if (names.length > 0) return [...new Set(names)].slice(0, 3);
  // 2. A plural acting noun ("two robots argue") → robot-1, robot-2.
  const plural = prompt.toLowerCase().match(/\b([a-z]{4,})s\b/);
  if (plural) {
    const base = slug(plural[1]!);
    if (base && !stop.has(base)) return [`${base}-1`, `${base}-2`];
  }
  // 3. A singular acting noun fallback.
  const word = prompt.toLowerCase().split(/[^a-z]+/).find((w) => w.length >= 4 && !stop.has(w));
  return [word ? slug(word) : "hero"];
}

/**
 * Build a fresh SKELETON document from a PROMPT: compilePromptEpisodePlan turns the prompt into
 * a storyboard + shots; the Director fills camera + the set template's ground dressing. The cast
 * starts EMPTY — the directing agent resolves real characters with `cast add` before blocking and
 * dialogue are authored. The SET is chosen from the prompt (not always the Moon Garden).
 */
function buildFromPrompt(prompt: string): EpisodeDocument {
  const duration = 60;
  // DYNAMIC SET: pick the environment from the prompt — NOT always the Moon Garden.
  const template = pickSetForPrompt(prompt);
  // Generate a simple storyboard (beats) from the prompt; the agent refines the lines later.
  const beatCount = 3;
  const beatDur = duration / beatCount;
  const beats = Array.from({ length: beatCount }, (_, i) => ({
    id: `beat-${i + 1}`,
    sceneId: "storyboard",
    shotId: `shot-${i + 1}`,
    locationId: "scene-location",
    summary: `Beat ${i + 1} of: ${prompt}`,
    visualIntent: i === 0 ? "Wide establishing shot." : i === beatCount - 1 ? "Close-up resolution." : "Medium two-shot.",
    duration: beatDur,
    // The cast is unresolved — beats describe the staging, not who plays it yet.
    characters: [] as string[],
    props: [],
    gestureByCharacterId: {},
    blockingByCharacterId: {},
    // NO fabricated dialogue. The DIRECTING AGENT writes the real lines via `dialogue` after
    // resolving the cast. A skeleton must never ship placeholder captions.
    dialogue: [] as { speakerId: string; text: string; emotion: string; delivery: string }[]
  }));
  const episodeId = `scene-${prompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24)}`;
  const plan = compilePromptEpisodePlan({
    episodeId,
    title: prompt.slice(0, 48),
    prompt,
    language: "en",
    runtime: { duration, frameRate: 30, resolution: { width: 1280, height: 720 }, aspectRatio: "16:9", reducedMotion: true, highContrast: true, maxTimingDriftFrames: 1 },
    route: "/",
    // No characters declared — the skeleton has an empty cast.
    characters: [],
    locations: [{ id: "scene-location", name: template.id, description: prompt, mood: "soft" }],
    props: [],
    safety: { childSafe: true, captionRequired: true, reducedMotionDefault: true, highContrastDefault: true, flashing: "reduced" },
    beats
  });
  const scene: DirectorSceneInput = {
    duration,
    // EMPTY cast — no blocking is generated for characters that don't exist yet.
    characters: [],
    shots: plan.shotTimeline.shots.map((s) => ({ shotId: s.shotId, startTime: s.startTime, endTime: s.endTime })),
    // No dialogue until the cast is resolved and the agent authors the real lines.
    dialogue: [],
    walkableBounds: template.walkableBounds,
    // Ground dressing comes from the chosen SET TEMPLATE (not a hard-coded mushroom×6); a
    // template with no groundProp scatters nothing.
    props: template.groundProp
      ? [{ propId: template.groundProp.propId, count: 6, scaleRange: [...template.groundProp.scaleRange] as [number, number], feetOffset: template.groundProp.feetOffset }]
      : []
  };
  // EMPTY cast: the document is a set + shots + timeline skeleton. The directing agent resolves
  // the suggested cast ids with `cast add` (catalog resolve) before authoring performance.
  // The only registered asset is the SET TEMPLATE's ground prop (so its scatter is valid); the
  // agent swaps it for a real GLB with `prop add --id <propId>` when refining.
  const props = template.groundProp
    ? [{ id: template.groundProp.propId, url: `/aura-assets/${template.groundProp.propId}.catalog.glb`, attribution: `placeholder: ${template.groundProp.query}` }]
    : [];
  const result = compileEpisodeDocument({ id: episodeId || "scene", duration, assets: { characters: [], props }, set: template.set, scene });
  return {
    ...result.document,
    walkableBounds: template.walkableBounds,
    // An empty dialogue track is correct for a skeleton — authored after cast + blocking.
    dialogue: { language: plan.dialogueTrack.language ?? "en", lines: [] }
  };
}

/**
 * Resolve a character and register it under `id` (swap or add). Source is open, licence-clear
 * sources (`--query`, searched at build time) or a USER-UPLOADED local GLB (`--file`). Both are
 * graded + render-probed by the resolver, so an uploaded character goes through the same
 * fidelity gate as an open-source one.
 */
async function castAdd(
  id: string,
  source: { query: string } | { file: string },
  scaleOverride?: number
): Promise<void> {
  const isUpload = "file" in source;
  const a: ResolvedAsset = isUpload ? await resolveLocalGlb(source.file, id) : await resolveAsset(source.query, id, "character");
  const castSource: "user-uploaded" | "open-source-resolved" = isUpload ? "user-uploaded" : "open-source-resolved";
  const current = loadDoc();
  const autoScale = a.bounds[1] > 0.1 && a.bounds[1] < 3 ? Math.min(4, Math.max(0.3, 1.6 / a.bounds[1])) : 1.6;
  const scale = scaleOverride ?? autoScale;
  const fidelity = a.fidelity ?? a.rigGrade;
  const newChar = {
    id,
    url: a.url,
    scale,
    defaultClip: a.clips[0] ?? "idle",
    availableClips: a.clips,
    mouthMorphIndex: -1,
    source: castSource,
    attribution: a.attribution,
    license: a.license,
    sourceUrl: a.sourceUrl,
    hash: a.hash,
    ...(fidelity ? { fidelityGrade: fidelity } : {})
  };
  const characters = current.assets.characters.some((c) => c.id === id)
    ? current.assets.characters.map((c) => (c.id === id ? newChar : c))
    : [...current.assets.characters, newChar];
  const next = { ...current, assets: { ...current.assets, characters } };
  const v = validateEpisodeDocument(next, { availableClipsByCharacter: availableClipsByCharacter(next) });
  if (!v.ok) {
    console.error(`REJECTED:\n - ${v.errors.join("\n - ")}`);
    process.exit(1);
  }
  persist(next, [...loadHistory(), current]);
  console.log(`cast ${id} ← ${a.attribution} [fidelity ${fidelity ?? "?"}] (clips: ${a.clips.slice(0, 3).join(",")}, scale ${scale.toFixed(2)})`);
}

/** Resolve a prop from open sources and register it under `id` (swap or add). */
async function propAdd(id: string, query: string): Promise<void> {
  const a = await resolveAsset(query, id, "prop");
  const current = loadDoc();
  const newProp = { id, url: a.url, attribution: a.attribution, license: a.license, sourceUrl: a.sourceUrl, hash: a.hash };
  const props = current.assets.props.some((p) => p.id === id)
    ? current.assets.props.map((p) => (p.id === id ? newProp : p))
    : [...current.assets.props, newProp];
  const next = { ...current, assets: { ...current.assets, props } };
  const v = validateEpisodeDocument(next, { availableClipsByCharacter: availableClipsByCharacter(next) });
  if (!v.ok) {
    console.error(`REJECTED:\n - ${v.errors.join("\n - ")}`);
    process.exit(1);
  }
  persist(next, [...loadHistory(), current]);
  console.log(`prop ${id} ← ${a.attribution}`);
}

/** Check if a plate manifest already exists for a given target ratio ("16:9" or "9:16"). */
function hasPlateManifestForRatio(ratio: "16:9" | "9:16", doc: EpisodeDocument | null): boolean {
  const tag = ratio === "9:16" ? "9x16" : "16x9";
  const baseDir = resolve(TEMPLATE_DIR, "dist", "episodes", "scene");
  const candidates = [
    resolve(baseDir, `plate-manifest-${tag}.json`),
    resolve(baseDir, tag, "plate-manifest.json"),
    resolve(baseDir, "plate-manifest.json")
  ];
  if (doc?.editorial?.plateSource) {
    const src = resolve(TEMPLATE_DIR, doc.editorial.plateSource);
    candidates.unshift(resolve(src, `plate-manifest-${tag}.json`), resolve(src, tag, "plate-manifest.json"), src);
  }
  return candidates.some((p) => existsSync(p));
}

function printUsage(): void {
  const setIds = SET_TEMPLATES.map((t) => t.id).join("|");
  console.log("Aura3D Animation & YouTube Broadcast Factory — Scene-Tool CLI\n");
  console.log("Core scene authoring:");
  console.log('  new [--prompt "..."] [--full] [--characters a,b] [--from doc.json]');
  console.log("  show  |  validate  |  undo");
  console.log(`  set <${setIds}> | set --query "..."`);
  console.log("  set-look --style <toon|pbr> [--post <id>] [--cosmic <preset>] [--diorama <archetype>]");
  console.log("           [--render-host auto|aura-app|low-level] [--vsm on|off] [--foliage on|off] [--water on|off] [--aurora on|off]");
  console.log('  cast add --id <id> (--query "..." | --file <path.glb>) [--scale s]');
  console.log('  prop add --id <id> --query "..."');
  console.log("  block --character <id> --shot <id> --to x,z [--yaw r] [--clip name]  |  scale --character <id> --to s");
  console.log("  camera --shot <id> [--preset p] [--subject x,y,z]  |  gesture --character <id> --shot <id> --clip name");
  console.log("  dress --prop <id> --at x,z [--scale s] [--feet f]  |  clear-props [--prop <id>]");
  console.log('  dialogue --line <id> --speaker <id> --text "..." --start s [--end s]  |  dialogue --remove --line <id>  |  retime');
  console.log("  shot add|remove|retime --id <id> [--preset p] [--duration s] [--subject x,y,z]");
  console.log("\nUnified Editorial & Broadcast Pipeline ($0 generative-video core):");
  console.log('  audio-sync [--provider elevenlabs|cartesia] [--voice <id>] [--music-stem <id>] [--music-prompt "..."]');
  console.log("             [--repace|--no-repace] [--allow-prototype-audio] [--dry-run]");
  console.log("  repace [--format short|long-form] [--min-shot <s>] [--max-shot <s>]");
  console.log('  editorial set --composition <id> [--fps 24|30|60] [--ratios 16:9,9:16] [--brand "..."] [--accent "#..."]');
  console.log("                [--captions on|off] [--word-highlight on|off] [--shorts-safe on|off]");
  console.log('  editorial overlay --id <id> --kind <...> --headline "..." --start <s> --end <s> [--subtext "..."] [--metric "..."] [--position "..."]');
  console.log("  editorial overlay --remove --id <id>");
  console.log('  editorial cutaway --id <id> --image <path> --layout <pip|split|full-frame> --start <s> --end <s> [--caption "..."] [--credit "..."]');
  console.log("  editorial cutaway --remove --id <id>");
  console.log('  editorial fetch-cutaway --query "..." --id <id> --start <s> --end <s> [--source nasa|wikimedia|prism-image] [--layout pip|split|full-frame] [--dry-run]');
  console.log("  render [--range a-b] [--aspect 16:9|9:16|both] [--fps 24|30|60] [--export-plates] [--alpha]");
  console.log("         [--format webm|mp4|both] [--parallel <N>] [--require-real-gpu] [--allow-swiftshader] [--backend auto|webgpu|webgl2]");
  console.log("         [--subframes auto|N] [--shutter <deg>] [--control [--recipe <id>]]   (temporal shutter; matched control take → dist/episodes/scene-control/compare.json)");
  console.log("         [--skip-proof]  (a full --quality final render needs a matching `proof` first)");
  console.log("  proof [--beat <shotId>] [--aspect 16:9|9:16|both] [--control] [--dry-run] [--json]  (hardest beat ±1 s, final quality + audio)");
  console.log("  compose [--composition <id>] [--ratio 16:9|9:16|both] [--render-plates] [--dry-run]");
  console.log("  mix [--video <mp4>] [--beat-sheet <json>] [--out <mp4>]");
  console.log("  qc [--dir <dir>] [--video <mp4>] [--readcheck <json>] [--allow-swiftshader] [--allow-silent] [--allow-missing-readcheck]");
  console.log('  thumbnail [--at <s>] [--from-frame <png>] [--video <mp4>] [--title "..."] [--subtitle "..."] [--accent "#..."] [--out <png>]');
  console.log("  publish [--dir <dir>] [--privacy unlisted|private|public] [--publish-at <iso>] [--dry-run] [--unpublish <videoId>]");
  console.log("\nExplainerMotion:");
  console.log("  new --from-repo <owner/repo|https-url|dir> [--style <pack>] [--aspect 16:9|9:16]");
  console.log("  style list [--category <c>] | show <id> | apply <id> [--keep-set] [--keep-editorial] [--keep-audio] | validate [<id>|--all]");
  console.log("  style deal [--count 3] [--avoid 5] [--seed n] [--aspect 16:9|9:16] [--json]");
  console.log("  slop [--json]                   # slop lint (floor/reflex/finish tiers)");
  console.log("  status [--json]                 # runbook stage status + slideshow risk");
  console.log("  storyboard --script <file> [--style <id>] [--format short|long-form] [--llm] [--dry-run]");
  console.log("  lint [--strict] [--json] [--pre-render]");
  console.log("  readcheck [--preflight] [--aspect 16:9|9:16|both] [--samples <n>] [--json]");
  console.log("  overlay add --kind <kind> --id <id> --start <s> --end <s> --headline \"...\" [--data <json|@file>] [--box x,y,w,h] [--portrait-box x,y,w,h]");
  console.log("  explain3d add --kind <kind> --id <id> --start <s> --end <s> --params <json|@file> | list | remove --id <id>");
  console.log("  foley auto [--replace] | contact [--replace] | add --t <s> --sfx <id> [--gain g] [--pan p] [--punch] | list | clear | render-bank");
  console.log("  bed --procedural <editorial_pulse|minimal_pad|cyber_grid|docu_drone|bento_warm|finance_drive|cosmic_drift|archive_strings>");
  console.log("  thumbnail lab [--hooks @hooks.json|--llm-hooks] [--at 1.2,4.5,8] [--layouts <ids>] [--vertical] [--out <dir>]");
  console.log("  localize --lang <bcp47,...> [--voice-map @voices.json] [--dry-run] [--no-fit-slots]");
  console.log("  review [--pass cold|informed] [--video <mp4>] [--model <id>] [--hook] [--fix-loop [--max 3]] [--json]");
  console.log("  cost [--json]");
  console.log("  export --otio [--out <file.otio>] [--aspect 16:9|9:16] [--json]");
  console.log("\nthe agent you're already using (Claude Code / Codex / …) drives these — no separate LLM.");
}

switch (cmd) {
  case "new": {
    const fromRepo = opt("from-repo");
    if (fromRepo) {
      try {
        const { ingestSource } = await import("./ingest-source.js");
        const { buildLaunchFilmDocument } = await import("../src/director/launch-film.js");
        const payload = await ingestSource(fromRepo);
        const aspectRaw = opt("aspect");
        const aspect = aspectRaw === "9:16" ? "9:16" : "16:9";
        const styleId = opt("style") ?? "launch-day-reel";
        let doc = buildLaunchFilmDocument(payload, { aspect, stylePackId: styleId });
        const { loadStylePacks, applyStylePack } = await import("../src/style-pack.js");
        const pack = loadStylePacks().find((p) => p.id === styleId);
        if (pack) doc = applyStylePack(doc, pack, {});
        else console.warn(`style pack "${styleId}" not found; launch film kept its defaults`);
        persist(doc, []);
        console.log(`new launch film from ${payload.kind} source "${payload.name}" → ${DOC_PATH}`);
        console.log(summarizeDocument(doc));
      } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exitCode = 1;
      }
      break;
    }
    const from = opt("from");
    const prompt = opt("prompt");
    if (!from && !prompt) {
      console.error(
        'animation-scene new requires a prompt: animation-scene new --prompt "<your scene>"\n' +
          "  (or clone an existing document with --from <doc.json>). There is no default scene."
      );
      process.exit(1);
    }
    const full = hasFlag("full");
    const base: EpisodeDocument = from
      ? (JSON.parse(readFileSync(resolve(from), "utf8")) as EpisodeDocument)
      : full
        ? generateSceneFromPrompt(prompt!).document
        : buildFromPrompt(prompt!);
    persist(base, []);
    console.log(`new working scene${prompt ? ` from prompt "${prompt}"` : ""}${full ? " (full generation)" : ""} → ${DOC_PATH}`);
    console.log(summarizeDocument(base));
    if (prompt && full) {
      console.log(
        `\nFULL scene generated: ${base.assets.characters.length} cast, ${base.dialogue?.lines.length ?? 0} dialogue lines, ` +
          `${base.shots.length} shots with directed actions. Swap placeholder rigs for real ones with:\n` +
          base.assets.characters
            .map((c) => `       animation-scene cast add --id ${c.id} --query "<look for ${c.id.replace(/-/g, " ")}>"`)
            .join("\n") +
          `\nThen render →  animation-scene render`
      );
    } else if (prompt) {
      const explicit = opt("characters")?.split(",").map((s) => s.trim()).filter(Boolean);
      const suggested = explicit && explicit.length > 0 ? explicit : suggestCastIds(prompt);
      const castAddLines = suggested
        .map((id) => `       animation-scene cast add --id ${id} --query "<look for ${id.replace(/-/g, " ")}>"`)
        .join("\n");
      console.log(
        `\nThis is a SKELETON (set + shots + timeline only; cast is EMPTY). YOU, the directing agent, now author the story:\n` +
          `  1. cast: resolve real characters from the prompt (suggested ids: ${suggested.join(", ")}):\n` +
          `${castAddLines}\n` +
          `  2. dialogue: write the real lines →  animation-scene dialogue --line <id> --speaker <id> --text "..." --start <s> --end <s>\n` +
          `  3. perform: distinct motion per beat →  animation-scene block/gesture --character <id> --shot <id> ...\n` +
          `  4. render →  animation-scene render\n` +
          `No placeholder captions and no default cast are written — resolve real characters before authoring performance.`
      );
    }
    break;
  }
  case "show": {
    const doc = loadDoc();
    console.log(summarizeDocument(doc));
    if (doc.set.enhancement641) {
      const e = doc.set.enhancement641;
      console.log(
        `look: set=${e.templateId} style=${doc.set.inShaderCel ? "toon" : "pbr"} host=${e.renderHost ?? "auto"} post=${e.lookPostPass ?? "none"}` +
          (e.cosmicPreset ? ` cosmic=${e.cosmicPreset}` : "") +
          (e.dioramaArchetype ? ` diorama=${e.dioramaArchetype}` : "")
      );
    }
    if (doc.editorial) {
      console.log(
        `editorial: ${doc.editorial.composition} (${doc.editorial.aspectRatios.join(",")} @ ${doc.editorial.fps}fps, ` +
          `overlays=${doc.editorial.overlays.length}, cutaways=${doc.editorial.cutaways?.length ?? 0})`
      );
    }
    break;
  }
  case "block": {
    const characterId = opt("character")!;
    const shotId = opt("shot")!;
    const to = vec(opt("to"));
    const yaw = Number(opt("yaw") ?? "0");
    const clip = opt("clip");
    if (!characterId || !shotId || !to) {
      console.error("usage: block --character <id> --shot <id> --to x,z [--yaw r] [--clip name]");
      process.exit(1);
    }
    applyEdit((d) => setBlocking(d, characterId, shotId, [{ time: 0, position: to, yaw }], clip));
    break;
  }
  case "camera": {
    const shotId = opt("shot")!;
    if (!shotId) {
      console.error("usage: camera --shot <id> [--preset p] [--subject x,y,z]");
      process.exit(1);
    }
    applyEdit((d) => setCamera(d, shotId, { preset: opt("preset") as CameraPresetId | undefined, subject: vec(opt("subject"), 0.75) }));
    break;
  }
  case "gesture": {
    const characterId = opt("character")!;
    const shotId = opt("shot")!;
    const clip = opt("clip")!;
    if (!characterId || !shotId || !clip) {
      console.error("usage: gesture --character <id> --shot <id> --clip <name>");
      process.exit(1);
    }
    applyEdit((d) => setGesture(d, characterId, shotId, clip));
    break;
  }
  case "dress": {
    const propId = opt("prop")!;
    const at = vec(opt("at"));
    if (!propId || !at) {
      console.error("usage: dress --prop <id> --at x,z [--scale s] [--feet f]");
      process.exit(1);
    }
    applyEdit((d) => placeProp(d, { propId, position: at, scale: Number(opt("scale") ?? "0.12"), feetOffset: Number(opt("feet") ?? "2.8") }));
    break;
  }
  case "clear-props":
    applyEdit((d) => clearProps(d, opt("prop")));
    break;
  case "set": {
    const id = argv[1] && !argv[1].startsWith("--") ? argv[1] : undefined;
    const query = opt("query");
    const template = id ? getSetTemplate(id) : query ? pickSetForPrompt(query) : undefined;
    if (!template) {
      console.error(`usage: set <${SET_TEMPLATES.map((t) => t.id).join("|")}> | set --query "..."`);
      process.exit(1);
    }
    applyEdit((d) => ({ ...d, set: template.set, walkableBounds: template.walkableBounds }));
    console.log(`set → ${template.id}`);
    break;
  }
  case "set-look": {
    const styleRaw = opt("style");
    const postRaw = opt("post");
    const cosmicRaw = opt("cosmic");
    const dioramaRaw = opt("diorama");
    const renderHostRaw = opt("render-host");
    const vsm = parseOnOff(opt("vsm"), "vsm");
    const foliage = parseOnOff(opt("foliage"), "foliage");
    const grass = parseOnOff(opt("grass"), "grass");
    const water = parseOnOff(opt("water"), "water");
    const aurora = parseOnOff(opt("aurora"), "aurora");
    const vfx = parseOnOff(opt("vfx"), "vfx");
    const seedRaw = opt("seed");

    if (styleRaw !== undefined && styleRaw !== "toon" && styleRaw !== "pbr") {
      console.error(`invalid --style "${styleRaw}" (expected toon|pbr)`);
      process.exit(1);
    }
    if (postRaw !== undefined && !VALID_POST_PASSES.has(postRaw as SetLookPostPassId)) {
      console.error(`invalid --post "${postRaw}" (expected ${[...VALID_POST_PASSES].join("|")})`);
      process.exit(1);
    }
    if (cosmicRaw !== undefined && !VALID_COSMIC_PRESETS.has(cosmicRaw as CosmicStagePreset)) {
      console.error(`invalid --cosmic "${cosmicRaw}" (expected ${[...VALID_COSMIC_PRESETS].join("|")})`);
      process.exit(1);
    }
    if (dioramaRaw !== undefined && !VALID_DIORAMA_ARCHETYPES.has(dioramaRaw as DioramaArchetype)) {
      console.error(`invalid --diorama "${dioramaRaw}" (expected ${[...VALID_DIORAMA_ARCHETYPES].join("|")})`);
      process.exit(1);
    }
    if (renderHostRaw !== undefined && !VALID_RENDER_HOSTS.has(renderHostRaw as SetRenderHost)) {
      console.error(`invalid --render-host "${renderHostRaw}" (expected auto|aura-app|low-level)`);
      process.exit(1);
    }
    const seed = seedRaw !== undefined ? Number(seedRaw) : undefined;
    if (seed !== undefined && !Number.isFinite(seed)) {
      console.error(`invalid --seed "${seedRaw}" (expected finite number)`);
      process.exit(1);
    }

    const lookOpts: SetLookConfigOptions = {
      ...(styleRaw !== undefined ? { style: styleRaw as "toon" | "pbr" } : {}),
      ...(postRaw !== undefined ? { lookPostPass: postRaw as SetLookPostPassId } : {}),
      ...(cosmicRaw !== undefined ? { cosmicPreset: cosmicRaw as CosmicStagePreset } : {}),
      ...(dioramaRaw !== undefined ? { dioramaArchetype: dioramaRaw as DioramaArchetype } : {}),
      ...(renderHostRaw !== undefined ? { renderHost: renderHostRaw as SetRenderHost } : {}),
      ...(vsm !== undefined ? { vsmShadows: vsm } : {}),
      ...(foliage !== undefined ? { botanicalFoliage: foliage } : {}),
      ...(grass !== undefined ? { lushGrass: grass } : {}),
      ...(water !== undefined ? { crystalWater: water } : {}),
      ...(aurora !== undefined ? { auroraNightSky: aurora } : {}),
      ...(vfx !== undefined ? { atmosphericVfx: vfx } : {}),
      ...(seed !== undefined ? { seed } : {})
    };
    if (Object.keys(lookOpts).length === 0) {
      console.error(
        "usage: set-look --style <toon|pbr> [--post <SetLookPostPassId>] [--cosmic <preset>] [--diorama <archetype>] " +
          "[--render-host auto|aura-app|low-level] [--vsm on|off] [--foliage on|off] [--water on|off] [--aurora on|off]"
      );
      process.exit(1);
    }
    applyEdit((d) => setLookConfig(d, lookOpts));
    break;
  }
  case "audio-sync": {
    if (!existsSync(DOC_PATH)) {
      console.error("no working scene. Run: animation-scene new");
      process.exit(1);
    }
    const args: string[] = ["--document", DOC_PATH];
    // Never drop an unrecognised flag silently: audio-prism.ts without --dry-run is a PAID run,
    // so `audio-sync --help`, `--dryrun` or a typo must not turn into a live synthesis.
    const audioSyncCheck = checkAudioSyncArgs(argv.slice(1));
    if (audioSyncCheck.help) args.push("--help");
    else if (audioSyncCheck.error) {
      console.error(`audio-sync: ${audioSyncCheck.error}\n  fix: run \`animation-scene audio-sync --help\`; add --dry-run to estimate cost`);
      process.exit(2);
    }
    const passVal = (flag: string, target = flag): void => {
      const v = opt(flag);
      if (v !== undefined) args.push(`--${target}`, v);
    };
    passVal("provider");
    passVal("voice");
    passVal("model");
    passVal("music-stem");
    passVal("music-prompt");
    passVal("procedural-bed");
    passVal("gap-sec");
    passVal("format");
    passVal("min-shot", "min-shot-sec");
    passVal("max-shot", "max-shot-sec");
    passVal("min-shot-sec");
    passVal("max-shot-sec");
    passVal("out-dir");
    if (hasFlag("repace")) args.push("--repace");
    if (hasFlag("no-repace")) args.push("--no-repace");
    if (hasFlag("allow-prototype-audio")) args.push("--allow-prototype-audio");
    if (hasFlag("no-update-doc")) args.push("--no-update-doc");
    if (hasFlag("dry-run")) args.push("--dry-run");
    if (hasFlag("fit-slots")) args.push("--fit-slots");
    if (hasFlag("allow-over-budget")) args.push("--allow-over-budget");
    process.exitCode = runDocMutatingScript("audio-prism.ts", args);
    break;
  }
  case "repace": {
    if (!existsSync(DOC_PATH)) {
      console.error("no working scene. Run: animation-scene new");
      process.exit(1);
    }
    const args: string[] = ["--repace-only", "--document", DOC_PATH];
    const format = opt("format");
    const minShot = opt("min-shot") ?? opt("min-shot-sec");
    const maxShot = opt("max-shot") ?? opt("max-shot-sec");
    if (format !== undefined) args.push("--format", format);
    if (minShot !== undefined) args.push("--min-shot-sec", minShot);
    if (maxShot !== undefined) args.push("--max-shot-sec", maxShot);
    if (hasFlag("no-update-doc")) args.push("--no-update-doc");
    process.exitCode = runDocMutatingScript("audio-prism.ts", args);
    break;
  }
  case "editorial": {
    const sub = argv[1];
    if (sub === "set") {
      const compRaw = opt("composition");
      const fpsRaw = opt("fps");
      const ratiosRaw = opt("ratios");
      const brand = opt("brand");
      const accent = opt("accent");
      const captions = parseOnOff(opt("captions"), "captions");
      const wordHighlight = parseOnOff(opt("word-highlight"), "word-highlight");
      const shortsSafe = parseOnOff(opt("shorts-safe"), "shorts-safe");
      const transition = opt("transition");
      const plateSource = opt("plate-source");

      if (compRaw !== undefined && !VALID_COMPOSITIONS.has(compRaw as EditorialCompositionId)) {
        console.error(`invalid --composition "${compRaw}" (expected ${[...VALID_COMPOSITIONS].join("|")})`);
        process.exit(1);
      }

      let fps: 24 | 30 | 60 | undefined;
      if (fpsRaw !== undefined) {
        const parsedFps = Number(fpsRaw);
        if (parsedFps !== 24 && parsedFps !== 30 && parsedFps !== 60) {
          console.error(`invalid --fps "${fpsRaw}" (expected 24|30|60)`);
          process.exit(1);
        }
        fps = parsedFps;
      }

      let aspectRatios: ("16:9" | "9:16")[] | undefined;
      if (ratiosRaw !== undefined) {
        if (ratiosRaw.trim().toLowerCase() === "both") {
          aspectRatios = ["16:9", "9:16"];
        } else {
          const parsed = ratiosRaw.split(",").map((r) => r.trim()).filter(Boolean);
          for (const r of parsed) {
            if (r !== "16:9" && r !== "9:16") {
              console.error(`invalid ratio "${r}" in --ratios (expected 16:9, 9:16, or 16:9,9:16)`);
              process.exit(1);
            }
          }
          if (parsed.length === 0) {
            console.error("invalid --ratios: specify at least one ratio (16:9 or 9:16)");
            process.exit(1);
          }
          aspectRatios = [...new Set(parsed)] as ("16:9" | "9:16")[];
        }
      }

      if (transition !== undefined && !VALID_TRANSITIONS.has(transition as TransitionStyleId)) {
        console.error(`invalid --transition "${transition}" (expected ${[...VALID_TRANSITIONS].join("|")})`);
        process.exit(1);
      }
      const captionPreset = opt("caption-preset");
      if (captionPreset !== undefined && !VALID_CAPTION_PRESETS.has(captionPreset as CaptionPresetId)) {
        console.error(`invalid --caption-preset "${captionPreset}" (expected ${[...VALID_CAPTION_PRESETS].join("|")})`);
        process.exit(1);
      }
      const beatPunch = parseOnOff(opt("beat-punch"), "beat-punch");

      const patch: Partial<EditorialSpec> = {
        ...(compRaw !== undefined ? { composition: compRaw as EditorialCompositionId } : {}),
        ...(fps !== undefined ? { fps } : {}),
        ...(aspectRatios !== undefined ? { aspectRatios } : {}),
        ...(brand !== undefined ? { brandTitle: brand } : {}),
        ...(accent !== undefined ? { accentColor: accent } : {}),
        ...(captions !== undefined ? { burnCaptions: captions } : {}),
        ...(wordHighlight !== undefined ? { wordHighlightCaptions: wordHighlight } : {}),
        ...(shortsSafe !== undefined ? { shortsSafeArea: shortsSafe } : {}),
        ...(transition !== undefined ? { transitionStyle: transition as TransitionStyleId } : {}),
        ...(captionPreset !== undefined ? { captionPreset: captionPreset as CaptionPresetId } : {}),
        ...(beatPunch !== undefined ? { beatPunch: { enabled: beatPunch } } : {}),
        ...(plateSource !== undefined ? { plateSource } : {})
      };

      if (Object.keys(patch).length === 0) {
        console.error(
          'usage: editorial set --composition <id> [--fps 24|30|60] [--ratios 16:9,9:16] [--brand "..."] [--accent "#..."] ' +
            "[--captions on|off] [--word-highlight on|off] [--shorts-safe on|off] [--transition <id>] [--caption-preset <id>] [--beat-punch on|off]"
        );
        process.exit(1);
      }

      applyEdit((d) => {
        const defaultRatios =
          patch.aspectRatios === undefined && patch.composition !== undefined && !d.editorial
            ? (PORTRAIT_COMPOSITIONS.has(patch.composition) ? (["9:16"] as const) : (["16:9"] as const))
            : undefined;
        const defaultShortsSafe =
          patch.shortsSafeArea === undefined && patch.composition === "ShortsVertical" && !d.editorial
            ? true
            : undefined;
        const effectivePatch: Partial<EditorialSpec> = {
          ...patch,
          ...(defaultRatios !== undefined ? { aspectRatios: defaultRatios } : {}),
          ...(defaultShortsSafe !== undefined ? { shortsSafeArea: defaultShortsSafe } : {})
        };
        return setEditorialConfig(d, effectivePatch);
      });
    } else if (sub === "overlay") {
      if (hasFlag("remove")) {
        const id = opt("id");
        if (!id) {
          console.error("usage: editorial overlay --remove --id <id>");
          process.exit(1);
        }
        applyEdit((d) => removeEditorialOverlay(d, id));
        break;
      }
      const id = opt("id");
      const kind = opt("kind");
      const headline = opt("headline");
      const startRaw = opt("start");
      const endRaw = opt("end");
      const subtext = opt("subtext");
      const metric = opt("metric");
      const position = opt("position");
      const dataRaw = opt("data");
      const box = parseNormalizedBox(opt("box"), "box");
      const portraitBox = parseNormalizedBox(opt("portrait-box"), "portrait-box");
      if (!id || !kind || !headline || startRaw === undefined || endRaw === undefined) {
        console.error(
          'usage: editorial overlay --id <id> --kind <title|chapter|lower-third|date-stamp|callout|metric|end-card|<explainer kind>> --headline "..." --start <s> --end <s> [--subtext "..."] [--metric "..."] [--position "..."] [--data <json|@file>] [--box x,y,w,h] [--portrait-box x,y,w,h]'
        );
        process.exit(1);
      }
      if (!VALID_OVERLAY_KINDS.has(kind as EditorialOverlayCard["kind"])) {
        console.error(`invalid --kind "${kind}" (expected ${[...VALID_OVERLAY_KINDS].join("|")})`);
        process.exit(1);
      }
      if (position !== undefined && !VALID_OVERLAY_POSITIONS.has(position as NonNullable<EditorialOverlayCard["position"]>)) {
        console.error(`invalid --position "${position}" (expected ${[...VALID_OVERLAY_POSITIONS].join("|")})`);
        process.exit(1);
      }
      const startSec = Number(startRaw);
      const endSec = Number(endRaw);
      const card: EditorialOverlayCard = {
        id,
        kind: kind as EditorialOverlayCard["kind"],
        headline,
        startSec,
        endSec,
        ...(subtext !== undefined ? { subtext } : {}),
        ...(metric !== undefined ? { metricValue: metric } : {}),
        ...(position !== undefined ? { position: position as EditorialOverlayCard["position"] } : {}),
        ...(dataRaw !== undefined ? { data: readJsonArg<OverlayDataPayload>(dataRaw) } : {}),
        ...(box ? { box } : {}),
        ...(portraitBox ? { portraitBox } : {})
      };
      applyEdit((d) => upsertEditorialOverlay(d, card));
    } else if (sub === "cutaway") {
      if (hasFlag("remove")) {
        const id = opt("id");
        if (!id) {
          console.error("usage: editorial cutaway --remove --id <id>");
          process.exit(1);
        }
        applyEdit((d) => removeEditorialCutaway(d, id));
        break;
      }
      const id = opt("id");
      const imagePath = opt("image");
      const layout = opt("layout");
      const startRaw = opt("start");
      const endRaw = opt("end");
      const caption = opt("caption");
      const sourceCredit = opt("credit");
      if (!id || !imagePath || !layout || startRaw === undefined || endRaw === undefined) {
        console.error(
          'usage: editorial cutaway --id <id> --image <path> --layout <pip|split|full-frame> --start <s> --end <s> [--caption "..."] [--credit "..."]'
        );
        process.exit(1);
      }
      if (!VALID_CUTAWAY_LAYOUTS.has(layout as EditorialCutawayCard["layout"])) {
        console.error(`invalid --layout "${layout}" (expected pip|split|full-frame)`);
        process.exit(1);
      }
      const card: EditorialCutawayCard = {
        id,
        imagePath,
        layout: layout as EditorialCutawayCard["layout"],
        startSec: Number(startRaw),
        endSec: Number(endRaw),
        ...(caption !== undefined ? { caption } : {}),
        ...(sourceCredit !== undefined ? { sourceCredit } : {})
      };
      applyEdit((d) => upsertEditorialCutaway(d, card));
    } else if (sub === "fetch-cutaway") {
      const args: string[] = ["--document", DOC_PATH];
      const passVal = (flag: string): void => {
        const v = opt(flag);
        if (v !== undefined) args.push(`--${flag}`, v);
      };
      passVal("query");
      passVal("id");
      passVal("start");
      passVal("end");
      passVal("source");
      passVal("layout");
      passVal("caption");
      passVal("out-dir");
      if (hasFlag("dry-run")) args.push("--dry-run");
      if (hasFlag("no-update-doc")) args.push("--no-update-doc");
      process.exitCode = runDocMutatingScript("fetch-cutaways.ts", args);
    } else {
      console.error("usage: editorial set|overlay|cutaway|fetch-cutaway ...");
      process.exit(1);
    }
    break;
  }
  case "cast": {
    const file = opt("file");
    const query = opt("query");
    if (argv[1] !== "add" || !opt("id") || (!query && !file)) {
      console.error('usage: cast add --id <id> (--query "..." | --file <path.glb>) [--scale s]');
      process.exit(1);
    }
    const src = file ? { file } : { query: query! };
    void castAdd(opt("id")!, src, opt("scale") ? Number(opt("scale")) : undefined).catch((e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exitCode = 1;
    });
    break;
  }
  case "scale": {
    const id = opt("character");
    const to = Number(opt("to"));
    if (!id || Number.isNaN(to)) {
      console.error("usage: scale --character <id> --to <s>");
      process.exit(1);
    }
    applyEdit((d) => setCharacterScale(d, id, to));
    break;
  }
  case "shot": {
    const sub = argv[1];
    if (sub === "add") {
      const shotId = opt("id");
      if (!shotId) {
        console.error("usage: shot add --id <id> [--preset p] [--duration s] [--subject x,y,z]");
        process.exit(1);
      }
      applyEdit((d) =>
        addShot(d, shotId, (opt("preset") ?? "two-shot") as CameraPresetId, Number(opt("duration") ?? "12"), vec(opt("subject"), 0.75) ?? [0, 0.75, 0])
      );
    } else if (sub === "remove") {
      const shotId = opt("id");
      if (!shotId) {
        console.error("usage: shot remove --id <id>");
        process.exit(1);
      }
      applyEdit((d) => removeShot(d, shotId));
    } else if (sub === "retime") {
      const shotId = opt("id");
      const duration = Number(opt("duration"));
      if (!shotId || Number.isNaN(duration)) {
        console.error("usage: shot retime --id <id> --duration s");
        process.exit(1);
      }
      applyEdit((d) => retimeShot(d, shotId, duration));
    } else {
      console.error("usage: shot add|remove|retime ...");
      process.exit(1);
    }
    break;
  }
  case "prop": {
    if (argv[1] !== "add" || !opt("id") || !opt("query")) {
      console.error('usage: prop add --id <id> --query "..."');
      process.exit(1);
    }
    void propAdd(opt("id")!, opt("query")!).catch((e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exitCode = 1;
    });
    break;
  }
  case "dialogue": {
    if (hasFlag("remove")) {
      const lineId = opt("line");
      if (!lineId) {
        console.error("usage: dialogue --remove --line <id>");
        process.exit(1);
      }
      applyEdit((d) => removeDialogueLine(d, lineId));
      break;
    }
    const lineId = opt("line")!;
    const speakerId = opt("speaker")!;
    const text = opt("text")!;
    if (!lineId || !speakerId || !text) {
      console.error('usage: dialogue --line <id> --speaker <id> --text "..." --start s [--end s]');
      process.exit(1);
    }
    const endRaw = opt("end");
    const endTime = endRaw !== undefined ? Number(endRaw) : undefined;
    applyEdit((d) => setDialogueLine(d, { lineId, speakerId, text, startTime: Number(opt("start") ?? "0"), endTime }));
    break;
  }
  case "retime": {
    applyEdit((d) => retimeDialogue(d));
    break;
  }
  case "undo": {
    const history = loadHistory();
    const prev = history.pop();
    if (!prev) {
      console.error("nothing to undo");
      process.exit(1);
    }
    persist(prev, history);
    console.log("undone");
    break;
  }
  case "validate": {
    const doc = loadDoc();
    const v = validateEpisodeDocument(doc, { availableClipsByCharacter: availableClipsByCharacter(doc) });
    console.log(`coherence: ${v.ok ? "PASS" : "FAIL"}`);
    for (const e of v.errors) console.log(`  ERROR: ${e}`);
    for (const w of v.warnings) console.log(`  warn: ${w}`);
    process.exitCode = v.ok ? 0 : 1;
    break;
  }
  case "render": {
    if (!existsSync(DOC_PATH)) {
      console.error("no working scene. Run: animation-scene new");
      process.exit(1);
    }
    const range = opt("range");
    const aspect = opt("aspect");
    const fps = opt("fps");
    const format = opt("format");
    const backend = opt("backend");
    const quality = opt("quality");
    const outDir = opt("out-dir") ?? "dist/episodes/scene";
    const parallelRaw = opt("parallel");
    const parallel = parallelRaw !== undefined ? Number(parallelRaw) : 1;
    if (parallelRaw !== undefined && (!Number.isInteger(parallel) || parallel < 1)) {
      console.error(`invalid --parallel "${parallelRaw}" (expected positive integer)`);
      process.exit(1);
    }
    // LR-WP-4: a full final-quality render needs a proof for the current document fingerprint.
    const proofMod = await import("./proof.js");
    const skipProof = hasFlag("skip-proof");
    const fullFinal = proofMod.isFullFinalRender({ quality: quality ?? process.env.AURA_QUALITY, range: range ?? process.env.AURA_PREVIEW_RANGE });
    if (fullFinal && !skipProof) {
      const gate = proofMod.checkProofGate(loadDoc());
      if (!gate.ok) {
        console.error(gate.message);
        process.exitCode = 1;
        break;
      }
      console.log(`[render] ${gate.message}`);
    }

    const forwardArgs: string[] = [];
    if (range) forwardArgs.push("--range", range);
    if (aspect) forwardArgs.push("--aspect", aspect);
    if (fps) forwardArgs.push("--fps", fps);
    if (format) forwardArgs.push("--format", format);
    if (backend) forwardArgs.push("--backend", backend);
    if (hasFlag("export-plates")) forwardArgs.push("--export-plates");
    if (hasFlag("alpha")) forwardArgs.push("--alpha");
    if (hasFlag("require-real-gpu")) forwardArgs.push("--require-real-gpu");
    if (hasFlag("allow-swiftshader")) forwardArgs.push("--allow-swiftshader");
    if (parallel > 1) forwardArgs.push("--parallel", String(parallel));

    const scriptName = parallel > 1 ? "render-parallel.ts" : "render-live.ts";
    const subframes = opt("subframes");
    const shutter = opt("shutter");
    const renderEnv: Record<string, string | undefined> = {
      AURA_DOCUMENT: DOC_PATH,
      AURA_OUTPUT_DIR: outDir,
      ...(range ? { AURA_PREVIEW_RANGE: range } : {}),
      ...(aspect ? { AURA_ASPECT: aspect } : {}),
      ...(fps ? { AURA_FPS: fps } : {}),
      ...(format ? { AURA_VIDEO_FORMAT: format } : {}),
      ...(backend ? { AURA_BACKEND: backend } : {}),
      ...(quality ? { AURA_QUALITY: quality } : {}),
      ...(hasFlag("export-plates") ? { AURA_EXPORT_PLATES: "1" } : {}),
      ...(hasFlag("alpha") ? { AURA_ALPHA: "1" } : {}),
      ...(hasFlag("require-real-gpu") ? { AURA_REQUIRE_REAL_GPU: "1" } : {}),
      ...(hasFlag("allow-swiftshader") ? { AURA_ALLOW_SWIFTSHADER: "1" } : {}),
      ...(parallel > 1 ? { AURA_PARALLEL: String(parallel) } : {}),
      // LR-WP-8 temporal shutter (env, so render-parallel workers inherit it).
      ...(subframes ? { AURA_SUBFRAMES: subframes } : {}),
      ...(shutter ? { AURA_SHUTTER: shutter } : {})
    };
    process.exitCode = runTemplateScript(scriptName, forwardArgs, renderEnv);
    if (fullFinal && skipProof && process.exitCode === 0) {
      const patched = proofMod.markPlateManifestsProofSkipped(resolve(TEMPLATE_DIR, outDir));
      console.warn(`[render] --skip-proof: no proof checked; recorded proofSkipped in ${patched.length} plate manifest(s)`);
    }
    // LR-WP-3: matched control take (same frames, recipe control.overrides) + compare.json.
    if (hasFlag("control") && process.exitCode === 0) {
      const { runControlTake } = await import("./render-control.js");
      process.exitCode = runControlTake({
        docPath: DOC_PATH,
        lookDir: resolve(TEMPLATE_DIR, outDir),
        recipeId: opt("recipe"),
        run: (env) => runTemplateScript(scriptName, forwardArgs, { ...renderEnv, ...env })
      });
    }
    break;
  }
  case "proof":
    await runExplainerVerb(async () => (await import("./proof.js")).runProofVerb, argv.slice(1));
    break;
  case "compose": {
    const composition = opt("composition");
    const ratio = opt("ratio");
    const plateManifest = opt("plate-manifest");
    const outDir = opt("out-dir");
    const renderPlates = hasFlag("render-plates");
    const dryRun = hasFlag("dry-run");

    if (composition !== undefined && !VALID_COMPOSITIONS.has(composition as EditorialCompositionId)) {
      console.error(`invalid --composition "${composition}" (expected ${[...VALID_COMPOSITIONS].join("|")})`);
      process.exit(1);
    }
    if (ratio !== undefined && ratio !== "16:9" && ratio !== "9:16" && ratio !== "both") {
      console.error(`invalid --ratio "${ratio}" (expected 16:9|9:16|both)`);
      process.exit(1);
    }

    const doc = existsSync(DOC_PATH) ? (JSON.parse(readFileSync(DOC_PATH, "utf8")) as EpisodeDocument) : null;

    if (!dryRun) {
      let targetRatios: ("16:9" | "9:16")[];
      if (ratio === "both") targetRatios = ["16:9", "9:16"];
      else if (ratio === "16:9" || ratio === "9:16") targetRatios = [ratio];
      else if (composition) {
        targetRatios = PORTRAIT_COMPOSITIONS.has(composition as EditorialCompositionId) ? ["9:16"] : ["16:9"];
      } else if (doc?.editorial?.aspectRatios?.length) {
        targetRatios = [...doc.editorial.aspectRatios];
      } else {
        targetRatios = ["16:9"];
      }

      const missingRatios = plateManifest
        ? []
        : targetRatios.filter((r) => !hasPlateManifestForRatio(r, doc));

      if ((renderPlates || missingRatios.length > 0) && existsSync(DOC_PATH)) {
        const aspectToRender =
          renderPlates
            ? targetRatios.length > 1
              ? "both"
              : targetRatios[0]!
            : missingRatios.length > 1
              ? "both"
              : missingRatios[0]!;
        console.log(`[compose] rendering 3D plates first (--aspect ${aspectToRender} --export-plates) ...`);
        const renderCode = runTemplateScript(
          "render-live.ts",
          ["--aspect", aspectToRender, "--export-plates", "--format", "both"],
          {
            AURA_DOCUMENT: DOC_PATH,
            AURA_OUTPUT_DIR: "dist/episodes/scene",
            AURA_ASPECT: aspectToRender,
            AURA_EXPORT_PLATES: "1",
            AURA_VIDEO_FORMAT: "both"
          }
        );
        if (renderCode !== 0) {
          process.exitCode = renderCode;
          break;
        }
      }
    }

    const composeArgs: string[] = [];
    if (existsSync(DOC_PATH)) composeArgs.push("--document", DOC_PATH);
    if (composition) composeArgs.push("--composition", composition);
    if (ratio) composeArgs.push("--ratio", ratio);
    if (plateManifest) composeArgs.push("--plate-manifest", plateManifest);
    if (outDir) composeArgs.push("--out-dir", outDir);
    if (dryRun) composeArgs.push("--dry-run");
    process.exitCode = runTemplateScript("compose-editorial.ts", composeArgs);
    break;
  }
  case "mix": {
    const args: string[] = [];
    if (existsSync(DOC_PATH)) args.push("--document", DOC_PATH);
    for (const flag of ["video", "beat-sheet", "out", "target-lufs", "true-peak", "attack-ms", "release-ms", "fade-out-ms"]) {
      const v = opt(flag);
      if (v !== undefined) args.push(`--${flag}`, v);
    }
    process.exitCode = runTemplateScript("mix-broadcast.ts", args);
    break;
  }
  case "qc": {
    const args: string[] = [];
    if (existsSync(DOC_PATH)) args.push("--document", DOC_PATH);
    for (const flag of ["dir", "video", "plate-manifest", "beat-sheet", "captions", "readcheck", "composition"]) {
      const v = opt(flag);
      if (v !== undefined) args.push(`--${flag}`, v);
    }
    if (hasFlag("allow-swiftshader")) args.push("--allow-swiftshader");
    if (hasFlag("allow-silent")) args.push("--allow-silent");
    if (hasFlag("allow-preview")) args.push("--allow-preview");
    if (hasFlag("allow-missing-readcheck")) args.push("--allow-missing-readcheck");
    process.exitCode = runTemplateScript("qc-broadcast.ts", args);
    break;
  }
  case "thumbnail": {
    if (argv[1] === "lab") {
      await runExplainerVerb(async () => (await import("./thumbnail-lab.js")).runThumbnailLabVerb, argv.slice(2));
      break;
    }
    const args: string[] = [];
    if (existsSync(DOC_PATH)) args.push("--document", DOC_PATH);
    for (const flag of ["at", "from-frame", "video", "title", "subtitle", "accent", "out"]) {
      const v = opt(flag);
      if (v !== undefined) args.push(`--${flag}`, v);
    }
    process.exitCode = runTemplateScript("thumbnail-compose.ts", args);
    break;
  }
  case "publish": {
    const args: string[] = [];
    if (existsSync(DOC_PATH)) args.push("--document", DOC_PATH);
    for (const flag of ["dir", "privacy", "publish-at", "unpublish"]) {
      const v = opt(flag);
      if (v !== undefined) args.push(`--${flag}`, v);
    }
    if (hasFlag("dry-run")) args.push("--dry-run");
    process.exitCode = runTemplateScript("publish-youtube.ts", args);
    break;
  }
  case "style":
    if (argv[1] === "deal") {
      await runExplainerVerb(async () => (await import("./style-deal.js")).runStyleDealVerb, argv.slice(2));
    } else {
      await runExplainerVerb(async () => (await import("./style-pack-cli.js")).runStyleVerb, argv.slice(1));
    }
    break;
  case "slop":
    await runExplainerVerb(async () => (await import("./slop-lint.js")).runSlopLintVerb, argv.slice(1));
    break;
  case "status":
    await runExplainerVerb(async () => (await import("./runbook-cli.js")).runStatusVerb, argv.slice(1));
    break;
  case "storyboard":
    await runExplainerVerb(async () => (await import("./storyboard.js")).runStoryboardVerb, argv.slice(1));
    break;
  case "lint":
    if (argv.includes("--pre-render")) await runExplainerVerb(async () => (await import("./pre-render-lint-cli.js")).runPreRenderLintVerb, argv.slice(1));
    else await runExplainerVerb(async () => (await import("./pacing-lint.js")).runPacingLintVerb, argv.slice(1));
    break;
  case "readcheck":
    await runExplainerVerb(async () => (await import("./readcheck.js")).runReadcheckVerb, argv.slice(1));
    break;
  case "foley":
    await runExplainerVerb(async () => (await import("./foley.js")).runFoleyVerb, argv.slice(1));
    break;
  case "bed":
    await runExplainerVerb(async () => (await import("./foley.js")).runBedVerb, argv.slice(1));
    break;
  case "explain3d":
    await runExplainerVerb(async () => (await import("./explain3d-cli.js")).runExplain3dVerb, argv.slice(1));
    break;
  case "localize":
    await runExplainerVerb(async () => (await import("./localize.js")).runLocalizeVerb, argv.slice(1));
    break;
  case "review":
    await runExplainerVerb(async () => (await import("./review.js")).runReviewVerb, argv.slice(1));
    break;
  case "cost":
    await runExplainerVerb(async () => (await import("./cost-cli.js")).runCostVerb, argv.slice(1));
    break;
  case "export":
    await runExplainerVerb(async () => (await import("./export-otio.js")).runExportVerb, argv.slice(1));
    break;
  case "overlay": {
    // ExplainerMotion alias: `overlay add ...` == `editorial overlay ...`.
    const sub = argv[1] === "add" ? argv.slice(2) : argv.slice(1);
    const child = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "editorial", "overlay", ...sub], {
      stdio: "inherit",
      env: process.env
    });
    process.exitCode = child.status ?? 1;
    break;
  }
  case "--help":
  case "-h":
  case "help":
  case undefined:
    printUsage();
    break;
  default:
    console.error(`unknown command: ${cmd}\n`);
    printUsage();
    process.exitCode = 1;
}
