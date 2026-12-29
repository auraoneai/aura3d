import { describe, expect, it, vi } from "vitest";
import * as humanoid from "@aura3d/engine/animation";
import { drawnAirborne, driveHeroIdol, preloadRamayanDrivers, resetRamayanAnimators } from "../../../apps/showcase-ramayan/src/art/idolRuntime";
import { EmberbowAutopilot } from "../../../apps/showcase-ramayan/src/autopilot";
import { EmberbowSim, FIXED_DT, IDLE_INPUT } from "../../../apps/showcase-ramayan/src/sim";

describe("the drawn hero", () => {
  it("does not flicker between running and jumping on the valley's slopes", () => {
    const sim = new EmberbowSim(7), pilot = new EmberbowAutopilot(), raw: number[] = [], drawn: number[] = [];
    let air = false, grounded = true;
    for (let i = 0; i < 60 * 33 && sim.act !== "forest"; i++) {
      sim.step(pilot.next(sim));
      if (sim.player.grounded !== grounded) { grounded = sim.player.grounded; raw.push(i); }
      const next = drawnAirborne(air, sim.player, sim.act);
      if (next !== air) { air = next; drawn.push(i); }
    }
    const perSecond = (at: number[]): number => Math.max(0, ...at.map((from) => at.filter((i) => i >= from && i < from + 60).length));
    expect(perSecond(raw)).toBeGreaterThan(15);
    expect(perSecond(drawn)).toBeLessThanOrEqual(6);
  });

  it("still leaves the ground on a jump and lands", () => {
    const sim = new EmberbowSim(7);
    sim.step({ ...IDLE_INPUT, start: true });
    for (let i = 0; i < 10; i++) sim.step(IDLE_INPUT);
    sim.step({ ...IDLE_INPUT, jump: true });
    expect(drawnAirborne(false, sim.player, "valley")).toBe(true);
    let air = true;
    for (let i = 0; i < 90; i++) { sim.step(IDLE_INPUT); air = drawnAirborne(air, sim.player, "valley"); }
    expect(air).toBe(false);
  });

  it("draws the jump at the height of the simulation, without the clip's own rise", async () => {
    const poses: { hipsOffset?: readonly number[] }[] = [];
    const load = vi.spyOn(humanoid, "loadIdolHumanoid").mockResolvedValue({
      map: { hipHeight: 0.9 }, pose: (pose: { hipsOffset?: readonly number[] }) => { poses.push(pose); return {}; }, palmPoints: () => ({ left: [0, 0, 0], right: [0, 0, 0] })
    } as never);
    try {
      await preloadRamayanDrivers();
      resetRamayanAnimators();
      const player = { ...new EmberbowSim(7).player, grounded: false, vy: 5, y: 3 };
      for (let t = 0; t < 1; t += FIXED_DT) driveHeroIdol({ setAnimationPose: () => undefined } as never, player, "valley", [0, 3, 0], 0, t);
    } finally { load.mockRestore(); }
    expect(poses.length).toBeGreaterThan(50);
    expect(Math.max(...poses.map((p) => Math.abs(p.hipsOffset?.[1] ?? 0)))).toBeLessThan(0.1);
  });
});
