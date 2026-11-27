// Authored level data for Skyline Runner: a side-on relay across three named
// districts (PRD §6.2): Steel Dawn (cool steel roofs), Hanging Grove (warm
// planted terraces) and Crown Heights (gold-lit towers). Rects are plain
// typed data consumed by `game.platformer`; motion (gravity/jump/run) is
// solved in src/run-sim.ts from these rects with `solvePlatformerMotion`,
// which rejects any rise or gap the declared jump cannot clear.
import type { solvePlatformerMotion } from "@aura3d/engine";

export type SkylineMotion = ReturnType<typeof solvePlatformerMotion>;

/** Player height in world units; the hero rig is scaled to this. */
export const SKYLINE_PLAYER_HEIGHT = 0.9;
export const SKYLINE_PLAYER_SIZE: readonly [number, number] = [0.55, SKYLINE_PLAYER_HEIGHT];

export interface SkylineDistrict {
  readonly id: "steel-dawn" | "hanging-grove" | "crown-heights";
  readonly label: string;
  /** World x where the district begins (its relay gate stands here). */
  readonly startX: number;
}

export const SKYLINE_DISTRICTS: readonly SkylineDistrict[] = [
  { id: "steel-dawn", label: "Steel Dawn", startX: -1 },
  { id: "hanging-grove", label: "Hanging Grove", startX: 17.6 },
  { id: "crown-heights", label: "Crown Heights", startX: 36.2 }
];

export const SKYLINE_START = { x: 0, y: 0.4 } as const;
export const SKYLINE_FINISH = { x: 55.2, y: 2.1 } as const;

// Gaps run 0.9 to 1.5 (the longest, the signature leap, is Crown Heights'
// 1.5 gap at x 46.9) and rises at most 0.45, inside the solved reach.
export const SKYLINE_PLATFORMS = [
  // Steel Dawn
  { id: "launch", x: -1, y: 0, width: 5.5, height: 0.4 },
  { id: "step", x: 5.4, y: 0.45, width: 3.4, height: 0.35 },
  { id: "mid", x: 9.7, y: 0.85, width: 3.8, height: 0.35 },
  { id: "high", x: 14.4, y: 1.25, width: 2.2, height: 0.35 },
  // Hanging Grove
  { id: "grove-gate", x: 17.6, y: 0.9, width: 4.6, height: 0.4 },
  { id: "grove-terrace", x: 23.3, y: 1.3, width: 3.2, height: 0.35 },
  { id: "grove-dip", x: 27.6, y: 0.85, width: 3.6, height: 0.35 },
  { id: "grove-rise", x: 32.3, y: 1.3, width: 2.9, height: 0.35 },
  // Crown Heights
  { id: "crown-gate", x: 36.2, y: 1.7, width: 4.4, height: 0.4 },
  { id: "crown-step", x: 41.7, y: 2.1, width: 2.8, height: 0.35 },
  { id: "crown-ledge", x: 45.4, y: 2.1, width: 1.5, height: 0.35 },
  { id: "crown-far", x: 48.4, y: 1.7, width: 3.2, height: 0.35 },
  { id: "finish-run", x: 52.6, y: 1.7, width: 5.4, height: 0.4 }
] as const;

// Bonus mover above Steel Dawn's mid roof: an optional coin route, never
// required, so its phase can never gate completion.
export const SKYLINE_MOVING_PLATFORMS = [
  { id: "bonus-lift", x: 10, y: 2.75, width: 1.6, height: 0.22, axis: "x" as const, amplitude: 0.8, period: 3.2 }
] as const;

export const SKYLINE_COLLECTIBLES = [
  { id: "coin-01", x: 1.5, y: 1.3, value: 50, radius: 0.6 },
  { id: "coin-02", x: 6.9, y: 1.7, value: 50, radius: 0.6 },
  { id: "coin-03", x: 11.6, y: 2.1, value: 75, radius: 0.6 },
  { id: "coin-04", x: 15.5, y: 2.5, value: 75, radius: 0.6 },
  { id: "coin-05", x: 20.4, y: 2.1, value: 75, radius: 0.6 },
  { id: "coin-06", x: 25, y: 2.5, value: 75, radius: 0.6 },
  { id: "coin-07", x: 33.6, y: 2.5, value: 100, radius: 0.6 },
  { id: "coin-08", x: 43.1, y: 3.3, value: 100, radius: 0.6 },
  { id: "coin-09", x: 47.6, y: 3.6, value: 150, radius: 0.6 },
  { id: "coin-10", x: 54.2, y: 2.9, value: 100, radius: 0.6 },
  { id: "coin-bonus", x: 10.8, y: 3.65, value: 150, radius: 0.6 }
] as const;

// Missed-jump hazards in gaps: they punish a fall without ever touching a
// platform rect.
export const SKYLINE_HAZARDS = [
  { id: "gap-spikes", x: 8.95, y: -0.6, width: 0.7, height: 0.3 },
  { id: "grove-thorns", x: 31.35, y: -0.3, width: 0.8, height: 0.3 },
  { id: "crown-vent", x: 47.1, y: 0.4, width: 1.1, height: 0.3 }
] as const;

/** Relay checkpoints, one per district gate after the first. */
export const SKYLINE_CHECKPOINTS = [
  { id: "grove", x: 18.4, y: 1.8, radius: 0.9 },
  { id: "crown", x: 37, y: 2.6, radius: 0.9 }
] as const;

export const SKYLINE_LOWER_BOUND = -3;

/** The district a world x lies in. */
export function districtAt(x: number): SkylineDistrict {
  let current = SKYLINE_DISTRICTS[0]!;
  for (const district of SKYLINE_DISTRICTS) if (x >= district.startX) current = district;
  return current;
}

/** Assemble the kit level from the authored data + a solved motion profile. */
export function buildSkylineLevel(motion: SkylineMotion) {
  return {
    id: "skyline-runner",
    start: SKYLINE_START,
    finish: SKYLINE_FINISH,
    platforms: SKYLINE_PLATFORMS,
    movingPlatforms: SKYLINE_MOVING_PLATFORMS,
    collectibles: SKYLINE_COLLECTIBLES,
    hazards: SKYLINE_HAZARDS,
    checkpoints: SKYLINE_CHECKPOINTS,
    lowerBound: SKYLINE_LOWER_BOUND,
    playerSize: SKYLINE_PLAYER_SIZE,
    lives: 3,
    gravity: motion.gravity,
    jumpVelocity: motion.jumpVelocity,
    moveSpeed: motion.moveSpeed,
    coyoteMs: motion.coyoteMs,
    jumpBufferMs: motion.jumpBufferMs,
    fallGravityMultiplier: motion.fallGravityMultiplier,
    dashSpeed: motion.moveSpeed * 1.8
  };
}
