// GLSL ES sources for the engine path tracer (`packages/engine/src/agent-api/pathtrace/shaders.ts` and `runtime.ts`), kept
// under a rendering `shaders/` directory (arch-gates glsl-location) and exposed through `@aura3d/rendering/engine-shaders`.

import { PT_SOBOL_GLSL } from "../../pathtracing/sobolSampler";

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const PT_FULLSCREEN_VERTEX_GLSL_TEMPLATE = (ptMarker: unknown): string => /* glsl */ `#version 300 es
// ${ptMarker}
layout(location = 0) in vec3 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position.xy * 0.5 + 0.5;
  gl_Position = vec4(a_position.xy, 0.0, 1.0);
}
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const PT_TRACE_FRAGMENT_GLSL_TEMPLATE = (ptMarker: unknown, textureWidth: unknown, materialVec4: unknown, instanceVec4: unknown, lightVec4: unknown): string => /* glsl */ `#version 300 es
// ${ptMarker}
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp samplerCube;
uniform highp sampler2D u_ptTlas;
uniform highp sampler2D u_ptInstances;
uniform highp sampler2D u_ptBlasNodes;
uniform highp sampler2D u_ptBlasTris;
uniform highp sampler2D u_ptBlasAttrs;
uniform highp sampler2D u_ptMaterials;
uniform highp sampler2D u_ptLights;
uniform highp sampler2D u_ptPrevColor;
uniform highp sampler2D u_ptPrevGuide;
uniform highp sampler2D u_ptPrevAlbedo;
uniform highp sampler2DArray u_ptAtlas;
uniform highp sampler2D u_ptEnvMap;
uniform highp samplerCube u_ptEnvCube;
uniform mat4 u_ptInvViewProj;
uniform vec4 u_ptCamera;      // xyz eye, w orthographic
uniform vec4 u_ptRay;         // xyz forward, w near-plane NDC z
uniform vec4 u_ptFrame;       // x accumulated frames, y samples per frame, z max bounces, w roulette bounce
uniform vec4 u_ptConfig;      // x width, y height, z radiance clamp, w light count
uniform vec4 u_ptEnv;         // x mode (0 none, 1 equirect, 2 cube), y intensity, z rotation (turns), w rgbe
uniform vec4 u_ptAmbient;     // rgb ambient, w gradient enabled
uniform vec4 u_ptHemiSky;     // rgb, w hemisphere enabled
uniform vec4 u_ptHemiGround;
uniform vec4 u_ptHemiUp;
uniform vec4 u_ptGradSky;
uniform vec4 u_ptGradHorizon;
uniform vec4 u_ptGradGround;
uniform vec4 u_ptCounts;      // x instances, y seed, z sampler (0 random, 1 sobol)
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outGuide;
layout(location = 2) out vec4 outAlbedo;

const float PT_PI = 3.14159265359;
const float PT_INF = 1e30;

vec4 ptFetch(highp sampler2D t, int i) { return texelFetch(t, ivec2(i % ${textureWidth}, i / ${textureWidth}), 0); }

uint ptHash(uint x) {
  x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u;
  return x;
}
float ptRand(inout uint s) { s = ptHash(s + 0x9e3779b9u); return float(s >> 8u) * (1.0 / 16777216.0); }

${PT_SOBOL_GLSL}

// Sobol dimensions: pair 0 is the pixel jitter and bounce b owns the 12 pairs from 1 + 12 b:
//   +0 lobe, roulette   +1 BSDF or rough-glass direction   +2 transmission, Fresnel   +3 light choice, unused
//   +4..11 position on light 0..7
// The random sampler takes the same numbers from ptRand in call order. Stochastic alpha always uses ptRand, because
// its draw count depends on the traversal.
float ptDraw(bool sobol, float u, inout uint seed) { return sobol ? u : ptRand(seed); }
vec2 ptDraw2(bool sobol, uint sampleIndex, uint pair, uint pixelSeed, inout uint seed) {
  if (sobol) return ptSobolPair(sampleIndex, pair, pixelSeed);
  float u1 = ptRand(seed);
  float u2 = ptRand(seed);
  return vec2(u1, u2);
}

float ptBox(vec3 ro, vec3 inv, vec3 bmin, vec3 bmax, float tMax) {
  vec3 t0 = (bmin - ro) * inv;
  vec3 t1 = (bmax - ro) * inv;
  vec3 lo = min(t0, t1);
  vec3 hi = max(t0, t1);
  float tn = max(max(lo.x, lo.y), lo.z);
  float tf = min(min(hi.x, hi.y), hi.z);
  return (tf >= max(tn, 0.0) && tn < tMax) ? tn : PT_INF;
}

vec3 ptSafeInv(vec3 d) {
  return vec3(abs(d.x) < 1e-12 ? 1e12 : 1.0 / d.x, abs(d.y) < 1e-12 ? 1e12 : 1.0 / d.y, abs(d.z) < 1e-12 ? 1e12 : 1.0 / d.z);
}

float ptWrap(float x, float mode) {
  if (mode < 0.5) return clamp(x, 0.0, 1.0);
  if (mode < 1.5) return fract(x);
  float f = mod(x, 2.0);
  return f > 1.0 ? 2.0 - f : f;
}

vec3 ptSrgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

vec4 ptSampleSlot(int mat, int slot, vec2 uv) {
  float layer = ptFetch(u_ptMaterials, mat * ${materialVec4} + 3)[slot];
  if (layer < 0.0) return vec4(1.0);
  vec4 tr0 = ptFetch(u_ptMaterials, mat * ${materialVec4} + 5 + slot * 2);
  vec4 tr1 = ptFetch(u_ptMaterials, mat * ${materialVec4} + 6 + slot * 2);
  vec2 s = uv * tr0.zw;
  float c = cos(tr1.x);
  float n = sin(tr1.x);
  vec2 t = vec2(s.x * c - s.y * n, s.x * n + s.y * c) + tr0.xy;
  t = vec2(ptWrap(t.x, tr1.y), ptWrap(t.y, tr1.z));
  vec4 texel = textureLod(u_ptAtlas, vec3(t, layer), 0.0);
  if (tr1.w > 0.5) texel.rgb = ptSrgbToLinear(texel.rgb);
  return texel;
}

vec2 ptTriUv(int tri, vec2 bary) {
  vec4 a0 = ptFetch(u_ptBlasAttrs, tri * 4);
  vec4 a1 = ptFetch(u_ptBlasAttrs, tri * 4 + 1);
  vec4 a2 = ptFetch(u_ptBlasAttrs, tri * 4 + 2);
  vec4 a3 = ptFetch(u_ptBlasAttrs, tri * 4 + 3);
  float w = 1.0 - bary.x - bary.y;
  return w * vec2(a0.w, a3.x) + bary.x * vec2(a1.w, a3.y) + bary.y * vec2(a2.w, a3.z);
}

bool ptAlphaVisible(int inst, int tri, vec2 bary, inout uint seed) {
  vec4 meta = ptFetch(u_ptInstances, inst * ${instanceVec4} + 6);
  int mat = int(meta.y);
  vec4 tint = ptFetch(u_ptInstances, inst * ${instanceVec4} + 7);
  vec4 base = ptFetch(u_ptMaterials, mat * ${materialVec4});
  vec4 m2 = ptFetch(u_ptMaterials, mat * ${materialVec4} + 2);
  vec4 m4 = ptFetch(u_ptMaterials, mat * ${materialVec4} + 4);
  float alpha = base.a * tint.a * ptFetch(u_ptBlasAttrs, tri * 4 + 3).w * ptSampleSlot(mat, 0, ptTriUv(tri, bary)).a;
  if (m2.w >= 0.0) return alpha >= m2.w;
  if (m4.y > 0.5) return alpha > ptRand(seed);
  return true;
}

// Closest (or any) hit over the two-level hierarchy. Returns t (PT_INF on miss); inst, tri and barycentrics out.
float ptTrace(vec3 ro, vec3 rd, float tMax, bool anyHit, out int hitInst, out int hitTri, out vec2 hitBary, inout uint seed) {
  hitInst = -1;
  hitTri = -1;
  hitBary = vec2(0.0);
  float best = tMax;
  if (u_ptCounts.x < 0.5) return PT_INF;
  vec3 inv = ptSafeInv(rd);
  int stack[32];
  int sp = 0;
  stack[sp++] = 0;
  bool done = false;
  for (int guard = 0; guard < 8192 && sp > 0 && !done; guard++) {
    int node = stack[--sp];
    vec4 na = ptFetch(u_ptTlas, node * 2);
    vec4 nb = ptFetch(u_ptTlas, node * 2 + 1);
    if (ptBox(ro, inv, na.xyz, nb.xyz, best) >= PT_INF) continue;
    int count = int(nb.w);
    int first = int(na.w);
    if (count == 0) {
      if (sp < 30) {
        vec4 la = ptFetch(u_ptTlas, first * 2); vec4 lb = ptFetch(u_ptTlas, first * 2 + 1);
        vec4 ra = ptFetch(u_ptTlas, first * 2 + 2); vec4 rb = ptFetch(u_ptTlas, first * 2 + 3);
        float dl = ptBox(ro, inv, la.xyz, lb.xyz, best);
        float dr = ptBox(ro, inv, ra.xyz, rb.xyz, best);
        if (dl < dr) { if (dr < PT_INF) stack[sp++] = first + 1; if (dl < PT_INF) stack[sp++] = first; }
        else { if (dl < PT_INF) stack[sp++] = first; if (dr < PT_INF) stack[sp++] = first + 1; }
      }
      continue;
    }
    for (int k = 0; k < count && !done; k++) {
      int inst = first + k;
      vec4 r0 = ptFetch(u_ptInstances, inst * ${instanceVec4});
      vec4 r1 = ptFetch(u_ptInstances, inst * ${instanceVec4} + 1);
      vec4 r2 = ptFetch(u_ptInstances, inst * ${instanceVec4} + 2);
      vec4 meta = ptFetch(u_ptInstances, inst * ${instanceVec4} + 6);
      vec3 oro = vec3(dot(r0.xyz, ro) + r0.w, dot(r1.xyz, ro) + r1.w, dot(r2.xyz, ro) + r2.w);
      vec3 ord = vec3(dot(r0.xyz, rd), dot(r1.xyz, rd), dot(r2.xyz, rd));
      vec3 oinv = ptSafeInv(ord);
      bool alphaTested = meta.z > 0.5;
      int bstack[32];
      int bsp = 0;
      bstack[bsp++] = int(meta.x);
      for (int g2 = 0; g2 < 16384 && bsp > 0 && !done; g2++) {
        int bn = bstack[--bsp];
        vec4 ba = ptFetch(u_ptBlasNodes, bn * 2);
        vec4 bb = ptFetch(u_ptBlasNodes, bn * 2 + 1);
        if (ptBox(oro, oinv, ba.xyz, bb.xyz, best) >= PT_INF) continue;
        int bcount = int(bb.w);
        int bfirst = int(ba.w);
        if (bcount == 0) {
          if (bsp < 30) {
            vec4 la = ptFetch(u_ptBlasNodes, bfirst * 2); vec4 lb = ptFetch(u_ptBlasNodes, bfirst * 2 + 1);
            vec4 ra = ptFetch(u_ptBlasNodes, bfirst * 2 + 2); vec4 rb = ptFetch(u_ptBlasNodes, bfirst * 2 + 3);
            float dl = ptBox(oro, oinv, la.xyz, lb.xyz, best);
            float dr = ptBox(oro, oinv, ra.xyz, rb.xyz, best);
            if (dl < dr) { if (dr < PT_INF) bstack[bsp++] = bfirst + 1; if (dl < PT_INF) bstack[bsp++] = bfirst; }
            else { if (dl < PT_INF) bstack[bsp++] = bfirst; if (dr < PT_INF) bstack[bsp++] = bfirst + 1; }
          }
          continue;
        }
        for (int t = 0; t < bcount; t++) {
          int tri = bfirst + t;
          vec3 v0 = ptFetch(u_ptBlasTris, tri * 4).xyz;
          vec3 e1 = ptFetch(u_ptBlasTris, tri * 4 + 1).xyz;
          vec3 e2 = ptFetch(u_ptBlasTris, tri * 4 + 2).xyz;
          vec3 p = cross(ord, e2);
          float det = dot(e1, p);
          if (abs(det) < 1e-14) continue;
          float id = 1.0 / det;
          vec3 s = oro - v0;
          float u = dot(s, p) * id;
          if (u < 0.0 || u > 1.0) continue;
          vec3 q = cross(s, e1);
          float v = dot(ord, q) * id;
          if (v < 0.0 || u + v > 1.0) continue;
          float th = dot(e2, q) * id;
          if (th <= 1e-5 || th >= best) continue;
          if (alphaTested && !ptAlphaVisible(inst, tri, vec2(u, v), seed)) continue;
          best = th;
          hitInst = inst;
          hitTri = tri;
          hitBary = vec2(u, v);
          if (anyHit) { done = true; break; }
        }
      }
    }
  }
  return hitInst >= 0 ? best : PT_INF;
}

vec3 ptEnvRadiance(vec3 d) {
  vec3 radiance = u_ptAmbient.rgb;
  if (u_ptHemiSky.w > 0.5) radiance += mix(u_ptHemiGround.rgb, u_ptHemiSky.rgb, clamp(dot(d, normalize(u_ptHemiUp.xyz)) * 0.5 + 0.5, 0.0, 1.0));
  if (u_ptAmbient.w > 0.5) {
    float y = d.y;
    radiance += y >= 0.0 ? mix(u_ptGradHorizon.rgb, u_ptGradSky.rgb, pow(y, 0.6)) : mix(u_ptGradHorizon.rgb, u_ptGradGround.rgb, pow(-y, 0.6));
  }
  if (u_ptEnv.x > 0.5) {
    vec4 encoded;
    float angle = u_ptEnv.z * 6.28318530718;
    if (u_ptEnv.x > 1.5) {
      float c = cos(angle);
      float s = sin(angle);
      encoded = textureLod(u_ptEnvCube, normalize(vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z)), 0.0);
    } else {
      vec2 uv = vec2(fract(atan(d.z, d.x) / 6.28318530718 + 0.5 + u_ptEnv.z), clamp(acos(clamp(d.y, -1.0, 1.0)) / PT_PI, 0.0, 1.0));
      encoded = textureLod(u_ptEnvMap, uv, 0.0);
    }
    vec3 decoded = u_ptEnv.w > 0.5
      ? encoded.rgb * (encoded.a * 255.0 <= 0.0 ? 0.0 : exp2(encoded.a * 255.0 - 128.0) * (255.0 / 256.0))
      : max(encoded.rgb, vec3(0.0));
    radiance += decoded * u_ptEnv.y;
  }
  return radiance;
}

float ptD(float nh, float a) { float a2 = a * a; float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / max(PT_PI * d * d, 1e-7); }
float ptG1(float x, float a) { float a2 = a * a; return 2.0 * x / max(x + sqrt(a2 + (1.0 - a2) * x * x), 1e-7); }
vec3 ptF(vec3 f0, float c) { return f0 + (1.0 - f0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }
float ptLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

void ptBasis(vec3 n, out vec3 t, out vec3 b) {
  vec3 up = abs(n.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  t = normalize(cross(up, n));
  b = cross(n, t);
}
vec3 ptCosine(vec3 n, float u1, float u2) {
  vec3 t; vec3 b; ptBasis(n, t, b);
  float r = sqrt(u1); float phi = 6.28318530718 * u2;
  return normalize(t * (r * cos(phi)) + b * (r * sin(phi)) + n * sqrt(max(1.0 - u1, 0.0)));
}
vec3 ptGgxHalf(vec3 n, float a, float u1, float u2) {
  vec3 t; vec3 b; ptBasis(n, t, b);
  float phi = 6.28318530718 * u1;
  float cosT = sqrt((1.0 - u2) / max(1.0 + (a * a - 1.0) * u2, 1e-7));
  float sinT = sqrt(max(1.0 - cosT * cosT, 0.0));
  return normalize(t * (sinT * cos(phi)) + b * (sinT * sin(phi)) + n * cosT);
}

vec3 ptBrdf(vec3 n, vec3 v, vec3 l, vec3 base, float metal, float rough) {
  float nl = dot(n, l);
  float nv = max(dot(n, v), 1e-4);
  if (nl <= 0.0) return vec3(0.0);
  vec3 h = normalize(v + l);
  float a = rough * rough;
  vec3 f0 = mix(vec3(0.04), base, metal);
  vec3 F = ptF(f0, dot(v, h));
  vec3 spec = ptD(max(dot(n, h), 0.0), a) * ptG1(nv, a) * ptG1(nl, a) * F / max(4.0 * nv * nl, 1e-6);
  vec3 diff = (1.0 - F) * (1.0 - metal) * base / PT_PI;
  return diff + spec;
}

// Radiance arriving at p from light j along l (unoccluded), and the shadow-ray length. u picks the point on an area light.
vec3 ptLight(int j, vec3 p, vec2 u, out vec3 l, out float dist, out bool shadowed) {
  vec4 a = ptFetch(u_ptLights, j * ${lightVec4});
  vec4 b = ptFetch(u_ptLights, j * ${lightVec4} + 1);
  vec4 c = ptFetch(u_ptLights, j * ${lightVec4} + 2);
  vec4 d = ptFetch(u_ptLights, j * ${lightVec4} + 3);
  vec4 e = ptFetch(u_ptLights, j * ${lightVec4} + 4);
  vec4 f = ptFetch(u_ptLights, j * ${lightVec4} + 5);
  shadowed = f.w > 0.5;
  float kind = a.w;
  if (kind < 0.5) { l = -normalize(b.xyz); dist = PT_INF; return c.rgb; }
  if (kind > 2.5) {
    vec3 s = a.xyz + e.xyz * (u.x - 0.5) * d.z + f.xyz * (u.y - 0.5) * d.w;
    vec3 toS = s - p;
    float ds = length(toS);
    l = toS / max(ds, 1e-6);
    dist = ds;
    float cosE = dot(normalize(b.xyz), -l);
    if (e.w > 0.5) cosE = abs(cosE);
    if (cosE <= 0.0) return vec3(0.0);
    float rf = b.w <= 0.0 ? 1.0 : clamp(1.0 - pow(ds / max(b.w, 1e-4), 4.0), 0.0, 1.0);
    return c.rgb * (d.z * d.w * cosE * rf * rf / max(ds * ds, 0.01));
  }
  vec3 toL = a.xyz - p;
  float dl = length(toL);
  l = toL / max(dl, 1e-6);
  dist = dl;
  float rf = b.w <= 0.0 ? 1.0 : clamp(1.0 - pow(dl / max(b.w, 1e-4), 4.0), 0.0, 1.0);
  float att = rf * rf / max(c.w == 2.0 ? dl * dl : pow(max(dl, 1e-4), c.w), 1.0);
  if (kind > 1.5) att *= smoothstep(d.x, d.y, dot(normalize(b.xyz), -l));
  return c.rgb * att;
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  uint seed = ptHash(uint(pixel.x) * 1973u + uint(pixel.y) * 9277u + uint(u_ptFrame.x) * 26699u + uint(u_ptCounts.y));
  bool sobol = u_ptCounts.z > 0.5;
  uint pixelSeed = ptHash(uint(pixel.x) * 1973u + uint(pixel.y) * 9277u + uint(u_ptCounts.y));
  int spp = int(max(u_ptFrame.y, 1.0));
  int maxBounces = int(max(u_ptFrame.z, 1.0));
  int rrBounce = int(max(u_ptFrame.w, 1.0));
  int lightCount = int(u_ptConfig.w);
  vec4 sumColor = vec4(0.0);
  vec4 sumGuide = vec4(0.0);
  vec3 sumAlbedo = vec3(0.0);
  for (int sIndex = 0; sIndex < 64; sIndex++) {
    if (sIndex >= spp) break;
    uint sampleIndex = uint(u_ptFrame.x) * uint(spp) + uint(sIndex);
    vec2 jitter = ptDraw2(sobol, sampleIndex, 0u, pixelSeed, seed);
    vec2 ndc = (gl_FragCoord.xy - 0.5 + jitter) / u_ptConfig.xy * 2.0 - 1.0;
    vec4 nearH = u_ptInvViewProj * vec4(ndc, u_ptRay.w, 1.0);
    vec3 ro = nearH.xyz / nearH.w;
    vec3 rd = u_ptCamera.w > 0.5 ? normalize(u_ptRay.xyz) : normalize(ro - u_ptCamera.xyz);
    vec3 throughput = vec3(1.0);
    vec3 radiance = vec3(0.0);
    float coverage = 0.0;
    for (int bounce = 0; bounce < 32; bounce++) {
      if (bounce >= maxBounces) break;
      int inst; int tri; vec2 bary;
      float t = ptTrace(ro, rd, PT_INF, false, inst, tri, bary, seed);
      if (inst < 0) {
        if (bounce > 0) {
          vec3 env = throughput * ptEnvRadiance(rd);
          float lum = ptLum(env);
          radiance += lum > u_ptConfig.z ? env * (u_ptConfig.z / lum) : env;
        } else {
          sumGuide += vec4(1e4, 0.0, 0.0, 0.0);
        }
        break;
      }
      vec3 hitP = ro + rd * t;
      vec4 T0 = ptFetch(u_ptBlasTris, tri * 4);
      vec4 T1 = ptFetch(u_ptBlasTris, tri * 4 + 1);
      vec4 T2 = ptFetch(u_ptBlasTris, tri * 4 + 2);
      vec4 T3 = ptFetch(u_ptBlasTris, tri * 4 + 3);
      vec4 A0 = ptFetch(u_ptBlasAttrs, tri * 4);
      vec4 A1 = ptFetch(u_ptBlasAttrs, tri * 4 + 1);
      vec4 A2 = ptFetch(u_ptBlasAttrs, tri * 4 + 2);
      vec4 A3 = ptFetch(u_ptBlasAttrs, tri * 4 + 3);
      vec4 r0 = ptFetch(u_ptInstances, inst * ${instanceVec4});
      vec4 r1 = ptFetch(u_ptInstances, inst * ${instanceVec4} + 1);
      vec4 r2 = ptFetch(u_ptInstances, inst * ${instanceVec4} + 2);
      vec4 o0 = ptFetch(u_ptInstances, inst * ${instanceVec4} + 3);
      vec4 o1 = ptFetch(u_ptInstances, inst * ${instanceVec4} + 4);
      vec4 o2 = ptFetch(u_ptInstances, inst * ${instanceVec4} + 5);
      vec4 meta = ptFetch(u_ptInstances, inst * ${instanceVec4} + 6);
      vec4 tint = ptFetch(u_ptInstances, inst * ${instanceVec4} + 7);
      int mat = int(meta.y);
      float w = 1.0 - bary.x - bary.y;
      vec2 uv = w * vec2(A0.w, A3.x) + bary.x * vec2(A1.w, A3.y) + bary.y * vec2(A2.w, A3.z);
      vec3 ngObj = T3.xyz;
      vec3 nsObj = T3.w > 0.5 ? (w * A0.xyz + bary.x * A1.xyz + bary.y * A2.xyz) : ngObj;
      vec3 ng = normalize(ngObj.x * r0.xyz + ngObj.y * r1.xyz + ngObj.z * r2.xyz);
      vec3 ns = normalize(nsObj.x * r0.xyz + nsObj.y * r1.xyz + nsObj.z * r2.xyz);
      bool entering = dot(ng, rd) < 0.0;
      if (!entering) { ng = -ng; ns = -ns; }
      if (dot(ns, ng) < 0.0) ns = normalize(ns - ng * dot(ns, ng) * 1.01);
      vec4 m0 = ptFetch(u_ptMaterials, mat * ${materialVec4});
      vec4 m1 = ptFetch(u_ptMaterials, mat * ${materialVec4} + 1);
      vec4 m2 = ptFetch(u_ptMaterials, mat * ${materialVec4} + 2);
      vec4 m4 = ptFetch(u_ptMaterials, mat * ${materialVec4} + 4);
      vec4 baseTex = ptSampleSlot(mat, 0, uv);
      vec4 mrTex = ptSampleSlot(mat, 1, uv);
      vec4 normalTex = ptSampleSlot(mat, 2, uv);
      vec4 emissiveTex = ptSampleSlot(mat, 3, uv);
      vec3 base = m0.rgb * baseTex.rgb * vec3(T0.w, T1.w, T2.w) * tint.rgb;
      float rough = clamp(m1.w * mrTex.g, 0.02, 1.0);
      float metal = clamp(m2.x * mrTex.b, 0.0, 1.0);
      if (ptFetch(u_ptMaterials, mat * ${materialVec4} + 3).z >= 0.0) {
        vec2 d1 = vec2(A1.w - A0.w, A3.y - A3.x);
        vec2 d2 = vec2(A2.w - A0.w, A3.z - A3.x);
        float r = d1.x * d2.y - d2.x * d1.y;
        if (abs(r) > 1e-12) {
          vec3 tObj = (T1.xyz * d2.y - T2.xyz * d1.y) / r;
          vec3 tw = vec3(dot(o0.xyz, tObj), dot(o1.xyz, tObj), dot(o2.xyz, tObj));
          vec3 tg = normalize(tw - ns * dot(ns, tw));
          vec3 bt = cross(ns, tg) * sign(r);
          vec3 tn = normalTex.xyz * 2.0 - 1.0;
          tn.xy *= m4.z;
          ns = normalize(tg * tn.x + bt * tn.y + ns * tn.z);
        }
      }
      vec3 emissive = m1.rgb * emissiveTex.rgb;
      if (bounce == 0) {
        sumGuide += vec4(t, ns);
        sumAlbedo += m4.x > 0.5 ? base : base + emissive;
        // Custom shader material: the camera sees its own raster shading (coverage stays 0 for this sample).
        if (m4.w > 0.5) break;
        coverage = 1.0;
      }
      if (m4.x > 0.5) { radiance += throughput * base; break; }
      vec3 em = throughput * emissive;
      float emLum = ptLum(em);
      radiance += bounce > 0 && emLum > u_ptConfig.z ? em * (u_ptConfig.z / emLum) : em;
      vec3 v = -rd;
      uint pair = 1u + 12u * uint(bounce);
      vec2 choice = sobol ? ptSobolPair(sampleIndex, pair, pixelSeed) : vec2(0.0);
      vec2 glass = sobol && m2.y > 0.0 ? ptSobolPair(sampleIndex, pair + 2u, pixelSeed) : vec2(0.0);
      // Dielectric transmission: Fresnel-weighted reflection or refraction through a GGX microfacet.
      if (m2.y > 0.0 && ptDraw(sobol, glass.x, seed) < m2.y * (1.0 - metal)) {
        float eta = entering ? 1.0 / m2.z : m2.z;
        vec3 mn = ns;
        if (rough > 0.05) {
          vec2 u = ptDraw2(sobol, sampleIndex, pair + 1u, pixelSeed, seed);
          mn = ptGgxHalf(ns, rough * rough, u.x, u.y);
        }
        float ci = clamp(dot(v, mn), 0.0, 1.0);
        float sin2 = eta * eta * (1.0 - ci * ci);
        float fr = 1.0;
        if (sin2 < 1.0) {
          float ct = sqrt(1.0 - sin2);
          float rs = (eta * ci - ct) / (eta * ci + ct);
          float rp = (ci - eta * ct) / (ci + eta * ct);
          fr = 0.5 * (rs * rs + rp * rp);
        }
        if (ptDraw(sobol, glass.y, seed) < fr) {
          rd = reflect(-v, mn);
          ro = hitP + ng * 1e-3 * max(1.0, t * 0.001);
        } else {
          rd = refract(-v, mn, eta);
          throughput *= base;
          ro = hitP - ng * 1e-3 * max(1.0, t * 0.001);
        }
      } else {
        vec3 offsetP = hitP + ng * 1e-3 * max(1.0, t * 0.001);
        // Next-event estimation: every light up to 8, one at random past that.
        int lightSamples = lightCount <= 8 ? lightCount : 1;
        float lightWeight = lightCount <= 8 ? 1.0 : float(lightCount);
        for (int li = 0; li < 8; li++) {
          if (li >= lightSamples) break;
          int j = li;
          if (lightCount > 8) {
            float pick = sobol ? ptSobolPair(sampleIndex, pair + 3u, pixelSeed).x : 0.0;
            pick = ptDraw(sobol, pick, seed);
            j = min(int(pick * float(lightCount)), lightCount - 1);
          }
          // Only area lights take a position, so the other kinds draw nothing.
          vec2 lightU = vec2(0.5);
          if (ptFetch(u_ptLights, j * ${lightVec4}).w > 2.5) lightU = ptDraw2(sobol, sampleIndex, pair + 4u + uint(li), pixelSeed, seed);
          vec3 l; float dist; bool shadowed;
          vec3 incoming = ptLight(j, offsetP, lightU, l, dist, shadowed);
          if (dot(incoming, incoming) <= 0.0 || dot(ns, l) <= 0.0 || dot(ng, l) <= 0.0) continue;
          if (shadowed) {
            int si; int st; vec2 sb;
            float occ = ptTrace(offsetP, l, dist >= PT_INF ? PT_INF : dist * 0.999, true, si, st, sb, seed);
            if (si >= 0 && occ < PT_INF) continue;
          }
          vec3 direct = throughput * ptBrdf(ns, v, l, base, metal, rough) * incoming * dot(ns, l) * lightWeight;
          float dLum = ptLum(direct);
          radiance += bounce > 0 && dLum > u_ptConfig.z ? direct * (u_ptConfig.z / dLum) : direct;
        }
        float nv = max(dot(ns, v), 1e-4);
        vec3 f0 = mix(vec3(0.04), base, metal);
        vec3 Fv = ptF(f0, nv);
        float specW = ptLum(Fv);
        float diffW = ptLum(base) * (1.0 - metal) * (1.0 - specW);
        float pSpec = clamp(specW / max(specW + diffW, 1e-4), 0.1, 0.9);
        float a = rough * rough;
        bool specular = ptDraw(sobol, choice.x, seed) < pSpec;
        vec2 u = ptDraw2(sobol, sampleIndex, pair + 1u, pixelSeed, seed);
        if (specular) {
          vec3 h = ptGgxHalf(ns, a, u.x, u.y);
          vec3 l = reflect(-v, h);
          float nl = dot(ns, l);
          if (nl <= 0.0 || dot(ng, l) <= 0.0) break;
          float vh = max(dot(v, h), 1e-4);
          float nh = max(dot(ns, h), 1e-4);
          throughput *= ptF(f0, vh) * ptG1(nv, a) * ptG1(nl, a) * vh / (nv * nh) / pSpec;
          rd = l;
        } else {
          vec3 l = ptCosine(ns, u.x, u.y);
          if (dot(ng, l) <= 0.0) break;
          throughput *= (1.0 - Fv) * (1.0 - metal) * base / (1.0 - pSpec);
          rd = l;
        }
        ro = offsetP;
      }
      if (bounce + 1 >= rrBounce) {
        float survive = clamp(max(throughput.r, max(throughput.g, throughput.b)), 0.05, 0.95);
        if (ptDraw(sobol, choice.y, seed) > survive) break;
        throughput /= survive;
      }
    }
    sumColor += vec4(radiance, coverage);
  }
  float inv = 1.0 / float(spp);
  vec4 sampleColor = sumColor * inv;
  vec4 sampleGuide = sumGuide * inv;
  vec4 sampleAlbedo = vec4(sumAlbedo * inv, 1.0);
  float n = u_ptFrame.x;
  if (n < 0.5) {
    outColor = sampleColor;
    outGuide = sampleGuide;
    outAlbedo = sampleAlbedo;
  } else {
    float k = 1.0 / (n + 1.0);
    outColor = mix(texelFetch(u_ptPrevColor, pixel, 0), sampleColor, k);
    outGuide = mix(texelFetch(u_ptPrevGuide, pixel, 0), sampleGuide, k);
    outAlbedo = mix(texelFetch(u_ptPrevAlbedo, pixel, 0), sampleAlbedo, k);
  }
}
`;

/** Tags a GLSL ES 3.00 denoise program with the path-trace marker comment right after its version directive. */
export const ptDenoiseMarkerGlsl = (source: string, ptMarker: unknown): string => source.replace("#version 300 es", `#version 300 es\n// ${ptMarker}`);

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const PT_COPY_FRAGMENT_GLSL_TEMPLATE = (ptMarker: unknown): string => /* glsl */ `#version 300 es
// ${ptMarker}
precision highp float;
uniform highp sampler2D u_color;
in vec2 v_uv;
out vec4 outColor;
void main() { outColor = texelFetch(u_color, ivec2(gl_FragCoord.xy), 0); }
`;
