import { Texture } from "./Texture";
import { isTextureBinding, type TextureBinding } from "./TextureBinding";

export type UniformSetValue = number | boolean | Texture | TextureBinding
  | Float32Array | Int32Array | Uint32Array | readonly UniformSetValue[] | UniformSet;
export interface UniformSet { readonly [name: string]: UniformSetValue }
export type UniformCollisionPolicy = "error" | "keep" | "replace";

function copy(value: UniformSetValue, path: Set<object>): UniformSetValue {
  if (typeof value === "number" || typeof value === "boolean" || value instanceof Texture || isTextureBinding(value)) return value;
  if (value instanceof Float32Array || value instanceof Int32Array || value instanceof Uint32Array) return value.slice();
  if (!value || typeof value !== "object" || path.has(value) || path.size > 128) {
    throw new TypeError("Uniform sets require acyclic data, numbers, booleans or borrowed textures");
  }
  path.add(value);
  try {
    if (Array.isArray(value)) return Array.from(value, item => copy(item, path));
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError("Unsupported uniform object");
    const result: Record<string, UniformSetValue> = Object.create(prototype);
    for (const [key, item] of Object.entries(value)) {
      Object.defineProperty(result, key, { value: copy(item, path), writable: true, configurable: true, enumerable: true });
    }
    return result;
  } finally {
    path.delete(value);
  }
}

function compatible(a: UniformSetValue, b: UniformSetValue): boolean {
  if (typeof a !== "object" || typeof b !== "object") return typeof a === typeof b;
  if (a instanceof Texture || b instanceof Texture) return a instanceof Texture && b instanceof Texture && a.dimension === b.dimension;
  if (isTextureBinding(a) || isTextureBinding(b)) return isTextureBinding(a) && isTextureBinding(b)
    && (a.expectedDimension ?? a.texture?.dimension) === (b.expectedDimension ?? b.texture?.dimension);
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return ArrayBuffer.isView(a) && ArrayBuffer.isView(b)
    && a.constructor === b.constructor && a.byteLength === b.byteLength;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b)
    && a.length === b.length && a.every((item, index) => compatible(item, b[index]));
  return Object.keys(a).length === Object.keys(b).length
    && Object.entries(a).every(([key, item]) => Object.hasOwn(b, key) && compatible(item, (b as UniformSet)[key]!));
}

/** Copy all data, including nested typed arrays. Texture and TextureBinding instances are borrowed at every depth. */
export function cloneUniforms<T extends UniformSet>(uniforms: T): T {
  return copy(uniforms, new Set()) as T;
}

type UniformKeys<T> = T extends UniformSet ? keyof T : never;
type MergedUniforms<T extends readonly UniformSet[]> = {
  [K in UniformKeys<T[number]>]: Extract<T[number], Record<K, unknown>>[K]
};

/** Merge top-level fields. Arrays and structs are whole values. Even explicit keep/replace requires an identical shape. */
export function mergeUniforms<T extends readonly UniformSet[]>(groups: T, collision: UniformCollisionPolicy = "error"): MergedUniforms<T> {
  if (!["error", "keep", "replace"].includes(collision)) throw new TypeError("Unknown uniform collision policy");
  const result: Record<string, UniformSetValue> = Object.create(null);
  for (const group of groups) {
    for (const [key, item] of Object.entries(cloneUniforms(group))) {
      if (Object.hasOwn(result, key)) {
        if (collision === "error") throw new Error(`Duplicate uniform: ${key}`);
        if (!compatible(result[key]!, item)) throw new TypeError(`Incompatible uniform: ${key}`);
        if (collision === "keep") continue;
      }
      result[key] = item;
    }
  }
  return result as MergedUniforms<T>;
}

export const UniformsUtils = Object.freeze({ clone: cloneUniforms, merge: mergeUniforms });
