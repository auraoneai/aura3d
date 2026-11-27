// PRD §8.1.4: the courier pod the route draws (drawnPodPosition over the real
// coast, fed the way main.ts stepSimulation feeds it: one frame of dt sliced
// into FIXED_DT or FIXED_DT/8 quanta) passes the motion gate at 60, 120 and
// 144 Hz, with and without time warp. The pod coasts in 1/120 s quanta and
// carries the leftover, so at 144 Hz without warp a frame often runs none;
// drawing the latest quantum showed 16.5% still frames and CV 0.48 there.
//
// This route steps once per display frame on frame time and does its fixed
// stepping inside the pod, so the gate's loop stands in for onFrame: one step
// per frame. stepSeconds sits 1 ppm under the frame so float rounding in the
// gate clock never gives a frame 0 or 2 steps (it would take 1e6 frames to
// drift one extra step); the frame dt handed to the route is the exact frame.
import { describe, expect, it } from "vitest";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios } from "./motion-gate-helpers";
import { CONTRACTS, WELL_BODIES } from "../../../apps/showcase-gravity-post/src/gameplay/contracts";
import { CANONICAL_DRAGS, launchFromDrag } from "../../../apps/showcase-gravity-post/src/gameplay/dispatch";
import { createPodRuntime, drawnPodPosition, launch, resetPodForContract, TIME_WARP_MULTIPLIER, updateCoast } from "../../../apps/showcase-gravity-post/src/gameplay/pod";
import { FIXED_DT } from "../../../apps/showcase-gravity-post/src/gameplay/wells";

function gate(displayHz: number, warp: boolean, seconds: number, warmupSeconds: number) {
  const contract = CONTRACTS[0]!;
  const pod = createPodRuntime(contract.originStationId, contract.tuning.strengthScale);
  resetPodForContract(pod, contract);
  const shot = launchFromDrag(CANONICAL_DRAGS[0]!.dx, CANONICAL_DRAGS[0]!.dy)!;
  launch(pod, shot.dir, shot.speed);
  const result = runGateWithTravel({
    displayHz,
    seconds,
    warmupSeconds,
    stepSeconds: (1 / displayHz) * (1 - 1e-6),
    step: () => {
      let remaining = 1 / displayHz;
      const quantum = warp ? FIXED_DT / TIME_WARP_MULTIPLIER : FIXED_DT;
      while (remaining > 1e-9 && pod.state === "coasting") {
        const slice = Math.min(remaining, quantum);
        remaining -= slice;
        updateCoast({ pod, contract, bodies: WELL_BODIES, dt: slice, warpActive: warp });
      }
    },
    drawn: () => drawnPodPosition(pod)
  });
  return { ...result, coasting: pod.state === "coasting" };
}

// Plain coast: 0.1 to 4 s. Warp (8x sim time): the first 0.6 s is the pod
// whipping through the origin and destination wells (1.55 down to 0.87 m/s
// in real time, CV 0.24 even drawn raw at 60 Hz); the gate measures the
// 0.6 to 1.25 s run-in that follows.
const SCENARIOS = [["plain", (hz: number) => gate(hz, false, 4, 0.1)], ["warp", (hz: number) => gate(hz, true, 1.25, 0.6)]] as const;

describe("gravity-post motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`pod drawn between coast quanta passes at ${displayHz} Hz`, () => {
      for (const [name, run] of SCENARIOS) {
        const { report, coasting } = run(displayHz);
        console.log(`gravity-post ${name} ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
        expect(coasting).toBe(true);
        expect(report.failures).toEqual([]);
        expect(report.passed).toBe(true);
      }
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    for (const [name, run] of SCENARIOS) {
      const { r120, r144, travel60 } = wallTimeRatios(run);
      console.log(`gravity-post ${name} wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
      expect(travel60).toBeGreaterThan(0);
      expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
      expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    }
  });
});
