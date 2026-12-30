/**
 * How the motion smear (examples/shared/motion-comfort.ts) is set for this game (flash safety, WCAG 2.3.1).
 *
 * The camera swings to another lane about twice a second. With the shared strength the smear went from nothing to full and back
 * with every swing, up to 10 changes a second at one spot, and the islands, clouds and pillars flickered between sharp and
 * soft. Here it never falls below about three quarters, so a swing hardly changes it. The length of the smear is the shared one.
 */
import { WALL_DIMS } from "./meshes";
import { LONG_SMEAR, NARROW_SMEAR, type ComfortStrength, type ComfortSubject } from "../../../examples/shared/motion-comfort";

export const SPRINT_SMEAR: ComfortStrength = {
  ...LONG_SMEAR,
  // below zero: a spot that does not move at all already has 0.74 of the strength
  from: -1,
  // the smear is now always on, so dark lines may stand out more: the outlines of the shapes have to stay readable
  limit: { ...LONG_SMEAR.limit, dark: 0.3 },
  // a portrait frame: always on and lenient with dark lines there too, with the short smear and the tight limit on bright things
  narrow: { ...NARROW_SMEAR, from: -1, full: LONG_SMEAR.full, limit: { knee: 0.012, bright: 0.03, dark: 0.3 }, gain: LONG_SMEAR.gain }
};

/** What stays sharp: the runner, or on the title screen, where nothing rushes past, the whole picture. */
export function sharpSubject(hero: { readonly x: number; readonly z: number; readonly scale: number }, title: boolean): ComfortSubject {
  const reach = title ? 1000 : 0.6 + 0.6 * hero.scale;
  return { x: hero.x, y: 0.6 * hero.scale, z: hero.z, halfWidth: reach, halfHeight: reach, halfDepth: reach };
}

/**
 * Metres from the runner to the wall in front of him between which its outlines stay sharp: opening from the first to the second
 * value, closing from the third to the fourth, when it is too late to change lanes.
 */
export const WALL_SHARP = [-11, -8, -4.5, -2.5] as const;
const ramp = (a: number, b: number, v: number): number => Math.max(0, Math.min(1, (v - a) / (b - a)));

/**
 * The outlines the player has to read: the three shapes of the next wall. The smear and its brightness limit washed them out. The
 * area is a thin slice at the depth of the wall, and ends before the pillars, so everything round it stays smeared.
 * In a portrait frame the slice is half as deep, and lower and wider: it also left the road at the foot of the wall sharp, a bright
 * strip that came and went with every wall (WCAG 2.3.1). The outlines are as sharp as before.
 */
export function wallSubject(rows: readonly { readonly z: number; readonly resolved: boolean }[], runnerZ: number, portrait = false): ComfortSubject | null {
  let z = -Infinity;
  for (const row of rows) if (!row.resolved && row.z - runnerZ < WALL_SHARP[3]) z = Math.max(z, row.z - runnerZ);
  const open = ramp(WALL_SHARP[0], WALL_SHARP[1], z) * (1 - ramp(WALL_SHARP[2], WALL_SHARP[3], z));
  if (open <= 0) return null;
  // Fully sharp up to 0.75 of the ellipse and 0.7 of the depth: all three shapes, corner to corner. Pushed back in depth, it fades evenly.
  const { halfWidth, halfHeight, halfDepth } = portrait ? { halfWidth: 7, halfHeight: 1.45, halfDepth: 0.8 } : { halfWidth: 4.6, halfHeight: 3, halfDepth: 1.6 };
  return { x: 0, y: WALL_DIMS.openingCenterY, z: runnerZ + z + WALL_DIMS.thickness / 2 - (1 - open) * halfDepth, halfWidth, halfHeight, halfDepth };
}
