/**
 * Quality scaling for reflection and refraction captures: live reflection surfaces (`createReflectionSurface`,
 * `surfaces.reflection`) and the `surfaces.mirror` / `surfaces.glass` panes.
 *
 * The live quality tier (C-27 / PRD 11, `A3D_QR_TIERS`) scales the capture resolution and sets the capture
 * cadence; the runtime quality governor's probe-cadence step (the same cost centre cube cameras register)
 * stretches the cadence further. A lowered resolution or cadence is never silent: callers emit `note` once each
 * time it changes.
 */
import type { AuraQualityTier } from "../contracts/quality";
import type { RenderDevice } from "../RenderDevice";
import { rendererQrFlags } from "../renderer/FrameGraph";
import { prd11LiveQualityTier } from "./liveTier";
import { runtimeQualityDeviceStateFor } from "./RuntimeQualityGovernor";
import { postOnlyTierFor } from "../post/PostQualityTiers";

/** Per tier: capture resolution multiplier and capture every Nth frame. */
export const REFLECTION_CAPTURE_TIERS: Readonly<Record<AuraQualityTier, { readonly resolutionScale: number; readonly interval: number }>> = Object.freeze({
  ultra: Object.freeze({ resolutionScale: 1, interval: 1 }),
  high: Object.freeze({ resolutionScale: 1, interval: 1 }),
  medium: Object.freeze({ resolutionScale: 0.5, interval: 1 }),
  low: Object.freeze({ resolutionScale: 0.25, interval: 2 })
});

/** The smallest capture a tier scales down to (an authored resolution below it is kept). */
export const MIN_REFLECTION_CAPTURE_RESOLUTION = 64;

export interface ReflectionCaptureQuality {
  /** Effective square capture resolution. */
  readonly resolution: number;
  /** Capture every `interval` frames (1 = every frame); in between the last capture is reused. */
  readonly interval: number;
  /** Set when the tier or the governor lowered resolution or cadence below the authored values. */
  readonly note?: string;
}

/** Pure tier + governor mapping (see `REFLECTION_CAPTURE_TIERS`). */
export function reflectionCaptureQuality(authoredResolution: number, tier?: AuraQualityTier, governorInterval = 1): ReflectionCaptureQuality {
  const row = tier ? REFLECTION_CAPTURE_TIERS[tier] : REFLECTION_CAPTURE_TIERS.high;
  const scaled = Math.round(authoredResolution * row.resolutionScale);
  const resolution = Math.min(authoredResolution, Math.max(Math.min(authoredResolution, MIN_REFLECTION_CAPTURE_RESOLUTION), scaled));
  const governor = Number.isInteger(governorInterval) && governorInterval > 1 ? governorInterval : 1;
  const interval = row.interval * governor;
  const reasons: string[] = [];
  if (resolution < authoredResolution || row.interval > 1) {
    reasons.push(`quality tier "${tier}" captures at ${resolution} px (authored ${authoredResolution})${row.interval > 1 ? ` every ${row.interval} frames` : ""}`);
  }
  if (governor > 1) reasons.push(`the quality governor stretches capture cadence to every ${interval} frames`);
  return reasons.length ? { resolution, interval, note: reasons.join("; ") } : { resolution, interval };
}

/**
 * The capture quality on `device` this frame. The tier is the live C-27 tier (`renderer.quality`, `A3D_QR_TIERS`),
 * else the tier the runtime governor currently allows (`quality: "auto"`), else the post-only device tier, the same
 * sources and order post-processing reads. Registers the probe-cadence cost centre with a budgeted governor so it
 * may step reflection cadence down like cube-camera probes.
 */
export function reflectionCaptureQualityFor(device: RenderDevice, authoredResolution: number): ReflectionCaptureQuality {
  const governor = runtimeQualityDeviceStateFor(device);
  const canvas = (device as { readonly canvas?: object | null }).canvas;
  const tier = prd11LiveQualityTier(rendererQrFlags(device))?.tier ?? governor?.postTier ?? postOnlyTierFor(canvas);
  if (governor?.eligibleCosts) governor.eligibleCosts.probeCadence = true;
  return reflectionCaptureQuality(authoredResolution, tier, governor?.probeInterval ?? 1);
}
