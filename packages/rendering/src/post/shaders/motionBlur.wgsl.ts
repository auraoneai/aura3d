/**
 * PRD-03 §8.8 Phase 7 — S7 motion blur WGSL twins, McGuire 2012 tile
 * reconstruction: per-tile max velocity → 3×3 tile-neighborhood max →
 * per-pixel taps along the neighbor-max direction, weighted by how far the
 * tap's and the pixel's own motion reach (see the GLSL twin). All inputs texelFetch-only.
 */

export const MB_TILE_MAX_WGSL = /* wgsl */ `// MB_TILE_SIZE — pipeline-overridable (authored motionBlur.tileSize, 16 default).
override MB_TILE_SIZE: i32 = 16;

@group(0) @binding(1) var u_velocity_tex: texture_2d<f32>; // dilated velocity (.rg), render res

@fragment
fn fs_mb_tile_max(@builtin(position) frag_coord: vec4<f32>) -> @location(0) vec4<f32> {
  let tile = vec2<i32>(frag_coord.xy);
  let size = vec2<i32>(textureDimensions(u_velocity_tex));
  var best = vec4<f32>(0.0);
  var mag = 0.0;
  for (var y = 0; y < MB_TILE_SIZE; y = y + 1) {
    for (var x = 0; x < MB_TILE_SIZE; x = x + 1) {
      let p = tile * MB_TILE_SIZE + vec2<i32>(x, y);
      if (p.x >= size.x || p.y >= size.y) { continue; }
      let v = textureLoad(u_velocity_tex, p, 0).rg;
      let m = dot(v, v);
      if (m > mag) { mag = m; best = vec4<f32>(v, vec2<f32>(p)); }
    }
  }
  return best;
}
`;

export const MB_NEIGHBOR_WGSL = /* wgsl */ `@group(0) @binding(1) var u_tile_max_tex: texture_2d<f32>;

@fragment
fn fs_mb_neighbor(@builtin(position) frag_coord: vec4<f32>) -> @location(0) vec4<f32> {
  let tile = vec2<i32>(frag_coord.xy);
  let size = vec2<i32>(textureDimensions(u_tile_max_tex));
  var best = vec4<f32>(0.0);
  var mag = 0.0;
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      let v = textureLoad(u_tile_max_tex, clamp(tile + vec2<i32>(x, y), vec2<i32>(0), size - vec2<i32>(1)), 0);
      let m = dot(v.xy, v.xy);
      if (m > mag) { mag = m; best = v; }
    }
  }
  return best;
}
`;

export const MB_RECONSTRUCT_WGSL = /* wgsl */ `struct MbReconstructParams {
  shutter: f32,            // authored shutter · frameTime scale
  max_blur_px: f32,
  samples: i32,            // bounded to [1, 16]
  tile_size: i32,
  frame_index: i32,
  _pad: vec3<f32>,
};

@group(0) @binding(0) var<uniform> u_params: MbReconstructParams;
@group(0) @binding(1) var u_color_tex: texture_2d<f32>;
@group(0) @binding(2) var u_velocity_tex: texture_2d<f32>;     // dilated velocity (.rg)
@group(0) @binding(3) var u_neighbor_tex: texture_2d<f32>;     // 3x3 tile max
@group(0) @binding(4) var u_linear_depth_tex: texture_2d<f32>; // .r = viewZ metres

fn mb_pixels(velocity: vec2<f32>, size: vec2<i32>) -> vec2<f32> {
  let px = clamp(velocity, vec2<f32>(-1e10), vec2<f32>(1e10)) * clamp(u_params.shutter, -1e10, 1e10) * vec2<f32>(size);
  let component = max(abs(px.x), abs(px.y));
  if (component == 0.0) { return vec2<f32>(0.0); }
  let direction = px / component;
  let max_len = clamp(u_params.max_blur_px, 0.0, 2.0 * length(vec2<f32>(size)));
  return direction * min(component, max_len / length(direction));
}
fn mb_cone(d: f32, reach: f32) -> f32 { return clamp(1.0 - d / max(reach, 1e-4), 0.0, 1.0); }
fn mb_cylinder(d: f32, reach: f32) -> f32 { return 1.0 - smoothstep(0.95 * reach, 1.05 * reach + 1e-4, d); }

@fragment
fn fs_mb_reconstruct(@builtin(position) frag_coord: vec4<f32>) -> @location(0) vec4<f32> {
  let size = vec2<i32>(textureDimensions(u_color_tex));
  let pixel = clamp(vec2<i32>(frag_coord.xy), vec2<i32>(0), size - vec2<i32>(1));
  let src = textureLoad(u_color_tex, pixel, 0);
  let depth_size = vec2<i32>(textureDimensions(u_linear_depth_tex));
  let depth_max = depth_size - vec2<i32>(1);
  let depth_scale = vec2<f32>(depth_size) / vec2<f32>(size);
  let depth_pixel = clamp(vec2<i32>((vec2<f32>(pixel) + vec2<f32>(0.5)) * depth_scale), vec2<i32>(0), depth_max);
  let neighbor_max = vec2<i32>(textureDimensions(u_neighbor_tex)) - vec2<i32>(1);
  let tile = clamp(depth_pixel / max(u_params.tile_size, 1), vec2<i32>(0), neighbor_max);
  let neighbor = mb_pixels(textureLoad(u_neighbor_tex, tile, 0).rg, size);
  let blur_length = length(neighbor);
  // One tap per pixel of the blur is enough: a short blur takes fewer than the authored count.
  let samples = min(clamp(u_params.samples, 1, 16), i32(ceil(blur_length)) + 1);
  if (blur_length < 0.5 || samples == 1) { return src; }
  let z_self = textureLoad(u_linear_depth_tex, depth_pixel, 0).r;
  let reach_self = 0.5 * length(mb_pixels(textureLoad(u_velocity_tex, depth_pixel, 0).rg, size));

  var wsum = 1.0 / max(reach_self, 0.5);
  var sum = src * wsum;
  for (var i = 0; i < samples; i = i + 1) {
    let t = (f32(i) + 0.5) / f32(samples) - 0.5;
    let d = blur_length * abs(t);
    // The colour is filtered at the tap's own place; its motion and depth are those of the pixel it lies in.
    let pos = clamp(vec2<f32>(pixel) + neighbor * t, vec2<f32>(0.0), vec2<f32>(size - vec2<i32>(1)));
    let tap_px = vec2<i32>(pos + vec2<f32>(0.5));
    let depth_tap = clamp(vec2<i32>((vec2<f32>(tap_px) + vec2<f32>(0.5)) * depth_scale), vec2<i32>(0), depth_max);
    let reach_tap = 0.5 * length(mb_pixels(textureLoad(u_velocity_tex, depth_tap, 0).rg, size));
    // Neither motion reaches this tap: its weight is zero whatever its depth and colour are.
    if (d >= 1.05 * max(reach_tap, reach_self) + 1e-4) { continue; }
    let ahead = (z_self - textureLoad(u_linear_depth_tex, depth_tap, 0).r) / 0.05;
    let w = clamp(1.0 + ahead, 0.0, 1.0) * mb_cone(d, reach_tap) + clamp(1.0 - ahead, 0.0, 1.0) * mb_cone(d, reach_self)
      + 2.0 * mb_cylinder(d, reach_tap) * mb_cylinder(d, reach_self);
    let base = vec2<i32>(floor(pos));
    let next = min(base + vec2<i32>(1), size - vec2<i32>(1));
    let f = fract(pos);
    var sample_color = mix(mix(textureLoad(u_color_tex, base, 0), textureLoad(u_color_tex, vec2<i32>(next.x, base.y), 0), f.x),
      mix(textureLoad(u_color_tex, vec2<i32>(base.x, next.y), 0), textureLoad(u_color_tex, next, 0), f.x), f.y);
    if (src.a <= 1.0) { sample_color.a = clamp(sample_color.a, 0.0, 1.0); }
    sum = sum + sample_color * w;
    wsum = wsum + w;
  }
  let filtered = sum / wsum;
  // Tagged HDR alpha carries indirect-light metadata rather than opacity.
  if (src.a > 1.0) { return vec4<f32>(filtered.rgb, src.a); }
  return filtered;
}
`;
