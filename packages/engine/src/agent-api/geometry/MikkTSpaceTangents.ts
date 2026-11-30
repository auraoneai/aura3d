// MikkTSpace tangents for custom geometry (three.js r187 parity: BufferGeometryUtils.computeMikkTSpaceTangents).
//
// MikkTSpace is the tangent basis glTF, Blender, Substance and most bakers assume: a normal map baked
// against it only shades correctly on a mesh whose tangents come from the same algorithm. The glTF
// importer already generates them for assets that ship without tangents; this is the same operation
// for geometry built in code. As in three.js, the MikkTSpace implementation itself is passed in by the
// caller (the `mikktspace` npm package or any module with the same `generateTangents` function), so
// the engine carries no copy of it.

import { auraGeometryToNonIndexed, normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";

/**
 * A MikkTSpace implementation: three flat arrays of a non-indexed triangle list in, four tangent
 * components per vertex out. The `mikktspace` npm package has this shape.
 *
 * @example
 * import type { AuraMikkTSpaceModule } from "@aura3d/engine/geometry-tools";
 *
 * // A stand-in with the right shape; a real project passes the `mikktspace` package.
 * const mikk: AuraMikkTSpaceModule = {
 *   generateTangents: (positions) => new Float32Array((positions.length / 3) * 4)
 * };
 */
export interface AuraMikkTSpaceModule {
  generateTangents(positions: Float32Array, normals: Float32Array, uvs: Float32Array): Float32Array;
  /** Set by WebAssembly builds that load asynchronously; await it before calling `computeAuraMikkTSpaceTangents`. */
  readonly ready?: PromiseLike<unknown>;
}

/**
 * Options of `computeAuraMikkTSpaceTangents`.
 *
 * @example
 * import type { AuraMikkTSpaceOptions } from "@aura3d/engine/geometry-tools";
 *
 * const options: AuraMikkTSpaceOptions = { negateSign: false };
 */
export interface AuraMikkTSpaceOptions {
  /**
   * Flip the handedness sign (`w`). Default `true`, the glTF UV convention (v grows downwards), the
   * same default as three's `computeMikkTSpaceTangents(geometry, mikk, negateSign = true)`.
   */
  readonly negateSign?: boolean;
}

/**
 * Result of `computeAuraMikkTSpaceTangents`.
 *
 * @example
 * import type { AuraMikkTSpaceResult } from "@aura3d/engine/geometry-tools";
 *
 * const vertexCount = (result: AuraMikkTSpaceResult): number => result.tangents.length / 4;
 */
export interface AuraMikkTSpaceResult {
  /** The input as a non-indexed triangle list: MikkTSpace splits vertices, so tangents are per corner. */
  readonly geometry: AuraCustomGeometrySpec;
  /** `xyzw` per vertex of `geometry`; `w` is the handedness sign of the bitangent. */
  readonly tangents: Float32Array;
}

/**
 * Compute MikkTSpace tangents for a triangle geometry with normals and UVs (three's
 * `BufferGeometryUtils.computeMikkTSpaceTangents`).
 *
 * The geometry is converted to a non-indexed triangle list first, because MikkTSpace assigns tangents
 * per triangle corner; the returned `geometry` and `tangents` describe that list. Positions, normals
 * and the first UV set are required. The tangents are data: bind them to a `material.custom` shader as
 * a named vertex attribute, or write them to a file. Custom geometry has no built-in tangent stream.
 *
 * @example
 * import { computeAuraMikkTSpaceTangents } from "@aura3d/engine/geometry-tools";
 * import type { AuraMikkTSpaceModule } from "@aura3d/engine/geometry-tools";
 *
 * // The `mikktspace` npm package has this shape: `import * as mikk from "mikktspace"`.
 * declare const mikk: AuraMikkTSpaceModule;
 * const quad = {
 *   kind: "aura-custom-geometry" as const,
 *   positions: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
 *   normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
 *   uvs: [0, 0, 1, 0, 1, 1, 0, 1],
 *   indices: [0, 1, 2, 0, 2, 3]
 * };
 * const { geometry, tangents } = computeAuraMikkTSpaceTangents(quad, mikk);
 * // 6 corners, tangents.length === 24, every tangent is +X.
 * const withTangents = { ...geometry, attributes: { tangentFrame: { itemSize: 4 as const, data: tangents } } };
 */
export function computeAuraMikkTSpaceTangents(
  spec: AuraCustomGeometrySpec,
  mikk: AuraMikkTSpaceModule,
  options: AuraMikkTSpaceOptions = {}
): AuraMikkTSpaceResult {
  if (!mikk || typeof mikk.generateTangents !== "function") {
    throw new TypeError("computeAuraMikkTSpaceTangents requires a MikkTSpace module with a generateTangents function.");
  }
  if (spec.topology !== undefined && spec.topology !== "triangles") {
    throw new Error("computeAuraMikkTSpaceTangents requires triangle topology.");
  }
  const geometry = auraGeometryToNonIndexed(spec);
  const normalized = normalizeGeometryAttributes(geometry);
  if (!normalized.normals || !normalized.uvs) {
    throw new Error("computeAuraMikkTSpaceTangents requires position, normal and uv attributes.");
  }
  if (normalized.vertexCount % 3 !== 0) throw new Error("computeAuraMikkTSpaceTangents requires complete triangles.");
  const vertexCount = normalized.vertexCount;
  if (vertexCount === 0) return { geometry, tangents: new Float32Array(0) };
  // Tight copies: the module may read past a view into a larger buffer, and must not see later edits.
  const generated = mikk.generateTangents(new Float32Array(normalized.positions), new Float32Array(normalized.normals), new Float32Array(normalized.uvs));
  if (!generated || generated.length !== vertexCount * 4) {
    throw new Error(`MikkTSpace returned ${generated?.length ?? 0} tangent components for ${vertexCount} vertices (expected ${vertexCount * 4}).`);
  }
  const tangents = new Float32Array(generated);
  if (options.negateSign !== false) {
    for (let i = 3; i < tangents.length; i += 4) tangents[i] = -tangents[i]!;
  }
  return { geometry, tangents };
}
