/**
 * Display stages that run on the native WebGPU depth-of-field chain: the v2
 * graph's chromatic aberration (radial 3-tap on working HDR, `CA_PASS_GLSL`),
 * S10b vignette (`DISPLAY_GRADE_*`, without a LUT) and S12 finalize (film
 * grain plus the triangular dither, `FINALIZE_*`). The math mirrors the WebGL2
 * v2 stages so a WebGPU frame matches the default backend.
 *
 * Bind convention is the device's sampled fullscreen pass: binding 0 is a
 * vec4 uniform array, binding 1 the linear sampler, binding 2 the source.
 */

import { POST_COMMON_WGSL } from "../post/shaders/common.wgsl.js";

export * from "./NativeDofDisplayPlan.js";

/** `params.x` = intensity. Same radial 3-tap as `CA_PASS_GLSL`. */
export const NATIVE_DOF_CA_WGSL = /* wgsl */ `
@group(0) @binding(0) var<uniform> params: vec4<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var source: texture_2d<f32>;
@fragment fn fs_dof_ca(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let centre = uv - vec2<f32>(0.5);
  let dir = centre * dot(centre, centre) * params.x;
  let c = textureSampleLevel(source, linearSampler, uv, 0.0);
  return vec4<f32>(textureSampleLevel(source, linearSampler, uv - dir, 0.0).r, c.g,
    textureSampleLevel(source, linearSampler, uv + dir, 0.0).b, c.a);
}`;

/**
 * params[0] = (intensity, smoothness, roundness, 0), params[1] = (color, 0),
 * params[2] = (width, height, 0, 0). Same shape as the S10b vignette.
 */
export const NATIVE_DOF_VIGNETTE_WGSL = /* wgsl */ `
@group(0) @binding(0) var<uniform> params: array<vec4<f32>, 3>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var source: texture_2d<f32>;
@fragment fn fs_dof_vignette(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let c = textureSampleLevel(source, linearSampler, uv, 0.0);
  var disp = c.rgb;
  let v = params[0];
  if (v.x > 0.0) {
    var p = (uv - vec2<f32>(0.5)) * 2.0;
    p.x = p.x * (params[2].x / params[2].y) * v.z;
    let len = length(p) * v.x;
    disp = disp * mix(vec3<f32>(1.0), params[1].xyz, pow(clamp(len, 0.0, 1.0), 1.5 + 0.25 * max(v.y, 0.0)));
  }
  return vec4<f32>(disp, c.a);
}`;

/** params = (frame, or -1 - frame without the output dither, grainIntensity, grainSize, grainLuminanceResponse). Same as S12 without RCAS. */
export const NATIVE_DOF_FINALIZE_WGSL = /* wgsl */ `
@group(0) @binding(0) var<uniform> params: vec4<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var source: texture_2d<f32>;
${POST_COMMON_WGSL}
@fragment fn fs_dof_finalize(@location(0) uv: vec2<f32>, @builtin(position) frag_coord: vec4<f32>) -> @location(0) vec4<f32> {
  let c = textureSampleLevel(source, linearSampler, uv, 0.0);
  var disp = c.rgb;
  let luma = dot(disp, vec3<f32>(0.2126, 0.7152, 0.0722));
  let seed = vec2<u32>(frag_coord.xy * params.z) + vec2<u32>(u32(select(params.x, -1.0 - params.x, params.x < 0.0)) * 747796405u);
  let rnd = vec2<f32>(pcg2d(seed)) / 4294967296.0;
  disp = disp + vec3<f32>((rnd.x - 0.5) * params.y * mix(1.0, 1.0 - luma, params.w));
  if (params.x >= 0.0) { disp = disp + vec3<f32>(triangular_dither(frag_coord.xy, params.x)); }
  return vec4<f32>(clamp(disp, vec3<f32>(0.0), vec3<f32>(1.0)), c.a);
}`;
