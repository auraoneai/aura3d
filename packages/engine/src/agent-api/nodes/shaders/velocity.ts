/** Perspective-interpolate both clip positions before dividing by w. */
export function velocityShaders(deformed: boolean) {
  const load = (name: string, gpu: boolean) => {
    if (!deformed) return gpu ? "a_position" : "position";
    const sampler = `u_${name}Positions`;
    return gpu
      ? `textureLoad(${sampler}Texture, vec2<i32>(i32(index % width), i32(index / width)), 0).xyz`
      : `texelFetch(${sampler}, ivec2(gl_VertexID % width, gl_VertexID / width), 0).xyz`;
  };
  return {
    glsl: {
      vertex: `out vec4 vCurrent;
out vec4 vPrevious;
void main() {
  ${deformed ? "int width = textureSize(u_currentPositions, 0).x;" : ""}
  vCurrent = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(${load("current", false)}, 1.0);
  vPrevious = u_previousMvp * instanceMatrix * vec4(${load("previous", false)}, 1.0);
  gl_Position = vCurrent;
}`,
      fragment: `in vec4 vCurrent;
in vec4 vPrevious;
out vec4 outColor;
void main() {
  vec2 motion = vec2(0.0);
  if (u_cameraCut < 0.5 && min(vCurrent.w, vPrevious.w) > 1e-5) {
    motion = (vCurrent.xy / vCurrent.w - vPrevious.xy / vPrevious.w) * 0.5;
    if (u_velocityCap > 0.0) motion = clamp(motion, vec2(-u_velocityCap), vec2(u_velocityCap));
  }
  outColor = vec4(motion, 0.0, 1.0);
}`
    },
    wgsl: {
      vertex: `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct Motion {
  @builtin(position) raster: vec4<f32>,
  @location(0) current: vec4<f32>,
  @location(1) previous: vec4<f32>,
};
@vertex fn vs_main(
  ${deformed ? "@builtin(vertex_index) index: u32," : ""}
  @location(0) a_position: vec3<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> Motion {
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  ${deformed ? "let width = textureDimensions(u_currentPositionsTexture, 0).x;" : ""}
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * inst * vec4<f32>(${load("current", true)}, 1.0);
  var result: Motion;
  result.current = clip;
  result.previous = aura.u_previousMvp * inst * vec4<f32>(${load("previous", true)}, 1.0);
  result.raster = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return result;
}`,
      fragment: `/* @aura3d-bindings */
@fragment fn fs_main(@location(0) current: vec4<f32>, @location(1) previous: vec4<f32>) -> @location(0) vec4<f32> {
  var motion = vec2<f32>(0.0);
  if (aura.u_cameraCut < 0.5 && min(current.w, previous.w) > 1e-5) {
    motion = (current.xy / current.w - previous.xy / previous.w) * 0.5;
    let limit = aura.u_velocityCap;
    if (limit > 0.0) { motion = clamp(motion, vec2<f32>(-limit), vec2<f32>(limit)); }
  }
  return vec4<f32>(motion, 0.0, 1.0);
}`
    }
  };
}
