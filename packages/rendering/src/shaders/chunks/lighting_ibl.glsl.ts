/**
 * a3d_prd02_lighting_ibl — environment terms (PRD-02 §8.1).
 * Uniform names follow §8.1 verbatim (they live in the A3DEnvironment
 * std140 block; bound by environment/EnvUniforms.ts):
 *   u_envSpecular (RGBA16F mip-mapped cube), u_envMipCount, u_envOrientation, u_envNext, u_envBlend,
 *   u_envDiffuseIntensity, u_envSpecularIntensity, u_envSH[7]
 *   (27 irradiance coefficients, cosine constants folded at upload),
 *   u_ambientIrradiance, u_hemiSky/u_hemiGround (pre-multiplied),
 *   u_hemiDirection. Plus u_envDfgLut for the split-sum DFG lookup.
 */
export const LIGHTING_IBL_CHUNK_GLSL = /* glsl */ `
uniform samplerCube u_envSpecular;
uniform sampler2D u_envDfgLut;
uniform float u_envMipCount;
uniform mat4 u_envOrientation;
uniform samplerCube u_envNext;
uniform float u_envNextMips;
uniform float u_envBlend;
uniform float u_envDiffuseIntensity;
uniform float u_envSpecularIntensity;
uniform vec4 u_envSH[7];
uniform vec4 u_lightSH[7];
uniform vec3 u_ambientIrradiance;
uniform vec3 u_hemiSky;
uniform vec3 u_hemiGround;
uniform vec3 u_hemiDirection;

// (N-1)·r·(2-r) — identical to workers/cpuPrefilter.ts roughnessToLod.
float a3dRoughnessToLod(float r) {
  r = clamp(r, 0.0, 1.0);
  return (u_envMipCount - 1.0) * r * (2.0 - r);
}

vec3 a3dProbeRadiance(vec3 direction, float r) {
  vec3 d = mat3(u_envOrientation) * direction;
  vec3 current = textureLod(u_envSpecular, d, a3dRoughnessToLod(r)).rgb;
  if (u_envBlend > 0.0) {
    float lod = (u_envNextMips - 1.0) * r * (2.0 - r);
    current = mix(current, textureLod(u_envNext, d, lod).rgb, u_envBlend);
  }
  return current * u_envSpecularIntensity;
}

// Unpack 27 folded coefficients from u_envSH[7] and evaluate
// Ramamoorthi–Hanrahan irradiance at n. packEnvSH already folds the cosine
// band constants A_l = {π, 2π/3, π/4} into the coefficients, so only the
// plain real-SH basis Y_lm(n) is applied here (02 IBL fix: the previous
// constants multiplied A_l a second time).
vec3 a3dFoldedSH9(vec3 n, vec4 sh[7]) {
  n = normalize(n);
  float x = n.x, y = n.y, z = n.z;
  vec3 c0 = sh[0].xyz;
  vec3 c1 = vec3(sh[0].w, sh[1].x, sh[1].y);
  vec3 c2 = vec3(sh[1].z, sh[1].w, sh[2].x);
  vec3 c3 = sh[2].yzw;
  vec3 c4 = sh[3].xyz;
  vec3 c5 = vec3(sh[3].w, sh[4].x, sh[4].y);
  vec3 c6 = vec3(sh[4].z, sh[4].w, sh[5].x);
  vec3 c7 = sh[5].yzw;
  vec3 c8 = sh[6].xyz;
  vec3 E = c0 * 0.282095;
  E += c1 * (-0.488603 * y) + c2 * (0.488603 * z) + c3 * (-0.488603 * x);
  E += c4 * (1.092548 * x * y) + c5 * (1.092548 * y * z);
  E += c6 * (0.315392 * (3.0 * z * z - 1.0));
  E += c7 * (1.092548 * x * z) + c8 * (0.546274 * (x * x - y * y));
  return max(E, vec3(0.0));
}

vec3 a3dSH9Irradiance(vec3 n) {
  return a3dFoldedSH9(n, u_envSH);
}

vec3 a3dIndirectDiffuseIrradiance(vec3 n) {
  vec3 E = a3dSH9Irradiance(mat3(u_envOrientation) * n) * u_envDiffuseIntensity;
  E += u_ambientIrradiance;
  E += a3dFoldedSH9(n, u_lightSH) + mix(u_hemiGround, u_hemiSky, dot(n, u_hemiDirection) * 0.5 + 0.5);
  return E; // caller multiplies by kd*albedo/PI and ao
}

vec3 a3dEnvSpecularRadiance(vec3 n, vec3 v, float r) {
  vec3 R = reflect(-v, n);
  R = normalize(mix(R, n, r * r * r * r)); // three getIBLRadiance bend
  return a3dProbeRadiance(R, r);
}

// Lagarde 2014 specular occlusion.
float a3dSpecularOcclusion(float NoV, float ao, float r) {
  return clamp(pow(NoV + ao, exp2(-16.0 * r - 1.0)) - 1.0 + ao, 0.0, 1.0);
}

float a3dHorizonOcclusion(vec3 R, vec3 Ng) {
  float h = min(1.0 + dot(R, Ng), 1.0);
  return h * h;
}

// DFG LUT (Karis): texelFetch at (ndv, roughness) → (scale, bias) on F0.
vec2 a3d_dfg(float ndv, float roughness) {
  return texture(u_envDfgLut, vec2(clamp(ndv, 0.0, 1.0), clamp(roughness, 0.0, 1.0))).rg;
}

vec3 a3d_iblSpecular(vec3 n, vec3 v, float roughness, vec3 f0) {
  vec2 dfg = a3d_dfg(max(dot(n, v), 0.0), roughness);
  return a3dEnvSpecularRadiance(n, v, roughness) * (f0 * dfg.x + dfg.y);
}

// Fresnel for the diffuse lobe (roughness-aware Schlick).
vec3 a3d_iblDiffuseFresnel(vec3 f0, float roughness, float ndv) {
  vec3 fr = max(vec3(1.0 - roughness), f0) - f0;
  return f0 + fr * pow(1.0 - ndv, 5.0);
}
`;

/**
 * a3d_prd02_lighting_ibl_call — the E3 stage-2b replacement
 * `fragment:indirect` body (statements only; spliced inside `main` where
 * `V`, `N`, `material`, `indirectDiffuse` and `indirectSpecular` exist).
 * The C-02 generator emits this INSTEAD of its default indirect body under
 * the E3 conjunction — never in addition to it — so ambient, sampled and
 * procedural terms cannot stack.
 *
 * Units: `a3dIndirectDiffuseIrradiance` sums the SH9/hemisphere irradiance
 * with `u_ambientIrradiance`, which the packer stores as exit radiance
 * (already x1/pi, `ambientToExitRadiance`). The ambient term is therefore
 * split back out of the irradiance fed to the r185 multiscatter helpers
 * (which divide by pi) and applied once as exit radiance. `a3dEnvIrradiance`
 * keeps the name/scale the C-03 lobe IBL calls read from the default body
 * (true irradiance, cf. `PI * a3dSampleEnvironment(N, 8.0)` there).
 *
 * LIGHT-05/08: the hemisphere pair (true irradiance, no 1/pi) is split out the
 * same way and applied as a plain Lambert term, as three.js r185 does for
 * `HemisphereLight` (it joins `irradiance`, never `iblIrradiance`), so it
 * does not feed the multiscatter energy terms of the probe.
 */
export const LIGHTING_IBL_CALL_GLSL = /* glsl */ `
vec3 a3dPrd02Irradiance = a3dIndirectDiffuseIrradiance(N);
vec3 a3dHemiIrradiance = a3dFoldedSH9(N, u_lightSH) + mix(u_hemiGround, u_hemiSky, dot(N, u_hemiDirection) * 0.5 + 0.5);
vec3 a3dEnvIrradiance = max(a3dPrd02Irradiance - u_ambientIrradiance - a3dHemiIrradiance, vec3(0.0));
#ifdef A3D_LOCAL_DIFFUSE_IRRADIANCE
a3dEnvIrradiance = a3dLocalDiffuseBlend(a3dEnvIrradiance, v_worldPosition, N);
#endif
indirectDiffuse += a3dIndirectDiffuse(a3dEnvIrradiance, V, N, material);
indirectDiffuse += (u_ambientIrradiance + a3dHemiIrradiance * 0.31830989) * material.diffuseContribution;
vec3 a3dPrd02SpecularRadiance = a3dEnvSpecularRadiance(N, V, material.roughness);
#ifdef A3D_LOCAL_PROBE
a3dPrd02SpecularRadiance = a3dPrd02SpecularRadiance * a3d_probeGlobalWeight()
  + a3d_probeSpecular(v_worldPosition, reflect(-V, N), material.roughness) * u_a3dLocalProbeIntensity;
#endif
indirectSpecular += a3dIndirectSpecular(a3dPrd02SpecularRadiance, a3dEnvIrradiance, V, N, material);
`;
