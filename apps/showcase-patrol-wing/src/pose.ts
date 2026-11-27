/**
 * Patrol Wing drawn-pose helpers (M15/M20).
 *
 * The flight sim flies +X forward, +Y up. The hero GLB (patrolPlaneB, measured
 * from its vertex bounds) is modelled nose +Z, up +Y, its propeller disc on the
 * +Z face centred at hub (-0.044, 1.789, 3.600) in native metres, bounds
 * centred on X/Z with the lowest vertex at y = 0. These helpers turn a world
 * basis into the engine's default "ZYX" Euler (R = Rz * Ry * Rx) so a node's
 * model axes land exactly on the sim axes, with no Euler-order guesswork.
 */
import type { Vec3 } from "./gameplay/flight";

export const HERO_NATIVE_MAX_DIMENSION = 7.682;
export const HERO_TARGET_MAX_DIMENSION = 3.8;
export const HERO_SCALE = HERO_TARGET_MAX_DIMENSION / HERO_NATIVE_MAX_DIMENSION;
/** Measured propeller hub in native model space (nose +Z face). */
export const HERO_HUB_NATIVE: Vec3 = [-0.044, 1.789, 3.6];
/** Sim centre of mass sits this far above the drawn model's lowest point. */
export const HERO_CENTRE_LIFT = 0.42;
/** Drawn propeller rate cap: 0.32 rev per 60 Hz frame stays below strobe. */
export const PROP_MAX_RAD_PER_SECOND = 0.32 * Math.PI * 2 * 60;

export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const normalize = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * ZYX Euler (R = Rz(c) * Ry(b) * Rx(a)) whose columns are the world images of
 * the node's local X, Y and Z axes.
 */
export function eulerFromBasis(xAxis: Vec3, yAxis: Vec3, zAxis: Vec3): Vec3 {
  // R[row][col]: col 0 = xAxis, col 1 = yAxis, col 2 = zAxis.
  const r20 = xAxis[2];
  const r21 = yAxis[2];
  const r22 = zAxis[2];
  const r10 = xAxis[1];
  const r00 = xAxis[0];
  const b = -Math.asin(Math.max(-1, Math.min(1, r20)));
  if (Math.abs(r20) < 0.999999) {
    return [Math.atan2(r21, r22), b, Math.atan2(r10, r00)];
  }
  // Gimbal: fold the roll into a.
  return [Math.atan2(-zAxis[1], yAxis[1]), b, 0];
}

/** Rotate a local vector by a basis (columns x, y, z). */
export function applyBasis(xAxis: Vec3, yAxis: Vec3, zAxis: Vec3, v: Vec3): Vec3 {
  return [
    xAxis[0] * v[0] + yAxis[0] * v[1] + zAxis[0] * v[2],
    xAxis[1] * v[0] + yAxis[1] * v[1] + zAxis[1] * v[2],
    xAxis[2] * v[0] + yAxis[2] * v[1] + zAxis[2] * v[2]
  ];
}

export interface HeroPose {
  readonly position: Vec3;
  readonly rotation: Vec3;
  /** World propeller hub. */
  readonly hub: Vec3;
  /** Model basis (local X, Y, Z in world). */
  readonly basis: readonly [Vec3, Vec3, Vec3];
}

/** Drawn hero pose for a sim state (forward +X sim, nose +Z model). */
export function heroPose(simPosition: Vec3, forward: Vec3, up: Vec3): HeroPose {
  const z = normalize(forward);
  const y = normalize(up);
  const x = normalize(cross(y, z));
  const position: Vec3 = [
    simPosition[0] - y[0] * HERO_CENTRE_LIFT,
    simPosition[1] - y[1] * HERO_CENTRE_LIFT,
    simPosition[2] - y[2] * HERO_CENTRE_LIFT
  ];
  const hubLocal: Vec3 = [HERO_HUB_NATIVE[0] * HERO_SCALE, HERO_HUB_NATIVE[1] * HERO_SCALE, HERO_HUB_NATIVE[2] * HERO_SCALE];
  const offset = applyBasis(x, y, z, hubLocal);
  return {
    position,
    rotation: eulerFromBasis(x, y, z),
    hub: [position[0] + offset[0], position[1] + offset[1], position[2] + offset[2]],
    basis: [x, y, z]
  };
}

/** Euler that turns a primitive's local +Y axis onto `direction` (cylinders, capsules). */
export function eulerAlongY(direction: Vec3): Vec3 {
  const d = normalize(direction);
  const helper: Vec3 = Math.abs(d[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  const x = normalize(cross(d, helper));
  const z = cross(x, d);
  return eulerFromBasis(x, d, z);
}
