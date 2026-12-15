/** Gauss pairs in a mirror-centred asinh domain. Bound the work even
 * for near-coplanar samples. Two nodes resolve one transformed cell. */
export const RECT_CELL_SPAN = 0.85;
export const RECT_MAX_CELLS = 20;

/** CPU reference for one axis of the adaptive area integral. */
export function rectQuadratureAxis(half: number, hit: number, scale: number): [number, number][] {
  const focus = Math.max(-half, Math.min(half, hit));
  const start = -Math.asinh((half + focus) / scale);
  const extent = Math.asinh((half - focus) / scale) - start;
  const cells = Math.min(RECT_MAX_CELLS, Math.max(1, Math.ceil(extent / RECT_CELL_SPAN)));
  const step = extent / cells;
  const nodes: [number, number][] = [];
  for (let i = 0; i < cells; i++) {
    for (const sign of [-1, 1]) {
      const q = start + (i + 0.5 + sign / Math.sqrt(12)) * step;
      nodes.push([focus + scale * Math.sinh(q), scale * Math.cosh(q) * step * 0.5]);
    }
  }
  return nodes;
}
