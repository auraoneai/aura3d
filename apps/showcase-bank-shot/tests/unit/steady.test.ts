import { describe, expect, it } from "vitest";
import { LAMP_RETURN_SECONDS, createEasedLevel, createLampGate } from "../../src/steady";

describe("bank shot steady lights", () => {
  it("hides the canopy at once and never brings it back for a moment", () => {
    const gate = createLampGate();
    expect(gate(false, 1 / 60)).toBe(true);
    let changes = 0, last = true;
    for (let i = 0; i < 300; i++) {
      const visible = gate(i % 12 < 6, 1 / 60);
      if (visible !== last) changes++;
      last = visible;
    }
    expect(changes).toBe(1);
    expect(last).toBe(false);
    for (let t = 0; t < LAMP_RETURN_SECONDS + 0.05; t += 1 / 60) last = gate(false, 1 / 60);
    expect(last).toBe(true);
  });

  it("holds its state while the game is paused", () => {
    const gate = createLampGate();
    gate(true, 1 / 60);
    for (let i = 0; i < 100; i++) expect(gate(false, 0)).toBe(false);
  });

  it("turns a 10 Hz half-brightness buzz into a ripple under a tenth of the level", () => {
    const ease = createEasedLevel();
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < 600; i++) {
      const v = ease(i % 6 < 3 ? 3.2 : 1.6, 1 / 60);
      if (i > 240) { min = Math.min(min, v); max = Math.max(max, v); }
    }
    expect((max - min) / max).toBeLessThan(0.1);
  });
});
