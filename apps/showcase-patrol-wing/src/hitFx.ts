/**
 * Sparks and flashes of the cannon, kept safe to look at (WCAG 2.3.1). In a wave the cannon lands up to 8 hits a second, 2 to
 * 12 m in front of a camera that flies at 28 m/s. Whatever bright thing stays where the hit was is at the lens a moment
 * later and fills the view, once per hit. So sparks fly on with the plane, and the flash has a limit to its size on screen.
 */
type Point = readonly [number, number, number];

/** Deep orange. The particle kit draws its sparks unlit and without tone mapping, so a pale colour is a white ball. */
export const SPARK_COLOR = "#b5702f", DEBRIS_COLOR = "#a8482f";
/** The kit's small ball (5 to 12 cm). Its "spark" is up to 35 cm across: a third of the view's height when a hit is 2 m away. */
export const SPARK_KIND = "explosion-small";
/** Sparks per shot, per hit and per drone. */
export const SPARKS = { shot: 3, hit: 5, down: 12 } as const;
/** Largest hit flash, metres across per metre of distance: about 4% of the view's height. */
export const FLASH_SPREAD = 0.05;

/** Burst options that throw a burst on ahead at the plane's pace. The kit's drag takes about a quarter of the speed on the way. */
export function carried(forward: Point, speed: number): { normal: [number, number, number]; speed: number } {
  // The kit adds up to 1.2 of sideways scatter to twice this vector, so its length sets how narrow the cone is.
  return { normal: [forward[0] * 5, forward[1] * 5, forward[2] * 5], speed: Math.max(6, speed * 1.35) };
}

/** Sparks start at least this far from the camera, metres: a drone can go down 2 m in front of it. */
export const SPARK_CLEAR = 8;
/** Where a burst starts: at the hit, or further along the flight path when the hit is at the lens. */
export function clearOfLens(at: Point, eye: Point, forward: Point): [number, number, number] {
  const push = Math.max(0, SPARK_CLEAR - ((at[0] - eye[0]) * forward[0] + (at[1] - eye[1]) * forward[1] + (at[2] - eye[2]) * forward[2]));
  return [at[0] + forward[0] * push, at[1] + forward[1] * push, at[2] + forward[2] * push];
}

/** Diameter of the flash where a round hit: it swells over its life, and stays small when it is close to the camera. */
export function flashSize(lifeLeft: number, distance: number): number {
  return Math.min(0.25 + (1 - lifeLeft) * 0.55, distance * FLASH_SPREAD);
}
