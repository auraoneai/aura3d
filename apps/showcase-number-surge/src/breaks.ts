/**
 * The gate you run through and the boss wall you smash break into bevelled blocks that are thrown low to both sides, bounce
 * and settle along the road's edges. Ballistic pieces in one draw (`RoadDebris`): they read the rules, never change them,
 * and use their own seed.
 *
 * Flash safety (WCAG 2.3.1): the first version threw 24 bright cyan blocks up the middle of the dark road at every gate, and
 * they were nearly all of the game's flashing. Now there are few, they leave the middle at once, cast no shadow, and every
 * colour has about the brightness of the deck, so a block shows by its hue and not by light and dark.
 */
import { DEBRIS_LIMIT, RoadDebris, roadDebrisNode, type RoadDebrisOptions } from "../../../examples/shared/road-fx";
import { detectSplashTier, type SplashTier } from "../../../examples/shared/liquid-splash";
import { LINEAR } from "./look";
import { DIMS } from "./meshes";
import { CONFIG, type NumberSurgeSim } from "./sim";

export const BREAKS_NODE = "gate-breaks";
export const BLOCKS_PER_GATE = 14;
export const BLOCKS_PER_WALL = 28;
/** Relative luminance of every block, chosen to read like the lit deck. */
export const BLOCK_LUMINANCE = 0.12;
type Rgb = readonly [number, number, number];
const deckBright = (c: Rgb): Rgb => { const k = BLOCK_LUMINANCE / (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]); return [Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k)]; };
export const BLOCK_COLORS = { good: deckBright(LINEAR.gateGood), bad: deckBright(LINEAR.gateBad), double: deckBright([1, 0.62, 0.1]), wall: deckBright(LINEAR.wall) } as const;

export const breaksNode = (tier: SplashTier = detectSplashTier(false)) =>
  ({ ...roadDebrisNode(BREAKS_NODE, tier, { roughness: 0.45, glow: 0.3 }).toJSON(), castShadow: false, receiveShadow: false });

export class SurgeBreaks {
  readonly pieces: RoadDebris;
  private readonly resolved: boolean[] = [];
  private walls = -1;

  constructor(private readonly tier: SplashTier, resolve: RoadDebrisOptions["resolve"], reducedMotion: () => boolean) {
    this.pieces = new RoadDebris({ tier, resolve, reducedMotion, halfRoad: DIMS.ROAD_WIDTH / 2, seed: 0x4e53 });
  }

  update(o: NumberSurgeSim["o"], dt: number, travelled: number): void {
    const { debris } = this.pieces;
    for (let i = 0; i < o.rows.length; i++) {
      const row = o.rows[i]!, now = row.active && row.resolved, broke = now && this.resolved[i] === false && row.z > -4;
      this.resolved[i] = now;
      // No new burst while blocks of the last one still fly.
      if (!broke || debris.flying > 0) continue;
      const a = o.gates[i * 2], b = o.gates[i * 2 + 1];
      if (!a || !b) continue;
      const gate = Math.abs(o.laneOffset - a.x) <= Math.abs(o.laneOffset - b.x) ? a : b;
      if (Math.abs(o.laneOffset - gate.x) > CONFIG.HIT_WINDOW) continue;
      const color = gate.kind === "sub" || gate.kind === "div2" ? BLOCK_COLORS.bad : gate.kind === "mul2" ? BLOCK_COLORS.double : BLOCK_COLORS.good;
      this.throwAside(gate.x, DIMS.GATE_PANEL_W, BLOCKS_PER_GATE, o.speed, [0.26, 0.44], color, color);
    }
    const walls = o.events.smash + o.events.wallBlock;
    if (this.walls >= 0 && walls > this.walls) this.throwAside(0, DIMS.WALL_W, BLOCKS_PER_WALL, o.speed, [0.4, 0.7], BLOCK_COLORS.wall, BLOCK_COLORS.double);
    this.walls = walls;
    this.pieces.step(dt, travelled);
  }

  private throwAside(x: number, width: number, full: number, speed: number, size: readonly [number, number], color: Rgb, accent: Rgb): void {
    const share = DEBRIS_LIMIT[this.tier] / DEBRIS_LIMIT.full;
    if (share === 0) return;
    const count = Math.max(6, Math.round(full * Math.sqrt(share)));
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1, from = x + side * width * (0.25 + 0.2 * ((i * 0.382) % 1));
      // At the road's edge after 0.45 s, ahead of the ball where the camera looks, and slow enough across to stay on it.
      const edge = DIMS.ROAD_WIDTH / 2 - 0.7 - 0.9 * ((i * 0.618) % 1), up = 1.4 + 1.8 * ((i * 0.382) % 1);
      const vx = (side * edge - from) / 0.45, vz = -(speed + 5 + 15 * ((i * 0.754) % 1)), v = Math.hypot(vx, up, vz);
      this.pieces.burst({
        at: [from, 0.25 + ((i * 0.555) % 1), -0.5], count: 1, direction: [vx, up, vz], spread: 0.008, speed: [v * 0.98, v * 1.02],
        size, shape: [1, 0.72, 0.82], color: i % 3 === 0 ? accent : color, seconds: 2.5
      });
    }
  }
}
