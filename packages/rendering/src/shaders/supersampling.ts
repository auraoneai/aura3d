export const ssaaMeanShader = {
  label: "a3d_ssaa_mean",
  marker: "@aura3d-shader:ssaa_mean",
  vertex: `#version 300 es
// @aura3d-shader:ssaa_mean
layout(location = 0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`,
  fragment: `#version 300 es
// @aura3d-shader:ssaa_mean
precision highp float;
uniform highp sampler2D u_previous;
uniform highp sampler2D u_current;
uniform float u_weight;
out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  outColor = mix(texelFetch(u_previous, p, 0), texelFetch(u_current, p, 0), u_weight);
}`,
  webgpu: {
    vertex: `// @aura3d-shader:ssaa_mean
/* @aura3d-bindings */
@vertex fn vs_main(@location(0) position: vec2<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(position, 0.0, 1.0);
}`,
    fragment: `// @aura3d-shader:ssaa_mean
/* @aura3d-bindings */
@fragment fn fs_main(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(position.xy);
  return mix(textureLoad(u_previousTexture, p, 0), textureLoad(u_currentTexture, p, 0), aura.u_weight);
}`
  },
  portableBindings: [
    { name: "u_previous", kind: "texture2d", required: true },
    { name: "u_current", kind: "texture2d", required: true },
    { name: "u_weight", kind: "float", required: true }
  ]
} as const;
