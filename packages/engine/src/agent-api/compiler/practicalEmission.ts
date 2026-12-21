// PRD 10 C-10: `practical: true` on a material spec marks its emission as a practical light (a lamp, a neon sign, a sun
// prop) that follows the time-of-day / biome practical scale: emission dims in daylight and brightens at night. The
// primitive compiler records each practical material's authored emission strength here; a collect-phase frame
// contributor rewrites the emission uniform to `base × scale` each frame (uniform writes only, never a remount).
//
// The scale comes from a provider the world lane installs (lanes/prd10.ts): the active biome rig's `practicalScale`
// (`world.biome({ overrides: { practicalScale } })`, rig default 1) times the time-of-day `practicalScaleFor(sun)`
// of the first `world.timeOfDay` node. With no provider, no biome and no time-of-day node the scale is 1, so a
// practical material draws exactly as authored. The contributor is gated on `A3D_QR_WORLD_BIOME` (the flag that
// compiles biome / time-of-day nodes, the only scale sources) and registered on the first practical material.

import { registerFrameContributor, type FrameContributor } from "@aura3d/rendering/contracts";
import type { RenderItem } from "@aura3d/rendering";

interface PracticalTarget { readonly uniform: string; readonly base: number; }

type ParameterMaterial = { setParameter(name: string, value: number): void; getParameter(name: string): unknown };

const practicalTargets = new WeakMap<object, PracticalTarget>();
let practicalScaleProvider: (() => number) | null = null;
let releaseContributor: (() => void) | null = null;

/** Install (or clear) the practical-scale source. Returns a release that restores the previous provider. */
export function setPracticalScaleProvider(provider: (() => number) | null): () => void {
  const previous = practicalScaleProvider;
  practicalScaleProvider = provider;
  return () => { if (practicalScaleProvider === provider) practicalScaleProvider = previous; };
}

/** This frame's practical scale: the provider's value (finite, clamped to [0, 16]) or 1 without a provider. */
export function currentPracticalScale(): number {
  const raw = practicalScaleProvider?.();
  return typeof raw === "number" && Number.isFinite(raw) ? Math.min(16, Math.max(0, raw)) : 1;
}

/** Mark a material's `uniform` (authored value `base`) as practical emission and install the contributor. */
export function notePracticalEmission<T extends object>(material: T, uniform: string, base: number): T {
  practicalTargets.set(material, { uniform, base });
  releaseContributor ??= registerFrameContributor(PRACTICAL_EMISSION_CONTRIBUTOR);
  return material;
}

/** The practical record of a material, if any (diagnostics and tests). */
export function practicalEmissionOf(material: object | undefined): PracticalTarget | undefined {
  return material ? practicalTargets.get(material) : undefined;
}

/** Write `base × scale` into every practical material the items draw with; returns the number of writes. */
export function applyPracticalEmission(items: readonly RenderItem[], scale: number): number {
  let writes = 0;
  const seen = new Set<object>();
  for (const item of items) {
    const material = item.material as unknown as ParameterMaterial | undefined;
    if (!material || seen.has(material)) continue;
    seen.add(material);
    const target = practicalTargets.get(material);
    if (!target) continue;
    const value = target.base * scale;
    if (material.getParameter(target.uniform) === value) continue;
    material.setParameter(target.uniform, value);
    writes += 1;
  }
  return writes;
}

export const PRACTICAL_EMISSION_CONTRIBUTOR: FrameContributor = {
  id: "prd10.practicalEmission",
  owner: "prd10",
  flag: "A3D_QR_WORLD_BIOME",
  phases: ["collect"],
  // After prd10.world (order 10), which advances time of day for this frame.
  order: 20,
  collect(items) {
    applyPracticalEmission(items, currentPracticalScale());
    return items;
  }
};
