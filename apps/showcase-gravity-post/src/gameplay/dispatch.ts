/**
 * Gravity Post launch math shared by drag input, Space, autoplay and tests:
 * a screen drag vector maps to a launch direction and speed.
 */
import type { Vec2 } from "./wells";

export const MAX_LAUNCH_SPEED = 2.85;
export const MIN_LAUNCH_POWER = 0.18;
export const AIM_DRAG_PIXEL_RANGE = 190;

/** Verified canonical integer drag vectors for the 4 contracts (GP-CON-1..4). */
export const CANONICAL_DRAGS: readonly { readonly dx: number; readonly dy: number }[] = [
  { dx: -4, dy: -79 },
  { dx: -4, dy: 60 },
  { dx: -4, dy: -40 },
  { dx: 38, dy: -24 }
];

export function launchFromDrag(dx: number, dy: number): { readonly dir: Vec2; readonly power: number; readonly speed: number } | null {
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return null;
  const power = Math.min(1, Math.max(0.05, dist / AIM_DRAG_PIXEL_RANGE));
  return { dir: [dx / dist, dy / dist], power, speed: MIN_LAUNCH_POWER + power * (MAX_LAUNCH_SPEED - MIN_LAUNCH_POWER) };
}
