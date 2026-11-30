// three.js r187 parity, step s04b: the clear colour of a postprocess frame's scene target.
//
// With `output.toneMapping: "none"` the WebGL2 back end draws the scene into an `rgba8` target, which stores the
// clear colour clamped to 0..1. The WebGPU back end promotes that target to a linear float format
// (`webgpuLinearHdrWithoutTone`) so its native effects run in linear light, and a float target keeps the clear colour
// as given. The mount-time clear is the background pre-inverted through the ACES curve, so a saturated channel is far
// above 1 (3.93 for the blue of `#0000ff`). A blended draw over that background then attenuated 3.93 instead of 1:
// red at opacity 0.5 left 1.96 in the blue channel and presented as full blue, as if the draw had been added to the
// background. Clamping the clear on the promoted target stores what the `rgba8` target stores.

import type { RenderDevice } from "../RenderDevice";
import type { RendererPostProcessOptions } from "../Renderer";
import { defaultPostprocessTargetFormat, webgpuLinearHdrWithoutTone } from "./PostprocessExecution";

type ClearColor = readonly [number, number, number, number];

/** One clamped colour per source array: the renderer passes the same array every frame until the clear changes. */
const clampedClears = new WeakMap<ClearColor, ClearColor>();

const clampUnit = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);

/**
 * Whether the scene target of this frame is a float target only because WebGPU promoted an `rgba8` request
 * (no tone operator, v2 chain). The same frame on WebGL2 draws into `rgba8`.
 */
export function postprocessTargetPromotedToLinearHdr(device: RenderDevice, postprocess: RendererPostProcessOptions): boolean {
  return (postprocess.targetFormat ?? defaultPostprocessTargetFormat(device, postprocess)) === "rgba8"
    && webgpuLinearHdrWithoutTone(device, postprocess);
}

/**
 * The colour a postprocess frame clears its scene target to. It is `clear` itself, except on a target WebGPU
 * promoted from `rgba8` to linear float, where each channel is clamped to 0..1 as the `rgba8` target clamps it.
 */
export function postprocessSceneClearColor(device: RenderDevice, postprocess: RendererPostProcessOptions | undefined, clear: ClearColor): ClearColor {
  if (!postprocess || !postprocessTargetPromotedToLinearHdr(device, postprocess)) return clear;
  if (clear.every((value) => value >= 0 && value <= 1)) return clear;
  let clamped = clampedClears.get(clear);
  if (!clamped) {
    clamped = [clampUnit(clear[0]), clampUnit(clear[1]), clampUnit(clear[2]), clampUnit(clear[3])];
    clampedClears.set(clear, clamped);
  }
  return clamped;
}
