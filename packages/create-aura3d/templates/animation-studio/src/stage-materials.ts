/**
 * stage-materials.ts: material families on the broadcast stage host.
 *
 * Gives a set piece's `materialFamily` its surface response on `createAuraApp` stages, and applies
 * `set.enhancement641.materialFamilyRemap` so a matched control take really removes the material.
 */
import type { SetMaterialFamily } from "./episode-document";

export interface StageSurface {
  readonly roughness: number;
  readonly metallic: number;
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
}
export type FamilyRemap = Partial<Record<SetMaterialFamily, SetMaterialFamily>>;

const FAMILY_SURFACE: Readonly<Partial<Record<SetMaterialFamily, StageSurface>>> = {
  velvet: { roughness: 0.96, metallic: 0 },
  subsurface: { roughness: 0.52, metallic: 0 },
  carPaint: { roughness: 0.34, metallic: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 },
  galvanizedZinc: { roughness: 0.46, metallic: 0.86 },
  wetPavement: { roughness: 0.18, metallic: 0.02, clearcoat: 0.9, clearcoatRoughness: 0.06 },
  brushedMetal: { roughness: 0.28, metallic: 0.9 },
  ceramic: { roughness: 0.26, metallic: 0.04, clearcoat: 0.35, clearcoatRoughness: 0.16 },
  wood: { roughness: 0.62, metallic: 0.02 },
  meadowClover: { roughness: 0.92, metallic: 0 }
};
/** What a surface becomes when a control swaps its family for "standard". */
const PLAIN: StageSurface = { roughness: 0.78, metallic: 0.04 };

/** Families the hand-built stages contain; absent templates build from `set.pieces` families. */
export const STAGE_TEMPLATE_FAMILIES: Readonly<Record<string, readonly SetMaterialFamily[]>> = {
  "broadcast-desk": ["wetPavement", "brushedMetal"],
  "history-diorama": [],
  "cosmic-stage": []
};

/** Surface for a set piece: its family's response, after any remap. */
export function pieceSurface(family: SetMaterialFamily | undefined, base: StageSurface, remap: FamilyRemap = {}): StageSurface {
  const from = family ?? "standard";
  const to = remap[from] ?? from;
  if (to === "standard") return to === from ? base : PLAIN;
  return FAMILY_SURFACE[to] ?? base;
}

/** Surface for a hand-tuned stage material: untouched unless the remap swaps its family. */
export function tunedSurface<T extends StageSurface>(family: SetMaterialFamily, spec: T, remap: FamilyRemap = {}): T {
  const to = remap[family];
  if (!to || to === family) return spec;
  const { clearcoat: _coat, clearcoatRoughness: _coatRoughness, ...rest } = spec;
  return { ...rest, ...(to === "standard" ? PLAIN : FAMILY_SURFACE[to] ?? PLAIN) } as T;
}
