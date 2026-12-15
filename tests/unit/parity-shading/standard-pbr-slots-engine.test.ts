import { describe, expect, it } from "vitest";
import { Geometry, PBRMaterial, TexturedPBRMaterial, TextureBinding, type Material, type RenderItem } from "../../../packages/rendering/src";
import { applyGeneratedEnvironmentMapUniforms, applyPrd02EnvironmentUniforms, prd02IblEnvironmentAvailable } from "../../../packages/rendering/src/ForwardPass";
import type { RenderShaderProgram, UniformValue } from "../../../packages/rendering/src/RenderDevice";
import { camera } from "../../../packages/engine/src/agent-api/nodes/camera";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import type { AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { qrPrimitiveGeometryOptions } from "../../../packages/engine/src/agent-api/compiler/geometry";
import {
  createProductionRuntimePrimitiveEntries, isPoolableStaticPrimitiveMaterialNode
} from "../../../packages/engine/src/agent-api/compiler/primitives";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import {
  applyMaterialStandardSlots, assertMaterialStandardSlots, hasMaterialStandardSlots
} from "../../../packages/engine/src/agent-api/compiler/materialStandardSlots";
import { applyMaterialOverrides, lowerModelMaterialOverrides, snapshotMaterials } from "../../../packages/engine/src/production-runtime/ModelMaterialOverrides";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";

/**
 * three.js r187 parity, step 8 (second pass): `displacementMap`, `alphaMap` and `lightMap` on `material.pbr`. These
 * tests cover the engine half: the options are validated, reach the material a primitive is drawn with through the
 * real frame-input path, follow a later change to the texture handle, and reach an imported model's materials.
 * The shader half is `standard-pbr-slots.test.ts`; rendered pixels are `tests/browser/parity-standard-slots*.spec.ts`.
 */
const qr = qrPrimitiveGeometryOptions(resolveQrFlags({}), undefined, {});
const handle = (grey = 255) => texture.data({ width: 1, height: 1, data: new Uint8Array([grey, grey, grey, 255]) });

/** The material of the one render item the scene submits, after the per-frame material hooks have run. */
function drawnMaterial(node: AuraPrimitiveNode): { readonly material: Material; readonly render: () => Material } {
  const snapshot = scene().camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] })).add(node as never).toJSON();
  const entries = createProductionRuntimePrimitiveEntries([node], qr);
  const render = (): Material => {
    const input = createProductionRuntimeRendererInput(snapshot, { width: 640, height: 360 } as HTMLCanvasElement, [], entries, 0, undefined, new Set(), { color: [0, 0, 0], intensity: 0 }, []);
    const items = [...(input.source.collectRenderItems?.() ?? [])] as RenderItem[];
    expect(items).toHaveLength(1);
    return items[0]!.material as Material;
  };
  return { material: render(), render };
}

const box = (spec: ReturnType<typeof material.pbr>): AuraPrimitiveNode => primitives.box({ name: "probe", material: spec }).toJSON() as unknown as AuraPrimitiveNode;

describe("material.pbr texture slots: options", () => {
  it("keeps the slot options on the spec", () => {
    const height = handle();
    const spec = material.pbr({ displacementMap: height, displacementScale: 0.3, displacementBias: -0.1, lightMapIntensity: 2 });
    expect(spec.displacementMap).toBe(height);
    expect(spec.displacementScale).toBe(0.3);
    expect(spec.displacementBias).toBe(-0.1);
    expect(spec.lightMapIntensity).toBe(2);
    expect(hasMaterialStandardSlots(spec)).toBe(true);
    expect(hasMaterialStandardSlots(material.pbr({ color: "#ffffff" }))).toBe(false);
  });

  it("refuses a map that is not a texture handle, and names the fix for a typed asset", () => {
    const asset = { kind: "aura-asset-ref", type: "texture", format: "png", id: "bake", url: "/bake.png" };
    expect(() => material.pbr({ lightMap: asset as never })).toThrow(/MATERIAL_SLOT_TEXTURE_INVALID: material\.pbr\(\{ lightMap \}\).*texture\.load/);
    expect(() => material.pbr({ alphaMap: "mask.png" as never })).toThrow(/MATERIAL_SLOT_TEXTURE_INVALID/);
  });

  it("refuses a scale, bias, intensity or UV set that is not usable", () => {
    expect(() => material.pbr({ displacementScale: Number.NaN })).toThrow(/MATERIAL_SLOT_VALUE_INVALID: material\.pbr\(\{ displacementScale \}\)/);
    expect(() => material.pbr({ lightMapIntensity: "2" as never })).toThrow(/MATERIAL_SLOT_VALUE_INVALID/);
    expect(() => assertMaterialStandardSlots("material.pbr", { texCoords: { lightMap: 2 as never } })).toThrow(/texCoords: \{ lightMap \}/);
  });
});

describe("material.pbr texture slots: the material a primitive is drawn with", () => {
  it("leaves a material without the slots untouched", () => {
    const { material: drawn } = drawnMaterial(box(material.pbr({ color: "#ffffff" })));
    for (const name of ["u_displacementTexture", "u_alphaMapTexture", "u_lightMapTexture", "u_displacementScale", "u_lightMapIntensity"]) {
      expect(drawn.getParameter(name), name).toBeUndefined();
    }
  });

  it("binds each map with its scalars and its UV set", () => {
    const height = handle(), mask = handle(), bake = handle();
    const { material: drawn } = drawnMaterial(box(material.pbr({
      displacementMap: height, displacementScale: 0.3, displacementBias: -0.1, alphaMap: mask, lightMap: bake, lightMapIntensity: 2
    })));
    expect((drawn.getParameter("u_displacementTexture") as TextureBinding).texture).toBe(height.texture);
    expect((drawn.getParameter("u_alphaMapTexture") as TextureBinding).texture).toBe(mask.texture);
    expect((drawn.getParameter("u_lightMapTexture") as TextureBinding).texture).toBe(bake.texture);
    expect(drawn.getParameter("u_displacementScale")).toBe(0.3);
    expect(drawn.getParameter("u_displacementBias")).toBe(-0.1);
    expect(drawn.getParameter("u_lightMapIntensity")).toBe(2);
    // The light map reads the second UV set by default; the other two read the first.
    expect(drawn.getParameter("u_lightMapTextureTexCoord")).toBe(1);
    expect(drawn.getParameter("u_displacementTextureTexCoord")).toBe(0);
    expect(drawn.getParameter("u_alphaMapTextureTexCoord")).toBe(0);
  });

  it("defaults scale 1, bias 0 and intensity 1, and lets texCoords move a slot", () => {
    const { material: drawn } = drawnMaterial(box(material.pbr({ displacementMap: handle(), lightMap: handle(), texCoords: { lightMap: 0, displacementMap: 1 } })));
    expect(drawn.getParameter("u_displacementScale")).toBe(1);
    expect(drawn.getParameter("u_displacementBias")).toBe(0);
    expect(drawn.getParameter("u_lightMapIntensity")).toBe(1);
    expect(drawn.getParameter("u_lightMapTextureTexCoord")).toBe(0);
    expect(drawn.getParameter("u_displacementTextureTexCoord")).toBe(1);
  });

  it("follows a later change to the texture handle's repeat and offset", () => {
    const bake = handle();
    const probe = drawnMaterial(box(material.pbr({ lightMap: bake })));
    expect((probe.material.getParameter("u_lightMapTexture") as TextureBinding).scale).toEqual([1, 1]);
    bake.repeat = [3, 2];
    bake.offset = [0.25, 0.5];
    const next = probe.render().getParameter("u_lightMapTexture") as TextureBinding;
    expect(next.scale).toEqual([3, 2]);
    expect(next.offset).toEqual([0.25, 0.5]);
  });

  it("writes nothing on a frame where nothing changed", () => {
    const probe = drawnMaterial(box(material.pbr({ alphaMap: handle() })));
    const revision = probe.material.getFeatureRevision();
    probe.render();
    probe.render();
    expect(probe.material.getFeatureRevision()).toBe(revision);
  });

  it("does not put the slots on an unlit material", () => {
    const { material: drawn } = drawnMaterial(box(material.pbr({ unlit: true, alphaMap: handle() })));
    expect(drawn.getParameter("u_alphaMapTexture")).toBeUndefined();
  });

  it("never shares a material that carries a slot between nodes", () => {
    const plain = primitives.box({ material: material.pbr({ color: "#ffffff" }) }).toJSON() as unknown as AuraPrimitiveNode;
    const mapped = primitives.box({ material: material.pbr({ color: "#ffffff", lightMap: handle() }) }).toJSON() as unknown as AuraPrimitiveNode;
    expect(isPoolableStaticPrimitiveMaterialNode(plain)).toBe(true);
    expect(isPoolableStaticPrimitiveMaterialNode(mapped)).toBe(false);
  });
});

describe("material.pbr texture slots: applying and removing", () => {
  it("removes a slot again when the spec stops setting it", () => {
    const target = new PBRMaterial();
    const bake = handle();
    expect(applyMaterialStandardSlots(target, { lightMap: bake })).toBe(true);
    expect((target.getParameter("u_lightMapTexture") as TextureBinding).texture).toBe(bake.texture);
    expect(applyMaterialStandardSlots(target, {})).toBe(true);
    // A binding without a texture: the light-map program variant is no longer selected.
    expect((target.getParameter("u_lightMapTexture") as TextureBinding).texture).toBeNull();
    expect(applyMaterialStandardSlots(target, {})).toBe(false);
  });

  it("returns false and reads no parameter for a material that never had a slot", () => {
    const target = new PBRMaterial();
    const revision = target.getFeatureRevision();
    expect(applyMaterialStandardSlots(target, { roughness: 0.5 } as never)).toBe(false);
    expect(applyMaterialStandardSlots(target, undefined)).toBe(false);
    expect(target.getFeatureRevision()).toBe(revision);
  });

  it("refuses a disposed texture handle", () => {
    const gone = handle();
    gone.dispose();
    expect(() => applyMaterialStandardSlots(new PBRMaterial(), { alphaMap: gone })).toThrow(/no backing device texture/);
  });
});

describe("material.pbr texture slots: imported models", () => {
  it("lowers model(asset, { material }) slots to an override that writes every material, and clears them", () => {
    const bake = handle(), height = handle();
    const spec = material.pbr({ lightMap: bake, lightMapIntensity: 1.5, displacementMap: height, displacementScale: 0.2 });
    const lowered = lowerModelMaterialOverrides(spec, undefined);
    expect(lowered.some((override) => override.standardSlots === spec)).toBe(true);
    const body = new PBRMaterial({ name: "body" }), glass = new PBRMaterial({ name: "glass" });
    const snapshot = snapshotMaterials([body, glass]);
    applyMaterialOverrides(snapshot, [body, glass], lowered);
    for (const imported of [body, glass]) {
      expect((imported.getParameter("u_lightMapTexture") as TextureBinding).texture).toBe(bake.texture);
      expect((imported.getParameter("u_displacementTexture") as TextureBinding).texture).toBe(height.texture);
      expect(imported.getParameter("u_lightMapIntensity")).toBe(1.5);
      expect(imported.getParameter("u_displacementScale")).toBe(0.2);
    }
    // An override list without the slots removes them, as it does for the rim.
    applyMaterialOverrides(snapshot, [body, glass], []);
    expect((body.getParameter("u_lightMapTexture") as TextureBinding).texture).toBeNull();
    expect((glass.getParameter("u_displacementTexture") as TextureBinding).texture).toBeNull();
  });

  it("adds no override for a model material without the slots", () => {
    expect(lowerModelMaterialOverrides(material.pbr({ roughness: 0.4 }), undefined).some((override) => override.standardSlots !== undefined)).toBe(false);
  });
});

describe("R187 material slot composition", () => {
  it("replaces AO and base color independently and restores imported bindings", () => {
    const original = handle(180), base = handle(128), ao = handle(120);
    base.colorSpace = "srgb";
    const body = new TexturedPBRMaterial({ name: "body", baseColorTexture: original.texture });
    const snapshot = snapshotMaterials([body]);
    const authored = body.getParameter("u_baseColorTexture");
    try {
      const overrides = lowerModelMaterialOverrides({ texture: base, texTransforms: { baseColor: { offset: [0.25, 0] } } },
        [{ target: "body", occlusionMap: ao, occlusionStrength: 0.5, texCoords: { occlusion: 1 } }]);
      applyMaterialOverrides(snapshot, [body], overrides);
      const replaced = body.getParameter("u_baseColorTexture") as TextureBinding;
      expect(replaced.texture).toBe(base.texture);
      expect(replaced.texture?.colorSpace).toBe("srgb");
      expect(replaced.offset).toEqual([0.25, 0]);
      expect((body.getParameter("u_occlusionTexture") as TextureBinding).texture).toBe(ao.texture);
      expect(body.getParameter("u_occlusionTextureTexCoord")).toBe(1);
      expect(body.getParameter("u_occlusionStrength")).toBe(0.5);
      applyMaterialOverrides(snapshot, [body], []);
      expect(body.getParameter("u_baseColorTexture")).toBe(authored);
      expect(body.getParameter("u_occlusionTextureEnabled")).toBe(0);
      expect(ao.texture.disposed).toBe(false);
    } finally {
      body.dispose(); original.dispose(); base.dispose(); ao.dispose();
    }
  });

  it("uses the green channel on the requested matcap UV set and broadcasts a red toon ramp", () => {
    const mask = handle(160), map = handle();
    mask.channel = 1;
    try {
      const matcap = material.matcap({ map, alphaMap: mask, alphaTest: 0.4 }).custom!;
      expect(matcap.glsl.vertex).toContain("vMaskUv = a_uv1");
      expect(matcap.glsl.fragment).toContain("texture(alphaMapTexture, maskUv).g");
      expect(matcap.wgsl?.fragment).toContain("u_alphaMapTextureSampler, maskUv).g");
      expect(matcap.uniforms?.alphaCutoff).toEqual({ type: "f32", value: 0.4 });
      const toon = material.toon({ gradientMap: map, gradientMapMode: "red" }).custom!;
      expect(toon.glsl.fragment).toContain(".rrr;");
      expect(toon.wgsl?.fragment).toContain(".rrr;");
    } finally { map.dispose(); mask.dispose(); }
  });

  it("shares the same cube across two independent rotations and samples a cube in classic shading", () => {
    const cube = texture.cube(Array.from({ length: 6 }, (_, i) => new Uint8Array([i * 40, 0, 0, 255])));
    const first = new PBRMaterial(), second = new PBRMaterial();
    try {
      applyMaterialStandardSlots(first, { envMap: { texture: cube }, envMapRotation: 0 });
      applyMaterialStandardSlots(second, { envMap: { texture: cube }, envMapRotation: Math.PI / 2 });
      for (const draw of [first, second]) expect((draw.getParameter("u_surfaceEnvironment") as TextureBinding).texture).toBe(cube.texture);
      expect(first.getParameter("u_surfaceYaw")).toBe(0);
      expect(second.getParameter("u_surfaceYaw")).toBe(Math.PI / 2);
      const classic = material.phong({ envMap: cube, envMapRotation: 0.5 }).custom!;
      expect(classic.uniforms?.clEnvMap).toMatchObject({ type: "textureCube" });
      expect(classic.glsl.fragment).toContain("textureLod(u_clEnvMap, clEnvDir, 0.0)");
      expect(classic.wgsl?.fragment).toContain("u_clEnvMapSampler, clEnvDir, 0.0)");
    } finally { first.dispose(); second.dispose(); cube.dispose(); }
  });
});

describe("material environment packets", () => {
  const shader = { reflection: { uniforms: new Map([["u_environmentMap", {}], ["u_environmentCubeMap", {}]]) } } as unknown as RenderShaderProgram;
  it("uses turns for sampled maps, radians for probes and applies each material gain once", () => {
    const cube = texture.cube({ faces: Array.from({ length: 6 }, () => new Uint8Array([128, 0, 0, 255])), colorSpace: "linear" });
    const hdr = texture.data({ width: 2, height: 1, data: new Float32Array([2, 0, 0, 1, 0, 5, 0, 1]), format: "rgba32f", colorSpace: "linear" });
    const target = new PBRMaterial();
    const item: RenderItem = { geometry: Geometry.box(), material: target };
    const packet = new Map<string, UniformValue>();
    const probe = { kind: "environment-probe", specularCube: cube.texture!, mipCount: 1, faceSize: 64,
      sh9: new Float32Array(27).fill(0.1), shTexture: null, background: null, source: "hdri", dispose() {} } as const;
    const settings = { envMapRotation: Math.PI / 2, envMapIntensity: 0.4 };
    try {
      applyMaterialStandardSlots(target, { envMap: { texture: cube }, ...settings });
      applyGeneratedEnvironmentMapUniforms(undefined, item, shader, packet);
      expect((packet.get("u_environmentCubeMap") as TextureBinding).texture).toBe(cube.texture);
      expect(packet.get("u_environmentMapRotation")).toBeCloseTo(0.25);
      expect(packet.get("u_environmentMapIntensity")).toBeCloseTo(0.4);
      applyMaterialStandardSlots(target, { envMap: { probe }, ...settings });
      expect(prd02IblEnvironmentAvailable(undefined, item)).toBe(true);
      applyPrd02EnvironmentUniforms(undefined, item, target, packet);
      expect(packet.get("u_envRotation")).toBeCloseTo(Math.PI / 2);
      expect(packet.get("u_envDiffuseIntensity")).toBeCloseTo(0.4);
      expect(packet.get("u_envSpecularIntensity")).toBeCloseTo(0.4);
      expect((packet.get("u_envSH") as Float32Array)[0]).toBeCloseTo(Math.PI * 0.1);
      const classic = material.phong({ envMap: { probe }, ...settings, envMapMode: "refraction" }).custom!;
      expect(classic.uniforms?.clEnvMap).toMatchObject({ type: "textureCube", value: cube.texture });
      expect(classic.uniforms?.clEnvIntensity).toMatchObject({ value: 0.4 });
      expect(classic.glsl.fragment).toContain("clEnv *= u_clEnvIntensity;");
      expect(classic.wgsl?.fragment).toContain("clEnv *= aura.u_clEnvIntensity;");
      applyMaterialStandardSlots(target, { envMap: { texture: hdr }, envMapIntensity: 0 });
      expect(prd02IblEnvironmentAvailable(undefined, item)).toBe(false);
      packet.clear();
      applyGeneratedEnvironmentMapUniforms(undefined, item, shader, packet);
      expect((packet.get("u_environmentMap") as TextureBinding).texture).toBe(hdr.texture);
      expect(packet.get("u_environmentMapEncoding")).toBe(2);
      expect(packet.get("u_environmentMapIntensity")).toBe(0);
      applyMaterialStandardSlots(target, undefined);
      expect(target.getParameter("u_materialEnvironmentIntensity")).toBe(1);
      expect(target.getParameter("u_surfaceYawEnabled")).toBe(0);
    } finally { item.geometry.dispose(); target.dispose(); cube.dispose(); hdr.dispose(); }
  });
});

it("keeps imported environment gains and rotations independent across snapshot restores", () => {
  const body = new PBRMaterial({ name: "body" }), window = new PBRMaterial({ name: "window" });
  const map = handle(), lightMap = handle();
  const snapshot = snapshotMaterials([body, window]);
  try {
    const overrides = lowerModelMaterialOverrides({ envMap: { texture: map }, envMapIntensity: 0.3, lightMap },
      [{ target: "window", envMapRotation: Math.PI, envMapIntensity: 0.7 }]);
    for (let frame = 0; frame < 2; frame++) {
      applyMaterialOverrides(snapshot, [body, window], overrides);
      expect(body.getParameter("u_materialEnvironmentIntensity")).toBeCloseTo(0.3);
      expect(window.getParameter("u_materialEnvironmentIntensity")).toBeCloseTo(0.7);
      expect(window.getParameter("u_surfaceYaw")).toBe(Math.PI);
      expect((window.getParameter("u_lightMapTexture") as TextureBinding).texture).toBe(lightMap.texture);
      expect((window.getParameter("u_surfaceEnvironment") as TextureBinding).texture).toBe(map.texture);
    }
    applyMaterialOverrides(snapshot, [body, window], []);
    expect(window.getParameter("u_materialEnvironmentIntensity")).toBe(1);
  } finally { body.dispose(); window.dispose(); map.dispose(); lightMap.dispose(); }
});
