// GLSL ES sources for `UniversalOctahedralImpostor.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const UNIVERSAL_IMPOSTOR_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.universal-octahedral-impostor — 64/144-view parallax + dynamic relighting + wind sway.

layout(location = 0) in vec2 a_quad;
layout(location = 1) in vec4 a_instancePosScale;
layout(location = 2) in vec4 a_instanceTintYaw;

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_impostorParams;
uniform vec4 u_windDirShadow;

out vec2 v_localUv;
out vec2 v_octUv;
out vec3 v_viewObj;
out vec3 v_tint;
out float v_cameraDist;

vec2 a3dOctEncode(vec3 d) {
  vec3 v = normalize(vec3(d.x, max(d.y, 0.0), d.z));
  float l1 = abs(v.x) + v.y + abs(v.z);
  vec2 p = v.xz / max(l1, 1e-6);
  return vec2(p.x + p.y, p.x - p.y) * 0.5 + 0.5;
}

void main() {
  vec3 center = a_instancePosScale.xyz;
  float radius = u_impostorParams.y * a_instancePosScale.w;
  vec3 toCam = u_cameraPosition - center;
  v_cameraDist = length(toCam);
  vec3 fwd = normalize(toCam + vec3(0.0, 1e-5, 0.0));
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, right);

  float yaw = a_instanceTintYaw.w;
  float c = cos(-yaw);
  float s = sin(-yaw);
  vec3 viewObj = normalize(vec3(toCam.x * c + toCam.z * s, toCam.y, -toCam.x * s + toCam.z * c));

  float swayHeight = clamp(a_quad.y * 0.5 + 0.5, 0.0, 1.0);
  float swayPhase = sin(u_time * 1.9 + center.x * 0.37 + center.z * 0.29) * u_impostorParams.w * swayHeight * swayHeight;
  vec3 windOffset = vec3(u_windDirShadow.x, 0.0, u_windDirShadow.y) * swayPhase * radius * 0.14;
  vec3 worldPos = center + right * (a_quad.x * radius) + up * (a_quad.y * radius) + windOffset;

  v_localUv = a_quad * 0.5 + 0.5;
  v_octUv = a3dOctEncode(viewObj);
  v_viewObj = viewObj;
  v_tint = a_instanceTintYaw.rgb;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const UNIVERSAL_IMPOSTOR_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.universal-octahedral-impostor — 3-view per-pixel depth parallax, distance-adaptive alpha & relighting.

in vec2 v_localUv;
in vec2 v_octUv;
in vec3 v_viewObj;
in vec3 v_tint;
in float v_cameraDist;

uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec4 u_impostorParams;
uniform vec4 u_alphaParams;
uniform vec4 u_windDirShadow;
uniform sampler2D u_impostorAlbedo;
uniform sampler2D u_impostorNormalDepth;

out vec4 o_color;

vec2 a3dParallaxTileUv(vec2 cell, float g, vec2 localUv) {
  vec2 baseUv = (cell + clamp(localUv, vec2(0.002), vec2(0.998))) / g;
  float depth = texture(u_impostorNormalDepth, baseUv).b;
  vec2 cellUv = cell / max(g - 1.0, 1.0);
  vec2 parallaxDelta = (v_octUv - cellUv) * (depth - 0.5) * u_impostorParams.z;
  return (cell + clamp(localUv + parallaxDelta, vec2(0.002), vec2(0.998))) / g;
}

float a3dDistanceAlphaCutoff(float dist) {
  float t = clamp((dist - u_alphaParams.z) / max(u_alphaParams.w - u_alphaParams.z, 1.0), 0.0, 1.0);
  float s = t * t * (3.0 - 2.0 * t);
  return mix(u_alphaParams.x, u_alphaParams.y, s);
}

void main() {
  float g = max(u_impostorParams.x, 2.0);
  vec2 gp = clamp(v_octUv * (g - 1.0), vec2(0.0), vec2(g - 1.0001));
  vec2 c0 = floor(gp);
  vec2 f = gp - c0;
  vec2 c1 = f.x >= f.y ? c0 + vec2(1.0, 0.0) : c0 + vec2(0.0, 1.0);
  vec2 c2 = c0 + vec2(1.0, 1.0);
  vec3 w = f.x >= f.y ? vec3(1.0 - f.x, f.x - f.y, f.y) : vec3(1.0 - f.y, f.y - f.x, f.x);

  vec2 uv0 = a3dParallaxTileUv(c0, g, v_localUv);
  vec2 uv1 = a3dParallaxTileUv(c1, g, v_localUv);
  vec2 uv2 = a3dParallaxTileUv(c2, g, v_localUv);

  vec4 alb = texture(u_impostorAlbedo, uv0) * w.x + texture(u_impostorAlbedo, uv1) * w.y + texture(u_impostorAlbedo, uv2) * w.z;
  if (alb.a < a3dDistanceAlphaCutoff(v_cameraDist)) discard;

  vec4 nd = texture(u_impostorNormalDepth, uv0) * w.x + texture(u_impostorNormalDepth, uv1) * w.y + texture(u_impostorNormalDepth, uv2) * w.z;
  vec3 N = normalize(vec3(nd.x * 2.0 - 1.0, nd.y * 2.0 - 1.0, nd.a * 2.0 - 1.0));
  vec3 L = normalize(u_sunDirection);
  float ndl = max(dot(N, L), 0.0) * clamp(u_windDirShadow.z, 0.15, 1.0);
  float wrapSss = clamp((dot(-N, L) + 0.35) / 1.35, 0.0, 1.0) * 0.22;
  vec3 hemi = mix(vec3(0.14, 0.15, 0.12), u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  o_color = vec4(alb.rgb * v_tint * (hemi + u_sunColor * (ndl + wrapSss)), 1.0);
}
`;
