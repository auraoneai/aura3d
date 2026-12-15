export const xrDepthVertex = `#version 300 es
out vec2 viewUV;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  viewUV = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export function xrDepthFragment(format: "luminance-alpha" | "float32" | "unsigned-short", array: boolean): string {
  const sampler = (format === "unsigned-short" ? "usampler2D" : "sampler2D") + (array ? "Array" : "");
  const fetch = `texelFetch(depthMap, ${array ? "ivec3(pixel, layer)" : "pixel"}, 0)`;
  const decoded = format === "luminance-alpha" ? `dot(round(${fetch}.ra * 255.0), vec2(1.0, 256.0))` : `float(${fetch}.r)`;
  return `#version 300 es
precision highp float;
precision highp int;
in vec2 viewUV;
uniform highp ${sampler} depthMap;
uniform int layer;
uniform mat4 calibration;
uniform vec4 projectionZW;
uniform float scaleMeters;
uniform bool reversed;
void main() {
  vec4 t = calibration * vec4(viewUV, 0.0, 1.0);
  if (t.w == 0.0) discard;
  vec2 uv = t.xy / t.w;
  if (!all(greaterThanEqual(uv, vec2(0.0))) || !all(lessThanEqual(uv, vec2(1.0)))) discard;
  ivec2 size = textureSize(depthMap, 0).xy;
  ${array ? "if (layer >= textureSize(depthMap, 0).z) discard;" : ""}
  ivec2 pixel = min(ivec2(uv * vec2(size)), size - 1);
  float meters = ${decoded} * scaleMeters;
  if (!(meters > 0.0) || isinf(meters)) discard;
  // WebXR depth is measured along the camera's -Z axis, not along the ray.
  vec2 clip = projectionZW.zw - meters * projectionZW.xy;
  if (!(clip.y > 0.0)) discard;
  float depth = clip.x / clip.y * 0.5 + 0.5;
  if (isnan(depth) || depth >= 1.0) discard;
  gl_FragDepth = reversed ? 1.0 - max(depth, 0.0) : max(depth, 0.0);
}`;
}
