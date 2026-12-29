/**
 * Keeps things away from the lens. The chase camera swings through the camp banners, whose dark pole then fills the view for
 * a few frames, and arrows drawn larger than life fly past it as bright bars. Presentation only.
 */
type Point = { readonly x: number; readonly y: number; readonly z: number };

/** A banner is hidden while the eye is nearer than `hide` metres to its pole, and drawn again beyond `show`. */
export const BANNER_CLEAR = { hide: 2.6, show: 3.4 } as const;
/** An arrow has its full size from `full` metres on and is gone at `gone`. */
export const ARROW_CLEAR = { gone: 1.2, full: 7 } as const;

export function bannerShown(shown: boolean, eyeX: number, eyeZ: number, x: number, z: number): boolean {
  return Math.hypot(eyeX - x, eyeZ - z) > (shown ? BANNER_CLEAR.hide : BANNER_CLEAR.show);
}

export function arrowSize(eye: Point, at: Point): number {
  const away = Math.hypot(eye.x - at.x, eye.y - at.y, eye.z - at.z);
  return Math.max(0.001, Math.min(1, (away - ARROW_CLEAR.gone) / (ARROW_CLEAR.full - ARROW_CLEAR.gone)));
}
