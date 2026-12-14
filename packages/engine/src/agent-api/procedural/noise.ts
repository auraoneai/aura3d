import { seededRandom } from "./random.js";

/**
 * A 2D noise function: takes a point `(x, y)` and returns a value in `[-1, 1]`. `createSimplexNoise2D` and
 * `createFbm2D` return one.
 */
export type Noise2D = (x: number, y: number) => number;
/**
 * A 3D noise function: takes a point `(x, y, z)` and returns a value in `[-1, 1]`. `createSimplexNoise3D` and
 * `createFbm3D` return one.
 */
export type Noise3D = (x: number, y: number, z: number) => number;

/**
 * Settings for the layered noise made by `createFbm2D` and `createFbm3D`. Every field is optional.
 *
 * @example
 * import { createFbm2D, type FbmOptions } from "@aura3d/engine/procedural";
 *
 * // Sharp mountain ridges about 20 units apart.
 * const options: FbmOptions = { octaves: 4, frequency: 0.05, ridged: true };
 * const ridges = createFbm2D(3, options);
 * const height = 6 * (ridges(12, -4) * 0.5 + 0.5); // 0..6
 */
export interface FbmOptions {
  /** Number of summed layers. Default 5. */
  readonly octaves?: number;
  /** Frequency multiplier per octave. Default 2. */
  readonly lacunarity?: number;
  /** Amplitude multiplier per octave. Default 0.5. */
  readonly gain?: number;
  /** Base frequency. Default 1. */
  readonly frequency?: number;
  /** Ridged multifractal: (1 - |n|)^2 remapped to [-1, 1]; sharp crests. Default false. */
  readonly ridged?: boolean;
}

function permutation(seed: number): Uint8Array {
  const random = seededRandom(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) p[i] = i;
  for (let i = 255; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const t = p[i]!; p[i] = p[j]!; p[j] = t;
  }
  const table = new Uint8Array(512);
  for (let i = 0; i < 512; i += 1) table[i] = p[i & 255]!;
  return table;
}

const G2: ReadonlyArray<readonly [number, number]> = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
const G3: ReadonlyArray<readonly [number, number, number]> = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]
];

/**
 * Creates a smooth 2D noise function for the given seed (default `0`). The function returns values in
 * `[-1, 1]` that change gradually over a distance of about one unit, so scale the coordinates to set the
 * feature size. The same seed always gives the same function; it does not use `Math.random`.
 *
 * @example
 * import { createSimplexNoise2D } from "@aura3d/engine/procedural";
 *
 * const noise = createSimplexNoise2D(7);
 * // Features about 10 units across: divide the coordinates by 10.
 * const bumpAt = (x: number, z: number): number => noise(x / 10, z / 10) * 0.5;
 * const sample = bumpAt(3, 8); // between -0.5 and 0.5
 */
export function createSimplexNoise2D(seed = 0): Noise2D {
  const perm = permutation(seed);
  const F2 = 0.5 * (Math.sqrt(3) - 1);
  const Gc = (3 - Math.sqrt(3)) / 6;
  return (xin, yin) => {
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * Gc;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + Gc, y1 = y0 - j1 + Gc;
    const x2 = x0 - 1 + 2 * Gc, y2 = y0 - 1 + 2 * Gc;
    const ii = i & 255, jj = j & 255;
    const contribution = (x: number, y: number, gi: number): number => {
      const tt = 0.5 - x * x - y * y;
      if (tt < 0) return 0;
      const g = G2[gi % 8]!;
      const t2 = tt * tt;
      return t2 * t2 * (g[0] * x + g[1] * y);
    };
    const n0 = contribution(x0, y0, perm[ii + perm[jj]!]!);
    const n1 = contribution(x1, y1, perm[ii + i1 + perm[jj + j1]!]!);
    const n2 = contribution(x2, y2, perm[ii + 1 + perm[jj + 1]!]!);
    return Math.max(-1, Math.min(1, 70 * (n0 + n1 + n2)));
  };
}

/**
 * Creates a smooth 3D noise function for the given seed (default `0`), with values in `[-1, 1]` that change
 * gradually over a distance of about one unit. Use it to displace points on a closed surface without a seam,
 * or pass time as the third coordinate for a value that drifts smoothly.
 *
 * @example
 * import { createSimplexNoise3D } from "@aura3d/engine/procedural";
 *
 * const noise = createSimplexNoise3D(7);
 * // A lamp brightness that wanders between 0.5 and 1 as time passes.
 * const brightnessAt = (seconds: number): number => 0.75 + 0.25 * noise(0.5, 0.5, seconds * 2);
 */
export function createSimplexNoise3D(seed = 0): Noise3D {
  const perm = permutation(seed);
  const F3 = 1 / 3, Gc = 1 / 6;
  return (xin, yin, zin) => {
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s), j = Math.floor(yin + s), k = Math.floor(zin + s);
    const t = (i + j + k) * Gc;
    const x0 = xin - (i - t), y0 = yin - (j - t), z0 = zin - (k - t);
    let i1: number, j1: number, k1: number, i2: number, j2: number, k2: number;
    if (x0 >= y0) {
      if (y0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; }
      else { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; }
    } else if (y0 < z0) { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; }
    else if (x0 < z0) { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; }
    else { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; }
    const ii = i & 255, jj = j & 255, kk = k & 255;
    const corner = (x: number, y: number, z: number, di: number, dj: number, dk: number): number => {
      const tt = 0.6 - x * x - y * y - z * z;
      if (tt < 0) return 0;
      const g = G3[perm[ii + di + perm[jj + dj + perm[kk + dk]!]!]! % 12]!;
      const t2 = tt * tt;
      return t2 * t2 * (g[0] * x + g[1] * y + g[2] * z);
    };
    const n =
      corner(x0, y0, z0, 0, 0, 0) +
      corner(x0 - i1 + Gc, y0 - j1 + Gc, z0 - k1 + Gc, i1, j1, k1) +
      corner(x0 - i2 + 2 * Gc, y0 - j2 + 2 * Gc, z0 - k2 + 2 * Gc, i2, j2, k2) +
      corner(x0 - 1 + 3 * Gc, y0 - 1 + 3 * Gc, z0 - 1 + 3 * Gc, 1, 1, 1);
    return Math.max(-1, Math.min(1, 32 * n));
  };
}

function resolveFbm(options: FbmOptions): Required<FbmOptions> {
  const resolved = { octaves: options.octaves ?? 5, lacunarity: options.lacunarity ?? 2, gain: options.gain ?? 0.5, frequency: options.frequency ?? 1, ridged: options.ridged ?? false };
  if (!Number.isInteger(resolved.octaves) || resolved.octaves < 1 || resolved.octaves > 16) throw new RangeError("procedural: fbm octaves must be an integer in [1, 16]");
  return resolved;
}

function fbmNorm(octaves: number, gain: number): number {
  let norm = 0;
  for (let i = 0, a = 1; i < octaves; i += 1, a *= gain) norm += a;
  return norm;
}

/**
 * Creates layered ("fractal") 2D noise: several octaves of seeded simplex noise summed at rising frequency and
 * falling strength, scaled so the result stays in `[-1, 1]`. It gives natural-looking terrain where single
 * noise looks too smooth. Throws a `RangeError` when `octaves` is not an integer from 1 to 16.
 *
 * @example
 * import { createFbm2D, heightfieldGeometry } from "@aura3d/engine/procedural";
 *
 * const hills = createFbm2D(21, { octaves: 5, frequency: 0.05 });
 * // Rolling ground between 1 and 5 units high over a 40 x 40 area.
 * const ground = heightfieldGeometry({ heightAt: (x, z) => 3 + hills(x, z) * 2, size: 40, segments: 80 });
 */
export function createFbm2D(seed = 0, options: FbmOptions = {}): Noise2D {
  const o = resolveFbm(options);
  const noises = Array.from({ length: o.octaves }, (_, i) => createSimplexNoise2D(seed + i * 101));
  const norm = fbmNorm(o.octaves, o.gain);
  return (x, y) => {
    let sum = 0, amp = 1, freq = o.frequency;
    for (let i = 0; i < o.octaves; i += 1) {
      const n = noises[i]!(x * freq, y * freq);
      sum += amp * (o.ridged ? (1 - Math.abs(n)) ** 2 * 2 - 1 : n);
      amp *= o.gain; freq *= o.lacunarity;
    }
    return Math.max(-1, Math.min(1, sum / norm));
  };
}

/**
 * Creates layered 3D noise, the 3D form of `createFbm2D`, with values in `[-1, 1]`. Sampling it at points on a
 * sphere displaces the surface without a seam. Throws a `RangeError` when `octaves` is not an integer from 1
 * to 16.
 *
 * @example
 * import { createFbm3D, parametricSurface } from "@aura3d/engine/procedural";
 *
 * const noise = createFbm3D(3, { octaves: 4 });
 * // A boulder: a unit sphere pushed in and out by up to 30%.
 * const rock = parametricSurface({
 *   wrapU: true,
 *   fn: (u, v) => {
 *     const d = [Math.sin(v * Math.PI) * Math.cos(u * Math.PI * 2), Math.cos(v * Math.PI), Math.sin(v * Math.PI) * Math.sin(u * Math.PI * 2)] as const;
 *     const r = 1 + 0.3 * noise(d[0], d[1], d[2]);
 *     return [d[0] * r, d[1] * r, d[2] * r];
 *   }
 * });
 */
export function createFbm3D(seed = 0, options: FbmOptions = {}): Noise3D {
  const o = resolveFbm(options);
  const noises = Array.from({ length: o.octaves }, (_, i) => createSimplexNoise3D(seed + i * 101));
  const norm = fbmNorm(o.octaves, o.gain);
  return (x, y, z) => {
    let sum = 0, amp = 1, freq = o.frequency;
    for (let i = 0; i < o.octaves; i += 1) {
      const n = noises[i]!(x * freq, y * freq, z * freq);
      sum += amp * (o.ridged ? (1 - Math.abs(n)) ** 2 * 2 - 1 : n);
      amp *= o.gain; freq *= o.lacunarity;
    }
    return Math.max(-1, Math.min(1, sum / norm));
  };
}

/** A scalar field with four independent coordinates. */
export type Noise4D = (x: number, y: number, z: number, w: number) => number;

/**
 * Seeded four-dimensional simplex noise. For a seamless animated 2D field,
 * sample (x, y, cos(time), sin(time)) over one turn.
 */
export function createSimplexNoise4D(seed = 0): Noise4D {
  const perm = permutation(seed);
  const skew = (Math.sqrt(5) - 1) / 4;
  const unskew = (1 - 1 / Math.sqrt(5)) / 4;
  // Sine and cosine can miss an integer by a few ulps at full turns.
  // Canonicalize those inputs before deciding simplex boundary ties.
  const snap = (value: number) => Math.abs(value - Math.round(value)) <= 4 * Number.EPSILON ? Math.round(value) : value;
  return (x, y, z, w) => {
    x = snap(x); y = snap(y); z = snap(z); w = snap(w);
    const s = skew * (x + y + z + w);
    const i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s), l = Math.floor(w + s);
    const t = unskew * (i + j + k + l);
    const a = x - i + t, b = y - j + t, c = z - k + t, d = w - l + t;
    // Ranks break ties in axis order. Each step advances one lattice axis.
    const ra = +(a > b) + +(a > c) + +(a > d);
    const rb = +(b >= a) + +(b > c) + +(b > d);
    const rc = +(c >= a) + +(c >= b) + +(c > d);
    const rd = 6 - ra - rb - rc;
    let sum = 0;
    for (let step = 0; step <= 4; step++) {
      const threshold = 4 - step;
      const di = +(ra >= threshold), dj = +(rb >= threshold), dk = +(rc >= threshold), dl = +(rd >= threshold);
      const offset = step * unskew;
      const dx = a - di + offset, dy = b - dj + offset, dz = c - dk + offset, dw = d - dl + offset;
      const falloff = 0.6 - dx * dx - dy * dy - dz * dz - dw * dw;
      if (falloff <= 0) continue;
      const hash = perm[(i & 255) + di + perm[(j & 255) + dj + perm[(k & 255) + dk + perm[(l & 255) + dl]!]!]!]!;
      // The 32 gradients are permutations of (0, ±1, ±1, ±1).
      const omit = (hash >> 3) & 3;
      const first = omit === 0 ? dy : dx, second = omit <= 1 ? dz : dy, third = omit <= 2 ? dw : dz;
      const dot = (hash & 4 ? -first : first) + (hash & 2 ? -second : second) + (hash & 1 ? -third : third);
      sum += falloff ** 4 * dot;
    }
    return 27 * sum;
  };
}
