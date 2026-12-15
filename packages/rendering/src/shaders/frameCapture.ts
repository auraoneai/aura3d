export const vertex = `#version 300 es
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.);
}`;
export const fragment = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D scene;
uniform highp sampler2D guide;
layout(location=0) out vec4 color;
layout(location=1) out uint id;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  color = texelFetch(scene, p, 0);
  uvec4 b = uvec4(round(texelFetch(guide, p, 0) * 255.0));
  id = b.x | (b.y << 8u) | (b.z << 16u) | (b.w << 24u);
}`;
