/**
 * Uncompressed colour texture formats shared by both back ends.
 *
 * One table describes every format: its channel layout, the typed array that
 * carries its texels on the CPU, the WebGL2 and WebGPU storage it maps to and
 * what each back end needs before the format can be a colour attachment.
 * The devices allocate, clear, upload and read back from this table, so a
 * format behaves the same way on WebGL2 and WebGPU.
 *
 * This module has no imports so `Texture.ts` can depend on it.
 */

/**
 * Numeric interpretation of a colour format's channels.
 *
 * @example
 * ```ts
 * import { listColorTextureFormats } from "@aura3d/engine/renderer";
 * import type { TextureFormatKind } from "@aura3d/engine/renderer";
 *
 * const byKind = (kind: TextureFormatKind) => listColorTextureFormats().filter((entry) => entry.kind === kind).map((entry) => entry.format);
 * byKind("sint"); // ["r8i", "rg8i", "rgba8i", "r16i", ...]
 * ```
 */
export type TextureFormatKind = "unorm" | "snorm" | "srgb" | "float" | "uint" | "sint";

/** Typed array class that carries one format's texels on the CPU. */
export type TextureFormatArray = "uint8" | "int8" | "uint16" | "int16" | "uint32" | "int32" | "float32";

/** Formats that existed before the table; their behaviour is unchanged. */
export type LegacyColorTextureFormat = "rgba8" | "rgba16f" | "rgba32f" | "r32f";

/** Formats the table adds on top of {@link LegacyColorTextureFormat}. */
export type ExtendedColorTextureFormat =
  | "r8" | "rg8" | "rgba8-srgb"
  | "r8snorm" | "rg8snorm" | "rgba8snorm"
  | "r16unorm" | "rg16unorm" | "rgba16unorm"
  | "r16snorm" | "rg16snorm" | "rgba16snorm"
  | "rgb565"
  | "r16f" | "rg16f" | "rg32f"
  | "r11f_g11f_b10f" | "rgb9e5" | "rgb10a2" | "rgb10a2ui"
  | "r8ui" | "r8i" | "rg8ui" | "rg8i" | "rgba8ui" | "rgba8i"
  | "r16ui" | "r16i" | "rg16ui" | "rg16i" | "rgba16ui" | "rgba16i"
  | "r32ui" | "r32i" | "rg32ui" | "rg32i" | "rgba32ui" | "rgba32i";

/**
 * Every uncompressed colour format a data texture or a render target can name.
 *
 * @example
 * ```ts
 * import { texture } from "@aura3d/engine";
 * import type { ColorTextureFormat } from "@aura3d/engine/renderer";
 *
 * const format: ColorTextureFormat = "rg16f";
 * const flow = texture.data({ width: 64, height: 64, format, data: new Uint16Array(64 * 64 * 2) });
 * ```
 */
export type ColorTextureFormat = LegacyColorTextureFormat | ExtendedColorTextureFormat;

/** What a back end needs before a format can be rendered into: nothing, a named extension or feature, or `false` when it never can. */
export type TextureFormatRenderability = "core" | false | string;

/**
 * Typed arrays a readback returns: 8-bit normalized, float, unsigned integer or signed integer texels, always four channels.
 *
 * @example
 * ```ts
 * import type { RenderTargetPixels } from "@aura3d/engine/renderer";
 *
 * function describe(pixels: RenderTargetPixels): string {
 *   if (pixels instanceof Uint8Array) return "8-bit normalized";
 *   if (pixels instanceof Float32Array) return "float";
 *   return pixels instanceof Uint32Array ? "unsigned integer" : "signed integer";
 * }
 * ```
 */
export type RenderTargetPixels = Uint8Array | Float32Array | Uint32Array | Int32Array;

/**
 * One row of the format table.
 *
 * @example
 * ```ts
 * import { textureFormatInfo } from "@aura3d/engine/renderer";
 * import type { TextureFormatInfo } from "@aura3d/engine/renderer";
 *
 * const info: TextureFormatInfo | undefined = textureFormatInfo("r11f_g11f_b10f");
 * console.log(info?.packed, info?.bytesPerPixel, info?.renderable.webgpu); // true 4 "rg11b10ufloat-renderable"
 * ```
 */
export interface TextureFormatInfo {
  readonly format: ColorTextureFormat;
  /** Channels the format stores (1 to 4). */
  readonly channels: 1 | 2 | 3 | 4;
  readonly kind: TextureFormatKind;
  /** Bytes one texel occupies in CPU data and in GPU storage. */
  readonly bytesPerPixel: number;
  /** Typed array class required for texel data of this format. */
  readonly array: TextureFormatArray;
  /** Typed array elements per texel (1 for the packed 32-bit formats). */
  readonly elementsPerPixel: number;
  /** True when one 32-bit word packs every channel (`rgb10a2`, `rgb10a2ui`, `r11f_g11f_b10f`, `rgb9e5`). */
  readonly packed: boolean;
  /** WebGL2 sized internal format, pixel format and pixel type, as `WebGL2RenderingContext` constant names. */
  readonly gl: { readonly internalFormat: string; readonly format: string; readonly type: string };
  /** `GPUTextureFormat` name. */
  readonly webgpu: string;
  /** Linear filtering and mipmap generation are valid without an extension or feature. */
  readonly filterable: boolean;
  readonly renderable: { readonly webgl2: TextureFormatRenderability; readonly webgpu: TextureFormatRenderability };
  /** WebGPU render-target pixel byte cost and component alignment (colour attachment byte limit accounting). */
  readonly webgpuAttachment: { readonly bytes: number; readonly alignment: number };
}

const FLOAT_EXTENSION = "EXT_color_buffer_float";

function row(
  format: ColorTextureFormat, channels: 1 | 2 | 3 | 4, kind: TextureFormatKind, bytesPerPixel: number, array: TextureFormatArray,
  gl: readonly [string, string, string], webgpu: string, filterable: boolean,
  webgl2Renderable: TextureFormatRenderability, webgpuRenderable: TextureFormatRenderability, attachment: readonly [number, number], packed = false
): TextureFormatInfo {
  const elementBytes = array === "uint8" || array === "int8" ? 1 : array === "uint16" || array === "int16" ? 2 : 4;
  return Object.freeze({
    format, channels, kind, bytesPerPixel, array, elementsPerPixel: bytesPerPixel / elementBytes, packed,
    gl: Object.freeze({ internalFormat: gl[0], format: gl[1], type: gl[2] }),
    webgpu, filterable,
    renderable: Object.freeze({ webgl2: webgl2Renderable, webgpu: webgpuRenderable }),
    webgpuAttachment: Object.freeze({ bytes: attachment[0], alignment: attachment[1] })
  });
}

function integerRows(): TextureFormatInfo[] {
  const rows: TextureFormatInfo[] = [];
  const layouts = [["r", 1, "RED_INTEGER"], ["rg", 2, "RG_INTEGER"], ["rgba", 4, "RGBA_INTEGER"]] as const;
  const widths = [[8, 1, "uint8", "int8", "UNSIGNED_BYTE", "BYTE"], [16, 2, "uint16", "int16", "UNSIGNED_SHORT", "SHORT"], [32, 4, "uint32", "int32", "UNSIGNED_INT", "INT"]] as const;
  for (const [bits, bytes, unsignedArray, signedArray, unsignedType, signedType] of widths) {
    for (const [prefix, channels, glFormat] of layouts) {
      const texelBytes = bytes * channels;
      // WebGPU: an 8-bit four-channel integer attachment costs 4 bytes, every other integer format its texel size.
      const attachment = [texelBytes, bytes] as const;
      rows.push(row(`${prefix}${bits}ui` as ColorTextureFormat, channels, "uint", texelBytes, unsignedArray,
        [`${prefix.toUpperCase()}${bits}UI`, glFormat, unsignedType], `${prefix}${bits}uint`, false, "core", "core", attachment));
      rows.push(row(`${prefix}${bits}i` as ColorTextureFormat, channels, "sint", texelBytes, signedArray,
        [`${prefix.toUpperCase()}${bits}I`, glFormat, signedType], `${prefix}${bits}sint`, false, "core", "core", attachment));
    }
  }
  return rows;
}

const ROWS: readonly TextureFormatInfo[] = Object.freeze([
  row("r8", 1, "unorm", 1, "uint8", ["R8", "RED", "UNSIGNED_BYTE"], "r8unorm", true, "core", "core", [1, 1]),
  row("rg8", 2, "unorm", 2, "uint8", ["RG8", "RG", "UNSIGNED_BYTE"], "rg8unorm", true, "core", "core", [2, 1]),
  row("rgba8", 4, "unorm", 4, "uint8", ["RGBA8", "RGBA", "UNSIGNED_BYTE"], "rgba8unorm", true, "core", "core", [8, 1]),
  row("rgba8-srgb", 4, "srgb", 4, "uint8", ["SRGB8_ALPHA8", "RGBA", "UNSIGNED_BYTE"], "rgba8unorm-srgb", true, "core", "core", [8, 1]),
  row("r16f", 1, "float", 2, "uint16", ["R16F", "RED", "HALF_FLOAT"], "r16float", true, FLOAT_EXTENSION, "core", [2, 2]),
  row("rg16f", 2, "float", 4, "uint16", ["RG16F", "RG", "HALF_FLOAT"], "rg16float", true, FLOAT_EXTENSION, "core", [4, 2]),
  row("rgba16f", 4, "float", 8, "uint16", ["RGBA16F", "RGBA", "HALF_FLOAT"], "rgba16float", true, FLOAT_EXTENSION, "core", [8, 2]),
  row("r32f", 1, "float", 4, "float32", ["R32F", "RED", "FLOAT"], "r32float", false, FLOAT_EXTENSION, "core", [4, 4]),
  row("rg32f", 2, "float", 8, "float32", ["RG32F", "RG", "FLOAT"], "rg32float", false, FLOAT_EXTENSION, "core", [8, 4]),
  row("rgba32f", 4, "float", 16, "float32", ["RGBA32F", "RGBA", "FLOAT"], "rgba32float", false, FLOAT_EXTENSION, "core", [16, 4]),
  row("r11f_g11f_b10f", 3, "float", 4, "uint32", ["R11F_G11F_B10F", "RGB", "UNSIGNED_INT_10F_11F_11F_REV"], "rg11b10ufloat", true, FLOAT_EXTENSION, "rg11b10ufloat-renderable", [8, 4], true),
  row("rgb9e5", 3, "float", 4, "uint32", ["RGB9_E5", "RGB", "UNSIGNED_INT_5_9_9_9_REV"], "rgb9e5ufloat", true, false, false, [8, 4], true),
  row("rgb10a2", 4, "unorm", 4, "uint32", ["RGB10_A2", "RGBA", "UNSIGNED_INT_2_10_10_10_REV"], "rgb10a2unorm", true, "core", "core", [8, 4], true),
  row("rgb10a2ui", 4, "uint", 4, "uint32", ["RGB10_A2UI", "RGBA_INTEGER", "UNSIGNED_INT_2_10_10_10_REV"], "rgb10a2uint", false, "core", "core", [8, 4], true),
  ...integerRows()
]);

const NORM16_GL_EXTENSION = "EXT_texture_norm16";
const NORM16_WGPU_FEATURE = "texture-formats-tier1";

const EXTENDED_ROWS: readonly TextureFormatInfo[] = Object.freeze([
  row("r8snorm", 1, "snorm", 1, "int8", ["R8_SNORM", "RED", "BYTE"], "r8snorm", true, false, false, [1, 1]),
  row("rg8snorm", 2, "snorm", 2, "int8", ["RG8_SNORM", "RG", "BYTE"], "rg8snorm", true, false, false, [2, 1]),
  row("rgba8snorm", 4, "snorm", 4, "int8", ["RGBA8_SNORM", "RGBA", "BYTE"], "rgba8snorm", true, false, false, [4, 1]),
  row("r16unorm", 1, "unorm", 2, "uint16", ["R16_EXT", "RED", "UNSIGNED_SHORT"], "r16unorm", true, NORM16_GL_EXTENSION, NORM16_WGPU_FEATURE, [2, 2]),
  row("rg16unorm", 2, "unorm", 4, "uint16", ["RG16_EXT", "RG", "UNSIGNED_SHORT"], "rg16unorm", true, NORM16_GL_EXTENSION, NORM16_WGPU_FEATURE, [4, 2]),
  row("rgba16unorm", 4, "unorm", 8, "uint16", ["RGBA16_EXT", "RGBA", "UNSIGNED_SHORT"], "rgba16unorm", true, NORM16_GL_EXTENSION, NORM16_WGPU_FEATURE, [8, 2]),
  row("r16snorm", 1, "snorm", 2, "int16", ["R16_SNORM_EXT", "RED", "SHORT"], "r16snorm", true, false, false, [2, 2]),
  row("rg16snorm", 2, "snorm", 4, "int16", ["RG16_SNORM_EXT", "RG", "SHORT"], "rg16snorm", true, false, false, [4, 2]),
  row("rgba16snorm", 4, "snorm", 8, "int16", ["RGBA16_SNORM_EXT", "RGBA", "SHORT"], "rgba16snorm", true, false, false, [8, 2]),
  row("rgb565", 3, "unorm", 2, "uint16", ["RGB565", "RGB", "UNSIGNED_SHORT_5_6_5"], "rgb565unorm", true, "core", false, [4, 2], true)
]);

const ALL_ROWS: readonly TextureFormatInfo[] = Object.freeze([...ROWS, ...EXTENDED_ROWS]);

const TABLE: ReadonlyMap<string, TextureFormatInfo> = new Map(ALL_ROWS.map((entry) => [entry.format, entry]));

/**
 * Table row of an uncompressed colour format, or `undefined` for depth,
 * compressed and unknown formats.
 *
 * @example
 * ```ts
 * import { textureFormatInfo } from "@aura3d/engine/renderer";
 *
 * const info = textureFormatInfo("rg16f");
 * console.log(info?.channels, info?.bytesPerPixel, info?.webgpu); // 2 4 "rg16float"
 * ```
 */
export function textureFormatInfo(format: string): TextureFormatInfo | undefined {
  return TABLE.get(format);
}

/**
 * Every uncompressed colour format, in table order.
 *
 * @example
 * ```ts
 * import { listColorTextureFormats } from "@aura3d/engine/renderer";
 *
 * const integerFormats = listColorTextureFormats().filter((entry) => entry.kind === "uint" || entry.kind === "sint");
 * console.log(integerFormats.map((entry) => entry.format));
 * ```
 */
export function listColorTextureFormats(options?: { readonly includeExtended?: boolean }): readonly TextureFormatInfo[] {
  return options?.includeExtended ? ALL_ROWS : ROWS;
}

/** Every uncompressed colour format including extended snorm, 16-bit normalized, and packed rgb565 rows. */
export function listAllColorTextureFormats(): readonly TextureFormatInfo[] {
  return ALL_ROWS;
}

/**
 * True for a format name in the colour format table.
 *
 * @example
 * ```ts
 * import { isColorTextureFormat } from "@aura3d/engine/renderer";
 *
 * isColorTextureFormat("r8ui"); // true
 * isColorTextureFormat("depth24"); // false
 * ```
 */
export function isColorTextureFormat(format: string): format is ColorTextureFormat {
  return TABLE.has(format);
}

/**
 * True for the signed and unsigned integer formats. They are never filtered,
 * never blended, need an integer sampler and an integer fragment output.
 *
 * @example
 * ```ts
 * import { isIntegerTextureFormat } from "@aura3d/engine/renderer";
 *
 * isIntegerTextureFormat("rgba32ui"); // true
 * isIntegerTextureFormat("rgba32f"); // false
 * ```
 */
export function isIntegerTextureFormat(format: string): boolean {
  const kind = TABLE.get(format)?.kind;
  return kind === "uint" || kind === "sint";
}

/**
 * True when `data` is the typed array class the format requires
 * (`Uint8ClampedArray` is accepted for the 8-bit unsigned formats).
 *
 * @example
 * ```ts
 * import { isTextureFormatData } from "@aura3d/engine/renderer";
 *
 * isTextureFormatData("rg16f", new Uint16Array(8)); // true: half floats
 * isTextureFormatData("rg16f", new Float32Array(8)); // false
 * ```
 */
export function isTextureFormatData(format: string, data: ArrayBufferView): boolean {
  switch (TABLE.get(format)?.array) {
    case "uint8": return data instanceof Uint8Array || data instanceof Uint8ClampedArray;
    case "int8": return data instanceof Int8Array;
    case "uint16": return data instanceof Uint16Array;
    case "int16": return data instanceof Int16Array;
    case "uint32": return data instanceof Uint32Array;
    case "int32": return data instanceof Int32Array;
    case "float32": return data instanceof Float32Array;
    default: return false;
  }
}

/** Name of the typed array a format requires, for error messages. */
export function textureFormatArrayName(format: string): string {
  switch (TABLE.get(format)?.array) {
    case "uint8": return "Uint8Array or Uint8ClampedArray";
    case "int8": return "Int8Array";
    case "uint16": return TABLE.get(format)?.kind === "float" ? "Uint16Array half-float" : "Uint16Array";
    case "int16": return "Int16Array";
    case "uint32": return "Uint32Array";
    case "int32": return "Int32Array";
    case "float32": return "Float32Array";
    default: return "typed array";
  }
}

/**
 * What one device reports for one colour format.
 *
 * @example
 * ```ts
 * import { getRenderTargetFormatSupport } from "@aura3d/engine/renderer";
 * import type { RenderTargetFormatSupport, Renderer } from "@aura3d/engine/renderer";
 *
 * function canMultisample(renderer: Renderer, format: string): boolean {
 *   const support: RenderTargetFormatSupport = getRenderTargetFormatSupport(renderer, format);
 *   return support.renderable && support.maxSamples >= 4;
 * }
 * ```
 */
export interface RenderTargetFormatSupport {
  readonly format: string;
  /** The device can allocate a render target with this colour format. */
  readonly renderable: boolean;
  /** Extension or feature the device lacks; set only when `renderable` is false and one would enable it. */
  readonly requires?: string;
  /** Largest multisample count usable with this format (1 when it cannot be multisampled). */
  readonly maxSamples: number;
  /** Linear filtering and mipmap generation are valid on this device. */
  readonly filterable: boolean;
  /** Blending is valid on this device (never for integer formats). */
  readonly blendable: boolean;
}

// ---------------------------------------------------------------------------
// Half-float and packed-word conversion (CPU side of data textures and readback).
// ---------------------------------------------------------------------------

const floatView = new Float32Array(1);
const wordView = new Uint32Array(floatView.buffer);

/**
 * Convert a number to the bits of an IEEE 754 half float, rounding to nearest
 * even. Values beyond the half range become infinity; NaN stays NaN.
 * (three's `DataUtils.toHalfFloat`.)
 *
 * @example
 * ```ts
 * import { toHalfFloat } from "@aura3d/engine/renderer";
 *
 * const texel = new Uint16Array([toHalfFloat(4.5), toHalfFloat(0.25), toHalfFloat(0), toHalfFloat(1)]);
 * ```
 */
export function toHalfFloat(value: number): number {
  floatView[0] = value;
  const bits = wordView[0]!;
  const sign = (bits >>> 16) & 0x8000;
  const exponent = (bits >>> 23) & 0xff;
  let mantissa = bits & 0x7fffff;
  if (exponent === 0xff) return sign | 0x7c00 | (mantissa !== 0 ? 0x200 : 0);
  const halfExponent = exponent - 127 + 15;
  if (halfExponent >= 0x1f) return sign | 0x7c00;
  if (halfExponent <= 0) {
    if (halfExponent < -10) return sign;
    mantissa |= 0x800000;
    const shift = 14 - halfExponent;
    const rounded = mantissa >>> shift;
    const remainder = mantissa & ((1 << shift) - 1);
    const half = 1 << (shift - 1);
    return sign | (rounded + (remainder > half || (remainder === half && (rounded & 1) === 1) ? 1 : 0));
  }
  const rounded = mantissa >>> 13;
  const remainder = mantissa & 0x1fff;
  // A carry out of the mantissa increments the exponent, which is the correct rounding (and reaches infinity at the top).
  return sign | (((halfExponent << 10) | rounded) + (remainder > 0x1000 || (remainder === 0x1000 && (rounded & 1) === 1) ? 1 : 0));
}

/**
 * Convert the bits of an IEEE 754 half float to a number.
 * (three's `DataUtils.fromHalfFloat`.)
 *
 * @example
 * ```ts
 * import { fromHalfFloat, toHalfFloat } from "@aura3d/engine/renderer";
 *
 * fromHalfFloat(toHalfFloat(4.5)); // 4.5
 * ```
 */
export function fromHalfFloat(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exponent = (bits >>> 10) & 0x1f;
  const mantissa = bits & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (mantissa / 1024);
  if (exponent === 0x1f) return mantissa !== 0 ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  return sign * 2 ** (exponent - 15) * (1 + mantissa / 1024);
}

/** Encode a non-negative number as an unsigned small float with `mantissaBits` mantissa bits and a 5-bit exponent. */
function toUnsignedSmallFloat(value: number, mantissaBits: number): number {
  const mantissaMax = (1 << mantissaBits) - 1;
  if (Number.isNaN(value)) return (0x1f << mantissaBits) | 1;
  if (value <= 0) return 0;
  if (value === Number.POSITIVE_INFINITY) return 0x1f << mantissaBits;
  let exponent = Math.floor(Math.log2(value));
  if (exponent < -14) {
    // Denormal: value = mantissa / 2^mantissaBits * 2^-14.
    return Math.min(mantissaMax, Math.round(value / 2 ** -14 * (1 << mantissaBits)));
  }
  let mantissa = Math.round((value / 2 ** exponent - 1) * (1 << mantissaBits));
  if (mantissa > mantissaMax) { mantissa = 0; exponent += 1; }
  // The largest finite value; these formats clamp instead of producing infinity from finite input.
  if (exponent > 15) return (30 << mantissaBits) | mantissaMax;
  return ((exponent + 15) << mantissaBits) | mantissa;
}

function fromUnsignedSmallFloat(bits: number, mantissaBits: number): number {
  const exponent = bits >>> mantissaBits;
  const mantissa = bits & ((1 << mantissaBits) - 1);
  const scale = 1 << mantissaBits;
  if (exponent === 0) return 2 ** -14 * (mantissa / scale);
  if (exponent === 0x1f) return mantissa !== 0 ? Number.NaN : Number.POSITIVE_INFINITY;
  return 2 ** (exponent - 15) * (1 + mantissa / scale);
}

/**
 * Pack three non-negative floats into one `r11f_g11f_b10f` word
 * (red in the low 11 bits, green in the next 11, blue in the top 10).
 * Negative input clamps to zero: the format has no sign bit.
 *
 * @example
 * ```ts
 * import { packR11G11B10F, unpackR11G11B10F } from "@aura3d/engine/renderer";
 *
 * const word = packR11G11B10F(1.5, 0.25, 8);
 * unpackR11G11B10F(word); // [1.5, 0.25, 8]
 * ```
 */
export function packR11G11B10F(r: number, g: number, b: number): number {
  return (toUnsignedSmallFloat(r, 6) | (toUnsignedSmallFloat(g, 6) << 11) | (toUnsignedSmallFloat(b, 5) << 22)) >>> 0;
}

/**
 * Unpack one `r11f_g11f_b10f` word into red, green and blue.
 *
 * @example
 * ```ts
 * import { unpackR11G11B10F } from "@aura3d/engine/renderer";
 *
 * const [r, g, b] = unpackR11G11B10F(0x7c0003c0);
 * ```
 */
export function unpackR11G11B10F(word: number): [number, number, number] {
  return [fromUnsignedSmallFloat(word & 0x7ff, 6), fromUnsignedSmallFloat((word >>> 11) & 0x7ff, 6), fromUnsignedSmallFloat((word >>> 22) & 0x3ff, 5)];
}

const RGB9E5_MAX = (511 / 512) * 2 ** 16;

/**
 * Pack three non-negative floats into one shared-exponent `rgb9e5` word
 * (9-bit mantissas for red, green and blue, 5-bit shared exponent on top),
 * following the OpenGL ES 3.0 shared-exponent encoding.
 *
 * @example
 * ```ts
 * import { packRGB9E5, unpackRGB9E5 } from "@aura3d/engine/renderer";
 *
 * const word = packRGB9E5(2, 0.5, 0.125);
 * unpackRGB9E5(word); // [2, 0.5, 0.125]
 * ```
 */
export function packRGB9E5(r: number, g: number, b: number): number {
  const clamp = (value: number): number => Number.isNaN(value) || value <= 0 ? 0 : Math.min(value, RGB9E5_MAX);
  const red = clamp(r), green = clamp(g), blue = clamp(b);
  const largest = Math.max(red, green, blue);
  let exponent = Math.max(-16, Math.floor(Math.log2(largest === 0 ? 2 ** -16 : largest))) + 1 + 15;
  let scale = 2 ** (exponent - 15 - 9);
  if (Math.round(largest / scale) === 512) { exponent += 1; scale *= 2; }
  return (Math.round(red / scale) | (Math.round(green / scale) << 9) | (Math.round(blue / scale) << 18) | (exponent << 27)) >>> 0;
}

/**
 * Unpack one `rgb9e5` word into red, green and blue.
 *
 * @example
 * ```ts
 * import { unpackRGB9E5 } from "@aura3d/engine/renderer";
 *
 * const [r, g, b] = unpackRGB9E5(0x8c020100);
 * ```
 */
export function unpackRGB9E5(word: number): [number, number, number] {
  const scale = 2 ** ((word >>> 27) - 15 - 9);
  return [(word & 0x1ff) * scale, ((word >>> 9) & 0x1ff) * scale, ((word >>> 18) & 0x1ff) * scale];
}

/**
 * Pack four channels into one `rgb10a2` word (red in the low 10 bits, then
 * green, blue, and 2 bits of alpha). Input is normalized 0..1 and is rounded
 * to the nearest step; pass `normalized: false` to pack raw integers for
 * `rgb10a2ui`.
 *
 * @example
 * ```ts
 * import { packRGB10A2 } from "@aura3d/engine/renderer";
 *
 * const pixels = new Uint32Array([packRGB10A2(1, 0.5, 0, 1)]);
 * const ids = new Uint32Array([packRGB10A2(1023, 512, 7, 3, false)]);
 * ```
 */
export function packRGB10A2(r: number, g: number, b: number, a: number, normalized = true): number {
  const channel = (value: number, max: number): number => {
    const scaled = normalized ? Math.round(Math.min(1, Math.max(0, value)) * max) : Math.round(value);
    return Math.min(max, Math.max(0, scaled));
  };
  return (channel(r, 1023) | (channel(g, 1023) << 10) | (channel(b, 1023) << 20) | (channel(a, 3) << 30)) >>> 0;
}

/**
 * Unpack one `rgb10a2` word. Returns normalized 0..1 channels, or the raw
 * integers with `normalized: false` (`rgb10a2ui`).
 *
 * @example
 * ```ts
 * import { packRGB10A2, unpackRGB10A2 } from "@aura3d/engine/renderer";
 *
 * unpackRGB10A2(packRGB10A2(1, 0, 0, 1)); // [1, 0, 0, 1]
 * ```
 */
export function unpackRGB10A2(word: number, normalized = true): [number, number, number, number] {
  const r = word & 0x3ff, g = (word >>> 10) & 0x3ff, b = (word >>> 20) & 0x3ff, a = word >>> 30;
  return normalized ? [r / 1023, g / 1023, b / 1023, a / 3] : [r, g, b, a];
}

/**
 * Typed array a readback of `format` returns, sized for `pixels` four-channel
 * texels: `Uint8Array` for the 8-bit normalized formats, `Float32Array` for
 * float formats and `rgb10a2`, `Uint32Array` / `Int32Array` for integer formats.
 */
export function createReadbackArray(info: TextureFormatInfo, pixels: number): RenderTargetPixels {
  if (info.kind === "uint") return new Uint32Array(pixels * 4);
  if (info.kind === "sint") return new Int32Array(pixels * 4);
  if (info.kind === "float" || info.kind === "snorm" || info.packed || (info.kind === "unorm" && info.array === "uint16")) {
    return new Float32Array(pixels * 4);
  }
  return new Uint8Array(pixels * 4);
}

/**
 * Decode tightly packed or row-padded GPU storage of `info.format` into the
 * four-channel readback layout. Missing channels read as green 0, blue 0 and
 * alpha 1, which is what a WebGL2 `readPixels` of the same attachment returns.
 * `flipRows` reverses the row order (WebGPU copies are top-to-bottom; readbacks
 * are bottom-to-top).
 */
export function decodeTextureStorage(
  info: TextureFormatInfo, bytes: Uint8Array, width: number, height: number, bytesPerRow: number, flipRows: boolean
): RenderTargetPixels {
  const output = createReadbackArray(info, width * height);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const one = 1;
  for (let row = 0; row < height; row += 1) {
    const destinationRow = flipRows ? height - 1 - row : row;
    for (let column = 0; column < width; column += 1) {
      const source = row * bytesPerRow + column * info.bytesPerPixel;
      const destination = (destinationRow * width + column) * 4;
      if (info.packed) {
        if (info.format === "rgb565") {
          const rgb = unpackRGB565(view.getUint16(source, true));
          output[destination] = rgb[0]; output[destination + 1] = rgb[1]; output[destination + 2] = rgb[2]; output[destination + 3] = one;
          continue;
        }
        const word = view.getUint32(source, true);
        if (info.format === "r11f_g11f_b10f" || info.format === "rgb9e5") {
          const rgb = info.format === "rgb9e5" ? unpackRGB9E5(word) : unpackR11G11B10F(word);
          output[destination] = rgb[0]; output[destination + 1] = rgb[1]; output[destination + 2] = rgb[2]; output[destination + 3] = one;
        } else {
          const rgba = unpackRGB10A2(word, info.kind !== "uint");
          output[destination] = rgba[0]; output[destination + 1] = rgba[1]; output[destination + 2] = rgba[2]; output[destination + 3] = rgba[3];
        }
        continue;
      }
      const elementBytes = info.bytesPerPixel / info.channels;
      for (let channel = 0; channel < 4; channel += 1) {
        if (channel >= info.channels) {
          output[destination + channel] = channel === 3 ? (output instanceof Uint8Array ? 255 : one) : 0;
          continue;
        }
        const offset = source + channel * elementBytes;
        output[destination + channel] = info.kind === "float"
          ? (elementBytes === 2 ? fromHalfFloat(view.getUint16(offset, true)) : view.getFloat32(offset, true))
          : info.kind === "snorm"
          ? (elementBytes === 1 ? Math.max(-1, view.getInt8(offset) / 127) : Math.max(-1, view.getInt16(offset, true) / 32767))
          : info.kind === "unorm" && info.array === "uint16"
          ? view.getUint16(offset, true) / 65535
          : info.array === "uint8" ? view.getUint8(offset)
          : info.array === "int8" ? view.getInt8(offset)
          : info.array === "uint16" ? view.getUint16(offset, true)
          : info.array === "int16" ? view.getInt16(offset, true)
          : info.array === "uint32" ? view.getUint32(offset, true)
          : view.getInt32(offset, true);
      }
    }
  }
  return output;
}

function quantizeChannel(value: number, max: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * max);
}

/** Normalized RGB to UNSIGNED_SHORT_5_6_5, red in bits 15..11, green 10..5, blue 4..0. */
export function packRGB565(r: number, g: number, b: number): number {
  return (quantizeChannel(r, 31) << 11) | (quantizeChannel(g, 63) << 5) | quantizeChannel(b, 31);
}

/** Unpack one UNSIGNED_SHORT_5_6_5 word into normalized `[r, g, b]` in 0..1. */
export function unpackRGB565(word: number): [number, number, number] {
  return [((word >>> 11) & 31) / 31, ((word >>> 5) & 63) / 63, (word & 31) / 31];
}

/** Normalized RGBA to UNSIGNED_SHORT_4_4_4_4, red in the high nibble. */
export function packRGBA4444(r: number, g: number, b: number, a: number): number {
  return (quantizeChannel(r, 15) << 12) | (quantizeChannel(g, 15) << 8) | (quantizeChannel(b, 15) << 4) | quantizeChannel(a, 15);
}

/** Normalized RGBA to UNSIGNED_SHORT_5_5_5_1, alpha in bit zero. */
export function packRGBA5551(r: number, g: number, b: number, a: number): number {
  return (quantizeChannel(r, 31) << 11) | (quantizeChannel(g, 31) << 6) | (quantizeChannel(b, 31) << 1) | quantizeChannel(a, 1);
}

export function unpackRGBA4444(word: number): [number, number, number, number] {
  return [((word >>> 12) & 15) / 15, ((word >>> 8) & 15) / 15, ((word >>> 4) & 15) / 15, (word & 15) / 15];
}

export function unpackRGBA5551(word: number): [number, number, number, number] {
  return [((word >>> 11) & 31) / 31, ((word >>> 6) & 31) / 31, ((word >>> 1) & 31) / 31, word & 1];
}

/** Expand packed 16-bit words (`rgba4444`, `rgba5551`, `rgb565`) into portable rgba8 upload bytes, with optional channel routing. */
export function expandPackedRGBA(
  words: Uint16Array, format: "rgba4444" | "rgba5551" | "rgb565",
  swizzle: readonly [number, number, number, number] = [0, 1, 2, 3]
): Uint8Array {
  if (!(words instanceof Uint16Array) || (format !== "rgba4444" && format !== "rgba5551" && format !== "rgb565")) {
    throw new TypeError("Expected packed 4444, 5551 or 565 words");
  }
  if (swizzle.length !== 4 || !swizzle.every(index => Number.isInteger(index) && index >= 0 && index <= 3)) throw new RangeError("Invalid RGBA channel swizzle");
  const bytes = new Uint8Array(words.length * 4);
  for (let i = 0; i < words.length; ++i) {
    const word = words[i]!;
    const rgba: readonly [number, number, number, number] = format === "rgba4444"
      ? unpackRGBA4444(word)
      : format === "rgba5551"
      ? unpackRGBA5551(word)
      : [...unpackRGB565(word), 1];
    for (let c = 0; c < 4; ++c) bytes[i * 4 + c] = Math.round(255 * rgba[swizzle[c]!]!);
  }
  return bytes;
}

/** Expand 3-channel RGB u8 texels into portable RGBA8 upload bytes with opaque alpha. */
export function expandRGBToRGBA(rgb: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const pixels = width * height;
  if (rgb.length < pixels * 3) throw new RangeError("RGB source buffer is shorter than width * height * 3");
  const out = new Uint8Array(pixels * 4);
  for (let i = 0; i < pixels; i += 1) {
    const src = i * 3;
    const dst = i * 4;
    out[dst] = rgb[src]!;
    out[dst + 1] = rgb[src + 1]!;
    out[dst + 2] = rgb[src + 2]!;
    out[dst + 3] = 255;
  }
  return out;
}

/** Expand legacy Luminance, LuminanceAlpha, or Alpha u8 texels into portable RGBA8 upload bytes. */
export function expandLuminanceAlphaToRGBA(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  mode: "luminance" | "luminance-alpha" | "alpha" = "luminance-alpha"
): Uint8Array {
  const pixels = width * height;
  const stride = mode === "luminance-alpha" ? 2 : 1;
  if (data.length < pixels * stride) throw new RangeError(`Source buffer is shorter than width * height * ${stride}`);
  const out = new Uint8Array(pixels * 4);
  for (let i = 0; i < pixels; i += 1) {
    const dst = i * 4;
    if (mode === "luminance") {
      const l = data[i]!;
      out[dst] = l; out[dst + 1] = l; out[dst + 2] = l; out[dst + 3] = 255;
    } else if (mode === "alpha") {
      out[dst] = 0; out[dst + 1] = 0; out[dst + 2] = 0; out[dst + 3] = data[i]!;
    } else {
      const l = data[i * 2]!;
      const a = data[i * 2 + 1]!;
      out[dst] = l; out[dst + 1] = l; out[dst + 2] = l; out[dst + 3] = a;
    }
  }
  return out;
}
