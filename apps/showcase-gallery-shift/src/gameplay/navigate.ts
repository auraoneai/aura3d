/**
 * Gallery Shift autopilot navigation (evidence-harness support).
 *
 * Grid A* over the same solids that own authored collision (wall/case rects,
 * pedestal circles), so routed paths are exactly the paths the thief can
 * physically walk. Deterministic: uniform costs, stable tie-breaking by cell
 * index, no randomness, no wall-clock input.
 */
import type { FloorLayout, Vec2 } from "./floor";
import { THIEF_RADIUS, layoutCircles, layoutRects } from "./floor";

const CELL = 0.3;
/** Inflation beyond the thief radius so paths keep a truthful clearance. */
const CLEARANCE = THIEF_RADIUS + 0.08;

export interface NavGrid {
  readonly cols: number;
  readonly rows: number;
  readonly minX: number;
  readonly minZ: number;
  readonly cell: number;
  /** 1 where a thief centre would sit inside an inflated solid. */
  readonly blocked: Uint8Array;
}

export interface GalleryNavigator {
  /** Route from `from` to the nearest walkable cell of `to`; waypoints in world XZ. */
  route(from: Vec2, to: Vec2): Vec2[];
  /** The occupancy grid the routes are planned on (shared with the heist planner). */
  readonly grid: NavGrid;
  /** True when the straight segment a-b stays clear of every inflated solid. */
  walkableLine(a: Vec2, b: Vec2): boolean;
}

export function createGalleryNavigator(layout: FloorLayout): GalleryNavigator {
  const rects = layoutRects(layout);
  const circles = layoutCircles(layout);
  const minX = layout.bounds.minX - CELL;
  const minZ = layout.bounds.minZ - CELL;
  const cols = Math.max(1, Math.ceil((layout.bounds.maxX - layout.bounds.minX + 2 * CELL) / CELL));
  const rows = Math.max(1, Math.ceil((layout.bounds.maxZ - layout.bounds.minZ + 2 * CELL) / CELL));
  const blocked = new Uint8Array(cols * rows);

  const cellCenter = (cx: number, cz: number): Vec2 => ({ x: minX + (cx + 0.5) * CELL, z: minZ + (cz + 0.5) * CELL });

  const blockedAt = (x: number, z: number): boolean => {
    for (const rect of rects) {
      if (x > rect.minX - CLEARANCE && x < rect.maxX + CLEARANCE && z > rect.minZ - CLEARANCE && z < rect.maxZ + CLEARANCE) return true;
    }
    for (const circle of circles) {
      const r = circle.radius + CLEARANCE;
      const dx = x - circle.x;
      const dz = z - circle.z;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  };

  for (let cz = 0; cz < rows; cz += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      const center = cellCenter(cx, cz);
      blocked[cz * cols + cx] = blockedAt(center.x, center.z) ? 1 : 0;
    }
  }

  const toCell = (x: number, z: number): [number, number] => [
    Math.max(0, Math.min(cols - 1, Math.floor((x - minX) / CELL))),
    Math.max(0, Math.min(rows - 1, Math.floor((z - minZ) / CELL)))
  ];

  /** Spiral outward from `target` until a walkable cell is found (target may sit inside a solid). */
  const nearestFree = (target: Vec2): [number, number] => {
    const [tx, tz] = toCell(target.x, target.z);
    if (!blocked[tz * cols + tx]) return [tx, tz];
    for (let radius = 1; radius < Math.max(cols, rows); radius += 1) {
      let best: [number, number] | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let dz = -radius; dz <= radius; dz += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
          const cx = tx + dx;
          const cz = tz + dz;
          if (cx < 0 || cz < 0 || cx >= cols || cz >= rows || blocked[cz * cols + cx]) continue;
          const center = cellCenter(cx, cz);
          const dist = Math.hypot(center.x - target.x, center.z - target.z);
          if (dist < bestDist) {
            bestDist = dist;
            best = [cx, cz];
          }
        }
      }
      if (best) return best;
    }
    return [tx, tz];
  };

  /** Line-of-sight in the inflated-solids plane, sampled at half-cell steps. */
  const walkableLine = (a: Vec2, b: Vec2): boolean => {
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(dist / (CELL * 0.5)));
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      if (blockedAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
    }
    return true;
  };

  const route = (from: Vec2, to: Vec2): Vec2[] => {
    const [sx, sz] = nearestFree(from);
    const [txx, tzz] = nearestFree(to);
    const start = sz * cols + sx;
    const goal = tzz * cols + txx;
    if (start === goal) return [cellCenter(txx, tzz)];

    // A* with stable tie-breaking; octile heuristic, no corner cutting.
    const g = new Float64Array(cols * rows).fill(Number.POSITIVE_INFINITY);
    const parent = new Int32Array(cols * rows).fill(-1);
    const closed = new Uint8Array(cols * rows);
    g[start] = 0;
    const heuristic = (idx: number): number => {
      const dx = Math.abs((idx % cols) - txx);
      const dz = Math.abs(Math.floor(idx / cols) - tzz);
      return Math.max(dx, dz) + 0.41421356 * Math.min(dx, dz);
    };
    const open: { idx: number; f: number }[] = [{ idx: start, f: heuristic(start) }];
    const neighbors: [number, number, number][] = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]
    ];
    let found = false;
    let guard = cols * rows * 8;
    while (open.length > 0 && guard > 0) {
      guard -= 1;
      let bestPos = 0;
      for (let i = 1; i < open.length; i += 1) {
        if (open[i].f < open[bestPos].f || (open[i].f === open[bestPos].f && open[i].idx < open[bestPos].idx)) bestPos = i;
      }
      const current = open.splice(bestPos, 1)[0];
      if (closed[current.idx]) continue;
      closed[current.idx] = 1;
      if (current.idx === goal) {
        found = true;
        break;
      }
      const cx = current.idx % cols;
      const cz = Math.floor(current.idx / cols);
      for (const [dx, dz, cost] of neighbors) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
        const nIdx = nz * cols + nx;
        if (blocked[nIdx] || closed[nIdx]) continue;
        // No corner cutting: diagonal moves require both orthogonal cells free.
        if (dx !== 0 && dz !== 0 && (blocked[cz * cols + nx] || blocked[nz * cols + cx])) continue;
        const ng = g[current.idx] + cost;
        if (ng < g[nIdx]) {
          g[nIdx] = ng;
          parent[nIdx] = current.idx;
          open.push({ idx: nIdx, f: ng + heuristic(nIdx) });
        }
      }
    }
    if (!found) {
      // Fall back to the straight line — collision pushout still applies, but
      // this should never happen on a connected floor.
      return [to];
    }
    const cells: Vec2[] = [];
    for (let idx = goal; idx !== -1; idx = parent[idx]) {
      cells.push(cellCenter(idx % cols, Math.floor(idx / cols)));
    }
    cells.reverse();
    // Line-of-sight smoothing keeps paths short and natural.
    const smoothed: Vec2[] = [];
    let anchor: Vec2 = { x: from.x, z: from.z };
    let i = 0;
    while (i < cells.length) {
      let far = i;
      for (let j = cells.length - 1; j > i; j -= 1) {
        if (walkableLine(anchor, cells[j])) {
          far = j;
          break;
        }
      }
      smoothed.push(cells[far]);
      anchor = cells[far];
      i = far + 1;
    }
    return smoothed;
  };

  return { route, walkableLine, grid: { cols, rows, minX, minZ, cell: CELL, blocked } };
}
