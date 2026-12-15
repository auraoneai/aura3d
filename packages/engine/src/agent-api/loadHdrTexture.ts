/**
 * Radiance `.hdr` (RGBE) to a linear half- or full-float RGBA data texture: the output shape of three.js `HDRLoader`
 * (`HalfFloatType`, linear colour space, no mipmaps). Used by `texture.load("*.hdr")`.
 */
import { fetchBytes } from "@aura3d/assets/runtime";
import type { AssetRequestOptions } from "@aura3d/assets/browser";
import { decodeRgbeEnvironmentMap } from "@aura3d/rendering";
import { parseProductionRadianceHDR } from "@aura3d/rendering/production-runtime";

/** Decoded `.hdr` pixels: RGBA half or full floats, linear, bottom row first (the row order an image texture has after `flipY`). */
export interface AuraHdrTextureData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint16Array | Float32Array;
}

const floatView = new Float32Array(1);
const bitsView = new Uint32Array(floatView.buffer);

/** IEEE 754 binary32 to binary16, round to nearest. Radiance values are never negative; the largest half is the ceiling. */
export function hdrFloatToHalf(value: number): number {
  if (!(value > 0)) return 0;
  if (value >= 65504) return 0x7bff;
  floatView[0] = value;
  const bits = bitsView[0]!;
  const exponent = ((bits >>> 23) & 0xff) - 127;
  const mantissa = bits & 0x7fffff;
  if (exponent < -25) return 0;
  if (exponent < -14) {
    const shift = -14 - exponent;
    return ((mantissa | 0x800000) + (1 << (12 + shift))) >>> (13 + shift);
  }
  return ((exponent + 15) << 10) + ((mantissa + 0x1000) >>> 13);
}

/** Decode a Radiance `.hdr` file (`FORMAT=32-bit_rle_rgbe`) in any of its eight pixel orders. */
export function decodeHdrTextureData(bytes: ArrayBuffer | Uint8Array, type: "half" | "float" = "half"): AuraHdrTextureData {
  const radiance = parseProductionRadianceHDR(bytes);
  const linear = decodeRgbeEnvironmentMap({ width: radiance.width, height: radiance.height, exposure: radiance.exposure, data: radiance.rgbe });
  const { width, height } = linear;
  if (type !== "half" && type !== "float") throw new Error("Invalid HDR texture data type");
  const data = type === "float" ? new Float32Array(width * height * 4) : new Uint16Array(width * height * 4);
  const one = hdrFloatToHalf(1);
  for (let y = 0; y < height; y += 1) {
    // The parser returns the top row first; a texture's first row is the bottom one.
    const source = (height - 1 - y) * width * 4;
    const target = y * width * 4;
    if (data instanceof Float32Array) {
      data.set(linear.data instanceof Float32Array ? linear.data.subarray(source, source + width * 4) : linear.data.slice(source, source + width * 4), target);
      continue;
    }
    for (let x = 0; x < width * 4; x += 4) {
      data[target + x] = hdrFloatToHalf(linear.data[source + x] ?? 0);
      data[target + x + 1] = hdrFloatToHalf(linear.data[source + x + 1] ?? 0);
      data[target + x + 2] = hdrFloatToHalf(linear.data[source + x + 2] ?? 0);
      data[target + x + 3] = one;
    }
  }
  return { width, height, data };
}

/** Fetch and decode a `.hdr` URL under the given request policy. */
export async function loadHdrTextureData(
  url: string,
  signal?: AbortSignal,
  onProgress?: (progress: { readonly loaded: number; readonly total?: number }) => void,
  request: AssetRequestOptions = {},
  type: "half" | "float" = "half"
): Promise<AuraHdrTextureData> {
  const buffer = await fetchBytes(url, signal, onProgress, request);
  if (buffer.byteLength === 0) throw new Error("HDR texture file is empty");
  return decodeHdrTextureData(buffer, type);
}
