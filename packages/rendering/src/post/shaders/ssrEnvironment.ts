/**
 * One pair per miss. For a GGX prefilter around the mirror direction R,
 * the reflected-direction PDF is D(H)/4 (V=N=R). A second direction is
 * drawn from the environment luminance table, uniform in each solid angle.
 * One sample per technique means the balance weight is p / (p + q).
 */
export const SSR_ENV_GLSL = /* glsl */ `
uniform highp sampler2D u_ssrEnv;
const float TAU = 6.28318530718;
ivec2 envPixel(vec3 d, ivec2 size) {
  float lon = abs(d.z) + abs(d.x) > 0.0 ? atan(d.z, d.x) : 0.0;
  vec2 uv = vec2(lon / TAU + 0.5, acos(clamp(d.y, -1.0, 1.0)) * 2.0 / TAU);
  return min(ivec2(uv * vec2(size)), size - 1);
}
vec3 envTerm(ivec2 at, ivec2 size, float cosine, float a2) {
  vec4 texel = texelFetch(u_ssrEnv, at, 0);
  float den = 0.5 * ((1.0 - cosine) + a2 * (1.0 + cosine));
  float p = a2 / (2.0 * TAU * den * den);
  float stepY = 0.5 * TAU / float(size.y);
  float area = TAU / float(size.x) * 2.0 * sin((float(at.y) + 0.5) * stepY) * sin(stepY * 0.5);
  float q = texel.a / (16384.0 * area);
  return texel.rgb * (p / (p + q));
}
vec3 envMiss(vec3 axis, float roughness, vec2 pixel) {
  ivec2 size = textureSize(u_ssrEnv, 0) / ivec2(1, 2);
  if (roughness < 0.01) return texelFetch(u_ssrEnv, envPixel(axis, size), 0).rgb;
  uvec4 h = uvec4(uint(pixel.x) + 65536u * uint(pixel.y)) + uvec4(2654435769u, 1013904242u, 3668340011u, 2027808484u);
  h = ((h >> uvec4(16u)) ^ h) * 2146121005u;
  h = ((h >> uvec4(15u)) ^ h) * 2221713035u;
  vec4 xi = vec4(((h >> uvec4(16u)) ^ h) >> uvec4(8u)) / 16777216.0;
  float a2 = pow(roughness, 4.0);
  float t = a2 * xi.x / (1.0 - xi.x + a2 * xi.x);
  vec3 tangent = normalize(cross(abs(axis.z) < 0.99 ? vec3(0,0,1) : vec3(0,1,0), axis));
  vec3 dir = (1.0 - 2.0*t) * axis + 2.0 * sqrt(t * (1.0 - t))
      * (cos(TAU * xi.y) * tangent + sin(TAU * xi.y) * cross(axis, tangent));
  vec3 brdf = envTerm(envPixel(dir, size), size, 1.0 - 2.0 * t, a2);
  float index = xi.z * float(size.x * size.y);
  ivec2 at = ivec2(int(index) % size.x, int(index) / size.x);
  vec4 table = texelFetch(u_ssrEnv, at + ivec2(0, size.y), 0);
  if (xi.w >= table.x + table.w / 2048.0) at = ivec2(table.yz);
  float phi = TAU * ((float(at.x) + xi.x) / float(size.x) - 0.5);
  float dy = 0.5 * TAU / float(size.y);
  float y = mix(cos(float(at.y) * dy), cos(float(at.y + 1) * dy), xi.y);
  float radius = sqrt(max(0.0, 1.0 - y*y));
  vec3 light = vec3(radius * cos(phi), y, radius * sin(phi));
  return brdf + envTerm(at, size, clamp(dot(axis, light), -1.0, 1.0), a2);
}
`;

export const SSR_ENV_WGSL = /* wgsl */ `
const TAU = 6.28318530718;
fn envPixel(d: vec3f, size: vec2i) -> vec2i {
  var lon = 0.0;
  if (abs(d.z) + abs(d.x) > 0.0) { lon = atan2(d.z, d.x); }
  let uv = vec2f(lon / TAU + 0.5, acos(clamp(d.y, -1.0, 1.0)) * 2.0 / TAU);
  return min(vec2i(uv * vec2f(size)), size - vec2i(1));
}
fn envTerm(at: vec2i, size: vec2i, cosine: f32, a2: f32) -> vec3f {
  let texel = textureLoad(u_ssrEnv, at, 0);
  let den = 0.5 * ((1.0 - cosine) + a2 * (1.0 + cosine));
  let p = a2 / (2.0 * TAU * den * den);
  let stepY = 0.5 * TAU / f32(size.y);
  let area = TAU / f32(size.x) * 2.0 * sin((f32(at.y) + 0.5) * stepY) * sin(stepY * 0.5);
  let q = texel.a / (16384.0 * area);
  return texel.rgb * (p / (p + q));
}
fn envMiss(axis: vec3f, roughness: f32, pixel: vec2f) -> vec3f {
  let size = vec2i(textureDimensions(u_ssrEnv)) / vec2i(1, 2);
  if (roughness < 0.01) { return textureLoad(u_ssrEnv, envPixel(axis, size), 0).rgb; }
  var h = vec4u(u32(pixel.x) + 65536u * u32(pixel.y)) + vec4u(2654435769u, 1013904242u, 3668340011u, 2027808484u);
  h = ((h >> vec4u(16u)) ^ h) * 2146121005u;
  h = ((h >> vec4u(15u)) ^ h) * 2221713035u;
  let xi = vec4f(((h >> vec4u(16u)) ^ h) >> vec4u(8u)) / 16777216.0;
  let a2 = pow(roughness, 4.0);
  let t = a2 * xi.x / (1.0 - xi.x + a2 * xi.x);
  let tangent = normalize(cross(select(vec3f(0,1,0), vec3f(0,0,1), abs(axis.z) < 0.99), axis));
  let dir = (1.0 - 2.0*t) * axis + 2.0 * sqrt(t * (1.0 - t))
      * (cos(TAU * xi.y) * tangent + sin(TAU * xi.y) * cross(axis, tangent));
  let brdf = envTerm(envPixel(dir, size), size, 1.0 - 2.0 * t, a2);
  let index = xi.z * f32(size.x * size.y);
  var at = vec2i(i32(index) % size.x, i32(index) / size.x);
  let table = textureLoad(u_ssrEnv, at + vec2i(0, size.y), 0);
  if (xi.w >= table.x + table.w / 2048.0) { at = vec2i(table.yz); }
  let phi = TAU * ((f32(at.x) + xi.x) / f32(size.x) - 0.5);
  let dy = 0.5 * TAU / f32(size.y);
  let y = mix(cos(f32(at.y) * dy), cos(f32(at.y + 1) * dy), xi.y);
  let radius = sqrt(max(0.0, 1.0 - y*y));
  let light = vec3f(radius * cos(phi), y, radius * sin(phi));
  return brdf + envTerm(at, size, clamp(dot(axis, light), -1.0, 1.0), a2);
}
`;
