import { RenderDeviceError } from "../RenderDevice";

/**
 * Error thrown when a colour or depth format cannot be a render-target
 * attachment on the device that was asked: the back end never renders into
 * the format, or the extension or feature it needs is absent on this device.
 *
 * It extends `RenderDeviceError`, so existing device-error handling keeps
 * working. `code` is `"RENDER_TARGET_FORMAT_NOT_RENDERABLE"`, except for
 * `rgba16f` and `rgba32f` on WebGL2, which keep their earlier code
 * `"HDR_RENDER_TARGET_UNSUPPORTED"`. Catch by class, not by code.
 *
 * @example
 * ```ts
 * import { createRenderTarget, RenderTargetFormatError } from "@aura3d/engine/renderer";
 * import type { Renderer } from "@aura3d/engine/renderer";
 *
 * function momentsTarget(renderer: Renderer) {
 *   try {
 *     return createRenderTarget(renderer, { width: 512, height: 512, format: "rg32f" });
 *   } catch (error) {
 *     if (!(error instanceof RenderTargetFormatError)) throw error;
 *     console.warn(`${error.format} needs ${error.requires ?? "another device"} on ${error.backend}`);
 *     return createRenderTarget(renderer, { width: 512, height: 512, format: "rgba8" });
 *   }
 * }
 * ```
 */
export class RenderTargetFormatError extends RenderDeviceError {
  constructor(
    /** Format that was requested. */
    public readonly format: string,
    /** Back end that refused it. */
    public readonly backend: "webgl2" | "webgpu" | "mock",
    /** Extension or feature that would make it renderable; `undefined` when the back end never renders into it. */
    public readonly requires: string | undefined,
    message?: string,
    code = "RENDER_TARGET_FORMAT_NOT_RENDERABLE"
  ) {
    super(
      message ?? (requires
        ? `Render target format "${format}" is not renderable on this ${backend} device: it requires ${requires}`
        : `Render target format "${format}" is never renderable on ${backend}`),
      code,
      { format, backend, ...(requires === undefined ? {} : { requires }) }
    );
    this.name = "RenderTargetFormatError";
  }
}
