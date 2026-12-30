import { describe, expect, it } from "vitest";
import { GATE_STEP, watch } from "./portraitRun";
import { PORTRAIT_OGRE_CUTOFF, gateStands } from "../../../examples/saiyan-snake-way-port/art/flashSafety";
import { ROLL_SECTIONS } from "../../../examples/saiyan-snake-way-port/sim";
import { STAGE_BOARDS } from "../../../examples/saiyan-snake-way-port/world";

const PHONE = 390 / 844, WIDE = 16 / 9;

/** What real-GPU clips at 390 x 844 failed on, and the gates in the barrel rolls, which failed at 960 x 540 too. */
describe("Serpentine on a phone held upright (flash safety)", () => {
  const phone = watch(PHONE, 100), wide = watch(WIDE, 100);

  it("draws no glow burst between the camera and the runner", () => {
    expect(wide.glowFrames).toBeGreaterThan(300);
    expect(phone.glowFrames).toBe(0);
  });

  it.each([["phone", phone], ["wide", wide]] as const)("raises no gate deep inside a barrel roll, and every other gate (%s)", (_name, run) => {
    const last = Math.max(...run.gates), places = Array.from({ length: last / GATE_STEP }, (_, i) => (i + 1) * GATE_STEP).filter((s) => !STAGE_BOARDS.some((board) => Math.abs(board.s - s) < 30));
    const inRoll = places.filter((s) => ROLL_SECTIONS.some((roll) => s > roll.from + 20 && s < roll.from + roll.len));
    // the three gates of the first roll, which both the phone's and the wide clip failed on
    expect(inRoll).toEqual(expect.arrayContaining([1188, 1242, 1296]));
    expect([...run.gates].sort((x, y) => x - y)).toEqual(places.filter((s) => !inRoll.includes(s)));
    expect(run.gates.size).toBeGreaterThan(40);
    for (const s of places) expect(gateStands(s, ROLL_SECTIONS)).toBe(!inRoll.includes(s));
  });

  it("shows an ogre at full size for as long as it can touch the runner, and drops it before it covers him", () => {
    // reach in sim.ts: 1.7 m and the road covered in one step, at most 0.75 m at 90 m a second
    expect(PORTRAIT_OGRE_CUTOFF).toBeGreaterThan(1.7 + 0.75);
    expect(phone.ogres.sizes).toEqual(new Set([1]));
    expect(phone.ogres.behind).toBeLessThanOrEqual(PORTRAIT_OGRE_CUTOFF);
    expect(phone.ogres.behind).toBeGreaterThan(1.7);
    expect(wide.ogres.behind).toBeGreaterThan(PORTRAIT_OGRE_CUTOFF + 0.5);
  });
});
