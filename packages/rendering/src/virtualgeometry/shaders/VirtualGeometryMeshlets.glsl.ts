// GLSL ES sources for `VirtualGeometryMeshlets.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const VIRTUAL_GEOMETRY_GLSL_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout(location = 0) in uvec4 a_packedVertex;
uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjMatrix;
uniform sampler2D u_clusterBoundsTex;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;
flat out uint v_clusterId;
flat out uint v_lodLevel;

vec3 decodeOctNormal(uint packed) {
  vec2 e = vec2(float(packed & 255u), float((packed >> 8u) & 255u)) * (2.0 / 255.0) - 1.0;
  vec3 n = vec3(e.x, e.y, 1.0 - abs(e.x) - abs(e.y));
  float t = max(-n.z, 0.0);
  n.x += (n.x >= 0.0) ? -t : t;
  n.y += (n.y >= 0.0) ? -t : t;
  return normalize(n);
}

void main() {
  uint clusterId = a_packedVertex.w & 0x00ffffffu;
  int row = int(clusterId);
  vec4 bMinLod = texelFetch(u_clusterBoundsTex, ivec2(0, row), 0);
  vec4 bExtBkt = texelFetch(u_clusterBoundsTex, ivec2(1, row), 0);
  const float inv16 = 1.0 / 65535.0;
  vec3 qPos = vec3(float(a_packedVertex.x & 0xffffu), float((a_packedVertex.x >> 16u) & 0xffffu), float(a_packedVertex.y & 0xffffu)) * inv16;
  vec3 localPos = bMinLod.xyz + qPos * bExtBkt.xyz;
  vec4 worldPos = u_modelMatrix * vec4(localPos, 1.0);
  v_worldPos = worldPos.xyz;
  v_worldNormal = normalize(mat3(u_modelMatrix) * decodeOctNormal((a_packedVertex.y >> 16u) & 0xffffu));
  v_uv = vec2(float(a_packedVertex.z & 0xffffu), float((a_packedVertex.z >> 16u) & 0xffffu)) * inv16;
  v_clusterId = clusterId;
  v_lodLevel = uint(max(bMinLod.w, 0.0) + 0.5);
  gl_Position = u_viewProjMatrix * worldPos;
}
`;

export const VIRTUAL_GEOMETRY_GLSL_FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
flat in uint v_clusterId;
flat in uint v_lodLevel;

uniform vec3 u_baseColor;
uniform vec3 u_sunDirection;
uniform vec3 u_cameraPos;
uniform float u_roughness;
uniform float u_metallic;
uniform int u_debugMode;

layout(location = 0) out vec4 o_color;

vec3 hashClusterColor(uint id) {
  float h = fract(float(id) * 0.61803398875);
  float s = 0.65 + 0.25 * fract(float(id) * 0.38196601125);
  vec3 rgb = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return mix(vec3(0.85), rgb, s);
}

void main() {
  vec3 n = normalize(v_worldNormal);
  vec3 l = normalize(u_sunDirection);
  vec3 v = normalize(u_cameraPos - v_worldPos);
  float ndotl = max(dot(n, l), 0.0);
  float ndoth = max(dot(n, normalize(l + v)), 0.0);
  float rough = clamp(u_roughness, 0.04, 1.0);
  float spec = pow(ndoth, mix(128.0, 4.0, rough * rough)) * mix(0.08, 0.65, 1.0 - rough);
  vec3 hemi = mix(vec3(0.14, 0.16, 0.20), vec3(0.42, 0.48, 0.56), n.y * 0.5 + 0.5);
  vec3 albedo = u_baseColor;
  if (u_debugMode == 1) {
    albedo = hashClusterColor(v_clusterId);
  } else if (u_debugMode == 2) {
    float t = clamp(float(v_lodLevel) / 5.0, 0.0, 1.0);
    albedo = vec3(t, 1.0 - abs(t * 2.0 - 1.0), 1.0 - t);
  }
  float metal = clamp(u_metallic, 0.0, 1.0);
  vec3 lit = albedo * (1.0 - metal * 0.65) * (hemi + vec3(1.15, 1.12, 1.05) * ndotl) + mix(vec3(1.0), albedo, metal) * spec;
  o_color = vec4(lit, 1.0);
}
`;
