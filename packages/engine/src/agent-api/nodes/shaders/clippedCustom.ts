import { PortableShaderMaterial } from "@aura3d/rendering";
import { assertAuraCustomMaterialSpec, certifyCompiledGraphMaterialSpec } from "../../materials/customSpec.js";
import type { AuraCustomMaterialSpec, AuraMaterialSpec } from "../types.js";

interface Pair { readonly glsl: string; readonly wgsl: string }
export interface ClippedOptions {
  readonly clipping: NonNullable<AuraMaterialSpec["clipping"]>;
  /** A vec3 expression in object space. Both stages expose localPosition. */
  readonly position?: Pair;
  /** A vec4 expression. Both stages expose localPosition and worldPosition. */
  readonly color: Pair;
  readonly uniforms?: NonNullable<AuraCustomMaterialSpec["uniforms"]>;
  readonly revision?: string;
}

/** Keep clipping outside author control. Only single expressions enter the owned stages. */
function expression(source: string): string {
  if (typeof source !== "string" || !source.trim() || /[;{}#\\]|\/[*\/]|[*]\/|=(?!=)|\b(?:discard|return|gl_Position|gl_FragDepth)\b/.test(source)) {
    throw new TypeError("clippedCustom requires paired expressions without statements or directives");
  }
  return source;
}

export function clippedCustom(options: ClippedOptions): AuraMaterialSpec {
  const position = options.position ?? { glsl: "localPosition", wgsl: "localPosition" };
  const chunks = PortableShaderMaterial.clippingChunks;
  const pair = (depth: boolean) => ({
    glsl: {
      vertex: `uniform mat4 u_geometryMatrix;
uniform float u_a3dClipRange;
${depth ? "uniform mat4 u_a3dClipModel;" : ""}
out vec3 clippedLocal;
out vec3 clippedWorld;
void main() {
  vec3 localPosition = position;
  vec4 local = u_geometryMatrix * vec4((${expression(position.glsl)}), 1.0);
  clippedLocal = local.xyz;
  clippedWorld = (${depth ? "u_a3dClipModel" : "u_modelMatrix"} * local).xyz;
  gl_Position = u_modelViewProjection * local;
}`,
      fragment: `${chunks.glsl}
in vec3 clippedLocal;
in vec3 clippedWorld;
out vec4 outColor;
void main() {
  vec3 localPosition = clippedLocal;
  vec3 worldPosition = clippedWorld;
  if (auraGraphIsClipped(localPosition, worldPosition)) discard;
  outColor = ${depth ? "vec4(vec3(gl_FragCoord.z), 1.0)" : expression(options.color.glsl)};
}`
    },
    wgsl: {
      vertex: `struct ClippedVertex {
  @builtin(position) raster: vec4<f32>,
  @location(0) local: vec3<f32>,
  @location(1) world: vec3<f32>,
};
@vertex fn vs_main(@location(0) localPosition: vec3<f32>) -> ClippedVertex {
  let local = aura.u_geometryMatrix * vec4<f32>((${expression(position.wgsl)}), 1.0);
  let world = aura.${depth ? "u_a3dClipModel" : "u_modelMatrix"} * local;
  let clip = aura.u_modelViewProjection * local;
  let z = select(0.5 * (clip.z + clip.w), clip.z, aura.u_a3dClipRange > 0.5);
  return ClippedVertex(vec4<f32>(clip.xy, z, clip.w), local.xyz, world.xyz);
}`,
      fragment: `${chunks.wgsl}
@fragment fn fs_main(@builtin(position) raster: vec4<f32>, @location(0) localPosition: vec3<f32>, @location(1) worldPosition: vec3<f32>) -> @location(0) vec4<f32> {
  if (auraGraphIsClipped(localPosition, worldPosition)) { discard; }
  return ${depth ? "vec4<f32>(vec3<f32>(raster.z), 1.0)" : expression(options.color.wgsl)};
}`
    }
  });
  const custom: AuraCustomMaterialSpec = {
    ...pair(false), castShadow: true, depthStages: pair(true),
    ...(options.revision !== undefined ? { programRevision: options.revision } : {}),
    ...(options.uniforms ? { uniforms: options.uniforms } : {})
  };
  assertAuraCustomMaterialSpec(custom, "material.clippedCustom");
  certifyCompiledGraphMaterialSpec(custom);
  return { kind: "custom", custom, clipping: options.clipping };
}
