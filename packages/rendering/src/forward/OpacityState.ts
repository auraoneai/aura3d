import type { Material, RenderState } from "../Material";

/** The render state a material has at a given model opacity: blended below 1, its own state at 1. */
export type MaterialOpacityState = (opacity: number) => Partial<RenderState>;

const opacityStates = new WeakMap<Material, MaterialOpacityState>();

/** Registers how `material` blends at each model opacity. The glTF loader calls this for the materials it creates. */
export function setMaterialOpacityState(material: Material, state: MaterialOpacityState): void {
  opacityStates.set(material, state);
}

/**
 * Switches a loaded material between its opaque and its blended state when its model opacity crosses 1. A material
 * without a registered state is left alone. Returns true when the state changed.
 */
export function applyMaterialOpacityState(material: Material, opacity: number): boolean {
  const state = material.disposed ? undefined : opacityStates.get(material)?.(opacity);
  const current = material.renderState;
  if (!state || (state.blend === current.blend && (state.depthWrite ?? current.depthWrite) === current.depthWrite)) return false;
  // Pipelines, sorting and program features are keyed by this object and by the feature revision.
  (material as { renderState: RenderState }).renderState = { ...current, blendMode: undefined, blendedDepthWrite: undefined, ...state };
  material.needsUpdate = true;
  return true;
}
