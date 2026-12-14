import { PortableShaderMaterial, VertexFormat, type ShaderLibrary, type TextureBinding } from "@aura3d/rendering";

export interface OutlineMask {
  readonly library: ShaderLibrary;
  readonly texture?: TextureBinding;
  readonly uv?: "uv" | "uv1";
  readonly vertexAlpha: boolean;
  readonly alpha: number;
  readonly cutoff: number;
}

export const maskFormat = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "uv", components: 2, offset: 12 },
  { semantic: "color", components: 4, offset: 20 }
], 36);

let nextId = 0;

// Test the source alpha independently from the shell's RGB and opacity.
// Interpolation commutes with the affine texture transform baked into the UVs.
export function cutoutMaterial(mask: OutlineMask, color: readonly [number, number, number, number]): PortableShaderMaterial {
  const mapped = !!mask.texture;
  return new PortableShaderMaterial({
    name: `outline-mask-${nextId++}`,
    shaderLibrary: mask.library,
    requiredAttributes: ["a_position", "a_color", ...(mapped ? ["a_uv"] : [])],
    renderState: { cullMode: "front", depthTest: true, depthWrite: color[3] >= 1, blend: color[3] < 1 },
    uniforms: [
      { name: "u_outlineColor", kind: "vec4", value: color },
      { name: "u_mask", kind: "vec2", value: [mask.alpha, mask.cutoff] },
      ...(mask.texture ? [{ name: "u_cutout", kind: "texture2d" as const, value: mask.texture }] : [])
    ],
    sources: {
      glsl: {
        vertex: `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_position;
layout(location = 4) in vec4 a_color;
${mapped ? "layout(location = 2) in vec2 a_uv;" : ""}
uniform mat4 u_modelViewProjection;
uniform mat4 u_geometryMatrix;
out vec3 v_mask;
void main() {
  gl_Position = u_modelViewProjection * u_geometryMatrix * vec4(a_position, 1.0);
  v_mask = vec3(${mapped ? "a_uv" : "vec2(0.0)"}, a_color.a);
}`,
        fragment: `#version 300 es
precision highp float;
in vec3 v_mask;
uniform vec4 u_outlineColor;
uniform vec2 u_mask;
${mapped ? "uniform sampler2D u_cutout;" : ""}
out vec4 outColor;
void main() {
  if (u_mask.x * v_mask.z ${mapped ? "* texture(u_cutout, v_mask.xy).a" : ""} < u_mask.y) discard;
  outColor = u_outlineColor;
}`
      },
      wgsl: {
        vertex: `/* @aura3d-bindings */
struct Output { @builtin(position) position: vec4f, @location(0) mask: vec3f };
@vertex fn vs_main(@location(0) position: vec3f, @location(4) color: vec4f${mapped ? ", @location(2) uv: vec2f" : ""}) -> Output {
  let clip = aura.u_modelViewProjection * aura.u_geometryMatrix * vec4f(position, 1.0);
  return Output(vec4f(clip.xy, (clip.z + clip.w) * 0.5, clip.w), vec3f(${mapped ? "uv" : "vec2f(0.0)"}, color.a));
}`,
        fragment: `/* @aura3d-bindings */
@fragment fn fs_main(@location(0) mask: vec3f) -> @location(0) vec4f {
  if (aura.u_mask.x * mask.z ${mapped ? "* textureSample(u_cutoutTexture, u_cutoutSampler, mask.xy).a" : ""} < aura.u_mask.y) { discard; }
  return aura.u_outlineColor;
}`
      }
    }
  });
}
