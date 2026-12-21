/**
 * export-otio.ts — OpenTimelineIO JSON export for Resolve / Premiere / Avid handoff (ExplainerMotion P3-WP-10).
 *
 * Usage (dispatched by `animation-scene export --otio …`, or run directly):
 *   tsx scripts/export-otio.ts --otio [--out <file.otio>] [--aspect 16:9|9:16] [--json]
 *
 * Reads the working document, the aspect's `plate-manifest.json`, `dist/episodes/editorial/editorial-summary.json`,
 * `dist/episodes/audio/beat-sheet.json` and (when present) `dist/episodes/review/review.json` +
 * `dist/episodes/proof/proof.json`, then writes one `.otio` file (default `dist/episodes/export/<episodeId>.otio`):
 *
 *   Timeline.1 → Stack.1 → Track.1 (bottom to top)
 *     Video "Plate"            — the Aura3D plate render
 *     Video "Editorial"        — the Remotion editorial composite
 *     Audio "Narration[ n]"    — one clip per beat-sheet line (overlapping lines spill onto extra lanes)
 *     Audio "Music bed"        — the score bed
 *     Audio "Foley[ n]"        — one clip per sound event (`dist/episodes/audio/foley/<sfx>-<seed>.wav`)
 *   Stack markers: chapters (GREEN), proof beat (ORANGE), review markers (RED blocking / YELLOW otherwise).
 *
 * Every time is a RationalTime.1 at the episode fps, quantised to whole frames; gaps (Gap.1) are computed in frames
 * so every track sums exactly to the episode duration. Media references are paths relative to the .otio file.
 * No OpenTimelineIO Python dependency: the schema is written directly.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { EpisodeDocument, FoleySfxId, SoundEvent } from "../src/episode-document.js";
import { SFX_DURATION_SEC, isFoleySfxId } from "../src/audio/foley-synth.js";
import { hashSeed } from "../src/audio/prng.js";
import type { Aura3DPlateManifest } from "../editorial/src/types.js";
import type { BroadcastBeatSheet } from "./audio-prism.js";
import type { EditorialSummaryReport } from "./compose-editorial.js";
import { argFlag, argOpt, loadWorkingDoc, TEMPLATE_DIR } from "./lib/doc-store.js";

// ---------------------------------------------------------------------------
// OTIO schema types (the subset this exporter writes)
// ---------------------------------------------------------------------------

export interface OtioRationalTime { readonly OTIO_SCHEMA: "RationalTime.1"; readonly rate: number; readonly value: number }
export interface OtioTimeRange { readonly OTIO_SCHEMA: "TimeRange.1"; readonly start_time: OtioRationalTime; readonly duration: OtioRationalTime }
export type OtioMarkerColor = "RED" | "ORANGE" | "YELLOW" | "GREEN" | "CYAN" | "BLUE" | "PURPLE" | "MAGENTA" | "WHITE" | "BLACK" | "PINK";
export interface OtioMarker {
  readonly OTIO_SCHEMA: "Marker.2";
  readonly name: string;
  readonly color: OtioMarkerColor;
  readonly marked_range: OtioTimeRange;
  readonly comment: string;
  readonly metadata: Record<string, unknown>;
}
export interface OtioExternalReference {
  readonly OTIO_SCHEMA: "ExternalReference.1";
  readonly name: string;
  readonly target_url: string;
  readonly available_range: OtioTimeRange | null;
  readonly available_image_bounds: null;
  readonly metadata: Record<string, unknown>;
}
export interface OtioClip {
  readonly OTIO_SCHEMA: "Clip.2";
  readonly name: string;
  readonly source_range: OtioTimeRange;
  readonly media_references: { readonly DEFAULT_MEDIA: OtioExternalReference };
  readonly active_media_reference_key: "DEFAULT_MEDIA";
  readonly effects: readonly never[];
  readonly markers: readonly OtioMarker[];
  readonly enabled: true;
  readonly metadata: Record<string, unknown>;
}
export interface OtioGap {
  readonly OTIO_SCHEMA: "Gap.1";
  readonly name: string;
  readonly source_range: OtioTimeRange;
  readonly effects: readonly never[];
  readonly markers: readonly never[];
  readonly enabled: true;
  readonly metadata: Record<string, unknown>;
}
export type OtioTrackKind = "Video" | "Audio";
export interface OtioTrack {
  readonly OTIO_SCHEMA: "Track.1";
  readonly name: string;
  readonly kind: OtioTrackKind;
  readonly source_range: null;
  readonly children: readonly (OtioClip | OtioGap)[];
  readonly effects: readonly never[];
  readonly markers: readonly OtioMarker[];
  readonly enabled: true;
  readonly metadata: Record<string, unknown>;
}
export interface OtioStack {
  readonly OTIO_SCHEMA: "Stack.1";
  readonly name: string;
  readonly source_range: null;
  readonly children: readonly OtioTrack[];
  readonly effects: readonly never[];
  readonly markers: readonly OtioMarker[];
  readonly enabled: true;
  readonly metadata: Record<string, unknown>;
}
export interface OtioTimeline {
  readonly OTIO_SCHEMA: "Timeline.1";
  readonly name: string;
  readonly global_start_time: OtioRationalTime;
  readonly tracks: OtioStack;
  readonly metadata: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export type OtioAspect = "16:9" | "9:16";

/** Review marker shape (P3-WP-3 `ReviewMarker`); older review.json objections are mapped onto it. */
export interface OtioReviewMarker {
  readonly id: string;
  readonly t: number;
  readonly axis: string;
  readonly blocking: boolean;
  readonly note: string;
}

export interface OtioProofRange {
  readonly range: readonly [number, number];
  readonly mp4?: string;
}

export interface OtioExportInputs {
  readonly doc: EpisodeDocument;
  readonly aspect: OtioAspect;
  /** Absolute path of the .otio file (media references are made relative to its directory). */
  readonly outPath: string;
  readonly plateManifest?: Aura3DPlateManifest | null;
  /** Absolute path of the plate manifest (its videoMp4 is relative to this directory). */
  readonly plateManifestPath?: string | null;
  readonly editorialSummary?: EditorialSummaryReport | null;
  readonly beatSheet?: BroadcastBeatSheet | null;
  readonly reviewMarkers?: readonly OtioReviewMarker[];
  readonly proof?: OtioProofRange | null;
  /** Directory holding `<sfx>-<seed>.wav` (default `<template>/dist/episodes/audio/foley`). */
  readonly foleyDir?: string;
  /** Base for relative audio paths in the beat sheet (default the template root). */
  readonly baseDir?: string;
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

export function episodeFps(doc: EpisodeDocument, plate?: Aura3DPlateManifest | null): number {
  const fps = doc.editorial?.fps ?? plate?.fps;
  return typeof fps === "number" && Number.isFinite(fps) && fps > 0 ? fps : 30;
}

export function toFrames(sec: number, fps: number): number {
  return Math.max(0, Math.round(sec * fps));
}

export function rt(frames: number, rate: number): OtioRationalTime {
  return { OTIO_SCHEMA: "RationalTime.1", rate, value: frames };
}

export function tr(startFrames: number, durationFrames: number, rate: number): OtioTimeRange {
  return { OTIO_SCHEMA: "TimeRange.1", start_time: rt(startFrames, rate), duration: rt(durationFrames, rate) };
}

function gap(frames: number, rate: number): OtioGap {
  return { OTIO_SCHEMA: "Gap.1", name: "", source_range: tr(0, frames, rate), effects: [], markers: [], enabled: true, metadata: {} };
}

function clip(name: string, targetUrl: string, sourceStart: number, frames: number, rate: number, availableFrames: number | null, metadata: Record<string, unknown> = {}): OtioClip {
  return {
    OTIO_SCHEMA: "Clip.2",
    name,
    source_range: tr(sourceStart, frames, rate),
    media_references: {
      DEFAULT_MEDIA: {
        OTIO_SCHEMA: "ExternalReference.1",
        name,
        target_url: targetUrl,
        available_range: availableFrames === null ? null : tr(0, availableFrames, rate),
        available_image_bounds: null,
        metadata: {}
      }
    },
    active_media_reference_key: "DEFAULT_MEDIA",
    effects: [],
    markers: [],
    enabled: true,
    metadata
  };
}

/** A clip placed on the record timeline (frames). */
export interface PlacedClip {
  readonly name: string;
  readonly path: string;
  readonly start: number;
  readonly frames: number;
  readonly sourceStart?: number;
  readonly availableFrames?: number | null;
  readonly metadata?: Record<string, unknown>;
}

/** Greedy lane assignment: each lane holds non-overlapping clips in start order. */
export function assignLanes(items: readonly PlacedClip[]): PlacedClip[][] {
  const lanes: { end: number; items: PlacedClip[] }[] = [];
  for (const item of [...items].sort((a, b) => a.start - b.start || a.name.localeCompare(b.name))) {
    const lane = lanes.find((l) => l.end <= item.start);
    if (lane) {
      lane.items.push(item);
      lane.end = item.start + item.frames;
    } else {
      lanes.push({ end: item.start + item.frames, items: [item] });
    }
  }
  return lanes.map((l) => l.items);
}

/** Sequential track: gaps fill the space between clips and pad to `totalFrames`; clips are clamped to the timeline. */
export function buildTrack(name: string, kind: OtioTrackKind, items: readonly PlacedClip[], totalFrames: number, rate: number, metadata: Record<string, unknown> = {}): OtioTrack {
  const children: (OtioClip | OtioGap)[] = [];
  let cursor = 0;
  for (const item of [...items].sort((a, b) => a.start - b.start)) {
    const start = Math.max(item.start, cursor);
    const end = Math.min(item.start + item.frames, totalFrames);
    if (end <= start) continue;
    if (start > cursor) children.push(gap(start - cursor, rate));
    const trimmedHead = start - item.start;
    children.push(clip(item.name, item.path, (item.sourceStart ?? 0) + trimmedHead, end - start, rate, item.availableFrames ?? null, item.metadata));
    cursor = end;
  }
  if (cursor < totalFrames) children.push(gap(totalFrames - cursor, rate));
  return { OTIO_SCHEMA: "Track.1", name, kind, source_range: null, children, effects: [], markers: [], enabled: true, metadata };
}

function laneTracks(baseName: string, kind: OtioTrackKind, items: readonly PlacedClip[], totalFrames: number, rate: number): OtioTrack[] {
  const lanes = assignLanes(items);
  if (lanes.length === 0) return [buildTrack(baseName, kind, [], totalFrames, rate)];
  return lanes.map((lane, i) => buildTrack(i === 0 ? baseName : `${baseName} ${i + 1}`, kind, lane, totalFrames, rate));
}

function marker(name: string, color: OtioMarkerColor, startFrames: number, durationFrames: number, rate: number, comment: string, metadata: Record<string, unknown>): OtioMarker {
  return { OTIO_SCHEMA: "Marker.2", name, color, marked_range: tr(startFrames, durationFrames, rate), comment, metadata };
}

/** POSIX relative path from the .otio directory (OTIO target_url accepts relative paths). */
export function relativeUrl(fromDir: string, target: string): string {
  return relative(fromDir, target).split(sep).join("/");
}

export function foleySeed(ev: SoundEvent): number {
  return Number.isFinite(ev.seed) ? (ev.seed as number) >>> 0 : hashSeed(ev.id);
}

export function buildOtioTimeline(inputs: OtioExportInputs): OtioTimeline {
  const { doc, aspect } = inputs;
  const rate = episodeFps(doc, inputs.plateManifest);
  const total = Math.max(1, toFrames(doc.duration, rate));
  const outDir = dirname(inputs.outPath);
  const baseDir = inputs.baseDir ?? TEMPLATE_DIR;
  const abs = (p: string, base: string): string => (isAbsolute(p) ? p : resolve(base, p));
  const url = (p: string, base: string): string => relativeUrl(outDir, abs(p, base));
  const tracks: OtioTrack[] = [];

  // Video: plate.
  const plate = inputs.plateManifest;
  const plateItems: PlacedClip[] = [];
  if (plate?.videoMp4) {
    const plateBase = inputs.plateManifestPath ? dirname(inputs.plateManifestPath) : baseDir;
    const frames = toFrames(plate.durationSec, rate);
    plateItems.push({
      name: `plate-${aspect === "9:16" ? "9x16" : "16x9"}`,
      path: url(plate.videoMp4, plateBase),
      start: 0,
      frames,
      availableFrames: frames,
      metadata: { aura3d: { backend: plate.backend, realGpuVerified: plate.realGpuVerified, width: plate.width, height: plate.height } }
    });
  }
  tracks.push(buildTrack("Plate", "Video", plateItems, total, rate, { aura3d: { layer: "plate", aspect } }));

  // Video: editorial render for the aspect.
  const render = inputs.editorialSummary?.renders.find((r) => r.ratio === aspect && !inputs.editorialSummary?.dryRun);
  const editorialItems: PlacedClip[] = [];
  if (render) {
    const frames = toFrames(render.ffprobe?.durationSec ?? doc.duration, rate);
    editorialItems.push({ name: `${render.composition}-${render.ratioTag}`, path: url(render.outputPath, baseDir), start: 0, frames, availableFrames: frames, metadata: { aura3d: { composition: render.composition } } });
  }
  tracks.push(buildTrack("Editorial", "Video", editorialItems, total, rate, { aura3d: { layer: "editorial", aspect } }));

  // Audio: narration, one clip per beat-sheet line.
  const narration: PlacedClip[] = (inputs.beatSheet?.lines ?? []).map((line) => {
    const frames = Math.max(1, toFrames(line.durationSec > 0 ? line.durationSec : line.endSec - line.startSec, rate));
    return {
      name: line.lineId,
      path: url(line.audioFile, baseDir),
      start: toFrames(line.startSec, rate),
      frames,
      availableFrames: frames,
      metadata: { aura3d: { speakerId: line.speakerId, text: line.text, voiceId: line.voiceId } }
    };
  });
  tracks.push(...laneTracks("Narration", "Audio", narration, total, rate));

  // Audio: music bed.
  const bed: PlacedClip[] = [];
  if (inputs.beatSheet?.musicBedPath) {
    const available = inputs.beatSheet.musicDurationSec !== undefined ? toFrames(inputs.beatSheet.musicDurationSec, rate) : null;
    bed.push({ name: inputs.beatSheet.musicBedId ?? "music-bed", path: url(inputs.beatSheet.musicBedPath, baseDir), start: 0, frames: available ?? total, availableFrames: available });
  }
  tracks.push(buildTrack("Music bed", "Audio", bed, total, rate));

  // Audio: Foley, one clip per sound event.
  const foleyDir = inputs.foleyDir ?? resolve(TEMPLATE_DIR, "dist", "episodes", "audio", "foley");
  const foley: PlacedClip[] = (doc.soundEvents ?? [])
    .filter((ev) => isFoleySfxId(ev.sfx) && Number.isFinite(ev.t) && ev.t >= 0 && ev.t <= doc.duration)
    .map((ev) => {
      const frames = Math.max(1, toFrames(SFX_DURATION_SEC[ev.sfx as FoleySfxId], rate));
      const seed = foleySeed(ev);
      return {
        name: ev.id,
        path: url(resolve(foleyDir, `${ev.sfx}-${seed}.wav`), baseDir),
        start: toFrames(ev.t, rate),
        frames,
        availableFrames: frames,
        metadata: { aura3d: { sfx: ev.sfx, seed, ...(ev.gain !== undefined ? { gain: ev.gain } : {}), ...(ev.pan !== undefined ? { pan: ev.pan } : {}), ...(ev.punch ? { punch: true } : {}), source: ev.source } }
      };
    });
  tracks.push(...laneTracks("Foley", "Audio", foley, total, rate));

  // Stack markers.
  const markers: OtioMarker[] = [];
  for (const shot of doc.shots) {
    if (shot.chapterTitle) {
      markers.push(marker(shot.chapterTitle, "GREEN", toFrames(shot.startTime, rate), 1, rate, `chapter: ${shot.chapterTitle}`, { aura3d: { kind: "chapter", shotId: shot.shotId } }));
    }
  }
  const proofShot = doc.shots.find((s) => (s as { readonly proofBeat?: boolean }).proofBeat === true);
  const proofRange = inputs.proof?.range ?? (proofShot ? ([proofShot.startTime, proofShot.endTime] as const) : undefined);
  if (proofRange) {
    const start = toFrames(proofRange[0], rate);
    markers.push(marker("proof beat", "ORANGE", start, Math.max(1, toFrames(proofRange[1], rate) - start), rate, proofShot ? `proof beat: shot ${proofShot.shotId}` : "proof beat", { aura3d: { kind: "proof", ...(proofShot ? { shotId: proofShot.shotId } : {}), ...(inputs.proof?.mp4 ? { mp4: inputs.proof.mp4 } : {}) } }));
  }
  for (const m of inputs.reviewMarkers ?? []) {
    markers.push(marker(`${m.blocking ? "BLOCKING " : ""}${m.axis}: ${m.note.slice(0, 60)}`, m.blocking ? "RED" : "YELLOW", Math.min(total - 1, toFrames(m.t, rate)), 1, rate, m.note, { aura3d: { kind: "review", id: m.id, axis: m.axis, blocking: m.blocking } }));
  }
  markers.sort((a, b) => a.marked_range.start_time.value - b.marked_range.start_time.value);

  return {
    OTIO_SCHEMA: "Timeline.1",
    name: doc.youtube?.title ?? doc.id,
    global_start_time: rt(0, rate),
    tracks: { OTIO_SCHEMA: "Stack.1", name: "tracks", source_range: null, children: tracks, effects: [], markers, enabled: true, metadata: {} },
    metadata: { aura3d: { schema: "aura3d.otio-export/1.0", episodeId: doc.id, aspect, fps: rate, durationSec: doc.duration } }
  };
}

// ---------------------------------------------------------------------------
// Readers + round-trip summary
// ---------------------------------------------------------------------------

/** Frames covered by one track (clips + gaps). */
export function trackFrames(track: OtioTrack): number {
  return track.children.reduce((sum, child) => sum + child.source_range.duration.value, 0);
}

export interface OtioSummary {
  readonly fps: number;
  readonly durationFrames: number;
  readonly tracks: readonly { readonly name: string; readonly kind: OtioTrackKind; readonly clips: number; readonly gaps: number; readonly frames: number }[];
  readonly markers: number;
}

/** Round-trip parse: counts and durations from serialized OTIO JSON. */
export function summarizeOtio(json: string): OtioSummary {
  const timeline = JSON.parse(json) as OtioTimeline;
  if (timeline.OTIO_SCHEMA !== "Timeline.1" || timeline.tracks?.OTIO_SCHEMA !== "Stack.1") throw new Error("not an OTIO Timeline.1 with a Stack.1");
  const fps = timeline.global_start_time.rate;
  const tracks = timeline.tracks.children.map((t) => ({
    name: t.name,
    kind: t.kind,
    clips: t.children.filter((c) => c.OTIO_SCHEMA === "Clip.2").length,
    gaps: t.children.filter((c) => c.OTIO_SCHEMA === "Gap.1").length,
    frames: trackFrames(t)
  }));
  return { fps, durationFrames: Math.max(0, ...tracks.map((t) => t.frames)), tracks, markers: timeline.tracks.markers.length };
}

function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

/** plate-manifest lookup order used by compose-editorial: per-aspect top-level, per-aspect dir, single manifest. */
export function findPlateManifest(aspect: OtioAspect, doc: EpisodeDocument, templateDir = TEMPLATE_DIR): string | null {
  const tag = aspect === "9:16" ? "9x16" : "16x9";
  const bases: string[] = [];
  const source = doc.editorial?.plateSource;
  if (source) bases.push(isAbsolute(source) ? source : resolve(templateDir, source));
  bases.push(resolve(templateDir, "dist", "episodes", "scene"));
  for (const base of bases) {
    if (base.endsWith(".json")) {
      if (existsSync(base)) return base;
      continue;
    }
    for (const candidate of [resolve(base, `plate-manifest-${tag}.json`), resolve(base, tag, "plate-manifest.json"), resolve(base, "plate-manifest.json")]) {
      if (!existsSync(candidate)) continue;
      const manifest = readJson<Aura3DPlateManifest>(candidate);
      if (!manifest?.aspect || manifest.aspect === aspect) return candidate;
    }
  }
  return null;
}

/** review.json markers (P3-WP-3) or, for older reports, objections mapped to markers (major = blocking). */
export function readReviewMarkers(path: string): OtioReviewMarker[] {
  const report = readJson<{ markers?: readonly Partial<OtioReviewMarker>[]; objections?: readonly { axis?: string; t?: number; severity?: string; note?: string }[] }>(path);
  if (!report) return [];
  if (Array.isArray(report.markers)) {
    return report.markers
      .filter((m) => typeof m.t === "number")
      .map((m, i) => ({ id: m.id ?? `review-${i + 1}`, t: m.t!, axis: m.axis ?? "picture", blocking: m.blocking === true, note: m.note ?? "" }));
  }
  return (report.objections ?? [])
    .filter((o) => typeof o.t === "number")
    .map((o, i) => ({ id: `objection-${i + 1}`, t: o.t!, axis: o.axis ?? "picture", blocking: o.severity === "major", note: o.note ?? "" }));
}

export interface LoadOtioOptions {
  readonly doc: EpisodeDocument;
  readonly aspect?: OtioAspect;
  readonly outPath?: string;
  readonly templateDir?: string;
}

export function loadOtioInputs(options: LoadOtioOptions): OtioExportInputs {
  const templateDir = options.templateDir ?? TEMPLATE_DIR;
  const doc = options.doc;
  const aspect = options.aspect ?? (doc.editorial?.aspectRatios?.[0] === "9:16" ? "9:16" : "16:9");
  const episodes = resolve(templateDir, "dist", "episodes");
  const plateManifestPath = findPlateManifest(aspect, doc, templateDir);
  const beatSheet = readJson<BroadcastBeatSheet>(resolve(episodes, "audio", "beat-sheet.json"));
  const proof = readJson<{ range?: readonly [number, number]; mp4?: string }>(resolve(episodes, "proof", "proof.json"));
  return {
    doc,
    aspect,
    outPath: resolve(options.outPath ?? resolve(episodes, "export", `${doc.id}-${aspect === "9:16" ? "9x16" : "16x9"}.otio`)),
    plateManifestPath,
    plateManifest: plateManifestPath ? readJson<Aura3DPlateManifest>(plateManifestPath) : null,
    editorialSummary: readJson<EditorialSummaryReport>(resolve(episodes, "editorial", "editorial-summary.json")),
    beatSheet,
    reviewMarkers: readReviewMarkers(resolve(episodes, "review", "review.json")),
    proof: proof?.range ? { range: proof.range, ...(proof.mp4 ? { mp4: proof.mp4 } : {}) } : null,
    foleyDir: resolve(episodes, "audio", "foley"),
    baseDir: templateDir
  };
}

export function writeOtio(inputs: OtioExportInputs): { readonly path: string; readonly timeline: OtioTimeline; readonly summary: OtioSummary } {
  const timeline = buildOtioTimeline(inputs);
  const json = `${JSON.stringify(timeline, null, 2)}\n`;
  mkdirSync(dirname(inputs.outPath), { recursive: true });
  writeFileSync(inputs.outPath, json);
  return { path: inputs.outPath, timeline, summary: summarizeOtio(json) };
}

const USAGE = "usage: export --otio [--out <file.otio>] [--aspect 16:9|9:16] [--json]";

/** `export --otio [--out file.otio] [--aspect 16:9|9:16] [--json]` — returns a process exit code. */
export async function runExportVerb(argv: readonly string[]): Promise<number> {
  const json = argFlag(argv, "json");
  if (argFlag(argv, "help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  if (!argFlag(argv, "otio")) {
    console.error(`export: choose a format.\n  ${USAGE}`);
    return 1;
  }
  const aspectRaw = argOpt(argv, "aspect");
  if (aspectRaw !== undefined && aspectRaw !== "16:9" && aspectRaw !== "9:16") {
    console.error(`export: invalid --aspect "${aspectRaw}" (expected 16:9|9:16)`);
    return 1;
  }
  try {
    const doc = loadWorkingDoc();
    const out = argOpt(argv, "out");
    const inputs = loadOtioInputs({ doc, ...(aspectRaw ? { aspect: aspectRaw } : {}), ...(out ? { outPath: resolve(process.cwd(), out) } : {}) });
    const { path, summary } = writeOtio(inputs);
    const missing = [
      inputs.plateManifest ? null : "plate-manifest.json (plate track is a gap; run `scene render`)",
      inputs.editorialSummary?.renders.some((r) => r.ratio === inputs.aspect) && !inputs.editorialSummary.dryRun ? null : "editorial-summary.json render (editorial track is a gap; run `scene compose`)",
      inputs.beatSheet ? null : "beat-sheet.json (no narration or bed; run `broadcast:audio`)"
    ].filter((m): m is string => m !== null);
    if (json) {
      console.log(JSON.stringify({ ok: true, path, aspect: inputs.aspect, summary, missing }, null, 2));
    } else {
      console.log(`export --otio: ${path}`);
      console.log(`  ${summary.fps} fps, ${summary.durationFrames} frames, ${summary.markers} markers`);
      for (const t of summary.tracks) console.log(`  ${t.kind.padEnd(5)} ${t.name.padEnd(12)} ${t.clips} clip(s), ${t.gaps} gap(s)`);
      for (const m of missing) console.log(`  note: missing ${m}`);
    }
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (json) console.log(JSON.stringify({ ok: false, error: message }));
    else console.error(`export: ${message}`);
    return 1;
  }
}

function isDirectMain(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    const argUrl = pathToFileURL(realpathSync(process.argv[1])).href;
    if (metaUrl === argUrl) return true;
    return pathToFileURL(realpathSync(fileURLToPath(metaUrl))).href === argUrl;
  } catch {
    return metaUrl === pathToFileURL(resolve(process.argv[1])).href;
  }
}

if (isDirectMain(import.meta.url)) {
  runExportVerb(process.argv.slice(2)).then((code) => process.exit(code));
}
