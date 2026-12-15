import { cloneMaterialUniformValue, Texture, type UniformDataValue } from "@aura3d/rendering";
import type { AuraUniformValue } from "../nodes/types.js";

export function copyUniformValue<T extends AuraUniformValue>(value: T): T {
  // Resources retain their existing owner. Only the value data belongs to a cell.
  if (value instanceof Texture || (typeof value === "object" && "kind" in value &&
    (value.kind === "aura-texture-ref" || value.kind === "aura-asset-ref"))) return value;
  return cloneMaterialUniformValue(value as UniformDataValue) as T;
}
