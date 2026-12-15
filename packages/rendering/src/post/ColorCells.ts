import type { RenderTarget } from "../RenderDevice";

export function cellScale(source: RenderTarget, destination: RenderTarget): number {
  const scale = source.width / destination.width;
  if (!Number.isInteger(scale) || scale < 2 || scale > 16 || source.height !== destination.height * scale
    || [source, destination].some(t => t.disposed || t.colorTexture.format !== "rgba8" || (t.sampleCount ?? 1) !== 1 || t.colorTexture.dimension !== "2d")) {
    throw new RangeError("Color reduction requires 2D RGBA8 targets and integer scale 2 to 16");
  }
  return scale;
}

export const COLOR_CELLS_GLSL = `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform int u_scale;
out vec4 outColor;
void main() {
  ivec2 start = ivec2(gl_FragCoord.xy) * u_scale;
  vec3 total = vec3(0.0);
  for (int y = 0; y < u_scale; ++y) for (int x = 0; x < u_scale; ++x) {
    vec4 sampleColor = texelFetch(u_color, start + ivec2(x,y), 0);
    total += sampleColor.rgb * sampleColor.a;
  }
  outColor = vec4(total / float(u_scale * u_scale), 1.0);
}`;

export const COLOR_CELLS_WGSL = `
@group(0) @binding(0) var<uniform> params: vec4f;
@group(0) @binding(2) var source: texture_2d<f32>;
@fragment fn cells(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let scale = i32(params.x);
  let start = vec2i(position.xy) * scale;
  var total = vec3f(0.0);
  for (var y = 0; y < scale; y++) {
    for (var x = 0; x < scale; x++) {
      let sampleColor = textureLoad(source, start + vec2i(x,y), 0);
      total += sampleColor.rgb * sampleColor.a;
    }
  }
  return vec4f(total / f32(scale * scale), 1.0);
}`;
