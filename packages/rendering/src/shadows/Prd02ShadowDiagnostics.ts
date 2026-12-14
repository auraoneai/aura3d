import type { RenderDevice } from "../RenderDevice";
import type { Prd02ShadowSystem, ShadowSystemConfigInput } from "./ShadowSystem";

/** Latest observed shadow frame for the C-31 `shadows` diagnostics section. */
export interface Prd02ShadowDiagnostics {
  readonly shadows: readonly {
    readonly light: string;
    readonly filter: string;
    readonly casterVariants: readonly string[];
    readonly sampled: boolean;
    /** Sun row only: cascades fitted this frame. */
    readonly cascadeCount?: number;
    /** Sun row only (SI-5): cascade indices allocated but not redrawn because no receiver can select them (PRD-2 WP-7). */
    readonly skippedCascades?: readonly number[];
  }[];
  readonly droppedFeatures: readonly string[];
}

let latestShadowDiagnostics: Prd02ShadowDiagnostics | null = null;
const shadowDiagnosticsByDevice = new WeakMap<RenderDevice, Prd02ShadowDiagnostics>();

/** Last frame's observed shadow diagnostics (null until the first update). */
export function prd02ShadowDiagnostics(device?: RenderDevice): Prd02ShadowDiagnostics | null {
  return device ? shadowDiagnosticsByDevice.get(device) ?? null : latestShadowDiagnostics;
}

export function recordPrd02ShadowDiagnostics(device: RenderDevice, diagnostics: Prd02ShadowDiagnostics): void {
  shadowDiagnosticsByDevice.set(device, diagnostics);
  latestShadowDiagnostics = diagnostics;
}

export function clearPrd02ShadowDiagnostics(device: RenderDevice): void {
  shadowDiagnosticsByDevice.delete(device);
}

export function prd02ShadowSystemDiagnostics(
  config: ShadowSystemConfigInput,
  system: Prd02ShadowSystem,
  rendered: boolean
): Prd02ShadowDiagnostics {
  const diag = system.diagnostics();
  return {
    shadows: [
      {
        light: "sun",
        filter: config.filter,
        casterVariants: diag.casterVariants,
        sampled: rendered && diag.cascadeCount > 0,
        cascadeCount: diag.cascadeCount,
        skippedCascades: [...diag.skippedCascades]
      },
      ...Array.from({ length: diag.localLights }, (_, i) => ({
        light: `local-${i}`,
        filter: config.filter,
        casterVariants: diag.casterVariants,
        sampled: rendered
      }))
    ],
    droppedFeatures: diag.droppedFeatures
  };
}
