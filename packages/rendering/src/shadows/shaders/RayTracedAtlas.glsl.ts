// GLSL ES sources for `RayTracedAtlas.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const RT_ALPHA_ATLAS_VERT_GLSL = /* glsl */ `#version 300 es
// @aura3d-shader:prd02_rt_alpha_atlas
layout(location = 0) in vec3 a_position;
uniform vec4 u_rtCell;       // origin x, origin y, edge, channel
uniform vec2 u_rtAtlasSize;
void main() {
  vec2 texel = u_rtCell.xy + a_position.xy * u_rtCell.z;
  gl_Position = vec4(texel / u_rtAtlasSize * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const RT_ALPHA_ATLAS_FRAG_GLSL = /* glsl */ `#version 300 es
// @aura3d-shader:prd02_rt_alpha_atlas
precision highp float;
precision highp int;
uniform highp sampler2D u_rtSource;
uniform vec4 u_rtCell;
out vec4 o_alpha;
void main() {
  ivec2 size = textureSize(u_rtSource, 0);
  vec2 local = floor(gl_FragCoord.xy - u_rtCell.xy);
  int channel = int(u_rtCell.w + 0.5);
  float sum = 0.0;
  for (int i = 0; i < 16; ++i) {
    vec2 uv = (local + (vec2(float(i % 4), float(i / 4)) + 0.5) / 4.0) / u_rtCell.z;
    ivec2 p = clamp(ivec2(floor(uv * vec2(size))), ivec2(0), size - 1);
    vec4 c = texelFetch(u_rtSource, p, 0);
    sum += channel == 1 ? c.g : c.a;
  }
  o_alpha = vec4(sum / 16.0);
}
`;
