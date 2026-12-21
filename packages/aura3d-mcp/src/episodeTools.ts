// Episode editing MCP tools (ExplainerMotion Part III, P3-WP-1): look / inspect / JSON-patch / render-one-frame
// on an animation-studio project's working EpisodeDocument.
//
// Document resolution matches the template's `scripts/lib/doc-store.ts` exactly: `AURA_DOCUMENT` (history at
// `<doc>.history.json`) or `<projectDir>/dist/scene/working.document.json` (history at `working.history.json`),
// with the same 50-step undo history, so `pnpm scene undo` reverts an `episode_patch`.
//
// The MCP server runs compiled JS and cannot import the template's TypeScript, so the RFC 6902 patcher and the
// history store live here, and validation spawns the project's own `scripts/animation-scene.ts validate` (via tsx)
// on a temporary copy of the patched document.
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { findBin } from "./runner.js";
import { EXPLAINER_CATALOG, STYLE_PACKS } from "./style-packs.data.js";
// Type-only: tools.ts imports this module to register the tools, so a runtime import back would be circular.
import type { ToolContext, ToolDef, ToolResult } from "./tools.js";

/** Same answer budget as tools.ts `clip()` (MAX_ANSWER_CHARS = 8900). */
function clip(text: string, max = 8900): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 80);
  return `${cut.slice(0, cut.lastIndexOf("\n") > max / 2 ? cut.lastIndexOf("\n") : cut.length)}\n... [clipped to stay under 2,500 tokens]`;
}

// ---------------------------------------------------------------------------
// Document + history store (mirrors T/scripts/lib/doc-store.ts)
// ---------------------------------------------------------------------------

export const HISTORY_LIMIT = 50;

export interface EpisodePaths {
  readonly docPath: string;
  readonly historyPath: string;
}

/** Same resolution as doc-store.ts `workingDocPath()` / `workingHistoryPath()`, rooted at the project directory. */
export function episodePaths(projectDir: string, env: NodeJS.ProcessEnv = process.env): EpisodePaths {
  const override = env.AURA_DOCUMENT?.trim();
  if (override) {
    const docPath = isAbsolute(override) ? override : resolve(projectDir, override);
    return { docPath, historyPath: `${docPath}.history.json` };
  }
  const stateDir = resolve(projectDir, "dist", "scene");
  return { docPath: join(stateDir, "working.document.json"), historyPath: join(stateDir, "working.history.json") };
}

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

export function loadEpisodeDocument(paths: EpisodePaths): JsonObject {
  if (!existsSync(paths.docPath)) throw new Error(`no working scene at ${paths.docPath}. Run: pnpm scene new (or set AURA_DOCUMENT)`);
  const parsed = JSON.parse(readFileSync(paths.docPath, "utf8")) as Json;
  if (!isObject(parsed)) throw new Error(`${paths.docPath} is not a JSON object`);
  return parsed;
}

export function loadEpisodeHistory(paths: EpisodePaths): Json[] {
  if (!existsSync(paths.historyPath)) return [];
  const parsed = JSON.parse(readFileSync(paths.historyPath, "utf8")) as Json;
  return Array.isArray(parsed) ? parsed : [];
}

/** doc-store.ts `saveWorkingDoc(next, previous)`: write `next`, push `previous` onto the 50-step history. */
export function saveEpisodeDocument(paths: EpisodePaths, next: Json, previous: Json | null): void {
  mkdirSync(dirname(paths.docPath), { recursive: true });
  writeFileSync(paths.docPath, `${JSON.stringify(next, null, 2)}\n`);
  if (previous !== null) {
    const history = [...loadEpisodeHistory(paths), previous].slice(-HISTORY_LIMIT);
    writeFileSync(paths.historyPath, `${JSON.stringify(history, null, 2)}\n`);
  }
}

export function documentFingerprint(doc: Json): string {
  return createHash("sha256").update(JSON.stringify(doc)).digest("hex").slice(0, 12);
}

// ---------------------------------------------------------------------------
// RFC 6901 JSON Pointer + RFC 6902 JSON Patch
// ---------------------------------------------------------------------------

export type JsonPatchOp =
  | { readonly op: "add"; readonly path: string; readonly value: Json }
  | { readonly op: "remove"; readonly path: string }
  | { readonly op: "replace"; readonly path: string; readonly value: Json }
  | { readonly op: "move"; readonly from: string; readonly path: string }
  | { readonly op: "copy"; readonly from: string; readonly path: string }
  | { readonly op: "test"; readonly path: string; readonly value: Json };

export class JsonPatchError extends Error {
  constructor(message: string, readonly opIndex?: number) {
    super(opIndex === undefined ? message : `op ${opIndex}: ${message}`);
    this.name = "JsonPatchError";
  }
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parsePointer(pointer: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) throw new JsonPatchError(`invalid JSON Pointer "${pointer}" (must be "" or start with "/")`);
  return pointer
    .slice(1)
    .split("/")
    .map((token) => {
      if (/~(?![01])/.test(token)) throw new JsonPatchError(`invalid escape in JSON Pointer "${pointer}"`);
      return token.replace(/~1/g, "/").replace(/~0/g, "~");
    });
}

export function formatPointer(tokens: readonly string[]): string {
  return tokens.map((t) => `/${t.replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");
}

function arrayIndex(token: string, length: number, allowEnd: boolean, pointer: string): number {
  if (allowEnd && token === "-") return length;
  if (!/^(0|[1-9][0-9]*)$/.test(token)) throw new JsonPatchError(`"${token}" is not a valid array index in "${pointer}"`);
  const index = Number(token);
  if (index > length || (!allowEnd && index >= length)) throw new JsonPatchError(`array index ${index} out of bounds (length ${length}) in "${pointer}"`);
  return index;
}

/** Value at `pointer`, or `undefined` when any segment is missing. */
export function getAtPointer(doc: Json, pointer: string): Json | undefined {
  let node: Json | undefined = doc;
  for (const token of parsePointer(pointer)) {
    if (Array.isArray(node)) {
      if (!/^(0|[1-9][0-9]*)$/.test(token)) return undefined;
      node = node[Number(token)];
    } else if (isObject(node)) {
      node = Object.prototype.hasOwnProperty.call(node, token) ? node[token] : undefined;
    } else {
      return undefined;
    }
    if (node === undefined) return undefined;
  }
  return node;
}

function clone<T extends Json>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function jsonEqual(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => jsonEqual(v, b[i]));
  if (isObject(a)) {
    if (!isObject(b)) return false;
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && jsonEqual(a[k], b[k]));
  }
  return false;
}

/** Parent container + final token of `pointer` (which must not be the root). */
function parentOf(doc: Json, pointer: string): { parent: Json[] | JsonObject; key: string } {
  const tokens = parsePointer(pointer);
  if (tokens.length === 0) throw new JsonPatchError("the root has no parent");
  const parent = getAtPointer(doc, formatPointer(tokens.slice(0, -1)));
  if (!Array.isArray(parent) && !isObject(parent)) throw new JsonPatchError(`parent of "${pointer}" does not exist or is not a container`);
  return { parent, key: tokens.at(-1)! };
}

function addValue(doc: Json, pointer: string, value: Json): Json {
  if (pointer === "") return value;
  const { parent, key } = parentOf(doc, pointer);
  if (Array.isArray(parent)) parent.splice(arrayIndex(key, parent.length, true, pointer), 0, value);
  else parent[key] = value;
  return doc;
}

function removeValue(doc: Json, pointer: string): { doc: Json; removed: Json } {
  if (pointer === "") throw new JsonPatchError("cannot remove the document root");
  const { parent, key } = parentOf(doc, pointer);
  if (Array.isArray(parent)) {
    const removed = parent.splice(arrayIndex(key, parent.length, false, pointer), 1)[0]!;
    return { doc, removed };
  }
  if (!Object.prototype.hasOwnProperty.call(parent, key)) throw new JsonPatchError(`path "${pointer}" does not exist`);
  const removed = parent[key]!;
  delete parent[key];
  return { doc, removed };
}

function requireValue(doc: Json, pointer: string, field: "path" | "from"): Json {
  const value = getAtPointer(doc, pointer);
  if (value === undefined) throw new JsonPatchError(`${field} "${pointer}" does not exist`);
  return value;
}

function validateOp(raw: unknown, index: number): JsonPatchOp {
  if (!isObject(raw as Json)) throw new JsonPatchError("operation must be an object", index);
  const op = raw as Record<string, unknown>;
  if (typeof op.path !== "string") throw new JsonPatchError('missing string "path"', index);
  switch (op.op) {
    case "add":
    case "replace":
    case "test":
      if (!("value" in op) || op.value === undefined) throw new JsonPatchError(`"${op.op}" needs "value"`, index);
      return op as unknown as JsonPatchOp;
    case "remove":
      return op as unknown as JsonPatchOp;
    case "move":
    case "copy":
      if (typeof op.from !== "string") throw new JsonPatchError(`"${op.op}" needs string "from"`, index);
      return op as unknown as JsonPatchOp;
    default:
      throw new JsonPatchError(`unknown op ${JSON.stringify(op.op)} (expected add, remove, replace, move, copy, test)`, index);
  }
}

/**
 * RFC 6902 apply. Atomic: works on a deep copy and throws `JsonPatchError` (naming the failing op) without
 * touching the input when any operation fails, including a failed `test`.
 */
export function applyJsonPatch(document: Json, ops: readonly unknown[]): Json {
  if (!Array.isArray(ops)) throw new JsonPatchError("ops must be an array");
  let doc = clone(document);
  ops.forEach((raw, index) => {
    const op = validateOp(raw, index);
    try {
      parsePointer(op.path);
      switch (op.op) {
        case "add":
          doc = addValue(doc, op.path, clone(op.value));
          break;
        case "remove":
          doc = removeValue(doc, op.path).doc;
          break;
        case "replace":
          requireValue(doc, op.path, "path");
          doc = op.path === "" ? clone(op.value) : addValue(removeValue(doc, op.path).doc, op.path, clone(op.value));
          break;
        case "move": {
          if (op.from === op.path) {
            requireValue(doc, op.from, "from");
            break;
          }
          if (op.path.startsWith(`${op.from}/`)) throw new JsonPatchError(`cannot move "${op.from}" into its own child "${op.path}"`);
          const { doc: without, removed } = removeValue(doc, op.from);
          doc = addValue(without, op.path, removed);
          break;
        }
        case "copy":
          doc = addValue(doc, op.path, clone(requireValue(doc, op.from, "from")));
          break;
        case "test":
          if (!jsonEqual(requireValue(doc, op.path, "path"), op.value)) throw new JsonPatchError(`test failed at "${op.path}"`);
          break;
      }
    } catch (error) {
      if (error instanceof JsonPatchError && error.opIndex === undefined) throw new JsonPatchError(error.message, index);
      throw error;
    }
  });
  return doc;
}

/** Leaf-level pointers that differ between two documents (arrays compared by index). */
export function diffPointers(before: Json | undefined, after: Json | undefined, base: string[] = [], out: string[] = [], limit = 200): string[] {
  if (out.length >= limit || jsonEqual(before, after)) return out;
  const bothArrays = Array.isArray(before) && Array.isArray(after);
  const bothObjects = isObject(before) && isObject(after);
  if (!bothArrays && !bothObjects) {
    out.push(formatPointer(base));
    return out;
  }
  const keys = bothArrays
    ? Array.from({ length: Math.max((before as Json[]).length, (after as Json[]).length) }, (_, i) => String(i))
    : [...new Set([...Object.keys(before as JsonObject), ...Object.keys(after as JsonObject)])];
  for (const key of keys) {
    const a = bothArrays ? (before as Json[])[Number(key)] : (before as JsonObject)[key];
    const b = bothArrays ? (after as Json[])[Number(key)] : (after as JsonObject)[key];
    diffPointers(a, b, [...base, key], out, limit);
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// episode_look — compact summary
// ---------------------------------------------------------------------------

export type EpisodeAspect = "16:9" | "9:16";

const num = (v: Json | undefined): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const text = (v: Json | undefined): string | undefined => (typeof v === "string" ? v : undefined);
const arr = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
const obj = (v: Json | undefined): JsonObject => (isObject(v) ? v : {});
const sec = (v: number | undefined): string => (v === undefined ? "?" : v.toFixed(2));
const quote = (s: string | undefined, max = 48): string => (s === undefined ? "" : JSON.stringify(s.length > max ? `${s.slice(0, max - 1)}…` : s));
const boxText = (v: Json | undefined): string | undefined => {
  const b = obj(v);
  const [x, y, w, h] = [num(b.x), num(b.y), num(b.w), num(b.h)];
  return x === undefined || y === undefined || w === undefined || h === undefined ? undefined : `box ${x.toFixed(2)},${y.toFixed(2)} ${w.toFixed(2)}x${h.toFixed(2)}`;
};

function active(start: number | undefined, end: number | undefined, at: number | undefined): boolean {
  if (at === undefined) return true;
  return start !== undefined && end !== undefined && at >= start && at < end;
}

export interface EpisodeLookOptions {
  readonly at?: number;
  readonly aspect?: EpisodeAspect;
}

/** One line per shot / overlay / cutaway / 3D beat / sound event / dialogue line, each prefixed with its JSON Pointer. */
export function summarizeEpisode(doc: JsonObject, options: EpisodeLookOptions = {}): string {
  const { at, aspect } = options;
  const editorial = obj(doc.editorial);
  const aspects = arr(editorial.aspectRatios).filter((a): a is string => typeof a === "string");
  const lines: string[] = [
    `episode ${text(doc.id) ?? "(no id)"} | duration ${sec(num(doc.duration))}s | fps ${num(editorial.fps) ?? "?"} | aspects ${aspects.join(",") || "?"} | style ${text(doc.stylePackId) ?? "-"} | fingerprint ${documentFingerprint(doc)}`
  ];
  if (at !== undefined) lines.push(`filter: active at t=${at.toFixed(2)}s (sound events within ±0.5 s)`);
  if (aspect) {
    lines.push(`aspect: ${aspect}${aspects.length && !aspects.includes(aspect) ? ` (WARNING: editorial.aspectRatios is ${aspects.join(",")})` : ""}`);
  }
  const section = (title: string, rows: string[]): void => {
    if (rows.length) lines.push("", `${title} (${rows.length}):`, ...rows);
  };

  section(
    "shots",
    arr(doc.shots).flatMap((raw, i) => {
      const s = obj(raw);
      if (!active(num(s.startTime), num(s.endTime), at)) return [];
      const extras = [
        text(s.presetId) ? `preset=${text(s.presetId)}` : "",
        text(s.transitionIn) ? `in=${text(s.transitionIn)}` : "",
        s.cameraRail ? "rail" : "",
        aspect === "9:16" ? (s.cameraPortrait ? "portrait-camera" : "portrait-camera=none") : "",
        s.proofBeat === true ? "PROOF" : "",
        text(s.chapterTitle) ? `chapter=${quote(text(s.chapterTitle))}` : ""
      ].filter(Boolean);
      return [`  /shots/${i} ${text(s.shotId) ?? "?"} ${sec(num(s.startTime))}-${sec(num(s.endTime))} ${extras.join(" ")}`.trimEnd()];
    })
  );
  section(
    "overlays",
    arr(editorial.overlays).flatMap((raw, i) => {
      const o = obj(raw);
      if (!active(num(o.startSec), num(o.endSec), at)) return [];
      const place = (aspect === "9:16" ? boxText(o.portraitBox) ?? boxText(o.box) : boxText(o.box)) ?? (text(o.position) ? `pos=${text(o.position)}` : "");
      const data = isObject(o.data) && text(o.data.type) ? `data=${text(o.data.type)}` : "";
      return [`  /editorial/overlays/${i} ${text(o.id) ?? "?"} ${text(o.kind) ?? "?"} ${sec(num(o.startSec))}-${sec(num(o.endSec))} ${quote(text(o.headline))} ${[place, data].filter(Boolean).join(" ")}`.trimEnd()];
    })
  );
  section(
    "cutaways",
    arr(editorial.cutaways).flatMap((raw, i) => {
      const c = obj(raw);
      if (!active(num(c.startSec), num(c.endSec), at)) return [];
      return [`  /editorial/cutaways/${i} ${text(c.id) ?? "?"} ${text(c.layout) ?? "?"} ${sec(num(c.startSec))}-${sec(num(c.endSec))} ${text(c.imagePath) ?? ""}`.trimEnd()];
    })
  );
  section(
    "explainer3d",
    arr(doc.explainer3d).flatMap((raw, i) => {
      const b = obj(raw);
      if (!active(num(b.startSec), num(b.endSec), at)) return [];
      return [`  /explainer3d/${i} ${text(b.id) ?? "?"} ${text(b.kind) ?? "?"} ${sec(num(b.startSec))}-${sec(num(b.endSec))}`];
    })
  );
  section(
    "soundEvents",
    arr(doc.soundEvents).flatMap((raw, i) => {
      const e = obj(raw);
      const t = num(e.t);
      if (at !== undefined && (t === undefined || Math.abs(t - at) > 0.5)) return [];
      return [`  /soundEvents/${i} ${text(e.id) ?? "?"} ${text(e.sfx) ?? "?"} @${sec(t)}${num(e.gain) !== undefined ? ` gain=${num(e.gain)}` : ""}${e.punch === true ? " punch" : ""} ${text(e.source) ?? ""}`.trimEnd()];
    })
  );
  section(
    "dialogue",
    arr(obj(doc.dialogue).lines).flatMap((raw, i) => {
      const l = obj(raw);
      if (!active(num(l.startTime), num(l.endTime), at)) return [];
      return [`  /dialogue/lines/${i} ${text(l.lineId) ?? "?"} ${text(l.speakerId) ?? "?"} ${sec(num(l.startTime))}-${sec(num(l.endTime))} ${quote(text(l.text), 64)}`];
    })
  );
  if (lines.length === 1 + (at !== undefined ? 1 : 0) + (aspect ? 1 : 0)) lines.push("", at !== undefined ? "nothing active at this time" : "the document has no shots, overlays, beats, sound events or dialogue");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// episode_inspect — value + schema hints + allowed values
// ---------------------------------------------------------------------------

const BASE_OVERLAY_KINDS = ["title", "chapter", "lower-third", "date-stamp", "callout", "metric", "end-card"] as const;
const OVERLAY_POSITIONS = ["top-left", "top-right", "bottom-left", "bottom-center", "center"] as const;
const SHOT_TRANSITIONS_IN = ["cut", "fade", "onetake-carry"] as const;
const CUTAWAY_LAYOUTS = ["pip", "split", "full-frame"] as const;
const SOUND_SOURCES = ["manual", "auto", "storyboard"] as const;
const COMPOSITIONS = ["ShortsVertical", "DocMaster16x9", "EpisodeCut", "Hero3D12", "Demo30", "Trailer15", "Data15", "Portrait12", "Voice20"] as const;

/** Field sketches of the EpisodeDocument collections an agent edits (from T/src/episode-document.ts). */
export const EPISODE_SCHEMA_HINTS: Readonly<Record<string, string>> = {
  document: "{ id: string, duration: number (s), shots: ShotSpec[], editorial?: EditorialSpec, soundEvents?: SoundEvent[], explainer3d?: Explainer3DBeat[], dialogue?: { language, lines: DialogueLine[] }, stylePackId?: string, locale?: string, ... }",
  shot: "ShotSpec { shotId: string, presetId: CameraPresetId, startTime: number, endTime: number, cameraSubject: [x,y,z], cameraRail?: { from, to, ... }, cameraPortrait?: {...}, transitionIn?: cut|fade|onetake-carry, chapterTitle?: string, proofBeat?: boolean }",
  overlay: "EditorialOverlayCard { id: string, startSec: number, endSec: number (> startSec), kind: base or explainer kind, headline: string, subtext?: string, metricValue?: string, position?: top-left|top-right|bottom-left|bottom-center|center, data?: OverlayDataPayload ({ type, ... } matching the kind), box?: { x, y, w, h } (0..1), portraitBox?: { x, y, w, h } }",
  cutaway: "EditorialCutawayCard { id: string, startSec: number, endSec: number, imagePath: string (local), layout: pip|split|full-frame, caption?: string, sourceCredit?: string }",
  editorial: "EditorialSpec { composition, fps: 24|30|60, aspectRatios: (16:9|9:16)[], overlays: EditorialOverlayCard[], cutaways?, captionPreset?, transitionStyle?, burnCaptions?, wordHighlightCaptions?, accentColor?, palette?, typography?, thumbnail?, plateSource? }",
  soundEvent: "SoundEvent { id: string, t: number (s), sfx: FoleySfxId, gain?: 0..1, pan?: -1..1, seed?: number, punch?: boolean, source: manual|auto|storyboard|contact, contact?: { contactId, characterId, phase: onset|slip|release, effector: hand|foot|bone, material, wet?, intensity } }",
  explainer3d: "Explainer3DBeat { id: string, kind: Explainer3DKind, startSec: number, endSec: number, anchor?: [x,y,z], seed?: number, params: {...kind params} }",
  dialogueLine: "DialogueLine { lineId: string, speakerId: string, text: string, startTime: number, endTime: number, audioFile?: string, words?: { word, start, end }[] }"
};

export interface InspectHints {
  readonly schema?: string;
  readonly allowed?: Readonly<Record<string, readonly string[]>>;
}

export function hintsForPointer(doc: Json, pointer: string): InspectHints {
  const tokens = parsePointer(pointer);
  const [a, b, c, d] = tokens;
  const isIndex = (t: string | undefined): boolean => t !== undefined && /^\d+$/.test(t);
  const catalog = EXPLAINER_CATALOG;
  const overlayKinds = [...BASE_OVERLAY_KINDS, ...catalog.overlayKinds];
  if (tokens.length === 0) return { schema: EPISODE_SCHEMA_HINTS.document, allowed: { stylePackId: STYLE_PACKS.map((p) => String(p.id)) } };
  if (a === "stylePackId") return { allowed: { stylePackId: STYLE_PACKS.map((p) => String(p.id)) } };
  if (a === "shots") {
    return { schema: EPISODE_SCHEMA_HINTS.shot, allowed: { transitionIn: SHOT_TRANSITIONS_IN } };
  }
  if (a === "soundEvents") return { schema: EPISODE_SCHEMA_HINTS.soundEvent, allowed: { sfx: catalog.sfx, source: SOUND_SOURCES } };
  if (a === "explainer3d") return { schema: EPISODE_SCHEMA_HINTS.explainer3d, allowed: { kind: catalog.explainer3dKinds } };
  if (a === "dialogue") return { schema: EPISODE_SCHEMA_HINTS.dialogueLine };
  if (a === "editorial") {
    if (b === "overlays") {
      const kind = isIndex(c) ? text(obj(getAtPointer(doc, `/editorial/overlays/${c}`)).kind) : undefined;
      const dataTypes = kind ? (catalog.overlayKindDataTypes as Record<string, readonly string[]>)[kind] : undefined;
      const allowed: Record<string, readonly string[]> = { kind: overlayKinds, position: OVERLAY_POSITIONS };
      if (dataTypes) allowed["data.type"] = dataTypes;
      else if (d === "data" || !kind) allowed["data.type"] = catalog.overlayDataTypes;
      return { schema: EPISODE_SCHEMA_HINTS.overlay, allowed };
    }
    if (b === "cutaways") return { schema: EPISODE_SCHEMA_HINTS.cutaway, allowed: { layout: CUTAWAY_LAYOUTS } };
    if (b === "captionPreset") return { allowed: { captionPreset: catalog.captionPresets } };
    if (b === "transitionStyle") return { allowed: { transitionStyle: catalog.transitions } };
    if (b === "composition") return { allowed: { composition: COMPOSITIONS } };
    if (b === "thumbnail") return { allowed: { layouts: catalog.thumbnailLayouts } };
    return {
      schema: EPISODE_SCHEMA_HINTS.editorial,
      allowed: { composition: COMPOSITIONS, captionPreset: catalog.captionPresets, transitionStyle: catalog.transitions, fps: ["24", "30", "60"], aspectRatios: ["16:9", "9:16"] }
    };
  }
  if (a === "audioMaster") return { allowed: { proceduralBed: catalog.scoreBeds } };
  return {};
}

// ---------------------------------------------------------------------------
// episode_patch — apply, validate with the project's validator, persist with history
// ---------------------------------------------------------------------------

export interface EpisodeValidation {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  /** Validator command that ran (for the report). */
  readonly command: string;
}

export type EpisodeValidator = (docPath: string, projectDir: string) => Promise<EpisodeValidation>;

/** Parses `animation-scene validate` output: `coherence: PASS|FAIL`, `  ERROR: …`, `  warn: …`. */
export function parseValidateOutput(stdout: string, stderr: string, command: string): EpisodeValidation {
  const verdict = /coherence:\s*(PASS|FAIL)/.exec(stdout)?.[1];
  const errors = [...stdout.matchAll(/^\s*ERROR:\s*(.+)$/gm)].map((m) => m[1]!.trim());
  const warnings = [...stdout.matchAll(/^\s*warn:\s*(.+)$/gm)].map((m) => m[1]!.trim());
  if (!verdict) {
    const detail = (stderr.trim() || stdout.trim()).split("\n").slice(-6).join(" | ");
    return { ok: false, errors: [`validator did not report a coherence verdict: ${detail || "no output"}`], warnings, command };
  }
  return { ok: verdict === "PASS" && errors.length === 0, errors, warnings, command };
}

/**
 * The Aura3D monorepo's tsconfig.base.json when projectDir is the in-repo template: its paths alias @aura3d/* to
 * package sources (the template scripts need engine exports newer than the published build).
 */
export function monorepoTsconfig(projectDir: string): string | undefined {
  let dir = resolve(projectDir);
  for (;;) {
    const candidate = join(dir, "tsconfig.base.json");
    if (existsSync(candidate) && existsSync(join(dir, "packages", "engine", "src"))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** tsx runner for project scripts: node_modules/.bin/tsx (searched upward) or `npx --no-install tsx`. */
export function tsxCommand(projectDir: string): { readonly file: string; readonly prefix: readonly string[]; readonly display: string } {
  const tsconfig = monorepoTsconfig(projectDir);
  const flags = tsconfig ? ["--tsconfig", tsconfig] : [];
  const flagText = tsconfig ? ` --tsconfig ${shellQuote(tsconfig)}` : "";
  const bin = findBin(projectDir, "tsx");
  if (bin) return { file: bin, prefix: flags, display: `pnpm exec tsx${flagText}` };
  return { file: "npx", prefix: ["--no-install", "tsx", ...flags], display: `npx tsx${flagText}` };
}

function execCapture(file: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string; error?: string }> {
  return new Promise((done) => {
    execFile(file, [...args], { cwd, env, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : null) : 0;
      done({ code, stdout: String(stdout), stderr: String(stderr), ...(error && code === null ? { error: error.message } : {}) });
    });
  });
}

/** Default validator: `tsx scripts/animation-scene.ts validate` with AURA_DOCUMENT pointing at the candidate file. */
export const projectSceneValidator: EpisodeValidator = async (docPath, projectDir) => {
  const script = join(projectDir, "scripts", "animation-scene.ts");
  if (!existsSync(script)) {
    return { ok: false, errors: [`${script} not found: projectDir must be an animation-studio project (create-aura3d --template animation-studio)`], warnings: [], command: "scene validate" };
  }
  const tsx = tsxCommand(projectDir);
  const command = `AURA_DOCUMENT=${docPath} ${tsx.display} scripts/animation-scene.ts validate`;
  const result = await execCapture(tsx.file, [...tsx.prefix, "scripts/animation-scene.ts", "validate"], projectDir, { ...process.env, AURA_DOCUMENT: docPath, NO_COLOR: "1" }, 120_000);
  if (result.error) return { ok: false, errors: [`validator failed to run: ${result.error}`], warnings: [], command };
  return parseValidateOutput(result.stdout, result.stderr, command);
};

export interface EpisodePatchInput {
  readonly projectDir: string;
  readonly ops: readonly unknown[];
  readonly dryRun?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly validate?: EpisodeValidator;
}

export interface EpisodePatchResult {
  readonly ok: boolean;
  readonly applied: boolean;
  readonly dryRun: boolean;
  readonly docPath: string;
  readonly historyPath: string;
  readonly fingerprintBefore: string;
  readonly fingerprintAfter?: string;
  readonly changed: readonly string[];
  readonly changedTruncated: boolean;
  readonly opsSummary: readonly string[];
  readonly validation?: EpisodeValidation;
  readonly historyDepth: number;
  readonly error?: string;
}

const MAX_CHANGED = 40;

export async function runEpisodePatch(input: EpisodePatchInput): Promise<EpisodePatchResult> {
  const paths = episodePaths(input.projectDir, input.env);
  const dryRun = input.dryRun === true;
  const current = loadEpisodeDocument(paths);
  const base = {
    dryRun,
    docPath: paths.docPath,
    historyPath: paths.historyPath,
    fingerprintBefore: documentFingerprint(current)
  };
  const opsSummary = (Array.isArray(input.ops) ? input.ops : []).map((raw) => {
    const op = obj(raw as Json);
    return `${text(op.op) ?? "?"} ${text(op.from) ? `${text(op.from)} -> ` : ""}${text(op.path) ?? "?"}`;
  });
  const fail = (error: string, extra: Partial<EpisodePatchResult> = {}): EpisodePatchResult => ({
    ok: false, applied: false, ...base, changed: [], changedTruncated: false, opsSummary, historyDepth: loadEpisodeHistory(paths).length, error, ...extra
  });
  if (!Array.isArray(input.ops) || input.ops.length === 0) return fail("ops must be a non-empty array of RFC 6902 operations");

  let next: Json;
  try {
    next = applyJsonPatch(current, input.ops);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  const changedAll = diffPointers(current, next, [], [], MAX_CHANGED + 1);
  const changed = changedAll.slice(0, MAX_CHANGED);
  const changedTruncated = changedAll.length > MAX_CHANGED;
  if (!isObject(next)) return fail("the patched document must stay a JSON object", { changed, changedTruncated });
  if (changedAll.length === 0) {
    return { ok: true, applied: false, ...base, fingerprintAfter: base.fingerprintBefore, changed, changedTruncated, opsSummary, historyDepth: loadEpisodeHistory(paths).length };
  }

  // Validate a temporary sibling copy so relative paths inside the document resolve exactly as they will after the write.
  const candidate = join(dirname(paths.docPath), `.episode-patch-${process.pid}-${randomBytes(4).toString("hex")}.document.json`);
  let validation: EpisodeValidation;
  try {
    writeFileSync(candidate, `${JSON.stringify(next, null, 2)}\n`);
    validation = await (input.validate ?? projectSceneValidator)(candidate, input.projectDir);
  } finally {
    rmSync(candidate, { force: true });
  }
  const fingerprintAfter = documentFingerprint(next);
  if (!validation.ok) {
    return fail(`REJECTED: the patch would break the scene (${validation.errors.length} validation error${validation.errors.length === 1 ? "" : "s"})`, { fingerprintAfter, changed, changedTruncated, validation });
  }
  if (!dryRun) saveEpisodeDocument(paths, next, current);
  return {
    ok: true,
    applied: !dryRun,
    ...base,
    fingerprintAfter,
    changed,
    changedTruncated,
    opsSummary,
    validation,
    historyDepth: loadEpisodeHistory(paths).length
  };
}

// ---------------------------------------------------------------------------
// episode_frame — one plate or editorial frame
// ---------------------------------------------------------------------------

export type EpisodeFrameLayer = "plate" | "editorial";

export interface EpisodeFramePlan {
  readonly layer: EpisodeFrameLayer;
  readonly t: number;
  readonly aspect: EpisodeAspect;
  readonly docPath: string;
  readonly pngPath: string;
  /** Shell command to run from projectDir. */
  readonly command: string;
  /** Equivalent direct invocation used when executing. */
  readonly file: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  /** Editorial layer only: the still helper written into the project. */
  readonly helperPath?: string;
}

/** Relative path of the editorial still helper inside the project (generated; lives under dist/). */
export const EDITORIAL_STILL_HELPER = join("dist", "scene", ".mcp", "episode-still.ts");

/**
 * Renders one Remotion editorial still with the same props `compose-editorial.ts` builds (plate served over an
 * ephemeral loopback server, cutaways mapped), bundled once via readcheck-probe's `ensureEditorialBundle`.
 * Written into the project because the MCP server cannot import the template's TypeScript.
 */
export const EDITORIAL_STILL_SOURCE = [
  "// Generated by @aura3d/mcp episode_frame. Renders one editorial still (Remotion renderStill). Safe to delete.",
  'import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";',
  'import { createServer } from "node:http";',
  'import type { AddressInfo } from "node:net";',
  'import { createRequire } from "node:module";',
  'import { basename, dirname, isAbsolute, resolve } from "node:path";',
  'import { pathToFileURL } from "node:url";',
  'import { DEFAULT_DOC_PATH, EDITORIAL_DIR, buildCompositionProps, findPlateManifestPath, resolveCompositionForRatio } from "../../../scripts/compose-editorial.js";',
  'import { ensureEditorialBundle } from "../../../editorial/scripts/readcheck-probe.js";',
  "",
  "const argv = process.argv.slice(2);",
  "const opt = (name: string): string | undefined => { const i = argv.indexOf(\"--\" + name); return i >= 0 ? argv[i + 1] : undefined; };",
  "const t = Number(opt(\"t\"));",
  "const aspect = opt(\"aspect\") === \"9:16\" ? \"9:16\" : \"16:9\";",
  "const out = resolve(opt(\"out\") ?? \"dist/episodes/frames/editorial.png\");",
  "if (!Number.isFinite(t) || t < 0) { console.error(\"--t <seconds> is required\"); process.exit(2); }",
  "const docPath = process.env.AURA_DOCUMENT ? resolve(process.env.AURA_DOCUMENT) : DEFAULT_DOC_PATH;",
  "const doc = JSON.parse(readFileSync(docPath, \"utf8\"));",
  "const composition = resolveCompositionForRatio(aspect, undefined, doc, false);",
  "const manifestPath = findPlateManifestPath(aspect, { plateSource: doc.editorial?.plateSource });",
  "const plateManifest = manifestPath ? JSON.parse(readFileSync(manifestPath, \"utf8\")) : null;",
  "const plateDir = manifestPath ? dirname(manifestPath) : null;",
  "const routes = new Map<string, string>();",
  "const cutawayUrlMap: Record<string, string> = {};",
  "const server = createServer((req, res) => {",
  "  const path = decodeURIComponent(new URL(req.url ?? \"/\", \"http://127.0.0.1\").pathname);",
  "  let file = routes.get(path);",
  "  if (!file && plateDir && path.startsWith(\"/plate/\")) { const target = resolve(plateDir, path.slice(7)); if (target.startsWith(plateDir + \"/\")) file = target; }",
  "  if (!file || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }",
  "  const size = statSync(file).size;",
  "  const range = /bytes=(\\d*)-(\\d*)/.exec(req.headers.range ?? \"\");",
  "  if (range) {",
  "    const start = range[1] ? Number(range[1]) : 0;",
  "    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;",
  "    res.writeHead(206, { \"Content-Range\": \"bytes \" + start + \"-\" + end + \"/\" + size, \"Accept-Ranges\": \"bytes\", \"Content-Length\": end - start + 1, \"Access-Control-Allow-Origin\": \"*\" });",
  "    createReadStream(file, { start, end }).pipe(res);",
  "    return;",
  "  }",
  "  res.writeHead(200, { \"Content-Length\": size, \"Accept-Ranges\": \"bytes\", \"Access-Control-Allow-Origin\": \"*\" });",
  "  createReadStream(file).pipe(res);",
  "});",
  "await new Promise<void>((done) => server.listen(0, \"127.0.0.1\", () => done()));",
  "const base = \"http://127.0.0.1:\" + (server.address() as AddressInfo).port;",
  "(doc.editorial?.cutaways ?? []).forEach((card: { imagePath: string }, i: number) => {",
  "  const local = isAbsolute(card.imagePath) ? card.imagePath : resolve(dirname(docPath), card.imagePath);",
  "  const file = existsSync(local) ? local : resolve(EDITORIAL_DIR, \"..\", card.imagePath);",
  "  if (!existsSync(file)) return;",
  "  const route = \"/cutaways/\" + i + \"/\" + basename(file);",
  "  routes.set(route, file);",
  "  cutawayUrlMap[card.imagePath] = base + encodeURI(route);",
  "});",
  "try {",
  "  const inputProps = buildCompositionProps({ ratio: aspect, composition, doc, plateManifest, plateBaseUrl: plateDir ? base + \"/plate\" : undefined, cutawayUrlMap }) as unknown as Record<string, unknown>;",
  "  const req = createRequire(resolve(EDITORIAL_DIR, \"package.json\"));",
  "  const bundler = await import(pathToFileURL(req.resolve(\"@remotion/bundler\")).href);",
  "  const renderer = await import(pathToFileURL(req.resolve(\"@remotion/renderer\")).href);",
  "  const serveUrl = await ensureEditorialBundle(bundler);",
  "  const selected = await renderer.selectComposition({ serveUrl, id: composition, inputProps });",
  "  const frame = Math.min(selected.durationInFrames - 1, Math.max(0, Math.round(t * selected.fps)));",
  "  mkdirSync(dirname(out), { recursive: true });",
  "  await renderer.renderStill({ serveUrl, composition: selected, frame, inputProps, output: out, imageFormat: \"png\", overwrite: true });",
  "  console.log(JSON.stringify({ ok: true, png: out, composition, frame, plateManifest: manifestPath }));",
  "} finally {",
  "  server.close();",
  "}",
  ""
].join("\n");

function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:=@%+-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

export function planEpisodeFrame(projectDir: string, t: number, aspect: EpisodeAspect, layer: EpisodeFrameLayer, env: NodeJS.ProcessEnv = process.env): EpisodeFramePlan {
  const paths = episodePaths(projectDir, env);
  const tag = `t${t.toFixed(3).replace(".", "_")}-${aspect === "9:16" ? "9x16" : "16x9"}`;
  const tsx = tsxCommand(projectDir);
  const docEnv = { AURA_DOCUMENT: paths.docPath };
  const relDoc = shellQuote(paths.docPath);
  if (layer === "plate") {
    const outDir = join("dist", "episodes", "frames", `plate-${tag}`);
    const range = `${t}-${t}`;
    const args = [...tsx.prefix, "scripts/animation-scene.ts", "render", "--range", range, "--aspect", aspect, "--out-dir", outDir];
    return {
      layer, t, aspect, docPath: paths.docPath,
      pngPath: resolve(projectDir, outDir, "frames", "first.png"),
      command: `AURA_DOCUMENT=${relDoc} ${monorepoTsconfig(projectDir) ? `${tsx.display} scripts/animation-scene.ts` : "pnpm scene"} render --range ${range} --aspect ${aspect} --out-dir ${outDir}`,
      file: tsx.file, args, env: docEnv
    };
  }
  const png = join("dist", "episodes", "frames", `editorial-${tag}.png`);
  const args = [...tsx.prefix, EDITORIAL_STILL_HELPER, "--t", String(t), "--aspect", aspect, "--out", png];
  return {
    layer, t, aspect, docPath: paths.docPath,
    pngPath: resolve(projectDir, png),
    command: `AURA_DOCUMENT=${relDoc} ${tsx.display} ${EDITORIAL_STILL_HELPER} --t ${t} --aspect ${aspect} --out ${png}`,
    file: tsx.file, args, env: docEnv,
    helperPath: resolve(projectDir, EDITORIAL_STILL_HELPER)
  };
}

export function writeEditorialStillHelper(projectDir: string): string {
  const path = resolve(projectDir, EDITORIAL_STILL_HELPER);
  mkdirSync(dirname(path), { recursive: true });
  if (!existsSync(path) || readFileSync(path, "utf8") !== EDITORIAL_STILL_SOURCE) writeFileSync(path, EDITORIAL_STILL_SOURCE);
  return path;
}

export interface EpisodeFrameResult {
  readonly ok: boolean;
  readonly executed: boolean;
  readonly renderHost?: string;
  readonly plan: EpisodeFramePlan;
  readonly png?: string;
  readonly note?: string;
  readonly exitCode?: number | null;
  readonly stdoutTail?: string;
  readonly stderrTail?: string;
}

export async function runEpisodeFrame(projectDir: string, t: number, aspect: EpisodeAspect, layer: EpisodeFrameLayer, env: NodeJS.ProcessEnv = process.env): Promise<EpisodeFrameResult> {
  const plan = planEpisodeFrame(projectDir, t, aspect, layer, env);
  if (layer === "editorial") writeEditorialStillHelper(projectDir);
  const renderHost = env.AURA3D_RENDER_HOST?.trim();
  if (!renderHost) {
    return {
      ok: true,
      executed: false,
      plan,
      note: `AURA3D_RENDER_HOST is not set, so nothing was rendered. Run the command from ${projectDir} on a real-GPU render host (or set AURA3D_RENDER_HOST on the machine running this MCP server to render in place); the PNG lands at pngPath.`
    };
  }
  const result = await execCapture(plan.file, plan.args, projectDir, { ...env, ...plan.env, AURA3D_RENDER_HOST: renderHost, NO_COLOR: "1" }, 600_000);
  const png = existsSync(plan.pngPath) ? plan.pngPath : undefined;
  return {
    ok: result.code === 0 && png !== undefined,
    executed: true,
    renderHost,
    plan,
    ...(png ? { png } : {}),
    exitCode: result.code,
    stdoutTail: result.stdout.slice(-1200),
    stderrTail: (result.error ? `${result.error}\n` : "") + result.stderr.slice(-1200),
    ...(result.code === 0 && !png ? { note: `render finished but ${relative(projectDir, plan.pngPath)} was not written` } : {})
  };
}

// ---------------------------------------------------------------------------
// MCP tool definitions (registered in tools.ts TOOLS)
// ---------------------------------------------------------------------------

const episodeProjectDirProp = {
  type: "string",
  description: "animation-studio project directory (the document is <projectDir>/dist/scene/working.document.json, or AURA_DOCUMENT). Defaults to AURA3D_PROJECT_DIR or the server working directory."
};
const aspectProp = { type: "string", enum: ["16:9", "9:16"], description: "Aspect ratio." };

function episodeProjectDir(args: Record<string, unknown>, ctx: ToolContext): string {
  const raw = typeof args.projectDir === "string" && args.projectDir.trim() ? args.projectDir.trim() : undefined;
  return resolve(raw ?? process.env.AURA3D_PROJECT_DIR ?? ctx.defaultProjectDir);
}

function finiteArg(args: Record<string, unknown>, key: string): number | undefined | "invalid" {
  const v = args[key];
  if (v === undefined) return undefined;
  return typeof v === "number" && Number.isFinite(v) ? v : "invalid";
}

function aspectArg(args: Record<string, unknown>): EpisodeAspect | undefined | "invalid" {
  const v = args.aspect;
  if (v === undefined) return undefined;
  return v === "16:9" || v === "9:16" ? v : "invalid";
}

const errorResult = (message: string): ToolResult => ({ text: message, isError: true });

function guarded(fn: () => Promise<ToolResult> | ToolResult): Promise<ToolResult> {
  return Promise.resolve()
    .then(fn)
    .catch((error: unknown) => errorResult(error instanceof Error ? error.message : String(error)));
}

export const episodeLookTool: ToolDef = {
  name: "episode_look",
  description: "Compact summary of the animation-studio working EpisodeDocument: one line per shot, overlay, cutaway, 3D explainer beat, sound event and dialogue line (each prefixed with the JSON Pointer to patch), plus the document fingerprint. With `at`, only what is active at that time.",
  inputSchema: {
    type: "object",
    properties: {
      projectDir: episodeProjectDirProp,
      at: { type: "number", description: "Episode time in seconds; list only entries active at this time (sound events within 0.5 s)." },
      aspect: { ...aspectProp, description: "Show 9:16 portrait boxes and portrait-camera coverage (16:9 default)." }
    }
  },
  call(args, ctx) {
    return guarded(() => {
      const at = finiteArg(args, "at");
      const aspect = aspectArg(args);
      if (at === "invalid") return errorResult("at must be a finite number of seconds.");
      if (aspect === "invalid") return errorResult('aspect must be "16:9" or "9:16".');
      const paths = episodePaths(episodeProjectDir(args, ctx));
      const doc = loadEpisodeDocument(paths);
      return { text: clip(`${paths.docPath}\n${summarizeEpisode(doc, { ...(at !== undefined ? { at } : {}), ...(aspect ? { aspect } : {}) })}`) };
    });
  }
};

export const episodeInspectTool: ToolDef = {
  name: "episode_inspect",
  description: "JSON value at a JSON Pointer (RFC 6901) in the working EpisodeDocument, e.g. \"/editorial/overlays/3\", with the field schema and allowed values (overlay kinds and their data types, transitions, caption presets, SFX ids, 3D beat kinds, style packs).",
  inputSchema: {
    type: "object",
    properties: {
      projectDir: episodeProjectDirProp,
      path: { type: "string", description: "JSON Pointer; \"\" is the whole document." }
    },
    required: ["path"]
  },
  call(args, ctx) {
    return guarded(() => {
      if (typeof args.path !== "string") return errorResult('path must be a JSON Pointer string such as "/editorial/overlays/0" ("" for the root).');
      const pointer = args.path;
      const paths = episodePaths(episodeProjectDir(args, ctx));
      const doc = loadEpisodeDocument(paths);
      const value = getAtPointer(doc, pointer);
      const hints = hintsForPointer(doc, pointer);
      const body: Record<string, unknown> = {
        path: pointer,
        exists: value !== undefined,
        fingerprint: documentFingerprint(doc),
        ...(Array.isArray(value) ? { length: value.length } : {}),
        value: value ?? null,
        ...(hints.schema ? { schema: hints.schema } : {}),
        ...(hints.allowed ? { allowed: hints.allowed } : {})
      };
      return { text: clip(JSON.stringify(body, null, 1)), isError: value === undefined };
    });
  }
};

export const episodePatchTool: ToolDef = {
  name: "episode_patch",
  description: "Apply RFC 6902 JSON Patch ops (add, remove, replace, move, copy, test) to the working EpisodeDocument atomically, validate the result with the project's `scene validate`, and on PASS write it and push the previous version onto the 50-step undo history (`pnpm scene undo` reverts). Rejected patches change nothing. dryRun validates without writing.",
  inputSchema: {
    type: "object",
    properties: {
      projectDir: episodeProjectDirProp,
      ops: {
        type: "array",
        description: "RFC 6902 operations, e.g. [{\"op\":\"replace\",\"path\":\"/editorial/overlays/0/headline\",\"value\":\"New\"}].",
        items: {
          type: "object",
          properties: {
            op: { type: "string", enum: ["add", "remove", "replace", "move", "copy", "test"] },
            path: { type: "string" },
            from: { type: "string" },
            value: {}
          },
          required: ["op", "path"]
        }
      },
      dryRun: { type: "boolean", description: "Validate and report the diff without writing the document or history." }
    },
    required: ["ops"]
  },
  call(args, ctx) {
    return guarded(async () => {
      if (!Array.isArray(args.ops)) return errorResult("ops must be an array of RFC 6902 operations.");
      const result = await runEpisodePatch({ projectDir: episodeProjectDir(args, ctx), ops: args.ops, dryRun: args.dryRun === true });
      return { text: clip(JSON.stringify(result, null, 1)), isError: !result.ok };
    });
  }
};

export const episodeFrameTool: ToolDef = {
  name: "episode_frame",
  description: "One preview frame of the episode: layer \"plate\" renders the Aura3D plate via `scene render --range t-t`, layer \"editorial\" renders the Remotion editorial still (renderStill with the compose props). Executes only when AURA3D_RENDER_HOST is set (this machine is the real-GPU render host) and returns the PNG path; otherwise returns the exact command to run.",
  inputSchema: {
    type: "object",
    properties: {
      projectDir: episodeProjectDirProp,
      t: { type: "number", description: "Episode time in seconds." },
      aspect: aspectProp,
      layer: { type: "string", enum: ["plate", "editorial"], description: "plate = 3D render, editorial = Remotion 2D composite." }
    },
    required: ["t", "aspect", "layer"]
  },
  call(args, ctx) {
    return guarded(async () => {
      const t = finiteArg(args, "t");
      const aspect = aspectArg(args);
      if (t === undefined || t === "invalid" || t < 0) return errorResult("t must be a non-negative number of seconds.");
      if (aspect === undefined || aspect === "invalid") return errorResult('aspect must be "16:9" or "9:16".');
      if (args.layer !== "plate" && args.layer !== "editorial") return errorResult('layer must be "plate" or "editorial".');
      const projectDir = episodeProjectDir(args, ctx);
      const doc = loadEpisodeDocument(episodePaths(projectDir));
      const duration = num(doc.duration);
      if (duration !== undefined && t > duration) return errorResult(`t=${t} is past the episode duration (${duration} s).`);
      const result = await runEpisodeFrame(projectDir, t, aspect, args.layer);
      return { text: clip(JSON.stringify(result, null, 1)), isError: !result.ok };
    });
  }
};

export const EPISODE_TOOLS: readonly ToolDef[] = [episodeLookTool, episodeInspectTool, episodePatchTool, episodeFrameTool];
