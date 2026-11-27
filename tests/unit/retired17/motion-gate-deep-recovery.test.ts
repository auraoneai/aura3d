// PRD §8.1.4: the submersible the route draws (present-motion.ts interpolator
// over the real dive under autopilot) passes the motion gate at 60, 120 and
// 144 Hz. Window: the cruise out to the first wreck (3.35 m/s from 2.3 s to
// 7 s), after the throttle ramp from rest.
import { describe, expect, it } from "vitest";
import { autopilotInput, createDive, stepDive } from "../../../apps/showcase-deep-recovery/src/dive";
import { createDivePresenter } from "../../../apps/showcase-deep-recovery/src/present-motion";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

function run(displayHz: number): GateRun {
  const dive = createDive();
  const presenter = createDivePresenter(dive);
  const result = runGateWithTravel({
    displayHz,
    seconds: 7,
    warmupSeconds: 2.5,
    step: () => stepDive(dive, autopilotInput(dive)),
    afterStep: () => presenter.afterStep(),
    drawn: (alpha) => { const s = presenter.present(alpha); return [s.x, s.y, s.z]; }
  });
  return result;
}

describe("deep-recovery motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`sub drawn between steps passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`deep-recovery ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`deep-recovery wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
