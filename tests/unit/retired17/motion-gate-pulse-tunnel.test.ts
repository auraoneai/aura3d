// PRD §8.1.4: what the pulse tunnel route draws passes the motion gate at 60,
// 120 and 144 Hz. The route advances its run once per display frame by the
// frame dt (main.ts onFrame -> step(scaledDt)), so the gate's loop stands in
// for onFrame (one step per frame; stepSeconds 1 ppm under the frame so the
// gate clock's float rounding never yields a 0- or 2-step frame). Drawn: the
// first chart gate's z as syncGates places it (gates stream toward the craft
// at 14 m/s, the main moving content), under the route's autopilot. Window:
// that gate's whole approach, spawn at 3.0 s to the craft plane near 4.05 s
// (the intro has no gate before it and the next spawns after it is culled).
import { describe, expect, it } from "vitest";
import { createPulseSim, pulseAutopilot } from "../../../apps/showcase-pulse-tunnel/src/gameplay/run";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

function run(displayHz: number): GateRun {
  const sim = createPulseSim();
  sim.start();
  let clockMs = 0;
  let tracked: string | null = null;
  const result = runGateWithTravel({
    displayHz,
    seconds: 4.05,
    warmupSeconds: 3.05,
    stepSeconds: (1 / displayHz) * (1 - 1e-6),
    step: () => {
      clockMs += 1000 / displayHz;
      sim.advance(1 / displayHz, pulseAutopilot(sim), clockMs);
    },
    drawn: () => {
      const gate = sim.activeGates()[0];
      if (gate && tracked === null) tracked = gate.id;
      return gate && gate.id === tracked ? [gate.z] : [];
    }
  });
  expect(tracked).toBe(sim.chart[0]!.id);
  expect(result.report.frames).toBeGreaterThan(displayHz * 0.9);
  return result;
}

describe("pulse-tunnel motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`streaming gates passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`pulse-tunnel ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`pulse-tunnel wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
