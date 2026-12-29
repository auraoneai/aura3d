/**
 * The gate you run through and the boss wall you smash break into bevelled blocks that fly ahead, bounce and settle on the
 * road. Ballistic pieces in one draw (`RoadDebris`): they read the rules, never change them, and use their own seed.
 */
import { DEBRIS_LIMIT, RoadDebris, roadDebrisNode, type RoadDebrisOptions } from "../../../examples/shared/road-fx";
import { detectSplashTier, type SplashTier } from "../../../examples/shared/liquid-splash";
import { LINEAR } from "./look";
import { DIMS } from "./meshes";
import { CONFIG, type NumberSurgeSim } from "./sim";

export const BREAKS_NODE = "gate-breaks";
type Rgb = readonly [number, number, number];
const dim = ([r, g, b]: Rgb, k: number): Rgb => [r * k, g * k, b * k];
/** Darker than the lit gates: a trail of bright pieces every gate would flicker. */
const GOOD = dim(LINEAR.gateGood, 0.55), BAD = dim(LINEAR.gateBad, 0.6), DOUBLE: Rgb = [0.62, 0.36, 0.05];
const WALL: Rgb = dim(LINEAR.wall, 1.5), WALL_CORE: Rgb = [0.5, 0.28, 0.05];

export const breaksNode = (tier: SplashTier = detectSplashTier(false)) => roadDebrisNode(BREAKS_NODE, tier, { roughness: 0.24, glow: 0.3 });

export class SurgeBreaks {
  readonly pieces: RoadDebris;
  private readonly resolved: boolean[] = [];
  private walls = -1;

  constructor(private readonly tier: SplashTier, resolve: RoadDebrisOptions["resolve"], reducedMotion: () => boolean) {
    this.pieces = new RoadDebris({ tier, resolve, reducedMotion, halfRoad: DIMS.ROAD_WIDTH / 2, seed: 0x4e53 });
  }

  update(o: NumberSurgeSim["o"], dt: number, travelled: number): void {
    const share = DEBRIS_LIMIT[this.tier] / DEBRIS_LIMIT.full;
    for (let i = 0; i < o.rows.length; i++) {
      const row = o.rows[i]!, now = row.active && row.resolved, broke = now && this.resolved[i] === false && row.z > -4;
      this.resolved[i] = now;
      if (!broke || share === 0) continue;
      const a = o.gates[i * 2], b = o.gates[i * 2 + 1];
      if (!a || !b) continue;
      const gate = Math.abs(o.laneOffset - a.x) <= Math.abs(o.laneOffset - b.x) ? a : b;
      if (Math.abs(o.laneOffset - gate.x) > CONFIG.HIT_WINDOW) continue;
      this.pieces.breakPanel({
        at: [gate.x, DIMS.GATE_PANEL_H / 2, -0.4], width: DIMS.GATE_PANEL_W, height: DIMS.GATE_PANEL_H, count: 24 * share, speed: o.speed, size: [0.26, 0.52],
        color: gate.kind === "sub" || gate.kind === "div2" ? BAD : gate.kind === "mul2" ? DOUBLE : GOOD
      });
    }
    const walls = o.events.smash + o.events.wallBlock;
    if (this.walls >= 0 && walls > this.walls) this.pieces.breakPanel({
      at: [0, DIMS.WALL_H / 2, -0.6], width: DIMS.WALL_W, height: DIMS.WALL_H, count: 72 * share, speed: o.speed, size: [0.45, 0.85], color: WALL, accent: WALL_CORE
    });
    this.walls = walls;
    this.pieces.step(dt, travelled);
  }
}
