import type { AuraMaterialSpec } from "../nodes/types.js";

/** Linear radiance multiplier shared by textured and untextured PBR. */
export function materialEmission(spec?: AuraMaterialSpec, mapped = false): number {
  return Math.max(0, spec?.emissiveIntensity ?? (spec?.emissive || mapped ? spec?.emissiveProfile === "legacy-6.0" ? 1.35 : 1 : 0));
}
