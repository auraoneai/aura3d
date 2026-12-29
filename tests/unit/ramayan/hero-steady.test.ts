import { describe, expect, it, vi } from "vitest";
import * as humanoid from "@aura3d/engine/animation";
import { AIM_HOLD_SECONDS, drawnAirborne, driveHeroIdol, preloadRamayanDrivers, resetRamayanAnimators } from "../../../apps/showcase-ramayan/src/art/idolRuntime";
import { EmberbowAutopilot } from "../../../apps/showcase-ramayan/src/autopilot";
import { EmberbowSim, FIXED_DT, IDLE_INPUT } from "../../../apps/showcase-ramayan/src/sim";

/** Drives the hero through `each` with a stand-in skeleton and returns every pose. */
async function posed(run: (drive: (player: EmberbowSim["player"], act: string, t: number) => ReturnType<typeof driveHeroIdol>) => void) {
  const poses: { rotations: Record<string, readonly number[]> }[] = [];
  const load = vi.spyOn(humanoid, "loadIdolHumanoid").mockResolvedValue({
    map: { hipHeight: 0.9 }, pose: (pose: { rotations: Record<string, readonly number[]> }) => { poses.push(pose); return {}; }, palmPoints: () => ({ left: [0, 0, 0], right: [0, 0, 0] })
  } as never);
  try {
    await preloadRamayanDrivers();
    resetRamayanAnimators();
    run((player, act, t) => driveHeroIdol({ setAnimationPose: () => undefined } as never, player, act, [player.x, player.y, player.z], player.bodyYaw, t));
  } finally { load.mockRestore(); }
  return poses;
}
const ARMS = ["spine", "chest", "leftUpperArm", "leftLowerArm", "rightUpperArm", "rightLowerArm"] as const;
const turned = (a: readonly number[], b: readonly number[]): number => 2 * Math.acos(Math.min(1, Math.abs(a.reduce((sum, v, i) => sum + v * b[i]!, 0))));

describe("the drawn hero", () => {
  it("keeps his aim between two arrows: no arm or body joint jerks while he walks and shoots", async () => {
    const steady: number[] = [];
    let shots = 0;
    const poses = await posed((drive) => {
      const sim = new EmberbowSim(7), pilot = new EmberbowAutopilot();
      for (let i = 0, volley = 0, since = 99; i < 60 * 24; i++) {
        const events = sim.step(pilot.next(sim)), { player: p } = sim;
        shots += events.filter((e) => e.kind === "arrowLoose").length;
        // From half a second into a volley, across the steps between its arrows, until it ends.
        since = p.drawing || p.aiming ? 0 : since + 1;
        volley = since <= 3 ? volley + 1 : 0;
        const drawn = drive(p, sim.act, (i + 1) / 60);
        if (volley > 30 && p.grounded && p.speedPlanar > 0.3 && p.speedPlanar < 5.4 && p.meleeTimer <= 0 && p.dodgeTimer <= 0) { expect(drawn!.aiming).toBe(true); steady.push(i); }
      }
    });
    expect(shots).toBeGreaterThan(20);
    expect(steady.length).toBeGreaterThan(300);
    const jerk = steady.filter((i) => steady.includes(i - 1)).map((i) => Math.max(...ARMS.map((role) => turned(poses[i]!.rotations[role]!, poses[i - 1]!.rotations[role]!))));
    expect(Math.max(...jerk)).toBeLessThan(0.16);
  });

  it("lowers the bow when the shooting is over, and at once for a strike", async () => {
    const player = { ...new EmberbowSim(7).player, aiming: true, drawing: true, drawCharge: 1 };
    await posed((drive) => {
      let t = 0;
      const run = (seconds: number, change: Partial<typeof player>): boolean => { let last = false; for (let i = 0; i < Math.round(seconds * 60); i++) last = drive(Object.assign(player, change), "valley", t += 1 / 60)!.aiming; return last; };
      expect(run(0.5, {})).toBe(true);
      expect(run(0.1, { aiming: false, drawing: false, drawCharge: 0 })).toBe(true);
      expect(run(AIM_HOLD_SECONDS, {})).toBe(false);
      expect(run(0.5, { aiming: true })).toBe(true);
      expect(run(1 / 60, { aiming: false, meleeTimer: 0.32 })).toBe(false);
    });
  });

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
