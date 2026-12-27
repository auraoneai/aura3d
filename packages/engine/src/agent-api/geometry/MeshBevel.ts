/**
 * `bevelAuraMesh`: chamfers or rounds the sharp edges of any closed triangle mesh.
 *
 * Written after the mesh bevel of anomalyco/bloodshot (MIT, Copyright (c) 2026 Anomaly),
 * `src/geometry/mesh/mesh3d_bevel.blood`; re-implemented here, not copied. There is no paper behind it: the faces around
 * each vertex are split into sectors by the sharp edges, every sector's corner is inset, and the gaps are filled with a
 * strip per edge and a cap per corner. Neighbouring pieces reuse the same points, so the result stays closed.
 */
import { normalizeGeometryAttributes, validateGeometryMetadata } from "../RootGeometry.js";
import type { AuraCustomGeometrySpec, AuraRootVec3, NormalizedGeometryAttributes } from "../RootGeometry.js";
import type { AuraMeshModifierDiagnostic, AuraMeshModifierResult } from "./MeshModifiers.js";

/**
 * Size and shape of the bevel cut by `bevelAuraMesh`.
 *
 * @example
 * import { bevelAuraMesh, type AuraMeshBevelOptions } from "@aura3d/engine/geometry-tools";
 * import { latheGeometry } from "@aura3d/engine/procedural";
 *
 * // Round every edge sharper than 45 degrees with a four-segment fillet.
 * const options: AuraMeshBevelOptions = { width: 0.05, segments: 4, creaseAngle: Math.PI / 4 };
 * const knob = latheGeometry({ profile: [[0, 0], [0.5, 0], [0.5, 0.4], [0, 0.4]], segments: 24 });
 * const rounded = bevelAuraMesh(knob, options).geometry;
 */
export interface AuraMeshBevelOptions {
  /**
   * Distance the bevel reaches into each face, in the geometry's units. Must be positive. It is reduced to 45% of the
   * shortest sharp edge, and further where a face is too thin to hold it.
   */
  readonly width: number;
  /** Strips across each edge, an integer from 1 (a flat chamfer, the default) to 16 (a smooth fillet). */
  readonly segments?: number;
  /** Radians between adjacent face normals above which an edge is beveled, between 0 and pi. Default `Math.PI / 6`. */
  readonly creaseAngle?: number;
}

type Vec3 = readonly [number, number, number];

/** A triangle of the welded mesh. `source` holds the input vertex of each corner, whose attributes it keeps. */
interface Face {
  readonly corners: Vec3Index;
  readonly source: Vec3Index;
  readonly normal: Vec3;
}
type Vec3Index = readonly [number, number, number];

interface Edge {
  readonly from: number;
  readonly to: number;
  /** Face holding the directed edge `from -> to`, and the one holding its reverse. */
  readonly left: number;
  readonly right: number;
  readonly sharp: boolean;
  readonly convex: boolean;
}

/** One face corner at a vertex. */
interface Corner { readonly face: number; readonly slot: number; readonly next: number; readonly previous: number }

/** The faces between two neighbouring sharp edges at a vertex, counter-clockwise from `corners[0]`. */
interface Sector { readonly corners: readonly Corner[]; readonly normal: Vec3 }

/** A vertex's faces: one sector per sharp edge, where sector `i` starts at the edge to `sharp[i]`. */
interface Fan { readonly sectors: readonly Sector[]; readonly sharp: readonly number[] }

interface ProfilePoint { readonly position: Vec3; readonly normal: Vec3 }

/** How one vertex is cut for a given width. Profile `i` crosses sharp edge `i` from sector `i - 1` to sector `i`. */
interface Cut { readonly insets: readonly Vec3[]; readonly profiles: readonly (readonly ProfilePoint[])[]; readonly centers: readonly Vec3[] }

/** Longest inset at a narrow corner, in widths. */
const MITER_LIMIT = 4;
/** Times the width is halved when an inset face would turn over. */
const MAX_WIDTH_HALVINGS = 12;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => add(scale(a, 1 - t), scale(b, t));
function unit(a: Vec3): Vec3 {
  const length = Math.hypot(a[0], a[1], a[2]);
  return length > 0 ? scale(a, 1 / length) : [0, 0, 0];
}
function mean(points: readonly Vec3[]): Vec3 {
  return scale(points.reduce(add, [0, 0, 0]), 1 / points.length);
}

/** Gives input vertices closer than `tolerance` one shared index. */
function weldPositions(positions: Float32Array, tolerance: number): { readonly points: Vec3[]; readonly remap: Uint32Array } {
  const points: Vec3[] = [];
  const remap = new Uint32Array(positions.length / 3);
  const cells = new Map<string, number[]>();
  const size = tolerance > 0 ? tolerance : 1;
  for (let i = 0; i < remap.length; i++) {
    const p: Vec3 = [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
    const [cx, cy, cz] = [Math.floor(p[0] / size), Math.floor(p[1] / size), Math.floor(p[2] / size)];
    let found = -1;
    for (let dx = -1; dx <= 1 && found < 0; dx++) for (let dy = -1; dy <= 1 && found < 0; dy++) for (let dz = -1; dz <= 1 && found < 0; dz++) {
      found = cells.get(`${cx + dx},${cy + dy},${cz + dz}`)?.find((candidate) => Math.hypot(...sub(points[candidate]!, p)) <= tolerance) ?? -1;
    }
    if (found < 0) {
      found = points.push(p) - 1;
      const key = `${cx},${cy},${cz}`;
      const cell = cells.get(key);
      if (cell) cell.push(found);
      else cells.set(key, [found]);
    }
    remap[i] = found;
  }
  return { points, remap };
}

/** Pairs every directed edge with its reverse, or returns `undefined` when the mesh is open or an edge has extra faces. */
function readEdges(points: readonly Vec3[], faces: readonly Face[], minCosine: number): Edge[] | undefined {
  const directed = new Map<number, number>();
  const key = (from: number, to: number): number => from * points.length + to;
  for (const [index, { corners }] of faces.entries()) for (let i = 0; i < 3; i++) {
    const id = key(corners[i]!, corners[(i + 1) % 3]!);
    if (directed.has(id)) return undefined;
    directed.set(id, index);
  }
  const edges: Edge[] = [];
  for (const [left, { corners, normal }] of faces.entries()) for (let i = 0; i < 3; i++) {
    const from = corners[i]!, to = corners[(i + 1) % 3]!;
    const right = directed.get(key(to, from));
    if (right === undefined) return undefined;
    if (from > to) continue;
    edges.push({
      from, to, left, right,
      sharp: dot(normal, faces[right]!.normal) < minCosine,
      convex: dot(faces[right]!.normal, sub(points[corners[(i + 2) % 3]!]!, points[from]!)) < 0
    });
  }
  return edges;
}

/** Orders each vertex's faces and splits them at its sharp edges; `undefined` when faces only touch at a point. */
function readFans(points: readonly Vec3[], faces: readonly Face[], sharpEdges: readonly Edge[]): Fan[] | undefined {
  const cornersAt: Map<number, Corner>[] = points.map(() => new Map());
  for (const [face, { corners }] of faces.entries()) for (let slot = 0; slot < 3; slot++) {
    const next = corners[(slot + 1) % 3]!;
    cornersAt[corners[slot]!]!.set(next, { face, slot, next, previous: corners[(slot + 2) % 3]! });
  }
  const sharpAt: Set<number>[] = points.map(() => new Set());
  for (const edge of sharpEdges) {
    sharpAt[edge.from]!.add(edge.to);
    sharpAt[edge.to]!.add(edge.from);
  }
  const fans: Fan[] = [];
  for (const [vertex, corners] of cornersAt.entries()) {
    const sharp = sharpAt[vertex]!;
    const first = [...corners.values()].find((corner) => sharp.has(corner.next)) ?? corners.values().next().value;
    if (!first) { fans.push({ sectors: [], sharp: [] }); continue; }
    const groups: Corner[][] = [];
    const starts: number[] = [];
    let corner: Corner | undefined = first;
    let visited = 0;
    do {
      if (visited === 0 || sharp.has(corner.next)) groups.push([]);
      if (sharp.has(corner.next)) starts.push(corner.next);
      groups[groups.length - 1]!.push(corner);
      visited++;
      corner = corners.get(corner.previous);
    } while (corner && corner !== first && visited <= corners.size);
    if (visited !== corners.size) return undefined;
    fans.push({ sharp: starts, sectors: groups.map((group) => ({ corners: group, normal: sectorNormal(points, faces, vertex, group) })) });
  }
  return fans;
}

/** Mean face normal of a sector, weighted by corner angle so that the triangulation does not matter. */
function sectorNormal(points: readonly Vec3[], faces: readonly Face[], vertex: number, corners: readonly Corner[]): Vec3 {
  const origin = points[vertex]!;
  let sum: Vec3 = [0, 0, 0];
  for (const { face, next, previous } of corners) {
    const a = sub(points[next]!, origin), b = sub(points[previous]!, origin);
    sum = add(sum, scale(faces[face]!.normal, Math.atan2(Math.hypot(...cross(a, b)), dot(a, b))));
  }
  const normal = unit(sum);
  return dot(normal, normal) > 0 ? normal : faces[corners[0]!.face]!.normal;
}

/** Moves a sector's corner to `width` from both of the sharp edges beside it. */
function insetCorner(origin: Vec3, normal: Vec3, start: Vec3, end: Vec3, width: number): Vec3 {
  const inStart = unit(cross(normal, start)), inEnd = unit(cross(end, normal));
  const both = add(inStart, inEnd);
  // |both|^2 = 2 (1 + cos): dividing by half of it puts the point at `width` from both lines.
  const half = dot(both, both) * 0.5;
  if (half < 1e-9) return add(origin, scale(inStart, width));
  const move = scale(both, width / half);
  const length = Math.hypot(...move);
  return add(origin, length > MITER_LIMIT * width ? scale(move, (MITER_LIMIT * width) / length) : move);
}

/** Center of the quarter ellipse from `from` to `to` that leaves both faces of an edge tangentially. */
function profileCenter(origin: Vec3, direction: Vec3, from: Vec3, to: Vec3): Vec3 {
  const along = 0.5 * (dot(sub(from, origin), direction) + dot(sub(to, origin), direction));
  return sub(add(from, to), add(origin, scale(direction, along)));
}

function turn(from: Vec3, to: Vec3, t: number): Vec3 {
  const angle = Math.atan2(Math.hypot(...cross(from, to)), dot(from, to));
  const sine = Math.sin(angle);
  if (sine < 1e-6) return unit(lerp(from, to, t));
  return unit(add(scale(from, Math.sin((1 - t) * angle) / sine), scale(to, Math.sin(t * angle) / sine)));
}

function cutVertex(points: readonly Vec3[], vertex: number, { sectors, sharp }: Fan, width: number, segments: number): Cut {
  const origin = points[vertex]!;
  const count = sharp.length;
  const directions = sharp.map((other) => unit(sub(points[other]!, origin)));
  // Where fewer than two sharp edges meet there is no corner to inset: a lone edge tapers to the vertex.
  const insets = sectors.map(({ normal }, i) => count < 2 ? origin : insetCorner(origin, normal, directions[i]!, directions[(i + 1) % count]!, width));
  const centers: Vec3[] = [];
  const profiles = directions.map((direction, i): ProfilePoint[] => {
    const before = (i + count - 1) % count;
    const from = insets[before]!, to = insets[i]!;
    const center = profileCenter(origin, direction, from, to);
    centers.push(center);
    const [normalFrom, normalTo] = [sectors[before]!.normal, sectors[i]!.normal];
    return Array.from({ length: segments + 1 }, (_, s) => {
      const angle = (s / segments) * Math.PI * 0.5;
      const position = s === 0 ? from : s === segments ? to
        : add(center, add(scale(sub(from, center), Math.cos(angle)), scale(sub(to, center), Math.sin(angle))));
      // A chamfer is lit as one flat face, a fillet as a turn from one face to the other.
      return { position, normal: segments === 1 ? unit(add(normalFrom, normalTo)) : turn(normalFrom, normalTo, s / segments) };
    });
  });
  if (count === 2) {
    // The two edges continue each other, so both strips must end on the same points.
    const shared = profiles[0]!.map((point, s) => {
      const other = profiles[1]![segments - s]!;
      return s === 0 || s === segments ? point : { position: lerp(point.position, other.position, 0.5), normal: unit(add(point.normal, other.normal)) };
    });
    return { insets, centers, profiles: [shared, [...shared].reverse()] };
  }
  return { insets, centers, profiles };
}

/** Collects output triangles, sharing vertices that agree in position, normal and source attributes. */
class MeshWriter {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  /** Input vertex each output vertex takes its other attributes from. */
  readonly sources: number[] = [];
  readonly indices: number[] = [];
  private readonly known = new Map<string, number>();

  triangle(a: ProfilePoint, b: ProfilePoint, c: ProfilePoint, source: Vec3Index): void {
    const same = (p: Vec3, q: Vec3): boolean => p.every((value, axis) => Math.fround(value) === Math.fround(q[axis]!));
    // Collapsed on purpose: the end of a strip at a tapering edge, and the innermost ring of a cap.
    if (same(a.position, b.position) || same(b.position, c.position) || same(c.position, a.position)) return;
    this.indices.push(this.vertex(a, source[0]), this.vertex(b, source[1]), this.vertex(c, source[2]));
  }

  private vertex({ position, normal }: ProfilePoint, source: number): number {
    const key = [source, ...position, ...normal].map(Math.fround).join();
    const known = this.known.get(key);
    if (known !== undefined) return known;
    this.positions.push(...position);
    this.normals.push(...normal);
    const index = this.sources.push(source) - 1;
    this.known.set(key, index);
    return index;
  }
}

/** Fills the hole left where three or more bevels meet. */
function writeCap(out: MeshWriter, fan: Fan, cut: Cut, segments: number, round: boolean, sourceOf: (corner: Corner) => number): void {
  const count = fan.sharp.length;
  const loop: ProfilePoint[] = [];
  const sources: number[] = [];
  for (let i = 0; i < count; i++) {
    const before = fan.sectors[(i + count - 1) % count]!.corners;
    for (let s = 0; s < segments; s++) {
      loop.push(cut.profiles[i]![s]!);
      sources.push(sourceOf(s < segments / 2 ? before[before.length - 1]! : fan.sectors[i]!.corners[0]!));
    }
  }
  const middle = mean(loop.map(({ position }) => position));
  if (segments === 1) {
    const flat = (a: Vec3, b: Vec3, c: Vec3, source: number): void => {
      const normal = unit(cross(sub(b, a), sub(c, a)));
      out.triangle({ position: a, normal }, { position: b, normal }, { position: c, normal }, [source, source, source]);
    };
    if (count === 3) flat(loop[0]!.position, loop[1]!.position, loop[2]!.position, sources[0]!);
    else loop.forEach(({ position }, i) => flat(position, loop[(i + 1) % count]!.position, middle, sources[i]!));
    return;
  }
  // Where all edges bend the same way the cap is a dome around the middle of their arcs; at a saddle it stays flat.
  const pivot = mean(cut.centers);
  const axis = unit(sub(middle, pivot));
  const radius = mean(loop.map(({ position }) => [Math.hypot(...sub(position, pivot)), 0, 0]))[0];
  const dome = round && dot(axis, axis) > 0;
  const top: ProfilePoint = {
    position: dome ? add(pivot, scale(axis, radius)) : middle,
    normal: unit(fan.sectors.map(({ normal }) => normal).reduce(add))
  };
  const rings = segments >> 1;
  let outer: readonly ProfilePoint[] = loop;
  for (let ring = 1; ring <= rings; ring++) {
    const t = ring / rings;
    const inner = loop.map(({ position, normal }): ProfilePoint => {
      if (ring === rings) return top;
      const arm = sub(position, pivot), length = Math.hypot(...arm);
      return {
        position: dome ? add(pivot, scale(turn(unit(arm), axis, t), length + (radius - length) * t)) : lerp(position, top.position, t),
        normal: turn(normal, top.normal, t)
      };
    });
    for (let i = 0; i < loop.length; i++) {
      const next = (i + 1) % loop.length, source = sources[i]!;
      out.triangle(outer[i]!, outer[next]!, inner[next]!, [source, source, source]);
      out.triangle(outer[i]!, inner[next]!, inner[i]!, [source, source, source]);
    }
    outer = inner;
  }
}

function buildGeometry(source: AuraCustomGeometrySpec, data: NormalizedGeometryAttributes, out: MeshWriter): AuraCustomGeometrySpec {
  const pick = (values: Float32Array, size: number): Float32Array => {
    const result = new Float32Array(out.sources.length * size);
    out.sources.forEach((from, to) => result.set(values.subarray(from * size, (from + 1) * size), to * size));
    return result;
  };
  const positions = Float32Array.from(out.positions);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  positions.forEach((value, i) => {
    min[i % 3] = Math.min(min[i % 3]!, value);
    max[i % 3] = Math.max(max[i % 3]!, value);
  });
  const attributes = Object.fromEntries(data.custom.map(({ name, itemSize, data: values }) => [name, { itemSize, data: pick(Float32Array.from(values), itemSize) }]));
  const group = source.groups?.[0];
  return {
    kind: "aura-custom-geometry",
    positions,
    normals: Float32Array.from(out.normals),
    ...(data.uvs ? { uvs: pick(data.uvs, 2) } : {}),
    ...(data.uv1s ? { uv1s: pick(data.uv1s, 2) } : {}),
    ...(data.colors ? { colors: pick(data.colors, 4) } : {}),
    indices: out.sources.length > 65536 ? Uint32Array.from(out.indices) : Uint16Array.from(out.indices),
    ...(data.custom.length ? { attributes } : {}),
    ...(group ? { groups: [{ ...group, start: 0, count: out.indices.length }] } : {}),
    bounds: { min: min as AuraRootVec3, max: max as AuraRootVec3 },
    ...(source.topology ? { topology: source.topology } : {}),
    ...(source.dynamic ? { dynamic: true } : {})
  };
}

function requireSupportedInput(source: AuraCustomGeometrySpec, options: AuraMeshBevelOptions, indexCount: number): void {
  const { width, segments = 1, creaseAngle = Math.PI / 6 } = options;
  if (!Number.isFinite(width) || width <= 0) throw new RangeError("bevelAuraMesh: width must be positive and finite.");
  if (!Number.isInteger(segments) || segments < 1 || segments > 16) throw new RangeError("bevelAuraMesh: segments must be an integer between 1 and 16.");
  if (!Number.isFinite(creaseAngle) || creaseAngle <= 0 || creaseAngle >= Math.PI) throw new RangeError("bevelAuraMesh: creaseAngle must be between 0 and pi.");
  if (source.topology !== undefined && source.topology !== "triangles") throw new RangeError("bevelAuraMesh: the geometry must use triangle topology.");
  if (indexCount === 0 || indexCount % 3 !== 0) throw new RangeError("bevelAuraMesh: the geometry must have complete triangles.");
  if (source.morphTargets?.length) throw new RangeError("bevelAuraMesh: morph targets cannot be carried onto beveled edges; remove them first.");
  if ((source.groups?.length ?? 0) > 1) throw new RangeError("bevelAuraMesh: bevel each material group on its own; a bevel between two materials has no owner.");
  for (const [label, range] of [["material group", source.groups?.[0]], ["draw range", source.drawRange]] as const) {
    if (range && (range.start !== 0 || range.count < indexCount)) throw new RangeError(`bevelAuraMesh: the ${label} must cover the whole mesh.`);
  }
}

/**
 * Cut the sharp edges of a closed mesh back by `width` and fill them with a chamfer (`segments: 1`) or a fillet. Edges
 * flatter than `creaseAngle` are left alone, and an edge that fades out ends in a taper. The result is closed, normals
 * are recomputed, authored tangents are cleared, and each new face takes its UVs, colours and custom attributes from the
 * nearer original face.
 *
 * Positions are welded only to find neighbouring faces, so UV seams and hard-edged vertex splits survive. A mesh that is
 * open or not manifold comes back unchanged with a `"target-unreachable"` diagnostic. A mesh without sharp edges also comes back
 * unchanged, with an `"edges-beveled"` diagnostic that counts 0 edges. Throws `RangeError` for invalid options, morph targets,
 * several material groups, or a group or draw range that covers only part of the mesh.
 *
 * @example
 * import { bevelAuraMesh } from "@aura3d/engine/geometry-tools";
 * import { latheGeometry } from "@aura3d/engine/procedural";
 *
 * const puck = latheGeometry({ profile: [[0, 0], [1, 0], [1, 0.3], [0, 0.3]], segments: 32 });
 * const { geometry, diagnostics } = bevelAuraMesh(puck, { width: 0.05, segments: 3 });
 * const beveled = !diagnostics.some((note) => note.code === "target-unreachable");
 */
export function bevelAuraMesh(source: AuraCustomGeometrySpec, options: AuraMeshBevelOptions): AuraMeshModifierResult {
  const data = normalizeGeometryAttributes(source);
  validateGeometryMetadata(source, data);
  const input = data.indices ?? Uint32Array.from({ length: data.vertexCount }, (_, i) => i);
  requireSupportedInput(source, options, input.length);
  const { segments = 1, creaseAngle = Math.PI / 6 } = options;
  const inputTriangles = input.length / 3;
  const unchanged = (code: AuraMeshModifierDiagnostic["code"], message: string): AuraMeshModifierResult => ({
    geometry: source,
    diagnostics: [{ code, message }],
    stats: { inputVertices: data.vertexCount, outputVertices: data.vertexCount, inputTriangles, outputTriangles: inputTriangles }
  });

  if (data.positions.some((value) => !Number.isFinite(value))) throw new RangeError("bevelAuraMesh: positions must be finite.");
  const extent = [0, 1, 2].map((axis) => {
    let min = Infinity, max = -Infinity;
    for (let i = axis; i < data.positions.length; i += 3) { min = Math.min(min, data.positions[i]!); max = Math.max(max, data.positions[i]!); }
    return max - min;
  });
  const { points, remap } = weldPositions(data.positions, Math.hypot(...extent) * 1e-6);
  const faces: Face[] = [];
  for (let i = 0; i < input.length; i += 3) {
    const corner: Vec3Index = [input[i]!, input[i + 1]!, input[i + 2]!];
    const [a, b, c] = [remap[corner[0]]!, remap[corner[1]]!, remap[corner[2]]!];
    if (a === b || b === c || c === a) continue;
    const normal = unit(cross(sub(points[b]!, points[a]!), sub(points[c]!, points[a]!)));
    if (dot(normal, normal) === 0) return unchanged("target-unreachable", "A triangle without area has no direction to bevel; the geometry was returned unchanged.");
    faces.push({ corners: [a, b, c], source: corner, normal });
  }
  const edges = readEdges(points, faces, Math.cos(creaseAngle) - 1e-6);
  const sharpEdges = edges?.filter((edge) => edge.sharp);
  const fans = sharpEdges && readFans(points, faces, sharpEdges);
  if (!fans) return unchanged("target-unreachable", "Only a closed manifold mesh can be beveled; the geometry was returned unchanged.");
  if (sharpEdges.length === 0) return unchanged("edges-beveled", "Beveled 0 edges: none is sharper than creaseAngle, so the geometry was returned unchanged.");

  // The largest width up to the requested one that keeps every inset face the right way round.
  const shortest = sharpEdges.reduce((length, { from, to }) => Math.min(length, Math.hypot(...sub(points[from]!, points[to]!))), Infinity);
  let width = Math.min(options.width, shortest * 0.45);
  let cuts: Cut[] = [];
  let inset: [Vec3, Vec3, Vec3][] = [];
  for (let attempt = 0; ; attempt++) {
    cuts = fans.map((fan, vertex) => cutVertex(points, vertex, fan, width, segments));
    inset = faces.map(({ corners }) => [points[corners[0]]!, points[corners[1]]!, points[corners[2]]!]);
    fans.forEach(({ sectors }, vertex) => sectors.forEach(({ corners }, i) => {
      for (const { face, slot } of corners) inset[face]![slot] = cuts[vertex]!.insets[i]!;
    }));
    const holds = inset.every(([a, b, c], face) => {
      const [p, q, r] = faces[face]!.corners;
      const before = Math.hypot(...cross(sub(points[q]!, points[p]!), sub(points[r]!, points[p]!)));
      return dot(cross(sub(b, a), sub(c, a)), faces[face]!.normal) > 1e-4 * before;
    });
    if (holds) break;
    if (attempt === MAX_WIDTH_HALVINGS) return unchanged("target-unreachable", "The faces are too thin to hold a bevel; the geometry was returned unchanged.");
    width *= 0.5;
  }

  const out = new MeshWriter();
  const cornerNormals: [Vec3, Vec3, Vec3][] = faces.map(({ normal }) => [normal, normal, normal]);
  for (const { sectors } of fans) for (const { corners, normal } of sectors) for (const { face, slot } of corners) cornerNormals[face]![slot] = normal;
  inset.forEach(([a, b, c], face) => {
    const [na, nb, nc] = cornerNormals[face]!;
    out.triangle({ position: a, normal: na }, { position: b, normal: nb }, { position: c, normal: nc }, faces[face]!.source);
  });
  const sourceAt = (face: number, vertex: number): number => faces[face]!.source[faces[face]!.corners.indexOf(vertex)]!;
  for (const { from, to, left, right } of sharpEdges) {
    // Both rows run from the right face to the left one.
    const start = cuts[from]!.profiles[fans[from]!.sharp.indexOf(to)]!;
    const end = [...cuts[to]!.profiles[fans[to]!.sharp.indexOf(from)]!].reverse();
    for (let s = 0; s < segments; s++) {
      const nearer = s < segments / 2 ? right : left;
      const [a, b] = [sourceAt(nearer, from), sourceAt(nearer, to)];
      out.triangle(start[s]!, end[s]!, end[s + 1]!, [a, b, b]);
      out.triangle(start[s]!, end[s + 1]!, start[s + 1]!, [a, b, a]);
    }
  }
  const bends = points.map(() => ({ convex: 0, concave: 0 }));
  for (const { from, to, convex } of sharpEdges) for (const vertex of [from, to]) bends[vertex]![convex ? "convex" : "concave"]++;
  fans.forEach((fan, vertex) => {
    const { convex, concave } = bends[vertex]!;
    if (fan.sharp.length >= 3) writeCap(out, fan, cuts[vertex]!, segments, convex === 0 || concave === 0, ({ face, slot }) => faces[face]!.source[slot]!);
  });

  const reduced = width < options.width ? `, reduced from ${options.width} to fit the mesh` : "";
  return {
    geometry: buildGeometry(source, data, out),
    diagnostics: [
      { code: "edges-beveled", message: `Beveled ${sharpEdges.length} edges with width ${Number(width.toPrecision(6))}${reduced}.` },
      { code: "normals-recomputed", message: `Vertex normals were regenerated from the faces${data.tangents ? "; authored tangents were cleared" : ""}.` },
      ...(data.custom.length ? [{ code: "attributes-packed", message: "Custom attributes are returned as packed floating-point values." } as const] : [])
    ],
    stats: { inputVertices: data.vertexCount, outputVertices: out.sources.length, inputTriangles, outputTriangles: out.indices.length / 3 }
  };
}
