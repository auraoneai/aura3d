/**
 * Patrol Wing world layout: deterministic placement of every solid prop the
 * scene draws on the island (pines, village houses, sea stacks) plus the
 * landmark obstacles, and the spatial hash the crash surface reads.
 *
 * Anything that reads as solid in the flight volume has a collider here
 * (lesson V12): a vertical cylinder from the ground to its top. The scene
 * draws from the same lists, so the drawn prop and the collider match.
 */
import { createFbm2D, seededRandom } from "@aura3d/engine/procedural";
import { worldHeight } from "./terrain";

export interface PropCollider {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly top: number;
}

export interface PinePlacement {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  /** Tree height in metres. */
  readonly h: number;
}

export interface HousePlacement {
  readonly x: number;
  readonly z: number;
  /** Floor height (top of the plinth). */
  readonly floor: number;
  /** Lowest ground under the footprint (plinth bottom reference). */
  readonly low: number;
  readonly yaw: number;
  readonly w: number;
  readonly d: number;
  readonly h: number;
  readonly style: number;
}

export interface SeaStack {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly h: number;
  readonly seed: number;
  readonly yaw: number;
}

/** Weathered sandstone stacks off the south and west sea cliffs. */
export const SEA_STACKS: readonly SeaStack[] = [
  { x: -700, z: 140, r: 11, h: 34, seed: 3, yaw: 0.4 },
  { x: -742, z: 126, r: 6.5, h: 22, seed: 7, yaw: 1.1 },
  { x: -560, z: 150, r: 9, h: 28, seed: 11, yaw: 2.1 },
  { x: -905, z: 92, r: 12, h: 40, seed: 13, yaw: 0.8 },
  { x: -1062, z: -40, r: 10, h: 36, seed: 19, yaw: 2.6 },
  { x: -1045, z: -175, r: 7, h: 24, seed: 23, yaw: 1.7 },
  { x: -150, z: 118, r: 8, h: 26, seed: 29, yaw: 0.2 }
];

/** Harbour village on the bay's north shore. */
export const VILLAGE = { x: -330, z: -46, radius: 95 } as const;

/** Polylines the props keep clear of: the course corridor and the roads. */
export interface ClearLine {
  readonly points: readonly (readonly [number, number])[];
  readonly clearance: number;
}

function lineDistance(points: readonly (readonly [number, number])[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!, b = points[i + 1]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)));
  }
  return best;
}

function groundRange(x: number, z: number, r: number): { readonly min: number; readonly max: number } {
  let min = worldHeight(x, z), max = min;
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const h = worldHeight(x + Math.cos(a) * r, z + Math.sin(a) * r);
    min = Math.min(min, h);
    max = Math.max(max, h);
  }
  return { min, max };
}

/** Village houses stepped up the slope above the quay. */
export function villageHouses(): readonly HousePlacement[] {
  const rand = seededRandom(9090);
  const placed: HousePlacement[] = [];
  for (let tries = 0; placed.length < 34 && tries < 1600; tries += 1) {
    const x = VILLAGE.x - 95 + rand() * 190;
    const z = VILLAGE.z - 70 + rand() * 46;
    const g = groundRange(x, z, 3.6);
    if (g.min < 1.6 || g.max - g.min > 3.6 || g.max > 46) continue;
    const w = 4.6 + rand() * 2.8, d = 3.6 + rand() * 1.2;
    if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < Math.max(p.w, p.d) / 2 + Math.max(w, d) / 2 + 1.8)) continue;
    const tall = rand() < 0.3;
    placed.push({ x, z, floor: g.max + 0.1, low: g.min, yaw: 0.15 + (rand() - 0.5) * 0.35, w, d, h: tall ? 4.4 + rand() * 1.2 : 2.4 + rand() * 0.6, style: placed.length });
  }
  return placed;
}

/**
 * Coastal pine forest: clusters on the island slopes from 4 to 95 m, off
 * steep rock, kept clear of the airfield, village, roads, landmarks and the
 * ring course corridor (so a pilot on the course line never meets a trunk).
 */
export function pineForest(clear: readonly ClearLine[], keepOut: readonly PropCollider[]): readonly PinePlacement[] {
  const rand = seededRandom(4242);
  const patch = createFbm2D(77, { octaves: 3, frequency: 1 / 120 });
  const out: PinePlacement[] = [];
  for (let tries = 0; out.length < 1400 && tries < 26000; tries += 1) {
    const x = -1000 + rand() * 900;
    const z = -560 + rand() * 600;
    const y = worldHeight(x, z);
    if (y < 4 || y > 95) continue;
    const slope = Math.hypot(worldHeight(x + 3, z) - worldHeight(x - 3, z), worldHeight(x, z + 3) - worldHeight(x, z - 3)) / 6;
    if (slope > 0.75) continue;
    // Forest patches: dense in the noise highs, scattered elsewhere.
    const density = 0.12 + 0.88 * Math.max(0, Math.min(1, patch(x, z) * 1.8 + 0.25));
    if (rand() > density) continue;
    if (x > -110 && z > -40) continue; // airfield headland stays open
    if (Math.abs(x - VILLAGE.x) < VILLAGE.radius + 10 && z > VILLAGE.z - 80 && z < -20) continue;
    if (clear.some((line) => lineDistance(line.points, x, z) < line.clearance)) continue;
    if (keepOut.some((o) => Math.hypot(o.x - x, o.z - z) < o.radius + 6)) continue;
    const t = rand();
    out.push({ x, z, y, h: 4.5 + t * t * 6 + rand() * 1.5 });
  }
  return out;
}

// ---- spatial hash ---------------------------------------------------------------

const CELL = 32;

export class PropHash {
  private readonly cells = new Map<number, PropCollider[]>();

  constructor(props: readonly PropCollider[]) {
    for (const p of props) {
      const x0 = Math.floor((p.x - p.radius) / CELL), x1 = Math.floor((p.x + p.radius) / CELL);
      const z0 = Math.floor((p.z - p.radius) / CELL), z1 = Math.floor((p.z + p.radius) / CELL);
      for (let cx = x0; cx <= x1; cx += 1) {
        for (let cz = z0; cz <= z1; cz += 1) {
          const key = cx * 100003 + cz;
          const list = this.cells.get(key);
          if (list) list.push(p);
          else this.cells.set(key, [p]);
        }
      }
    }
  }

  /** Highest prop top covering (x, z), or -Infinity. */
  topAt(x: number, z: number): number {
    const list = this.cells.get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL));
    if (!list) return -Infinity;
    let top = -Infinity;
    for (const p of list) {
      const dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz < p.radius * p.radius && p.top > top) top = p.top;
    }
    return top;
  }
}
