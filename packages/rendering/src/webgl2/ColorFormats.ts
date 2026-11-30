// WebGL2 side of the shared colour format table: storage triples, the
// renderability query, integer clears and typed readback.

import { RenderDeviceError } from "../RenderDevice";
import { RenderTargetFormatError } from "../textures/RenderTargetFormatError";
import {
  createReadbackArray, textureFormatInfo, unpackRGB10A2,
  type RenderTargetFormatSupport, type RenderTargetPixels, type TextureFormatInfo
} from "../textures/TextureFormatInfo";

type GL = WebGL2RenderingContext;

export interface WebGL2ColorStorage {
  /** Sized internal format. */
  readonly internalFormat: GLenum;
  /** Pixel format for `texImage*` / `texSubImage*`. */
  readonly format: GLenum;
  /** Pixel type for `texImage*` / `texSubImage*`. */
  readonly type: GLenum;
}

function constant(gl: GL, name: string): GLenum {
  const value = (gl as unknown as Record<string, unknown>)[name];
  if (typeof value !== "number") throw new RenderDeviceError(`WebGL2 context does not define ${name}`, "UNSUPPORTED_TEXTURE_FORMAT", { constant: name });
  return value;
}

/** Storage triple of a table format on this context. */
export function webgl2ColorStorage(gl: GL, info: TextureFormatInfo): WebGL2ColorStorage {
  return { internalFormat: constant(gl, info.gl.internalFormat), format: constant(gl, info.gl.format), type: constant(gl, info.gl.type) };
}

/** Extension a format still needs before this context can render into it; `null` when renderable, `false` when it never is. */
function missingRenderRequirement(gl: GL, info: TextureFormatInfo): string | null | false {
  const requirement = info.renderable.webgl2;
  if (requirement === false) return false;
  if (requirement === "core") return null;
  return gl.getExtension(requirement) ? null : requirement;
}

/**
 * Throw `RenderTargetFormatError` unless this context can render into `format`.
 * `rgba16f` and `rgba32f` keep the error code they always had.
 */
export function assertWebGL2Renderable(gl: GL, format: string): TextureFormatInfo {
  const info = textureFormatInfo(format);
  if (!info) throw new RenderDeviceError("Unsupported render target color format", "INVALID_RENDER_TARGET_FORMAT", { format });
  const missing = missingRenderRequirement(gl, info);
  if (missing === null) return info;
  if (format === "rgba16f" || format === "rgba32f") {
    throw new RenderTargetFormatError(format, "webgl2", "EXT_color_buffer_float",
      "Floating-point color render targets require EXT_color_buffer_float", "HDR_RENDER_TARGET_UNSUPPORTED");
  }
  throw new RenderTargetFormatError(format, "webgl2", missing === false ? undefined : missing);
}

/** Largest multisample count the context reports for a renderbuffer of this internal format (1 when it has none). */
export function webgl2FormatMaxSamples(gl: GL, internalFormat: GLenum): number {
  if (typeof gl.getInternalformatParameter !== "function") return Number(gl.getParameter(gl.MAX_SAMPLES) ?? 1) || 1;
  const counts = gl.getInternalformatParameter(gl.RENDERBUFFER, internalFormat, gl.SAMPLES) as Int32Array | readonly number[] | null;
  let max = 1;
  for (const count of counts ?? []) if (count > max) max = count;
  return max;
}

/** What this context can do with one colour format as a render-target attachment. */
export function webgl2RenderTargetFormatSupport(gl: GL, format: string): RenderTargetFormatSupport {
  const info = textureFormatInfo(format);
  if (!info) return { format, renderable: false, maxSamples: 1, filterable: false, blendable: false };
  const missing = missingRenderRequirement(gl, info);
  const renderable = missing === null;
  const integer = info.kind === "uint" || info.kind === "sint";
  const float32 = info.kind === "float" && info.array === "float32";
  return {
    format,
    renderable,
    ...(typeof missing === "string" ? { requires: missing } : {}),
    maxSamples: renderable ? webgl2FormatMaxSamples(gl, constant(gl, info.gl.internalFormat)) : 1,
    filterable: info.filterable || (float32 && Boolean(gl.getExtension("OES_texture_float_linear"))),
    blendable: renderable && !integer && (!float32 || Boolean(gl.getExtension("EXT_float_blend")))
  };
}

interface ClearableTarget {
  readonly depthOnly?: boolean;
  readonly colorTexture: { readonly format: string };
  readonly colorTextures?: readonly { readonly format: string }[];
}

function clearOne(gl: GL, drawBuffer: number, format: string, color: readonly [number, number, number, number]): void {
  const kind = textureFormatInfo(format)?.kind;
  if (kind === "uint") gl.clearBufferuiv(gl.COLOR, drawBuffer, new Uint32Array(color.map((value) => Math.max(0, Math.round(value)))));
  else if (kind === "sint") gl.clearBufferiv(gl.COLOR, drawBuffer, new Int32Array(color.map((value) => Math.round(value))));
  else gl.clearBufferfv(gl.COLOR, drawBuffer, new Float32Array(color));
}

/**
 * `gl.clear(COLOR_BUFFER_BIT)` is an error on an integer colour buffer. When
 * the target has one, clear every colour attachment through the typed
 * `clearBuffer*` call (integer attachments take the rounded colour values) and
 * return true, so the caller drops the colour bit from its `gl.clear`.
 */
export function clearIntegerColorAttachments(gl: GL, target: ClearableTarget | null | undefined, color: readonly [number, number, number, number]): boolean {
  if (!target || target.depthOnly) return false;
  const formats = (target.colorTextures ?? [target.colorTexture]).map((texture) => texture.format);
  if (!formats.some((format) => { const kind = textureFormatInfo(format)?.kind; return kind === "uint" || kind === "sint"; })) return false;
  formats.forEach((format, drawBuffer) => clearOne(gl, drawBuffer, format, color));
  return true;
}

/** Clear one colour attachment with the `clearBuffer*` call that matches its format. */
export function clearColorAttachment(gl: GL, target: ClearableTarget | null | undefined, attachment: number, color: readonly [number, number, number, number]): void {
  const format = target ? (target.colorTextures ?? [target.colorTexture])[attachment]?.format : undefined;
  clearOne(gl, attachment, format ?? "rgba8", color);
}

interface ReadLayout {
  readonly format: GLenum;
  readonly type: GLenum;
  /** Array `readPixels` writes into. */
  create(pixels: number): Uint8Array | Float32Array | Uint32Array | Int32Array;
  /** Convert what `readPixels` wrote into the four-channel readback layout. */
  finish(raw: Uint8Array | Float32Array | Uint32Array | Int32Array, pixels: number): RenderTargetPixels;
}

function readLayout(gl: GL, info: TextureFormatInfo): ReadLayout {
  const same = (raw: Uint8Array | Float32Array | Uint32Array | Int32Array): RenderTargetPixels => raw;
  if (info.kind === "uint") return { format: gl.RGBA_INTEGER, type: gl.UNSIGNED_INT, create: (pixels) => new Uint32Array(pixels * 4), finish: same };
  if (info.kind === "sint") return { format: gl.RGBA_INTEGER, type: gl.INT, create: (pixels) => new Int32Array(pixels * 4), finish: same };
  if (info.kind === "float") return { format: gl.RGBA, type: gl.FLOAT, create: (pixels) => new Float32Array(pixels * 4), finish: same };
  if (info.packed) {
    // rgb10a2: one packed word per pixel keeps all ten bits of each channel.
    return {
      format: gl.RGBA, type: gl.UNSIGNED_INT_2_10_10_10_REV, create: (pixels) => new Uint32Array(pixels),
      finish: (raw, pixels) => {
        const output = createReadbackArray(info, pixels);
        for (let index = 0; index < pixels; index += 1) output.set(unpackRGB10A2(raw[index]!), index * 4);
        return output;
      }
    };
  }
  return { format: gl.RGBA, type: gl.UNSIGNED_BYTE, create: (pixels) => new Uint8Array(pixels * 4), finish: same };
}

export interface WebGL2TargetRead {
  readonly framebuffer: WebGLFramebuffer;
  readonly attachment: number;
  readonly format: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function withReadState<T>(gl: GL, read: WebGL2TargetRead, packBuffer: WebGLBuffer | null, run: () => T): T {
  const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
  const saved = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_ROWS, gl.PACK_SKIP_PIXELS].map((name) => [name, gl.getParameter(name) as number] as const);
  let previousReadBuffer: GLenum | undefined;
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read.framebuffer);
    previousReadBuffer = gl.getParameter(gl.READ_BUFFER) as GLenum;
    gl.readBuffer(gl.COLOR_ATTACHMENT0 + read.attachment);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packBuffer);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
    gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
    return run();
  } finally {
    for (const [name, value] of saved) gl.pixelStorei(name, value);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPack);
    if (previousReadBuffer !== undefined) gl.readBuffer(previousReadBuffer);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
  }
}

function requireInfo(format: string): TextureFormatInfo {
  const info = textureFormatInfo(format);
  if (!info) throw new RenderDeviceError("Readback requires a color attachment", "INVALID_RESOURCE_READBACK", { format });
  return info;
}

/** Blocking readback of one attachment in its own number type; GL bindings and pack state are restored. */
export function readWebGL2TargetPixels(gl: GL, read: WebGL2TargetRead): RenderTargetPixels {
  const info = requireInfo(read.format);
  const layout = readLayout(gl, info);
  const pixels = read.width * read.height;
  return withReadState(gl, read, null, () => {
    const raw = layout.create(pixels);
    gl.readPixels(read.x, read.y, read.width, read.height, layout.format, layout.type, raw);
    return layout.finish(raw, pixels);
  });
}

/**
 * Non-blocking readback: `readPixels` into a pixel-pack buffer now, copy the
 * buffer out in `finish()` once the caller has waited for the GPU. `cancel()`
 * releases the buffer without reading.
 */
export function beginWebGL2TargetPixelRead(gl: GL, read: WebGL2TargetRead): { finish(): RenderTargetPixels; cancel(): void } {
  const info = requireInfo(read.format);
  const layout = readLayout(gl, info);
  const pixels = read.width * read.height;
  const staging = layout.create(pixels);
  const buffer = gl.createBuffer();
  if (!buffer) throw new RenderDeviceError("Failed to allocate a WebGL2 readback buffer", "WEBGL_ALLOCATION_FAILED");
  try {
    withReadState(gl, read, buffer, () => {
      gl.bufferData(gl.PIXEL_PACK_BUFFER, staging.byteLength, gl.STREAM_READ);
      gl.readPixels(read.x, read.y, read.width, read.height, layout.format, layout.type, 0);
    });
  } catch (error) {
    gl.deleteBuffer(buffer);
    throw error;
  }
  let released = false;
  const release = (): void => { if (!released) { released = true; gl.deleteBuffer(buffer); } };
  return {
    cancel: release,
    finish(): RenderTargetPixels {
      if (released) throw new RenderDeviceError("Readback was already finished", "INVALID_RESOURCE_READBACK");
      const previousPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, staging);
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPack);
        release();
      }
      return layout.finish(staging, pixels);
    }
  };
}

/** Depth and depth-stencil storage a render target can name. */
export function webgl2NamedDepthStorage(gl: GL, depthFormat: string): {
  readonly internalFormat: GLenum; readonly format: GLenum; readonly type: GLenum; readonly attachment: GLenum; readonly stencil: boolean; readonly float: boolean;
} {
  switch (depthFormat) {
    case "depth16": return { internalFormat: gl.DEPTH_COMPONENT16, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_SHORT, attachment: gl.DEPTH_ATTACHMENT, stencil: false, float: false };
    case "depth24": return { internalFormat: gl.DEPTH_COMPONENT24, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT, attachment: gl.DEPTH_ATTACHMENT, stencil: false, float: false };
    case "depth32f": return { internalFormat: gl.DEPTH_COMPONENT32F, format: gl.DEPTH_COMPONENT, type: gl.FLOAT, attachment: gl.DEPTH_ATTACHMENT, stencil: false, float: true };
    case "depth24-stencil8": return { internalFormat: gl.DEPTH24_STENCIL8, format: gl.DEPTH_STENCIL, type: gl.UNSIGNED_INT_24_8, attachment: gl.DEPTH_STENCIL_ATTACHMENT, stencil: true, float: false };
    case "depth32f-stencil8": return { internalFormat: gl.DEPTH32F_STENCIL8, format: gl.DEPTH_STENCIL, type: gl.FLOAT_32_UNSIGNED_INT_24_8_REV, attachment: gl.DEPTH_STENCIL_ATTACHMENT, stencil: true, float: true };
    default: throw new RenderDeviceError("Unsupported render target depth format", "INVALID_RENDER_TARGET_FORMAT", { depthFormat });
  }
}
