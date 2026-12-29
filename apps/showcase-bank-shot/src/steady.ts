/** Keeps the hall from flickering: small filters over signals that switch or buzz faster than is comfortable to watch. */

/** Seconds the canopy must stay clear of the view before it is drawn again. */
export const LAMP_RETURN_SECONDS = 0.6;
/** Time constant (s) of the neon tube's brightness; the raw buzz drops to half for a few frames at a time. */
export const NEON_EASE_SECONDS = 0.45;

/** True while the lamp canopy may be drawn: it hides at once and returns only after a calm spell, so it never blinks. */
export function createLampGate(): (occluding: boolean, dt: number) => boolean {
  let clear = LAMP_RETURN_SECONDS;
  return (occluding, dt) => {
    clear = occluding ? 0 : Math.min(LAMP_RETURN_SECONDS, clear + Math.max(0, dt));
    return clear >= LAMP_RETURN_SECONDS;
  };
}

/** Eases a brightness signal so fast drops become a slow breathing. */
export function createEasedLevel(seconds = NEON_EASE_SECONDS): (target: number, dt: number) => number {
  let level = Number.NaN;
  return (target, dt) => {
    level = Number.isNaN(level) ? target : level + (target - level) * (1 - Math.exp(-Math.max(0, dt) / seconds));
    return level;
  };
}
