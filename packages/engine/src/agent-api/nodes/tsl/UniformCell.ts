import { cloneMaterialUniformValue, Texture, type UniformDataValue } from "@aura3d/rendering";
import type { AuraRuntimeNodeHandle, AuraUniformValue } from "../types.js";

function copy<T extends AuraUniformValue>(value: T): T {
  // Resources retain their existing owner. Only the value data belongs to a cell.
  if (value instanceof Texture || (typeof value === "object" && "kind" in value &&
    (value.kind === "aura-texture-ref" || value.kind === "aura-asset-ref"))) return value;
  return cloneMaterialUniformValue(value as UniformDataValue) as T;
}

/** A snapshot value with explicit material bindings. Assign a new value to publish an edit. */
export class UniformCell<T extends AuraUniformValue> {
  private current: T;
  private readonly bindings = new Set<(value: T) => void>();

  constructor(value: T) { this.current = copy(value); }
  get value(): T { return copy(this.current); }
  set value(value: T) {
    const next = copy(value);
    for (const write of this.bindings) write(copy(next));
    this.current = next;
  }

  /** Independent data, no inherited subscriptions, shared texture identity. */
  clone(): UniformCell<T> { return new UniformCell(this.current); }

  /** Synchronize immediately and on assignment. The returned function removes only this binding. */
  bind(handle: Pick<AuraRuntimeNodeHandle, "setUniform">, name: string): () => void {
    if (!handle.setUniform) throw new TypeError("Uniform binding requires a material handle with setUniform.");
    const write = (value: T) => handle.setUniform!(name, value);
    write(this.value);
    this.bindings.add(write);
    return () => { this.bindings.delete(write); };
  }

  dispose(): void { this.bindings.clear(); }
}

export function uniformCell<T extends AuraUniformValue>(value: T): UniformCell<T> {
  return new UniformCell(value);
}
