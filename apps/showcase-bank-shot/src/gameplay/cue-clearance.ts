/**
 * Cue elevation (butt raised) so the drawn stick clears the rail and the table frame.
 *
 * The stick is drawn from its tip at the ball's centre height back along the aim line. A level cue behind a ball near
 * a cushion runs straight through the rail and under the table, which a real player never does: they raise the butt.
 * `cueElevationFor` walks the shaft from the tip to the butt and returns the smallest elevation (radians above
 * horizontal, never below `CUE_BASE_ELEVATION`) at which every sampled point stays above the table surface it is over:
 * the cushion and rail top inside the rail's outer edge, nothing beyond it. Pure, so unit tests pin it.
 */

/** Resting elevation of a cue on an open table (radians). Matches the turned cue's built-in 4 degree butt rise. */
export const CUE_BASE_ELEVATION = 0.07;
/** Steepest elevation the cue is ever drawn at (a near-vertical masse stance), radians. */
export const CUE_MAX_ELEVATION = 1.05;

export interface CueClearanceTable {
  /** Half extents of the playing cloth (cushion nose lines). */
  readonly playHalfX: number;
  readonly playHalfZ: number;
  /** Half extents of the rail's outer edge; outside this nothing blocks the cue. */
  readonly railOuterX: number;
  readonly railOuterZ: number;
  /** Height of the cushion and rail top above the cloth (cloth at y = 0). */
  readonly railTop: number;
  /** Radius of the shaft where it passes over the rail (metres). */
  readonly shaftRadius: number;
}

export interface CueClearanceInput {
  /** Tip position on the cloth plane. */
  readonly tipX: number;
  readonly tipZ: number;
  /** Tip height above the cloth (ball centre height). */
  readonly tipY: number;
  /** Unit direction of the stroke (from butt toward tip). */
  readonly dirX: number;
  readonly dirZ: number;
  /** Stick length from tip to butt. */
  readonly length: number;
}

/** Clearance margin kept between the shaft's underside and the rail (metres). */
const CLEAR_MARGIN = 0.006;
const SAMPLES = 48;

/** Smallest butt elevation (radians) that keeps the whole stick above the rail; `CUE_BASE_ELEVATION` on an open table. */
export function cueElevationFor(input: CueClearanceInput, table: CueClearanceTable): number {
  let needed = CUE_BASE_ELEVATION;
  const top = table.railTop + table.shaftRadius + CLEAR_MARGIN;
  for (let i = 1; i <= SAMPLES; i += 1) {
    const s = (i / SAMPLES) * input.length;
    // Point on the stick's footprint, s metres back from the tip.
    const x = input.tipX - input.dirX * s;
    const z = input.tipZ - input.dirZ * s;
    const outsideCloth = Math.abs(x) > table.playHalfX || Math.abs(z) > table.playHalfZ;
    const overRail = outsideCloth && Math.abs(x) <= table.railOuterX && Math.abs(z) <= table.railOuterZ;
    if (!overRail) continue;
    // Height the stick must reach at this point: rise = s * tan(elevation) >= top - tipY.
    const rise = top - input.tipY;
    if (rise <= 0) continue;
    const elevation = Math.atan2(rise, s);
    if (elevation > needed) needed = elevation;
  }
  return Math.min(CUE_MAX_ELEVATION, needed);
}
