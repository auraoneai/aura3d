/**
 * WebGPU SSR adaptive raymarch step budget. A dependency-free leaf so the eager renderer path
 * (`renderer/PostprocessExecution.ts`) can size SSR steps without statically importing `post/` GPU modules, which
 * must stay behind the post v2 `import()` edge (PRD-03 §9 bundle split). Re-exported by
 * `post/WebGPUScreenSpaceReflections.ts`.
 */

export interface WebGPUSsrAdaptiveStepInput {
  /** Source color/depth pixel count (`width * height`). */
  readonly pixelCount: number;
  /** Explicitly authored step count, if any. */
  readonly authoredSteps?: number;
  /** Surface roughness hint in `[0, 1]`. */
  readonly roughness?: number;
  /** True when temporal history / TAA is active on this frame (temporal reuse permits tighter trace steps). */
  readonly hasTemporalHistory?: boolean;
  /** True when the runtime quality governor stepped down SSR/GTAO ray budgets (`"p95-120"`). */
  readonly reducedRayBudget?: boolean;
}

const HIGH_FILL_PIXEL_THRESHOLD = 900_000;
const ULTRA_FILL_PIXEL_THRESHOLD = 1_800_000;

/**
 * 6.1.3 adaptive WebGPU SSR raymarch step budget:
 * - Preserves explicitly authored step counts unless the governor stepped down the ray budget.
 * - Drops defaulted 24-step traces to 16 steps on high-fill canvases (`>= 900k px` with temporal reuse or glossy-rough
 *   surfaces, or `>= 1.8M px`) so SSR stays `< 1.0 ms` on M4 Pro Metal & Tesla T4 without disabling SSR.
 */
export function resolveAdaptiveWebGPUSsrSteps(input: WebGPUSsrAdaptiveStepInput): 16 | 24 | 32 {
  const clampTier = (value: number): 16 | 24 | 32 => (value <= 16 ? 16 : value <= 24 ? 24 : 32);
  if (input.reducedRayBudget) return 16;
  if (typeof input.authoredSteps === "number" && Number.isFinite(input.authoredSteps)) {
    return clampTier(input.authoredSteps);
  }
  const pixels = Number.isFinite(input.pixelCount) && input.pixelCount > 0 ? input.pixelCount : 0;
  const roughness = typeof input.roughness === "number" && Number.isFinite(input.roughness) ? input.roughness : 0;
  if (pixels >= ULTRA_FILL_PIXEL_THRESHOLD) return 16;
  if (pixels >= HIGH_FILL_PIXEL_THRESHOLD && (input.hasTemporalHistory === true || roughness >= 0.18)) return 16;
  return 24;
}
