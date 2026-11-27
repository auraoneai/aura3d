// Fixed 60 Hz dive drawn between its last two steps (M1). Pure so the motion
// gate test drives the same blend as the route.
import { createSnapshotInterpolator, mixNumber, type SnapshotInterpolator } from "@aura3d/engine/game";
import { wrapAngle, type Dive } from "./dive";

export interface Shown { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; crates: { x: number; y: number; z: number }[] }
export function createDivePresenter(dive: Dive): SnapshotInterpolator<Shown> {
  return createSnapshotInterpolator<Shown>({
    snapshot: () => ({ ...dive.sub.position, yaw: dive.sub.yaw, pitch: dive.sub.pitch, roll: dive.sub.roll, crates: dive.crates.map((c) => ({ x: c.x, y: c.y, z: c.z })) }),
    blend: (a, b, t) => ({
      x: mixNumber(a.x, b.x, t), y: mixNumber(a.y, b.y, t), z: mixNumber(a.z, b.z, t),
      yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * t, pitch: mixNumber(a.pitch, b.pitch, t), roll: mixNumber(a.roll, b.roll, t),
      crates: b.crates.map((c, i) => {
        const p = a.crates[i] ?? c;
        return Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) > 3 ? c : { x: mixNumber(p.x, c.x, t), y: mixNumber(p.y, c.y, t), z: mixNumber(p.z, c.z, t) };
      })
    }),
    snap: { distance: 4, position: (s) => ({ x: s.x, y: s.y, z: s.z }) }
  });
}
