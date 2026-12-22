/**
 * A node that describes something and also knows the scene node that draws it. `world.tree().toJSON()` or
 * `physics.particleFluids().toJSON()` give the descriptor (its kind, options and transform); `scene().add(...)`,
 * `group(...)` and `app.nodes.add(...)` mount what `lower` returns for it.
 */
import type { AuraSceneNode } from "./types.js";

/** Kinds of the descriptors that carry a lowering: they name what a builder describes, never what the compiler draws. */
export type AuraDescriptorNodeKind =
  | "procedural-tree" | "procedural-forest" | "waterfall" | "waterfall-volumetric" | "world-underwater"
  | "procedural-city" | "osm-city" | "road-spline" | "lod-octahedral-impostor";

/** A descriptor, or the builder of one (`world.tree(...)`), where a scene node is expected. */
export type AuraDescriptorInput = { readonly kind: AuraDescriptorNodeKind } | { readonly toJSON: () => { readonly kind: AuraDescriptorNodeKind } };

/** Enumerable, so a spread copy with a new transform still draws; never serialised. */
export const SCENE_NODE_LOWERING: unique symbol = Symbol.for("aura3d.sceneNodeLowering") as never;

/** The scene node that is drawn for `node`: `node` itself unless it is a descriptor. */
export function drawnSceneNode(node: AuraSceneNode): AuraSceneNode {
  const lower = (node as { readonly [SCENE_NODE_LOWERING]?: (descriptor: AuraSceneNode) => AuraSceneNode } | null | undefined)?.[SCENE_NODE_LOWERING];
  return lower ? lower(node) : node;
}

/**
 * `descriptor`, drawn as `drawn`. Whatever a builder call or a spread copy changed on the descriptor (transform, name,
 * runtime, interaction, ...) is applied to the drawn node.
 */
export function withDrawnNode<TNode extends object>(descriptor: TNode, drawn: AuraSceneNode): TNode {
  const lower = (current: Record<string, unknown>): AuraSceneNode => {
    const changed = Object.keys(current).filter((key) => current[key] !== (descriptor as Record<string, unknown>)[key]);
    return changed.length ? Object.assign({}, drawn, Object.fromEntries(changed.map((key) => [key, current[key]]))) : drawn;
  };
  return { ...descriptor, [SCENE_NODE_LOWERING]: lower };
}
