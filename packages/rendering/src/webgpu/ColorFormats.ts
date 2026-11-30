// WebGPU side of the shared colour format table: format names, the
// renderability query and attachment rules from the WebGPU specification's
// "plain color formats" capability table.

import { RenderDeviceError } from "../RenderDevice";
import { RenderTargetFormatError } from "../textures/RenderTargetFormatError";
import { listColorTextureFormats, textureFormatInfo, type RenderTargetFormatSupport, type TextureFormatInfo } from "../textures/TextureFormatInfo";

interface FeatureSet { has(feature: string): boolean }

const BY_NATIVE_NAME: ReadonlyMap<string, TextureFormatInfo> = new Map(listColorTextureFormats().map((info) => [info.webgpu, info]));

/** Table row for a `GPUTextureFormat` name. */
export function webgpuColorFormatInfo(nativeFormat: string): TextureFormatInfo | undefined {
  return BY_NATIVE_NAME.get(nativeFormat);
}

/** `GPUTextureFormat` of a colour format; unknown names keep the earlier `rgba8unorm` default. */
export function webgpuColorFormatName(format: string): string {
  return textureFormatInfo(format)?.webgpu ?? "rgba8unorm";
}

/** Feature a format still needs before this device can render into it; `null` when renderable, `false` when it never is. */
function missingRenderRequirement(info: TextureFormatInfo, features: FeatureSet | undefined): string | null | false {
  const requirement = info.renderable.webgpu;
  if (requirement === false) return false;
  if (requirement === "core") return null;
  return features?.has(requirement) ? null : requirement;
}

/**
 * A multisampled engine target always resolves into its sampled texture, so a
 * format must support both multisampling and resolve: the normalized formats,
 * the half-float formats, `rgb10a2` and `r11f_g11f_b10f`.
 */
export function webgpuFormatResolvable(info: TextureFormatInfo): boolean {
  if (info.kind === "unorm" || info.kind === "srgb") return true;
  return info.kind === "float" && (info.array === "uint16" || info.format === "r11f_g11f_b10f");
}

/** Throw `RenderTargetFormatError` unless this device can render into `format`. */
export function assertWebGPURenderable(format: string, features: FeatureSet | undefined): TextureFormatInfo {
  const info = textureFormatInfo(format);
  if (!info) throw new RenderDeviceError("Unsupported render target color format", "INVALID_RENDER_TARGET_FORMAT", { format });
  const missing = missingRenderRequirement(info, features);
  if (missing !== null) throw new RenderTargetFormatError(format, "webgpu", missing === false ? undefined : missing);
  return info;
}

/** What this device can do with one colour format as a render-target attachment. */
export function webgpuRenderTargetFormatSupport(format: string, features: FeatureSet | undefined): RenderTargetFormatSupport {
  const info = textureFormatInfo(format);
  if (!info) return { format, renderable: false, maxSamples: 1, filterable: false, blendable: false };
  const missing = missingRenderRequirement(info, features);
  const renderable = missing === null;
  const integer = info.kind === "uint" || info.kind === "sint";
  const float32 = info.kind === "float" && info.array === "float32";
  return {
    format,
    renderable,
    ...(typeof missing === "string" ? { requires: missing } : {}),
    maxSamples: renderable && webgpuFormatResolvable(info) ? 4 : 1,
    filterable: info.filterable || (float32 && features?.has("float32-filterable") === true),
    blendable: renderable && !integer && (!float32 || features?.has("float32-blendable") === true)
  };
}

/** Integer attachments take integer clear values; every other format takes the colour as given. */
export function webgpuClearValue(format: string, color: readonly [number, number, number, number]): readonly [number, number, number, number] {
  const kind = textureFormatInfo(format)?.kind;
  if (kind === "uint") return [Math.max(0, Math.round(color[0])), Math.max(0, Math.round(color[1])), Math.max(0, Math.round(color[2])), Math.max(0, Math.round(color[3]))];
  if (kind === "sint") return [Math.round(color[0]), Math.round(color[1]), Math.round(color[2]), Math.round(color[3])];
  return color;
}

/** `GPUTextureFormat` and storage class of a named depth format; `depth32f-stencil8` needs its device feature. */
export function webgpuNamedDepthFormat(depthFormat: string, features: FeatureSet | undefined): { readonly format: string; readonly storage: "fixed" | "float" } {
  switch (depthFormat) {
    case "depth16": return { format: "depth16unorm", storage: "fixed" };
    case "depth24": return { format: "depth24plus", storage: "fixed" };
    case "depth32f": return { format: "depth32float", storage: "float" };
    case "depth24-stencil8": return { format: "depth24plus-stencil8", storage: "fixed" };
    case "depth32f-stencil8":
      if (features?.has("depth32float-stencil8") !== true) throw new RenderTargetFormatError(depthFormat, "webgpu", "depth32float-stencil8");
      return { format: "depth32float-stencil8", storage: "float" };
    default: throw new RenderDeviceError("Unsupported render target depth format", "INVALID_RENDER_TARGET_FORMAT", { depthFormat });
  }
}

/** True when a `GPUTextureFormat` depth format has a stencil aspect (a pass may set stencil operations only then). */
export function webgpuDepthFormatHasStencil(nativeFormat: string): boolean {
  return nativeFormat.includes("stencil");
}
