// GLSL ES sources for `TextureTexelReadback.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const TEXEL_READBACK_VERTEX_GLSL = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  v_uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const TEXEL_READBACK_FRAGMENT_GLSL = `#version 300 es
precision highp float;
uniform sampler2D u_source;
uniform vec2 u_params; // lod, output size
in vec2 v_uv;
out vec4 outColor;
float encodeSrgb(float c) {
  float v = clamp(c, 0.0, 1.0);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055;
}
void main() {
  vec2 texel = vec2(1.0 / u_params.y);
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 4; y += 1) {
    for (int x = 0; x < 4; x += 1) {
      sum += textureLod(u_source, v_uv + (vec2(float(x), float(y)) - 1.5) * 0.25 * texel, u_params.x);
    }
  }
  vec4 c = sum / 16.0;
  outColor = vec4(encodeSrgb(c.r), encodeSrgb(c.g), encodeSrgb(c.b), clamp(c.a, 0.0, 1.0));
}
`;
