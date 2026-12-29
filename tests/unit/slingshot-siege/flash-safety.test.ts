import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The follow camera sweeps flags, crates and grass past behind a shot (2 of 15 s flagged on a real GPU). The pass itself is covered by tests/unit/shared/motion-comfort.test.ts. */
describe("flash safety", () => {
  it("runs the motion comfort pass every drawn frame for every player, and releases it with the app", () => {
    const main = readFileSync(new URL("../../../apps/showcase-slingshot-siege/src/main.ts", import.meta.url), "utf8");
    expect(main.match(/new MotionComfort\(app\)/g)).toHaveLength(1);
    expect(main).toMatch(/^const comfort = new MotionComfort\(app\);$/m);
    expect(main.match(/comfort\.update\(/g)).toHaveLength(1);
    expect(main.slice(main.indexOf("onRenderTermination"))).toContain("comfort.dispose();");
  });
});
