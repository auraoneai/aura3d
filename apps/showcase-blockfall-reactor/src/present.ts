// Presentation-only glide for the active piece. The rules (kit + sim.ts) keep
// whole-cell positions at the 30 Hz tick; this module eases each drawn cell
// from where it was drawn to the cell the rules now report, so moves, rotations
// and gravity steps present on every display frame (60/120/144 Hz) instead of
// jumping once per sim tick. It never changes a rule position: the drawn cell
// always lands exactly on the logical cell when the glide finishes, and a new
// piece (spawn, hold, reset) snaps instead of sliding in from the old one.
// Under prefers-reduced-motion the route passes duration 0 (classic snap).

export type Point = readonly [number, number];

/** Glide time for one retarget: the autoplay bot's input cadence (4 ticks at 30 Hz), so steering reads continuous. */
export const PIECE_GLIDE_S = 4 / 30;

export interface PieceGlide {
  /** Drawn positions for this frame, given the logical cell positions and the piece serial. */
  update(targets: readonly Point[], serial: number, dt: number): Point[];
  /** True while any drawn cell is still between its start and its logical cell. */
  readonly moving: boolean;
}

export function createPieceGlide(duration = PIECE_GLIDE_S): PieceGlide {
  let serial = -1;
  let from: Point[] = [];
  let to: Point[] = [];
  let drawn: Point[] = [];
  let t = 1;
  const same = (a: readonly Point[], b: readonly Point[]) =>
    a.length === b.length && a.every((p, i) => p[0] === b[i]![0] && p[1] === b[i]![1]);
  return {
    update(targets, nextSerial, dt) {
      if (nextSerial !== serial || targets.length !== drawn.length || duration <= 0) {
        serial = nextSerial;
        from = targets.map((p) => [p[0], p[1]] as const);
        to = from;
        drawn = from;
        t = 1;
        return drawn.map((p) => [p[0], p[1]]);
      }
      if (!same(targets, to)) {
        from = drawn;
        to = targets.map((p) => [p[0], p[1]] as const);
        t = 0;
      }
      t = Math.min(1, t + Math.max(0, dt) / duration);
      // Linear: constant speed across the glide, so back-to-back steps read as one continuous slide.
      drawn = to.map((p, i) => [from[i]![0] + (p[0] - from[i]![0]) * t, from[i]![1] + (p[1] - from[i]![1]) * t] as const);
      return drawn.map((p) => [p[0], p[1]]);
    },
    get moving() {
      return t < 1;
    }
  };
}
