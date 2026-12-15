/** Native WebGPU twin of the ordered display effects. Bind caller-owned textures at 0..2 and 5..6. */
export const NATIVE_EFFECT_WGSL = /* wgsl */ `
struct Params {
  resolution: vec2<f32>, kind: u32, size: f32,
  angle: f32, strength: f32, intensity: f32, seed: f32,
  frame: f32, progress: f32, decay: f32, hasHistory: u32,
  hasMask: u32, invertMask: u32, maskOpacity: f32, _pad: f32,
  screen: vec4<f32>, angles: vec4<f32>, ink: vec4<f32>,
};
@group(0) @binding(0) var colorTex: texture_2d<f32>;
@group(0) @binding(1) var auxTex: texture_2d<f32>;
@group(0) @binding(2) var maskTex: texture_2d<f32>;
@group(0) @binding(3) var linearSampler: sampler;
@group(0) @binding(4) var<uniform> params: Params;
@group(0) @binding(5) var fromTex: texture_2d<f32>;
@group(0) @binding(6) var revealTex: texture_2d<f32>;
fn bounded(uv: vec2<f32>) -> vec2<f32> {
  let halfPixel = 0.5 / params.resolution;
  return clamp(uv, halfPixel, vec2<f32>(1.0) - halfPixel);
}
fn random1(x: f32) -> f32 { return fract(sin(x * 12.9898 + params.seed * 78.233) * 43758.5453); }
fn screenCell(p: vec2<f32>, a: f32) -> vec2<f32> {
  let c = cos(a); let s = sin(a);
  let q = vec2<f32>(c * p.x - s * p.y, s * p.x + c * p.y) * params.screen.z / params.size;
  let key = dot(floor(q), vec2<f32>(31.0, 107.0));
  return fract(q) - 0.5 + (vec2<f32>(random1(key), random1(key + 13.0)) - 0.5) * params.ink.y;
}
fn inkMask(p: vec2<f32>, a: f32, value: f32) -> f32 {
  let cell = abs(screenCell(p, a));
  var d = length(cell);
  if (params.ink.x == 1.0) { d = length(cell * vec2<f32>(0.75, 1.5)); }
  if (params.ink.x == 2.0) { d = cell.y; }
  if (params.ink.x == 3.0) { d = max(cell.x, cell.y); }
  if (params.ink.x == 4.0) { d = cell.x + cell.y; }
  let radius = 0.5 * sqrt(clamp(1.0 - value, 0.0, 1.0));
  return smoothstep(radius - 0.04, radius + 0.04, d);
}
@fragment fn nativeEffect(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let original = textureSample(colorTex, linearSampler, uv);
  var result = original;
  if (params.kind == 1u) {
    let p = (floor(uv * params.resolution / params.size) + 0.5) * params.size;
    result = textureSample(colorTex, linearSampler, bounded(p / params.resolution));
  } else if (params.kind == 2u || params.kind == 3u) {
    let p = (uv - params.screen.xy) * params.resolution;
    let luma = dot(original.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    var dots = original.rgb * inkMask(p, params.angle, luma);
    if (params.kind == 2u) {
      var base = original.rgb;
      if (params.angles.w > 0.5) { base = vec3<f32>(luma); }
      dots = vec3<f32>(inkMask(p, params.angles.x, base.r), inkMask(p, params.angles.y, base.g), inkMask(p, params.angles.z, base.b));
      if (params.ink.z == 1.0) { dots = min(vec3<f32>(1.0), original.rgb + dots); }
      if (params.ink.z == 2.0) { dots = original.rgb * dots; }
      if (params.ink.z == 3.0) { dots = max(original.rgb, dots); }
      if (params.ink.z == 4.0) { dots = min(original.rgb, dots); }
    } else if (params.screen.w > 0.5) {
      let cell = screenCell(p, params.angle);
      dots = vec3<f32>(clamp(luma + 0.5 * cos(cell.x * 6.2831853) * cos(cell.y * 6.2831853), 0.0, 1.0));
    }
    result = vec4<f32>(mix(original.rgb, dots, params.strength), original.a);
  } else if (params.kind == 4u && params.screen.x > 0.5 && params.intensity > 0.0) {
    let row = floor(uv.y * 32.0);
    let n = random1(row + floor(params.frame * 0.25) * 37.0);
    var shift = vec2<f32>((n - 0.5) * step(0.7, n), 0.0);
    if (params.screen.y > 0.5) { shift = textureSample(auxTex, linearSampler, uv).rg - 0.5; }
    let pos = uv + shift * (0.16 * params.intensity);
    let delta = vec2<f32>(params.screen.z * params.intensity / params.resolution.x, 0.0);
    let red = textureSample(colorTex, linearSampler, bounded(pos + delta)).r;
    let green = textureSample(colorTex, linearSampler, bounded(pos)).g;
    let blue = textureSample(colorTex, linearSampler, bounded(pos - delta)).b;
    result = vec4<f32>(red, green, blue, original.a);
  } else if (params.kind == 5u) {
    var t = params.progress;
    if (params.screen.x > 0.5 && t > 0.0 && t < 1.0) {
      let m = textureSampleLevel(revealTex, linearSampler, uv, 0.0).r;
      let h = params.screen.y * 0.5;
      if (h > 0.0) { t = smoothstep(m - h, m + h, t); } else { t = step(m, t); }
    }
    result = mix(textureSample(fromTex, linearSampler, uv), textureSample(auxTex, linearSampler, uv), t);
  } else if (params.kind == 6u) {
    let size = vec2<f32>(textureDimensions(auxTex));
    let ratio = (params.resolution.x * size.y) / (params.resolution.y * size.x);
    let crop = min(vec2<f32>(1.0), vec2<f32>(ratio, 1.0 / ratio));
    let dirt = textureSample(auxTex, linearSampler, (uv - 0.5) * crop + 0.5).rgb;
    let light = original.rgb;
    result = vec4<f32>(original.rgb + dirt * light * params.intensity, original.a);
  } else if (params.kind == 7u && params.hasHistory != 0u) {
    let old = textureSample(auxTex, linearSampler, uv);
    var oldAlpha = old.a * params.decay;
    if (dot(old.rgb, vec3<f32>(0.2126, 0.7152, 0.0722)) + 1e-7 < params.screen.x) { oldAlpha = 0.0; }
    let alpha = max(original.a, oldAlpha);
    let premul = max(original.rgb * original.a, old.rgb * oldAlpha);
    result = vec4<f32>(select(vec3<f32>(0.0), premul / max(alpha, 0.000001), alpha > 0.0), alpha);
  }
  if (params.hasMask != 0u) {
    var m = textureSample(maskTex, linearSampler, uv).r;
    if (params.invertMask != 0u) { m = 1.0 - m; }
    result = mix(original, result, clamp(m * params.maskOpacity, 0.0, 1.0));
  }
  return result;
}`;
