// 60 Hz lander sim drawn between its last two steps (M1): position, yaw and
// tilt blend by the loop's leftover fraction; a new attempt or site (a jump
// over 4 m) shows the new step. Pure so the motion gate test drives the same
// blend as the route.
import { createSnapshotInterpolator, mixNumber, type SnapshotInterpolator } from "@aura3d/engine/game";
import type { LanderState } from "./gameplay/lander";

export interface ShownLander { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number; readonly tiltDeg: number }

export function shownLander(lander: LanderState): ShownLander {
  return { x: lander.x, y: lander.y, z: lander.z, yaw: lander.yaw, tiltDeg: lander.tiltDeg };
}

/** `lander` returns the latest stepped lander (the route reassigns `state.lander` every step). */
export function createLanderPresenter(lander: () => LanderState): SnapshotInterpolator<ShownLander> {
  return createSnapshotInterpolator<ShownLander>({
    snapshot: () => shownLander(lander()),
    blend: (a, b, t) => ({
      x: mixNumber(a.x, b.x, t), y: mixNumber(a.y, b.y, t), z: mixNumber(a.z, b.z, t),
      yaw: mixNumber(a.yaw, b.yaw, t), tiltDeg: mixNumber(a.tiltDeg, b.tiltDeg, t)
    }),
    snap: { distance: 4, position: (p) => [p.x, p.y, p.z] }
  });
}
