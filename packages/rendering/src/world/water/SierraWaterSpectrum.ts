/**
 * Sierra-grade physical water spectrum, procedural surface atlas, and CPU buoyancy probe.
 *
 * Core algorithms adapted from `rehan/sierra-water` (MIT License, https://patch.gg/rehan/sierra-water):
 * - Two-band finite-fetch directional k^-4 gravity-capillary spectrum (Grainger et al. 2023 wrapped spread)
 * - Periodic 2D inverse FFT spectral slope atlas (RG = 26.4 m macro swell, BA = 5.82 m capillary chop)
 * - Seamless 256×256 multi-octave slope + wave intensity + Voronoi bubble-edge foam atlas
 * - Dominant-mode CPU buoyancy probe + four-point hull heave/pitch/roll solver (zero GPU readback)
 * - Measured clear-water Beer-Lambert optical constants
 */

export const SIERRA_WAVE_PERIODS = [26.4, 5.82] as const;

export interface SierraWaveBand {
  readonly length: number;
  readonly peak: number;
  readonly heading: number;
  readonly spread: number;
  readonly rms: number;
}

export const SIERRA_WAVE_BANDS: readonly [SierraWaveBand, SierraWaveBand] = [
  { length: SIERRA_WAVE_PERIODS[0], peak: 4.6, heading: 0.48, spread: 3.9, rms: 0.081 },
  { length: SIERRA_WAVE_PERIODS[1], peak: 0.96, heading: 0.26, spread: 2.25, rms: 0.051 }
];

/** Measured clear-water linear RGB absorption coefficients (m^-1) along 1–6 m paths. */
export const SIERRA_ABSORPTION = [0.298, 0.058, 0.044] as const;
/** Narrow-beam attenuation loss (m^-1) along the viewing path. */
export const SIERRA_BEAM_LOSS = 0.22;
/** Diffuse downwelling attenuation loss (m^-1) along vertical depth. */
export const SIERRA_DIFFUSE_LOSS = 0.03;
/** Rational polynomial fit for internal water-air interface multiple reflections. */
export const SIERRA_RETURN_FIT = [0.47459, 5.8254, 2.6168, 29.6214] as const;

const TAU = 2 * Math.PI;
const CUTOFF = 0.45;

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic Mulberry32 PRNG matching sierra-water `world.js:rand`. */
function sierraRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let v = Math.imul(s ^ (s >>> 15), 1 | s);
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gravity-capillary dispersion relation ω(k) = sqrt(g·k + (σ/ρ)·k³) in rad/s. */
export function sierraDispersion(k: number): number {
  const kk = Math.max(0, k);
  return Math.sqrt(9.81 * kk + 0.000074 * kk * kk * kk);
}

/** Signed discrete spatial frequency index for a periodic grid of width `n`. */
export function sierraSpatialFrequency(i: number, n: number): number {
  return i < n / 2 ? i : i - n;
}

const PEAK_K = TAU / SIERRA_WAVE_BANDS[0].peak;
const PEAK_RATE = sierraDispersion(PEAK_K);

// Match the integrated power of max(cos(theta), 0)^spread over one quadrant.
const BRANCH_MASS: readonly [number, number] = [
  computeBranchMass(SIERRA_WAVE_BANDS[0].spread),
  computeBranchMass(SIERRA_WAVE_BANDS[1].spread)
];

function computeBranchMass(spread: number): number {
  const step = Math.PI / 1024;
  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += Math.cos((i + 0.5) * step) ** spread;
  }
  return (sum * step) / Math.sqrt(TAU);
}

/**
 * Directional wave energy density relative to the band heading (Grainger et al. 2023
 * wrapped Gaussian bimodal split for shorter waves + forward/return power lobes).
 */
export function sierraWindSpread(ca: number, k: number, band: 0 | 1): number {
  const { spread } = SIERRA_WAVE_BANDS[band];
  let forward = Math.max(0, ca) ** spread;
  const weight = smooth(1.15, 2.75, k / PEAK_K);
  if (weight > 0) {
    const inv = PEAK_RATE / Math.max(1e-9, sierraDispersion(k));
    const angle = Math.min(Math.PI / 4, 2 * Math.exp(-2.12 * inv));
    const width = 0.43 - (0.145 / 3) * (4 * inv * inv - inv ** 8);
    const theta = Math.acos(Math.min(1, Math.max(-1, ca)));
    const a = (theta - angle) / width;
    const b = (theta + angle) / width;
    const c = (theta + angle - TAU) / width;
    const pair =
      (Math.exp(-0.5 * a * a) + Math.exp(-0.5 * b * b) + Math.exp(-0.5 * c * c)) *
      (BRANCH_MASS[band] / width);
    forward += weight * (pair - forward);
  }
  return 0.012 + 0.96 * forward + 0.08 * Math.max(0, -ca) ** (spread * 0.53);
}

/**
 * Generate deterministic complex wave seeds for both bands packed as RGBA float32
 * (`RG` = Band 0 26.4 m swell, `BA` = Band 1 5.82 m capillary chop), normalized
 * so each band hits its exact target RMS surface slope under centered differences.
 */
export function generateSierraWaveSeeds(n: number, fromLake = false): Float32Array {
  if (!Number.isInteger(n) || n < 4 || (n & (n - 1)) !== 0) {
    throw new RangeError("generateSierraWaveSeeds: n must be a power of two >= 4");
  }
  const data = new Float32Array(4 * n * n);
  const random = sierraRand(3847103);
  const sign = fromLake ? -1 : 1;

  for (let band = 0 as 0 | 1; band < 2; band = (band + 1) as 0 | 1) {
    const { length, peak, heading, rms } = SIERRA_WAVE_BANDS[band];
    const step = length / n;
    const frequency = TAU / length;
    const kp = TAU / peak;
    let slopeVariance = 0;

    for (let j = 0; j < n; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const x = sierraSpatialFrequency(i, n);
        const z = sierraSpatialFrequency(j, n);
        const m = Math.hypot(x, z);
        if (!m || m >= n * CUTOFF) continue;
        const k = frequency * m;
        const ca = (sign * (Math.cos(heading) * z + Math.sin(heading) * x)) / m;
        const directional = sierraWindSpread(ca, k, band);
        const taper = 1 - smooth(0.24, CUTOFF, m / n);
        const density = (directional * taper * taper * Math.exp(-1.28 * (kp / k) ** 2)) / k ** 4;
        const amp = Math.sqrt(-2 * Math.log(Math.max(1e-7, random())) * density);
        const phase = TAU * random();
        const idx = 4 * (i + j * n) + 2 * band;
        data[idx] = amp * Math.cos(phase);
        data[idx + 1] = amp * Math.sin(phase);
        const dx = Math.sin((TAU * x) / n) / step;
        const dz = Math.sin((TAU * z) / n) / step;
        slopeVariance += 0.5 * amp * amp * (dx * dx + dz * dz);
      }
    }

    const factor = slopeVariance > 0 ? rms / Math.sqrt(slopeVariance) : 0;
    for (let i = band * 2; i < data.length; i += 4) {
      data[i] = data[i]! * factor;
      data[i + 1] = data[i + 1]! * factor;
    }
  }
  return data;
}

/**
 * Generate the seamless periodic Sierra surface atlas (`size × size` RGBA8, default 256):
 * - `R, G`: centered-difference multi-octave wave slopes encoded around 0.5
 * - `B`: multi-octave wave intensity field
 * - `A`: Voronoi bubble-edge distance field for frothy shoreline & wake lace
 */
export function createSierraSurfaceAtlas(size = 256): Uint8Array {
  if (!Number.isInteger(size) || size < 16 || (size & (size - 1)) !== 0) {
    throw new RangeError("createSierraSurfaceAtlas: size must be a power of two >= 16");
  }
  const n = size;
  const m = n - 1;
  const texels = n * n;
  const texelMask = texels - 1;
  const shift = Math.round(Math.log2(n));

  let seed = 0x719cada;
  function rng(): number {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const randomTable = (): Float32Array => Float32Array.from({ length: texels }, rng);
  const random = randomTable();

  function tile(x: number, y: number, cells: number, offset: number): number {
    const sx = x * cells;
    const sy = y * cells;
    const i = Math.floor(sx);
    const j = Math.floor(sy);
    const wrap = cells - 1;
    const a = (i & wrap) + offset;
    const b = ((i + 1) & wrap) + offset;
    const c = (j & wrap) * n;
    const d = ((j + 1) & wrap) * n;
    let fx = sx - i;
    let fy = sy - j;
    fx *= fx * (3 - 2 * fx);
    fy *= fy * (3 - 2 * fy);
    const v00 = random[(c + a) & texelMask]!;
    const v10 = random[(c + b) & texelMask]!;
    const v01 = random[(d + a) & texelMask]!;
    const v11 = random[(d + b) & texelMask]!;
    return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
  }

  const foamX = randomTable();
  const foamY = randomTable();

  function edge(x: number, y: number): number {
    const sx = x * 16;
    const sy = y * 16;
    const ix = Math.floor(sx);
    const iy = Math.floor(sy);
    let d1 = 10;
    let d2 = 10;
    for (let j = iy - 1; j <= iy + 1; j += 1) {
      for (let i = ix - 1; i <= ix + 1; i += 1) {
        const p = (i & 15) + (j & 15) * 16;
        const dx = i + foamX[p]! - sx;
        const dy = j + foamY[p]! - sy;
        const d = dx * dx + dy * dy;
        d2 = Math.min(d2, Math.max(d1, d));
        d1 = Math.min(d1, d);
      }
    }
    return Math.sqrt(d2) - Math.sqrt(d1);
  }

  const data = new Uint8Array(texels * 4);
  const height = new Float32Array(texels);
  const packed = (x: number): number => Math.min(255, Math.max(0, Math.round(255 * x)));

  for (let i = 0; i < texels; i += 1) {
    const u = (i & m) / n;
    const v = (i >>> shift) / n;
    const x = u + 0.066 * tile(u, v, 8, 0) + 0.012 * tile(u, v, 16, 16);
    const y = v + 0.065 * tile(u, v, 8, 32) + 0.012 * tile(u, v, 16, 48);
    const a = tile(x, y, 4, 60);
    const b = tile(x, y, 8, 64);
    const c = tile(x, y, 16, 72);
    const d = tile(x, y, 32, 88);
    const e = tile(x, y, 64, 120);
    height[i] = 0.43 * b + 0.33 * c + 0.17 * d + 0.07 * e;
    data[4 * i + 2] = packed(a * 0.41 + b * 0.29 + c * 0.19 + d * 0.18 + e * 0.13 - 0.1);
    data[4 * i + 3] = packed(edge(x, y) * 1.64);
  }

  for (let i = 0; i < texels; i += 1) {
    const row = i & ~m;
    const dx = height[row + ((i + 1) & m)]! - height[row + ((i - 1) & m)]!;
    const dz = height[(i + n) & texelMask]! - height[(i - n) & texelMask]!;
    data[4 * i] = packed(0.5 - dx * 3.6);
    data[4 * i + 1] = packed(0.5 - dz * 3.6);
  }

  return data;
}

/** In-place 1D radix-2 Cooley-Tukey inverse FFT (+1 sign in exp(+i·2π·kn/N), unnormalized). */
function fft1dInverse(re: Float64Array, im: Float64Array, n: number): void {
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = TAU / len;
    const wStepR = Math.cos(angle);
    const wStepI = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < half; k += 1) {
        const i0 = start + k;
        const i1 = i0 + half;
        const ur = re[i0]!;
        const ui = im[i0]!;
        const vr = re[i1]! * wr - im[i1]! * wi;
        const vi = re[i1]! * wi + im[i1]! * wr;
        re[i0] = ur + vr;
        im[i0] = ui + vi;
        re[i1] = ur - vr;
        im[i1] = ui - vi;
        const nextWr = wr * wStepR - wi * wStepI;
        wi = wr * wStepI + wi * wStepR;
        wr = nextWr;
      }
    }
  }
}

/**
 * Generate a seamlessly periodic 2-band directional k^-4 spectral slope atlas (`size × size` RGBA8, default 128):
 * - `RG`: 26.4 m macro swell directional slopes encoded as `0.5 + 2.2 * physicalSlope`
 * - `BA`: 5.82 m capillary chop directional slopes encoded as `0.5 + 2.2 * physicalSlope`
 *
 * Uses one complex 2D inverse radix-2 FFT packing both Hermitian-projected real bands
 * (identical to `spectrum.js:createSpectrum`), executing in ~3 ms on CPU at startup.
 */
export function createSierraSpectralSlopeAtlas(size = 128): Uint8Array {
  if (!Number.isInteger(size) || size < 16 || (size & (size - 1)) !== 0) {
    throw new RangeError("createSierraSpectralSlopeAtlas: size must be a power of two >= 16");
  }
  const seeds = generateSierraWaveSeeds(size, false);
  const gridRe = new Float64Array(size * size);
  const gridIm = new Float64Array(size * size);

  // Project both bands into real spatial fields at t = 0 and pack as real + i·imag:
  // H_b(k) = 0.5 * (A_b(k) + conj(A_b(-k))), then Z(k) = H_0(k) + i * H_1(k).
  for (let j = 0; j < size; j += 1) {
    const nj = (size - j) & (size - 1);
    for (let i = 0; i < size; i += 1) {
      const ni = (size - i) & (size - 1);
      const a = 4 * (i + j * size);
      const b = 4 * (ni + nj * size);
      const re0 = 0.5 * (seeds[a]! + seeds[b]!);
      const im0 = 0.5 * (seeds[a + 1]! - seeds[b + 1]!);
      const re1 = 0.5 * (seeds[a + 2]! + seeds[b + 2]!);
      const im1 = 0.5 * (seeds[a + 3]! - seeds[b + 3]!);
      const idx = i + j * size;
      gridRe[idx] = re0 - im1;
      gridIm[idx] = im0 + re1;
    }
  }

  // Row-wise 1D inverse FFT
  const rowRe = new Float64Array(size);
  const rowIm = new Float64Array(size);
  for (let j = 0; j < size; j += 1) {
    const offset = j * size;
    for (let i = 0; i < size; i += 1) {
      rowRe[i] = gridRe[offset + i]!;
      rowIm[i] = gridIm[offset + i]!;
    }
    fft1dInverse(rowRe, rowIm, size);
    for (let i = 0; i < size; i += 1) {
      gridRe[offset + i] = rowRe[i]!;
      gridIm[offset + i] = rowIm[i]!;
    }
  }

  // Column-wise 1D inverse FFT
  const colRe = new Float64Array(size);
  const colIm = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j < size; j += 1) {
      const idx = i + j * size;
      colRe[j] = gridRe[idx]!;
      colIm[j] = gridIm[idx]!;
    }
    fft1dInverse(colRe, colIm, size);
    for (let j = 0; j < size; j += 1) {
      const idx = i + j * size;
      gridRe[idx] = colRe[j]!;
      gridIm[idx] = colIm[j]!;
    }
  }

  // Centered finite differences matching `spectrum.js:derivatives`:
  // dx = h(p - (1,0)) - h(p + (1,0)), dz = h(p - (0,1)) - h(p + (0,1)),
  // encoded as 0.5 + d * (1.1 * n / period) -> 2.2x physical slope.
  const mask = size - 1;
  const k0 = (1.1 * size) / SIERRA_WAVE_PERIODS[0];
  const k1 = (1.1 * size) / SIERRA_WAVE_PERIODS[1];
  const out = new Uint8Array(size * size * 4);
  const pack = (v: number): number => Math.min(255, Math.max(0, Math.round(255 * v)));

  for (let j = 0; j < size; j += 1) {
    const jm = ((j - 1) & mask) * size;
    const jp = ((j + 1) & mask) * size;
    const row = j * size;
    for (let i = 0; i < size; i += 1) {
      const im = (i - 1) & mask;
      const ip = (i + 1) & mask;
      const dx0 = gridRe[row + im]! - gridRe[row + ip]!;
      const dz0 = gridRe[jm + i]! - gridRe[jp + i]!;
      const dx1 = gridIm[row + im]! - gridIm[row + ip]!;
      const dz1 = gridIm[jm + i]! - gridIm[jp + i]!;
      const o = 4 * (row + i);
      out[o] = pack(0.5 + dx0 * k0);
      out[o + 1] = pack(0.5 + dz0 * k0);
      out[o + 2] = pack(0.5 + dx1 * k1);
      out[o + 3] = pack(0.5 + dz1 * k1);
    }
  }

  return out;
}

const surfaceAtlasCache = new Map<number, Uint8Array>();
const spectralSlopeAtlasCache = new Map<number, Uint8Array>();

/** Process-wide cached `createSierraSurfaceAtlas(size)` bytes (zero per-scene rebuild cost). */
export function getCachedSierraSurfaceAtlas(size = 256): Uint8Array {
  let cached = surfaceAtlasCache.get(size);
  if (!cached) {
    cached = createSierraSurfaceAtlas(size);
    surfaceAtlasCache.set(size, cached);
  }
  return cached;
}

/** Process-wide cached `createSierraSpectralSlopeAtlas(size)` bytes (zero per-scene rebuild cost). */
export function getCachedSierraSpectralSlopeAtlas(size = 128): Uint8Array {
  let cached = spectralSlopeAtlasCache.get(size);
  if (!cached) {
    cached = createSierraSpectralSlopeAtlas(size);
    spectralSlopeAtlasCache.set(size, cached);
  }
  return cached;
}

export type SierraBuoyancyProbe = (
  x: number,
  z: number,
  timeSeconds: number,
  slope?: [number, number]
) => number;

interface BuoyancyMode {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  a: number;
  b: number;
  c: number;
  d: number;
}

interface BuoyancyShell {
  readonly r: number;
  readonly omega: number;
  end: number;
}

/**
 * Dominant-mode CPU buoyancy probe adapted from `spectrum.js:buoyancy`.
 * Evaluates the energetic travelling modes of the 26.4 m Sierra swell spectrum
 * with zero GPU readback, caching dispersion rotations per instant `timeSeconds`.
 */
export function createSierraBuoyancyProbe(size = 64, fromLake = false): SierraBuoyancyProbe {
  const seeds = generateSierraWaveSeeds(size, fromLake);
  const modeCap = Math.min(896, size * size);
  const dominant = Array.from({ length: size * size }, (_, i) => i * 4)
    .sort((i, j) => seeds[j]! ** 2 + seeds[j + 1]! ** 2 - seeds[i]! ** 2 - seeds[i + 1]! ** 2)
    .slice(0, modeCap);

  const pairs = new Map<number, BuoyancyMode>();
  for (const idx of dominant) {
    const cell = idx >> 2;
    const u = sierraSpatialFrequency(cell % size, size);
    const v = sierraSpatialFrequency(Math.floor(cell / size), size);
    if (u === 0 && v === 0) continue;
    const amp2 = seeds[idx]! * seeds[idx]! + seeds[idx + 1]! * seeds[idx + 1]!;
    if (amp2 <= 0) continue;
    const sign = v < 0 || (v === 0 && u < 0) ? -1 : 1;
    const x = sign * u;
    const z = sign * v;
    const key = z * (size + 1) + x;
    let m = pairs.get(key);
    if (!m) {
      m = { x, z, r: x * x + z * z, a: 0, b: 0, c: 0, d: 0 };
      pairs.set(key, m);
    }
    m.a += seeds[idx]!;
    m.b += seeds[idx + 1]!;
    m.c += sign * seeds[idx + 1]!;
    m.d -= sign * seeds[idx]!;
  }

  const modes = [...pairs.values()].sort((a, b) => a.r - b.r);
  if (modes.length === 0) {
    return (_x, _z, _t, slope) => {
      if (slope) {
        slope[0] = 0;
        slope[1] = 0;
      }
      return 0;
    };
  }

  const shells: BuoyancyShell[] = [];
  const coeff = new Float64Array(modes.length * 4);
  const rotated = new Float64Array(modes.length * 2);
  const coords = new Uint16Array(modes.length * 2);
  let limit = 1;
  for (const m of modes) {
    limit = Math.max(limit, Math.abs(m.x), Math.abs(m.z));
  }

  for (let j = 0; j < modes.length; j += 1) {
    const mode = modes[j]!;
    const lastShell = shells[shells.length - 1];
    if (!lastShell || mode.r !== lastShell.r) {
      shells.push({
        r: mode.r,
        omega: sierraDispersion((Math.sqrt(mode.r) * TAU) / SIERRA_WAVE_PERIODS[0]),
        end: 2 * j + 2
      });
    } else {
      lastShell.end = 2 * j + 2;
    }
    coeff[4 * j] = mode.a;
    coeff[4 * j + 1] = mode.b;
    coeff[4 * j + 2] = mode.c;
    coeff[4 * j + 3] = mode.d;
    coords[2 * j] = 2 * (mode.x + limit);
    coords[2 * j + 1] = 2 * (mode.z + limit);
  }

  const ex = new Float64Array(4 * limit + 2);
  const ez = new Float64Array(ex.length);
  const filter = new Float64Array(limit + 1);
  const derivative = new Float64Array(ex.length);
  for (let j = 1; j <= limit; j += 1) {
    const a = (Math.PI * j) / size;
    const d = (Math.sin(2 * a) * size) / SIERRA_WAVE_PERIODS[0];
    filter[j] = (Math.sin(a) / a) ** 2;
    derivative[2 * (limit + j)] = d;
    derivative[2 * (limit - j)] = -d;
  }

  function axis(out: Float64Array, pos: number, filtered: boolean): void {
    const theta = TAU * (pos / SIERRA_WAVE_PERIODS[0] - 0.5 / size);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const mid = 2 * limit;
    let re = 1;
    let im = 0;
    out[mid] = 1;
    out[mid + 1] = 0;
    for (let i = 2; i <= mid; i += 2) {
      const r = re * c - im * s;
      im = re * s + im * c;
      re = r;
      const scale = filtered ? filter[i >> 1]! : 1;
      out[mid + i] = re * scale;
      out[mid - i] = re * scale;
      out[mid + i + 1] = im * scale;
      out[mid - i + 1] = -im * scale;
    }
  }

  let previousTime = Number.NaN;
  return (x: number, z: number, timeSeconds: number, slope?: [number, number]): number => {
    if (previousTime !== timeSeconds) {
      previousTime = timeSeconds;
      let i = 0;
      for (const shell of shells) {
        const c = Math.cos(shell.omega * timeSeconds);
        const s = Math.sin(shell.omega * timeSeconds);
        for (; i < shell.end; i += 2) {
          rotated[i] = coeff[2 * i]! * c + coeff[2 * i + 1]! * s;
          rotated[i + 1] = coeff[2 * i + 2]! * c + coeff[2 * i + 3]! * s;
        }
      }
    }
    const wantSlope = slope !== undefined;
    axis(ex, x, wantSlope);
    axis(ez, z, wantSlope);
    let sum = 0;
    if (wantSlope) {
      let dx = 0;
      let dz = 0;
      for (let i = 0; i < rotated.length; i += 2) {
        const j = coords[i]!;
        const k = coords[i + 1]!;
        const a = ex[j]!;
        const b = ex[j + 1]!;
        const c = ez[k]!;
        const d = ez[k + 1]!;
        const re = a * c - b * d;
        const im = a * d + b * c;
        sum += rotated[i]! * re - rotated[i + 1]! * im;
        const dh = -rotated[i]! * im - rotated[i + 1]! * re;
        dx += dh * derivative[j]!;
        dz += dh * derivative[k]!;
      }
      slope[0] = dx;
      slope[1] = dz;
      return sum;
    }
    for (let i = 0; i < rotated.length; i += 2) {
      const j = coords[i]!;
      const k = coords[i + 1]!;
      const a = ex[j]!;
      const b = ex[j + 1]!;
      const c = ez[k]!;
      const d = ez[k + 1]!;
      sum += rotated[i]! * (a * c - b * d) - rotated[i + 1]! * (a * d + b * c);
    }
    return sum;
  };
}

export interface FourPointBuoyancySample {
  /** Mean heave elevation (m) across bow, stern, port, and starboard hull points. */
  readonly height: number;
  /** Pitch angle (radians, positive when bow rises above stern). */
  readonly pitch: number;
  /** Roll angle (radians, positive when starboard rises above port). */
  readonly roll: number;
  /** Unit surface normal `[nx, ny, nz]` fitted to the 4-point hull plane. */
  readonly normal: readonly [number, number, number];
}

/**
 * Sample bow, stern, port, and starboard heights around `(x, z)` oriented by `yawRad`
 * to compute hull heave, pitch, roll, and fitted world surface normal.
 */
export function sampleFourPointBuoyancy(
  heightFn: (x: number, z: number, t: number) => number,
  x: number,
  z: number,
  t: number,
  length = 4.2,
  beam = 1.6,
  yawRad = 0
): FourPointBuoyancySample {
  const halfL = Math.max(0.05, Math.abs(length) * 0.5);
  const halfB = Math.max(0.05, Math.abs(beam) * 0.5);
  const fx = Math.sin(yawRad);
  const fz = Math.cos(yawRad);
  const rx = Math.cos(yawRad);
  const rz = -Math.sin(yawRad);

  const hBow = heightFn(x + fx * halfL, z + fz * halfL, t);
  const hStern = heightFn(x - fx * halfL, z - fz * halfL, t);
  const hStarboard = heightFn(x + rx * halfB, z + rz * halfB, t);
  const hPort = heightFn(x - rx * halfB, z - rz * halfB, t);

  const height = 0.25 * (hBow + hStern + hStarboard + hPort);
  const pitchSlope = (hBow - hStern) / (2 * halfL);
  const rollSlope = (hStarboard - hPort) / (2 * halfB);
  const pitch = Math.atan(pitchSlope);
  const roll = Math.atan(rollSlope);

  // Transform hull-axis slopes back to world XZ gradient (orthonormal 2D basis).
  const dhdx = fx * pitchSlope + rx * rollSlope;
  const dhdz = fz * pitchSlope + rz * rollSlope;
  const invLen = 1 / Math.hypot(-dhdx, 1, -dhdz);
  const normal: readonly [number, number, number] = [-dhdx * invLen, invLen, -dhdz * invLen];

  return { height, pitch, roll, normal };
}
