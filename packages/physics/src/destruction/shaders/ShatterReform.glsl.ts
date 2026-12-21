// Fracture-seam glow stages for createShatterReformShaderSpec (VoronoiShatter.ts): complete standalone
// GLSL ES 3.00 and WGSL stages, emitted unchanged.

export const SHATTER_REFORM_GLSL_VERTEX = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec2 uv;
uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjectionMatrix;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vNormal = normalize(mat3(u_modelMatrix) * normal);
  vUv = uv;
  gl_Position = u_viewProjectionMatrix * u_modelMatrix * vec4(position, 1.0);
}
`;

export const SHATTER_REFORM_GLSL_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUv;
uniform vec3 u_glowColor;
uniform float u_glowIntensity;
uniform float u_progress;
out vec4 outColor;
void main() {
  float ndl = max(dot(normalize(vNormal), normalize(vec3(0.4, 0.85, 0.35))), 0.15);
  float edgeGlow = pow(1.0 - abs(vNormal.z), 1.8) * u_glowIntensity;
  vec3 col = vec3(0.22, 0.25, 0.30) * ndl + u_glowColor * (0.65 * u_glowIntensity + edgeGlow);
  outColor = vec4(col, 1.0);
}
`;

export const SHATTER_REFORM_WGSL_VERTEX = /* wgsl */ `/* @aura3d-bindings */
struct VsIn {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
};
struct VsOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vUv: vec2<f32>,
};
@vertex fn vs_main(in: VsIn) -> VsOut {
  var out: VsOut;
  out.vNormal = normalize((aura.u_modelMatrix * vec4<f32>(in.normal, 0.0)).xyz);
  out.vUv = in.uv;
  out.clipPos = aura.u_viewProjectionMatrix * aura.u_modelMatrix * vec4<f32>(in.position, 1.0);
  return out;
}
`;

export const SHATTER_REFORM_WGSL_FRAGMENT = /* wgsl */ `/* @aura3d-bindings */
struct FsIn {
  @location(0) vNormal: vec3<f32>,
  @location(1) vUv: vec2<f32>,
};
@fragment fn fs_main(in: FsIn) -> @location(0) vec4<f32> {
  let n = normalize(in.vNormal);
  let ndl = max(dot(n, normalize(vec3<f32>(0.4, 0.85, 0.35))), 0.15);
  let edgeGlow = pow(1.0 - abs(n.z), 1.8) * aura.u_glowIntensity;
  let col = vec3<f32>(0.22, 0.25, 0.30) * ndl + aura.u_glowColor * (0.65 * aura.u_glowIntensity + edgeGlow);
  return vec4<f32>(col, 1.0);
}
`;
