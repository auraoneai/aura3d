/**
 * Pure geometry parity helpers (`convexParityMesh`, `edgesParityMesh`) mirroring
 * `@aura3d/rendering` `geometry/Convex.ts` and `geometry/Edges.ts` so `nodes/geometry.ts`
 * does not statically pull the `@aura3d/rendering` barrel (`lanes/prd01.js`) into scene builders.
 */

export interface ParityMesh {
  readonly positions: number[];
  readonly normals?: number[];
}

export type ConvexPointInput =
  | readonly [number, number, number]
  | { readonly x: number; readonly y: number; readonly z: number };

export interface ConvexParityParams {
  readonly points: readonly ConvexPointInput[];
}

type Point = readonly [number, number, number];
interface Face {
  readonly corners: readonly [number, number, number];
  readonly normal: Point;
}

const subtract = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Point): number => Math.hypot(a[0], a[1], a[2]);

export function convexParityMesh(params: ConvexParityParams): ParityMesh {
  const points: Point[] = [];
  const seen = new Set<string>();
  for (const input of params.points) {
    const point: Point = Array.isArray(input)
      ? [input[0]!, input[1]!, input[2]!]
      : [(input as { x: number }).x, (input as { y: number }).y, (input as { z: number }).z];
    if (!point.every(Number.isFinite)) throw new RangeError("Convex geometry points must contain finite coordinates.");
    const key = `${point[0]},${point[1]},${point[2]}`;
    if (!seen.has(key)) {
      seen.add(key);
      points.push(point);
    }
  }
  const empty: ParityMesh = { positions: [], normals: [] };
  if (points.length < 4) return empty;

  const low = [...points[0]!] as [number, number, number];
  const high = [...low] as [number, number, number];
  const lowIndex = [0, 0, 0];
  const highIndex = [0, 0, 0];
  for (let i = 1; i < points.length; i += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = points[i]![axis]!;
      if (value < low[axis]!) { low[axis] = value; lowIndex[axis] = i; }
      if (value > high[axis]!) { high[axis] = value; highIndex[axis] = i; }
    }
  }
  const spans = high.map((v, i) => v - low[i]!);
  const axis = spans[1]! > spans[0]! ? (spans[2]! > spans[1]! ? 2 : 1) : (spans[2]! > spans[0]! ? 2 : 0);
  const extent = spans[axis]!;
  const magnitude = Math.max(...low.map(Math.abs), ...high.map(Math.abs));
  const epsilon = Math.max(extent * 1e-10, magnitude * Number.EPSILON * 64);
  const a = lowIndex[axis]!;
  const b = highIndex[axis]!;
  if (!(extent > epsilon)) return empty;

  const line = subtract(points[b]!, points[a]!);
  const lineLength = length(line);
  let c = -1;
  let lineDistance = 0;
  for (let i = 0; i < points.length; i += 1) {
    const distance = length(cross(line, subtract(points[i]!, points[a]!))) / lineLength;
    if (distance > lineDistance) { lineDistance = distance; c = i; }
  }
  if (c < 0 || lineDistance <= epsilon) return empty;
  const perpendicular = cross(line, subtract(points[c]!, points[a]!));
  const perpendicularLength = length(perpendicular);
  const planeNormal: Point = [perpendicular[0] / perpendicularLength, perpendicular[1] / perpendicularLength, perpendicular[2] / perpendicularLength];
  let d = -1;
  let planeDistance = 0;
  for (let i = 0; i < points.length; i += 1) {
    const distance = Math.abs(dot(planeNormal, subtract(points[i]!, points[a]!)));
    if (distance > planeDistance) { planeDistance = distance; d = i; }
  }
  if (d < 0 || planeDistance <= epsilon) return empty;

  const seed = [a, b, c, d];
  const interior: Point = [
    seed.reduce((sum, i) => sum + points[i]![0], 0) / 4,
    seed.reduce((sum, i) => sum + points[i]![1], 0) / 4,
    seed.reduce((sum, i) => sum + points[i]![2], 0) / 4
  ];
  const createFace = (first: number, second: number, third: number): Face | undefined => {
    let corners: [number, number, number] = [first, second, third];
    let n = cross(subtract(points[second]!, points[first]!), subtract(points[third]!, points[first]!));
    const nLength = length(n);
    if (!(nLength > epsilon * epsilon)) return undefined;
    n = [n[0] / nLength, n[1] / nLength, n[2] / nLength];
    if (dot(n, subtract(interior, points[first]!)) > 0) {
      corners = [first, third, second];
      n = [-n[0], -n[1], -n[2]];
    }
    return { corners, normal: n };
  };
  let faces: Face[] = [
    createFace(a, b, c)!, createFace(a, d, b)!, createFace(b, d, c)!, createFace(c, d, a)!
  ];
  const seedSet = new Set(seed);
  for (let i = 0; i < points.length; i += 1) {
    if (seedSet.has(i)) continue;
    const visible: Face[] = [];
    const kept: Face[] = [];
    for (const face of faces) {
      if (dot(face.normal, subtract(points[i]!, points[face.corners[0]]!)) > epsilon) visible.push(face);
      else kept.push(face);
    }
    if (visible.length === 0) continue;

    const horizon = new Map<string, readonly [number, number] | null>();
    for (const face of visible) {
      for (let side = 0; side < 3; side += 1) {
        const from = face.corners[side]!;
        const to = face.corners[(side + 1) % 3]!;
        const key = from < to ? `${from}:${to}` : `${to}:${from}`;
        if (horizon.has(key)) horizon.set(key, null);
        else horizon.set(key, [from, to]);
      }
    }
    for (const edge of horizon.values()) {
      if (edge === null) continue;
      const face = createFace(edge[0], edge[1], i);
      if (face) kept.push(face);
    }
    faces = kept;
  }
  const positions: number[] = [];
  const normals: number[] = [];
  for (const face of faces) {
    for (const corner of face.corners) {
      positions.push(...points[corner]!);
      normals.push(...face.normal);
    }
  }
  return { positions, normals };
}

interface ElementRange { readonly start: number; readonly count: number }

export interface EdgesInput {
  readonly groups?: readonly ElementRange[];
  readonly drawRange?: ElementRange;
  readonly policy?: "full" | "visible";
  readonly positions: ArrayLike<number>;
  readonly indices?: ArrayLike<number>;
}

interface Edge {
  readonly incidents: { readonly normal: Point; readonly endpoints: readonly [Point, Point]; readonly order: number }[];
}

export function edgesParityMesh(input: EdgesInput, thresholdAngle = 1): ParityMesh & { readonly sourceIndices: number[] } {
  if (!Number.isFinite(thresholdAngle)) throw new RangeError("Edge angle must be finite.");
  if (input.positions.length % 3 !== 0) throw new RangeError("Position data must contain complete 3D vertices.");
  const cornerCount = input.indices?.length ?? input.positions.length / 3;
  if (cornerCount % 3 !== 0) throw new RangeError("Edge input must contain complete triangles.");
  if (input.policy !== undefined && input.policy !== "visible" && input.policy !== "full") throw new RangeError("Unknown edge range policy.");
  const visible = input.policy === "visible" ? new Uint8Array(cornerCount / 3) : undefined;
  if (visible) {
    const full = { start: 0, count: cornerCount };
    const check = ({ start, count }: ElementRange): void => {
      if (!Number.isSafeInteger(start) || start < 0 || start % 3 ||
          (count !== Infinity && (!Number.isSafeInteger(count) || count < 0 || count % 3))) {
        throw new RangeError("Edge ranges must select complete triangles.");
      }
    };
    const range = input.drawRange ?? full;
    check(range);
    for (const group of input.groups?.length ? input.groups : [full]) {
      check(group);
      const first = Math.max(range.start, group.start);
      const end = Math.min(cornerCount, range.start + range.count, group.start + group.count);
      if (end > first) visible.fill(1, first / 3, end / 3);
    }
  }
  const vertexCount = input.positions.length / 3;
  const pointAt = (corner: number): Point => {
    const index = input.indices ? input.indices[corner]! : corner;
    if (!Number.isInteger(index) || index < 0 || index >= vertexCount) throw new RangeError("Edge index is outside the position buffer.");
    const point: Point = [input.positions[index * 3]!, input.positions[index * 3 + 1]!, input.positions[index * 3 + 2]!];
    if (!point.every(Number.isFinite)) throw new RangeError("Edge positions must be finite.");
    return point;
  };
  const keyOf = (p: Point): string => p.map((v) => Math.round(v * 10_000)).join(",");
  const edges = new Map<string, Edge>();

  for (let i = 0; i < cornerCount; i += 3) {
    if (visible && !visible[i / 3]) continue;
    const triangle = [pointAt(i), pointAt(i + 1), pointAt(i + 2)] as const;
    const keys = triangle.map(keyOf);
    if (new Set(keys).size !== 3) continue;
    const u: Point = [triangle[1][0] - triangle[0][0], triangle[1][1] - triangle[0][1], triangle[1][2] - triangle[0][2]];
    const v: Point = [triangle[2][0] - triangle[0][0], triangle[2][1] - triangle[0][1], triangle[2][2] - triangle[0][2]];
    const cVec: Point = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const magnitude = Math.hypot(...cVec);
    if (magnitude === 0) continue;
    const normal: Point = [cVec[0] / magnitude, cVec[1] / magnitude, cVec[2] / magnitude];
    for (let side = 0; side < 3; side += 1) {
      const next = (side + 1) % 3;
      const key = keys[side]! < keys[next]! ? `${keys[side]}|${keys[next]}` : `${keys[next]}|${keys[side]}`;
      const pair = [triangle[side]!, triangle[next]!] as const;
      const edge = edges.get(key);
      const incident = { normal, endpoints: pair, order: i + side };
      if (edge) {
        edge.incidents.push(incident);
      } else {
        edges.set(key, { incidents: [incident] });
      }
    }
  }
  const threshold = Math.cos(thresholdAngle * Math.PI / 180);
  const shared: { readonly order: number; readonly endpoints: readonly [Point, Point] }[] = [];
  const boundary: number[] = [];
  const boundaryIndices: number[] = [];
  const sourcePair = (corner: number) => {
    const next = corner % 3 === 2 ? corner - 2 : corner + 1;
    return [input.indices?.[corner] ?? corner, input.indices?.[next] ?? next];
  };
  for (const edge of edges.values()) {
    if (edge.incidents.length === 1) {
      const pair = edge.incidents[0]!.endpoints;
      boundaryIndices.push(...sourcePair(edge.incidents[0]!.order));
      boundary.push(...pair[0], ...pair[1]);
      continue;
    }
    let closingIncident: Edge["incidents"][number] | undefined;
    for (let b = 1; b < edge.incidents.length && !closingIncident; b += 1) {
      for (let a = 0; a < b; a += 1) {
        const first = edge.incidents[a]!.normal;
        const second = edge.incidents[b]!.normal;
        if (first[0] * second[0] + first[1] * second[1] + first[2] * second[2] <= threshold) {
          closingIncident = edge.incidents[b];
          break;
        }
      }
    }
    if (closingIncident) shared.push(closingIncident);
  }
  shared.sort((a, b) => a.order - b.order);
  return {
    sourceIndices: [...shared.flatMap(({ order }) => sourcePair(order)), ...boundaryIndices],
    positions: [...shared.flatMap(({ endpoints }) => [...endpoints[0], ...endpoints[1]]), ...boundary]
  };
}
