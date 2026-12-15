import { RenderDeviceError, type RenderDevice } from "../RenderDevice";
import { isColorTextureFormat } from "./TextureFormatInfo";

export type TextureFormatUsage = "sample" | "filter" | "blend" | "render" | "copy" | "resolve";
export type TextureFormatCapabilities = Readonly<Record<TextureFormatUsage, boolean>>;

/** Color sampling uses the format's native sampler type. Copy means like-format render-target transfer. */
export function getTextureFormatCapabilities(host: { readonly device: RenderDevice }, format: string): TextureFormatCapabilities {
  const { device } = host;
  const known = isColorTextureFormat(format);
  const support = device.getRenderTargetFormatSupport?.(format);
  const render = known && (support?.renderable ?? (format === "rgba8" || format === "rgba16f" || format === "rgba32f"));
  const copy = render && Boolean(device.copyRenderTarget);
  return {
    sample: known && (support !== undefined || render),
    filter: known && (support?.filterable ?? (render && format !== "rgba32f")),
    blend: render && (support?.blendable ?? true),
    render,
    copy,
    resolve: copy && (support?.maxSamples ?? 1) > 1 && Boolean(device.resolveRenderTarget)
  };
}

/** Preflight requested uses before allocating resources or encoding commands. */
export function assertTextureFormatUsage(host: { readonly device: RenderDevice }, format: string, ...usages: TextureFormatUsage[]): void {
  const supported = getTextureFormatCapabilities(host, format);
  for (const usage of usages) {
    if (supported[usage] !== true) {
      throw new RenderDeviceError(`Unsupported ${usage} usage for ${format}`, "UNSUPPORTED_TEXTURE_FORMAT_USAGE", { format, usage, backend: host.device.kind });
    }
  }
}
