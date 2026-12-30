import { describe, expect, it } from "vitest";
import { GATE_STEP, watch } from "./portraitRun";
import { PORTRAIT_OGRE_CUTOFF, gateStands } from "../../../examples/saiyan-snake-way-port/art/flashSafety";
import { ROLL_SECTIONS } from "../../../examples/saiyan-snake-way-port/sim";

const PHONE = 390 / 844, WIDE = 16 / 9;

/** What a real-GPU clip at 390 x 844 failed on. In 16:9 nothing changes: that is the control in every test. */
describe("Serpentine on a phone held upright (flash safety)", () => {
  const phone = watch(PHONE, 100), wide = watch(WIDE, 100);

  it("draws no glow burst between the camera and the runner", () => {
    expect(wide.glowFrames).toBeGreaterThan(300);
    expect(phone.glowFrames).toBe(0);
  });

  it("raises no gate inside a barrel roll, and keeps every other gate", () => {
    const inRoll = (s: number): boolean => !gateStands(s, true, ROLL_SECTIONS);
    const lost = [...wide.gates].filter((s) => !phone.gates.has(s));
    expect([...wide.gates].filter(inRoll).length).toBeGreaterThan(3);
    expect([...phone.gates].filter(inRoll)).toEqual([]);
    expect(lost.length).toBeGreaterThan(3);
    expect(lost.every(inRoll)).toBe(true);
    // the three gates of the recorded clip
    for (const s of [1188, 1242, 1296]) { expect(s % GATE_STEP).toBe(0); expect(gateStands(s, true, ROLL_SECTIONS)).toBe(false); expect(gateStands(s, false, ROLL_SECTIONS)).toBe(true); }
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
