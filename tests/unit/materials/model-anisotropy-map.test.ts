import { expect, it } from "vitest";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { applyModelTintBridge } from "../../../packages/engine/src/agent-api/compiler/modelMaterials";
import type { AuraModelNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { applyMaterialOverrides, snapshotMaterials, type TypedGLBActorMaterialOverride } from "../../../packages/engine/src/production-runtime/ModelMaterialOverrides";
import { SkinnedLitMaterial } from "../../../packages/rendering/src/SkinnedLitMaterial";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";

it("replaces the skinned brush direction and restores the authored texture and UV frame", () => {
  const pixels = (red: number) => texture.data({ width: 1, height: 1, data: Uint8Array.of(red, 128, 255, 255), colorSpace: "linear" });
  const original = pixels(0);
  const replacement = pixels(255);
  const material = new SkinnedLitMaterial({
    anisotropyStrength: 0.3, anisotropyTexture: new TextureBinding({ name: "u_anisotropyTexture", texture: original.texture })
  });
  const snapshot = snapshotMaterials([material]);
  const node = { name: "brush", material: { kind: "pbr", anisotropyMap: replacement, anisotropy: 0.9,
    anisotropyRotation: Math.PI / 2, texCoords: { anisotropy: 1 },
    texTransforms: { anisotropy: { offset: [0.1, 0.2], rotation: 0.5 } } } } as unknown as AuraModelNode;
  const overrides = applyModelTintBridge(node).materialOverrides as TypedGLBActorMaterialOverride[];
  applyMaterialOverrides(snapshot, [material], overrides);
  const binding = () => material.getParameter("u_anisotropyTexture") as TextureBinding;
  expect(binding().texture).toBe(replacement.texture);
  expect(binding().offset).toEqual([0.1, 0.2]);
  expect(material.getParameter("u_anisotropyTextureTexCoord")).toBe(1);
  expect(material.getParameter("u_anisotropyRotation")).toBe(Math.PI / 2);
  expect(material.getParameter("u_anisotropyStrength")).toBe(0.9);
  applyMaterialOverrides(snapshot, [material], []);
  expect(binding().texture).toBe(original.texture);
  expect(material.getParameter("u_anisotropyTextureTexCoord")).toBe(0);
  expect(material.getParameter("u_anisotropyStrength")).toBe(0.3);
  material.dispose();
  replacement.dispose();
  original.dispose();
});
