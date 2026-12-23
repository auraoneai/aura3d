import type { Material, RenderState } from "../Material";

/** The render state a material has at a given model opacity: blended below 1, its own state at 1. */
export type MaterialOpacityState = (opacity: number) => Partial<RenderState>;

/** What a blend switch replaces: the render state, and the options a physical material derives its program from. */
interface SwitchableMaterial { renderState: RenderState; prd04Options?: { readonly renderState?: Partial<RenderState> } }
interface OpacityRecord { readonly state: MaterialOpacityState; previous?: SwitchableMaterial }

const opacityRecords = new WeakMap<Material, OpacityRecord>();

/** Registers how `material` blends at each model opacity. The glTF loader calls this for the materials it creates. */
export function setMaterialOpacityState(material: Material, state: MaterialOpacityState): void {
  opacityRecords.set(material, { state });
}

function switchTo(material: Material, next: SwitchableMaterial): SwitchableMaterial {
  const target = material as unknown as SwitchableMaterial;
  const previous = { renderState: target.renderState, prd04Options: target.prd04Options };
  target.renderState = next.renderState;
  if (next.prd04Options) target.prd04Options = next.prd04Options;
  // Program features are cached by the feature revision.
  material.needsUpdate = true;
  return previous;
}

/**
 * Switches a loaded material between its opaque and its blended state when its model opacity crosses 1. A material
 * without a registered state is left alone. Returns true when the state changed.
 */
export function applyMaterialOpacityState(material: Material, opacity: number): boolean {
  const record = material.disposed ? undefined : opacityRecords.get(material);
  const state = record?.state(opacity);
  const current = material.renderState;
  if (!record || !state || (state.blend === current.blend && (state.depthWrite ?? current.depthWrite) === current.depthWrite)) return false;
  const renderState: RenderState = { ...current, blendMode: undefined, blendedDepthWrite: undefined, ...state };
  const options = (material as unknown as SwitchableMaterial).prd04Options;
  record.previous = switchTo(material, { renderState, ...(options ? { prd04Options: { ...options, renderState } } : {}) });
  return true;
}

/** Runs `draw` with the state `material` had before its last blend switch. False when it has not switched. */
export function withPreviousOpacityState(material: Material, draw: () => void): boolean {
  const previous = opacityRecords.get(material)?.previous;
  if (!previous) return false;
  const current = switchTo(material, previous);
  try { draw(); } finally { switchTo(material, current); }
  return true;
}
