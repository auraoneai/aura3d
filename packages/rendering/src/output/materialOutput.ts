import type { RenderState } from "../Material";

/**
 * Opaque floating HDR alpha already carries coverage (0..1) or indirect light
 * (2..3). Reserve strides of four above that payload for the output policy.
 * Remainder modulo three is inherit/off/on. Codes >= 3 bypass the tone curve.
 * Never tag blend opacity, alpha-to-coverage, or alpha-preserving surfaces.
 */
export const MATERIAL_OUTPUT = "a3d.materialOutput";
export function materialOutputCode(state: Pick<RenderState, "dithering" | "toneMapped">): number {
  return (state.toneMapped === false ? 3 : 0) + (state.dithering === undefined ? 0 : state.dithering ? 2 : 1);
}

export function readOutputCode(features: Readonly<Record<string, unknown>>): number {
  const value = features[MATERIAL_OUTPUT] ?? 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 5) {
    throw new RangeError("Invalid material output policy");
  }
  return value;
}

export const DISPLAY_TRANSFER_GLSL = `vec3 a3dEncodeForCanvas(vec3 linear) {
  vec3 c = clamp(linear, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}`;

export const DISPLAY_TRANSFER_WGSL = `fn a3dDisplayTransfer(linear: vec3f) -> vec3f {
  let c = clamp(linear, vec3f(0.0), vec3f(1.0));
  return select(c * 12.92, 1.055 * pow(c, vec3f(1.0 / 2.4)) - vec3f(0.055), c >= vec3f(0.0031308));
}`;

// Two decorrelated uniform variates give triangular noise with zero mean.
export const MATERIAL_NOISE_GLSL = `float a3dMaterialNoise(vec2 p) {
  vec2 v = fract(vec2(dot(p, vec2(0.06711056, 0.00583715)), dot(p, vec2(0.023711, 0.087391))));
  vec2 n = fract(52.9829189 * v);
  return (n.x - n.y) / 255.0;
}`;
export const MATERIAL_NOISE_WGSL = `fn a3dMaterialNoise(p: vec2f) -> f32 {
  let v = fract(vec2f(dot(p, vec2f(0.06711056, 0.00583715)), dot(p, vec2f(0.023711, 0.087391))));
  let n = fract(52.9829189 * v);
  return (n.x - n.y) / 255.0;
}`;
