/**
 * The sun of `world.biome(...)` and `world.timeOfDay(...)` as an ordinary scene light. The nodes used to hand the
 * renderer a raw light node instead of a collected light, which stopped every such scene from mounting.
 */
import { lights } from "../nodes/lights.js";
import type { AuraDirectionalShadowOptions } from "../../contracts/lighting.js";
import type { AuraSceneNode } from "../nodes/types.js";
import { biomeSunIsClockOwned } from "../sceneMath.lookLowering.js";
import { timeOfDayLastFrame } from "../../production-runtime/world/TimeOfDayRuntime.js";
import { applyBiomeOverrides, describeBiome, type AuraBiomeNode, type AuraBiomeRigDetail, type AuraTimeOfDayNode } from "./biomes.js";
import { rigAtHour } from "./timeOfDay.js";

/** Runtime id of the sun light a biome or time-of-day node contributes: `app.nodes.get(worldSunId(node.id))`. */
export const worldSunId = (nodeId: string): string => `${nodeId}-sun`;

/** sRGB hex of a black body relative to 6500 K daylight, brightest channel 1. */
export function sunColorHex(kelvin: number): string {
  const channel = (k: number): readonly [number, number, number] => {
    const t = Math.min(400, Math.max(10, k / 100));
    const clamp = (v: number) => Math.min(255, Math.max(0, v));
    return t <= 66
      ? [255, clamp(99.4708025861 * Math.log(t) - 161.1195681661), t <= 19 ? 0 : clamp(138.5177312231 * Math.log(t - 10) - 305.0447927307)]
      : [clamp(329.698727446 * (t - 60) ** -0.1332047592), clamp(288.1221695283 * (t - 60) ** -0.0755148492), 255];
  };
  const white = channel(6500), c = channel(kelvin).map((v, i) => v / white[i]!);
  const peak = Math.max(...c);
  return `#${c.map((v) => Math.round((v / peak) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** The light a rig's sun casts at `elevationDeg`: nothing below the horizon, fading in over the first two degrees. */
export function sunLightState(sun: NonNullable<AuraBiomeRigDetail["sunDetail"]>): { readonly intensity: number; readonly color: string } {
  return { intensity: sun.intensity * Math.min(1, Math.max(0, sun.elevationDeg / 2)), color: sunColorHex(sun.colorTemperatureK ?? 6500) };
}

function sunNode(nodeId: string, rig: AuraBiomeRigDetail): readonly AuraSceneNode[] {
  const sun = rig.sunDetail;
  if (!sun || sun.intensity <= 0) return [];
  return [lights.sun({
    name: worldSunId(nodeId),
    elevationDeg: sun.elevationDeg,
    azimuthDeg: sun.azimuthDeg,
    ...sunLightState(sun),
    shadow: sun.castShadow === false ? false : { cascades: rig.shadows.cascades, maxDistance: rig.shadows.maxDistance } as AuraDirectionalShadowOptions
  }).runtime({ id: worldSunId(nodeId) }).toJSON()];
}

const isTimeOfDay = (node: AuraSceneNode): boolean => (node as { readonly kind?: string }).kind === "time-of-day";

/**
 * §7.1.2: a `scope: "environment"` biome (`environments.outdoor/room/space/underwater`) lights through its environment
 * only, and next to a time of day the biome leaves the sun to it.
 */
export function lowerSunNode(raw: AuraSceneNode): readonly AuraSceneNode[] | undefined {
  if (isTimeOfDay(raw)) {
    const node = raw as unknown as AuraTimeOfDayNode;
    return sunNode(node.id, rigAtHour(node.options, timeOfDayLastFrame(node.id)?.hour ?? node.options.hour));
  }
  const node = raw as unknown as AuraBiomeNode;
  if ((node.scope ?? "all") !== "all" || biomeSunIsClockOwned(raw)) return [];
  return sunNode(node.id, applyBiomeOverrides(describeBiome(node.biome), node.overrides));
}
