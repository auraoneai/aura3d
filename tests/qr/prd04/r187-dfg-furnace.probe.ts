import assert from "node:assert/strict";
import { sampleNativeDfgLut } from "./oracles/native-dfg-lut";

function referenceFurnace(roughness: number, f0: number): number {
  if (roughness === 0) return f0 + (1 - f0) / 21;
  const a2 = roughness ** 4;
  const views = 64, lights = 128, azimuths = 256;
  let energy = 0;
  for (let v = 0; v < views; v++) {
    const nv = (v + 0.5) / views;
    const vx = Math.sqrt(1 - nv * nv);
    const gv = Math.sqrt(a2 + (1 - a2) * nv * nv);
    for (let l = 0; l < lights; l++) {
      const nl = (l + 0.5) / lights;
      const lx = Math.sqrt(1 - nl * nl);
      const gl = Math.sqrt(a2 + (1 - a2) * nl * nl);
      const visibility = nl / (2 * (nv * gl + nl * gv));
      for (let p = 0; p < azimuths; p++) {
        const vl = nv * nl + vx * lx * Math.cos(2 * Math.PI * (p + 0.5) / azimuths);
        const vh = Math.sqrt((1 + vl) / 2);
        const nh = (nv + nl) / (2 * vh);
        const distribution = a2 / (Math.PI * (1 + (a2 - 1) * nh * nh) ** 2);
        const fresnel = f0 + (1 - f0) * (1 - vh) ** 5;
        energy += 2 * nv * visibility * distribution * fresnel;
      }
    }
  }
  return energy * 2 * Math.PI / (views * lights * azimuths);
}

function checkFurnace(): void {
  const count = 512;
  for (const roughness of [0, 0.4, 0.55, 0.7, 0.85, 1]) {
    for (const f0 of [0.04, 0.5, 1]) {
      let energy = 0;
      for (let index = 0; index < count; index++) {
        const nv = (index + 0.5) / count;
        const [a, b] = sampleNativeDfgLut(roughness, nv);
        energy += 2 * nv * (f0 * a + b) / count;
      }
      const reference = referenceFurnace(roughness, f0);
      const error = Math.abs(energy - reference) / reference;
      assert.ok(error <= 0.02, `R187-165 roughness=${roughness}, F0=${f0}, LUT=${energy}, reference=${reference}, error=${(error * 100).toFixed(4)}%; limit=2%`);
    }
  }
}

checkFurnace();
