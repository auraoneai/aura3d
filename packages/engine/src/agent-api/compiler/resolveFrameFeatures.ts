import type { AuraMaterialSpec } from "../nodes/types.js";

type Source = "primitive" | "imported" | "graph" | "override";
type SurfaceInput = Pick<AuraMaterialSpec, "roughness" | "metallic" | "metalness" | "roughnessMap" | "metalnessMap" |
  "alphaMode" | "alphaMap" | "alphaCutoff" | "normal" | "displacementMap" | "displacementScale" | "displacementBias" |
  "texCoords" | "texTransforms" | "opacity" | "texture">;
const unit = (x: number) => Math.min(1, Math.max(0, x));

export function resolveAlphaCutoff(spec?: SurfaceInput): number {
  const cutoff = spec?.alphaCutoff;
  if (cutoff !== undefined && (!Number.isFinite(cutoff) || cutoff < 0)) {
    throw new RangeError(`material alphaCutoff must be a finite number >= 0 (received ${String(cutoff)})`);
  }
  return spec?.alphaMode === "mask" || (spec?.alphaMode === undefined && cutoff !== undefined) ? cutoff ?? 0.5 : 0;
}

/** Channel identity survives animation through zero. Only layout and topology enter shader selection. */
export function resolveFrameFeatures(base: SurfaceInput = {}, source: Source = "primitive", override?: SurfaceInput,
  topology = "triangles", deformation?: { readonly current: number; readonly previous?: number }) {
  const spec = override ? { ...base, ...override } : base;
  const metallic = override?.metallic ?? override?.metalness ?? base.metallic ?? base.metalness;
  const bindings = [spec.texture, spec.normal, spec.roughnessMap, spec.metalnessMap, spec.alphaMap, spec.displacementMap] as const;
  const mode = spec.alphaMode ?? (spec.alphaCutoff === undefined ? "opaque" : "mask");
  const provenance = (authored: boolean, replaced: boolean) => replaced ? "override" : authored ? source : "default";
  return {
    roughness: unit(spec.roughness ?? 0.58), metallic: unit(metallic ?? 0),
    alphaCutoff: resolveAlphaCutoff(spec), opacity: unit(spec.opacity ?? 1), mode,
    provenance: {
      roughness: provenance(base.roughness !== undefined, override?.roughness !== undefined),
      metallic: provenance((base.metallic ?? base.metalness) !== undefined, (override?.metallic ?? override?.metalness) !== undefined)
    },
    bindings, topology, layout: JSON.stringify([mode, bindings.map(v => typeof v === "number" ? "scalar" : v != null), spec.texCoords]),
    transforms: spec.texTransforms, tangent: "tangent-space", displacementMeters: spec.displacementScale ?? 1,
    displacementBiasMeters: spec.displacementBias ?? 0, deformation
  } as const;
}

export function classifySurfaceChange(before: ReturnType<typeof resolveFrameFeatures>, after: ReturnType<typeof resolveFrameFeatures>) {
  if (before.topology !== after.topology) return "topology";
  if (before.layout !== after.layout) return "layout";
  if (before.bindings.some((v, i) => typeof v !== "number" && v !== after.bindings[i])) return "binding";
  return "scalar";
}
