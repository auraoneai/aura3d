// PRD §8.1.4: the fighter the aura clash route draws (v2/boot.ts
// processAuraClashFrame: P2 node at latestSnapshot.opponent.position, from
// kit.update(sdt) once per display frame) passes the motion gate at 60, 120
// and 144 Hz and moves the same ground per wall-clock second. The gate's loop
// stands in for onFrame (one step per frame; stepSeconds 1 ppm under the
// frame so the gate clock's float rounding never yields a 0- or 2-step frame).
// The route's kit options (opponentAi on, 6.8 m stage); no player input, so
// the AI opponent walks in at 1.7 m/s from x = 1.25 until it stops 1.05 m
// short of the player (x = -0.2, after 0.85 s). Window: 0.1 to 0.8 s of
// that approach.
import { describe, expect, it } from "vitest";
import { createFightingGameKit } from "@aura3d/engine";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

function run(displayHz: number): GateRun & { closed: boolean } {
  const kit = createFightingGameKit({ playerId: "p1", opponentId: "p2", opponentAi: true, stage: { width: 6.8 }, autoListen: false, random: () => 0.5 });
  let snapshot = kit.snapshot();
  const result = runGateWithTravel({
    displayHz,
    seconds: 0.8,
    warmupSeconds: 0.1,
    stepSeconds: (1 / displayHz) * (1 - 1e-6),
    step: () => { snapshot = kit.update(1 / displayHz); },
    drawn: () => [snapshot.opponent.position[0], snapshot.opponent.position[2]]
  });
  const gap = Math.abs(snapshot.player.position[0] - snapshot.opponent.position[0]);
  return { ...result, closed: gap <= 1.05 };
}

describe("aura-clash-showcase motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`approaching fighter passes at ${displayHz} Hz`, () => {
      const { report, closed } = run(displayHz);
      console.log(`aura-clash-showcase ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(closed).toBe(false);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`aura-clash-showcase wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
