/**
 * Flash safety in the hard turns (WCAG 2.3.1): the shared motion smear (examples/shared/motion-comfort.ts), fed for this game.
 * After a drone wave the plane comes about at 160 to 190 degrees a second, and dark pines, cliffs and sea stacks cross the
 * bright sky and sea several times a second in every part of the view. The smear draws them out along the turn. The plane and
 * the nearest drone stay sharp, and so does level flight.
 */
import { LONG_SMEAR, MotionComfort, SHORT_SMEAR, type ComfortHost, type ComfortStrength, type ComfortSubject } from "../../../examples/shared/motion-comfort";

/** The long smear, because the turns are that fast, with the tight brightness limit of the short one. */
export const TURN_SMEAR: ComfortStrength = {
  ...LONG_SMEAR, from: 0.2, full: 0.45, smear: { ...LONG_SMEAR.smear, spacing: 8, taps: 12 }, limit: SHORT_SMEAR.limit, gain: SHORT_SMEAR.gain
};

type Point = readonly [number, number, number];
type Subject = { -readonly [K in keyof ComfortSubject]: ComfortSubject[K] };
const subject = (): Subject => ({ x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 0 });

function put(out: Subject, at: Point, halfWidth: number, halfHeight: number, halfDepth: number): void {
  out.x = at[0]; out.y = at[1]; out.z = at[2];
  out.halfWidth = halfWidth; out.halfHeight = halfHeight; out.halfDepth = halfDepth;
}

export class TurnComfort {
  private readonly smear: MotionComfort;
  private readonly sharp = [subject(), subject()] as const;

  constructor(host: ComfortHost) { this.smear = new MotionComfort(host, { subjects: 2, strength: TURN_SMEAR }); }

  get uniforms(): MotionComfort["uniforms"] { return this.smear.uniforms; }

  /** Every drawn frame, paused ones too, or a pause in a turn would hold the smeared picture. */
  update(dt: number, aspect: number, plane: Point, drones: readonly { readonly position: Point }[]): void {
    const [hero, target] = this.sharp;
    put(hero, plane, 1.5, 1.1, 2);
    let nearest = Infinity;
    target.halfWidth = target.halfHeight = target.halfDepth = 0;
    for (const { position } of drones) {
      const away = Math.hypot(position[0] - plane[0], position[1] - plane[1], position[2] - plane[2]);
      if (away >= nearest) continue;
      nearest = away;
      put(target, position, 1.4, 0.9, 1.4);
    }
    this.smear.update(dt, aspect, this.sharp);
  }

  dispose(): void { this.smear.dispose(); }
}
