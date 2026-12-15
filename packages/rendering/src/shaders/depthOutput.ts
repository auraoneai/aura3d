import { resolveDepthPreviewMaterialOptions } from "../DepthPreviewMaterial";
import type { RenderItem } from "../contracts/renderItem";

/** Linear, near-white depth after deformation, clipping and alpha rejection.
 * Packed RGB is an unsigned big-endian 24-bit integer, with opaque alpha.
 * Use a linear RGBA8 target without postprocessing or display conversion.
 */
export function depthOutputHook(range: NonNullable<RenderItem["depthOutput"]>): string {
  const { near, far } = resolveDepthPreviewMaterialOptions({ near: range.near, far: range.far });
  const low = Math.fround(near);
  const span = Math.fround(Math.fround(far) - low);
  const packed = range.packing === "packed";
  if (!packed && range.packing !== "normalized") throw new RangeError("Invalid depth packing");
  const value = (view: string) => `1.0 - clamp((-(${view}).z - ${low.toExponential()}) / ${span.toExponential()}, 0.0, 1.0)`;
  // round() avoids a +0.5 overflow at exactly 1.0 in binary32.
  return JSON.stringify({
    glsl: `float depthValue = ${value("u_view * vec4(v_worldPosition, 1.0)")};
      ${packed ? `uint bits = uint(round(depthValue * 16777215.0));
      color = vec4(vec3(uvec3(bits >> 16u, (bits >> 8u) & 255u, bits & 255u)) / 255.0, 1.0);` :
      "color = vec4(vec3(depthValue), 1.0);"}`,
    wgsl: `let depthValue = ${value("frame.view * vec4f(a3dWorld, 1.0)")};
      ${packed ? `let bits = u32(round(depthValue * 16777215.0));
      color = vec4f(vec3f(vec3u(bits >> 16u, (bits >> 8u) & 255u, bits & 255u)) / 255.0, 1.0);` :
      "color = vec4f(vec3f(depthValue), 1.0);"}`
  });
}
