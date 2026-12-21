import { motionCoverageCode, type MotionCoverage } from "../renderer/MotionCoverage";
import { ALPHA_HASH_WGSL } from "../program/alphaHash";
import type { NativeShaderStages } from "../RenderDevice";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "./ProjectionClip";

/**
 * WebGPU requires the vertex layout to supply every declared input. `point` builds the reactive-coverage variant for
 * point draws: WebGPU has no point-size raster, so `objectMotionPointQuads` expands each point into a six-vertex quad
 * whose corner rides in location 3 and this stage offsets it by the material point size in pixels (attenuated like
 * the forward point shader when `u_a3dMotionPointMaxScreen` is positive).
 */
export function objectMotionStages(deformed: boolean, instanced: boolean, coverage?: MotionCoverage, point = false): NativeShaderStages {
  const code = motionCoverageCode(coverage, true, instanced);
  const attributes = instanced ? Array.from({ length: 8 }, (_, i) =>
    `, @location(${4 + i}) ${i < 4 ? "a_instanceMatrix" : "a_a3dPrevInstance"}${i % 4}: vec4<f32>`).join("") : "";
  return {
    vertex: `// AURA_RENDERER_OBJECT_MOTION
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
struct Output {
  @builtin(position) position: vec4<f32>,
  @location(0) current: vec4<f32>,
  @location(1) previous: vec4<f32>,
  @location(2) previousView: vec4<f32>,
  @location(3) world: vec3f${code.outputs}
};
@vertex fn main(@location(0) a_position: vec3<f32>${deformed || point ? ", @location(3) a_previousPosition: vec3<f32>" : ""}${attributes}${code.inputs}) -> Output {
  var result: Output;
  if (aura.u_a3dMotionPass > 1.5) {
    result.position = vec4<f32>(a_position.xy, 0.0, 1.0);
    return result;
  }
  var local = aura.u_a3dMotionGeometry * vec4<f32>(a_position, 1.0);
  var prior = aura.u_a3dMotionGeometry * vec4<f32>(${deformed && !point ? "a_previousPosition" : "a_position"}, 1.0);
  ${instanced ? `local = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3) * local;
  prior = mat4x4<f32>(a_a3dPrevInstance0, a_a3dPrevInstance1, a_a3dPrevInstance2, a_a3dPrevInstance3) * prior;` : ""}
  ${code.assign}
  result.world = (aura.u_a3dMotionModel * local).xyz;
  result.current = aura.u_a3dMotionCurrent * local;
  result.previous = aura.u_a3dMotionPrevious * prior;
  result.previousView = aura.u_a3dMotionPreviousView * prior;
  var clip = aura.u_a3dMotionRaster * local;
  ${point ? `if (clip.w > 0.0) {
    var pixels = aura.u_a3dMotionPointSize;
    if (aura.u_a3dMotionPointMaxScreen > 0.0) {
      pixels = min(pixels * 0.5 * aura.u_a3dMotionViewport.y / max(clip.w, 1e-3), aura.u_a3dMotionPointMaxScreen * aura.u_a3dMotionViewport.y);
    }
    pixels = clamp(pixels, 1.0, 256.0);
    let corner = vec2<f32>(a_previousPosition.x - 0.5, 0.5 - a_previousPosition.y);
    clip = vec4<f32>(clip.xy + corner * (vec2<f32>(2.0 * pixels) / aura.u_a3dMotionViewport) * clip.w, clip.zw);
  }` : ""}
  result.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return result;
}`,
    fragment: `// AURA_RENDERER_OBJECT_MOTION
/* @aura3d-bindings */
${ALPHA_HASH_WGSL}
fn motion(current: vec2<f32>, previous: vec2<f32>) -> vec2<f32> {
  return clamp((current - previous) * vec2<f32>(0.5, -0.5), vec2<f32>(-0.25), vec2<f32>(0.25));
}
@fragment fn main(@builtin(position) position: vec4<f32>, @location(0) current: vec4<f32>,
    @location(1) previous: vec4<f32>, @location(2) previousView: vec4<f32>, @location(3) world: vec3f${code.varyings}) -> @location(0) vec4<f32> {
  let invalid = vec4<f32>(0.0, 0.0, 0.0, 3.0e38);
  // Coverage samples its maps with implicit derivatives, so it runs before any position-dependent return.
  ${code.sample}
  if (aura.u_a3dMotionPass > 1.5) {
    let ndc = (position.xy / aura.u_a3dMotionViewport - 0.5) * vec2<f32>(2.0, -2.0) - aura.u_a3dMotionJitter;
    let a = aura.u_a3dMotionInverseCurrent * vec4<f32>(ndc, 0.25, 1.0);
    let b = aura.u_a3dMotionInverseCurrent * vec4<f32>(ndc, 0.75, 1.0);
    if (abs(a.w) < 1e-20 || abs(b.w) < 1e-20) { return invalid; }
    var p = aura.u_a3dMotionPreviousCamera * vec4<f32>(b.xyz / b.w - a.xyz / a.w, 0.0);
    if (abs(p.w) < 1e-6) { p = aura.u_a3dMotionPreviousCamera * vec4<f32>(b.xyz / b.w, 1.0); }
    if (abs(p.w) < 1e-20) { return invalid; }
    return vec4<f32>(motion(ndc, p.xy / p.w), 0.0, invalid.a);
  }
  if (aura.u_a3dMotionPass > 0.5) {
    return vec4<f32>(aura.u_a3dMotionReactive, 0.0, 0.0, 1.0);
  }
  if (previous.w <= 1e-6 || abs(current.w) <= 1e-20) { return invalid; }
  var depth = invalid.a;
  if (aura.u_a3dMotionExactDepth > 0.5 && abs(previousView.w) > 1e-20) {
    depth = -previousView.z / previousView.w;
  }
  return vec4<f32>(motion(current.xy / current.w, previous.xy / previous.w), 0.0, depth);
}`
  };
}
