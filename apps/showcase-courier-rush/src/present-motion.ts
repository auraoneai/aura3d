// Fixed 60 Hz sim under the render frame, drawn between the last two steps
// (M1). A reset or teleport (over 4 m) snaps. Pure so the motion gate test
// drives the same chassis and blend as the route.
import { createVehicleChassis, vehicleChassisSpecFromBounds, type VehiclePose } from "@aura3d/engine";
import { createSnapshotInterpolator, mixNumber, type SnapshotInterpolator } from "@aura3d/engine/game";
import { VAN_FITTED_SIZE } from "./scene";
import type { ShiftSim } from "./shift-sim";
import { streetSurfaceY } from "./zones";

export const chassisSpec = vehicleChassisSpecFromBounds(VAN_FITTED_SIZE);

export function createVanChassis() {
  return createVehicleChassis(chassisSpec, {
    sample: (x, z) => ({ height: streetSurfaceY(x, z), normal: [0, 1, 0], grip: 1, hit: true })
  });
}

export interface Shown {
  readonly x: number; readonly y: number; readonly z: number;
  readonly pitch: number; readonly yaw: number; readonly roll: number;
  readonly traffic: readonly { readonly x: number; readonly z: number; readonly heading: number }[];
}

export function shownOf(pose: VehiclePose, sim: ShiftSim): Shown {
  return {
    x: pose.groundedPosition[0], y: pose.groundedPosition[1], z: pose.groundedPosition[2],
    pitch: pose.rotation[0], yaw: sim.van.heading, roll: pose.rotation[2],
    traffic: sim.traffic.map((car) => ({ x: car.x, z: car.z, heading: car.heading }))
  };
}

const mixAngle = (a: number, b: number, t: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/** `pose` returns the latest chassis pose (the route keeps it in `lastPose`). */
export function createVanPresenter(pose: () => VehiclePose, sim: ShiftSim): SnapshotInterpolator<Shown> {
  return createSnapshotInterpolator<Shown>({
    snapshot: () => shownOf(pose(), sim),
    blend: (a, b, t) => ({
      x: mixNumber(a.x, b.x, t), y: mixNumber(a.y, b.y, t), z: mixNumber(a.z, b.z, t),
      pitch: mixNumber(a.pitch, b.pitch, t), yaw: mixAngle(a.yaw, b.yaw, t), roll: mixNumber(a.roll, b.roll, t),
      traffic: b.traffic.map((car, i) => {
        const from = a.traffic[i];
        if (!from || Math.hypot(car.x - from.x, car.z - from.z) > 4) return car;
        return { x: mixNumber(from.x, car.x, t), z: mixNumber(from.z, car.z, t), heading: mixAngle(from.heading, car.heading, t) };
      })
    }),
    snap: { distance: 4, position: (p) => [p.x, p.y, p.z] }
  });
}
