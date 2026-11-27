// PRD §8.1.4: the runner the route draws (present-motion.ts interpolator over
// the real run sim under autoplay) passes the motion gate at 60, 120, 144 Hz.
import { describe, expect, it } from "vitest";
import { autoplayInput, createRunSim } from "../../../apps/showcase-skyline-runner/src/run-sim";
import { createRunnerPresenter } from "../../../apps/showcase-skyline-runner/src/present-motion";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

function run(displayHz: number): GateRun {
  const sim = createRunSim();
  const presenter = createRunnerPresenter(sim);
  const result = runGateWithTravel({
    displayHz,
    seconds: 8,
    warmupSeconds: 1,
    step: (dt) => { sim.step(autoplayInput(sim.state), dt); },
    afterStep: () => presenter.afterStep(),
    // The run axis: x advances at a steady 4.53 m/s; the jump arcs make |dy| vary by design, so y stays out of the CV.
    drawn: (alpha) => [presenter.present(alpha).x]
  });
  return result;
}

describe("skyline-runner motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`runner drawn between steps passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`skyline-runner ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`skyline-runner wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
