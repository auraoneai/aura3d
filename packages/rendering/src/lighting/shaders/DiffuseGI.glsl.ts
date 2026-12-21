// GLSL ES sources for `DiffuseGI.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const DDGI_COMPOSITE_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D u_sceneColor;
uniform highp sampler2D u_linearDepth;
uniform sampler2D u_worldNormal;
uniform sampler2D u_irradianceAtlas;
uniform sampler2D u_visibilityAtlas;
uniform vec4 u_ddgiOrigin;  // xyz: origin, w: intensity
uniform vec4 u_ddgiSpacing; // xyz: spacing, w: normalBias
uniform vec4 u_ddgiCount;   // xyz: probeCount, w: viewBias
uniform vec4 u_ddgiAtlasA;  // x: irrOct, y: visOct, z: irrW, w: irrH
uniform vec4 u_ddgiAtlasB;  // x: visW, y: visH, z: chebyshevBias, w: hysteresis
uniform vec4 u_cameraPos;
uniform mat4 u_invViewProj;
in vec2 v_uv;
out vec4 o_color;

vec2 ddgiSignNz(vec2 v) {
  return vec2(v.x >= 0.0 ? 1.0 : -1.0, v.y >= 0.0 ? 1.0 : -1.0);
}

vec2 ddgiOctEncode(vec3 dirIn) {
  vec3 d = normalize(dirIn);
  float l1 = abs(d.x) + abs(d.y) + abs(d.z);
  vec2 o = d.xy / max(l1, 1e-6);
  if (d.z < 0.0) o = (vec2(1.0) - abs(o.yx)) * ddgiSignNz(o);
  return o * 0.5 + 0.5;
}

vec2 ddgiProbeUv(ivec3 coord, vec3 dir, float octSize, vec2 atlasSize, int nx) {
  float tile = octSize + 2.0;
  float col = float(coord.x + coord.z * nx);
  float row = float(coord.y);
  vec2 octUv = ddgiOctEncode(dir);
  return (vec2(col * tile, row * tile) + vec2(1.0) + octUv * octSize) / max(atlasSize, vec2(1.0));
}

float ddgiChebyshev(float dist, vec2 moments, float minVar) {
  if (dist <= moments.x) return 1.0;
  float variance = max(abs(moments.y - moments.x * moments.x), minVar);
  float d = dist - moments.x;
  float w = variance / (variance + d * d);
  return clamp(w * w * w, 0.0, 1.0);
}

void main() {
  vec4 baseColor = texture(u_sceneColor, v_uv);
  ivec2 dSz = textureSize(u_linearDepth, 0);
  ivec2 dp = clamp(ivec2(v_uv * vec2(dSz)), ivec2(0), max(dSz - ivec2(1), ivec2(0)));
  float depth = texelFetch(u_linearDepth, dp, 0).r;
  if (depth <= 0.0001 || depth >= 1e30 || u_ddgiOrigin.w <= 0.0) {
    o_color = baseColor;
    return;
  }

  vec4 clip = u_invViewProj * vec4(v_uv * 2.0 - 1.0, 0.0, 1.0);
  vec3 cam = u_cameraPos.xyz;
  vec3 ray = normalize(clip.xyz / max(abs(clip.w), 1e-5) - cam);
  vec3 worldPos = cam + ray * depth;
  vec3 viewDir = -ray;

  vec3 nSample = texture(u_worldNormal, v_uv).xyz;
  vec3 normal = normalize(length(nSample) > 0.1 ? nSample : vec3(0.0, 1.0, 0.0));
  vec3 biased = worldPos + normal * u_ddgiSpacing.w + viewDir * u_ddgiCount.w;

  ivec3 count = ivec3(u_ddgiCount.xyz + vec3(0.5));
  vec3 gridF = clamp((biased - u_ddgiOrigin.xyz) / u_ddgiSpacing.xyz, vec3(0.0), vec3(count - ivec3(1)));
  ivec3 baseC = ivec3(floor(gridF));
  vec3 alpha = clamp(gridF - vec3(baseC), vec3(0.0), vec3(1.0));

  vec3 sumIrr = vec3(0.0);
  float sumW = 0.0;
  for (int i = 0; i < 8; ++i) {
    ivec3 offset = ivec3(i & 1, (i >> 1) & 1, (i >> 2) & 1);
    ivec3 c = min(baseC + offset, count - ivec3(1));
    vec3 probePos = u_ddgiOrigin.xyz + vec3(c) * u_ddgiSpacing.xyz;
    vec3 toProbe = probePos - biased;
    float dist = length(toProbe);
    vec3 dirToProbe = dist > 1e-5 ? toProbe / dist : normal;

    float wrap = (dot(dirToProbe, normal) + 1.0) * 0.5;
    float backfaceW = wrap * wrap + 0.2;

    vec2 visUv = ddgiProbeUv(c, -dirToProbe, u_ddgiAtlasA.y, u_ddgiAtlasB.xy, count.x);
    vec2 moments = texture(u_visibilityAtlas, visUv).rg;
    float chebW = ddgiChebyshev(dist, moments, u_ddgiAtlasB.z);

    vec3 triV = mix(vec3(1.0) - alpha, alpha, vec3(offset));
    float weight = max(1e-6, backfaceW * chebW * triV.x * triV.y * triV.z);

    vec2 irrUv = ddgiProbeUv(c, normal, u_ddgiAtlasA.x, u_ddgiAtlasA.zw, count.x);
    vec3 irrEnc = texture(u_irradianceAtlas, irrUv).rgb;
    sumIrr += irrEnc * weight;
    sumW += weight;
  }

  vec3 enc = sumIrr / max(sumW, 1e-6);
  vec3 irradiance = (enc * enc) * u_ddgiOrigin.w;
  o_color = vec4(baseColor.rgb + irradiance, baseColor.a);
}
`;

export const SSGI_RAYMARCH_GLSL = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D u_color;
uniform highp sampler2D u_depthLinear;
uniform highp sampler2D u_normal;
uniform mat4 u_projMatrix;
uniform mat4 u_invProjMatrix;
uniform vec4 u_ssgiA;       // x: intensity, y: radius, z: thickness, w: bounces
uniform vec4 u_ssgiB;       // x: rayCount, y: stepCount, z: temporalWeight, w: frameIndex
uniform vec4 u_ssgiDenoise; // x: depthSigma, y: normalPower, z: ortho, w: aspect
out vec4 o_color;

const float SSGI_TAU = 6.283185307179586;

uvec2 ssgiPcg2d(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v;
}

float ssgiDepth(ivec2 p) {
  ivec2 last = max(textureSize(u_depthLinear, 0) - ivec2(1), ivec2(0));
  return texelFetch(u_depthLinear, clamp(p, ivec2(0), last), 0).r;
}

vec3 ssgiViewPos(vec2 uv, float depth, bool ortho) {
  vec4 h = u_invProjMatrix * vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  if (ortho) return vec3(h.xy / max(abs(h.w), 1e-6), -depth);
  return vec3(h.xy * (depth / max(-h.z, 1e-6)), -depth);
}

vec3 ssgiNormal(ivec2 p, vec2 uv, vec2 texel, vec3 center, float depth, bool ortho) {
  vec4 nTex = texture(u_normal, uv);
  if (nTex.w > 0.25 && length(nTex.xyz) > 0.1) return normalize(nTex.xyz);
  float l = ssgiDepth(p + ivec2(-1, 0));
  float r = ssgiDepth(p + ivec2( 1, 0));
  float b = ssgiDepth(p + ivec2(0, -1));
  float t = ssgiDepth(p + ivec2(0,  1));
  vec3 dx = abs(l - depth) < abs(r - depth)
    ? (center - ssgiViewPos(uv - vec2(texel.x, 0.0), l < 1e30 ? l : depth, ortho))
    : (ssgiViewPos(uv + vec2(texel.x, 0.0), r < 1e30 ? r : depth, ortho) - center);
  vec3 dy = abs(b - depth) < abs(t - depth)
    ? (center - ssgiViewPos(uv - vec2(0.0, texel.y), b < 1e30 ? b : depth, ortho))
    : (ssgiViewPos(uv + vec2(0.0, texel.y), t < 1e30 ? t : depth, ortho) - center);
  vec3 n = cross(dx, dy);
  float len = length(n);
  if (len < 1e-12) return vec3(0.0, 0.0, 1.0);
  n /= len;
  return dot(n, ortho ? vec3(0.0, 0.0, 1.0) : -center) < 0.0 ? -n : n;
}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  vec2 size = max(vec2(textureSize(u_depthLinear, 0)), vec2(1.0));
  vec2 texel = 1.0 / size;
  vec2 uv = (vec2(pixel) + 0.5) * texel;
  bool ortho = u_ssgiDenoise.z > 0.5;
  float depth = ssgiDepth(pixel);
  float intensity = u_ssgiA.x;
  float radius = u_ssgiA.y;
  float thickness = u_ssgiA.z;
  float bounceGain = 1.0 + max(u_ssgiA.w - 1.0, 0.0) * 0.25;

  if (depth <= 0.0001 || depth >= 1e30 || intensity <= 0.0 || radius <= 0.0) {
    o_color = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 center = ssgiViewPos(uv, depth, ortho);
  vec3 normal = ssgiNormal(pixel, uv, texel, center, depth, ortho);
  vec3 refAxis = abs(normal.z) < 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangent = normalize(cross(refAxis, normal));
  vec3 bitangent = cross(normal, tangent);

  int rays = clamp(int(u_ssgiB.x + 0.5), 2, 16);
  int steps = clamp(int(u_ssgiB.y + 0.5), 4, 24);
  uint frame = uint(max(int(u_ssgiB.w), 0));
  vec2 jitter = vec2(ssgiPcg2d(uvec2(pixel) + uvec2(frame * 747796405u, frame * 2891336453u))) / 4294967296.0;

  vec3 giAccum = vec3(0.0);
  for (int r = 0; r < 16; ++r) {
    if (r >= rays) break;
    float u1 = fract(jitter.x + (float(r) + 0.5) / float(rays));
    float u2 = fract(jitter.y + float(r) * 0.61803399);
    float phi = SSGI_TAU * u1;
    float cosTheta = sqrt(1.0 - u2);
    float sinTheta = sqrt(u2);
    vec3 rayDir = normalize(tangent * (cos(phi) * sinTheta) + bitangent * (sin(phi) * sinTheta) + normal * cosTheta);

    for (int s = 1; s <= 24; ++s) {
      if (s > steps) break;
      float t = pow((float(s) - 0.5 + 0.5 * jitter.x) / float(steps), 1.45) * radius;
      vec3 probe = center + rayDir * t;
      vec4 clip = u_projMatrix * vec4(probe, 1.0);
      if (clip.w <= 1e-5) break;
      vec2 suv = (clip.xy / clip.w) * 0.5 + 0.5;
      if (any(lessThan(suv, vec2(0.0))) || any(greaterThanEqual(suv, vec2(1.0)))) break;
      float sd = ssgiDepth(ivec2(suv * size));
      if (sd <= 0.0001 || sd >= 1e30) continue;
      float dz = (-probe.z) - sd;
      if (dz > 0.004 && dz < thickness) {
        vec3 hitColor = max(texture(u_color, suv).rgb, vec3(0.0));
        float distAtten = 1.0 - clamp(t / radius, 0.0, 1.0);
        giAccum += min(hitColor, vec3(16.0)) * distAtten * cosTheta;
        break;
      }
    }
  }
  o_color = vec4((giAccum / float(rays)) * intensity * bounceGain, 1.0);
}
`;

export const SSGI_DENOISE_GLSL = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D u_sceneColor;
uniform sampler2D u_giCurrent;
uniform sampler2D u_giHistory;
uniform highp sampler2D u_depthLinear;
uniform highp sampler2D u_normal;
uniform vec4 u_denoise; // x: depthSigma, y: normalPower, z: temporalWeight, w: filterRadiusPx
in vec2 v_uv;
out vec4 o_color;

const vec2 POISSON_8[8] = vec2[8](
  vec2(-0.613,  0.617), vec2( 0.170, -0.040),
  vec2(-0.299, -0.791), vec2( 0.645,  0.532),
  vec2(-0.481, -0.159), vec2( 0.818, -0.254),
  vec2(-0.072,  0.892), vec2( 0.341, -0.742)
);

void main() {
  vec4 sceneCol = texture(u_sceneColor, v_uv);
  ivec2 sz = textureSize(u_depthLinear, 0);
  vec2 size = max(vec2(sz), vec2(1.0));
  vec2 texel = 1.0 / size;
  ivec2 p = clamp(ivec2(v_uv * size), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  float zc = texelFetch(u_depthLinear, p, 0).r;
  if (zc <= 0.0001 || zc >= 1e30) {
    o_color = sceneCol;
    return;
  }

  vec3 nc = normalize(texture(u_normal, v_uv).xyz + vec3(0.0, 0.0, 1e-4));
  vec3 giCenter = texture(u_giCurrent, v_uv).rgb;
  float depthDenom = max(u_denoise.x * max(zc, 0.1), 1e-4);
  float normalPow = clamp(u_denoise.y, 1.0, 128.0);
  float radiusPx = max(u_denoise.w, 1.0);

  vec3 sum = giCenter;
  float totalW = 1.0;
  for (int i = 0; i < 8; ++i) {
    vec2 suv = clamp(v_uv + POISSON_8[i] * radiusPx * texel, vec2(0.0), vec2(1.0));
    ivec2 sp = clamp(ivec2(suv * size), ivec2(0), max(sz - ivec2(1), ivec2(0)));
    float zs = texelFetch(u_depthLinear, sp, 0).r;
    if (zs >= 1e30) continue;
    vec3 ns = normalize(texture(u_normal, suv).xyz + vec3(0.0, 0.0, 1e-4));
    float wz = exp(-abs(zs - zc) / depthDenom);
    float wn = pow(max(dot(nc, ns), 0.0), normalPow);
    float w = wz * wn;
    sum += texture(u_giCurrent, suv).rgb * w;
    totalW += w;
  }
  vec3 spatial = sum / max(totalW, 1e-4);
  vec3 hist = texture(u_giHistory, v_uv).rgb;
  vec3 denoised = mix(spatial, hist, clamp(u_denoise.z, 0.0, 0.96));
  o_color = vec4(sceneCol.rgb + denoised, sceneCol.a);
}
`;
