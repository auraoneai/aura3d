import { describe, expect, it } from "vitest";
import { MaterialBinding } from "../../../packages/rendering/src/MaterialBinding";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TexturedPBRMaterial, texturedPbrShaderActiveTextureSlots } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { createDefaultShaderLibrary, DEFAULT_TEXTURED_PBR_SHADER_NAME } from "../../../packages/rendering/src/ShaderLibrary";
import { lobeTexturePackPlan } from "../../../packages/rendering/src/materials/LobeTexturePack";

describe("R04 mixed extension map bindings", () => {
  const texture = () => new Texture({ width: 1, height: 1, data: new Uint8Array([20, 80, 180, 64]) });
  for (const [map, slots] of [
    ["sheenColorTexture", ["clearcoat", "sheenColor", "sheenRoughness", "anisotropy"]],
    ["anisotropyTexture", ["clearcoat", "anisotropy"]],
    ["iridescenceTexture", ["clearcoat", "iridescence", "iridescenceThickness"]],
  ] as const) {
    it(`binds clearcoat and ${map} without exceeding all fragment sampler types`, () => {
      const material = new TexturedPBRMaterial({ clearcoatTexture: texture(), [map]: texture() });
      const active = texturedPbrShaderActiveTextureSlots(material.shaderVariant);
      for (const slot of slots) expect(active).toContain(slot);
      const shader = createDefaultShaderLibrary().compileVariant(DEFAULT_TEXTURED_PBR_SHADER_NAME, material.shaderVariant!);
      const samplers = [...shader.fragment.matchAll(/\buniform\s+sampler(?:2D|Cube)\s+(\w+)/g)].map(m => m[1]);
      expect(samplers.length).toBeLessThanOrEqual(16);
      for (const slot of slots) expect(samplers).toContain(`u_${slot}Texture`);
      expect(shader.fragment).toContain("texture(u_clearcoatTexture");
      expect(shader.fragment).toContain(`texture(u_${map}`);
    });
  }
  it("allows optimized-out thickness minimum only for variants without thickness sampling", () => {
    const device=new MockRenderDevice();const library=createDefaultShaderLibrary();
    for(const options of [{}, {clearcoatTexture:texture()}, {sheenRoughnessTexture:texture()}, {iridescenceTexture:texture()}]){
      const material=new TexturedPBRMaterial(options);
      const source=material.shaderVariant ? library.compileVariant(DEFAULT_TEXTURED_PBR_SHADER_NAME,material.shaderVariant) : library.compileSource(DEFAULT_TEXTURED_PBR_SHADER_NAME);
      const shader=device.createShaderProgram(source);
      // Model native compiler liveness: scalar film uses maximum alone.
      (shader.reflection.uniforms as Set<string>).delete("u_iridescenceThicknessMinimum");
      const needsMinimum=texturedPbrShaderActiveTextureSlots(material.shaderVariant).includes("iridescenceThickness");
      if(needsMinimum) expect(()=>new MaterialBinding().bind(material,shader)).toThrow(/Material binding validation/);
      else expect(()=>new MaterialBinding().bind(material,shader)).not.toThrow();
      material.dispose();
    }
    device.dispose();
  });
  it("uses all eight extension slots with independent scalar mip strips at 15 samplers", () => {
    const rect = [0, 1, 1, 0] as const;
    const material = new TexturedPBRMaterial({ extensionScalarAtlas: { texture: texture(), clearcoat: rect, clearcoatRoughness: rect, sheenRoughness: rect, iridescence: rect, iridescenceThickness: rect } });
    const shader = createDefaultShaderLibrary().compileVariant(DEFAULT_TEXTURED_PBR_SHADER_NAME, material.shaderVariant!);
    const samplers = [...shader.fragment.matchAll(/\buniform\s+sampler(?:2D|Cube)\s+(\w+)/g)].map(m => m[1]);
    expect(samplers).toHaveLength(15);
    expect(shader.fragment).toContain("float iridescenceThickness = u_iridescenceThicknessMaximum;");
    expect(shader.fragment).not.toContain("float iridescenceThickness = mix(u_iridescenceThicknessMinimum, u_iridescenceThicknessMaximum, 0.5);");
    expect(samplers).toContain("u_spotShadowMapTexture");
    expect(samplers).toContain("u_environmentCubeMapTexture");
    expect(samplers).toContain("u_extensionScalarAtlas");
    for (const slot of ["clearcoat", "clearcoatRoughness", "sheenRoughness", "iridescence", "iridescenceThickness"]) {
      expect(samplers).not.toContain(`u_${slot}Texture`);
      expect(shader.fragment).toContain(`u_${slot}AtlasRect`);
      expect(shader.fragment).toContain(`u_${slot}AtlasFilter`);
    }
    expect(texturedPbrShaderActiveTextureSlots(material.shaderVariant)).toHaveLength(13);
  });
  it("preserves three-family maps with generated lobes and packs overflow instead of dropping maps", () => {
    const maps = { clearcoatTexture: texture(), sheenColorTexture: texture(), iridescenceTexture: texture() };
    const material = new TexturedPBRMaterial(maps);
    expect(material.requiresGeneratedLobes).toBe(true);
    for (const [name, value] of Object.entries(maps)) {
      expect(material.getParameter("u_" + name + "Enabled")).toBe(1);
      expect((material.getParameter("u_" + name) as { texture: Texture }).texture).toBe(value);
    }
    const limit = {
      ...maps, baseColorTexture: texture(), normalTexture: texture(), metallicRoughnessTexture: texture(),
      occlusionTexture: texture(), emissiveTexture: texture(), clearcoatNormalTexture: texture(),
      clearcoatRoughnessTexture: texture(), sheenRoughnessTexture: texture(), anisotropyTexture: texture(),
      iridescenceThicknessTexture: texture()
    };
    // Materials lane (753269f0cb): a material whose distinct extension maps plus bound core maps plus the
    // renderer's reserved units exceed WebGL2's 16 texture units is no longer refused ("16-sampler" throw);
    // its extension maps are packed into per-colour-space texture arrays. Overflow must still never drop a
    // map: every authored extension slot is accepted, stays bound and is assigned a pack layer.
    const extensionSlots = (options: object) => Object.keys(options)
      .filter((key) => key.endsWith("Texture") && !["baseColorTexture", "normalTexture", "metallicRoughnessTexture", "occlusionTexture", "emissiveTexture"].includes(key))
      .map((key) => key.slice(0, -"Texture".length));
    const full = new TexturedPBRMaterial(limit);
    expect(full.requiresGeneratedLobes).toBe(true);
    for (const options of [{ ...limit, specularTexture: texture() }, { ...limit, transmissionFactor: 0.5 }]) {
      const overflow = new TexturedPBRMaterial(options);
      expect(overflow.requiresGeneratedLobes).toBe(true);
      const plan = lobeTexturePackPlan(overflow);
      expect(plan).toBeDefined();
      for (const slot of extensionSlots(options)) {
        expect((overflow.getParameter(`u_${slot}Texture`) as { texture: Texture }).texture).toBe((options as Record<string, unknown>)[`${slot}Texture`]);
        expect(plan!.slots[slot], `${slot} packed`).toBeDefined();
      }
      // One array per colour space (shared default sampler): far below the 16-unit budget.
      expect(plan!.groups.length).toBeLessThanOrEqual(2);
      overflow.dispose();
    }
    full.dispose();
    material.dispose();
  });
  it("retains scalar combinations without adding map samplers", () => {
    expect(() => new TexturedPBRMaterial({ clearcoatTexture: texture(), sheenColorFactor: [1,1,1], anisotropyStrength: 1, iridescenceFactor: 1 })).not.toThrow();
  });
});
