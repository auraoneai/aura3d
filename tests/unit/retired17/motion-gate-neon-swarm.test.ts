// PRD §8.1.4: the player drone the route draws (main.ts syncSceneNodes:
// neon-player at player.x/z) passes the motion gate at 60, 120 and 144 Hz and
// moves the same ground per wall-clock second. main.ts onFrame runs
// stepSimulation once per display frame on the frame dt (clamped to
// 1/240..0.05 s), which calls stepPlayer with that dt, so the gate's loop
// stands in for onFrame (one step per frame; stepSeconds 1 ppm under the
// frame so the gate clock's float rounding never yields a 0- or 2-step frame).
// Scripted input: a held diagonal from the arena centre (no fire, no dash),
// 0.4 to 1.3 s, after the move-speed ease-in and before the play-rect clamp.
import { describe, expect, it } from "vitest";
import { createArenaLayout, playRect } from "../../../apps/showcase-neon-swarm/src/gameplay/arena";
import { createPlayerState, createPlayerUpgrades, DEFAULT_PLAYER_TUNING, stepPlayer } from "../../../apps/showcase-neon-swarm/src/gameplay/player";
import { DISPLAY_RATES, WALL_TIME_TOLERANCE, runGateWithTravel, wallTimeRatios, type GateRun } from "./motion-gate-helpers";

const INPUT = { moveX: 0.6, moveZ: -0.8, aimX: 0.6, aimZ: -0.8, firePressed: false, dashPressed: false };

function run(displayHz: number): GateRun & { clamped: boolean } {
  const bounds = playRect(createArenaLayout().bounds);
  const player = createPlayerState();
  player.x = (bounds.minX + bounds.maxX) / 2;
  player.z = (bounds.minZ + bounds.maxZ) / 2;
  const upgrades = createPlayerUpgrades();
  const dt = Math.min(0.05, Math.max(1 / 240, 1 / displayHz));
  let clamped = false;
  const result = runGateWithTravel({
    displayHz,
    seconds: 1.3,
    warmupSeconds: 0.4,
    stepSeconds: (1 / displayHz) * (1 - 1e-6),
    step: () => {
      stepPlayer(player, DEFAULT_PLAYER_TUNING, upgrades, INPUT, dt, bounds);
      if (player.z <= bounds.minZ + 0.6 || player.x >= bounds.maxX - 0.6) clamped = true;
    },
    drawn: () => [player.x, player.z]
  });
  return { ...result, clamped };
}

describe("neon-swarm motion gate", () => {
  for (const displayHz of DISPLAY_RATES) {
    it(`player drone passes at ${displayHz} Hz`, () => {
      const { report, clamped } = run(displayHz);
      console.log(`neon-swarm ${displayHz}Hz still=${report.stillFraction.toFixed(3)} cv=${report.cv.toFixed(3)}`);
      expect(clamped).toBe(false);
      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
    });
  }

  it("moves the same distance per wall-clock second at 60, 120 and 144 Hz", () => {
    const { r120, r144, travel60 } = wallTimeRatios(run);
    console.log(`neon-swarm wall-time travel60=${travel60.toFixed(4)} ratio120=${r120.toFixed(4)} ratio144=${r144.toFixed(4)}`);
    expect(travel60).toBeGreaterThan(0);
    expect(Math.abs(r120 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
    expect(Math.abs(r144 - 1)).toBeLessThan(WALL_TIME_TOLERANCE);
  });
});
