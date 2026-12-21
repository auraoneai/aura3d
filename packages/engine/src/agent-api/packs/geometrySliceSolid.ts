/**
 * `geometry.sliceSolid` / `geometrySliceSolid`: exact runtime plane slicing of a solid mesh into closed, capped
 * `{ positive, negative }` custom geometries (`sliceMeshByPlane` from `@aura3d/physics`). Its own module so
 * `nodes/geometry.ts` can expose it without importing the whole combat / physics FX pack
 * (`packs/combatAndPhysicsFx.ts` re-exports it).
 */

import { sliceMeshByPlane, type SliceMeshOptions, type SliceableMeshData, type SlicedMeshHalf } from "@aura3d/physics/solverless";
import { defineAuraCustomGeometry, normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";
import type { AuraNodeBuilder } from "../nodes/builder.js";
import { primitive } from "../nodes/primitives.js";
import type { AuraPrimitiveNode, AuraPrimitiveOptions, AuraVec3 } from "../nodes/types.js";

export interface GeometrySliceSolidResult {
  readonly positive: AuraCustomGeometrySpec;
  readonly negative: AuraCustomGeometrySpec;
  readonly cutLoopCount: number;
  readonly planeNormal: readonly [number, number, number];
  readonly planeOffset: number;
  readonly positiveStats: { readonly outerTriangles: number; readonly capTriangles: number };
  readonly negativeStats: { readonly outerTriangles: number; readonly capTriangles: number };
  positiveNode(options?: Omit<AuraPrimitiveOptions, "geometry">): AuraNodeBuilder<AuraPrimitiveNode>;
  negativeNode(options?: Omit<AuraPrimitiveOptions, "geometry">): AuraNodeBuilder<AuraPrimitiveNode>;
}

function halfToCustomGeometrySpec(half: SlicedMeshHalf): AuraCustomGeometrySpec {
  return defineAuraCustomGeometry({
    positions: half.positions,
    normals: half.normals,
    uvs: half.uvs,
    indices: half.indices,
    groups: half.groups.map((g) => ({ start: g.start, count: g.count, materialIndex: g.materialIndex }))
  });
}

/** 1-line exact runtime solid mesh plane-slicer returning closed capped `{ positive, negative }` geometries. */
export function geometrySliceSolid(
  geometryInput: AuraCustomGeometrySpec | SliceableMeshData,
  planeNormal: AuraVec3,
  planeOffset: number,
  options: SliceMeshOptions = {}
): GeometrySliceSolidResult {
  let meshData: SliceableMeshData;
  if ("kind" in geometryInput && geometryInput.kind === "aura-custom-geometry") {
    const normalized = normalizeGeometryAttributes(geometryInput);
    meshData = {
      positions: normalized.positions,
      normals: normalized.normals,
      uvs: normalized.uvs,
      indices: normalized.indices
    };
  } else {
    meshData = geometryInput as SliceableMeshData;
  }

  const sliced = sliceMeshByPlane(meshData, planeNormal, planeOffset, options);
  const positive = halfToCustomGeometrySpec(sliced.positive);
  const negative = halfToCustomGeometrySpec(sliced.negative);

  return {
    positive,
    negative,
    cutLoopCount: sliced.cutLoopCount,
    planeNormal: sliced.planeNormal,
    planeOffset: sliced.planeOffset,
    positiveStats: {
      outerTriangles: sliced.positive.outerTriangleCount,
      capTriangles: sliced.positive.capTriangleCount
    },
    negativeStats: {
      outerTriangles: sliced.negative.outerTriangleCount,
      capTriangles: sliced.negative.capTriangleCount
    },
    positiveNode: (nodeOpts = {}) => primitive("custom", { ...nodeOpts, geometry: positive }),
    negativeNode: (nodeOpts = {}) => primitive("custom", { ...nodeOpts, geometry: negative })
  };
}
