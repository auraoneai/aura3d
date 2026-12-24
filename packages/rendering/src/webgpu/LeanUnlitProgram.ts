/**
 * WGSL twin of the built-in unlit program (`registerLeanUnlitShader`) that a `Renderer` without generated programs uses
 * for `UnlitMaterial`: base colour x vertex colour x instance colour, with the alpha cutoff. It reads the shared per-draw
 * uniform block. Points do not come here: WebGPU has no point size, so they need the generated point quads.
 */
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "./ProjectionClip";

export interface LeanUnlitInputs {
  /** The geometry has vertex colours (white without them, as WebGL2 supplies). */
  readonly color?: boolean;
  /** The draw has per-instance matrices. */
  readonly instances?: boolean;
  readonly instanceColor?: boolean;
}

// `cutoff` is float 160 of the shared draw block.
const DRAW = `struct DrawUniforms {
  modelViewProjection: mat4x4<f32>,
  color: vec4<f32>,
  other: array<vec4<f32>, 35>,
  cutoff: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u_draw: DrawUniforms;
struct UnlitOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) color: vec4<f32>,
};`;

export function leanUnlitWgslVertex(entry: string, inputs: LeanUnlitInputs): string {
  const colors = [...(inputs.color ? ["color"] : []), ...(inputs.instances && inputs.instanceColor ? ["instanceColor"] : [])];
  return `${ZERO_TO_ONE_PROJECTION_WGSL}
${DRAW}
@vertex
fn ${entry}(@location(0) position: vec3<f32>${inputs.color ? ", @location(4) color: vec4<f32>" : ""}${inputs.instances
    ? ", @location(8) instance0: vec4<f32>, @location(9) instance1: vec4<f32>, @location(10) instance2: vec4<f32>, @location(11) instance3: vec4<f32>" : ""}${
    inputs.instances && inputs.instanceColor ? ", @location(12) instanceColor: vec4<f32>" : ""}) -> UnlitOutput {
  var output: UnlitOutput;
  let clip = u_draw.modelViewProjection * ${inputs.instances ? "mat4x4<f32>(instance0, instance1, instance2, instance3) * " : ""}vec4<f32>(position, 1.0);
  output.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  output.color = ${colors.join(" * ") || "vec4<f32>(1.0)"};
  return output;
}
`;
}

export function leanUnlitWgslFragment(entry: string): string {
  return `${DRAW}
@fragment
fn ${entry}(input: UnlitOutput) -> @location(0) vec4<f32> {
  let base = u_draw.color * input.color;
  if (base.a < u_draw.cutoff.x) { discard; }
  return base;
}
`;
}
