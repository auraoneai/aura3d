import { describe, expect, it, vi } from "vitest";
import { createProductionRuntimePrimitiveEntries } from "../../../packages/engine/src/agent-api/compiler/primitives";
import {
  createProductionPrimitiveTextureIntent,
  mergedTransform,
  upgradeProductionPrimitiveResource
} from "../../../packages/engine/src/agent-api/compiler/textures";
import { applyModelTintBridge } from "../../../packages/engine/src/agent-api/compiler/modelMaterials";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { model } from "../../../packages/engine/src/agent-api/nodes/model";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import type { AuraAssetRef, AuraMaterialSpec, AuraModelNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { DEFAULT_RENDER_STATE, validateRenderState, type Material } from "../../../packages/rendering/src/Material";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { authoredMappedNormal, authoredTangentFrame } from "../../../packages/rendering/src/materials/authoredTangent";
import { displacementBounds } from "../../../packages/rendering/src/materials/displacementBounds";
import { PRD04_SHADER_FEATURES } from "../../../packages/rendering/src/materials/features";
import { normalOptions } from "../../../packages/rendering/src/materials/normalOptions";
import { legacyPhysicalDescriptor, physicalFeatureSet, type LegacyPhysicalMaterialOptions } from "../../../packages/rendering/src/materials/PhysicalFeatures";
import type { PhysicalMapBinding, PhysicalMaterialDescriptor } from "../../../packages/rendering/src/materials/PhysicalMaterial";
import { STANDARD_SLOT_CHUNKS } from "../../../packages/rendering/src/materials/standardSlots";
import { volumeFragmentGlsl } from "../../../packages/rendering/src/VolumeRenderer";
import { renderStateForGLTFMaterial, type GLTFMaterialRenderStateOverride } from "../../../packages/assets/src/GLTFRenderResources";
import type { GLTFMaterialAsset } from "../../../packages/assets/src/GLTFLoader";

const assetRef = {
  kind: "aura-asset-ref",
  id: "wp05-probe",
  type: "model",
  format: "glb",
  url: "/wp05-probe.glb",
  bounds: [1, 1, 1]
} as unknown as AuraAssetRef<"model">;

function makeModelNode(options: Parameters<typeof model>[1]): AuraModelNode {
  return model(assetRef, options).toJSON() as AuraModelNode;
}

function makeDataTexture(rgba: readonly [number, number, number, number], options: {
  readonly colorSpace?: "srgb" | "linear";
  readonly wrapS?: "repeat" | "clamp" | "mirror";
  readonly wrapT?: "repeat" | "clamp" | "mirror";
  readonly repeat?: readonly [number, number];
  readonly rotation?: number;
} = {}) {
  const handle = texture.data({
    width: 1,
    height: 1,
    data: new Uint8Array(rgba),
    colorSpace: options.colorSpace ?? "linear"
  });
  if (options.wrapS) handle.wrapS = options.wrapS;
  if (options.wrapT) handle.wrapT = options.wrapT;
  if (options.repeat) handle.repeat = [...options.repeat];
  if (options.rotation !== undefined) handle.rotation = options.rotation;
  return handle;
}

function makeUvGeometry(includeUv1: boolean): Geometry {
  const format = includeUv1 ? VertexFormat.P3N3T4T2T2 : VertexFormat.P3N3T2;
  const vb = new VertexBuffer(format, 3);
  for (let i = 0; i < 3; i += 1) {
    vb.setAttribute(i, "position", [i === 1 ? 1 : 0, i === 2 ? 1 : 0, 0]);
    vb.setAttribute(i, "normal", [0, 0, 1]);
    vb.setAttribute(i, "uv", [i === 1 ? 1 : 0, i === 2 ? 1 : 0]);
    if (includeUv1) {
      vb.setAttribute(i, "tangent", [1, 0, 0, 1]);
      vb.setAttribute(i, "uv1", [i === 1 ? 1 : 0, i === 2 ? 1 : 0]);
    }
  }
  return new Geometry(vb);
}

describe("WP05 materials parity & API 6.0->6.1 minor-compat regressions", () => {
  it("R187-144: mergedTransform allows negative authored scale over untouched identity handle without warning", () => {
    const warnings: string[] = [];
    const identity = { offset: [0, 0] as const, scale: [1, 1] as const, rotation: 0 };
    const flip = { scale: [-1, 1] as const, offset: [1, 0] as const };
    expect(mergedTransform((m) => warnings.push(m), "baseColor", flip, identity)).toEqual(flip);
    expect(warnings).toEqual([]);

    // Non-composable shear across two non-identity transforms emits exactly one warning and preserves authored.
    const sheared = mergedTransform(
      (m) => warnings.push(m),
      "baseColor",
      { scale: [2, 1], rotation: Math.PI / 6 },
      { scale: [1, 3], rotation: Math.PI / 4 }
    );
    expect(sheared).toEqual({ scale: [2, 1], rotation: Math.PI / 6 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/does not compose/);
  });

  it("R187-144: validates uv1 for live extension TextureHandle channel, forwards texCoord, and avoids triplicate transform warnings", async () => {
    const clearcoatTex = makeDataTexture([200, 0, 0, 255]);
    clearcoatTex.channel = 1;
    const spec = {
      clearcoat: 1,
      clearcoatMap: clearcoatTex
    } as unknown as AuraMaterialSpec;
    const node = primitives.box({ material: spec }).toJSON();
    const entry = createProductionRuntimePrimitiveEntries([node])[0]!;
    const resource = entry.resources[0]!;
    const originalGeometry = resource.geometry;

    const mutableResource = resource as { geometry: Geometry };

    // Without uv1 on geometry, upgrade rejects cleanly.
    mutableResource.geometry = makeUvGeometry(false);
    await expect(
      upgradeProductionPrimitiveResource(resource, node, spec, createProductionPrimitiveTextureIntent(spec), 1024)
    ).rejects.toThrow(/uv1/);

    // With uv1 on geometry, upgrade succeeds and forwards texCoord 1.
    mutableResource.geometry = makeUvGeometry(true);
    await upgradeProductionPrimitiveResource(resource, node, spec, createProductionPrimitiveTextureIntent(spec), 1024);
    expect(resource.textureStatus).toBe("textured");
    expect(resource.texturedMaterial?.getParameter("u_clearcoatTextureTexCoord")).toBe(1);

    // Genuine non-composable transform logs only once (not triplicated).
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const handleTex = makeDataTexture([255, 255, 255, 255], { colorSpace: "srgb", repeat: [2, 1], rotation: Math.PI / 4 });
      const shearSpec = {
        texture: handleTex,
        texTransforms: { baseColor: { scale: [1, 3], rotation: Math.PI / 6 } }
      } as unknown as AuraMaterialSpec;
      const shearNode = primitives.box({ material: shearSpec }).toJSON();
      const shearRes = createProductionRuntimePrimitiveEntries([shearNode])[0]!.resources[0]!;
      await upgradeProductionPrimitiveResource(shearRes, shearNode, shearSpec, createProductionPrimitiveTextureIntent(shearSpec), 1024);
      const transformWarnings = shearRes.textureWarnings.filter((m) => m.includes("does not compose"));
      expect(transformWarnings).toHaveLength(1);
    } finally {
      warnSpy.mockRestore();
      originalGeometry.dispose();
      resource.geometry.dispose();
    }
  });

  it("R187-145: preserves roughness-only, metalness-only, live sampler & mismatch warning, and metallicRoughness transform", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      // Metalness-only keeps roughness green channel at 255 (unity) and forwards metalness blue channel + transform.
      const metalOnly = makeDataTexture([0, 0, 96, 255], { wrapS: "mirror", wrapT: "clamp" });
      const metalSpec = {
        metalnessMap: metalOnly,
        texTransforms: { metallicRoughness: { offset: [0.25, 0.5], scale: [2, 2], rotation: 0 } }
      } as unknown as AuraMaterialSpec;
      const metalNode = primitives.box({ material: metalSpec }).toJSON();
      const metalRes = createProductionRuntimePrimitiveEntries([metalNode])[0]!.resources[0]!;
      await upgradeProductionPrimitiveResource(metalRes, metalNode, metalSpec, createProductionPrimitiveTextureIntent(metalSpec), 1024);
      const metalBinding = metalRes.texturedMaterial!.getParameter("u_metallicRoughnessTexture") as TextureBinding;
      expect([...(metalBinding.texture!.data as Uint8Array)]).toEqual([255, 255, 96, 255]);
      expect(metalBinding.sampler.addressU).toBe("mirror-repeat");
      expect(metalBinding.sampler.addressV).toBe("clamp-to-edge");
      expect(metalRes.texturedMaterial!.getParameter("u_metallicRoughnessTextureOffset")).toEqual([0.25, 0.5]);

      // Roughness-only keeps metalness blue channel at 255 (unity).
      const roughOnly = makeDataTexture([0, 64, 0, 255], { wrapS: "repeat", wrapT: "mirror" });
      const roughSpec = { roughnessMap: roughOnly } as unknown as AuraMaterialSpec;
      const roughNode = primitives.box({ material: roughSpec }).toJSON();
      const roughRes = createProductionRuntimePrimitiveEntries([roughNode])[0]!.resources[0]!;
      await upgradeProductionPrimitiveResource(roughRes, roughNode, roughSpec, createProductionPrimitiveTextureIntent(roughSpec), 1024);
      const roughBinding = roughRes.texturedMaterial!.getParameter("u_metallicRoughnessTexture") as TextureBinding;
      expect([...(roughBinding.texture!.data as Uint8Array)]).toEqual([255, 64, 255, 255]);
      expect(roughBinding.sampler.addressU).toBe("repeat");
      expect(roughBinding.sampler.addressV).toBe("mirror-repeat");

      // Both maps with differing live handle samplers warn and prefer roughnessMap's sampler.
      const bothSpec = { roughnessMap: roughOnly, metalnessMap: metalOnly } as unknown as AuraMaterialSpec;
      const bothNode = primitives.box({ material: bothSpec }).toJSON();
      const bothRes = createProductionRuntimePrimitiveEntries([bothNode])[0]!.resources[0]!;
      await upgradeProductionPrimitiveResource(bothRes, bothNode, bothSpec, createProductionPrimitiveTextureIntent(bothSpec), 1024);
      const bothBinding = bothRes.texturedMaterial!.getParameter("u_metallicRoughnessTexture") as TextureBinding;
      expect([...(bothBinding.texture!.data as Uint8Array)]).toEqual([255, 64, 96, 255]);
      expect(bothBinding.sampler.addressU).toBe("repeat");
      expect(bothBinding.sampler.addressV).toBe("mirror-repeat");
      const samplerWarns = bothRes.textureWarnings.filter((m) => m.includes("different sampler"));
      expect(samplerWarns.length).toBeGreaterThanOrEqual(1);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("R187-143: object-space normalMap does not require a_tangent or activate A3D_PRD04_TANGENT_FRAME unless clearcoat normal / anisotropy needs it", () => {
    const tex = new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 128, 255, 255]) });
    const objNormalMat = new TexturedPBRMaterial({ normalTexture: tex, normalMapType: "object" });
    expect(objNormalMat.requiredAttributes).not.toContain("a_tangent");

    const tanNormalMat = new TexturedPBRMaterial({ normalTexture: tex, normalMapType: "tangent" });
    expect(tanNormalMat.requiredAttributes).toContain("a_tangent");

    const tangentFeature = PRD04_SHADER_FEATURES.find((f) => f.id === "prd04.tangentFrame")!;
    expect(tangentFeature).toBeDefined();
    expect(tangentFeature.select({ item: { material: objNormalMat } } as never)).toBeUndefined();
    expect(tangentFeature.select({ item: { material: tanNormalMat } } as never)).toBe(true);

    const objWithClearcoatNormal = new TexturedPBRMaterial({
      normalTexture: tex,
      normalMapType: "object",
      clearcoatFactor: 1,
      clearcoatNormalTexture: tex
    });
    expect(tangentFeature.select({ item: { material: objWithClearcoatNormal } } as never)).toBe(true);

    const objWithAnisotropy = new TexturedPBRMaterial({
      normalTexture: tex,
      normalMapType: "object",
      anisotropyStrength: 0.6
    });
    expect(tangentFeature.select({ item: { material: objWithAnisotropy } } as never)).toBe(true);
  });

  it("R187-099/119/158/115: preserves depth-preview depthWrite, accepts anisotropy overrides, and bridges subtractive custom shader blending", () => {
    // R187-099/119: depth-preview respects authored depthWrite: false.
    const depthBridge = applyModelTintBridge(makeModelNode({ material: material.depth({ depthWrite: false }) }));
    const depthRsOverrides = ((depthBridge.materialOverrides ?? []) as readonly unknown[]).filter(
      (entry): entry is GLTFMaterialRenderStateOverride => typeof entry === "object" && entry !== null && "renderState" in entry
    );
    const gltfMat = { name: "Body", alphaMode: "OPAQUE", doubleSided: false, baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } as unknown as GLTFMaterialAsset;
    const resolvedDepth = validateRenderState({ ...DEFAULT_RENDER_STATE, ...renderStateForGLTFMaterial(gltfMat, depthRsOverrides) });
    expect(resolvedDepth.depthWrite).toBe(false);

    // R187-158: anisotropyMap / anisotropy / anisotropyRotation are accepted by MODEL_OVERRIDE_KEYS without throwing.
    const anisoTex = makeDataTexture([255, 128, 200, 255]);
    const anisoNode = makeModelNode({
      materialOverrides: [{ target: "Brush", roughness: 0.4, anisotropyMap: anisoTex, anisotropy: 0.75, anisotropyRotation: 0.5 } as never]
    });
    const anisoBridge = applyModelTintBridge(anisoNode);
    const brushOverride = ((anisoBridge.materialOverrides ?? []) as readonly unknown[]).find(
      (entry) => typeof entry === "object" && entry !== null && typeof (entry as { target?: unknown }).target === "function"
        && (entry as { target: (name: string) => boolean }).target("Brush")
    );
    expect(brushOverride).toBeDefined();

    // R187-115: custom shader blending: "subtractive" bridges on whole-model and per-slot overrides.
    const customShader = material.custom({
      glsl: {
        vertex: "void main() { gl_Position = vec4(0.0); }",
        fragment: "void main() { outColor = vec4(1.0); }"
      },
      blending: "subtractive"
    });
    const wholeSub = applyModelTintBridge(makeModelNode({ material: customShader })) as {
      customMaterialFactory?: (ctx: { label: string }) => Material;
    };
    expect(typeof wholeSub.customMaterialFactory).toBe("function");
    const expectedSubtractive = {
      kind: "custom",
      color: { src: "zero", dst: "one-minus-src-color", equation: "add" },
      alpha: { src: "zero", dst: "one", equation: "add" }
    };
    const builtWhole = wholeSub.customMaterialFactory!({ label: "whole" });
    expect(builtWhole.renderState.blendMode).toEqual(expectedSubtractive);
    builtWhole.dispose();

    const slotSub = applyModelTintBridge(makeModelNode({ materialOverrides: [{ target: "Fx", material: customShader } as never] })) as {
      customMaterialOverrides?: readonly { factory: (ctx: { label: string }) => Material }[];
    };
    expect(slotSub.customMaterialOverrides).toHaveLength(1);
    const builtSlot = slotSub.customMaterialOverrides![0]!.factory({ label: "fx" });
    expect(builtSlot.renderState.blendMode).toEqual(expectedSubtractive);
    builtSlot.dispose();
  });

  it("R187-135: warns when an sRGB bumpMap is bound during primitive upgrade", async () => {
    const srgbBump = makeDataTexture([128, 128, 128, 255], { colorSpace: "srgb" });
    const spec = { bumpMap: srgbBump, bumpScale: 0.25 } as unknown as AuraMaterialSpec;
    const node = primitives.box({ material: spec }).toJSON();
    const resource = createProductionRuntimePrimitiveEntries([node])[0]!.resources[0]!;
    await upgradeProductionPrimitiveResource(resource, node, spec, createProductionPrimitiveTextureIntent(spec), 1024);
    const bumpWarns = resource.textureWarnings.filter((m) => m.includes("bumpMap") && m.includes("linear color space"));
    expect(bumpWarns.length).toBeGreaterThanOrEqual(1);
  });

  it("R187-140: LIGHT_MAP_CALL guards against double-baking when A3D_NATIVE_BAKED_LIGHTMAP is defined", () => {
    const lightMapCall = STANDARD_SLOT_CHUNKS.find((chunk) => chunk.name === "a3d_std_light_map_call");
    expect(lightMapCall).toBeDefined();
    expect(lightMapCall?.glsl).toContain("#ifndef A3D_NATIVE_BAKED_LIGHTMAP");
  });

  it("R187-142: validates normalScale, wires 2-axis normalScale on TexturedPBRMaterial, and preserves mirrored-UV handedness within 1°", () => {
    expect(() => normalOptions(-1)).toThrow(/normalScale/);
    const mat = new TexturedPBRMaterial({ normalScale: [1, -1] });
    expect(mat.getParameter("u_normalScale")).toBe(1);
    expect(mat.getParameter("u_normalAxes")).toEqual([-1, 1, 0, 0]);

    // Mirrored UV (tangent.w = -1): bitangent = -cross(N, T) = [0, -1, 0] for N=(0,0,1), T=(1,0,0).
    // Signed tangent-space vector [0, 1, 1] maps to world normalized (0, -1, 1).
    const frame = authoredTangentFrame([0, 0, 1], [1, 0, 0, -1], 1);
    expect(frame.bitangent[1]).toBeCloseTo(-1, 6);
    const mapped = authoredMappedNormal(frame, [0, 1, 1], 1);
    const expectedLen = Math.hypot(0, -1, 1);
    const expected = [0, -1 / expectedLen, 1 / expectedLen];
    const cosAngle = mapped[0] * expected[0]! + mapped[1] * expected[1]! + mapped[2] * expected[2]!;
    expect(cosAngle).toBeGreaterThan(Math.cos(Math.PI / 180));
  });

  it("R187-092: volumeFragmentGlsl rejects invalid VolumeProgram configurations fail-closed", () => {
    expect(() => volumeFragmentGlsl(undefined, { type: "composite", earlyExitAlpha: 0 })).toThrow(RangeError);
    expect(() => volumeFragmentGlsl(undefined, { type: "composite", earlyExitAlpha: 1.5 })).toThrow(RangeError);
    expect(() => volumeFragmentGlsl(undefined, { type: "mip", earlyExitValue: Number.NaN })).toThrow(RangeError);
    expect(() => volumeFragmentGlsl(undefined, { type: "isosurface", threshold: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => volumeFragmentGlsl(undefined, { type: "unknown" as never })).toThrow(TypeError);
  });

  it("displacementBounds ignores non-finite scale/bias without corrupting culling bounds", () => {
    const bounds = { min: [-1, -2, -3] as const, max: [1, 2, 3] as const };
    for (const [scale, bias] of [[Number.NaN, 0], [Number.POSITIVE_INFINITY, 0], [1, Number.NaN]]) {
      const fields = new Map<string, unknown>([
        ["u_displacementTexture", { texture: {} }],
        ["u_displacementScale", scale],
        ["u_displacementBias", bias]
      ]);
      const result = displacementBounds(bounds, { getParameter: (name) => fields.get(name) });
      expect(result).toBe(bounds);
    }
  });

  it("API 6.0->6.1 minor-compat #1: PhysicalMaterialDescriptor keeps numeric clearcoat.normalScale and 0|1 texCoord alongside additive fields", () => {
    const tex = new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([255, 255, 255, 255]) });
    const legacyOptions: LegacyPhysicalMaterialOptions & {
      readonly baseColorTexture: Texture;
      readonly clearcoatNormalTexture: Texture;
    } = {
      baseColorTexture: tex,
      clearcoatFactor: 0.9,
      clearcoatNormalTexture: tex,
      clearcoatNormalScale: [0.8, -0.4],
      textureTexCoords: { baseColor: 2, clearcoatNormal: 3 }
    };
    const desc: PhysicalMaterialDescriptor = legacyPhysicalDescriptor(legacyOptions);
    const scalarNormalScale: number | undefined = desc.clearcoat?.normalScale;
    expect(scalarNormalScale).toBe(0.8);
    expect(desc.clearcoat?.normalScaleXY).toEqual([0.8, -0.4]);

    const baseBinding: PhysicalMapBinding | undefined = desc.textures.baseColor;
    const legacyTexCoord: 0 | 1 | undefined = baseBinding?.texCoord;
    expect(legacyTexCoord).toBe(0);
    expect(baseBinding?.extendedTexCoord).toBe(2);
    expect(desc.textures.clearcoatNormal?.extendedTexCoord).toBe(3);

    const features = physicalFeatureSet(desc, {
      flags: resolveQrFlags({ options: { A3D_QR_MATERIALS: true } }),
      tier: QUALITY_TIERS.high,
      attributes: new Set(["position", "normal", "uv", "uv1", "uv2", "uv3"]),
      skinning: false,
      instanced: false
    } as never);
    expect(features.maps.baseColor?.uvSet).toBe(2);
  });
});
