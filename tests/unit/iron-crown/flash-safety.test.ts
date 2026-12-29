import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STRIKE_RING } from "../../../apps/showcase-iron-crown/src/game/colosseumVisuals";

/** Hits shake the ring lines and trophy cases, and lit rings spread over the floor (5.3 of 15 s flagged on a real GPU). The pass itself is covered by tests/unit/shared/motion-comfort.test.ts. */
describe("flash safety", () => {
  it("runs the motion comfort pass every drawn frame for every player, and releases it with the app", () => {
    const main = readFileSync(new URL("../../../apps/showcase-iron-crown/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/new MotionComfort\(app\)/g)).toHaveLength(1);
    expect(main).toMatch(/^const comfort = new MotionComfort\(app\);$/m);
    expect(main.match(/comfort\.update\(/g)).toHaveLength(1);
    expect(main.slice(main.indexOf("onRenderTermination"))).toContain("comfort.dispose();");
  });

  it("keeps strike rings dimmer and smaller than a floor-wide flash", () => {
    const linear = (hex: string) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    for (const { radius, tint } of Object.values(STRIKE_RING)) {
      const [r, g, b] = linear(tint);
      expect(0.2126 * r! + 0.7152 * g! + 0.0722 * b!).toBeLessThan(0.25);
      expect(radius).toBeLessThanOrEqual(3.5);
    }
  });

  it("scales the hit rim from the venue's own back light instead of adding a fixed burst", () => {
    const main = readFileSync(new URL("../../../apps/showcase-iron-crown/src/main.ts", import.meta.url), "utf8");
    expect(main).toContain("intensity: baseRim * (1 + 0.25 * rimIntensity)");
  });
});
