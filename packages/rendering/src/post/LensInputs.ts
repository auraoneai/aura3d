import { getRenderAttachmentIdentity, RenderDeviceError, type RenderTarget } from "../RenderDevice";
import type { DofOptions } from "./PostGraph";

/** The native half-resolution gathers store signed full-resolution CoC diameters. */
export function supportedLens(options: Partial<DofOptions>): boolean {
  const { focusDistance = 3, focalLengthMm = 50, fStop = 2.8, sensorHeightMm = 24, maxBlurPx = 16 } = options;
  return [focusDistance, focalLengthMm, fStop, sensorHeightMm, maxBlurPx].every(Number.isFinite)
    && focusDistance <= 100000 && focusDistance * 1000 > focalLengthMm + 1
    && focalLengthMm >= 0.01 && focalLengthMm <= 1000 && fStop >= 0.1 && fStop <= 128
    && sensorHeightMm >= 1 && sensorHeightMm <= 100 && maxBlurPx >= 0 && maxBlurPx <= 64;
}

/** S7 borrows an unfiltered UV-per-frame field. The owning device validates its native handle. */
export function validateMotionVelocity(target: RenderTarget, source: RenderTarget): void {
  const attachment = getRenderAttachmentIdentity(target);
  const texture = target.colorTexture;
  if (target.disposed || texture.disposed || target.width !== source.width || target.height !== source.height
    || texture === source.colorTexture || texture.dimension !== "2d" || texture.colorSpace !== "linear"
    || !texture.usage.includes("sampled") || attachment.sampleCount !== 1 || attachment.mipLevel !== 0
    || attachment.layer !== 0 || (attachment.format !== "rgba16f" && attachment.format !== "rgba32f")) {
    throw new RenderDeviceError("S7 requires a separate, frame-sized linear float velocity target", "TEMPORAL_INVALID_INPUT");
  }
}
