/**
 * Whether the WebGPU device advertises sampleable depth (`depth-textures`) on
 * every native device, so a scene with SSR can pick WebGPU before any device
 * exists. The pass itself runs whenever a device does advertise it; this only
 * gates the pre-mount check. Turned on together with the W1 depth-textures lane.
 */
export const WEBGPU_PRECHECK_ASSUMES_DEPTH_TEXTURES = true;

/**
 * Post stages the native WebGPU chain runs over scene depth (pre-mount check input). `ssr` runs on any frame once the
 * device advertises sampleable depth; `ssr:msaa` runs on a 4x frame where SSR is the only depth reader, because the
 * trace reads the multisampled attachment, which every native WebGPU target can bind.
 */
export function webgpuNativeDepthPostStages(assumeDepthTextures = WEBGPU_PRECHECK_ASSUMES_DEPTH_TEXTURES): readonly string[] {
  return assumeDepthTextures ? ["ssr", "ssr:msaa", "taa"] : ["ssr:msaa"];
}
