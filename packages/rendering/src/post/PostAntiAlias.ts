/**
 * PRD-03 §7.2 — C-27 → C-13 tier AA resolution.
 *
 * One call per frame resolves the anti-aliasing mode and the forward-target
 * sample count from the C-27 tier row, the authored `effects.antiAlias` mode
 * and two runtime facts: rendered pixel count and C-14 velocity coverage.
 * Rules (PRD-03 §6.5):
 *  - MSAA wins below the pixel guard (≤ 2.4 Mpx) for the C-27 `msaaSamples: 4`
 *    tiers, and Ultra falls back to it when velocity coverage fails.
 *  - TAA needs every item that moved since last frame to carry C-14 history;
 *    static scenes (moving === 0) always qualify.
 *  - SMAA 1x fills the gap: MSAA blocked by the pixel guard while TAA is not
 *    allowed.
 *  - FXAA is the C-27 Low default. Unless exact is set, an explicit FXAA request is honored only
 *    when MSAA cannot run (tier has no MSAA samples, or the pixel guard
 *    blocks it): on an MSAA-capable tier MSAA wins instead
 *    (`FXAA_OVERRIDDEN_BY_MSAA`, 4.0 Live Fix E4) so authored FXAA can never
 *    silently discard the tier's multisampled target. Resolved `fxaa`
 *    always returns `sampleCount: 1`.
 *  - `off` is explicit only.
 *  - Moving High to TAA is CCR-03-4 and is *not* assumed: a `postAntiAlias:
 *    "none"` tier never resolves to `taa` in `auto` mode.
 */

import type { AuraQualityTier, AuraQualityTierSettings } from "../contracts/quality";
import type { PostPipelineOptions } from "../contracts/post";

/** Authored `effects.antiAlias` mode union — mirror of engine contracts/post.ts `AuraAntiAliasMode`. */
export type PostAntiAliasAuthoredMode = "auto" | "msaa" | "taa" | "smaa" | "ssaa" | "fxaa" | "off";

export interface PostAntiAliasInput {
  readonly settings: AuraQualityTierSettings;
  readonly tier: AuraQualityTier;
  readonly exact?: boolean;
  readonly authored: PostAntiAliasAuthoredMode;
  /** Currently rendered pixels (width × height after DSF/renderScale). */
  readonly renderPixels: number;
  /** C-14 coverage: items that moved since last frame vs how many have history. */
  readonly velocity: { readonly moving: number; readonly movingWithHistory: number };
  /**
   * WP-05 (Trap A): optional mount-time sample count pin (`1` or `4`).
   * Keeps the forward-target `sampleCount` invariant across runtime quality
   * governor steps so WebGPU `GPURenderPipeline` caches never invalidate mid-game.
   */
  readonly pinnedSampleCount?: 1 | 4;
}

export interface PostAntiAliasResolution {
  readonly mode: PostPipelineOptions["antiAliasing"];
  readonly sampleCount: 1 | 4;
  /** Set when the requested mode could not run and a substitute was selected. */
  readonly reason?: string;
}

/** PRD-03 §6.5 — MSAA is allowed while the frame stays at or under 2.4 Mpx. */
export const MSAA_PIXEL_GUARD = 2_400_000;

export function resolvePostAntiAlias(input: PostAntiAliasInput): PostAntiAliasResolution {
  const { settings, authored, renderPixels, velocity, pinnedSampleCount } = input;
  const msaaBlocked = renderPixels > MSAA_PIXEL_GUARD;
  const msaaCapable = pinnedSampleCount === 4
    ? !msaaBlocked
    : pinnedSampleCount === 1
      ? false
      : settings.msaaSamples === 4 && !msaaBlocked;
  // Every mover since the last frame needs C-14 previous-frame data; static
  // scenes qualify trivially (moving === 0).
  const taaAllowed = velocity.movingWithHistory >= velocity.moving;

  if (authored === "ssaa") return { mode: "ssaa", sampleCount: 1 };
  if (authored === "off") return { mode: "off", sampleCount: 1 };
  if (authored === "fxaa") {
    // E4: FXAA is a no-MSAA-tier opt-in, not a downgrade switch. When the
    // tier can multisample within the pixel guard, MSAA wins and the
    // substitution is reported, never silent.
    if (!input.exact && msaaCapable) return { mode: "msaa", sampleCount: 4, reason: "FXAA_OVERRIDDEN_BY_MSAA" };
    return { mode: "fxaa", sampleCount: 1 };
  }
  if (authored === "smaa") return { mode: "smaa", sampleCount: 1 };
  if (authored === "taa") {
    if (taaAllowed && pinnedSampleCount !== 4) return { mode: "taa", sampleCount: 1 };
    return msaaCapable
      ? { mode: "msaa", sampleCount: 4, reason: pinnedSampleCount === 4 ? "MSAA_SAMPLE_COUNT_PINNED" : "TAA_VELOCITY_COVERAGE" }
      : { mode: "smaa", sampleCount: 1, reason: "TAA_VELOCITY_COVERAGE" };
  }
  if (authored === "msaa") {
    return msaaCapable
      ? { mode: "msaa", sampleCount: 4 }
      : { mode: "smaa", sampleCount: 1, reason: pinnedSampleCount === 1 ? "MSAA_SAMPLE_COUNT_PINNED" : "msaa-pixel-guard" };
  }

  // `auto` — the C-27 tier row resolves the mode, subject to Trap A sampleCount pinning.
  if (pinnedSampleCount === 4 && !msaaBlocked) {
    return settings.msaaSamples === 4 && settings.postAntiAlias === "none"
      ? { mode: "msaa", sampleCount: 4 }
      : { mode: "msaa", sampleCount: 4, reason: "MSAA_SAMPLE_COUNT_PINNED" };
  }
  const tierMode = settings.postAntiAlias;
  if (tierMode === "fxaa") return { mode: "fxaa", sampleCount: 1 };
  if (tierMode === "taa") {
    if (taaAllowed) return { mode: "taa", sampleCount: 1 };
    return msaaCapable
      ? { mode: "msaa", sampleCount: 4, reason: "TAA_VELOCITY_COVERAGE" }
      : { mode: "smaa", sampleCount: 1, reason: "TAA_VELOCITY_COVERAGE" };
  }
  // tierMode === "none": the tier's AA lives in the multisampled forward target.
  if (msaaCapable) return { mode: "msaa", sampleCount: 4 };
  // MSAA blocked by the pixel guard; CCR-03-4 is pending so auto never selects
  // TAA for a `postAntiAlias: "none"` tier — SMAA 1x is the substitute.
  return { mode: "smaa", sampleCount: 1, reason: pinnedSampleCount === 1 ? "MSAA_SAMPLE_COUNT_PINNED" : "msaa-pixel-guard" };
}

/** Root selection and native chain admission must agree before a temporal frame is prepared. */
export function webgpuTaaEligible(post: {
  readonly temporal?: unknown;
  readonly taa?: unknown;
  readonly sampleCount?: number;
  readonly execution?: string;
}, pipeline: { readonly taa?: unknown; readonly antiAliasing?: unknown }): boolean {
  return !!(post.temporal && post.taa && (pipeline.taa || pipeline.antiAliasing === "taa")
    && (post.sampleCount ?? 1) === 1 && post.execution !== "cpu-deterministic");
}
