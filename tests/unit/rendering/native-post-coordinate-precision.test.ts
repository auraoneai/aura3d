import { expect, it } from "vitest";
import { MB_RECONSTRUCT_GLSL } from "../../../packages/rendering/src/post/shaders/motionBlur.glsl";
import { SHAFT_BLEND_GLSL } from "../../../packages/rendering/src/post/shaders/shaftShadow.glsl";
import { SSR_COMPOSITE_GLSL } from "../../../packages/rendering/src/post/shaders/ssr.glsl";

it.each([
  ["motion blur", MB_RECONSTRUCT_GLSL, "vec2(depthSize) / vec2(size)"],
  ["reflection upsampling", SSR_COMPOSITE_GLSL, "vec2(traceSize) / vec2(colorSize)"],
  ["light shaft upsampling", SHAFT_BLEND_GLSL, "vec2(size) / vec2(textureSize(u_hdr, 0))"]
])("%s scales coordinates without a pixel × dimension intermediate", (_, shader, scale) => {
  // ANGLE's reduced precision can overflow at row 164 even on a 400px canvas.
  expect(shader).toContain("precision highp int;");
  expect(shader).toContain(scale);
  expect(shader).not.toMatch(/\* vec2\(\w+\) \/ vec2\(/);
});
