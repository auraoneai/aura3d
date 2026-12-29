/**
 * Flash safety for the scrolling run (WCAG 2.3.1): the shared motion fade (examples/shared/motion-comfort.ts) told that the
 * world moves, not the camera. Paint, kerbs, lamp posts and paint cans that stream past beside and behind the kart lose
 * contrast by how fast they cross the screen; the road ahead and the kart itself stay sharp.
 */
import { MotionComfort, type ComfortHost, type ComfortStatus } from "../../../examples/shared/motion-comfort";

/** Faster than the game ever runs (24 m/s): anything above is a restart or a hitch, not scrolling. */
const MOST_SPEED = 40;

export class TurfComfort {
  private readonly pass: MotionComfort;
  private readonly travel: [number, number, number] = [0, 0, 0];
  private readonly kart = { x: 0, y: 0.75, z: 0, halfWidth: 1.15, halfHeight: 1.2, halfDepth: 1.3 };
  private roadZ = Number.NaN;

  constructor(host: ComfortHost) { this.pass = new MotionComfort(host); }

  get uniforms(): MotionComfort["uniforms"] { return this.pass.uniforms; }

  /** Once per drawn frame: `roadZ` is how far the road has scrolled towards the camera, `lane` where the kart is across it. */
  update(dt: number, aspect: number, roadZ: number, lane: number): void {
    // The road comes towards the camera (+z), which is the same as the camera moving along -z.
    if (dt > 1e-4) this.travel[2] = Number.isNaN(this.roadZ) ? 0 : -Math.min(MOST_SPEED, Math.max(0, (roadZ - this.roadZ) / dt));
    this.roadZ = roadZ;
    this.kart.x = lane;
    this.pass.update(dt, aspect, this.kart, this.travel);
  }

  status(): ComfortStatus { return this.pass.status(); }
  dispose(): void { this.pass.dispose(); }
}
