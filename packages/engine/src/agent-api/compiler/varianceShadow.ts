interface VarianceOptions {
  readonly filter?: string;
  readonly blurSamples?: number;
  readonly varianceFloor?: number;
  readonly lightBleedReduction?: number;
  readonly contactHardening?: unknown;
}

/** Validate before light selection, including lights outside the current atlas budget. */
export function resolveVarianceShadow(kind: string | undefined, options?: VarianceOptions) {
  const { filter, blurSamples, varianceFloor, lightBleedReduction, contactHardening } = options ?? {};
  if (filter !== "vsm") {
    if (blurSamples !== undefined || varianceFloor !== undefined || lightBleedReduction !== undefined) {
      throw new RangeError("SHADOW_VARIANCE_FILTER_REQUIRED: blurSamples, varianceFloor and lightBleedReduction require filter vsm");
    }
    return undefined;
  }
  if (kind === "point") throw new RangeError("SHADOW_VSM_POINT_UNSUPPORTED: choose pcf for point lights");
  if (contactHardening === true) throw new RangeError("SHADOW_VSM_PCSS_CONFLICT: contactHardening cannot be combined with vsm");
  if (blurSamples !== undefined && (!Number.isInteger(blurSamples) || blurSamples < 1 || blurSamples > 31 || blurSamples % 2 !== 1)) {
    throw new RangeError("SHADOW_BLUR_SAMPLES_INVALID: expected an odd integer from 1 to 31");
  }
  if (varianceFloor !== undefined && (!Number.isFinite(varianceFloor) || varianceFloor < 1e-8 || varianceFloor > 1)) {
    throw new RangeError("SHADOW_VARIANCE_FLOOR_INVALID: expected a value in [1e-8, 1]");
  }
  if (lightBleedReduction !== undefined && (!Number.isFinite(lightBleedReduction) || lightBleedReduction < 0 || lightBleedReduction > 0.99)) {
    throw new RangeError("SHADOW_LIGHT_BLEED_INVALID: expected a value in [0, 0.99]");
  }
  // The sun's default floor depends on its map's depth range (ShadowSystem `sunVarianceSettings`).
  const floor = varianceFloor ?? (kind === "directional" ? undefined : 0.00002);
  return { blurSamples: blurSamples ?? 7, ...(floor === undefined ? {} : { varianceFloor: floor }), lightBleedReduction: lightBleedReduction ?? 0.2 };
}
