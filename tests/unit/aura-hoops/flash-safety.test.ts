import { describe, expect, it } from "vitest";
import { agxToneMapping } from "../../../packages/rendering/src/post/ToneOperators";
import { BOARD_GLOW, RIM_SPARK_GLOW, SCORE_GLOW } from "../../../apps/showcase-aura-hoops-3d/src/diegetic";
import { dualSwishNetSpec } from "../../../apps/showcase-aura-hoops-3d/src/hoopsShaders";

/** Rucker's night sky as measured in a captured frame (1, 37, 89), and how much brighter the panel was drawn than AgX alone predicts. */
const SKY = 0.02, CAPTURE_GAIN = 1.2;
const linear = (hex: string): number[] => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const shown = (rgb: readonly number[], gain: number): number => {
  const [r, g, b] = agxToneMapping(rgb.map((v) => v * gain) as unknown as readonly [number, number, number], 0.98);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe("Aura Hoops flash safety behind the Rucker basket", () => {
  it("keeps the big board within one flash step (0.1) of the night sky, with a margin", () => {
    expect(shown(linear(BOARD_GLOW.color), BOARD_GLOW.intensity) * CAPTURE_GAIN - SKY).toBeLessThan(0.08);
  });

  it("still lets the score stand out from the board", () => {
    expect(shown(linear(SCORE_GLOW.color), SCORE_GLOW.intensity)).toBeGreaterThan(3 * shown(linear(BOARD_GLOW.color), BOARD_GLOW.intensity));
  });

  it("does not light the net up on a swish", () => {
    const spec = dualSwishNetSpec(true);
    for (const source of [spec.glsl!.fragment, spec.wgsl!.fragment]) {
      expect(Number(source!.match(/swishState\.x \* ([\d.]+)\);/)![1])).toBeLessThanOrEqual(0.05);
    }
    expect(RIM_SPARK_GLOW).toBeLessThanOrEqual(0.5);
  });
});
