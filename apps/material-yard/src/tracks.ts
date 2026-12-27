// Track links and the dozer's rigid parts in world space. Pure math, shared by the scene, the colliders and the tests.
import { DOZER, type DozerState } from "./drive";
import type { Point } from "./layout";

export const TRACK = { links: 26, radius: 0.125, straight: 0.62, width: 0.21, thickness: 0.032 } as const;
const PERIMETER = 2 * TRACK.straight + 2 * Math.PI * TRACK.radius;
export const LINK_PITCH = PERIMETER / TRACK.links;

/** Point on the belt's centre line, `s` metres along it. The top run moves forward, the bottom run stays on the ground. */
export function beltPoint(s: number): { readonly y: number; readonly z: number; readonly angle: number } {
  const { straight, radius } = TRACK, arc = Math.PI * radius;
  let at = ((s % PERIMETER) + PERIMETER) % PERIMETER;
  if (at < straight) return { y: radius * 2, z: at - straight / 2, angle: 0 };
  at -= straight;
  if (at < arc) return { y: radius + radius * Math.cos(at / radius), z: straight / 2 + radius * Math.sin(at / radius), angle: at / radius };
  at -= arc;
  if (at < straight) return { y: 0, z: straight / 2 - at, angle: Math.PI };
  const angle = Math.PI + (at - straight) / radius;
  return { y: radius + radius * Math.cos(angle), z: -straight / 2 + radius * Math.sin(angle), angle };
}

/** Column-major matrices of both belts' links, left belt first. */
export function writeLinkMatrices(state: DozerState, out: Float32Array): void {
  const c = Math.cos(state.heading), s = Math.sin(state.heading);
  for (let side = 0; side < 2; side++) {
    const x = (side === 0 ? 1 : -1) * DOZER.gauge / 2, run = side === 0 ? state.leftTrack : state.rightTrack;
    for (let i = 0; i < TRACK.links; i++) {
      const { y, z, angle } = beltPoint(i * LINK_PITCH + run);
      const ca = Math.cos(angle), sa = Math.sin(angle), o = (side * TRACK.links + i) * 16;
      out.set([c, 0, -s, 0, s * sa, ca, c * sa, 0, s * ca, -sa, c * ca, 0,
        state.x + c * x + s * z, state.height + TRACK.thickness / 2 + y, state.z - s * x + c * z, 1], o);
    }
  }
}

export const BLADE = { width: 0.86, height: 0.32, forward: DOZER.bladeForward, lowered: -0.1, resting: 0.03, raised: 0.2 } as const;

/** Height of the blade's cutting edge. Lowered, it cuts below the yard surface in a bed and rides on it elsewhere. */
export function bladeEdge(state: Pick<DozerState, "blade" | "cut">): number {
  const low = BLADE.resting + (BLADE.lowered - BLADE.resting) * state.cut;
  return low + (BLADE.raised - low) * state.blade;
}

export interface PartPose { readonly id: "collider-blade" | "collider-left" | "collider-right"; readonly position: Point }

/** World centres of the three boxes the material collides with. They share the dozer's heading. */
export function colliderPoses(state: DozerState, bladeDepth: number): readonly PartPose[] {
  const c = Math.cos(state.heading), s = Math.sin(state.heading);
  const place = (x: number, y: number, z: number): Point => [state.x + c * x + s * z, y, state.z - s * x + c * z];
  const middle = state.height + TRACK.radius + TRACK.thickness / 2;
  return [
    // A thicker collider grows backwards, so its cutting face stays on the drawn blade.
    { id: "collider-blade", position: place(0, bladeEdge(state) + BLADE.height / 2, BLADE.forward - bladeDepth / 2 + 0.06) },
    { id: "collider-left", position: place(DOZER.gauge / 2, middle, 0) },
    { id: "collider-right", position: place(-DOZER.gauge / 2, middle, 0) }
  ];
}
