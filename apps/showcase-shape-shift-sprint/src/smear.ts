/**
 * How the motion smear (examples/shared/motion-comfort.ts) is set for this game (flash safety, WCAG 2.3.1).
 *
 * The camera swings to another lane about twice a second. With the shared strength the smear went from nothing to full and back
 * with every swing, up to 10 changes a second at one spot, and the islands, clouds and pillars flickered between sharp and
 * soft. Here it never falls below about three quarters, so a swing hardly changes it. The length of the smear is the shared one.
 */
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
