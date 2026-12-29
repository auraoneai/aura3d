/**
 * Flash safety for the scrolling road (WCAG 2.3.1): the shared motion smear (../shared/motion-comfort.ts) told that the world
 * moves, not the camera. The road, the rails and the old trail smear by how fast they cross the screen. Two things stay
 * sharp: the ball with the first metres of its trail, and the paint it throws, which flies at the ball's own speed and so
 * stands still on screen.
 */
import { MotionComfort, type ComfortHost } from "../shared/motion-comfort";

/** Faster than the ball ever rolls (29 m/s): anything above is a restart or a hitch, not scrolling. */
const MOST_SPEED = 45;
/** View z behind the ball (at 0; the camera is at 9) up to which its trail and the paint on it stay sharp. */
export const TRAIL_SHARP_Z = 1.8;
/** The pass blends out over the outer part of a subject, so a box is widened by this to stay sharp to its edge. */
const RIM = 1.35;
/**
 * How far to either side of the ball the thrown paint stays sharp. The gates of the neighbouring lanes rush past at road speed:
 * inside a wider area they stayed sharp and flashed (rush-film.test.ts).
 */
export const PAINT_LANE_HALF = 2.4;

/**
 * Shortest time (s) between two throws of paint, and their strength (1: a plain hit). Rows come 0.5 to 0.85 s apart, and one
 * throw has to last until about the next, or a still shows none. rush-film.test.ts holds the flash limit.
 */
export const PAINT_REST_SECONDS = 0.6, PAINT_STRENGTH = 1.6;
/** The throw at most the shared paint's `small` tier: the full tier's 20 sharp drops a hit flashed, ten do not. */
export const paintTier = (tier: "full" | "small" | "minimal"): "small" | "minimal" => (tier === "minimal" ? "minimal" : "small");
/** Paint lower than this (m) has landed: what lies on the trail is kept sharp by the ball's own area, the rest streams by. */
const LANDED_Y = 0.12;

export interface PaintBox { x: number; y: number; z: number; halfWidth: number; halfHeight: number; halfDepth: number }
export const paintBox = (): PaintBox => ({ x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 1 });

/**
 * The box round the paint in the air or just landed, from the blobs' instance matrices (../shared/road-fx.ts) and the crown at
 * `crown` (view space) if one is up. False when there is none.
 */
export function thrownPaint(matrices: Float32Array, count: number, crown: ArrayLike<number> | null, out: PaintBox): boolean {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const add = (x: number, y: number, z: number, wide: number, high: number): void => {
    x0 = Math.min(x0, x - wide); x1 = Math.max(x1, x + wide);
    y0 = Math.min(y0, y - high); y1 = Math.max(y1, y + high);
    z0 = Math.min(z0, z - wide); z1 = Math.max(z1, z + wide);
  };
  for (let i = 0; i < count; i++) {
    const o = i * 16, high = matrices[o + 5]! / 2, y = matrices[o + 13]!, z = matrices[o + 14]!;
    if (high < 0.01 || y < LANDED_Y || z > TRAIL_SHARP_Z) continue;
    add(matrices[o + 12]!, y, z, Math.hypot(matrices[o]!, matrices[o + 2]!) / 2, high);
  }
  if (crown) add(crown[0]!, crown[1]! + 0.5, crown[2]!, 1, 0.5);
  if (x1 < x0) return false;
  out.x = (x0 + x1) / 2; out.y = (y0 + y1) / 2; out.z = (z0 + z1) / 2;
  // Seen from above, depth adds to the height on screen.
  out.halfWidth = Math.min(3.4, ((x1 - x0) / 2) * RIM);
  out.halfHeight = Math.min(2, ((y1 - y0) / 2 + (z1 - z0) * 0.13) * RIM);
  out.halfDepth = Math.min(3.5, ((z1 - z0) / 2 + (y1 - y0) * 0.13) * RIM + 0.4);
  return true;
}

export class PaintComfort {
  private readonly pass: MotionComfort;
  private readonly travel: [number, number, number] = [0, 0, 0];
  private readonly ball = paintBox();
  private readonly paint = paintBox();
  private readonly subjects = [this.ball, this.paint] as const;
  private roadZ = Number.NaN;

  constructor(host: ComfortHost) { this.pass = new MotionComfort(host, { subjects: 2 }); }

  get uniforms(): MotionComfort["uniforms"] { return this.pass.uniforms; }

  /** Once per drawn frame: `roadZ` is how far the road has scrolled towards the camera, `thrown` the box round the paint in the air. */
  update(dt: number, aspect: number, roadZ: number, player: { readonly x: number; readonly y: number; readonly z: number; readonly scale: number }, thrown: Readonly<PaintBox> | null): void {
    // The road comes towards the camera (+z), which is the same as the camera moving along -z.
    if (dt > 1e-4) this.travel[2] = Number.isNaN(this.roadZ) ? 0 : -Math.min(MOST_SPEED, Math.max(0, (roadZ - this.roadZ) / dt));
    this.roadZ = roadZ;
    const { ball } = this, r = 0.55 * player.scale;
    // From the top of the ball down to the trail behind it, as wide as the trail.
    ball.x = player.x; ball.y = player.y * 0.6; ball.z = player.z + 0.75;
    ball.halfWidth = r + 0.92; ball.halfHeight = r + 0.85; ball.halfDepth = r + 1.05;
    this.follow(dt, thrown);
    this.pass.update(dt, aspect, this.subjects, this.travel);
  }

  /** New paint is sharp at once; as drops land the area moves and closes without a jump. */
  private follow(dt: number, thrown: Readonly<PaintBox> | null): void {
    const { paint } = this, ease = 1 - Math.exp(-Math.max(0, dt) / 0.08);
    if (!thrown) {
      paint.halfWidth *= 1 - ease;
      paint.halfHeight *= 1 - ease;
      return;
    }
    // Kept to the ball's own lane.
    const lo = Math.max(thrown.x - thrown.halfWidth, this.ball.x - PAINT_LANE_HALF), hi = Math.min(thrown.x + thrown.halfWidth, this.ball.x + PAINT_LANE_HALF);
    const x = (lo + hi) / 2, halfWidth = Math.max(0, (hi - lo) / 2), fresh = paint.halfWidth < 0.1;
    paint.x += (x - paint.x) * (fresh ? 1 : ease);
    paint.halfWidth += (halfWidth - paint.halfWidth) * (fresh ? 1 : ease);
    for (const key of ["y", "z", "halfHeight", "halfDepth"] as const) paint[key] += (thrown[key] - paint[key]) * (fresh ? 1 : ease);
  }

  dispose(): void { this.pass.dispose(); }
}