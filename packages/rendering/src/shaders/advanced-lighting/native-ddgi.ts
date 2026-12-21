/**
 * GLSL sampling of a packed DDGI atlas (`DDGIProbeField.renderData()`): world position and normal in, linear
 * irradiance out (alpha 1 inside the probe box and up to one probe spacing outside it, fading to 0 over the next spacing). Trilinear over
 * the 8 enclosing probes with the smooth backface term and Chebyshev visibility, as `DDGIVolume.sampleIrradiance`.
 * `origin` = (origin.xyz, normalBias), `spacing` = (spacing.xyz, 0), `counts` = (nx, ny, nz, irradianceOct),
 * `config` = (visibilityOct, irradianceAtlasHeight, chebyshevBias, 0).
 */
export const DDGI_SAMPLE_GLSL = /* glsl */ `
vec4 a3dDdgiFetchBilinear(sampler2D atlas, vec2 texel) {
  vec2 p = texel - 0.5;
  ivec2 i = ivec2(floor(p));
  vec2 f = p - vec2(i);
  vec4 a = texelFetch(atlas, i, 0), b = texelFetch(atlas, i + ivec2(1, 0), 0);
  vec4 c = texelFetch(atlas, i + ivec2(0, 1), 0), d = texelFetch(atlas, i + ivec2(1, 1), 0);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
vec2 a3dDdgiOctEncode(vec3 n) {
  vec3 a = n / (abs(n.x) + abs(n.y) + abs(n.z));
  vec2 e = a.xy;
  if (a.z < 0.0) e = (1.0 - abs(e.yx)) * vec2(e.x >= 0.0 ? 1.0 : -1.0, e.y >= 0.0 ? 1.0 : -1.0);
  return e * 0.5 + 0.5;
}
vec4 a3dDdgiIrradiance(sampler2D atlas, vec3 world, vec3 normal, vec4 origin, vec4 spacing, vec4 counts, vec4 config) {
  float len2 = dot(normal, normal);
  if (!(len2 > 1e-20)) return vec4(0.0);
  vec3 n = normal * inversesqrt(len2);
  ivec3 count = ivec3(counts.xyz);
  vec3 boxMax = origin.xyz + spacing.xyz * vec3(count - 1);
  vec3 outside = max(max(origin.xyz - world, world - boxMax), vec3(0.0)) / max(spacing.xyz, vec3(1e-4));
  float influence = clamp(2.0 - max(outside.x, max(outside.y, outside.z)), 0.0, 1.0);
  if (influence <= 0.0) return vec4(0.0);
  vec3 biased = world + n * origin.w;
  vec3 g = clamp((biased - origin.xyz) / spacing.xyz, vec3(0.0), vec3(count - 1));
  ivec3 base = min(ivec3(floor(g)), count - 1);
  vec3 alpha = clamp(g - vec3(base), 0.0, 1.0);
  int irrOct = int(counts.w), visOct = int(config.x);
  int irrTile = irrOct + 2, visTile = visOct + 2;
  vec3 sum = vec3(0.0);
  float weightSum = 0.0;
  for (int i = 0; i < 8; i += 1) {
    ivec3 offset = ivec3(i & 1, (i >> 1) & 1, (i >> 2) & 1);
    ivec3 probe = min(base + offset, count - 1);
    vec3 probePos = origin.xyz + vec3(probe) * spacing.xyz;
    vec3 toProbe = probePos - biased;
    float dist = length(toProbe);
    vec3 dir = dist > 1e-6 ? toProbe / dist : n;
    float wrap = (dot(dir, n) + 1.0) * 0.5;
    float weight = wrap * wrap + 0.2;
    ivec2 tile = ivec2(probe.x + probe.z * count.x, probe.y);
    vec2 visUv = a3dDdgiOctEncode(-dir) * float(visOct) + 1.0;
    vec2 moments = a3dDdgiFetchBilinear(atlas, vec2(tile * visTile) + visUv + vec2(0.0, config.y)).rg;
    float chebyshev = 1.0;
    if (dist > moments.x) {
      float variance = max(moments.y - moments.x * moments.x, config.z);
      float delta = dist - moments.x;
      chebyshev = max(variance / (variance + delta * delta), 0.0);
      chebyshev = max(chebyshev * chebyshev * chebyshev, 0.0);
    }
    weight *= max(chebyshev, 0.05);
    vec3 tri = mix(vec3(1.0) - alpha, alpha, vec3(offset));
    weight *= tri.x * tri.y * tri.z;
    vec2 irrUv = a3dDdgiOctEncode(n) * float(irrOct) + 1.0;
    vec4 irr = a3dDdgiFetchBilinear(atlas, vec2(tile * irrTile) + irrUv);
    float probeActive = texelFetch(atlas, tile * irrTile + ivec2(1), 0).a;
    weight = max(weight, 1e-6) * probeActive;
    sum += irr.rgb * weight;
    weightSum += weight;
  }
  if (weightSum <= 1e-6) return vec4(0.0);
  vec3 e = sum / weightSum;
  return vec4(e * e, influence);
}
`;

/** WGSL twin of `DDGI_SAMPLE_GLSL`; the atlas is an unfilterable float texture read with `textureLoad`. */
export const DDGI_SAMPLE_WGSL = /* wgsl */ `
fn a3dDdgiFetchBilinear(atlas: texture_2d<f32>, texel: vec2f) -> vec4f {
  let p = texel - vec2f(0.5);
  let i = vec2i(floor(p));
  let f = p - vec2f(i);
  let a = textureLoad(atlas, i, 0);
  let b = textureLoad(atlas, i + vec2i(1, 0), 0);
  let c = textureLoad(atlas, i + vec2i(0, 1), 0);
  let d = textureLoad(atlas, i + vec2i(1, 1), 0);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
fn a3dDdgiOctEncode(n: vec3f) -> vec2f {
  let a = n / (abs(n.x) + abs(n.y) + abs(n.z));
  var e = a.xy;
  if (a.z < 0.0) {
    e = (vec2f(1.0) - abs(e.yx)) * vec2f(select(-1.0, 1.0, e.x >= 0.0), select(-1.0, 1.0, e.y >= 0.0));
  }
  return e * 0.5 + vec2f(0.5);
}
fn a3dDdgiIrradiance(atlas: texture_2d<f32>, world: vec3f, normal: vec3f, origin: vec4f, spacing: vec4f, counts: vec4f, config: vec4f) -> vec4f {
  let len2 = dot(normal, normal);
  if (!(len2 > 1e-20)) { return vec4f(0.0); }
  let n = normal * inverseSqrt(len2);
  let count = vec3i(counts.xyz);
  let boxMax = origin.xyz + spacing.xyz * vec3f(count - vec3i(1));
  let outside = max(max(origin.xyz - world, world - boxMax), vec3f(0.0)) / max(spacing.xyz, vec3f(1e-4));
  let influence = clamp(2.0 - max(outside.x, max(outside.y, outside.z)), 0.0, 1.0);
  if (influence <= 0.0) { return vec4f(0.0); }
  let biased = world + n * origin.w;
  let g = clamp((biased - origin.xyz) / spacing.xyz, vec3f(0.0), vec3f(count - vec3i(1)));
  let base = min(vec3i(floor(g)), count - vec3i(1));
  let alpha = clamp(g - vec3f(base), vec3f(0.0), vec3f(1.0));
  let irrOct = i32(counts.w);
  let visOct = i32(config.x);
  let irrTile = irrOct + 2;
  let visTile = visOct + 2;
  var sum = vec3f(0.0);
  var weightSum = 0.0;
  for (var i = 0; i < 8; i += 1) {
    let offset = vec3i(i & 1, (i >> 1u) & 1, (i >> 2u) & 1);
    let probe = min(base + offset, count - vec3i(1));
    let probePos = origin.xyz + vec3f(probe) * spacing.xyz;
    let toProbe = probePos - biased;
    let dist = length(toProbe);
    let dir = select(n, toProbe / dist, dist > 1e-6);
    let wrap = (dot(dir, n) + 1.0) * 0.5;
    var weight = wrap * wrap + 0.2;
    let tile = vec2i(probe.x + probe.z * count.x, probe.y);
    let visUv = a3dDdgiOctEncode(-dir) * f32(visOct) + vec2f(1.0);
    let moments = a3dDdgiFetchBilinear(atlas, vec2f(tile * visTile) + visUv + vec2f(0.0, config.y)).rg;
    var chebyshev = 1.0;
    if (dist > moments.x) {
      let variance = max(moments.y - moments.x * moments.x, config.z);
      let delta = dist - moments.x;
      chebyshev = max(variance / (variance + delta * delta), 0.0);
      chebyshev = max(chebyshev * chebyshev * chebyshev, 0.0);
    }
    weight = weight * max(chebyshev, 0.05);
    let tri = mix(vec3f(1.0) - alpha, alpha, vec3f(offset));
    weight = weight * tri.x * tri.y * tri.z;
    let irrUv = a3dDdgiOctEncode(n) * f32(irrOct) + vec2f(1.0);
    let irr = a3dDdgiFetchBilinear(atlas, vec2f(tile * irrTile) + irrUv);
    let probeActive = textureLoad(atlas, tile * irrTile + vec2i(1), 0).a;
    weight = max(weight, 1e-6) * probeActive;
    sum += irr.rgb * weight;
    weightSum += weight;
  }
  if (weightSum <= 1e-6) { return vec4f(0.0); }
  let e = sum / weightSum;
  return vec4f(e * e, influence);
}
`;
