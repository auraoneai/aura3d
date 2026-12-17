/**
 * GU47 LINKS-05: Aura Links turf, sand, basalt and regolith texels and the per-theme surface table.
 *
 * Pure, deterministic generators (no engine, no DOM): every byte comes from a seeded integer hash, so the same seed always
 * paints the same tile and unit tests can read them. All tiles wrap seamlessly (the noise lattices wrap). The mesh
 * builders write uv0 in world metres (terrainMesh.ts), so a tile's repeat is 1 / its tile metres and its density in
 * texels per metre is size / tileMetres.
 *
 * - `mowStripeTexels`: grey mowing mask banded along u only. On a ribbon u runs along the line of play, so the stripes
 *   cross the fairway (the 4.6.2 longitudinal stripe ribbon rotated 90 degrees, and one draw fewer).
 * - `patchTexels`: grey tuft-scale albedo mottling for the rough (multiplied over the course's rough colour).
 * - normal tiles: fine turf blades (fairway, green, fringe), long-rough clumps, rippled sand, cracked basalt, cratered
 *   regolith.
 */
import type { CourseTheme } from "./types";

/** Square RGBA8 texel block. */
export interface TexelBlock {
  readonly size: number;
  readonly data: Uint8ClampedArray;
}

export type LinksNormalKind = "blades" | "clumps" | "sand" | "basalt" | "regolith";
export type LinksMaskKind = "mow" | "patch";

/** One texture slot: what is painted, how many metres one tile covers, and the normal strength on the material. */
export interface SurfaceMap<K extends string> {
  readonly kind: K;
  readonly tileMetres: number;
}

export interface LinksSurface {
  /** Base-colour mask multiplied over the material colour (null: plain colour). */
  readonly mask: SurfaceMap<LinksMaskKind> | null;
  /** Tangent-space normal tile (null: none). */
  readonly normal: (SurfaceMap<LinksNormalKind> & { readonly scale: number }) | null;
  readonly roughness: number;
  /** Sheen of cut grass (green, fringe, fairway) or silica micro-sheen; 0 = none. */
  readonly sheen: number;
  /** Optional clearcoat micro-glint (raked silica sand bunkers). */
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
}

export type LinksSurfaceSlot = "rough" | "fairway" | "firstCut" | "green" | "fringe" | "bunker";

/** Texel sizes (square). The mow mask is a smooth low-frequency band, so 128 px is plenty for it. */
export const TEXEL_SIZE: Record<LinksMaskKind | LinksNormalKind, number> = {
  mow: 128,
  patch: 256,
  blades: 256,
  clumps: 256,
  sand: 256,
  basalt: 256,
  regolith: 256
};

/** One mow stripe pair per 18 m of the line of play (two 9 m stripes). */
export const MOW_TILE_METRES = 18;
/** Championship putting-green mow stripe pair (two 2.25 m directional cut bands). */
export const GREEN_MOW_TILE_METRES = 4.5;

// 6.4 broadcast uplift: crisp directional mow stripes on BOTH fairway and putting green, matte velvety turf roughness
// (no plastic mirror glare), stronger micro-blade normal relief, and deeply raked silica bunker sand.
const turf = (
  roughKind: LinksNormalKind,
  roughScale: number,
  bunkerKind: LinksNormalKind,
  opts: { roughness?: number; sheen?: number; greenStripes?: boolean } = {}
): Record<LinksSurfaceSlot, LinksSurface> => ({
  rough: { mask: { kind: "patch", tileMetres: 1 }, normal: { kind: roughKind, tileMetres: 1, scale: roughScale }, roughness: opts.roughness ?? 0.94, sheen: 0 },
  firstCut: { mask: { kind: "patch", tileMetres: 1 }, normal: { kind: "blades", tileMetres: 1, scale: 0.8 }, roughness: 0.86, sheen: opts.sheen !== undefined ? opts.sheen * 0.45 : 0.1 },
  fairway: { mask: { kind: "mow", tileMetres: MOW_TILE_METRES }, normal: { kind: "blades", tileMetres: 1, scale: 0.76 }, roughness: 0.78, sheen: opts.sheen ?? 0.18 },
  fringe: { mask: null, normal: { kind: "blades", tileMetres: 0.5, scale: 0.6 }, roughness: 0.72, sheen: (opts.sheen ?? 0.18) * 0.9 },
  green: {
    mask: opts.greenStripes === false ? null : { kind: "mow", tileMetres: GREEN_MOW_TILE_METRES },
    normal: { kind: "blades", tileMetres: 0.5, scale: 0.48 },
    roughness: 0.66,
    sheen: (opts.sheen ?? 0.18) + 0.08
  },
  bunker: {
    mask: null,
    normal: { kind: bunkerKind, tileMetres: bunkerKind === "regolith" ? 2 : 1, scale: 0.85 },
    roughness: bunkerKind === "regolith" ? 0.95 : 0.88,
    sheen: bunkerKind === "regolith" ? 0 : 0.1,
    clearcoat: bunkerKind === "regolith" ? 0 : 0.12,
    clearcoatRoughness: 0.44
  }
});

/**
 * The surface set per course theme: long marram-and-fescue clumps on the dunes, lush parkland clumps, cracked basalt
 * rough and ash bunkers at Cinder Rim, alpine clumps, short synthetic-looking blades on the floodlit harbour, cratered
 * regolith on Mare (dusty: no fairway sheen).
 */
export const TURF_SURFACES: Record<CourseTheme, Record<LinksSurfaceSlot, LinksSurface>> = {
  // 6.4 broadcast uplift: low grazing sheen (0.14) eliminates the pale milky veil at low sunrise angles while preserving
  // crisp morning-dew blade highlights on the putting green.
  dunes: turf("clumps", 0.85, "sand", { sheen: 0.14 }),
  parkland: turf("clumps", 0.68, "sand", { sheen: 0.18 }),
  volcanic: turf("basalt", 0.78, "sand", { roughness: 0.96, sheen: 0.12 }),
  alpine: turf("clumps", 0.62, "sand", { sheen: 0.16 }),
  nightCity: turf("blades", 0.55, "sand", { sheen: 0.24 }),
  lunar: turf("regolith", 0.72, "regolith", { roughness: 0.97, sheen: 0, greenStripes: false })
};

/** Texels per metre of a slot (texel size / tile metres). */
export function texelsPerMetre(map: SurfaceMap<LinksMaskKind | LinksNormalKind>): number {
  return TEXEL_SIZE[map.kind] / map.tileMetres;
}

/** 32-bit integer hash (lowbias32) of a lattice coordinate and a seed, mapped to [0, 1). */
export function hash01(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const wrap = (n: number, cells: number) => ((n % cells) + cells) % cells;

/**
 * Value noise on a wrapping lattice of `cells` by `cellsY` (bilinear, smoothstep), seamless over the unit tile; a smaller
 * `cellsY` stretches the features along v (grass blades).
 */
export function tiledNoise(u: number, v: number, cells: number, seed: number, cellsY = cells): number {
  const x = u * cells;
  const y = v * cellsY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash01(wrap(x0, cells), wrap(y0, cellsY), seed);
  const b = hash01(wrap(x0 + 1, cells), wrap(y0, cellsY), seed);
  const c = hash01(wrap(x0, cells), wrap(y0 + 1, cellsY), seed);
  const d = hash01(wrap(x0 + 1, cells), wrap(y0 + 1, cellsY), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function greyBlock(size: number, value: (u: number, v: number) => number): TexelBlock {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const g = value((x + 0.5) / size, (y + 0.5) / size);
      const i = (y * size + x) * 4;
      data[i] = g;
      data[i + 1] = g;
      data[i + 2] = g;
      data[i + 3] = 255;
    }
  }
  return { size, data };
}

/** Tangent-space normals (OpenGL convention, +Y up) from a wrapping height function by central differences. */
function normalBlock(size: number, height: (u: number, v: number) => number, strength: number): TexelBlock {
  const data = new Uint8ClampedArray(size * size * 4);
  const e = 1 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const dx = (height(u + e, v) - height(u - e, v)) * strength;
      const dy = (height(u, v + e) - height(u, v - e)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = Math.round((-dx / l * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((-dy / l * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  return { size, data };
}

/** Soft band over `stripes` stripes per tile: 1 on a light stripe, 0 on a dark one, cosine edges `edge` stripes wide. */
function band(t: number, stripes: number, edge: number): number {
  const p = wrap(t * stripes, 2);
  const d = Math.min(Math.abs(p - 1), Math.abs(p), Math.abs(p - 2));
  const k = Math.min(1, d / edge);
  const s = 0.5 - 0.5 * Math.cos(Math.PI * k);
  return p < 1 ? 0.5 + 0.5 * s : 0.5 - 0.5 * s;
}

/** Mowing mask: crisp PGA-broadcast light vs dark directional grass-grain bands along u (184..252), with subtle roller grain. */
export function mowStripeTexels(size = TEXEL_SIZE.mow, seed = 0x11a5): TexelBlock {
  // 6.4 broadcast uplift: higher-contrast directional mower grain (184..252) with tighter 0.13 stripe transition
  return greyBlock(size, (u, v) => {
    const stripe = band(u, 2, 0.13);
    const grain = 5 * (tiledNoise(u, v, 8, seed, 4) - 0.5) + 3 * (tiledNoise(u, v, 32, seed + 5, 8) - 0.5);
    return Math.max(176, Math.min(255, Math.round(184 + 68 * stripe + grain)));
  });
}

/** Rough mottling: rich organic tuft-scale clumps, fescue variation and fine grain, 174..255 (multiplied over rough colour). */
export function patchTexels(size = TEXEL_SIZE.patch, seed = 0x7a7c): TexelBlock {
  return greyBlock(size, (u, v) => {
    const n = 0.52 * tiledNoise(u, v, 6, seed) + 0.3 * tiledNoise(u, v, 20, seed + 3) + 0.18 * tiledNoise(u, v, 48, seed + 9);
    return Math.max(168, Math.min(255, Math.round(174 + 81 * n)));
  });
}

/** Normal tile of one kind (seeded per kind). */
export function normalTexels(kind: LinksNormalKind, size = TEXEL_SIZE[kind]): TexelBlock {
  switch (kind) {
    case "blades":
      // fine streaks: high frequency across the blades, lower along them for broadcast turf grain
      return normalBlock(size, (u, v) => 0.58 * tiledNoise(u, v, 96, 0xb1a0) + 0.42 * tiledNoise(u, v, 128, 0xb1a1, 16), 2.35);
    case "clumps":
      return normalBlock(size, (u, v) => 0.55 * tiledNoise(u, v, 12, 0xc1c0) + 0.45 * tiledNoise(u, v, 64, 0xc1c1), 4.2);
    case "sand":
      // crisp sculpted bunker-rake furrows with gentle organic curve plus fine silica sand grain
      return normalBlock(
        size,
        (u, v) =>
          0.62 * Math.sin(2 * Math.PI * (8 * v + 0.45 * (tiledNoise(u, v, 4, 0x5a0d) - 0.5))) * 0.5 +
          0.16 * Math.sin(2 * Math.PI * (16 * v + 0.45 * (tiledNoise(u, v, 4, 0x5a0d) - 0.5))) * 0.25 +
          0.26 * tiledNoise(u, v, 128, 0x5a0e),
        4.1
      );
    case "basalt":
      return normalBlock(size, (u, v) => basaltHeight(u, v), 6);
    case "regolith":
      return normalBlock(size, (u, v) => regolithHeight(u, v), 5);
  }
}

/** Cracked basalt: jittered cells on a wrapping 6x6 lattice; height drops into the cracks (F2 - F1 small). */
function basaltHeight(u: number, v: number, cells = 6, seed = 0xba5a): number {
  const x = u * cells, y = v * cells;
  const cx = Math.floor(x), cy = Math.floor(y);
  let f1 = Infinity, f2 = Infinity;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const gx = cx + i, gy = cy + j;
      const px = gx + 0.15 + 0.7 * hash01(wrap(gx, cells), wrap(gy, cells), seed);
      const py = gy + 0.15 + 0.7 * hash01(wrap(gx, cells), wrap(gy, cells), seed + 1);
      const d = Math.hypot(x - px, y - py);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
  }
  const crack = Math.min(1, (f2 - f1) / 0.12);
  return 0.6 * crack + 0.15 * tiledNoise(u, v, 48, seed + 2);
}

/** Cratered regolith: a few rimmed bowls (wrapped) over fine dust grain. */
function regolithHeight(u: number, v: number, seed = 0x4e60): number {
  let h = 0.25 * tiledNoise(u, v, 64, seed) + 0.15 * tiledNoise(u, v, 16, seed + 1);
  for (let k = 0; k < 7; k++) {
    const cx = hash01(k, 0, seed + 2), cy = hash01(k, 1, seed + 2);
    const r = 0.05 + 0.09 * hash01(k, 2, seed + 2);
    const dx = wrap(u - cx + 0.5, 1) - 0.5, dy = wrap(v - cy + 0.5, 1) - 0.5;
    const d = Math.hypot(dx, dy) / r;
    if (d < 1.4) h += d < 1 ? -0.5 * (1 - d * d) + 0.25 * d ** 6 : 0.25 * Math.max(0, 1 - (d - 1) / 0.4);
  }
  return h;
}

/** Every texel block one course mounts (deduplicated by kind), for the texture budget. */
export function courseTextureKinds(theme: CourseTheme): readonly (LinksMaskKind | LinksNormalKind)[] {
  const set = new Set<LinksMaskKind | LinksNormalKind>();
  for (const s of Object.values(TURF_SURFACES[theme])) {
    if (s.mask) set.add(s.mask.kind);
    if (s.normal) set.add(s.normal.kind);
  }
  return [...set];
}

/** GPU bytes of a course's turf textures with a full mip chain (RGBA8, 4/3 for the mips), per distinct tile repeat. */
export function courseTextureBytes(theme: CourseTheme): number {
  const keys = new Set<string>();
  let bytes = 0;
  for (const s of Object.values(TURF_SURFACES[theme])) {
    for (const map of [s.mask, s.normal]) {
      if (!map) continue;
      const key = `${map.kind}|${map.tileMetres}`;
      if (keys.has(key)) continue;
      keys.add(key);
      bytes += Math.ceil((TEXEL_SIZE[map.kind] ** 2 * 4 * 4) / 3);
    }
  }
  return bytes;
}

/**
 * sRGB lift for a material colour under a grey mask, so the masked surface keeps about the 4.6.2 mean colour (255 over the
 * mask's mean byte: mow stripes about 238, rough patches about 228).
 */
// 6.4 broadcast uplift: mow 1.15 / patch 1.16 preserve the course mean luminance while showing crisp broadcast stripe contrast
export const MASK_COLOR_LIFT: Record<LinksMaskKind, number> = { mow: 1.15, patch: 1.16 };
