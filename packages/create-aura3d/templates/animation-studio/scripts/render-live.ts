/**
 * render-live.ts — Headless real-GPU capture + streaming FFmpeg `image2pipe` encoder
 * for the Aura3D 6.4.1 Animation & YouTube Broadcast Factory (`src/render-live-route.ts`).
 *
 * Supports:
 *  - Native 16:9 (`1920x1080` final / `480x270` preview), independent 9:16 (`1080x1920` final / `270x480` preview), or `--aspect both`
 *  - DPR = 1 at 1080p / 1080x1920 (strictly under `MSAA_PIXEL_GUARD` 2.4M px ceiling)
 *  - O(1)-RAM streaming `ffmpeg -f image2pipe` for MP4 (H.264 `yuv420p` `+faststart`) and/or WebM (VP9 / `yuva420p` alpha)
 *  - OS-aware real-GPU Chromium flags (macOS Apple Silicon Metal WebGPU vs Linux NVIDIA ANGLE Vulkan WebGL2)
 *  - Strict Real-GPU Guard (refuses SwiftShader/llvmpipe, `dpr < 1`, or `frameStride > 1` on `final`)
 *  - Zero-Warning Guard (fails on `WGSL_TRANSLATION_PENDING`, `WEBGPU_DOF_COMBINATION_UNSUPPORTED`, `VFX_*_WGSL_MISSING`, `OPTION_IGNORED`, or Dawn errors)
 *  - Emits `plate-manifest.json` (`Aura3DPlateManifest`), `captions.vtt`, `captions.srt`, 4 fidelity stills, optional `frames/seq/frame-%04d.png`, and `render-live-summary.json` (100% back-compatible with all 17 `tools/animation-studio-*` gates).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import { emptyDocument, EMPTY_DOCUMENT_NOTICE } from "../src/empty-document.js";
import type { Aura3DPlateManifest, EpisodeDocument } from "../src/episode-document.js";
import {
  applyToonTreatment as applyToonTreatmentCore,
  compositeCaptionPng,
  computePerceptualDHash,
  createStreamingFfmpegPipe,
  hammingDistance64,
  rawRgbaToPng,
  sharp,
  startWarmVite,
  writeCaptionsVttSrt,
  type StreamingFfmpegPipe
} from "./render-core.js";
import { buildSkeletonStrip } from "./skeleton-overlay.js";
import { renderModeNotes, resolveRenderMode } from "../src/render-modes.js";
import { labelSampleTimes } from "../src/explainer3d/math.js";
import { buildRigSamplesFile } from "../src/rig/build-samples.js";
import { RIG_SAMPLES_FILE, type RigFrameCollect, type RigSampleLayout } from "../src/rig/samples.js";
import { shotAtTime } from "../src/episode-document.js";
import { virtualClockInitScript } from "../src/render/virtual-clock.js";
import {
  DEFAULT_SHUTTER_DEG,
  parseShutterArg,
  parseSubframesArg,
  planSubframes,
  type ShutterCameraPose,
  type SubframeMode
} from "../src/render/temporal-shutter.js";
import { resolveLookRecipe } from "./lib/look-recipes.js";
import { planControlTake } from "../src/look-control.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TEMPLATE_ROOT = resolve(__dirname, "..");
const MONOREPO_ROOT = resolve(TEMPLATE_ROOT, "../../../..");

export type QualityTier = "preview" | "final";
export type AspectArg = "16:9" | "9:16" | "both";
export type FormatArg = "webm" | "mp4" | "both";
export type BackendArg = "auto" | "webgpu" | "webgl2";

export interface RenderLiveCliConfig {
  readonly documentPath?: string;
  readonly outputDir: string;
  readonly quality: QualityTier;
  readonly aspect: AspectArg;
  readonly fps?: number;
  readonly exportPlates: boolean;
  readonly alpha: boolean;
  readonly format?: FormatArg;
  readonly requireRealGpu: boolean;
  readonly allowSwiftshader: boolean;
  readonly backend?: BackendArg;
  readonly range?: readonly [number, number];
  /** LR-WP-8: `--subframes auto|N` (temporal shutter). Undefined = recipe `apply.motionBlur.temporalSubframes` or off. */
  readonly subframes?: SubframeMode;
  /** LR-WP-8: `--shutter <deg>` (default: recipe `apply.motionBlur.shutter` × 360, else 180). */
  readonly shutterDeg?: number;
  /** `--no-temporal`: never sample subframes (matched control takes that remove motion blur). */
  readonly noTemporal?: boolean;
  /**
   * LR-WP-3 `--control`: render the matched control take — the look recipe's `control.overrides`
   * applied to the document (`planControlTake`), everything else locked. Recorded in the manifest.
   */
  readonly control?: boolean;
  /** `--control-recipe <id>` (implies `--control`): recipe to take the overrides from (default: `doc.lookRecipeId`). */
  readonly controlRecipeId?: string;
}

const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|software|softpipe|microsoft basic render|mesa offscreen/i;
const BANNED_ENGINE_WARNING_RE =
  /WGSL_TRANSLATION_PENDING|WEBGPU_DOF_COMBINATION_UNSUPPORTED|VFX_[A-Z0-9_]*WGSL_MISSING|CUSTOM_SHADER_WGSL_MISSING|OPTION_IGNORED/;
const DAWN_WARNING_RE =
  /\[Dawn\]|GPUValidationError|Tint\b|WebGPU validation|Error while parsing WGSL|Invalid ShaderModule|Device lost/i;

function parseRangeSpec(raw: string | undefined): readonly [number, number] | undefined {
  if (!raw || !raw.trim()) return undefined;
  const parts = raw.trim().split("-").map((s) => Number(s));
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    throw new Error(`Invalid --range / AURA_PREVIEW_RANGE "${raw}". Expected "<start>-<end>" in seconds.`);
  }
  return [Math.max(0, parts[0]!), Math.max(parts[0]!, parts[1]!)];
}

export function parseRenderLiveConfig(
  argv: readonly string[] = process.argv.slice(2),
  env: Record<string, string | undefined> = process.env
): RenderLiveCliConfig {
  let documentPath = env.AURA_DOCUMENT ? resolve(env.AURA_DOCUMENT) : undefined;
  let outputDir = resolve(TEMPLATE_ROOT, env.AURA_OUTPUT_DIR ?? "dist/episodes/live-3d");
  let quality: QualityTier =
    env.AURA_LOW_FIDELITY === "1" ? "preview" : env.AURA_QUALITY === "final" ? "final" : "preview";
  let aspect: AspectArg =
    env.AURA_ASPECT === "9:16" || env.AURA_ASPECT === "both" ? env.AURA_ASPECT : "16:9";
  let fps: number | undefined =
    env.AURA_FPS && Number.isFinite(Number(env.AURA_FPS)) ? Number(env.AURA_FPS) : undefined;
  let exportPlates = env.AURA_EXPORT_PLATES === "1" || env.AURA_EXPORT_PLATES === "true";
  let alpha = env.AURA_ALPHA === "1" || env.AURA_ALPHA === "true";
  let format: FormatArg | undefined =
    env.AURA_FORMAT === "mp4" || env.AURA_FORMAT === "webm" || env.AURA_FORMAT === "both"
      ? env.AURA_FORMAT
      : undefined;
  let allowSwiftshader = env.AURA_ALLOW_SWIFTSHADER === "1" || env.AURA_ALLOW_SWIFTSHADER === "true";
  let requireRealGpuExplicit: boolean | undefined =
    env.AURA_REQUIRE_REAL_GPU === "1" || env.AURA_REQUIRE_REAL_GPU === "true"
      ? true
      : env.AURA_REQUIRE_REAL_GPU === "0" || env.AURA_REQUIRE_REAL_GPU === "false"
        ? false
        : undefined;
  let backend: BackendArg | undefined =
    env.AURA_BACKEND === "auto" || env.AURA_BACKEND === "webgpu" || env.AURA_BACKEND === "webgl2"
      ? env.AURA_BACKEND
      : undefined;
  let range = parseRangeSpec(env.AURA_PREVIEW_RANGE);
  let subframes: SubframeMode | undefined = env.AURA_SUBFRAMES ? parseSubframesArg(env.AURA_SUBFRAMES) : undefined;
  let shutterDeg: number | undefined = env.AURA_SHUTTER ? parseShutterArg(env.AURA_SHUTTER) : undefined;
  let noTemporal = env.AURA_NO_TEMPORAL === "1" || env.AURA_NO_TEMPORAL === "true";
  let controlRecipeId: string | undefined = env.AURA_CONTROL_RECIPE || undefined;
  let control = env.AURA_CONTROL === "1" || env.AURA_CONTROL === "true" || controlRecipeId !== undefined;

  const readVal = (idx: number, flag: string): string => {
    const v = argv[idx + 1];
    if (!v || v.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    return v;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--document" || arg === "--doc") {
      documentPath = resolve(readVal(i, arg));
      i += 1;
    } else if (arg.startsWith("--document=")) {
      documentPath = resolve(arg.slice("--document=".length));
    } else if (arg === "--out" || arg === "--out-dir") {
      outputDir = resolve(readVal(i, arg));
      i += 1;
    } else if (arg.startsWith("--out-dir=")) {
      outputDir = resolve(arg.slice("--out-dir=".length));
    } else if (arg.startsWith("--out=")) {
      outputDir = resolve(arg.slice("--out=".length));
    } else if (arg === "--quality") {
      const v = readVal(i, arg);
      if (v !== "preview" && v !== "final") throw new Error(`Invalid --quality "${v}" (expected preview|final)`);
      quality = v;
      i += 1;
    } else if (arg.startsWith("--quality=")) {
      const v = arg.slice("--quality=".length);
      if (v !== "preview" && v !== "final") throw new Error(`Invalid --quality "${v}" (expected preview|final)`);
      quality = v;
    } else if (arg === "--aspect") {
      const v = readVal(i, arg);
      if (v !== "16:9" && v !== "9:16" && v !== "both") throw new Error(`Invalid --aspect "${v}" (expected 16:9|9:16|both)`);
      aspect = v;
      i += 1;
    } else if (arg.startsWith("--aspect=")) {
      const v = arg.slice("--aspect=".length);
      if (v !== "16:9" && v !== "9:16" && v !== "both") throw new Error(`Invalid --aspect "${v}" (expected 16:9|9:16|both)`);
      aspect = v;
    } else if (arg === "--fps") {
      const v = Number(readVal(i, arg));
      if (!Number.isFinite(v) || v <= 0) throw new Error(`Invalid --fps "${argv[i + 1]}"`);
      fps = Math.round(v);
      i += 1;
    } else if (arg.startsWith("--fps=")) {
      const v = Number(arg.slice("--fps=".length));
      if (!Number.isFinite(v) || v <= 0) throw new Error(`Invalid --fps "${arg}"`);
      fps = Math.round(v);
    } else if (arg === "--export-plates") {
      exportPlates = true;
    } else if (arg === "--alpha") {
      alpha = true;
    } else if (arg === "--format") {
      const v = readVal(i, arg);
      if (v !== "webm" && v !== "mp4" && v !== "both") throw new Error(`Invalid --format "${v}" (expected webm|mp4|both)`);
      format = v;
      i += 1;
    } else if (arg.startsWith("--format=")) {
      const v = arg.slice("--format=".length);
      if (v !== "webm" && v !== "mp4" && v !== "both") throw new Error(`Invalid --format "${v}" (expected webm|mp4|both)`);
      format = v;
    } else if (arg === "--require-real-gpu") {
      requireRealGpuExplicit = true;
    } else if (arg === "--allow-swiftshader") {
      allowSwiftshader = true;
      requireRealGpuExplicit = false;
    } else if (arg === "--backend") {
      const v = readVal(i, arg);
      if (v !== "auto" && v !== "webgpu" && v !== "webgl2") throw new Error(`Invalid --backend "${v}" (expected auto|webgpu|webgl2)`);
      backend = v;
      i += 1;
    } else if (arg.startsWith("--backend=")) {
      const v = arg.slice("--backend=".length);
      if (v !== "auto" && v !== "webgpu" && v !== "webgl2") throw new Error(`Invalid --backend "${v}" (expected auto|webgpu|webgl2)`);
      backend = v;
    } else if (arg === "--range") {
      range = parseRangeSpec(readVal(i, arg));
      i += 1;
    } else if (arg.startsWith("--range=")) {
      range = parseRangeSpec(arg.slice("--range=".length));
    } else if (arg === "--subframes") {
      subframes = parseSubframesArg(readVal(i, arg));
      i += 1;
    } else if (arg.startsWith("--subframes=")) {
      subframes = parseSubframesArg(arg.slice("--subframes=".length));
    } else if (arg === "--shutter") {
      shutterDeg = parseShutterArg(readVal(i, arg));
      i += 1;
    } else if (arg.startsWith("--shutter=")) {
      shutterDeg = parseShutterArg(arg.slice("--shutter=".length));
    } else if (arg === "--no-temporal") {
      noTemporal = true;
    } else if (arg === "--control") {
      control = true;
    } else if (arg === "--control-recipe") {
      controlRecipeId = readVal(i, arg);
      control = true;
      i += 1;
    }
  }

  const requireRealGpu = allowSwiftshader
    ? false
    : requireRealGpuExplicit !== undefined
      ? requireRealGpuExplicit
      : quality === "final";

  return {
    documentPath,
    outputDir,
    quality,
    aspect,
    fps,
    exportPlates,
    alpha,
    format,
    requireRealGpu,
    allowSwiftshader,
    backend,
    range,
    ...(subframes !== undefined ? { subframes } : {}),
    ...(shutterDeg !== undefined ? { shutterDeg } : {}),
    ...(noTemporal ? { noTemporal } : {}),
    ...(control ? { control } : {}),
    ...(controlRecipeId ? { controlRecipeId } : {})
  };
}

/** LR-WP-8: the temporal shutter settings a render uses (flags win over the document's look recipe). */
export interface TemporalShutterConfig {
  readonly enabled: boolean;
  readonly mode: SubframeMode;
  readonly shutterDeg: number;
  readonly source: "flag" | "recipe" | "off";
  readonly warnings: readonly string[];
}

export function resolveTemporalShutterConfig(
  config: Pick<RenderLiveCliConfig, "subframes" | "shutterDeg" | "noTemporal">,
  recipeMotionBlur: { readonly shutter: number; readonly temporalSubframes?: number } | undefined,
  recipeWarning?: string
): TemporalShutterConfig {
  const warnings = recipeWarning ? [recipeWarning] : [];
  const recipeDeg = recipeMotionBlur && recipeMotionBlur.shutter > 0 ? Math.min(360, recipeMotionBlur.shutter * 360) : undefined;
  const shutterDeg = config.shutterDeg ?? recipeDeg ?? DEFAULT_SHUTTER_DEG;
  if (config.noTemporal) return { enabled: false, mode: 1, shutterDeg, source: "off", warnings };
  if (config.subframes !== undefined) return { enabled: true, mode: config.subframes, shutterDeg, source: "flag", warnings };
  const n = recipeMotionBlur?.temporalSubframes;
  if (n !== undefined && n > 1) return { enabled: true, mode: n, shutterDeg, source: "recipe", warnings };
  return { enabled: false, mode: 1, shutterDeg, source: "off", warnings };
}

/** P3-WP-6: dHash Hamming distance allowed between a frame and its out-of-order re-render. */
export const DETERMINISM_MAX_HAMMING = 2;

/** P3-WP-6: three sampled frames (first, middle, last) in reverse order, so every re-render seeks out of order. */
export function pickDeterminismFrames<T extends { readonly frame: number }>(samples: readonly T[]): T[] {
  if (samples.length <= 3) return [...samples].reverse();
  const picks = [samples[0]!, samples[Math.floor(samples.length / 2)]!, samples[samples.length - 1]!];
  return picks.reverse();
}

function dimensionsFor(aspect: "16:9" | "9:16", quality: QualityTier): { readonly width: number; readonly height: number } {
  if (aspect === "9:16") {
    return quality === "final" ? { width: 1080, height: 1920 } : { width: 270, height: 480 };
  }
  return quality === "final" ? { width: 1920, height: 1080 } : { width: 480, height: 270 };
}

/** OS-aware Chromium launch flags & default backend (Metal WebGPU on macOS, ANGLE Vulkan WebGL2 on Linux GPU). */
export function resolveChromiumGpuConfig(opts: {
  readonly platform?: NodeJS.Platform;
  readonly backend?: BackendArg;
  readonly forceSwiftshader?: boolean;
}): { readonly args: readonly string[]; readonly defaultBackend: BackendArg } {
  const platform = opts.platform ?? process.platform;
  if (opts.forceSwiftshader) {
    return {
      args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swdecoder", "--ignore-gpu-blocklist"],
      defaultBackend: "webgl2"
    };
  }
  if (platform === "darwin") {
    return {
      args: ["--headless=new", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--use-angle=metal"],
      defaultBackend: opts.backend ?? "auto"
    };
  }
  if (platform === "linux") {
    // Headless Linux Vulkan WebGPU can drop swapchain frames on NVIDIA L4; default to ANGLE Vulkan WebGL2
    // unless `--backend webgpu` is explicitly requested.
    const args = ["--headless=new", "--use-gl=angle", "--use-angle=vulkan", "--disable-vulkan-surface", "--ignore-gpu-blocklist"];
    if (opts.backend === "webgpu") args.push("--enable-unsafe-webgpu");
    return {
      args,
      defaultBackend: opts.backend ?? "webgl2"
    };
  }
  return {
    args: ["--headless=new", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"],
    defaultBackend: opts.backend ?? "auto"
  };
}

function resolveBrowserExecutablePath(): string | undefined {
  const override = process.env.AURA_CHROME_PATH || process.env.A3D_WEBGPU_BROWSER_EXECUTABLE;
  if (override && existsSync(override)) return override;
  if (process.env.A3D_DISABLE_SYSTEM_WEBGPU_BROWSER !== "true") {
    const candidates =
      process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium"
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser"
          ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

async function loadEpisodeDocument(docPath: string | undefined): Promise<{ readonly doc: EpisodeDocument; readonly usingEmptyFallback: boolean }> {
  if (!docPath) {
    return { doc: emptyDocument, usingEmptyFallback: true };
  }
  const abs = resolve(docPath);
  const ext = extname(abs).toLowerCase();
  if (ext === ".ts" || ext === ".mts" || ext === ".js" || ext === ".mjs") {
    const mod = (await import(pathToFileURL(abs).href)) as Record<string, unknown>;
    const candidate =
      mod.default ??
      Object.values(mod).find(
        (v) =>
          Boolean(v) &&
          typeof v === "object" &&
          typeof (v as { id?: unknown }).id === "string" &&
          typeof (v as { duration?: unknown }).duration === "number" &&
          Array.isArray((v as { shots?: unknown }).shots)
      );
    if (!candidate) {
      throw new Error(`No EpisodeDocument export found in module: ${abs}`);
    }
    return { doc: candidate as EpisodeDocument, usingEmptyFallback: false };
  }
  return { doc: JSON.parse(readFileSync(abs, "utf8")) as EpisodeDocument, usingEmptyFallback: false };
}

function writeProgress(progressPath: string, current: number, total: number, label: string): void {
  try {
    const pct = total <= 0 ? 100 : Math.round((current / total) * 100);
    const tmp = `${progressPath}.tmp`;
    writeFileSync(tmp, JSON.stringify({ current, total, label, pct, ts: Date.now() }));
    renameSync(tmp, progressPath);
  } catch {}
}

interface ClipDecisionRecord {
  readonly characterId: string;
  readonly time: number;
  readonly intent: string;
  readonly clipId: string;
  readonly source: "extracted" | "procedural" | "embedded" | "idle-fallback";
  readonly bonesTouched: number;
  readonly maxRotAmplitudeRad: number;
  readonly maxTransAmplitude: number;
  readonly bodyBoneRotationRad: Record<string, number>;
  readonly rootTranslation: number;
  readonly reachedGLBRuntime: boolean;
}

const BODY_BONE_KEYS = [
  "hips",
  "spine",
  "chest",
  "upperChest",
  "neck",
  "head",
  "leftShoulder",
  "leftUpperArm",
  "leftLowerArm",
  "rightShoulder",
  "rightUpperArm",
  "rightLowerArm"
] as const;

interface BodyMotionAccumulator {
  characterId: string;
  frames: number;
  clipSources: Record<string, number>;
  intents: Record<string, number>;
  maxBonesTouched: number;
  maxRotAmplitudeRad: number;
  maxTransAmplitude: number;
  maxRootTranslation: number;
  reachedGLBRuntimeFrames: number;
  bones: Record<string, { min: number; max: number; sumAbs: number; samples: number }>;
}

function accumulateBodyMotion(map: Map<string, BodyMotionAccumulator>, decision: ClipDecisionRecord): void {
  let acc = map.get(decision.characterId);
  if (!acc) {
    acc = {
      characterId: decision.characterId,
      frames: 0,
      clipSources: {},
      intents: {},
      maxBonesTouched: 0,
      maxRotAmplitudeRad: 0,
      maxTransAmplitude: 0,
      maxRootTranslation: 0,
      reachedGLBRuntimeFrames: 0,
      bones: {}
    };
    map.set(decision.characterId, acc);
  }
  acc.frames += 1;
  acc.clipSources[decision.source] = (acc.clipSources[decision.source] ?? 0) + 1;
  acc.intents[decision.intent] = (acc.intents[decision.intent] ?? 0) + 1;
  acc.maxBonesTouched = Math.max(acc.maxBonesTouched, decision.bonesTouched);
  acc.maxRotAmplitudeRad = Math.max(acc.maxRotAmplitudeRad, decision.maxRotAmplitudeRad);
  acc.maxTransAmplitude = Math.max(acc.maxTransAmplitude, decision.maxTransAmplitude ?? 0);
  acc.maxRootTranslation = Math.max(acc.maxRootTranslation, decision.rootTranslation);
  if (decision.reachedGLBRuntime) acc.reachedGLBRuntimeFrames += 1;
  for (const bone of BODY_BONE_KEYS) {
    const amp = decision.bodyBoneRotationRad?.[bone] ?? 0;
    const slot = (acc.bones[bone] ??= { min: Infinity, max: 0, sumAbs: 0, samples: 0 });
    slot.min = Math.min(slot.min, amp);
    slot.max = Math.max(slot.max, amp);
    slot.sumAbs += amp;
    slot.samples += 1;
  }
}

interface ReadyProofShape {
  readonly ready: true;
  readonly backend: string;
  readonly glRenderer?: string;
  readonly aspect?: "16:9" | "9:16";
  readonly alphaMode?: "opaque" | "premultiplied";
  readonly renderHost?: "aura-app" | "low-level";
  readonly lookPostPass?: string;
  readonly engineWarnings?: readonly string[];
  readonly characters: readonly { readonly id: string }[];
}

interface SeekProofShape {
  readonly drawCalls: number;
  readonly skinnedRenderItems: number;
  readonly shot?: { readonly shotId: string; readonly presetId: string; readonly cameraPosition: number[] };
  readonly caption?: { readonly text: string };
  readonly debugOverlay?: string[];
  readonly characters?: {
    readonly id: string;
    readonly position?: number[];
    readonly sweeping?: boolean;
    readonly clip?: string;
    readonly mouthOpenness: number;
    readonly clipDecision?: ClipDecisionRecord;
  }[];
}

/** Projected 3D label box (structurally identical to readcheck `ReadcheckBox`). */
interface LabelBoxShape {
  readonly text: string;
  readonly role: string;
  readonly source: "overlay" | "caption" | "label3d";
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly alpha: number;
}

/** `label-boxes.json` (structurally identical to readcheck `LabelBoxesFile`). */
interface LabelBoxesFileShape {
  readonly schema: "aura3d.label-boxes/1.0";
  readonly aspect: "16:9" | "9:16";
  readonly width: number;
  readonly height: number;
  readonly samples: readonly { readonly t: number; readonly boxes: readonly LabelBoxShape[] }[];
}

/** Read the Broadcast Stage Host's projected label boxes for the frame just rendered at `time`. */
async function collectLabelBoxesAt(page: Page, time: number): Promise<readonly LabelBoxShape[]> {
  return page.evaluate(async (t) => {
    const win = window as unknown as { __auraCollectLabelBoxes__?: (time: number) => Promise<readonly LabelBoxShape[]> };
    return typeof win.__auraCollectLabelBoxes__ === "function" ? await win.__auraCollectLabelBoxes__(t) : [];
  }, time);
}

/** LR-WP-6: the player's skeleton layout, or null when the host exposes no rig sampler (aura-app host). */
async function readRigSampleLayout(page: Page): Promise<RigSampleLayout | null> {
  return page.evaluate(() => {
    const win = window as unknown as { __auraRigSampleLayout__?: () => RigSampleLayout };
    return typeof win.__auraRigSampleLayout__ === "function" ? win.__auraRigSampleLayout__() : null;
  });
}

/** LR-WP-6: bone world positions + prop boxes for the frame the last `__auraSeek__` posed. */
async function collectRigSamplesAt(page: Page, time: number): Promise<RigFrameCollect | null> {
  return page.evaluate((t) => {
    const win = window as unknown as { __auraCollectRigSamples__?: (time: number) => RigFrameCollect };
    return typeof win.__auraCollectRigSamples__ === "function" ? win.__auraCollectRigSamples__(t) : null;
  }, time);
}

async function seekAndReadPixels(
  page: Page,
  time: number,
  width: number,
  height: number,
  options?: { readonly mouthOverride?: number }
): Promise<{ readonly proof: SeekProofShape; readonly raw: Uint8Array }> {
  const result = await page.evaluate(
    async ({ t, w, h, opts }) => {
      const win = window as unknown as {
        __auraSeek__: (time: number, options?: { mouthOverride?: number }) => SeekProofShape | Promise<SeekProofShape>;
        __auraCapturePng__?: () => Promise<string>;
        __AURA_LIVE_SEEK_LAST__?: unknown;
      };
      const proof = await win.__auraSeek__(t, { mouthOverride: opts?.mouthOverride });
      win.__AURA_LIVE_SEEK_LAST__ = proof;
      const canvas = document.querySelector("#live-canvas") as HTMLCanvasElement;
      if (typeof win.__auraCapturePng__ === "function" && canvas.width === w && canvas.height === h) {
        const dataUrl = await win.__auraCapturePng__();
        return { proof, dataUrl };
      }
      const copy = document.createElement("canvas");
      copy.width = w;
      copy.height = h;
      const ctx = copy.getContext("2d")!;
      ctx.drawImage(canvas, 0, 0, w, h);
      return { proof, dataUrl: copy.toDataURL("image/png") };
    },
    { t: time, w: width, h: height, opts: options ?? {} }
  );
  const b64 = result.dataUrl.slice(result.dataUrl.indexOf(",") + 1);
  const decoded = await (
    sharp as unknown as (b: Buffer) => {
      ensureAlpha(): { raw(): { toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer }> } };
    }
  )(Buffer.from(b64, "base64"))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    proof: result.proof,
    raw: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength)
  };
}

/** LR-WP-8: `__auraSeekAccumulate__(t, offsets)` → accumulated, label-burned pixels at the plate size. */
async function seekAccumulateAndReadPixels(
  page: Page,
  time: number,
  offsets: readonly number[],
  width: number,
  height: number
): Promise<{ readonly proof: SeekProofShape; readonly raw: Uint8Array; readonly subframes: number; readonly space: "linear-hdr" | "display"; readonly warning?: string }> {
  const result = await page.evaluate(
    async ({ t, offs, w, h }) => {
      const win = window as unknown as {
        __auraSeekAccumulate__?: (time: number, offsets: readonly number[]) => Promise<{ proof: SeekProofShape; dataUrl: string; subframes: number; space: "linear-hdr" | "display"; warning?: string }>;
        __AURA_LIVE_SEEK_LAST__?: unknown;
      };
      if (typeof win.__auraSeekAccumulate__ !== "function") throw new Error("TEMPORAL_SHUTTER_UNAVAILABLE: this render host exposes no __auraSeekAccumulate__");
      const r = await win.__auraSeekAccumulate__(t, offs);
      win.__AURA_LIVE_SEEK_LAST__ = r.proof;
      const img = new Image();
      img.src = r.dataUrl;
      await img.decode();
      let dataUrl = r.dataUrl;
      if (img.naturalWidth !== w || img.naturalHeight !== h) {
        const copy = document.createElement("canvas");
        copy.width = w;
        copy.height = h;
        copy.getContext("2d")!.drawImage(img, 0, 0, w, h);
        dataUrl = copy.toDataURL("image/png");
      }
      return { proof: r.proof, dataUrl, subframes: r.subframes, space: r.space, warning: r.warning };
    },
    { t: time, offs: [...offsets], w: width, h: height }
  );
  const b64 = result.dataUrl.slice(result.dataUrl.indexOf(",") + 1);
  const decoded = await (
    sharp as unknown as (b: Buffer) => {
      ensureAlpha(): { raw(): { toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer }> } };
    }
  )(Buffer.from(b64, "base64"))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    proof: result.proof,
    raw: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
    subframes: result.subframes,
    space: result.space,
    ...(result.warning ? { warning: result.warning } : {})
  };
}

/** Camera track for subframe planning (same pose evaluation as the hosts' director runtime). */
async function loadCameraTrack(doc: EpisodeDocument, aspect: "16:9" | "9:16"): Promise<(t: number) => ShutterCameraPose> {
  const { evaluateShotCameraPose } = await import("../src/scene-director-runtime.js");
  return (t: number) => {
    const pose = evaluateShotCameraPose(shotAtTime(doc, t), t, aspect);
    return { position: pose.position, target: pose.target, fov: pose.fov, up: pose.up };
  };
}

interface AspectRenderOutcome {
  readonly aspect: "16:9" | "9:16";
  readonly outDir: string;
  readonly manifestPath: string;
  readonly manifest: Aura3DPlateManifest;
  readonly summaryPath: string;
  readonly videoWebmPath?: string;
  readonly videoMp4Path?: string;
}

async function renderSingleAspect(params: {
  readonly doc: EpisodeDocument;
  readonly docPath?: string;
  readonly aspect: "16:9" | "9:16";
  readonly outDir: string;
  readonly progressPath: string;
  readonly config: RenderLiveCliConfig;
  readonly renderMode: ReturnType<typeof resolveRenderMode>;
  readonly serverPort: number;
  readonly temporal: TemporalShutterConfig;
  readonly control?: NonNullable<Aura3DPlateManifest["control"]>;
}): Promise<AspectRenderOutcome> {
  const { doc, aspect, outDir, progressPath, config, renderMode, serverPort, temporal } = params;
  const quality = config.quality;
  const lowFi = quality === "preview";
  const { width, height } = dimensionsFor(aspect, quality);
  // DPR = 1 at 1920x1080 & 1080x1920 keeps pixel count at 2.07M (under 2.4M px MSAA_PIXEL_GUARD).
  const deviceScale = 1;
  const frameStride = 1;

  // Format resolution: default "both" when `--export-plates` or `doc.editorial`, else "webm" for back-compat.
  let effectiveFormat: FormatArg =
    config.format ?? (config.exportPlates || Boolean(doc.editorial) ? "both" : "webm");
  if (config.alpha && effectiveFormat === "mp4") {
    // Transparent alpha plates require VP9 yuva420p WebM alongside any MP4 request.
    effectiveFormat = "both";
  }
  const wantMp4 = effectiveFormat === "mp4" || effectiveFormat === "both";
  const wantWebm = effectiveFormat === "webm" || effectiveFormat === "both";

  // Frame rate resolution: explicit --fps wins; else 30fps for final broadcast/mp4/9:16/editorial,
  // 24fps for legacy final webm, 8fps for preview.
  const frameRate =
    config.fps ??
    (quality === "final"
      ? wantMp4 || aspect === "9:16" || Boolean(doc.editorial)
        ? 30
        : 24
      : 8);

  const framesDir = resolve(outDir, "frames");
  const seqDir = resolve(framesDir, "seq");
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });
  if (config.exportPlates) mkdirSync(seqDir, { recursive: true });

  const episodeDuration = doc.duration;
  const totalTimelineFrames = Math.max(1, Math.round(episodeDuration * frameRate));
  const firstFrame = config.range ? Math.max(0, Math.round(config.range[0] * frameRate)) : 0;
  const lastFrame = config.range
    ? Math.min(totalTimelineFrames, Math.max(firstFrame + 1, Math.round(config.range[1] * frameRate)))
    : totalTimelineFrames;

  const FIDELITY_FRAME_IDS = ["first", "dialogue", "action", "final"] as const;
  const FIDELITY_TIMES: Record<(typeof FIDELITY_FRAME_IDS)[number], number> = {
    first: Math.max(0, episodeDuration * 0.08),
    dialogue: episodeDuration * 0.42,
    action: episodeDuration * 0.66,
    final: episodeDuration * 0.92
  };
  const fidelityFrameIndex = new Map<number, (typeof FIDELITY_FRAME_IDS)[number]>();
  for (const id of FIDELITY_FRAME_IDS) fidelityFrameIndex.set(Math.round(FIDELITY_TIMES[id] * frameRate), id);

  const forceSw = process.env.AURA_FORCE_SWIFTSHADER === "1";
  const gpuCfg = resolveChromiumGpuConfig({ backend: config.backend, forceSwiftshader: forceSw });
  const routeBackend = config.backend ?? gpuCfg.defaultBackend;

  const query = new URLSearchParams({
    aspect,
    alpha: config.alpha ? "1" : "0",
    backend: routeBackend,
    width: String(width),
    height: String(height),
    quality
  });
  const routeUrl = `http://127.0.0.1:${serverPort}/live-route.html?${query.toString()}`;

  const dawnWarnings: string[] = [];
  const engineWarnings: string[] = [];

  const executablePath = resolveBrowserExecutablePath();
  const launchAndOpen = async (launchArgs: readonly string[]): Promise<{ browser: Browser; page: Page; ready: ReadyProofShape }> => {
    const browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: [...launchArgs]
    });
    try {
      const page = await browser.newPage({
        viewport: { width: width + 40, height: height + 40 },
        deviceScaleFactor: deviceScale
      });
      page.on("console", (msg) => {
        const text = msg.text();
        if (msg.type() === "error") console.error(`[page] ${text}`);
        if (DAWN_WARNING_RE.test(text)) dawnWarnings.push(text);
        if (BANNED_ENGINE_WARNING_RE.test(text)) engineWarnings.push(text);
      });
      page.on("pageerror", (err) => {
        console.error(`[pageerror] ${err.message}`);
        if (DAWN_WARNING_RE.test(err.message)) dawnWarnings.push(err.message);
        if (BANNED_ENGINE_WARNING_RE.test(err.message)) engineWarnings.push(err.message);
      });

      await page.addInitScript(() => {
        (window as unknown as { __AURA_LIVE_ROUTE_HEADLESS__: boolean }).__AURA_LIVE_ROUTE_HEADLESS__ = true;
      });
      await page.addInitScript((d) => {
        (window as unknown as { __AURA_EPISODE_DOCUMENT__: unknown }).__AURA_EPISODE_DOCUMENT__ = d;
      }, doc as unknown);
      // P3-WP-6 determinism shim: virtual Date/performance/rAF + seeded randomness before app code.
      await page.addInitScript({ content: virtualClockInitScript({ episodeId: doc.id, fps: frameRate }) });

      await page.goto(routeUrl, { waitUntil: "load", timeout: 60_000 });
      await page.waitForFunction(
        () => {
          const w = window as unknown as { __AURA_LIVE_ROUTE_READY__?: unknown; __AURA_LIVE_ROUTE_ERROR__?: string };
          if (w.__AURA_LIVE_ROUTE_ERROR__) throw new Error(`route error: ${w.__AURA_LIVE_ROUTE_ERROR__}`);
          return Boolean(w.__AURA_LIVE_ROUTE_READY__);
        },
        { timeout: 90_000 }
      );
      const ready = await page.evaluate(
        () => (window as unknown as { __AURA_LIVE_ROUTE_READY__: ReadyProofShape }).__AURA_LIVE_ROUTE_READY__
      );
      return { browser, page, ready };
    } catch (err) {
      await browser.close().catch(() => undefined);
      throw err;
    }
  };

  let session: { browser: Browser; page: Page; ready: ReadyProofShape };
  try {
    session = await launchAndOpen(gpuCfg.args);
  } catch (err) {
    if (config.requireRealGpu || forceSw) throw err;
    console.warn(`[render-live] Real-GPU launch failed (${(err as Error).message}); retrying with SwiftShader fallback.`);
    const swCfg = resolveChromiumGpuConfig({ forceSwiftshader: true });
    session = await launchAndOpen(swCfg.args);
  }

  const { browser, page, ready: readyProof } = session;
  const glRenderer = String(readyProof.glRenderer ?? "").trim();
  const activeBackend: "webgpu" | "webgl2" = readyProof.backend === "webgpu" ? "webgpu" : "webgl2";
  const renderHost = readyProof.renderHost ?? "low-level";
  const alphaMode: "opaque" | "premultiplied" = readyProof.alphaMode ?? (config.alpha ? "premultiplied" : "opaque");

  for (const w of readyProof.engineWarnings ?? []) {
    if (DAWN_WARNING_RE.test(w)) dawnWarnings.push(w);
    else engineWarnings.push(w);
  }

  // Strict Real-GPU Guard: fail fast on SwiftShader/llvmpipe, dpr < 1, or frameStride > 1.
  const isSoftwareRenderer = glRenderer.length === 0 || SOFTWARE_RENDERER_RE.test(glRenderer);
  const realGpuVerified = !isSoftwareRenderer && deviceScale >= 1 && frameStride === 1;
  if (config.requireRealGpu && !realGpuVerified) {
    await browser.close().catch(() => undefined);
    throw new Error(
      `REAL_GPU_REQUIRED: refused software/throttled renderer (backend=${activeBackend}, glRenderer="${glRenderer || "unknown"}", dpr=${deviceScale}, frameStride=${frameStride}). Pass --allow-swiftshader only for non-production local tests.`
    );
  }

  console.log(
    `quality: ${quality} (${width}x${height} @ ${frameRate}fps, aspect=${aspect}, host=${renderHost}, backend=${activeBackend}, gpu="${glRenderer}", realGpu=${realGpuVerified}, dpr=${deviceScale})`
  );
  console.log(
    `render mode: ${renderMode.mode} / style ${renderMode.style} — format=${effectiveFormat} plates=${config.exportPlates} alpha=${alphaMode}`
  );
  console.log(`document: ${doc.id} (${episodeDuration}s)${params.docPath ? ` from ${params.docPath}` : " (empty placeholder)"}`);
  console.log("route ready:", JSON.stringify(readyProof));

  const videoWebmPath = wantWebm ? resolve(outDir, "episode-3d.webm") : undefined;
  const videoMp4Path = wantMp4 ? resolve(outDir, "episode-3d.mp4") : undefined;
  const activePipes: StreamingFfmpegPipe[] = [];
  if (videoWebmPath) {
    activePipes.push(
      createStreamingFfmpegPipe({
        width,
        height,
        fps: frameRate,
        outPath: videoWebmPath,
        format: "webm",
        alpha: config.alpha
      })
    );
  }
  if (videoMp4Path) {
    activePipes.push(
      createStreamingFfmpegPipe({
        width,
        height,
        fps: frameRate,
        outPath: videoMp4Path,
        format: "mp4"
      })
    );
  }

  const seekProofs: unknown[] = [];
  const bodyMotionByCharacter = new Map<string, BodyMotionAccumulator>();
  const clipDecisionLog: ClipDecisionRecord[] = [];
  const captionProofs: { time: number; shotId: string; text: string; start: number; end: number }[] = [];
  const stagingByBeat = new Map<
    string,
    { shotId: string; time: number; characters: { id: string; position: number[]; clip: string; sweeping: boolean }[] }
  >();
  const seenCaptions = new Set<string>();
  const writtenFidelity = new Set<string>();
  const dHashSamples: { readonly frame: number; readonly time: number; readonly dHash: string }[] = [];

  // Hybrid 80/20 rule: burn legacy captions on classic character toon scenes (without --export-plates);
  // keep clean 3D plates on `aura-app` broadcast host, `--export-plates`, and `--alpha` (Remotion owns captions!).
  const applyCpuToon = renderHost !== "aura-app" && renderMode.celApplies && doc.set.inShaderCel !== false;
  const applyCpuPbrGrade = renderHost !== "aura-app" && !applyCpuToon && !config.alpha;
  const burnStaticCaptions = renderHost !== "aura-app" && !config.exportPlates && !config.alpha;

  let toonInfo = { bands: applyCpuToon ? 6 : 0, outline: applyCpuToon, colorGrade: applyCpuToon || applyCpuPbrGrade };
  let capturedCount = 0;
  let firstCapturedPng: Uint8Array | null = null;
  let midCapturedPng: Uint8Array | null = null;
  let lateCapturedPng: Uint8Array | null = null;
  let lastCapturedPng: Uint8Array | null = null;
  let mouthProof:
    | {
        time: number;
        shot: unknown;
        changedPixels: number;
        meanRgbDiff: number;
        openProof: unknown;
        closedProof: unknown;
      }
    | undefined;

  const totalToCapture = Math.max(1, lastFrame - firstFrame);

  // Readcheck label export: sample frames (every shot start + 0.3 s, every 0.5 s, cap 120) snapped
  // to the capture grid; boxes are read right after that frame renders (no extra seek). The legacy
  // low-level host exposes no label projection → empty samples.
  const labelSampleFrames = new Set<number>();
  if (renderHost === "aura-app") {
    for (const ts of labelSampleTimes(doc.shots.map((sh) => sh.startTime), episodeDuration, 120)) {
      const frame = Math.round(ts * frameRate);
      if (frame >= firstFrame && frame < lastFrame) labelSampleFrames.add(frame);
    }
  }
  const labelSamples: { t: number; boxes: readonly LabelBoxShape[] }[] = [];
  // LR-WP-6 rig-samples: every rendered frame's bone world positions + contact target surfaces.
  const rigFrames: RigFrameCollect[] = [];
  let rigLayout: RigSampleLayout | null = null;
  const dHashStep = Math.max(1, Math.floor(totalToCapture / 8));

  // LR-WP-8 temporal shutter: plan subframes per frame from the camera track; accumulate in the page.
  const cameraAt = temporal.enabled ? await loadCameraTrack(doc, aspect) : undefined;
  const temporalWarnings = new Set<string>(temporal.warnings);
  let maxSubframesUsed = 1;
  let accumulationSpace: "linear-hdr" | "display" | undefined;
  const captureFrameAt = async (t: number): Promise<{ readonly proof: SeekProofShape; readonly raw: Uint8Array }> => {
    if (!cameraAt) return seekAndReadPixels(page, t, width, height);
    const shot = shotAtTime(doc, t);
    const plan = planSubframes(cameraAt, t, frameRate, {
      width,
      height,
      shutterDeg: temporal.shutterDeg,
      subframes: temporal.mode,
      window: [shot.startTime, shot.endTime]
    });
    if (plan.subframes <= 1) return seekAndReadPixels(page, t, width, height);
    const r = await seekAccumulateAndReadPixels(page, t, plan.offsets, width, height);
    maxSubframesUsed = Math.max(maxSubframesUsed, r.subframes);
    accumulationSpace = accumulationSpace === "display" ? "display" : r.space;
    if (r.warning) temporalWarnings.add(r.warning);
    return r;
  };
  const treatPixels = (raw: Uint8Array): Uint8Array =>
    applyCpuToon
      ? applyToonTreatmentCore(raw, width, height, lowFi, "toon")
      : applyCpuPbrGrade
        ? applyToonTreatmentCore(raw, width, height, lowFi, "pbr")
        : raw;
  let determinism:
    | {
        readonly pass: boolean;
        readonly threshold: number;
        readonly maxHamming: number;
        readonly frames: readonly { readonly frame: number; readonly time: number; readonly original: string; readonly rerender: string; readonly hamming: number }[];
      }
    | undefined;

  try {
    console.log(
      `streaming frames ${firstFrame}..${lastFrame} (${totalToCapture} frames) @ ${frameRate}fps` +
        `${config.range ? " [range]" : ` over ${episodeDuration}s`} via image2pipe ...`
    );
    writeProgress(progressPath, 0, totalToCapture, "seeking");

    for (let i = firstFrame; i < lastFrame; i += 1) {
      const t = i / frameRate;
      const result = await captureFrameAt(t);
      const proof = result.proof;
      if (i === firstFrame) rigLayout = await readRigSampleLayout(page);
      if (rigLayout) {
        const rigFrame = await collectRigSamplesAt(page, t);
        if (rigFrame) rigFrames.push(rigFrame);
      }
      if (labelSampleFrames.has(i)) {
        labelSamples.push({ t: Number(t.toFixed(3)), boxes: await collectLabelBoxesAt(page, t) });
      }
      const shotId = proof.shot?.shotId ?? "unknown";
      const capText = (proof.caption?.text ?? "").trim();

      if (!stagingByBeat.has(shotId)) {
        stagingByBeat.set(shotId, {
          shotId,
          time: t,
          characters: (proof.characters ?? []).map((c) => ({
            id: c.id,
            position: c.position ?? [],
            clip: c.clip ?? "",
            sweeping: Boolean(c.sweeping)
          }))
        });
      }
      if (capText && !seenCaptions.has(capText)) {
        seenCaptions.add(capText);
        const line = doc.dialogue?.lines.find((l) => l.text.trim() === capText);
        captionProofs.push({ time: t, shotId, text: capText, start: line?.startTime ?? t, end: line?.endTime ?? t });
      }
      for (const c of proof.characters ?? []) {
        if (!c.clipDecision) continue;
        clipDecisionLog.push(c.clipDecision);
        accumulateBodyMotion(bodyMotionByCharacter, c.clipDecision);
      }

      const pixelsForEncode = treatPixels(result.raw);

      if (capturedCount % dHashStep === 0 || i === lastFrame - 1) {
        dHashSamples.push({
          frame: i,
          time: Number(t.toFixed(3)),
          dHash: computePerceptualDHash(pixelsForEncode, width, height, 4)
        });
      }

      const basePng = await rawRgbaToPng(pixelsForEncode, width, height);
      const png = burnStaticCaptions ? await compositeCaptionPng(basePng, capText, width, height) : basePng;

      // Stream frame directly into active FFmpeg pipe(s) — O(1) RAM!
      for (const pipe of activePipes) {
        await pipe.writeFrame(png);
      }

      if (config.exportPlates) {
        const seqName = `frame-${String(capturedCount + 1).padStart(4, "0")}.png`;
        writeFileSync(resolve(seqDir, seqName), png);
      }

      if (capturedCount === 0) firstCapturedPng = png;
      if (capturedCount === Math.floor(totalToCapture * 0.4)) midCapturedPng = png;
      if (capturedCount === Math.floor(totalToCapture * 0.7)) lateCapturedPng = png;
      lastCapturedPng = png;

      const fidelityId = fidelityFrameIndex.get(i);
      if (fidelityId) {
        writeFileSync(resolve(framesDir, `${fidelityId}.png`), png);
        writtenFidelity.add(fidelityId);
      }

      capturedCount += 1;
      writeProgress(progressPath, capturedCount, totalToCapture, "capturing");

      if (i % frameRate === 0) {
        seekProofs.push(proof);
        console.log(
          `  t=${t.toFixed(1)}s [${shotId}] cam=${proof.shot?.presetId} draws=${proof.drawCalls} cap="${capText.replace(/\n/g, " ").slice(0, 42)}"`
        );
      }
    }

    // Ensure all 4 fidelity stills always exist (even on short `--range 0-2` captures).
    const fallbacks: Record<(typeof FIDELITY_FRAME_IDS)[number], Uint8Array | null> = {
      first: firstCapturedPng,
      dialogue: midCapturedPng ?? firstCapturedPng,
      action: lateCapturedPng ?? lastCapturedPng ?? firstCapturedPng,
      final: lastCapturedPng ?? firstCapturedPng
    };
    for (const id of FIDELITY_FRAME_IDS) {
      if (!writtenFidelity.has(id) && fallbacks[id]) {
        writeFileSync(resolve(framesDir, `${id}.png`), fallbacks[id]!);
      }
    }

    // Isolated lip-sync A/B proof ONLY when the scene actually has characters.
    if (doc.assets.characters.length > 0 && renderHost !== "aura-app") {
      const mouthTime = FIDELITY_TIMES.final;
      const mouthClosed = await seekAndReadPixels(page, mouthTime, width, height, { mouthOverride: 0 });
      const mouthOpen = await seekAndReadPixels(page, mouthTime, width, height, { mouthOverride: 1 });
      const closedPixels = applyCpuToon
        ? applyToonTreatmentCore(mouthClosed.raw, width, height, lowFi, "toon")
        : mouthClosed.raw;
      const openPixels = applyCpuToon
        ? applyToonTreatmentCore(mouthOpen.raw, width, height, lowFi, "toon")
        : mouthOpen.raw;
      writeFileSync(resolve(framesDir, "mouth-closed.png"), await rawRgbaToPng(closedPixels, width, height));
      writeFileSync(resolve(framesDir, "mouth-open.png"), await rawRgbaToPng(openPixels, width, height));
      let changedPixels = 0;
      let totalDiff = 0;
      for (let i = 0; i < mouthClosed.raw.length; i += 4) {
        const d =
          Math.abs(mouthClosed.raw[i]! - mouthOpen.raw[i]!) +
          Math.abs(mouthClosed.raw[i + 1]! - mouthOpen.raw[i + 1]!) +
          Math.abs(mouthClosed.raw[i + 2]! - mouthOpen.raw[i + 2]!);
        totalDiff += d;
        if (d > 30) changedPixels += 1;
      }
      mouthProof = {
        time: mouthTime,
        shot: mouthOpen.proof.shot,
        changedPixels,
        meanRgbDiff: totalDiff / (mouthClosed.raw.length / 4) / 3,
        openProof: mouthOpen.proof.characters,
        closedProof: mouthClosed.proof.characters
      };
    }

    // P3-WP-6 determinism: re-render 3 sampled frames out of order; dHash must match (Hamming ≤ 2).
    const recheck: { frame: number; time: number; original: string; rerender: string; hamming: number }[] = [];
    for (const sample of pickDeterminismFrames(dHashSamples)) {
      const again = await captureFrameAt(sample.frame / frameRate);
      const rerender = computePerceptualDHash(treatPixels(again.raw), width, height, 4);
      recheck.push({ frame: sample.frame, time: sample.time, original: sample.dHash, rerender, hamming: hammingDistance64(sample.dHash, rerender) });
    }
    const maxRecheck = recheck.reduce((m, r) => Math.max(m, r.hamming), 0);
    determinism = { pass: recheck.length > 0 && maxRecheck <= DETERMINISM_MAX_HAMMING, threshold: DETERMINISM_MAX_HAMMING, maxHamming: maxRecheck, frames: recheck };
    console.log(`determinism: ${determinism.pass ? "PASS" : "FAIL"} (${recheck.length} out-of-order re-renders, max dHash Hamming ${maxRecheck} ≤ ${DETERMINISM_MAX_HAMMING})`);

    writeProgress(progressPath, totalToCapture, totalToCapture, "finishing");
  } catch (err) {
    for (const pipe of activePipes) pipe.abort();
    throw err;
  } finally {
    await browser.close().catch(() => undefined);
  }

  if (capturedCount === 0) throw new Error("No frames were captured.");

  // Zero-Warning Guard: fail if any Dawn or banned engine warning fired.
  const uniqueDawnWarnings = [...new Set(dawnWarnings)];
  const uniqueEngineWarnings = [...new Set(engineWarnings)];

  // Finalize streaming FFmpeg pipes.
  const pipeResults = await Promise.all(activePipes.map((p) => p.finalize()));
  const webmResult = pipeResults.find((r) => r.outPath === videoWebmPath);
  const mp4Result = pipeResults.find((r) => r.outPath === videoMp4Path);

  // Emit captions.vtt & captions.srt.
  const captionsInfo = writeCaptionsVttSrt(doc.dialogue, outDir);

  // Compute perceptual dHash motion delta summary.
  let dHashMaxHamming = 0;
  for (let i = 1; i < dHashSamples.length; i += 1) {
    const dist = hammingDistance64(dHashSamples[i - 1]!.dHash, dHashSamples[i]!.dHash);
    if (dist > dHashMaxHamming) dHashMaxHamming = dist;
  }

  // Body-motion summary & skeleton overlays (skipped cleanly when characters.length === 0).
  const bodyMotion = Array.from(bodyMotionByCharacter.values()).map((acc) => {
    const clipSource = Object.entries(acc.clipSources).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "unknown";
    const bones = Object.fromEntries(
      BODY_BONE_KEYS.map((bone) => {
        const s = acc.bones[bone];
        const min = s && s.min !== Infinity ? +s.min.toFixed(5) : 0;
        const max = s ? +s.max.toFixed(5) : 0;
        const mean = s && s.samples > 0 ? +(s.sumAbs / s.samples).toFixed(5) : 0;
        return [bone, { minRad: min, maxRad: max, rangeRad: +(max - min).toFixed(5), meanRad: mean }];
      })
    );
    return {
      characterId: acc.characterId,
      clipSource,
      clipSourceCounts: acc.clipSources,
      intentCounts: acc.intents,
      frames: acc.frames,
      maxBonesTouched: acc.maxBonesTouched,
      maxRotAmplitudeRad: +acc.maxRotAmplitudeRad.toFixed(5),
      maxTransAmplitude: +acc.maxTransAmplitude.toFixed(5),
      maxRootTranslation: +acc.maxRootTranslation.toFixed(5),
      reachedGLBRuntimeFrames: acc.reachedGLBRuntimeFrames,
      reachedGLBRuntime: acc.frames > 0 && acc.reachedGLBRuntimeFrames === acc.frames,
      bodyBoneRanges: bones
    };
  });

  const skeletonStrips: {
    characterId: string;
    intent: string;
    path: string;
    panelJointCounts: readonly number[];
    firstFinalMaxDiff: number;
  }[] = [];
  if (bodyMotion.length > 0) {
    const skeletonDir = resolve(outDir, "skeleton-overlays");
    mkdirSync(skeletonDir, { recursive: true });
    for (const c of bodyMotion) {
      const ranked = Object.entries(c.intentCounts).sort((a, b) => b[1] - a[1]);
      const dominant = ranked.find(([id]) => id !== "idle")?.[0] ?? ranked[0]?.[0] ?? "idle";
      try {
        const strip = buildSkeletonStrip({ intent: dominant });
        const png = await rawRgbaToPng(strip.rgba, strip.width, strip.height);
        const stripPath = resolve(skeletonDir, `${c.characterId}.png`);
        writeFileSync(stripPath, png);
        skeletonStrips.push({
          characterId: c.characterId,
          intent: strip.intent,
          path: stripPath,
          panelJointCounts: strip.panelJointCounts,
          firstFinalMaxDiff: strip.firstFinalMaxDiff
        });
      } catch (err) {
        console.warn(`  skeleton-overlay ${c.characterId}: SKIPPED (${(err as Error).message}).`);
      }
    }
  }

  // Write `label-boxes.json` (projected 3D label boxes for `scene readcheck`).
  const labelBoxesFile: LabelBoxesFileShape = { schema: "aura3d.label-boxes/1.0", aspect, width, height, samples: labelSamples };
  writeFileSync(resolve(outDir, "label-boxes.json"), `${JSON.stringify(labelBoxesFile, null, 2)}\n`, "utf8");

  // Write `rig-samples.json` (`aura3d.rig-samples/1.0`) for the rig-integrity + contact gates.
  const rigSamples = buildRigSamplesFile({
    doc,
    fps: frameRate,
    layout: rigLayout,
    frames: rigFrames,
    expectedCharacters: readyProof.characters.map((c) => c.id),
    ...(config.range ? { range: config.range } : {})
  });
  writeFileSync(resolve(outDir, RIG_SAMPLES_FILE), `${JSON.stringify(rigSamples)}\n`, "utf8");
  if (rigSamples.collector === "unavailable" && (readyProof.characters.length > 0 || rigSamples.contacts.length > 0)) {
    console.warn(`  rig-samples: host "${renderHost}" exposes no __auraCollectRigSamples__; rig-integrity/contact gates will fail closed.`);
  }

  // Write `plate-manifest.json` (`Aura3DPlateManifest` schema 1.1).
  const rel = (p: string): string => relative(outDir, p).replace(/\\/g, "/");
  const renderedDurationSec = Number((capturedCount / frameRate).toFixed(3));
  const plateManifest: Aura3DPlateManifest = {
    schema: "aura3d.plate-manifest/1.1",
    engineVersion: "6.5.3",
    backend: activeBackend,
    glRenderer,
    realGpuVerified,
    dpr: deviceScale,
    frameStride,
    aspect,
    alphaMode,
    fps: frameRate,
    width,
    height,
    durationSec: renderedDurationSec,
    frameCount: capturedCount,
    ...(videoWebmPath ? { videoWebm: rel(videoWebmPath) } : {}),
    videoMp4: videoMp4Path ? rel(videoMp4Path) : rel(videoWebmPath!),
    ...(config.exportPlates ? { framePattern: "frames/seq/frame-%04d.png" } : {}),
    stills: {
      first: "frames/first.png",
      dialogue: "frames/dialogue.png",
      action: "frames/action.png",
      final: "frames/final.png"
    },
    captionsVtt: rel(captionsInfo.vttPath),
    captionsSrt: rel(captionsInfo.srtPath),
    dialogue: (doc.dialogue?.lines ?? []).map((l) => ({
      id: l.lineId,
      speaker: l.speakerId,
      text: l.text,
      startSec: l.startTime,
      endSec: l.endTime,
      ...(l.words ? { words: l.words } : {})
    })),
    shots: doc.shots.map((sh) => ({
      shotId: sh.shotId,
      startSec: sh.startTime,
      endSec: sh.endTime,
      ...(sh.chapterTitle ? { chapterTitle: sh.chapterTitle } : {})
    })),
    audioOwnedBy: doc.audioMaster ? "prism" : "auravoice",
    engineTts: false,
    labelBoxesPath: "label-boxes.json",
    rigSamplesPath: RIG_SAMPLES_FILE,
    ...(temporal.enabled
      ? {
          temporalShutter: {
            shutterDeg: temporal.shutterDeg,
            subframes: temporal.mode === "auto" ? ("auto" as const) : temporal.mode,
            maxSubframesUsed,
            accumulationSpace: accumulationSpace ?? "display",
            warnings: [...temporalWarnings]
          }
        }
      : {}),
    ...(params.control ? { control: params.control } : {})
  };
  const manifestPath = resolve(outDir, "plate-manifest.json");
  writeFileSync(manifestPath, `${JSON.stringify(plateManifest, null, 2)}\n`, "utf8");

  const primaryVideoPath = videoWebmPath ?? videoMp4Path!;
  const primaryVideoBytes = webmResult?.bytes ?? mp4Result?.bytes ?? 0;

  const auraVoiceHandoff = {
    audioOwnedBy: doc.audioMaster ? "prism" : "auravoice",
    engineTts: false,
    dialogueLines: doc.dialogue?.lines.length ?? 0,
    captionCues: captionsInfo.cueCount,
    language: doc.dialogue?.language ?? "en",
    bridgeContract: "createAuraVoiceBridgePackage (src/render-plan.ts: dialogueTrack + captionTrack + visemeTrack)",
    note: "Silent 3D plate by design. AuraVoice / Kiro Prism owns TTS & broadcast audio mixing."
  };

  const summary = {
    kind: "animation-studio-live-3d-render",
    route: "live-route.html",
    renderHost,
    aspect,
    alphaMode,
    quality: { tier: quality, width, height, frameRate, deviceScale, fullPost: !lowFi },
    renderMode: { mode: renderMode.mode, style: renderMode.style, celApplies: renderMode.celApplies, notes: renderModeNotes() },
    framesDir,
    video: primaryVideoPath,
    videoBytes: primaryVideoBytes,
    silentVideoBytes: primaryVideoBytes,
    ...(videoMp4Path ? { videoMp4: videoMp4Path, videoMp4Bytes: mp4Result?.bytes ?? 0 } : {}),
    ...(videoWebmPath ? { videoWebm: videoWebmPath, videoWebmBytes: webmResult?.bytes ?? 0 } : {}),
    plateManifest: manifestPath,
    captionsVtt: captionsInfo.vttPath,
    captionsSrt: captionsInfo.srtPath,
    frameRate,
    episodeDuration,
    frameCount: capturedCount,
    toon: toonInfo,
    ready: readyProof,
    realGpuVerified,
    dawnWarnings: uniqueDawnWarnings,
    engineWarnings: uniqueEngineWarnings,
    dHashSamples,
    dHashMaxHamming,
    auraVoiceHandoff,
    stagedPerformance: Array.from(stagingByBeat.values()),
    captionProofs,
    seekProofs,
    mouthProof,
    bodyMotion,
    skeletonStrips,
    clipDecisionLog,
    determinism,
    temporalShutter: temporal.enabled
      ? { source: temporal.source, shutterDeg: temporal.shutterDeg, subframes: temporal.mode, maxSubframesUsed, accumulationSpace: accumulationSpace ?? "display", warnings: [...temporalWarnings] }
      : { source: "off" as const },
    ...(params.control ? { control: params.control } : {})
  };
  const summaryPath = resolve(outDir, "render-live-summary.json");
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  if (uniqueDawnWarnings.length > 0 || uniqueEngineWarnings.length > 0) {
    throw new Error(
      `ZERO_WARNING_GUARD_FAILED: dawnWarnings=${uniqueDawnWarnings.length}, engineWarnings=${uniqueEngineWarnings.length} :: ${[
        ...uniqueDawnWarnings,
        ...uniqueEngineWarnings
      ].join(" | ")}`
    );
  }

  console.log(`\n--- render-live (${aspect}) complete ---`);
  console.log(`host: ${renderHost} | backend: ${activeBackend} | gpu: ${glRenderer}`);
  console.log(`plate-manifest: ${manifestPath}`);
  if (videoMp4Path) console.log(`mp4: ${videoMp4Path} (${mp4Result?.bytes ?? 0} bytes)`);
  if (videoWebmPath) console.log(`webm: ${videoWebmPath} (${webmResult?.bytes ?? 0} bytes)`);
  console.log(`dHash samples: ${dHashSamples.length}, maxHamming=${dHashMaxHamming}, dawnWarnings=0, engineWarnings=0`);

  return {
    aspect,
    outDir,
    manifestPath,
    manifest: plateManifest,
    summaryPath,
    videoWebmPath,
    videoMp4Path
  };
}

export async function runRenderLive(config: RenderLiveCliConfig): Promise<readonly AspectRenderOutcome[]> {
  mkdirSync(config.outputDir, { recursive: true });
  const rootProgressPath = resolve(config.outputDir, "progress.json");
  writeProgress(rootProgressPath, 0, 1, "starting");

  const renderMode = resolveRenderMode();
  const loaded = await loadEpisodeDocument(config.documentPath);
  const { usingEmptyFallback } = loaded;
  let doc = loaded.doc;
  const USING_EMPTY_FALLBACK = !process.env.AURA_DOCUMENT && usingEmptyFallback;
  if (USING_EMPTY_FALLBACK) console.warn(EMPTY_DOCUMENT_NOTICE);

  // Look recipe: `apply.motionBlur` drives the temporal shutter; `--control` applies its control.overrides.
  const recipeId = config.controlRecipeId ?? doc.lookRecipeId;
  let recipe: ReturnType<typeof resolveLookRecipe>["recipe"] | undefined;
  let recipeWarning: string | undefined;
  if (config.control && !recipeId) {
    throw new Error("CONTROL_RECIPE_REQUIRED: --control needs a look recipe (document lookRecipeId, or --control-recipe <id>)");
  }
  if (recipeId) {
    try {
      recipe = resolveLookRecipe(recipeId).recipe;
    } catch (err) {
      if (config.control) throw err;
      recipeWarning = `look recipe ${recipeId}: ${(err as Error).message}`;
      console.warn(`[render-live] ${recipeWarning}`);
    }
  }
  let control: NonNullable<Aura3DPlateManifest["control"]> | undefined;
  let temporalConfig: Pick<RenderLiveCliConfig, "subframes" | "shutterDeg" | "noTemporal"> = config;
  if (config.control && recipe) {
    const plan = planControlTake(doc, recipe);
    doc = plan.doc;
    if (plan.render.disableMotionBlur) temporalConfig = { ...config, noTemporal: true };
    control = { recipeId: recipe.id, applied: true, overrides: recipe.control.overrides as Readonly<Record<string, unknown>>, changes: plan.changes, notes: plan.notes };
    console.log(`control take: recipe ${recipe.id} (${recipe.control.description})`);
    for (const c of plan.changes) console.log(`  ${c}`);
    for (const n of plan.notes) console.log(`  note: ${n}`);
  }
  const temporal = resolveTemporalShutterConfig(temporalConfig, recipe?.apply.motionBlur, recipeWarning);
  if (temporal.enabled) console.log(`temporal shutter: ${temporal.mode} subframes @ ${temporal.shutterDeg}° (${temporal.source})`);

  const server = await startWarmVite(TEMPLATE_ROOT, MONOREPO_ROOT);
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") {
    await server.close();
    throw new Error("Vite dev server did not expose a numeric port.");
  }

  const targetAspects: readonly ("16:9" | "9:16")[] =
    config.aspect === "both" ? ["16:9", "9:16"] : [config.aspect];

  const outcomes: AspectRenderOutcome[] = [];
  try {
    for (const aspect of targetAspects) {
      const ratioTag = aspect === "9:16" ? "9x16" : "16x9";
      const aspectDir = targetAspects.length > 1 ? resolve(config.outputDir, ratioTag) : config.outputDir;
      mkdirSync(aspectDir, { recursive: true });
      const outcome = await renderSingleAspect({
        doc,
        docPath: config.documentPath,
        aspect,
        outDir: aspectDir,
        progressPath: rootProgressPath,
        config,
        renderMode,
        serverPort: address.port,
        temporal,
        ...(control ? { control } : {})
      });
      outcomes.push(outcome);

      // When rendering `--aspect both`, also write top-level `plate-manifest-16x9.json` & `plate-manifest-9x16.json`
      // with paths relative to `config.outputDir` so Remotion `compose-editorial.ts` resolves them directly.
      if (targetAspects.length > 1) {
        const prefixed = (p: string): string => `${ratioTag}/${p.replace(/^\.\//, "")}`;
        const topManifest: Aura3DPlateManifest = {
          ...outcome.manifest,
          ...(outcome.manifest.videoWebm ? { videoWebm: prefixed(outcome.manifest.videoWebm) } : {}),
          videoMp4: prefixed(outcome.manifest.videoMp4),
          ...(outcome.manifest.framePattern ? { framePattern: prefixed(outcome.manifest.framePattern) } : {}),
          stills: {
            first: prefixed(outcome.manifest.stills.first),
            dialogue: prefixed(outcome.manifest.stills.dialogue),
            action: prefixed(outcome.manifest.stills.action),
            final: prefixed(outcome.manifest.stills.final)
          },
          captionsVtt: prefixed(outcome.manifest.captionsVtt),
          captionsSrt: prefixed(outcome.manifest.captionsSrt),
          ...(outcome.manifest.rigSamplesPath ? { rigSamplesPath: prefixed(outcome.manifest.rigSamplesPath) } : {})
        };
        writeFileSync(
          resolve(config.outputDir, `plate-manifest-${ratioTag}.json`),
          `${JSON.stringify(topManifest, null, 2)}\n`,
          "utf8"
        );
        if (aspect === "16:9") {
          writeFileSync(
            resolve(config.outputDir, "plate-manifest.json"),
            `${JSON.stringify(topManifest, null, 2)}\n`,
            "utf8"
          );
        }
      }
    }
  } finally {
    await server.close();
  }

  return outcomes;
}

const isDirectExecution =
  typeof process.argv[1] === "string" &&
  resolve(process.argv[1]) === resolve(__filename);

if (isDirectExecution) {
  const cfg = parseRenderLiveConfig(process.argv.slice(2), process.env);
  runRenderLive(cfg).catch((error: unknown) => {
    console.error("render-live failed:", error instanceof Error ? error.stack ?? error.message : error);
    process.exitCode = 1;
  });
}
