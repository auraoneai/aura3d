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
import { modelOpacityIsTranslucent } from "../../production-runtime/ModelMaterialOverrides.js";
import type { AuraModelMaterialOverride } from "../../contracts/materials.js";
import type { AuraMaterialSpec } from "../nodes/types.js";
import { lowerMaterialRenderOptions, materialCullMode, type MaterialRenderOptionSource } from "./materialRenderState.js";

/** The override fields this module reads; `AuraModelMaterialOverride` and `AuraMaterialSpec` both carry them. */
export const MODEL_RENDER_STATE_KEYS = ["depthTest", "depthFunc", "depthWrite", "polygonOffset", "colorWrite", "stencil", "blendEquation", "side"] as const;

/** A preset builder records the options it filled in itself here; only authored options reach an imported model. */
const PRESET_DEFAULTS = Symbol.for("aura3d.presetDefaults");
const OPACITY_REASON = "model opacity < 1";
const OPTION_REASON = "model material render-state option";

const EVERY_MATERIAL = /^/;
const TRANSLUCENT = { blend: true, depthWrite: false } as const;

/** A source of render-state options: an entry of `materialOverrides`, or the model's own `material` spec. */
type ModelRenderOptionSource = MaterialRenderOptionSource & { readonly opacity?: number };

/**
 * The load-time render state `source` asks for, or `undefined` when it sets none. `opacity` below 1 switches the
 * material to alpha blending, as it did before; the other options are applied on top of that.
 */
export function modelRenderStateFor(authored: ModelRenderOptionSource, owner: string): Partial<RenderState> | undefined {
  // `material.glass()` and the other presets fill in options of their own (`doubleSided`, `depthWrite`...). Those
  // describe the preset's surface, not the imported one, so they are left out, as the scalar overrides leave them out.
  const defaulted = (authored as { [PRESET_DEFAULTS]?: ReadonlySet<string> })[PRESET_DEFAULTS];
  const source: ModelRenderOptionSource = defaulted
    ? Object.fromEntries(Object.entries(authored).filter(([key]) => key === "opacity" || !defaulted.has(key)))
    : authored;
  const patch = lowerMaterialRenderOptions(source, owner, "triangles", true);
  const state: Record<string, unknown> = { ...(modelOpacityIsTranslucent(source.opacity) ? TRANSLUCENT : {}), ...patch };
  if (patch.blendMode !== undefined) {
    // A custom blend equation makes the material blended; depth write then follows the blended default.
    state.blend = true;
    state.depthWrite = source.depthWrite ?? false;
    if (source.depthWrite === true) state.blendedDepthWrite = "allow";
  } else if (source.depthWrite !== undefined) {
    if (typeof source.depthWrite !== "boolean") throw new RangeError(`${owner}: depthWrite must be a boolean`);
    state.depthWrite = source.depthWrite;
    // Asking a see-through material to write depth is a deliberate choice (a sorted decal, a hair card).
    if (source.depthWrite && state.blend === true) state.blendedDepthWrite = "allow";
  }
  if (source.side !== undefined && source.side !== "front" && source.side !== "back" && source.side !== "double") {
    throw new RangeError(`${owner}: side must be front, back, or double`);
  }
  if (source.doubleSided === true || source.side === "double") state.cullMode = "none";
  else if (source.side !== undefined) state.cullMode = materialCullMode(source, "back");
  return Object.keys(state).length > 0 ? (state as Partial<RenderState>) : undefined;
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
 * The load-time render-state overrides of a model node. The loader applies the first entry that matches a material,
 * so the entries are ordered from the most specific intent to the least: later `materialOverrides` entries first
 * (they win for the scalar fields too), then earlier ones, then the model's own `material` spec for every material.
 * Each entry carries the whole-model state underneath its own, so a per-material override adds to it.
 */
export function modelRenderStateOverrides(
  material: AuraMaterialSpec | undefined,
  overrides: readonly AuraModelMaterialOverride[] | undefined,
  owner: string
): GLTFMaterialRenderStateOverride[] {
  const whole = material ? modelRenderStateFor(material as ModelRenderOptionSource, `${owner}.material`) : undefined;
  const reasonFor = (state: Partial<RenderState>): string =>
    Object.keys(state).length === 2 && state.blend === true && state.depthWrite === false && state.blendMode === undefined ? OPACITY_REASON : OPTION_REASON;
  const states: GLTFMaterialRenderStateOverride[] = [];
  const list = overrides ?? [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const override = list[index]!;
    const own = modelRenderStateFor(override as ModelRenderOptionSource, `${owner}.materialOverrides[${index}]`);
    if (!own) continue;
    const renderState = whole ? { ...whole, ...own } : own;
    for (const materialName of loaderTargets(override.target)) {
      states.push({ materialName, renderState, reason: reasonFor(renderState) });
    }
  }
  if (whole) states.push({ materialName: EVERY_MATERIAL, renderState: whole, reason: reasonFor(whole) });
  return states;
}
