import type { OutputPassOptions } from "../contracts/output";

/** Snapshot the uniform before touching GPU state, including for untyped scene descriptions. */
export function toneCurveUniform(curve: unknown): NonNullable<OutputPassOptions["customToneCurve"]> {
  if (Array.isArray(curve) && curve.length === 4) {
    const values = [curve[0], curve[1], curve[2], curve[3]] as const;
    if (values.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) return values;
  }
  throw new RangeError("OUTPUT_CUSTOM_TONE_CURVE_INVALID: expected four linear outputs in [0, 1] at 0, 0.18, 1 and 4");
}
