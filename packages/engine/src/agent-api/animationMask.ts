import type { BoneMaskSelector, BoneMaskSkeleton, BoneMaskSpec, createBoneMask as CreateBoneMaskFn } from "@aura3d/animation/lanes";
import type { AuraBoneMaskSpec } from "../contracts/animation.js";

type BoneMaskBuilder = typeof CreateBoneMaskFn;

const BONE_MASK_BUILDER_KEY = Symbol.for("aura3d.animation.createBoneMask");

export function registerBoneMaskBuilder(builder: BoneMaskBuilder): void {
  (globalThis as Record<symbol, BoneMaskBuilder | undefined>)[BONE_MASK_BUILDER_KEY] = builder;
}

function buildFallbackBoneMask(spec: BoneMaskSpec, skeleton: BoneMaskSkeleton): Float32Array {
  const count = skeleton.jointNames.length;
  const mask = new Float32Array(count);
  const indicesByName = new Map<string, number[]>();
  skeleton.jointNames.forEach((name, index) => {
    const bucket = indicesByName.get(name);
    if (bucket) bucket.push(index);
    else indicesByName.set(name, [index]);
  });
  const parents = skeleton.parentIndices ?? new Array<number>(count).fill(-1);
  const childrenOf = new Map<number, number[]>();
  parents.forEach((parent, index) => {
    if (parent < 0 || parent >= count) return;
    const bucket = childrenOf.get(parent);
    if (bucket) bucket.push(index);
    else childrenOf.set(parent, [index]);
  });
  const mark = (index: number, weight: number): void => {
    if (index >= 0 && index < count) mask[index] = weight;
  };
  const markSubtree = (index: number, weight: number): void => {
    mark(index, weight);
    for (const child of childrenOf.get(index) ?? []) markSubtree(child, weight);
  };
  const markNames = (names: readonly string[], weight: number, includeDescendants: boolean): void => {
    for (const name of names) {
      for (const index of indicesByName.get(name) ?? []) {
        if (includeDescendants) markSubtree(index, weight);
        else mark(index, weight);
      }
    }
  };
  const applySelector = (selector: BoneMaskSelector, weight: number): void => {
    if (typeof selector === "string") {
      markNames([selector], weight, false);
      return;
    }
    if ("bone" in selector) {
      for (const index of indicesByName.get(selector.bone) ?? []) {
        if (selector.descendants) markSubtree(index, weight);
        else mark(index, weight);
      }
      return;
    }
    if ("substring" in selector) {
      const needle = selector.substring.toLowerCase();
      skeleton.jointNames.forEach((name, index) => {
        if (name.toLowerCase().includes(needle)) mark(index, weight);
      });
    }
  };
  const include = spec.include ?? [];
  const exclude = spec.exclude ?? [];
  if (include.length === 0 && exclude.length > 0) mask.fill(1);
  for (const selector of include) applySelector(selector, 1);
  if (spec.weights) {
    for (const [key, weight] of Object.entries(spec.weights)) {
      markNames([key], weight, false);
    }
  }
  for (const selector of exclude) {
    if (typeof selector === "string") markNames([selector], 0, true);
    else applySelector(selector, 0);
  }
  return mask;
}

/**
 * Build a per-bone blend weight mask without statically pulling `@aura3d/animation/lanes`
 * into the engine's minimal startup closure. `TypedGLBActor` registers the full humanoid-aware
 * `createBoneMask` when models load.
 */
export function buildBoneMask(spec: BoneMaskSpec, skeleton: BoneMaskSkeleton): Float32Array {
  const registered = (globalThis as Record<symbol, BoneMaskBuilder | undefined>)[BONE_MASK_BUILDER_KEY];
  return registered ? registered(spec, skeleton) : buildFallbackBoneMask(spec, skeleton);
}

/**
 * The public `AuraBoneMaskSpec` (`{ include?, exclude?, humanoid? }`) is not the shape the pose mixer's
 * `createBoneMask` reads (`{ include: selector[], weights }`). Handing the public spec over unchanged made
 * `humanoid` and `exclude` silent no-ops, so `mask: { humanoid: "upper-body" }` produced an all-zero mask and
 * the layer did nothing. This maps one onto the other:
 *
 * - `include` entries are exact bone names (or pose selectors, passed through);
 * - `humanoid` adds the matching preset (`"arms"` is both arms);
 * - `exclude` names get weight 0 after the includes, so they win, and take their child bones with them;
 *   with no `include`/`humanoid`, the mask starts from the full body (anim-phys-08).
 */
/**
 * The skeleton a mask is built over: bind-order joint names plus parent indices, so subtree
 * selectors (`upper-body`, `exclude`) reach child bones. Without the mixer's skeleton the parents
 * are unknown and every selector touches only the named joints (anim-phys-08).
 */
export function boneMaskSkeletonFor(runtime: {
  readonly skeletonJointNames?: () => readonly string[];
  readonly mixer?: () => { readonly skeleton?: BoneMaskSkeleton };
}): BoneMaskSkeleton | undefined {
  const skeleton = typeof runtime.mixer === "function" ? runtime.mixer().skeleton : undefined;
  if (skeleton?.parentIndices !== undefined) return { jointNames: skeleton.jointNames, parentIndices: skeleton.parentIndices };
  return typeof runtime.skeletonJointNames === "function" ? { jointNames: runtime.skeletonJointNames() } : undefined;
}

export function toPoseBoneMaskSpec(spec: AuraBoneMaskSpec | BoneMaskSpec): BoneMaskSpec {
  const source = spec as AuraBoneMaskSpec & Partial<BoneMaskSpec>;
  const include: BoneMaskSelector[] = [...((source.include ?? []) as readonly BoneMaskSelector[])];
  if (source.humanoid === "arms") include.push({ humanoid: "left-arm" }, { humanoid: "right-arm" });
  else if (source.humanoid !== undefined) include.push({ humanoid: source.humanoid });
  const weights: Record<string, number> = { ...(source.weights ?? {}) };
  const exclude: BoneMaskSelector[] = [...((source.exclude ?? []) as readonly BoneMaskSelector[])];
  return {
    include,
    ...(Object.keys(weights).length > 0 ? { weights } : {}),
    ...(exclude.length > 0 ? { exclude } : {})
  };
}
