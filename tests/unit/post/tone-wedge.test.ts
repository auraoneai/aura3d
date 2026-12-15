import { expect, it } from "vitest";
import { applyToneOperator, POST_TONE_OPERATORS, type AuraToneOperator } from "../../../packages/rendering/src/post/ToneOperators";
import { ldrFragmentSource, ldrVariantKey } from "../../../packages/rendering/src/webgl2/LdrPostprocessShader";

// On the grey axis the coupled transforms reduce to scalar equations within matrix rounding.
function wedgeReference(operator: AuraToneOperator, x: number): number {
  switch (operator) {
    case "none":
    case "linear": return Math.min(1, x);
    case "reinhard": return x / (1 + x);
    case "cineon": {
      const t = Math.max(0, x - 0.004);
      return ((6.2 * t ** 2 + 0.5 * t) / (6.2 * t ** 2 + 1.7 * t + 0.06)) ** 2.2;
    }
    case "neutral": return x < 0.08 ? 6.25 * x ** 2 : x < 0.8 ? x - 0.04 : 1 - 0.0576 / (x - 0.56);
    case "aces": {
      const t = x / 0.6;
      return (t ** 2 + 0.0245786 * t - 0.000090537) / (0.983729 * t ** 2 + 0.432951 * t + 0.238081);
    }
    case "agx": {
      const t = Math.min(1, Math.max(0, (Math.log2(x) + 12.47393) / 16.499999));
      const v = 15.5 * t ** 6 - 40.14 * t ** 5 + 31.96 * t ** 4 - 6.868 * t ** 3 + 0.4298 * t ** 2 + 0.1191 * t - 0.00232;
      return Math.max(0, v) ** 2.2;
    }
  }
}

it("resolves six operators across sixteen stops and gives Cineon its own fused WebGL program", () => {
  const encode = (value: number) => {
    const x = Math.max(0, Math.min(1, value));
    return x < 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  };
  for (const operator of POST_TONE_OPERATORS) for (let stop = -8; stop <= 8; stop++) {
    const x = 0.18 * 2 ** stop;
    const reference = encode(wedgeReference(operator, x * 1.5));
    for (const output of applyToneOperator(operator, [x, x, x], 1.5)) {
      expect(Math.abs(encode(output) - reference)).toBeLessThanOrEqual(2 / 255);
    }
  }
  const variant = { operator: 8, toneMapping: true, inputSrgb: false, outputSrgb: true, grade: false, sharpening: false, fxaa: false };
  expect(ldrVariantKey(variant)).not.toBe(ldrVariantKey({ ...variant, operator: 7 }));
  expect(ldrFragmentSource(variant)).toContain("#define LDR_OP 8");
});
