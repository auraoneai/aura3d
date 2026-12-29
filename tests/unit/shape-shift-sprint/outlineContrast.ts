import { RIM_INNER, RIM_OUTER, WALL_DIMS, outlinePoint } from "../../../apps/showcase-shape-shift-sprint/src/meshes";
import type { ShapeShiftSim } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import type { GameFilm } from "./roadGameFilm";

/** How well an outline stands out from the wall round it, in a finished frame. */
export interface Contrast { /** WCAG ratio of the two brightnesses, 1 to 21. */ readonly ratio: number; /** CIELAB distance, which also sees a difference of hue. */ readonly apart: number }
const linear = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const lab = ([r, g, b]: readonly [number, number, number]): [number, number, number] => {
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116), x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const middle = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1]!;

/** Reads each outline of the wall in front of the runner; null for one that is not whole in the picture. */
export function outlines(bytes: Uint8Array, film: GameFilm, sim: ShapeShiftSim): { readonly z: number; readonly shapes: (Contrast | null)[] } | null {
  const row = sim.rows.filter((r) => !r.resolved && r.z < 0).sort((a, b) => b.z - a.z)[0];
  if (!row) return null;
  const { position: e, target: t, up, fov } = (film as unknown as { pose: { position: number[]; target: number[]; up: number[]; fov: number } }).pose, W = film.width, H = film.height;
  const unit = (v: number[]): number[] => { const l = Math.hypot(...v); return v.map((c) => c / l); }, cross = (a: number[], b: number[]): number[] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  const f = unit(t.map((c, i) => c - e[i]!)), r = unit(cross(f, up)), u = cross(r, f), focal = H / 2 / Math.tan((fov * Math.PI) / 360);
  const at = (x: number, y: number, z: number): [number, number, number] | null => {
    const d = [x - e[0]!, y - e[1]!, z - e[2]!], dot = (a: number[]): number => d[0]! * a[0]! + d[1]! * a[1]! + d[2]! * a[2]!, k = focal / dot(f), px = Math.floor(W / 2 + dot(r) * k), py = Math.floor(H / 2 - dot(u) * k);
    if (px < 0 || py < 0 || px >= W || py >= H) return null;
    const o = (py * W + px) * 3;
    return [linear[bytes[o]!]!, linear[bytes[o + 1]!]!, linear[bytes[o + 2]!]!];
  };
  const shapes: (Contrast | null)[] = [null, null, null];
  for (const hole of row.holes) {
    const ring = (radius: number): [number, number, number] | null => {
      const seen = Array.from({ length: 32 }, (_, i) => { const [x, y] = outlinePoint(hole.shapeIndex, i / 32, radius); return at(hole.laneX + x, WALL_DIMS.openingCenterY + y, row.z + WALL_DIMS.thickness / 2 + 0.06); });
      return seen.some((c) => !c) ? null : [0, 1, 2].map((c) => middle(seen.map((s) => s![c]!))) as [number, number, number];
    };
    const rim = ring((RIM_INNER + RIM_OUTER) / 2), wall = ring(RIM_OUTER + 0.14);
    if (!rim || !wall) continue;
    const light = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]! + 0.05, a = light(rim), b = light(wall), p = lab(rim), q = lab(wall);
    shapes[hole.shapeIndex] = { ratio: Math.max(a, b) / Math.min(a, b), apart: Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) };
  }
  return { z: row.z, shapes };
}
