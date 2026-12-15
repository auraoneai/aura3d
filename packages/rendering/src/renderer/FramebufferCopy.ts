import {
  RenderDeviceError, transferLayer, transferRegion, transferView, validateRenderAttachmentAccess,
  type RenderDevice, type RenderTarget, type RenderTargetColorRegion
} from "../RenderDevice";
import type { RendererInput, Renderer } from "../Renderer";

/** Coordinates are bottom-left pixels of the selected subresources. */
export type FramebufferCopyOptions = {
  readonly destination: RenderTarget;
  readonly attachment?: number;
  readonly destinationAttachment?: number;
  readonly destinationMipLevel?: number;
  readonly destinationLayer?: number;
  readonly region?: RenderTargetColorRegion;
  readonly signal?: AbortSignal;
} & (
  | { readonly phase: "after-resolve"; readonly source?: RenderTarget; readonly sourceLayer?: number }
  | { readonly phase: "before-present"; readonly frame: Omit<RendererInput, "target" | "views">; readonly sampleCount?: number }
);

/** Explicit staging keeps the normal canvas path free of extra allocations. */
export async function copyFramebuffer(
  renderer: Pick<Renderer, "device" | "renderAsync">, width: number, height: number, options: FramebufferCopyOptions
): Promise<void> {
  const device: RenderDevice = renderer.device;
  const copy = device.copyRenderTarget;
  if (!copy) throw new RenderDeviceError("Framebuffer transfer unavailable", "INVALID_RESOURCE_COPY");
  options.signal?.throwIfAborted();
  const destination = transferLayer(options.destination, options.destinationLayer);
  const write = transferView(destination, "color", options.destinationAttachment ?? 0, options.destinationMipLevel);
  if (write.sampleCount !== 1) throw new RenderDeviceError("Framebuffer copy needs a single-sample destination", "INVALID_RESOURCE_COPY");
  let source: RenderTarget;
  if (options.phase === "before-present") {
    if (!device.presentRenderTarget || device.getRenderTarget?.() || write.format !== "rgba8" || (options.attachment ?? 0) !== 0) {
      throw new RenderDeviceError("Canvas staging requires an available RGBA8 presentation path and attachment zero", "INVALID_RESOURCE_COPY");
    }
    source = device.createRenderTarget({ width, height, format: "rgba8", sampleCount: options.sampleCount ?? 1, label: "framebuffer-capture" });
  } else if (options.phase === "after-resolve") {
    const active = options.source ?? device.getRenderTarget?.();
    if (!active) throw new RenderDeviceError("No active target. Supply a frame for before-present capture", "INVALID_RESOURCE_COPY");
    source = transferLayer(active, options.sourceLayer);
  } else {
    throw new RenderDeviceError("Unknown framebuffer copy phase", "INVALID_RESOURCE_COPY");
  }
  try {
    const read = transferView(source, "color", options.attachment ?? 0);
    if (read.format !== write.format) throw new RenderDeviceError("Framebuffer formats must match", "INVALID_RESOURCE_COPY");
    validateRenderAttachmentAccess([read], [write]);
    const region = transferRegion(read, write, options.region);
    if (options.phase === "before-present") {
      const result = await renderer.renderAsync({ ...options.frame, target: source });
      if (result.pendingProgramDraws?.presentationHeld) {
        throw new RenderDeviceError("Capture frame was held for pending programs", "FRAMEBUFFER_CAPTURE_INCOMPLETE");
      }
    }
    await copy.call(device, { source, destination, sourceAttachment: options.attachment,
      destinationAttachment: options.destinationAttachment, destinationMipLevel: write.mipLevel, region, signal: options.signal });
    if (options.phase === "before-present") device.presentRenderTarget!(source);
  } finally {
    if (options.phase === "before-present") source.dispose();
  }
}
