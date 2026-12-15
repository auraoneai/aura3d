/**
 * `fog_default` chunk — default `fragment:fog` body helpers.
 * Linear, exponential and exp2 fog plus a simple height falloff; the `"volumetric"`
 * variant and wetness are lane 07's C-21 hook — the default emits the linear
 * form under FOG_LINEAR and exp2 under FOG_EXP2 (height falls back to exp2).
 */

export const FOG_DEFAULT_CHUNK_GLSL = /* glsl */ `
#if defined(FOG_LINEAR) || defined(FOG_EXP) || defined(FOG_EXP2) || defined(FOG_HEIGHT)
uniform vec3 u_fogColor;
uniform vec2 u_fogRange;    // near, far
uniform float u_fogDensity;
uniform float u_fogSelection;
uniform float u_fogHeightFalloff;
float a3dFogFactor(float depth, float height) {
#ifdef FOG_LINEAR
  if (u_fogSelection >= 2.0) return clamp((depth - u_fogRange.x) / max(u_fogRange.y - u_fogRange.x, 0.0001), 0.0, 1.0);
  return smoothstep(0.0, 1.0, (depth - u_fogRange.x) / max(u_fogRange.y - u_fogRange.x, 0.0001));
#else
  float density = u_fogDensity;
#if defined(FOG_HEIGHT) || defined(FOG_EXP)
  density *= exp(-max(height, 0.0) * u_fogHeightFalloff);
#endif
  float d = density * depth;
#ifdef FOG_EXP
  return 1.0 - exp(-max(d, 0.0));
#else
  return clamp(1.0 - exp(-d * d), 0.0, 1.0);
#endif
#endif
}
vec3 a3dApplyFog(vec3 color, float depth, vec3 worldPosition) {
  float fogDepth = mod(u_fogSelection, 2.0) >= 1.0 ? length(worldPosition - u_cameraPositionNear.xyz) : depth;
  float f = a3dFogFactor(fogDepth, worldPosition.y);
  return mix(color, u_fogColor, f);
}
#endif
`;
