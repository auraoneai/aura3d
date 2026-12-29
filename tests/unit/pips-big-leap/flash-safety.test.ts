import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Pip's follow camera sweeps bright sky, dark trees and grass past the view (13.4 of 15 s flagged on a real GPU). The pass itself is covered by tests/unit/shared/motion-comfort.test.ts. */
describe("flash safety", () => {
  it("runs the motion comfort pass every drawn frame for every player, and releases it with the app", () => {
    const main = readFileSync(new URL("../../../apps/showcase-pips-big-leap/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/new MotionComfort\(/g)).toHaveLength(1);
    // The short smear: the player has to read the next platform while the camera turns.
    expect(main).toMatch(/^const comfort = new MotionComfort\(app, \{ strength: SHORT_SMEAR \}\);$/m);
    expect(main.match(/comfort\.update\(/g)).toHaveLength(1);
    expect(main.slice(main.indexOf("onRenderTermination"))).toContain("comfort.dispose();");
  });
});
