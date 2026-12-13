// r187 parity (s11): texture helpers of three's TextureUtils, ImageUtils and DataUtils, as members of `texture`.
// This module lives beside nodes/, not inside it: node builders may only type-import the renderer, and these helpers call it.

import {
  bytesPerPixel, compressedTextureByteLength, fromHalfFloat, isCompressedTextureFormat, linearToSrgbChannel, srgbToLinearChannel, toHalfFloat,
  type TextureFormat
} from "@aura3d/rendering";
import { AuraRuntimeError } from "../contracts/runtimeError.js";

/** The UV transform fields these helpers set, and the texel size they read. `TextureHandle` satisfies it. */
export interface AuraFittableTexture {
  repeat: readonly [number, number];
  offset: readonly [number, number];
  rotation: number;
  center: readonly [number, number];
  readonly texture: { readonly width: number; readonly height: number };
}

export interface AuraTextureFitOptions {
  readonly preserveRotationAndCenter?: boolean;
}

export interface AuraHalfFloatOptions {
  readonly overflow?: "infinity" | "saturate";
  readonly rejectNonFinite?: boolean;
}

function encodeHalfFloat(value: number): number;
function encodeHalfFloat(value: number, options: AuraHalfFloatOptions): number;
function encodeHalfFloat(value: number, options?: AuraHalfFloatOptions): number {
  if (options?.rejectNonFinite && !Number.isFinite(value)) {
    throw new AuraRuntimeError("unsupported-texture", "texture.toHalfFloat requires a finite HDR sample");
  }
  const bits = toHalfFloat(options?.overflow === "saturate" ? Math.max(-65504, Math.min(value, 65504)) : value);
  if (options?.rejectNonFinite && (bits & 0x7c00) === 0x7c00) {
    throw new AuraRuntimeError("unsupported-texture", "texture.toHalfFloat HDR sample exceeds the finite half-float range");
  }
  return bits;
}

function applyFit<T extends AuraFittableTexture>(
  handle: T, repeat: AuraFittableTexture["repeat"], offset: AuraFittableTexture["offset"], options?: AuraTextureFitOptions
): T {
  handle.repeat = repeat;
  handle.offset = offset;
  if (!options?.preserveRotationAndCenter) {
    handle.rotation = 0;
    handle.center = [0, 0];
  }
  return handle;
}

/** RGBA pixels with their size: an `ImageData`, or the same shape with any 8-bit or float array. */
export interface AuraPixelImage<T extends Uint8Array | Uint8ClampedArray | Float32Array = Uint8Array | Uint8ClampedArray | Float32Array> {
  readonly width: number;
  readonly height: number;
  readonly data: T;
}

function imageAspect(handle: AuraFittableTexture): number {
  const { width, height } = handle.texture;
  if (!(width > 0) || !(height > 0)) throw new AuraRuntimeError("unsupported-texture", "texture fit helpers need a texture with a positive size");
  return width / height;
}

function requireAspect(aspect: number): void {
  if (!Number.isFinite(aspect) || aspect <= 0) throw new AuraRuntimeError("unsupported-texture", `texture fit helpers need a positive surface aspect ratio (got ${aspect})`);
}

function scratchCanvas(width: number, height: number): HTMLCanvasElement {
  if (typeof document === "undefined") throw new AuraRuntimeError("unsupported-texture", "this texture helper needs a DOM to create a canvas");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function isPixelImage(source: unknown): source is AuraPixelImage {
  const candidate = source as Partial<AuraPixelImage> | null;
  return typeof candidate?.width === "number" && typeof candidate.height === "number" && ArrayBuffer.isView(candidate.data);
}

export const textureUtilBuilders = {
  /**
   * Fit the whole image inside a surface of the given aspect ratio (width /
   * height) without cropping, centred, like CSS `object-fit: contain` (three's
   * `TextureUtils.contain`). It sets `repeat` and `offset`, clears `rotation`
   * and `center` by default, and returns the handle. Pass
   * `{ preserveRotationAndCenter: true }` to retain the authored pivot.
   * The bars beside the image sample
   * outside 0..1: keep the default clamped wrap, or give the image a border.
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * const poster = texture.canvas({ canvas: document.querySelector("canvas")! });
   * texture.contain(poster, 16 / 9); // show all of it on a 16:9 screen quad
   * ```
   */
  contain<T extends AuraFittableTexture>(handle: T, aspect: number, options?: AuraTextureFitOptions): T {
    requireAspect(aspect);
    const ratio = imageAspect(handle) / aspect;
    // ratio > 1: the image is wider than the surface, so it spans the width and the surface's height covers `ratio` image heights.
    return applyFit(handle, ratio > 1 ? [1, ratio] : [1 / ratio, 1],
      ratio > 1 ? [0, (1 - ratio) / 2] : [(1 - 1 / ratio) / 2, 0], options);
  },

  /**
   * Fill a surface of the given aspect ratio with the image, cropping what
   * does not fit, centred, like CSS `object-fit: cover` (three's
   * `TextureUtils.cover`). Sets `repeat` and `offset`, clears `rotation` and
   * `center` by default, and returns the handle. Pass
   * `{ preserveRotationAndCenter: true }` to retain the authored pivot.
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * const photo = texture.canvas({ canvas: document.querySelector("canvas")! });
   * texture.cover(photo, 1); // crop to a square tile
   * ```
   */
  cover<T extends AuraFittableTexture>(handle: T, aspect: number, options?: AuraTextureFitOptions): T {
    requireAspect(aspect);
    const ratio = imageAspect(handle) / aspect;
    // ratio > 1: the image is wider than the surface, so only 1 / ratio of its width is shown.
    return applyFit(handle, ratio > 1 ? [1 / ratio, 1] : [1, ratio],
      ratio > 1 ? [(1 - 1 / ratio) / 2, 0] : [0, (1 - ratio) / 2], options);
  },

  /**
   * Stretch the image over the whole surface, ignoring its aspect ratio, like
   * CSS `object-fit: fill` (three's `TextureUtils.fill`): the identity UV
   * transform by default. Pass `{ preserveRotationAndCenter: true }` to
   * reset only repeat and offset. Returns the handle.
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * const photo = texture.canvas({ canvas: document.querySelector("canvas")! });
   * texture.fill(texture.cover(photo, 2)); // undo an earlier fit
   * ```
   */
  fill<T extends AuraFittableTexture>(handle: T, options?: AuraTextureFitOptions): T {
    return applyFit(handle, [1, 1], [0, 0], options);
  },

  /**
   * Bytes one mip level of a texture occupies (three's
   * `TextureUtils.getByteLength`): texels times bytes per texel for the
   * uncompressed formats, whole 4 x 4 blocks for the compressed ones.
   * `depthOrLayers` multiplies it for 3D and array textures.
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * texture.byteLength(256, 256, "rgba16f"); // 524288
   * texture.byteLength(255, 255, "bc7-rgba-unorm"); // 65536: 64 x 64 blocks of 16 bytes
   * texture.byteLength(64, 64, "r8", 32); // 131072 for a 32-slice volume
   * ```
   */
  byteLength(width: number, height: number, format: TextureFormat, depthOrLayers = 1): number {
    if (![width, height, depthOrLayers].every((value) => Number.isInteger(value) && value > 0)) {
      throw new AuraRuntimeError("unsupported-texture", "texture.byteLength needs positive integer dimensions");
    }
    if (isCompressedTextureFormat(format)) return compressedTextureByteLength(width, height, format) * depthOrLayers;
    const texel = bytesPerPixel(format);
    if (!(texel > 0)) throw new AuraRuntimeError("unsupported-texture", `texture.byteLength does not know the format "${String(format)}"`);
    return width * height * depthOrLayers * texel;
  },

  /**
   * Number to IEEE 754 half-float bits, for `rgba16f`, `rg16f` and `r16f` data
   * textures (three's `DataUtils.toHalfFloat`). Pass `{ overflow: "saturate" }`
   * for r187-style clamping to the finite range. `rejectNonFinite` rejects
   * inputs or encoded samples that would not be finite before upload.
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * const data = new Uint16Array([4.5, 0.25, 0, 1].map(texture.toHalfFloat));
   * const hdr = texture.data({ width: 1, height: 1, format: "rgba16f", data });
   * ```
   */
  toHalfFloat: encodeHalfFloat,

  /**
   * IEEE 754 half-float bits to a number (three's `DataUtils.fromHalfFloat`).
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * texture.fromHalfFloat(texture.toHalfFloat(4.5)); // 4.5
   * ```
   */
  fromHalfFloat: (bits: number): number => fromHalfFloat(bits),

  /**
   * A data URL of an image (three's `ImageUtils.getDataURL`). A canvas is
   * encoded directly; an `ImageData`-shaped object of 8-bit RGBA pixels, an
   * image element, a video frame or an `ImageBitmap` is drawn into a canvas
   * first. `type` is `"image/png"` by default; `quality` applies to lossy
   * types. Needs a DOM.
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * const pixels = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };
   * const url = texture.toDataURL(pixels); // "data:image/png;base64,..."
   * ```
   */
  toDataURL(source: AuraPixelImage<Uint8Array | Uint8ClampedArray> | CanvasImageSource, type = "image/png", quality?: number): string {
    const encodable = source as { toDataURL?: (type?: string, quality?: number) => string };
    if (typeof encodable.toDataURL === "function") return encodable.toDataURL(type, quality);
    if (isPixelImage(source)) {
      if (source.data instanceof Float32Array || source.data.length !== source.width * source.height * 4) {
        throw new AuraRuntimeError("unsupported-texture", "texture.toDataURL needs width * height 8-bit RGBA pixels");
      }
      const canvas = scratchCanvas(source.width, source.height);
      const context = canvas.getContext("2d");
      if (!context) throw new AuraRuntimeError("unsupported-texture", "texture.toDataURL could not get a 2D context");
      const image = context.createImageData(source.width, source.height);
      image.data.set(source.data);
      context.putImageData(image, 0, 0);
      return canvas.toDataURL(type, quality);
    }
    const { width, height } = imageSize(source, "texture.toDataURL");
    const canvas = scratchCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new AuraRuntimeError("unsupported-texture", "texture.toDataURL could not get a 2D context");
    context.drawImage(source as CanvasImageSource, 0, 0, width, height);
    return canvas.toDataURL(type, quality);
  },

  /**
   * Convert RGBA pixels from sRGB to linear (three's `ImageUtils.sRGBToLinear`).
   * Pixel data returns a new object of the same shape and array type; the
   * input is not changed and alpha is copied as is. 8-bit values are rounded
   * to the nearest step; float values are converted exactly. An image
   * element, canvas, video frame or `ImageBitmap` returns a new canvas that
   * holds the converted image (needs a DOM).
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * const srgb = { width: 1, height: 1, data: new Uint8Array([188, 128, 0, 255]) };
   * texture.srgbToLinear(srgb).data; // Uint8Array [128, 55, 0, 255]
   *
   * const linearCanvas = texture.srgbToLinear(document.querySelector("canvas")!); // a new HTMLCanvasElement
   * ```
   */
  srgbToLinear: ((image: AuraPixelImage | CanvasImageSource): AuraPixelImage | HTMLCanvasElement =>
    isPixelImage(image) ? convertPixels(image, srgbToLinearChannel, "texture.srgbToLinear") : convertImage(image, srgbToLinearChannel, "texture.srgbToLinear")
  ) as AuraPixelConversion,

  /**
   * Convert RGBA pixels from linear to sRGB, the inverse of `srgbToLinear`,
   * with the same two forms: pixel data in, pixel data out; an image or canvas
   * in, a new canvas out.
   *
   * @example
   * ```ts
   * import { texture } from "@aura3d/engine";
   *
   * const linear = { width: 1, height: 1, data: new Float32Array([0.5, 0.2, 0, 1]) };
   * texture.linearToSrgb(linear).data; // about [0.735, 0.485, 0, 1]
   * ```
   */
  linearToSrgb: ((image: AuraPixelImage | CanvasImageSource): AuraPixelImage | HTMLCanvasElement =>
    isPixelImage(image) ? convertPixels(image, linearToSrgbChannel, "texture.linearToSrgb") : convertImage(image, linearToSrgbChannel, "texture.linearToSrgb")
  ) as AuraPixelConversion
} as const;

/**
 * The two forms of `texture.srgbToLinear` and `texture.linearToSrgb`: pixel
 * data returns pixel data of the same array type, an image or canvas returns a
 * new canvas.
 *
 * @example
 * ```ts
 * import { texture } from "@aura3d/engine";
 *
 * const pixels = texture.srgbToLinear({ width: 1, height: 1, data: new Uint8Array([188, 128, 0, 255]) });
 * const canvas = texture.srgbToLinear(document.querySelector("canvas")!);
 * console.log(pixels.data[0], canvas.width);
 * ```
 */
export interface AuraPixelConversion {
  <T extends Uint8Array | Uint8ClampedArray | Float32Array>(image: AuraPixelImage<T>): AuraPixelImage<T>;
  (image: CanvasImageSource): HTMLCanvasElement;
}

/** Size of an image source in pixels, whichever properties its kind carries. */
function imageSize(source: unknown, label: string): { readonly width: number; readonly height: number } {
  const sized = source as { readonly videoWidth?: number; readonly videoHeight?: number; readonly naturalWidth?: number; readonly naturalHeight?: number; readonly displayWidth?: number; readonly displayHeight?: number; readonly width?: unknown; readonly height?: unknown };
  const width = sized.videoWidth || sized.naturalWidth || sized.displayWidth || (typeof sized.width === "number" ? sized.width : 0);
  const height = sized.videoHeight || sized.naturalHeight || sized.displayHeight || (typeof sized.height === "number" ? sized.height : 0);
  if (!(width > 0) || !(height > 0)) throw new AuraRuntimeError("unsupported-texture", `${label} needs an image with a positive size (is it loaded?)`);
  return { width, height };
}

/** Draw an image into a new canvas and convert its pixels there. */
function convertImage(source: CanvasImageSource, transfer: (value: number) => number, label: string): HTMLCanvasElement {
  const { width, height } = imageSize(source, label);
  const canvas = scratchCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new AuraRuntimeError("unsupported-texture", `${label} could not get a 2D context`);
  context.drawImage(source, 0, 0, width, height);
  const image = context.getImageData(0, 0, width, height);
  const data = image.data;
  for (let index = 0; index < data.length; index += 4) {
    for (let channel = 0; channel < 3; channel += 1) data[index + channel] = Math.round(transfer(data[index + channel]! / 255) * 255);
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

function convertPixels<T extends Uint8Array | Uint8ClampedArray | Float32Array>(image: AuraPixelImage<T>, transfer: (value: number) => number, label: string): AuraPixelImage<T> {
  if (!isPixelImage(image) || image.data.length !== image.width * image.height * 4) {
    throw new AuraRuntimeError("unsupported-texture", `${label} needs { width, height, data } with width * height RGBA values`);
  }
  const source = image.data;
  const out = source.slice() as T;
  const float = source instanceof Float32Array;
  for (let index = 0; index < source.length; index += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      const value = source[index + channel]!;
      out[index + channel] = float ? transfer(value) : Math.round(transfer(value / 255) * 255);
    }
  }
  return { width: image.width, height: image.height, data: out };
}
