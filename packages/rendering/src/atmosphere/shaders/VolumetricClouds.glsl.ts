// GLSL ES sources for `VolumetricClouds.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const VOLUMETRIC_CLOUDS_VERTEX_TEMPLATE = (a0: unknown, a1: unknown): string => `#version 300 es
// ${a0} vertex
in vec2 a_pos;
out vec2 v_clip;
void main() {
  v_clip = a_pos;
  gl_Position = vec4(a_pos, ${a1}, 1.0);
}
`;

/** Builds the GLSL source; each argument is interpolated exactly as the caller's template did. */
export const VOLUMETRIC_CLOUDS_FRAGMENT_TEMPLATE = (a0: unknown, a1: unknown, a2: unknown, a3: unknown, a4: unknown, a5: unknown, a6: unknown, a7: unknown): string => `#version 300 es
// ${a0} fragment
precision highp float;

uniform mat4 u_invViewProj;
uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyZenith;
uniform vec3 u_skyHorizon;
uniform vec3 u_cloudTint;
uniform vec4 u_wind;
uniform vec4 u_cloudLayer;
uniform vec4 u_cloudShape;
uniform vec4 u_cloudPhase;
uniform vec4 u_cloudMisc;

in vec2 v_clip;
layout(location=0) out vec4 o_color;

const float A3D_CLD_PI = 3.141592653589793;
const float A3D_CLD_PLANET_R = 6360000.0;

${a1}

vec3 a3dCloudHash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

float a3dCloudWorley3(vec3 p, float period) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  float minD2 = 1.5;
  for (int dz = -1; dz <= 1; dz++) {
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec3 off = vec3(float(dx), float(dy), float(dz));
        vec3 cell = mod(mod(i + off, period) + period, period);
        vec3 jitter = a3dCloudHash33(cell);
        vec3 r = off + jitter - f;
        minD2 = min(minD2, dot(r, r));
      }
    }
  }
  return clamp(1.0 - sqrt(minD2), 0.0, 1.0);
}

float a3dCloudRemap(float v, float inLo, float inHi, float outLo, float outHi) {
  return outLo + ((v - inLo) / max(inHi - inLo, 1e-5)) * (outHi - outLo);
}

float a3dCloudHeightProfile(float h, float styleIdx, float anvilBias) {
  if (styleIdx > 0.5 && styleIdx < 1.5) {
    return smoothstep(0.02, 0.14, h) * (1.0 - smoothstep(0.45, 0.88, h));
  }
  if (styleIdx >= 1.5 && styleIdx < 2.5) {
    float base = smoothstep(0.0, 0.12, h);
    float topCut = 1.0 - smoothstep(0.84, 1.0, h);
    float waist = mix(1.0, 0.72, smoothstep(0.25, 0.58, h) * (1.0 - smoothstep(0.58, 0.78, h)));
    float flare = mix(1.0, 1.28, smoothstep(0.64, 0.85, h) * anvilBias);
    return clamp(base * topCut * waist * flare, 0.0, 1.0);
  }
  if (styleIdx >= 2.5) {
    return smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.68, 0.98, h));
  }
  return smoothstep(0.0, 0.16, h) * (1.0 - smoothstep(0.62, 1.0, h));
}

float a3dCloudSampleDensity(vec3 pos, bool sampleDetail) {
  float altitude = u_cloudLayer.x;
  float thickness = max(u_cloudLayer.y, 1.0);
  float coverage = u_cloudLayer.z;
  float h = (pos.y - altitude) / thickness;
  if (h <= 0.0 || h >= 1.0 || coverage <= 0.001) return 0.0;

  vec3 adv = pos - u_wind.xyz * u_wind.w - u_wind.xyz * (h * 3.6);
  vec3 sp = adv * vec3(u_cloudShape.x, u_cloudShape.x * 1.35, u_cloudShape.x);
  float perlin = a3dCloudShadowNoise3(sp, 8.0) * 0.57
               + a3dCloudShadowNoise3(sp * 2.0, 16.0) * 0.29
               + a3dCloudShadowNoise3(sp * 4.0, 32.0) * 0.14;
  float worley = a3dCloudWorley3(sp, 8.0) * 0.65 + a3dCloudWorley3(sp * 2.0, 16.0) * 0.35;
  float pw = clamp(a3dCloudRemap(perlin, -(1.0 - worley) * 0.65, 1.0, 0.0, 1.0), 0.0, 1.0);

  float prof = a3dCloudHeightProfile(h, u_cloudMisc.x, u_cloudShape.w);
  float baseCloud = clamp(a3dCloudRemap(pw * prof, (1.0 - coverage) * 0.85, 1.0, 0.0, 1.0), 0.0, 1.0);
  if (baseCloud <= 0.001) return 0.0;

  if (sampleDetail && u_cloudShape.z > 0.001) {
    float erode = a3dCloudWorley3(adv * u_cloudShape.y, 16.0);
    float hm = mix(erode, 1.0 - erode, clamp(h * 1.35, 0.0, 1.0));
    baseCloud = clamp(a3dCloudRemap(baseCloud, hm * u_cloudShape.z * 0.45, 1.0, 0.0, 1.0), 0.0, 1.0);
  }
  return baseCloud;
}

float a3dCloudHG(float cosTheta, float g) {
  float g2 = g * g;
  float d = max(1e-4, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (4.0 * A3D_CLD_PI * d * sqrt(d));
}

float a3dCloudDualPhase(float cosTheta) {
  return mix(a3dCloudHG(cosTheta, u_cloudPhase.y), a3dCloudHG(cosTheta, u_cloudPhase.x), u_cloudPhase.z);
}

float a3dCloudBlueNoise(vec2 fragCoord, float frameIdx) {
  vec2 p = fragCoord + vec2(5.588238 * frameIdx);
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 a3dCloudShellHit(float y0, float dy, float radius) {
  float r = A3D_CLD_PLANET_R + y0;
  float b = r * dy;
  float c = r * r - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(-1.0);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

void main() {
  vec4 farW = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nearW = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 dir = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  vec3 sunDir = normalize(u_sunDirection);

  float rInner = A3D_CLD_PLANET_R + u_cloudLayer.x;
  float rOuter = rInner + max(u_cloudLayer.y, 1.0);
  vec2 hitInner = a3dCloudShellHit(u_cameraPosition.y, dir.y, rInner);
  vec2 hitOuter = a3dCloudShellHit(u_cameraPosition.y, dir.y, rOuter);

  float tStart = 0.0;
  float tEnd = 0.0;
  if (u_cameraPosition.y < u_cloudLayer.x) {
    if (dir.y < -0.02 || hitInner.y <= 0.0) {
      o_color = vec4(0.0, 0.0, 0.0, 0.0);
      return;
    }
    tStart = max(0.0, hitInner.y);
    tEnd = max(tStart, hitOuter.y);
  } else if (u_cameraPosition.y > u_cloudLayer.x + u_cloudLayer.y) {
    if (hitOuter.y <= 0.0) {
      o_color = vec4(0.0, 0.0, 0.0, 0.0);
      return;
    }
    tStart = max(0.0, hitOuter.x);
    tEnd = hitInner.x > 0.0 ? min(hitInner.x, hitOuter.y) : hitOuter.y;
  } else {
    tStart = 0.0;
    tEnd = dir.y < 0.0 && hitInner.x > 0.0 ? hitInner.x : hitOuter.y;
  }

  tEnd = min(tEnd, tStart + 36000.0);
  float raySpan = tEnd - tStart;
  if (raySpan <= 1.0 || u_cloudLayer.z <= 0.001 || u_cloudLayer.w <= 0.0) {
    o_color = vec4(0.0, 0.0, 0.0, 0.0);
    return;
  }

  float jitter = a3dCloudBlueNoise(gl_FragCoord.xy, u_cloudMisc.w);
  float ds = raySpan / float(${a2});
  float t = tStart + ds * jitter;
  float cosTheta = clamp(dot(dir, sunDir), -1.0, 1.0);
  float phase = a3dCloudDualPhase(cosTheta);

  vec3 scattered = vec3(0.0);
  float transmittance = 1.0;
  float weightedDist = 0.0;
  float distWeight = 0.0;

  for (int i = 0; i < ${a3}; i++) {
    vec3 p = u_cameraPosition + dir * t;
    float dens = a3dCloudSampleDensity(p, true);
    if (dens > 0.002) {
      float sigmaT = dens * u_cloudLayer.w;
      float lightStep = (u_cloudLayer.y * 0.65) / float(${a4});
      float lightOpticalDepth = 0.0;
      for (int l = 0; l < ${a5}; l++) {
        float lt = (float(l) + 0.5) * lightStep;
        float ld = a3dCloudSampleDensity(p + sunDir * lt, l < 2);
        lightOpticalDepth += ld * u_cloudLayer.w * lightStep;
      }

      // Multi-scattering 3-octave approximation + Beer-Powder silver lining.
      float msEnergy = 0.0;
      float aOct = 1.0;
      float bOct = 1.0;
      float cOct = 1.0;
      for (int o = 0; o < 3; o++) {
        float beer = exp(-lightOpticalDepth * bOct);
        float powder = 1.0 - u_cloudMisc.y * exp(-lightOpticalDepth * 2.0 * bOct);
        float pMix = mix(powder, 1.0, clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0) * 0.65);
        float phOct = mix(0.07957747, phase, cOct);
        msEnergy += aOct * beer * pMix * phOct;
        aOct *= 0.52;
        bOct *= 0.45;
        cOct *= 0.55;
      }
      float silver = exp(-lightOpticalDepth * 0.35) * pow(max(cosTheta, 0.0), 6.0) * u_cloudPhase.w * 0.22;
      float hFrac = clamp((p.y - u_cloudLayer.x) / max(u_cloudLayer.y, 1.0), 0.0, 1.0);
      vec3 ambient = mix(u_skyHorizon * 0.55, u_skyZenith * 0.9 + vec3(0.18), hFrac);
      vec3 direct = u_sunColor * (msEnergy * 3.8 + silver);
      vec3 luminance = (direct + ambient * 0.42) * u_cloudTint * sigmaT;

      // Frostbite energy-conserving step integration.
      float stepTrans = exp(-sigmaT * ds);
      vec3 integ = (luminance - luminance * stepTrans) / max(sigmaT, 1e-5);
      scattered += transmittance * integ;
      float stepAlpha = transmittance * (1.0 - stepTrans);
      weightedDist += t * stepAlpha;
      distWeight += stepAlpha;
      transmittance *= stepTrans;
      if (transmittance < 0.015) break;
    }
    t += ds;
  }

  ${a6}

  float opacity = clamp(1.0 - transmittance, 0.0, 1.0);
  ${a7}

  o_color = vec4(max(vec3(0.0), scattered), opacity);
}
`;
