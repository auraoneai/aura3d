// Props the portrait lens can pass through (flash safety, WCAG 2.3.1), presentation only.
//
// The portrait boom is 1.1 m longer than the desktop one, and Pip's sideways jumps swing it into the oak by the path and
// through the last toadstool: for a few frames bark or a red cap fills the picture, then it is gone. So in portrait frames
// a tree or toadstool is not drawn while the lens is inside it. Landscape frames draw everything, as before.
import type { StaticDecorPlacement } from "../art/proceduralModels.js";

export interface LensProp {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Reach of the trunk or cap from its middle, and its height, metres. */
  readonly radius: number;
  readonly height: number;
}

/** Room kept between the lens and a prop; once hidden, a prop comes back this much further out, so it cannot flicker. */
const ROOM = 1;
const RELEASE = 0.4;

/** The prop's trunk or cap as measured for DECOR_BODIES in world.ts, or null for a kind that is always drawn. */
export function lensPropFor(name: string, d: StaticDecorPlacement): LensProp | null {
  const s = d.s ?? 1, yaw = d.yaw ?? 0;
  if (d.kind === "tree") return { name, x: d.x + Math.sin(yaw) * 0.55 * s, y: d.y, z: d.z + Math.cos(yaw) * 0.55 * s, radius: 1.2 * s, height: 4.99 * s };
  if (d.kind === "mushroom") return { name, x: d.x, y: d.y, z: d.z, radius: 0.58 * s, height: 1.34 * s };
  return null;
}

/** Whether the prop is drawn in this frame. */
export function lensPropVisible(prop: LensProp, lens: readonly [number, number, number], aspect: number, visible: boolean): boolean {
  if (!(aspect < 1)) return true;
  const room = visible ? ROOM : ROOM + RELEASE, up = lens[1] - prop.y;
  return up < -room || up > prop.height + room || Math.hypot(lens[0] - prop.x, lens[2] - prop.z) > prop.radius + room;
}
