import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd03";
import "../../../packages/rendering/src/lanes/prd04";
import "../../../packages/rendering/src/lanes/prd06";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import type { ProgramFeatures, ShaderFeatureSelectInput } from "../../../packages/rendering/src/contracts/program";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import type { UniformValue } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { selectShaderFeatureBits } from "../../../packages/rendering/src/program/FeatureSelect";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import {
  alphaMapFeature, displacementMapDepthFeature, displacementMapFeature, lightMapFeature
} from "../../../packages/rendering/src/materials/standardSlots";
import {
  activeDepthFeatures, composeDepthDeformVertex, prd02DepthVariantDefines, prd02DepthWgsl, resolvePrd02ShadowCasterVariant
} from "../../../packages/rendering/src/shadows/Prd02DepthShaderLibrary";
import {
  createGeneratedPbrProgram, GENERATED_PBR_MATERIAL_LAYOUT, GENERATED_PBR_MATERIAL_OFFSETS, packGeneratedPbrMaterialUniforms
} from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";

/**
 * three.js r187 parity, step 8 (second pass): `displacementMap`, `alphaMap` and `lightMap` on the standard PBR
 * program. These tests cover the rendering package: when a slot selects, what the GLSL and WGSL programs gain, what
 * the WebGPU material block carries, and the shadow-depth variant of a displaced caster. Rendered pixels are checked
 * in `tests/browser/parity-standard-slots*.spec.ts`.
 */
const flags: QrFlags = { values: {}, on: () => true };
const sun = { clustered: false, dir: 1, hemisphere: false, point: 0, rect: 0, spot: 0 } as const;
const tier = QUALITY_TIERS.high;

function binding(name: string, transform?: { offset?: readonly [number, number]; scale?: readonly [number, number]; rotation?: number }): TextureBinding {
  return new TextureBinding({ name, texture: new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]), colorSpace: "linear" }), transform });
}

function item(material: PBRMaterial | UnlitMaterial, format: VertexFormat = VertexFormat.P3N3T4T2T2, extra: Partial<RenderItem> = {}): RenderItem {
  return { geometry: new Geometry(new VertexBuffer(format, 3)), material, ...extra } as RenderItem;
}

function select(target: RenderItem): Record<string, string | number | boolean> {
  return selectShaderFeatureBits({ item: target, pass: "forward", tier, flags });
}

function slotBits(target: RenderItem): Record<string, string | number | boolean> {
  return Object.fromEntries(Object.entries(select(target)).filter(([id]) => id.startsWith("parity.")));
}

function program(target: ProgramFeatures["target"], features: Record<string, string>, extra: Partial<ProgramFeatures> = {}) {
  return generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", lights: sun, target, features, ...extra }), { flags });
}

describe("standard PBR texture slots: selection", () => {
  it("selects nothing for a material without the slots", () => {
    expect(slotBits(item(new PBRMaterial()))).toEqual({});
  });

  it("selects each slot from its texture parameter, with the UV set as the value", () => {
    const material = new PBRMaterial();
    material.setParameter("u_displacementTexture", binding("u_displacementTexture"));
    expect(slotBits(item(material))).toEqual({ "parity.displacementMap": "uv0" });
    material.setParameter("u_alphaMapTexture", binding("u_alphaMapTexture"));
    material.setParameter("u_lightMapTexture", binding("u_lightMapTexture"));
    material.setParameter("u_lightMapTextureTexCoord", 1);
    expect(slotBits(item(material))).toEqual({ "parity.displacementMap": "uv0", "parity.alphaMap": "uv0", "parity.lightMap": "uv1" });
  });

  it("reads the first UV set when the geometry has no second one, and nothing without texture coordinates", () => {
    const material = new PBRMaterial();
    material.setParameter("u_lightMapTexture", binding("u_lightMapTexture"));
    material.setParameter("u_lightMapTextureTexCoord", 1);
    expect(slotBits(item(material, VertexFormat.P3N3T2))).toEqual({ "parity.lightMap": "uv0" });
    expect(slotBits(item(material, VertexFormat.P3N3))).toEqual({});
  });

  it("does not select on an unlit material, a binding without a texture, or a disposed texture", () => {
    const unlit = new UnlitMaterial();
    unlit.setParameter("u_alphaMapTexture", binding("u_alphaMapTexture"));
    expect(slotBits(item(unlit))).toEqual({});
    const empty = new PBRMaterial();
    empty.setParameter("u_alphaMapTexture", new TextureBinding({ name: "u_alphaMapTexture" }));
    expect(slotBits(item(empty))).toEqual({});
    const disposed = new PBRMaterial();
    const live = binding("u_alphaMapTexture");
    disposed.setParameter("u_alphaMapTexture", live);
    live.texture!.dispose();
    expect(slotBits(item(disposed))).toEqual({});
  });

  it("does not displace a member of a merged batch or a geometry without normals", () => {
    const material = new PBRMaterial();
    material.setParameter("u_displacementTexture", binding("u_displacementTexture"));
    expect(slotBits(item(material, VertexFormat.P3N3T2, { multiDraw: { drawIndex: 0 } } as Partial<RenderItem>))).toEqual({});
    const noNormal = new VertexFormat([{ semantic: "position", components: 3, offset: 0 }, { semantic: "uv", components: 2, offset: 12 }], 20);
    expect(slotBits(item(material, noNormal))).toEqual({});
  });

  it("binds the texture transform of a selected slot as live uniforms", () => {
    const material = new PBRMaterial();
    material.setParameter("u_displacementTexture", binding("u_displacementTexture", { offset: [0.25, 0.5], scale: [2, 3], rotation: 0.75 }));
    const uniforms = new Map<string, UniformValue>();
    displacementMapFeature.bindUniforms!("uv0", item(material), (name, value) => uniforms.set(name, value));
    expect(uniforms.get("u_displacementTextureOffset")).toEqual([0.25, 0.5]);
    expect(uniforms.get("u_displacementTextureScale")).toEqual([2, 3]);
    expect(uniforms.get("u_displacementTextureRotation")).toBe(0.75);
    expect(uniforms.get("u_a3dStandardSlots")).toBe(1);
  });

  it("puts the UV set in the defines, so it is part of the program", () => {
    expect(displacementMapFeature.defines("uv0")).toEqual({ A3D_STD_DISPLACEMENT_MAP: 1, A3D_NEED_UV0: true });
    expect(alphaMapFeature.defines("uv1")).toEqual({ A3D_STD_ALPHA_MAP: 1, A3D_STD_ALPHA_MAP_UV1: 1, A3D_NEED_UV1: true });
    expect(lightMapFeature.defines("uv1")).toEqual({ A3D_STD_LIGHT_MAP: 1, A3D_STD_LIGHT_MAP_UV1: 1, A3D_NEED_UV1: true });
  });
});

describe("standard PBR texture slots: GLSL program", () => {
  it("displaces the vertex along its normal before the world transform is final", () => {
    const { vertex, fragment } = program("glsl300es", { "parity.displacementMap": "uv0" });
    expect(vertex).toContain("uniform sampler2D u_displacementTexture;");
    expect(vertex).toContain("textureLod(u_displacementTexture, a3dStdDisplacementCoord, 0.0).r * u_displacementScale + u_displacementBias");
    expect(vertex).toContain("layout(location = 2) in vec2 a_uv;");
    // The displaced position replaces the world position the stage hands on.
    expect(vertex.indexOf("a3dWorld = u_modelMatrix * instanceMatrix * a3dLocal;\n  }")).toBeLessThan(vertex.indexOf("v_worldPosition = a3dWorld.xyz;"));
    expect(vertex.indexOf("a3dWorld = u_modelMatrix * instanceMatrix * a3dLocal;\n  }")).toBeGreaterThan(-1);
    expect(fragment).not.toContain("u_displacementTexture");
  });

  it("reads the second UV set when the slot asks for it", () => {
    const { vertex } = program("glsl300es", { "parity.displacementMap": "uv1" });
    expect(vertex).toContain("#define A3D_STD_DISPLACEMENT_MAP_UV1 1");
    expect(vertex).toContain("layout(location = 7) in vec2 a_uv1;");
  });

  it("multiplies alpha by the alpha map's green channel before the alpha mode is applied", () => {
    const { fragment } = program("glsl300es", { "parity.alphaMap": "uv0" }, { alphaMode: "blend" });
    const call = fragment.indexOf("a3dAlpha *= texture(u_alphaMapTexture, a3dStdAlphaMapUv(v_uv)).g;");
    expect(call).toBeGreaterThan(fragment.indexOf("float a3dAlpha = a3dBaseColor.a;"));
    expect(call).toBeLessThan(fragment.indexOf("a3dAlpha = a3dApplyAlpha(a3dAlpha);"));
  });

  it("adds the light map to the indirect diffuse light before the colour is summed", () => {
    const { fragment } = program("glsl300es", { "parity.lightMap": "uv1" });
    const call = fragment.indexOf("indirectDiffuse += a3dStdLightMapDiffuse;");
    expect(fragment).toContain("texture(u_lightMapTexture, a3dStdLightMapUv(v_uv1)).rgb");
    expect(fragment).toContain("a3dIndirectDiffuse(a3dStdLightMapTexel * u_lightMapIntensity, V, N, material)");
    expect(call).toBeGreaterThan(-1);
    expect(call).toBeLessThan(fragment.indexOf("vec3 a3dColor = directDiffuse + directSpecular + indirectDiffuse + indirectSpecular + a3dEmissive;"));
  });

  it("generates all three slots with skinning, instancing, a shadow map and the image-based lighting body", () => {
    const all = { "parity.displacementMap": "uv0", "parity.alphaMap": "uv0", "parity.lightMap": "uv1" };
    expect(() => program("glsl300es", { ...all, "prd06.deform": "skin4" })).not.toThrow();
    expect(() => program("glsl300es", all, { instancing: { color: true } })).not.toThrow();
    expect(() => program("glsl300es", all, { shadows: { cascades: 1, pcfTaps: 4, localShadows: 0, contact: false } })).not.toThrow();
    const ibl = generateProgramImpl(normalizeProgramFeatures({
      lighting: "lit", lights: sun, environment: "pmrem-cube", maps: { occlusion: { uvSet: 0, transform: false } },
      features: { ...all, "prd02.ibl": true }
    }), { flags });
    expect(ibl.fragment).toContain("a3dStdLightMapDiffuse *= a3dAo;");
  });
});

describe("standard PBR texture slots: WGSL program", () => {
  it("declares the displacement texture in the vertex stage and moves the deformed position", () => {
    const generated = program("wgsl", { "parity.displacementMap": "uv0" });
    const native = createGeneratedPbrProgram(generated.descriptor!);
    expect(native.vertex).toContain("@group(0) @binding(79) var u_displacementTextureTexture: texture_2d<f32>;");
    expect(native.vertex).toContain("deformedPosition += deformedNormal / stdDisplacementLength");
    expect(native.vertex.indexOf("deformedPosition += deformedNormal / stdDisplacementLength")).toBeLessThan(native.vertex.indexOf("let world = material.model * localTransform"));
    expect(native.fragment).not.toContain("u_displacementTexture");
    expect(native.resources.map((resource) => [resource.uniform, resource.textureBinding])).toContainEqual(["u_displacementTexture", 79]);
    expect(native.requiredVertexLocations).toEqual([0, 1, 2]);
  });

  it("samples the alpha map and the light map in the fragment stage on their UV sets", () => {
    const native = createGeneratedPbrProgram(program("wgsl", { "parity.alphaMap": "uv0", "parity.lightMap": "uv1" }, { alphaMode: "blend" }).descriptor!);
    expect(native.fragment).toContain("@group(0) @binding(81) var u_alphaMapTextureTexture: texture_2d<f32>;");
    expect(native.fragment).toContain("@group(0) @binding(83) var u_lightMapTextureTexture: texture_2d<f32>;");
    expect(native.fragment).toContain("generatedStdSlotUv(input.uv, material.anisotropy.zw, material.logDepthRange.zw, material.rimParams.y)).g)");
    expect(native.fragment).toContain("generatedStdSlotUv(input.uv1, material.controls.zw, material.advancedIntensity.zw, material.rimParams.z)).rgb");
    expect(native.fragment).toContain("stdLightMapTexel * material.rimParams.w");
    expect(native.requiredVertexLocations).toEqual([0, 1, 2, 7]);
    // The light map needs the DFG table even when nothing else in the program does.
    expect(native.resources.map((resource) => resource.uniform)).toContain("u_dfgLut");
  });

  it("refuses a slot bit that has no matching built-in contributor", () => {
    const generated = program("wgsl", { "parity.alphaMap": "uv0" });
    const forged = { ...generated.descriptor!, verifiedFeatures: [] };
    expect(() => createGeneratedPbrProgram(forged)).toThrow(/unverified parity\.alphaMap contributor/);
    const mismatched = { ...generated.descriptor!, activeFeatures: generated.descriptor!.activeFeatures.map((feature) => feature.id === "parity.alphaMap" ? { ...feature, value: "uv1" } : feature) };
    expect(() => createGeneratedPbrProgram(mismatched)).toThrow(/inconsistent parity\.alphaMap metadata/);
  });
});

describe("standard PBR texture slots: WebGPU material block", () => {
  const f32 = (bytes: Uint8Array): Float32Array => new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  const at = (data: Float32Array, member: string, component: number): number => data[GENERATED_PBR_MATERIAL_OFFSETS[member]! / 4 + component]!;
  const SPARE: readonly (readonly [string, number])[] = [
    ["detailControls", 2], ["detailControls", 3], ["normalControls", 2], ["normalControls", 3], ["anisotropy", 2], ["anisotropy", 3],
    ["controls", 2], ["controls", 3], ["advancedIntensity", 2], ["advancedIntensity", 3], ["logDepthRange", 2], ["logDepthRange", 3],
    ["windParams", 1], ["windParams", 2], ["windParams", 3], ["rimParams", 1], ["rimParams", 2], ["rimParams", 3]
  ];

  it("keeps the block size and writes zeros in the slot components of a draw without a slot", () => {
    // A draw that carries slot values but no marker (no slot feature selected) is packed exactly as before.
    const stray = new Map<string, UniformValue>([["u_displacementScale", 0.5], ["u_lightMapIntensity", 3], ["u_displacementTextureOffset", [0.5, 0.5]]]);
    const bytes = packGeneratedPbrMaterialUniforms(stray);
    expect(bytes.byteLength).toBe(GENERATED_PBR_MATERIAL_LAYOUT.size);
    expect(Array.from(bytes)).toEqual(Array.from(packGeneratedPbrMaterialUniforms(new Map())));
    const data = f32(bytes);
    for (const [member, component] of SPARE) expect(at(data, member, component), `${member}[${component}]`).toBe(0);
  });

  it("writes the slot values where the WGSL reads them when a slot feature marked the draw", () => {
    const uniforms = new Map<string, UniformValue>([
      ["u_a3dStandardSlots", 1],
      ["u_displacementTextureOffset", [0.125, 0.25]], ["u_displacementTextureScale", [2, 4]], ["u_displacementTextureRotation", 0.5],
      ["u_displacementScale", 0.75], ["u_displacementBias", -0.125],
      ["u_alphaMapTextureOffset", [0.5, 0.625]], ["u_alphaMapTextureScale", [3, 5]], ["u_alphaMapTextureRotation", 1.5],
      ["u_lightMapTextureOffset", [0.75, 0.875]], ["u_lightMapTextureScale", [6, 7]], ["u_lightMapTextureRotation", 2.5],
      ["u_lightMapIntensity", 1.25]
    ]);
    const data = f32(packGeneratedPbrMaterialUniforms(uniforms));
    expect([at(data, "detailControls", 2), at(data, "detailControls", 3)]).toEqual([0.125, 0.25]);
    expect([at(data, "normalControls", 2), at(data, "normalControls", 3)]).toEqual([2, 4]);
    expect([at(data, "windParams", 1), at(data, "windParams", 2), at(data, "windParams", 3)]).toEqual([0.5, 0.75, -0.125]);
    expect([at(data, "anisotropy", 2), at(data, "anisotropy", 3)]).toEqual([0.5, 0.625]);
    expect([at(data, "logDepthRange", 2), at(data, "logDepthRange", 3)]).toEqual([3, 5]);
    expect([at(data, "controls", 2), at(data, "controls", 3)]).toEqual([0.75, 0.875]);
    expect([at(data, "advancedIntensity", 2), at(data, "advancedIntensity", 3)]).toEqual([6, 7]);
    expect([at(data, "rimParams", 1), at(data, "rimParams", 2), at(data, "rimParams", 3)]).toEqual([1.5, 2.5, 1.25]);
    // The members' own values are untouched.
    expect(at(data, "normalControls", 1)).toBe(1);
    expect(at(data, "rimParams", 0)).toBe(3);
  });

  it("defaults scale 1, bias 0, intensity 1 and an identity transform for a marked draw", () => {
    const data = f32(packGeneratedPbrMaterialUniforms(new Map<string, UniformValue>([["u_a3dStandardSlots", 1]])));
    expect([at(data, "normalControls", 2), at(data, "normalControls", 3)]).toEqual([1, 1]);
    expect([at(data, "windParams", 1), at(data, "windParams", 2), at(data, "windParams", 3)]).toEqual([0, 1, 0]);
    expect(at(data, "rimParams", 3)).toBe(1);
  });
});

describe("standard PBR texture slots: shadow depth", () => {
  const depthFeatures = activeDepthFeatures(flags);
  const displaced = (): PBRMaterial => {
    const material = new PBRMaterial();
    material.setParameter("u_displacementTexture", binding("u_displacementTexture", { scale: [2, 2] }));
    material.setParameter("u_displacementScale", 0.5);
    material.setParameter("u_displacementBias", 0.125);
    return material;
  };

  it("selects the displacement depth variant only for a displaced caster", () => {
    expect(depthFeatures).toContain(displacementMapDepthFeature);
    expect(resolvePrd02ShadowCasterVariant(item(new PBRMaterial()), flags, tier, depthFeatures).features["parity.displacementMap"]).toBeUndefined();
    expect(resolvePrd02ShadowCasterVariant(item(displaced()), flags, tier, depthFeatures).features["parity.displacementMap"]).toBe("uv0");
  });

  it("displaces after skinning on the skinned depth path", () => {
    const input: ShaderFeatureSelectInput = { item: item(displaced(), VertexFormat.P3N3T2, { skinning: {} } as Partial<RenderItem>), pass: "depth", tier, flags };
    expect(displacementMapDepthFeature.select(input)).toBe("uv0");
    const key = resolvePrd02ShadowCasterVariant(item(displaced()), flags, tier, depthFeatures);
    const { vertex } = prd02DepthWgsl({ ...key, skinning: 4 }, depthFeatures).webgpu;
    expect(vertex).toContain("skin * vec4f(normal, 0.0)");
    expect(vertex.indexOf("var skin =")).toBeLessThan(vertex.indexOf("let displacementNormal ="));
  });

  it("splices the displacement into the GLSL depth vertex stage ahead of the geometry transform", () => {
    const key = resolvePrd02ShadowCasterVariant(item(displaced()), flags, tier, depthFeatures);
    const base = "#define A3D_DEPTH_ALPHA_MAP 0\n#define A3D_DEPTH_ALPHA_UV1 0\nlayout(location = 0) in vec3 a_position;\nvoid main() {\n  vec4 local = vec4(a_position, 1.0);\n  vec4 a3dGeometryLocal = u_geometryMatrix * vec4(local.xyz, 1.0);\n  gl_Position = a3dGeometryLocal;\n}";
    const vertex = composeDepthDeformVertex(base, key, depthFeatures);
    expect(vertex).toContain("layout(location = 1) in vec3 a_normal;");
    expect(vertex).toContain("localPos.xyz += localNormal / a3dStdNormalLength");
    expect(vertex.indexOf("a3dDisplaceDepth(local, a3dDeformNormal, a3dDeformTangent);")).toBeLessThan(vertex.indexOf("vec4 a3dGeometryLocal ="));
    expect(prd02DepthVariantDefines(key, depthFeatures)).toMatchObject({ A3D_STD_DISPLACEMENT_MAP: 1 });
  });

  it("lowers the displacement into the WGSL depth program with its bindings", () => {
    const key = resolvePrd02ShadowCasterVariant(item(displaced()), flags, tier, depthFeatures);
    const native = prd02DepthWgsl(key, depthFeatures);
    expect(native.webgpu.vertex).toContain("@location(1) normal: vec3<f32>, @location(2) displacementUv: vec2<f32>");
    expect(native.webgpu.vertex).toContain("aura.u_displacementScale + aura.u_displacementBias");
    expect(native.webgpu.vertex.indexOf("local = vec4<f32>(local.xyz + displacementNormal / stdDisplacementLength * stdHeight, local.w);"))
      .toBeLessThan(native.webgpu.vertex.indexOf("let geometryLocal = aura.u_geometryMatrix"));
    expect(native.portableBindings.map((entry) => entry.name)).toEqual(expect.arrayContaining([
      "u_displacementTexture", "u_displacementScale", "u_displacementBias", "u_displacementTextureOffset", "u_displacementTextureScale", "u_displacementTextureRotation"
    ]));
  });

  it("gives the depth draw the texture, the scale, the bias and the transform", () => {
    const uniforms = new Map<string, UniformValue>();
    displacementMapDepthFeature.bindUniforms!("uv0", item(displaced()), (name, value) => uniforms.set(name, value));
    expect(uniforms.get("u_displacementScale")).toBe(0.5);
    expect(uniforms.get("u_displacementBias")).toBe(0.125);
    expect(uniforms.get("u_displacementTextureScale")).toEqual([2, 2]);
    expect(uniforms.get("u_displacementTexture")).toBeInstanceOf(TextureBinding);
  });
});
