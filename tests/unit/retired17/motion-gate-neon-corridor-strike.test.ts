// PRD §8.1.4: what the neon corridor route draws passes the motion gate at
// 60, 120 and 144 Hz and moves the same ground per wall-clock second. main.ts
// onFrame steps the run once per display frame on the frame dt (clamped to
// 0.05 s): applyMove then tickRun (wardens). The gate's loop stands in for
// onFrame (one step per frame; stepSeconds 1 ppm under the frame so the gate
// clock's float rounding never yields a 0- or 2-step frame).
// Drawn: the first-person eye (run.x/z feeds the camera) and every patrolling
// warden's body centre (target.center, which the drawn body follows).
// Scripted input: walking forward from the start for 0.1 to 1.0 s. The static
// sentry-0 at the first bulkhead alerts at spawn by design; the three
// patrolling wardens stay out of alert range (an alerted warden holds its spot).
import { describe, expect, it } from "vitest";
import { applyMove, createRun, tickRun } from "../../../examples/neon-corridor-strike/src/rules";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

const WALK = { forward: 1, strafe: 0, sprint: false };

function run(displayHz: number, part: "eye" | "wardens"): GateRun & { alerted: boolean } {
  const state = createRun();
  const dt = Math.min(1 / displayHz, 0.05);
  const result = runGateWithTravel({
    displayHz,
    seconds: 1,
    warmupSeconds: 0.1,
    stepSeconds: (1 / displayHz) * (1 - 1e-6),
    step: () => {
      applyMove(state, WALK, dt);
      tickRun(state, dt);
    },
    drawn: () => (part === "eye" ? [state.x, state.z] : state.targets.filter((t) => t.patrol > 0).flatMap((t) => [t.center[0], t.center[2]]))
  });
  return { ...result, alerted: state.targets.some((t) => t.patrol > 0 && t.alerted) };
}

describe("neon-corridor-strike motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`eye and patrolling wardens pass at ${displayHz} Hz`, () => {
      for (const part of ["eye", "wardens"] as const) {
        const { report, alerted } = run(displayHz, part);
        console.log(`neon-corridor-strike ${part} ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
        expect(alerted).toBe(false);
        expect(report.failures).toEqual([]);
        expect(report.passed).toBe(true);
      }
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    for (const part of ["eye", "wardens"] as const) {
      const { r120, r144, travel60 } = wallTimeRatios((hz) => run(hz, part));
      console.log(`neon-corridor-strike ${part} wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
      expect(travel60).toBeGreaterThan(0);
      expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
      expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    }
  });
});
