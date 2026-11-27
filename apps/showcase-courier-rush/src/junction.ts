// Courier Rush junction read for the §6.1 signature frame ("van in the rain
// at a busy junction, parcel visible in the bed"): pure, from sim state.
import { BUSY_JUNCTION_RADIUS, junctionAt } from "./zones";

/** Traffic cars within BUSY_JUNCTION_RADIUS of the junction for it to count as busy. */
export const BUSY_JUNCTION_MIN_TRAFFIC = 2;

export function junctionSignature(
  van: { readonly x: number; readonly z: number },
  traffic: readonly { readonly x: number; readonly z: number; readonly courtesyStopped: boolean }[]
): { readonly id: string | null; readonly trafficNear: number; readonly busy: boolean } {
  const junction = junctionAt(van.x, van.z);
  if (!junction) return { id: null, trafficNear: 0, busy: false };
  const trafficNear = traffic.filter((car) => Math.hypot(car.x - junction.x, car.z - junction.z) <= BUSY_JUNCTION_RADIUS).length;
  return { id: junction.id, trafficNear, busy: trafficNear >= BUSY_JUNCTION_MIN_TRAFFIC };
}
