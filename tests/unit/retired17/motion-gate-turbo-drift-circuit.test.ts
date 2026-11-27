// PRD §8.1.4: the player car the turbo drift route draws passes the motion
// gate at 60, 120 and 144 Hz and moves the same ground per wall-clock second.
// main.ts runs the race rules on a fixed 1/60 s step (present-motion.ts):
// each step, stepPlayerCar has the line driver decide, the racing kit step and
// the asphalt-corridor clamp keep the car on the road; the frame draws the
// car between the last two steps. The gate's loop is that fixed-step loop, and
// drawn is the presenter's blend of the kit position the chassis follows.
// Same kit options, grid slot and driver tuning as main.ts (autopilot
// throttle, pace 0.96). Window: 2.5 to 5 s, at racing speed and before the
// kit's 3-lap finish (about 5.5 s here), after which the car holds still by
// design.
import { describe, expect, it } from "vitest";
import { createVehicleDriverAi, game, type DriverRoute, type GameRacingSnapshot } from "@aura3d/engine";
import { createSnapshotInterpolator } from "@aura3d/engine/game";
import { PLAYER_START, TURBO_KIT_OPTIONS } from "../../../apps/showcase-turbo-drift-circuit/src/scene";
import { stepPlayerCar } from "../../../apps/showcase-turbo-drift-circuit/src/race-sim";
import { blendCar, type CarShown } from "../../../apps/showcase-turbo-drift-circuit/src/present-motion";
import { HERO_CAR, scaledSize } from "../../../apps/showcase-turbo-drift-circuit/src/car-assembly";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

function run(displayHz: number): GateRun {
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
  let state: GameRacingSnapshot = kit.snapshot();
  const shown = (): CarShown => ({ x: state.position.x, y: 0, z: state.position.y, pitch: 0, yaw: state.heading, roll: 0 });
  const presenter = createSnapshotInterpolator<CarShown>({ snapshot: shown, blend: blendCar });
  const autopilot = { throttle: false, brake: false, steer: 0, drift: false, boost: false, autopilot: true };
  return runGateWithTravel({
    displayHz,
    seconds: 5,
    warmupSeconds: 2.5,
    step: (dt) => {
      state = stepPlayerCar(kit, driver, line, state, autopilot, { bodyHalfWidth: scaledSize(HERO_CAR)[0] / 2, dt }).state;
    },
    afterStep: () => presenter.afterStep(),
    drawn: (alpha) => { const p = presenter.present(alpha); return [p.x, p.z]; }
  });
}

describe("turbo-drift-circuit motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`player car passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`turbo-drift-circuit ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`turbo-drift-circuit wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
