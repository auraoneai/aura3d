/**
 * Spec-level geometry helpers for the public `geometry` namespace: the
 * transform shorthands, centring, tangents, point lists, groups, draw range
 * and bounding sphere. Each one takes an `AuraCustomGeometrySpec` and returns
 * a new spec; the input is never changed.
 */

import {
  applyAuraGeometryMatrix4,
  computeAuraGeometryBounds,
  computeAuraGeometryNormals,
  defineAuraCustomGeometry,
  normalizeGeometryAttributes,
  type AuraCustomGeometrySpec,
  type AuraRootVec3
} from "../RootGeometry.js";

function invalid(field: string, message: string): Error {
  return Object.assign(new Error(message), { code: "AURA_GEOMETRY_INVALID", field });
}

function finite(value: number, field: string): number {
  if (!Number.isFinite(value)) throw invalid(field, `Aura3D geometry ${field} must be a finite number.`);
  return value;
}

/** Move every vertex by an offset. */
export function translateAuraGeometry(spec: AuraCustomGeometrySpec, offset: AuraRootVec3): AuraCustomGeometrySpec {
  const [x, y, z] = [finite(offset[0], "offset[0]"), finite(offset[1], "offset[1]"), finite(offset[2], "offset[2]")];
  return applyAuraGeometryMatrix4(spec, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
}

/** Scale every vertex about the origin by one factor or by a factor per axis. */
export function scaleAuraGeometry(spec: AuraCustomGeometrySpec, factor: number | AuraRootVec3): AuraCustomGeometrySpec {
  const [x, y, z] = typeof factor === "number" ? [factor, factor, factor] : factor;
  return applyAuraGeometryMatrix4(spec, [finite(x, "factor[0]"), 0, 0, 0, 0, finite(y, "factor[1]"), 0, 0, 0, 0, finite(z, "factor[2]"), 0, 0, 0, 0, 1]);
}

/** Rotate every vertex about a principal axis by `angle` radians (right-handed). */
export function rotateAuraGeometry(spec: AuraCustomGeometrySpec, axis: "x" | "y" | "z", angle: number): AuraCustomGeometrySpec {
  const c = Math.cos(finite(angle, "angle")), s = Math.sin(angle);
  if (axis === "x") return applyAuraGeometryMatrix4(spec, [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
  if (axis === "y") return applyAuraGeometryMatrix4(spec, [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
  if (axis === "z") return applyAuraGeometryMatrix4(spec, [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  throw invalid("axis", 'Aura3D geometry.rotate axis must be "x", "y" or "z".');
}

/** Move the geometry so the middle of its bounding box is at the origin. */
export function centerAuraGeometry(spec: AuraCustomGeometrySpec): AuraCustomGeometrySpec {
  const { min, max } = computeAuraGeometryBounds({ positions: spec.positions });
  return translateAuraGeometry(spec, [-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, -(min[2] + max[2]) / 2]);
}

/** Bounding sphere for static vertices or the full relative morph envelope. */
export function computeAuraGeometryBoundingSphere(spec: Pick<AuraCustomGeometrySpec, "positions" | "morphTargets">): { readonly center: AuraRootVec3; readonly radius: number } {
  const positions = normalizeGeometryAttributes({ positions: spec.positions }).positions;
  const { min, max } = computeAuraGeometryBounds({ positions, morphTargets: spec.morphTargets });
  const center: AuraRootVec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  if (spec.morphTargets?.some((target) => target.positions.some((value) => value !== 0))) {
    return { center, radius: Math.hypot(max[0] - center[0], max[1] - center[1], max[2] - center[2]) };
  }
  let radiusSq = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const dx = positions[i]! - center[0], dy = positions[i + 1]! - center[1], dz = positions[i + 2]! - center[2];
    radiusSq = Math.max(radiusSq, dx * dx + dy * dy + dz * dz);
  }
  return { center, radius: Math.sqrt(radiusSq) };
}

/**
 * Per-vertex tangents (xyz plus a handedness sign in w) from positions,
 * normals and UVs. Normals are computed when the spec has none. Each
 * triangle's UV gradient gives a tangent and a bitangent; they are summed per
 * vertex, the tangent is made orthogonal to the normal, and w is -1 where the
 * UV mapping is mirrored.
 */
export function computeAuraGeometryTangents(spec: AuraCustomGeometrySpec): Float32Array {
  if ((spec.topology ?? "triangles") !== "triangles") throw invalid("topology", "Aura3D geometry.computeTangents requires triangle topology.");
  const normalized = normalizeGeometryAttributes(spec);
  if (!normalized.uvs) throw invalid("uvs", "Aura3D geometry.computeTangents requires uvs.");
  const positions = normalized.positions;
  const uvs = normalized.uvs;
  const normals = normalized.normals ?? computeAuraGeometryNormals({ positions, indices: normalized.indices });
  const count = normalized.vertexCount;
  const tan = new Float64Array(count * 3);
  const bitan = new Float64Array(count * 3);
  const elements = normalized.indices ? normalized.indices.length : count;
  const at = (element: number): number => normalized.indices ? normalized.indices[element]! : element;
  for (let i = 0; i + 2 < elements; i += 3) {
    const a = at(i), b = at(i + 1), c = at(i + 2);
    const x1 = positions[b * 3]! - positions[a * 3]!, y1 = positions[b * 3 + 1]! - positions[a * 3 + 1]!, z1 = positions[b * 3 + 2]! - positions[a * 3 + 2]!;
    const x2 = positions[c * 3]! - positions[a * 3]!, y2 = positions[c * 3 + 1]! - positions[a * 3 + 1]!, z2 = positions[c * 3 + 2]! - positions[a * 3 + 2]!;
    const s1 = uvs[b * 2]! - uvs[a * 2]!, t1 = uvs[b * 2 + 1]! - uvs[a * 2 + 1]!;
    const s2 = uvs[c * 2]! - uvs[a * 2]!, t2 = uvs[c * 2 + 1]! - uvs[a * 2 + 1]!;
    const determinant = s1 * t2 - s2 * t1;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-20) continue;
    const r = 1 / determinant;
    const tx = (t2 * x1 - t1 * x2) * r, ty = (t2 * y1 - t1 * y2) * r, tz = (t2 * z1 - t1 * z2) * r;
    const bx = (s1 * x2 - s2 * x1) * r, by = (s1 * y2 - s2 * y1) * r, bz = (s1 * z2 - s2 * z1) * r;
    for (const vertex of [a, b, c]) {
      tan[vertex * 3]! += tx; tan[vertex * 3 + 1]! += ty; tan[vertex * 3 + 2]! += tz;
      bitan[vertex * 3]! += bx; bitan[vertex * 3 + 1]! += by; bitan[vertex * 3 + 2]! += bz;
    }
  }
  const tangents = new Float32Array(count * 4);
  for (let vertex = 0; vertex < count; vertex += 1) {
    const nx = normals[vertex * 3]!, ny = normals[vertex * 3 + 1]!, nz = normals[vertex * 3 + 2]!;
    let tx = tan[vertex * 3]!, ty = tan[vertex * 3 + 1]!, tz = tan[vertex * 3 + 2]!;
    const dot = nx * tx + ny * ty + nz * tz;
    tx -= nx * dot; ty -= ny * dot; tz -= nz * dot;
    let length = Math.hypot(tx, ty, tz);
    if (!(length > 1e-12)) {
      // No usable UV gradient at this vertex: any unit vector orthogonal to the normal.
      const axis: AuraRootVec3 = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const d = nx * axis[0] + ny * axis[1] + nz * axis[2];
      tx = axis[0] - nx * d; ty = axis[1] - ny * d; tz = axis[2] - nz * d;
      length = Math.hypot(tx, ty, tz) || 1;
    }
    tx /= length; ty /= length; tz /= length;
    const cx = ny * tz - nz * ty, cy = nz * tx - nx * tz, cz = nx * ty - ny * tx;
    const handed = cx * bitan[vertex * 3]! + cy * bitan[vertex * 3 + 1]! + cz * bitan[vertex * 3 + 2]! < 0 ? -1 : 1;
    tangents.set([tx, ty, tz, handed], vertex * 4);
  }
  return tangents;
}

/**
 * A geometry from a list of points (`[x, y]` or `[x, y, z]`), one vertex per
 * point and no index. The default topology is `"points"`; pass `"lines"` for
 * consecutive point pairs as segments.
 */
export function auraGeometryFromPoints(points: readonly (readonly number[])[], options: { readonly topology?: "points" | "lines" | "triangles" } = {}): AuraCustomGeometrySpec {
  if (points.length === 0) throw invalid("points", "Aura3D geometry.fromPoints requires at least one point.");
  const positions = new Float32Array(points.length * 3);
  points.forEach((point, index) => {
    const x = point[0], y = point[1], z = point[2] ?? 0;
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw invalid(`points[${index}]`, `Aura3D geometry.fromPoints point ${index} must have finite x and y (z defaults to 0).`);
    }
    positions.set([x, y, z], index * 3);
  });
  return defineAuraCustomGeometry({ positions, indices: [], topology: options.topology ?? "points" });
}

function elementCount(spec: AuraCustomGeometrySpec): number {
  const normalized = normalizeGeometryAttributes(spec);
  return normalized.indices ? normalized.indices.length : normalized.vertexCount;
}

/** Changing the number of indices invalidates material slots. Preserve only the surviving draw interval. */
export function setAuraGeometryIndex(spec: AuraCustomGeometrySpec, indices: AuraCustomGeometrySpec["indices"] | null): AuraCustomGeometrySpec {
  const next = indices ?? [];
  const source = spec.indices.length === next.length ? spec : clearAuraGeometryGroups(spec);
  const result = defineAuraCustomGeometry({ ...source, indices: next });
  return result.drawRange ? setAuraGeometryDrawRange(result, result.drawRange.start, result.drawRange.count) : result;
}

/** Append a material group: `count` indices (or vertices, when non-indexed) from `start`, drawn with slot `materialIndex`. */
export function addAuraGeometryGroup(spec: AuraCustomGeometrySpec, start: number, count: number, materialIndex = 0): AuraCustomGeometrySpec {
  const total = elementCount(spec);
  if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 || count < 0 || start + count > total) {
    throw invalid("groups", `Aura3D geometry group [${start}, ${start + count}) is outside the ${total} drawn elements.`);
  }
  if (!Number.isInteger(materialIndex) || materialIndex < 0) throw invalid("groups", "Aura3D geometry group materialIndex must be a non-negative integer.");
  return { ...spec, groups: [...(spec.groups ?? []), { start, count, materialIndex }] };
}

/** Remove every material group. */
export function clearAuraGeometryGroups(spec: AuraCustomGeometrySpec): AuraCustomGeometrySpec {
  const { groups: _groups, ...rest } = spec;
  return rest;
}

/** Draw only `count` indices (or vertices) from `start`; the range is clamped to the geometry and `count` may be `Infinity`. */
export function setAuraGeometryDrawRange(spec: AuraCustomGeometrySpec, start: number, count: number): AuraCustomGeometrySpec {
  const total = elementCount(spec);
  if (!Number.isInteger(start) || start < 0) throw invalid("drawRange", "Aura3D geometry draw range start must be a non-negative integer.");
  if (count !== Number.POSITIVE_INFINITY && (!Number.isInteger(count) || count < 0)) throw invalid("drawRange", "Aura3D geometry draw range count must be a non-negative integer or Infinity.");
  const clamped = Math.min(start, total);
  return { ...spec, drawRange: { start: clamped, count: Math.min(count, total - clamped) } };
}
