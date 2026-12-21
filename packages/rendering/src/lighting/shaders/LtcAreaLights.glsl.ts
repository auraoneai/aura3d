// GLSL ES sources for `LtcAreaLights.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const LTC_AREA_LIGHTS_GLSL = /* glsl */ `#version 300 es
precision highp float;

// Aura3D 6.4.0 — Analytic Heitz LTC Area Lights (GLSL ES 3.00)
// Supports Rect (with filtered texture & twoSided), Linear Tube, Disc, Sphere & Anisotropic GGX.

uniform sampler2D u_ltcMat;
uniform sampler2D u_ltcMag;
uniform sampler2D u_ltcRectTex;

uniform vec4 u_ltcPosShape;
uniform vec4 u_ltcDirIntensity;
uniform vec4 u_ltcRightSizeX;
uniform vec4 u_ltcUpSizeY;
uniform vec4 u_ltcColorAniso;
uniform vec4 u_ltcFlags;

const float LTC_PI = 3.141592653589793;
const float LTC_INV_TWO_PI = 0.15915494309189535;

vec2 ltcUv(float roughness, float nDotV, float lutSize) {
  float r = clamp(roughness, 0.025, 1.0);
  float u = clamp((r - 0.025) / 0.975, 0.0, 1.0);
  float v = sqrt(max(0.0, 1.0 - clamp(nDotV, 0.0, 1.0)));
  float scale = (lutSize - 1.0) / lutSize;
  float bias = 0.5 / lutSize;
  return vec2(u, v) * scale + vec2(bias);
}

vec3 ltcIntegrateEdgeVec(vec3 v1, vec3 v2) {
  float x = clamp(dot(v1, v2), -1.0, 1.0);
  float y = abs(x);
  float a = 0.8543985 + (0.4965155 + 0.0145206 * y) * y;
  float b = 3.4175940 + (4.1616724 + y) * y;
  float v = a / b;
  float thetaSinTheta = x > 0.0 ? v : 0.5 * inversesqrt(max(1.0 - x * x, 1e-7)) - v;
  return cross(v1, v2) * thetaSinTheta;
}

int ltcClipQuadToHorizon(vec3 L[4], out vec3 outPts[5]) {
  int n = 0;
  for (int i = 0; i < 4; ++i) {
    vec3 a = L[i];
    vec3 b = L[(i + 1) & 3];
    bool aIn = a.z >= 0.0;
    bool bIn = b.z >= 0.0;
    if (aIn && bIn) {
      outPts[n++] = b;
    } else if (aIn && !bIn) {
      float t = a.z / max(a.z - b.z, 1e-7);
      outPts[n++] = mix(a, b, t);
    } else if (!aIn && bIn) {
      float t = -a.z / max(b.z - a.z, 1e-7);
      outPts[n++] = mix(a, b, t);
      outPts[n++] = b;
    }
  }
  return n;
}

vec4 ltcEvalPolygon4(vec3 corners[4], mat3 mInv, bool twoSided) {
  vec3 L[4];
  for (int i = 0; i < 4; ++i) {
    L[i] = mInv * corners[i];
  }
  vec3 clipped[5];
  int count = ltcClipQuadToHorizon(L, clipped);
  if (count < 3) {
    return vec4(0.0, 0.0, 1.0, 0.0);
  }
  vec3 vsum = vec3(0.0);
  for (int i = 0; i < 5; ++i) {
    if (i >= count) break;
    vec3 a = normalize(clipped[i]);
    vec3 b = normalize(clipped[(i + 1) % count]);
    vsum += ltcIntegrateEdgeVec(a, b);
  }
  float raw = vsum.z * LTC_INV_TWO_PI;
  float form = twoSided ? abs(raw) : max(0.0, raw);
  return vec4(normalize(vsum + vec3(0.0, 0.0, 1e-6)), clamp(form, 0.0, 1.0));
}

float ltcEvalLine(vec3 p1In, vec3 p2In, float radius, mat3 mInv) {
  vec3 l1 = mInv * p1In;
  vec3 l2 = mInv * p2In;
  if (l1.z <= 0.0 && l2.z <= 0.0) return 0.0;
  if (l1.z < 0.0) l1 = mix(l1, l2, -l1.z / max(l2.z - l1.z, 1e-7));
  else if (l2.z < 0.0) l2 = mix(l2, l1, -l2.z / max(l1.z - l2.z, 1e-7));
  vec3 seg = l2 - l1;
  float segLen = length(seg);
  if (segLen <= 1e-6) return 0.0;
  vec3 tanDir = seg / segLen;
  float s1 = dot(l1, tanDir);
  float s2 = dot(l2, tanDir);
  vec3 p0 = l1 - tanDir * s1;
  float dist = length(p0);
  if (dist <= 1e-5) return 1.0;
  float a1 = atan(s1, dist);
  float a2 = atan(s2, dist);
  float fDiff = 0.5 * ((a2 - a1) + sin(a2) * cos(a2) - sin(a1) * cos(a1));
  float gDiff = 0.5 * (sin(a2) * sin(a2) - sin(a1) * sin(a1));
  float integral = max(0.0, (p0.z / dist) * fDiff + tanDir.z * gDiff);
  float detInv = abs(determinant(mInv));
  float rScaled = pow(max(detInv, 1e-6), 0.33333334) * radius;
  float widthAng = (2.0 * rScaled) / sqrt(dist * dist + rScaled * rScaled);
  return clamp((integral * widthAng) / LTC_PI, 0.0, 1.0);
}

float ltcEvalDiscRing(vec3 center, vec3 uAx, vec3 vAx, float rx, float ry, mat3 mInv, bool twoSided) {
  vec3 vsum = vec3(0.0);
  const int SEGS = 12;
  for (int i = 0; i < SEGS; ++i) {
    float a0 = -(float(i) / float(SEGS)) * 6.28318530718;
    float a1 = -(float((i + 1) % SEGS) / float(SEGS)) * 6.28318530718;
    vec3 p0 = mInv * (center + uAx * (cos(a0) * rx) + vAx * (sin(a0) * ry));
    vec3 p1 = mInv * (center + uAx * (cos(a1) * rx) + vAx * (sin(a1) * ry));
    p0.z = max(p0.z, 0.0);
    p1.z = max(p1.z, 0.0);
    if (length(p0) > 1e-6 && length(p1) > 1e-6) {
      vsum += ltcIntegrateEdgeVec(normalize(p0), normalize(p1));
    }
  }
  float raw = vsum.z * LTC_INV_TWO_PI * 1.0471976;
  return clamp(twoSided ? abs(raw) : max(0.0, raw), 0.0, 1.0);
}

vec3 ltcEvalAreaLight(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  float roughness,
  vec3 diffuseAlbedo,
  vec3 specularF0
) {
  float nDotV = clamp(dot(N, V), 1e-4, 1.0);
  vec2 uv = ltcUv(roughness, nDotV, max(u_ltcFlags.y, 16.0));
  vec4 t1Tex = texture(u_ltcMat, uv);
  vec4 t2Tex = texture(u_ltcMag, uv);

  int flags = int(u_ltcFlags.x + 0.5);
  bool twoSided = (flags & 1) != 0;
  bool textured = (flags & 2) != 0;
  bool anisotropic = (flags & 4) != 0;

  float m00 = t1Tex.x;
  float m02 = t1Tex.y;
  float m11 = t1Tex.z;
  float m20 = t1Tex.w;
  if (anisotropic) {
    float a = clamp(u_ltcColorAniso.w, -0.95, 0.95);
    float stretch = sqrt((1.0 + a) / max(0.05, 1.0 - a));
    m00 /= stretch;
    m02 /= stretch;
    m11 *= stretch;
  }

  mat3 mInv = mat3(
    vec3(m00, 0.0, m20),
    vec3(0.0, m11, 0.0),
    vec3(m02, 0.0, 1.0)
  );
  mat3 ident = mat3(1.0);

  vec3 T1 = V - N * nDotV;
  if (length(T1) <= 1e-5) {
    T1 = cross(N, abs(N.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0));
  }
  T1 = normalize(T1);
  vec3 T2 = normalize(cross(N, T1));
  mat3 toLocal = transpose(mat3(T1, T2, N));

  int shape = int(u_ltcPosShape.w + 0.5);
  vec3 rel = u_ltcPosShape.xyz - worldPos;
  vec3 rAx = u_ltcRightSizeX.xyz;
  vec3 uAx = u_ltcUpSizeY.xyz;
  float sx = u_ltcRightSizeX.w;
  float sy = u_ltcUpSizeY.w;

  float specForm = 0.0;
  float diffForm = 0.0;
  vec3 texTint = vec3(1.0);

  if (shape == 0) {
    float hw = sx * 0.5;
    float hh = sy * 0.5;
    vec3 corners[4];
    corners[0] = toLocal * (rel - rAx * hw - uAx * hh);
    corners[1] = toLocal * (rel - rAx * hw + uAx * hh);
    corners[2] = toLocal * (rel + rAx * hw + uAx * hh);
    corners[3] = toLocal * (rel + rAx * hw - uAx * hh);
    vec4 sp = ltcEvalPolygon4(corners, mInv, twoSided);
    vec4 df = ltcEvalPolygon4(corners, ident, twoSided);
    specForm = sp.w;
    diffForm = df.w;
    if (textured) {
      vec3 rayWorld = normalize(T1 * sp.x + T2 * sp.y + N * sp.z);
      float denom = dot(rayWorld, u_ltcDirIntensity.xyz);
      if (abs(denom) > 1e-5) {
        float tHit = max(0.0, dot(rel, u_ltcDirIntensity.xyz) / denom);
        vec3 hitOff = rayWorld * tHit - rel;
        vec2 texUv = clamp(vec2(dot(hitOff, rAx) / sx + 0.5, dot(hitOff, uAx) / sy + 0.5), vec2(0.0), vec2(1.0));
        float lod = clamp(log2(max(1.0, (tHit * roughness * roughness * 64.0) / max(min(sx, sy), 1e-4))), 0.0, 8.0);
        texTint = textureLod(u_ltcRectTex, texUv, lod).rgb;
      }
    }
  } else if (shape == 1) {
    float hl = sx * 0.5;
    vec3 p1 = toLocal * (rel - rAx * hl);
    vec3 p2 = toLocal * (rel + rAx * hl);
    specForm = ltcEvalLine(p1, p2, sy, mInv);
    diffForm = ltcEvalLine(p1, p2, sy, ident);
  } else if (shape == 2) {
    vec3 cLoc = toLocal * rel;
    vec3 uLoc = toLocal * rAx;
    vec3 vLoc = toLocal * uAx;
    specForm = ltcEvalDiscRing(cLoc, uLoc, vLoc, sx, sy, mInv, twoSided);
    diffForm = ltcEvalDiscRing(cLoc, uLoc, vLoc, sx, sy, ident, twoSided);
  } else {
    vec3 cLoc = toLocal * rel;
    float d = length(cLoc);
    float rad = 0.5 * (sx + sy);
    if (d <= rad * 1.001) {
      specForm = (cLoc.z + rad > 0.0) ? 1.0 : 0.0;
      diffForm = specForm;
    } else {
      vec3 dirS = cLoc / d;
      float ratio = rad / d;
      float rApp = rad * sqrt(max(1e-6, 1.0 - ratio * ratio));
      float dApp = d - rad * ratio;
      vec3 dn = -dirS;
      vec3 refV = abs(dn.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      vec3 ua = normalize(cross(refV, dn));
      vec3 va = normalize(cross(dn, ua));
      specForm = ltcEvalDiscRing(dirS * dApp, ua, va, rApp, rApp, mInv, false);
      diffForm = ltcEvalDiscRing(dirS * dApp, ua, va, rApp, rApp, ident, false);
    }
  }

  vec3 fWeight = specularF0 * (t2Tex.x - t2Tex.y) + vec3(t2Tex.y);
  vec3 radiance = u_ltcColorAniso.rgb * u_ltcDirIntensity.w * texTint;
  return radiance * (diffuseAlbedo * diffForm + fWeight * specForm);
}
`;
