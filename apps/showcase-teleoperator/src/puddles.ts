/**
 * Standing water on the avenue. The water layer (standingWater.ts) and the tyre spray read the same formula, so water is
 * thrown up exactly where the player sees a puddle. One row every `ROW` metres, at most one puddle per side, none on a
 * crossing. They lie where the chase camera finds the street lamps mirrored: about 5 m right and 3 m left of the centre.
 */
import { INTERSECTION_STRIDE_Z } from "./rules";
import type { SkyLook } from "./look";

const ROW = 14;
/** Rows repeat after this many, so the hash stays exact in 32-bit shader arithmetic however far the car has driven. */
const REPEAT = 64;

const fract = (v: number): number => v - Math.floor(v);

/** Skies with a wet street: after the dusk shower and in the night drizzle. Noon and the dry morning fog have no puddles. */
export const wetStreet = (look: Pick<SkyLook, "id">): boolean => look.id === "golden" || look.id === "night";

/**
 * Below 1 in the water, above on the road (world metres). Two overlapping pools with a wavy outline; the numbers keep a puddle
 * inside its own row and side, where the formula would otherwise cut it off straight.
 */
export function puddleDistance(x: number, z: number): number {
  const row = Math.floor(z / ROW), k = row - REPEAT * Math.floor(row / REPEAT), right = x > 0 ? 1 : 0;
  const a = fract(k * 0.618034 + 0.11 + right * 0.26), b = fract(k * 0.754878 + 0.3 + right * 0.41), c = fract(k * 0.56984 + 0.7 + right * 0.17);
  const wide = 1.6 + 0.6 * c, long = 2.6 + 1.3 * b;
  const cx = right ? 4.9 + (a - 0.5) * 1.2 : a < 0.8 ? -3.2 + (c - 0.5) * 0.4 : -7.3, cz = (row + 0.5) * ROW + (c - 0.5) * 2.6;
  const crossing = Math.abs(cz - INTERSECTION_STRIDE_Z * Math.floor(cz / INTERSECTION_STRIDE_Z + 0.5));
  if (b < 0.12 || crossing < 9.7 + 1.3 * long) return 9;
  const dx = x - cx, dz = z - cz, lean = a < 0.5 ? -0.5 : 0.5;
  const pool = Math.min(Math.hypot(dx / wide, dz / long), Math.hypot((dx - lean * wide) / (0.62 * wide), (dz - 0.55 * long) / (0.55 * long)));
  return pool + 0.13 * Math.sin(dx * 2.3 + dz * 0.9 + a * 6.2832) + 0.09 * Math.sin(dz * 2.1 - dx * 1.7 + c * 6.2832);
}

/** True where a tyre throws water: a little inside the drawn rim. */
export const inPuddle = (x: number, z: number): boolean => puddleDistance(x, z) < 0.92;

/**
 * The spray of this game (`createRoadSpray`), larger than the shared defaults so it reads from the chase camera. A splash keeps
 * nearly all of the car's speed (`splashCarry`), so it rides beside the car. Left behind, the pale fan and drops swept down the
 * dark road past the camera in under a second, which flashed on WebGPU (WCAG 2.3.1; sprayFilm.ts rebuilds that clip). The mist
 * follows the car a little as well (`drag`), for the same reason.
 */
export const GRID_SPRAY = { mistSize: 1.5, mistDensity: 1.3, drag: 0.25, splashSize: 1.7, puddleMist: 2.5, rearm: 0.5, splashCarry: 0.95, thinFan: true, style: { sheetAlpha: 0.8, dropSize: [0.05, 0.14] } } as const;

export const PUDDLE_GLSL = /* glsl */ `
float sfPuddleDistance(vec2 p) {
  float row = floor(p.y / ${ROW}.0);
  float k = row - ${REPEAT}.0 * floor(row / ${REPEAT}.0);
  float right = step(0.0, p.x);
  float a = fract(k * 0.618034 + 0.11 + right * 0.26);
  float b = fract(k * 0.754878 + 0.3 + right * 0.41);
  float c = fract(k * 0.56984 + 0.7 + right * 0.17);
  float wide = 1.6 + 0.6 * c;
  float len = 2.6 + 1.3 * b;
  float left = mix(-7.3, -3.2 + (c - 0.5) * 0.4, step(a, 0.8));
  vec2 d = p - vec2(mix(left, 4.9 + (a - 0.5) * 1.2, right), (row + 0.5) * ${ROW}.0 + (c - 0.5) * 2.6);
  float cz = p.y - d.y;
  float crossing = abs(cz - ${INTERSECTION_STRIDE_Z}.0 * floor(cz / ${INTERSECTION_STRIDE_Z}.0 + 0.5));
  if (b < 0.12 || crossing < 9.7 + 1.3 * len) return 9.0;
  float lean = mix(0.5, -0.5, step(a, 0.5));
  float pool = min(length(d / vec2(wide, len)), length((d - vec2(lean * wide, 0.55 * len)) / vec2(0.62 * wide, 0.55 * len)));
  return pool + 0.13 * sin(d.x * 2.3 + d.y * 0.9 + a * 6.2832) + 0.09 * sin(d.y * 2.1 - d.x * 1.7 + c * 6.2832);
}`;

export const PUDDLE_WGSL = /* wgsl */ `
fn sfPuddleDistance(p: vec2<f32>) -> f32 {
  let row = floor(p.y / ${ROW}.0);
  let k = row - ${REPEAT}.0 * floor(row / ${REPEAT}.0);
  let right = step(0.0, p.x);
  let a = fract(k * 0.618034 + 0.11 + right * 0.26);
  let b = fract(k * 0.754878 + 0.3 + right * 0.41);
  let c = fract(k * 0.56984 + 0.7 + right * 0.17);
  let wide = 1.6 + 0.6 * c;
  let len = 2.6 + 1.3 * b;
  let left = mix(-7.3, -3.2 + (c - 0.5) * 0.4, step(a, 0.8));
  let d = p - vec2<f32>(mix(left, 4.9 + (a - 0.5) * 1.2, right), (row + 0.5) * ${ROW}.0 + (c - 0.5) * 2.6);
  let cz = p.y - d.y;
  let crossing = abs(cz - ${INTERSECTION_STRIDE_Z}.0 * floor(cz / ${INTERSECTION_STRIDE_Z}.0 + 0.5));
  if (b < 0.12 || crossing < 9.7 + 1.3 * len) { return 9.0; }
  let lean = mix(0.5, -0.5, step(a, 0.5));
  let pool = min(length(d / vec2<f32>(wide, len)), length((d - vec2<f32>(lean * wide, 0.55 * len)) / vec2<f32>(0.62 * wide, 0.55 * len)));
  return pool + 0.13 * sin(d.x * 2.3 + d.y * 0.9 + a * 6.2832) + 0.09 * sin(d.y * 2.1 - d.x * 1.7 + c * 6.2832);
}`;
