// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraDescriptorInput } from "./sceneNodeLowering.js";
import type { AuraTransformSpec, AuraPrimitiveOptions, AuraRootLodLevelSpec, AuraLodGroupSpec, AuraAnimationSpec, AuraCharacterRigSpec, AuraSceneNode, AuraPrimitiveNode, AuraGroupNode, AuraNodeInput } from "./types.js";
import { AuraNodeBuilder, toSceneNode } from "./builder.js";
import { flattenSceneNodes } from "../sceneMathCore.js";
import { primitive } from "./primitives.js";
import { selectAuraRootLodLevel, tagLodLevel, type AuraLodRootSpec } from "../lodMarkers.js";
import { assertValidPivot } from "../pivotGuard.js";
import { assertSceneMountable } from "./generatorOnly.js";

function sceneNodeFromInput(node: AuraNodeInput | AuraDescriptorInput): AuraSceneNode {
  const resolved = toSceneNode(node as AuraNodeInput);
  assertSceneMountable(resolved, "group(name, children)");
  return resolved;
}

export function group(
  name: string,
  children: readonly (AuraNodeInput | AuraDescriptorInput)[] = [],
  options: AuraTransformSpec & {
    readonly clippingGroup?: AuraGroupNode["clippingGroup"];
    readonly bundleGroup?: AuraGroupNode["bundleGroup"];
    readonly animation?: AuraAnimationSpec;
    readonly character?: AuraCharacterRigSpec;
  } = {}
): AuraNodeBuilder<AuraGroupNode> {
  assertValidPivot(options.pivot);
  const pivot = options.pivot === undefined ? undefined : [...options.pivot] as [number, number, number];
  return new AuraNodeBuilder({
    kind: "group",
    ...(options.clippingGroup ? { clippingGroup: options.clippingGroup } : {}),
    ...(options.bundleGroup ? { bundleGroup: options.bundleGroup } : {}),
    name,
    position: options.position,
    ...(pivot === undefined ? {} : { pivot }),
    rotation: options.rotation,
    scale: options.scale,
    lookAt: options.lookAt,
    // Transform extras, forwarded exactly as `model()` and `primitive()` do. Before this, a group silently dropped
    // `rotationOrder` (so a YXZ correction rendered as ZYX) and `quaternion`; spread only when set so node JSON is
    // unchanged otherwise.
    ...(options.rotationOrder !== undefined ? { rotationOrder: options.rotationOrder } : {}),
    ...(options.quaternion !== undefined ? { quaternion: options.quaternion } : {}),
    ...(options.renderOrder !== undefined ? { renderOrder: options.renderOrder } : {}),
    ...(options.frustumCulled !== undefined ? { frustumCulled: options.frustumCulled } : {}),
    ...(options.layers !== undefined ? { layers: options.layers } : {}),
    ...(options.userData !== undefined ? { userData: options.userData } : {}),
    animation: options.animation,
    character: options.character,
    children: children.map(sceneNodeFromInput)
  });
}

export function distanceLod(options: Omit<AuraPrimitiveOptions, "lod" | "geometry"> & { readonly levels: readonly AuraRootLodLevelSpec[]; readonly hysteresis?: number }): AuraNodeBuilder<AuraPrimitiveNode> {
  if (options.levels.length === 0) throw new Error("Aura3D distance LOD requires at least one level.");
  selectAuraRootLodLevel(0, options.levels, undefined, options.hysteresis ?? 0);
  const first = options.levels[0]!;
  if (!first.primitive && !first.geometry) throw new Error("Every Aura3D LOD level requires a primitive or custom geometry.");
  const { levels: _levels, hysteresis: _hysteresis, ...primitiveOptions } = options;
  return primitive(first.geometry ? "custom" : first.primitive!, {
    ...primitiveOptions,
    geometry: first.geometry,
    material: first.material ?? options.material,
    lod: { levels: options.levels, hysteresis: options.hysteresis }
  });
}

/**
 * threejs-parity L7/SG-11: `THREE.LOD` with arbitrary subtrees per level —
 * each level's children are tagged; the production render input shows only
 * the selected level's subtree each frame.
 */
export function lod(options: AuraLodGroupSpec): AuraNodeBuilder<AuraGroupNode> {
  assertValidPivot(options.pivot);
  const pivot = options.pivot === undefined ? undefined : [...options.pivot] as [number, number, number];
  if (options.levels.length === 0) throw new Error("Aura3D LOD requires at least one level.");
  const root: AuraLodRootSpec = {
    thresholds: options.levels.map((level) => ({ maxDistance: level.maxDistance })),
    hysteresis: options.hysteresis ?? 0,
    position: options.position ?? [0, 0, 0],
    ...(options.name ? { name: options.name } : {})
  };
  selectAuraRootLodLevel(0, root.thresholds, undefined, root.hysteresis); // validates ordering
  const children = options.levels.flatMap((level, levelIndex) =>
    level.children.map((child) => tagLodLevel(sceneNodeFromInput(child), { root, levelIndex }))
  );
  return new AuraNodeBuilder({
    kind: "group",
    name: options.name,
    position: options.position,
    ...(pivot === undefined ? {} : { pivot }),
    rotation: options.rotation,
    scale: options.scale,
    lookAt: options.lookAt,
    children
  });
}

let activeFrameFlattenMemo: WeakMap<readonly AuraSceneNode[], readonly AuraSceneNode[]> | null = null;

/**
 * Reuse `groups.flatten(nodes)` within a single render-frame submission (after user `beforeRender` hooks have run)
 * so lights, shadows, environment, fog, postprocess, renderInput, labels and diagnostics do not re-flatten and
 * re-validate the same immutable snapshot node array 12-15 times per frame.
 */
export function withFrameFlattenMemo<T>(action: () => T): T {
  if (activeFrameFlattenMemo !== null) return action();
  activeFrameFlattenMemo = new WeakMap();
  try {
    return action();
  } finally {
    activeFrameFlattenMemo = null;
  }
}

export const groups = {
  create: group,
  lod,
  flatten: (nodes: readonly AuraSceneNode[]): readonly AuraSceneNode[] => {
    const memo = activeFrameFlattenMemo;
    if (!memo) return flattenSceneNodes(nodes);
    let cached = memo.get(nodes);
    if (!cached) {
      cached = flattenSceneNodes(nodes);
      memo.set(nodes, cached);
    }
    return cached;
  }
} as const;

export function findGroupNode(nodes: readonly AuraSceneNode[], predicate: (node: AuraGroupNode) => boolean): AuraGroupNode | undefined {
  for (const node of nodes) {
    if (node.kind !== "group") continue;
    if (predicate(node)) return node;
    const child = findGroupNode(node.children, predicate);
    if (child) return child;
  }
  return undefined;
}
