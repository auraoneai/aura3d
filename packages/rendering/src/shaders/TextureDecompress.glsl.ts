// GLSL ES sources for `TextureDecompress.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const textureDecompressVertexSource = `#version 300 es
// a3d-decompress-texture
layout(location=0) in vec3 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position.xy * 0.5 + 0.5;
  gl_Position = vec4(a_position, 1.0);
}`;

export const textureDecompressFragmentSource = `#version 300 es
// a3d-decompress-texture
precision highp float;
uniform sampler2D u_source;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = texture(u_source, v_uv);
}`;
