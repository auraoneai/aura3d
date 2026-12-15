import { defineAuraCustomGeometry } from "../RootGeometry.js";
import type { ProceduralGeometry, ProceduralVec2, ProceduralVec3 } from "./types.js";

// Space-filling curves, a uniform random point in a triangle, and a box drawn as a grid of lines
// (three.js r187 parity: examples/jsm/utils/GeometryUtils.js and examples/jsm/geometries/BoxLineGeometry.js).

/**
 * The point at `index` along a Hilbert curve of `order` in `dimensions` dimensions, as integer cell
 * coordinates in [0, 2^order). Uses the transpose form of the Hilbert index (Skilling, 2004).
 */
function hilbertCell(index: number, order: number, dimensions: number): number[] {
  const x = new Array<number>(dimensions).fill(0);
  const bits = order * dimensions;
  for (let b = 0; b < bits; b += 1) {
    const bit = Math.floor(index / 2 ** (bits - 1 - b)) % 2;
    x[b % dimensions] = x[b % dimensions]! * 2 + bit;
  }
  const top = 2 ** order;
  const t = x[dimensions - 1]! >> 1;
  for (let i = dimensions - 1; i > 0; i -= 1) x[i] = x[i]! ^ x[i - 1]!;
  x[0] = x[0]! ^ t;
  for (let q = 2; q !== top; q *= 2) {
    const p = q - 1;
    for (let i = dimensions - 1; i >= 0; i -= 1) {
      if (x[i]! & q) x[0] = x[0]! ^ p;
      else {
        const swap = (x[0]! ^ x[i]!) & p;
        x[0] = x[0]! ^ swap;
        x[i] = x[i]! ^ swap;
      }
    }
  }
  return x;
}

function hilbertOrder(order: number, max: number): number {
  if (!Number.isInteger(order) || order < 1 || order > max) throw new RangeError(`procedural: Hilbert curve order must be an integer from 1 to ${max}`);
  return order;
}

/**
 * Embed ordered XY coordinates such as Hilbert or Gosper samples in world space.
 * XY maps to [x, y, offset]. XZ maps positive y to positive z at height offset.
 * The input order and handedness in the selected coordinate pair are preserved.
 *
 * @example
 * import { hilbertCurve2D, orientPath2D } from "@aura3d/engine/procedural";
 * const groundPath = orientPath2D(hilbertCurve2D({ order: 2 }), "xz", 0.1);
 */
export function orientPath2D(points: readonly ProceduralVec2[], plane: "xy" | "xz", offset = 0): ProceduralVec3[] {
  if (plane !== "xy" && plane !== "xz") throw new RangeError("procedural: expected an xy or xz plane");
  if (!Number.isFinite(offset)) throw new RangeError("procedural: path offset must be finite");
  return points.map(([x, y]): ProceduralVec3 => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError("procedural: path coordinates must be finite");
    return plane === "xz" ? [x, offset, y] : [x, y, offset];
  });
}

/**
 * A 2D Hilbert curve: a path through every cell of a 2^order by 2^order grid that only ever steps to a
 * neighbouring cell (three's `GeometryUtils.hilbert2D`). Returns 4^order points in the XY plane, cell
 * centres of a square of side `size` centred on `center`.
 *
 * @example
 * import { lines, scene } from "@aura3d/engine";
 * import { hilbertCurve2D } from "@aura3d/engine/procedural";
 *
 * const points = hilbertCurve2D({ order: 4, size: 8 }); // 256 points
 * scene().add(lines.line({ points: points.map(([x, y]) => [x, y, 0] as const), material: { color: "#35c2ff" } }));
 */
export function hilbertCurve2D(options: { readonly order?: number; readonly size?: number; readonly center?: ProceduralVec2 } = {}): ProceduralVec2[] {
  const order = hilbertOrder(options.order ?? 3, 10);
  const size = options.size ?? 10, center = options.center ?? [0, 0];
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("procedural: Hilbert curve size must be a positive finite number");
  const cells = 2 ** order, cell = size / cells;
  return Array.from({ length: cells * cells }, (_, index) => {
    const [x, y] = hilbertCell(index, order, 2) as [number, number];
    return [center[0] + (x + 0.5) * cell - size / 2, center[1] + (y + 0.5) * cell - size / 2] as const;
  });
}

/**
 * A 3D Hilbert curve through every cell of a 2^order cube grid, stepping only between face neighbours
 * (three's `GeometryUtils.hilbert3D`). Returns 8^order cell-centre points of a cube of side `size`.
 * The 3D Hilbert curve has several variants: above order 1 this one visits the cells in a different
 * order from three's.
 *
 * @example
 * import { lines, scene } from "@aura3d/engine";
 * import { hilbertCurve3D } from "@aura3d/engine/procedural";
 *
 * scene().add(lines.line({ points: hilbertCurve3D({ order: 2, size: 4 }), material: { color: "#ff7ad9" } })); // 64 points
 */
export function hilbertCurve3D(options: { readonly order?: number; readonly size?: number; readonly center?: ProceduralVec3 } = {}): ProceduralVec3[] {
  const order = hilbertOrder(options.order ?? 2, 6);
  const size = options.size ?? 10, center = options.center ?? [0, 0, 0];
  if (!Number.isFinite(size) || size <= 0) throw new RangeError("procedural: Hilbert curve size must be a positive finite number");
  const cells = 2 ** order, cell = size / cells;
  return Array.from({ length: cells ** 3 }, (_, index) => {
    const [x, y, z] = hilbertCell(index, order, 3) as [number, number, number];
    return [center[0] + (x + 0.5) * cell - size / 2, center[1] + (y + 0.5) * cell - size / 2, center[2] + (z + 0.5) * cell - size / 2] as const;
  });
}

/**
 * The Gosper curve (flowsnake): the L-system with axiom `A` and rules `A -> A-B--B+A++AA+B-`,
 * `B -> +A-BB--B-A++A+B`, drawn with 60 degree turns (three's `GeometryUtils.gosper`). Returns
 * 7^order + 1 points in the XY plane, starting at the origin, each `step` apart.
 *
 * @example
 * import { lines, scene } from "@aura3d/engine";
 * import { gosperCurve } from "@aura3d/engine/procedural";
 *
 * scene().add(lines.line({ points: gosperCurve({ order: 3, step: 0.2 }).map(([x, y]) => [x, y, 0] as const) })); // 344 points
 */
export function gosperCurve(options: { readonly order?: number; readonly step?: number } = {}): ProceduralVec2[] {
  const order = options.order ?? 2, step = options.step ?? 1;
  if (!Number.isInteger(order) || order < 0 || order > 7) throw new RangeError("procedural: Gosper curve order must be an integer from 0 to 7");
  if (!Number.isFinite(step) || step <= 0) throw new RangeError("procedural: Gosper curve step must be a positive finite number");
  let program = "A";
  for (let i = 0; i < order; i += 1) {
    let next = "";
    for (const symbol of program) next += symbol === "A" ? "A-B--B+A++AA+B-" : symbol === "B" ? "+A-BB--B-A++A+B" : symbol;
    program = next;
  }
  // Positions are kept in a lattice basis (multiples of the unit vectors at 0 and 60 degrees), so points
  // that coincide are bit-identical and the curve has no accumulated rounding.
  const directions: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  let a = 0, b = 0, heading = 0;
  const h = Math.sqrt(3) / 2;
  const points: ProceduralVec2[] = [[0, 0]];
  for (const symbol of program) {
    if (symbol === "+") heading = (heading + 1) % 6;
    else if (symbol === "-") heading = (heading + 5) % 6;
    else {
      a += directions[heading]![0]; b += directions[heading]![1];
      points.push([(a + b / 2) * step, b * h * step]);
    }
  }
  return points;
}

/**
 * A uniformly distributed random point inside a triangle. `random` returns numbers in [0, 1); pass
 * `seededRandom(seed)` for repeatable results.
 *
 * @example
 * import { randomPointInTriangle, seededRandom } from "@aura3d/engine/procedural";
 *
 * const random = seededRandom(7);
 * const point = randomPointInTriangle([0, 0, 0], [1, 0, 0], [0, 1, 0], random);
 */
export function randomPointInTriangle(a: ProceduralVec3, b: ProceduralVec3, c: ProceduralVec3, random: () => number = Math.random): ProceduralVec3 {
  // The square-root warp maps the unit square to barycentric coordinates with uniform area density.
  const r = Math.sqrt(random()), s = random();
  const u = 1 - r, v = r * (1 - s), w = r * s;
  return [a[0] * u + b[0] * v + c[0] * w, a[1] * u + b[1] * v + c[1] * w, a[2] * u + b[2] * v + c[2] * w];
}

/**
 * Options of `boxLineGeometry`.
 *
 * @example
 * import type { BoxLineOptions } from "@aura3d/engine/procedural";
 *
 * const room: BoxLineOptions = { width: 6, height: 3, depth: 6, widthSegments: 12, heightSegments: 6, depthSegments: 12 };
 */
export interface BoxLineOptions {
  readonly width?: number;
  readonly height?: number;
  readonly depth?: number;
  readonly widthSegments?: number;
  readonly heightSegments?: number;
  readonly depthSegments?: number;
}

/**
 * A box drawn as a grid of lines on its six faces (three's `BoxLineGeometry`): one rectangular loop
 * around the box at every division along each axis. Line-topology geometry centred on the origin, for
 * `geometry.custom`. With 1 segment per axis it is the 12 box edges. Typical use: the walls of an XR room.
 *
 * @example
 * import { geometry, scene } from "@aura3d/engine";
 * import { boxLineGeometry } from "@aura3d/engine/procedural";
 *
 * const room = boxLineGeometry({ width: 6, height: 3, depth: 6, widthSegments: 12, heightSegments: 6, depthSegments: 12 });
 * scene().add(geometry.custom(room, { name: "room", position: [0, 1.5, 0], material: { color: "#808080", unlit: true } }));
 */
export function boxLineGeometry(options: BoxLineOptions = {}): ProceduralGeometry {
  const size = [options.width ?? 1, options.height ?? 1, options.depth ?? 1] as const;
  const segments = [options.widthSegments ?? 1, options.heightSegments ?? 1, options.depthSegments ?? 1] as const;
  for (const value of size) if (!Number.isFinite(value) || value <= 0) throw new RangeError("procedural: boxLineGeometry dimensions must be positive finite numbers");
  for (const value of segments) if (!Number.isInteger(value) || value < 1 || value > 4096) throw new RangeError("procedural: boxLineGeometry segments must be integers from 1 to 4096");
  const half = size.map((value) => value / 2);
  const positions: number[] = [];
  for (let axis = 0; axis < 3; axis += 1) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    for (let i = 0; i <= segments[axis]!; i += 1) {
      const at = -half[axis]! + (size[axis]! * i) / segments[axis]!;
      const corner = (su: number, sv: number): number[] => {
        const p = [0, 0, 0];
        p[axis] = at; p[u] = su * half[u]!; p[v] = sv * half[v]!;
        return p;
      };
      const loop = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
      for (let k = 0; k < 4; k += 1) positions.push(...loop[k]!, ...loop[(k + 1) % 4]!);
    }
  }
  return defineAuraCustomGeometry({
    positions: Float32Array.from(positions),
    indices: [],
    topology: "lines",
    bounds: { min: [-half[0]!, -half[1]!, -half[2]!], max: [half[0]!, half[1]!, half[2]!] }
  });
}
