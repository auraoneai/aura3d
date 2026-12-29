/**
 * The wall cell the runner goes through, or crashes into, breaks into bevelled blocks that are thrown low to both sides,
 * bounce and settle along the road's edges. Ballistic pieces in one draw (`RoadDebris`): they read the rules, never change
 * them, and use their own seed.
 *
 * Flash safety (WCAG 2.3.1): the first version threw 42 dark blue and grey blocks up the middle of the pale road, and with
 * their shadows they alone kept the game flashing. Now there are few, they leave the middle at once, cast no shadow, and
 * every colour has the brightness of the road, so a block shows by its hue and not by light and dark. The hue is kept as strong
 * as that allows (`roadBright`) and the blocks are large enough to read at the camera's distance.
 *
 * They fly close together and well inside the kerbs: the sharp area of the motion smear stretches over them (sharpArea.ts), and a
 * wide throw pulled the candy pillars and the road's edge into it, which then swept past unsmeared.
 */
import type { DebrisHandle } from "../../showcase-port-shared/settlingDebris";
import { DEBRIS_LIMIT, RoadDebris, roadDebrisNode, type RoadDebrisOptions } from "../../../examples/shared/road-fx";
import { detectSplashTier, type SplashTier } from "../../../examples/shared/liquid-splash";
import { SHAPE_LINEAR } from "./look";
import { ROAD_DIMS, WALL_DIMS } from "./meshes";

export const BREAKS_NODE = "wall-breaks";
export const BLOCKS_PER_BREAK = 6;
/** Relative luminance of every block, chosen to read like the lit road. */
export const BLOCK_LUMINANCE = 0.68;
/** Edge length of a block, metres. */
export const BLOCK_SIZE: readonly [number, number] = [0.42, 0.56];
type Rgb = readonly [number, number, number];
const luminance = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/**
 * The colour at a luminance with as much of its hue as possible: scaled, and mixed with white only as far as needed to keep
 * every channel under `most` (HDR, before tone mapping) and red under `redShare` of the light, below the saturated-red
 * flash limit of 0.8. Mixing with white straight away made red, gold and blue all near cream.
 */
export function roadBright(c: Rgb, bright = BLOCK_LUMINANCE, most = 1.6, redShare = 0.64): Rgb {
  for (let k = 0; k <= 1.0001; k += 0.02) {
    const v: Rgb = [c[0] + (1 - c[0]) * k, c[1] + (1 - c[1]) * k, c[2] + (1 - c[2]) * k], s = bright / luminance(v), out: Rgb = [v[0] * s, v[1] * s, v[2] * s];
    if (Math.max(...out) <= most && out[0] / (out[0] + out[1] + out[2]) <= redShare) return out;
  }
  return [bright, bright, bright];
}
const COLORS = SHAPE_LINEAR.map((c) => roadBright(c as Rgb));

export const breaksNode = (tier: SplashTier = detectSplashTier(false)) =>
  ({ ...roadDebrisNode(BREAKS_NODE, tier, { roughness: 0.4, glow: 0.3 }).toJSON(), castShadow: false, receiveShadow: false });

export class WallBreaks {
  readonly pieces: RoadDebris;
  /** Matrices of the blocks as last drawn, for the sharp area of the motion smear (sharpArea.ts). */
  drawn: ArrayLike<number> | null = null;

  constructor(private readonly tier: SplashTier, resolve: RoadDebrisOptions["resolve"], reducedMotion: () => boolean) {
    const node: DebrisHandle = {
      setInstanceMatrices: (matrices, count, rgba) => { this.drawn = matrices; return resolve()?.setInstanceMatrices(matrices, count, rgba); },
      setVisible: (visible) => resolve()?.setVisible(visible)
    };
    this.pieces = new RoadDebris({ tier, resolve: () => (resolve() ? node : null), reducedMotion, halfRoad: ROAD_DIMS.width / 2, seed: 0x5353 });
  }

  /** `z` is the row's view position. Throws nothing on the low tier, or while blocks of the last break still fly. */
  cell(laneX: number, z: number, shapeIndex: number, speed: number): number {
    if (DEBRIS_LIMIT[this.tier] === 0 || this.pieces.debris.flying > 0) return 0;
    const count = Math.max(6, Math.round(BLOCKS_PER_BREAK * Math.sqrt(DEBRIS_LIMIT[this.tier] / DEBRIS_LIMIT.full)));
    let thrown = 0;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1, row = Math.floor(i / 2) / Math.max(1, Math.ceil(count / 2) - 1);
      const x = laneX + side * WALL_DIMS.cellWidth * 0.42, y = 0.25 + 0.85 * row;
      // At the road's edge after 0.45 s, ahead of the runner where the camera looks, and slow enough across to stay on it.
      const edge = ROAD_DIMS.width / 2 - 1.2 - 0.7 * ((i * 0.618) % 1), up = 1.4 + 1.8 * ((i * 0.382) % 1);
      const vx = (side * edge - x) / 0.45, vz = -(speed + 4 + 5 * ((i * 0.754) % 1)), v = Math.hypot(vx, up, vz);
      thrown += this.pieces.burst({
        at: [x, y, z - 0.3], count: 1, direction: [vx, up, vz], spread: 0.008, speed: [v * 0.98, v * 1.02],
        size: BLOCK_SIZE, shape: [1, 0.72, 0.82], color: COLORS[(shapeIndex + (i % 3 === 0 ? 1 : 0)) % COLORS.length]!, seconds: 2.5
      });
    }
    return thrown;
  }
}
