import { describe, expect, it } from "vitest";
import { DEBRIS_LIMIT } from "../../../examples/shared/road-fx";
import { BLOCKS_PER_BREAK, BLOCK_LUMINANCE, BLOCK_SIZE, WallBreaks, breaksNode, roadBright } from "../../../apps/showcase-shape-shift-sprint/src/breaks";
import { SHAPE_LINEAR } from "../../../apps/showcase-shape-shift-sprint/src/look";
import { ROAD_DIMS, WALL_DIMS } from "../../../apps/showcase-shape-shift-sprint/src/meshes";
import { RIM_NEAR, RIM_NEAR_PASS, RIM_OWN, portalHeight, rimNear, rimPassing } from "../../../apps/showcase-shape-shift-sprint/src/world";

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

  it("near the runner the rims are still plainly red, gold and blue, and the runner's own shape is the strongest", () => {
    const light = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    // share of the light in each channel, so brightness does not count
    const hue = (c: readonly number[]): number[] => c.map((v) => v / (c[0]! + c[1]! + c[2]!)), apart = (p: readonly number[], q: readonly number[]): number => Math.hypot(...hue(p).map((v, k) => v - hue(q)[k]!));
    for (const rims of [RIM_NEAR, RIM_OWN]) {
      for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) expect(apart(rims[p]!, rims[q]!)).toBeGreaterThan(0.2); // 0.03 to 0.07 when they were near cream
      for (const c of rims) expect(hue(c)[0]).toBeLessThan(0.7); // below the saturated-red flash limit
    }
    RIM_OWN.forEach((c, i) => {
      expect(light(c)).toBeLessThan(light(RIM_NEAR[i]!) - 0.25);
      if (i !== 1) expect(apart(c, [1, 1, 1])).toBeGreaterThan(apart(RIM_NEAR[i]!, [1, 1, 1]) * 1.2); // gold is already at full strength
    });
  });

  it("blocks are large enough to notice from the chase camera", () => {
    expect(BLOCK_SIZE[0]).toBeGreaterThanOrEqual(0.4);
    expect(BLOCK_SIZE[1]).toBeLessThan(WALL_DIMS.cellWidth / 3);
  });

  it("every shape keeps its outline until it is too late to change lanes, not only the runner's own", () => {
    // 4.5 m is under 0.2 s at top speed
    for (const z of [-20, -13, -9, -5.5, -4.5]) expect(rimPassing(z)).toBe(0);
    expect(rimPassing(-2.5)).toBe(1);
    const light = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!, blue = (c: readonly number[]): number => c[2]! / (c[0]! + c[1]! + c[2]!);
    // the triangle that vanished: a third darker than it was, and plainly blue
    expect(light(RIM_NEAR[2]!)).toBeLessThan(light(RIM_NEAR_PASS[2]!) * 0.7);
    expect(blue(RIM_NEAR[2]!)).toBeGreaterThan(0.5);
    expect(blue(RIM_NEAR_PASS[2]!)).toBeLessThan(0.46);
  });

  it("rims are dark while the runner picks a lane and pale before they sweep by; pedestals are flat by then", () => {
    expect(rimNear(-14)).toBe(0);
    expect(rimNear(-6)).toBe(1);
    expect(portalHeight(-26)).toBe(1);
    expect(portalHeight(-18)).toBeLessThan(0.01);
  });
});
