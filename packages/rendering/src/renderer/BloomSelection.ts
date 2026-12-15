import type { RenderItem } from "../contracts/renderItem";
import { resolveBloomWeight } from "../postprocess/NativeBloomPyramid";

interface Selection {
  readonly draw: number;
  readonly node: string;
  readonly material: string;
  readonly requested: number;
  readonly effective: number;
  readonly fallback?: string;
}

const selections = new WeakMap<object, readonly Selection[]>();

/** Capture logical surfaces before batching loses their distinct material identities. */
export function recordBloomSelection(canvas: object, items?: readonly RenderItem[], fallback?: string): void {
  if (!items) { selections.delete(canvas); return; }
  selections.set(canvas, items.map((item, draw) => {
    const material = item.material;
    const requested = resolveBloomWeight(item.bloomWeight);
    return {
      draw, node: item.diagnosticNodeId ?? item.label ?? String(draw),
      material: material ? ("baseMaterial" in material ? material.baseMaterial : material).name : "default",
      requested, effective: fallback ? 1 : requested,
      ...(fallback && requested !== 1 ? { fallback } : {})
    };
  }));
}

export function postBloomSelection(canvas?: object): readonly Selection[] {
  return canvas ? selections.get(canvas) ?? [] : [];
}
