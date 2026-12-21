// GLSL ES sources for `OceanFftCompute.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const OCEAN_FFT_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.ocean.fft — multi-cascade FFT ocean surface + shore breaker curl.
in vec3 a_position;
in float a_waterDepth;

uniform mat4 u_viewProjection;
uniform vec3 u_worldOffset;
uniform vec4 u_cascadeLengths; // [L0, L1, L2, L3]
uniform vec4 u_oceanParams;    // [waterHeight, cascadeCount, choppiness, useSierraFallback]
uniform vec4 u_shoreParams;    // [breakDepth, barrelCurl, swashEnabled, breakwaterSprayEnabled]
uniform highp sampler2D u_displacementMap0;
uniform float u_time;

out vec3 v_worldPos;
out vec2 v_worldXZ;
out float v_waterDepth;
out float v_jacobian;
out float v_plunge;

void main() {
  vec2 xz = a_position.xz + u_worldOffset.xz;
  float L0 = max(u_cascadeLengths.x, 1.0);
  float L1 = max(u_cascadeLengths.y, 1.0);
  vec4 disp0 = textureLod(u_displacementMap0, xz / L0, 0.0);
  vec4 disp1 = u_oceanParams.y > 1.5
    ? textureLod(u_displacementMap0, xz / L1 + vec2(0.17, 0.31), 0.0) * 0.45
    : vec4(0.0, 0.0, 0.0, 1.0);

  vec3 totalDisp = disp0.xyz + disp1.xyz;
  float jac = min(disp0.w, disp1.w);

  // Graceful Sierra analytical fallback path when FFT maps are unbound on WebGL2
  if (u_oceanParams.w > 0.5) {
    float w1 = sin(xz.x * 0.24 + xz.y * 0.19 + u_time * 1.45);
    float w2 = cos(xz.x * 0.52 - xz.y * 0.44 - u_time * 2.05);
    totalDisp = vec3(w1 * 0.18 * u_oceanParams.z, (w1 * 0.32 + w2 * 0.14), w2 * 0.16 * u_oceanParams.z);
    jac = 1.0 - 0.35 * abs(w1);
  }

  // Plunging curling shore breaker modulation
  float breakDepth = max(u_shoreParams.x, 0.25);
  float energyFade = 1.0 - smoothstep(breakDepth * 1.15, breakDepth * 3.2, a_waterDepth);
  float wavePhase = xz.y * 0.48 - u_time * 0.87;
  float crest = 0.5 + 0.5 * cos(wavePhase);
  float breakBand = smoothstep(0.08 * breakDepth, 0.45 * breakDepth, a_waterDepth)
                  * (1.0 - smoothstep(0.85 * breakDepth, 1.55 * breakDepth, a_waterDepth));
  float plunge = clamp(breakBand * pow(crest, 1.5) * energyFade, 0.0, 1.0);
  totalDisp.z += plunge * u_shoreParams.y * min(a_waterDepth * 0.65, breakDepth * 0.6);
  totalDisp.y += energyFade * (0.24 * a_waterDepth * crest + 0.42 * plunge * u_shoreParams.y);

  vec3 wp = vec3(xz.x + totalDisp.x, u_oceanParams.x + totalDisp.y, xz.y + totalDisp.z);
  v_worldPos = wp;
  v_worldXZ = xz;
  v_waterDepth = a_waterDepth;
  v_jacobian = jac;
  v_plunge = plunge;
  gl_Position = u_viewProjection * vec4(wp, 1.0);
}
`;

export const OCEAN_FFT_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.ocean.fft — multi-cascade FFT normal, Jacobian whitecaps, swash & breakwater spray foam.
in vec3 v_worldPos;
in vec2 v_worldXZ;
in float v_waterDepth;
in float v_jacobian;
in float v_plunge;
out vec4 o_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyZenithColor;
uniform vec3 u_skyHorizonColor;
uniform vec3 u_deepColor;
uniform vec3 u_scatterColor;
uniform vec3 u_absorption;
uniform vec4 u_cascadeLengths;
uniform vec4 u_oceanParams;
uniform vec4 u_shoreParams;
uniform highp sampler2D u_normalFoamMap0;
uniform float u_time;

void main() {
  float L0 = max(u_cascadeLengths.x, 1.0);
  float L1 = max(u_cascadeLengths.y, 1.0);
  vec4 nf0 = textureLod(u_normalFoamMap0, v_worldXZ / L0, 0.0);
  vec4 nf1 = u_oceanParams.y > 1.5
    ? textureLod(u_normalFoamMap0, v_worldXZ / L1 + vec2(0.17, 0.31), 0.0)
    : vec4(0.0, 1.0, 0.0, 0.0);

  vec3 N = normalize(nf0.xyz + vec3(nf1.x, 0.0, nf1.z) * 0.55);
  if (u_oceanParams.w > 0.5) {
    float sx = 0.09 * cos(v_worldXZ.x * 0.24 + v_worldXZ.y * 0.19 + u_time * 1.45);
    float sz = -0.07 * sin(v_worldXZ.x * 0.52 - v_worldXZ.y * 0.44 - u_time * 2.05);
    N = normalize(vec3(-sx, 1.0, -sz));
  }

  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  vec3 H = normalize(L + V);
  float ndv = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  vec3 R = reflect(-V, N);
  vec3 skyRefl = mix(u_skyHorizonColor, u_skyZenithColor, clamp(R.y * 1.5, 0.0, 1.0));
  vec3 T = exp(-max(u_absorption, vec3(0.0)) * max(v_waterDepth, 0.0));
  vec3 body = mix(u_deepColor, u_scatterColor, T.g * 0.65 + 0.18);
  float sss = pow(max(dot(V, -L + N * 0.45), 0.0), 4.0) * (0.25 + 0.75 * v_plunge);
  body += u_scatterColor * u_sunColor * sss * 0.65;

  float spec = pow(max(dot(N, H), 0.0), 220.0) * 1.85;
  vec3 col = mix(body, skyRefl, fresnel) + u_sunColor * spec;

  // Jacobian whitecaps + plunging barrel tube foam + beach swash run-up foam
  float whitecap = clamp(max(nf0.w, nf1.w) + max(0.0, 0.55 - v_jacobian) * 0.9, 0.0, 1.0);
  float swashZone = (1.0 - smoothstep(0.05, max(0.45, u_shoreParams.x * 0.32), v_waterDepth)) * u_shoreParams.z;
  float swashWave = 0.55 + 0.45 * sin(u_time * 0.9 - v_worldXZ.y * 0.9);
  float sprayLift = u_shoreParams.w * v_plunge * 0.45;
  float foamMask = clamp(max(whitecap, max(v_plunge * 0.95, swashZone * swashWave)) + sprayLift, 0.0, 1.0);
  vec3 foamColor = vec3(0.94, 0.97, 1.0) * (u_skyHorizonColor * 0.45 + u_sunColor * 0.65);
  col = mix(col, foamColor, foamMask);

  o_color = vec4(col, 1.0);
}
`;

export const INTERACTIVE_TANK_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.water.interactiveTank — 2D wave-equation heightfield surface + refractive floor caustics.
in vec3 a_position;
in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform vec4 u_tankParams; // [worldSize, floorDepth, heightScale, causticStrength]
uniform highp sampler2D u_rippleField;

out vec3 v_worldPos;
out vec2 v_uv;
out float v_height;

void main() {
  float h = (textureLod(u_rippleField, a_uv, 0.0).r - 0.5) * 2.0 * u_tankParams.z;
  vec3 displaced = vec3(a_position.x, a_position.y + h, a_position.z);
  vec4 world4 = u_modelMatrix * vec4(displaced, 1.0);
  v_worldPos = world4.xyz;
  v_uv = a_uv;
  v_height = h;
  gl_Position = u_viewProjection * world4;
}
`;

export const INTERACTIVE_TANK_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.water.interactiveTank — refractive floor caustics + Fresnel reflection.
in vec3 v_worldPos;
in vec2 v_uv;
in float v_height;
out vec4 o_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_shallowColor;
uniform vec3 u_deepColor;
uniform vec3 u_absorption;
uniform vec4 u_tankParams;
uniform highp sampler2D u_rippleField;
uniform float u_time;

void main() {
  vec4 sampleData = textureLod(u_rippleField, v_uv, 0.0);
  vec2 grad = (sampleData.gb - vec2(0.5)) * 2.0;
  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  vec3 H = normalize(L + V);

  float depth = max(0.05, u_tankParams.y + v_height);
  vec3 T = exp(-max(u_absorption, vec3(0.0)) * depth);

  // Chromatic refractive floor caustic projection through water-air Snell ratio (1 / 1.333)
  vec2 refrOffset = -grad * depth * (1.0 - 1.0 / 1.333) / max(u_tankParams.x, 0.25);
  float cR = textureLod(u_rippleField, clamp(v_uv + refrOffset * 0.96, vec2(0.0), vec2(1.0)), 0.0).a / 0.35;
  float cG = textureLod(u_rippleField, clamp(v_uv + refrOffset * 1.00, vec2(0.0), vec2(1.0)), 0.0).a / 0.35;
  float cB = textureLod(u_rippleField, clamp(v_uv + refrOffset * 1.05, vec2(0.0), vec2(1.0)), 0.0).a / 0.35;
  vec3 caustics = vec3(cR, cG, cB) * u_tankParams.w * max(L.y, 0.1);

  float ndv = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 floorCol = u_shallowColor * (0.65 + 0.55 * caustics);
  vec3 refracted = mix(u_deepColor, floorCol, T);
  vec3 reflected = mix(u_shallowColor * 0.85, vec3(0.82, 0.92, 1.0), clamp(N.y, 0.0, 1.0));
  float spec = pow(max(dot(N, H), 0.0), 160.0) * 1.65;
  float shimmer = 0.97 + 0.03 * sin(u_time * 3.0 + v_uv.x * 18.0);
  vec3 col = mix(refracted, reflected, fresnel) * shimmer + u_sunColor * spec;
  o_color = vec4(col, 0.96);
}
`;
