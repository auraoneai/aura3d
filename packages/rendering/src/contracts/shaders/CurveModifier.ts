import type { ShaderSources } from "../../RenderDevice";

export type AuraCurvePass = "color" | "shadow" | "motion";

// Frame rows are origin, first transverse direction, second transverse direction.
// Integer fetches avoid depending on float32 filtering support on either backend.
const glsl = `#version 300 es
// aura.curveModifier
precision highp float;
precision highp sampler2D;
layout(location=0) in vec3 a_position;
uniform mat4 u_projection;
uniform sampler2D u_frames;
uniform sampler2D u_instances;
vec3 bend(vec4 state) {
  float t = state.y + a_position.z * state.z;
  float x = (state.w > 0.5 ? fract(t) : clamp(t, 0.0, 1.0)) * float(textureSize(u_frames, 0).x - 1);
  int i = min(int(x), textureSize(u_frames, 0).x - 2);
  int row = int(state.x) * 3;
  vec3 p = vec3(0.0);
  for (int j = 0; j < 3; ++j) {
    vec3 a = texelFetch(u_frames, ivec2(i, row+j), 0).xyz;
    vec3 b = texelFetch(u_frames, ivec2(i+1, row+j), 0).xyz;
    p += mix(a, b, x-float(i)) * vec3(1.0, a_position.xy)[j];
  }
  return p;
}
`;

const wgsl = `// aura.curveModifier
/* @aura3d-bindings */
fn bend(position: vec3f, state: vec4f) -> vec3f {
  let t = state.y + position.z * state.z;
  let last = i32(textureDimensions(u_framesTexture, 0).x) - 1;
  let x = select(clamp(t, 0.0, 1.0), fract(t), state.w > 0.5) * f32(last);
  let i = min(i32(x), last - 1);
  let row = i32(state.x) * 3;
  var p = vec3f(0.0);
  for (var j = 0; j < 3; j++) {
    let a = textureLoad(u_framesTexture, vec2i(i, row+j), 0).xyz;
    let b = textureLoad(u_framesTexture, vec2i(i+1, row+j), 0).xyz;
    p += mix(a, b, x-f32(i)) * vec3f(1.0, position.xy)[j];
  }
  return p;
}
`;

export function curveModifierShaders(pass: AuraCurvePass): ShaderSources {
  const motion = pass === "motion";
  const color = pass === "color";
  return {
    label: `curve-modifier-${pass}`,
    marker: "aura.curveModifier",
    portableBindings: [
      { name: "u_projection", kind: "mat4" },
      ...(motion ? [{ name: "u_previous", kind: "mat4" as const }] : []),
      ...(color ? [{ name: "u_color", kind: "vec4" as const }] : []),
      { name: "u_frames", kind: "texture2d" },
      { name: "u_instances", kind: "texture2d" }
    ],
    vertex: `${glsl}
${motion ? "uniform mat4 u_previous;\nout vec4 v_now;\nout vec4 v_then;" : ""}
void main() {
  gl_Position = u_projection * vec4(bend(texelFetch(u_instances, ivec2(gl_InstanceID, 0), 0)), 1.0);
  ${motion ? "v_now = gl_Position; v_then = u_previous * vec4(bend(texelFetch(u_instances, ivec2(gl_InstanceID, 1), 0)), 1.0);" : ""}
}`,
    fragment: `#version 300 es
// aura.curveModifier
precision highp float;
${motion ? "in vec4 v_now;\nin vec4 v_then;" : color ? "uniform vec4 u_color;" : ""}
out vec4 o_color;
void main() {
  o_color = ${motion ? "v_then.w > 1e-6 ? vec4(0.5 * (v_now.xy/v_now.w - v_then.xy/v_then.w), 0.0, 1.0) : vec4(0.0)" : color ? "u_color" : "vec4(vec3(gl_FragCoord.z), 1.0)"};
}`,
    webgpu: {
      vertex: `${wgsl}
struct Output {
  @builtin(position) pos: vec4f,
  ${motion ? "@location(0) now: vec4f, @location(1) thenClip: vec4f," : ""}
}
@vertex fn vs_main(@location(0) position: vec3f, @builtin(instance_index) id: u32) -> Output {
  var out: Output;
  let clip = aura.u_projection * vec4f(bend(position, textureLoad(u_instancesTexture, vec2i(i32(id), 0), 0)), 1.0);
  out.pos = vec4f(clip.xy, 0.5 * (clip.z + clip.w), clip.w);
  ${motion ? "out.now = clip; out.thenClip = aura.u_previous * vec4f(bend(position, textureLoad(u_instancesTexture, vec2i(i32(id), 1), 0)), 1.0);" : ""}
  return out;
}`,
      fragment: `// aura.curveModifier
/* @aura3d-bindings */
@fragment fn fs_main(${motion ? "@location(0) now: vec4f, @location(1) thenClip: vec4f" : color ? "" : "@builtin(position) pos: vec4f"}) -> @location(0) vec4f {
  ${motion ? "if (thenClip.w <= 1e-6) { return vec4f(0.0); } return vec4f(0.5 * (now.xy/now.w - thenClip.xy/thenClip.w), 0.0, 1.0);" : color ? "return aura.u_color;" : "return vec4f(vec3f(pos.z), 1.0);"}
}`
    }
  };
}
