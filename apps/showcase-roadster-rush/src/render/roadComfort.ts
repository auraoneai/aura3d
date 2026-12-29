/**
 * Flash safety for the run (WCAG 2.3.1): ramps, truck sides, coins and brake bars rush past the lens several times a second at
 * full contrast. The shared motion smear (examples/shared/motion-comfort.ts) softens what crosses the screen fast; the hero
 * and everything far ahead stay sharp. This game keeps the camera still and scrolls the world, so the scroll is passed in.
 */
import { MotionComfort, SHORT_SMEAR, type ComfortHost, type ComfortStatus } from "../../../../examples/shared/motion-comfort";

/**
 * Share of the road's speed the smear uses. The pass takes everything for standing scenery, but the big bright things are
 * traffic, which drives the same way: at the road's full speed they would smear about twice as far as they move.
 */
export const TRAFFIC_SHARE = 0.65;
/** Above the fastest run (m/s); a longer step is a restart, not driving. */
const MOST_SPEED = 110, JUMP_METRES = 16;

export class RoadComfort {
  private readonly pass: MotionComfort;
  private readonly travel: [number, number, number] = [0, 0, 0];
  /** The car body, 1.9 by 1.3 by 4.6 m; the pass blends out over the outer quarter. */
  private readonly hero = { x: 0, y: 0, z: -1.15, halfWidth: 1.6, halfHeight: 1.25, halfDepth: 3.4 };
  private readonly last: [number, number, number] = [Number.NaN, 0, 0];

  constructor(host: ComfortHost) { this.pass = new MotionComfort(host, { strength: SHORT_SMEAR }); }

  get uniforms(): MotionComfort["uniforms"] { return this.pass.uniforms; }
  status(): ComfortStatus { return this.pass.status(); }

  /**
   * Once per drawn frame. `anchor`: the camera's place in the world without its shake, whose quick to and fro would switch the
   * smear on and off. `heroX`, `heroY`: the car's middle as drawn.
   */
  frame(dt: number, aspect: number, anchorX: number, anchorY: number, anchorZ: number, heroX: number, heroY: number): void {
    const { travel, last, hero } = this;
    if (dt > 1e-4) {
      const dx = anchorX - last[0], dy = anchorY - last[1], dz = anchorZ - last[2];
      const jumped = !(Math.hypot(dx, dy, dz) < JUMP_METRES);
      travel[0] = jumped ? 0 : dx / dt;
      travel[1] = jumped ? 0 : dy / dt;
      travel[2] = jumped ? 0 : Math.max(-MOST_SPEED, Math.min(0, dz / dt)) * TRAFFIC_SHARE;
      last[0] = anchorX; last[1] = anchorY; last[2] = anchorZ;
    }
    hero.x = heroX; hero.y = heroY;
    this.pass.update(dt, aspect, hero, travel);
  }

  dispose(): void { this.pass.dispose(); }
}
