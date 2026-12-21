// GLSL ES sources for `UnderwaterBiome.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const UNDERWATER_POST_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.underwater.post — Beer-Lambert, Snell's window, volumetric sunbeams, split lens & dive shock.
in vec3 a_position;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_position.xy, 0.0, 1.0);
}
`;

export const UNDERWATER_POST_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.underwater.post — Beer-Lambert, Snell's window, volumetric sunbeams, split lens & dive shock.
in vec2 v_uv;
out vec4 o_color;

uniform highp sampler2D u_sceneColor;
uniform highp sampler2D u_sceneDepth;
uniform vec3 u_cameraPosition;
uniform vec3 u_cameraForward;
uniform vec3 u_cameraRight;
uniform vec3 u_cameraUp;
uniform vec4 u_cameraProjParams;  // [tanHalfFovX, tanHalfFovY, near, far]
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyZenithColor;
uniform vec3 u_skyHorizonColor;
uniform vec3 u_absorption;
uniform vec3 u_scatterColor;
uniform vec4 u_waterlineParams;   // [waterHeight, submersionFraction, waterlineScreenY, meniscusWidth]
uniform vec4 u_underwaterFlags;   // [snellsWindowEnabled, splitLensEnabled, godRayStrength, causticStrength]
uniform vec4 u_causticParams;     // [dispersion, volumetricPlaneDepth, turbidity, clarity]
uniform vec4 u_diveShock;         // [contrastDip, radialBloomGlow, chromaticSplit, bubbleBurstIntensity]
uniform float u_time;

vec3 a3dUnderwaterWaveNormal(vec2 xz, float t) {
  float dx = 0.09 * cos(xz.x * 1.15 + xz.y * 0.65 + t * 1.8)
           - 0.06 * sin(xz.x * 2.4 - xz.y * 1.9 - t * 2.3);
  float dz = 0.08 * cos(xz.y * 1.3 - xz.x * 0.55 - t * 1.5)
           + 0.05 * sin(xz.x * 2.1 + xz.y * 2.6 + t * 2.7);
  return normalize(vec3(-dx, 1.0, -dz));
}

float a3dCausticPattern(vec2 p, float t) {
  float a = cos(p.x * 2.1 + p.y * 1.45 + t * 1.35);
  float b = cos(-p.x * 1.7 + p.y * 2.35 - t * 1.12);
  float c = cos((p.x + p.y) * 3.4 - t * 1.85);
  float d = cos((p.x - p.y) * 2.9 + t * 1.62);
  float curv = 0.34 * a + 0.31 * b + 0.21 * c + 0.14 * d;
  float focus = 1.0 / max(0.28, 1.0 - 0.62 * curv);
  return pow(max(0.0, focus - 0.72), 1.65);
}

vec3 a3dChromaticCaustics(vec3 worldPos, float waterH, vec3 sunDir, float t, float dispersion) {
  float depth = waterH - worldPos.y;
  if (depth <= 0.0 || sunDir.y <= 0.02) return vec3(0.0);
  float fade = exp(-depth * 0.14) * smoothstep(0.0, 0.25, depth) * sunDir.y;
  vec3 iors = vec3(1.333) + vec3(-0.002, 0.0, 0.005) * dispersion;
  vec3 outC = vec3(0.0);
  float sinAir = sqrt(max(0.0, 1.0 - sunDir.y * sunDir.y));
  for (int ch = 0; ch < 3; ch++) {
    float ior = ch == 0 ? iors.x : (ch == 1 ? iors.y : iors.z);
    float sinW = sinAir / ior;
    float cosW = sqrt(max(0.05, 1.0 - sinW * sinW));
    vec2 s = (worldPos.xz + (sunDir.xz / ior) * (depth / cosW)) / 2.4;
    float val = a3dCausticPattern(s, t) * fade;
    if (ch == 0) outC.r = val;
    else if (ch == 1) outC.g = val;
    else outC.b = val;
  }
  return outC;
}

float a3dLinearizeDepth(float rawDepth, float nearP, float farP) {
  float z = rawDepth * 2.0 - 1.0;
  return (2.0 * nearP * farP) / max(1e-4, farP + nearP - z * (farP - nearP));
}

void main() {
  float waterH = u_waterlineParams.x;
  float submersion = clamp(u_waterlineParams.y, 0.0, 1.0);
  float lineY = u_waterlineParams.z;
  float meniscusWidth = max(u_waterlineParams.w, 0.004);
  bool splitEnabled = u_underwaterFlags.y > 0.5 && submersion > 0.01 && submersion < 0.99;

  float centeredU = v_uv.x - 0.5;
  float meniscusRipple = splitEnabled
    ? (0.0045 * sin(centeredU * 14.0 + u_time * 2.8) + 0.0022 * cos(centeredU * 27.0 - u_time * 4.1))
    : 0.0;
  float distToLine = v_uv.y - (lineY + meniscusRipple);
  float halfBand = meniscusWidth * 0.5;
  float submergedMask = splitEnabled
    ? (1.0 - smoothstep(-halfBand, halfBand, distToLine))
    : step(0.5, submersion);
  float meniscusBand = splitEnabled
    ? exp(-pow(distToLine / max(halfBand, 1e-4), 2.0) * 1.45)
    : 0.0;

  vec2 uv = v_uv;
  if (splitEnabled) {
    uv.y = clamp(uv.y - sign(distToLine) * meniscusBand * meniscusWidth * 0.65, 0.0, 1.0);
  }

  // Dive-entry chromatic split + subtle underwater wave refraction
  vec2 radial = uv - vec2(0.5);
  float radialDist = length(radial);
  vec2 waveOff = vec2(sin(uv.y * 36.0 + u_time * 1.8), cos(uv.x * 32.0 - u_time * 1.5)) * 0.0028 * submergedMask;
  float chroma = u_diveShock.z * radialDist * submergedMask;
  vec2 rUv = clamp(uv + waveOff + radial * chroma, vec2(0.0), vec2(1.0));
  vec2 gUv = clamp(uv + waveOff, vec2(0.0), vec2(1.0));
  vec2 bUv = clamp(uv + waveOff - radial * chroma, vec2(0.0), vec2(1.0));
  vec3 sceneCol = vec3(
    textureLod(u_sceneColor, rUv, 0.0).r,
    textureLod(u_sceneColor, gUv, 0.0).g,
    textureLod(u_sceneColor, bUv, 0.0).b
  );
  float rawDepth = textureLod(u_sceneDepth, gUv, 0.0).r;
  float linearDepth = a3dLinearizeDepth(rawDepth, u_cameraProjParams.z, u_cameraProjParams.w);

  // Reconstruct world-space view ray
  vec2 ndc = uv * 2.0 - vec2(1.0);
  vec3 rayDir = normalize(
    u_cameraForward
    + u_cameraRight * (ndc.x * u_cameraProjParams.x)
    + u_cameraUp * (ndc.y * u_cameraProjParams.y)
  );
  vec3 worldPos = u_cameraPosition + rayDir * linearDepth;
  vec3 sunDir = normalize(u_sunDirection);

  float turbidity = clamp(u_causticParams.z, 0.0, 1.0);
  float clarity = max(u_causticParams.w, 0.15);
  vec3 effAbs = (max(u_absorption, vec3(0.0)) + vec3(0.45, 0.85, 1.10) * turbidity) / clarity;
  vec3 transmittance = exp(-effAbs * min(linearDepth, 400.0));

  // Chromatic differential-area seabed caustics
  vec3 seabedCaustics = a3dChromaticCaustics(worldPos, waterH, sunDir, u_time, u_causticParams.x);
  vec3 underwaterCol = sceneCol + seabedCaustics * u_sunColor * u_underwaterFlags.w * 0.85;

  // Beer-Lambert RGB depth absorption toward deep underwater in-scatter
  vec3 deepScatter = u_scatterColor * (0.28 + 0.72 * max(sunDir.y, 0.05));
  underwaterCol = underwaterCol * transmittance + deepScatter * (vec3(1.0) - transmittance);

  // Wave-broken Snell's window (~48.6° half-angle / ~97.2° critical TIR cone)
  if (u_underwaterFlags.x > 0.5 && rayDir.y > 0.01 && u_cameraPosition.y < waterH) {
    float tSurf = (waterH - u_cameraPosition.y) / max(rayDir.y, 0.01);
    if (tSurf > 0.0 && tSurf < linearDepth) {
      vec3 hitPos = u_cameraPosition + rayDir * tSurf;
      vec3 wNorm = a3dUnderwaterWaveNormal(hitPos.xz, u_time);
      float cosI = clamp(dot(rayDir, wNorm), 0.0, 1.0);
      float sinT2 = (1.333 * 1.333) * max(0.0, 1.0 - cosI * cosI);
      vec3 surfTrans = exp(-effAbs * min(tSurf, 400.0));
      if (sinT2 < 1.0) {
        float cosT = sqrt(max(0.0, 1.0 - sinT2));
        float rs = (1.333 * cosI - cosT) / max(1e-4, 1.333 * cosI + cosT);
        float rp = (1.333 * cosT - cosI) / max(1e-4, 1.333 * cosT + cosI);
        float fresnel = clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
        vec3 skyGrad = mix(u_skyHorizonColor, u_skyZenithColor, clamp(cosT, 0.0, 1.0));
        float sunDisc = pow(max(dot(rayDir, sunDir), 0.0), 48.0);
        vec3 snellSky = (skyGrad + u_sunColor * sunDisc * 1.8) * (1.0 - fresnel);
        vec3 tirMirror = deepScatter * 1.15 * fresnel;
        underwaterCol = mix(deepScatter, snellSky + tirMirror, surfTrans);
      } else {
        // Total internal reflection outside the 48.6° critical half-angle cone
        underwaterCol = mix(underwaterCol, deepScatter * 0.88, surfTrans * 0.72);
      }
    }
  }

  // GPU-Gems Ch. 2 view-ray projected volumetric underwater sunbeams & caustics
  float godRayStrength = max(u_underwaterFlags.z, 0.0);
  if (godRayStrength > 0.001 && sunDir.y > 0.02) {
    float marchDist = min(linearDepth, max(u_causticParams.y, 4.0));
    float dt = marchDist / 12.0;
    float cosTheta = clamp(dot(rayDir, sunDir), -1.0, 1.0);
    float g = 0.65;
    float phase = (1.0 - g * g) / (12.56637 * pow(max(0.05, 1.0 + g * g - 2.0 * g * cosTheta), 1.5));
    vec3 shafts = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float s = (float(i) + 0.5) * dt;
      vec3 sp = u_cameraPosition + rayDir * s;
      if (sp.y < waterH) {
        float d = waterH - sp.y;
        vec3 att = exp(-effAbs * (s + d / max(sunDir.y, 0.15)));
        vec2 cUv = (sp.xz + sunDir.xz * (d / max(sunDir.y, 0.15))) / 3.2;
        float beam = a3dCausticPattern(cUv, u_time);
        shafts += att * beam * dt;
      }
    }
    underwaterCol += shafts * u_sunColor * godRayStrength * (0.35 + 1.45 * phase);
  }

  // Dive-entry lens shock: contrast dip, radial bloom glow & separating bubble burst ring
  float contrastDip = clamp(u_diveShock.x, 0.0, 0.55);
  float radialBloom = max(u_diveShock.y, 0.0);
  float bubbleBurst = clamp(u_diveShock.w, 0.0, 1.0);
  if (contrastDip > 0.001 || radialBloom > 0.001 || bubbleBurst > 0.001) {
    vec3 luma = vec3(dot(underwaterCol, vec3(0.2126, 0.7152, 0.0722)));
    underwaterCol = mix(underwaterCol, luma * 0.78 + deepScatter * 0.22, contrastDip);
    float bloomMask = exp(-radialDist * 2.6) * radialBloom;
    underwaterCol += (u_sunColor * 0.35 + u_scatterColor * 0.65) * bloomMask * 0.45;
    float bubbleRing = smoothstep(0.18, 0.46, radialDist) * (1.0 - smoothstep(0.46, 0.74, radialDist));
    float sparkle = pow(0.5 + 0.5 * sin(uv.x * 90.0 + u_time * 9.0) * cos(uv.y * 84.0 - u_time * 11.0), 4.0);
    underwaterCol += vec3(0.82, 0.95, 1.0) * bubbleRing * sparkle * bubbleBurst * 0.65;
  }

  vec3 finalCol = mix(sceneCol, underwaterCol, submergedMask);
  // Half-submerged meniscus refracting edge highlight
  finalCol = mix(finalCol, mix(u_skyHorizonColor, vec3(0.88, 0.98, 1.0), 0.55), meniscusBand * 0.55);
  o_color = vec4(finalCol, 1.0);
}
`;

export const UNDERWATER_KELP_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.underwater.kelp — current-swaying underwater kelp canopy.
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;
in vec4 a_kelpMeta; // [heightFactor01, strandPhase, stiffness, frondMask]

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform vec4 u_currentParams; // [currentX, currentZ, swayAmplitude, waterHeight]
uniform float u_time;

out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
out float v_height01;

void main() {
  float h01 = clamp(a_kelpMeta.x, 0.0, 1.0);
  float phase = a_kelpMeta.y;
  float stiff = max(a_kelpMeta.z, 0.25);
  float bend = h01 * h01 * (u_currentParams.z / stiff);
  float waveA = sin(u_time * 1.45 + phase + h01 * 3.8);
  float waveB = cos(u_time * 2.15 - phase * 1.3 + h01 * 6.2);

  vec3 localPos = a_position;
  localPos.x += (u_currentParams.x * 0.65 + waveA * 0.72 + waveB * 0.24) * bend;
  localPos.z += (u_currentParams.y * 0.65 + waveB * 0.65 - waveA * 0.22) * bend;
  localPos.y -= 0.14 * bend * (waveA * waveA);

  vec4 world4 = u_modelMatrix * vec4(localPos, 1.0);
  v_worldPos = world4.xyz;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  v_height01 = h01;
  gl_Position = u_viewProjection * world4;
}
`;

export const UNDERWATER_KELP_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.underwater.kelp — backlit subsurface kelp canopy + Beer-Lambert extinction.
in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
in float v_height01;
out vec4 o_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_absorption;
uniform vec3 u_scatterColor;
uniform vec3 u_kelpColorBase;
uniform vec3 u_kelpColorTip;
uniform vec4 u_currentParams;
uniform float u_time;

void main() {
  vec3 N = normalize(gl_FrontFacing ? v_normal : -v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  float ndl = max(dot(N, L), 0.0);
  float sss = pow(max(dot(-L, V), 0.0), 3.0) * (0.45 + 0.55 * v_height01);
  vec3 albedo = mix(u_kelpColorBase, u_kelpColorTip, smoothstep(0.15, 0.95, v_height01));
  float vein = 0.9 + 0.1 * sin(v_uv.y * 28.0 + u_time * 0.5);
  vec3 lit = albedo * vein * (u_scatterColor * 0.45 + u_sunColor * (0.38 + 0.62 * ndl + sss * 0.7));

  float dist = length(u_cameraPosition - v_worldPos);
  float depth = max(0.0, u_currentParams.w - v_worldPos.y);
  vec3 T = exp(-max(u_absorption, vec3(0.0)) * (dist + depth * 0.45));
  vec3 col = mix(u_scatterColor * 0.45, lit, T);
  o_color = vec4(col, 1.0);
}
`;
