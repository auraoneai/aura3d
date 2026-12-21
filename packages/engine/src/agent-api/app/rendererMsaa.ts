/**
 * `createAuraApp({ renderer: { msaa } })`: pins the forward-target sample count for a canvas. The post bridge resolves
 * anti-aliasing with `runtimeQuality.pinnedSampleCount` (`resolvePostAntiAlias`), on WebGL2 and WebGPU alike, so the pin
 * goes into the canvas's runtime-quality state before the first compile. `msaa: 1` also records a canvas context
 * without MSAA, which keeps the mount off the direct canvas-MSAA path. The resolved count, and why a 4x request fell
 * back, is read live from the submitted post record for `diagnostics().rendererMount.msaa`.
 */
import { ensureRuntimeQualityState } from "@aura3d/rendering";
import type { AuraRendererMountDiagnostics, AuraRendererMsaaOption } from "../nodes/types.js";
import { recordCanvasContextMsaa } from "./renderPath.js";

/** `renderer.msaa` as a sample count; `undefined` when unset. Malformed values throw. */
export function resolveRendererMsaaOption(option: unknown): 1 | 4 | undefined {
  if (option === undefined) return undefined;
  if (option === true) return 4;
  if (option === false) return 1;
  const samples = option && typeof option === "object" ? (option as { readonly samples?: unknown }).samples : option;
  if (samples === 1 || samples === 4) return samples;
  throw new RangeError(`renderer.msaa must be 1, 4, a boolean or { samples: 1 | 4 }; got ${JSON.stringify(option)}`);
}

export function applyRendererMsaa(
  canvas: object,
  option: AuraRendererMsaaOption | undefined,
  submitted: () => { readonly authored: { readonly resolvedAntiAlias?: { readonly sampleCount: number; readonly reason?: string } | null } } | null,
  warn: (message: string) => void
): AuraRendererMountDiagnostics["msaa"] | undefined {
  const requested = resolveRendererMsaaOption(option);
  if (requested === undefined) return undefined;
  ensureRuntimeQualityState(canvas).pinnedSampleCount = requested;
  if (requested === 1) recordCanvasContextMsaa(canvas, false);
  let warned = false;
  return {
    requested,
    get resolved() { return submitted()?.authored.resolvedAntiAlias?.sampleCount ?? null; },
    get reason() {
      const resolved = submitted()?.authored.resolvedAntiAlias;
      if (!resolved || resolved.sampleCount === requested) return undefined;
      const reason = resolved.reason ?? "unavailable";
      if (!warned) {
        warned = true;
        warn(`MSAA_REQUEST_UNAVAILABLE: renderer.msaa asked for ${requested}x; the frame resolved ${resolved.sampleCount}x (${reason}).`);
      }
      return reason;
    }
  };
}
