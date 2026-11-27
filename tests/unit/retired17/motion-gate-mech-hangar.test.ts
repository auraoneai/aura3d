// PRD §8.1.4: what the hangar route draws (present-motion.ts interpolator over
// the real hangar sim under autopilot) passes the motion gate at 60, 120 and
// 144 Hz: the turntable the hero rides during assembly, and the hero's walkout
// to the pit (main.ts draws x/z as mixNumber over the blended walkout clock).
import { describe, expect, it } from "vitest";
import { mixNumber } from "@aura3d/engine/game";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios } from "./motion-gate-helpers";
import { autopilotInput, createHangar, HERO_START_X, NO_INPUT, stepHangar, WALKOUT_SECONDS } from "../../../apps/showcase-mech-hangar/src/sim";
import { createHangarPresenter } from "../../../apps/showcase-mech-hangar/src/present-motion";
import { TURNTABLE_X } from "../../../apps/showcase-mech-hangar/src/scene";

function gate(displayHz: number, seconds: number, warmupSeconds: number, draw: (s: ReturnType<ReturnType<typeof createHangarPresenter>["present"]>) => number[]) {
  const sim = createHangar();
  const presenter = createHangarPresenter(sim);
  return runGateWithTravel({
    displayHz,
    seconds,
    warmupSeconds,
    step: (dt) => stepHangar(sim, autopilotInput(sim) ?? NO_INPUT, dt),
    afterStep: () => presenter.afterStep(),
    drawn: (alpha) => draw(presenter.present(alpha))
  });
}

const spin = (displayHz: number) => gate(displayHz, 4.5, 0.5, (s) => [s.yaw]);
const walk = (displayHz: number) =>
  gate(displayHz, 6.9, 5, (s) => [mixNumber(TURNTABLE_X, HERO_START_X, Math.min(1, s.walkout / WALKOUT_SECONDS))]);

describe("mech-hangar motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`turntable and walkout drawn between steps pass at ${displayHz} Hz`, () => {
      for (const [name, { report }] of [["spin", spin(displayHz)], ["walkout", walk(displayHz)]] as const) {
        console.log(`mech-hangar ${name} ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
        expect(report.failures).toEqual([]);
        expect(report.passed).toBe(true);
      }
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    for (const [name, run] of [["spin", spin], ["walkout", walk]] as const) {
      const { r120, r144, travel60 } = wallTimeRatios(run);
      console.log(`mech-hangar ${name} wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
      expect(travel60).toBeGreaterThan(0);
      expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
      expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    }
  });
});
