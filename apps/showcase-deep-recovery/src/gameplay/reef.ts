/**
 * Seabed environment, depth zones, wreck obstacles, and recovery buoy.
 *
 * Coordinates:
 *   - Y = 0 is the ocean surface (where the recovery buoy floats).
 *   - Y < 0 is underwater depth:
 *       Zone 1 "Shallow Reef"   : 0m to -15m (multiplier 1.0x)
 *       Zone 2 "Mid Wreck Trench": -15m to -35m (multiplier 1.5x, oxygen drain 1.4x)
 *       Zone 3 "Abyssal Chasm"  : -35m to -60m (multiplier 2.5x, oxygen drain 2.0x, hull creaks)
 *   - The seabed is the terraced bathymetry in ./seabed (abyssal floor at Y = -61.5m).
 */
import { ABYSS_FLOOR_Y, WALL_INNER_X, WRECK_HEIGHT_PER_SIZE, WRECK_RADIUS_PER_SIZE, seabedHeightAt } from "./seabed";

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface DepthZone {
  readonly id: 1 | 2 | 3;
  readonly name: string;
  readonly minY: number;
  readonly maxY: number;
  readonly valueMultiplier: number;
  readonly oxygenDrainRate: number; // base drain per second
  readonly fogDensity: number;
  readonly ambientColor: string;
}

export const DEPTH_ZONES: readonly DepthZone[] = [
  {
    id: 1,
    name: "Shallow Reef",
    minY: -15,
    maxY: 0,
    valueMultiplier: 1.0,
    oxygenDrainRate: 0.8,
    fogDensity: 0.012,
    ambientColor: "#0a2236"
  },
  {
    id: 2,
    name: "Mid Wreck Trench",
    minY: -35,
    maxY: -15,
    valueMultiplier: 1.5,
    oxygenDrainRate: 1.2,
    fogDensity: 0.022,
    ambientColor: "#051320"
  },
  {
    id: 3,
    name: "Abyssal Chasm",
    minY: -65,
    maxY: -35,
    valueMultiplier: 2.5,
    oxygenDrainRate: 1.8,
    fogDensity: 0.038,
    ambientColor: "#02070e"
  }
];

export function getDepthZone(y: number): DepthZone {
  if (y > -15) return DEPTH_ZONES[0]!;
  if (y > -35) return DEPTH_ZONES[1]!;
  return DEPTH_ZONES[2]!;
}

export interface WreckObstacle {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
}

/**
 * Sonar-target wrecks, each resting on the seabed terrace under it (seabed.ts). `size` is the drawn deepWreckSection's
 * fitted max dimension; the collision cylinder (radius, height) and centre y derive from it, so what the sub hits is
 * what the frame shows.
 */
const WRECK_SITES = [
  { id: "wreck-mast-1", x: -7, z: -13.75, size: 6.5 },
  { id: "wreck-hull-1", x: 18, z: -4, size: 8 },
  { id: "wreck-boiler-1", x: 6, z: -20, size: 6.5 },
  { id: "reef-spire-1", x: -17.5, z: 30, size: 7.5 },
  { id: "reef-arch-1", x: 2, z: 34, size: 7.5 }
] as const;

export const WRECK_OBSTACLES: readonly (WreckObstacle & { readonly size: number })[] = WRECK_SITES.map((w) => {
  const height = w.size * WRECK_HEIGHT_PER_SIZE;
  return { id: w.id, x: w.x, z: w.z, size: w.size, radius: w.size * WRECK_RADIUS_PER_SIZE, height, y: seabedHeightAt(w.x, w.z) + height / 2 };
});

export const BUOY_STATION = {
  x: 0,
  y: 0,
  z: 0,
  dockRadius: 5.5,
  sensorRadius: 4.5
};

export const WORLD_BOUNDS = {
  minX: -WALL_INNER_X,
  maxX: WALL_INNER_X,
  minZ: -55,
  maxZ: 55,
  surfaceY: 0,
  seabedY: ABYSS_FLOOR_Y
};
