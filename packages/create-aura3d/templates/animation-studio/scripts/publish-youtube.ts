#!/usr/bin/env tsx
/**
 * publish-youtube.ts — Generalized YouTube Data API v3 publisher & release manifest builder.
 *
 * Autonomous safety model (zero manual human-signature gate, audience defaults to general-audience):
 * - Enforces `qc.json` `passed === true` automatically before building/uploading.
 * - Defaults to `privacyStatus: "unlisted"`, `madeForKids: false`, `containsSyntheticMedia: true`
 *   so YouTube Studio's automated Content ID & policy checks execute cleanly before going public.
 * - Auto-generates YouTube description chapter timestamps (`0:00 ...`) from `doc.shots` & `editorial.overlays`.
 * - `--dry-run` validates everything offline and writes `youtube-manifest.json` with zero network calls.
 * - `--unpublish <videoId>` reverts a published video to `private` and clears `publishAt`.
 * - `--privacy public` requires an automated independent review (`scene review`, LR-WP-5) that is
 *   `approved` for the exact SHA-256 of the MP4 being uploaded
 *   (`dist/episodes/review/<sha256>.json`); `unlisted`/`private` only warn when it is missing.
 *
 * Usage:
 *   tsx scripts/publish-youtube.ts --dir <dir> [--document <doc.json>]
 *     [--privacy unlisted|private|public] [--publish-at <iso>] [--dry-run]
 *   tsx scripts/publish-youtube.ts --unpublish <videoId> [--dir <dir>] [--dry-run]
 */

import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TEMPLATE_ROOT = resolve(__dirname, "..");

const ISO_8601_WITH_TZ_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export type YouTubePrivacyStatus = "unlisted" | "private" | "public";

export interface ChapterShotInput {
  readonly shotId?: string;
  readonly startTime?: number;
  readonly startSec?: number;
  readonly chapterTitle?: string;
}

export interface ChapterOverlayInput {
  readonly kind?: string;
  readonly startSec: number;
  readonly headline: string;
}

export interface YouTubeDocumentLike {
  readonly id?: string;
  readonly duration?: number;
  readonly shots?: readonly ChapterShotInput[];
  readonly dialogue?: { readonly language?: string };
  readonly editorial?: {
    readonly brandTitle?: string;
    readonly overlays?: readonly ChapterOverlayInput[];
  };
  readonly youtube?: {
    readonly format?: "short" | "long-form";
    readonly title?: string;
    readonly description?: string;
    readonly tags?: readonly string[];
    readonly categoryId?: string;
    readonly madeForKids?: boolean;
    readonly containsSyntheticMedia?: boolean;
    readonly privacyStatus?: YouTubePrivacyStatus;
    readonly publishAt?: string;
  };
}

export interface YouTubeReleaseManifest {
  readonly schema: "aura3d.youtube-manifest/1.0";
  readonly createdAt: string;
  readonly episodeId: string;
  readonly qcPassed: true;
  readonly qcSha256: string;
  /** Independent review status for the exact uploaded file (LR-WP-5). */
  readonly review: YouTubeReviewStatus;
  readonly chaptersText: string;
  readonly files: {
    readonly videoPath: string;
    readonly thumbnailPath: string | null;
    readonly captionsPath: string | null;
    readonly qcPath: string;
  };
  readonly videosInsert: {
    readonly endpoint: string;
    readonly mediaFile: string;
    readonly requestBody: {
      readonly snippet: {
        readonly title: string;
        readonly description: string;
        readonly tags: readonly string[];
        readonly categoryId: string;
        readonly defaultLanguage: string;
        readonly defaultAudioLanguage: string;
      };
      readonly status: {
        readonly privacyStatus: YouTubePrivacyStatus;
        readonly publishAt?: string;
        readonly selfDeclaredMadeForKids: boolean;
        readonly containsSyntheticMedia: boolean;
        readonly embeddable: boolean;
      };
    };
  };
  readonly captionsInsert: {
    readonly endpoint: string;
    readonly mediaFile: string;
    readonly requestBody: {
      readonly snippet: {
        readonly language: string;
        readonly name: string;
        readonly isDraft: boolean;
      };
    };
  } | null;
  readonly thumbnailsSet: {
    readonly endpoint: string;
    readonly mediaFile: string;
  } | null;
}

export interface YouTubeReviewStatus {
  readonly videoSha256: string;
  readonly approved: boolean;
  readonly reportPath: string | null;
  readonly firstWord?: string;
  readonly warning?: string;
}

export interface BuildYouTubeManifestOptions {
  readonly dir: string;
  /** Review reports dir (default `dist/episodes/review`). */
  readonly reviewDir?: string;
  /** Receives the review warning for unlisted/private uploads (default `console.warn`). */
  readonly warn?: (message: string) => void;
  readonly docPath?: string;
  readonly privacy?: YouTubePrivacyStatus;
  readonly publishAt?: string;
  readonly nowMs?: number;
}

export interface PublishYouTubeOptions extends BuildYouTubeManifestOptions {
  readonly dryRun?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface PublishYouTubeResult {
  readonly mode: "dry-run" | "live";
  readonly ok: true;
  readonly manifestPath: string;
  readonly manifest: YouTubeReleaseManifest;
  readonly videoId?: string;
  readonly watchUrl?: string;
}

export interface UnpublishYouTubeOptions {
  readonly videoId: string;
  readonly dir?: string;
  readonly dryRun?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface UnpublishYouTubeResult {
  readonly mode: "dry-run" | "live";
  readonly ok: true;
  readonly videoId: string;
  readonly dryRunPath?: string;
}

function sha256Hex(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Streaming SHA-256 of a file (same digest `scene review` keys its reports by). */
export function sha256OfFile(path: string): string {
  const hash = createHash("sha256");
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.allocUnsafe(1 << 20);
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      hash.update(buf.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

/**
 * Review gate (LR-WP-5): `public` needs `dist/episodes/review/<sha256>.json` with
 * `approved: true` for this exact file; `unlisted`/`private` return a warning instead.
 */
export function checkPublishReview(videoPath: string, privacy: YouTubePrivacyStatus, reviewDir: string): YouTubeReviewStatus {
  const videoSha256 = sha256OfFile(videoPath);
  const reportPath = join(reviewDir, `${videoSha256}.json`);
  const report = ((): { fileSha256?: string; approved?: boolean; hook?: boolean; firstWord?: string } | null => {
    if (!existsSync(reportPath)) return null;
    try {
      return JSON.parse(readFileSync(reportPath, "utf8")) as { fileSha256?: string; approved?: boolean; hook?: boolean; firstWord?: string };
    } catch {
      return null;
    }
  })();
  const valid = report !== null && report.fileSha256 === videoSha256 && report.hook !== true;
  const approved = valid && report!.approved === true;
  if (approved) return { videoSha256, approved: true, reportPath, ...(report!.firstWord ? { firstWord: report!.firstWord } : {}) };
  const why = !valid
    ? `no independent review for this exact file (sha256 ${videoSha256.slice(0, 12)}…)`
    : `the review for this exact file (sha256 ${videoSha256.slice(0, 12)}…) is not approved (firstWord=${report!.firstWord ?? "?"})`;
  if (privacy === "public") {
    throw new Error(
      `REVIEW_REQUIRED: a public (or scheduled --publish-at) upload needs an approved independent review: ${why}. ` +
        "Run `pnpm scene review --video <mp4>` (then fix blocking markers with `--fix-loop`), or publish unlisted/private."
    );
  }
  return { videoSha256, approved: false, reportPath: valid ? reportPath : null, ...(report?.firstWord ? { firstWord: report.firstWord } : {}), warning: `${why}; uploading ${privacy} without review approval` };
}

/** Formats seconds into canonical YouTube chapter timestamp (`0:00`, `1:05`, `1:02:03`). */
export function formatYouTubeTimestamp(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const secStr = String(secs).padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${secStr}`;
  }
  return `${mins}:${secStr}`;
}

/**
 * Pure helper generating YouTube description chapter lines (`0:00 ...`) from
 * `doc.shots` (`chapterTitle`) and optional `editorial.overlays` (`kind === "chapter"`).
 */
export function formatYouTubeChapters(
  shots: readonly ChapterShotInput[],
  overlays: readonly ChapterOverlayInput[] = []
): string {
  const entries: Array<{ sec: number; title: string }> = [];

  for (const shot of shots ?? []) {
    const label = String(shot.chapterTitle ?? "").replace(/\s+/g, " ").trim();
    if (!label) continue;
    const rawSec = shot.startTime ?? shot.startSec ?? 0;
    const sec = Math.max(0, Math.floor(Number.isFinite(rawSec) ? rawSec : 0));
    entries.push({ sec, title: label });
  }

  for (const ov of overlays ?? []) {
    if (ov.kind !== "chapter") continue;
    const label = String(ov.headline ?? "").replace(/\s+/g, " ").trim();
    if (!label) continue;
    const sec = Math.max(0, Math.floor(Number.isFinite(ov.startSec) ? ov.startSec : 0));
    entries.push({ sec, title: label });
  }

  if (entries.length === 0) return "";

  entries.sort((a, b) => a.sec - b.sec);

  // Deduplicate identical second markers (first entry wins).
  const deduped: Array<{ sec: number; title: string }> = [];
  const seenSecs = new Set<number>();
  for (const entry of entries) {
    if (seenSecs.has(entry.sec)) continue;
    seenSecs.add(entry.sec);
    deduped.push(entry);
  }

  // YouTube requires chapter lists to begin at 0:00 to activate timeline chapters.
  if (deduped.length > 0 && deduped[0]!.sec > 0) {
    deduped.unshift({ sec: 0, title: "Intro" });
  }

  return deduped.map((e) => `${formatYouTubeTimestamp(e.sec)} ${e.title}`).join("\n");
}

function discoverFile(dir: string, preferredNames: readonly string[], extRegex?: RegExp): string | null {
  for (const name of preferredNames) {
    const full = join(dir, name);
    if (existsSync(full)) return full;
  }
  if (extRegex && existsSync(dir)) {
    const found = readdirSync(dir)
      .filter((f) => extRegex.test(f))
      .sort()[0];
    if (found) return join(dir, found);
  }
  return null;
}

/**
 * Validates `qc.json` (`passed === true`) and constructs a complete YouTube Data API v3
 * release manifest (`privacyStatus: "unlisted"`, `madeForKids: false`, `containsSyntheticMedia: true`,
 * auto-generated chapter timestamps, captions, and thumbnail metadata).
 */
export function buildYouTubeReleaseManifest({
  dir,
  docPath,
  privacy,
  publishAt,
  nowMs = Date.now(),
  reviewDir,
  warn = (m: string) => console.warn(`[publish-youtube] warning: ${m}`)
}: BuildYouTubeManifestOptions): YouTubeReleaseManifest {
  if (!dir) {
    throw new Error("Missing required --dir <broadcastOutputDir>");
  }
  const outDir = resolve(dir);
  const qcPath = join(outDir, "qc.json");
  if (!existsSync(qcPath)) {
    throw new Error(`QC_REQUIRED: qc.json not found in ${outDir}. Run scripts/qc-broadcast.ts first.`);
  }

  const qcRaw = readFileSync(qcPath, "utf8");
  const qc = JSON.parse(qcRaw) as { passed?: boolean; videoPath?: string; episodeId?: string };
  if (qc.passed !== true) {
    throw new Error(`QC_FAILED: qc.json reported passed=${JSON.stringify(qc.passed)}. Refusing to publish failed broadcast.`);
  }

  const resolvedDocPath = docPath
    ? resolve(docPath)
    : existsSync(join(outDir, "working.document.json"))
      ? join(outDir, "working.document.json")
      : existsSync(join(TEMPLATE_ROOT, "dist", "scene", "working.document.json"))
        ? join(TEMPLATE_ROOT, "dist", "scene", "working.document.json")
        : null;

  const doc: YouTubeDocumentLike = resolvedDocPath && existsSync(resolvedDocPath)
    ? (JSON.parse(readFileSync(resolvedDocPath, "utf8")) as YouTubeDocumentLike)
    : {};

  const plateManifestPath = join(outDir, "plate-manifest.json");
  const plateManifest = existsSync(plateManifestPath)
    ? (JSON.parse(readFileSync(plateManifestPath, "utf8")) as { shots?: readonly ChapterShotInput[] })
    : null;

  const videoPath =
    (typeof qc.videoPath === "string" && existsSync(qc.videoPath) ? qc.videoPath : null) ??
    discoverFile(outDir, ["episode-master.mp4", "episode.mp4", "episode-3d.mp4"], /\.mp4$/i);
  if (!videoPath || !existsSync(videoPath)) {
    throw new Error(`Broadcast video MP4 not found in ${outDir}`);
  }

  const thumbnailPath = discoverFile(outDir, ["thumbnail.png", "thumbnail.jpg", "thumbnail.jpeg"]);
  const captionsPath = discoverFile(
    outDir,
    ["captions.srt", "captions.vtt", "captions.en.srt"],
    /\.(srt|vtt)$/i
  );

  const effectivePublishAt = publishAt ?? doc.youtube?.publishAt;
  if (effectivePublishAt !== undefined) {
    const trimmed = effectivePublishAt.trim();
    if (!ISO_8601_WITH_TZ_RE.test(trimmed)) {
      throw new Error(`Invalid --publish-at ISO-8601 timestamp with timezone: "${effectivePublishAt}"`);
    }
    const ms = Date.parse(trimmed);
    if (!Number.isFinite(ms) || ms <= nowMs) {
      throw new Error(`--publish-at (${effectivePublishAt}) must be strictly in the future`);
    }
  }

  // Default to "unlisted" so YouTube Studio Checks run automatically without blocking automation.
  // When scheduling with publishAt and no explicit privacy override, YouTube requires "private".
  const privacyStatus: YouTubePrivacyStatus =
    privacy ??
    doc.youtube?.privacyStatus ??
    (effectivePublishAt ? "private" : "unlisted");

  if (effectivePublishAt && privacyStatus !== "private") {
    throw new Error(
      `YouTube Data API requires privacyStatus="private" when scheduling publishAt (got "${privacyStatus}")`
    );
  }

  // A scheduled `publishAt` flips the video to public later, so it needs the same approval.
  const review = checkPublishReview(videoPath, effectivePublishAt ? "public" : privacyStatus, resolve(reviewDir ?? join(TEMPLATE_ROOT, "dist", "episodes", "review")));
  if (review.warning) warn(review.warning);

  const madeForKids = doc.youtube?.madeForKids ?? false;
  const containsSyntheticMedia = doc.youtube?.containsSyntheticMedia ?? true;
  const language = doc.dialogue?.language ?? "en";

  const shots = doc.shots ?? plateManifest?.shots ?? [];
  const chaptersText = formatYouTubeChapters(shots, doc.editorial?.overlays ?? []);

  const episodeId = doc.id ?? qc.episodeId ?? "aura3d-episode";
  const title = (doc.youtube?.title ?? doc.editorial?.brandTitle ?? episodeId).slice(0, 100);
  const baseDesc = (doc.youtube?.description ?? `${title}\n\nProduced with Aura3D Animation Studio.`).trim();
  const description =
    chaptersText && !baseDesc.includes("0:00")
      ? `${baseDesc}\n\nChapters:\n${chaptersText}`
      : baseDesc;

  const tags =
    Array.isArray(doc.youtube?.tags) && doc.youtube!.tags.length > 0
      ? doc.youtube!.tags
      : ["Aura3D", "3D Animation"];
  const categoryId = doc.youtube?.categoryId ?? "27"; // 27 = Education (general default)

  return {
    schema: "aura3d.youtube-manifest/1.0",
    createdAt: new Date().toISOString(),
    episodeId,
    qcPassed: true,
    qcSha256: sha256Hex(qcRaw),
    review,
    chaptersText,
    files: {
      videoPath,
      thumbnailPath,
      captionsPath,
      qcPath
    },
    videosInsert: {
      endpoint: "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      mediaFile: videoPath,
      requestBody: {
        snippet: {
          title,
          description,
          tags,
          categoryId,
          defaultLanguage: language,
          defaultAudioLanguage: language
        },
        status: {
          privacyStatus,
          ...(effectivePublishAt ? { publishAt: effectivePublishAt.trim() } : {}),
          selfDeclaredMadeForKids: madeForKids,
          containsSyntheticMedia,
          embeddable: true
        }
      }
    },
    captionsInsert: captionsPath
      ? {
          endpoint: "https://www.googleapis.com/upload/youtube/v3/captions?uploadType=multipart&part=snippet",
          mediaFile: captionsPath,
          requestBody: {
            snippet: {
              language,
              name: language === "en" ? "English" : language,
              isDraft: false
            }
          }
        }
      : null,
    thumbnailsSet: thumbnailPath
      ? {
          endpoint: "https://www.googleapis.com/upload/youtube/v3/thumbnails/set",
          mediaFile: thumbnailPath
        }
      : null
  };
}

async function resolveYouTubeAccessToken(env: NodeJS.ProcessEnv): Promise<string> {
  const direct = env.YOUTUBE_ACCESS_TOKEN ?? env.YOUTUBE_OAUTH_ACCESS_TOKEN;
  if (direct && direct.trim().length > 0) {
    return direct.trim();
  }

  const clientId = env.YOUTUBE_CLIENT_ID;
  const clientSecret = env.YOUTUBE_CLIENT_SECRET;
  const refreshToken = env.YOUTUBE_REFRESH_TOKEN;
  if (clientId && clientSecret && refreshToken) {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token"
      })
    });
    if (!res.ok) {
      throw new Error(`YouTube OAuth token refresh failed (HTTP ${res.status})`);
    }
    const tokenPayload = (await res.json()) as { access_token?: string };
    if (typeof tokenPayload.access_token === "string" && tokenPayload.access_token.length > 0) {
      return tokenPayload.access_token;
    }
  }

  throw new Error(
    "Missing YouTube OAuth credentials. Set YOUTUBE_ACCESS_TOKEN (or YOUTUBE_CLIENT_ID + YOUTUBE_CLIENT_SECRET + YOUTUBE_REFRESH_TOKEN), or pass --dry-run."
  );
}

/**
 * Validates `qc.json`, writes `youtube-manifest.json`, and either completes offline (`--dry-run`)
 * or uploads MP4 + thumbnail + captions via YouTube Data API v3.
 */
export async function publishToYouTube(options: PublishYouTubeOptions): Promise<PublishYouTubeResult> {
  const outDir = resolve(options.dir);
  const manifest = buildYouTubeReleaseManifest(options);
  const manifestPath = join(outDir, "youtube-manifest.json");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  if (options.dryRun) {
    return {
      mode: "dry-run",
      ok: true,
      manifestPath,
      manifest
    };
  }

  const accessToken = await resolveYouTubeAccessToken(options.env ?? process.env);
  const mp4Bytes = readFileSync(manifest.files.videoPath);

  // Step 1: Initiate resumable upload session.
  const initRes = await fetch(manifest.videosInsert.endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(mp4Bytes.byteLength),
      "X-Upload-Content-Type": "video/mp4"
    },
    body: JSON.stringify(manifest.videosInsert.requestBody)
  });
  if (!initRes.ok) {
    throw new Error(`videos.insert session init failed (${initRes.status}): ${(await initRes.text()).slice(0, 300)}`);
  }
  const uploadUrl = initRes.headers.get("location");
  if (!uploadUrl) {
    throw new Error("videos.insert response missing resumable Location header");
  }

  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Length": String(mp4Bytes.byteLength),
      "Content-Type": "video/mp4"
    },
    body: mp4Bytes
  });
  if (!putRes.ok) {
    throw new Error(`videos.insert media upload failed (${putRes.status}): ${(await putRes.text()).slice(0, 300)}`);
  }
  const uploaded = (await putRes.json()) as { id?: string };
  const videoId = uploaded.id;
  if (!videoId) {
    throw new Error("videos.insert response did not include a video id");
  }

  // Step 2: Upload 1280x720 thumbnail if present.
  if (manifest.thumbnailsSet && manifest.files.thumbnailPath) {
    const thumbBytes = readFileSync(manifest.files.thumbnailPath);
    const mime = manifest.files.thumbnailPath.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
    const thumbRes = await fetch(
      `${manifest.thumbnailsSet.endpoint}?videoId=${encodeURIComponent(videoId)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": mime,
          "Content-Length": String(thumbBytes.byteLength)
        },
        body: thumbBytes
      }
    );
    if (!thumbRes.ok) {
      throw new Error(`thumbnails.set failed (${thumbRes.status}): ${(await thumbRes.text()).slice(0, 300)}`);
    }
  }

  // Step 3: Upload SRT/VTT captions if present.
  if (manifest.captionsInsert && manifest.files.captionsPath) {
    const boundary = `aura3d_cap_${Date.now()}`;
    const captionBody = readFileSync(manifest.files.captionsPath, "utf8");
    const capMime = manifest.files.captionsPath.toLowerCase().endsWith(".vtt") ? "text/vtt" : "application/x-subrip";
    const metaJson = JSON.stringify({
      snippet: {
        ...manifest.captionsInsert.requestBody.snippet,
        videoId
      }
    });
    const multipart =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metaJson}\r\n` +
      `--${boundary}\r\nContent-Type: ${capMime}\r\n\r\n` +
      `${captionBody}\r\n--${boundary}--`;
    const capRes = await fetch(manifest.captionsInsert.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`
      },
      body: multipart
    });
    if (!capRes.ok) {
      throw new Error(`captions.insert failed (${capRes.status}): ${(await capRes.text()).slice(0, 300)}`);
    }
  }

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  writeFileSync(
    manifestPath,
    `${JSON.stringify({ ...manifest, uploadedVideoId: videoId, watchUrl }, null, 2)}\n`
  );

  return {
    mode: "live",
    ok: true,
    manifestPath,
    manifest,
    videoId,
    watchUrl
  };
}

/** Reverts a YouTube video to `privacyStatus: "private"` and clears any scheduled `publishAt`. */
export async function unpublishYouTubeVideo({
  videoId,
  dir,
  dryRun = false,
  env = process.env
}: UnpublishYouTubeOptions): Promise<UnpublishYouTubeResult> {
  const cleanId = String(videoId ?? "").trim();
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(cleanId)) {
    throw new Error(`Invalid YouTube videoId: ${JSON.stringify(videoId)}`);
  }

  const request = {
    method: "PUT",
    endpoint: "https://www.googleapis.com/youtube/v3/videos?part=status",
    requestBody: {
      id: cleanId,
      status: {
        privacyStatus: "private",
        publishAt: null
      }
    }
  };

  if (dryRun) {
    let dryRunPath: string | undefined;
    if (dir) {
      const outDir = resolve(dir);
      mkdirSync(outDir, { recursive: true });
      dryRunPath = join(outDir, "youtube-unpublish.dryrun.json");
      writeFileSync(dryRunPath, `${JSON.stringify(request, null, 2)}\n`);
    }
    return { mode: "dry-run", ok: true, videoId: cleanId, dryRunPath };
  }

  const accessToken = await resolveYouTubeAccessToken(env);
  const res = await fetch(request.endpoint, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8"
    },
    body: JSON.stringify(request.requestBody)
  });
  if (!res.ok) {
    throw new Error(`videos.update unpublish failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  }
  return { mode: "live", ok: true, videoId: cleanId };
}

interface PublishCliArgs {
  readonly dir: string;
  readonly docPath?: string;
  readonly privacy?: YouTubePrivacyStatus;
  readonly publishAt?: string;
  readonly dryRun: boolean;
  readonly unpublishVideoId?: string;
}

function parseCliArgs(argv: readonly string[]): PublishCliArgs {
  let dir = join(TEMPLATE_ROOT, "dist", "episodes", "broadcast");
  let docPath: string | undefined;
  let privacy: YouTubePrivacyStatus | undefined;
  let publishAt: string | undefined;
  let dryRun = false;
  let unpublishVideoId: string | undefined;

  const parsePrivacy = (val: string): YouTubePrivacyStatus => {
    if (val === "unlisted" || val === "private" || val === "public") return val;
    throw new Error(`Invalid --privacy "${val}". Expected unlisted, private, or public.`);
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = (): string | undefined => argv[i + 1];
    if (arg === "--dir" && next()) dir = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--dir=")) dir = resolve(process.cwd(), arg.slice("--dir=".length));
    else if (arg === "--document" && next()) docPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--document=")) docPath = resolve(process.cwd(), arg.slice("--document=".length));
    else if ((arg === "--privacy" || arg === "--privacy-status") && next()) privacy = parsePrivacy(argv[++i]!);
    else if (arg.startsWith("--privacy=")) privacy = parsePrivacy(arg.slice("--privacy=".length));
    else if (arg.startsWith("--privacy-status=")) privacy = parsePrivacy(arg.slice("--privacy-status=".length));
    else if (arg === "--publish-at" && next()) publishAt = argv[++i]!;
    else if (arg.startsWith("--publish-at=")) publishAt = arg.slice("--publish-at=".length);
    else if (arg === "--unpublish" && next()) unpublishVideoId = argv[++i]!;
    else if (arg.startsWith("--unpublish=")) unpublishVideoId = arg.slice("--unpublish=".length);
    else if (arg === "--dry-run") dryRun = true;
  }

  return { dir, docPath, privacy, publishAt, dryRun, unpublishVideoId };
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
  (async () => {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.unpublishVideoId) {
      const res = await unpublishYouTubeVideo({
        videoId: opts.unpublishVideoId,
        dir: opts.dir,
        dryRun: opts.dryRun
      });
      console.log(`[publish-youtube] unpublish (${res.mode}) ok for videoId=${res.videoId}`);
      return;
    }

    const res = await publishToYouTube({
      dir: opts.dir,
      docPath: opts.docPath,
      privacy: opts.privacy,
      publishAt: opts.publishAt,
      dryRun: opts.dryRun
    });
    console.log(
      `[publish-youtube] ${res.mode} ok -> ${res.manifestPath} ` +
        `(privacy=${res.manifest.videosInsert.requestBody.status.privacyStatus}, ` +
        `madeForKids=${res.manifest.videosInsert.requestBody.status.selfDeclaredMadeForKids}, ` +
        `synthetic=${res.manifest.videosInsert.requestBody.status.containsSyntheticMedia}` +
        `${res.watchUrl ? `, url=${res.watchUrl}` : ""})`
    );
  })().catch((err: unknown) => {
    console.error(`[publish-youtube] FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
