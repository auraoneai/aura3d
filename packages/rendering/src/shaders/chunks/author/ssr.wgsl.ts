/**
 * 6.0 `a3d_ssr`, WGSL half (`ssr.glsl.ts` is the GLSL half): lets a `material.custom` WebGPU fragment stage write its
 * surface to the screen-space reflection material guides, as the generated WGSL PBR programs do.
 *
 * Usage: `#include <a3d_ssr>` on its own line in `spec.wgsl.fragment` (and in the GLSL twin, whose reflection declares
 * `u_viewMatrix` for the shared uniform block), then call `a3dWriteSsrMaterial(worldNormal, worldPosition, roughness)`
 * (dielectric, F0 0.04) or `a3dWriteSsrMaterialPbr(worldNormal, worldPosition, roughness, metalness, f0)` before the
 * fragment entry returns. WGSL has no overloads, hence the second name.
 *
 * The writes go to two private variables. The ordinary program never outputs them (one colour output, as before). The
 * guide variant wraps the author's fragment entry: it zeroes both guides, runs the author's function and returns the
 * colour at location 0 with the guides at locations 1 and 2, so a path that never calls the write stays unguided.
 * Encoding as the generated programs: view-space normal scaled by 1 + metalness, positive view depth in metres, F0 rgb
 * and roughness.
 */
export const A3D_SSR_WGSL = /* wgsl */ `
var<private> a3dSsrNormalDepth: vec4<f32>;
var<private> a3dSsrSpecular: vec4<f32>;
fn a3dSsrViewNormal(worldNormal: vec3<f32>) -> vec3<f32> {
  let n = (aura.u_viewMatrix * vec4<f32>(worldNormal, 0.0)).xyz;
  let l2 = dot(n, n);
  return select(vec3<f32>(0.0, 0.0, 1.0), n * inverseSqrt(max(l2, 1e-20)), l2 > 1e-20);
}
fn a3dSsrViewDepth(worldPosition: vec3<f32>) -> f32 {
  return clamp(-(aura.u_viewMatrix * vec4<f32>(worldPosition, 1.0)).z, 0.0, 65504.0);
}
fn a3dWriteSsrMaterialPbr(worldNormal: vec3<f32>, worldPosition: vec3<f32>, roughness: f32, metalness: f32, f0: vec3<f32>) {
  let m = clamp(metalness, 0.0, 1.0);
  a3dSsrNormalDepth = vec4<f32>(a3dSsrViewNormal(worldNormal) * (1.0 + m), a3dSsrViewDepth(worldPosition));
  a3dSsrSpecular = vec4<f32>(clamp(f0, vec3<f32>(0.0), vec3<f32>(1.0)), clamp(roughness, 0.0, 1.0));
}
fn a3dWriteSsrMaterial(worldNormal: vec3<f32>, worldPosition: vec3<f32>, roughness: f32) {
  a3dWriteSsrMaterialPbr(worldNormal, worldPosition, roughness, 0.0, vec3<f32>(0.04));
}
`;
