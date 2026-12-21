// GLSL ES sources for `GpuDecalSystem.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const GPU_DECAL_SCREEN_SPACE_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_position;
layout(location = 1) in mat4 a_decalToWorld;
layout(location = 5) in mat4 a_worldToDecal;
layout(location = 9) in vec4 a_channelMask0;
layout(location = 10) in vec4 a_decalParams;

uniform mat4 u_viewProjection;

flat out mat4 v_worldToDecal;
flat out vec3 v_decalRight;
flat out vec3 v_decalUp;
flat out vec3 v_decalNormal;
flat out vec4 v_channelMask0;
flat out vec4 v_decalParams;

void main() {
  vec4 worldPos = a_decalToWorld * vec4(a_position, 1.0);
  v_worldToDecal = a_worldToDecal;
  v_decalRight = normalize(a_decalToWorld[0].xyz);
  v_decalUp = normalize(a_decalToWorld[1].xyz);
  v_decalNormal = normalize(a_decalToWorld[2].xyz);
  v_channelMask0 = a_channelMask0;
  v_decalParams = a_decalParams;
  gl_Position = u_viewProjection * worldPos;
}
`;

export const GPU_DECAL_SCREEN_SPACE_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

flat in mat4 v_worldToDecal;
flat in vec3 v_decalRight;
flat in vec3 v_decalUp;
flat in vec3 v_decalNormal;
flat in vec4 v_channelMask0; // albedo, normal, roughness, metallic
flat in vec4 v_decalParams;  // emissive, cosCutoff, cosStart, opacity

uniform mat4 u_invViewProjection;
uniform vec2 u_invViewport;
uniform float u_zeroToOneDepth;
uniform float u_useNormalBuffer;

uniform sampler2D u_sceneDepth;
uniform sampler2D u_sceneNormal;
uniform sampler2D u_albedoMap;
uniform sampler2D u_normalMap;
uniform sampler2D u_roughnessMap;

layout(location = 0) out vec4 o_albedo;
layout(location = 1) out vec4 o_normal;
layout(location = 2) out vec4 o_rmet;

// Reoriented Normal Mapping (Hill & Barre-Brisebois 2012)
vec3 a3dBlendNormalsRnm(vec3 baseN, vec3 detailN) {
  vec3 t = baseN + vec3(0.0, 0.0, 1.0);
  vec3 u = detailN * vec3(-1.0, -1.0, 1.0);
  return normalize(t * (dot(t, u) / max(t.z, 1e-4)) - u);
}

vec3 a3dReconstructWorldPos(vec2 screenUv, float rawDepth) {
  float clipZ = u_zeroToOneDepth > 0.5 ? rawDepth : rawDepth * 2.0 - 1.0;
  vec4 clipPos = vec4(screenUv * 2.0 - 1.0, clipZ, 1.0);
  vec4 worldH = u_invViewProjection * clipPos;
  return worldH.xyz / max(abs(worldH.w), 1e-6) * sign(worldH.w);
}

void main() {
  vec2 screenUv = gl_FragCoord.xy * u_invViewport;
  float rawDepth = texture(u_sceneDepth, screenUv).r;
  vec3 worldPos = a3dReconstructWorldPos(screenUv, rawDepth);

  // Transform reconstructed world point into local unit OBB [-0.5, 0.5]^3
  vec3 localPos = (v_worldToDecal * vec4(worldPos, 1.0)).xyz;
  if (abs(localPos.x) > 0.5 || abs(localPos.y) > 0.5 || abs(localPos.z) > 0.5) {
    discard;
  }

  vec2 decalUv = vec2(localPos.x + 0.5, 0.5 - localPos.y);

  // Surface normal via prepass or screen-space derivatives (dFdx/dFdy)
  vec3 derivN = cross(dFdx(worldPos), dFdy(worldPos));
  float derivLen = length(derivN);
  vec3 surfaceNormal = derivLen > 1e-6 ? derivN / derivLen : v_decalNormal;
  if (u_useNormalBuffer > 0.5) {
    surfaceNormal = normalize(texture(u_sceneNormal, screenUv).xyz * 2.0 - 1.0);
  }

  // Grazing-angle fade cutoff (default 65 deg)
  float alignment = dot(surfaceNormal, v_decalNormal);
  float angleFade = smoothstep(v_decalParams.y, v_decalParams.z, alignment);
  if (angleFade <= 0.001) {
    discard;
  }

  vec4 albedoSample = texture(u_albedoMap, decalUv);
  float alpha = albedoSample.a * v_decalParams.w * angleFade;
  if (alpha <= 0.001) {
    discard;
  }

  // Reoriented Normal Mapping in decal tangent space -> world space
  mat3 decalTbn = mat3(v_decalRight, v_decalUp, v_decalNormal);
  vec3 baseLocalN = normalize(transpose(decalTbn) * surfaceNormal);
  vec3 detailTexN = normalize(texture(u_normalMap, decalUv).xyz * 2.0 - 1.0);
  float normalWeight = v_channelMask0.y * alpha;
  vec3 weightedDetailN = normalize(mix(vec3(0.0, 0.0, 1.0), detailTexN, normalWeight));
  vec3 blendedLocalN = a3dBlendNormalsRnm(baseLocalN, weightedDetailN);
  vec3 blendedWorldN = normalize(decalTbn * blendedLocalN);

  vec4 rmetSample = texture(u_roughnessMap, decalUv);
  float roughnessOut = rmetSample.g;
  float metallicOut = rmetSample.b * v_channelMask0.w;
  float emissiveOut = v_decalParams.x * alpha;

  o_albedo = vec4(albedoSample.rgb, alpha * v_channelMask0.x);
  o_normal = vec4(blendedWorldN * 0.5 + 0.5, normalWeight);
  o_rmet = vec4(roughnessOut, metallicOut, emissiveOut, alpha * max(v_channelMask0.z, v_channelMask0.w));
}
`;

export const GPU_DECAL_CLUSTERED_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewMatrix;
uniform mat4 u_projectionMatrix;
uniform vec4 u_zParams; // zScale, zBias, near, far

out vec3 v_worldPos;
out vec3 v_worldNormal;
out float v_viewDepth;
out vec2 v_uv;

void main() {
  vec4 world = u_modelMatrix * vec4(a_position, 1.0);
  vec4 view = u_viewMatrix * world;
  v_worldPos = world.xyz;
  v_worldNormal = normalize(mat3(u_modelMatrix) * a_normal);
  v_viewDepth = max(-view.z, u_zParams.z);
  v_uv = a_uv;
  gl_Position = u_projectionMatrix * view;
}
`;

export const GPU_DECAL_CLUSTERED_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in float v_viewDepth;
in vec2 v_uv;

uniform uvec4 u_gridDims; // gridWidth, gridHeight, depthSlices, tileSize
uniform vec4 u_zParams;   // zScale, zBias, near, far

// WebGL2 compute-less clustered lookup textures (texelFetch):
// u_clusterHeaders: RG32UI (offset, count) width=gridWidth*gridHeight, height=depthSlices
// u_decalIndexList: R32UI flat list width=1024, height=ceil(totalRefs/1024)
// u_decalData: RGBA32F width=10 (40 floats/decal), height=maxDecals
uniform highp usampler2D u_clusterHeaders;
uniform highp usampler2D u_decalIndexList;
uniform highp sampler2D u_decalData;

uniform sampler2D u_albedoMap;
uniform sampler2D u_normalMap;
uniform sampler2D u_roughnessMap;

layout(location = 0) out vec4 o_color;

vec3 a3dBlendNormalsRnm(vec3 baseN, vec3 detailN) {
  vec3 t = baseN + vec3(0.0, 0.0, 1.0);
  vec3 u = detailN * vec3(-1.0, -1.0, 1.0);
  return normalize(t * (dot(t, u) / max(t.z, 1e-4)) - u);
}

void main() {
  float tileSize = float(u_gridDims.w);
  uint tx = min(uint(gl_FragCoord.x / tileSize), u_gridDims.x - 1u);
  uint ty = min(uint(gl_FragCoord.y / tileSize), u_gridDims.y - 1u);
  float sliceF = floor(log(max(v_viewDepth, u_zParams.z)) * u_zParams.x + u_zParams.y);
  uint tz = uint(clamp(sliceF, 0.0, float(u_gridDims.z - 1u)));

  ivec2 headerCoord = ivec2(int(ty * u_gridDims.x + tx), int(tz));
  uvec2 header = texelFetch(u_clusterHeaders, headerCoord, 0).rg;

  vec3 albedo = vec3(0.75);
  vec3 normalW = normalize(v_worldNormal);
  float roughness = 0.6;
  float metallic = 0.0;
  vec3 emissive = vec3(0.0);

  uint count = min(header.y, 64u);
  for (uint i = 0u; i < 64u; ++i) {
    if (i >= count) break;
    uint refIdx = header.x + i;
    int decalIdx = int(texelFetch(u_decalIndexList, ivec2(int(refIdx & 1023u), int(refIdx >> 10u)), 0).r);

    mat4 decalToWorld = mat4(
      texelFetch(u_decalData, ivec2(0, decalIdx), 0),
      texelFetch(u_decalData, ivec2(1, decalIdx), 0),
      texelFetch(u_decalData, ivec2(2, decalIdx), 0),
      texelFetch(u_decalData, ivec2(3, decalIdx), 0)
    );
    mat4 worldToDecal = mat4(
      texelFetch(u_decalData, ivec2(4, decalIdx), 0),
      texelFetch(u_decalData, ivec2(5, decalIdx), 0),
      texelFetch(u_decalData, ivec2(6, decalIdx), 0),
      texelFetch(u_decalData, ivec2(7, decalIdx), 0)
    );
    vec4 channelMask0 = texelFetch(u_decalData, ivec2(8, decalIdx), 0);
    vec4 params = texelFetch(u_decalData, ivec2(9, decalIdx), 0);

    vec3 localPos = (worldToDecal * vec4(v_worldPos, 1.0)).xyz;
    if (abs(localPos.x) > 0.5 || abs(localPos.y) > 0.5 || abs(localPos.z) > 0.5) {
      continue;
    }

    vec3 decalRight = normalize(decalToWorld[0].xyz);
    vec3 decalUp = normalize(decalToWorld[1].xyz);
    vec3 decalNormal = normalize(decalToWorld[2].xyz);
    float angleFade = smoothstep(params.y, params.z, dot(normalW, decalNormal));
    if (angleFade <= 0.001) continue;

    vec2 decalUv = vec2(localPos.x + 0.5, 0.5 - localPos.y);
    vec4 sampleA = textureLod(u_albedoMap, decalUv, 0.0);
    float alpha = sampleA.a * params.w * angleFade;
    if (alpha <= 0.001) continue;

    albedo = mix(albedo, sampleA.rgb, alpha * channelMask0.x);

    mat3 decalTbn = mat3(decalRight, decalUp, decalNormal);
    vec3 baseLocalN = normalize(transpose(decalTbn) * normalW);
    vec3 detailN = normalize(textureLod(u_normalMap, decalUv, 0.0).xyz * 2.0 - 1.0);
    float nWeight = alpha * channelMask0.y;
    vec3 wDetail = normalize(mix(vec3(0.0, 0.0, 1.0), detailN, nWeight));
    normalW = normalize(decalTbn * a3dBlendNormalsRnm(baseLocalN, wDetail));

    vec4 sampleR = textureLod(u_roughnessMap, decalUv, 0.0);
    roughness = mix(roughness, sampleR.g, alpha * channelMask0.z);
    metallic = mix(metallic, sampleR.b, alpha * channelMask0.w);
    emissive += sampleA.rgb * (alpha * params.x);
  }

  vec3 lightDir = normalize(vec3(0.45, 0.82, 0.35));
  float ndl = max(dot(normalW, lightDir), 0.0);
  vec3 lit = albedo * (0.22 + 0.78 * ndl) * (1.0 - 0.35 * metallic) + vec3(pow(ndl, max(2.0, 32.0 * (1.0 - roughness))) * 0.25) + emissive;
  o_color = vec4(lit, 1.0);
}
`;
