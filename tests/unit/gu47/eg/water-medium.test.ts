import { describe, expect, it } from "vitest";
import { integrateMedium, mediumTransmittance } from "../../../../packages/rendering/src/atmosphere/MediumIntegrator";

const ray = {
  metres: 6, extinction: [0.45, 0.09, 0.06], sun: [1, 1, 1],
  albedo: [0.8, 0.9, 1], cosTheta: 1, steps: 16
} as const;

describe("water and atmosphere optical paths", () => {
  it("integrates RGB attenuation over only the occupied part of the ray", () => {
    const result = integrateMedium({ ...ray, density: d => d < 3 ? 1 : 0 });
    for (const [i, coefficient] of ray.extinction.entries()) {
      expect(result.transmittance[i]).toBeCloseTo(Math.exp(-3 * coefficient), 10);
      expect(result.radiance[i]).toBeGreaterThan(0);
    }
  });

  it("leaves attenuation unchanged when the direct light is occluded", () => {
    const result = integrateMedium({ ...ray, shadow: () => 0 });
    const analytic = mediumTransmittance(ray.extinction, ray.metres);
    expect(result.radiance).toEqual([0, 0, 0]);
    analytic.forEach((value, i) => expect(result.transmittance[i]).toBeCloseTo(value, 10));
    expect(integrateMedium({ ...ray, metres: 0 }).samples).toBe(0);
    expect(() => integrateMedium({ ...ray, density: () => NaN })).toThrow(RangeError);
    expect(() => mediumTransmittance(ray.extinction, -1)).toThrow(RangeError);
  });
});
