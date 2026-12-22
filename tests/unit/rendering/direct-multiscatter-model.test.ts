// N3 garden saturation follow-up: the direct multiple-scattering lobe colour is chosen per device; only the plain look
// path selects Kulla-Conty, so every other app keeps the single-mean-Fresnel lobe (uniform 0, the WebGL default).
import { describe, expect, it } from "vitest";
import { DIRECT_MULTISCATTER_UNIFORM, directMultiscatterModel, setDirectMultiscatterModel } from "../../../packages/rendering/src/program/directMultiscatter.js";
import { BRDF_CHUNK_GLSL } from "../../../packages/rendering/src/program/chunks/brdf.glsl.js";
import { PHYSICAL_LIGHTING_WGSL } from "../../../packages/rendering/src/webgpu/PhysicalLighting.wgsl.js";
import { GENERATED_PBR_MATERIAL_OFFSETS, packGeneratedPbrMaterialUniforms } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram.js";
import { generatedPbrFragment, glslModule } from "../materials-lane/support/productionShaders.js";
import { components, shaderModule, vec } from "../materials-lane/support/shaderEval.js";
import { sampleNativeDfgLut } from "../../qr/prd04/oracles/native-dfg-lut.js";

describe("direct multiscatter model", () => {
  it("defaults to the single mean Fresnel and is scoped per device", () => {
    const a = {}, b = {};
    expect(directMultiscatterModel(a)).toBe("single-fresnel");
    expect(directMultiscatterModel(undefined)).toBe("single-fresnel");
    setDirectMultiscatterModel(a, "kulla-conty");
    expect(directMultiscatterModel(a)).toBe("kulla-conty");
    expect(directMultiscatterModel(b)).toBe("single-fresnel");
    setDirectMultiscatterModel(a, "single-fresnel");
    expect(directMultiscatterModel(a)).toBe("single-fresnel");
  });

  it("the brdf chunk gates the Kulla-Conty colour on the uniform", () => {
    expect(BRDF_CHUNK_GLSL).toContain(`uniform float ${DIRECT_MULTISCATTER_UNIFORM};`);
    expect(BRDF_CHUNK_GLSL).toMatch(/if \(u_a3dMultiscatterKullaConty > 0\.5\)/);
    expect(BRDF_CHUNK_GLSL).toContain("meanFresnel * meanFresnel * averageAlbedo");
    expect(BRDF_CHUNK_GLSL).toContain("single * average * missing / max(vec3(1.0) - missing * average");
  });

  it("Kulla-Conty colour: 1 for a white metal, ~25x below the mean Fresnel for a 0.04 dielectric", () => {
    const kc = (favg: number, eavg: number) => (favg * favg * eavg) / (1 - favg * (1 - eavg));
    expect(kc(1, 0.45)).toBeCloseTo(1, 6);
    const dielectric = 0.04 + 0.96 / 21;
    expect(dielectric / kc(dielectric, 0.45)).toBeGreaterThan(20);
  });
});

describe("WebGPU carries the same switch", () => {
  const dfg = (r: number, c: number) => sampleNativeDfgLut(r, c);
  const wgsl = (albedo: number) => shaderModule(PHYSICAL_LIGHTING_WGSL.replace("var<private> a3dMultiscatterAverageAlbedo: f32 = 0.0;", `const a3dMultiscatterAverageAlbedo: f32 = ${albedo.toFixed(8)};`), { lang: "wgsl" });
  const glsl = (on: number) => glslModule({ uniforms: { [DIRECT_MULTISCATTER_UNIFORM]: on } });

  for (const roughness of [0.3, 1]) it(`multiple-scattering energy matches GLSL with the switch off and on (roughness ${roughness})`, () => {
    const [a, b] = dfg(roughness, 0.7), averageAlbedo = a + b;
    const [x, y] = dfg(roughness, 0.5), missing = 1 - x - y;
    for (const f0 of [0.04, 0.9]) {
      const average = f0 + (1 - f0) / 21, single = f0 * x + y;
      const call = (albedo: number) => components(wgsl(albedo).call("a3dPhysicalMultiple", vec(single, single, single), vec(average, average, average), missing))[0]!;
      const reference = (on: number) => {
        const out = glsl(on).call("a3dIndirectSpecular", vec(0, 0, 0), vec(Math.PI, Math.PI, Math.PI), vec(Math.sqrt(0.75), 0, 0.5), vec(0, 0, 1),
          glsl(on).call("a3dMakeMaterial", vec(1, 1, 1), f0 > 0.5 ? 1 : 0, roughness, 1.5, 1, vec(1, 1, 1), vec(0, 0, 1)));
        return components(out)[0]!;
      };
      if (f0 < 0.5) { expect(call(0)).toBeCloseTo(reference(0), 5); expect(call(averageAlbedo)).toBeCloseTo(reference(1), 5); expect(call(averageAlbedo)).toBeLessThan(call(0)); }
      const missed = components(wgsl(averageAlbedo).call("a3dPhysicalMissedFresnel", vec(average, average, average)))[0]!;
      expect(missed).toBeCloseTo(average * average * averageAlbedo / (1 - average * (1 - averageAlbedo)), 6);
    }
  });

  it("the generated program reads the switch from the light lane, which emission-only draws keep", () => {
    const lane = (values: Record<string, number>) => {
      const bytes = packGeneratedPbrMaterialUniforms(new Map(Object.entries(values)));
      return new DataView(bytes.buffer, bytes.byteOffset).getFloat32(GENERATED_PBR_MATERIAL_OFFSETS.direct! + 12, true);
    };
    expect(lane({})).toBe(0);
    expect(lane({ [DIRECT_MULTISCATTER_UNIFORM]: 1 })).toBe(-1);
    expect(lane({ [DIRECT_MULTISCATTER_UNIFORM]: 1, u_emissionOnly: 1 })).toBe(1);
    expect(generatedPbrFragment()).toMatch(/material\.direct\.w < -0\.5\).*a3dMultiscatterAverageAlbedo =/);
  });
});
