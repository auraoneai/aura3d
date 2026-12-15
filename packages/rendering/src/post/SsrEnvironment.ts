import { toHalfFloat } from "../textures/TextureFormatInfo";

/** Top row points north (+Y), horizontal centre points along +X. */
export interface SsrEnvironment {
  readonly width: number;
  readonly height: number;
  readonly rgb: ArrayLike<number>;
  readonly revision: number;
}
export interface SsrDistribution {
  readonly width: number;
  readonly height: number;
  readonly revision: number;
  readonly pixels: Uint16Array;
}

const cache = new WeakMap<object, SsrDistribution>();

/** Walker alias table. The lower half holds probability and alias XY,
 * while the top half holds linear HDR and density per steradian. Integer
 * coordinates up to 1023 are exactly representable as binary16. */
export function ssrDistribution(source: SsrEnvironment): SsrDistribution {
  const { width, height, revision, rgb } = source;
  const count = width * height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 1024 || height > 512 || !Number.isSafeInteger(revision) || rgb?.length !== 3 * count) {
    throw new RangeError("SSR requires a linear RGB environment up to 1024x512 and an integer revision");
  }
  const hit = cache.get(rgb);
  if (hit && hit.revision === revision && hit.width === width && hit.height === height) return hit;
  const weights = new Float64Array(count);
  const areas = new Float64Array(height);
  const pixels = new Uint16Array(8 * count);
  let sum = 0;
  for (let y = 0; y < height; y++) {
    areas[y] = (2 * Math.PI / width) * (Math.cos(y * Math.PI / height) - Math.cos((y + 1) * Math.PI / height));
    for (let x = 0; x < width; x++) {
      const i = x + width * y;
      const r = rgb[i * 3]!, g = rgb[i * 3 + 1]!, b = rgb[i * 3 + 2]!;
      if (!(Math.min(r,g,b) >= 0 && Math.max(r,g,b) <= 65504)) throw new RangeError("Invalid SSR environment radiance");
      pixels[i * 4] = toHalfFloat(r);
      pixels[i * 4 + 1] = toHalfFloat(g);
      pixels[i * 4 + 2] = toHalfFloat(b);
      weights[i] = (0.2126 * r + 0.7152 * g + 0.0722 * b) * areas[y]!;
      sum += weights[i]!;
    }
  }
  const small: number[] = [], large: number[] = [];
  for (let i = 0; i < count; i++) {
    const area = areas[Math.floor(i / width)]!;
    weights[i] = count * (sum ? weights[i]! / sum : area / (4 * Math.PI));
    (weights[i]! < 1 ? small : large).push(i);
  }
  // Reconstruct density from the quantized alias table so both sampling
  // techniques see exactly the same proposal, including near the poles.
  const mass = new Float64Array(count);
  function emit(i: number, alias: number, probability: number) {
    const base = (count + i) * 4;
    const high = Math.floor(2048 * probability);
    const low = Math.round((2048 * probability - high) * 2048);
    const q = (high + low / 2048) / 2048;
    pixels[base] = toHalfFloat(high / 2048);
    pixels[base + 3] = toHalfFloat(low / 2048);
    pixels[base + 1] = toHalfFloat(alias % width);
    pixels[base + 2] = toHalfFloat(Math.floor(alias / width));
    mass[i] = mass[i]! + q;
    mass[alias] = mass[alias]! + (1 - q);

  }
  while (small.length && large.length) {
    const i = small.pop()!, j = large.pop()!;
    emit(i, j, weights[i]!);
    weights[j] = weights[j]! + weights[i]! - 1;
    (weights[j]! < 1 ? small : large).push(j);
  }
  for (const i of small) emit(i, i, 1);
  for (const i of large) emit(i, i, 1);
  for (let i = 0; i < count; i++) {
    // A polar emitter can exceed half float range. Store probability
    // scaled by 2^14, derive density using the texel's area in the shader.
    pixels[i * 4 + 3] = toHalfFloat(mass[i]! * 16384 / count);
  }
  const result = { width, height, revision, pixels };
  cache.set(rgb, result);
  return result;
}

export function uploadSsrEnvironment(gl: WebGL2RenderingContext, data: SsrDistribution): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error("SSR environment allocation failed");
  const prior = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
  const premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
  try {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, data.width, 2 * data.height, 0, gl.RGBA, gl.HALF_FLOAT, data.pixels);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return texture;
  } catch (error) {
    gl.deleteTexture(texture);
    throw error;
  } finally {
    gl.bindTexture(gl.TEXTURE_2D, prior);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
  }
}
