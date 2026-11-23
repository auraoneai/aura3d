/**
 * Pure analytical terrain heightfields, biome boundaries, landmarks, and deterministic solid
 * circle obstacles shared by sim.ts, world.ts, presentation.ts, and autopilot.ts.
 * Guarantees ground contact parity AND solid collision parity between physics and rendered meshes.
 */

export type ActId = "valley" | "forest" | "crag" | "flight";

export const VALLEY_HALF = 56;
export const FOREST_HALF_X = 28;
export const FOREST_MIN_Z = -40;
export const FOREST_MAX_Z = 44;
export const CRAG_HALF_X = 14;
export const CRAG_MIN_Z = -22;
export const CRAG_MAX_Z = 24;
export const FLIGHT_LENGTH = 860;
export const FLIGHT_HALF_X = 32;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** X centerline of the winding river in Act 1 (Sunlit Valley). */
export function valleyRiverCenterX(z: number): number {
  return 13.5 + Math.sin(z * 0.065) * 4.5 + Math.cos(z * 0.032) * 2.0;
}

/** Half-width of the river channel at coordinate z. */
export function valleyRiverHalfWidth(z: number): number {
  const fordFactor = 1 - 0.18 * Math.exp(-((z + 12) * (z + 12)) / 36);
  return 5.2 * fordFactor;
}

/** True when (x, z) is on the shallow walkable stone ford crossing. */
export function isOnValleyFord(x: number, z: number): boolean {
  const rx = valleyRiverCenterX(z);
  return Math.abs(z + 12) < 4.2 && Math.abs(x - rx) < 6.4;
}

/** Analytical ground height in Act 1 (Sunlit Valley). */
export function valleyHeight(x: number, z: number): number {
  let h =
    Math.sin(x * 0.055) * Math.cos(z * 0.05) * 0.55 +
    Math.sin(x * 0.12 + z * 0.09) * 0.22;

  // Flatten opening courtyard & sage grove around (-2, -25) so Kolam, boulder, sage & hero sit cleanly
  const dYard = Math.hypot(x + 1.5, z + 25.0);
  h *= smoothstep(9.5, 18.0, dYard);

  // Western terraced high shelf around (-34, -6), height +5.8 m with a southern terraced ramp
  const shelfDx = (x + 34) / 14;
  const shelfDz = (z + 6) / 15;
  const shelfR = Math.hypot(shelfDx, shelfDz);
  const shelfPlateau = (1 - smoothstep(0.68, 1.12, shelfR)) * 5.8;

  const rampMaskX = 1 - smoothstep(3.0, 6.2, Math.abs(x + 25.5));
  const rampSlope = smoothstep(13.5, 1.5, z) * 5.8;
  const rampH = rampMaskX * rampSlope * (1 - smoothstep(0.0, 4.0, -z - 2));

  h += Math.max(shelfPlateau, rampH);

  // Carve winding river bed (raised slightly on stone ford at z = -12)
  const rx = valleyRiverCenterX(z);
  const rw = valleyRiverHalfWidth(z);
  const riverDist = Math.abs(x - rx);
  const riverCarve = (1 - smoothstep(rw * 0.45, rw * 1.15, riverDist)) * 1.45;
  const fordLift = Math.exp(-((z + 12) * (z + 12)) / 14) * 1.15;
  h -= Math.max(0, riverCarve - fordLift);

  // Slight rise on eastern camp bank around (28, -10)
  const dFordCamp = Math.hypot(x - 28, z + 10);
  h += (1 - smoothstep(5, 13, dFordCamp)) * 0.85;

  // Gentle meadow basin around (-22, 22)
  const dMeadow = Math.hypot(x + 22, z - 22);
  h = h * (0.4 + 0.6 * smoothstep(4, 11, dMeadow)) + (1 - smoothstep(5, 11, dMeadow)) * 0.25;

  // Outer valley rim rise beyond radius 48 m
  const rimDist = Math.hypot(x, z);
  h += smoothstep(47, 62, rimDist) * 11.5;

  return h;
}

/** Analytical ground height in Act 2 (Shadow Wood & Hollow Grove). */
export function forestHeight(x: number, z: number): number {
  const descent = -2.6 * smoothstep(-6, 8, z);
  const sideBank = smoothstep(7, 22, Math.abs(x)) * (2.8 + Math.sin(z * 0.14) * 0.6);
  const dArena = Math.hypot(x, z - 20);
  const arenaMask = smoothstep(13, 21, dArena);
  const ripple = Math.sin(x * 0.18) * Math.cos(z * 0.16) * 0.18 * arenaMask;
  const arenaRim = smoothstep(18, 28, dArena) * 4.5 * smoothstep(2, 10, z);
  return descent + sideBank * arenaMask + arenaRim + ripple;
}

/** Analytical stepped stone height in Act 3a (Sunset Crag). */
export function cragHeight(x: number, z: number): number {
  if (z <= -8) return 0;
  if (z >= 8) {
    const dNest = Math.hypot(x, z - 17);
    return 7.2 + (1 - smoothstep(2.5, 5.5, dNest)) * 0.45;
  }
  const t = (z + 8) / 16;
  const rawSteps = t * 12;
  const idx = Math.floor(rawSteps);
  const frac = smoothstep(0.0, 0.22, rawSteps - idx);
  return ((idx + frac) / 12) * 7.2;
}

/** Ground height lookup across all acts. */
export function terrainHeight(act: ActId, x: number, z: number): number {
  if (act === "valley") return valleyHeight(x, z);
  if (act === "forest") return forestHeight(x, z);
  if (act === "crag") return cragHeight(x, z);
  return -24;
}

/** Approximate terrain surface normal via central difference. */
export function terrainNormal(act: ActId, x: number, z: number): [number, number, number] {
  const eps = 0.35;
  const hx0 = terrainHeight(act, x - eps, z);
  const hx1 = terrainHeight(act, x + eps, z);
  const hz0 = terrainHeight(act, x, z - eps);
  const hz1 = terrainHeight(act, x, z + eps);
  const nx = hx0 - hx1;
  const ny = 2 * eps;
  const nz = hz0 - hz1;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

export const VALLEY_WATER_Y = -0.68;

/**
 * Named landmarks shared across sim, autopilot, physics colliders, and world dressing.
 * Reminder of Aura3D right-handed coordinates when facing +Z (`yaw = 0`):
 *   -X = Screen RIGHT,  +X = Screen LEFT,  +Z = Ahead.
 */
export const VALLEY_LANDMARKS = {
  spawn: [0, 0, -28] as const,
  hut: [9.2, 0, -32.2] as const,
  heroBanyan: [-9.2, 0, -17.6] as const,
  sage: [-5.6, 0, -19.8] as const,
  peacockRock: [-3.1, 0, -22.2] as const,
  homeShrine: [7.6, 0, -21.2] as const,
  meadowShrine: [-10.5, 0, 14.5] as const,
  shelfShrine: [-25.5, 0, -16.0] as const,
  fordCamp: [28.0, 0, -10.5] as const,
  meadowCamp: [-22.5, 0, 22.0] as const,
  highCamp: [-34.0, 0, -6.0] as const,
  thornGate: [0, 0, 40.5] as const,
  fordCenter: [13.5, 0, -12.0] as const
} as const;

export const FOREST_LANDMARKS = {
  spawn: [0, 0, -33] as const,
  shrine: [-7.5, 0, -24] as const,
  guardOutpost: [0, 0, -13] as const,
  bossSpawn: [0, -2.6, 23] as const,
  arenaCenter: [0, -2.6, 20] as const,
  cragPortal: [0, -2.6, 37] as const
} as const;

export const CRAG_LANDMARKS = {
  spawn: [0, 0, -15] as const,
  eagleNest: [0, 7.65, 16.5] as const
} as const;

/**
 * Single-source-of-truth tree placements `[x, z, scale]` shared by world rendering AND physics collision.
 * Leaves clean sunlit sky vistas and generous walkable trails across the valley & clearing.
 */
export const VALLEY_TREE_SPOTS: readonly (readonly [number, number, number])[] = [
  // Framing the opening sunlit clearing (high leafy crowns against azure sky!)
  [6.4, -15.5, 0.96],
  [11.8, -24.5, 1.04],
  [-15.2, -25.5, 1.12],
  [-13.0, -9.2, 1.05],
  [1.8, -8.5, 0.92],
  // Mid-valley & river banks
  [21.5, -24.5, 1.02],
  [23.5, 6.5, 1.14],
  [35.0, -2.0, 1.06],
  [34.5, -20.5, 1.1],
  [5.2, 11.5, 1.08],
  [-17.2, 2.5, 1.12],
  // Northern meadow & rim
  [-12.5, 29.0, 1.12],
  [-33.0, 26.0, 1.1],
  [16.0, 28.0, 1.15],
  [-22.0, -28.0, 1.02],
  [-41.0, -16.0, 1.1],
  [-40.0, 9.0, 1.14],
  [25.5, 23.5, 1.08],
  [-8.2, 34.0, 1.02],
  [9.5, 35.0, 1.06]
];

export const FOREST_TREE_SPOTS: readonly (readonly [number, number, number])[] = [
  [-10.2, -28, 1.15],
  [10.4, -26, 1.12],
  [-12.2, -16, 1.25],
  [11.8, -14, 1.2],
  [-11.0, -3, 1.15],
  [11.4, -1, 1.18],
  [-19.5, 11, 1.3],
  [19.5, 12, 1.3],
  [-22.0, 24, 1.35],
  [22.0, 24, 1.35],
  [-16.0, 36, 1.22],
  [16.0, 36, 1.22]
];

export const FOREST_TORCH_SPOTS: readonly (readonly [number, number])[] = [
  [-4.6, -24],
  [4.6, -21],
  [-5.2, -12],
  [5.2, -9],
  [-8.5, 7],
  [8.5, 7]
];

// ---------------------------------------------------------------------------
// Deterministic Solid Circle Obstacle Colliders (Physics + Camera + AI)
// ---------------------------------------------------------------------------

export interface CircleObstacle {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly kind: "tree" | "structure" | "rock" | "shrine" | "hearth" | "gate";
}

const staticObstacleCache = new Map<string, readonly CircleObstacle[]>();

/** Build deterministic solid circle colliders matching every rendered tree, hut, boulder, shrine, hearth & gate. */
export function getStaticObstacles(
  act: ActId,
  thornGateOpen = false,
  bossDefeated = false
): readonly CircleObstacle[] {
  const key = `${act}:${thornGateOpen ? 1 : 0}:${bossDefeated ? 1 : 0}`;
  const cached = staticObstacleCache.get(key);
  if (cached) return cached;

  const list: CircleObstacle[] = [];
  if (act === "valley") {
    // Monumental Hero Banyan trunk behind the meditating sage
    list.push({
      id: "hero-banyan",
      x: VALLEY_LANDMARKS.heroBanyan[0],
      z: VALLEY_LANDMARKS.heroBanyan[2],
      radius: 2.15,
      kind: "tree"
    });
    // Every sunlit valley banyan trunk
    for (let i = 0; i < VALLEY_TREE_SPOTS.length; i++) {
      const [tx, tz, sc] = VALLEY_TREE_SPOTS[i]!;
      list.push({ id: `v-tree-${i}`, x: tx, z: tz, radius: 1.18 * sc, kind: "tree" });
    }
    // Hermitage cottage hut
    list.push({
      id: "valley-hut",
      x: VALLEY_LANDMARKS.hut[0],
      z: VALLEY_LANDMARKS.hut[2],
      radius: 2.75,
      kind: "structure"
    });
    // Meditating sage seated on mossy boulder + Peacock mossy boulder
    list.push({
      id: "elder-sage",
      x: VALLEY_LANDMARKS.sage[0],
      z: VALLEY_LANDMARKS.sage[2],
      radius: 1.25,
      kind: "rock"
    });
    list.push({
      id: "peacock-rock",
      x: VALLEY_LANDMARKS.peacockRock[0],
      z: VALLEY_LANDMARKS.peacockRock[2],
      radius: 1.05,
      kind: "rock"
    });
    // Shrines (solid carved sandstone altar plinths)
    list.push({ id: "shrine-home", x: VALLEY_LANDMARKS.homeShrine[0], z: VALLEY_LANDMARKS.homeShrine[2], radius: 1.3, kind: "shrine" });
    list.push({ id: "shrine-meadow", x: VALLEY_LANDMARKS.meadowShrine[0], z: VALLEY_LANDMARKS.meadowShrine[2], radius: 1.3, kind: "shrine" });
    list.push({ id: "shrine-shelf", x: VALLEY_LANDMARKS.shelfShrine[0], z: VALLEY_LANDMARKS.shelfShrine[2], radius: 1.3, kind: "shrine" });
    // Sacred Hearth fire altars
    list.push({ id: "hearth-0", x: VALLEY_LANDMARKS.fordCamp[0], z: VALLEY_LANDMARKS.fordCamp[2], radius: 1.2, kind: "hearth" });
    list.push({ id: "hearth-1", x: VALLEY_LANDMARKS.meadowCamp[0], z: VALLEY_LANDMARKS.meadowCamp[2], radius: 1.2, kind: "hearth" });
    list.push({ id: "hearth-2", x: VALLEY_LANDMARKS.highCamp[0], z: VALLEY_LANDMARKS.highCamp[2], radius: 1.2, kind: "hearth" });
    // Northern Thorn Gate stone jamb pillars + locked bramble wall
    const [gx, , gz] = VALLEY_LANDMARKS.thornGate;
    list.push({ id: "gate-pillar-l", x: gx - 3.6, z: gz, radius: 1.35, kind: "gate" });
    list.push({ id: "gate-pillar-r", x: gx + 3.6, z: gz, radius: 1.35, kind: "gate" });
    if (!thornGateOpen) {
      list.push({ id: "gate-thorns-l", x: gx - 1.5, z: gz, radius: 1.45, kind: "gate" });
      list.push({ id: "gate-thorns-c", x: gx, z: gz, radius: 1.45, kind: "gate" });
      list.push({ id: "gate-thorns-r", x: gx + 1.5, z: gz, radius: 1.45, kind: "gate" });
    }
  } else if (act === "forest") {
    for (let i = 0; i < FOREST_TREE_SPOTS.length; i++) {
      const [tx, tz, sc] = FOREST_TREE_SPOTS[i]!;
      list.push({ id: `f-tree-${i}`, x: tx, z: tz, radius: 1.45 * sc, kind: "tree" });
    }
    list.push({ id: "shrine-forest", x: FOREST_LANDMARKS.shrine[0], z: FOREST_LANDMARKS.shrine[2], radius: 1.3, kind: "shrine" });
    for (let i = 0; i < FOREST_TORCH_SPOTS.length; i++) {
      const [tx, tz] = FOREST_TORCH_SPOTS[i]!;
      list.push({ id: `f-torch-${i}`, x: tx, z: tz, radius: 0.45, kind: "structure" });
    }
    const [px, , pz] = FOREST_LANDMARKS.cragPortal;
    list.push({ id: "portal-pillar-l", x: px - 3.6, z: pz, radius: 1.35, kind: "gate" });
    list.push({ id: "portal-pillar-r", x: px + 3.6, z: pz, radius: 1.35, kind: "gate" });
    if (!bossDefeated) {
      list.push({ id: "portal-bar-c", x: px, z: pz, radius: 2.2, kind: "gate" });
    }
  } else if (act === "crag") {
    list.push({ id: "crag-flag-l", x: -6.5, z: 11, radius: 0.5, kind: "structure" });
    list.push({ id: "crag-flag-r", x: 6.5, z: 11, radius: 0.5, kind: "structure" });
    list.push({ id: "crag-nest", x: CRAG_LANDMARKS.eagleNest[0], z: CRAG_LANDMARKS.eagleNest[2], radius: 2.1, kind: "rock" });
  }

  staticObstacleCache.set(key, list);
  return list;
}

/**
 * Multi-pass smooth circle-vs-circle pushout resolution.
 * Prevents any actor from penetrating trees, huts, boulders, shrines, hearths, or gates,
 * while letting them slide effortlessly along curved trunks and walls.
 */
export function resolveCircleObstacles(
  x: number,
  z: number,
  actorRadius: number,
  obstacles: readonly CircleObstacle[]
): { x: number; z: number; collided: boolean; normalX: number; normalZ: number } {
  let rx = x;
  let rz = z;
  let collided = false;
  let nxSum = 0;
  let nzSum = 0;

  for (let pass = 0; pass < 3; pass++) {
    let any = false;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i]!;
      const dx = rx - o.x;
      const dz = rz - o.z;
      const minDist = actorRadius + o.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq);
        const nx = dist > 1e-5 ? dx / dist : 0;
        const nz = dist > 1e-5 ? dz / dist : -1;
        const push = minDist - dist;
        rx += nx * push;
        rz += nz * push;
        nxSum += nx;
        nzSum += nz;
        collided = true;
        any = true;
      }
    }
    if (!any) break;
  }

  const nLen = Math.hypot(nxSum, nzSum);
  return {
    x: rx,
    z: rz,
    collided,
    normalX: nLen > 1e-5 ? nxSum / nLen : 0,
    normalZ: nLen > 1e-5 ? nzSum / nLen : 0
  };
}
