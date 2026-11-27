/**
 * Patrol Wing world terrain: one coastline archipelago shared by the flight
 * sim and the drawn mesh.
 *
 * `worldHeightAnalytic` is the authored height (metres, sea level 0): a
 * ~900 x 600 m main island built from overlapping land blobs with a warped
 * coastline, ridged mountains, a carved west-running valley from the
 * airfield, sea cliffs on the south and west coasts, a beach bay for the
 * harbour and a flat airfield shelf on the south-east headland, plus six
 * smaller islands out to the horizon.
 *
 * The play area (`CORE`) is baked once into a 4 m Float32 grid. Inside it the
 * crash surface is the grid's triangle interpolation with the same diagonal
 * split as the drawn mesh, so the ground the plane hits is exactly the ground
 * drawn at full detail. Outside the grid (far islands, beyond the flight
 * bounds) the surface is the analytic height the far meshes are built from.
 *
 * Deterministic: seeded noise only, no clock, no random.
 */
import { createFbm2D } from "@aura3d/engine/procedural";

export const SEA_LEVEL = 0;

/** Baked play-area grid: 4 m cells, 48-cell (192 m) tiles. */
export const CORE = {
  minX: -1152,
  minZ: -768,
  cell: 4,
  tileCells: 48,
  tilesX: 9,
  tilesZ: 6
} as const;
export const CORE_MAX_X = CORE.minX + CORE.cell * CORE.tileCells * CORE.tilesX;
export const CORE_MAX_Z = CORE.minZ + CORE.cell * CORE.tileCells * CORE.tilesZ;
const COLS = CORE.tileCells * CORE.tilesX + 1;
const ROWS = CORE.tileCells * CORE.tilesZ + 1;

// ---- analytic height ------------------------------------------------------------

const warp = createFbm2D(404, { octaves: 3, frequency: 1 / 260 });
const coastDetail = createFbm2D(405, { octaves: 3, frequency: 1 / 70 });
const macro = createFbm2D(101, { octaves: 4, frequency: 1 / 380 });
const ridged = createFbm2D(202, { octaves: 5, frequency: 1 / 230, ridged: true });
const detail = createFbm2D(303, { octaves: 3, frequency: 1 / 38 });
const gullies = createFbm2D(505, { octaves: 3, frequency: 1 / 90, ridged: true });

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

interface Blob {
  readonly x: number;
  readonly z: number;
  readonly rx: number;
  readonly rz: number;
  readonly rot: number;
}

/** 1 at the blob centre, 0 on its rim, negative outside. */
function blob(b: Blob, x: number, z: number): number {
  const c = Math.cos(b.rot), s = Math.sin(b.rot);
  const u = ((x - b.x) * c + (z - b.z) * s) / b.rx;
  const v = (-(x - b.x) * s + (z - b.z) * c) / b.rz;
  return 1 - Math.hypot(u, v);
}

/** Smooth union of land masks (k = blend width in mask units). */
function smax(a: number, b: number, k = 0.12): number {
  const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k));
  return mix(a, b, h) + k * h * (1 - h);
}

const MAIN_BLOBS: readonly Blob[] = [
  { x: -470, z: -205, rx: 450, rz: 270, rot: -0.1 },
  // South-east headland the airfield sits on.
  { x: -120, z: -25, rx: 150, rz: 58, rot: 0.12 },
  // West headland under the lighthouse.
  { x: -880, z: -120, rx: 95, rz: 52, rot: 0.35 },
  // North lobe behind the radar ridge.
  { x: -280, z: -430, rx: 190, rz: 115, rot: 0.2 }
];
/** Harbour bay cut into the south coast. */
const BAY: Blob = { x: -330, z: 40, rx: 120, rz: 85, rot: 0.15 };

/** Valley from the airfield runway west, up between the ridges. */
const VALLEY: readonly (readonly [number, number, number])[] = [
  // x, z, floor height
  [-20, 12, 3.2],
  [-130, -40, 8],
  [-270, -125, 15],
  [-430, -190, 24],
  [-580, -215, 34],
  [-720, -205, 46]
];

function valleyAt(x: number, z: number): { readonly d: number; readonly floor: number } {
  let best = Infinity;
  let floor = 0;
  for (let i = 0; i < VALLEY.length - 1; i += 1) {
    const a = VALLEY[i]!, b = VALLEY[i + 1]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
    const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
    if (d < best) {
      best = d;
      floor = mix(a[2], b[2], t);
    }
  }
  return { d: best, floor };
}

/** Ridge crest line: distance to a polyline. */
function lineDistance(points: readonly (readonly [number, number])[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!, b = points[i + 1]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)));
  }
  return best;
}
const NORTH_RIDGE: readonly (readonly [number, number])[] = [[-760, -370], [-560, -355], [-400, -330], [-240, -270], [-130, -175]];
const SOUTH_RIDGE: readonly (readonly [number, number])[] = [[-780, -100], [-640, -90], [-520, -85], [-400, -95], [-250, -60]];

/** Land mask of the main island: > 0 on land, 0 at the waterline. */
export function mainLandMask(x: number, z: number): number {
  let m = blob(MAIN_BLOBS[0]!, x, z);
  for (let i = 1; i < MAIN_BLOBS.length; i += 1) m = smax(m, blob(MAIN_BLOBS[i]!, x, z));
  // Warped, ragged coastline (weaker on the airfield headland).
  const nearAirfield = 1 - smooth(60, 200, Math.hypot(x + 20, z - 10));
  m += (warp(x, z) * 0.11 + coastDetail(x, z) * 0.03) * (1 - nearAirfield * 0.85);
  // Harbour bay.
  m = Math.min(m, -blob(BAY, x, z) * 0.55);
  return m;
}

/** 0 on beaches, 1 on sea cliffs (south and west coasts). */
function cliffiness(x: number, z: number): number {
  const southCliffs = smooth(-200, -470, x) * smooth(-860, -760, x) * smooth(-140, -40, z);
  const westCliffs = smooth(-720, -860, x);
  const notBay = smooth(90, 160, Math.hypot(x - BAY.x, z - BAY.z));
  return Math.min(1, Math.max(southCliffs, westCliffs)) * notBay;
}

function mainHeight(x: number, z: number): number {
  const m = mainLandMask(x, z);
  const k = cliffiness(x, z);
  if (m <= 0) {
    // Sea floor: a shallow shelf off beaches, a steep drop under the cliffs.
    return Math.max(-30, m * (45 + 260 * k) + detail(x, z) * 0.6 * (1 + m * 4));
  }
  const beach = 30 * smooth(0, 0.42, m);
  const cliffTop = 26 + 10 * macro(x * 1.7, z * 1.7);
  const cliff = cliffTop * smooth(0, 0.045, m) + 22 * smooth(0.04, 0.45, m);
  let h = mix(beach, cliff, k);
  // Uplands: ridged mountains rising inland, two named ridges.
  const inland = smooth(0.08, 0.5, m);
  const r = (ridged(x, z) + 1) * 0.5;
  h += inland * (r * r * 58 + (macro(x, z) + 1) * 12);
  h += 62 * Math.exp(-((lineDistance(NORTH_RIDGE, x, z) / 95) ** 2)) * smooth(0.05, 0.3, m);
  h += 38 * Math.exp(-((lineDistance(SOUTH_RIDGE, x, z) / 70) ** 2)) * smooth(0.05, 0.25, m);
  // Erosion-like gullies on the slopes.
  h -= inland * smooth(0.55, 0.95, (gullies(x, z) + 1) * 0.5) * 9;
  h += detail(x, z) * 1.6 * smooth(0, 0.1, m);
  // Valley: a broad floor with sloped sides, cut from the airfield west.
  const v = valleyAt(x, z);
  const sides = smooth(26, 120, v.d);
  const valleyH = v.floor + (v.d > 26 ? (v.d - 26) * 0.18 : 0) + detail(x * 0.7, z * 0.7) * 0.8;
  h = mix(Math.min(h, valleyH + 4), h, sides);
  return h;
}

// ---- small islands ----------------------------------------------------------------

export interface IslandSpec extends Blob {
  readonly name: string;
  readonly height: number;
  /** 0 = rounded hill, 1 = ridged and craggy. */
  readonly rugged: number;
  readonly cliff: number;
}

export const ISLANDS: readonly IslandSpec[] = [
  // Inside the play area.
  { name: "north islet", x: -250, z: -690, rx: 58, rz: 42, rot: 0.3, height: 26, rugged: 0.35, cliff: 0.7 },
  { name: "east islet", x: 410, z: -170, rx: 85, rz: 60, rot: -0.3, height: 34, rugged: 0.5, cliff: 0.4 },
  // Out toward the horizon (drawn coarse, beyond the flight bounds).
  { name: "south island", x: -160, z: 720, rx: 190, rz: 120, rot: 0.2, height: 70, rugged: 0.6, cliff: 0.5 },
  { name: "far west island", x: -1760, z: 140, rx: 330, rz: 210, rot: -0.25, height: 150, rugged: 0.8, cliff: 0.6 },
  { name: "north-west island", x: -1180, z: -1380, rx: 240, rz: 160, rot: 0.5, height: 115, rugged: 0.7, cliff: 0.3 },
  { name: "far east island", x: 1420, z: 520, rx: 200, rz: 130, rot: 0.1, height: 62, rugged: 0.5, cliff: 0.5 }
];

function islandHeightOf(spec: IslandSpec, x: number, z: number): number {
  let m = blob(spec, x, z);
  if (m < -0.6) return -30;
  m += warp(x + spec.x, z - spec.z) * 0.12 + coastDetail(x, z) * 0.04;
  if (m <= 0) return Math.max(-30, m * (50 + 200 * spec.cliff));
  const r = (ridged(x * 1.3 + spec.x, z * 1.3) + 1) * 0.5;
  const dome = smooth(0, 0.85, m);
  const cliff = smooth(0, 0.06, m) * spec.cliff;
  const body = spec.height * (dome * (1 - spec.rugged * 0.45) + spec.rugged * 0.45 * dome * r * r * 1.6);
  return Math.max(body, cliff * spec.height * 0.3) + detail(x, z) * 1.2 * smooth(0, 0.1, m);
}

// ---- airfield shelf ------------------------------------------------------------

export const AIRFIELD_Y = 3.2;
/** Runway / pad shelf: x and z extents of the flattened ground. */
const SHELF = { minX: -92, maxX: 5.5, minZ: 11.8, maxZ: 22.2 } as const;

function airfield(x: number, z: number, h: number): number {
  const dx = Math.max(SHELF.minX - x, 0, x - SHELF.maxX);
  const dz = Math.max(SHELF.minZ - z, 0, z - SHELF.maxZ);
  const w = 1 - smooth(0, 16, Math.hypot(dx, dz));
  let out = mix(h, AIRFIELD_Y, w);
  // Approach corridor east of the pad stays below the shelf: the final
  // approach comes in low over the sea from +X.
  if (x > 4 && x < 260 && Math.abs(z - 17) < 70) {
    const lateral = Math.max(0, Math.abs(z - 17) - 9);
    const cap = AIRFIELD_Y - (x - 4) * 0.55 + lateral * 1.4;
    out = Math.min(out, Math.max(cap, -30));
  }
  return out;
}

/** Authored height everywhere (analytic, not grid-snapped). */
export function worldHeightAnalytic(x: number, z: number): number {
  let h = mainHeight(x, z);
  for (const island of ISLANDS) {
    if (Math.abs(x - island.x) > island.rx * 1.6 + 60 || Math.abs(z - island.z) > island.rx * 1.6 + 60) continue;
    h = Math.max(h, islandHeightOf(island, x, z));
  }
  return airfield(x, z, h);
}

// ---- baked grid ----------------------------------------------------------------

let grid: Float32Array | null = null;

/** The play-area height grid (row-major, COLS x ROWS), baked on first use. */
export function coreGrid(): { readonly heights: Float32Array; readonly cols: number; readonly rows: number } {
  if (!grid) {
    const heights = new Float32Array(COLS * ROWS);
    for (let r = 0; r < ROWS; r += 1) {
      const z = CORE.minZ + r * CORE.cell;
      for (let c = 0; c < COLS; c += 1) heights[r * COLS + c] = worldHeightAnalytic(CORE.minX + c * CORE.cell, z);
    }
    grid = heights;
  }
  return { heights: grid, cols: COLS, rows: ROWS };
}

/**
 * Ground height: inside the play area the triangle interpolation of the baked
 * grid (same diagonal as the drawn mesh: corners (i+1, j)-(i, j+1)), outside
 * it the analytic height.
 */
export function worldHeight(x: number, z: number): number {
  const fx = (x - CORE.minX) / CORE.cell;
  const fz = (z - CORE.minZ) / CORE.cell;
  if (fx < 0 || fz < 0 || fx >= COLS - 1 || fz >= ROWS - 1) return worldHeightAnalytic(x, z);
  const { heights } = coreGrid();
  const i = Math.floor(fx), j = Math.floor(fz);
  const u = fx - i, v = fz - j;
  const a = heights[j * COLS + i]!;
  const b = heights[j * COLS + i + 1]!;
  const c = heights[(j + 1) * COLS + i]!;
  const d = heights[(j + 1) * COLS + i + 1]!;
  if (u + v <= 1) return a + (b - a) * u + (c - a) * v;
  return d + (c - d) * (1 - u) + (b - d) * (1 - v);
}
