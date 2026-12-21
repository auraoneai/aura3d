// GLSL ES sources for `ProceduralTreeGenerator.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const TREE_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.procedural-tree — dual WebGL2 + WebGPU wind-animated procedural tree shader marker.

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec3 a_color;
layout(location = 4) in float a_windWeight;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform float u_time;
uniform vec4 u_windParams;
uniform vec4 u_foliageParams;

out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
out vec3 v_color;
out float v_windWeight;

void main() {
  vec4 world4 = u_modelMatrix * vec4(a_position, 1.0);
  vec3 worldPos = world4.xyz;
  vec2 windDir = normalize(u_windParams.xy + vec2(1e-5, 0.0));
  float strength = u_windParams.z * u_foliageParams.w;
  float w = clamp(a_windWeight, 0.0, 1.0);

  // Trunk/branch harmonic sway + high-frequency leaf flutter weighted by a_windWeight.
  float phase = dot(worldPos.xz, windDir) * u_windParams.w - u_time * 1.65;
  float sway = (0.55 + 0.45 * sin(phase) + 0.2 * sin(phase * 2.3)) * strength * w * w;
  float flutter = sin(u_time * 7.2 + dot(a_position, vec3(3.1, 2.7, 3.7))) * 0.045 * strength * w * u_foliageParams.x;

  worldPos.xz += windDir * (sway * 0.55) + vec2(-windDir.y, windDir.x) * flutter;
  worldPos.y += flutter * 0.35 - sway * sway * 0.06;

  v_worldPos = worldPos;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  v_color = a_color;
  v_windWeight = w;
  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const TREE_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.procedural-tree — dual WebGL2 + WebGPU wind-animated procedural tree shader marker.

in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
in vec3 v_color;
in float v_windWeight;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec4 u_foliageParams;

out vec4 o_color;

float a3dTreeHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float a3dTreeNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(a3dTreeHash21(i), a3dTreeHash21(i + vec2(1.0, 0.0)), u.x),
    mix(a3dTreeHash21(i + vec2(0.0, 1.0)), a3dTreeHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec2 a3dTreeLeafBlade(vec2 uv, vec2 pivot, float angle, vec2 scale, float lobeFreq, float lobeAmp) {
  vec2 d = uv - pivot;
  float ca = cos(angle);
  float sa = sin(angle);
  vec2 p = vec2(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
  float lx = p.x / scale.x;
  float ly = p.y / scale.y;
  if (ly < -0.05 || ly > 1.06) return vec2(0.0);
  float t = clamp(ly, 0.0, 1.0);
  float baseCurve = pow(max(sin(t * 3.14159265), 0.0), 0.65) * (0.72 + 0.36 * smoothstep(0.0, 0.65, t));
  float halfW = max(0.02, baseCurve + lobeAmp * sin(t * lobeFreq - 0.5) * sin(t * 3.14159265));
  float edge = 1.0 - abs(lx) / halfW;
  float yCaps = smoothstep(-0.02, 0.08, ly) * smoothstep(1.04, 0.90, ly);
  float cov = clamp(smoothstep(-0.06, 0.22, edge) * yCaps, 0.0, 1.0);
  float midrib = exp(-abs(lx) * 24.0) * smoothstep(0.0, 0.1, t) * smoothstep(1.0, 0.15, t);
  float lat = pow(max(0.0, 1.0 - abs(fract(t * 14.0 - abs(lx) * 9.0) - 0.5) * 4.5), 2.0) * (1.0 - abs(lx) / max(halfW, 0.05));
  float vein = clamp(midrib * 0.85 + lat * 0.42, 0.0, 1.0) * cov;
  return vec2(cov, vein);
}

void main() {
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 albedo = v_color;
  float veinMask = 0.0;

  // Procedural multi-leaflet botanical spray cutout with distance-adaptive alpha threshold.
  if (u_foliageParams.x > 0.5) {
    float cov = 0.0;
    float shade = 1.0;
    vec2 b0 = a3dTreeLeafBlade(v_uv, vec2(0.48, 0.18), 0.90, vec2(0.22, 0.42), 16.0, 0.22);
    vec2 b1 = a3dTreeLeafBlade(v_uv, vec2(0.52, 0.22), -0.86, vec2(0.22, 0.42), 16.0, 0.22);
    vec2 b2 = a3dTreeLeafBlade(v_uv, vec2(0.48, 0.42), 0.54, vec2(0.24, 0.45), 16.0, 0.22);
    vec2 b3 = a3dTreeLeafBlade(v_uv, vec2(0.52, 0.46), -0.52, vec2(0.24, 0.45), 16.0, 0.22);
    vec2 b4 = a3dTreeLeafBlade(v_uv, vec2(0.50, 0.50), 0.04, vec2(0.25, 0.44), 16.0, 0.22);
    if (b0.x > cov) { cov = b0.x; veinMask = b0.y; shade = 0.85; }
    if (b1.x > cov) { cov = b1.x; veinMask = b1.y; shade = 0.89; }
    if (b2.x > cov) { cov = b2.x; veinMask = b2.y; shade = 0.98; }
    if (b3.x > cov) { cov = b3.x; veinMask = b3.y; shade = 1.02; }
    if (b4.x > cov) { cov = b4.x; veinMask = b4.y; shade = 1.12; }
    float stem = smoothstep(0.024, 0.008, abs(v_uv.x - 0.5 - 0.015 * sin(v_uv.y * 5.0))) * smoothstep(0.02, 0.08, v_uv.y) * smoothstep(0.76, 0.66, v_uv.y);
    cov = max(cov, stem * 0.85);
    float borderFade = smoothstep(0.0, 0.045, v_uv.x) * smoothstep(0.0, 0.045, 1.0 - v_uv.x)
                     * smoothstep(0.0, 0.045, v_uv.y) * smoothstep(0.0, 0.045, 1.0 - v_uv.y);
    cov *= borderFade;

    float camDist = length(u_cameraPosition - v_worldPos);
    float distFactor = smoothstep(35.0, 180.0, camDist);
    float adaptiveCutoff = mix(u_foliageParams.z, u_foliageParams.z * 0.34, distFactor);
    if (cov < adaptiveCutoff) discard;

    albedo = v_color * shade * mix(vec3(1.0), vec3(1.14, 1.18, 0.82), veinMask * 0.45);
  } else {
    // Grooved vertical bark fissures + crevice moss + root-flare darkening.
    vec2 bUv = vec2(v_uv.x * 16.0, v_uv.y * 4.2);
    float groove = a3dTreeNoise2(bUv) * 0.65 + a3dTreeNoise2(bUv * 2.3 + vec2(3.1, 1.7)) * 0.35;
    float grooveDx = a3dTreeNoise2(bUv + vec2(0.18, 0.0)) * 0.65 + a3dTreeNoise2((bUv + vec2(0.18, 0.0)) * 2.3 + vec2(3.1, 1.7)) * 0.35;
    float grooveDy = a3dTreeNoise2(bUv + vec2(0.0, 0.18)) * 0.65 + a3dTreeNoise2((bUv + vec2(0.0, 0.18)) * 2.3 + vec2(3.1, 1.7)) * 0.35;
    vec3 upRef = abs(N.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(upRef, N));
    vec3 B = cross(N, T);
    N = normalize(N + (T * (groove - grooveDx) + B * (groove - grooveDy)) * 1.45);
    float creviceAo = mix(0.58, 1.08, smoothstep(0.22, 0.82, groove));
    float rootDark = mix(0.52, 1.0, smoothstep(0.0, 0.24, v_uv.y));
    float mossNoise = a3dTreeNoise2(v_worldPos.xz * 2.4 + vec2(v_worldPos.y * 1.5, 0.0));
    float mossMask = clamp((smoothstep(0.2, 0.75, N.y) * 0.6 + (1.0 - groove) * 0.45 * (1.0 - smoothstep(0.0, 0.55, v_uv.y))) * smoothstep(0.35, 0.75, mossNoise) * 0.65, 0.0, 0.8);
    albedo = mix(v_color * creviceAo, vec3(0.12, 0.27, 0.08), mossMask) * rootDark;
  }

  float wrap = 0.32 * u_foliageParams.x;
  float ndl = clamp((dot(N, L) + wrap) / (1.0 + wrap), 0.0, 1.0);
  float backLight = pow(max(dot(-L, V), 0.0), 3.0) * u_foliageParams.x * u_foliageParams.y * (0.78 + 0.42 * veinMask);
  vec3 sss = albedo * vec3(1.28, 1.16, 0.46) * backLight * u_sunColor;
  vec3 hemi = mix(albedo * 0.26, u_skyColor * 0.48, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  float ao = mix(0.76, 1.0, v_windWeight);

  vec3 color = (albedo * (hemi + u_sunColor * ndl) + sss) * ao;
  o_color = vec4(color, 1.0);
}
`;

export const FOREST_IMPOSTOR_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.forest-impostor — dual WebGL2 + WebGPU 10k-1M horizon forest impostor marker.

layout(location = 0) in vec2 a_quad;             // [-1..1] x [0..1]
layout(location = 1) in vec4 a_instancePosScale; // [x, y, z, scale]
layout(location = 2) in vec2 a_instanceMeta;     // [yaw, colorVar]

uniform mat4 u_viewProjection;
uniform vec3 u_cameraPosition;
uniform float u_time;
uniform vec4 u_windParams;
uniform vec4 u_lodDistances;

out vec2 v_uv;
out float v_fade;
out float v_colorVar;

void main() {
  vec3 basePos = a_instancePosScale.xyz;
  float s = a_instancePosScale.w;
  vec3 toCam = u_cameraPosition - basePos;
  vec3 horiz = vec3(toCam.x, 0.0, toCam.z);
  vec3 fwd = dot(horiz, horiz) > 1e-8 ? normalize(horiz) : vec3(0.0, 0.0, 1.0);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));

  float sway = sin(u_time * 1.4 + dot(basePos.xz, vec2(0.17, 0.29))) * u_windParams.z * 0.22 * a_quad.y * a_quad.y;
  vec3 worldPos = basePos
    + right * (a_quad.x * 3.2 * s + sway)
    + vec3(0.0, a_quad.y * 7.5 * s, 0.0);

  float d = length(toCam);
  float enterFade = smoothstep(u_lodDistances.x, u_lodDistances.x + max(u_lodDistances.w, 1.0), d);
  float exitFade = 1.0 - smoothstep(u_lodDistances.z * 0.88, u_lodDistances.z, d);
  v_fade = enterFade * exitFade;
  v_uv = vec2(a_quad.x * 0.5 + 0.5, a_quad.y);
  v_colorVar = a_instanceMeta.y;

  gl_Position = u_viewProjection * vec4(worldPos, 1.0);
}
`;

export const FOREST_IMPOSTOR_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// prd10.forest-impostor — dual WebGL2 + WebGPU 10k-1M horizon forest impostor marker.

in vec2 v_uv;
in float v_fade;
in float v_colorVar;

uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec3 u_canopyColor;
uniform vec3 u_trunkColor;

out vec4 o_color;

float a3dForestBayer4(vec2 fragCoord) {
  ivec2 p = ivec2(fragCoord) & 3;
  const mat4 b = mat4(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (b[p.x][p.y] + 0.5) / 16.0;
}

void main() {
  if (a3dForestBayer4(gl_FragCoord.xy) > v_fade) discard;

  // Procedural spherical canopy + vertical trunk silhouette for zero-texture horizon forests.
  vec2 crownP = (v_uv - vec2(0.5, 0.62)) / vec2(0.42, 0.36);
  float crownR2 = dot(crownP, crownP);
  float edgeRipple = 0.14 * sin(atan(crownP.y, crownP.x) * 7.0 + v_colorVar * 19.0);
  bool inCrown = crownR2 < (1.0 + edgeRipple);
  bool inTrunk = abs(v_uv.x - 0.5) < mix(0.06, 0.03, v_uv.y) && v_uv.y < 0.42;

  if (!inCrown && !inTrunk) discard;

  vec3 L = normalize(u_sunDirection);
  vec3 N = inCrown
    ? normalize(vec3(crownP.x, crownP.y + 0.35, sqrt(max(1.0 - min(crownR2, 0.99), 0.01))))
    : normalize(vec3((v_uv.x - 0.5) * 14.0, 0.1, 1.0));

  vec3 base = inCrown
    ? u_canopyColor * (0.86 + 0.28 * v_colorVar)
    : u_trunkColor;

  float ndl = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
  vec3 hemi = mix(base * 0.32, u_skyColor * 0.45, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  o_color = vec4(base * (hemi + u_sunColor * ndl), 1.0);
}
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const vertexPreludeTemplate = (a0: unknown): string => `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
uniform float u_a3dInstancing;
layout(location = 8) in vec4 a_instanceMatrix0;
layout(location = 9) in vec4 a_instanceMatrix1;
layout(location = 10) in vec4 a_instanceMatrix2;
layout(location = 11) in vec4 a_instanceMatrix3;
#define instanceMatrix (u_a3dInstancing > 0.5 ? mat4(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3) : mat4(1.0))
#define position a_position
#define normal a_normal
#define uv a_uv
${a0}
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const fragmentPreludeTemplate = (a0: unknown): string => `#version 300 es
precision highp float;
precision highp int;
${a0}
`;
