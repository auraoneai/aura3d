/**
 * An orb the ball runs into breaks into bevelled shell blocks in its pole's colour that fly ahead, bounce and settle on the
 * slate. Ballistic pieces in one draw (`RoadDebris`): they read the rules, never change them, and use their own seed.
 */
import { DEBRIS_LIMIT, RoadDebris, roadDebrisNode, type RoadDebrisOptions } from "../../../examples/shared/road-fx";
import { detectSplashTier, type SplashTier } from "../../../examples/shared/liquid-splash";
import { LINEAR } from "./look";
import { DECK_WIDTH } from "./meshes";
import type { PolarityOrbsSim } from "./sim";

export const BREAKS_NODE = "orb-breaks";
type Rgb = readonly [number, number, number];
const dim = ([r, g, b]: Rgb, k: number): Rgb => [r * k, g * k, b * k];
/** Darker than the lit orbs, and few: orbs break up to three times a second, and the pieces then pass the camera. */
const RED = dim(LINEAR.red, 0.38), BLUE = dim(LINEAR.blue, 0.32), CORE: Rgb = [0.09, 0.095, 0.13];

export const breaksNode = (tier: SplashTier = detectSplashTier(false)) => roadDebrisNode(BREAKS_NODE, tier, { roughness: 0.4, glow: 0.12 });

/** An orb that vanishes in this stretch was hit; one that was missed goes on past the ball first. */
const HIT_FROM = -4.5, HIT_TO = 0.6;

export class OrbBreaks {
  readonly pieces: RoadDebris;
  private readonly seen: { active: boolean; row: number; x: number; z: number }[] = [];
  private readonly polarity: number[] = [];

  constructor(private readonly tier: SplashTier, resolve: RoadDebrisOptions["resolve"], reducedMotion: () => boolean) {
    this.pieces = new RoadDebris({ tier, resolve, reducedMotion, halfRoad: DECK_WIDTH / 2, seed: 0x504f });
  }

  update(sim: Pick<PolarityOrbsSim, "orbs" | "o">, dt: number, travelled: number): void {
    const share = DEBRIS_LIMIT[this.tier] / DEBRIS_LIMIT.full;
    for (let i = 0; i < sim.orbs.length; i++) {
      const orb = sim.orbs[i]!, was = this.seen[i] ??= { active: false, row: -1, x: 0, z: 0 };
      const gone = was.active && (!orb.active || orb.row !== was.row);
      if (gone && share > 0 && was.z > HIT_FROM && was.z < HIT_TO) this.pieces.breakPanel({
        at: [was.x, 0.95, -0.7], width: 1.3, height: 1.3, count: 12 * share, speed: sim.o.speed, size: [0.24, 0.46],
        color: this.polarity[i] === 1 ? RED : BLUE, accent: CORE
      });
      was.active = orb.active; was.row = orb.row; was.x = orb.x; was.z = orb.z;
      if (orb.active) this.polarity[i] = orb.polarity;
    }
    this.pieces.step(dt, travelled);
  }

  /** A restart deals the orbs out again: that is not a hit. */
  reset(): void {
    for (const was of this.seen) was.active = false;
    this.pieces.clear();
  }
}
