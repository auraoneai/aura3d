import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";
import { Texture } from "../../../packages/rendering/src/Texture";
import { describe, expect, it } from "vitest";
import { hairCoverageMips, resolveHairOptics, resolveSkinOptics, skinTransmittance, characterSurfaceParameters } from "../../../packages/rendering/src/materials/CharacterSurface";
import { createCharacterDiffusionPasses, diffuseCharacterFrame, type CharacterDiffusionInput } from "../../../packages/rendering/src/post/CharacterDiffusion";
import { packGeneratedPbrMaterialUniforms, GENERATED_PBR_MATERIAL_OFFSETS } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";

function frame(): CharacterDiffusionInput {
  const width = 7, height = 5, count = width * height;
  const normals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) normals[i * 3 + 2] = 1;
  return {
    width, height, normals, depthMeters: new Float32Array(count).fill(1),
    skinId: new Uint32Array(count).fill(1), diffuse: new Float32Array(count * 3),
    specular: new Float32Array(count * 3), pixelsPerMeter: 1000, diffusionRadiusMm: [2, 1, 0.2]
  };
}

describe("character surfaces", () => {
  it("tracks a green-channel thickness ramp with the authored exponential absorption", () => {
    const profile = resolveSkinOptics({ thicknessMm: 3, diffusionRadiusMm: [2, 1, 0.5], scatteringColor: [1, 0.75, 0.5], attenuation: 0.8 });
    let previous = Infinity;
    for (let i = 0; i <= 32; i++) {
      const [r, g, b] = skinTransmittance(profile, i / 32);
      expect(r).toBeLessThan(previous);
      expect(r).toBeCloseTo(Math.exp(-1.2 * i / 32), 9);
      expect(g).toBeCloseTo(0.75 * Math.exp(-2.4 * i / 32), 9);
      expect(b).toBeCloseTo(0.5 * Math.exp(-4.8 * i / 32), 9);
      previous = r;
    }
    expect(() => resolveSkinOptics({ power: 0 })).toThrow(/power/);
    expect(() => resolveSkinOptics({ attenuation: NaN })).toThrow(/attenuation/);
    expect(() => resolveHairOptics({ primaryShift: Infinity })).toThrow(/primaryShift/);
  });

  it("retains cutout coverage through odd-size mips without bleeding transparent colors", () => {
    const data = new Uint8Array(9 * 5 * 4);
    for (let i = 0; i < 45; i++) data.set(i % 2 ? [0, 255, 0, 0] : [255, 0, 0, 255], i * 4);
    const levels = hairCoverageMips({ width: 9, height: 5, data }, 0.5);
    expect(levels.map(l => [l.width, l.height])).toEqual([[9, 5], [4, 2], [2, 1], [1, 1]]);
    for (const mip of levels.slice(1)) {
      let covered = 0;
      for (let i = 0; i < mip.data.length; i += 4) {
        expect(mip.data[i + 1]).toBe(0);
        if (mip.data[i + 3]! >= 128) covered++;
      }
      expect(covered).toBe(Math.round(23 / 45 * mip.width * mip.height));
    }
    expect(data[5]).toBe(255);
  });

  it("packs the same optical depth, shape and tilted tangents as the GL uniforms", () => {
    for (const profile of [resolveSkinOptics(), resolveHairOptics(), undefined]) {
      const params = characterSurfaceParameters(profile);
      const packed = packGeneratedPbrMaterialUniforms(new Map(Object.entries(params)));
      for (const [name, expected] of Object.entries(params)) {
        const offset = GENERATED_PBR_MATERIAL_OFFSETS[name.slice(2)]!;
        const actual = new Float32Array(packed.buffer, packed.byteOffset + offset, 4);
        expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 5));
      }
    }
  });

  it("spreads diffuse in two axes while preserving a narrow oil highlight", () => {
    const f = frame();
    const c = (2 * 7 + 3) * 3;
    f.diffuse.set([1, 1, 1], c);
    f.specular[c] = 4;
    const result = diffuseCharacterFrame(f);
    const rgb = result.linearRgb;
    expect(rgb[c]).toBeGreaterThan(4);
    expect(rgb[c + 3]).toBeGreaterThan(0);
    expect(rgb[c + 3]).toBeLessThan(1);
    expect(rgb[c + 21]).toBeGreaterThan(0);
    expect(rgb[c + 3]).toBeGreaterThan(rgb[c + 5]!);
    expect(result.scratchBytes).toBe(35 * 3 * 4);
    expect(f.diffuse[c + 3]).toBe(0);
  });

  it.each(["id", "depth", "normal"] as const)("stops at a discontinuity in %s", (edge) => {
    const f = frame();
    for (let y = 0; y < f.height; y++) {
      const i = y * f.width + 3;
      if (edge === "id") f.skinId[i] = 2;
      if (edge === "depth") f.depthMeters[i] = 2;
      if (edge === "normal") f.normals[3 * i + 2] = -1;
      f.diffuse.set([5, 4, 3], 3 * (i - 1));
    }
    const { linearRgb } = diffuseCharacterFrame(f);
    expect(linearRgb.slice(9, 15)).toEqual(new Float32Array(6));
  });

  it("bypasses filtering for non-skin, rejects invalid guide data", () => {
    const f = frame();
    f.depthMeters[0] = 0;
    expect(() => diffuseCharacterFrame(f)).toThrow(/depth/);
    f.skinId.fill(0);
    f.diffuse.fill(0.25);
    f.specular.fill(0.125);
    expect(diffuseCharacterFrame(f)).toMatchObject({ skinPixels: 0, scratchBytes: 0, linearRgb: new Float32Array(105).fill(0.375) });
  });
});

it("saves only the horizontal diffuse and preserves scene color until the vertical resolve", () => {
  const make = () => new Texture({ width: 7, height: 5, format: "rgba16f", generateMipmaps: false });
  const diffuseId = make(), normalDepth = make();
  const planes = { diffuseId, normalDepth, pixelsPerMeter: 1000, diffusionRadiusMm: [2, 1, 0.2] as const };
  expect(() => createCharacterDiffusionPasses({ ...planes, normalDepth: diffuseId })).toThrow(/guides/);
  const passes = createCharacterDiffusionPasses(planes);
  expect(passes[0]?.swap).toBe(false);
  expect(passes[1]?.reads?.u_horizontal).toBe(passes[0]?.saveAs);
  for (const pass of passes) {
    const translation = translatePostFragmentToWgsl(pass.fragment.glsl);
    expect(translation.wgsl).toContain("textureLoad");
    expect(pass.insertAt).toBe("before-taa");
  }
  diffuseId.dispose();
  normalDepth.dispose();
});
