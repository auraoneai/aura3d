import { motionCoverageCode, type MotionCoverage } from "../renderer/MotionCoverage";
import { ALPHA_HASH_WGSL } from "../program/alphaHash";
import type { NativeShaderStages } from "../RenderDevice";
import type { ObjectMotionFeatures } from "../renderer/ObjectMotionPass";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "./ProjectionClip";

/**
 * WebGPU requires the vertex layout to supply every declared input. `point` builds the reactive-coverage variant for
 * point draws: WebGPU has no point-size raster, so `objectMotionPointQuads` expands each point into a six-vertex quad
 * whose corner rides in location 3 and this stage offsets it by the material point size in pixels (attenuated like
 * the forward point shader when `u_a3dMotionPointMaxScreen` is positive).
 */
export function objectMotionStages(deformed: boolean, instanced: boolean, coverage?: MotionCoverage, point = false, features: ObjectMotionFeatures = {}): NativeShaderStages {
  const code = motionCoverageCode(coverage, true, instanced);
  const history = instanced && features.staticInstances !== true;
  const skin = features.skin;
  const attributes = instanced ? Array.from({ length: history ? 8 : 4 }, (_, i) =>
    `, @location(${4 + i}) ${i < 4 ? "a_instanceMatrix" : "a_a3dPrevInstance"}${i % 4}: vec4<f32>`).join("")
    : skin ? `, @location(5) a_joints: vec4<f32>, @location(6) a_weights: vec4<f32>${skin === 8 ? ", @location(8) a_joints1: vec4<f32>, @location(9) a_weights1: vec4<f32>" : ""}` : "";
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
${skin ? `fn motionSkin4(joints: vec4<f32>, weights: vec4<f32>, first: i32) -> mat4x4<f32> {
  var skin = mat4x4<f32>();
  for (var i = 0; i < 4; i++) {
    if (weights[i] == 0.0) { continue; }
    let row = clamp(i32(joints[i]), 0, i32(aura.u_a3dMotionJoints) - 1);
    skin += weights[i] * mat4x4<f32>(
      textureLoad(u_a3dMotionPaletteTexture, vec2<i32>(first, row), 0), textureLoad(u_a3dMotionPaletteTexture, vec2<i32>(first + 1, row), 0),
      textureLoad(u_a3dMotionPaletteTexture, vec2<i32>(first + 2, row), 0), textureLoad(u_a3dMotionPaletteTexture, vec2<i32>(first + 3, row), 0));
  }
  return skin;
}
` : ""}@vertex fn main(@location(0) a_position: vec3<f32>${(deformed && !skin) || point ? ", @location(3) a_previousPosition: vec3<f32>" : ""}${attributes}${code.inputs}) -> Output {
  var result: Output;
  if (aura.u_a3dMotionPass > 1.5) {
    result.position = vec4<f32>(a_position.xy, 0.0, 1.0);
    return result;
  }
  ${skin ? `var source = vec4<f32>(a_position, 1.0);
  var priorSource = source;
  if (dot(a_weights, vec4<f32>(1.0))${skin === 8 ? " + dot(a_weights1, vec4<f32>(1.0))" : ""} > 0.0001) {
    source = (motionSkin4(a_joints, a_weights, 0)${skin === 8 ? " + motionSkin4(a_joints1, a_weights1, 0)" : ""}) * vec4<f32>(a_position, 1.0);
    priorSource = (motionSkin4(a_joints, a_weights, 4)${skin === 8 ? " + motionSkin4(a_joints1, a_weights1, 4)" : ""}) * vec4<f32>(a_position, 1.0);
  }
  var local = aura.u_a3dMotionGeometry * vec4<f32>(source.xyz, 1.0);
  var prior = aura.u_a3dMotionGeometry * vec4<f32>(priorSource.xyz, 1.0);` : `var local = aura.u_a3dMotionGeometry * vec4<f32>(a_position, 1.0);
  var prior = aura.u_a3dMotionGeometry * vec4<f32>(${deformed && !point ? "a_previousPosition" : "a_position"}, 1.0);`}
  ${instanced ? `local = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3) * local;
  prior = ${history ? "mat4x4<f32>(a_a3dPrevInstance0, a_a3dPrevInstance1, a_a3dPrevInstance2, a_a3dPrevInstance3)"
    : "mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3)"} * prior;` : ""}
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
${features.sceneDepth ? `struct SceneMotion { @location(0) color: vec4<f32>, @builtin(frag_depth) depth: f32 };
// A surface that did not move: its stored depth gives the point, the camera gives the motion (ObjectMotionPass.ts).
@fragment fn main(@builtin(position) position: vec4<f32>) -> SceneMotion {
  let stored = textureLoad(u_a3dMotionDepthTexture, vec2<i32>(position.xy), 0);
  let ndc = (position.xy / aura.u_a3dMotionViewport - 0.5) * vec2<f32>(2.0, -2.0) - aura.u_a3dMotionJitter;
  if (stored != select(1.0, 0.0, aura.u_a3dMotionReactive > 0.5)) {
    let surface = vec4<f32>(ndc, stored * aura.u_a3dMotionDepthClip.x + aura.u_a3dMotionDepthClip.y, 1.0);
    let before = aura.u_a3dMotionClipToPrevious * surface;
    let beforeView = aura.u_a3dMotionClipToPreviousView * surface;
    if (!(before.w > 1e-9)) { return SceneMotion(vec4<f32>(0.0, 0.0, 0.0, 3.0e38), stored); }
    var depth = 3.0e38;
    if (aura.u_a3dMotionExactDepth > 0.5 && abs(beforeView.w) > 1e-30) { depth = -beforeView.z / beforeView.w; }
    return SceneMotion(vec4<f32>(motion(ndc, before.xy / before.w), 0.0, depth), stored);
  }
  return SceneMotion(rayMotion(ndc), stored);
}
fn rayMotion(ndc: vec2<f32>) -> vec4<f32> {
  let invalid = vec4<f32>(0.0, 0.0, 0.0, 3.0e38);
  let a = aura.u_a3dMotionInverseCurrent * vec4<f32>(ndc, 0.25, 1.0);
  let b = aura.u_a3dMotionInverseCurrent * vec4<f32>(ndc, 0.75, 1.0);
  if (abs(a.w) < 1e-20 || abs(b.w) < 1e-20) { return invalid; }
  var p = aura.u_a3dMotionPreviousCamera * vec4<f32>(b.xyz / b.w - a.xyz / a.w, 0.0);
  if (abs(p.w) < 1e-6) { p = aura.u_a3dMotionPreviousCamera * vec4<f32>(b.xyz / b.w, 1.0); }
  if (abs(p.w) < 1e-20) { return invalid; }
  return vec4<f32>(motion(ndc, p.xy / p.w), 0.0, invalid.a);
}` : `@fragment fn main(@builtin(position) position: vec4<f32>, @location(0) current: vec4<f32>,
    @location(1) previous: vec4<f32>, @location(2) previousView: vec4<f32>, @location(3) world: vec3f${code.varyings}) -> @location(0) vec4<f32> {
  let invalid = vec4<f32>(0.0, 0.0, 0.0, 3.0e38);
  // Coverage samples its maps with implicit derivatives, so it runs before any position-dependent return.
  ${code.sample}
  ${features.overlay ? `// Keep the opaque surfaces of the velocity pass in front: compare with the depth it stored.
  let occluder = textureLoad(u_a3dMotionDepthTexture, vec2<i32>(position.xy), 0);
  if ((position.z - occluder) * aura.u_a3dMotionDepthSign > ${"2e-6"}) { discard; }` : ""}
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
}`}`
  };
}

/** WGSL twin of `OBJECT_MOTION_RIGID_SHADER` (renderer/ObjectMotionPass.ts). */
export function objectMotionRigidStages(instances: "none" | "still" | "moving" = "none"): NativeShaderStages {
  const matrices = (name: string, first: number) => [0, 1, 2, 3].map((i) => `, @location(${first + i}) ${name}${i}: vec4<f32>`).join("");
  const inputs = instances === "none" ? "" : matrices("a_instanceMatrix", 4) + (instances === "moving" ? matrices("a_a3dPrevInstance", 8) : "");
  const columns = (name: string) => `mat4x4<f32>(${name}0, ${name}1, ${name}2, ${name}3)`;
  const varyings = "@location(0) current: vec4<f32>, @location(1) previous: vec4<f32>, @location(2) previousView: vec2<f32>";
  return {
    vertex: `// AURA_RENDERER_OBJECT_MOTION
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
struct Output { @builtin(position) position: vec4<f32>, ${varyings} };
@vertex fn main(@location(0) a_position: vec3<f32>${inputs}) -> Output {
  ${instances === "none" ? "let local = vec4<f32>(a_position, 1.0);\n  let prior = local;" : `let placed = aura.u_a3dMotionGeometry * vec4<f32>(a_position, 1.0);
  let local = ${columns("a_instanceMatrix")} * placed;
  let prior = ${instances === "moving" ? `${columns("a_a3dPrevInstance")} * placed` : "local"};`}
  let clip = aura.u_a3dMotionRaster * local;
  var result: Output;
  result.current = clip;
  result.previous = aura.u_a3dMotionPrevious * prior;
  result.previousView = vec2<f32>(dot(aura.u_a3dMotionPreviousDepthRow, prior), dot(aura.u_a3dMotionPreviousWRow, prior));
  result.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return result;
}`,
    fragment: `// AURA_RENDERER_OBJECT_MOTION
/* @aura3d-bindings */
@fragment fn main(${varyings}) -> @location(0) vec4<f32> {
  let invalid = vec4<f32>(0.0, 0.0, 0.0, 3.0e38);
  if (previous.w <= 1e-6 || abs(current.w) <= 1e-20) { return invalid; }
  var depth = invalid.a;
  if (aura.u_a3dMotionExactDepth > 0.5 && abs(previousView.y) > 1e-20) { depth = -previousView.x / previousView.y; }
  let moved = current.xy / current.w - aura.u_a3dMotionJitter - previous.xy / previous.w;
  return vec4<f32>(clamp(moved * vec2<f32>(0.5, -0.5), vec2<f32>(-0.25), vec2<f32>(0.25)), 0.0, depth);
}`
  };
}
