// GLSL ES sources for `WavefrontContactShadows.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const WAVEFRONT_CONTACT_SHADOWS_GLSL = /* glsl */ `#version 300 es
precision highp float;

// Aura3D 6.4.0 — WebGL2 12–16-Tap Interleaved-Gradient-Noise Contact Shadows
// + Umbra-Safe Sub-Texel Masking + Receiver-Plane Slope-Corrected PCSS (onPlane)
// + Optional Joint Horizon-Integrated Colored Near-Field Indirect Bounce MRT (GLSL ES 3.00)

uniform vec4 u_wcsParamsA;   // x = maxDistance, y = thickness, z = samples (12..16), w = intensity
uniform vec4 u_wcsParamsB;   // x = umbraThreshold, y = lightSize, z = blockerSamples, w = filterSamples
uniform vec4 u_wcsFlags;     // x = receiverPlaneBias, y = nearFieldBounce, z = bounceIntensity, w = mode
uniform vec4 u_wcsLightDir;  // xyz = screen-projected light ray direction (uv.x, uv.y, linearDepthDelta)

uniform sampler2D u_depthLinear;
uniform sampler2D u_shadowMask;
uniform sampler2D u_sceneColor;

in vec2 v_uv;
layout(location = 0) out vec4 outContactShadow;
layout(location = 1) out vec4 outNearFieldBounce;

float wcsInterleavedGradientNoise(vec2 px) {
  return fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y));
}

float wcsUmbraSafeMask(float shadowVis, float threshold) {
  if (shadowVis <= threshold) return 0.0;
  return smoothstep(threshold, threshold + 0.15, shadowVis);
}

vec2 wcsReceiverPlaneGradient(vec3 shadowCoord) {
  vec3 ddxC = dFdx(shadowCoord);
  vec3 ddyC = dFdy(shadowCoord);
  float det = ddxC.x * ddyC.y - ddxC.y * ddyC.x;
  if (abs(det) <= 1e-10) return vec2(0.0);
  float invDet = 1.0 / det;
  vec2 grad = vec2(
    (ddyC.y * ddxC.z - ddxC.y * ddyC.z) * invDet,
    (-ddyC.x * ddxC.z + ddxC.x * ddyC.z) * invDet
  );
  return clamp(grad, vec2(-2.0), vec2(2.0));
}

float wcsOnPlaneDepth(float centerZ, vec2 offsetUv, vec2 grad) {
  return centerZ + dot(offsetUv, grad);
}

void main() {
  float baseDepth = texture(u_depthLinear, v_uv).r;
  float shadowVis = texture(u_shadowMask, v_uv).r;
  float umbraMask = wcsUmbraSafeMask(shadowVis, u_wcsParamsB.x);

  if (umbraMask <= 0.0 || baseDepth <= 1e-4 || baseDepth >= 1e30) {
    outContactShadow = vec4(shadowVis, 0.0, umbraMask, 1.0);
    outNearFieldBounce = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float jitter = wcsInterleavedGradientNoise(gl_FragCoord.xy);
  int taps = clamp(int(u_wcsParamsA.z + 0.5), 4, 24);
  float thickness = max(u_wcsParamsA.y, 1e-4);
  float selfBias = max(0.0015, thickness * 0.08);
  vec2 rayUv = u_wcsLightDir.xy * (u_wcsParamsA.x / max(baseDepth, 0.1));
  float rayDz = u_wcsLightDir.z * u_wcsParamsA.x;

  float maxOcc = 0.0;
  for (int i = 0; i < 24; ++i) {
    if (i >= taps) break;
    float t = (float(i) + jitter) / float(taps);
    vec2 suv = v_uv + rayUv * t;
    if (any(lessThan(suv, vec2(0.0))) || any(greaterThanEqual(suv, vec2(1.0)))) break;
    float sd = texture(u_depthLinear, suv).r;
    float rayDepth = baseDepth + rayDz * t;
    float diff = rayDepth - sd;
    if (diff > selfBias && diff < thickness) {
      float tf = 1.0 - clamp((diff - selfBias) / max(thickness - selfBias, 1e-5), 0.0, 1.0);
      float df = 1.0 - t * t;
      maxOcc = max(maxOcc, clamp(0.35 + 0.65 * tf, 0.0, 1.0) * df);
      if (maxOcc >= 0.99) break;
    }
  }

  float combined = clamp(shadowVis * (1.0 - maxOcc * u_wcsParamsA.w * umbraMask), 0.0, 1.0);
  outContactShadow = vec4(combined, maxOcc, umbraMask, 1.0);

  vec3 bounce = vec3(0.0);
  float aoOcc = 0.0;
  if (u_wcsFlags.y > 0.5) {
    for (int d = 0; d < 6; ++d) {
      float ang = float(d) * 1.0471975512 + jitter * 1.0471975512;
      vec2 dir2 = vec2(cos(ang), sin(ang));
      float maxH = 0.0;
      for (int s = 1; s <= 4; ++s) {
        float frac = float(s) * 0.25;
        vec2 buv = clamp(v_uv + dir2 * (0.035 * frac), vec2(0.0), vec2(0.9999));
        float bd = texture(u_depthLinear, buv).r;
        float dz = baseDepth - bd;
        if (dz > 0.002 && dz < thickness * 8.0) {
          float h = clamp(dz / sqrt(dz * dz + pow(0.035 * frac * baseDepth, 2.0)), 0.0, 1.0);
          if (h > maxH) {
            float dh = h - maxH;
            maxH = h;
            bounce += max(texture(u_sceneColor, buv).rgb, vec3(0.0)) * (dh * u_wcsFlags.z);
          }
        }
      }
      aoOcc += maxH;
    }
  }
  outNearFieldBounce = vec4(bounce / 6.0, clamp(1.0 - aoOcc / 6.0, 0.0, 1.0));
}
`;
