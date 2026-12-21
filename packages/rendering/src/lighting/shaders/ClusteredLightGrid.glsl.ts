// GLSL ES sources for `ClusteredLightGrid.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const CLUSTERED_LIGHT_GRID_GLSL = /* glsl */ `#version 300 es
precision highp float;

// Aura3D 6.4.0 — Compute-Less WebGL2 Exponential-Z Clustered Lighting via RGBA8 texelFetch LUT
// (wizgrav/cl2 algorithm) + Localized Parallax-Corrected Cubemap Reflection Probe Blending (GLSL ES 3.00)

uniform vec4 u_cl2GridDims;      // x = gridX, y = gridY, z = depthSlices, w = tileSize
uniform vec4 u_cl2FrustumMeta;   // x = near, y = far, z = sliceScale, w = sliceBias
uniform vec4 u_cl2IndexTexSize;  // x = indexTexWidth, y = indexTexHeight, z = activeLights, w = shadowAtlasSize

uniform sampler2D u_cl2ClusterLut;  // RGBA8: (count, offsetLo, offsetMid, offsetHi)
uniform sampler2D u_cl2LightIndices;// RGBA8: 2 × uint16 light indices per texel
uniform sampler2D u_cl2LightData;   // RGBA32F: 3 texels wide × activeLights high

int cl2ComputeClusterSlice(float linearDepth) {
  float raw = floor(log(max(linearDepth, u_cl2FrustumMeta.x)) * u_cl2FrustumMeta.z + u_cl2FrustumMeta.w);
  return clamp(int(raw), 0, int(u_cl2GridDims.z) - 1);
}

void cl2FetchClusterHeader(vec2 fragCoord, float linearDepth, out int offset, out int count) {
  int gridX = int(u_cl2GridDims.x);
  int gridY = int(u_cl2GridDims.y);
  int tx = clamp(int(fragCoord.x / u_cl2GridDims.w), 0, gridX - 1);
  int ty = clamp(int(fragCoord.y / u_cl2GridDims.w), 0, gridY - 1);
  int tz = cl2ComputeClusterSlice(linearDepth);
  vec4 packed = texelFetch(u_cl2ClusterLut, ivec2(tz * gridX + tx, ty), 0);
  int b0 = int(packed.r * 255.0 + 0.5);
  int b1 = int(packed.g * 255.0 + 0.5);
  int b2 = int(packed.b * 255.0 + 0.5);
  int b3 = int(packed.a * 255.0 + 0.5);
  count = b0;
  offset = b1 + (b2 << 8) + (b3 << 16);
}

int cl2FetchLightIndex(int listPos) {
  int texelIdx = listPos >> 1;
  int texW = max(1, int(u_cl2IndexTexSize.x));
  ivec2 coord = ivec2(texelIdx % texW, texelIdx / texW);
  vec4 packed = texelFetch(u_cl2LightIndices, coord, 0);
  int lo = int(((listPos & 1) == 0 ? packed.r : packed.b) * 255.0 + 0.5);
  int hi = int(((listPos & 1) == 0 ? packed.g : packed.a) * 255.0 + 0.5);
  return lo + (hi << 8);
}

vec3 cl2ParallaxCorrectReflection(
  vec3 worldPos,
  vec3 reflectDir,
  vec3 boxMin,
  vec3 boxMax,
  vec3 probePos
) {
  vec3 r = normalize(reflectDir);
  vec3 safeR = vec3(
    abs(r.x) < 1e-6 ? 1e-6 : r.x,
    abs(r.y) < 1e-6 ? 1e-6 : r.y,
    abs(r.z) < 1e-6 ? 1e-6 : r.z
  );
  vec3 t0 = (boxMin - worldPos) / safeR;
  vec3 t1 = (boxMax - worldPos) / safeR;
  vec3 tmax = max(t0, t1);
  float dist = max(0.0, min(tmax.x, min(tmax.y, tmax.z)));
  return normalize((worldPos + r * dist) - probePos);
}

vec3 cl2EvaluateClusteredLights(vec2 fragCoord, float linearDepth, vec3 worldPos, vec3 N, vec3 diffuseAlbedo) {
  int offset;
  int count;
  cl2FetchClusterHeader(fragCoord, linearDepth, offset, count);
  vec3 accum = vec3(0.0);
  int capped = min(count, 64);
  for (int i = 0; i < 64; ++i) {
    if (i >= capped) break;
    int lightIdx = cl2FetchLightIndex(offset + i);
    vec4 posRadius = texelFetch(u_cl2LightData, ivec2(0, lightIdx), 0);
    vec4 colorInt = texelFetch(u_cl2LightData, ivec2(1, lightIdx), 0);
    vec3 toLight = posRadius.xyz - worldPos;
    float d2 = dot(toLight, toLight);
    float rad = max(posRadius.w, 1e-4);
    if (d2 >= rad * rad) continue;
    float dist = sqrt(max(d2, 1e-6));
    vec3 L = toLight / dist;
    float ndl = max(dot(N, L), 0.0);
    float ratio = dist / rad;
    float win = clamp(1.0 - ratio * ratio * ratio * ratio, 0.0, 1.0);
    float atten = (win * win) / (1.0 + d2);
    accum += (diffuseAlbedo / 3.14159265) * colorInt.rgb * (colorInt.a * ndl * atten);
  }
  return accum;
}
`;
