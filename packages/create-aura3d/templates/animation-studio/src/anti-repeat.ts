/**
 * anti-repeat.ts — per-project episode log + style dealing (Part III, P3-WP-7).
 *
 * `<project>/.aura3d/episodes.log.json` records the look of every episode that passed final QC
 * (style pack, caption preset, transition, overlay kinds, beat roles, thumbnail layout, hook
 * formula). `dealStylePacks` proposes packs that avoid the recent ones, and the "mirror test"
 * rejects candidates that would look too much like any of the last five episodes.
 *
 * The scoring and dealing functions are pure; only `readEpisodeLog` / `appendEpisodeLog` /
 * `recordEpisode` touch the filesystem.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HOOK_FORMULAS, HOOK_FORMULA_IDS, chooseHookFormula, type HookFormulaId } from "./director/hooks";
import type { EpisodeDocument } from "./episode-document";
import type { StylePack } from "./style-pack";

export const EPISODE_LOG_SCHEMA = "aura3d.episodes-log/1.0" as const;
/** Similarity above which a dealt pack is rejected as a "mirror" of a recent episode. */
export const MIRROR_REJECT_THRESHOLD = 0.7;
/** How many recent episodes the mirror test compares against. */
export const MIRROR_WINDOW = 5;
/** Cap on stored entries (oldest dropped). */
export const EPISODE_LOG_MAX_ENTRIES = 200;

export interface EpisodeLogEntry {
  readonly episodeId: string;
  /** ISO time the entry was recorded. */
  readonly at: string;
  readonly stylePackId: string | null;
  /** Overlay kinds in on-screen order (duplicates kept: this is the beat order). */
  readonly overlayKinds: readonly string[];
  /** Coarse role per shot: hook | chapter | explainer3d | overlay | plain | cta. */
  readonly beatRoles: readonly string[];
  readonly captionPreset: string | null;
  readonly transition: string | null;
  readonly thumbnailLayout: string | null;
  readonly hookFormula: string | null;
}

export interface EpisodeLog {
  readonly schema: typeof EPISODE_LOG_SCHEMA;
  readonly entries: readonly EpisodeLogEntry[];
}

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
/** Template root (the scaffolded project root). */
export const TEMPLATE_PROJECT_DIR = resolve(MODULE_DIR, "..");

/** Project directory: explicit → `AURA3D_PROJECT_DIR` → the template root. */
export function resolveProjectDir(projectDir?: string): string {
  return resolve(projectDir ?? process.env.AURA3D_PROJECT_DIR ?? TEMPLATE_PROJECT_DIR);
}

export function episodeLogPath(projectDir?: string): string {
  return resolve(resolveProjectDir(projectDir), ".aura3d", "episodes.log.json");
}

// ---------------------------------------------------------------------------
// Entry derivation (pure)
// ---------------------------------------------------------------------------
function overlapSec(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/** Coarse beat role per shot, derived from what the document puts on screen. */
export function deriveBeatRoles(doc: EpisodeDocument): string[] {
  const shots = [...(doc.shots ?? [])].sort((a, b) => a.startTime - b.startTime);
  const ovs = doc.editorial?.overlays ?? [];
  const beats3d = doc.explainer3d ?? [];
  return shots.map((s, i) => {
    const onShot = ovs.filter((o) => overlapSec(s.startTime, s.endTime, o.startSec, o.endSec) > 0);
    if (onShot.some((o) => o.kind === "end-card")) return "cta";
    if (i === 0) return "hook";
    if (s.chapterTitle || onShot.some((o) => o.kind === "chapter")) return "chapter";
    if (beats3d.some((b) => overlapSec(s.startTime, s.endTime, b.startSec, b.endSec) > 0)) return "explainer3d";
    return onShot.length > 0 ? "overlay" : "plain";
  });
}

/**
 * The hook formula the opening most likely used. Documents do not store it, so it is inferred:
 * the formula the storyboard would pick for the opening text when that formula can carry the
 * first overlay, otherwise the first formula (in catalog order) whose overlays include the first
 * overlay kind and, when a 3D beat opens the episode, whose 3D kinds include it.
 */
export function inferHookFormula(doc: EpisodeDocument): HookFormulaId | null {
  const first = [...(doc.editorial?.overlays ?? [])].sort((a, b) => a.startSec - b.startSec)[0];
  if (!first) return null;
  const kind = first.kind as string;
  const text = doc.dialogue?.lines?.[0]?.text ?? "";
  if (text) {
    const primary = chooseHookFormula(text);
    if ((primary.overlays as readonly string[]).includes(kind)) return primary.id;
  }
  const opening3d = (doc.explainer3d ?? []).find((b) => b.startSec <= first.endSec)?.kind;
  const withKind = HOOK_FORMULA_IDS.filter((id) => (HOOK_FORMULAS[id].overlays as readonly string[]).includes(kind));
  const with3d = opening3d ? withKind.find((id) => (HOOK_FORMULAS[id].explainer3d as readonly string[]).includes(opening3d)) : undefined;
  return with3d ?? withKind[0] ?? null;
}

/** Build the log entry for a document (pure; `at` defaults to now). */
export function episodeLogEntry(doc: EpisodeDocument, opts: { readonly at?: string; readonly hookFormula?: string | null } = {}): EpisodeLogEntry {
  const ed = doc.editorial;
  return {
    episodeId: doc.id,
    at: opts.at ?? new Date().toISOString(),
    stylePackId: doc.stylePackId ?? null,
    overlayKinds: [...(ed?.overlays ?? [])].sort((a, b) => a.startSec - b.startSec).map((o) => o.kind),
    beatRoles: deriveBeatRoles(doc),
    captionPreset: ed?.captionPreset ?? null,
    transition: ed?.transitionStyle ?? null,
    thumbnailLayout: ed?.thumbnail?.layouts?.[0] ?? null,
    hookFormula: opts.hookFormula !== undefined ? opts.hookFormula : inferHookFormula(doc)
  };
}

/** Append (or replace the same episode's earlier entry, moving it to the end). Pure. */
export function withEntry(log: EpisodeLog, entry: EpisodeLogEntry, max = EPISODE_LOG_MAX_ENTRIES): EpisodeLog {
  const kept = log.entries.filter((e) => e.episodeId !== entry.episodeId);
  return { schema: EPISODE_LOG_SCHEMA, entries: [...kept, entry].slice(-max) };
}

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------
function isEntry(v: unknown): v is EpisodeLogEntry {
  if (!v || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  return typeof e.episodeId === "string" && Array.isArray(e.overlayKinds);
}

/** Read the project log (empty when missing; throws on unreadable JSON so a corrupt log is noticed). */
export function readEpisodeLog(projectDir?: string): EpisodeLog {
  const p = episodeLogPath(projectDir);
  if (!existsSync(p)) return { schema: EPISODE_LOG_SCHEMA, entries: [] };
  const raw = JSON.parse(readFileSync(p, "utf8")) as { entries?: unknown };
  const entries = Array.isArray(raw.entries) ? raw.entries.filter(isEntry) : [];
  return {
    schema: EPISODE_LOG_SCHEMA,
    entries: entries.map((e) => ({
      ...e,
      stylePackId: e.stylePackId ?? null,
      beatRoles: Array.isArray(e.beatRoles) ? e.beatRoles : [],
      captionPreset: e.captionPreset ?? null,
      transition: e.transition ?? null,
      thumbnailLayout: e.thumbnailLayout ?? null,
      hookFormula: e.hookFormula ?? null
    }))
  };
}

export function appendEpisodeLog(entry: EpisodeLogEntry, projectDir?: string): { path: string; log: EpisodeLog } {
  const path = episodeLogPath(projectDir);
  const log = withEntry(readEpisodeLog(projectDir), entry);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(log, null, 2)}\n`, "utf8");
  return { path, log };
}

/**
 * Record a finished episode. Called by `qc-broadcast` after a passing final (non-preview) run,
 * and usable by `publish`. A report that did not pass is refused.
 */
export function recordEpisode(
  doc: EpisodeDocument,
  qcReport: { readonly passed: boolean } | null,
  opts: { readonly projectDir?: string; readonly at?: string } = {}
): { path: string; entry: EpisodeLogEntry } {
  if (qcReport && qcReport.passed !== true) throw new Error("recordEpisode: QC did not pass; only finished episodes are logged");
  const entry = episodeLogEntry(doc, opts.at ? { at: opts.at } : {});
  const { path } = appendEpisodeLog(entry, opts.projectDir);
  return { path, entry };
}

// ---------------------------------------------------------------------------
// Mirror score (pure)
// ---------------------------------------------------------------------------
/** The look a (candidate or logged) episode is compared on. */
export interface LookSignature {
  readonly pack?: string | null;
  readonly captionPreset?: string | null;
  readonly transition?: string | null;
  readonly overlayKinds?: readonly string[];
  readonly hookFormula?: string | null;
}

export function signatureFeatures(sig: LookSignature): Set<string> {
  const f = new Set<string>();
  if (sig.pack) f.add(`pack:${sig.pack}`);
  if (sig.captionPreset) f.add(`caption:${sig.captionPreset}`);
  if (sig.transition) f.add(`transition:${sig.transition}`);
  for (const k of sig.overlayKinds ?? []) f.add(`overlay:${k}`);
  if (sig.hookFormula) f.add(`hook:${sig.hookFormula}`);
  return f;
}

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}

export function entrySignature(e: EpisodeLogEntry): LookSignature {
  return { pack: e.stylePackId, captionPreset: e.captionPreset, transition: e.transition, overlayKinds: e.overlayKinds, hookFormula: e.hookFormula };
}

export function packSignature(pack: StylePack): LookSignature {
  return {
    pack: pack.id,
    captionPreset: pack.editorial.captionPreset,
    transition: pack.editorial.transition,
    overlayKinds: pack.editorial.preferredOverlays
  };
}

/**
 * Jaccard similarity over {pack, caption preset, transition, overlay-kind set, hook formula}.
 * A candidate without a hook formula is compared without the logged entry's hook feature.
 */
export function mirrorScore(candidate: LookSignature, entry: EpisodeLogEntry): number {
  const a = signatureFeatures(candidate);
  const b = signatureFeatures(candidate.hookFormula ? entrySignature(entry) : { ...entrySignature(entry), hookFormula: null });
  return jaccard(a, b);
}

/** Highest mirror score against the last `window` entries (0 for an empty log). */
export function maxMirrorScore(candidate: LookSignature, entries: readonly EpisodeLogEntry[], window = MIRROR_WINDOW): { score: number; episodeId: string | null } {
  let best = { score: 0, episodeId: null as string | null };
  for (const e of entries.slice(-window)) {
    const s = mirrorScore(candidate, e);
    if (s > best.score) best = { score: s, episodeId: e.episodeId };
  }
  return best;
}

// ---------------------------------------------------------------------------
// Deal (pure)
// ---------------------------------------------------------------------------
/** mulberry32 PRNG — small, fast, deterministic for a 32-bit seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates shuffle driven by `seededRandom(seed)`; input is not mutated. */
export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  const rnd = seededRandom(seed);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export interface DealOptions {
  readonly count?: number;
  /** Avoid packs and caption presets used in the last N episodes. */
  readonly avoid?: number;
  /** Shuffle seed. Default: the log length, so each new episode gets a fresh but replayable deal. */
  readonly seed?: number;
  /** Restrict to packs that support this aspect. */
  readonly aspect?: "16:9" | "9:16";
}

export interface DealtPack {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly captionPreset: string;
  readonly transition: string;
  readonly mirrorScore: number;
  readonly closestEpisode: string | null;
}

export interface DealResult {
  readonly seed: number;
  readonly count: number;
  readonly avoid: number;
  readonly dealt: readonly DealtPack[];
  readonly excluded: { readonly recentPacks: readonly string[]; readonly recentCaptionPresets: readonly string[] };
  readonly rejectedAsMirror: readonly { readonly id: string; readonly score: number; readonly closestEpisode: string | null }[];
  /** True when the caption-preset rule had to be relaxed to fill the deal. */
  readonly captionRuleRelaxed: boolean;
}

export function dealStylePacks(packs: readonly StylePack[], entries: readonly EpisodeLogEntry[], opts: DealOptions = {}): DealResult {
  const count = Math.max(1, Math.floor(opts.count ?? 3));
  const avoid = Math.max(0, Math.floor(opts.avoid ?? 5));
  const seed = Math.floor(opts.seed ?? entries.length) >>> 0;
  const recent = avoid > 0 ? entries.slice(-avoid) : [];
  const recentPacks = [...new Set(recent.map((e) => e.stylePackId).filter((x): x is string => Boolean(x)))];
  const recentCaptions = [...new Set(recent.map((e) => e.captionPreset).filter((x): x is string => Boolean(x)))];

  const sorted = [...packs].filter((p) => !opts.aspect || p.supports.includes(opts.aspect)).sort((a, b) => a.id.localeCompare(b.id));
  const shuffled = seededShuffle(sorted, seed);
  const scored = shuffled
    .filter((p) => !recentPacks.includes(p.id))
    .map((p) => ({ p, m: maxMirrorScore(packSignature(p), entries) }));
  const rejected = scored.filter((x) => x.m.score > MIRROR_REJECT_THRESHOLD);
  const passing = scored.filter((x) => x.m.score <= MIRROR_REJECT_THRESHOLD);

  const strict = passing.filter((x) => !recentCaptions.includes(x.p.editorial.captionPreset));
  let picked = strict.slice(0, count);
  let captionRuleRelaxed = false;
  if (picked.length < count) {
    // Not enough packs with a fresh caption preset: top up with the least-similar remaining ones.
    const rest = passing.filter((x) => !picked.includes(x)).sort((a, b) => a.m.score - b.m.score);
    const topUp = rest.slice(0, count - picked.length);
    if (topUp.length > 0) captionRuleRelaxed = true;
    picked = [...picked, ...topUp];
  }

  return {
    seed,
    count,
    avoid,
    dealt: picked.map(({ p, m }) => ({
      id: p.id,
      title: p.title,
      category: p.category,
      captionPreset: p.editorial.captionPreset,
      transition: p.editorial.transition,
      mirrorScore: Math.round(m.score * 1000) / 1000,
      closestEpisode: m.episodeId
    })),
    excluded: { recentPacks, recentCaptionPresets: recentCaptions },
    rejectedAsMirror: rejected.map(({ p, m }) => ({ id: p.id, score: Math.round(m.score * 1000) / 1000, closestEpisode: m.episodeId })),
    captionRuleRelaxed
  };
}

// ---------------------------------------------------------------------------
// Storyboard hints (pure)
// ---------------------------------------------------------------------------
export interface StoryboardVariationHints {
  /** Hook formulas used by the most recent episodes (newest last). */
  readonly recentHooks: readonly string[];
  /** Overlay kind → uses across the recent episodes. */
  readonly overlayUse: Readonly<Record<string, number>>;
}

export function storyboardHints(entries: readonly EpisodeLogEntry[], window = 3): StoryboardVariationHints {
  const recent = entries.slice(-window);
  const overlayUse: Record<string, number> = {};
  for (const e of recent) for (const k of e.overlayKinds) overlayUse[k] = (overlayUse[k] ?? 0) + 1;
  return { recentHooks: recent.map((e) => e.hookFormula).filter((h): h is string => Boolean(h)), overlayUse };
}

/**
 * Keep the primary hook formula unless a recent episode already opened with it; then take the
 * first alternative (in `alternatives` order) that the opening can carry and that is not recent.
 * Falls back to the primary when every alternative is recent or unusable.
 */
export function varyHookFormula<T extends string>(primary: T, alternatives: readonly T[], hints: StoryboardVariationHints, usable: (id: T) => boolean = () => true): T {
  if (!hints.recentHooks.includes(primary)) return primary;
  return alternatives.find((id) => id !== primary && !hints.recentHooks.includes(id) && usable(id)) ?? primary;
}

/** Stable reorder: overlay kinds used less in recent episodes come first; ties keep their order. */
export function orderByFreshness<T extends string>(kinds: readonly T[], hints: StoryboardVariationHints): T[] {
  return kinds
    .map((k, i) => ({ k, i, n: hints.overlayUse[k] ?? 0 }))
    .sort((a, b) => a.n - b.n || a.i - b.i)
    .map((x) => x.k);
}
