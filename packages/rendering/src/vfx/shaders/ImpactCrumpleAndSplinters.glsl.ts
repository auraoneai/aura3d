// GLSL ES sources for `ImpactCrumpleAndSplinters.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

/**
 * WebGL2 GLSL ES 3.00 vertex shader parity twin for radial-crease impact crumple.
 */
export const IMPACT_CRUMPLE_GLSL_VERT = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;

uniform mat4 uModelMatrix;
uniform mat4 uViewProjectionMatrix;
uniform vec4 uImpactCentersRadius[8];
uniform vec4 uImpactDirDepth[8];
uniform vec4 uCrumpleParams; // x: stiffness, y: creaseSharpness, z: maxDepth, w: paintScratchAmount
uniform int uImpactCount;

out vec3 vWorldNormal;
out float vScratchMask;
out float vCreaseFactor;

float auraCrumpleHash(vec3 p) {
  return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}

void main() {
  float creaseSharpness = uCrumpleParams.y;
  float maxDepth = uCrumpleParams.z;
  float scratchWeight = uCrumpleParams.w;

  vec3 totalDisp = vec3(0.0);
  float scratch = 0.0;
  float creaseAcc = 0.0;
  int count = min(uImpactCount, 8);

  for (int i = 0; i < 8; i++) {
    if (i >= count) break;
    vec4 centerRad = uImpactCentersRadius[i];
    vec4 dirDepth = uImpactDirDepth[i];
    float radius = max(centerRad.w, 1e-4);
    vec3 offset = aPosition - centerRad.xyz;
    float dist = length(offset);
    float u = dist / radius;

    if (u < 1.35) {
      float falloff = (u < 1.0) ? ((1.0 - u) * (1.0 - u) * (1.0 + 2.0 * u)) : 0.0;
      float rimT = clamp((u - 0.72) / 0.50, 0.0, 1.0);
      float buckle = -0.14 * creaseSharpness * sin(rimT * 3.14159265);

      vec3 dir = normalize(dirDepth.xyz + vec3(1e-6, 0.0, 0.0));
      vec3 refAxis = abs(dir.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
      vec3 t1 = normalize(cross(dir, refAxis));
      vec3 t2 = cross(dir, t1);
      float angle = atan(dot(offset, t2), dot(offset, t1));
      float foldWave = abs(sin(angle * 3.0 + auraCrumpleHash(centerRad.xyz) * 6.2831853));
      float creaseMod = 1.0 + creaseSharpness * 0.32 * foldWave * (1.0 - abs(u - 0.5));

      float mag = dirDepth.w * (falloff * creaseMod + buckle);
      totalDisp += dir * mag;

      float localScratch = clamp((abs(mag) / max(maxDepth, 1e-4)) * (0.65 + 0.85 * creaseSharpness * foldWave) * scratchWeight, 0.0, 1.0);
      scratch = max(scratch, localScratch);
      creaseAcc = max(creaseAcc, clamp(foldWave * (1.0 - min(u, 1.0)) * creaseSharpness, 0.0, 1.0));
    }
  }

  float dispLen = length(totalDisp);
  if (dispLen > maxDepth) {
    totalDisp *= (maxDepth / dispLen);
  }

  vec3 deformedPos = aPosition + totalDisp;
  vec3 deformedNormal = normalize(aNormal - normalize(totalDisp + vec3(0.0, 1e-5, 0.0)) * (creaseAcc * 0.35));
  vWorldNormal = normalize(mat3(uModelMatrix) * deformedNormal);
  vScratchMask = scratch;
  vCreaseFactor = creaseAcc;
  gl_Position = uViewProjectionMatrix * uModelMatrix * vec4(deformedPos, 1.0);
}
`;

/**
 * WebGL2 GLSL ES 3.00 fragment shader parity twin for paint-scratch / bare-metal exposure.
 */
export const IMPACT_CRUMPLE_GLSL_FRAG = /* glsl */ `#version 300 es
precision highp float;

in vec3 vWorldNormal;
in float vScratchMask;
in float vCreaseFactor;

uniform vec3 uBaseColor;
uniform float uBaseRoughness;
uniform float uBaseMetallic;
uniform vec3 uLightDir;

out vec4 fragColor;

void main() {
  vec3 bareMetalColor = vec3(0.76, 0.78, 0.81);
  vec3 primerColor = vec3(0.36, 0.38, 0.41);
  float primerMask = smoothstep(0.18, 0.55, vScratchMask);
  float steelMask = smoothstep(0.50, 0.88, vScratchMask);

  vec3 col = mix(uBaseColor, primerColor, primerMask * 0.75);
  col = mix(col, bareMetalColor, steelMask);
  col *= (1.0 - vCreaseFactor * 0.18);

  float rough = clamp(mix(uBaseRoughness, 0.32, steelMask) + primerMask * 0.14 * (1.0 - steelMask), 0.04, 1.0);
  float metal = clamp(mix(uBaseMetallic, 0.94, steelMask), 0.0, 1.0);

  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uLightDir);
  float ndl = max(dot(N, L), 0.0);
  vec3 lit = col * (0.22 + 0.78 * ndl) + vec3(metal * pow(ndl, mix(48.0, 8.0, rough)) * 0.45);
  fragColor = vec4(lit, 1.0);
}
`;
