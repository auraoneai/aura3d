import { AuraRuntimeError } from "../../contracts/runtimeError.js";

type Channel = readonly (readonly [period: number, seed: number, amplitude?: number])[];

export interface TileableNoiseOptions {
  /** Width and height in texels, from 1 to 2048. Defaults to 256. */
  readonly size?: number;
  /** Each octave is [lattice cells per tile, integer seed, amplitude = 1]. The summed channel clamps to [0, 1]. */
  readonly r: Channel;
  /** Omit green or blue to copy red. An empty channel is zero. */
  readonly g?: Channel;
  readonly b?: Channel;
  /** Omit alpha for opaque texels. */
  readonly a?: Channel;
}

function hash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function sample(channel: Channel, u: number, v: number): number {
  let sum = 0;
  for (const [period, seed, amplitude = 1] of channel) {
    const x = u * period, y = v * period;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(x0, y0, seed), b = hash(x1, y0, seed);
    const c = hash(x0, y1, seed), d = hash(x1, y1, seed);
    sum += amplitude * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
  }
  return sum;
}

export function tileableNoisePixels({ size = 256, r, g = r, b = r, a }: TileableNoiseOptions) {
  if (!Number.isInteger(size) || size < 1 || size > 2048) {
    throw new AuraRuntimeError("unsupported-texture", "texture.tileableNoise requires integer size 1–2048");
  }
  for (const channel of a === undefined ? [r, g, b] : [r, g, b, a]) {
    if (!Array.isArray(channel)) throw new AuraRuntimeError("unsupported-texture", "Expected an array of noise octaves");
    for (const octave of channel) {
      if (!Array.isArray(octave) || octave.length < 2 || octave.length > 3 ||
          !Number.isInteger(octave[0]) || octave[0] < 1 || octave[0] > 0xffffffff ||
          !Number.isSafeInteger(octave[1]) || (octave[2] !== undefined && (!Number.isFinite(octave[2]) || octave[2] < 0))) {
        throw new AuraRuntimeError("unsupported-texture", "Expected [positive 32-bit period, integer seed, optional nonnegative amplitude]");
      }
    }
  }
  const pixels = new Uint8ClampedArray(4 * size * size);
  // Match linear canvas sampling. Raw uploads do not apply the canvas flipY transform.
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = ((size - 1 - y) * size + x) * 4;
    const u = x / size, v = y / size;
    const red = sample(r, u, v);
    pixels[i] = 255 * red;
    pixels[i + 1] = 255 * (g === r ? red : sample(g, u, v));
    pixels[i + 2] = 255 * (b === r ? red : sample(b, u, v));
    pixels[i + 3] = a === undefined ? 255 : 255 * sample(a, u, v);
  }
  return { width: size, height: size, data: new Uint8Array(pixels.buffer) };
}
