import type { AuraVec3 } from "../nodes/types.js";
import { markGeneratorOnly } from "./generatorOnlyKinds.js";

/**
 * Chainable builder behind the `world.*` namespace. `toJSON()` is what
 * `scene().add(builder)` stores: by default the builder's descriptor node; a
 * builder constructed with `lower` instead returns ordinary scene nodes (group,
 * custom-geometry and instanced primitives) built from the descriptor, so
 * generators such as `world.tree` mount without a dedicated compile handler.
 * Descriptors of generator-only kinds (`world.clouds`, `weather.rain`, ...) are
 * marked so `scene().add` rejects them with an explanation.
 */
export class AuraWorldNodeBuilder<TNode extends { readonly kind: string }, TOut = TNode> {
  protected node: Record<string, unknown>;
  private readonly lowerNode: ((descriptor: TNode) => TOut) | undefined;
  constructor(node: Record<string, unknown>, lower?: (descriptor: TNode) => TOut) {
    this.node = node;
    this.lowerNode = lower;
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
  /** The builder's own descriptor (kind, id, options and transform), before any lowering to scene nodes. */
  get sourceNode(): TNode {
    return this.node as TNode;
  }
  toJSON(): TOut {
    return this.lowerNode ? this.lowerNode(this.node as TNode) : (markGeneratorOnly(this.node) as unknown as TOut);
  }
  get nodeKind(): string {
    return (this.node as { kind: string }).kind;
  }
}
