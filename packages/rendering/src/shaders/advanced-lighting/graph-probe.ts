import { NATIVE_PROBE_GLSL } from "./native-probe.glsl";
import { NATIVE_PROBE_WGSL } from "./native-probe.wgsl";

/** The graph only queries the frame's current grid. No private copy or second sampler state. */
export const GRAPH_PROBE_GLSL = NATIVE_PROBE_GLSL + `
uniform highp sampler2D u_a3dNativeProbeTexture;
uniform vec4 u_a3dNativeProbeMin;
uniform vec4 u_a3dNativeProbeMax;
uniform vec4 u_a3dNativeProbeDimensions;
uniform float u_a3dNativeProbeIntensity;
uniform float u_a3dNativeProbeOutside;
vec3 auraGraphProbeGrid(vec3 world, vec3 normal) {
  vec3 p = u_a3dNativeProbeOutside > 0.5 ? clamp(world, u_a3dNativeProbeMin.xyz, u_a3dNativeProbeMax.xyz) : world;
  return a3dNativeProbeIrradiance(u_a3dNativeProbeTexture, p, normal, u_a3dNativeProbeMin.xyz,
    u_a3dNativeProbeMax.xyz, ivec3(u_a3dNativeProbeDimensions.xyz)).rgb * u_a3dNativeProbeIntensity;
}
`;
export const GRAPH_PROBE_WGSL = NATIVE_PROBE_WGSL + `
fn auraGraphProbeGrid(world: vec3f, normal: vec3f) -> vec3f {
  let p = select(world, clamp(world, aura.u_a3dNativeProbeMin.xyz, aura.u_a3dNativeProbeMax.xyz), aura.u_a3dNativeProbeOutside > 0.5);
  return a3dNativeProbeIrradiance(u_a3dNativeProbeTextureTexture, p, normal, aura.u_a3dNativeProbeMin.xyz,
    aura.u_a3dNativeProbeMax.xyz, vec3i(aura.u_a3dNativeProbeDimensions.xyz)).rgb * aura.u_a3dNativeProbeIntensity;
}
`;
