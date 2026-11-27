// PRD §8.1.4 / lesson M1: the route runs its race rules on a fixed 1/60 s step
// (apps/showcase-turbo-drift-circuit/src/present-motion.ts), so the seeded
// autopilot race is the same race on any display. Frames of 1/displayHz feed
// the route's step clock; each step is the route's stepPlayerCar (line
// driver, racing kit, corridor clamp) with the main.ts driver tuning.
import { describe, expect, it } from "vitest";
import { createVehicleDriverAi, game, type DriverRoute, type GameRacingSnapshot } from "@aura3d/engine";
import { PLAYER_START, TURBO_KIT_OPTIONS } from "../../../apps/showcase-turbo-drift-circuit/src/scene";
import { stepPlayerCar } from "../../../apps/showcase-turbo-drift-circuit/src/race-sim";
import { FIXED_STEP, MAX_STEPS_PER_FRAME, createFixedStepClock } from "../../../apps/showcase-turbo-drift-circuit/src/present-motion";
import { HERO_CAR, scaledSize } from "../../../apps/showcase-turbo-drift-circuit/src/car-assembly";

function race(displayHz: number) {
  const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
  const line = kit.surfaceQuery;
  const route: DriverRoute = {
    length: line.length,
    halfWidth: () => line.roadHalfWidth,
    sample: (progress) => { const s = line.sampleAt(progress); return { x: s.x, y: s.y, heading: s.heading }; }
  };
  const driver = createVehicleDriverAi(route, {
    maxSpeed: 40, paceFraction: 0.96, lookAheadSeconds: 0.9, minLookAhead: Math.max(0.05, line.length * 0.01),
    corneringAcceleration: 12, aggression: "aggressive", reactionSeconds: 0.05, seed: 20260801
  });
  const controls = { throttle: false, brake: false, steer: 0, drift: false, boost: false, autopilot: true };
  let state: GameRacingSnapshot = kit.snapshot();
  const lapTimes: number[] = [];
  let lastLapTime = 0;
  const clock = createFixedStepClock((dt) => {
    if (state.status === "finished") return;
    state = stepPlayerCar(kit, driver, line, state, controls, { bodyHalfWidth: scaledSize(HERO_CAR)[0] / 2, dt }).state;
    for (const event of state.events) if (event.type === "lap" || event.type === "finish") lapTimes.push(lastLapTime);
    lastLapTime = state.lapTime;
  });
  let frames = 0;
  while (state.status !== "finished" && frames < displayHz * 120) {
    clock.advance(1 / displayHz);
    frames += 1;
  }
  return { state, wallSeconds: frames / displayHz, lapTimes };
}

describe("turbo-drift-circuit fixed race step", () => {
  it("the seeded autopilot race finishes on the same lap time at 60, 120 and 144 Hz (within one fixed step)", () => {
    const at60 = race(60);
    expect(at60.state.status).toBe("finished");
    for (const hz of [120, 144]) {
      const other = race(hz);
      expect(other.state.status).toBe("finished");
      expect(Math.abs(other.state.time - at60.state.time)).toBeLessThanOrEqual(FIXED_STEP + 1e-9);
      expect(Math.abs(other.wallSeconds - at60.wallSeconds)).toBeLessThanOrEqual(FIXED_STEP + 1e-9);
      expect(other.lapTimes.length).toBe(at60.lapTimes.length);
      other.lapTimes.forEach((t, i) => expect(Math.abs(t - at60.lapTimes[i]!)).toBeLessThanOrEqual(FIXED_STEP + 1e-9));
    }
    console.log(`turbo fixed-step finish 60Hz time=${at60.state.time.toFixed(4)} wall=${at60.wallSeconds.toFixed(4)} laps=${at60.lapTimes.map((t) => t.toFixed(3)).join(",")}`);
  }, 60_000);

  it("a 1/60 s frame (QA stepFrames) runs exactly one step; a frozen frame runs none; a stall is capped", () => {
    let steps = 0;
    const clock = createFixedStepClock(() => { steps += 1; });
    for (let i = 0; i < 600; i += 1) expect(clock.advance(1 / 60)).toBe(1);
    expect(steps).toBe(600);
    expect(clock.advance(0)).toBe(0);
    expect(clock.advance(2)).toBe(MAX_STEPS_PER_FRAME);
    expect(clock.advance(1 / 120)).toBe(0);
    expect(clock.advance(1 / 120)).toBe(1);
  });
});
