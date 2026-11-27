// Patrol Wing drawn motion that keeps running after the sim stops stepping
// (PRD §8.1.3): the graded hold and the landed results screen freeze the
// sortie, but a landed aircraft is not motionless. This pure module owns the
// propeller angle in every state and, once the plane is down on the pad, a
// short roll-out taxi with the nose settling level, the propeller winding
// down to idle, and a slow camera swing out over the sea (clear of the radar
// tower and hangar to the north). When the next patrol resets to the pad the
// swing glides back to the chase heading at a steady rate through preflight,
// so the camera never snaps. Reduced motion keeps the taxi and a slower idle
// prop but drops the camera swing. The route and the unit test drive the same
// functions.
import type { Vec3 } from "./gameplay/flight";
import { PROP_MAX_RAD_PER_SECOND } from "./pose";

/** Idle propeller rate on the ground (about 1.4 rev/s): visibly turning, never a blur. */
export const PROP_IDLE_RAD_PER_SECOND = 9;
/** Reduced-motion idle: still turning, slower. */
export const PROP_IDLE_REDUCED_RAD_PER_SECOND = 4;
/** Wind-down time constant from flight rate to idle. */
export const PROP_WIND_DOWN_SECONDS = 0.9;
/** Roll-out distance from touchdown to a stop on the runway. */
export const TAXI_STOP_DISTANCE = 2.5;
/** Nose settles from its touchdown pitch to level over this time. */
export const NOSE_SETTLE_SECONDS = 0.6;
/**
 * Camera swing: yaw(t) = -A * (cos(PHASE) - cos(RATE * t + PHASE)). It starts at 0 already
 * moving (the chase camera was moving at touchdown) at A * RATE * sin(PHASE) = 0.1 rad/s,
 * stays at or above that through the 4 s graded hold, peaks at -A * (1 + cos PHASE) and
 * never crosses 0, so the eye only ever swings south over the sea.
 */
export const SWING_AMPLITUDE = 0.4;
export const SWING_RATE = 0.5;
export const SWING_PHASE = Math.PI / 6;
/** Preflight glide of the swing back to the chase heading (constant rate, no snap). */
export const SWING_RETURN_SECONDS = 1.1;

/** Flight propeller rate for a throttle (the pre-existing curve, capped below strobe, M20). */
export function flightPropRate(throttle: number): number {
  return Math.min(PROP_MAX_RAD_PER_SECOND, 8 + throttle * 120);
}

export interface LandedMotion {
  readonly reducedMotion: boolean;
  propAngle: number;
  propRate: number;
  /** Seconds since touchdown; -1 while not landed. */
  landedTime: number;
  touchdownSpeed: number;
  /** Swing yaw being returned to 0 after leaving the pad, and seconds into that glide. */
  returnFrom: number;
  returnTime: number;
}

export function createLandedMotion(reducedMotion = false): LandedMotion {
  return { reducedMotion, propAngle: 0, propRate: flightPropRate(0), landedTime: -1, touchdownSpeed: 0, returnFrom: 0, returnTime: 0 };
}

const wrap = (angle: number): number => angle % (Math.PI * 2);

/** Back to the pad for a new sortie. `glide` returns the camera swing over preflight instead of snapping it. */
export function leavePad(m: LandedMotion, glide: boolean): void {
  m.returnFrom = glide ? swingYaw(m) : 0;
  m.returnTime = 0;
  m.landedTime = -1;
}

/** One flying step: the propeller follows throttle; any swing glides home. */
export function stepFlying(m: LandedMotion, dt: number, throttle: number): void {
  m.propRate = flightPropRate(throttle);
  m.propAngle = wrap(m.propAngle + m.propRate * dt);
  m.landedTime = -1;
  if (m.returnFrom !== 0) {
    m.returnTime += Math.max(0, dt);
    if (m.returnTime >= SWING_RETURN_SECONDS) m.returnFrom = 0;
  }
}

/** Current camera swing yaw in any state. */
export function cameraSwing(m: LandedMotion): number {
  if (m.landedTime >= 0) return swingYaw(m);
  if (m.returnFrom === 0) return 0;
  return m.returnFrom * Math.max(0, 1 - m.returnTime / SWING_RETURN_SECONDS);
}

/** One landed step (graded hold, landed results): taxi clock, prop wind-down. */
export function stepLanded(m: LandedMotion, dt: number, speedAtTouchdown: number): void {
  if (m.landedTime < 0) {
    m.landedTime = 0;
    m.touchdownSpeed = Math.max(0, speedAtTouchdown);
  }
  m.landedTime += Math.max(0, dt);
  const idle = m.reducedMotion ? PROP_IDLE_REDUCED_RAD_PER_SECOND : PROP_IDLE_RAD_PER_SECOND;
  m.propRate = idle + (m.propRate - idle) * Math.exp(-Math.max(0, dt) / PROP_WIND_DOWN_SECONDS);
  m.propAngle = wrap(m.propAngle + m.propRate * dt);
}

/** Distance rolled since touchdown: constant braking to a stop at TAXI_STOP_DISTANCE. */
export function taxiDistance(m: LandedMotion): number {
  if (m.landedTime <= 0 || m.touchdownSpeed <= 0) return 0;
  const v0 = m.touchdownSpeed;
  const brake = (v0 * v0) / (2 * TAXI_STOP_DISTANCE);
  const stopTime = v0 / brake;
  const t = Math.min(m.landedTime, stopTime);
  return v0 * t - 0.5 * brake * t * t;
}

/** Camera swing yaw (radians, negative swings the chase eye south over the sea). */
export function swingYaw(m: LandedMotion): number {
  if (m.reducedMotion || m.landedTime <= 0) return 0;
  return -SWING_AMPLITUDE * (Math.cos(SWING_PHASE) - Math.cos(SWING_RATE * m.landedTime + SWING_PHASE));
}

const rotateY = (v: Vec3, yaw: number): Vec3 => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

export interface LandedPose {
  /** Drawn aircraft centre, forward and up. */
  readonly position: Vec3;
  readonly forward: Vec3;
  readonly up: Vec3;
  /** Forward handed to the chase rig (the plane's heading turned by the swing). */
  readonly cameraForward: Vec3;
}

/** Drawn landed pose from the sim's touchdown pose. Identity while not landed. */
export function landedPose(m: LandedMotion, position: Vec3, forward: Vec3, up: Vec3): LandedPose {
  const flatLength = Math.hypot(forward[0], forward[2]) || 1;
  const flat: Vec3 = [forward[0] / flatLength, 0, forward[2] / flatLength];
  if (m.landedTime < 0) {
    const swing = cameraSwing(m);
    return { position, forward, up, cameraForward: swing === 0 ? forward : rotateY(flat, swing) };
  }
  const settle = Math.min(1, m.landedTime / NOSE_SETTLE_SECONDS);
  const ease = settle * settle * (3 - 2 * settle);
  const mixed: Vec3 = [
    forward[0] + (flat[0] - forward[0]) * ease,
    forward[1] + (flat[1] - forward[1]) * ease,
    forward[2] + (flat[2] - forward[2]) * ease
  ];
  const ml = Math.hypot(mixed[0], mixed[1], mixed[2]) || 1;
  const drawnForward: Vec3 = [mixed[0] / ml, mixed[1] / ml, mixed[2] / ml];
  const drawnUp: Vec3 = [up[0] + (0 - up[0]) * ease, up[1] + (1 - up[1]) * ease, up[2] + (0 - up[2]) * ease];
  const d = taxiDistance(m);
  return {
    position: [position[0] + flat[0] * d, position[1], position[2] + flat[2] * d],
    forward: drawnForward,
    up: drawnUp,
    cameraForward: rotateY(flat, cameraSwing(m))
  };
}
