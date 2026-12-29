import { describe, expect, it } from "vitest";
import { DEBRIS_LIMIT } from "../../../examples/shared/road-fx";
import { BLOCKS_PER_BREAK, BLOCK_LUMINANCE, WallBreaks, breaksNode, roadBright } from "../../../apps/showcase-shape-shift-sprint/src/breaks";
import { SHAPE_LINEAR } from "../../../apps/showcase-shape-shift-sprint/src/look";
import { ROAD_DIMS } from "../../../apps/showcase-shape-shift-sprint/src/meshes";
import { portalHeight, rimNear } from "../../../apps/showcase-shape-shift-sprint/src/world";

const make = (tier: "full" | "small" | "minimal") => {
  let latest = new Float32Array(0);
  const node = { setInstanceMatrices: (m: Float32Array) => { latest = m.slice(); }, setVisible: () => undefined };
  return { breaks: new WallBreaks(tier, () => node, () => false), x: () => Array.from({ length: BLOCKS_PER_BREAK }, (_, i) => latest[i * 16 + 12]!) };
};

describe("shape shift sprint breaking walls", () => {
  it("throws few blocks to both sides; they settle on the road's edges, not in the middle", () => {
    const { breaks, x } = make("full");
    expect(breaks.cell(0, 0, 1, 20)).toBe(BLOCKS_PER_BREAK);
    let travelled = 0;
    for (let i = 0; i < 40; i++) breaks.pieces.step(1 / 60, travelled += 20 / 60);
    const places = x();
    expect(places.filter((v) => v < 0).length).toBe(BLOCKS_PER_BREAK / 2);
    for (const v of places) { expect(Math.abs(v)).toBeGreaterThan(1.2); expect(Math.abs(v)).toBeLessThan(ROAD_DIMS.width / 2); }
  });

  it("does not throw again while blocks still fly, and throws nothing on the low tier", () => {
    const { breaks } = make("full");
    breaks.cell(0, 0, 0, 20);
    expect(breaks.cell(0, 0, 0, 20)).toBe(0);
    for (let i = 0; i < 240; i++) breaks.pieces.step(1 / 60, 0);
    expect(breaks.cell(0, 0, 0, 20)).toBeGreaterThan(0);
    expect(breaks.pieces.debris.live).toBeLessThanOrEqual(DEBRIS_LIMIT.full);
    breaks.pieces.clear();
    expect(breaks.pieces.debris.live).toBe(0);
    expect(make("minimal").breaks.cell(0, 0, 0, 20)).toBe(0);
  });

  it("blocks are as bright as the road and cast no shadow", () => {
    for (const c of SHAPE_LINEAR) {
      const [r, g, b] = roadBright(c as readonly [number, number, number]);
      expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(BLOCK_LUMINANCE, 5);
    }
    expect(breaksNode("full").castShadow).toBe(false);
  });

  it("rims are dark while the runner picks a lane and pale before they sweep by; pedestals are flat by then", () => {
    expect(rimNear(-14)).toBe(0);
    expect(rimNear(-6)).toBe(1);
    expect(portalHeight(-13)).toBe(1);
    expect(portalHeight(-7)).toBeLessThan(0.01);
  });
});
