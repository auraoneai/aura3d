import { localShadowFilter, sunShadowFilter } from "./ReceiverFilter";
import type { DirectionalCascadeFit } from "./DirectionalCascadeFitter";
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

/** Separate targets cover the entire UV square. Never expose mutable GPU staging arrays. */
export function cascadeSnapshot(fits: readonly DirectionalCascadeFit[]) {
  const camera = fits[0]?.splitCamera;
  if (!camera) return undefined;
  return Object.freeze({
    camera: Object.freeze({ ...camera, viewProjectionMatrix: Object.freeze(Array.from(camera.viewProjectionMatrix)) }),
    fits: Object.freeze(fits.map(fit => Object.freeze({
      index: fit.index, splitNear: fit.splitNear!, splitFar: fit.splitFar, blendStart: fit.blendStart,
      texelWorld: fit.texelWorld, atlas: Object.freeze([0, 0, 1, 1] as const),
      drawViewProjection: Object.freeze(Array.from(fit.drawViewProjection)),
      viewProjection: Object.freeze(Array.from(fit.viewProjection))
    })))
  });
}

/** Latest observed shadow frame for the C-31 `shadows` diagnostics section. */
export interface Prd02ShadowDiagnostics {
  readonly variancePassCount?: number;
  readonly shadows: readonly {
    readonly light: string;
    readonly filter: string;
    readonly filterVersion?: "6.1";
    readonly radius?: number;
    readonly taps?: number;
    readonly maxRadius?: number;
    readonly blockerTaps?: number;
    readonly lightSize?: number;
    readonly fallbackTaps?: number;
    readonly fallbackReceivers?: readonly string[];
    readonly fallback?: string;
    readonly blurSamples?: number;
    readonly casterVariants: readonly string[];
    readonly sampled: boolean;
    /** Per-face submissions in +X, -X, +Y, -Y, +Z, -Z order, or one entry for a spot. */
    readonly faceDrawCounts?: readonly number[];
    readonly reused?: boolean;
    readonly receiver?: ReturnType<typeof localReceiver>;
    readonly camera?: { readonly near?: number; readonly far?: number; readonly fov?: number; readonly width: number; readonly height: number; readonly clamped?: boolean };
    /** Sun row only: cascades fitted this frame. */
    readonly cascadeCount?: number;
    readonly requestedCascadeCount?: number;
    readonly resolvedCascadeCount?: number;
    readonly cascadeReductionReason?: string;
    readonly cascadeFrame?: ReturnType<typeof cascadeSnapshot>;
    /** Sun row only (SI-5): cascade indices allocated but not redrawn because no receiver can select them (PRD-2 WP-7). */
    readonly skippedCascades?: readonly number[];
    /** Sun row only, `shadows.vsm`: per-level page counts (needed / kept from earlier frames / redrawn this frame). */
    readonly virtualShadowMap?: ReturnType<Prd02ShadowSystem["diagnostics"]>["virtualShadowMap"];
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
  const fits = system.cascadeFits();
  const first = fits[0];
  let snapshot: ReturnType<typeof cascadeSnapshot>;
  return {
    variancePassCount: reused ? 0 : diag.variancePassCount,
    shadows: [
      {
        light: "sun",
        receiver: { intensity: config.strength, bias: config.autoBias ? undefined : config.bias, normalBias: config.normalBias, normalBiasUnits: config.normalBiasUnits ?? "texel" },
        ...(first ? { camera: { near: first.near, far: first.far, width: config.mapSize, height: config.mapSize, clamped: config.mapSizeClamped ?? false } } : {}),
        filterVersion: "6.1",
        ...sunShadowFilter(config),
        ...(config.filter === "vsm" ? { blurSamples: config.variance?.blurSamples ?? 7 } : {}),
        casterVariants: diag.casterVariants,
        sampled: rendered && diag.cascadeCount > 0,
        cascadeCount: diag.cascadeCount,
        requestedCascadeCount: config.requestedCascadeCount ?? config.cascades,
        resolvedCascadeCount: diag.cascadeCount,
        cascadeReductionReason: diag.cascadeCount === 0 ? "no-sun" : config.cascadeReductionReason,
        get cascadeFrame() { return snapshot ??= cascadeSnapshot(fits); },
        skippedCascades: [...diag.skippedCascades],
        ...(diag.virtualShadowMap ? { virtualShadowMap: diag.virtualShadowMap } : {})
      },
      ...[...new Set(diag.tileDraws.map(tile => tile.lightIndex))].map((index, i) => {
        const light = localLights.get(system)?.[index];
        const { code: _code, ...kernel } = localShadowFilter(light?.localShadow);
        return {
          light: `local-${i}`,
          reused: reused || diag.tileDraws.some(tile => tile.lightIndex === index && tile.reused),
          faceDrawCounts: diag.tileDraws.filter(tile => tile.lightIndex === index).map(tile => reused ? 0 : tile.draws),
          receiver: localReceiver(light),
          ...(diag.slots[i] ? { camera: localCamera(diag.slots[i]!) } : {}),
          filterVersion: "6.1" as const,
          ...kernel,
          ...(diag.localVariance[i] ? { filter: "vsm", blurSamples: diag.localVariance[i]!.blurSamples } : {}),
          casterVariants: diag.casterVariants,
          sampled: rendered
        };
      })
    ],
    droppedFeatures: config.mapSizeClamped ? [...diag.droppedFeatures, "shadow.mapSize.clamped:sun"] : diag.droppedFeatures
  };
}

function localCamera(slot: import("./LocalShadowBlocks").LocalShadowSlot) {
  const { near, far, fov, rect, clamped } = slot;
  return { near, far, fov, clamped, width: rect.width / (slot.kind === "cube" ? 3 : 1), height: rect.height / (slot.kind === "cube" ? 2 : 1) };
}
