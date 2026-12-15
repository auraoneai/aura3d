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

import { PortableShaderMaterial, Sampler, TextureBinding, type Material } from "@aura3d/rendering";
import type { AuraTextureRef } from "../nodes/types.js";
import { resolveAuraTextureRef } from "../materials/textureBacking.js";

import {
  MAPS, MATERIAL_DISPLACEMENT_SCALE_PARAM, MATERIAL_DISPLACEMENT_BIAS_PARAM, MATERIAL_LIGHT_MAP_INTENSITY_PARAM,
  assertMaterialStandardSlots, hasMaterialStandardSlots, type SlotSpec
} from "../materials/standardSlots.js";

export * from "../materials/standardSlots.js";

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
const activeProbes = new WeakMap<Material, NonNullable<SlotSpec["envMap"]>["probe"]>();
const priorIntensity = new WeakMap<Material, number>();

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
  const probe = wanted ? spec.envMap?.probe : undefined;
  if (previous === signature && activeProbes.get(material) === probe) {
    // Imported models restore authored values before reapplying their overrides.
    if (priorIntensity.has(material) && material.getParameter("u_materialEnvironmentIntensity") !== (spec?.envMapIntensity ?? 1)) {
      material.setParameter("u_materialEnvironmentIntensity", spec?.envMapIntensity ?? 1);
      return true;
    }
    return false;
  }
  const envRef = wanted ? spec.envMap?.texture : undefined;
  if (envRef || probe) {
    const { texture, sampler } = probe
      ? { texture: probe.specularCube, sampler: Sampler.trilinear({ wrap: "clamp" }) }
      : resolveAuraTextureRef(envRef!);
    if (texture.dimension !== "cube" && texture.dimension !== "2d") throw new TypeError("envMap.texture requires a cube or equirectangular texture");
    if (!priorIntensity.has(material)) priorIntensity.set(material, Number(material.getParameter("u_materialEnvironmentIntensity") ?? 1));
    material.setParameter("u_surfaceEnvironment", new TextureBinding({ name: "u_surfaceEnvironment", texture, sampler }));
    material.setParameter("u_surfaceMips", probe?.mipCount ?? texture.mipLevelCount);
    material.setParameter("u_materialEnvironmentIntensity", spec?.envMapIntensity ?? 1);
  } else if (priorIntensity.has(material)) {
    material.setParameter("u_surfaceEnvironment", new TextureBinding({ name: "u_surfaceEnvironment" }));
    material.setParameter("u_materialEnvironmentIntensity", priorIntensity.get(material)!);
    priorIntensity.delete(material);
  }
  if (probe) {
    activeProbes.set(material, probe);
    material.setParameter("u_surfaceSH", probe.sh9);
  } else if (activeProbes.delete(material)) {
    material.setParameter("u_surfaceSH", 0);
  }
  if (spec?.envMapRotation !== undefined || material.getParameter("u_surfaceYaw") !== undefined) {
    material.setParameter("u_surfaceYaw", wanted ? spec.envMapRotation ?? 0 : 0);
    material.setParameter("u_surfaceYawEnabled", spec?.envMapRotation !== undefined ? 1 : 0);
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
