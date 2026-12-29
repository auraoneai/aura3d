/**
 * Standing water on the avenue. The road shader and the tyre spray read the same formula, so water is thrown up exactly
 * where the player sees a puddle. One row every `ROW` metres, at most one puddle per driving direction, none on a crossing.
 */
import { INTERSECTION_STRIDE_Z } from "./rules";
import type { SkyLook } from "./look";

const ROW = 14;
/** Rows repeat after this many, so the hash stays exact in 32-bit shader arithmetic however far the car has driven. */
const REPEAT = 64;
/** Puddles keep this far from the middle of a crossing, so none lies half under its plates or stripes, metres. */
const CROSSING = 13;

const fract = (v: number): number => v - Math.floor(v);

/** Skies with a wet street: after the dusk shower and in the night drizzle. Noon and the dry morning fog have no puddles. */
export const wetStreet = (look: Pick<SkyLook, "id">): boolean => look.id === "golden" || look.id === "night";

/** 0 at the middle of the nearest puddle of its row, 1 at its rim, above 1 on the road (world metres). */
export function puddleDistance(x: number, z: number): number {
  const row = Math.floor(z / ROW), k = row - REPEAT * Math.floor(row / REPEAT), right = x > 0 ? 1 : 0;
  const a = fract(k * 0.618034 + 0.11 + right * 0.26), b = fract(k * 0.754878 + 0.3 + right * 0.41), c = fract(k * 0.56984 + 0.7 + right * 0.17);
  const lane = right ? (a < 0.5 ? 3.4 : 7.4) : a < 0.5 ? -3.2 : -7.6;
  const cx = lane + (b - 0.5) * 1.4, cz = (row + 0.5) * ROW + (c - 0.5) * 5;
  const crossing = Math.abs(cz - INTERSECTION_STRIDE_Z * Math.floor(cz / INTERSECTION_STRIDE_Z + 0.5));
  return b < 0.2 || crossing < CROSSING ? 9 : Math.hypot((x - cx) / (1 + 0.7 * c), (z - cz) / (1.7 + 1.5 * b));
}

/** True where a tyre throws water: a little inside the drawn rim, which wobbles. */
export const inPuddle = (x: number, z: number): boolean => puddleDistance(x, z) < 0.85;

export const PUDDLE_GLSL = /* glsl */ `
float sfPuddleDistance(vec2 p) {
  float row = floor(p.y / ${ROW}.0);
  float k = row - ${REPEAT}.0 * floor(row / ${REPEAT}.0);
  float right = step(0.0, p.x);
  float a = fract(k * 0.618034 + 0.11 + right * 0.26);
  float b = fract(k * 0.754878 + 0.3 + right * 0.41);
  float c = fract(k * 0.56984 + 0.7 + right * 0.17);
  float lane = mix(mix(-7.6, -3.2, step(a, 0.5)), mix(7.4, 3.4, step(a, 0.5)), right);
  vec2 at = vec2(lane + (b - 0.5) * 1.4, (row + 0.5) * ${ROW}.0 + (c - 0.5) * 5.0);
  float crossing = abs(at.y - ${INTERSECTION_STRIDE_Z}.0 * floor(at.y / ${INTERSECTION_STRIDE_Z}.0 + 0.5));
  if (b < 0.2 || crossing < ${CROSSING}.0) return 9.0;
  return length((p - at) / vec2(1.0 + 0.7 * c, 1.7 + 1.5 * b));
}`;

export const PUDDLE_WGSL = /* wgsl */ `
fn sfPuddleDistance(p: vec2<f32>) -> f32 {
  let row = floor(p.y / ${ROW}.0);
  let k = row - ${REPEAT}.0 * floor(row / ${REPEAT}.0);
  let right = step(0.0, p.x);
  let a = fract(k * 0.618034 + 0.11 + right * 0.26);
  let b = fract(k * 0.754878 + 0.3 + right * 0.41);
  let c = fract(k * 0.56984 + 0.7 + right * 0.17);
  let lane = mix(mix(-7.6, -3.2, step(a, 0.5)), mix(7.4, 3.4, step(a, 0.5)), right);
  let at = vec2<f32>(lane + (b - 0.5) * 1.4, (row + 0.5) * ${ROW}.0 + (c - 0.5) * 5.0);
  let crossing = abs(at.y - ${INTERSECTION_STRIDE_Z}.0 * floor(at.y / ${INTERSECTION_STRIDE_Z}.0 + 0.5));
  if (b < 0.2 || crossing < ${CROSSING}.0) { return 9.0; }
  return length((p - at) / vec2<f32>(1.0 + 0.7 * c, 1.7 + 1.5 * b));
}`;
