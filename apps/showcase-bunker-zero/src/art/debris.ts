/** What breaks off in the bunker: how much, how big, and how many pieces each tier may keep on the floor. */
import { linearRgb, type DebrisBurst } from "../../../showcase-port-shared/settlingDebris";
import type { QualityTierName } from "./lightRig";

/** Most pieces on the floor at once: 12 triangles each, one draw. */
export const BZ_DEBRIS_LIMIT = { full: 96, reduced: 48, low: 0 } as const;
export const BZ_DEBRIS_CAPACITY = BZ_DEBRIS_LIMIT.full;

/** Full on WebGPU desktops, half on WebGL2, phones and the medium tier, none on low. */
export function bunkerDebrisLimit(tier: QualityTierName, fast: boolean): number {
  if (tier === "low") return BZ_DEBRIS_LIMIT.low;
  return tier === "medium" || !fast ? BZ_DEBRIS_LIMIT.reduced : BZ_DEBRIS_LIMIT.full;
}

/** Raised grates and the flooded slab stand 8 cm over the floor. */
export const bunkerDebrisGround = (cell: string): number => (cell === "," ? 0.08 : 0.004);

type Kind = "wallChips" | "crate" | "barrel" | "blast" | "pushWall";
export const BZ_DEBRIS: Readonly<Record<Kind, Omit<DebrisBurst, "at">>> = {
  wallChips: { count: 7, speed: [1, 3.2], spread: 0.7, size: [0.035, 0.1], color: linearRgb("#a39c8c"), seconds: 7 },
  crate: { count: 20, speed: [1.5, 4.5], spread: 1, size: [0.16, 0.42], shape: [1, 0.12, 0.26], color: linearRgb("#8a5f38"), seconds: 7 },
  barrel: { count: 12, speed: [2.5, 6.5], spread: 1, size: [0.12, 0.3], shape: [1, 0.1, 0.7], color: linearRgb("#6d4527"), seconds: 7 },
  blast: { count: 16, speed: [2, 6], spread: 0.9, size: [0.05, 0.16], color: linearRgb("#7d776b"), seconds: 7 },
  pushWall: { count: 14, speed: [0.4, 1.8], spread: 0.8, size: [0.05, 0.15], color: linearRgb("#a39c8c"), seconds: 6 }
};
