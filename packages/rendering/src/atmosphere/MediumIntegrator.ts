/** Scene-linear, per-metre extinction coefficients and radiance. */
export type MediumRGB = readonly [number, number, number];
type RGB = [number, number, number];

export function mediumTransmittance(extinction: MediumRGB, metres: number): MediumRGB {
  if (!(metres >= 0) || !Number.isFinite(metres) || extinction.length !== 3 ||
    !extinction.every(c => c >= 0 && Number.isFinite(c))) throw new RangeError("Invalid medium optical path");
  return [Math.exp(-extinction[0] * metres), Math.exp(-extinction[1] * metres), Math.exp(-extinction[2] * metres)];
}

export interface MediumRay {
  readonly metres: number;
  readonly extinction: MediumRGB;
  readonly albedo: MediumRGB;
  readonly sun: MediumRGB;
  readonly cosTheta: number;
  readonly anisotropy?: number;
  readonly steps?: number;
  /** Receives distance from the camera along the ray, in metres. */
  readonly density?: (distance: number) => number;
  readonly shadow?: (distance: number) => number;
}

export interface IntegratedMedium {
  readonly transmittance: MediumRGB;
  readonly radiance: MediumRGB;
  readonly samples: number;
}

const clearMedium: IntegratedMedium = Object.freeze({
  transmittance: Object.freeze([1, 1, 1] as const), radiance: Object.freeze([0, 0, 0] as const), samples: 0
});

/** Midpoint density samples with an analytic Beer integral over each segment.
 * A local isotropic second bounce uses the fraction of light intercepted on
 * the path so far. The direct term uses normalized Henyey-Greenstein phase.
 */
export function integrateMedium(ray: MediumRay): IntegratedMedium {
  const { metres, extinction, sun, albedo, anisotropy: g = 0, cosTheta, steps = 32 } = ray;
  if (!Number.isInteger(steps) || steps < 1 || steps > 256 || !(Math.abs(g) < 1) ||
    !(Math.abs(cosTheta) <= 1) || sun.length !== 3 || albedo.length !== 3 || !albedo.every(x => x >= 0 && x <= 1) ||
    !sun.every(x => x >= 0 && Number.isFinite(x))) throw new RangeError("Invalid medium input");
  const ds = metres / steps;
  const unit = mediumTransmittance(extinction, ds);
  if (unit.every(x => x === 1)) return clearMedium;
  const phase = (1 - g * g) / (4 * Math.PI * Math.pow((1 - Math.abs(g)) ** 2 + 2 * Math.abs(g) * (1 - Math.sign(g) * cosTheta), 1.5));
  const transmission: RGB = [1, 1, 1];
  const light: RGB = [0, 0, 0];
  let samples = 0;
  for (; samples < steps && Math.max(...transmission) > 1e-6; samples++) {
    const d = (samples + 0.5) * ds;
    const density = ray.density?.(d) ?? 1;
    if (!Number.isFinite(density) || density < 0) throw new RangeError("Invalid medium density");
    if (density === 0) continue;
    const visible = ray.shadow?.(d) ?? 1;
    if (!(visible >= 0 && visible <= 1)) throw new RangeError("Invalid medium visibility");
    for (let c = 0; c < 3; c++) {
      const t = transmission[c]!;
      const absorbed = -Math.expm1(-extinction[c]! * ds * density);
      const bounce = albedo[c]! * (1 - t * Math.sqrt(1 - absorbed)) / (4 * Math.PI);
      light[c] = light[c]! + t * absorbed * albedo[c]! * sun[c]! * visible * (phase + bounce);
      transmission[c] = t * (1 - absorbed);
    }
  }
  return { transmittance: transmission, radiance: light, samples };
}
