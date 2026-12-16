import { sunDirection } from "./nodes/skyDayNightPure.js";
import type { AuraVec3 } from "./nodes/types.js";

export function solarPosition(target: AuraVec3, elevationDeg: number, azimuthDeg: number): AuraVec3 {
  const direction = sunDirection({ elevationDeg, azimuthDeg });
  return [target[0] + direction[0], target[1] + direction[1], target[2] + direction[2]];
}
