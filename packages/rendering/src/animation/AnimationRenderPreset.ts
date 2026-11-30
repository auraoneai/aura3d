import { createAnimationMaterialStyle, type AnimationMaterialStyle, type AnimationMaterialStyleOptions } from "../MaterialPresets.js";

/**
 * Overrides for `createAnimationRenderPreset`: a name, the output resolution in pixels, the material
 * style options and the reduced-motion and reduced-flash accessibility flags.
 */
export interface AnimationRenderPresetOptions {
  readonly name?: string | undefined;
  readonly resolution?: { readonly width: number; readonly height: number } | undefined;
  readonly materialStyle?: AnimationMaterialStyleOptions | undefined;
  readonly reducedMotion?: boolean | undefined;
  readonly reducedFlash?: boolean | undefined;
}

/**
 * The record returned by `createAnimationRenderPreset`: the named look of an animation render with its resolution in
 * pixels, light names, shadow and post-processing settings, material style, frame budget in milliseconds and the
 * reduced-motion and reduced-flash flags. `debugOverlaysAllowedInExport` is always `false`.
 */
export interface AnimationRenderPresetEvidence {
  readonly kind: "animation-render-preset-evidence";
  readonly name: string;
  readonly resolution: { readonly width: number; readonly height: number };
  readonly lights: readonly string[];
  readonly shadows: { readonly soft: boolean; readonly contact: boolean };
  readonly postprocess: { readonly bloom: number; readonly colorGrade: string; readonly fogDepthCue: boolean };
  readonly materialStyle: AnimationMaterialStyle;
  readonly frameBudgetMs: number;
  readonly debugOverlaysAllowedInExport: false;
  readonly reducedMotion: boolean;
  readonly reducedFlash: boolean;
}

/**
 * Build the settings record of an animation render: a 1280 x 720 resolution unless overridden, four named
 * lights, soft and contact shadows, a colour grade, the material style and a 16.7 ms frame budget.
 * `reducedFlash` lowers the bloom amount from 0.18 to 0.08. It returns data only; applying it to a
 * renderer is the caller's job.
 *
 * @example
 * ```ts
 * import { createAnimationRenderPreset } from "@aura3d/engine/renderer";
 *
 * const preset = createAnimationRenderPreset({
 *   name: "trailer", resolution: { width: 1920, height: 1080 }, reducedFlash: true, materialStyle: { treatment: "cel" }
 * });
 * console.log(preset.postprocess.bloom, preset.materialStyle.rampSteps, preset.frameBudgetMs); // 0.08 4 16.7
 * ```
 */
export function createAnimationRenderPreset(options: AnimationRenderPresetOptions = {}): AnimationRenderPresetEvidence {
  const reducedMotion = options.reducedMotion ?? false;
  const reducedFlash = options.reducedFlash ?? false;
  return {
    kind: "animation-render-preset-evidence",
    name: options.name ?? "moon-garden-animation",
    resolution: options.resolution ?? { width: 1280, height: 720 },
    lights: ["soft-key", "cool-rim", "set-fill", "emissive-practicals"],
    shadows: { soft: true, contact: true },
    postprocess: {
      bloom: reducedFlash ? 0.08 : 0.18,
      colorGrade: "storybook-night",
      fogDepthCue: true
    },
    materialStyle: createAnimationMaterialStyle(options.materialStyle),
    frameBudgetMs: 16.7,
    debugOverlaysAllowedInExport: false,
    reducedMotion,
    reducedFlash
  };
}
