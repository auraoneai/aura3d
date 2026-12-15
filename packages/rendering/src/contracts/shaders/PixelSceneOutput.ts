export function pixelSceneShaders(texture: boolean, snap: boolean) {
  return {
    glsl: {
      vertex: `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_position;
${texture ? "layout(location = 2) in vec2 a_uv;" : "layout(location = 1) in vec3 a_normal;\nuniform mat4 u_normalMatrix;"}
uniform mat4 u_modelViewProjection;
uniform mat4 u_geometryMatrix;
${snap ? "uniform vec2 u_grid;" : ""}
out vec3 v_data;
void main() {
  vec4 p = u_modelViewProjection * u_geometryMatrix * vec4(a_position, 1.0);
  ${snap ? "if (p.w > 0.000001) p.xy = (floor((p.xy / p.w * 0.5 + 0.5) * u_grid + 0.5) * 2.0 / u_grid - 1.0) * p.w;" : ""}
  gl_Position = p;
  v_data = ${texture ? "vec3(a_uv * p.w, p.w)" : "(u_normalMatrix * vec4(a_normal, 0.0)).xyz"};
}`,
      fragment: `#version 300 es
precision highp float;
in vec3 v_data;
${texture ? "uniform sampler2D u_image;" : ""}
out vec4 outColor;
void main() {
  ${texture ? `vec2 size = vec2(textureSize(u_image, 0));
  vec2 uv = (clamp(floor(v_data.xy / v_data.z * size), vec2(0.0), size - 1.0) + 0.5) / size;
  outColor = textureLod(u_image, uv, 0.0);` : "outColor = vec4(normalize(v_data) * 0.5 + 0.5, gl_FragCoord.z);"}
}`
    },
    wgsl: {
      vertex: `/* @aura3d-bindings */
struct Output { @builtin(position) position: vec4f, @location(0) data: vec3f };
@vertex fn vs_main(@location(0) position: vec3f, ${texture ? "@location(2) uv: vec2f" : "@location(1) normal: vec3f"}) -> Output {
  let p = aura.u_modelViewProjection * aura.u_geometryMatrix * vec4f(position, 1.0);
  var xy = p.xy;
  ${snap ? "if (p.w > 0.000001) { xy = (floor((p.xy / p.w * 0.5 + 0.5) * aura.u_grid + 0.5) * 2.0 / aura.u_grid - 1.0) * p.w; }" : ""}
  return Output(vec4f(xy, (p.z + p.w) * 0.5, p.w), ${texture ? "vec3f(uv * p.w, p.w)" : "(aura.u_normalMatrix * vec4f(normal, 0.0)).xyz"});
}`,
      fragment: `/* @aura3d-bindings */
@fragment fn fs_main(@builtin(position) pixel: vec4f, @location(0) data: vec3f) -> @location(0) vec4f {
  ${texture ? `let size = vec2f(textureDimensions(u_imageTexture, 0));
  let uv = (clamp(floor(data.xy / data.z * size), vec2f(0.0), size - 1.0) + 0.5) / size;
  return textureSampleLevel(u_imageTexture, u_imageSampler, uv, 0.0);` : "return vec4f(normalize(data) * 0.5 + 0.5, pixel.z);"}
}`
    }
  };
}
