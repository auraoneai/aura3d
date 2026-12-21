// GLSL ES sources for `GpuCrowdVatImpostor.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const CROWD_VAT_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.crowd-vat — dual WebGL2 + WebGPU 1-draw-call instanced VAT crowd vertex shader.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in float a_vertexId;
layout(location = 4) in vec4 a_instancePosYaw;    // xyz = seat pos, w = yaw rad
layout(location = 5) in vec4 a_instanceAnim;      // x = clipA, y = clipB, z = blendWeight, w = phaseOffset
layout(location = 6) in vec4 a_instanceTintScale; // rgb = jersey tint, w = scale

uniform mat4 u_viewProjection;
uniform float u_time;
uniform vec4 u_vatLayout;
uniform vec4 u_clipRanges[8];
uniform sampler2D u_vatPositions;
uniform sampler2D u_vatNormals;

out vec3 v_worldPos;
out vec3 v_normal;
out vec3 v_tint;
out vec2 v_uv;

vec2 a3dVatUv(float vertexId, float globalFrame) {
  float w = max(u_vatLayout.x, 1.0);
  float h = max(u_vatLayout.y, 1.0);
  float rowsPerFrame = max(u_vatLayout.z, 1.0);
  float vx = mod(vertexId, w);
  float vy = floor(vertexId / w);
  float row = globalFrame * rowsPerFrame + vy;
  return vec2((vx + 0.5) / w, (row + 0.5) / h);
}

void a3dSampleVatClip(float vertexId, vec4 range, float phaseOffset, out vec3 posOut, out vec3 normOut) {
  float startF = range.x;
  float countF = max(range.y, 2.0);
  float dur = max(range.z, 0.001);
  float loopFlag = range.w;
  float localTime = u_time + phaseOffset;
  float tNorm = loopFlag > 0.5 ? fract(localTime / dur) : clamp(localTime / dur, 0.0, 1.0);
  float fExact = tNorm * (countF - 1.0);
  float f0 = floor(fExact);
  float f1 = min(countF - 1.0, f0 + 1.0);
  float frac = fExact - f0;

  vec2 uv0 = a3dVatUv(vertexId, startF + f0);
  vec2 uv1 = a3dVatUv(vertexId, startF + f1);
  vec3 p0 = textureLod(u_vatPositions, uv0, 0.0).xyz;
  vec3 p1 = textureLod(u_vatPositions, uv1, 0.0).xyz;
  vec3 n0 = textureLod(u_vatNormals, uv0, 0.0).xyz;
  vec3 n1 = textureLod(u_vatNormals, uv1, 0.0).xyz;

  posOut = mix(p0, p1, frac);
  normOut = normalize(mix(n0, n1, frac) + vec3(0.0, 1e-5, 0.0));
}

void main() {
  int idxA = clamp(int(floor(a_instanceAnim.x + 0.5)), 0, 7);
  int idxB = clamp(int(floor(a_instanceAnim.y + 0.5)), 0, 7);
  float blendW = clamp(a_instanceAnim.z, 0.0, 1.0);
  float phase = a_instanceAnim.w;

  vec3 posA; vec3 normA;
  vec3 posB; vec3 normB;
  a3dSampleVatClip(a_vertexId, u_clipRanges[idxA], phase, posA, normA);
  a3dSampleVatClip(a_vertexId, u_clipRanges[idxB], phase, posB, normB);

  vec3 localPos = mix(posA, posB, blendW) * a_instanceTintScale.w;
  vec3 localNorm = normalize(mix(normA, normB, blendW) + vec3(0.0, 1e-5, 0.0));

  float yaw = a_instancePosYaw.w;
  float c = cos(yaw);
  float s = sin(yaw);
  vec3 rotPos = vec3(localPos.x * c + localPos.z * s, localPos.y, -localPos.x * s + localPos.z * c);
  vec3 rotNorm = normalize(vec3(localNorm.x * c + localNorm.z * s, localNorm.y, -localNorm.x * s + localNorm.z * c));

  vec3 worldPos = a_instancePosYaw.xyz + rotPos;
  v_worldPos = worldPos;
  v_normal = rotNorm;
  v_tint = a_instanceTintScale.rgb;
  v_uv = a_uv;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const CROWD_VAT_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.crowd-vat — dual WebGL2 + WebGPU 1-draw-call instanced VAT crowd fragment shader.

in vec3 v_worldPos;
in vec3 v_normal;
in vec3 v_tint;
in vec2 v_uv;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;

out vec4 o_color;

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);

  float ndl = clamp((dot(N, L) + 0.15) / 1.15, 0.0, 1.0);
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  vec3 hemi = mix(v_tint * 0.25, u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 albedo = mix(vec3(0.24, 0.26, 0.30), v_tint, smoothstep(0.18, 0.32, v_uv.x));
  vec3 color = albedo * (hemi + u_sunColor * ndl) + u_sunColor * (rim * 0.14);
  o_color = vec4(color, 1.0);
}
`;

export const CROWD_IMPOSTOR_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.crowd-impostor — dual WebGL2 + WebGPU 1-draw-call animated octahedral impostor far-LOD (10k-100k crowd).

layout(location = 0) in vec2 a_quad;              // [-1..1] x [-1..1]
layout(location = 1) in vec4 a_instancePosYaw;    // xyz = center, w = yaw
layout(location = 2) in vec4 a_instanceAnim;      // x = clipIdx, y = speed, z = excitement, w = phaseOffset
layout(location = 3) in vec4 a_instanceTintScale; // rgb = tint, w = scale

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_impostorLayout;
uniform vec4 u_lodFadeParams;

out vec2 v_localUv;
out vec2 v_octUv;
out float v_poseLayer;
out float v_fade;
out vec3 v_tint;

vec2 a3dHemiOctEncode(vec3 d) {
  vec3 v = normalize(vec3(d.x, max(d.y, 0.0), d.z));
  float l1 = abs(v.x) + abs(v.y) + abs(v.z);
  vec2 p = v.xz / max(l1, 1e-6);
  return vec2(p.x + p.y, p.x - p.y) * 0.5 + 0.5;
}

void main() {
  vec3 center = a_instancePosYaw.xyz + vec3(0.0, u_impostorLayout.w * a_instanceTintScale.w * 0.72, 0.0);
  vec3 toCam = u_cameraPosition - center;
  float dist = length(toCam);
  vec3 horiz = vec3(toCam.x, 0.0, toCam.z);
  vec3 fwd = dot(horiz, horiz) > 1e-8 ? normalize(horiz) : vec3(0.0, 0.0, 1.0);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, right);

  float yaw = a_instancePosYaw.w;
  float c = cos(-yaw);
  float s = sin(-yaw);
  vec3 viewObj = vec3(toCam.x * c + toCam.z * s, toCam.y, -toCam.x * s + toCam.z * c);

  float radius = u_impostorLayout.w * a_instanceTintScale.w;
  vec3 worldPos = center + right * (a_quad.x * radius) + up * (a_quad.y * radius);

  float framesPerClip = max(u_impostorLayout.y, 1.0);
  float clipIdx = floor(a_instanceAnim.x + 0.5);
  float animF = floor(fract((u_time * max(a_instanceAnim.y, 0.25) + a_instanceAnim.w) * 0.5) * framesPerClip);
  v_poseLayer = clamp(clipIdx * framesPerClip + animF, 0.0, max(u_impostorLayout.z - 1.0, 0.0));

  float enterFade = smoothstep(u_lodFadeParams.x, u_lodFadeParams.x + max(u_lodFadeParams.y, 1.0), dist);
  float exitFade = 1.0 - smoothstep(u_lodFadeParams.z * 0.9, u_lodFadeParams.z, dist);
  v_fade = enterFade * exitFade;
  v_octUv = a3dHemiOctEncode(viewObj);
  v_localUv = a_quad * 0.5 + 0.5;
  v_tint = a_instanceTintScale.rgb;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const CROWD_IMPOSTOR_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// wp10.crowd-impostor — animated octahedral impostor fragment shader with Bayer crossfade & dynamic sun relighting.

in vec2 v_localUv;
in vec2 v_octUv;
in float v_poseLayer;
in float v_fade;
in vec3 v_tint;

uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec4 u_impostorLayout;
uniform vec4 u_lodFadeParams;
uniform sampler2D u_impostorAlbedo;
uniform sampler2D u_impostorNormalDepth;

out vec4 o_color;

float a3dCrowdBayer4(vec2 fc) {
  ivec2 p = ivec2(fc) & 3;
  const mat4 b = mat4(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (b[p.x][p.y] + 0.5) / 16.0;
}

void main() {
  if (a3dCrowdBayer4(gl_FragCoord.xy) > v_fade) discard;
  float g = max(u_impostorLayout.x, 1.0);
  float totalLayers = max(u_impostorLayout.z, 1.0);
  vec2 cell = clamp(floor(v_octUv * g), vec2(0.0), vec2(g - 1.0));
  vec2 tileUv = clamp(v_localUv, vec2(0.001), vec2(0.999));
  float atlasU = (cell.x + tileUv.x) / g;
  float atlasV = ((v_poseLayer * g + cell.y) + tileUv.y) / (g * totalLayers);
  vec2 uv = vec2(atlasU, atlasV);

  vec4 alb = texture(u_impostorAlbedo, uv);
  if (alb.a < u_lodFadeParams.w) discard;
  vec4 nd = texture(u_impostorNormalDepth, uv);
  vec2 nxy = nd.xy * 2.0 - 1.0;
  vec3 N = normalize(vec3(nxy, sqrt(max(1.0 - dot(nxy, nxy), 0.01))));
  vec3 L = normalize(u_sunDirection);
  float ndl = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
  vec3 hemi = mix(v_tint * 0.28, u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  o_color = vec4(alb.rgb * v_tint * (hemi + u_sunColor * ndl), 1.0);
}
`;
