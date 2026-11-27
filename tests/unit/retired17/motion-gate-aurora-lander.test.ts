// PRD §8.1.4: the lander the route draws (present-motion.ts interpolator over
// the real lander integration flown by the route's autopilot on site 1)
// passes the motion gate at 60, 120 and 144 Hz. Window: the 4 to 8 s cruise
// at 6.1 to 7.0 m/s. Before it the lander falls from rest; after it the
// autopilot brakes in stages toward the pad, so speed changes by design.
import { describe, expect, it } from "vitest";
import { computeAutopilotControls } from "../../../apps/showcase-aurora-lander/src/gameplay/autopilot";
import { createLanderState, stepLander } from "../../../apps/showcase-aurora-lander/src/gameplay/lander";
import { SITES } from "../../../apps/showcase-aurora-lander/src/gameplay/sites";
import { createTerrainField, sampleGridHeight } from "../../../apps/showcase-aurora-lander/src/gameplay/terrain";
import { createLanderPresenter } from "../../../apps/showcase-aurora-lander/src/present-motion";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

function run(displayHz: number): GateRun {
  const site = SITES[0]!;
  const field = createTerrainField({ site });
  let lander = createLanderState(site.spawn, site.fuelBudget);
  const presenter = createLanderPresenter(() => lander);
  const result = runGateWithTravel({
    displayHz,
    seconds: 8,
    warmupSeconds: 4,
    step: (dt) => {
      const controls = computeAutopilotControls(site, lander, sampleGridHeight(field, lander.x, lander.z));
      lander = stepLander(lander, controls, dt, site.gust);
    },
    afterStep: () => presenter.afterStep(),
    drawn: (alpha) => { const s = presenter.present(alpha); return [s.x, s.y, s.z]; }
  });
  return result;
}

describe("aurora-lander motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`lander drawn between steps passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`aurora-lander ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`aurora-lander wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
