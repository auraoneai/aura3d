/**
 * Flash safety while the road rushes past (WCAG 2.3.1), presentation only. The camera keeps its place and the world scrolls,
 * so the road's own speed goes to the shared motion fade as the camera's travel. The ball stays sharp. The rest of this file
 * is the pacing of what the game itself lights up.
 */
import { MotionComfort, type ComfortHost, type ComfortUniforms } from "../../../examples/shared/motion-comfort";
import { CONFIG } from "./sim";

/** Shortest time between two collect bursts: orbs come up to three times a second, and each burst is a flash at the ball. */
export const COLLECT_BURST_SECONDS = 0.9;
/** Discharges a second at the trackside coils, both sides together. */
export const PYLON_BURST_HZ = 0.8;

/** What stays sharp round the ball, metres: broken orb pieces fly along with it, and the smear took them for passing scenery. */
export const SHARP = { width: 2.3, height: 1.5, depth: 3 } as const;

/** Size of an orb or gem that has passed the ball: it shrinks away before it fills the bottom of the frame. */
export function passedScale(z: number): number {
  const t = Math.min(1, Math.max(0, (z - 2) / 3.5));
  return Math.max(1e-3, 1 - t * t * (3 - 2 * t));
}

export class RoadComfort {
  private readonly fade: MotionComfort;
  private readonly travel: [number, number, number] = [0, 0, 0];
  private last = 0;

  constructor(host: ComfortHost) { this.fade = new MotionComfort(host); }

  get uniforms(): ComfortUniforms { return this.fade.uniforms; }

  /** Once per drawn frame, with the distance shown and the real frame time. */
  frame(distance: number, ball: { readonly x: number; readonly y: number; readonly z: number; readonly scale: number }, dt: number, aspect: number): void {
    if (dt > 1e-4) this.travel[2] = -Math.min(CONFIG.MAX_SPEED * 1.5, Math.max(0, (distance - this.last) / dt));
    this.last = distance;
    const grown = CONFIG.BALL_RADIUS * (ball.scale - 1);
    this.fade.update(dt, aspect, { x: ball.x, y: ball.y + 0.3, z: ball.z, halfWidth: SHARP.width + grown, halfHeight: SHARP.height + grown, halfDepth: SHARP.depth + grown }, this.travel);
  }

  dispose(): void { this.fade.dispose(); }
}
