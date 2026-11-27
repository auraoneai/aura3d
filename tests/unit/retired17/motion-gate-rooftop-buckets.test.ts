// PRD §8.1.4: the ball the route draws in flight (main.ts syncNodes:
// ballNode at drawnBallPosition(ballState) after stepBall, the solver pose
// interpolated between 1/60 steps) over the real Rapier hoop world
// passes the motion gate at 60, 120 and 144 Hz. stepBall runs once per display
// frame with the frame dt (main.ts onFrame -> stepGame(dt)) and advances the
// solver in exact 1/60 steps from an internal accumulator, so the gate's loop
// stands in for onFrame (one step per frame; stepSeconds 1 ppm under the frame
// so the gate clock's float rounding never yields a 0- or 2-step frame).
// Window: a sweet-power free throw from release to just before the rim
// (the arc is smooth free flight; rim and board contacts change speed by design).
import { describe, expect, it } from "vitest";
import { COURT_SPOTS } from "../../../apps/showcase-rooftop-buckets/src/gameplay/court";
import { initialHoopState } from "../../../apps/showcase-rooftop-buckets/src/gameplay/rim";
import { calculateLaunchVelocity, createBallAtSpot, drawnBallPosition, stepBall, type BallState } from "../../../apps/showcase-rooftop-buckets/src/gameplay/shot";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

/** One sweet free throw through the gate; `axes` picks the drawn components the gate measures. */
function runFreeThrow(displayHz: number, axes: "xyz" | "xz"): GateRun & { contact: boolean } {
  const spot = COURT_SPOTS[1]!;
  const hoop = initialHoopState(1);
  const vel = calculateLaunchVelocity(spot, spot.sweetPower, 0, hoop);
  let ball: BallState = { ...createBallAtSpot(spot, false), vx: vel.vx, vy: vel.vy, vz: vel.vz, inFlight: true, settled: false, flightTimer: 0 };
  let contact = false;
  const result = runGateWithTravel({
    displayHz,
    seconds: 0.75,
    warmupSeconds: 0.05,
    stepSeconds: (1 / displayHz) * (1 - 1e-6),
    step: () => {
      ball = stepBall(ball, hoop, 1 / displayHz).ball;
      if (ball.hitRim || ball.hitBoard || ball.hasScored) contact = true;
    },
    drawn: () => {
      if (!ball.inFlight) return [];
      const [x, y, z] = drawnBallPosition(ball);
      return axes === "xyz" ? [x, y, z] : [x, z];
    }
  });
  return { ...result, contact };
}

describe("rooftop-buckets motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`ball in flight passes at ${displayHz} Hz`, () => {
      // Still frames on the full drawn position: a frame with no solver step must not freeze the ball.
      const full = runFreeThrow(displayHz, "xyz");
      expect(full.contact).toBe(false);
      expect(full.report.failures.filter((f) => f.startsWith("still"))).toEqual([]);
      // Evenness on x/z only. The vertical is ballistic by design (gravity slows the ball
      // to the apex, CV 0.27 even at 60 Hz before any change), so summing y into the
      // displacement measures physics, not stepping. Stepping artefacts (still or doubled
      // frames) show on every axis, so x/z still catches them.
      const { report, contact } = runFreeThrow(displayHz, "xz");
      console.log(`rooftop ${displayHz}Hz xyz still=${full.report.stillFraction.toFixed(3)} cv=${full.report.cv.toFixed(3)} | xz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)} frames=${report.frames} contact=${contact}`);
      expect(contact).toBe(false);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios((hz) => runFreeThrow(hz, "xyz"));
    console.log(`rooftop-buckets wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
