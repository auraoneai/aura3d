// 60 Hz flight drawn between its last two steps (M1): position and the
// forward/up axes blend by the accumulator's leftover fraction (heroPose
// renormalises the axes); a reset to the pad (a jump over 6 m) shows the new
// step. Pure so the motion gate test drives the same blend as the route.
import { createSnapshotInterpolator, mixNumber, type SnapshotInterpolator } from "@aura3d/engine/game";
import type { Vec3 } from "./gameplay/flight";

export interface ShownFlight { readonly position: Vec3; readonly forward: Vec3; readonly up: Vec3 }
interface FlightLike { readonly position: Vec3; readonly forward: Vec3; readonly up: Vec3 }

const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [mixNumber(a[0], b[0], t), mixNumber(a[1], b[1], t), mixNumber(a[2], b[2], t)];

export function shownFlight(flight: FlightLike): ShownFlight {
  return { position: [...flight.position] as Vec3, forward: [...flight.forward] as Vec3, up: [...flight.up] as Vec3 };
}

/** `flight` returns the sortie's current flight model (the sortie replaces it on reset). */
export function createFlightPresenter(flight: () => FlightLike): SnapshotInterpolator<ShownFlight> {
  return createSnapshotInterpolator<ShownFlight>({
    snapshot: () => shownFlight(flight()),
    blend: (a, b, t) => ({ position: mix3(a.position, b.position, t), forward: mix3(a.forward, b.forward, t), up: mix3(a.up, b.up, t) }),
    snap: { distance: 6, position: (s) => s.position }
  });
}
