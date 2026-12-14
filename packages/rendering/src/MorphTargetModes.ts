import type { GeometryMorphTarget } from "./Geometry";

/**
 * The base attributes morph targets are measured against, as flat arrays of three numbers per
 * vertex.
 *
 * @example
 * import { type MorphTargetBase } from "@aura3d/rendering";
 *
 * const base: MorphTargetBase = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0] };
 */
export interface MorphTargetBase {
  readonly positions: Float32Array | readonly number[];
  readonly normals?: Float32Array | readonly number[];
  readonly tangents?: Float32Array | readonly number[];
  readonly colors?: Float32Array | readonly number[];
}

function combine(
  channel: string, target: Float32Array | readonly number[], base: Float32Array | readonly number[] | undefined, sign: 1 | -1, index: number
): Float32Array {
  if (base === undefined) throw new Error(`Morph target ${index} has ${channel} but the base geometry has none to measure them against.`);
  if (target.length !== base.length) {
    throw new Error(`Morph target ${index} ${channel} must hold ${base.length} numbers (three per vertex), got ${target.length}.`);
  }
  const out = new Float32Array(target.length);
  for (let i = 0; i < target.length; i += 1) out[i] = target[i]! + sign * base[i]!;
  return out;
}

function convert(base: MorphTargetBase, targets: readonly GeometryMorphTarget[], sign: 1 | -1): GeometryMorphTarget[] {
  return targets.map((target, index) => ({
    ...(target.name === undefined ? {} : { name: target.name }),
    positions: combine("positions", target.positions, base.positions, sign, index),
    ...(target.normals === undefined ? {} : { normals: combine("normals", target.normals, base.normals, sign, index) }),
    ...(target.tangents === undefined ? {} : { tangents: combine("tangents", target.tangents, base.tangents, sign, index) }),
    ...(target.colors === undefined ? {} : { colors: combine("colors", target.colors, base.colors, sign, index) })
  }));
}

/**
 * Converts morph targets given as complete shapes (the position, normal and tangent of every
 * vertex in the morphed shape) into the offsets from the base shape that geometry morph targets
 * hold. Blending the result with weights `w` gives `base + sum(w[i] * (shape[i] - base))`, which
 * is the same picture as blending the complete shapes: `base * (1 - sum(w)) + sum(w[i] * shape[i])`.
 *
 * @example
 * import { morphTargetsToRelative } from "@aura3d/rendering";
 *
 * const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
 * const wide = { name: "wide", positions: [0, 0, 0, 3, 0, 0, 0, 1, 0] }; // a complete shape
 * const [offsets] = morphTargetsToRelative({ positions }, [wide]);
 * offsets!.positions; // [0, 0, 0, 2, 0, 0, 0, 0, 0]
 */
export function morphTargetsToRelative(base: MorphTargetBase, targets: readonly GeometryMorphTarget[]): GeometryMorphTarget[] {
  return convert(base, targets, -1);
}

/**
 * The inverse of `morphTargetsToRelative`: turns offsets from the base shape into complete
 * shapes, for exporting to a format or tool that stores whole morphed shapes.
 *
 * @example
 * import { morphTargetsToAbsolute } from "@aura3d/rendering";
 *
 * const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
 * const [shape] = morphTargetsToAbsolute({ positions }, [{ name: "wide", positions: [0, 0, 0, 2, 0, 0, 0, 0, 0] }]);
 * shape!.positions; // [0, 0, 0, 3, 0, 0, 0, 1, 0]
 */
export function morphTargetsToAbsolute(base: MorphTargetBase, targets: readonly GeometryMorphTarget[]): GeometryMorphTarget[] {
  return convert(base, targets, 1);
}
