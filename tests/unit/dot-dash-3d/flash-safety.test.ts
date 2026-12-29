import { describe, expect, it } from "vitest";
import { ARCADE } from "../../../apps/showcase-dot-dash-3d/src/game/look";
import { VFX_KINDS, vfxPack } from "../../../apps/showcase-dot-dash-3d/src/game/vfx";
import { PULSE_HZ, sentryColor } from "../../../apps/showcase-dot-dash-3d/src/game/world";

/** The default settings must be safe (WCAG 2.3.1: at most three flashes in any second), not only "reduced flash". */
describe("Glint Courier flash safety on default settings", () => {
  it("keeps every board pulse at 2 Hz or less", () => {
    for (const [name, hz] of Object.entries(PULSE_HZ)) {
      expect(hz, name).toBeGreaterThan(0);
      expect(hz, name).toBeLessThanOrEqual(2);
    }
  });

  it("blinks an ending surge at most twice in any second", () => {
    for (let start = 0; start < 2; start += 0.05) {
      let toWhite = 0;
      let last = sentryColor("blitz", 1, true, start, false);
      for (let f = 1; f <= 60; f++) {
        const now = sentryColor("blitz", 1, true, start + f / 60, false);
        if (now !== last && now === ARCADE.frightenedFlash) toWhite++;
        last = now;
      }
      expect(toWhite).toBeLessThanOrEqual(2);
    }
  });

  it("lights the board once per effect: no strobing light layers", () => {
    const pack = vfxPack({ reducedMotion: false, reducedFlash: false });
    for (const kind of Object.values(VFX_KINDS)) expect(pack[kind].layers.filter((l) => l.type === "light"), kind).toHaveLength(1);
  });
});
