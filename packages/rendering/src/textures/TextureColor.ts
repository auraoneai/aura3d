import { convertColorPrimaries, decodeColorTransfer, encodeColorTransfer } from "../ColorManagement";
import type { Texture, TexturePixelData } from "../Texture";
import { fromHalfFloat, toHalfFloat } from "./TextureFormatInfo";

// Compute the D65 transform once. Negative components must survive a float upload.
const red = convertColorPrimaries([1, 0, 0], "display-p3", "srgb");
const green = convertColorPrimaries([0, 1, 0], "display-p3", "srgb");
const blue = convertColorPrimaries([0, 0, 1], "display-p3", "srgb");

/** Convert retained source pixels to the native sampling representation. Never transform alpha. */
export function textureStoragePixels<T extends TexturePixelData>(texture: Texture, pixels: T): T {
  const { transfer, primaries, colorSpace } = texture;
  if (texture.colorRole === "data" || (transfer === colorSpace && primaries === "srgb")) return pixels;
  const half = texture.format === "rgba16f";
  const bytes = texture.format === "rgba8" || texture.format === "rgba8-srgb";
  const read = (v: number) => decodeColorTransfer(bytes ? v / 255 : half ? fromHalfFloat(v) : v, transfer);
  const write = (v: number) => bytes ? Math.round(255 * Math.max(0, Math.min(1, encodeColorTransfer(v, colorSpace))))
    : half ? toHalfFloat(v) : v;
  const copy = pixels.slice();
  for (let i = 0; i < pixels.length; i += 4) {
    const r = read(pixels[i]!), g = read(pixels[i + 1]!), b = read(pixels[i + 2]!);
    if (primaries === "display-p3") {
      for (let c = 0; c < 3; c++) copy[i + c] = write(red[c]! * r + green[c]! * g + blue[c]! * b);
    } else {
      copy[i] = write(r);
      copy[i + 1] = write(g);
      copy[i + 2] = write(b);
    }
  }
  return copy as T;
}
