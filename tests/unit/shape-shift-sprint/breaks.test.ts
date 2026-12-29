import { describe, expect, it } from "vitest";
import { DEBRIS_LIMIT } from "../../../examples/shared/road-fx";
import { WallBreaks } from "../../../apps/showcase-shape-shift-sprint/src/breaks";

const node = { setInstanceMatrices: () => undefined, setVisible: () => undefined };

describe("shape shift sprint breaking walls", () => {
  it("a passed cell keeps its opening clear, a crashed one does not, and both stay inside the budget", () => {
    const breaks = new WallBreaks("full", () => node, () => false);
    const passed = breaks.cell(0, 0, 1, 20, true), crashed = breaks.cell(0, 0, 1, 20, false);
    expect(passed).toBeGreaterThan(8);
    expect(crashed).toBeGreaterThan(passed);
    for (let i = 0; i < 20; i++) breaks.cell(0, 0, 0, 20, false);
    expect(breaks.pieces.debris.live).toBeLessThanOrEqual(DEBRIS_LIMIT.full);
    breaks.pieces.clear();
    expect(breaks.pieces.debris.live).toBe(0);
  });

  it("the low tier throws nothing, so its walls sink into the road as before", () => {
    const breaks = new WallBreaks("minimal", () => node, () => false);
    expect(breaks.on).toBe(false);
    expect(breaks.cell(0, 0, 0, 20, true)).toBe(0);
  });
});
