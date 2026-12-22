import type { AuraSceneNode, AuraSceneSnapshot } from "./types.js";
import { AuraSceneBuilder } from "./scene.js";
import { drawnSceneNode } from "./sceneNodeLowering.js";

/** Hand-written snapshots can hold `world.*().toJSON()` descriptors at any depth; `scene().add` already lowered the rest. */
function drawnNodes(nodes: readonly AuraSceneNode[]): readonly AuraSceneNode[] {
  const drawn = nodes.map((node) => {
    const own = drawnSceneNode(node);
    if (own?.kind !== "group" || !own.children) return own;
    const children = drawnNodes(own.children);
    return children === own.children ? own : { ...own, children };
  });
  return drawn.some((node, index) => node !== nodes[index]) ? drawn : nodes;
}

export function normalizeSceneSnapshot(value: AuraSceneBuilder | AuraSceneSnapshot): AuraSceneSnapshot {
  if (value instanceof AuraSceneBuilder) return value.toJSON();
  const nodes = value?.nodes && drawnNodes(value.nodes);
  return nodes === value?.nodes ? value : { ...value, nodes } as AuraSceneSnapshot;
}
