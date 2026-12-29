/**
 * The gate you run through and the boss wall you smash break into bevelled blocks: the panel splits where it stood, and the
 * pieces open out to both sides, tumble beside the ball and drop to the road or past its edge. Ballistic pieces in one draw (`RoadDebris`): they read the rules, never change them,
 * and use their own seed.
 *
 * Flash safety (WCAG 2.3.1): the first version threw 24 bright cyan blocks up the middle of the dark road at every gate, and
 * they were nearly all of the game's flashing. Now they keep nearly the ball's own speed, so they stay in view and hardly
 * cross the picture, leave the middle to the next numbers, cast no shadow, and glow in a full hue well below white.
 */
import { DEBRIS_LIMIT, RoadDebris, roadDebrisNode, type RoadDebrisOptions } from "../../../examples/shared/road-fx";
import { detectSplashTier, type SplashTier } from "../../../examples/shared/liquid-splash";
import { LINEAR } from "./look";
import { DIMS } from "./meshes";
import { CONFIG, type NumberSurgeSim } from "./sim";

export const BREAKS_NODE = "gate-breaks";
/** Columns and rows a panel splits into. */
export const GATE_GRID = [5, 4] as const, WALL_GRID = [9, 4] as const;
export const BLOCKS_PER_GATE = GATE_GRID[0] * GATE_GRID[1];
export const BLOCKS_PER_WALL = WALL_GRID[0] * WALL_GRID[1];
/** Relative luminance of every block: about the lit deck's left lane, in a full hue, so a break shows by its colour. */
export const BLOCK_LUMINANCE = 0.13;
/**
 * Seconds a block lasts before it shrinks into the road. At top speed a row comes every 0.62 s, so blocks of three gates lay in
 * the lane at once, and with the gate's glass and number plate over them they flashed (WCAG 2.3.1). Now at most two breaks overlap.
 */
export const BLOCK_SECONDS = 0.8;
/** Seconds between two breaks; the rows come 0.62 s apart at top speed. */
const REARM = 0.5;
type Rgb = readonly [number, number, number];
const evenly = (c: Rgb): Rgb => { const k = BLOCK_LUMINANCE / (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]); return [Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k)]; };
export const BLOCK_COLORS = { good: evenly(LINEAR.gateGood), bad: evenly(LINEAR.gateBad), double: evenly([1, 0.62, 0.1]), wall: evenly(LINEAR.wall) } as const;

export const breaksNode = (tier: SplashTier = detectSplashTier(false)) =>
  ({ ...roadDebrisNode(BREAKS_NODE, tier, { roughness: 0.45, glow: 0.3 }).toJSON(), castShadow: false, receiveShadow: false });

export class SurgeBreaks {
  readonly pieces: RoadDebris;
  private readonly resolved: boolean[] = [];
  private readonly chosen: number[] = [];
  private walls = -1;
  private rest = 0;
  /** Seconds since the last break was thrown. */
  sinceBreak = Infinity;

  constructor(private readonly tier: SplashTier, resolve: RoadDebrisOptions["resolve"], reducedMotion: () => boolean) {
    this.pieces = new RoadDebris({ tier, resolve, reducedMotion, halfRoad: DIMS.ROAD_WIDTH / 2, seed: 0x4e53 });
  }

  /** Index in `o.gates` of the gate the ball went through in a resolved row, or -1. */
  chosenGate(row: number): number { return this.chosen[row] ?? -1; }

  update(o: NumberSurgeSim["o"], dt: number, travelled: number): void {
    this.rest = Math.max(0, this.rest - dt);
    this.sinceBreak += dt;
    for (let i = 0; i < o.rows.length; i++) {
      const row = o.rows[i]!, now = row.active && row.resolved, broke = now && this.resolved[i] === false && row.z > -4;
      this.resolved[i] = now;
      if (!now) this.chosen[i] = -1;
      if (!broke) continue;
      const a = o.gates[i * 2], b = o.gates[i * 2 + 1];
      if (!a || !b) continue;
      const gate = Math.abs(o.laneOffset - a.x) <= Math.abs(o.laneOffset - b.x) ? a : b;
      if (Math.abs(o.laneOffset - gate.x) > CONFIG.HIT_WINDOW) continue;
      this.chosen[i] = gate === a ? i * 2 : i * 2 + 1;
      if (this.rest > 0) continue;
      this.rest = REARM;
      const color = gate.kind === "sub" || gate.kind === "div2" ? BLOCK_COLORS.bad : gate.kind === "mul2" ? BLOCK_COLORS.double : BLOCK_COLORS.good;
      this.split(gate.x, DIMS.GATE_PANEL_W, DIMS.GATE_PANEL_H, GATE_GRID, o.speed, [0.36, 0.52], color, color);
    }
    const walls = o.events.smash + o.events.wallBlock;
    if (this.walls >= 0 && walls > this.walls) this.split(0, DIMS.WALL_W, DIMS.WALL_H, WALL_GRID, o.speed, [0.55, 0.85], BLOCK_COLORS.wall, BLOCK_COLORS.double);
    this.walls = walls;
    this.pieces.step(dt, travelled);
  }

  private split(x: number, width: number, height: number, grid: readonly [number, number], speed: number, size: readonly [number, number], color: Rgb, accent: Rgb): void {
    const share = DEBRIS_LIMIT[this.tier] / DEBRIS_LIMIT.full;
    if (share === 0) return;
    this.sinceBreak = 0;
    const columns = Math.max(3, Math.round(grid[0] * Math.sqrt(share))), rows = Math.max(2, Math.round(grid[1] * Math.sqrt(share)));
    for (let i = 0; i < columns * rows; i++) {
      const u = ((i % columns) + 0.5) / columns - 0.5, v = (Math.floor(i / columns) + 0.5) / rows, a = (i * 0.618) % 1, c = (i * 0.382) % 1;
      const from = x + u * width, side = from === 0 ? (i % 2 === 0 ? 1 : -1) : Math.sign(from);
      // To the road's edge on its own side in 0.45 s and down there: over the dark ground past the edge a block flashed.
      const edge = DIMS.ROAD_WIDTH / 2 - 0.55 - 1.1 * a, vx = (side * edge - from) / 0.45, up = 1 + 1.9 * c, vz = -(speed + 0.5 + 5 * c), pace = Math.hypot(vx, up, vz);
      this.pieces.burst({
        at: [from, 0.15 + v * (height - 0.3), -0.3], count: 1, direction: [vx, up, vz], spread: 0.01, speed: [pace * 0.99, pace * 1.01],
        size, shape: [1, 0.78, 0.6], color: i % 3 === 0 ? accent : color, seconds: BLOCK_SECONDS
      });
    }
  }
}
