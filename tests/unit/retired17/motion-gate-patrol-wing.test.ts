// PRD §8.1.4: the plane the route draws (present-motion.ts interpolator over
// the real sortie flown by its autopilot) passes the motion gate at 60, 120
// and 144 Hz. Window: the 3.5 to 7.5 s climb-out at 27 to 28 m/s, after the
// take-off roll; from 8 s the director turns for the rings and the speed
// swings 4 to 17 m/s by design.
import { describe, expect, it } from "vitest";
import { PatrolSortie } from "../../../apps/showcase-patrol-wing/src/gameplay/sortie";
import { createFlightPresenter } from "../../../apps/showcase-patrol-wing/src/present-motion";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

const IDLE = { pitchUp: false, pitchDown: false, rollLeft: false, rollRight: false, yawLeft: false, yawRight: false, throttleUp: false, throttleDown: false };

function run(displayHz: number): GateRun {
  const sortie = new PatrolSortie(1);
  const presenter = createFlightPresenter(() => sortie.flight);
  const result = runGateWithTravel({
    displayHz,
    seconds: 7.5,
    warmupSeconds: 3.5,
    step: () => { sortie.step(IDLE, false, true); },
    afterStep: () => presenter.afterStep(),
    drawn: (alpha) => [...presenter.present(alpha, sortie.active).position]
  });
  return result;
}

describe("patrol-wing motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`plane drawn between steps passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`patrol-wing ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`patrol-wing wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
