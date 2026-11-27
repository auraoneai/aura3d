// Pure race rules shared by the route and its unit tests.
import type { GameRacingSnapshot } from "@aura3d/engine";
import { turboMaxAsphaltOffset, turboVisualAsphaltWidth } from "./passing-lane";
import { sampleTrackAt } from "./track-surface";
import { route, type RacingLine } from "./scene";

export interface CorridorKit {
  resolveContact(position: { readonly x: number; readonly y: number }, options: { readonly heading: number; readonly speedMultiplier: number; readonly driftMultiplier: number }): GameRacingSnapshot;
}

export function wrapAngleDelta(delta: number): number {
  let angle = delta;
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

/**
 * Keep the player car inside the drivable asphalt corridor of the circuit so
 * sustained throttle or wide drift inputs carve along the road and kerb line
 * instead of running off the edge of the circuit mesh.
 */
export function clampToAsphaltCorridor(
  kit: CorridorKit,
  racingLine: RacingLine,
  state: GameRacingSnapshot,
  options: { readonly bodyHalfWidth: number; readonly driftHeld: boolean; readonly dt: number }
): GameRacingSnapshot {
  const maxCorridorOffset = turboMaxAsphaltOffset({
    bodyHalfWidth: options.bodyHalfWidth,
    visualAsphaltHalfWidth: turboVisualAsphaltWidth(route.width) / 2,
    edgeMargin: 0.02
  });
  const line = racingLine.sampleAt(state.progress);
  const headingDelta = wrapAngleDelta(state.heading - line.heading);
  const maxHeadingDelta = options.driftHeld ? 0.38 : 0.28;
  const ground = sampleTrackAt(state.position.x, state.position.y);
  if (ground.hit && state.trackOffset <= maxCorridorOffset && Math.abs(headingDelta) <= maxHeadingDelta) {
    return state;
  }
  const clampedOffset = Math.max(-maxCorridorOffset, Math.min(maxCorridorOffset, state.signedTrackOffset));
  const normalX = -Math.sin(line.heading);
  const normalY = Math.cos(line.heading);
  const clampedHeading = line.heading + Math.max(-maxHeadingDelta, Math.min(maxHeadingDelta, headingDelta));
  return kit.resolveContact(
    { x: line.x + normalX * clampedOffset, y: line.y + normalY * clampedOffset },
    // The clamp runs once per sim step on the frame dt, so the scrub is 0.996 per 1/60 s of real time, not per
    // call: a per-call 0.996 slowed the car on 120 and 144 Hz displays (0.69x and 0.59x the ground per second).
    { heading: clampedHeading, speedMultiplier: Math.pow(0.996, Math.max(0, options.dt) * 60), driftMultiplier: 1 }
  );
}

export interface PlayerKit extends CorridorKit {
  step(dt: number, input: { throttle: boolean; brake: boolean; steer: number; drift: boolean; boost: boolean }): GameRacingSnapshot;
}

export interface LineDriver {
  decide(dt: number, state: {
    readonly progress: number; readonly speed: number; readonly heading: number; readonly signedTrackOffset: number;
    readonly position: { readonly x: number; readonly y: number }; readonly offTrack: boolean;
  }): { readonly steer: number };
}

export interface PlayerControls {
  readonly throttle: boolean;
  readonly brake: boolean;
  /** Manual steer axis, -1..1. Blended over the line driver's steer when held. */
  readonly steer: number;
  readonly drift: boolean;
  /** Boost from the key or a live boost-pad timer. */
  readonly boost: boolean;
  /** Autopilot: throttle always on, boost on straight, centred stretches. */
  readonly autopilot: boolean;
}

/**
 * One fixed race step of the player car: the line driver decides, the kit steps, the corridor clamp keeps the car
 * on the asphalt. The clamp corrects once per call, so call this on the fixed 1/60 s step only (present-motion.ts).
 */
export function stepPlayerCar(
  kit: PlayerKit,
  driver: LineDriver,
  racingLine: RacingLine,
  state: GameRacingSnapshot,
  controls: PlayerControls,
  options: { readonly bodyHalfWidth: number; readonly dt: number }
): { readonly unclamped: GameRacingSnapshot; readonly state: GameRacingSnapshot } {
  const assist = driver.decide(options.dt, {
    progress: state.progress,
    speed: state.speed,
    heading: state.heading,
    signedTrackOffset: state.signedTrackOffset,
    position: state.position,
    offTrack: state.offTrack
  });
  const steer = Math.abs(controls.steer) > 0.05
    ? Math.max(-1, Math.min(1, assist.steer * 0.58 + controls.steer * 0.48))
    : assist.steer;
  const autopilotBoostWindow = controls.autopilot
    && !state.offTrack
    && Math.abs(assist.steer) < 0.18
    && Math.abs(state.signedTrackOffset) < turboVisualAsphaltWidth(route.width) * 0.18;
  const unclamped = kit.step(options.dt, {
    throttle: controls.throttle || controls.autopilot,
    brake: controls.brake,
    steer,
    drift: controls.drift,
    boost: controls.boost || controls.drift || autopilotBoostWindow
  });
  const clamped = clampToAsphaltCorridor(kit, racingLine, unclamped, { bodyHalfWidth: options.bodyHalfWidth, driftHeld: controls.drift, dt: options.dt });
  return { unclamped, state: clamped };
}
