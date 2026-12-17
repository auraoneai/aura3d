/** Gauss pairs in a mirror-centred asinh domain. Bound the work even
 * for near-coplanar samples. Two nodes resolve one transformed cell. */
export const RECT_CELL_SPAN = 0.85;
export const RECT_MAX_CELLS = 20;

/**
 * Cap a rect-integration grid so its four Gauss samples per cell never exceed `sampleBudget`; both axes shrink in
 * proportion, so the cell aspect the adaptive heuristic picked is preserved. Mirrors the budget clamp emitted into
 * the GLSL and WGSL light loops. `undefined` (or any non-positive value) means the full adaptive budget.
 */
export function rectBudgetCapCells(cellsX: number, cellsY: number, sampleBudget?: number): [number, number] {
  if (sampleBudget === undefined || sampleBudget <= 0) return [cellsX, cellsY];
  const maxCells = Math.max(1, Math.floor(sampleBudget / 4));
  const total = cellsX * cellsY;
  if (total <= maxCells) return [cellsX, cellsY];
  const shrink = Math.sqrt(maxCells / total);
  let x = Math.max(1, Math.floor(cellsX * shrink));
  let y = Math.max(1, Math.floor(cellsY * shrink));
  // Integer clamping can leave extreme aspect ratios over budget: walk the dominant axis down until the grid fits.
  while (x * y > maxCells) {
    if (x >= y && x > 1) x -= 1;
    else if (y > 1) y -= 1;
    else break;
  }
  return [x, y];
}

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
