// three.js r187 parity, step 8: the standard-material texture slots `displacementMap`, `alphaMap` and `lightMap` on
// `material.pbr` (and every builder that returns the same spec).
//
// The generated PBR program has one variant per slot (`packages/rendering/src/materials/standardSlots.ts`), selected by
// a texture parameter on the material the draw uses. This module carries the spec's slots onto that material: for a
// primitive on every frame (so a change to the texture handle's repeat, offset or filter is picked up), for an imported
// model when its material overrides are applied.
//
// The slots take a texture handle (`texture.data`, `texture.canvas`, `await texture.load(url)`), which resolves to a
// device texture at once. A typed asset reference (`assets.x`) is refused with an error that says so.

import { PortableShaderMaterial, TextureBinding, type Material } from "@aura3d/rendering";
import type { AuraMaterialSpec, AuraTextureRef } from "../nodes/types.js";
import { isAuraTextureRef, resolveAuraTextureRef } from "./textures.js";

// The same names as `packages/rendering/src/webgpu/GeneratedPbrStandardSlots.ts` (that module is not a package export).
export const MATERIAL_DISPLACEMENT_TEXTURE_PARAM = "u_displacementTexture";
export const MATERIAL_DISPLACEMENT_SCALE_PARAM = "u_displacementScale";
export const MATERIAL_DISPLACEMENT_BIAS_PARAM = "u_displacementBias";
export const MATERIAL_ALPHA_MAP_TEXTURE_PARAM = "u_alphaMapTexture";
export const MATERIAL_LIGHT_MAP_TEXTURE_PARAM = "u_lightMapTexture";
export const MATERIAL_LIGHT_MAP_INTENSITY_PARAM = "u_lightMapIntensity";

/** The spec options this module lowers. */
export const MATERIAL_STANDARD_SLOT_OPTIONS = ["displacementMap", "displacementScale", "displacementBias", "alphaMap", "lightMap", "lightMapIntensity"] as const;

type SlotSpec = Pick<AuraMaterialSpec, "displacementMap" | "displacementScale" | "displacementBias" | "alphaMap" | "lightMap" | "lightMapIntensity" | "texCoords" | "unlit" | "envMap" | "envMapRotation" | "envMapIntensity">;

const MAPS: readonly { readonly option: "displacementMap" | "alphaMap" | "lightMap"; readonly param: string; readonly defaultUvSet: 0 | 1 }[] = [
  { option: "displacementMap", param: MATERIAL_DISPLACEMENT_TEXTURE_PARAM, defaultUvSet: 0 },
  { option: "alphaMap", param: MATERIAL_ALPHA_MAP_TEXTURE_PARAM, defaultUvSet: 0 },
  // Baked light is authored on its own unwrap: the second UV set unless `texCoords.lightMap` says otherwise.
  { option: "lightMap", param: MATERIAL_LIGHT_MAP_TEXTURE_PARAM, defaultUvSet: 1 }
];

/** True when the spec sets one of the three maps. */
export function hasMaterialStandardSlots(spec: SlotSpec | undefined): boolean {
  return spec !== undefined && (spec.displacementMap !== undefined || spec.alphaMap !== undefined || spec.lightMap !== undefined || spec.envMap?.texture !== undefined || spec.envMapRotation !== undefined);
}

/**
 * Validates the slot options of a material spec. Throws a `TypeError` for a map that is not a texture handle and a
 * `RangeError` for a scale, bias or intensity that is not a finite number.
 */
export function assertMaterialStandardSlots(builder: string, spec: SlotSpec | undefined): void {
  if (!spec) return;
  if (spec.envMap?.texture !== undefined && !isAuraTextureRef(spec.envMap.texture)) throw new TypeError("envMap.texture requires a texture handle");
  if (spec.envMapRotation !== undefined && !Number.isFinite(spec.envMapRotation)) throw new RangeError("envMapRotation must be finite");
  for (const { option } of MAPS) {
    const value = spec[option] as unknown;
    if (value === undefined || isAuraTextureRef(value)) continue;
    const asset = typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "aura-asset-ref";
    throw new TypeError(`MATERIAL_SLOT_TEXTURE_INVALID: ${builder}({ ${option} }) takes a texture handle (texture.data, texture.canvas or await texture.load(url))${asset ? `; a typed asset reference is not accepted here, load it first with texture.load` : ""}`);
  }
  for (const option of ["displacementScale", "displacementBias", "lightMapIntensity"] as const) {
    const value = spec[option] as unknown;
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) {
      throw new RangeError(`MATERIAL_SLOT_VALUE_INVALID: ${builder}({ ${option} }) must be a finite number, got ${String(value)}`);
    }
  }
  for (const { option } of MAPS) {
    const uvSet = spec.texCoords?.[option] as unknown;
    if (uvSet !== undefined && uvSet !== 0 && uvSet !== 1) throw new RangeError(`MATERIAL_SLOT_VALUE_INVALID: ${builder}({ texCoords: { ${option} } }) must be 0 or 1`);
  }
}

/** Every field of a handle that changes the binding built from it. */
function handleSignature(ref: AuraTextureRef): string {
  return `${ref.id}|${ref.channel}|${ref.matrix}|${ref.wrapR}|${ref.wrapS}|${ref.wrapT}|${ref.repeat[0]},${ref.repeat[1]}|${ref.offset[0]},${ref.offset[1]}|${ref.rotation}|${ref.center[0]},${ref.center[1]}|${ref.anisotropy}|${ref.minFilter}|${ref.magFilter}`;
}

function slotSignature(spec: SlotSpec): string {
  let signature = `${spec.envMap?.texture ? handleSignature(spec.envMap.texture) : "-"};${spec.envMapRotation ?? "-"};${spec.envMapIntensity ?? 1};`;
  for (const { option, defaultUvSet } of MAPS) {
    const ref = spec[option];
    signature += ref === undefined ? "-;" : `${handleSignature(ref)}@${spec.texCoords?.[option] ?? defaultUvSet};`;
  }
  return `${signature}${spec.displacementScale ?? 1};${spec.displacementBias ?? 0};${spec.lightMapIntensity ?? 1}`;
}

/** What each material was last given, so a frame without a change writes nothing. */
const applied = new WeakMap<Material, string>();

/**
 * Writes the spec's `displacementMap`, `alphaMap` and `lightMap` (with their scalars and UV sets) onto `material`, or
 * removes them again when the spec no longer sets them. Writes only on change, so it is cheap to call every frame: for
 * a spec without the slots on a material that never had them it reads three fields and returns. Unlit specs and
 * custom-shader materials are left alone. Returns true when a parameter was written.
 */
export function applyMaterialStandardSlots(material: Material | undefined, spec: SlotSpec | undefined): boolean {
  if (!material) return false;
  const wanted = spec !== undefined && spec.unlit !== true && hasMaterialStandardSlots(spec);
  const previous = applied.get(material);
  if (!wanted && previous === undefined) return false;
  if (material.disposed || material instanceof PortableShaderMaterial) return false;
  if (wanted) assertMaterialStandardSlots("material", spec);
  const signature = wanted ? slotSignature(spec) : "";
  if (previous === signature) return false;
  const envRef = wanted ? spec.envMap?.texture : undefined;
  if (envRef) {
    const { texture, sampler } = resolveAuraTextureRef(envRef);
    if (texture.dimension !== "cube" && texture.dimension !== "2d") throw new TypeError("envMap.texture requires a cube or equirectangular texture");
    material.setParameter("u_surfaceEnvironment", new TextureBinding({ name: "u_surfaceEnvironment", texture, sampler }));
    material.setParameter("u_materialEnvironmentIntensity", spec?.envMapIntensity ?? 1);
  } else if (material.getParameter("u_surfaceEnvironment")) {
    material.setParameter("u_surfaceEnvironment", new TextureBinding({ name: "u_surfaceEnvironment" }));
  }
  if (spec?.envMapRotation !== undefined || material.getParameter("u_surfaceYaw") !== undefined) {
    material.setParameter("u_surfaceYaw", wanted ? spec.envMapRotation ?? 0 : 0);
  }
  for (const { option, param, defaultUvSet } of MAPS) {
    const ref = wanted ? spec[option] : undefined;
    if (ref !== undefined) {
      const binding = resolveAuraTextureRef(ref);
      if (binding.texture.colorSpace !== "linear") throw new TypeError(`${option} requires a linear texture`);
      material.setParameter(param, new TextureBinding({ name: param, texture: binding.texture, sampler: binding.sampler, transform: binding.transform }));
      material.setParameter(`${param}TexCoord`, spec!.texCoords?.[option] ?? ref.channel ?? defaultUvSet);
    } else if (previous !== undefined && previous !== "") {
      // A binding without a texture: the slot's program variant stops being selected.
      material.setParameter(param, new TextureBinding({ name: param }));
    }
  }
  if (wanted) {
    material.setParameter(MATERIAL_DISPLACEMENT_SCALE_PARAM, spec.displacementScale ?? 1);
    material.setParameter(MATERIAL_DISPLACEMENT_BIAS_PARAM, spec.displacementBias ?? 0);
    material.setParameter(MATERIAL_LIGHT_MAP_INTENSITY_PARAM, spec.lightMapIntensity ?? 1);
  }
  applied.set(material, signature);
  return true;
}
