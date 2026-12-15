import { foldIrradianceBasis, sh9Basis } from "@aura3d/rendering";
import type { AuraVec3 } from "./nodes/types.js";

export type Probe = Float32Array | readonly number[] | readonly AuraVec3[];

// Pre-fold the engine's signed SH basis constants into each RGB texel. At (1,1,1)
// the polynomial terms are all 1 except 3z²−1 and x²−y². Evaluate the latter at (1,0,0).
export function probeStripData(cells: readonly Probe[], mode?: "radiance" | "irradiance") {
  const basis = mode === "radiance" ? sh9Basis : foldIrradianceBasis;
  const scale = basis(1,1,1);
  scale[6] = scale[6]! / 2;
  scale[8] = basis(1,0,0)[8]!;
  const data = new Float32Array(36 * cells.length);
  cells.forEach((cell, row) => {
    const values = cell instanceof Float32Array ? cell : cell.flat();
    if (values.length !== 27) throw new RangeError("Each probe requires nine RGB coefficients.");
    for (let i = 0; i < 27; i++) {
      const k = Math.floor(i / 3);
      const offset = row * 36 + 4 * k + i % 3;
      data[offset] = values[i]! * scale[k]!;
      if (!Number.isFinite(data[offset])) throw new RangeError("Probe coefficients must be finite.");
    }
  });
  return data;
}
