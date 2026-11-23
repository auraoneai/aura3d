import { describe, expect, it } from "vitest";
import { createAutoplayHarness } from "@aura3d/engine/game";
import { AUTOPLAY_RESULTS_SECONDS, EmberbowAutopilot } from "../../../apps/showcase-ramayan/src/autopilot";
import { EmberbowSim, FIXED_DT, IDLE_INPUT, type GameInput } from "../../../apps/showcase-ramayan/src/sim";

describe("ramayan 4-act autopilot", () => {
  it("completes all four acts (Valley -> Shadow Wood Boss -> Sunset Crag -> Sky-Flight -> Victory) and restarts cleanly", () => {
    const sim = new EmberbowSim(20261122);
    const pilot = new EmberbowAutopilot();
    let restarts = 0;

    const harness = createAutoplayHarness<GameInput>({
      enabled: true,
      restartDelay: AUTOPLAY_RESULTS_SECONDS,
      idle: IDLE_INPUT,
      bot: { step: () => pilot.next(sim) },
      isFinished: () => sim.phase === "victory" || sim.phase === "defeat",
      onRestart: () => {
        restarts++;
        sim.reset(20261122);
        sim.phase = "playing";
        pilot.reset();
      }
    });

    const visitedActs = new Set<string>();
    let sawVictory = false;
    let victoryStats = { hearthsLit: 0, campsFreed: 0, foesFelled: 0 };

    // Simulate up to 6 minutes of game time at 60 Hz (21,600 steps)
    for (let i = 0; i < 21600; i++) {
      visitedActs.add(sim.act);
      const input = harness.step(FIXED_DT) ?? IDLE_INPUT;
      sim.step(input);
      harness.tick(FIXED_DT);
      if (sim.phase === "victory" && !sawVictory) {
        sawVictory = true;
        victoryStats = {
          hearthsLit: sim.metrics.hearthsLit,
          campsFreed: sim.flightCampsFreed,
          foesFelled: sim.metrics.foesFelled
        };
      }
      if (restarts >= 1) break;
    }

    expect(visitedActs.has("valley")).toBe(true);
    expect(visitedActs.has("forest")).toBe(true);
    expect(visitedActs.has("crag")).toBe(true);
    expect(visitedActs.has("flight")).toBe(true);
    expect(sawVictory).toBe(true);
    expect(victoryStats.hearthsLit).toBe(3);
    expect(victoryStats.campsFreed).toBe(5);
    expect(victoryStats.foesFelled).toBeGreaterThanOrEqual(20);
    expect(restarts).toBe(1);
    expect(sim.phase).toBe("playing");
    expect(sim.act).toBe("valley");
  }, 20_000);
});
