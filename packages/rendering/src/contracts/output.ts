/**
 * C-05 — output: HDR target, tone mapping, exposure, background coverage, overlay
 * (CONTRACTS.md). Provider: PRD 01. Flag: A3D_QR_CORE.
 */

import type { RenderTarget } from "../RenderDevice";
import type { RenderDevice } from "../RenderDevice";

// "cineon" added by threejs-parity B (docs/workflows/threejs-parity-gaps.md §5.0); L7-02 lands the GLSL operator.
export type AuraToneMappingOperatorLike = "none" | "linear" | "reinhard" | "aces" | "agx" | "neutral" | "cineon" | "custom";
export interface OutputPassOptions {
  /** With toneMapping "custom", linear outputs [0,1] at exposed intensities 0, 0.18, 1 and 4.
   * Per-channel linear interpolation, held constant beyond the endpoints. */
  readonly customToneCurve?: readonly [number, number, number, number];
  readonly toneMapping: AuraToneMappingOperatorLike;
  readonly exposure: number;
  readonly dithering: boolean;
  /** A later display pass owns material output compositing and the one dither. */
  readonly deferMaterialOutput?: boolean;
  readonly backgroundCoverage: boolean;
  /** Requested display primaries and transfer; canvas presentation negotiates this against the actual context. */
  readonly outputColorSpace?: "srgb" | "display-p3";
  /** Output alpha association; opaque preserves the historical default. */
  readonly alphaMode?: "opaque" | "straight" | "premultiplied";
  /**
   * Required for alpha-preserving output: the caller warrants that the input is
   * scene-linear, premultiplied RGB with opacity in alpha, including its clear
   * and every intermediate pass. Source-over on an associated clear has this
   * representation. A coverage tag, straight clear or arbitrary post effect
   * does not. Opaque output instead uses the legacy RGB/coverage contract.
   */
  readonly inputAlphaMode?: "premultiplied";
  readonly overlay?: OutputOverlayUniforms;
  /** Linear-light vignette multiplied into the HDR colour before exposure and the tone operator (PostGraph v2 OUT stage). */
  readonly vignette?: OutputVignetteUniforms;
  /** Tone-map every pixel (PostGraph v2 chain frames): the alpha-derived background mix is skipped. */
  readonly fullCoverage?: boolean;
  /**
   * The legacy display-space colour grade, applied after the tone curve on sRGB-encoded values and decoded again
   * before the destination gamut transform (so a Display-P3 destination keeps the graded colours). No sharpening.
   */
  readonly colorGrade?: OutputColorGradeUniforms;
  /**
   * The curve `toneMapping: "neutral"` runs: `"khronos"` (default, Khronos PBR Neutral) or `"legacy"`, the fused WebGL2
   * LDR present's per-channel curve. A route that stands in for the fused present passes the device's selection
   * (`neutralToneCurve(device)`) so the same scene maps identically on both routes. Ignored for other operators.
   */
  readonly neutralCurve?: "legacy" | "khronos";
}
export interface OutputColorGradeUniforms { readonly contrast: number; readonly temperature: number; readonly tint: number; readonly saturation: number; readonly vibrance: number; readonly vignette: number; }
export interface OutputVignetteUniforms { readonly intensity: number; readonly smoothness: number; readonly roundness: number; readonly color: readonly [number, number, number]; }
export interface OutputOverlayUniforms { readonly flash: readonly [number, number, number, number]; readonly vignette: readonly [number, number, number, number]; readonly shape: readonly [number, number]; readonly fade: readonly [number, number, number, number]; }
export interface OutputPassLike { execute(input: RenderTarget, coverage: RenderTarget | null, options: OutputPassOptions, output: RenderTarget | "canvas"): void; }

/**
 * Frozen as "aces" at PR 0 (PRD 03 :451/:680, PRD 01 :1020). It switches to "agx"
 * only in a separate PRD 01 PR linking PRD 12's ACES-vs-AgX A/B record.
 */
export const DEFAULT_TONE_MAPPING: AuraToneMappingOperatorLike = "aces";
export type HdrTargetFormat = "rgba16f" | "r11f_g11f_b10f" | "rgba8";

/**
 * PR 0a stub: "rgba16f" when the `hdr-render-targets` capability exists, else
 * "rgba8". Real (PRD 01) probes r11f_g11f_b10f as the middle rung.
 */
export function probeHdrTargetFormat(device: RenderDevice): HdrTargetFormat {
  const capabilities = device.info.capabilities ?? [];
  return capabilities.includes("hdr-render-targets") ? "rgba16f" : "rgba8";
}
