import { describe, expect, it } from "vitest";
import { textureMappingUV } from "../../../packages/engine/src/agent-api/nodes/textureMapping";
import { createDefaultShaderLibrary, DEFAULT_TEXTURED_PBR_SHADER_NAME, DEFAULT_TEXTURED_PBR_CLEARCOAT_SPECULAR_TEXTURES_VARIANT } from "../../../packages/rendering/src/ShaderLibrary";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";

describe("directional base maps and gloss conversion", () => {
  it("uses the same longitude at both poles, and reflects on total internal reflection", () => {
    const mapping = { mode: "reflection", projection: "equirectangular", orientation: Math.PI } as const;
    for (const y of [-1, 1]) {
      expect(textureMappingUV(mapping, [0, 0], [0, -y, 0], [0, y, 0])).toEqual([0.5, y > 0 ? 1 : 0]);
    }
    const ray = [0.8, -0.6, 0] as const;
    const refracted = textureMappingUV({ ...mapping, mode: "refraction", refractionRatio: 1.6 }, [0, 0], ray, [0, 1, 0]);
    expect(refracted).toEqual(textureMappingUV(mapping, [0, 0], ray, [0, 1, 0]));
  });

  it("projects the selected UV channel with the surface normal before slot transforms", () => {
    for (const lighting of ["lit", "unlit"] as const) {
      const source = generateProgramImpl(normalizeProgramFeatures({ lighting, maps: { baseColor: { uvSet: 1, transform: true } } }));
      expect(source.fragment).toContain("a3dCoreMapUv(a3dMappedUv(v_uv1, v_worldPosition - u_cameraPositionNear.xyz, " +
        (lighting === "lit" ? "geometryNormal" : "cross(dFdx(v_worldPosition), dFdy(v_worldPosition))"));
    }
  });

  it("keeps legacy RGB transfer separate from linear gloss alpha before evaluating the BRDF", () => {
    const { fragment } = createDefaultShaderLibrary().compileVariant(DEFAULT_TEXTURED_PBR_SHADER_NAME, DEFAULT_TEXTURED_PBR_CLEARCOAT_SPECULAR_TEXTURES_VARIANT);
    expect(fragment).toContain("a3dTexturedPbrDecodeSrgb(specularColorTexel.rgb)");
    expect(fragment).toContain("u_specularGlossinessMap > 0.5 && u_specularColorTextureEnabled > 0.5");
    const conversion = fragment.indexOf("roughness = 1.0 - (1.0 - u_roughness) * specularColorTexel.a;");
    expect(conversion).toBeGreaterThan(0);
    expect(conversion).toBeLessThan(fragment.lastIndexOf("a3dPbrDirectLight("));
  });
});
