/**
 * Aura3D 6.4.1 (WP-20) — `@aura3d/mcp` `reference_grid` visual proportion tool.
 *
 * Overlays calibrated X/Y/Z metric grid lines, tick labels, optional vanishing-point
 * perspective rays, and silhouette proportion bounds onto any concept PNG or blueprint canvas
 * for low-token, proportion-locked 3D code authoring.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { decodePng, encodeRgbPng, type RgbImage } from "./pngMetrics.js";

export interface ReferenceGridInput {
  readonly imagePath?: string;
  readonly width?: number;
  readonly height?: number;
  /** Physical target extents `[widthMeters, heightMeters]` or `[xMeters, yMeters, zMeters]`. */
  readonly axisExtentsMeters: readonly [number, number] | readonly [number, number, number];
  /** Number of grid cells per axis in `[2, 64]`. Default `10`. */
  readonly divisions?: number;
  /** Optional perspective vanishing point `[x, y]` (normalized `[0, 1]` or pixel coordinates). */
  readonly perspectiveVanishing?: readonly [number, number] | null;
  readonly outPngPath?: string;
  readonly outSvgPath?: string;
  readonly projectDir?: string;
}

export interface ReferenceSilhouetteSummary {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly estimatedWidthMeters: number;
  readonly estimatedHeightMeters: number;
}

export interface ReferenceProportionSummary {
  readonly widthToHeightRatio: number;
  readonly depthToWidthRatio: number;
  readonly cellWidthMeters: number;
  readonly cellHeightMeters: number;
  readonly majorTickIntervalMeters: number;
  readonly vanishingPointNormalized: readonly [number, number] | null;
  readonly silhouetteBoundsNormalized?: ReferenceSilhouetteSummary;
}

export interface ReferenceGridResult {
  readonly ok: boolean;
  readonly width: number;
  readonly height: number;
  readonly axisExtentsMeters: readonly [number, number, number];
  readonly divisions: number;
  readonly pixelsPerMeterX: number;
  readonly pixelsPerMeterY: number;
  readonly aspectRatio: number;
  readonly proportionSummary: ReferenceProportionSummary;
  readonly svg: string;
  readonly pngBuffer: Buffer;
  readonly pngBytes: number;
  readonly outPngPath?: string;
  readonly outSvgPath?: string;
}

export interface ReferenceGridToolSummary {
  readonly ok: boolean;
  readonly width: number;
  readonly height: number;
  readonly axisExtentsMeters: readonly [number, number, number];
  readonly divisions: number;
  readonly pixelsPerMeterX: number;
  readonly pixelsPerMeterY: number;
  readonly aspectRatio: number;
  readonly proportionSummary: ReferenceProportionSummary;
  readonly pngBytes: number;
  readonly svgBytes: number;
  readonly outPngPath?: string;
  readonly outSvgPath?: string;
}

function round(v: number, digits = 4): number {
  const s = 10 ** digits;
  return Math.round(v * s) / s;
}

function normalizeExtents(extents: readonly number[]): readonly [number, number, number] {
  if (!Array.isArray(extents) || (extents.length !== 2 && extents.length !== 3)) {
    throw new RangeError("axisExtentsMeters must be a 2-tuple [x, y] or 3-tuple [x, y, z] of positive meters.");
  }
  const x = Number(extents[0]);
  const y = Number(extents[1]);
  const z = extents.length === 3 ? Number(extents[2]) : x;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || x <= 0 || y <= 0 || z <= 0) {
    throw new RangeError(`axisExtentsMeters values must be finite positive numbers (got [${extents.join(", ")}]).`);
  }
  return [x, y, z];
}

function normalizeVanishing(
  vp: readonly [number, number] | null | undefined,
  width: number,
  height: number
): readonly [number, number] | null {
  if (!vp) return null;
  if (!Array.isArray(vp) || vp.length !== 2) {
    throw new RangeError("perspectiveVanishing must be a [x, y] tuple.");
  }
  const vx = Number(vp[0]);
  const vy = Number(vp[1]);
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
    throw new RangeError("perspectiveVanishing coordinates must be finite numbers.");
  }
  // Treat values outside [-0.5, 1.5] as pixel coordinates and normalize by image dimensions.
  const nx = Math.abs(vx) > 1.5 ? vx / Math.max(1, width) : vx;
  const ny = Math.abs(vy) > 1.5 ? vy / Math.max(1, height) : vy;
  return [round(nx, 4), round(ny, 4)];
}

function createBlueprintCanvas(width: number, height: number): RgbImage {
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const t = y / Math.max(1, height - 1);
    const r = Math.round(14 + t * 8);
    const g = Math.round(24 + t * 14);
    const b = Math.round(42 + t * 18);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      rgb[i] = r;
      rgb[i + 1] = g;
      rgb[i + 2] = b;
    }
  }
  return { width, height, rgb };
}

function blendPixel(
  rgb: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha: number
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const i = (y * width + x) * 3;
  const inv = 1 - alpha;
  rgb[i] = Math.round(rgb[i]! * inv + r * alpha);
  rgb[i + 1] = Math.round(rgb[i + 1]! * inv + g * alpha);
  rgb[i + 2] = Math.round(rgb[i + 2]! * inv + b * alpha);
}

function drawLineRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  alpha: number
): void {
  let ix0 = Math.round(x0);
  let iy0 = Math.round(y0);
  const ix1 = Math.round(x1);
  const iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0);
  const dy = -Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1;
  const sy = iy0 < iy1 ? 1 : -1;
  let err = dx + dy;

  while (true) {
    blendPixel(rgb, width, height, ix0, iy0, r, g, b, alpha);
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ix0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      iy0 += sy;
    }
  }
}

function detectSilhouetteBounds(
  img: RgbImage,
  extents: readonly [number, number, number]
): ReferenceSilhouetteSummary | undefined {
  const { width, height, rgb } = img;
  if (width < 4 || height < 4) return undefined;
  // Estimate background color from the four image corners.
  const corners = [
    0,
    (width - 1) * 3,
    ((height - 1) * width) * 3,
    ((height - 1) * width + (width - 1)) * 3
  ];
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const c of corners) {
    bgR += rgb[c]!;
    bgG += rgb[c + 1]!;
    bgB += rgb[c + 2]!;
  }
  bgR *= 0.25;
  bgG *= 0.25;
  bgB *= 0.25;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  const threshold = 28;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const diff = Math.abs(rgb[i]! - bgR) + Math.abs(rgb[i + 1]! - bgG) + Math.abs(rgb[i + 2]! - bgB);
      if (diff > threshold) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) return undefined;
  const nMinX = minX / Math.max(1, width - 1);
  const nMaxX = maxX / Math.max(1, width - 1);
  const nMinY = minY / Math.max(1, height - 1);
  const nMaxY = maxY / Math.max(1, height - 1);
  return {
    minX: round(nMinX, 4),
    minY: round(nMinY, 4),
    maxX: round(nMaxX, 4),
    maxY: round(nMaxY, 4),
    estimatedWidthMeters: round((nMaxX - nMinX) * extents[0], 3),
    estimatedHeightMeters: round((nMaxY - nMinY) * extents[1], 3)
  };
}

/**
 * Overlay calibrated X/Y/Z metric grid lines, tick labels, optional vanishing-point rays,
 * and silhouette bounds onto a reference PNG (or generated blueprint canvas), returning both
 * vector SVG and raster RGB PNG buffers plus proportion summary.
 */
export function buildReferenceGridSvgAndPng(input: ReferenceGridInput): ReferenceGridResult {
  const extents = normalizeExtents(input.axisExtentsMeters);
  const divisions = input.divisions ?? 10;
  if (!Number.isInteger(divisions) || divisions < 2 || divisions > 64) {
    throw new RangeError(`divisions must be an integer in [2, 64] (got ${String(divisions)}).`);
  }

  const baseDir = input.projectDir ? resolve(input.projectDir) : process.cwd();
  let baseImg: RgbImage;
  let fromRealImage = false;

  if (input.imagePath) {
    const absImage = resolve(baseDir, input.imagePath);
    if (!existsSync(absImage)) {
      throw new RangeError(`Reference image does not exist: ${absImage}`);
    }
    baseImg = decodePng(readFileSync(absImage));
    fromRealImage = true;
  } else {
    const width = input.width ?? 960;
    const height = input.height ?? 600;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width > 4096 || height > 4096) {
      throw new RangeError(`width/height must be integers in [64, 4096] (got ${width}x${height}).`);
    }
    baseImg = createBlueprintCanvas(width, height);
  }

  const { width, height } = baseImg;
  const rgb = new Uint8Array(baseImg.rgb);
  const vanishing = normalizeVanishing(input.perspectiveVanishing, width, height);
  const silhouette = fromRealImage ? detectSilhouetteBounds(baseImg, extents) : undefined;

  const cellWidthMeters = round(extents[0] / divisions, 4);
  const cellHeightMeters = round(extents[1] / divisions, 4);
  const majorStep = Math.max(1, Math.round(divisions / 5));
  const majorTickIntervalMeters = round(cellWidthMeters * majorStep, 4);

  // Rasterize calibrated metric grid onto the RGB buffer.
  for (let i = 0; i <= divisions; i++) {
    const x = Math.round((i / divisions) * (width - 1));
    const y = Math.round((i / divisions) * (height - 1));
    const isMajor = i % majorStep === 0 || i === divisions;
    const alpha = isMajor ? 0.65 : 0.3;
    const col: readonly [number, number, number] = isMajor ? [56, 189, 248] : [148, 163, 184];
    drawLineRgb(rgb, width, height, x, 0, x, height - 1, col[0], col[1], col[2], alpha);
    drawLineRgb(rgb, width, height, 0, y, width - 1, y, col[0], col[1], col[2], alpha);
    // Ruler tick stubs along top and left edges.
    drawLineRgb(rgb, width, height, x, 0, x, isMajor ? 12 : 6, 250, 204, 21, 0.9);
    drawLineRgb(rgb, width, height, 0, y, isMajor ? 12 : 6, y, 250, 204, 21, 0.9);
  }

  // Center axis crosshair (X/Y origin calibration).
  const midX = Math.floor(width / 2);
  const midY = Math.floor(height / 2);
  drawLineRgb(rgb, width, height, midX, 0, midX, height - 1, 248, 113, 113, 0.72);
  drawLineRgb(rgb, width, height, 0, midY, width - 1, midY, 74, 222, 128, 0.72);

  // Optional perspective vanishing point rays.
  if (vanishing) {
    const vx = vanishing[0] * (width - 1);
    const vy = vanishing[1] * (height - 1);
    // Horizon line.
    drawLineRgb(rgb, width, height, 0, vy, width - 1, vy, 251, 191, 36, 0.75);
    // Radial vanishing guides to perimeter points.
    const rayTargets: Array<readonly [number, number]> = [
      [0, 0],
      [width - 1, 0],
      [0, height - 1],
      [width - 1, height - 1],
      [midX, 0],
      [midX, height - 1]
    ];
    for (const [tx, ty] of rayTargets) {
      drawLineRgb(rgb, width, height, vx, vy, tx, ty, 251, 191, 36, 0.52);
    }
  }

  // Optional silhouette framing box.
  if (silhouette) {
    const sx0 = Math.round(silhouette.minX * (width - 1));
    const sy0 = Math.round(silhouette.minY * (height - 1));
    const sx1 = Math.round(silhouette.maxX * (width - 1));
    const sy1 = Math.round(silhouette.maxY * (height - 1));
    drawLineRgb(rgb, width, height, sx0, sy0, sx1, sy0, 244, 114, 182, 0.85);
    drawLineRgb(rgb, width, height, sx1, sy0, sx1, sy1, 244, 114, 182, 0.85);
    drawLineRgb(rgb, width, height, sx1, sy1, sx0, sy1, 244, 114, 182, 0.85);
    drawLineRgb(rgb, width, height, sx0, sy1, sx0, sy0, 244, 114, 182, 0.85);
  }

  const pngBuffer = encodeRgbPng({ width, height, rgb });

  // Build calibrated SVG overlay with exact metric labels.
  const svgLines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <rect width="${width}" height="${height}" fill="none" stroke="#38bdf8" stroke-width="1.5" />`,
    `  <g id="metric-grid" font-family="monospace" font-size="11" fill="#e2e8f0">`
  ];

  for (let i = 0; i <= divisions; i++) {
    const x = round((i / divisions) * width, 2);
    const y = round((i / divisions) * height, 2);
    const isMajor = i % majorStep === 0 || i === divisions;
    const stroke = isMajor ? "#38bdf8" : "#94a3b8";
    const opacity = isMajor ? "0.7" : "0.32";
    const sw = isMajor ? "1.2" : "0.7";
    svgLines.push(`    <line x1="${x}" y1="0" x2="${x}" y2="${height}" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="${sw}" />`);
    svgLines.push(`    <line x1="0" y1="${y}" x2="${width}" y2="${y}" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="${sw}" />`);
    if (isMajor) {
      const xm = round((i / divisions) * extents[0], 2);
      const ym = round((1 - i / divisions) * extents[1], 2);
      svgLines.push(`    <text x="${Math.min(width - 42, x + 4)}" y="14" fill="#facc15">${xm}m</text>`);
      svgLines.push(`    <text x="6" y="${Math.max(26, y - 4)}" fill="#facc15">${ym}m</text>`);
    }
  }

  svgLines.push(`    <line x1="${midX}" y1="0" x2="${midX}" y2="${height}" stroke="#f87171" stroke-dasharray="6 4" stroke-width="1.2" />`);
  svgLines.push(`    <line x1="0" y1="${midY}" x2="${width}" y2="${midY}" stroke="#4ade80" stroke-dasharray="6 4" stroke-width="1.2" />`);

  if (vanishing) {
    const vx = round(vanishing[0] * width, 2);
    const vy = round(vanishing[1] * height, 2);
    svgLines.push(`    <line x1="0" y1="${vy}" x2="${width}" y2="${vy}" stroke="#fbbf24" stroke-dasharray="8 4" stroke-width="1.3" />`);
    svgLines.push(`    <line x1="${vx}" y1="${vy}" x2="0" y2="0" stroke="#fbbf24" stroke-opacity="0.55" />`);
    svgLines.push(`    <line x1="${vx}" y1="${vy}" x2="${width}" y2="0" stroke="#fbbf24" stroke-opacity="0.55" />`);
    svgLines.push(`    <line x1="${vx}" y1="${vy}" x2="0" y2="${height}" stroke="#fbbf24" stroke-opacity="0.55" />`);
    svgLines.push(`    <line x1="${vx}" y1="${vy}" x2="${width}" y2="${height}" stroke="#fbbf24" stroke-opacity="0.55" />`);
    svgLines.push(`    <circle cx="${vx}" cy="${vy}" r="5" fill="#fbbf24" />`);
  }

  if (silhouette) {
    const rx = round(silhouette.minX * width, 2);
    const ry = round(silhouette.minY * height, 2);
    const rw = round((silhouette.maxX - silhouette.minX) * width, 2);
    const rh = round((silhouette.maxY - silhouette.minY) * height, 2);
    svgLines.push(
      `    <rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="none" stroke="#f472b6" stroke-width="1.5" stroke-dasharray="4 3" />`
    );
  }

  svgLines.push(
    `    <text x="10" y="${height - 10}" fill="#f8fafc">X:${extents[0]}m Y:${extents[1]}m Z:${extents[2]}m | div=${divisions} | cell=${cellWidthMeters}x${cellHeightMeters}m</text>`
  );
  svgLines.push("  </g>", "</svg>");
  const svg = svgLines.join("\n");

  let outPngPath: string | undefined;
  let outSvgPath: string | undefined;
  if (input.outPngPath) {
    outPngPath = resolve(baseDir, input.outPngPath);
    mkdirSync(dirname(outPngPath), { recursive: true });
    writeFileSync(outPngPath, pngBuffer);
  }
  if (input.outSvgPath) {
    outSvgPath = resolve(baseDir, input.outSvgPath);
    mkdirSync(dirname(outSvgPath), { recursive: true });
    writeFileSync(outSvgPath, svg, "utf8");
  }

  const proportionSummary: ReferenceProportionSummary = {
    widthToHeightRatio: round(extents[0] / extents[1], 4),
    depthToWidthRatio: round(extents[2] / extents[0], 4),
    cellWidthMeters,
    cellHeightMeters,
    majorTickIntervalMeters,
    vanishingPointNormalized: vanishing,
    ...(silhouette ? { silhouetteBoundsNormalized: silhouette } : {})
  };

  return {
    ok: true,
    width,
    height,
    axisExtentsMeters: extents,
    divisions,
    pixelsPerMeterX: round(width / extents[0], 3),
    pixelsPerMeterY: round(height / extents[1], 3),
    aspectRatio: round(width / height, 4),
    proportionSummary,
    svg,
    pngBuffer,
    pngBytes: pngBuffer.byteLength,
    outPngPath,
    outSvgPath
  };
}

export function handleReferenceGridTool(
  args: Record<string, unknown>,
  projectDir: string
): ReferenceGridToolSummary {
  const extentsRaw = args.axisExtentsMeters;
  if (!Array.isArray(extentsRaw)) {
    throw new RangeError("reference_grid requires `axisExtentsMeters` as [widthMeters, heightMeters] or [x, y, z].");
  }
  const result = buildReferenceGridSvgAndPng({
    imagePath: typeof args.imagePath === "string" && args.imagePath.trim() ? args.imagePath.trim() : undefined,
    width: typeof args.width === "number" ? args.width : undefined,
    height: typeof args.height === "number" ? args.height : undefined,
    axisExtentsMeters: extentsRaw as unknown as readonly [number, number] | readonly [number, number, number],
    divisions: typeof args.divisions === "number" ? args.divisions : undefined,
    perspectiveVanishing: Array.isArray(args.perspectiveVanishing)
      ? (args.perspectiveVanishing as unknown as readonly [number, number])
      : null,
    outPngPath: typeof args.outPngPath === "string" && args.outPngPath.trim() ? args.outPngPath.trim() : undefined,
    outSvgPath: typeof args.outSvgPath === "string" && args.outSvgPath.trim() ? args.outSvgPath.trim() : undefined,
    projectDir
  });

  return {
    ok: result.ok,
    width: result.width,
    height: result.height,
    axisExtentsMeters: result.axisExtentsMeters,
    divisions: result.divisions,
    pixelsPerMeterX: result.pixelsPerMeterX,
    pixelsPerMeterY: result.pixelsPerMeterY,
    aspectRatio: result.aspectRatio,
    proportionSummary: result.proportionSummary,
    pngBytes: result.pngBytes,
    svgBytes: Buffer.byteLength(result.svg, "utf8"),
    outPngPath: result.outPngPath,
    outSvgPath: result.outSvgPath
  };
}
