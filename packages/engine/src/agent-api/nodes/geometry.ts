// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraCustomGeometrySpec, AuraRootVec3 } from "../RootGeometry.js";
import {
  addAuraGeometryGroup,
  auraGeometryFromPoints,
  centerAuraGeometry,
  clearAuraGeometryGroups,
  computeAuraGeometryBoundingSphere,
  computeAuraGeometryTangents,
  rotateAuraGeometry,
  scaleAuraGeometry,
  setAuraGeometryDrawRange,
  setAuraGeometryIndex,
  translateAuraGeometry
} from "../geometry/GeometrySpecOps.js";
import type { AuraGroupNode, AuraPrimitiveOptions } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import { group } from "./groups.js";
import {
  applyAuraGeometryMatrix4,
  auraGeometryToNonIndexed,
  computeAuraGeometryBounds,
  computeAuraGeometryNormals,
  defineAuraCustomGeometry,
  defineAuraDynamicGeometry,
  mergeAuraGeometries,
  normalizeGeometryAttributes
} from "../RootGeometry.js";
import { wireframeFromGeometry } from "../geometry/wireframe.js";
import type { Geometry } from "@aura3d/rendering";
import { convexParityMesh, edgesParityMesh, type ConvexPointInput } from "../geometry/parityMeshesPure.js";
import { buildUVAtlas } from "../geometry/UVAtlas.js";
import { PRIMITIVE_OPTION_KEYS, primitive } from "./primitives.js";
import type { geometry as GeometryJSONType } from "@aura3d/assets/runtime";
const GEOMETRY_JSON_LOADERS_KEY = Symbol.for("aura3d.assets.geometryJsonLoaders");
import { lazyNamespace } from "../lazyNamespace.js";
import { geometrySliceSolid } from "../packs/combatAndPhysicsFx.js";
import { geometryImpactCrumple } from "../packs/directingPack.js";


export const geometry = /* @__PURE__ */ lazyNamespace(() => ({
  get load(): (typeof GeometryJSONType)["load"] {
    const loaders = (globalThis as Record<symbol, typeof GeometryJSONType | undefined>)[GEOMETRY_JSON_LOADERS_KEY];
    if (!loaders) throw new Error("geometry.load requires the full @aura3d/engine asset loader surface.");
    return loaders.load;
  },
  get parse(): (input: unknown) => Geometry {
    const loaders = (globalThis as Record<symbol, typeof GeometryJSONType | undefined>)[GEOMETRY_JSON_LOADERS_KEY];
    if (!loaders) throw new Error("geometry.parse requires the full @aura3d/engine asset loader surface.");
    return loaders.parse as (input: unknown) => Geometry;
  },
  /**
   * Define a mesh. Named attributes accept packed or interleaved typed data:
   * `itemSize` is the component count, while `stride` and `offset` are in
   * components, relative to the supplied typed-array view. Integer attributes
   * can request normalized conversion before they reach the shader.
   * S5-WP19-04: `dynamic` is only the marker `geometry.dynamic` sets; nothing
   * reads it (`handle.setGeometry` accepts any custom geometry), so an authored
   * `dynamic` is rejected instead of being carried as a silent no-op.
   */
  define: (spec: Parameters<typeof defineAuraCustomGeometry>[0]): AuraCustomGeometrySpec => {
    if (spec && typeof spec === "object" && spec.dynamic !== undefined) {
      throw Object.assign(new Error(
        "AURA_GEOMETRY_OPTION_UNSUPPORTED: geometry.define does not read \"dynamic\"; the flag has no runtime effect " +
        "(handle.setGeometry accepts any custom geometry). Remove it, or build a runtime-mutable spec with geometry.dynamic(spec)."
      ), { code: "AURA_GEOMETRY_OPTION_UNSUPPORTED", field: "dynamic" });
    }
    return defineAuraCustomGeometry(spec);
  },
  // S5-WP19-04: the positional spec is the geometry; an untyped `geometry` option would be overwritten, so it is reported as OPTION_IGNORED.
  custom: (spec: AuraCustomGeometrySpec, options: Omit<AuraPrimitiveOptions, "geometry"> = {}) => primitive("custom", { ...options, geometry: defineAuraCustomGeometry(spec) }, {
    builder: "geometry.custom", validKeys: PRIMITIVE_OPTION_KEYS.filter((key) => key !== "geometry"), options
  }),
  /**
   * threejs-parity SG-05 (L2-03): typed-array dynamic geometry — `geometry.dynamic`
   * validates + tags the spec so `handle.setGeometry(spec)`/`updateAttribute`
   * rewrite the live buffers in place (no realloc while vertex count is stable).
   */
  dynamic: defineAuraDynamicGeometry,
  /** Compute local axis-aligned bounds, including relative morph weights from zero to one. */
  computeBounds: computeAuraGeometryBounds,
  /** Compute area-weighted normals from a triangle stream. */
  computeNormals: computeAuraGeometryNormals,
  /** Transform positions and inverse-transpose normals; rejects singular matrices. */
  applyMatrix4: applyAuraGeometryMatrix4,
  /**
   * Generate a bounded UV atlas for triangle geometry. By default charts are
   * planar; folded, non-manifold and caller-selected edges become seams. Select an
   * explicit destination channel; authored UVs are preserved unless overwrite
   * is requested. The result owns its arrays and does not allocate GPU assets.
   * `maxNormalDeviationRadians` opts into projecting gently curved faces onto
   * each chart's seed plane, subject to `planeTolerance` and bounded overlap
   * checks. Projection may shorten edges and areas; the option caps that loss
   * at 5%, plus at most 1% float32 quantization allowance. Omit it to keep the
   * existing planar behavior. Alternatively, `unfoldMaxDihedralRadians` opts
   * into bounded intrinsic unfolding of adjacent triangles, preserving their
   * edge lengths and area within float32 precision limits. Sharp folds,
   * overlaps and incompatible loops split; this is not general unwrapping.
   * Invalid, degenerate, cancelled or over-budget inputs are rejected.
   */
  buildUVAtlas,
  /**
   * threejs-parity SG-04 (L2-06): three's `EdgesGeometry(geometry, thresholdAngle)` —
   * emits one segment per sharp edge. Supply "full" to process the entire
   * stream or "visible" to intersect groups with the active draw range.
   */
  edges: (source: AuraCustomGeometrySpec, thresholdAngle = 1, policy?: "full" | "visible"): AuraCustomGeometrySpec => {
    assertTriangleGeometry(source, "edges", policy !== undefined, policy !== undefined);
    const normalized = normalizeGeometryAttributes(source);
    const mesh = edgesParityMesh(
      { positions: normalized.positions, indices: normalized.indices, groups: source.groups, drawRange: source.drawRange, policy },
      thresholdAngle
    );
    return {
      kind: "aura-custom-geometry",
      positions: mesh.positions,
      indices: [],
      ...(normalized.colors ? { colors: endpointColors(normalized.colors, mesh.sourceIndices) } : {}),
      topology: "lines"
    };
  },
  /**
   * threejs-parity SG-04 (L2-06): three's `WireframeGeometry` — every triangle
   * edge once, in traversal order, honoring the source groups.
   */
  wireframe: (source: AuraCustomGeometrySpec): AuraCustomGeometrySpec => {
    assertTriangleGeometry(source, "wireframe", true);
    return wireframeFromGeometry(source);
  },
  /**
   * threejs-parity AD-07 (L2-07): three's `ConvexGeometry(points)` — QuickHull
   * hull as a non-indexed triangle list with flat face normals. Needs ≥ 4
   * non-coplanar points.
   */
  convex: (points: readonly ConvexPointInput[]): AuraCustomGeometrySpec => {
    if (points.length < 4) throw new Error("Aura3D geometry.convex requires at least four points.");
    const mesh = convexParityMesh({ points });
    if (mesh.positions.length === 0) throw new Error("Aura3D geometry.convex points are degenerate (coplanar or coincident); no hull could be built.");
    return {
      kind: "aura-custom-geometry",
      positions: mesh.positions,
      normals: mesh.normals,
      indices: []
    };
  },
  /** threejs-parity SG-05 (L2-05): `geometry.toNonIndexed` — BufferGeometry.toNonIndexed, one vertex per index in index order. */
  toNonIndexed: (source: AuraCustomGeometrySpec): AuraCustomGeometrySpec => auraGeometryToNonIndexed(source),
  /** threejs-parity SG-05 (L2-05): `geometry.merge` — BufferGeometryUtils.mergeGeometries over specs. */
  merge: (specs: readonly AuraCustomGeometrySpec[]): AuraCustomGeometrySpec => mergeAuraGeometries(specs),
  /**
   * Split a grouped geometry (three's `geometry.groups`) into one spec per
   * material slot, ascending by `materialIndex`. Each slot keeps the shared
   * vertex attributes and only the index ranges of its groups.
   */
  splitGroups: (source: AuraCustomGeometrySpec): readonly { readonly materialIndex: number; readonly geometry: AuraCustomGeometrySpec }[] =>
    splitAuraGeometryGroups(source),
  /**
   * three's `new Mesh(geometry, [materialA, materialB, ...])`: each geometry
   * group is drawn with `materials[group.materialIndex]` (for example the
   * per-sample material slots of a `@aura3d/addons` MarchingCubes
   * isosurface). Lowered to a transform group holding one ordinary custom
   * primitive per used slot, so every slot is a separate material in the
   * normal scene draw path.
   */
  multiMaterial: (
    source: AuraCustomGeometrySpec,
    materials: readonly NonNullable<AuraPrimitiveOptions["material"]>[],
    options: Omit<AuraPrimitiveOptions, "geometry" | "material" | "instances" | "instanceColors" | "lod"> = {}
  ): AuraNodeBuilder<AuraGroupNode> => {
    if (materials.length === 0) throw new Error("Aura3D geometry.multiMaterial requires at least one material.");
    const slots = splitAuraGeometryGroups(source, true);
    for (const slot of slots) {
      if (materials[slot.materialIndex] === undefined) {
        throw new RangeError(`Aura3D geometry.multiMaterial: group materialIndex ${slot.materialIndex} has no material (received ${materials.length}).`);
      }
    }
    const { name, position, pivot, rotation, scale, lookAt, quaternion, rotationOrder, physics: _physics, ...shared } = options;
    if (_physics !== undefined) throw new Error("Aura3D geometry.multiMaterial cannot attach physics to a multi-material group; add a separate collider node.");
    const base = name ?? "multi-material";
    const children = slots.map((slot) => primitive("custom", {
      ...shared,
      name: `${base} material ${slot.materialIndex}`,
      material: materials[slot.materialIndex],
      geometry: defineAuraCustomGeometry(slot.geometry)
    }));
    const builder = group(base, children, {
      ...(position ? { position } : {}),
      ...(pivot ? { pivot } : {}),
      ...(rotation ? { rotation } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(lookAt ? { lookAt } : {})
    });
    if (quaternion === undefined && rotationOrder === undefined) return builder;
    return new AuraNodeBuilder<AuraGroupNode>({ ...builder.toJSON(), ...(quaternion ? { quaternion } : {}), ...(rotationOrder ? { rotationOrder } : {}) });
  },
  /**
   * Move every vertex by an offset. Returns a new geometry; the input is unchanged.
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const tri = geometry.define({ positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], indices: [0, 1, 2] });
   * const lifted = geometry.translate(tri, [0, 2, 0]);
   * ```
   */
  translate: (source: AuraCustomGeometrySpec, offset: AuraRootVec3): AuraCustomGeometrySpec => translateAuraGeometry(source, offset),
  /**
   * Scale every vertex about the origin, by one factor or by a factor per axis. Normals stay perpendicular to the
   * surface under a non-uniform scale.
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const tri = geometry.define({ positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], indices: [0, 1, 2] });
   * const wide = geometry.scale(tri, [4, 1, 1]);
   * const big = geometry.scale(tri, 3);
   * ```
   */
  scale: (source: AuraCustomGeometrySpec, factor: number | AuraRootVec3): AuraCustomGeometrySpec => scaleAuraGeometry(source, factor),
  /**
   * Rotate every vertex about the X, Y or Z axis by an angle in radians.
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const tri = geometry.define({ positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], indices: [0, 1, 2] });
   * const flat = geometry.rotate(tri, "x", -Math.PI / 2); // lay it on the ground plane
   * ```
   */
  rotate: (source: AuraCustomGeometrySpec, axis: "x" | "y" | "z", angle: number): AuraCustomGeometrySpec => rotateAuraGeometry(source, axis, angle),
  /**
   * Move the geometry so the middle of its bounding box is at the origin.
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const tri = geometry.define({ positions: [[10, 0, 0], [12, 0, 0], [10, 2, 0]], indices: [0, 1, 2] });
   * const centred = geometry.center(tri); // spans -1..1 on X and Y
   * ```
   */
  center: (source: AuraCustomGeometrySpec): AuraCustomGeometrySpec => centerAuraGeometry(source),
  /**
   * Local bounding sphere centred on the bounding box, enclosing every base vertex and the relative morph envelope.
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const sphere = geometry.computeBoundingSphere({ positions: [[-1, 0, 0], [1, 0, 0], [0, 1, 0]] });
   * console.log(sphere.center, sphere.radius); // [0, 0.5, 0] 1.118
   * ```
   */
  computeBoundingSphere: computeAuraGeometryBoundingSphere,
  /**
   * Per-vertex tangents for a custom geometry, packed as xyzw (w is the handedness sign, -1 where the UVs are
   * mirrored). Needs `uvs`; normals are computed when the geometry has none. Attach the result as
   * `tangents` for standard normal mapping, or as a named attribute for a custom shader.
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const quad = geometry.define({
   *   positions: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
   *   uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
   *   indices: [0, 1, 2, 0, 2, 3]
   * });
   * const tangents = geometry.computeTangents(quad); // Float32Array: 1, 0, 0, 1 for each vertex
   * const withTangents = geometry.define({ ...quad, tangents });
   * ```
   */
  computeTangents: (source: AuraCustomGeometrySpec): Float32Array => computeAuraGeometryTangents(source),
  /**
   * A geometry from a list of points (`[x, y]` or `[x, y, z]`): one vertex per point, no index. The default topology
   * is `"points"`; `"lines"` reads consecutive pairs as segments.
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const stars = geometry.fromPoints([[0, 0, 0], [1, 2, 0], [-1, 1, 3]]);
   * const segments = geometry.fromPoints([[0, 0], [1, 0], [1, 0], [1, 1]], { topology: "lines" });
   * ```
   */
  fromPoints: (points: readonly (readonly number[])[], options: { readonly topology?: "points" | "lines" | "triangles" } = {}): AuraCustomGeometrySpec =>
    auraGeometryFromPoints(points, options),
  /** Replace the index list or pass null for sequential vertices. Resizing clears groups and clamps the draw range. */
  setIndex: setAuraGeometryIndex,
  /**
   * Append a material group: `count` indices (or vertices, when non-indexed) starting at `start`, drawn with
   * material slot `materialIndex`. Use the groups with `geometry.multiMaterial`.
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const quad = geometry.define({ positions: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], indices: [0, 1, 2, 0, 2, 3] });
   * const split = geometry.addGroup(geometry.addGroup(quad, 0, 3, 0), 3, 3, 1); // one triangle per material slot
   * ```
   */
  addGroup: (source: AuraCustomGeometrySpec, start: number, count: number, materialIndex = 0): AuraCustomGeometrySpec =>
    addAuraGeometryGroup(source, start, count, materialIndex),
  /**
   * Remove every material group.
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const quad = geometry.define({ positions: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], indices: [0, 1, 2, 0, 2, 3], groups: [{ start: 0, count: 6 }] });
   * const plain = geometry.clearGroups(quad);
   * ```
   */
  clearGroups: (source: AuraCustomGeometrySpec): AuraCustomGeometrySpec => clearAuraGeometryGroups(source),
  /**
   * Draw only `count` indices (or vertices) starting at `start`. The range is clamped to the geometry; `count` may be
   * `Infinity` for "to the end".
   *
   * @example
   * ```ts
   * import { geometry } from "@aura3d/engine";
   *
   * const quad = geometry.define({ positions: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], indices: [0, 1, 2, 0, 2, 3] });
   * const firstTriangle = geometry.setDrawRange(quad, 0, 3);
   * ```
   */
  setDrawRange: (source: AuraCustomGeometrySpec, start: number, count: number): AuraCustomGeometrySpec =>
    setAuraGeometryDrawRange(source, start, count),
  /** Exact plane mesh slicing with ear-clipped planar interior cap UVs (MIT `blendi/slice-anything`). */
  sliceSolid: geometrySliceSolid,
  /** Aura3D 6.4.2 — Real-time impact crumple vertex deformation with normal recomputation & wear masks. */
  impactCrumple: geometryImpactCrumple
} as const));

function splitAuraGeometryGroups(
  source: AuraCustomGeometrySpec,
  compactVertices = false
): readonly { readonly materialIndex: number; readonly geometry: AuraCustomGeometrySpec }[] {
  if (!source.groups?.length) throw new Error("Aura3D geometry.splitGroups requires geometry groups.");
  if (source.drawRange) throw new Error("Aura3D geometry.splitGroups cannot combine groups with a drawRange; remove the drawRange first.");
  const normalized = normalizeGeometryAttributes(source);
  const indexCount = normalized.indices ? normalized.indices.length : normalized.vertexCount;
  const bySlot = new Map<number, number[]>();
  for (const [index, group] of source.groups.entries()) {
    const materialIndex = group.materialIndex ?? 0;
    if (!Number.isInteger(group.start) || !Number.isInteger(group.count) || group.start < 0 || group.count < 0 ||
        group.start + group.count > indexCount || !Number.isInteger(materialIndex) || materialIndex < 0) {
      throw new RangeError(`Aura3D geometry.splitGroups: groups[${index}] must be an integer range inside the index stream with a non-negative material index.`);
    }
    let list = bySlot.get(materialIndex);
    if (!list) bySlot.set(materialIndex, list = []);
    for (let offset = group.start; offset < group.start + group.count; offset += 1) {
      list.push(normalized.indices ? normalized.indices[offset]! : offset);
    }
  }
  const { groups: _groups, bounds: _bounds, ...attributes } = source;
  const canCompactStreams = compactVertices && source.attributes === undefined && source.morphTargets === undefined;
  const remap = compactVertices ? new Int32Array(normalized.vertexCount) : null;
  const usedOrigins = canCompactStreams ? new Int32Array(normalized.vertexCount) : null;
  return [...bySlot.entries()].sort(([a], [b]) => a - b).map(([materialIndex, indices]) => {
    if (!compactVertices || indices.length === 0 || !remap) {
      return {
        materialIndex,
        geometry: { ...attributes, indices: normalized.vertexCount > 65535 ? Uint32Array.from(indices) : Uint16Array.from(indices) }
      };
    }
    remap.fill(-1);
    let usedCount = 0;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const remapped = new Uint32Array(indices.length);
    for (let i = 0; i < indices.length; i += 1) {
      const oldIdx = indices[i]!;
      let nextIdx = remap[oldIdx]!;
      if (nextIdx < 0) {
        nextIdx = usedCount++;
        remap[oldIdx] = nextIdx;
        if (usedOrigins) usedOrigins[nextIdx] = oldIdx;
        const pBase = oldIdx * 3;
        const px = normalized.positions[pBase]!;
        const py = normalized.positions[pBase + 1]!;
        const pz = normalized.positions[pBase + 2]!;
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (pz < minZ) minZ = pz;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        if (pz > maxZ) maxZ = pz;
      }
      remapped[i] = nextIdx;
    }
    const slotBounds = { min: [minX, minY, minZ] as const, max: [maxX, maxY, maxZ] as const };
    if (!canCompactStreams || !usedOrigins) {
      return {
        materialIndex,
        geometry: {
          ...attributes,
          bounds: slotBounds,
          indices: normalized.vertexCount > 65535 ? Uint32Array.from(indices) : Uint16Array.from(indices)
        }
      };
    }
    const positions = new Float32Array(usedCount * 3);
    const normals = normalized.normals ? new Float32Array(usedCount * 3) : undefined;
    const tangents = normalized.tangents ? new Float32Array(usedCount * 4) : undefined;
    const uvs = normalized.uvs ? new Float32Array(usedCount * 2) : undefined;
    const uv1s = normalized.uv1s ? new Float32Array(usedCount * 2) : undefined;
    const colors = normalized.colors ? new Float32Array(usedCount * 4) : undefined;
    for (let v = 0; v < usedCount; v += 1) {
      const orig = usedOrigins[v]!;
      const pSrc = orig * 3;
      const pDst = v * 3;
      positions[pDst] = normalized.positions[pSrc]!;
      positions[pDst + 1] = normalized.positions[pSrc + 1]!;
      positions[pDst + 2] = normalized.positions[pSrc + 2]!;
      if (normals && normalized.normals) {
        normals[pDst] = normalized.normals[pSrc]!;
        normals[pDst + 1] = normalized.normals[pSrc + 1]!;
        normals[pDst + 2] = normalized.normals[pSrc + 2]!;
      }
      if (tangents && normalized.tangents) tangents.set(normalized.tangents.subarray(orig * 4, orig * 4 + 4), v * 4);
      if (uvs && normalized.uvs) {
        const uSrc = orig * 2, uDst = v * 2;
        uvs[uDst] = normalized.uvs[uSrc]!;
        uvs[uDst + 1] = normalized.uvs[uSrc + 1]!;
      }
      if (uv1s && normalized.uv1s) {
        const uSrc = orig * 2, uDst = v * 2;
        uv1s[uDst] = normalized.uv1s[uSrc]!;
        uv1s[uDst + 1] = normalized.uv1s[uSrc + 1]!;
      }
      if (colors && normalized.colors) {
        const cSrc = orig * 4, cDst = v * 4;
        colors[cDst] = normalized.colors[cSrc]!;
        colors[cDst + 1] = normalized.colors[cSrc + 1]!;
        colors[cDst + 2] = normalized.colors[cSrc + 2]!;
        colors[cDst + 3] = normalized.colors[cSrc + 3]!;
      }
    }
    return {
      materialIndex,
      geometry: {
        kind: "aura-custom-geometry" as const,
        positions,
        ...(normals ? { normals } : {}),
        ...(tangents ? { tangents } : {}),
        ...(uvs ? { uvs } : {}),
        ...(uv1s ? { uv1s } : {}),
        ...(colors ? { colors } : {}),
        ...(source.topology ? { topology: source.topology } : {}),
        bounds: slotBounds,
        indices: usedCount > 65535 ? remapped : Uint16Array.from(remapped)
      }
    };
  });
}

function assertTriangleGeometry(source: AuraCustomGeometrySpec, operation: string, supportsGroups = false, supportsDrawRange = false): void {
  if (source.topology !== undefined && source.topology !== "triangles") {
    throw new Error(`Aura3D geometry.${operation} requires triangle topology; received ${source.topology}.`);
  }
  if ((!supportsDrawRange && source.drawRange) || (!supportsGroups && source.groups?.length)) {
    throw new Error(`Aura3D geometry.${operation} cannot represent the supplied groups or drawRange; ${operation === "edges" ? 'choose "full" or "visible" as the third argument' : "remove them explicitly before deriving edges"}.`);
  }
}


function endpointColors(colors: Float32Array, indices: readonly number[]): Float32Array {
  const result = new Float32Array(indices.length * 4);
  indices.forEach((index, i) => result.set(colors.subarray(index * 4, index * 4 + 4), i * 4));
  return result;
}
