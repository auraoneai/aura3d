import { describe, expect, it } from "vitest";
import { PBRMaterial, TextureBinding, type Material, type RenderItem } from "../../../packages/rendering/src";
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
