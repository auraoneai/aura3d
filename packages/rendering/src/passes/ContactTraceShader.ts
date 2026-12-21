/**
 * Trace mode of the contact-shadow mask (`shadows.rayTraced`): per half-resolution mask pixel, reconstruct the visible
 * surface from camera depth, estimate its normal from the neighbouring depth, offset the origin by `normalBias` along
 * that normal, and trace `samples` any-hit rays toward the sun against the BVH textures built by
 * `shadows/RayTracedSunShadows.ts`. Rays are jittered uniformly over the sun's disc (`sunAngularRadius`) with
 * interleaved gradient noise offset by the frame index. The traversal is a fixed 32-entry stack over the node texture
 * with Möller–Trumbore triangle tests, the same algorithm as the CPU mirror `traceSunShadowBvh`.
 *
 * Output `r` = lit fraction of the rays, multiplied by the screen-space contact march when some casters are not in the
 * BVH (`u_prd02RtSampling.z > 0.5`, see `RAY_TRACED_SHADOWS_PARTIAL`), then blended with the previous frame's mask by
 * `temporalAlpha` when `u_prd02RtTemporal.y > 0.5` (the contributor sets it only when the camera view-projection is
 * bit-identical to the previous traced frame). `intensity` is applied by the forward consumer as the mask strength.
 *
 * GLSL ES 3.00 and WGSL run the same steps; data textures are read with `texelFetch` / `textureLoad` only.
 */

import type { ShaderSources } from "../RenderDevice";
import { RT_MAX_LEAF_TRIANGLES, RT_STACK_SIZE, RT_TEXTURE_WIDTH } from "../shadows/RayTracedSunShadows";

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
uniform mat4 u_prd02ContactInvViewProj;
uniform mat4 u_prd02ContactViewProj;
uniform vec3 u_prd02ContactSun;       // toward the light
uniform vec4 u_prd02ContactParams;    // march: length, thickness, steps, jitter
uniform vec3 u_prd02ContactNearFar;   // near, far, orthographic
uniform vec2 u_prd02ContactDepthMode; // reversed, zero-to-one
uniform vec4 u_prd02RtParams;         // sunAngularRadius, normalBias, maxRayDistance, unused
uniform vec4 u_prd02RtSampling;       // samples, frameIndex, march-excluded 0|1, nodeCount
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

bool rtHitTriangle(int tri, vec3 o, vec3 d, float tMax) {
  vec3 v0 = rtFetch(u_prd02RtTriangles, tri * 3).xyz;
  vec3 e1 = rtFetch(u_prd02RtTriangles, tri * 3 + 1).xyz;
  vec3 e2 = rtFetch(u_prd02RtTriangles, tri * 3 + 2).xyz;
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
  float hit = dot(e2, q) * inv;
  return hit > 1e-6 && hit < tMax;
}

bool a3dTraceAnyHit(vec3 o, vec3 d, float tMax) {
  if (u_prd02RtSampling.w < 0.5) return false;
  vec3 sd = vec3(abs(d.x) > 1e-12 ? d.x : 1e-12, abs(d.y) > 1e-12 ? d.y : 1e-12, abs(d.z) > 1e-12 ? d.z : 1e-12);
  vec3 inv = 1.0 / sd;
  int stack[${RT_STACK_SIZE}];
  int sp = 0;
  stack[sp++] = 0;
  for (int guard = 0; guard < 8192; ++guard) {
    if (sp <= 0) break;
    int node = stack[--sp];
    vec4 lo = rtFetch(u_prd02RtNodes, node * 2);
    vec4 hi = rtFetch(u_prd02RtNodes, node * 2 + 1);
    vec3 t1 = (lo.xyz - o) * inv;
    vec3 t2 = (hi.xyz - o) * inv;
    vec3 tn = min(t1, t2);
    vec3 tf = max(t1, t2);
    float tNear = max(max(max(tn.x, tn.y), tn.z), 0.0);
    float tFar = min(min(min(tf.x, tf.y), tf.z), tMax);
    if (tNear > tFar) continue;
    int first = int(lo.w + 0.5);
    int count = int(hi.w + 0.5);
    if (count > 0) {
      for (int i = 0; i < ${RT_MAX_LEAF_TRIANGLES}; ++i) {
        if (i >= count) break;
        if (rtHitTriangle(first + i, o, d, tMax)) return true;
      }
    } else if (sp + 2 <= ${RT_STACK_SIZE}) {
      stack[sp++] = first + 1;
      stack[sp++] = first;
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
fn rtHitTriangle(tri: i32, o: vec3<f32>, d: vec3<f32>, tMax: f32) -> bool {
  let v0 = rtTri(tri * 3).xyz;
  let e1 = rtTri(tri * 3 + 1).xyz;
  let e2 = rtTri(tri * 3 + 2).xyz;
  let p = cross(d, e2);
  let det = dot(e1, p);
  if (abs(det) < 1e-12) { return false; }
  let inv = 1.0 / det;
  let t = o - v0;
  let u = dot(t, p) * inv;
  if (u < 0.0 || u > 1.0) { return false; }
  let q = cross(t, e1);
  let v = dot(d, q) * inv;
  if (v < 0.0 || u + v > 1.0) { return false; }
  let hit = dot(e2, q) * inv;
  return hit > 1e-6 && hit < tMax;
}
fn traceAnyHit(o: vec3<f32>, d: vec3<f32>, tMax: f32) -> bool {
  if (aura.u_prd02RtSampling.w < 0.5) { return false; }
  let sd = select(vec3<f32>(1e-12), d, abs(d) > vec3<f32>(1e-12));
  let inv = vec3<f32>(1.0) / sd;
  var stack: array<i32, ${RT_STACK_SIZE}>;
  var sp = 1;
  stack[0] = 0;
  for (var guard = 0; guard < 8192; guard++) {
    if (sp <= 0) { break; }
    sp -= 1;
    let node = stack[sp];
    let lo = rtNode(node * 2);
    let hi = rtNode(node * 2 + 1);
    let t1 = (lo.xyz - o) * inv;
    let t2 = (hi.xyz - o) * inv;
    let tn = min(t1, t2);
    let tf = max(t1, t2);
    let tNear = max(max(max(tn.x, tn.y), tn.z), 0.0);
    let tFar = min(min(min(tf.x, tf.y), tf.z), tMax);
    if (tNear > tFar) { continue; }
    let first = i32(lo.w + 0.5);
    let count = i32(hi.w + 0.5);
    if (count > 0) {
      for (var i = 0; i < ${RT_MAX_LEAF_TRIANGLES}; i++) {
        if (i >= count) { break; }
        if (rtHitTriangle(first + i, o, d, tMax)) { return true; }
      }
    } else if (sp + 2 <= ${RT_STACK_SIZE}) {
      stack[sp] = first + 1;
      stack[sp + 1] = first;
      sp += 2;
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
    { name: "u_prd02ContactDepth", kind: "depth2d", required: true },
    { name: "u_prd02RtNodes", kind: "texture2d", required: true },
    { name: "u_prd02RtTriangles", kind: "texture2d", required: true },
    { name: "u_prd02RtHistory", kind: "texture2d", required: true }
  ]
};
