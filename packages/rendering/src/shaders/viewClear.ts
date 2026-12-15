export const viewClearShader = {
  label: "view-clear", marker: "aura3d.view-clear",
  vertex: `#version 300 es
// aura3d.view-clear
in vec3 a_position;
uniform float u_depth;
void main(){gl_Position=vec4(a_position.xy,u_depth*2.0-1.0,1.0);}`,
  fragment: `#version 300 es
// aura3d.view-clear
precision highp float;
uniform vec4 u_color;
out vec4 o_color;
void main(){o_color=u_color;}`,
  portableBindings: [{ name: "u_color", kind: "vec4" }, { name: "u_depth", kind: "float" }],
  webgpu: {
    vertex: `/* @aura3d-bindings */
@vertex fn main(@location(0) p: vec3<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(p.xy, aura.u_depth, 1.0);
}`,
    fragment: `/* @aura3d-bindings */
@fragment fn main() -> @location(0) vec4<f32> { return aura.u_color; }`
  }
} as const;
