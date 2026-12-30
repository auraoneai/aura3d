/**
 * Coins and brake bars close to the lens (WCAG 2.3.1). Every coin of a row crosses the same spot, on black road or between pale
 * roofs: up to nine flashes a second. So close to the lens both glow less, in their own colour and with hard edges; farther up the
 * road, where they show the way, they keep all their light. On a phone a row fills most of a viewing window, so there they lose more.
 */
import { APEX_CHASE_POSE } from "./cinematics";

export type LightShare = readonly [number, number, number];
/** Share of their light left close to the lens on an upright screen (linear red, green, blue): deep gold, and a red that stays red. */
export const NEAR_COIN: LightShare = [0.15, 0.173, 0.21];
export const NEAR_BRAKE_BAR: LightShare = [0.25, 0.35, 0.35];
/** The same on a wide screen: milder. */
export const WIDE_COIN: LightShare = [0.3, 0.345, 0.42];
export const WIDE_BRAKE_BAR: LightShare = [0.35, 0.45, 0.45];
/** Metres from the lens: the near share up to the first, all of the light from the second on. */
export const NEAR_DIM = [20, 50] as const;

export const isUpright = (width: number, height: number): boolean => width > 0 && height > width;

export function lightShare(near: LightShare, metres: number): LightShare {
  const t = Math.min(1, Math.max(0, (metres - NEAR_DIM[0]) / (NEAR_DIM[1] - NEAR_DIM[0]))), k = t * t * (3 - 2 * t);
  return [near[0] + (1 - near[0]) * k, near[1] + (1 - near[1]) * k, near[2] + (1 - near[2]) * k];
}

const [, EYE_Y, EYE_Z] = APEX_CHASE_POSE.position, DY = APEX_CHASE_POSE.target[1] - EYE_Y, DZ = APEX_CHASE_POSE.target[2] - EYE_Z, REACH = Math.hypot(DY, DZ);
/** Metres in front of the chase camera of a drawn point (camera space, as the instance pools hold it). */
export const metresAhead = (y: number, z: number): number => ((y - EYE_Y) * DY + (z - EYE_Z) * DZ) / REACH;

const STEPS = 48;
/** Instance colour by drawn position, from a small table so no strings are built while driving. */
export function nearTint(near: LightShare): (y: number, z: number) => string {
  const hex = (v: number): string => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0");
  const table = Array.from({ length: STEPS + 1 }, (_, i) => `#${lightShare(near, NEAR_DIM[0] + ((NEAR_DIM[1] - NEAR_DIM[0]) * i) / STEPS).map(hex).join("")}`);
  return (y, z) => table[Math.round(STEPS * Math.min(1, Math.max(0, (metresAhead(y, z) - NEAR_DIM[0]) / (NEAR_DIM[1] - NEAR_DIM[0]))))]!;
}
