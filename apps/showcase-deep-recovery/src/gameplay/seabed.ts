/**
 * Seabed bathymetry shared by the sim (dive.ts, salvage.ts, reef.ts) and the drawn world (scene.ts).
 *
 * The seabed is a set of axis-aligned terraces. scene.ts draws each one as a solid box from its `top` down to
 * SEABED_BASE_Y, so the visible ground at any x/z is the highest terrace covering it, which is exactly what
 * `seabedHeightAt` returns. The sim collides with the same boxes: nothing solid is drawn that the sub passes through,
 * and there is no floor the player cannot see.
 *
 * Layout (buoy at the origin; the spawn camera looks toward -z):
 *   - sand basin around the buoy (y -7.65) with two wreck sections resting on it, ringing a blue hole straight under
 *     the buoy that drops to the abyssal floor (the winch's hoist shaft);
 *   - north of the basin the reef breaks: the mast ledge (-17) and twilight shelf (-26) to the north-west, the open
 *     abyssal floor (-61.5) to the north and north-east, where the black boxes and the boiler wreck lie;
 *   - east: the hull shelf (-49); south: the sunlit reef (-14) and outer reef (-18); west: a twilight shelf (-26),
 *     the chasm pit (abyssal floor, open from above) and the spire reef (-25);
 *   - basalt walls close the play space at x = +-23.25.
 */
export interface SeabedTerrace {
  readonly id: string;
  readonly kind: "sand" | "reef" | "trench" | "abyss" | "wall";
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** World y of the terrace's top face. */
  readonly top: number;
}

/** Top of the abyssal floor that underlies everything inside the walls. */
export const ABYSS_FLOOR_Y = -61.5;
/** Every drawn terrace box extends down to here, so no terrace shows an underside. */
export const SEABED_BASE_Y = -63.5;
/** Inner face of the basalt walls. */
export const WALL_INNER_X = 23.25;
export const BASIN_SAND_Y = -7.65;
const WALL_OUTER_X = 30;
const EDGE_Z = 56;
const W = WALL_INNER_X;

export const SEABED_TERRACES: readonly SeabedTerrace[] = [
  { id: "shelf-abyssal-floor", kind: "abyss", minX: -W, maxX: W, minZ: -EDGE_Z, maxZ: EDGE_Z, top: ABYSS_FLOOR_Y },
  // Sand basin ringing the blue hole under the buoy (x -3.5..4, z -10..3.5 drops straight to the abyss and
  // opens north onto the black-box ledge, the winch cable's way up).
  { id: "shelf-basin-sand", kind: "sand", minX: -12, maxX: -3.5, minZ: -10, maxZ: 8, top: BASIN_SAND_Y },
  { id: "shelf-basin-sand-east", kind: "sand", minX: 4, maxX: 12, minZ: -10, maxZ: 8, top: BASIN_SAND_Y },
  { id: "shelf-basin-sand-south", kind: "sand", minX: -3.5, maxX: 4, minZ: 3.5, maxZ: 8, top: BASIN_SAND_Y },
  { id: "shelf-mast-ledge", kind: "reef", minX: -12, maxX: -1.5, minZ: -17.5, maxZ: -10, top: -17 },
  { id: "shelf-twilight-north", kind: "trench", minX: -W, maxX: -1.5, minZ: -40, maxZ: -17.5, top: -26 },
  { id: "shelf-twilight-west", kind: "trench", minX: -W, maxX: -12, minZ: -17.5, maxZ: 8, top: -26 },
  { id: "shelf-spire-reef", kind: "trench", minX: -W, maxX: -12, minZ: 18, maxZ: EDGE_Z, top: -25 },
  { id: "shelf-sunlit-reef", kind: "reef", minX: -12, maxX: 12, minZ: 8, maxZ: 26, top: -14 },
  { id: "shelf-outer-reef", kind: "reef", minX: -12, maxX: W, minZ: 26, maxZ: EDGE_Z, top: -18 },
  { id: "shelf-hull-east", kind: "trench", minX: 12, maxX: W, minZ: -10, maxZ: 26, top: -49 },
  { id: "trench-wall-west", kind: "wall", minX: -WALL_OUTER_X, maxX: -W, minZ: -EDGE_Z, maxZ: EDGE_Z, top: 2 },
  { id: "trench-wall-east", kind: "wall", minX: W, maxX: WALL_OUTER_X, minZ: -EDGE_Z, maxZ: EDGE_Z, top: 2 }
];

/** Highest seabed top under the square footprint [x-r, x+r] x [z-r, z+r]; -Infinity outside every terrace. */
export function seabedUnder(x: number, z: number, r = 0): number {
  let top = -Infinity;
  for (const t of SEABED_TERRACES) {
    if (x + r < t.minX || x - r > t.maxX || z + r < t.minZ || z - r > t.maxZ) continue;
    if (t.top > top) top = t.top;
  }
  return top;
}

/** Visible seabed height at a point (the drawn terrace top). */
export function seabedHeightAt(x: number, z: number): number {
  return seabedUnder(x, z, 0);
}

export interface TerrainBody { x: number; y: number; z: number }

/** Terrace edges this little above a body's keel are stepped onto; higher ones block it. */
const STEP_UP = 0.2;

/**
 * Keep a body out of the seabed after it moved from `prev` to `pos`. A terrace face it ran into blocks the horizontal
 * axis that hit it (it slides along the other one), and its keel (`pos.y - keel`) never goes below the floor under its
 * footprint. Returns the speed lost into the seabed (0 when nothing was hit).
 */
export function resolveSeabed(prev: TerrainBody, pos: TerrainBody, vel: TerrainBody, footprint: number, keel: number): number {
  const clear = (x: number, z: number): boolean => seabedUnder(x, z, footprint) <= pos.y - keel + STEP_UP;
  let lost = 0;
  if (!clear(pos.x, pos.z)) {
    if (clear(pos.x, prev.z)) { lost = Math.abs(vel.z); pos.z = prev.z; vel.z = 0; }
    else if (clear(prev.x, pos.z)) { lost = Math.abs(vel.x); pos.x = prev.x; vel.x = 0; }
    else { lost = Math.hypot(vel.x, vel.z); pos.x = prev.x; pos.z = prev.z; vel.x = 0; vel.z = 0; }
  }
  const floor = seabedUnder(pos.x, pos.z, footprint);
  if (pos.y - keel < floor) {
    pos.y = floor + keel;
    if (vel.y < 0) { lost = Math.max(lost, -vel.y); vel.y = 0; }
  }
  return lost;
}

/** Lowest y a straight segment a -> b may pass at each sample so a body of `footprint` stays above the seabed. */
export function segmentClears(a: TerrainBody, b: TerrainBody, footprint: number, keel: number, margin = 0.2): boolean {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(len / 0.75));
  for (let i = 1; i <= n; i += 1) {
    const t = i / n;
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
    if (y - keel < seabedUnder(x, z, footprint) + margin) return false;
  }
  return true;
}

/** True when the straight line a -> b runs through open water (no drawn terrace in between). */
export function waterLineOfSight(a: TerrainBody, b: TerrainBody): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const n = Math.max(1, Math.ceil(len / 0.5));
  for (let i = 1; i < n; i += 1) {
    const t = i / n;
    if (a.y + (b.y - a.y) * t < seabedHeightAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
  }
  return true;
}

/** Wreck sections resting on the basin sand near the buoy: drawn by scene.ts, solid in dive.ts, not sonar targets. */
export const BASIN_WRECKS = [
  { id: "wreck-prow-basin", x: -8.5, z: -7.0, size: 4.4, rotY: 0.42 },
  { id: "wreck-stern-basin", x: 7.5, z: -6.5, size: 4.8, rotY: -0.55 }
] as const;
/** deepWreckSection bounds 9.01 x 7.621 x 9 (aura-assets.route.ts): fitted height per metre of max dimension. */
export const WRECK_HEIGHT_PER_SIZE = 7.621 / 9.01;
/** Collision radius per metre of fitted max dimension. */
export const WRECK_RADIUS_PER_SIZE = 0.45;
