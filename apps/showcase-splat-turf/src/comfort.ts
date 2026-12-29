/**
 * Flash safety for the scrolling run (WCAG 2.3.1): the shared motion smear (examples/shared/motion-comfort.ts) told that the
 * world moves, not the camera. The road, the kerbs and the old trail smear by how fast they cross the screen. Two things stay
 * sharp: the kart with the first metres of its trail, and the paint it throws, which flies at the kart's own speed and so
 * stands still on screen. Lamp posts, pennants and can islands fold away before the smear reaches them (scenery.ts).
 */
import { MotionComfort, narrowShare, type ComfortHost, type ComfortStatus } from "../../../examples/shared/motion-comfort";

/** Faster than the game ever runs (24 m/s): anything above is a restart or a hitch, not scrolling. */
const MOST_SPEED = 40;
/** Landed paint stays sharp up to this view z, about where the kart's bumper is; further on it streams past the camera. */
const PAINT_SHARP_Z = 1.6;
/** The pass blends out over the outer quarter of a subject, so a box is widened by this to stay sharp to its edge. */
const RIM = 1.35;

/** What stays sharp round the kart, metres: from the front of the roller (z -0.5) over the bumper (1.75) to the first trail. */
const KART_SHARP = { z: 1.7, halfWidth: 1.35, halfHeight: 2.1, halfDepth: 3 };
/**
 * The same in a portrait frame, where the kart is over twice as large a share of the width: landed blobs and the trail that slid
 * through the sharp area behind the bumper flashed there (portrait-film.test.ts). So on a phone it ends just behind the kart.
 */
const KART_SHARP_NARROW = { z: 0.8, halfWidth: 1.25, halfHeight: 1.35, halfDepth: 2.2 };

export interface PaintBox { x: number; y: number; z: number; halfWidth: number; halfHeight: number; halfDepth: number }

/**
 * The box round the paint that is in the air or has just landed, from the blobs' instance matrices (examples/shared/road-fx.ts)
 * and the crown at `crown` (view space) if one is up. False when there is none.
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
    if (high < 0.01 || y < -1 || z > PAINT_SHARP_Z) continue;
    add(matrices[o + 12]!, y, z, Math.hypot(matrices[o]!, matrices[o + 2]!) / 2, high);
  }
  if (crown) add(crown[0]!, crown[1]! + 0.5, crown[2]!, 1, 0.5);
  if (x1 < x0) return false;
  out.x = (x0 + x1) / 2; out.y = (y0 + y1) / 2; out.z = (z0 + z1) / 2;
  // Seen from above, depth adds to the height on screen.
  out.halfWidth = Math.min(2.6, ((x1 - x0) / 2) * RIM);
  out.halfHeight = Math.min(1.8, ((y1 - y0) / 2 + (z1 - z0) * 0.12) * RIM);
  out.halfDepth = Math.min(3, ((z1 - z0) / 2 + (y1 - y0) * 0.12) * RIM + 0.4);
  return true;
}

export class TurfComfort {
  private readonly pass: MotionComfort;
  private readonly travel: [number, number, number] = [0, 0, 0];
  /** From the front of the roller (z -0.5) over the bumper (1.75) to the first metre of trail behind it. */
  private readonly kart = { x: 0, y: 0.45, ...KART_SHARP };
  private readonly paint: PaintBox = { x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 1 };
  private readonly subjects = [this.kart, this.paint] as const;
  private roadZ = Number.NaN;

  constructor(host: ComfortHost) { this.pass = new MotionComfort(host, { subjects: 2 }); }

  get uniforms(): MotionComfort["uniforms"] { return this.pass.uniforms; }

  /**
   * Once per drawn frame: `roadZ` is how far the road has scrolled towards the camera, `lane` where the kart is across it,
   * `thrown` the box round the paint in the air (`thrownPaint`).
   */
  update(dt: number, aspect: number, roadZ: number, lane: number, thrown: Readonly<PaintBox> | null = null): void {
    // The road comes towards the camera (+z), which is the same as the camera moving along -z.
    if (dt > 1e-4) this.travel[2] = Number.isNaN(this.roadZ) ? 0 : -Math.min(MOST_SPEED, Math.max(0, (roadZ - this.roadZ) / dt));
    this.roadZ = roadZ;
    this.kart.x = lane;
    const narrow = narrowShare([aspect, 1]);
    for (const key of ["z", "halfWidth", "halfHeight", "halfDepth"] as const) this.kart[key] = KART_SHARP[key] + (KART_SHARP_NARROW[key] - KART_SHARP[key]) * narrow;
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
    const fresh = paint.halfWidth < 0.1;
    for (const key of ["x", "y", "z", "halfWidth", "halfHeight", "halfDepth"] as const) paint[key] += (thrown[key] - paint[key]) * (fresh ? 1 : ease);
  }

  status(): ComfortStatus { return this.pass.status(); }
  dispose(): void { this.pass.dispose(); }
}
