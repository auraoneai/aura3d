import { describe, expect, it } from "vitest";
import { parseAuraColor } from "../../../packages/engine/src/agent-api/color";
import { InstancedPBRMaterial } from "../../../packages/rendering/src/InstancedPBRMaterial";
import { InstancedUnlitMaterial } from "../../../packages/rendering/src/InstancedUnlitMaterial";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { SkinnedLitMaterial } from "../../../packages/rendering/src/SkinnedLitMaterial";
import { outputFragmentGlsl, TONE_MAPPING_OPERATORS_GLSL } from "../../../packages/rendering/src/output/ToneMappingOperators.glsl";
import { createOutputWgsl } from "../../../packages/rendering/src/output/ToneMappingOperators.wgsl";
import { hasWideGamutColor } from "../../../packages/rendering/src/wideGamutColor";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";

const WIDE = ["color(display-p3 1 0 0)", "color(display-p3 0 1 0)", "color(display-p3 0 0 1)", "color(rec2020 1 0 0)", "color(rec2020 0 1 0)", "color(rec2020 0 0 1)"];

describe("materials keep colours outside sRGB", () => {
  it.each(WIDE)("%s reaches base and emissive colour unclipped", (css) => {
    const color = parseAuraColor(css) as readonly [number, number, number, number];
    expect(color.slice(0, 3).some((channel) => channel < 0 || channel > 1)).toBe(true);
    expect(new UnlitMaterial({ color }).color.map((v) => +v.toFixed(5))).toEqual(color.map((v) => +v.toFixed(5)));
    const emissiveColor = [color[0], color[1], color[2]] as const;
    for (const make of [() => new PBRMaterial({ baseColor: color, emissiveColor }), () => new InstancedPBRMaterial({ baseColor: color, emissiveColor }), () => new SkinnedLitMaterial({ baseColor: color, emissiveColor }),
      () => new InstancedUnlitMaterial({ color })]) expect(make).not.toThrow();
  });

  it("still rejects values no display colour has, bad alpha and wrong lengths", () => {
    for (const color of [[2, 0, 0, 1], [0, -1, 0, 1], [Number.NaN, 0, 0, 1], [1, 0, 0, 1.2], [1, 0, 0, -0.1], [1, 0, 0]] as never[]) {
      expect(() => new UnlitMaterial({ color })).toThrow(/color/);
      expect(() => new PBRMaterial({ baseColor: color })).toThrow(/baseColor/);
    }
    expect(() => new PBRMaterial({ emissiveColor: [4, 0, 0] })).toThrow(/emissiveColor/);
    expect(() => new PBRMaterial({ emissiveColor: [1, 0] as never })).toThrow(/emissiveColor/);
  });
});

describe("shading and output keep them", () => {
  it("only a colour with a negative linear component selects the wide-gamut program variant", () => {
    const at = (color: readonly [number, number, number, number]) => hasWideGamutColor(new UnlitMaterial({ color }));
    expect([at([1, 0, 0, 1]), at([0, 0, 0, 1]), at([1.2, -0.04, -0.02, 1])]).toEqual([false, false, true]);
    expect(hasWideGamutColor(new PBRMaterial({ emissiveColor: [-0.2, 1, 0] }))).toBe(true);
    expect(hasWideGamutColor(new PBRMaterial({}))).toBe(false);
  });

  it("AgX runs in one working space on both canvases, and the sRGB variant's text is unchanged", () => {
    const options = { toneMapping: "agx", backgroundCoverage: false, overlay: false };
    const p3 = outputFragmentGlsl({ ...options, outputColorSpace: "display-p3" }), srgb = outputFragmentGlsl(options);
    expect(srgb).toContain(TONE_MAPPING_OPERATORS_GLSL);
    expect(p3).not.toContain("vec3 inset = a3dToneRows(p3,");
    const wgsl = createOutputWgsl({ ...options, outputColorSpace: "display-p3" }).webgpu.fragment;
    expect(wgsl).toContain("let inset = a3dRows(wide,");
  });
});
