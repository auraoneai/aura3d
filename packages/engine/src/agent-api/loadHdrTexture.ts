/**
 * Radiance `.hdr` (RGBE) to a linear half-float RGBA data texture: the output shape of three.js `HDRLoader`
 * (`HalfFloatType`, linear colour space, no mipmaps). Used by `texture.load("*.hdr")`.
 */
import { fetchBytes, type AssetRequestOptions } from "@aura3d/assets/browser";
import { decodeRgbeEnvironmentMap } from "@aura3d/rendering";
import { parseProductionRadianceHDR } from "@aura3d/rendering/production-runtime";

/** Decoded `.hdr` pixels: RGBA half floats, linear, bottom row first (the row order an image texture has after `flipY`). */
export interface AuraHdrTextureData<T extends Uint16Array | Float32Array = Uint16Array> {
  readonly width: number;
  readonly height: number;
  readonly data: T;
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

/** Decode Radiance Y/X scanlines to linear RGBA, bottom row first. */
export function decodeHdrTextureData(bytes: ArrayBuffer | Uint8Array): AuraHdrTextureData;
export function decodeHdrTextureData(bytes: ArrayBuffer | Uint8Array, precision: "half" | "float"): AuraHdrTextureData<Uint16Array | Float32Array>;
export function decodeHdrTextureData(bytes: ArrayBuffer | Uint8Array, precision: "half" | "float" = "half"): AuraHdrTextureData<Uint16Array | Float32Array> {
  if (precision !== "half" && precision !== "float") throw new Error("HDR texture precision must be half or float");
  const radiance = parseProductionRadianceHDR(bytes);
  const linear = decodeRgbeEnvironmentMap({ width: radiance.width, height: radiance.height, data: radiance.rgbe, exposure: radiance.exposure });
  const { width, height } = linear;
  const data = precision === "half" ? new Uint16Array(width * height * 4) : new Float32Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    // The file stores the top row first; a texture's first row is the bottom one.
    const source = (height - 1 - y) * width * 4;
    const target = y * width * 4;
    for (let x = 0; x < width * 4; x += 1) {
      const value = linear.data[source + x]!;
      if (!Number.isFinite(value)) throw new Error("HDR texture pixels must be finite");
      data[target + x] = precision === "half" ? hdrFloatToHalf(value) : value;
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
  precision: "half" | "float" = "half"
): Promise<AuraHdrTextureData<Uint16Array | Float32Array>> {
  const buffer = await fetchBytes(url, signal, onProgress, request);
  if (buffer.byteLength === 0) throw new Error("HDR texture file is empty");
  return decodeHdrTextureData(buffer, precision);
}
