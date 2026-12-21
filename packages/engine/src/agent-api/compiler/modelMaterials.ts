// C-15 model-material bridge (PRD-04 P2-3).
// 4.0 Live Fix E2: the A3D_QR_MATERIALS flag-off branch (legacy `tint`
// object with replaceSurfaceTextures:true, which disabled baseColor+MR
// textures and forced uniform plastic values in TypedGLBActor) is deleted.
// `node.material`/`node.materialOverrides` always lower to C-15 overrides,
// independent of flag resolution order or whether setTypedGLBActorQrFlags
// has run yet.
import type { AuraMaterialSpec, AuraModelNode } from "../nodes/types.js";
import type { AuraModelMaterialOverride } from "../../contracts/materials.js";
import { PortableShaderMaterial, type Material } from "@aura3d/rendering";
import { lowerModelMaterialOverrides } from "../../production-runtime/ModelMaterialOverrides.js";
import { MODEL_RENDER_STATE_KEYS, modelRenderStateOverrides } from "./modelRenderState.js";
import { assertAuraCustomMaterialSpec, createCustomShaderMaterial } from "./customMaterial.js";
import { createModelCustomMaterialTextureWork, hasCustomMaterialTextureAssets, type ModelCustomMaterialTextureOptions, type ModelCustomMaterialTextureWork } from "./customTextures.js";

export interface ModelCustomMaterialFactoryContext extends ModelCustomMaterialTextureOptions {
  readonly adoptTextureWork: (work: ModelCustomMaterialTextureWork) => void;
  readonly skinned?: boolean;
}

/** Load-time selection; the actor owns every resulting material and its texture work. */
export interface ModelCustomMaterialSlotOverride {
  readonly target: (materialName: string) => boolean;
  readonly factory: (context: ModelCustomMaterialFactoryContext) => Material;
  readonly replaceTextures: boolean;
  readonly requiresInstanceColors?: boolean;
}

type ModelNodeMaterialSeams = AuraModelNode & {
  readonly materialOverrides?: readonly AuraModelMaterialOverride[];
  readonly variant?: string;
};

function modelOptionError(message: string): never {
  const error = new Error(`MODEL_OPTION_UNSUPPORTED: ${message}`);
  Object.assign(error, { code: "MODEL_OPTION_UNSUPPORTED" });
  throw error;
}

function customMaterialError(message: string): never {
  const error = new Error(`MODEL_CUSTOM_MATERIAL_UNSUPPORTED: ${message}`);
  Object.assign(error, { code: "MODEL_CUSTOM_MATERIAL_UNSUPPORTED" });
  throw error;
}

// Base colour and AO accept loaded texture handles. Environment sources are
// bound separately, including named cube-camera captures on resolved GLB draws.
const UNSUPPORTED_MODEL_TEXTURE_OPTIONS: readonly (keyof AuraMaterialSpec)[] = [
  "normal", "normalScale", "roughnessMap", "diffuseRoughnessMap", "bumpMap", "bumpFactor",
  "metalnessMap", "emissiveMap", "clearcoatMap",
  "clearcoatRoughnessMap", "clearcoatNormalMap", "clearcoatNormalScale", "sheenColorMap",
  "sheenRoughnessMap", "iridescenceMap", "iridescenceThicknessMap",
  "specularIntensityMap", "specularColorMap", "transmissionMap", "thicknessMap",
  "texCoords", "texTransforms", "sampling", "slotSampling", "textureAnisotropy"
];

function assertModelEnvMap(envMap: AuraMaterialSpec["envMap"]): void {
  if (envMap === undefined) return;
  if (envMap && typeof envMap === "object" && !Array.isArray(envMap) && Object.keys(envMap).length === 1) {
    if (typeof envMap.cubeCamera === "string" && envMap.cubeCamera.length > 0) return;
    if (envMap.texture?.kind === "aura-texture-ref" || envMap.probe?.kind === "environment-probe") return;
  }
  modelOptionError("model.material.envMap expects one named cubeCamera, texture handle or environment probe");
}

const MODEL_OVERRIDE_KEYS = new Set([
  "texture", "occlusionMap", "occlusionStrength", "anisotropyMap", "anisotropy", "anisotropyRotation", "texCoords", "texTransforms",
  "target", "color", "colorMode", "replaceTextures", "roughness", "metallic", "emissive",
  "emissiveIntensity", "clearcoat", "clearcoatRoughness", "envMap", "envMapRotation", "envMapIntensity", "opacity", "rim",
  "transmission", "iridescence", "sheen", "sheenColor", "sheenRoughness",
  // r187 parity (s04b): per-material render state and flat shading on imported materials.
  ...MODEL_RENDER_STATE_KEYS, "flatShading", "wireframe", "fog"
]);

const CUSTOM_MODEL_SHADER_KEYS = new Set([
  "glsl", "wgsl", "uniforms", "uniformAliases", "defines", "precision", "transparent", "depthWrite",
  "depthTest", "side", "blending", "fog", "patch", "receiveShadow", "castShadow",
  // The graph adapter supplies these paired programs internally.
  "graphDepth", "graphSkinning", "graphStorage", "depthStages", "skinningStages", "uniformGroups",
  "requiredFeatures", "programRevision", "wgslPatch", "rawAttributes", "rawTransforms",
  // Point/spot shadow casters: the program rides on the created material (customDistanceShaderKey and the skinned
  // distance variants), so it applies to imported meshes the same way it does to primitives. material.distance emits it.
  "shadowDistance",
  // r187 parity (s04): per-material render state.
  "forceSinglePass", "shadowSide", "dithering", "toneMapped", "depthFunc", "polygonOffset", "colorWrite", "stencil", "blendEquation",
  // r187 parity (s04b): the wireframe flag, set on the material the actor creates.
  "wireframe"
]);

/**
 * Each material name is an independent match. RegExp.test otherwise advances
 * lastIndex for /g and /y targets, causing repeated applications and variant
 * changes to select different slots. Clone the expression so the caller's
 * RegExp is never mutated. The intrinsic source getter also accepts regexps
 * originating in another browser realm without accepting regex-like objects.
 */
function modelMaterialTarget(target: unknown, index: number): ((name: string) => boolean) | undefined {
  if (target === undefined) return undefined;
  const entries: readonly unknown[] = Array.isArray(target) ? target : [target];
  const matchers = Array.from(entries, (entry): ((name: string) => boolean) => {
    if (entry === "*") return () => true;
    if (typeof entry === "string") return (name) => name === entry;
    let expression: RegExp;
    try {
      const source = Object.getOwnPropertyDescriptor(RegExp.prototype, "source")!.get!.call(entry) as string;
      const flags = Object.getOwnPropertyDescriptor(RegExp.prototype, "flags")!.get!.call(entry) as string;
      expression = new RegExp(source, flags);
    } catch {
      return modelOptionError(`model.materialOverrides[${index}].target must contain only material names or regular expressions`);
    }
    return (name) => {
      expression.lastIndex = 0;
      return expression.test(name);
    };
  });
  return (name) => matchers.some((match) => match(name));
}

function lowerImportedModelMaterials(node: AuraModelNode, overrides: readonly AuraModelMaterialOverride[] | undefined) {
  const material = node.material;
  const hasReplacement = (slot: string): boolean =>
    (slot === "baseColor" && material?.texture !== undefined) ||
    (slot === "occlusion" && material?.occlusionMap !== undefined) ||
    (slot === "anisotropy" && material?.anisotropyMap !== undefined);
  for (const key of UNSUPPORTED_MODEL_TEXTURE_OPTIONS) {
    // r187 parity (s08): the UV sets of displacementMap, alphaMap and lightMap are applied to imported materials.
    if (key === "texCoords" && material?.texCoords && Object.keys(material.texCoords).every(slot =>
      slot === "displacementMap" || slot === "alphaMap" || slot === "lightMap" || hasReplacement(slot))) continue;
    if (key === "texTransforms" && material?.texTransforms && Object.keys(material.texTransforms).every(hasReplacement)) continue;
    if (material?.[key] !== undefined) {
      modelOptionError(`model.material.${key} cannot replace or configure imported texture slots`);
    }
  }
  assertModelEnvMap(material?.envMap);
  const targets = Array.from(overrides ?? [], (override, index) => {
    if (!override || typeof override !== "object" || Array.isArray(override)) {
      modelOptionError(`model.materialOverrides[${index}] must be an override object`);
    }
    for (const [key, value] of Object.entries(override)) {
      if (value !== undefined && !MODEL_OVERRIDE_KEYS.has(key)) {
        modelOptionError(`model.materialOverrides[${index}].${key} is not supported for an imported material override`);
      }
    }
    if (override.colorMode !== undefined && override.colorMode !== "multiply" && override.colorMode !== "replace") {
      modelOptionError(`model.materialOverrides[${index}].colorMode must be 'multiply' or 'replace'`);
    }
    if (override.colorMode !== undefined && override.color === undefined) {
      modelOptionError(`model.materialOverrides[${index}].colorMode requires color`);
    }
    return modelMaterialTarget(override.target, index);
  });
  const lowered = lowerModelMaterialOverrides(material, overrides);
  const firstOverride = lowered.length - (overrides?.length ?? 0);
  for (const [index, override] of (overrides ?? []).entries()) {
    const slot = firstOverride + index;
    lowered[slot] = {
      ...lowered[slot],
      ...(targets[index] ? { target: targets[index] } : {}),
      // The actor folds fields independently. Clear the other colour mode so
      // the last matching colour wins even when modes change between entries.
      ...(override.color === undefined ? {}
        : override.colorMode === "replace" ? { baseColorMultiply: undefined } : { baseColorReplace: undefined })
    };
  }
  // r187 parity (s04b): `opacity < 1` and the render-state options become load-time render-state overrides.
  // The label only names the owner in render-state warnings; a node built from a bare `url` has no asset ref.
  const owner = node.name ?? (node.asset as { readonly id?: string } | undefined)?.id ?? (node as unknown as { readonly url?: string }).url ?? "model";
  return [...lowered, ...modelRenderStateOverrides(material, overrides, `model(${owner})`)];
}

function customModelMaterialFactory(materialSpec: AuraMaterialSpec, name: string, slot: boolean) {
  const spec = materialSpec.custom;
  assertAuraCustomMaterialSpec(spec, name);
  for (const [key, value] of Object.entries(spec)) {
    if (value !== undefined && !CUSTOM_MODEL_SHADER_KEYS.has(key)) {
      customMaterialError(`custom shader field '${key}' is not supported on imported models`);
    }
  }
  for (const [key, value] of Object.entries(materialSpec)) {
    // Whole-model clipping is attached to the render item separately; a slot
    // does not yet have a corresponding clipping attachment.
    if (value !== undefined && key !== "kind" && key !== "custom" && key !== "name" && key !== "allowOverride" && (slot || (key !== "clipping" && key !== "shadowLightIds"))) {
      customMaterialError(`model custom material field '${key}' is not applied; configure the shader through material.custom instead`);
    }
  }
  if (materialSpec.name !== undefined && (typeof materialSpec.name !== "string" || materialSpec.name.length === 0)) {
    customMaterialError("model custom material name must be a non-empty string");
  }
  return (context?: ModelCustomMaterialFactoryContext): Material => {
    const hasTextureAssets = hasCustomMaterialTextureAssets(materialSpec);
    if (hasTextureAssets && typeof context?.adoptTextureWork !== "function") {
      const error = new Error("MODEL_CUSTOM_TEXTURE_CONTEXT_REQUIRED: custom model texture asset refs require an actor-owned texture work context");
      Object.assign(error, { code: "MODEL_CUSTOM_TEXTURE_CONTEXT_REQUIRED" });
      throw error;
    }
    const material = createCustomShaderMaterial(spec, materialSpec.name ?? name);
    if (context?.skinned && !(spec.skinningStages && material.graphSkinningShaderKeys && material.graphSkinningDepthShaderKeys)
      && (!material.graphMaterial || !PortableShaderMaterial.hasGraphClippingContract(material))) {
      const error = new Error("MODEL_CUSTOM_MATERIAL_UNSUPPORTED: skinned custom shaders require certified paired forward/depth skinning variants with live palette bindings");
      Object.assign(error, { code: "MODEL_CUSTOM_MATERIAL_UNSUPPORTED" });
      try { material.dispose(); } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], "Model custom material setup and cleanup failed");
      }
      throw error;
    }
    if (!hasTextureAssets) return material;
    let work: ModelCustomMaterialTextureWork | undefined;
    try {
      work = createModelCustomMaterialTextureWork(name, material, materialSpec, context);
      context!.adoptTextureWork(work);
      return material;
    } catch (error) {
      const failures = [error];
      void work?.ready.catch(() => undefined);
      try { work?.dispose(); } catch (cleanupError) { failures.push(cleanupError); }
      try { material.dispose(); } catch (cleanupError) { failures.push(cleanupError); }
      if (failures.length > 1) throw new AggregateError(failures, "Model custom material setup and cleanup failed");
      throw error;
    }
  };
}

export function applyModelTintBridge(node: AuraModelNode): Record<string, unknown> {
  const seams = node as ModelNodeMaterialSeams;
  const lod = node.lod !== undefined ? { lod: node.lod } : {};
  // The resource loader treats an empty string as "no variant". Reject it
  // instead of silently rendering the authored default.
  if (seams.variant !== undefined && (typeof seams.variant !== "string" || seams.variant.length === 0)) {
    modelOptionError("model.variant must be a non-empty material variant name");
  }
  if (seams.materialOverrides !== undefined && !Array.isArray(seams.materialOverrides)) {
    modelOptionError("model.materialOverrides must be an array");
  }
  if (node.material?.kind === "depth-preview") {
    if (!node.material.depthPreview) modelOptionError("missing depth preview range");
    // Keep the imported surface so its skin, morphs, UVs and alpha mask survive.
    // The normal override bridge still owns displacement, alpha maps and exempt custom slots.
    const { kind: _kind, depthPreview, ...surface } = node.material;
    return applyModelTintBridge({ ...node, material: { ...surface, side: depthPreview.side, depthWrite: surface.depthWrite ?? true } });
  }
  if (node.material?.kind === "custom") {
    const name = `model(${node.name ?? node.asset.id}).material`;
    const factory = customModelMaterialFactory(node.material, name, false);
    if ((seams.materialOverrides?.length ?? 0) > 0) {
      customMaterialError("PBR materialOverrides cannot be combined with a custom shader; encode the desired values in its uniforms");
    }
    return {
      // Defer allocation until the actor owns the loaded asset; actor disposal
      // releases the material, including its registered shader sources.
      customMaterialFactory: factory,
      ...lod,
      ...(seams.variant !== undefined ? { materialVariant: seams.variant } : {})
    };
  }
  const customMaterialOverrides: ModelCustomMaterialSlotOverride[] = [];
  const pbrOverrides: AuraModelMaterialOverride[] = [];
  for (const [index, override] of (seams.materialOverrides ?? []).entries()) {
    if (!override || typeof override !== "object" || Array.isArray(override)) {
      modelOptionError(`model.materialOverrides[${index}] must be an override object`);
    }
    if (override.material === undefined) {
      pbrOverrides.push(override);
      continue;
    }
    for (const [key, value] of Object.entries(override)) {
      if (value !== undefined && key !== "target" && key !== "material" && key !== "replaceTextures") {
        customMaterialError(`model.materialOverrides[${index}].${key} cannot be applied to a custom shader`);
      }
    }
    if (!override.material || typeof override.material !== "object" || override.material.kind !== "custom") {
      customMaterialError(`model.materialOverrides[${index}].material must be a custom material`);
    }
    if (override.target === undefined || (Array.isArray(override.target) && override.target.length === 0)) {
      customMaterialError(`model.materialOverrides[${index}].material requires a non-empty target`);
    }
    if (override.replaceTextures !== undefined && typeof override.replaceTextures !== "boolean") {
      modelOptionError(`model.materialOverrides[${index}].replaceTextures must be a boolean`);
    }
    const target = modelMaterialTarget(override.target, index)!;
    if (node.instanceColorTarget && node.instanceColorTarget !== "base") {
      customMaterialError("custom slot shaders cannot apply the model's instanceColorTarget mode");
    }
    customMaterialOverrides.push({
      target,
      factory: customModelMaterialFactory(override.material, `model(${node.name ?? node.asset.id}).materialOverrides[${index}]`, true),
      replaceTextures: override.replaceTextures === true,
      ...(node.instanceColors?.length ? { requiresInstanceColors: true } : {})
    });
  }
  const materialOverrides = lowerImportedModelMaterials(node, pbrOverrides);
  return {
    ...(materialOverrides.length > 0 ? { materialOverrides } : {}),
    ...(customMaterialOverrides.length > 0 ? { customMaterialOverrides } : {}),
    ...lod,
    // C-15: `node.variant` selects a declared KHR_materials_variants material at load (R11).
    ...(seams.variant !== undefined ? { materialVariant: seams.variant } : {})
  };
}
