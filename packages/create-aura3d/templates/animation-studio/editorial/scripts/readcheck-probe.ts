/**
 * readcheck-probe.ts — exact 2D overlay text boxes from the real Remotion DOM (ExplainerMotion WP-2).
 *
 * Bundles `editorial/src/index.ts` once (cached under `<template>/dist/.remotion-bundle/<hash>`,
 * cache key = hash of the `editorial/src/**` path + mtime + size list), selects the composition
 * with `inputProps + { readcheckProbe: true }`, renders one cheap still per sampled frame
 * (`imageFormat: "jpeg"`, `scale: 0.5`) and parses the `__AURA_RC__{json}` console lines emitted by
 * `ReadcheckProbe`. Browser page errors are surfaced so the caller can raise `RC_PAGE_ERROR`.
 *
 * Probe boxes are measured relative to the composition root and normalised to composition pixels
 * inside the page, so the render `scale` never changes the reported coordinates.
 *
 * Heavy (launches headless Chrome): run on the remote render lanes, not on a busy workstation.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserLog, HeadlessBrowser } from "@remotion/renderer";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const EDITORIAL_ROOT = resolve(__dirname, "..");
export const EDITORIAL_SRC = resolve(EDITORIAL_ROOT, "src");
export const EDITORIAL_ENTRY = resolve(EDITORIAL_SRC, "index.ts");
export const DEFAULT_BUNDLE_CACHE_DIR = resolve(EDITORIAL_ROOT, "..", "dist", ".remotion-bundle");
export const READCHECK_LOG_PREFIX = "__AURA_RC__";

export const REMOTION_PROBE_INSTALL_HINT =
  "cd editorial && npm install @remotion/bundler@4.0.543 @remotion/renderer@4.0.543";

export interface ProbeBox {
  readonly text: string;
  readonly role: string;
  readonly source: "overlay" | "caption" | "label3d";
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly alpha: number;
  /** Element identity from `ReadcheckProbe` (see `isDomNested` in src/readcheck/core.ts). */
  readonly rcId?: string;
  readonly rcPath?: readonly string[];
  /** Per-line rects (composition px) for the per-line 28 px minimum. */
  readonly lines?: readonly { readonly y0: number; readonly y1: number }[];
}

export interface ProbeOverlayOptions {
  readonly compositionId: string;
  readonly inputProps: Record<string, unknown>;
  /** Explicit composition frames to probe. */
  readonly frames?: readonly number[];
  /** Episode times (s) to probe; converted with the selected composition's fps. */
  readonly times?: readonly number[];
  readonly aspect?: "16:9" | "9:16";
  readonly bundleCacheDir?: string;
  /** Per-still timeout (ms) passed to Remotion. */
  readonly timeoutInMilliseconds?: number;
  readonly onProgress?: (message: string) => void;
}

export interface ProbeFrameResult {
  readonly frame: number;
  /** Episode time of the sample (s). */
  readonly t: number;
  readonly boxes: readonly ProbeBox[];
  /** False when the probe log line never arrived for this frame. */
  readonly probed: boolean;
}

export interface ProbePageError {
  readonly frame: number;
  readonly t: number;
  readonly message: string;
}

export interface ProbeOverlayResult {
  readonly compositionId: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationInFrames: number;
  readonly serveUrl: string;
  readonly frames: readonly ProbeFrameResult[];
  readonly pageErrors: readonly ProbePageError[];
}

interface ProbeLogPayload {
  readonly frame: number;
  readonly width?: number;
  readonly height?: number;
  readonly boxes: readonly ProbeBox[];
}

type BundlerModule = typeof import("@remotion/bundler");
type RendererModule = typeof import("@remotion/renderer");

async function loadRemotionModules(): Promise<{ bundler: BundlerModule; renderer: RendererModule }> {
  try {
    const [bundler, renderer] = await Promise.all([
      import("@remotion/bundler"),
      import("@remotion/renderer"),
    ]);
    return { bundler, renderer };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `readcheck exact mode needs @remotion/bundler + @remotion/renderer (4.0.543) in editorial/: ${reason}. Fix: ${REMOTION_PROBE_INSTALL_HINT}`
    );
  }
}

/** Parses one browser console line; returns null when it is not a probe line. */
export function parseProbeLogLine(text: string): ProbeLogPayload | null {
  const idx = text.indexOf(READCHECK_LOG_PREFIX);
  if (idx < 0) return null;
  try {
    const parsed = JSON.parse(text.slice(idx + READCHECK_LOG_PREFIX.length)) as Partial<ProbeLogPayload>;
    if (typeof parsed.frame !== "number" || !Array.isArray(parsed.boxes)) return null;
    return {
      frame: parsed.frame,
      ...(typeof parsed.width === "number" ? { width: parsed.width } : {}),
      ...(typeof parsed.height === "number" ? { height: parsed.height } : {}),
      boxes: parsed.boxes,
    };
  } catch {
    return null;
  }
}

function listSourceFingerprint(dir: string, root: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      listSourceFingerprint(full, root, out);
    } else {
      out.push(`${relative(root, full)}:${st.mtimeMs}:${st.size}`);
    }
  }
}

/** Cache key over the editorial source tree (path + mtime + size of every file). */
export function editorialBundleCacheKey(srcDir = EDITORIAL_SRC): string {
  const entries: string[] = [];
  listSourceFingerprint(srcDir, srcDir, entries);
  for (const extra of ["package.json", "remotion.config.ts"]) {
    const p = resolve(srcDir, "..", extra);
    if (existsSync(p)) {
      const st = statSync(p);
      entries.push(`${extra}:${st.mtimeMs}:${st.size}`);
    }
  }
  return createHash("sha256").update(entries.join("\n")).digest("hex").slice(0, 16);
}

/** Bundles the editorial project once per source fingerprint and returns the serve directory. */
export async function ensureEditorialBundle(
  bundler: BundlerModule,
  cacheDir = DEFAULT_BUNDLE_CACHE_DIR,
  onProgress?: (message: string) => void
): Promise<string> {
  const key = editorialBundleCacheKey();
  const outDir = resolve(cacheDir, key);
  if (existsSync(join(outDir, "index.html"))) {
    onProgress?.(`[readcheck-probe] reusing bundle ${outDir}`);
    return outDir;
  }
  onProgress?.(`[readcheck-probe] bundling ${EDITORIAL_ENTRY} -> ${outDir}`);
  return bundler.bundle({
    entryPoint: EDITORIAL_ENTRY,
    outDir,
    rootDir: EDITORIAL_ROOT,
    enableCaching: true,
  });
}

/**
 * Probes `[data-rc]` text boxes at the requested frames/times. Returns per-frame boxes and any
 * browser page errors (the caller maps those to `RC_PAGE_ERROR`).
 */
export async function probeOverlayBoxesDetailed(options: ProbeOverlayOptions): Promise<ProbeOverlayResult> {
  const { bundler, renderer } = await loadRemotionModules();
  const serveUrl = await ensureEditorialBundle(bundler, options.bundleCacheDir, options.onProgress);
  const inputProps: Record<string, unknown> = { ...options.inputProps, readcheckProbe: true };

  let browser: HeadlessBrowser | null = null;
  const pageErrors: ProbePageError[] = [];
  const frames: ProbeFrameResult[] = [];
  try {
    browser = await renderer.openBrowser("chrome");
    const composition = await renderer.selectComposition({
      serveUrl,
      id: options.compositionId,
      inputProps,
      puppeteerInstance: browser,
    });
    const fps = Math.max(1, composition.fps);
    const lastFrame = Math.max(0, composition.durationInFrames - 1);

    const requested = new Set<number>();
    for (const f of options.frames ?? []) requested.add(Math.min(lastFrame, Math.max(0, Math.round(f))));
    for (const t of options.times ?? []) requested.add(Math.min(lastFrame, Math.max(0, Math.round(t * fps))));
    if (requested.size === 0) requested.add(0);
    const frameList = Array.from(requested).sort((a, b) => a - b);

    for (const frame of frameList) {
      const t = Math.round((frame / fps) * 1000) / 1000;
      let payload: ProbeLogPayload | null = null;
      const onBrowserLog = (log: BrowserLog): void => {
        const parsed = parseProbeLogLine(log.text);
        if (parsed) {
          if (parsed.frame === frame) payload = parsed;
          return;
        }
        if (log.type === "error") {
          pageErrors.push({ frame, t, message: log.text.slice(0, 500) });
        }
      };
      try {
        await renderer.renderStill({
          serveUrl,
          composition,
          frame,
          inputProps,
          output: null,
          imageFormat: "jpeg",
          jpegQuality: 40,
          scale: 0.5,
          puppeteerInstance: browser,
          onBrowserLog,
          overwrite: true,
          ...(options.timeoutInMilliseconds ? { timeoutInMilliseconds: options.timeoutInMilliseconds } : {}),
        });
      } catch (err) {
        pageErrors.push({ frame, t, message: err instanceof Error ? err.message.slice(0, 500) : String(err) });
      }
      const got = payload as ProbeLogPayload | null;
      if (got) {
        // Boxes are already in composition px; defensively rescale if the page reported otherwise.
        const sx = got.width && got.width > 0 ? composition.width / got.width : 1;
        const sy = got.height && got.height > 0 ? composition.height / got.height : 1;
        const boxes =
          sx === 1 && sy === 1
            ? got.boxes
            : got.boxes.map((b) => ({ ...b, x0: b.x0 * sx, y0: b.y0 * sy, x1: b.x1 * sx, y1: b.y1 * sy }));
        frames.push({ frame, t, boxes, probed: true });
      } else {
        frames.push({ frame, t, boxes: [], probed: false });
        pageErrors.push({
          frame,
          t,
          message: `ReadcheckProbe emitted no ${READCHECK_LOG_PREFIX} line for frame ${frame} (is <ReadcheckProbe/> mounted in root.tsx?)`,
        });
      }
      options.onProgress?.(`[readcheck-probe] ${options.compositionId} frame ${frame} (t=${t}s): ${got ? got.boxes.length : 0} boxes`);
    }

    return {
      compositionId: options.compositionId,
      width: composition.width,
      height: composition.height,
      fps,
      durationInFrames: composition.durationInFrames,
      serveUrl,
      frames,
      pageErrors,
    };
  } finally {
    if (browser) {
      await browser.close({ silent: true }).catch(() => undefined);
    }
  }
}

/** PRD §4 signature: frame → boxes. */
export async function probeOverlayBoxes(options: ProbeOverlayOptions): Promise<Map<number, ProbeBox[]>> {
  const result = await probeOverlayBoxesDetailed(options);
  const map = new Map<number, ProbeBox[]>();
  for (const f of result.frames) map.set(f.frame, [...f.boxes]);
  return map;
}
