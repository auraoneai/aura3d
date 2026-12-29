/**
 * Steel posts over the corners where two wall faces meet towards the corridor. The wall blocks themselves stay plain
 * boxes: a bevel on them would open a groove at every flush joint. Presentation only: the posts stand 6 cm proud, no
 * more than the rivets beside them, and the sim never reads them.
 */
import { CELL, isSolid } from "../maps";

export const CORNER_GUARD = { side: 0.17, proud: 0.06 } as const;
export interface CornerGuard { readonly position: [number, number, number]; readonly scale: [number, number, number] }

/** One guard per outward wall corner of the grid. A push wall slides away, so its corners get none. */
export function cornerGuards(rows: readonly string[], wallHeight: number): CornerGuard[] {
  const at = (x: number, z: number): string => rows[z]?.[x] ?? " ";
  const open = (x: number, z: number): boolean => !isSolid(at(x, z)) && at(x, z) !== "D";
  const inset = CORNER_GUARD.side / 2 - CORNER_GUARD.proud, out: CornerGuard[] = [];
  rows.forEach((row, z) => {
    for (let x = 0; x < row.length; x++) {
      if (at(x, z) !== "#" && at(x, z) !== "%") continue;
      for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
        if (!open(x + dx, z) || !open(x, z + dz) || !open(x + dx, z + dz)) continue;
        out.push({
          position: [(x + 0.5) * CELL + dx * (CELL / 2 - inset), wallHeight / 2, (z + 0.5) * CELL + dz * (CELL / 2 - inset)],
          scale: [CORNER_GUARD.side, wallHeight, CORNER_GUARD.side]
        });
      }
    }
  });
  return out;
}
