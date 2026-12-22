// GLSL ES sources for `VirtualShadowMaps.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const VSM_FALLBACK_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DArrayShadow;
uniform mat4 u_csmLightVP[4];
uniform vec4 u_csmSplits;
uniform vec4 u_csmParams;
uniform vec3 u_cameraPos;
uniform sampler2DArrayShadow u_csmDepthArray;
in vec3 v_worldPos;
in vec3 v_worldNormal;
out vec4 outColor;

float sampleCsmCascade(int idx, vec3 wp, vec3 n) {
  vec3 uvw = (u_csmLightVP[idx] * vec4(wp + n * u_csmParams.y, 1.0)).xyz * 0.5 + 0.5;
  if (any(lessThan(uvw.xy, vec2(0.0))) || any(greaterThan(uvw.xy, vec2(1.0))) || uvw.z > 1.0) return 1.0;
  float refZ = max(uvw.z - u_csmParams.x, 0.0), r = u_csmParams.z * u_csmParams.w, layer = float(idx);
  return 0.25 * (
    texture(u_csmDepthArray, vec4(uvw.xy + vec2(-r, -r), layer, refZ)) +
    texture(u_csmDepthArray, vec4(uvw.xy + vec2( r, -r), layer, refZ)) +
    texture(u_csmDepthArray, vec4(uvw.xy + vec2(-r,  r), layer, refZ)) +
    texture(u_csmDepthArray, vec4(uvw.xy + vec2( r,  r), layer, refZ))
  );
}
void main() {
  float d = length(v_worldPos - u_cameraPos);
  int idx = d < u_csmSplits.x ? 0 : (d < u_csmSplits.y ? 1 : (d < u_csmSplits.z ? 2 : 3));
  float vis = sampleCsmCascade(idx, v_worldPos, normalize(v_worldNormal));
  outColor = vec4(vis, vis, vis, 1.0);
}
`;

export const RT_SHADOW_ANYHIT_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_bvhNodes;
uniform sampler2D u_bvhTris;
uniform int u_bvhTexWidth;
uniform int u_nodeCount;
uniform vec3 u_sunDir;
uniform float u_normalBias;
uniform float u_maxRayDist;
in vec3 v_worldPos;
in vec3 v_worldNormal;
out vec4 outColor;

vec4 fetchTexel(sampler2D tex, int idx) { int y = idx / u_bvhTexWidth; return texelFetch(tex, ivec2(idx - y * u_bvhTexWidth, y), 0); }
bool intersectAabb(vec3 ro, vec3 invD, vec3 mn, vec3 mx, float tMin, float tMax) {
  vec3 t1 = (mn - ro) * invD, t2 = (mx - ro) * invD, a = min(t1, t2), b = max(t1, t2);
  return min(tMax, min(b.x, min(b.y, b.z))) >= max(tMin, max(a.x, max(a.y, a.z)));
}
bool bvhAnyHit(vec3 ro, vec3 rd, float tMin, float tMax) {
  if (u_nodeCount <= 0) return false;
  vec3 invD = 1.0 / vec3(abs(rd.x) < 1e-9 ? 1e-9 : rd.x, abs(rd.y) < 1e-9 ? 1e-9 : rd.y, abs(rd.z) < 1e-9 ? 1e-9 : rd.z);
  int stack[32]; int sp = 1; stack[0] = 0;
  for (int iter = 0; iter < 128; ++iter) {
    if (sp <= 0) break;
    int ni = stack[--sp];
    vec4 n0 = fetchTexel(u_bvhNodes, ni * 2), n1 = fetchTexel(u_bvhNodes, ni * 2 + 1);
    if (!intersectAabb(ro, invD, n0.xyz, n1.xyz, tMin, tMax)) continue;
    int lof = int(n0.w + 0.5), cnt = int(n1.w + 0.5);
    if (cnt > 0) {
      for (int i = 0; i < 8; ++i) {
        if (i >= cnt) break;
        int tb = (lof + i) * 3;
        vec3 v0 = fetchTexel(u_bvhTris, tb).xyz, e1 = fetchTexel(u_bvhTris, tb + 1).xyz, e2 = fetchTexel(u_bvhTris, tb + 2).xyz;
        vec3 p = cross(rd, e2); float det = dot(e1, p);
        if (abs(det) < 1e-8) continue;
        float invDet = 1.0 / det; vec3 tv = ro - v0;
        float u = dot(tv, p) * invDet; if (u < 0.0 || u > 1.0) continue;
        vec3 q = cross(tv, e1);
        float v = dot(rd, q) * invDet; if (v < 0.0 || u + v > 1.0) continue;
        float t = dot(e2, q) * invDet; if (t >= tMin && t <= tMax) return true;
      }
    } else if (sp + 2 <= 32) { stack[sp++] = lof + 1; stack[sp++] = lof; }
  }
  return false;
}
void main() {
  float vis = bvhAnyHit(v_worldPos + normalize(v_worldNormal) * u_normalBias, normalize(u_sunDir), 1e-4, u_maxRayDist) ? 0.0 : 1.0;
  outColor = vec4(vis, vis, vis, 1.0);
}
`;

/** Standalone sampler of one shadow-atlas slot: an evicted or unallocated slot reads as lit. Kept for `shadows.atlas(...).shaders`. */
export const SHADOW_ATLAS_FAIL_OPEN_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DShadow;
uniform sampler2DShadow u_shadowAtlas;
uniform vec4 u_atlasSlotUv; // xy=origin, zw=size (z <= 0 => fail-open lit 1.0)
uniform vec2 u_atlasParams; // x=texelSize, y=softPcfRadius
in vec3 v_lightUvDepth;
out vec4 outColor;

float sampleAtlasSlotFailOpen(vec3 uvd, vec4 slotUv) {
  if (slotUv.z <= 0.0 || slotUv.w <= 0.0) return 1.0; // fail-open evicted light -> lit
  if (any(lessThan(uvd.xy, vec2(0.0))) || any(greaterThan(uvd.xy, vec2(1.0))) || uvd.z > 1.0) return 1.0;
  vec2 baseUv = slotUv.xy + clamp(uvd.xy, vec2(0.01), vec2(0.99)) * slotUv.zw;
  float r = u_atlasParams.x * u_atlasParams.y;
  float z = clamp(uvd.z, 0.0, 1.0);
  return 0.25 * (
    texture(u_shadowAtlas, vec3(baseUv + vec2(-r, -r), z)) +
    texture(u_shadowAtlas, vec3(baseUv + vec2( r, -r), z)) +
    texture(u_shadowAtlas, vec3(baseUv + vec2(-r,  r), z)) +
    texture(u_shadowAtlas, vec3(baseUv + vec2( r,  r), z))
  );
}
void main() {
  float vis = sampleAtlasSlotFailOpen(v_lightUvDepth, u_atlasSlotUv);
  outColor = vec4(vis, vis, vis, 1.0);
}
`;
