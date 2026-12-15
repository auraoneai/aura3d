import type { RenderDevice } from "../RenderDevice";
import type { Prd02ShadowSystem, ShadowSystemConfigInput } from "./ShadowSystem";

import type { CollectedLight } from "../LightCollector";

const localLights = new WeakMap<Prd02ShadowSystem, readonly CollectedLight[]>();
export function recordLocalShadowReceivers(system: Prd02ShadowSystem, lights: readonly CollectedLight[]): void {
  localLights.set(system, lights);
}

/** Read the receiver at diagnostics time so a frozen depth map can reflect gain edits. */
function localReceiver(light?: CollectedLight) {
  const settings = light?.localShadow;
  return {
    intensity: settings?.intensity ?? 1, bias: settings?.bias,
    normalBias: settings?.normalBias ?? 1, normalBiasUnits: settings?.normalBiasUnits ?? "texel" as const
  };
}

/** Latest observed shadow frame for the C-31 `shadows` diagnostics section. */
export interface Prd02ShadowDiagnostics {
  readonly variancePassCount?: number;
  readonly shadows: readonly {
    readonly light: string;
    readonly filter: string;
    readonly blurSamples?: number;
    readonly casterVariants: readonly string[];
    readonly sampled: boolean;
    readonly receiver?: ReturnType<typeof localReceiver>;
    readonly camera?: { readonly near?: number; readonly far?: number; readonly fov?: number; readonly width: number; readonly height: number; readonly clamped?: boolean };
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
  rendered: boolean,
  reused = false
): Prd02ShadowDiagnostics {
  const diag = system.diagnostics();
  const first = system.cascadeFits()[0];
  return {
    variancePassCount: reused ? 0 : diag.variancePassCount,
    shadows: [
      {
        light: "sun",
        receiver: { intensity: config.strength, bias: config.autoBias ? undefined : config.bias, normalBias: config.normalBias, normalBiasUnits: config.normalBiasUnits ?? "texel" },
        ...(first ? { camera: { near: first.near, far: first.far, width: config.mapSize, height: config.mapSize, clamped: config.mapSizeClamped ?? false } } : {}),
        filter: config.filter,
        ...(config.filter === "vsm" ? { blurSamples: config.variance?.blurSamples ?? 7 } : {}),
        casterVariants: diag.casterVariants,
        sampled: rendered && diag.cascadeCount > 0,
        cascadeCount: diag.cascadeCount,
        skippedCascades: [...diag.skippedCascades]
      },
      ...Array.from({ length: diag.localLights }, (_, i) => ({
        light: `local-${i}`,
        receiver: localReceiver(localLights.get(system)?.[diag.slots[i]?.lightIndex ?? i]),
        ...(diag.slots[i] ? { camera: localCamera(diag.slots[i]!) } : {}),
        filter: diag.localVariance[i] ? "vsm" : "pcf",
        ...(diag.localVariance[i] ? { blurSamples: diag.localVariance[i]!.blurSamples } : {}),
        casterVariants: diag.casterVariants,
        sampled: rendered
      }))
    ],
    droppedFeatures: config.mapSizeClamped ? [...diag.droppedFeatures, "shadow.mapSize.clamped:sun"] : diag.droppedFeatures
  };
}

function localCamera(slot: import("./LocalShadowBlocks").LocalShadowSlot) {
  const { near, far, fov, rect, clamped } = slot;
  return { near, far, fov, clamped, width: rect.width / (slot.kind === "cube" ? 3 : 1), height: rect.height / (slot.kind === "cube" ? 2 : 1) };
}
