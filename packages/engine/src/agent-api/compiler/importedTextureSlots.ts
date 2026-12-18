import { TextureBinding, type Material } from "@aura3d/rendering";
import type { AuraModelMaterialOverride } from "../../contracts/materials.js";
import type { AuraMaterialSpec } from "../nodes/types.js";
import { isAuraTextureRef, mergedTransform, resolveAuraTextureRef } from "./textures.js";

export type ImportedSlots = Pick<AuraModelMaterialOverride, "texture" | "occlusionMap" | "occlusionStrength" | "texCoords" | "texTransforms">;

export function importedSlots(spec?: AuraMaterialSpec | ImportedSlots): ImportedSlots | undefined {
  if (!spec || (spec.texture === undefined && spec.occlusionMap === undefined && spec.occlusionStrength === undefined)) return;
  const { texture, occlusionMap, occlusionStrength } = spec;
  if (texture !== undefined && !isAuraTextureRef(texture)) throw new TypeError("MODEL_OPTION_UNSUPPORTED: imported texture requires a loaded texture handle");
  if (occlusionMap !== undefined && !isAuraTextureRef(occlusionMap)) throw new TypeError("MODEL_OPTION_UNSUPPORTED: imported occlusionMap requires a loaded texture handle");
  if (occlusionStrength !== undefined && (!Number.isFinite(occlusionStrength) || occlusionStrength < 0 || occlusionStrength > 1)) throw new RangeError("occlusionStrength must be in [0,1]");
  return {
    ...(texture && { texture }), ...(occlusionMap && { occlusionMap }),
    ...(occlusionStrength !== undefined && { occlusionStrength }),
    ...(spec.texCoords && { texCoords: spec.texCoords }),
    ...(spec.texTransforms && { texTransforms: spec.texTransforms })
  };
}

/** Apply after snapshot restoration. Handles stay owned by the caller. */
export function applyImportedSlots(material: Material, slots: ImportedSlots): void {
  for (const slot of ["baseColor", "occlusion"] as const) {
    const ref = slot === "baseColor" ? slots.texture : slots.occlusionMap;
    if (!ref) continue;
    const name = `u_${slot}Texture`;
    if (!material.getParameters().has(name)) throw new TypeError(`MODEL_OPTION_UNSUPPORTED: ${material.name} lacks a ${slot} texture slot`);
    const { texture, sampler, transform: mapping } = resolveAuraTextureRef(ref);
    if (slot === "occlusion" && texture.colorSpace !== "linear") throw new TypeError("occlusionMap needs a linear texture");
    const transform = mergedTransform(message => { throw new RangeError(message); }, slot, slots.texTransforms?.[slot], mapping);
    material.setParameter(name, new TextureBinding({ name, texture, sampler, transform, expectedDimension: "2d" }));
    material.setParameter(name + "Enabled", 1);
    material.setParameter(name + "Offset", transform?.offset ?? [0, 0]);
    material.setParameter(name + "Scale", transform?.scale ?? [1, 1]);
    material.setParameter(name + "Rotation", transform?.rotation ?? 0);
    material.setParameter(name + "TexCoord", slots.texCoords?.[slot] ?? ref.channel ?? 0);
  }
  if (slots.occlusionStrength !== undefined && material.getParameters().has("u_occlusionStrength")) {
    material.setParameter("u_occlusionStrength", slots.occlusionStrength);
  }
}
