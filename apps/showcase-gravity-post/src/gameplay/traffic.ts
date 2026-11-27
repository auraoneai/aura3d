/**
 * Gravity Post route traffic: mail buoys and station service drones.
 *
 * Pure poses from sim time so stepping, replays and the unit tests see the
 * same frames. Buoys mark each station's approach (the postal route chart)
 * and bob gently. Service drones orbit the active origin/destination stations
 * ABOVE the play plane, so they never sit in the pod's flight path (V12).
 * Drone model forward is +X (measured: thruster pods on +-X, lens on +Z).
 */
import { stationPosition, WELL_BODIES, type StationSpec } from "./contracts";

export const MAIL_BUOY_SIZE = 0.16;
export const SERVICE_DRONE_SIZE = 0.12;
export const SERVICE_DRONE_COUNT = 4;
/** Drones orbit this far above the play plane: clear of the pod (which flies at +0.04). */
export const SERVICE_DRONE_LIFT = 0.34;
export const BUOY_STANDOFF = 0.42;

export interface TrafficPose {
  readonly x: number;
  readonly z: number;
  readonly lift: number;
  readonly yaw: number;
}

/** Buoy just outside the dock ring, on the side facing away from the station's body. */
export function mailBuoyPose(station: StationSpec, t: number): TrafficPose & { readonly roll: number } {
  const [sx, sz] = stationPosition(station);
  const body = WELL_BODIES.find((b) => b.id === station.bodyId)!;
  const ax = sx - body.position[0];
  const az = sz - body.position[1];
  const len = Math.hypot(ax, az) || 1;
  const x = sx + (ax / len) * BUOY_STANDOFF;
  const z = sz + (az / len) * BUOY_STANDOFF;
  const phase = station.id.length * 0.7;
  return {
    x,
    z,
    lift: 0.02 + Math.sin(t * 1.3 + phase) * 0.012,
    yaw: Math.atan2(az, ax) + t * 0.25,
    roll: Math.sin(t * 0.9 + phase) * 0.06
  };
}

/** Service drone orbiting a station; two drones per station, opposite phase. */
export function serviceDronePose(station: StationSpec, index: number, t: number): TrafficPose & { readonly bank: number } {
  const [sx, sz] = stationPosition(station);
  const radius = 0.3 + (index % 2) * 0.08;
  const rate = 0.7 + (index % 2) * 0.15;
  const angle = t * rate + index * Math.PI;
  const x = sx + Math.cos(angle) * radius;
  const z = sz + Math.sin(angle) * radius;
  // Tangent of the orbit is the heading (+X forward model, engine yaw is -atan2(dz, dx)).
  const tx = -Math.sin(angle);
  const tz = Math.cos(angle);
  return {
    x,
    z,
    lift: SERVICE_DRONE_LIFT + Math.sin(t * 2.1 + index) * 0.02,
    yaw: -Math.atan2(tz, tx),
    bank: -0.18
  };
}
