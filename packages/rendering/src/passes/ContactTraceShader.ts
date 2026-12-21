/**
 * Trace mode of the contact-shadow mask (`shadows.rayTraced`): per half-resolution mask pixel, reconstruct the visible
 * surface from camera depth, estimate its normal from the neighbouring depth, offset the origin by `normalBias` along
 * that normal, and trace `samples` any-hit rays toward the sun against the BVH textures built by
 * `shadows/RayTracedSunShadows.ts`. Rays are jittered uniformly over the sun's disc (`sunAngularRadius`) with
 * interleaved gradient noise offset by the frame index. The traversal walks the two-level BVH: a fixed 32-entry stack
 * over the TLAS, each instance's ray transformed into object space, a second 32-entry stack over its BLAS, Möller–Trumbore
 * triangle tests and, for instances with a surface slot (alpha cut-outs, round points, dashed lines), the forward pass's
 * coverage test of the hit (base / instance / vertex alpha, base map with its UV transform or environment mapping, mask). The
 * CPU mirror is `traceSunShadowScene`. A ray visits at most 16 384 BLAS nodes (a guard against pathological overlap).
 *
 * Output `r` = lit fraction of the rays, multiplied by the screen-space contact march when some casters are not in the
 * BVH (`u_prd02RtSampling.z > 0.5`, see `RAY_TRACED_SHADOWS_PARTIAL`), then blended with the previous frame's mask by
 * `temporalAlpha` when `u_prd02RtTemporal.y > 0.5` (the contributor sets it only when the camera view-projection is
 * bit-identical to the previous traced frame). `intensity` is applied by the forward consumer as the mask strength.
 *
 * GLSL ES 3.00 and WGSL run the same steps; data textures are read with `texelFetch` / `textureLoad` only.
 */

import type { ShaderSources } from "../RenderDevice";
import { RT_ALPHA_ATLAS_WIDTH, RT_MATERIAL_TEXELS, RT_MAX_LEAF_INSTANCES, RT_MAX_LEAF_TRIANGLES, RT_STACK_SIZE, RT_TEXTURE_WIDTH } from "../shadows/RayTracedSunShadows";

const TRACE_VERT = /* glsl */ `#version 300 es
// @aura3d-shader:prd02_contact_trace
in vec2 a_position;
out vec2 v_uv;
void main() { v_uv = a_position * 0.5 + 0.5; gl_Position = vec4(a_position, 0.0, 1.0); }
`;

const TRACE_FRAG = /* glsl */ `#version 300 es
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
vec4 rtFetch(highp sampler2D t, int i) { return texelFetch(t, ivec2(i % ${RT_TEXTURE_WIDTH}, i / ${RT_TEXTURE_WIDTH}), 0); }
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
  int perRow = ${RT_ALPHA_ATLAS_WIDTH} / cell;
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
  int m = int(u_prd02RtScene.x + 0.5) + int(record.z + 0.5) * ${RT_MATERIAL_TEXELS};
  vec4 m0 = rtFetch(u_prd02RtInstances, m);
  vec4 m2 = rtFetch(u_prd02RtInstances, m + 2);
  int flags = int(m2.w + 0.5);
  int s = (tri + int(record.y + 0.5)) * 3;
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
  int top[${RT_STACK_SIZE}];
  int bottom[${RT_STACK_SIZE}];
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
      if (tsp + 2 <= ${RT_STACK_SIZE}) { top[tsp++] = first + 1; top[tsp++] = first; }
      continue;
    }
    for (int k = 0; k < ${RT_MAX_LEAF_INSTANCES}; ++k) {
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
          if (bsp + 2 <= ${RT_STACK_SIZE}) { bottom[bsp++] = bf + 1; bottom[bsp++] = bf; }
          continue;
        }
        for (int i = 0; i < ${RT_MAX_LEAF_TRIANGLES}; ++i) {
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

const TRACE_VERT_WGSL = /* wgsl */ `
// @aura3d-shader:prd02_contact_trace
/* @aura3d-bindings */
struct TraceVertex { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32>, };
@vertex fn vs_main(@location(0) position: vec2<f32>) -> TraceVertex {
  var out: TraceVertex;
  out.position = vec4<f32>(position, 0.0, 1.0);
  out.uv = vec2<f32>(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5);
  return out;
}
`;

// WebGPU: top-left origin for attachments and texture coordinates; NDC y is flipped when unprojecting.
const TRACE_FRAG_WGSL = /* wgsl */ `
// @aura3d-shader:prd02_contact_trace
/* @aura3d-bindings */
fn rtDepthSize() -> vec2<i32> { return vec2<i32>(textureDimensions(u_prd02ContactDepthTexture)); }
fn rtDepth(p: vec2<i32>) -> f32 {
  let size = rtDepthSize();
  return textureLoad(u_prd02ContactDepthTexture, clamp(p, vec2<i32>(0), size - vec2<i32>(1)), 0);
}
fn rtClipZ(z: f32) -> f32 { if (aura.u_prd02ContactDepthMode.y > 0.5) { return z; } return z * 2.0 - 1.0; }
fn rtIsSky(z: f32) -> bool { if (aura.u_prd02ContactDepthMode.x > 0.5) { return z <= 0.000001; } return z >= 0.999999; }
fn rtFarZ() -> f32 { if (aura.u_prd02ContactDepthMode.x > 0.5) { return 0.0; } return 1.0; }
fn rtWorld(uv: vec2<f32>, z: f32) -> vec3<f32> {
  let w = aura.u_prd02ContactInvViewProj * vec4<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, rtClipZ(z), 1.0);
  return w.xyz / w.w;
}
fn rtNode(i: i32) -> vec4<f32> { return textureLoad(u_prd02RtNodesTexture, vec2<i32>(i % ${RT_TEXTURE_WIDTH}, i / ${RT_TEXTURE_WIDTH}), 0); }
fn rtTri(i: i32) -> vec4<f32> { return textureLoad(u_prd02RtTrianglesTexture, vec2<i32>(i % ${RT_TEXTURE_WIDTH}, i / ${RT_TEXTURE_WIDTH}), 0); }
fn rtNoise(px: vec2<f32>) -> f32 { return fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y)); }
struct RtHit { ok: bool, uvt: vec3<f32>, };
fn rtHitTriangle(tri: i32, o: vec3<f32>, d: vec3<f32>, tMax: f32) -> RtHit {
  var miss: RtHit;
  miss.ok = false;
  miss.uvt = vec3<f32>(0.0);
  let v0 = rtTri(tri * 3).xyz;
  let e1 = rtTri(tri * 3 + 1).xyz;
  let e2 = rtTri(tri * 3 + 2).xyz;
  let p = cross(d, e2);
  let det = dot(e1, p);
  if (abs(det) < 1e-12) { return miss; }
  let inv = 1.0 / det;
  let t = o - v0;
  let u = dot(t, p) * inv;
  if (u < 0.0 || u > 1.0) { return miss; }
  let q = cross(t, e1);
  let v = dot(d, q) * inv;
  if (v < 0.0 || u + v > 1.0) { return miss; }
  let th = dot(e2, q) * inv;
  var out: RtHit;
  out.ok = th > 1e-6 && th < tMax;
  out.uvt = vec3<f32>(u, v, th);
  return out;
}
fn rtSlab(lo: vec4<f32>, hi: vec4<f32>, o: vec3<f32>, inv: vec3<f32>, tMax: f32) -> bool {
  let t1 = (lo.xyz - o) * inv;
  let t2 = (hi.xyz - o) * inv;
  let tn = min(t1, t2);
  let tf = max(t1, t2);
  let tNear = max(max(max(tn.x, tn.y), tn.z), 0.0);
  let tFar = min(min(min(tf.x, tf.y), tf.z), tMax);
  return tNear <= tFar;
}
fn rtSafeInv(d: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(1.0) / select(vec3<f32>(1e-12), d, abs(d) > vec3<f32>(1e-12));
}
fn rtInst(i: i32) -> vec4<f32> { return textureLoad(u_prd02RtInstancesTexture, vec2<i32>(i % ${RT_TEXTURE_WIDTH}, i / ${RT_TEXTURE_WIDTH}), 0); }
fn rtSurf(i: i32) -> vec4<f32> { return textureLoad(u_prd02RtSurfacesTexture, vec2<i32>(i % ${RT_TEXTURE_WIDTH}, i / ${RT_TEXTURE_WIDTH}), 0); }
fn rtWrap(t: f32, mode: f32) -> f32 {
  if (mode > 0.5 && mode < 1.5) { return clamp(t, 0.0, 1.0); }
  if (mode > 1.5) { let m = t - 2.0 * floor(t * 0.5); return select(m, 2.0 - m, m > 1.0); }
  return t - floor(t);
}
fn rtAtlasTexel(ox: i32, oy: i32, cell: i32, x: i32, y: i32, wu: f32, wv: f32) -> f32 {
  let cx = select(clamp(x, 0, cell - 1), (x + cell) % cell, wu < 0.5);
  let cy = select(clamp(y, 0, cell - 1), (y + cell) % cell, wv < 0.5);
  return textureLoad(u_prd02RtAlphaAtlasTexture, vec2<i32>(ox + cx, oy + cy), 0).a;
}
fn rtAtlas(cellIndex: i32, uv: vec2<f32>, wu: f32, wv: f32) -> f32 {
  let cell = i32(aura.u_prd02RtScene.y + 0.5);
  let perRow = ${RT_ALPHA_ATLAS_WIDTH} / cell;
  let ox = (cellIndex % perRow) * cell;
  let oy = (cellIndex / perRow) * cell;
  let px = vec2<f32>(rtWrap(uv.x, wu), rtWrap(uv.y, wv)) * f32(cell) - vec2<f32>(0.5);
  let i0 = vec2<i32>(floor(px));
  let f = px - vec2<f32>(i0);
  let t00 = rtAtlasTexel(ox, oy, cell, i0.x, i0.y, wu, wv);
  let t10 = rtAtlasTexel(ox, oy, cell, i0.x + 1, i0.y, wu, wv);
  let t01 = rtAtlasTexel(ox, oy, cell, i0.x, i0.y + 1, wu, wv);
  let t11 = rtAtlasTexel(ox, oy, cell, i0.x + 1, i0.y + 1, wu, wv);
  return mix(mix(t00, t10, f.x), mix(t01, t11, f.x), f.y);
}
fn rtDecodeNormal(packed: f32) -> vec3<f32> {
  let qu = floor(packed / 4096.0);
  let qv = packed - qu * 4096.0;
  var e = vec2<f32>(qu, qv) / 4095.0 * 2.0 - vec2<f32>(1.0);
  let z = 1.0 - abs(e.x) - abs(e.y);
  if (z < 0.0) { e = (vec2<f32>(1.0) - abs(e.yx)) * vec2<f32>(select(-1.0, 1.0, e.x >= 0.0), select(-1.0, 1.0, e.y >= 0.0)); }
  return normalize(vec3<f32>(e, z));
}
fn rtEnvironmentUv(m: vec4<f32>, incident: vec3<f32>, normal: vec3<f32>) -> vec2<f32> {
  let i = normalize(incident);
  let n = normalize(normal);
  var d = reflect(i, n);
  if (m.x > 1.5) { let r = refract(i, n, m.w); if (dot(r, r) >= 1e-8) { d = r; } }
  let c = cos(m.z);
  let s = sin(m.z);
  d = normalize(vec3<f32>(c * d.x + s * d.z, d.y, c * d.z - s * d.x));
  if (m.y < 0.5) {
    var longitude = 0.0;
    if (dot(d.xz, d.xz) >= 1e-12) { longitude = atan2(d.z, d.x); }
    return vec2<f32>(longitude * 0.15915494309, asin(clamp(d.y, -1.0, 1.0)) * 0.31830988618) + vec2<f32>(0.5);
  }
  let a = abs(d);
  let major = max(a.x, max(a.y, a.z));
  var axis = 2.0;
  if (major == a.x) { axis = 0.0; } else if (major == a.y) { axis = 1.0; }
  var component = d.z;
  if (axis == 0.0) { component = d.x; } else if (axis == 1.0) { component = d.y; }
  let side = sign(component);
  var face = vec2<f32>(side * d.x, -d.y);
  if (axis == 0.0) { face = vec2<f32>(-side * d.z, -d.y); } else if (axis == 1.0) { face = vec2<f32>(d.x, side * d.z); }
  return (vec2<f32>(axis, select(0.0, 1.0, side < 0.0)) + vec2<f32>(0.5) + 0.5 * face / major) / vec2<f32>(3.0, 2.0);
}
fn rtTransformUv(uv: vec2<f32>, offset: vec2<f32>, scale: vec2<f32>, rotation: f32) -> vec2<f32> {
  let s = uv * scale;
  let c = cos(rotation);
  let n = sin(rotation);
  return vec2<f32>(c * s.x - n * s.y, n * s.x + c * s.y) + offset;
}
fn rtSurfaceBlocks(instance: i32, tri: i32, hit: vec3<f32>, objectHit: vec3<f32>, d: vec3<f32>) -> bool {
  let record = rtInst(instance * 4 + 3);
  if (record.z < -0.5) { return true; }
  let m = i32(aura.u_prd02RtScene.x + 0.5) + i32(record.z + 0.5) * ${RT_MATERIAL_TEXELS};
  let m0 = rtInst(m);
  let m2 = rtInst(m + 2);
  let flags = i32(m2.w + 0.5);
  let s = (tri + i32(record.y + 0.5)) * 3;
  let s0 = rtSurf(s);
  let s1 = rtSurf(s + 1);
  let s2 = rtSurf(s + 2);
  let w = 1.0 - hit.x - hit.y;
  let uv = s0.xy * w + s0.zw * hit.x + s1.xy * hit.y;
  if ((flags & 4) != 0 && length(uv - vec2<f32>(0.5)) > 0.5) { return false; }
  if ((flags & 8) != 0) {
    let m5 = rtInst(m + 5);
    let period = m5.x + m5.y;
    let coordinate = uv.x * m5.z + m5.w;
    if (coordinate - period * floor(coordinate / period) >= m5.x) { return false; }
  }
  if (m0.y < 0.5) { return true; }
  var alpha = m0.z * record.w;
  if ((flags & 1) != 0) { alpha *= s1.z * w + s1.w * hit.x + s2.x * hit.y; }
  if (m0.w > -0.5 && aura.u_prd02RtScene.y > 0.5) {
    let m1 = rtInst(m + 1);
    let m3 = rtInst(m + 3);
    var base = uv;
    if ((flags & 2) != 0) {
      let n = rtDecodeNormal(s2.y) * w + rtDecodeNormal(s2.z) * hit.x + rtDecodeNormal(s2.w) * hit.y;
      let r0 = rtInst(instance * 4);
      let r1 = rtInst(instance * 4 + 1);
      let r2 = rtInst(instance * 4 + 2);
      let worldNormal = n.x * r0.xyz + n.y * r1.xyz + n.z * r2.xyz;
      base = rtEnvironmentUv(rtInst(m + 4), -d, worldNormal);
    }
    let lin = vec2<f32>(base.x + m3.x * base.x + m3.z * base.y, base.y + m3.y * base.x + m3.w * base.y);
    alpha *= rtAtlas(i32(floor(m0.w + 0.5)), rtTransformUv(lin, m1.xy, m1.zw, m2.x), m2.y, m2.z);
  }
  let m6 = rtInst(m + 6);
  if (m6.x > -0.5 && aura.u_prd02RtScene.y > 0.5) {
    let m7 = rtInst(m + 7);
    alpha *= rtAtlas(i32(floor(m6.x + 0.5)), rtTransformUv(uv, m6.zw, m7.xy, m6.y), m7.z, m7.w);
  }
  var threshold = m0.x;
  if (m0.y > 1.5) {
    threshold = max(1e-4, fract(sin(dot(objectHit, vec3<f32>(12.9898, 78.233, 37.719)) + aura.u_prd02RtSampling.y * 0.618) * 43758.5453));
  }
  return alpha >= threshold;
}
fn traceAnyHit(o: vec3<f32>, d: vec3<f32>, tMax: f32) -> bool {
  if (aura.u_prd02RtSampling.w < 0.5) { return false; }
  let inv = rtSafeInv(d);
  var top: array<i32, ${RT_STACK_SIZE}>;
  var bottom: array<i32, ${RT_STACK_SIZE}>;
  var tsp = 1;
  top[0] = i32(aura.u_prd02RtSampling.w + 0.5) - 1;
  var budget = 0;
  for (var guard = 0; guard < 4096; guard++) {
    if (tsp <= 0) { break; }
    tsp -= 1;
    let node = top[tsp];
    let lo = rtNode(node * 2);
    let hi = rtNode(node * 2 + 1);
    if (!rtSlab(lo, hi, o, inv, tMax)) { continue; }
    let first = i32(lo.w + 0.5);
    let count = i32(hi.w + 0.5);
    if (count == 0) {
      if (tsp + 2 <= ${RT_STACK_SIZE}) { top[tsp] = first + 1; top[tsp + 1] = first; tsp += 2; }
      continue;
    }
    for (var k = 0; k < ${RT_MAX_LEAF_INSTANCES}; k++) {
      if (k >= count) { break; }
      let instance = first + k;
      let r0 = rtInst(instance * 4);
      let r1 = rtInst(instance * 4 + 1);
      let r2 = rtInst(instance * 4 + 2);
      let r3 = rtInst(instance * 4 + 3);
      let lo3 = vec3<f32>(dot(r0.xyz, o) + r0.w, dot(r1.xyz, o) + r1.w, dot(r2.xyz, o) + r2.w);
      let ld = vec3<f32>(dot(r0.xyz, d), dot(r1.xyz, d), dot(r2.xyz, d));
      let linv = rtSafeInv(ld);
      var bsp = 1;
      bottom[0] = i32(r3.x + 0.5);
      for (var inner = 0; inner < 8192; inner++) {
        if (bsp <= 0 || budget > 16384) { break; }
        budget += 1;
        bsp -= 1;
        let b = bottom[bsp];
        let blo = rtNode(b * 2);
        let bhi = rtNode(b * 2 + 1);
        if (!rtSlab(blo, bhi, lo3, linv, tMax)) { continue; }
        let bf = i32(blo.w + 0.5);
        let bc = i32(bhi.w + 0.5);
        if (bc == 0) {
          if (bsp + 2 <= ${RT_STACK_SIZE}) { bottom[bsp] = bf + 1; bottom[bsp + 1] = bf; bsp += 2; }
          continue;
        }
        for (var i = 0; i < ${RT_MAX_LEAF_TRIANGLES}; i++) {
          if (i >= bc) { break; }
          let hit = rtHitTriangle(bf + i, lo3, ld, tMax);
          if (!hit.ok) { continue; }
          if (aura.u_prd02RtScene.z < 0.5 || rtSurfaceBlocks(instance, bf + i, hit.uvt, lo3 + ld * hit.uvt.z, d)) { return true; }
        }
      }
    }
  }
  return false;
}
fn rtBehind(clip: vec4<f32>, p: vec3<f32>, blocker: vec3<f32>, uv: vec2<f32>) -> f32 {
  if (aura.u_prd02ContactNearFar.z > 0.5) {
    let farZ = rtFarZ();
    let viewDir = normalize(rtWorld(uv, farZ) - rtWorld(uv, 1.0 - farZ));
    return dot(p - blocker, viewDir);
  }
  return clip.w - (aura.u_prd02ContactViewProj * vec4<f32>(blocker, 1.0)).w;
}
fn rtMarch(pos: vec3<f32>, px: vec2<f32>) -> f32 {
  let len = aura.u_prd02ContactParams.x;
  let thickness = aura.u_prd02ContactParams.y;
  let steps = max(aura.u_prd02ContactParams.z, 1.0);
  let jitter = rtNoise(px) * aura.u_prd02ContactParams.w;
  let size = vec2<f32>(rtDepthSize());
  var occluded = 0.0;
  for (var i = 1; i <= 16; i++) {
    if (f32(i) > steps) { break; }
    let t = (f32(i) - jitter) / steps;
    let p = pos + aura.u_prd02ContactSun * (t * len);
    let clip = aura.u_prd02ContactViewProj * vec4<f32>(p, 1.0);
    if (clip.w <= 0.0) { continue; }
    let ndc = clip.xy / clip.w;
    let suv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    if (any(suv < vec2<f32>(0.0)) || any(suv > vec2<f32>(1.0))) { continue; }
    let bz = rtDepth(vec2<i32>(suv * size));
    if (rtIsSky(bz)) { continue; }
    let behind = rtBehind(clip, p, rtWorld(suv, bz), suv);
    if (behind > thickness && behind < len * 2.0) { occluded = max(occluded, 1.0 - t); }
  }
  return 1.0 - occluded;
}
@fragment fn fs_main(@location(0) uvIn: vec2<f32>, @builtin(position) fragment: vec4<f32>) -> @location(0) vec4<f32> {
  let size = rtDepthSize();
  let pixel = vec2<i32>(fragment.xy);
  let texel = vec2<f32>(1.0) / vec2<f32>(size);
  let z = rtDepth(pixel);
  if (rtIsSky(z)) { return vec4<f32>(1.0); }
  let uv = (vec2<f32>(pixel) + vec2<f32>(0.5)) * texel;
  let pos = rtWorld(uv, z);
  let px0 = rtWorld(uv - vec2<f32>(texel.x, 0.0), rtDepth(pixel - vec2<i32>(1, 0)));
  let px1 = rtWorld(uv + vec2<f32>(texel.x, 0.0), rtDepth(pixel + vec2<i32>(1, 0)));
  let py0 = rtWorld(uv - vec2<f32>(0.0, texel.y), rtDepth(pixel - vec2<i32>(0, 1)));
  let py1 = rtWorld(uv + vec2<f32>(0.0, texel.y), rtDepth(pixel + vec2<i32>(0, 1)));
  let dx = select(pos - px0, px1 - pos, length(px1 - pos) < length(pos - px0));
  let dy = select(pos - py0, py1 - pos, length(py1 - pos) < length(pos - py0));
  var n = cross(dx, dy);
  if (dot(n, n) > 1e-20) { n = normalize(n); } else { n = aura.u_prd02ContactSun; }
  let eye = rtWorld(uv, 1.0 - rtFarZ());
  if (dot(n, eye - pos) < 0.0) { n = -n; }
  let sun = normalize(aura.u_prd02ContactSun);
  var visibility = 0.0;
  if (dot(n, sun) > 0.0) {
    let origin = pos + n * aura.u_prd02RtParams.y;
    var tangent = cross(sun, vec3<f32>(1.0, 0.0, 0.0));
    if (abs(sun.y) < 0.99) { tangent = cross(sun, vec3<f32>(0.0, 1.0, 0.0)); }
    tangent = normalize(tangent);
    let bitangent = cross(sun, tangent);
    let coneTan = tan(aura.u_prd02RtParams.x);
    let samples = i32(clamp(aura.u_prd02RtSampling.x, 1.0, 8.0) + 0.5);
    let frame = aura.u_prd02RtSampling.y;
    var lit = 0.0;
    for (var s = 0; s < 8; s++) {
      if (s >= samples) { break; }
      let jitterPx = fragment.xy + vec2<f32>(5.588238 * (frame + f32(s) * 7.0), 3.0 * f32(s));
      let r = coneTan * sqrt(rtNoise(jitterPx));
      let phi = 6.28318530718 * rtNoise(jitterPx.yx + vec2<f32>(17.0));
      let dir = normalize(sun + r * (cos(phi) * tangent + sin(phi) * bitangent));
      if (!traceAnyHit(origin, dir, aura.u_prd02RtParams.z)) { lit += 1.0; }
    }
    visibility = lit / f32(samples);
  }
  if (aura.u_prd02RtSampling.z > 0.5) { visibility *= rtMarch(pos, fragment.xy); }
  if (aura.u_prd02RtTemporal.y > 0.5) {
    let previous = textureLoad(u_prd02RtHistoryTexture, pixel, 0).r;
    visibility = mix(previous, visibility, clamp(aura.u_prd02RtTemporal.x, 0.0, 1.0));
  }
  return vec4<f32>(visibility);
}
`;

/** Paired trace sources (portable bindings), exposed for offline validation and device tests. */
export const CONTACT_TRACE_SHADER_SOURCES: ShaderSources = {
  label: "a3d_prd02_contact_trace", marker: "@aura3d-shader:prd02_contact_trace",
  vertex: TRACE_VERT, fragment: TRACE_FRAG,
  webgpu: { vertex: TRACE_VERT_WGSL, fragment: TRACE_FRAG_WGSL },
  portableBindings: [
    { name: "u_prd02ContactInvViewProj", kind: "mat4" },
    { name: "u_prd02ContactViewProj", kind: "mat4" },
    { name: "u_prd02ContactSun", kind: "vec3" },
    { name: "u_prd02ContactParams", kind: "vec4" },
    { name: "u_prd02ContactNearFar", kind: "vec3" },
    { name: "u_prd02ContactDepthMode", kind: "vec2" },
    { name: "u_prd02RtParams", kind: "vec4" },
    { name: "u_prd02RtSampling", kind: "vec4" },
    { name: "u_prd02RtTemporal", kind: "vec2" },
    { name: "u_prd02RtScene", kind: "vec4" },
    { name: "u_prd02ContactDepth", kind: "depth2d", required: true },
    { name: "u_prd02RtNodes", kind: "texture2d", required: true },
    { name: "u_prd02RtTriangles", kind: "texture2d", required: true },
    { name: "u_prd02RtHistory", kind: "texture2d", required: true },
    { name: "u_prd02RtInstances", kind: "texture2d", required: true },
    { name: "u_prd02RtSurfaces", kind: "texture2d", required: true },
    { name: "u_prd02RtAlphaAtlas", kind: "texture2d", required: true }
  ]
};
