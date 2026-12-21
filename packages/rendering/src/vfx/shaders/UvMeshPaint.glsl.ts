// GLSL ES sources for `UvMeshPaint.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const UV_MESH_PAINT_STAMP_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_modelMatrix;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;

void main() {
  vec4 world = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = world.xyz;
  v_worldNormal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  // Rasterize triangles directly into persistent UV texture space
  gl_Position = vec4(a_uv * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const UV_MESH_PAINT_STAMP_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;

uniform vec3 u_brushCenter;
uniform vec3 u_brushNormal;
uniform vec3 u_brushColor;
uniform vec4 u_brushParams; // radius, hardness, wetness, opacity
uniform vec4 u_brushMeta;   // kindCode (0..4), edgeNoise, normalRelief, allowBackface

layout(location = 0) out vec4 o_albedo;
layout(location = 1) out vec4 o_roughness;
layout(location = 2) out vec4 o_normal;
layout(location = 3) out vec4 o_emissive;

float a3dBrushHash(vec3 p) {
  return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}

void main() {
  vec3 nW = normalize(v_worldNormal);
  if (u_brushMeta.w < 0.5 && dot(nW, normalize(u_brushNormal)) < -0.25) {
    discard;
  }

  vec3 delta = v_worldPos - u_brushCenter;
  float dist = length(delta);
  float radius = max(u_brushParams.x, 1e-5);
  if (dist >= radius) {
    discard;
  }

  float normDist = dist / radius;
  float noise = (a3dBrushHash(v_worldPos * 9.7) - 0.5) * u_brushMeta.y;
  normDist = clamp(normDist + noise * smoothstep(0.15, 0.9, normDist), 0.0, 1.0);

  float innerEdge = u_brushParams.y * 0.92;
  float alpha = (1.0 - smoothstep(innerEdge, 1.0, normDist)) * u_brushParams.w;
  if (alpha <= 0.001) {
    discard;
  }

  float kindCode = u_brushMeta.x;
  float wetness = u_brushParams.z;
  float dryRough = kindCode < 0.5 ? 0.36 : (kindCode < 1.5 ? 0.90 : (kindCode < 2.5 ? 0.94 : (kindCode < 3.5 ? 0.26 : 0.24)));
  float wetRough = kindCode < 0.5 ? 0.08 : (kindCode < 1.5 ? 0.28 : (kindCode < 2.5 ? 0.94 : (kindCode < 3.5 ? 0.06 : 0.18)));
  float roughnessVal = mix(dryRough, wetRough, wetness);

  // Meniscus / mud bump / scratch groove radial normal relief
  float rim = smoothstep(0.5, 0.85, normDist) * (1.0 - smoothstep(0.85, 1.0, normDist)) * u_brushMeta.z;
  vec3 radial = delta / max(dist, 1e-4);
  vec3 perturbedN = normalize(vec3(radial.xy * rim, sqrt(max(0.01, 1.0 - rim * rim))));

  // Burn brush (kindCode == 2) emits a hot ember glow along the outer char rim
  float isBurn = (kindCode > 1.5 && kindCode < 2.5) ? 1.0 : 0.0;
  float emberRing = isBurn * smoothstep(0.25, 0.72, normDist) * (1.0 - smoothstep(0.75, 1.0, normDist)) * 0.85 * u_brushParams.w;
  vec3 emissiveCol = vec3(1.0, 0.32, 0.06) * emberRing;

  o_albedo = vec4(u_brushColor, alpha);
  o_roughness = vec4(roughnessVal, roughnessVal, roughnessVal, alpha);
  o_normal = vec4(perturbedN * 0.5 + 0.5, alpha);
  o_emissive = vec4(emissiveCol, max(alpha * isBurn, emberRing));
}
`;

export const UV_MESH_PAINT_COMPOSITE_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;

void main() {
  vec4 world = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = world.xyz;
  v_worldNormal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  gl_Position = u_viewProjection * world;
}
`;

export const UV_MESH_PAINT_COMPOSITE_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;

uniform vec3 u_baseColor;
uniform float u_baseRoughness;
uniform vec3 u_sunDirection;
uniform vec3 u_cameraPosition;

uniform sampler2D u_paintAlbedo;
uniform sampler2D u_paintRoughness;
uniform sampler2D u_paintNormal;
uniform sampler2D u_paintEmissive;

layout(location = 0) out vec4 o_color;

vec3 a3dRnmBlend(vec3 baseN, vec3 detailN) {
  vec3 t = baseN + vec3(0.0, 0.0, 1.0);
  vec3 u = detailN * vec3(-1.0, -1.0, 1.0);
  return normalize(t * (dot(t, u) / max(t.z, 1e-4)) - u);
}

void main() {
  vec4 pAlbedo = texture(u_paintAlbedo, v_uv);
  vec4 pRough = texture(u_paintRoughness, v_uv);
  vec4 pNorm = texture(u_paintNormal, v_uv);
  vec4 pEmissive = texture(u_paintEmissive, v_uv);

  float mask = pAlbedo.a;
  vec3 albedo = mix(u_baseColor, pAlbedo.rgb, mask);
  float roughness = mix(u_baseRoughness, pRough.r, pRough.a);

  vec3 N = normalize(v_worldNormal);
  vec3 detailN = normalize(pNorm.xyz * 2.0 - 1.0);
  vec3 blendedN = a3dRnmBlend(vec3(0.0, 0.0, 1.0), normalize(mix(vec3(0.0, 0.0, 1.0), detailN, pNorm.a)));
  vec3 upRef = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);
  N = normalize(mat3(T, B, N) * blendedN);

  vec3 L = normalize(u_sunDirection);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 H = normalize(L + V);
  float ndl = max(dot(N, L), 0.0);
  float ndh = max(dot(N, H), 0.0);
  float specPow = mix(96.0, 4.0, roughness);
  float spec = pow(ndh, specPow) * (1.0 - roughness * 0.75) * 0.35;

  vec3 lit = albedo * (0.2 + 0.8 * ndl) + vec3(spec) + pEmissive.rgb;
  o_color = vec4(lit, 1.0);
}
`;
