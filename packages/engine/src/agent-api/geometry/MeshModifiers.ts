import { Quaternion, Vector3 } from "@aura3d/math";
import { normalizeGeometryAttributes, validateGeometryMetadata } from "../RootGeometry.js";
import type { AuraCustomGeometrySpec, AuraRootVec3 } from "../RootGeometry.js";

/**
 * A modifier always returns a new geometry and describes any changes of meaning.
 * One entry of `AuraMeshModifierResult.diagnostics`.
 */
export interface AuraMeshModifierDiagnostic {
  /**
   * What happened. `"target-unreachable"` and `"operation-limit"` mean the modifier stopped before reaching
   * what was asked for; the other codes record a change made to the data.
   */
  readonly code: "attributes-interpolated" | "attributes-packed" | "normals-recomputed" | "normals-approximated" | "indices-rebuilt" | "bounds-recomputed" | "topology-reduced" | "topology-subdivided" | "vertices-split" | "shape-deformed" | "target-unreachable" | "operation-limit";
  /** A sentence describing the change, for logs. */
  readonly message: string;
}

/**
 * What every mesh modifier returns: the new geometry, notes on how its meaning changed, and before and after
 * counts.
 *
 * @example
 * import { tessellateAuraMesh, type AuraMeshModifierResult, type AuraCustomGeometrySpec } from "@aura3d/engine/geometry-tools";
 *
 * const quad: AuraCustomGeometrySpec = {
 *   kind: "aura-custom-geometry",
 *   positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
 *   indices: [0, 1, 2, 0, 2, 3]
 * };
 * const result: AuraMeshModifierResult = tessellateAuraMesh(quad, { maxEdgeLength: 0.6 });
 * console.log(result.stats.outputTriangles); // 16
 * const stoppedEarly = result.diagnostics.some((note) => note.code === "operation-limit"); // false
 */
export interface AuraMeshModifierResult {
  /** The modified copy, with `Float32Array` streams, indices and recomputed bounds. The source is not changed. */
  readonly geometry: AuraCustomGeometrySpec;
  /** Notes on what the modifier changed and whether it stopped early. Never empty. */
  readonly diagnostics: readonly AuraMeshModifierDiagnostic[];
  /** Vertex and triangle counts of the input and of the output. */
  readonly stats: { readonly inputVertices: number; readonly outputVertices: number; readonly inputTriangles: number; readonly outputTriangles: number };
}

/**
 * Target and limits for `simplifyAuraMesh`.
 *
 * @example
 * import { simplifyAuraMesh, type AuraMeshSimplifyOptions } from "@aura3d/engine/geometry-tools";
 * import { heightfieldGeometry } from "@aura3d/engine/procedural";
 *
 * const terrain = heightfieldGeometry({ heightAt: (x) => Math.sin(x) * 0.3, size: 8, segments: 8 });
 * // Aim for 40 triangles, but never merge two points more than 2 units apart.
 * const options: AuraMeshSimplifyOptions = { targetTriangleCount: 40, maxEdgeLength: 2 };
 * const lowDetail = simplifyAuraMesh(terrain, options).geometry;
 */
export interface AuraMeshSimplifyOptions {
  /** Stop at or above this many triangles. A nonempty mesh always retains at least one triangle. */
  readonly targetTriangleCount: number;
  /** Preserve the positions and connectivity of vertices on open boundaries. */
  readonly lockBoundary?: boolean;
  /** Optional maximum distance between the collapsed endpoints in object units. */
  readonly maxEdgeLength?: number;
  /** Upper bound on accepted collapses, default 10,000. */
  readonly maxOperations?: number;
}

/**
 * The crease threshold for `splitAuraMeshEdges`.
 *
 * @example
 * import { splitAuraMeshEdges, type AuraMeshEdgeSplitOptions } from "@aura3d/engine/geometry-tools";
 * import { latheGeometry } from "@aura3d/engine/procedural";
 *
 * // Keep every edge sharper than 40 degrees hard.
 * const options: AuraMeshEdgeSplitOptions = { creaseAngle: (40 * Math.PI) / 180 };
 * const crisp = splitAuraMeshEdges(latheGeometry({ profile: [[0, 0], [0.5, 0], [0.5, 1], [0, 1]], segments: 6 }), options).geometry;
 */
export interface AuraMeshEdgeSplitOptions {
  /** Radians between adjacent face normals above which vertices are separated. */
  readonly creaseAngle: number;
}

/**
 * Edge length target and safety limits for `tessellateAuraMesh`.
 *
 * @example
 * import { tessellateAuraMesh, type AuraMeshTessellateOptions } from "@aura3d/engine/geometry-tools";
 * import { heightfieldGeometry } from "@aura3d/engine/procedural";
 *
 * const coarse = heightfieldGeometry({ heightAt: () => 0, size: 8, segments: 2 });
 * // No edge longer than 1 unit, and never more than 2,000 triangles.
 * const options: AuraMeshTessellateOptions = { maxEdgeLength: 1, maxTriangles: 2000 };
 * const fine = tessellateAuraMesh(coarse, options).geometry;
 */
export interface AuraMeshTessellateOptions {
  /** Longest edge allowed in the result, in the geometry's units. Must be positive. */
  readonly maxEdgeLength: number;
  /** Hard output capacity. The operation throws before exceeding this capacity. */
  readonly maxTriangles?: number;
  /**
   * Upper bound on edge splits, default 10,000 and at most 100,000. Reaching it adds an `"operation-limit"`
   * diagnostic and returns the mesh as far as it got.
   */
  readonly maxOperations?: number;
}

/**
 * A 3D point or direction returned by an `AuraMeshCurve`: either an `[x, y, z]` tuple or an object with `x`,
 * `y` and `z`.
 */
export type AuraCurveVector = readonly [number, number, number] | { readonly x: number; readonly y: number; readonly z: number };
/**
 * The path that `deformAuraMeshAlongCurve` bends a mesh along. Any object with a `getPoint` method works,
 * including a curve class of your own.
 *
 * @example
 * import { deformAuraMeshAlongCurve, type AuraMeshCurve } from "@aura3d/engine/geometry-tools";
 * import { sweepGeometry } from "@aura3d/engine/procedural";
 *
 * // A quarter circle of radius 4 in the XZ plane, starting at the origin and heading along +Z.
 * const quarterTurn: AuraMeshCurve = {
 *   getPoint: (t) => [4 - Math.cos((t * Math.PI) / 2) * 4, 0, Math.sin((t * Math.PI) / 2) * 4]
 * };
 * const straight = sweepGeometry({ path: [[0, 0, 0], [0, 0, 6]], steps: 24, radius: 0.1 });
 * const bent = deformAuraMeshAlongCurve(straight, { curve: quarterTurn }).geometry;
 */
export interface AuraMeshCurve {
  /** Position on the curve at `t`, which is always between 0 (start) and 1 (end). */
  getPoint(t: number): AuraCurveVector;
  /**
   * Direction of travel at `t`; it need not be unit length. When omitted, the direction is estimated from two
   * nearby `getPoint` calls.
   */
  getTangent?(t: number): AuraCurveVector;
}
/**
 * Input for `deformAuraMeshAlongCurve`. Only `curve` is required.
 *
 * @example
 * import { deformAuraMeshAlongCurve, type AuraMeshDeformOptions } from "@aura3d/engine/geometry-tools";
 * import { latheGeometry } from "@aura3d/engine/procedural";
 *
 * // A 2-unit post built along Y, laid along a straight line on X.
 * const options: AuraMeshDeformOptions = {
 *   curve: { getPoint: (t) => [t * 2, 0, 0] },
 *   axis: "y"
 * };
 * const post = latheGeometry({ profile: [[0, 0], [0.1, 0], [0.1, 2], [0, 2]], segments: 12 });
 * const rail = deformAuraMeshAlongCurve(post, options).geometry;
 */
export interface AuraMeshDeformOptions {
  /** The path to bend the mesh along. */
  readonly curve: AuraMeshCurve;
  /** The axis of the input mesh that runs along the curve. Default `"z"`. */
  readonly axis?: "x" | "y" | "z";
  /** Input-axis coordinates mapped to t=0 and t=1. Defaults to the geometry bounds. */
  readonly range?: readonly [number, number];
  /** Preferred frame direction (the source y direction for z/x, or x for y). */
  readonly up?: readonly [number, number, number];
  /** Whether target coordinates are absolute positions or offsets from base positions (the default). */
  readonly morphMode?: "absolute" | "relative";
  /** Use transported frames and offset the mapping by phase in curve-parameter units. */
  readonly flow?: {
    readonly phase?: number;
    /** Wrap instead of clamping. The curve must join with a matching endpoint tangent. */
    readonly closed?: boolean;
    /** Frame intervals used for parallel transport. Default 128. */
    readonly segments?: number;
  };
}

interface Stream {
  readonly kind: "position" | "normal" | "tangent" | "uv" | "uv1" | "color" | "custom" | "morph" | "morph-normal" | "morph-tangent";
  readonly name: string;
  readonly size: number;
  readonly targetIndex?: number;
  values: number[];
}
interface Face {
  vertices: [number, number, number];
  readonly groups: readonly number[];
  readonly drawn: boolean;
}
interface Mesh {
  readonly source: AuraCustomGeometrySpec;
  readonly streams: Stream[];
  faces: Face[];
  vertexCount: number;
  readonly inputVertices: number;
  readonly inputTriangles: number;
  readonly diagnostics: AuraMeshModifierDiagnostic[];
}

type Vec3 = [number, number, number];

function readMesh(source: AuraCustomGeometrySpec): Mesh {
  if (source.topology !== undefined && source.topology !== "triangles") throw new Error("Mesh modifiers require triangle topology.");
  const data = normalizeGeometryAttributes(source);
  validateGeometryMetadata(source, data);
  const indices = data.indices ? Array.from(data.indices) : Array.from({ length: data.vertexCount }, (_, i) => i);
  if (indices.length === 0 || indices.length % 3 !== 0) throw new Error("Mesh modifiers require complete, nonempty triangles.");
  const streams: Stream[] = [{ kind: "position", name: "position", size: 3, values: Array.from(data.positions) }];
  if (data.normals) streams.push({ kind: "normal", name: "normal", size: 3, values: Array.from(data.normals) });
  if (data.tangents) streams.push({ kind: "tangent", name: "tangent", size: 4, values: Array.from(data.tangents) });
  if (data.uvs) streams.push({ kind: "uv", name: "uv", size: 2, values: Array.from(data.uvs) });
  if (data.uv1s) streams.push({ kind: "uv1", name: "uv1", size: 2, values: Array.from(data.uv1s) });
  if (data.colors) streams.push({ kind: "color", name: "color", size: 4, values: Array.from(data.colors) });
  for (const a of data.custom) streams.push({ kind: "custom", name: a.name, size: a.itemSize, values: Array.from(a.data) });
  for (const [i, target] of (source.morphTargets ?? []).entries()) {
    streams.push({ kind: "morph", name: target.name ?? "", size: 3, targetIndex: i, values: Array.from(target.positions) });
    if (target.normals !== undefined) streams.push({ kind: "morph-normal", name: target.name ?? "", size: 3, targetIndex: i, values: Array.from(target.normals) });
    if (target.tangents !== undefined) streams.push({ kind: "morph-tangent", name: target.name ?? "", size: 3, targetIndex: i, values: Array.from(target.tangents) });
  }
  for (const stream of streams) if (stream.values.some((value) => !Number.isFinite(value))) throw new Error(`Mesh ${stream.name || stream.kind} contains a non-finite value.`);
  const validateRange = (start: number, count: number, label: string): void => {
    if (!Number.isInteger(start) || !(Number.isInteger(count) || count === Infinity) || start < 0 || count < 0 || start % 3 !== 0 || (count !== Infinity && count % 3 !== 0)) {
      throw new Error(`${label} must be a non-negative, triangle-aligned range.`);
    }
  };
  source.groups?.forEach((g, i) => {
    validateRange(g.start, g.count, `Group ${i}`);
    if (!Number.isFinite(g.count) || g.start + g.count > indices.length || (g.materialIndex !== undefined && (!Number.isInteger(g.materialIndex) || g.materialIndex < 0))) throw new Error(`Group ${i} must fit the index buffer and have a non-negative material index.`);
  });
  if (source.drawRange) validateRange(source.drawRange.start, source.drawRange.count, "Draw range");
  const faces: Face[] = [];
  for (let offset = 0; offset < indices.length; offset += 3) {
    const groups: number[] = [];
    source.groups?.forEach((group, i) => { if (offset >= group.start && offset < group.start + group.count) groups.push(i); });
    const drawn = !source.drawRange || (offset >= source.drawRange.start && offset < source.drawRange.start + source.drawRange.count);
    faces.push({ vertices: [indices[offset]!, indices[offset + 1]!, indices[offset + 2]!], groups, drawn });
  }
  const diagnostics: AuraMeshModifierDiagnostic[] = [];
  if (data.custom.length) diagnostics.push({ code: "attributes-packed", message: "Custom attributes are returned as packed floating-point values; source storage and normalized integer formats are not retained." });
  return { source, streams, faces, vertexCount: data.vertexCount, inputVertices: data.vertexCount, inputTriangles: faces.length, diagnostics };
}

function point(mesh: Mesh, vertex: number): Vec3 {
  const p = mesh.streams[0]!.values;
  return [p[3 * vertex]!, p[3 * vertex + 1]!, p[3 * vertex + 2]!];
}
function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function cross(a: Vec3, b: Vec3): Vec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function unit(a: Vec3): Vec3 {
  const length = Math.hypot(...a);
  return length > 0 ? [a[0] / length, a[1] / length, a[2] / length] : [0, 0, 0];
}
function faceVector(mesh: Mesh, face: Face): Vec3 {
  const [a, b, c] = face.vertices;
  return cross(sub(point(mesh, b), point(mesh, a)), sub(point(mesh, c), point(mesh, a)));
}
function edgeKey(a: number, b: number): string { return a < b ? `${a}:${b}` : `${b}:${a}`; }
function edges(mesh: Mesh): Map<string, { a: number; b: number; faces: number[]; length: number }> {
  const result = new Map<string, { a: number; b: number; faces: number[]; length: number }>();
  mesh.faces.forEach((face, i) => {
    const v = face.vertices;
    for (let j = 0; j < 3; j += 1) {
      const a = Math.min(v[j]!, v[(j + 1) % 3]!);
      const b = Math.max(v[j]!, v[(j + 1) % 3]!);
      if (a === b) continue;
      const key = edgeKey(a, b);
      const existing = result.get(key);
      if (existing) existing.faces.push(i);
      else result.set(key, { a, b, faces: [i], length: Math.hypot(...sub(point(mesh, a), point(mesh, b))) });
    }
  });
  return result;
}
function packedMidpoint(mesh: Mesh, a: number, b: number): Vec3 {
  const first = point(mesh, a), second = point(mesh, b);
  const midpoint: Vec3 = [
    Math.fround((first[0] + second[0]) / 2),
    Math.fround((first[1] + second[1]) / 2),
    Math.fround((first[2] + second[2]) / 2)
  ];
  if (midpoint.some((value) => !Number.isFinite(value))) throw new Error("Mesh midpoint must be finite in float32 storage.");
  return midpoint;
}
function interpolatedVertex(mesh: Mesh, a: number, b: number): number {
  const index = mesh.vertexCount++;
  const position = packedMidpoint(mesh, a, b);
  let interpolatedNormalLength = 0;
  for (const stream of mesh.streams) {
    for (let c = 0; c < stream.size; c += 1) {
      const first = stream.values[a * stream.size + c]!;
      const second = stream.values[b * stream.size + c]!;
      // Handedness is discrete. On a split edge the new corner keeps the first vertex's sign.
      const value = stream.kind === "position" ? position[c]! : stream.kind === "tangent" && c === 3 ? first : (first + second) * 0.5;
      stream.values.push(value);
    }
    if (stream.kind === "normal") {
      const offset = index * 3;
      interpolatedNormalLength = Math.hypot(stream.values[offset]!, stream.values[offset + 1]!, stream.values[offset + 2]!);
      const n = unit([stream.values[offset]!, stream.values[offset + 1]!, stream.values[offset + 2]!]);
      stream.values.splice(offset, 3, ...n);
    }
  }
  // Normalizing a new base normal changes its scale. Scale each interpolated
  // normal delta by the same amount so blending it with that base preserves
  // the normalized direction for any weight, rather than merely copying an
  // incompatible delta onto the normalized normal.
  if (interpolatedNormalLength > 0 && interpolatedNormalLength !== 1) {
    for (const stream of mesh.streams) if (stream.kind === "morph-normal") {
      for (let c = 0; c < 3; c += 1) {
        const offset = index * 3 + c;
        const value = stream.values[offset]! / interpolatedNormalLength;
        if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value))) throw new Error("Interpolated morph normal cannot be represented with the normalized base normal.");
        stream.values[offset] = value;
      }
    }
  }
  return index;
}

function requireDirectionMorphsUnchanged(mesh: Mesh, operation: string): void {
  if (mesh.streams.some((stream) => stream.kind === "morph-normal" || stream.kind === "morph-tangent")) {
    throw new Error(`${operation} cannot preserve morph normal or tangent deltas when base directions change.`);
  }
}
function copyVertex(mesh: Mesh, source: number): number {
  const index = mesh.vertexCount++;
  for (const stream of mesh.streams) for (let c = 0; c < stream.size; c += 1) stream.values.push(stream.values[source * stream.size + c]!);
  return index;
}
function invalidateTangents(mesh: Mesh): void {
  const tangentIndex = mesh.streams.findIndex((stream) => stream.kind === "tangent");
  if (tangentIndex !== -1) mesh.streams.splice(tangentIndex, 1);
}
function recomputeNormals(mesh: Mesh, message = "Vertex normals were regenerated from the output faces."): void {
  let normal = mesh.streams.find((s) => s.kind === "normal");
  if (!normal) {
    normal = { kind: "normal", name: "normal", size: 3, values: [] };
    mesh.streams.push(normal);
  }
  normal.values = new Array<number>(mesh.vertexCount * 3).fill(0);
  for (const face of mesh.faces) {
    const n = faceVector(mesh, face);
    for (const vertex of face.vertices) for (let c = 0; c < 3; c += 1) normal.values[vertex * 3 + c] += n[c]!;
  }
  for (let i = 0; i < mesh.vertexCount; i += 1) {
    const n = unit([normal.values[i * 3]!, normal.values[i * 3 + 1]!, normal.values[i * 3 + 2]!]);
    normal.values.splice(i * 3, 3, ...n);
  }
  mesh.diagnostics.push({ code: "normals-recomputed", message });
}
function finish(mesh: Mesh, compact = false): AuraMeshModifierResult {
  if (compact) {
    const map = new Map<number, number>();
    for (const face of mesh.faces) face.vertices = face.vertices.map((index) => {
      if (!map.has(index)) map.set(index, map.size);
      return map.get(index)!;
    }) as [number, number, number];
    for (const stream of mesh.streams) {
      const result: number[] = [];
      for (const old of map.keys()) for (let c = 0; c < stream.size; c += 1) result.push(stream.values[old * stream.size + c]!);
      stream.values = result;
    }
    mesh.vertexCount = map.size;
  }
  const pack = (values: readonly number[], label: string): Float32Array => {
    const result = Float32Array.from(values);
    if (result.some((value) => !Number.isFinite(value))) throw new Error(`Mesh ${label} must contain finite float32 values.`);
    return result;
  };
  const positions = pack(mesh.streams[0]!.values, "positions");
  const boundsMin: Vec3 = [Infinity, Infinity, Infinity];
  const boundsMax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let c = 0; c < 3; c += 1) {
    boundsMin[c] = Math.min(boundsMin[c]!, positions[i + c]!);
    boundsMax[c] = Math.max(boundsMax[c]!, positions[i + c]!);
  }
  const custom: Record<string, { itemSize: 1 | 2 | 3 | 4; data: Float32Array }> = {};
  for (const s of mesh.streams.filter((s) => s.kind === "custom")) custom[s.name] = { itemSize: s.size as 1 | 2 | 3 | 4, data: pack(s.values, `attribute ${s.name}`) };
  const stream = (kind: Stream["kind"]): Float32Array | undefined => {
    const found = mesh.streams.find((s) => s.kind === kind);
    return found ? pack(found.values, kind) : undefined;
  };
  const groups: { start: number; count: number; materialIndex?: number }[] = [];
  mesh.source.groups?.forEach((original, groupIndex) => {
    const groupCountBefore = groups.length;
    let start = -1;
    for (let i = 0; i <= mesh.faces.length; i += 1) {
      const active = i < mesh.faces.length && mesh.faces[i]!.groups.includes(groupIndex);
      if (active && start < 0) start = i;
      if (!active && start >= 0) { groups.push({ start: start * 3, count: (i - start) * 3, ...(original.materialIndex !== undefined ? { materialIndex: original.materialIndex } : {}) }); start = -1; }
    }
    if (groups.length === groupCountBefore) groups.push({ start: Math.min(original.start, mesh.faces.length * 3), count: 0, ...(original.materialIndex !== undefined ? { materialIndex: original.materialIndex } : {}) });
  });
  let drawRange: { start: number; count: number } | undefined;
  if (mesh.source.drawRange) {
    const start = mesh.faces.findIndex((face) => face.drawn);
    let end = mesh.faces.length - 1;
    while (end >= 0 && !mesh.faces[end]!.drawn) end -= 1;
    drawRange = start < 0 ? { start: 0, count: 0 } : { start: start * 3, count: (end - start + 1) * 3 };
  }
  const indexValues = mesh.faces.flatMap((face) => face.vertices);
  const morphTargets = mesh.source.morphTargets?.map((target, index) => {
    const positions = mesh.streams.find((s) => s.kind === "morph" && s.targetIndex === index);
    const normals = mesh.streams.find((s) => s.kind === "morph-normal" && s.targetIndex === index);
    const tangents = mesh.streams.find((s) => s.kind === "morph-tangent" && s.targetIndex === index);
    if (!positions) throw new Error(`Morph target ${index} lost its position stream.`);
    return {
      ...(target.name !== undefined ? { name: target.name } : {}),
      positions: pack(positions.values, `morph ${index} positions`),
      ...(normals ? { normals: pack(normals.values, `morph ${index} normals`) } : {}),
      ...(tangents ? { tangents: pack(tangents.values, `morph ${index} tangents`) } : {})
    };
  });
  mesh.diagnostics.push({ code: "indices-rebuilt", message: compact ? "Indices and vertex order were rebuilt and unused vertices removed." : "The triangle index buffer was copied; non-indexed input becomes indexed." });
  mesh.diagnostics.push({ code: "bounds-recomputed", message: "Bounds were recalculated from the output base positions; morph extents are not included." });
  const normals = stream("normal"), tangents = stream("tangent"), uvs = stream("uv"), uv1s = stream("uv1"), colors = stream("color");
  let maxIndex = 0;
  for (const index of indexValues) maxIndex = Math.max(maxIndex, index);
  const geometry: AuraCustomGeometrySpec = {
    kind: "aura-custom-geometry", positions,
    ...(normals ? { normals } : {}),
    ...(tangents ? { tangents } : {}),
    ...(uvs ? { uvs } : {}),
    ...(uv1s ? { uv1s } : {}),
    ...(colors ? { colors } : {}),
    indices: maxIndex > 65535 ? Uint32Array.from(indexValues) : Uint16Array.from(indexValues),
    ...(Object.keys(custom).length ? { attributes: custom } : {}),
    ...(mesh.source.groups ? { groups } : {}),
    ...(drawRange ? { drawRange } : {}),
    ...(morphTargets ? { morphTargets } : {}),
    bounds: { min: boundsMin as AuraRootVec3, max: boundsMax as AuraRootVec3 },
    ...(mesh.source.topology ? { topology: mesh.source.topology } : {}),
    ...(mesh.source.dynamic ? { dynamic: true } : {})
  };
  return { geometry, diagnostics: mesh.diagnostics, stats: { inputVertices: mesh.inputVertices, outputVertices: mesh.vertexCount, inputTriangles: mesh.inputTriangles, outputTriangles: mesh.faces.length } };
}

/**
 * Collapse short topologically valid edges without crossing material or draw boundaries: the two ends of an
 * edge merge at their midpoint, shortest edge first, until `targetTriangleCount` is reached or no safe merge
 * is left. A merge is skipped when it would flip or flatten a face or pinch an open border, so the result can
 * stay above the target; a `"target-unreachable"` or `"operation-limit"` diagnostic says so. Attributes at
 * merged points are averaged, normals are recomputed, and authored base tangents are cleared. Every merge
 * rescans the whole mesh, so time grows with the square of the triangle count: keep inputs to a few
 * thousand triangles and run it at load time.
 *
 * @example
 * import { simplifyAuraMesh } from "@aura3d/engine/geometry-tools";
 * import { heightfieldGeometry } from "@aura3d/engine/procedural";
 *
 * const terrain = heightfieldGeometry({ heightAt: (x) => Math.sin(x) * 0.3, size: 8, segments: 8 }); // 128 triangles
 * const { geometry, stats, diagnostics } = simplifyAuraMesh(terrain, { targetTriangleCount: 40 });
 * console.log(stats.outputTriangles); // 40
 * const reachedTarget = !diagnostics.some((note) => note.code === "target-unreachable" || note.code === "operation-limit");
 */
export function simplifyAuraMesh(source: AuraCustomGeometrySpec, options: AuraMeshSimplifyOptions): AuraMeshModifierResult {
  const mesh = readMesh(source);
  if (!Number.isInteger(options.targetTriangleCount) || options.targetTriangleCount < 0) throw new Error("targetTriangleCount must be a non-negative integer.");
  if (options.maxEdgeLength !== undefined && (!Number.isFinite(options.maxEdgeLength) || options.maxEdgeLength <= 0)) throw new Error("maxEdgeLength must be positive and finite.");
  const limit = options.maxOperations ?? 10000;
  if (!Number.isInteger(limit) || limit < 0 || limit > 100000) throw new Error("maxOperations must be an integer between 0 and 100000.");
  let operations = 0;
  while (mesh.faces.length > options.targetTriangleCount && operations < limit) {
    const allEdges = [...edges(mesh).values()];
    const boundaryDegree = new Map<number, number>();
    const nonManifold = new Set<number>();
    for (const edge of allEdges) {
      if (edge.faces.length === 1) {
        boundaryDegree.set(edge.a, (boundaryDegree.get(edge.a) ?? 0) + 1);
        boundaryDegree.set(edge.b, (boundaryDegree.get(edge.b) ?? 0) + 1);
      } else if (edge.faces.length > 2) {
        nonManifold.add(edge.a); nonManifold.add(edge.b);
      }
    }
    const candidates = allEdges.filter((edge) => edge.faces.length <= 2 && edge.length <= (options.maxEdgeLength ?? Infinity))
      .sort((a, b) => a.length - b.length || a.a - b.a || a.b - b.b);
    let collapsed = false;
    for (const edge of candidates) {
      if (nonManifold.has(edge.a) || nonManifold.has(edge.b)) continue;
      const boundaryA = boundaryDegree.get(edge.a) ?? 0, boundaryB = boundaryDegree.get(edge.b) ?? 0;
      if (options.lockBoundary && (boundaryA > 0 || boundaryB > 0)) continue;
      // Collapsing an interior chord joining boundary vertices pinches or joins
      // boundary loops even when the ordinary common-neighbor test passes.
      if ((edge.faces.length === 2 && boundaryA > 0 && boundaryB > 0) ||
          (edge.faces.length === 1 && (boundaryA !== 2 || boundaryB !== 2))) continue;
      const touched = mesh.faces.filter((face) => face.vertices.includes(edge.a) || face.vertices.includes(edge.b));
      const signature = (face: Face): string => `${face.groups.join(",")}:${face.drawn}`;
      if (new Set(touched.map(signature)).size > 1) continue;
      const na = new Set<number>(); const nb = new Set<number>();
      for (const face of touched) for (const v of face.vertices) {
        if (face.vertices.includes(edge.a) && v !== edge.a && v !== edge.b) na.add(v);
        if (face.vertices.includes(edge.b) && v !== edge.a && v !== edge.b) nb.add(v);
      }
      const common = [...na].filter((v) => nb.has(v)).length;
      if (common !== edge.faces.length) continue;
      const remaining = mesh.faces.length - edge.faces.length;
      if (remaining < options.targetTriangleCount || remaining < 1) continue;
      // Do not introduce inverted, flattened or duplicated surviving faces.
      const midpointPosition = packedMidpoint(mesh, edge.a, edge.b);
      const unique = new Set<string>();
      let valid = true;
      for (const face of mesh.faces) {
        if (face.vertices.includes(edge.a) && face.vertices.includes(edge.b)) continue;
        const replacement = face.vertices.map((v) => v === edge.a || v === edge.b ? -1 : v);
        const key = [...replacement].sort((x, y) => x - y).join(":");
        if (unique.has(key)) { valid = false; break; }
        unique.add(key);
        if (!replacement.includes(-1)) continue;
        const originalNormal = faceVector(mesh, face);
        const vertices = replacement.map((v) => v === -1 ? midpointPosition : point(mesh, v));
        const newNormal = cross(sub(vertices[1]!, vertices[0]!), sub(vertices[2]!, vertices[0]!));
        const oldLength = Math.hypot(...originalNormal); const newLength = Math.hypot(...newNormal);
        if (oldLength > 0 && (newLength === 0 || dot(originalNormal, newNormal) <= oldLength * newLength * 1e-9)) { valid = false; break; }
      }
      if (!valid) continue;
      requireDirectionMorphsUnchanged(mesh, "Mesh simplification");
      const midpoint = interpolatedVertex(mesh, edge.a, edge.b);
      const next = mesh.faces.filter((face) => !(face.vertices.includes(edge.a) && face.vertices.includes(edge.b)));
      for (const face of next) face.vertices = face.vertices.map((v) => v === edge.a || v === edge.b ? midpoint : v) as [number, number, number];
      mesh.faces = next;
      operations += 1;
      collapsed = true;
      break;
    }
    if (!collapsed) break;
  }
  if (operations) {
    mesh.diagnostics.push({ code: "topology-reduced", message: `Collapsed ${operations} edges; input triangles and geometric detail were removed.` });
    mesh.diagnostics.push({ code: "attributes-interpolated", message: "Collapsed-edge positions, attributes and morphs were averaged; discrete attributes may require repair." });
    invalidateTangents(mesh);
    recomputeNormals(mesh);
  }
  if (mesh.faces.length > options.targetTriangleCount) mesh.diagnostics.push({ code: operations >= limit ? "operation-limit" : "target-unreachable", message: `Stopped at ${mesh.faces.length} triangles without crossing topology or material boundaries.` });
  return finish(mesh, true);
}

/**
 * Split vertex fans at edges whose adjacent faces differ by more than `creaseAngle` (radians, `0` to pi), so
 * each side of a sharp edge gets its own vertices and normal. Faces in different material groups, or on
 * different sides of the draw range, are always separated, and all normals are recomputed. A box with shared
 * corners goes from 8 to 24 vertices at a 30 degree threshold. Authored base tangents are cleared when
 * normals are regenerated. Throws when the geometry has morph normal or tangent deltas.
 *
 * @example
 * import { splitAuraMeshEdges, type AuraCustomGeometrySpec } from "@aura3d/engine/geometry-tools";
 *
 * // Two faces of a box that share the edge between vertices 1 and 2.
 * const corner: AuraCustomGeometrySpec = {
 *   kind: "aura-custom-geometry",
 *   positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, -1, 1, 1, -1],
 *   indices: [0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2]
 * };
 * const { geometry, stats } = splitAuraMeshEdges(corner, { creaseAngle: Math.PI / 6 });
 * console.log(stats.outputVertices); // 8: vertices 1 and 2 now exist once per face
 */
export function splitAuraMeshEdges(source: AuraCustomGeometrySpec, options: AuraMeshEdgeSplitOptions): AuraMeshModifierResult {
  if (!Number.isFinite(options.creaseAngle) || options.creaseAngle < 0 || options.creaseAngle > Math.PI) throw new Error("creaseAngle must be between 0 and pi.");
  const mesh = readMesh(source);
  requireDirectionMorphsUnchanged(mesh, "Mesh edge splitting");
  const edgeMap = edges(mesh);
  const originalCount = mesh.vertexCount;
  const normals = mesh.faces.map((face) => unit(faceVector(mesh, face)));
  const facesByVertex: number[][] = Array.from({ length: originalCount }, () => []);
  mesh.faces.forEach((face, i) => { for (const vertex of new Set(face.vertices)) facesByVertex[vertex]!.push(i); });
  const edgesByVertex: Array<Array<{ a: number; b: number; faces: number[] }>> = Array.from({ length: originalCount }, () => []);
  for (const edge of edgeMap.values()) { edgesByVertex[edge.a]!.push(edge); edgesByVertex[edge.b]!.push(edge); }
  for (let vertex = 0; vertex < originalCount; vertex += 1) {
    const incident = facesByVertex[vertex]!;
    if (incident.length < 2) continue;
    const parent = new Map(incident.map((i) => [i, i]));
    const root = (i: number): number => { while (parent.get(i)! !== i) i = parent.get(i)!; return i; };
    for (const edge of edgesByVertex[vertex]!) {
      if (edge.faces.length !== 2) continue;
      const [a, b] = edge.faces;
      const first = mesh.faces[a]!; const second = mesh.faces[b]!;
      if (first.groups.join(",") !== second.groups.join(",") || first.drawn !== second.drawn) continue;
      if (Math.hypot(...normals[a]!) === 0 || Math.hypot(...normals[b]!) === 0) continue;
      if (dot(normals[a]!, normals[b]!) + 1e-12 >= Math.cos(options.creaseAngle)) parent.set(root(b!), root(a!));
    }
    const remap = new Map<number, number>();
    for (const faceIndex of incident) {
      const key = root(faceIndex);
      if (!remap.has(key)) remap.set(key, remap.size === 0 ? vertex : copyVertex(mesh, vertex));
      const face = mesh.faces[faceIndex]!;
      face.vertices = face.vertices.map((v) => v === vertex ? remap.get(key)! : v) as [number, number, number];
    }
  }
  if (mesh.vertexCount > originalCount) mesh.diagnostics.push({ code: "vertices-split", message: "Vertices were duplicated to separate crease, material or draw boundaries." });
  invalidateTangents(mesh);
  recomputeNormals(mesh);
  return finish(mesh, true);
}

/**
 * Bisect the longest edge and every incident face, preserving a watertight index topology, and repeat until
 * no edge is longer than `maxEdgeLength`. New vertices get the average of the two ends for every attribute,
 * and a mesh without normals is given them when the first edge is split. Throws if the result would exceed
 * `maxTriangles` (default 100,000); reaching `maxOperations` returns the mesh so far with an
 * `"operation-limit"` diagnostic. Every split rescans all edges, so time grows with the square of the output
 * size: keep outputs to a few thousand triangles.
 *
 * @example
 * import { tessellateAuraMesh, type AuraCustomGeometrySpec } from "@aura3d/engine/geometry-tools";
 *
 * const quad: AuraCustomGeometrySpec = {
 *   kind: "aura-custom-geometry",
 *   positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
 *   indices: [0, 1, 2, 0, 2, 3]
 * };
 * const { geometry, stats } = tessellateAuraMesh(quad, { maxEdgeLength: 0.6 });
 * console.log(stats.outputVertices, stats.outputTriangles); // 13 16, with every edge 0.5 long or shorter
 */
export function tessellateAuraMesh(source: AuraCustomGeometrySpec, options: AuraMeshTessellateOptions): AuraMeshModifierResult {
  if (!Number.isFinite(options.maxEdgeLength) || options.maxEdgeLength <= 0) throw new Error("maxEdgeLength must be positive and finite.");
  const maxTriangles = options.maxTriangles ?? 100000;
  const limit = options.maxOperations ?? 10000;
  if (!Number.isInteger(maxTriangles) || maxTriangles < 1 || maxTriangles > 1000000) throw new Error("maxTriangles must be an integer between 1 and 1000000.");
  if (!Number.isInteger(limit) || limit < 0 || limit > 100000) throw new Error("maxOperations must be an integer between 0 and 100000.");
  const mesh = readMesh(source);
  if (mesh.faces.length > maxTriangles) throw new Error("Input exceeds maxTriangles.");
  let operations = 0;
  while (operations < limit) {
    const edge = [...edges(mesh).values()].filter((candidate) => candidate.length > options.maxEdgeLength)
      .sort((a, b) => b.length - a.length || a.a - b.a || a.b - b.b)[0];
    if (!edge) break;
    if (mesh.faces.length + edge.faces.length > maxTriangles) throw new Error("Tessellation would exceed maxTriangles.");
    const midpointPosition = packedMidpoint(mesh, edge.a, edge.b);
    const a = point(mesh, edge.a), b = point(mesh, edge.b);
    if (midpointPosition.every((value, axis) => value === a[axis]) || midpointPosition.every((value, axis) => value === b[axis])) {
      throw new Error("Tessellation midpoint cannot be represented distinctly in float32 storage.");
    }
    for (const faceIndex of edge.faces) {
      const face = mesh.faces[faceIndex]!;
      const vertices = face.vertices;
      const side = vertices.findIndex((vertex, i) => edgeKey(vertex, vertices[(i + 1) % 3]!) === edgeKey(edge.a, edge.b));
      const first = point(mesh, vertices[side]!);
      const second = point(mesh, vertices[(side + 1) % 3]!);
      const third = point(mesh, vertices[(side + 2) % 3]!);
      const originalNormal = faceVector(mesh, face);
      if (Math.hypot(...originalNormal) > 0) {
        const firstNormal = cross(sub(midpointPosition, first), sub(third, first));
        const secondNormal = cross(sub(second, midpointPosition), sub(third, midpointPosition));
        if (dot(originalNormal, firstNormal) <= 0 || dot(originalNormal, secondNormal) <= 0) {
          throw new Error("Tessellation midpoint would produce a degenerate or inverted float32 triangle.");
        }
      }
    }
    if (!mesh.streams.some((stream) => stream.kind === "normal")) {
      // Generating normals after subdivision would reweight the incident
      // faces at existing vertices. Capture the source smoothing first.
      recomputeNormals(mesh, "Missing normals were generated from the source faces before subdivision and interpolated for new vertices.");
    }
    const midpoint = interpolatedVertex(mesh, edge.a, edge.b);
    const next: Face[] = [];
    for (const face of mesh.faces) {
      const vertices = face.vertices;
      let side = -1;
      for (let i = 0; i < 3; i += 1) if (edgeKey(vertices[i]!, vertices[(i + 1) % 3]!) === edgeKey(edge.a, edge.b)) { side = i; break; }
      if (side < 0) { next.push(face); continue; }
      const a = vertices[side]!; const b = vertices[(side + 1) % 3]!; const c = vertices[(side + 2) % 3]!;
      next.push({ ...face, vertices: [a, midpoint, c] }, { ...face, vertices: [midpoint, b, c] });
    }
    mesh.faces = next;
    operations += 1;
  }
  if (operations) {
    mesh.diagnostics.push({ code: "topology-subdivided", message: `Bisected ${operations} edges and their incident faces.` });
    mesh.diagnostics.push({ code: "attributes-interpolated", message: "New edge vertices use linear attribute and morph interpolation; discrete attributes may require repair." });
  }
  if ([...edges(mesh).values()].some((edge) => edge.length > options.maxEdgeLength)) mesh.diagnostics.push({ code: "operation-limit", message: "The operation limit was reached before every edge met maxEdgeLength." });
  return finish(mesh, true);
}

function vector(value: AuraCurveVector): Vec3 {
  const v = Array.isArray(value) ? value : [(value as { x: number }).x, (value as { y: number }).y, (value as { z: number }).z];
  if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new Error("Curve points and tangents must be finite 3D vectors.");
  return [v[0]!, v[1]!, v[2]!];
}

function curveTangent(curve: AuraMeshCurve, t: number, closed = false): Vec3 {
  const lower = closed && t < 1e-4 ? 1 + t - 1e-4 : Math.max(0, t - 1e-4);
  const upper = closed && t > 1 - 1e-4 ? t + 1e-4 - 1 : Math.min(1, t + 1e-4);
  const tangent = unit(curve.getTangent ? vector(curve.getTangent(t)) : sub(vector(curve.getPoint(upper)), vector(curve.getPoint(lower))));
  if (Math.hypot(...tangent) === 0) throw new Error("Curve has a zero tangent at a sampled vertex.");
  return tangent;
}

function projectedCurveNormal(up: Vec3, tangent: Vec3): Vec3 {
  const project = (v: Vec3): Vec3 => {
    const along = dot(v, tangent);
    return sub(v, [tangent[0] * along, tangent[1] * along, tangent[2] * along]);
  };
  const normal = project(up);
  if (Math.hypot(...normal) >= 1e-12 * Math.hypot(...up)) return unit(normal);
  return unit(project(Math.abs(tangent[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1]));
}

function rotateCurveFrame(normal: Vector3, from: Vector3, to: Vector3): Vector3 {
  const axis = from.cross(to);
  const cosine = from.dot(to);
  if (axis.length() < 1e-12) {
    if (cosine < 0) throw new Error("Curve flow cannot transport a frame across a tangent reversal.");
    return normal;
  }
  return normal.rotateByQuaternion(Quaternion.fromAxisAngle(axis.normalize(), Math.atan2(axis.length(), cosine)));
}

function curveFlowFrames(curve: AuraMeshCurve, up: Vec3, closed: boolean, segments: number) {
  if (!Number.isInteger(segments) || segments < 2 || segments > 4096) throw new Error("Curve flow segments must be between 2 and 4096.");
  const tangents = Array.from({ length: segments + 1 }, (_, i) => new Vector3(...curveTangent(curve, i / segments, closed)));
  const first = tangents[0]!;
  if (closed && (!new Vector3(...vector(curve.getPoint(0))).equals(new Vector3(...vector(curve.getPoint(1))), 1e-8) ||
    !first.equals(tangents[segments]!, 1e-8))) {
    throw new Error("Closed curve flow requires matching endpoint positions and tangents.");
  }
  const normals = [new Vector3(...projectedCurveNormal(up, first.toArray()))];
  for (let i = 1; i <= segments; i++) normals.push(rotateCurveFrame(normals[i - 1]!, tangents[i - 1]!, tangents[i]!));
  let correction = 0;
  if (closed) {
    const last = normals[segments]!, start = normals[0]!;
    correction = Math.atan2(first.dot(last.cross(start)), last.dot(start));
  }
  return (t: number, tangent: Vec3): Vec3 => {
    const i = Math.min(segments, Math.floor(t * segments));
    const to = new Vector3(...tangent);
    const normal = rotateCurveFrame(normals[i]!, tangents[i]!, to);
    return (closed ? normal.rotateByQuaternion(Quaternion.fromAxisAngle(to, correction * t)) : normal).toArray();
  };
}

/**
 * Bend the input longitudinal axis along a sampled curve: each vertex's coordinate on `axis` (default `"z"`)
 * picks a position along the curve, from `t = 0` at the low end of `range` to `t = 1` at the high end, and
 * its other two coordinates are carried sideways in a frame built from the curve direction and `up`. Curve
 * parameters are clamped to [0,1] by default. For CPU curve flow, pass `flow` and supply each instance's
 * own curve and phase on each update. Closed flow wraps and distributes residual roll around the loop.
 * Give the mesh enough segments along its length to bend smoothly. Authored tangent frames follow
 * the local deformation, including longitudinal scaling. Without tangents, normals rotate with the curve
 * frame. Throws when the mesh has no length on `axis` or the curve direction is zero at a vertex.
 *
 * @example
 * import { geometry, material } from "@aura3d/engine";
 * import { deformAuraMeshAlongCurve } from "@aura3d/engine/geometry-tools";
 * import { sweepGeometry } from "@aura3d/engine/procedural";
 *
 * // A straight 6-unit bar along Z, cut into 24 segments so it can bend.
 * const bar = sweepGeometry({ path: [[0, 0, 0], [0, 0, 6]], steps: 24, radius: 0.1 });
 * // Bend it into a quarter circle of radius 4 that turns toward +X.
 * const { geometry: bent } = deformAuraMeshAlongCurve(bar, {
 *   curve: { getPoint: (t) => [4 - Math.cos((t * Math.PI) / 2) * 4, 0, Math.sin((t * Math.PI) / 2) * 4] }
 * });
 * const handrail = geometry.custom(bent, { material: material.metal({ color: "#9aa0a6" }) });
 */
export function deformAuraMeshAlongCurve(source: AuraCustomGeometrySpec, options: AuraMeshDeformOptions): AuraMeshModifierResult {
  const mesh = readMesh(source);
  const axis = options.axis ?? "z";
  if (axis !== "x" && axis !== "y" && axis !== "z") throw new Error("axis must be x, y or z.");
  if (options.morphMode !== undefined && options.morphMode !== "absolute" && options.morphMode !== "relative") throw new Error("morphMode must be absolute or relative.");
  requireDirectionMorphsUnchanged(mesh, "Curve deformation");
  const axisIndex = axis === "x" ? 0 : axis === "y" ? 1 : 2;
  const position = mesh.streams[0]!.values;
  let sourceMin = Infinity;
  let sourceMax = -Infinity;
  for (let i = 0; i < mesh.vertexCount; i += 1) {
    sourceMin = Math.min(sourceMin, position[i * 3 + axisIndex]!);
    sourceMax = Math.max(sourceMax, position[i * 3 + axisIndex]!);
  }
  const min = options.range?.[0] ?? sourceMin;
  const max = options.range?.[1] ?? sourceMax;
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) throw new Error("Curve deformation needs a finite non-zero input range.");
  const up = vector(options.up ?? [0, 1, 0]);
  if (Math.hypot(...up) === 0) throw new Error("Curve deformation up vector must be nonzero.");
  const inputPhase = options.flow?.phase ?? 0;
  if (!Number.isFinite(inputPhase)) throw new Error("Curve flow phase must be finite.");
  const closed = options.flow?.closed ?? false;
  const phase = closed ? inputPhase % 1 : inputPhase;
  const frameNormal = options.flow ? curveFlowFrames(options.curve, up, closed, options.flow.segments ?? 128) : undefined;
  const parameter = (p: Vec3): number => (p[axisIndex] - min) / (max - min);
  const clampParameter = (t: number): number => Math.max(0, Math.min(1, t));
  const mapAt = (p: Vec3, sourceT: number): { p: Vec3; normal: Vec3; binormal: Vec3; tangent: Vec3 } => {
    const shifted = sourceT + phase;
    const t = closed ? shifted - Math.floor(shifted) : clampParameter(shifted);
    const origin = vector(options.curve.getPoint(t));
    const tangent = curveTangent(options.curve, t, closed);
    const normal = frameNormal ? frameNormal(t, tangent) : projectedCurveNormal(up, tangent);
    const first = axis === "z" ? unit(cross(normal, tangent)) : normal;
    const second = axis === "z" ? normal : axis === "x" ? unit(cross(tangent, normal)) : unit(cross(normal, tangent));
    const a = axis === "x" ? p[1] : p[0];
    const b = axis === "z" ? p[1] : p[2];
    return { p: [origin[0] + first[0] * a + second[0] * b, origin[1] + first[1] * a + second[1] * b, origin[2] + first[2] * a + second[2] * b], normal: first, binormal: second, tangent };
  };
  const map = (p: Vec3) => mapAt(p, parameter(p));
  const bases = Array.from({ length: mesh.vertexCount }, (_, i): Vec3 => [position[i * 3]!, position[i * 3 + 1]!, position[i * 3 + 2]!]);
  const mapped = bases.map(map);
  const hasTangents = mesh.streams.some(({ kind }) => kind === "tangent");
  const longitudinal = hasTangents ? bases.map((base): Vec3 => {
    const t = parameter(base);
    if (!closed && (t + phase < 0 || t + phase > 1)) return [0, 0, 0];
    const lower = closed ? t - 1e-4 : Math.max(t - 1e-4, -phase);
    const upper = closed ? t + 1e-4 : Math.min(t + 1e-4, 1 - phase);
    const distance = (upper - lower) * (max - min);
    return sub(mapAt(base, upper).p, mapAt(base, lower).p).map((component) => component / distance) as Vec3;
  }) : undefined;
  for (let i = 0; i < mesh.vertexCount; i += 1) position.splice(i * 3, 3, ...mapped[i]!.p);
  for (const stream of mesh.streams.filter((s) => s.kind === "normal" || s.kind === "tangent")) {
    for (let i = 0; i < mesh.vertexCount; i += 1) {
      const offset = i * stream.size;
      const direction: Vec3 = [stream.values[offset]!, stream.values[offset + 1]!, stream.values[offset + 2]!];
      const a = axis === "x" ? direction[1] : direction[0];
      const b = axis === "z" ? direction[1] : direction[2];
      const along = direction[axisIndex];
      const frame = mapped[i]!;
      const stretch = longitudinal?.[i];
      let first = frame.normal, second = frame.binormal, third = frame.tangent;
      let normalSign = 1;
      if (stretch) {
        const orientation = dot(stretch, frame.tangent);
        if (stream.kind === "tangent") {
          third = stretch;
          if (orientation < 0) stream.values[offset + 3]! *= -1;
        } else if (orientation !== 0) {
          // Inverse-transpose of the position differential, up to a positive scale.
          normalSign = Math.sign(dot(cross(first, second), stretch));
          [first, second, third] = [cross(second, stretch), cross(stretch, first), cross(first, second)];
        }
      }
      const transformed = unit([0, 1, 2].map((c) => normalSign * (first[c]! * a + second[c]! * b + third[c]! * along)) as Vec3);
      stream.values.splice(offset, 3, ...transformed);
    }
    if (stream.kind === "normal") mesh.diagnostics.push({ code: "normals-approximated", message: hasTangents
      ? "Normals follow the sampled deformation differential where it is invertible."
      : "Normals follow the local curve frame; curvature and longitudinal scaling are not included in the normal transform." });
  }
  for (const morph of mesh.streams.filter((s) => s.kind === "morph")) {
    for (let i = 0; i < mesh.vertexCount; i += 1) {
      const v: Vec3 = [morph.values[i * 3]!, morph.values[i * 3 + 1]!, morph.values[i * 3 + 2]!];
      const relative = options.morphMode !== "absolute";
      const absolute: Vec3 = relative ? [v[0] + bases[i]![0], v[1] + bases[i]![1], v[2] + bases[i]![2]] : v;
      const transformed = map(absolute).p;
      if (relative) for (let c = 0; c < 3; c += 1) transformed[c] -= mapped[i]!.p[c]!;
      morph.values.splice(i * 3, 3, ...transformed);
    }
  }
  mesh.diagnostics.push({
    code: "shape-deformed",
    message: closed ? "Base and morph positions were mapped around the closed curve." : "Base and morph positions were mapped along the curve; samples outside the curve domain were clamped."
  });
  return finish(mesh);
}
