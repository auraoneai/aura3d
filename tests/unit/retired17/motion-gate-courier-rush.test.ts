// PRD §8.1.4: the van the route draws (present-motion.ts interpolator over the
// real shift sim plus the route's chassis) passes the motion gate at 60, 120
// and 144 Hz. Scripted input: full throttle down the spawn street. The van
// hits the 13 m/s cap by 2.5 s, takes a traffic strike at 4.25 s, and cruises
// at the cap again from 6 s; the gate measures 6 to 9 s. (Autopilot stops at
// every dock, so its speed swings 0 to 13 m/s by design.)
import { describe, expect, it } from "vitest";
import { createShiftSim, type ShiftControls } from "../../../apps/showcase-courier-rush/src/shift-sim";
import { createVanChassis, createVanPresenter } from "../../../apps/showcase-courier-rush/src/present-motion";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

const THROTTLE: ShiftControls = { throttle: 1, brake: 0, steer: 0, handbrake: false, interact: false };

function run(displayHz: number): GateRun {
  const sim = createShiftSim();
  const chassis = createVanChassis();
  let pose = chassis.reset({ ...sim.spawn, speed: 0, steer: 0 });
  const presenter = createVanPresenter(() => pose, sim);
  const result = runGateWithTravel({
    displayHz,
    seconds: 9,
    warmupSeconds: 6,
    // The route's stepSimulation order: shift sim, then the chassis on the new van state.
    step: (dt) => {
      const result = sim.step(dt, THROTTLE, false);
      const van = result.van;
      pose = chassis.step(dt, {
        x: van.x, z: van.z, heading: van.heading, speed: van.speed, steer: result.controls.steer,
        throttle: result.controls.throttle, brake: result.controls.brake, slip: result.controls.handbrake ? 0.6 : 0
      });
    },
    afterStep: () => presenter.afterStep(),
    drawn: (alpha) => { const p = presenter.present(alpha); return [p.x, p.z]; }
  });
  return result;
}

describe("courier-rush motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`van drawn between steps passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`courier-rush ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`courier-rush wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
