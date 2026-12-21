import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd06";
import { SkinnedLitMaterial } from "../../../packages/rendering/src/SkinnedLitMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedUnlitProgram, DEFORMED_UNLIT_MATERIAL_LAYOUT, packGeneratedUnlitMaterialUniforms } from "../../../packages/rendering/src/webgpu/GeneratedUnlitProgram";
import type { UniformValue } from "../../../packages/rendering/src/RenderDevice";

function map(slot: string, rotation: number) {
  const texture = new Texture({ width: 1, height: 1, colorSpace: slot.endsWith("Color") ? "srgb" : "linear" });
  return new TextureBinding({ name: `u_${slot}Texture`, texture, transform: { rotation, scale: [-1, 2], offset: [rotation, 0] } });
}

describe("deformed glTF materials", () => {
  it("retains independent skinned maps, transforms, selectors and scalar transmission", () => {
    const material = new SkinnedLitMaterial({
      normalTexture: map("normal", 0), bumpTexture: map("bump", 1), bumpFactor: 1,
      specularTexture: map("specular", 2), specularColorTexture: map("specularColor", 3),
      sheenColorTexture: map("sheenColor", 4), sheenRoughnessTexture: map("sheenRoughness", 5),
      volumeThicknessTexture: map("volumeThickness", 6), transmissionFactor: 0.875,
      textureTexCoords: { bump: 1, specular: 2, specularColor: 3, sheenColor: 3, sheenRoughness: 1, volumeThickness: 2 }
    });
    expect(material.requiredAttributes).toEqual(expect.arrayContaining(["a_uv", "a_uv1", "a_uv2", "a_uv3", "a_tangent"]));
    expect(material.getParameter("u_transmissionFactor")).toBe(0.875);
    for (const [rotation, slot] of ["normal", "bump", "specular", "specularColor", "sheenColor", "sheenRoughness", "volumeThickness"].entries()) {
      const name = `u_${slot}Texture`;
      expect(material.getParameter(name)).toBeInstanceOf(TextureBinding);
      expect(material.getParameter(`${name}TexCoord`)).toBe([0, 1, 2, 3, 3, 1, 2][rotation]);
      expect(material.getParameter(`${name}Rotation`)).toBe(rotation);
      expect(material.getParameter(`${name}Scale`)).toEqual([-1, 2]);
      expect(material.getParameter(`${name}Offset`)).toEqual([rotation, 0]);
    }
    expect(() => new SkinnedLitMaterial({ sheenColorTexture: map("sheenColor", 0), textureTexCoords: { sheenColor: 8 } })).toThrow(/texCoord/);
  });

  it("morphs position and vertex RGBA before applying skinning without requiring normals", () => {
    const source = generateProgramImpl(normalizeProgramFeatures({
      lighting: "unlit", vertexColors: true, alphaMode: "blend",
      maps: { baseColor: { uvSet: 3, transform: true } },
      features: { "a3d.nativePrimitive": "triangles", "prd06.deform": "skin4|morph4n|k8" }
    }), { flags: { values: {}, on: () => true } });
    const program = createGeneratedUnlitProgram(source.descriptor!);
    expect(program.requiredVertexLocations).toEqual([0, 4, 5, 6, 15]);
    expect(program.deformationResources.map(r => r.textureBinding)).toEqual([48, 49]);
    expect(program.vertex).toContain("deformedPosition += generatedMorphFetch");
    expect(program.vertex.indexOf("deformedPosition +=")).toBeLessThan(program.vertex.indexOf("let skin = generatedSkin4"));
    expect(program.vertex).toContain("output.color = deformedColor");
    expect(program.vertex).not.toContain("deformedNormal");
    expect(program.fragment).toContain("material.baseColor * input.color");
    expect(program.fragment).toContain("generatedUnlitMapUv(mappedUv(input.uv3");
    expect(program.fragment).toContain("base.a");
    const packed = packGeneratedUnlitMaterialUniforms(new Map<string, UniformValue>([
      ["u_boneTextureWidth", 16], ["u_morphActiveWeight4", [0.75, 0, 0, 0]]
    ]), false, true);
    expect(packed.byteLength).toBe(program.materialBinding.byteLength);
    const read = (name: string) => new DataView(packed.buffer, packed.byteOffset).getFloat32(DEFORMED_UNLIT_MATERIAL_LAYOUT.members!.find(member => member.name === name)!.offset, true);
    expect(read("bone")).toBe(16);
    expect(read("morphWeights")).toBe(0.75);
  });
});
