import type { AuraSceneNode, AuraVec3 } from "../nodes/types.js";
import { SCENE_NODE_LOWERING } from "../nodes/sceneNodeLowering.js";
import { markGeneratorOnly } from "./generatorOnlyKinds.js";

/**
 * Chainable builder behind the `world.*` namespace. `toJSON()` is the builder's descriptor (kind, id, options and
 * transform). A builder constructed with `lower` draws ordinary scene nodes built from that descriptor (group,
 * custom-geometry and instanced primitives), so generators such as `world.tree` mount without a dedicated compile
 * handler: `scene().add`, `group` and `app.nodes.add` mount the lowered node.
 */
export class AuraWorldNodeBuilder<TNode extends { readonly kind: string }> {
  protected node: Record<string, unknown>;
  constructor(node: Record<string, unknown>, lower?: (descriptor: TNode) => AuraSceneNode) {
    this.node = lower ? { ...node, [SCENE_NODE_LOWERING]: lower } : node;
  }
  position(x: number, y: number, z: number): this {
    this.node = { ...this.node, position: [x, y, z] };
    return this;
  }
  rotate(x: number, y: number, z: number): this {
    this.node = { ...this.node, rotation: [x, y, z] };
    return this;
  }
  scale(value: number | AuraVec3): this {
    this.node = { ...this.node, scale: value };
    return this;
  }
  name(value: string): this {
    this.node = { ...this.node, name: value };
    return this;
  }
  toJSON(): TNode {
    return markGeneratorOnly(this.node) as unknown as TNode;
  }
  get nodeKind(): string {
    return (this.node as { kind: string }).kind;
  }
}
