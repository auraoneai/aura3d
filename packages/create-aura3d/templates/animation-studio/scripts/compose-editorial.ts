/**
 * compose-editorial.ts — Hybrid Aura3D 6.4.1 Plate → Remotion 2D Editorial Compositor CLI.
 *
 * Reads `working.document.json` + aspect-matched `plate-manifest.json`, serves the plate
 * directory and archival cutaway images over an ephemeral loopback HTTP server (127.0.0.1,
 * with HTTP Range support and zero `file://` CORS failures), invokes Remotion CLI to render
 * `dist/episodes/editorial/<composition>-<16x9|9x16>.mp4`, runs mechanical `ffprobe`
 * validation, and emits `dist/episodes/editorial/editorial-summary.json`.
 *
 * Usage:
 *   tsx scripts/compose-editorial.ts [options]
 *     --document <path>        Path to EpisodeDocument JSON (default: dist/scene/working.document.json)
 *     --plate-manifest <path>  Explicit path to plate-manifest.json
 *     --composition <id>       Composition ID (ShortsVertical|DocMaster16x9|EpisodeCut|Hero3D12|Demo30|Trailer15|Data15|Portrait12|Voice20)
 *     --ratio <16:9|9:16|both> Aspect ratio target(s)
 *     --out-dir <path>         Output directory (default: dist/episodes/editorial)
 *     --dry-run                Validate props & composition resolution and print planned command without rendering
 */

import { spawn, spawnSync } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, extname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  AspectRatioId,
  Aura3DPlateManifest,
  EditorialCompositionId,
  EditorialCompositionProps,
  EditorialSpec,
  PlateDialogueEntry,
  PlateShotEntry,
  WordTimestamp,
} from "../editorial/src/types.js";
import type { EpisodeDocument } from "../src/episode-document.js";
import { resolveTimeline } from "../src/timing.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const TEMPLATE_ROOT = resolve(__dirname, "..");
export const EDITORIAL_DIR = resolve(TEMPLATE_ROOT, "editorial");
export const DEFAULT_DOC_PATH = resolve(TEMPLATE_ROOT, "dist", "scene", "working.document.json");
export const DEFAULT_PLATES_DIR = resolve(TEMPLATE_ROOT, "dist", "episodes", "scene");
export const DEFAULT_OUT_DIR = resolve(TEMPLATE_ROOT, "dist", "episodes", "editorial");

export const VALID_COMPOSITIONS: readonly EditorialCompositionId[] = [
  "ShortsVertical",
  "DocMaster16x9",
  "EpisodeCut",
  "Hero3D12",
  "Demo30",
  "Trailer15",
  "Data15",
  "Portrait12",
  "Voice20",
] as const;

const PORTRAIT_COMPOSITIONS = new Set<EditorialCompositionId>(["ShortsVertical", "Portrait12"]);
const LANDSCAPE_COMPOSITIONS = new Set<EditorialCompositionId>([
  "DocMaster16x9",
  "Hero3D12",
  "Demo30",
  "Trailer15",
  "Data15",
  "Voice20",
]);

export type RatioArg = "16:9" | "9:16" | "both";

export interface ComposeCliOptions {
  readonly documentPath: string;
  readonly documentExplicit: boolean;
  readonly plateManifestPath?: string;
  readonly composition?: EditorialCompositionId;
  readonly ratio?: RatioArg;
  readonly outDir: string;
  readonly dryRun: boolean;
  readonly help: boolean;
}

/** Minimal structural subset of EpisodeDocument read from JSON. */
export interface EpisodeDocumentSubset {
  readonly id?: string;
  readonly title?: string;
  readonly prompt?: string;
  readonly duration?: number;
  readonly editorial?: EditorialSpec;
  readonly shots?: readonly {
    readonly shotId: string;
    readonly startTime: number;
    readonly endTime: number;
    readonly chapterTitle?: string;
  }[];
  readonly dialogue?: {
    readonly language?: string;
    readonly lines?: readonly {
      readonly lineId: string;
      readonly speakerId: string;
      readonly text: string;
      readonly startTime: number;
      readonly endTime: number;
      readonly words?: readonly WordTimestamp[];
    }[];
  };
  readonly youtube?: {
    readonly title?: string;
  };
  /** BCP-47 locale (forwarded so the editorial layer sets lang/dir and mirrors RTL anchors). */
  readonly locale?: string;
  /** ExplainerMotion Foley events (beat punch source). */
  readonly soundEvents?: readonly { readonly id: string; readonly t: number; readonly sfx: string; readonly punch?: boolean }[];
}

export interface FfprobeValidationReport {
  readonly passed: boolean;
  readonly outputPath: string;
  readonly sizeBytes: number;
  readonly width: number;
  readonly height: number;
  readonly expectedWidth: number;
  readonly expectedHeight: number;
  readonly codec: string;
  readonly pixFmt: string;
  readonly fps: number;
  readonly durationSec: number;
  readonly streamCount: number;
  readonly errors: readonly string[];
}

export interface EditorialRenderRecord {
  readonly ratio: AspectRatioId;
  readonly ratioTag: "16x9" | "9x16";
  readonly composition: EditorialCompositionId;
  readonly outputPath: string;
  readonly plateManifestPath: string | null;
  readonly plannedCommand: readonly string[];
  readonly plannedCommandString: string;
  readonly props: EditorialCompositionProps;
  readonly durationMs: number;
  readonly ffprobe: FfprobeValidationReport | null;
  readonly passed: boolean;
}

export interface EditorialSummaryReport {
  readonly schema: "aura3d.editorial-summary/1.0";
  readonly generatedAt: string;
  readonly dryRun: boolean;
  readonly documentPath: string | null;
  readonly outDir: string;
  readonly renders: readonly EditorialRenderRecord[];
  readonly passed: boolean;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".json": "application/json; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".srt": "text/plain; charset=utf-8",
};

function mimeForPath(filePath: string): string {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

export function ratioToTag(ratio: AspectRatioId): "16x9" | "9x16" {
  return ratio === "9:16" ? "9x16" : "16x9";
}

export function expectedDimensionsForRatio(ratio: AspectRatioId): {
  readonly width: number;
  readonly height: number;
} {
  return ratio === "9:16" ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}

export function isValidCompositionId(value: string): value is EditorialCompositionId {
  return (VALID_COMPOSITIONS as readonly string[]).includes(value);
}

export function parseArgs(argv: readonly string[]): ComposeCliOptions {
  let documentPath = DEFAULT_DOC_PATH;
  let documentExplicit = false;
  let plateManifestPath: string | undefined;
  let composition: EditorialCompositionId | undefined;
  let ratio: RatioArg | undefined;
  let outDir = DEFAULT_OUT_DIR;
  let dryRun = false;
  let help = false;

  const takeValue = (index: number, flag: string): string => {
    const val = argv[index + 1];
    if (!val || val.startsWith("--")) {
      throw new Error(`Missing value for ${flag}`);
    }
    return val;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--document") {
      documentPath = resolve(takeValue(i, arg));
      documentExplicit = true;
      i += 1;
    } else if (arg === "--plate-manifest") {
      plateManifestPath = resolve(takeValue(i, arg));
      i += 1;
    } else if (arg === "--composition") {
      const val = takeValue(i, arg);
      if (!isValidCompositionId(val)) {
        throw new Error(
          `Unknown --composition "${val}". Valid IDs: ${VALID_COMPOSITIONS.join(", ")}`
        );
      }
      composition = val;
      i += 1;
    } else if (arg === "--ratio") {
      const val = takeValue(i, arg);
      if (val !== "16:9" && val !== "9:16" && val !== "both") {
        throw new Error(`Invalid --ratio "${val}". Expected 16:9, 9:16, or both.`);
      }
      ratio = val;
      i += 1;
    } else if (arg === "--out-dir") {
      outDir = resolve(takeValue(i, arg));
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {
    documentPath,
    documentExplicit,
    plateManifestPath,
    composition,
    ratio,
    outDir,
    dryRun,
    help,
  };
}

export function resolveTargetRatios(
  ratioArg: RatioArg | undefined,
  doc: EpisodeDocumentSubset | null,
  explicitComposition: EditorialCompositionId | undefined,
  explicitManifest: Aura3DPlateManifest | null
): readonly AspectRatioId[] {
  if (ratioArg === "both") return ["16:9", "9:16"];
  if (ratioArg === "16:9" || ratioArg === "9:16") return [ratioArg];

  if (explicitComposition) {
    if (PORTRAIT_COMPOSITIONS.has(explicitComposition)) return ["9:16"];
    if (LANDSCAPE_COMPOSITIONS.has(explicitComposition)) return ["16:9"];
  }

  if (doc?.editorial?.aspectRatios && doc.editorial.aspectRatios.length > 0) {
    const unique: AspectRatioId[] = [];
    for (const r of doc.editorial.aspectRatios) {
      if ((r === "16:9" || r === "9:16") && !unique.includes(r)) {
        unique.push(r);
      }
    }
    if (unique.length > 0) return unique;
  }

  if (explicitManifest?.aspect === "9:16" || explicitManifest?.aspect === "16:9") {
    return [explicitManifest.aspect];
  }

  const docComp = doc?.editorial?.composition;
  if (docComp && PORTRAIT_COMPOSITIONS.has(docComp)) return ["9:16"];
  return ["16:9"];
}

export function resolveCompositionForRatio(
  ratio: AspectRatioId,
  explicitComposition: EditorialCompositionId | undefined,
  doc: EpisodeDocumentSubset | null,
  multiRatio: boolean
): EditorialCompositionId {
  if (explicitComposition) {
    if (!multiRatio) return explicitComposition;
    // When rendering --ratio both, adapt opposing-orientation compositions gracefully
    if (ratio === "9:16" && LANDSCAPE_COMPOSITIONS.has(explicitComposition)) {
      return "ShortsVertical";
    }
    if (ratio === "16:9" && PORTRAIT_COMPOSITIONS.has(explicitComposition)) {
      return "DocMaster16x9";
    }
    return explicitComposition;
  }

  const docComp = doc?.editorial?.composition;
  if (docComp && isValidCompositionId(docComp)) {
    if (docComp === "EpisodeCut") return "EpisodeCut";
    if (ratio === "9:16" && PORTRAIT_COMPOSITIONS.has(docComp)) return docComp;
    if (ratio === "16:9" && LANDSCAPE_COMPOSITIONS.has(docComp)) return docComp;
    return ratio === "9:16" ? "ShortsVertical" : "DocMaster16x9";
  }

  return ratio === "9:16" ? "ShortsVertical" : "DocMaster16x9";
}

export function findPlateManifestPath(
  ratio: AspectRatioId,
  options: {
    readonly explicitPlateManifestPath?: string;
    readonly plateSource?: string;
    readonly searchBaseDir?: string;
  }
): string | null {
  const ratioTag = ratioToTag(ratio);
  const candidates: string[] = [];

  if (options.explicitPlateManifestPath) {
    const p = resolve(options.explicitPlateManifestPath);
    if (existsSync(p) && statSync(p).isDirectory()) {
      candidates.push(
        resolve(p, `plate-manifest-${ratioTag}.json`),
        resolve(p, ratioTag, "plate-manifest.json"),
        resolve(p, "plate-manifest.json")
      );
    } else {
      candidates.push(p);
    }
  }

  if (options.plateSource) {
    const srcPath = isAbsolute(options.plateSource)
      ? options.plateSource
      : resolve(TEMPLATE_ROOT, options.plateSource);
    if (existsSync(srcPath) && statSync(srcPath).isDirectory()) {
      candidates.push(
        resolve(srcPath, `plate-manifest-${ratioTag}.json`),
        resolve(srcPath, ratioTag, "plate-manifest.json"),
        resolve(srcPath, "plate-manifest.json")
      );
    } else {
      candidates.push(srcPath);
    }
  }

  const baseDir = options.searchBaseDir ?? DEFAULT_PLATES_DIR;
  candidates.push(
    resolve(baseDir, `plate-manifest-${ratioTag}.json`),
    resolve(baseDir, ratioTag, "plate-manifest.json"),
    resolve(baseDir, "plate-manifest.json")
  );

  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function readJsonFile<T>(filePath: string): T {
  const raw = readFileSync(filePath, "utf8");
  return JSON.parse(raw) as T;
}

interface StaticServerHandle {
  readonly baseUrl: string;
  readonly plateBaseUrl?: string;
  readonly cutawayUrlMap: Readonly<Record<string, string>>;
  readonly close: () => Promise<void>;
}

function serveFileWithRange(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string
): void {
  if (!existsSync(filePath)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const st = statSync(filePath);
  if (!st.isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const mime = mimeForPath(filePath);
  const total = st.size;
  const rangeHeader = req.headers.range;

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "no-store");

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.writeHead(416, { "Content-Range": `bytes */${total}` });
      res.end();
      return;
    }
    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      res.writeHead(416, { "Content-Range": `bytes */${total}` });
      res.end();
      return;
    }

    res.writeHead(206, {
      "Content-Type": mime,
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Content-Length": end - start + 1,
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": total,
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
}

function resolveLocalCutawayFile(
  imagePath: string,
  docDir: string | null,
  plateDir: string | null
): string | null {
  if (/^(https?:|data:|blob:)/i.test(imagePath)) return null;
  const probes: string[] = [];
  if (isAbsolute(imagePath)) {
    probes.push(imagePath);
  } else {
    if (plateDir) probes.push(resolve(plateDir, imagePath));
    if (docDir) probes.push(resolve(docDir, imagePath));
    probes.push(resolve(TEMPLATE_ROOT, imagePath));
    probes.push(resolve(TEMPLATE_ROOT, "public", imagePath));
  }
  for (const probe of probes) {
    if (existsSync(probe) && statSync(probe).isFile()) {
      return probe;
    }
  }
  return null;
}

async function startEphemeralAssetServer(options: {
  readonly plateDir: string | null;
  readonly cutawayPaths: readonly string[];
  readonly docDir: string | null;
}): Promise<StaticServerHandle> {
  const cutawayRouteToFile = new Map<string, string>();
  const cutawayPathToRoute = new Map<string, string>();

  options.cutawayPaths.forEach((rawPath, index) => {
    const localFile = resolveLocalCutawayFile(rawPath, options.docDir, options.plateDir);
    if (localFile) {
      const safeName = encodeURIComponent(basename(localFile));
      const route = `/cutaways/${index}/${safeName}`;
      cutawayRouteToFile.set(route, localFile);
      cutawayPathToRoute.set(rawPath, route);
    }
  });

  const resolvedPlateDir = options.plateDir ? resolve(options.plateDir) : null;

  const server: Server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname.startsWith("/cutaways/")) {
      const file = cutawayRouteToFile.get(reqUrl.pathname) ?? cutawayRouteToFile.get(pathname);
      if (file) {
        serveFileWithRange(req, res, file);
        return;
      }
      res.writeHead(404);
      res.end("Cutaway not found");
      return;
    }

    if (resolvedPlateDir && pathname.startsWith("/plate/")) {
      const rel = pathname.slice("/plate/".length);
      const target = resolve(resolvedPlateDir, rel);
      if (!target.startsWith(`${resolvedPlateDir}/`) && target !== resolvedPlateDir) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      serveFileWithRange(req, res, target);
      return;
    }

    res.writeHead(404);
    res.end("Not Found");
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const cutawayUrlMap: Record<string, string> = {};
  for (const [rawPath, route] of cutawayPathToRoute.entries()) {
    cutawayUrlMap[rawPath] = `${baseUrl}${route}`;
  }

  return {
    baseUrl,
    plateBaseUrl: resolvedPlateDir ? `${baseUrl}/plate` : undefined,
    cutawayUrlMap,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

export function buildCompositionProps(options: {
  readonly ratio: AspectRatioId;
  readonly composition: EditorialCompositionId;
  readonly doc: EpisodeDocumentSubset | null;
  readonly plateManifest: Aura3DPlateManifest | null;
  readonly plateBaseUrl?: string;
  readonly cutawayUrlMap?: Readonly<Record<string, string>>;
  readonly reviewMarkers?: EditorialCompositionProps["reviewMarkers"];
}): EditorialCompositionProps {
  const { ratio, composition, doc, plateManifest, plateBaseUrl, cutawayUrlMap, reviewMarkers } = options;

  // Merge document dialogue/shots into manifest when manifest lacks them
  let hydratedManifest: Aura3DPlateManifest | undefined;
  if (plateManifest) {
    const docDialogue: readonly PlateDialogueEntry[] = (doc?.dialogue?.lines ?? []).map((line) => ({
      id: line.lineId,
      speaker: line.speakerId,
      text: line.text,
      startSec: line.startTime,
      endSec: line.endTime,
      ...(line.words ? { words: line.words } : {}),
    }));
    const docShots: readonly PlateShotEntry[] = (doc?.shots ?? []).map((shot) => ({
      shotId: shot.shotId,
      startSec: shot.startTime,
      endSec: shot.endTime,
      ...(shot.chapterTitle ? { chapterTitle: shot.chapterTitle } : {}),
    }));

    hydratedManifest = {
      ...plateManifest,
      dialogue:
        plateManifest.dialogue && plateManifest.dialogue.length > 0
          ? plateManifest.dialogue
          : docDialogue,
      shots:
        plateManifest.shots && plateManifest.shots.length > 0
          ? plateManifest.shots
          : docShots,
    };
  }

  const editorial: EditorialSpec = {
    composition,
    fps:
      doc?.editorial?.fps ??
      (hydratedManifest?.fps === 24 || hydratedManifest?.fps === 60 ? hydratedManifest.fps : 30),
    aspectRatios: doc?.editorial?.aspectRatios ?? [ratio],
    brandTitle: doc?.editorial?.brandTitle ?? "AURAONE",
    accentColor: doc?.editorial?.accentColor ?? "#58D8FF",
    burnCaptions: doc?.editorial?.burnCaptions ?? true,
    wordHighlightCaptions:
      doc?.editorial?.wordHighlightCaptions ?? (ratio === "9:16" || composition === "ShortsVertical"),
    shortsSafeArea:
      doc?.editorial?.shortsSafeArea ?? (ratio === "9:16" && composition === "ShortsVertical"),
    transitionStyle: doc?.editorial?.transitionStyle ?? "onetake-carry",
    overlays: doc?.editorial?.overlays ?? [],
    ...(doc?.editorial?.cutaways ? { cutaways: doc.editorial.cutaways } : {}),
    ...(doc?.editorial?.thumbnail ? { thumbnail: doc.editorial.thumbnail } : {}),
    ...(doc?.editorial?.plateSource ? { plateSource: doc.editorial.plateSource } : {}),
    // ExplainerMotion style fields (style packs / WP-5): forwarded verbatim when present.
    ...(doc?.editorial?.captionPreset ? { captionPreset: doc.editorial.captionPreset } : {}),
    ...(doc?.editorial?.beatPunch ? { beatPunch: doc.editorial.beatPunch } : {}),
    ...(doc?.editorial?.palette ? { palette: doc.editorial.palette } : {}),
    ...(doc?.editorial?.typography ? { typography: doc.editorial.typography } : {}),
  };
  const soundEvents = (doc?.soundEvents ?? []).map((ev) => ({
    id: ev.id,
    t: ev.t,
    sfx: ev.sfx,
    ...(ev.punch ? { punch: true } : {}),
  }));

  // Title fallback: a storyboarded doc may carry no youtube/title/prompt — use its opening title
  // overlay, never the composition's demo default.
  const openingTitle = (doc?.editorial?.overlays ?? []).find((o) => o.kind === "title" && o.startSec <= 0.5)?.headline;
  const title = doc?.youtube?.title ?? doc?.title ?? doc?.prompt ?? openingTitle;
  const plateVideoUrl =
    hydratedManifest?.videoMp4 && plateBaseUrl
      ? `${plateBaseUrl.replace(/\/+$/, "")}/${hydratedManifest.videoMp4.replace(/^\/+/, "")}`
      : undefined;

  return {
    // Always set both: Remotion merges input props over defaultProps, so an omitted title or
    // subtitle would render the composition's demo copy (a black-hole Short) on any episode.
    title: title ?? "",
    subtitle: "",
    aspect: ratio,
    editorial,
    ...(hydratedManifest ? { plateManifest: hydratedManifest } : {}),
    ...(plateBaseUrl ? { plateBaseUrl } : {}),
    ...(plateVideoUrl ? { plateVideoUrl } : {}),
    ...(cutawayUrlMap && Object.keys(cutawayUrlMap).length > 0 ? { cutawayUrlMap } : {}),
    ...(soundEvents.length > 0 ? { soundEvents } : {}),
    ...(doc?.locale && doc.locale !== "en" ? { locale: doc.locale } : {}),
    ...(reviewMarkers && reviewMarkers.length > 0 ? { reviewMarkers } : {}),
  };
}

export const DEFAULT_REVIEW_MARKERS_PATH = resolve(TEMPLATE_ROOT, "dist", "episodes", "review", "review-markers.json");

/** Review markers (LR-WP-5) written by `scene review`; shown only in Remotion Studio, never in renders. */
export function readReviewMarkersFile(path: string = DEFAULT_REVIEW_MARKERS_PATH): EditorialCompositionProps["reviewMarkers"] {
  if (!existsSync(path)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { reviewMarkers?: unknown };
    return Array.isArray(parsed.reviewMarkers) ? (parsed.reviewMarkers as EditorialCompositionProps["reviewMarkers"]) : undefined;
  } catch {
    return undefined;
  }
}

function parseFrameRate(raw: string | undefined): number {
  if (!raw) return 0;
  const parts = raw.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    return den > 0 ? num / den : 0;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export function probeVideoFile(
  outputPath: string,
  expectedRatio: AspectRatioId
): FfprobeValidationReport {
  const expected = expectedDimensionsForRatio(expectedRatio);
  const errors: string[] = [];

  if (!existsSync(outputPath)) {
    return {
      passed: false,
      outputPath,
      sizeBytes: 0,
      width: 0,
      height: 0,
      expectedWidth: expected.width,
      expectedHeight: expected.height,
      codec: "",
      pixFmt: "",
      fps: 0,
      durationSec: 0,
      streamCount: 0,
      errors: [`Output file does not exist: ${outputPath}`],
    };
  }

  const sizeBytes = statSync(outputPath).size;
  if (sizeBytes <= 0) {
    errors.push("Output MP4 file size is 0 bytes.");
  }

  const probe = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", outputPath],
    { encoding: "utf8" }
  );

  if (probe.error) {
    errors.push(`ffprobe spawn error: ${probe.error.message}`);
    return {
      passed: false,
      outputPath,
      sizeBytes,
      width: 0,
      height: 0,
      expectedWidth: expected.width,
      expectedHeight: expected.height,
      codec: "",
      pixFmt: "",
      fps: 0,
      durationSec: 0,
      streamCount: 0,
      errors,
    };
  }

  if (probe.status !== 0) {
    errors.push(`ffprobe exited with status ${probe.status}: ${probe.stderr.trim()}`);
    return {
      passed: false,
      outputPath,
      sizeBytes,
      width: 0,
      height: 0,
      expectedWidth: expected.width,
      expectedHeight: expected.height,
      codec: "",
      pixFmt: "",
      fps: 0,
      durationSec: 0,
      streamCount: 0,
      errors,
    };
  }

  const parsed = JSON.parse(probe.stdout) as {
    readonly streams?: readonly {
      readonly codec_type?: string;
      readonly codec_name?: string;
      readonly pix_fmt?: string;
      readonly width?: number;
      readonly height?: number;
      readonly r_frame_rate?: string;
      readonly avg_frame_rate?: string;
      readonly duration?: string;
    }[];
    readonly format?: {
      readonly duration?: string;
    };
  };

  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video");
  if (!video) {
    errors.push("No video stream found in rendered MP4.");
  }

  const width = video?.width ?? 0;
  const height = video?.height ?? 0;
  const codec = video?.codec_name ?? "";
  const pixFmt = video?.pix_fmt ?? "";
  const fps = parseFrameRate(video?.avg_frame_rate || video?.r_frame_rate);
  const durationSec = Number(parsed.format?.duration ?? video?.duration ?? 0) || 0;

  if (width !== expected.width || height !== expected.height) {
    errors.push(
      `Resolution mismatch: got ${width}x${height}, expected ${expected.width}x${expected.height}.`
    );
  }
  if (codec !== "h264") {
    errors.push(`Unexpected video codec "${codec}" (expected "h264").`);
  }
  if (durationSec <= 0) {
    errors.push(`Invalid video duration: ${durationSec}s.`);
  }
  if (fps <= 0) {
    errors.push(`Invalid video frame rate: ${fps}.`);
  }

  return {
    passed: errors.length === 0,
    outputPath,
    sizeBytes,
    width,
    height,
    expectedWidth: expected.width,
    expectedHeight: expected.height,
    codec,
    pixFmt,
    fps: Math.round(fps * 100) / 100,
    durationSec: Math.round(durationSec * 1000) / 1000,
    streamCount: streams.length,
    errors,
  };
}

function buildRemotionCommand(options: {
  readonly composition: EditorialCompositionId;
  readonly outputPath: string;
  readonly propsPath: string;
}): { readonly bin: string; readonly args: readonly string[]; readonly display: readonly string[] } {
  const localBin = resolve(EDITORIAL_DIR, "node_modules", ".bin", "remotion");
  const remotionArgs = [
    "render",
    "src/index.ts",
    options.composition,
    options.outputPath,
    `--props=${options.propsPath}`,
    "--codec=h264",
    "--pixel-format=yuv420p",
    "--concurrency=1",
  ];

  if (existsSync(localBin)) {
    return {
      bin: localBin,
      args: remotionArgs,
      display: ["npx", "remotion", ...remotionArgs],
    };
  }
  return {
    bin: "npx",
    args: ["remotion", ...remotionArgs],
    display: ["npx", "remotion", ...remotionArgs],
  };
}

function runRemotionAsync(
  bin: string,
  args: readonly string[],
  cwd: string
): Promise<number> {
  return new Promise<number>((resolveCode, rejectCode) => {
    const child = spawn(bin, [...args], {
      cwd,
      stdio: "inherit",
      env: { ...process.env },
    });
    child.once("error", rejectCode);
    child.once("close", (code) => resolveCode(code ?? 1));
  });
}

function printHelp(): void {
  console.log(`compose-editorial.ts — Render Aura3D 6.4.1 plates through Remotion Editorial

Options:
  --document <path>        Path to EpisodeDocument JSON (default: dist/scene/working.document.json)
  --plate-manifest <path>  Explicit path to plate-manifest.json
  --composition <id>       Composition ID (${VALID_COMPOSITIONS.join(" | ")})
  --ratio <16:9|9:16|both> Aspect ratio target(s)
  --out-dir <path>         Output directory (default: dist/episodes/editorial)
  --dry-run                Validate props & composition resolution without launching browser
  --help, -h               Show this help text
`);
}

export async function runComposeEditorial(argv: readonly string[]): Promise<EditorialSummaryReport> {
  const opts = parseArgs(argv);
  if (opts.help) {
    printHelp();
    return {
      schema: "aura3d.editorial-summary/1.0",
      generatedAt: new Date().toISOString(),
      dryRun: true,
      documentPath: null,
      outDir: opts.outDir,
      renders: [],
      passed: true,
    };
  }

  let doc: EpisodeDocumentSubset | null = null;
  if (existsSync(opts.documentPath)) {
    // Relative timing (P3-WP-4): compose from the resolved copy.
    doc = resolveTimeline(readJsonFile<EpisodeDocument>(opts.documentPath)).doc as unknown as EpisodeDocumentSubset;
  } else if (opts.documentExplicit) {
    throw new Error(`Document file not found: ${opts.documentPath}`);
  } else if (!opts.plateManifestPath && !opts.composition) {
    throw new Error(
      `No working document found at ${opts.documentPath}. Pass --document, --plate-manifest, or --composition.`
    );
  }

  const explicitManifest =
    opts.plateManifestPath && existsSync(opts.plateManifestPath) && statSync(opts.plateManifestPath).isFile()
      ? readJsonFile<Aura3DPlateManifest>(opts.plateManifestPath)
      : null;

  if (opts.plateManifestPath && !existsSync(opts.plateManifestPath)) {
    throw new Error(`Plate manifest not found: ${opts.plateManifestPath}`);
  }

  const ratios = resolveTargetRatios(opts.ratio, doc, opts.composition, explicitManifest);
  const multiRatio = ratios.length > 1;

  mkdirSync(opts.outDir, { recursive: true });

  const renders: EditorialRenderRecord[] = [];
  const docDir = doc ? dirname(opts.documentPath) : null;
  const reviewMarkers = readReviewMarkersFile();

  for (const ratio of ratios) {
    const startedAt = Date.now();
    const ratioTag = ratioToTag(ratio);
    const composition = resolveCompositionForRatio(ratio, opts.composition, doc, multiRatio);
    const manifestPath = findPlateManifestPath(ratio, {
      explicitPlateManifestPath: opts.plateManifestPath,
      plateSource: doc?.editorial?.plateSource,
    });
    const plateManifest = manifestPath ? readJsonFile<Aura3DPlateManifest>(manifestPath) : null;
    const plateDir = manifestPath ? dirname(manifestPath) : null;
    const outputPath = resolve(opts.outDir, `${composition}-${ratioTag}.mp4`);
    const propsFilePath = resolve(opts.outDir, `.props-${composition}-${ratioTag}.json`);

    if (opts.dryRun) {
      const previewBaseUrl = plateDir ? "http://127.0.0.1:<ephemeral-port>/plate" : undefined;
      const previewCutawayMap: Record<string, string> = {};
      (doc?.editorial?.cutaways ?? []).forEach((card, idx) => {
        previewCutawayMap[card.imagePath] =
          `http://127.0.0.1:<ephemeral-port>/cutaways/${idx}/${encodeURIComponent(basename(card.imagePath))}`;
      });
      const props = buildCompositionProps({
        ratio,
        composition,
        doc,
        plateManifest,
        plateBaseUrl: previewBaseUrl,
        cutawayUrlMap: previewCutawayMap,
        reviewMarkers,
      });
      const cmd = buildRemotionCommand({ composition, outputPath, propsPath: propsFilePath });
      const plannedCommandString = cmd.display.join(" ");

      console.log(`[dry-run] ratio=${ratio} composition=${composition}`);
      console.log(`[dry-run] plateManifest=${manifestPath ?? "NONE (fallback NO_PLATE_RENDERED)"}`);
      console.log(`[dry-run] command=${plannedCommandString}`);
      console.log(`[dry-run] props=${JSON.stringify(props, null, 2)}`);

      renders.push({
        ratio,
        ratioTag,
        composition,
        outputPath,
        plateManifestPath: manifestPath,
        plannedCommand: cmd.display,
        plannedCommandString,
        props,
        durationMs: Date.now() - startedAt,
        ffprobe: null,
        passed: true,
      });
      continue;
    }

    const cutawayPaths = (doc?.editorial?.cutaways ?? []).map((c) => c.imagePath);
    const server = await startEphemeralAssetServer({
      plateDir,
      cutawayPaths,
      docDir,
    });

    try {
      const props = buildCompositionProps({
        ratio,
        composition,
        doc,
        plateManifest,
        plateBaseUrl: server.plateBaseUrl,
        cutawayUrlMap: server.cutawayUrlMap,
        reviewMarkers,
      });

      writeFileSync(propsFilePath, `${JSON.stringify(props, null, 2)}\n`, "utf8");
      const cmd = buildRemotionCommand({ composition, outputPath, propsPath: propsFilePath });
      const plannedCommandString = cmd.display.join(" ");

      console.log(`[compose] rendering ${composition} (${ratio}) -> ${outputPath}`);
      console.log(`[compose] asset server: ${server.baseUrl}`);

      const exitCode = await runRemotionAsync(cmd.bin, cmd.args, EDITORIAL_DIR);
      if (exitCode !== 0) {
        throw new Error(
          `Remotion render failed for ${composition} (${ratio}) with exit code ${exitCode}`
        );
      }

      const probeReport = probeVideoFile(outputPath, ratio);
      renders.push({
        ratio,
        ratioTag,
        composition,
        outputPath,
        plateManifestPath: manifestPath,
        plannedCommand: cmd.display,
        plannedCommandString,
        props,
        durationMs: Date.now() - startedAt,
        ffprobe: probeReport,
        passed: probeReport.passed,
      });

      if (!probeReport.passed) {
        throw new Error(
          `ffprobe validation failed for ${outputPath}:\n - ${probeReport.errors.join("\n - ")}`
        );
      }
      console.log(
        `[compose] ok ${composition} (${probeReport.width}x${probeReport.height} ${probeReport.codec} @ ${probeReport.fps}fps, ${probeReport.durationSec}s, ${probeReport.sizeBytes} bytes)`
      );
    } finally {
      await server.close();
      if (existsSync(propsFilePath)) {
        rmSync(propsFilePath, { force: true });
      }
    }
  }

  const summary: EditorialSummaryReport = {
    schema: "aura3d.editorial-summary/1.0",
    generatedAt: new Date().toISOString(),
    dryRun: opts.dryRun,
    documentPath: doc ? opts.documentPath : null,
    outDir: opts.outDir,
    renders,
    passed: renders.every((r) => r.passed),
  };

  const summaryPath = resolve(opts.outDir, "editorial-summary.json");
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  console.log(`[compose] wrote summary -> ${summaryPath}`);

  return summary;
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  runComposeEditorial(process.argv.slice(2)).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[compose-editorial] ERROR: ${message}`);
    process.exit(1);
  });
}
