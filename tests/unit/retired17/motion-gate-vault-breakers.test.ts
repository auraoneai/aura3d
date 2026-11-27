// PRD §8.1.4: the ball the route draws (main.ts syncVisuals ->
// vaultPoseTransforms, ball-0 from the solver's kinematics) over the real
// Rapier table passes the motion gate at 60, 120 and 144 Hz, and the table
// runs in real time at every display rate. main.ts onFrame advances the table
// once per display frame, so the gate's loop stands in for onFrame (one step
// per frame; stepSeconds 1 ppm under the frame so the gate clock's float
// rounding never yields a 0- or 2-step frame) and calls the same frame
// advance with the frame dt. Window: the autopilot serve's run up the plunger
// lane (0.05 to 0.3 s, before the ball leaves the lane).
import { describe, expect, it } from "vitest";
import { createTableSimulation } from "../../../apps/showcase-vault-breakers/src/gameplay/table";
import { FlipperController } from "../../../apps/showcase-vault-breakers/src/gameplay/flippers";
import { VaultFlow } from "../../../apps/showcase-vault-breakers/src/gameplay/ball-flow";
import { AUTOPILOT_SERVE_CHARGE, autopilotFlipperInput } from "../../../apps/showcase-vault-breakers/src/gameplay/autopilot";
import { vaultPoseTransforms } from "../../../apps/showcase-vault-breakers/src/scene";
import { advanceVaultFrame, createVaultFrameClock } from "../../../apps/showcase-vault-breakers/src/gameplay/frame-clock";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

function run(displayHz: number): GateRun {
  const sim = createTableSimulation();
  const flippers = new FlipperController(sim.flippers);
  const flow = new VaultFlow(flippers, sim);
  const clock = createVaultFrameClock(sim);
  expect(flow.serve(AUTOPILOT_SERVE_CHARGE)).toBe(true);
  const ball = () => vaultPoseTransforms(sim, 0, clock).find((p) => p.name === "ball-0")!;
  const result = runGateWithTravel({
    displayHz,
    seconds: 0.3,
    warmupSeconds: 0.05,
    stepSeconds: (1 / displayHz) * (1 - 1e-6),
    step: () => {
      flippers.update(autopilotFlipperInput(sim));
      advanceVaultFrame(clock, flow, 1 / displayHz);
    },
    drawn: () => { const p = ball(); return p.visible ? [p.position[0], p.position[2]] : []; }
  });
  return result;
}

describe("vault-breakers motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`served ball drawn between steps passes at ${displayHz} Hz`, () => {
      const { report } = run(displayHz);
      console.log(`vault-breakers ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`vault-breakers wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
