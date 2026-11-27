// Fixed 60 Hz race sim under the render frame, drawn between the last two
// steps (M1, PRD §8.1.4). The corridor clamp in race-sim.ts corrects the car
// once per call, so the race rules only mean the same thing on every display
// when they run on one fixed step. Pure, so the unit tests drive the same
// clock and blend as the route.
import { createSnapshotInterpolator, mixNumber, type SnapshotInterpolator } from "@aura3d/engine/game";
import type { VehiclePose } from "@aura3d/engine";

export const FIXED_STEP = 1 / 60;
/** Most steps one frame may run; the rest of a long stall is dropped so it never spirals. */
export const MAX_STEPS_PER_FRAME = 5;
/** A car that moves further than this in one step was reset or teleported: draw the new pose. */
export const SNAP_DISTANCE = 4;

export interface FixedStepClock {
  /** Add scaled frame time and run every whole step it covers (at most MAX_STEPS_PER_FRAME). Returns the steps run. */
  advance(frameSeconds: number): number;
  /** Progress through the next step, 0..1: the blend factor for the presenter. */
  readonly alpha: number;
  /** Drop carried time (reset, restart). */
  reset(): void;
}

export function createFixedStepClock(step: (dt: number) => void): FixedStepClock {
  let accumulator = 0;
  return {
    advance(frameSeconds) {
      accumulator = Math.min(accumulator + Math.max(0, frameSeconds), FIXED_STEP * MAX_STEPS_PER_FRAME);
      let steps = 0;
      // The epsilon keeps two 1/120 s frames (or 1/60 s from QA) from rounding to just under one step.
      while (accumulator >= FIXED_STEP - 1e-9) {
        step(FIXED_STEP);
        accumulator -= FIXED_STEP;
        steps += 1;
      }
      accumulator = Math.max(0, accumulator);
      return steps;
    },
    get alpha() {
      return Math.max(0, Math.min(1, accumulator / FIXED_STEP));
    },
    reset() {
      accumulator = 0;
    }
  };
}

export interface CarShown {
  readonly x: number; readonly y: number; readonly z: number;
  readonly pitch: number; readonly yaw: number; readonly roll: number;
}

export interface GhostShown {
  readonly visible: boolean;
  readonly x: number; readonly y: number; readonly z: number;
  readonly yaw: number;
}

export interface RaceShown {
  readonly player: CarShown;
  readonly rival: CarShown;
  readonly ghost: GhostShown;
}

export function carShownOf(pose: VehiclePose): CarShown {
  return {
    x: pose.groundedPosition[0], y: pose.groundedPosition[1], z: pose.groundedPosition[2],
    pitch: pose.rotation[0], yaw: pose.rotation[1], roll: pose.rotation[2]
  };
}

const mixAngle = (a: number, b: number, t: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const jumped = (a: { x: number; z: number }, b: { x: number; z: number }): boolean => Math.hypot(b.x - a.x, b.z - a.z) > SNAP_DISTANCE;

export function blendCar(a: CarShown, b: CarShown, t: number): CarShown {
  if (jumped(a, b)) return b;
  return {
    x: mixNumber(a.x, b.x, t), y: mixNumber(a.y, b.y, t), z: mixNumber(a.z, b.z, t),
    pitch: mixAngle(a.pitch, b.pitch, t), yaw: mixAngle(a.yaw, b.yaw, t), roll: mixAngle(a.roll, b.roll, t)
  };
}

function blendGhost(a: GhostShown, b: GhostShown, t: number): GhostShown {
  // A ghost that just appeared, vanished or wrapped to its lap start shows the new state.
  if (!a.visible || !b.visible || jumped(a, b)) return b;
  return { visible: true, x: mixNumber(a.x, b.x, t), y: mixNumber(a.y, b.y, t), z: mixNumber(a.z, b.z, t), yaw: mixAngle(a.yaw, b.yaw, t) };
}

export function blendRace(a: RaceShown, b: RaceShown, t: number): RaceShown {
  return { player: blendCar(a.player, b.player, t), rival: blendCar(a.rival, b.rival, t), ghost: blendGhost(a.ghost, b.ghost, t) };
}

/** Each car snaps on its own, so a rival reset does not freeze the player's blend. */
export function createRacePresenter(snapshot: () => RaceShown): SnapshotInterpolator<RaceShown> {
  return createSnapshotInterpolator<RaceShown>({ snapshot, blend: blendRace });
}
