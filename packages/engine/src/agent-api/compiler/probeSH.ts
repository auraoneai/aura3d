import type { AuraLightNode } from "../nodes/types.js";

/** Sum in incident-radiance space. The shared shader pack folds the cosine kernel exactly once. */
export function sumProbeSH(nodes: readonly { readonly kind: string }[], residual?: Float32Array): Float32Array | undefined {
  let sum: Float64Array | undefined;
  for (const item of nodes) {
    if (item.kind !== "light") continue;
    const node = item as AuraLightNode;
    if (node.light !== "probe" || !node.sh) continue;
    const intensity = node.intensity ?? 1;
    if (node.sh.length !== 27 || !Number.isFinite(intensity) || intensity < 0 ||
        (node.shSpace !== undefined && node.shSpace !== "radiance" && node.shSpace !== "irradiance")) {
      throw new RangeError("lightProbe requires 27 SH9 values, valid shSpace and nonnegative intensity");
    }
    sum ??= residual ? Float64Array.from(residual) : new Float64Array(27);
    for (let i = 0; i < 27; i++) {
      const value = node.sh[i]!;
      if (!Number.isFinite(value)) throw new RangeError("lightProbe coefficients must be finite");
      const scale = node.shSpace === "irradiance" ? (i < 3 ? Math.PI : i < 12 ? 2 * Math.PI / 3 : Math.PI / 4) : 1;
      sum[i] = sum[i]! + value * intensity / scale;
    }
  }
  if (!sum) return residual;
  const packed = Float32Array.from(sum);
  if (!packed.every(Number.isFinite)) throw new RangeError("lightProbe radiance exceeds float32 range");
  return packed;
}
