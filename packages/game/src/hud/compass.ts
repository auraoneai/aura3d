/** A position on the ground plane (world X and Z) for the compass helpers. */
export interface CompassPoint {
  readonly x: number;
  readonly z: number;
}

/**
 * Signed bearing (radians) from `from` to `to` relative to the heading `yaw`; 0 means dead ahead (-z at yaw 0).
 * Positive bearings are to the left of the heading and negative to the right; the result is not wrapped.
 * @example
 * ```ts
 * import { compassBearing } from "@aura3d/engine/game";
 *
 * const player = { x: 0, z: 0 };
 * const ahead = compassBearing(player, { x: 0, z: -5 }, 0); // 0: straight ahead at yaw 0
 * const right = compassBearing(player, { x: 10, z: 0 }, 0); // -Math.PI / 2: to the right
 * console.log(ahead, right);
 * ```
 */
export function compassBearing(from: CompassPoint, to: CompassPoint, yaw: number): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z)) - yaw;
}

/**
 * CSS rotation (degrees) for a needle drawn pointing up so it points at the target.
 * @example
 * ```ts
 * import { compassBearing, compassRotationDeg } from "@aura3d/engine/game";
 *
 * const bearing = compassBearing({ x: 0, z: 0 }, { x: 10, z: 0 }, 0);
 * const degrees = compassRotationDeg(bearing); // 90: the needle turns clockwise to point right
 * console.log(`rotate(${degrees}deg)`);
 * ```
 */
export function compassRotationDeg(bearing: number): number {
  return (-bearing * 180) / Math.PI;
}

/** Anything with a writable `style.transform`, such as the arrow element of a compass. An `HTMLElement` fits. */
export interface CompassNeedle {
  readonly style: Record<string, string> | { transform: string };
}

/**
 * Rotate `needle` toward `to` and return the bearing it used.
 * It overwrites the needle's `style.transform`, so keep other transforms on a wrapper element.
 * @example
 * ```ts
 * import { updateCompass } from "@aura3d/engine/game";
 *
 * const needle = document.querySelector<HTMLElement>("#compass-needle")!;
 * const player = { x: 0, z: 0, yaw: 0 };
 * const objective = { x: 40, z: -25 };
 * function frame(): void {
 *   updateCompass(needle, player, objective, player.yaw);
 * }
 * frame();
 * ```
 */
export function updateCompass(needle: CompassNeedle, from: CompassPoint, to: CompassPoint, yaw: number): number {
  const bearing = compassBearing(from, to, yaw);
  (needle.style as { transform: string }).transform = `rotate(${compassRotationDeg(bearing)}deg)`;
  return bearing;
}
