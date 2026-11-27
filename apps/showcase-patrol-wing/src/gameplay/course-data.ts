/**
 * Patrol Wing course data: the world surface, pad and ring-gate constants.
 *
 * The world is the coastline archipelago in ./terrain.ts: a main island of
 * about 1.1 x 0.6 km with ridges, a valley, beaches and sea cliffs, and six
 * smaller islands out to about 2 km. The flight model crashes on
 * `terrainSurface`, the same surface the scene draws (baked grid with the
 * drawn mesh's triangle split, or the analytic height outside the play area),
 * plus the solid landmark towers in `OBSTACLES`, so nothing solid in the
 * flight path is drawn without a collider (lesson V12).
 */
import { AIRFIELD_Y, worldHeight } from "./terrain";
import { pineForest, PropHash, SEA_STACKS, villageHouses, type ClearLine, type PropCollider } from "./world-layout";

export { worldHeight } from "./terrain";

export const OCEAN_LEVEL = 0;

/** Flight volume: the ceiling and the horizontal corridor the director keeps a manual pilot inside. */
export const WORLD = {
  minX: -1240,
  maxX: 520,
  minZ: -820,
  maxZ: 460,
  ceiling: 210,
  /** Released-keys assist floor above the ground (metres). */
  floorClearance: 9
} as const;

/**
 * Solid vertical landmarks (lighthouse, radar mast, turbine towers): a
 * cylinder from its base up to `top`. Flying into one is a terrain crash.
 */
export interface Obstacle {
  readonly name: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly top: number;
}

export const LIGHTHOUSE = { x: -958, z: -132, height: 24 } as const;
export const RADAR_SITE = { x: -340, z: -282 } as const;
export const SIGNAL_MAST = { x: -525, z: -72, height: 30 } as const;
export const TURBINES: readonly { readonly x: number; readonly z: number; readonly yaw: number }[] = [
  { x: -300, z: -268, yaw: 0.6 },
  { x: -232, z: -232, yaw: 0.6 },
  { x: -178, z: -186, yaw: 0.6 }
];
export const TURBINE_HUB = 34;
export const TURBINE_BLADE = 15;
/** Road bridge from the north coast to the north islet: deck height and ends (x, z). */
export const BRIDGE = { x: -232, fromZ: -528, toZ: -662, deckY: 16 } as const;

export const OBSTACLES: readonly Obstacle[] = [
  { name: "lighthouse", x: LIGHTHOUSE.x, z: LIGHTHOUSE.z, radius: 3.4, top: worldHeight(LIGHTHOUSE.x, LIGHTHOUSE.z) + LIGHTHOUSE.height + 4 },
  { name: "radar station", x: RADAR_SITE.x, z: RADAR_SITE.z, radius: 6, top: worldHeight(RADAR_SITE.x, RADAR_SITE.z) + 16 },
  { name: "signal mast", x: SIGNAL_MAST.x, z: SIGNAL_MAST.z, radius: 1.6, top: worldHeight(SIGNAL_MAST.x, SIGNAL_MAST.z) + SIGNAL_MAST.height },
  ...TURBINES.map((t, i) => ({ name: `wind turbine ${i + 1}`, x: t.x, z: t.z, radius: 2.2, top: worldHeight(t.x, t.z) + TURBINE_HUB + TURBINE_BLADE })),
  // Bridge piers and towers every 28 m along the span.
  ...[0, 1, 2, 3, 4].map((i) => ({ name: `bridge pier ${i + 1}`, x: BRIDGE.x, z: BRIDGE.fromZ + ((BRIDGE.toZ - BRIDGE.fromZ) * (i + 0.5)) / 5, radius: 3.2, top: BRIDGE.deckY + 9 }))
];



export const PAD_CENTER: readonly [number, number, number] = [0, AIRFIELD_Y, 17];
export const PAD_Y = AIRFIELD_Y;
export const PAD_RADIUS = 2.4;
/** Nose west (-X) on the pad: the departure runs up the valley. */
export const PAD_HEADING_YAW = Math.PI;

// ---- ring course -------------------------------------------------------------

export interface RingGate {
  readonly index: number;
  readonly position: readonly [number, number, number];
  /** Visual yaw for the torus (perpendicular to the flight path). */
  readonly yaw: number;
  readonly radius: number;
  /** What the gate is flown past, for the HUD and evidence. */
  readonly landmark: string;
}

/** Gate centres (x, z) and height above the ground (or sea) beneath them. */
const GATE_PLAN: readonly { readonly x: number; readonly z: number; readonly above: number; readonly landmark: string }[] = [
  { x: -150, z: -45, above: 14, landmark: "valley mouth" },
  { x: -430, z: -190, above: 15, landmark: "valley floor under the wind turbines" },
  { x: -700, z: -215, above: 18, landmark: "head of the valley" },
  { x: -1010, z: -255, above: 26, landmark: "round the lighthouse headland" },
  { x: -975, z: 15, above: 20, landmark: "below the west sea cliffs" },
  { x: -650, z: 88, above: 18, landmark: "along the south cliffs" },
  { x: -330, z: 15, above: 16, landmark: "across the harbour bay" }
];

/**
 * Seven ordered gates on a 2.2 km tour: up the valley from the runway,
 * round the lighthouse, back along the sea cliffs and across the harbour bay,
 * then home to the pad. Each torus faces along the leg it is flown on.
 */
export const RING_GATES: readonly RingGate[] = GATE_PLAN.map((g, index) => {
  const prev = index === 0 ? { x: PAD_CENTER[0], z: PAD_CENTER[2] } : GATE_PLAN[index - 1]!;
  const next = GATE_PLAN[index + 1] ?? { x: PAD_CENTER[0] + 60, z: PAD_CENTER[2] };
  const dx = next.x - prev.x;
  const dz = next.z - prev.z;
  const ground = Math.max(worldHeight(g.x, g.z), OCEAN_LEVEL);
  return {
    index,
    position: [g.x, Math.round((ground + g.above) * 10) / 10, g.z],
    // The torus aperture faces local Z; turn it so local Z runs along the path.
    yaw: Math.atan2(dx, dz),
    radius: 2.4,
    landmark: g.landmark
  };
});

export const RING_COUNT = RING_GATES.length;

// ---- solid props: drawn by the scene, collided here ------------------------------

/** Roads between the landmarks (x, z waypoints); the scene drapes them on the ground. */
export const ROADS: readonly (readonly (readonly [number, number])[])[] = [
  // Airfield up the valley side to the village.
  [[-20, 27], [-80, 12], [-140, -18], [-200, -38], [-260, -48], [-318, -52]],
  // Village west along the south slope to the lighthouse.
  [[-330, -54], [-420, -64], [-520, -44], [-620, -34], [-720, -62], [-820, -100], [-900, -120], [-944, -128]],
  // Village up to the radar ridge, then on to the bridge.
  [[-300, -60], [-282, -120], [-300, -190], [-330, -250], [-338, -270]],
  [[-338, -276], [-300, -330], [-262, -420], [-240, -500], [-232, -527]]
];

/** The course line (pad, gates, pad) and roads that trees keep clear of. */
const COURSE_LINE: readonly (readonly [number, number])[] = [
  [PAD_CENTER[0], PAD_CENTER[2]],
  ...GATE_PLAN.map((g) => [g.x, g.z] as const),
  [PAD_CENTER[0] + 60, PAD_CENTER[2]]
];
const CLEAR_LINES: readonly ClearLine[] = [{ points: COURSE_LINE, clearance: 46 }, ...ROADS.map((points) => ({ points, clearance: 6 }))];

export const VILLAGE_HOUSES = villageHouses();
const LANDMARK_KEEP_OUT: readonly PropCollider[] = [
  ...OBSTACLES.map((o) => ({ x: o.x, z: o.z, radius: o.radius + 12, top: o.top })),
  { x: LIGHTHOUSE.x + 8, z: LIGHTHOUSE.z + 2, radius: 18, top: 0 }
];
export const PINES = pineForest(CLEAR_LINES, LANDMARK_KEEP_OUT);

const PROP_COLLIDERS: readonly PropCollider[] = [
  ...SEA_STACKS.map((st) => ({ x: st.x, z: st.z, radius: st.r * 1.05, top: st.h })),
  ...VILLAGE_HOUSES.map((house) => ({ x: house.x, z: house.z, radius: Math.max(house.w, house.d) / 2, top: house.floor + house.h + house.d * 0.42 })),
  // A pine's canopy is solid to its top; the radius is the lower skirt.
  ...PINES.map((p) => ({ x: p.x, z: p.z, radius: p.h * 0.24, top: p.y + p.h })),
  ...OBSTACLES
];
const PROP_HASH = new PropHash(PROP_COLLIDERS);

/** True when (x, z) is over the bridge deck (a solid slab the plane crashes on). */
function onBridgeDeck(x: number, z: number): boolean {
  return Math.abs(x - BRIDGE.x) < 4.5 && z < BRIDGE.fromZ && z > BRIDGE.toZ;
}

/**
 * Walkable/crash surface: the drawn ground or the sea, raised to the top of
 * any solid prop (landmark, house, pine, sea stack, bridge deck) the point is
 * inside.
 */
export function terrainSurface(x: number, z: number): number {
  let h = Math.max(worldHeight(x, z), OCEAN_LEVEL);
  if (onBridgeDeck(x, z)) h = Math.max(h, BRIDGE.deckY + 0.6);
  return Math.max(h, PROP_HASH.topAt(x, z));
}
