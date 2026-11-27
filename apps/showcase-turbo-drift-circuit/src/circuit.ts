// Turbo Drift Circuit: the original procedural club circuit. One closed
// centreline of straights and constant-radius arcs, solved so it closes
// exactly and runs TARGET_LAP_LENGTH metres. From that centreline one station
// grid is built (stations every ~0.5 m, fixed lateral columns): banked
// asphalt, kerb shoulders on the bends and a dusty verge. The SAME grid
// vertices are drawn (src/circuit-scene.ts) and handed to
// createMeshSurfaceQuery (src/track-surface.ts), so every car rides the
// visible road. Pure: no DOM, no app.
import { turboVisualAsphaltWidth } from "./passing-lane";

/** Road width the racing kit and passing lane use (m); the earlier route's 2.2 x 3.5. */
export const ROAD_WIDTH = 7.7;
/** Kit half-width: asphalt plus kerb shoulder. */
export const ROAD_HALF = ROAD_WIDTH / 2;
/** Grey tarmac half-width (passing-lane TURBO_VISUAL_ASPHALT_FRACTION of the road). */
export const ASPHALT_HALF = turboVisualAsphaltWidth(ROAD_WIDTH) / 2;
/** Lap length the seeded 3-lap race was tuned on (the earlier route measured 64.06 m). */
export const TARGET_LAP_LENGTH = 64.06;
/** Outer edge of the verge, from the centreline (m). */
export const VERGE_HALF = 6.0;
/** Banking: slope (rise per metre across) per unit of smoothed curvature, and its cap (about 2.9 deg). */
export const BANK_GAIN = 0.42;
export const BANK_MAX_SLOPE = 0.05;
/** Smoothed curvature (1/m) above which a station is a bend: kerbs, gravel and tyre walls. */
export const BEND_KERB_CURVATURE = 0.06;
/** Raised crown of a bend kerb (m). */
export const KERB_CROWN = 0.03;
/** Painted overlays (edge lines, start chequer) sit this far above the asphalt (m). */
export const PAINT_LIFT = 0.006;

type Segment =
  | { readonly kind: "straight"; readonly length: number | "solve" }
  | { readonly kind: "arc"; readonly turnDeg: number; readonly radius: number };

// Counter-clockwise club circuit, start straight first (heading +x): five
// left-handers of unequal turn (75, 70, 80, 65, 70 deg) joined by straights
// of unequal length, so no two corners frame alike. Two straights are solved
// so the loop closes. Even radii keep the autopilot's speed steady through
// the lap, which the motion gate measures (tests/unit/retired17/
// motion-gate-turbo-drift-circuit.test.ts: displacement CV under 0.25).
const LAYOUT: readonly Segment[] = [
  { kind: "straight", length: "solve" },
  { kind: "arc", turnDeg: 75, radius: 5 },
  { kind: "straight", length: 2.5 },
  { kind: "arc", turnDeg: 70, radius: 5 },
  { kind: "straight", length: 4 },
  { kind: "arc", turnDeg: 80, radius: 5 },
  { kind: "straight", length: "solve" },
  { kind: "arc", turnDeg: 65, radius: 5 },
  { kind: "straight", length: 2 },
  { kind: "arc", turnDeg: 70, radius: 5 }
];

interface Resolved {
  readonly kind: "straight" | "arc";
  readonly length: number;
  /** Signed curvature (1/m, + = left). */
  readonly curvature: number;
}

function resolveLayout(): readonly Resolved[] {
  const D = Math.PI / 180;
  let heading = 0;
  let x = 0;
  let y = 0;
  const unknown: number[] = [];
  for (const segment of LAYOUT) {
    if (segment.kind === "arc") {
      const next = heading + segment.turnDeg * D;
      const side = Math.sign(segment.turnDeg);
      x += side * segment.radius * (Math.sin(next) - Math.sin(heading));
      y += -side * segment.radius * (Math.cos(next) - Math.cos(heading));
      heading = next;
    } else if (segment.length === "solve") {
      unknown.push(heading);
    } else {
      x += segment.length * Math.cos(heading);
      y += segment.length * Math.sin(heading);
    }
  }
  const [a, b] = unknown as [number, number];
  const det = Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b);
  const u = (-x * Math.sin(b) + y * Math.cos(b)) / det;
  const v = (x * Math.sin(a) - y * Math.cos(a)) / det;
  if (!(u > 0 && v > 0)) throw new Error("circuit layout does not close with positive straights");
  let solved = 0;
  const raw: Resolved[] = LAYOUT.map((segment) => {
    if (segment.kind === "arc") {
      return { kind: "arc", length: segment.radius * Math.abs(segment.turnDeg) * D, curvature: Math.sign(segment.turnDeg) / segment.radius };
    }
    const length = segment.length === "solve" ? (solved++ === 0 ? u : v) : segment.length;
    return { kind: "straight", length, curvature: 0 };
  });
  // Uniform scale to the target lap: lengths grow, curvatures shrink, closure holds.
  const total = raw.reduce((sum, segment) => sum + segment.length, 0);
  const scale = TARGET_LAP_LENGTH / total;
  return raw.map((segment) => ({ ...segment, length: segment.length * scale, curvature: segment.curvature / scale }));
}

export const CIRCUIT_SEGMENTS = resolveLayout();

/** Apex of every arc: lap progress (0..1) of its midpoint and its turn side (+1 left, -1 right). */
export const BEND_APEXES: readonly { readonly progress: number; readonly side: 1 | -1 }[] = (() => {
  const out: { progress: number; side: 1 | -1 }[] = [];
  let distance = 0;
  for (const segment of CIRCUIT_SEGMENTS) {
    if (segment.kind === "arc") out.push({ progress: (distance + segment.length / 2) / TARGET_LAP_LENGTH, side: segment.curvature > 0 ? 1 : -1 });
    distance += segment.length;
  }
  return out;
})();

export interface CentrelinePoint {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
  /** Signed curvature of the drawn centreline (1/m, + = left). */
  readonly curvature: number;
}

function rawPointAt(distance: number): CentrelinePoint {
  let d = ((distance % TARGET_LAP_LENGTH) + TARGET_LAP_LENGTH) % TARGET_LAP_LENGTH;
  let heading = 0;
  let x = 0;
  let y = 0;
  for (const segment of CIRCUIT_SEGMENTS) {
    const run = Math.min(d, segment.length);
    if (segment.kind === "arc") {
      const next = heading + segment.curvature * run;
      const radius = 1 / segment.curvature;
      x += radius * (Math.sin(next) - Math.sin(heading));
      y += -radius * (Math.cos(next) - Math.cos(heading));
      heading = next;
    } else {
      x += run * Math.cos(heading);
      y += run * Math.sin(heading);
    }
    if (d <= segment.length) return { x, y, heading, curvature: segment.curvature };
    d -= segment.length;
  }
  return { x, y, heading, curvature: 0 };
}

/** Station count of the grid (~0.5 m apart; even, so every second station is a route point). */
export const STATION_COUNT = 128;
export const STATION_SPACING = TARGET_LAP_LENGTH / STATION_COUNT;

// Centre the circuit on the world origin.
const RAW_STATIONS = Array.from({ length: STATION_COUNT }, (_, i) => rawPointAt(i * STATION_SPACING));
const CENTRE = (() => {
  const xs = RAW_STATIONS.map((p) => p.x);
  const ys = RAW_STATIONS.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
})();

/** Centreline point `distance` metres from the start, in world x / z (route x / y). */
export function centrelineAt(distance: number): CentrelinePoint {
  const p = rawPointAt(distance);
  return { ...p, x: p.x - CENTRE.x, y: p.y - CENTRE.y };
}

export const STATIONS: readonly CentrelinePoint[] = RAW_STATIONS.map((p) => ({ ...p, x: p.x - CENTRE.x, y: p.y - CENTRE.y }));

/** Racing-kit route points: every second station, 1 m apart, on the drawn centreline. */
export const ROUTE_POINTS: readonly { readonly x: number; readonly y: number }[] = STATIONS
  .filter((_, i) => i % 2 === 0)
  .map((p) => ({ x: p.x, y: p.y }));

export const CIRCUIT_BOUNDS = (() => {
  const xs = STATIONS.map((p) => p.x);
  const ys = STATIONS.map((p) => p.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...ys), maxZ: Math.max(...ys), centerX: 0, centerZ: 0 };
})();

function wrapIndex(i: number): number {
  return ((i % STATION_COUNT) + STATION_COUNT) % STATION_COUNT;
}

/** Twice box-filtered curvature (+-2 m each pass), so banking and kerbs ease in and out. */
export const SMOOTH_CURVATURE: readonly number[] = (() => {
  const half = Math.round(2 / STATION_SPACING);
  const pass = (values: readonly number[]) => values.map((_, i) => {
    let sum = 0;
    for (let k = -half; k <= half; k += 1) sum += values[wrapIndex(i + k)]!;
    return sum / (half * 2 + 1);
  });
  return pass(pass(STATIONS.map((p) => p.curvature)));
})();

/** Cross slope at each station (rise per metre toward the outside of the bend). */
export const BANK_SLOPE: readonly number[] = SMOOTH_CURVATURE.map((k) => Math.max(-BANK_MAX_SLOPE, Math.min(BANK_MAX_SLOPE, k * BANK_GAIN)));

export function isBendStation(i: number): boolean {
  return Math.abs(SMOOTH_CURVATURE[wrapIndex(i)]!) > BEND_KERB_CURVATURE;
}

/** Lateral columns of the grid (m, + = left of travel). Index ranges below name the drawn bands. */
export const COLUMNS = [
  -VERGE_HALF, -4.9, -ROAD_HALF, -3.4, -ASPHALT_HALF, -2.85, -2.65, -1.5, 0,
  1.5, 2.65, 2.85, ASPHALT_HALF, 3.4, ROAD_HALF, 4.9, VERGE_HALF
] as const;
export const COLUMN = {
  vergeRightOuter: 0, roadRight: 2, asphaltRight: 4, lineRightOuter: 5, lineRightInner: 6,
  centre: 8,
  lineLeftInner: 10, lineLeftOuter: 11, asphaltLeft: 12, roadLeft: 14, vergeLeftOuter: 16
} as const;

/** Banked road height at lateral `l`: 0 on the inside edge, rising to the outside. */
function roadHeight(slope: number, l: number): number {
  return Math.abs(slope) * (ROAD_HALF - Math.sign(slope) * l);
}

function columnHeight(i: number, l: number): number {
  const slope = BANK_SLOPE[i]!;
  const a = Math.abs(l);
  if (a <= ROAD_HALF + 1e-9) {
    const crown = isBendStation(i) && Math.abs(a - 3.4) < 1e-6 ? KERB_CROWN : 0;
    return roadHeight(slope, l) + crown;
  }
  // The verge falls from the road edge back to grade at VERGE_HALF.
  const edge = roadHeight(slope, Math.sign(l) * ROAD_HALF);
  return edge * Math.max(0, 1 - (a - ROAD_HALF) / (VERGE_HALF - ROAD_HALF));
}

/** Inside a tight bend the verge columns are pulled in so the grid never folds over itself. */
function columnLateral(i: number, l: number): number {
  const a = Math.abs(l);
  if (a <= ROAD_HALF) return l;
  const side = Math.sign(l);
  let inside = 0;
  for (let k = -6; k <= 6; k += 1) inside = Math.max(inside, side * STATIONS[wrapIndex(i + k)]!.curvature);
  const limit = inside > 0 ? 0.8 / inside : Infinity;
  const squeeze = Math.min(1, Math.max(0.1, (limit - ROAD_HALF) / (VERGE_HALF - ROAD_HALF)));
  return side * (ROAD_HALF + (a - ROAD_HALF) * squeeze);
}

/** Grid vertex [x, y, z] at station `i`, column `c`. */
export const GRID: readonly (readonly (readonly [number, number, number])[])[] = STATIONS.map((p, i) => {
  const nx = -Math.sin(p.heading);
  const nz = Math.cos(p.heading);
  return COLUMNS.map((l) => {
    const lateral = columnLateral(i, l);
    return [p.x + nx * lateral, columnHeight(i, l), p.y + nz * lateral] as const;
  });
});

export interface StripGeometry {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

/**
 * Triangles of the grid between columns c0..c1 over the station spans `keep`
 * accepts (span i joins station i to i + 1), lifted by `lift`. Winding faces up.
 */
export function gridStrip(c0: number, c1: number, keep: (span: number) => boolean = () => true, lift = 0): StripGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const cols = c1 - c0 + 1;
  for (let i = 0; i < STATION_COUNT; i += 1) {
    if (!keep(i)) continue;
    const base = positions.length / 3;
    for (const station of [i, wrapIndex(i + 1)]) {
      for (let c = c0; c <= c1; c += 1) {
        const v = GRID[station]![c]!;
        positions.push(v[0], v[1] + lift, v[2]);
      }
    }
    for (let c = 0; c < cols - 1; c += 1) {
      const a = base + c;
      const d = a + 1;
      const b = base + cols + c;
      const e = b + 1;
      indices.push(a, d, b, d, e, b);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** Pit apron: a flat concrete pad right of the start straight, at grade. */
export const PIT_APRON = { fromStation: 0, toStation: 22, inner: -VERGE_HALF, outer: -9.8, y: 0 } as const;

export function pitApronGeometry(): StripGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = PIT_APRON.fromStation; i <= PIT_APRON.toStation; i += 1) {
    const p = STATIONS[i]!;
    const nx = -Math.sin(p.heading);
    const nz = Math.cos(p.heading);
    for (const l of [PIT_APRON.outer, PIT_APRON.inner]) positions.push(p.x + nx * l, PIT_APRON.y, p.y + nz * l);
    if (i > PIT_APRON.fromStation) {
      const a = (i - 1 - PIT_APRON.fromStation) * 2;
      // a: outer@i-1, a+1: inner@i-1, a+2: outer@i, a+3: inner@i (inner is +l of outer).
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** Everything a wheel can stand on: the whole station grid plus the pit apron. */
export function drivableSurfaceGeometry(): StripGeometry {
  const grid = gridStrip(0, COLUMNS.length - 1);
  const apron = pitApronGeometry();
  const positions = new Float32Array(grid.positions.length + apron.positions.length);
  positions.set(grid.positions, 0);
  positions.set(apron.positions, grid.positions.length);
  const offset = grid.positions.length / 3;
  const indices = new Uint32Array(grid.indices.length + apron.indices.length);
  indices.set(grid.indices, 0);
  indices.set(Array.from(apron.indices, (index) => index + offset), grid.indices.length);
  return { positions, indices };
}
