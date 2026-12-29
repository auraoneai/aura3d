/**
 * What the motion smear (examples/shared/motion-comfort.ts) leaves sharp: the runner and, while they fly, the blocks of a
 * broken wall. The smear takes everything for scenery that stands on the road and rushes past, so it wiped the blocks, which
 * travel along with the runner, into soft blobs. The one sharp area stretches over them and shrinks back as they fall behind,
 * so the pass itself is unchanged. With no block about it is exactly the runner's own area.
 */
import type { ComfortPose, ComfortSubject } from "../../../examples/shared/motion-comfort";

/**
 * Where a block lets go of the area: as it drops back to the runner (view z, m, + is behind him) and as it falls off the side of
 * the road (m from the middle). Held longer, the area grew over most of the picture, and the road in it has to stay smeared.
 */
export const LET_GO = [-1.5, 0.3] as const;
export const LET_GO_ASIDE = [3.7, 4.6] as const;
/** The pass is fully sharp up to 0.75 of the outline and 0.7 of the depth range; a little less, as the camera is a frame old. */
const FULL = 0.72, FULL_DEPTH = 0.67;
const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export class SharpArea {
  private readonly out = { x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 0 };
  /** Outline points on the image plane, x and y in turn. */
  private points = new Float64Array(0);

  /** `blocks`: instance matrices in view space, hidden ones scaled to almost nothing. */
  update(pose: ComfortPose, runner: ComfortSubject, blocks: ArrayLike<number> | null): ComfortSubject {
    if (!blocks) return runner;
    const [ex, ey, ez] = pose.position as [number, number, number];
    let fx = pose.target[0]! - ex, fy = pose.target[1]! - ey, fz = pose.target[2]! - ez;
    const length = Math.hypot(fx, fy, fz) || 1; fx /= length; fy /= length; fz /= length;
    // the level axes the pass uses
    const flat = Math.hypot(fx, fz) || 1e-6, rx = -fz / flat, rz = fx / flat, ux = -fy * rz, uy = flat, uz = fy * rx;
    if (this.points.length < 16 + blocks.length / 2) this.points = new Float64Array(16 + blocks.length / 2);
    const p = this.points, at = (runner.x - ex) * fx + (runner.y - ey) * fy + (runner.z - ez) * fz;
    const cx = ((runner.x - ex) * rx + (runner.z - ez) * rz) / at, cy = ((runner.x - ex) * ux + (runner.y - ey) * uy + (runner.z - ez) * uz) / at;
    let n = 0, near = at - runner.halfDepth * FULL_DEPTH, far = at + runner.halfDepth * FULL_DEPTH, found = false;
    for (let k = 0; k < 8; k++) { p[n++] = cx + (Math.cos((k * Math.PI) / 4) * runner.halfWidth * FULL) / at; p[n++] = cy + (Math.sin((k * Math.PI) / 4) * runner.halfHeight * FULL) / at; }
    for (let o = 0; o + 15 < blocks.length; o += 16) {
      const reach = (Math.hypot(blocks[o]!, blocks[o + 2]!) + Math.hypot(blocks[o + 4]!, blocks[o + 5]!, blocks[o + 6]!)) * 0.62, hold = (1 - smooth(LET_GO[0], LET_GO[1], blocks[o + 14]!)) * (1 - smooth(LET_GO_ASIDE[0], LET_GO_ASIDE[1], Math.abs(blocks[o + 12]!)));
      if (reach < 0.02 || hold <= 0) continue;
      const dx = blocks[o + 12]! - ex, dy = blocks[o + 13]! - ey, dz = blocks[o + 14]! - ez, depth = dx * fx + dy * fy + dz * fz;
      if (depth < 1) continue;
      found = true;
      const x = (dx * rx + dz * rz) / depth, y = (dx * ux + dy * uy + dz * uz) / depth, r = reach / depth;
      for (let k = 0; k < 4; k++) { p[n++] = cx + (x + (k & 1 ? r : -r) - cx) * hold; p[n++] = cy + (y + (k & 2 ? r : -r) - cy) * hold; }
      near = Math.min(near, at + (depth - reach - at) * hold); far = Math.max(far, at + (depth + reach - at) * hold);
    }
    if (!found) return runner;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i += 2) { x0 = Math.min(x0, p[i]!); x1 = Math.max(x1, p[i]!); y0 = Math.min(y0, p[i + 1]!); y1 = Math.max(y1, p[i + 1]!); }
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, w = (x1 - x0) / 2, h = (y1 - y0) / 2, middle = (near + far) / 2;
    let round = 0;
    for (let i = 0; i < n; i += 2) round = Math.max(round, Math.hypot((p[i]! - mx) / w, (p[i + 1]! - my) / h));
    const { out } = this;
    out.x = ex + (fx + rx * mx + ux * my) * middle; out.y = ey + (fy + uy * my) * middle; out.z = ez + (fz + rz * mx + uz * my) * middle;
    out.halfWidth = (w * round * middle) / FULL; out.halfHeight = (h * round * middle) / FULL; out.halfDepth = (far - near) / 2 / FULL_DEPTH;
    return out;
  }
}
