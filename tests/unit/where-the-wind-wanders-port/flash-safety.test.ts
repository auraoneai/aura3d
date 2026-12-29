import { describe, expect, it } from "vitest";
import { SAIL_TINT, idolSailsNode } from "../../../examples/where-the-wind-wanders-port/art/idolModels";
import { NEAR_AUTUMN_TINT, tintedLeaves } from "../../../examples/where-the-wind-wanders-port/art/proceduralModels";
import { cachedBotanicalTree } from "../../../examples/where-the-wind-wanders-port/art/wave3Meadow";

const linear = (code: number): number => { const c = code / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luma = ([r, g, b]: readonly number[]): number => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;

/** What the walking camera passes at arm's length by the windmill. */
describe("bellkeeper near scenery", () => {
  it("the sails are tinted linen, at about two thirds of their brightness", () => {
    const node = idolSailsNode("sails", [0, 0, 0], false, false)!.toJSON() as unknown as { children: { materialOverrides?: { color?: string; colorMode?: string }[] }[] };
    expect(node.children[0]!.materialOverrides).toEqual([{ color: SAIL_TINT, colorMode: "multiply" }]);
    const kept = luma([1, 3, 5].map((i) => linear(parseInt(SAIL_TINT.slice(i, i + 2), 16))));
    expect(kept).toBeGreaterThan(0.55);
    expect(kept).toBeLessThan(0.7);
  });

  it("the autumn trees by the path are amber, and the cached gold template is untouched", () => {
    const { leaves } = cachedBotanicalTree("aspen", "autumn", 433), before = Float32Array.from(leaves.colors as ArrayLike<number>), tinted = tintedLeaves(leaves, NEAR_AUTUMN_TINT);
    const mean = (of: ArrayLike<number>): number[] => { const sum = [0, 0, 0]; for (let i = 0; i < of.length; i++) sum[i % 3]! += of[i]!; return sum.map((v) => v / (of.length / 3)); };
    const now = mean(tinted.colors as ArrayLike<number>), old = mean(before);
    expect(luma(now) / luma(old)).toBeGreaterThan(0.6);
    expect(luma(now) / luma(old)).toBeLessThan(0.75);
    expect(now[0]! / now[1]!).toBeGreaterThan(old[0]! / old[1]!);
    expect(Float32Array.from(leaves.colors as ArrayLike<number>)).toEqual(before);
    expect(tinted.positions).toBe(leaves.positions);
  });
});
