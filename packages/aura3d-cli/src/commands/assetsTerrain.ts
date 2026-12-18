/**
 * Aura3D 6.4.2 (WP-20) — CLI USGS 3DEP / GeoTIFF Elevation Tile Downloader,
 * Resampler & Manifest-Admitted `.dem.bin` Packer:
 * `aura3d assets terrain --bbox <minLon,minLat,maxLon,maxLat> --source usgs-3dep --out <tile.dem.bin>`
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import {
  bootstrapDemTerrainParallel,
  buildUsgs3DepExportUrl,
  encodeDemBin,
  geoBoundsToMeters,
  parseDemElevationTile,
  resampleDemGrid,
  validateGeoBounds,
  type DemAutoBiome,
  type DemElevationTile,
  type DemGeoBounds,
  type DemResampleMode
} from "../../../rendering/src/world/terrain/UsgsDemTerrainLoader.js";

export type TerrainDemSource = "usgs-3dep" | "geotiff-file" | "synthetic-preview";

export interface AssetsTerrainOptions {
  readonly bbox: DemGeoBounds;
  readonly source?: TerrainDemSource;
  readonly inputFile?: string;
  readonly outPath: string;
  readonly width?: number;
  readonly height?: number;
  readonly resample?: DemResampleMode;
  readonly precision?: "f32" | "u16";
  readonly autoBiome?: DemAutoBiome;
  readonly workers?: number;
  readonly dryRun?: boolean;
  readonly cwd?: string;
  readonly json?: boolean;
  readonly fetchImpl?: typeof fetch;
}

export interface AssetsTerrainManifestEntry {
  readonly type: "terrain-dem";
  readonly format: "dem.bin";
  readonly url: string;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly boundsMeters: readonly [number, number];
  readonly geoBounds: DemGeoBounds;
  readonly autoBiome: DemAutoBiome;
  readonly minElevation: number;
  readonly maxElevation: number;
}

export interface AssetsTerrainReport {
  readonly ok: boolean;
  readonly dryRun: boolean;
  readonly source: TerrainDemSource;
  readonly queryUrl: string;
  readonly bbox: DemGeoBounds;
  readonly outPath: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly minElevation: number;
  readonly maxElevation: number;
  readonly resample: DemResampleMode;
  readonly precision: "f32" | "u16";
  readonly autoBiome: DemAutoBiome;
  readonly workerScheduleCount: number;
  readonly manifestEntry: AssetsTerrainManifestEntry;
}

export const ASSETS_TERRAIN_USAGE =
  "aura3d assets terrain --bbox <minLon,minLat,maxLon,maxLat> --source usgs-3dep --out <tile.dem.bin> [--size 257x257] [--resample bicubic|bilinear] [--precision u16|f32] [--biome temperate|alpine|coastal|desert|none] [--input file.tif] [--dry-run] [--json]";

export function parseBboxString(raw: string): DemGeoBounds {
  const parts = raw.split(",").map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new RangeError(`Invalid --bbox "${raw}" (expected minLon,minLat,maxLon,maxLat).`);
  }
  const bbox: DemGeoBounds = {
    minLon: parts[0]!,
    minLat: parts[1]!,
    maxLon: parts[2]!,
    maxLat: parts[3]!
  };
  validateGeoBounds(bbox);
  return bbox;
}

function synthesizeDeterministicElevationTile(bbox: DemGeoBounds, width: number, height: number): DemElevationTile {
  const boundsMeters = geoBoundsToMeters(bbox);
  const elevations = new Float32Array(width * height);
  let minE = Infinity;
  let maxE = -Infinity;
  const phaseX = bbox.minLon * 0.17;
  const phaseY = bbox.minLat * 0.23;

  for (let y = 0; y < height; y++) {
    const ny = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const nx = x / Math.max(1, width - 1);
      const ridge =
        Math.abs(Math.sin((nx * 3.2 + phaseX) * Math.PI) * Math.cos((ny * 2.7 + phaseY) * Math.PI)) * 340 +
        Math.sin((nx * 7.5 + ny * 6.1) * Math.PI) * 58 +
        Math.cos((nx * 14.0 - ny * 11.0) * Math.PI) * 16 +
        120;
      elevations[y * width + x] = ridge;
      if (ridge < minE) minE = ridge;
      if (ridge > maxE) maxE = ridge;
    }
  }

  return {
    width,
    height,
    elevations,
    minElevation: minE,
    maxElevation: maxE,
    boundsMeters,
    geoBounds: bbox,
    source: "synthetic-preview"
  };
}

export function parseAssetsTerrainArgs(argv: readonly string[]): AssetsTerrainOptions {
  const readOpt = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag);
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : undefined;
  };

  const bboxRaw = readOpt("--bbox");
  if (!bboxRaw) {
    throw new RangeError(`Missing --bbox <minLon,minLat,maxLon,maxLat>. Usage: ${ASSETS_TERRAIN_USAGE}`);
  }
  const bbox = parseBboxString(bboxRaw);

  const outPath = readOpt("--out");
  if (!outPath) {
    throw new RangeError(`Missing --out <tile.dem.bin>. Usage: ${ASSETS_TERRAIN_USAGE}`);
  }

  const source = (readOpt("--source") ?? "usgs-3dep") as TerrainDemSource;
  if (source !== "usgs-3dep" && source !== "geotiff-file" && source !== "synthetic-preview") {
    throw new RangeError(`Unsupported --source "${String(source)}" (expected usgs-3dep, geotiff-file, or synthetic-preview).`);
  }

  let width = 257;
  let height = 257;
  const sizeRaw = readOpt("--size");
  if (sizeRaw) {
    const m = /^(\d+)x(\d+)$/i.exec(sizeRaw.trim());
    if (!m) throw new RangeError(`Invalid --size "${sizeRaw}" (expected WxH, e.g. 257x257).`);
    width = Number(m[1]);
    height = Number(m[2]);
  }

  const resample = (readOpt("--resample") ?? "bicubic") as DemResampleMode;
  if (resample !== "bilinear" && resample !== "bicubic") {
    throw new RangeError(`Unsupported --resample "${String(resample)}".`);
  }

  const precision = (readOpt("--precision") ?? "u16") as "f32" | "u16";
  if (precision !== "f32" && precision !== "u16") {
    throw new RangeError(`Unsupported --precision "${String(precision)}" (expected f32 or u16).`);
  }

  const autoBiome = (readOpt("--biome") ?? "temperate") as DemAutoBiome;
  const workersRaw = readOpt("--workers");
  const workers = workersRaw !== undefined ? Number(workersRaw) : 4;

  return {
    bbox,
    source,
    inputFile: readOpt("--input"),
    outPath,
    width,
    height,
    resample,
    precision,
    autoBiome,
    workers,
    dryRun: argv.includes("--dry-run"),
    cwd: readOpt("--cwd"),
    json: argv.includes("--json")
  };
}

export async function runAssetsTerrainCommand(
  args: readonly string[] | AssetsTerrainOptions
): Promise<AssetsTerrainReport> {
  const opts = Array.isArray(args) ? parseAssetsTerrainArgs(args) : (args as AssetsTerrainOptions);
  validateGeoBounds(opts.bbox);

  const source: TerrainDemSource = opts.source ?? "usgs-3dep";
  const width = opts.width ?? 257;
  const height = opts.height ?? 257;
  const resample: DemResampleMode = opts.resample ?? "bicubic";
  const precision: "f32" | "u16" = opts.precision ?? "u16";
  const autoBiome: DemAutoBiome = opts.autoBiome ?? "temperate";
  const workers = opts.workers ?? 4;
  const dryRun = opts.dryRun === true;
  const cwd = opts.cwd ? resolve(opts.cwd) : process.cwd();
  const outPath = resolve(cwd, opts.outPath);

  const queryUrl = buildUsgs3DepExportUrl(opts.bbox, width, height);
  const boundsMeters = geoBoundsToMeters(opts.bbox);

  let rawTile: DemElevationTile;

  if (opts.inputFile) {
    const absInput = resolve(cwd, opts.inputFile);
    if (!existsSync(absInput)) {
      throw new RangeError(`Input elevation file does not exist: ${absInput}`);
    }
    const bytes = readFileSync(absInput);
    const parsed = parseDemElevationTile(bytes, { boundsMeters });
    rawTile = { ...parsed, geoBounds: parsed.geoBounds ?? opts.bbox };
  } else if (source === "synthetic-preview" || dryRun) {
    rawTile = synthesizeDeterministicElevationTile(opts.bbox, width, height);
  } else if (source === "geotiff-file") {
    throw new RangeError('source "geotiff-file" requires --input <file.tif>.');
  } else {
    const fetcher = opts.fetchImpl ?? globalThis.fetch;
    if (typeof fetcher !== "function") {
      throw new Error("No fetch implementation available for live USGS 3DEP download.");
    }
    const response = await fetcher(queryUrl);
    if (!response.ok) {
      throw new Error(`USGS 3DEP fetch failed with HTTP ${response.status} (${response.statusText}).`);
    }
    const arrBuf = await response.arrayBuffer();
    const parsed = parseDemElevationTile(arrBuf, { boundsMeters });
    rawTile = { ...parsed, geoBounds: parsed.geoBounds ?? opts.bbox };
  }

  const resampled =
    rawTile.width === width && rawTile.height === height
      ? rawTile
      : resampleDemGrid(rawTile, width, height, resample);

  const boot = await bootstrapDemTerrainParallel(resampled, {
    workerCount: workers,
    autoBiome
  });

  const packed = encodeDemBin(resampled, { precision });
  const sha256 = createHash("sha256").update(packed).digest("hex");

  if (!dryRun) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, packed);
  }

  const relUrl = `./${relative(cwd, outPath).replaceAll("\\", "/")}`;
  const manifestEntry: AssetsTerrainManifestEntry = {
    type: "terrain-dem",
    format: "dem.bin",
    url: relUrl,
    sha256,
    width: resampled.width,
    height: resampled.height,
    boundsMeters: resampled.boundsMeters,
    geoBounds: opts.bbox,
    autoBiome,
    minElevation: Number(resampled.minElevation.toFixed(3)),
    maxElevation: Number(resampled.maxElevation.toFixed(3))
  };

  return {
    ok: true,
    dryRun,
    source,
    queryUrl,
    bbox: opts.bbox,
    outPath,
    width: resampled.width,
    height: resampled.height,
    bytes: packed.byteLength,
    sha256,
    minElevation: manifestEntry.minElevation,
    maxElevation: manifestEntry.maxElevation,
    resample,
    precision,
    autoBiome,
    workerScheduleCount: boot.schedule.length,
    manifestEntry
  };
}
