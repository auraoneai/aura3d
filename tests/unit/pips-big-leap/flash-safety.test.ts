import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TURN_COMFORT } from "../../../apps/showcase-pips-big-leap/src/game/turnComfort";
import { SHORT_SMEAR, contrastKept } from "../../../examples/shared/motion-comfort";

/** Pip's follow camera sweeps bright sky, dark trees and grass past the view (13.4 of 15 s flagged on a real GPU). The pass itself is covered by tests/unit/shared/motion-comfort.test.ts. */
describe("flash safety", () => {
  it("runs the motion comfort pass every drawn frame for every player, and releases it with the app", () => {
    const main = readFileSync(new URL("../../../apps/showcase-pips-big-leap/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/new MotionComfort\(/g)).toHaveLength(1);
    expect(main).toMatch(/^const comfort = new MotionComfort\(app, \{ strength: TURN_COMFORT \}\);$/m);
    expect(main.match(/comfort\.update\(/g)).toHaveLength(1);
    expect(main.slice(main.indexOf("onRenderTermination"))).toContain("comfort.dispose();");
  });

  it("keeps the next jump readable in a turn: at most two frames of smear, with a tighter brightness limit instead", () => {
    const { smear, limit } = TURN_COMFORT;
    expect(smear.seconds).toBeLessThanOrEqual(2 / 60);
    expect(smear.longest).toBeLessThanOrEqual(SHORT_SMEAR.smear.longest / 2);
    expect(limit.bright).toBeLessThan(SHORT_SMEAR.limit.bright);
    expect(limit.dark).toBeLessThan(SHORT_SMEAR.limit.dark);
    expect(contrastKept(0.25, TURN_COMFORT)).toBe(1);
  });
});
