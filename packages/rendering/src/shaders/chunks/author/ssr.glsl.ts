/**
 * 6.0 `a3d_ssr`: lets a `material.custom` fragment shader write its own surface to the screen-space reflection material
 * guides (the forward target's normal/metalness/depth and F0/roughness attachments that built-in PBR programs write).
 * Without them a custom surface is "unguided": on a frame where nothing writes guides, S3 falls back to the frame-wide
 * roughness hint (`POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`); on a frame where PBR draws write them, the custom pixels are
 * not reflection receivers at all.
 *
 * Usage: `#include <a3d_ssr>` in the fragment stage and call
 * `a3dWriteSsrMaterial(worldNormal, worldPosition, roughness)` (dielectric, F0 0.04) or
 * `a3dWriteSsrMaterial(worldNormal, worldPosition, roughness, metalness, f0)` from `main`.
 *
 * The adapter compiles two programs from such a stage. The ordinary one (every pass and target without guides) compiles
 * this chunk without A3D_SSR_GUIDES: the write is a no-op and the program has one colour output, exactly as before. The
 * guide variant (WebGL2 opaque draws into an SSR forward target) defines A3D_SSR_GUIDES, declares the outputs at
 * locations 1 and 2, gives the author output location 0 and clears both guides before the author main runs, so a path
 * that never calls the write leaves the pixel unguided rather than undefined. The encoding matches the generated PBR
 * programs: view-space normal scaled by 1 + metalness, positive view depth in metres, F0 rgb and roughness.
 */
export const A3D_SSR_GLSL = /* glsl */ `
#ifdef A3D_SSR_GUIDES
layout(location = 1) out vec4 a3dSsrNormalDepth;
layout(location = 2) out vec4 a3dSsrSpecular;
#endif

vec3 a3dSsrViewNormal(vec3 worldNormal) {
  vec3 n = mat3(u_viewMatrix) * worldNormal;
  float l2 = dot(n, n);
  return l2 > 1e-20 ? n * inversesqrt(l2) : vec3(0.0, 0.0, 1.0);
}

float a3dSsrViewDepth(vec3 worldPosition) {
  return clamp(-(u_viewMatrix * vec4(worldPosition, 1.0)).z, 0.0, 65504.0);
}

void a3dWriteSsrMaterial(vec3 worldNormal, vec3 worldPosition, float roughness, float metalness, vec3 f0) {
#ifdef A3D_SSR_GUIDES
  float m = clamp(metalness, 0.0, 1.0);
  a3dSsrNormalDepth = vec4(a3dSsrViewNormal(worldNormal) * (1.0 + m), a3dSsrViewDepth(worldPosition));
  a3dSsrSpecular = vec4(clamp(f0, 0.0, 1.0), clamp(roughness, 0.0, 1.0));
#endif
}

void a3dWriteSsrMaterial(vec3 worldNormal, vec3 worldPosition, float roughness) {
  a3dWriteSsrMaterial(worldNormal, worldPosition, roughness, 0.0, vec3(0.04));
}
`;
