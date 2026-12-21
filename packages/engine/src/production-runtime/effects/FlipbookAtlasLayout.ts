// `effects.flipbook({ atlas, frameStagger })` — resolves a flipbook atlas JSON into the particle program's frame
// layout, and the per-sprite start-frame offset.
//
// Three JSON shapes are accepted (all are what `aura3d vfx validate-atlas` checks, or a TexturePacker-style frame
// list):
//   1. Grid:     { columns, rows, frames?, fps?, loop? }                 — the whole texture is the grid.
//   2. Manifest: { manifest: AuraVfxAtlasManifest, sequence: "name" }   — the sequence's pixel `rect` on its page is the
//                grid (`u_atlasRect`), with the sequence's columns/rows/frames/fps/loop; the page `uri` is the texture
//                when the node has no `texture`.
//   3. Frames:   { width, height, frames: [[x, y, w, h], ...] | [{ x, y, w, h }, ...] , fps?, loop? }
//                — one pixel rect per frame (top-left origin, image rows down), up to FLIPBOOK_MAX_FRAME_RECTS. Each
//                frame samples its own rect (`u_frameRects`), so frames may differ in size and position.
// Rects are converted to the particle program's UV convention: v = 0 is the bottom image row (frame 0 of a grid is the
// top-left cell), so a pixel rect (x, y, w, h) on a W x H image is [x / W, 1 - (y + h) / H, w / W, h / H].

import type { AuraVfxAtlasManifest } from "../../agent-api/vfx/atlas";

/** Largest per-frame rect list the particle program binds (`u_frameRects[64]`). */
export const FLIPBOOK_MAX_FRAME_RECTS = 64;

export interface FlipbookAtlasGridJson {
  readonly columns: number;
  readonly rows: number;
  readonly frames?: number;
  readonly fps?: number;
  readonly loop?: boolean;
}

export interface FlipbookAtlasManifestJson {
  readonly manifest: AuraVfxAtlasManifest;
  readonly sequence: string;
}

export type FlipbookAtlasRectJson = readonly [number, number, number, number] | { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

export interface FlipbookAtlasFramesJson {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly FlipbookAtlasRectJson[];
  readonly fps?: number;
  readonly loop?: boolean;
}

/** `effects.flipbook({ atlas })` JSON (see the module header for the three shapes). */
export type AuraFlipbookAtlasJson = FlipbookAtlasGridJson | FlipbookAtlasManifestJson | FlipbookAtlasFramesJson;

export interface ResolvedFlipbookAtlas {
  readonly columns: number;
  readonly rows: number;
  readonly frames: number;
  readonly fps?: number;
  readonly loop?: boolean;
  /** Normalized grid rect `[u, v, w, h]` (bottom-left origin) on the texture; absent = the whole texture. */
  readonly rect?: readonly [number, number, number, number];
  /** Normalized per-frame rects, 4 floats per frame (bottom-left origin). */
  readonly frameRects?: readonly number[];
  /** Page `uri` of a manifest sequence (the texture when the node has none). */
  readonly pageUri?: string;
  /** Stable identity for batch keys. */
  readonly key: string;
}

const positiveInt = (value: unknown, label: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new RangeError(`FLIPBOOK_ATLAS_INVALID: ${label} must be a positive integer, got ${String(value)}.`);
  }
  return value;
};
const finite = (value: unknown, label: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new RangeError(`FLIPBOOK_ATLAS_INVALID: ${label} must be a finite number.`);
  return value;
};
const playback = (json: { readonly fps?: unknown; readonly loop?: unknown }): { fps?: number; loop?: boolean } => ({
  ...(json.fps !== undefined ? { fps: (() => { const fps = finite(json.fps, "fps"); if (fps <= 0) throw new RangeError("FLIPBOOK_ATLAS_INVALID: fps must be > 0."); return fps; })() } : {}),
  ...(typeof json.loop === "boolean" ? { loop: json.loop } : {})
});
const round6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** Resolve and validate an atlas JSON; throws `FLIPBOOK_ATLAS_INVALID` with the offending field. */
export function resolveFlipbookAtlas(atlas: unknown): ResolvedFlipbookAtlas {
  if (typeof atlas !== "object" || atlas === null) throw new TypeError("FLIPBOOK_ATLAS_INVALID: atlas must be a JSON object.");
  const json = atlas as Record<string, unknown>;
  if ("manifest" in json) {
    const manifest = json.manifest as AuraVfxAtlasManifest | undefined;
    const name = json.sequence;
    if (typeof name !== "string" || !manifest || typeof manifest !== "object" || !manifest.sequences) {
      throw new TypeError("FLIPBOOK_ATLAS_INVALID: a manifest atlas needs { manifest, sequence }.");
    }
    const seq = manifest.sequences[name];
    if (!seq) throw new RangeError(`FLIPBOOK_ATLAS_INVALID: sequence "${name}" is not in the manifest.`);
    const page = manifest.pages.find((candidate) => candidate.id === seq.page);
    if (!page) throw new RangeError(`FLIPBOOK_ATLAS_INVALID: sequence "${name}" names unknown page "${seq.page}".`);
    const size = positiveInt(page.size, "page size");
    const [x, y, w, h] = seq.rect.map((v, i) => finite(v, `rect[${i}]`));
    if (x! < 0 || y! < 0 || w! <= 0 || h! <= 0 || x! + w! > size || y! + h! > size) {
      throw new RangeError(`FLIPBOOK_ATLAS_INVALID: sequence "${name}" rect lies outside its ${size}px page.`);
    }
    const columns = positiveInt(seq.columns, "columns");
    const rows = positiveInt(seq.rows, "rows");
    const frames = positiveInt(seq.frames, "frames");
    if (frames > columns * rows) throw new RangeError(`FLIPBOOK_ATLAS_INVALID: frames ${frames} exceed the ${columns}x${rows} grid.`);
    const rect = [round6(x! / size), round6(1 - (y! + h!) / size), round6(w! / size), round6(h! / size)] as const;
    return { columns, rows, frames, ...playback(seq), rect, pageUri: page.uri, key: `m:${page.id}:${name}:${rect.join(",")}:${columns}x${rows}:${frames}` };
  }
  if (Array.isArray(json.frames)) {
    const width = positiveInt(json.width, "width");
    const height = positiveInt(json.height, "height");
    const list = json.frames as readonly unknown[];
    if (list.length < 1 || list.length > FLIPBOOK_MAX_FRAME_RECTS) {
      throw new RangeError(`FLIPBOOK_ATLAS_INVALID: frames must list 1..${FLIPBOOK_MAX_FRAME_RECTS} rects, got ${list.length}.`);
    }
    const rects: number[] = [];
    list.forEach((entry, index) => {
      const r = Array.isArray(entry) ? entry : [(entry as { x?: unknown })?.x, (entry as { y?: unknown })?.y, (entry as { w?: unknown })?.w, (entry as { h?: unknown })?.h];
      const [x, y, w, h] = r.map((v, i) => finite(v, `frames[${index}][${i}]`));
      if (x! < 0 || y! < 0 || w! <= 0 || h! <= 0 || x! + w! > width || y! + h! > height) {
        throw new RangeError(`FLIPBOOK_ATLAS_INVALID: frames[${index}] lies outside the ${width}x${height} image.`);
      }
      rects.push(round6(x! / width), round6(1 - (y! + h!) / height), round6(w! / width), round6(h! / height));
    });
    const frames = list.length;
    return { columns: frames, rows: 1, frames, ...playback(json), frameRects: rects, key: `f:${width}x${height}:${rects.join(",")}` };
  }
  if ("columns" in json || "rows" in json) {
    const columns = positiveInt(json.columns, "columns");
    const rows = positiveInt(json.rows, "rows");
    const frames = json.frames === undefined ? columns * rows : positiveInt(json.frames, "frames");
    if (frames > columns * rows) throw new RangeError(`FLIPBOOK_ATLAS_INVALID: frames ${frames} exceed the ${columns}x${rows} grid.`);
    return { columns, rows, frames, ...playback(json), key: `g:${columns}x${rows}:${frames}` };
  }
  throw new TypeError("FLIPBOOK_ATLAS_INVALID: atlas must be a grid { columns, rows }, a { manifest, sequence } or a { width, height, frames: [...] } rect list.");
}

/**
 * `frameStagger` as a fraction of the sequence: `true` = 1 (start anywhere in the loop), a number is clamped to
 * [0, 1], absent/false = 0 (every sprite starts on frame 0, the old lockstep).
 */
export function flipbookFrameStagger(value: unknown): number {
  if (value === true) return 1;
  if (typeof value === "number" && Number.isFinite(value)) return Math.min(1, Math.max(0, value));
  return 0;
}
