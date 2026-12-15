import { expect, it } from "vitest";
import { resolveLocalShadowSettings } from "../../../packages/engine/src/agent-api/compiler/localShadowSettings";
import { localShadowFilter, sunShadowFilter } from "../../../packages/rendering/src/shadows/ReceiverFilter";
import { localFilterGlsl, localFilterWgsl } from "../../../packages/rendering/src/program/chunks/local_filter";

it("encodes hard, legacy, cheap and quality per-light settings without changing bias bits", () => {
  expect(localShadowFilter()).toMatchObject({ code: 0, taps: 4 });
  expect(localShadowFilter({ filter: "hard", softness: 8 })).toMatchObject({ code: 1, taps: 1 });
  expect(localShadowFilter({ filter: "pcss" })).toMatchObject({ fallback: "local-pcss-to-pcf" });
  for (const softness of [0, 1, 2, 4, 8, 10]) {
    for (const filterQuality of ["economy", "quality"] as const) {
      const options = resolveLocalShadowSettings({ softness, filterQuality, filter: "pcf" });
      const resolved = localShadowFilter(options);
      const flags = Math.fround(4 * resolved.code + 3);
      expect(flags % 4).toBe(3);
      const code = Math.floor(flags / 4);
      expect(Math.floor(code / 2) / 256).toBe(Math.min(8, softness));
      expect(resolved.taps).toBe(!softness ? 1 : filterQuality === "quality" ? 25 : 9);
    }
  }
  expect(() => resolveLocalShadowSettings({ softness: NaN })).toThrow(/SHADOW_SOFTNESS_INVALID/);
});

it("bounds the grid to each individual atlas face before nearest comparison on both backends", () => {
  for (const src of [localFilterGlsl("legacy", "nearest"), localFilterWgsl("generated", "texelSize")]) {
    expect(src).toContain("rect.xy + 0.5 * texel, rect.xy + rect.zw - 0.5 * texel");
    expect(src).toContain("floor(tap / texel)");
    expect(src).toContain("code == 1");
  }
});

it("reports fixed and PCSS costs, including quality caps and fallback receivers", () => {
  expect(sunShadowFilter({ filter: "pcf", filterQuality: "quality", pcfTapTier: 16 })).toMatchObject({ taps: 16 });
  expect(sunShadowFilter({ filter: "pcss", softness: 0, contactHardening: { lightSize: 0.1 } }))
    .toEqual({ filter: "hard", taps: 1, radius: 0 });
  expect(sunShadowFilter({ filter: "pcss", filterQuality: "economy", contactHardening: { lightSize: 0.1, economy: true, maxRadiusTexels: 4 } }))
    .toMatchObject({ taps: 24, blockerTaps: 8, fallbackTaps: 9, maxRadius: 4, fallbackReceivers: ["classic", "custom", "shadow-catcher"] });
});
