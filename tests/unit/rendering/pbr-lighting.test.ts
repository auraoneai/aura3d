import { describe, expect, it, vi } from "vitest";
import { lobeTexturePackPlan } from "../../../packages/rendering/src/materials/LobeTexturePack";
import { RectAreaLight, Scene, PointLight, SpotLight } from "@aura3d/scene";
import { Vector3 } from "@aura3d/math";
import {
  DEFAULT_PBR_SHADER_NAME,
  DEFAULT_INSTANCED_PBR_SHADER_NAME,
  DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME,
  DEFAULT_PBR_ENVIRONMENT_INTENSITY,
  DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP,
  DEFAULT_SKINNED_LIT_SHADER_NAME,
  DEFAULT_TEXTURED_PBR_SHADER_NAME,
  DEFAULT_TEXTURED_PBR_CLEARCOAT_SPECULAR_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_CLEARCOAT_TRANSMISSION_VOLUME_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_CLEARCOAT_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_IRIDESCENCE_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_SPECULAR_SHEEN_ANISOTROPY_IRIDESCENCE_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_SPECULAR_SHEEN_ANISOTROPY_TEXTURES_VARIANT,
  DEFAULT_TEXTURED_PBR_TRANSMISSION_VOLUME_TEXTURES_VARIANT,
  Geometry,
  LightCollector,
  LightUniforms,
  MAX_DIRECT_LIGHTS,
  InstancedPBRMaterial,
  MaterialBinding,
  MaterialBindingError,
  MockRenderDevice,
  NormalMappedPBRMaterial,
  PBRMaterial,
  Renderer,
  Sampler,
  SkinnedLitMaterial,
  Texture,
  TextureBinding,
  TexturedPBRMaterial,
  type TexturedPBRMaterialOptions,
  UniformLayout,
  createClusteredForwardLighting,
  createDefaultShaderLibrary,
  isTextureBinding
} from "../../../packages/rendering/src";

describe("PBR material and direct light contracts", () => {
  it("binds public PBR material uniforms against the canonical direct-light shader", () => {
    const library = createDefaultShaderLibrary();
    const device = new MockRenderDevice();
    const shader = device.createShaderProgram(library.compileSource(DEFAULT_PBR_SHADER_NAME));
    const material = new PBRMaterial({
      baseColor: [0.8, 0.2, 0.1, 1],
      metallic: 0.25,
      roughness: 0.6,
      environmentColor: [0.25, 0.35, 0.45],
      environmentIntensity: 0.4,
      proceduralEnvironmentMap: {
        skyColor: [0.18, 0.32, 0.74],
        horizonColor: [0.72, 0.62, 0.42],
        groundColor: [0.05, 0.06, 0.07],
        specularColor: [1, 0.92, 0.74],
        intensity: 0.55,
        specularIntensity: 0.35
      },
      environmentMapTexture: new TextureBinding({
        name: "u_environmentMapTexture",
        texture: new Texture({ width: 2, height: 1, colorSpace: "srgb", data: new Uint8Array([16, 64, 255, 255, 255, 180, 80, 255]) }),
        sampler: new Sampler({ addressU: "repeat" }),
        expectedColorSpace: "srgb",
        required: true
      }),
      environmentMapIntensity: 0.45,
      environmentMapSpecularIntensity: 0.2,
      environmentMapRotation: 0.15,
      environmentMapMipCount: 2,
      environmentBrdfLutTexture: new TextureBinding({
        name: "u_environmentBrdfLutTexture",
        texture: new Texture({ width: 2, height: 2, colorSpace: "linear", data: new Uint8Array([
          255, 255, 255, 255, 220, 220, 220, 255,
          180, 180, 180, 255, 120, 120, 120, 255
        ]) }),
        expectedColorSpace: "linear",
        required: true
      }),
      emissiveColor: [0.1, 0.2, 0.3],
      emissiveStrength: 2.5,
      clearcoatFactor: 0.4,
      clearcoatRoughnessFactor: 0.2,
      transmissionFactor: 0.15,
      volumeThicknessFactor: 0.3,
      volumeAttenuationDistance: 4,
      volumeAttenuationColor: [0.7, 0.8, 0.9],
      transmissionParallaxStrength: 0.75,
      transmissionParallaxBoxMin: [-2, -1, -3],
      transmissionParallaxBoxMax: [2, 3, 4],
      transmissionBounceCount: 2,
      transmissionCausticStrength: 0.35,
      ior: 1.45,
      specularFactor: 0.8,
      specularColorFactor: [2.4, 1.25, 0.8],
      sheenColorFactor: [0.2, 0.1, 0.05],
      sheenRoughnessFactor: 0.35,
      anisotropyStrength: 0.6,
      anisotropyRotation: 1.2,
      iridescenceFactor: 0.55,
      iridescenceIor: 1.4,
      iridescenceThicknessMinimum: 120,
      iridescenceThicknessMaximum: 520,
      dispersion: 8
    });

    const binding = new MaterialBinding().bind(material, shader);

    expect(binding.uniforms.get("u_baseColor")).toEqual([0.8, 0.2, 0.1, 1]);
    expect(binding.uniforms.get("u_metallic")).toBe(0.25);
    expect(binding.uniforms.get("u_roughness")).toBe(0.6);
    expect(binding.uniforms.get("u_environmentColor")).toEqual([0.25, 0.35, 0.45]);
    expect(binding.uniforms.get("u_environmentIntensity")).toBe(0.4);
    expect(binding.uniforms.get("u_environmentSkyColor")).toEqual([0.18, 0.32, 0.74]);
    expect(binding.uniforms.get("u_environmentHorizonColor")).toEqual([0.72, 0.62, 0.42]);
    expect(binding.uniforms.get("u_environmentGroundColor")).toEqual([0.05, 0.06, 0.07]);
    expect(binding.uniforms.get("u_environmentSpecularColor")).toEqual([1, 0.92, 0.74]);
    expect(binding.uniforms.get("u_environmentMapIntensity")).toBe(0.55);
    expect(binding.uniforms.get("u_environmentSpecularIntensity")).toBe(0.35);
    expect(binding.uniforms.get("u_environmentMapTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_environmentMapTextureEnabled")).toBe(1);
    expect(binding.uniforms.get("u_environmentMapTextureIntensity")).toBe(0.45);
    expect(binding.uniforms.get("u_environmentMapTextureSpecularIntensity")).toBe(0.2);
    expect(binding.uniforms.get("u_environmentMapTextureRotation")).toBe(0.15);
    expect(binding.uniforms.get("u_environmentMapTextureMipCount")).toBe(2);
    expect(binding.uniforms.get("u_environmentBrdfLutTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_environmentBrdfLutEnabled")).toBe(1);
    expect(binding.uniforms.get("u_emissiveColor")).toEqual([0.1, 0.2, 0.3]);
    expect(binding.uniforms.get("u_emissiveStrength")).toBe(2.5);
    expect(binding.uniforms.get("u_clearcoatFactor")).toBe(0.4);
    expect(binding.uniforms.get("u_clearcoatRoughnessFactor")).toBe(0.2);
    expect(binding.uniforms.get("u_transmissionFactor")).toBe(0.15);
    expect(binding.uniforms.get("u_volumeThicknessFactor")).toBe(0.3);
    expect(binding.uniforms.get("u_volumeAttenuationDistance")).toBe(4);
    expect(binding.uniforms.get("u_volumeAttenuationColor")).toEqual([0.7, 0.8, 0.9]);
    expect(binding.uniforms.get("u_transmissionParallaxStrength")).toBe(0.75);
    expect(binding.uniforms.get("u_transmissionParallaxBoxMin")).toEqual([-2, -1, -3]);
    expect(binding.uniforms.get("u_transmissionParallaxBoxMax")).toEqual([2, 3, 4]);
    expect(binding.uniforms.get("u_transmissionBounceCount")).toBe(2);
    expect(binding.uniforms.get("u_transmissionCausticStrength")).toBe(0.35);
    expect(binding.uniforms.get("u_ior")).toBe(1.45);
    expect(binding.uniforms.get("u_specularFactor")).toBe(0.8);
    expect(binding.uniforms.get("u_specularColorFactor")).toEqual([2.4, 1.25, 0.8]);
    expect(binding.uniforms.get("u_sheenColorFactor")).toEqual([0.2, 0.1, 0.05]);
    expect(binding.uniforms.get("u_sheenRoughnessFactor")).toBe(0.35);
    expect(binding.uniforms.get("u_anisotropyStrength")).toBe(0.6);
    expect(binding.uniforms.get("u_anisotropyRotation")).toBe(1.2);
    expect(binding.uniforms.get("u_iridescenceFactor")).toBe(0.55);
    expect(binding.uniforms.get("u_iridescenceIor")).toBe(1.4);
    expect(binding.uniforms.get("u_iridescenceThicknessMinimum")).toBe(120);
    expect(binding.uniforms.get("u_iridescenceThicknessMaximum")).toBe(520);
    expect(binding.uniforms.get("u_dispersion")).toBe(8);
    expect(binding.uniforms.has("u_lightData")).toBe(true);
  });

  it("binds skinned lit materials to the same environment lighting contract as static PBR", () => {
    const library = createDefaultShaderLibrary();
    const device = new MockRenderDevice();
    const shader = device.createShaderProgram(library.compileSource(DEFAULT_SKINNED_LIT_SHADER_NAME));
    const environmentTexture = new TextureBinding({
      name: "u_environmentMapTexture",
      texture: new Texture({ width: 2, height: 1, colorSpace: "srgb", data: new Uint8Array([12, 48, 160, 255, 255, 210, 120, 255]) }),
      expectedColorSpace: "srgb",
      required: true
    });
    const brdfTexture = new TextureBinding({
      name: "u_environmentBrdfLutTexture",
      texture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([180, 180, 180, 255]) }),
      expectedColorSpace: "linear",
      required: true
    });
    const material = new SkinnedLitMaterial({
      baseColor: [0.45, 0.3, 0.18, 1],
      metallic: 0.4,
      roughness: 0.32,
      environmentColor: [0.2, 0.22, 0.26],
      environmentIntensity: 0.18,
      proceduralEnvironmentMap: {
        skyColor: [0.28, 0.44, 0.74],
        horizonColor: [0.86, 0.72, 0.48],
        groundColor: [0.04, 0.05, 0.06],
        specularColor: [1, 0.9, 0.7],
        intensity: 0.52,
        specularIntensity: 0.38
      },
      environmentMapTexture: environmentTexture,
      environmentMapIntensity: 0.5,
      environmentMapSpecularIntensity: 0.42,
      environmentMapRotation: 0.25,
      environmentMapMipCount: 3,
      environmentBrdfLutTexture: brdfTexture
    });

    const binding = new MaterialBinding().bind(material, shader);

    expect(binding.uniforms.get("u_environmentColor")).toEqual([0.2, 0.22, 0.26]);
    expect(binding.uniforms.get("u_environmentIntensity")).toBe(0.18);
    expect(binding.uniforms.get("u_environmentSkyColor")).toEqual([0.28, 0.44, 0.74]);
    expect(binding.uniforms.get("u_environmentHorizonColor")).toEqual([0.86, 0.72, 0.48]);
    expect(binding.uniforms.get("u_environmentGroundColor")).toEqual([0.04, 0.05, 0.06]);
    expect(binding.uniforms.get("u_environmentSpecularColor")).toEqual([1, 0.9, 0.7]);
    expect(binding.uniforms.get("u_environmentMapIntensity")).toBe(0.52);
    expect(binding.uniforms.get("u_environmentSpecularIntensity")).toBe(0.38);
    expect(binding.uniforms.get("u_environmentMapTexture")).toBe(environmentTexture);
    expect(binding.uniforms.get("u_environmentMapTextureEnabled")).toBe(1);
    expect(binding.uniforms.get("u_environmentMapTextureIntensity")).toBe(0.5);
    expect(binding.uniforms.get("u_environmentMapTextureSpecularIntensity")).toBe(0.42);
    expect(binding.uniforms.get("u_environmentMapTextureRotation")).toBe(0.25);
    expect(binding.uniforms.get("u_environmentMapTextureMipCount")).toBe(3);
    expect(binding.uniforms.get("u_environmentBrdfLutTexture")).toBe(brdfTexture);
    expect(binding.uniforms.get("u_environmentBrdfLutEnabled")).toBe(1);
  });

  it("binds skinned lit materials carrying glTF extension textures without declaring unsupported texture uniforms", () => {
    // Regression: the skinned-lit shader supports extension scalar factors only.
    // A skinned glTF material with clearcoat/sheen/... textures used to declare
    // u_*Texture/u_*TextureEnabled schema entries the shader never had, making
    // MaterialBinding throw at first render.
    const library = createDefaultShaderLibrary();
    const device = new MockRenderDevice();
    const shader = device.createShaderProgram(library.compileSource(DEFAULT_SKINNED_LIT_SHADER_NAME));
    const makeExtensionTexture = (name: string): TextureBinding =>
      new TextureBinding({
        name,
        texture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([200, 200, 200, 255]) }),
        expectedColorSpace: "linear",
        required: true
      });
    const material = new SkinnedLitMaterial({
      baseColor: [0.6, 0.55, 0.5, 1],
      metallic: 0.9,
      roughness: 0.2,
      clearcoatFactor: 1,
      clearcoatRoughnessFactor: 0.1,
      clearcoatTexture: makeExtensionTexture("u_clearcoatTexture"),
      sheenColorFactor: [0.3, 0.2, 0.1],
      sheenColorTexture: makeExtensionTexture("u_sheenColorTexture"),
      transmissionFactor: 0.4,
      transmissionTexture: makeExtensionTexture("u_transmissionTexture"),
      iridescenceFactor: 0.5,
      iridescenceTexture: makeExtensionTexture("u_iridescenceTexture"),
      anisotropyStrength: 0.7,
      anisotropyTexture: makeExtensionTexture("u_anisotropyTexture"),
      volumeThicknessFactor: 0.25,
      volumeThicknessTexture: makeExtensionTexture("u_volumeThicknessTexture")
    });

    expect(() => new MaterialBinding().bind(material, shader)).not.toThrow();

    const schemaNames = material.uniformSchema.map((uniform) => uniform.name);
    for (const slot of ["clearcoat", "clearcoatNormal", "sheenColor", "sheenRoughness", "transmission", "iridescence", "iridescenceThickness", "anisotropy", "volumeThickness"]) {
      expect(schemaNames).not.toContain(`u_${slot}Texture`);
      expect(schemaNames).not.toContain(`u_${slot}TextureEnabled`);
    }

    // Extension scalar factors stay bound exactly as before.
    const binding = new MaterialBinding().bind(material, shader);
    expect(binding.uniforms.get("u_clearcoatFactor")).toBe(1);
    expect(binding.uniforms.get("u_clearcoatRoughnessFactor")).toBe(0.1);
    expect(binding.uniforms.get("u_sheenColorFactor")).toEqual([0.3, 0.2, 0.1]);
    expect(binding.uniforms.get("u_transmissionFactor")).toBe(0.4);
    expect(binding.uniforms.get("u_iridescenceFactor")).toBe(0.5);
    expect(binding.uniforms.get("u_anisotropyStrength")).toBe(0.7);
    expect(binding.uniforms.get("u_volumeThicknessFactor")).toBe(0.25);
  });

  it("rejects invalid PBR ranges instead of silently clamping", () => {
    expect(() => new PBRMaterial({ metallic: 1.1 })).toThrow(/metallic/);
    expect(() => new PBRMaterial({ roughness: -0.1 })).toThrow(/roughness/);
    expect(() => new PBRMaterial({ environmentColor: [1, -0.1, 1] })).toThrow(/environmentColor/);
    expect(() => new PBRMaterial({ environmentIntensity: -0.1 })).toThrow(/environmentIntensity/);
    expect(() => new PBRMaterial({ environmentMapIntensity: -0.1 })).toThrow(/environmentMapIntensity/);
    expect(() => new PBRMaterial({ environmentMapSpecularIntensity: -0.1 })).toThrow(/environmentMapSpecularIntensity/);
    expect(() => new PBRMaterial({ environmentMapRotation: Number.NaN })).toThrow(/environmentMapRotation/);
    expect(() => new PBRMaterial({ environmentMapMipCount: 0 })).toThrow(/environmentMapMipCount/);
    expect(() => new PBRMaterial({
      proceduralEnvironmentMap: {
        skyColor: [0.1, 0.2, 2],
        horizonColor: [0.5, 0.5, 0.5],
        groundColor: [0.02, 0.02, 0.02],
        specularColor: [1, 1, 1],
        intensity: 0.5,
        specularIntensity: 0.2
      }
    })).toThrow(/proceduralEnvironmentMap.skyColor/);
    expect(() => new PBRMaterial({
      proceduralEnvironmentMap: {
        skyColor: [0.1, 0.2, 0.3],
        horizonColor: [0.5, 0.5, 0.5],
        groundColor: [0.02, 0.02, 0.02],
        specularColor: [1, 1, 1],
        intensity: -0.1,
        specularIntensity: 0.2
      }
    })).toThrow(/proceduralEnvironmentMap.intensity/);
    expect(() => new PBRMaterial({ clearcoatFactor: 1.1 })).toThrow(/clearcoatFactor/);
    expect(() => new PBRMaterial({ ior: 0.9 })).toThrow(/ior/);
    expect(() => new PBRMaterial({ specularColorFactor: [1, -0.1, 1] })).toThrow(/specularColorFactor/);
    expect(() => new TexturedPBRMaterial({ transmissionFactor: Number.NaN })).toThrow(/transmissionFactor/);
    expect(() => new TexturedPBRMaterial({ volumeThicknessFactor: -0.1 })).toThrow(/volumeThicknessFactor/);
    expect(() => new TexturedPBRMaterial({ volumeAttenuationDistance: 0 })).toThrow(/volumeAttenuationDistance/);
    expect(() => new TexturedPBRMaterial({ volumeAttenuationColor: [1, 1.2, 1] })).toThrow(/volumeAttenuationColor/);
    expect(() => new TexturedPBRMaterial({ sheenRoughnessFactor: -0.1 })).toThrow(/sheenRoughnessFactor/);
    expect(() => new TexturedPBRMaterial({ anisotropyStrength: 1.1 })).toThrow(/anisotropyStrength/);
    expect(() => new TexturedPBRMaterial({ anisotropyRotation: Number.NaN })).toThrow(/anisotropyRotation/);
    expect(() => new TexturedPBRMaterial({ iridescenceFactor: 1.1 })).toThrow(/iridescenceFactor/);
    expect(() => new TexturedPBRMaterial({ iridescenceIor: 0.9 })).toThrow(/iridescenceIor/);
    const reversedFilm = new TexturedPBRMaterial({ iridescenceIor: 4, iridescenceThicknessMinimum: 600, iridescenceThicknessMaximum: 200 });
    expect(reversedFilm.getParameter("u_iridescenceIor")).toBe(4);
    expect(reversedFilm.getParameter("u_iridescenceThicknessMinimum")).toBe(600);
    expect(reversedFilm.getParameter("u_iridescenceThicknessMaximum")).toBe(200);
    reversedFilm.dispose();
    expect(() => new TexturedPBRMaterial({ dispersion: -0.1 })).toThrow(/dispersion/);
    expect(() => new PBRMaterial({ emissiveStrength: Number.NaN })).toThrow(/emissiveStrength/);
    expect(() => new PBRMaterial({ emissiveStrength: -0.1 })).toThrow(/emissiveStrength/);
  });

  it("applies renderer-level environment lighting uniforms to PBR draws without mutating the material defaults", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    const material = new PBRMaterial();

    renderer.render({
      renderItems: [
        {
          geometry: Geometry.litTriangle(),
          material,
          label: "environment-lit-pbr"
        }
      ],
      environmentLighting: {
        color: [0.2, 0.4, 0.8],
        intensity: 0.65,
        proceduralMap: {
          skyColor: [0.12, 0.28, 0.78],
          horizonColor: [0.78, 0.66, 0.48],
          groundColor: [0.04, 0.05, 0.06],
          specularColor: [1, 0.88, 0.68],
          intensity: 0.5,
          specularIntensity: 0.25
        },
        environmentMapTexture: new TextureBinding({
          name: "u_environmentMapTexture",
          texture: new Texture({ width: 2, height: 1, colorSpace: "srgb", data: new Uint8Array([8, 80, 255, 255, 255, 190, 64, 255]) }),
          sampler: new Sampler({ addressU: "repeat" }),
          expectedColorSpace: "srgb",
          required: true
        }),
        environmentMapIntensity: 0.42,
        environmentMapSpecularIntensity: 0.18,
        environmentMapRotation: 0.2,
        environmentMapMipCount: 2,
        environmentBrdfLutTexture: new TextureBinding({
          name: "u_environmentBrdfLutTexture",
          texture: new Texture({ width: 2, height: 2, colorSpace: "linear", data: new Uint8Array([
            255, 255, 255, 255, 220, 220, 220, 255,
            160, 160, 160, 255, 110, 110, 110, 255
          ]) }),
          expectedColorSpace: "linear",
          required: true
        })
      }
    });

    const command = (renderer.device as MockRenderDevice).drawCommands[0];
    expect(command?.uniforms?.get("u_environmentColor")).toEqual([0.2, 0.4, 0.8]);
    expect(command?.uniforms?.get("u_environmentIntensity")).toBe(0.65);
    expect(command?.uniforms?.get("u_environmentSkyColor")).toEqual([0.12, 0.28, 0.78]);
    expect(command?.uniforms?.get("u_environmentHorizonColor")).toEqual([0.78, 0.66, 0.48]);
    expect(command?.uniforms?.get("u_environmentGroundColor")).toEqual([0.04, 0.05, 0.06]);
    expect(command?.uniforms?.get("u_environmentSpecularColor")).toEqual([1, 0.88, 0.68]);
    expect(command?.uniforms?.get("u_environmentMapIntensity")).toBe(0.5);
    expect(command?.uniforms?.get("u_environmentSpecularIntensity")).toBe(0.25);
    expect(command?.uniforms?.get("u_environmentMapTexture")).toBeInstanceOf(TextureBinding);
    expect(command?.uniforms?.get("u_environmentMapTextureEnabled")).toBe(1);
    expect(command?.uniforms?.get("u_environmentMapTextureIntensity")).toBe(0.42);
    expect(command?.uniforms?.get("u_environmentMapTextureSpecularIntensity")).toBe(0.18);
    expect(command?.uniforms?.get("u_environmentMapTextureRotation")).toBe(0.2);
    expect(command?.uniforms?.get("u_environmentMapTextureMipCount")).toBe(2);
    expect(command?.uniforms?.get("u_environmentBrdfLutTexture")).toBeInstanceOf(TextureBinding);
    expect(command?.uniforms?.get("u_environmentBrdfLutEnabled")).toBe(1);
    expect(material.environmentColor).toEqual([1, 1, 1]);
    expect(material.environmentIntensity).toBe(DEFAULT_PBR_ENVIRONMENT_INTENSITY);
    expect(material.proceduralEnvironmentMap.intensity).toBe(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.intensity);
    expect(material.proceduralEnvironmentMap.specularIntensity).toBe(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.specularIntensity);
    expect(material.environmentMapTexture).toBeNull();
    expect(material.environmentMapIntensity).toBe(0);
    expect(material.environmentMapSpecularIntensity).toBe(0);
    expect(material.environmentMapMipCount).toBe(1);
    expect(material.environmentBrdfLutTexture).toBeNull();
    renderer.dispose();
  });

  it("binds renderer-level cube-only PMREM environment lighting to PBR draws", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    const material = new PBRMaterial();
    const cubeMap = createCubeEnvironmentBinding();

    renderer.render({
      renderItems: [
        {
          geometry: Geometry.litTriangle(),
          material,
          label: "cube-only-pmrem-pbr"
        }
      ],
      environmentLighting: {
        color: [0.03, 0.04, 0.05],
        intensity: 0.12,
        environmentCubeMapTexture: cubeMap,
        environmentMapIntensity: 0.74,
        environmentMapSpecularIntensity: 0.91,
        environmentMapRotation: 0.48,
        environmentMapMipCount: 2,
        environmentMapEncoding: "linear",
        environmentBrdfLutTexture: new TextureBinding({
          name: "u_environmentBrdfLutTexture",
          texture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([192, 192, 255, 255]) }),
          expectedColorSpace: "linear",
          expectedDimension: "2d",
          required: true
        })
      }
    });

    const command = (renderer.device as MockRenderDevice).drawCommands[0];
    const fallbackEquirect = command?.uniforms?.get("u_environmentMapTexture");
    expect(fallbackEquirect).toBeInstanceOf(TextureBinding);
    expect((fallbackEquirect as TextureBinding).texture).toBeNull();
    expect((fallbackEquirect as TextureBinding).expectedDimension).toBe("2d");
    expect(command?.uniforms?.get("u_environmentCubeMapTexture")).toBe(cubeMap);
    expect(command?.uniforms?.get("u_environmentMapTextureEnabled")).toBe(1);
    expect(command?.uniforms?.get("u_environmentCubeMapTextureEnabled")).toBe(1);
    expect(command?.uniforms?.get("u_environmentMapTextureIntensity")).toBe(0.74);
    expect(command?.uniforms?.get("u_environmentMapTextureSpecularIntensity")).toBe(0.91);
    expect(command?.uniforms?.get("u_environmentMapTextureRotation")).toBe(0.48);
    expect(command?.uniforms?.get("u_environmentMapTextureMipCount")).toBe(2);
    expect(command?.uniforms?.get("u_environmentMapTextureEncoding")).toBe(2);
    expect(command?.uniforms?.get("u_environmentBrdfLutEnabled")).toBe(1);
    expect(material.environmentMapTexture).toBeNull();
    expect(material.environmentMapIntensity).toBe(0);
    renderer.dispose();
  });

  it("clears material procedural and sampled environment defaults when renderer-level environment omits them", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    const material = new PBRMaterial({
      environmentIntensity: 0.7,
      proceduralEnvironmentMap: {
        skyColor: [0.8, 0.9, 1],
        horizonColor: [1, 0.8, 0.5],
        groundColor: [0.2, 0.18, 0.16],
        specularColor: [1, 1, 1],
        intensity: 0.9,
        specularIntensity: 0.8
      },
      environmentMapTexture: new TextureBinding({
        name: "u_environmentMapTexture",
        texture: new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([255, 255, 255, 255]) }),
        expectedColorSpace: "srgb"
      }),
      environmentMapIntensity: 0.6,
      environmentMapSpecularIntensity: 0.5,
      environmentBrdfLutTexture: new TextureBinding({
        name: "u_environmentBrdfLutTexture",
        texture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 255, 255, 255]) }),
        expectedColorSpace: "linear"
      })
    });

    renderer.render({
      renderItems: [{
        geometry: Geometry.litTriangle(),
        material,
        label: "ambient-only-renderer-environment"
      }],
      environmentLighting: {
        color: [0.1, 0.2, 0.3],
        intensity: 0.4
      }
    });

    const command = (renderer.device as MockRenderDevice).drawCommands[0];
    expect(command?.uniforms?.get("u_environmentColor")).toEqual([0.1, 0.2, 0.3]);
    expect(command?.uniforms?.get("u_environmentIntensity")).toBe(0.4);
    expect(command?.uniforms?.get("u_environmentMapIntensity")).toBe(0);
    expect(command?.uniforms?.get("u_environmentSpecularIntensity")).toBe(0);
    expect(command?.uniforms?.get("u_environmentMapTextureEnabled")).toBe(0);
    expect(command?.uniforms?.get("u_environmentMapTextureIntensity")).toBe(0);
    expect(command?.uniforms?.get("u_environmentMapTextureSpecularIntensity")).toBe(0);
    expect(command?.uniforms?.get("u_environmentBrdfLutEnabled")).toBe(0);
    expect(material.proceduralEnvironmentMap.intensity).toBe(0.9);
    expect(material.environmentMapIntensity).toBe(0.6);
    renderer.dispose();
  });

  it("keeps textured PBR non-emissive by default instead of self-lighting every textured asset", () => {
    const library = createDefaultShaderLibrary();
    const device = new MockRenderDevice();
    const shader = device.createShaderProgram(library.compileSource("aura3d/pbr-textured"));
    const material = new TexturedPBRMaterial();

    const binding = new MaterialBinding().bind(material, shader);

    expect(binding.uniforms.get("u_emissiveColor")).toEqual([0, 0, 0]);
    expect(binding.uniforms.get("u_emissiveStrength")).toBe(1);
    expect(binding.uniforms.get("u_environmentColor")).toEqual([1, 1, 1]);
    expect(binding.uniforms.get("u_environmentIntensity")).toBe(DEFAULT_PBR_ENVIRONMENT_INTENSITY);
    expect(binding.uniforms.get("u_environmentSkyColor")).toEqual(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.skyColor);
    expect(binding.uniforms.get("u_environmentHorizonColor")).toEqual(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.horizonColor);
    expect(binding.uniforms.get("u_environmentGroundColor")).toEqual(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.groundColor);
    expect(binding.uniforms.get("u_environmentSpecularColor")).toEqual(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.specularColor);
    expect(binding.uniforms.get("u_environmentMapIntensity")).toBe(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.intensity);
    expect(binding.uniforms.get("u_environmentSpecularIntensity")).toBe(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.specularIntensity);
    expect(binding.uniforms.get("u_environmentMapTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_environmentMapTextureEnabled")).toBe(0);
    expect(binding.uniforms.get("u_environmentMapTextureIntensity")).toBe(0);
    expect(binding.uniforms.get("u_environmentMapTextureSpecularIntensity")).toBe(0);
    expect(binding.uniforms.get("u_environmentBrdfLutTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_environmentBrdfLutEnabled")).toBe(0);
    expect(binding.uniforms.get("u_normalTextureEnabled")).toBe(0);
    expect(material.requiredAttributes).toEqual(["a_position", "a_normal", "a_uv"]);
  });

  it("requires tangents when clearcoat normal maps are present without a base normal map", () => {
    const library = createDefaultShaderLibrary();
    const device = new MockRenderDevice();
    const shader = device.createShaderProgram(library.compileVariant(
      DEFAULT_TEXTURED_PBR_SHADER_NAME,
      DEFAULT_TEXTURED_PBR_CLEARCOAT_TEXTURES_VARIANT
    ));
    const material = new TexturedPBRMaterial({
      clearcoatFactor: 0.8,
      clearcoatNormalTexture: new Texture({
        width: 1,
        height: 1,
        colorSpace: "linear",
        data: new Uint8Array([96, 160, 240, 255])
      }),
      clearcoatNormalScale: 0.65
    });

    const binding = new MaterialBinding().bind(material, shader);

    expect(material.shaderVariant).toBe(DEFAULT_TEXTURED_PBR_CLEARCOAT_TEXTURES_VARIANT);
    expect(material.requiredAttributes).toEqual(["a_position", "a_normal", "a_uv", "a_tangent"]);
    expect(binding.uniforms.get("u_normalTextureEnabled")).toBe(0);
    expect(binding.uniforms.get("u_clearcoatNormalTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_clearcoatNormalScale")).toBe(0.65);
  });

  it("binds textured PBR environment-map uniforms against the canonical textured shader", () => {
    const library = createDefaultShaderLibrary();
    const device = new MockRenderDevice();
    const shader = device.createShaderProgram(library.compileSource(DEFAULT_TEXTURED_PBR_SHADER_NAME));
    const material = new TexturedPBRMaterial({
      proceduralEnvironmentMap: {
        skyColor: [0.1, 0.2, 0.7],
        horizonColor: [0.75, 0.6, 0.35],
        groundColor: [0.04, 0.05, 0.06],
        specularColor: [1, 0.88, 0.7],
        intensity: 0.5,
        specularIntensity: 0.25
      },
      environmentMapTexture: new TextureBinding({
        name: "u_environmentMapTexture",
        texture: new Texture({ width: 2, height: 1, colorSpace: "srgb", data: new Uint8Array([10, 50, 220, 255, 255, 190, 90, 255]) }),
        expectedColorSpace: "srgb",
        required: true
      }),
      environmentMapIntensity: 0.45,
      environmentMapSpecularIntensity: 0.3,
      environmentMapRotation: 0.2,
      environmentMapMipCount: 2,
      transmissionParallaxStrength: 0.65,
      transmissionParallaxBoxMin: [-3, -2, -1],
      transmissionParallaxBoxMax: [3, 2, 4],
      transmissionBounceCount: 3,
      transmissionCausticStrength: 0.42,
      transmissionBackdropTexture: new TextureBinding({
        name: "u_transmissionBackdropTexture",
        texture: new Texture({ width: 2, height: 2, colorSpace: "srgb", data: new Uint8Array([
          20, 20, 20, 255,
          240, 240, 240, 255,
          80, 140, 220, 255,
          220, 160, 80, 255
        ]) }),
        expectedColorSpace: "srgb",
        required: true
      }),
      transmissionBackdropStrength: 0.78,
      transmissionBackdropResolution: [512, 256],
      transmissionBackdropMipCount: 8,
      transmissionBackdropRefractionScale: 0.047,
      environmentBrdfLutTexture: new TextureBinding({
        name: "u_environmentBrdfLutTexture",
        texture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([220, 220, 220, 255]) }),
        expectedColorSpace: "linear",
        required: true
      })
    });

    const binding = new MaterialBinding().bind(material, shader);

    expect(binding.uniforms.get("u_environmentSkyColor")).toEqual([0.1, 0.2, 0.7]);
    expect(binding.uniforms.get("u_environmentMapIntensity")).toBe(0.5);
    expect(binding.uniforms.get("u_environmentSpecularIntensity")).toBe(0.25);
    expect(binding.uniforms.get("u_environmentMapTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_environmentMapTextureEnabled")).toBe(1);
    expect(binding.uniforms.get("u_environmentMapTextureIntensity")).toBe(0.45);
    expect(binding.uniforms.get("u_environmentMapTextureSpecularIntensity")).toBe(0.3);
    expect(binding.uniforms.get("u_environmentMapTextureRotation")).toBe(0.2);
    expect(binding.uniforms.get("u_environmentMapTextureMipCount")).toBe(2);
    expect(binding.uniforms.get("u_transmissionParallaxStrength")).toBe(0.65);
    expect(binding.uniforms.get("u_transmissionParallaxBoxMin")).toEqual([-3, -2, -1]);
    expect(binding.uniforms.get("u_transmissionParallaxBoxMax")).toEqual([3, 2, 4]);
    expect(binding.uniforms.get("u_transmissionBounceCount")).toBe(3);
    expect(binding.uniforms.get("u_transmissionCausticStrength")).toBe(0.42);
    expect(binding.uniforms.get("u_transmissionBackdropTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_transmissionBackdropEnabled")).toBe(1);
    expect(binding.uniforms.get("u_transmissionBackdropStrength")).toBe(0.78);
    expect(binding.uniforms.get("u_transmissionBackdropResolution")).toEqual([512, 256]);
    expect(binding.uniforms.get("u_transmissionBackdropMipCount")).toBe(8);
    expect(binding.uniforms.get("u_transmissionBackdropRefractionScale")).toBe(0.047);
    expect(binding.uniforms.get("u_environmentBrdfLutTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_environmentBrdfLutEnabled")).toBe(1);
  });

  it("provides deterministic environment defaults for every PBR shader variant", () => {
    const library = createDefaultShaderLibrary();
    const device = new MockRenderDevice();
    const normalTexture = new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 128, 255, 255]) });
    const cases = [
      {
        shader: device.createShaderProgram(library.compileSource(DEFAULT_INSTANCED_PBR_SHADER_NAME)),
        material: new InstancedPBRMaterial()
      },
      {
        shader: device.createShaderProgram(library.compileSource(DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME)),
        material: new NormalMappedPBRMaterial({ normalTexture })
      },
      {
        shader: device.createShaderProgram(library.compileSource(DEFAULT_TEXTURED_PBR_SHADER_NAME)),
        material: new TexturedPBRMaterial()
      }
    ];

    for (const { shader, material } of cases) {
      const binding = new MaterialBinding().bind(material, shader);

      if (material instanceof InstancedPBRMaterial) {
        expect(binding.uniforms.get("u_alphaCutoff")).toBe(0);
      }
      expect(binding.uniforms.get("u_environmentSkyColor")).toEqual(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.skyColor);
      expect(binding.uniforms.get("u_environmentHorizonColor")).toEqual(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.horizonColor);
      expect(binding.uniforms.get("u_environmentGroundColor")).toEqual(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.groundColor);
      expect(binding.uniforms.get("u_environmentSpecularColor")).toEqual(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.specularColor);
      expect(binding.uniforms.get("u_environmentMapIntensity")).toBe(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.intensity);
      expect(binding.uniforms.get("u_environmentSpecularIntensity")).toBe(DEFAULT_PBR_PROCEDURAL_ENVIRONMENT_MAP.specularIntensity);
      expect(binding.uniforms.get("u_environmentMapTexture")).toBeInstanceOf(TextureBinding);
      expect(binding.uniforms.get("u_environmentMapTextureEnabled")).toBe(0);
      expect(binding.uniforms.get("u_environmentBrdfLutTexture")).toBeInstanceOf(TextureBinding);
      expect(binding.uniforms.get("u_environmentBrdfLutEnabled")).toBe(0);
    }
  });

  it("applies renderer-level environment lighting to instanced, normal-mapped, and textured PBR materials", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    const normalTexture = new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 128, 255, 255]) });
    const environmentLighting = {
      color: [0.14, 0.28, 0.56] as const,
      intensity: 0.72,
      proceduralMap: {
        skyColor: [0.12, 0.24, 0.68] as const,
        horizonColor: [0.74, 0.62, 0.46] as const,
        groundColor: [0.04, 0.05, 0.06] as const,
        specularColor: [1, 0.9, 0.72] as const,
        intensity: 0.48,
        specularIntensity: 0.3
      },
      environmentMapTexture: new TextureBinding({
        name: "u_environmentMapTexture",
        texture: new Texture({ width: 2, height: 1, colorSpace: "srgb", data: new Uint8Array([12, 80, 255, 255, 255, 200, 88, 255]) }),
        sampler: new Sampler({ addressU: "repeat" }),
        expectedColorSpace: "srgb",
        required: true
      }),
      environmentMapIntensity: 0.44,
      environmentMapSpecularIntensity: 0.26,
      environmentMapRotation: 0.18,
      environmentMapMipCount: 2,
      environmentBrdfLutTexture: new TextureBinding({
        name: "u_environmentBrdfLutTexture",
        texture: new Texture({ width: 2, height: 2, colorSpace: "linear", data: new Uint8Array([
          255, 255, 255, 255, 224, 224, 224, 255,
          180, 180, 180, 255, 128, 128, 128, 255
        ]) }),
        expectedColorSpace: "linear",
        required: true
      })
    };

    renderer.render({
      renderItems: [
        {
          geometry: Geometry.litCube(1),
          material: new InstancedPBRMaterial({ baseColor: [0.8, 0.4, 0.2, 1] }),
          instanceTransforms: new Float32Array([
            1, 0, 0, 0,
            0, 1, 0, 0,
            0, 0, 1, 0,
            0, 0, 0, 1
          ]),
          label: "instanced-pbr-environment"
        },
        {
          geometry: Geometry.texturedCube(1),
          material: new NormalMappedPBRMaterial({ normalTexture }),
          label: "normal-pbr-environment"
        },
        {
          geometry: Geometry.texturedCube(1),
          material: new TexturedPBRMaterial(),
          label: "textured-pbr-environment"
        }
      ],
      environmentLighting
    });

    for (const command of (renderer.device as MockRenderDevice).drawCommands) {
      expect(command.uniforms?.get("u_environmentColor")).toEqual(environmentLighting.color);
      expect(command.uniforms?.get("u_environmentIntensity")).toBe(environmentLighting.intensity);
      expect(command.uniforms?.get("u_environmentSkyColor")).toEqual(environmentLighting.proceduralMap.skyColor);
      expect(command.uniforms?.get("u_environmentMapTexture")).toBeInstanceOf(TextureBinding);
      expect(command.uniforms?.get("u_environmentMapTextureEnabled")).toBe(1);
      expect(command.uniforms?.get("u_environmentMapTextureIntensity")).toBe(environmentLighting.environmentMapIntensity);
      expect(command.uniforms?.get("u_environmentMapTextureSpecularIntensity")).toBe(environmentLighting.environmentMapSpecularIntensity);
      expect(command.uniforms?.get("u_environmentMapTextureRotation")).toBe(environmentLighting.environmentMapRotation);
      expect(command.uniforms?.get("u_environmentMapTextureMipCount")).toBe(environmentLighting.environmentMapMipCount);
      expect(command.uniforms?.get("u_environmentBrdfLutTexture")).toBeInstanceOf(TextureBinding);
      expect(command.uniforms?.get("u_environmentBrdfLutEnabled")).toBe(1);
    }
    renderer.dispose();
  });

  it("rejects invalid sampled environment map bindings before PBR lighting", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    try {
      expect(() => renderer.render({
        renderItems: [
          {
            geometry: Geometry.litTriangle(),
            material: new PBRMaterial(),
            label: "invalid-env-map-pbr"
          }
        ],
        environmentLighting: {
          color: [1, 1, 1],
          intensity: 0.2,
          environmentMapTexture: new TextureBinding({
            name: "u_environmentMapTexture",
            texture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 128, 128, 255]) }),
            expectedColorSpace: "srgb",
            required: true
          }),
          environmentMapIntensity: 0.5
        }
      })).toThrow(/Environment map texture binding validation failed/);
    } finally {
      renderer.dispose();
    }
  });

  it("rejects non-cube textures passed as renderer-level cube environment maps", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    try {
      expect(() => renderer.render({
        renderItems: [
          {
            geometry: Geometry.litTriangle(),
            material: new PBRMaterial(),
            label: "invalid-cube-env-map-pbr"
          }
        ],
        environmentLighting: {
          color: [1, 1, 1],
          intensity: 0.2,
          environmentCubeMapTexture: new TextureBinding({
            name: "u_environmentCubeMapTexture",
            texture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 128, 128, 255]) }),
            expectedColorSpace: "linear",
            required: true
          }),
          environmentMapIntensity: 0.5
        }
      })).toThrow(/Environment cube map texture must bind a cube texture/);
    } finally {
      renderer.dispose();
    }
  });

  it("packs uniform fields with 16-byte vector alignment", () => {
    const layout = new UniformLayout([
      { name: "count", type: "float" },
      { name: "color", type: "vec4" },
      { name: "matrix", type: "mat4" }
    ]);

    expect(layout.getField("count").offset).toBe(0);
    expect(layout.getField("color").offset).toBe(16);
    expect(layout.getField("matrix").offset).toBe(32);
    expect(layout.byteLength).toBe(96);
  });

  it("reports missing required texture bindings", () => {
    const missing = new TextureBinding({ name: "baseColorTexture", required: true });
    const present = new TextureBinding({ name: "normalTexture", texture: new Texture({ width: 1, height: 1 }), required: true });

    expect(missing.validate()).toEqual({
      ok: false,
      diagnostics: ["Missing required texture: baseColorTexture"],
      warnings: []
    });
    expect(present.validate().ok).toBe(true);
  });

  it("recognizes texture bindings across finalized package copies", () => {
    const binding = new TextureBinding({ name: "cross-package" });
    const peerCopy = Object.assign(Object.create(null), binding, { validate: () => binding.validate() });

    expect(peerCopy).not.toBeInstanceOf(TextureBinding);
    expect(isTextureBinding(peerCopy)).toBe(true);
  });

  it("accepts linear color textures while validating linear data-map contracts", () => {
    const library = createDefaultShaderLibrary();
    const device = new MockRenderDevice();
    const shader = device.createShaderProgram(library.compileSource("aura3d/pbr-textured"));
    const material = new TexturedPBRMaterial({
      baseColorTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 255, 255, 255]) }),
      normalTexture: new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([128, 128, 255, 255]) }),
      metallicRoughnessTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 128, 0, 255]) }),
      occlusionTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 255, 255, 255]) }),
      emissiveTexture: new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([0, 0, 0, 255]) })
    });

    let diagnostics: readonly string[] = [];
    try {
      new MaterialBinding().bind(material, shader);
    } catch (error) {
      diagnostics = (error as MaterialBindingError).diagnostics;
    }

    expect((material.getParameter("u_baseColorTexture") as TextureBinding).validate().ok).toBe(true);
    expect(diagnostics).toContain("Texture u_normalTexture colorSpace must be linear, got srgb");
    expect(new TextureBinding({
      name: "metallicRoughness",
      texture: new Texture({ width: 1, height: 1, colorSpace: "srgb" }),
      expectedColorSpace: "linear"
    }).validate().diagnostics).toContain("Texture metallicRoughness colorSpace must be linear, got srgb");
  });

  it("binds a normal-mapped PBR material with required UVs and normal texture uniforms", () => {
    const library = createDefaultShaderLibrary();
    const device = new MockRenderDevice();
    const shader = device.createShaderProgram(library.compileSource("aura3d/pbr-normal-map"));
    const material = new NormalMappedPBRMaterial({
      baseColor: [0.7, 0.7, 0.7, 1],
      normalTexture: new Texture({
        width: 1,
        height: 1,
        data: new Uint8Array([128, 128, 255, 255])
      }),
      normalSampler: new Sampler({ minFilter: "nearest", magFilter: "nearest" }),
      normalScale: 0.75
    });

    const binding = new MaterialBinding().bind(material, shader);

    expect(material.requiredAttributes).toEqual(["a_position", "a_normal", "a_tangent", "a_uv"]);
    expect(binding.uniforms.get("u_normalScale")).toBe(0.75);
    expect(binding.uniforms.get("u_normalTexture")).toBeInstanceOf(TextureBinding);
  });

	  it("binds textured PBR material slots for glTF base-color, normal, metallic-roughness, occlusion, and emissive textures", () => {
	    const library = createDefaultShaderLibrary();
	    const device = new MockRenderDevice();
	    const extensionSampler = new Sampler({ addressU: "repeat", addressV: "mirror-repeat" });
	    const options: TexturedPBRMaterialOptions = {
	      baseColor: [0.5, 0.6, 0.7, 1],
	      baseColorTexture: new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([255, 128, 64, 255]) }),
	      baseColorSampler: new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "repeat", addressV: "mirror-repeat" }),
	      baseColorTextureTransform: { offset: [0.25, 0.5], scale: [2, 3], rotation: 0.25 },
	      normalTexture: new Texture({ width: 1, height: 1, data: new Uint8Array([128, 128, 255, 255]) }),
	      normalSampler: new Sampler({ addressU: "mirror-repeat", addressV: "repeat" }),
	      normalTextureTransform: { offset: [0.1, 0.2], scale: [1, 1], rotation: 0 },
	      normalScale: 0.6,
	      metallicRoughnessTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 180, 64, 255]) }),
	      metallicRoughnessSampler: new Sampler({ addressU: "repeat", addressV: "repeat" }),
	      metallicRoughnessTextureTransform: { offset: [0.5, 0.25], scale: [1.5, 1.25], rotation: 0.1 },
	      occlusionTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 255, 255, 255]) }),
	      occlusionSampler: new Sampler({ addressU: "clamp-to-edge", addressV: "mirror-repeat" }),
	      occlusionTextureTransform: { offset: [0.05, 0.15], scale: [0.75, 0.5], rotation: 0.2 },
	      occlusionStrength: 0.4,
	      emissiveColor: [0.2, 0.3, 0.4],
	      emissiveStrength: 3,
	      emissiveTexture: new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([20, 30, 40, 255]) }),
	      emissiveSampler: new Sampler({ addressU: "repeat", addressV: "clamp-to-edge" }),
	      emissiveTextureTransform: { offset: [0.2, 0.1], scale: [2, 2], rotation: 0.3 },
	      clearcoatFactor: 0.6,
	      clearcoatTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([180, 255, 255, 255]) }),
	      clearcoatSampler: extensionSampler,
	      clearcoatTextureTransform: { offset: [0.11, 0.12], scale: [1.1, 1.2], rotation: 0.13 },
	      clearcoatRoughnessFactor: 0.25,
	      clearcoatRoughnessTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 90, 255, 255]) }),
	      clearcoatRoughnessSampler: extensionSampler,
	      clearcoatRoughnessTextureTransform: { offset: [0.21, 0.22], scale: [1.3, 1.4], rotation: 0.23 },
	      clearcoatNormalTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 128, 255, 255]) }),
	      clearcoatNormalSampler: extensionSampler,
	      clearcoatNormalTextureTransform: { offset: [0.31, 0.32], scale: [1.5, 1.6], rotation: 0.33 },
	      clearcoatNormalScale: 0.5,
	      transmissionFactor: 0.1,
	      transmissionTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([80, 255, 255, 255]) }),
	      transmissionSampler: extensionSampler,
	      transmissionTextureTransform: { offset: [0.41, 0.42], scale: [1.7, 1.8], rotation: 0.43 },
	      diffuseTransmissionFactor: 0.2,
	      diffuseTransmissionTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([96, 255, 255, 255]) }),
	      diffuseTransmissionSampler: extensionSampler,
	      diffuseTransmissionTextureTransform: { offset: [0.47, 0.48], scale: [1.65, 1.75], rotation: 0.49 },
	      diffuseTransmissionColorFactor: [0.55, 0.65, 0.75],
	      diffuseTransmissionColorTexture: new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([120, 140, 160, 255]) }),
	      diffuseTransmissionColorSampler: extensionSampler,
	      diffuseTransmissionColorTextureTransform: { offset: [0.57, 0.58], scale: [1.85, 1.95], rotation: 0.59 },
	      volumeThicknessFactor: 0.3,
	      volumeThicknessTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 90, 255, 255]) }),
	      volumeThicknessSampler: extensionSampler,
	      volumeThicknessTextureTransform: { offset: [0.44, 0.45], scale: [1.45, 1.55], rotation: 0.46 },
      volumeAttenuationDistance: 5,
      volumeAttenuationColor: [0.7, 0.8, 0.9],
      ior: 1.33,
	      specularFactor: 0.7,
	      specularTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 255, 255, 128]) }),
	      specularSampler: extensionSampler,
	      specularTextureTransform: { offset: [0.51, 0.52], scale: [1.9, 2], rotation: 0.53 },
	      specularColorFactor: [0.8, 0.9, 1],
	      specularColorTexture: new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([200, 220, 240, 255]) }),
	      specularColorSampler: extensionSampler,
	      specularColorTextureTransform: { offset: [0.61, 0.62], scale: [2.1, 2.2], rotation: 0.63 },
	      sheenColorFactor: [0.2, 0.3, 0.4],
	      sheenColorTexture: new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([20, 30, 40, 255]) }),
	      sheenColorSampler: extensionSampler,
	      sheenColorTextureTransform: { offset: [0.71, 0.72], scale: [2.3, 2.4], rotation: 0.73 },
	      sheenRoughnessFactor: 0.45,
	      sheenRoughnessTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 255, 255, 115]) }),
	      sheenRoughnessSampler: extensionSampler,
	      sheenRoughnessTextureTransform: { offset: [0.81, 0.82], scale: [2.5, 2.6], rotation: 0.83 },
	      anisotropyStrength: 0.5,
	      anisotropyTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 150, 220, 255]) }),
	      anisotropySampler: extensionSampler,
	      anisotropyTextureTransform: { offset: [0.91, 0.92], scale: [2.7, 2.8], rotation: 0.93 },
	      iridescenceFactor: 0.65,
	      iridescenceTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([190, 255, 255, 255]) }),
	      iridescenceSampler: extensionSampler,
	      iridescenceTextureTransform: { offset: [1.01, 1.02], scale: [2.9, 3], rotation: 1.03 },
      iridescenceIor: 1.45,
      iridescenceThicknessMinimum: 150,
	      iridescenceThicknessMaximum: 650,
	      iridescenceThicknessTexture: new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 120, 255, 255]) }),
	      iridescenceThicknessSampler: extensionSampler,
	      iridescenceThicknessTextureTransform: { offset: [1.11, 1.12], scale: [3.1, 3.2], rotation: 1.13 },
      dispersion: 12
    };
    // Materials lane (753269f0cb): every extension map at once exceeds WebGL2's 16 texture units; instead of the
    // old "16-sampler" refusal the material is accepted and its extension maps are packed into texture arrays.
    const packed = new TexturedPBRMaterial(options);
    const packPlan = lobeTexturePackPlan(packed);
    expect(packPlan).toBeDefined();
    for (const key of Object.keys(options)) {
      if (!key.endsWith("Texture") || ["baseColorTexture", "normalTexture", "metallicRoughnessTexture", "occlusionTexture", "emissiveTexture"].includes(key)) continue;
      expect(packPlan!.slots[key.slice(0, -"Texture".length)], `${key} packed`).toBeDefined();
    }
    packed.dispose();
    const coreSlots = ["baseColor", "normal", "metallicRoughness", "occlusion", "emissive"];
    const family = (slots: string[]) => new TexturedPBRMaterial(Object.fromEntries(
      Object.entries(options).filter(([key]) => !key.endsWith("Texture") || [...coreSlots, ...slots].some(slot => key === `${slot}Texture`))
    ) as TexturedPBRMaterialOptions);
    const material = family(["clearcoat", "clearcoatRoughness", "clearcoatNormal"]);
    const transmissionMaterial = family(["transmission", "diffuseTransmission", "diffuseTransmissionColor", "volumeThickness"]);
    const specularMaterial = family(["specular", "specularColor", "sheenColor", "sheenRoughness", "anisotropy"]);
    const iridescenceMaterial = family(["iridescence", "iridescenceThickness"]);
    const bindFamily = (value: TexturedPBRMaterial) => {
      const source = library.compileVariant(DEFAULT_TEXTURED_PBR_SHADER_NAME, value.shaderVariant!);
      expect([...source.fragment.matchAll(/\buniform\s+sampler(?:2D|Cube)\s+/g)].length).toBeLessThanOrEqual(16);
      for (const [key, texture] of Object.entries(options)) {
        if (!key.endsWith("Texture") || !(texture instanceof Texture)) continue;
        if ((value.getParameter(`u_${key}`) as TextureBinding | undefined)?.texture !== texture) continue;
        expect(source.fragment).toContain(`u_${key}`);
      }
      return new MaterialBinding().bind(value, device.createShaderProgram(source));
    };
    const transmissionBinding = bindFamily(transmissionMaterial);
    const specularBinding = bindFamily(specularMaterial);
    const iridescenceBinding = bindFamily(iridescenceMaterial);

    const binding = bindFamily(material);

    expect(material.shaderVariant).toBe(DEFAULT_TEXTURED_PBR_CLEARCOAT_TEXTURES_VARIANT);
    expect(material.requiredAttributes).toEqual(["a_position", "a_normal", "a_uv", "a_tangent"]);
    expect(binding.uniforms.get("u_baseColorTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_normalTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_normalTextureEnabled")).toBe(1);
    expect(binding.uniforms.get("u_metallicRoughnessTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_occlusionTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_emissiveTexture")).toBeInstanceOf(TextureBinding);
	    expect(binding.uniforms.get("u_baseColorTextureOffset")).toEqual([0.25, 0.5]);
	    expect(binding.uniforms.get("u_baseColorTextureScale")).toEqual([2, 3]);
	    expect(binding.uniforms.get("u_baseColorTextureRotation")).toBe(0.25);
	    expect(binding.uniforms.get("u_baseColorTextureWrap")).toEqual([1, 2]);
	    expect(binding.uniforms.get("u_normalTextureOffset")).toEqual([0.1, 0.2]);
	    expect(binding.uniforms.get("u_normalTextureWrap")).toEqual([2, 1]);
	    expect(binding.uniforms.get("u_normalScale")).toBe(0.6);
	    expect(binding.uniforms.get("u_metallicRoughnessTextureOffset")).toEqual([0.5, 0.25]);
	    expect(binding.uniforms.get("u_metallicRoughnessTextureScale")).toEqual([1.5, 1.25]);
	    expect(binding.uniforms.get("u_metallicRoughnessTextureRotation")).toBe(0.1);
	    expect(binding.uniforms.get("u_metallicRoughnessTextureWrap")).toEqual([1, 1]);
	    expect(binding.uniforms.get("u_occlusionTextureOffset")).toEqual([0.05, 0.15]);
	    expect(binding.uniforms.get("u_occlusionTextureScale")).toEqual([0.75, 0.5]);
	    expect(binding.uniforms.get("u_occlusionTextureRotation")).toBe(0.2);
	    expect(binding.uniforms.get("u_occlusionTextureWrap")).toEqual([0, 2]);
	    expect(binding.uniforms.get("u_occlusionStrength")).toBe(0.4);
	    expect(binding.uniforms.get("u_emissiveStrength")).toBe(3);
    expect(binding.uniforms.get("u_clearcoatFactor")).toBe(0.6);
    expect(binding.uniforms.get("u_clearcoatTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_clearcoatTextureEnabled")).toBe(1);
    expect((binding.uniforms.get("u_clearcoatTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(binding.uniforms.get("u_clearcoatTextureOffset")).toEqual([0.11, 0.12]);
	    expect(binding.uniforms.get("u_clearcoatTextureScale")).toEqual([1.1, 1.2]);
	    expect(binding.uniforms.get("u_clearcoatTextureRotation")).toBe(0.13);
	    expect(binding.uniforms.get("u_clearcoatTextureWrap")).toEqual([1, 2]);
    expect(binding.uniforms.get("u_clearcoatRoughnessFactor")).toBe(0.25);
    expect(binding.uniforms.get("u_clearcoatRoughnessTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_clearcoatRoughnessTextureEnabled")).toBe(1);
    expect((binding.uniforms.get("u_clearcoatRoughnessTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(binding.uniforms.get("u_clearcoatRoughnessTextureOffset")).toEqual([0.21, 0.22]);
	    expect(binding.uniforms.get("u_clearcoatRoughnessTextureScale")).toEqual([1.3, 1.4]);
	    expect(binding.uniforms.get("u_clearcoatRoughnessTextureRotation")).toBe(0.23);
	    expect(binding.uniforms.get("u_clearcoatRoughnessTextureWrap")).toEqual([1, 2]);
	    expect(binding.uniforms.get("u_clearcoatNormalTexture")).toBeInstanceOf(TextureBinding);
    expect(binding.uniforms.get("u_clearcoatNormalTextureEnabled")).toBe(1);
    expect((binding.uniforms.get("u_clearcoatNormalTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(binding.uniforms.get("u_clearcoatNormalTextureOffset")).toEqual([0.31, 0.32]);
	    expect(binding.uniforms.get("u_clearcoatNormalTextureScale")).toEqual([1.5, 1.6]);
	    expect(binding.uniforms.get("u_clearcoatNormalTextureRotation")).toBe(0.33);
	    expect(binding.uniforms.get("u_clearcoatNormalTextureWrap")).toEqual([1, 2]);
	    expect(binding.uniforms.get("u_clearcoatNormalScale")).toBe(0.5);
    expect(transmissionBinding.uniforms.get("u_transmissionFactor")).toBe(0.1);
    expect(transmissionBinding.uniforms.get("u_transmissionTexture")).toBeInstanceOf(TextureBinding);
    expect(transmissionBinding.uniforms.get("u_transmissionTextureEnabled")).toBe(1);
    expect((transmissionBinding.uniforms.get("u_transmissionTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(transmissionBinding.uniforms.get("u_transmissionTextureOffset")).toEqual([0.41, 0.42]);
	    expect(transmissionBinding.uniforms.get("u_transmissionTextureScale")).toEqual([1.7, 1.8]);
	    expect(transmissionBinding.uniforms.get("u_transmissionTextureRotation")).toBe(0.43);
	    expect(transmissionBinding.uniforms.get("u_transmissionTextureWrap")).toEqual([1, 2]);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionFactor")).toBe(0.2);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionTexture")).toBeInstanceOf(TextureBinding);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionTextureEnabled")).toBe(1);
	    expect((transmissionBinding.uniforms.get("u_diffuseTransmissionTexture") as TextureBinding).expectedColorSpace).toBe("linear");
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionTextureOffset")).toEqual([0.47, 0.48]);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionTextureScale")).toEqual([1.65, 1.75]);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionTextureRotation")).toBe(0.49);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionTextureWrap")).toEqual([1, 2]);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionColorFactor")).toEqual([0.55, 0.65, 0.75]);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionColorTexture")).toBeInstanceOf(TextureBinding);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionColorTextureEnabled")).toBe(1);
    expect((transmissionBinding.uniforms.get("u_diffuseTransmissionColorTexture") as TextureBinding).texture?.colorSpace).toBe("srgb");
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionColorTextureOffset")).toEqual([0.57, 0.58]);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionColorTextureScale")).toEqual([1.85, 1.95]);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionColorTextureRotation")).toBe(0.59);
	    expect(transmissionBinding.uniforms.get("u_diffuseTransmissionColorTextureWrap")).toEqual([1, 2]);
	    expect(transmissionBinding.uniforms.get("u_volumeThicknessFactor")).toBe(0.3);
    expect(transmissionBinding.uniforms.get("u_volumeThicknessTexture")).toBeInstanceOf(TextureBinding);
    expect(transmissionBinding.uniforms.get("u_volumeThicknessTextureEnabled")).toBe(1);
    expect((transmissionBinding.uniforms.get("u_volumeThicknessTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(transmissionBinding.uniforms.get("u_volumeThicknessTextureOffset")).toEqual([0.44, 0.45]);
	    expect(transmissionBinding.uniforms.get("u_volumeThicknessTextureScale")).toEqual([1.45, 1.55]);
	    expect(transmissionBinding.uniforms.get("u_volumeThicknessTextureRotation")).toBe(0.46);
	    expect(transmissionBinding.uniforms.get("u_volumeThicknessTextureWrap")).toEqual([1, 2]);
	    expect(transmissionBinding.uniforms.get("u_volumeAttenuationDistance")).toBe(5);
    expect(transmissionBinding.uniforms.get("u_volumeAttenuationColor")).toEqual([0.7, 0.8, 0.9]);
    expect(binding.uniforms.get("u_ior")).toBe(1.33);
    expect(specularBinding.uniforms.get("u_specularFactor")).toBe(0.7);
    expect(specularBinding.uniforms.get("u_specularTexture")).toBeInstanceOf(TextureBinding);
    expect(specularBinding.uniforms.get("u_specularTextureEnabled")).toBe(1);
    expect((specularBinding.uniforms.get("u_specularTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(specularBinding.uniforms.get("u_specularTextureOffset")).toEqual([0.51, 0.52]);
	    expect(specularBinding.uniforms.get("u_specularTextureScale")).toEqual([1.9, 2]);
	    expect(specularBinding.uniforms.get("u_specularTextureRotation")).toBe(0.53);
	    expect(specularBinding.uniforms.get("u_specularTextureWrap")).toEqual([1, 2]);
	    expect(specularBinding.uniforms.get("u_specularColorFactor")).toEqual([0.8, 0.9, 1]);
    expect(specularBinding.uniforms.get("u_specularColorTexture")).toBeInstanceOf(TextureBinding);
    expect(specularBinding.uniforms.get("u_specularColorTextureEnabled")).toBe(1);
    expect((specularBinding.uniforms.get("u_specularColorTexture") as TextureBinding).texture?.colorSpace).toBe("srgb");
    expect(specularBinding.uniforms.get("u_specularColorTextureOffset")).toEqual([0.61, 0.62]);
	    expect(specularBinding.uniforms.get("u_specularColorTextureScale")).toEqual([2.1, 2.2]);
	    expect(specularBinding.uniforms.get("u_specularColorTextureRotation")).toBe(0.63);
	    expect(specularBinding.uniforms.get("u_specularColorTextureWrap")).toEqual([1, 2]);
	    expect(specularBinding.uniforms.get("u_sheenColorFactor")).toEqual([0.2, 0.3, 0.4]);
    expect(specularBinding.uniforms.get("u_sheenColorTexture")).toBeInstanceOf(TextureBinding);
    expect(specularBinding.uniforms.get("u_sheenColorTextureEnabled")).toBe(1);
    expect((specularBinding.uniforms.get("u_sheenColorTexture") as TextureBinding).texture?.colorSpace).toBe("srgb");
    expect(specularBinding.uniforms.get("u_sheenColorTextureOffset")).toEqual([0.71, 0.72]);
	    expect(specularBinding.uniforms.get("u_sheenColorTextureScale")).toEqual([2.3, 2.4]);
	    expect(specularBinding.uniforms.get("u_sheenColorTextureRotation")).toBe(0.73);
	    expect(specularBinding.uniforms.get("u_sheenColorTextureWrap")).toEqual([1, 2]);
	    expect(specularBinding.uniforms.get("u_sheenRoughnessFactor")).toBe(0.45);
    expect(specularBinding.uniforms.get("u_sheenRoughnessTexture")).toBeInstanceOf(TextureBinding);
    expect(specularBinding.uniforms.get("u_sheenRoughnessTextureEnabled")).toBe(1);
    expect((specularBinding.uniforms.get("u_sheenRoughnessTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(specularBinding.uniforms.get("u_sheenRoughnessTextureOffset")).toEqual([0.81, 0.82]);
	    expect(specularBinding.uniforms.get("u_sheenRoughnessTextureScale")).toEqual([2.5, 2.6]);
	    expect(specularBinding.uniforms.get("u_sheenRoughnessTextureRotation")).toBe(0.83);
	    expect(specularBinding.uniforms.get("u_sheenRoughnessTextureWrap")).toEqual([1, 2]);
	    expect(specularBinding.uniforms.get("u_anisotropyStrength")).toBe(0.5);
    expect(specularBinding.uniforms.get("u_anisotropyTexture")).toBeInstanceOf(TextureBinding);
    expect(specularBinding.uniforms.get("u_anisotropyTextureEnabled")).toBe(1);
    expect((specularBinding.uniforms.get("u_anisotropyTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(specularBinding.uniforms.get("u_anisotropyTextureOffset")).toEqual([0.91, 0.92]);
	    expect(specularBinding.uniforms.get("u_anisotropyTextureScale")).toEqual([2.7, 2.8]);
	    expect(specularBinding.uniforms.get("u_anisotropyTextureRotation")).toBe(0.93);
	    expect(specularBinding.uniforms.get("u_anisotropyTextureWrap")).toEqual([1, 2]);
	    expect(iridescenceBinding.uniforms.get("u_iridescenceFactor")).toBe(0.65);
    expect(iridescenceBinding.uniforms.get("u_iridescenceTexture")).toBeInstanceOf(TextureBinding);
    expect(iridescenceBinding.uniforms.get("u_iridescenceTextureEnabled")).toBe(1);
    expect((iridescenceBinding.uniforms.get("u_iridescenceTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(iridescenceBinding.uniforms.get("u_iridescenceTextureOffset")).toEqual([1.01, 1.02]);
	    expect(iridescenceBinding.uniforms.get("u_iridescenceTextureScale")).toEqual([2.9, 3]);
	    expect(iridescenceBinding.uniforms.get("u_iridescenceTextureRotation")).toBe(1.03);
	    expect(iridescenceBinding.uniforms.get("u_iridescenceTextureWrap")).toEqual([1, 2]);
	    expect(iridescenceBinding.uniforms.get("u_iridescenceIor")).toBe(1.45);
    expect(iridescenceBinding.uniforms.get("u_iridescenceThicknessMinimum")).toBe(150);
    expect(iridescenceBinding.uniforms.get("u_iridescenceThicknessMaximum")).toBe(650);
    expect(iridescenceBinding.uniforms.get("u_iridescenceThicknessTexture")).toBeInstanceOf(TextureBinding);
    expect(iridescenceBinding.uniforms.get("u_iridescenceThicknessTextureEnabled")).toBe(1);
    expect((iridescenceBinding.uniforms.get("u_iridescenceThicknessTexture") as TextureBinding).expectedColorSpace).toBe("linear");
    expect(iridescenceBinding.uniforms.get("u_iridescenceThicknessTextureOffset")).toEqual([1.11, 1.12]);
	    expect(iridescenceBinding.uniforms.get("u_iridescenceThicknessTextureScale")).toEqual([3.1, 3.2]);
	    expect(iridescenceBinding.uniforms.get("u_iridescenceThicknessTextureRotation")).toBe(1.13);
	    expect(iridescenceBinding.uniforms.get("u_iridescenceThicknessTextureWrap")).toEqual([1, 2]);
	    expect(binding.uniforms.get("u_dispersion")).toBe(12);
	    expect(binding.uniforms.get("u_emissiveTextureOffset")).toEqual([0.2, 0.1]);
	    expect(binding.uniforms.get("u_emissiveTextureWrap")).toEqual([1, 0]);
	  });

  it("selects sampler-budgeted textured PBR shader variants for advanced extension texture groups", () => {
    const linearPixel = () => new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 255, 255, 255]) });
    const srgbPixel = () => new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([255, 255, 255, 255]) });

    expect(new TexturedPBRMaterial({ clearcoatTexture: linearPixel() }).shaderVariant).toBe(DEFAULT_TEXTURED_PBR_CLEARCOAT_TEXTURES_VARIANT);
    expect(new TexturedPBRMaterial({ transmissionTexture: linearPixel() }).shaderVariant).toBe(DEFAULT_TEXTURED_PBR_TRANSMISSION_VOLUME_TEXTURES_VARIANT);
    expect(new TexturedPBRMaterial({ sheenColorTexture: srgbPixel() }).shaderVariant).toBe(DEFAULT_TEXTURED_PBR_SPECULAR_SHEEN_ANISOTROPY_TEXTURES_VARIANT);
    expect(new TexturedPBRMaterial({ iridescenceTexture: linearPixel() }).shaderVariant).toBe(DEFAULT_TEXTURED_PBR_IRIDESCENCE_TEXTURES_VARIANT);
    expect(new TexturedPBRMaterial({ clearcoatTexture: linearPixel(), transmissionTexture: linearPixel() }).shaderVariant).toBe(DEFAULT_TEXTURED_PBR_CLEARCOAT_TRANSMISSION_VOLUME_TEXTURES_VARIANT);
    expect(new TexturedPBRMaterial({ clearcoatTexture: linearPixel(), specularTexture: linearPixel() }).shaderVariant).toBe(DEFAULT_TEXTURED_PBR_CLEARCOAT_SPECULAR_TEXTURES_VARIANT);
    expect(new TexturedPBRMaterial({ clearcoatTexture: linearPixel(), sheenColorTexture: srgbPixel() }).shaderVariant).toBe("clearcoat-sheen-anisotropy-textures");
    expect(new TexturedPBRMaterial({ specularTexture: linearPixel(), iridescenceTexture: linearPixel() }).shaderVariant).toBe(DEFAULT_TEXTURED_PBR_SPECULAR_SHEEN_ANISOTROPY_IRIDESCENCE_TEXTURES_VARIANT);
    expect(new TexturedPBRMaterial({ baseColorTexture: srgbPixel() }).shaderVariant).toBeUndefined();
  });

  it("exposes bindable extension texture enable uniforms for GLTF material overrides", () => {
    const linearPixel = () => new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 255, 255, 255]) });
    const srgbPixel = () => new Texture({ width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([255, 255, 255, 255]) });
    const material = new TexturedPBRMaterial({
      clearcoatTexture: linearPixel(),
      clearcoatRoughnessTexture: linearPixel(),
      clearcoatNormalTexture: linearPixel(),
      specularTexture: linearPixel(),
      specularColorTexture: srgbPixel()
    });
    const iridescenceMaterial = new TexturedPBRMaterial({
      iridescenceTexture: linearPixel(),
      iridescenceThicknessTexture: linearPixel()
    });

    expect(material.getParameter("u_clearcoatTextureEnabled")).toBe(1);
    expect(material.getParameter("u_clearcoatRoughnessTextureEnabled")).toBe(1);
    expect(material.getParameter("u_clearcoatNormalTextureEnabled")).toBe(1);
    expect(material.getParameter("u_specularTextureEnabled")).toBe(1);
    expect(material.getParameter("u_specularColorTextureEnabled")).toBe(1);
    expect(iridescenceMaterial.getParameter("u_iridescenceTextureEnabled")).toBe(1);
    expect(iridescenceMaterial.getParameter("u_iridescenceThicknessTextureEnabled")).toBe(1);

    material.setParameter("u_specularTextureEnabled", 0);
    material.setParameter("u_clearcoatNormalTextureEnabled", 0);
    iridescenceMaterial.setParameter("u_iridescenceTextureEnabled", 0);

    expect(material.getParameter("u_specularTextureEnabled")).toBe(0);
    expect(material.getParameter("u_clearcoatNormalTextureEnabled")).toBe(0);
    expect(iridescenceMaterial.getParameter("u_iridescenceTextureEnabled")).toBe(0);
    expect(material.uniformSchema.some((uniform) => uniform.name === "u_specularTextureEnabled")).toBe(true);
    expect(material.uniformSchema.some((uniform) => uniform.name === "u_clearcoatNormalTextureEnabled")).toBe(true);
    expect(iridescenceMaterial.uniformSchema.some((uniform) => uniform.name === "u_iridescenceTextureEnabled")).toBe(true);
  });

  it("collects scene lights and packs direct-light uniform data deterministically", () => {
    const scene = new Scene();
    const sun = scene.createLight("directional", "sun");
    sun.intensity = 4;
    sun.color = new Vector3(1, 0.9, 0.8);
    sun.castsShadow = true;
    scene.root.addChild(sun);

    const fill = scene.createLight("point", "fill") as PointLight;
    fill.intensity = 2;
    fill.color = new Vector3(0.2, 0.4, 1);
    fill.range = 5;
    fill.castsShadow = true;
    fill.transform.setPosition(1, 2, 3);
    scene.root.addChild(fill);

    const spot = scene.createLight("spot", "spot") as SpotLight;
    spot.intensity = 1;
    spot.color = [1, 0.5, 0.25];
    spot.angle = Math.PI / 6;
    spot.penumbra = 0.25;
    spot.range = 7;
    spot.castsShadow = true;
    spot.transform.setPosition(0, 0, 2);
    scene.root.addChild(spot);

    const lights = new LightCollector().collect(scene);
    const packed = LightUniforms.pack(lights);

    expect(lights.map((light) => light.source.name)).toEqual(["sun", "fill", "spot"]);
    expect(lights.map((light) => light.castsShadow)).toEqual([true, true, true]);
    expect(packed.lightCount).toBe(3);
    expect(Array.from(packed.data.slice(0, 4))).toEqual([
      expect.closeTo(1),
      expect.closeTo(0.9),
      expect.closeTo(0.8),
      expect.closeTo(4)
    ]);
    expect(Array.from(packed.data.slice(24, 28))).toEqual([
      expect.closeTo(0.2),
      expect.closeTo(0.4),
      expect.closeTo(1),
      expect.closeTo(2)
    ]);
    expect(Array.from(packed.data.slice(28, 32))).toEqual([1, 2, 3, 5]);
    expect(Array.from(packed.data.slice(36, 40))).toEqual([0, 0, 1, 1]);
    expect(Array.from(packed.data.slice(56, 60))).toEqual([
      expect.closeTo(0),
      expect.closeTo(0),
      expect.closeTo(-1),
      2
    ]);
    expect(Array.from(packed.data.slice(52, 56))).toEqual([0, 0, 2, 7]);
    expect(Array.from(packed.data.slice(60, 64))).toEqual([
      expect.closeTo(Math.PI / 6),
      expect.closeTo(0.25),
      1,
      1
    ]);
  });

  it("preserves point and spot decay in uniform and clustered packets", () => {
    const scene = new Scene();
    const point = scene.createLight("point", "point") as PointLight;
    const spot = scene.createLight("spot", "spot") as SpotLight;
    const fallback = scene.createLight("point", "default");
    point.decay = 0;
    spot.decay = 1.5;
    scene.root.addChild(point);
    scene.root.addChild(spot);
    scene.root.addChild(fallback);
    const collected = new LightCollector().collect(scene);
    const direct = LightUniforms.pack(collected).data;
    const clustered = createClusteredForwardLighting(collected, 64, 64);
    try {
      const tiled = clustered.lightData.texture!.textureLevels[0]!.data as Float32Array;
      const decaySlot = (index: number) => index * LightUniforms.floatsPerLight + 16;
      expect([0, 1, 2].map(index => direct[decaySlot(index)])).toEqual([0, 1.5, 2]);
      expect([0, 1, 2].map(index => tiled[decaySlot(index)])).toEqual([0, 1.5, 2]);
    } finally {
      clustered.dispose();
    }
  });

  it("collects rectangular emitters with finite dimensions and orientation data", () => {
    const scene = new Scene();
    const panel = scene.createLight("rect-area", "key-panel") as RectAreaLight;
    panel.color = [0.8, 0.9, 1];
    panel.intensity = 12;
    panel.width = 3;
    panel.height = 1.5;
    panel.range = 18;
    panel.castsShadow = true;
    panel.transform.setPosition(2, 4, 6);
    scene.root.addChild(panel);

    const [collected] = new LightCollector().collect(scene);
    const packed = LightUniforms.pack([collected!]);

    expect(collected).toMatchObject({
      kind: "rect-area",
      position: [2, 4, 6],
      direction: [0, 0, -1],
      right: [1, 0, 0],
      up: [0, 1, 0],
      range: 18,
      width: 3,
      height: 1.5
    });
    expect(Array.from(packed.data.slice(8, 16))).toEqual([0, 0, -1, 3, 3, 1.5, 0, 1]);
    expect(Array.from(packed.data.slice(16, 24))).toEqual([1, 0, 0, 0, 0, 1, 0, 0]);
  });

  it("keeps packed direct-light uniforms aligned with shader storage declarations", () => {
    const library = createDefaultShaderLibrary();
    const expectedVec4Slots = MAX_DIRECT_LIGHTS * LightUniforms.vec4sPerLight;
    const expectedFloatSlots = MAX_DIRECT_LIGHTS * LightUniforms.floatsPerLight;
    const lightDataField = LightUniforms.layout.getField("u_lightData");
    const shaders = [
      DEFAULT_PBR_SHADER_NAME,
      DEFAULT_INSTANCED_PBR_SHADER_NAME,
      DEFAULT_SKINNED_LIT_SHADER_NAME,
      DEFAULT_NORMAL_MAPPED_PBR_SHADER_NAME,
      DEFAULT_TEXTURED_PBR_SHADER_NAME
    ];

    expect(lightDataField.type).toBe("vec4");
    expect(lightDataField.arrayLength).toBe(expectedVec4Slots);
    expect(LightUniforms.pack([]).data.length).toBe(expectedFloatSlots);
    for (const shaderName of shaders) {
      const source = library.compileSource(shaderName).fragment;
      expect(source).toContain(`uniform vec4 u_lightData[${expectedVec4Slots}];`);
      expect(source).not.toContain("uniform vec4 u_lightData[32];");
    }
  });

  it("keeps all 16 direct lights at the exact interim boundary without degradation", () => {
    const scene = new Scene();
    for (let index = 1; index <= MAX_DIRECT_LIGHTS; index += 1) {
      const light = scene.createLight("point", `boundary-light-${index.toString().padStart(2, "0")}`) as PointLight;
      light.intensity = index;
      scene.root.addChild(light);
    }

    const collected = new LightCollector().collect(scene);
    const packed = LightUniforms.pack([...collected].reverse());

    expect(MAX_DIRECT_LIGHTS).toBe(16);
    expect(packed.lightCount).toBe(MAX_DIRECT_LIGHTS);
    expect(packed.diagnostics).toMatchObject({
      source: "LightUniforms.pack",
      strategy: "intensity-times-relative-luminance",
      order: "input",
      requestedMaxLights: MAX_DIRECT_LIGHTS,
      maxLights: MAX_DIRECT_LIGHTS,
      capacityClamped: false,
      requestedCount: MAX_DIRECT_LIGHTS,
      selectedCount: MAX_DIRECT_LIGHTS,
      droppedCount: 0,
      degraded: false,
      dropped: []
    });
    expect(packed.diagnostics.selected.map((entry) => entry.sourceName)).toEqual(
      Array.from(
        { length: MAX_DIRECT_LIGHTS },
        (_unused, index) => `boundary-light-${(index + 1).toString().padStart(2, "0")}`
      )
    );
    expect(packed.diagnostics.selected.map((entry) => entry.contribution)).toEqual(
      Array.from({ length: MAX_DIRECT_LIGHTS }, (_unused, index) => index + 1)
    );
    expect(packed.diagnostics.message).toContain("dropped 0");
  });

  it("degrades above 16 lights by deterministically retaining the highest contributors", () => {
    const scene = new Scene();
    const highIntensityDark = scene.createLight("point", "high-intensity-dark") as PointLight;
    highIntensityDark.intensity = 100;
    highIntensityDark.color = [0, 0, 0];
    scene.root.addChild(highIntensityDark);
    for (let contribution = 1; contribution <= MAX_DIRECT_LIGHTS + 1; contribution += 1) {
      const light = scene.createLight("point", `contribution-${contribution.toString().padStart(2, "0")}`) as PointLight;
      light.intensity = contribution;
      light.color = contribution === 1 ? [0, 0, 0] : [1, 1, 1];
      scene.root.addChild(light);
    }

    const collected = new LightCollector().collect(scene);
    const packed = LightUniforms.pack(collected);
    const repackedFromReverseOrder = LightUniforms.pack([...collected].reverse());
    const packedWithRequestedCapacityAboveCap = LightUniforms.pack(collected, MAX_DIRECT_LIGHTS + 2);
    const expectedSelectedNames = Array.from(
      { length: MAX_DIRECT_LIGHTS },
      (_unused, index) => `contribution-${(MAX_DIRECT_LIGHTS + 1 - index).toString().padStart(2, "0")}`
    );

    expect(collected).toHaveLength(MAX_DIRECT_LIGHTS + 2);
    expect(packed.lightCount).toBe(MAX_DIRECT_LIGHTS);
    expect(packed.diagnostics).toMatchObject({
      source: "LightUniforms.pack",
      strategy: "intensity-times-relative-luminance",
      order: "contribution-descending",
      requestedMaxLights: MAX_DIRECT_LIGHTS,
      maxLights: MAX_DIRECT_LIGHTS,
      capacityClamped: false,
      requestedCount: MAX_DIRECT_LIGHTS + 2,
      selectedCount: MAX_DIRECT_LIGHTS,
      droppedCount: 2,
      degraded: true
    });
    expect(packed.diagnostics.selected.map((entry) => entry.sourceName)).toEqual(expectedSelectedNames);
    expect(packed.diagnostics.selected.map((entry) => entry.contribution)).toEqual(
      Array.from({ length: MAX_DIRECT_LIGHTS }, (_unused, index) => MAX_DIRECT_LIGHTS + 1 - index)
    );
    expect(packed.diagnostics.dropped.map((entry) => [entry.sourceName, entry.contribution])).toEqual([
      ["contribution-01", 0],
      ["high-intensity-dark", 0]
    ]);
    expect(repackedFromReverseOrder.diagnostics.selected).toEqual(packed.diagnostics.selected);
    expect(repackedFromReverseOrder.diagnostics.dropped).toEqual(packed.diagnostics.dropped);
    expect(repackedFromReverseOrder.data).toEqual(packed.data);
    expect(packedWithRequestedCapacityAboveCap.data).toEqual(packed.data);
    expect(packedWithRequestedCapacityAboveCap.diagnostics).toMatchObject({
      requestedMaxLights: MAX_DIRECT_LIGHTS + 2,
      maxLights: MAX_DIRECT_LIGHTS,
      capacityClamped: true,
      requestedCount: MAX_DIRECT_LIGHTS + 2,
      selectedCount: MAX_DIRECT_LIGHTS,
      droppedCount: 2,
      degraded: true
    });
    expect(packedWithRequestedCapacityAboveCap.diagnostics.message).toContain(
      `Requested capacity ${MAX_DIRECT_LIGHTS + 2} was clamped to the interim limit ${MAX_DIRECT_LIGHTS}`
    );
    expect(packed.diagnostics.message).toContain("dropped 2");
    expect(packed.diagnostics.message).toContain(`Selected: ${expectedSelectedNames.join(", ")}`);
    expect(Array.from(packed.data.slice(0, 4))).toEqual([1, 1, 1, MAX_DIRECT_LIGHTS + 1]);
    expect(Array.from(packed.data.slice(
      (MAX_DIRECT_LIGHTS - 1) * LightUniforms.floatsPerLight,
      (MAX_DIRECT_LIGHTS - 1) * LightUniforms.floatsPerLight + 4
    ))).toEqual([1, 1, 1, 2]);
  });

  it("builds a screen-tile clustered light grid without dropping the seventeenth light", () => {
    const scene = new Scene();
    for (let index = 1; index <= MAX_DIRECT_LIGHTS + 1; index += 1) {
      const light = scene.createLight("directional", `cluster-light-${index}`);
      light.intensity = index;
      light.color = [index / (MAX_DIRECT_LIGHTS + 1), 0.25, 0.5];
      scene.root.addChild(light);
    }
    const collected = new LightCollector().collect(scene);
    const clustered = createClusteredForwardLighting(collected, 129, 65);
    const lightPixels = clustered.lightData.texture?.textureLevels[0]?.data as Float32Array;
    const indexPixels = clustered.lightIndices.texture?.textureLevels[0]?.data as Float32Array;

    expect(clustered.diagnostics).toEqual({
      source: "createClusteredForwardLighting",
      mode: "screen-tile-texture-grid",
      gridWidth: 3,
      gridHeight: 2,
      clusterCount: 6,
      depthSlices: 1,
      dirtyClusters: 6,
      repackedLights: 17,
      selectedIds: Array.from({ length: 6 }, () => collected.map(light => light.source.id)),
      droppedPerCluster: [0, 0, 0, 0, 0, 0],
      binMilliseconds: expect.any(Number),
      packetMilliseconds: expect.any(Number),
      computeSubmitMilliseconds: null,
      viewportWidth: 129,
      viewportHeight: 65,
      requestedLightCount: 17,
      indexedLightCount: 17,
      maxLightsPerCluster: 64,
      maxIndexedLightsInCluster: 17,
      totalLightReferences: 102,
      culledLightCount: 0,
      droppedLightCount: 0,
      overBudgetClusterCount: 0,
      maxRequestedLightsInCluster: 17,
      requestedPerCluster: [17, 17, 17, 17, 17, 17],
      indexedPerCluster: [17, 17, 17, 17, 17, 17],
      fallbackPolicy: "none",
      warnings: []
    });
    expect(clustered.lightData.texture).toMatchObject({ width: 6, height: 17, format: "rgba32f" });
    expect(clustered.lightIndices.texture).toMatchObject({ width: 64, height: 6, format: "rgba32f" });
    expect(lightPixels[3]).toBe(17);
    expect(lightPixels[(16 * 24) + 3]).toBe(1);
    expect(Array.from(indexPixels.slice(0, 8))).toEqual([0, 17, 0, 0, 1, 17, 0, 0]);

    clustered.dispose();
    expect(clustered.lightData.texture?.disposed).toBe(true);
    expect(clustered.lightIndices.texture?.disposed).toBe(true);
  });

  it("assigns local lights only to projected screen tiles", () => {
    const scene = new Scene();
    const left = scene.createLight("point", "cluster-left") as PointLight;
    left.intensity = 2;
    left.range = 0.05;
    left.transform.setPosition(-0.8, 0, 0);
    scene.root.addChild(left);
    const right = scene.createLight("point", "cluster-right") as PointLight;
    right.intensity = 1;
    right.range = 0.05;
    right.transform.setPosition(0.8, 0, 0);
    scene.root.addChild(right);
    const clustered = createClusteredForwardLighting(
      new LightCollector().collect(scene),
      192,
      64,
      new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    );
    const indices = clustered.lightIndices.texture?.textureLevels[0]?.data as Float32Array;

    expect(clustered.diagnostics).toMatchObject({
      gridWidth: 3,
      gridHeight: 1,
      requestedLightCount: 2,
      indexedLightCount: 2,
      maxIndexedLightsInCluster: 1,
      totalLightReferences: 2,
      culledLightCount: 0,
      droppedLightCount: 0
    });
    expect(Array.from(indices.slice(0, 8))).toEqual([0, 1, 0, 0, 0, 0, 0, 0]);
    expect(indices[64 * 4 + 1]).toBe(0);
    expect(Array.from(indices.slice(128 * 4, 128 * 4 + 8))).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
    clustered.dispose();
  });

  it("indexes unlimited point and spot lights even when their emitters are offscreen", () => {
    const scene = new Scene();
    for (const kind of ["point", "spot"] as const) {
      const light = scene.createLight(kind, kind);
      light.transform.setPosition(-3, 0, 0);
      scene.root.addChild(light);
    }
    const lights = new LightCollector().collect(scene);
    const clustered = createClusteredForwardLighting(
      lights.map(light => ({ ...light, range: 0 })),
      192,
      64,
      new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    );
    try {
      expect(clustered.diagnostics.indexedPerCluster).toEqual([2, 2, 2]);
      expect(clustered.diagnostics.culledLightCount).toBe(0);
    } finally {
      clustered.dispose();
    }
  });

  it("filters disabled and layer-mismatched lights while enforcing max light ordering", () => {
    const scene = new Scene();
    const key = scene.createLight("directional", "key");
    key.intensity = 3;
    key.layerMask = 0b001;
    scene.root.addChild(key);

    const hidden = scene.createLight("point", "hidden") as PointLight;
    hidden.intensity = 10;
    hidden.visible = false;
    hidden.layerMask = 0b001;
    scene.root.addChild(hidden);

    const fill = scene.createLight("point", "fill") as PointLight;
    fill.intensity = 2;
    fill.layerMask = 0b010;
    scene.root.addChild(fill);

    const rim = scene.createLight("spot", "rim") as SpotLight;
    rim.intensity = 5;
    rim.range = 11;
    rim.layerMask = 0b011;
    scene.root.addChild(rim);

    const collector = new LightCollector();

    expect(collector.collect(scene, { layerMask: 0b001, maxLights: 2 }).map((light) => light.source.name)).toEqual(["rim", "key"]);
    expect(collector.collect(scene, { layerMask: 0b010 }).map((light) => light.source.name)).toEqual(["rim", "fill"]);
    expect(collector.collect(scene, { includeDisabled: true, layerMask: 0b001, maxLights: 1 }).map((light) => light.source.name)).toEqual(["hidden"]);
    expect(collector.collect(scene, { maxLights: 0 })).toHaveLength(0);
    expect(() => collector.collect(scene, { maxLights: -1 })).toThrow(/maxLights/);
    expect(() => collector.collect(scene, { maxLights: 1.5 })).toThrow(/maxLights/);
  });

  it("injects collected scene lights into renderer PBR draw uniforms", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 8, height: 8 });
    const scene = new Scene();
    const sun = scene.createLight("directional", "sun");
    sun.intensity = 3;
    sun.color = [1, 0.85, 0.7];
    scene.root.addChild(sun);

    const diagnostics = renderer.render({
      scene,
      renderItems: [
        {
          geometry: Geometry.litTriangle(),
          material: new PBRMaterial({ baseColor: [0.7, 0.4, 0.2, 1] }),
          label: "pbr-light-uniforms"
        }
      ]
    });
    const command = (renderer.device as MockRenderDevice).drawCommands[0];
    const lightData = command?.uniforms?.get("u_lightData") as Float32Array | undefined;

    expect(diagnostics.drawCalls).toBe(1);
    expect(command?.uniforms?.get("u_lightCount")).toBe(1);
    expect(lightData).toBeInstanceOf(Float32Array);
    expect(lightData?.length).toBe(MAX_DIRECT_LIGHTS * LightUniforms.floatsPerLight);
    expect(Array.from(lightData?.slice(0, 4) ?? [])).toEqual([
      expect.closeTo(1),
      expect.closeTo(0.85),
      expect.closeTo(0.7),
      expect.closeTo(3)
    ]);

    renderer.dispose();
  });

  it("routes more than 16 scene lights through clustered PBR texture bindings", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 130, height: 66 });
    const device = renderer.device as MockRenderDevice;
    const draw = device.draw.bind(device);
    const snapshots: Array<{
      uniforms: Map<string, unknown>;
      dataDisposed: boolean | undefined;
      indicesDisposed: boolean | undefined;
      dataPixels: Float32Array | undefined;
      indexPixels: Float32Array | undefined;
    }> = [];
    const drawSpy = vi.spyOn(device, "draw").mockImplementation((command) => {
      draw(command);
      if (command.label !== "clustered-pbr-light-uniforms") return;
      const uniforms = new Map<string, unknown>(command.uniforms);
      const dataBinding = uniforms.get("u_clusterLightData");
      const indexBinding = uniforms.get("u_clusterLightIndices");
      const dataTexture = isTextureBinding(dataBinding) ? dataBinding.texture : null;
      const indexTexture = isTextureBinding(indexBinding) ? indexBinding.texture : null;
      const dataPixels = dataTexture?.textureLevels[0]?.data;
      const indexPixels = indexTexture?.textureLevels[0]?.data;
      // ForwardPass owns these textures only for the current pass. Snapshot the
      // draw-command pixels while live, before its finally block retires them.
      snapshots.push({
        uniforms,
        dataDisposed: dataTexture?.disposed,
        indicesDisposed: indexTexture?.disposed,
        dataPixels: dataPixels instanceof Float32Array ? dataPixels.slice() : undefined,
        indexPixels: indexPixels instanceof Float32Array ? indexPixels.slice() : undefined
      });
    });
    try {
      const scene = new Scene();
      for (let index = 1; index <= MAX_DIRECT_LIGHTS + 1; index += 1) {
        const light = scene.createLight("directional", `renderer-cluster-light-${index}`);
        light.intensity = index;
        light.color = [1, index / (MAX_DIRECT_LIGHTS + 1), 0.25];
        scene.root.addChild(light);
      }

      renderer.render({
        scene,
        renderItems: [{
          geometry: Geometry.litTriangle(),
          material: new PBRMaterial({ baseColor: [0.7, 0.4, 0.2, 1] }),
          label: "clustered-pbr-light-uniforms"
        }]
      });
      expect(device.drawCommands).toHaveLength(1);
      expect(snapshots).toHaveLength(1);
      const snapshot = snapshots[0]!;
      const clusteredData = snapshot.uniforms.get("u_clusterLightData") as TextureBinding;
      const clusteredIndices = snapshot.uniforms.get("u_clusterLightIndices") as TextureBinding;

      expect(snapshot.uniforms.get("u_lightCount")).toBe(MAX_DIRECT_LIGHTS);
      expect(snapshot.uniforms.get("u_clusteredLightEnabled")).toBe(1);
      expect(snapshot.uniforms.get("u_clusterGridSize")).toEqual([3, 2]);
      expect(snapshot.uniforms.get("u_clusterViewportSize")).toEqual([130, 66]);
      expect(clusteredData).toBeInstanceOf(TextureBinding);
      expect(clusteredIndices).toBeInstanceOf(TextureBinding);
      expect(clusteredData.texture).toMatchObject({ width: 6, height: 17, format: "rgba32f" });
      expect(clusteredIndices.texture).toMatchObject({ width: 64, height: 6, format: "rgba32f" });
      expect(snapshot.dataDisposed).toBe(false);
      expect(snapshot.indicesDisposed).toBe(false);
      expect(snapshot.dataPixels).toBeInstanceOf(Float32Array);
      expect(snapshot.indexPixels).toBeInstanceOf(Float32Array);
      expect(snapshot.dataPixels?.[3]).toBe(17);
      expect(snapshot.dataPixels?.[(16 * 24) + 3]).toBe(1);
      expect(snapshot.indexPixels?.[1]).toBe(17);
      expect(snapshot.indexPixels?.[16 * 4]).toBe(16);
      expect(clusteredData.texture?.disposed).toBe(true);
      expect(clusteredIndices.texture?.disposed).toBe(true);
      expect(clusteredData.texture?.textureLevels).toEqual([]);
      expect(clusteredIndices.texture?.textureLevels).toEqual([]);
      expect(clusteredData.texture?.cpuByteLength).toBe(0);
      expect(clusteredIndices.texture?.cpuByteLength).toBe(0);
    } finally {
      drawSpy.mockRestore();
      renderer.dispose();
    }
  });
});

function createCubeEnvironmentBinding(): TextureBinding {
  const faces = ["px", "nx", "py", "ny", "pz", "nz"] as const;
  return new TextureBinding({
    name: "u_environmentCubeMapTexture",
    texture: new Texture({
      width: 2,
      height: 2,
      dimension: "cube",
      colorSpace: "linear",
      cubeFaces: faces.map((face, index) => ({
        face,
        mipLevels: [
          { width: 2, height: 2, data: new Uint8Array(Array(4).fill([32 + index * 20, 80 + index * 10, 160 + index * 8, 255]).flat()) },
          { width: 1, height: 1, data: new Uint8Array([180, 190, 220, 255]) }
        ]
      }))
    }),
    expectedColorSpace: "linear",
    expectedDimension: "cube",
    required: true
  });
}
