/**
 * Aurora Lander autopilot: the `?autoplay=1` pilot. Feeds the same Controls
 * the keyboard does (thrust + rotate); pure so the campaign test flies it.
 */
import type { Controls, LanderState } from "./lander";
import type { LanderSite } from "./sites";

export const FOOT_DROP = 0.9;
const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));

export function computeAutopilotControls(site: LanderSite, lander: LanderState, groundHeight: number): Controls {
  const pad = site.pads[0]!;
  const altitude = Math.max(0, lander.y - groundHeight - FOOT_DROP);
  const dx = pad.x - lander.x;
  const desiredVx = clamp(dx * 0.24, -4.2, 4.2);
  const vxError = desiredVx - lander.vx;
  const rotate = clamp(vxError * 0.32, -1, 1);
  const targetVy = altitude > 32 ? -7.2 : altitude > 14 ? -4.1 : altitude > 5 ? -2.1 : -1.05;
  const thrust = clamp(0.405 + (targetVy - lander.vy) * 0.16 + Math.abs(rotate) * 0.035, 0, 1);
  return { thrust, rotate };
}
