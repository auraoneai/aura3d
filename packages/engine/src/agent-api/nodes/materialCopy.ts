import type { AuraCustomMaterialSpec, AuraMaterialSpec } from "./types.js";

const DEFAULTS = Symbol.for("aura3d.presetDefaults");
export const MATERIAL_COPY_CERTIFY_KEY = Symbol.for("aura3d.material.copyCertify");

type CopyCertifier = (source: AuraCustomMaterialSpec, copy: AuraCustomMaterialSpec) => void;

/** Own value data, including uniform buffers. Resource handles retain their lifetime and identity. */
function copyValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (!value || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return structuredClone(value);
  if (Array.isArray(value)) {
    const result: unknown[] = [];
    seen.set(value, result);
    for (const entry of value) result.push(copyValue(entry, seen));
    return result;
  }
  const source = value as Record<string, unknown>;
  const proto = Object.getPrototypeOf(source);
  if (
    (proto !== Object.prototype && proto !== null) ||
    source.kind === "aura-texture-ref" ||
    source.kind === "aura-asset-ref" ||
    typeof source.dispose === "function"
  ) {
    return value;
  }
  const result = Object.create(proto) as Record<string, unknown>;
  seen.set(value, result);
  for (const [key, entry] of Object.entries(source)) {
    Object.defineProperty(result, key, { value: copyValue(entry, seen), writable: true, enumerable: true, configurable: true });
  }
  return result;
}

/** Copy-on-write spec editing. Preset defaults cease to be inherited when explicitly replaced. */
export function copyMaterialSpec(source: AuraMaterialSpec, changes: Partial<AuraMaterialSpec> = {}): AuraMaterialSpec {
  const merged = { ...source, ...changes };
  const result = copyValue(merged, new WeakMap()) as AuraMaterialSpec;
  if (merged.custom && result.custom) {
    const certify = (globalThis as Record<symbol, CopyCertifier | undefined>)[MATERIAL_COPY_CERTIFY_KEY];
    certify?.(merged.custom, result.custom);
  }
  const defaults = (source as { [DEFAULTS]?: ReadonlySet<string> })[DEFAULTS];
  if (defaults) {
    Object.defineProperty(result, DEFAULTS, {
      value: new Set([...defaults].filter((key) => !Object.prototype.hasOwnProperty.call(changes, key))),
      enumerable: true
    });
  }
  return Object.freeze(result);
}
