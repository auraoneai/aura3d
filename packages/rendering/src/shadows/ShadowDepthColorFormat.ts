import type { RenderDevice, RenderTargetDescriptor } from "../RenderDevice";

/**
 * Colour format of a WebGPU shadow target, whose receivers sample the depth encoded in `.r`.
 *
 * Half float steps by 2^-11 near 1.0, where perspective spot and point depth lives: a receiver a metre from its caster's
 * surface lands on the wrong side of the step and shows wide acne stripes. A single-channel 32-bit float target has
 * depth24-like precision at half the memory; its sampled alpha reads 1, i.e. "plain depth" to the variance receivers. It
 * needs `float32-filterable` because the receiver layouts declare filterable textures; other devices keep half float.
 */
export function webgpuShadowColorFormat(device: Pick<RenderDevice, "info">): Pick<RenderTargetDescriptor, "format"> {
  return device.info.capabilities?.includes("float32-filterable-textures")
    ? { format: "rgba32f", nativeFormatOverride: "r32float" } as Pick<RenderTargetDescriptor, "format">
    : { format: "rgba16f" };
}
