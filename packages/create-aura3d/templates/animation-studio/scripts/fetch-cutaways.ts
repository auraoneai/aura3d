#!/usr/bin/env tsx
/**
 * fetch-cutaways.ts — Archival & Editorial Cutaway Fetcher for Aura3D Animation Studio.
 *
 * Fetches commercial-safe cutaway imagery from:
 *   - `--source nasa`        — NASA Image & Video Library (100% Public Domain, zero API key)
 *   - `--source wikimedia`   — Wikimedia Commons (strictly filtered to PD / CC0 / CC BY / CC BY-SA; never NC/ND/ARR)
 *   - `--source prism-image` — Kiro Prism editorial still generation (`PRISM_API_KEY`, labeled "Editorial Illustration (AI)")
 *
 * Saves assets to `dist/episodes/cutaways/<id>.<ext>`, records provenance in
 * `dist/episodes/cutaways/cutaway-provenance.json`, and attaches an `EditorialCutawayCard`
 * onto `working.document.json` (`doc.editorial.cutaways`).
 *
 * Usage:
 *   tsx scripts/fetch-cutaways.ts --query "Saturn rings Cassini" --id saturn-cassini --start 8 --end 14
 *     [--source nasa|wikimedia|prism-image] [--layout pip|split|full-frame]
 *     [--caption "..."] [--document <doc.json>] [--out-dir <dir>] [--dry-run]
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TEMPLATE_ROOT = resolve(__dirname, "..");

const DEFAULT_PRISM_BASE_URL = "https://prism.auraone.ai";
const NASA_SEARCH_BASE = "https://images-api.nasa.gov/search";
const WIKIMEDIA_API_BASE = "https://commons.wikimedia.org/w/api.php";

export type CutawaySource = "nasa" | "wikimedia" | "prism-image";
export type CutawayLayout = "pip" | "split" | "full-frame";

export interface EditorialCutawayCard {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly imagePath: string;
  readonly layout: CutawayLayout;
  readonly caption?: string;
  readonly sourceCredit?: string;
}

export interface EpisodeDocumentWithEditorial {
  readonly id?: string;
  readonly duration?: number;
  readonly editorial?: {
    readonly composition?: string;
    readonly fps?: number;
    readonly aspectRatios?: readonly ("16:9" | "9:16")[];
    readonly overlays?: readonly unknown[];
    readonly cutaways?: readonly EditorialCutawayCard[];
    readonly [key: string]: unknown;
  };
  readonly [key: string]: unknown;
}

export interface NasaAssetCandidate {
  readonly nasaId: string;
  readonly title: string;
  readonly description: string;
  readonly imageUrl: string;
  readonly collectionUrl?: string;
  readonly sourceUrl: string;
  readonly sourceCredit: string;
  readonly dateCreated?: string;
}

export interface WikimediaAssetCandidate {
  readonly pageId: number;
  readonly title: string;
  readonly imageUrl: string;
  readonly sourceUrl: string;
  readonly licenseShortName: string;
  readonly licenseUrl?: string;
  readonly artist: string;
  readonly sourceCredit: string;
  readonly width?: number;
  readonly height?: number;
}

export interface CutawayProvenanceRecord {
  readonly id: string;
  readonly query: string;
  readonly source: CutawaySource;
  readonly imagePath: string;
  readonly imageUrl?: string;
  readonly sourceUrl?: string;
  readonly nasaId?: string;
  readonly license?: string;
  readonly artist?: string;
  readonly sourceCredit: string;
  readonly fetchedAt: string;
  readonly dryRun: boolean;
}

export interface FetchCutawayOptions {
  readonly query: string;
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly source?: CutawaySource;
  readonly layout?: CutawayLayout;
  readonly caption?: string;
  readonly documentPath?: string;
  readonly outDir?: string;
  readonly dryRun?: boolean;
  readonly updateDocument?: boolean;
  readonly prismBaseUrl?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface FetchCutawayResult {
  readonly dryRun: boolean;
  readonly plannedApiUrl: string;
  readonly cutaway: EditorialCutawayCard;
  readonly provenance: CutawayProvenanceRecord;
  readonly provenancePath: string;
  readonly documentUpdated: boolean;
  readonly documentPath: string | null;
}

function stripHtmlTags(raw: string | undefined): string {
  return String(raw ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, "\"")
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function isRasterImageUrl(url: string): boolean {
  const clean = url.split("?")[0]!.toLowerCase();
  return /\.(jpe?g|png|webp)$/.test(clean);
}

function inferImageExtension(url: string, contentType?: string | null): string {
  const ct = String(contentType ?? "").toLowerCase();
  if (ct.includes("png")) return ".png";
  if (ct.includes("webp")) return ".webp";
  if (ct.includes("jpeg") || ct.includes("jpg")) return ".jpg";
  const ext = extname(url.split("?")[0] ?? "").toLowerCase();
  if (ext === ".jpeg" || ext === ".jpg") return ".jpg";
  if (ext === ".png" || ext === ".webp") return ext;
  return ".jpg";
}

/** Builds the canonical API endpoint URL for a cutaway source + query (used in live fetch & `--dry-run`). */
export function buildCutawaySearchUrl(
  source: CutawaySource,
  query: string,
  prismBaseUrl = DEFAULT_PRISM_BASE_URL
): string {
  const q = encodeURIComponent(query.trim());
  if (source === "nasa") {
    return `${NASA_SEARCH_BASE}?media_type=image&q=${q}`;
  }
  if (source === "wikimedia") {
    return `${WIKIMEDIA_API_BASE}?action=query&generator=search&gsrnamespace=6&gsrlimit=12&gsrsearch=${q}&prop=imageinfo&iiprop=url%7Cextmetadata%7Csize&format=json`;
  }
  return `${prismBaseUrl.replace(/\/$/, "")}/v1/images/generations`;
}

/**
 * Picks the highest-resolution raster JPG/PNG asset URL from a NASA `collection.json` manifest array.
 */
export function pickBestNasaCollectionUrl(urls: readonly string[]): string | null {
  const valid = urls.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u) && isRasterImageUrl(u));
  if (valid.length === 0) return null;

  const score = (u: string): number => {
    const low = u.toLowerCase();
    if (low.includes("~large.")) return 100;
    if (low.includes("~orig.")) return 95;
    if (low.includes("~medium.")) return 70;
    if (low.includes("~small.")) return 30;
    if (low.includes("~thumb.")) return 10;
    return 60;
  };

  return [...valid].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/**
 * Pure parser for NASA Image & Video Library Search API JSON responses.
 * Returns normalized public-domain candidates with `sourceCredit: "NASA / Public Domain"`,
 * exact `nasaId`, and `sourceUrl`.
 */
export function parseNasaSearchResponse(json: unknown): NasaAssetCandidate[] {
  if (!json || typeof json !== "object") return [];
  const root = json as {
    collection?: {
      items?: Array<{
        href?: string;
        data?: Array<{
          nasa_id?: string;
          title?: string;
          description?: string;
          media_type?: string;
          date_created?: string;
        }>;
        links?: Array<{
          href?: string;
          rel?: string;
          render?: string;
        }>;
      }>;
    };
  };

  const items = root.collection?.items;
  if (!Array.isArray(items)) return [];

  const out: NasaAssetCandidate[] = [];
  for (const item of items) {
    const meta = Array.isArray(item.data) ? item.data[0] : undefined;
    if (!meta || !meta.nasa_id) continue;
    if (meta.media_type && meta.media_type !== "image") continue;

    const links = Array.isArray(item.links) ? item.links : [];
    const imageLinks = links
      .filter((l) => typeof l.href === "string" && (l.render === "image" || isRasterImageUrl(l.href)))
      .map((l) => l.href!);
    const bestDirect = pickBestNasaCollectionUrl(imageLinks) ?? imageLinks[0];
    if (!bestDirect) continue;

    const nasaId = String(meta.nasa_id).trim();
    out.push({
      nasaId,
      title: String(meta.title ?? nasaId).trim(),
      description: String(meta.description ?? "").trim(),
      imageUrl: bestDirect,
      ...(typeof item.href === "string" && item.href.endsWith(".json") ? { collectionUrl: item.href } : {}),
      sourceUrl: `https://images.nasa.gov/details/${encodeURIComponent(nasaId)}`,
      sourceCredit: "NASA / Public Domain",
      ...(meta.date_created ? { dateCreated: String(meta.date_created) } : {})
    });
  }

  return out;
}

/**
 * Pure strict commercial-license filter for Wikimedia Commons metadata.
 * Permits ONLY Public Domain, CC0, CC BY, and CC BY-SA.
 * Explicitly rejects NC (NonCommercial), ND (NoDerivs), All Rights Reserved, Fair Use, and unknown licenses.
 */
export function isPermissiveCommonsLicense(licenseShortName: string, usageTerms = ""): boolean {
  const combined = `${String(licenseShortName ?? "")} ${String(usageTerms ?? "")}`.trim();
  if (!combined) return false;

  // Hard block non-commercial, no-derivatives, fair-use, and proprietary/restricted licenses.
  if (
    /\b(nc|nd|non-?commercial|no-?derivs?|all rights reserved|copyrighted|fair use|restricted|editorial use only|arr)\b/i.test(
      combined
    ) ||
    /by-nc|by-nd|nc-sa|nc-nd/i.test(combined)
  ) {
    return false;
  }

  // Allow Public Domain variants.
  if (/\b(public domain|no known copyright|no restrictions)\b/i.test(combined)) {
    return true;
  }
  if (/^pd(?:-[a-z0-9._-]+)?$/i.test(licenseShortName.trim())) {
    return true;
  }

  // Allow CC0 / CC-Zero.
  if (/\bcc[\s-]*0\b|\bcc[\s-]*zero\b/i.test(combined)) {
    return true;
  }

  // Allow CC BY and CC BY-SA (already guaranteed free of NC/ND above).
  if (/\bcc[\s-]*by(?:\s*-\s*sa)?(?:\s+\d+(?:\.\d+)?)?\b/i.test(combined)) {
    return true;
  }

  return false;
}

/**
 * Pure parser for Wikimedia Commons `action=query&prop=imageinfo&iiprop=url|extmetadata` JSON responses.
 * Filters strictly through `isPermissiveCommonsLicense`, extracts cleaned `artist` and `licenseShortName`,
 * and sorts highest-resolution valid raster images first.
 */
export function parseWikimediaImageInfo(json: unknown): WikimediaAssetCandidate[] {
  if (!json || typeof json !== "object") return [];
  const root = json as {
    query?: {
      pages?: Record<
        string,
        {
          pageid?: number;
          title?: string;
          imageinfo?: Array<{
            url?: string;
            descriptionurl?: string;
            width?: number;
            height?: number;
            extmetadata?: Record<string, { value?: string }>;
          }>;
        }
      >;
    };
  };

  const pagesObj = root.query?.pages;
  if (!pagesObj || typeof pagesObj !== "object") return [];

  const candidates: WikimediaAssetCandidate[] = [];
  for (const page of Object.values(pagesObj)) {
    const info = Array.isArray(page.imageinfo) ? page.imageinfo[0] : undefined;
    if (!info || typeof info.url !== "string" || !isRasterImageUrl(info.url)) continue;

    const meta = info.extmetadata ?? {};
    const licenseShortName = stripHtmlTags(meta.LicenseShortName?.value ?? "");
    const usageTerms = stripHtmlTags(meta.UsageTerms?.value ?? "");
    if (!isPermissiveCommonsLicense(licenseShortName, usageTerms)) {
      continue;
    }

    const artist = stripHtmlTags(meta.Artist?.value ?? meta.Credit?.value ?? "") || "Unknown Artist";
    const licenseUrl = stripHtmlTags(meta.LicenseUrl?.value ?? "") || undefined;
    const isPd = /public domain|^pd\b|cc0/i.test(licenseShortName);
    const sourceCredit = isPd
      ? `Wikimedia Commons / ${licenseShortName || "Public Domain"}`
      : `Wikimedia Commons / ${artist} (${licenseShortName})`;

    candidates.push({
      pageId: Number(page.pageid ?? 0),
      title: String(page.title ?? "").trim(),
      imageUrl: info.url,
      sourceUrl:
        typeof info.descriptionurl === "string" && info.descriptionurl.length > 0
          ? info.descriptionurl
          : `https://commons.wikimedia.org/wiki/${encodeURIComponent(String(page.title ?? ""))}`,
      licenseShortName,
      ...(licenseUrl ? { licenseUrl } : {}),
      artist,
      sourceCredit,
      ...(typeof info.width === "number" ? { width: info.width } : {}),
      ...(typeof info.height === "number" ? { height: info.height } : {})
    });
  }

  // Prefer higher-resolution landscape/archival stills.
  candidates.sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0));
  return candidates;
}

/**
 * Pure immutable transformer: upserts an `EditorialCutawayCard` onto `doc.editorial.cutaways`,
 * sorted ascending by `startSec`.
 */
export function appendCutawayToDocument<T extends EpisodeDocumentWithEditorial>(
  doc: T,
  cutaway: EditorialCutawayCard
): T {
  const cleanId = String(cutaway.id ?? "").trim();
  if (!cleanId) {
    throw new Error("Cutaway id must not be empty");
  }
  if (!Number.isFinite(cutaway.startSec) || cutaway.startSec < 0) {
    throw new Error(`Invalid cutaway startSec: ${cutaway.startSec}`);
  }
  if (!Number.isFinite(cutaway.endSec) || cutaway.endSec <= cutaway.startSec) {
    throw new Error(`Cutaway endSec (${cutaway.endSec}) must be greater than startSec (${cutaway.startSec})`);
  }
  if (!cutaway.imagePath || cutaway.imagePath.trim().length === 0) {
    throw new Error("Cutaway imagePath must not be empty");
  }

  const normalized: EditorialCutawayCard = {
    id: cleanId,
    startSec: cutaway.startSec,
    endSec: cutaway.endSec,
    imagePath: cutaway.imagePath,
    layout: cutaway.layout,
    ...(cutaway.caption ? { caption: cutaway.caption } : {}),
    ...(cutaway.sourceCredit ? { sourceCredit: cutaway.sourceCredit } : {})
  };

  const existingEditorial = doc.editorial;
  const existingCutaways = existingEditorial?.cutaways ?? [];
  const nextCutaways = [
    ...existingCutaways.filter((c) => c.id !== cleanId),
    normalized
  ].sort((a, b) => a.startSec - b.startSec);

  return {
    ...doc,
    editorial: existingEditorial
      ? {
          ...existingEditorial,
          cutaways: nextCutaways
        }
      : {
          composition: "DocMaster16x9",
          fps: 30,
          aspectRatios: ["16:9"],
          overlays: [],
          cutaways: nextCutaways
        }
  };
}

function upsertProvenanceFile(provenancePath: string, record: CutawayProvenanceRecord): void {
  mkdirSync(dirname(provenancePath), { recursive: true });
  let existing: CutawayProvenanceRecord[] = [];
  if (existsSync(provenancePath)) {
    try {
      const parsed = JSON.parse(readFileSync(provenancePath, "utf8")) as unknown;
      if (Array.isArray(parsed)) {
        existing = parsed as CutawayProvenanceRecord[];
      }
    } catch {
      existing = [];
    }
  }
  const merged = [...existing.filter((r) => r.id !== record.id), record];
  writeFileSync(provenancePath, `${JSON.stringify(merged, null, 2)}\n`);
}

async function downloadImageFile(url: string, outDir: string, id: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Aura3DAnimationStudio/6.4.1 (archival-cutaway-fetcher)"
    }
  });
  if (!res.ok) {
    throw new Error(`Failed to download cutaway image (${res.status}): ${url}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new Error(`Downloaded cutaway image was empty: ${url}`);
  }
  const ext = inferImageExtension(url, res.headers.get("content-type"));
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${id}${ext}`);
  writeFileSync(outPath, bytes);
  return outPath;
}

/**
 * Fetches an archival (NASA / Wikimedia Commons) or AI editorial (Kiro Prism) cutaway image,
 * records provenance in `cutaway-provenance.json`, and attaches the cutaway to `working.document.json`.
 * In `--dry-run` mode, validates all inputs and returns the planned API URL + card with zero network calls.
 */
export async function fetchArchivalCutaway(options: FetchCutawayOptions): Promise<FetchCutawayResult> {
  const query = String(options.query ?? "").trim();
  const id = String(options.id ?? "").trim().replace(/[^a-zA-Z0-9._-]+/g, "-");
  if (!query) throw new Error("Missing required --query <searchQuery>");
  if (!id) throw new Error("Missing required --id <cutawayId>");
  if (!Number.isFinite(options.startSec) || options.startSec < 0) {
    throw new Error(`Invalid --start ${options.startSec}`);
  }
  if (!Number.isFinite(options.endSec) || options.endSec <= options.startSec) {
    throw new Error(`--end (${options.endSec}) must be greater than --start (${options.startSec})`);
  }

  const source: CutawaySource = options.source ?? "nasa";
  const layout: CutawayLayout = options.layout ?? "pip";
  const outDir = resolve(options.outDir ?? join(TEMPLATE_ROOT, "dist", "episodes", "cutaways"));
  const provenancePath = join(outDir, "cutaway-provenance.json");
  const env = options.env ?? process.env;
  const prismBaseUrl = options.prismBaseUrl ?? env.PRISM_BASE_URL ?? DEFAULT_PRISM_BASE_URL;
  const plannedApiUrl = buildCutawaySearchUrl(source, query, prismBaseUrl);
  const dryRun = Boolean(options.dryRun);
  const updateDocument = options.updateDocument !== false;

  const docPath = options.documentPath
    ? resolve(options.documentPath)
    : existsSync(join(TEMPLATE_ROOT, "dist", "scene", "working.document.json"))
      ? join(TEMPLATE_ROOT, "dist", "scene", "working.document.json")
      : null;

  if (dryRun) {
    const ext = source === "prism-image" ? ".png" : ".jpg";
    const plannedImagePath = join(outDir, `${id}${ext}`);
    const sourceCredit =
      source === "nasa"
        ? "NASA / Public Domain"
        : source === "wikimedia"
          ? "Wikimedia Commons / Permissive License (Pending Lookup)"
          : "Editorial Illustration (AI)";
    const cutaway: EditorialCutawayCard = {
      id,
      startSec: options.startSec,
      endSec: options.endSec,
      imagePath: plannedImagePath,
      layout,
      ...(options.caption ? { caption: options.caption } : {}),
      sourceCredit
    };
    const provenance: CutawayProvenanceRecord = {
      id,
      query,
      source,
      imagePath: plannedImagePath,
      sourceCredit,
      fetchedAt: new Date().toISOString(),
      dryRun: true
    };
    return {
      dryRun: true,
      plannedApiUrl,
      cutaway,
      provenance,
      provenancePath,
      documentUpdated: false,
      documentPath: docPath
    };
  }

  let imagePath = "";
  let imageUrl: string | undefined;
  let sourceUrl: string | undefined;
  let nasaId: string | undefined;
  let license: string | undefined;
  let artist: string | undefined;
  let sourceCredit = "";

  if (source === "nasa") {
    const searchRes = await fetch(plannedApiUrl, {
      headers: { "User-Agent": "Aura3DAnimationStudio/6.4.1" }
    });
    if (!searchRes.ok) {
      throw new Error(`NASA Image API search failed (${searchRes.status})`);
    }
    const candidates = parseNasaSearchResponse(await searchRes.json());
    if (candidates.length === 0) {
      throw new Error(`NASA Image API returned zero raster images for query "${query}"`);
    }
    const chosen = candidates[0]!;
    let downloadUrl = chosen.imageUrl;
    if (chosen.collectionUrl) {
      try {
        const colRes = await fetch(chosen.collectionUrl, {
          headers: { "User-Agent": "Aura3DAnimationStudio/6.4.1" }
        });
        if (colRes.ok) {
          const urls = (await colRes.json()) as unknown;
          if (Array.isArray(urls)) {
            const best = pickBestNasaCollectionUrl(urls.filter((u): u is string => typeof u === "string"));
            if (best) downloadUrl = best;
          }
        }
      } catch {
        // Fall back to direct preview imageUrl from search item.
      }
    }
    imagePath = await downloadImageFile(downloadUrl, outDir, id);
    imageUrl = downloadUrl;
    sourceUrl = chosen.sourceUrl;
    nasaId = chosen.nasaId;
    license = "Public Domain";
    sourceCredit = chosen.sourceCredit;
  } else if (source === "wikimedia") {
    const searchRes = await fetch(plannedApiUrl, {
      headers: { "User-Agent": "Aura3DAnimationStudio/6.4.1 (archival-cutaway-fetcher)" }
    });
    if (!searchRes.ok) {
      throw new Error(`Wikimedia Commons API search failed (${searchRes.status})`);
    }
    const candidates = parseWikimediaImageInfo(await searchRes.json());
    if (candidates.length === 0) {
      throw new Error(
        `Wikimedia Commons returned zero permissive-licensed (PD/CC0/CC-BY) images for query "${query}"`
      );
    }
    const chosen = candidates[0]!;
    imagePath = await downloadImageFile(chosen.imageUrl, outDir, id);
    imageUrl = chosen.imageUrl;
    sourceUrl = chosen.sourceUrl;
    license = chosen.licenseShortName;
    artist = chosen.artist;
    sourceCredit = chosen.sourceCredit;
  } else {
    const apiKey = env.PRISM_API_KEY;
    if (!apiKey || apiKey.trim().length === 0) {
      throw new Error(
        "PRISM_API_KEY is not set. Export PRISM_API_KEY for --source prism-image, or use --source nasa|wikimedia."
      );
    }
    const genRes = await fetch(plannedApiUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt: query,
        size: "1536x1024",
        response_format: "b64_json"
      })
    });
    if (!genRes.ok) {
      throw new Error(`Kiro Prism image generation failed (${genRes.status}): ${(await genRes.text()).slice(0, 200)}`);
    }
    const payload = (await genRes.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const first = payload.data?.[0];
    if (first?.b64_json) {
      mkdirSync(outDir, { recursive: true });
      imagePath = join(outDir, `${id}.png`);
      writeFileSync(imagePath, Buffer.from(first.b64_json, "base64"));
    } else if (first?.url) {
      imagePath = await downloadImageFile(first.url, outDir, id);
      imageUrl = first.url;
    } else {
      throw new Error("Kiro Prism image response did not include b64_json or url");
    }
    license = "AI Editorial Illustration";
    sourceCredit = "Editorial Illustration (AI)";
  }

  const cutaway: EditorialCutawayCard = {
    id,
    startSec: options.startSec,
    endSec: options.endSec,
    imagePath,
    layout,
    ...(options.caption ? { caption: options.caption } : {}),
    sourceCredit
  };

  const provenance: CutawayProvenanceRecord = {
    id,
    query,
    source,
    imagePath,
    ...(imageUrl ? { imageUrl } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(nasaId ? { nasaId } : {}),
    ...(license ? { license } : {}),
    ...(artist ? { artist } : {}),
    sourceCredit,
    fetchedAt: new Date().toISOString(),
    dryRun: false
  };
  upsertProvenanceFile(provenancePath, provenance);

  let documentUpdated = false;
  if (updateDocument && docPath && existsSync(docPath)) {
    const doc = JSON.parse(readFileSync(docPath, "utf8")) as EpisodeDocumentWithEditorial;
    const nextDoc = appendCutawayToDocument(doc, cutaway);
    writeFileSync(docPath, `${JSON.stringify(nextDoc, null, 2)}\n`);
    documentUpdated = true;
  }

  return {
    dryRun: false,
    plannedApiUrl,
    cutaway,
    provenance,
    provenancePath,
    documentUpdated,
    documentPath: docPath
  };
}

function parseCliArgs(argv: readonly string[]): FetchCutawayOptions {
  let query = "";
  let id = "";
  let startSec = Number.NaN;
  let endSec = Number.NaN;
  let source: CutawaySource = "nasa";
  let layout: CutawayLayout = "pip";
  let caption: string | undefined;
  let documentPath: string | undefined;
  let outDir: string | undefined;
  let dryRun = false;
  let updateDocument = true;

  const parseSource = (v: string): CutawaySource => {
    if (v === "nasa" || v === "wikimedia" || v === "prism-image") return v;
    throw new Error(`Invalid --source "${v}". Expected nasa, wikimedia, or prism-image.`);
  };
  const parseLayout = (v: string): CutawayLayout => {
    if (v === "pip" || v === "split" || v === "full-frame") return v;
    throw new Error(`Invalid --layout "${v}". Expected pip, split, or full-frame.`);
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = (): string | undefined => argv[i + 1];
    if (arg === "--query" && next()) query = argv[++i]!;
    else if (arg.startsWith("--query=")) query = arg.slice("--query=".length);
    else if (arg === "--id" && next()) id = argv[++i]!;
    else if (arg.startsWith("--id=")) id = arg.slice("--id=".length);
    else if (arg === "--start" && next()) startSec = Number(argv[++i]!);
    else if (arg.startsWith("--start=")) startSec = Number(arg.slice("--start=".length));
    else if (arg === "--end" && next()) endSec = Number(argv[++i]!);
    else if (arg.startsWith("--end=")) endSec = Number(arg.slice("--end=".length));
    else if (arg === "--source" && next()) source = parseSource(argv[++i]!);
    else if (arg.startsWith("--source=")) source = parseSource(arg.slice("--source=".length));
    else if (arg === "--layout" && next()) layout = parseLayout(argv[++i]!);
    else if (arg.startsWith("--layout=")) layout = parseLayout(arg.slice("--layout=".length));
    else if (arg === "--caption" && next()) caption = argv[++i]!;
    else if (arg.startsWith("--caption=")) caption = arg.slice("--caption=".length);
    else if (arg === "--document" && next()) documentPath = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--document=")) documentPath = resolve(process.cwd(), arg.slice("--document=".length));
    else if (arg === "--out-dir" && next()) outDir = resolve(process.cwd(), argv[++i]!);
    else if (arg.startsWith("--out-dir=")) outDir = resolve(process.cwd(), arg.slice("--out-dir=".length));
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--no-update-doc") updateDocument = false;
  }

  return {
    query,
    id,
    startSec,
    endSec,
    source,
    layout,
    caption,
    documentPath,
    outDir,
    dryRun,
    updateDocument
  };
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
  fetchArchivalCutaway(parseCliArgs(process.argv.slice(2)))
    .then((res) => {
      if (res.dryRun) {
        console.log(JSON.stringify({ mode: "dry-run", plannedApiUrl: res.plannedApiUrl, cutaway: res.cutaway }, null, 2));
      } else {
        console.log(
          `[fetch-cutaways] ok -> ${res.cutaway.imagePath} ` +
            `(source=${res.provenance.source}, credit="${res.cutaway.sourceCredit}", docUpdated=${res.documentUpdated})`
        );
      }
    })
    .catch((err: unknown) => {
      console.error(`[fetch-cutaways] FAILED: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
