// three.js r187 parity, step s04b: the per-material render-state options on imported models.
//
// A glTF material gets its render state when the loader creates it (`GLTFMaterialRenderStateOverride`). The model
// node lowered `model(asset, { material })` and `materialOverrides` to scalar overrides only, so `depthFunc`,
// `polygonOffset`, `colorWrite`, `stencil`, `blendEquation`, `depthTest`, `depthWrite` and `side` on them had no
// effect: a loaded material kept the state it was loaded with. This module lowers those options to load-time
// render-state overrides, per material name and for the whole model. (`flatShading` is a program flag, not render
// state: the actor's override pass writes it, see `production-runtime/ModelMaterialOverrides.ts`.)

import type { GLTFMaterialRenderStateOverride } from "@aura3d/assets/browser";
import type { RenderState } from "@aura3d/rendering";
import type { AuraModelMaterialOverride } from "../../contracts/materials.js";
import type { AuraMaterialSpec } from "../nodes/types.js";
import { lowerMaterialRenderOptions, materialCullMode, type MaterialRenderOptionSource } from "./materialRenderState.js";

/** The override fields this module reads; `AuraModelMaterialOverride` and `AuraMaterialSpec` both carry them. */
export const MODEL_RENDER_STATE_KEYS = ["transparent", "doubleSided", "shadowSide", "alphaHash", "premultipliedAlpha", "forceSinglePass", "dithering", "toneMapped", "depthTest", "depthFunc", "depthWrite", "polygonOffset", "colorWrite", "stencil", "blendEquation", "side"] as const;

/** A preset builder records the options it filled in itself here; only authored options reach an imported model. */
const PRESET_DEFAULTS = Symbol.for("aura3d.presetDefaults");
const OPACITY_REASON = "model opacity override";
const OPTION_REASON = "model material render-state option";

const EVERY_MATERIAL = /^/;

/** A source of render-state options: an entry of `materialOverrides`, or the model's own `material` spec. */
type ModelRenderOptionSource = MaterialRenderOptionSource & Pick<AuraMaterialSpec, "opacity" | "alphaMap" | "unlit" | "transparent" | "blend" | "alphaMode">;

/**
 * Lower the explicitly authored state. Opacity remains separate until the
 * loader knows which entry supplied the final opacity for a material.
 */
function modelRenderStateFor(
  authored: ModelRenderOptionSource,
  owner: string
): Pick<GLTFMaterialRenderStateOverride, "renderState" | "modelOpacity"> {
  // `material.glass()` and the other presets fill in options of their own (`doubleSided`, `depthWrite`...). Those
  // describe the preset's surface, not the imported one, so they are left out, as the scalar overrides leave them out.
  const defaulted = (authored as { [PRESET_DEFAULTS]?: ReadonlySet<string> })[PRESET_DEFAULTS];
  const source: ModelRenderOptionSource = defaulted
    ? Object.fromEntries(Object.entries(authored).filter(([key]) => key === "opacity" || !defaulted.has(key)))
    : authored;
  const patch = lowerMaterialRenderOptions(source, owner, "triangles", true);
  const state: Record<string, unknown> = { ...patch };
  if (source.transparent !== undefined && typeof source.transparent !== "boolean") throw new RangeError(`${owner}: transparent must be a boolean`);
  if (patch.blendMode !== undefined) state.blend = true;
  else if (source.blend !== undefined || source.transparent !== undefined || source.alphaMode !== undefined) {
    state.blend = source.blend !== undefined ? source.blend !== "opaque" : source.transparent ?? (source.alphaMode === "blend");
    state.blendMode = source.blend ?? (state.blend ? "alpha" : "opaque");
  } else if (source.alphaMap !== undefined && source.unlit !== true && !source.alphaHash) state.blend = true;
  if (source.depthWrite !== undefined) {
    if (typeof source.depthWrite !== "boolean") throw new RangeError(`${owner}: depthWrite must be a boolean`);
    state.depthWrite = source.depthWrite;
  }
  if (source.side !== undefined && source.side !== "front" && source.side !== "back" && source.side !== "double") {
    throw new RangeError(`${owner}: side must be front, back, or double`);
  }
  if (source.doubleSided !== undefined && typeof source.doubleSided !== "boolean") throw new RangeError(`${owner}: doubleSided must be a boolean`);
  if (source.doubleSided === true || (source.doubleSided === undefined && source.side === "double")) state.cullMode = "none";
  else if (source.side !== undefined || source.doubleSided === false) state.cullMode = materialCullMode(source, "back");
  return {
    renderState: state as Partial<RenderState>,
    ...(typeof source.opacity === "number" && Number.isFinite(source.opacity) ? { modelOpacity: source.opacity } : {})
  };
}

/** A target of a `materialOverrides` entry as the loader matches it: an exact name or a pattern. */
function loaderTargets(target: AuraModelMaterialOverride["target"]): readonly (string | RegExp)[] {
  const entries: readonly unknown[] = target === undefined ? [EVERY_MATERIAL] : Array.isArray(target) ? target : [target];
  const targets: (string | RegExp)[] = [];
  for (const entry of entries) {
    if (entry === "*") targets.push(EVERY_MATERIAL);
    else if (typeof entry === "string") targets.push(entry);
    // A global or sticky pattern keeps a cursor between tests; the loader tests each material once.
    else if (entry instanceof RegExp) targets.push(new RegExp(entry.source, entry.flags.replace(/[gy]/g, "")));
  }
  return targets;
}

/**
 * The load-time render-state overrides of a model node. Later matching entries take precedence per field,
 * then earlier matches fill in omitted fields, then the model's own `material` spec supplies any remaining options.
 */
export function modelRenderStateOverrides(
  material: AuraMaterialSpec | undefined,
  overrides: readonly AuraModelMaterialOverride[] | undefined,
  owner: string
): GLTFMaterialRenderStateOverride[] {
  const states: GLTFMaterialRenderStateOverride[] = [];
  const add = (options: ModelRenderOptionSource, targets: readonly (string | RegExp)[], path: string): void => {
    const entry = modelRenderStateFor(options, path);
    const hasRenderState = Object.keys(entry.renderState).length > 0;
    if (!hasRenderState && entry.modelOpacity === undefined) return;
    for (const materialName of targets) {
      states.push({ ...entry, materialName, reason: hasRenderState ? OPTION_REASON : OPACITY_REASON, inheritMatchingOverrides: true });
    }
  };
  const list = overrides ?? [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const override = list[index]!;
    add(override, loaderTargets(override.target), `${owner}.materialOverrides[${index}]`);
  }
  if (material) add(material as ModelRenderOptionSource, [EVERY_MATERIAL], `${owner}.material`);
  return states;
}
