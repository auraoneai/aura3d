// three.js r187 parity, step s04b: the clear colour of a postprocess frame's scene target.
//
// The v2 no-tone route can promote the scene from an rgba8 target to linear float. Keep the mount-time clear
// compatible with its rgba8 value because the compiler still pre-inverts the authored background through ACES.
// For example, a blue channel of 3.93 would blend differently in float, and pre-inverted black would encode as 6.

import type { RenderDevice } from "../RenderDevice";
import type { RendererPostProcessOptions } from "../Renderer";
import { defaultPostprocessTargetFormat, linearHdrWithoutTone } from "./PostprocessExecution";

type ClearColor = readonly [number, number, number, number];

/** One stored colour per source array: the renderer passes the same array every frame until the clear changes. */
const storedClears = new WeakMap<ClearColor, ClearColor>();

/** The value an 8-bit normalised channel stores for `value`: clamped to 0..1 and rounded to a multiple of 1/255. */
const storedUnorm8 = (value: number): number => Math.round((value < 0 ? 0 : value > 1 ? 1 : value) * 255) / 255;

/**
 * Whether the v2 no-tone route promoted an rgba8 scene target to float.
 */
export function postprocessTargetPromotedToLinearHdr(device: RenderDevice, postprocess: RendererPostProcessOptions): boolean {
  return (postprocess.targetFormat ?? defaultPostprocessTargetFormat(device, postprocess)) === "rgba8"
    && linearHdrWithoutTone(device, postprocess);
}

/**
 * Use the rgba8 clear value on a promoted target to preserve background blending.
 */
export function postprocessSceneClearColor(device: RenderDevice, postprocess: RendererPostProcessOptions | undefined, clear: ClearColor): ClearColor {
  if (!postprocess || !postprocessTargetPromotedToLinearHdr(device, postprocess)) return clear;
  let stored = storedClears.get(clear);
  if (!stored) {
    const candidate: ClearColor = [storedUnorm8(clear[0]), storedUnorm8(clear[1]), storedUnorm8(clear[2]), storedUnorm8(clear[3])];
    stored = candidate.every((value, index) => value === clear[index]) ? clear : candidate;
    storedClears.set(clear, stored);
  }
  return stored;
}
