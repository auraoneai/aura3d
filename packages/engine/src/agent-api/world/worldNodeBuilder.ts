import type { AuraVec3 } from "../nodes/types.js";

export class AuraWorldNodeBuilder<TNode extends { readonly kind: string }> {
  protected node: Record<string, unknown>;
  constructor(node: Record<string, unknown>) {
    this.node = node;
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
    return this.node as TNode;
  }
  get nodeKind(): string {
    return (this.node as { kind: string }).kind;
  }
}
