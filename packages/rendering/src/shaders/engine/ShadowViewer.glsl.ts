/** WebGL2 shadow-map tile viewer stages for `shadowViewer()` in `@aura3d/engine` (agent-api/packs/shadowViewer.ts). */
export const SHADOW_VIEWER_WEBGL2_VS = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;

export function shadowViewerWebGL2Fragment(isArray: boolean, flip: boolean, invert: boolean): string {
  return `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform ${isArray ? "sampler2DArray" : "sampler2D"} u_tile;
${isArray ? "uniform int u_layer;" : ""}
in vec2 v_uv;
out vec4 fragColor;
void main() {
  ivec2 size = textureSize(u_tile, 0).xy;
  ivec2 xy = clamp(ivec2(v_uv * vec2(size)), ivec2(0), size - ivec2(1));
  ${flip ? "xy.y = size.y - 1 - xy.y;" : ""}
  float d = texelFetch(u_tile, ${isArray ? "ivec3(xy, u_layer)" : "xy"}, 0).r;
  fragColor = vec4(vec3(${invert ? "1.0 - d" : "d"}), 1.0);
}`;
}
