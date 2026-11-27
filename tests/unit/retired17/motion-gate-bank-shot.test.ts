// PRD §8.1.4: the cue ball the route draws (main.ts syncVisuals: sim.poses()
// after session.stepFrame) over the real Rapier table, struck by the route's
// autopilot, passes the motion gate at 60, 120 and 144 Hz. main.ts calls
// session.stepFrame(dt) once per display frame, so the gate's loop stands in
// for onFrame (one step per frame; stepSeconds 1 ppm under the frame so the
// gate clock's float rounding never yields a 0- or 2-step frame).
// Window: the break shot's first 0.25 s, before the cue ball reaches the rack
// (contact is on the 17th 1/60 s physics step at real-time speed).

import { describe, expect, it } from "vitest";
import { createBankSession } from "../../../apps/showcase-bank-shot/src/gameplay/session";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

function run(displayHz: number): GateRun {
  const session = createBankSession();
  let struck = false;
  for (let i = 0; i < 600 && !struck; i += 1) {
    struck = session.autopilotTick() !== null;
    session.stepFrame(1 / 60);
  }
  expect(struck).toBe(true);
  const cue = () => session.sim.poses().find((p) => p.name === "ball-00")!.position;
  const result = runGateWithTravel({
    displayHz,
    seconds: 0.25,
    warmupSeconds: 0,
    stepSeconds: (1 / displayHz) * (1 - 1e-6),
    step: () => session.stepFrame(1 / displayHz),
    drawn: () => { const p = cue(); return [p[0], p[2]]; }
  });
  return result;
}

describe("bank-shot motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`cue ball drawn on the break passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`bank-shot ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`bank-shot wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
