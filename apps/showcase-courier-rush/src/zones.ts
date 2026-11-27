/**
 * Courier Rush city data — streets, delivery docks, colliders, spawn.
 *
 * Authored fresh for the single-path rebuild. The street centrelines are
 * read off the engine `city.block` kit's own road boxes (main roads on the
 * x=0 / z=0 axes, avenues at authored x=-3.45 / 2.55, cross streets at
 * authored z=-2.7 / 2.55) scaled by CITY_SCALE, so the data below always
 * describes the asphalt the kit actually draws. Dock sites, the traffic
 * loop, dock dressing, lamps and the spawn are new route-local authoring:
 * every dock sits on a main-street curb, clear of the tower footprints and
 * of the avenue/cross-street rectangle the traffic loop drives.
 *
 * Pure data + geometry helpers: no engine imports, no DOM. The dispatch
 * (`./dispatch`) and the scene/vehicle surface in `./main` both read this
 * one module, which is what makes "zone data with no retired-tree import"
 * structural rather than a promise.
 */

/** Uniform world scale applied to the authored city-block kit. */
export const CITY_SCALE = 6;

/** Kit main-road half-width after scaling (authored 0.22 x CITY_SCALE). */
export const MAIN_ROAD_HALF_WIDTH = 0.22 * CITY_SCALE;
/** Kit side-road half-width after scaling (authored 0.15 x CITY_SCALE). */
export const SIDE_ROAD_HALF_WIDTH = 0.15 * CITY_SCALE;

/**
 * World Y of the kit road tops. Road boxes are authored centred at
 * y=0.012..0.015 with 0.022..0.024 thickness, so the driven surface sits
 * at authored 0.024 x CITY_SCALE. The vehicle chassis samples this per
 * wheel through `streetSurfaceY`; nothing seats the van on a hand-picked
 * lift constant.
 */
export const ROAD_SURFACE_Y = 0.024 * CITY_SCALE;

/** World Y of the kit ground plane (authored y=-0.04 x CITY_SCALE). */
export const GROUND_PLANE_Y = -0.04 * CITY_SCALE;

export interface StreetSegment {
  readonly id: string;
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly halfWidth: number;
}

/**
 * Drivable street centrelines in world units, one per kit road. Endpoints
 * stop inside the drawn asphalt (kit roads run +/-32.4 world units on the
 * mains) so guidance dashes and the surface query never outrun the mesh.
 */
export const STREET_SEGMENTS: readonly StreetSegment[] = [
  { id: "main-street-ns", ax: 0, az: -30, bx: 0, bz: 30, halfWidth: MAIN_ROAD_HALF_WIDTH },
  { id: "main-street-ew", ax: -29, az: 0, bx: 29, bz: 0, halfWidth: MAIN_ROAD_HALF_WIDTH },
  { id: "west-avenue", ax: -20.7, az: -15, bx: -20.7, bz: 14, halfWidth: SIDE_ROAD_HALF_WIDTH },
  { id: "east-avenue", ax: 15.3, az: -15, bx: 15.3, bz: 14, halfWidth: SIDE_ROAD_HALF_WIDTH },
  { id: "south-cross", ax: -20, az: -16.2, bx: 17, bz: -16.2, halfWidth: SIDE_ROAD_HALF_WIDTH },
  { id: "north-cross", ax: -20, az: 15.3, bx: 17, bz: 15.3, halfWidth: SIDE_ROAD_HALF_WIDTH }
];

/** Distance from a point to a street segment's centreline. */
export function distanceToSegment(segment: StreetSegment, x: number, z: number): number {
  const dx = segment.bx - segment.ax;
  const dz = segment.bz - segment.az;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq));
  return Math.hypot(x - (segment.ax + dx * t), z - (segment.az + dz * t));
}

/**
 * Driven-surface height at a world point. The scene culls the kit's raised
 * sidewalk slabs and draws one flush wet paving plane at the road-top height
 * (src/scene.ts pavingNodes), so the road, the dock curbs and the pavement
 * are one surface. The old step down to the kit ground plane 0.38 m below
 * the road dropped the van's outer wheels whenever a dock pull-in crossed
 * the curb allowance. This is the query the vehicle chassis samples at each wheel.
 */
export function streetSurfaceY(_x: number, _z: number): number {
  return ROAD_SURFACE_Y;
}

export interface Junction {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  /** Half-size of the crossing box: the wider of the two crossing roads. */
  readonly halfSize: number;
}

/**
 * Every crossing of two drawn streets, computed from STREET_SEGMENTS (a
 * north-south and an east-west segment cross where each spans the other's
 * line), so the list always matches the asphalt the kit draws.
 */
export const JUNCTIONS: readonly Junction[] = STREET_SEGMENTS.flatMap((a, i) =>
  STREET_SEGMENTS.slice(i + 1).flatMap((b) => {
    const aNs = a.ax === a.bx;
    const bNs = b.ax === b.bx;
    if (aNs === bNs) return [];
    const ns = aNs ? a : b;
    const ew = aNs ? b : a;
    const x = ns.ax;
    const z = ew.az;
    const spans = x >= Math.min(ew.ax, ew.bx) && x <= Math.max(ew.ax, ew.bx) && z >= Math.min(ns.az, ns.bz) && z <= Math.max(ns.az, ns.bz);
    return spans ? [{ id: `${ns.id}x${ew.id}`, x, z, halfSize: Math.max(ns.halfWidth, ew.halfWidth) }] : [];
  })
);

/** The junction whose crossing box (plus `margin`) contains the point, or null between junctions. */
export function junctionAt(x: number, z: number, margin = 0.6): Junction | null {
  for (const junction of JUNCTIONS) {
    if (Math.abs(x - junction.x) <= junction.halfSize + margin && Math.abs(z - junction.z) <= junction.halfSize + margin) return junction;
  }
  return null;
}

/** Radius (world units) around a junction inside which traffic counts toward it being busy. */
export const BUSY_JUNCTION_RADIUS = 14;

export interface ZoneSite {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  /** Short dispatch-radio name shown in the HUD objective. */
  readonly label: string;
  /** Road the dock fronts: bollards line up along this axis. */
  readonly road: "ns" | "ew";
}

/** Sensor radius shared by pickup and drop docks, in world units. */
export const ZONE_RADIUS = 3.2;

/**
 * Delivery docks, all on main-street curbs. The 2.4-unit curb offset parks
 * the van half off the 1.32-unit half-road while the 3.2-unit sensor still
 * reaches the lane centre, so a dock triggers on a clean pull-in. Every
 * site clears the kit tower footprints (`TOWER_BOXES`) and the
 * avenue/cross intersections by construction.
 */
export const ZONE_SITES: readonly ZoneSite[] = [
  // North-south docks use the east curb: west-curb bollards at x=-2.4
  // would clip the x=-5.7 tower row (footprint reaches x=-2.46).
  { id: "north-tower-dock", x: 2.4, z: 18, label: "north tower dock", road: "ns" },
  { id: "south-depot-dock", x: 2.4, z: -19, label: "south depot dock", road: "ns" },
  { id: "central-kiosk-dock", x: 2.4, z: -8, label: "central kiosk", road: "ns" },
  { id: "west-market-stand", x: -17, z: 2.4, label: "west market stand", road: "ew" },
  { id: "east-plaza-stand", x: 20, z: -2.4, label: "east plaza stand", road: "ew" },
  { id: "canal-stand", x: -11, z: -2.4, label: "canal stand", road: "ew" }
];

/** The dock whose sensor contains the point, or null between docks. */
export function zoneAt(x: number, z: number): ZoneSite | null {
  for (const site of ZONE_SITES) {
    if (Math.hypot(x - site.x, z - site.z) <= ZONE_RADIUS) return site;
  }
  return null;
}

export interface PropCollider {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/**
 * Route-drawn street lamps (src/scene.ts draws a pole and a warm head at
 * each). The kit's own lamp meshes are culled for the draw budget, so the
 * former colliders (the kit lamp table) were invisible, and three sat in
 * the asphalt. These stand on curbs the scene draws: at the far ends of the
 * two main streets, past every dock, where no delivery leg turns, and four
 * by the traffic-loop avenues. Every one is off the driven lanes, outside
 * every dock sensor and clear of the towers
 * (tests/unit/retired17/courier-rush.test.ts).
 */
const LAMP_POSITIONS: readonly (readonly [number, number])[] = [
  [-2.2, -28], [-2.2, 28], [4.9, -28], [4.9, 28],
  [-27, -5], [27, -5], [-27, 4.2], [27, 4.2],
  [-23.1, -12.3], [-17.7, 12.3], [12.3, -12.3], [18.3, 12.3]
];

export const LAMP_COLLIDERS: readonly PropCollider[] = LAMP_POSITIONS.map(([x, z], index) => ({
  id: `lamp-${index + 1}`,
  x,
  z,
  radius: 0.3
}));

/** Free corridor either side of each main street, bounded by the tower rows (see TOWER_BOXES). */
export const NS_CORRIDOR = { minX: -2.46, maxX: 5.46 } as const;
export const EW_CORRIDOR = { minZ: -5.46, maxZ: 4.56 } as const;

/**
 * Dock sign posts: one per dock, against the tower facade behind the
 * dock (x = 5.2 on the north-south main, the facade side of the east-west
 * main), so they mark the dock without standing in the pull-in. They are
 * solid: the van is pushed off one, no strike.
 */
export const DOCK_POSTS: readonly PropCollider[] = ZONE_SITES.map((site) => ({
  id: `dock-post-${site.id}`,
  // East-west docks: toward the centre (the outer side meets the avenues).
  x: site.road === "ns" ? NS_CORRIDOR.maxX - 0.2 : site.x - Math.sign(site.x) * 1.6,
  // Along the street away from the city centre, so no post nears a cross street.
  z: site.road === "ns" ? site.z + Math.sign(site.z) * 1.6 : site.z > 0 ? EW_CORRIDOR.maxZ - 0.2 : EW_CORRIDOR.minZ + 0.2,
  radius: 0.12
}));

/**
 * Storefront canopy over each dock's curb, facing the road: centre and yaw. The canopy
 * underside sits at 2.9 m, above the 2.46 m fitted van, so it needs no
 * collider.
 */
export const DOCK_CANOPIES: readonly { readonly x: number; readonly z: number; readonly yaw: number; readonly siteId: string }[] = ZONE_SITES.map((site) => ({
  siteId: site.id,
  x: site.road === "ns" ? NS_CORRIDOR.maxX - 0.9 : site.x,
  z: site.road === "ns" ? site.z : site.z > 0 ? EW_CORRIDOR.maxZ - 0.9 : EW_CORRIDOR.minZ + 0.9,
  // Yaw turns the canopy's local +X (storefront side) away from the road:
  // local +X maps to world (cos yaw, -sin yaw) on X/Z.
  yaw: site.road === "ns" ? 0 : site.z > 0 ? -Math.PI / 2 : Math.PI / 2
}));

export interface TowerBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/**
 * Kit tower footprints: the kit instances 20 towers on a 5x4 slot grid
 * (authored x slots -4.25..3.3, z slots -4..3.65) at 1.08 authored units
 * square. Scaled, each footprint is 6.48 world units square. The van is
 * pushed out of these boxes; towers never award strikes.
 */
const KIT_TOWER_X_SLOTS = [-4.25, -2.58, -0.95, 1.45, 3.3] as const;
const KIT_TOWER_Z_SLOTS = [-4, -1.45, 1.3, 3.65] as const;
const TOWER_HALF = (1.08 * CITY_SCALE) / 2;

export const TOWER_BOXES: readonly TowerBox[] = KIT_TOWER_Z_SLOTS.flatMap((zSlot) =>
  KIT_TOWER_X_SLOTS.map((xSlot) => ({
    minX: xSlot * CITY_SCALE - TOWER_HALF,
    maxX: xSlot * CITY_SCALE + TOWER_HALF,
    minZ: zSlot * CITY_SCALE - TOWER_HALF,
    maxZ: zSlot * CITY_SCALE + TOWER_HALF
  }))
);

/**
 * Traffic rectangle: the two avenues joined by the two cross streets,
 * entirely off the main streets the courier legs run on. Corners are the
 * kit intersections; `laneOffset` keeps each direction on its own side of
 * the 0.9-unit half-roads.
 */
export const TRAFFIC_LOOP = {
  corners: [
    { x: -20.7, z: -16.2 },
    { x: 15.3, z: -16.2 },
    { x: 15.3, z: 15.3 },
    { x: -20.7, z: 15.3 }
  ] as const,
  laneOffset: 0.5
} as const;

/**
 * Shift spawn on the north main street, facing south (heading -PI/2 in
 * the arcade vehicle's 0=+X convention). Holding throttle from spawn
 * rolls straight through the first pickup sensor at north-tower-dock.
 */
export const SPAWN_POSE = { x: 0.7, z: 24, heading: -Math.PI / 2 } as const;
