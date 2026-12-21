// GLSL ES sources for `SkyClouds.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

import type { SkyAerialShaderOptions } from "../SkyClouds";

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const CLOUDS_COMPOSITE_FRAGMENT_GLSL_TEMPLATE = (skyCloudsCompositeMarker: unknown): string => /* glsl */ `#version 300 es
// ${skyCloudsCompositeMarker} fragment
precision highp float;
uniform sampler2D u_clouds;
in vec2 v_clip;
layout(location=0) out vec4 o_color;
void main() {
  // Premultiplied (scattered radiance, coverage) from the reduced-resolution raymarch. Four bilinear taps at diagonal
  // 0.75-texel offsets form a 4x4 tent filter: it upsamples smoothly and removes the per-pixel jitter pattern of the
  // march (the deck is low-frequency, so no cloud detail is lost at this radius).
  vec2 uv = v_clip * 0.5 + 0.5;
  vec2 o = 0.75 / vec2(textureSize(u_clouds, 0));
  vec4 c = texture(u_clouds, uv + vec2(-o.x, -o.y)) + texture(u_clouds, uv + vec2(o.x, -o.y))
         + texture(u_clouds, uv + vec2(-o.x, o.y)) + texture(u_clouds, uv + vec2(o.x, o.y));
  o_color = max(c * 0.25, vec4(0.0));
}
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const CLOUDS_RESOLVE_FRAGMENT_GLSL_TEMPLATE = (skyCloudsResolveMarker: unknown): string => /* glsl */ `#version 300 es
// ${skyCloudsResolveMarker} fragment
precision highp float;
uniform sampler2D u_current;
uniform sampler2D u_history;
uniform mat4 u_invViewProj;
uniform mat4 u_prevViewProj;
uniform vec3 u_cameraPosition;
uniform vec4 u_taaParams;
in vec2 v_clip;
layout(location=0) out vec4 o_color;
void main() {
  ivec2 size = textureSize(u_current, 0);
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 cur = texelFetch(u_current, px, 0);
  vec4 lo = cur;
  vec4 hi = cur;
  for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    vec4 c = texelFetch(u_current, clamp(px + ivec2(dx, dy), ivec2(0), size - 1), 0);
    lo = min(lo, c);
    hi = max(hi, c);
  }
  if (u_taaParams.y < 0.5) { o_color = cur; return; }
  vec4 fw = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nw = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 dir = normalize(fw.xyz / fw.w - nw.xyz / nw.w);
  vec4 pc = u_prevViewProj * vec4(u_cameraPosition + dir * u_taaParams.z, 1.0);
  if (pc.w <= 1e-4) { o_color = cur; return; }
  vec2 uv = pc.xy / pc.w * 0.5 + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { o_color = cur; return; }
  vec4 hist = clamp(texture(u_history, uv), lo, hi);
  o_color = mix(hist, cur, u_taaParams.x);
}
`;

/**
 * GLSL 300 es aerial-perspective / cloud-shadow apply fragment of one stage and term set. `chunks` are the shared
 * Hillaire medium and cloud density / sun-transmittance GLSL functions (`SkyClouds.ts` passes them in).
 */
export const skyAerialFragmentGlslSource = (
  marker: string,
  options: SkyAerialShaderOptions,
  chunks: { readonly hillaire: string; readonly cloudDensity: string; readonly cloudSunTransmittance: string }
): string => {
  const multiply = options.stage === "multiply";
  const shadows = options.cloudShadows && multiply;
  const neutral = multiply ? "vec4(1.0)" : "vec4(0.0, 0.0, 0.0, 0.0)";
  return `#version 300 es
// ${marker} ${options.stage} fragment
precision highp float;
uniform mat4 u_invViewProj;
uniform vec3 u_cameraPosition;
uniform vec3 u_cameraForward;
uniform vec4 u_depthLinearize;
uniform vec4 u_apParams;
uniform vec3 u_sunDirection;
uniform highp sampler2D u_sceneDepth;
${options.aerial ? `uniform vec4 u_planetRadii;
uniform vec4 u_rayleigh;
uniform vec4 u_mieScatter;
uniform vec4 u_mieExtinct;
uniform vec4 u_ozone;
uniform vec4 u_ozoneGround;
uniform vec4 u_solar;
${chunks.hillaire}` : ""}
${shadows ? `uniform vec4 u_wind;
uniform vec4 u_cloudLayer;
uniform vec4 u_cloudShape;
uniform vec4 u_cloudMisc;
${chunks.cloudDensity}
${chunks.cloudSunTransmittance}` : ""}
in vec2 v_clip;
layout(location=0) out vec4 o_color;

float a3dSceneViewZ(float depth) {
  if (u_depthLinearize.w == 2.0) return u_depthLinearize.x * pow(u_depthLinearize.y / u_depthLinearize.x, depth);
  if (u_depthLinearize.w > 0.5) depth = 1.0 - depth;
  if (u_depthLinearize.z > 0.5) return mix(u_depthLinearize.x, u_depthLinearize.y, depth);
  return u_depthLinearize.x * u_depthLinearize.y / max(u_depthLinearize.y - depth * (u_depthLinearize.y - u_depthLinearize.x), 1e-4);
}
${options.aerial && multiply ? `
vec3 a3dAerialTransmittance(vec3 d, float distanceKm) {
  float r0 = u_planetRadii.x + u_planetRadii.z;
  float ds = max(distanceKm, 0.0) / 8.0;
  vec3 tau = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float t = (float(i) + 0.5) * ds;
    vec3 pos = vec3(d.x * t, r0 + d.y * t, d.z * t);
    vec3 sS; vec3 sT; vec3 rS; vec3 mS;
    a3dHillaireMedium(max(0.0, length(pos) - u_planetRadii.x), u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w, sS, sT, rS, mS);
    tau += sT * ds;
  }
  return exp(-tau);
}` : ""}
${shadows ? `
// World position of the depth texel at pixel px (clip from the pixel centre).
vec3 a3dDepthWorld(ivec2 px, vec2 size) {
  ivec2 c = clamp(px, ivec2(0), ivec2(size) - 1);
  float z = a3dSceneViewZ(texelFetch(u_sceneDepth, c, 0).r);
  vec2 clip = (vec2(c) + 0.5) / size * 2.0 - 1.0;
  vec4 fw = u_invViewProj * vec4(clip, 1.0, 1.0);
  vec4 nw = u_invViewProj * vec4(clip, 0.0, 1.0);
  vec3 dir = normalize(fw.xyz / fw.w - nw.xyz / nw.w);
  return u_cameraPosition + dir * (z / max(dot(dir, normalize(u_cameraForward)), 1e-3));
}
// Surface normal from the depth copy. Fixed-point depth steps grow with distance (tens of metres at kilometres), so
// the finite-difference baseline grows with distance and, per axis, the one-sided difference that stays on the
// surface (smaller depth change) is used; the sign is chosen to face the camera.
vec3 a3dDepthNormal(vec3 p, float dist) {
  vec2 size = vec2(textureSize(u_sceneDepth, 0));
  ivec2 px = ivec2(gl_FragCoord.xy);
  int r = int(clamp(dist / 400.0, 1.0, 12.0));
  vec3 xp = a3dDepthWorld(px + ivec2(r, 0), size) - p, xm = p - a3dDepthWorld(px - ivec2(r, 0), size);
  vec3 yp = a3dDepthWorld(px + ivec2(0, r), size) - p, ym = p - a3dDepthWorld(px - ivec2(0, r), size);
  vec3 dx = dot(xp, xp) < dot(xm, xm) ? xp : xm;
  vec3 dy = dot(yp, yp) < dot(ym, ym) ? yp : ym;
  vec3 n = cross(dx, dy);
  if (dot(n, n) <= 1e-12) return vec3(0.0);
  n = normalize(n);
  return dot(n, u_cameraPosition - p) < 0.0 ? -n : n;
}
// Sun transmittance through the deck above worldPos (same density field the clouds draw), faded out at low sun. It
// only removes direct sunlight: surfaces turned away from the sun (their colour is sky light alone) keep it.
float a3dCloudGroundShadow(vec3 worldPos, float dist) {
  vec3 s = normalize(u_sunDirection);
  vec3 n = a3dDepthNormal(worldPos, dist);
  float direct = dot(n, n) > 0.0 ? smoothstep(0.0, 0.2, dot(n, s)) : 1.0;
  float fade = smoothstep(0.02, 0.16, s.y);
  return 1.0 - u_apParams.x * fade * direct * (1.0 - a3dCloudSunTransmittance(worldPos, s));
}` : ""}

void main() {
  float depth = texelFetch(u_sceneDepth, ivec2(gl_FragCoord.xy), 0).r;
  float viewZ = a3dSceneViewZ(depth);
  float stdDepth = u_depthLinearize.w > 0.5 && u_depthLinearize.w < 1.5 ? 1.0 - depth : depth;
  if (viewZ >= u_depthLinearize.y * u_apParams.z || (u_depthLinearize.w != 2.0 && stdDepth >= u_apParams.w)) { o_color = ${neutral}; return; }
  vec4 farW = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nearW = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 d = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  float dist = viewZ / max(dot(d, normalize(u_cameraForward)), 1e-3);
${multiply ? `  vec3 f = vec3(1.0);
${options.aerial ? "  f *= a3dAerialTransmittance(d, dist * u_apParams.y);\n" : ""}${shadows ? "  f *= a3dCloudGroundShadow(u_cameraPosition + d * dist, dist);\n" : ""}  o_color = vec4(f, 1.0);` : `  vec3 inscatter; vec3 transmittance;
  a3dHillaireAerialPerspective(d, dist * u_apParams.y, normalize(u_sunDirection), u_planetRadii, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround, u_solar, inscatter, transmittance);
  o_color = vec4(inscatter, 0.0);`}
}
`;
};

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const AERIAL_VERTEX_GLSL_TEMPLATE = (skyAerialMarker: unknown): string => /* glsl */ `#version 300 es
// ${skyAerialMarker} vertex
in vec2 a_pos;
out vec2 v_clip;
void main() {
  v_clip = a_pos;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;
