// GLSL ES sources for `ContactTraceShader.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const CONTACT_TRACE_VERT_GLSL = /* glsl */ `#version 300 es
// @aura3d-shader:prd02_contact_trace
in vec2 a_position;
out vec2 v_uv;
void main() { v_uv = a_position * 0.5 + 0.5; gl_Position = vec4(a_position, 0.0, 1.0); }
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const CONTACT_TRACE_FRAG_TEMPLATE = (rtTextureWidth: unknown, rtAlphaAtlasWidth: unknown, rtMaterialTexels: unknown, rtStackSize: unknown, rtMaxLeafInstances: unknown, rtMaxLeafTriangles: unknown): string => /* glsl */ `#version 300 es
// @aura3d-shader:prd02_contact_trace
precision highp float;
precision highp int;
in vec2 v_uv;
layout(location = 0) out vec4 o_vis;
uniform highp sampler2D u_prd02ContactDepth;
uniform highp sampler2D u_prd02RtNodes;
uniform highp sampler2D u_prd02RtTriangles;
uniform highp sampler2D u_prd02RtHistory;
uniform highp sampler2D u_prd02RtInstances;
uniform highp sampler2D u_prd02RtSurfaces;
uniform highp sampler2D u_prd02RtAlphaAtlas;
uniform mat4 u_prd02ContactInvViewProj;
uniform mat4 u_prd02ContactViewProj;
uniform vec3 u_prd02ContactSun;       // toward the light
uniform vec4 u_prd02ContactParams;    // march: length, thickness, steps, jitter
uniform vec3 u_prd02ContactNearFar;   // near, far, orthographic
uniform vec2 u_prd02ContactDepthMode; // reversed, zero-to-one
uniform vec4 u_prd02RtParams;         // sunAngularRadius, normalBias, maxRayDistance, unused
uniform vec4 u_prd02RtSampling;       // samples, frameIndex, march-excluded 0|1, TLAS root + 1 (0: empty)
uniform vec4 u_prd02RtScene;          // surface slot base texel, alpha atlas cell edge, surface instances 0|1, unused
uniform vec2 u_prd02RtTemporal;       // temporalAlpha, history valid 0|1

float rtClipZ(float z) { return u_prd02ContactDepthMode.y > 0.5 ? z : z * 2.0 - 1.0; }
bool rtIsSky(float z) { return u_prd02ContactDepthMode.x > 0.5 ? z <= 0.000001 : z >= 0.999999; }
float rtFarZ() { return u_prd02ContactDepthMode.x > 0.5 ? 0.0 : 1.0; }
vec3 rtWorld(vec2 uv, float z) {
  vec4 w = u_prd02ContactInvViewProj * vec4(uv * 2.0 - 1.0, rtClipZ(z), 1.0);
  return w.xyz / w.w;
}
float rtDepth(ivec2 p) {
  ivec2 size = textureSize(u_prd02ContactDepth, 0);
  return texelFetch(u_prd02ContactDepth, clamp(p, ivec2(0), size - 1), 0).r;
}
vec4 rtFetch(highp sampler2D t, int i) { return texelFetch(t, ivec2(i % ${rtTextureWidth}, i / ${rtTextureWidth}), 0); }
float rtNoise(vec2 px) { return fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y)); }

bool rtHitTriangle(int tri, vec3 o, vec3 d, float tMax, out vec3 hit) {
  vec3 v0 = rtFetch(u_prd02RtTriangles, tri * 3).xyz;
  vec3 e1 = rtFetch(u_prd02RtTriangles, tri * 3 + 1).xyz;
  vec3 e2 = rtFetch(u_prd02RtTriangles, tri * 3 + 2).xyz;
  hit = vec3(0.0);
  vec3 p = cross(d, e2);
  float det = dot(e1, p);
  if (abs(det) < 1e-12) return false;
  float inv = 1.0 / det;
  vec3 t = o - v0;
  float u = dot(t, p) * inv;
  if (u < 0.0 || u > 1.0) return false;
  vec3 q = cross(t, e1);
  float v = dot(d, q) * inv;
  if (v < 0.0 || u + v > 1.0) return false;
  float th = dot(e2, q) * inv;
  hit = vec3(u, v, th);
  return th > 1e-6 && th < tMax;
}

bool rtSlab(vec4 lo, vec4 hi, vec3 o, vec3 inv, float tMax) {
  vec3 t1 = (lo.xyz - o) * inv;
  vec3 t2 = (hi.xyz - o) * inv;
  vec3 tn = min(t1, t2);
  vec3 tf = max(t1, t2);
  float tNear = max(max(max(tn.x, tn.y), tn.z), 0.0);
  float tFar = min(min(min(tf.x, tf.y), tf.z), tMax);
  return tNear <= tFar;
}

vec3 rtSafeInv(vec3 d) {
  return 1.0 / vec3(abs(d.x) > 1e-12 ? d.x : 1e-12, abs(d.y) > 1e-12 ? d.y : 1e-12, abs(d.z) > 1e-12 ? d.z : 1e-12);
}

float rtWrap(float t, float mode) {
  if (mode > 0.5 && mode < 1.5) return clamp(t, 0.0, 1.0);
  if (mode > 1.5) { float m = mod(t, 2.0); return m > 1.0 ? 2.0 - m : m; }
  return t - floor(t);
}

float rtAtlasTexel(int ox, int oy, int cell, int x, int y, float wu, float wv) {
  int cx = wu < 0.5 ? (x + cell) % cell : clamp(x, 0, cell - 1);
  int cy = wv < 0.5 ? (y + cell) % cell : clamp(y, 0, cell - 1);
  return texelFetch(u_prd02RtAlphaAtlas, ivec2(ox + cx, oy + cy), 0).a;
}

// Bilinear read of atlas cell \`cellIndex\` at \`uv\` with wrap modes (CPU mirror: sampleAlphaAtlas).
float rtAtlas(int cellIndex, vec2 uv, float wu, float wv) {
  int cell = int(u_prd02RtScene.y + 0.5);
  int perRow = ${rtAlphaAtlasWidth} / cell;
  int ox = (cellIndex % perRow) * cell;
  int oy = (cellIndex / perRow) * cell;
  vec2 px = vec2(rtWrap(uv.x, wu), rtWrap(uv.y, wv)) * float(cell) - 0.5;
  ivec2 i0 = ivec2(floor(px));
  vec2 f = px - vec2(i0);
  float t00 = rtAtlasTexel(ox, oy, cell, i0.x, i0.y, wu, wv);
  float t10 = rtAtlasTexel(ox, oy, cell, i0.x + 1, i0.y, wu, wv);
  float t01 = rtAtlasTexel(ox, oy, cell, i0.x, i0.y + 1, wu, wv);
  float t11 = rtAtlasTexel(ox, oy, cell, i0.x + 1, i0.y + 1, wu, wv);
  return mix(mix(t00, t10, f.x), mix(t01, t11, f.x), f.y);
}

vec3 rtDecodeNormal(float packed) {
  float qu = floor(packed / 4096.0);
  float qv = packed - qu * 4096.0;
  vec2 e = vec2(qu, qv) / 4095.0 * 2.0 - 1.0;
  float z = 1.0 - abs(e.x) - abs(e.y);
  if (z < 0.0) e = (1.0 - abs(e.yx)) * vec2(e.x >= 0.0 ? 1.0 : -1.0, e.y >= 0.0 ? 1.0 : -1.0);
  return normalize(vec3(e, z));
}

// a3dMappedUv (shaders/textureMapping.ts) with the shadow ray as the view ray.
vec2 rtEnvironmentUv(vec4 m, vec3 incident, vec3 normal) {
  vec3 i = normalize(incident);
  vec3 n = normalize(normal);
  vec3 d = reflect(i, n);
  if (m.x > 1.5) { vec3 r = refract(i, n, m.w); if (dot(r, r) >= 1e-8) d = r; }
  float c = cos(m.z), s = sin(m.z);
  d = normalize(vec3(c * d.x + s * d.z, d.y, c * d.z - s * d.x));
  if (m.y < 0.5) {
    float longitude = dot(d.xz, d.xz) < 1e-12 ? 0.0 : atan(d.z, d.x);
    return vec2(longitude * 0.15915494309, asin(clamp(d.y, -1.0, 1.0)) * 0.31830988618) + 0.5;
  }
  vec3 a = abs(d);
  float major = max(a.x, max(a.y, a.z));
  float axis = major == a.x ? 0.0 : (major == a.y ? 1.0 : 2.0);
  float side = sign(axis == 0.0 ? d.x : (axis == 1.0 ? d.y : d.z));
  vec2 face = axis == 0.0 ? vec2(-side * d.z, -d.y) : (axis == 1.0 ? vec2(d.x, side * d.z) : vec2(side * d.x, -d.y));
  return (vec2(axis, side < 0.0 ? 1.0 : 0.0) + 0.5 + 0.5 * face / major) / vec2(3.0, 2.0);
}

vec2 rtTransformUv(vec2 uv, vec2 offset, vec2 scale, float rotation) {
  vec2 s = uv * scale;
  float c = cos(rotation), n = sin(rotation);
  return vec2(c * s.x - n * s.y, n * s.x + c * s.y) + offset;
}

// Surface test of a hit (RayTracedAlpha.ts, CPU mirror surfaceBlocks): shape cuts (round points, dashes), then
// base x instance x vertex alpha x base map x mask against the cutoff (mode 1) or a hash (mode 2).
bool rtSurfaceBlocks(int instance, int tri, vec3 hit, vec3 objectHit, vec3 d) {
  vec4 record = rtFetch(u_prd02RtInstances, instance * 4 + 3);
  if (record.z < -0.5) return true;
  int m = int(u_prd02RtScene.x + 0.5) + int(record.z + 0.5) * ${rtMaterialTexels};
  vec4 m0 = rtFetch(u_prd02RtInstances, m);
  vec4 m2 = rtFetch(u_prd02RtInstances, m + 2);
  int flags = int(m2.w + 0.5);
  int s = (tri + int(floor(record.y + 0.5))) * 3; // negative when earlier BLASes carry no records
  vec4 s0 = rtFetch(u_prd02RtSurfaces, s);
  vec4 s1 = rtFetch(u_prd02RtSurfaces, s + 1);
  vec4 s2 = rtFetch(u_prd02RtSurfaces, s + 2);
  float w = 1.0 - hit.x - hit.y;
  vec2 uv = s0.xy * w + s0.zw * hit.x + s1.xy * hit.y;
  if ((flags & 4) != 0 && length(uv - 0.5) > 0.5) return false;
  if ((flags & 8) != 0) {
    vec4 m5 = rtFetch(u_prd02RtInstances, m + 5);
    float period = m5.x + m5.y;
    float coordinate = uv.x * m5.z + m5.w;
    if (coordinate - period * floor(coordinate / period) >= m5.x) return false;
  }
  if (m0.y < 0.5) return true;
  float alpha = m0.z * record.w;
  if ((flags & 1) != 0) alpha *= s1.z * w + s1.w * hit.x + s2.x * hit.y;
  if (m0.w > -0.5 && u_prd02RtScene.y > 0.5) {
    vec4 m1 = rtFetch(u_prd02RtInstances, m + 1);
    vec4 m3 = rtFetch(u_prd02RtInstances, m + 3);
    vec2 base = uv;
    if ((flags & 2) != 0) {
      vec3 n = rtDecodeNormal(s2.y) * w + rtDecodeNormal(s2.z) * hit.x + rtDecodeNormal(s2.w) * hit.y;
      vec4 r0 = rtFetch(u_prd02RtInstances, instance * 4);
      vec4 r1 = rtFetch(u_prd02RtInstances, instance * 4 + 1);
      vec4 r2 = rtFetch(u_prd02RtInstances, instance * 4 + 2);
      vec3 worldNormal = n.x * r0.xyz + n.y * r1.xyz + n.z * r2.xyz;
      base = rtEnvironmentUv(rtFetch(u_prd02RtInstances, m + 4), -d, worldNormal);
    }
    vec2 lin = vec2(base.x + m3.x * base.x + m3.z * base.y, base.y + m3.y * base.x + m3.w * base.y);
    alpha *= rtAtlas(int(floor(m0.w + 0.5)), rtTransformUv(lin, m1.xy, m1.zw, m2.x), m2.y, m2.z);
  }
  vec4 m6 = rtFetch(u_prd02RtInstances, m + 6);
  if (m6.x > -0.5 && u_prd02RtScene.y > 0.5) {
    vec4 m7 = rtFetch(u_prd02RtInstances, m + 7);
    alpha *= rtAtlas(int(floor(m6.x + 0.5)), rtTransformUv(uv, m6.zw, m7.xy, m6.y), m7.z, m7.w);
  }
  float threshold = m0.y > 1.5
    ? max(1e-4, fract(sin(dot(objectHit, vec3(12.9898, 78.233, 37.719)) + u_prd02RtSampling.y * 0.618) * 43758.5453))
    : m0.x;
  return alpha >= threshold;
}

// Two-level any-hit: TLAS over instances (root u_prd02RtSampling.w - 1), each instance's ray in object space
// (unnormalised direction, so t stays the world-space parameter), then its BLAS. Mirror: traceSunShadowScene.
bool a3dTraceAnyHit(vec3 o, vec3 d, float tMax) {
  if (u_prd02RtSampling.w < 0.5) return false;
  vec3 inv = rtSafeInv(d);
  int top[${rtStackSize}];
  int bottom[${rtStackSize}];
  int tsp = 0;
  top[tsp++] = int(u_prd02RtSampling.w + 0.5) - 1;
  int budget = 0;
  for (int guard = 0; guard < 4096; ++guard) {
    if (tsp <= 0) break;
    int node = top[--tsp];
    vec4 lo = rtFetch(u_prd02RtNodes, node * 2);
    vec4 hi = rtFetch(u_prd02RtNodes, node * 2 + 1);
    if (!rtSlab(lo, hi, o, inv, tMax)) continue;
    int first = int(lo.w + 0.5);
    int count = int(hi.w + 0.5);
    if (count == 0) {
      if (tsp + 2 <= ${rtStackSize}) { top[tsp++] = first + 1; top[tsp++] = first; }
      continue;
    }
    for (int k = 0; k < ${rtMaxLeafInstances}; ++k) {
      if (k >= count) break;
      int instance = first + k;
      vec4 r0 = rtFetch(u_prd02RtInstances, instance * 4);
      vec4 r1 = rtFetch(u_prd02RtInstances, instance * 4 + 1);
      vec4 r2 = rtFetch(u_prd02RtInstances, instance * 4 + 2);
      vec4 r3 = rtFetch(u_prd02RtInstances, instance * 4 + 3);
      vec3 lo3 = vec3(dot(r0.xyz, o) + r0.w, dot(r1.xyz, o) + r1.w, dot(r2.xyz, o) + r2.w);
      vec3 ld = vec3(dot(r0.xyz, d), dot(r1.xyz, d), dot(r2.xyz, d));
      vec3 linv = rtSafeInv(ld);
      int bsp = 0;
      bottom[bsp++] = int(r3.x + 0.5);
      for (int inner = 0; inner < 8192; ++inner) {
        if (bsp <= 0 || budget > 16384) break;
        budget += 1;
        int b = bottom[--bsp];
        vec4 blo = rtFetch(u_prd02RtNodes, b * 2);
        vec4 bhi = rtFetch(u_prd02RtNodes, b * 2 + 1);
        if (!rtSlab(blo, bhi, lo3, linv, tMax)) continue;
        int bf = int(blo.w + 0.5);
        int bc = int(bhi.w + 0.5);
        if (bc == 0) {
          if (bsp + 2 <= ${rtStackSize}) { bottom[bsp++] = bf + 1; bottom[bsp++] = bf; }
          continue;
        }
        for (int i = 0; i < ${rtMaxLeafTriangles}; ++i) {
          if (i >= bc) break;
          vec3 hit;
          if (!rtHitTriangle(bf + i, lo3, ld, tMax, hit)) continue;
          if (u_prd02RtScene.z < 0.5 || rtSurfaceBlocks(instance, bf + i, hit, lo3 + ld * hit.z, d)) return true;
        }
      }
    }
  }
  return false;
}

float rtBehind(vec4 clip, vec3 p, vec3 blocker, vec2 uv) {
  if (u_prd02ContactNearFar.z > 0.5) {
    float farZ = rtFarZ();
    vec3 viewDir = normalize(rtWorld(uv, farZ) - rtWorld(uv, 1.0 - farZ));
    return dot(p - blocker, viewDir);
  }
  return clip.w - (u_prd02ContactViewProj * vec4(blocker, 1.0)).w;
}

// Screen-space march for casters the BVH does not hold (same test as the contact mask).
float rtMarch(vec3 pos, vec2 px) {
  float len = u_prd02ContactParams.x;
  float thickness = u_prd02ContactParams.y;
  float steps = max(u_prd02ContactParams.z, 1.0);
  float jitter = rtNoise(px) * u_prd02ContactParams.w;
  ivec2 size = textureSize(u_prd02ContactDepth, 0);
  float occluded = 0.0;
  for (int i = 1; i <= 16; i++) {
    if (float(i) > steps) break;
    float t = (float(i) - jitter) / steps;
    vec3 p = pos + u_prd02ContactSun * (t * len);
    vec4 clip = u_prd02ContactViewProj * vec4(p, 1.0);
    if (clip.w <= 0.0) continue;
    vec2 suv = (clip.xy / clip.w) * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;
    float bz = rtDepth(ivec2(suv * vec2(size)));
    if (rtIsSky(bz)) continue;
    float behind = rtBehind(clip, p, rtWorld(suv, bz), suv);
    if (behind > thickness && behind < len * 2.0) occluded = max(occluded, 1.0 - t);
  }
  return 1.0 - occluded;
}

void main() {
  ivec2 size = textureSize(u_prd02ContactDepth, 0);
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec2 texel = 1.0 / vec2(size);
  float z = rtDepth(pixel);
  if (rtIsSky(z)) { o_vis = vec4(1.0); return; }
  vec2 uv = (vec2(pixel) + 0.5) * texel;
  vec3 pos = rtWorld(uv, z);
  // Normal from the neighbour pair with the smaller depth step on each axis (avoids silhouettes).
  vec3 px0 = rtWorld(uv - vec2(texel.x, 0.0), rtDepth(pixel - ivec2(1, 0)));
  vec3 px1 = rtWorld(uv + vec2(texel.x, 0.0), rtDepth(pixel + ivec2(1, 0)));
  vec3 py0 = rtWorld(uv - vec2(0.0, texel.y), rtDepth(pixel - ivec2(0, 1)));
  vec3 py1 = rtWorld(uv + vec2(0.0, texel.y), rtDepth(pixel + ivec2(0, 1)));
  vec3 dx = length(px1 - pos) < length(pos - px0) ? px1 - pos : pos - px0;
  vec3 dy = length(py1 - pos) < length(pos - py0) ? py1 - pos : pos - py0;
  vec3 n = cross(dx, dy);
  n = dot(n, n) > 1e-20 ? normalize(n) : u_prd02ContactSun;
  vec3 eye = rtWorld(uv, rtFarZ() > 0.5 ? 0.0 : 1.0);
  if (dot(n, eye - pos) < 0.0) n = -n;
  vec3 sun = normalize(u_prd02ContactSun);
  float visibility = 0.0;
  if (dot(n, sun) <= 0.0) {
    visibility = 0.0; // back-facing to the sun: the surface shades itself; forward N.L is already zero
  } else {
    vec3 origin = pos + n * u_prd02RtParams.y;
    vec3 tangent = normalize(abs(sun.y) < 0.99 ? cross(sun, vec3(0.0, 1.0, 0.0)) : cross(sun, vec3(1.0, 0.0, 0.0)));
    vec3 bitangent = cross(sun, tangent);
    float coneTan = tan(u_prd02RtParams.x);
    int samples = int(clamp(u_prd02RtSampling.x, 1.0, 8.0) + 0.5);
    float frame = u_prd02RtSampling.y;
    float lit = 0.0;
    for (int s = 0; s < 8; ++s) {
      if (s >= samples) break;
      vec2 jitterPx = gl_FragCoord.xy + vec2(5.588238 * (frame + float(s) * 7.0), 3.0 * float(s));
      float r = coneTan * sqrt(rtNoise(jitterPx));
      float phi = 6.28318530718 * rtNoise(jitterPx.yx + 17.0);
      vec3 dir = normalize(sun + r * (cos(phi) * tangent + sin(phi) * bitangent));
      if (!a3dTraceAnyHit(origin, dir, u_prd02RtParams.z)) lit += 1.0;
    }
    visibility = lit / float(samples);
  }
  if (u_prd02RtSampling.z > 0.5) visibility *= rtMarch(pos, gl_FragCoord.xy);
  if (u_prd02RtTemporal.y > 0.5) {
    float previous = texelFetch(u_prd02RtHistory, pixel, 0).r;
    visibility = mix(previous, visibility, clamp(u_prd02RtTemporal.x, 0.0, 1.0));
  }
  o_vis = vec4(visibility);
}
`;
