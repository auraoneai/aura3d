// GLSL ES sources for `StylizedWaterShader.ts`, kept under a `shaders/` directory (arch-gates glsl-location).

export const STYLIZED_WATER_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.water.stylized — anime/cel Uber stylized water surface.
in vec3 a_position;
in float a_shoreDepth;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform vec4 u_stylizedParams2; // [celEdgeSharpness, waveScale, waterHeight, pad]
uniform float u_time;

out vec3 v_worldPos;
out vec2 v_xz;
out float v_shoreDepth;
out vec3 v_normal;

void main() {
  vec4 baseWorld = u_modelMatrix * vec4(a_position, 1.0);
  vec2 xz = baseWorld.xz;
  float amp = max(u_stylizedParams2.y, 0.0) * 0.14;
  float w1 = sin(xz.x * 0.85 + xz.y * 0.45 + u_time * 1.9);
  float w2 = cos(xz.x * 0.55 - xz.y * 0.95 - u_time * 1.5);
  float dispY = (w1 * 0.65 + w2 * 0.35) * amp;
  float dhdx = (0.85 * 0.65 * cos(xz.x * 0.85 + xz.y * 0.45 + u_time * 1.9)
              - 0.55 * 0.35 * sin(xz.x * 0.55 - xz.y * 0.95 - u_time * 1.5)) * amp;
  float dhdz = (0.45 * 0.65 * cos(xz.x * 0.85 + xz.y * 0.45 + u_time * 1.9)
              + 0.95 * 0.35 * sin(xz.x * 0.55 - xz.y * 0.95 - u_time * 1.5)) * amp;

  vec3 wp = vec3(baseWorld.x, baseWorld.y + u_stylizedParams2.z + dispY, baseWorld.z);
  v_worldPos = wp;
  v_xz = xz;
  v_shoreDepth = a_shoreDepth;
  v_normal = normalize(vec3(-dhdx, 1.0, -dhdz));
  gl_Position = u_viewProjection * vec4(wp, 1.0);
}
`;

export const STYLIZED_WATER_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.water.stylized — shore foam rings, crisp specular shapes, quantized depth bands & parallax caustics.
in vec3 v_worldPos;
in vec2 v_xz;
in float v_shoreDepth;
in vec3 v_normal;
out vec4 o_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_shallowColor;
uniform vec3 u_midColor;
uniform vec3 u_deepColor;
uniform vec3 u_foamColor;
uniform vec4 u_stylizedParams0; // [depthBands, maxDepthMeters, shoreFoamRings, shoreFoamWidth]
uniform vec4 u_stylizedParams1; // [specularShapeIndex, specularThreshold, parallaxCausticLayers, causticStrength]
uniform vec4 u_stylizedParams2; // [celEdgeSharpness, waveScale, waterHeight, pad]
uniform float u_time;

vec2 a3dStyleHash2(vec2 p) {
  vec2 q = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(q) * 43758.5453);
}

float a3dStyleVoronoiEdge(vec2 p, float t) {
  vec2 ip = floor(p);
  vec2 fp = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 rnd = a3dStyleHash2(ip + g);
      vec2 cellPt = g + 0.5 + 0.42 * sin(t * 1.2 + rnd * 6.2831853);
      float d = length(cellPt - fp);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return 1.0 - smoothstep(0.02, 0.14, d2 - d1);
}

float a3dStyleSpecularShape(vec2 cellUv, float shapeIdx) {
  vec2 p = abs(cellUv - vec2(0.5)) * 2.0;
  if (shapeIdx < 0.5) {
    // Diamond sparkle
    return 1.0 - smoothstep(0.55, 0.65, p.x + p.y);
  } else if (shapeIdx < 1.5) {
    // 4-point anime star sparkle
    float crossArm = min(p.x * 2.6 + p.y * 0.45, p.y * 2.6 + p.x * 0.45);
    return 1.0 - smoothstep(0.55, 0.68, crossArm);
  } else if (shapeIdx < 2.5) {
    // Crisp circular droplet glint
    return 1.0 - smoothstep(0.45, 0.54, length(p));
  }
  // Stylized ribbon streak
  return 1.0 - smoothstep(0.28, 0.36, p.y + p.x * 0.15);
}

void main() {
  // Compute derivatives before any discard for cross-backend uniformity.
  vec2 gradX = dFdx(v_xz);
  vec2 gradY = dFdy(v_xz);
  float aaScale = clamp(length(gradX) + length(gradY), 0.001, 0.5);
  if (v_shoreDepth < 0.0) discard;

  float depthBands = max(u_stylizedParams0.x, 2.0);
  float maxDepth = max(u_stylizedParams0.y, 0.25);
  float foamRings = max(u_stylizedParams0.z, 1.0);
  float foamWidth = max(u_stylizedParams0.w, 0.1);
  float edgeSharp = clamp(u_stylizedParams2.x, 0.01, 0.45);

  // 1. Quantized toon depth color bands
  float normDepth = clamp(v_shoreDepth / maxDepth, 0.0, 1.0);
  float scaledBand = normDepth * (depthBands - 1.0);
  float bandLo = floor(scaledBand);
  float bandFrac = smoothstep(0.5 - edgeSharp, 0.5 + edgeSharp, fract(scaledBand));
  float qDepth = clamp((bandLo + bandFrac) / max(1.0, depthBands - 1.0), 0.0, 1.0);
  vec3 shallowToMid = mix(u_shallowColor, u_midColor, clamp(qDepth * 2.0, 0.0, 1.0));
  vec3 bodyCol = mix(shallowToMid, u_deepColor, clamp((qDepth - 0.5) * 2.0, 0.0, 1.0));

  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  vec3 H = normalize(L + V);

  // 2. Multi-layer view-parallax Voronoi caustics
  float causticStrength = max(u_stylizedParams1.w, 0.0);
  int layerCount = int(clamp(floor(u_stylizedParams1.z + 0.5), 1.0, 3.0));
  vec2 viewParallax = V.xz / max(abs(V.y), 0.35);
  float causticAccum = 0.0;
  for (int l = 0; l < 3; l++) {
    if (l >= layerCount) break;
    float lf = float(l + 1);
    vec2 pUv = (v_xz - viewParallax * (0.28 * lf)) * (0.62 + 0.34 * lf) + vec2(u_time * 0.14 * lf, -u_time * 0.11 * lf);
    causticAccum += a3dStyleVoronoiEdge(pUv, u_time + lf * 1.7) * (1.0 / lf);
  }
  float depthCausticFade = 1.0 - smoothstep(0.25, 0.95, normDepth);
  float crispCaustic = smoothstep(0.32, 0.44, causticAccum) * depthCausticFade;
  bodyCol += u_foamColor * u_sunColor * crispCaustic * causticStrength * 0.45;

  // 3. Animated concentric shoreline foam rings with organic wobble
  float wobble = 0.16 * sin(v_xz.x * 2.1 + u_time * 1.8) * cos(v_xz.y * 1.9 - u_time * 1.4);
  float shoreT = clamp((v_shoreDepth + wobble * 0.25) / foamWidth, 0.0, 1.0);
  float ringPhase = fract(shoreT * foamRings - u_time * 0.45);
  float ringMask = smoothstep(0.18, 0.24, ringPhase) * (1.0 - smoothstep(0.46, 0.52, ringPhase));
  float contactMask = 1.0 - smoothstep(0.04, 0.12 + aaScale * 0.08, shoreT);
  float shoreMask = clamp(max(contactMask, ringMask * (1.0 - smoothstep(0.72, 1.0, shoreT))), 0.0, 1.0);

  // 4. Crisp geometric anime specular shapes
  float ndh = max(dot(N, H), 0.0);
  float specEnvelope = smoothstep(u_stylizedParams1.y, min(0.995, u_stylizedParams1.y + 0.12), ndh);
  vec2 sparkleGrid = fract(v_xz * 1.45 + vec2(u_time * 0.22, -u_time * 0.18));
  float shapeMask = a3dStyleSpecularShape(sparkleGrid, u_stylizedParams1.x);
  float crispSpec = smoothstep(0.35, 0.45, specEnvelope * (0.45 + 0.95 * shapeMask));

  // Stylized Fresnel cel rim
  float rim = smoothstep(0.62, 0.72, pow(1.0 - max(dot(N, V), 0.0), 3.0));
  vec3 col = mix(bodyCol, u_foamColor, clamp(shoreMask + rim * 0.18, 0.0, 1.0));
  col += u_sunColor * u_foamColor * crispSpec * 0.95;

  o_color = vec4(col, 0.95);
}
`;

export const VOLUMETRIC_WATERFALL_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.waterfall.volumetric — 3D raymarched vapor curtain, cascaded shadow self-lighting & sunlit backlit spray.
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;

out vec3 v_worldPos;
out vec3 v_localPos;
out vec3 v_normal;
out vec2 v_uv;

void main() {
  vec4 world4 = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = world4.xyz;
  v_localPos = a_position;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  gl_Position = u_viewProjection * world4;
}
`;

export const VOLUMETRIC_WATERFALL_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.waterfall.volumetric — raymarched 3D vapor + shadow-map self-lighting + depth-soft sunlit backscatter.
in vec3 v_worldPos;
in vec3 v_localPos;
in vec3 v_normal;
in vec2 v_uv;
out vec4 o_color;

uniform mat4 u_modelMatrix;
uniform mat4 u_invModelMatrix;
uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec3 u_waterColor;
uniform vec3 u_foamColor;
uniform vec3 u_mistTint;
uniform mat4 u_lightViewProjection;
uniform vec4 u_volumeBounds;    // [width, height, depth, flowSpeed]
uniform vec4 u_volumetricFlags; // [volumetricMist, backlitSpray, shadowReceivers, depthSoftFade]
uniform vec4 u_scatterParams;   // [mistDensity, backscatterAnisotropy, raymarchSteps, nearPlane]
uniform vec4 u_viewportFar;     // [viewportW, viewportH, farPlane, cascadeBias]
uniform highp sampler2D u_sceneDepth;
uniform highp sampler2D u_shadowMap;
uniform float u_time;

float a3dVolHash(vec3 p) {
  vec3 q = fract(p * 0.1031);
  q += dot(q, q.yzx + vec3(33.33));
  return fract((q.x + q.y) * q.z);
}

float a3dVolNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (vec3(3.0) - 2.0 * f);
  float n000 = a3dVolHash(i + vec3(0.0, 0.0, 0.0));
  float n100 = a3dVolHash(i + vec3(1.0, 0.0, 0.0));
  float n010 = a3dVolHash(i + vec3(0.0, 1.0, 0.0));
  float n110 = a3dVolHash(i + vec3(1.0, 1.0, 0.0));
  float n001 = a3dVolHash(i + vec3(0.0, 0.0, 1.0));
  float n101 = a3dVolHash(i + vec3(1.0, 0.0, 1.0));
  float n011 = a3dVolHash(i + vec3(0.0, 1.0, 1.0));
  float n111 = a3dVolHash(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

float a3dVolWaterfallDensity(vec3 localP, vec3 dims, float speed, float t) {
  vec3 uvw = vec3(
    localP.x / max(dims.x, 0.1) + 0.5,
    localP.y / max(dims.y, 0.1),
    localP.z / max(dims.z, 0.1)
  );
  if (min(uvw.x, min(uvw.y, uvw.z)) < 0.0 || max(uvw.x, max(uvw.y, uvw.z)) > 1.0) return 0.0;

  float drop = 1.0 - uvw.y;
  float curtainCenterZ = 0.22 + 0.42 * sqrt(max(drop, 0.0));
  float zDist = abs(uvw.z - curtainCenterZ);
  float edgeX = smoothstep(0.0, 0.16, uvw.x) * smoothstep(1.0, 0.84, uvw.x);
  float coreSheet = exp(-pow(zDist / 0.18, 2.0)) * edgeX;

  // Expanding plunge-pool mist & spray billow toward the base (uvw.y -> 0)
  float basePlume = (1.0 - smoothstep(0.0, 0.42, uvw.y)) * exp(-pow((uvw.z - 0.55) / 0.42, 2.0)) * edgeX;

  vec3 scrollP = vec3(uvw.x * 5.2, uvw.y * 3.4 + t * speed * 1.45, uvw.z * 4.5 - t * speed * 0.35);
  float fbm = 0.58 * a3dVolNoise3(scrollP) + 0.28 * a3dVolNoise3(scrollP * 2.15 + vec3(4.1, 1.7, 2.9))
            + 0.14 * a3dVolNoise3(scrollP * 4.2 - vec3(1.3, 5.2, 3.1));
  float mistEnable = step(0.5, u_volumetricFlags.x);
  return max(0.0, (coreSheet * (0.45 + 0.85 * fbm) + basePlume * mistEnable * (0.35 + 0.95 * fbm)) * u_scatterParams.x);
}

float a3dVolPhaseHG(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.5663706 * pow(max(0.04, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}

float a3dVolLinearDepth(float rawD, float nearP, float farP) {
  float z = rawD * 2.0 - 1.0;
  return (2.0 * nearP * farP) / max(1e-4, farP + nearP - z * (farP - nearP));
}

vec2 a3dRayBoxIntersect(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
  vec3 invRd = vec3(1.0) / (rd + vec3(1e-6));
  vec3 t0 = (bMin - ro) * invRd;
  vec3 t1 = (bMax - ro) * invRd;
  vec3 tMin = min(t0, t1);
  vec3 tMax = max(t0, t1);
  return vec2(max(max(tMin.x, tMin.y), tMin.z), min(min(tMax.x, tMax.y), tMax.z));
}

float a3dSampleShadowCascade(vec3 worldPos) {
  if (u_volumetricFlags.z < 0.5) return 1.0;
  vec4 lightClip = u_lightViewProjection * vec4(worldPos, 1.0);
  if (lightClip.w <= 1e-4) return 1.0;
  vec3 proj = (lightClip.xyz / lightClip.w) * 0.5 + vec3(0.5);
  if (min(proj.x, proj.y) < 0.0 || max(proj.x, proj.y) > 1.0 || proj.z > 1.0) return 1.0;
  float stored = textureLod(u_shadowMap, proj.xy, 0.0).r;
  float bias = max(u_viewportFar.w, 0.0015);
  return smoothstep(proj.z - bias * 2.0, proj.z + bias, stored);
}

void main() {
  vec3 dims = max(u_volumeBounds.xyz, vec3(0.25));
  vec3 bMin = vec3(-0.5 * dims.x, 0.0, 0.0);
  vec3 bMax = vec3(0.5 * dims.x, dims.y, dims.z);

  vec3 localCam = (u_invModelMatrix * vec4(u_cameraPosition, 1.0)).xyz;
  vec3 localDir = normalize(v_localPos - localCam);
  vec2 hit = a3dRayBoxIntersect(localCam, localDir, bMin, bMax);
  float tStart = max(0.0, hit.x);
  float tEnd = hit.y;
  if (tEnd <= tStart) discard;

  vec3 worldDir = normalize(v_worldPos - u_cameraPosition);
  vec3 sunDir = normalize(u_sunDirection);
  vec3 localSun = normalize(mat3(u_invModelMatrix) * sunDir);

  int steps = int(clamp(floor(u_scatterParams.z + 0.5), 8.0, 48.0));
  float stepLen = (tEnd - tStart) / float(steps);
  float cosTheta = clamp(dot(worldDir, sunDir), -1.0, 1.0);
  float phase = u_volumetricFlags.y > 0.5
    ? mix(0.25, a3dVolPhaseHG(cosTheta, clamp(u_scatterParams.y, -0.9, 0.92)) * 3.8, 0.85)
    : 0.35;

  float transmittance = 1.0;
  vec3 accumRadiance = vec3(0.0);

  for (int i = 0; i < 48; i++) {
    if (i >= steps || transmittance < 0.02) break;
    float tCur = tStart + (float(i) + 0.5) * stepLen;
    vec3 lp = localCam + localDir * tCur;
    float density = a3dVolWaterfallDensity(lp, dims, u_volumeBounds.w, u_time);
    if (density > 0.002) {
      // Self-shadowing light march + cascaded shadow-map receiver lookup
      float sunOcc = 0.0;
      for (int s = 1; s <= 3; s++) {
        sunOcc += a3dVolWaterfallDensity(lp + localSun * (float(s) * 0.45), dims, u_volumeBounds.w, u_time) * 0.45;
      }
      float selfLight = exp(-sunOcc * 1.35);
      vec3 wp = (u_modelMatrix * vec4(lp, 1.0)).xyz;
      float cascadeVis = a3dSampleShadowCascade(wp);
      float lightVis = selfLight * (0.28 + 0.72 * cascadeVis);

      float height01 = clamp(lp.y / dims.y, 0.0, 1.0);
      vec3 albedo = mix(u_mistTint, mix(u_waterColor, u_foamColor, 0.55 + 0.35 * density), smoothstep(0.08, 0.65, height01));
      vec3 direct = u_sunColor * lightVis * (0.42 + phase);
      vec3 ambient = u_skyColor * (0.35 + 0.3 * height01);
      float alphaStep = 1.0 - exp(-density * stepLen * 1.15);
      accumRadiance += transmittance * albedo * (direct + ambient) * alphaStep;
      transmittance *= (1.0 - alphaStep);
    }
  }

  // Depth-soft scene intersection fade
  vec2 screenUv = clamp(gl_FragCoord.xy / max(u_viewportFar.xy, vec2(1.0)), vec2(0.0), vec2(1.0));
  float rawSceneDepth = textureLod(u_sceneDepth, screenUv, 0.0).r;
  float sceneLin = a3dVolLinearDepth(rawSceneDepth, u_scatterParams.w, u_viewportFar.z);
  float fragLin = a3dVolLinearDepth(gl_FragCoord.z, u_scatterParams.w, u_viewportFar.z);
  float softRange = max(u_volumetricFlags.w, 0.05);
  float depthSoft = clamp((sceneLin - fragLin) / softRange, 0.0, 1.0);

  float finalAlpha = clamp((1.0 - transmittance) * depthSoft, 0.0, 0.96);
  if (finalAlpha < 0.01) discard;
  o_color = vec4(accumRadiance * depthSoft, finalAlpha);
}
`;
