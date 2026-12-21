/**
 * C-31 — diagnostics sections (CONTRACTS.md). Provider: PRD 15 (custodian). Flag: none.
 * AuraDiagnostics (index.ts:10377) gains optional members for every key below in PR 0a.
 */

import type { RegistryEntry } from "@aura3d/rendering/contracts";
import { createRegistry } from "@aura3d/rendering/contracts";
import type { AuraApp } from "../agent-api/nodes/types/runtime.js";
import type { AuraRendererDiagnosticReport } from "../agent-api/nodes/types.js";
import type { AuraPostPresetId } from "./post";

/**
 * The look a mounted app is rendering with, as the engine assembles it for `app.diagnostics().appliedLook` when that
 * diagnostics section is enabled: exposure, tone mapping, environment intensity and background kind, the shadow
 * state, whether only fallback lights are active, the render path and the pixel ratio. A number the renderer has not
 * reported is `NaN`. The engine sets both environment intensities to the same value and reports the render path as
 * `"production"` or `"safe-basic"` only.
 */
export interface AppliedLookReport { readonly exposure: number; readonly toneMapping: "aces-filmic" | "agx" | "neutral" | "reinhard" | "none"; readonly environment: { readonly specularIntensity: number; readonly diffuseIntensity: number; readonly background: "color" | "hdri" | "sky" }; readonly shadows: ShadowReport | null; readonly fallbackLightsActive: boolean; readonly renderPath: "production" | "safe-basic" | "lean" | "compat-preset"; readonly pixelRatio: number; }
/**
 * The shadow state inside an applied look report: whether a shadow map was rendered and sampled, its size, and the
 * name or label of the shadow caster. `strength` is always `null` in the report the engine builds.
 */
export interface ShadowReport { readonly mapRendered: boolean; readonly mapSampled: boolean; readonly mapSize: number | null; readonly strength: number | null; readonly casterName: string | null; }
export interface DiagnosticsSection<T = unknown> extends RegistryEntry { readonly id: string; readonly key: AuraDiagnosticsSectionKey; collect(app: AuraApp, renderer?: AuraRendererDiagnosticReport): T; }
export type AuraDiagnosticsSectionKey =
  | "output" | "resolution" | "programs" | "frameAllocations" | "transparency" // PRD 01
  | "lighting" | "shadows"                                               // PRD 02
  | "post" | "exposure"                                                  // PRD 03
  | "materials"                                                          // PRD 04
  | "assets"                                                             // PRD 05
  | "animation"                                                          // PRD 06
  | "effects" | "atmosphere"                                             // PRD 07
  | "camera" | "loop"                                                    // PRD 08
  | "game"                                                               // PRD 09
  | "world"                                                              // PRD 10
  | "frame" | "renderer.batching" | "quality"                            // PRD 11
  | "appliedLook" | "frameTiming"                                        // PRD 12 (assembled from others)
  | "look"                                                               // PRD 13
  | "degradations" | "compiledFeatures" | "qrFlags";                     // PRD 15

const diagnosticsSections = createRegistry<DiagnosticsSection>("diagnosticsSections");

export function registerDiagnosticsSection<T>(section: DiagnosticsSection<T>): () => void {
  return diagnosticsSections.register(section as DiagnosticsSection<unknown>);
}

/** Section keys, in declaration order — used by the C-31 stub and the ownership check. */
export const DIAGNOSTICS_SECTION_KEYS: readonly AuraDiagnosticsSectionKey[] = [
  "output", "resolution", "programs", "frameAllocations", "transparency",
  "lighting", "shadows",
  "post", "exposure",
  "materials",
  "assets",
  "animation",
  "effects", "atmosphere",
  "camera", "loop",
  "game",
  "world",
  "frame", "renderer.batching", "quality",
  "appliedLook", "frameTiming",
  "look",
  "degradations", "compiledFeatures", "qrFlags"
];

export function diagnosticsSectionsAll(): readonly DiagnosticsSection<unknown>[] {
  return diagnosticsSections.all();
}
