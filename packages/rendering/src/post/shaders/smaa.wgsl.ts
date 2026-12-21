/**
 * Native-GPU counterpart to Aura3D's three-stage morphological antialiaser.
 * It uses the same edge/run/triangle-coverage rules and generated lookup
 * textures as the WebGL2 implementation, with the existing binding layout.
 */

export const SMAA_EDGES_WGSL = /* wgsl */ `struct SmaaEdgesParams {
  resolution: vec2<f32>,
  _pad: vec2<f32>,
};
@group(0) @binding(0) var<uniform> u_params: SmaaEdgesParams;
@group(0) @binding(1) var u_color_tex: texture_2d<f32>;
@group(0) @binding(2) var u_color_smp: sampler;

fn a3d_color_difference(a: vec4<f32>, b: vec4<f32>) -> f32 {
  if (u_params._pad.x == 2.0) { return abs(a.a - b.a); }
  if (u_params._pad.x == 1.0) { return abs(dot(a.rgb * a.a - b.rgb * b.a, vec3f(0.2126, 0.7152, 0.0722))); }
  let d = abs(a - b);
  return max(max(d.r, d.g), max(d.b, d.a));
}

@fragment
fn fs_smaa_edges(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let center = textureSampleLevel(u_color_tex, u_color_smp, uv, 0.0);
  let dx = vec2<f32>(u_params.resolution.x, 0.0);
  let dy = vec2<f32>(0.0, u_params.resolution.y);
  let left = a3d_color_difference(center, textureSampleLevel(u_color_tex, u_color_smp, uv - dx, 0.0));
  let right = a3d_color_difference(center, textureSampleLevel(u_color_tex, u_color_smp, uv + dx, 0.0));
  let down = a3d_color_difference(center, textureSampleLevel(u_color_tex, u_color_smp, uv - dy, 0.0));
  let up = a3d_color_difference(center, textureSampleLevel(u_color_tex, u_color_smp, uv + dy, 0.0));
  let local_max = max(max(left, right), max(down, up));
  let contrast = vec2<f32>(left, down);
  let strength = smoothstep(vec2<f32>(0.04), vec2<f32>(0.10), contrast)
    * step(vec2<f32>(local_max * 0.35), contrast);
  return vec4<f32>(strength, 0.0, 1.0);
}
`;

export const SMAA_WEIGHTS_WGSL = /* wgsl */ `struct SmaaWeightsParams {
  resolution: vec2<f32>,
  _pad: vec2<f32>,
};
@group(0) @binding(0) var<uniform> u_params: SmaaWeightsParams;
@group(0) @binding(1) var u_edges_tex: texture_2d<f32>;
@group(0) @binding(2) var u_edges_smp: sampler;
@group(0) @binding(3) var u_area_tex: texture_2d<f32>;
@group(0) @binding(4) var u_area_smp: sampler;
@group(0) @binding(5) var u_search_tex: texture_2d<f32>;
@group(0) @binding(6) var u_search_smp: sampler;

const A3D_MAX_EDGE_RUN: i32 = 32;
fn a3d_edge(uv: vec2<f32>, vertical: bool) -> f32 {
  if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0))) { return 0.0; }
  let edge = textureSampleLevel(u_edges_tex, u_edges_smp, uv, 0.0).rg;
  return select(edge.g, edge.r, vertical);
}

// The stair step at one end of a run: 1.0 when the crossing edge lies on this pixel's side of the run, 2.0 when it
// lies on the side of the neighbour across the edge. 0.0 when there is none, one on both sides, or the crossing
// edge goes on for a second pixel: that is a corner of a shape, which stays sharp, and not a step of a slanted edge.
fn a3d_crossing(end_uv: vec2<f32>, toward_neighbour: vec2<f32>, vertical: bool) -> f32 {
  let own = a3d_edge(end_uv, !vertical);
  let other = a3d_edge(end_uv + toward_neighbour, !vertical);
  if (own > 0.0 && other <= 0.0) { return select(1.0, 0.0, a3d_edge(end_uv - toward_neighbour, !vertical) > 0.0); }
  if (other > 0.0 && own <= 0.0) { return select(2.0, 0.0, a3d_edge(end_uv + 2.0 * toward_neighbour, !vertical) > 0.0); }
  return 0.0;
}

// x: how much this pixel takes from the neighbour across the edge. y: how much that neighbour takes from this pixel.
fn a3d_edge_weights(uv: vec2<f32>, vertical: bool) -> vec2<f32> {
  let strength = a3d_edge(uv, vertical);
  // Sampled before the early return so both lookup textures stay statically used in every path.
  let area_zero = textureSampleLevel(u_area_tex, u_area_smp, vec2<f32>(0.5 / 81.0, 0.5), 0.0).r;
  let search_zero = textureSampleLevel(u_search_tex, u_search_smp, vec2<f32>(0.5 / 256.0, 0.5), 0.0).r;
  if (strength <= 0.0) { return vec2<f32>(0.0 * (area_zero + search_zero)); }
  let tangent = select(vec2<f32>(u_params.resolution.x, 0.0),
                       vec2<f32>(0.0, u_params.resolution.y), vertical);
  let toward_neighbour = select(vec2<f32>(0.0, -u_params.resolution.y),
                                vec2<f32>(-u_params.resolution.x, 0.0), vertical);
  var negative: i32 = 0;
  var positive: i32 = 0;
  for (var i: i32 = 1; i <= A3D_MAX_EDGE_RUN; i = i + 1) {
    if (a3d_edge(uv - tangent * f32(i), vertical) <= 0.0) { break; }
    negative = i;
  }
  for (var i: i32 = 1; i <= A3D_MAX_EDGE_RUN; i = i + 1) {
    if (a3d_edge(uv + tangent * f32(i), vertical) <= 0.0) { break; }
    positive = i;
  }
  if (negative == A3D_MAX_EDGE_RUN && positive == A3D_MAX_EDGE_RUN) { return vec2<f32>(0.0); }
  let index = f32(negative + 9 * positive);
  // (2 * min(negative, positive) + 1) / run length.
  let area = select(textureSampleLevel(u_area_tex, u_area_smp, vec2<f32>((index + 0.5) / 81.0, 0.5), 0.0).r, f32(2 * min(negative, positive) + 1) / f32(negative + positive + 1), max(negative, positive) > 8);
  let response = textureSampleLevel(u_search_tex, u_search_smp, vec2<f32>((strength * 255.0 + 0.5) / 256.0, 0.5), 0.0).r;
  // An end further than the search range is not seen, so its step is not known.
  var negative_end: f32 = 0.0;
  var positive_end: f32 = 0.0;
  if (negative < A3D_MAX_EDGE_RUN) { negative_end = a3d_crossing(uv - tangent * f32(negative), toward_neighbour, vertical); }
  if (positive < A3D_MAX_EDGE_RUN) { positive_end = a3d_crossing(uv + tangent * f32(positive + 1), toward_neighbour, vertical); }
  var weights = vec2<f32>(0.0);
  if (negative == positive) {
    // The middle pixel of a run: the boundary changes side inside it, leaving a small triangle per stepped end.
    let corner = 0.125 / f32(negative + positive + 1);
    weights = corner * vec2<f32>(
      select(0.0, 1.0, negative_end == 1.0) + select(0.0, 1.0, positive_end == 1.0),
      select(0.0, 1.0, negative_end == 2.0) + select(0.0, 1.0, positive_end == 2.0));
  } else {
    let near_end = select(positive_end, negative_end, negative < positive);
    let coverage = 0.5 * (1.0 - area);
    if (near_end == 1.0) { weights.x = coverage; }
    else if (near_end == 2.0) { weights.y = coverage; }
  }
  return weights * response;
}

@fragment
fn fs_smaa_weights(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  // Red and green: what this pixel takes from its left and lower neighbour. Blue and alpha: what they take from it.
  let left_edge = a3d_edge_weights(uv, true);
  let lower_edge = a3d_edge_weights(uv, false);
  return vec4<f32>(left_edge.x, lower_edge.x, left_edge.y, lower_edge.y);
}
`;

export const SMAA_BLEND_WGSL = /* wgsl */ `struct SmaaBlendParams {
  resolution: vec2<f32>,
  // effects.antiAlias({ intensity }): scales every blend weight; 1 is the full filter.
  intensity: f32,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> u_params: SmaaBlendParams;
@group(0) @binding(1) var u_weights_tex: texture_2d<f32>;
@group(0) @binding(2) var u_weights_smp: sampler;
@group(0) @binding(3) var u_color_tex: texture_2d<f32>;
@group(0) @binding(4) var u_color_smp: sampler;

fn a3d_to_linear(c: vec3<f32>) -> vec3<f32> {
  return mix(c / 12.92, pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4)),
             step(vec3<f32>(0.04045), c));
}
fn a3d_to_display(input: vec3<f32>) -> vec3<f32> {
  let c = max(input, vec3<f32>(0.0));
  return mix(12.92 * c, 1.055 * pow(c, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055),
             step(vec3<f32>(0.0031308), c));
}

fn a3d_premultiplied_linear(other: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(a3d_to_linear(other.rgb) * other.a, other.a);
}

@fragment
fn fs_smaa_blend(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let center = textureSampleLevel(u_color_tex, u_color_smp, uv, 0.0);
  let dx = vec2<f32>(u_params.resolution.x, 0.0);
  let dy = vec2<f32>(0.0, u_params.resolution.y);
  let here = textureSampleLevel(u_weights_tex, u_weights_smp, uv, 0.0);
  let left = here.r;
  let down = here.g;
  // The right and upper neighbours own the edges on those sides; they store what this pixel takes from them.
  let right = select(0.0, textureSampleLevel(u_weights_tex, u_weights_smp, uv + dx, 0.0).b, uv.x + dx.x < 1.0);
  let up = select(0.0, textureSampleLevel(u_weights_tex, u_weights_smp, uv + dy, 0.0).a, uv.y + dy.y < 1.0);
  let sum = (left + right + down + up) * u_params.intensity;
  if (sum <= 0.0) { return center; }
  let scale = u_params.intensity / max(sum, 1.0);
  let total = min(sum, 1.0);
  // RGB is straight alpha on input/output. Mix associated linear light so hidden colours in transparent texels
  // cannot bleed into edges.
  var premultiplied = vec4<f32>(a3d_to_linear(center.rgb) * center.a, center.a) * (1.0 - total);
  premultiplied += a3d_premultiplied_linear(textureSampleLevel(u_color_tex, u_color_smp, uv - dx, 0.0)) * (left * scale);
  premultiplied += a3d_premultiplied_linear(textureSampleLevel(u_color_tex, u_color_smp, uv + dx, 0.0)) * (right * scale);
  premultiplied += a3d_premultiplied_linear(textureSampleLevel(u_color_tex, u_color_smp, uv - dy, 0.0)) * (down * scale);
  premultiplied += a3d_premultiplied_linear(textureSampleLevel(u_color_tex, u_color_smp, uv + dy, 0.0)) * (up * scale);
  if (premultiplied.a <= 1e-8) { return vec4<f32>(0.0); }
  return vec4<f32>(a3d_to_display(premultiplied.rgb / premultiplied.a), premultiplied.a);
}
`;
