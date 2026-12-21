// GLSL ES sources for `VoxelConeReflections.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const VOXEL_CONE_REFLECTIONS_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;

// Aura3D 6.4.0 — Camera-Independent Voxel Cone Reflections + DDA Mirror Rays + SSR Blend (GLSL ES 3.00)

uniform vec4 u_voxelBoundsMin; // xyz = min, w = resolution
uniform vec4 u_voxelBoundsMax; // xyz = max, w = mipCount
uniform vec4 u_voxelParams;    // x = mirrorRoughness, y = ssrEdgeFade, z = roughnessCones, w = fallbackSsr
uniform sampler3D u_voxelRadiance;

float voxelSsrBlendMask(vec2 ssrUv, float confidence, float edgeMargin) {
  if (confidence <= 0.0 || any(lessThanEqual(ssrUv, vec2(0.0))) || any(greaterThanEqual(ssrUv, vec2(1.0)))) {
    return 0.0;
  }
  float m = max(edgeMargin, 1e-3);
  float fx = smoothstep(0.0, m, min(ssrUv.x, 1.0 - ssrUv.x));
  float fy = smoothstep(0.0, m, min(ssrUv.y, 1.0 - ssrUv.y));
  return clamp(confidence, 0.0, 1.0) * fx * fy;
}

vec4 voxelTraceMirrorDda(vec3 origin, vec3 dirIn) {
  vec3 bmin = u_voxelBoundsMin.xyz;
  vec3 bmax = u_voxelBoundsMax.xyz;
  vec3 extent = max(bmax - bmin, vec3(1e-4));
  float res = max(u_voxelBoundsMin.w, 32.0);
  vec3 voxelSz = extent / res;
  float minSz = min(voxelSz.x, min(voxelSz.y, voxelSz.z));
  vec3 dir = normalize(dirIn);

  vec4 acc = vec4(0.0);
  float t = minSz * 0.85;
  float maxDist = length(extent);
  for (int step = 0; step < 96; ++step) {
    if (t > maxDist || acc.a >= 0.985) break;
    vec3 p = origin + dir * t;
    vec3 uvw = (p - bmin) / extent;
    if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) {
      if (step > 2) break;
      t += minSz;
      continue;
    }
    vec4 s = textureLod(u_voxelRadiance, uvw, 0.0);
    float rem = 1.0 - acc.a;
    acc.rgb += rem * s.rgb;
    acc.a += rem * s.a;
    t += minSz * 0.95;
  }
  return acc;
}

vec4 voxelTraceCone(vec3 origin, vec3 dirIn, float halfAngle) {
  vec3 bmin = u_voxelBoundsMin.xyz;
  vec3 bmax = u_voxelBoundsMax.xyz;
  vec3 extent = max(bmax - bmin, vec3(1e-4));
  float res = max(u_voxelBoundsMin.w, 32.0);
  float maxMip = max(u_voxelBoundsMax.w - 1.0, 0.0);
  vec3 voxelSz = extent / res;
  float minSz = min(voxelSz.x, min(voxelSz.y, voxelSz.z));
  vec3 dir = normalize(dirIn);
  float tanH = tan(clamp(halfAngle, 0.03, 1.35));

  vec4 acc = vec4(0.0);
  float t = minSz * 1.15;
  float maxDist = length(extent);
  for (int step = 0; step < 64; ++step) {
    if (t > maxDist || acc.a >= 0.985) break;
    vec3 p = origin + dir * t;
    vec3 uvw = (p - bmin) / extent;
    if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) {
      if (step > 2) break;
      t += minSz;
      continue;
    }
    float diam = max(minSz, 2.0 * t * tanH);
    float mip = clamp(log2(diam / minSz), 0.0, maxMip);
    vec4 s = textureLod(u_voxelRadiance, uvw, mip);
    float rem = 1.0 - acc.a;
    acc.rgb += rem * s.rgb;
    acc.a += rem * s.a;
    t += max(minSz * 0.5, diam * 0.5);
  }
  return acc;
}

vec3 voxelEvaluateReflections(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  float roughness,
  vec3 ssrColor,
  vec2 ssrUv,
  float ssrConfidence
) {
  vec3 R = reflect(-normalize(V), normalize(N));
  vec4 voxelRes = roughness < u_voxelParams.x
    ? voxelTraceMirrorDda(worldPos, R)
    : voxelTraceCone(worldPos, R, clamp(roughness * roughness * 1.0995574, 0.04, 1.32));
  float mask = u_voxelParams.w > 0.5 ? voxelSsrBlendMask(ssrUv, ssrConfidence, u_voxelParams.y) : 0.0;
  return mix(voxelRes.rgb, ssrColor, mask);
}
`;

export const RADIANCE_CACHE_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;

// Aura3D 6.4.0 — Online Zero-Bake Multi-Bounce Diffuse GI Slice Pass (GLSL ES 3.00)

uniform vec4 u_rcBoundsMinRes;
uniform vec4 u_rcEnergyParams; // x = energyConservation, y = mipCount, z = sliceZ, w = resolution
uniform sampler3D u_rcPrev;
uniform sampler3D u_rcAlbedo;
uniform sampler3D u_rcDirect;

in vec2 v_uv;
out vec4 outColor;

void main() {
  float res = max(u_rcEnergyParams.w, 32.0);
  vec3 uvw = vec3(v_uv, (u_rcEnergyParams.z + 0.5) / res);
  vec4 direct = textureLod(u_rcDirect, uvw, 0.0);
  if (direct.a <= 1e-4) {
    outColor = vec4(0.0);
    return;
  }
  vec3 albedo = clamp(textureLod(u_rcAlbedo, uvw, 0.0).rgb, vec3(0.0), vec3(0.92));
  float maxMip = max(u_rcEnergyParams.y - 1.0, 0.0);
  vec3 dirs[6] = vec3[6](
    vec3( 1.0,  0.0,  0.0), vec3(-1.0,  0.0,  0.0),
    vec3( 0.0,  1.0,  0.0), vec3( 0.0, -1.0,  0.0),
    vec3( 0.0,  0.0,  1.0), vec3( 0.0,  0.0, -1.0)
  );
  vec3 indirect = vec3(0.0);
  for (int d = 0; d < 6; ++d) {
    vec4 acc = vec4(0.0);
    float stepR = 1.5 / res;
    for (int s = 0; s < 6; ++s) {
      vec3 suvw = uvw + dirs[d] * stepR;
      if (any(lessThan(suvw, vec3(0.0))) || any(greaterThan(suvw, vec3(1.0)))) break;
      float mip = clamp(log2(stepR * res), 0.0, maxMip);
      vec4 v = textureLod(u_rcPrev, suvw, mip);
      float rem = 1.0 - acc.a;
      acc.rgb += rem * v.rgb;
      acc.a += rem * v.a;
      if (acc.a >= 0.98) break;
      stepR *= 1.75;
    }
    indirect += acc.rgb * (1.0 / 6.0);
  }
  vec3 bounced = direct.rgb + albedo * clamp(u_rcEnergyParams.x, 0.0, 0.95) * indirect;
  outColor = vec4(bounced, direct.a);
}
`;

export const LIGHTMAP_BAKER_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;

// Aura3D 6.4.0 — Progressive Diffuse / AO / SH9 Lightmap Accumulation Pass (GLSL ES 3.00)

uniform vec4 u_bakeBoundsMinRes;
uniform vec4 u_bakeBoundsMaxMips;
uniform vec4 u_bakeMeta; // x = sampleIndex, y = totalSamples, z = aoRadius, w = prevWeight
uniform sampler2D u_worldPos;
uniform sampler2D u_worldNormal;
uniform sampler2D u_prevAccum;
uniform sampler3D u_voxelRadiance;

in vec2 v_uv;
out vec4 outColor;

void main() {
  vec4 posSample = texture(u_worldPos, v_uv);
  if (posSample.w <= 0.5) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec3 N = normalize(texture(u_worldNormal, v_uv).xyz);
  vec3 refV = abs(N.y) < 0.98 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(refV, N));
  vec3 B = normalize(cross(N, T));

  vec3 bmin = u_bakeBoundsMinRes.xyz;
  vec3 bmax = u_bakeBoundsMaxMips.xyz;
  vec3 extent = max(bmax - bmin, vec3(1e-4));
  float vres = max(u_bakeBoundsMinRes.w, 32.0);
  float minSz = min(extent.x, min(extent.y, extent.z)) / vres;
  float maxMip = max(u_bakeBoundsMaxMips.w - 1.0, 0.0);

  float sIdx = u_bakeMeta.x;
  float sTot = max(u_bakeMeta.y, 1.0);
  float u = (sIdx + 0.5) / sTot;
  float rD = sqrt(u);
  float phi = sIdx * 2.399963229728653;
  vec3 dir = normalize(T * (rD * cos(phi)) + B * (rD * sin(phi)) + N * sqrt(max(0.0, 1.0 - u)));

  vec4 acc = vec4(0.0);
  float t = minSz * 1.1;
  float ao = 1.0;
  for (int i = 0; i < 32; ++i) {
    vec3 p = posSample.xyz + dir * t;
    vec3 uvw = (p - bmin) / extent;
    if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) break;
    float diam = max(minSz, t * 0.65);
    float mip = clamp(log2(diam / minSz), 0.0, maxMip);
    vec4 v = textureLod(u_voxelRadiance, uvw, mip);
    float rem = 1.0 - acc.a;
    acc.rgb += rem * v.rgb;
    acc.a += rem * v.a;
    if (t < u_bakeMeta.z) ao = min(ao, 1.0 - acc.a);
    if (acc.a >= 0.98) break;
    t += max(minSz * 0.5, diam * 0.5);
  }
  vec4 prev = texture(u_prevAccum, v_uv);
  float wPrev = clamp(u_bakeMeta.w, 0.0, 0.999);
  outColor = mix(vec4(acc.rgb, ao), prev, wPrev);
}
`;
