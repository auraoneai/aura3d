import type { AuraMaterialSpec } from "../nodes/types.js";
import { isAuraTextureRef } from "./textureBinding.js";

// The same names as `packages/rendering/src/webgpu/GeneratedPbrStandardSlots.ts` (that module is not a package export).
export const MATERIAL_DISPLACEMENT_TEXTURE_PARAM = "u_displacementTexture";
export const MATERIAL_DISPLACEMENT_SCALE_PARAM = "u_displacementScale";
export const MATERIAL_DISPLACEMENT_BIAS_PARAM = "u_displacementBias";
export const MATERIAL_ALPHA_MAP_TEXTURE_PARAM = "u_alphaMapTexture";
export const MATERIAL_LIGHT_MAP_TEXTURE_PARAM = "u_lightMapTexture";
export const MATERIAL_LIGHT_MAP_INTENSITY_PARAM = "u_lightMapIntensity";

/** The spec options this module lowers. */
export const MATERIAL_STANDARD_SLOT_OPTIONS = ["displacementMap", "displacementScale", "displacementBias", "alphaMap", "lightMap", "lightMapIntensity"] as const;

export type SlotSpec = Pick<AuraMaterialSpec, "displacementMap" | "displacementScale" | "displacementBias" | "alphaMap" | "lightMap" | "lightMapIntensity" | "texCoords" | "unlit" | "envMap" | "envMapRotation" | "envMapIntensity">;

export const MAPS: readonly { readonly option: "displacementMap" | "alphaMap" | "lightMap"; readonly param: string; readonly defaultUvSet: 0 | 1 }[] = [
  { option: "displacementMap", param: MATERIAL_DISPLACEMENT_TEXTURE_PARAM, defaultUvSet: 0 },
  { option: "alphaMap", param: MATERIAL_ALPHA_MAP_TEXTURE_PARAM, defaultUvSet: 0 },
  // Baked light is authored on its own unwrap: the second UV set unless `texCoords.lightMap` says otherwise.
  { option: "lightMap", param: MATERIAL_LIGHT_MAP_TEXTURE_PARAM, defaultUvSet: 1 }
];

/** True when a standard map or per-material environment binding is needed. */
export function hasMaterialStandardSlots(spec: SlotSpec | undefined): boolean {
  return spec !== undefined && (spec.displacementMap !== undefined || spec.alphaMap !== undefined || spec.lightMap !== undefined || spec.envMap?.texture !== undefined || spec.envMap?.probe !== undefined || spec.envMapRotation !== undefined);
}

/**
 * Validates the slot options of a material spec. Throws a `TypeError` for a map that is not a texture handle and a
 * `RangeError` for a scale, bias or intensity that is not a finite number.
 */
export function assertMaterialStandardSlots(builder: string, spec: SlotSpec | undefined): void {
  if (!spec) return;
  if (spec.envMap?.texture !== undefined && !isAuraTextureRef(spec.envMap.texture)) throw new TypeError("envMap.texture requires a texture handle");
  if (spec.envMap?.probe !== undefined) {
    const probe = spec.envMap.probe;
    if (probe?.kind !== "environment-probe" || probe.specularCube?.dimension !== "cube" || probe.specularCube.disposed ||
      probe.specularCube.colorSpace !== "linear" || probe.sh9?.length !== 27 || !probe.sh9.every(Number.isFinite) ||
      !Number.isInteger(probe.mipCount) || probe.mipCount < 1) {
      throw new TypeError("envMap.probe requires a live linear cube, positive mip count and 27 finite SH coefficients");
    }
  }
  if (spec.envMapIntensity !== undefined && (!Number.isFinite(spec.envMapIntensity) || spec.envMapIntensity < 0)) throw new RangeError("envMapIntensity must be finite and non-negative");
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
