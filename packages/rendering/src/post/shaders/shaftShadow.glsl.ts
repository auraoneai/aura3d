/** Integrate extinction in view depth. Two finite clip planes define the ray
 * for both perspective and orthographic cameras, including reversed depth. */
export const SHAFT_SHADOW_GLSL = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_depth;
uniform highp sampler2D u_shadow;
uniform mat4 u_inverseProjection;
uniform mat4 u_viewToLight;
uniform vec2 u_output;
uniform vec3 u_color;
uniform float u_far, u_medium, u_bias, u_strength;
out vec4 o_color;
void main() {
  vec2 uv = gl_FragCoord.xy / u_output;
  vec2 clip = uv * 2.0 - 1.0;
  vec4 a = u_inverseProjection * vec4(clip, 0.25, 1.0);
  vec4 b = u_inverseProjection * vec4(clip, 0.75, 1.0);
  vec3 start = a.xyz / a.w;
  vec3 ray = b.xyz / b.w - start;
  ray /= -ray.z;
  start += ray * start.z;
  float z = min(textureLod(u_depth, uv, 0.0).r, u_far);
  float lengthZ = u_medium > 0.0 ? min(z, 10.0 / u_medium) : z;
  float dz = lengthZ / float(AURA_GODRAY_SAMPLES);
  float tau = u_medium * length(ray) * dz;
  float attenuation = exp(-tau);
  float weight = tau > 0.0 ? 1.0 - attenuation : 1.0 / float(AURA_GODRAY_SAMPLES);
  float sum = 0.0;
  for (int i = 0; i < AURA_GODRAY_SAMPLES; ++i) {
    vec4 q = u_viewToLight * vec4(start + ray * ((float(i) + 0.5) * dz), 1.0);
    vec3 p = q.xyz / q.w * 0.5 + 0.5;
    float visibility = 1.0;
    if (all(greaterThanEqual(p, vec3(0.0))) && all(lessThan(p, vec3(1.0)))) {
      ivec2 cell = ivec2(p.xy * vec2(textureSize(u_shadow, 0)));
      if (p.z - u_bias > texelFetch(u_shadow, cell, 0).r) visibility -= u_strength;
    }
    sum += weight * visibility;
    weight *= attenuation;
  }
  o_color = vec4(sum * u_color, log2(1.0 + z));
}`;

/** Joint bilateral upsampling. Retain HDR alpha and reject disjoint surfaces. */
export const SHAFT_BLEND_GLSL = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_hdr;
uniform highp sampler2D u_depth;
uniform highp sampler2D u_shafts;
uniform float u_far;
out vec4 o_color;
void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec4 scene = texelFetch(u_hdr, pixel, 0);
  float z = log2(1.0 + min(texelFetch(u_depth, pixel, 0).r, u_far));
  ivec2 size = textureSize(u_shafts, 0);
  vec2 shaftScale = vec2(size) / vec2(textureSize(u_hdr, 0));
  vec2 center = gl_FragCoord.xy * shaftScale;
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int y = -1; y <= 1; ++y) for (int x = -1; x <= 1; ++x) {
    ivec2 cell = clamp(ivec2(center) + ivec2(x, y), ivec2(0), size - 1);
    vec4 shaft = texelFetch(u_shafts, cell, 0);
    vec2 d = vec2(cell) + 0.5 - center;
    float weight = exp(-dot(d, d) - 24.0 * abs(shaft.a - z));
    sum += weight * shaft.rgb;
    total += weight;
  }
  o_color = vec4(scene.rgb + sum / max(total, 0.0001), scene.a);
}`;
