// Fixed 60 Hz round drawn between its last two steps (M1). Pure so the
// motion gate test drives the same blend as the route.
import { createSnapshotInterpolator, mixNumber, type SnapshotInterpolator } from "@aura3d/engine/game";
import type { Round } from "./round";

export interface Shown {
  floor: number;
  tx: number;
  tz: number;
  guards: { x: number; z: number; yaw: number }[];
}
const lerpAngle = (a: number, b: number, t: number): number => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};
export function createGalleryPresenter(round: Round): SnapshotInterpolator<Shown> {
  return createSnapshotInterpolator<Shown>({
    snapshot: () => ({ floor: round.floorIndex, tx: round.thief.x, tz: round.thief.z, guards: round.guards.map((g) => ({ x: g.x, z: g.z, yaw: g.yaw })) }),
    blend: (a, b, t) => (a.floor !== b.floor ? b : {
      floor: b.floor,
      tx: mixNumber(a.tx, b.tx, t),
      tz: mixNumber(a.tz, b.tz, t),
      guards: b.guards.map((g, i) => {
        const p = a.guards[i] ?? g;
        return { x: mixNumber(p.x, g.x, t), z: mixNumber(p.z, g.z, t), yaw: lerpAngle(p.yaw, g.yaw, t) };
      })
    }),
    snap: { distance: 1.5, position: (s) => ({ x: s.tx, y: 0, z: s.tz }) }
  });
}
