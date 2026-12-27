import { SSR_ENV_GLSL } from "./ssrEnvironment";
/**
 * GU47 E-C (EC-6) — S3 screen-space reflections for the v2 post chain
 * (WebGL2, GLSL ES 3.00). Off unless the scene authors
 * `effects.screenSpaceReflections()` (and the tier allows S3: High+).
 *
 * SSR_TRACE_GLSL (half-res RGBA16F, rgb = reflected radiance, a = confidence):
 *   - view position from the S1 linear depth (`.r` = positive view distance)
 *     and the projection's focal terms; the normal from the cross product of
 *     the neighbouring view positions (the forward pass has no G-buffer);
 *   - a linear view-space march along reflect(V, N) of `AURA_SSR_STEPS`
 *     steps over `u_maxDistance` metres; where the ray crosses behind the
 *     depth buffer, 4 binary refinement steps, and a hit is a refined point
 *     behind it by less than `u_thickness` (GU47 phase 2: the unrefined test
 *     missed surfaces thinner than one 0.75 m step);
 *   - the hit colour comes from the previous frame (TAA history, reprojected
 *     through `u_viewToPrevClip` = prevViewProj · inv(view)) when
 *     `u_reproject = 1`, else from this frame's HDR colour;
 *   - confidence = hit · Schlick fresnel (F0 0.04) · screen-edge fade ·
 *     march-distance fade (refined hit distance) · camera-facing fade · roughness gate
 *     (`1 − smoothstep(0.35, 0.5, roughness)`, i.e. nothing above the 0.5
 *     cutoff). Where confidence falls to 0 the composite leaves the forward
 *     result, which already carries the nearest reflection probe's IBL — the
 *     reflection fades to the probe instead of to black.
 *
 * SSR_COMPOSITE_GLSL (full-res): `hdr + reflection · confidence · intensity`, the half-res trace filtered by a 3x3
 *   tent over receiver texels (6.0: the spatial denoise of the per-pixel march offset; non-receivers write .r = -1).
 *
 * Curved receivers: a mirror that bends squeezes many source pixels into one, and one sample per pixel then draws the
 * reflection as contour bands and dots. The trace measures that squeeze from how the normal turns across the pixel, averages
 * the reflected colour over a footprint that wide, fades hits out toward the thickness limit and marks the pixel (alpha + 2)
 * so the composite filters it with its neighbours. A plane does not turn, so it keeps one sharp sample and the hard tests.
 *
 * AURA_SSR_MATERIAL reads same-frame forward guides. Only a frame without
 * guides uses the old node roughness hint and default dielectric F0.
 */

const HEADER = `#version 300 es
precision highp float;
precision highp int;
`;

export const SSR_TRACE_GLSL = /* glsl */ `${HEADER}
uniform sampler2D u_color;           // reflection source: history (u_reproject = 1) or this frame's HDR
uniform highp sampler2D u_linearDepth; // full-res S1 linear depth (.r, metres)
uniform mat4 u_projection;           // this frame's projection
uniform mat4 u_viewToPrevClip;       // prevViewProj · inv(view); used when u_reproject = 1
uniform int u_reproject;
uniform highp sampler2D u_historyDepth;
uniform vec2 u_historyJitter;
uniform sampler2D u_currentHdr;
#ifdef AURA_SSR_MATERIAL
uniform highp sampler2D u_ssrNormalDepth;
uniform highp sampler2D u_ssrSpecular;
#endif
#ifdef AURA_SSR_ENV
${SSR_ENV_GLSL}
#endif
uniform int u_ortho;
uniform float u_far;
uniform float u_maxDistance;         // metres along the reflected ray
uniform float u_thickness;           // metres behind the depth buffer that still count as a hit
uniform int u_receiverCount;
uniform vec4 u_receivers[144];
uniform int u_stochastic;
uniform mat4 u_inverseView;
uniform float u_distanceFalloff;
uniform int u_fresnel;
uniform float u_roughness;           // surface roughness hint; cutoff 0.5
out vec4 o_color;
// Not a reflection receiver (sky, depth cliff, matte or unguided pixel): the composite filter skips it, so no
// neighbouring reflection bleeds onto it. A receiver whose ray missed writes vec4(0).
const vec4 AURA_SSR_NOT_RECEIVER = vec4(-1.0, 0.0, 0.0, 0.0);

#ifndef AURA_SSR_STEPS
#define AURA_SSR_STEPS 24
#endif

float linearDepthAt(vec2 uv) {
  ivec2 size = textureSize(u_linearDepth, 0);
  ivec2 p = clamp(ivec2(uv * vec2(size)), ivec2(0), size - 1);
  return texelFetch(u_linearDepth, p, 0).r;
}

vec3 viewPosition(vec2 uv, float z) {
  vec2 ndc = uv * 2.0 - 1.0;
  if (u_ortho == 1) {
    return vec3((ndc.x - u_projection[3][0]) / u_projection[0][0], (ndc.y - u_projection[3][1]) / u_projection[1][1], -z);
  }
  return vec3((ndc.x + u_projection[2][0]) * z / u_projection[0][0], (ndc.y + u_projection[2][1]) * z / u_projection[1][1], -z);
}

vec2 projectToUv(vec3 viewPos) {
  vec4 clip = u_projection * vec4(viewPos, 1.0);
  return clip.w != 0.0 ? clip.xy / clip.w * 0.5 + 0.5 : vec2(-1.0);
}

// Pixels between the wide depth samples that measure how a receiver bends. Meshes are flat inside a triangle, so adjacent
// pixels alone cannot tell a curved surface from a plane.
const float BEND_REACH = 6.0;

// Depth BEND_REACH pixels to the +x, -x, +y and -y side.
vec4 wideDepth(vec2 uv, vec2 fullSize) {
  vec2 offset = BEND_REACH / fullSize;
  return vec4(linearDepthAt(uv + vec2(offset.x, 0.0)), linearDepthAt(uv - vec2(offset.x, 0.0)),
    linearDepthAt(uv + vec2(0.0, offset.y)), linearDepthAt(uv - vec2(0.0, offset.y)));
}

// How far the wide depths leave the plane through this pixel, along x and y, from 0 (planar) to 1. Inverse depth is linear
// across a plane in perspective. The threshold is at least 28 steps of a 24-bit depth buffer, because extending the
// adjacent pixel's slope to BEND_REACH magnifies its rounding. The smaller side counts, so an object standing on a flat
// floor does not make the floor around it read as curved.
vec2 receiverBend(vec4 wide, float z, vec2 near, vec2 side) {
  bool ortho = u_ortho == 1;
  float here = ortho ? z : 1.0 / z;
  vec4 line = (ortho ? wide : 1.0 / wide) - vec4(here);
  vec2 slope = ((ortho ? near : 1.0 / near) - vec2(here)) * side * BEND_REACH;
  vec4 off = abs(line - vec4(slope.x, -slope.x, slope.y, -slope.y));
  float depthStep = 0.0000034 / max(abs(ortho ? u_projection[2][2] : u_projection[3][2]), 0.000001);
  return smoothstep(vec2(1.0), vec2(2.0), vec2(min(off.x, off.y), min(off.z, off.w)) / depthStep);
}

// Whether the surface itself bends here, not just its shading: a normal-mapped floor keeps the sharp composite. Without
// guides the turn already comes from depth.
bool bends(vec2 uv, float z, vec2 near, vec2 side, vec2 fullSize) {
#ifdef AURA_SSR_MATERIAL
  vec2 bent = receiverBend(wideDepth(uv, fullSize), z, near, side);
  return max(bent.x, bent.y) > 0.0;
#else
  return true;
#endif
}

#ifdef AURA_SSR_MATERIAL
// Change of the guide normal to the neighbouring pixel. A neighbour turned more than about 25 degrees is another surface.
vec3 guideTurn(ivec2 at, vec3 shaded) {
  vec3 beside = texelFetch(u_ssrNormalDepth, clamp(at, ivec2(0), textureSize(u_ssrNormalDepth, 0) - 1), 0).xyz;
  float size = length(beside);
  if (size < 0.99 || dot(beside, shaded) < 0.9 * size) return vec3(0.0);
  return beside / size - shaded;
}
#endif

// Pixel under the end of the mirror ray that leaves q (view space) and travels reach metres.
vec2 mirrorPixel(vec3 q, vec3 v, vec3 n, float reach, vec2 fullSize) {
  vec3 end = q + reflect(v, n) * reach;
  return projectToUv(vec3(end.xy, min(end.z, -0.01))) * fullSize;
}

// Source pixels that this pixel covers after reach metres, along x (.xy) and y (.zw), beyond what a plane covers.
vec4 mirrorSpread(vec3 q, vec3 v, vec3 n, vec3 turnX, vec3 turnY, float reach, vec2 fullSize) {
  vec2 landing = mirrorPixel(q, v, n, reach, fullSize);
  return vec4(mirrorPixel(q, v, normalize(n + turnX), reach, fullSize) - landing, mirrorPixel(q, v, normalize(n + turnY), reach, fullSize) - landing);
}

// 0 while a pixel covers about one source pixel, 1 once it covers several.
float squeeze(vec4 spread) {
  return smoothstep(0.5, 1.5, max(length(spread.xy), length(spread.zw)));
}

void main() {
  vec2 fullSize = vec2(textureSize(u_linearDepth, 0));
#ifdef AURA_SSR_MATERIAL
  vec2 pixel = floor(gl_FragCoord.xy);
#else
  vec2 pixel = u_receiverCount >= 0 ? floor(gl_FragCoord.xy) : min(floor(gl_FragCoord.xy * 2.0), fullSize - 1.0);
#endif
  vec2 uv = (pixel + vec2(0.5)) / fullSize;
  float z = linearDepthAt(uv);
  if (z <= 0.0 || z >= u_far * 0.999) { o_color = AURA_SSR_NOT_RECEIVER; return; }
  vec3 p = viewPosition(uv, z);
  if (u_receiverCount >= 0) {
    vec3 world = (u_inverseView * vec4(p, 1.0)).xyz;
    bool selected = false;
    for (int i = 0; i < u_receiverCount; ++i) {
      vec4 receiver = u_receivers[3 * i];
      vec4 extent = u_receivers[3 * i + 1];
      vec3 axisV = u_receivers[3 * i + 2].xyz;
      vec3 delta = world - receiver.xyz;
      vec3 planeN = normalize(cross(extent.yzw, axisV));
      vec2 coord = vec2(dot(delta, extent.yzw), dot(delta, axisV)) / vec2(receiver.w, extent.x);
      bool triangular = u_receivers[3 * i + 2].w > 0.5;
      bool within = (!triangular && max(abs(coord.x), abs(coord.y)) <= 1.0)
        || (triangular && min(coord.x, coord.y) >= 0.0 && coord.x + coord.y <= 2.0);
      selected = selected || (within && abs(dot(delta, planeN)) <= max(0.001, z * 0.0005));
    }
    if (!selected) { o_color = AURA_SSR_NOT_RECEIVER; return; }
  }
  vec2 uvxPos = (pixel + vec2(1.5, 0.5)) / fullSize;
  vec2 uvxNeg = (pixel + vec2(-0.5, 0.5)) / fullSize;
  vec2 uvyPos = (pixel + vec2(0.5, 1.5)) / fullSize;
  vec2 uvyNeg = (pixel + vec2(0.5, -0.5)) / fullSize;
  float zxPos = linearDepthAt(uvxPos);
  float zxNeg = linearDepthAt(uvxNeg);
  float zyPos = linearDepthAt(uvyPos);
  float zyNeg = linearDepthAt(uvyNeg);
  // The side of each axis (+1 or -1) whose depth is closer, and that depth.
  vec2 side = vec2(abs(zxPos - z) <= abs(z - zxNeg) ? 1.0 : -1.0, abs(zyPos - z) <= abs(z - zyNeg) ? 1.0 : -1.0);
  vec2 near = vec2(side.x > 0.0 ? zxPos : zxNeg, side.y > 0.0 ? zyPos : zyNeg);
  vec3 dx = side.x > 0.0 ? (viewPosition(uvxPos, zxPos) - p) : (p - viewPosition(uvxNeg, zxNeg));
  vec3 dy = side.y > 0.0 ? (viewPosition(uvyPos, zyPos) - p) : (p - viewPosition(uvyNeg, zyNeg));
  // Reject silhouette depth cliffs and tight curved foreground character surfaces while preserving planar floors/roads/water.
  float pixelAngle = 2.0 / max(fullSize.y * abs(u_projection[1][1]), 1.0);
  float perspectiveScale = u_ortho == 1 ? 0.0 : (z * z * pixelAngle);
  float ddx = abs((zxPos - z) - (z - zxNeg));
  float ddy = abs((zyPos - z) - (z - zyNeg));
  float stepX = min(abs(zxPos - z), abs(z - zxNeg));
  float stepY = min(abs(zyPos - z), abs(z - zyNeg));
  float planarTol = max(0.055, z * 0.018 + perspectiveScale * 0.85);
  float stepTol = max(0.28, z * 0.075 + perspectiveScale * 1.35);
  if (ddx > planarTol || ddy > planarTol || stepX > stepTol || stepY > stepTol) { o_color = AURA_SSR_NOT_RECEIVER; return; }
  vec3 n = normalize(cross(dx, dy));
  vec3 f0 = vec3(0.04);
  float roughness = u_roughness;
  float metallic = 0.0;
#ifdef AURA_SSR_MATERIAL
  vec4 surface = texelFetch(u_ssrNormalDepth, ivec2(pixel), 0);
  vec4 specular = texelFetch(u_ssrSpecular, ivec2(pixel), 0);
  // An unlit/foreign draw may be in front. Never borrow its occluded material.
  float normalLength = length(surface.xyz);
  float guideGap = abs(surface.w - z) - max(z * 0.002, 0.001);
  if (normalLength < 0.99 || guideGap > stepX + stepY) { o_color = AURA_SSR_NOT_RECEIVER; return; }
  vec3 shaded = surface.xyz / normalLength;
  vec3 turnX = guideTurn(ivec2(pixel) + ivec2(int(side.x), 0), shaded);
  vec3 turnY = guideTurn(ivec2(pixel) + ivec2(0, int(side.y)), shaded);
  // The guide holds the pixel centre and a multisampled depth may hold one sample, so on a steep curved surface the two
  // differ by up to a pixel of its slope. A plane keeps the fixed tolerance.
  if (guideGap > 0.0) {
    if (length(turnX) + length(turnY) < 0.001 || !bends(uv, z, near, side, fullSize)) { o_color = AURA_SSR_NOT_RECEIVER; return; }
  }
  n = shaded;
  metallic = clamp(normalLength - 1.0, 0.0, 1.0);
  f0 = specular.rgb;
  if (max(f0.r, max(f0.g, f0.b)) <= 0.0) { o_color = AURA_SSR_NOT_RECEIVER; return; }
  roughness = clamp(specular.a, 0.0, 1.0);
#else
  // Without guides the normal comes from depth, one per triangle, so its turn is measured across the wide samples.
  vec4 wide = wideDepth(uv, fullSize);
  vec2 bent = receiverBend(wide, z, near, side);
  vec2 offset = BEND_REACH / fullSize;
  vec3 wxPos = viewPosition(uv + vec2(offset.x, 0.0), wide.x) - p;
  vec3 wxNeg = p - viewPosition(uv - vec2(offset.x, 0.0), wide.y);
  vec3 wyPos = viewPosition(uv + vec2(0.0, offset.y), wide.z) - p;
  vec3 wyNeg = p - viewPosition(uv - vec2(0.0, offset.y), wide.w);
  vec3 alongX = bent.x > 0.0 ? wxPos + wxNeg : dx;
  vec3 alongY = bent.y > 0.0 ? wyPos + wyNeg : dy;
  // Both sides must belong to this surface: similar in length and not folded by more than about 45 degrees.
  vec2 reachX = vec2(length(wxPos), length(wxNeg));
  vec2 reachY = vec2(length(wyPos), length(wyNeg));
  bool whole = dot(wxPos, wxNeg) > 0.7 * reachX.x * reachX.y && dot(wyPos, wyNeg) > 0.7 * reachY.x * reachY.y
    && min(reachX.x, reachX.y) > 0.6 * max(reachX.x, reachX.y) && min(reachY.x, reachY.y) > 0.6 * max(reachY.x, reachY.y);
  float curved = whole ? 1.0 : 0.0;
  float pixels = curved * (u_receiverCount >= 0 ? 1.0 : 2.0) / BEND_REACH;
  vec3 turnX = (normalize(cross(wxPos, alongY)) - normalize(cross(wxNeg, alongY))) * bent.x * pixels;
  vec3 turnY = (normalize(cross(alongX, wyPos)) - normalize(cross(alongX, wyNeg))) * bent.y * pixels;
#endif
  vec3 v = u_ortho == 1 ? vec3(0.0, 0.0, -1.0) : normalize(p);
  if (dot(n, v) > 0.0) { n = -n; turnX = -turnX; turnY = -turnY; }
  vec3 r = normalize(reflect(v, n));
  if (u_stochastic == 1 && roughness > 0.0) {
    vec2 xi = fract(sin(vec2(dot(pixel, vec2(12.9898, 78.233)), dot(pixel, vec2(39.346, 11.135)))) * 43758.5453);
    float phi = 6.2831853 * xi.x;
    float slope = roughness * roughness * sqrt(xi.y / max(1.0 - xi.y, 0.00001));
    vec3 tangent = normalize(cross(abs(n.z) < 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0), n));
    vec3 micro = normalize(n + slope * (cos(phi) * tangent + sin(phi) * cross(n, tangent)));
    r = reflect(v, micro);
  }

#ifdef AURA_SSR_MATERIAL
  float roughnessGate = 1.0 - smoothstep(0.35, 0.5, roughness);
#else
  float roughnessGate = 1.0 - smoothstep(0.35, 0.5, u_roughness);
#endif
  roughnessGate *= mix(1.0, 0.38, clamp(roughness * 2.0, 0.0, 1.0));
  // Rays heading back toward the camera leave the screen or hit back faces.
  float facing = 1.0 - smoothstep(0.0, 0.6, r.z);
  float cosTheta = clamp(dot(-v, n), 0.0, 1.0);
  vec3 fresnel = u_fresnel == 0 ? vec3(1.0) : mix(f0, vec3(1.0), pow(1.0 - cosTheta, 5.0));
#ifdef AURA_SSR_ENV
  if (roughnessGate > 0.0 && facing <= 0.0) {
    vec3 axis = normalize((u_inverseView * vec4(reflect(v, n), 0.0)).xyz);
    o_color = vec4(envMiss(axis, roughness, pixel) * fresnel, roughnessGate);
    return;
  }
#endif
  if (roughnessGate <= 0.0 || facing <= 0.0) { o_color = AURA_SSR_NOT_RECEIVER; return; }

  float stepLength = u_maxDistance / float(AURA_SSR_STEPS);
  // 6.0: per-pixel march offset (interleaved gradient noise over the traced texel) instead of the same step positions
  // on every pixel, which drew one band per step across flat floors. The composite's 3x3 receiver filter removes the
  // pattern the offset leaves (the WebGPU trace always had the offset and no filter: diagonal hatching on courts).
  float jitter = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) * 0.85;
  vec3 prev = p;
  vec3 hitPos = p;
  vec2 hitUv = vec2(-1.0);
  float travelled = 0.0;
  float behindHit = 0.0;
  bool prevBehind = false;
  for (int i = 1; i <= AURA_SSR_STEPS; ++i) {
    vec3 q = p + r * (stepLength * max(0.12, float(i) - jitter));
    vec2 quv = projectToUv(q);
    if (quv.x < 0.0 || quv.x > 1.0 || quv.y < 0.0 || quv.y > 1.0) break;
    float sceneZ = linearDepthAt(quv);
    if (sceneZ >= u_far * 0.995) {
      prevBehind = false;
      prev = q;
      continue;
    }
    float rayZ = -q.z;
    bool behind = rayZ > sceneZ;
    // A crossing (in front at the last sample, behind now) is refined first and
    // the thickness test applies to the refined point: a step longer than
    // u_thickness (24 steps over 18 m = 0.75 m) otherwise lands inside or past
    // anything thinner than the step and the hit is lost.
    if (behind && !prevBehind) {
      vec3 a = prev;
      vec3 b = q;
      for (int j = 0; j < 4; ++j) {
        vec3 m = 0.5 * (a + b);
        vec2 muv = projectToUv(m);
        if (-m.z > linearDepthAt(muv)) b = m; else a = m;
      }
      vec2 buv = projectToUv(b);
      float hitSceneZ = linearDepthAt(buv);
      if (hitSceneZ < u_far * 0.995 && -b.z - hitSceneZ < u_thickness) {
        hitPos = b;
        hitUv = buv;
        behindHit = (-b.z - hitSceneZ) / u_thickness;
        // Refined distance, not the step index: the index quantised the fade into one band per step
        // (drift-and-deliver-port's 60 m / 24-step wet road showed regular stripes; GU47 phase 2).
        travelled = clamp(length(b - p) / u_maxDistance, 0.0, 1.0);
        break;
      }
    }
    prevBehind = behind;
    prev = q;
  }
  if (hitUv.x < 0.0) {
#ifdef AURA_SSR_ENV
    vec3 axis = normalize((u_inverseView * vec4(reflect(v, n), 0.0)).xyz);
    o_color = vec4(envMiss(axis, roughness, pixel) * fresnel, roughnessGate);
#else
    o_color = vec4(0.0);
#endif
#ifndef AURA_SSR_ENV
    // A missed ray on a curved receiver is marked too: its neighbours' hits then fade into it.
    if (squeeze(mirrorSpread(p, v, n, turnX, turnY, 1.0, fullSize)) > 0.5 && bends(uv, z, near, side, fullSize)) o_color.a = 2.0;
#endif
    return;
  }

  vec2 sourceUv = hitUv;
  bool historyValid = false;
  if (u_reproject == 1) {
    vec4 prevClip = u_viewToPrevClip * vec4(hitPos, 1.0);
    sourceUv = prevClip.w > 0.0 ? prevClip.xy / prevClip.w * 0.5 + 0.5 : hitUv;
    vec2 depthUv = sourceUv + u_historyJitter;
    if (prevClip.w > 0.0 && all(greaterThanEqual(min(sourceUv, depthUv), vec2(0.0))) &&
        all(lessThan(max(sourceUv, depthUv), vec2(1.0)))) {
      float prevZ = texelFetch(u_historyDepth, ivec2(depthUv * vec2(textureSize(u_historyDepth, 0))), 0).r;
      historyValid = prevZ > 0.0 && abs(prevZ - prevClip.w) <= max(0.001, 0.01 * prevClip.w);
    }
  }
  vec2 edge = abs(hitUv * 2.0 - 1.0);
  float edgeFade = 1.0 - smoothstep(0.85, 1.0, max(edge.x, edge.y));
  float distanceFade = (1.0 - travelled) * (1.0 - travelled * 0.65);
  distanceFade = u_distanceFalloff == 0.0 ? 1.0 : pow(distanceFade, u_distanceFalloff);
  float confidence = clamp(edgeFade * distanceFade * facing * roughnessGate, 0.0, 0.85);
  vec3 current = textureLod(u_currentHdr, hitUv, 0.0).rgb;
  vec3 rawRadiance = current;
  if (historyValid) {
    vec3 history = textureLod(u_color, sourceUv, 0.0).rgb;
    if (length(history - current) <= 0.15 + length(current) * 0.35) rawRadiance = history;
  }
  // Reconstruct the first two box-filtered mip levels at the hit. Scratch
  // HDR attachments have one physical level, so never sample an absent LOD.
  float lod = clamp(log2(1.0 + roughness * roughness * mix(18.0, 14.0, metallic)), 0.0, 2.0);
  vec2 texel = vec2(1.0) / fullSize;
  vec2 center = (floor(hitUv * fullSize) + vec2(0.5)) * texel;
  vec2 halfTexel = 0.5 * texel;
  vec3 mip1 = (textureLod(u_currentHdr, center + halfTexel, 0.0).rgb
             + textureLod(u_currentHdr, center - halfTexel, 0.0).rgb
             + textureLod(u_currentHdr, center + vec2(halfTexel.x, -halfTexel.y), 0.0).rgb
             + textureLod(u_currentHdr, center + vec2(-halfTexel.x, halfTexel.y), 0.0).rgb) * 0.25;
  vec3 mip2 = (textureLod(u_currentHdr, hitUv + texel, 0.0).rgb
             + textureLod(u_currentHdr, hitUv - texel, 0.0).rgb
             + textureLod(u_currentHdr, hitUv + vec2(texel.x, -texel.y), 0.0).rgb
             + textureLod(u_currentHdr, hitUv + vec2(-texel.x, texel.y), 0.0).rgb) * 0.25;
  rawRadiance = mix(mix(rawRadiance, mip1, min(lod, 1.0)), mip2, max(lod - 1.0, 0.0));
  vec4 spread = mirrorSpread(p, v, n, turnX, turnY, length(hitPos - p), fullSize);
  float squeezed = squeeze(spread);
  if (squeezed > 0.0) {
    // Average the footprint, up to 96 pixels wide: beyond that 16 samples are too sparse to stand for it.
    spread *= min(1.0, 96.0 / max(length(spread.xy), length(spread.zw)));
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 16; ++i) {
      vec2 at = (vec2(float(i & 3), float(i >> 2)) - vec2(1.5)) * 0.25;
      sum += textureLod(u_currentHdr, hitUv + (spread.xy * at.x + spread.zw * at.y) * texel, 0.0).rgb;
    }
    rawRadiance = mix(rawRadiance, sum / 16.0, squeezed);
  }
  // Neighbouring rays off a curved surface pass on either side of the thickness limit: fade there instead of switching off.
  float hitFade = 1.0 - squeezed * smoothstep(0.5, 1.0, behindHit);
  float peak = max(max(rawRadiance.r, rawRadiance.g), rawRadiance.b);
  vec3 radiance = rawRadiance / (1.0 + max(0.0, peak - 0.85) * 0.55);
  o_color = vec4(radiance * fresnel, confidence * hitFade + (squeezed > 0.5 && bends(uv, z, near, side, fullSize) ? 2.0 : 0.0));
}
`;

export const SSR_COMPOSITE_GLSL = /* glsl */ `${HEADER}
uniform sampler2D u_color;      // full-res HDR
uniform sampler2D u_reflection; // half-res trace (.a = confidence; .r < 0 = not a receiver)
uniform float u_intensity;
out vec4 o_color;

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec4 src = texelFetch(u_color, pixel, 0);
  ivec2 traceSize = textureSize(u_reflection, 0);
  ivec2 colorSize = textureSize(u_color, 0);
  if (all(equal(traceSize, colorSize))) {
    // Full-resolution (mirror receiver or guided) trace: kept sharp, except on a curved receiver (alpha + 2), which takes
    // the 3x3 filter below so single hits and misses blend.
    vec4 refl = texelFetch(u_reflection, pixel, 0);
    if (refl.a < 1.5) {
      o_color = vec4(src.rgb + max(refl.rgb, vec3(0.0)) * refl.a * u_intensity, src.a);
      return;
    }
  }
  // 6.0: 3x3 tent over the half-res trace around this pixel, receivers only. It is the spatial denoise of the jittered
  // march (flat floors showed hatching without it) and the upsample; a pixel the trace did not treat as a receiver
  // keeps its forward colour, so nothing bleeds off the reflective surface.
  vec2 traceScale = vec2(traceSize) / vec2(colorSize);
  vec2 halfPos = (vec2(pixel) + 0.5) * traceScale;
  ivec2 c = clamp(ivec2(floor(halfPos)), ivec2(0), traceSize - 1);
  if (texelFetch(u_reflection, c, 0).r < 0.0) { o_color = src; return; }
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int y = -1; y <= 1; ++y) {
    for (int x = -1; x <= 1; ++x) {
      vec4 t = texelFetch(u_reflection, clamp(c + ivec2(x, y), ivec2(0), traceSize - 1), 0);
      float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0) * step(0.0, t.r);
      sum += t.rgb * (t.a > 1.5 ? t.a - 2.0 : t.a) * w;
      total += w;
    }
  }
  o_color = vec4(src.rgb + sum / max(total, 1e-4) * u_intensity, src.a);
}
`;

/** S3 defaults: roughness cutoff 0.5 (gate fades from 0.35), 24 march steps, 0.25 m thickness. */
export const SSR_ROUGHNESS_CUTOFF = 0.5;
export const SSR_DEFAULT_STEPS = 24;
export const SSR_DEFAULT_THICKNESS = 0.25;
