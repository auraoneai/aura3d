/**
 * Owen-scrambled Sobol points for the scene path tracer (`renderer.pathTrace({ sampler: "sobol" })`).
 *
 * Follows Brent Burley, "Practical Hash-based Owen Scrambling" (JCGT 9(4), 2020): a hash that only carries towards
 * less significant digits stands in for the Owen permutation tree, so no direction-number table or texture is needed.
 * Written after the path-trace sampler of anomalyco/bloodshot (MIT, Copyright (c) 2026 Anomaly).
 *
 * The first two Sobol dimensions are reused for every pair of random numbers a path needs. Each pair shuffles the
 * sample order and scrambles both axes with its own key, which keeps the pairs independent of each other while every
 * power-of-two block of samples stays stratified within a pair.
 *
 * The TypeScript functions are the reference for the two shader chunks; all three run the same u32 arithmetic.
 */

/** Weyl increment that separates the keys of neighbouring pairs. */
const PAIR_STEP = 0x9e3779b9;

/** The path tracer's integer hash (`ptHash` in both kernels). */
export function pathTraceHash(value: number): number {
  let x = value >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/** Reverses the 32 bits of `value`. */
export function reverseBits32(value: number): number {
  let x = value >>> 0;
  x = (x >>> 16) | (x << 16);
  x = ((x >>> 8) & 0x00ff00ff) | ((x & 0x00ff00ff) << 8);
  x = ((x >>> 4) & 0x0f0f0f0f) | ((x & 0x0f0f0f0f) << 4);
  x = ((x >>> 2) & 0x33333333) | ((x & 0x33333333) << 2);
  x = ((x >>> 1) & 0x55555555) | ((x & 0x55555555) << 1);
  return x >>> 0;
}

/** Owen scramble of a bit-reversed value: every step only carries towards less significant digits. */
function scrambleReversed(value: number, seed: number): number {
  let x = value;
  x ^= Math.imul(x, 0x3d20adea);
  x = (x + seed) | 0;
  x = Math.imul(x, (seed >>> 16) | 1);
  x ^= Math.imul(x, 0x05526c56);
  x ^= Math.imul(x, 0x53a22864);
  return x >>> 0;
}

/** Second Sobol dimension of `index`, with its digits already reversed (the first dimension is the index itself). */
function sobolSecondReversed(index: number): number {
  let x = index;
  x ^= x >>> 16;
  x ^= (x & 0xff00ff00) >>> 8;
  x ^= (x & 0xf0f0f0f0) >>> 4;
  x ^= (x & 0xcccccccc) >>> 2;
  x ^= (x & 0xaaaaaaaa) >>> 1;
  return x >>> 0;
}

/**
 * The scrambled 2D point in [0, 1)² of one sample.
 *
 * @param sampleIndex Index of the sample in the pixel's sequence.
 * @param pair Which pair of random numbers of the path this is (see the dimension table in the trace kernels).
 * @param pixelSeed Hash of the pixel and the accumulation seed, the same for every sample of the pixel.
 */
export function sobolPair(sampleIndex: number, pair: number, pixelSeed: number): readonly [number, number] {
  const key = pathTraceHash(pixelSeed + Math.imul(pair, PAIR_STEP));
  const index = reverseBits32(scrambleReversed(reverseBits32(sampleIndex), key));
  const x = reverseBits32(scrambleReversed(index, pathTraceHash(key + 1)));
  const y = reverseBits32(scrambleReversed(sobolSecondReversed(index), pathTraceHash(key + 2)));
  return [(x >>> 8) * 2 ** -24, (y >>> 8) * 2 ** -24];
}

/** WGSL twin of {@link sobolPair}, as `ptSobolPair`. The including kernel supplies `ptHash`. */
export const PT_SOBOL_WGSL = /* wgsl */ `fn ptOwenReversed(v: u32, s: u32) -> u32 {
  var x = v;
  x = x ^ (x * 0x3d20adeau); x = x + s; x = x * ((s >> 16u) | 1u); x = x ^ (x * 0x05526c56u); x = x ^ (x * 0x53a22864u);
  return x;
}
fn ptSobolSecondReversed(v: u32) -> u32 {
  var x = v;
  x = x ^ (x >> 16u); x = x ^ ((x & 0xff00ff00u) >> 8u); x = x ^ ((x & 0xf0f0f0f0u) >> 4u);
  x = x ^ ((x & 0xccccccccu) >> 2u); x = x ^ ((x & 0xaaaaaaaau) >> 1u);
  return x;
}
fn ptSobolPair(sampleIndex: u32, pair: u32, pixelSeed: u32) -> vec2<f32> {
  let key = ptHash(pixelSeed + pair * 0x9e3779b9u);
  let index = reverseBits(ptOwenReversed(reverseBits(sampleIndex), key));
  let x = reverseBits(ptOwenReversed(index, ptHash(key + 1u)));
  let y = reverseBits(ptOwenReversed(ptSobolSecondReversed(index), ptHash(key + 2u)));
  return vec2<f32>(f32(x >> 8u), f32(y >> 8u)) * (1.0 / 16777216.0);
}`;

/** GLSL ES 3.00 twin of {@link sobolPair}, as `ptSobolPair`. The including kernel supplies `ptHash`. */
export const PT_SOBOL_GLSL = /* glsl */ `uint ptReverseBits(uint x) {
  x = (x >> 16u) | (x << 16u);
  x = ((x >> 8u) & 0x00ff00ffu) | ((x & 0x00ff00ffu) << 8u);
  x = ((x >> 4u) & 0x0f0f0f0fu) | ((x & 0x0f0f0f0fu) << 4u);
  x = ((x >> 2u) & 0x33333333u) | ((x & 0x33333333u) << 2u);
  return ((x >> 1u) & 0x55555555u) | ((x & 0x55555555u) << 1u);
}
uint ptOwenReversed(uint x, uint s) {
  x ^= x * 0x3d20adeau; x += s; x *= (s >> 16u) | 1u; x ^= x * 0x05526c56u; x ^= x * 0x53a22864u;
  return x;
}
uint ptSobolSecondReversed(uint x) {
  x ^= x >> 16u; x ^= (x & 0xff00ff00u) >> 8u; x ^= (x & 0xf0f0f0f0u) >> 4u; x ^= (x & 0xccccccccu) >> 2u; x ^= (x & 0xaaaaaaaau) >> 1u;
  return x;
}
vec2 ptSobolPair(uint sampleIndex, uint pair, uint pixelSeed) {
  uint key = ptHash(pixelSeed + pair * 0x9e3779b9u);
  uint index = ptReverseBits(ptOwenReversed(ptReverseBits(sampleIndex), key));
  uint x = ptReverseBits(ptOwenReversed(index, ptHash(key + 1u)));
  uint y = ptReverseBits(ptOwenReversed(ptSobolSecondReversed(index), ptHash(key + 2u)));
  return vec2(float(x >> 8u), float(y >> 8u)) * (1.0 / 16777216.0);
}`;
