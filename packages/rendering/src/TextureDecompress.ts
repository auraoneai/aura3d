import { DEFAULT_RENDER_STATE } from "./Material";
import {
  RenderDeviceError,
  type RenderDevice,
  type RenderShaderProgram,
  type RenderTarget,
  type UniformValue
} from "./RenderDevice";
import { Sampler } from "./Sampler";
import {
  isFloatColorTextureFormat,
  Texture,
  type TextureColorSpace,
  type TextureFormat
} from "./Texture";
import { TextureBinding } from "./TextureBinding";
import { isCompressedTextureFormat } from "./textures/CompressedBlocks";
import { isIntegerTextureFormat, toHalfFloat, type RenderTargetPixels } from "./textures/TextureFormatInfo";
import { VertexBuffer } from "./VertexBuffer";
import { VertexFormat } from "./VertexFormat";

export type DecompressTextureHost = RenderDevice | { readonly device: RenderDevice };

export interface DecompressTextureOptions {
  /** Maximum output width or height; aspect ratio is preserved when capped. */
  readonly maxTextureSize?: number;
  /** Sampling filter used when downscaling or extracting on GPU (default `"linear"`). */
  readonly filter?: "nearest" | "linear";
  /** Optional label for the returned decoded `Texture`. */
  readonly label?: string;
}

export interface DecompressedTextureResult {
  /** Caller-owned uncompressed RGBA texture preserving color metadata. */
  readonly texture: Texture;
  readonly width: number;
  readonly height: number;
  readonly format: "rgba8" | "rgba16f";
  readonly colorSpace: TextureColorSpace;
  readonly colorRole: "color" | "data";
  readonly primaries: "srgb" | "display-p3";
  readonly transfer: TextureColorSpace;
  readonly data: Uint8Array | Float32Array;
}

const DECOMPRESS_SHADER = {
  label: "a3d-decompress-texture",
  marker: "a3d-decompress-texture",
  portableBindings: [{ name: "u_source", kind: "texture2d" as const, required: true }],
  vertex: `#version 300 es
// a3d-decompress-texture
layout(location=0) in vec3 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position.xy * 0.5 + 0.5;
  gl_Position = vec4(a_position, 1.0);
}`,
  fragment: `#version 300 es
// a3d-decompress-texture
precision highp float;
uniform sampler2D u_source;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = texture(u_source, v_uv);
}`,
  webgpu: {
    vertex: `// a3d-decompress-texture
/* @aura3d-bindings */
struct Out { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs_main(@location(0) pos: vec3f) -> Out {
  var o: Out;
  o.pos = vec4f(pos, 1.0);
  o.uv = pos.xy * 0.5 + 0.5;
  return o;
}`,
    fragment: `// a3d-decompress-texture
/* @aura3d-bindings */
@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  return textureSample(u_sourceTexture, u_sourceSampler, uv);
}`
  }
} as const;

/** Compute aspect-preserving target dimensions capped to `maxTextureSize`. */
export function cappedTextureDimensions(
  width: number,
  height: number,
  maxTextureSize?: number
): { readonly width: number; readonly height: number } {
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) {
    throw new RangeError("Texture dimensions must be positive integers");
  }
  if (maxTextureSize === undefined) return { width, height };
  if (!Number.isSafeInteger(maxTextureSize) || maxTextureSize < 1) {
    throw new RangeError("maxTextureSize must be a positive safe integer");
  }
  const largest = Math.max(width, height);
  if (largest <= maxTextureSize) return { width, height };
  const scale = maxTextureSize / largest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  };
}

function resolveDevice(host: DecompressTextureHost | null | undefined): RenderDevice | null {
  if (!host) return null;
  if ("device" in host && host.device) return host.device;
  return host as RenderDevice;
}

function outputFormatFor(texture: Texture): "rgba8" | "rgba16f" {
  if (texture.format.startsWith("bc6h-") || (isCompressedTextureFormat(texture.format) && texture.format.endsWith("-snorm"))) {
    return "rgba16f";
  }
  return isFloatColorTextureFormat(texture.format) ? "rgba16f" : "rgba8";
}

function resampleRgba8(
  src: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  filter: "nearest" | "linear"
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength).slice();
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y += 1) {
    const fy = ((y + 0.5) * srcH) / dstH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const ty = filter === "nearest" ? 0 : Math.max(0, Math.min(1, fy - y0));
    for (let x = 0; x < dstW; x += 1) {
      const fx = ((x + 0.5) * srcW) / dstW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const tx = filter === "nearest" ? 0 : Math.max(0, Math.min(1, fx - x0));
      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const dst = (y * dstW + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const top = src[i00 + c]! * (1 - tx) + src[i10 + c]! * tx;
        const bot = src[i01 + c]! * (1 - tx) + src[i11 + c]! * tx;
        out[dst + c] = Math.round(top * (1 - ty) + bot * ty);
      }
    }
  }
  return out;
}

function encodeHalfRgba(floatData: Float32Array): Uint16Array {
  const half = new Uint16Array(floatData.length);
  for (let i = 0; i < floatData.length; i += 1) half[i] = toHalfFloat(floatData[i]!);
  return half;
}

function unwrapReadbackPixels(
  read: RenderTargetPixels | { readonly data?: RenderTargetPixels }
): RenderTargetPixels {
  if (ArrayBuffer.isView(read)) return read;
  const wrapped = read?.data;
  if (wrapped && ArrayBuffer.isView(wrapped)) return wrapped;
  throw new RenderDeviceError("Render-target readback did not return typed pixel data", "INVALID_READBACK_DATA");
}

/**
 * Extract a readable, uncompressed 2D RGBA texture (WebGL2 & WebGPU `WebGLTextureUtils` /
 * `WebGPUTextureUtils` parity, R187-405 & R187-406). Applies aspect-preserving `maxTextureSize`
 * capping, preserves orientation and color metadata, strips backend readback row padding, and
 * deterministically disposes all temporary GPU targets, shaders and buffers.
 */
export async function decompressTexture(
  host: DecompressTextureHost | null,
  texture: Texture,
  options: DecompressTextureOptions = {}
): Promise<DecompressedTextureResult> {
  if (!texture || texture.disposed) {
    throw new RenderDeviceError("Cannot decompress a disposed texture", "DISPOSED_RESOURCE");
  }
  if (texture.dimension !== "2d") {
    throw new RenderDeviceError(`decompressTexture requires a 2d texture, got ${texture.dimension}`, "INVALID_TEXTURE_DIMENSION");
  }
  if (texture.format === "depth24" || isIntegerTextureFormat(texture.format)) {
    throw new RenderDeviceError(`decompressTexture does not support ${texture.format} textures`, "UNSUPPORTED_TEXTURE_FORMAT");
  }
  const filter = options.filter ?? "linear";
  if (filter !== "nearest" && filter !== "linear") {
    throw new RangeError("decompressTexture filter must be 'nearest' or 'linear'");
  }
  const { width, height } = cappedTextureDimensions(texture.width, texture.height, options.maxTextureSize);
  const outFormat = outputFormatFor(texture);
  const outColorSpace: TextureColorSpace = outFormat === "rgba16f" ? "linear" : texture.colorSpace;
  const label = options.label ?? `${texture.label}-decompressed`;

  const device = resolveDevice(host);
  if (!device) {
    // CPU-only extraction path for textures with retained RGBA8 / fallback RGBA8 pixels.
    const cpuLevel = isCompressedTextureFormat(texture.format)
      ? texture.fallbackTextureLevels[0]
      : texture.getMipLevel(0);
    if (!cpuLevel || !(cpuLevel.data instanceof Uint8Array || cpuLevel.data instanceof Uint8ClampedArray)) {
      throw new RenderDeviceError(
        "decompressTexture without a RenderDevice requires retained RGBA8 or fallback RGBA8 pixels",
        "DECOMPRESS_DEVICE_REQUIRED"
      );
    }
    const pixels = resampleRgba8(cpuLevel.data, cpuLevel.width, cpuLevel.height, width, height, filter);
    const extracted = new Texture({
      width, height, format: "rgba8", colorSpace: outColorSpace, colorRole: texture.colorRole,
      ...(texture.colorRole === "color" ? { primaries: texture.primaries, transfer: texture.transfer } : {}),
      data: pixels, label
    });
    return {
      texture: extracted, width, height, format: "rgba8", colorSpace: extracted.colorSpace,
      colorRole: extracted.colorRole, primaries: extracted.primaries, transfer: extracted.transfer, data: pixels
    };
  }

  if (device.disposed) throw new RenderDeviceError("Cannot decompress texture on a disposed device", "DISPOSED_RESOURCE");
  if (device.contextLost) throw new RenderDeviceError("Cannot decompress texture while device context is lost", "CONTEXT_LOST");
  if (typeof device.readRenderTargetPixels !== "function") {
    throw new RenderDeviceError("Device does not support asynchronous render-target pixel readback", "READBACK_UNSUPPORTED");
  }

  const wantsSrgb = outFormat === "rgba8" && outColorSpace === "srgb";
  const srgbRenderable = wantsSrgb && (device.getRenderTargetFormatSupport?.("rgba8-srgb").renderable ?? false);
  const targetFormat: TextureFormat = srgbRenderable ? "rgba8-srgb" : outFormat;
  const frameToken = "activeFrameToken" in device
    ? (device as { activeFrameToken?: unknown }).activeFrameToken
    : undefined;
  let startedFrame = false;
  const previousTarget = device.getRenderTarget?.() ?? null;
  let target: RenderTarget | undefined;
  let shader: RenderShaderProgram | undefined;
  const vertices = new VertexBuffer(VertexFormat.P3, 3);
  vertices.setAttribute(0, "position", [-1, -1, 0]);
  vertices.setAttribute(1, "position", [3, -1, 0]);
  vertices.setAttribute(2, "position", [-1, 3, 0]);

  try {
    target = device.createRenderTarget({
      label: `decompress:${label}`,
      width,
      height,
      depth: false,
      format: targetFormat
    });
    shader = device.createShaderProgram(DECOMPRESS_SHADER);
    const sampler = new Sampler({
      minFilter: filter,
      magFilter: filter,
      addressU: "clamp-to-edge",
      addressV: "clamp-to-edge"
    });
    if (frameToken === null && typeof device.beginFrame === "function" && typeof device.endFrame === "function") {
      device.beginFrame(width, height);
      startedFrame = true;
    }
    device.setRenderTarget(target);
    const draw = device.drawChecked ?? device.draw;
    draw.call(device, {
      label: `decompress:${label}`,
      topology: "triangles",
      vertexCount: 3,
      vertexBuffer: vertices.upload(device),
      vertexFormat: vertices.format,
      shader,
      uniforms: new Map<string, UniformValue>([
        ["u_source", new TextureBinding({ name: "u_source", texture, sampler, required: true })]
      ]),
      renderState: { ...DEFAULT_RENDER_STATE, blend: false, depthTest: false, depthWrite: false, cullMode: "none" }
    });
    device.setRenderTarget(previousTarget);
    if (startedFrame) {
      device.endFrame();
      startedFrame = false;
    }

    const read = unwrapReadbackPixels(await device.readRenderTargetPixels({ target, x: 0, y: 0, width, height }));
    const data = outFormat === "rgba16f"
      ? (read instanceof Float32Array ? read : new Float32Array(read))
      : (read instanceof Uint8Array ? read : new Uint8Array(read));
    const expectedElements = width * height * 4;
    if (data.length !== expectedElements) {
      throw new RenderDeviceError(
        `Decompressed readback returned ${data.length} elements, expected ${expectedElements}`,
        "INVALID_READBACK_LENGTH"
      );
    }
    const textureData = outFormat === "rgba16f" ? encodeHalfRgba(data as Float32Array) : (data as Uint8Array);
    const extracted = new Texture({
      width,
      height,
      format: outFormat,
      colorSpace: outColorSpace,
      colorRole: texture.colorRole,
      data: textureData,
      label
    });
    return {
      texture: extracted,
      width,
      height,
      format: outFormat,
      colorSpace: extracted.colorSpace,
      colorRole: extracted.colorRole,
      primaries: texture.primaries,
      transfer: texture.transfer,
      data
    };
  } finally {
    try { device.setRenderTarget(previousTarget); } catch { /* Best-effort restore on error. */ }
    if (startedFrame) {
      try { device.endFrame(); } catch { /* Best-effort close on error. */ }
    }
    target?.dispose();
    shader?.dispose();
    vertices.dispose();
  }
}
