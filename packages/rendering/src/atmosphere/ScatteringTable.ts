import { mediumTransmittance } from "./MediumIntegrator";

/** Square-root spacing resolves thin cloud edges. The red channel stores direct
 * transmission, green the isotropic second bounce for a unit-albedo medium. */
export function scatteringTable(): Float32Array {
  const lut = new Float32Array(32 * 4);
  for (let i = 0; i < 32; i++) {
    const tau = 16 * (i / 31) ** 2;
    const t = mediumTransmittance([1, 1, 1], tau)[0];
    lut[4 * i] = t;
    lut[4 * i + 1] = (1 - t) * Math.sqrt(t) / (4 * Math.PI);
  }
  return lut;
}
