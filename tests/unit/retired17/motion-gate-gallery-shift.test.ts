// PRD §8.1.4: the thief the route draws (present-motion.ts interpolator over
// the real round under autopilot) passes the motion gate at 60, 120, 144 Hz.
// Window: the opening walk (steady 1.4 m/s from 0.3 s to 6 s); the autopilot
// later stops at plinths and covers by design.
import { describe, expect, it } from "vitest";
import { autopilotControls, createRound, stepRound } from "../../../apps/showcase-gallery-shift/src/round";
import { createGalleryPresenter } from "../../../apps/showcase-gallery-shift/src/present-motion";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

function run(displayHz: number): GateRun {
  const round = createRound();
  const presenter = createGalleryPresenter(round);
  const result = runGateWithTravel({
    displayHz,
    seconds: 6,
    warmupSeconds: 0.5,
    step: () => stepRound(round, autopilotControls(round)),
    afterStep: () => presenter.afterStep(),
    drawn: (alpha) => { const s = presenter.present(alpha); return [s.tx, s.tz]; }
  });
  return result;
}

describe("gallery-shift motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`thief drawn between steps passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`gallery-shift ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`gallery-shift wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
