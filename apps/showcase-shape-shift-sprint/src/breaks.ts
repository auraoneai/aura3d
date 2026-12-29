/**
 * The wall cell the runner goes through, or crashes into, breaks into bevelled blocks that fly ahead, bounce and settle on
 * the road. Ballistic pieces in one draw (`RoadDebris`): they read the rules, never change them, and use their own seed.
 */
import { DEBRIS_LIMIT, RoadDebris, roadDebrisNode, type RoadDebrisOptions } from "../../../examples/shared/road-fx";
import { detectSplashTier, type SplashTier } from "../../../examples/shared/liquid-splash";
import { SHAPE_LINEAR, WALL_LINEAR } from "./look";
import { ROAD_DIMS, WALL_DIMS, WALL_HOLE_RADIUS } from "./meshes";

export const BREAKS_NODE = "wall-breaks";
type Rgb = readonly [number, number, number];
const dim = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];
/** The wall's own pale colour, near the road's brightness: pieces rushing past must not flicker against it. */
const WALL = dim(WALL_LINEAR, 0.72);

export const breaksNode = (tier: SplashTier = detectSplashTier(false)) => roadDebrisNode(BREAKS_NODE, tier, { roughness: 0.28, glow: 0.12 });

export class WallBreaks {
  readonly pieces: RoadDebris;

  constructor(private readonly tier: SplashTier, resolve: RoadDebrisOptions["resolve"], reducedMotion: () => boolean) {
    this.pieces = new RoadDebris({ tier, resolve, reducedMotion, halfRoad: ROAD_DIMS.width / 2, seed: 0x5353 });
  }

  /** Whether this tier throws anything; if not, a passed cell sinks into the road as before. */
  get on(): boolean { return DEBRIS_LIMIT[this.tier] > 0; }

  /** `z` is the row's view position. A passed cell has no blocks where its opening was. */
  cell(laneX: number, z: number, shapeIndex: number, speed: number, passed: boolean): number {
    return this.pieces.breakPanel({
      at: [laneX, WALL_DIMS.openingCenterY + 0.35, z - 0.3], width: WALL_DIMS.cellWidth, height: WALL_DIMS.cellHeight,
      count: 42 * (DEBRIS_LIMIT[this.tier] / DEBRIS_LIMIT.full), speed, size: [0.3, 0.56], color: WALL, accent: dim(SHAPE_LINEAR[shapeIndex] as Rgb, 0.8),
      ...(passed ? { hole: WALL_HOLE_RADIUS * 0.8 } : {})
    });
  }
}
